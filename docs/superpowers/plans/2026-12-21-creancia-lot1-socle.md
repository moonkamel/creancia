# Créancia — Lot 1 : socle et cœur métier — Plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Une application web où un dirigeant de TPE se connecte, crée son entreprise à partir de son SIREN, importe ses factures en CSV et voit, pour chaque facture en retard, le montant dû (pénalités + indemnité incluses), l'état de son dossier de preuve et la procédure recommandée, en français clair.

**Architecture:** Next.js (App Router) en TypeScript, un seul déploiement. Le cœur métier (pénalités, orientation juridique, preuve) est un ensemble de **fonctions pures** dans `src/domain/`, sans dépendance à la base ni au framework, testées exhaustivement. Les services de `src/server/` assemblent base de données (Prisma/PostgreSQL) et domaine ; l'interface (`src/app/`) n'appelle que les services.

**Tech Stack:** Node 22, Next.js 15, TypeScript strict, Prisma + PostgreSQL 16, Auth.js v5 (lien magique par e-mail), Vitest, Playwright, papaparse, date-fns, zod.

**Spec:** `docs/superpowers/specs/2026-12-21-creancia-mvp-design.md`

## Découpage en lots (ce plan couvre le lot 1)

| Lot | Contenu | Livrable utilisable |
|---|---|---|
| **1. Socle et cœur métier** (ce plan) | Projet, connexion, entreprise par SIREN, import CSV, calcul des pénalités, moteur d'orientation, dossier de preuve, tableau de bord et fiche facture | Le dirigeant voit ce qu'on lui doit et quoi faire |
| 2. Relances | Scénarios, rédaction par l'IA avec garde-fous, envoi d'e-mails, validation en un geste, arrêt automatique, contrôle « jamais de relance sur une facture payée » | Le pilote automatique relance |
| 3. Espace débiteur | Lien sécurisé, paiement Stripe Connect, échéancier, litige | Le client paie ou conteste en un clic |
| 4. Procédure et confort | Dossier pour le commissaire de justice (archive), BODACC, transfert de factures par e-mail, dépôt PDF/Factur-X avec extraction, Excel, Pennylane, récapitulatif hebdomadaire | Le passage au commissaire de justice et l'import sans effort |

Chaque lot fera l'objet de son propre plan, écrit une fois le précédent livré.

## Global Constraints

- Montants en **centimes entiers** (`Cents = number`), jamais de flottants pour l'argent stocké. Dates métier au format `YYYY-MM-DD` (`ISODate`), « aujourd'hui » calculé dans le fuseau `Europe/Paris`.
- Interface **en français uniquement**, **sans jargon juridique** : les textes visibles ne contiennent ni « L126 », ni « L125-1 », ni « CPCE ». Les références juridiques n'apparaissent que dans un « En savoir plus » repliable.
- Un seul utilisateur par entreprise (v1).
- Débiteurs = entreprises uniquement (pas de particuliers).
- Les règles juridiques et les calculs de montants ne passent **jamais** par l'IA (aucune IA dans ce lot).
- Seuil petites créances : **5 000 € intérêts compris, borne incluse** (500 000 centimes, comparé au montant total dû).
- Indemnité forfaitaire : **40 €** (4 000 centimes) par facture, débiteur commerçant uniquement.
- Taux de pénalité par défaut : **taux de refinancement BCE + 10 points**, taux en vigueur au 1er janvier pour le premier semestre et au 1er juillet pour le second. Avec une clause contractuelle : **max(clause, 3 × taux d'intérêt légal)**.
- Prescription : **5 ans** après l'échéance.
- Déclaration de créance : **2 mois** après la publication au BODACC.
- Interface responsive, utilisable sur un écran de 375 px de large.
- Ne jamais inclure d'identifiant de modèle d'IA dans le code, les commentaires ou les commits.

## Review Focus

1. **Réimporter le même CSV** (ou un CSV mis à jour) : aucune facture en double ; les factures existantes sont mises à jour par (entreprise, numéro). → Tâche 8.
2. **CSV exporté d'un Excel français** : séparateur `;`, BOM UTF-8, montants `1 234,56` (espace insécable possible), dates `31/12/2026`. → Tâche 8.
3. **Paiement partiel puis paiement total** : pénalités sur le seul solde restant ; une facture soldée n'est plus « en retard » et aucune procédure n'est recommandée. → Tâches 2, 3 et 9.
4. **Taux manquant pour un semestre** (par exemple janvier 2027 alors que la table s'arrête en 2026) : erreur explicite affichée « taux de référence manquant », jamais un calcul silencieux à 0 %. → Tâches 2 et 9.
5. **Facture à exactement 5 000 € de total dû**, ou un statut de commerçant incertain (entrepreneur individuel) : la borne est incluse, et un statut incertain demande une confirmation au lieu de deviner. → Tâches 3 et 6.

---

### Task 1: Socle du projet

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `playwright.config.ts`, `.env.example`, `.gitignore`, `src/app/layout.tsx`, `src/app/page.tsx`, `prisma/schema.prisma` (datasource et générateur seulement), `scripts/db-test.sh`, `README.md`
- Test: `tests/smoke.test.ts`

**Interfaces:**
- Produces: scripts npm `dev`, `build`, `test` (Vitest), `test:e2e` (Playwright, `--trace off`), `db:migrate`, `db:test:reset` ; variables `DATABASE_URL`, `TEST_DATABASE_URL`, `AUTH_SECRET`, `INSEE_API_KEY` (facultative), `UPLOAD_DIR`.

- [ ] **Step 1:** Initialiser Next.js 15 avec TypeScript strict, App Router, dossier `src/`, alias `@/*`. Ajouter Vitest (environnement `node`) et Playwright (utiliser le Chromium préinstallé, ne pas lancer `playwright install`).
- [ ] **Step 2:** Écrire `tests/smoke.test.ts` : `expect(1 + 1).toBe(2)`, et vérifier que `import('@/app/page')` se résout.
- [ ] **Step 3:** `scripts/db-test.sh` : démarre le PostgreSQL 16 local s'il n'est pas lancé, crée les bases `creancia` et `creancia_test`. Documenter la commande dans `README.md`.
- [ ] **Step 4:** Run: `npm test` → Expected: 1 test passé. Run: `npm run build` → Expected: build réussi.
- [ ] **Step 5:** Commit `chore: socle Next.js, Vitest, Playwright, Prisma`.

### Task 2: Calcul des pénalités et de l'indemnité

**Files:**
- Create: `src/domain/types.ts`, `src/domain/dates.ts`, `src/domain/penalties.ts`
- Test: `tests/domain/penalties.test.ts`

**Interfaces:**
- Produces (`src/domain/types.ts`):
  ```ts
  export type Cents = number;
  export type ISODate = string; // 'YYYY-MM-DD'
  export type CommercantStatus = 'OUI' | 'NON' | 'A_CONFIRMER';
  export interface RatePeriod { start: ISODate; bceRefiPct: number; legalRateProPct: number } // start = 'YYYY-01-01' ou 'YYYY-07-01'
  export interface PaymentEvent { date: ISODate; amount: Cents }
  ```
- Produces (`src/domain/dates.ts`): `daysBetween(a: ISODate, b: ISODate): number` (b − a), `addDays(d: ISODate, n: number): ISODate`, `addMonths(d: ISODate, n: number): ISODate`, `addYears(d: ISODate, n: number): ISODate`, `todayParis(now?: Date): ISODate`.
- Produces (`src/domain/penalties.ts`):
  ```ts
  export class MissingRateError extends Error { constructor(public semesterStart: ISODate) }
  export interface LateChargesInput {
    amountTtc: Cents; dueDate: ISODate; asOf: ISODate; payments: PaymentEvent[];
    debtorCommercant: CommercantStatus; contractRatePct: number | null; rates: RatePeriod[];
  }
  export interface LateCharges { daysLate: number; outstanding: Cents; penalties: Cents; indemnity: Cents; totalDue: Cents }
  export function computeLateCharges(i: LateChargesInput): LateCharges
  ```

Règles (copiées de la spec, §6) : les intérêts courent pour chaque jour D de `dueDate+1` à `asOf` inclus, sur le solde `amountTtc − Σ paiements dont date < D`. Taux annuel du jour D : celui du semestre contenant D, égal à `bce + 10` sans clause, sinon `max(clause, 3 × legal)`. Intérêt simple sur une base de 365 jours, somme exacte en flottant **arrondie une seule fois** au centime (`Math.round`). Débiteur `OUI` ou `A_CONFIRMER` : régime légal + indemnité de 4 000 centimes si `daysLate > 0`. Débiteur `NON` : pénalités seulement si une clause existe (au taux brut de la clause), pas d'indemnité. `outstanding = 0` → `totalDue = 0`.

- [ ] **Step 1: Écrire les tests qui échouent.** Table de taux de test : `H1_2026 = {start:'2026-01-01', bceRefiPct:2.15, legalRateProPct:3.0}`, `H2_2026 = {start:'2026-07-01', bceRefiPct:2.40, legalRateProPct:3.0}`.
  ```ts
  it('30 jours de retard, sans clause', () => {
    expect(computeLateCharges({ amountTtc: 1_000_000, dueDate: '2026-03-31', asOf: '2026-04-30', payments: [],
      debtorCommercant: 'OUI', contractRatePct: null, rates: [H1_2026, H2_2026] }))
      .toEqual({ daysLate: 30, outstanding: 1_000_000, penalties: 9_986, indemnity: 4_000, totalDue: 1_013_986 });
  });
  it('change de taux au 1er juillet', () => { /* due '2026-06-20', asOf '2026-07-10' */ expect(r.penalties).toBe(6_726); });
  it('clause inférieure au plancher de 3 × taux légal', () => { /* contractRatePct 5, due '2026-03-31', asOf '2026-04-30' */ expect(r.penalties).toBe(7_397); });
  it('paiement partiel', () => { /* payments [{date:'2026-04-15', amount:600_000}] */
    expect(r).toMatchObject({ outstanding: 400_000, penalties: 6_990, totalDue: 410_990 }); });
  it('pas encore échue', () => { /* asOf = dueDate */ expect(r).toMatchObject({ daysLate: 0, penalties: 0, indemnity: 0, totalDue: 1_000_000 }); });
  it('soldée', () => { /* paiement total le '2026-04-10' */ expect(r).toMatchObject({ outstanding: 0, totalDue: 0 }); });
  it('débiteur non commerçant sans clause', () => { expect(r).toMatchObject({ penalties: 0, indemnity: 0 }); });
  it('taux manquant', () => { /* asOf '2027-01-05' */ expect(() => computeLateCharges(i)).toThrow(MissingRateError); });
  ```
- [ ] **Step 2:** Run: `npx vitest run tests/domain/penalties.test.ts` → Expected: FAIL (module introuvable).
- [ ] **Step 3:** Implémenter `dates.ts` (date-fns, en UTC pour éviter les décalages d'heure d'été) puis `computeLateCharges` selon les règles ci-dessus.
- [ ] **Step 4:** Run le même test → Expected: 8 tests passés.
- [ ] **Step 5:** Commit `feat(domaine): calcul des pénalités de retard et de l'indemnité forfaitaire`.

### Task 3: Moteur d'orientation juridique

**Files:**
- Create: `src/domain/routing.ts`
- Test: `tests/domain/routing.test.ts`

**Interfaces:**
- Consumes: `ISODate`, `Cents`, `CommercantStatus`, `addMonths`, `addYears` (Task 2).
- Produces:
  ```ts
  export type Procedure = 'AUCUNE' | 'DECLARATION_CREANCE' | 'LITIGE' | 'STATUT_A_CONFIRMER'
    | 'L126' | 'L126_A_CONFIRMER' | 'L125_1' | 'INJONCTION_DE_PAYER';
  export interface RoutingInput {
    dueDate: ISODate; asOf: ISODate; outstanding: Cents; totalDue: Cents; contested: boolean;
    creditorCommercant: CommercantStatus; debtorCommercant: CommercantStatus;
    collectiveProcedurePublishedAt: ISODate | null; receivedWithoutRefusal: boolean;
  }
  export interface Routing { procedure: Procedure; reason: string; deadline: ISODate | null; prescriptionDate: ISODate }
  export function recommendProcedure(i: RoutingInput): Routing
  ```

Ordre de décision (spec §5.6), appliqué dans cet ordre :
1. `outstanding === 0` ou `asOf <= dueDate` → `AUCUNE`.
2. `collectiveProcedurePublishedAt` → `DECLARATION_CREANCE`, `deadline = publication + 2 mois`.
3. `contested` → `LITIGE`.
4. Créancier ou débiteur `A_CONFIRMER` → `STATUT_A_CONFIRMER`.
5. Les deux `OUI` → `L126` si `receivedWithoutRefusal`, sinon `L126_A_CONFIRMER`.
6. `totalDue <= 500_000` → `L125_1`.
7. Sinon → `INJONCTION_DE_PAYER`.

`prescriptionDate = dueDate + 5 ans`, toujours renseignée.

Textes `reason` (copie exacte) :
- `AUCUNE` : « Rien à faire pour l'instant. »
- `DECLARATION_CREANCE` : « Votre client est en procédure collective : déclarez votre créance au mandataire avant la date limite. »
- `LITIGE` : « Votre client conteste la facture : réglons d'abord le désaccord. »
- `STATUT_A_CONFIRMER` : « Confirmez si votre client est commerçant pour choisir la bonne procédure. »
- `L126` : « Votre client ne répond plus et n'a jamais contesté : un commissaire de justice peut obtenir un ordre de payer sans procès. »
- `L126_A_CONFIRMER` : « Un ordre de payer sans procès est possible si vous prouvez que votre client a bien reçu la facture. »
- `L125_1` : « Un commissaire de justice peut proposer à votre client un accord qui aura la force d'un jugement. »
- `INJONCTION_DE_PAYER` : « Il faudra demander au tribunal une injonction de payer. »

- [ ] **Step 1: Écrire les tests qui échouent** (base : due `'2026-09-30'`, asOf `'2026-11-15'`, outstanding = totalDue = 1 200 000, non contestée, les deux `OUI`, pas de procédure collective, `receivedWithoutRefusal: true`) :
  - base → `L126`, `prescriptionDate: '2031-09-30'`
  - `receivedWithoutRefusal: false` → `L126_A_CONFIRMER`
  - `collectiveProcedurePublishedAt: '2026-11-10'` → `DECLARATION_CREANCE`, `deadline: '2027-01-10'`
  - `contested: true` → `LITIGE` (même avec procédure collective absente)
  - débiteur `A_CONFIRMER` → `STATUT_A_CONFIRMER`
  - débiteur `NON`, totalDue 500 000 → `L125_1` ; totalDue 500 001 → `INJONCTION_DE_PAYER`
  - outstanding 0 → `AUCUNE` ; asOf = dueDate → `AUCUNE`
  - pour chaque procédure, `reason` ne contient ni `L126`, ni `L125`, ni `CPCE`.
- [ ] **Step 2:** Run: `npx vitest run tests/domain/routing.test.ts` → Expected: FAIL.
- [ ] **Step 3:** Implémenter `recommendProcedure`.
- [ ] **Step 4:** Run → Expected: PASS.
- [ ] **Step 5:** Commit `feat(domaine): moteur d'orientation juridique`.

### Task 4: Évaluation du dossier de preuve

**Files:**
- Create: `src/domain/proof.ts`
- Test: `tests/domain/proof.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type ProofType = 'FACTURE' | 'BON_COMMANDE' | 'CGV' | 'PREUVE_LIVRAISON' | 'PREUVE_RECEPTION'
    | 'RELANCE' | 'MISE_EN_DEMEURE' | 'AUTRE';
  export interface ProofAssessment { dots: 0 | 1 | 2 | 3 | 4; missing: ProofType[]; receivedWithoutRefusal: boolean }
  export function assessProof(present: ProofType[], contested: boolean): ProofAssessment
  export const PROOF_LABELS: Record<ProofType, string> // libellés en français pour l'interface
  ```

Quatre points de preuve : facture (`FACTURE`), contrat (`BON_COMMANDE` **ou** `CGV`), livraison (`PREUVE_LIVRAISON`), réception (`PREUVE_RECEPTION`). `missing` liste dans cet ordre les types manquants parmi `FACTURE`, `BON_COMMANDE` (pour le contrat, seulement si ni bon de commande ni CGV), `PREUVE_LIVRAISON`, `PREUVE_RECEPTION`. `receivedWithoutRefusal = présence de PREUVE_RECEPTION && !contested`.

- [ ] **Step 1: Tests qui échouent :** `assessProof([], false)` → `{dots:0, missing:['FACTURE','BON_COMMANDE','PREUVE_LIVRAISON','PREUVE_RECEPTION'], receivedWithoutRefusal:false}` ; `['FACTURE','CGV','PREUVE_LIVRAISON','PREUVE_RECEPTION']` → `dots:4, missing:[], receivedWithoutRefusal:true` ; le même ensemble avec `contested: true` → `receivedWithoutRefusal:false` ; un doublon `['FACTURE','FACTURE']` → `dots:1`.
- [ ] **Step 2:** Run: `npx vitest run tests/domain/proof.test.ts` → Expected: FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** Run → Expected: PASS.
- [ ] **Step 5:** Commit `feat(domaine): évaluation du dossier de preuve`.

### Task 5: Schéma de données et dépôts

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/seed.ts`, `src/server/db.ts`, `src/server/repos/rates.ts`, `src/server/repos/invoices.ts`, `src/server/audit.ts`, `tests/helpers/db.ts`
- Test: `tests/server/repos.test.ts`

**Interfaces:**
- Consumes: types de Tasks 2 et 4.
- Produces — modèles Prisma (montants en `Int` centimes, dates métier en `String` `YYYY-MM-DD`) :
  - `Organisation { id, siren @unique, name, address, legalCategory, commercant CommercantStatus, paymentTermsDays Int @default(30), contractRatePct Float?, tone Tone @default(CORDIAL), createdAt }`
  - `User { id, email @unique, name?, organisationId? }` + tables Auth.js (`Account`, `Session`, `VerificationToken`)
  - `Client { id, organisationId, siren?, name, email?, commercant CommercantStatus @default(A_CONFIRMER), collectiveProcedurePublishedAt String? ; @@unique([organisationId, name]) }`
  - `Invoice { id, organisationId, clientId, number, issueDate, dueDate, amountTtc Int, contested Boolean @default(false) ; @@unique([organisationId, number]) }`
  - `Payment { id, invoiceId, date, amount Int, source String }`
  - `ProofPiece { id, invoiceId, type ProofType, filePath, originalName, source String, createdAt }`
  - `ReferenceRate { start String @id, bceRefiPct Float, legalRateProPct Float }`
  - `AuditEvent { id, organisationId, actor String, action String, payload Json, createdAt }`
  - enums `CommercantStatus`, `ProofType` (mêmes valeurs que le domaine), `Tone { CORDIAL NEUTRE FERME }`
- Produces — fonctions :
  - `getRates(): Promise<RatePeriod[]>` (`src/server/repos/rates.ts`)
  - `upsertInvoice(orgId: string, data: InvoiceUpsert): Promise<{ id: string; created: boolean }>` avec `InvoiceUpsert = { number; clientName; clientSiren?; clientEmail?; issueDate; dueDate; amountTtc; alreadyPaid: Cents }` ; crée le client s'il n'existe pas, et remplace le paiement d'import (`source = 'IMPORT'`) par `alreadyPaid` s'il est > 0.
  - `addPayment(invoiceId: string, p: PaymentEvent, source: 'MANUEL' | 'IMPORT'): Promise<void>`
  - `recordAudit(orgId: string, actor: string, action: string, payload: unknown): Promise<void>`
- `prisma/seed.ts` insère les taux de référence 2026 (premier et second semestre). **Les valeurs réelles sont à saisir depuis les publications officielles** (BCE et arrêté fixant le taux de l'intérêt légal), pas inventées. Le seed échoue avec un message clair si elles ne sont pas renseignées.

- [ ] **Step 1: Tests qui échouent** (sur `TEST_DATABASE_URL`, base vidée avant chaque test via `tests/helpers/db.ts`) : `upsertInvoice` deux fois avec le même numéro → 1 facture, `created` vaut `true` puis `false`, montant mis à jour ; deux factures du même client → 1 seul `Client` ; `alreadyPaid: 300_000` réimporté deux fois → un seul paiement `IMPORT` de 300 000 ; `getRates()` renvoie les taux triés par `start`.
- [ ] **Step 2:** Run: `npm run db:test:reset && npx vitest run tests/server/repos.test.ts` → Expected: FAIL.
- [ ] **Step 3:** Écrire le schéma, la migration (`prisma migrate dev --name init`), les dépôts et le seed.
- [ ] **Step 4:** Run → Expected: PASS.
- [ ] **Step 5:** Commit `feat(données): schéma Prisma et dépôts`.

### Task 6: Recherche SIREN et statut de commerçant

**Files:**
- Create: `src/server/sirene.ts`
- Test: `tests/server/sirene.test.ts`

**Interfaces:**
- Consumes: `CommercantStatus`.
- Produces:
  ```ts
  export interface CompanyInfo { siren: string; name: string; address: string; legalCategory: string; commercant: CommercantStatus }
  export function classifyCommercant(legalCategory: string): CommercantStatus
  export function isValidSiren(s: string): boolean // 9 chiffres + clé de Luhn
  export async function lookupSiren(siren: string, fetchImpl?: typeof fetch): Promise<CompanyInfo | null>
  ```

`classifyCommercant` : catégories juridiques commençant par `5` (sociétés commerciales : SARL, SAS, SA…) → `OUI` ; `1000` (entrepreneur individuel, qui peut être commerçant, artisan ou libéral) → `A_CONFIRMER` ; commençant par `9` (associations…) ou `7` (personnes publiques) → `NON` ; tout le reste → `A_CONFIRMER`. `lookupSiren` appelle l'API Sirene de l'INSEE (`https://api.insee.fr/…/siren/{siren}`, clé dans `INSEE_API_KEY`). Elle renvoie `null` si la clé est absente, en cas de 404 ou d'erreur réseau ; l'interface propose alors une saisie manuelle.

- [ ] **Step 1: Tests qui échouent :** `isValidSiren('732829320') === true`, `isValidSiren('732829321') === false`, `isValidSiren('12345')` faux ; `classifyCommercant('5710') === 'OUI'`, `('1000') === 'A_CONFIRMER'`, `('9220') === 'NON'`, `('6540') === 'A_CONFIRMER'` ; `lookupSiren` avec un faux `fetch` renvoyant une réponse INSEE d'exemple (fixture `tests/fixtures/sirene-5710.json`) → `commercant: 'OUI'`, nom et adresse extraits ; faux `fetch` renvoyant 404 → `null` ; sans clé → `null` sans appel réseau.
- [ ] **Step 2:** Run: `npx vitest run tests/server/sirene.test.ts` → Expected: FAIL.
- [ ] **Step 3:** Implémenter (zod pour valider la réponse).
- [ ] **Step 4:** Run → Expected: PASS.
- [ ] **Step 5:** Commit `feat: recherche SIREN et statut de commerçant`.

### Task 7: Connexion et démarrage

**Files:**
- Create: `src/auth.ts`, `src/app/api/auth/[...nextauth]/route.ts`, `src/app/connexion/page.tsx`, `src/app/demarrage/page.tsx`, `src/app/demarrage/actions.ts`, `src/server/mailer.ts`
- Test: `tests/e2e/demarrage.spec.ts`

**Interfaces:**
- Consumes: `lookupSiren`, `isValidSiren` (Task 6), `recordAudit` (Task 5).
- Produces: `requireOrganisation(): Promise<{ user: User; organisation: Organisation }>` (redirige vers `/connexion` ou `/demarrage`) ; server action `createOrganisation(form: { siren: string; name?: string; address?: string; commercant?: CommercantStatus; paymentTermsDays: number; contractRatePct: number | null; tone: Tone })`. `mailer.sendMail({ to, subject, text, html })` : en développement et en test, écrit le message dans `UPLOAD_DIR/mails/*.json` au lieu de l'envoyer.

Parcours (spec §5.1) : e-mail → lien magique → SIREN (préremplissage, ou saisie manuelle si `lookupSiren` renvoie `null`) → ton (cordial / neutre / ferme) → tableau de bord. Si le statut de commerçant est `A_CONFIRMER`, une question oui/non le fait confirmer. Les étapes « paiement en ligne » et « domaine d'envoi » ne figurent pas dans ce lot.

- [ ] **Step 1: Test e2e qui échoue** (`tests/e2e/demarrage.spec.ts`) : saisir `test@exemple.fr` sur `/connexion`, lire le lien dans le dernier fichier de `UPLOAD_DIR/mails`, l'ouvrir ; saisir le SIREN `732829320` sans clé INSEE → champs manuels visibles ; renseigner le nom, choisir « Cordial », valider → arrivée sur `/` avec le titre « Tableau de bord ». Rejouer le lien sur un viewport de 375 px de large : aucun défilement horizontal (`document.documentElement.scrollWidth <= 375`).
- [ ] **Step 2:** Run: `npm run test:e2e -- tests/e2e/demarrage.spec.ts` → Expected: FAIL.
- [ ] **Step 3:** Implémenter Auth.js v5 (fournisseur e-mail, adaptateur Prisma, transport `mailer`), les pages et l'action.
- [ ] **Step 4:** Run → Expected: PASS.
- [ ] **Step 5:** Commit `feat: connexion par lien magique et démarrage par SIREN`.

### Task 8: Import CSV des factures

**Files:**
- Create: `src/server/import/csv.ts`, `src/app/import/page.tsx`, `src/app/import/actions.ts`
- Test: `tests/server/csv.test.ts`, `tests/fixtures/factures-excel-fr.csv`, `tests/fixtures/factures-virgule.csv`

**Interfaces:**
- Consumes: `upsertInvoice`, `recordAudit` (Task 5).
- Produces:
  ```ts
  export type CsvField = 'number' | 'clientName' | 'clientSiren' | 'clientEmail' | 'issueDate' | 'dueDate' | 'amountTtc' | 'alreadyPaid';
  export interface ParsedCsv { headers: string[]; rows: string[][] }
  export function parseCsv(text: string): ParsedCsv // BOM retiré, séparateur ; ou , détecté
  export function guessMapping(headers: string[]): Partial<Record<CsvField, number>>
  export function parseFrenchAmount(s: string): Cents // '1 234,56' | '1234.56' | '1 234,56 €' → 123456
  export function parseFrenchDate(s: string): ISODate // '31/12/2026' | '2026-12-31'
  export interface RowResult { line: number; ok: boolean; error?: string; data?: InvoiceUpsert }
  export function mapRows(csv: ParsedCsv, mapping: Record<CsvField, number | undefined>, defaultTermsDays: number): RowResult[]
  export async function importInvoices(orgId: string, rows: RowResult[]): Promise<{ created: number; updated: number; rejected: number }>
  ```

Champs obligatoires : `number`, `clientName`, `issueDate`, `amountTtc`. `dueDate` manquante → `issueDate + defaultTermsDays`. `guessMapping` reconnaît sans tenir compte des accents ni de la casse : « N° facture / Numéro / Facture », « Client / Raison sociale », « SIREN », « Email / E-mail », « Date / Date facture », « Échéance / Date d'échéance », « Montant TTC / TTC / Total », « Payé / Déjà réglé ». Une ligne invalide est rejetée avec un message en français (numéro de ligne + raison) sans bloquer les autres.

Page `/import` : dépôt du fichier → aperçu des 5 premières lignes et correspondance des colonnes modifiable → « Importer » → résumé « 12 factures ajoutées, 3 mises à jour, 1 ligne ignorée (ligne 7 : montant illisible) ».

- [ ] **Step 1: Tests qui échouent :** `parseFrenchAmount('1\u202f234,56 €') === 123456`, `('1234.56') === 123456`, `('abc')` lève une erreur ; `parseFrenchDate('31/12/2026') === '2026-12-31'`, `('31/02/2026')` lève une erreur ; `parseCsv` sur `factures-excel-fr.csv` (BOM, `;`, en-têtes `N° facture;Client;Date;Échéance;Montant TTC`) → 3 lignes ; `guessMapping` sur ces en-têtes → les 5 champs trouvés ; `mapRows` sur une ligne sans échéance avec 30 jours → `dueDate = issueDate + 30` ; une ligne au montant illisible → `ok: false`, `error` contenant « montant ». Test de base de données : `importInvoices` deux fois sur les mêmes lignes → `{created:3,…}` puis `{created:0, updated:3, rejected:0}`.
- [ ] **Step 2:** Run: `npx vitest run tests/server/csv.test.ts` → Expected: FAIL.
- [ ] **Step 3:** Implémenter avec papaparse ; écrire la page et l'action (audit `IMPORT_CSV` avec les compteurs).
- [ ] **Step 4:** Run → Expected: PASS.
- [ ] **Step 5:** Commit `feat: import CSV des factures`.

### Task 9: Vue facture (assemblage du domaine)

**Files:**
- Create: `src/server/invoice-view.ts`
- Test: `tests/server/invoice-view.test.ts`

**Interfaces:**
- Consumes: `computeLateCharges`, `MissingRateError` (Task 2), `recommendProcedure` (Task 3), `assessProof` (Task 4), `getRates` (Task 5).
- Produces:
  ```ts
  export type InvoiceStage = 'A_VENIR' | 'EN_RETARD' | 'LITIGE' | 'PRETE' | 'SOLDEE';
  export interface InvoiceView {
    id: string; number: string; clientName: string; dueDate: ISODate; amountTtc: Cents;
    charges: LateCharges | null; chargesError: string | null; // 'Taux de référence manquant pour le semestre commençant le …'
    routing: Routing; proof: ProofAssessment; stage: InvoiceStage;
  }
  export interface DashboardView { toCollect: Cents; overdue: Cents; dsoDays: number | null; counts: Record<InvoiceStage, number>; invoices: InvoiceView[] }
  export async function getInvoiceView(orgId: string, invoiceId: string, asOf: ISODate): Promise<InvoiceView>
  export async function getDashboard(orgId: string, asOf: ISODate): Promise<DashboardView>
  ```

`stage` : `SOLDEE` si le solde vaut 0 ; sinon `LITIGE` si contestée ; sinon `PRETE` si la procédure est `L126` ou `L125_1` ; sinon `EN_RETARD` si `asOf > dueDate` ; sinon `A_VENIR`. `MissingRateError` est attrapée : `charges = null`, `chargesError` renseigné, et le routage utilise `totalDue = outstanding`. `toCollect` = somme des soldes non nuls, `overdue` = somme des soldes des factures échues. `dsoDays` = moyenne, pondérée par le montant, de (date du dernier paiement − date d'émission) des factures soldées des 90 derniers jours ; `null` s'il n'y en a aucune. Les factures sont triées par retard décroissant.

- [ ] **Step 1: Tests qui échouent** (base de test, taux 2026 de la Task 2 insérés) : facture soldée → `stage: 'SOLDEE'`, `routing.procedure: 'AUCUNE'`, exclue de `overdue` ; facture partiellement payée et en retard → `charges.outstanding` = solde, `stage: 'EN_RETARD'` ; facture B2B en retard avec une `PREUVE_RECEPTION` et les deux parties `OUI` → `stage: 'PRETE'` ; avec `asOf: '2027-01-05'` → `charges: null` et `chargesError` contenant « Taux de référence manquant » ; tableau de bord : compteurs et sommes cohérents sur 4 factures.
- [ ] **Step 2:** Run: `npx vitest run tests/server/invoice-view.test.ts` → Expected: FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** Run → Expected: PASS.
- [ ] **Step 5:** Commit `feat: vue facture et tableau de bord`.

### Task 10: Tableau de bord, fiche facture, paiements et pièces

**Files:**
- Create: `src/app/page.tsx` (remplace l'accueil), `src/app/factures/[id]/page.tsx`, `src/app/factures/[id]/actions.ts`, `src/app/clients/[id]/actions.ts`, `src/server/storage.ts`, `src/components/ProofDots.tsx`, `src/components/Money.tsx`
- Test: `tests/e2e/parcours.spec.ts`, `tests/server/storage.test.ts`

**Interfaces:**
- Consumes: `getDashboard`, `getInvoiceView` (Task 9), `addPayment`, `recordAudit` (Task 5), `PROOF_LABELS` (Task 4), `requireOrganisation` (Task 7).
- Produces: `storage.save(orgId: string, file: File): Promise<{ path: string }>` (enregistre sous `UPLOAD_DIR/<orgId>/<uuid>-<nom nettoyé>`, refuse plus de 10 Mo et tout type autre que PDF, PNG, JPEG ou EML) ; actions `addPaymentAction(invoiceId, { date, amount })`, `addProofAction(invoiceId, type, file)`, `setContestedAction(invoiceId, contested)`, `confirmClientCommercantAction(clientId, status)`.

Tableau de bord (spec §5.2) : trois chiffres (À encaisser, En retard, Délai moyen de paiement), compteurs par étape, liste des factures (client, numéro, montant, retard, étape en langage clair, pastilles de preuve). Sur mobile, chaque facture devient une carte. Lien « Importer des factures » visible quand la liste est vide.

Fiche facture (spec §5.3) : décompte détaillé (principal, pénalités, indemnité, total) ; si `chargesError`, encadré d'erreur avec ce texte ; procédure recommandée (`routing.reason`) et « En savoir plus » repliable avec la référence juridique ; date limite si elle existe ; liste des pièces (présente / manquante) avec dépôt de fichier ; « Enregistrer un paiement » ; « Marquer comme contestée » ; si le statut du client est `A_CONFIRMER`, une question « Votre client est-il commerçant ? Oui / Non ». Le bouton « Préparer le dossier pour le commissaire de justice » est affiché mais désactivé, avec la mention « Bientôt disponible » (lot 4).

- [ ] **Step 1: Tests qui échouent :** `storage.save` refuse un fichier `.exe` et un PDF de 11 Mo, et nettoie `../../x.pdf` en un nom sans `/`. E2E `parcours.spec.ts` (session et entreprise `commercant: 'OUI'` créées par un utilitaire de test, horloge du serveur fixée à `2026-11-15` via `CREANCIA_TODAY` ; la fixture contient au moins une facture échue avant cette date) : importer `tests/fixtures/factures-excel-fr.csv` → 3 factures listées ; ouvrir la facture en retard → la question « Votre client est-il commerçant ? » est visible ; répondre « Oui » → la raison « Un ordre de payer sans procès est possible si vous prouvez que votre client a bien reçu la facture. » est visible ; déposer un PDF de type « Preuve de réception » → l'étape devient « Prête » ; enregistrer un paiement du solde → l'étape devient « Soldée » et la facture n'est plus comptée dans « En retard » ; aucun texte visible ne contient « L126 » hors du bloc « En savoir plus ».
- [ ] **Step 2:** Run: `npx vitest run tests/server/storage.test.ts && npm run test:e2e -- tests/e2e/parcours.spec.ts` → Expected: FAIL.
- [ ] **Step 3:** Implémenter `todayParis` avec la surcharge `CREANCIA_TODAY` (tests uniquement), le stockage, les pages et les actions (chaque action écrit un `AuditEvent`).
- [ ] **Step 4:** Run → Expected: PASS. Puis `npm test && npm run test:e2e && npm run build` → Expected: tout passe.
- [ ] **Step 5:** Commit `feat: tableau de bord, fiche facture, paiements et pièces`.
