import { z } from 'zod';
import { isValidIban, normalizeIban } from '@/domain/iban';
import { prisma } from '@/server/db';

export type Tone = 'CORDIAL' | 'NEUTRE' | 'FERME';

export interface SettingsInput {
  iban: string | null;
  bic: string | null;
  signature: string;
  replyToEmail: string | null;
  approvalThresholdCents: number;
  tone: Tone;
  /** Mensualités acceptées sans accord de l'entreprise (0 : toujours soumis). */
  planMaxInstallments: number;
}

export class SettingsError extends Error {
  constructor(public field: keyof SettingsInput, message: string) {
    super(message);
    this.name = 'SettingsError';
  }
}

export async function updateSettings(orgId: string, s: SettingsInput): Promise<void> {
  const iban = s.iban?.trim() ? normalizeIban(s.iban) : null;
  if (iban && !isValidIban(iban)) throw new SettingsError('iban', "Cet IBAN n'est pas valide : vérifiez sa saisie.");
  if (!iban) {
    const active = await prisma.scenario.findUnique({ where: { organisationId: orgId }, select: { activatedAt: true } });
    if (active?.activatedAt) {
      throw new SettingsError('iban', "Vos relances automatiques en ont besoin : désactivez-les avant d'effacer l'IBAN.");
    }
  }
  const bic = s.bic?.trim() ? s.bic.replace(/\s+/g, '').toUpperCase() : null;
  if (bic && !/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic)) throw new SettingsError('bic', "Ce BIC n'est pas valide.");
  const replyToEmail = s.replyToEmail?.trim() || null;
  if (replyToEmail && !z.email().safeParse(replyToEmail).success) {
    throw new SettingsError('replyToEmail', "Cette adresse e-mail n'est pas valide.");
  }
  if (!Number.isInteger(s.approvalThresholdCents) || s.approvalThresholdCents < 0) {
    throw new SettingsError('approvalThresholdCents', 'Le seuil doit être un montant positif.');
  }
  if (!['CORDIAL', 'NEUTRE', 'FERME'].includes(s.tone)) throw new SettingsError('tone', 'Ton inconnu.');
  if (!Number.isInteger(s.planMaxInstallments) || s.planMaxInstallments < 0 || s.planMaxInstallments > 6) {
    throw new SettingsError('planMaxInstallments', 'Choisissez entre 0 et 6 mensualités.');
  }
  await prisma.organisation.update({
    where: { id: orgId },
    data: {
      iban,
      bic,
      signature: s.signature.trim().slice(0, 500),
      replyToEmail,
      approvalThresholdCents: s.approvalThresholdCents,
      tone: s.tone,
      planMaxInstallments: s.planMaxInstallments,
    },
  });
}
