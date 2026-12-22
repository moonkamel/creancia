# Créancia : points à faire valider par un juriste

Créancia est un logiciel. L'entreprise créancière relance elle-même ses clients, en son nom ; elle encaisse sur son propre compte. Pour les suites, elle transmet un dossier à un commissaire de justice.

Ce document décrit ce que fait le logiciel aujourd'hui et pose une question par point. Les textes ont été relevés par recherche le 22 décembre 2026 ; ceux de Légifrance n'ont pas pu être lus en entier et sont à vérifier à la source.

## A. À trancher avant tout pilote

**1. Statut de l'éditeur.** Le logiciel rédige et envoie les relances au nom de l'entreprise, qui valide les modèles, et n'encaisse rien pour elle.
*Question :* cette activité échappe-t-elle au régime du recouvrement amiable pour le compte d'autrui (art. R124-1 et suivants du code des procédures civiles d'exécution) ? Sinon, que changer ?

**2. Procédure sans juge entre commerçants.** Art. L126-1 à L126-6 du même code (loi n° 2026-307 du 23 avril 2026), décret n° 2026-967 du 20 octobre 2026, arrêté du 9 décembre 2026. D'après les sources consultées, elle s'applique depuis le 19 décembre 2026. Le logiciel la propose si :
- la facture est échue et non réglée ;
- le créancier et le débiteur sont déclarés commerçants ;
- la facture n'a jamais été contestée ;
- la réception est prouvée ;
- le débiteur n'est pas en procédure collective.

*Questions :*
- Ces conditions sont-elles justes et suffisantes ? La réception prouvée est notre exigence, pas celle du texte : faut-il la garder ?
- Une facture contestée, puis dont le litige est résolu, peut-elle revenir vers cette procédure ? Le logiciel l'exclut quand le client a contesté depuis son espace, pas quand le dirigeant lève une contestation qu'il avait notée lui-même.
- Les pénalités et l'indemnité de 40 € peuvent-elles figurer dans le commandement ?
- Un échange ou un paiement en ligne en cours empêche-t-il de lancer la procédure ?

**3. Preuve de réception.** Quand le prestataire d'e-mail confirme la remise d'une relance, le logiciel l'enregistre comme preuve de réception de la facture.
*Question :* cette valeur est-elle défendable ? Faut-il joindre la facture à la relance, ou exiger une lettre recommandée ?

**4. Mise en demeure.** Elle est conseillée, jamais exigée, avant d'envoyer le dossier au commissaire.
*Question :* faut-il l'exiger pour l'une des trois procédures ? Un e-mail suffit-il ?

**5. Modèles de messages.** Cinq messages : rappel avant l'échéance, constat de retard, relance, relance ferme, mise en demeure. L'intelligence artificielle peut reformuler le corps ; les montants, l'IBAN et les mentions légales sont écrits par le programme. Une mention signale l'usage de l'IA. Toute mise en demeure est validée par le dirigeant.
*Question :* les textes conviennent-ils, en particulier la mise en demeure et l'annonce des pénalités ? Les textes à relire sont dans l'application, page Relances.

## B. Calcul des sommes

**6. Pénalités de retard** (art. L441-10 du code de commerce). Sans clause : taux de la BCE en vigueur au 1er janvier ou au 1er juillet, plus 10 points. Avec clause : taux de la clause, avec un plancher de trois fois le taux légal. Intérêts simples sur 365 jours, dès le lendemain de l'échéance, sur le solde après chaque paiement.
*Question :* pour un retard à cheval sur deux semestres, le logiciel change de taux à chaque semestre. Est-ce la bonne lecture ?

**7. Indemnité forfaitaire de 40 €** (art. D441-5). Une par facture en retard. Non réclamée à un débiteur non commerçant.
*Question :* faut-il l'appliquer aux autres professionnels, par exemple une profession libérale ou une association ?

**8. Petites créances** (art. L125-1), jusqu'à 5 000 €. Proposée seulement si l'une des parties n'est pas commerçante.
*Question :* le plafond de 5 000 € se calcule ici avec pénalités et indemnité : est-ce exact ?

**9. Statut de commerçant.** Il est déduit de la forme juridique ou demandé au dirigeant.
*Question :* comment traiter les sociétés d'exercice libéral et les sociétés civiles ?

**10. Prescription.** Cinq ans après l'échéance, sans tenir compte des interruptions (reconnaissance de dette, paiement partiel).
*Question :* faut-il des délais plus courts selon l'activité, par exemple le transport ?

## C. Espace du client et procédures collectives

**11. Échéancier.** De 2 à 6 mensualités, accepté automatiquement jusqu'à la limite choisie par le dirigeant. Une mensualité impayée depuis plus de 5 jours le rompt et les relances reprennent.
*Question :* l'acceptation en ligne vaut-elle reconnaissance de dette ? Quelle mention ajouter ?

**12. Procédure collective.** Le logiciel surveille le BODACC, arrête les relances et rappelle le délai de déclaration de deux mois.
*Question :* faut-il prévoir le délai de quatre mois des créanciers hors de France métropolitaine ?

**13. Fiche de synthèse du dossier.** Elle cite les articles applicables et liste les pièces. Un exemplaire se télécharge depuis la page du dossier.
*Question :* que manque-t-il à un commissaire de justice pour agir sans vous rappeler ?

**14. SMS de relance.** Deux à six jours après une relance par e-mail restée sans effet, un SMS nomme l'entreprise et la facture, avec un lien vers l'espace du client. Du lundi au vendredi, de 10 h à 18 h, hors jours fériés, un par semaine au plus. Il s'agit du mobile professionnel que l'entreprise a saisi.
*Question :* ce rythme et ce contenu conviennent-ils ? Que faire si le numéro est personnel ?

**15. Mise en demeure en recommandé.** Le dirigeant relit la lettre, voit le prix et confirme. Un prestataire l'imprime et la poste ; la preuve de dépôt et l'avis de réception rejoignent le dossier. Un pli non réclamé est signalé comme retourné.
*Questions :* le texte de la lettre suffit-il, sans signature manuscrite ? Un pli refusé ou non réclamé vaut-il mise en demeure ?

**16. Virements reconnus automatiquement.** Un virement est affecté seul à une facture quand son libellé et son montant la désignent sans ambiguïté. Le dirigeant peut l'annuler.
*Question :* faut-il une règle particulière quand le client a plusieurs factures en retard (imputation des paiements, art. 1342-10 du code civil) ?

## D. Documents à rédiger
Conditions générales d'utilisation, contrat de sous-traitance des données (art. 28 du RGPD), politique de confidentialité, information des débiteurs, mentions légales. Le logiciel n'affiche aujourd'hui aucune de ces pages.
