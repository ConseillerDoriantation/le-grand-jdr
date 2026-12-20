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
