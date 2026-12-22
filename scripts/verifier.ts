/** Contrôle de l'installation avant d'accueillir une vraie entreprise : `npm run verifier`. Ne modifie rien. */
import 'dotenv/config';
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { todayParis } from '../src/domain/dates';
import { prisma } from '../src/server/db';
import { checkSetup } from '../src/server/preflight';
import { getRates } from '../src/server/repos/rates';

const lastRun = () =>
  prisma
    .$queryRaw<Array<{ at: Date | null }>>`SELECT max(completed_on) AS at FROM pgboss.job WHERE name = 'factures'`
    .then((r) => r[0]?.at ?? null)
    .catch(() => null); // le planificateur n'a jamais démarré

const uploadsWritable = await access(path.resolve(process.env.UPLOAD_DIR ?? './uploads'), constants.W_OK).then(() => true, () => false);
const checks = checkSetup(process.env, {
  now: new Date(),
  today: todayParis(),
  rates: await getRates(),
  activeBailiffs: await prisma.bailiff.count({ where: { active: true } }),
  workerSeenAt: await lastRun(),
  uploadsWritable,
});
await prisma.$disconnect();
const MARKS = { OK: '✓', ATTENTION: '!', BLOQUANT: '✗' };
for (const c of checks) console.log(`${MARKS[c.level]} ${c.level === 'OK' ? '' : `${c.level} — `}${c.text}`);
const blocking = checks.filter((c) => c.level === 'BLOQUANT').length;
console.log(blocking ? `\n${blocking} point(s) bloquant(s).` : '\nPrêt.');
process.exit(blocking ? 1 : 0);
