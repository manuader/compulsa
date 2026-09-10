/**
 * La aritmética del plano: las dos cotas escritas, multiplicadas.
 *
 * El caso real que lo pide (Segurola 2580): seis consultas
 * `pintura.superficie_ambiente.*` sobre ambientes que el análisis había leído
 * bien. Lo que faltaba era la superficie, y el método para sacarla es el del
 * computista: el plano acota el ancho y el largo, y el área es el producto.
 *
 * Lo que este test protege, además de las cuentas, es lo que **no** se deriva:
 * con un solo operando no se inventa el otro, un cero no es una cota, y lo que
 * la entidad ya trae escrito no se pisa.
 */
import { describe, expect, it } from 'vitest';

import { derivarMedidas } from '@/lib/computo/derivar';

// `atributos` es el tipo real de `EntidadDetectada`, no `Record<string, unknown>`:
// el helper del brief no compilaba contra `EntidadPersistida` y los seis casos
// son los mismos.
const ambiente = (atributos: Record<string, number | string | boolean | null>) => ({
  id: 'a1', laminaId: 'l1', tipo: 'ambiente' as const, nombre: '01 Estar/Comedor',
  bbox: [0, 0, 1, 1] as [number, number, number, number],
  confianza: 0.9, estadoReforma: 'na' as const, atributos,
});

describe('derivarMedidas: las cotas que el plano escribe, multiplicadas', () => {
  it('un ambiente acotado da superficie y perímetro', () => {
    const [superficie, perimetro] = derivarMedidas(ambiente({ anchoM: 3.2, largoM: 4.1 }));
    expect(superficie).toMatchObject({ campo: 'superficieM2', valor: 13.12, operandos: ['anchoM', 'largoM'] });
    expect(perimetro).toMatchObject({ campo: 'perimetroM', valor: 14.6 });
    expect(superficie.metodo).toContain('3,20');
    expect(superficie.metodo).toContain('4,10');
  });

  it('con una sola cota no deriva nada: no se inventa la otra', () => {
    expect(derivarMedidas(ambiente({ anchoM: 3.2 }))).toEqual([]);
  });

  it('no pisa lo que la entidad ya trae', () => {
    const derivadas = derivarMedidas(ambiente({ anchoM: 3.2, largoM: 4.1, superficieM2: 13 }));
    expect(derivadas.map((d) => d.campo)).toEqual(['perimetroM']);
  });

  it('una medida en cero o negativa no es una cota: no deriva', () => {
    expect(derivarMedidas(ambiente({ anchoM: 0, largoM: 4.1 }))).toEqual([]);
    expect(derivarMedidas(ambiente({ anchoM: -3, largoM: 4.1 }))).toEqual([]);
  });

  it('un muro acotado da su superficie', () => {
    const muro = { ...ambiente({ largoM: 6, alturaM: 2.6 }), tipo: 'muro' as const, nombre: 'M1' };
    expect(derivarMedidas(muro)).toEqual([
      expect.objectContaining({ campo: 'superficieM2', valor: 15.6, operandos: ['largoM', 'alturaM'] }),
    ]);
  });

  it('un tipo que no tiene geometría derivable no deriva', () => {
    const boca = { ...ambiente({ anchoM: 1, largoM: 1 }), tipo: 'boca' as const, nombre: 'B1' };
    expect(derivarMedidas(boca)).toEqual([]);
  });
});

describe('derivarMedidas: los bordes que no son cotas', () => {
  it('un operando NaN o infinito no es una cota: no deriva', () => {
    expect(derivarMedidas(ambiente({ anchoM: Number.NaN, largoM: 4.1 }))).toEqual([]);
    expect(derivarMedidas(ambiente({ anchoM: Number.POSITIVE_INFINITY, largoM: 4.1 }))).toEqual([]);
  });
});
