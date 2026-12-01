# Sesión 2026-08-26 — La planilla lista, no dibuja: dedup de aberturas

**Rama:** `claude/cool-fermi-c238fc` · **Tema:** error de precisión real — con la deducción integrada (P6), la misma abertura aparece como entidad en la planta Y en la planilla de carpinterías, y `aberturas.V2` salía con `cantNeta = 2` para una obra con una sola V2. El corralón cotizaría el doble. Estaba pinneado a propósito en `deducciones.test.ts` (`toBe(2)`) para dejarlo a la vista.

## La decisión: criterio de deduplicación

**Una planilla de carpinterías lista la tipología, no dibuja una carpintería nueva.** De ahí sale la regla, en `contarCarpinterias()` (`src/lib/rubros/aberturas.ts`):

- `cantNeta` cuenta solo las entidades de láminas **que dibujan** (planta, corte, vista, detalle, `otra`, o tipo desconocido/`null`).
- Las filas de planilla **no suman unidades**, pero sí aportan **provenance** (el ítem cita las dos láminas, P1) y **confianza** (la peor lectura del grupo, como siempre).
- Si el tag **solo** aparece en planillas, cuenta **1** — la lista dice que la carpintería existe; dos planillas que listan el mismo tag siguen siendo una carpintería, no dos.
- El retiro (`aberturas.retiro.<tag>`) usa la misma cuenta.

Esto refina el criterio obvio ("contar una vez por tag si una lámina es planilla"): dos V2 dibujadas en dos plantas (PB y PA) son **dos** ventanas y se siguen contando las dos; solo la planilla queda excluida de la cuenta.

## El mecanismo: `tipoLamina` en `EntidadPersistida`

El engine no sabía de qué tipo de lámina salió cada entidad. En vez de cambiar la firma de `PlantillaRubro.computar` (mapa aparte → plumbing en 4 plantillas y sus tests), se agregó un campo **opcional** al tipo que ya modela "entidad + contexto de persistencia":

```ts
export type EntidadPersistida = EntidadDetectada & {
  id: string;
  laminaId: string;
  tipoLamina?: TipoLamina | null; // ausente/null = lámina que dibuja
};
```

`comoEntidadPersistida(fila, tipoPorLamina?)` acepta ahora el mapa `laminaId → tipo` y lo pueblan los **tres caminos que computan**:

| Camino | De dónde sale el mapa |
|---|---|
| `recomputarObra` (`pipeline/recomputar.ts`) | `laminasResumen()` — ya se cargaba para el motor de deducción |
| `persistirResumen` (`pipeline/resumen.ts`) | `filasLaminas`, que ya estaba en el `Promise.all` |
| `verificarComputo` (`pipeline/verificacion.ts`) | se agregó `tipo` al select de `segundaLectura` — sin esto la verificación acusaría un desvío inventado contra el cómputo deduplicado |

El route de planilla-carpinterías (`app/api/.../planilla-carpinterias/route.ts`) **no** lo pasa a propósito: lista campos entidad por entidad, no computa cantidades (comentado en el código).

Ausente el campo, todo se comporta como antes — los ~30 tests unitarios previos de rubros no se tocaron y pasan sin cambios.

## TDD, con el rojo a la vista

1. **RED unit:** 5 tests nuevos en `tests/unit/rubro-aberturas.test.ts` (describe "la planilla lista, no dibuja"): planta+planilla=1, dos dibujadas+planilla=2, solo-planillas=1, tipo desconocido cuenta como dibujada, retiro deduplicado. Fallaron los 5 con `expected 1, received 2`.
2. **GREEN unit:** campo en `engine.ts` + `contarCarpinterias()` en la plantilla. 14/14.
3. **RED integración:** el pin de `deducciones.test.ts` pasó de `toBe(2)` a `toBe(1)` (más un assert nuevo de `cantNeta` en el test de validación). Falló con `expected 2 to be 1` — el gap era el cableado.
4. **GREEN integración:** los tres `comoEntidadPersistida` cableados; el test "el dato validado sobrevive a un reanálisis de la lámina" pasa con `cantNeta = 1` de punta a punta (pipeline real → recompute → plantilla).

## Verificación (máquina quieta, trampa §7 del general)

- `npx vitest run --hookTimeout=120000`: **890/891** en la corrida completa; el único fallo (`flujo-compulsa.test.ts`, timeout 5 s, F1/seco — no toca este cambio) pasó **11/11 en 19 s** corrido solo: falso rojo por contención (había otra sesión corriendo su suite en `.worktrees/p11` con load average > 700).
- `npm run golden`: **VERDE, 0,00 %** en los 4 rubros — obra-demo tiene la planilla vacía, así que el fix no mueve el golden (el único fixture con planilla poblada es `casa-deduccion`, exclusivo de `deducciones.test.ts`).
- `npx tsc --noEmit`: limpio. `npm run build`: verde (ver handoff).

## Evaluación: ¿fix general o solo aberturas?

**Solo aberturas por ahora, y no por pereza.** El mismo problema de clase existe para tabiques/muros/ambientes en planta+corte: `seco.ts` suma m² por entidad, y el propio fixture `casa-deduccion` lo demuestra — si el arquitecto valida las deducciones de continuidad *de ida y de vuelta* sobre T1 (alturaM en A-01 **y** largoM en A-02), las dos entidades T1 quedan computables y `seco.placas` daría 52 m² en vez de 26. Es alcanzable desde la bandeja con dos clicks.

Pero la semántica es distinta y es **decisión de producto, no de código**:

- Acá no hay una lámina que "lista": la planta y el corte **dibujan** las dos. Hay que elegir representación primaria.
- Hoy el faltante de la representación secundaria es bloqueante (pinneado: `gateDe('seco').bloqueantes = 1` tras validar solo alturaM) y es exactamente el hueco que la deducción "de vuelta" ofrece llenar — deducciones que el header de `deducciones.test.ts` defiende como legítimas. Deduplicar cambia ese contrato.
- La contradicción entre representaciones ya la avisa la regla `continuidad` (`deduccion.continuidad.<nombre>.<campo>`); el fix futuro debe apoyarse en eso, no duplicar el aviso.

Quedó **chip de tarea** con todo el contexto ("Deduplicar elementos planta+corte en seco/gruesa/pintura") y nota en `src/lib/computo/CLAUDE.md`. Probablemente sea parte del motor de reglas §11 (F2).

## Archivos tocados

`src/lib/computo/engine.ts` (tipo), `src/lib/rubros/aberturas.ts` (regla), `src/lib/pipeline/{recomputar,resumen,verificacion}.ts` (cableado), `src/app/api/obras/[obraId]/planilla-carpinterias/route.ts` (firma), `src/lib/computo/CLAUDE.md` (regla nueva), `tests/unit/rubro-aberturas.test.ts` (+5), `tests/integration/deducciones.test.ts` (pins 2→1).
