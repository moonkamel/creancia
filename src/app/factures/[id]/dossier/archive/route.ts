import { todayParis } from '@/domain/dates';
import { prisma } from '@/server/db';
import { downloadOwnArchive } from '@/server/procedure/service';
import { requireOrganisation } from '@/server/session';

export const dynamic = 'force-dynamic';

/** Archive du dossier, préparée à la volée pour que le dirigeant la relise avant l'envoi. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const { user, organisation } = await requireOrganisation();
  const invoice = await prisma.invoice.findFirst({ where: { id, organisationId: organisation.id } });
  if (!invoice) return new Response('Facture introuvable.', { status: 404 });
  const bailiffId = String((await req.formData().catch(() => null))?.get('commissaire') ?? '') || undefined;
  let zip: Buffer;
  try {
    zip = await downloadOwnArchive(organisation.id, id, user.email, todayParis(), bailiffId);
  } catch (e) {
    return new Response((e as Error).message, { status: 409, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }
  const name = `dossier-${invoice.number}.zip`.replace(/[^A-Za-z0-9._-]/g, '_');
  return new Response(new Uint8Array(zip), {
    status: 200,
    headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' },
  });
}
