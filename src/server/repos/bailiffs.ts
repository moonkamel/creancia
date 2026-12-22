import { prisma } from '@/server/db';

export interface BailiffInput {
  name: string;
  office: string;
  email: string;
  phone?: string;
  address?: string;
}

export function listActiveBailiffs() {
  return prisma.bailiff.findMany({ where: { active: true }, orderBy: { name: 'asc' } });
}

/**
 * Remplace la liste des commissaires partenaires : clé = e-mail (minuscules).
 * Un commissaire absent de la liste est désactivé, jamais supprimé (des procédures peuvent le citer).
 */
export async function upsertBailiffs(list: BailiffInput[]): Promise<{ created: number; updated: number }> {
  let created = 0;
  let updated = 0;
  const emails = list.map((b) => b.email.trim().toLowerCase());
  await prisma.$transaction(async (tx) => {
    for (const [i, b] of list.entries()) {
      const data = {
        name: b.name.trim(),
        office: b.office.trim(),
        phone: b.phone?.trim() ?? '',
        address: b.address?.trim() ?? '',
        active: true,
      };
      const existing = await tx.bailiff.findUnique({ where: { email: emails[i] } });
      if (existing) {
        const changed = Object.entries(data).some(([k, v]) => existing[k as keyof typeof data] !== v);
        if (changed) {
          await tx.bailiff.update({ where: { id: existing.id }, data });
          updated++;
        }
      } else {
        await tx.bailiff.create({ data: { ...data, email: emails[i] } });
        created++;
      }
    }
    const gone = await tx.bailiff.updateMany({ where: { email: { notIn: emails }, active: true }, data: { active: false } });
    updated += gone.count;
  });
  return { created, updated };
}

export async function chooseBailiff(orgId: string, bailiffId: string | null): Promise<void> {
  if (bailiffId) {
    const b = await prisma.bailiff.findUnique({ where: { id: bailiffId } });
    if (!b?.active) throw new Error('Commissaire de justice inconnu.');
  }
  await prisma.organisation.update({ where: { id: orgId }, data: { bailiffId } });
}
