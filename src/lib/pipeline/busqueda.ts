/**
 * Búsqueda dirigida: releer la documentación buscando lo que la bandeja pregunta.
 *
 * El feedback que la originó, textual: la bandeja se llenaba de consultas
 * pidiendo las medidas de FP01 y FP02 **que están escritas en la planilla de
 * carpinterías**. El sistema ya tenía la lámina, ya la había analizado, y aun
 * así preguntaba — porque el análisis mira cada lámina una vez, sola, sin saber
 * qué le va a faltar al cómputo tres pasos después.
 *
 * Esto invierte el orden. Primero se computa y se abre la bandeja; después se
 * agarra la lista de lo que falta y se vuelve a leer la documentación **con esa
 * lista en la mano**. Es la automatización del prompt que el arquitecto escribe
 * hoy a mano en un chat, con dos cosas que ese prompt no tiene: la respuesta
 * queda atada a la consulta que la motivó y viene con lámina y bbox.
 *
 * ## Las cinco decisiones que definen el comportamiento
 *
 *  1. **Aplica lo que puede sostener; propone el resto** (§3.1 de «el sistema
 *     ya lo sabe»). Durante una ola entera esta función **jamás** escribió
 *     `entidades.atributos_json`: todo iba a `hallazgos.valor_propuesto_json` y
 *     el arquitecto confirmaba con un click. Sobre la obra real eso producía la
 *     consulta que dio origen al cambio, textual:
 *
 *         «No encontré el ancho ni el alto de FP01»
 *         Alto (m): 2,6 · Ancho (m): 3,23
 *
 *     Dice que no lo encontró y lo muestra abajo. La búsqueda tiene **la mejor
 *     provenance que produce el sistema** —lámina, recuadro y confianza de una
 *     lectura dirigida— y era la única familia que había quedado afuera de la
 *     regla de F5: lo que tiene fuente entra al cómputo marcado y reversible.
 *     Eso era una incoherencia, no un principio.
 *
 *     Así que con `confianza >= UMBRAL_CONFIANZA` (0,50) el dato **se aplica**:
 *     nace una fila en `deducciones` con `estado: 'validada'` y `validado_por:
 *     null`, la consulta se cierra con la respuesta automática y todo queda
 *     auditado. Por debajo del umbral sigue siendo una propuesta, exactamente
 *     como antes.
 *
 *     **Una deducción, y no el atributo de la entidad.** La primera versión de
 *     esto escribía `entidades.atributos_json` por el camino de
 *     `validarDeduccion`, y esa es la trampa que documenta la regla 3 del
 *     CLAUDE.md: ese es el camino de **la confirmación de una persona**, y un
 *     dato que entra por ahí queda sin marca y sin vuelta atrás — no aparece en
 *     la solapa «Para revisar» (que lista `deducciones` auto-validadas, datos de
 *     obra e ítems `inferido`) y `rechazarDeduccion` no tiene fila sobre la cual
 *     operar. Con la fila, las tres propiedades salen gratis y de máquinas que ya
 *     existen: el overlay de `aplicarDeduccionesValidadas` la aplica y el ítem
 *     sale `origen: 'deducido'`; la solapa la lista por `validado_por IS NULL`;
 *     y rechazarla la revierte y **reabre el faltante**. Es exactamente lo que
 *     hacen el cruce (`cruce.ts`, los `completados`) y las reglas deterministas.
 *
 *     **P4 no se movió, se movió el umbral.** Lo que entra tiene fuente
 *     (`propuesta.fuente`: lámina + bbox, si no, no entra), está dentro de
 *     `CAMPOS_DEDUCIBLES` (RF-506: nada estructural ni de seguridad), es una
 *     medida positiva, **no pisa** un valor ya cargado y **no pisa una decisión
 *     de una persona**: una deducción `rechazada`, o `validada` con firma, deja
 *     la consulta en propuesta. Y un **dato de obra** (`targetDato`) sigue
 *     siendo propuesta: aplicarlo es escribir `datos_obra` —otra tabla, con su
 *     propio `definido_por` y su propio camino de rechazo—, no una deducción.
 *  2. **Una llamada por lámina, y se corta apenas alcanza.** Las candidatas van
 *     ordenadas con las planillas primero —que es donde vive la tabla de
 *     carpinterías— y el loop frena cuando no queda ningún campo pendiente. En
 *     la obra del reclamo eso es **una** llamada, no una por lámina: el usuario
 *     paga estos créditos.
 *  3. **Cap duro de `MAX_LAMINAS_POR_BUSQUEDA`.** Una obra de 25 láminas no
 *     puede convertirse en 25 llamadas extra por corrida.
 *  4. **Idempotente.** Solo entran hallazgos abiertos **sin** propuesta, y el
 *     update se saltea si el valor no cambió (`igualJson`). Correrla dos veces
 *     seguidas no escribe ni audita nada la segunda vez.
 *  5. **Lo que el arquitecto cerró no se toca.** Un hallazgo `respondido` o
 *     `descartado` no entra a la lista, y el que se cierra **mientras** la
 *     corrida está en vuelo se descarta al momento de escribir: entre pedir el
 *     dato y guardarlo pasan segundos de red.
 *  6. **Lo que no está no se vuelve a pagar.** Un objetivo que se buscó y
 *     volvió vacío queda marcado (`hallazgos.busqueda_json`) con la **huella**
 *     de la documentación sobre la que se buscó, y la corrida siguiente no lo
 *     vuelve a pedir. La marca **caduca sola** cuando entra documentación
 *     nueva: la huella cambia y el dato se busca otra vez. Sin esto, una
 *     consulta que la documentación simplemente no puede responder le costaba
 *     al usuario hasta ocho llamadas en cada `procesarDocumento`, para siempre.
 *
 *     **Una corrida truncada por el cap no marca nada** (`laminasCandidatas`
 *     avisa con `truncado`). La marca dice "el dato no está en la
 *     documentación" y lleva la huella de la obra entera: escribirla cuando
 *     quedaron láminas sin abrir es afirmar algo sobre lo que nadie leyó, y
 *     además hace que la corrida siguiente ni lo intente. Preferimos volver a
 *     pagar antes que auditar una revisión que no ocurrió.
 *
 * Las propuestas que deja acá sobreviven al recompute: la regla de merge de
 * `recomputar.ts` (decisión 8 del plan) no pisa una `busqueda_dirigida` cuando
 * el motor re-emite el hallazgo sin propuesta propia. Sin eso, el primer
 * recompute posterior tiraba lo que esta corrida pagó.
 */
import { createHash } from 'node:crypto';

import { and, eq, isNull } from 'drizzle-orm';

import { getDb, type Db } from '@/db/client';
import {
  deducciones,
  documentos,
  entidades,
  hallazgos,
  laminas,
  obras,
  type Deduccion,
  type Entidad,
  type Hallazgo,
  type NuevaDeduccion,
} from '@/db/schema';
import {
  esCampoDeMedida,
  getBusquedaProvider,
  type BusquedaProvider,
  type DatoEncontrado,
  type ObjetivoBusqueda,
} from '@/lib/analysis/busqueda-tipos';
import type { RelecturaPedida } from '@/lib/analysis/cruce-tipos';
import { registrarAuditoria } from '@/lib/audit';
import type { EntidadPersistida } from '@/lib/computo/engine';
import { esCampoDeducible } from '@/lib/deduccion/motor';
import { camposDelTarget } from '@/lib/hallazgos/target';
import {
  CAMPO_DATO_OBRA,
  leerMedida,
  leerTexto,
  UMBRAL_CONFIANZA,
} from '@/lib/hallazgos/taxonomia';
import { PREFIJO_ESCALA, PREFIJO_VERIFICACION } from '@/lib/pipeline/claves';
import { ACCION_DEDUCCION_APLICADA, esDecidida } from '@/lib/pipeline/cruce';
import { igualJson } from '@/lib/pipeline/json';
import {
  ACTOR_PIPELINE,
  comoEntidadPersistida,
  ObraInexistenteError,
  recomputarObra,
  RESPUESTA_AUTO_RESUELTO,
} from '@/lib/pipeline/recomputar';
import { getStorage, type StorageAdapter } from '@/lib/storage/index';
import {
  zValorPropuesto,
  type Fuente,
  type LaminaIndice,
  type LaminaInput,
  type MarcaBusqueda,
  type ObraContexto,
  type TargetDato,
  type ValorPropuesto,
} from '@/types/domain';

/**
 * Cuántas láminas puede releer una corrida. Peor caso de la obra del reclamo
 * (25 láminas): 8 llamadas extra, ~30 % del costo de analizarla, todas
 * auditadas.
 *
 * **El corte es por corrida y la corrida siguiente vuelve a empezar por el
 * principio de la misma lista ordenada** (planillas primero, después las
 * citadas): no hay ningún cursor que recuerde dónde quedó. Con la
 * documentación quieta eso significa que las láminas del final del orden no se
 * leen nunca, y es a propósito —la lista está ordenada por dónde es más
 * probable que esté el dato—, pero conviene tenerlo escrito: una versión
 * anterior de este comentario prometía que "la búsqueda siguiente arranca por
 * las que quedaron pendientes", y eso no pasa ni pasó nunca.
 *
 * Lo que sí cambia por corrida es qué objetivos entran (los que ya tienen
 * propuesta salen) y, si entra documentación nueva, qué láminas son candidatas.
 */
export const MAX_LAMINAS_POR_BUSQUEDA = 8;

/**
 * Las claves de dato de obra que se responden mirando un **corte**:
 * `altura_local.PB`, `altura_revestimiento.Baño`. Es lo que hace que la fase de
 * relectura abra el corte antes que la planilla cuando lo que falta es una
 * altura.
 */
const PREFIJO_ALTURA = 'altura_';

/** Acción de auditoría de la corrida completa. */
export const ACCION_BUSQUEDA = 'busqueda_dirigida';

/** Acción de auditoría de cada propuesta escrita. */
export const ACCION_PROPUESTA = 'hallazgo_valor_propuesto';

/** Acción de auditoría de cada marca de "lo busqué y no está en la documentación". */
export const ACCION_SIN_RESULTADO = 'hallazgo_sin_resultado';

/** Acción de auditoría de cada consulta que la búsqueda **aplicó** y cerró sola. */
export const ACCION_APLICADA = 'hallazgo_aplicado';

/**
 * La regla con la que la búsqueda firma cada deducción que aplica.
 *
 * No entra en `PRIORIDAD_REGLAS` ni en `FACTOR_POR_REGLA` (`deduccion/motor.ts`):
 * esas son las cinco reglas **documentales** del §11, que combinan entidades y
 * pagan un factor por hacerlo. Esta no combina nada — **lee** un número escrito
 * en una lámina— y su confianza es la de esa lectura, igual que la del cruce.
 */
export const REGLA_BUSQUEDA = 'busqueda_dirigida' as const;

// ---------------------------------------------------------------------------
// Contratos
// ---------------------------------------------------------------------------

export interface DepsBusqueda {
  db?: Db;
  storage?: StorageAdapter;
  /** El provider de la búsqueda. Default: `getBusquedaProvider()`. */
  provider?: BusquedaProvider;
  /**
   * Las láminas que el **cruce** pidió releer, con qué buscar en cada una.
   *
   * Cambian el **orden** de las candidatas —van primero— y quedan en la
   * auditoría de la corrida con su `queBuscar`. Lo que no hacen es agregar
   * objetivos: un objetivo es la clave de una consulta abierta, y una relectura
   * no tiene ninguna. Sin consulta no hay dónde escribir lo que se encuentre
   * (P4: la búsqueda propone sobre un hallazgo, jamás sobre la entidad), así
   * que fabricar un objetivo con el texto del cruce sería salir a pagarle al
   * modelo por una respuesta que después se tira. Lo que sí aporta el cruce es
   * **dónde mirar**, y eso es exactamente lo que se usa.
   */
  relecturas?: readonly RelecturaPedida[];
}

/**
 * El resultado de una corrida.
 *
 * `propuestos + aplicados + sinResultado` puede ser **menor** que `objetivos`,
 * y la diferencia son los objetivos que encontraron el dato pero no lo
 * escribieron: el arquitecto cerró la consulta mientras la corrida estaba en
 * vuelo, o la propuesta armada no pasó `zValorPropuesto`. Ninguno de los dos
 * casos es "el dato no está en la documentación", que es lo que `sinResultado`
 * significa; meterlos ahí sería mentir en el único número que dice si vale la
 * pena seguir buscando. Los dos quedan en la auditoría de la corrida.
 */
export interface ResultadoBusqueda {
  /**
   * Hallazgos que efectivamente se salieron a buscar. **No** cuenta los que ya
   * tenían marca de "buscado y no está" sobre esta misma documentación: esos no
   * se buscaron (decisión 6). Cuántos se saltearon queda en la auditoría de la
   * corrida, `omitidosPorMarca`.
   */
  objetivos: number;
  /** Láminas que se releyeron: una llamada al provider cada una. */
  laminasConsultadas: number;
  /**
   * Objetivos cuya propuesta quedó escrita en la consulta, esperando un click.
   *
   * Son los que **no** alcanzaron el umbral, o los que lo alcanzaron pero no
   * podían aplicarse: falta alguno de los campos que la consulta pide (se
   * responde entera o no se responde), el campo está fuera de
   * `CAMPOS_DEDUCIBLES`, la entidad ya tiene otro valor cargado, o el arquitecto
   * ya rechazó (o validó a mano) la deducción de ese campo.
   */
  propuestos: number;
  /**
   * Objetivos que se **aplicaron**: quedó una deducción `validada` con el dato y
   * la consulta se cerró sola (§3.1). Disjunto de `propuestos`: un objetivo o se
   * aplica o se propone, nunca las dos cosas.
   */
  aplicados: number;
  /**
   * Objetivos que volvieron vacíos de **las láminas que se leyeron**.
   *
   * Con la corrida completa eso es "el dato no está en la documentación", y por
   * eso se marcan. Si el cap truncó las candidatas, es apenas "no apareció en
   * las que llegamos a mirar": el número sale igual —es lo que pasó— pero no se
   * escribe ninguna marca, y la auditoría de la corrida lo dice
   * (`truncadaPorCap`).
   */
  sinResultado: number;
}

/** Un dato encontrado, con la lámina en la que se lo encontró. */
interface Hallado extends DatoEncontrado {
  laminaId: string;
}

/** Una lámina candidata, con todo lo que hace falta para releerla. */
interface LaminaCandidata {
  id: string;
  numeroPagina: number;
  archivoRef: string;
  codigo: string | null;
  titulo: string | null;
  tipo: LaminaIndice['tipo'];
  estadoAnalisis: string;
  textoExtraido: string | null;
  documentoNombre: string;
}

// ---------------------------------------------------------------------------
// Qué se sale a buscar
// ---------------------------------------------------------------------------

/**
 * `true` si la consulta es de las que un dato leído en la documentación puede
 * responder.
 *
 * Quedan afuera dos namespaces del pipeline, y no por prolijidad:
 *
 *  - `escala.*` no apunta a un dato de una entidad sino a la escala de la
 *    lámina, que se confirma con el botón de escala (decisión 7 del plan) y que
 *    ya llega propuesta desde el rótulo;
 *  - `verificacion.*` no pide un dato: reporta que dos lecturas de la misma
 *    lámina no coincidieron. Buscar "el dato" ahí es pedirle a una tercera
 *    lectura que desempate dos anteriores, y el arquitecto tiene que mirar esa
 *    diferencia con sus ojos.
 */
function esClaveBuscable(clave: string): boolean {
  return !clave.startsWith(PREFIJO_ESCALA) && !clave.startsWith(PREFIJO_VERIFICACION);
}

/**
 * `true` si la entidad ya tiene el campo. Mismo criterio que los rubros: una
 * medida tiene que estar **y** ser positiva; un texto, no estar vacío.
 *
 * Es lo que evita pagar una llamada para buscar el ancho de una carpintería a
 * la que solo le falta el alto.
 */
function yaLoTiene(entidad: EntidadPersistida, campo: string): boolean {
  return esCampoDeMedida(campo)
    ? leerMedida(entidad, campo) !== null
    : leerTexto(entidad, campo) !== null;
}

/** Cómo se nombra la entidad dentro del pedido que lee el modelo. */
function etiquetaEntidad(entidad: EntidadPersistida): string {
  return `${entidad.tipo} ${entidad.nombre}`;
}

interface Pedido {
  hallazgo: Hallazgo;
  objetivo: ObjetivoBusqueda;
  /** Seteado ⇒ la consulta pide un **dato de obra**, no un campo de una entidad. */
  dato?: TargetDato;
}

/**
 * El único campo de un objetivo de dato de obra, re-exportado.
 *
 * La constante vive en `@/lib/hallazgos/taxonomia` —el módulo puro de la
 * taxonomía— porque son tres los que tienen que coincidir en la misma cadena:
 * esta búsqueda, el resolver de la bandeja (que lee `valores.valor` al
 * responder) y la pantalla (que nombra su input con eso). Se re-exporta acá
 * para no romper a quien la venía leyendo de este módulo.
 */
export { CAMPO_DATO_OBRA };

/**
 * Cómo se le pide al modelo un hecho de la obra.
 *
 * El texto nombra **el dato** (su clave y su unidad) y **a quiénes afecta**: eso
 * último ya viene en la descripción del hallazgo, que `hallazgoDatoObraFaltante`
 * arma con los nombres de las entidades ("Afecta a T1, T2 y T3").
 */
export function descripcionDeDato(dato: TargetDato, descripcionHallazgo: string): string {
  const unidad = dato.unidad === undefined ? '' : ` (en ${dato.unidad})`;
  return `Dato de obra ${dato.clave}${unidad} — ${descripcionHallazgo}`;
}

/**
 * Los hallazgos abiertos, con target y sin propuesta, traducidos a pedidos.
 *
 * Dos clases de target, y las dos se buscan:
 *
 *  - **`targetRef`**: le falta un campo a una entidad (el ancho de FP01). Se
 *    piden los campos que la entidad todavía no tiene.
 *  - **`targetDato`**: le falta un hecho a la **obra** (la altura de local de
 *    PB, que afecta a los cuatro tabiques). Se pide un solo campo,
 *    `CAMPO_DATO_OBRA`. Desde que la altura dejó de preguntarse entidad por
 *    entidad (§5.2), estas son las únicas consultas que piden una altura: sin
 *    esta rama, **nadie vuelve a leer un corte buscando una altura nunca más**.
 *
 * El orden es el de la base filtrado por clave, que es estable dentro de una
 * obra: la lista que se le manda al modelo no cambia entre corridas idénticas.
 */
function armarPedidos(
  filas: readonly Hallazgo[],
  porEntidad: ReadonlyMap<string, EntidadPersistida>,
): Pedido[] {
  const pedidos: Pedido[] = [];

  for (const fila of filas) {
    if (!esClaveBuscable(fila.clave)) continue;

    const dato = fila.targetDato;
    if (dato) {
      pedidos.push({
        hallazgo: fila,
        objetivo: {
          clave: fila.clave,
          descripcion: descripcionDeDato(dato, fila.descripcion),
          campos: [CAMPO_DATO_OBRA],
        },
        dato,
      });
      continue;
    }

    const target = fila.targetRef;
    if (!target) continue;
    const entidad = porEntidad.get(target.entidadId);
    if (!entidad) continue;

    // `camposDelTarget` es el único lector válido de `target_ref` (T0).
    const campos = camposDelTarget(target).filter((campo) => !yaLoTiene(entidad, campo));
    if (campos.length === 0) continue;

    pedidos.push({
      hallazgo: fila,
      objetivo: {
        clave: fila.clave,
        descripcion: `${etiquetaEntidad(entidad)} — ${fila.descripcion}`,
        campos,
      },
    });
  }

  return pedidos;
}

/**
 * La propuesta de un dato de obra, con su valor en el tipo que corresponde, o
 * `null` si lo que volvió no sirve para ese dato.
 *
 * **El contrato que T11 va a leer al confirmar**: la propuesta de un hallazgo
 * con `targetDato` lleva `valores: { valor }` —una sola clave,
 * `CAMPO_DATO_OBRA`—, la `fuente` donde se leyó y su `confianza`, con `origen:
 * 'busqueda_dirigida'`. Confirmarla escribe **`datos_obra`** (clave, valor,
 * unidad del `targetDato`, fuentes y origen declarado), no
 * `entidades.atributos_json`: el hecho es de la obra y el recompute lo propaga
 * a todas las entidades que lo necesitaban. Como siempre, la búsqueda **jamás**
 * escribe el dato (P4): lo deja propuesto y el arquitecto confirma.
 *
 * Un dato **con unidad** es una medida y su valor tiene que ser un número
 * positivo: `esCampoDeMedida('valor')` es `false` —el nombre no lleva sufijo de
 * unidad— así que el saneo del provider lo dejó pasar como texto, y un "no
 * figura" o un "2,05 m" propuesto como altura es una tarjeta que el arquitecto
 * no puede confirmar. Sin unidad es un texto y se acepta tal cual (`solado`,
 * `revestimiento`).
 */
export function propuestaDeDato(
  propuesta: ValorPropuesto,
  dato: TargetDato,
): ValorPropuesto | null {
  const crudo = propuesta.valores[CAMPO_DATO_OBRA];
  if (crudo === undefined) return null;
  if (dato.unidad === undefined) return propuesta;

  const numero = typeof crudo === 'number' ? crudo : Number(String(crudo).replace(',', '.'));
  if (!Number.isFinite(numero) || numero <= 0) return null;
  return { ...propuesta, valores: { [CAMPO_DATO_OBRA]: numero } };
}

// ---------------------------------------------------------------------------
// Dónde se busca
// ---------------------------------------------------------------------------

/**
 * Las láminas que vale la pena releer, en el orden en que se leen.
 *
 * Dos familias:
 *
 *  - **las citadas por los hallazgos** (`laminas_json`), que son donde está
 *    dibujado el elemento al que le falta el dato: la cota puede estar ahí
 *    mismo, en un detalle que el análisis no asoció a la entidad;
 *  - **todas las planillas analizadas de la obra**, aunque ningún hallazgo las
 *    cite. Ese es el caso del reclamo: la planilla de carpinterías no genera
 *    entidades (es una tabla, no un dibujo), así que jamás aparecería citada, y
 *    es justo donde están las medidas.
 *
 * Las planillas van **primero** porque es donde el dato aparece escrito con
 * todas las letras. Con el loop cortando apenas no queda nada pendiente, ese
 * orden es lo que hace que la obra del reclamo se resuelva con una sola llamada.
 *
 * **Caso de borde conocido:** el corte por cap es sobre la lista ya ordenada,
 * así que una obra con más de `cap` planillas analizadas no llega a mirar
 * ninguna lámina citada. Es el orden correcto igual —las planillas son donde
 * está el dato, y una obra con nueve planillas es una obra donde el dato está en
 * una planilla—, pero si algún día aparece una obra así y el dato se escapa, el
 * arreglo es reservar un par de lugares del cap para las citadas, no invertir la
 * prioridad.
 *
 * Por eso devuelve también **`truncado`**: la corrida necesita saber que quedó
 * documentación sin leer para no marcar los objetivos vacíos como "buscado y no
 * está" (ver la decisión 6 en la cabecera del módulo). La marca dice que el
 * dato **no está en la documentación**, y sobre una corrida truncada eso sería
 * una afirmación sobre láminas que nadie abrió — que además hace que la corrida
 * siguiente ni siquiera vuelva a intentar.
 */
export interface OrdenDeBusqueda {
  /**
   * Láminas que el **cruce** pidió releer: miró el expediente entero y dijo
   * dónde mirar, que es más información que la que tiene esta función.
   */
  prioritarias?: readonly string[];
  /**
   * `true` si entre los objetivos hay una **altura de obra**. Una altura de
   * local está acotada en el corte, no en una tabla de carpinterías.
   */
  cortes?: boolean;
  cap?: number;
}

/**
 * Cuántos lugares del cap se les **reservan** a las láminas dirigidas —las que
 * pidió el cruce y los cortes cuando falta una altura—.
 *
 * Es una reserva y no una inversión de prioridad, y la diferencia importa: con
 * el cap en 8, poner todos los cortes adelante deja a una obra con nueve cortes
 * sin abrir una sola planilla, que es exactamente donde están escritas las
 * medidas de las carpinterías (la decisión 2 de este módulo). Con dos lugares
 * alcanza —una altura está en el primer corte que se mire— y el resto de la
 * lista sigue como estaba.
 */
export const RESERVA_DIRIGIDAS = 2;

export function laminasCandidatas(
  todas: readonly LaminaCandidata[],
  citadas: ReadonlySet<string>,
  orden: OrdenDeBusqueda | number = {},
): { laminas: LaminaCandidata[]; truncado: boolean } {
  // El tercer parámetro era el cap a secas; se sigue aceptando así para no
  // romper a quien ya lo llamaba (y porque el cap es lo único que se pisa en
  // los tests del truncado).
  const opciones: OrdenDeBusqueda = typeof orden === 'number' ? { cap: orden } : orden;
  const cap = opciones.cap ?? MAX_LAMINAS_POR_BUSQUEDA;

  const analizada = (lamina: LaminaCandidata): boolean => lamina.estadoAnalisis === 'analizada';
  const esPlanilla = (lamina: LaminaCandidata): boolean =>
    lamina.tipo === 'planilla' && analizada(lamina);
  const esCorte = (lamina: LaminaCandidata): boolean => lamina.tipo === 'corte' && analizada(lamina);

  const pedidas = new Set(opciones.prioritarias ?? []);
  const cortes = opciones.cortes === true ? todas.filter(esCorte) : [];
  // Las dirigidas entran hasta la reserva; las que sobran **no son candidatas**,
  // igual que antes de que esta prioridad existiera. No entran al final de la
  // lista a propósito: engordarían el conteo del truncado y una obra con muchos
  // cortes no volvería a marcar nunca un objetivo como "buscado y no está",
  // pagándolo de nuevo en cada corrida (decisión 6).
  const dirigidas = sinRepetir([
    ...todas.filter((lamina) => pedidas.has(lamina.id)),
    ...cortes,
  ]).slice(0, RESERVA_DIRIGIDAS);

  const planillas = todas.filter(esPlanilla);
  const otras = todas.filter((lamina) => citadas.has(lamina.id));

  // Sin repetir: una lámina que es corte, está citada y además la pidió el
  // cruce se lee una sola vez, en la posición más temprana que le toque.
  const ordenadas = sinRepetir([...dirigidas, ...planillas, ...otras]);
  return { laminas: ordenadas.slice(0, cap), truncado: ordenadas.length > cap };
}

function sinRepetir(laminas: readonly LaminaCandidata[]): LaminaCandidata[] {
  const vistas = new Set<string>();
  const unicas: LaminaCandidata[] = [];
  for (const lamina of laminas) {
    if (vistas.has(lamina.id)) continue;
    vistas.add(lamina.id);
    unicas.push(lamina);
  }
  return unicas;
}

// ---------------------------------------------------------------------------
// Lo que ya se buscó y no estaba
// ---------------------------------------------------------------------------

/** Lo que de una lámina define si la documentación de la obra cambió. */
type LaminaParaHuella = Pick<LaminaCandidata, 'id' | 'tipo' | 'estadoAnalisis' | 'textoExtraido'>;

/**
 * Huella de la documentación de la obra: **qué hay para leer y qué dice**.
 *
 * Es el reloj de la marca de "buscado y no está", y tiene que fallar para los
 * dos lados a la vez:
 *
 *  - **un reproceso del mismo documento no la mueve** — las láminas son las
 *    mismas, con el mismo texto y el mismo estado—, que es exactamente el caso
 *    que había que dejar de pagar;
 *  - **documentación nueva sí la mueve**: una lámina nueva (id nuevo), una que
 *    pasó de `bloqueada_escala` a `analizada` (recién ahora es candidata a
 *    releerse), una revisión que cambió el texto o el tipo de la lámina.
 *
 * Por eso entran esos cuatro campos y no una fecha: el dato no aparece porque
 * pase el tiempo, aparece porque el arquitecto sube el plano que lo tiene. Y
 * entra el **texto completo**, no su largo: una revisión que reemplaza una cota
 * por otra deja el largo igual y tiene que caducar la marca igual.
 *
 * Es la huella de **toda la obra**, no la de las candidatas que se leyeron: una
 * lámina nueva puede cambiar qué láminas son candidatas, y una marca que no
 * mirara eso no caducaría cuando llega justo la planilla que faltaba.
 */
export function huellaDocumentacion(laminas: readonly LaminaParaHuella[]): string {
  const filas = laminas
    .map((l) => `${l.id}|${l.tipo ?? ''}|${l.estadoAnalisis}|${l.textoExtraido ?? ''}`)
    .sort();

  const hash = createHash('sha256');
  // Las filas entran serializadas, no concatenadas con un separador: JSON escapa
  // las comillas y los saltos de línea, así que dos láminas no pueden "fusionarse"
  // en una huella distinta por lo que digan sus textos. Un separador imprimible no
  // puede garantizarlo —el texto extraído de un PDF es libre y puede traer
  // cualquier cosa— y el que sí podía, un byte NUL, le da a `git diff` un archivo
  // binario y **lo esconde de `grep -r` y de `rg`, en silencio**: este archivo no
  // aparecía en una búsqueda recursiva. Es la misma trampa que ya documenta
  // `claveDeEntidad` en `procesar.ts`.
  hash.update(JSON.stringify(filas));
  return hash.digest('hex');
}

/**
 * `true` si la marca del hallazgo todavía vale para este objetivo: **este mismo
 * provider** buscó **estos** campos sobre **esta misma** documentación y no
 * estaban.
 *
 * Los campos importan además de la huella porque el objetivo puede haber
 * crecido: si la consulta pedía el ancho y ahora pide ancho y alto, lo que se
 * buscó no cubre lo que falta y hay que volver a salir.
 *
 * Y el provider importa porque no todos buscan igual. El caso concreto: una
 * obra subida **sin `ANTHROPIC_API_KEY`** la busca el mock, que sin fixture
 * devuelve `[]` — o sea que marcaría todos los objetivos de la obra como "el
 * dato no está en la documentación", con la huella real. Al configurar la key,
 * el provider de verdad no saldría a buscar nunca: la huella no cambió. La obra
 * quedaba envenenada por el orden en que se hicieron las cosas, sin nada en la
 * pantalla que lo explicara. Una marca sin `provider` —las escritas antes de
 * esto— no coincide con ninguno: se vuelve a buscar una vez, que es el lado
 * seguro del error.
 */
export function marcaVigente(
  marca: MarcaBusqueda | null | undefined,
  huella: string,
  campos: readonly string[],
  provider: string,
): boolean {
  if (!marca || marca.huella !== huella || marca.provider !== provider) return false;
  const buscados = new Set(marca.campos);
  return campos.every((campo) => buscados.has(campo));
}

/**
 * Deja la marca en el hallazgo, **solo si sigue abierto**. Mismo `UPDATE`
 * condicional que `escribirPropuesta`, y por el mismo motivo: entre que se
 * pidió el dato y se escribe el resultado, el arquitecto puede haber cerrado la
 * consulta desde la bandeja. Marcar una consulta cerrada no rompe nada, pero
 * escribir sobre lo que él cerró es una regla del módulo, no una optimización.
 */
async function marcarSinResultado(
  db: Db,
  hallazgoId: string,
  marca: MarcaBusqueda,
): Promise<boolean> {
  const filas = await db
    .update(hallazgos)
    .set({ busquedaJson: marca })
    .where(and(eq(hallazgos.id, hallazgoId), eq(hallazgos.estado, 'abierto')))
    .returning({ id: hallazgos.id });

  return filas.length > 0;
}

// ---------------------------------------------------------------------------
// De lo encontrado a la propuesta
// ---------------------------------------------------------------------------

/**
 * Arma la propuesta de un objetivo con lo que volvió de las láminas.
 *
 *  - **por campo gana la mayor confianza** (ya resuelto en `mejores`): si una
 *    lámina devuelve dos lecturas del mismo vano, se propone la más segura.
 *    Ojo con el alcance real: como el loop corta apenas el campo aparece, esa
 *    competencia se resuelve **dentro de la respuesta de una lámina**, no entre
 *    láminas — un campo que ya se encontró no se vuelve a pedir. Es el precio
 *    de no pagar una llamada por lámina, y está tomado a propósito;
 *  - **la fuente es la del campo mejor leído**: `ValorPropuesto` lleva una sola,
 *    y señalar la lectura más confiable es lo que le sirve al arquitecto que
 *    abre el visor para verificarla;
 *  - **la confianza es la mínima entre los campos**: una tarjeta que propone
 *    ancho al 95 % y alto al 60 % vale por su eslabón más débil. Promediar
 *    escondería el alto flojo detrás del ancho bueno.
 *
 * `null` si no se encontró ningún campo del objetivo.
 */
function armarPropuesta(
  objetivo: ObjetivoBusqueda,
  mejores: ReadonlyMap<string, Hallado>,
): ValorPropuesto | null {
  // En el orden de los campos del target: `valores` queda estable y la tarjeta
  // pide el ancho antes que el alto, como el hallazgo.
  const ganadores = objetivo.campos
    .map((campo) => mejores.get(campo))
    .filter((hallado): hallado is Hallado => hallado !== undefined);
  if (ganadores.length === 0) return null;

  const valores: Record<string, number | string> = {};
  for (const ganador of ganadores) valores[ganador.campo] = ganador.valor;

  const mejor = ganadores.reduce((a, b) => (b.confianza > a.confianza ? b : a));

  return {
    valores,
    fuente: { laminaId: mejor.laminaId, bbox: mejor.bbox },
    confianza: Math.min(...ganadores.map((ganador) => ganador.confianza)),
    origen: 'busqueda_dirigida',
  };
}

/**
 * La propuesta validada contra el contrato de `hallazgos.valor_propuesto_json`,
 * o `null` si no lo cumple.
 *
 * `sanearBusqueda` es la disciplina **del provider** sobre lo que devuelve un
 * modelo; esto es la del **pipeline** sobre lo que escribe en la base, y son dos
 * cosas distintas: `deps.provider` es inyectable y `DatoEncontrado` es una
 * interfaz de TypeScript, así que un provider que no pase por el saneo —o que
 * tenga un bug— puede devolver una confianza de 3 o un bbox fuera de la lámina
 * sin que nada lo frene. Confiar en que el de al lado ya validó es exactamente
 * cómo entra basura a una columna `jsonb`.
 *
 * Descarta en vez de explotar: la búsqueda es aditiva, y una propuesta que no
 * cumple el contrato deja la consulta como estaba —una pregunta honesta en la
 * bandeja— en vez de tirar abajo la corrida entera. El descarte se cuenta y
 * viaja en la auditoría de la corrida, así que no es silencioso.
 */
function propuestaValida(propuesta: ValorPropuesto): ValorPropuesto | null {
  const validada = zValorPropuesto.safeParse(propuesta);
  return validada.success ? validada.data : null;
}

/**
 * Escribe la propuesta **solo si el hallazgo sigue abierto**, en el mismo
 * `UPDATE`. Devuelve `false` si no tocó ninguna fila.
 *
 * La condición va en el `WHERE` y no solo en un `if` previo: entre leer la fila
 * y escribirla pasan milisegundos en los que el arquitecto puede responder o
 * descartar la consulta desde la bandeja, y con el chequeo únicamente en
 * memoria la propuesta se escribía igual sobre un hallazgo ya cerrado. Es el
 * mismo `UPDATE` condicional con el que `plataforma/usuarios.ts` protege al
 * último titular del estudio.
 *
 * Exportada para poder testear esa condición sola: simular la carrera de verdad
 * pediría meter una costura en el medio de la corrida, y lo que hay que probar
 * es que el `WHERE` la sostiene aunque el `if` no la haya visto.
 */
export async function escribirPropuesta(
  db: Db,
  hallazgoId: string,
  propuesta: ValorPropuesto,
): Promise<boolean> {
  const filas = await db
    .update(hallazgos)
    .set({ valorPropuestoJson: propuesta })
    .where(and(eq(hallazgos.id, hallazgoId), eq(hallazgos.estado, 'abierto')))
    .returning({ id: hallazgos.id });

  return filas.length > 0;
}

// ---------------------------------------------------------------------------
// De la propuesta al dato aplicado (§3.1)
// ---------------------------------------------------------------------------

/**
 * La nota que acompaña a una consulta que la búsqueda cerró sola.
 *
 * La bandeja la muestra pegada a la respuesta («Ancho (m): 0,9 · Alto (m):
 * 2,05 — La búsqueda dirigida…»), y dice las dos cosas que el arquitecto
 * necesita para no sentir que le pasaron un dato por abajo: **quién** lo puso y
 * **dónde** se corrige.
 */
export const NOTA_APLICADA =
  'La búsqueda dirigida lo encontró en la documentación y lo aplicó: si está mal, revertilo desde «Para revisar».';

/**
 * La entidad a la que apunta la consulta, con la obra en el `where` (RNF-4).
 * `undefined` si un reproceso se la llevó: entonces no hay dónde aplicar nada.
 */
async function entidadDeLaObra(
  db: Db,
  obraId: string,
  entidadId: string,
): Promise<Entidad | undefined> {
  const [fila] = await db
    .select()
    .from(entidades)
    .where(and(eq(entidades.id, entidadId), eq(entidades.obraId, obraId)));
  return fila;
}

/** Lo que hace falta para escribir la deducción, ya verificado. */
export interface Aplicable {
  /** `campo → valor`, en el orden en que la consulta los pide. */
  valores: Record<string, number>;
  /** La de la lectura, ya verificada contra el umbral. */
  confianza: number;
  /** La lámina + bbox donde se leyó (P1). Siempre al menos una. */
  fuentes: Fuente[];
}

/**
 * Los valores de una propuesta que se pueden **aplicar** como deducción, o
 * `null` si esta consulta se contesta proponiendo.
 *
 * Es el portero de §3.1 y cada condición tapa un agujero distinto:
 *
 *  - **fuente** (P1). Sin `lámina + bbox` el dato no se puede señalar en el
 *    visor, y un número sin de-dónde-salió no entra a la base nunca.
 *  - **confianza ≥ `UMBRAL_CONFIANZA`**. Es el único umbral del sistema (0,50):
 *    lo que está por debajo no se puede sostener y sigue siendo una pregunta.
 *    Una propuesta sin confianza tampoco aplica — no hay contra qué medirla.
 *  - **todos los campos, o ninguno.** Una consulta multi-campo se responde
 *    **entera**: cerrarla con el ancho y sin el alto pierde el alto para
 *    siempre, porque el hallazgo cerrado no se vuelve a abrir mientras el
 *    ancho alcance para que el motor no lo re-emita. Este repo ya pagó ese
 *    error dos veces —en la respuesta parcial de la bandeja y en el "0"—, y la
 *    forma que toma acá es exactamente la misma.
 *  - **`CAMPOS_DEDUCIBLES`** (RF-506). El umbral bajó; la whitelist no se
 *    movió. Nada estructural ni de seguridad se auto-completa, y un campo de
 *    texto (`tipo`, `material`) sigue siendo una pregunta para una persona.
 *  - **una medida positiva.** `sanearBusqueda` ya lo exige, pero
 *    `deps.provider` es inyectable y `DatoEncontrado` es una interfaz de
 *    TypeScript: el pipeline no confía en que el de al lado haya validado.
 *  - **no pisa lo que ya está cargado.** Misma regla 3 que `validarDeduccion`:
 *    si alguien escribió otro número mientras la corrida volaba, decide una
 *    persona, no el modelo.
 *
 * Falta una séptima condición que **no** está acá porque necesita la base: que
 * ninguno de los campos tenga ya una deducción que decidió una persona
 * (`esDecidida`). Vive en el llamador, junto a la lectura de `deducciones`.
 */
export function valoresAplicables(
  propuesta: ValorPropuesto,
  campos: readonly string[],
  entidad: Pick<Entidad, 'tipo' | 'atributosJson'>,
): Aplicable | null {
  if (propuesta.fuente === undefined) return null;
  if (propuesta.confianza === undefined || propuesta.confianza < UMBRAL_CONFIANZA) return null;
  if (campos.length === 0) return null;

  const valores: Record<string, number> = {};
  for (const campo of campos) {
    const crudo = propuesta.valores[campo];
    if (crudo === undefined) return null;
    if (!esCampoDeducible(entidad.tipo, campo)) return null;

    const numero = typeof crudo === 'number' ? crudo : Number(String(crudo).replace(',', '.'));
    if (!Number.isFinite(numero) || numero <= 0) return null;

    const cargado = entidad.atributosJson[campo];
    if (cargado !== undefined && cargado !== null && cargado !== '' && cargado !== numero) {
      return null;
    }
    valores[campo] = numero;
  }

  return { valores, confianza: propuesta.confianza, fuentes: [propuesta.fuente] };
}

// ---------------------------------------------------------------------------
// La fila que aplica el dato: una deducción validada, como el cruce
// ---------------------------------------------------------------------------

/** Lo que se escribe en `deducciones`, sin lo que pone la base. */
type ValoresDeduccion = Omit<NuevaDeduccion, 'id' | 'createdAt'>;

/**
 * Las deducciones que ya existen para esos campos de esa entidad, por campo.
 *
 * Se leen **antes** de cerrar la consulta porque una de ellas puede prohibir la
 * aplicación entera (`esDecidida`), y cerrar una consulta que después no se va a
 * responder es exactamente el error que este módulo evita en todos los otros
 * lados.
 */
async function deduccionesDeLaEntidad(
  db: Db,
  obraId: string,
  entidadId: string,
): Promise<Map<string, Deduccion>> {
  const filas = await db
    .select()
    .from(deducciones)
    .where(and(eq(deducciones.obraId, obraId), eq(deducciones.entidadId, entidadId)));
  return new Map(filas.map((fila) => [fila.campo, fila]));
}

/**
 * La fila con la que la búsqueda aplica un campo (§3.2).
 *
 * `estado: 'validada'` con `validado_por: null` es la firma de "lo decidió el
 * sistema": el overlay del recompute la aplica, la solapa «Para revisar» la
 * lista y `rechazarDeduccion` la deshace. Los tres comportamientos salen de esas
 * dos columnas, y por eso van explícitas aunque `validado_por` ya sea nulo por
 * default.
 */
function filaDeBusqueda(
  obraId: string,
  entidadId: string,
  campo: string,
  valor: number,
  aplicable: Aplicable,
): ValoresDeduccion {
  return {
    obraId,
    entidadId,
    campo,
    regla: REGLA_BUSQUEDA,
    fuentesJson: aplicable.fuentes,
    // `{ [campo]: valor }`: el contrato de la columna (`src/db/schema.ts`), que
    // es lo que `aplicarDeduccionesValidadas` mergea sobre la entidad.
    valorJson: { [campo]: valor },
    confianza: aplicable.confianza,
    estado: 'validada',
    validadoPor: null,
  };
}

/** Nada cambió ⇒ ni `UPDATE` ni línea de auditoría (idempotencia). */
function sinCambios(previa: Deduccion, fila: ValoresDeduccion): boolean {
  return (
    previa.regla === fila.regla &&
    previa.estado === 'validada' &&
    previa.validadoPor === null &&
    previa.confianza === fila.confianza &&
    igualJson(previa.valorJson, fila.valorJson) &&
    igualJson(previa.fuentesJson, fila.fuentesJson)
  );
}

/**
 * Escribe las deducciones de una consulta aplicada y devuelve **qué campos**
 * cambiaron, para auditarlos uno por uno.
 *
 * Los altas van en un solo `INSERT` con todas las filas: la consulta se responde
 * entera, así que también se escribe entera o no se escribe. Sin eso, un fallo
 * entre el ancho y el alto dejaba la consulta cerrada con la mitad del dato
 * puesto — y aunque el recompute repara eso (reabre el faltante), no hay motivo
 * para producirlo pudiendo no hacerlo.
 */
async function escribirDeducciones(
  db: Db,
  obraId: string,
  entidadId: string,
  aplicable: Aplicable,
  previas: ReadonlyMap<string, Deduccion>,
): Promise<string[]> {
  const altas: ValoresDeduccion[] = [];
  const cambiados: string[] = [];

  for (const [campo, valor] of Object.entries(aplicable.valores)) {
    const fila = filaDeBusqueda(obraId, entidadId, campo, valor, aplicable);
    const previa = previas.get(campo);

    if (previa === undefined) {
      altas.push(fila);
      cambiados.push(campo);
      continue;
    }
    if (sinCambios(previa, fila)) continue;

    await db.update(deducciones).set(fila).where(eq(deducciones.id, previa.id));
    cambiados.push(campo);
  }

  if (altas.length > 0) await db.insert(deducciones).values(altas);
  return cambiados;
}

/**
 * La respuesta con la que se cierra una consulta aplicada.
 *
 * **`auto` lleva la frase del recompute y no una propia, y eso no es un
 * copy-paste.** `cerradoPorElRecompute()` (`recomputar.ts`) reconoce "esto lo
 * cerró el sistema y no una persona" por dos marcas exactas: `resuelto_por` en
 * `null` y **ese** texto en `auto`. Es lo único que hace que la consulta **se
 * reabra** si el dato que la resolvió se cae —alguien borra el atributo, entra
 * una revisión de la lámina—, y también lo que la repara si esta corrida se
 * muere entre cerrar la consulta y escribir la entidad. Una frase propia acá
 * dejaría el hueco cerrado para siempre, sin ítem y sin consulta: justo lo que
 * P4 prohíbe.
 *
 * Lo que el arquitecto lee sí es propio: `tipo: 'valor'` hace que la bandeja la
 * muestre campo por campo, como una respuesta tipeada, y la `nota` dice quién
 * la puso.
 */
export function respuestaAplicada(
  valores: Readonly<Record<string, number>>,
  propuesta: ValorPropuesto,
): Record<string, unknown> {
  return {
    ...RESPUESTA_AUTO_RESUELTO,
    tipo: 'valor',
    valores: { ...valores },
    origen: propuesta.origen,
    ...(propuesta.confianza === undefined ? {} : { confianza: propuesta.confianza }),
    ...(propuesta.fuente === undefined ? {} : { laminaId: propuesta.fuente.laminaId }),
    nota: NOTA_APLICADA,
  };
}

/**
 * Cierra la consulta **solo si sigue abierta**, y con eso se la queda.
 *
 * Mismo `UPDATE` condicional que `escribirPropuesta`, y acá es más que una
 * protección: es el **orden** de la aplicación. Se cierra primero y se escribe
 * la deducción después, porque cerrar es lo único atómico que hay. Si el
 * arquitecto contestó mientras la corrida volaba, este `UPDATE` no toca ninguna
 * fila y **no se escribe nada**: su número queda, que es la regla 5 del módulo.
 * Al revés —deducción primero— la corrida le tapaba el dato que él acababa de
 * cargar y recién después se enteraba de que había llegado tarde.
 *
 * `resuelto_por` va explícito en `null` aunque ya lo esté: es la marca que
 * distingue "lo cerró el sistema" de "lo decidió una persona", y de eso depende
 * que el recompute pueda reabrirla.
 */
export async function cerrarPorAplicacion(
  db: Db,
  hallazgoId: string,
  respuesta: Record<string, unknown>,
): Promise<boolean> {
  const filas = await db
    .update(hallazgos)
    .set({ estado: 'respondido', respuestaJson: respuesta, resueltoPor: null })
    .where(and(eq(hallazgos.id, hallazgoId), eq(hallazgos.estado, 'abierto')))
    .returning({ id: hallazgos.id });

  return filas.length > 0;
}

// ---------------------------------------------------------------------------

function auditar(
  obraId: string,
  accion: string,
  targetRef: string,
  diff: Record<string, unknown>,
): Promise<void> {
  return registrarAuditoria({
    obraId,
    actorTipo: 'agente',
    actorNombre: ACTOR_PIPELINE,
    accion,
    targetRef,
    diff,
  });
}

// ---------------------------------------------------------------------------
// Entrada pública
// ---------------------------------------------------------------------------

/**
 * Busca en la documentación de la obra los datos que la bandeja está pidiendo y
 * los deja como **propuesta** en cada consulta.
 *
 * No pide rol: la corre el pipeline al terminar de procesar un documento, sin
 * usuario. El botón de la bandeja que la dispara a mano sí exige `colaborador`,
 * y eso se chequea en la acción (`src/lib/bandeja/`), que es donde hay actor.
 *
 * Sin nada que buscar sale sin tocar el storage, sin llamar al provider y sin
 * escribir una línea de auditoría: es la corrida que ocurre el 90 % de las
 * veces y tiene que ser gratis.
 */
export async function buscarDatosFaltantes(
  obraId: string,
  deps: DepsBusqueda = {},
): Promise<ResultadoBusqueda> {
  const db = deps.db ?? (await getDb());

  const [obra] = await db.select().from(obras).where(eq(obras.id, obraId));
  if (!obra) throw new ObraInexistenteError(obraId);

  const resultado: ResultadoBusqueda = {
    objetivos: 0,
    laminasConsultadas: 0,
    propuestos: 0,
    aplicados: 0,
    sinResultado: 0,
  };

  // Solo `abierto` + con target + sin propuesta. Las tres condiciones son la
  // idempotencia: una consulta que ya tiene propuesta no se vuelve a pagar.
  const abiertos = await db
    .select()
    .from(hallazgos)
    .where(
      and(
        eq(hallazgos.obraId, obraId),
        eq(hallazgos.estado, 'abierto'),
        isNull(hallazgos.valorPropuestoJson),
      ),
    )
    .orderBy(hallazgos.clave);
  if (abiertos.length === 0) return resultado;

  const filasEntidades = await db.select().from(entidades).where(eq(entidades.obraId, obraId));
  const porEntidad = new Map(
    filasEntidades.map((fila) => [fila.id, comoEntidadPersistida(fila)] as const),
  );

  const candidatos = armarPedidos(abiertos, porEntidad);
  if (candidatos.length === 0) return resultado;

  const todasLasLaminas: LaminaCandidata[] = await db
    .select({
      id: laminas.id,
      numeroPagina: laminas.numeroPagina,
      archivoRef: laminas.archivoRef,
      codigo: laminas.codigo,
      titulo: laminas.titulo,
      tipo: laminas.tipo,
      estadoAnalisis: laminas.estadoAnalisis,
      textoExtraido: laminas.textoExtraido,
      documentoNombre: documentos.nombreArchivo,
    })
    .from(laminas)
    .innerJoin(documentos, eq(documentos.id, laminas.documentoId))
    .where(eq(laminas.obraId, obraId))
    .orderBy(laminas.numeroPagina);

  // El provider se resuelve antes del filtro: la marca de "buscado y no está"
  // vale por provider, no solo por documentación (ver `marcaVigente`).
  const storage = deps.storage ?? getStorage();
  const provider = deps.provider ?? getBusquedaProvider();

  // Los que ya se buscaron sobre esta misma documentación no se vuelven a
  // pagar. Si el arquitecto sube algo nuevo, la huella cambia y vuelven a
  // entrar solos (decisión 6).
  const huella = huellaDocumentacion(todasLasLaminas);
  const pedidos = candidatos.filter(
    (pedido) =>
      !marcaVigente(pedido.hallazgo.busquedaJson, huella, pedido.objetivo.campos, provider.nombre),
  );
  const omitidos = candidatos.length - pedidos.length;
  if (pedidos.length === 0) return resultado;
  resultado.objetivos = pedidos.length;

  const citadas = new Set<string>();
  for (const pedido of pedidos) {
    for (const fuente of pedido.hallazgo.laminasJson) citadas.add(fuente.laminaId);
  }

  // Una altura de obra está acotada en el corte: si hay alguna en la lista, los
  // cortes se leen antes que las planillas (ver `laminasCandidatas`).
  const hayAlturas = pedidos.some(
    (pedido) => pedido.dato !== undefined && pedido.dato.clave.startsWith(PREFIJO_ALTURA),
  );
  const prioritarias = (deps.relecturas ?? []).map((relectura) => relectura.laminaId);
  const orden = { prioritarias, cortes: hayAlturas };
  const { laminas: candidatas, truncado } = laminasCandidatas(todasLasLaminas, citadas, orden);

  // El contexto de obra que ve el prompt. `indiceLaminas` sale de las láminas
  // que ya se leyeron: saber que existe una "DET00 — PLANILLA DE CARPINTERÍAS"
  // es parte de saber dónde mirar.
  const ctx: ObraContexto = {
    obraId,
    tipoObra: obra.tipo,
    indiceLaminas: todasLasLaminas.map(({ codigo, titulo, tipo }) => ({ codigo, titulo, tipo })),
  };

  /** Campos que todavía no se encontraron, por clave. */
  const pendientes = new Map(pedidos.map((pedido) => [pedido.objetivo.clave, new Set(pedido.objetivo.campos)]));
  /** Lo mejor leído hasta ahora: clave → campo → dato. */
  const mejores = new Map<string, Map<string, Hallado>>();

  for (const lamina of candidatas) {
    const objetivos = pedidos
      .map((pedido) => ({
        ...pedido.objetivo,
        campos: pedido.objetivo.campos.filter((campo) =>
          pendientes.get(pedido.objetivo.clave)?.has(campo),
        ),
      }))
      .filter((objetivo) => objetivo.campos.length > 0);

    // Nada pendiente: la planilla ya contestó todo y las láminas que quedan no
    // se leen. Es el corte que hace barata la búsqueda.
    if (objetivos.length === 0) break;

    const entrada: LaminaInput = {
      laminaId: lamina.id,
      pdfBytes: await storage.leer(lamina.archivoRef),
      documentoNombre: lamina.documentoNombre,
      numeroPagina: lamina.numeroPagina,
      // El texto ya está guardado en la lámina: no hace falta reabrir el PDF.
      ...(lamina.textoExtraido !== null ? { textoExtraido: lamina.textoExtraido } : {}),
    };

    // Un fallo del provider corta la corrida entera y sube. La búsqueda es
    // aditiva y `procesarDocumento` la llama envuelta de forma tolerante (T2):
    // tragarse el error acá lo escondería de los dos lados.
    const datos = await provider.buscarDatos(entrada, objetivos, ctx);
    resultado.laminasConsultadas += 1;

    for (const dato of datos) {
      const camposPendientes = pendientes.get(dato.clave);
      // El saneo del provider ya filtró a lo pedido; esto es la misma invariante
      // del lado del pipeline, que es quien la necesita para no escribir de más.
      if (!camposPendientes?.has(dato.campo)) continue;

      const porCampo = mejores.get(dato.clave) ?? new Map<string, Hallado>();
      const previo = porCampo.get(dato.campo);
      if (!previo || dato.confianza > previo.confianza) {
        porCampo.set(dato.campo, { ...dato, laminaId: lamina.id });
      }
      mejores.set(dato.clave, porCampo);
    }

    // Lo encontrado deja de pedirse: la lámina siguiente solo busca lo que falta.
    for (const [clave, porCampo] of mejores) {
      const camposPendientes = pendientes.get(clave);
      if (!camposPendientes) continue;
      for (const campo of porCampo.keys()) camposPendientes.delete(campo);
    }
  }

  const escritas: string[] = [];
  /** Consultas que se cerraron solas porque el dato entró al cómputo (§3.1). */
  const aplicadas: string[] = [];
  /** Consultas que no se aplicaron porque una persona ya decidió sobre el campo. */
  const yaDecididas: string[] = [];
  /** Propuestas que no cumplieron el contrato de la columna. */
  const invalidas: string[] = [];
  /** Consultas que el arquitecto cerró mientras la corrida estaba en vuelo. */
  const cerradasEnVuelo: string[] = [];
  /** Objetivos que se buscaron y no estaban: se marcan para no re-pagarlos. */
  const vacios: Pedido[] = [];

  /**
   * Cuántas consultas cerró esta corrida para quedárselas, hayan terminado de
   * escribirse o no.
   *
   * No es `resultado.aplicados`, y la diferencia es justo la que decide si el
   * recompute del final tiene que correr: una consulta cerrada ya le dice al
   * arquitecto "resuelto, con estos números", así que la planilla **tiene** que
   * volver a calcularse aunque la corrida se caiga tres pedidos después. Con el
   * contador de aplicados, una corrida que se moría en el medio dejaba consultas
   * resueltas y una planilla que no las reflejaba.
   */
  let cerradas = 0;

  /**
   * El error que cortó el loop, si lo hubo. Se guarda en vez de propagarse en el
   * acto: hay que cerrar la corrida —auditarla y recomputar lo que ya se aplicó—
   * antes de volver a tirarlo (ver el final de la función).
   */
  let fallo: unknown = null;

  try {
    for (const pedido of pedidos) {
      const armada = armarPropuesta(pedido.objetivo, mejores.get(pedido.objetivo.clave) ?? new Map());
      if (armada === null) {
        resultado.sinResultado += 1;
        vacios.push(pedido);
        continue;
      }

      // El contrato de `valor_propuesto_json` se aplica acá, antes de escribir:
      // el pipeline no confía en que el provider ya haya saneado. Y el de un dato
      // de obra tiene una vuelta más: `valor` no es un campo de medida por su
      // nombre, así que un "no figura" propuesto como altura llega hasta acá.
      const deDato = pedido.dato === undefined ? armada : propuestaDeDato(armada, pedido.dato);
      const propuesta = deDato === null ? null : propuestaValida(deDato);
      if (propuesta === null) {
        invalidas.push(pedido.objetivo.clave);
        continue;
      }

      // Se relee la fila: entre pedir el dato y guardarlo pasaron segundos de red
      // y el arquitecto pudo haber respondido o descartado la consulta. Lo que él
      // cerró no se toca (regla 3 de la bandeja).
      const [actual] = await db.select().from(hallazgos).where(eq(hallazgos.id, pedido.hallazgo.id));
      if (!actual || actual.estado !== 'abierto') {
        cerradasEnVuelo.push(pedido.objetivo.clave);
        continue;
      }
      // ¿Alcanza para aplicarlo, o hay que preguntar? (§3.1)
      //
      // Solo sobre un `targetRef`: aplicar un **dato de obra** es escribir
      // `datos_obra` —otra tabla, con su `definido_por` y su propio camino de
      // rechazo—, y una deducción necesita una entidad a la que apuntar
      // (`deducciones.entidad_id` es `NOT NULL`).
      const entidadDelPedido =
        pedido.dato === undefined && actual.targetRef !== null
          ? await entidadDeLaObra(db, obraId, actual.targetRef.entidadId)
          : undefined;
      const aplicable =
        entidadDelPedido === undefined
          ? null
          : valoresAplicables(propuesta, pedido.objetivo.campos, entidadDelPedido);

      // Lo que ya decidió una persona manda, y acá más que en ningún lado: sin
      // este chequeo, rechazar la deducción reabre el faltante (eso es lo que
      // hace `rechazarDeduccion`) y la corrida siguiente la vuelve a aplicar. El
      // rechazo no duraría ni hasta el próximo documento que se suba.
      const previas =
        aplicable === null || entidadDelPedido === undefined
          ? new Map<string, Deduccion>()
          : await deduccionesDeLaEntidad(db, obraId, entidadDelPedido.id);
      const decidida = Object.keys(aplicable?.valores ?? {}).some((campo) => {
        const fila = previas.get(campo);
        return fila !== undefined && esDecidida(fila);
      });

      if (aplicable !== null && entidadDelPedido !== undefined && !decidida) {
        // Cerrar primero, escribir después: ver `cerrarPorAplicacion`.
        const respuesta = respuestaAplicada(aplicable.valores, propuesta);
        if (!(await cerrarPorAplicacion(db, actual.id, respuesta))) {
          cerradasEnVuelo.push(pedido.objetivo.clave);
          continue;
        }
        cerradas += 1;

        const campos = await escribirDeducciones(
          db,
          obraId,
          entidadDelPedido.id,
          aplicable,
          previas,
        );

        for (const campo of campos) {
          await auditar(
            obraId,
            ACCION_DEDUCCION_APLICADA,
            `deducciones:${entidadDelPedido.id}.${campo}`,
            {
              regla: REGLA_BUSQUEDA,
              valor: aplicable.valores[campo],
              confianza: aplicable.confianza,
              fuentes: aplicable.fuentes.map((fuente) => fuente.laminaId),
            },
          );
        }

        await auditar(obraId, ACCION_APLICADA, `hallazgos:${pedido.objetivo.clave}`, {
          valores: aplicable.valores,
          confianza: aplicable.confianza,
          umbral: UMBRAL_CONFIANZA,
          laminaId: propuesta.fuente?.laminaId ?? null,
          motivo:
            'El dato está escrito en la documentación y la lectura alcanza el umbral: entra al ' +
            'cómputo marcado y reversible en vez de esperar un click.',
        });

        resultado.aplicados += 1;
        aplicadas.push(pedido.objetivo.clave);
        continue;
      }

      if (decidida) yaDecididas.push(pedido.objetivo.clave);

      if (igualJson(actual.valorPropuestoJson, propuesta)) {
        // Ya está escrita, idéntica: cuenta como propuesta y no se audita de nuevo.
        resultado.propuestos += 1;
        continue;
      }

      // Lo que no se puede aplicar queda propuesto y NO entra al cómputo: la
      // propuesta vive en el hallazgo hasta que alguien la confirme. Y solo si
      // sigue abierta: el chequeo de arriba mira una foto, este `UPDATE` mira la
      // fila.
      if (!(await escribirPropuesta(db, pedido.hallazgo.id, propuesta))) {
        cerradasEnVuelo.push(pedido.objetivo.clave);
        continue;
      }
      resultado.propuestos += 1;
      escritas.push(pedido.objetivo.clave);

      await auditar(obraId, ACCION_PROPUESTA, `hallazgos:${pedido.objetivo.clave}`, {
        origen: propuesta.origen,
        valores: propuesta.valores,
        confianza: propuesta.confianza,
        laminaId: propuesta.fuente?.laminaId ?? null,
      });
    }
  } catch (error) {
    // Lo que ya se cerró queda cerrado y se recomputa igual: ver `cerradas`.
    fallo = error;
  }

  // La marca va después de intentar todas las propuestas: si el provider se
  // cayó a mitad de la corrida, nada de esto llegó a escribirse y la próxima
  // vuelve a buscar, que es lo correcto — no se buscó, se rompió.
  //
  // Y por el mismo motivo **una corrida truncada por el cap no marca nada**. La
  // marca afirma "el dato no está en la documentación de la obra" y hace que la
  // corrida siguiente ni lo intente: si el cap dejó láminas sin abrir, eso sería
  // una afirmación sobre documentación que nadie leyó, apoyada encima en la
  // huella de la obra **entera** — así que la mentira no caduca hasta que entre
  // documentación nueva. La alternativa era guardar en la marca qué láminas se
  // consultaron y compararlas en la corrida siguiente; se descartó porque con
  // la documentación quieta el orden de candidatas es el mismo y la corrida
  // siguiente volvería a leer exactamente las mismas ocho: la marca no ahorraría
  // nada y la comparación agregaría un estado más que mantener. No marcar es lo
  // barato y lo honesto: la corrida que sí alcanzó a leer todo marca, y la que
  // no, no.
  //
  // Y una corrida que se **cayó** tampoco marca, por lo mismo: `vacios` es lo
  // que se alcanzó a mirar antes del error, no lo que la documentación no tiene.
  const marcadas: string[] = [];
  const at = new Date().toISOString();
  for (const pedido of truncado || fallo !== null ? [] : vacios) {
    const marca: MarcaBusqueda = {
      campos: pedido.objetivo.campos,
      huella,
      at,
      provider: provider.nombre,
    };
    if (!(await marcarSinResultado(db, pedido.hallazgo.id, marca))) {
      cerradasEnVuelo.push(pedido.objetivo.clave);
      continue;
    }
    marcadas.push(pedido.objetivo.clave);
    await auditar(obraId, ACCION_SIN_RESULTADO, `hallazgos:${pedido.objetivo.clave}`, {
      campos: marca.campos,
      huella,
      provider: provider.nombre,
      motivo:
        'El dato no está en la documentación de la obra: no se vuelve a buscar hasta que entre ' +
        'documentación nueva.',
    });
  }

  await auditar(obraId, ACCION_BUSQUEDA, `obras:${obraId}`, {
    objetivos: resultado.objetivos,
    laminasConsultadas: resultado.laminasConsultadas,
    propuestos: resultado.propuestos,
    aplicados: resultado.aplicados,
    sinResultado: resultado.sinResultado,
    claves: escritas,
    ...(aplicadas.length > 0 ? { aplicadas } : {}),
    ...(marcadas.length > 0 ? { marcadas } : {}),
    // Qué quedó sin leer y qué no se marcó por eso: es lo que explica que la
    // corrida siguiente vuelva a pagar los mismos objetivos.
    ...(truncado
      ? {
          truncadaPorCap: true,
          // Con el MISMO ordenamiento de la corrida y solo el cap suelto: si
          // acá se recalculara con otro criterio, el número diría cuántas
          // candidatas habría tenido **otra** búsqueda.
          laminasCandidatas: laminasCandidatas(todasLasLaminas, citadas, {
            ...orden,
            cap: Number.MAX_SAFE_INTEGER,
          }).laminas.length,
          sinMarcarPorTruncado: vacios.length,
        }
      : {}),
    ...(omitidos > 0 ? { omitidosPorMarca: omitidos } : {}),
    ...(invalidas.length > 0 ? { descartadasPorContrato: invalidas } : {}),
    ...(cerradasEnVuelo.length > 0 ? { cerradasEnVuelo } : {}),
    // Las que no se aplicaron porque el arquitecto ya había rechazado (o
    // validado a mano) el campo: quedan propuestas, y el registro explica por
    // qué una consulta con el dato encontrado no se cerró sola.
    ...(yaDecididas.length > 0 ? { noAplicadasPorDecision: yaDecididas } : {}),
    // La corrida se cayó en el medio. Queda escrito acá **antes** de volver a
    // tirar el error: si no, la única huella de una corrida que aplicó tres
    // consultas y murió en la cuarta sería el stack trace de quien la llamó.
    ...(fallo === null ? {} : { fallo: fallo instanceof Error ? fallo.message : String(fallo) }),
    // Lo que el cruce pidió releer: queda escrito aunque de esa lámina no salga
    // nada, que es la única manera de saber después si el cruce apuntó bien.
    ...(deps.relecturas !== undefined && deps.relecturas.length > 0
      ? { relecturasDelCruce: deps.relecturas.map((r) => `${r.laminaId}: ${r.queBuscar}`) }
      : {}),
  });

  // La deducción ya está escrita, pero el ítem lo emite el motor: sin este
  // recompute la abertura quedaba con su deducción validada, la consulta cerrada
  // y ninguna fila en la planilla hasta el próximo recompute que pasara por otro
  // motivo. Corre **una sola vez y solo si esta corrida cerró alguna consulta**:
  // la que no aplica nada tiene que seguir siendo gratis.
  //
  // La condición es `cerradas` y no `resultado.aplicados`, y por eso también
  // está afuera del `try`: una corrida que se cayó a mitad de camino dejó
  // consultas cerradas diciendo "resuelto, ancho 0,90 m" con una planilla que no
  // las refleja. El recompute es lo que las emite —o, si el error las dejó a
  // medio escribir, lo que **reabre** el faltante, porque el hallazgo quedó con
  // la marca de `cerradoPorElRecompute()`—. Sin esto, un fallo en el cuarto
  // pedido dejaba los tres primeros resueltos y sin ítem, para siempre.
  if (cerradas > 0) {
    try {
      await recomputarObra(obraId, { db });
    } catch (error) {
      // Un recompute que también falla no puede tapar la causa raíz.
      if (fallo === null) throw error;
    }
  }

  if (fallo !== null) throw fallo;
  return resultado;
}
