import { z } from 'zod';
import { isValidISODate } from '@/domain/dates';
import type { BankProvider } from './provider';

const BASE = 'https://api.bridgeapi.io';
const VERSION = '2025-01-15';
const TIMEOUT_MS = 20_000;
const MAX_PAGES = 100;

const List = z.object({ resources: z.array(z.unknown()), pagination: z.object({ next_uri: z.string().nullish() }).nullish() });
const Item = z.object({ id: z.number(), status: z.number(), last_successful_refresh: z.string().nullish() });
const Transaction = z.object({
  id: z.union([z.number(), z.string()]),
  clean_description: z.string().nullish(),
  provider_description: z.string().nullish(),
  amount: z.number(),
  date: z.string(),
  currency_code: z.string().nullish(),
  deleted: z.boolean().nullish(),
  future: z.boolean().nullish(),
});
/** Identifiants refusés, action demandée par la banque, authentification forte à refaire. */
const NEEDS_USER = new Set([402, 429, 1010]);

/** Bridge (Bankin'), prestataire agréé d'information sur les comptes. */
export function bridge(clientId: string, clientSecret: string, fetchImpl: typeof fetch = fetch): BankProvider {
  async function call(method: string, path: string, o: { token?: string; body?: unknown } = {}): Promise<unknown> {
    const res = await fetchImpl(`${BASE}${path}`, {
      method,
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        'Bridge-Version': VERSION, 'Client-Id': clientId, 'Client-Secret': clientSecret, accept: 'application/json',
        ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...(o.body ? { 'content-type': 'application/json' } : {}),
      },
      ...(o.body ? { body: JSON.stringify(o.body) } : {}),
    });
    if (method === 'DELETE' && res.status === 404) return null;
    if (!res.ok) throw new Error(`Bridge a répondu HTTP ${res.status} (${method} ${path.split('?')[0].replace(/[0-9a-f-]{36}/, '…')})`);
    return res.status === 204 ? null : res.json();
  }
  const tokenOf = async (userId: string) =>
    z.object({ access_token: z.string() }).parse(await call('POST', '/v3/aggregation/authorization/token', { body: { user_uuid: userId } })).access_token;

  async function all(first: string, token: string): Promise<unknown[]> {
    const out: unknown[] = [];
    let path: string | null = first;
    for (let n = 0; path && n < MAX_PAGES; n++) {
      const page: z.infer<typeof List> = List.parse(await call('GET', path, { token }));
      out.push(...page.resources);
      const uri = page.pagination?.next_uri;
      const next: string | null = uri && uri !== 'null' ? uri : null; // la documentation montre aussi « null » entre guillemets
      // Le jeton n'est jamais envoyé ailleurs que chez Bridge.
      if (next && !next.startsWith('/v3/aggregation/')) throw new Error('Bridge : page suivante inattendue');
      path = next;
    }
    if (path) throw new Error('Bridge : trop de pages');
    return out;
  }

  return {
    async createUser(reference) {
      return z.object({ uuid: z.string() }).parse(await call('POST', '/v3/aggregation/users', { body: { external_user_id: reference } })).uuid;
    },
    async connectUrl(userId, o) {
      const body = o.reconnectItem
        ? { item_id: Number(o.reconnectItem), force_reauthentication: true, callback_url: o.callbackUrl }
        : { user_email: o.email, country_code: 'FR', account_types: 'payment', callback_url: o.callbackUrl };
      const { url } = z.object({ url: z.url() }).parse(await call('POST', '/v3/aggregation/connect-sessions', { token: await tokenOf(userId), body }));
      if (!/^https:\/\/([a-z0-9-]+\.)*bridgeapi\.io\//.test(url)) throw new Error('Bridge : adresse de connexion inattendue');
      return url;
    },
    async state(userId) {
      const items = z.array(Item).parse(await all('/v3/aggregation/items?limit=100', await tokenOf(userId)));
      const dates = items.map((i) => (i.last_successful_refresh ? new Date(i.last_successful_refresh) : null));
      const oldest = dates.length && dates.every((d) => d && !Number.isNaN(d.getTime())) ? new Date(Math.min(...dates.map((d) => d!.getTime()))) : null;
      return { refreshedAt: oldest, reconnectItem: String(items.find((i) => NEEDS_USER.has(i.status))?.id ?? '') || null, empty: items.length === 0 };
    },
    async credits(userId, since) {
      const rows = await all(`/v3/aggregation/transactions?limit=500&min_date=${since}`, await tokenOf(userId));
      const credits = [];
      const removed: string[] = [];
      for (const raw of rows) {
        const t = Transaction.parse(raw);
        if (t.deleted) removed.push(String(t.id));
        else if (!t.future && t.amount > 0 && (t.currency_code ?? 'EUR') === 'EUR' && isValidISODate(t.date)) {
          // Le libellé d'origine porte la référence ; la version nettoyée la perd souvent.
          const label = (t.provider_description?.trim() || t.clean_description?.trim() || 'Virement reçu').replace(/\s+/g, ' ').slice(0, 300);
          credits.push({ id: String(t.id), date: t.date, amount: Math.round(t.amount * 100), label });
        }
      }
      return { credits, removed };
    },
    async deleteUser(userId) {
      await call('DELETE', `/v3/aggregation/users/${encodeURIComponent(userId)}`);
    },
  };
}

/** Prestataire du serveur, ou null si la connexion bancaire n'est pas ouverte. */
export function getBankProvider(): BankProvider | null {
  const id = process.env.BRIDGE_CLIENT_ID?.trim();
  const secret = process.env.BRIDGE_CLIENT_SECRET?.trim();
  return id && secret ? bridge(id, secret) : null;
}
