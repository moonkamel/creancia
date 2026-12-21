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

/**
 * Sérialise les décisions qui portent sur une même facture (échéancier, litige, envoi du dossier) :
 * le contrôle et la création se font sous un verrou PostgreSQL tenu jusqu'à la fin de la transaction.
 */
export async function withInvoiceLock<T>(invoiceId: string, fn: () => Promise<T>): Promise<T> {
  await acquire();
  try {
    return await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${invoiceId}))`;
        return fn();
      },
      { timeout: 20_000, maxWait: 20_000 },
    );
  } finally {
    release();
  }
}
