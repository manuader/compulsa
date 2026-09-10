# CLAUDE.md — Compulsa

Plataforma de análisis documental, cómputo y compulsa de obra para estudios de arquitectura argentinos. El documento rector del producto es [doc/PRD.md](doc/PRD.md) (v2.0); el pitch está en [doc/IDEA.md](doc/IDEA.md).

## Protocolo de arranque y cierre (obligatorio)

Antes de empezar, leé `docs/HANDOFF.md` y el archivo más nuevo de `handoffs/`. Dos archivos: con eso sabés dónde está parado el proyecto.

Al terminar una sesión de trabajo: (1) escribí tu `docs/SESSION-<fecha>-<tema>.md`, (2) dejá tu `handoffs/HANDOFF-<fecha>-<tema>.md`, (3) **actualizá `docs/HANDOFF.md`** — el paso 3 es el que se saltea y el que sostiene todo el sistema.

## Qué es esto (una línea por fase)

- **F0 (hecho):** núcleo de cómputo — crear obra, subir PDFs, pipeline de análisis, planilla con provenance, bandeja de consultas, export XLSX, doble pasada (RF-306), Q&A del expediente (RF-106), resumen ejecutivo. Desde 2026-08-27 la bandeja **propone** en vez de preguntar: la escala que el rótulo declara se confirma con un click en lugar de tipearse (solo una lámina **sin** escala declarada bloquea, y ni siquiera esa si es una planilla), las planillas de carpinterías se extraen fila por fila, y una búsqueda dirigida relee las láminas candidatas antes de molestar al arquitecto.
- **F1 (hecho):** compulsa integrada — agenda de proveedores con import CSV, snapshot con hash (RF-701), texto del pedido con recortes, canal manual, conciliación línea por línea con score, repreguntas, conversaciones, comparativa y adjudicación con orden de compra.
- **F2 (hecho):** huecos y deducción — motor de reglas del §11, bandeja de deducciones con fuentes y confianza, memoria en Markdown y planilla de carpinterías derivada.
- **F3 (hecho):** negociación con mandato y dos rondas, índice de precios del estudio y contador de ahorro por compulsa, obra y estudio.
- **F4 (parcial):** roles, invitaciones, configuración del estudio, checklists, auditoría y notificaciones. **Billing (Mercado Pago) y DWG/DXF no se construyeron**; WhatsApp, voz y mail son adaptadores que fallan con un error de configuración honesto (`src/lib/outreach/stubs.ts`). Ver README §«Lo que no está».
- **F5 — el expediente como conjunto (hecho, 2026-08-29):** el análisis dejó de ser lámina por lámina. El pipeline corre en **cinco fases** (inventario → extracción en paralelo → **cruce** → relectura → listo, visibles en `/obras/[obraId]/expediente`); el cruce mira la obra entera y escribe **datos de obra** —hechos que valen para todo el expediente, como la altura de local que el corte acota una vez—, de los que las plantillas se sirven por la **cadena de respaldo** (atributo → dato de obra → UNA consulta agrupada para las N entidades que lo esperan, en vez de N preguntas idénticas). Lo deducido con fuente o método **entra al cómputo marcado y reversible** en vez de esperar un clic (§3.2 del diseño): una deducción con confianza suficiente se auto-valida, y lo que sale de **medir el dibujo a escala** entra con origen `inferido` y confianza 0,5 fija. Cuatro rubros nuevos (terminaciones, sanitaria, eléctrica, demolición: ocho en total), **precios** por cascada manual → lista del estudio → índice p50 (la IA jamás pone un precio), y la bandeja en dos solapas: lo que **espera** al arquitecto y lo que el sistema **ya aplicó** y él puede revertir.
- **«El sistema ya lo sabe» (hecho, 2026-09-10):** no es una fase nueva, es la ola que arregló lo que F5 dejaba a medias. El diagnóstico salió de una obra real —**Segurola 2580**, 25 láminas, **76 consultas** y un cómputo con 6 ítems en un solo rubro— y de una consulta que lo resume: «No encontré el ancho ni el alto de FP01», con el ancho y el alto impresos abajo. **El modelo lee bien los planos; el sistema no usaba lo que ya había leído.** Cinco cambios: **un solo umbral de confianza, 0,50**, en los tres porteros que no coincidían; las **superficies y perímetros se derivan multiplicando las dos cotas que el plano escribe** (`src/lib/computo/derivar.ts`); la **búsqueda dirigida aplica** lo que encuentra como deducción reversible en vez de solo proponerlo; la **escala declarada en el rótulo ya no se pregunta**; y una **pasada de conteo dirigido** sobre las plantas (`src/lib/pipeline/conteo.ts`) para las carpinterías que solo aparecen en la planilla. Más el prompt leyendo cotas y clasificando por nombre, la confianza **visible y filtrable** en la planilla, y un detector de **posibles duplicados** (`sanity.ts`) que es la red explícita del doble cómputo que el 0,70 tapaba por accidente.

## Stack

- **Next.js 15 (App Router) + React 19 + TypeScript estricto + Tailwind CSS.**
- **Drizzle ORM** sobre Postgres. En desarrollo y tests corre **PGlite** (Postgres embebido, sin Docker); en producción, Postgres real / Supabase vía `DATABASE_URL`. El esquema es 100% portable a Supabase (RLS se agrega en deploy, ver `src/db/CLAUDE.md`).
- **Adaptadores, no dependencias directas:** storage (`src/lib/storage`), análisis IA (`src/lib/analysis`) y canales de outreach (`src/lib/outreach`) son interfaces con implementación local/mock y real (Supabase Storage / Claude API / WhatsApp, voz y mail). El core no importa SDKs de servicios externos. Un servicio sin credenciales **falla con un error que nombra la variable que falta**, nunca con un no-op silencioso.
- Tests con **Vitest**. PDF con **pdf-lib** (split) y **pdfjs-dist** (texto/render). XLSX con **exceljs**.

## Comandos

```bash
npm run dev          # dev server (PGlite local, migra al boot)
npm run build        # build de producción
npm test             # vitest (unit + integration)
npm run golden       # harness de regresión de precisión contra el golden set
npm run seed         # datos de demo (estudio + usuario demo@compulsa.ar / demo1234 + obra ejemplo)
npm run db:generate  # drizzle-kit generate (tras tocar src/db/schema.ts)
```

## Reglas del repo

1. **Idioma:** UI y textos de agentes en **es-AR** (vos, terminología local: durlock, corralón, DVH, premarco). Identificadores de dominio en español (siguen al PRD §10: `obras`, `laminas`, `computo_items`, `hallazgos`); código de infraestructura en inglés.
2. **Provenance no negociable (P1):** ningún dato generado por el sistema entra a la base sin `fuentes_json` (lámina + bbox normalizado) u origen declarado. Un `computo_item` sin fuente es un bug, no un detalle.
3. **Deducir, no inventar (P4):** el sistema jamás rellena un dato en silencio. Lo que no es explícito ni deducible con fuentes es un hallazgo en la bandeja. Nada estructural/de seguridad se auto-propone (RF-506).
   **Proponer no es inventar, y es el default:** un dato que está escrito en alguna lámina se **lee y se propone** con su fuente y su confianza (`hallazgos.valor_propuesto_json`), y el arquitecto confirma con un click. Preguntar de cero lo que la documentación dice es tan malo como completarlo solo.
   **Y desde F5, lo que tiene fuente o método entra al cómputo solo** (decisión de producto, §3.2 del diseño): una deducción determinista, de cruce o de búsqueda dirigida nace `validada` y se aplica en la misma corrida; la medición gráfica se aplica siempre, con confianza 0,5 fija y dejando el ítem en `inferido`. Lo que **no** cambió: nada sin fuente ni método, nada fuera de `CAMPOS_DEDUCIBLES` (RF-506), la IA **jamás** pone un precio, y todo lo aplicado solo es **reversible desde la solapa «Para revisar»** de la bandeja. Ojo con la trampa: una deducción auto-validada **no escribe el atributo de la entidad** —el recompute la aplica como overlay—, así que «revertir» es cambiarle el estado, no borrar un valor.
   **El umbral es UNO y vale 0,50** (ola «el sistema ya lo sabe», 2026-09-10). Antes convivían tres porteros que no coincidían —la búsqueda no aplicaba nunca, `UMBRAL_DEDUCCION` y `UMBRAL_CONFIANZA` estaban en 0,70— y esa falta de acuerdo era la causa directa de 30 de las 76 consultas de Segurola 2580. Hoy `UMBRAL_CONFIANZA` (`src/lib/hallazgos/taxonomia.ts`) y `UMBRAL_DEDUCCION` (`src/lib/deduccion/motor.ts`) valen los dos `0.5`, y la búsqueda dirigida aplica con el mismo número. **Qué significa bajarlo:** lo que entra entre 0,50 y 0,70 **se computa igual y se marca** —el ítem lleva su confianza visible y filtrable en la planilla y aparece en «Para revisar»—, en vez de convertirse en una pregunta. El arquitecto pidió revisar un listado completo antes que contestar preguntas, y es más ruido en la planilla a cambio de mucho menos ruido en la bandeja. Lo que **no** significa: el umbral no habilita nada nuevo, sigue mandando P4 entero. Y ojo con lo que el 0,70 tapaba sin que nadie lo hubiera diseñado — ver §7 del HANDOFF, trampa del doble cómputo.
4. **Toda escritura de agente se audita:** usar `registrarAuditoria()` (`src/lib/audit.ts`) en cada mutación hecha por pipeline o agentes, con actor y diff.
5. **TDD:** el dominio puro (`src/lib/computo`, `src/lib/rubros`, `src/lib/hallazgos`) se desarrolla test-first. Nada se declara terminado sin `npm test` y `npm run build` verdes, con la salida a la vista.
6. **No tocar los originales:** los archivos subidos son inmutables; derivados (láminas separadas, anotaciones) son archivos/registros nuevos.
7. **CLAUDE.md por módulo:** cada área con reglas propias tiene su CLAUDE.md (`src/db/`, `src/lib/computo/`, `src/lib/analysis/`, `src/app/`, `tests/`). Leé el del área que vas a tocar antes de editar.
8. Secretos solo por variables de entorno (`.env.local`, nunca commiteado). `ANTHROPIC_API_KEY` habilita el provider real de análisis; sin la key, el sistema usa el provider mock determinístico (los tests SIEMPRE usan mock). Los canales de outreach declaran las suyas en `src/lib/outreach/stubs.ts` y están documentadas en `.env.example`.
9. **Next decide qué se exporta en dos clases de archivo, y no es negociable:** un `'use server'` solo exporta funciones `async`; un `src/app/api/**/route.ts` solo exporta verbos HTTP y opciones de segmento (`runtime`, `dynamic`…). Los tipos y las interfaces sí, que se borran al compilar. Cualquier otra cosa compila con `tsc`, pasa la suite y **rompe el build**; lo guarda `tests/unit/exports-de-next.test.ts`.

## Mapa del código

### Cómputo y expediente (F0 · F5)

| Área | Qué es |
|---|---|
| `src/db/` | esquema Drizzle, cliente (PGlite/Postgres), migraciones |
| `src/lib/computo/` | motor de cómputo puro: unidades, desperdicio, presentación comercial, **dos** sanity checks (piso vs. cielorraso, y `posiblesDuplicados` — el mismo elemento contado en dos láminas), `derivar.ts` (**la aritmética del plano**: superficie = ancho × largo y perímetro = 2 × (ancho + largo) de las dos cotas que la planta escribe; módulo hoja, y le gana a la medición gráfica en la cadena de respaldo), `medicion.ts` (medir el dibujo a escala: `metros = pts/72 × 0,0254 × N`, el último respaldo y el único que sale `inferido`), `unificar.ts` (dos filas del mismo elemento en dos láminas son UNA cosa, por `elemento_id`) y `tags.ts` (**módulo hoja, sin imports**: `normalizarTag` lo usan el motor y la regla de deducción, y traerlo de la regla arma un ciclo que rompe en runtime con `tsc` verde — ver HANDOFF §7.14) |
| `src/lib/rubros/` | plantillas y checklists de los **ocho** rubros (aberturas, seco, pintura, gruesa, terminaciones, sanitaria, eléctrica, demolición) + `overrides.ts`, que aplica la config del estudio a las plantillas, y `respaldo.ts` — **la cadena de respaldo**: atributo de la entidad → dato de obra que aplique (con su origen y sus fuentes) → UN hallazgo agrupado para todas las entidades a las que les falta el mismo hecho |
| `src/lib/precios/` | el precio de un ítem: `resolver.ts` (cascada pura manual → lista del estudio → índice p50 → `null`; **la IA nunca pone un precio**), `gestion.ts` (la lista de `precios_referencia`) e `import-csv.ts` |
| `src/lib/memoria/` | la memoria de obra: `armar.ts` (el único armador del estado, desde la base), `compacta.ts` (el formato que come el cruce) y `render.ts` (el `.md` que baja el arquitecto, §27) |
| `src/lib/hallazgos/` | taxonomía de huecos (§11 PRD), gate de aprobación y `target.ts` — **el único lector válido de `hallazgos.target_ref`** (`camposDelTarget()`; un `targetRef.campo` directo en un diff es un bug de retrocompat) |
| `src/lib/datos-obra/` | `persistencia.ts`: rechazar un hecho de obra que escribió el cruce. Borra la fila (la tabla no tiene estado) y recalcula, que es lo que reabre la consulta agrupada. Solo lo que escribió el sistema (`definido_por IS NULL`) |
| `src/lib/analysis/` | providers de IA (mock/Claude) en **seis** familias: rótulos y entidades (`mock.ts`, `claude.ts`, con `inventariar()` para la fase de inventario), presupuestos (`presupuesto-*.ts`), Q&A (`qa-*.ts`), búsqueda dirigida (`busqueda-*.ts`), **conteo dirigido** (`conteo-*.ts`, una llamada por planta: «¿cuántas CA01 ves y dónde?») y **cruce** (`cruce-*.ts`, una llamada por obra sobre la memoria compactada), más `prompt.ts` — puro y con tests, donde vive todo lo del prompt que se puede equivocar |
| `src/lib/pdf/` | split de PDFs, extracción de texto, raster |
| `src/lib/pipeline/` | orquestación por obra, en **cinco fases**: `procesar.ts` (upload, inventario, extracción, cruce, relectura y la medición gráfica; escribe la fase en curso en `obras.analisis_json`), `pool.ts` (`enParalelo(items, cap, fn)` — cap 4, preserva el orden y un rechazo no tira el lote), `cruce.ts` (saneo y persistencia de lo que el cruce relacionó: datos de obra, campos completados, identidades, conflictos y relecturas), `recomputar.ts` (recompute idempotente + deducciones + datos de obra + precios), `busqueda.ts` (búsqueda dirigida: lo que encuentra con confianza ≥ 0,50 **se aplica** como deducción `busqueda_dirigida` reversible; por debajo, se propone en la consulta), `conteo.ts` (conteo dirigido: relee las plantas contando las carpinterías que quedaron en una unidad supuesta y escribe el dato de obra `cantidad_abertura.<TAG>`), `marcas.ts` (lo que se dibuja sobre una lámina, compartido entre el visor y los paneles embebidos), `verificacion.ts` (doble pasada RF-306), `resumen.ts` (resumen ejecutivo), `claves.ts` (namespaces de hallazgos) |
| `src/lib/export/` | export XLSX del cómputo y planilla de carpinterías derivada |
| `src/lib/bandeja/`, `src/lib/obras/` | resolución de consultas; alta, edición y archivado de obras |
| `src/lib/auth/`, `src/lib/storage/`, `src/lib/audit.ts` | sesiones, archivos, auditoría |

### Compulsa, deducción y plataforma (F1–F4)

| Área | Qué es |
|---|---|
| `src/lib/compulsa/` | el corazón de F1: `snapshot.ts` (hash RF-701), `texto-rfq.ts` (el pedido, §13), `recortes.ts` (un PDF por ítem), `flujo.ts` (lanzar, enviar, registrar cotización, conciliar, negociar), `conciliacion.ts` (matching determinístico línea a línea), `repreguntas.ts`, `comparativa.ts` (cuadro, ranking, benchmark), `adjudicar.ts` y `orden-compra.ts` |
| `src/lib/proveedores/` | agenda (`gestion.ts`), shortlist por rubro y zona, import CSV con preview y errores por línea |
| `src/lib/outreach/` | el canal: `canal.ts` (interfaz + composición del cuerpo con adjuntos), `manual.ts` (**el único activo**), `stubs.ts` (WhatsApp/voz/mail con error de configuración honesto), `threads.ts` (lectura de hilos y banderas) |
| `src/lib/deduccion/` | motor del §11: `motor.ts` + `reglas/*.ts` (planilla↔plano, planta↔corte, continuidad, ídem tipología, cierre de cotas), `persistencia.ts` (validar/rechazar) y `memoria.ts` (el .md descargable) |
| `src/lib/indice/` | percentiles nearest-rank del índice de precios del estudio (p25/p50/p75 con `n`) |
| `src/lib/format/dinero.ts` | **módulo hoja**: plata escrita en es-AR (`$ 1.234.500,50`). Lo importan el cómputo, la compulsa y el export; vive afuera de los dos porque el cómputo no puede depender de la compulsa |
| `src/lib/negociacion/` | el motor de contraofertas: cuándo procede, qué palancas usa y cuándo escala al usuario |
| `src/lib/ahorro/` | el contador de ahorro (RF-1104), puro |
| `src/lib/plataforma/` | `roles.ts` (matriz RF-1201 y `requireAccion`), `usuarios.ts` (invitaciones, altas y bajas), `config-estudio.ts` (merge por sección), `checklists.ts`, `notificaciones.ts` (con dedup por clave) |
| `src/app/` | pantallas del workspace + API routes — mapa completo en `src/app/CLAUDE.md` |
| `tests/` | unit, integration, fixtures y golden set |
