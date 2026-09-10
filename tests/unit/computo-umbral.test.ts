/**
 * El umbral único de confianza (§3.1 de «el sistema ya lo sabe»).
 *
 * La revisión se mudó a la planilla: un dato flojo ya no se retiene esperando un
 * click, se computa **marcado** con su confianza a la vista. Así que el umbral
 * dejó de separar «lo que entra» de «lo que se pregunta» y ahora separa «lo que
 * no se puede sostener» de «lo que hay que mirar». Ese corte es 0,50.
 */
import { describe, expect, it } from 'vitest';
import { computarObra } from '@/lib/computo/engine';
import { UMBRAL_CONFIANZA } from '@/lib/hallazgos/taxonomia';

describe('el umbral único de 0,50', () => {
  it('es 0,50 en los dos porteros', () => {
    expect(UMBRAL_CONFIANZA).toBe(0.5);
  });

  it('un dato de 0,55 computa marcado en vez de quedar afuera', () => {
    // Un tabique completo cuya confianza es 0,55: antes no emitía ítem y abría
    // `seco.baja_confianza`; ahora emite y la confianza queda a la vista.
    const entidad = {
      id: 't1',
      laminaId: 'l1',
      tipo: 'tabique' as const,
      nombre: 'T1',
      bbox: [0, 0, 1, 1] as [number, number, number, number],
      confianza: 0.55,
      estadoReforma: 'nueva' as const,
      atributos: { tipo: 'durlock', largoM: 4, alturaM: 2.6, caras: 2 },
    };
    const { items } = computarObra([entidad], 'nueva');
    const placas = items.find((i) => i.claveItem === 'seco.placas');
    expect(placas).toBeDefined();
    expect(placas?.confianza).toBeCloseTo(0.55, 5);
  });

  it('un dato de 0,45 sigue sin computar: el umbral bajó, no desapareció', () => {
    const entidad = {
      id: 't2',
      laminaId: 'l1',
      tipo: 'tabique' as const,
      nombre: 'T2',
      bbox: [0, 0, 1, 1] as [number, number, number, number],
      confianza: 0.45,
      estadoReforma: 'nueva' as const,
      atributos: { tipo: 'durlock', largoM: 4, alturaM: 2.6, caras: 2 },
    };
    const { items, hallazgos } = computarObra([entidad], 'nueva');
    expect(items.find((i) => i.claveItem === 'seco.placas')).toBeUndefined();
    expect(hallazgos.some((h) => h.clave.includes('baja_confianza'))).toBe(true);
  });
});
