/**
 * Planificateur : relances une fois par heure, de 7 h à 19 h, heure de Paris ; factures reçues chaque minute.
 * À lancer à côté du serveur web : `npm run worker`.
 */
import 'dotenv/config';
import { PgBoss } from 'pg-boss';
import { todayParis } from '@/domain/dates';
import { missingSemester } from '@/domain/official-rates';
import { processIncoming, type IncomingOptions, type IncomingReport } from '@/server/invoices/inbound';
import { getRates } from '@/server/repos/rates';
import { runReminderTick, type TickOptions, type TickReport } from '@/server/reminders/engine';

export const RELANCES_QUEUE = 'relances';
export const RELANCES_CRON = '0 7-19 * * *';
export const FACTURES_QUEUE = 'factures';
export const FACTURES_CRON = '* * * * *';

type Boss = Pick<PgBoss, 'createQueue' | 'schedule' | 'work'>;

export async function registerJobs(
  boss: Boss,
  run: (opts: TickOptions) => Promise<TickReport> = runReminderTick,
  runIncoming: (opts: IncomingOptions) => Promise<IncomingReport> = processIncoming,
): Promise<void> {
  await boss.createQueue(RELANCES_QUEUE);
  await boss.schedule(RELANCES_QUEUE, RELANCES_CRON, null, { tz: 'Europe/Paris' });
  await boss.work(RELANCES_QUEUE, async () => {
    const today = todayParis();
    const report = await run({ today });
    const missing = missingSemester(await getRates(), today);
    if (missing) console.error(`[relances] taux du semestre du ${missing} incomplets : src/domain/official-rates.ts, puis npm run db:seed`);
    console.log(`[relances] ${today}`, JSON.stringify(report));
    return report;
  });
  // « stately » : un passage en cours et un en attente au plus, si une lecture dure plus d'une minute.
  await boss.createQueue(FACTURES_QUEUE, { policy: 'stately' });
  await boss.schedule(FACTURES_QUEUE, FACTURES_CRON, null, { tz: 'Europe/Paris' });
  await boss.work(FACTURES_QUEUE, async () => {
    const report = await runIncoming({ now: new Date() });
    if (report.emails || report.drafts || report.failed) console.log('[factures]', JSON.stringify(report));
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
  console.log(`[planificateur] démarré : relances ${RELANCES_CRON}, factures ${FACTURES_CRON} (Europe/Paris)`);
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
