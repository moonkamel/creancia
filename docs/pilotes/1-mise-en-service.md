# Mise en service pour les pilotes

À suivre dans l'ordre. Les étapes 1 à 5 installent le service, l'étape 6 le contrôle, l'étape 7 l'essaie avant d'inviter une entreprise.

## 1. Serveur
- Un serveur dans l'Union européenne, avec Node 22, PostgreSQL 16 et un disque conservé entre deux déploiements (`UPLOAD_DIR` contient les factures et les preuves).
- Une adresse en https.
- Deux programmes tournent en permanence et redémarrent seuls : `npm start` (le site) et `npm run worker` (relances et e-mails reçus). Un hébergement qui n'exécute que des pages à la demande ne convient pas.
- Sauvegarde quotidienne chiffrée de la base **et** de `UPLOAD_DIR`. Faire une restauration d'essai avant le premier pilote.

## 2. Installation
```bash
npm ci
```
```bash
npx prisma migrate deploy
```
```bash
npm run db:seed
```
```bash
npm run build
```
Ne pas utiliser `npm ci --omit=dev` : le planificateur a besoin de `tsx`. Garder le dossier `src/` sur le serveur. Les variables sont décrites dans `.env.example`.

## 3. Taux de référence
Les taux sont dans `src/domain/official-rates.ts`. Deux fois par an, fin juin et fin décembre, compléter le semestre suivant puis relancer `npm run db:seed`. Le journal du planificateur prévient 15 jours avant.

**À faire maintenant** : le taux de l'intérêt légal du premier semestre 2027 n'avait pas paru au 22 décembre 2026. Sans lui, une entreprise qui n'a pas indiqué de taux de pénalité est calculée normalement (taux de la BCE + 10 points). Une entreprise qui en a indiqué un ne voit plus ses pénalités, et ses relances fermes et mises en demeure attendent.

## 4. Brevo
1. Authentifier le domaine d'envoi (SPF, DKIM, DMARC), puis renseigner `MAIL_FROM` et `BREVO_API_KEY`.
2. Créer `BREVO_WEBHOOK_TOKEN` avec `openssl rand -hex 32`.
3. Créer les deux webhooks. Remplacer le domaine et les deux secrets :
```bash
curl https://api.brevo.com/v3/webhooks -H "api-key: $BREVO_API_KEY" -H "content-type: application/json" -d '{"type":"transactional","description":"Remises et rejets","url":"https://app.exemple.fr/api/brevo/webhook","events":["delivered","hardBounce","invalid","blocked"],"auth":{"type":"bearer","token":"LE_JETON"}}'
```
```bash
curl https://api.brevo.com/v3/webhooks -H "api-key: $BREVO_API_KEY" -H "content-type: application/json" -d '{"type":"inbound","description":"Factures entrantes","url":"https://app.exemple.fr/api/brevo/entrant","events":["inboundEmailProcessed"],"domain":"factures.exemple.fr","auth":{"type":"bearer","token":"LE_JETON"}}'
```
4. Réception des factures (facultatif) : un sous-domaine réservé, différent du domaine d'envoi et vérifié chez Brevo, avec deux enregistrements MX : `inbound1.sendinblue.com.` (priorité 10) et `inbound2.sendinblue.com.` (priorité 20). Le mettre dans `INBOUND_DOMAIN`.

## 5. Stripe et commissaires
- Stripe : suivre le README. Commencer avec une clé `sk_test_…`.
- Commissaires de justice : remplir `config/commissaires.json`, puis `npm run commissaires -- config/commissaires.json`. Pour une créance entre commerçants, le commissaire doit exercer dans le ressort de la cour d'appel **du client débiteur** : prévoir un partenaire par ressort où les pilotes ont des clients. Le champ `office` s'affiche dans la liste : y mettre la ville.

## 6. Contrôle
```bash
npm run verifier
```
La commande ne modifie rien. Aucun point « BLOQUANT » ne doit rester.

## 7. Essai à blanc, avec des adresses à vous
| Essai | Résultat attendu |
|---|---|
| Se connecter, créer l'entreprise | Lien reçu en moins d'une minute, pas dans les indésirables |
| Envoyer une facture en copie à l'adresse de réception | Elle apparaît dans « Factures à vérifier » en deux minutes environ |
| Relance d'une facture en retard, vers votre adresse | Reçue ; puis « Preuve de réception » présente sur la fiche |
| Relance vers une adresse qui n'existe pas | Le dirigeant est prévenu par e-mail |
| Payer par carte de test `4242 4242 4242 4242` | Facture soldée, plus aucune relance |
| Payer par prélèvement SEPA de test | Relances suspendues, puis facture soldée à la confirmation |
| Signaler un litige depuis l'espace client | Relances arrêtées, dirigeant prévenu |
| Envoyer un dossier à un commissaire fictif (votre adresse) | E-mail, fiche jointe et archive téléchargeable |

Remettre ensuite les vraies clés Stripe, effacer l'entreprise d'essai, et relancer `npm run verifier`.

## En cas de problème
- **Tout arrêter** : arrêter `npm run worker`. Aucune relance ne part plus ; le site reste consultable.
- **Une seule entreprise** : page Relances, désactiver les relances automatiques.
- **Revenir en arrière** : redéployer la version précédente et restaurer la sauvegarde. Les migrations ne se défont pas seules.
