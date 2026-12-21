import { beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/server/db';
import { reportDispute } from '@/server/debtor/actions';
import type { MailTransport, OutgoingMail } from '@/server/mail/transport';
import { sendDossier } from '@/server/procedure/service';
import { resetDb } from '../helpers/db';
import { BOSS, setupProcedureFixture } from '../helpers/procedure-fixture';

// Simule la course : l'état de la facture est lu avant que le dossier ne parte.
const stale = vi.hoisted(() => ({ on: false }));
vi.mock('@/server/reminders/state', async (importOriginal) => {
  const orig = await importOriginal<typeof import('@/server/reminders/state')>();
  return {
    ...orig,
    loadInvoiceState: async (id: string) => {
      const s = await orig.loadInvoiceState(id);
      return stale.on && s ? { ...s, procedures: [] } : s;
    },
  };
});

const TODAY = '2026-11-20';
const NOW = new Date('2026-11-20T09:00:00Z');
let sent: OutgoingMail[];
const transport: MailTransport = { async send(m) { sent.push(m); return { id: String(sent.length) }; } };

beforeEach(async () => {
  await resetDb();
  sent = [];
  stale.on = false;
});

describe('litige pendant une procédure', () => {
  it("dossier parti entre la lecture de la facture et l'enregistrement du litige : le dirigeant est quand même prévenu", async () => {
    const { org, invoice } = await setupProcedureFixture();
    await sendDossier(org.id, invoice.id, BOSS, { today: TODAY, now: NOW, transport });
    sent = [];
    stale.on = true;
    const r = await reportDispute(invoice.id, { reason: 'DEJA_PAYE', comment: '', files: [] }, TODAY, transport);
    expect(r.ok).toBe(true);
    expect(sent.filter((m) => m.to === BOSS && m.text.includes('Prévenez votre commissaire de justice'))).toHaveLength(1);
    expect(await prisma.auditEvent.count({ where: { action: 'procedure.litige' } })).toBe(1);
  });

  it("injonction de payer : l'alerte ne parle pas de procédure sans juge", async () => {
    const { org, invoice } = await setupProcedureFixture();
    await sendDossier(org.id, invoice.id, BOSS, { today: TODAY, now: NOW, transport });
    await prisma.procedure.updateMany({ data: { type: 'INJONCTION_DE_PAYER' } });
    sent = [];
    await reportDispute(invoice.id, { reason: 'DEJA_PAYE', comment: '', files: [] }, TODAY, transport);
    const alert = sent.find((m) => m.to === BOSS && m.text.includes('Prévenez votre commissaire de justice'));
    expect(alert?.text).not.toContain('sans juge');
    expect(alert?.text).toContain('le juge en sera informé');
  });

  it("message au client : neutre, quel que soit le nom de l'entreprise", async () => {
    const { invoice } = await setupProcedureFixture();
    const r = await reportDispute(invoice.id, { reason: 'DEJA_PAYE', comment: '', files: [] }, TODAY, transport);
    expect(r.ok && r.message).not.toContain('prévenue');
  });
});
