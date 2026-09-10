# El sistema ya lo sabe — diseño

**Fecha:** 2026-09-09 · **Estado:** aprobado por Manu (conversación 2026-09-09)
**Origen:** la obra real **Segurola 2580** (25 láminas, 76 consultas), leída en la app corriendo. No es teoría: cada número de acá sale de mirar esa bandeja.

## 1. El problema, medido

Segurola 2580 se analizó entera: 25 láminas `analizada`, 8 rubros, **76 consultas**. El arquitecto las resolvió a mano una por una y el cómputo quedó con **6 ítems en un solo rubro** (aberturas); los otros siete en cero.

El desglose es el diagnóstico:

| Categoría | Consultas | Qué pasaba |
|---|---|---|
| `escala.*` | **25** | Una por lámina. Las 25 declaran `1:50` en el rótulo y el sistema pedía confirmarlas igual. |
| `sanitaria.baja_confianza.artefacto.*` | 17 | Los artefactos **sí se extrajeron** (inodoro, bidet, ducha); no computaron por estar bajo 0,70. |
| `electrica.tipo_bocas.*` | 14 | La boca se llama **«Toma horno»** y el sistema pregunta de qué tipo es. |
| `aberturas.*` | 13 | Medidas que la búsqueda encontró y solo propuso; cantidades supuestas en 1. |
| `pintura.superficie_ambiente.*` | 6 | Los ambientes **sí se extrajeron** («01 Estar/Comedor», «02 Cocina»); faltaba la superficie. |
| `dato_obra.altura_local.general` | 1 | Genuinamente ausente del expediente. |

**La conclusión que ordena todo el diseño: el modelo lee bien los planos.** Extrajo artefactos, ambientes con su numeración de local, bocas con su nombre, y las seis carpinterías con medidas exactas de la planilla. Lo que falla es **qué hace el sistema con lo que ya leyó**: lo propone en vez de aplicarlo, lo descarta por confianza, o pide un campo que el propio dato declara.

Una consulta resume el problema mejor que cualquier explicación:

> **«No encontré el ancho ni el alto de FP01»**
> *Alto (m): 2,6 · Ancho (m): 3,23*

Dice que no lo encontró, y lo muestra abajo.

## 2. Decisiones (no reabrir)

1. **Un solo umbral de confianza: 0,50**, en los tres porteros que hoy no coinciden. La revisión se muda a la planilla: el arquitecto mira el cómputo y aprueba, en vez de contestar la bandeja.
2. **Las superficies salen de las cotas escritas, no de medir píxeles.** El plano acota el ancho y el largo de cada local: se leen esos números y se multiplican (§9 del prompt maestro: «geometría derivada de cotas relacionadas»). Medir el dibujo queda como último recurso, con su origen `inferido`.
3. **El tipo lo clasifica el modelo al extraer**, usando la referencia de la lámina y el nombre del elemento. Lo genuinamente ambiguo sigue siendo pregunta.
4. **Las cantidades: prompt + pasada de conteo dirigido.** Las dos.
5. **La escala declarada no se pregunta.** Se asume, se computa y se marca.

## 3. Los cinco cambios

### 3.1 Un umbral, no tres (`0,50`)

Hoy conviven tres porteros distintos, y esa falta de acuerdo es la causa directa de 30 de las 76 consultas:

| Portero | Hoy | Pasa a |
|---|---|---|
| Búsqueda dirigida | **nunca aplica**, solo propone | aplica con confianza ≥ 0,50 |
| Deducciones y cruce (`UMBRAL_DEDUCCION`) | 0,70 | 0,50 |
| Emisión del ítem (`UMBRAL_CONFIANZA`) | 0,70 | 0,50 |

Lo que entra por debajo de 0,70 **se computa igual y se marca**: el ítem lleva su confianza visible en la planilla y aparece en «Para revisar». Es coherente con la decisión de producto de F5 —lo que tiene fuente entra marcado y reversible— extendida a la única familia que había quedado afuera, que además es la de mejor provenance: la búsqueda cita lámina, recuadro y confianza.

**Efecto medido en Segurola:** los 17 artefactos de sanitaria computan solos; las 6 medidas de aberturas dejan de pedir un click.

**Lo que no cambia:** un dato sin fuente ni método no entra nunca, `CAMPOS_DEDUCIBLES` (RF-506) sigue mandando, y nada estructural ni de seguridad se auto-completa.

### 3.2 La aritmética del plano (`src/lib/computo/derivar.ts`, nuevo)

El cambio con más alcance. Dos partes:

**Extracción.** El prompt pasa a exigir, para cada `ambiente`, las dos cotas que lo acotan como atributos `anchoM` y `largoM` — los números **escritos** en la planta, no una estimación. Para `muro` y `tabique`, ídem con `largoM` y `alturaM` cuando el plano las acota.

**Derivación.** Un módulo puro y hoja deriva lo que se puede calcular:

- `ambiente`: `superficieM2 = anchoM × largoM` · `perimetroM = 2 × (anchoM + largoM)`
- `muro`/`tabique`: `superficieM2 = largoM × alturaM`

Sale con origen **`deducido`** y las dos cotas como `fuentes` (P1). Con un solo operando no se deriva nada: se pregunta. La derivación corre en el recompute, antes del motor, como un respaldo más de la cadena existente (atributo → derivación → dato de obra → medición gráfica → consulta).

**Por qué acá y no midiendo el bbox:** el recuadro que el modelo devuelve para un ambiente puede ser el del **rótulo del local**, no el del local. Medirlo daría un número plausible y equivocado — la peor clase de error, y la que este repo ya documentó dos veces. Un número escrito en el plano no tiene esa ambigüedad.

### 3.3 El tipo lo dice el nombre

El prompt exige llenar `tipo` **siempre** en las entidades que lo tienen (`boca`, `accesorio`, `tramo`), clasificando por la referencia de la lámina y por el nombre del elemento. «Toma horno» es `toma`; «Tablero seccional» es `tablero`; «Boca teléfono» es `datos`. Un «Extractor», que no cae claro en ninguna categoría, sigue siendo pregunta.

Leer el nombre **no viola P4**: el nombre está escrito en la lámina. Es leer, no suponer.

**Efecto:** las 14 consultas de eléctrica bajan a los pocos casos realmente ambiguos.

### 3.4 Contar en las plantas

Dos frentes, porque el conteo falló por dos motivos distintos:

- **Prompt:** en una planta, cada carpintería dibujada se devuelve como entidad con su etiqueta (`CA01`, `PP02`). Hoy compite con todo lo demás de la lámina y pierde.
- **Pasada de conteo dirigido** (`src/lib/pipeline/conteo.ts`, nuevo): con los tags que ya salieron de la planilla, se le pregunta a cada planta *«¿cuántas CA01 ves y dónde?»*. Es la misma maquinaria de la búsqueda dirigida —una pregunta concreta, no «contame todo»— con su cap por corrida, su marca de «ya pregunté» y su fila de auditoría (`conteo_llm`).

El resultado alimenta la cantidad del ítem con origen `deducido` y la planta como fuente. Sin respuesta, el comportamiento actual queda igual: una unidad, `supuesto`, con su aviso.

### 3.5 La escala declarada no se pregunta

Si el rótulo declara una escala, se asume, se computa y el ítem lleva el badge «escala asumida» con la lámina en el tooltip. **No se abre consulta.** Una lámina **sin** escala declarada sigue bloqueando como hoy (RF-201), y la corrección sigue disponible desde el expediente.

**Efecto:** 25 consultas → cero.

## 4. Qué se toca

| Área | Cambio |
|---|---|
| `src/lib/computo/derivar.ts` | **nuevo**, puro: la aritmética de §3.2 |
| `src/lib/hallazgos/taxonomia.ts` | `UMBRAL_CONFIANZA` 0,70 → 0,50 (esta fila decía `computo/engine.ts`, que es quien lo **usa**, no quien lo declara) |
| `src/lib/deduccion/motor.ts` | `UMBRAL_DEDUCCION` 0,70 → 0,50 |
| `src/lib/pipeline/busqueda.ts` | lo encontrado con ≥ 0,50 se aplica, no solo se propone |
| `src/lib/pipeline/conteo.ts` | **nuevo**: la pasada de conteo dirigido |
| `src/lib/pipeline/procesar.ts` | la escala declarada no abre consulta; la fase de conteo |
| `src/lib/pipeline/recomputar.ts` | la derivación entra en la cadena de respaldo |
| `src/lib/analysis/claude.ts` | cotas de ambiente, `tipo` obligatorio, etiquetas de carpintería en plantas |
| `src/components/planilla/**` | la confianza del ítem, visible y **filtrable** (lo construido fue un filtro por banda, no una columna ordenable: §5 pedía «visible y filtrable» y esta fila decía otra cosa) |

## 5. Riesgos

- **Bajar el umbral a 0,50 mete ruido en la planilla.** Es deliberado y es lo que el arquitecto pidió: prefiere revisar un listado completo a contestar preguntas. La mitigación es que la confianza sea **visible y filtrable** en el cómputo, no un dato escondido.
- **La derivación es tan buena como las cotas que el modelo lea.** Un ancho mal leído da una superficie mal calculada, con cara de dato explícito. Mitigación: la derivación cita las dos cotas como fuente, así que el arquitecto puede ver de dónde salió cada número — y el chequeo de sanidad existente (§21: superficies parciales vs. total) sigue corriendo.
- **La pasada de conteo cuesta plata.** Una llamada por planta con tags pendientes, con cap por corrida y marca de «ya pregunté», igual que la búsqueda.

## 6. Criterios de aceptación

1. Un `ambiente` con `anchoM` y `largoM` escritos ⇒ `superficieM2` y `perimetroM` derivados, origen `deducido`, citando las dos cotas. Con un solo operando ⇒ consulta.
2. Una boca llamada «Toma horno» sin `tipo` ⇒ el prompt la clasifica; el fixture lo pinnea.
3. Un dato encontrado por la búsqueda con confianza 0,55 ⇒ entra al cómputo marcado, sin consulta.
4. Un ítem sostenido por datos de 0,55 ⇒ se emite con su confianza visible (hoy no se emite).
5. Una lámina con escala declarada en el rótulo ⇒ cero consultas de escala.
6. Golden: los tres casos siguen a 0,00 %; un golden nuevo cubre la derivación de superficie desde cotas.
7. **La prueba real:** re-analizar Segurola 2580 y contar las consultas. Hoy son 76. El objetivo es **menos de 10**.
