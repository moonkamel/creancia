import { beforeEach, describe, expect, it } from 'vitest';
import { POST } from '@/app/api/brevo/webhook/route';
import { prisma } from '@/server/db';
import { getInvoiceView } from '@/server/invoice-view';
import { recordMailEvent } from '@/server/mail/events';
import type { MailTransport, OutgoingMail } from '@/server/mail/transport';
import { createOrg, resetDb } from '../helpers/db';

const PROVIDER_ID = '<202611160800.123@smtp-relay.mailin.fr>';
let sent: OutgoingMail[];
const transport: MailTransport = { async send(m) { sent.push(m); return { id: String(sent.length) }; } };
const AT = new Date('2026-11-16T09:00:00Z');

async function setup(opts: { contested?: boolean } = {}) {
  const org = await createOrg({ commercant: 'OUI' });
  await prisma.user.create({ data: { email: 'marie@atelier.fr', organisationId: org.id, memberships: { create: { organisationId: org.id } } } });
  const client = await prisma.client.create({ data: { organisationId: org.id, name: 'Studio Néon', email: 'compta@neon.fr', commercant: 'OUI' } });
  const scenario = await prisma.scenario.create({
    data: { organisationId: org.id, steps: { create: { kind: 'RELANCE', offsetDays: 8, subjectTemplate: 's', bodyTemplate: 'b' } } },
    include: { steps: true },
  });
  const invoice = await prisma.invoice.create({
    data: {
      organisationId: org.id, clientId: client.id, number: 'F-1011', issueDate: '2026-09-01', dueDate: '2026-10-01',
      amountTtc: 1230000, contested: opts.contested ?? false,
    },
  });
  const message = await prisma.message.create({
    data: {
      organisationId: org.id, invoiceId: invoice.id, stepId: scenario.steps[0].id, kind: 'RELANCE', status: 'ENVOYE',
      subject: 'Facture F-1011', body: 'b', aiUsed: false, requiresApproval: false, plannedFor: '2026-11-16', providerId: PROVIDER_ID,
      sentAt: new Date('2026-11-16T08:00:00Z'),
    },
  });
  return { org, client, invoice, message };
}

const post = (body: unknown, token: string | null = 'brevo_test_e2e') =>
  POST(
    new Request('http://localhost/api/brevo/webhook', {
      method: 'POST',
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...(token === null ? {} : { authorization: `Bearer ${token}` }) },
    }),
  );

describe('événements d’e-mail Brevo', () => {
  beforeEach(async () => {
    await resetDb();
    sent = [];
  });

  it('identifiant renvoyé sans chevrons par Brevo : le message est reconnu, remis comme rejeté', async () => {
    const { invoice } = await setup();
    const bare = PROVIDER_ID.slice(1, -1);
    expect(await recordMailEvent({ event: 'delivered', messageId: bare, email: 'compta@neon.fr', date: AT }, transport)).toBe('REMIS');
    expect(await prisma.proofPiece.count({ where: { invoiceId: invoice.id, type: 'PREUVE_RECEPTION' } })).toBe(1);
    expect(await recordMailEvent({ event: 'hard_bounce', messageId: bare, email: 'compta@neon.fr', date: AT }, transport)).toBe('REJETE');
  });

  it('remise enregistrée une seule fois, et vaut preuve de réception', async () => {
    const { org, invoice, message } = await setup();
    expect((await getInvoiceView(org.id, invoice.id, '2026-11-20')).routing.procedure).toBe('L126_A_CONFIRMER');
    const e = { event: 'delivered', messageId: PROVIDER_ID, email: 'compta@neon.fr', date: AT };
    expect(await recordMailEvent(e, transport)).toBe('REMIS');
    expect(await recordMailEvent(e, transport)).toBe('DEJA_VU');
    const pieces = await prisma.proofPiece.findMany({ where: { invoiceId: invoice.id, type: 'PREUVE_RECEPTION' } });
    expect(pieces).toHaveLength(1);
    expect(pieces[0].source).toBe('EMAIL_REMIS');
    expect((await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).deliveredAt).toEqual(AT);
    expect((await getInvoiceView(org.id, invoice.id, '2026-11-20')).routing.procedure).toBe('L126');
    expect(await prisma.auditEvent.count({ where: { action: 'email.remis' } })).toBe(1);
  });

  it('remise sur une facture contestée : la pièce existe, la procédure reste « litige »', async () => {
    const { org, invoice } = await setup({ contested: true });
    expect(await recordMailEvent({ event: 'delivered', messageId: PROVIDER_ID, email: 'compta@neon.fr', date: AT }, transport)).toBe('REMIS');
    expect(await prisma.proofPiece.count({ where: { invoiceId: invoice.id, type: 'PREUVE_RECEPTION' } })).toBe(1);
    expect((await getInvoiceView(org.id, invoice.id, '2026-11-20')).routing.procedure).toBe('LITIGE');
  });

  it('rejet : dirigeant prévenu une seule fois', async () => {
    const { message } = await setup();
    const e = { event: 'hard_bounce', messageId: PROVIDER_ID, email: 'compta@neon.fr', date: AT };
    expect(await recordMailEvent(e, transport)).toBe('REJETE');
    expect(await recordMailEvent(e, transport)).toBe('DEJA_VU');
    expect((await prisma.message.findUniqueOrThrow({ where: { id: message.id } })).bouncedAt).toEqual(AT);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('marie@atelier.fr');
    expect(sent[0].text).toContain("L'adresse compta@neon.fr de Studio Néon ne reçoit pas vos relances");
  });

  it('message inconnu ou événement sans intérêt : ignoré', async () => {
    await setup();
    expect(await recordMailEvent({ event: 'delivered', messageId: '<autre>', email: 'x@y.fr', date: AT }, transport)).toBe('IGNORE');
    expect(await recordMailEvent({ event: 'opened', messageId: PROVIDER_ID, email: 'x@y.fr', date: AT }, transport)).toBe('IGNORE');
    expect(await prisma.proofPiece.count()).toBe(0);
  });

  describe('POST /api/brevo/webhook', () => {
    it('sans jeton ou jeton faux : 401, rien d’écrit', async () => {
      await setup();
      const body = { event: 'delivered', 'message-id': PROVIDER_ID, email: 'compta@neon.fr', ts_event: 1795330800 };
      expect((await post(body, null)).status).toBe(401);
      expect((await post(body, 'mauvais')).status).toBe(401);
      expect(await prisma.proofPiece.count()).toBe(0);
    });
    it('remise : 200 et preuve', async () => {
      const { invoice } = await setup();
      const res = await post({ event: 'delivered', 'message-id': PROVIDER_ID, email: 'compta@neon.fr', ts_event: 1795330800 });
      expect(res.status).toBe(200);
      expect(await prisma.proofPiece.count({ where: { invoiceId: invoice.id } })).toBe(1);
    });
    it('message inconnu : 200 sans effet ; corps illisible : 400', async () => {
      await setup();
      expect((await post({ event: 'delivered', 'message-id': '<inconnu>', email: 'a@b.fr' })).status).toBe(200);
      expect((await post('{pas du json')).status).toBe(400);
      expect(await prisma.proofPiece.count()).toBe(0);
    });
    it('sans BREVO_WEBHOOK_TOKEN : 503', async () => {
      const saved = process.env.BREVO_WEBHOOK_TOKEN;
      delete process.env.BREVO_WEBHOOK_TOKEN;
      try {
        expect((await post({ event: 'delivered' })).status).toBe(503);
      } finally {
        process.env.BREVO_WEBHOOK_TOKEN = saved;
      }
    });
  });
});

describe('Brevo : un échec de traitement est retenté', () => {
  beforeEach(async () => {
    await resetDb();
    sent = [];
  });

  it("preuve impossible à écrire : l'événement rejoué la crée", async () => {
    const { org, invoice } = await setup();
    const { mkdirSync, rmSync, writeFileSync } = await import('node:fs');
    const pathMod = await import('node:path');
    const root = process.env.UPLOAD_DIR ?? './uploads/test';
    mkdirSync(root, { recursive: true });
    const blocker = pathMod.join(root, org.id);
    writeFileSync(blocker, 'fichier à la place du dossier');
    const event = { event: 'delivered', messageId: PROVIDER_ID, email: 'compta@neon.fr', date: AT };
    await expect(recordMailEvent(event, transport)).rejects.toThrow();
    rmSync(blocker);
    expect(await recordMailEvent(event, transport)).toBe('REMIS');
    expect(await prisma.proofPiece.count({ where: { invoiceId: invoice.id, source: 'EMAIL_REMIS' } })).toBe(1);
  });

  it("alerte de rejet non partie : l'événement rejoué la renvoie", async () => {
    await setup();
    const broken: MailTransport = { async send() { throw new Error('transport en panne'); } };
    const event = { event: 'hard_bounce', messageId: PROVIDER_ID, email: 'compta@neon.fr', date: AT };
    await expect(recordMailEvent(event, broken)).rejects.toThrow('transport en panne');
    await recordMailEvent(event, transport);
    expect(sent.filter((m) => m.to === 'marie@atelier.fr')).toHaveLength(1);
    expect(await prisma.auditEvent.count({ where: { action: 'email.rejete' } })).toBe(1);
  });
});
