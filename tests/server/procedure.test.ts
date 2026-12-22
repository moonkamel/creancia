import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as downloadArchive } from '@/app/k/[token]/archive/route';
import DossierLinkPage from '@/app/k/[token]/page';
import { prisma } from '@/server/db';
import { proposePlan, reportDispute } from '@/server/debtor/actions';
import type { MailTransport, OutgoingMail } from '@/server/mail/transport';
import { recordStripePayment } from '@/server/payments/record';
import { addProcedureEvent, getDossierPreview, resendDossier, sendDossier } from '@/server/procedure/service';
import { runReminderTick } from '@/server/reminders/engine';
import { addPayment } from '@/server/repos/invoices';
import { ensureScenario, setActivation } from '@/server/repos/scenarios';
import { signDossierToken, verifyDebtorToken, verifyDossierToken, verifyToken } from '@/server/tokens';
import { createOrg, resetDb } from '../helpers/db';
import { BAILIFF, BOSS, setupProcedureFixture } from '../helpers/procedure-fixture';

const TODAY = '2026-11-20';
const NOW = new Date('2026-11-20T09:00:00Z');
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

const setup = setupProcedureFixture;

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

  it("un autre commissaire peut être choisi pour ce dossier, sans changer celui de l'entreprise", async () => {
    const { org, invoice, bailiff } = await setup();
    const other = await prisma.bailiff.create({ data: { name: 'Maître Bêta', office: 'Étude Bêta, Lille', email: 'beta@exemple.test' } });
    const preview = await getDossierPreview(org.id, invoice.id, TODAY, other.id);
    expect(preview?.bailiff?.name).toBe('Maître Bêta');
    expect(preview?.bailiffs.map((b) => b.name)).toEqual(['Maître Alpha', 'Maître Bêta']);
    expect((await sendDossier(org.id, invoice.id, BOSS, { ...opts, bailiffId: other.id })).ok).toBe(true);
    expect((await prisma.procedure.findFirstOrThrow()).bailiffId).toBe(other.id);
    expect(sent.map((m) => m.to)).toContain('beta@exemple.test');
    expect(sent.map((m) => m.to)).not.toContain(BAILIFF);
    expect((await prisma.organisation.findUniqueOrThrow({ where: { id: org.id } })).bailiffId).toBe(bailiff.id);
  });

  it("commissaire choisi devenu inactif : refus, jamais de repli silencieux sur celui de l'entreprise", async () => {
    const { org, invoice } = await setup();
    const gone = await prisma.bailiff.create({ data: { name: 'Maître Gamma', office: 'Étude', email: 'gamma@exemple.test', active: false } });
    expect((await sendDossier(org.id, invoice.id, BOSS, { ...opts, bailiffId: gone.id })).ok).toBe(false);
    expect(sent).toHaveLength(0);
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
    await recordStripePayment('acct_test', { sessionId: 'cs_1', amount: 100000, currency: 'eur', paidAt: NOW, invoiceId: invoice.id, installmentId: null }, transport);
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

describe('renvoi et lien du commissaire (points reportés)', () => {
  beforeEach(async () => {
    await resetDb();
    sent = [];
    failFor = null;
  });

  it("renvoi en échec : erreur claire, pas de « renvoyé » au journal", async () => {
    const { org, invoice } = await setup();
    await sendDossier(org.id, invoice.id, BOSS, opts);
    const proc = await prisma.procedure.findFirstOrThrow();
    failFor = BAILIFF;
    const r = await resendDossier(org.id, proc.id, BOSS, { now: new Date('2026-11-21T09:00:00Z'), transport });
    expect(r).toEqual({ ok: false, error: "L'e-mail au commissaire de justice n'a pas pu partir : réessayez dans quelques minutes." });
    expect(await prisma.auditEvent.count({ where: { action: 'dossier.renvoye' } })).toBe(0);
  });

  it('double clic sur « Renvoyer » : un seul e-mail', async () => {
    const { org, invoice } = await setup();
    await sendDossier(org.id, invoice.id, BOSS, opts);
    const proc = await prisma.procedure.findFirstOrThrow();
    sent = [];
    const later = new Date('2026-12-25T09:00:00Z');
    const [a, b] = await Promise.all([
      resendDossier(org.id, proc.id, BOSS, { now: later, transport }),
      resendDossier(org.id, proc.id, BOSS, { now: later, transport }),
    ]);
    expect(a.ok && b.ok).toBe(true);
    expect(sent.filter((m) => m.to === BAILIFF)).toHaveLength(1);
  });

  it('renvoi après 30 jours : le nouveau lien est valable', async () => {
    const { org, invoice } = await setup();
    await sendDossier(org.id, invoice.id, BOSS, opts);
    const proc = await prisma.procedure.findFirstOrThrow();
    sent = [];
    const later = new Date('2027-01-05T09:00:00Z');
    expect((await resendDossier(org.id, proc.id, BOSS, { now: later, transport })).ok).toBe(true);
    const link = /\/k\/(\S+)/.exec(sent.find((m) => m.to === BAILIFF)!.text)![1];
    expect(verifyDossierToken(link, new Date('2027-01-20T09:00:00Z'))).toEqual({ procedureId: proc.id });
  });

  it('transport absent : la procédure est créée et l’échec est journalisé, sans exception', async () => {
    const { org, invoice } = await setup();
    vi.stubEnv('MAIL_TRANSPORT', 'brevo');
    vi.stubEnv('BREVO_API_KEY', '');
    try {
      const r = await sendDossier(org.id, invoice.id, BOSS, { today: TODAY, now: NOW });
      expect(r.ok).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(await prisma.auditEvent.count({ where: { action: 'dossier.envoi_echec' } })).toBe(1);
  });

  it('procédure close : le lien du commissaire ne sert plus le dossier', async () => {
    const { org, invoice } = await setup();
    await sendDossier(org.id, invoice.id, BOSS, opts);
    const proc = await prisma.procedure.findFirstOrThrow();
    await prisma.procedure.update({ where: { id: proc.id }, data: { status: 'ABANDONNEE' } });
    const token = signDossierToken(proc.id);
    const res = await downloadArchive(new Request('http://localhost/k/x/archive', { method: 'POST' }), { params: Promise.resolve({ token }) });
    expect(res.status).toBe(410);
    const page = JSON.stringify(await DossierLinkPage({ params: Promise.resolve({ token }) }));
    expect(page).toContain('Ce dossier est clos');
  });
});

describe('aperçu du dossier', () => {
  beforeEach(async () => {
    await resetDb();
  });
  it("facture d'une autre entreprise : null ; facture de l'entreprise : aperçu", async () => {
    const { org, invoice } = await setup();
    const other = await createOrg({ siren: '552100554' });
    expect(await getDossierPreview(other.id, invoice.id, TODAY)).toBeNull();
    expect((await getDossierPreview(org.id, invoice.id, TODAY))?.assessment.ready).toBe(true);
  });
});

describe('une seule procédure ouverte par facture', () => {
  beforeEach(async () => {
    await resetDb();
  });
  it('la base refuse une seconde procédure ouverte, pas une procédure close', async () => {
    const { org, invoice, bailiff } = await setup();
    const data = { organisationId: org.id, invoiceId: invoice.id, type: 'L126', bailiffId: bailiff.id, archivePath: 'a', summaryPath: 's', sentAt: NOW, sentBy: BOSS };
    await prisma.procedure.create({ data: { ...data, status: 'ABANDONNEE' } });
    await prisma.procedure.create({ data: { ...data, status: 'ENVOYEE' } });
    await expect(prisma.procedure.create({ data: { ...data, status: 'COMMANDEMENT_SIGNIFIE' } })).rejects.toThrow();
  });
});

describe('renvoi du dossier après un changement', () => {
  beforeEach(async () => {
    await resetDb();
    sent = [];
    failFor = null;
  });

  const later = new Date('2026-11-21T09:00:00Z');
  async function sentOnce() {
    const s = await setup();
    failFor = BAILIFF; // le premier e-mail n'arrive jamais
    await sendDossier(s.org.id, s.invoice.id, BOSS, opts);
    failFor = null;
    sent = [];
    return { ...s, proc: await prisma.procedure.findFirstOrThrow() };
  }
  const resend = (orgId: string, id: string) => resendDossier(orgId, id, BOSS, { now: later, transport });
  const toBailiff = () => sent.filter((m) => m.to === BAILIFF);

  it('facture contestée depuis l’envoi : refusé, même une fois le litige clos', async () => {
    const { org, invoice, proc } = await sentOnce();
    await reportDispute(invoice.id, { reason: 'NON_LIVRE', comment: '', files: [] }, TODAY, transport);
    expect(await resend(org.id, proc.id)).toMatchObject({ ok: false, error: expect.stringContaining('conteste') });
    await prisma.dispute.updateMany({ data: { status: 'RESOLU' } });
    await prisma.invoice.update({ where: { id: invoice.id }, data: { contested: false } });
    expect((await resend(org.id, proc.id)).ok).toBe(false);
    expect(toBailiff()).toHaveLength(0);
  });

  it('facture marquée contestée par le dirigeant : refusé', async () => {
    const { org, invoice, proc } = await sentOnce();
    await prisma.invoice.update({ where: { id: invoice.id }, data: { contested: true } });
    expect((await resend(org.id, proc.id)).ok).toBe(false);
    expect(toBailiff()).toHaveLength(0);
  });

  it('facture réglée depuis l’envoi : refusé', async () => {
    const { org, invoice, proc } = await sentOnce();
    await addPayment(invoice.id, { date: TODAY, amount: 1230000 }, 'MANUEL');
    expect(await resend(org.id, proc.id)).toMatchObject({ ok: false, error: expect.stringContaining('réglée') });
    expect(toBailiff()).toHaveLength(0);
  });

  it('échéancier proposé pendant la procédure : jamais accepté d’office, le dirigeant pense au commissaire', async () => {
    const { org, invoice } = await setup();
    await sendDossier(org.id, invoice.id, BOSS, opts);
    sent = [];
    const r = await proposePlan(invoice.id, { count: 2, firstDate: '2026-11-25' }, TODAY, transport);
    expect(r).toMatchObject({ ok: true, message: expect.stringContaining('transmise') });
    expect((await prisma.paymentPlan.findFirstOrThrow()).status).toBe('EN_ATTENTE');
    expect(sent.find((m) => m.to === BOSS)?.text).toContain('commissaire de justice');
    expect(sent.find((m) => m.to === 'compta@neon.fr')?.text).not.toContain('accepte');
  });
});
