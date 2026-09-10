/**
 * `estadoInicialDeduccion()`: con qué estado nace una deducción (§5.4 y §5.5).
 *
 * La decisión de producto de esta ola: lo deducido **con fuentes** ya no espera
 * en una bandeja a que alguien apriete un botón — entra al cómputo marcado y
 * reversible. El umbral es el `UMBRAL_DEDUCCION` único de 0,50 (§3.1), así que
 * lo que este test protege es la línea exacta: 0,50 entra, 0,49 no.
 *
 * `medicion_grafica` es la excepción y va por regla propia: entra sea cual sea
 * su confianza —el ítem lo dice con `origen: 'inferido'`, que es la advertencia
 * más fuerte del sistema—. Su 0,5 fijo hoy coincide con el umbral, así que el
 * caso se prueba también por debajo: la regla no depende del número.
 *
 * Dominio puro: sin base.
 */
import { describe, expect, it } from 'vitest';

import { UMBRAL_DEDUCCION } from '@/lib/deduccion/motor';
import { estadoInicialDeduccion } from '@/lib/pipeline/recomputar';

describe('estadoInicialDeduccion', () => {
  it('el umbral es 0,50 (§3.1), y 0,50 exacto entra', () => {
    expect(UMBRAL_DEDUCCION).toBe(0.5);
    expect(estadoInicialDeduccion(0.5, 'planta_corte')).toBe('validada');
    // Y lo que antes se quedaba esperando entre 0,50 y 0,70 hoy nace validada:
    // es exactamente el cambio que esta ola hace.
    expect(estadoInicialDeduccion(0.65, 'planta_corte')).toBe('validada');
  });

  it('0,49 se queda esperando en la bandeja', () => {
    expect(estadoInicialDeduccion(0.49, 'planta_corte')).toBe('propuesta');
    expect(estadoInicialDeduccion(0, 'continuidad')).toBe('propuesta');
  });

  it('las cinco reglas documentales y el cruce se rigen por el umbral', () => {
    for (const regla of [
      'planilla_plano',
      'planta_corte',
      'continuidad',
      'idem_tipologia',
      'cierre_cotas',
      'cruce',
    ] as const) {
      expect(estadoInicialDeduccion(0.76, regla)).toBe('validada');
      // 0,49: con el umbral en 0,50, el 0,5 de antes ya no cae de este lado.
      expect(estadoInicialDeduccion(0.49, regla)).toBe('propuesta');
    }
  });

  it('la medición gráfica entra por regla propia, con su 0,5 fija', () => {
    // Lo que la hace honesta es el `origen: 'inferido'` del ítem, no una fila
    // esperando en una bandeja. Su 0,5 fijo hoy empata con el umbral, así que la
    // independencia se prueba por debajo: si dependiera del número, el Nivel C
    // del §5.5 no existiría.
    expect(estadoInicialDeduccion(0.5, 'medicion_grafica')).toBe('validada');
    expect(estadoInicialDeduccion(0.3, 'medicion_grafica')).toBe('validada');
  });

  it('una confianza que no es un número no valida nada', () => {
    expect(estadoInicialDeduccion(Number.NaN, 'planta_corte')).toBe('propuesta');
  });
});
