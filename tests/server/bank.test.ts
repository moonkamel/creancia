import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { bridge } from '@/server/bank/bridge';
import type { BankCredit, BankProvider, BankState } from '@/server/bank/provider';
import { confirmTransfer, detachPayment, disconnectBank, dismissTransfer, finishBankConnection, listTransfers, receiveCredit, startBankConnection, syncBanks } from '@/server/bank/sync';
import type { MailTransport, OutgoingMail } from '@/server/mail/transport';
import { alertStaleSources, staleSources } from '@/server/payments/freshness';
import { blockFor, loadInvoiceState } from '@/server/reminders/state';
import { ensureScenario } from '@/server/repos/scenarios';
import { createOrg, resetDb } from '../helpers/db';

const now = new Date('2026-11-15T10:00:00Z');
let sent: OutgoingMail[];
let orgId: string;
let state: BankState;
let credits: BankCredit[];
let removed: string[];
let deleted: string[];
const transport: MailTransport = { async send(m) { sent.push(m); return { id: 'x' }; } };
const bank: BankProvider = {
  createUser: async () => 'uuid-1', connectUrl: async (_u, o) => `https://connect.bridgeapi.io/s?cb=${o.callbackUrl}&r=${o.reconnectItem}`,
  state: async () => state, credits: async () => ({ credits, removed }), deleteUser: async (u) => { deleted.push(u); },
};
const credit = (o: Partial<BankCredit> = {}): BankCredit => ({ id: 't1', date: '2026-11-12', amount: 120000, label: 'VIR SEPA DUPONT BTP F-2026-001', ...o });
const receive = (o: Partial<BankCredit> = {}) => receiveCredit(orgId, credit(o), transport);
const block = async (id: string) => blockFor((await loadInvoiceState(id))!);
const paid = async () => (await prisma.payment.findMany({ orderBy: { recordedAt: 'asc' } })).map((p) => [p.source, p.amount]);
let clientId: string;
const invoice = (number: string, amountTtc: number) =>
  prisma.invoice.create({ data: { organisationId: orgId, clientId, number, issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc } }).then((i) => i.id);
let a: string;
let b: string;

beforeEach(async () => {
  await resetDb();
  [sent, credits, removed, deleted] = [[], [], [], []];
  state = { refreshedAt: new Date('2026-11-15T06:00:00Z'), reconnectItem: null, empty: false };
  orgId = (await createOrg()).id;
  await prisma.user.create({ data: { email: 'marie@atelier.fr', organisationId: orgId, memberships: { create: { organisationId: orgId } } } });
  await ensureScenario(orgId);
  await prisma.scenario.updateMany({ data: { activatedAt: now } });
  clientId = (await prisma.client.create({ data: { organisationId: orgId, name: 'Dupont BTP', email: 'compta@dupont.fr' } })).id;
  a = await invoice('F-2026-001', 120000);
  b = await invoice('F-2026-002', 30000);
});

describe('virement reçu', () => {
  it('avec le numéro : payé, une seule fois, le dirigeant est prévenu', async () => {
    expect(await receive()).toBe('RATTACHE');
    expect(await receive()).toBe('DEJA_VU');
    expect(await paid()).toEqual([['BANQUE', 120000]]);
    expect(await block(a)).toBe('SOLDEE');
    expect(sent.map((m) => m.text).join()).toMatch(/par virement/);
  });
  it('réparti sur deux factures', async () => {
    expect(await receive({ label: 'VIR F-2026-001 F-2026-002', amount: 150000 })).toBe('RATTACHE');
    expect((await paid()).sort()).toEqual([['BANQUE', 120000], ['BANQUE', 30000]]);
  });
  it('sans rapport : jamais enregistré', async () => {
    expect(await receive({ label: 'VIR SALAIRE', amount: 777 })).toBe('SANS_RAPPORT');
    expect(await prisma.bankTransaction.count()).toBe(0);
  });
  it('déjà noté à la main : pas compté deux fois', async () => {
    await prisma.payment.create({ data: { invoiceId: a, date: '2026-11-11', amount: 50000, source: 'MANUEL' } });
    expect(await receive({ amount: 50000 })).toBe('RATTACHE');
    expect(await paid()).toEqual([['MANUEL', 50000]]);
    expect(await receive({ id: 't2', amount: 50000, date: '2026-11-14' })).not.toBe('DEJA_VU');
  });
  it('un autre montant noté depuis : on demande', async () => {
    await prisma.payment.create({ data: { invoiceId: a, date: '2026-11-12', amount: 40000, source: 'MANUEL', recordedAt: new Date('2026-11-13') } });
    expect(await receive({ amount: 50000 })).toBe('A_CONFIRMER');
    expect(await block(a)).toBe('VIREMENT_A_CONFIRMER');
  });
});

describe('relecture : jamais deux fois', () => {
  const connect = async () => {
    await startBankConnection(orgId, 'marie@atelier.fr', bank);
    await finishBankConnection(orgId, 'marie', bank, now);
  };
  it('banque reconnectée : les mêmes virements reviennent sous d’autres identifiants', async () => {
    await connect();
    credits = [credit({ amount: 30000 })];
    await syncBanks(bank, now, transport);
    await disconnectBank(orgId, 'marie', bank);
    await connect();
    credits = [credit({ id: 'nouveau', amount: 30000 })];
    await syncBanks(bank, now, transport);
    await syncBanks(bank, now, transport);
    expect(await paid()).toEqual([['BANQUE', 30000]]);
    expect(await listTransfers(orgId)).toEqual([]);
  });
  it('même banque ajoutée une seconde fois : on demande, rien n’est ajouté seul', async () => {
    await connect();
    credits = [credit({ amount: 30000 }), credit({ id: 't2', amount: 30000 })];
    await syncBanks(bank, now, transport);
    expect(await paid()).toEqual([['BANQUE', 30000]]);
    expect(await listTransfers(orgId)).toHaveLength(1);
  });
  it('virement écarté : son libellé est effacé et il ne revient pas après une reconnexion', async () => {
    await connect();
    credits = [credit({ amount: 30000 })];
    await syncBanks(bank, now, transport);
    await detachPayment(orgId, (await prisma.payment.findFirstOrThrow()).id, 'marie');
    expect(JSON.stringify(await prisma.bankTransaction.findMany())).not.toContain('DUPONT');
    await disconnectBank(orgId, 'marie', bank);
    await connect();
    credits = [credit({ id: 'nouveau', amount: 30000 })];
    await syncBanks(bank, now, transport);
    expect(await paid()).toEqual([]);
    expect(await listTransfers(orgId)).toEqual([]);
  });
  it('règlement importé après le virement, mais daté de l’échéance : même argent', async () => {
    await prisma.payment.create({ data: { invoiceId: a, date: '2026-10-01', amount: 30000, source: 'IMPORT', recordedAt: new Date('2026-12-01') } });
    expect(await receive({ date: '2026-11-01', amount: 30000 })).toBe('RATTACHE');
    expect(await paid()).toEqual([['IMPORT', 30000]]);
  });
  it('mensualité notée avant le virement : le nouveau virement compte', async () => {
    await prisma.payment.create({ data: { invoiceId: a, date: '2026-10-05', amount: 30000, source: 'MANUEL', recordedAt: new Date('2026-11-05') } });
    expect(await receive({ amount: 30000 })).toBe('RATTACHE');
    expect(await paid()).toEqual([['MANUEL', 30000], ['BANQUE', 30000]]);
  });
  it('un montant différent déjà noté est montré avant la réponse', async () => {
    await prisma.payment.create({ data: { invoiceId: a, date: '2026-11-12', amount: 40000, source: 'MANUEL', recordedAt: new Date('2026-11-13') } });
    await receive({ amount: 50000 });
    expect((await listTransfers(orgId))[0].candidates[0].noted).toBe(40000);
  });
  it('deux réponses en même temps ne dépensent pas deux fois le virement', async () => {
    const c = await invoice('F-2026-003', 200000);
    await receive({ label: 'VIR DUPONT BTP', amount: 25000 });
    const [t] = await listTransfers(orgId);
    await Promise.all([confirmTransfer(orgId, t.id, a, 'marie'), confirmTransfer(orgId, t.id, c, 'marie')]);
    expect((await paid()).reduce((n, [, x]) => n + (x as number), 0)).toBe(25000);
  });
});

describe('virement à confirmer', () => {
  it('bloque les relances jusqu’à la réponse, puis le reste va à l’autre facture', async () => {
    expect(await receive({ label: 'VIR DUPONT BTP', amount: 125000 })).toBe('A_CONFIRMER');
    expect([await block(a), await block(b)]).toEqual(['VIREMENT_A_CONFIRMER', 'VIREMENT_A_CONFIRMER']);
    const [t] = await listTransfers(orgId);
    expect(t.candidates.map((c) => c.number)).toEqual(['F-2026-001', 'F-2026-002']);
    expect(await confirmTransfer(orgId, t.id, a, 'marie')).toBe('NOTE');
    expect(await listTransfers(orgId)).toMatchObject([{ left: 5000, candidates: [{ id: b }] }]);
    expect(await confirmTransfer(orgId, t.id, b, 'marie')).toBe('NOTE');
    expect(await paid()).toEqual([['BANQUE', 120000], ['BANQUE', 5000]]);
    expect(await listTransfers(orgId)).toEqual([]);
  });
  it('« aucune » : les relances reprennent et la question ne revient pas', async () => {
    await receive({ label: 'VIR DUPONT BTP', amount: 999 });
    await dismissTransfer(orgId, (await listTransfers(orgId))[0].id, 'marie');
    expect(await block(a)).toBeNull();
    expect(await receive({ label: 'VIR DUPONT BTP', amount: 999 })).toBe('DEJA_VU');
  });
  it('une autre entreprise ne peut ni répondre ni désigner une facture étrangère', async () => {
    await receive({ label: 'VIR DUPONT BTP', amount: 999 });
    const [t] = await listTransfers(orgId);
    const other = await createOrg({ siren: '552100554', name: 'Autre' });
    expect(await confirmTransfer(other.id, t.id, a, 'x')).toBeNull();
    await dismissTransfer(other.id, t.id, 'x');
    expect(await confirmTransfer(orgId, t.id, 'inconnue', 'x')).toBeNull();
    expect(await listTransfers(orgId)).toHaveLength(1);
  });
});

describe('connexion', () => {
  const connect = async () => {
    await startBankConnection(orgId, 'marie@atelier.fr', bank);
    return finishBankConnection(orgId, 'marie', bank, new Date('2026-11-10T10:00:00Z'));
  };
  it('n’est active qu’une fois la banque réellement connectée', async () => {
    state.empty = true;
    expect(await connect()).toBe(false);
    expect((await prisma.bankLink.findFirstOrThrow()).connectedAt).toBeNull();
    expect((await syncBanks(bank, now, transport)).synced).toBe(0);
    state.empty = false;
    expect(await connect()).toBe(true);
  });
  it('un passage lit les virements et retient la fraîcheur réelle de la banque', async () => {
    await connect();
    credits = [credit({ label: 'VIR DUPONT BTP', amount: 999 })];
    expect(await syncBanks(bank, now, transport)).toEqual({ synced: 1, failed: 0 });
    expect((await prisma.bankLink.findFirstOrThrow()).syncedAt).toEqual(state.refreshedAt);
    expect(sent.at(-1)!.subject).toBe('Un virement à confirmer');
    expect((await staleSources(now)).size).toBe(0);
  });
  it('banque pas relue depuis 48 h : relances retenues, une alerte par jour', async () => {
    await connect();
    state.refreshedAt = new Date('2026-11-12T10:00:00Z');
    await syncBanks(bank, now, transport);
    expect(await staleSources(now)).toEqual(new Map([[orgId, ['BANQUE']]]));
    for (let i = 0; i < 2; i++) await alertStaleSources(orgId, ['BANQUE'], '2026-11-15', transport);
    expect(sent.filter((m) => m.subject.startsWith('Compte bancaire à reconnecter'))).toHaveLength(1);
  });
  it('écriture retirée par la banque : le paiement disparaît', async () => {
    await connect();
    credits = [credit()];
    await syncBanks(bank, now, transport);
    [credits, removed] = [[], ['t1']];
    await syncBanks(bank, now, transport);
    expect(await paid()).toEqual([]);
    expect(await prisma.bankTransaction.count()).toBe(0);
  });
  it('déconnexion : effacé chez le prestataire, paiements gardés, questions levées', async () => {
    await connect();
    await receive();
    await receive({ id: 't2', label: 'VIR DUPONT BTP', amount: 999 });
    await disconnectBank(orgId, 'marie', bank);
    expect(deleted).toEqual(['uuid-1']);
    expect(await prisma.bankLink.count()).toBe(0);
    expect(await paid()).toEqual([['BANQUE', 120000]]);
    expect(await block(b)).toBeNull();
  });
});

describe('Bridge', () => {
  const reply = (routes: Record<string, unknown>) =>
    (async (url: string) => {
      const key = Object.keys(routes).find((k) => url.startsWith(`https://api.bridgeapi.io/v3/aggregation/${k}`));
      return key ? Response.json(routes[key]) : new Response('{}', { status: 500 });
    }) as unknown as typeof fetch;
  const token = { 'authorization/token': { access_token: 'jeton' } };
  const row = { id: 1, provider_description: 'VIR  F-1', clean_description: 'Vir', amount: 12.34, date: '2026-11-12', currency_code: 'EUR', deleted: false, future: false };
  it('ne garde que les virements reçus, en euros, passés', async () => {
    const p = bridge('i', 's', reply({ ...token, transactions: { resources: [row, { ...row, id: 2, amount: -5 }, { ...row, id: 3, future: true }, { ...row, id: 4, currency_code: 'USD' }, { ...row, id: 5, deleted: true }], pagination: { next_uri: null } } }));
    expect(await p.credits('u', '2026-10-01')).toEqual({ credits: [{ id: '1', date: '2026-11-12', amount: 1234, label: 'VIR F-1' }], removed: ['5'] });
  });
  it('« null » écrit en toutes lettres : dernière page', async () => {
    const p = bridge('i', 's', reply({ 'authorization/token': { access_token: 'T' }, transactions: { resources: [], pagination: { next_uri: 'null' } } }));
    expect(await p.credits('u', '2026-10-01')).toEqual({ credits: [], removed: [] });
  });
  it('n’envoie jamais le jeton vers une autre adresse', async () => {
    const p = bridge('i', 's', reply({ ...token, transactions: { resources: [], pagination: { next_uri: 'https://exemple.fr/v3' } } }));
    await expect(p.credits('u', '2026-10-01')).rejects.toThrow(/inattendue/);
  });
  it('fraîcheur : la banque la plus ancienne ; autorisation à refaire', async () => {
    const item = { id: 1, status: 0, last_successful_refresh: '2026-11-15T06:00:00Z' };
    const p = bridge('i', 's', reply({ ...token, items: { resources: [item, { id: 2, status: 1010, last_successful_refresh: '2026-11-01T06:00:00Z' }] } }));
    expect(await p.state('u')).toEqual({ refreshedAt: new Date('2026-11-01T06:00:00Z'), reconnectItem: '2', empty: false });
  });
});
