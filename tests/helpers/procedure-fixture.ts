import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { prisma } from '@/server/db';
import { ensureScenario, setActivation } from '@/server/repos/scenarios';
import { createOrg } from './db';

export const BOSS = 'marie@atelier.fr';
export const BAILIFF = 'alpha@exemple.test';

/** Entreprise commerçante avec son commissaire, une facture prête pour la procédure sans juge et une relance planifiée. */
export async function setupProcedureFixture() {
  await prisma.bailiff.deleteMany();
  await prisma.referenceRate.createMany({
    data: [
      { start: '2026-01-01', bceRefiPct: 2.15, legalRateProPct: 3 },
      { start: '2026-07-01', bceRefiPct: 2.4, legalRateProPct: 3 },
    ],
  });
  const bailiff = await prisma.bailiff.create({ data: { name: 'Maître Alpha', office: 'Étude Alpha, Lyon', email: BAILIFF } });
  const org = await createOrg({ commercant: 'OUI' });
  await prisma.organisation.update({ where: { id: org.id }, data: { iban: 'FR7630006000011234567890189', bailiffId: bailiff.id } });
  await prisma.user.create({ data: { email: BOSS, organisationId: org.id, memberships: { create: { organisationId: org.id } } } });
  await ensureScenario(org.id);
  await setActivation(org.id, true);
  const client = await prisma.client.create({ data: { organisationId: org.id, name: 'Studio Néon', email: 'compta@neon.fr', commercant: 'OUI' } });
  const invoice = await prisma.invoice.create({
    data: { organisationId: org.id, clientId: client.id, number: 'F-1011', issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 1230000 },
  });
  const dir = path.join(process.env.UPLOAD_DIR ?? './uploads/test', org.id);
  mkdirSync(dir, { recursive: true });
  for (const type of ['FACTURE', 'PREUVE_RECEPTION'] as const) {
    const filePath = path.join(dir, `${type}.pdf`);
    writeFileSync(filePath, `%PDF- ${type}`);
    await prisma.proofPiece.create({ data: { invoiceId: invoice.id, type, filePath, originalName: `${type}.pdf`, source: 'UTILISATEUR' } });
  }
  const step = await prisma.scenarioStep.findFirstOrThrow({ where: { scenario: { organisationId: org.id }, kind: 'RELANCE' } });
  const constat = await prisma.scenarioStep.findFirstOrThrow({ where: { scenario: { organisationId: org.id }, kind: 'CONSTAT' } });
  await prisma.message.create({
    data: {
      organisationId: org.id, invoiceId: invoice.id, stepId: constat.id, kind: 'CONSTAT', status: 'ENVOYE',
      subject: 's', body: 'b', aiUsed: false, requiresApproval: false, plannedFor: '2026-10-02', sentAt: new Date('2026-10-02T08:00:00Z'),
    },
  });
  const planned = await prisma.message.create({
    data: {
      organisationId: org.id, invoiceId: invoice.id, stepId: step.id, kind: 'RELANCE', status: 'PLANIFIE',
      subject: 's', body: 'b', aiUsed: false, requiresApproval: false, plannedFor: '2026-11-21',
    },
  });
  return { org, client, invoice, bailiff, planned };
}

