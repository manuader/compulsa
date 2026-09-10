/**
 * La prueba que ninguna suite da: re-analizar una obra real y **contar las
 * consultas**.
 *
 * Es el criterio de aceptación 7 de «el sistema ya lo sabe»
 * (`docs/superpowers/specs/2026-09-09-el-sistema-ya-lo-sabe-design.md`). El
 * diagnóstico de la ola salió de mirar la bandeja de **Segurola 2580** —25
 * láminas, **76 consultas**, un cómputo con 6 ítems en un solo rubro— y el
 * objetivo es **menos de 10**. Ningún golden puede decir si eso se cumplió: el
 * golden mide el motor con fixtures, y lo que la ola cambió es qué hace el
 * sistema con lo que el **modelo de verdad** lee de un plano de verdad.
 *
 * ```bash
 * npm run segurola -- <ruta-al-pdf>
 * ```
 *
 * ## Lo que hace, y lo que NO hace
 *
 * Monta una PGlite **en memoria** y un storage temporal, igual que el harness
 * del golden: no toca `data/pglite/` ni `data/uploads/`, así que correrlo no
 * ensucia el entorno del usuario ni le duplica la obra en la app. Sube el PDF,
 * corre `procesarDocumento` entero (las cinco fases, con la relectura y el
 * conteo adentro) y al final imprime **el desglose de consultas abiertas por
 * categoría**, que es el único número que importa, más el cómputo por rubro y
 * el consumo de tokens que quedó auditado.
 *
 * Nada se persiste: cuando el proceso termina, la base se fue.
 *
 * ## Cuesta plata, y por eso lo pide explícito
 *
 * Sin `ANTHROPIC_API_KEY` **no corre**: falla con el nombre de la variable que
 * falta, que es la regla del repo para todo servicio externo. Con la key,
 * gasta: una llamada de inventario y una de extracción por lámina, una de
 * cruce sobre la obra entera (la más cara), hasta 8 de búsqueda dirigida y
 * hasta 8 de conteo. Sobre 25 láminas son del orden de **60 llamadas**.
 *
 * Para verificar que el camino funciona sin gastar un peso:
 *
 * ```bash
 * COMPULSA_PROVIDER=mock npm run segurola -- tests/fixtures/pdfs/obra-acotada.pdf
 * ```
 *
 * El mock lee los fixtures por `slug(documentoNombre)-p<página>`, así que sobre
 * un PDF sin fixture devuelve rótulos vacíos: sirve para probar el script, no
 * para medir nada. Ojo con un detalle de esa corrida: el fixture del **cruce**
 * se resuelve por `slug(nombreObra)` y la obra de acá se llama siempre «Segurola
 * 2580», así que ningún PDF de fixture recibe su cruce y `obra-conjunta.pdf`
 * —que depende de él para la altura de local— sale con tres consultas que en el
 * golden no tiene. No es un fallo del script.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { and, eq, sql } from 'drizzle-orm';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';

import * as schema from '@/db/schema';
import { resetDb, setDbForTests, type Db } from '@/db/client';
import type { StorageAdapter } from '@/lib/storage/index';
import {
  auditoria,
  computoItems,
  estudios,
  hallazgos,
  laminas,
  obras,
  usuarios,
} from '@/db/schema';
import { crearProviderMock, getAnalysisProvider } from '@/lib/analysis/index';
import { crearProviderBusquedaMock } from '@/lib/analysis/busqueda-mock';
import { crearProviderConteoMock } from '@/lib/analysis/conteo-mock';
import { crearProviderCruceMock } from '@/lib/analysis/cruce-mock';
import { buscarDatosFaltantes } from '@/lib/pipeline/busqueda';
import { contarEnPlantas } from '@/lib/pipeline/conteo';
import { procesarDocumento, subirDocumento } from '@/lib/pipeline/procesar';
import { crearStorageLocal } from '@/lib/storage/local';

/** La obra del reclamo, y el número contra el que se compara. */
const CONSULTAS_ANTES = 76;
/** El objetivo del spec (§6, criterio 7). */
const OBJETIVO = 10;

/**
 * La categoría de una consulta, para el desglose.
 *
 * Es el mismo agrupamiento con el que se leyó la bandeja original: los dos
 * primeros segmentos de la clave, que es donde vive el rubro y el tipo de hueco
 * (`pintura.superficie_ambiente.Estar` ⇒ `pintura.superficie_ambiente`). El
 * tercer segmento es el nombre de la entidad y es justamente lo que hace que
 * seis consultas idénticas se vean como seis.
 */
export function categoriaDeConsulta(clave: string): string {
  const partes = clave.split('.');
  return partes.length <= 2 ? clave : partes.slice(0, 2).join('.');
}

/** `[categoría, cuántas]`, de más a menos y con la clave como desempate. */
export function desglosarConsultas(claves: readonly string[]): [string, number][] {
  const cuenta = new Map<string, number>();
  for (const clave of claves) {
    const categoria = categoriaDeConsulta(clave);
    cuenta.set(categoria, (cuenta.get(categoria) ?? 0) + 1);
  }
  return [...cuenta.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
}

/** Una base en memoria con el esquema migrado. No toca `data/pglite/`. */
async function baseEnMemoria(): Promise<Db> {
  const db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder: path.join(process.cwd(), 'drizzle') });
  return db as unknown as Db;
}

async function main(): Promise<void> {
  const ruta = process.argv[2];
  if (!ruta) {
    throw new Error(
      'Falta la ruta al PDF: npm run segurola -- data/uploads/.../original.pdf\n' +
        'El archivo se lee, no se toca.',
    );
  }

  const conMock = process.env.COMPULSA_PROVIDER === 'mock';
  if (!conMock && !process.env.ANTHROPIC_API_KEY) {
    throw new Error(
      'Falta ANTHROPIC_API_KEY: esta prueba mide al modelo real, no al mock.\n' +
        'Para verificar el camino sin gastar: COMPULSA_PROVIDER=mock npm run segurola -- <pdf>',
    );
  }
  // `getAnalysisProvider()` devuelve el mock bajo NODE_ENV=test; acá no lo
  // estamos, así que con la key da Claude. Se elige explícito igual: un script
  // que gasta plata no puede depender de una variable de entorno implícita.
  const provider = conMock ? crearProviderMock() : getAnalysisProvider();

  /**
   * Con `--mock` hay que apagar **las seis familias**, no solo la de láminas.
   *
   * Las otras tres —cruce, búsqueda dirigida y conteo— no se inyectan por
   * default: sus `get*Provider()` miran `ANTHROPIC_API_KEY` y devuelven el
   * provider real. O sea que `COMPULSA_PROVIDER=mock` en un shell con la key
   * exportada —justo el que arma la instrucción de arriba— cobraba **hasta 17
   * llamadas**: 1 del cruce (la más cara del pipeline), 8 de búsqueda y 8 de
   * conteo. La frase «sin gastar un peso» estaba escrita en tres lugares y era
   * condicionalmente falsa.
   */
  const mocks = conMock
    ? {
        cruce: crearProviderCruceMock(),
        buscar: (obraId: string, deps: { db: Db; storage: StorageAdapter }) =>
          buscarDatosFaltantes(obraId, { ...deps, provider: crearProviderBusquedaMock() }),
        contar: (obraId: string, deps: { db: Db; storage: StorageAdapter }) =>
          contarEnPlantas(obraId, { ...deps, provider: crearProviderConteoMock() }),
      }
    : {};

  const bytes = await readFile(path.resolve(process.cwd(), ruta));
  const db = await baseEnMemoria();
  setDbForTests(db);
  const raizStorage = await mkdtemp(path.join(tmpdir(), 'compulsa-segurola-'));
  const storage = crearStorageLocal(raizStorage);

  try {
    const [estudio] = await db.insert(estudios).values({ nombre: 'Estudio de prueba' }).returning();
    const [usuario] = await db
      .insert(usuarios)
      .values({
        estudioId: estudio.id,
        email: 'prueba@compulsa.ar',
        nombre: 'Prueba',
        passwordHash: 'sin-login',
        rol: 'titular',
      })
      .returning();
    const [obra] = await db
      .insert(obras)
      .values({ estudioId: estudio.id, nombre: 'Segurola 2580', zona: 'CABA', tipo: 'nueva' })
      .returning();

    const archivo = new File([new Uint8Array(bytes)], path.basename(ruta), {
      type: 'application/pdf',
    });

    console.log(`Provider: ${conMock ? 'mock (no mide nada, solo prueba el camino)' : 'Claude'}`);
    console.log(`PDF: ${ruta} (${bytes.length} bytes)`);
    console.log('Procesando… (las cinco fases, con relectura y conteo)');
    const arranque = Date.now();

    const documento = await subirDocumento(db, storage, obra.id, usuario.id, archivo);
    await procesarDocumento(documento.id, { db, storage, provider, ...mocks });

    const segundos = Math.round((Date.now() - arranque) / 1000);

    const lams = await db.select().from(laminas).where(eq(laminas.obraId, obra.id));
    const abiertas = await db
      .select({ clave: hallazgos.clave, bloqueante: hallazgos.bloqueante })
      .from(hallazgos)
      .where(and(eq(hallazgos.obraId, obra.id), eq(hallazgos.estado, 'abierto')))
      .orderBy(hallazgos.clave);
    const items = await db
      .select({ rubro: computoItems.rubro, claveItem: computoItems.claveItem })
      .from(computoItems)
      .where(and(eq(computoItems.obraId, obra.id), eq(computoItems.estado, 'activo')));
    const llamadas = await db
      .select({ accion: auditoria.accion, cuantas: sql<number>`count(*)::int` })
      .from(auditoria)
      .where(and(eq(auditoria.obraId, obra.id), sql`${auditoria.accion} like '%\\_llm'`))
      .groupBy(auditoria.accion);

    const porEstado = new Map<string, number>();
    for (const l of lams) porEstado.set(l.estadoAnalisis, (porEstado.get(l.estadoAnalisis) ?? 0) + 1);
    const porRubro = new Map<string, number>();
    for (const i of items) porRubro.set(i.rubro, (porRubro.get(i.rubro) ?? 0) + 1);

    console.log('');
    console.log(`Listo en ${segundos} s.`);
    console.log(
      `Láminas: ${lams.length} — ` +
        [...porEstado.entries()].map(([e, n]) => `${n} ${e}`).join(', '),
    );
    console.log('');
    console.log(`CONSULTAS ABIERTAS: ${abiertas.length}   (antes de la ola: ${CONSULTAS_ANTES} · objetivo: < ${OBJETIVO})`);
    const bloqueantes = abiertas.filter((h) => h.bloqueante).length;
    console.log(`  de las cuales bloqueantes: ${bloqueantes}`);
    console.log('');
    console.log('  Desglose por categoría:');
    for (const [categoria, cuantas] of desglosarConsultas(abiertas.map((h) => h.clave))) {
      console.log(`    ${String(cuantas).padStart(4)}  ${categoria}`);
    }
    if (abiertas.length > 0) {
      console.log('');
      console.log('  Las claves, una por línea:');
      for (const h of abiertas) console.log(`    · ${h.clave}${h.bloqueante ? '  (bloqueante)' : ''}`);
    }

    console.log('');
    console.log(`CÓMPUTO: ${items.length} ítems en ${porRubro.size} rubros`);
    for (const [rubro, cuantos] of [...porRubro.entries()].sort()) {
      console.log(`    ${String(cuantos).padStart(4)}  ${rubro}`);
    }

    console.log('');
    console.log('LLAMADAS AL MODELO (auditoría):');
    if (llamadas.length === 0) {
      console.log('    ninguna (el mock no sale a la red, y por eso no audita tokens)');
    }
    for (const fila of llamadas.sort((a, b) => (a.accion < b.accion ? -1 : 1))) {
      console.log(`    ${String(fila.cuantas).padStart(4)}  ${fila.accion}`);
    }
  } finally {
    await rm(raizStorage, { recursive: true, force: true });
    resetDb();
  }
}

/** Solo como script: importarlo desde un test no corre nada (igual que el golden). */
if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    await main();
  } catch (error) {
    console.error('');
    console.error((error as Error).message);
    process.exit(1);
  }
}
