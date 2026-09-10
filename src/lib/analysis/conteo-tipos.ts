/**
 * Vocabulario compartido del **conteo dirigido** (§3.4 del diseño).
 *
 * Es la **quinta** familia de providers del módulo, hermana de `tipos.ts`
 * (láminas), `presupuesto-tipos.ts`, `qa-tipos.ts`, `busqueda-tipos.ts` y
 * `cruce-tipos.ts`. La más chica de todas, porque pregunta una sola cosa:
 * **cuántas hay de este tag en esta planta**.
 *
 * ## De dónde salió
 *
 * En la obra real que originó el rediseño (Segurola 2580), seis consultas decían
 * lo mismo:
 *
 * > «CA01 solo aparece en la planilla de carpinterías: computé una sola. Una
 * > planilla dice cómo es la carpintería, no cuántas hay.»
 *
 * De las doce plantas del expediente, el modelo no devolvió **ninguna** entidad
 * `abertura`: sin instancias dibujadas que contar, cada carpintería caía en una
 * unidad supuesta y el arquitecto tipeaba 1, 2, 1… a mano. La regla 11 del
 * prompt de extracción (T6) es el arreglo de fondo —cada carpintería dibujada
 * vuelve como entidad con su tag—; esto es el cinturón del tirador: para el tag
 * que **igual** volvió sin contar, se relee la planta con una pregunta concreta.
 *
 * ## La regla que gobierna todo el módulo
 *
 * **Solo se devuelve lo que se pidió.** El saneo (`sanearConteo`) descarta todo
 * conteo cuyo `tag` no esté entre los objetivos de ESA llamada, igual que hace
 * `sanearBusqueda` con su `clave`. Sin ese filtro, una respuesta entusiasta —o
 * un fixture con más filas de la cuenta— escribiría una cantidad sobre una
 * carpintería que nadie mandó a contar.
 *
 * ## Qué NO hace esto (P4)
 *
 * Nada de acá escribe en la base. Lo que el modelo dice haber contado viaja a
 * `src/lib/pipeline/conteo.ts`, que es quien decide si entra al cómputo —como
 * **dato de obra** con origen `deducido` y la planta citada (P1)— o si se queda
 * en una propuesta de la bandeja. Sin respuesta, el comportamiento de hoy no se
 * toca: una unidad, `supuesto`, con su aviso.
 */
import { z } from 'zod';

import { normalizarTag } from '@/lib/computo/tags';
import type { BBox, LaminaInput, ObraContexto } from '@/types/domain';

// Ciclo de imports a propósito, igual que en `busqueda-tipos.ts`, `qa-tipos.ts`
// y `presupuesto-tipos.ts`: los dos providers dependen de este módulo para el
// contrato y este solo los usa dentro de `getConteoProvider()`, nunca en la
// evaluación del módulo.
import { crearProviderConteoClaude } from './conteo-claude';
import { crearProviderConteoMock } from './conteo-mock';

// ---------------------------------------------------------------------------
// Qué se cuenta y qué se encuentra
// ---------------------------------------------------------------------------

/**
 * Una carpintería que hay que contar, expresada como pedido concreto.
 *
 * `clave` es la del hallazgo que lo pide
 * (`aberturas.cantidad_planilla.CA01`): viaja de ida y de vuelta para poder
 * atribuir cada conteo a la consulta que lo motivó, sin que el provider tenga
 * que saber nada de la base.
 *
 * `tag` es lo que el modelo lee y lo que devuelve: el rótulo tal como está
 * escrito en el plano. La comparación de ida y vuelta la hace `normalizarTag`,
 * porque la planta rotula `CA 01` y la planilla lista `ca01`.
 */
export interface ObjetivoConteo {
  /** `hallazgos.clave` — única por obra. */
  clave: string;
  /** El tag tal como está escrito: `CA01`, `PP02`, `V2`. */
  tag: string;
  /** Cómo es la carpintería, en castellano: es lo que ubica al modelo. */
  descripcion: string;
}

/** Cuántas se vieron de un tag en una lámina, con su provenance (P1). */
export interface ConteoEncontrado {
  /** La clave del objetivo que lo pidió. */
  clave: string;
  /** El tag **normalizado**: con eso se agrupa río abajo. */
  tag: string;
  /** Un entero positivo: cuántas se contaron en ESTA lámina. */
  cantidad: number;
  /** Dónde están, en la lámina. Sin bbox no hay dato. */
  bbox: BBox;
  /** Dónde están, en castellano: «sobre el frente, locales 01 y 03». */
  donde: string;
  confianza: number;
}

/**
 * La frontera con el mundo no determinístico, del lado del conteo dirigido.
 * Dos implementaciones: `crearProviderConteoMock()` y
 * `crearProviderConteoClaude()`.
 *
 * Una llamada = una lámina `planta`. El pipeline decide qué plantas vale la
 * pena mirar y con qué cap (`src/lib/pipeline/conteo.ts`): esto solo mira la
 * que le dan.
 */
export interface ConteoProvider {
  /**
   * Quién contó. Va **en la marca** de «pregunté y no aparece»
   * (`MarcaBusqueda.provider`) y es lo que la hace caducar cuando cambia el
   * provider, no solo cuando cambia la documentación. Mismo motivo, exacto, que
   * en `BusquedaProvider.nombre`: una obra procesada sin `ANTHROPIC_API_KEY` la
   * cuenta el mock, que sin fixture devuelve `[]`, y sin esta marca quedaría
   * envenenada para siempre.
   */
  readonly nombre: string;

  contarEnLamina(
    lamina: LaminaInput,
    objetivos: readonly ObjetivoConteo[],
    ctx: ObraContexto,
  ): Promise<ConteoEncontrado[]>;
}

// ---------------------------------------------------------------------------
// Contrato estricto (fixtures) y cable laxo (LLM)
// ---------------------------------------------------------------------------

/**
 * Lo que tiene que cumplir un fixture del mock: se valida estricto (los
 * fixtures son nuestros). Que acepte la cantidad como número **o** como texto
 * es deliberado, igual que en `zBusquedaFixture`: en un fixture se escribe `2`
 * y del modelo viene `"2"`.
 */
export const zConteoFixture = z.array(
  z.object({
    tag: z.string().min(1),
    cantidad: z.union([z.number(), z.string()]),
    bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    donde: z.string().optional(),
    confianza: z.number().min(0).max(1),
  }),
);

export type ConteoFixture = z.infer<typeof zConteoFixture>;

/**
 * El cable del LLM, laxo a propósito (mismo patrón que `sanearBusqueda`): la
 * gramática de structured outputs garantiza las claves, no que el bbox traiga
 * cuatro números, ni que la confianza caiga en [0,1], ni que el tag sea uno de
 * los que se pidieron. El contrato lo aplica `sanearConteo()`.
 *
 * **`cantidad` es `string` y no `number` a propósito**, por el mismo motivo que
 * el `valor` de la búsqueda: la unión se traduce a un `anyOf` que no hace falta
 * meter en la gramática, y que el modelo transcriba «2» y la conversión la haga
 * nuestro código es más honesto que pedirle que convierta él. Además deja pasar
 * el «2,5» que un modelo puede llegar a escribir, para que el saneo lo pueda
 * **descartar** en vez de redondearlo en silencio.
 */
export const zRespuestaConteoCruda = z.object({
  conteos: z.array(
    z.object({
      tag: z.string(),
      cantidad: z.string(),
      bbox: z.array(z.number()),
      donde: z.string(),
      confianza: z.number(),
    }),
  ),
});

export type RespuestaConteoCruda = z.infer<typeof zRespuestaConteoCruda>;

/**
 * Lo que el saneo acepta: la unión de lo que puede llegar por el cable del LLM
 * y de lo que puede traer un fixture. Es un supertipo de los dos, así que las
 * dos implementaciones entran por la misma puerta.
 */
export interface ConteoCrudo {
  tag: string;
  cantidad: number | string;
  bbox: readonly number[];
  donde?: string;
  confianza: number;
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** Mismo criterio que `leerNumero()` de la taxonomía: tolera la coma decimal. */
function comoNumero(valor: number | string): number | null {
  if (typeof valor === 'number') return Number.isFinite(valor) ? valor : null;
  if (valor.trim() === '') return null;
  const parseado = Number(valor.replace(',', '.'));
  return Number.isFinite(parseado) ? parseado : null;
}

/**
 * Aplica el contrato sobre lo que devolvió un conteo.
 *
 * Descarta —y cuenta— todo lo que no se puede usar:
 *
 *  - **lo que no se pidió**: un `tag` que no está entre los objetivos. Es la
 *    regla del módulo, y acá pesa más que en la búsqueda: una cantidad escrita
 *    sobre la carpintería equivocada corre el número que el corralón cotiza;
 *  - **lo que no es una cantidad**: media ventana no existe. Un conteo tiene
 *    que ser un entero **mayor a cero** — el cero se descarta a propósito, y no
 *    se escribe como «no hay ninguna»: que el modelo no la vea en ESTA planta
 *    es lo normal (por eso se miran varias), y un cero apagaría el ítem entero;
 *  - **lo que no se puede ubicar**: un `bbox` que no sean exactamente cuatro
 *    números finitos. Sin recuadro no hay provenance y el conteo no se podría
 *    señalar en el visor (P1);
 *  - **una confianza que no es un número**: no podría compararse contra el
 *    umbral que decide si el conteo entra al cómputo o se queda en propuesta.
 *
 * Lo recuperable se clampa: `bbox` y `confianza` a [0,1].
 *
 * **No agrupa ni suma.** Si vuelven dos filas del mismo tag —dos zonas de la
 * misma planta— las dos quedan, y sumarlas es decisión del pipeline, que
 * además tiene que sumar lo de las otras plantas.
 */
export function sanearConteo(
  crudos: readonly ConteoCrudo[],
  objetivos: readonly ObjetivoConteo[],
): { conteos: ConteoEncontrado[]; descartados: number } {
  const pedidos = new Map<string, string>();
  for (const objetivo of objetivos) pedidos.set(normalizarTag(objetivo.tag), objetivo.clave);

  const conteos: ConteoEncontrado[] = [];
  let descartados = 0;

  for (const crudo of crudos) {
    const tag = normalizarTag(crudo.tag.trim());
    const clave = pedidos.get(tag);

    if (clave === undefined) {
      descartados += 1;
      continue;
    }

    const cantidad = comoNumero(crudo.cantidad);
    if (cantidad === null || !Number.isInteger(cantidad) || cantidad <= 0) {
      descartados += 1;
      continue;
    }

    if (
      crudo.bbox.length !== 4 ||
      !crudo.bbox.every((n) => typeof n === 'number' && Number.isFinite(n))
    ) {
      descartados += 1;
      continue;
    }

    if (!Number.isFinite(crudo.confianza)) {
      descartados += 1;
      continue;
    }

    const [x, y, ancho, alto] = crudo.bbox;
    conteos.push({
      clave,
      tag,
      cantidad,
      bbox: [clamp01(x), clamp01(y), clamp01(ancho), clamp01(alto)],
      donde: (crudo.donde ?? '').trim(),
      confianza: clamp01(crudo.confianza),
    });
  }

  return { conteos, descartados };
}

// ---------------------------------------------------------------------------
// Elección de implementación
// ---------------------------------------------------------------------------

/**
 * Claude solo con `ANTHROPIC_API_KEY` **y** fuera de tests; si no, el mock.
 *
 * Misma condición y mismo motivo que `getBusquedaProvider()`: ninguna suite
 * sale a la red ni gasta tokens aunque la key esté exportada en la máquina. Acá
 * pesa doble —el conteo corre solo al final de cada documento y es una llamada
 * por planta—, y por eso el cap vive en el pipeline.
 */
export function getConteoProvider(): ConteoProvider {
  if (process.env.NODE_ENV !== 'test' && process.env.ANTHROPIC_API_KEY) {
    return crearProviderConteoClaude();
  }
  return crearProviderConteoMock();
}
