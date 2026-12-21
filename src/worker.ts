/**
 * Planificateur des relances : un tick par heure, de 7 h à 19 h, heure de Paris.
 * À lancer à côté du serveur web : `npm run worker`.
 */
import 'dotenv/config';
import { PgBoss } from 'pg-boss';
import { todayParis } from '@/domain/dates';
import { runReminderTick, type TickOptions, type TickReport } from '@/server/reminders/engine';

export const RELANCES_QUEUE = 'relances';
export const RELANCES_CRON = '0 7-19 * * *';

type Boss = Pick<PgBoss, 'createQueue' | 'schedule' | 'work'>;

export async function registerJobs(
  boss: Boss,
  run: (opts: TickOptions) => Promise<TickReport> = runReminderTick,
): Promise<void> {
  await boss.createQueue(RELANCES_QUEUE);
  await boss.schedule(RELANCES_QUEUE, RELANCES_CRON, null, { tz: 'Europe/Paris' });
  await boss.work(RELANCES_QUEUE, async () => {
    const today = todayParis();
    const report = await run({ today });
    console.log(`[relances] ${today}`, JSON.stringify(report));
    return report;
  });
}

async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL manquante');
  const boss = new PgBoss(url);
  boss.on('error', (err) => console.error('[pg-boss]', err));
  await boss.start();
  await registerJobs(boss);
  console.log(`[relances] planificateur démarré (${RELANCES_CRON}, Europe/Paris)`);
  const stop = async () => {
    await boss.stop();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

const entry = process.argv[1] ?? '';
if (/[\\/]src[\\/]worker\.ts$/.test(entry)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
