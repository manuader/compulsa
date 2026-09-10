/**
 * El texto del contexto que viaja con cada lámina al analizador.
 *
 * Vive aparte de `claude.ts` a propósito: `claude.ts` no tiene tests (los tests
 * no usan red, ver el CLAUDE.md del módulo), así que **toda la lógica que se
 * puede equivocar vive acá**, pura, sin SDK y sin I/O. `claude.ts` queda como
 * el cable: arma la llamada y pega estos strings.
 *
 * Son tres cosas y hacen tres cosas distintas:
 *
 *  - `armarContextoObra(ctx)` — lo que el modelo tiene que saber de la OBRA
 *    cuando mira UNA lámina: de qué tipo es, de qué se trata, qué otras láminas
 *    hay (dónde mirar) y qué le pide este estudio.
 *  - `textoInstrucciones(instrucciones)` — resuelve la configuración del
 *    estudio (`ConfigEstudio.instruccionesExtraccion`) a las líneas de texto
 *    que después entran por `ObraContexto.instruccionesEstudio`. La llama quien
 *    arma el contexto (el pipeline), no el provider.
 *  - `textoClasificacionInstalaciones()` — la guía con la que el modelo llena
 *    el atributo que dice QUÉ ES un elemento de instalaciones. Es texto fijo
 *    del prompt, pero sale de una tabla de datos y no de un párrafo suelto:
 *    los valores que enumera son los únicos que el cómputo acepta, y una
 *    categoría de más ahí es una boca que después no se cuenta.
 *
 * Nada de esto completa datos: el índice de láminas dice **dónde está** cada
 * cosa, no qué dice. La regla 1 del prompt (P4, no estimes) sigue mandando.
 */
import { RUBROS, type InstruccionesExtraccion, type LaminaIndice, type ObraContexto, type RubroId } from '@/types/domain';

/**
 * Cómo se nombra cada rubro en el prompt.
 *
 * Se repite el nombre de `PLANTILLAS[rubro].nombre` en vez de importarlo: este
 * módulo es hoja (solo depende de `@/types/domain`) y traer `src/lib/rubros`
 * metería el motor de cómputo entero en el grafo del provider de análisis.
 * El `satisfies` obliga a completar la tabla si aparece un rubro nuevo.
 */
const ETIQUETA_RUBRO = {
  aberturas: 'Aberturas',
  seco: 'Construcción en seco',
  pintura: 'Pintura',
  gruesa: 'Obra gruesa',
  terminaciones: 'Terminaciones',
  sanitaria: 'Instalación sanitaria',
  electrica: 'Instalación eléctrica',
  demolicion: 'Demolición',
} satisfies Record<RubroId, string>;

/** `undefined`, `''` y `'   '` son lo mismo: no hay dato. */
function limpio(texto: string | null | undefined): string | null {
  const recortado = texto?.trim() ?? '';
  return recortado === '' ? null : recortado;
}

/**
 * Una línea del índice: `- A-01 — PLANTA PB (planta)`.
 *
 * Una lámina sin código ni título no se puede nombrar, así que no entra al
 * índice (nombrarla "(sin título)" sería ruido que el modelo tiene que
 * ignorar). El tipo va entre paréntesis solo si se conoce.
 */
function lineaDeLamina(lamina: LaminaIndice): string | null {
  const nombre = [limpio(lamina.codigo), limpio(lamina.titulo)]
    .filter((parte): parte is string => parte !== null)
    .join(' — ');
  if (nombre === '') return null;
  return lamina.tipo === null ? `- ${nombre}` : `- ${nombre} (${lamina.tipo})`;
}

/**
 * El bloque de contexto de obra que se le pasa al analizador de una lámina.
 *
 * **Firma estable** (la consumen el provider de Claude y, desde T2, el
 * pipeline): recibe el `ObraContexto` tal cual y devuelve el texto ya armado.
 * Los tres campos opcionales son aditivos: un contexto que solo trae `obraId` y
 * `tipoObra` produce exactamente la línea que producía antes de todo esto.
 */
export function armarContextoObra(ctx: ObraContexto): string {
  const secciones: string[] = [`Obra de tipo: ${ctx.tipoObra}.`];

  const resumen = limpio(ctx.resumen);
  if (resumen !== null) secciones.push(`De qué se trata la obra: ${resumen}`);

  const indice = (ctx.indiceLaminas ?? [])
    .map(lineaDeLamina)
    .filter((linea): linea is string => linea !== null);
  if (indice.length > 0) {
    secciones.push(
      [
        'Otras láminas del expediente (te dicen dónde está cada cosa; no copies a esta lámina un dato que está escrito en otra):',
        ...indice,
      ].join('\n'),
    );
  }

  const instrucciones = limpio(ctx.instruccionesEstudio);
  if (instrucciones !== null) {
    secciones.push(`Instrucciones de este estudio para leer sus láminas:\n${instrucciones}`);
  }

  return secciones.join('\n\n');
}

/**
 * La configuración de extracción del estudio, resuelta a texto plano.
 *
 * `general` primero y después una línea por rubro configurado, etiquetada
 * (`Aberturas: …`) para que el modelo sepa a qué se aplica cada cosa. Si no hay
 * nada escrito devuelve `null`: el que arma el contexto deja
 * `instruccionesEstudio` afuera y el prompt queda como si el estudio nunca
 * hubiera abierto la pantalla de configuración.
 */
export function textoInstrucciones(instrucciones: InstruccionesExtraccion): string | null {
  const lineas: string[] = [];

  const general = limpio(instrucciones.general);
  if (general !== null) lineas.push(general);

  for (const rubro of RUBROS) {
    const texto = limpio(instrucciones.porRubro[rubro]);
    if (texto !== null) lineas.push(`${ETIQUETA_RUBRO[rubro]}: ${texto}`);
  }

  return lineas.length === 0 ? null : lineas.join('\n');
}

// ---------------------------------------------------------------------------
// La clasificación de instalaciones (regla 10 de `SISTEMA`)
// ---------------------------------------------------------------------------

/**
 * Una entidad de instalaciones y el atributo que dice QUÉ ES.
 *
 * No es `tipo` en las tres: un `tramo` de cañería se clasifica por `sistema`
 * (agua fría, agua caliente, cloacal, pluvial) y no tiene `tipo`. Escribirlo
 * al revés en el prompt haría que el modelo devuelva una clave que la regla 7
 * no enumera — y que el saneo tira.
 */
export interface ClaseDeInstalacion {
  /** El tipo de entidad, tal como lo enumera la regla 7 de `SISTEMA`. */
  entidad: 'boca' | 'accesorio' | 'tramo';
  /** El atributo que lleva la clasificación. */
  campo: 'tipo' | 'sistema';
  /** Cada valor que el cómputo acepta, con las palabras que lo nombran. */
  valores: readonly { valor: string; pistas: readonly string[] }[];
}

/**
 * Con qué palabras nombra una lámina argentina cada categoría.
 *
 * Los `valor` son **exactamente** los que las plantillas aceptan
 * (`src/lib/rubros/electrica.ts` y `sanitaria.ts`): una boca que vuelve con un
 * `tipo` que no está en esta lista no se computa, sale como consulta. No se
 * importan de allá porque este módulo es hoja —traer `src/lib/rubros` metería
 * el motor de cómputo entero en el grafo del provider—, así que la coherencia
 * la sostiene un test (`analysis-prompt.test.ts`).
 *
 * Las `pistas` son lo que el arquitecto escribe al lado del símbolo, no una
 * heurística que corra en código: nadie clasifica con esta tabla, el modelo lee
 * la referencia de la lámina. Están para que sepa que «TS» y «tablero
 * seccional» son la misma cosa.
 */
export const CLASIFICACION_INSTALACIONES: readonly ClaseDeInstalacion[] = [
  {
    entidad: 'boca',
    campo: 'tipo',
    valores: [
      { valor: 'toma', pistas: ['toma', 'tomacorriente', 'toma especial'] },
      { valor: 'luz', pistas: ['luz', 'centro', 'aplique', 'brazo', 'spot'] },
      { valor: 'caja', pistas: ['caja de paso', 'caja de derivación', 'caja de pase'] },
      { valor: 'tablero', pistas: ['tablero', 'tablero seccional', 'tablero principal', 'TS'] },
      { valor: 'datos', pistas: ['teléfono', 'televisión', 'TV', 'datos', 'red'] },
    ],
  },
  {
    entidad: 'accesorio',
    campo: 'tipo',
    valores: [
      { valor: 'codo90', pistas: ['codo 90°', 'codo a 90'] },
      { valor: 'codo45', pistas: ['codo 45°', 'codo a 45'] },
      { valor: 'te', pistas: ['te', 'ramal T', 'derivación'] },
      { valor: 'valvula', pistas: ['válvula', 'llave de paso', 'esclusa', 'esférica'] },
    ],
  },
  {
    entidad: 'tramo',
    campo: 'sistema',
    valores: [
      { valor: 'af', pistas: ['agua fría', 'AF'] },
      { valor: 'ac', pistas: ['agua caliente', 'AC'] },
      { valor: 'cloacal', pistas: ['cloacal', 'cloaca', 'desagüe primario', 'desagüe secundario'] },
      { valor: 'pluvial', pistas: ['pluvial', 'desagüe pluvial', 'lluvia'] },
    ],
  },
];

/**
 * Los cuatro casos de la obra real que motivaron la regla (Segurola 2580).
 *
 * Tres son bocas cuyo nombre dice el tipo y volvían sin él: catorce consultas
 * de «no dice de qué tipo es» sobre elementos que se llaman «Toma horno». El
 * cuarto es el contraejemplo, y es tan importante como los otros tres: un
 * «Extractor» no cae en ninguna categoría y volver SIN `tipo` es la respuesta
 * correcta (P4). `valor: null` es eso.
 */
export const EJEMPLOS_DE_CLASIFICACION: readonly {
  nombre: string;
  entidad: ClaseDeInstalacion['entidad'];
  valor: string | null;
}[] = [
  { nombre: 'Toma horno', entidad: 'boca', valor: 'toma' },
  { nombre: 'Tablero seccional', entidad: 'boca', valor: 'tablero' },
  { nombre: 'Boca teléfono', entidad: 'boca', valor: 'datos' },
  { nombre: 'Extractor', entidad: 'boca', valor: null },
];

/** El campo que clasifica a una entidad, o `null` si no es de instalaciones. */
export function campoQueClasifica(entidad: string): string | null {
  return CLASIFICACION_INSTALACIONES.find((clase) => clase.entidad === entidad)?.campo ?? null;
}

/** La sangría con la que `SISTEMA` escribe los sub-renglones de una regla. */
const SANGRIA = '   ';

/**
 * La guía tal como entra al prompt: una línea por entidad y una de ejemplos.
 *
 * Se interpola en la regla 10 de `SISTEMA`, con la sangría de los sub-renglones
 * de las reglas 7 a 9. El nombre de la entidad va entre backticks y no suelto
 * como en la regla 7 (`   - ambiente: …`) a propósito: ese renglón lo parsea
 * `tests/unit/prompt-fixtures.test.ts` sobre el texto fuente de `claude.ts`, y
 * dos listas con la misma forma serían dos contratos pisándose.
 */
export function textoClasificacionInstalaciones(): string {
  const lineas = CLASIFICACION_INSTALACIONES.map((clase) => {
    const valores = clase.valores
      .map(({ valor, pistas }) => `\`${valor}\` (${pistas.join(', ')})`)
      .join(' · ');
    return `${SANGRIA}- \`${clase.entidad}\` → \`${clase.campo}\`: ${valores}`;
  });

  const ejemplos = EJEMPLOS_DE_CLASIFICACION.map(({ nombre, entidad, valor }) =>
    valor === null
      ? `«${nombre}» no cae en ninguna categoría, así que vuelve SIN \`${campoQueClasifica(entidad)}\``
      : `«${nombre}» es \`${valor}\``,
  ).join('; ');

  return [...lineas, `${SANGRIA}Cuatro que la obra real ya trajo: ${ejemplos}.`].join('\n');
}
