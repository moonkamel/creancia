import { prisma } from '@/server/db';

/**
 * Sections verrouillées simultanées dans ce processus. Chacune tient une connexion (la transaction du verrou)
 * et en emprunte d'autres pour ses requêtes : au-delà, le pool (10 connexions) pourrait s'épuiser et tout bloquer.
 */
const MAX_LOCKED_SECTIONS = 4;
let active = 0;
const waiting: Array<() => void> = [];

async function acquire(): Promise<void> {
  if (active < MAX_LOCKED_SECTIONS) {
    active++;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
}

function release(): void {
  const next = waiting.shift();
  if (next) next();
  else active--;
}

/** Attente maximale du verrou, puis durée pendant laquelle il est garanti : bien au-delà d'un appel à Brevo. */
export const LOCK_LIMITS = { waitMs: 20_000, holdMs: 60_000 };

/** Verrou non obtenu : la section n'a pas été exécutée, rien n'a été écrit ni envoyé. */
export class InvoiceBusyError extends Error {
  constructor(cause: unknown) {
    super('Cette facture est en cours de traitement : réessayez dans un instant.', { cause });
    this.name = 'InvoiceBusyError';
  }
}

/**
 * Sérialise les décisions qui portent sur une même facture (échéancier, litige, envoi du dossier) :
 * le contrôle et la création se font sous un verrou PostgreSQL tenu jusqu'à la fin de la transaction.
 * `fn` écrit hors de cette transaction : une fois terminée, son résultat est acquis même si le verrou a expiré.
 */
export async function withInvoiceLock<T>(invoiceId: string, fn: () => Promise<T>, limits = LOCK_LIMITS): Promise<T> {
  await acquire();
  let started = false;
  let done: { value: T } | null = null;
  try {
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('lock_timeout', ${String(limits.waitMs)}, true)`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${invoiceId}))`;
        started = true;
        done = { value: await fn() };
      },
      { timeout: limits.waitMs + limits.holdMs, maxWait: limits.waitMs },
    );
  } catch (e) {
    if (!started) throw new InvoiceBusyError(e);
    if (!done) throw e;
    console.error(`[verrou] expiré pendant le traitement de la facture ${invoiceId}`, e);
  } finally {
    release();
  }
  return done!.value;
}
