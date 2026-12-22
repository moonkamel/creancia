'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { prisma } from '@/server/db';
import { sendLetter } from '@/server/letters/letters';
import { requireOrganisation } from '@/server/session';

/** `shownPrice` : prix affiché sur la page que le dirigeant vient de lire. */
export async function sendLetterAction(invoiceId: string, shownPrice: number, formData: FormData): Promise<void> {
  const { user, organisation } = await requireOrganisation('decider');
  if (formData.get('confirm') !== 'oui') redirect(`/factures/${invoiceId}/recommande`);
  if (!(await prisma.invoice.count({ where: { id: invoiceId, organisationId: organisation.id } }))) redirect('/');
  let error: string | null;
  try {
    error = await sendLetter(organisation.id, invoiceId, { acceptedPrice: shownPrice, actor: user.email });
  } catch (e) {
    console.error('[courrier]', (e as Error).message);
    error = "L'envoi n'a pas pu être préparé. Vérifiez la fiche de la facture avant de réessayer.";
  }
  if (error) redirect(`/factures/${invoiceId}/recommande?erreur=${encodeURIComponent(error)}`);
  const last = await prisma.letter.findFirst({ where: { invoiceId }, orderBy: { createdAt: 'desc' }, select: { test: true } });
  revalidatePath(`/factures/${invoiceId}`);
  redirect(`/factures/${invoiceId}?courrier=${last?.test ? 'essai' : 'ok'}`);
}
