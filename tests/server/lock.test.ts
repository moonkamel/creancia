import { describe, expect, it } from 'vitest';
import { prisma } from '@/server/db';
import { InvoiceBusyError, LOCK_LIMITS, withInvoiceLock } from '@/server/lock';
import { BREVO_TIMEOUT_MS } from '@/server/mail/transport';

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

describe('garanties du verrou', () => {
  const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it('deux sections sur la même facture ne se chevauchent pas', async () => {
    const log: string[] = [];
    const section = (n: string) => withInvoiceLock('meme', async () => { log.push(`${n}+`); await pause(100); log.push(`${n}-`); });
    await Promise.all([section('a'), section('b')]);
    expect(log[1]).toBe(log[0].replace('+', '-'));
  });

  it('verrou jamais obtenu : la section ne s’exécute pas', async () => {
    let ran = false;
    const holder = withInvoiceLock('occupee', () => pause(800));
    await pause(100);
    await expect(withInvoiceLock('occupee', async () => { ran = true; }, { waitMs: 200, holdMs: 5_000 })).rejects.toBeInstanceOf(InvoiceBusyError);
    expect(ran).toBe(false);
    await holder;
  });

  it('verrou expiré pendant la section : le résultat déjà enregistré n’est pas présenté comme un échec', async () => {
    expect(await withInvoiceLock('lente', async () => { await pause(600); return 'fait'; }, { waitMs: 200, holdMs: 300 })).toBe('fait');
  });

  it('le verrou dure bien plus longtemps que l’appel le plus lent', () => {
    expect(LOCK_LIMITS.holdMs).toBeGreaterThanOrEqual(3 * BREVO_TIMEOUT_MS);
  });
});
