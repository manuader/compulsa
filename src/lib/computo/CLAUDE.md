# CLAUDE.md — src/lib/computo (y hermanos rubros/, hallazgos/)

El corazón del producto: motor de cómputo **puro** (sin I/O, sin DB, sin fetch). Recibe entidades + plantilla de rubro + tipo de obra; devuelve ítems de cómputo e hallazgos. Todo determinístico y testeable sin mocks.

## Principios que el código tiene que hacer cumplir (PRD §2 y §12)

- **P2 — cantidad neta ≠ cantidad de compra.** Cada ítem lleva: `cantNeta` (lo que la obra necesita), `desperdicioPct` (default por material, configurable), `cantCompra` (redondeada HACIA ARRIBA a presentación comercial). `cantCompra = ceilAPresentacion(cantNeta * (1 + desperdicioPct/100))`. Nunca redondear hacia abajo; nunca computar compra sin desperdicio.
- **P3/P4 — taxonomía estricta (§11):** todo dato requerido por el checklist de un rubro cae en exactamente una clase: `explicito` | `deducible` | `supuesto` | `existente` | `faltante`. Lo no resuelto genera un hallazgo, jamás un valor inventado. Confianza < 0.7 degrada a consulta (regla de oro b).
- **Reforma:** entidades con `estadoReforma: 'existente'` **no se computan**; `'demoler'` computa solo demolición/retiro; `'nueva'` computa completo.
- **Estructural/seguridad (RF-506):** cualquier dato de esa índole va a hallazgo `"consultar profesional competente"`, nunca a auto-cómputo.
- **Una lámina que lista no suma unidades:** `EntidadPersistida.tipoLamina` (opcional; lo puebla quien lee de la base) le dice a la plantilla de qué tipo de lámina salió la entidad. Aberturas cuenta unidades solo sobre láminas que dibujan — la fila de una planilla de carpinterías es la misma abertura que la planta dibujó, no una más (`contarCarpinterias` en `rubros/aberturas.ts`). Quien llame a `computarObra` desde un camino nuevo tiene que poblar `tipoLamina` (ver `comoEntidadPersistida`), o el cómputo vuelve a contar doble. Pendiente conocido: el mismo problema existe para tabiques/ambientes planta+corte (ver deuda en el handoff).

## Estructura

- `unidades.ts` — conversiones y formateo (m, m², ml, l, kg, u). Redondeos SIEMPRE con 2 decimales para netos; enteros para unidades de compra.
- `presentacion.ts` — `ceilAPresentacion(cantidad, presentacion)`: placas (2,88 m² la placa 1,20×2,40), latas de pintura (1/4/10/20 L, greedy de mayor a menor), barras (unidad), bolsas, u.
- `engine.ts` — `computarRubro(entidades, plantilla, tipoObra): { items, hallazgos }`. Es la única entrada pública del motor.
- `sanity.ts` — verificaciones cruzadas. En F0 hay una: m² de piso ≈ m² de cielorraso del mismo ambiente (±10%). Devuelve hallazgos tipo `inconsistencia`, no excepciones. Pendiente para F1: `ml zócalo ≈ perímetro − vanos` (PRD §12) — no está implementada, no la des por hecha.
- `../rubros/` — datos por rubro: plantilla (qué se computa y cómo) + checklist de completitud (qué debe estar documentado). Los checklists son **datos editables**, no lógica: agregás un campo al checklist, no un `if` al engine.
- `../hallazgos/` — `clasificarHueco()` (taxonomía §11) y `puedeAprobarRubro()` (RF-404: false si hay hallazgos abiertos bloqueantes del rubro).

## Reglas de trabajo

1. **Test-first, sin excepciones.** Cada regla de negocio nueva entra con su test con números concretos (ej.: 10 m² de tabique con 10% desperdicio → 11 m² → 4 placas). Los tests de este módulo no tocan DB ni fs.
2. Cada ítem que produce el engine lleva `fuentes` (heredadas de las entidades de origen) y `origen`. Un ítem sin fuentes rompe el contrato — hay un test que lo garantiza; no lo borres.
3. Los defaults de desperdicio viven en la plantilla del rubro (cerámicos 10%, placas 10–15%, pintura por rendimiento y manos, hierro por despiece) — nunca hardcodeados en el engine.
4. Agregar un rubro nuevo = agregar un archivo en `rubros/` + fixtures + tests. El engine no se toca.
