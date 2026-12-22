import { composeMessage, formatEuros, renderTemplate } from '@/domain/compose';
import { can } from '@/domain/roles';
import { formatDate } from '@/lib/format';
import { ensureScenario } from '@/server/repos/scenarios';
import { requireOrganisation } from '@/server/session';
import { ActivationForm, StepsForm } from './StepsForm';

export const dynamic = 'force-dynamic';

export default async function RelancesPage() {
  const { organisation: org, role } = await requireOrganisation();
  const scenario = await ensureScenario(org.id);
  const vars = { client: 'Dupont BTP', entreprise: org.name, facture: 'F-0001' };
  const sampleCharges = { daysLate: 20, outstanding: 120000, penalties: 816, indemnity: 4000, totalDue: 124816 };
  const steps = scenario.steps.map((s) => {
    const c = composeMessage({
      kind: s.kind,
      subject: renderTemplate(s.subjectTemplate, vars),
      body: renderTemplate(s.bodyTemplate, vars),
      asOf: '2026-11-20',
      invoice: { number: 'F-0001', issueDate: '2026-10-01', dueDate: '2026-10-31', outstanding: 120000 },
      charges: sampleCharges,
      commercialDebtor: true,
      debtorLink: `${(process.env.AUTH_URL ?? 'http://localhost:3000').replace(/\/$/, '')}/d/…`,
      aiUsed: true,
      onlinePayment: !!process.env.STRIPE_SECRET_KEY && !!org.stripeAccountId && org.stripeChargesEnabled,
      org: { name: org.name, siren: org.siren, address: org.address, iban: org.iban ?? 'FR76XXXXXXXXXXXXXXXXXXXXXXX', bic: org.bic, signature: org.signature },
    });
    return {
      kind: s.kind,
      offsetDays: s.offsetDays,
      enabled: s.enabled,
      subjectTemplate: s.subjectTemplate,
      bodyTemplate: s.bodyTemplate,
      preview: `Objet : ${c.subject}\n\n${c.text}`,
    };
  });
  const since = scenario.activatedAt ? formatDate(scenario.activatedAt.toISOString().slice(0, 10)) : null;
  return (
    <section className="page reading">
      <header className="stack-tight">
      <h1>Relances</h1>
      <p className="muted">
        Créancia relance vos clients en votre nom, avec ces modèles. Chaque envoi vous est annoncé la veille. Les messages
        au-delà de {formatEuros(org.approvalThresholdCents)} et toutes les mises en demeure vous sont soumis avant envoi.
      </p>
      </header>
      <fieldset className="readonly" disabled={!can(role, 'decider')}>
      <ActivationForm orgId={org.id} decide={can(role, 'decider')} active={!!scenario.activatedAt} since={since} hasIban={!!org.iban} />
      <StepsForm orgId={org.id} steps={steps} />
      </fieldset>
    </section>
  );
}
