/**
 * El contrato del conteo dirigido: qué entra y qué se descarta.
 *
 * `conteo-claude.ts` no tiene tests (los tests no salen a la red), así que todo
 * lo que se puede pinnear de esa familia de providers vive acá: el saneo del
 * cable laxo y el mock, que pasa sus fixtures por el **mismo** saneo.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { crearProviderConteoMock } from '@/lib/analysis/conteo-mock';
import {
  sanearConteo,
  type ConteoCrudo,
  type ObjetivoConteo,
} from '@/lib/analysis/conteo-tipos';
import type { LaminaInput, ObraContexto } from '@/types/domain';

const OBJETIVOS: ObjetivoConteo[] = [
  {
    clave: 'aberturas.cantidad_planilla.CA01',
    tag: 'CA01',
    descripcion: 'ventana CA01 (1,20 × 1,50 m)',
  },
];

const BBOX = [0.2, 0.4, 0.3, 0.2];

function crudo(parcial: Partial<ConteoCrudo>): ConteoCrudo {
  return {
    tag: 'CA01',
    cantidad: 2,
    bbox: BBOX,
    donde: 'sobre el frente, locales 01 y 03',
    confianza: 0.8,
    ...parcial,
  };
}

describe('sanearConteo', () => {
  it('deja pasar lo que se pidió, con la cantidad como número entero', () => {
    const { conteos, descartados } = sanearConteo([crudo({ cantidad: '2' })], OBJETIVOS);

    expect(descartados).toBe(0);
    expect(conteos).toHaveLength(1);
    expect(conteos[0]).toEqual({
      clave: 'aberturas.cantidad_planilla.CA01',
      tag: 'CA01',
      cantidad: 2,
      bbox: [0.2, 0.4, 0.3, 0.2],
      donde: 'sobre el frente, locales 01 y 03',
      confianza: 0.8,
    });
  });

  it('reconoce el tag aunque venga escrito distinto (la planta rotula «ca 01»)', () => {
    const { conteos, descartados } = sanearConteo([crudo({ tag: ' ca 01 ' })], OBJETIVOS);

    expect(descartados).toBe(0);
    expect(conteos[0]?.tag).toBe('CA01');
    expect(conteos[0]?.clave).toBe('aberturas.cantidad_planilla.CA01');
  });

  it('descarta —y cuenta— un tag que no se pidió', () => {
    const { conteos, descartados } = sanearConteo(
      [crudo({}), crudo({ tag: 'PP02' })],
      OBJETIVOS,
    );

    expect(conteos).toHaveLength(1);
    expect(conteos[0]?.tag).toBe('CA01');
    expect(descartados).toBe(1);
  });

  it('descarta un conteo negativo, uno en cero y uno que no es entero', () => {
    const { conteos, descartados } = sanearConteo(
      [crudo({ cantidad: -2 }), crudo({ cantidad: 0 }), crudo({ cantidad: '2,5' })],
      OBJETIVOS,
    );

    expect(conteos).toHaveLength(0);
    expect(descartados).toBe(3);
  });

  it('descarta un conteo que no se puede ubicar en la lámina (P1)', () => {
    const { conteos, descartados } = sanearConteo(
      [
        crudo({ bbox: [0.2, 0.4, 0.3] }),
        crudo({ bbox: [0.2, 0.4, 0.3, Number.NaN] }),
        crudo({ bbox: [] }),
      ],
      OBJETIVOS,
    );

    expect(conteos).toHaveLength(0);
    expect(descartados).toBe(3);
  });

  it('descarta una confianza que no es un número, y clampa el resto a [0,1]', () => {
    const { conteos, descartados } = sanearConteo(
      [
        crudo({ confianza: Number.NaN }),
        crudo({ confianza: 1.4, bbox: [-0.2, 0.4, 1.8, 0.2] }),
      ],
      OBJETIVOS,
    );

    expect(descartados).toBe(1);
    expect(conteos).toHaveLength(1);
    expect(conteos[0]?.confianza).toBe(1);
    expect(conteos[0]?.bbox).toEqual([0, 0.4, 1, 0.2]);
  });

  it('no agrupa dos zonas de la misma planta: sumar es del pipeline', () => {
    const { conteos } = sanearConteo(
      [crudo({ cantidad: 2 }), crudo({ cantidad: 1, donde: 'contrafrente' })],
      OBJETIVOS,
    );

    expect(conteos.map((c) => c.cantidad)).toEqual([2, 1]);
  });

  it('sin objetivos no entra nada', () => {
    const { conteos, descartados } = sanearConteo([crudo({})], []);

    expect(conteos).toHaveLength(0);
    expect(descartados).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// El mock
// ---------------------------------------------------------------------------

const CTX: ObraContexto = { obraId: 'obra-1', tipoObra: 'nueva' };

function lamina(nombre: string, pagina: number): LaminaInput {
  return {
    laminaId: 'lam-1',
    pdfBytes: new Uint8Array(),
    documentoNombre: nombre,
    numeroPagina: pagina,
  };
}

describe('crearProviderConteoMock', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'compulsa-conteo-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('sin fixture devuelve vacío: no cuenta por su cuenta (P4)', async () => {
    const provider = crearProviderConteoMock(dir);

    expect(await provider.contarEnLamina(lamina('planta.pdf', 1), OBJETIVOS, CTX)).toEqual([]);
  });

  it('lee el fixture de la lámina y lo pasa por el mismo saneo', async () => {
    await writeFile(
      path.join(dir, 'planta-p1.json'),
      JSON.stringify([
        { tag: 'CA01', cantidad: 2, bbox: BBOX, donde: 'frente', confianza: 0.8 },
        // Lo que la corrida no pidió no entra, aunque el fixture lo traiga.
        { tag: 'PP02', cantidad: 5, bbox: BBOX, confianza: 0.9 },
      ]),
      'utf8',
    );
    const provider = crearProviderConteoMock(dir);

    const conteos = await provider.contarEnLamina(lamina('planta.pdf', 1), OBJETIVOS, CTX);

    expect(conteos).toHaveLength(1);
    expect(conteos[0]?.tag).toBe('CA01');
    expect(conteos[0]?.cantidad).toBe(2);
  });

  it('sin objetivos ni siquiera abre el fixture', async () => {
    await writeFile(path.join(dir, 'planta-p1.json'), 'no es JSON', 'utf8');
    const provider = crearProviderConteoMock(dir);

    expect(await provider.contarEnLamina(lamina('planta.pdf', 1), [], CTX)).toEqual([]);
  });

  it('un fixture roto se levanta con el archivo en el mensaje', async () => {
    await writeFile(path.join(dir, 'planta-p1.json'), '{ "tag": "CA01" }', 'utf8');
    const provider = crearProviderConteoMock(dir);

    await expect(
      provider.contarEnLamina(lamina('planta.pdf', 1), OBJETIVOS, CTX),
    ).rejects.toThrow(/Fixture de conteo inválido/);
  });
});
