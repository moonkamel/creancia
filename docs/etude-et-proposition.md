# Créancia : étude du recouvrement de créances et proposition de projet

*Version du 21 décembre 2026. Note de travail, pas un avis juridique : chaque texte cité est à vérifier sur Légifrance avant de s'en servir.*

---

## 1. Le problème, en chiffres

- **Retard moyen de paiement en France : 13,4 jours** fin 2025, contre 13,3 jours en moyenne européenne. La France tournait autour de 12 jours jusqu'en 2023 (Observatoire des délais de paiement, rapport 2025).
- **Seules 48 % des grandes entreprises paient à l'heure.** Au-delà de 1 000 salariés, le retard moyen dépasse 20 jours. L'État lui-même paie en 15,9 jours en moyenne.
- **13 Md€ de trésorerie manquent aux TPE-PME**, qui en disposeraient si les paiements tardifs étaient ramenés à 60 jours (données 2024).
- **Environ 800 Md€ de crédit interentreprises**, dont près de 60 Md€ passent chaque année en pertes (Xerfi).
- **Les sanctions durcissent :** 59,1 M€ d'amendes DGCCRF pour retard de paiement en 2025, contre 35,8 M€ en 2024.
- **Défaillances record :** environ 68 500 en 2025, selon un chiffre attribué à la Banque de France et non vérifié à la source. Un impayé sur quatre serait à l'origine d'une défaillance, d'après une statistique souvent citée.

Le retard de paiement est un **transfert de trésorerie des gros vers les petits**, et la plupart des PME n'ont ni le temps, ni les outils, ni le rapport de force pour le combattre.

## 2. Ce qui existe aujourd'hui

| Famille | Exemples | Ce qu'ils font bien | Où ils s'arrêtent |
|---|---|---|---|
| **Cabinets de recouvrement amiable** | Intrum, Atradius Collections, Coface, cabinets régionaux | Volume, savoir-faire, phoning | Interviennent tard, à la commission (10 à 25 %). Méthodes souvent agressives. Aucun pouvoir de contrainte. 41 % des cabinets contrôlés par la DGCCRF étaient en anomalie. |
| **Logiciels de relance / credit management** | Upflow, Sidetrade, Leanpay, Agicap (module), Fygr, Libeo | Automatiser les relances, le suivi du poste client, le paiement en ligne | Restent dans l'amiable. Quand le client ne paie pas, on exporte un PDF et on passe le relais à un humain. |
| **Plateformes de mise en relation** | Gcollect, comparateurs de cabinets | Orienter vers un prestataire | Pas de valeur sur le dossier lui-même |
| **Voie judiciaire / commissaires de justice** | Injonction de payer, référé-provision, petites créances (≤ 5 000 €) | Seule voie vers un titre exécutoire | Lent (plusieurs mois pour une injonction de payer), coûteux, peu numérisé, perçu comme « la guerre » |
| **Assurance-crédit / affacturage** | Allianz Trade, Coface, Atradius, factors bancaires | Transférer le risque, avancer la trésorerie | Cher, sélectif, réservé aux créances de qualité |

**La faille commune :** chacun traite **un maillon** (relance, OU cabinet, OU juge, OU financement). Le dossier passe de main en main et perd des semaines à chaque passage. Les preuves sont reconstituées après coup, et le débiteur subit une expérience hostile qui détruit la relation commerciale.

## 3. Le cadre juridique en vigueur (France)

### 3.1 Les délais et pénalités, que les entreprises appliquent rarement
- **Délais légaux B2B** (art. L441-10 et L441-11 C. com.) : 30 jours par défaut, 60 jours maximum à compter de la date de facture, ou 45 jours fin de mois si c'est convenu.
- **Pénalités de retard dues de plein droit, sans rappel** : au minimum 3 fois le taux d'intérêt légal. À défaut de clause, c'est le taux BCE majoré de 10 points.
- **Indemnité forfaitaire de 40 €** par facture impayée (D441-5 C. com.), plus les frais réels justifiés au-delà.
- → **La plupart des PME n'osent pas réclamer ces pénalités.** Calculées et ajoutées automatiquement, elles servent de levier, ou de monnaie d'échange dans une négociation.

### 3.2 Le recouvrement amiable pour le compte d'autrui (L124-1 et R124-1 et suivants CPCE)
- Mandat écrit, compte dédié aux fonds encaissés, lettre au débiteur avec des mentions obligatoires, reversement des fonds encadré.
- **Interdit :** mettre à la charge du débiteur des frais non prévus par la loi (pratique commerciale trompeuse), laisser croire à une procédure forcée, harceler (art. 222-16 du code pénal pour les appels malveillants).
- RGPD : minimisation des données, durées de conservation, information du débiteur, droit d'opposition.

### 3.3 Les voies vers un **titre exécutoire** (ce qui permet de saisir)
1. **Injonction de payer** (tribunal judiciaire ou de commerce) : procédure sur requête, plusieurs semaines à plusieurs mois.
2. **Procédure simplifiée des petites créances** (L125-1 CPCE) : par commissaire de justice, jusqu'à **5 000 €**, si le débiteur **accepte**. Depuis 2026, elle exclut les factures entre commerçants.
3. 🆕 **Procédure de recouvrement des créances commerciales incontestées** (loi n° 2026-307 du 23 avril 2026, art. **L126-1 à L126-6 CPCE**, décret d'application annoncé au 20 octobre 2026, entrée en vigueur **au plus tard le 31 décembre 2026**) :
   - porte sur les créances **facturées entre commerçants**, **sans plafond de montant** ;
   - le commissaire de justice signifie un **commandement de payer** qui laisse **un mois** au débiteur ;
   - **une contestation** dans ce délai met fin à la procédure (le créancier peut toujours aller en justice) ;
   - **sans paiement ni contestation**, le commissaire dresse un **procès-verbal de non-contestation**, au plus tôt 8 jours après la fin du délai, que le **greffe du tribunal de commerce rend exécutoire** ;
   - le débiteur peut ensuite faire opposition selon le droit commun ; les frais seraient à la charge du débiteur défaillant (à confirmer dans le décret).
   - → **Un titre exécutoire sans juge en environ 6 semaines pour une facture B2B non contestée.** C'est la rupture du moment.

### 3.4 La facturation électronique obligatoire
- Depuis le **1er septembre 2026**, toutes les entreprises doivent pouvoir **recevoir** des factures électroniques via une **plateforme agréée** (101 plateformes listées par la DGFiP en janvier 2026). L'émission s'étend aux PME et TPE au **1er septembre 2027**.
- Chaque facture porte des **statuts de cycle de vie normalisés** (déposée, reçue, refusée… encaissée).
- → Pour la première fois, il existe une **trace horodatée et opposable** de la réception d'une facture et de l'absence de refus. C'est exactement ce qu'il faut pour prouver qu'une créance est **incontestée**.

### 3.5 Au niveau européen
- La directive 2011/7/UE reste en vigueur. Le **règlement « retards de paiement »** (proposition de 2023, plafond à 30 jours) est **toujours en négociation** : le Parlement a voté en avril 2024, le Conseil n'a pas encore arrêté sa position. Il faut s'y préparer sans en dépendre.
- Pour les débiteurs étrangers de l'UE : injonction de payer européenne et règlement des petits litiges.

### 3.6 IA et automatisation
- Les relances générées par IA restent soumises aux mêmes interdits (pas d'intimidation, pas de fausse apparence judiciaire). L'AI Act impose la transparence quand on interagit avec un agent IA. Un scoring de débiteurs personnes physiques relève du RGPD (art. 22 : pas de décision entièrement automatisée produisant un effet juridique sans garanties).

## 4. La thèse

> **Trois réformes viennent de se croiser, et personne ne les a encore assemblées :**
> 1. la **facture électronique** rend la créance **traçable et prouvable** dès son émission ;
> 2. la **procédure L126** transforme une créance B2B **non contestée** en **titre exécutoire sans juge** ;
> 3. l'**IA** permet de personnaliser et de traiter des milliers de dossiers sans armée de chargés de recouvrement.
>
> **La révolution, ce n'est pas de mieux relancer. C'est de supprimer le temps mort entre « facture en retard » et « titre exécutoire », en construisant le dossier de preuve dès l'émission de la facture.**

## 5. Proposition de projet : Créancia

### 5.1 La promesse
**« De la facture au titre exécutoire, sans rupture, et en préservant la relation client. »**
Une plateforme unique qui couvre tout le cycle (prévention, amiable, procédure, exécution) pour toute entreprise, quel que soit son secteur, en s'appuyant sur ses données de facturation.

### 5.2 Le parcours
```
 Émission ──► Prévention ──► Amiable intelligent ──► Aiguillage juridique ──► Titre & exécution
 (facture)    (J-10 à J0)     (J+1 à J+30)            (automatique)            (réseau CJ)
```

1. **Connexion en 5 minutes** à la plateforme agréée de facturation électronique, au logiciel comptable ou ERP (Pennylane, Sage, Cegid, Odoo, QuickBooks…) et à la banque (open banking, rapprochement automatique des paiements).
2. **Dossier de preuve automatique**, constitué dès l'émission : bon de commande, CGV acceptées, preuve de livraison ou de service, statut « reçue » de la facture électronique sans refus, historique des échanges. Chaque élément est horodaté, et l'état « prêt pour le titre » est connu à tout moment.
3. **Prévention :** score de risque par client (comportement de paiement, signaux publics comme BODACC, procédures collectives et retards observés dans le réseau), rappel aimable avant échéance, et lien de paiement intégré (carte, virement instantané, prélèvement, paiement fractionné).
4. **Amiable intelligent :** scénarios adaptés au secteur et au profil du débiteur (canal, ton, moment), rédigés par l'IA et conformes au CPCE. Un **portail débiteur** permet de payer, de proposer un échéancier ou de **signaler un litige en un clic**. Les **pénalités légales et l'indemnité de 40 €** sont calculées automatiquement et peuvent servir de levier (« réglez avant le 15 et nous renonçons aux pénalités »).
5. **Aiguillage juridique automatique**, quand l'amiable échoue :
   - facture B2B entre commerçants **non contestée** → **procédure L126** : le dossier est transmis par API à un commissaire de justice partenaire, qui signifie le commandement ; sans réponse, procès-verbal de non-contestation puis titre ;
   - débiteur non commerçant et créance ≤ 5 000 € → **procédure L125-1** (petites créances) ;
   - créance **contestée** → traitement du litige d'abord (médiation, avoir, preuve), puis **injonction de payer** ou avocat partenaire si c'est justifié ;
   - débiteur dans l'UE → injonction de payer européenne ;
   - débiteur en procédure collective → **déclaration de créance automatique** au mandataire, dans le délai de 2 mois.
6. **Exécution et suivi :** saisie-attribution sur compte par le commissaire de justice, suivi en temps réel, reversement direct au créancier.

### 5.3 Ce qui est vraiment nouveau
- **La preuve se construit avant le litige**, pas après. C'est la clé de la procédure L126.
- **Le litige est traité comme une donnée, pas comme un échec :** un litige détecté tôt devient un avoir, une correction ou un geste commercial. Il sort du flux, ce qui évite de gaspiller une procédure.
- **Un effet réseau :** plus il y a d'entreprises connectées, mieux on connaît le comportement de paiement de chaque débiteur. On peut alors proposer un « baromètre payeur » de type Observatoire, ou des alertes avant même d'accepter une commande.
- **Une expérience débiteur respectueuse :** aucune menace, des options claires. On récupère plus, et le client reste client.

### 5.4 Modèle économique (hypothèses à valider)
- **Abonnement SaaS** (prévention + amiable), par paliers selon le nombre de factures. Une offre gratuite d'entrée sert l'acquisition.
- **Commission au succès** sur les dossiers en procédure, ou forfait par titre obtenu, nettement sous les 15 à 25 % des cabinets.
- **Frais de procédure** répercutés quand la loi les met à la charge du débiteur (L126, pénalités, indemnité de 40 €).
- Plus tard : **financement** des créances « prêtes pour le titre » (affacturage ciblé ou garantie, avec un partenaire), données de risque, marque blanche pour banques et experts-comptables.

### 5.5 Garde-fous réglementaires (dès la conception)
- **Ne pas manier les fonds** au départ : les paiements vont directement sur le compte du créancier, via un prestataire de services de paiement partenaire. Cela évite le compte dédié R124-2 et les questions d'agrément de paiement. Si on fait de l'amiable pour compte d'autrui, on respecte R124-1 et suivants (mandat, mentions obligatoires).
- **Ne jamais se substituer au commissaire de justice** : on lui apporte un dossier complet et structuré, et il garde la main sur les actes.
- **RGPD et AI Act :** registre de traitements, analyse d'impact (AIPD) pour le scoring, humain dans la boucle pour toute décision lourde, transparence sur l'IA côté débiteur.
- **Pas de frais indus réclamés au débiteur** : seulement ce que la loi autorise, sinon c'est une pratique commerciale trompeuse.

### 5.6 Feuille de route indicative
| Phase | Contenu | Objectif |
|---|---|---|
| **0. Validation** (4 à 6 semaines) | 20 à 30 entretiens (PME, DAF, experts-comptables, commissaires de justice). Vérification juridique de L126 et du décret. 2 à 3 commissaires de justice partenaires. | Confirmer la douleur, le prix et la faisabilité L126 |
| **1. MVP** (3 mois) | Import des factures (comptable et plateforme agréée), relances IA, portail débiteur + paiement, calcul des pénalités, dossier de preuve, envoi manuel vers un commissaire de justice | 10 clients pilotes |
| **2. Aiguillage juridique** (3 mois) | Routage automatique L126 / L125-1 / injonction de payer, API commissaires de justice, suivi des procédures, déclarations de créance | Premiers titres obtenus, mesure du délai et du taux de recouvrement |
| **3. Réseau** | Scoring mutualisé, intégrations natives, canal experts-comptables, financement | Passage à l'échelle |

### 5.7 Indicateurs de succès
- **Délai moyen jusqu'à l'encaissement** (DSO) chez les clients : −30 %.
- **Taux de recouvrement** des créances confiées : supérieur à 85 %.
- **Délai entre échéance et titre exécutoire** pour les créances B2B non contestées : moins de 60 jours.
- **Part des clients débiteurs conservés** après un recouvrement réussi.

### 5.8 Risques
- **Adoption de L126 :** le décret, les frais et l'usage réel par les greffes sont encore à confirmer. Il faut un plan B (injonction de payer dématérialisée).
- **Dépendance aux commissaires de justice :** il faut un réseau de partenaires, ou un partenariat avec la Chambre nationale.
- **Contestations de mauvaise foi :** un « je conteste » suffit à arrêter L126. Le dossier de preuve sert alors à aller vite en injonction de payer.
- **Concurrence :** les éditeurs de relance (Upflow, Sidetrade…) et les plateformes agréées peuvent bouger. L'avantage vient de l'intégration juridique de bout en bout et du réseau.

---

## Sources
- [Banque de France, rapport de l'Observatoire des délais de paiement 2025](https://www.banque-france.fr/fr/publications-et-statistiques/publications/rapport-de-lobservatoire-des-delais-de-paiement-2025)
- [TPE Actu, 13 Md€ manquent aux TPE-PME](https://tpeactu.fr/2026/09/26/retards-paiement-13-milliards-tpe-pme-grandes-entreprises/)
- [Légifrance, art. L126-1 à L126-6 CPCE](https://www.legifrance.gouv.fr/codes/id/LEGIARTI000053935734/2026-04-25)
- [Légifrance, art. L125-1 CPCE](https://legifrance.gouv.fr/codes/article_lc/LEGIARTI000053936531/2026-09-08)
- [Sénat, proposition de loi sur les créances commerciales incontestées](https://www.senat.fr/leg/ppl25-289.html)
- [Chambre nationale des commissaires de justice, décret du 20 octobre 2026](https://commissaire-justice.fr/actualites/recouvrement-des-creances-commerciales-incontestees-decret-dapplication-du-20-octobre-2026/)
- [LLA Avocats, loi du 23 avril 2026](https://www.lla-avocats.fr/publications/droit-affaires/loi-23-avril-2026-recouvrement-creances-commerciales/)
- [Novlaw, titre sans juge entre commerçants](https://novlaw.fr/ressource/recouvrement-creances-commerciales-incontestees-decret-2026)
- [Kohen Avocats, procédure déjudiciarisée](https://kohenavocats.fr/2026/08/13/recouvrement-creances-commerciales-incontestees-procedure-dejudiciarisee-loi-23-avril-2026/)
- [DGCCRF, règles du recouvrement amiable](https://www.economie.gouv.fr/dgccrf/les-fiches-pratiques-et-les-faq/recouvrement-amiable-de-creances-les-regles-connaitre)
- [Ministère de l'Économie, facturation électronique](https://economie.gouv.fr/tout-savoir-sur-la-facturation-electronique-pour-les-entreprises)
- [Journal du Net, facturation électronique au 1er septembre 2026](https://www.journaldunet.com/magazine/1550155-etes-vous-pret-pour-la-facturation-electronique-ce-1er-septembre-2026/)
- [Tiime, impact de la facture électronique sur la trésorerie](https://blog.tiime.fr/facturation-electronique-tresorerie-impact-2026)
- [LatePayClaim, état du règlement européen sur les retards de paiement](https://latepayclaim.com/blog/eu-late-payment-regulation-2026)
- [Xerfi, le marché du recouvrement](https://www.xerfi.com/presentationetude/Le-marche-du-recouvrement_ABF115)
- [Plateya, guide des cabinets de recouvrement 2026](https://www.plateya.fr/blog/detail/cabinets-de-recouvrement-de-creances-guide-complet-2026-plateya)
