/**
 * Conteo dirigido: volver a las plantas a contar las carpinterías que quedaron
 * en una unidad supuesta (§3.4 del diseño).
 *
 * El reclamo que lo originó, textual, seis veces en la misma bandeja:
 *
 * > «CA01 solo aparece en la planilla de carpinterías: computé una sola. Una
 * > planilla dice cómo es la carpintería, no cuántas hay. Confirmá la cantidad
 * > o indicá en qué planta está dibujada.»
 *
 * El arquitecto tipeó 1, 2, 1… a mano. La causa: de las doce plantas del
 * expediente el modelo no devolvió **ninguna** entidad `abertura`, así que no
 * había instancias que contar y todas las carpinterías caían en la regla 4 del
 * rubro (una unidad, `supuesto`). El arreglo de fondo es de prompt —la regla 11
 * de `claude.ts` pide cada carpintería dibujada con su tag—; esto es el
 * cinturón del tirador: para el tag que **igual** volvió sin contar, se relee
 * cada planta con **una** pregunta concreta, «¿cuántas CA01 ves y dónde?».
 *
 * ## Las cinco decisiones que definen el comportamiento
 *
 *  1. **Lo contado entra al cómputo, marcado y reversible.** No es una propuesta
 *     que espera un click: con confianza ≥ `UMBRAL_DEDUCCION` se escribe el
 *     **dato de obra** `cantidad_abertura.<TAG>` con `origen: 'deducido'` y las
 *     plantas como fuentes, y el rubro lo usa por la cadena de respaldo. El ítem
 *     sale `deducido` con la planta citada (P1) y se puede deshacer desde la
 *     solapa «Para revisar», como cualquier dato que escribió el sistema
 *     (`src/lib/datos-obra/persistencia.ts`). Por debajo del umbral no se
 *     escribe: se **propone** en la consulta, con `origen: 'conteo_dirigido'`.
 *  2. **Cuántas hay es un hecho de la obra, no un atributo de una fila.** «Hay
 *     dos CA01» no lo dice la fila de la planilla ni ninguna instancia suelta:
 *     lo dice el expediente mirado entero, sumando lo que aporta cada planta.
 *     Por eso vive en `datos_obra` y no en `entidades.atributos_json` — que
 *     además el reanálisis de la planilla reescribe (§5.4).
 *  3. **Todas las plantas, con cap duro.** A diferencia de la búsqueda dirigida,
 *     acá no se puede cortar en la primera que contesta: la misma carpintería
 *     puede estar dibujada en la planta baja **y** en el primer piso, y quedarse
 *     con la primera sería computar de menos. Se leen todas las plantas
 *     analizadas hasta `MAX_LAMINAS_POR_CONTEO`.
 *  4. **Lo que ya se preguntó y no apareció no se vuelve a pagar.** Misma marca
 *     y misma huella que la búsqueda (`hallazgos.busqueda_json` +
 *     `huellaDocumentacion`): caduca sola cuando entra documentación nueva, y
 *     **una corrida truncada por el cap no marca nada** — decir «no está
 *     dibujada en ninguna planta» habiendo dejado plantas sin abrir es afirmar
 *     algo sobre lo que nadie miró.
 *  5. **Lo que el arquitecto cerró no se toca.** Una consulta `respondido` o
 *     `descartado` no entra a la lista, y la que se cierra **mientras** la
 *     corrida está en vuelo se saltea al momento de escribir.
 *
 * Sin respuesta —el mock sin fixture, una obra sin plantas analizadas— no se
 * toca nada y el comportamiento de hoy queda intacto: una unidad, `supuesto`,
 * con su aviso.
 */
import { and, eq } from 'drizzle-orm';

import { getDb, type Db } from '@/db/client';
import {
  datosObra,
  documentos,
  entidades,
  hallazgos,
  laminas,
  obras,
  type DatoObra,
  type Hallazgo,
} from '@/db/schema';
import {
  getConteoProvider,
  type ConteoEncontrado,
  type ConteoProvider,
  type ObjetivoConteo,
} from '@/lib/analysis/conteo-tipos';
import { registrarAuditoria } from '@/lib/audit';
import type { EntidadPersistida } from '@/lib/computo/engine';
import { normalizarTag } from '@/lib/computo/tags';
import { formatearNumero } from '@/lib/computo/unidades';
import { UMBRAL_DEDUCCION } from '@/lib/deduccion/motor';
import { leerMedida, leerTexto } from '@/lib/hallazgos/taxonomia';
import { huellaDocumentacion, marcaVigente } from '@/lib/pipeline/busqueda';
import { igualJson } from '@/lib/pipeline/json';
import {
  ACTOR_PIPELINE,
  comoEntidadPersistida,
  ObraInexistenteError,
} from '@/lib/pipeline/recomputar';
import { claveCantidadDeObra, PREFIJO_CANTIDAD_PLANILLA } from '@/lib/rubros/aberturas';
import { getStorage, type StorageAdapter } from '@/lib/storage/index';
import {
  zValorPropuesto,
  type Fuente,
  type LaminaInput,
  type MarcaBusqueda,
  type ObraContexto,
  type ValorPropuesto,
} from '@/types/domain';

/**
 * Cuántas plantas puede releer una corrida.
 *
 * Ocho, el mismo número que `MAX_LAMINAS_POR_BUSQUEDA`, y por el mismo motivo:
 * el usuario paga estos créditos. La obra del reclamo tiene doce plantas, así
 * que el cap **muerde** ahí — y es a propósito: cuando muerde, la corrida no
 * marca nada y la siguiente vuelve a intentar (decisión 4). Preferimos volver a
 * pagar antes que afirmar «no está dibujada» sobre plantas que nadie abrió.
 */
export const MAX_LAMINAS_POR_CONTEO = 8;

/** El campo que la marca de «pregunté y no aparece» dice haber buscado. */
export const CAMPO_CANTIDAD = 'cantidad';

/** Acción de auditoría de la corrida completa. */
export const ACCION_CONTEO = 'conteo_dirigido';

/** Acción de auditoría de cada cantidad que entró al cómputo. */
export const ACCION_CANTIDAD_ESCRITA = 'dato_obra_escrito';

/** Acción de auditoría de cada cantidad que se corrigió. */
export const ACCION_CANTIDAD_ACTUALIZADA = 'dato_obra_actualizado';

/** Acción de auditoría de cada cantidad que se propuso sin aplicar. */
export const ACCION_PROPUESTA = 'hallazgo_valor_propuesto';

/** Acción de auditoría de cada marca de «lo pregunté y no está dibujada». */
export const ACCION_SIN_RESULTADO = 'hallazgo_sin_resultado';

/** El origen con el que entra una cantidad contada en las plantas. */
const ORIGEN_CONTEO = 'deducido' as const;

// ---------------------------------------------------------------------------
// Contratos
// ---------------------------------------------------------------------------

export interface DepsConteo {
  db?: Db;
  storage?: StorageAdapter;
  /** El provider del conteo. Default: `getConteoProvider()`. */
  provider?: ConteoProvider;
}

/** El resultado de una corrida. */
export interface ResultadoConteo {
  /**
   * Tags que efectivamente se salieron a contar. **No** cuenta los que ya
   * tenían marca de «pregunté y no aparece» sobre esta misma documentación:
   * esos no se contaron (decisión 4).
   */
  objetivos: number;
  /** Plantas que se releyeron: una llamada al provider cada una. */
  laminasConsultadas: number;
  /** Tags cuya cantidad entró al cómputo como dato de obra. */
  aplicados: number;
  /** Tags cuya cantidad quedó propuesta en la consulta (confianza baja). */
  propuestos: number;
  /** Tags que no aparecieron dibujados en ninguna de las plantas que se leyeron. */
  sinResultado: number;
}

/** Una planta candidata, con todo lo que hace falta para releerla. */
interface PlantaCandidata {
  id: string;
  numeroPagina: number;
  archivoRef: string;
  textoExtraido: string | null;
  documentoNombre: string;
}

/** Un pedido: la consulta abierta y qué se le va a preguntar al modelo. */
interface Pedido {
  hallazgo: Hallazgo;
  objetivo: ObjetivoConteo;
}

/** Un conteo, con la planta en la que se contó. */
interface Contado extends ConteoEncontrado {
  laminaId: string;
}

// ---------------------------------------------------------------------------
// Qué se sale a contar
// ---------------------------------------------------------------------------

/**
 * Cómo se le nombra la carpintería al modelo: «ventana CA01 (1,20 × 1,50 m)».
 *
 * Las medidas salen de la fila de la planilla, que es la lámina que las tiene
 * escritas, y no son decoración: en una planta cargada, saber que CA01 es una
 * ventana de 1,20 de ancho ayuda a distinguirla del paño fijo de al lado.
 */
export function descripcionDeTag(
  tag: string,
  entidad: EntidadPersistida | undefined,
): string {
  if (entidad === undefined) return `carpintería ${tag}`;
  const tipologia = leerTexto(entidad, 'tipologia') ?? 'carpintería';
  const ancho = leerMedida(entidad, 'anchoM');
  const alto = leerMedida(entidad, 'altoM');
  if (ancho === null || alto === null) return `${tipologia} ${tag}`;
  return `${tipologia} ${tag} (${formatearNumero(ancho, 2)} × ${formatearNumero(alto, 2)} m)`;
}

/**
 * Las consultas de cantidad supuesta, traducidas a pedidos.
 *
 * El tag sale de la **clave** del hallazgo (`aberturas.cantidad_planilla.CA01`),
 * que el rubro arma con el tag tal como está escrito en la lámina: es la única
 * fuente de verdad de qué carpinterías quedaron sin contar, y es la que la
 * bandeja le está mostrando al arquitecto en este mismo momento.
 *
 * El orden es el de la clave, que es estable dentro de una obra: la lista que se
 * le manda al modelo no cambia entre corridas idénticas.
 */
export function armarPedidos(
  filas: readonly Hallazgo[],
  porTag: ReadonlyMap<string, EntidadPersistida>,
): Pedido[] {
  const pedidos: Pedido[] = [];
  const vistos = new Set<string>();

  for (const fila of filas) {
    if (!fila.clave.startsWith(PREFIJO_CANTIDAD_PLANILLA)) continue;
    const tag = fila.clave.slice(PREFIJO_CANTIDAD_PLANILLA.length).trim();
    if (tag === '') continue;

    // Dos consultas con el mismo tag normalizado serían dos pedidos idénticos y
    // un dato de obra escrito dos veces: la clave del dato es la normalizada.
    const normalizado = normalizarTag(tag);
    if (vistos.has(normalizado)) continue;
    vistos.add(normalizado);

    pedidos.push({
      hallazgo: fila,
      objetivo: {
        clave: fila.clave,
        tag,
        descripcion: descripcionDeTag(tag, porTag.get(normalizado)),
      },
    });
  }

  return pedidos;
}

/**
 * Lo que aportó cada planta, sumado por tag.
 *
 * **Se suma, no se elige la mejor**: la misma carpintería puede estar dibujada
 * en la planta baja y en el primer piso, y quedarse con una sola planta sería
 * computar de menos. Dos filas de la misma planta también se suman — el modelo
 * puede contestar por zonas («2 sobre el frente, 1 al contrafrente»).
 *
 * La confianza es **la peor** de las lecturas que se sumaron: el total vale por
 * su eslabón más flojo, igual que la confianza de un ítem compuesto.
 */
export function sumarPorTag(
  contados: readonly Contado[],
): Map<string, { cantidad: number; confianza: number; fuentes: Fuente[] }> {
  const total = new Map<string, { cantidad: number; confianza: number; fuentes: Fuente[] }>();

  for (const contado of contados) {
    const previo = total.get(contado.clave);
    const fuente: Fuente = {
      laminaId: contado.laminaId,
      bbox: contado.bbox,
      detalle:
        contado.donde === ''
          ? `${contado.cantidad} contadas en esta lámina`
          : `${contado.cantidad} contadas: ${contado.donde}`,
    };
    if (previo === undefined) {
      total.set(contado.clave, {
        cantidad: contado.cantidad,
        confianza: contado.confianza,
        fuentes: [fuente],
      });
      continue;
    }
    previo.cantidad += contado.cantidad;
    previo.confianza = Math.min(previo.confianza, contado.confianza);
    previo.fuentes.push(fuente);
  }

  return total;
}

// ---------------------------------------------------------------------------
// Escritura
// ---------------------------------------------------------------------------

/** `true` si la fila del dato ya dice exactamente esto: ni `UPDATE` ni auditoría. */
function sinCambios(
  previo: DatoObra,
  valores: { valorJson: DatoObra['valorJson']; fuentesJson: Fuente[]; confianza: number },
): boolean {
  return (
    igualJson(previo.valorJson, valores.valorJson) &&
    igualJson(previo.fuentesJson, valores.fuentesJson) &&
    previo.confianza === valores.confianza &&
    previo.origen === ORIGEN_CONTEO &&
    previo.metodo === null
  );
}

/**
 * Escribe la propuesta **solo si el hallazgo sigue abierto**, en el mismo
 * `UPDATE`. Mismo `UPDATE` condicional que `escribirPropuesta` de la búsqueda y
 * por el mismo motivo: entre pedir el conteo y guardarlo pasan segundos de red
 * en los que el arquitecto puede haber cerrado la consulta.
 */
async function escribirPropuesta(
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

/** Deja la marca de «pregunté y no aparece», solo si el hallazgo sigue abierto. */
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
 * Cuenta en las plantas las carpinterías que quedaron con cantidad supuesta.
 *
 * No pide rol: la corre el pipeline al terminar de procesar un documento, sin
 * usuario.
 *
 * Sin nada que contar sale sin tocar el storage, sin llamar al provider y sin
 * escribir una línea de auditoría: es la corrida que ocurre casi siempre y
 * tiene que ser gratis.
 */
export async function contarEnPlantas(
  obraId: string,
  deps: DepsConteo = {},
): Promise<ResultadoConteo> {
  const db = deps.db ?? (await getDb());

  const [obra] = await db.select().from(obras).where(eq(obras.id, obraId));
  if (!obra) throw new ObraInexistenteError(obraId);

  const resultado: ResultadoConteo = {
    objetivos: 0,
    laminasConsultadas: 0,
    aplicados: 0,
    propuestos: 0,
    sinResultado: 0,
  };

  const abiertos = await db
    .select()
    .from(hallazgos)
    .where(and(eq(hallazgos.obraId, obraId), eq(hallazgos.estado, 'abierto')))
    .orderBy(hallazgos.clave);
  if (abiertos.length === 0) return resultado;

  // Las aberturas de la obra, indexadas por tag normalizado: de ahí sale cómo se
  // le describe cada carpintería al modelo (tipología y medidas de la planilla).
  const filasEntidades = await db
    .select()
    .from(entidades)
    .where(and(eq(entidades.obraId, obraId), eq(entidades.tipo, 'abertura')));
  const porTag = new Map<string, EntidadPersistida>();
  for (const fila of filasEntidades) {
    const entidad = comoEntidadPersistida(fila);
    const tag = leerTexto(entidad, 'tag') ?? entidad.nombre;
    const clave = normalizarTag(tag);
    if (!porTag.has(clave)) porTag.set(clave, entidad);
  }

  const candidatos = armarPedidos(abiertos, porTag);
  if (candidatos.length === 0) return resultado;

  // La huella se calcula sobre **toda** la documentación de la obra, no sobre
  // las plantas: una planilla nueva puede cambiar qué tags quedan sin contar.
  const todasLasLaminas = await db
    .select({
      id: laminas.id,
      tipo: laminas.tipo,
      estadoAnalisis: laminas.estadoAnalisis,
      textoExtraido: laminas.textoExtraido,
    })
    .from(laminas)
    .where(eq(laminas.obraId, obraId))
    .orderBy(laminas.numeroPagina);

  // El provider se resuelve antes del filtro: la marca vale por provider, no
  // solo por documentación (ver `marcaVigente`).
  const storage = deps.storage ?? getStorage();
  const provider = deps.provider ?? getConteoProvider();

  const huella = huellaDocumentacion(todasLasLaminas);
  const pedidos = candidatos.filter(
    (pedido) =>
      !marcaVigente(pedido.hallazgo.busquedaJson, huella, [CAMPO_CANTIDAD], provider.nombre),
  );
  const omitidos = candidatos.length - pedidos.length;
  if (pedidos.length === 0) return resultado;

  const plantas: PlantaCandidata[] = await db
    .select({
      id: laminas.id,
      numeroPagina: laminas.numeroPagina,
      archivoRef: laminas.archivoRef,
      textoExtraido: laminas.textoExtraido,
      documentoNombre: documentos.nombreArchivo,
    })
    .from(laminas)
    .innerJoin(documentos, eq(documentos.id, laminas.documentoId))
    .where(
      and(
        eq(laminas.obraId, obraId),
        eq(laminas.tipo, 'planta'),
        eq(laminas.estadoAnalisis, 'analizada'),
      ),
    )
    .orderBy(laminas.numeroPagina);
  if (plantas.length === 0) return resultado;

  const truncado = plantas.length > MAX_LAMINAS_POR_CONTEO;
  const candidatas = plantas.slice(0, MAX_LAMINAS_POR_CONTEO);
  resultado.objetivos = pedidos.length;

  const ctx: ObraContexto = { obraId, tipoObra: obra.tipo };
  const objetivos = pedidos.map((pedido) => pedido.objetivo);
  const contados: Contado[] = [];

  for (const planta of candidatas) {
    const entrada: LaminaInput = {
      laminaId: planta.id,
      pdfBytes: await storage.leer(planta.archivoRef),
      documentoNombre: planta.documentoNombre,
      numeroPagina: planta.numeroPagina,
      // El texto ya está guardado en la lámina: no hace falta reabrir el PDF.
      ...(planta.textoExtraido !== null ? { textoExtraido: planta.textoExtraido } : {}),
    };

    // Un fallo del provider corta la corrida entera y sube: el conteo es
    // aditivo y `procesarDocumento` lo llama envuelto de forma tolerante.
    // Tragarse el error acá lo escondería de los dos lados.
    const encontrados = await provider.contarEnLamina(entrada, objetivos, ctx);
    resultado.laminasConsultadas += 1;
    for (const encontrado of encontrados) contados.push({ ...encontrado, laminaId: planta.id });
  }

  const totales = sumarPorTag(contados);

  const aplicadas: string[] = [];
  const propuestas: string[] = [];
  /** Consultas que el arquitecto cerró mientras la corrida estaba en vuelo. */
  const cerradasEnVuelo: string[] = [];
  /** Propuestas que no cumplieron el contrato de la columna. */
  const invalidas: string[] = [];
  /** Datos que ya había cargado una persona: el pipeline no los pisa. */
  const respetados: string[] = [];
  /** Tags que se preguntaron y no aparecen: se marcan para no re-pagarlos. */
  const vacios: Pedido[] = [];

  const previos = await db.select().from(datosObra).where(eq(datosObra.obraId, obraId));
  const datoPorClave = new Map(previos.map((fila) => [fila.clave, fila]));

  for (const pedido of pedidos) {
    const total = totales.get(pedido.objetivo.clave);
    if (total === undefined) {
      resultado.sinResultado += 1;
      vacios.push(pedido);
      continue;
    }

    // Se relee la fila: entre pedir el conteo y guardarlo pasaron segundos de
    // red y el arquitecto pudo haber respondido o descartado la consulta. Lo
    // que él cerró no se toca (regla 3 de la bandeja).
    const [actual] = await db.select().from(hallazgos).where(eq(hallazgos.id, pedido.hallazgo.id));
    if (!actual || actual.estado !== 'abierto') {
      cerradasEnVuelo.push(pedido.objetivo.clave);
      continue;
    }

    // Por debajo del umbral no entra al cómputo: se propone, y el arquitecto
    // decide. Es la misma línea de 0,50 que gobierna al cruce y al motor de
    // deducción (§3.1).
    if (total.confianza < UMBRAL_DEDUCCION) {
      // La fuente de la propuesta es UNA sola (`ValorPropuesto.fuente`): la de la
      // primera planta donde se contaron, que es la que el arquitecto abre en el
      // visor para verificar el número.
      const [primera] = total.fuentes;
      const propuesta: ValorPropuesto = {
        valores: { [CAMPO_CANTIDAD]: total.cantidad },
        ...(primera === undefined ? {} : { fuente: primera }),
        confianza: total.confianza,
        origen: 'conteo_dirigido',
      };
      // El contrato de la columna se aplica acá: el pipeline no confía en que
      // el provider ya haya saneado (mismo criterio que `propuestaValida`).
      const validada = zValorPropuesto.safeParse(propuesta);
      if (!validada.success) {
        invalidas.push(pedido.objetivo.clave);
        continue;
      }
      if (igualJson(actual.valorPropuestoJson, validada.data)) {
        resultado.propuestos += 1;
        continue;
      }
      if (!(await escribirPropuesta(db, pedido.hallazgo.id, validada.data))) {
        cerradasEnVuelo.push(pedido.objetivo.clave);
        continue;
      }
      resultado.propuestos += 1;
      propuestas.push(pedido.objetivo.clave);
      await auditar(obraId, ACCION_PROPUESTA, `hallazgos:${pedido.objetivo.clave}`, {
        origen: 'conteo_dirigido',
        valores: validada.data.valores,
        confianza: total.confianza,
        laminaId: validada.data.fuente?.laminaId ?? null,
      });
      continue;
    }

    const claveDato = claveCantidadDeObra(pedido.objetivo.tag);
    const previo = datoPorClave.get(claveDato);
    // La línea que el pipeline no cruza: lo que cargó o corrigió una persona.
    if (previo?.definidoPor != null) {
      respetados.push(claveDato);
      continue;
    }

    const valores = {
      obraId,
      clave: claveDato,
      valorJson: { valor: total.cantidad, unidad: 'u' as const },
      origen: ORIGEN_CONTEO,
      fuentesJson: total.fuentes,
      confianza: total.confianza,
      metodo: null,
    };

    if (previo === undefined) {
      await db.insert(datosObra).values(valores);
      resultado.aplicados += 1;
      aplicadas.push(claveDato);
      await auditar(obraId, ACCION_CANTIDAD_ESCRITA, `datos_obra:${claveDato}`, {
        valor: total.cantidad,
        origen: ORIGEN_CONTEO,
        confianza: total.confianza,
        fuentes: total.fuentes.map((fuente) => fuente.laminaId),
        motivo: `${pedido.objetivo.tag} no está dibujada en ninguna planta como entidad: se contó releyendo las plantas.`,
      });
      continue;
    }

    // Idempotencia: la fila ya dice esto, no se escribe ni se audita.
    if (sinCambios(previo, valores)) {
      resultado.aplicados += 1;
      continue;
    }

    await db
      .update(datosObra)
      .set({ ...valores, updatedAt: new Date() })
      .where(eq(datosObra.id, previo.id));
    resultado.aplicados += 1;
    aplicadas.push(claveDato);
    await auditar(obraId, ACCION_CANTIDAD_ACTUALIZADA, `datos_obra:${claveDato}`, {
      valor: { antes: previo.valorJson.valor, despues: total.cantidad },
      confianza: { antes: previo.confianza, despues: total.confianza },
    });
  }

  // La marca va después de intentar todas las escrituras: si el provider se cayó
  // a mitad de la corrida, nada de esto llegó a pasar y la próxima vuelve a
  // contar, que es lo correcto — no se preguntó, se rompió. Y por el mismo
  // motivo **una corrida truncada por el cap no marca nada**: la marca afirma
  // «no está dibujada en ninguna planta de la obra», y con plantas sin abrir eso
  // sería una afirmación sobre lo que nadie miró.
  const marcadas: string[] = [];
  const at = new Date().toISOString();
  for (const pedido of truncado ? [] : vacios) {
    const marca: MarcaBusqueda = {
      campos: [CAMPO_CANTIDAD],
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
        `${pedido.objetivo.tag} no aparece dibujada en ninguna planta de la obra: no se vuelve a ` +
        'contar hasta que entre documentación nueva.',
    });
  }

  await auditar(obraId, ACCION_CONTEO, `obras:${obraId}`, {
    objetivos: resultado.objetivos,
    laminasConsultadas: resultado.laminasConsultadas,
    aplicados: resultado.aplicados,
    propuestos: resultado.propuestos,
    sinResultado: resultado.sinResultado,
    tags: objetivos.map((objetivo) => objetivo.tag),
    ...(aplicadas.length > 0 ? { datosEscritos: aplicadas } : {}),
    ...(propuestas.length > 0 ? { propuestas } : {}),
    ...(marcadas.length > 0 ? { marcadas } : {}),
    ...(truncado
      ? { truncadaPorCap: true, plantas: plantas.length, sinMarcarPorTruncado: vacios.length }
      : {}),
    ...(omitidos > 0 ? { omitidosPorMarca: omitidos } : {}),
    ...(invalidas.length > 0 ? { descartadasPorContrato: invalidas } : {}),
    ...(respetados.length > 0 ? { definidosPorUnaPersona: respetados } : {}),
    ...(cerradasEnVuelo.length > 0 ? { cerradasEnVuelo } : {}),
  });

  return resultado;
}
