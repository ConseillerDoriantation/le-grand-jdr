# Audit performance & qualité du code — décembre 2026

Objectif : application fluide sur machine modeste (« grille-pain »), **sans augmenter les lectures Firestore**.

Le document a deux parties :
- **A. Ce qui est fait** : livré dans la PR #641 (mergée et en ligne le 5 décembre 2026).
- **B. Ce qui reste à faire** : tests manuels, puis les gros chantiers classés par rentabilité.

En annexe : la méthode de mesure et ses limites.

---

# ✅ A. CE QUI EST FAIT

## A1. Résultats

### Démarrage connecté (tableau de bord)

| Mesure | Avant | Après | Δ |
|---|---:|---:|---:|
| JS téléchargé | 1 817 Ko · 110 modules | 1 208 Ko · 97 modules | **−33 %** |
| CSS de l'app | 993 Ko | 725 Ko | **−27 %** |
| CSS Google Fonts | 86 Ko | 39 Ko | −55 % |
| `@font-face` déclarées | 208 | 102 | −51 % |
| Images au boot (logo, favicon…) | 284 Ko | 64 Ko | **−77 %** |
| Dernier asset reçu | 1 066 ms | 874 ms | −18 % |
| Lectures Firestore | 13 | 13 | = |

Écran de connexion (graphe statique d'import) : **1 652 Ko / 107 modules → 935 Ko / 89 modules** (−43 %).

### Parcours « première visite » (19 pages)

| Total sur le parcours | Avant | Après |
|---|---:|---:|
| Σ temps de rendu | 3 202 ms | 2 981 ms |
| Σ temps stabilisé | 7 562 ms | 6 819 ms |
| Σ tâches longues | 2 045 ms | **1 365 ms** (−33 %) |
| JS total (boot + parcours) | 6 264 Ko | 5 954 Ko |
| CSS total (boot + parcours) | 3 361 Ko | **2 712 Ko** (−19 %) |
| Lectures Firestore | 73 | 73 |

Revisites : toutes les pages s'affichent entre 10 et 370 ms, avec **0 lecture**, sauf Statistiques (4) et Bestiaire (1).

Les « 4,3 s » des Hauts-faits au tout premier passage venaient du chargement **à froid** des 146 documents.
Une fois la session chaude, la page s'affiche en environ 0,6 s. Le rendu n'attend pas les images : aucun correctif n'est nécessaire.

### Images (mêmes URLs, rien à migrer dans Firestore)

| Lot | Avant | Après | Méthode |
|---|---:|---:|---|
| `images/emotes/` (85 PNG, 1254–2498 px, affichées ≤ 48 px) | 162 Mo | **20 Mo** | ≤ 384 px, PNG optimisé |
| `images/avatar/Pastel_*` (9 PNG 1254 px) | 13,9 Mo | 1,6 Mo | ≤ 384 px |
| `assets/img/grimorium-logo.png` (affiché ≤ 72 px, chargé au boot) | 252 Ko | 31 Ko | 256 px |
| `favicon.ico` (16→256 px) | 178 Ko | 7 Ko | 16/32/48 px |

La page Statistiques téléchargeait **10 Mo** d'émotes pour des icônes de 24 px ; c'est désormais environ 1,2 Mo.
Les originaux restent dans l'historique git.

### Volume de code

| Volume | Avant | Après |
|---|---:|---:|
| `assets/js` | 8 416 Ko · 155,6 k lignes | 8 213 Ko · 151,3 k lignes |
| `assets/css` | 4 007 Ko · 93,1 k lignes | 3 290 Ko · 69,3 k lignes |
| Tests | 1 271 ✔ | 1 271 ✔ |

## A2. Changements livrés

### Performance
- **`pages.js` découpé** (380 Ko → 74 Ko, chargé au boot). Statistiques est passé dans `features/statistics.js` et la console MJ dans `features/admin-console.js`.
  Les deux se chargent à la demande via `FEATURE_MAP`. Quand le dashboard demande un scope de stats, il passe par `requestStatsScope()` / `takeRequestedStatsScope()`.
- **Chat chargé après la connexion** : `core/adventure.js` importe `chat.js` une fois connecté. Le nettoyage passe par l'évènement `app:session-releasing`.
  Si l'utilisateur se déconnecte pendant l'import, un jeton annule le montage du chat (correctif issu de la review Codex).
- **Sortable hors du boot** : `shared/rarity.js` ne charge `catalog-admin.js` qu'à la demande.
- **Polices** : `index.html` ne charge plus que les 6 familles de l'interface. Les 12 polices décoratives et `free-page.css` ne se chargent qu'à l'affichage d'une page libre.
- **`shared/stylesheet.js`** : un seul chargeur de CSS à la demande (`ensureStylesheet`). Il évite les doublons et respecte l'ordre de cascade. `navigation.js` et `free-page.js` l'utilisent.
- **Service worker** : le réseau et le cache sont interrogés en parallèle. Si l'ETag n'a pas changé, le cache n'est pas réécrit.

### Code mort / hygiène
- **JS** : 4 381 lignes de fonctions jamais appelées supprimées, 116 imports inutilisés retirés, 5 fichiers-stubs vides supprimés (`features/collection/*`).
- **CSS** : −717 Ko (−18 %), −23 800 lignes (−26 %), avec le nouvel outil `tools/css-unused.mjs`.
  Plus gros gains : characters.css (−314 Ko), npcs.css (−117 Ko), features.css (−71 Ko), shop.css (−57 Ko), histoire.css (−25 Ko).
- **Bug CSS corrigé** : dans `histoire.css`, il manquait l'ouverture `/*` d'un commentaire. La règle « Modale mission V2 » (`.st-modal-section`) était donc ignorée par le navigateur depuis son ajout.

### Outils ajoutés
- `node tools/css-unused.mjs` : rapport du CSS mort (`--verbose` pour le détail), `--write --all` pour purger.
  Une règle n'est retirée que si **tous** ses sélecteurs sont morts. Les classes construites dynamiquement sont détectées, préfixes courts compris (`s-${…}`). Les chaînes entre guillemets sont ignorées.
- `shared/stylesheet.js` : `ensureStylesheet(file, { before })`.
- Codex CLI installé sur le poste : `codex review --uncommitted` pour un second avis.

## A3. Vérifications faites

- **Tests automatiques** : 1 271 sur 1 271.
- **Comparaison avant/après** dans la même session et sur les mêmes données : 21 pages et 38 onglets, environ 60 000 éléments, 46 propriétés de style plus la taille de chaque élément.
  - **Erreurs console ou JS : 0** dans les deux versions.
  - **Une régression trouvée et corrigée** : les badges de source de la Bourse et les pastilles de la frise Saga avaient perdu leurs couleurs. Cause : des classes à préfixe court que l'outil ne détectait pas.
  - Les autres écarts sont tous expliqués : survol de la souris, animations figées en arrière-plan, mise en page des images en cours de chargement, focus du titre, sous-onglet mémorisé.
- **Review Codex** : 3 remarques, toutes traitées.
  - Montage du chat après une déconnexion : corrigé.
  - Lecture des sélecteurs par l'outil CSS : corrigé, sans aucun effet sur la purge.
  - Bit exécutable du hook pre-commit : exclu de la PR.
- **Déploiement** : GitHub Pages a reconstruit le site, et la version d'assets `20261205` est servie en production.

---

# 🔜 B. CE QUI RESTE À FAIRE

## B1. Tests manuels en production (à faire en premier)

Ces zones ne sont pas couvertes par la comparaison automatique.

- [ ] **Modales** : fiches PNJ, lightbox des Hauts-faits, éditeurs, modale mission (la règle `.st-modal-section` s'applique désormais).
- [ ] **VTT** : ouverture, tokens, émotes déposées sur un token avec un fort zoom (netteté à 384 px).
- [ ] **Mobile** : pages principales et chat.
- [ ] **Actions d'écriture** : sauvegarder, envoyer, supprimer (sur une aventure de test si possible).
- [ ] **Statistiques** : chaque onglet, et l'ouverture depuis un lien du tableau de bord.
- [ ] **Console MJ** : validation de sorts, réparations, rattachement et fusion de joueurs.
- [ ] **Pages libres** (bio, Guide, joueurs, diaporama) : polices décoratives appliquées. Un léger changement de police au premier affichage est normal.
- [ ] **Chat** : apparaît après la connexion, disparaît à la déconnexion, suit le changement d'aventure.
- [ ] **Admin raretés** : ouverture et tri par glisser.
- [ ] **Thème jour et nuit** : survol visuel des pages principales.

## B2. Gros chantiers (par ordre de rentabilité)

| # | Chantier | Gain | Coût | Risque |
|---|---|---|---|---|
| 1 | Catalogue boutique dénormalisé | **≈ 508 → 3 lectures** par joueur et par session | Moyen | Synchro MJ, règles Firestore |
| 2 | Vignettes d'images dans les grilles | Octets image ÷5 à ÷20 | Faible à moyen | Nul pour le quota |
| 3 | Onglets de la fiche personnage chargés à la demande | ≈ −640 Ko de JS | Faible | Câblage des actions |
| 4 | CSS spécifique aux pages sorti du boot, puis tokens | ≈ −200 Ko de CSS au boot | Moyen | Ordre de cascade |
| 5 | Décomposition du VTT | 1,7 Mo de JS + CSS | Élevé | Moyen |
| 6 | Statistiques sans relecture en revisite | −4 lectures par visite | Faible | Faible |
| 7 | Galerie Hauts-faits rendue par lots | −200 ms de tâche longue | Faible | Faible |
| 8 | Uniformiser le câblage UI et l'accès aux données | Lisibilité | Continu | Faible |
| 9 | Tests plus robustes aux refactors | Moins de faux échecs | Continu | Nul |

### 1. Catalogue boutique dénormalisé (quota, gain le plus fort)
- Constat : la première visite de la boutique dans une session froide lit **environ 508 documents** (1 par objet), multiplié par les joueurs et les sessions.
- Proposition : un ou plusieurs documents `shop_catalog/{chunk}` (environ 200 objets par document, moins de 1 Mo), maintenus par le client MJ.
  Le modèle existe déjà : `settings/dashboardSummary` + `dashboard-summary-maintainer.js`. Repli sur la collection si le document est absent.
- Règles Firestore à mettre à jour : autoriser la lecture du nouveau document.

### 2. Vignettes d'images (grille-pain / mobile)
- `images/illustrations` pèse 160 Mo et `images/maps` 241 Mo. Collection, Hauts-faits et PNJ affichent leurs cartes en grille avec l'image en pleine résolution.
- Proposition :
  - pour Cloudinary : URLs de transformation (`f_auto,q_auto,w_480`) dans les grilles, image pleine seulement dans la lightbox ;
  - pour les images GitHub : une vignette `*-thumb.webp` générée à l'import (`github-folder.js`).

### 3. Fiche personnage : onglets chargés à la demande
- Le premier affichage charge 1,9 Mo de JS, dont `spells.js` (327 Ko) et `free-page.js` (313 Ko). Ils sont importés statiquement alors qu'ils ne servent qu'aux onglets Sorts et Bio.
- Proposition : un `import()` dans le seam `charSession.renderTab` pour ces onglets.

### 4. CSS : sortir le spécifique de page du boot, puis tokeniser
- `features.css` (278 Ko, chargé au boot) contient des sections propres à certaines pages. Les déplacer dans `FEATURE_CSS`, page par page.
- `characters.css` (651 Ko) peut être scindé par onglet.
- Ensuite, remplacer progressivement les 3 382 couleurs hex écrites en dur par des tokens, et réduire les 1 397 `!important`.

### 5. VTT : poursuivre la décomposition
- `vtt.js` (903 Ko) et `vtt.css` (778 Ko) : 1,7 Mo à analyser avant la première image de la table.
- Continuer `docs/vtt-decomposition.md` : inspecteur, tray et combat en modules chargés à l'ouverture de leur panneau.

### 6. Statistiques : 0 lecture en revisite
- La page relit 4 documents à chaque visite. Passer par `watchPageDoc` ou le cache TTL, comme les autres pages.

### 7. Galerie Hauts-faits : rendu par lots
- 144 cartes et 3 641 nœuds sont rendus en une passe. Rendre d'abord la partie visible plus un écran, puis compléter en `requestIdleCallback`.

### 8. Uniformiser sans big-bang
- Règle pour tout nouveau code : `registerActions` (global) ou `bindScopedActions` (scopé), jamais de `window.*` ni de `onclick`.
- `chat.js` : déplacer ses requêtes dans `data/firestore-queries.js`. C'est la seule vraie entorse à la règle « tout passe par la couche données ».
- Remplacer les `style="…"` récurrents des templates par des classes, au fil des modifications.

### 9. Tests plus robustes aux refactors
- Une partie notable des tests lit le **texte source** des fichiers. Tout déplacement de code les casse sans changer le comportement : 7 tests ont dû être adaptés lors de ce découpage.
- Privilégier les tests sur les modules purs (`shared/*`, `*-calc.js`).

## B3. État des lieux structurel (contexte des chantiers)

| Indicateur | Valeur | Lecture |
|---|---:|---|
| Plus gros fichiers JS | vtt.js 903 Ko · spells.js 327 · shop.js 322 · free-page.js 313 · npcs.js 251 · statistics.js 234 | Monolithes par domaine |
| Plus gros CSS | vtt.css 778 Ko · characters.css 651 · shop.css 293 · features.css 278 (chargé au boot) | |
| Câblage UI | 1 198 `data-action` · 517 `data-xx-action` scopés · 508 `data-vtt-fn` · 5 `window.x =` | 3 systèmes vivants, legacy quasi éteint |
| `!important` | 1 397 | Guerre de spécificité |
| Couleurs hex en dur / `var(--…)` | 3 382 / 19 110 | Tokens majoritaires mais incomplets |
| `style="…"` dans les templates JS | 1 335 | Styles hors CSS, difficiles à thématiser |
| Imports directs de `config/firebase.js` hors VTT | 3 | `account.js` (auth, légitime) · `shop.js` (`deleteField`, légitime) · **`chat.js` (requêtes complètes)** |

L'impression de « spaghetti » vient surtout de **fichiers trop gros** qui mélangent rendu HTML en chaîne, état, accès aux données et handlers.
L'architecture existe bien : la couche données (`firestore.js` et ses caches), la navigation lazy et le registre d'actions sont sains.

---

# Annexe — Méthode de mesure

- Serveur local `http-server -c-1` (pas de cache HTTP), navigateur intégré, session MJ connectée, aventure réelle.
- Un harnais injecté dans la page mesure, pour chaque page :
  - le **rendu** : de `navigate(page)` à l'évènement `app:page-rendered` ;
  - le temps **stabilisé** : jusqu'à 600 ms sans nouvelle requête ni lecture ;
  - les Ko JS, CSS et images téléchargés, les tâches longues (> 50 ms), les lectures Firestore et le nombre de nœuds DOM.
- **Scénarios** :
  - démarrage connecté ;
  - première visite de 19 pages ;
  - le même parcours rejoué ;
  - Hauts-faits à froid.
- **Avant** = instantané `git archive HEAD` servi sur la même origine (même session Firebase). **Après** = arbre de travail.
- Pages non mesurées :
  - `sessions` et `diapo` : désactivées pour cette aventure ;
  - VTT : volontairement exclu, car il écrit une présence visible des autres joueurs.

Limites :
- Poste de dev rapide et localhost : les temps de rendu bougent peu. Le gain se lit surtout en **Ko téléchargés et analysés**, ce qui coûte cher sur un appareil lent ou en 4G.
- FCP non fiable dans le panneau du navigateur : non retenu.
- L'instantané « avant » n'avait pas le dossier `images/` : le gain sur les images est chiffré par la taille des fichiers.
