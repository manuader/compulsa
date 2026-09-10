# El sistema ya lo sabe — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que lo que el sistema ya leyó de los planos llegue al cómputo en vez de volverse una pregunta — spec: `docs/superpowers/specs/2026-09-09-el-sistema-ya-lo-sabe-design.md`. En la obra real Segurola 2580 eso significa bajar de **76 consultas a menos de 10**.

**Architecture:** Cinco cambios independientes sobre la arquitectura existente, sin piezas nuevas de infraestructura: tres constantes que se unifican, un módulo puro nuevo (`derivar.ts`) que entra a la cadena de respaldo ya existente, una pasada de conteo que copia la maquinaria de la búsqueda dirigida, y una rama del pipeline de escala que deja de abrir consulta.

**Tech Stack:** el existente, **sin dependencias nuevas** (package.json congelado).

## Global Constraints

- Todo lo vigente: es-AR voseo, provenance P1 (nada entra sin `fuentes_json` u origen declarado), auditoría en toda mutación de agente, TDD en el dominio puro, tests offline (mock SIEMPRE), `igualJson` para jsonb, regla 9 de exports de Next.
- **P4 sigue mandando con la misma fuerza:** nada sin fuente ni método entra jamás; `CAMPOS_DEDUCIBLES` (RF-506) es la única whitelist; nada estructural ni de seguridad se auto-completa; la IA **jamás** pone un precio. Lo que cambia es el **umbral**, no la regla.
- **El umbral único es `0,50`** en los tres porteros. Lo que entra por debajo de 0,70 se computa **marcado**, con su confianza visible en la planilla.
- Idempotencia sagrada: re-procesar produce cero diffs fantasma y cero filas duplicadas.
- **Ningún número del golden se ajusta para que un test pase.** Si un golden se mueve, se investiga y se reporta. Los tres casos actuales están a 0,00 %.
- Nunca `pkill`; nunca `npm run build`/`dev`/`seed` sobre el checkout principal (ahí corre el dev server del usuario); suite completa con `--maxWorkers=3` y los timeouts del `vitest.config.ts`.

## Contratos nuevos (a `src/types/domain.ts` en T1, VERBATIM)

```ts
/** Una medida derivada de otras dos que el plano acota. Ver `src/lib/computo/derivar.ts`. */
export interface DerivacionMedida {
  campo: string;                 // 'superficieM2' | 'perimetroM'
  valor: number;
  /** Los campos que se multiplicaron o sumaron, para citarlos en el método. */
  operandos: string[];
  /** Texto es-AR: "ancho 3,20 m × largo 4,10 m, acotados en la planta". */
  metodo: string;
}
```

`ORIGENES_PROPUESTOS` gana `'conteo_dirigido'`. Atributos convencionales (comentario de `domain.ts`): `ambiente` += `anchoM?`, `largoM?` (las dos cotas escritas que lo acotan).

## Valores pinneados (fuente de verdad)

- **Umbral único:** `0.5`. `UMBRAL_CONFIANZA` (`src/lib/hallazgos/taxonomia.ts:61`) y `UMBRAL_DEDUCCION` (`src/lib/deduccion/motor.ts:113`) pasan de `0.7` a `0.5`. La búsqueda dirigida aplica con `confianza >= 0.5`.
- **Derivación (redondeo a 2 con `redondear2`):**
  - `ambiente`: `superficieM2 = anchoM × largoM`; `perimetroM = 2 × (anchoM + largoM)`
  - `muro`/`tabique`: `superficieM2 = largoM × alturaM`
  - Pin: ancho 3,20 × largo 4,10 ⇒ superficie **13,12**, perímetro **14,60**.
  - Un solo operando presente, o cualquiera ≤ 0, o no finito ⇒ **no deriva nada** (array vacío).
  - El campo derivado solo se emite si **falta** en la entidad y `esCampoDeducible(tipo, campo)` lo permite.
- **Origen de lo derivado:** `deducido`, con las fuentes de la entidad que aportó los operandos.
- **Conteo dirigido:** una llamada por lámina `planta` analizada con tags pendientes, cap `MAX_LAMINAS_POR_CONTEO = 8`, acción de auditoría `conteo_llm` (provider) y `conteo_dirigido` (pipeline). Sin respuesta ⇒ el comportamiento actual queda igual (1 unidad, `supuesto`, con su aviso).
- **Escala:** `modoEscala` devuelve `'asumida'` cuando el rótulo declara escala y no se verificó. Con `'asumida'` **no se abre consulta**; la lámina se analiza y computa igual, y el ítem lleva el badge existente. `'bloqueada'` (sin escala declarada) no cambia.

## Estructura de archivos

```
src/lib/computo/derivar.ts                 T2 (nuevo, puro, hoja)
src/lib/hallazgos/taxonomia.ts             T1 (UMBRAL_CONFIANZA)
src/lib/deduccion/motor.ts                 T1 (UMBRAL_DEDUCCION)
src/lib/pipeline/busqueda.ts               T3 (aplicar, no solo proponer)
src/lib/pipeline/recomputar.ts             T2 (la derivación en la cadena)
src/lib/pipeline/procesar.ts               T4 (escala sin consulta) · T5 (fase de conteo)
src/lib/pipeline/conteo.ts                 T5 (nuevo)
src/lib/analysis/conteo-{tipos,mock,claude}.ts  T5 (nueva familia)
src/lib/analysis/claude.ts                 T6 (cotas, tipo obligatorio, etiquetas)
src/components/planilla/**                 T7 (confianza visible y filtrable)
```

---

### Tarea T1: El umbral único

**Files:** Modify `src/lib/hallazgos/taxonomia.ts:61`, `src/lib/deduccion/motor.ts:113`; Test: los tests existentes que pinnean 0,7 + uno nuevo.

**Produces:** `UMBRAL_CONFIANZA = 0.5` y `UMBRAL_DEDUCCION = 0.5`, importados por el motor, las plantillas y el recompute.

Es una tarea chica y de alto impacto: **muchos tests existentes pinnean el 0,7** y cada uno hay que mirarlo, no ajustarlo a ciegas. Un test que decía "con 0,65 no computa" ahora tiene que decir "con 0,65 computa marcado", y uno que decía "con 0,45 no computa" sigue igual.

- [ ] **Paso 1: encontrar todo lo que pinnea el umbral**

```bash
grep -rn "0\.7\|0,70\|UMBRAL_CONFIANZA\|UMBRAL_DEDUCCION" src tests | grep -v node_modules
```

- [ ] **Paso 2: test nuevo primero** (`tests/unit/computo-umbral.test.ts`)

```ts
import { describe, expect, it } from 'vitest';
import { computarObra } from '@/lib/computo/engine';
import { UMBRAL_CONFIANZA } from '@/lib/hallazgos/taxonomia';

describe('el umbral único de 0,50', () => {
  it('es 0,50 en los dos porteros', () => {
    expect(UMBRAL_CONFIANZA).toBe(0.5);
  });

  it('un dato de 0,55 computa marcado en vez de quedar afuera', () => {
    // Un tabique completo cuya confianza es 0,55: antes no emitía ítem y abría
    // `seco.baja_confianza`; ahora emite y la confianza queda a la vista.
    const entidad = {
      id: 't1', laminaId: 'l1', tipo: 'tabique' as const, nombre: 'T1',
      bbox: [0, 0, 1, 1] as [number, number, number, number],
      confianza: 0.55, estadoReforma: 'nueva' as const,
      atributos: { tipo: 'durlock', largoM: 4, alturaM: 2.6, caras: 2 },
    };
    const { items } = computarObra([entidad], 'nueva');
    const placas = items.find((i) => i.claveItem === 'seco.placas');
    expect(placas).toBeDefined();
    expect(placas?.confianza).toBeCloseTo(0.55, 5);
  });

  it('un dato de 0,45 sigue sin computar: el umbral bajó, no desapareció', () => {
    const entidad = {
      id: 't2', laminaId: 'l1', tipo: 'tabique' as const, nombre: 'T2',
      bbox: [0, 0, 1, 1] as [number, number, number, number],
      confianza: 0.45, estadoReforma: 'nueva' as const,
      atributos: { tipo: 'durlock', largoM: 4, alturaM: 2.6, caras: 2 },
    };
    const { items, hallazgos } = computarObra([entidad], 'nueva');
    expect(items.find((i) => i.claveItem === 'seco.placas')).toBeUndefined();
    expect(hallazgos.some((h) => h.clave.includes('baja_confianza'))).toBe(true);
  });
});
```

- [ ] **Paso 3: correr y verlo fallar**

Run: `./node_modules/.bin/vitest run tests/unit/computo-umbral.test.ts --maxWorkers=2`
Expected: FAIL — `expected 0.7 to be 0.5`

- [ ] **Paso 4: cambiar las dos constantes**

En `src/lib/hallazgos/taxonomia.ts:61` y `src/lib/deduccion/motor.ts:113`, de `0.7` a `0.5`, actualizando el comentario de cada una para que explique la decisión: la revisión se mudó a la planilla, así que el umbral separa «lo que no se puede sostener» de «lo que hay que mirar», no «lo que entra» de «lo que se pregunta».

- [ ] **Paso 5: revisar cada test que se movió, uno por uno**

Para cada rojo: ¿el test pinneaba el umbral (hay que actualizarlo, y el nuevo esperado tiene que **decir por qué**) o pinneaba otra cosa que se rompió (es un bug)? Escribí en el reporte cuál fue cuál. **Ningún expected del golden se toca**: si un golden se mueve, PARÁ y reportalo.

- [ ] **Paso 6: suite completa + golden + commit**

```bash
./node_modules/.bin/vitest run --maxWorkers=3 && npm run golden && npx tsc --noEmit
git add -A && git commit -m "computo: un solo umbral de confianza, y es 0,50"
```

---

### Tarea T2: La aritmética del plano

**Files:** Create `src/lib/computo/derivar.ts`, `tests/unit/computo-derivar.test.ts`; Modify `src/lib/pipeline/recomputar.ts` (la derivación entra a la cadena, antes del motor), `src/types/domain.ts` (contrato + atributos de `ambiente`).

**Interfaces:**
- Consumes: `EntidadPersistida` (`@/lib/computo/engine`), `redondear2` (`@/lib/computo/unidades`), `esCampoDeducible` (`@/lib/deduccion/motor`).
- Produces: `derivarMedidas(entidad: EntidadPersistida): DerivacionMedida[]` — puro, sin I/O, **módulo hoja**.

- [ ] **Paso 1: el test primero**

```ts
import { describe, expect, it } from 'vitest';
import { derivarMedidas } from '@/lib/computo/derivar';

const ambiente = (atributos: Record<string, unknown>) => ({
  id: 'a1', laminaId: 'l1', tipo: 'ambiente' as const, nombre: '01 Estar/Comedor',
  bbox: [0, 0, 1, 1] as [number, number, number, number],
  confianza: 0.9, estadoReforma: 'na' as const, atributos,
});

describe('derivarMedidas: las cotas que el plano escribe, multiplicadas', () => {
  it('un ambiente acotado da superficie y perímetro', () => {
    const [superficie, perimetro] = derivarMedidas(ambiente({ anchoM: 3.2, largoM: 4.1 }));
    expect(superficie).toMatchObject({ campo: 'superficieM2', valor: 13.12, operandos: ['anchoM', 'largoM'] });
    expect(perimetro).toMatchObject({ campo: 'perimetroM', valor: 14.6 });
    expect(superficie.metodo).toContain('3,20');
    expect(superficie.metodo).toContain('4,10');
  });

  it('con una sola cota no deriva nada: no se inventa la otra', () => {
    expect(derivarMedidas(ambiente({ anchoM: 3.2 }))).toEqual([]);
  });

  it('no pisa lo que la entidad ya trae', () => {
    const derivadas = derivarMedidas(ambiente({ anchoM: 3.2, largoM: 4.1, superficieM2: 13 }));
    expect(derivadas.map((d) => d.campo)).toEqual(['perimetroM']);
  });

  it('una medida en cero o negativa no es una cota: no deriva', () => {
    expect(derivarMedidas(ambiente({ anchoM: 0, largoM: 4.1 }))).toEqual([]);
    expect(derivarMedidas(ambiente({ anchoM: -3, largoM: 4.1 }))).toEqual([]);
  });

  it('un muro acotado da su superficie', () => {
    const muro = { ...ambiente({ largoM: 6, alturaM: 2.6 }), tipo: 'muro' as const, nombre: 'M1' };
    expect(derivarMedidas(muro)).toEqual([
      expect.objectContaining({ campo: 'superficieM2', valor: 15.6, operandos: ['largoM', 'alturaM'] }),
    ]);
  });

  it('un tipo que no tiene geometría derivable no deriva', () => {
    const boca = { ...ambiente({ anchoM: 1, largoM: 1 }), tipo: 'boca' as const, nombre: 'B1' };
    expect(derivarMedidas(boca)).toEqual([]);
  });
});
```

- [ ] **Paso 2: correr y verlo fallar**

Run: `./node_modules/.bin/vitest run tests/unit/computo-derivar.test.ts --maxWorkers=2`
Expected: FAIL — `Cannot find module '@/lib/computo/derivar'`

- [ ] **Paso 3: escribir `derivar.ts`**

Módulo **hoja**: solo importa tipos, `redondear2` y `esCampoDeducible`. Una tabla por tipo de entidad que declara qué campo se deriva de qué operandos y con qué fórmula; el resto es el recorrido. La cabecera del archivo tiene que explicar **por qué no se mide el bbox**: el recuadro de un `ambiente` puede ser el del rótulo del local y no el del local, y un número plausible y equivocado es la peor clase de error (ya mordió dos veces en este repo). Un número escrito en el plano no tiene esa ambigüedad.

- [ ] **Paso 4: verde**

Run: `./node_modules/.bin/vitest run tests/unit/computo-derivar.test.ts --maxWorkers=2`
Expected: PASS 6/6

- [ ] **Paso 5: enchufarlo a la cadena de respaldo**

En `recomputarObra` (`src/lib/pipeline/recomputar.ts`), la derivación corre **antes** de `computarObraConPlantillas` y **después** de la unificación, sobre una copia de la entidad, aportando el campo al mapa de orígenes como `deducido` y sumando las fuentes de la entidad al ítem. Orden de la cadena, de más fuerte a más débil: atributo explícito → **derivación** → dato de obra → medición gráfica → consulta.

- [ ] **Paso 6: test de integración**

`tests/integration/derivacion.test.ts`: un ambiente con `anchoM` y `largoM` y sin superficie ⇒ `pintura.latex_paredes` computa, el ítem sale `deducido`, cita la lámina del ambiente, y **no** hay consulta `pintura.superficie_ambiente.*`.

- [ ] **Paso 7: suite + golden + commit**

---

### Tarea T3: La búsqueda aplica, no solo propone

**Files:** Modify `src/lib/pipeline/busqueda.ts`; Test: `tests/integration/busqueda.test.ts` (extender).

**Interfaces:**
- Consumes: `UMBRAL_CONFIANZA` de T1.

Hoy `buscarDatosFaltantes` escribe **solo** `valor_propuesto_json` y el dato entra cuando el arquitecto confirma. Pasa a: si `confianza >= 0.5`, **aplicar** — escribir el atributo en la entidad como hace `validarDeduccion`, cerrar la consulta con la respuesta automática y auditarlo. Abajo de 0,50 sigue proponiendo como hoy.

**Ojo con dos cosas que ya rompieron antes:** una consulta multi-campo se responde **entera o no se responde** (cerrarla con la mitad de los campos pierde el dato para siempre), y un hallazgo cerrado por el sistema tiene que quedar con `resuelto_por = null` para que el recompute pueda reabrirlo si el dato se cae.

- [ ] **Paso 1: el test primero** — con el fixture de búsqueda existente, una consulta cuyo dato viene con 0,85: el atributo queda escrito en la entidad, la consulta queda `respondida` con `resuelto_por` nulo, el ítem se computa, y hay una fila de auditoría. Un segundo caso con 0,40: sigue siendo propuesta y la consulta sigue abierta.
- [ ] **Paso 2: correr y verlo fallar**
- [ ] **Paso 3: implementar** (reusar el camino de escritura de `validarDeduccion`, no escribir uno nuevo)
- [ ] **Paso 4: verde + idempotencia** — aplicar dos veces la misma búsqueda ⇒ cero diffs fantasma
- [ ] **Paso 5: suite + commit**

---

### Tarea T4: La escala declarada no pregunta

**Files:** Modify `src/lib/pipeline/procesar.ts:2219` (rama `'asumida'`); Test: `tests/integration/pipeline.test.ts` (el pin de escala asumida).

Con `modoEscala === 'asumida'` la lámina ya se analiza y computa; lo único que sobra es la consulta. Se saca la llamada a `upsertHallazgoEscala(..., 'asumida', ...)` y **se cierra la que haya quedado abierta de corridas anteriores** (con la respuesta automática, para que el recompute pueda reabrirla si el rótulo cambia).

`'bloqueada'` (sin escala declarada) **no se toca**: sigue abriendo consulta bloqueante (RF-201).

- [ ] **Paso 1: test primero** — una lámina con rótulo `1:50` no verificado ⇒ `estado_analisis: 'analizada'`, ítems computados con el badge de escala asumida, y **cero** hallazgos con clave `escala.*`. Una lámina sin escala declarada ⇒ sigue bloqueada con su consulta.
- [ ] **Paso 2: correr y verlo fallar** (hoy hay 1 hallazgo de escala)
- [ ] **Paso 3: implementar**
- [ ] **Paso 4: verde**
- [ ] **Paso 5: suite + commit**

---

### Tarea T5: La pasada de conteo dirigido

**Files:** Create `src/lib/analysis/conteo-{tipos,mock,claude}.ts`, `src/lib/pipeline/conteo.ts`, `tests/unit/conteo-tipos.test.ts`, `tests/integration/conteo.test.ts`, `tests/fixtures/analysis/conteo/`; Modify `src/lib/pipeline/procesar.ts` (la fase), `src/types/domain.ts` (`'conteo_dirigido'` en `ORIGENES_PROPUESTOS`).

**Espejar `busqueda-{tipos,mock,claude}.ts` exactamente**: cable laxo con valores string, saneo puro que filtra a lo que se pidió y cuenta los descartes, mock por fixture sin heurística, `messages.parse` con auditoría de tokens. Toda la lógica falible vive en `conteo-tipos.ts`, que sí tiene tests; `conteo-claude.ts` queda fino y sin tests (los tests no usan red).

`contarEnPlantas(obraId, deps)`: junta los tags con cantidad supuesta, elige las láminas `planta` analizadas (cap 8), pregunta *«¿cuántas CA01 ves y dónde?»*, y escribe la cantidad con origen `deducido` citando la planta. Sin respuesta, no toca nada.

- [ ] **Paso 1: los pins del saneo** — un tag que no se pidió se descarta y se cuenta; un conteo negativo o no entero se descarta; una lámina que no resuelve se descarta.
- [ ] **Paso 2: rojo → implementar `conteo-tipos.ts` → verde**
- [ ] **Paso 3: mock + fixture**
- [ ] **Paso 4: `conteo.ts` + la fase en `procesar.ts`** (después de la relectura, antes del recompute final)
- [ ] **Paso 5: integración** — obra con planilla + planta: la cantidad sale de la planta, el ítem es `deducido`, y **no** hay consulta `aberturas.cantidad_planilla.*`. Sin fixture de conteo ⇒ el comportamiento de hoy, intacto.
- [ ] **Paso 6: suite + commit**

---

### Tarea T6: El prompt: cotas, tipo obligatorio y etiquetas

**Files:** Modify `src/lib/analysis/claude.ts` (SISTEMA), `src/types/domain.ts` (comentario de atributos), `tests/fixtures/analysis/**` (fixtures que ejerciten lo nuevo).

Tres cambios al prompt de extracción, todos aditivos — **nada de lo que ya pide se saca ni se debilita**:

1. **Cotas de ambiente:** para cada `ambiente`, devolver `anchoM` y `largoM` **si el plano los acota**, leyendo el número escrito. Si no están acotados, ausentes (P4: no se estiman).
2. **`tipo` obligatorio** en `boca`, `accesorio` y `tramo`: clasificar por la referencia de la lámina y por el nombre del elemento. «Toma horno» es `toma`, «Tablero seccional» es `tablero`, «Boca teléfono» es `datos`. Lo que no cae claro en ninguna categoría se deja ausente — un «Extractor» es una pregunta legítima.
3. **Etiquetas de carpintería en plantas:** cada carpintería dibujada en una planta se devuelve como entidad `abertura` con su tag (`CA01`, `PP02`), aunque sus medidas estén en la planilla.

**Trampa documentada (tests/CLAUDE.md regla 6):** un fixture puede tapar que algo no funciona en producción, y ya pasó dos veces en este repo. Los fixtures nuevos tienen que describir lo que **el prompt puede producir**, no lo que al test le conviene.

- [ ] **Paso 1: pins de `prompt.ts`** para lo que sea puro y testeable
- [ ] **Paso 2: actualizar el SISTEMA**
- [ ] **Paso 3: fixtures** que ejerciten un ambiente acotado, una boca con tipo clasificado y una abertura etiquetada en planta
- [ ] **Paso 4: suite + commit**

---

### Tarea T7: La confianza, visible en la planilla

**Files:** Modify `src/components/planilla/**`, `src/app/obras/[obraId]/computo/page.tsx`; Test: los tests puros de la planilla.

Con el umbral en 0,50 entra más al cómputo, y la revisión se mudó acá: la confianza tiene que ser **visible y filtrable**, no un dato escondido. La columna ya existe; falta que lo bajo de 0,70 se vea de un vistazo (un badge, no solo el número) y que el filtro de origen tenga un compañero por confianza. El texto le dice al arquitecto qué hacer, no qué pasó adentro.

- [ ] **Paso 1: pins del helper puro** que decide el badge (≥0,70 normal; 0,50–0,69 «revisar»)
- [ ] **Paso 2: rojo → implementar → verde**
- [ ] **Paso 3: `npm run build` en worktree** (esta tarea es la que rompe builds)
- [ ] **Paso 4: suite + commit**

---

### Tarea T8: Cierre — golden, docs y la prueba real

**Files:** Create `tests/golden/obra-acotada/**`; Modify `docs/HANDOFF.md`, `CLAUDE.md`, `src/lib/analysis/CLAUDE.md`, `docs/SESSION-2026-09-09-*.md`, `handoffs/HANDOFF-2026-09-09-*.md`.

- [ ] **Golden nuevo** `obra-acotada`: una planta con ambientes **acotados** (ancho y largo escritos) y sin superficie declarada. El expected prueba la derivación de punta a punta: superficies y perímetros calculados, ítems de pintura y terminaciones con origen `deducido`, y **cero** consultas de superficie.
- [ ] **Los tres goldens existentes siguen a 0,00 %.** Si uno se mueve, se investiga y se reporta; no se ajusta.
- [ ] **Docs**: el mapa del código con `derivar.ts` y `conteo.ts`, la sexta familia de análisis, el umbral único explicado en la regla 3 del CLAUDE.md raíz, y el HANDOFF con las trampas de esta ola.
- [ ] **Gate final**: suite completa sin rojos, `npm run golden` 4 casos, `npm run build` verde.
- [ ] **La prueba que ninguna suite da:** re-analizar Segurola 2580 con la API key del usuario y **contar las consultas**. Hoy son 76; el objetivo del spec es menos de 10. Reportar el número real y el desglose por categoría, que es lo único que dice si esta ola sirvió.

## Auto-revisión del plan

- **Cobertura del spec:** §3.1 umbral ⇒ T1 · §3.2 aritmética ⇒ T2 · §3.3 tipo ⇒ T6 · §3.4 cantidades ⇒ T5 (conteo) + T6 (prompt) · §3.5 escala ⇒ T4 · §5 riesgo «ruido en la planilla» ⇒ T7 · §6 criterios 1–6 ⇒ T2/T6/T3/T1/T4/T8 · criterio 7 (la prueba real) ⇒ T8.
- **Orden y paralelismo:** T1 va **primero y sola** (mueve el suelo de todos los tests). Después T2, T3, T4, T5, T6 pueden ir en paralelo: paths disjuntos salvo `procesar.ts`, que tocan T4 (rama de escala) y T5 (fase de conteo) — **van una después de la otra**, T4 primero por ser la más chica. T7 después de T1. T8 al final.
- **Tipos consistentes:** `DerivacionMedida` nace en T1/T2 y solo la consume T2; `UMBRAL_CONFIANZA` es el nombre existente y no se renombra; `'conteo_dirigido'` se agrega a la lista existente `ORIGENES_PROPUESTOS`.
- **Riesgo principal:** T1 mueve muchos tests a la vez y la tentación es actualizarlos en masa. El plan lo prohíbe explícitamente: cada rojo se mira y se justifica, y el golden no se toca.

---

### Tarea T9: El detector de duplicados que el umbral hacía por accidente

**Files:** Modify `src/lib/computo/sanity.ts`, `tests/unit/sanity.test.ts`.

**Por qué existe:** bajar el umbral a 0,50 (T1) destapó que el 0,70 venía funcionando, sin haberse diseñado así, como detector de fallas de la unificación: cuando el cruce no reconoce que dos láminas hablan del mismo elemento, la deducción de continuidad quedaba abajo del umbral y el arquitecto recibía una consulta. Ahora entra, y el expediente computa **52 m² donde van 26**, en silencio. La unificación por `elemento_id` sigue siendo el arreglo de fondo; esto es la red para cuando el cruce no la logra.

**Produces:** un sanity check nuevo, no bloqueante, que emite `inconsistencia` cuando dos o más entidades del **mismo tipo y mismo nombre** viven en láminas distintas **sin** compartir `elemento_id` y las dos computaron. Es exactamente el caso que la unificación tenía que haber juntado.

- [ ] **Paso 1: el test primero** — dos `tabique` llamados `T1` en dos láminas, sin `elemento_id`, los dos con medidas ⇒ un hallazgo `sanity.posible_duplicado.tabique.T1`, `bloqueante: false`, que nombra las dos láminas y dice que el cómputo puede estar contando dos veces la misma cosa. Con `elemento_id` compartido ⇒ ningún hallazgo (la unificación hizo su trabajo). Un solo `T1` ⇒ ningún hallazgo.
- [ ] **Paso 2: correr y verlo fallar**
- [ ] **Paso 3: implementar** siguiendo el patrón de los sanity checks existentes del archivo
- [ ] **Paso 4: verde + suite + golden** (los goldens no deberían moverse: sus fixtures no tienen duplicados sin unificar; si alguno se mueve, PARÁ y reportalo)
- [ ] **Paso 5: commit**
