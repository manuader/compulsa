/**
 * Cómo se lee la confianza de un ítem en la planilla.
 *
 * ## Por qué esto existe
 *
 * El umbral de emisión bajó de 0,70 a 0,50 (§3.1 del diseño) y eso mudó la
 * revisión de lugar: lo que antes se iba a la bandeja como consulta ahora entra
 * al cómputo **marcado**, y el arquitecto revisa un listado completo en vez de
 * contestar preguntas de a una. Es lo que pidió —en su obra real fueron 76
 * consultas contestadas a mano— y el trato solo cierra de un lado: si la banda
 * 0,50–0,69 no se ve de un vistazo, cambiamos una bandeja tediosa por una
 * planilla calladamente equivocada, que es peor.
 *
 * De ahí las dos piezas de este módulo: la **marca** (el badge de la fila, no
 * solo un número en una columna) y el **filtro** (levantar la banda entera
 * antes de aprobar un rubro).
 *
 * ## Por qué está acá y no en el JSX
 *
 * Módulo **puro**, al lado de `escala-asumida.ts` y `precio.ts` y por la misma
 * razón: la pantalla es un Server Component y la fila es `'use client'`, así
 * que las dos puntas necesitan esta decisión —la página para contar y filtrar,
 * la fila para pintar—. Bajarla del `'use client'` sería llamar una función de
 * cliente desde el server: `tsc` verde, build verde, 500 en runtime (ya pasó,
 * ver `tests/unit/exports-de-next.test.ts`). Y de yapa, el render de un Server
 * Component es exactamente lo que la suite no puede mirar; esto sí.
 */
import type { BadgeTone } from '@/components/ui/badge';

/**
 * La línea del «miralo», que ya no es la del gate.
 *
 * El gate del §11.b bajó a 0,50 y lo que queda entre 0,50 y 0,70 entra al
 * cómputo en vez de irse a la bandeja. Este 0,70 se queda donde está a
 * propósito: es exactamente la banda nueva, y marcarla es lo que hace que «se
 * computa marcado» signifique algo en la planilla.
 */
export const CONFIANZA_BAJA = 0.7;

/** Qué hay que hacer con el número de esta fila. */
export type NivelConfianza = 'firme' | 'revisar';

/** Lo que la fila pinta de la confianza de un ítem. */
export interface MarcaConfianza {
  nivel: NivelConfianza;
  /** El número como lo muestra la planilla: "62%". */
  porcentaje: string;
  /** El texto del badge. `null` ⇒ no hay nada que marcar. */
  etiqueta: string | null;
  tono: BadgeTone;
  /** Qué hacer con este número, para el `title`. `null` ⇒ no hay nada que hacer. */
  detalle: string | null;
}

/**
 * Firme de 0,70 para arriba; abajo de ahí, algo para mirar.
 *
 * Una confianza que no es un número cae en «revisar»: no saber cuánto vale un
 * dato no es lo mismo que estar seguro de él.
 */
export function nivelDeConfianza(confianza: number): NivelConfianza {
  if (!Number.isFinite(confianza)) return 'revisar';
  return confianza >= CONFIANZA_BAJA ? 'firme' : 'revisar';
}

/** La confianza como la escribe la planilla. Sin número, un guion: no se inventa uno. */
export function porcentajeDeConfianza(confianza: number): string {
  if (!Number.isFinite(confianza)) return '—';
  return `${Math.round(confianza * 100)}%`;
}

/**
 * El badge de la fila.
 *
 * Lo firme **no** lleva badge, y no es un olvido: marcar todas las filas es no
 * marcar ninguna. La banda que hay que mirar se distingue justamente porque es
 * la única que grita.
 */
export function marcaDeConfianza(confianza: number): MarcaConfianza {
  const nivel = nivelDeConfianza(confianza);
  const porcentaje = porcentajeDeConfianza(confianza);
  if (nivel === 'firme') return { nivel, porcentaje, etiqueta: null, tono: 'ok', detalle: null };
  return {
    nivel,
    porcentaje,
    etiqueta: 'Revisar',
    tono: 'warn',
    // El texto dice qué hacer, no qué pasó adentro: al arquitecto no le sirve
    // enterarse de que "el dato entró por debajo del umbral".
    detalle: `Confianza ${porcentaje}: miralo contra el plano antes de aprobar el rubro.`,
  };
}

/**
 * El compañero del filtro de origen: qué banda de confianza se está mirando.
 *
 * Un solo valor a propósito. El filtro no existe para cortar la planilla en
 * rodajas, existe para una pregunta sola —«¿qué tengo que mirar antes de
 * aprobar?»— y la respuesta es esta banda. Es una lista igual, para que sumar
 * otra no sea reescribir la pantalla.
 */
export const FILTROS_CONFIANZA = ['revisar'] as const satisfies readonly NivelConfianza[];

export type FiltroConfianza = (typeof FILTROS_CONFIANZA)[number];

/** El texto del chip, en es-AR: lo que hay que hacer con esas filas. */
export const ETIQUETA_FILTRO_CONFIANZA: Record<FiltroConfianza, string> = {
  revisar: 'Revisar',
};

/** ¿La URL trae un filtro de confianza que existe? Cualquier otra cosa no filtra nada. */
export function esFiltroConfianza(valor: string | null): valor is FiltroConfianza {
  return valor !== null && (FILTROS_CONFIANZA as readonly string[]).includes(valor);
}

/** ¿Este ítem queda a la vista con el filtro puesto? Sin filtro, pasan todos. */
export function pasaFiltroConfianza(confianza: number, filtro: FiltroConfianza | null): boolean {
  if (filtro === null) return true;
  return nivelDeConfianza(confianza) === filtro;
}
