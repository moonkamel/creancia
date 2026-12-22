import { isBusinessDay } from './business-days';
import { formatEuros, frDate } from './compose';
import type { Cents, ISODate } from './types';

export const SMS_LENGTH = 160;

/** Caractères écrits de la même façon dans tous les téléphones : un accent rare doublerait le prix du message. */
const plain = (s: string) =>
  s.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/œ/g, 'oe').replace(/Œ/g, 'OE').replace(/[’‘]/g, "'").replace(/€/g, 'EUR').replace(/[^\x20-\x5A\x61-\x7A]/g, ' ').replace(/\s+/g, ' ').trim();

export function smsText(d: { orgName: string; number: string; outstanding: Cents; dueDate: ISODate; url: string }): string {
  const write = (name: string, number: string) =>
    `${name} : facture ${number}, ${plain(formatEuros(d.outstanding))} echue le ${frDate(d.dueDate)}. Regler ou nous repondre : ${d.url}`;
  const name = plain(d.orgName);
  const number = plain(d.number);
  const full = write(name, number);
  if (full.length <= SMS_LENGTH) return full;
  // Le nom est raccourci en premier ; le numéro et le lien doivent rester exacts.
  return write(name.slice(0, Math.max(11, name.length - (full.length - SMS_LENGTH))).trim(), number);
}

/** Nom affiché comme expéditeur : 11 lettres ou chiffres au plus, dont au moins une lettre. */
export function smsSender(orgName: string): string {
  const s = plain(orgName).replace(/[^A-Za-z0-9]/g, '').slice(0, 11);
  return /[A-Za-z]/.test(s) && s.length >= 3 ? s : 'Creancia';
}

/** Du lundi au vendredi, hors jours fériés, de 10 h à 18 h (heure de Paris). */
export function smsAllowedAt(now: Date): boolean {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  const hour = Number(get('hour'));
  return hour >= 10 && hour < 18 && isBusinessDay(`${get('year')}-${get('month')}-${get('day')}`);
}
