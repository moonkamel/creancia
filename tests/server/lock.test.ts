import { describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { withInvoiceLock } from '@/server/lock';

describe('verrou de facture', () => {
  it('beaucoup de verrous simultanés ne bloquent pas le pool de connexions', async () => {
    const started = Date.now();
    // Chaque section verrouillée tient une connexion et en demande une autre (requêtes hors transaction).
    const results = await Promise.all(
      Array.from({ length: 25 }, (_, i) => withInvoiceLock(`facture-${i}`, async () => {
        await new Promise((r) => setTimeout(r, 50));
        return prisma.$queryRaw<{ n: number }[]>`SELECT 1 AS n`;
      })),
    );
    expect(results).toHaveLength(25);
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 60_000);
});
