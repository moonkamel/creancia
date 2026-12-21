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

## Tests

```bash
npm test            # tests unitaires et d'intégration (base creancia_test)
npm run test:e2e    # parcours dans le navigateur
```
