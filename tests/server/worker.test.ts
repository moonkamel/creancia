import { describe, expect, it } from 'vitest';
import { FACTURES_QUEUE, RELANCES_CRON, RELANCES_QUEUE, registerJobs } from '@/worker';

describe('registerJobs', () => {
  it('planifie la file des relances chaque heure ouvrée, heure de Paris', async () => {
    const calls: unknown[][] = [];
    const handlers: Record<string, () => Promise<unknown>> = {};
    const boss = {
      createQueue: async (...a: unknown[]) => { calls.push(['createQueue', ...a]); },
      schedule: async (...a: unknown[]) => { calls.push(['schedule', ...a]); },
      work: async (name: string, h: () => Promise<unknown>) => { handlers[name] = h; return 'w1'; },
    };
    const runs: unknown[] = [];
    await registerJobs(boss as never, async (opts) => {
      runs.push(opts);
      return { planned: 0, awaitingApproval: 0, sent: 0, cancelled: 0, failed: 0, postponed: 0, plansBroken: 0, deferred: 0, bodacc: { checked: 0, detected: 0, failed: 0 }, sms: 0 };
    });
    expect(RELANCES_QUEUE).toBe('relances');
    expect(RELANCES_CRON).toBe('0 7-19 * * *');
    expect(calls).toContainEqual(['createQueue', 'relances']);
    expect(calls).toContainEqual(['schedule', 'relances', '0 7-19 * * *', null, expect.objectContaining({ tz: 'Europe/Paris' })]);
    await handlers[RELANCES_QUEUE]();
    expect(runs).toHaveLength(1);
    expect((runs[0] as { today: string }).today).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('planifie aussi la réception des factures, chaque minute', async () => {
    const calls: unknown[][] = [];
    const handlers: Record<string, () => Promise<unknown>> = {};
    const boss = {
      createQueue: async (...a: unknown[]) => { calls.push(['createQueue', ...a]); },
      schedule: async (...a: unknown[]) => { calls.push(['schedule', ...a]); },
      work: async (name: string, h: () => Promise<unknown>) => { handlers[name] = h; return name; },
    };
    const runs: Array<{ now: Date }> = [];
    await registerJobs(boss as never, undefined, async (opts) => { runs.push(opts); return { emails: 0, drafts: 0, failed: 0 }; });
    expect(calls).toContainEqual(['createQueue', FACTURES_QUEUE, { policy: 'stately' }]);
    expect(calls).toContainEqual(['schedule', 'factures', '* * * * *', null, expect.objectContaining({ tz: 'Europe/Paris' })]);
    await handlers[FACTURES_QUEUE]();
    expect(runs[0].now).toBeInstanceOf(Date);
  });
});
