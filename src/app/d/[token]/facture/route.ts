import { readFile } from 'node:fs/promises';
import { prisma } from '@/server/db';
import { recordDebtorProof } from '@/server/debtor/actions';
import { verifyDebtorToken } from '@/server/tokens';

export const dynamic = 'force-dynamic';

const NOT_FOUND = () => new Response('Facture indisponible.', { status: 404 });

/** Téléchargement de la facture par le client : un POST, compté comme preuve de consultation. */
export async function POST(_req: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const { token } = await params;
  const v = verifyDebtorToken(token);
  if (!('invoiceId' in v)) return NOT_FOUND();
  const piece = await prisma.proofPiece.findFirst({ where: { invoiceId: v.invoiceId, type: 'FACTURE' }, orderBy: { createdAt: 'desc' } });
  if (!piece) return NOT_FOUND();
  let data: Buffer;
  try {
    data = await readFile(piece.filePath);
  } catch {
    return NOT_FOUND();
  }
  await recordDebtorProof(v.invoiceId, 'PDF');
  const ascii = piece.originalName.normalize('NFD').replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return new Response(new Uint8Array(data), {
    status: 200,
    headers: {
      'Content-Type': piece.originalName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(piece.originalName)}`,
      'Cache-Control': 'no-store',
    },
  });
}
