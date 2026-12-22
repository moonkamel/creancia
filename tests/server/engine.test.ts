import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { UncertainSendError, type MailTransport, type OutgoingMail } from '@/server/mail/transport';
import { runReminderTick } from '@/server/reminders/engine';
import { approveMessage, setPaused } from '@/server/reminders/decisions';
import { getReminderStatus } from '@/server/reminders/status';
import { addPayment } from '@/server/repos/invoices';
import { ensureScenario, setActivation } from '@/server/repos/scenarios';
import type { PaidSession, PaymentGateway } from '@/server/payments/gateway';
import { verifyDebtorToken } from '@/server/tokens';
import { LOCK_LIMITS, withInvoiceLock } from '@/server/lock';
import { createOrg, resetDb } from '../helpers/db';

const CLIENT_EMAIL = 'compta@dupont.fr';
const BOSS_EMAIL = 'marie@atelier.fr';
let sent: OutgoingMail[];
let failFor: string | null;
const transport: MailTransport = {
  async send(m) {
    if (failFor && m.to === failFor) throw new Error('boîte inexistante');
    sent.push(m);
    return { id: `id-${sent.length}` };
  },
};
const tick = (today: string) => runReminderTick({ today, now: new Date(`${today}T08:00:00Z`), transport, draft: null });
const toClient = () => sent.filter((m) => m.to === CLIENT_EMAIL);
const toBoss = () => sent.filter((m) => m.to === BOSS_EMAIL);

async function setup(opts: { amountTtc?: number; commercant?: 'OUI' | 'NON'; email?: string | null; activate?: boolean; rates?: boolean } = {}) {
  if (opts.rates !== false) {
    await prisma.referenceRate.createMany({
      data: [
        { start: '2026-01-01', bceRefiPct: 2.15, legalRateProPct: 3 },
        { start: '2026-07-01', bceRefiPct: 2.4, legalRateProPct: 3 },
      ],
    });
  }
  const org = await createOrg();
  await prisma.organisation.update({ where: { id: org.id }, data: { iban: 'FR7630006000011234567890189' } });
  await prisma.user.create({ data: { email: BOSS_EMAIL, organisationId: org.id, memberships: { create: { organisationId: org.id } } } });
  const scenario = await ensureScenario(org.id);
  if (opts.activate !== false) await setActivation(org.id, true);
  const client = await prisma.client.create({
    data: {
      organisationId: org.id, name: 'Dupont BTP', commercant: opts.commercant ?? 'OUI',
      email: opts.email === undefined ? CLIENT_EMAIL : opts.email,
    },
  });
  const invoice = await prisma.invoice.create({
    data: {
      organisationId: org.id, clientId: client.id, number: 'F-1001', issueDate: '2026-09-01',
      dueDate: '2026-10-01', amountTtc: opts.amountTtc ?? 480000,
    },
  });
  const step = (kind: string) => scenario.steps.find((s) => s.kind === kind)!;
  const consume = async (
    kind: string, plannedFor: string,
    status: 'ENVOYE' | 'APPROUVE' | 'REPORTE' | 'ANNULE' | 'ENVOI_EN_COURS' = 'ENVOYE',
    extra: { sentAt?: Date; claimedAt?: Date } = {},
  ) =>
    prisma.message.create({
      data: {
        organisationId: org.id, invoiceId: invoice.id, stepId: step(kind).id, kind: kind as never, status,
        subject: 's', body: 'Bonjour,', aiUsed: false, requiresApproval: false, plannedFor,
        sentAt: extra.sentAt ?? (status === 'ENVOYE' ? new Date(`${plannedFor}T08:00:00Z`) : null),
        claimedAt: extra.claimedAt ?? null,
      },
    });
  return { org, client, invoice, consume };
}

const messages = () => prisma.message.findMany({ orderBy: { createdAt: 'asc' } });

describe('runReminderTick', () => {
  beforeEach(async () => {
    await resetDb();
    sent = [];
    failFor = null;
  });

  it('scénario inactif, rien ne part', async () => {
    await setup({ activate: false });
    expect((await tick('2026-09-25')).planned).toBe(0);
    expect(sent).toHaveLength(0);
  });

  it('échéance repoussée après le préavis : la relance de retard ne part pas', async () => {
    await setup();
    await tick('2026-10-05');
    expect((await messages()).some((m) => m.kind !== 'RAPPEL' && m.status === 'PLANIFIE')).toBe(true);
    sent = [];
    await prisma.invoice.updateMany({ data: { dueDate: '2026-12-01' } });
    await tick('2026-10-06');
    expect(toClient()).toHaveLength(0);
    expect((await messages()).filter((m) => m.kind !== 'RAPPEL')).toHaveLength(0);
  });

  it('préavis puis envoi', async () => {
    await setup();
    const r1 = await tick('2026-09-25');
    expect(r1.planned).toBe(1);
    expect((await messages())[0].status).toBe('PLANIFIE');
    expect(toBoss()).toHaveLength(1);
    expect(toBoss()[0].subject).toContain('Demain');
    expect(toBoss()[0].text).toContain('/v/');
    expect(toClient()).toHaveLength(0);

    const r2 = await tick('2026-09-26');
    expect(r2.sent).toBe(1);
    expect(toClient()).toHaveLength(1);
    expect(toClient()[0].subject).toContain('F-1001');
    expect(toClient()[0].fromName).toBe('Atelier Vert (via Créancia)');
    expect(toClient()[0].replyTo).toBe(BOSS_EMAIL);
    const token = /\/d\/([A-Za-z0-9_.-]+)/.exec(toClient()[0].text)?.[1];
    expect(token).toBeDefined();
    expect(verifyDebtorToken(token!)).toEqual({ invoiceId: (await messages())[0].invoiceId });
    expect(toClient()[0].html).toContain(`href="`);
    const m = (await messages())[0];
    expect(m.status).toBe('ENVOYE');
    expect(m.text).toContain('Montant restant dû');
    expect(await prisma.proofPiece.count({ where: { type: 'RELANCE', source: 'CREANCIA' } })).toBe(1);
    // La copie conservée (transmise au commissaire de justice) ne contient pas le lien personnel du client.
    const proof = await prisma.proofPiece.findFirstOrThrow({ where: { type: 'RELANCE', source: 'CREANCIA' } });
    const copy = readFileSync(proof.filePath, 'utf8');
    expect(m.text).toMatch(/\/d\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
    expect(copy).not.toMatch(/\/d\/[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/);
    expect(copy).toContain('/d/[lien personnel du client]');
  });

  it('pas d’envoi sans préavis la veille', async () => {
    await setup();
    await tick('2026-09-25');
    await tick('2026-09-25');
    expect(toClient()).toHaveLength(0);
  });

  it('pas d’envoi si le préavis n’a pas pu partir', async () => {
    await setup();
    failFor = BOSS_EMAIL;
    await tick('2026-09-25');
    failFor = null;
    await tick('2026-09-26');
    expect(toClient()).toHaveLength(0);
    expect((await messages())[0].noticeDate).toBe('2026-09-26');
    await tick('2026-09-27');
    expect(toClient()).toHaveLength(1);
  });

  it("annule l'envoi si un paiement arrive après la planification", async () => {
    const { invoice } = await setup();
    await tick('2026-09-25');
    await addPayment(invoice.id, { date: '2026-09-26', amount: 10000 }, 'MANUEL');
    const r = await tick('2026-09-26');
    expect(r.cancelled).toBe(1);
    const m = (await messages())[0];
    expect(m.status).toBe('ANNULE');
    expect(m.cancelReason).toBe('Paiement reçu : relances arrêtées');
    expect(toClient()).toHaveLength(0);
  });

  it('facture contestée, pas d’envoi', async () => {
    const { invoice } = await setup();
    await tick('2026-09-25');
    await prisma.invoice.update({ where: { id: invoice.id }, data: { contested: true } });
    await tick('2026-09-26');
    expect(toClient()).toHaveLength(0);
    expect((await messages())[0].status).toBe('ANNULE');
  });

  it('relances en pause, pas d’envoi', async () => {
    const { invoice } = await setup();
    await tick('2026-09-25');
    await prisma.invoice.update({ where: { id: invoice.id }, data: { remindersPaused: true } });
    await tick('2026-09-26');
    expect(toClient()).toHaveLength(0);
  });

  it('relances désactivées puis réactivées : l’étape prévue n’est pas perdue', async () => {
    const { org } = await setup();
    await tick('2026-09-25');
    await setActivation(org.id, false);
    await tick('2026-09-26');
    expect(toClient()).toHaveLength(0);
    await setActivation(org.id, true);
    sent = [];
    await tick('2026-09-27');
    await tick('2026-09-28');
    expect(toClient()).toHaveLength(1);
    expect((await messages()).filter((m) => m.status === 'ENVOYE')).toHaveLength(1);
  });

  it('pause puis reprise : l’étape prévue n’est pas perdue', async () => {
    const { org, invoice } = await setup();
    await tick('2026-09-25');
    await setPaused(org.id, invoice.id, true, BOSS_EMAIL);
    await tick('2026-09-26');
    await setPaused(org.id, invoice.id, false, BOSS_EMAIL);
    sent = [];
    await tick('2026-09-27');
    await tick('2026-09-28');
    expect(toClient()).toHaveLength(1);
  });

  it('mise en demeure soumise à validation, puis reportée sans réponse', async () => {
    const { consume } = await setup();
    await consume('RAPPEL', '2026-09-26');
    await consume('CONSTAT', '2026-10-02');
    await consume('RELANCE', '2026-10-09');
    await consume('RELANCE_FERME', '2026-10-16');
    const r = await tick('2026-10-30');
    expect(r.awaitingApproval).toBe(1);
    const med = (await messages()).find((m) => m.kind === 'MISE_EN_DEMEURE')!;
    expect(med.status).toBe('A_VALIDER');
    expect(med.requiresApproval).toBe(true);
    expect(toBoss()[0].subject).toBe('À valider : mise en demeure pour Dupont BTP (F-1001)');
    expect(toBoss()[0].text).toContain('Sans réponse de votre part sous 3 jours, ce message ne sera pas envoyé.');
    await tick('2026-11-01');
    expect((await prisma.message.findUniqueOrThrow({ where: { id: med.id } })).status).toBe('A_VALIDER');
    const r2 = await tick('2026-11-02');
    expect(r2.postponed).toBe(1);
    expect((await prisma.message.findUniqueOrThrow({ where: { id: med.id } })).status).toBe('REPORTE');
    expect(toClient()).toHaveLength(0);
  });

  it('facture au-dessus du seuil soumise à validation', async () => {
    await setup({ amountTtc: 1230000 });
    await tick('2026-10-01');
    const m = (await messages())[0];
    expect(m.kind).toBe('CONSTAT');
    expect(m.status).toBe('A_VALIDER');
  });

  it('demande de validation qui n’a pas pu partir : renvoyée au passage suivant, délai compté depuis le renvoi', async () => {
    await setup({ amountTtc: 1230000 });
    failFor = BOSS_EMAIL;
    await tick('2026-10-01');
    expect(toBoss()).toHaveLength(0);
    failFor = null;
    await tick('2026-10-02');
    expect(toBoss().filter((m) => m.subject.startsWith('À valider'))).toHaveLength(1);
    await tick('2026-10-03');
    expect(toBoss().filter((m) => m.subject.startsWith('À valider'))).toHaveLength(1);
    expect((await tick('2026-10-04')).postponed).toBe(0);
    expect((await tick('2026-10-05')).postponed).toBe(1);
  });

  it('paiement enregistré pendant que l’envoi attend la facture : l’envoi est annulé', async () => {
    const { invoice } = await setup();
    await tick('2026-09-25');
    let running: Promise<unknown> | undefined;
    await withInvoiceLock(invoice.id, async () => {
      running = tick('2026-09-26');
      for (let i = 0; i < 100 && (await messages())[0].status !== 'ENVOI_EN_COURS'; i++) await new Promise((r) => setTimeout(r, 20));
      await new Promise((r) => setTimeout(r, 200));
      // Ce que fait « Déjà payée » : le solde est enregistré sous le verrou de la facture.
      await addPayment(invoice.id, { date: '2026-09-26', amount: 480000 }, 'MANUEL');
    });
    await running;
    expect(toClient()).toHaveLength(0);
    expect((await messages())[0].status).toBe('ANNULE');
  });

  it('facture occupée trop longtemps : le message attend le passage suivant, sans échec', async () => {
    const { invoice } = await setup();
    await tick('2026-09-25');
    const waitMs = LOCK_LIMITS.waitMs;
    LOCK_LIMITS.waitMs = 200;
    try {
      const r = await withInvoiceLock(invoice.id, () => tick('2026-09-26'), { waitMs: 5_000, holdMs: 20_000 });
      expect(r).toMatchObject({ sent: 0, failed: 0, deferred: 1 });
      expect((await messages())[0].status).toBe('PLANIFIE');
    } finally {
      LOCK_LIMITS.waitMs = waitMs;
    }
    expect((await tick('2026-09-27')).sent).toBe(1);
  });

  it('message approuvé envoyé sans préavis', async () => {
    const { consume } = await setup();
    await consume('CONSTAT', '2026-10-02', 'APPROUVE');
    expect((await tick('2026-10-02')).sent).toBe(1);
    expect(toClient()).toHaveLength(1);
  });

  it("deux ticks simultanés n'envoient qu'une fois", async () => {
    await setup();
    await tick('2026-09-25');
    await Promise.all([tick('2026-09-26'), tick('2026-09-26')]);
    expect(toClient()).toHaveLength(1);
  });

  it('client sans e-mail, rien n’est planifié', async () => {
    await setup({ email: null });
    expect((await tick('2026-09-25')).planned).toBe(0);
  });

  it('client non commerçant sans pénalités : pas de relance ferme annonçant des pénalités', async () => {
    const { consume } = await setup({ commercant: 'NON' });
    await consume('RAPPEL', '2026-09-26');
    await consume('CONSTAT', '2026-10-02');
    await consume('RELANCE', '2026-10-09');
    expect((await tick('2026-10-15')).planned).toBe(0);
    await tick('2026-10-16');
    expect(toClient()).toHaveLength(0);
    expect((await messages()).some((m) => m.kind === 'RELANCE_FERME')).toBe(false);
  });

  it('pénalités contractuelles envers un non-commerçant : pas de citation de L441-10', async () => {
    const { org, consume } = await setup({ commercant: 'NON' });
    await prisma.organisation.update({ where: { id: org.id }, data: { contractRatePct: 10 } });
    await consume('RAPPEL', '2026-09-26');
    await consume('CONSTAT', '2026-10-02');
    await consume('RELANCE', '2026-10-09');
    await tick('2026-10-15');
    await tick('2026-10-16');
    expect(toClient()).toHaveLength(1);
    expect(toClient()[0].text).toContain('prévues au contrat');
    expect(toClient()[0].text).not.toContain('L441-10');
    expect(toClient()[0].text).not.toContain('D441-5');
  });

  it('client commerçant : pénalités et indemnité à la relance ferme', async () => {
    const { consume } = await setup();
    await consume('RAPPEL', '2026-09-26');
    await consume('CONSTAT', '2026-10-02');
    await consume('RELANCE', '2026-10-09');
    await tick('2026-10-15');
    await tick('2026-10-16');
    expect(toClient()[0].text).toContain('D441-5');
    expect(toClient()[0].text).toContain('L441-10');
  });

  it('taux manquant : pas de relance avec pénalités', async () => {
    const { consume } = await setup({ rates: false });
    await consume('RAPPEL', '2026-09-26');
    await consume('CONSTAT', '2026-10-02');
    await consume('RELANCE', '2026-10-09');
    expect((await tick('2026-10-15')).planned).toBe(0);
  });

  it('échec passager du transport : nouvel essai au passage suivant', async () => {
    await setup();
    await tick('2026-09-25');
    failFor = CLIENT_EMAIL;
    const r = await tick('2026-09-26');
    expect(r.failed).toBe(1);
    const m = (await messages())[0];
    expect(m.status).toBe('PLANIFIE');
    expect(m.error).toContain('boîte inexistante');
    failFor = null;
    expect((await tick('2026-09-26')).sent).toBe(1);
    expect(toClient()).toHaveLength(1);
  });

  it('trois échecs : ECHEC, puis « Renvoyer » relance l’envoi', async () => {
    await setup();
    await tick('2026-09-25');
    failFor = CLIENT_EMAIL;
    await tick('2026-09-26');
    await tick('2026-09-26');
    await tick('2026-09-26');
    const m = (await messages())[0];
    expect(m.status).toBe('ECHEC');
    await tick('2026-09-27');
    expect(toClient()).toHaveLength(0);
    failFor = null;
    expect(await approveMessage(m.id, 'marie', '2026-09-27')).toEqual({ ok: true });
    expect((await tick('2026-09-27')).sent).toBe(1);
  });

  it('envoi à l’issue incertaine : jamais renvoyé tout seul', async () => {
    await setup();
    await tick('2026-09-25');
    let calls = 0;
    const silent: MailTransport = { async send() { calls++; throw new UncertainSendError('Brevo ne répond pas'); } };
    for (const day of ['2026-09-26', '2026-09-27', '2026-09-28']) {
      await runReminderTick({ today: day, now: new Date(`${day}T08:00:00Z`), transport: silent, draft: null });
    }
    expect(calls).toBe(1);
    const [m] = await messages();
    expect(m.status).toBe('ECHEC');
    expect(m.error).toContain('avant de le renvoyer');
  });

  it('envoi interrompu (message resté en cours) : passe en ECHEC au passage suivant', async () => {
    const { consume } = await setup();
    const m = await consume('RAPPEL', '2026-09-26', 'ENVOI_EN_COURS', { claimedAt: new Date('2026-09-26T05:00:00Z') });
    await tick('2026-09-26');
    const after = await prisma.message.findUniqueOrThrow({ where: { id: m.id } });
    expect(after.status).toBe('ECHEC');
    expect(after.error).toContain('interrompu');
  });

  it('e-mail parti mais preuve impossible à écrire : le message reste envoyé', async () => {
    await setup();
    await tick('2026-09-25');
    const previous = process.env.UPLOAD_DIR;
    process.env.UPLOAD_DIR = '/dev/null/impossible';
    try {
      await tick('2026-09-26');
    } finally {
      process.env.UPLOAD_DIR = previous;
    }
    expect(toClient()).toHaveLength(1);
    expect((await messages())[0].status).toBe('ENVOYE');
  });

  it('message en attente de validation : aucune étape suivante planifiée', async () => {
    const { consume } = await setup({ amountTtc: 1230000 });
    await consume('RAPPEL', '2026-09-26');
    await consume('CONSTAT', '2026-10-02');
    await consume('RELANCE', '2026-10-09');
    await consume('RELANCE_FERME', '2026-10-16', 'REPORTE');
    await tick('2026-10-31');
    expect((await messages()).some((m) => m.kind === 'MISE_EN_DEMEURE')).toBe(false);
  });

  it('mise en demeure jamais en premier message envoyé', async () => {
    const { consume } = await setup();
    await consume('RELANCE_FERME', '2026-10-16', 'ANNULE');
    await tick('2026-11-05');
    expect((await messages()).some((m) => m.kind === 'MISE_EN_DEMEURE')).toBe(false);
  });

  it('écart de 5 jours compté depuis la date d’envoi réelle', async () => {
    const { consume } = await setup();
    await consume('RAPPEL', '2026-09-26');
    await consume('CONSTAT', '2026-10-02');
    await consume('RELANCE', '2026-10-09', 'ENVOYE', { sentAt: new Date('2026-10-14T08:00:00Z') });
    await tick('2026-10-15');
    expect((await messages()).some((m) => m.kind === 'RELANCE_FERME')).toBe(false);
    await tick('2026-10-18');
    const ferme = (await messages()).find((m) => m.kind === 'RELANCE_FERME')!;
    expect(ferme.plannedFor).toBe('2026-10-19');
  });

  it('approbation tardive : envoi repoussé à 5 jours du dernier envoi', async () => {
    const { consume } = await setup();
    await consume('RAPPEL', '2026-09-26');
    await consume('CONSTAT', '2026-10-02');
    await consume('RELANCE', '2026-10-09', 'ENVOYE', { sentAt: new Date('2026-10-20T08:00:00Z') });
    const ferme = await consume('RELANCE_FERME', '2026-10-16', 'REPORTE');
    expect(await approveMessage(ferme.id, 'marie', '2026-10-21')).toEqual({ ok: true });
    expect((await prisma.message.findUniqueOrThrow({ where: { id: ferme.id } })).plannedFor).toBe('2026-10-25');
  });

  it('échéancier accepté : plus rien de planifié, message prévu annulé', async () => {
    const { org, invoice } = await setup();
    await tick('2026-09-25');
    await prisma.paymentPlan.create({
      data: { organisationId: org.id, invoiceId: invoice.id, status: 'ACCEPTE', total: 480000, paidAtStart: 0,
        installments: { create: [{ rank: 1, dueDate: '2026-10-20', amount: 240000 }, { rank: 2, dueDate: '2026-11-20', amount: 240000 }] } },
    });
    await tick('2026-09-26');
    const m = (await messages())[0];
    expect(m.status).toBe('ANNULE');
    expect(m.cancelReason).toBe('Échéancier accepté : relances arrêtées');
    expect(toClient()).toHaveLength(0);
    expect((await tick('2026-10-10')).planned).toBe(0);
  });

  it('getReminderStatus signale un client sans e-mail', async () => {
    const { org, invoice } = await setup({ email: null });
    const s = await getReminderStatus(org.id, invoice.id, '2026-09-25');
    expect(s.block).toBe('SANS_EMAIL');
  });

  it('getReminderStatus annonce la prochaine relance', async () => {
    const { org, invoice } = await setup();
    const s = await getReminderStatus(org.id, invoice.id, '2026-09-20');
    expect(s.block).toBeNull();
    expect(s.next).toEqual({ kind: 'RAPPEL', plannedFor: '2026-09-26' });
  });
});

describe('synchronisation Stripe avant envoi', () => {
  let sessions: PaidSession[];
  let down: boolean;
  const gateway: PaymentGateway = {
    async createAccount() { return 'acct_x'; },
    async onboardingLink() { return 'https://connect.example'; },
    async chargesEnabled() { return true; },
    async createCheckout() { return { url: 'https://checkout.example', sessionId: 'cs_x' }; },
    async listPendingDebits() { return []; },
    async listPaidSessions() {
      if (down) throw new Error('Stripe injoignable');
      return sessions;
    },
  };
  const stripeTick = (today: string, g: PaymentGateway | null = gateway) =>
    runReminderTick({ today, now: new Date(`${today}T08:00:00Z`), transport, draft: null, gateway: g });
  const alerts = () => toBoss().filter((m) => m.subject.includes('Paiements Stripe non synchronisés'));

  beforeEach(async () => {
    await resetDb();
    sent = [];
    failFor = null;
    sessions = [];
    down = false;
  });

  async function stripeOrg() {
    const s = await setup();
    await prisma.organisation.update({
      where: { id: s.org.id },
      data: { stripeAccountId: 'acct_1', stripeChargesEnabled: true, stripeSyncedAt: new Date('2026-09-23T08:00:00Z') },
    });
    return s;
  }

  it('synchronisation trop ancienne : rien ne part, une alerte par jour, envoi au retour de Stripe', async () => {
    await stripeOrg();
    down = true;
    await stripeTick('2026-09-25');
    expect((await messages())[0].status).toBe('PLANIFIE');
    expect(alerts()).toHaveLength(0);
    sent = [];
    const r = await stripeTick('2026-09-26');
    expect(r.sent).toBe(0);
    expect(r.deferred).toBe(1);
    expect((await messages())[0].status).toBe('PLANIFIE');
    expect(toClient()).toHaveLength(0);
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0].subject).toBe('Paiements Stripe non synchronisés : relances suspendues');
    expect(await prisma.auditEvent.count({ where: { action: 'stripe.synchro_echec' } })).toBe(2);
    await stripeTick('2026-09-26');
    expect(alerts()).toHaveLength(1);
    expect(toClient()).toHaveLength(0);
    down = false;
    const back = await stripeTick('2026-09-26');
    expect(back.sent).toBe(1);
    expect(toClient()).toHaveLength(1);
  });

  it('synchronisation récente malgré une panne passagère : envoi normal', async () => {
    const { org } = await stripeOrg();
    await stripeTick('2026-09-25');
    await prisma.organisation.update({ where: { id: org.id }, data: { stripeSyncedAt: new Date('2026-09-25T20:00:00Z') } });
    down = true;
    expect((await stripeTick('2026-09-26')).sent).toBe(1);
  });

  it('entreprise sans Stripe : envoi normal sans passerelle', async () => {
    await setup();
    await stripeTick('2026-09-25', null);
    const r = await stripeTick('2026-09-26', null);
    expect(r.sent).toBe(1);
    expect(r.deferred).toBe(0);
  });

  it('session payée trouvée par la synchronisation : le message du jour est annulé avant envoi', async () => {
    const { invoice } = await stripeOrg();
    await stripeTick('2026-09-25');
    sessions = [{ sessionId: 'cs_sync', amount: 480000, currency: 'eur', paidAt: new Date('2026-09-25T18:00:00Z'), invoiceId: invoice.id, installmentId: null }];
    sent = [];
    const r = await stripeTick('2026-09-26');
    expect(r.sent).toBe(0);
    expect(toClient()).toHaveLength(0);
    expect((await messages())[0].status).toBe('ANNULE');
    expect(await prisma.payment.count({ where: { externalId: 'cs_sync' } })).toBe(1);
    expect((await prisma.organisation.findFirstOrThrow()).stripeSyncedAt).toEqual(new Date('2026-09-26T08:00:00Z'));
  });
});

