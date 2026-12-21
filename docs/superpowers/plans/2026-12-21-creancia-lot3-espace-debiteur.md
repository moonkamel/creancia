# Créancia, lot 3 : espace débiteur, échéancier, litige et paiement Stripe — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** donner au client débiteur, depuis chaque relance, un espace sans compte pour payer (Stripe ou virement), proposer un échéancier ou signaler un litige, et arrêter les relances dès que l'un de ces événements arrive, y compris un paiement Stripe.

**Architecture :** la logique de décision reste pure dans `src/domain/` (calendrier et acceptation d'un échéancier, progression, blocages). Le serveur relie ces règles à la base (`src/server/debtor/`), à Stripe Connect par une interface `PaymentGateway` injectable (SDK `stripe` en production, faux en test) et au moteur de relances du lot 2, qui gagne trois étapes par passage : synchroniser Stripe, contrôler les échéanciers, puis envoyer — jamais si la synchronisation Stripe a plus de 24 h. L'espace débiteur `/d/<jeton>` est une page en lecture seule ; toute action passe par un POST.

**Tech Stack :** l'existant des lots 1 et 2 (Next.js 15, Prisma 7, PostgreSQL 16, pg-boss, Vitest, Playwright), plus le SDK `stripe` (v23, API `2026-12-16.endive`).

**Spec :** `docs/superpowers/specs/2026-12-21-creancia-mvp-design.md` (§3 objectif 4 et anti-objectifs, §5.1 paiement, §5.4 synchronisation et arrêt des relances, §5.5 espace débiteur, §5.6 preuve « reçue sans refus », §7 Stripe Connect et liens signés, §9 test de bout en bout). Les lots précédents : `docs/superpowers/plans/2026-12-21-creancia-lot1-socle.md`, `docs/superpowers/plans/2026-12-21-creancia-lot2-relances.md`.

## Global Constraints

- Interface et messages en français, sans jargon. Montants en centimes (`Cents`), dates `ISODate` du jour de Paris (`todayParis`), comme aux lots 1 et 2.
- **Jamais de relance sur une facture payée.** Les relances s'arrêtent dès un paiement (total ou partiel), un litige, un échéancier accepté **ou en attente de décision**, ou une pause (§5.4).
- **L'argent ne transite jamais par Créancia** : Stripe Connect en charges directes sur le compte de l'entreprise (`stripeContext: <compte>`), sans commission de plateforme.
- **Synchronisation de moins de 24 h avant envoi (§5.4)** : pour une entreprise qui a connecté Stripe, aucun message client ne part si la dernière synchronisation réussie date de plus de 24 h ; le message reste en attente (il n'est pas annulé) et le dirigeant est alerté une fois par jour. Sans Stripe connecté, la règle ne s'applique pas (le préavis de la veille du lot 2 reste le filet). Pennylane : lot 4.
- **Liens débiteur** : HMAC-SHA256 avec `AUTH_SECRET`, préfixe de signature distinct de celui des liens dirigeant (`espace-debiteur:` contre `lien-message:`), limités à une facture, valables 60 jours **[choix Claude]**. Chaque relance envoyée porte un lien neuf.
- **Un GET n'écrit jamais rien** (les filtres anti-spam ouvrent les liens). La preuve de consultation n'est créée qu'à la première action explicite du débiteur (POST) **[choix Claude, voir Review Focus 3]**.
- Le débiteur ne voit que sa facture : nom des deux entreprises, numéro, dates, montant restant dû (avec pénalités et indemnité seulement si elles sont légalement dues, mêmes règles qu'au lot 2), la pièce `FACTURE` si elle existe, l'IBAN de l'entreprise. Rien d'autre (ni autres factures, ni autres pièces, ni historique interne).
- Le débiteur est informé que les messages sont rédigés avec l'aide d'une IA (§5.5), sur la page elle-même.
- Échéancier : mensualités égales (la dernière absorbe l'arrondi), première échéance entre demain et J+30, de 2 à 6 mensualités proposables. Accepté automatiquement jusqu'à `planMaxInstallments` (défaut 3 ; 0 = échéanciers toujours soumis à l'entreprise), sinon soumis au dirigeant. Une mensualité impayée 5 jours après sa date rompt l'échéancier et les relances reprennent.
- Litige : motif parmi `NON_LIVRE`, `NON_CONFORME`, `DEJA_PAYE`, `MONTANT_ERRONE`, `AUTRE` ; commentaire obligatoire pour `AUTRE` (1 000 caractères au plus) ; 3 pièces au plus via `saveUpload`. La facture passe `contested = true` (ce qui rend L126 impossible, déjà codé au lot 1), les relances s'arrêtent, le dirigeant est prévenu par e-mail.
- Paiements Stripe : `Payment.source = 'STRIPE'`, `externalId` = identifiant de la session Checkout, **unique** : un même paiement n'est jamais compté deux fois, qu'il arrive par webhook, par la synchronisation ou les deux.
- Les clés Stripe ne sont jamais versionnées. Sans `STRIPE_SECRET_KEY`, le bouton de paiement en ligne est masqué et l'espace affiche le virement (RIB et référence).
- Tests : `npx vitest run` et `npm run test:e2e` passent à la fin de chaque tâche qui les touche. `resetDb()` et `tests/e2e/global-setup.ts` sont étendus aux nouvelles tables. Pas d'appel réseau à Stripe dans les tests (api.stripe.com n'est pas joignable ici) : faux `PaymentGateway`, webhooks signés localement avec `stripe.webhooks.generateTestHeaderString`.

## Review Focus

1. **Le même paiement Stripe reçu deux fois** (webhook rejoué, webhook puis synchronisation, deux ticks simultanés) : un seul `Payment` (tâche 8, `un paiement rejoué n'est compté qu'une fois` ; tâche 9, `webhook puis synchronisation : un seul paiement`).
2. **Jeton ou métadonnées d'une autre facture ou d'une autre entreprise** (identifiant de facture glissé dans un formulaire, session Checkout dont `metadata.invoiceId` appartient à une entreprise différente du compte Stripe émetteur) : refus, rien n'est écrit (tâche 10, `un jeton n'agit que sur sa facture` ; tâche 8, `métadonnées d'une autre entreprise ignorées`).
3. **Filtre anti-spam qui ouvre `/d/<jeton>`** : afficher la page ne crée ni preuve de réception, ni audit, ni changement d'état (tâche 10, `la page de l'espace ne modifie rien`).
4. **Action incohérente du débiteur** : échéancier proposé sur une facture soldée, contestée ou ayant déjà un échéancier en cours ou en attente ; litige signalé deux fois ; paiement demandé sur une facture soldée : refus clair, aucune écriture (tâche 4, tests `refuse…`).
5. **Synchronisation Stripe en échec depuis plus de 24 h** : aucun envoi client pour cette entreprise, messages laissés en attente, une seule alerte par jour ; une entreprise sans Stripe n'est pas concernée (tâche 9, `synchronisation trop ancienne : rien ne part`).

---

## Fichiers

| Fichier | Rôle |
|---|---|
| `prisma/schema.prisma` + migration `lot3_espace_debiteur` | Stripe et limite d'échéancier sur `Organisation`, `Payment.externalId`, `Dispute`, `PaymentPlan`, `Installment` |
| `src/domain/plan.ts` | `buildSchedule`, `evaluateProposal`, `planProgress` |
| `src/domain/reminder-rules.ts` (modif.) | Blocages `ECHEANCIER`, `ECHEANCIER_DEMANDE` |
| `src/domain/compose.ts` (modif.) | Lien vers l'espace débiteur dans chaque relance |
| `src/server/tokens.ts` (modif.) | Jetons à usage nommé ; `debtorLink(invoiceId)` |
| `src/server/debtor/view.ts` | `getDebtorView` (lecture seule) |
| `src/server/debtor/actions.ts` | `proposePlan`, `reportDispute`, `recordDebtorProof`, `startCheckout` |
| `src/server/debtor/company.ts` | `decidePlan`, `resolveDispute`, `checkPlans` |
| `src/server/debtor/notify.ts` | E-mails au dirigeant et au débiteur |
| `src/server/payments/gateway.ts` | `PaymentGateway`, `stripeGateway`, `getGateway` |
| `src/server/payments/record.ts` | `recordStripePayment` (idempotent), `syncStripe` |
| `src/app/api/stripe/webhook/route.ts` | Webhook Connect |
| `src/app/d/[token]/` | Espace débiteur (page, actions, formulaires, téléchargement de la facture) |
| `src/app/reglages/` (modif.), `src/app/factures/[id]/` (modif.), `src/app/page.tsx` (modif.) | Connexion Stripe, limite d'échéancier ; blocs litige et échéancier ; à traiter |

---

### Task 1: schéma, réglages d'échéancier

**Files :** Modify `prisma/schema.prisma`, `tests/helpers/db.ts`, `tests/e2e/global-setup.ts`, `.env.example`, `src/server/repos/settings.ts`, `src/app/reglages/SettingsForm.tsx`, `src/app/reglages/actions.ts`. Test : `tests/server/settings.test.ts`.

**Interfaces :**
- Produces (schéma) :
  - `Organisation` + `stripeAccountId String? @unique`, `stripeChargesEnabled Boolean @default(false)`, `stripeSyncedAt DateTime?`, `stripeSyncAlertedOn String?` (jour de la dernière alerte), `planMaxInstallments Int @default(3)` ;
  - `Payment` + `externalId String? @unique` ;
  - `enum DisputeReason { NON_LIVRE NON_CONFORME DEJA_PAYE MONTANT_ERRONE AUTRE }`, `enum DisputeStatus { OUVERT RESOLU }` ;
  - `Dispute { id, organisationId, invoiceId, reason DisputeReason, comment String @default(""), status DisputeStatus @default(OUVERT), createdAt, resolvedAt DateTime?, resolvedBy String?, pieces ProofPiece[] }` (relation optionnelle `ProofPiece.disputeId`) ;
  - `enum PlanStatus { EN_ATTENTE ACCEPTE REFUSE ROMPU TERMINE }` ;
  - `PaymentPlan { id, organisationId, invoiceId, status PlanStatus, total Int, paidAtStart Int, proposedAt DateTime @default(now()), decidedAt DateTime?, decidedBy String?, installments Installment[] }` ;
  - `Installment { id, planId, rank Int, dueDate String, amount Int, @@unique([planId, rank]) }`.
- `SettingsInput` + `planMaxInstallments: number` (entier de 0 à 6, sinon `SettingsError('planMaxInstallments', 'Choisissez entre 0 et 6 mensualités.')`).
- `.env.example` + `STRIPE_SECRET_KEY=""`, `STRIPE_WEBHOOK_SECRET=""` (commentés : facultatives, sans elles le paiement en ligne est masqué).

- [ ] **Étape 1 : écrire les tests qui échouent** : `updateSettings` enregistre `planMaxInstallments: 4` ; refuse `7` et `-1` avec `field: 'planMaxInstallments'`.
- [ ] **Étape 2 :** lancer les tests. Attendu : ÉCHEC.
- [ ] **Étape 3 :** schéma, `npx prisma migrate dev --name lot3_espace_debiteur`, `npx prisma generate`, `npm run db:test:prepare` ; TRUNCATE étendu (`"Installment","PaymentPlan","Dispute"` en tête) dans `resetDb` et `global-setup` ; champ « Mensualités acceptées sans votre accord (0 à 6) » dans le formulaire des réglages.
- [ ] **Étape 4 :** tests verts, `npx tsc --noEmit` propre.
- [ ] **Étape 5 : commit** `feat: schéma du lot 3 et limite d'échéancier`.

### Task 2: règles d'échéancier (domaine pur)

**Files :** Create `src/domain/plan.ts`. Test : `tests/domain/plan.test.ts`.

**Interfaces :**
- Produces :
  - `buildSchedule(total: Cents, count: number, firstDate: ISODate): Array<{ rank: number; dueDate: ISODate; amount: Cents }>` : `rank` de 1 à `count`, une échéance par mois à partir de `firstDate` (même quantième, ramené au dernier jour du mois si besoin : 31/01 → 28/02 ou 29/02), montants égaux arrondis au centime inférieur, la dernière mensualité absorbe le reste ;
  - `evaluateProposal(p: { count: number; firstDate: ISODate; today: ISODate; maxAuto: number }): { ok: true; decision: 'AUTO' | 'A_VALIDER' } | { ok: false; error: string }` : `count` entier de 2 à 6, sinon « Choisissez entre 2 et 6 mensualités. » ; `firstDate` entre demain et `today + 30`, sinon « La première échéance doit tomber dans les 30 prochains jours. » ; `AUTO` si `count <= maxAuto`, sinon `A_VALIDER` ;
  - `PLAN_GRACE_DAYS = 5` ;
  - `planProgress(p: { installments: { dueDate: ISODate; amount: Cents }[]; paidSinceStart: Cents; today: ISODate }): 'EN_COURS' | 'ROMPU' | 'TERMINE'` : `TERMINE` si `paidSinceStart >= total` ; `ROMPU` si la somme des mensualités dont `dueDate + PLAN_GRACE_DAYS < today` dépasse `paidSinceStart` ; sinon `EN_COURS`.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - `buildSchedule(100000, 3, '2027-01-31')` → `[{1,'2027-01-31',33333},{2,'2027-02-28',33333},{3,'2027-03-31',33334}]`.
  - `evaluateProposal` : `count: 3, maxAuto: 3` → `AUTO` ; `count: 4, maxAuto: 3` → `A_VALIDER` ; `maxAuto: 0` → toujours `A_VALIDER` ; `count: 7` et `firstDate` = `today` ou `today + 31` → erreurs ci-dessus.
  - `planProgress` : mensualité du 01/02 impayée, `today` = 06/02 → `EN_COURS` ; 07/02 → `ROMPU` ; payée en avance (tout réglé) → `TERMINE` ; paiement partiel couvrant la première mensualité seulement, `today` après la deuxième + 5 jours → `ROMPU`.
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter avec `addMonths(firstDate, rank - 1)` de `src/domain/dates.ts` (date-fns ramène au dernier jour du mois), jamais par additions successives.
- [ ] **Étape 4 :** tests verts.
- [ ] **Étape 5 : commit** `feat: calendrier et acceptation des échéanciers`.

### Task 3: jetons de l'espace débiteur et nouveaux blocages

**Files :** Modify `src/server/tokens.ts`, `src/domain/reminder-rules.ts`, `src/server/reminders/state.ts`. Test : `tests/server/tokens.test.ts`, `tests/domain/reminder-rules.test.ts`, `tests/server/engine.test.ts`.

**Interfaces :**
- Produces :
  - `signDebtorToken(invoiceId, now?)`, `verifyDebtorToken(token, now?): { invoiceId } | { error: 'INVALIDE' | 'EXPIRE' }` (60 jours, signature `espace-debiteur:`), `debtorLink(invoiceId) = ${AUTH_URL}/d/${jeton}`. Les fonctions du lot 2 gardent leur nom et leur comportement ; le code commun est factorisé (`signFor(purpose, id, validityMs, now)`).
  - `BlockReason` + `'ECHEANCIER'` (« Échéancier accepté : relances arrêtées ») et `'ECHEANCIER_DEMANDE'` (« Échéancier proposé par le client : à examiner »). `BlockInput` + `plan: 'ACCEPTE' | 'EN_ATTENTE' | null`. Ordre : `SOLDEE`, `PAIEMENT_RECU`, `LITIGE`, `ECHEANCIER_DEMANDE`, `ECHEANCIER`, puis la suite du lot 2.
  - `loadInvoiceState` / `blockFor` lisent le dernier `PaymentPlan` de la facture (statut `ACCEPTE` ou `EN_ATTENTE`, sinon `null`).
  - Ruling attendu : `PAIEMENT_RECU` passe avant `ECHEANCIER` ; à la rupture d'un échéancier (tâche 5), `remindersResumedPaid` reçoit le total payé pour que les relances reprennent.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - Un jeton débiteur vérifié par `verifyToken` (lien dirigeant) est `INVALIDE`, et inversement ; expiré à J+61 ; falsifié → `INVALIDE`.
  - `reminderBlock` avec `plan: 'EN_ATTENTE'` → `ECHEANCIER_DEMANDE` ; `'ACCEPTE'` → `ECHEANCIER`.
  - Moteur : facture avec échéancier `ACCEPTE` → le tick ne planifie rien ; message `PLANIFIE` existant → `ANNULE` avec « Échéancier accepté : relances arrêtées ».
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter.
- [ ] **Étape 4 :** tests verts (suite complète : les tests de `tokens` du lot 2 ne changent pas).
- [ ] **Étape 5 : commit** `feat: liens de l'espace débiteur et arrêt des relances sur échéancier`.

### Task 4: actions du débiteur (serveur)

**Files :** Create `src/server/debtor/view.ts`, `src/server/debtor/actions.ts`, `src/server/debtor/notify.ts`. Test : `tests/server/debtor.test.ts`.

**Interfaces :**
- Consumes : `verifyDebtorToken`, `buildSchedule`, `evaluateProposal`, `loadInvoiceState`, `outstandingOf`, `chargesFor`, `saveUpload`, `recordAudit`, `getTransport`.
- Produces :
  - `getDebtorView(invoiceId, today): DebtorView | null` — **lecture seule** : `{ orgName, clientName, invoiceNumber, issueDate, dueDate, outstanding, charges: LateCharges | null (= `chargesFor(s, 'RELANCE_FERME', today, rates)` seulement si une relance ferme ou une mise en demeure a déjà été envoyée, pour ne jamais afficher plus que ce qui a été réclamé ; `null` sinon ou si un taux manque), totalDue, iban, bic, reference (= numéro de facture), hasInvoicePdf, state: 'A_PAYER' | 'SOLDEE' | 'CONTESTEE' | 'ECHEANCIER' | 'ECHEANCIER_DEMANDE', plan?: { status, installments: { rank, dueDate, amount, paid: boolean }[] }, dispute?: { reason, createdAt }, onlinePayment: boolean (gateway présent et `stripeChargesEnabled`) }` ;
  - type `DebtorResult = { ok: true; message: string } | { ok: false; error: string }` ;
  - `proposePlan(invoiceId, { count, firstDate }, today): DebtorResult` : refuse si la facture est soldée (« Cette facture est déjà réglée. »), contestée (« Vous avez signalé un problème sur cette facture : l'entreprise reviendra vers vous. »), ou si un échéancier `EN_ATTENTE`/`ACCEPTE` existe (« Un échéancier est déjà en place pour cette facture. ») ; sinon crée le plan sur le **solde restant** (`total = outstanding`, `paidAtStart = totalPaid`) et ses mensualités, statut `ACCEPTE` (`decidedBy: 'automatique'`) ou `EN_ATTENTE` ; annule les messages non envoyés de la facture (motif = libellé du blocage) ; audit `debiteur.echeancier_propose` ; e-mail au dirigeant (accepté, ou à examiner, avec lien vers `/factures/<id>`) ; e-mail récapitulatif au débiteur si son adresse est connue (calendrier, IBAN, référence) ;
  - `reportDispute(invoiceId, { reason, comment, files: File[] }, today): DebtorResult` : refuse si soldée ou si un litige `OUVERT` existe (« Vous avez déjà signalé un problème… ») ; valide motif et commentaire ; enregistre les pièces (type `AUTRE`, `source: 'DEBITEUR'`, `disputeId`) ; `contested = true` ; annule les messages non envoyés ; audit `debiteur.litige` ; e-mail au dirigeant (motif, commentaire, lien vers la fiche) ;
  - `recordDebtorProof(invoiceId, action: 'PDF' | 'PAIEMENT' | 'ECHEANCIER' | 'LITIGE', now)` : à la **première** action explicite seulement, crée une `ProofPiece` `PREUVE_RECEPTION` (`source: 'DEBITEUR'`, fichier texte « Espace débiteur consulté le <date heure Paris> — action : <action> ») et un audit `debiteur.consultation` ; appelée par chaque action POST du débiteur ;
  - `startCheckout(invoiceId, gateway, baseUrl): DebtorResult & { url?: string }` : refuse si soldée ou contestée ou si le paiement en ligne n'est pas disponible ; montant = prochaine mensualité impayée si un échéancier est `ACCEPTE`, sinon `totalDue` de `getDebtorView` ; appelle `gateway.createCheckout`.
- Toutes les fonctions reçoivent l'`invoiceId` **issu du jeton vérifié**, jamais d'un champ de formulaire.

- [ ] **Étape 1 : écrire les tests qui échouent** (faux transport et faux gateway comme au lot 2).
  - `proposePlan` à 3 mensualités, limite 3 → `ACCEPTE`, 3 `Installment`, message `PLANIFIE` annulé, e-mails au dirigeant et au débiteur ; à 4 → `EN_ATTENTE`.
  - `refuse…` : sur facture soldée, contestée, avec plan existant ; second `reportDispute` ; `startCheckout` sur facture soldée — chaque fois `{ ok: false }` et aucune ligne créée.
  - `reportDispute('DEJA_PAYE', 'Réglé le 3/11 par virement')` → `contested`, `Dispute` ouvert, e-mail au dirigeant contenant le motif ; `AUTRE` sans commentaire → erreur.
  - `recordDebtorProof` appelé deux fois → une seule pièce `PREUVE_RECEPTION`.
  - `getDebtorView` ne change rien en base (compte des lignes `ProofPiece`, `AuditEvent`, `Payment` identique avant/après).
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter.
- [ ] **Étape 4 :** tests verts.
- [ ] **Étape 5 : commit** `feat: échéancier, litige et preuve de consultation côté débiteur`.

### Task 5: décisions de l'entreprise et suivi des échéanciers

**Files :** Create `src/server/debtor/company.ts`. Modify `src/server/reminders/engine.ts` (appel de `checkPlans`), `TickReport` (+ `plansBroken`). Test : `tests/server/company-debtor.test.ts`.

**Interfaces :**
- Produces :
  - `decidePlan(orgId, planId, decision: 'accept' | 'refuse', actor)` : depuis `EN_ATTENTE` seulement (`updateMany` conditionnel) ; e-mail au débiteur (« accepté », avec calendrier ; ou « non retenu : l'entreprise vous recontactera ») ; refus → les relances reprennent au tick suivant ;
  - `resolveDispute(orgId, disputeId, actor)` : `RESOLU`, `contested = false`, audit ; les relances reprennent au tick suivant ;
  - `checkPlans(today, transport)` : pour chaque plan `ACCEPTE`, `planProgress` avec `paidSinceStart = totalPaid - paidAtStart` ; `TERMINE` → statut `TERMINE` ; `ROMPU` → statut `ROMPU`, `remindersResumedPaid = totalPaid`, e-mail au dirigeant (« Échéancier non respecté : les relances reprennent ») ; idempotent (transition conditionnelle).
- `runReminderTick` appelle `checkPlans` avant la planification.

- [ ] **Étape 1 : écrire les tests qui échouent.** Les deux décisions depuis `EN_ATTENTE`, refus d'une seconde décision, refus pour une autre entreprise ; `resolveDispute` puis tick → planification ; échéancier dont la 1re mensualité est impayée à J+6 → `ROMPU`, tick suivant → relance planifiée ; échéancier soldé → `TERMINE`.
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter.
- [ ] **Étape 4 :** tests verts.
- [ ] **Étape 5 : commit** `feat: décisions de l'entreprise et rupture d'échéancier`.

### Task 6: lien vers l'espace dans chaque relance

**Files :** Modify `src/domain/compose.ts`, `src/server/reminders/engine.ts`, `src/app/relances/page.tsx`. Test : `tests/domain/compose.test.ts`, `tests/server/engine.test.ts`.

**Interfaces :**
- `ComposeInput` + `debtorLink: string | null`. Si présent, ligne ajoutée au bloc de faits, après le virement : `Pour payer en ligne, proposer un échéancier ou nous signaler un problème : <lien>`. Le lien est écrit par le code : l'IA ne le voit pas, et `checkAiBody` continue de refuser tout lien dans le corps.
- Le moteur passe `debtorLink(invoiceId)` à la composition au moment de l'envoi (jeton neuf, valable 60 jours) et à la planification (aperçu).
- L'aperçu de `/relances` affiche un lien d'exemple `https://…/d/…`.

- [ ] **Étape 1 :** tests qui échouent — `composeMessage` avec lien → texte et HTML le contiennent ; moteur : l'e-mail client contient `/d/` et ce jeton vérifie sur la bonne facture.
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter.
- [ ] **Étape 4 :** tests verts.
- [ ] **Étape 5 : commit** `feat: lien vers l'espace débiteur dans les relances`.

### Task 7: passerelle Stripe Connect et connexion de l'entreprise

**Files :** Create `src/server/payments/gateway.ts`. Modify `src/app/reglages/page.tsx`, `src/app/reglages/actions.ts`. Test : `tests/server/gateway.test.ts`. Dépendance : `npm install stripe`.

**Interfaces :**
- Produces :
  - ```ts
    interface PaidSession { sessionId: string; amount: Cents; paidAt: Date; invoiceId: string | null; installmentId: string | null }
    interface PaymentGateway {
      createAccount(o: { email: string; name: string }): Promise<string>;
      onboardingLink(accountId: string, returnUrl: string, refreshUrl: string): Promise<string>;
      chargesEnabled(accountId: string): Promise<boolean>;
      createCheckout(accountId: string, c: { amount: Cents; description: string; invoiceId: string; installmentId: string | null; successUrl: string; cancelUrl: string; customerEmail: string | null }): Promise<{ url: string; sessionId: string }>;
      listPaidSessions(accountId: string, since: Date): Promise<PaidSession[]>;
    }
    ```
  - `stripeGateway(stripe: Stripe): PaymentGateway`, avec, pour le SDK v23 :
    - `accounts.create({ country: 'FR', email, business_profile: { name }, controller: { stripe_dashboard: { type: 'full' }, fees: { payer: 'account' }, losses: { payments: 'stripe' }, requirement_collection: 'stripe' } })` ;
    - `accountLinks.create({ account, type: 'account_onboarding', return_url, refresh_url })` ;
    - `checkout.sessions.create({ mode: 'payment', allowed_payment_method_types: ['card', 'sepa_debit'], line_items: [{ quantity: 1, price_data: { currency: 'eur', unit_amount: amount, product_data: { name: description } } }], client_reference_id: invoiceId, metadata: { invoiceId, installmentId: installmentId ?? '' }, payment_intent_data: { metadata: { invoiceId } }, customer_email, success_url, cancel_url }, { stripeContext: accountId })` ;
    - `checkout.sessions.list({ created: { gte }, status: 'complete', limit: 100 }, { stripeContext: accountId })` en parcourant toutes les pages, en ne gardant que `payment_status === 'paid'` ;
  - `getGateway(): PaymentGateway | null` : `null` sans `STRIPE_SECRET_KEY` ;
  - Actions des réglages : `connectStripeAction` (crée le compte s'il n'existe pas, l'enregistre, redirige vers le lien d'intégration ; retour sur `/reglages?stripe=retour`, qui relit `chargesEnabled`) ; bloc « Paiement en ligne » : non configuré (sans clé : « Le paiement en ligne n'est pas disponible sur ce serveur. »), à connecter, en cours de vérification, actif.
- Ruling attendu à confirmer pendant l'implémentation : noms exacts des champs vérifiés contre les types du SDK installé (`node_modules/stripe/esm/resources/…`), pas de mémoire.

- [ ] **Étape 1 : écrire les tests qui échouent** avec un faux client Stripe (objet qui enregistre les appels) : `createCheckout` envoie le montant, la devise `eur`, les deux moyens de paiement, `metadata.invoiceId` et l'option `stripeContext` ; `listPaidSessions` parcourt deux pages et écarte une session `unpaid` ; `getGateway()` sans clé → `null`.
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter ; `npx tsc --noEmit` contre les vrais types.
- [ ] **Étape 4 :** tests verts.
- [ ] **Étape 5 : commit** `feat: passerelle Stripe Connect et connexion de l'entreprise`.

### Task 8: paiements Stripe et webhook

**Files :** Create `src/server/payments/record.ts`, `src/app/api/stripe/webhook/route.ts`. Test : `tests/server/stripe-payments.test.ts`.

**Interfaces :**
- Produces :
  - `recordStripePayment(accountId: string, s: PaidSession): Promise<'CREE' | 'DEJA_VU' | 'IGNORE'>` : retrouve l'entreprise par `stripeAccountId` ; ignore (audit `stripe.paiement_ignore`) si `invoiceId` manque ou si la facture n'appartient pas à cette entreprise ; crée `Payment { source: 'STRIPE', externalId: sessionId, date: todayParis(paidAt), amount }` en traitant la violation d'unicité comme `DEJA_VU` ; annule les messages non envoyés ; audit `stripe.paiement` ; e-mail au dirigeant « Paiement reçu : <montant> pour <facture> » ;
  - `POST /api/stripe/webhook` : corps brut (`await req.text()`), en-tête `stripe-signature`, `stripe.webhooks.constructEvent(corps, signature, STRIPE_WEBHOOK_SECRET)` (une instance `new Stripe(STRIPE_SECRET_KEY ?? 'sk_test_verification_seulement')` suffit pour vérifier) ; signature invalide → 400 ; `checkout.session.completed` avec `payment_status === 'paid'` et `checkout.session.async_payment_succeeded` → `recordStripePayment(event.account, …)` ; `account.updated` → `stripeChargesEnabled = charges_enabled` ; autre événement → 200 sans effet ; sans `STRIPE_WEBHOOK_SECRET` → 503.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - `un paiement rejoué n'est compté qu'une fois` : deux appels, une ligne ; le tick suivant n'envoie rien (`PAIEMENT_RECU` ou `SOLDEE`).
  - `métadonnées d'une autre entreprise ignorées` : `IGNORE`, aucune ligne.
  - Route : événement signé avec `generateTestHeaderString` → 200 et paiement créé ; signature fausse → 400 ; `account.updated` → `stripeChargesEnabled` à jour ; prélèvement SEPA (`completed` avec `payment_status: 'unpaid'`) → rien, puis `async_payment_succeeded` → paiement.
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter.
- [ ] **Étape 4 :** tests verts.
- [ ] **Étape 5 : commit** `feat: paiements Stripe enregistrés par webhook`.

### Task 9: synchronisation Stripe et règle des 24 heures

**Files :** Modify `src/server/payments/record.ts` (+ `syncStripe`), `src/server/reminders/engine.ts`, `src/server/reminders/notify.ts`. Test : `tests/server/engine.test.ts`, `tests/server/stripe-payments.test.ts`.

**Interfaces :**
- Produces :
  - `syncStripe(gateway, now): Promise<{ synced: number; failed: number }>` : pour chaque entreprise avec `stripeAccountId`, `listPaidSessions(compte, now - 7 jours)` puis `recordStripePayment` pour chacune ; en cas de succès `stripeSyncedAt = now` ; en cas d'erreur, audit `stripe.synchro_echec` ;
  - `TickOptions` + `gateway?: PaymentGateway | null` (défaut `getGateway()`) ; `TickReport` + `deferred` ;
  - `runReminderTick` : `syncStripe` en premier (si gateway) ; dans `sendDue`, un message dont l'entreprise a un `stripeAccountId` et un `stripeSyncedAt` absent ou antérieur à `now - 24 h` n'est pas réservé (il garde son statut), `report.deferred++` ; si `stripeSyncAlertedOn !== today`, e-mail au dirigeant « Paiements Stripe non synchronisés : relances suspendues » et `stripeSyncAlertedOn = today`.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - `synchronisation trop ancienne : rien ne part` : entreprise Stripe, gateway en erreur, `stripeSyncedAt` à J-2 → message `PLANIFIE` dû non envoyé, statut inchangé, une alerte ; second tick le même jour → pas de seconde alerte ; gateway rétabli → envoi.
  - Entreprise sans Stripe → envoi normal même sans gateway.
  - `webhook puis synchronisation : un seul paiement`.
  - Session payée trouvée par la synchronisation → le message prévu ce jour est annulé avant envoi.
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter.
- [ ] **Étape 4 :** tests verts.
- [ ] **Étape 5 : commit** `feat: synchronisation Stripe avant chaque envoi`.

### Task 10: écran de l'espace débiteur

**Files :** Create `src/app/d/[token]/page.tsx`, `src/app/d/[token]/actions.ts`, `src/app/d/[token]/DebtorForms.tsx`, `src/app/d/[token]/facture/route.ts`. Modify `src/app/globals.css`. (Pas de middleware d'authentification : comme `/v/`, la page n'appelle simplement pas `requireOrganisation`.) Test : `tests/server/debtor-page.test.ts`.

**Interfaces :**
- Page (sans session, `noindex`) : en-tête « <client> doit <montant> à <entreprise> », facture et échéance, décompte si pénalités dues ; puis selon `state` :
  - `A_PAYER` : « Payer maintenant » (POST → `startCheckout` → redirection Stripe ; masqué si `onlinePayment` est faux), virement (IBAN groupé par 4, BIC, référence), « Proposer un échéancier » (nombre de mensualités 2 à 6, date de la première), « Signaler un problème sur cette facture » (motif, commentaire, pièces) ;
  - `ECHEANCIER` : calendrier avec mensualités payées, « Payer la prochaine mensualité » ;
  - `ECHEANCIER_DEMANDE` : « Votre proposition a été transmise à <entreprise>. » ;
  - `CONTESTEE` : « Vous avez signalé un problème le <date>. <entreprise> reviendra vers vous. » ;
  - `SOLDEE` : « Cette facture est réglée. Merci. » ;
  - jeton invalide ou expiré : « Ce lien n'est plus valable. Contactez <entreprise si connue, sinon « l'entreprise »> pour en recevoir un nouveau. » sans aucune donnée de facture.
  - Pied de page : « Les messages que vous recevez sont rédigés avec l'aide d'une intelligence artificielle, à partir de modèles validés par <entreprise>. » ; lien `?paiement=merci` → « Merci, votre paiement est en cours de traitement. »
- Actions serveur (`actions.ts`) : chacune revérifie le jeton, appelle `recordDebtorProof` puis la fonction de la tâche 4.
- `POST /d/[token]/facture` : revérifie le jeton, `recordDebtorProof('PDF')`, renvoie la pièce `FACTURE` la plus récente (`Content-Disposition: attachment`) ; 404 sinon. Le bouton « Télécharger la facture (PDF) » est un formulaire POST.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - `la page de l'espace ne modifie rien` : rendre le composant de page (fonction serveur) avec un jeton valide → aucun changement de lignes `ProofPiece`, `AuditEvent`, `Payment`, `PaymentPlan`, `Dispute`.
  - Jeton expiré → texte « Ce lien n'est plus valable » et aucun numéro de facture dans le rendu.
  - Route PDF : POST avec jeton valide → 200, `PREUVE_RECEPTION` créée ; sans pièce `FACTURE` → 404.
  - `un jeton n'agit que sur sa facture` : l'action « proposer un échéancier » appelée avec le jeton de la facture A et un champ `invoiceId` de la facture B (autre entreprise) dans le formulaire crée le plan sur A et ne touche pas B ; jeton falsifié → erreur, rien d'écrit.
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter (mobile d'abord, 390 px sans défilement horizontal).
- [ ] **Étape 4 :** tests verts ; `npm run build`.
- [ ] **Étape 5 : commit** `feat: espace débiteur`.

### Task 11: écrans de l'entreprise

**Files :** Modify `src/app/factures/[id]/page.tsx`, `src/app/factures/[id]/actions.ts`, `src/app/page.tsx`, `src/server/reminders/status.ts` (`getReminderDashboard` + `plansToReview`, `openDisputes`). Create `src/app/factures/[id]/DebtorBlocks.tsx`. Test : `tests/server/status.test.ts` (ou `engine.test.ts`).

**Interfaces :**
- Fiche facture (`data-testid="litige"`, `data-testid="echeancier"`) : litige ouvert (motif en clair, commentaire, pièces, date, bouton « Litige résolu : reprendre les relances ») ; échéancier (statut, calendrier, mensualités payées ; si `EN_ATTENTE` : « Accepter l'échéancier » / « Refuser ») ; lien « Copier le lien de l'espace client » (lien neuf).
- Tableau de bord, bloc « À traiter » : échéanciers à examiner, litiges ouverts, en plus des messages à valider du lot 2.
- Actions : `decidePlanAction(planId, decision)`, `resolveDisputeAction(disputeId)` — contrôle d'appartenance à l'entreprise de la session.

- [ ] **Étape 1 :** test qui échoue — `getReminderDashboard` renvoie un échéancier `EN_ATTENTE` et un litige `OUVERT` de l'entreprise, rien de ceux d'une autre.
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter les écrans.
- [ ] **Étape 4 :** tests verts, `npm run build`.
- [ ] **Étape 5 : commit** `feat: litiges et échéanciers sur la fiche facture et le tableau de bord`.

### Task 12: parcours de bout en bout et documentation

**Files :** Create `tests/e2e/espace-debiteur.spec.ts`, `tests/fixtures/factures-debiteur.csv`. Modify `playwright.config.ts` (env `STRIPE_WEBHOOK_SECRET=whsec_test_e2e`), `.env.test`, `README.md`.

- [ ] **Étape 1 : écrire le test.** Entreprise connectée avec IBAN, relances activées, trois factures (F-3001, F-3002, F-3003) échues le 2026-11-10, chacune pour un client avec e-mail.
  1. Ticks du 2026-11-15 puis du 2026-11-16 : chaque client reçoit une relance contenant un lien `/d/`.
  2. Client de F-3001 : ouvre le lien, propose 3 mensualités à partir du 2026-11-20 → « Échéancier accepté » ; la fiche F-3001 montre l'échéancier et « Échéancier accepté : relances arrêtées ».
  3. Client de F-3002 : signale « Déjà payé » avec un commentaire → message de confirmation ; le dirigeant reçoit un e-mail ; la fiche F-3002 montre le litige ; « Litige résolu » le fait disparaître.
  4. F-3003 : un webhook `checkout.session.completed` signé (compte Stripe fixé en base pour l'entreprise) pour le solde → la fiche montre « Soldée » ; le rejeu du même webhook ne change rien.
  5. Tick du 2026-11-24 : aucun e-mail aux clients de F-3001 et F-3003.
- [ ] **Étape 2 :** `npm run test:e2e`. Attendu : 7 tests réussis (6 existants + 1).
- [ ] **Étape 3 :** corriger ce qui casse ; `npx vitest run`, `npm run build` ; capture à 390 px de `/d/<jeton>` (aucun défilement horizontal).
- [ ] **Étape 4 :** README : configuration Stripe (clé, webhook Connect sur `/api/stripe/webhook` avec les événements `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `account.updated`), test manuel en mode test Stripe à faire hors de cet environnement.
- [ ] **Étape 5 : commit** `test: parcours de l'espace débiteur de bout en bout`.

---

## Hors lot 3 (décidé)

- **Paiement Stripe réel en mode test (§9)** : api.stripe.com n'est pas joignable depuis l'environnement de développement actuel. Le parcours est couvert par un webhook signé localement ; l'essai réel en mode test (intégration Connect, Checkout carte et SEPA) se fait sur un poste ou un environnement qui y a accès, avec des clés de test.
- Validation d'un échéancier en un geste depuis l'e-mail (lien signé comme au lot 2) : la notification pointe vers la fiche facture (connexion requise). Lot 4.
- Synchronisation Pennylane, scénario propre à chaque client, récapitulatif hebdomadaire, preuve de remise par webhook du prestataire d'e-mail : lot 4.
- Points reportés du lot 2 (mention IA conditionnelle, désactivation qui perd des étapes, acompte ancien non signalé, délai maximal Brevo…) : à reprendre dans un lot de finition, sauf s'ils gênent une tâche ci-dessus.
