/** Enregistre les taux de référence de `src/domain/official-rates.ts`. À relancer après chaque mise à jour de ce fichier. */
import 'dotenv/config';
import { todayParis } from '../src/domain/dates';
import { missingSemester, OFFICIAL_RATES } from '../src/domain/official-rates';
import { prisma } from '../src/server/db';
import { getRates } from '../src/server/repos/rates';

async function main() {
  for (const { start, bceRefiPct, legalRateProPct } of OFFICIAL_RATES) {
    const data = { bceRefiPct, legalRateProPct };
    // Un taux légal déjà enregistré n'est jamais effacé par une ligne encore incomplète.
    const update = legalRateProPct === null ? { bceRefiPct } : data;
    await prisma.referenceRate.upsert({ where: { start }, create: { start, ...data }, update });
  }
  console.log(`${OFFICIAL_RATES.length} semestres de taux enregistrés.`);
  const missing = missingSemester(await getRates(), todayParis());
  if (missing) console.warn(`À compléter : taux du semestre du ${missing} (src/domain/official-rates.ts).`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
