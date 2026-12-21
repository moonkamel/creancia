import { prisma } from '@/server/db';

/**
 * Sérialise les décisions qui portent sur une même facture (échéancier, litige, envoi du dossier) :
 * le contrôle et la création se font sous un verrou PostgreSQL tenu jusqu'à la fin de la transaction.
 */
export async function withInvoiceLock<T>(invoiceId: string, fn: () => Promise<T>): Promise<T> {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${invoiceId}))`;
      return fn();
    },
    { timeout: 20_000, maxWait: 20_000 },
  );
}
