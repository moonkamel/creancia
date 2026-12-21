import { describe, expect, it } from 'vitest';
import { RELANCES_CRON, RELANCES_QUEUE, registerJobs } from '@/worker';

describe('registerJobs', () => {
  it('planifie la file des relances chaque heure ouvrée, heure de Paris', async () => {
    const calls: unknown[][] = [];
    let handler: (() => Promise<unknown>) | null = null;
    const boss = {
      createQueue: async (...a: unknown[]) => { calls.push(['createQueue', ...a]); },
      schedule: async (...a: unknown[]) => { calls.push(['schedule', ...a]); },
      work: async (_name: string, h: () => Promise<unknown>) => { handler = h; return 'w1'; },
    };
    const runs: unknown[] = [];
    await registerJobs(boss as never, async (opts) => {
      runs.push(opts);
      return { planned: 0, awaitingApproval: 0, sent: 0, cancelled: 0, failed: 0, postponed: 0, plansBroken: 0, deferred: 0, bodacc: { checked: 0, detected: 0, failed: 0 } };
    });
    expect(RELANCES_QUEUE).toBe('relances');
    expect(RELANCES_CRON).toBe('0 7-19 * * *');
    expect(calls).toContainEqual(['createQueue', 'relances']);
    expect(calls).toContainEqual(['schedule', 'relances', '0 7-19 * * *', null, expect.objectContaining({ tz: 'Europe/Paris' })]);
    await handler!();
    expect(runs).toHaveLength(1);
    expect((runs[0] as { today: string }).today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
