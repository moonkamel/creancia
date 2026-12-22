import { z } from 'zod';
import type { PostalAddress } from '@/domain/letter';
import type { Cents } from '@/domain/types';

const BASE = 'https://api.mysendingbox.fr';
const TIMEOUT_MS = 30_000;
const MAX_PROOF_BYTES = 10 * 1024 * 1024;

export interface LetterState {
  id: string;
  test: boolean;
  trackingNumber: string | null;
  /** Noms des événements reçus : « letter.distributed »… */
  events: string[];
  returnReason: string | null;
  filingProofUrl: string | null;
  receiptProofUrl: string | null;
}

export interface LetterProvider {
  /** Clé d'essai : rien n'est posté ni facturé. */
  test: boolean;
  price(pages: number): Promise<Cents>;
  send(l: { key: string; to: PostalAddress; from: PostalAddress; pdf: Uint8Array; description: string }): Promise<LetterState>;
  get(id: string): Promise<LetterState>;
  download(url: string): Promise<Uint8Array>;
}

/** Refus certain : la lettre n'a pas été acceptée. */
export class LetterRefusedError extends Error {
  override name = 'LetterRefusedError';
}

const Proof = z.object({ url: z.string().nullish() }).nullish();
const Letter = z.object({
  _id: z.string(),
  mode: z.string().nullish(),
  tracking_number: z.string().nullish(),
  events: z.array(z.object({ name: z.string().nullish() })).nullish(),
  returnToSenderReason: z.string().nullish(),
  filing_proof: Proof,
  delivery_proof: Proof,
});

const parse = (raw: unknown): LetterState => {
  const l = Letter.parse(raw);
  return {
    id: l._id, test: l.mode === 'test', trackingNumber: l.tracking_number ?? null, events: (l.events ?? []).flatMap((e) => e.name ?? []),
    returnReason: l.returnToSenderReason ?? null, filingProofUrl: l.filing_proof?.url ?? null, receiptProofUrl: l.delivery_proof?.url ?? null,
  };
};

const PRODUCT = { color: 'bw', postage_type: 'lrar', postage_speed: 'D1', both_sides: 'false' };

/** MySendingBox, avec la clé de l'entreprise : l'affranchissement est facturé sur son propre compte. */
export function mysendingbox(key: string, fetchImpl: typeof fetch = fetch): LetterProvider {
  const auth = { authorization: `Basic ${Buffer.from(`${key}:`).toString('base64')}`, accept: 'application/json' };
  const call = (path: string, init: RequestInit = {}) =>
    fetchImpl(`${BASE}${path}`, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS), headers: { ...auth, ...(init.headers as Record<string, string>) } });
  const refusal = (status: number) =>
    new LetterRefusedError(
      status === 401 || status === 403 ? 'MySendingBox refuse cette clé.' : status === 402 ? 'MySendingBox demande un moyen de paiement ou du crédit sur votre compte.' : `MySendingBox a refusé la lettre (HTTP ${status}) : vérifiez les adresses.`,
    );
  return {
    test: key.startsWith('test_'),
    async price(pages) {
      const res = await call('/letters/price', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...PRODUCT, both_sides: false, channel: 'paper', page_count: pages }),
      });
      if (res.status >= 400 && res.status < 500) throw refusal(res.status);
      if (!res.ok) throw new Error(`MySendingBox a répondu HTTP ${res.status}`);
      return Math.round(z.object({ total: z.coerce.number().positive() }).parse(await res.json()).total * 100);
    },
    async send(l) {
      const form = new FormData();
      const address = (side: 'to' | 'from', a: PostalAddress) => {
        form.set(`${side}.company`, a.name);
        a.lines.forEach((line, i) => form.set(`${side}.address_line${i + 1}`, line));
        form.set(`${side}.address_postalcode`, a.postalCode);
        form.set(`${side}.address_city`, a.city);
        form.set(`${side}.address_country`, 'France');
      };
      address('to', l.to);
      address('from', l.from);
      for (const [k, v] of Object.entries(PRODUCT)) form.set(k, v);
      form.set('address_placement', 'insert_blank_page');
      form.set('description', l.description);
      form.set('source_file_type', 'file');
      form.set('source_file', new Blob([new Uint8Array(l.pdf)], { type: 'application/pdf' }), 'mise-en-demeure.pdf');
      const res = await call('/letters', { method: 'POST', headers: { 'idempotency-key': l.key }, body: form });
      if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 409 && res.status !== 429) throw refusal(res.status);
      if (!res.ok) throw new Error(`MySendingBox a répondu HTTP ${res.status}`);
      return parse(await res.json());
    },
    async get(id) {
      const res = await call(`/letters/${encodeURIComponent(id)}`);
      if (!res.ok) throw new Error(`MySendingBox a répondu HTTP ${res.status}`);
      return parse(await res.json());
    },
    async download(url) {
      const u = new URL(url);
      if (u.protocol !== 'https:') throw new Error('Adresse de preuve inattendue');
      // La clé n'est envoyée qu'à MySendingBox lui-même.
      const res = await fetchImpl(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: u.origin === BASE ? { authorization: auth.authorization } : {} });
      if (!res.ok) throw new Error(`Preuve non téléchargée (HTTP ${res.status})`);
      if (Number(res.headers.get('content-length') ?? 0) > MAX_PROOF_BYTES) throw new Error('Preuve trop volumineuse');
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > MAX_PROOF_BYTES) throw new Error('Preuve trop volumineuse');
      return bytes;
    },
  };
}
