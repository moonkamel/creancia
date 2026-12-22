# Mise en service pour les pilotes

À suivre dans l'ordre. Les étapes 1 à 5 installent le service, l'étape 6 le contrôle, l'étape 7 l'essaie avant d'inviter une entreprise.

## 1. Serveur OVHcloud
1. Dans l'espace client OVHcloud, commander un **VPS** avec **Ubuntu 24.04**, 8 Go de mémoire (4 Go au minimum) et un centre de données **en France**. Ajouter votre clé SSH à la commande. Vérifier que la sauvegarde automatique est incluse, sinon la prendre.
2. Noter l'adresse IP du serveur. Dans la zone DNS du domaine, créer un enregistrement **A** `app` vers cette adresse. Ne créer un **AAAA** que si vous y mettez l'adresse IPv6 exacte du serveur.
3. Avoir sous la main la clé d'API Brevo et l'adresse d'expédition (étape 4).

Un « hébergement web » OVHcloud ne convient pas : le planificateur doit tourner en permanence.

## 2. Installation
Se connecter au serveur (l'utilisateur est `ubuntu`) :
```bash
ssh ubuntu@ADRESSE_IP
```
Récupérer le logiciel, une fois la version à installer fusionnée dans `main` :
```bash
sudo install -d -o ubuntu /opt/creancia && git clone https://github.com/moonkamel/creancia.git /opt/creancia
```
Si le dépôt devient privé : créer une clé sur le serveur (`ssh-keygen -t ed25519`), l'ajouter dans *Settings › Deploy keys* du dépôt GitHub, sans droit d'écriture, et utiliser l'adresse `git@github.com:moonkamel/creancia.git`.
Installer. Le script pose ses questions, crée les secrets, ouvre le pare-feu, démarre tout et lance le contrôle :
```bash
sudo bash /opt/creancia/deploy/installer.sh
```
Copier aussitôt `BACKUP_PASSPHRASE` dans un gestionnaire de mots de passe :
```bash
sudo grep BACKUP_PASSPHRASE /opt/creancia/.env
```

### Au quotidien
| Besoin | Commande (dans `/opt/creancia`) |
|---|---|
| Installer une nouvelle version | `sudo bash deploy/mettre-a-jour.sh` |
| Contrôler | `sudo bash deploy/commande.sh verifier` |
| Voir le journal | `sudo bash deploy/commande.sh journal` |
| Stopper toutes les relances | `sudo bash deploy/commande.sh arreter-relances` |
| Sauvegarder maintenant | `sudo bash deploy/sauvegarder.sh` |
| Restaurer | `sudo bash deploy/restaurer.sh sauvegardes/<fichier>` |

Pour changer un réglage : `sudo nano .env`, puis relancer `sudo bash deploy/installer.sh`, qui garde les données.

### Sauvegardes
Chaque nuit à 2 h 30, heure du serveur, une archive chiffrée (base, pièces, réglages) est écrite dans `sauvegardes/` et gardée 14 jours. Elle est **sur le même serveur** : la sauvegarde du VPS par OVHcloud est donc indispensable, ou une copie ailleurs. Pour cette copie : installer `rclone`, le configurer pour le compte root (`sudo rclone config`) vers un stockage objet OVHcloud, puis renseigner `BACKUP_REMOTE` dans `.env`.

Sur un nouveau serveur, installer d'abord, copier l'archive, puis :
```bash
sudo PHRASE='ANCIENNE_PHRASE' bash deploy/restaurer.sh /chemin/creancia-….tar.gpg
```
Faire une restauration d'essai avant le premier pilote.

## 3. Taux de référence
Les taux sont dans `src/domain/official-rates.ts`. Deux fois par an, fin juin et fin décembre, compléter le semestre suivant puis publier la nouvelle version (`deploy/mettre-a-jour.sh` enregistre les taux). Le journal du planificateur prévient 15 jours avant.

**À faire maintenant** : le taux de l'intérêt légal du premier semestre 2027 n'avait pas paru au 22 décembre 2026. Sans lui, une entreprise qui n'a pas indiqué de taux de pénalité est calculée normalement (taux de la BCE + 10 points). Une entreprise qui en a indiqué un ne voit plus ses pénalités, et ses relances fermes et mises en demeure attendent.

## 4. Brevo
1. Authentifier le domaine d'envoi (SPF, DKIM, DMARC), puis renseigner `MAIL_FROM` et `BREVO_API_KEY`.
2. Relever `BREVO_WEBHOOK_TOKEN`, créé par l'installation, dans `/opt/creancia/.env`.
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
- Commissaires de justice : sur le serveur, remplir `config/commissaires.json` d'après l'exemple, puis `sudo bash deploy/commande.sh commissaires config/commissaires.json`. Pour une créance entre commerçants, le commissaire doit exercer dans le ressort de la cour d'appel **du client débiteur** : prévoir un partenaire par ressort où les pilotes ont des clients. Le champ `office` s'affiche dans la liste : y mettre la ville.

### Connexions facultatives
Chacune peut attendre. Sans elle, le logiciel fonctionne et le dirigeant note les paiements à la main.
- **Banque (Bridge)** : demander un devis et un compte d'essai. Le prix n'est pas public : il pèse sur votre abonnement, à obtenir **avant** d'ouvrir cette fonction à tous. Mettre `BRIDGE_CLIENT_ID` et `BRIDGE_CLIENT_SECRET` dans `.env`, et autoriser l'adresse du site comme adresse de retour chez Bridge.
- **SMS (Brevo)** : acheter des crédits SMS, puis mettre `SMS_TRANSPORT='brevo'` dans `.env`. Les SMS sont à votre charge, 50 par mois et par entreprise au plus.
- **Pennylane et MySendingBox** : rien à régler sur le serveur. Chaque entreprise colle sa clé dans ses réglages, et paie ses lettres directement.

## 6. Contrôle
```bash
sudo bash deploy/commande.sh verifier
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
| Connecter une banque d'essai Bridge, puis un virement portant le numéro d'une facture | Facture soldée dans l'heure, plus aucune relance |
| Connecter un compte d'essai Pennylane | Factures et clients repris ; une facture réglée là-bas est soldée ici |
| Activer les SMS, deux jours après une relance vers votre mobile | Un seul SMS, dont le lien ouvre l'espace du client |
| Recommandé avec une clé `test_…` | Prix affiché, « Essai, non posté » sur la fiche |
| Inviter une autre adresse comme comptable | Elle voit les factures, sans aucun bouton d'action |
| Envoyer un dossier à un commissaire fictif (votre adresse) | E-mail, fiche jointe et archive téléchargeable |

Remettre ensuite les vraies clés Stripe, effacer l'entreprise d'essai, et relancer le contrôle.

## En cas de problème
- **Tout arrêter** : `sudo bash deploy/commande.sh arreter-relances`. Aucune relance ne part plus ; le site reste consultable.
- **Une seule entreprise** : page Relances, désactiver les relances automatiques.
- **Revenir en arrière** : restaurer la sauvegarde faite juste avant la mise à jour, après avoir remis la version précédente du logiciel. Les migrations ne se défont pas seules.
