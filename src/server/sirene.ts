import { z } from 'zod';
import type { CommercantStatus } from '@/domain/types';

export interface CompanyInfo {
  siren: string;
  name: string;
  address: string;
  legalCategory: string;
  commercant: CommercantStatus;
}

const SIRENE_BASE = 'https://api.insee.fr/api-sirene/3.11';

const UniteLegaleSchema = z.object({
  uniteLegale: z.object({
    siren: z.string(),
    nomUniteLegale: z.string().nullish(),
    prenom1UniteLegale: z.string().nullish(),
    periodesUniteLegale: z
      .array(
        z.object({
          dateFin: z.string().nullish(),
          denominationUniteLegale: z.string().nullish(),
          nomUniteLegale: z.string().nullish(),
          categorieJuridiqueUniteLegale: z.string().nullish(),
          nicSiegeUniteLegale: z.string().nullish(),
        }),
      )
      .min(1),
  }),
});

const EtablissementSchema = z.object({
  etablissement: z.object({
    adresseEtablissement: z.object({
      numeroVoieEtablissement: z.string().nullish(),
      typeVoieEtablissement: z.string().nullish(),
      libelleVoieEtablissement: z.string().nullish(),
      codePostalEtablissement: z.string().nullish(),
      libelleCommuneEtablissement: z.string().nullish(),
    }),
  }),
});

export function isValidSiren(s: string): boolean {
  if (!/^\d{9}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    let d = Number(s[8 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

/** Catégorie juridique INSEE → statut de commerçant. L'entrepreneur individuel reste à confirmer. */
export function classifyCommercant(legalCategory: string): CommercantStatus {
  if (legalCategory.startsWith('5')) return 'OUI';
  if (legalCategory.startsWith('9') || legalCategory.startsWith('7')) return 'NON';
  return 'A_CONFIRMER';
}

async function getJson(url: string, key: string, fetchImpl: typeof fetch): Promise<unknown | null> {
  const res = await fetchImpl(url, { headers: { 'X-INSEE-Api-Key-Integration': key, Accept: 'application/json' } });
  if (!res.ok) return null;
  return res.json();
}

export async function lookupSiren(siren: string, fetchImpl: typeof fetch = fetch): Promise<CompanyInfo | null> {
  const key = process.env.INSEE_API_KEY;
  if (!key || !isValidSiren(siren)) return null;
  try {
    const parsed = UniteLegaleSchema.safeParse(await getJson(`${SIRENE_BASE}/siren/${siren}`, key, fetchImpl));
    if (!parsed.success) return null;
    const ul = parsed.data.uniteLegale;
    const current = ul.periodesUniteLegale.find((p) => !p.dateFin) ?? ul.periodesUniteLegale[0];
    const name =
      current.denominationUniteLegale ??
      [ul.prenom1UniteLegale, current.nomUniteLegale ?? ul.nomUniteLegale].filter(Boolean).join(' ');
    const legalCategory = current.categorieJuridiqueUniteLegale ?? '';

    let address = '';
    if (current.nicSiegeUniteLegale) {
      const etab = EtablissementSchema.safeParse(
        await getJson(`${SIRENE_BASE}/siret/${siren}${current.nicSiegeUniteLegale}`, key, fetchImpl),
      );
      if (etab.success) {
        const a = etab.data.etablissement.adresseEtablissement;
        const street = [a.numeroVoieEtablissement, a.typeVoieEtablissement, a.libelleVoieEtablissement].filter(Boolean).join(' ');
        const city = [a.codePostalEtablissement, a.libelleCommuneEtablissement].filter(Boolean).join(' ');
        address = [street, city].filter(Boolean).join(', ');
      }
    }
    return { siren: ul.siren, name, address, legalCategory, commercant: classifyCommercant(legalCategory) };
  } catch {
    return null;
  }
}
