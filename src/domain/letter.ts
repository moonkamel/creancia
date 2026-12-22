import { composeMessage, formatEuros, frDate, type ComposeInput } from './compose';

/** Longueur maximale d'une ligne d'adresse acceptée par le prestataire de courrier. */
export const ADDRESS_LINE = 45;

export interface PostalAddress {
  name: string;
  lines: string[];
  postalCode: string;
  city: string;
}

/** Découpe une rue en trois lignes au plus ; null si elle ne tient pas. */
function splitStreet(street: string): string[] | null {
  const lines: string[] = [];
  for (const word of street.replace(/\s+/g, ' ').trim().split(' ')) {
    const last = lines.at(-1);
    if (last !== undefined && `${last} ${word}`.length <= ADDRESS_LINE) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines.length <= 3 && lines.every((l) => l.length > 0 && l.length <= ADDRESS_LINE) ? lines : null;
}

/** Adresse postale en France utilisable, ou null. */
export function postalAddress(a: { name: string; street: string; postalCode: string; city: string }): PostalAddress | null {
  const lines = splitStreet(a.street);
  const [name, postalCode, city] = [a.name.trim(), a.postalCode.replace(/\s/g, ''), a.city.trim()];
  if (!lines || !name || !/^\d{5}$/.test(postalCode) || !city || `${postalCode} ${city}`.length > ADDRESS_LINE) return null;
  return { name: name.slice(0, ADDRESS_LINE), lines, postalCode, city };
}

/** « 12 rue des Lilas, 35000 Rennes » → rue, code postal et ville. */
export function parseAddress(name: string, address: string): PostalAddress | null {
  const m = /^(.+?)[\s,]+(\d{5})\s+([^\d,]+)(?:,?\s*France)?$/i.exec(address.replace(/\s+/g, ' ').trim());
  return m ? postalAddress({ name, street: m[1], postalCode: m[2], city: m[3] }) : null;
}

/** Adapte au papier un modèle écrit pour l'e-mail, sans affirmer de relances qui n'ont pas eu lieu. */
export function letterBody(body: string, reminded: boolean): string {
  const text = body.replace(/\bde ce (message|courriel|mail|e-mail)\b/g, 'de cette lettre');
  return reminded ? text : text.replace(/Nos précédentes relances concernant la facture (.+?) étant restées sans effet/, 'La facture $1 étant restée impayée');
}

/** Mise en demeure à poster ; une ligne qui commence par « # » est un titre. */
export function letterLines(c: Omit<ComposeInput, 'kind' | 'debtorLink' | 'aiUsed' | 'onlinePayment' | 'letter'>, to: PostalAddress): string[] {
  const { text } = composeMessage({ ...c, kind: 'MISE_EN_DEMEURE', debtorLink: null, aiUsed: false, onlinePayment: false, letter: true });
  return [
    `# ${c.org.name}`, c.org.address, `SIREN ${c.org.siren}`, '', '',
    to.name, ...to.lines, `${to.postalCode} ${to.city}`, '', '',
    `Le ${frDate(c.asOf)}`, 'Lettre recommandée avec avis de réception', '',
    `# Objet : mise en demeure de payer, facture ${c.invoice.number}, ${formatEuros(c.invoice.outstanding)}`, '',
    ...text.split('\n'),
  ];
}
