import type { Metadata } from 'next';
import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { Icon, type IconName } from '@/components/Icon';
import { Money } from '@/components/Money';
import { daysBetween, todayParis } from '@/domain/dates';
import { moneySplit, SPLIT_LABELS } from '@/domain/overview';
import { STEP_LABELS } from '@/domain/scenario';
import { formatDate } from '@/lib/format';
import { getDashboard, STAGE_LABELS, type InvoiceView } from '@/server/invoice-view';
import { countDrafts } from '@/server/invoices/drafts';
import { listInboundProblems } from '@/server/invoices/inbound';
import { getReminderDashboard } from '@/server/reminders/status';
import { getSession, requireOrganisation } from '@/server/session';
import { can, ROLE_LABELS } from '@/domain/roles';
import { Submit } from '@/components/Submit';
import { listTransfers } from '@/server/bank/sync';
import { switchCompanyAction } from './reglages/actions';
import { InvoiceList } from './InvoiceList';
import { Landing } from './Landing';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  const title = 'Créancia : vos factures payées, sans y passer vos soirées';
  const description = 'Relances automatiques en votre nom, calcul des pénalités de retard, preuves réunies et dossier prêt pour un commissaire de justice. Pour les petites entreprises.';
  return {
    title, description,
    metadataBase: new URL(process.env.AUTH_URL ?? 'http://localhost:3000'),
    alternates: { canonical: '/' },
    openGraph: { title, description, url: '/', locale: 'fr_FR', type: 'website', images: [{ url: '/accueil/partage.png', width: 1200, height: 630 }] },
    twitter: { card: 'summary_large_image' },
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

function whenOf(v: InvoiceView, asOf: string): string {
  if (v.stage === 'SOLDEE') return 'réglée';
  const late = daysBetween(v.dueDate, asOf);
  return late > 0 ? `${plural(late, 'jour', 'jours')} de retard` : `échéance le ${formatDate(v.dueDate)}`;
}

function Task({ href, icon, tone = '', title, children, testid }: { href: string; icon: IconName; tone?: string; title: ReactNode; children: ReactNode; testid?: string }) {
  return (
    <li data-testid={testid}>
      <Link className="item with-icon" href={href}>
        <span className={`badge ${tone}`}><Icon name={icon} /></span>
        <span>
          <span className="item-title">{title}</span>
          <br />
          <span className="muted small">{children}</span>
        </span>
        <Icon name="chevron" />
      </Link>
    </li>
  );
}

export default async function Home({ searchParams }: { searchParams: Promise<{ acces?: string }> }) {
  const asOf = todayParis();
  if (!(await getSession())?.user) return <Landing today={asOf} />;
  const { organisation, role, companies } = await requireOrganisation();
  const { acces } = await searchParams;
  const [follow, decide] = [can(role, 'suivre'), can(role, 'decider')];
  const [d, r, allDrafts, allProblems, transfers] = await Promise.all([getDashboard(organisation.id, asOf), getReminderDashboard(organisation.id, asOf), countDrafts(organisation.id), listInboundProblems(organisation.id), listTransfers(organisation.id)]);
  // En consultation seule, on ne propose pas ce que la personne ne peut pas ouvrir.
  const [drafts, problems] = follow ? [allDrafts, allProblems] : [0, []];
  const split = moneySplit(d.invoices);
  const others = transfers.length + drafts + problems.length + r.plansToReview.length + r.openDisputes.length + r.prescriptionSoon.length + r.stoppedByPartialPayment.length;
  const empty = d.invoices.length === 0;
  const nothingToDo = !empty && r.active && others === 0 && r.toValidate.length === 0 && r.missingEmail === 0;

  return (
    <section className="page">
      <header className="row-between">
        <div>
          <p className="muted">{organisation.name}{role !== 'DIRIGEANT' && ` · accès ${ROLE_LABELS[role].toLowerCase()}`}</p>
          <h1>Tableau de bord</h1>
        </div>
        {!empty && follow && <Link className="button wide-only" href="/import"><Icon name="plus" /> Importer des factures</Link>}
      </header>
      {acces === 'entreprise' && <p role="alert" className="error">Vous avez changé d&apos;entreprise dans un autre onglet : rien n&apos;a été modifié. Vous voyez maintenant {organisation.name}.</p>}
      {acces === 'refuse' && <p role="alert" className="error">Votre accès ne permet pas cette action : demandez au dirigeant.</p>}
      {companies.length > 1 && (
        <details className="card" data-testid="entreprises">
          <summary>Changer d&apos;entreprise</summary>
          <div className="row">
            {companies.filter((c) => c.id !== organisation.id).map((c) => (
              <form key={c.id} action={switchCompanyAction.bind(null, c.id)}><Submit className="secondary">{c.name}</Submit></form>
            ))}
          </div>
        </details>
      )}

      {empty && others === 0 ? (
        <div className="card empty">
          <Icon name="file" size={40} />
          <h2>{follow ? 'Ajoutez vos premières factures' : 'Pas encore de facture'}</h2>
          {follow ? (
            <>
              <p className="muted">Un PDF, une photo ou un tableau Excel suffit. Aucune relance ne part sans votre accord.</p>
              <Link className="button" href="/import">Importer des factures</Link>
              {decide && <p className="muted small">Vous utilisez Pennylane ? <Link href="/reglages#facturation">Connectez-le</Link> : vos factures arrivent seules.</p>}
            </>
          ) : <p className="muted">Aucune facture n&apos;est encore suivie.</p>}
        </div>
      ) : (
        <div className="hero">
          <div data-testid="kpi-to-collect">
            <span className="muted">À encaisser</span>
            <span className="hero-amount"><Money cents={d.toCollect} /></span>
          </div>
          {split.length > 0 && (
            <div className="stack">
              <div className="split" aria-hidden="true">
                {split.map((p) => <i key={p.key} title={SPLIT_LABELS[p.key]} style={{ '--c': `var(--split-${p.key})`, flex: `${p.pct} 1 0` } as CSSProperties} />)}
              </div>
              <ul className="legend">
                {split.map((p) => (
                  <li key={p.key} style={{ '--c': `var(--split-${p.key})` } as CSSProperties}>
                    <span className="key">{SPLIT_LABELS[p.key]}</span>
                    <Money cents={p.cents} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="kpis">
            <div className="kpi" data-testid="kpi-overdue">
              <span className="muted">Échéance dépassée</span>
              <strong><Money cents={d.overdue} /></strong>
            </div>
            <div className="kpi" data-testid="kpi-dso">
              <span className="muted">Délai moyen de paiement</span>
              <strong>{d.dsoDays === null ? '—' : `${d.dsoDays} jours`}</strong>
            </div>
            <div className="kpi" data-testid="kpi-recovery">
              <span className="muted">Taux encaissé sur 6 mois</span>
              <strong>{d.recoveryRatePct === null ? '—' : `${d.recoveryRatePct} %`}</strong>
            </div>
            {d.delayToTitleDays !== null && (
              <div className="kpi" data-testid="kpi-title">
                <span className="muted">Délai moyen jusqu&apos;à l&apos;ordre de payer</span>
                <strong>{d.delayToTitleDays} jours</strong>
              </div>
            )}
          </div>
        </div>
      )}

      {(!r.active || r.toValidate.length > 0 || others > 0 || r.missingEmail > 0) && !(empty && others === 0) && (
        <section className="stack">
          <h2>{follow ? 'À faire' : 'À savoir'}</h2>
          {!r.active && !decide && <p className="callout">Les relances automatiques ne sont pas activées : c&apos;est au dirigeant de le faire.</p>}
          {!r.active && decide && (
            <ul className="list" data-testid="relances-inactives">
              <Task href="/relances" icon="send" title="Activer les relances automatiques">Aucune relance ne part pour l&apos;instant. Relisez les modèles et activez.</Task>
            </ul>
          )}
          {r.toValidate.length > 0 && (
            <ul className="list" data-testid="a-valider">
              {r.toValidate.map((m) => (
                <Task key={m.messageId} href={`/factures/${m.invoiceId}`} icon="mail" title={`${m.clientName} · ${m.number}`}>
                  {STEP_LABELS[m.kind]} {decide ? 'à approuver' : 'en attente de l’accord du dirigeant'}{m.status === 'REPORTE' ? ' : reportée, sans réponse' : ''}
                </Task>
              ))}
            </ul>
          )}
          {others > 0 && (
            <ul className="list" data-testid="a-traiter">
              {transfers.length > 0 && (
                <Task testid="virements" href="/virements" icon="coins" title={plural(transfers.length, 'virement à confirmer', 'virements à confirmer')}>
                  {follow ? <>De quelle facture s&apos;agit-il ? Les relances concernées attendent votre réponse.</> : 'Les relances concernées attendent une réponse.'}
                </Task>
              )}
              {r.prescriptionSoon.map((p) => (
                <Task key={p.invoiceId} testid="prescription" href={`/factures/${p.invoiceId}`} icon="clock" tone="bad" title={`${p.clientName} · ${p.number}`}>
                  Au-delà du {formatDate(p.prescriptionDate)}, vous ne pourrez plus la réclamer en justice.
                </Task>
              ))}
              {r.plansToReview.map((p) => (
                <Task key={p.planId} href={`/factures/${p.invoiceId}`} icon="calendar" title={`${p.clientName} · ${p.number}`}>{decide ? 'Échéancier proposé : à accepter ou refuser' : 'Échéancier proposé, en attente de l’accord du dirigeant'}</Task>
              ))}
              {r.openDisputes.map((x) => (
                <Task key={x.disputeId} href={`/factures/${x.invoiceId}`} icon="alert" tone="warn" title={`${x.clientName} · ${x.number}`}>Litige signalé : {x.reason}</Task>
              ))}
              {r.stoppedByPartialPayment.map((p) => (
                <Task key={p.invoiceId} testid="paiement-partiel" href={`/factures/${p.invoiceId}`} icon="coins" tone="warn" title={`${p.clientName} · ${p.number}`}>
                  Paiement partiel reçu, relances arrêtées : il reste <Money cents={p.outstanding} />.{follow && ' Reprenez-les si le reste est dû.'}
                </Task>
              ))}
              {problems.length > 0 && (
                <Task href="/factures/a-verifier" icon="mail" tone="bad" title={plural(problems.length, 'e-mail de factures non pris en entier', 'e-mails de factures non pris en entier')}>
                  Certaines factures ne sont pas suivies : voyez lesquelles.
                </Task>
              )}
              {drafts > 0 && (
                <Task testid="factures-a-verifier" href="/factures/a-verifier" icon="file" title={plural(drafts, 'facture à vérifier', 'factures à vérifier')}>
                  Aucune relance ne part avant votre confirmation.
                </Task>
              )}
            </ul>
          )}
          {r.missingEmail > 0 && (
            <p className="callout">{plural(r.missingEmail, 'facture', 'factures')} en retard sans e-mail client{follow ? ` : ouvrez-${r.missingEmail > 1 ? 'les' : 'la'} pour l’ajouter` : ''}.</p>
          )}
        </section>
      )}
      {nothingToDo && (
        <p className="notice row"><Icon name="check" /> Rien à faire aujourd&apos;hui : les relances partent toutes seules.</p>
      )}

      {!empty && (
        <section className="stack">
          <h2>Vos factures</h2>
          <InvoiceList
            rows={d.invoices.map((v) => ({
              id: v.id, clientName: v.clientName, number: v.number, stage: v.stage, stageLabel: STAGE_LABELS[v.stage],
              cents: v.outstanding > 0 ? v.outstanding : v.amountTtc, when: whenOf(v, asOf), dots: v.proof.dots, chargesError: v.chargesError,
            }))}
          />
        </section>
      )}
      {!companies.some((c) => c.role === 'DIRIGEANT') && (
        <p className="muted small">Vous dirigez aussi une entreprise ? <Link href="/demarrage">Créez son espace</Link>.</p>
      )}
    </section>
  );
}
