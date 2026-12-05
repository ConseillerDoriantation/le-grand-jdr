# Audit performance & qualité du code — décembre 2026

Objectif : application fluide sur machine modeste (« grille-pain »), **sans augmenter les lectures Firestore**.
Ce document : ce qui a été mesuré, ce qui a été changé, et les gros chantiers restants (classés par gain / coût).

---

## 1. Méthode de mesure

- Serveur local `http-server -c-1` (pas de cache HTTP), navigateur intégré, session MJ connectée, aventure réelle.
- Harnais injecté dans la page : pour chaque page, `navigate(page)` → évènement `app:page-rendered` (**rendu**),
  puis attente de 600 ms sans nouvelle requête ni lecture (**stabilisé**), Ko JS/CSS/images téléchargés (Resource Timing),
  tâches longues (> 50 ms, `PerformanceObserver longtask`), lectures Firestore (`window.firebaseUsage()`), nœuds DOM.
- **Scénarios** :
  1. Démarrage connecté (tableau de bord).
  2. Parcours « première visite » de 19 pages dans la même session (characters → shop → collection → story → histoire →
     agenda → achievements → statistiques → map → world → npcs → recettes → bestiaire → players → bastion → aventures →
     account → admin → dashboard).
  3. Même parcours rejoué (revisites : cache module + session-live).
  4. Hauts-faits à froid (cas lent isolé).
- **Avant** = instantané `git archive HEAD` servi sur la même origine (même session Firebase), **après** = arbre de travail.
- `sessions` et `diapo` sont désactivées pour cette aventure (la garde de navigation redirige vers le tableau de bord) : non mesurées.
- VTT **non mesuré volontairement** : il écrit de la présence visible des autres joueurs.

Limites (à garder en tête pour lire les chiffres) :
- Poste de dev rapide + localhost : les temps de rendu par page bougent peu ; le gain se lit surtout en **Ko téléchargés/parsés**,
  qui est exactement ce qui coûte cher sur un appareil lent ou en 4G (parse/compile JS ≈ linéaire à la taille).
- FCP non fiable dans le panneau navigateur (onglet parfois non peint) → non retenu.
- L'instantané « avant » n'avait pas le dossier `images/` (404) : les tâches longues des revisites ne sont pas comparables
  (l'« après » décodait encore les émotes de 2,6 Mo, réduites depuis). Le gain images est chiffré par taille de fichier.

---

## 2. Résultats

### 2.1 Démarrage connecté (tableau de bord)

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

### 2.2 Parcours « première visite » (19 pages)

| Total sur le parcours | Avant | Après |
|---|---:|---:|
| Σ temps de rendu | 3 202 ms | 2 981 ms |
| Σ temps stabilisé | 7 562 ms | 6 819 ms |
| Σ tâches longues | 2 045 ms | **1 365 ms** (−33 %) |
| JS total (boot + parcours) | 6 264 Ko | 5 954 Ko |
| CSS total (boot + parcours) | 3 361 Ko | **2 712 Ko** (−19 %) |
| Lectures Firestore | 73 | 73 |

Pages notables (après) :

| Page | Rendu | Tâches longues | Lectures (session déjà chaude) | Remarque |
|---|---:|---:|---:|---|
| characters | 237 ms | 98 ms | 3 | **1,9 Mo de JS** au 1er affichage (cf. chantier 3) |
| shop | 340 ms | 90 ms | 1 | **≈ 508 lectures à froid** (1re visite de la session) |
| achievements | 570 ms (avant 827) | 311 ms (avant 604) | 1 | 144 cartes / 3 641 nœuds rendus d'un coup |
| statistiques | 330 ms | 289 ms | **4 à chaque visite** | relit ses documents à chaque visite |
| recettes | 194 ms (avant 293) | 76 ms | 35 | |
| map | 167 ms | 0 | 20 | |
| agenda | 54 ms (avant 96) | 73 ms (avant 297) | 0 | |

Revisites : toutes les pages entre 10 et 370 ms, **0 lecture** sauf Statistiques (4) et Bestiaire (1).

Hauts-faits « 4,3 s » observé au tout premier passage : c'était le chargement **à froid** des 146 documents.
À chaud la page sort en ~0,6 s ; le rendu n'attend pas les images (ratios en cache / `aspectRatio` stocké) → pas de correctif nécessaire.

### 2.3 Images

| Lot | Avant | Après | Méthode |
|---|---:|---:|---|
| `images/emotes/` (85 PNG, 1254–2498 px, affichées ≤ 48 px) | 162 Mo | **20 Mo** | ≤ 384 px, PNG optimisé, **même nom** |
| `images/avatar/Pastel_*` (9 PNG 1254 px) | 13,9 Mo | 1,6 Mo | ≤ 384 px |
| `assets/img/grimorium-logo.png` (affiché ≤ 72 px, chargé au boot) | 252 Ko | 31 Ko | 256 px |
| `favicon.ico` (16→256 px) | 178 Ko | 7 Ko | 16/32/48 px |

La page Statistiques téléchargeait **10 Mo** d'émotes pour des icônes de 24 px ; c'est désormais ≈ 1,2 Mo.
Les URLs ne changent pas (rien à migrer dans Firestore) ; les originaux restent dans l'historique git.

---

## 3. Ce qui a été changé

### Performance
- **`pages.js` découpé** (380 Ko → 74 Ko, chargé au boot) : Statistiques → `features/statistics.js`, console MJ → `features/admin-console.js`,
  tous deux lazy via `FEATURE_MAP`. Le scope de stats demandé depuis le dashboard passe par `requestStatsScope()` / `takeRequestedStatsScope()`.
- **Chat lazy** : `core/adventure.js` importe `chat.js` après connexion ; le nettoyage passe par l'évènement `app:session-releasing`
  (plus d'import statique dans `auth.js`).
- **Sortable hors du boot** : `shared/rarity.js` charge `catalog-admin.js` à la demande.
- **Polices** : `index.html` ne charge plus que les 6 familles de l'UI ; les 12 polices décoratives + `free-page.css` sont chargées par
  `free-page.js` quand une page libre est affichée.
- **`shared/stylesheet.js`** : chargeur CSS lazy unique (`ensureStylesheet`, dédup, respect de l'ordre de cascade), utilisé par `navigation.js`
  (`FEATURE_CSS`) et `free-page.js` — remplace le code dupliqué de `navigation.js`.
- **Service worker** : réseau et cache interrogés en parallèle ; si l'ETag n'a pas changé, pas de réécriture du cache (moins d'I/O disque
  à chaque navigation) ; purge des anciens `?v=` seulement à la première mise en cache.
- Images (cf. 2.3).

### Code mort / hygiène
- **JS** : 4 381 lignes de fonctions jamais appelées supprimées (règle stricte : une seule référence dans tout le repo + HTML + tests),
  116 imports inutilisés retirés, 5 fichiers-stubs vides supprimés (`features/collection/{inspector,player,present,settings,table}.js`).
- **CSS** : −717 Ko (−18 %), −23 800 lignes (−26 %) via le nouvel outil `tools/css-unused.mjs` (une règle n'est supprimée que si
  **tous** ses sélecteurs sont morts ; classes construites dynamiquement détectées par préfixe/suffixe).
  Plus gros gains : characters.css (−314 Ko), npcs.css (−117 Ko), features.css (−71 Ko), shop.css (−57 Ko), histoire.css (−25 Ko).
- **Bug CSS corrigé** : dans `histoire.css`, un commentaire sans `/*` transformait du texte en sélecteur invalide → la règle
  « Modale mission V2 » était ignorée par le navigateur depuis son ajout.

| Volume | Avant | Après |
|---|---:|---:|
| `assets/js` | 8 416 Ko · 155,6 k lignes | 8 213 Ko · 151,3 k lignes |
| `assets/css` | 4 007 Ko · 93,1 k lignes | 3 290 Ko · 69,3 k lignes |
| Tests | 1 271 ✔ | 1 271 ✔ |

---

## 4. État des lieux structurel (chiffres)

| Indicateur | Valeur | Lecture |
|---|---:|---|
| Plus gros fichiers JS | vtt.js 903 Ko · spells.js 327 · shop.js 322 · free-page.js 313 · npcs.js 251 · statistics.js 234 | Monolithes par domaine |
| Plus gros CSS | vtt.css 778 Ko · characters.css 651 · shop.css 293 · features.css 278 (chargé au boot) | |
| Câblage UI | 1 198 `data-action` · 517 `data-xx-action` scopés · 508 `data-vtt-fn` · 5 `window.x =` | 3 systèmes vivants, legacy quasi éteint |
| `!important` | 1 397 | Guerre de spécificité |
| Couleurs hex en dur / `var(--…)` | 3 382 / 19 110 | Tokens majoritaires mais incomplets |
| `style="…"` dans les templates JS | 1 335 | Styles hors CSS, difficiles à thématiser |
| Imports directs `config/firebase.js` hors VTT | 3 | `account.js` (auth, légitime), `shop.js` (`deleteField`, légitime), **`chat.js` (requêtes complètes)** |

Le « spaghetti » ressenti vient surtout de **fichiers trop gros mêlant rendu HTML en chaîne, état, accès données et handlers**,
pas d'une absence d'architecture : la couche données (`firestore.js` + caches), la navigation lazy et le registre d'actions sont sains.

---

## 5. Gros chantiers recommandés (par ordre de rentabilité)

### 1. Catalogue boutique dénormalisé — **quota** (gain le plus fort)
- Constat : la 1re visite de la boutique dans une session froide lit **≈ 508 documents** (1 par objet). × joueurs × sessions.
- Proposition : document(s) `shop_catalog/{chunk}` (≈ 200 objets/doc, < 1 Mo) maintenus par le client MJ, sur le modèle existant
  `settings/dashboardSummary` + `dashboard-summary-maintainer.js` ; repli sur la collection si absent.
- Gain : 508 → ~3 lectures par joueur et par session. Coût : moyen (maintenance à l'écriture MJ). Règles Firestore : lecture du nouveau doc.

### 2. Vignettes d'images — **grille-pain / mobile**
- `images/illustrations` 160 Mo, `images/maps` 241 Mo ; collection / hauts-faits / PNJ affichent des cartes en grille avec l'image pleine.
  Décoder des PNG de 1 à 3 Mo pour des cartes de 200 px coûte RAM et CPU (tâches longues).
- Proposition : pour Cloudinary, URLs de transformation (`f_auto,q_auto,w_480`) dans les grilles, image pleine seulement en lightbox ;
  pour les images GitHub, générer une vignette `*-thumb.webp` à l'import (`github-folder.js`).
- Gain : ÷5 à ÷20 sur les octets image des grilles. Coût : faible à moyen. Risque : nul côté quota.

### 3. Fiche personnage : charger les onglets à la demande
- 1,9 Mo de JS au premier affichage, dont `spells.js` (327 Ko) et `free-page.js` (313 Ko) importés statiquement alors qu'ils ne servent
  qu'aux onglets Sorts et Bio.
- Proposition : `import()` dans le seam `charSession.renderTab` pour ces onglets.
- Gain : ≈ −640 Ko de parse sur la page la plus visitée. Coût : faible. Risque : actions `data-action` des onglets à enregistrer au chargement du module.

### 4. CSS : sortir le spécifique de page du boot puis tokeniser
- `features.css` (278 Ko, chargé au boot) contient des sections de pages (collection, fiche joueur, galerie hauts-faits, PNJ, histoire)
  → les déplacer dans `FEATURE_CSS` par page. `characters.css` (651 Ko) peut être scindé par onglet.
- Ensuite : remplacer progressivement les 3 382 hex en dur par des tokens, et réduire les `!important` fichier par fichier.
- Gain : ≈ −200 Ko de CSS au boot ; thème jour/nuit plus fiable. Risque : ordre de cascade → `ensureStylesheet({ before })` le gère.

### 5. VTT : poursuivre la décomposition
- `vtt.js` 903 Ko + `vtt.css` 778 Ko : 1,7 Mo parsés avant la première image de la table. Continuer `docs/vtt-decomposition.md`
  (inspecteur, tray, combat en modules chargés à l'ouverture du panneau).

### 6. Statistiques : 0 lecture en revisite
- La page relit 4 documents à chaque visite (≈ 300–430 ms + 4 lectures). Passer par `watchPageDoc` / cache TTL comme les autres pages.

### 7. Galerie Hauts-faits : rendu par lots
- 144 cartes / 3 641 nœuds en une passe → tâche longue de ~200 ms. Rendre la fenêtre visible + 1 écran, compléter en `requestIdleCallback`.

### 8. Uniformiser sans big-bang
- Règle pour tout nouveau code : `registerActions` (global) ou `bindScopedActions` (scopé), jamais de `window.*` ni `onclick`.
- `chat.js` : déplacer ses requêtes dans `data/firestore-queries.js` (seule vraie entorse à la règle « tout passe par la couche données »).
- Templates : remplacer les `style="…"` récurrents par des classes au fil des modifications.

### 9. Tests plus robustes aux refactors
- Une partie notable des 1 271 tests lit le **texte source** des fichiers (regex sur le code) : tout déplacement de code casse des tests
  sans changer le comportement (7 tests à adapter lors de ce découpage). Privilégier les tests sur les modules purs (`shared/*`, `*-calc.js`).

---

## 6. Vérification de non-régression (comparaison avant/après)

Méthode : même session, mêmes données. Les 21 pages et leurs 38 onglets ont été parcourus dans l'ancienne version (HEAD)
puis dans la nouvelle. Pour chaque élément affiché, 46 propriétés de style calculées plus la taille ont été comparées
(≈ 60 000 éléments), et toutes les erreurs console/JS ont été relevées.

- **Erreurs console / JS : 0** dans les deux versions.
- **Régression trouvée et corrigée** : l'outil de purge ne voyait pas les classes construites avec un préfixe court
  (`s-${source}`, `p-${etat}`). Les badges de source de la **Bourse** (fiche › Compte) et les pastilles de la frise **Saga**
  (Trame) avaient perdu leurs couleurs. Outil corrigé, purge refaite depuis les fichiers d'origine : identique à l'ancienne version.
- **Écarts restants, tous expliqués** (aucun lié au code) :
  - survol de souris (une seule carte ou ligne concernée, règles `:hover` identiques des deux côtés) ;
  - animations figées quand le panneau du navigateur est caché (barres de la chronologie, apparition du tableau de bord) ;
  - mise en page justifiée des Hauts-faits recalculée au fil du chargement des images (varie d'un chargement à l'autre) ;
  - focus du titre `h1` après navigation (dépend du focus de la fenêtre) ;
  - sous-onglet mémorisé différent au départ (Trame, PNJ, Bastion, Joueurs) : revérifiés sur la même sous-vue → identiques
    (même nombre de nœuds, même hauteur au pixel).
- Toutes les règles `ach-*` retirées visent des classes absentes du code (0 référence).
- Non couvert : modales, VTT, mobile, actions d'écriture (laissées aux tests manuels ci-dessous).

## 7. Outils ajoutés
- `node tools/css-unused.mjs` — rapport du CSS mort (`--verbose` pour le détail) ; `--write --all` pour purger.
- `shared/stylesheet.js` — `ensureStylesheet(file, { before })`.

## 8. Tests manuels à faire avant mise en prod
1. **Statistiques** : chaque onglet ; ouverture depuis un lien du tableau de bord (scope pré-sélectionné).
2. **Console MJ** (`admin`) : validation de sorts, réparations, rattachement / fusion de joueurs, ouvertures lazy.
3. **Pages libres** (bio de fiche, Guide, joueurs, diaporama) : polices décoratives bien appliquées (léger FOUT au 1er affichage, attendu).
4. **Chat** : apparaît après connexion, disparaît à la déconnexion, se relance au changement d'aventure.
5. **Admin raretés** (ouvre `catalog-admin` en lazy, tri par glisser).
6. **Survol visuel** des pages principales en jour et nuit (purge CSS : une classe construite d'une façon non détectée aurait perdu son style).
7. **Émotes** : chat, stats, bastion, VTT (dépôt sur un token avec zoom fort).
