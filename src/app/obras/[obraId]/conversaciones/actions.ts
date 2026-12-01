'use server';

/**
 * Endpoints de las conversaciones con proveedores (PRD §8.7).
 *
 * Mismo reparto que el resto del workspace: en un archivo `'use server'` todo
 * export es un endpoint, así que la lógica del hilo vive en
 * `@/lib/outreach/threads` (lectura, P5) y `@/lib/compulsa/flujo` (escritura,
 * P5 — incluido `cambiarEstadoContactoCore`). Acá van solo los envoltorios:
 * sesión, obra del estudio, actor con el rol de la sesión, revalidación.
 */
import { z } from 'zod';

import { getDb, type Db } from '@/db/client';
import { esUuid, ObraNoEncontradaError, requireObra, requireUser } from '@/lib/auth/guards';
import {
  cambiarEstadoContactoCore,
  ESTADOS_A_MANO,
  EstadoContactoInvalidoError,
  registrarMensajeEntrante,
  RolInsuficienteError,
  type ActorCompulsa,
} from '@/lib/compulsa/flujo';
import { ContactoNoEncontradoError } from '@/lib/outreach/threads';

export type ResultadoAccionConversacion = { ok: true } | { ok: false; error: string };

export type { EstadoAMano } from '@/lib/compulsa/flujo';

const zUuid = z.string().refine(esUuid, 'Identificador inválido.');
const PAYLOAD_ILEGIBLE = 'No pude leer de qué conversación se trata.';

async function contexto(obraId: string): Promise<{ db: Db; obraId: string; actor: ActorCompulsa }> {
  const { usuario, estudio } = await requireUser();
  const obra = await requireObra(obraId);
  return {
    db: await getDb(),
    obraId: obra.id,
    actor: { usuarioId: usuario.id, email: usuario.email, rol: usuario.rol, estudioId: estudio.id },
  };
}

function mensajeDeDominio(error: unknown): string | null {
  if (
    error instanceof RolInsuficienteError ||
    error instanceof ContactoNoEncontradoError ||
    error instanceof ObraNoEncontradaError ||
    error instanceof RangeError
  ) {
    return error.message;
  }
  return null;
}

async function revalidar(obraId: string, contactoId: string, compulsaId: string): Promise<void> {
  const { revalidatePath } = await import('next/cache');
  revalidatePath(`/obras/${obraId}/conversaciones`);
  revalidatePath(`/obras/${obraId}/conversaciones/${contactoId}`);
  revalidatePath(`/obras/${obraId}/compulsas/${compulsaId}`);
}

// ---------------------------------------------------------------------------
// Server Actions
// ---------------------------------------------------------------------------

const zEntrante = z.object({
  obraId: zUuid,
  contactoId: zUuid,
  cuerpo: z
    .string()
    .min(1, 'Escribí lo que contestó el proveedor.')
    .max(200_000, 'El mensaje es demasiado largo.'),
});

/**
 * Registra lo que contestó el proveedor, tal cual lo escribió.
 *
 * El core guarda el texto **crudo** y no cambia el estado del contacto: que haya
 * escrito no es que haya cotizado (P5).
 */
export async function registrarMensajeEntranteAction(
  entrada: unknown,
): Promise<ResultadoAccionConversacion> {
  const parseo = zEntrante.safeParse(entrada);
  if (!parseo.success) {
    return { ok: false, error: parseo.error.issues[0]?.message ?? PAYLOAD_ILEGIBLE };
  }

  const ctx = await contexto(parseo.data.obraId);
  try {
    const { contacto } = await registrarMensajeEntrante(
      ctx.db,
      ctx.actor,
      parseo.data.contactoId,
      parseo.data.cuerpo,
    );
    await revalidar(ctx.obraId, contacto.id, contacto.compulsaId);
    return { ok: true };
  } catch (error) {
    const mensaje = mensajeDeDominio(error);
    if (!mensaje) throw error;
    return { ok: false, error: mensaje };
  }
}

const zEstado = z.object({
  obraId: zUuid,
  contactoId: zUuid,
  estado: z.enum(ESTADOS_A_MANO),
});

export async function cambiarEstadoContactoAction(
  entrada: unknown,
): Promise<ResultadoAccionConversacion> {
  const parseo = zEstado.safeParse(entrada);
  if (!parseo.success) return { ok: false, error: PAYLOAD_ILEGIBLE };

  const ctx = await contexto(parseo.data.obraId);
  try {
    const contacto = await cambiarEstadoContactoCore(
      ctx.db,
      ctx.actor,
      parseo.data.contactoId,
      parseo.data.estado,
    );
    await revalidar(ctx.obraId, contacto.id, contacto.compulsaId);
    return { ok: true };
  } catch (error) {
    if (error instanceof EstadoContactoInvalidoError) return { ok: false, error: error.message };
    const mensaje = mensajeDeDominio(error);
    if (!mensaje) throw error;
    return { ok: false, error: mensaje };
  }
}
