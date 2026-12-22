# Déroulement des pilotes

## Qui
Trois à cinq entreprises, de métiers différents, avec chacune au moins dix factures en retard. Au moins deux doivent facturer d'autres commerçants, pour essayer la procédure sans juge.

## Avant d'inviter une entreprise
- [ ] `npm run verifier` sans point bloquant, essai à blanc réussi (document 1)
- [ ] Points A du dossier juriste validés (document 2)
- [ ] Contrat, confidentialité et durées de conservation prêts (document 3)
- [ ] Un commissaire partenaire dans chaque ressort concerné
- [ ] Une personne joignable pour les pilotes, et une adresse d'aide

## Mesurer la lecture des factures
Trente factures réelles, de logiciels et de métiers variés, avec l'accord écrit de leur propriétaire. Les garder hors du dépôt.

1. Les réunir dans un dossier, avec `attendu.csv` saisi à la main :
```
fichier;numero;client;emission;echeance;montant
facture-01.pdf;F-2026-118;Garage Martin;03/11/2026;03/12/2026;1 240,00
```
Laisser l'échéance vide si elle n'est pas imprimée.
2. Lancer (les documents partent chez le prestataire d'IA, l'appel est facturé) :
```bash
npm run mesurer-lecture -- /chemin/du/dossier
```
3. Lire le résultat. Ce qui compte est l'**erreur sans avertissement** : une valeur fausse que rien ne signale. Seuils proposés : aucune sur le montant ou le numéro, et 24 factures sur 30 entièrement justes. En dessous, garder la lecture par l'IA désactivée.

## Première semaine
| Jour | Action |
|---|---|
| 1 | Import des factures avec le dirigeant, relecture des cinq modèles |
| 1 | Relances activées, seuil de validation à 0 € : chaque message passe par le dirigeant |
| 2 à 5 | Point rapide chaque jour : messages partis, réponses des clients |
| 7 | Remettre le seuil habituel si le dirigeant est à l'aise |

## Ce qu'on suit
- Argent encaissé après une relance, et délai moyen de paiement avant et après.
- Temps passé par le dirigeant chaque semaine (à lui demander).
- Relances envoyées à tort (facture déjà payée ou contestée) : objectif zéro.
- Factures corrigées à la vérification.
- Dossiers transmis, et issue.

## Quand s'arrêter
Arrêter aussitôt les relances (document 1, « En cas de problème ») si un message part à tort, si un montant est faux ou si un client signale une fuite de données. Bilan à 60 jours : une procédure sans juge demande déjà plus d'un mois.
