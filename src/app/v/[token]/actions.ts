'use server';

import { revalidatePath } from 'next/cache';
import { todayParis } from '@/domain/dates';
import { prisma } from '@/server/db';
import { approveMessage, markPaidFromMessage, refuseMessage, setPaused, type DecisionResult } from '@/server/reminders/decisions';
import { verifyToken } from '@/server/tokens';

export type LinkAction = 'approve' | 'refuse' | 'paid' | 'pause';
export type LinkState = { done: string | null; error: string | null };

const DONE: Record<LinkAction, string> = {
  approve: "C'est noté : le message partira au prochain passage.",
  refuse: "C'est noté : ce message ne sera pas envoyé.",
  paid: "C'est noté : la facture est marquée payée et les relances sont arrêtées.",
  pause: "C'est noté : les relances de cette facture sont en pause.",
};

export async function linkAction(token: string, action: LinkAction, _: LinkState): Promise<LinkState> {
  const v = verifyToken(token);
  if ('error' in v) return { done: null, error: "Ce lien n'est plus valable. Connectez-vous à Créancia pour retrouver ce message." };
  const m = await prisma.message.findUnique({ where: { id: v.messageId } });
  if (!m) return { done: null, error: 'Message introuvable.' };
  const actor = 'lien-email';
  const today = todayParis();
  let r: DecisionResult = { ok: true };
  if (action === 'approve') r = await approveMessage(m.id, actor, today);
  else if (action === 'refuse') r = await refuseMessage(m.id, actor);
  else if (action === 'paid') r = await markPaidFromMessage(m.id, actor, today);
  else await setPaused(m.organisationId, m.invoiceId, true, actor);
  revalidatePath(`/factures/${m.invoiceId}`);
  revalidatePath('/');
  return r.ok ? { done: DONE[action], error: null } : { done: null, error: r.reason };
}
