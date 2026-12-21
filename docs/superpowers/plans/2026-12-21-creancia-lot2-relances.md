# Créancia, lot 2 : les relances, plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** relancer automatiquement les clients en retard, au nom de l'entreprise, avec des messages rédigés par l'IA à partir de modèles validés, sans jamais relancer une facture payée.

**Architecture :** la logique de décision est pure, dans `src/domain/` : choix de l'étape, blocages, garde-fous et composition du message. Un moteur idempotent, `runReminderTick({ today })`, la relie à la base, à la rédaction IA (API Claude, avec repli sur le modèle validé) et à un transport d'e-mail (fichier en test, Brevo en production). pg-boss le lance chaque heure. Les validations en un geste passent par des liens signés (HMAC) qui mènent à une page de confirmation : aucune action sur un simple GET.

**Tech Stack :** l'existant du lot 1 (Next.js 15, Prisma 7, PostgreSQL 16, Vitest, Playwright), plus `@anthropic-ai/sdk`, `pg-boss` et l'API HTTP de Brevo (via `fetch`).

**Spec :** `docs/superpowers/specs/2026-12-21-creancia-mvp-design.md` (§3 anti-objectifs, §4, §5.4, §7, §10). Le lot 1 est décrit dans `docs/superpowers/plans/2026-12-21-creancia-lot1-socle.md`.

## Global Constraints

- Interface et messages en français, sans jargon. Montants en centimes (`Cents`) et dates `ISODate` (`YYYY-MM-DD`, jour de Paris via `todayParis`), comme au lot 1.
- **Jamais de relance sur une facture payée.** Juste avant chaque envoi, le moteur relit la facture en base et annule l'envoi au moindre blocage.
- Les relances s'arrêtent dès un paiement (total ou partiel), un litige ou une pause. L'échéancier arrive au lot 3.
- Aucun message ne part tant que l'entreprise n'a pas activé le scénario après l'avoir relu (« un humain valide chaque modèle de scénario »). L'activation exige un IBAN.
- Validation humaine obligatoire pour toute mise en demeure et pour toute facture de plus de 5 000 € TTC (`amountTtc > approvalThresholdCents`, 500 000 par défaut, réglable). Sans décision sous 3 jours, le message passe à REPORTE. Il n'est jamais envoyé d'office.
- Les montants, les dates, les références juridiques, l'IBAN et la mention IA sont écrits par le code. L'IA ne rédige que le texte d'accompagnement (formule d'appel et paragraphes), qui ne doit contenir ni chiffre, ni « € », ni lien, ni formulation interdite. Sinon, c'est le modèle validé qui est envoyé.
- Pénalités et indemnité de 40 € ne sont réclamées qu'aux étapes RELANCE_FERME et MISE_EN_DEMEURE, et seulement si le client est commerçant (`OUI`). Pour un client `NON` ou `A_CONFIRMER`, on réclame seulement les pénalités contractuelles (`contractRatePct`), jamais l'indemnité : appeler `computeLateCharges` avec `debtorCommercant: 'NON'` pour `A_CONFIRMER`.
- Modèle IA : `claude-opus-5-5`, effort `low`, sortie structurée `{ body: string }`, repli serveur activé (`fallbacks: 'default'`, bêta `server-side-fallback-2026-07-01`). En cas de refus, d'erreur ou d'absence de clé, on utilise le modèle validé. Aucun identifiant de modèle dans les messages de commit.
- Liens signés : HMAC-SHA256 avec `AUTH_SECRET`, valables 7 jours, limités à un seul message. Un GET n'exécute jamais d'action (les filtres anti-spam ouvrent les liens).
- Le transport par fichier reste interdit en production, sauf si `CREANCIA_ALLOW_FILE_MAILER=1`.
- Tests : `npx vitest run` et `npm run test:e2e` doivent passer à la fin de chaque tâche qui les touche. Les tests ne réinitialisent jamais la base par Prisma (`migrate reset` est refusé). Ils utilisent `resetDb()`, qu'il faut étendre aux nouvelles tables.

## Review Focus

1. **Paiement saisi entre la planification et l'envoi, même le jour de l'envoi** : le message passe à ANNULE avec le motif « Paiement reçu » et n'est pas envoyé (tâche 8, `annule l'envoi si un paiement arrive après la planification`).
2. **Filtre anti-spam qui ouvre les liens de l'e-mail** : afficher `/v/<jeton>` ne change rien en base ; seul le bouton (POST) agit (tâche 9, `la page du lien ne modifie rien`).
3. **Facture importée très en retard (J+40)** : le premier message n'est pas une mise en demeure, et deux messages sont séparés d'au moins 5 jours (tâche 2, `rattrapage sans mise en demeure d'emblée`, `écart minimal`).
4. **Moteur lancé deux fois en même temps** : un seul envoi par message (tâche 8, `deux ticks simultanés n'envoient qu'une fois`).
5. **Lien falsifié, expiré ou d'un autre message** : refus clair, sans action (tâche 7, tests de `verifyToken` ; tâche 9, page d'erreur).

---

## Fichiers

| Fichier | Rôle |
|---|---|
| `prisma/schema.prisma` + migration `lot2_relances` | Réglages de l'entreprise, `Scenario`, `ScenarioStep`, `Message`, champs de pause sur `Invoice` |
| `src/domain/iban.ts` | Validation d'IBAN (modulo 97) |
| `src/domain/scenario.ts` | Étapes par défaut, `selectStep` |
| `src/domain/reminder-rules.ts` | `reminderBlock`, `requiresApproval`, libellés |
| `src/domain/guards.ts` | Formulations interdites, `checkAiBody`, `checkTemplate` |
| `src/domain/compose.ts` | `renderTemplate`, `composeMessage` (bloc de faits, mentions, signature) |
| `src/server/ai/writer.ts` | `writeBody` (Claude avec repli sur le modèle) |
| `src/server/mail/transport.ts` | Transports fichier et Brevo, `getTransport` |
| `src/server/mailer.ts` | `sendMail` passe par `getTransport` (e-mails système) |
| `src/server/tokens.ts` | `signToken`, `verifyToken` |
| `src/server/repos/scenarios.ts` | `ensureScenario`, `saveSteps`, `setActivation` |
| `src/server/repos/settings.ts` | `updateSettings` |
| `src/server/reminders/engine.ts` | `runReminderTick`, `decideMessage` |
| `src/server/reminders/notify.ts` | Préavis quotidien et demande de validation au dirigeant |
| `src/server/reminders/status.ts` | `getReminderStatus` (fiche facture, tableau de bord) |
| `src/worker.ts`, `scripts/tick.ts` | Planification pg-boss, lancement manuel |
| `src/app/reglages/`, `src/app/relances/`, `src/app/v/[token]/` | Pages |
| `src/app/factures/[id]/` (modif.), `src/app/page.tsx` (modif.) | Bloc relances, actions à valider |

---

### Tâche 1 : schéma et réglages de l'entreprise

**Files :**
- Modify : `prisma/schema.prisma`, `tests/helpers/db.ts`, `.env.example`
- Create : `src/domain/iban.ts`, `src/server/repos/settings.ts`, `src/app/reglages/page.tsx`, `src/app/reglages/actions.ts`, `src/app/reglages/SettingsForm.tsx`
- Test : `tests/domain/iban.test.ts`, `tests/server/settings.test.ts`

**Interfaces :**
- Produces (schéma) :
  - `Organisation` + `iban String?`, `bic String?`, `signature String @default("")`, `replyToEmail String?`, `approvalThresholdCents Int @default(500000)` ;
  - `Invoice` + `remindersPaused Boolean @default(false)`, `remindersResumedPaid Int @default(0)` (total déjà payé au moment de la reprise) ;
  - `enum StepKind { RAPPEL CONSTAT RELANCE RELANCE_FERME MISE_EN_DEMEURE }` ;
  - `enum MessageStatus { PLANIFIE A_VALIDER APPROUVE REPORTE ENVOI_EN_COURS ENVOYE ANNULE ECHEC }` ;
  - `Scenario { id, organisationId String @unique, activatedAt DateTime?, steps ScenarioStep[] }` ;
  - `ScenarioStep { id, scenarioId, kind StepKind, offsetDays Int, enabled Boolean @default(true), subjectTemplate String, bodyTemplate String, @@unique([scenarioId, kind]) }` ;
  - `Message { id, organisationId, invoiceId, stepId, kind StepKind, status MessageStatus, subject String, body String, text String @default(""), html String @default(""), aiUsed Boolean, requiresApproval Boolean, plannedFor String, noticeDate String?, approvalRequestedAt DateTime?, decidedAt DateTime?, decidedBy String?, sentAt DateTime?, providerId String?, cancelReason String?, error String?, createdAt DateTime @default(now()), @@unique([invoiceId, stepId]) }`, avec `onDelete: Cascade` depuis `Invoice` et `Organisation` ; pas de cascade depuis `ScenarioStep`, puisque les étapes ne sont jamais supprimées.
- Produces : `isValidIban(iban: string): boolean`, `normalizeIban(iban: string): string` (majuscules, sans espaces), `updateSettings(orgId: string, s: SettingsInput): Promise<void>` avec `SettingsInput = { iban: string | null; bic: string | null; signature: string; replyToEmail: string | null; approvalThresholdCents: number; tone: Tone }`. La fonction lève `SettingsError(field, message)` sur une donnée invalide.

- [ ] **Étape 1 : écrire les tests qui échouent.** `iban.test.ts` :
  - `isValidIban('FR76 3000 6000 0112 3456 7890 189')` vaut `true` ;
  - `isValidIban('FR76 3000 6000 0112 3456 7890 188')` vaut `false` ;
  - `isValidIban('')` vaut `false` ;
  - `normalizeIban('fr76 3000 6000 0112 3456 7890 189')` vaut `'FR7630006000011234567890189'`.

  `settings.test.ts` : un IBAN valide est enregistré normalisé ; un IBAN invalide lève `SettingsError` sur le champ `'iban'` ; un seuil négatif lève `SettingsError` sur le champ `'approvalThresholdCents'`.
- [ ] **Étape 2 :** `npx vitest run tests/domain/iban.test.ts tests/server/settings.test.ts`. Résultat attendu : ÉCHEC (module introuvable).
- [ ] **Étape 3 : implémenter.**
  - Modifier le schéma, puis `npx prisma migrate dev --name lot2_relances` sur la base de développement et `npm run db:test:prepare`.
  - Étendre le `TRUNCATE` de `resetDb` à `"Message","ScenarioStep","Scenario"`.
  - Écrire `iban.ts`, puis `settings.ts`, qui valide aussi `replyToEmail` avec `z.email()`.
  - Page `/reglages` : formulaire IBAN, BIC, signature, adresse de réponse, seuil de validation en euros, ton. Elle utilise `requireOrganisation`, `useActionState` et affiche l'erreur sous le champ concerné.
  - Ajouter un lien « Réglages » dans l'en-tête de `layout.tsx`.
  - Dans `.env.example`, ajouter `ANTHROPIC_API_KEY=""`, `MAIL_TRANSPORT="file"`, `BREVO_API_KEY=""` et `MAIL_FROM="relances@creancia.fr"`, avec un commentaire pour chacune.
- [ ] **Étape 4 :** les tests de l'étape 2 passent, et `npx vitest run` est entièrement au vert.
- [ ] **Étape 5 : commit** `feat: réglages de l'entreprise et schéma des relances`.

### Tâche 2 : scénario par défaut et choix de l'étape

**Files :** Create `src/domain/scenario.ts`. Test : `tests/domain/scenario.test.ts`.

**Interfaces :**
- Produces :
  - `StepKind` (type miroir de l'enum) ;
  - `STEP_LABELS: Record<StepKind, string>` = { RAPPEL : « Rappel avant échéance », CONSTAT : « Constat de retard », RELANCE : « Relance », RELANCE_FERME : « Relance ferme avec pénalités », MISE_EN_DEMEURE : « Mise en demeure » } ;
  - `DEFAULT_STEPS: Array<{ kind; offsetDays; subjectTemplate; bodyTemplate }>`, avec les offsets −5, 1, 8, 15 et 30 ;
  - `MIN_GAP_DAYS = 5` ;
  - `selectStep(input: SelectInput): { stepId: string; kind: StepKind; plannedFor: ISODate } | null`, où `SelectInput = { steps: Array<{ id; kind; offsetDays; enabled }>; dueDate: ISODate; today: ISODate; consumed: Array<{ stepId: string; plannedFor: ISODate }> }`.
- Règle (algorithme fixé) :
  - `sendDate(s) = dueDate + offsetDays`, `last` = le plus grand `plannedFor` consommé, `maxOffset` = le plus grand offset parmi les étapes consommées ;
  - candidates : étapes `enabled`, non consommées, d'offset strictement supérieur à `maxOffset`, telles que `max(sendDate, last + MIN_GAP_DAYS) ≤ today + 1` ;
  - on retient la candidate d'offset maximal ; si rien n'a jamais été consommé et que c'est une MISE_EN_DEMEURE, on retient la candidate non MISE_EN_DEMEURE d'offset maximal, s'il en existe une ;
  - `plannedFor = max(sendDate, last + MIN_GAP_DAYS, today + 1)`.
- Textes des modèles par défaut (copie fixée ; placeholders `{client}`, `{entreprise}`, `{facture}`) :
  - RAPPEL : « Petit rappel : facture {facture} » / « Bonjour,\n\nNous nous permettons de vous rappeler que la facture {facture} arrive bientôt à échéance. Vous trouverez ci-dessous les informations utiles pour son règlement.\n\nNous vous remercions par avance. »
  - CONSTAT : « Facture {facture} : échéance dépassée » / « Bonjour,\n\nSauf erreur de notre part, la facture {facture} n'a pas encore été réglée alors que son échéance est passée. Il s'agit peut-être d'un simple oubli : pourriez-vous vérifier de votre côté ?\n\nSi un problème empêche le règlement, n'hésitez pas à nous répondre directement. »
  - RELANCE : « Relance : facture {facture} » / « Bonjour,\n\nNous revenons vers vous au sujet de la facture {facture}, qui reste impayée malgré notre précédent message. Nous vous remercions de bien vouloir procéder à son règlement dans les meilleurs délais, ou de nous indiquer ce qui le retarde. »
  - RELANCE_FERME : « Facture {facture} : règlement attendu » / « Bonjour,\n\nMalgré nos relances, la facture {facture} n'est toujours pas réglée. Comme le prévoit la loi pour les retards de paiement entre professionnels, le montant dû comprend désormais les pénalités de retard, détaillées ci-dessous.\n\nNous vous demandons de régulariser cette situation rapidement. »
  - MISE_EN_DEMEURE : « Mise en demeure : facture {facture} » / « Bonjour,\n\nNos précédentes relances concernant la facture {facture} étant restées sans effet, nous vous mettons en demeure de régler les sommes détaillées ci-dessous dans un délai de huit jours à compter de la réception de ce message.\n\nÀ défaut, nous serons contraints d'engager une procédure de recouvrement. »

- [ ] **Étape 1 : écrire les tests qui échouent** (échéance le 2026-10-01, étapes par défaut toutes actives, ids égaux au kind) :
  - `aucune étape trop tôt` : le 2026-09-24, aucune étape (`null`) ;
  - `rappel la veille de J-5` : le 2026-09-25, RAPPEL avec `plannedFor` le 2026-09-26 ;
  - `constat après rappel` : rappel consommé le 2026-09-26 ; le 2026-10-01, CONSTAT avec `plannedFor` le 2026-10-02 ;
  - `rattrapage sans mise en demeure d'emblée` : rien consommé ; le 2026-11-10, RELANCE_FERME avec `plannedFor` le 2026-11-11 ;
  - `écart minimal` : RELANCE_FERME consommée le 2026-11-11 ; le 2026-11-12, `null` ; le 2026-11-15, MISE_EN_DEMEURE avec `plannedFor` le 2026-11-16 ;
  - `jamais de retour en arrière` : CONSTAT non consommé mais RELANCE consommée ; aucune sélection de CONSTAT ;
  - `étape désactivée ignorée` : RAPPEL désactivé ; le 2026-09-25, `null` ;
  - `DEFAULT_STEPS sans montant` : aucun `bodyTemplate` ni `subjectTemplate` ne contient « € ».
- [ ] **Étape 2 :** `npx vitest run tests/domain/scenario.test.ts`. Résultat attendu : ÉCHEC.
- [ ] **Étape 3 :** implémenter `scenario.ts` avec `addDays` et `daysBetween` de `@/domain/dates`.
- [ ] **Étape 4 :** les tests passent.
- [ ] **Étape 5 : commit** `feat: scénario de relance par défaut et choix de l'étape`.

### Tâche 3 : blocages et garde-fous

**Files :** Create `src/domain/reminder-rules.ts` et `src/domain/guards.ts`. Tests : `tests/domain/reminder-rules.test.ts` et `tests/domain/guards.test.ts`.

**Interfaces :**
- Produces :
  - `BlockReason = 'SOLDEE' | 'PAIEMENT_RECU' | 'LITIGE' | 'PAUSE' | 'PROCEDURE_COLLECTIVE' | 'SANS_EMAIL' | 'RELANCES_INACTIVES' | 'TAUX_MANQUANT'` ;
  - `BLOCK_LABELS: Record<BlockReason, string>` :
    - SOLDEE : « Facture soldée » ;
    - PAIEMENT_RECU : « Paiement reçu : relances arrêtées » ;
    - LITIGE : « Facture contestée : relances arrêtées » ;
    - PAUSE : « Relances en pause » ;
    - PROCEDURE_COLLECTIVE : « Client en procédure collective : déclarez votre créance au lieu de relancer » ;
    - SANS_EMAIL : « Adresse e-mail du client manquante » ;
    - RELANCES_INACTIVES : « Relances automatiques non activées » ;
    - TAUX_MANQUANT : « Taux de référence manquant : pénalités incalculables ».
  - `reminderBlock(i: BlockInput): BlockReason | null`, avec `BlockInput = { outstanding: Cents; totalPaid: Cents; resumedPaid: Cents; contested: boolean; paused: boolean; collectiveProcedure: boolean; clientEmail: string | null; scenarioActive: boolean }`. Le premier motif vrai l'emporte, dans cet ordre : SOLDEE (`outstanding === 0`), PAIEMENT_RECU (`totalPaid > resumedPaid`), LITIGE, PROCEDURE_COLLECTIVE, PAUSE, SANS_EMAIL, RELANCES_INACTIVES. TAUX_MANQUANT n'est produit que par le moteur (tâche 8).
  - `requiresApproval(kind: StepKind, amountTtc: Cents, thresholdCents: Cents): boolean`.
  - `FORBIDDEN_TERMS: string[]` (normalisés : minuscules, sans accents) : `huissier`, `saisie`, `saisir`, `penal`, `penale`, `penales`, `plainte`, `gendarmerie`, `police`, `prison`, `casier judiciaire`, `fichier`, `fichage`, `banque de france`, `interdit bancaire`, `frais`, `tribunal`, `proces`, `avocat`, `commissaire de justice`, `injonction`, `contentieux`, `derniere chance`, `dernier avertissement`, `immediatement`, `sous peine`, `liste noire`.
  - `normalize(text: string): string` (minuscules, décomposition NFD, sans diacritiques). Correspondance par mot entier : `\b<terme>\b` sur le texte normalisé.
  - `checkTemplate(text: string): string[]` : violations, en français (formulation interdite citée, placeholder inconnu, « € » présent).
  - `checkAiBody(body: string): string[]` : vide, plus de 1 500 caractères, chiffre, « € », `http` ou `@`, accolade (placeholder non résolu), formulation interdite.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - `reminderBlock` : un cas par motif, plus l'ordre (facture soldée et contestée donne SOLDEE) ; `totalPaid 100, resumedPaid 100` ne bloque pas.
  - `requiresApproval('MISE_EN_DEMEURE', 1000, 500000)` vaut `true` ; `('RELANCE', 500000, 500000)` vaut `false` ; `('RELANCE', 500001, 500000)` vaut `true`.
  - `checkAiBody('Nous allons saisir vos biens')` signale « saisir » ; `checkAiBody('Merci de régler 4 800 €')` signale un chiffre et « € » ; `checkAiBody('Le processus suit son cours.')` ne signale rien (« proces » est un mot entier) ; `checkAiBody('Un HUISSIER passera')` signale « huissier ».
  - `checkTemplate('Bonjour {client}, {inconnu}')` signale `{inconnu}` ; tous les `DEFAULT_STEPS` passent `checkTemplate` sans violation.
- [ ] **Étape 2 :** lancer les tests. Résultat attendu : ÉCHEC.
- [ ] **Étape 3 :** implémenter les deux fichiers.
- [ ] **Étape 4 :** les tests passent.
- [ ] **Étape 5 : commit** `feat: blocages des relances et garde-fous de rédaction`.

### Tâche 4 : composition du message

**Files :** Create `src/domain/compose.ts`. Test : `tests/domain/compose.test.ts`.

**Interfaces :**
- Consumes : `LateCharges` (lot 1), `StepKind`.
- Produces :
  - `renderTemplate(tpl: string, v: { client: string; entreprise: string; facture: string }): string` ;
  - `composeMessage(c: ComposeInput): { subject: string; text: string; html: string }`, avec `ComposeInput = { kind: StepKind; subject: string; body: string; asOf: ISODate; invoice: { number: string; issueDate: ISODate; dueDate: ISODate; outstanding: Cents }; charges: LateCharges | null; org: { name: string; siren: string; address: string; iban: string; bic: string | null; signature: string } }` ;
  - `textToHtml(text: string): string` (échappement HTML, `\n` → `<br>`).
- Texte produit (copie fixée), dans cet ordre :
  1. `body` ;
  2. bloc de faits :
     - « Facture : {n°} du {jj/mm/aaaa}, échéance le {jj/mm/aaaa} » ;
     - « Montant restant dû : {montant} » ;
     - si `kind` vaut RELANCE_FERME ou MISE_EN_DEMEURE et que `charges` existe avec des pénalités ou une indemnité : « Pénalités de retard au {asOf} (article L441-10 du code de commerce) : {x} » si elles sont positives, puis « Indemnité forfaitaire pour frais de recouvrement (article D441-5 du code de commerce) : {y} » si elle est positive, puis « Total dû : {totalDue} » ;
     - « Règlement par virement : IBAN {iban groupé par 4}{, BIC …} — référence {n°} » ;
  3. pour MISE_EN_DEMEURE : « Le présent message vaut mise en demeure de payer au sens de l'article 1344 du code civil. » ;
  4. pour toutes les autres étapes : « Si vous avez réglé cette facture entre-temps, merci de ne pas tenir compte de ce message. » ;
  5. « Cordialement,\n{signature ou nom}\n{nom} — SIREN {siren}\n{adresse si non vide} » ;
  6. « Ce message a été rédigé avec l'aide d'une intelligence artificielle, à partir de modèles validés par {nom}. ».

  Les montants utilisent le format du lot 1 (`src/lib/format.ts`). La fonction de format doit être pure, sinon il faut extraire un `formatCents` pur dans `src/domain/`.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - CONSTAT : le texte contient « Montant restant dû : 4 800,00 € », la phrase « réglé cette facture entre-temps » et la mention IA ; il ne contient pas « Pénalités ».
  - RELANCE_FERME avec `charges` (pénalités 12 345, indemnité 4 000, `totalDue` 496 345) : il contient « L441-10 », « 40,00 € » et « Total dû : 4 963,45 € ».
  - RELANCE_FERME avec indemnité 0 et pénalités 0 : ni « D441-5 », ni « Total dû ».
  - MISE_EN_DEMEURE : il contient « article 1344 du code civil » et pas « entre-temps ».
  - `textToHtml('<b>&')` donne `'&lt;b&gt;&amp;'`.
  - `renderTemplate('Facture {facture} pour {client}', …)` remplace les deux placeholders.
- [ ] **Étape 2 :** lancer les tests. Résultat attendu : ÉCHEC.
- [ ] **Étape 3 :** implémenter.
- [ ] **Étape 4 :** les tests passent.
- [ ] **Étape 5 : commit** `feat: composition des relances avec mentions injectées par le code`.

### Tâche 5 : rédaction par l'IA avec repli

**Files :** Create `src/server/ai/writer.ts`. Test : `tests/server/writer.test.ts`. Dépendance : `npm install @anthropic-ai/sdk`.

**Interfaces :**
- Produces :
  - `WriteInput = { kind: StepKind; tone: 'CORDIAL' | 'NEUTRE' | 'FERME'; templateBody: string; clientName: string; organisationName: string; daysLate: number; previousMessages: number }` (`templateBody` est déjà rendu) ;
  - `DraftFn = (input: WriteInput) => Promise<string | null>` (`null` en cas de refus ou de sortie absente) ;
  - `writeBody(input: WriteInput, draft: DraftFn | null): Promise<{ body: string; aiUsed: boolean; fallbackReason: string | null }>` ;
  - `claudeDraft(client: Anthropic): DraftFn` ;
  - `defaultDraft(): DraftFn | null` (`null` si `ANTHROPIC_API_KEY` est vide).
- Règle : `draft` nul → modèle, motif « IA non configurée ». Exception levée ou `null` → modèle, motif « IA indisponible ». `checkAiBody` non vide → modèle, motif « Garde-fou : » suivi des violations. Sinon `aiUsed: true`.
- `claudeDraft` :
  - appel `client.beta.messages.parse` avec `model: 'claude-opus-5-5'`, `max_tokens: 2000`, `betas: ['server-side-fallback-2026-07-01']`, `fallbacks: 'default'`, `output_config: { effort: 'low', format: <helper Zod> }`, schéma `z.object({ body: z.string() })` ;
  - le helper Zod est `zodOutputFormat` de `@anthropic-ai/sdk/helpers/zod` sur l'API non bêta. Sur `beta.messages.parse`, prendre le helper bêta équivalent fourni par le SDK installé : vérifier son nom en compilant, ne pas le deviner ;
  - renvoie `null` si `stop_reason === 'refusal'` ou si `parsed_output` est nul ;
  - prompt système (copie fixée) : « Tu rédiges, en français, le texte d'accompagnement d'une relance de facture envoyée par une entreprise à un client professionnel. Reformule le modèle fourni pour l'adapter au ton demandé et au contexte, sans en changer le sens. Interdits : chiffres, montants, dates, numéros, liens, adresses e-mail, toute menace, toute mention de justice, d'huissier, de saisie, de frais ou de sanction. Pas de signature ni de formule finale, le logiciel les ajoute. 120 mots au plus. » ;
  - message utilisateur : JSON de `WriteInput`, sans autre donnée.

- [ ] **Étape 1 : écrire les tests qui échouent**, avec de faux `DraftFn` :
  - `sans IA, le modèle` : `draft` nul, `body` égal au modèle, `aiUsed` faux ;
  - `texte IA accepté` : le faux renvoie « Bonjour, petit rappel amical. » et `aiUsed` vaut vrai ;
  - `montant inventé rejeté` : le faux renvoie « Réglez 500 € » ; on obtient le modèle, avec un motif qui commence par « Garde-fou » ;
  - `erreur réseau` : le faux lève une exception ; on obtient le modèle, motif « IA indisponible » ;
  - `refus` : le faux renvoie `null` ; on obtient le modèle.
- [ ] **Étape 2 :** lancer les tests. Résultat attendu : ÉCHEC.
- [ ] **Étape 3 :** implémenter, puis lancer `npx tsc --noEmit` pour valider les noms du SDK.
- [ ] **Étape 4 :** les tests passent et `tsc` ne signale rien.
- [ ] **Étape 5 : commit** `feat: rédaction des relances par l'IA avec repli sur le modèle validé`.

### Tâche 6 : transport d'e-mail

**Files :** Create `src/server/mail/transport.ts`. Modify `src/server/mailer.ts`. Tests : `tests/server/transport.test.ts`, et `tests/server/mailer.test.ts` doit toujours passer.

**Interfaces :**
- Produces :
  - `OutgoingMail = { to: string; fromName: string; replyTo?: string; subject: string; text: string; html: string }` ;
  - `MailTransport = { send(m: OutgoingMail): Promise<{ id: string }> }` ;
  - `fileTransport(dir: string): MailTransport` : écrit `<dir>/<horodatage>-<uuid>.json` avec au moins `to`, `subject`, `text`, `html`, `fromName` et `replyTo`, puis renvoie l'uuid. Les helpers e2e lisent `to`, `subject` et `text` ;
  - `brevoTransport(apiKey: string, fromEmail: string, fetchImpl = fetch): MailTransport` : `POST https://api.brevo.com/v3/smtp/email` avec les en-têtes `api-key` et `content-type: application/json`, et le corps `{ sender: { name, email }, to: [{ email }], replyTo?: { email }, subject, textContent, htmlContent }`. Renvoie `messageId`. Lève une erreur si le statut n'est pas 2xx ;
  - `getTransport(): MailTransport` : `MAIL_TRANSPORT=brevo` exige `BREVO_API_KEY` ; sinon transport fichier dans `UPLOAD_DIR/mails`, avec la règle de production actuelle.
- `sendMail(mail: Mail)` garde sa signature et envoie via `getTransport()` avec `fromName: 'Créancia'`.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - Transport Brevo avec un faux `fetch` : URL, en-tête `api-key`, `sender.name` égal au `fromName`, `replyTo.email`, et `id` renvoyé égal à `'<abc@brevo>'`.
  - Un statut 401 lève une erreur.
  - Le transport fichier écrit un JSON relisible avec `to` et `subject`.
  - `getTransport()` avec `MAIL_TRANSPORT=brevo` et sans clé lève une erreur.
- [ ] **Étape 2 :** lancer les tests. Résultat attendu : ÉCHEC.
- [ ] **Étape 3 :** implémenter et rebrancher `sendMail`.
- [ ] **Étape 4 :** `npx vitest run` est entièrement au vert, `mailer.test.ts` compris.
- [ ] **Étape 5 : commit** `feat: transport d'e-mail Brevo et transport fichier`.

### Tâche 7 : liens signés

**Files :** Create `src/server/tokens.ts`. Test : `tests/server/tokens.test.ts`.

**Interfaces :**
- Produces :
  - `signToken(messageId: string, now = new Date()): string`, au format `base64url(JSON {m, exp}).base64url(hmac)`, avec `exp = now + 7 jours` ;
  - `verifyToken(token: string, now = new Date()): { messageId: string } | { error: 'INVALIDE' | 'EXPIRE' }` (comparaison avec `timingSafeEqual`) ;
  - `messageLink(messageId: string): string` = `${AUTH_URL}/v/${signToken(messageId)}`.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - Aller-retour : `verifyToken` renvoie le `messageId`.
  - Signature modifiée d'un caractère : `INVALIDE`.
  - Charge utile modifiée (autre `m`) : `INVALIDE`.
  - Au bout de 8 jours : `EXPIRE`.
  - `'n-importe-quoi'` : `INVALIDE`.
- [ ] **Étape 2 :** lancer les tests. Résultat attendu : ÉCHEC.
- [ ] **Étape 3 :** implémenter avec `node:crypto`. Si `AUTH_SECRET` est absent, lever une erreur.
- [ ] **Étape 4 :** les tests passent.
- [ ] **Étape 5 : commit** `feat: liens signés pour les validations en un geste`.

### Tâche 8 : moteur de relances

**Files :** Create `src/server/repos/scenarios.ts`, `src/server/reminders/engine.ts`, `src/server/reminders/notify.ts`, `src/server/reminders/status.ts`. Tests : `tests/server/scenarios.test.ts` et `tests/server/engine.test.ts`.

**Interfaces :**
- Consumes : tâches 2 à 7, `computeLateCharges`, `getRates`, `recordAudit`, `addPayment`.
- Produces :
  - `ensureScenario(orgId): Promise<ScenarioWithSteps>` : crée le scénario et les étapes par défaut s'ils manquent ;
  - `saveSteps(orgId, steps: Array<{ kind; offsetDays; enabled; subjectTemplate; bodyTemplate }>): Promise<{ errors: Record<StepKind, string[]> }>` : refuse via `checkTemplate` ; les offsets doivent être strictement croissants dans l'ordre RAPPEL → MISE_EN_DEMEURE ;
  - `setActivation(orgId, active: boolean): Promise<{ error?: string }>` : l'activation exige un IBAN, sinon « Ajoutez votre IBAN dans les réglages avant d'activer les relances. » ;
  - `runReminderTick(opts: { today: ISODate; now?: Date; transport?: MailTransport; draft?: DraftFn | null }): Promise<TickReport>`, avec `TickReport = { planned: number; awaitingApproval: number; sent: number; cancelled: number; failed: number; postponed: number }` ;
  - `getReminderStatus(orgId, invoiceId, today): Promise<{ block: BlockReason | null; next: { kind; plannedFor } | null; messages: MessageRow[] }>`.
- Déroulé de `runReminderTick` (ordre fixé ; chaque transition se fait par `updateMany({ where: { id, status: <ancien> } })` et n'agit que si `count === 1`) :
  1. **Envoi** : messages `PLANIFIE` avec `noticeDate < today` et `plannedFor ≤ today`, ou `APPROUVE` avec `plannedFor ≤ today`. On les réserve en `ENVOI_EN_COURS`, puis on relit la facture.
     - Si `reminderBlock` signale un blocage : `ANNULE`, avec le libellé comme `cancelReason`.
     - Sinon : on recompose le texte à la date du jour (le corps est gardé, les faits sont recalculés), on envoie au client avec `fromName` « {entreprise} (via Créancia) » et `replyTo` = `replyToEmail ?? e-mail du dirigeant`, puis `ENVOYE` avec `text`, `html`, `sentAt` et `providerId`. On écrit `UPLOAD_DIR/<orgId>/relance-<messageId>.txt` et on crée une `ProofPiece` de type RELANCE (MISE_EN_DEMEURE pour cette étape), `source: 'CREANCIA'`, plus un audit `relance.envoyee`.
     - Si le transport lève une erreur : `ECHEC` avec `error`.
  2. **Report** : `A_VALIDER` dont `approvalRequestedAt`, ramené au jour de Paris, est ≤ `today − 3` → `REPORTE`, plus un audit.
  3. **Planification** : pour chaque facture d'une organisation au scénario actif, on calcule `reminderBlock`. S'il n'y a pas de blocage, on appelle `selectStep` (`consumed` = tous les messages de la facture, quel que soit leur statut).
     - Pour une étape à pénalités, si `computeLateCharges` lève `MissingRateError` : rien n'est créé, et on écrit un audit `relance.taux_manquant` une fois par jour au plus.
     - Sinon, `writeBody`, puis création du `Message` : statut `A_VALIDER` (avec `approvalRequestedAt` et un e-mail de demande de validation) si `requiresApproval`, sinon `PLANIFIE` avec `noticeDate` nul.
  4. **Préavis** : par organisation, tous les `PLANIFIE` dont `noticeDate` est nul sont regroupés dans un seul e-mail au dirigeant : « Demain, Créancia relancera {n} client(s) ». Une ligne par message : client, facture, montant restant, étape et `messageLink`. Si l'envoi réussit, `noticeDate = today`.
- `notify.ts` (copie fixée) :
  - objet de la demande de validation : « À valider : {étape en minuscules} pour {client} ({facture}) » ;
  - corps : aperçu complet, lien, et « Sans réponse de votre part sous 3 jours, ce message ne sera pas envoyé. ».

- [ ] **Étape 1 : écrire les tests qui échouent.** `engine.test.ts`, avec la base de test, le faux transport qui collecte les e-mails, `draft: null`, les taux 2026 insérés, une entreprise avec IBAN et scénario activé, et un client commerçant avec e-mail. Facture de 4 800 € à échéance le 2026-10-01, sauf indication contraire.
  - `scénario inactif, rien ne part` : le tick du 2026-09-25 donne `planned 0`.
  - `préavis puis envoi` : le tick du 2026-09-25 donne 1 message `PLANIFIE` et 1 e-mail au dirigeant contenant « Demain » ; le tick du 2026-09-26 donne 1 e-mail au client dont l'objet contient « F-1001 », le message passe `ENVOYE`, et une `ProofPiece` RELANCE existe.
  - `pas d'envoi sans préavis la veille` : message `PLANIFIE` avec `noticeDate` égal au jour même ; aucun envoi ce jour-là.
  - `annule l'envoi si un paiement arrive après la planification` : planifié le 2026-09-25, `addPayment` de 100 € le 2026-09-26, tick du 2026-09-26 : statut `ANNULE`, motif « Paiement reçu : relances arrêtées », aucun e-mail au client.
  - `facture contestée, pas d'envoi`, et le même cas avec une pause.
  - `mise en demeure soumise à validation` : messages consommés jusqu'à RELANCE_FERME ; le tick du 2026-10-30 crée un `A_VALIDER`, plus un e-mail au dirigeant qui commence par « À valider » ; sans décision, le tick du 2026-11-02 donne `REPORTE` ; aucun e-mail au client.
  - `facture au-dessus du seuil soumise à validation` : facture de 12 300 €, CONSTAT donne `A_VALIDER`.
  - `message approuvé envoyé` : `APPROUVE` avec `plannedFor` ≤ aujourd'hui ; il est envoyé au tick sans préavis.
  - `deux ticks simultanés n'envoient qu'une fois` : `Promise.all` de deux ticks du même jour, puis exactement 1 e-mail au client.
  - `client sans e-mail, rien n'est planifié`.
  - `client non commerçant, pas d'indemnité` : client `NON`, étape RELANCE_FERME ; le texte envoyé ne contient pas « D441-5 ».
  - `échec du transport` : le transport lève une erreur ; on obtient `ECHEC` avec `error` renseigné, et le tick suivant ne renvoie rien pour cette étape.
  - `getReminderStatus` renvoie `block: 'SANS_EMAIL'` pour un client sans e-mail.

  `scenarios.test.ts` : `ensureScenario` crée 5 étapes une seule fois ; `saveSteps` refuse « huissier » ; `setActivation(true)` sans IBAN renvoie l'erreur prévue.
- [ ] **Étape 2 :** lancer les tests. Résultat attendu : ÉCHEC.
- [ ] **Étape 3 :** implémenter les quatre fichiers.
- [ ] **Étape 4 :** les tests passent et `npx vitest run` est entièrement au vert.
- [ ] **Étape 5 : commit** `feat: moteur de relances avec préavis, validation et arrêt automatique`.

### Tâche 9 : pages de validation en un geste

**Files :** Create `src/app/v/[token]/page.tsx`, `src/app/v/[token]/actions.ts`, `src/server/reminders/decisions.ts`. Test : `tests/server/decisions.test.ts`.

**Interfaces :**
- Produces :
  - `approveMessage(messageId, actor, today)` : passe `A_VALIDER` ou `REPORTE` à `APPROUVE`, avec `plannedFor = max(plannedFor, today)` et `decidedAt`/`decidedBy` ;
  - `refuseMessage(messageId, actor)` : passe le message à `ANNULE`, motif « Refusé par l'entreprise » ;
  - `markPaidFromMessage(messageId, actor, today)` : `addPayment` du solde restant, daté du jour, `MANUEL`, puis annulation de tous les messages non envoyés de la facture ;
  - `setPaused(orgId, invoiceId, paused: boolean)` : à la reprise, `remindersResumedPaid` = total payé.

  Chaque fonction écrit un audit et ne fait rien si le message n'est plus dans un état compatible : elle renvoie `{ ok: false, reason }`.
- La page `/v/[token]` (sans session) vérifie le jeton.
  - En cas d'erreur, elle affiche « Ce lien n'est plus valable. Connectez-vous à Créancia pour retrouver ce message. ».
  - Sinon, elle affiche l'aperçu (objet, texte composé du jour, client, montant) et l'état, puis des formulaires POST selon l'état : « Approuver l'envoi », « Ne pas envoyer », « Cette facture est déjà payée », « Mettre les relances en pause ».
  - Les actions serveur revérifient le jeton. Aucune écriture dans le rendu de la page.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - `approveMessage` sur `A_VALIDER` donne `APPROUVE` ; sur `ENVOYE`, `{ ok: false }`.
  - `markPaidFromMessage` crée un paiement égal au solde, et le tick suivant n'envoie rien.
  - `setPaused(false)` après un paiement partiel relance la planification : le tick suivant planifie.
  - `la page du lien ne modifie rien` : appeler le composant de page (fonction serveur) avec un jeton valide laisse le statut et les paiements inchangés.
- [ ] **Étape 2 :** lancer les tests. Résultat attendu : ÉCHEC.
- [ ] **Étape 3 :** implémenter.
- [ ] **Étape 4 :** les tests passent.
- [ ] **Étape 5 : commit** `feat: validation, refus et « déjà payée » en un geste depuis l'e-mail`.

### Tâche 10 : écrans relances, fiche facture et tableau de bord

**Files :** Create `src/app/relances/page.tsx`, `src/app/relances/StepsForm.tsx`, `src/app/relances/actions.ts`. Modify `src/app/factures/[id]/page.tsx`, `src/app/factures/[id]/actions.ts`, `src/app/factures/[id]/Forms.tsx`, `src/app/page.tsx`, `src/app/layout.tsx`, `src/app/globals.css`. Create `src/app/clients/[id]/email-action.ts`, ou ajouter l'action à `clients/[id]/actions.ts`.

**Interfaces :**
- Consumes : `ensureScenario`, `saveSteps`, `setActivation`, `getReminderStatus`, `approveMessage`, `refuseMessage`, `setPaused`, `composeMessage`.
- Produces : `setClientEmailAction(clientId, formData)`, validé par `z.email()` et rattaché à l'entreprise.
- Page `/relances` :
  - une carte par étape : interrupteur, « Envoyer {n} jours avant/après l'échéance », objet, texte et aperçu composé avec des données d'exemple ;
  - bouton « Enregistrer » qui affiche les violations sous l'étape ;
  - bloc d'activation : case « J'ai relu ces modèles » et bouton « Activer les relances automatiques » (lien vers `/reglages` si l'IBAN manque) ; une fois actif : « Relances actives depuis le {date} » et bouton « Désactiver » ;
  - mention fixe : « Les messages au-delà de {seuil} et toutes les mises en demeure vous sont soumis avant envoi. ».
- Fiche facture, section « Relances » (`data-testid="relances"`) :
  - motif de blocage en clair, ou « Prochaine relance : {étape} le {date} » ;
  - historique (date, étape, statut, objet, texte dans `<details>`) ;
  - boutons Pause/Reprendre, et Approuver/Refuser sur les messages en attente ;
  - formulaire d'e-mail du client si le motif est SANS_EMAIL.
- Tableau de bord :
  - bannière « Les relances automatiques ne sont pas activées » avec lien, si c'est le cas ;
  - bloc « À valider » (`data-testid="a-valider"`) listant `A_VALIDER` et `REPORTE` avec un lien vers la fiche ;
  - mention « {n} facture(s) en retard sans e-mail client » si n > 0.
- `MESSAGE_STATUS_LABELS` : PLANIFIE « Prévue », A_VALIDER « À valider », APPROUVE « Approuvée », REPORTE « Reportée (sans réponse) », ENVOI_EN_COURS « Envoi en cours », ENVOYE « Envoyée », ANNULE « Annulée », ECHEC « Échec d'envoi ». À placer dans `reminder-rules.ts`.

- [ ] **Étape 1 :** implémenter les écrans. Ils sont couverts par l'e2e de la tâche 12 ; la logique est déjà testée.
- [ ] **Étape 2 :** `npm run build` réussit et `npx vitest run` est entièrement au vert.
- [ ] **Étape 3 :** vérification visuelle rapide en 390 px de large (Playwright, capture pour soi) de `/relances` et de la fiche facture.
- [ ] **Étape 4 : commit** `feat: écrans des relances, historique sur la fiche facture, actions à valider`.

### Tâche 11 : planification

**Files :** Create `src/worker.ts`, `scripts/tick.ts`. Modify `package.json` (scripts `worker` = `tsx src/worker.ts` et `tick` = `tsx scripts/tick.ts`), `README.md`. Test : `tests/server/worker.test.ts`. Dépendance : `npm install pg-boss`.

**Interfaces :**
- Produces :
  - `registerJobs(boss: Pick<PgBoss, 'createQueue' | 'schedule' | 'work'>, run = runReminderTick): Promise<void>` : file `relances`, planification `'0 7-19 * * *'` avec `tz: 'Europe/Paris'`, worker qui appelle `run({ today: todayParis() })` et journalise le `TickReport`. Les signatures exactes viennent des types de la version de pg-boss installée ;
  - `scripts/tick.ts [YYYY-MM-DD]` : lance un tick pour la date donnée, ou pour `todayParis()`, puis affiche le rapport.

- [ ] **Étape 1 : écrire le test qui échoue.** Un faux `boss` enregistre ses appels : `schedule` est appelé avec `'relances'`, la cron prévue et `tz: 'Europe/Paris'` ; le handler passé à `work` appelle le `run` injecté.
- [ ] **Étape 2 :** lancer le test. Résultat attendu : ÉCHEC.
- [ ] **Étape 3 :** implémenter, puis documenter `npm run worker` dans le README (à lancer à côté de `npm start`).
- [ ] **Étape 4 :** le test passe et `npx tsc --noEmit` ne signale rien.
- [ ] **Étape 5 : commit** `feat: planification horaire des relances avec pg-boss`.

### Tâche 12 : parcours de bout en bout

**Files :** Create `tests/e2e/relances.spec.ts`, `tests/fixtures/factures-relances.csv`. Modify `tests/e2e/global-setup.ts` si besoin, et `tests/e2e/session.ts` (option `iban`).

**Interfaces :**
- Consumes : `scripts/tick.ts`, lancé avec `execFileSync('npx', ['tsx', 'scripts/tick.ts', date], { env })` sur la même base que le serveur ; helpers `lastMail` et `mailsTo(email)` (à ajouter à `helpers.ts`).

- [ ] **Étape 1 : écrire le test.** Entreprise connectée, avec IBAN.
  1. Import d'un CSV avec e-mail client : F-2001 de 1 200 € à échéance le 2026-11-20, et F-2002 de 900 € à échéance le 2026-11-20, chacune pour un client différent.
  2. Sur `/relances`, cocher « J'ai relu ces modèles », puis activer.
  3. Tick du 2026-11-15 : un e-mail au dirigeant contient « Demain » et deux liens `/v/`.
  4. Ouvrir le lien de F-2002, puis cliquer « Cette facture est déjà payée ».
  5. Tick du 2026-11-16 : un e-mail au client de F-2001, aucun au client de F-2002.
  6. La fiche F-2001 montre « Envoyée » dans `relances` ; la fiche F-2002 montre « Facture soldée ».
- [ ] **Étape 2 :** `npm run test:e2e`. Résultat attendu : 6 tests réussis (5 existants + 1).
- [ ] **Étape 3 :** corriger ce qui casse, puis relancer `npx vitest run` et `npm run build`.
- [ ] **Étape 4 : commit** `test: parcours de relance de bout en bout`.

---

## Hors lot 2 (décidé)

- **Synchronisation de moins de 24 h avant envoi (§5.4).** Rien n'est encore synchronisé (Stripe au lot 3, Pennylane au lot 4). En attendant, chaque envoi automatique est annoncé au dirigeant la veille, avec un lien « déjà payée ». La règle stricte s'ajoutera quand une synchronisation existera.
- Arrêt sur échéancier et lien vers l'espace débiteur : lot 3.
- Scénario propre à chaque client, récapitulatif hebdomadaire et preuve de réception par le webhook du prestataire d'e-mail : lot 4.
