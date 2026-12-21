import type { ISODate } from './types';

/** Annonce du BODACC, réduite à ce qui sert à repérer une procédure collective. */
export interface BodaccNotice {
  publishedOn: ISODate;
  /** Famille de l'avis (`collective` pour les procédures collectives). */
  family: string;
  /** Famille du jugement (« Jugement d'ouverture », « Jugement de clôture »…). */
  judgmentFamily: string;
  /** Nature détaillée du jugement. */
  judgmentNature: string;
}

const norm = (s: string) =>
  s.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/[’'`]/g, ' ').replace(/\s+/g, ' ').trim();

const startsWith = (n: BodaccNotice, prefix: string) =>
  norm(n.judgmentFamily).startsWith(prefix) || norm(n.judgmentNature).startsWith(prefix);

/**
 * Date de publication de l'ouverture de procédure collective la plus récente,
 * ou null si aucune, ou si une clôture a été publiée après elle.
 */
export function latestOpening(notices: BodaccNotice[]): ISODate | null {
  const collective = notices.filter((n) => norm(n.family) === 'collective');
  const openings = collective.filter((n) => startsWith(n, 'jugement d ouverture')).map((n) => n.publishedOn).sort();
  const latest = openings.at(-1);
  if (!latest) return null;
  const closedAfter = collective.some((n) => startsWith(n, 'jugement de cloture') && n.publishedOn > latest);
  return closedAfter ? null : latest;
}
