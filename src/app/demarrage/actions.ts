'use server';

import { redirect } from 'next/navigation';
import { z } from 'zod';
import { prisma } from '@/server/db';
import { recordAudit } from '@/server/audit';
import { canCreateCompany } from '@/server/members';
import { requireUser } from '@/server/session';
import { isValidSiren, lookupSiren, type CompanyInfo } from '@/server/sirene';

export type LookupResult = { ok: true; company: CompanyInfo | null } | { ok: false; error: string };

export async function lookupSirenAction(siren: string): Promise<LookupResult> {
  await requireUser();
  const clean = siren.replace(/\s/g, '');
  if (!isValidSiren(clean)) return { ok: false, error: 'Ce numéro SIREN ne semble pas valide (9 chiffres).' };
  if (await prisma.organisation.findUnique({ where: { siren: clean } })) {
    return { ok: false, error: "Cette entreprise a déjà un compte Créancia. Demandez à son dirigeant de vous inviter (Réglages, Accès)." };
  }
  return { ok: true, company: await lookupSiren(clean) };
}

const OrganisationForm = z.object({
  siren: z.string().regex(/^\d{9}$/),
  name: z.string().trim().min(1, 'Indiquez le nom de votre entreprise.'),
  address: z.string().trim().default(''),
  legalCategory: z.string().default(''),
  commercant: z.enum(['OUI', 'NON', 'A_CONFIRMER']),
  paymentTermsDays: z.coerce.number().int().min(0).max(60),
  contractRatePct: z.union([z.literal('').transform(() => null), z.coerce.number().min(0).max(100)]).nullable(),
  tone: z.enum(['CORDIAL', 'NEUTRE', 'FERME']),
});

export async function createOrganisation(_: string | null, formData: FormData): Promise<string | null> {
  const user = await requireUser();
  if (!(await canCreateCompany(user.id))) redirect('/');
  const parsed = OrganisationForm.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return parsed.error.issues[0]?.message ?? 'Formulaire incomplet.';
  if (!isValidSiren(parsed.data.siren)) return 'Ce numéro SIREN ne semble pas valide.';

  const org = await prisma.organisation.create({ data: { ...parsed.data, users: { connect: { id: user.id } }, members: { create: { userId: user.id, role: 'DIRIGEANT' } } } });
  await recordAudit(org.id, user.email, 'ORGANISATION_CREEE', { siren: org.siren });
  redirect('/');
}
