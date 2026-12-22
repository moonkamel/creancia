import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { checkCollectiveProcedures, fetchBodaccNotices } from '@/server/bodacc';
import type { MailTransport, OutgoingMail } from '@/server/mail/transport';
import { createOrg, resetDb } from '../helpers/db';

const fixture = (name: string) => readFileSync(`tests/fixtures/${name}`, 'utf8');
let sent: OutgoingMail[];
const transport: MailTransport = { async send(m) { sent.push(m); return { id: String(sent.length) }; } };
let calls: string[];
const fakeFetch = (body: string, status = 200) =>
  (async (url: string | URL | Request) => {
    calls.push(String(url));
    return new Response(body, { status, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
const failingFetch = (async () => { calls.push('x'); throw new Error('réseau coupé'); }) as unknown as typeof fetch;

const NOW = new Date('2026-11-15T08:00:00Z');

async function setup(opts: { siren?: string | null; paid?: boolean } = {}) {
  const org = await createOrg();
  await prisma.user.create({ data: { email: 'marie@atelier.fr', organisationId: org.id, memberships: { create: { organisationId: org.id } } } });
  const client = await prisma.client.create({
    data: { organisationId: org.id, name: 'Studio Néon', siren: opts.siren === undefined ? '552100554' : opts.siren, email: 'compta@neon.fr', commercant: 'OUI' },
  });
  const step = await prisma.scenario.create({
    data: { organisationId: org.id, activatedAt: new Date(), steps: { create: { kind: 'RELANCE', offsetDays: 8, subjectTemplate: 's', bodyTemplate: 'b' } } },
    include: { steps: true },
  });
  const invoice = await prisma.invoice.create({
    data: { organisationId: org.id, clientId: client.id, number: 'F-1011', issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 1230000 },
  });
  if (opts.paid) await prisma.payment.create({ data: { invoiceId: invoice.id, date: '2026-10-10', amount: 1230000, source: 'MANUEL' } });
  const message = await prisma.message.create({
    data: {
      organisationId: org.id, invoiceId: invoice.id, stepId: step.steps[0].id, kind: 'RELANCE', status: 'PLANIFIE',
      subject: 's', body: 'b', aiUsed: false, requiresApproval: false, plannedFor: '2026-11-16',
    },
  });
  return { org, client, invoice, message };
}

describe('BODACC', () => {
  beforeEach(async () => {
    await resetDb();
    sent = [];
    calls = [];
  });

  it('lit les annonces et ignore une annonce illisible', async () => {
    const notices = await fetchBodaccNotices('552100554', fakeFetch(fixture('bodacc-ouverture-rj.json')));
    expect(notices).toHaveLength(2);
    expect(notices[0]).toMatchObject({ publishedOn: '2026-10-02', family: 'collective', judgmentFamily: "Jugement d'ouverture" });
    expect(calls[0]).toContain('bodacc-datadila.opendatasoft.com');
    expect(calls[0]).toContain('552100554');
  });

  it('HTTP en erreur : exception', async () => {
    await expect(fetchBodaccNotices('552100554', fakeFetch('oups', 500))).rejects.toThrow();
  });

  it('détecte une procédure collective, arrête les relances et prévient le dirigeant', async () => {
    const { client, message } = await setup();
    const r = await checkCollectiveProcedures('2026-11-15', NOW, { fetchImpl: fakeFetch(fixture('bodacc-ouverture-rj.json')), transport });
    expect(r).toEqual({ checked: 1, detected: 1, failed: 0 });
    const c = await prisma.client.findUniqueOrThrow({ where: { id: client.id } });
    expect(c.collectiveProcedurePublishedAt).toBe('2026-10-02');
    expect(c.bodaccCheckedAt).toEqual(NOW);
    expect((await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).status).toBe('ANNULE');
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('marie@atelier.fr');
    expect(sent[0].text).toContain('02/12/2026');
    expect(await prisma.auditEvent.count({ where: { action: 'bodacc.procedure_detectee' } })).toBe(1);

    // Recontrôle seulement 7 jours plus tard.
    const later = await checkCollectiveProcedures('2026-11-20', new Date('2026-11-20T08:00:00Z'), { fetchImpl: fakeFetch(fixture('bodacc-vide.json')), transport });
    expect(later.checked).toBe(0);
    const week = await checkCollectiveProcedures('2026-11-23', new Date('2026-11-23T08:00:00Z'), { fetchImpl: fakeFetch(fixture('bodacc-vide.json')), transport });
    expect(week.checked).toBe(1);
    // Jamais effacée automatiquement, pas de second e-mail.
    expect((await prisma.client.findUniqueOrThrow({ where: { id: client.id } })).collectiveProcedurePublishedAt).toBe('2026-10-02');
    expect(sent).toHaveLength(1);
  });

  it("échec de l'alerte au dirigeant : le contrôle continue et l'échec est journalisé", async () => {
    const { client } = await setup();
    const broken: MailTransport = { async send() { throw new Error('transport en panne'); } };
    const r = await checkCollectiveProcedures('2026-11-15', NOW, { fetchImpl: fakeFetch(fixture('bodacc-ouverture-rj.json')), transport: broken });
    expect(r).toEqual({ checked: 1, detected: 1, failed: 0 });
    expect((await prisma.client.findUniqueOrThrow({ where: { id: client.id } })).collectiveProcedurePublishedAt).toBe('2026-10-02');
    expect(await prisma.auditEvent.count({ where: { action: 'bodacc.alerte_echec' } })).toBe(1);
  });

  it("chaque requête au BODACC est bornée dans le temps", async () => {
    let signal: AbortSignal | null | undefined;
    const spy = (async (_url: string | URL | Request, init?: RequestInit) => {
      signal = init?.signal;
      return new Response(fixture('bodacc-vide.json'), { status: 200 });
    }) as typeof fetch;
    await fetchBodaccNotices('552100554', spy);
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it('erreur réseau : rien ne change, client retenté', async () => {
    const { client, message } = await setup();
    const r = await checkCollectiveProcedures('2026-11-15', NOW, { fetchImpl: failingFetch, transport });
    expect(r).toEqual({ checked: 0, detected: 0, failed: 1 });
    const c = await prisma.client.findUniqueOrThrow({ where: { id: client.id } });
    expect(c.bodaccCheckedAt).toBeNull();
    expect(c.collectiveProcedurePublishedAt).toBeNull();
    expect((await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).status).toBe('PLANIFIE');
    expect(await prisma.auditEvent.count({ where: { action: 'bodacc.echec' } })).toBe(1);
  });

  it('client sans SIREN ou factures soldées : aucun appel', async () => {
    await setup({ siren: null });
    await checkCollectiveProcedures('2026-11-15', NOW, { fetchImpl: fakeFetch(fixture('bodacc-vide.json')), transport });
    await resetDb();
    await setup({ paid: true });
    await checkCollectiveProcedures('2026-11-15', NOW, { fetchImpl: fakeFetch(fixture('bodacc-vide.json')), transport });
    expect(calls).toHaveLength(0);
  });

  it('facture pas encore échue : aucun appel', async () => {
    const { invoice } = await setup();
    await prisma.invoice.update({ where: { id: invoice.id }, data: { dueDate: '2026-12-01' } });
    await checkCollectiveProcedures('2026-11-15', NOW, { fetchImpl: fakeFetch(fixture('bodacc-vide.json')), transport });
    expect(calls).toHaveLength(0);
  });
});

describe('BODACC dans le passage du moteur', () => {
  beforeEach(async () => {
    await resetDb();
    sent = [];
    calls = [];
  });

  it('le passage contrôle le BODACC avant les envois', async () => {
    const { runReminderTick } = await import('@/server/reminders/engine');
    const { message } = await setup();
    const report = await runReminderTick({
      today: '2026-11-15', now: NOW, transport, draft: null, gateway: null, fetchImpl: fakeFetch(fixture('bodacc-ouverture-rj.json')),
    });
    expect(report.bodacc).toEqual({ checked: 1, detected: 1, failed: 0 });
    expect((await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).status).toBe('ANNULE');
  });

  it('désactivé par CREANCIA_BODACC=off sans accès injecté', async () => {
    const { runReminderTick } = await import('@/server/reminders/engine');
    await setup();
    const report = await runReminderTick({ today: '2026-11-15', now: NOW, transport, draft: null, gateway: null });
    expect(process.env.CREANCIA_BODACC).toBe('off');
    expect(report.bodacc).toEqual({ checked: 0, detected: 0, failed: 0 });
  });
});
