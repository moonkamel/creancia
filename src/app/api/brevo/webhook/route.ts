import { z } from 'zod';
import { recordMailEvent } from '@/server/mail/events';
import { sameToken } from '@/server/webhook-auth';

export const dynamic = 'force-dynamic';

const Payload = z.object({
  event: z.string(),
  'message-id': z.string().optional(),
  email: z.string().optional(),
  ts_event: z.number().optional(),
});

/** Webhook Brevo : remise et rejet des relances (authentification « Bearer »). */
export async function POST(req: Request): Promise<Response> {
  const token = process.env.BREVO_WEBHOOK_TOKEN?.trim();
  if (!token) return new Response('Webhook Brevo non configuré.', { status: 503 });
  if (!sameToken(req.headers.get('authorization') ?? '', token)) return new Response('Non autorisé.', { status: 401 });
  let payload: z.infer<typeof Payload>;
  try {
    payload = Payload.parse(JSON.parse(await req.text()));
  } catch {
    return new Response('Corps illisible.', { status: 400 });
  }
  await recordMailEvent({
    event: payload.event,
    messageId: payload['message-id'] ?? '',
    email: payload.email ?? '',
    date: payload.ts_event ? new Date(payload.ts_event * 1000) : new Date(),
  });
  return new Response('ok', { status: 200 });
}
