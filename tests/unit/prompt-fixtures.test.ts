/**
 * La regla 6 de `tests/CLAUDE.md`, mecanizada.
 *
 * «Un fixture del mock puede tapar que algo no funciona en producción, y ya pasó
 * dos veces». Las dos veces fueron la misma forma: el fixture traía una clave
 * que el prompt real **no le pedía al modelo**, la suite validaba una salida
 * imposible y en producción el dato no aparecía nunca. La tercera fue `nivel` en
 * un `tabique`: todos los fixtures de la ola lo traían, la regla 7 de `SISTEMA`
 * lo enumeraba solo para `ambiente` y terminaba con «No inventes claves nuevas».
 * Resultado: pintura consumía `altura_local.PB` y seco preguntaba
 * `altura_local.general`, o sea la misma altura dos veces, en la obra real.
 *
 * Este test lee **el prompt de producción como texto** —no importa `claude.ts`,
 * que arrastra el SDK y la base— y cruza la lista de claves que la regla 7
 * enumera por tipo de entidad contra las que los fixtures usan. Es el mismo
 * truco de `exports-de-next.test.ts`: leer la fuente es más barato que un build
 * y señala la línea exacta.
 *
 * Qué NO chequea, a propósito: que el prompt no declare de más. Una clave
 * enumerada que ningún fixture usa es una clave que el modelo puede devolver y
 * que todavía no ejercitamos; eso no es una mentira, es cobertura pendiente.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { CLASIFICACION_INSTALACIONES } from '@/lib/analysis/prompt';

const CLAUDE_TS = path.join(process.cwd(), 'src', 'lib', 'analysis', 'claude.ts');
const FIXTURES = path.join(process.cwd(), 'tests', 'fixtures', 'analysis');

/**
 * Las claves que la regla 7 de `SISTEMA` enumera para cada tipo de entidad.
 *
 * Cada renglón es `   - <tipo>[ (aclaración)]: clave, clave, clave — prosa`.
 * La prosa arranca en la raya (—) y no se mira: ahí el prompt explica qué
 * significa cada clave, con backticks y comas que no son separadores.
 */
export function clavesDeclaradasPorTipo(fuente: string): Map<string, Set<string>> {
  const porTipo = new Map<string, Set<string>>();
  for (const linea of fuente.split('\n')) {
    const encabezado = /^ {3}- ([a-zñ]+)(?: \([^)]*\))?: (.*)$/.exec(linea);
    if (encabezado === null) continue;
    const [, tipo, resto] = encabezado as unknown as [string, string, string];
    const enumeracion = (resto.split(' — ')[0] as string)
      .split(',')
      .map((parte) => (parte.trim().split(' (')[0] as string).trim())
      .filter((clave) => /^[a-zA-Z][a-zA-Z0-9]*$/.test(clave));
    porTipo.set(tipo, new Set(enumeracion));
  }
  return porTipo;
}

/**
 * Los valores que la regla 7 declara entre paréntesis para un campo:
 * `tipo ('toma' | 'luz' | …)`. Se lee solo la ENUMERACIÓN (lo anterior a la
 * primera raya), porque la prosa que sigue también tiene paréntesis con
 * comillas ("PB", "1º") y ninguno de esos es un valor válido.
 */
export function valoresDeclarados(fuente: string, tipo: string, campo: string): string[] | null {
  for (const linea of fuente.split('\n')) {
    const encabezado = /^ {3}- ([a-zñ]+)(?: \([^)]*\))?: (.*)$/.exec(linea);
    if (encabezado === null) continue;
    const [, nombre, resto] = encabezado as unknown as [string, string, string];
    if (nombre !== tipo) continue;
    const enumeracion = resto.split(' — ')[0] as string;
    const conValores = new RegExp(`(?:^|, )${campo} \\(([^)]*)\\)`).exec(enumeracion);
    if (conValores === null) return null;
    return [...(conValores[1] as string).matchAll(/'([^']+)'/g)].map((match) => match[1] as string);
  }
  return null;
}

interface EntidadDeFixture {
  tipo: string;
  nombre?: string;
  atributos?: Record<string, unknown>;
}

interface FixtureDeLamina {
  archivo: string;
  /** El tipo de lámina del rótulo: sin él no se puede decir "en una planta". */
  tipoLamina: string | null;
  entidades: EntidadDeFixture[];
}

/** Los fixtures de la familia de láminas: los de `busqueda/` y `cruce/` tienen otro shape. */
function fixturesDeLaminas(): FixtureDeLamina[] {
  return readdirSync(FIXTURES)
    .filter((entrada) => entrada.endsWith('.json'))
    .sort()
    .map((entrada) => {
      const crudo = JSON.parse(readFileSync(path.join(FIXTURES, entrada), 'utf8')) as {
        rotulo?: { tipoLamina?: string | null };
        entidades?: EntidadDeFixture[];
      };
      return {
        archivo: entrada,
        tipoLamina: crudo.rotulo?.tipoLamina ?? null,
        entidades: crudo.entidades ?? [],
      };
    });
}

/** Las entidades de ese tipo que hay en los fixtures, con su lámina al lado. */
function entidadesDeTipo(tipo: string): { fixture: FixtureDeLamina; entidad: EntidadDeFixture }[] {
  return fixturesDeLaminas().flatMap((fixture) =>
    fixture.entidades
      .filter((entidad) => entidad.tipo === tipo)
      .map((entidad) => ({ fixture, entidad })),
  );
}

describe('el prompt de extracción y los fixtures del mock dicen lo mismo', () => {
  const declaradas = clavesDeclaradasPorTipo(readFileSync(CLAUDE_TS, 'utf8'));

  it('la regla 7 enumera claves para todos los tipos que los fixtures usan', () => {
    const tipos = new Set(
      fixturesDeLaminas().flatMap(({ entidades }) => entidades.map((entidad) => entidad.tipo)),
    );
    for (const tipo of [...tipos].sort()) {
      expect(declaradas.has(tipo), `\`SISTEMA\` no enumera claves para "${tipo}"`).toBe(true);
    }
  });

  /**
   * El corazón del test: una clave que un fixture usa y el prompt no pide es una
   * clave que el provider real **no puede devolver**. Verde acá, vacía en
   * producción.
   */
  it('ningún fixture usa una clave que el prompt no le pide al modelo', () => {
    const intrusas: string[] = [];
    for (const { archivo, entidades } of fixturesDeLaminas()) {
      for (const entidad of entidades) {
        const permitidas = declaradas.get(entidad.tipo) ?? new Set<string>();
        for (const clave of Object.keys(entidad.atributos ?? {})) {
          if (permitidas.has(clave)) continue;
          intrusas.push(`${archivo}: ${entidad.tipo} "${entidad.nombre ?? '?'}" → ${clave}`);
        }
      }
    }
    expect(intrusas).toEqual([]);
  });

  /**
   * El caso que originó el test, pinneado aparte: la altura de local se resuelve
   * por nivel (`altura_local.<nivel>`), así que si un tabique o un muro no
   * pueden traer su `nivel`, la pregunta de la altura se parte en dos —una por
   * `PB` para los ambientes y otra por `general` para los tabiques— y el
   * arquitecto tipea dos veces el mismo número.
   */
  it('tabique y muro pueden traer su nivel, como el ambiente', () => {
    for (const tipo of ['ambiente', 'tabique', 'muro']) {
      expect(declaradas.get(tipo)?.has('nivel'), `\`${tipo}\` sin \`nivel\``).toBe(true);
    }
  });
});

/**
 * La regla 10 del prompt («el tipo lo dice el nombre») enumera sus categorías
 * en dos lugares: la regla 7 de `SISTEMA`, entre paréntesis al lado del campo,
 * y la tabla de `prompt.ts` que se interpola en la 10. Dos listas del mismo
 * contrato en dos archivos es exactamente cómo se desincronizan.
 */
describe('el prompt y la guía de clasificación declaran los mismos valores', () => {
  const fuente = readFileSync(CLAUDE_TS, 'utf8');

  for (const clase of CLASIFICACION_INSTALACIONES) {
    it(`\`${clase.entidad}\` declara los mismos \`${clase.campo}\` en la regla 7 y en la 10`, () => {
      expect(valoresDeclarados(fuente, clase.entidad, clase.campo)).toEqual(
        clase.valores.map(({ valor }) => valor),
      );
    });
  }
});

/**
 * Lo que esta ola le agregó al prompt, con un fixture que lo ejercita.
 *
 * El test de arriba mira una dirección (un fixture no puede usar una clave que
 * el prompt no pide) y a propósito no mira la otra: una clave declarada sin
 * fixture es cobertura pendiente, no una mentira. Estos tres casos SÍ se miran
 * en las dos direcciones, porque son justamente los tres que la ola vino a
 * arreglar y un fixture que no los tenga los deja sin probar.
 */
describe('las tres cosas que el prompt nuevo pide tienen fixture', () => {
  const declaradas = clavesDeclaradasPorTipo(readFileSync(CLAUDE_TS, 'utf8'));

  /** Tolerancia del 1 %: son medidas escritas, no cuentas nuestras. */
  function coincide(valor: number, esperado: number): boolean {
    return Math.abs(valor - esperado) <= Math.abs(esperado) * 0.01;
  }

  it('el ambiente puede traer sus dos cotas, y una planta las trae', () => {
    expect(declaradas.get('ambiente')?.has('anchoM')).toBe(true);
    expect(declaradas.get('ambiente')?.has('largoM')).toBe(true);

    const acotados = entidadesDeTipo('ambiente').filter(
      ({ fixture, entidad }) =>
        fixture.tipoLamina === 'planta' &&
        typeof entidad.atributos?.anchoM === 'number' &&
        typeof entidad.atributos?.largoM === 'number',
    );
    expect(acotados.length, 'ninguna planta acota un local').toBeGreaterThan(0);
  });

  /**
   * Que las cotas del fixture cierren con la superficie que el mismo fixture
   * declara no es cosmética: un plano no acota 5 × 4 y escribe 22 m². Sin esto,
   * el día que la derivación (§3.2) use estas dos claves, el golden mediría un
   * local que no existe.
   */
  it('donde una planta acota y además imprime la superficie, los números cierran', () => {
    for (const { fixture, entidad } of entidadesDeTipo('ambiente')) {
      const { anchoM, largoM, superficieM2, perimetroM } = entidad.atributos ?? {};
      if (typeof anchoM !== 'number' || typeof largoM !== 'number') continue;
      const donde = `${fixture.archivo}: ${entidad.nombre ?? '?'}`;

      if (typeof superficieM2 === 'number') {
        expect(coincide(superficieM2, anchoM * largoM), `${donde} — superficie`).toBe(true);
      }
      if (typeof perimetroM === 'number') {
        expect(coincide(perimetroM, 2 * (anchoM + largoM)), `${donde} — perímetro`).toBe(true);
      }
    }
  });

  /**
   * Dos mitades, y la segunda no es «lo mismo pero al revés»: se exige que
   * **alguna** entidad de cada tipo traiga su clasificación (si no, la regla 10
   * no la ejercita nadie), pero NO que la traigan todas. Un fixture con un
   * «Extractor» sin `tipo` sería el contraejemplo de la regla 10 puesto a
   * correr, y es legítimo. Lo que no es legítimo es un valor que el cómputo no
   * cuenta: ahí el fixture miente igual que si inventara una clave.
   */
  for (const clase of CLASIFICACION_INSTALACIONES) {
    it(`alguna \`${clase.entidad}\` trae su \`${clase.campo}\`, y ninguna trae uno que el cómputo no cuente`, () => {
      const encontradas = entidadesDeTipo(clase.entidad);
      const validos: unknown[] = clase.valores.map(({ valor }) => valor);

      const clasificadas = encontradas.filter(({ entidad }) =>
        validos.includes(entidad.atributos?.[clase.campo]),
      );
      expect(
        clasificadas.length,
        `ningún fixture tiene un \`${clase.entidad}\` con su \`${clase.campo}\``,
      ).toBeGreaterThan(0);

      for (const { fixture, entidad } of encontradas) {
        const valor = entidad.atributos?.[clase.campo];
        if (valor === undefined) continue;
        expect(
          validos,
          `${fixture.archivo}: ${clase.entidad} "${entidad.nombre ?? '?'}" → ${String(valor)}`,
        ).toContain(valor);
      }
    });
  }

  /**
   * La carpintería dibujada en la planta con su etiqueta y sin medidas: es la
   * que dice CUÁNTAS hay (`plantillaAberturas` cuenta instancias en láminas
   * `planta`), y la planilla dice cómo es. Sin esta forma en algún fixture, la
   * regla 11 del prompt no la ejercita nadie.
   */
  it('alguna planta devuelve una carpintería con su tag', () => {
    const enPlanta = entidadesDeTipo('abertura').filter(
      ({ fixture, entidad }) =>
        fixture.tipoLamina === 'planta' && typeof entidad.atributos?.tag === 'string',
    );

    expect(enPlanta.length, 'ninguna planta devuelve carpinterías etiquetadas').toBeGreaterThan(0);
  });
});

/**
 * Los otros guardas de este archivo prueban que los **fixtures** son válidos y
 * que el prompt y la guía de clasificación declaran los mismos valores. Ninguno
 * prueba que las reglas 10 y 11 sigan **existiendo**: borrarlas enteras del
 * `SISTEMA` dejaba la suite en verde, y la 10 es justamente la que tiene que
 * hacer desaparecer las catorce consultas de eléctrica de una obra real
 * («la boca Toma horno no dice de qué tipo es»).
 *
 * `SISTEMA` no se exporta —es el prompt de producción, no una API—, así que se
 * lee la fuente como texto, el mismo truco que usa `exports-de-next.test.ts`.
 */
describe('las reglas nuevas siguen en el prompt', () => {
  const fuente = readFileSync(CLAUDE_TS, 'utf8');

  it('la 10 pide clasificar, y lo hace con la guía compartida', () => {
    // La interpolación es lo que ata el prompt a `prompt.ts`: sin ella la guía
    // existe pero el modelo no la ve.
    expect(fuente).toContain('textoClasificacionInstalaciones()');
    expect(fuente).toMatch(/10\./);
  });

  it('la 10 deja escrito que lo ambiguo se deja ausente (P4)', () => {
    // El contraejemplo es la mitad que evita que el modelo invente una
    // categoría con tal de no dejar el campo vacío.
    expect(fuente.toLowerCase()).toContain('ausente');
  });

  it('la 11 pide la etiqueta de la carpintería dibujada en la planta', () => {
    expect(fuente).toMatch(/11\./);
    expect(fuente.toLowerCase()).toContain('planilla');
  });
});
