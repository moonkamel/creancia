import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { checkAiBody } from '@/domain/guards';
import type { StepKind } from '@/domain/scenario';

export interface WriteInput {
  kind: StepKind;
  tone: 'CORDIAL' | 'NEUTRE' | 'FERME';
  /** Modèle validé par l'entreprise, champs déjà remplacés. */
  templateBody: string;
  clientName: string;
  organisationName: string;
  daysLate: number;
  previousMessages: number;
}

/** Renvoie le texte proposé, ou null en cas de refus ou de sortie absente. */
export type DraftFn = (input: WriteInput) => Promise<string | null>;

export interface WriteResult {
  body: string;
  aiUsed: boolean;
  fallbackReason: string | null;
}

/** Texte d'accompagnement : celui de l'IA s'il passe les garde-fous, sinon le modèle validé. */
export async function writeBody(input: WriteInput, draft: DraftFn | null): Promise<WriteResult> {
  const fallback = (fallbackReason: string): WriteResult => ({ body: input.templateBody, aiUsed: false, fallbackReason });
  if (!draft) return fallback('IA non configurée');
  let proposed: string | null;
  try {
    proposed = await draft(input);
  } catch {
    return fallback('IA indisponible');
  }
  if (proposed === null) return fallback('IA indisponible');
  const body = proposed.trim();
  const violations = checkAiBody(body);
  if (violations.length) return fallback(`Garde-fou : ${violations.join(' ; ')}`);
  return { body, aiUsed: true, fallbackReason: null };
}

const SYSTEM_PROMPT =
  "Tu rédiges, en français, le texte d'accompagnement d'une relance de facture envoyée par une entreprise à un client professionnel. Reformule le modèle fourni pour l'adapter au ton demandé et au contexte, sans en changer le sens. Interdits : chiffres, montants, dates, numéros, liens, adresses e-mail, toute menace, toute mention de justice, d'huissier, de saisie, de frais ou de sanction. Pas de signature ni de formule finale, le logiciel les ajoute. 120 mots au plus.";

/** Modèle commun à toutes les lectures et rédactions. */
export const AI_MODEL = 'claude-opus-5-5';

const Draft = z.object({ body: z.string() });

export function claudeDraft(client: Anthropic): DraftFn {
  return async (input) => {
    const response = await client.beta.messages.parse({
      model: AI_MODEL,
      max_tokens: 2000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaZodOutputFormat(Draft) },
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: JSON.stringify(input) }],
    });
    if (response.stop_reason === 'refusal') return null;
    return response.parsed_output?.body ?? null;
  };
}

/** Rédacteur réel, ou null sans clé d'API (les modèles validés partent alors tels quels). */
export function defaultDraft(): DraftFn | null {
  if (!process.env.ANTHROPIC_API_KEY?.trim()) return null;
  return claudeDraft(new Anthropic());
}
