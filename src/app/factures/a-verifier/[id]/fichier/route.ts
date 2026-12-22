import { readFile } from 'node:fs/promises';
import { prisma } from '@/server/db';
import { requireOrganisation } from '@/server/session';

export const dynamic = 'force-dynamic';

/** Document d'une facture à vérifier, pour l'entreprise qui l'a reçu. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const { organisation } = await requireOrganisation();
  const draft = await prisma.invoiceDraft.findFirst({ where: { id, organisationId: organisation.id } });
  const bytes = draft?.filePath ? await readFile(draft.filePath).catch(() => null) : null;
  if (!draft || !bytes) return new Response('Document introuvable.', { status: 404 });
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': draft.mimeType,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(draft.originalName)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
