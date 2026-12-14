# Statistiques : lire et vérifier un bilan

Dans **Résumé**, choisir un indicateur pour suivre son évolution. Les points sont espacés par séance, pas par jour. Survoler un point ou utiliser les flèches gauche et droite pour lire les valeurs ; sur écran étroit, le curseur permet de parcourir les séances proches. Cliquer sur le point ou sur **Ouvrir la séance** pour retrouver son détail.

Les filtres d’acte, de mission, de séance, de groupe et de personnages s’appliquent aux vues de jeu. Le groupe détermine les séances retenues, les personnages déterminent les contributions retenues. Deux séances le même jour peuvent avoir des identifiants distincts.

## Un jet, plusieurs effets

- **Attaques** : une action offensive avec jet de touche compte une fois, même en zone. Elle est réussie si au moins une cible est touchée. Une touche automatique peut causer des dégâts sans ajouter de jet à la précision.
- **Autres sorts** : soins, déplacements et soutiens résolus au d20. Un sort offensif déjà compté dans les attaques ne donne pas un deuxième jet. Le nombre de sorts lancés et le nombre de d20 ne sont donc pas interchangeables.
- **Compétences** : tests de compétence et de caractéristique, artisanat et forge. Un d20 retenu après avantage ou désavantage compte pour un seul test.
- **Sauvegardes** : résistance et concentration du personnage qui effectue le jet. Une immunité ou une rupture forcée sans dé ne compte pas. Ces tests ont leur propre taux de réussite ; ils ne changent pas les taux de critiques.
- Les dés de dégâts, jets libres, simulations et jets privés du MJ ne sont pas ajoutés aux nouveaux compteurs de d20. Une annulation retire les compteurs portés par le delta de l’action. Une sauvegarde publiée séparément est un test distinct.

Exemple : un sort de zone lancé une fois touche deux adversaires et leur retire 4 et 7 PV. Le bilan affiche **1 attaque, 1 touche, 2 impacts et 11 dégâts**, soit 5,5 dégâts par impact. Les soins effectifs excluent les PV qui auraient dépassé le maximum. Le « Plus gros coup » correspond ici à **7 dégâts**. Un coup est un impact sur une seule cible, pas la somme de la zone ni le total des dégâts de la séance.

Les distinctions, les records, le détail de combat et le partage utilisent les mêmes maxima corrigés. Si les séances expliquent les dégâts, elles priment sur un ancien maximum global. Un ancien maximum supérieur reste possible si les dégâts non couverts le permettent ; faute de date certaine il est signalé sans séance. Tous les détenteurs ex æquo sont conservés. Quand une personne a égalé son propre record, le lien ouvre sa séance la plus récente à ce niveau.

## Comparer sans fausser les résultats

**Personnages → Par séance jouée** divise les compteurs par les séances où une activité est enregistrée pour le personnage. Le filtre **séances en commun** ne modifie que le face-à-face. La précision est calculée sur les tentatives, pas sur la moyenne des pourcentages par séance. Le score d’impact garde le même calibrage de campagne.

La moyenne naturelle utilise seulement les dés connus. La moyenne finale utilise les résultats connus après modificateurs, y compris les résultats nuls ou négatifs. Un tiret indique une valeur indisponible. L’histogramme nécessite les faces exactes : un nombre de jets et une somme ne permettent pas de les reconstituer.

## MVP : vérifier le classement

Dans le résumé, sélectionner un personnage, puis une mission. Les barres datées donnent accès au score de chaque séance. Déplier un axe pour lire son calcul. **Calcul du score** affiche les repères de la campagne. La recherche dans le classement ne modifie ni le rang ni les scores.

1. **Séance.** Dégâts : 1 par PV retiré. Soutien : 1 par PV ou PM rendu, plus 12 fois le maximum des trois compteurs soutien, affliction et contrôle (ils peuvent se recouper). Défense : 12 par attaque évitée, 3 par autre attaque reçue, rien pour les PV perdus. Compétences : 5 par test hors échec critique. On ne déduit pas la réussite d’un jet sans difficulté connue. L’indice de compétences est donc limité à 100. Les K.O., critiques, records, sauvegardes et émotes ne donnent pas de second bonus.
2. **Indice.** Chaque valeur est ramenée à 100 pour le repère de son axe. Les repères sont les médianes des contributions positives par personnage et par séance sur la campagne, avant les filtres de consultation. Minimums : 1, 12, 12 et 15. À moins de trois observations : 100, 60, 48 et 30. Au-delà de 100, chaque tranche supplémentaire rapporte moins : 50 % jusque 150, 25 % jusque 250, 10 % jusque 500, puis 5 %. Les indices décroissants ont les poids 100 %, 20 %, 5 % et 0 %. Les points de chaque axe sont arrondis au dixième, leur somme à l’unité.
3. **Mission et campagne.** Une mission vaut la moyenne des scores de ses séances, arrondie au dixième. Le score de campagne est la médiane des missions, arrondie à l’unité. Changer de spécialité d’une mission à l’autre ne fait pas perdre les points des autres rôles. Une séance non reliée à la trame compte séparément. Une tentative ratée peut compter pour zéro, mais une séance sans action mesurable n’ajoute pas de zéro. Les anciens cumuls sans date ne sont utilisés seuls qu’en l’absence de séances.
4. **Titre.** Il faut au moins deux scores positifs comparables. Sur plusieurs missions, un seul résultat de mission reste provisoire. Filtrer les personnages ne lève pas ce statut. En choisissant la séance ou la mission elle-même, on peut toutefois en désigner le MVP. Les premiers ex æquo partagent le titre. Dans une vue sans filtre de personnage ou de groupe, le MJ peut choisir le titulaire du périmètre et revenir au classement automatique sans changer les compteurs ni les autres choix.

Exemple : deux séances à 100 et 40 dans une mission donnent 70. Deux autres missions à 80 et 120 donnent une médiane de **80** sur les trois missions. Le nombre de séances n’augmente pas à lui seul le score.

## Contrôle du MJ

**Données** inclut les personnages masqués et distingue les compteurs de campagne des séances datées. Les anciens totaux sans date ne sont pas répartis arbitrairement. Les sauvegardes suivies depuis cette version ne sont pas inventées pour les séances antérieures. **Activité** mesure l’utilisation de l’application, pas la durée d’une partie.

Les graphiques, tris et exports utilisent les données déjà chargées. Quand le résumé historique existe, le MJ peut récupérer les nouvelles entrées du journal à l’ouverture. Les joueurs ne relisent pas le journal. Si le résumé manque, **Données → Compléter l’historique** demande confirmation avant une lecture complète du journal public, potentiellement coûteuse. Cette opération écrit le résumé dans `statsRollups/main` sans remplacer les compteurs de `stats/main`.
