import { appUrl } from '@/server/debtor/notify';
import { getBankProvider } from '@/server/bank/bridge';
import { finishBankConnection } from '@/server/bank/sync';
import { requireOrganisation } from '@/server/session';

export const dynamic = 'force-dynamic';

/** Retour de Bridge. Rien n'est cru dans l'adresse : l'état est relu auprès du prestataire. */
export async function GET() {
  const { user, organisation } = await requireOrganisation('decider');
  const provider = getBankProvider();
  let notice = 'indisponible';
  if (provider) {
    try {
      notice = (await finishBankConnection(organisation.id, user.email, provider)) ? 'ok' : 'annulee';
    } catch (e) {
      console.error('[banque] retour :', (e as Error).message);
    }
  }
  return new Response(null, { status: 303, headers: { location: appUrl(`/reglages?banque=${notice}#banque`) } });
}
