/**
 * Búsqueda dirigida de punta a punta, sobre `obra-busqueda.pdf`.
 *
 * La obra del fixture es el reclamo del arquitecto reducido a dos páginas: una
 * planta (A-01) con la puerta FP01 dibujada **sin acotar**, y una planilla de
 * carpinterías (DET00) que —como toda planilla— no produce entidades. El
 * cómputo abre `aberturas.medidas_vano.FP01` bloqueante y le pregunta al
 * arquitecto un ancho y un alto que están escritos en DET00.
 *
 * El fixture está armado para que la deducción `planilla_plano` **no** pueda
 * disparar (hay una sola entidad FP01, no dos con el mismo tag en láminas
 * distintas): el único camino hasta ese dato es la búsqueda dirigida.
 *
 * El provider es SIEMPRE el mock (`NODE_ENV=test`), que lee
 * `tests/fixtures/analysis/busqueda/obra-busqueda-p2.json`.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { and, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { setDbForTests, type Db } from '@/db/client';
import {
  auditoria,
  computoItems,
  entidades,
  estudios,
  hallazgos,
  laminas,
  obras,
  usuarios,
  type Hallazgo,
  type Lamina,
} from '@/db/schema';
import type { BusquedaProvider } from '@/lib/analysis/busqueda-tipos';
import { UMBRAL_CONFIANZA } from '@/lib/hallazgos/taxonomia';
import {
  ACCION_APLICADA,
  ACCION_BUSQUEDA,
  ACCION_SIN_RESULTADO,
  buscarDatosFaltantes,
  escribirPropuesta,
  huellaDocumentacion,
  laminasCandidatas,
  MAX_LAMINAS_POR_BUSQUEDA,
} from '@/lib/pipeline/busqueda';
import { procesarDocumento, subirDocumento } from '@/lib/pipeline/procesar';
import { recomputarObra } from '@/lib/pipeline/recomputar';
import type { StorageAdapter } from '@/lib/storage/index';
import { crearStorageLocal } from '@/lib/storage/local';

import { createTestDb } from '../helpers/test-db';

const PDFS = new URL('../fixtures/pdfs/', import.meta.url);

/** La consulta que la búsqueda tiene que poder contestar. */
const CLAVE = 'aberturas.medidas_vano.FP01';

let db: Db;
let raizStorage: string;
let storage: StorageAdapter;
let obraId: string;
let usuarioId: string;

async function subirYProcesar(nombre: string): Promise<void> {
  const bytes = await readFile(new URL(nombre, PDFS));
  const archivo = new File([new Uint8Array(bytes)], nombre, { type: 'application/pdf' });
  const documento = await subirDocumento(db, storage, obraId, usuarioId, archivo);
  // `buscar` en no-op: el hook automático de `procesarDocumento` (T2) corre la
  // búsqueda al final de cada documento, y este archivo testea la función
  // suelta. Con el hook puesto, el punto de partida de cada caso ya vendría con
  // la propuesta escrita y no se podría probar ni la primera corrida ni la
  // idempotencia. El hook tiene sus propios tests en `pipeline.test.ts`.
  await procesarDocumento(documento.id, { db, storage, buscar: async () => undefined });
}

function hallazgoPorClave(clave: string): Promise<Hallazgo | undefined> {
  return db
    .select()
    .from(hallazgos)
    .where(and(eq(hallazgos.obraId, obraId), eq(hallazgos.clave, clave)))
    .then((filas) => filas[0]);
}

function laminasDeLaObra(): Promise<Lamina[]> {
  return db
    .select()
    .from(laminas)
    .where(eq(laminas.obraId, obraId))
    .orderBy(laminas.numeroPagina);
}

function itemsDeLaObra(): Promise<Array<{ claveItem: string; origen: string }>> {
  return db
    .select({ claveItem: computoItems.claveItem, origen: computoItems.origen })
    .from(computoItems)
    .where(eq(computoItems.obraId, obraId))
    .orderBy(computoItems.claveItem);
}

function todaLaAuditoria(): Promise<Array<{ accion: string; targetRef: string | null }>> {
  return db
    .select({ accion: auditoria.accion, targetRef: auditoria.targetRef })
    .from(auditoria)
    .where(eq(auditoria.obraId, obraId));
}

/** Provider que cuenta las llamadas sin encontrar nada: mide el cap y el corte. */
function providerQueCuenta(llamadas: string[]): BusquedaProvider {
  return {
    nombre: 'busqueda-test',

    async buscarDatos(lamina) {
      llamadas.push(`${lamina.documentoNombre}#${lamina.numeroPagina}`);
      return [];
    },
  };
}

beforeEach(async () => {
  db = await createTestDb();
  setDbForTests(db);
  raizStorage = await mkdtemp(path.join(tmpdir(), 'compulsa-busqueda-'));
  storage = crearStorageLocal(raizStorage);

  const [estudio] = await db.insert(estudios).values({ nombre: 'Estudio Sur' }).returning();
  const [usuario] = await db
    .insert(usuarios)
    .values({
      estudioId: estudio.id,
      email: 'arq@estudiosur.ar',
      nombre: 'Ana Arquitecta',
      passwordHash: 'x',
      rol: 'titular',
    })
    .returning();
  const [obra] = await db
    .insert(obras)
    .values({ estudioId: estudio.id, nombre: 'Casa Búsqueda', zona: 'CABA', tipo: 'nueva' })
    .returning();

  usuarioId = usuario.id;
  obraId = obra.id;

  await subirYProcesar('obra-busqueda.pdf');
});

afterEach(async () => {
  await rm(raizStorage, { recursive: true, force: true });
});

describe('el punto de partida: la consulta que el arquitecto no debería tener que contestar', () => {
  it('FP01 queda sin medidas y con la consulta abierta, sin propuesta', async () => {
    const lams = await laminasDeLaObra();
    expect(lams.map((l) => l.codigo)).toEqual(['A-01', 'DET00']);
    expect(lams.map((l) => l.tipo)).toEqual(['planta', 'planilla']);
    expect(lams.map((l) => l.estadoAnalisis)).toEqual(['analizada', 'analizada']);

    const [fp01] = await db.select().from(entidades).where(eq(entidades.obraId, obraId));
    expect(fp01.nombre).toBe('FP01');
    expect(fp01.atributosJson.anchoM).toBeUndefined();
    expect(fp01.atributosJson.altoM).toBeUndefined();

    const consulta = await hallazgoPorClave(CLAVE);
    expect(consulta?.estado).toBe('abierto');
    expect(consulta?.bloqueante).toBe(true);
    expect(consulta?.valorPropuestoJson).toBeNull();
    expect(consulta?.targetRef?.campos).toEqual(['anchoM', 'altoM']);
  });
});

describe('buscarDatosFaltantes', () => {
  it('encuentra las medidas en la planilla con UNA sola llamada', async () => {
    const resultado = await buscarDatosFaltantes(obraId, { db, storage });

    expect(resultado).toEqual({
      objetivos: 1,
      laminasConsultadas: 1,
      // El fixture las devuelve a 0,85: por encima del umbral se aplican, no se
      // proponen (§3.1). El caso "propone" tiene su propio describe más abajo.
      propuestos: 0,
      aplicados: 1,
      sinResultado: 0,
    });
  });

  it('lo que NO alcanza el umbral queda propuesto con lámina y bbox, sin cerrar la consulta', async () => {
    await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: {
        nombre: 'busqueda-test',

        async buscarDatos(_lamina, objetivos) {
          return objetivos.flatMap((objetivo) =>
            objetivo.campos.map((campo) => ({
              clave: objetivo.clave,
              campo,
              valor: campo === 'anchoM' ? 0.9 : 2.05,
              bbox: [0.1, 0.3, 0.3, 0.04] as [number, number, number, number],
              confianza: 0.45,
            })),
          );
        },
      },
    });

    const [, det00] = await laminasDeLaObra();
    const consulta = await hallazgoPorClave(CLAVE);

    expect(consulta?.estado).toBe('abierto');
    expect(consulta?.valorPropuestoJson).toEqual({
      valores: { anchoM: 0.9, altoM: 2.05 },
      fuente: { laminaId: det00.id, bbox: [0.1, 0.3, 0.3, 0.04] },
      confianza: 0.45,
      origen: 'busqueda_dirigida',
    });
  });

  it('una propuesta por debajo del umbral NO escribe el dato en la entidad (P4)', async () => {
    await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: {
        nombre: 'busqueda-test',

        async buscarDatos(_lamina, objetivos) {
          return objetivos.flatMap((objetivo) =>
            objetivo.campos.map((campo) => ({
              clave: objetivo.clave,
              campo,
              valor: campo === 'anchoM' ? 0.9 : 2.05,
              bbox: [0.1, 0.3, 0.3, 0.04] as [number, number, number, number],
              confianza: 0.45,
            })),
          );
        },
      },
    });

    const [fp01] = await db.select().from(entidades).where(eq(entidades.obraId, obraId));
    expect(fp01.atributosJson).toEqual({ tag: 'FP01', tipologia: 'puerta' });
    expect(fp01.confianza).toBe(0.9);
  });

  it('audita la corrida', async () => {
    await buscarDatosFaltantes(obraId, { db, storage });

    const filas = await todaLaAuditoria();
    expect(filas.filter((f) => f.accion === 'busqueda_dirigida')).toEqual([
      { accion: 'busqueda_dirigida', targetRef: `obras:${obraId}` },
    ]);
  });

  it('la segunda corrida no busca nada ni escribe una línea de auditoría', async () => {
    await buscarDatosFaltantes(obraId, { db, storage });
    const antes = (await todaLaAuditoria()).length;

    const resultado = await buscarDatosFaltantes(obraId, { db, storage });

    expect(resultado).toEqual({
      objetivos: 0,
      laminasConsultadas: 0,
      propuestos: 0,
      aplicados: 0,
      sinResultado: 0,
    });
    expect((await todaLaAuditoria()).length).toBe(antes);
  });

  it('un recompute posterior no borra la propuesta (decisión 8)', async () => {
    // Con una lectura floja —la que sigue siendo propuesta— el merge del
    // recompute tiene que conservarla igual que siempre.
    await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: {
        nombre: 'busqueda-test',

        async buscarDatos(_lamina, objetivos) {
          return objetivos.flatMap((objetivo) =>
            objetivo.campos.map((campo) => ({
              clave: objetivo.clave,
              campo,
              valor: campo === 'anchoM' ? 0.9 : 2.05,
              bbox: [0.1, 0.3, 0.3, 0.04] as [number, number, number, number],
              confianza: 0.45,
            })),
          );
        },
      },
    });
    const propuesta = (await hallazgoPorClave(CLAVE))?.valorPropuestoJson;
    expect(propuesta).not.toBeNull();

    await recomputarObra(obraId, { db });
    await recomputarObra(obraId, { db });

    const despues = await hallazgoPorClave(CLAVE);
    expect(despues?.estado).toBe('abierto');
    expect(despues?.valorPropuestoJson).toEqual(propuesta);
  });

  it('no toca una consulta que el arquitecto ya respondió', async () => {
    const consulta = await hallazgoPorClave(CLAVE);
    await db
      .update(hallazgos)
      .set({ estado: 'respondido', respuestaJson: { anchoM: 1.2 }, resueltoPor: usuarioId })
      .where(eq(hallazgos.id, consulta!.id));

    const resultado = await buscarDatosFaltantes(obraId, { db, storage });

    expect(resultado.objetivos).toBe(0);
    const despues = await hallazgoPorClave(CLAVE);
    expect(despues?.estado).toBe('respondido');
    expect(despues?.valorPropuestoJson).toBeNull();
  });

  it('tampoco una descartada', async () => {
    const consulta = await hallazgoPorClave(CLAVE);
    await db
      .update(hallazgos)
      .set({ estado: 'descartado' })
      .where(eq(hallazgos.id, consulta!.id));

    expect((await buscarDatosFaltantes(obraId, { db, storage })).objetivos).toBe(0);
    expect((await hallazgoPorClave(CLAVE))?.valorPropuestoJson).toBeNull();
  });

  it('no busca el campo que la entidad ya tiene', async () => {
    const [fp01] = await db.select().from(entidades).where(eq(entidades.obraId, obraId));
    await db
      .update(entidades)
      .set({ atributosJson: { ...fp01.atributosJson, anchoM: 1.1 } })
      .where(eq(entidades.id, fp01.id));

    const llamadas: string[] = [];
    await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: {
        nombre: 'busqueda-test',

        async buscarDatos(lamina, objetivos) {
          llamadas.push(objetivos.flatMap((o) => o.campos).join(','));
          return [];
        },
      },
    });

    expect(llamadas).toEqual(['altoM', 'altoM']);
  });

  it('lee las planillas primero y frena cuando no queda nada pendiente', async () => {
    // Sin resultados no hay corte: las dos candidatas se leen, planilla primero.
    const llamadas: string[] = [];
    const resultado = await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: providerQueCuenta(llamadas),
    });

    expect(llamadas).toEqual(['obra-busqueda.pdf#2', 'obra-busqueda.pdf#1']);
    expect(resultado).toEqual({
      objetivos: 1,
      laminasConsultadas: 2,
      propuestos: 0,
      aplicados: 0,
      sinResultado: 1,
    });
    expect((await hallazgoPorClave(CLAVE))?.valorPropuestoJson).toBeNull();
  });

  it('nunca lee más de MAX_LAMINAS_POR_BUSQUEDA láminas', async () => {
    expect(MAX_LAMINAS_POR_BUSQUEDA).toBe(8);

    const llamadas: string[] = [];
    await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: providerQueCuenta(llamadas),
    });

    expect(llamadas.length).toBeLessThanOrEqual(MAX_LAMINAS_POR_BUSQUEDA);
  });

  it('una corrida truncada por el cap no marca nada: no leyó lo que dice no haber encontrado', async () => {
    // La marca dice "el dato no está en la documentación de la obra" y lleva la
    // huella de la obra ENTERA, así que la corrida siguiente ni lo intenta.
    // Escribirla cuando el cap dejó láminas sin abrir era afirmar eso sobre
    // documentación que nadie leyó, y la mentira no caducaba hasta que entrara
    // documentación nueva.
    const [a01, det00] = await laminasDeLaObra();
    // Ocho planillas más: con DET00 son nueve, y con A-01 —que el hallazgo
    // cita— las candidatas ordenadas son diez contra un cap de ocho.
    for (let i = 0; i < 8; i += 1) {
      await db.insert(laminas).values({
        documentoId: det00.documentoId,
        obraId,
        numeroPagina: 100 + i,
        codigo: `DET-${i}`,
        tipo: 'planilla',
        // El mismo PDF: lo único que importa es que el storage lo pueda leer.
        archivoRef: det00.archivoRef,
        estadoAnalisis: 'analizada',
      });
    }
    expect(a01.codigo).toBe('A-01');

    const llamadas: string[] = [];
    const resultado = await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: providerQueCuenta(llamadas),
    });

    // Se leyeron ocho y quedaron dos afuera: el objetivo volvió vacío…
    expect(llamadas).toHaveLength(MAX_LAMINAS_POR_BUSQUEDA);
    expect(resultado.sinResultado).toBe(1);
    // …y aun así NO quedó marcado.
    expect((await hallazgoPorClave(CLAVE))?.busquedaJson).toBeNull();

    const corrida = await db
      .select()
      .from(auditoria)
      .where(and(eq(auditoria.obraId, obraId), eq(auditoria.accion, ACCION_BUSQUEDA)));
    expect(corrida).toHaveLength(1);
    expect(corrida[0].diffJson).toMatchObject({
      truncadaPorCap: true,
      laminasCandidatas: 10,
      sinMarcarPorTruncado: 1,
    });
    // Y nadie auditó "el dato no está en la documentación".
    expect((await todaLaAuditoria()).some((f) => f.accion === ACCION_SIN_RESULTADO)).toBe(false);

    // La corrida siguiente vuelve a salir a buscar, que es exactamente el
    // costo que se elige pagar antes que auditar una revisión que no ocurrió.
    const segunda = await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: providerQueCuenta([]),
    });
    expect(segunda.objetivos).toBe(1);
  });

  it('la misma corrida SIN truncar sí marca: leyó todo lo que había para leer', async () => {
    const llamadas: string[] = [];
    const resultado = await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: providerQueCuenta(llamadas),
    });

    expect(llamadas).toHaveLength(2); // las dos láminas de la obra, sin cap de por medio
    expect(resultado.sinResultado).toBe(1);
    expect((await hallazgoPorClave(CLAVE))?.busquedaJson).toMatchObject({
      campos: ['anchoM', 'altoM'],
    });
  });

  it('la marca de un provider no vale para otro: la obra subida sin API key no queda envenenada', async () => {
    // El caso real: se sube la obra ANTES de configurar `ANTHROPIC_API_KEY`.
    // La busca el mock, que sin fixture devuelve `[]`, y con eso quedaban todos
    // los objetivos marcados "el dato no está en la documentación" con la
    // huella REAL de la obra. Al poner la key, el provider de verdad no salía a
    // buscar nunca: la huella no había cambiado. La obra quedaba envenenada por
    // el orden en que se hicieron las cosas, y nada en la pantalla lo decía.
    const mudo = (nombre: string): BusquedaProvider => ({
      nombre,
      async buscarDatos() {
        return [];
      },
    });

    const primera = await buscarDatosFaltantes(obraId, { db, storage, provider: mudo('sin-key') });
    expect(primera.sinResultado).toBe(1);
    expect((await hallazgoPorClave(CLAVE))?.busquedaJson).toMatchObject({ provider: 'sin-key' });

    // Mismo provider, misma documentación: la marca vale y no se vuelve a pagar.
    expect(
      (await buscarDatosFaltantes(obraId, { db, storage, provider: mudo('sin-key') })).objetivos,
    ).toBe(0);

    // Otro provider: la marca no le sirve y sale a buscar.
    const segunda = await buscarDatosFaltantes(obraId, { db, storage, provider: mudo('con-key') });
    expect(segunda.objetivos).toBe(1);
    expect((await hallazgoPorClave(CLAVE))?.busquedaJson).toMatchObject({ provider: 'con-key' });
  });

  it('una marca vieja sin provider no vale para nadie: se vuelve a buscar una vez', async () => {
    // Retrocompat: las marcas escritas antes de este arreglo no traen
    // `provider`. Que no coincidan con ninguno es el lado seguro del error —se
    // paga una búsqueda de más, no se calla un dato que sí estaba.
    const consulta = await hallazgoPorClave(CLAVE);
    await db
      .update(hallazgos)
      .set({
        busquedaJson: {
          campos: ['anchoM', 'altoM'],
          huella: huellaDocumentacion(await laminasDeLaObra()),
          at: new Date().toISOString(),
        },
      })
      .where(eq(hallazgos.id, consulta!.id));

    const resultado = await buscarDatosFaltantes(obraId, { db, storage });
    expect(resultado.objetivos).toBe(1);
  });

  it('laminasCandidatas avisa cuándo cortó y cuándo no', () => {
    const planilla = (n: number) => ({
      id: `id-${n}`,
      numeroPagina: n,
      archivoRef: `ref-${n}`,
      codigo: `DET-${n}`,
      titulo: null,
      tipo: 'planilla' as const,
      estadoAnalisis: 'analizada',
      textoExtraido: null,
      documentoNombre: 'x.pdf',
    });
    const tres = [planilla(1), planilla(2), planilla(3)];

    expect(laminasCandidatas(tres, new Set(), 3)).toEqual({ laminas: tres, truncado: false });
    expect(laminasCandidatas(tres, new Set(), 2)).toEqual({
      laminas: [tres[0], tres[1]],
      truncado: true,
    });
  });

  /**
   * La prioridad de los cortes es una **reserva**, no una inversión.
   *
   * Cuando falta una altura de obra conviene abrir un corte —ahí está acotada—,
   * pero poner todos los cortes adelante deja a una obra con nueve cortes sin
   * abrir una sola planilla, que es donde están escritas las medidas de las
   * carpinterías (la decisión 2 del módulo). Con dos lugares alcanza: una
   * altura está en el primer corte que se mire.
   */
  it('los cortes reservan lugares, no le ganan el cap a las planillas', () => {
    const lamina = (n: number, tipo: 'corte' | 'planilla') => ({
      id: `id-${n}`,
      numeroPagina: n,
      archivoRef: `ref-${n}`,
      codigo: `L-${n}`,
      titulo: null,
      tipo,
      estadoAnalisis: 'analizada',
      textoExtraido: null,
      documentoNombre: 'x.pdf',
    });
    const cortes = Array.from({ length: 9 }, (_, i) => lamina(i + 1, 'corte'));
    const planilla = lamina(10, 'planilla');
    const todas = [...cortes, planilla];

    const { laminas, truncado } = laminasCandidatas(todas, new Set([planilla.id]), {
      cortes: true,
    });

    // Dos cortes y la planilla: con la prioridad invertida, la planilla ni
    // aparecía y el dato que sí está escrito no se leía nunca.
    expect(laminas.map((l) => l.id)).toEqual(['id-1', 'id-2', 'id-10']);
    // Y no cuenta como truncada: los cortes que sobran no son candidatos —igual
    // que antes de que esta prioridad existiera—, así que la corrida sí puede
    // marcar lo que buscó y no estaba.
    expect(truncado).toBe(false);
  });

  it('sin objetivos de altura, los cortes no entran a la lista', () => {
    const corte = {
      id: 'id-1',
      numeroPagina: 1,
      archivoRef: 'ref-1',
      codigo: 'C-01',
      titulo: null,
      tipo: 'corte' as const,
      estadoAnalisis: 'analizada',
      textoExtraido: null,
      documentoNombre: 'x.pdf',
    };

    expect(laminasCandidatas([corte], new Set(), {}).laminas).toEqual([]);
    expect(laminasCandidatas([corte], new Set(), { cortes: true }).laminas).toEqual([corte]);
  });

  it('una obra sin consultas con target no gasta una llamada ni una auditoría', async () => {
    await db.update(hallazgos).set({ estado: 'descartado' }).where(eq(hallazgos.obraId, obraId));
    const antes = (await todaLaAuditoria()).length;

    const llamadas: string[] = [];
    const resultado = await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: providerQueCuenta(llamadas),
    });

    expect(llamadas).toEqual([]);
    expect(resultado.objetivos).toBe(0);
    expect((await todaLaAuditoria()).length).toBe(antes);
  });

  it('un provider que devuelve valores fuera de contrato no ensucia la base', async () => {
    // `deps.provider` es inyectable y `DatoEncontrado` es una interfaz: nada
    // obliga a un provider a pasar por `sanearBusqueda`. `zValorPropuesto` es la
    // red del pipeline sobre lo que escribe.
    const resultado = await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: {
        nombre: 'busqueda-test',

        async buscarDatos(_lamina, objetivos) {
          return objetivos.flatMap((objetivo) =>
            objetivo.campos.map((campo) => ({
              clave: objetivo.clave,
              campo,
              valor: 0.9,
              bbox: [5, -1, 0.3, 0.04] as [number, number, number, number],
              confianza: 3,
            })),
          );
        },
      },
    });

    expect(resultado.propuestos).toBe(0);
    expect(resultado.sinResultado).toBe(0);
    const consulta = await hallazgoPorClave(CLAVE);
    expect(consulta?.estado).toBe('abierto');
    expect(consulta?.valorPropuestoJson).toBeNull();

    const filas = await todaLaAuditoria();
    expect(filas.filter((f) => f.accion === 'hallazgo_valor_propuesto')).toEqual([]);
  });

  it('si el arquitecto responde mientras la corrida está en vuelo, no le pisa la consulta', async () => {
    const consulta = await hallazgoPorClave(CLAVE);

    const resultado = await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: {
        nombre: 'busqueda-test',

        async buscarDatos(_lamina, objetivos) {
          // El arquitecto contesta desde la bandeja justo mientras se lee.
          await db
            .update(hallazgos)
            .set({ estado: 'respondido', respuestaJson: { anchoM: 1.2, altoM: 2.4 } })
            .where(eq(hallazgos.id, consulta!.id));

          return objetivos.flatMap((objetivo) =>
            objetivo.campos.map((campo) => ({
              clave: objetivo.clave,
              campo,
              valor: 0.9,
              bbox: [0.1, 0.3, 0.3, 0.04] as [number, number, number, number],
              confianza: 0.85,
            })),
          );
        },
      },
    });

    expect(resultado.propuestos).toBe(0);
    expect(resultado.aplicados).toBe(0);
    const despues = await hallazgoPorClave(CLAVE);
    expect(despues?.estado).toBe('respondido');
    expect(despues?.valorPropuestoJson).toBeNull();
  });

  it('una obra que no existe explota con ObraInexistenteError', async () => {
    const [otra] = await db.select().from(obras).where(eq(obras.id, obraId));
    expect(otra).toBeDefined();
    await expect(
      buscarDatosFaltantes('00000000-0000-0000-0000-000000000000', { db, storage }),
    ).rejects.toThrow(/No existe la obra/);
  });
});

/**
 * La condición de "sigue abierto" va en el `WHERE` del `UPDATE`, no solo en un
 * `if` previo. Testear eso pide entrar por abajo: si se llamara a
 * `buscarDatosFaltantes`, la fila cerrada la frenaría el chequeo en memoria y el
 * `WHERE` nunca se ejercitaría.
 */
describe('escribirPropuesta · el UPDATE condicional', () => {
  const PROPUESTA = {
    valores: { anchoM: 0.9, altoM: 2.05 },
    confianza: 0.85,
    origen: 'busqueda_dirigida',
  } as const;

  it('escribe sobre una consulta abierta', async () => {
    const consulta = await hallazgoPorClave(CLAVE);

    expect(await escribirPropuesta(db, consulta!.id, { ...PROPUESTA })).toBe(true);
    expect((await hallazgoPorClave(CLAVE))?.valorPropuestoJson).toEqual(PROPUESTA);
  });

  it('no escribe sobre una que se cerró, aunque el id exista', async () => {
    const consulta = await hallazgoPorClave(CLAVE);
    await db
      .update(hallazgos)
      .set({ estado: 'respondido', respuestaJson: { anchoM: 1.2 } })
      .where(eq(hallazgos.id, consulta!.id));

    expect(await escribirPropuesta(db, consulta!.id, { ...PROPUESTA })).toBe(false);

    const despues = await hallazgoPorClave(CLAVE);
    expect(despues?.estado).toBe('respondido');
    expect(despues?.valorPropuestoJson).toBeNull();
    expect(despues?.respuestaJson).toEqual({ anchoM: 1.2 });
  });

  it('un id que no existe devuelve false, no explota', async () => {
    expect(
      await escribirPropuesta(db, '00000000-0000-0000-0000-000000000000', { ...PROPUESTA }),
    ).toBe(false);
  });
});

/**
 * §3.1: la búsqueda **aplica**, no solo propone.
 *
 * La consulta que originó el cambio, textual, sobre la obra real:
 *
 *     «No encontré el ancho ni el alto de FP01»
 *     Alto (m): 2,6 · Ancho (m): 3,23
 *
 * Dice que no lo encontró y lo muestra abajo. La búsqueda tiene la mejor
 * provenance que produce el sistema —lámina, recuadro y confianza— y era la
 * única familia que quedaba afuera de la regla de F5: lo que tiene fuente entra
 * marcado y reversible.
 */
describe('la búsqueda aplica lo que encuentra (§3.1)', () => {
  /** Un provider que contesta las dos medidas de FP01 con la confianza que se le pida. */
  function providerCon(confianza: number, campos?: readonly string[]): BusquedaProvider {
    return {
      nombre: 'busqueda-test',

      async buscarDatos(_lamina, objetivos) {
        return objetivos.flatMap((objetivo) =>
          objetivo.campos
            .filter((campo) => campos === undefined || campos.includes(campo))
            .map((campo) => ({
              clave: objetivo.clave,
              campo,
              valor: campo === 'anchoM' ? 0.9 : 2.05,
              bbox: [0.1, 0.3, 0.3, 0.04] as [number, number, number, number],
              confianza,
            })),
        );
      },
    };
  }

  function fp01(): Promise<{
    atributosJson: Record<string, unknown>;
    fuentesJson: unknown[];
    id: string;
  }> {
    return db
      .select()
      .from(entidades)
      .where(eq(entidades.obraId, obraId))
      .then(([fila]) => fila);
  }

  it('escribe el ancho y el alto en la entidad, con la lámina donde los leyó', async () => {
    const resultado = await buscarDatosFaltantes(obraId, { db, storage });

    expect(resultado).toEqual({
      objetivos: 1,
      laminasConsultadas: 1,
      propuestos: 0,
      aplicados: 1,
      sinResultado: 0,
    });

    const [, det00] = await laminasDeLaObra();
    const entidad = await fp01();
    expect(entidad.atributosJson).toEqual({
      tag: 'FP01',
      tipologia: 'puerta',
      anchoM: 0.9,
      altoM: 2.05,
    });
    // P1: el dato y de dónde salió son la misma cosa.
    expect(entidad.fuentesJson).toContainEqual({
      laminaId: det00.id,
      bbox: [0.1, 0.3, 0.3, 0.04],
    });
  });

  it('cierra la consulta con la respuesta automática y SIN quién la resolvió', async () => {
    await buscarDatosFaltantes(obraId, { db, storage });

    const consulta = await hallazgoPorClave(CLAVE);
    expect(consulta?.estado).toBe('respondido');
    // La marca que deja reabrirla si el dato se cae: `resuelto_por` seteado
    // significa que decidió una persona, y eso no se revisa.
    expect(consulta?.resueltoPor).toBeNull();
    expect(consulta?.respuestaJson).toMatchObject({
      auto: 'resuelto por recomputo',
      tipo: 'valor',
      valores: { anchoM: 0.9, altoM: 2.05 },
      origen: 'busqueda_dirigida',
      confianza: 0.85,
    });
    // Aplicada no es lo mismo que propuesta: no queda nada esperando un click.
    expect(consulta?.valorPropuestoJson).toBeNull();
  });

  it('el ítem se computa: la abertura deja de ser una pregunta', async () => {
    expect(await itemsDeLaObra()).toEqual([]);

    await buscarDatosFaltantes(obraId, { db, storage });

    const items = await itemsDeLaObra();
    expect(items.length).toBeGreaterThan(0);
    expect(items.some((item) => item.claveItem.includes('FP01'))).toBe(true);
  });

  it('audita la escritura en la entidad y el cierre de la consulta', async () => {
    await buscarDatosFaltantes(obraId, { db, storage });
    const entidad = await fp01();

    const filas = await todaLaAuditoria();
    expect(filas.filter((f) => f.accion === ACCION_APLICADA)).toEqual([
      { accion: ACCION_APLICADA, targetRef: `hallazgos:${CLAVE}` },
    ]);
    expect(filas.filter((f) => f.accion === 'entidad_actualizada')).toEqual([
      { accion: 'entidad_actualizada', targetRef: `entidades:${entidad.id}` },
    ]);
    // Aplicar no es proponer: no hay fila de propuesta.
    expect(filas.filter((f) => f.accion === 'hallazgo_valor_propuesto')).toEqual([]);
  });

  it('por debajo del umbral sigue proponiendo y la consulta sigue abierta', async () => {
    const resultado = await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: providerCon(0.4),
    });

    expect(resultado.aplicados).toBe(0);
    expect(resultado.propuestos).toBe(1);

    const consulta = await hallazgoPorClave(CLAVE);
    expect(consulta?.estado).toBe('abierto');
    expect(consulta?.valorPropuestoJson).toMatchObject({
      valores: { anchoM: 0.9, altoM: 2.05 },
      confianza: 0.4,
      origen: 'busqueda_dirigida',
    });

    const entidad = await fp01();
    expect(entidad.atributosJson).toEqual({ tag: 'FP01', tipologia: 'puerta' });
  });

  it('justo en el umbral aplica', async () => {
    const resultado = await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: providerCon(UMBRAL_CONFIANZA),
    });

    expect(resultado.aplicados).toBe(1);
    expect((await fp01()).atributosJson.anchoM).toBe(0.9);
  });

  it('una consulta de dos campos con UNO encontrado no se cierra: se propone entera o nada', async () => {
    // Cerrarla con la mitad de los campos pierde el dato para siempre: un
    // hallazgo cerrado no se reabre salvo que lo haya cerrado el recompute, y
    // el alto no se volvería a pedir nunca.
    const resultado = await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: providerCon(0.9, ['anchoM']),
    });

    expect(resultado.aplicados).toBe(0);
    expect(resultado.propuestos).toBe(1);

    const consulta = await hallazgoPorClave(CLAVE);
    expect(consulta?.estado).toBe('abierto');
    expect(consulta?.valorPropuestoJson).toMatchObject({ valores: { anchoM: 0.9 } });
    expect((await fp01()).atributosJson).toEqual({ tag: 'FP01', tipologia: 'puerta' });
  });

  it('un campo fuera de CAMPOS_DEDUCIBLES no se aplica nunca (RF-506)', async () => {
    // P4 no se negocia: el umbral cambió, la whitelist no.
    const consulta = await hallazgoPorClave(CLAVE);
    const entidad = await fp01();
    await db
      .update(hallazgos)
      .set({ targetRef: { entidadId: entidad.id, campos: ['material'] } })
      .where(eq(hallazgos.id, consulta!.id));

    const resultado = await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: {
        nombre: 'busqueda-test',

        async buscarDatos(_lamina, objetivos) {
          return objetivos.flatMap((objetivo) =>
            objetivo.campos.map((campo) => ({
              clave: objetivo.clave,
              campo,
              valor: 'chapa',
              bbox: [0.1, 0.3, 0.3, 0.04] as [number, number, number, number],
              confianza: 0.95,
            })),
          );
        },
      },
    });

    expect(resultado.aplicados).toBe(0);
    expect(resultado.propuestos).toBe(1);
    expect((await hallazgoPorClave(CLAVE))?.estado).toBe('abierto');
    expect((await fp01()).atributosJson.material).toBeUndefined();
  });

  it('aplicar dos veces la misma búsqueda no deja diffs fantasma ni auditoría duplicada', async () => {
    await buscarDatosFaltantes(obraId, { db, storage });
    const entidad = await fp01();
    const consulta = await hallazgoPorClave(CLAVE);
    const antes = await todaLaAuditoria();

    const segunda = await buscarDatosFaltantes(obraId, { db, storage });

    expect(segunda).toEqual({
      objetivos: 0,
      laminasConsultadas: 0,
      propuestos: 0,
      aplicados: 0,
      sinResultado: 0,
    });
    expect(await fp01()).toEqual(entidad);
    expect(await hallazgoPorClave(CLAVE)).toEqual(consulta);
    expect((await todaLaAuditoria()).length).toBe(antes.length);
  });

  it('si el dato se cae, el recompute reabre la consulta que cerró la búsqueda', async () => {
    // Es para lo que sirve `resuelto_por = null`: lo que cerró el sistema se
    // revisa; lo que cerró una persona, no.
    await buscarDatosFaltantes(obraId, { db, storage });
    expect((await hallazgoPorClave(CLAVE))?.estado).toBe('respondido');

    const entidad = await fp01();
    await db
      .update(entidades)
      .set({ atributosJson: { tag: 'FP01', tipologia: 'puerta' } })
      .where(eq(entidades.id, entidad.id));
    await recomputarObra(obraId, { db });

    const consulta = await hallazgoPorClave(CLAVE);
    expect(consulta?.estado).toBe('abierto');
    expect(consulta?.respuestaJson).toBeNull();
  });

  it('no le pisa la entidad al arquitecto que contestó mientras la corrida estaba en vuelo', async () => {
    const consulta = await hallazgoPorClave(CLAVE);

    const resultado = await buscarDatosFaltantes(obraId, {
      db,
      storage,
      provider: {
        nombre: 'busqueda-test',

        async buscarDatos(_lamina, objetivos) {
          await db
            .update(hallazgos)
            .set({ estado: 'respondido', respuestaJson: { anchoM: 1.2 }, resueltoPor: usuarioId })
            .where(eq(hallazgos.id, consulta!.id));

          return objetivos.flatMap((objetivo) =>
            objetivo.campos.map((campo) => ({
              clave: objetivo.clave,
              campo,
              valor: campo === 'anchoM' ? 0.9 : 2.05,
              bbox: [0.1, 0.3, 0.3, 0.04] as [number, number, number, number],
              confianza: 0.85,
            })),
          );
        },
      },
    });

    expect(resultado.aplicados).toBe(0);
    const despues = await hallazgoPorClave(CLAVE);
    expect(despues?.resueltoPor).toBe(usuarioId);
    expect((await fp01()).atributosJson).toEqual({ tag: 'FP01', tipologia: 'puerta' });
  });
});
