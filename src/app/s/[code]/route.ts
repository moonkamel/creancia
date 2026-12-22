import { appUrl } from '@/server/debtor/notify';
import { invoiceOfSmsCode } from '@/server/sms/send';
import { signDebtorToken } from '@/server/tokens';

export const dynamic = 'force-dynamic';

/** Lien court d'un SMS vers l'espace du client. */
export async function GET(_: Request, { params }: { params: Promise<{ code: string }> }) {
  const invoiceId = await invoiceOfSmsCode((await params).code);
  return new Response(null, {
    status: 302,
    headers: { location: appUrl(`/d/${invoiceId ? signDebtorToken(invoiceId) : 'lien-expire'}`), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' },
  });
}
