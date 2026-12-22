import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { UncertainSendError } from '@/server/mail/transport';
import { SMS_MONTHLY_LIMIT, debtorLinkOfSms, sendReminderSms, smsSentLately } from '@/server/sms/send';
import { verifyDebtorToken } from '@/server/tokens';
import { brevoSms, type OutgoingSms, type SmsTransport } from '@/server/sms/transport';
import { ensureScenario } from '@/server/repos/scenarios';
import { createOrg, resetDb } from '../helpers/db';

const now = new Date('2026-11-16T10:00:00Z');
let sent: OutgoingSms[];
let failure: Error | null;
const sms: SmsTransport = { async send(m) { if (failure) throw failure; sent.push(m); return { id: '7' }; } };
let orgId: string;
let clientId: string;

async function reminder(number: string, sentAt: string, kind: 'RELANCE' | 'RELANCE_FERME' | 'CONSTAT' | 'MISE_EN_DEMEURE' = 'RELANCE') {
  const step = await prisma.scenarioStep.findFirstOrThrow({ where: { kind } });
  const invoice = await prisma.invoice.upsert({
    where: { organisationId_number: { organisationId: orgId, number } }, update: {},
    create: { organisationId: orgId, clientId, number, issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 480000 },
  });
  await prisma.message.create({
    data: { organisationId: orgId, invoiceId: invoice.id, stepId: step.id, kind, status: 'ENVOYE', subject: 's', body: 'b', aiUsed: false, requiresApproval: false, plannedFor: sentAt.slice(0, 10), sentAt: new Date(sentAt) },
  });
  return invoice.id;
}

beforeEach(async () => {
  await resetDb();
  [sent, failure] = [[], null];
  orgId = (await createOrg()).id;
  await prisma.organisation.update({ where: { id: orgId }, data: { smsEnabled: true } });
  await ensureScenario(orgId);
  await prisma.scenario.updateMany({ data: { activatedAt: now } });
  clientId = (await prisma.client.create({ data: { organisationId: orgId, name: 'Dupont', email: 'c@dupont.fr', phone: '+33612345678' } })).id;
});

describe('SMS de relance', () => {
  it('deux jours après l’e-mail, une seule fois, avec un lien court vers la facture', async () => {
    const id = await reminder('F-1', '2026-11-13T08:00:00Z');
    expect(await sendReminderSms(now, sms)).toEqual({ sent: 1, failed: 0 });
    expect(await sendReminderSms(now, sms)).toEqual({ sent: 0, failed: 0 });
    expect(sent[0]).toMatchObject({ to: '+33612345678', sender: 'AtelierVert' });
    const code = /\/s\/([\w-]+)$/.exec(sent[0].text)![1];
    expect(verifyDebtorToken((await debtorLinkOfSms(code, now))!.split('/d/')[1], now)).toEqual({ invoiceId: id });
    expect(await debtorLinkOfSms(code, new Date('2027-02-01'))).toBeNull();
    expect(await debtorLinkOfSms('x', now)).toBeNull();
  });
  it('jamais trop tôt, trop tard, après une simple information ou une mise en demeure', async () => {
    await reminder('F-1', '2026-11-15T08:00:00Z');
    await reminder('F-2', '2026-11-01T08:00:00Z');
    await reminder('F-3', '2026-11-13T08:00:00Z', 'CONSTAT');
    await reminder('F-4', '2026-11-13T08:00:00Z', 'MISE_EN_DEMEURE');
    await sendReminderSms(now, sms);
    expect(sent).toEqual([]);
  });
  it('jamais la nuit, ni sans accord du dirigeant, ni si un paiement est arrivé', async () => {
    const id = await reminder('F-1', '2026-11-13T08:00:00Z');
    await sendReminderSms(new Date('2026-11-15T21:00:00Z'), sms);
    await prisma.organisation.update({ where: { id: orgId }, data: { smsEnabled: false } });
    await sendReminderSms(now, sms);
    await prisma.organisation.update({ where: { id: orgId }, data: { smsEnabled: true } });
    await prisma.payment.create({ data: { invoiceId: id, date: '2026-11-14', amount: 1000, source: 'MANUEL' } });
    await sendReminderSms(now, sms);
    expect(sent).toEqual([]);
  });
  it('un seul par semaine et par téléphone, même pour plusieurs factures', async () => {
    await reminder('F-1', '2026-11-13T08:00:00Z');
    await reminder('F-2', '2026-11-13T09:00:00Z');
    expect(await sendReminderSms(now, sms)).toEqual({ sent: 1, failed: 0 });
  });
  it('banque pas relue : attend', async () => {
    await reminder('F-1', '2026-11-13T08:00:00Z');
    await prisma.bankLink.create({ data: { organisationId: orgId, providerUserId: 'u', connectedAt: new Date('2026-11-01') } });
    expect(await sendReminderSms(now, sms)).toEqual({ sent: 0, failed: 0 });
  });
  it('issue incertaine : jamais renvoyé', async () => {
    await reminder('F-1', '2026-11-13T08:00:00Z');
    failure = new UncertainSendError('délai dépassé');
    expect(await sendReminderSms(now, sms)).toEqual({ sent: 0, failed: 1 });
    failure = null;
    expect(await sendReminderSms(now, sms)).toEqual({ sent: 0, failed: 0 });
    expect((await prisma.smsMessage.findFirstOrThrow()).error).toMatch(/ne sera pas renvoyé/);
  });
  it('issue incertaine : compte comme un SMS reçu', async () => {
    await reminder('F-1', '2026-11-13T08:00:00Z');
    await reminder('F-2', '2026-11-13T09:00:00Z');
    let calls = 0;
    await sendReminderSms(now, { async send() { calls++; throw new UncertainSendError('délai dépassé'); } });
    expect(calls).toBe(1);
    expect(await smsSentLately(orgId, now)).toBe(1);
  });
  it('échéance repoussée : pas de SMS', async () => {
    const id = await reminder('F-1', '2026-11-13T08:00:00Z');
    await prisma.invoice.update({ where: { id }, data: { dueDate: '2026-12-01' } });
    await sendReminderSms(now, sms);
    expect(sent).toEqual([]);
  });
  it('le lien court ne prolonge pas l’accès au-delà de 60 jours', async () => {
    await reminder('F-1', '2026-11-13T08:00:00Z');
    await sendReminderSms(now, sms);
    const code = /\/s\/([\w-]+)$/.exec(sent[0].text)![1];
    const link = (await debtorLinkOfSms(code, new Date('2027-01-10')))!;
    const token = link.split('/d/')[1];
    expect(verifyDebtorToken(token, new Date('2027-01-14'))).toHaveProperty('invoiceId');
    expect(verifyDebtorToken(token, new Date('2027-01-16'))).toEqual({ error: 'EXPIRE' });
  });
  it('plafond mensuel', async () => {
    const id = await reminder('F-0', '2026-10-05T08:00:00Z', 'CONSTAT');
    const steps = await prisma.scenarioStep.findMany();
    const other = await prisma.client.create({ data: { organisationId: orgId, name: 'Autre' } });
    for (let i = 0; i < SMS_MONTHLY_LIMIT; i++) {
      const inv = await prisma.invoice.create({ data: { organisationId: orgId, clientId: other.id, number: `X-${i}`, issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 100 } });
      const m = await prisma.message.create({ data: { organisationId: orgId, invoiceId: inv.id, stepId: steps[0].id, kind: 'RELANCE', status: 'ENVOYE', subject: 's', body: 'b', aiUsed: false, requiresApproval: false, plannedFor: '2026-11-01' } });
      await prisma.smsMessage.create({ data: { organisationId: orgId, invoiceId: inv.id, messageId: m.id, phone: '+33600000000', text: 't', code: `c${i}`, status: 'ENVOYE', createdAt: new Date('2026-11-05') } });
    }
    await reminder('F-1', '2026-11-13T08:00:00Z');
    await sendReminderSms(now, sms);
    expect(id && sent).toEqual([]);
  });
  it('Brevo : crédit épuisé, refus et doute distingués', async () => {
    const reply = (status: number, body: unknown) => brevoSms('k', (async () => Response.json(body, { status })) as unknown as typeof fetch).send({ to: '+33612345678', sender: 'A', text: 't' });
    expect(await reply(201, { messageId: 12 })).toEqual({ id: '12' });
    await expect(reply(402, { code: 'not_enough_credits' })).rejects.toThrow(/Crédit SMS épuisé/);
    await expect(reply(500, {})).rejects.toBeInstanceOf(UncertainSendError);
  });
});
