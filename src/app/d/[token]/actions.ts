'use server';

import { redirect } from 'next/navigation';
import { todayParis } from '@/domain/dates';
import { proposePlan, recordDebtorProof, reportDispute, startCheckout } from '@/server/debtor/actions';
import { InvoiceBusyError } from '@/server/lock';
import { getGateway } from '@/server/payments/gateway';
import { verifyDebtorToken } from '@/server/tokens';

export type DebtorFormState = { done: string | null; error: string | null };

const EXPIRED = "Ce lien n'est plus valable. Demandez un nouveau lien à l'entreprise qui vous a écrit.";

/** Le jeton seul désigne la facture : aucun identifiant venu du formulaire n'est lu. */
function invoiceOf(token: string): string | null {
  const v = verifyDebtorToken(token);
  return 'invoiceId' in v ? v.invoiceId : null;
}

const outcome = (r: { ok: true; message: string } | { ok: false; error: string }): DebtorFormState =>
  r.ok ? { done: r.message, error: null } : { done: null, error: r.error };

/** Facture occupée : un message lisible plutôt qu'une page d'erreur. */
async function orBusy(run: () => Promise<DebtorFormState>): Promise<DebtorFormState> {
  try {
    return await run();
  } catch (e) {
    if (e instanceof InvoiceBusyError) return { done: null, error: e.message };
    throw e;
  }
}

export async function proposePlanAction(token: string, _: DebtorFormState, formData: FormData): Promise<DebtorFormState> {
  const invoiceId = invoiceOf(token);
  if (!invoiceId) return { done: null, error: EXPIRED };
  const count = Number.parseInt(String(formData.get('count') ?? ''), 10);
  const firstDate = String(formData.get('firstDate') ?? '');
  return orBusy(async () => {
    await recordDebtorProof(invoiceId, 'ECHEANCIER');
    return outcome(await proposePlan(invoiceId, { count, firstDate }, todayParis()));
  });
}

export async function disputeAction(token: string, _: DebtorFormState, formData: FormData): Promise<DebtorFormState> {
  const invoiceId = invoiceOf(token);
  if (!invoiceId) return { done: null, error: EXPIRED };
  const files = formData.getAll('pieces').filter((f): f is File => f instanceof File);
  const input = { reason: String(formData.get('reason') ?? ''), comment: String(formData.get('comment') ?? ''), files };
  return orBusy(async () => {
    await recordDebtorProof(invoiceId, 'LITIGE');
    return outcome(await reportDispute(invoiceId, input, todayParis()));
  });
}

export async function checkoutAction(token: string, _: DebtorFormState): Promise<DebtorFormState> {
  const invoiceId = invoiceOf(token);
  if (!invoiceId) return { done: null, error: EXPIRED };
  await recordDebtorProof(invoiceId, 'PAIEMENT');
  const back = `${(process.env.AUTH_URL ?? 'http://localhost:3000').replace(/\/$/, '')}/d/${token}`;
  const r = await startCheckout(invoiceId, getGateway(), back, todayParis());
  if (!r.ok) return { done: null, error: r.error };
  redirect(r.url!);
}
