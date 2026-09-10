/**
 * Cómo se lee la confianza de un ítem en la planilla.
 *
 * El umbral de emisión bajó a 0,50 (§3.1 del diseño), así que al cómputo entra
 * lo que antes se iba a la bandeja: la revisión se mudó de contestar preguntas
 * a mirar el listado. El trato solo cierra si la banda 0,50–0,69 **se ve de un
 * vistazo** — de ahí el badge — y si el arquitecto puede **levantarla entera**
 * antes de aprobar un rubro — de ahí el filtro.
 *
 * La decisión de qué badge lleva cada confianza vive en un módulo puro y se
 * pinnea acá, no en el JSX: el render de un Server Component es exactamente lo
 * que la suite no puede mirar.
 */
import { describe, expect, it } from 'vitest';

import {
  CONFIANZA_BAJA,
  esFiltroConfianza,
  marcaDeConfianza,
  nivelDeConfianza,
  pasaFiltroConfianza,
  porcentajeDeConfianza,
} from '@/components/planilla/confianza';

describe('CONFIANZA_BAJA', () => {
  it('es 0,70: la línea del «miralo», que ya no es la del gate', () => {
    expect(CONFIANZA_BAJA).toBe(0.7);
  });
});

describe('nivelDeConfianza', () => {
  it('0,70 clavado es firme: el borde de arriba entra', () => {
    expect(nivelDeConfianza(0.7)).toBe('firme');
  });

  it('todo lo que está por encima de 0,70 es firme', () => {
    expect(nivelDeConfianza(0.71)).toBe('firme');
    expect(nivelDeConfianza(1)).toBe('firme');
  });

  it('0,69 pide una mirada', () => {
    expect(nivelDeConfianza(0.69)).toBe('revisar');
  });

  it('0,50 clavado —lo último que entra al cómputo— también pide una mirada', () => {
    expect(nivelDeConfianza(0.5)).toBe('revisar');
  });

  it('un número que no es un número pide una mirada: no saber no es estar seguro', () => {
    expect(nivelDeConfianza(Number.NaN)).toBe('revisar');
  });
});

describe('porcentajeDeConfianza', () => {
  it('escribe la confianza como la planilla la muestra', () => {
    expect(porcentajeDeConfianza(0.5)).toBe('50%');
    expect(porcentajeDeConfianza(0.62)).toBe('62%');
    expect(porcentajeDeConfianza(1)).toBe('100%');
  });

  it('sin número no inventa uno', () => {
    expect(porcentajeDeConfianza(Number.NaN)).toBe('—');
  });
});

describe('marcaDeConfianza', () => {
  it('lo firme no lleva badge: marcar todo es no marcar nada', () => {
    const marca = marcaDeConfianza(0.85);
    expect(marca.nivel).toBe('firme');
    expect(marca.etiqueta).toBeNull();
    expect(marca.detalle).toBeNull();
    expect(marca.porcentaje).toBe('85%');
  });

  it('0,70 clavado tampoco: es el borde de arriba de la banda', () => {
    expect(marcaDeConfianza(0.7).etiqueta).toBeNull();
  });

  it('la banda 0,50–0,69 lleva «Revisar», en ámbar', () => {
    const marca = marcaDeConfianza(0.62);
    expect(marca.nivel).toBe('revisar');
    expect(marca.etiqueta).toBe('Revisar');
    expect(marca.tono).toBe('warn');
    expect(marca.porcentaje).toBe('62%');
  });

  it('el texto le dice al arquitecto qué hacer, no qué pasó adentro', () => {
    expect(marcaDeConfianza(0.62).detalle).toBe(
      'Confianza 62%: miralo contra el plano antes de aprobar el rubro.',
    );
  });
});

describe('esFiltroConfianza', () => {
  it('reconoce el filtro que la URL sabe llevar', () => {
    expect(esFiltroConfianza('revisar')).toBe(true);
  });

  it('cualquier otra cosa no filtra nada', () => {
    expect(esFiltroConfianza('firme')).toBe(false);
    expect(esFiltroConfianza('0.5')).toBe(false);
    expect(esFiltroConfianza(null)).toBe(false);
  });
});

describe('pasaFiltroConfianza', () => {
  it('sin filtro pasan todos', () => {
    expect(pasaFiltroConfianza(0.5, null)).toBe(true);
    expect(pasaFiltroConfianza(0.95, null)).toBe(true);
  });

  it('con «revisar» queda exactamente la banda que hay que mirar', () => {
    expect(pasaFiltroConfianza(0.5, 'revisar')).toBe(true);
    expect(pasaFiltroConfianza(0.69, 'revisar')).toBe(true);
    expect(pasaFiltroConfianza(0.7, 'revisar')).toBe(false);
    expect(pasaFiltroConfianza(0.9, 'revisar')).toBe(false);
  });
});
