'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { confirmTransfer, dismissTransfer } from '@/server/bank/sync';
import { requireOrganisation } from '@/server/session';

export async function confirmTransferAction(transferId: string, invoiceId: string): Promise<void> {
  const { user, organisation } = await requireOrganisation('suivre');
  const outcome = await confirmTransfer(organisation.id, transferId, invoiceId, user.email);
  revalidatePath('/', 'layout');
  redirect(`/virements?resultat=${outcome === 'NOTE' ? 'note' : outcome === 'DEJA_NOTE' ? 'deja' : 'perime'}`);
}

export async function dismissTransferAction(transferId: string): Promise<void> {
  const { user, organisation } = await requireOrganisation('suivre');
  await dismissTransfer(organisation.id, transferId, user.email);
  revalidatePath('/', 'layout');
}
