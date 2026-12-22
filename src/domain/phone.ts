/** Mobiles d'outre-mer : préfixe national → indicatif. */
const OVERSEAS: Record<string, string> = {
  '0690': '590', '0691': '590', '0694': '594', '0696': '596', '0697': '596', '0692': '262', '0693': '262', '0639': '262',
};

/** Numéro de mobile français au format international (+336…), ou null si ce n'en est pas un. */
export function normalizeMobile(raw: string | null | undefined): string | null {
  const s = (raw ?? '').replace(/[\s.\-/()]/g, '').replace(/^00/, '+');
  if (/^\+(590|594|596|262)6\d{8}$/.test(s)) return s;
  const national = s.replace(/^\+330?/, '0');
  if (!/^0[67]\d{8}$/.test(national)) return null;
  return `+${OVERSEAS[national.slice(0, 4)] ?? '33'}${national.slice(1)}`;
}

/** « +33612345678 » → « 06 12 34 56 78 » ; les autres indicatifs restent tels quels. */
export function displayPhone(e164: string): string {
  return e164.startsWith('+33') ? `0${e164.slice(3)}`.replace(/(\d{2})(?=\d)/g, '$1 ') : e164;
}
