# Forge de runes : créer un sort et régler son coût

## Pour les joueurs

La nouvelle forge s’ouvre pour un **nouveau sort runique** dans Personnage → Sorts. Les sorts classiques et les anciennes compositions restent modifiables dans leur version. Il n’y a pas de conversion en masse.

**Passer un ancien sort en V2.** Ouvre le sort, puis utilise **Passer en V2** en haut de la composition. Vérifie le nouvel effet et le prix avant d’enregistrer. Si aucun équivalent direct n’existe, l’éditeur te laisse choisir la recette. **Retour à l’original** reste disponible jusqu’à l’enregistrement. Celui-ci remplace le sort sans en créer un second. Pour un joueur, la conversion d’un sort validé le retire du deck et le renvoie au MJ. Les sorts du mode classique ne sont pas convertis.

1. Nomme le sort et choisis le noyau. Frapper, Soigner, Protéger, Affaiblir, Déplacer, Viser une zone, Zone libre, Enchanter et Invoquer sont des points de départ. **Explorer les combinaisons** montre aussi les recettes à plusieurs runes. Choisir une recette la place dans l’éditeur, sans l’enregistrer.
2. Sous **Composition**, choisis l’effet voulu si plusieurs lectures sont possibles. Un choix n’applique jamais automatiquement les autres effets proposés. Un modificateur n’apparaît que s’il peut agir. Par exemple, Durée n’allonge ni une frappe immédiate ni un état consommé au premier coup. Concentration seule ne sert à éclairer qu’avec un noyau lumineux.
3. Pour remplacer une rune, sélectionne-la dans la composition puis choisis sa remplaçante, même si tous les emplacements sont pris. Les flèches permettent d’annuler et de rétablir les modifications.
4. Dans **Effets du sort**, règle la caractéristique, l’état, les cibles ou le déclencheur selon la recette. Les formules de la nouvelle forge sont calculées pour le joueur. Le MJ peut les ajuster. Indique aussi la portée, la recharge et l’objet consommé s’il y en a un.

- Utilise **Comparer à cette version** avant de modifier la recette. Sur mobile, la comparaison se trouve dans **En jeu**. La référence reste dans cette fenêtre, sans créer de copie du sort.
- Déplace le seuil **Au moins** pour mesurer la probabilité d’atteindre une valeur. La comparaison garde le même objectif quand tu changes la formule. Il n’y a pas de jet de dé dans l’éditeur.

**Exemple.** Pour atteindre 13 dégâts avec `2d8+1`, il faut obtenir au moins 12 sur les deux dés : 15 possibilités sur 64, soit 23,4 %. Avec `3d8+1`, on passe à 68,4 %. C’est la probabilité *si le coup touche*, hors critique et résistances. Elle ne tient pas compte de la CA. Pour les soins, l’aperçu ne connaît pas les PV manquants de la cible. Une formule libre que l’éditeur ne sait pas évaluer reste affichée sans probabilité inventée.

## À quoi sert chaque choix ?

À barème égal, avec un noyau à 2 PM, une rune à 2 PM, une frappe de base de `1d8+1` et sans réduction de coût :

| Composition | Pour 6 PM | Quand la choisir |
| --- | --- | --- |
| Puissance ×2 | `3d8+1`, 14,5 dégâts en moyenne si tu touches | Finir une cible maintenant. |
| Puissance + Protection → Drain personnel | `2d8+1`, moyenne 10. Soin pour toi : 50 % des PV retirés, calculé sur 9 au maximum. | Rester au contact. Sur 12 PV retirés, le soin vaut 4, pas 6. |
| Les mêmes runes → Transfusion | Même frappe, même soin, pour l’autre allié auquel il manque le plus de PV dans un rayon de 3 cases autour de toi. | Soutenir un allié en continuant à attaquer. Aucun bénéficiaire admissible ? Pas de soin. |
| Les mêmes runes → Frappe défensive | Même frappe, +1 CA pendant 2 tours sur toi si tu touches, sans cumul de ce bonus. | Prévenir les prochains coups quand tu n’as pas encore perdu de PV. |
| Puissance + Affliction → Lacération | Même frappe, −1 CA sur la cible pendant 2 tours. | Faciliter plusieurs touches du groupe. |

**Marqué reste un état d’Affliction.** Avec le réglage par défaut, la cible fait une sauvegarde de Dextérité. Si elle rate, les attaques contre elle ont l’avantage et la première touche ajoute `2d6` puis consomme la marque. Un raté qui inflige la moitié des dégâts ne consomme pas la marque et n’ajoute pas ses dés. Lacération modifie la CA, sans donner ce bonus. L’ancienne rune Écho ne pose pas de marque. Elle n’est plus proposée, tout comme Sacrifice : les PV se choisissent comme ressource, sans payer un emplacement de rune.

### Poser un terrain avec Amplification

Après **Amplification**, choisis **Zone libre** au lieu de **Frapper en zone** ou **Soigner**. La première rune couvre trois cases en ligne. À la deuxième, choisis la forme. Tu peux la tourner avec **R** sur la table avant de valider.

| Effet | Recette | Ce qui se passe sur la table |
| --- | --- | --- |
| Zone libre | Amplification | Marquage temporaire. Le MJ arbitre son effet ; rien ne bloque le passage. |
| Mur | Amplification + Protection | Les cases deviennent infranchissables et opaques pour le brouillard dynamique. Aucun bonus de CA. La pose exige des cases libres. |
| Sol à état | Amplification + Affliction | Tous les occupants, y compris les alliés et le lanceur, font une sauvegarde. Sur un échec, le malus s’applique tant qu’ils restent dans la zone. |
| Dôme béni | Amplification + Enchantement | Tous les occupants, lanceur et ennemis compris, bénéficient du même état sans sauvegarde, sauf immunité. Sortir du dôme ou le voir expirer fait perdre le bonus. |

Le tour de pose compte dans les **2 tours** de base. Chaque **Durée** ajoute 1 tour (4 au maximum). **Dispersion** permet une deuxième pose de mur, de sol ou de dôme, sans chevauchement avec la première. Mur accepte jusqu’à 2 Amplifications ; sol et dôme jusqu’à 3. Ces sorts n’infligent pas de dégâts, ne soignent pas et n’exigent pas de jet de toucher.

Le **Dôme béni** ne consomme pas de charge, contrairement au **Sanctuaire** de soin. Il transmet un seul état bénéfique continu, au rang requis par le catalogue du MJ. Par exemple, Accéléré donne son bonus de déplacement en entrant et le rend à nouveau si l’on revient. Deux dômes identiques ne doublent pas ce bonus. Un enchantement personnel du même nom conserve sa propre durée. Amplification agrandit la zone, sans renforcer l’état ni changer l’élément des attaques. Pour renforcer directement un allié, choisis **Enchanter** avec les mêmes runes.

Le sol utilise la sauvegarde de l’état : **DD 11**, puis +1 par Affliction supplémentaire, jusqu’à 13. Le dé est commun à toutes les zones du même état pour ce pion et ce tour. Entrer à nouveau ne donne pas une seconde chance. Deux sols identiques n’additionnent pas leurs malus : le DD le plus élevé s’applique. Un état déjà présent sur la fiche n’est ni remplacé ni supprimé à la sortie.

- **Bourbier** : Ralenti, Force DD 11, −2 cases sur un échec avec les réglages par défaut.
- **Nappe toxique** : Empoisonné, deux Afflictions, Constitution DD 12. Désavantage aux attaques et aux tests de caractéristique, pas aux sauvegardes. Une immunité au poison protège de cet effet.
- Les états qui font perdre le tour, interdisent de bouger ou se consomment à la première touche ne sont pas proposés pour le sol.

### Contrôle et soutien

- **Vitalité + Enchantement** : Soin enchanté soigne et confère l’état choisi. **Protection + Enchantement** : choisis Armure enchantée pour augmenter la CA ou Égide enchantée pour réduire les dégâts de chaque coup.
- Ces soutiens ciblent une personne, deux avec **Dispersion**. Une seule action, un coût pour la recette complète et un seul jet : sur un 1 naturel, le coût est payé mais aucun des deux effets ne s’applique. **Durée** prolonge les effets persistants, sans répéter le soin. Les limites du don de PV s’appliquent aussi au Soin enchanté.
- **Lien seul** : Entraide donne l’avantage sur une sauvegarde choisie aux deux partenaires à 3 cases ou moins. **Protection + Lien** : le gardien prend à sa charge 30 % des dégâts, arrondis à l’inférieur, sans tomber sous 1 PV. Le pacte se rompt au-delà de 6 cases.
- **Ancrage seul** : Stabilité bloque les poussées et attractions, pas le mouvement volontaire. **Mobilité + Ancrage** prépare ton retour à la case de départ ; en ajoutant Lien, c’est un autre allié qui peut utiliser ce passage. La destination doit être libre.
- **Altération seule** : Dissipation retire un état à l’allié. Le rang requis dépend du coût de l’état. **Altération + Lien** : Renvoi retire un état que tu subis. L’ennemi le reçoit seulement s’il rate sa sauvegarde, pour la durée restante dans la limite de 2 tours. S’il résiste, tu restes libéré. Un état qui t’empêche de lancer le sort ne peut pas être renvoyé.
- **Vitalité** soigne immédiatement ou restaure la magie. En payant un soin en PV, tu donnes au maximum les PV réellement dépensés à un autre allié. Ce don est monocible et doit te laisser au moins 1 PV. Dépenser 5 PM pour rendre des PM à un autre allié en restitue au plus 4. La magie se recharge en 2 tours au minimum et ne se finance ni gratuitement ni en PV.
- **Enchantement** utilise le coût de chaque état choisi. Une rune qui ne modifie aucun des états choisis n’est pas un renfort valide. **Invocation** peut créer un esprit sans préparer de bibliothèque, ou utiliser les profils de l’aventure. Une pose exige une case libre par créature.

### Effets en attente sur la table

Un sceau a une charge et dure 3 tours, plus 2 par rune Durée. Le sort est payé à la pose. Lorsqu’une occasion se présente, **Réagir** utilise la réaction et la charge ; **Passer** laisse le sceau en place pour une autre occasion. Rester dans la même zone n’est pas y entrer à nouveau.

- Au premier rang, Piège inflige `3d6` à un ennemi et Sanctuaire soigne un allié blessé de `3d6+2` au franchissement choisi. Sursaut donne le même soin à son porteur quand la condition choisie survient. Une cible déjà sous le seuil ne le franchit pas à la pose.
- Riposte liée vise l’agresseur : `2d6` plus la moitié des PV effectivement perdus par l’allié, bonus plafonné à 8. Floraison funèbre soigne jusqu’à trois autres alliés blessés à la chute du porteur. Contagion transmet un état au voisin ennemi le plus proche, sous réserve d’une sauvegarde ratée.
- **Chance + Déclenchement** : Coup de chance garde le meilleur dé à la prochaine relance automatique sur échec. La relance ne se cumule pas. Elle expire après 2 tours, plus 2 par rune Durée.

## Pour le MJ

**Console MJ → Système de sorts → Barème des briques → Coût par paliers**. L’option est désactivée par défaut. Active-la pour comparer les tarifs avant d’enregistrer. L’objectif est de rendre une spécialisation coûteuse à haut rang, sans pénaliser les deux premiers exemplaires ni le mélange de runes.

Pour un noyau à 2 PM et une rune Puissance à 2 PM, sur une frappe de base de `1d8+1` :

| Puissance | Coût habituel | Avec paliers | Dégâts moyens si la cible est touchée | Dégâts par PM avec paliers |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 4 PM | 4 PM | 10 | 2,50 |
| 2 | 6 PM | 6 PM | 14,5 | 2,42 |
| 3 | 8 PM | 9 PM | 19 | 2,11 |
| 4 | 10 PM | 12 PM | 23,5 | 1,96 |
| 5 | 12 PM | 16 PM | 28 | 1,75 |

Le surcoût se calcule **par rune identique**, dans la ressource choisie. Chaque paire après les deux premiers rangs ajoute un demi-tarif de plus par exemplaire, arrondi vers le haut. Un coût de 3 donne ainsi 3, 3, 5, 5, 7. Le noyau ne change pas. Un tarif nul reste nul.

Pour les nouvelles recettes, le détail du coût affiche aussi les ajustements de zone, de cibles, de durée, de portée au-delà de 6 cases et de vitesse de lancement. Invoquer plusieurs créatures fait payer leurs améliorations à chacune. Une recharge choisie réduit le prix de 5 % par tour, dans la limite de 20 %. La recharge imposée pour restaurer la magie ne donne pas cette remise. Les pourcentages s’ajoutent avant l’arrondi.

- **Garder leur coût** est présélectionné. Enregistrer un nouveau barème n’écrase pas les sorts existants. Renommer, valider ou décrire un sort ne change pas son prix. Modifier les runes, le noyau ou la ressource applique le nouveau barème. Sur les recettes V2, l’effet, la portée, l’activation ou la recharge peuvent aussi modifier le prix. Revenir à la composition initiale avant d’enregistrer restaure le coût conservé.
- **Recalculer à l’enregistrement** applique les nouveaux prix aux sorts runiques concernés. Le coût imposé par le MJ reste prioritaire. Une recette modifiée entre l’aperçu et le recalcul est ignorée. Vérifie la liste après enregistrement si un autre joueur travaille sur la même fiche.
- Choisis **Inclure les objets de la boutique** seulement si tu veux aussi vérifier leurs actions. Cette opération charge le catalogue et remet le choix sur **Garder leur coût**. Les sorts classiques conservent leur coût saisi.
- Pour revenir au prix linéaire, désactive les paliers. Là aussi, choisis si tu veux recalculer les anciens prix.

## Pendant la partie

- **Chance** abaisse le seuil critique jusqu’à 17 sur le d20. **Concentration** abaisse le DD de maintien de 11 à 9, 7 puis 5. Les anciennes recettes qui dépassent ces plafonds restent ouvrables.
- **Drain** restitue 50 %, 75 % puis 100 % des dégâts effectifs dans la limite de la frappe de base, hors dés de Puissance. Le plafond est commun à toutes les cibles d’un même lancer. Un ennemi à 2 PV ne rend pas 20 PV, même si le jet indique 20.
- **Concentration + Durée** : après rupture, le bonus ou l’invocation persiste encore un tour plus un par rune Durée, tour de rupture compris.
- **Puissance + Concentration + Déclenchement** : pour les sorts compatibles, tu paies à la mise en réserve. Tu disposes de deux tours, plus deux par rune Durée, pour libérer le sort sans payer une seconde fois. L’action et l’éventuel consommable sont utilisés à la libération. Pour un bouclier réactif, clique sur le coup reçu dans le journal.
- Les combinaisons nécessitent que le MJ les ait activées. Vérifie l’effet décrit dans **En jeu**.

Pour tester les paliers, compare à niveau et équipement identiques une frappe spécialisée et une recette polyvalente. Note le nombre de tours avant épuisement de la ressource, les dégâts réellement retirés, les soins utiles et les tours gagnés par le contrôle. Une moyenne brute sur un coup ne mesure pas à elle seule l’équilibre d’une aventure.
