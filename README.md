# Créancia

Logiciel de recouvrement de créances pour les dirigeants de TPE : relances, pénalités, dossier de preuve et orientation vers la bonne procédure.

- Étude et proposition : `docs/etude-et-proposition.md`
- Conception du MVP : `docs/superpowers/specs/2026-12-21-creancia-mvp-design.md`
- Plan du lot 1 : `docs/superpowers/plans/2026-12-21-creancia-lot1-socle.md`

## Démarrer en local

Prérequis : Node 22 et PostgreSQL 16.

```bash
npm install
cp .env.example .env   # puis renseigner AUTH_SECRET
bash scripts/db-test.sh  # démarre PostgreSQL si besoin, crée les bases creancia et creancia_test
npm run db:test:prepare # applique les migrations à la base de test
npx prisma migrate dev
npm run db:seed          # taux de référence (src/domain/official-rates.ts), à compléter fin juin et fin décembre
npm run dev
```

## Préparer les pilotes

Tout est dans `docs/pilotes/` : mise en service, points pour le juriste, données personnelles, déroulement. `npm run verifier` contrôle l'installation (rien n'est modifié) ; `npm run mesurer-lecture -- <dossier>` mesure la lecture automatique sur de vraies factures.

`deploy/` installe tout sur un serveur Ubuntu (site, planificateur, base, https, sauvegardes) : `sudo bash deploy/installer.sh`. Mode d'emploi pour OVHcloud : `docs/pilotes/1-mise-en-service.md`.

## Faire entrer les factures

Trois façons, sur la page « Importer des factures » : un tableau Excel (.xlsx) ou CSV, des factures en PDF ou en photo, ou une copie par e-mail. Un PDF ou un e-mail crée une **facture à vérifier** : elle ne compte dans aucun total et n'est jamais relancée avant la confirmation du dirigeant.

- **Lecture** : les données jointes aux factures électroniques (Factur-X) sont lues sans IA. Sinon l'IA lit le document et le code recoupe ses montants avec le texte du PDF ; sans `ANTHROPIC_API_KEY`, le formulaire se remplit à la main.
- **Réception par e-mail** (facultatif) : choisir un **sous-domaine dédié**, par exemple `factures.creancia.fr`, faire pointer ses enregistrements MX vers Brevo (valeurs données dans la console Brevo) et le mettre dans `INBOUND_DOMAIN`. Ne pas toucher aux enregistrements MX du domaine principal.
- **Webhook des e-mails entrants** : créer chez Brevo un webhook de type `inbound` (événement `inboundEmailProcessed`) vers `https://<domaine>/api/brevo/entrant`, avec l'authentification « Bearer » et le jeton `BREVO_WEBHOOK_TOKEN`. `BREVO_API_KEY` sert à télécharger les pièces.
- **Planificateur obligatoire** : `npm run worker` traite les e-mails chaque minute. Sans lui, ils sont enregistrés mais jamais lus.
- **À contrôler avec un premier e-mail réel** : le code suit l'exemple de la documentation de Brevo, pas encore un envoi réel. En cas d'écart, le journal affiche les noms de champs reçus ; tout est dans `parseInboundPayload` (`src/server/invoices/inbound.ts`).
- Un document d'un expéditeur inconnu n'est pas envoyé à l'IA sans l'accord du dirigeant.

## Relances automatiques

Les relances partent d'un planificateur distinct du serveur web, à lancer à côté de `npm start` (ou de `npm run dev`) :

```bash
npm run worker   # relances : un passage par heure, de 7 h à 19 h, heure de Paris ; factures reçues : chaque minute (pg-boss, même base PostgreSQL)
```

Pour déclencher un passage à la main, par exemple pour vérifier un scénario :

```bash
npm run tick -- 2026-11-15   # date facultative, aujourd'hui par défaut
```

En développement, les e-mails sont écrits dans `UPLOAD_DIR/mails` (`MAIL_TRANSPORT="file"`). En production, renseigner `MAIL_TRANSPORT="brevo"`, `BREVO_API_KEY` et `MAIL_FROM`. Sans `ANTHROPIC_API_KEY`, les modèles validés sont envoyés tels quels.

## Espace débiteur et paiement en ligne

Chaque relance contient un lien signé vers l'espace du client (`/d/<jeton>`, valable 60 jours, limité à une facture). Le client y voit ce qu'il doit, paie par virement ou en ligne, propose un échéancier (de 2 à 6 mensualités, accepté automatiquement jusqu'à la limite fixée dans les réglages) ou signale un problème. Chacune de ces actions arrête les relances. Afficher la page n'écrit rien : seule une action du client (bouton) vaut preuve de consultation.

Le paiement en ligne passe par Stripe Connect, en charges directes sur le compte de l'entreprise : l'argent ne transite pas par Créancia, sans commission. Pour l'activer :

1. Renseigner `STRIPE_SECRET_KEY` (clé secrète de la plateforme, jamais versionnée). Sans elle, le bouton de paiement est masqué et l'espace n'affiche que le virement.
2. Dans le tableau de bord Stripe, créer un webhook **Connect** vers `https://<votre-domaine>/api/stripe/webhook` avec les événements `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed` et `account.updated`, puis renseigner son secret dans `STRIPE_WEBHOOK_SECRET`.
3. Chaque entreprise connecte son compte depuis **Réglages → Paiement en ligne**.

Le planificateur relit aussi chez Stripe les paiements des 21 derniers jours avant chaque passage (un prélèvement SEPA peut être confirmé tardivement ; pendant son traitement, les relances de la facture sont suspendues). Si cette synchronisation n'a pas réussi depuis plus de 24 heures, aucune relance ne part pour l'entreprise concernée (les messages attendent) et le dirigeant est alerté une fois par jour.

Les tests n'appellent jamais Stripe (fausse passerelle, webhooks signés localement). Un essai réel en mode test Stripe (compte connecté, paiement par carte de test, réception du webhook) reste à faire hors de cet environnement, où api.stripe.com n'est pas joignable.

## Paiements détectés : banque et logiciel de facturation

Les deux connexions sont en lecture seule et se font depuis **Réglages**.

- **Compte bancaire (Bridge)** : renseigner `BRIDGE_CLIENT_ID` et `BRIDGE_CLIENT_SECRET`, et autoriser le domaine du site comme adresse de retour dans le tableau de bord Bridge. Sans ces clés, la connexion n'est pas proposée. Un virement qui désigne clairement une facture (numéro et montant exact, ou numéro et nom du client pour un acompte) est noté tout seul et la relance s'arrête. Dans le doute, le dirigeant choisit sur la page « Virements à confirmer », et les factures concernées attendent sa réponse. Les mouvements sans rapport avec une facture ne sont jamais enregistrés.
- **Pennylane** : chaque entreprise colle son propre jeton, limité à la lecture des factures clients (`customer_invoices:readonly`) et des clients (`customers:readonly`). Les factures et les règlements sont relus à chaque passage.
- **Sécurité des relances** : si une source connectée n'a pas été lue depuis 24 heures (48 pour la banque), les relances de l'entreprise attendent et le dirigeant est prévenu.
- Les jetons sont chiffrés avec une clé tirée de `AUTH_SECRET` : le changer oblige à reconnecter Pennylane et MySendingBox.

## SMS et courrier recommandé

- **SMS** : `SMS_TRANSPORT="brevo"`, avec des crédits SMS chez Brevo. L'entreprise les active dans ses réglages. Un SMS suit une relance restée sans effet, du lundi au vendredi de 10 h à 18 h hors jours fériés, un par semaine et par téléphone, 50 par période de 30 jours et par entreprise.
- **Recommandé** : chaque entreprise colle sa clé MySendingBox et paie ses lettres chez eux. Le prix est affiché avant l'envoi et rien ne part sans confirmation. Une clé `test_…` ne poste rien. Les preuves de dépôt et de réception rejoignent le dossier. Sans clé, la lettre se télécharge en PDF.

## Accès partagé

Depuis **Réglages → Accès**, le dirigeant invite un collègue (suit les factures, sans décider) ou un comptable (consultation). L'invitation vaut 7 jours et ne sert qu'à l'adresse invitée. Une même personne peut suivre plusieurs entreprises.

Les tests n'appellent jamais Bridge, Pennylane, Brevo ni MySendingBox. Ces connexions suivent leur documentation : un essai avec de vrais comptes reste à faire avant les pilotes.

## Commissaire de justice et procédures

- **Commissaires partenaires** : la liste est gérée par Créancia, jamais versionnée. Copier `config/commissaires.exemple.json` en `config/commissaires.json` (ignoré par git), le remplir, puis `npm run commissaires -- config/commissaires.json`. Les commissaires absents du fichier sont désactivés. Chaque entreprise choisit le sien dans les réglages, et peut en choisir un autre pour un dossier : entre commerçants, il doit exercer dans le ressort de la cour d'appel du débiteur.
- **Dossier** : depuis une facture prête (procédure sans juge, injonction de payer), « Préparer le dossier » montre les blocages, les avertissements et les pièces ; le dirigeant télécharge l'archive pour la relire, coche la confirmation et envoie. Le commissaire reçoit un e-mail avec l'archive et un lien `/k/…` valable 30 jours. Les relances s'arrêtent tant que la procédure est ouverte.
- **Webhook Brevo** : déclarer l'URL `https://<domaine>/api/brevo/webhook` pour les événements `delivered`, `hardBounce`, `invalid` et `blocked` (noms à la création ; Brevo les envoie ensuite sous les noms `hard_bounce` et `invalid_email`), avec l'authentification « Bearer » et le jeton `BREVO_WEBHOOK_TOKEN`. Une relance remise devient une preuve de réception ; un rejet prévient le dirigeant.
- **BODACC** : chaque client avec SIREN est contrôlé une fois par semaine par le moteur de relances ; une ouverture de procédure collective arrête les relances et prévient le dirigeant. `CREANCIA_BODACC=off` désactive ce contrôle (tests uniquement : ne jamais le laisser en production). Les noms de champs ont été vérifiés sur de vraies réponses le 22 décembre 2026.
- **À faire valider par le juriste** : la remise d'une relance vaut-elle preuve de réception de la facture ; la mise en demeure conseillée mais non exigée avant la procédure sans juge ; le contenu de la fiche de synthèse transmise au commissaire.

## Tests

```bash
npm test            # tests unitaires et d'intégration (base creancia_test)
npm run test:e2e    # parcours dans le navigateur
```
