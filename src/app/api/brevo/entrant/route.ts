import { parseInboundPayload, recordInbound, type InboundMail } from '@/server/invoices/inbound';
import { sameToken } from '@/server/webhook-auth';

export const dynamic = 'force-dynamic';

const MAX_BODY_BYTES = 1024 * 1024;

/** Webhook Brevo des e-mails entrants : enregistre et répond ; les pièces sont téléchargées par le planificateur. */
export async function POST(req: Request): Promise<Response> {
  const token = process.env.BREVO_WEBHOOK_TOKEN?.trim();
  if (!token) return new Response('Webhook Brevo non configuré.', { status: 503 });
  if (!sameToken(req.headers.get('authorization') ?? '', token)) return new Response('Non autorisé.', { status: 401 });
  const tooBig = () => {
    console.error('[factures] e-mail entrant refusé : corps de plus de 1 Mo');
    return new Response('Corps trop volumineux.', { status: 413 });
  };
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return tooBig();
  const text = await req.text();
  if (Buffer.byteLength(text) > MAX_BODY_BYTES) return tooBig();
  let body: unknown;
  let mails: InboundMail[];
  try {
    body = JSON.parse(text);
    mails = parseInboundPayload(body);
  } catch {
    // Les noms de champs suffisent à comprendre un changement de format ; jamais le contenu de l'e-mail.
    const keys = (o: unknown) => (o && typeof o === 'object' ? Object.keys(o).slice(0, 40).join(', ') : typeof o);
    const first = (body as { items?: unknown[] } | undefined)?.items?.[0];
    console.error(`[factures] e-mail entrant illisible ; clés : ${keys(body)}${first ? ` ; premier élément : ${keys(first)}` : ''}`);
    return new Response('Corps illisible.', { status: 400 });
  }
  await recordInbound(mails);
  return new Response('ok', { status: 200 });
}
