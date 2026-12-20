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
