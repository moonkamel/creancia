import type { LateCharges } from './penalties';
import type { StepKind } from './scenario';
import type { Cents, ISODate } from './types';

export interface ComposeInput {
  kind: StepKind;
  subject: string;
  body: string;
  asOf: ISODate;
  invoice: { number: string; issueDate: ISODate; dueDate: ISODate; outstanding: Cents };
  charges: LateCharges | null;
  /** Client confirmé commerçant : pénalités légales (L441-10). Sinon, seules des pénalités contractuelles sont citées. */
  commercialDebtor: boolean;
  /** Lien signé vers l'espace débiteur, écrit par le code (l'IA ne le voit jamais). */
  debtorLink: string | null;
  /** Corps rédigé par l'IA (sinon : modèle validé tel quel, sans mention IA). */
  aiUsed: boolean;
  /** L'entreprise accepte le paiement en ligne (Stripe connecté). */
  onlinePayment: boolean;
  /** Texte destiné à une lettre et non à un e-mail. */
  letter?: boolean;
  org: { name: string; siren: string; address: string; iban: string; bic: string | null; signature: string };
}

/** Montant en euros, avec des espaces ordinaires (lisible dans tous les clients de messagerie). */
export function formatEuros(cents: Cents): string {
  const neg = cents < 0;
  const abs = Math.abs(cents);
  const units = Math.floor(abs / 100)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${neg ? '-' : ''}${units},${String(abs % 100).padStart(2, '0')} €`;
}

export const frDate = (d: ISODate) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
export const groupIban = (iban: string) => iban.replace(/(.{4})/g, '$1 ').trim();

export function renderTemplate(tpl: string, v: { client: string; entreprise: string; facture: string }): string {
  return tpl.replace(/\{(client|entreprise|facture)\}/g, (_, k: keyof typeof v) => v[k]);
}

export function textToHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '<br>');
}

/** Message final : texte rédigé, puis faits, mentions et signature écrits par le code. */
export function composeMessage(c: ComposeInput): { subject: string; text: string; html: string } {
  const { invoice: inv, org } = c;
  const facts = [
    `Facture : ${inv.number} du ${frDate(inv.issueDate)}, échéance le ${frDate(inv.dueDate)}`,
    `Montant restant dû : ${formatEuros(inv.outstanding)}`,
  ];
  const withCharges = c.kind === 'RELANCE_FERME' || c.kind === 'MISE_EN_DEMEURE';
  if (withCharges && c.charges && (c.charges.penalties > 0 || c.charges.indemnity > 0)) {
    if (c.charges.penalties > 0) {
      facts.push(
        c.commercialDebtor
          ? `Pénalités de retard au ${frDate(c.asOf)} (article L441-10 du code de commerce) : ${formatEuros(c.charges.penalties)}`
          : `Pénalités de retard prévues au contrat, au ${frDate(c.asOf)} : ${formatEuros(c.charges.penalties)}`,
      );
    }
    if (c.charges.indemnity > 0) {
      facts.push(`Indemnité forfaitaire pour frais de recouvrement (article D441-5 du code de commerce) : ${formatEuros(c.charges.indemnity)}`);
    }
    facts.push(`Total dû : ${formatEuros(c.charges.totalDue)}`);
  }
  facts.push(`Règlement par virement : IBAN ${groupIban(org.iban)}${org.bic ? `, BIC ${org.bic}` : ''} — référence ${inv.number}`);
  if (c.debtorLink) {
    const offer = c.onlinePayment ? 'Pour payer en ligne, proposer un échéancier ou nous signaler un problème' : 'Pour proposer un échéancier ou nous signaler un problème';
    facts.push(`${offer} : ${c.debtorLink}`);
  }

  const closing =
    c.kind === 'MISE_EN_DEMEURE'
      ? `${c.letter ? 'La présente lettre' : 'Le présent message'} vaut mise en demeure de payer au sens de l'article 1344 du code civil.`
      : 'Si vous avez réglé cette facture entre-temps, merci de ne pas tenir compte de ce message.';
  const signature = [
    'Cordialement,',
    org.signature.trim() || org.name,
    `${org.name} — SIREN ${org.siren}`,
    ...(org.address.trim() ? [org.address.trim()] : []),
  ].join('\n');
  const aiNotice = `Ce message a été rédigé avec l'aide d'une intelligence artificielle, à partir de modèles validés par ${org.name}.`;

  const text = [c.body.trim(), facts.join('\n'), closing, signature, ...(c.aiUsed ? [aiNotice] : [])].join('\n\n');
  let body = textToHtml(text);
  if (c.debtorLink) {
    const escaped = textToHtml(c.debtorLink);
    body = body.replace(escaped, `<a href="${escaped}">${escaped}</a>`);
  }
  return { subject: c.subject, text, html: `<div style="font-family:sans-serif;line-height:1.5">${body}</div>` };
}
