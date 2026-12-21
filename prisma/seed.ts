/**
 * Taux de référence utilisés pour les pénalités de retard.
 *
 * À renseigner depuis les sources officielles, jamais de mémoire :
 * - bceRefiPct : taux des opérations principales de refinancement de la BCE en vigueur
 *   au 1er janvier (semestre 1) ou au 1er juillet (semestre 2) ;
 * - legalRateProPct : taux de l'intérêt légal « autres cas » (créanciers professionnels),
 *   publié par arrêté au Journal officiel pour chaque semestre.
 */
import 'dotenv/config';
import { prisma } from '../src/server/db';

const RATES: Array<{ start: string; bceRefiPct: number | null; legalRateProPct: number | null }> = [
  { start: '2026-01-01', bceRefiPct: null, legalRateProPct: null },
  { start: '2026-07-01', bceRefiPct: null, legalRateProPct: null },
];

async function main() {
  const missing = RATES.filter((r) => r.bceRefiPct === null || r.legalRateProPct === null);
  if (missing.length > 0) {
    throw new Error(
      `Taux de référence non renseignés pour : ${missing.map((r) => r.start).join(', ')}. ` +
        'Complétez prisma/seed.ts avec les valeurs officielles (BCE et arrêté du taux de l’intérêt légal).',
    );
  }
  for (const r of RATES) {
    const data = { bceRefiPct: r.bceRefiPct as number, legalRateProPct: r.legalRateProPct as number };
    await prisma.referenceRate.upsert({ where: { start: r.start }, create: { start: r.start, ...data }, update: data });
  }
  console.log(`${RATES.length} taux de référence enregistrés.`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
