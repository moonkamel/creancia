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
npm run db:seed          # taux de référence : à renseigner dans prisma/seed.ts
npm run dev
```

## Relances automatiques

Les relances partent d'un planificateur distinct du serveur web, à lancer à côté de `npm start` (ou de `npm run dev`) :

```bash
npm run worker   # un passage par heure, de 7 h à 19 h, heure de Paris (pg-boss, même base PostgreSQL)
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
2. Dans le tableau de bord Stripe, créer un webhook **Connect** vers `https://<votre-domaine>/api/stripe/webhook` avec les événements `checkout.session.completed`, `checkout.session.async_payment_succeeded` et `account.updated`, puis renseigner son secret dans `STRIPE_WEBHOOK_SECRET`.
3. Chaque entreprise connecte son compte depuis **Réglages → Paiement en ligne**.

Le planificateur relit aussi chez Stripe les paiements des 21 derniers jours avant chaque passage (un prélèvement SEPA peut être confirmé tardivement ; pendant son traitement, les relances de la facture sont suspendues). Si cette synchronisation n'a pas réussi depuis plus de 24 heures, aucune relance ne part pour l'entreprise concernée (les messages attendent) et le dirigeant est alerté une fois par jour.

Les tests n'appellent jamais Stripe (fausse passerelle, webhooks signés localement). Un essai réel en mode test Stripe (compte connecté, paiement par carte de test, réception du webhook) reste à faire hors de cet environnement, où api.stripe.com n'est pas joignable.

## Tests

```bash
npm test            # tests unitaires et d'intégration (base creancia_test)
npm run test:e2e    # parcours dans le navigateur
```
