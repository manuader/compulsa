'use client';

/**
 * Planilla de un rubro: la grilla editable, los totales por unidad, el alta de
 * ítems a mano y la aprobación del rubro.
 *
 * ## El plano al lado, no a un click de distancia
 *
 * Lo mismo que las dos solapas de la bandeja, y por el mismo pedido: «que se
 * vea la lista y al clickear se resalte en el plano, todo en la misma página,
 * sin ir de link en link». La fila cita sus láminas como botones y elegir una
 * carga el plano en el `PanelVisor` de la derecha con los bbox del ítem
 * resaltados. El `?highlight=` no se va: cada fila ofrece «página completa»
 * para cuando el plano necesita toda la pantalla.
 *
 * El botón de aprobar se deshabilita cuando el gate de consultas bloqueantes
 * (RF-404) no da, pero eso es **cortesía de la pantalla**: la verificación real
 * la hace `aprobarRubroAction` en el server. Si el gate cambia entre que se
 * pintó la pantalla y el click, gana el server y el mensaje aparece acá.
 */
import { useState, useTransition } from 'react';

import { aprobarRubroAction, crearItemManualAction } from '@/app/obras/[obraId]/computo/actions';
import {
  FilaItem,
  type ItemPlanilla,
  type LaminaDelItem,
} from '@/components/planilla/fila-item';
import type { SubtotalRubro } from '@/components/planilla/precio';
import { Badge, type BadgeTone } from '@/components/ui/badge';
import { Button, estilosBoton } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { PanelVisor } from '@/components/viewer/panel-visor';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from '@/components/ui/table';
import { ETIQUETA_UNIDAD, formatearNumero, redondear2 } from '@/lib/computo/unidades';
import { UNIDADES, type BBox, type EstadoRubro, type RubroId, type Unidad } from '@/types/domain';

export type { ItemPlanilla };

/**
 * El `destacados` de "no hay nada elegido", **una sola vez**.
 *
 * Un `?? []` allá abajo sería un array nuevo por render: `Overlay` scrollea con
 * un `useEffect(…, [destacados])` y volvería a scrollear en cada uno. Mismo
 * criterio (y mismo motivo) que en la bandeja.
 */
const SIN_DESTACADOS: readonly BBox[] = [];

/** Lo que el panel de la derecha está mostrando. */
export interface MiradaEnPlanilla {
  itemId: string;
  laminaId: string;
  destacados: BBox[];
  etiqueta: string;
}

/**
 * La mirada que sigue siendo válida, o `null`.
 *
 * Anular un ítem, o cambiar de rubro o de filtro, revalida la pantalla y la
 * fila desaparece de la grilla: dejar el plano abierto con el nombre de un ítem
 * que ya no está a la vista es mostrar algo que nadie eligió. Mismo guard que
 * `miradaVigente` de la bandeja y `seleccionVigente` de «Para revisar», y por
 * el mismo motivo se filtra **en el render** y no se limpia el estado.
 */
export function miradaVigente(
  mirada: MiradaEnPlanilla | null,
  items: readonly ItemPlanilla[],
): MiradaEnPlanilla | null {
  if (mirada === null) return null;
  return items.some((item) => item.id === mirada.itemId) ? mirada : null;
}

const ETIQUETA_ESTADO_RUBRO: Record<EstadoRubro, string> = {
  borrador: 'Borrador',
  revision: 'En revisión',
  aprobado: 'Aprobado',
};

const TONO_ESTADO_RUBRO: Record<EstadoRubro, BadgeTone> = {
  borrador: 'neutral',
  revision: 'info',
  aprobado: 'ok',
};

const NOMBRE_UNIDAD: Record<Unidad, string> = {
  u: 'unidad',
  m: 'metro',
  ml: 'metro lineal',
  m2: 'metro cuadrado',
  m3: 'metro cúbico',
  l: 'litro',
  kg: 'kilo',
};

/** Total de netas y de compra por unidad: sumar peras con manzanas no sirve. */
export function totalesPorUnidad(
  items: readonly ItemPlanilla[],
): { unidad: Unidad; cantNeta: number; cantCompra: number }[] {
  const totales = new Map<Unidad, { cantNeta: number; cantCompra: number }>();
  for (const item of items) {
    if (item.anulado) continue; // lo anulado no suma
    const actual = totales.get(item.unidad) ?? { cantNeta: 0, cantCompra: 0 };
    totales.set(item.unidad, {
      cantNeta: redondear2(actual.cantNeta + item.cantNeta),
      cantCompra: redondear2(actual.cantCompra + item.cantCompra),
    });
  }
  return UNIDADES.filter((unidad) => totales.has(unidad)).map((unidad) => ({
    unidad,
    ...totales.get(unidad)!,
  }));
}

export type { SubtotalRubro };

export interface PlanillaRubroProps {
  obraId: string;
  rubro: RubroId;
  nombreRubro: string;
  estadoRubro: EstadoRubro;
  /** Desperdicio de referencia del rubro: prellena el alta manual. */
  desperdicioDefaultPct: number;
  items: readonly ItemPlanilla[];
  /**
   * `true` si la vista tiene puesto algún filtro (origen o confianza).
   *
   * Cambia una sola cosa, y es la que importa: el vacío. «Todavía no hay ítems
   * computados» es mentira cuando el rubro tiene veinte y el filtro dejó cero,
   * y manda a esperar un análisis que ya corrió.
   */
  filtrada: boolean;
  /**
   * Lo que suman los ítems activos del rubro **que tienen precio**, ya
   * formateado, y cuántos quedaron sin él. `null` ⇒ ninguno tiene precio: la
   * fila de subtotal no se dibuja, porque un subtotal de nada es un cero que
   * miente.
   */
  subtotal: SubtotalRubro | null;
  /** Consultas bloqueantes abiertas del rubro (0 ⇒ el gate da). */
  bloqueantes: number;
  /**
   * Consultas abiertas del rubro, bloqueen o no. Solo se usa para el vacío: un
   * rubro sin ítems **y con consultas** no está esperando más documentación,
   * está esperando una respuesta.
   */
  consultasAbiertas: number;
  /** `colaborador` o más: agregar, editar y anular ítems (RF-1201). */
  puedeEditar: boolean;
  /** Solo el `titular` aprueba un rubro (RF-1201). */
  puedeAprobar: boolean;
}

export function PlanillaRubro({
  obraId,
  rubro,
  nombreRubro,
  estadoRubro,
  desperdicioDefaultPct,
  items,
  filtrada,
  subtotal,
  bloqueantes,
  consultasAbiertas,
  puedeEditar,
  puedeAprobar,
}: PlanillaRubroProps) {
  const [mirada, setMirada] = useState<MiradaEnPlanilla | null>(null);
  const [dialogoAlta, setDialogoAlta] = useState(false);
  const [dialogoAprobacion, setDialogoAprobacion] = useState(false);
  const [errorAlta, setErrorAlta] = useState<string | null>(null);
  const [errorAprobacion, setErrorAprobacion] = useState<string | null>(null);
  const [pendiente, iniciar] = useTransition();

  const [descripcion, setDescripcion] = useState('');
  const [unidad, setUnidad] = useState<Unidad>('u');
  const [cantNeta, setCantNeta] = useState('');
  const [desperdicioPct, setDesperdicioPct] = useState(formatearNumero(desperdicioDefaultPct));

  const enPanel = miradaVigente(mirada, items);
  const totales = totalesPorUnidad(items);

  /**
   * Elegir una lámina de un ítem. Los destacados son los bbox de **esa**
   * lámina: un ítem computado cruzando dos las cita a las dos, y el panel
   * muestra una por vez.
   */
  function ver(item: ItemPlanilla, lamina: LaminaDelItem): void {
    setMirada({
      itemId: item.id,
      laminaId: lamina.laminaId,
      destacados: item.fuentes
        .filter((fuente) => fuente.laminaId === lamina.laminaId)
        .map((fuente) => fuente.bbox),
      etiqueta: `${lamina.etiqueta} · ${item.descripcion}`,
    });
  }
  const gateOk = bloqueantes === 0;
  const yaAprobado = estadoRubro === 'aprobado';
  const motivoGate = gateOk
    ? undefined
    : bloqueantes === 1
      ? 'Queda 1 consulta bloqueante abierta en la bandeja.'
      : `Quedan ${bloqueantes} consultas bloqueantes abiertas en la bandeja.`;

  function crearItem(): void {
    setErrorAlta(null);
    iniciar(async () => {
      const resultado = await crearItemManualAction({
        obraId,
        rubro,
        descripcion,
        unidad,
        cantNeta,
        desperdicioPct,
      });
      if (!resultado.ok) {
        setErrorAlta(resultado.error);
        return;
      }
      setDescripcion('');
      setCantNeta('');
      setDesperdicioPct(formatearNumero(desperdicioDefaultPct));
      setDialogoAlta(false);
    });
  }

  function aprobar(): void {
    setErrorAprobacion(null);
    iniciar(async () => {
      const resultado = await aprobarRubroAction({ obraId, rubro });
      if (resultado.ok) setDialogoAprobacion(false);
      else setErrorAprobacion(resultado.error);
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold text-neutral-900">{nombreRubro}</h2>
          <Badge tone={TONO_ESTADO_RUBRO[estadoRubro]}>{ETIQUETA_ESTADO_RUBRO[estadoRubro]}</Badge>
          {motivoGate ? <Badge tone="warn">{motivoGate}</Badge> : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {puedeEditar ? (
            <Button variant="secondary" size="sm" onClick={() => setDialogoAlta(true)}>
              Agregar ítem
            </Button>
          ) : null}
          {/* Aprobar es del titular (RF-1201). Esconderlo es cortesía —quien lo
              exige es `aprobarRubroAction` con `requireAccion`—, pero ofrecerle
              a un colaborador un botón que el server le va a rechazar es
              mentirle: la única razón por la que estaba era que esta grilla no
              sabía el rol. */}
          {puedeAprobar ? (
            <span title={yaAprobado ? 'El rubro ya está aprobado.' : motivoGate}>
              <Button
                size="sm"
                disabled={!gateOk || yaAprobado || pendiente}
                onClick={() => setDialogoAprobacion(true)}
              >
                {yaAprobado ? 'Rubro aprobado' : 'Aprobar rubro'}
              </Button>
            </span>
          ) : (
            <Badge tone={TONO_ESTADO_RUBRO[estadoRubro]}>
              {yaAprobado ? 'Rubro aprobado' : 'Lo aprueba un titular'}
            </Badge>
          )}
          {/* Descarga: es un `<a>` de verdad, vestido de botón con las mismas
              clases que `Button` (§8: reusar la primitiva, no copiarle los
              estilos). */}
          <a
            href={`/api/obras/${obraId}/export?rubro=${rubro}`}
            className={estilosBoton('secondary', 'sm')}
          >
            Exportar XLSX
          </a>
        </div>
      </div>

      {errorAprobacion ? (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">
          {errorAprobacion}
        </p>
      ) : null}

      {/* Split view, igual que las dos solapas de la bandeja (app/CLAUDE.md
          §5): la planilla a la izquierda y el plano al lado, pegado al
          scroll. Clickear la lámina de una fila resalta sus fuentes acá sin
          navegar. Una columna sola abajo de `xl`: la grilla tiene doce
          columnas y partirla al medio antes de eso deja las dos mitades
          ilegibles. */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_24rem] xl:items-start">
        <div className="flex min-w-0 flex-col gap-3">
          {items.length === 0 && filtrada ? (
            <div className="rounded-lg border border-neutral-200 bg-white px-4 py-10 text-center">
              <p className="text-sm font-medium text-neutral-900">
                Ningún ítem de {nombreRubro.toLowerCase()} entra en este filtro.
              </p>
              <p className="mt-1 text-sm text-neutral-600">
                Sacá el filtro de arriba para ver el rubro entero.
              </p>
            </div>
          ) : items.length === 0 ? (
            <div className="rounded-lg border border-neutral-200 bg-white px-4 py-10 text-center">
              <p className="text-sm font-medium text-neutral-900">
                Todavía no hay ítems computados en {nombreRubro.toLowerCase()}.
              </p>
              {/* El texto de siempre era falso justo en el caso que importa: el
                  análisis SÍ detectó los tabiques y lo que falta es un dato que
                  alguien tiene que contestar. Mandar a esperar al análisis a quien
                  tiene cuatro consultas abiertas es mandarlo a esperar algo que no
                  va a pasar. */}
              {consultasAbiertas > 0 ? (
                <p className="mt-1 text-sm text-neutral-600">
                  El análisis leyó los elementos del rubro, pero{' '}
                  {consultasAbiertas === 1
                    ? 'queda 1 consulta sin contestar'
                    : `quedan ${consultasAbiertas} consultas sin contestar`}{' '}
                  y sin ese dato no hay nada que computar.{' '}
                  <a
                    href={`/obras/${obraId}/bandeja`}
                    className="font-medium text-neutral-900 underline"
                  >
                    Ir a la bandeja
                  </a>
                  .
                </p>
              ) : (
                <p className="mt-1 text-sm text-neutral-600">
                  Aparecen solos cuando el análisis detecta las entidades del rubro. Si ya sabés lo que
                  falta, agregalo a mano.
                </p>
              )}
            </div>
          ) : (
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Descripción</TableHeaderCell>
                  <TableHeaderCell>Unidad</TableHeaderCell>
                  <TableHeaderCell numeric>Cant. neta</TableHeaderCell>
                  <TableHeaderCell numeric>Desp. %</TableHeaderCell>
                  <TableHeaderCell numeric>Cant. compra</TableHeaderCell>
                  <TableHeaderCell>Presentación</TableHeaderCell>
                  <TableHeaderCell numeric>Precio unit.</TableHeaderCell>
                  <TableHeaderCell numeric>Subtotal</TableHeaderCell>
                  <TableHeaderCell>Origen</TableHeaderCell>
                  <TableHeaderCell numeric>Confianza</TableHeaderCell>
                  <TableHeaderCell>Fuente</TableHeaderCell>
                  <TableHeaderCell>Acciones</TableHeaderCell>
                </TableRow>
              </TableHead>

              <TableBody>
                {items.map((item) => (
                  <FilaItem
                    key={item.id}
                    obraId={obraId}
                    item={item}
                    puedeEditar={puedeEditar}
                    laminaActiva={enPanel?.itemId === item.id ? enPanel.laminaId : null}
                    onVer={ver}
                  />
                ))}

                {totales.map((total) => (
                  <TableRow key={`total-${total.unidad}`} className="bg-neutral-50 font-medium">
                    <TableCell colSpan={2}>Total en {ETIQUETA_UNIDAD[total.unidad]}</TableCell>
                    <TableCell numeric>{formatearNumero(total.cantNeta)}</TableCell>
                    <TableCell />
                    <TableCell numeric>{formatearNumero(total.cantCompra)}</TableCell>
                    <TableCell colSpan={7} className="text-xs font-normal text-neutral-500">
                      Suma de los ítems activos que se ven en la tabla.
                    </TableCell>
                  </TableRow>
                ))}

                {/* El subtotal del rubro va sobre TODOS sus ítems activos, no sobre
                    los que quedaron a la vista: filtrar por origen cambia la tabla,
                    no lo que cuesta el rubro. */}
                {subtotal ? (
                  <TableRow className="bg-neutral-100 font-semibold">
                    <TableCell colSpan={7}>Subtotal de {nombreRubro.toLowerCase()}</TableCell>
                    <TableCell numeric>{subtotal.monto}</TableCell>
                    <TableCell colSpan={4} className="text-xs font-normal text-neutral-500">
                      {subtotal.sinPrecio === 0
                        ? 'Todos los ítems del rubro tienen precio.'
                        : subtotal.sinPrecio === 1
                          ? 'No incluye 1 ítem sin precio.'
                          : `No incluye ${subtotal.sinPrecio} ítems sin precio.`}
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          )}
        </div>

        <div className="min-w-0 xl:sticky xl:top-4">
          <PanelVisor
            laminaId={enPanel?.laminaId ?? null}
            // La referencia sale del estado o de la constante de módulo:
            // nunca un `[]` nuevo por render (ver `SIN_DESTACADOS`).
            destacados={enPanel?.destacados ?? SIN_DESTACADOS}
            etiqueta={enPanel?.etiqueta ?? null}
            colapsable
          />
        </div>
      </div>

      {puedeEditar ? (
        <Dialog
          open={dialogoAlta}
          onClose={() => setDialogoAlta(false)}
          title={`Agregar ítem a ${nombreRubro.toLowerCase()}`}
          footer={
            <>
              <Button variant="ghost" onClick={() => setDialogoAlta(false)} disabled={pendiente}>
                Cancelar
              </Button>
              <Button onClick={crearItem} disabled={pendiente}>
                {pendiente ? 'Agregando…' : 'Agregar'}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="text-sm text-neutral-600">
              Un ítem cargado a mano no tiene fuente en los planos: queda marcado como tuyo y el
              recómputo no lo pisa.
            </p>
            <Input
              label="Descripción"
              placeholder="Zócalo de madera 7 cm"
              value={descripcion}
              onChange={(evento) => setDescripcion(evento.target.value)}
              disabled={pendiente}
            />
            <Select
              label="Unidad"
              value={unidad}
              onChange={(evento) => setUnidad(evento.target.value as Unidad)}
              disabled={pendiente}
            >
              {UNIDADES.map((valor) => (
                <option key={valor} value={valor}>
                  {ETIQUETA_UNIDAD[valor]} — {NOMBRE_UNIDAD[valor]}
                </option>
              ))}
            </Select>
            <Input
              label="Cantidad neta"
              inputMode="decimal"
              placeholder="30,5"
              value={cantNeta}
              onChange={(evento) => setCantNeta(evento.target.value)}
              disabled={pendiente}
            />
            <Input
              label="Desperdicio (%)"
              inputMode="decimal"
              value={desperdicioPct}
              onChange={(evento) => setDesperdicioPct(evento.target.value)}
              disabled={pendiente}
            />
            {errorAlta ? <p className="text-sm text-red-700">{errorAlta}</p> : null}
          </div>
        </Dialog>
      ) : null}

      {/* Ni el diálogo de alta ni el de aprobación se montan para quien no
          puede: sin botón que los abra serían DOM muerto que igual se serializa
          en cada render. */}
      {puedeAprobar ? (
        <Dialog
          open={dialogoAprobacion}
          onClose={() => setDialogoAprobacion(false)}
          title={`Aprobar ${nombreRubro.toLowerCase()}`}
          footer={
            <>
              <Button
                variant="ghost"
                onClick={() => setDialogoAprobacion(false)}
                disabled={pendiente}
              >
                Cancelar
              </Button>
              <Button onClick={aprobar} disabled={pendiente}>
                {pendiente ? 'Aprobando…' : 'Aprobar rubro'}
              </Button>
            </>
          }
        >
          <p className="text-sm text-neutral-700">
            Vas a dar por bueno el cómputo de {nombreRubro.toLowerCase()}: queda registrado con tu
            usuario y la fecha. Podés seguir editando ítems después, pero la aprobación es lo que
            habilita pedir cotizaciones.
          </p>
        </Dialog>
      ) : null}
    </div>
  );
}
