# Grimorium — validation de la refonte

Le site reste statique et fonctionne sans compilation. En local, ouvrir [l’accueil](http://localhost:8080/#dashboard). Si un ancien style est encore en cache, recharger une fois avec **Ctrl + F5**.

**Local ne veut pas dire données de test.** Le serveur HTTP local utilise le projet Firebase configuré dans l’application. Pour essayer les écritures, choisir une aventure de test : une réponse, un rappel ou un jet est une vraie action. Aucun changement de règle n’est nécessaire pour examiner le rendu.

## Parcours à vérifier

| Où | À essayer | Résultat attendu |
| --- | --- | --- |
| Navigation | Replier le volet latéral, puis essayer sur téléphone | Chaque page autorisée a son propre accès. Sur mobile, faire défiler la barre du bas horizontalement. L’index donne une seconde façon de naviguer, sans rubrique réservée à « Plus ». |
| Accueil MJ | Choisir le groupe en haut de l’illustration ou cliquer sur un jour marqué dans le calendrier | La mission, les participants et la préparation suivent la séance. S’il y a deux points sous la date, cliquer à nouveau pour passer au créneau suivant. Les groupes sans date restent disponibles dans le sélecteur. |
| À la table | Basculer entre portraits et liste, ouvrir une fiche puis revenir | La sélection reste dans cet onglet. Un rechargement reprend la prochaine séance, mais conserve le choix portraits/liste pour ce compte et cette aventure sur l’appareil. |
| Formats d’image | Comparer une mission illustrée par un panorama et une mission illustrée par un portrait, puis un groupe de deux et un groupe de six | Le bandeau garde la même hauteur avec une affiche ou un paysage. Dans une carte large, le portrait et les jauges sont côte à côte. Une image absente laisse les informations accessibles. |
| [Compagnie (MJ)](http://localhost:8080/#dashboard/compagnie) | Taper « / », chercher par personnage, compte, mission ou classe puis choisir un groupe | Une ligne par personnage, même si plusieurs missions le concernent. Les noms de groupe filtrent le registre ; l’en-tête du groupe donne accès à la table, à la Trame et à la date. La commande « Groupes » replie le répertoire. |
| Registre → aperçu → fiche | Chercher un personnage dans un groupe, trier par niveau, utiliser les flèches dans l’aperçu puis ouvrir la fiche et faire Retour | Les flèches suivent les résultats dans l’ordre choisi. Retour retrouve le groupe, le tri et la recherche sans détour par la fiche favorite. Un lien vers Combat prime sur l’onglet précédemment utilisé. |
| Accueil joueur | Ouvrir le calendrier sur mobile, choisir sa séance, puis regarder « Mes fiches », « Groupes » et « Bastion » | Sur un petit écran, la réponse de présence est au-dessus des portraits. Les actions de groupe, les messages et les chantiers restent accessibles dans leurs onglets dédiés. |
| Mes fiches → Groupes | Utiliser un personnage inscrit, un délégué et deux personnages libres | Les missions de chaque fiche sont réunies. Les groupes rejoints passent en premier ; « Quitter » n’apparaît que pour son propre compte. Avec deux fiches libres, « Rejoindre » ouvre le choix sur place, « Annuler » ne modifie rien. |
| Tableau de bord → Bastion | Recevoir une publication, puis une réponse seule, marquer le mur comme lu | Le chiffre indique les publications non lues. Une simple pastille signale une activité sans chiffre. Seuls « Tout marquer comme lu » ou la consultation du mur complet acquittent celui-ci. |
| Mouvements du Bastion | Après une première visite, recevoir une cotisation ou un dépôt et ouvrir l’onglet | Les mouvements récents du Bastion sélectionné sont distincts du mur commun. Leur pastille s’efface à la consultation de l’onglet, sur cet appareil, pour ce compte et cette aventure. |
| Vue joueur | Changer de compte dans l’aperçu puis le quitter | L’accueil simule les groupes et la version partagée de ce joueur, sans notes privées ni édition. Cette vue n’usurpe pas son compte et ne simule pas les droits des autres pages. |
| Préparer | Cocher une tâche, ajouter une note, choisir la scène, ouvrir la table | La scène s’ouvre pour le MJ sans déplacer les joueurs. Les tâches, la note et le choix de scène sont propres à cette séance. |
| Présences | Répondre côté joueur, puis regarder les destinataires de la relance côté MJ | « Présent », « Absent » et « Incertain » sont trois réponses. Seuls les comptes restés sans réponse sont relancés, hors émetteur. Une semaine type n’est pas une confirmation. |
| Point de reprise | Partager, retoucher le brouillon, puis mettre à jour ou masquer | Seuls le résumé et l’objectif publiés s’affichent au groupe. Une modification de la composition du groupe ne republie rien : vérifier les destinataires et mettre à jour ou masquer le partage. |
| Agenda → Séances | Suivre le lien depuis un groupe, puis changer de séance | La sélection suit le groupe, la date et le créneau. Les disponibilités et la planification restent accessibles. Seuls les destinataires et les MJ peuvent consulter le résumé partagé. |
| [Personnage](http://localhost:8080/#characters) | Depuis l’aperçu, cliquer sur un équipement, un sort ou une note, puis essayer « / » et les flèches du clavier | Le résultat ouvre la bonne rubrique et le bon détail. Les jets sont réservés à la table virtuelle. |
| Identité | Cliquer sur le niveau, puis sur les calculs des PV, PM, CA ou de la bourse | Les panneaux ne déplacent pas les onglets. Un clic extérieur ou Échap les ferme. La flèche du bandeau bascule entre la version normale et compacte. |
| Caractéristiques | Depuis le journal, ouvrir « Ajuster », modifier une caractéristique puis consulter le profil | Le modificateur du bandeau et le graphique reflètent la valeur avec équipement. Le journal reste en place pendant la répartition. |
| Builds | Sous le nom, renommer un build, le dupliquer, l'activer, le supprimer puis annuler | Le portrait et les valeurs suivent le build. Une erreur de sauvegarde laisse la sélection précédente. |
| Aperçu et inventaire | Comparer un équipement porté, sa ligne dans l'inventaire et son détail dans Combat | L'origine des modificateurs, les bonus et les traits sont visibles avant le clic. « À préparer » disparaît quand il n'y a rien à faire. |
| Journal | Modifier le titre et le texte d'une note puis changer d'onglet. Commencer une quête et consulter une autre fiche | La note s'enregistre sans modale. Le brouillon de quête reste en mémoire sur la bonne fiche pendant la session. Une note dont l'enregistrement a échoué est récupérable en revenant dans le journal. |
| Relations | Sélectionner un PNJ, renseigner l'avis, choisir une étiquette puis saisir une note | Le point de vue du personnage est distinct de celui du PNJ. Les informations réservées au MJ ne sont pas proposées au joueur. |
| Profil | Déplacer le portrait dans la galerie de Joueurs, ouvrir le profil et modifier la biographie | Le portrait garde sa place dans la séquence. Le texte peut être modifié dans la fiche. |
| Sorts | Filtrer par activation, coût et catégorie, puis composer un sort à plusieurs runes | L'aperçu du coût et les effets suivent les réglages de l'aventure. Les icônes choisies par le joueur sont prioritaires. |
| Bourse | En aventure de test, ajouter un montant décimal, corriger la date, chercher son motif et annuler | L'historique et le solde de la fiche concordent. Un mouvement plus récent bloque l'annulation d'une ancienne opération. |
| Fiche en direct | Attribuer une fiche à un compte sans personnage, modifier ses PV et son or pendant la saisie du nom, puis retirer le dernier accès | La fiche apparaît sur place. Les jauges changent sans déplacer le curseur. L’état vide revient une seule fois après le retrait. |
| Personnage délégué | Alterner « Noms complets » et « Abréger » ; choisir « Qui joue ? » | Les noms complets restent choisis après rechargement. Le relais indique qui joue, sans changer les permissions. |
| Joueurs | Filtrer la galerie par groupe de mission, puis enlever le filtre | Le filtre limite les portraits au groupe sélectionné, sans regrouper les personnages par compte. |
| Trame et Bastion | Changer de chapitre ou de rubrique dans « Aperçu » | Le panneau présente la sélection. Les actions mènent aux détails et les autres onglets restent accessibles. |
| [Table virtuelle](http://localhost:8080/#vtt) | Ouvrir Scènes et le journal ; sélectionner un pion, puis un autre | Le pupitre apparaît au bas de la carte, sans réduire la surface de jeu. Le rail reste disponible. |
| Table · Actions | Choisir le sort avant la cible puis tester l’ordre inverse, ouvrir les détails, annuler la visée | La palette reste dans la carte. Les détails ne lancent rien ; le retour restaure la recherche et la catégorie. |
| Table · Dés | Changer de personnage contrôlé, choisir Force, vérifier puis lancer | Aucun jet au premier clic. Le journal signale « Toi » sur le jet du compte, y compris en délégation. |
| Table · Outils | R puis sélectionner deux cases, V pour revenir ; espace + glisser pour se déplacer, 0 pour cadrer | Mesurer montre la distance sans déplacer de pion. Le zoom, la caméra et la grille (G) sont locaux. |
| Table · Mini-fiche | Ouvrir avec C, cliquer sur l’XP ou le niveau. Corriger, puis valider avec Entrée ou annuler avec Échap | Le MJ, le propriétaire et les délégataires peuvent modifier la valeur. Une correction de niveau n’enlève pas d’XP. |
| Table · Placer | Glisser un pion de deux cases jusqu’au bord de la carte. Annuler puis recommencer | Le portrait indique la position finale et son emprise. Le dépôt seul change la scène. |
| Table · Déplacements | En combat, combiner flèches et clic, puis annuler. Survoler un autre pion | L’origine du déplacement reste correcte. Le survol d’une cible ne déplace ni le pion ni la portée de son point de départ. |
| Table · Fin de tour | Utiliser le bouton du pupitre ou une pression brève sur Espace, puis répéter | Le signal est visible sur les deux écrans et reste réversible. Il ne fait pas avancer le combat. |

Pour le contrôle visuel, essayer le thème jour et le thème nuit, la navigation repliée, une largeur de tablette et le téléphone en paysage. Vérifier également l’accueil sans groupe et une aventure avec plusieurs séances.

## Données et mise en ligne

- **Dans le navigateur** : préparation par aventure, compte et séance ; brouillon par aventure, compte et groupe. Ces données ne font pas partie de la sauvegarde de campagne. Effacer les données du navigateur les supprime. Ne pas utiliser un profil de navigateur partagé pour les notes confidentielles.
- **Dans l’aventure** : les réponses réutilisent les disponibilités de l’agenda. Les relances ciblées utilisent les notifications de séance et respectent les préférences de réception. Le relais ajoute uniquement `controlRelayUid` sur la fiche. Aucune migration des fiches n’est requise.
- **Avant publication** : comparer les [règles locales](firestore-rules.md) aux règles déployées. Le partage du point de reprise utilise `sessionBriefs`. Pour la table, vérifier aussi les repères privés, la fin de tour et les anciens pions délégués. Voir la [liste des quatre modifications et les vérifications à deux comptes](vtt-pack-2026-12.md). Le déploiement du site ne met pas à jour Firestore.
- Un partage écrit ensemble le document du groupe et son index dans `agenda_session/next.briefRefs`. L’index ne contient pas le texte. À l’ouverture, le résumé attend la confirmation du serveur, même hors connexion. Les versions partagées actives sont incluses dans l’export de campagne. Masquer vide le document partagé et ses destinataires, sans supprimer le brouillon local.

## Contrôles de code

À la racine du dépôt, sous PowerShell :

```powershell
$env:TZ = 'Europe/Paris'
npm.cmd run lint -- --max-warnings 0
node tools/css-vars.mjs --strict --fallbacks
node tools/css-tokens.mjs --strict
node --test
git diff --check
```

Les essais avec données simulées contrôlent les parcours et les écritures demandées par le client, pas les permissions d’un projet Firebase déployé.
