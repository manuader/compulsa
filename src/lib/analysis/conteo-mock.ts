/**
 * Conteo dirigido determinístico, respaldado por fixtures JSON.
 *
 * Es el provider por defecto sin `ANTHROPIC_API_KEY` y **siempre** en tests. Al
 * igual que el mock de la búsqueda dirigida —y a diferencia del de Q&A y del de
 * presupuestos— **no** cae a una heurística cuando no encuentra fixture:
 * devuelve `[]`.
 *
 * Por qué no cuenta por su cuenta en `textoExtraido`: el texto de una planta
 * puede traer «CA01» tres veces y eso no significa que haya tres ventanas —una
 * puede ser la referencia, otra la nota de la carpintería y otra el índice—.
 * Contar apariciones de texto y escribir el resultado con la fuerza de un dato
 * de obra sería inventar una cantidad con provenance falsa, que es exactamente
 * lo que P4 prohíbe. Sin fixture, la carpintería queda como está: una unidad,
 * `supuesto`, con su aviso honesto en la bandeja.
 *
 * Busca `tests/fixtures/analysis/conteo/<clave>.json` con la **misma** clave que
 * el mock de láminas (`slug(documentoNombre)-p<numeroPagina>`), un nivel más
 * abajo y en carpeta propia, igual que la búsqueda: `obra-conteo-p1.json` es
 * «cuántas carpinterías ve el conteo en la planta A-01», y
 * `analysis/obra-conteo-p1.json` sigue siendo «qué ve el análisis en esa misma
 * lámina». Dos preguntas distintas sobre la misma página.
 *
 * El fixture pasa por `sanearConteo()`, igual que la salida del modelo: un
 * fixture **no puede** colar un tag que la corrida no pidió.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  sanearConteo,
  zConteoFixture,
  type ConteoFixture,
  type ConteoEncontrado,
  type ConteoProvider,
  type ObjetivoConteo,
} from './conteo-tipos';
import { claveFixture } from './tipos';

/**
 * `tests/fixtures/analysis/conteo/`, resuelto desde la raíz del repo por los
 * mismos dos motivos que `DIR_FIXTURES_ANALISIS` (ver `mock.ts`).
 */
export const DIR_FIXTURES_CONTEO = pathToFileURL(
  resolve(process.cwd(), 'tests', 'fixtures', 'analysis', 'conteo'),
);

const cache = new Map<string, ConteoFixture | null>();

function comoDirectorio(dir: URL | string): URL {
  if (typeof dir !== 'string') return dir.href.endsWith('/') ? dir : new URL(`${dir.href}/`);
  return new URL(`${pathToFileURL(resolve(dir)).href}/`);
}

function esArchivoInexistente(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOENT';
}

function parsearFixture(ruta: string, crudo: string): ConteoFixture {
  let json: unknown;
  try {
    json = JSON.parse(crudo);
  } catch (error) {
    throw new Error(
      `Fixture de conteo inválido (${ruta}): no es JSON válido — ${(error as Error).message}`,
    );
  }

  const resultado = zConteoFixture.safeParse(json);
  if (!resultado.success) {
    const detalle = resultado.error.issues
      .map((issue) => `${issue.path.join('.') || '(raíz)'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Fixture de conteo inválido (${ruta}): ${detalle}`);
  }
  return resultado.data;
}

function cargarFixture(dir: URL, clave: string): ConteoFixture | null {
  const url = new URL(`${clave}.json`, dir);
  const enCache = cache.get(url.href);
  if (enCache !== undefined) return enCache;

  let crudo: string;
  try {
    crudo = readFileSync(url, 'utf8');
  } catch (error) {
    // Solo "no existe" significa "no hay fixture" (ver `mock.ts`).
    if (!esArchivoInexistente(error)) throw error;
    cache.set(url.href, null);
    return null;
  }

  const fixture = parsearFixture(fileURLToPath(url), crudo);
  cache.set(url.href, fixture);
  return fixture;
}

/**
 * `dirFixtures` existe para los tests (y para apuntar a otro set de fixtures);
 * por defecto usa `tests/fixtures/analysis/conteo/`.
 */
export function crearProviderConteoMock(
  dirFixtures: URL | string = DIR_FIXTURES_CONTEO,
): ConteoProvider {
  const dir = comoDirectorio(dirFixtures);

  return {
    nombre: 'conteo-mock',

    async contarEnLamina(
      lamina,
      objetivos: readonly ObjetivoConteo[],
    ): Promise<ConteoEncontrado[]> {
      if (objetivos.length === 0) return [];

      const fixture = cargarFixture(
        dir,
        claveFixture(lamina.documentoNombre, lamina.numeroPagina),
      );
      if (!fixture) return [];

      // Mismo saneo que la salida del modelo: lo que la corrida no pidió no
      // entra, aunque el fixture lo traiga.
      return sanearConteo(fixture, objetivos).conteos;
    },
  };
}
