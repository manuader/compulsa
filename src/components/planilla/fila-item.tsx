'use client';

/**
 * Una fila de la planilla de cómputo, con edición inline.
 *
 * Lo que la fila manda al server es solo lo que escribió la persona
 * —descripción, cantidad neta, desperdicio—: la cantidad de compra y la
 * presentación las recalcula `editarItemAction` (P2: la compra no se edita a
 * mano, se deduce del bulto comercial). Por eso esos dos campos se muestran
 * siempre en modo lectura, incluso mientras se edita la fila.
 */
import Link from 'next/link';
import { useState, useTransition } from 'react';

import { anularItemAction, editarItemAction } from '@/app/obras/[obraId]/computo/actions';
import { marcaDeConfianza } from '@/components/planilla/confianza';
import { textoEscalaAsumida, type EscalaAsumida } from '@/components/planilla/escala-asumida';
import type { PrecioPlanilla } from '@/components/planilla/precio';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TableCell, TableRow } from '@/components/ui/table';
import { ETIQUETA_UNIDAD, formatearNumero } from '@/lib/computo/unidades';
import type { BBox, Origen, Unidad } from '@/types/domain';

/** Una lámina que el ítem cita, con el nombre que se muestra en la fila. */
export interface LaminaDelItem {
  laminaId: string;
  /** "A-04" o "Página 7": el rótulo entero no entra en una celda. */
  etiqueta: string;
}

/** Una zona que sostiene el ítem: lámina + bbox normalizado (P1). */
export interface FuenteDelItem {
  laminaId: string;
  bbox: BBox;
}

/** Lo que la pantalla necesita de un ítem. Todo serializable: cruza al cliente. */
export interface ItemPlanilla {
  id: string;
  claveItem: string;
  descripcion: string;
  unidad: Unidad;
  cantNeta: number;
  desperdicioPct: number;
  cantCompra: number;
  presentacion: string;
  origen: Origen;
  confianza: number;
  anulado: boolean;
  /** `true` si alguien lo tocó a mano: el recómputo ya no lo pisa. */
  editado: boolean;
  /**
   * Las láminas que el ítem cita, sin repetir. Vacío ⇒ se cargó a mano y no
   * tiene fuente en los planos.
   */
  laminas: LaminaDelItem[];
  /**
   * Los bbox que lo sostienen, para resaltarlos en el panel de al lado sin
   * navegar: es lo mismo que resuelve `?highlight=<itemId>`.
   */
  fuentes: FuenteDelItem[];
  /**
   * La lámina sin escala verificada sobre la que se computó, o `null` si todas
   * sus fuentes están verificadas. Lo cruza la página (`escalaAsumidaDelItem`):
   * el número de esta fila puede estar tan afuera como lo esté la escala.
   */
  escalaAsumida: EscalaAsumida | null;
  /**
   * El precio del ítem, **ya formateado en es-AR** por el server (§8 de
   * `src/app/CLAUDE.md`): unitario, subtotal (unitario × cantidad de compra) y
   * de dónde salió, para el tooltip.
   *
   * `null` ⇒ no hay con qué valorizarlo. Un cero se leería como "no cuesta
   * nada", que es una afirmación que nadie hizo.
   */
  precio: PrecioPlanilla | null;
  /**
   * El mismo precio unitario, como hay que meterlo en el input: coma decimal y
   * **sin separador de miles** (mismo criterio que `/estudio/precios`, para que
   * abrir la fila y guardarla sin tocarla no convierta 145.000 en 145). Vacío ⇒
   * el ítem no tiene precio.
   */
  precioEditable: string;
  /**
   * Por qué este ítem no es explícito, con su fuente o su método, para el
   * tooltip del badge de origen. `null` cuando el dato está escrito en la
   * documentación y no hay nada que advertir.
   */
  origenDetalle: string | null;
}

export type { PrecioPlanilla };

const ETIQUETA_ORIGEN: Record<Origen, string> = {
  explicito: 'Explícito',
  deducido: 'Deducido',
  supuesto: 'Supuesto',
  inferido: 'Inferido',
};

const TONO_ORIGEN: Record<Origen, BadgeTone> = {
  explicito: 'ok',
  deducido: 'info',
  supuesto: 'warn',
  // Lo inferido es lo más flojo de la escala: se computó midiendo sobre el
  // dibujo, no leyendo un número escrito. El badge tiene que decirlo.
  inferido: 'warn',
};

export interface FilaItemProps {
  obraId: string;
  item: ItemPlanilla;
  /** `colaborador` o más (RF-1201). Con `lectura` la fila se mira y no se toca. */
  puedeEditar: boolean;
  /** La lámina de ESTE ítem que el panel está mostrando, o `null`. */
  laminaActiva: string | null;
  /** Cargar una lámina del ítem en el panel de al lado, sin navegar. */
  onVer: (item: ItemPlanilla, lamina: LaminaDelItem) => void;
}

export function FilaItem({ obraId, item, puedeEditar, laminaActiva, onVer }: FilaItemProps) {
  const [editando, setEditando] = useState(false);
  const [confirmandoAnulacion, setConfirmandoAnulacion] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendiente, iniciar] = useTransition();

  const [descripcion, setDescripcion] = useState(item.descripcion);
  const [cantNeta, setCantNeta] = useState(formatearNumero(item.cantNeta));
  const [desperdicioPct, setDesperdicioPct] = useState(formatearNumero(item.desperdicioPct));
  const [precioUnitario, setPrecioUnitario] = useState(item.precioEditable);

  function cancelar(): void {
    setDescripcion(item.descripcion);
    setCantNeta(formatearNumero(item.cantNeta));
    setDesperdicioPct(formatearNumero(item.desperdicioPct));
    setPrecioUnitario(item.precioEditable);
    setError(null);
    setEditando(false);
  }

  function guardar(): void {
    setError(null);
    iniciar(async () => {
      const resultado = await editarItemAction({
        obraId,
        itemId: item.id,
        descripcion,
        cantNeta,
        desperdicioPct,
        // Solo si la persona lo tocó: mandarlo siempre convertiría el precio de
        // la lista en un precio "cargado a mano" por el solo hecho de haber
        // abierto la fila para corregir una cantidad.
        ...(precioUnitario === item.precioEditable ? {} : { precioUnitario }),
      });
      if (resultado.ok) setEditando(false);
      else setError(resultado.error);
    });
  }

  function anular(): void {
    setError(null);
    iniciar(async () => {
      const resultado = await anularItemAction({ obraId, itemId: item.id });
      setConfirmandoAnulacion(false);
      if (!resultado.ok) setError(resultado.error);
    });
  }

  const claseFila = item.anulado ? 'bg-neutral-50 text-neutral-400' : undefined;
  // Qué badge lleva esta confianza lo decide `confianza.ts`, que se testea. Acá
  // solo se pinta: la banda 0,50–0,69 entró al cómputo y hay que mirarla.
  const marca = marcaDeConfianza(item.confianza);

  return (
    <>
      <TableRow className={claseFila}>
        <TableCell>
          {editando ? (
            <Input
              aria-label="Descripción"
              value={descripcion}
              onChange={(evento) => setDescripcion(evento.target.value)}
              disabled={pendiente}
            />
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className={item.anulado ? 'line-through' : 'text-neutral-900'}>
                {item.descripcion}
              </span>
              {item.editado ? <Badge tone="info">Editado</Badge> : null}
              {item.anulado ? <Badge tone="neutral">Anulado</Badge> : null}
              {/* El aviso de confianza va con la descripción y no solo en su
                  columna: el ojo baja por esta columna cuando se revisa una
                  planilla, y un número en la anteúltima celda se pasa de largo.
                  Es la mitad del trato de bajar el umbral a 0,50. */}
              {marca.etiqueta ? (
                <Badge tone={marca.tono} title={marca.detalle ?? undefined}>
                  {marca.etiqueta}
                </Badge>
              ) : null}
              {/* El aviso va acá y no en la bandeja porque acá está el número
                  que la escala asumida puede haber corrido. Lleva al visor de
                  esa lámina, que es donde se confirma o se corrige. */}
              {item.escalaAsumida ? (
                <Link
                  href={`/obras/${obraId}/laminas/${item.escalaAsumida.laminaId}`}
                  title={textoEscalaAsumida(item.escalaAsumida)}
                >
                  <Badge tone="warn">Escala asumida</Badge>
                </Link>
              ) : null}
            </div>
          )}
          <p className="mt-0.5 text-xs text-neutral-400">{item.claveItem}</p>
        </TableCell>

        <TableCell>{ETIQUETA_UNIDAD[item.unidad]}</TableCell>

        <TableCell numeric>
          {editando ? (
            <Input
              aria-label="Cantidad neta"
              inputMode="decimal"
              className="w-24 text-right"
              value={cantNeta}
              onChange={(evento) => setCantNeta(evento.target.value)}
              disabled={pendiente}
            />
          ) : (
            formatearNumero(item.cantNeta)
          )}
        </TableCell>

        <TableCell numeric>
          {editando ? (
            <Input
              aria-label="Desperdicio en porcentaje"
              inputMode="decimal"
              className="w-16 text-right"
              value={desperdicioPct}
              onChange={(evento) => setDesperdicioPct(evento.target.value)}
              disabled={pendiente}
            />
          ) : (
            formatearNumero(item.desperdicioPct)
          )}
        </TableCell>

        <TableCell numeric className="font-medium">
          {formatearNumero(item.cantCompra)}
        </TableCell>

        <TableCell>{item.presentacion}</TableCell>

        {/* El precio no se recalcula acá: lo resuelve el recompute con la
            cascada del §5.6 y esta celda lo muestra con de dónde salió. Sin
            precio va un guion, no un cero. */}
        <TableCell numeric>
          {editando ? (
            <Input
              aria-label="Precio unitario"
              inputMode="decimal"
              className="w-28 text-right"
              placeholder="sin precio"
              value={precioUnitario}
              onChange={(evento) => setPrecioUnitario(evento.target.value)}
              disabled={pendiente}
            />
          ) : item.precio ? (
            <span title={item.precio.detalle}>
              {item.precio.unitario}
              {/* De dónde salió y de cuándo es, en la celda y no solo en el
                  `title`: un tooltip no existe en una tablet ni en el papel. */}
              <span className="block text-[11px] font-normal text-neutral-500">
                {item.precio.fuenteCorta} · {item.precio.fecha}
              </span>
            </span>
          ) : (
            <span
              className="text-neutral-400"
              title="Sin precio: este ítem no está en la lista del estudio ni tiene muestras en el índice."
            >
              —
            </span>
          )}
        </TableCell>

        <TableCell numeric className="font-medium">
          {item.precio ? (
            <span title={item.precio.detalle}>{item.precio.subtotal}</span>
          ) : (
            <span className="text-neutral-400">—</span>
          )}
        </TableCell>

        <TableCell>
          <Badge tone={TONO_ORIGEN[item.origen]} title={item.origenDetalle ?? undefined}>
            {ETIQUETA_ORIGEN[item.origen]}
          </Badge>
        </TableCell>

        <TableCell numeric>
          <span
            className={marca.nivel === 'revisar' ? 'font-medium text-amber-700' : undefined}
            title={marca.detalle ?? undefined}
          >
            {marca.porcentaje}
          </span>
        </TableCell>

        {/* Cada lámina es un botón, no un link: carga el plano en el panel de al
            lado sin sacar al arquitecto de la planilla que está revisando. Es
            lo que el arquitecto pidió con todas las letras («que se vea la
            lista y al clickear se resalte en el plano, todo en la misma
            página»). El link a la página completa queda al lado, para cuando
            el plano necesita toda la pantalla (contrato `?highlight=`,
            app/CLAUDE.md §4). */}
        <TableCell>
          {item.laminas.length === 0 ? (
            <span className="text-neutral-400">cargado a mano</span>
          ) : (
            <span className="flex flex-wrap items-center gap-1">
              {item.laminas.map((lamina) => {
                const activa = laminaActiva === lamina.laminaId;
                return (
                  <button
                    key={lamina.laminaId}
                    type="button"
                    aria-pressed={activa}
                    onClick={() => onVer(item, lamina)}
                    className={[
                      'rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-colors',
                      activa
                        ? 'border-neutral-900 bg-neutral-900 text-white'
                        : 'border-neutral-300 bg-white text-neutral-900 hover:bg-neutral-100',
                    ].join(' ')}
                  >
                    {lamina.etiqueta}
                  </button>
                );
              })}
              <Link
                href={`/obras/${obraId}/laminas/${item.laminas[0]!.laminaId}?highlight=${item.id}`}
                className="text-xs whitespace-nowrap text-neutral-500 underline hover:text-neutral-900"
              >
                página completa
              </Link>
            </span>
          )}
        </TableCell>

        <TableCell>
          {item.anulado || !puedeEditar ? (
            <span className="text-xs text-neutral-400">—</span>
          ) : editando ? (
            <div className="flex items-center gap-1">
              <Button size="sm" onClick={guardar} disabled={pendiente}>
                {pendiente ? 'Guardando…' : 'Guardar'}
              </Button>
              <Button size="sm" variant="ghost" onClick={cancelar} disabled={pendiente}>
                Cancelar
              </Button>
            </div>
          ) : confirmandoAnulacion ? (
            <div className="flex items-center gap-1">
              <span className="text-xs text-neutral-600">¿Anular?</span>
              <Button size="sm" variant="danger" onClick={anular} disabled={pendiente}>
                Sí
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setConfirmandoAnulacion(false)}
                disabled={pendiente}
              >
                No
              </Button>
            </div>
          ) : (
            <div className="flex items-center gap-1">
              <Button size="sm" variant="secondary" onClick={() => setEditando(true)}>
                Editar
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmandoAnulacion(true)}>
                Anular
              </Button>
            </div>
          )}
        </TableCell>
      </TableRow>

      {error ? (
        <TableRow>
          <TableCell colSpan={12} className="bg-red-50 text-sm text-red-800">
            {error}
          </TableCell>
        </TableRow>
      ) : null}
    </>
  );
}
