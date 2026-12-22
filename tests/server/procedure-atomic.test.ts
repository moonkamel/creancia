import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';
import { prisma } from '@/server/db';
import type { MailTransport } from '@/server/mail/transport';
import { sendDossier } from '@/server/procedure/service';
import { createOrg, resetDb } from '../helpers/db';

const fail = vi.hoisted(() => ({ zip: false }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const orig = await importOriginal<typeof import('node:fs/promises')>();
  const writeFile: typeof orig.writeFile = async (file, data, options) => {
    if (fail.zip && String(file).endsWith('.zip')) throw new Error('ENOSPC: no space left on device');
    return orig.writeFile(file, data, options);
  };
  return { ...orig, default: { ...orig, writeFile }, writeFile };
});

const sent: string[] = [];
const transport: MailTransport = { async send(m) { sent.push(m.to); return { id: String(sent.length) }; } };

beforeEach(async () => {
  await resetDb();
  fail.zip = false;
  sent.length = 0;
});

it("échec d'écriture de l'archive : aucune procédure créée, un nouvel envoi reste possible", async () => {
  await prisma.bailiff.deleteMany();
  await prisma.referenceRate.createMany({ data: [{ start: '2026-07-01', bceRefiPct: 2.4, legalRateProPct: 3 }] });
  const bailiff = await prisma.bailiff.create({ data: { name: 'Maître Alpha', office: 'Étude Alpha', email: 'alpha@exemple.test' } });
  const org = await createOrg({ commercant: 'OUI' });
  await prisma.organisation.update({ where: { id: org.id }, data: { bailiffId: bailiff.id } });
  const client = await prisma.client.create({ data: { organisationId: org.id, name: 'Studio Néon', email: 'c@neon.fr', commercant: 'OUI' } });
  const invoice = await prisma.invoice.create({
    data: { organisationId: org.id, clientId: client.id, number: 'F-1', issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 100000 },
  });
  const dir = path.join(process.env.UPLOAD_DIR ?? './uploads/test', org.id);
  mkdirSync(dir, { recursive: true });
  for (const type of ['FACTURE', 'PREUVE_RECEPTION'] as const) {
    const filePath = path.join(dir, `${type}.pdf`);
    writeFileSync(filePath, `%PDF- ${type}`);
    await prisma.proofPiece.create({ data: { invoiceId: invoice.id, type, filePath, originalName: `${type}.pdf`, source: 'UTILISATEUR' } });
  }
  const opts = { today: '2026-11-20', now: new Date('2026-11-20T09:00:00Z'), transport };

  fail.zip = true;
  await expect(sendDossier(org.id, invoice.id, 'marie', opts)).rejects.toThrow('ENOSPC');
  expect(await prisma.procedure.count({ where: { invoiceId: invoice.id } })).toBe(0);
  expect(sent).toEqual([]);

  fail.zip = false;
  const r = await sendDossier(org.id, invoice.id, 'marie', opts);
  expect(r.ok).toBe(true);
  expect(await prisma.procedure.count({ where: { invoiceId: invoice.id } })).toBe(1);
});
