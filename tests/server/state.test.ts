import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { loadOrgInvoiceStates } from '@/server/reminders/state';
import { createOrg, resetDb } from '../helpers/db';

beforeEach(resetDb);

describe('factures relues à chaque passage', () => {
  it('seules les factures non soldées de l’entreprise', async () => {
    const org = await createOrg();
    const other = await createOrg({ siren: '552100554' });
    const client = await prisma.client.create({ data: { organisationId: org.id, name: 'Client', commercant: 'OUI' } });
    const otherClient = await prisma.client.create({ data: { organisationId: other.id, name: 'Client', commercant: 'OUI' } });
    const inv = (orgId: string, clientId: string, number: string) =>
      prisma.invoice.create({ data: { organisationId: orgId, clientId, number, issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 1000 } });
    const open = await inv(org.id, client.id, 'F-1');
    const partly = await inv(org.id, client.id, 'F-2');
    const paid = await inv(org.id, client.id, 'F-3');
    await inv(other.id, otherClient.id, 'F-1');
    await prisma.payment.createMany({
      data: [
        { invoiceId: partly.id, date: '2026-10-02', amount: 400, source: 'MANUEL' },
        { invoiceId: paid.id, date: '2026-10-02', amount: 600, source: 'MANUEL' },
        { invoiceId: paid.id, date: '2026-10-03', amount: 400, source: 'MANUEL' },
      ],
    });
    expect((await loadOrgInvoiceStates(org.id)).map((s) => s.id).sort()).toEqual([open.id, partly.id].sort());
  });
});
