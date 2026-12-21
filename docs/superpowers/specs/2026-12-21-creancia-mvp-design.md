# Créancia : conception du MVP (logiciel)

*21 décembre 2026. Prolonge `docs/etude-et-proposition.md`. Les décisions marquées **[choix Claude]** sont à valider ou corriger.*

## 1. Intention

Les TPE françaises perdent de la trésorerie, et parfois leur survie, à cause des factures payées en retard ou jamais payées. Leurs dirigeants n'ont pas le temps de relancer, n'osent pas réclamer les pénalités, et quand l'amiable échoue, elles abandonnent ou paient un cabinet cher et lent.

Créancia est un **logiciel que l'entreprise utilise elle-même**. Il transforme chaque facture émise en **créance prête à être recouvrée** :
- il relance en son nom, avec le bon ton ;
- il laisse le client payer ou signaler un problème en un clic ;
- quand rien ne bouge, il remet à un commissaire de justice un **dossier complet**, orienté vers la bonne procédure. En priorité, la nouvelle procédure sans juge des articles L126-1 et suivants du code des procédures civiles d'exécution, pour les factures B2B non contestées.

**Pourquoi maintenant :** trois nouveautés arrivent en même temps. La procédure L126 entre en vigueur au plus tard le 31 décembre 2026. Toutes les entreprises doivent pouvoir recevoir des factures électroniques depuis le 1er septembre 2026. Et l'IA permet de rédiger des relances personnalisées à grande échelle.

## 2. Approches envisagées

| Approche | Avantages | Inconvénients | Décision |
|---|---|---|---|
| **Logiciel utilisé par l'entreprise**, commissaires de justice en partenaires | Pas de manipulation de fonds, pas de mandat de recouvrement pour autrui (les règles R124-1 et suivants ne s'appliquent pas : l'entreprise relance pour son propre compte), coût marginal faible, passage à l'échelle | Revenu par client plus faible, l'entreprise reste aux commandes | ✅ **Choisie par l'utilisateur** |
| Opérateur de recouvrement (cabinet nouvelle génération) | Revenu par dossier élevé | Mandat, compte dédié, conformité lourde, besoin de personnel | Écartée |

Pour la manière de se brancher aux données de facturation **[choix Claude]** :
- **A. Imports simples + un connecteur comptable pour commencer** (CSV/Excel, dépôt de factures PDF ou Factur-X, **transfert par e-mail à une adresse dédiée**, API Pennylane). ✅ C'est le plus rapide pour atteindre des pilotes. Les TPE facturent souvent avec Word, Excel ou de petits outils (Tiime, Abby, Indy, Henrri…), d'où l'importance du dépôt de PDF et du transfert par e-mail. Pennylane couvre celles qui passent par un expert-comptable équipé.
- B. Connexion directe aux plateformes agréées de facturation électronique. C'est la cible à terme (données de cycle de vie de la facture), mais il y a plus de 100 plateformes avec des API hétérogènes. Ce sera la phase 2, en commençant par une ou deux plateformes.
- C. Module intégré à un logiciel comptable. Distribution forte, mais on dépend d'un tiers et l'expérience est bridée. Écartée pour le MVP.

## 3. Objectifs, non-objectifs, anti-objectifs

**Objectifs du MVP**
1. Importer les factures clients et suivre leur statut jusqu'au paiement.
2. Relancer automatiquement, au nom de l'entreprise, avec des messages rédigés par l'IA et conformes au droit.
3. Calculer et afficher les pénalités de retard et l'indemnité forfaitaire de 40 €.
4. Offrir au débiteur un espace pour payer, demander un échéancier ou signaler un litige.
5. Constituer un dossier de preuve par facture, avec un indicateur « prêt pour la procédure ».
6. Proposer la bonne procédure (L126, L125-1, injonction de payer, déclaration de créance) et produire le dossier à transmettre au commissaire de justice.
7. Mesurer le délai de paiement (DSO), le taux de recouvrement et le délai entre échéance et titre exécutoire.

**Non-objectifs (v1)**
- Encaisser des fonds pour le compte du client : les paiements vont directement sur son compte.
- **Débiteurs particuliers (B2C).** Le code de la consommation et le surendettement imposent d'autres règles, et ni l'indemnité de 40 € ni les pénalités B2B ne s'y appliquent. **[choix Claude]** Pour la v1, les débiteurs sont des entreprises. Les associations, professions libérales et autres non-commerçants sont admis, ce qui ouvre la procédure L125-1.
- Connexion par API aux commissaires de justice : le MVP produit un dossier exportable et l'envoie par e-mail au partenaire.
- Relances par téléphone ou SMS, application mobile, international, financement des factures, scoring mutualisé entre clients.

**Anti-objectifs (ce qui serait un échec, même si tout « marche »)**
- **Relancer une facture déjà payée.**
- Un message qui intimide, imite un acte judiciaire, ou réclame des frais que la loi n'autorise pas (pratique commerciale trompeuse, voire harcèlement).
- Lancer la procédure L126 sur une facture **contestée**.
- Dégrader la relation entre l'entreprise et son client : le ton par défaut est courtois.
- Laisser l'IA envoyer un message que personne n'a jamais validé : un humain valide chaque modèle de scénario.

## 4. Utilisateurs
- **Créancier : le dirigeant de TPE** (moins de 10 salariés, choix de l'utilisateur). Il gère ses factures lui-même, entre deux rendez-vous, souvent depuis son téléphone. Il n'a ni le temps ni l'envie d'apprendre un outil de « credit management ». Ce qu'il en tire pour le produit :
  - **pilote automatique par défaut** : une fois les factures importées, Créancia relance sans qu'il ait à intervenir. Il est seulement sollicité pour ce qui l'exige (mise en demeure, litige, échéancier hors limites, procédure) ;
  - **un seul utilisateur** par entreprise en v1, plus une invitation possible de l'expert-comptable en lecture seule ;
  - **mise en route en moins de 5 minutes** jusqu'à la première relance programmée ;
  - **interface web responsive, pensée pour le mobile** : les validations se font en un geste depuis l'e-mail ou le téléphone ;
  - **un récapitulatif par e-mail chaque semaine** (« 2 300 € encaissés grâce aux relances, 1 action à valider ») plutôt qu'un tableau de bord à consulter ;
  - aucun jargon dans l'interface : « Votre client ne répond plus, on peut obtenir un ordre de payer sans procès » plutôt que « L126-1 CPCE ».
- **Débiteur** (le client qui doit de l'argent) : il ne crée pas de compte et accède à son espace par un lien sécurisé.
- **Commissaire de justice partenaire** : il reçoit le dossier (v1 : e-mail + archive ZIP/PDF).
- **Expert-comptable** (v1.1) : accès à plusieurs entreprises clientes, canal de distribution.

## 5. Le produit, écran par écran

### 5.1 Démarrage
- Inscription, saisie du SIREN, préremplissage via l'API Sirene de l'INSEE (raison sociale, adresse, forme juridique, inscription au RCS).
- Paramètres : conditions de paiement, taux des pénalités prévu dans les CGV (sinon taux légal par défaut), ton souhaité, signature, adresse d'envoi des relances (domaine de l'entreprise si possible, avec vérification d'authentification de l'e-mail).
- Connexion du paiement : compte Stripe Connect de l'entreprise, carte et prélèvement SEPA, plus le RIB pour les virements.
- Import des factures : CSV/Excel avec correspondance des colonnes, dépôt de PDF ou Factur-X avec extraction automatique relue par l'utilisateur, **transfert par e-mail** (chaque entreprise a une adresse du type `factures+atelier-vert@creancia.fr` ; il suffit de mettre cette adresse en copie lors de l'envoi d'une facture), ou connexion Pennylane.
- **Parcours de démarrage pour TPE**, en 4 étapes et moins de 5 minutes : SIREN → déposer ou transférer ses factures en cours → choisir le ton (cordial / neutre / ferme) → activer le pilote automatique. Le paiement en ligne (Stripe) et le domaine d'envoi peuvent être configurés plus tard ; d'ici là, les relances indiquent le RIB.

### 5.2 Tableau de bord
```
┌──────────────────────────────────────────────────────────────┐
│ À encaisser : 84 200 €   En retard : 31 450 €   DSO : 52 j   │
├──────────────────────────────────────────────────────────────┤
│ ● 12 à venir  ● 9 en relance  ● 2 en litige  ● 3 « prêtes »   │
├──────────────────────────────────────────────────────────────┤
│ Client          Facture  Montant  Retard  Étape       Preuve │
│ Dupont BTP      F-1043   4 800 €  +38 j   Relance 3   ●●●○   │
│ Studio Néon     F-1011  12 300 €  +52 j   ▶ L126 prêt ●●●●   │
│ Assoc. Lumen    F-0998   1 900 €  +41 j   ▶ L125-1    ●●●○   │
└──────────────────────────────────────────────────────────────┘
```

### 5.3 Fiche facture
- Échéancier des événements : émise, envoyée, vue, relances, réponses, paiements.
- Montant dû = principal + pénalités calculées au jour près + indemnité de 40 €, avec un interrupteur « réclamer / renoncer ».
- **Dossier de preuve** : liste de pièces, chacune *présente*, *manquante* ou *non applicable*. On peut ajouter une pièce par dépôt de fichier.
- **Procédure recommandée**, avec la raison en clair (« Votre client est commerçant, la facture n'a pas été contestée et a été reçue → procédure sans juge L126 »), puis le bouton **« Préparer le dossier pour le commissaire de justice »**.

### 5.4 Relances
- Un **scénario** est une suite d'étapes, par exemple : J-5 rappel aimable, J+1 constat, J+8 relance, J+15 relance ferme avec pénalités, J+30 mise en demeure. Le scénario par défaut est modifiable, et chaque client peut avoir le sien.
- Pour chaque étape, l'IA rédige le message à partir d'un **modèle validé** par l'entreprise, personnalisé selon l'historique, le montant et le ton. Garde-fous :
  - mentions obligatoires injectées par le code, pas par l'IA ;
  - liste de formulations interdites, vérifiée après rédaction (huissier, saisie imminente, poursuites pénales, frais non prévus…) ;
  - au-delà d'un seuil (mise en demeure, ou montant au-dessus de X €), le message attend la validation d'un humain.
- **Avant chaque envoi**, on vérifie que le statut de paiement est à jour : synchronisation Pennylane et Stripe datant de moins de 24 h. Sinon l'envoi est reporté, et l'utilisateur est alerté.
- Les relances s'arrêtent automatiquement dès qu'il y a un paiement (total ou partiel), un litige, un échéancier accepté ou une pause manuelle.

### 5.5 Espace débiteur (lien sécurisé dans chaque relance)
```
┌─────────────────────────────────────────────┐
│  Studio Néon doit 12 300 € à Atelier Vert    │
│  Facture F-1011 — échue le 04/11/2026  [PDF] │
│                                             │
│  [ Payer maintenant ]  carte · SEPA · virement│
│  [ Proposer un échéancier ]                 │
│  [ Signaler un problème sur cette facture ] │
└─────────────────────────────────────────────┘
```
- **Payer** : Stripe Checkout sur le compte de l'entreprise, ou affichage du RIB avec une référence de virement.
- **Échéancier** : le débiteur propose un plan dans les limites fixées par l'entreprise (par exemple 3 mensualités au plus). Accepté automatiquement dans ces limites, sinon soumis à l'entreprise.
- **Litige** : motif (non livré, non conforme, déjà payé, montant erroné, autre), commentaire et pièces. La facture passe en **contestée**, les relances s'arrêtent, l'entreprise est notifiée, et la procédure L126 devient impossible.
- Le débiteur est informé que les messages sont générés avec l'aide d'une IA (règlement européen sur l'IA).

### 5.6 Moteur d'orientation juridique
Règles explicites, versionnées et testées, sans IA :

```
si débiteur en procédure collective (BODACC)       → Déclaration de créance (délai : 2 mois après publication)
sinon si facture contestée                         → Traiter le litige ; ensuite injonction de payer si justifié
sinon si créancier ET débiteur commerçants         → L126 (créance commerciale incontestée)
       ET facture reçue sans refus
sinon si montant total ≤ 5 000 €                    → L125-1 (petites créances)
       ET pas une facture entre commerçants
sinon                                              → Injonction de payer
```
- **Preuve de « reçue sans refus » en v1** (sans connexion aux plateformes agréées) : statut de la plateforme agréée importé à la main ou par fichier, accusé de remise de l'e-mail, consultations datées de l'espace débiteur, et absence de litige signalé. **[choix Claude]** Si aucune de ces preuves n'existe, la procédure L126 est affichée comme « à confirmer » et non comme « prête ».
- « Commerçant » est déterminé par l'API Sirene (inscription au RCS, activité commerciale). En cas de doute, l'utilisateur confirme.
- Alerte de prescription (5 ans en commercial, art. L110-4 C. com.).
- Les conditions préalables propres à chaque procédure (par exemple une mise en demeure envoyée) sont vérifiées par le dossier de preuve.

### 5.7 Dossier pour le commissaire de justice
Une archive contenant :
- une **fiche de synthèse** (parties, SIREN, créance, décompte détaillé, procédure visée, chronologie) ;
- les pièces numérotées (facture, bon de commande, CGV, preuve de livraison, relances, mise en demeure, preuve de réception) ;
- le décompte en CSV.

Envoi par e-mail au partenaire choisi. Le suivi (commandement signifié, procès-verbal de non-contestation, titre obtenu, saisie) est saisi à la main en v1.

## 6. Règles métier à coder (à faire valider par un juriste)
- **Pénalités** (art. L441-10 C. com.) : taux des CGV, au moins 3 fois le taux d'intérêt légal. Sans clause : taux directeur de la BCE + 10 points, celui en vigueur au 1er janvier ou au 1er juillet. Elles courent dès le lendemain de l'échéance, sans rappel préalable. Les taux sont stockés dans une table historisée.
- **Indemnité forfaitaire de 40 €** par facture (D441-5), entre professionnels seulement.
- **Délais légaux** : 60 jours à compter de la facture, ou 45 jours fin de mois, au maximum. Le logiciel signale les conditions de paiement qui dépassent la loi.
- **Débiteur non commerçant** (association, profession libérale) : les pénalités dépendent du contrat. Afficher seulement ce qui est contractuellement prévu.

## 7. Architecture technique [choix Claude]
- **Langage et application :** TypeScript, Next.js (application de l'entreprise + espace débiteur), monorepo.
- **Base de données :** PostgreSQL, accès typé avec Prisma, données séparées par entreprise.
- **Tâches planifiées :** file de travaux sur PostgreSQL (pg-boss) pour les relances, les synchronisations et les recalculs.
- **IA :** API Claude pour la rédaction des relances et l'extraction des factures PDF. Les règles juridiques et les montants ne passent jamais par l'IA.
- **Paiement :** Stripe Connect. L'argent va sur le compte de l'entreprise ; Créancia ne le détient jamais.
- **E-mails :** prestataire européen d'envoi transactionnel (par exemple Brevo), avec suivi des ouvertures et des rebonds.
- **Données externes :** API Sirene de l'INSEE ; BODACC (données ouvertes de la DILA) pour les procédures collectives.
- **Hébergement :** en France ou dans l'UE (par exemple Scaleway), sauvegardes chiffrées.
- **Sécurité et RGPD :** journal d'audit de chaque action (utile aussi comme preuve), liens débiteur signés et limités dans le temps, registre des traitements, durées de conservation, analyse d'impact (AIPD) avant tout scoring.

## 8. Modèle de données (essentiel)
`Organisation` · `Utilisateur` · `Client(débiteur, SIREN, type)` · `Facture(montant, échéance, statut, contestée)` · `Paiement` · `Scénario`/`ÉtapeScénario` · `Message(canal, contenu, statut, validé_par)` · `Litige` · `Échéancier` · `PiècePreuve(type, fichier, source, horodatage)` · `Procédure(type, statut, commissaire)` · `TauxRéférence(période, taux)` · `ÉvénementAudit`.

## 9. Tests et qualité
- Le moteur d'orientation juridique et le calcul des pénalités sont couverts par des tests unitaires exhaustifs, avec cas limites : 5 000 € tout juste, paiement partiel, changement de semestre, facture contestée puis litige résolu.
- Test de bout en bout du parcours : import, relance, paiement Stripe en mode test, arrêt des relances.
- Test « aucune relance sur une facture payée », exécuté à chaque déploiement.
- Revue juridique des modèles de messages et des règles avant la sortie aux pilotes.

## 10. Petites décisions prises [choix Claude]
- Interface en français uniquement en v1.
- Pas de facturation de Créancia dans le MVP : les pilotes sont gratuits, la tarification vient après.
- Validation par le dirigeant obligatoire pour toute mise en demeure et tout message sur une facture de plus de 5 000 € (seuil réglable). La validation se fait en un geste depuis l'e-mail de notification. Sans réponse sous 3 jours, l'étape est reportée, jamais envoyée d'office.
- Liste des commissaires de justice partenaires gérée par Créancia, chaque entreprise choisit le sien.

## 11. Laissé à l'appréciation de l'équipe qui construit
- Bibliothèque d'interface et design.
- Format exact de l'archive et de la fiche de synthèse.
- Choix précis du prestataire d'e-mail et de l'hébergeur, parmi les critères ci-dessus.

## 12. Décisions de l'utilisateur
- Modèle : logiciel utilisé par l'entreprise, commissaires de justice partenaires (pas d'opérateur de recouvrement).
- Premier utilisateur : le dirigeant de TPE.

## 13. Questions ouvertes
- Aucune qui bloque la construction. À vérifier par un juriste avant les pilotes : le texte définitif de L126-1 à L126-6 et de son décret (frais, point de départ du délai d'un mois, forme du commandement), et les modèles de relance et de mise en demeure.
