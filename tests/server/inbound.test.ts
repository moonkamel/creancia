import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/brevo/entrant/route';
import type { ReadFn } from '@/server/ai/invoice-reader';
import { prisma } from '@/server/db';
import { downloadAttachment, dismissInboundProblem, ensureInboundAddress, listInboundProblems, parseInboundPayload, processIncoming, renewInboundAddress } from '@/server/invoices/inbound';
import type { MailTransport, OutgoingMail } from '@/server/mail/transport';
import { createOrg, resetDb } from '../helpers/db';
import { buildInvoicePdf, invoiceXml } from '../helpers/facture-pdf';

const NOW = new Date('2026-11-16T09:00:00Z');
const later = (min: number) => new Date(NOW.getTime() + min * 60_000);
const BOSS = 'marie@atelier.fr';
let orgId: string;
let address: string;
let sent: OutgoingMail[];
let aiCalls: number;
let files: Record<string, Uint8Array | number>;
const transport: MailTransport = { async send(m) { sent.push(m); return { id: String(sent.length) }; } };
const reader: ReadFn = async () => { aiCalls++; return null; };
/** Téléchargements simulés : octets, ou code d'erreur HTTP. */
const fetchImpl = (async (url: string) => {
  const file = files[decodeURIComponent(String(url).split('/').at(-1)!)] ?? 404;
  return typeof file === 'number' ? new Response('', { status: file }) : new Response(file as Uint8Array<ArrayBuffer>);
}) as unknown as typeof fetch;
const run = (now = NOW) => processIncoming({ now, reader, fetchImpl, transport });

const PDF = { Name: 'facture.pdf', ContentType: 'application/pdf', DownloadToken: 'tok-1' };
const mail = (over: object = {}) => ({
  MessageId: '<m1@mail>', From: { Name: 'Marie', Address: BOSS }, To: [{ Name: 'Jean', Address: 'jean@dupont.fr' }], Cc: [{ Address: address }],
  Subject: 'Votre facture', Attachments: [PDF], ...over,
});
const post = (body: unknown, token: string | null = 'brevo_test_e2e') =>
  POST(new Request('http://localhost/api/brevo/entrant', {
    method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: typeof body === 'string' ? body : JSON.stringify(body),
  }));
/** Reçoit un e-mail, daté de l'heure fictive du test et non de l'horloge de la base. */
const receive = async (over: object = {}) => {
  const res = await post({ items: [mail(over)] });
  await prisma.inboundEmail.updateMany({ where: { attempts: 0 }, data: { nextAttemptAt: NOW } });
  return res;
};

beforeEach(async () => {
  await resetDb();
  process.env.INBOUND_DOMAIN = 'factures.exemple.test';
  process.env.BREVO_API_KEY = 'cle-de-test';
  [sent, aiCalls] = [[], 0];
  files = { 'tok-1': await buildInvoicePdf({ text: 'Facture', xml: invoiceXml() }) };
  orgId = (await createOrg({ name: 'Atelier Vert & Fils' })).id;
  await prisma.user.create({ data: { email: BOSS, organisationId: orgId, memberships: { create: { organisationId: orgId } } } });
  address = (await ensureInboundAddress(orgId))!;
});

describe('adresse de réception', () => {
  it('lisible, impossible à deviner, stable, et remplaçable', async () => {
    expect(address).toMatch(/^factures\+atelier-vert-fils-[a-z0-9]{6}@factures\.exemple\.test$/);
    expect(await ensureInboundAddress(orgId)).toBe(address);
    const renewed = await renewInboundAddress(orgId);
    expect(renewed).not.toBe(address);
    expect((await receive()).status).toBe(200);
    expect(await prisma.inboundEmail.count()).toBe(0);
  });
  it('sans domaine configuré : aucune adresse', async () => {
    delete process.env.INBOUND_DOMAIN;
    expect(await ensureInboundAddress(orgId)).toBeNull();
  });
});

describe('webhook', () => {
  it('jeton absent ou faux : 401, rien d’écrit', async () => {
    expect((await post({ items: [mail()] }, null)).status).toBe(401);
    expect((await post({ items: [mail()] }, 'faux')).status).toBe(401);
    expect(await prisma.inboundEmail.count()).toBe(0);
  });
  it('même message deux fois : un seul e-mail', async () => {
    expect([(await receive()).status, (await receive()).status]).toEqual([200, 200]);
    expect(await prisma.inboundEmail.count()).toBe(1);
  });
  it('adresse en copie cachée : reçue', async () => {
    await receive({ Cc: [], Recipients: [address.toUpperCase()] });
    expect(await prisma.inboundEmail.count()).toBe(1);
  });
  it('alias inconnu : 200 sans effet', async () => {
    expect((await receive({ Cc: [{ Address: 'factures+autre-abcdef@factures.exemple.test' }] })).status).toBe(200);
    expect(await prisma.inboundEmail.count()).toBe(0);
  });
  it('corps illisible ou trop gros : refusé', async () => {
    expect((await post('pas du json')).status).toBe(400);
    expect((await post({ autre: 1 })).status).toBe(400);
    expect((await post('x'.repeat(1024 * 1024 + 1))).status).toBe(413);
  });
});

describe('processIncoming', () => {
  it('facture envoyée à son client : lue, adresse du client proposée, dirigeant prévenu', async () => {
    await receive();
    expect(await run()).toEqual({ emails: 1, drafts: 1, failed: 0 });
    expect(await prisma.invoiceDraft.findFirstOrThrow()).toMatchObject({
      status: 'A_VERIFIER', source: 'EMAIL', senderEmail: BOSS, senderKnown: true, suggestedClientEmail: 'jean@dupont.fr', readBy: 'FACTUR_X',
    });
    expect((await prisma.inboundEmail.findFirstOrThrow()).status).toBe('TRAITE');
    expect(sent).toMatchObject([{ to: BOSS, subject: '1 facture à vérifier' }]);
    expect(await run(later(1))).toEqual({ emails: 0, drafts: 0, failed: 0 });
  });
  it('plusieurs destinataires directs : aucune adresse proposée', async () => {
    await receive({ To: [{ Address: 'jean@dupont.fr' }, { Address: 'paul@dupont.fr' }] });
    await run();
    expect((await prisma.invoiceDraft.findFirstOrThrow()).suggestedClientEmail).toBeNull();
  });
  it('expéditeur inconnu : jamais envoyé à l’IA, aucun e-mail à cet expéditeur', async () => {
    files['tok-1'] = await buildInvoicePdf({ text: 'Facture' });
    await receive({ From: { Address: 'Inconnu@Ailleurs.fr' } });
    await run();
    expect(aiCalls).toBe(0);
    expect(await prisma.invoiceDraft.findFirstOrThrow()).toMatchObject({ status: 'A_VERIFIER', senderKnown: false, senderEmail: 'inconnu@ailleurs.fr', suggestedClientEmail: null });
    expect(sent.map((m) => m.to)).toEqual([BOSS]);
  });
  it('image de signature ignorée ; PDF annoncé en « octet-stream » accepté', async () => {
    await receive({ Attachments: [{ Name: 'logo.png', ContentType: 'image/png', DownloadToken: 'logo' }, { ...PDF, Name: 'F.PDF', ContentType: 'application/octet-stream' }] });
    expect(await run()).toMatchObject({ drafts: 1, failed: 0 });
  });
  it('téléchargement en erreur : nouvel essai 5 minutes plus tard, sans doublon', async () => {
    files['tok-2'] = 500;
    await receive({ Attachments: [PDF, { ...PDF, DownloadToken: 'tok-2' }] });
    expect(await run()).toMatchObject({ emails: 0, failed: 1 });
    expect((await prisma.inboundEmail.findFirstOrThrow()).nextAttemptAt).toEqual(later(5));
    expect(await run(later(4))).toMatchObject({ emails: 0, failed: 0 });
    files['tok-2'] = await buildInvoicePdf({ text: 'Autre', xml: invoiceXml({ number: 'F-5002' }) });
    expect(await run(later(5))).toMatchObject({ emails: 1, failed: 0 });
    expect(await prisma.invoiceDraft.count()).toBe(2);
  });
  it('cinq échecs : abandon, et le dirigeant est prévenu', async () => {
    files['tok-1'] = 500;
    await receive();
    for (const min of [0, 5, 20, 80, 320]) expect(await run(later(min))).toMatchObject({ failed: 1 });
    expect((await prisma.inboundEmail.findFirstOrThrow()).status).toBe('ECHEC');
    expect(sent).toHaveLength(1);
    expect(sent[0].text).toContain('« Votre facture »');
    expect(await run(later(2000))).toMatchObject({ failed: 0 });
  });
  it('pièce de plus de 10 Mo : signalée au dirigeant, les autres sont prises', async () => {
    files['gros'] = new Uint8Array(10 * 1024 * 1024 + 1);
    await receive({ Attachments: [{ ...PDF, Name: 'gros.pdf', DownloadToken: 'gros' }, PDF] });
    expect(await run()).toMatchObject({ emails: 1, drafts: 1 });
    expect(sent.some((m) => m.text.includes('gros.pdf') && m.text.includes('10 Mo'))).toBe(true);
  });
  it('plus de 10 PDF : les dix premiers, et le dirigeant est prévenu', async () => {
    const Attachments = [];
    for (let i = 0; i < 11; i++) {
      files[`t${i}`] = await buildInvoicePdf({ text: `Facture ${i}`, xml: invoiceXml({ number: `F-${i}` }) });
      Attachments.push({ ...PDF, DownloadToken: `t${i}` });
    }
    await receive({ Attachments });
    await run();
    expect(await prisma.invoiceDraft.count()).toBe(10);
    expect(sent.some((m) => m.text.includes('10 premières'))).toBe(true);
  });
  it('deux e-mails le même jour : une seule notification ; facture arrivée ensuite signalée le lendemain', async () => {
    await receive();
    await run();
    files['tok-1'] = await buildInvoicePdf({ text: 'Autre', xml: invoiceXml({ number: 'F-5002' }) });
    await receive({ MessageId: '<m2@mail>' });
    await run(later(30));
    expect(sent.map((m) => m.subject)).toEqual(['1 facture à vérifier']);
    await prisma.invoiceDraft.updateMany({ data: { createdAt: later(30) } });
    await run(later(24 * 60));
    expect(sent.map((m) => m.subject)).toEqual(['1 facture à vérifier', '2 factures à vérifier']);
    await run(later(48 * 60));
    expect(sent).toHaveLength(2);
  });
  it('la nuit : la notification attend le matin', async () => {
    await receive();
    const night = new Date('2026-11-16T22:30:00Z');
    await prisma.inboundEmail.updateMany({ data: { nextAttemptAt: night } });
    await run(night);
    expect(sent).toHaveLength(0);
    await prisma.invoiceDraft.updateMany({ data: { createdAt: night } });
    await run(new Date('2026-11-17T07:00:00Z'));
    expect(sent).toHaveLength(1);
  });
  it('expéditeur connu sans PDF : prévenu une fois par jour au plus, jamais en boucle', async () => {
    await receive({ Attachments: [], Subject: 'Devis' });
    await receive({ MessageId: '<m2@mail>', Attachments: [], Subject: 'Re: Devis' });
    await run();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: BOSS, text: expect.stringContaining('aucune facture PDF dans votre e-mail « Devis »') });
  });
  it('expéditeur inconnu sans PDF : silence', async () => {
    await receive({ From: { Address: 'x@ailleurs.fr' }, Attachments: [] });
    await run();
    expect(sent).toEqual([]);
  });
  it('facture déposée mais jamais lue (serveur arrêté) : reprise', async () => {
    await prisma.invoiceDraft.create({
      data: { organisationId: orgId, source: 'DEPOT', filePath: '/introuvable.pdf', originalName: 'f.pdf', mimeType: 'application/pdf', sha256: 'z', createdAt: later(-10) },
    });
    expect(await run()).toMatchObject({ drafts: 1 });
    expect((await prisma.invoiceDraft.findFirstOrThrow()).status).toBe('A_VERIFIER');
  });
});

it('downloadAttachment : jeton encodé, clé dans l’en-tête, délai borné', async () => {
  const calls: Array<[string, RequestInit]> = [];
  const spy = (async (u: string, o: RequestInit) => { calls.push([u, o]); return new Response('ok'); }) as unknown as typeof fetch;
  await downloadAttachment('a/b?c', spy);
  expect(calls[0][0]).toBe('https://api.brevo.com/v3/inbound/attachments/a%2Fb%3Fc');
  expect(calls[0][1]).toMatchObject({ headers: { 'api-key': 'cle-de-test' }, signal: expect.any(AbortSignal) });
});

describe('rien ne se perd en silence', () => {
  afterEach(() => vi.restoreAllMocks());
  const failing: MailTransport = { async send() { throw new Error('clé révoquée'); } };

  it('échec définitif et notification perdue : visible à l’écran jusqu’à ce que le dirigeant en prenne note', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    files = {};
    await receive();
    for (const min of [0, 10, 40, 200, 800]) await processIncoming({ now: later(min), reader, fetchImpl, transport: failing });
    const [p] = await listInboundProblems(orgId);
    expect(p).toMatchObject({ sender: BOSS, subject: 'Votre facture', problem: expect.stringContaining('récupérer les pièces') });
    const other = (await createOrg({ siren: '552100554', name: 'Autre' })).id;
    await dismissInboundProblem(other, p.id);
    expect(await listInboundProblems(orgId)).toHaveLength(1);
    await dismissInboundProblem(orgId, p.id);
    expect(await listInboundProblems(orgId)).toEqual([]);
  });

  it('pièce refusée : la raison reste visible à l’écran', async () => {
    files = { 'tok-1': new Uint8Array(10 * 1024 * 1024 + 1) };
    await receive();
    await run();
    expect(await listInboundProblems(orgId)).toMatchObject([{ problem: '« facture.pdf » dépasse 10 Mo.' }]);
  });

  it('champs renommés par Brevo : signalés dans le journal, sans le contenu', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { To: _t, Cc: _c, Attachments: _a, ...rest } = mail();
    expect((await post({ items: [{ ...rest, Destinataires: ['secret@x.fr'], Pieces: [] }] })).status).toBe(200);
    const text = log.mock.calls.flat().join('\n');
    expect(text).toMatch(/aucun destinataire/);
    expect(text).toMatch(/Attachments absent/);
    expect(text).toContain('Destinataires');
    expect(text).not.toContain('secret@x.fr');
  });

  it('un élément mal formé n’empêche pas de recevoir les autres', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await post({ items: [{ Subject: 'sans identifiant' }, mail()] })).status).toBe(200);
    expect(await prisma.inboundEmail.count()).toBe(1);
  });
});

describe('format documenté par Brevo', () => {
  it('l’exemple de la documentation est compris (Recipients en texte, pièces, SpamScore)', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const [m] = parseInboundPayload({
      items: [{
        Uuid: ['1a825d56-029b-4a41-b8e4-61670463431b'], MessageId: '<abc@mail.exemple>', InReplyTo: null,
        From: { Name: 'Antoine', Address: 'Antoine@exemple.fr' }, To: [{ Name: 'Terry', Address: 'test@exemple.test' }],
        Recipients: ['factures+atelier-abc123@factures.exemple.test'], Cc: [], ReplyTo: null, SentAtDate: 'Tue, 1 Sep 2020 09:53:21 +0200',
        Subject: 'Facture', RawHtmlBody: '<p>x</p>', RawTextBody: 'x', ExtractedMarkdownMessage: 'x', ExtractedMarkdownSignature: null, SpamScore: 3.3,
        Attachments: [{ Name: 'f.pdf', ContentType: 'application/pdf', ContentLength: 168910, ContentID: 'f_1', DownloadToken: 'def' }],
        Headers: { 'Delivered-To': 'test@exemple.test', Received: ['a', 'b'] },
      }],
    });
    expect(log).not.toHaveBeenCalled();
    expect(m).toEqual({
      messageId: '<abc@mail.exemple>', sender: 'antoine@exemple.fr', to: ['test@exemple.test'], subject: 'Facture',
      recipients: ['factures+atelier-abc123@factures.exemple.test', 'test@exemple.test'],
      attachments: [{ name: 'f.pdf', contentType: 'application/pdf', token: 'def' }],
    });
    log.mockRestore();
  });
});
