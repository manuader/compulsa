/**
 * Verificaciones cruzadas del cómputo (PRD §12).
 *
 * No son reglas de un rubro sino chequeos de coherencia de la documentación:
 * dos datos que deberían cerrar entre sí y no cierran. Devuelven hallazgos de
 * tipo `inconsistencia` —nunca excepciones, nunca un ítem menos— para que el
 * arquitecto decida cuál de los dos datos vale.
 *
 * Primer chequeo: los m² de piso y los de cielorraso del mismo ambiente tienen
 * que parecerse (±10%). Si difieren más, alguien midió mal o hay un dato viejo.
 *
 * Segundo chequeo: el mismo elemento contado dos veces, o sea la unificación
 * que no ocurrió (ver `posiblesDuplicados`).
 */
import type { EntidadPersistida } from '@/lib/computo/engine';
import { fuentesDeEntidades, unirFuentes } from '@/lib/computo/presentacion';
import { normalizarTag } from '@/lib/computo/tags';
import { formatearNumero, redondear2 } from '@/lib/computo/unidades';
import { hallazgoInconsistencia, leerMedida, leerTexto } from '@/lib/hallazgos/taxonomia';
import type { HallazgoDetectado, TipoEntidad } from '@/types/domain';

/** Diferencia máxima aceptable entre piso y cielorraso del mismo ambiente. */
export const TOLERANCIA_PISO_CIELO = 0.1;

/** Margen para que el 10% exacto no dispare por ruido binario. */
const EPSILON = 1e-9;

interface Acumulado {
  m2: number;
  entidades: EntidadPersistida[];
}

function acumular(mapa: Map<string, Acumulado>, ambiente: string, m2: number, entidad: EntidadPersistida): void {
  const previo = mapa.get(ambiente);
  if (previo) {
    previo.m2 += m2;
    previo.entidades.push(entidad);
  } else {
    mapa.set(ambiente, { m2, entidades: [entidad] });
  }
}

/**
 * Compara, ambiente por ambiente, los m² de piso contra los de cielorraso.
 * Los ambientes que no tienen las dos terminaciones no se comparan: no hay
 * inconsistencia posible, a lo sumo un dato faltante que ya reporta su rubro.
 */
function pisoContraCielorraso(entidades: readonly EntidadPersistida[]): HallazgoDetectado[] {
  const pisos = new Map<string, Acumulado>();
  const cielorrasos = new Map<string, Acumulado>();

  for (const entidad of entidades) {
    if (entidad.tipo !== 'terminacion') continue;
    const ambiente = leerTexto(entidad, 'ambiente');
    const superficie = leerMedida(entidad, 'superficieM2');
    if (ambiente === null || superficie === null) continue;

    const ubicacion = leerTexto(entidad, 'ubicacion');
    if (ubicacion === 'piso') acumular(pisos, ambiente, superficie, entidad);
    else if (ubicacion === 'cielorraso') acumular(cielorrasos, ambiente, superficie, entidad);
  }

  const hallazgos: HallazgoDetectado[] = [];

  for (const [ambiente, piso] of pisos) {
    const cielo = cielorrasos.get(ambiente);
    if (!cielo || piso.m2 <= 0) continue;

    const desvio = Math.abs(piso.m2 - cielo.m2) / piso.m2;
    if (desvio <= TOLERANCIA_PISO_CIELO + EPSILON) continue;

    hallazgos.push(
      hallazgoInconsistencia({
        rubro: null, // es coherencia de la documentación, no de un rubro
        clave: `sanity.piso_cielo.${ambiente}`,
        checklistItem: 'sanity.piso_cielo',
        descripcion:
          `En ${ambiente} el piso mide ${formatearNumero(redondear2(piso.m2))} m² y el cielorraso ` +
          `${formatearNumero(redondear2(cielo.m2))} m²: ${formatearNumero(redondear2(desvio * 100))}% de diferencia, ` +
          `más del ${formatearNumero(TOLERANCIA_PISO_CIELO * 100)}% que tolera el motor. Revisá cuál de los dos datos vale.`,
        fuentes: unirFuentes(fuentesDeEntidades(piso.entidades), fuentesDeEntidades(cielo.entidades)),
      }),
    );
  }

  return hallazgos;
}

// ---------------------------------------------------------------------------
// El mismo elemento contado dos veces: la unificación que no ocurrió
// ---------------------------------------------------------------------------

/**
 * Los tipos que el cómputo cuenta **una vez por entidad**, que son los únicos
 * donde dos filas de la misma cosa se convierten en el doble de cantidad.
 *
 * Quiénes quedan afuera, y por qué:
 *
 *  - **`abertura`**: el rubro ya agrupa por tag **entre láminas**
 *    (`rubros/aberturas.ts`): la V2 dibujada en la planta y la V2 listada en la
 *    planilla son UNA ventana y se computa una sola vez. Avisar acá sería ruido
 *    puro sobre algo que funciona — y con el prompt devolviendo las carpinterías
 *    dibujadas en planta, sería ruido en casi toda obra.
 *  - **`cota`** y **`otro`**: ninguna plantilla los mira, así que no hay
 *    cantidad que duplicar.
 */
const TIPOS_QUE_SE_DUPLICAN: ReadonlySet<TipoEntidad> = new Set<TipoEntidad>([
  'ambiente',
  'muro',
  'tabique',
  'terminacion',
  'artefacto',
  'tramo',
  'accesorio',
  'boca',
]);

/**
 * `true` si la entidad le pone **algo** al cómputo y no es un nombre suelto.
 *
 * Un chequeo puro no ve los ítems —recibe entidades, no cómputo—, así que este
 * es el proxy más honesto que hay a mano de "las dos computaron": una entidad
 * sin un solo atributo con dato no produce cantidad, produce una consulta, y dos
 * consultas no son un doble cómputo.
 */
function aportaAlComputo(entidad: EntidadPersistida): boolean {
  return Object.values(entidad.atributos).some((valor) => {
    if (typeof valor === 'number') return Number.isFinite(valor);
    if (typeof valor === 'string') return valor.trim() !== '';
    return typeof valor === 'boolean';
  });
}

/** Orden estable: por lámina y, a igual lámina, por id. */
function porLamina(a: EntidadPersistida, b: EntidadPersistida): number {
  if (a.laminaId !== b.laminaId) return a.laminaId < b.laminaId ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Avisa cuando el mismo elemento aparece en dos láminas y el cómputo lo cuenta
 * dos veces.
 *
 * ## Por qué existe
 *
 * Mientras el gate del §11.b estuvo en 0,70, esto lo tapaba el umbral sin que
 * nadie lo hubiera diseñado así: cuando el cruce no reconocía que la planta y el
 * corte hablaban del mismo tabique, la deducción de continuidad quedaba en
 * 0,85 × 0,8 = **0,68** y no llegaba a aplicarse. El segundo tabique se quedaba
 * sin largo, no computaba, y el arquitecto recibía una consulta. Molesto, pero
 * lo salvaba del doble cómputo.
 *
 * Con el umbral en 0,50 esa deducción entra, los dos tabiques computan enteros y
 * el expediente sale con **52 m² donde van 26**, en silencio y sin consulta. El
 * arreglo de fondo sigue siendo la unificación por `elemento_id` (§5.3,
 * `computo/unificar.ts`); esto es la red para cuando el cruce no la logra.
 *
 * ## Cuándo dispara
 *
 * Dos o más entidades del **mismo tipo y mismo nombre**, en **láminas
 * distintas**, que **no** comparten `elemento_id` y que las dos le ponen datos
 * al cómputo. Un hallazgo por grupo, `bloqueante: false`: es un aviso para
 * mirar, no un dato que falte, y frenar una aprobación por esto sería peor que
 * el problema.
 *
 * ## Cuándo se calla, y por qué importa tanto como cuándo dispara
 *
 *  - **Comparten `elemento_id`** ⇒ la unificación hizo su trabajo. (En una obra
 *    real esas filas llegan ya fusionadas en una sola entidad; el chequeo lo
 *    mira igual porque el motor también se llama con entidades sin unificar.)
 *  - **El nombre se repite dentro de una misma lámina** ⇒ no es un identificador
 *    sino una categoría. "T1" nombra un tabique; "Boca de luz" nombra veintisiete
 *    bocas, y quince en la planta de PB más doce en la de PA no son un
 *    duplicado. Que el nombre se repita en una lámina es exactamente lo que lo
 *    delata, y por eso dos entidades del mismo nombre en la misma lámina no solo
 *    no disparan: descartan al grupo entero.
 *  - **Nombres escritos distinto** son el mismo nombre (`normalizarTag`): el
 *    corte rotula "t 1" lo que la planta rotula "T1".
 *
 * El texto **no nombra las láminas por su id**: un uuid adentro de una consulta
 * de la bandeja es la trampa que `pipeline/cruce.ts` documenta. Las láminas van
 * citadas en `fuentes` (P1) y la bandeja las nombra por su rótulo, que es como
 * el arquitecto las conoce.
 */
function posiblesDuplicados(entidades: readonly EntidadPersistida[]): HallazgoDetectado[] {
  const grupos = new Map<string, EntidadPersistida[]>();

  for (const entidad of entidades) {
    if (!TIPOS_QUE_SE_DUPLICAN.has(entidad.tipo)) continue;
    if (!aportaAlComputo(entidad)) continue;
    const nombre = normalizarTag(entidad.nombre ?? '');
    if (nombre === '') continue;

    const clave = `${entidad.tipo}.${nombre}`;
    const grupo = grupos.get(clave);
    if (grupo) grupo.push(entidad);
    else grupos.set(clave, [entidad]);
  }

  const hallazgos: HallazgoDetectado[] = [];

  for (const [clave, grupo] of grupos) {
    if (grupo.length < 2) continue;

    // El nombre tiene que comportarse como identificador: a lo sumo uno por
    // lámina. Si se repite adentro de una, es una categoría y no decimos nada.
    const laminas = new Set(grupo.map((entidad) => entidad.laminaId));
    if (laminas.size !== grupo.length) continue;

    // Cuántas cosas distintas hay realmente: las que el cruce ya juntó cuentan
    // como una sola. El prefijo evita que un `elemento_id` se confunda con el id
    // de una entidad sin unificar.
    const cosas = new Set(grupo.map((entidad) => entidad.elementoId ?? `entidad:${entidad.id}`));
    if (cosas.size < 2) continue;

    const ordenadas = [...grupo].sort(porLamina);
    const cuantas = ordenadas.length;
    const nombreVisible = ordenadas[0]!.nombre.trim();
    const tipo = ordenadas[0]!.tipo;

    hallazgos.push(
      hallazgoInconsistencia({
        rubro: null, // es coherencia del expediente, no de un rubro
        clave: `sanity.posible_duplicado.${clave}`,
        checklistItem: 'sanity.posible_duplicado',
        descripcion:
          `«${nombreVisible}» (${tipo}) aparece en ${cuantas} láminas distintas y el cómputo lo cuenta ` +
          `una vez en cada una: si en todas es el mismo elemento, la cantidad sale duplicada. ` +
          `Abrí las láminas citadas y confirmá si es un solo ${tipo} o son ${cuantas}.`,
        fuentes: fuentesDeEntidades(ordenadas),
      }),
    );
  }

  // Los grupos salen en el orden en que aparecieron las entidades, y ese orden
  // no es estable (Postgres mueve una fila al final del heap con cada UPDATE).
  return hallazgos.sort((a, b) => (a.clave < b.clave ? -1 : a.clave > b.clave ? 1 : 0));
}

/**
 * Los chequeos de obra, en el orden en que se leen: primero las superficies que
 * no cierran, después los elementos que pueden estar contados dos veces. Los
 * suma el motor a los hallazgos de los rubros (`correrPlantillas`).
 */
export function sanityChecks(entidades: readonly EntidadPersistida[]): HallazgoDetectado[] {
  return [...pisoContraCielorraso(entidades), ...posiblesDuplicados(entidades)];
}
