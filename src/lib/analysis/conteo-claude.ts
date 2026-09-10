/**
 * Conteo dirigido real: Claude releyendo una planta con una lista de tags.
 *
 * Espejado sobre `busqueda-claude.ts`: mismo cliente, mismo structured output
 * con cable laxo + saneo, misma auditoría de tokens (RNF-7, acción
 * `conteo_llm`).
 *
 * La diferencia con `extraerEntidades` no es técnica sino de prompt: allá se
 * pide «contame todo lo que ves» y las carpinterías compiten con los ambientes,
 * los tabiques y las instalaciones —y son las primeras que se pierden—. Acá se
 * pide **una sola cosa**, con la lista de tags en la mano: cuántas hay de cada
 * uno y dónde están.
 *
 * **Este archivo no tiene tests automáticos** (los tests no usan red, por
 * global-constraints). Por eso es chico y todo lo testeable —el contrato, el
 * saneo, el filtro por tags pedidos— vive en `conteo-tipos.ts`, que sí los tiene.
 */
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';

import { registrarAuditoria } from '@/lib/audit';
import type { LaminaInput, ObraContexto } from '@/types/domain';

import {
  sanearConteo,
  zRespuestaConteoCruda,
  type ConteoEncontrado,
  type ConteoProvider,
  type ObjetivoConteo,
} from './conteo-tipos';
import { armarContextoObra } from './prompt';

/** La acción con la que la llamada queda registrada en la auditoría (RNF-7). */
export const ACCION_CONTEO_LLM = 'conteo_llm';

function modelo(): string {
  return process.env.ANALYSIS_MODEL ?? 'claude-sonnet-5';
}

/**
 * P4 en forma de prompt, del lado del conteo. La tentación de este caso de uso
 * es completar de otra manera: se le dice al modelo que el sistema no sabe
 * cuántas hay, y «una por local» es la respuesta más plausible del mundo. Si el
 * plano no las dibuja, la respuesta es que esta planta no las dibuja.
 */
const SISTEMA = `Sos un asistente que cuenta carpinterías dibujadas en una planta de un proyecto de arquitectura argentino. Te doy una lista de tags (CA01, PP02, V2) y vos me decís cuántas de cada uno están dibujadas en ESTA planta y dónde.

Reglas que no se negocian:

1. CONTÁ LO DIBUJADO, NO LO PROBABLE. Se cuentan los símbolos de carpintería rotulados con ese tag en el dibujo. No completes con lo que suele haber, no supongas una ventana por local, no uses conocimiento general de construcción. Si esta planta no dibuja ninguna con ese tag, no la devuelvas.
2. DEVOLVÉ SOLO LOS TAGS QUE TE PIDO, escritos igual que en la lista. Todo lo demás se descarta, aunque sea correcto: esta lámina se está leyendo para contestar consultas concretas, no para inventariarla.
3. \`cantidad\` es un ENTERO mayor a cero: cuántas de ese tag ves en esta lámina. No hay medias carpinterías. Si ves una sola, es 1.
4. TODO conteo lleva \`bbox\`: [x, y, ancho, alto] normalizado 0–1 sobre la lámina, con origen arriba a la izquierda, encerrando la zona donde están. Si no podés ubicarlas, no las devuelvas.
5. \`donde\` es una frase corta en castellano rioplatense que diga dónde están ("sobre el frente, locales 01 y 03"). Es lo que el arquitecto lee para verificar el número sin abrir el plano.
6. \`confianza\` es tu confianza real (0–1), no un número de cortesía. Si el rótulo se lee con dificultad o dudás entre dos símbolos, bajala.
7. Si no encontrás ninguno de los tags pedidos, devolvé \`conteos: []\`. Es una respuesta correcta y esperada: una carpintería puede estar dibujada en otra planta.`;

/** Un pedido, escrito para que el modelo pueda copiar el `tag`. */
function bloqueDeObjetivo(objetivo: ObjetivoConteo): string {
  return [`- tag: ${objetivo.tag}`, `  qué es: ${objetivo.descripcion}`].join('\n');
}

function instruccion(
  lamina: LaminaInput,
  objetivos: readonly ObjetivoConteo[],
  ctx: ObraContexto,
): string {
  const partes = [
    armarContextoObra(ctx),
    `Lámina: documento "${lamina.documentoNombre}", página ${lamina.numeroPagina}.`,
    '',
    'Carpinterías a contar. Buscá EXCLUSIVAMENTE estos tags, en esta lámina:',
    objetivos.map(bloqueDeObjetivo).join('\n'),
    lamina.textoExtraido
      ? `\nTexto extraído del PDF (es literal, pero ojo: que un tag aparezca en el texto no quiere decir que haya una carpintería dibujada ahí — puede ser una referencia o una nota):\n---\n${lamina.textoExtraido}\n---`
      : null,
  ];
  return partes.filter((parte) => parte !== null).join('\n');
}

export function crearProviderConteoClaude(): ConteoProvider {
  const cliente = new Anthropic();

  return {
    nombre: 'conteo-claude',

    async contarEnLamina(
      lamina: LaminaInput,
      objetivos: readonly ObjetivoConteo[],
      ctx: ObraContexto,
    ): Promise<ConteoEncontrado[]> {
      // Sin pedidos no hay conteo: pagar una llamada para no contar nada sería
      // quemarle créditos al usuario.
      if (objetivos.length === 0) return [];

      const respuesta = await cliente.messages.parse({
        model: modelo(),
        max_tokens: 16000,
        thinking: { type: 'adaptive' },
        system: SISTEMA,
        messages: [
          {
            role: 'user',
            content: [
              {
                type: 'document',
                source: {
                  type: 'base64',
                  media_type: 'application/pdf',
                  data: Buffer.from(lamina.pdfBytes).toString('base64'),
                },
              },
              { type: 'text', text: instruccion(lamina, objetivos, ctx) },
            ],
          },
        ],
        output_config: { format: zodOutputFormat(zRespuestaConteoCruda) },
      });

      // El cable es laxo a propósito (ver `conteo-tipos.ts`): acá se aplica el
      // contrato y se descarta lo que no se pidió, lo que no es un entero
      // positivo y lo que no se puede ubicar en la lámina.
      //
      // Pero una salida que **no parsea** no es "en esta planta no hay
      // ninguna": devolver `[]` haría que una truncada por `max_tokens` fuera
      // idéntica a una planta sin carpinterías, y encima marcaría los objetivos
      // como "ya preguntados" para no re-pagarlos. Misma disciplina que
      // `busqueda-claude.ts`: se audita con el `stop_reason` y se levanta.
      const cruda = respuesta.parsed_output;
      const saneo =
        cruda === null ? { conteos: [], descartados: 0 } : sanearConteo(cruda.conteos, objetivos);

      // RNF-7: el costo por obra se mide desde acá. El conteo dirigido es una
      // llamada por planta con tags pendientes, así que su renglón en
      // `auditoria` es lo que permite contestar "¿cuánto me costó esta obra y
      // en qué?".
      await registrarAuditoria({
        obraId: ctx.obraId,
        actorTipo: 'agente',
        actorNombre: 'conteo-claude',
        accion: ACCION_CONTEO_LLM,
        targetRef: `laminas:${lamina.laminaId}`,
        diff: {
          modelo: respuesta.model,
          documentoNombre: lamina.documentoNombre,
          numeroPagina: lamina.numeroPagina,
          tokensEntrada: respuesta.usage.input_tokens,
          tokensSalida: respuesta.usage.output_tokens,
          tokensCacheLectura: respuesta.usage.cache_read_input_tokens ?? 0,
          tokensCacheEscritura: respuesta.usage.cache_creation_input_tokens ?? 0,
          tags: objetivos.map((objetivo) => objetivo.tag),
          contados: saneo.conteos.length,
          descartados: saneo.descartados,
          // Las dos que separan "no contó ninguna" de "la llamada se rompió".
          stopReason: respuesta.stop_reason,
          salidaInvalida: cruda === null,
        },
      });

      if (cruda === null) {
        throw new Error(
          `Claude no devolvió un conteo que valide contra el contrato (lámina ${lamina.laminaId}, stop_reason: ${respuesta.stop_reason}).`,
        );
      }

      return saneo.conteos;
    },
  };
}
