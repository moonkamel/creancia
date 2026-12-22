import type { RatePeriod } from '@/domain/types';
import { prisma } from '@/server/db';

export async function getRates(): Promise<RatePeriod[]> {
  const rows = await prisma.referenceRate.findMany({ orderBy: { start: 'asc' } });
  return rows.map((r) => ({ start: r.start, bceRefiPct: r.bceRefiPct, legalRateProPct: r.legalRateProPct }));
}
