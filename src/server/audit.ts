import { prisma } from '@/server/db';

export async function recordAudit(orgId: string, actor: string, action: string, payload: unknown): Promise<void> {
  await prisma.auditEvent.create({
    data: { organisationId: orgId, actor, action, payload: JSON.parse(JSON.stringify(payload ?? null)) },
  });
}
