import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { beforeEach, describe, expect, it } from 'vitest';
import { POST as downloadArchive } from '@/app/k/[token]/archive/route';
import DossierLinkPage from '@/app/k/[token]/page';
import { prisma } from '@/server/db';
import { reportDispute } from '@/server/debtor/actions';
import type { MailTransport, OutgoingMail } from '@/server/mail/transport';
import { recordStripePayment } from '@/server/payments/record';
import { addProcedureEvent, resendDossier, sendDossier } from '@/server/procedure/service';
import { runReminderTick } from '@/server/reminders/engine';
import { addPayment } from '@/server/repos/invoices';
import { ensureScenario, setActivation } from '@/server/repos/scenarios';
import { signDossierToken, verifyDebtorToken, verifyDossierToken, verifyToken } from '@/server/tokens';
import { createOrg, resetDb } from '../helpers/db';

const TODAY = '2026-11-20';
const NOW = new Date('2026-11-20T09:00:00Z');
const BOSS = 'marie@atelier.fr';
const BAILIFF = 'alpha@exemple.test';
let sent: OutgoingMail[];
let failFor: string | null;
const transport: MailTransport = {
  async send(m) {
    if (failFor && m.to === failFor) throw new Error('refusé');
    sent.push(m);
    return { id: String(sent.length) };
  },
};
const opts = { today: TODAY, now: NOW, transport };

async function setup() {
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
  await prisma.user.create({ data: { email: BOSS, organisationId: org.id } });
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

const inFlight = (invoiceId: string) =>
  prisma.message.count({ where: { invoiceId, status: { in: ['PLANIFIE', 'A_VALIDER', 'APPROUVE', 'REPORTE'] } } });

describe('envoi du dossier au commissaire de justice', () => {
  beforeEach(async () => {
    await resetDb();
    sent = [];
    failFor = null;
  });

  it('envoi complet', async () => {
    const { org, invoice, planned } = await setup();
    const r = await sendDossier(org.id, invoice.id, BOSS, opts);
    expect(r.ok).toBe(true);
    const procs = await prisma.procedure.findMany({ include: { events: true } });
    expect(procs).toHaveLength(1);
    expect(procs[0]).toMatchObject({ status: 'ENVOYEE', type: 'L126', invoiceId: invoice.id });
    expect(procs[0].events.map((e) => [e.status, e.date])).toEqual([['ENVOYEE', TODAY]]);
    expect(procs[0].bailiffMailedAt).toEqual(NOW);
    const toBailiff = sent.filter((m) => m.to === BAILIFF);
    expect(toBailiff).toHaveLength(1);
    expect(toBailiff[0].subject).toBe('Dossier de recouvrement — Atelier Vert contre Studio Néon, facture F-1011');
    expect(toBailiff[0].attachments?.map((a) => a.name)).toEqual(['fiche-de-synthese-F-1011.pdf']);
    expect(toBailiff[0].text).toMatch(/http:\/\/localhost:3100\/k\/\S+/);
    expect(toBailiff[0].replyTo).toBe(BOSS);
    expect(sent.filter((m) => m.to === BOSS)).toHaveLength(1);
    expect((await prisma.message.findUniqueOrThrow({ where: { id: planned.id } })).status).toBe('ANNULE');

    // Plus aucune relance tant que la procédure est ouverte.
    sent = [];
    await runReminderTick({ today: '2026-11-25', now: new Date('2026-11-25T08:00:00Z'), transport, draft: null, gateway: null });
    expect(sent.filter((m) => m.to === 'compta@neon.fr')).toHaveLength(0);
    expect(await inFlight(invoice.id)).toBe(0);
  });

  it('revérifie sous verrou : paiement ou litige arrivé entre-temps', async () => {
    const { org, invoice } = await setup();
    await addPayment(invoice.id, { date: '2026-11-19', amount: 1230000 }, 'MANUEL');
    expect(await sendDossier(org.id, invoice.id, BOSS, opts)).toEqual({ ok: false, reasons: ['Cette facture est réglée.'] });
    expect(await prisma.procedure.count()).toBe(0);
    expect(sent).toHaveLength(0);

    await resetDb();
    const s2 = await setup();
    await prisma.invoice.update({ where: { id: s2.invoice.id }, data: { contested: true } });
    const r = await sendDossier(s2.org.id, s2.invoice.id, BOSS, opts);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reasons[0].startsWith("Cette facture n'est pas prête :")).toBe(true);
    expect(await prisma.procedure.count()).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it('deux envois simultanés : un seul dossier', async () => {
    const { org, invoice } = await setup();
    const results = await Promise.all([sendDossier(org.id, invoice.id, BOSS, opts), sendDossier(org.id, invoice.id, BOSS, opts)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const refused = results.find((r) => !r.ok);
    expect(refused && !refused.ok && refused.reasons).toEqual(['Un dossier a déjà été transmis pour cette facture.']);
    expect(await prisma.procedure.count()).toBe(1);
    expect(sent.filter((m) => m.to === BAILIFF)).toHaveLength(1);
  });

  it("échec de l'e-mail au commissaire : procédure créée, renvoi possible", async () => {
    const { org, invoice } = await setup();
    failFor = BAILIFF;
    const r = await sendDossier(org.id, invoice.id, BOSS, opts);
    expect(r.ok).toBe(true);
    const proc = await prisma.procedure.findFirstOrThrow();
    expect(proc.bailiffMailedAt).toBeNull();
    expect(await prisma.auditEvent.count({ where: { action: 'dossier.envoi_echec' } })).toBe(1);
    failFor = null;
    await resendDossier(org.id, proc.id, BOSS, { now: NOW, transport });
    expect((await prisma.procedure.findFirstOrThrow()).bailiffMailedAt).toEqual(NOW);
    expect(sent.filter((m) => m.to === BAILIFF)).toHaveLength(1);
  });

  it('litige après envoi : le dirigeant est prévenu, la procédure reste ouverte', async () => {
    const { org, invoice } = await setup();
    await sendDossier(org.id, invoice.id, BOSS, opts);
    sent = [];
    const r = await reportDispute(invoice.id, { reason: 'DEJA_PAYE', comment: '', files: [] }, TODAY, transport);
    expect(r.ok).toBe(true);
    const alerts = sent.filter((m) => m.to === BOSS && m.text.includes('Prévenez votre commissaire de justice'));
    expect(alerts).toHaveLength(1);
    expect(alerts[0].text).toContain('la procédure sans juge n’est plus possible');
    expect((await prisma.procedure.findFirstOrThrow()).status).toBe('ENVOYEE');
    expect(await prisma.auditEvent.count({ where: { action: 'procedure.litige' } })).toBe(1);
  });

  it('paiement en ligne pendant la procédure : le dirigeant pense à prévenir le commissaire', async () => {
    const { org, invoice } = await setup();
    await prisma.organisation.update({ where: { id: org.id }, data: { stripeAccountId: 'acct_test' } });
    await sendDossier(org.id, invoice.id, BOSS, opts);
    sent = [];
    await recordStripePayment('acct_test', { sessionId: 'cs_1', amount: 100000, paidAt: NOW, invoiceId: invoice.id, installmentId: null }, transport);
    const mail = sent.find((m) => m.to === BOSS);
    expect(mail?.text).toContain('Un dossier est chez votre commissaire de justice : prévenez-le de ce paiement.');
  });

  it('suivi : étapes, refus, abandon', async () => {
    const { org, invoice } = await setup();
    await sendDossier(org.id, invoice.id, BOSS, opts);
    const proc = await prisma.procedure.findFirstOrThrow();
    expect(await addProcedureEvent(org.id, proc.id, { status: 'TITRE_OBTENU', date: '2026-11-20', note: 'Titre reçu' }, BOSS, TODAY)).toEqual({ ok: true });
    expect(await addProcedureEvent(org.id, proc.id, { status: 'COMMANDEMENT_SIGNIFIE', date: '2026-11-20', note: '' }, BOSS, TODAY)).toEqual({
      ok: false, error: 'Étape impossible depuis le statut actuel.',
    });
    expect(await addProcedureEvent(org.id, proc.id, { status: 'REGLEE', date: '2026-11-20', note: '' }, BOSS, TODAY)).toEqual({
      ok: false, error: "Enregistrez d'abord le paiement reçu.",
    });
    // Une autre entreprise ne peut pas toucher cette procédure.
    const other = await createOrg({ siren: '552100554', name: 'Autre' });
    expect(await addProcedureEvent(other.id, proc.id, { status: 'SAISIE', date: '2026-11-20', note: '' }, 'x', TODAY)).toEqual({
      ok: false, error: 'Procédure introuvable.',
    });
    expect(await addProcedureEvent(org.id, proc.id, { status: 'ABANDONNEE', date: '2026-11-20', note: '' }, BOSS, TODAY)).toEqual({ ok: true });
    const closed = await prisma.procedure.findFirstOrThrow({ include: { events: true } });
    expect(closed.status).toBe('ABANDONNEE');
    expect(closed.closedAt).not.toBeNull();
    expect(closed.events).toHaveLength(3);
    // Les relances reprennent.
    await runReminderTick({ today: '2026-11-25', now: new Date('2026-11-25T08:00:00Z'), transport, draft: null, gateway: null });
    expect(await inFlight(invoice.id)).toBeGreaterThan(0);
  });

  it('jetons du commissaire : distincts et valables 30 jours', () => {
    const t = signDossierToken('proc1', NOW);
    expect(verifyDossierToken(t, NOW)).toEqual({ procedureId: 'proc1' });
    expect(verifyToken(t, NOW)).toEqual({ error: 'INVALIDE' });
    expect(verifyDebtorToken(t, NOW)).toEqual({ error: 'INVALIDE' });
    expect(verifyDossierToken(t, new Date(NOW.getTime() + 31 * 24 * 3600 * 1000))).toEqual({ error: 'EXPIRE' });
  });

  it('lien du commissaire : la page n’écrit rien, le POST renvoie le ZIP', async () => {
    const { org, invoice } = await setup();
    await sendDossier(org.id, invoice.id, BOSS, opts);
    const proc = await prisma.procedure.findFirstOrThrow();
    const token = signDossierToken(proc.id);
    const audits = await prisma.auditEvent.count();
    await DossierLinkPage({ params: Promise.resolve({ token }) });
    expect(await prisma.auditEvent.count()).toBe(audits);

    const res = await downloadArchive(new Request('http://localhost/k/x/archive', { method: 'POST' }), { params: Promise.resolve({ token }) });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('attachment');
    const zip = await JSZip.loadAsync(Buffer.from(await res.arrayBuffer()));
    expect(Object.keys(zip.files)).toContain('00-fiche-de-synthese.pdf');
    expect(await prisma.auditEvent.count({ where: { action: 'dossier.telecharge' } })).toBe(1);

    const bad = await downloadArchive(new Request('http://localhost/k/x/archive', { method: 'POST' }), { params: Promise.resolve({ token: 'faux.jeton' }) });
    expect(bad.status).toBe(404);
  });
});
