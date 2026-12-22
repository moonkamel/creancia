/** Formulations interdites (normalisées) : intimidation, imitation d'un acte judiciaire, frais indus. */
export const FORBIDDEN_TERMS: string[] = [
  'huissier', 'saisie', 'saisir', 'penal', 'penale', 'penales', 'plainte', 'gendarmerie', 'police', 'prison',
  'casier judiciaire', 'fichier', 'fichage', 'banque de france', 'interdit bancaire', 'frais', 'tribunal',
  'proces', 'avocat', 'commissaire de justice', 'injonction', 'contentieux', 'derniere chance',
  'dernier avertissement', 'immediatement', 'sous peine', 'liste noire',
];

export const TEMPLATE_PLACEHOLDERS = ['client', 'entreprise', 'facture'] as const;

export function normalize(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/\p{Diacritic}/gu, '');
}

function forbiddenFound(text: string): string[] {
  const n = normalize(text);
  return FORBIDDEN_TERMS.filter((t) => new RegExp(`(?<![\\p{L}\\p{N}])${t}(?![\\p{L}\\p{N}])`, 'u').test(n));
}

const forbiddenMessages = (text: string) => forbiddenFound(text).map((t) => `Formulation interdite : « ${t} »`);

/** Contrôle d'un modèle saisi par l'entreprise. */
export function checkTemplate(text: string): string[] {
  const v = forbiddenMessages(text);
  for (const m of text.matchAll(/\{([^}]*)\}/g)) {
    if (!(TEMPLATE_PLACEHOLDERS as readonly string[]).includes(m[1])) v.push(`Champ inconnu : {${m[1]}}`);
  }
  if (text.includes('€')) v.push('Pas de montant dans le modèle : le logiciel ajoute lui-même les sommes dues.');
  return v;
}

/** Contrôle du texte rédigé par l'IA : vide si on peut l'envoyer. */
export function checkAiBody(body: string): string[] {
  const v: string[] = [];
  if (!body.trim()) v.push('Texte vide');
  if (body.length > 1500) v.push('Texte trop long');
  if (/\d/.test(body)) v.push('Contient un chiffre');
  if (body.includes('€')) v.push('Contient le symbole €');
  if (/http|www\.|@/i.test(body)) v.push('Contient un lien ou une adresse');
  if (/[{}]/.test(body)) v.push('Contient un champ non remplacé');
  return v.concat(forbiddenMessages(body));
}
