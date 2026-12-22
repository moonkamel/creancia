import { prisma } from '@/server/db';

/** Vide toutes les tables métier (base de test uniquement). */
export async function resetDb(): Promise<void> {
  if (!process.env.DATABASE_URL?.includes('creancia_test')) {
    throw new Error('resetDb refuse de vider une base qui n’est pas creancia_test');
  }
  await prisma.$executeRawUnsafe(
    'TRUNCATE "Letter","SmsMessage","BankTransaction","BankLink","InvoicingLink","Invitation","Membership","InvoiceDraft","InboundEmail","SepaHold","ProcedureEvent","Procedure","Installment","PaymentPlan","Dispute","Message","ScenarioStep","Scenario","AuditEvent","ProofPiece","Payment","Invoice","Client","Session","Account","VerificationToken","User","Organisation","ReferenceRate" CASCADE',
  );
}

export async function createOrg(overrides: Partial<{ siren: string; name: string; commercant: 'OUI' | 'NON' | 'A_CONFIRMER' }> = {}) {
  return prisma.organisation.create({
    data: { siren: overrides.siren ?? '732829320', name: overrides.name ?? 'Atelier Vert', commercant: overrides.commercant ?? 'OUI' },
  });
}
