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

## Tests

```bash
npm test            # tests unitaires et d'intégration (base creancia_test)
npm run test:e2e    # parcours dans le navigateur
```
