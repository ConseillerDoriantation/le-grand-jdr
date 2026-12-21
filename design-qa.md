# Navigation de Grimorium · proposition 2

**Référence et vérification visuelle**

- Proposition 2, avec le [logo de Grimorium](assets/img/grimorium-logo.png). La barre de navigation est le périmètre de comparaison, pas le contenu du Bestiaire.
- Comparaison locale à partir de données fictives : maquette à gauche, application à droite. Image de référence 887 × 1 774 px ramenée à 512 × 1 024, application à 1 440 × 1 024 pixels CSS, échelle 1. Deux extraits de 512 px, séparation de 14 px, titres de 34 px.
- État : MJ Dorian, La Chute des Dieux, Trame / Agenda / Carte épinglés, Bestiaire actif, deux notifications du Bastion. Aucun compte réel ni document de production utilisé pendant les essais.

## Findings · écarts vérifiés et corrigés

- **P2 — hiérarchie.** Le nom de l’aventure était tronqué et les dernières sections décalées d’environ 32 px au premier essai. Après réglage des marges, icônes et graisses, le titre est lisible en entier et peut passer sur deux lignes. Sur la comparaison, colonne des épinglés : 60 px pour 59 px sur la maquette ; largeur totale : 266 px pour 261 px ; centre de la ligne active à 717 px contre 707 px. Logo, séparateurs, sélection et pied de menu alignés visuellement.
- **P2 — épinglés nombreux.** Les libellés longs forçaient une largeur de 70 px dans 60 px. Les raccourcis ont maintenant un libellé court, un nom complet accessible et des dimensions stables. Avec 18 pages épinglées à 1 280 × 720, la largeur utile et celle du contenu valent toutes deux 60 px. La dernière page est atteignable sans déplacer le contenu principal.
- **P2 — écrans bas.** Les débordements de 19 px à 1 366 × 768 et de 4 px à 1 280 × 720 ont disparu avec l’espacement adaptatif. Le compte reste accessible en bas.
- Aucun écart P0, P1 ou P2 restant dans le menu testé. Deux erreurs intermittentes de MutationObserver dans le cadre de comparaison uniquement ; non reproduites dans la page de test ouverte directement. Aucun impact constaté sur les interactions.

## Implementation Checklist · contrôles effectués

- [x] Logo original de la favicon en haut de la barre, pendant le démarrage et sur les écrans de connexion et d’aventure. Contraste de jour et de nuit, focus clavier, états actif et inactif.
- [x] Ajout et retrait depuis « + », fermeture avec Échap et retour du focus, retrait par clic droit. Déplacement de Trame après Carte et conservation après rechargement. Aucun doublon, ordre de la liste d’origine restauré au retrait.
- [x] Navigation vers Agenda, badge du Bastion, changement d’aventure, barre réduite, sections repliées, liste vide volontaire, rôle joueur sans Console MJ et pages désactivées. Navigation mobile conservée à 390 × 844.
- [x] Tests automatisés : 2 023 réussis dont trois dédiés aux épinglés. Lint, variables CSS, jetons et contrôle du diff validés.

## Open questions

Aucune pour ce périmètre.

## Follow-up polish

Les quelques pixels d’écart permettent de conserver les vrais libellés et les icônes du site. L’illustration d’aventure provient de l’application et le logo utilise le fichier original, pas une reproduction de l’image de référence.

final result: passed

# Personnage · proposition 3

**Référence et vérification visuelle**

- Référence : proposition 3 (Eryndor, « Boule de feu »), 1 487 × 1 058 px. Comparaison côte à côte à 46 % puis contrôle à 1 487 × 1 058 pixels CSS, échelle 1. Captures du navigateur : application avec illustrations choisies, puis sans illustrations des sorts et des objets.
- Interface locale servie depuis les sources de l’application. Données de démonstration isolées : joueur William, MJ Dorian, une grande liste de personnages et un deck de 25 sorts. Les illustrations des exemples ne sont pas livrées avec l’application.

## Findings · écarts vérifiés et corrigés

- **P1 — images.** Aucun visuel déduit du nom du sort, de son type, d’une invocation ou de la classe d’équipement. Sans image, la description et les effets remontent ; sans portrait, l’initiale reste dans l’anneau d’expérience. Contrôle avec images présentes, absentes et liens indisponibles.
- **P1 — navigation.** Le détail et les actions suivent le personnage et le sort sélectionnés. Les boutons d’édition restent soumis aux droits de la fiche. Une fiche inaccessible n’expose pas son contenu. Replier les sorts supplémentaires ferme le détail associé à une ligne masquée.
- **P2 — hiérarchie.** Alignement des caractéristiques, coûts, ressources et bonus. Les titres, onglets et boutons utilisent les styles de Grimorium ; le titre du sort reprend le caractère à empattements de la référence. Le détail reste à droite sur ordinateur et s’ouvre sous l’élément choisi sur petit écran.
- **P2 — densité.** Réduction du bandeau en faible hauteur, contrôle des noms longs, affichage des bonus sous le nom à 320 px. Aucun écart P0 à P2 restant dans le parcours testé.

## Implementation Checklist · contrôles effectués

- [x] Arrivée sur Aperçu ; passage dans les huit onglets à 1 920 × 1 080. Contrôles de largeur à 1 487, 1 366, 1 024, 390 et 320 px ; thèmes clair et sombre.
- [x] Sélecteur de personnage, renommage, XP, build, PV, détails de CA, PM et deck ; équipement, changement et fermeture du détail, deck réduit et déplié.
- [x] Ajout puis retrait d’un lien d’illustration dans les deux éditeurs, classique et runique. Retrait d’un sort du deck en conservant la bibliothèque.
- [x] Onglets : 31 largeurs de 320 à 3 038 px avec le menu ouvert, puis 10 largeurs avec le menu réduit. À 768 px, les huit accès ont désormais la même largeur ; à 3 038 px, les 224 px de vide entre deux boutons sont supprimés. Deux rangées de quatre quand la fiche mesure moins de 608 px.
- [x] Défilement : sur portable, la barre épinglée à 59 px du haut reste à 59 px en passant d’Aperçu à Combat, au lieu de descendre à 210 px. Après changement de densité, la ligne « Boule de feu » revient à 191 px du haut. Contrôles au clavier, à la souris, en mode mobile et via Précédent / Suivant.
- [x] 2 029 tests réussis, dont les tests de navigation, d’illustration facultative, de validation MJ et de détail des coûts. Lint, variables CSS, jetons et contrôle du diff validés.

## Open questions

Aucune pour ce périmètre.

## Follow-up polish

La navigation globale validée précédemment reste à 266 px, contre environ 310 px sur la proposition. Les deux colonnes se partagent la largeur gagnée. L’identité garde les commandes utiles (titre, état, favori) ; les unités, seuils et capacités sont ceux du personnage et de l’aventure et ne sont pas recopiés de la maquette.

final result: passed

# Personnage · proposition 1, équipement avant les sorts

**Référence et vérification visuelle**

- Référence : proposition 1, 1 487 × 1 058 px (`exec-24afd97f-8f3a-45c4-aa3d-2e8a51aeb6ad.png`). L'ordre demandé remplace celui de la maquette : caractéristiques, équipement complet, sorts préparés. Le carnet et la ceinture restent à droite, puis suivent ces listes sur téléphone.
- Fiche réelle avec données de démonstration isolées, sans connexion à la campagne. [Rendu joueur](http://127.0.0.1:8178/?player&bare#characters) à taille réelle et [comparaison côte à côte](http://127.0.0.1:8178/compare?w=1487&h=1058&z=0.75) sur deux surfaces de 1 487 × 1 058 px affichées à 75 %. Ces liens nécessitent le serveur local de vérification.

## Findings · écarts vérifiés et corrigés

- **P1 — priorité.** L'ancien détail de sort occupait la colonne de droite dès l'arrivée. Désormais aucun détail n'est imposé. Toutes les pièces portées sont visibles avant le premier sort ; ouvrir une pièce ou un sort insère son détail sous la ligne correspondante sans masquer le carnet.
- **P1 — bandeau.** La disposition verticale héritée des boutons CA, vitesse et or sur ordinateur gonflait le bloc des jauges. Les valeurs sont alignées sur une rangée et se replient sous les libellés seulement si la largeur l'impose.
- **P2 — changement de personnage.** Après ouverture d'une pièce, la fiche suivante reprenait un décalage de 44 px. Contrôle après correction : retour en haut, portrait entier et aucun détail hérité ; la sélection est conservée sur actualisation de la même fiche.
- **P2 — petites largeurs.** Le nom long de test tient sur deux lignes à 1 024 et 1 440 px. L'étoile libère la largeur du nom du joueur sous le portrait. À 320 px, le build occupe une ligne propre et les bonus des objets passent sous leur nom.

## Implementation Checklist · contrôles effectués

- [x] Thèmes clair et sombre ; fenêtres de 320 à 2 560 px, dont 390 × 844, 1 024 × 768, 1 366 × 768 et 1 487 × 1 058. Deux colonnes dès que la fiche a la place nécessaire. Pas de débordement horizontal constaté.
- [x] Vues joueur et MJ, personnage sans magie, nouvelle fiche vide, portrait indisponible, images d'objets présentes ou absentes, compte sans fiche accessible, plusieurs personnages et deck de 25 sorts.
- [x] Détail d'arme, d'accessoire et de sort, changement et fermeture du détail au clavier, ajustement des caractéristiques, titre, build, liens vers la quête et la note. Sur mobile, contrôle de l'ouverture du dernier accessoire au-dessus de la navigation.
- [x] 2 032 tests réussis, dont trois nouveaux contrôles ciblant l'ordre, la sélection et les liens du carnet. Lint sans avertissement, jetons et variables CSS en mode strict, contrôle du diff.

## Open questions

Aucune pour cette fiche. Les illustrations du scénario de démonstration ne sont pas des images par défaut de l'application.

## Follow-up polish

Écarts assumés : navigation générale de Grimorium conservée, accès directs aux commandes de la fiche et au journal, vrais bonus et capacités de chaque personnage. Aucun blocage sur les parcours vérifiés. Une erreur de `MutationObserver` a été observée uniquement en intégrant la fiche dans le cadre du comparatif local ; la fiche autonome ne signale aucune erreur.

final result: passed

## PNJ — Registre et fiche

Références : proposition 1 (`exec-54e20868-4a62-4916-88ce-2f2161450b91.png`) et accès aux récents et événements de la 3 (`exec-de129b1c-a714-4ff6-9ea7-687f8cf1a677.png`). Implémentation : `assets/js/features/npcs.js` et `assets/css/npcs.css`. Vérification de l'application avec données fictives et accès Firebase simulés, sans toucher à une campagne. [Fiche témoin](http://127.0.0.1:8184/?ref#npcs/aldric/fiche) · [Vue joueur](http://127.0.0.1:8184/?player#npcs/aldric/fiche).

### Comparaison visuelle

- [Vue entière côte à côte](http://127.0.0.1:8184/compare?w=1487&h=1058&z=.487) : 1 487 × 1 058 px CSS, thème nuit, registre par lieu, même portrait, description publique, note privée, deux événements et deux relations. Les lignes du portrait, des onglets et du journal coïncident à quelques pixels près. La navigation générale existante est plus étroite ; la fiche utilise cet espace, avec une marge pour la messagerie.
- [Comparaison détaillée](http://127.0.0.1:8184/compare?w=1487&h=1058&z=.643) : coupe en haut de page, titre Georgia gras et texte courant Inter, descriptif à interligne 1,48, deux lignes de texte de chaque côté, limite ambrée des notes privées et action turquoise. Portraits nets et proportionnés, aucun visuel générique imposé. Les libellés et les données viennent de la fiche. Tri alphabétique dans chaque lieu et accès aux récents en supplément.
- Contrôles complémentaires à 320, 390, 1 280, 1 366 et 1 920 px de large ; thème clair et sombre, noms longs, fiches sans portrait, création directe, registre rétracté et vue joueur sans PNJ visible.

### Écarts et corrections vérifiés

| Priorité | Observation | Correction et nouvelle vérification |
| --- | --- | --- |
| P1 | Échap enregistrait le niveau et retirait deux fois le même champ. | Une seule sortie de champ ; 6 → 10 → Échap garde 6, sans erreur. |
| P1 | Un clic juste après la saisie pouvait ramener le curseur au nom et fermer le menu. | Conservation locale du focus. Renommer puis ouvrir Organisation fonctionne dès le premier clic ; au rechargement le menu est fermé. |
| P1 | Brouillons et points libres susceptibles de se mélanger entre fiches. | Saisies séparées, enregistrer +2 sur Aldric laisse le texte de Mira et son 0. Protection du double envoi. |
| P2 | Nom tronqué, sélecteur avec deux flèches, messagerie devant le bouton, menu hors écran, fonds blancs en thème clair. | Dimensionnement fluide, chevron unique, zone de sécurité, menus contraints à la largeur de la fiche et champs de lecture sans fond. Vérifiés à nouveau sur portable et mobile. |
| P2 | Un filtre mémorisé masquait la cible d’un lien direct. | Rechargement de la vue Relations avec registre complet ; nom long replié sur plusieurs lignes dans la légende sans écraser les jauges. |

### Validation

- Recherche « alch » puis Entrée ouvre Loanne, alchimiste. Retour et avance rétablissent Mira / Combat, Mira / Fiche et Aldric / Fiche. Les trois récents excluent la fiche courante, les fiches supprimées et les PNJ masqués en vue joueur.
- Historique : ajout libre de +12 à 42 puis correction en −3, résultat 39. Le mode direct conserve sa posture. Changement de personnage délégué, saisie clavier et insertion de texte en bloc, modification d'un type après une note, sélection de portrait et accès aux onglets selon le rôle. Seule la simulation de remplissage automatique sans frappe n'a pas émis la modification attendue ; le contrôle natif a confirmé la conservation de la note.
- 2 040 tests réussis, ESLint, variables CSS, valeurs de style normalisées et contrôle des espaces. Aucun P0, P1 ou P2 ouvert sur les parcours vérifiés. L'outil de comparaison en cadre produit un avertissement MutationObserver absent de la page autonome. Ni persistance distante ni règles de production testées ou modifiées. Les restrictions d'affichage ne remplacent pas les permissions du serveur.
- Suivi facultatif : confronter les densités du registre à une très grande campagne réelle et aux polices d'autres navigateurs.

final result: passed

## Éditeur enrichi — Plumier

Choix : barre de rédaction stable de la première proposition, complétée par les commandes contextuelles de la deuxième. La colonne d’outils de la troisième aurait réduit la largeur du texte dans les notes, les fiches et les fenêtres étroites. La Trame conserve ses marqueurs de scène et ses jets de compétence.

### Comparaison visuelle

- Référence « Rumeur du port » et éditeur réel côte à côte dans le navigateur, au même format de 1 080 × 640 px, réduits dans une vue de 1 280 × 720 px. Vérification des marges, de la barre, des deux titres, de la mention, des cases, de la citation et du pied de l’éditeur.
- Écarts volontaires : le sélecteur indique le style du paragraphe au curseur (« Titre ») ; l’historique est inactif à l’ouverture. Le pied affiche le véritable état du document (« Enregistré », 42 mots) plutôt que les valeurs de la maquette (« Modifié », 43 mots).
- Les boutons secondaires se regroupent selon la largeur disponible dans l’éditeur, indépendamment de celle de l’écran. La barre de sélection n’apparaît que pour une sélection de texte.

### Findings · écarts vérifiés et corrigés

- Les couleurs de mentions, les cases, la hauteur des listes et les commandes de mise en forme étaient altérées par les styles historiques. Contrôle en thèmes jour et nuit après correction.
- Menus coupés dans les panneaux courts, texte au-dessus des commandes du journal après défilement et anciens décalages de barre dans le Guide : vérifiés sur une note longue, en vue réduite et en mode concentration.
- Les mentions répétées, listes mixtes, formules, liens partiellement en gras et en-têtes de tableaux ont été contrôlés après modification ou réouverture. Le remplacement tient compte d’une frappe immédiatement précédente.

### Implementation Checklist · contrôles effectués

- 62 contrôles de navigateur, réussis dans chaque thème, dont plusieurs cycles d’édition, annulation et réouverture, et vérification de la barre sur 36 largeurs de 230 à 1 080 px.
- Essais manuels : sélection, palette, commandes / et @, formule de dés, adresse et description d’image, vue joueur, défilement des notes, mode concentration, menus de la Trame en 336 et 600 px et insertion d’un tableau de 3 colonnes sur 2 lignes.
- 2 060 tests du projet réussis, contrôles JavaScript et CSS sans erreur. Vérification locale sur données fictives, sans envoi à un chat réel ni écriture Firestore.

### Open questions

Aucun écart bloquant relevé dans les parcours contrôlés.

### Follow-up polish

À la prochaine recette en environnement connecté, vérifier la réouverture d’une note partagée sur un second appareil et les mentions d’une aventure réelle.

final result: passed

## VTT · proposition 3, menu près de la cible

**Source, état et échelle**

- Référence : proposition 3 (`exec-5acde679-5764-4c15-a7b8-f1ef0c8e2931.png`). Rendu testé : ordinateur (`vtt-menu-cible-bureau.jpg`) et téléphone (`vtt-menu-cible-mobile.jpg`). [Ouvrir la table de test](http://127.0.0.1:8191/?many&rail=1&player&art&duel#vtt) puis viser la Gardienne et filtrer sur « Action ».
- Comparaison simultanée des vues complètes : source 1 586 × 992 px et application 1 586 × 992 px CSS / physiques, densité 1, sans recadrage. Mobile 390 × 844 CSS / physiques, densité 1. Tour de Willow, round 4, quatre cases, arc survolé à la souris sur ordinateur. Vraie interface, personnages et écritures de simulation uniquement.
- La carte conserve le cadrage de jeu et les positions de ses pions. Les marges dépendent de la scène et du zoom. On conserve les portraits des fiches, la navigation de l’application, les personnes présentes, le propriétaire quand plusieurs personnages sont contrôlés, les bonus de dégâts et les valeurs de CA calculées. Pas d’illustration ni de résultat de jeu figés.

**Comparaison des zones utiles**

- La table reste manipulable. Un trait relie les pions sous leurs portraits. La pointe de la palette indique la cible ; le lanceur, la cible et la distance figurent sur une seule ligne. En vue Action : 414 × 282 px contre environ 416 × 283 sur la source. Décalage de l’origine dû à la position de la cible. Marge latérale 16 px, filtres 33 px, trois choix de 58 px, chevrons distincts des boutons de jet. Le survol et le focus signalent la même ligne.
- Pupitre 1 224 × 76 px, pour environ 1 228 × 76 sur la référence. Build 190 × 38, commandes principales de 46 px. Inter : noms d’action 16/20, graisse 650 ; portée 13,8/18, 490 ; filtre actif 14/16,8, 650 ; build 14/16,8, 550 ; ressources 15/18, 630 ; « Agir » 15/18, 680. Le rendu conserve les couleurs et les contrastes jour/nuit de l’application. Les frais réduits ont un contraste spécifique. Icônes de l’application et [pictogrammes Tabler](https://github.com/tabler/tabler-icons/blob/main/LICENSE) intégrés localement, licence dans assets/img.
- Les filtres sont de vrais boutons avec état sélectionné, information de dépense et infobulle. « Voir sans cible » conserve le type demandé. Flèches, Échap et Retour testés. Le survol ou le focus d'un sort affiche les PM après dépense sans modifier la jauge réelle.

**Écarts résolus et vérifications après correction**

- P1 — Palette trop près du bord ou sur la cible : choix du côté, repli vertical, prise en compte du journal et du pupitre. À 1 024 × 690 avec le journal épinglé, le plateau mesure 633 px de large et la palette 248 ; la cible est dégagée. Les deux coins opposés ont été rejoués dans la table, les quatre coins en test de positionnement.
- P1 — Sur petit écran, les commandes prenaient toute la place. En 640 × 320, la hauteur du menu est passée de 69 à 162 px, et le bouton de fin de tour se termine 16 px avant les outils. Les formats 568 × 320 à 844 × 390 mettent le pupitre et les choix côte à côte. À 320 × 680, les choix et les ressources multiples défilent sous le titre fixe. Vérification avec 30 actions et un nom long.
- P2 — Bandeau joueur sur deux lignes et pupitre trop haut : 66 et 76 px en vue large. Les légendes de déplacement et de CA ne touchent plus « Agir » dans la fiche de poche. La couleur du déplacement suit le thème jour. Un changement de filtre ne translate plus les commandes.
- P1 — Cible déplacée, cachée ou retirée et mana dépensé à distance : actualisation depuis les flux existants. À 7 cases, le sort de portée 6 disparaît ; à 2 PM, les sorts à 3 et 4 PM indiquent la réserve insuffisante. Une délégation retirée ferme le choix du précédent lanceur. Refus d’écriture volontaire : ancien build restauré, deuxième tentative acceptée, action déjà dépensée conservée.
- Aller-retour table → fiche → table validé : arc, épée, puis arc, avec 24 PV et 16 PM conservés. Jet complet confirmé sur données d’essai, annonce du critique et Action utilisée. Filtres vérifiés dans la mini-fiche, y compris « Réaction » seule. Les requêtes simulées restent au même nombre avant et après filtrage ; aucune écriture de pion ou personnage pour filtrer. Pas de nouvelle écoute.
- Console normale sans erreur constatée. Seul le scénario de refus volontaire provoque l’erreur simulée de sauvegarde. 2 071 tests passent, analyse JS et contrôles CSS stricts validés. Pas de P0/P1/P2 restant dans le périmètre vérifié. Pas de partie réelle ni de déploiement ; la latence réseau entre deux appareils n’a pas été mesurée.

final result: passed

## Agenda — 21 décembre 2026

**Références et captures**

Les trois propositions retenues ont été comparées à la page réelle avec une aventure fictive, au 21 décembre, en thème nuit. Fichiers locaux sous `.codex/generated_images/019feab6-7fd1-7831-90b7-dc2a5d88446a/` pour les sources et `.codex/visualizations/2026/08/10/019feab6-7fd1-7831-90b7-dc2a5d88446a/verification-grimorium/` pour les captures. Les liens de comparaison nécessitent le serveur local de vérification, pas les fichiers JPEG.

- Accueil MJ, proposition 2 : `exec-ca88865c-5fe8-4a3e-9ff3-e2e4b046b076.png` → `agenda-apercu-seances.jpg`. [Vue entière](http://127.0.0.1:8194/compare?tab=seances&z=.42) · [Séance sélectionnée et présences](http://127.0.0.1:8194/compare?tab=seances&z=.78&x=324&y=200&aw=790&ah=482).
- Planifier, proposition 3 : `exec-aa21d3fe-cefb-46c5-ba1d-2fc9d5f63173.png` → `agenda-apercu-planning.jpg`. [Vue entière](http://127.0.0.1:8194/compare?tab=planning&z=.42) · [Votes, légende et validation](http://127.0.0.1:8194/compare?tab=planning&z=.74&x=648&y=320&aw=839&ah=699).
- Calendrier, proposition 1 : `exec-64e70cdf-7512-40ba-a00c-4436ad7b5cbb.png` → `agenda-apercu-calendrier.jpg`. [Vue entière](http://127.0.0.1:8194/compare?tab=calendrier&z=.42) · [Détail du 22 et relance](http://127.0.0.1:8194/compare?tab=calendrier&z=.90&x=970&y=339&aw=517&ah=677).
- Sources et captures de bureau : 1 487 × 1 058 px, fenêtre de 1 487 × 1 058 px CSS, deviceScaleFactor 1. Pas de changement de densité ; paires affichées à 42 % pour la vue entière, à 74–100 % pour les détails, mêmes échelle et origine de part et d’autre. Capture joueur `agenda-apercu-joueur.jpg` : 390 × 844 px CSS et image, densité 1. Vérifications complémentaires à 320, 1 024 et 1 280 px, thèmes jour et nuit.

**Comparaison visuelle**

- Disposition : fil à gauche, actions des groupes à droite. En planification, liste avec recherche et comparaison alignée à hauteur des portraits. Le calendrier conserve ses sept colonnes et un panneau de détail. Navigation existante plus étroite que sur la référence ; espace rendu au contenu, pas de rail vide. Liserés fins, marges de 31 px à cette largeur, couverture de séance 692 × 212 px, angles de 12 px et ombres discrètes. Le premier écran contient bien les trois séances ou les quatre votes et la décision.
- Typographie : Inter, system-ui, sans-serif pour les contrôles (texte 15/21,75, 450 ; validation 16 px, 680), Georgia, Times New Roman, serif pour les titres de mission (700, interligne 1,1, approche −0,03 em). Les petites légendes sont plus nettes que sur les références générées. Lissage natif ; retour à la ligne pour les titres, deux lignes et intitulé complet au survol des noms très longs dans la matrice.
- Couleurs : fonds et textes des thèmes, menthe pour la sélection et la confirmation, violet pour les sondages de l’accueil, ambre pour l’incertitude, rose pour le refus. Libellés et symboles en plus de la couleur. Voile de contraste limité aux couvertures.
- Images et libellés : logo de l’application, portraits et illustrations fournis par les données ; recadrage proportionnel, sans halo ni étirement. Les missions secondaires et portraits de l’aventure de test diffèrent des maquettes. Sans illustration, aucun bandeau factice. Les mêmes trois dates apparaissent sur les trois écrans. « Calendrier » reste accessible dans les onglets ; modification, retrait et clôture sont conservés sous la décision.

**Constats et corrections**

- P1 — Sur petit écran, la place manquait aux commandes du haut et au comparateur. Onglets compacts, groupes défilants, nom du joueur fixe et déplacement horizontal limité aux dates. Contrôlé avec 12 invités, 11 options et noms longs. Les commandes et la colonne sélectionnée restent accessibles.
- P1 — Les disponibilités récurrentes et les invitations partielles pouvaient donner une lecture incohérente. Décompte des réponses datées uniquement, invités dédoublonnés par compte, conflit signalé à la place d’une confirmation silencieuse. Essai du 28 en conflit puis confirmation du 26 et annulation. Le 26 ouvert depuis le mois sélectionne le 26 chez le MJ et la réponse correspondante chez le joueur.
- P2 — Double flèche du sélecteur, messagerie au contact des contrôles, infobulle par-dessus un créneau, « Lundi » et « Aujourd’hui » rognés : une seule flèche, retrait côté messagerie, infobulle suspendue et bords corrigés. Vérification du premier jour à 390 px et des présences mensuelles agrandies. Aucun P0, P1 ou P2 ouvert sur les écrans vérifiés.

**Contrôles et limites**

- [x] Filtrage, accès selon le rôle, création directe, déplacement, conflit, annulation, réponses joueur, relance ciblée, changement de mois et retour à aujourd’hui. Mesures sur données simulées : ni nouvelle lecture en changeant de mois ni abonnement supplémentaire par sondage.
- [x] Rattachement de compte, simulation locale : 4 invités (1 présent, 1 absent, 2 sans réponse). L’Agenda et l’accueil affichent les mêmes réponses. Les relances du sondage et de la séance ciblent uniquement les 2 comptes actuels sans réponse. Tests automatisés : changement d’invités avant l’envoi, déplacement de date et séparation des lecteurs du résumé MJ.
- [x] 2 085 tests réussis, analyse JavaScript sans avertissement, variables et tokens CSS stricts validés. Console : message intermittent de MutationObserver sans URL lors des changements de cadre de comparaison ; non reproduit sur les derniers parcours directs MJ et joueur. Aucune erreur attribuée au module Agenda dans ces parcours.
- [ ] Hors simulation : vérifier la réception de la notification entre deux comptes connectés et la synchronisation avec la campagne réelle. Aucun envoi en production ni changement de règles Firestore pour ces essais.

## Préparation MJ · Accueil et table — 21 décembre 2026

- [x] Campagne locale simulée : ouvrir la table depuis « Préparer », retrouver la scène, modifier la note et les tâches, revenir sur l'accueil. Les deux onglets répercutent les modifications. Au rechargement, les notes restent fermées. Pas de commande ni de texte privé dans la vue du joueur testé.
- [x] Récupération d'une préparation sans date : copie explicite dans une séance vide du même groupe, original conservé. Changement de groupe dans le volet sans modifier le plateau. Espace et saisie sans changement de tour en combat.
- [x] Jour et nuit ; mesures de 320 à 1 920 px, aucun débordement horizontal constaté sur les configurations testées. Compteurs de simulation stables pendant les éditions (46 lectures, 3 écritures avant et après). Pas de mesure sur la base de production.
- [x] 2 092 tests réussis, dont 7 sur la préparation locale ; analyse JavaScript et contrôles CSS stricts validés.

final result: passed
