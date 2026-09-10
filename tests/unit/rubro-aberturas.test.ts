import { describe, expect, it } from 'vitest';

import { computarObra, type EntidadPersistida } from '@/lib/computo/engine';
import { plantillaAberturas } from '@/lib/rubros/aberturas';
import type { DatoObraResuelto } from '@/types/domain';

function abertura(over: Partial<EntidadPersistida> & { id: string }): EntidadPersistida {
  return {
    laminaId: 'L1',
    tipo: 'abertura',
    nombre: 'V2',
    bbox: [0.1, 0.1, 0.05, 0.05],
    confianza: 0.92,
    estadoReforma: 'na',
    atributos: { tag: 'V2', tipologia: 'ventana', anchoM: 1.2, altoM: 1.5 },
    ...over,
  };
}

const v2a = abertura({ id: 'e1' });
const v2b = abertura({ id: 'e2', bbox: [0.3, 0.1, 0.05, 0.05], confianza: 0.88 });
const p1SinAlto = abertura({
  id: 'e3',
  nombre: 'P1',
  bbox: [0.5, 0.1, 0.05, 0.1],
  atributos: { tag: 'P1', tipologia: 'puerta', anchoM: 0.9 },
});

describe('plantilla aberturas', () => {
  it('agrupa por tag y computa una unidad por abertura', () => {
    const { items, hallazgos } = plantillaAberturas.computar([v2a, v2b], 'nueva');

    expect(hallazgos).toEqual([]);
    expect(items).toHaveLength(1);
    const [v2] = items;
    expect(v2!.claveItem).toBe('aberturas.V2');
    expect(v2!.rubro).toBe('aberturas');
    expect(v2!.descripcion).toBe('Ventana V2 (1,20 × 1,50 m)');
    expect(v2!.unidad).toBe('u');
    expect(v2!.cantNeta).toBe(2);
    expect(v2!.desperdicioPct).toBe(0);
    expect(v2!.cantCompra).toBe(2);
    expect(v2!.presentacion).toBe('a medida');
    expect(v2!.origen).toBe('explicito');
    expect(v2!.confianza).toBe(0.88); // la peor de las dos entidades
    expect(v2!.fuentes).toHaveLength(2);
  });

  it('sin medidas de vano no computa la abertura: hallazgo bloqueante con targetRef', () => {
    const { items, hallazgos } = plantillaAberturas.computar([v2a, v2b, p1SinAlto], 'nueva');

    expect(items.map((i) => i.claveItem)).toEqual(['aberturas.V2']);
    expect(items[0]!.cantNeta).toBe(2);

    expect(hallazgos).toHaveLength(1);
    const [falta] = hallazgos;
    expect(falta!.clave).toBe('aberturas.medidas_vano.P1');
    expect(falta!.tipo).toBe('faltante');
    expect(falta!.rubro).toBe('aberturas');
    expect(falta!.bloqueante).toBe(true);
    expect(falta!.targetRef).toEqual({ entidadId: 'e3', campos: ['altoM'] });
    expect(falta!.fuentes).toEqual([
      { laminaId: 'L1', bbox: [0.5, 0.1, 0.05, 0.1], detalle: 'P1' },
    ]);
    expect(falta!.descripcion).toContain('alto');
  });

  it('emite un solo hallazgo por tag aunque falten las dos medidas', () => {
    const sinNada = abertura({ id: 'e9', nombre: 'V9', atributos: { tag: 'V9', tipologia: 'ventana' } });
    const { items, hallazgos } = plantillaAberturas.computar([sinNada], 'nueva');

    expect(items).toEqual([]);
    expect(hallazgos).toHaveLength(1);
    expect(hallazgos[0]!.clave).toBe('aberturas.medidas_vano.V9');
    // Las DOS medidas en un solo target: responder solo el ancho y que
    // reaparezca la consulta por el alto es el bug que esto cierra.
    expect(hallazgos[0]!.targetRef).toEqual({ entidadId: 'e9', campos: ['anchoM', 'altoM'] });
  });
});

describe('plantilla aberturas: reglas de reforma', () => {
  it('lo existente no se computa', () => {
    const existente = abertura({ id: 'e4', estadoReforma: 'existente' });
    const { items, hallazgos } = plantillaAberturas.computar([existente], 'reforma');

    expect(items).toEqual([]);
    expect(hallazgos).toEqual([]);
  });

  it('lo que se demuele NO es de este rubro: lo cuenta demolición', () => {
    const aDemoler = abertura({
      id: 'e5',
      nombre: 'V1',
      estadoReforma: 'demoler',
      atributos: { tag: 'V1', tipologia: 'ventana', anchoM: 1, altoM: 1 },
    });
    const { items, hallazgos } = plantillaAberturas.computar([aDemoler], 'reforma');

    // Antes salía `aberturas.retiro.V1`; con el rubro `demolicion` (§5.7) eso
    // pedía el mismo retiro dos veces en la misma planilla.
    expect(items).toEqual([]);
    expect(hallazgos).toEqual([]);
  });

  it('una carpintería a retirar tampoco pide medidas de vano', () => {
    const aDemoler = abertura({
      id: 'e6',
      nombre: 'P9',
      estadoReforma: 'demoler',
      atributos: { tag: 'P9', tipologia: 'puerta' },
    });
    const { items, hallazgos } = plantillaAberturas.computar([aDemoler], 'reforma');

    expect(items).toEqual([]);
    expect(hallazgos).toEqual([]);
  });

  it('lo nuevo se computa aunque en la obra haya carpinterías a retirar', () => {
    const aDemoler = abertura({
      id: 'e7',
      nombre: 'P9',
      bbox: [0.6, 0.6, 0.1, 0.1],
      estadoReforma: 'demoler',
      atributos: { tag: 'P9', tipologia: 'puerta' },
    });
    const { items } = plantillaAberturas.computar([abertura({ id: 'e1' }), aDemoler], 'reforma');

    expect(items.map((i) => i.claveItem)).toEqual(['aberturas.V2']);
    expect(items[0]!.fuentes).toHaveLength(1); // ni su lámina se cuela
  });
});

// ---------------------------------------------------------------------------
// La planta cuenta, la planilla especifica (fix del doble conteo plano↔planilla)
// ---------------------------------------------------------------------------

describe('plantilla aberturas: cuántas hay según el tipo de lámina', () => {
  /** A-01 planta, A-05 planilla de carpinterías, A-02 corte. */
  const LAMINAS = [
    { id: 'planta', tipo: 'planta' as const },
    { id: 'planilla', tipo: 'planilla' as const },
    { id: 'corte', tipo: 'corte' as const },
    { id: 'planta2', tipo: 'planta' as const },
  ];

  const enPlanta = abertura({ id: 'p1', laminaId: 'planta' });
  const enPlanilla = abertura({ id: 'q1', laminaId: 'planilla', bbox: [0.5, 0.5, 0.1, 0.1] });

  it('la misma V2 en la planta y en la planilla es UNA sola, con las fuentes de las dos', () => {
    const { items } = plantillaAberturas.computar([enPlanta, enPlanilla], 'nueva', LAMINAS);

    expect(items).toHaveLength(1);
    expect(items[0]!.claveItem).toBe('aberturas.V2');
    expect(items[0]!.cantNeta).toBe(1);
    expect(items[0]!.cantCompra).toBe(1);
    expect(items[0]!.origen).toBe('explicito');
    // La planilla no suma cantidad, pero sí es documentación del ítem (P1).
    expect(items[0]!.fuentes.map((f) => f.laminaId)).toEqual(['planta', 'planilla']);
  });

  it('la misma V2 dibujada en dos plantas son dos ventanas', () => {
    const otraPlanta = abertura({ id: 'p2', laminaId: 'planta2', bbox: [0.6, 0.2, 0.05, 0.05] });
    const { items } = plantillaAberturas.computar(
      [enPlanta, otraPlanta, enPlanilla],
      'nueva',
      LAMINAS,
    );

    expect(items[0]!.cantNeta).toBe(2);
    expect(items[0]!.fuentes).toHaveLength(3);
  });

  it('sin planta, cuenta lo que haya fuera de la planilla', () => {
    const enCorte = abertura({ id: 'c1', laminaId: 'corte', bbox: [0.2, 0.7, 0.05, 0.05] });
    const { items, hallazgos } = plantillaAberturas.computar(
      [enCorte, enPlanilla],
      'nueva',
      LAMINAS,
    );

    expect(items[0]!.cantNeta).toBe(1);
    expect(items[0]!.origen).toBe('explicito');
    expect(hallazgos).toEqual([]);
  });

  it('si solo está en la planilla se computa una y se avisa: la planilla no dice cuántas hay', () => {
    const { items, hallazgos } = plantillaAberturas.computar([enPlanilla], 'nueva', LAMINAS);

    expect(items[0]!.cantNeta).toBe(1);
    expect(items[0]!.origen).toBe('supuesto');
    expect(hallazgos).toHaveLength(1);
    expect(hallazgos[0]!.clave).toBe('aberturas.cantidad_planilla.V2');
    expect(hallazgos[0]!.checklistItem).toBe('aberturas.cantidad_planilla');
    expect(hallazgos[0]!.tipo).toBe('supuesto');
    expect(hallazgos[0]!.bloqueante).toBe(false);
    expect(hallazgos[0]!.descripcion).toContain('computé una sola');
  });

  it('con el dato de obra, la cantidad sale de la planta y el ítem no es supuesto', () => {
    const contadas: DatoObraResuelto = {
      clave: 'cantidad_abertura.V2',
      valor: 3,
      unidad: 'u',
      origen: 'deducido',
      fuentes: [{ laminaId: 'planta', bbox: [0.15, 0.35, 0.5, 0.4], detalle: '3 contadas' }],
      confianza: 0.8,
    };
    const { items, hallazgos, origenPorEntidad } = plantillaAberturas.computar(
      [enPlanilla],
      'nueva',
      LAMINAS,
      new Map([[contadas.clave, contadas]]),
    );

    expect(items[0]!.cantNeta).toBe(3);
    expect(items[0]!.origen).toBe('explicito'); // el engine lo degrada con el mapa
    // P1: la planta donde se contaron queda citada además de la fila de la planilla.
    expect(items[0]!.fuentes.map((f) => f.laminaId)).toEqual(['planilla', 'planta']);
    expect(origenPorEntidad?.get('q1')?.get('cantidad')).toBe('deducido');
    // Ya no es un supuesto: la consulta que el arquitecto tipeaba a mano no se abre.
    expect(hallazgos).toEqual([]);
  });

  it('un dato de obra que no es un entero positivo no respalda una cantidad', () => {
    const rota: DatoObraResuelto = {
      clave: 'cantidad_abertura.V2',
      valor: 2.5,
      unidad: 'u',
      origen: 'deducido',
      fuentes: [{ laminaId: 'planta', bbox: [0.15, 0.35, 0.5, 0.4] }],
      confianza: 0.8,
    };
    const { items, hallazgos } = plantillaAberturas.computar(
      [enPlanilla],
      'nueva',
      LAMINAS,
      new Map([[rota.clave, rota]]),
    );

    expect(items[0]!.cantNeta).toBe(1);
    expect(items[0]!.origen).toBe('supuesto');
    expect(hallazgos).toHaveLength(1);
  });

  it('lo dibujado en la planta le gana al dato de obra: contar instancias es más fuerte', () => {
    const contadas: DatoObraResuelto = {
      clave: 'cantidad_abertura.V2',
      valor: 7,
      unidad: 'u',
      origen: 'deducido',
      fuentes: [{ laminaId: 'planta', bbox: [0.15, 0.35, 0.5, 0.4] }],
      confianza: 0.8,
    };
    const { items } = plantillaAberturas.computar(
      [enPlanta, enPlanilla],
      'nueva',
      LAMINAS,
      new Map([[contadas.clave, contadas]]),
    );

    expect(items[0]!.cantNeta).toBe(1);
    expect(items[0]!.origen).toBe('explicito');
  });

  it('dos filas de la misma planilla siguen siendo una sola carpintería', () => {
    const otraFila = abertura({ id: 'q2', laminaId: 'planilla', bbox: [0.5, 0.7, 0.1, 0.1] });
    const { items, hallazgos } = plantillaAberturas.computar(
      [enPlanilla, otraFila],
      'nueva',
      LAMINAS,
    );

    expect(items[0]!.cantNeta).toBe(1);
    expect(hallazgos).toHaveLength(1); // un solo aviso por tag
  });

  it('lo que se retira no entra al conteo, esté en la planta o en la planilla', () => {
    const demolerEnPlanta = abertura({
      id: 'd1',
      laminaId: 'planta',
      estadoReforma: 'demoler',
    });
    const demolerEnPlanilla = abertura({
      id: 'd2',
      laminaId: 'planilla',
      estadoReforma: 'demoler',
      bbox: [0.5, 0.5, 0.1, 0.1],
    });
    const { items, hallazgos } = plantillaAberturas.computar(
      [demolerEnPlanta, demolerEnPlanilla],
      'reforma',
      LAMINAS,
    );

    expect(items).toEqual([]);
    expect(hallazgos).toEqual([]);
  });

  it('sin láminas, el conteo es el de siempre: una por aparición', () => {
    const { items } = plantillaAberturas.computar([enPlanta, enPlanilla], 'nueva');

    expect(items[0]!.cantNeta).toBe(2);
  });
});

describe('computarObra: regla de oro de confianza (§11.b)', () => {
  // §3.1: el umbral bajó a 0,50, así que lo que antes se retenía entre 0,50 y
  // 0,70 hoy se computa marcado. Estos casos se corrieron a 0,4, que es lo que
  // hoy significa «no se puede sostener».
  it('un ítem con confianza menor a 0,50 no se emite: sale como consulta bloqueante', () => {
    const dudosa = abertura({ id: 'e7', bbox: [0.7, 0.1, 0.05, 0.05], confianza: 0.4 });
    const { items, hallazgos } = computarObra([v2a, dudosa], 'nueva', ['aberturas']);

    expect(items).toEqual([]);
    expect(hallazgos).toHaveLength(1);
    const [baja] = hallazgos;
    expect(baja!.clave).toBe('aberturas.baja_confianza.V2');
    expect(baja!.tipo).toBe('faltante');
    expect(baja!.rubro).toBe('aberturas');
    expect(baja!.bloqueante).toBe(true);
    expect(baja!.descripcion).toContain('40%');
    expect(baja!.fuentes).toHaveLength(2); // el hallazgo conserva la provenance del ítem que no se emitió
  });

  it('el umbral es 0,50 inclusive', () => {
    const justa = abertura({ id: 'e8', confianza: 0.5 });
    const { items, hallazgos } = computarObra([justa], 'nueva', ['aberturas']);

    expect(items.map((i) => i.claveItem)).toEqual(['aberturas.V2']);
    expect(hallazgos).toEqual([]);
  });

  it('la baja confianza de un ítem no se lleva puestos a los demás', () => {
    const dudosa = abertura({
      id: 'e9',
      nombre: 'P2',
      bbox: [0.7, 0.3, 0.05, 0.1],
      confianza: 0.4,
      atributos: { tag: 'P2', tipologia: 'puerta', anchoM: 0.8, altoM: 2 },
    });
    const { items, hallazgos } = computarObra([v2a, v2b, dudosa], 'nueva', ['aberturas']);

    expect(items.map((i) => i.claveItem)).toEqual(['aberturas.V2']);
    expect(hallazgos.map((h) => h.clave)).toEqual(['aberturas.baja_confianza.P2']);
  });

  it('el ítem que se apoya en UNA entidad degrada con la lectura como propuesta', () => {
    const dudosa = abertura({
      id: 'e10',
      nombre: 'P4',
      bbox: [0.7, 0.3, 0.05, 0.1],
      confianza: 0.4,
      atributos: { tag: 'P4', tipologia: 'puerta', anchoM: 0.8, altoM: 2.05 },
    });
    const { items, hallazgos } = computarObra([dudosa], 'nueva', ['aberturas']);

    expect(items).toEqual([]);
    const [baja] = hallazgos;
    expect(baja!.clave).toBe('aberturas.baja_confianza.P4');
    expect(baja!.targetRef).toEqual({ entidadId: 'e10', campos: ['anchoM', 'altoM'] });
    expect(baja!.valorPropuesto).toEqual({
      valores: { anchoM: 0.8, altoM: 2.05 },
      fuente: { laminaId: 'L1', bbox: [0.7, 0.3, 0.05, 0.1] },
      confianza: 0.4,
      origen: 'lectura_baja_confianza',
    });
  });

  it('el ítem agregado degrada sin target: no hay UNA entidad que confirmar', () => {
    // Dos V2 ⇒ el ítem `aberturas.V2` sale de las dos, sin `entidadRef`.
    const unaDudosa = abertura({ id: 'e11', confianza: 0.4 });
    const { hallazgos } = computarObra([v2a, unaDudosa], 'nueva', ['aberturas']);

    const [baja] = hallazgos;
    expect(baja!.clave).toBe('aberturas.baja_confianza.V2');
    expect(baja!.targetRef).toBeUndefined();
    expect(baja!.valorPropuesto).toBeUndefined();
  });
});

describe('plantilla aberturas: el tag se normaliza para agrupar', () => {
  it("'v2' y 'V2' son la misma ventana: un ítem con las dos fuentes", () => {
    const enMinuscula = abertura({
      id: 'e12',
      nombre: 'v2',
      bbox: [0.6, 0.4, 0.05, 0.05],
      atributos: { tag: 'v2', tipologia: 'ventana', anchoM: 1.2, altoM: 1.5 },
    });
    const { items, hallazgos } = plantillaAberturas.computar([v2a, enMinuscula], 'nueva');

    expect(hallazgos).toEqual([]);
    expect(items).toHaveLength(1);
    // La clave y la descripción usan el tag del primer miembro, tal cual está
    // escrito en su lámina: el arquitecto tiene que poder buscarlo en el plano.
    expect(items[0]!.claveItem).toBe('aberturas.V2');
    expect(items[0]!.cantNeta).toBe(2);
    expect(items[0]!.fuentes).toEqual([
      { laminaId: 'L1', bbox: [0.1, 0.1, 0.05, 0.05], detalle: 'V2' },
      { laminaId: 'L1', bbox: [0.6, 0.4, 0.05, 0.05], detalle: 'v2' },
    ]);
  });

  it("'FP 01' y 'FP01' también: un solo hallazgo de medidas faltantes", () => {
    const conEspacio = abertura({
      id: 'e13',
      nombre: 'FP 01',
      atributos: { tag: 'FP 01', tipologia: 'puerta' },
    });
    const sinEspacio = abertura({
      id: 'e14',
      nombre: 'FP01',
      bbox: [0.8, 0.2, 0.05, 0.05],
      atributos: { tag: 'FP01', tipologia: 'puerta' },
    });
    const { items, hallazgos } = plantillaAberturas.computar([conEspacio, sinEspacio], 'nueva');

    expect(items).toEqual([]);
    expect(hallazgos.map((h) => h.clave)).toEqual(['aberturas.medidas_vano.FP 01']);
  });
});
