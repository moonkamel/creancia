import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { recordManualPayment } from '@/server/repos/invoices';
import { chargesFor, loadInvoiceState } from '@/server/reminders/state';
import { getRates } from '@/server/repos/rates';
import { createOrg, resetDb } from '../helpers/db';

beforeEach(resetDb);

async function invoice() {
  const org = await createOrg();
  const client = await prisma.client.create({ data: { organisationId: org.id, name: 'Client', commercant: 'OUI' } });
  return prisma.invoice.create({
    data: { organisationId: org.id, clientId: client.id, number: 'F-1', issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 90000 },
  });
}

describe('paiement saisi sur la fiche', () => {
  it('enregistré dans la limite du reste dû, refusé au-delà, rien écrit', async () => {
    const inv = await invoice();
    expect(await recordManualPayment(inv.id, { date: '2026-11-10', amount: 60000 }, '2026-11-15')).toBeNull();
    expect(await recordManualPayment(inv.id, { date: '2026-11-10', amount: 50000 }, '2026-11-15')).toMatch(/dépasse/);
    expect(await recordManualPayment(inv.id, { date: '2026-11-20', amount: 100 }, '2026-11-15')).toMatch(/futur/);
    expect(await prisma.payment.findMany({ select: { amount: true, source: true } })).toEqual([{ amount: 60000, source: 'MANUEL' }]);
  });

  it('deux saisies simultanées du solde : une seule passe', async () => {
    const inv = await invoice();
    const r = await Promise.all([
      recordManualPayment(inv.id, { date: '2026-11-10', amount: 90000 }, '2026-11-15'),
      recordManualPayment(inv.id, { date: '2026-11-10', amount: 90000 }, '2026-11-15'),
    ]);
    expect(r.filter((e) => e === null)).toHaveLength(1);
    expect(await prisma.payment.count()).toBe(1);
  });
});

describe('paiement du total réclamé', () => {
  it('principal, pénalités et indemnité compris : accepté ; au-delà : refusé', async () => {
    await prisma.referenceRate.createMany({ data: [{ start: '2026-07-01', bceRefiPct: 2.4, legalRateProPct: 3 }] });
    const inv = await invoice();
    const s = (await loadInvoiceState(inv.id))!;
    const total = chargesFor(s, 'RELANCE_FERME', '2026-11-15', await getRates())!.totalDue;
    expect(total).toBeGreaterThan(94000);
    expect(await recordManualPayment(inv.id, { date: '2026-11-14', amount: total + 1 }, '2026-11-15')).toMatch(/pénalités comprises/);
    expect(await recordManualPayment(inv.id, { date: '2026-11-14', amount: total }, '2026-11-15')).toBeNull();
    expect((await prisma.payment.findFirstOrThrow()).amount).toBe(total);
  });
});
