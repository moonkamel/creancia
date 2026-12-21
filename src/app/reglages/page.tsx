import { requireOrganisation } from '@/server/session';
import { SettingsForm } from './SettingsForm';

export const dynamic = 'force-dynamic';

export default async function ReglagesPage() {
  const { organisation: o } = await requireOrganisation();
  return (
    <section className="stack">
      <h1>Réglages</h1>
      <SettingsForm
        values={{
          iban: o.iban ?? '',
          bic: o.bic ?? '',
          signature: o.signature,
          replyToEmail: o.replyToEmail ?? '',
          threshold: (o.approvalThresholdCents / 100).toFixed(2).replace('.', ','),
          tone: o.tone,
          planMaxInstallments: String(o.planMaxInstallments),
        }}
      />
    </section>
  );
}
