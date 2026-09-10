# SESSION 2026-09-10 — El sistema ya lo sabe

**Ola de nueve tareas en worktrees paralelos**, sobre `main` en `62439fb`.
Spec: [`docs/superpowers/specs/2026-09-09-el-sistema-ya-lo-sabe-design.md`](superpowers/specs/2026-09-09-el-sistema-ya-lo-sabe-design.md) ·
plan: [`docs/superpowers/plans/2026-09-09-el-sistema-ya-lo-sabe.md`](superpowers/plans/2026-09-09-el-sistema-ya-lo-sabe.md).

## 1. El diagnóstico, que salió de una obra de verdad

No fue una idea de producto. Manu subió **Segurola 2580** —25 láminas de un
expediente real— a la app corriendo, y la miró:

- 25 láminas `analizada`, 8 rubros, **76 consultas** en la bandeja;
- las resolvió a mano, una por una;
- el cómputo quedó con **6 ítems en un solo rubro**. Los otros siete, en cero.

El desglose es el diagnóstico entero:

| Categoría | Consultas | Qué pasaba |
|---|---|---|
| `escala.*` | **25** | Una por lámina. Las 25 declaran `1:50` en el rótulo y el sistema pedía confirmarlas igual. |
| `sanitaria.baja_confianza.artefacto.*` | 17 | Los artefactos **sí se extrajeron** (inodoro, bidet, ducha); no computaron por estar bajo 0,70. |
| `electrica.tipo_bocas.*` | 14 | La boca se llama **«Toma horno»** y el sistema preguntaba de qué tipo era. |
| `aberturas.*` | 13 | Medidas que la búsqueda encontró y solo propuso; cantidades supuestas en 1. |
| `pintura.superficie_ambiente.*` | 6 | Los ambientes **sí se extrajeron** («01 Estar/Comedor», «02 Cocina»); faltaba la superficie. |
| `dato_obra.altura_local.general` | 1 | Genuinamente ausente del expediente. |

Y una consulta que lo resume mejor que cualquier explicación:

> **«No encontré el ancho ni el alto de FP01»**
> *Alto (m): 2,6 · Ancho (m): 3,23*

Dice que no lo encontró, y lo muestra abajo.

**La conclusión que ordenó todo el diseño: el modelo lee bien los planos.** Sacó
artefactos, ambientes con su numeración de local, bocas con su nombre y las seis
carpinterías con medidas exactas de la planilla. Lo que fallaba era **qué hacía
el sistema con lo que ya había leído**: lo proponía en vez de aplicarlo, lo
descartaba por confianza, o pedía un campo que el propio dato declaraba.

De 76 consultas, **63 eran sobre datos que estaban escritos en el expediente**.

## 2. Las nueve tareas

**T1 — Un umbral, no tres.** Convivían tres porteros que no coincidían: la
búsqueda dirigida no aplicaba **nunca**, `UMBRAL_DEDUCCION` (`deduccion/motor.ts`)
y `UMBRAL_CONFIANZA` (`hallazgos/taxonomia.ts`) estaban en 0,70. Esa falta de
acuerdo era la causa directa de 30 de las 76 consultas. Hoy los tres valen
**0,50**, y lo que entra entre 0,50 y 0,70 **se computa marcado** en vez de
convertirse en pregunta. La revisión se mudó de la bandeja a la planilla: el
arquitecto pidió revisar un listado completo antes que contestar preguntas.

**T2 — La aritmética del plano** (`src/lib/computo/derivar.ts`, nuevo). Si la
planta escribe que el local mide 3,20 por 4,10, su superficie es 13,12 m² y su
perímetro 14,60 m. No hay nada que preguntar ahí. Módulo hoja y puro, una tabla
por tipo de entidad (`ambiente`: superficie y perímetro de las dos cotas;
`muro`/`tabique`: superficie de largo × altura), enchufado en `recomputarObra`
como un eslabón más de la cadena de respaldo: **atributo explícito → derivación →
dato de obra → medición gráfica → consulta**. La cabecera explica en detalle **por
qué esto no mide el bbox**: el recuadro que el modelo devuelve para un `ambiente`
puede ser el del **rótulo del local**, y medirlo daría un número plausible,
chiquito y equivocado — la peor clase de error, y la que este repo ya pagó dos
veces (`largoDelDibujo`, `EJE_DE_LAMINA`).

**T3 — La búsqueda dirigida aplica.** Era el único portero del sistema que
jamás escribía, teniendo **la mejor provenance que produce el producto** (lámina,
recuadro y confianza de una lectura dirigida). Con `confianza >= 0,50` el dato se
aplica: nace una fila en `deducciones` con `estado: 'validada'` y `validado_por:
null`, el ítem sale `deducido`, la consulta se cierra sola y un click en «Para
revisar» la revierte. **Una deducción, y no el atributo de la entidad** — la
primera versión escribía `atributos_json` por el camino de `validarDeduccion`,
que es el camino de la confirmación de **una persona**: un dato que entra por ahí
queda sin marca y sin vuelta atrás.

**T4 — La escala declarada no se pregunta.** 25 consultas → cero. La lámina se
analiza y computa exactamente igual (mismos ítems, mismos números); lo único que
se fue es la consulta, y el badge «escala asumida» de la planilla sigue diciendo
lo que decía. Una lámina **sin** escala declarada sigue bloqueando (RF-201).

**T5 — Contar en las plantas** (`src/lib/pipeline/conteo.ts` + la sexta familia
de providers, `analysis/conteo-*`). Con los tags que ya salieron de la planilla se
le pregunta a cada planta *«¿cuántas CA01 ves y dónde?»*. Es la maquinaria de la
búsqueda dirigida con su cap por corrida (8 plantas), su marca de «ya pregunté» y
su fila de auditoría (`conteo_llm`). Lo contado escribe el **dato de obra**
`cantidad_abertura.<TAG>` —cuántas hay es un hecho del expediente, no de una fila
de la planilla— y sin respuesta el comportamiento de hoy queda igual: una unidad,
`supuesto`, con su aviso.

**T6 — El prompt.** Tres reglas aditivas: las **dos cotas del local** (`anchoM`,
`largoM`) como claves obligatorias del `ambiente` cuando la planta las acota; el
atributo que dice **qué es** un elemento de instalaciones (`tipo` en `boca` y
`accesorio`, `sistema` en `tramo`) clasificando por el nombre —«Toma horno» es
`toma`—; y cada **carpintería dibujada en una planta** devuelta como entidad con
su tag, porque la planta es la que dice cuántas hay. Leer el nombre no viola P4:
el nombre está escrito en la lámina.

**T7 — La confianza, visible y filtrable.** Bajar el umbral mete más en la
planilla, y la mitigación es que se vea: badge «Revisar» para la banda 0,50–0,69 y
un filtro por confianza al lado del de origen. La decisión vive en un módulo puro
(`src/components/planilla/confianza.ts`), no en el JSX — el render de un Server
Component es exactamente lo que la suite no puede mirar.

**T9 — El detector de duplicados.** Ver §4: no estaba en el plan original.

**T8 — el cierre** (esta tarea). §3.

## 3. Lo que hizo la tarea de cierre

### El golden 4: `obra-acotada`

Una sola lámina, y el caso más chico del set a propósito: **una planta que acota
sus locales y no declara ni una superficie**. Es la documentación argentina de
todos los días —el proyectista escribe 3,20 y 4,10 al costado del local y no
vuelve a escribir 13,12 m² en ningún lado— y es exactamente lo que Segurola le
sacaba al arquitecto en seis consultas.

Siete ítems, **los siete `deducido`**, **cero consultas abiertas**. Y ninguno
`inferido`, que es la mitad menos obvia del caso: los dos ambientes están
dibujados a escala, así que la medición gráfica los mide igual (13,16 y 7,47 m²) y
deja sus dos deducciones en la base — y **pierde** contra la cuenta de las dos
cotas escritas (13,12 y 7,50), porque una cota escrita está un escalón más arriba
en la cadena de respaldo. Si ese orden se invirtiera, el assert lo diría.

Los rectángulos del PDF **no son decorativos**: cada uno está dibujado a la medida
que su entidad declara, a 1:50 sobre A4 apaisado. Un fixture donde el dibujo dijera
una cosa y la cota otra probaría que la derivación gana por accidente y no por
diseño (`tests/CLAUDE.md` §6).

**Los tres goldens existentes no se movieron:** los cuatro dan 0,00 % en 61 ítems.

### Dos bugs que la ola destapó, los dos sobre la obra de Manu

**1. La cantidad que el arquitecto tipeaba no llegaba a ningún lado.** La consulta
«CA01 solo aparece en la planilla de carpinterías: computé una sola» es un
`hallazgoSupuesto` **sin `target_ref`** —cuántas hay no es un atributo de ninguna
de las filas—, así que la tarjeta caía al cuadro de nota y `responderHallazgo`
cerraba la consulta con un comentario. Manu tipeó 1, 2 y 1 en Segurola: consulta
cerrada, ítem en una unidad, ninguna señal. Es la misma familia del CRITICAL de
los cierres parciales (§7.15 del HANDOFF), por una puerta nueva.

Ahora la respuesta escribe el mismo dato de obra que escribe el conteo
(`cantidad_abertura.<TAG>`) con `origen: 'explicito'` y `definido_por` = quien
contestó, así le gana a cualquier conteo posterior. Exige un **entero positivo**,
porque `cantidadDeclarada` ignora en silencio todo lo demás y un «2,5» habría
cerrado la consulta sin computar nada.

Y hacían falta dos costuras más, que el bug tapaba: la tarjeta ahora muestra un
input «Cuántas hay (u)» en vez del textarea, y `confirmarLote` sabe confirmar la
propuesta que deja el conteo con poca confianza — antes la salteaba en silencio y
el botón decía «Confirmar seleccionadas (5)» para confirmar cuatro.

**2. El doble cómputo ya no pasa callado.** El test que documenta los 52 m² donde
van 26 (`tests/integration/recomputar-unificacion.test.ts`) tenía el número a la
vista y no afirmaba que el sistema lo avisara. Ahora pide por nombre el hallazgo
`sanity.posible_duplicado.tabique.T1` que agrega T9.

### Documentación

Cuatro frases que la ola volvió falsas, corregidas: la búsqueda dirigida «propone
lo que encuentra, nunca lo escribe» (CLAUDE.md raíz, CLAUDE.md de análisis y la
cabecera de `busqueda-tipos.ts`); el README diciendo que por debajo de 0,7 no se
propone; `computo/CLAUDE.md` diciendo que `sanity.ts` tiene un chequeo cuando
tiene dos; y la spec §4 prometiendo una confianza «ordenable» cuando lo que se
construyó —y lo que §5 pedía— es **filtrable**.

## 4. La sorpresa: lo que el 0,70 estaba tapando

T1 bajó el umbral y con eso destapó que **el 0,70 venía funcionando, sin haberse
diseñado así, como detector de fallas de la unificación**.

El caso: un tabique T1 dibujado en la planta (con largo, sin altura) y cortado en
el corte (con altura, sin largo), sin `elemento_id` que los una. La deducción de
continuidad daba 0,85 × 0,8 = **0,68**, no llegaba al umbral, el segundo tabique
se quedaba sin largo, no computaba, y el arquitecto recibía una consulta. Molesto
— y lo salvaba del doble cómputo.

Con el umbral en 0,50 esa deducción entra, los dos tabiques computan enteros, y el
expediente sale con **52 m² donde van 26, en silencio y sin consulta**.

De ahí salió **T9**, que no estaba en el plan: `posiblesDuplicados` en
`sanity.ts`, la red explícita. Dos o más entidades del mismo tipo y mismo nombre,
en láminas distintas, sin `elemento_id` y las dos aportando datos ⇒ un aviso no
bloqueante. Y se calla donde tiene que callarse: si el nombre se repite **dentro
de una misma lámina** no es un identificador sino una categoría —«Boca de luz»
nombra veintisiete bocas— y ahí el grupo entero queda descartado.

El arreglo de fondo sigue siendo la unificación por `elemento_id`; esto es la red
para cuando el cruce no la logra.

## 5. Trampas nuevas, cada una pagada con tiempo de esta ola

1. **Un umbral puede estar sosteniendo algo que nadie diseñó.** §4. Antes de
   mover un número que gobierna qué entra y qué no, preguntate qué está tapando
   **además** de lo que dice tapar.
2. **Un fixture JSON parcheado a mano se revierte solo.** Los `analysis/*.json`
   los genera `tests/fixtures/make-fixtures.ts`. Editar el JSON pone la suite en
   verde y el próximo `npm run fixtures` lo borra sin decir nada, porque el
   generador sigue diciendo lo de antes. **El generador es la fuente.** Se toca el
   `.ts`, se corre `npm run fixtures`, y un `git status` limpio después de
   regenerar es la única prueba de que están en sincro.
3. **Correr la suite en el mismo worktree donde estás mergeando da rojos
   fantasma.** Los archivos cambian debajo del proceso. Una cosa o la otra, nunca
   las dos.
4. **Un comando en background no hereda el `cd`**: arranca en el checkout
   principal. Toda corrida de verificación en un worktree empieza con
   `cd <worktree> && …` explícito, o vas a estar midiendo el árbol equivocado.
5. **Un test puede pasar por el motivo equivocado.** `itemsDeLaObra()` no
   filtraba por `estado` y el recompute **anula** los ítems en vez de borrarlos:
   «rechazar lo saca del cómputo» estaba en verde sobre un ítem que seguía ahí.
   Un assert sobre una lista tiene que saber qué filtra la consulta que la trajo.

## 6. Deuda que la ola deja anotada (no arreglada, a propósito)

- **La `confianza` del ítem sale de la entidad, no de la deducción.** Un valor
  aplicado a 0,52 **no** dispara el badge «Revisar» de T7: el ítem hereda la
  confianza de las entidades que lo generaron (`confianzaMinima`). Es
  comportamiento preexistente de F5 y vale igual para el cruce y para la medición
  gráfica; lo que sí marca esos ítems es `origen: 'deducido'` (o `'inferido'`) más
  la tarjeta de «Para revisar». Arreglarlo es propagar la confianza de la
  deducción al ítem, y toca el borde de emisión del motor.
- **La pasada de conteo corre dentro de la fase `relectura`**, así que sus
  llamadas no se ven en el contador de progreso del expediente. La fila de
  auditoría (`conteo_llm`, `conteo_dirigido`) sí está.
- **`cantidad_abertura.<TAG>` es un hecho por tag viviendo en una tabla de nivel
  obra.** Funciona —la clave es única por obra y el tag va normalizado— pero
  `datos_obra` fue pensada para hechos del expediente («la altura de local de
  PB»), no para una fila por carpintería. Si mañana hay treinta tags, son treinta
  filas.
- **El chequeo de T9 descalifica el grupo entero** cuando el nombre se repite en
  **una sola** de las láminas. Es deliberado (evita el falso positivo de las
  categorías) y es una heurística: una obra donde la planta de PB rotula dos
  «T1» distintos apaga el aviso para el T1 del corte también.
- **`conteo.ts` importa `huellaDocumentacion` y `marcaVigente` de `busqueda.ts`**
  en vez de un módulo hoja. Funciona hoy y es la clase de import que arma ciclos
  (§7.14): las dos piezas son puras y merecen su propio archivo.

## 7. La medición que decide si la ola sirvió

El criterio de aceptación 7 de la spec: **re-analizar Segurola 2580 y contar las
consultas.** Hoy son 76; el objetivo es **menos de 10**.

Eso no lo puede dar ninguna suite: necesita el provider real, la `ANTHROPIC_API_KEY`
del usuario y unas 25 llamadas de extracción más el cruce, la búsqueda y el
conteo. Queda montado como **un comando** (`scripts/segurola.ts`, §«Cómo se
corre» del handoff efímero) y verificado de punta a punta con el mock; el gasto lo
decide el dueño.
