import { z } from 'zod';
import { isValidISODate } from '@/domain/dates';
import { normalizeMobile } from '@/domain/phone';
import type { Cents } from '@/domain/types';
import { isValidSiren } from '@/server/sirene';
import { InvoicingAccessError, type ExternalInvoice, type InvoicingProvider } from './provider';

const BASE = 'https://app.pennylane.com/api/external/v2';
const TIMEOUT_MS = 15_000;
/** 100 factures par page : 20 000 au plus. */
const MAX_PAGES = 200;

const Page = z.object({ items: z.array(z.unknown()), has_more: z.boolean().default(false), next_cursor: z.string().nullish() });

const Invoice = z.object({
  id: z.union([z.number(), z.string()]),
  invoice_number: z.string().nullish(),
  currency: z.string().nullish(),
  amount: z.string(),
  date: z.string().nullish(),
  deadline: z.string().nullish(),
  paid: z.boolean().nullish(),
  status: z.string().nullish(),
  draft: z.boolean().nullish(),
  remaining_amount_with_tax: z.string().nullish(),
  customer: z.object({ id: z.union([z.number(), z.string()]) }).nullish(),
});

const Customer = z.object({
  name: z.string(),
  reg_no: z.string().nullish(),
  emails: z.array(z.string()).nullish(),
  phone: z.string().nullish(),
  billing_address: z
    .object({ address: z.string().nullish(), postal_code: z.string().nullish(), city: z.string().nullish(), country_alpha2: z.string().nullish() })
    .nullish(),
});

/** Seules ces factures sont dues ; brouillons, devis, avoirs, bons et factures incomplètes sont ignorés. */
const DUE = new Set(['upcoming', 'late', 'paid', 'partially_paid', 'partially_cancelled', 'cancelled']);
const CREDITED = new Set(['partially_cancelled', 'cancelled']);

function cents(s: string): Cents | null {
  return /^-?\d+(\.\d+)?$/.test(s) ? Math.round(Number(s) * 100) : null;
}

/** Facture lisible et due, ou null. */
export function parseInvoice(raw: unknown): ExternalInvoice | null {
  const r = Invoice.safeParse(raw);
  if (!r.success) return null;
  const i = r.data;
  const status = i.status ?? '';
  const number = i.invoice_number?.trim();
  if (i.draft || !(DUE.has(status) || (status === 'archived' && i.paid)) || !number || (i.currency ?? 'EUR') !== 'EUR' || !i.date || !isValidISODate(i.date)) return null;
  const amount = cents(i.amount);
  if (amount === null || amount <= 0) return null;
  const remaining = i.paid || status === 'paid' || status === 'cancelled' ? 0 : i.remaining_amount_with_tax == null ? null : cents(i.remaining_amount_with_tax);
  if (remaining === null) return null;
  return {
    ref: `pennylane:${i.id}`,
    number,
    issueDate: i.date,
    dueDate: i.deadline && isValidISODate(i.deadline) ? i.deadline : null,
    amount,
    remaining: Math.min(amount, Math.max(0, remaining)),
    state: CREDITED.has(status) ? 'AVOIR' : 'OUVERTE',
    customerRef: i.customer ? String(i.customer.id) : null,
  };
}

/** Accès à Pennylane avec le jeton de l'entreprise (droits de lecture sur les factures et les clients). */
export function pennylane(token: string, fetchImpl: typeof fetch = fetch, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))): InvoicingProvider {
  async function get(path: string, tries = 3): Promise<unknown | null> {
    const res = await fetchImpl(`${BASE}${path}`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 401 || res.status === 403) {
      throw new InvoicingAccessError("Pennylane refuse ce jeton : vérifiez qu'il est actif et qu'il permet de lire les factures et les clients.");
    }
    if (res.status === 429 && tries > 1) {
      await sleep(Math.min(30, Math.max(1, Number(res.headers.get('retry-after')) || 5)) * 1000);
      return get(path, tries - 1);
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Pennylane ne répond pas correctement (HTTP ${res.status})`);
    return res.json();
  }

  return {
    async check() {
      await get('/customer_invoices?limit=1');
      await get('/customers?limit=1');
    },
    async listInvoices(since) {
      const filter = encodeURIComponent(JSON.stringify([{ field: 'date', operator: 'gteq', value: since }]));
      const out: ExternalInvoice[] = [];
      let cursor = '';
      for (let n = 0; n < MAX_PAGES; n++) {
        const page = Page.parse(await get(`/customer_invoices?limit=100&sort=-id&filter=${filter}${cursor && `&cursor=${encodeURIComponent(cursor)}`}`));
        for (const raw of page.items) {
          const i = parseInvoice(raw);
          if (i && i.issueDate >= since) out.push(i);
        }
        if (!page.has_more || !page.next_cursor) return out;
        cursor = page.next_cursor;
      }
      // Une lecture tronquée ne doit pas passer pour complète : des paiements manqueraient.
      throw new Error('Trop de factures à lire chez Pennylane.');
    },
    async getCustomer(ref) {
      const r = Customer.safeParse(await get(`/customers/${encodeURIComponent(ref)}`));
      if (!r.success || !r.data.name.trim()) return null;
      const c = r.data;
      const siren = (c.reg_no ?? '').replace(/\s/g, '').slice(0, 9);
      const email = c.emails?.map((e) => e.trim()).find((e) => z.email().safeParse(e).success) ?? null;
      const a = (c.billing_address?.country_alpha2 ?? 'FR') === 'FR' ? c.billing_address : null;
      return {
        name: c.name.trim(),
        siren: isValidSiren(siren) ? siren : null,
        email,
        phone: normalizeMobile(c.phone),
        street: a?.address?.replace(/\s+/g, ' ').trim() ?? '',
        postalCode: a?.postal_code?.trim() ?? '',
        city: a?.city?.trim() ?? '',
      };
    },
  };
}
