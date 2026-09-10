/**
 * La aritmética del plano, enchufada a la cadena de respaldo (§3.2).
 *
 * El caso es el de Segurola 2580: seis consultas
 * `pintura.superficie_ambiente.*` sobre ambientes que el análisis había leído
 * bien, con su numeración de local y todo. Lo que faltaba era la superficie, y
 * el plano la tenía escrita en dos números. Este test es el contrato de que el
 * sistema los usa: con `anchoM` y `largoM` acotados, la pintura computa sola,
 * el ítem sale marcado `deducido` citando la lámina del ambiente, y la bandeja
 * queda **sin** esa consulta.
 *
 * Se prueba acá y no en unit porque lo que importa es lo que queda escrito: los
 * ítems, los hallazgos que **no** se abren y la idempotencia de repetirlo.
 */
import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';

import { setDbForTests, type Db } from '@/db/client';
import {
  auditoria,
  computoItems,
  deducciones,
  documentos,
  entidades,
  estudios,
  hallazgos,
  laminas,
  obras,
  usuarios,
  type ComputoItem,
} from '@/db/schema';
import type { CamposDeducidos, EntidadPersistida } from '@/lib/computo/engine';
import { aplicarDerivaciones, recomputarObra } from '@/lib/pipeline/recomputar';
import type { Origen } from '@/types/domain';

import { createTestDb } from '../helpers/test-db';

/** Las dos cotas que la planta escribe, y lo que se saca de ellas. */
const ANCHO_M = 3.2;
const LARGO_M = 4.1;
const SUPERFICIE_M2 = 13.12; // 3,20 × 4,10
const PERIMETRO_M = 14.6; // 2 × (3,20 + 4,10)

let db: Db;
let obraId: string;
let laminaId: string;

/** Alta mínima de una obra con UNA planta y UN ambiente con estos atributos. */
async function armarObra(atributos: Record<string, number | string>): Promise<void> {
  const [estudio] = await db.insert(estudios).values({ nombre: 'Estudio Segurola' }).returning();
  const [usuario] = await db
    .insert(usuarios)
    .values({
      estudioId: estudio.id,
      email: 'arq@segurola.ar',
      nombre: 'Ana Arquitecta',
      passwordHash: 'x',
      rol: 'titular',
    })
    .returning();
  const [obra] = await db
    .insert(obras)
    .values({ estudioId: estudio.id, nombre: 'Segurola 2580', zona: 'CABA', tipo: 'nueva' })
    .returning();
  const [documento] = await db
    .insert(documentos)
    .values({
      obraId: obra.id,
      nombreArchivo: 'planta.pdf',
      tipo: 'plano',
      archivoRef: 'demo/planta.pdf',
      mime: 'application/pdf',
      hash: 'sha256-demo',
      subidoPor: usuario.id,
    })
    .returning();
  const [lamina] = await db
    .insert(laminas)
    .values({
      documentoId: documento.id,
      obraId: obra.id,
      numeroPagina: 1,
      archivoRef: 'demo/planta-p1.pdf',
      estadoAnalisis: 'analizada',
      tipo: 'planta',
      codigo: 'A-01',
      escala: '1:100',
      escalaConfiable: true,
    })
    .returning();

  obraId = obra.id;
  laminaId = lamina.id;

  await db.insert(entidades).values({
    obraId: obra.id,
    laminaId: lamina.id,
    tipo: 'ambiente',
    nombre: '01 Estar/Comedor',
    atributosJson: atributos,
    estadoReforma: 'na',
    fuentesJson: [{ laminaId: lamina.id, bbox: [0.1, 0.2, 0.3, 0.25], detalle: '01 Estar/Comedor' }],
    confianza: 0.9,
  });
}

/** El ambiente acotado del caso real: dos cotas, altura de local y vanos. */
const ACOTADO = { anchoM: ANCHO_M, largoM: LARGO_M, alturaM: 2.6, vanosM2: 2 };

function itemPorClave(clave: string): Promise<ComputoItem | undefined> {
  return db
    .select()
    .from(computoItems)
    .where(and(eq(computoItems.obraId, obraId), eq(computoItems.claveItem, clave)))
    .then((filas) => filas[0]);
}

function clavesDeHallazgos(): Promise<string[]> {
  return db
    .select({ clave: hallazgos.clave, estado: hallazgos.estado })
    .from(hallazgos)
    .where(eq(hallazgos.obraId, obraId))
    .then((filas) => filas.filter((f) => f.estado === 'abierto').map((f) => f.clave));
}

beforeEach(async () => {
  db = await createTestDb();
  setDbForTests(db);
});

describe('recompute · la aritmética del plano', () => {
  it('sin las cotas, la superficie es una consulta: el caso que había que arreglar', async () => {
    await armarObra({ alturaM: 2.6, vanosM2: 2 });
    await recomputarObra(obraId, { db });

    expect(await clavesDeHallazgos()).toContain('pintura.superficie_ambiente.01 Estar/Comedor');
    expect(await itemPorClave('pintura.latex_cielorrasos')).toBeUndefined();
  });

  it('con las dos cotas acotadas, la pintura computa y no hay consulta', async () => {
    await armarObra(ACOTADO);
    await recomputarObra(obraId, { db });

    const abiertos = await clavesDeHallazgos();
    expect(abiertos).not.toContain('pintura.superficie_ambiente.01 Estar/Comedor');
    expect(abiertos.filter((clave) => clave.startsWith('pintura.superficie_ambiente.'))).toEqual([]);
    expect(abiertos.filter((clave) => clave.startsWith('pintura.perimetro_ambiente.'))).toEqual([]);

    // Cielorraso = la superficie derivada: 13,12 m² × 2 manos / 10 m²/L.
    const cielorrasos = await itemPorClave('pintura.latex_cielorrasos');
    expect(Number(cielorrasos?.cantNeta)).toBe(2.62);

    // Paredes = perímetro derivado × altura − vanos = 14,60 × 2,60 − 2 = 35,96 m².
    const paredes = await itemPorClave('pintura.latex_paredes');
    expect(Number(paredes?.cantNeta)).toBe(7.19);
  });

  it('el ítem sale marcado `deducido` y cita la lámina del ambiente (P1)', async () => {
    await armarObra(ACOTADO);
    await recomputarObra(obraId, { db });

    const cielorrasos = await itemPorClave('pintura.latex_cielorrasos');
    expect(cielorrasos?.origen).toBe('deducido');
    expect(cielorrasos?.fuentesJson.map((fuente) => fuente.laminaId)).toEqual([laminaId]);
    expect(cielorrasos?.fuentesJson[0]?.bbox).toEqual([0.1, 0.2, 0.3, 0.25]);
  });

  it('la derivación le gana a la medición gráfica: el número escrito manda', async () => {
    await armarObra(ACOTADO);
    // Lo que `procesar.ts` escribe al medir el rectángulo del dibujo — que bien
    // puede ser el del rótulo del local, y por eso está un escalón más abajo en
    // la cadena de respaldo (§5.2).
    await db.insert(deducciones).values({
      obraId,
      entidadId: (await db.select().from(entidades).where(eq(entidades.obraId, obraId)))[0].id,
      campo: 'superficieM2',
      regla: 'medicion_grafica',
      fuentesJson: [{ laminaId, bbox: [0.1, 0.2, 0.3, 0.25] }],
      valorJson: { superficieM2: 41 },
      confianza: 0.5,
      estado: 'validada',
      validadoPor: null,
    });

    await recomputarObra(obraId, { db });

    // 13,12 m² (las cotas) y no 41 m² (el rectángulo): 2,62 L, no 8,20 L.
    const cielorrasos = await itemPorClave('pintura.latex_cielorrasos');
    expect(Number(cielorrasos?.cantNeta)).toBe(2.62);
    expect(cielorrasos?.origen).toBe('deducido');
  });

  it('repetir el recompute no deja un solo diff fantasma', async () => {
    await armarObra(ACOTADO);
    await recomputarObra(obraId, { db });

    const antes = await db.select().from(auditoria).where(eq(auditoria.obraId, obraId));
    await recomputarObra(obraId, { db });
    await recomputarObra(obraId, { db });
    const despues = await db.select().from(auditoria).where(eq(auditoria.obraId, obraId));

    expect(despues.length).toBe(antes.length);
    expect(Number((await itemPorClave('pintura.latex_cielorrasos'))?.cantNeta)).toBe(2.62);
  });

  it('la superficie derivada no se escribe en la entidad: es una capa del recompute', async () => {
    await armarObra(ACOTADO);
    await recomputarObra(obraId, { db });

    const [fila] = await db.select().from(entidades).where(eq(entidades.obraId, obraId));
    expect(fila.atributosJson.superficieM2).toBeUndefined();
    expect(fila.atributosJson.perimetroM).toBeUndefined();
    // Y los números que la cuenta usa siguen siendo los que el plano escribió.
    expect(fila.atributosJson.anchoM).toBe(ANCHO_M);
    expect(fila.atributosJson.largoM).toBe(LARGO_M);
    expect(SUPERFICIE_M2 * 2).toBeCloseTo(26.24, 2);
    expect(PERIMETRO_M).toBe(14.6);
  });
});

describe('aplicarDerivaciones: la derivación no le lava el origen a sus operandos', () => {
  const muro = (atributos: Record<string, number | string | boolean | null>): EntidadPersistida => ({
    id: 'm1', laminaId: 'l1', tipo: 'muro', nombre: 'M1',
    bbox: [0, 0, 1, 1], confianza: 0.9, estadoReforma: 'nueva', atributos,
  });

  it('un largo MEDIDO da una superficie inferida, no deducida', () => {
    // El caso que importa: `largoM` salió de medir el dibujo (`medicion_grafica`
    // ⇒ `inferido`, la evidencia más débil que el sistema produce). La
    // superficie que se calcula con él no puede salir con mejor cara de la que
    // se ganó: si dijera `deducido`, el arquitecto leería «lo saqué de otra
    // lámina» sobre un número que salió de un rectángulo.
    const campos: CamposDeducidos = new Map([
      ['m1', new Map<string, Origen>([['largoM', 'inferido']])],
    ]);
    const { campos: salida } = aplicarDerivaciones([muro({ largoM: 6, alturaM: 2.6 })], campos);
    expect(salida.get('m1')?.get('superficieM2')).toBe('inferido');
  });

  it('con los dos operandos escritos, la superficie es deducida', () => {
    const { campos: salida } = aplicarDerivaciones([muro({ largoM: 6, alturaM: 2.6 })], new Map());
    expect(salida.get('m1')?.get('superficieM2')).toBe('deducido');
  });
});
