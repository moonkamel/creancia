# Créancia, lot 4 : passage au commissaire de justice — plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal :** quand l'amiable a échoué, le dirigeant prépare en un clic un dossier complet (fiche de synthèse, décompte, pièces numérotées), l'envoie au commissaire de justice qu'il a choisi et suit la procédure jusqu'au titre ; Créancia détecte seul les procédures collectives (BODACC) et enregistre la remise des relances comme preuve de réception.

**Architecture :** les règles restent pures dans `src/domain/` (recevabilité du dossier, statuts de procédure, décompte, lecture des annonces BODACC, indicateurs). Le serveur (`src/server/procedure/`, `src/server/bodacc.ts`, webhook Brevo) les relie à la base, au stockage des pièces et au transport d'e-mail. L'archive est un ZIP (`jszip`) qui contient une fiche de synthèse PDF (`pdf-lib`). Le commissaire la télécharge par un lien signé ; un GET n'écrit jamais rien. Le moteur de relances du lot 2 gagne deux règles : il contrôle le BODACC chaque semaine pour chaque client, et il bloque les relances pendant une procédure.

**Tech Stack :** l'existant des lots 1 à 3 (Next.js 15, Prisma 7, PostgreSQL 16, pg-boss, Vitest, Playwright), plus `jszip` et `pdf-lib`.

**Spec :** `docs/superpowers/specs/2026-12-21-creancia-mvp-design.md` (§3 objectifs 5, 6 et 7, anti-objectif « L126 sur une facture contestée », §4 commissaire partenaire, §5.3 bouton « Préparer le dossier », §5.6 BODACC, preuve de remise et prescription, §5.7 dossier, §7 BODACC et journal d'audit, §8 `Procédure`, §10 liste des commissaires gérée par Créancia). Plans précédents : `2026-12-21-creancia-lot1-socle.md`, `2026-12-21-creancia-lot2-relances.md`, `2026-12-21-creancia-lot3-espace-debiteur.md`.

## Découpage révisé [choix Claude]

Le « lot 4 » du plan du lot 1 réunissait deux sous-systèmes indépendants. Ils sont séparés :

| Lot | Contenu |
|---|---|
| **4. Procédure** (ce plan) | Commissaires partenaires, dossier et archive, envoi, suivi manuel, BODACC, preuve de remise par webhook Brevo, alerte de prescription, indicateurs (taux de recouvrement, délai échéance → titre) |
| 5. Import sans effort | Transfert de factures par e-mail, dépôt PDF/Factur-X avec extraction par l'IA, Excel, Pennylane et sa synchronisation de moins de 24 h |
| 6. Confort et finition | Récapitulatif hebdomadaire, scénario propre à chaque client, validation d'un échéancier en un geste, invitation de l'expert-comptable, points reportés des lots 2 et 3 |

## Global Constraints

- Interface en français, **sans jargon** pour le dirigeant : ni « L126 », ni « L125-1 », ni « CPCE » dans les écrans (références seulement dans « En savoir plus »). La fiche de synthèse destinée au commissaire de justice, elle, cite les articles (`PROCEDURE_LEGAL_NOTES`).
- Montants en centimes (`Cents`), dates `ISODate` du jour de Paris (`todayParis`), comme aux lots précédents.
- **Jamais de procédure sur une facture contestée** : l'envoi revérifie tout sous le verrou de la facture (`pg_advisory_xact_lock(hashtext(invoiceId))`, comme au lot 3). Si un litige arrive après l'envoi, le dirigeant est prévenu immédiatement.
- Seules les procédures `L126`, `L125_1` et `INJONCTION_DE_PAYER` donnent lieu à un dossier. `L126_A_CONFIRMER` n'est pas « prête » (spec §5.6). La déclaration de créance (procédure collective) n'est pas un dossier pour le commissaire de justice : la fiche affiche seulement la date limite (déjà fait au lot 1).
- **Validation humaine** : rien ne part chez le commissaire sans un clic explicite du dirigeant sur la page du dossier (POST, case « J'ai relu le dossier » cochée).
- Un dossier ouvert (statut ni `REGLEE` ni `ABANDONNEE`) arrête les relances (`BlockReason` `PROCEDURE_EN_COURS`). Une seule procédure ouverte par facture.
- Liens du commissaire : HMAC-SHA256 avec `AUTH_SECRET`, préfixe `dossier-commissaire:` (distinct de `lien-message:` et `espace-debiteur:`), limités à une procédure, valables 30 jours. Un GET n'écrit jamais rien ; le téléchargement passe par un POST, qui est journalisé.
- La liste des commissaires partenaires est gérée par Créancia (spec §10) : table remplie par un script à partir d'un fichier JSON **non versionné**. Aucune donnée réelle de commissaire dans le dépôt ; les tests utilisent des données fictives.
- BODACC (`bodacc-datadila.opendatasoft.com`) et Brevo ne sont pas joignables depuis l'environnement de développement : `fetch` est injecté, les tests utilisent des réponses enregistrées en fixtures. Pas d'appel réseau dans les tests.
- Toute action (préparation, envoi, téléchargement, étape de suivi, détection BODACC, remise ou rejet d'e-mail) laisse un `AuditEvent`.
- Tests : `npx vitest run` et `npm run test:e2e` passent à la fin de chaque tâche qui les touche. `resetDb()` et `tests/e2e/global-setup.ts` sont étendus aux nouvelles tables. Jamais de `migrate reset` : migration écrite avec `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`, puis `migrate deploy` et `npm run db:test:prepare`.

## Review Focus

1. **Paiement ou litige survenu entre l'ouverture de la page du dossier et le clic « Envoyer »** : l'envoi est refusé avec la raison (« Cette facture est réglée. » / procédure `LITIGE`), aucune procédure n'est créée, aucun e-mail ne part (tâche 6, `revérifie sous verrou`).
2. **Double clic sur « Envoyer »** (deux POST simultanés) : une seule procédure, un seul e-mail au commissaire (tâche 6, `deux envois simultanés`).
3. **Pièce enregistrée en base mais absente du disque** : la préparation échoue avec « La pièce « <nom> » est introuvable sur le serveur : ajoutez-la de nouveau. » ; rien n'est créé ni envoyé (tâche 5, `pièce manquante sur le disque`).
4. **Litige signalé par le débiteur après l'envoi du dossier** (le lien `/d/` reste valable) : la procédure reste ouverte, le dirigeant reçoit « Prévenez votre commissaire de justice : votre client conteste la facture, la procédure sans juge n'est plus possible. » et la fiche l'affiche (tâche 6, `litige après envoi`).
5. **Webhook Brevo rejoué, d'un message inconnu ou sans le bon jeton** : rejoué → une seule preuve ; inconnu → 200 sans effet ; jeton absent ou faux → 401 sans écriture (tâche 4).

---

### Task 1: schéma, commissaires partenaires et choix dans les réglages

**Files :** Modify `prisma/schema.prisma`, `tests/helpers/db.ts` (`resetDb`), `tests/e2e/global-setup.ts`, `src/app/reglages/page.tsx`, `src/app/reglages/actions.ts`, `src/server/repos/settings.ts`, `package.json` (script `commissaires`). Create la migration `prisma/migrations/<horodatage>_lot4_procedure/migration.sql`, `scripts/commissaires.ts`, `src/server/repos/bailiffs.ts`, `config/commissaires.exemple.json` (données fictives), et ajoute `config/commissaires.json` à `.gitignore`. Test : `tests/server/bailiffs.test.ts`. Dépendances : `npm install jszip pdf-lib`.

**Interfaces :**
- Schéma :
  - `model Bailiff { id String @id @default(cuid()); name String; office String; email String @unique; phone String @default(""); address String @default(""); active Boolean @default(true) }` ;
  - `Organisation.bailiffId String?` (relation `Bailiff`, `onDelete: SetNull`) ;
  - `enum ProcedureStatus { ENVOYEE COMMANDEMENT_SIGNIFIE NON_CONTESTATION TITRE_OBTENU SAISIE REGLEE ABANDONNEE }` ;
  - `model Procedure { id; organisationId; invoiceId; type String /* Procedure du domaine */; bailiffId String; status ProcedureStatus; archivePath String; summaryPath String; sentAt DateTime; sentBy String; closedAt DateTime?; events ProcedureEvent[] }`, relations en cascade sur l'entreprise et la facture ;
  - `model ProcedureEvent { id; procedureId; status ProcedureStatus; date String; note String @default(""); createdAt DateTime @default(now()); createdBy String }` ;
  - `Client.bodaccCheckedAt DateTime?` ; `Message.deliveredAt DateTime?`, `Message.bouncedAt DateTime?`.
- `src/server/repos/bailiffs.ts` : `listActiveBailiffs(): Promise<Bailiff[]>` (triés par nom) ; `upsertBailiffs(list: Array<{ name; office; email; phone?; address? }>): Promise<{ created: number; updated: number }>` (clé : `email` en minuscules ; un commissaire absent de la liste passe `active = false`, jamais supprimé) ; `chooseBailiff(orgId, bailiffId | null)` refuse un commissaire inactif ou inconnu (« Commissaire de justice inconnu. »).
- `npm run commissaires -- <fichier.json>` appelle `upsertBailiffs` et affiche le bilan.
- Réglages, bloc « Commissaire de justice » : liste déroulante des commissaires actifs (« Nom — étude, ville »), enregistrement par action serveur ; sans commissaire en base : « Aucun commissaire de justice partenaire n'est encore disponible. »

- [ ] **Étape 1 : écrire les tests qui échouent.** `upsertBailiffs` crée deux commissaires puis, rappelé avec une liste d'un seul, met l'autre `active = false` (`{ created: 0, updated: 1 }` au second appel, l'absent désactivé) ; `chooseBailiff` avec un commissaire inactif → erreur, `bailiffId` inchangé ; `resetDb` vide les nouvelles tables.
- [ ] **Étape 2 :** `npx vitest run tests/server/bailiffs.test.ts` → ÉCHEC attendu (module introuvable).
- [ ] **Étape 3 :** schéma, migration (`migrate diff` puis `migrate deploy`, `npm run db:test:prepare`), dépôt, script, réglages.
- [ ] **Étape 4 :** tests verts, `npx tsc --noEmit`, `npm run build`.
- [ ] **Étape 5 : commit** `feat: commissaires de justice partenaires et schéma des procédures`.

### Task 2: règles du dossier et du suivi (domaine pur)

**Files :** Create `src/domain/dossier.ts`, `src/domain/statement.ts`. Modify `src/domain/reminder-rules.ts` (`PROCEDURE_EN_COURS`). Test : `tests/domain/dossier.test.ts`, `tests/domain/statement.test.ts`, `tests/domain/reminder-rules.test.ts`.

**Interfaces :**
- `dossier.ts` :
  - `DOSSIER_PROCEDURES: Procedure[] = ['L126', 'L125_1', 'INJONCTION_DE_PAYER']` ;
  - `interface DossierInput { procedure: Procedure; outstanding: Cents; plan: 'ACCEPTE' | 'EN_ATTENTE' | null; openProcedure: boolean; present: ProofType[]; bailiffChosen: boolean }` ;
  - `assessDossier(i: DossierInput): { ready: boolean; blockers: string[]; warnings: string[] }`, avec ces textes exacts, dans cet ordre :
    - blocages : `'Cette facture est réglée.'` (outstanding 0) ; `` `Cette facture n'est pas prête : ${PROCEDURE_REASONS[procedure]}` `` (procédure hors `DOSSIER_PROCEDURES`) ; `'Un échéancier est en cours avec votre client.'` ; `'Un dossier a déjà été transmis pour cette facture.'` ; `'Ajoutez la facture (PDF) au dossier.'` (pas de `FACTURE`) ; `'Choisissez votre commissaire de justice dans les réglages.'` ;
    - avertissements : `"Aucune mise en demeure n'a été envoyée : le commissaire de justice pourra vous la demander."` (pas de `MISE_EN_DEMEURE`) ; `'Sans bon de commande ni conditions générales acceptées, la créance sera plus difficile à prouver.'` (ni `BON_COMMANDE` ni `CGV`) ; `'Sans preuve de livraison, la créance sera plus difficile à prouver.'` [choix Claude : la mise en demeure est conseillée, non exigée — à faire valider par le juriste] ;
  - `PROCEDURE_STATUS_LABELS: Record<ProcedureStatus, string>` = `ENVOYEE: 'Dossier transmis'`, `COMMANDEMENT_SIGNIFIE: 'Commandement de payer remis au client'`, `NON_CONTESTATION: "Pas de contestation dans le délai"`, `TITRE_OBTENU: 'Ordre de payer obtenu (titre exécutoire)'`, `SAISIE: 'Saisie engagée'`, `REGLEE: 'Réglée'`, `ABANDONNEE: 'Abandonnée'` ;
  - `CLOSED_STATUSES = ['REGLEE', 'ABANDONNEE']` ; `nextStatuses(current: ProcedureStatus): ProcedureStatus[]` : les statuts plus avancés dans l'ordre de l'enum, plus `REGLEE` et `ABANDONNEE` ; `[]` pour un statut clos ;
  - `checkProcedureEvent(current, next, date, lastDate, today): string | null` : `'Étape impossible depuis le statut actuel.'`, `'La date ne peut pas être dans le futur.'`, `"La date ne peut pas précéder l'étape précédente."`.
- `statement.ts` :
  - `interface StatementLine { date: ISODate; label: string; debit: Cents; credit: Cents; balance: Cents }` ;
  - `buildStatement(i: { number: string; issueDate; dueDate; amountTtc; payments: PaymentEvent[]; charges: LateCharges | null; asOf }): StatementLine[]` : ligne `Facture <n°>` au débit à la date d'émission, un crédit `Paiement reçu` par paiement (ordre de date), puis, si `charges`, `Pénalités de retard du <J+1> au <asOf>` et `Indemnité forfaitaire de recouvrement` (omises si nulles) ; `balance` cumulé ; dernière ligne = `charges.totalDue` (ou le solde sans charges) ;
  - `statementCsv(lines): string` : BOM UTF-8, séparateur `;`, en-tête `Date;Libellé;Débit;Crédit;Solde`, dates `JJ/MM/AAAA`, montants `1234,56`, fins de ligne `\r\n`.
- `reminder-rules.ts` : `BlockInput.openProcedure?: boolean` ; `BlockReason` + `'PROCEDURE_EN_COURS'` (libellé `'Dossier chez le commissaire de justice'`), testé juste après `PROCEDURE_COLLECTIVE`.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - `assessDossier` : dossier complet `L126` → `ready` sans avertissement ; `L126_A_CONFIRMER` → blocage qui commence par `Cette facture n'est pas prête :` ; pas de facture et pas de commissaire → deux blocages dans l'ordre ; `L125_1` sans mise en demeure → `ready` avec l'avertissement ; procédure ouverte → blocage.
  - `nextStatuses('NON_CONTESTATION')` → `['TITRE_OBTENU', 'SAISIE', 'REGLEE', 'ABANDONNEE']` ; `nextStatuses('REGLEE')` → `[]` ; `checkProcedureEvent` refuse une date future et une date antérieure.
  - `buildStatement` : facture de 1 200,00 € émise le 2026-09-01, échue le 2026-10-01, paiement de 200,00 € le 2026-10-20, charges `{ penalties: 1834, indemnity: 4000, totalDue: 105834 }` au 2026-11-15 → 4 lignes, soldes `120000, 100000, 101834, 105834` ; `statementCsv` commence par `\uFEFFDate;Libellé;Débit;Crédit;Solde\r\n01/09/2026;Facture F-1;1200,00;;1200,00`.
  - `reminderBlock({ …ouvert, openProcedure: true })` → `'PROCEDURE_EN_COURS'`.
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter.
- [ ] **Étape 4 :** `npx vitest run tests/domain` vert.
- [ ] **Étape 5 : commit** `feat: règles du dossier pour le commissaire de justice et décompte`.

### Task 3: détection des procédures collectives (BODACC)

**Files :** Create `src/domain/bodacc.ts`, `src/server/bodacc.ts`, `tests/fixtures/bodacc-ouverture-rj.json`, `tests/fixtures/bodacc-vide.json`. Modify `src/server/reminders/engine.ts`, `src/server/reminders/state.ts` (`blockFor` passe `openProcedure`), `src/server/reminders/notify.ts`. Test : `tests/domain/bodacc.test.ts`, `tests/server/bodacc.test.ts`.

**Interfaces :**
- `src/domain/bodacc.ts` :
  - `interface BodaccNotice { publishedOn: ISODate; family: string; judgmentNature: string }` ;
  - `latestOpening(notices: BodaccNotice[]): ISODate | null` : parmi les annonces de famille `collective` dont la nature commence par `Jugement d'ouverture` (sans tenir compte de la casse ni des accents), la date de publication la plus récente ; `null` si une annonce dont la nature commence par `Jugement de clôture` est publiée après cette ouverture.
- `src/server/bodacc.ts` :
  - `fetchBodaccNotices(siren: string, fetchImpl = fetch): Promise<BodaccNotice[]>` : `GET https://bodacc-datadila.opendatasoft.com/api/explore/v2.1/catalog/datasets/annonces-commerciales/records?where=registre%3D%22<siren>%22%20and%20familleavis%3D%22collective%22&order_by=dateparution%20desc&limit=100`, validation zod de `results[].{ dateparution, familleavis, jugement }`, où `jugement` est une chaîne JSON contenant `nature` (une annonce illisible est ignorée, jamais une erreur pour tout le lot) ; HTTP non 2xx → erreur ;
  - `checkCollectiveProcedures(today: ISODate, now: Date, deps: { fetchImpl?: typeof fetch; transport?: MailTransport }): Promise<{ checked: number; detected: number; failed: number }>` : clients dont `siren` est renseigné, qui ont au moins une facture non soldée échue, et dont `bodaccCheckedAt` est absent ou antérieur à `now - 7 jours` ; au plus 50 par passage, les plus anciens contrôles d'abord ; si `latestOpening` renvoie une date et que `collectiveProcedurePublishedAt` est vide → l'enregistre, annule les messages non envoyés du client (motif `BLOCK_LABELS.PROCEDURE_COLLECTIVE`), audit `bodacc.procedure_detectee`, e-mail au dirigeant « <client> est en procédure collective » avec la date limite de déclaration (`addMonths(date, 2)`) ; dans tous les cas de succès, `bodaccCheckedAt = now` ; en cas d'erreur réseau, audit `bodacc.echec` et le client sera retenté au passage suivant. Une date déjà enregistrée n'est jamais effacée automatiquement.
- `TickOptions.fetchImpl?`, `TickReport.bodacc: { checked; detected; failed }` ; `runReminderTick` appelle `checkCollectiveProcedures` avant les envois.
- Ruling attendu pendant l'implémentation : les noms de champs (`registre`, `familleavis`, `dateparution`, `jugement.nature`) sont ceux connus du jeu de données ; ils seront vérifiés sur une vraie réponse hors de cet environnement (README), les fixtures reproduisent ce format.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - `latestOpening` : ouverture de redressement judiciaire publiée le 2026-10-02 → `'2026-10-02'` ; ouverture puis `Jugement de clôture pour insuffisance d'actif` plus récent → `null` ; annonce `Jugement arrêtant le plan de cession` seule → `null`.
  - `checkCollectiveProcedures` avec un faux `fetch` qui renvoie la fixture : la date est enregistrée, le message `PLANIFIE` du client passe `ANNULE`, un e-mail mentionne la date limite `02/12/2026`, le client est contrôlé de nouveau seulement 7 jours après ; `fetch` en erreur → `failed: 1`, aucun changement, `bodaccCheckedAt` reste vide.
  - Client sans SIREN, ou dont toutes les factures sont soldées → pas d'appel à `fetch`.
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter.
- [ ] **Étape 4 :** tests verts (dont `tests/server/engine.test.ts`, qui reçoit un `fetchImpl` qui renvoie la fixture vide).
- [ ] **Étape 5 : commit** `feat: détection des procédures collectives au BODACC`.

### Task 4: remise et rejet des e-mails (webhook Brevo)

**Files :** Create `src/app/api/brevo/webhook/route.ts`, `src/server/mail/events.ts`. Modify `.env.test` (`BREVO_WEBHOOK_TOKEN="brevo_test_e2e"`, valeur de test). Test : `tests/server/mail-events.test.ts`.

**Interfaces :**
- `recordMailEvent(e: { event: string; messageId: string; email: string; date: Date }): Promise<'REMIS' | 'REJETE' | 'DEJA_VU' | 'IGNORE'>` :
  - message trouvé par `providerId === messageId` et `status === 'ENVOYE'`, sinon `IGNORE` ;
  - `delivered` : si `deliveredAt` est vide, l'enregistre ; crée **une** pièce `PREUVE_RECEPTION` par facture et par source `EMAIL_REMIS` (fichier texte : destinataire, objet, date de remise, identifiant du message) ; audit `email.remis` ; sinon `DEJA_VU`. [choix Claude, spec §5.6 « accusé de remise de l'e-mail » : la remise d'une relance qui cite la facture vaut preuve de réception ; à faire valider par le juriste] ;
  - `hard_bounce`, `invalid_email`, `blocked` : `bouncedAt`, audit `email.rejete`, e-mail au dirigeant « L'adresse <email> de <client> ne reçoit pas vos relances : corrigez-la sur la fiche client. » (une seule fois par message) ;
  - autres événements (`opened`, `click`, `soft_bounce`…) : `IGNORE`.
- `POST /api/brevo/webhook` : sans `BREVO_WEBHOOK_TOKEN` → 503 ; en-tête `authorization` différent de `Bearer <jeton>` (comparaison à temps constant) → 401 sans rien lire d'autre ; corps JSON `{ event, 'message-id', email, date | ts_event }` → `recordMailEvent` ; corps illisible → 400 ; sinon 200.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - `remise enregistrée une seule fois` : deux `delivered` pour le même message → `REMIS` puis `DEJA_VU`, une seule pièce ; la vue facture d'un client commerçant (`OUI`, entreprise `OUI`) passe de `L126_A_CONFIRMER` à `L126`.
  - `remise sur une facture déjà contestée` : la pièce est créée mais la procédure reste `LITIGE`.
  - `rejet` : `hard_bounce` → `bouncedAt` renseigné, un e-mail au dirigeant ; rejoué → pas de second e-mail.
  - Route : sans en-tête → 401, aucune pièce ; jeton faux → 401 ; message inconnu → 200 et `IGNORE`.
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter.
- [ ] **Étape 4 :** tests verts.
- [ ] **Étape 5 : commit** `feat: preuve de remise et rejets des relances par webhook Brevo`.

### Task 5: archive du dossier et fiche de synthèse

**Files :** Create `src/server/procedure/archive.ts`, `src/server/procedure/summary-pdf.ts`. Test : `tests/server/archive.test.ts`.

**Interfaces :**
- `interface DossierEntry { order: number; fileName: string; label: string; source: 'PIECE' | 'GENERE' }` ;
- `buildDossier(orgId: string, invoiceId: string, today: ISODate, bailiff: { name: string; office: string } | null): Promise<{ zip: Buffer; summaryPdf: Buffer; entries: DossierEntry[] }>` :
  - charge la facture (vue `getInvoiceView`, paiements, pièces, messages `ENVOYE`, litiges) ;
  - pièces : celles de la facture **hors pièces déposées par le débiteur pour un litige** (`disputeId` non nul), dans l'ordre `FACTURE, BON_COMMANDE, CGV, PREUVE_LIVRAISON, PREUVE_RECEPTION, RELANCE, MISE_EN_DEMEURE, AUTRE`, puis par date ; nom dans l'archive `NN-<type en minuscules>-<nom d'origine nettoyé>` (`NN` sur deux chiffres, à partir de `02`) ;
  - `00-fiche-de-synthese.pdf` et `01-decompte.csv` (`statementCsv(buildStatement(…))`) ;
  - une pièce dont le fichier est absent du disque → `Error("La pièce « <nom d'origine> » est introuvable sur le serveur : ajoutez-la de nouveau.")`.
- `summaryPdf(data): Promise<Buffer>` (`pdf-lib`, police standard Helvetica, A4, pagination automatique) avec, dans l'ordre : titre « Dossier de recouvrement — facture <n°> », date de préparation ; **Créancier** (raison sociale, SIREN, adresse, e-mail de contact) ; **Débiteur** (raison sociale, SIREN si connu, e-mail) ; **Créance** (montant TTC, émission, échéance, paiements reçus, principal restant, pénalités, indemnité, total au <date>) ; **Procédure visée** (`PROCEDURE_REASONS` et `PROCEDURE_LEGAL_NOTES` de la procédure) ; **Chronologie** (émission, échéance, chaque relance envoyée avec sa date et son objet, remises d'e-mail, consultations de l'espace client, paiements, litiges et leur résolution), ordre chronologique ; **Pièces** (la liste `entries`) ; commissaire destinataire s'il est connu.
  - `pdfSafe(text: string): string` remplace les caractères hors WinAnsi (espaces insécables fines `\u202F`, guillemets typographiques non couverts…) par un équivalent sûr ; le symbole `€` est conservé.

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - Facture avec une pièce `FACTURE`, une `CGV`, une relance envoyée et une pièce de litige résolu → l'archive (relue avec `JSZip.loadAsync`) contient exactement `00-fiche-de-synthese.pdf`, `01-decompte.csv`, `02-facture-…`, `03-cgv-…`, `04-relance-…`, et pas la pièce du litige.
  - Le PDF commence par `%PDF-` ; son texte (extrait en relisant les flux avec `pdf-lib`, ou à défaut en vérifiant `entries`) n'est pas vide ; `pdfSafe('1\u202F234,00 €')` → `'1 234,00 €'`.
  - `pièce manquante sur le disque` : suppression du fichier d'une pièce → l'erreur exacte ci-dessus.
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter.
- [ ] **Étape 4 :** tests verts.
- [ ] **Étape 5 : commit** `feat: archive du dossier et fiche de synthèse`.

### Task 6: envoi au commissaire, suivi et lien de téléchargement

**Files :** Create `src/server/procedure/service.ts`, `src/app/k/[token]/page.tsx`, `src/app/k/[token]/archive/route.ts`. Modify `src/server/tokens.ts`, `src/server/mail/transport.ts` (pièces jointes), `src/server/debtor/actions.ts` (alerte litige après envoi), `src/server/payments/record.ts` et l'e-mail « Paiement reçu » (phrase sur le commissaire), `src/server/reminders/state.ts`. Test : `tests/server/procedure.test.ts`, `tests/server/transport.test.ts`, `tests/server/tokens.test.ts`.

**Interfaces :**
- `tokens.ts` : `signDossierToken(procedureId, now?)`, `verifyDossierToken(token, now?) → { procedureId } | { error: 'INVALIDE' | 'EXPIRE' }`, `dossierLink(procedureId)` (`<AUTH_URL>/k/<jeton>`), préfixe `dossier-commissaire:`, 30 jours.
- `OutgoingMail.attachments?: Array<{ name: string; content: Buffer }>` : Brevo → `attachment: [{ name, content: base64 }]` ; transport fichier → noms et tailles seulement.
- `service.ts` :
  - `getDossierPreview(orgId, invoiceId, today): Promise<{ assessment: ReturnType<typeof assessDossier>; view: InvoiceView; bailiff: Bailiff | null; procedure: (Procedure & { events: ProcedureEvent[] }) | null }>` ;
  - `sendDossier(orgId, invoiceId, actor, opts: { today; now; transport? }): Promise<{ ok: true; procedureId: string } | { ok: false; reasons: string[] }>` : sous le verrou de la facture, recalcule la vue et `assessDossier` ; si bloqué → `{ ok: false, reasons: blockers }` sans écriture ; sinon `buildDossier`, écrit l'archive et la fiche sous `UPLOAD_DIR/<orgId>/dossiers/<procedureId>.zip|.pdf`, crée `Procedure { status: 'ENVOYEE', type: view.routing.procedure }` et un `ProcedureEvent` `ENVOYEE` daté du jour, annule les messages non envoyés (motif `BLOCK_LABELS.PROCEDURE_EN_COURS`), audit `dossier.envoye` ; **après** la transaction, e-mail au commissaire (objet « Dossier de recouvrement — <entreprise> contre <client>, facture <n°> », fiche PDF jointe, lien `dossierLink`, réponse à l'adresse du dirigeant) et copie au dirigeant ; un échec d'e-mail laisse la procédure créée, audit `dossier.envoi_echec`, et la fiche propose « Renvoyer au commissaire » (`resendDossier(orgId, procedureId, actor)`) ;
  - `downloadOwnArchive(orgId, invoiceId)`: archive à la volée pour le dirigeant avant envoi (aucune écriture hormis l'audit `dossier.telecharge_dirigeant`) ;
  - `addProcedureEvent(orgId, procedureId, input: { status; date; note }, actor, today)` : `checkProcedureEvent`, met à jour `status` (et `closedAt` si clos), audit `procedure.etape` ; `REGLEE` est refusé tant que la facture a un solde (« Enregistrez d'abord le paiement reçu. ») ; tout statut clos lève le blocage des relances.
- `blockFor` passe `openProcedure` (procédure dont le statut n'est pas dans `CLOSED_STATUSES`).
- Litige créé par le débiteur alors qu'une procédure est ouverte : en plus du lot 3, e-mail au dirigeant « Prévenez votre commissaire de justice : votre client conteste la facture, la procédure sans juge n'est plus possible. » et audit `procedure.litige`.
- Paiement reçu (Stripe ou saisi) alors qu'une procédure est ouverte : l'e-mail au dirigeant ajoute « Un dossier est chez votre commissaire de justice : prévenez-le de ce paiement. »
- `/k/[token]` : page sans session, `noindex`, en lecture seule : entreprise, client, facture, total réclamé, date d'envoi, bouton « Télécharger le dossier (ZIP) » (formulaire POST) ; jeton invalide ou expiré → « Ce lien n'est plus valable. Demandez un nouveau lien à votre client. » sans aucune donnée. `POST /k/[token]/archive` : revérifie le jeton, audit `dossier.telecharge`, renvoie le ZIP (`Content-Disposition: attachment`).

- [ ] **Étape 1 : écrire les tests qui échouent.**
  - `envoi complet` : facture `L126` prête, commissaire choisi → `ok`, une procédure `ENVOYEE`, un e-mail au commissaire avec une pièce jointe `.pdf` et un lien `/k/`, une copie au dirigeant, le message `PLANIFIE` de la facture passe `ANNULE`, le tick suivant ne relance pas (`PROCEDURE_EN_COURS`).
  - `revérifie sous verrou` : un paiement du solde enregistré juste avant l'appel → `{ ok: false, reasons: ['Cette facture est réglée.'] }`, aucune procédure, aucun e-mail ; même chose avec un litige → raison qui commence par `Cette facture n'est pas prête :`.
  - `deux envois simultanés` : `Promise.all` de deux `sendDossier` → une procédure, un e-mail au commissaire, le second renvoie `Un dossier a déjà été transmis pour cette facture.`
  - `litige après envoi` : `reportDispute` après l'envoi → e-mail au dirigeant contenant « Prévenez votre commissaire de justice », la procédure reste ouverte.
  - `addProcedureEvent` : `TITRE_OBTENU` après `ENVOYEE` accepté ; retour à `COMMANDEMENT_SIGNIFIE` refusé ; `ABANDONNEE` → les relances reprennent au tick suivant ; `REGLEE` avec un solde → « Enregistrez d'abord le paiement reçu. »
  - Jetons : jeton de dossier refusé par `verifyToken` et `verifyDebtorToken` (préfixes distincts) ; expiré après 30 jours.
  - Route `/k/…/archive` : POST valide → 200, corps ZIP, audit ; GET sur la page → aucune écriture en base.
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter.
- [ ] **Étape 4 :** tests verts.
- [ ] **Étape 5 : commit** `feat: envoi du dossier au commissaire de justice et suivi de la procédure`.

### Task 7: écrans du dossier et de la procédure

**Files :** Create `src/app/factures/[id]/dossier/page.tsx`, `src/app/factures/[id]/dossier/actions.ts`, `src/app/factures/[id]/ProcedureBlock.tsx`. Modify `src/app/factures/[id]/page.tsx` (bouton activé), `src/server/invoice-view.ts` (étape `EN_PROCEDURE`), `src/app/page.tsx`. Test : `tests/server/invoice-view.test.ts`.

**Interfaces :**
- `InvoiceStage` + `'EN_PROCEDURE'` (libellé `'Chez le commissaire de justice'`), prioritaire sur `PRETE`, `EN_RETARD` et `LITIGE` tant qu'une procédure est ouverte ; une facture soldée reste `SOLDEE`. `invoiceInclude` charge les procédures ouvertes.
- Fiche facture : le bouton « Préparer le dossier pour le commissaire de justice » mène à `/factures/<id>/dossier` (masqué si la facture est soldée ou en procédure). Bloc procédure (`data-testid="procedure"`) : commissaire, type en clair (`PROCEDURE_REASONS`), date d'envoi, historique des étapes, formulaire « Ajouter une étape » (statut parmi `nextStatuses`, date, note), « Renvoyer au commissaire » si le dernier envoi a échoué ; alerte rouge si un litige a été signalé après l'envoi.
- Page dossier (`data-testid="dossier"`) : blocages (liste rouge) et avertissements (liste orange) de `assessDossier` ; commissaire destinataire (ou lien vers les réglages) ; contenu prévu (liste `entries` sans construire l'archive : dérivée des pièces) ; « Télécharger le dossier pour le relire » (POST) ; case « J'ai relu le dossier et je confirme l'envoi » + « Envoyer le dossier à <commissaire> » (désactivé tant qu'il y a un blocage) ; après envoi, retour sur la fiche avec « Dossier transmis à <commissaire> ». Erreurs de `sendDossier` affichées telles quelles.
- Actions : `sendDossierAction(invoiceId)`, `addProcedureEventAction(procedureId)`, `resendDossierAction(procedureId)`, toutes avec contrôle d'appartenance à l'entreprise de la session.

- [ ] **Étape 1 : test qui échoue** — `getDashboard` compte une facture en procédure dans `EN_PROCEDURE` (et plus dans `PRETE`) ; une procédure `ABANDONNEE` la remet dans `PRETE`.
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter les écrans (mobile d'abord, 390 px sans défilement horizontal).
- [ ] **Étape 4 :** tests verts, `npm run build`.
- [ ] **Étape 5 : commit** `feat: écrans du dossier et du suivi de procédure`.

### Task 8: prescription et indicateurs

**Files :** Create `src/domain/metrics.ts`. Modify `src/server/invoice-view.ts` (`DashboardView`), `src/server/reminders/status.ts` (`getReminderDashboard` + `prescriptionSoon`), `src/app/page.tsx`. Test : `tests/domain/metrics.test.ts`, `tests/server/status.test.ts`.

**Interfaces :**
- `recoveryRate(invoices: Array<{ amountTtc: Cents; dueDate: ISODate; payments: PaymentEvent[] }>, asOf: ISODate): number | null` : sur les factures échues entre `asOf - 180` et `asOf - 30` jours (bornes incluses), somme des paiements datés au plus tard `asOf` / somme des montants TTC, arrondi à l'entier en pourcentage ; `null` sans facture [choix Claude].
- `averageDelayToTitle(items: Array<{ dueDate: ISODate; titleOn: ISODate }>): number | null` : moyenne arrondie de `daysBetween(dueDate, titleOn)`.
- `DashboardView` + `recoveryRatePct: number | null`, `delayToTitleDays: number | null` (événements `TITRE_OBTENU`) ; tuiles « Encaissé (factures échues de 1 à 6 mois) : <n> % » et « Délai moyen jusqu'à l'ordre de payer : <n> j » (masquée si `null`).
- `prescriptionSoon` : factures non soldées, hors procédure ouverte, dont `routing.prescriptionDate` tombe dans les 90 jours ; bloc « À traiter » : « <client>, facture <n°> : au-delà du <date>, vous ne pourrez plus la réclamer en justice. »

- [ ] **Étape 1 : écrire les tests qui échouent.** `recoveryRate` : deux factures de 1 000 € échues il y a 60 jours, l'une payée entièrement, l'autre à moitié → `75` ; une facture échue il y a 10 jours est exclue ; liste vide → `null`. `averageDelayToTitle([{ dueDate: '2026-01-01', titleOn: '2026-03-02' }])` → `60`. `prescriptionSoon` renvoie une facture échue le 2022-02-01 au 2026-12-21 et pas une facture échue le 2022-06-01.
- [ ] **Étape 2 :** ÉCHEC attendu.
- [ ] **Étape 3 :** implémenter.
- [ ] **Étape 4 :** tests verts, `npm run build`.
- [ ] **Étape 5 : commit** `feat: alerte de prescription et indicateurs de recouvrement`.

### Task 9: parcours de bout en bout et documentation

**Files :** Create `tests/e2e/procedure.spec.ts`, `tests/fixtures/factures-procedure.csv`, `tests/fixtures/facture-f4001.pdf` (PDF minimal). Modify `playwright.config.ts` (env `BREVO_WEBHOOK_TOKEN`), `tests/e2e/global-setup.ts` (un commissaire fictif « Maître Test, Étude Exemple »), `README.md`.

- [ ] **Étape 1 : écrire le test.** Entreprise commerçante connectée (SIREN distinct de ceux des autres specs), relances activées, commissaire choisi dans les réglages ; facture F-4001 (2 400 €) pour un client commerçant avec e-mail, échue le 2026-10-01.
  1. Ticks des 2026-11-15 et 2026-11-16 : une relance part ; le webhook Brevo `delivered` signé du jeton de test, avec l'identifiant de cette relance, est posté → la fiche affiche la procédure sans juge comme prête.
  2. Dépôt de `facture-f4001.pdf` comme pièce `FACTURE`.
  3. Page du dossier : aucun blocage, avertissement « Aucune mise en demeure… » ; téléchargement de l'archive (fichier `.zip` reçu) ; case cochée, « Envoyer le dossier à Maître Test » → retour sur la fiche, « Dossier transmis à Maître Test », étape « Chez le commissaire de justice » au tableau de bord.
  4. L'e-mail du commissaire (transport fichier) contient un lien `/k/` ; la page s'ouvre sans session et le téléchargement renvoie un ZIP.
  5. Ajout de l'étape « Ordre de payer obtenu (titre exécutoire) » au 2026-11-15 → historique à jour.
  6. Tick du 2026-11-24 : aucun e-mail au client de F-4001.
- [ ] **Étape 2 :** `npm run test:e2e`. Attendu : 8 tests réussis (7 existants + 1).
- [ ] **Étape 3 :** corriger ce qui casse ; `npx vitest run`, `npm run build`, `npx tsc --noEmit` ; capture à 390 px de la page du dossier et de `/k/<jeton>` (aucun défilement horizontal).
- [ ] **Étape 4 : README**, section « Commissaire de justice et procédures » :
  - charger les commissaires partenaires (`npm run commissaires -- config/commissaires.json`, format de `config/commissaires.exemple.json`) ;
  - webhook Brevo : URL `/api/brevo/webhook`, événements `delivered`, `hard_bounce`, `invalid_email`, `blocked`, authentification « Bearer » avec `BREVO_WEBHOOK_TOKEN` ;
  - BODACC : contrôle hebdomadaire par client, à vérifier une fois sur une vraie réponse (noms de champs) hors de cet environnement ;
  - points à faire valider par le juriste : remise d'une relance comme preuve de réception, mise en demeure conseillée et non exigée, contenu de la fiche de synthèse.
- [ ] **Étape 5 : commit** `test: parcours du dossier pour le commissaire de justice de bout en bout`.

---

## Hors lot 4 (décidé)

- Envoi du dossier par API aux commissaires de justice : non-objectif v1 (spec §3), l'e-mail et le lien suffisent.
- Déclaration de créance préremplie pour le mandataire judiciaire : la fiche affiche la date limite ; le formulaire viendra si les pilotes le demandent.
- Interface d'administration de la liste des commissaires : le script suffit tant que Créancia gère la liste.
- Contrôle BODACC en direct et essai réel du webhook Brevo : impossibles ici (hôtes non joignables) ; à faire sur un environnement qui y a accès.
- Import sans effort (lot 5) et confort (lot 6) : voir « Découpage révisé ».
- Points reportés des lots 2 et 3 : lot 6, sauf s'ils gênent une tâche ci-dessus.
