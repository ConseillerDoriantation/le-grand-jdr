# Table virtuelle · Vérifications avant publication

Le site est statique. **La mise en ligne du site ne publie pas les règles Firestore.** Le serveur HTTP local ordinaire utilise les données de l’aventure connectée. Ne faire les vérifications d’écriture que sur une aventure de test ou dans l’émulateur.

## Quatre points à comparer dans Firestore

Conserver une copie des règles déployées, puis comparer avec les [règles du dépôt](firestore-rules.md). Préserver les éventuels changements intervenus en parallèle. Les règles sont à publier et tester **avant** d’activer les fonctions correspondantes sur le site.

| Emplacement | Changement | Contrôle à deux comptes |
| --- | --- | --- |
| `sessionBriefs/{groupId}` | Point de reprise du tableau de bord, écrit par le MJ et lisible individuellement par ses destinataires. | Un membre non destinataire ne récupère pas le texte. |
| `vttGmPlans/{pageId}` | Repères privés du MJ stockés séparément de la scène, au plus 500 par document. | Le MJ d’une aventure premium peut en créer. Le joueur ne peut ni lire ni modifier le plan. |
| `canControlVttToken` | Accès aux champs facultatifs des anciens pions avec une valeur de repli. | Vérifier un ancien pion lié à un personnage délégué, puis retirer la délégation. |
| `vttTokens/{id}` | Vérification du contrôle malgré les champs facultatifs manquants et autorisation de `turnDoneEpoch` (entier ou `null`) dans la liste des champs modifiables. | Le joueur peut terminer et reprendre son tour, pas celui d’un tiers. |

L’édition de l’XP et du niveau réutilise les droits d’écriture de la fiche du personnage. Aucun élargissement des droits de la collection `characters` n’est requis pour cette modification.

## Parcours de jeu à vérifier

1. **Progression.** Sélectionner un personnage et ouvrir sa mini-fiche avec **C**. Cliquer sur l’XP ou « Niv. ». Entrée ou un clic ailleurs valide ; Échap annule. Le MJ, le propriétaire et un joueur délégué doivent voir la même correction. La saisie directe du niveau conserve l’XP. « Passer niveau » déduit le palier et conserve l’excédent. Vérifier aussi un changement de PV reçu pendant la saisie.
2. **Placer.** Faire glisser un PJ, un PNJ puis une créature sur une carte zoomée. Le portrait suit la grille sans emporter la ligne du catalogue. Tester une empreinte de 2 × 2 cases au bord de la scène, l’annulation par Échap, puis le dépôt. Si un autre MJ a déplacé le pion pendant le geste, il ne doit pas revenir de force sous le curseur.
3. **Déplacement.** Survoler une case, une cible puis un obstacle. Vérifier la prévisualisation de la portée, le coût et le contournement. Combiner les flèches et un clic rapide, puis annuler. Comparer les positions et le déplacement restant sur les deux écrans. Recommencer au toucher et après un changement de scène.
4. **Tour et compte à rebours.** Une pression brève sur **Espace** marque le tour terminé ou le reprend, sans passer au suivant. Espace + glisser déplace la caméra. Le temps restant est visible des deux côtés ; seul le MJ règle la durée. Tester une pause et une reprise.
5. **Retour en jeu.** Changer temporairement de page, revenir à la table, vérifier la réserve, une scène non partagée et le journal. Relancer les contrôles du [guide général](grimorium-campagne.md#contrôles-de-code) avant de publier.

## Repères mesurés en local

Sur la même scène chargée (plus de 40 pions, 72 segments de murs), les compteurs de dessin du calque des pions donnent les valeurs suivantes. La grille de prévisualisation reste indépendante.

| Geste | Avant optimisation | Après optimisation |
| --- | ---: | ---: |
| Survol de 48 destinations | 48 | 0 |
| Déplacement local validé au clic | 32 | 1 |
| Glisser sur quatre cases, 75 positions de souris | 76 | 6 |

Un survol n’écrit pas de position. Dans cet essai, le clic et le glisser-déposer validés envoient chacun une seule mise à jour de position. Ce sont des comptages de rendu locaux, pas une promesse de fréquence d’affichage.

Sur une aventure fictive de 33 personnages et 41 scènes, dans l’émulateur, le parcours à froid **tableau de bord → fiche → table hors combat**, sans ouvrir la bibliothèque ni « Placer », passe de 773 à 112 lectures estimées côté MJ et de 475 à 100 côté joueur par rapport à `8f1731f5`. Ouvrir la réserve des PJ ajoute 33 documents côté MJ dans cet exemple. `firebaseUsage.parcours()` indique les contributions par écran dans la console du navigateur. Les volumes dépendent de la campagne et de l’activité : il ne s’agit pas de la facturation Firebase.

### Contrôle en combat

Sur le même jeu de données avec un journal rempli et une séance en cours, le MJ reçoit initialement les six pions de la scène, sans lire d’emblée les 33 fiches de pions de la réserve. « Placer », un changement de round, un repos ou une réparation de liens peuvent demander cette réserve. La requête du MJ réunit alors les PJ et les autres pions de la carte partagée (35 documents, dont 2 non-PJ, sur ce jeu de test). La visite d’une autre carte ne recharge pas les 33 PJ.

Côté joueur, la scène et les pions possédés ou délégués passent par une seule écoute. Six changements de position distincts ont donné six mises à jour de pions par compte sur la carte de test. Vérifier également l’attribution d’une scène individuelle et le retour en réserve.

Un aller-retour sur une fiche conserve au plus 20 secondes les flux confirmés du journal complet, séparés par aventure, compte, rôle et canal. Le maintien s’arrête si l’onglet est masqué, si quatre changements sont observés pendant l’absence ou si la session d’aventure est fermée. Les mouvements de fenêtre du journal et les reprises depuis le cache peuvent compter dans les estimations du client sans correspondre à autant de lectures facturées.
