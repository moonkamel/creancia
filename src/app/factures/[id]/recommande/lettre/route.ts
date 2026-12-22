import { draftLetter } from '@/server/letters/letters';
import { prisma } from '@/server/db';
import { requireOrganisation } from '@/server/session';

export const dynamic = 'force-dynamic';

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { organisation } = await requireOrganisation('decider');
  if (!(await prisma.invoice.count({ where: { id, organisationId: organisation.id } }))) return new Response('Facture introuvable', { status: 404 });
  const draft = await draftLetter(organisation.id, id);
  if (!draft.ok) return new Response(draft.reason, { status: 409 });
  return new Response(new Uint8Array(draft.pdf), {
    headers: { 'content-type': 'application/pdf', 'content-disposition': 'attachment; filename="mise-en-demeure.pdf"', 'cache-control': 'no-store' },
  });
}
