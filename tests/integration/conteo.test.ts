/**
 * Conteo dirigido de punta a punta, sobre la obra del reclamo reducida a dos
 * páginas.
 *
 * El documento son los bytes de `obra-busqueda.pdf` subidos con otro nombre
 * (`obra-conteo.pdf`), así los fixtures del mock —que se resuelven por
 * `slug(documentoNombre)-p<página>`— describen **otra** obra sobre el mismo PDF:
 * una planta (A-01) y una planilla de carpinterías (DET00) con la fila de CA01
 * y sus medidas.
 *
 * **Por qué la planta vuelve con `entidades: []`** (tests/CLAUDE.md, regla 6):
 * porque es exactamente lo que hizo el provider real en Segurola 2580 — de las
 * doce plantas del expediente no devolvió **ninguna** entidad `abertura`, y por
 * eso las seis carpinterías cayeron en una unidad supuesta. La regla 11 del
 * prompt (T6) es el arreglo de fondo; este fixture reproduce el caso en el que
 * esa regla igual no alcanza, que es la razón de existir de esta pasada.
 *
 * El provider del conteo es SIEMPRE el mock (`NODE_ENV=test`), que lee
 * `tests/fixtures/analysis/conteo/obra-conteo-p1.json`.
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
  datosObra,
  estudios,
  hallazgos,
  laminas,
  obras,
  usuarios,
  type ComputoItem,
  type Hallazgo,
  type Lamina,
} from '@/db/schema';
import type { ConteoProvider } from '@/lib/analysis/conteo-tipos';
import {
  ACCION_CONTEO,
  ACCION_SIN_RESULTADO,
  contarEnPlantas,
  MAX_LAMINAS_POR_CONTEO,
} from '@/lib/pipeline/conteo';
import { procesarDocumento, subirDocumento } from '@/lib/pipeline/procesar';
import { recomputarObra } from '@/lib/pipeline/recomputar';
import type { StorageAdapter } from '@/lib/storage/index';
import { crearStorageLocal } from '@/lib/storage/local';

import { createTestDb } from '../helpers/test-db';

const PDFS = new URL('../fixtures/pdfs/', import.meta.url);

/** La consulta que el conteo tiene que poder cerrar. */
const CLAVE = 'aberturas.cantidad_planilla.CA01';

/** El dato de obra que escribe el conteo. */
const CLAVE_DATO = 'cantidad_abertura.CA01';

let db: Db;
let raizStorage: string;
let storage: StorageAdapter;
let obraId: string;
let usuarioId: string;

/**
 * Sube el PDF y lo procesa **con el conteo apagado**: el punto de partida de
 * cada caso tiene que ser la bandeja como está hoy, con la cantidad supuesta.
 * Que el pipeline lo corra solo lo prueba su propio caso, más abajo.
 */
async function subirYProcesar(opciones: { conteo: boolean } = { conteo: false }): Promise<void> {
  const bytes = await readFile(new URL('obra-busqueda.pdf', PDFS));
  const archivo = new File([new Uint8Array(bytes)], 'obra-conteo.pdf', {
    type: 'application/pdf',
  });
  const documento = await subirDocumento(db, storage, obraId, usuarioId, archivo);
  await procesarDocumento(documento.id, {
    db,
    storage,
    ...(opciones.conteo ? {} : { contar: async () => undefined }),
  });
}

function hallazgoPorClave(clave: string): Promise<Hallazgo | undefined> {
  return db
    .select()
    .from(hallazgos)
    .where(and(eq(hallazgos.obraId, obraId), eq(hallazgos.clave, clave)))
    .then((filas) => filas[0]);
}

function itemPorClave(clave: string): Promise<ComputoItem | undefined> {
  return db
    .select()
    .from(computoItems)
    .where(and(eq(computoItems.obraId, obraId), eq(computoItems.claveItem, clave)))
    .then((filas) => filas[0]);
}

function laminasDeLaObra(): Promise<Lamina[]> {
  return db.select().from(laminas).where(eq(laminas.obraId, obraId)).orderBy(laminas.numeroPagina);
}

function acciones(): Promise<string[]> {
  return db
    .select({ accion: auditoria.accion })
    .from(auditoria)
    .where(eq(auditoria.obraId, obraId))
    .then((filas) => filas.map((fila) => fila.accion));
}

/** Provider que cuenta las llamadas sin ver nada: mide el corte por la marca. */
function providerQueCuenta(llamadas: string[]): ConteoProvider {
  return {
    nombre: 'conteo-test',

    async contarEnLamina(lamina) {
      llamadas.push(`${lamina.documentoNombre}#${lamina.numeroPagina}`);
      return [];
    },
  };
}

beforeEach(async () => {
  db = await createTestDb();
  setDbForTests(db);
  raizStorage = await mkdtemp(path.join(tmpdir(), 'compulsa-conteo-'));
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
    .values({ estudioId: estudio.id, nombre: 'Casa Conteo', zona: 'CABA', tipo: 'nueva' })
    .returning();

  usuarioId = usuario.id;
  obraId = obra.id;

  await subirYProcesar();
});

afterEach(async () => {
  await rm(raizStorage, { recursive: true, force: true });
});

describe('el punto de partida: la carpintería que solo vive en la planilla', () => {
  it('computa UNA, supuesta, y abre la consulta que el arquitecto tipea a mano', async () => {
    const lams = await laminasDeLaObra();
    expect(lams.map((l) => l.codigo)).toEqual(['A-01', 'DET00']);
    expect(lams.map((l) => l.tipo)).toEqual(['planta', 'planilla']);
    expect(lams.map((l) => l.estadoAnalisis)).toEqual(['analizada', 'analizada']);

    const item = await itemPorClave('aberturas.CA01');
    expect(item?.cantNeta).toBe(1);
    expect(item?.origen).toBe('supuesto');

    const consulta = await hallazgoPorClave(CLAVE);
    expect(consulta?.estado).toBe('abierto');
    expect(consulta?.bloqueante).toBe(false);
  });
});

describe('contarEnPlantas', () => {
  it('cuenta en la planta con UNA sola llamada y aplica la cantidad', async () => {
    const resultado = await contarEnPlantas(obraId, { db, storage });

    expect(resultado).toEqual({
      objetivos: 1,
      laminasConsultadas: 1,
      aplicados: 1,
      propuestos: 0,
      sinResultado: 0,
    });
  });

  it('escribe el dato de obra con origen deducido y la planta citada (P1)', async () => {
    await contarEnPlantas(obraId, { db, storage });

    const [planta] = await laminasDeLaObra();
    const [dato] = await db
      .select()
      .from(datosObra)
      .where(and(eq(datosObra.obraId, obraId), eq(datosObra.clave, CLAVE_DATO)));

    expect(dato?.valorJson).toEqual({ valor: 2, unidad: 'u' });
    expect(dato?.origen).toBe('deducido');
    expect(dato?.confianza).toBe(0.8);
    // `definido_por` en null es lo que lo hace reversible desde «Para revisar».
    expect(dato?.definidoPor).toBeNull();
    expect(dato?.fuentesJson).toEqual([
      {
        laminaId: planta.id,
        bbox: [0.15, 0.35, 0.5, 0.4],
        detalle: '2 contadas: sobre el frente, locales 01 y 03',
      },
    ]);
  });

  it('la cantidad sale de la planta, el ítem es deducido y la consulta se cierra sola', async () => {
    await contarEnPlantas(obraId, { db, storage });
    await recomputarObra(obraId, { db });

    const [planta] = await laminasDeLaObra();
    const item = await itemPorClave('aberturas.CA01');

    expect(item?.cantNeta).toBe(2);
    expect(item?.cantCompra).toBe(2);
    expect(item?.origen).toBe('deducido');
    // P1: la planta donde se contaron sostiene el número y queda citada.
    expect(item?.fuentesJson.map((f) => f.laminaId)).toContain(planta.id);

    const consulta = await hallazgoPorClave(CLAVE);
    expect(consulta?.estado).toBe('descartado');
    expect(consulta?.resueltoPor).toBeNull();
  });

  it('audita la corrida y el dato escrito', async () => {
    await contarEnPlantas(obraId, { db, storage });

    const registradas = await acciones();
    expect(registradas).toContain(ACCION_CONTEO);
    expect(registradas).toContain('dato_obra_escrito');
  });

  it('es idempotente: correrla dos veces no escribe ni audita de nuevo', async () => {
    await contarEnPlantas(obraId, { db, storage });
    await recomputarObra(obraId, { db });
    const antes = await acciones();

    const segunda = await contarEnPlantas(obraId, { db, storage });
    const despues = await acciones();

    // La consulta ya está cerrada: no hay nada que contar y la corrida es gratis.
    expect(segunda).toEqual({
      objetivos: 0,
      laminasConsultadas: 0,
      aplicados: 0,
      propuestos: 0,
      sinResultado: 0,
    });
    expect(despues).toEqual(antes);

    const filas = await db
      .select()
      .from(datosObra)
      .where(and(eq(datosObra.obraId, obraId), eq(datosObra.clave, CLAVE_DATO)));
    expect(filas).toHaveLength(1);
  });
});

describe('sin respuesta, el comportamiento de hoy queda intacto', () => {
  it('no toca nada y deja la marca de «pregunté y no aparece»', async () => {
    const llamadas: string[] = [];
    const resultado = await contarEnPlantas(obraId, {
      db,
      storage,
      provider: providerQueCuenta(llamadas),
    });
    await recomputarObra(obraId, { db });

    expect(llamadas).toEqual(['obra-conteo.pdf#1']);
    expect(resultado.sinResultado).toBe(1);
    expect(resultado.aplicados).toBe(0);

    const item = await itemPorClave('aberturas.CA01');
    expect(item?.cantNeta).toBe(1);
    expect(item?.origen).toBe('supuesto');

    const consulta = await hallazgoPorClave(CLAVE);
    expect(consulta?.estado).toBe('abierto');
    expect(consulta?.busquedaJson?.campos).toEqual(['cantidad']);
    expect(consulta?.busquedaJson?.provider).toBe('conteo-test');

    const registradas = await acciones();
    expect(registradas).toContain(ACCION_SIN_RESULTADO);
  });

  it('la marca evita volver a pagar la misma pregunta sobre la misma documentación', async () => {
    const llamadas: string[] = [];
    const provider = providerQueCuenta(llamadas);
    await contarEnPlantas(obraId, { db, storage, provider });

    const segunda = await contarEnPlantas(obraId, { db, storage, provider });

    expect(llamadas).toHaveLength(1);
    expect(segunda.objetivos).toBe(0);
    expect(segunda.laminasConsultadas).toBe(0);
  });

  it('no hay plantas analizadas ⇒ ni una llamada', async () => {
    await db
      .update(laminas)
      .set({ tipo: 'detalle' })
      .where(and(eq(laminas.obraId, obraId), eq(laminas.tipo, 'planta')));

    const llamadas: string[] = [];
    const resultado = await contarEnPlantas(obraId, {
      db,
      storage,
      provider: providerQueCuenta(llamadas),
    });

    expect(llamadas).toEqual([]);
    expect(resultado.laminasConsultadas).toBe(0);
  });
});

describe('lo que el modelo cuenta con poca confianza no entra: se propone', () => {
  it('deja la propuesta con origen conteo_dirigido y la consulta abierta', async () => {
    const [planta] = await laminasDeLaObra();
    const provider: ConteoProvider = {
      nombre: 'conteo-flojo',
      async contarEnLamina() {
        return [
          {
            clave: CLAVE,
            tag: 'CA01',
            cantidad: 3,
            bbox: [0.15, 0.35, 0.5, 0.4],
            donde: 'no se leen bien los rótulos',
            confianza: 0.4,
          },
        ];
      },
    };

    const resultado = await contarEnPlantas(obraId, { db, storage, provider });
    await recomputarObra(obraId, { db });

    expect(resultado.propuestos).toBe(1);
    expect(resultado.aplicados).toBe(0);

    const consulta = await hallazgoPorClave(CLAVE);
    expect(consulta?.estado).toBe('abierto');
    expect(consulta?.valorPropuestoJson).toEqual({
      valores: { cantidad: 3 },
      fuente: {
        laminaId: planta.id,
        bbox: [0.15, 0.35, 0.5, 0.4],
        detalle: '3 contadas: no se leen bien los rótulos',
      },
      confianza: 0.4,
      origen: 'conteo_dirigido',
    });

    // Sin aplicar: la planilla sigue diciendo lo mismo que antes.
    const item = await itemPorClave('aberturas.CA01');
    expect(item?.cantNeta).toBe(1);
    expect(item?.origen).toBe('supuesto');

    const filas = await db
      .select()
      .from(datosObra)
      .where(and(eq(datosObra.obraId, obraId), eq(datosObra.clave, CLAVE_DATO)));
    expect(filas).toHaveLength(0);
  });

  it('la propuesta sobrevive al recompute: no se vuelve a pagar', async () => {
    const provider: ConteoProvider = {
      nombre: 'conteo-flojo',
      async contarEnLamina() {
        return [
          {
            clave: CLAVE,
            tag: 'CA01',
            cantidad: 3,
            bbox: [0.15, 0.35, 0.5, 0.4],
            donde: '',
            confianza: 0.4,
          },
        ];
      },
    };
    await contarEnPlantas(obraId, { db, storage, provider });

    await recomputarObra(obraId, { db });
    await recomputarObra(obraId, { db });

    const consulta = await hallazgoPorClave(CLAVE);
    expect(consulta?.valorPropuestoJson?.origen).toBe('conteo_dirigido');
    expect(consulta?.valorPropuestoJson?.valores).toEqual({ cantidad: 3 });
  });
});

describe('el cap y las sumas', () => {
  it('el cap es de ocho plantas por corrida', () => {
    expect(MAX_LAMINAS_POR_CONTEO).toBe(8);
  });

  it('el cap se cumple de verdad: con doce plantas se abren ocho', async () => {
    // Afirmar que la constante vale 8 no prueba que alguien la mire. Y acá lo
    // que se limita es la plata del arquitecto: cada planta que se abre es una
    // llamada al modelo. El hermano de este módulo —la búsqueda dirigida— tiene
    // su propio test de cap por la misma razón.
    const [planta] = await laminasDeLaObra();
    const { id: _id, ...resto } = planta;
    for (let i = 0; i < 11; i += 1) {
      await db.insert(laminas).values({ ...resto, numeroPagina: 10 + i });
    }

    const abiertas: string[] = [];
    const provider: ConteoProvider = {
      nombre: 'conteo-que-cuenta-llamadas',
      async contarEnLamina(lamina) {
        abiertas.push(lamina.laminaId);
        return [];
      },
    };
    await contarEnPlantas(obraId, { db, storage, provider });

    expect(abiertas).toHaveLength(MAX_LAMINAS_POR_CONTEO);
  });

  it('suma lo de cada planta: la misma carpintería puede estar en dos pisos', async () => {
    // Se duplica la planta para simular el primer piso: dos láminas `planta`
    // analizadas, cada una con su conteo.
    const [planta] = await laminasDeLaObra();
    const { id: _id, ...resto } = planta;
    await db.insert(laminas).values({ ...resto, numeroPagina: 3 });

    const provider: ConteoProvider = {
      nombre: 'conteo-dos-pisos',
      async contarEnLamina(lamina) {
        return [
          {
            clave: CLAVE,
            tag: 'CA01',
            cantidad: lamina.numeroPagina === 3 ? 1 : 2,
            bbox: [0.15, 0.35, 0.5, 0.4],
            donde: lamina.numeroPagina === 3 ? 'primer piso' : 'planta baja',
            confianza: lamina.numeroPagina === 3 ? 0.6 : 0.9,
          },
        ];
      },
    };

    const resultado = await contarEnPlantas(obraId, { db, storage, provider });
    await recomputarObra(obraId, { db });

    expect(resultado.laminasConsultadas).toBe(2);

    const [dato] = await db
      .select()
      .from(datosObra)
      .where(and(eq(datosObra.obraId, obraId), eq(datosObra.clave, CLAVE_DATO)));
    expect(dato?.valorJson.valor).toBe(3);
    // La peor de las dos lecturas: el total vale por su eslabón más flojo.
    expect(dato?.confianza).toBe(0.6);
    expect(dato?.fuentesJson).toHaveLength(2);

    const item = await itemPorClave('aberturas.CA01');
    expect(item?.cantNeta).toBe(3);
    expect(item?.origen).toBe('deducido');
  });
});

describe('la fase, enchufada al pipeline', () => {
  it('procesarDocumento cuenta solo y la planilla sale con la cantidad de la planta', async () => {
    // La obra del `beforeEach` se procesó con el conteo apagado; esta se sube
    // entera de nuevo, con el pipeline completo.
    const [otraObra] = await db
      .insert(obras)
      .values({
        estudioId: (await db.select().from(estudios))[0]!.id,
        nombre: 'Casa Conteo Pipeline',
        zona: 'CABA',
        tipo: 'nueva',
      })
      .returning();
    obraId = otraObra.id;

    await subirYProcesar({ conteo: true });

    const item = await itemPorClave('aberturas.CA01');
    expect(item?.cantNeta).toBe(2);
    expect(item?.origen).toBe('deducido');

    // Y la consulta que el arquitecto contestaba a mano ya no está.
    const consulta = await hallazgoPorClave(CLAVE);
    expect(consulta?.estado).toBe('descartado');

    expect(await acciones()).toContain(ACCION_CONTEO);
  });
});
