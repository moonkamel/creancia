import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { bossEmail, loadInvoiceState } from '@/server/reminders/state';
import { createOrg, resetDb } from '../helpers/db';

beforeEach(resetDb);

describe('dirigeant de l’entreprise', () => {
  it('est le premier inscrit, pas le premier dans l’ordre alphabétique', async () => {
    const org = await createOrg();
    await prisma.user.create({ data: { email: 'zoe@atelier.fr', organisationId: org.id, memberships: { create: { organisationId: org.id } } } });
    await new Promise((r) => setTimeout(r, 5));
    await prisma.user.create({ data: { email: 'alain@atelier.fr', organisationId: org.id, memberships: { create: { organisationId: org.id } } } });
    const client = await prisma.client.create({ data: { organisationId: org.id, name: 'Client', commercant: 'OUI' } });
    const invoice = await prisma.invoice.create({
      data: { organisationId: org.id, clientId: client.id, number: 'F-1', issueDate: '2026-09-01', dueDate: '2026-10-01', amountTtc: 1000 },
    });
    expect(bossEmail((await loadInvoiceState(invoice.id))!)).toBe('zoe@atelier.fr');
  });
});
