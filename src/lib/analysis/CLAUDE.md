# CLAUDE.md — src/lib/analysis

Extracción de información de láminas con IA (visión). Acá vive la frontera con el mundo no determinístico — por eso todo pasa por una interfaz.

## La interfaz

```ts
interface AnalysisProvider {
  leerRotulo(lamina: LaminaInput, ctx?: ObraContexto): Promise<RotuloDetectado>;  // título, escala, disciplina, tipo, revisión
  extraerEntidades(lamina: LaminaInput, ctx: ObraContexto): Promise<EntidadDetectada[]>;
  inventariar?(lamina: LaminaInput, ctx?: ObraContexto): Promise<RotuloDetectado>; // fase 1: solo el rótulo, barato
}
```

`inventariar` es la **fase de inventario** del pipeline: una pasada corta y paralela
que lee únicamente rótulos, para que la extracción de cada lámina arranque con el
índice completo del expediente en su `ObraContexto`. Es opcional (quien lo consume
llama a `inventariarLamina()`, que cae a `leerRotulo`) y en `claude.ts` **no comparte
el caché por lámina**: ese caché guarda la extracción completa y el inventario existe
para no pagarla. Su `ctx` **no viaja al prompt** —el índice es lo que esta fase
construye— sino que existe por el costo: sin `ctx.obraId` la fila `inventario_llm`
queda sin obra y el consumo del inventario no se ve en `/estudio/auditoria` (RNF-7).

El `ctx` de `leerRotulo` es **opcional y aditivo** (el mock lo ignora), y existe por
el caché de `claude.ts`: el provider real resuelve la lámina entera en **una** llamada
y la cachea por `laminaId`, así que manda el prompt de la **primera** llamada. Como el
pipeline pide el rótulo antes que las entidades, sin este parámetro el `ObraContexto`
no llegaba nunca al prompt (y la fila de auditoría quedaba sin `obraId`).

El texto del contexto lo arma `prompt.ts`, que es **puro y sí tiene tests**:
`armarContextoObra(ctx)` (tipo de obra, resumen, índice de láminas, instrucciones del
estudio) y `textoInstrucciones(config.instruccionesExtraccion)`. Regla del módulo: lo
que se pueda equivocar va en `prompt.ts`, no en `claude.ts`.

Dos implementaciones, elegidas por `getAnalysisProvider()`:

- **`mock.ts` (default sin `ANTHROPIC_API_KEY`, y SIEMPRE en tests):** determinístico. Busca un fixture JSON en `tests/fixtures/analysis/` con clave `slug(documentoNombre)-p<numeroPagina>` (los bytes del PDF no sirven como clave: pdf-lib re-serializa con fechas y el hash no es estable). Sin fixture → devuelve rótulo vacío con `escalaConfiable: false` (el pipeline bloquea la lámina, que es el comportamiento honesto). El mock permite correr el pipeline completo y la UI sin gastar un token.
- **`claude.ts` (con `ANTHROPIC_API_KEY`):** Claude con visión + structured outputs (tool use con schema Zod). Modelo por defecto `claude-sonnet-5` vía env `ANALYSIS_MODEL`. Antes de tocar este archivo, leé la skill `claude-api` — no escribas llamadas a la API de memoria.

## Las otras familias de providers

El módulo tiene **seis** familias, cada una con su trío `*-tipos / *-mock / *-claude` y su propio `get*Provider()`. `index.ts` exporta **solo** la de láminas: las demás se importan por ruta (`@/lib/analysis/busqueda-tipos`), igual que `verificacion.ts` importa `claude.ts` directo.

| Familia | Archivos | Qué hace |
|---|---|---|
| láminas | `tipos/mock/claude` | rótulo y entidades (arriba) |
| presupuestos | `presupuesto-*` | lee el presupuesto que mandó el proveedor |
| Q&A | `qa-*` | «Preguntale al expediente» (RF-106) |
| **búsqueda dirigida** | `busqueda-*` | relee una lámina **con la lista de lo que falta en la mano** |
| **cruce** | `cruce-*` | mira el expediente **entero** y lo relaciona consigo mismo |
| **conteo dirigido** | `conteo-*` | vuelve a una **planta** a contar las carpinterías de una lista de tags |

**Búsqueda dirigida** (`buscarDatos(lamina, objetivos, ctx)`): recibe los campos que una consulta abierta necesita y devuelve `DatoEncontrado[]` con bbox y confianza. Tres cosas que no son evidentes:

- **Lo que encuentra con confianza ≥ 0,50 se aplica; lo demás se propone** (ola «el sistema ya lo sabe», §3.1). Durante una ola entera esta familia **solo proponía**, y sobre la obra real eso producía la consulta que dio origen al cambio: «No encontré el ancho ni el alto de FP01», con el ancho y el alto impresos abajo. La búsqueda tiene la **mejor provenance que produce el sistema** —lámina, recuadro y confianza de una lectura dirigida— y era la única familia afuera de la regla de F5. Hoy el pipeline (`src/lib/pipeline/busqueda.ts`) escribe una fila en `deducciones` con `estado: 'validada'` y `validado_por: null`: el ítem sale `deducido`, la consulta se cierra sola, aparece en «Para revisar» y un click la revierte. **Sigue sin escribir `atributos_json`** (regla 3, P4): ese es el camino de la confirmación de una persona, y un dato que entra por ahí queda sin marca y sin vuelta atrás. Y un **dato de obra** (`targetDato`) sigue siendo propuesta: aplicarlo es escribir `datos_obra`, otra tabla con su propio camino de rechazo.
- **`valor` viaja por el cable como `string`** — evita un `anyOf` en la gramática de structured outputs, y una planilla argentina escribe `0,90`: que el modelo transcriba lo escrito y la conversión con coma decimal la haga nuestro código es más honesto que pedírsela a él.
- **El mock sin fixture devuelve `[]`, no una heurística.** A diferencia de los mocks de presupuesto y Q&A, acá no hay caída a un match por palabras sobre `textoExtraido`: ese match no sabe cuál de los números de la fila es el ancho ni dónde está su bbox, y adivinarlo sería una propuesta con provenance inventada. Fixtures en `tests/fixtures/analysis/busqueda/`, con la **misma** clave que el mock de láminas (`slug(documentoNombre)-p<página>`), un nivel más abajo. El fixture pasa por `sanearBusqueda`, así que no puede colar una clave ni un campo que la corrida no pidió.

**Cruce** (`cruzar(memoria, ctx)`): la única familia que **no** mira una lámina. Recibe la memoria compactada de toda la obra (`src/lib/memoria/compacta.ts`) y devuelve cinco listas —datos de obra, campos completados, identidades, conflictos y relecturas pedidas—. Cuatro cosas que no son evidentes:

- **Cita las láminas por código de rótulo, no por uuid**, porque es lo que el modelo lee. `sanearCruce(crudo, ctx)` los resuelve contra el expediente real (exacto primero, `normalizarTag` después) y descarta —contando por categoría— lo que no resuelve.
- **`cruzar()` devuelve el CRUDO, no el saneado** — al revés que las otras cuatro. El saneo necesita el mapa de códigos y las entidades de la obra, que son cosas de la base: el provider no tiene por qué saber de dónde salen. Un solo saneo, río abajo, el mismo para el mock que para el modelo.
- **`completados` pasa por `esCampoDeducible()`** (RF-506): un campo fuera de `CAMPOS_DEDUCIBLES` se descarta aunque el modelo lo haya leído bien. El cruce no es una excepción a "nada estructural ni de seguridad se auto-propone".
- **Sin bbox usable la fuente es la lámina completa**, no un descarte —la diferencia deliberada con la búsqueda dirigida—: el modelo cruza sobre un texto compactado que ya no tiene los PDFs delante, y exigirle coordenadas sería pedirle que las invente. Fixtures en `tests/fixtures/analysis/cruce/<slug(nombreObra)>.json`; sin fixture, las cinco listas vacías.

**Conteo dirigido** (`contarEnLamina(planta, objetivos, ctx)`): recibe los tags que quedaron con cantidad supuesta y devuelve `ConteoEncontrado[]` —cuántas de cada uno y dónde—. Es la hermana chica de la búsqueda dirigida y comparte todo su patrón (cable laxo con la cantidad como `string`, saneo que filtra a lo pedido y cuenta descartes, mock por fixture **sin heurística**, auditoría de tokens en `conteo_llm`). Tres diferencias:

- **Solo `planta`**, y **todas**: no se puede cortar en la primera que contesta como hace la búsqueda, porque la misma carpintería puede estar dibujada en la planta baja y en el primer piso y quedarse con una sola sería computar de menos. Cap de 8 por corrida (`MAX_LAMINAS_POR_CONTEO`).
- **`cantidad` tiene que ser un entero > 0.** Media ventana no existe, y el cero **también se descarta**: que el modelo no la vea en ESTA planta es lo normal —por eso se miran varias— y escribir un cero apagaría el ítem entero.
- **Lo contado sí entra al cómputo**, a diferencia de la búsqueda: el pipeline (`src/lib/pipeline/conteo.ts`) escribe el **dato de obra** `cantidad_abertura.<TAG>` con `origen: 'deducido'` y las plantas como fuentes, y el ítem sale `deducido` citándolas. Por debajo de `UMBRAL_DEDUCCION` no se aplica: se propone en la consulta con `origen: 'conteo_dirigido'`. Fixtures en `tests/fixtures/analysis/conteo/`, con la misma clave de siempre.

`sanearBusqueda` es el equivalente de `sanearAnalisis` para esta familia: descarta —y cuenta— lo que no se pidió, los bbox que no son 4 números finitos y los valores no numéricos en campos de medida. Es la disciplina **del provider**; la del pipeline sobre la base es `zValorPropuesto`, que se aplica aparte (`deps.provider` es inyectable y `DatoEncontrado` es solo una interfaz de TypeScript).

## Reglas

1. **Provenance obligatorio:** toda entidad detectada lleva `bbox` normalizado 0–1 (origen arriba-izquierda de la lámina) y `confianza` 0–1. Sin bbox no hay entidad — el pipeline la descarta y loggea.
2. **El provider no escribe en la DB.** Devuelve datos; el pipeline (`src/lib/pipeline/`) persiste, audita y decide. Mantené esa frontera: hace testeable todo lo demás.
   **La única excepción es `registrarAuditoria()`** (regla 6, RNF-7): los providers reales —`claude.ts`, `presupuesto-claude.ts`, `qa-claude.ts`— escriben su propia fila de `auditoria` con los tokens de la llamada. Tiene que ser ahí: el consumo lo sabe quien hizo la llamada, y hacerlo devolver el `usage` para que lo escriba el pipeline obligaría a que las tres interfaces lo lleven en su tipo de retorno solo para eso. Ninguna otra tabla se toca desde acá.
3. **El provider no inventa (P4).** El prompt de `claude.ts` instruye explícitamente devolver `null`/lista vacía ante ausencia de datos, jamás estimar. Campos no visibles → ausentes. La deducción es un motor de reglas aparte (F2), no un prompt.
   **Pero no confundas "no inventar" con "no leer":** una **planilla de carpinterías** es una tabla de datos escritos y se extrae **una entidad `abertura` por fila** (con `bbox` = la fila), porque ahí es donde el estudio escribe las medidas que la planta no trae — saltearla dejaba a la deducción planilla↔plano sin nada que cruzar. `cantidad` de la planilla es informativa y no computa: la cantidad la pone la planta. Carátulas, memorias e índices siguen con `entidades: []`.
   **Y la otra cara de lo mismo: leer el NOMBRE tampoco es inventar.** La regla 10 de `SISTEMA` exige el atributo que dice QUÉ ES cada elemento de instalaciones —`tipo` en `boca` y en `accesorio`, `sistema` en `tramo`— clasificando por la referencia de la lámina y por el nombre del elemento: «Toma horno» es `toma`. Las categorías no viven en el prompt sino en `prompt.ts` (`CLASIFICACION_INSTALACIONES`, puro y con tests) y son **exactamente** las que las plantillas cuentan: una de más es una boca que el modelo devuelve prolija y que el cómputo manda a la bandeja igual. Lo que no cae claro en ninguna categoría se deja **ausente** — un «Extractor» es una consulta legítima, y ese contraejemplo es parte de la regla, no una nota al pie. La regla 11 es la misma idea del lado de la planta: cada carpintería dibujada vuelve como `abertura` con su `tag` aunque las medidas estén en la planilla, porque **la planta es la que dice cuántas hay** (`plantillaAberturas` cuenta instancias en láminas `planta`).
4. **Escala (RF-201):** `RotuloDetectado.escalaConfiable` solo es `true` si la escala declarada se verificó contra ≥ 2 cotas leídas del plano (tolerancia 3%). Sin verificación → `false`, y **el provider sigue diciendo lo mismo que siempre** — lo que cambió es qué hace el pipeline con eso: si el rótulo **declara** una escala, la lámina se analiza y se computa asumiéndola, con un supuesto no bloqueante que el arquitecto confirma con un click; una lámina **sin escala declarada** queda `bloqueada_escala`, **salvo que sea una planilla**, que se analiza igual y sin abrir consulta de escala (en una tabla no se mide, se transcribe). La decisión vive en `pipeline/procesar.ts` (`analizarLamina` + `modoEscala`), no acá.
   Del lado del prompt, el corolario es que **`escalaConfiable: false` es la respuesta normal y esperada**, y que lo que sí importa es devolver en `escala` lo que el rótulo declare —`null` si no declara ninguna—: es lo que se le propone al arquitecto para confirmar. La regla 4 de `SISTEMA` decía "la lámina queda bloqueada hasta que el usuario cargue una medida de referencia, y eso está bien", que dejó de ser cierto con la decisión 1 y empujaba al modelo en la dirección equivocada.
5. **Una salida que no parsea se audita y se levanta; nunca se devuelve vacía.** Los **seis** providers reales siguen el patrón de `claude.ts`: la fila de `auditoria` se escribe **antes** —con los tokens y el `stop_reason`, así una llamada que se rompió igual queda contada y se distingue de una que no encontró nada— y recién después va el `throw`. Los tres que estrenó F5 en adelante (`busqueda-`, `cruce-`, `conteo-claude.ts`) agregan además `salidaInvalida: true` en el diff. El anti-patrón que tenían `cruce-claude.ts` (`?? cruceVacio()`) y `busqueda-claude.ts` (`?? []`) es que una truncada por `max_tokens` queda **byte a byte igual a un expediente prolijo**: se paga la llamada más cara del pipeline, se pierde entera y no hay con qué distinguir "no encontró nada" de "se rompió". El pipeline ya envuelve esas fases de forma tolerante (`cruzarTolerante`, `buscarTolerante`, `contarTolerante`), así que levantar no tira la corrida: la deja anotada.
6. **Costos (RNF-7):** los providers reales registran tokens de entrada/salida por llamada en `auditoria` para poder medir el costo por obra: `analisis_llm` (`claude.ts`), `busqueda_llm` (`busqueda-claude.ts`), `conteo_llm` (`conteo-claude.ts`, una llamada por planta con tags pendientes) y `cruce_llm` (`cruce-claude.ts`, una llamada por obra y la más grande del pipeline). La búsqueda dirigida **es plata del usuario**: corre con un cap de 8 láminas por corrida, corta apenas no queda ningún campo pendiente, y no vuelve a buscar lo que ya buscó (marca en `hallazgos.busqueda_json` que caduca por huella de la documentación, no por reloj).
7. Los fixtures del mock son parte del contrato de tests: si cambiás el shape de `EntidadDetectada`, actualizá fixtures + tipos + ambos providers en el mismo commit.
   **La regla 7 de `SISTEMA` es ese contrato, y está mecanizada:** `tests/unit/prompt-fixtures.test.ts` lee `claude.ts` como texto y cruza las claves que la regla 7 enumera por tipo contra las que usan los fixtures de `tests/fixtures/analysis/`. Una clave que un fixture trae y el prompt no pide es una clave que el provider real **no puede devolver**: verde en la suite, vacía en producción (es la regla 6 de `tests/CLAUDE.md`, que ya se rompió tres veces — `nivel` en un tabique, `tipo` en un artefacto y las entidades `cota` enteras, de las que vive la regla `cierre_cotas`). El test no chequea el otro lado: una clave enumerada que ningún fixture usa es cobertura pendiente, no una mentira.
