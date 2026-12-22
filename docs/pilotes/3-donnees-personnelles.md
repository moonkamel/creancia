# Données personnelles : base du registre des traitements

Brouillon tiré de ce que le logiciel fait réellement. À compléter par le responsable et à faire relire. Les cases « à décider » demandent un choix de votre part.

## Rôles
- **L'entreprise pilote** est responsable des données de ses clients ; **Créancia** agit pour elle comme sous-traitant. Un contrat (art. 28 du RGPD) est nécessaire avant le premier import.
- **Créancia** est responsable des données de ses propres utilisateurs.

## Traitements
| Traitement | Données | Personnes | Durée actuelle dans le logiciel |
|---|---|---|---|
| Comptes et accès partagés | E-mail, rôle, invitations, dates de connexion | Dirigeants, collègues, comptables | Illimitée |
| Factures et relances | Nom, SIREN, e-mail, mobile, adresse postale, montants, retards, messages envoyés | Clients débiteurs | Illimitée |
| Pièces et preuves | Factures, bons, accusés de remise, pièces d'un litige | Clients, tiers cités | Illimitée |
| Factures reçues par e-mail | Expéditeur, objet, pièces PDF (le corps de l'e-mail n'est pas conservé) | Dirigeants, clients | Illimitée |
| Virements reçus | Date, montant et libellé des seuls virements rapprochés d'une facture ou à confirmer ; d'un virement écarté, il ne reste que la date, le montant et une empreinte illisible du libellé | Clients débiteurs | Illimitée |
| Logiciel de facturation | Factures, clients et règlements lus chez Pennylane ; jeton chiffré | Clients | Illimitée |
| SMS et recommandés | Mobile, adresse, texte, lettre, suivi postal ; clé MySendingBox chiffrée | Clients débiteurs | Illimitée |
| Lecture automatique | Document entier transmis au prestataire d'IA | Clients, tiers cités | Selon le contrat du prestataire |
| Rédaction des relances | Éléments de la facture transmis au prestataire d'IA | Clients | Selon le contrat du prestataire |
| Dossier transmis | Fiche, décompte, pièces | Clients débiteurs | Lien valable 30 jours, archive illimitée |
| Journal des actions | Auteur, action, date et détails utiles (numéro de facture, montant, adresse invitée, message d'erreur) | Dirigeants, collègues, comptables, clients | Illimitée |

**Aucune suppression automatique n'existe aujourd'hui**, et aucun écran ne permet de supprimer un compte ou d'exporter ses données. Pour quelques pilotes, une suppression à la main reste possible sur demande : base **et** dossier `UPLOAD_DIR/<entreprise>`.

## Destinataires
| Destinataire | Pourquoi | À vérifier avant les pilotes |
|---|---|---|
| Hébergeur | Site, base, fichiers | Localisation dans l'UE, contrat |
| Brevo | Envoi et réception des e-mails | Contrat, durée de conservation des journaux |
| Anthropic | Lecture des factures, rédaction | Contrat, durée de conservation, transfert hors UE |
| Bridge | Lecture du compte bancaire de l'entreprise ; reçoit l'e-mail du dirigeant qui le connecte | Contrat, agrément, localisation ; les autres mouvements du compte sont lus puis écartés, sans être enregistrés |
| Brevo (SMS) | Envoi des SMS | Même contrat que les e-mails, à compléter |
| MySendingBox | Impression et envoi des recommandés | Contrat passé par l'entreprise elle-même |
| Pennylane | Lecture des factures | Contrat passé par l'entreprise elle-même |
| Stripe | Paiement en ligne | Contrat ; Stripe est aussi responsable de ses propres traitements |
| Commissaire de justice choisi | Procédure | Aucun envoi sans confirmation du dirigeant |
| INSEE, BODACC | Recherche par SIREN | Seul le SIREN est envoyé |

## À décider
1. Durées de conservation. Proposition : la vie du contrat, puis 5 ans pour les factures et preuves (prescription), 30 jours pour les factures écartées, 1 an pour les e-mails reçus. À confirmer avec le juriste.
2. Lecture par l'IA : activée pour tous, ou seulement avec l'accord écrit du pilote ? Sans clé `ANTHROPIC_API_KEY`, le logiciel fonctionne sans aucune IA.
3. Besoin d'une analyse d'impact : à examiner, le traitement porte sur des impayés.
4. Contact pour les demandes d'accès et de suppression.

## Sécurité déjà en place
Accès par lien envoyé par e-mail, données séparées par entreprise, liens clients signés et limités dans le temps, journal des actions, contrôle du contenu des fichiers. **Restent à la charge de l'hébergement** : chiffrement du disque et des sauvegardes, mises à jour, accès au serveur.
