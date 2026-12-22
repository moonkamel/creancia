import { prisma } from '@/server/db';

const PENDING_STATUSES = ['PLANIFIE', 'A_VALIDER', 'APPROUVE', 'REPORTE'] as const;

/** Annule les relances prévues d'une facture (à utiliser aussi dans une transaction). */
export function cancelPendingMessages(invoiceId: string, reason: string) {
  return prisma.message.updateMany({ where: { invoiceId, status: { in: [...PENDING_STATUSES] } }, data: { status: 'ANNULE', cancelReason: reason } });
}
