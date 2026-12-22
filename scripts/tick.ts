/** Lance un tick de relances à la main : `npm run tick -- [YYYY-MM-DD]`. */
import 'dotenv/config';
import { todayParis } from '../src/domain/dates';
import { prisma } from '../src/server/db';
import { runReminderTick } from '../src/server/reminders/engine';

const arg = process.argv[2];
if (arg && !/^\d{4}-\d{2}-\d{2}$/.test(arg)) {
  console.error('Usage : npm run tick -- [YYYY-MM-DD]');
  process.exit(2);
}
const today = arg ?? todayParis();
try {
  const report = await runReminderTick({ today });
  console.log(JSON.stringify({ today, ...report }));
} finally {
  await prisma.$disconnect();
}
