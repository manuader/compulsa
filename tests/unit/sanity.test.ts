import { describe, expect, it } from 'vitest';

import type { EntidadPersistida } from '@/lib/computo/engine';
import { computarObra } from '@/lib/computo/engine';
import { sanityChecks } from '@/lib/computo/sanity';

function terminacion(over: Partial<EntidadPersistida> & { id: string }): EntidadPersistida {
  return {
    laminaId: 'L1',
    tipo: 'terminacion',
    nombre: 'Piso Living',
    bbox: [0.2, 0.2, 0.3, 0.25],
    confianza: 0.9,
    estadoReforma: 'na',
    atributos: { superficieM2: 12, ubicacion: 'piso', ambiente: 'Living', material: 'porcelanato' },
    ...over,
  };
}

const pisoLiving = terminacion({ id: 'p1' });

function cieloLiving(superficieM2: number): EntidadPersistida {
  return terminacion({
    id: 'c1',
    nombre: 'Cielorraso Living',
    laminaId: 'L2',
    bbox: [0.2, 0.6, 0.3, 0.25],
    atributos: { superficieM2, ubicacion: 'cielorraso', ambiente: 'Living' },
  });
}

describe('sanity: m² de piso vs. m² de cielorraso por ambiente', () => {
  it('una diferencia dentro del 10% no dice nada', () => {
    expect(sanityChecks([pisoLiving, cieloLiving(12.5)])).toEqual([]); // 4,17%
  });

  it('el 10% justo todavía no es inconsistencia', () => {
    const piso = terminacion({ id: 'p9', atributos: { superficieM2: 10, ubicacion: 'piso', ambiente: 'Living' } });
    expect(sanityChecks([piso, cieloLiving(11)])).toEqual([]);
  });

  it('más del 10% de diferencia es una inconsistencia no bloqueante que cita las dos fuentes', () => {
    const hallazgos = sanityChecks([pisoLiving, cieloLiving(15)]); // 25%

    expect(hallazgos).toHaveLength(1);
    const [hallazgo] = hallazgos;
    expect(hallazgo!.clave).toBe('sanity.piso_cielo.Living');
    expect(hallazgo!.tipo).toBe('inconsistencia');
    expect(hallazgo!.rubro).toBeNull();
    expect(hallazgo!.bloqueante).toBe(false);
    expect(hallazgo!.descripcion).toContain('25%');
    expect(hallazgo!.fuentes).toEqual([
      { laminaId: 'L1', bbox: [0.2, 0.2, 0.3, 0.25], detalle: 'Piso Living' },
      { laminaId: 'L2', bbox: [0.2, 0.6, 0.3, 0.25], detalle: 'Cielorraso Living' },
    ]);
  });

  it('no compara ambientes que no tienen las dos terminaciones', () => {
    expect(sanityChecks([pisoLiving])).toEqual([]);
    expect(sanityChecks([cieloLiving(30)])).toEqual([]);
  });

  it('suma las terminaciones del mismo ambiente antes de comparar', () => {
    const mediaPieza = terminacion({
      id: 'p2',
      nombre: 'Piso Living (2)',
      bbox: [0.5, 0.2, 0.1, 0.25],
      atributos: { superficieM2: 3, ubicacion: 'piso', ambiente: 'Living' },
    });
    // 12 + 3 = 15 m² de piso contra 15 de cielorraso: cierran.
    expect(sanityChecks([pisoLiving, mediaPieza, cieloLiving(15)])).toEqual([]);
  });

  it('revisa cada ambiente por separado', () => {
    const pisoCocina = terminacion({
      id: 'p3',
      nombre: 'Piso Cocina',
      atributos: { superficieM2: 8, ubicacion: 'piso', ambiente: 'Cocina' },
    });
    const cieloCocina = terminacion({
      id: 'c3',
      nombre: 'Cielorraso Cocina',
      atributos: { superficieM2: 4, ubicacion: 'cielorraso', ambiente: 'Cocina' },
    });

    const hallazgos = sanityChecks([pisoLiving, cieloLiving(12.5), pisoCocina, cieloCocina]);
    expect(hallazgos.map((h) => h.clave)).toEqual(['sanity.piso_cielo.Cocina']);
  });

  it('ignora terminaciones sin ambiente o sin superficie', () => {
    const huerfana = terminacion({
      id: 'p4',
      atributos: { superficieM2: 40, ubicacion: 'piso' },
    });
    const sinSuperficie = terminacion({
      id: 'c4',
      atributos: { ubicacion: 'cielorraso', ambiente: 'Living' },
    });
    expect(sanityChecks([huerfana, sinSuperficie, pisoLiving])).toEqual([]);
  });
});

describe('computarObra: plantillas + sanity + confianza', () => {
  const tabique = terminacion({
    id: 't1',
    tipo: 'tabique',
    nombre: 'T1',
    bbox: [0.1, 0.1, 0.4, 0.02],
    atributos: { largoM: 5, alturaM: 2.6, caras: 2, tipo: 'durlock' },
  });
  const ambiente = terminacion({
    id: 'a1',
    tipo: 'ambiente',
    nombre: 'Living',
    bbox: [0.2, 0.2, 0.3, 0.25],
    atributos: { superficieM2: 12, perimetroM: 14, alturaM: 2.6, vanosM2: 3.5 },
  });
  const muro = terminacion({
    id: 'm1',
    tipo: 'muro',
    nombre: 'M1',
    bbox: [0.1, 0.8, 0.5, 0.03],
    atributos: { largoM: 6, alturaM: 2.6, tipo: 'mamposteria' },
  });
  const ventana = terminacion({
    id: 'v1',
    tipo: 'abertura',
    nombre: 'V2',
    bbox: [0.35, 0.1, 0.05, 0.05],
    atributos: { tag: 'V2', tipologia: 'ventana', anchoM: 1.2, altoM: 1.5 },
  });

  const obra = [tabique, ambiente, muro, ventana, pisoLiving, cieloLiving(15)];

  it('corre los rubros en orden y suma los sanity checks de obra', () => {
    const { items, hallazgos } = computarObra(obra, 'nueva');

    expect(items.map((i) => i.rubro)).toEqual([
      'aberturas',
      'seco',
      'seco',
      'seco',
      'seco',
      'seco',
      'seco',
      'pintura',
      'pintura',
      'gruesa',
      'gruesa',
      'gruesa',
      'gruesa',
      // El piso del Living declara su material: solado + contrapiso + carpeta.
      'terminaciones',
      'terminaciones',
      'terminaciones',
    ]);
    expect(items.find((i) => i.claveItem === 'seco.placas')!.cantCompra).toBe(31.68);
    expect(items.find((i) => i.claveItem === 'pintura.latex_paredes')!.cantCompra).toBe(7);
    expect(items.find((i) => i.claveItem === 'gruesa.ladrillos')!.cantCompra).toBe(396);
    expect(items.find((i) => i.claveItem === 'terminaciones.solado.porcelanato')!.cantNeta).toBe(12);

    expect(hallazgos.map((h) => h.clave)).toEqual(['sanity.piso_cielo.Living']);
    expect(hallazgos[0]!.rubro).toBeNull();
  });

  it('todo ítem sale con fuentes y confianza (P1)', () => {
    const { items } = computarObra(obra, 'nueva');
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) {
      expect(item.fuentes.length).toBeGreaterThan(0);
      expect(item.confianza).toBeGreaterThanOrEqual(0.7);
      expect(item.claveItem.startsWith(`${item.rubro}.`)).toBe(true);
    }
  });

  it('permite computar solo algunos rubros', () => {
    const { items } = computarObra(obra, 'nueva', ['seco', 'pintura']);
    expect(new Set(items.map((i) => i.rubro))).toEqual(new Set(['seco', 'pintura']));
  });

  it('no repite hallazgos con la misma clave (idempotencia)', () => {
    // Dos tabiques con el mismo nombre y sin largo dan la misma clave: el
    // engine la deduplica. (La altura ya no genera una clave por entidad: la
    // agrupa la cadena de respaldo, que es otra cosa y se prueba en su rubro.)
    const sinLargo = terminacion({
      id: 't2',
      tipo: 'tabique',
      nombre: 'T9',
      atributos: { alturaM: 2.6, tipo: 'durlock' },
    });
    const otroSinLargo = { ...sinLargo, id: 't3', bbox: [0.4, 0.4, 0.2, 0.02] as EntidadPersistida['bbox'] };
    const { hallazgos } = computarObra([sinLargo, otroSinLargo], 'nueva', ['seco']);

    expect(hallazgos.map((h) => h.clave)).toEqual(['seco.largo_tabiques.T9']);
  });

  it('una obra sin entidades no computa nada ni inventa hallazgos', () => {
    expect(computarObra([], 'nueva')).toEqual({ items: [], hallazgos: [] });
  });
});

/**
 * El detector de duplicados que el umbral hacía por accidente.
 *
 * Mientras el gate del §11.b estuvo en 0,70, la deducción de continuidad entre
 * dos láminas que el cruce no había unificado quedaba apenas abajo (0,85 × 0,8 =
 * 0,68): el ítem no computaba y el arquitecto recibía una consulta. Con el
 * umbral en 0,50 esa deducción entra, los dos tabiques computan enteros y el
 * expediente sale con 52 m² donde van 26, sin decir nada. La red explícita va
 * acá.
 */
describe('sanity: el mismo elemento contado dos veces (unificación que no ocurrió)', () => {
  function tabique(over: Partial<EntidadPersistida> & { id: string }): EntidadPersistida {
    return {
      laminaId: 'L1',
      tipo: 'tabique',
      nombre: 'T1',
      bbox: [0.1, 0.1, 0.4, 0.02],
      confianza: 0.9,
      estadoReforma: 'na',
      atributos: { largoM: 5, alturaM: 2.6, tipo: 'durlock' },
      ...over,
    };
  }

  /** El T1 de la planta y el T1 del corte: dos filas de la base, un solo muro. */
  const enPlanta = tabique({ id: 't-planta' });
  const enCorte = tabique({ id: 't-corte', laminaId: 'L2', bbox: [0.3, 0.5, 0.4, 0.02] });

  it('mismo tipo y nombre en dos láminas, sin elemento_id: avisa del doble cómputo', () => {
    const hallazgos = sanityChecks([enPlanta, enCorte]);

    expect(hallazgos).toHaveLength(1);
    const [hallazgo] = hallazgos;
    expect(hallazgo!.clave).toBe('sanity.posible_duplicado.tabique.T1');
    expect(hallazgo!.tipo).toBe('inconsistencia');
    expect(hallazgo!.rubro).toBeNull();
    expect(hallazgo!.bloqueante).toBe(false);
    expect(hallazgo!.descripcion).toContain('T1');
    expect(hallazgo!.descripcion).toContain('2 láminas');
    expect(hallazgo!.descripcion).toContain('duplicada');
    // Las dos láminas van citadas (P1): es así como la bandeja las nombra por su
    // rótulo. El id de la lámina NO se imprime en un texto que lee el arquitecto
    // (misma regla que `refDeLamina` en `pipeline/cruce.ts`).
    expect(hallazgo!.fuentes).toEqual([
      { laminaId: 'L1', bbox: [0.1, 0.1, 0.4, 0.02], detalle: 'T1' },
      { laminaId: 'L2', bbox: [0.3, 0.5, 0.4, 0.02], detalle: 'T1' },
    ]);
    expect(hallazgo!.descripcion).not.toContain('L1');
    expect(hallazgo!.descripcion).not.toContain('L2');
  });

  it('con el mismo elemento_id no dice nada: la unificación hizo su trabajo', () => {
    const unificados = [
      { ...enPlanta, elementoId: 'el-1' },
      { ...enCorte, elementoId: 'el-1' },
    ];
    expect(sanityChecks(unificados)).toEqual([]);
  });

  it('un solo T1 no es un duplicado', () => {
    expect(sanityChecks([enPlanta])).toEqual([]);
  });

  it('dos T1 en la MISMA lámina no son asunto de este chequeo', () => {
    const otro = tabique({ id: 't-planta-2', bbox: [0.1, 0.7, 0.4, 0.02] });
    expect(sanityChecks([enPlanta, otro])).toEqual([]);
  });

  it('un nombre que se repite dentro de una lámina no es un identificador', () => {
    // "Boca de luz" es una categoría, no el nombre de una cosa: quince en la
    // planta de PB y doce en la de PA son veintisiete bocas distintas, no un
    // duplicado. Que el nombre se repita dentro de una lámina es lo que lo
    // delata, y el chequeo se calla.
    const boca = (id: string, laminaId: string, x: number): EntidadPersistida => ({
      id,
      laminaId,
      tipo: 'boca',
      nombre: 'Boca de luz',
      bbox: [x, 0.3, 0.02, 0.02],
      confianza: 0.9,
      estadoReforma: 'na',
      atributos: { tipo: 'luz', circuito: 'C1' },
    });
    expect(sanityChecks([boca('b1', 'L1', 0.1), boca('b2', 'L1', 0.4), boca('b3', 'L2', 0.1)])).toEqual([]);
  });

  it('la misma carpintería en la planta y en la planilla no es un duplicado', () => {
    // El rubro aberturas ya agrupa por tag entre láminas (`rubros/aberturas.ts`):
    // la V2 dibujada y la V2 listada son UNA ventana y se computa una sola vez.
    const enPlantaV2: EntidadPersistida = {
      id: 'v-planta',
      laminaId: 'L1',
      tipo: 'abertura',
      nombre: 'V2',
      bbox: [0.35, 0.1, 0.05, 0.05],
      confianza: 0.9,
      estadoReforma: 'na',
      atributos: { tag: 'V2', tipologia: 'ventana' },
    };
    const enPlanilla: EntidadPersistida = {
      ...enPlantaV2,
      id: 'v-planilla',
      laminaId: 'L3',
      bbox: [0.1, 0.4, 0.6, 0.04],
      atributos: { tag: 'V2', tipologia: 'ventana', anchoM: 1.2, altoM: 1.5 },
    };
    expect(sanityChecks([enPlantaV2, enPlanilla])).toEqual([]);
  });

  it('el mismo tag escrito distinto en cada lámina es el mismo tag', () => {
    const comoLoEscribeElCorte = tabique({
      id: 't-corte',
      nombre: 't 1',
      laminaId: 'L2',
      bbox: [0.3, 0.5, 0.4, 0.02],
    });
    const hallazgos = sanityChecks([enPlanta, comoLoEscribeElCorte]);
    expect(hallazgos.map((h) => h.clave)).toEqual(['sanity.posible_duplicado.tabique.T1']);
  });

  it('el mismo nombre con distinto tipo son dos cosas distintas', () => {
    const muro: EntidadPersistida = {
      ...enCorte,
      id: 'm-corte',
      tipo: 'muro',
      atributos: { largoM: 5, alturaM: 2.6, tipo: 'mamposteria' },
    };
    expect(sanityChecks([enPlanta, muro])).toEqual([]);
  });

  it('una entidad sin ningún dato no aportó cantidad al cómputo', () => {
    const soloElNombre = tabique({ id: 't-corte', laminaId: 'L2', atributos: {} });
    expect(sanityChecks([enPlanta, soloElNombre])).toEqual([]);
  });

  it('tres láminas se cuentan y se citan las tres', () => {
    const enDetalle = tabique({ id: 't-detalle', laminaId: 'L3', bbox: [0.5, 0.5, 0.2, 0.02] });
    const hallazgos = sanityChecks([enCorte, enDetalle, enPlanta]);

    expect(hallazgos).toHaveLength(1);
    expect(hallazgos[0]!.descripcion).toContain('3 láminas');
    // Ordenadas por lámina: el orden en que Postgres devuelve las filas no es
    // estable y el hallazgo tiene que serlo.
    expect(hallazgos[0]!.fuentes.map((f) => f.laminaId)).toEqual(['L1', 'L2', 'L3']);
  });

  it('el motor lo emite junto con los ítems, y no frena ninguna aprobación', () => {
    const { items, hallazgos } = computarObra([enPlanta, enCorte], 'nueva', ['seco']);

    // 5 m × 2,60 m × 2 caras = 26 m² por tabique, y los dos computan enteros:
    // exactamente los 52 m² que este chequeo existe para hacer visibles.
    expect(items.find((item) => item.claveItem === 'seco.placas')!.cantNeta).toBe(52);

    const aviso = hallazgos.find((h) => h.clave === 'sanity.posible_duplicado.tabique.T1');
    expect(aviso).toBeDefined();
    expect(aviso!.bloqueante).toBe(false);
  });
});
