import { appUrl } from '@/server/debtor/notify';
import { debtorLinkOfSms } from '@/server/sms/send';

export const dynamic = 'force-dynamic';

/** Lien court d'un SMS vers l'espace du client. */
export async function GET(_: Request, { params }: { params: Promise<{ code: string }> }) {
  const location = (await debtorLinkOfSms((await params).code)) ?? appUrl('/d/lien-expire');
  return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' } });
}
