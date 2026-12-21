import { readFile } from 'node:fs/promises';
import { recordAudit } from '@/server/audit';
import { prisma } from '@/server/db';
import { verifyDossierToken } from '@/server/tokens';

export const dynamic = 'force-dynamic';

/** Téléchargement du dossier par le commissaire de justice (POST : journalisé). */
export async function POST(_req: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const { token } = await params;
  const v = verifyDossierToken(token);
  if ('error' in v) return new Response('Lien non valable.', { status: 404 });
  const p = await prisma.procedure.findUnique({ where: { id: v.procedureId }, include: { invoice: true } });
  if (!p?.archivePath) return new Response('Dossier introuvable.', { status: 404 });
  if (p.status === 'REGLEE' || p.status === 'ABANDONNEE') return new Response('Ce dossier est clos.', { status: 410 });
  let zip: Buffer;
  try {
    zip = await readFile(p.archivePath);
  } catch {
    return new Response('Dossier introuvable.', { status: 404 });
  }
  await recordAudit(p.organisationId, 'commissaire', 'dossier.telecharge', { procedureId: p.id });
  const name = `dossier-${p.invoice.number}.zip`.replace(/[^A-Za-z0-9._-]/g, '_');
  return new Response(new Uint8Array(zip), {
    status: 200,
    headers: { 'content-type': 'application/zip', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' },
  });
}
