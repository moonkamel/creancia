import { BOSS_ORDER } from '@/server/boss';
import { z } from 'zod';
import { addMonths } from '@/domain/dates';
import { latestOpening, type BodaccNotice } from '@/domain/bodacc';
import { BLOCK_LABELS } from '@/domain/reminder-rules';
import type { ISODate } from '@/domain/types';
import { recordAudit } from '@/server/audit';
import { prisma } from '@/server/db';
import { getTransport, type MailTransport } from '@/server/mail/transport';
import { sendCollectiveProcedureAlert } from '@/server/reminders/notify';

const BODACC_RECORDS =
  'https://bodacc-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/annonces-commerciales/records';

const Record = z.object({
  dateparution: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  familleavis: z.string(),
  jugement: z.string().nullish(),
});
const Judgment = z.object({ famille: z.string().nullish(), nature: z.string().nullish() });
const Page = z.object({ results: z.array(z.unknown()) });

/** Annonces de procédure collective publiées au BODACC pour un SIREN. Une annonce illisible est ignorée. */
export async function fetchBodaccNotices(siren: string, fetchImpl: typeof fetch = fetch): Promise<BodaccNotice[]> {
  if (!/^\d{9}$/.test(siren)) return [];
  const where = encodeURIComponent(`registre="${siren}" and familleavis="collective"`);
  const url = `${BODACC_RECORDS}?where=${where}&order_by=${encodeURIComponent('dateparution desc')}&limit=100`;
  const res = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`BODACC injoignable (HTTP ${res.status})`);
  const page = Page.parse(await res.json());
  const notices: BodaccNotice[] = [];
  for (const raw of page.results) {
    const r = Record.safeParse(raw);
    if (!r.success || !r.data.jugement) continue;
    let judgment;
    try {
      judgment = Judgment.safeParse(JSON.parse(r.data.jugement));
    } catch {
      continue;
    }
    if (!judgment.success) continue;
    notices.push({
      publishedOn: r.data.dateparution,
      family: r.data.familleavis,
      judgmentFamily: judgment.data.famille ?? '',
      judgmentNature: judgment.data.nature ?? '',
    });
  }
  return notices;
}

/** Clients contrôlés au plus par passage. */
export const BODACC_BATCH = 50;
const RECHECK_DAYS = 7;
const IN_FLIGHT = ['PLANIFIE', 'A_VALIDER', 'APPROUVE', 'REPORTE'] as const;

export interface BodaccReport {
  checked: number;
  detected: number;
  failed: number;
}

/**
 * Contrôle hebdomadaire du BODACC pour les clients qui ont une facture échue non soldée.
 * Une date déjà enregistrée n'est jamais effacée automatiquement.
 */
export async function checkCollectiveProcedures(
  today: ISODate, now: Date, deps: { fetchImpl?: typeof fetch; transport?: MailTransport } = {},
): Promise<BodaccReport> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const report: BodaccReport = { checked: 0, detected: 0, failed: 0 };
  const recheckBefore = new Date(now.getTime() - RECHECK_DAYS * 24 * 3600 * 1000);
  const candidates = await prisma.client.findMany({
    where: {
      siren: { not: null },
      OR: [{ bodaccCheckedAt: null }, { bodaccCheckedAt: { lt: recheckBefore } }],
      invoices: { some: { dueDate: { lt: today } } },
    },
    include: { invoices: { where: { dueDate: { lt: today } }, include: { payments: true } } },
    orderBy: [{ bodaccCheckedAt: { sort: 'asc', nulls: 'first' } }],
  });
  const due = candidates
    .filter((c) => c.invoices.some((i) => i.amountTtc > i.payments.reduce((s, p) => s + p.amount, 0)))
    .slice(0, BODACC_BATCH);

  for (const client of due) {
    let opening: ISODate | null;
    try {
      opening = latestOpening(await fetchBodaccNotices(client.siren!, fetchImpl));
    } catch (e) {
      report.failed++;
      await recordAudit(client.organisationId, 'creancia', 'bodacc.echec', { clientId: client.id, erreur: (e as Error).message });
      continue;
    }
    report.checked++;
    if (opening && !client.collectiveProcedurePublishedAt) {
      await prisma.$transaction([
        prisma.client.update({ where: { id: client.id }, data: { collectiveProcedurePublishedAt: opening, bodaccCheckedAt: now } }),
        prisma.message.updateMany({
          where: { invoice: { clientId: client.id }, status: { in: [...IN_FLIGHT] } },
          data: { status: 'ANNULE', cancelReason: BLOCK_LABELS.PROCEDURE_COLLECTIVE },
        }),
      ]);
      report.detected++;
      await recordAudit(client.organisationId, 'creancia', 'bodacc.procedure_detectee', { clientId: client.id, publication: opening });
      const boss = await prisma.user.findFirst({ where: { organisationId: client.organisationId }, orderBy: BOSS_ORDER });
      if (boss) {
        try {
          await sendCollectiveProcedureAlert(deps.transport ?? getTransport(), boss.email, {
            clientName: client.name, clientId: client.id, publishedOn: opening, deadline: addMonths(opening, 2),
          });
        } catch (e) {
          // La détection est enregistrée (relances arrêtées, fiche à jour) : un échec d'e-mail ne bloque pas le passage.
          await recordAudit(client.organisationId, 'creancia', 'bodacc.alerte_echec', { clientId: client.id, erreur: (e as Error).message });
        }
      }
    } else {
      await prisma.client.update({ where: { id: client.id }, data: { bodaccCheckedAt: now } });
    }
  }
  return report;
}
