import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import type { MailTransport, OutgoingMail } from '@/server/mail/transport';
import { runReminderTick } from '@/server/reminders/engine';
import { approveMessage, markPaidFromMessage, refuseMessage, setPaused } from '@/server/reminders/decisions';
import { addPayment } from '@/server/repos/invoices';
import { ensureScenario, setActivation } from '@/server/repos/scenarios';
import { signToken } from '@/server/tokens';
import LinkPage from '@/app/v/[token]/page';
import { createOrg, resetDb } from '../helpers/db';

let sent: OutgoingMail[];
const transport: MailTransport = { async send(m) { sent.push(m); return { id: 'x' }; } };
const tick = (today: string) => runReminderTick({ today, now: new Date(`${today}T08:00:00Z`), transport, draft: null });

async function setup(amountTtc = 480000) {
  const org = await createOrg();
  await prisma.organisation.update({ where: { id: org.id }, data: { iban: 'FR7630006000011234567890189' } });
  await prisma.user.create({ data: { email: 'marie@atelier.fr', organisationId: org.id, memberships: { create: { organisationId: org.id } } } });
  await ensureScenario(org.id);
  await setActivation(org.id, true);
  const client = await prisma.client.create({ data: { organisationId: org.id, name: 'Dupont BTP', commercant: 'OUI', email: 'compta@dupont.fr' } });
  const invoice = await prisma.invoice.create({
    data: { organisationId: org.id, clientId: client.id, number: 'F-1001', issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc },
  });
  return { org, invoice };
}
const only = async () => (await prisma.message.findMany())[0];
const toClient = () => sent.filter((m) => m.to === 'compta@dupont.fr');

describe('décisions', () => {
  beforeEach(async () => {
    await resetDb();
    sent = [];
  });

  it('approuver un message en attente', async () => {
    await setup(1230000);
    await tick('2026-10-01');
    const m = await only();
    expect(m.status).toBe('A_VALIDER');
    expect(await approveMessage(m.id, 'marie@atelier.fr', '2026-10-01')).toEqual({ ok: true });
    const after = await only();
    expect(after.status).toBe('APPROUVE');
    expect(after.decidedBy).toBe('marie@atelier.fr');
    await tick('2026-10-02');
    expect(toClient()).toHaveLength(1);
    expect(await approveMessage(m.id, 'marie@atelier.fr', '2026-10-02')).toMatchObject({ ok: false });
  });

  it('approuver un message reporté : il part au prochain passage', async () => {
    await setup(1230000);
    await tick('2026-10-01');
    await tick('2026-10-04');
    const m = await only();
    expect(m.status).toBe('REPORTE');
    await approveMessage(m.id, 'marie@atelier.fr', '2026-10-06');
    expect((await only()).plannedFor).toBe('2026-10-06');
    await tick('2026-10-06');
    expect(toClient()).toHaveLength(1);
  });

  it('refuser', async () => {
    await setup(1230000);
    await tick('2026-10-01');
    const m = await only();
    expect(await refuseMessage(m.id, 'marie@atelier.fr')).toEqual({ ok: true });
    expect((await only()).status).toBe('ANNULE');
    expect((await only()).cancelReason).toBe("Refusé par l'entreprise");
  });

  it('« déjà payée » : paiement du solde et plus aucun envoi', async () => {
    const { invoice } = await setup();
    await tick('2026-09-25');
    const m = await only();
    await markPaidFromMessage(m.id, 'lien-email', '2026-09-25');
    const payments = await prisma.payment.findMany({ where: { invoiceId: invoice.id } });
    expect(payments).toEqual([expect.objectContaining({ amount: 480000, date: '2026-09-25', source: 'MANUEL' })]);
    expect((await only()).status).toBe('ANNULE');
    await tick('2026-09-26');
    await tick('2026-10-01');
    expect(toClient()).toHaveLength(0);
  });

  it('reprendre après un paiement partiel relance la planification', async () => {
    const { org, invoice } = await setup();
    await addPayment(invoice.id, { date: '2026-09-20', amount: 10000 }, 'MANUEL');
    expect((await tick('2026-10-01')).planned).toBe(0);
    await setPaused(org.id, invoice.id, false, 'marie@atelier.fr');
    expect((await tick('2026-10-01')).planned).toBe(1);
    await setPaused(org.id, invoice.id, true, 'marie@atelier.fr');
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).remindersPaused).toBe(true);
  });

  it('setPaused refuse la facture d’une autre entreprise', async () => {
    const { invoice } = await setup();
    const other = await createOrg({ siren: '552100554', name: 'Autre' });
    await expect(setPaused(other.id, invoice.id, true, 'x')).rejects.toThrow();
  });

  it('la page du lien ne modifie rien', async () => {
    const { invoice } = await setup();
    await tick('2026-09-25');
    const m = await only();
    const before = JSON.stringify(await prisma.message.findMany());
    await LinkPage({ params: Promise.resolve({ token: signToken(m.id) }) });
    expect(JSON.stringify(await prisma.message.findMany())).toBe(before);
    expect(await prisma.payment.count({ where: { invoiceId: invoice.id } })).toBe(0);
  });
});
