# Audit qualité du code — décembre 2026

**Objectif** : un code sans copies à dix endroits, lisible, dont les erreurs se voient, et qui reste facile à modifier. Complète la section 5 de `audit-technique-2026-12.md` (code mort, lint, CSS mort : déjà traités) en se concentrant sur la **duplication**, les **bugs silencieux** et le **design system**.

Légende : ✅ fait dans cette PR · 🛠 à faire · ⚠️ bug réel (pas seulement du ménage)

Dernière mise à jour : 9 décembre 2026.

---

## 0. En un coup d'œil

| Domaine | État | Priorité |
|---|---|---|
| Lint JS (ESLint) | ✅ 0 erreur, 0 avertissement, règles `prefer-const` + `eqeqeq` ajoutées | — |
| Tests | ✅ 1 392, tous verts (+ `markup-hygiene.test.js` : boutons typés, aucun handler inline) | — |
| Duplication JS : copies exactes | ✅ 6 supprimées (dispatchers d'actions, 4 helpers) | — |
| Handlers inline bloqués par la CSP | ✅ 2 retirés ⚠️ | — |
| Variables CSS jamais définies | ✅ 23 → 0 (tokens ajoutés, 28 règles mortes retirées) ⚠️ | — |
| Duplication JS : mêmes helpers réécrits | ✅ accents/slugs ×37, clones ×18, or/heure/jour ×18 unifiés ; toasts gardés (justifié) | — |
| Erreurs avalées (`catch {}` vides) | ✅ 147 → 0 ; règle `no-empty` active | — |
| `<button>` sans `type` (valent `submit` dans un `<form>`) | ✅ 1 023 → 0, test de non-régression | — |
| Replis `var(--token, #hex)` inutiles (valeurs de nuit figées) | ✅ 1 281 → 0, contrôlé par le hook et la CI | — |
| Copies de helpers (lot 3) | ✅ clone JSON ×42, `plural` ×4, `pad2` ×5, taille UTF-8 ×3, ajustement des pages libres ×2 | — |
| Copies de helpers (lot 4) | ✅ pluriels en ligne ×322, signe ×5, identifiants aléatoires ×6, stores de pages ×2, admin à la demande ×3 | — |
| Couches z-index en dur | ✅ 47 → 0, rattachées à des familles `--z-*`, refusées en `--strict` | — |
| Points de rupture | 🛠 échelle déclarée (`@breakpoints` de `tokens.css`), 268 requêtes hors échelle à migrer écran par écran | 5 |
| Design system CSS (tokens inutilisés, valeurs en dur) | 🛠 lots 1-2 faits : 1 615 valeurs passées en token, contrôle CI ; restent 170 tailles, 439 hex de thème, 1 310 `!important` | 4 |
| Accessibilité des templates | ✅ 29 pseudo-boutons accessibles au clavier, 60 boutons nommés, `prompt()` remplacé | — |
| Fichiers géants | 🛠 `vtt.js` 18 900 lignes, `characters.css` 13 300, `vtt.css` 14 900 | au fil de l'eau |

L'architecture de fond est saine (couche données unique, registre d'actions, CSS chargé à la demande, modules purs testés). Les problèmes viennent surtout d'**helpers réécrits localement** au lieu d'être importés, et d'un **design system défini mais peu utilisé**.

---

## 1. ✅ Fait dans cette PR

### Duplication supprimée (comportement inchangé)
| Copie | Avant | Après |
|---|---|---|
| État « action en cours » (bouton désactivé, `aria-busy`, événement `app:action-settled`, toast d'échec) | 3 copies : `core/actions.js`, `shared/scoped-actions.js`, `features/vtt/vtt.js` | `shared/action-pending.js` (`runActionHandler`, `setActionPending`, `clearActionPending`) |
| Auteur d'une ligne d'historique d'inventaire (`actorUid`/`actorName`) | `inventory.js` + `shop.js` | `inventoryHistoryActor(user)` dans `shared/inventory-utils.js` |
| Identifiant d'état d'une affliction de sort | `spells.js` + `spells-calc.js` | exporté par `spells-calc.js` |
| Combinaison avantage/désavantage | `vtt-conditions.js` + `vtt-spell-effects.js` | exporté par `vtt-conditions.js` |
| « il y a X min » de l'Agenda | réécrit à la main | `timeAgo` de `shared/relative-time.js` (lit aussi les dates ISO) |

Vérifié dans le navigateur : les 11 modules touchés se chargent ; dispatchers global et scopé : bouton désactivé pendant la promesse, second clic ignoré, état rendu à la fin, événement de fin émis ; 0 erreur console.

### ⚠️ Handlers inline refusés par la CSP
La CSP (`script-src` sans `'unsafe-inline'`) **refuse** tout attribut `onclick=`, `onkeydown=`… Ils ne s'exécutent jamais et lèvent une erreur CSP à chaque déclenchement.
- `vtt-mini-fiche.js` : « Entrée valide le montant » du Compte ne marchait pas → remplacé par un écouteur délégué.
- `npcs.js` : `onsubmit="return false"` du formulaire d'équipement manuel → retiré (le formulaire n'a ni bouton submit ni soumission implicite possible).
- Il n'en reste **aucun** (`grep -rnoE '\son[a-z]+="' assets/js index.html`).

### Lint plus strict
- `prefer-const` : 34 `let` jamais réassignés passés en `const` (correctif automatique d'ESLint, qui ne convertit que si aucune réassignation n'existe, + 3 déclarations multiples scindées à la main).
- `eqeqeq` (mode `smart`, `== null` reste permis) : 3 `==` corrigés dans `agenda-view.js`.
- Un test qui lisait `let _cart` dans le source accepte désormais `const`.

### Nouvel outil : `node tools/css-vars.mjs`
Liste les variables CSS lues sans repli et définies nulle part (CSS, HTML, `style="--x:…"` des templates, `setProperty`). Voir section 2.

---

## 1 bis. ✅ Lot 3 — audit général (suite)

Nouvelle passe complète : lint (0), tests (verts), CSS mort, variables, tokens, puis détection des fonctions recopiées (corps normalisés identiques + helpers homonymes définis dans 3 fichiers ou plus). Les grosses copies avaient déjà été traitées ; ce lot vise ce qui restait de **mécanique et sûr**, et pose des **garde-fous** pour que ça ne revienne pas.

### ⚠️ Bugs corrigés
| Bug | Cause | Correctif |
|---|---|---|
| Hauts-faits : les dates de début/fin d'un chapitre (en-tête « 3 mars — 9 avril ») affichaient **la veille** | `new Date(minuit local).toISOString()` = 23 h UTC la veille, en France | `localDayKey()` de `shared/format.js` |
| 404, mentions légales, CGU, page d'action d'auth : `tokens.css`, `base.css`, `legal.css`, `auth.css` chargés en `?v=20260919` depuis trois mois | `tools/bump-assets.mjs` ne mettait à jour qu'`index.html` (et le service worker purge les autres versions d'un même fichier à chaque visite) | L'outil met à jour les 5 pages HTML |

### `<button>` sans `type` : 1 023 → 0
Sans `type`, un bouton vaut `submit` : posé dans un `<form>`, un clic (ouvrir un menu, retirer une ligne) soumettrait le formulaire. Ajout de `type="button"` par un script qui analyse chaque balise en sautant les `${…}` (1 017 balises, multi-lignes comprises), plus 5 à la main ; les 8 balises dont des attributs viennent d'une variable (`${base}`, `${attrs}`…) ont été vérifiées à la main. Le seul bouton qui soumettait **volontairement** un formulaire sans le dire (réponse rapide de la messagerie) porte maintenant `type="submit"`. Aucun sélecteur CSS ni JS ne dépendait de l'absence de `type`.
**Garde-fou** : `tests/markup-hygiene.test.js` échoue sur tout nouveau `<button>` sans type, et sur tout handler inline (`onclick=`…, refusé par la CSP).

### Replis `var()` inutiles : 1 281 → 0
`var(--text, #e8edf4)` alors que `tokens.css` définit `--text` sur `:root` : le repli ne sert **jamais**, et il ment (valeur de nuit recopiée, qui ne suit ni le thème jour ni les retouches du token : `--gold-2` avait 90 replis à l'ancienne valeur). `node tools/css-vars.mjs --fix-fallbacks` les retire (22 feuilles, `vtt.css` 573) ; `character-print-sheet.css` est exclue (chargée seule dans la fenêtre d'impression). Vérifié dans le navigateur : les 162 tokens de `:root` se résolvent dans les deux thèmes, rendu identique par construction. Effet de bord utile : le compteur « hex de thème » de `css-tokens` passe de 705 à 439, ces replis y étaient comptés.
**Garde-fou** : `css-vars --strict --fallbacks` dans le hook et la CI.

### Copies supprimées (comportement inchangé)
| Copie | Avant | Après |
|---|---|---|
| `JSON.parse(JSON.stringify(x))` | 42 appels inline dans 16 fichiers | `jsonClone` de `shared/clone.js` (même sémantique ; `undefined` ne lève plus d'exception) |
| Ajustement d'une page libre sous 1 Mo (mesure + recompression par paliers) | `diapo.js#_fitDiapo` ≡ `world.js#_fitWorldPage` | `fitFreePageToDoc(page, safeBytes)` dans `shared/free-page.js` |
| « 3 sorts » / « 1 sort » | 4 `_plural` identiques (conditions VTT, émotes, système de sorts, Histoire) | `plural(n, singulier, pluriel?)` de `shared/html.js`, testé |
| Taille UTF-8 | 3 (`diapo`, `world`, `free-page`) | `utf8Length` de `shared/html.js`, testé |
| Deux chiffres (`07`) | 5 (`_pad2`, `two`, `pad`) | `pad2` de `shared/format.js`, testé |
| Jour local du Compte (`todayIso`) | réécrit à la main | `localDayKey` |
| Écart en jours calendaires de la messagerie | 2 (`chat.js`, `chat-format.js`) | `calendarDaysAgo` de `chat-format.js`, testé |

### CSS mort
39 règles du Bestiaire (`bst-def-*` d'une ancienne grille de défenses, `bst-ca6`, `bst-mini2`…) et `pp-bio-legacy` (Joueurs, Personnages) : ≈ 5 Ko retirés par `css-unused --write --all`.

### Restent (repérés par cette passe)
| Constat | Mesure | Piste |
|---|---|---|
| ✅ Pluriels écrits en ligne `${n > 1 ? 's' : ''}` | ≈ 470 | **Lot 4** : 322 convertis ; restent les accords en milieu de phrase |
| ✅ Signe d'un nombre (`+3`) | 6 helpers + `modStr` | **Lot 4** : 5 identiques → `signedNumber` |
| ✅ Identifiant aléatoire | 6 replis UUID | **Lot 4** : `randomId()` |
| ✅ `_isPlain` | 2 | **Lot 4** : `isPlainObject` |
| ✅ Repli `var(--x, …)` dans les templates JS | 16 | **Lot 4** : 11 retirés (les 5 autres visaient des variables locales, ou vivaient dans `map.css`, désormais contrôlée) |

---

## 1 ter. ✅ Lot 4 — points restants

### Copies supprimées (comportement inchangé)
| Copie | Avant | Après |
|---|---|---|
| Pluriels écrits en ligne `${n} mot${n > 1 ? 's' : ''}` | 322 dans 52 fichiers | `plural(n, 'mot')` (même sortie, octet pour octet). Seules les expressions qui lient plus fort que `>` ont été converties : avec `a \|\| b` ou un ternaire, l'original ne comparait qu'une partie de l'expression. Restent ≈ 150 accords au milieu d'une phrase (« trouvée${n > 1 ? 's' : ''} »), lisibles tels quels |
| Signe d'un nombre (`+3`, `0`, `-2`) | 5 helpers identiques (`characters`, `shop`, `npcs`, `vtt`, `vtt-chat`) | `signedNumber` de `shared/format.js` ; une valeur illisible donne `0` (avant : `null` ou `NaN` dans 3 copies). Gardés : `modStr` (`+0`), `_fmtSigned` des sorts (`+0`, `parseInt`), `condition-admin` (signe moins typographique), `shop-item-editor` (`parseInt`) |
| UUID avec repli | 6 (`statistics`, `stats`, `recipes`, `vtt`, `vtt-music`, émotes) | `randomId()` de `shared/ids.js`. Les identifiants à préfixe ou horodatage (`bld_…`, `c_<ts>_…`, ≈ 30) restent écrits sur place : leur format est déjà stocké en base |
| Store « pages live » (abonnement, promesse « prêt », rappels) | `character-pages.js` ≡ `world-pages.js` | `createLivePageStore(col, { mapDoc })` de `shared/live-page-store.js` ; API publique inchangée |
| Modales et toasts chargés à l'ouverture d'un écran MJ | 3 copies (`character-rules`, `equipment-slots`, `armor-set-settings`) | `loadAdminUi()` de `shared/admin-ui.js` (les modules restent purs à l'import, testés sous Node). `spell-system.js` garde le sien : il charge aussi Firestore et enregistre ses actions |
| `_isPlain` | 2 (`stats-journal`, `stats-pending`) | `isPlainObject` de `shared/clone.js` |

### Feuille de la Carte remise dans le rang
`features/map/map.css` vivait hors de `assets/css` et se chargeait par un `<link>` écrit à la main, **sans `?v=`** (aucun bump ne l'invalidait) et **hors de tous les outils CSS** (mort, tokens, replis). Déplacée en `assets/css/map.css`, chargée par `ensureStylesheet('map.css')` : versionnée, dédoublonnée. Au passage : 14 durées identiques à un token, 4 replis inutiles, 1 règle morte (`.map-panel__hint`).

### z-index : 47 couches en dur → 0
Chaque couche est rattachée à une famille déclarée dans `tokens.css`, à **valeur identique** (`calc(var(--z-chat) + 10)` = 840), vérifié dans le navigateur sur les 39 expressions distinctes. La carte de qui recouvre quoi se lit maintenant au même endroit :

| Famille | Base | Contenu |
|---|---|---|
| `--z-chat` | 830 | messagerie : onglet, échos, tiroir, menus (830-855) |
| `--z-back-top` | 850 | bouton « haut de page » |
| `--z-page-drawer` | 940 | tiroir des Statistiques |
| `--z-cart` | 1080 | panier et fiche produit de la boutique |
| `--z-floating` | 1200 | bulles et menus flottants en page (1200-1450) |
| `--z-free-page` | 4500 | éditeur de pages libres, calques de scène (4500-7000) |
| `--z-lightbox` + n | 10000 | commandes de visionneuse, bandeau de consentement, éditeur Quill actif |
| `--z-status` | 11800 | bandeaux d'état : synchro, réseau, Verr. Maj, mise à jour |
| `--z-free-page-menu` / `-bar` | 12000 / 22000 | éditeur de pages libres : menu contextuel, barre d'outils et popovers, barre du Diaporama |
| `--z-top` | 100000 | invite de rotation du VTT, lien d'évitement |

**Garde-fou** : `css-tokens --strict` refuse désormais tout `z-index` ≥ 500 en dur. **À vérifier** (observé, non corrigé) : le panier et la fiche produit (1080-1090) passent au-dessus des modales (1000) ; aucune modale n'est ouverte depuis le panier aujourd'hui, mais une future le serait dessous.

### Points de rupture : échelle déclarée
`tokens.css` déclare l'échelle en tête (`@breakpoints 480 640 768 900 1100 1280`, 768 étant la bascule de l'app vers la barre du bas) et `node tools/css-tokens.mjs --media` liste les 268 requêtes hors échelle (760 ×44, 720 ×30, 560 ×22…). **Pas de migration de masse** : passer de 760 à 768 change la mise en page de 761 à 768 px. Chaque écran migre quand on le retouche, en vérifiant la mise en page aux largeurs touchées.

### Écarté : un `openDrawer()` partagé
Les 6 tiroirs ne partagent pas de code à extraire : chacun est un gabarit **déclaratif** rendu par sa page à partir de son état (`detailOpen`, `STORE.room`, `_cartOpen`…), avec son voile en `<button>` et sa fermeture par action. Un helper impératif (focus, Échap, voile) obligerait à réécrire les 6 écrans pour un gain nul en lignes : à reconsidérer seulement pour un tiroir **nouveau**.

### Restent, et pourquoi
| Point | Ce qui bloque |
|---|---|
| Couleurs du thème jour : données (couleur de joueur, KPI), rareté et forme d'arme, `vtt.css` | Lot 5 : composants sombres → îlots `.theme-night` (24 → 0). Lot 6 : couleurs de données plafonnées par `--tx-cap` (12 → 0), `vtt.css` en `--*-tx`, défauts de nuit. Reste : mesure connecté (`contrastScan`) |
| Typographie (171 tailles, 4 900 déclarations) | ✅ Lot 7 : échelle de 11 crans tirée de l'usage ; 2 313 tailles en px sur un token (1 226 arrondies de ≤ 0,5 px) ; `rem` laissés (suivent la racine) ; `css-tokens --strict` refuse un demi-pixel |
| `!important` (1 310) | Chaque retrait dépend de la spécificité de règles concurrentes : au fil des retouches, avec contrôle visuel |
| `style="…"` dans les templates (≈ 1 300) | Beaucoup sont des valeurs dynamiques légitimes (`--c:${couleur}`) ; les autres migrent avec leur écran |
| Fichiers géants (`vtt.js` 18 900 lignes, `vtt.css` 14 800, `characters.css` 13 300) | Découpage par panneau quand on y travaille : un découpage à froid ferait un diff illisible sans gain de comportement |

---

## 2. ✅ Variables CSS jamais définies (bugs d'affichage silencieux)

### Le problème
`background: var(--surface-4)` avec `--surface-4` défini nulle part rend la déclaration invalide : le navigateur prend la valeur héritée ou initiale, **sans erreur**. Exemple : les interrupteurs de la fiche et du VTT (`.eqs-sw`, `.at-sw`, `.wf-sw`, `.ss2-switch`, `.vtt-ins-switch`) avaient une **piste transparente** à l'état « éteint » : seul le rond blanc était visible.

### ✅ Fait — 23 → 0
| Variable | Correction |
|---|---|
| `--surface-4`, `--blue-light`, `--teal`, `--teal-dim`, `--amber-tx` | **Ajoutées à `tokens.css`**, thème nuit et thème jour (intention claire : un cran de surface au-dessus de `--surface-3`, un bleu et un ambre lisibles en texte, une couleur sarcelle) |
| `--font-ui` / `--font-title` | `--font-body` / `--font-display` |
| `--bg` | toujours en repli de `--surface-sunken` (défini) : repli inutile retiré |
| `--bg-base` | `--surface-page` (Histoire), `--surface-sunken` (onglets et champs des matrices de sorts) |
| `--text-primary` / `--text-secondary` / `--border-subtle` | `--text` / `--text-muted` / `--border` (aide des raccourcis) |
| `--spell-violet` / `--spell-gold` | `--arcane` / `--amber` (cartes de sort ; le liseré « préparé » est enfin doré) |
| `--neg` | `--crimson` (badge « Vulnérable ») |
| `--vital-c`, `--t-color`, `--rez-c`, `--elem-*`, `--hero-col`, `--pod-accent` | Lues seulement par des **règles mortes** (classes rendues par aucun template) : 28 règles retirées (`.vtt-ms-vital*`, `.vtt-token-ring`, `.cs-v3 .elem-chip`, `.inv-card-hero-icon`, `.stats-pod-icon`, 4 `@keyframes` orphelines) + le bloc JS mort qui cherchait `.elem-chip[data-elem-id]` |

Vérifié dans le navigateur, thèmes nuit et jour : composants rendus avec les vraies feuilles, valeurs calculées résolues, contraste lisible (dont l'ambre « Immunité » en thème jour).

**Angle mort de `css-unused`** : ces règles mortes lui échappaient, parce qu'un nom de classe cité ailleurs dans le JS (un `querySelector` mort, un préfixe dynamique `` `vtt-ms-${x}` ``) suffit à la garder « vivante ».

---

## 3. Priorité 2 — Mêmes helpers réécrits à la main

Ce n'est pas du copier-coller exact (l'outil ne trouve que 12 corps identiques), mais **la même intention codée N fois avec de petites variantes** — le pire cas pour la maintenance : on corrige une copie, les autres gardent le bug.

| Intention | Copies | Helper existant ou à créer | Piège |
|---|---|---|---|
| ✅ Minuscules sans accents, et slugs (« Épée longue » → `epee-longue`) | 37 recopies dans 31 fichiers | **Fait** : `foldText` et `slugify` dans `shared/html.js` (`_norm` s'appuie dessus), testés (`tests/text-fold.test.js`) ; chaque site garde ses étapes propres (`.trim()`, espaces…) | Équivalence vérifiée sur des entrées piégeuses. Seul reste `spell-validation.js#_labelKey`, de sémantique différente (ne garde que les lettres) |
| ✅ Clone profond | 18 copies (helpers locaux ou inline) | **Fait** : `shared/clone.js` → `jsonClone` (sémantique « données », 13 sites) et `deepClone` (`structuredClone`, 5 sites) ; chaque site garde sa sémantique | ≈ 80 appels inline `JSON.parse(JSON.stringify(…))` restent : à remplacer au fil des retouches |
| Toast « … · Annuler » | 4 : `agenda.js`, `collection/runtime.js`, `histoire.js`, `vtt-conditions-config.js` | **Gardés, volontairement** | Ce n'est pas le même besoin que `showNotif` : toasts dans le pied d'une modale d'admin (Histoire, conditions VTT), ou propres à une sous-app au style dédié (Agenda, Collection, qui empile 3 toasts). `showNotif` les déplacerait en haut d'écran et remplirait l'historique des notifications |
| ✅ Formatage or / heure / jour | Or : `_fmtOr`, `_fmtPo`, `formatGold` et 3 `${…} or` ; heure `HH:MM` ×4 ; clé de jour locale `AAAA-MM-JJ` ×9 ; « … PO » de l'artisan ×2 | **Fait** : `shared/format.js` (`formatGold`, `goldLabel`, `formatClock`, `localDayKey`), testé (`tests/format.test.js`) ; `formatPo` exporté par `artisan-sim.js`. ⚠️ Bug corrigé : l'Artisan, le démontage (mini-fiche VTT) et la Collection dataient avec `toISOString()` (jour UTC) → la veille entre 0 h et 2 h | L'or s'affiche partout avec au plus 2 décimales (avant : 3 dans la boutique et le butin). Laissés : les ≈ 40 `toLocaleString('fr-FR')` et appels de date natifs (options propres à chaque écran, pas de logique copiée) ; les convertisseurs de timestamp (`toMillis`, `vttLogTimeMs`, `_ms`…) dont les cas limites diffèrent (0, `NaN`, `null`, sentinelles) ; les `toISOString().slice(0, 10)` des noms de fichiers d'export et de la chronique (UTC voulu) |
| « il y a X » | 1 restante : `aventures.js#_relativeDay` (jours calendaires, à garder) | `shared/relative-time.js` | — |
| ✅ `String(n).padStart(2,'0')` | 5 | **Fait** : `format.js#pad2` | Restent des `padStart` en ligne dans des templates (lisibles tels quels) |
| ✅ Taille UTF-8 d'une chaîne | 3 | **Fait** : `html.js#utf8Length` | `collection/data.js` et `collection-index-model.js` gardent leur repli sans `TextEncoder` (exécutés aussi hors navigateur) |
| ✅ Pluriel « 3 objets » | 4 helpers | **Fait** : `html.js#plural` | La Chronologie (`n === 1`, donc « 0 jours ») et `story-mission-sheet` (mot seul) gardent le leur |
| ✅ Identifiant aléatoire | 6 replis UUID | **Fait** (lot 4) : `shared/ids.js#randomId` | Identifiants à préfixe ou horodatage conservés (format stocké) |
| `clamp` | 6 | — | Sémantiques différentes (coercition `Number()||0` ou non) : unifier seulement les identiques |
| ✅ Store « pages live » (cache + prêt + écouteurs) | `character-pages.js` ≡ `world-pages.js` | **Fait** (lot 4) : `shared/live-page-store.js` | — |
| ✅ Admin chargé à la demande (`_ensureAdminUi`) | 3 (le 3ᵉ : `armor-set-settings.js`) | **Fait** (lot 4) : `shared/admin-ui.js#loadAdminUi` | — |
| ❌ Tiroirs latéraux + voile | ≥ 6 | **Écarté** (lot 4) | Gabarits déclaratifs rendus par chaque page, sans code commun à extraire (voir 1 ter) |

**Règle pour le nouveau code** : avant d'écrire une fonction de 1 à 5 lignes sur des chaînes, nombres ou dates, chercher dans `shared/html.js`, `shared/relative-time.js`, `shared/local-storage.js`, `shared/notifications.js`, `shared/modal.js`.

---

## 4. Priorité 3 — Bonnes pratiques JS

| Constat | Mesure | Action |
|---|---|---|
| ✅ `catch {}` vides | 147 → **0** | **Fait** : 103 silences voulus portent un commentaire (stockage indisponible, déjà désabonné, input sans sélection…) ; 44 erreurs cachées (rendu, calcul, chargement, écriture Firestore) sont journalisées : `console.warn` (36), `console.debug` dans les calculs par objet (8). Règle ESLint `no-empty` active : un nouveau `catch {}` muet fait échouer le lint |
| ✅ Accès Firestore hors de `data/firestore.js` | `shared/stats.js` | **Examiné : exception assumée, documentée dans CLAUDE.md.** Il écrit des `increment()` dans un document capturé au début du tampon (90 s) ou relu d'un journal local après plantage, parfois d'une autre aventure ; `saveDoc`/`updateInCol` visent l'aventure courante et recopient le patch (avec ses `increment()`) dans le cache mémoire. Ses écritures de résumé (`statsRollups`) passent déjà par la couche. `error-sensor.js`, `account.js` (`auth`) et `shop.js` (`deleteField`) restent acceptables |
| ✅ `<button>` sans `type` | 1 023 → 0 | **Fait** (lot 3), test de non-régression |
| `style="…"` dans les templates JS | ≈ 1 295 | Classe CSS, ou variable CSS seule (`style="--c:${x}"`) pour une valeur dynamique |
| `prompt()` natif | `rich-text-quill.js` (texte alternatif d'image) | `promptModal` de `shared/modal.js` |
| `innerHTML` | 527 affectations | OK si la valeur passe par `_esc` ; la CSP bloque les scripts injectés. Pas d'action globale |
| 4 systèmes de câblage d'UI | `data-action`, `data-xx-action`, `data-vtt-fn`, écouteurs directs | Pas de migration de masse ; le nouveau code utilise `registerActions` / `bindScopedActions` |

---

## 5. Priorité 4 — Design system CSS

### Mesure
`node tools/css-tokens.mjs` donne l'état à jour (valeurs en dur par échelle, hex de thème, points de rupture).

| Échelle | Avant | Après le lot 1 | Reste en dur |
|---|---|---|---|
| Tailles de police `--fs-*` | 0 utilisation | **661** | 4 879 (170 valeurs distinctes, px et rem mêlés) |
| Durées `--dur-*` | 0 utilisation | **942** (+ `--dur-quick` 0.12s, la plus employée avec 0.15s) | 625 (.1s, .14s, .16s, .18s, .2s…) |
| Couches `z-index` `--z-*` | 30 | **42** → 89 (lot 4) | 0 valeur ≥ 500 sans token |
| Hex identiques à un token qui change en thème jour | 583 | 439 (après retrait des replis `var()` inutiles, lot 3) | à traiter au cas par cas (voir plus bas) |
| Points de rupture | — | — | 69 largeurs `@media` distinctes |

### ✅ Lot 1 — valeurs identiques à un token (aucun changement de rendu)
- `tools/css-tokens.mjs --fix` remplace toute valeur **exactement égale** à un token : taille de police en px (pas les rem : la racine varie de 16 à 19 px), **première** durée de chaque transition/animation (jamais le délai), couche z-index ≥ 999. 1 615 remplacements dans 35 feuilles.
- Preuve : chaque `var()` réinjecté avec la valeur de son token redonne le fichier d'origine à l'identique (0 différence sur 35 fichiers) ; dans le navigateur, les 1 637 déclarations à token des 35 feuilles sont toutes conservées et chaque token se calcule à la valeur d'avant.
- Exclus : `character-print-sheet.css`, chargé seul dans la fenêtre d'impression (sans `tokens.css`, un `var()` y serait invalide).
- **Garde-fou** : `css-tokens --strict` dans le hook et la CI refuse une nouvelle valeur en dur identique à un token (`--fix` la corrige).

### ✅ Lot 2 — couleurs du thème jour, mesurées au contraste réel
- Outil : `tools/contrast-scan.js` (snippet de console) liste les textes sous 4.5:1 dans les deux thèmes.
- `--gold-2` n'avait pas de valeur jour (#7eb0ff : 1.7:1 sur le fond jour, 352 usages dont 279 en texte) → `#1d4ed8` (5.2 à 6.7:1). Mesuré sur 6 pages : 13 sortes de textes illisibles corrigées, 0 nouvelle. Deux survols de la boutique qui forçaient un texte foncé passent en blanc le jour.
- Toast « Nouvelle version disponible » : fond de nuit en `rgba()` → variante jour.
- `--text-dim` jour `#5b6b7f` → `#536276` (4.24 → 4.84:1 sur le fond de page).
- **Texte / remplissage** : `--amber` et `--emerald` n'ont pas de valeur jour et servent aussi de fonds vifs. Règle : `color:` lit `--amber-tx` / `--emerald-tx` (identiques la nuit, `#8a5a00` / `#036b4f` le jour, ≥ 4.6:1), les fonds gardent `--amber` / `--emerald`. 244 déclarations converties (simulées puis mesurées sur 13 pages : 0 régression). **`vtt.css` exclu** (68 déclarations) : textes en partie sur des voiles sombres au-dessus de la carte, à mesurer dans le VTT avant de convertir.
- **Page Joueurs** : `--bg` n'existe nulle part, le repli `#080d15` restait le fond même le jour sous un texte qui suit le thème (1.25:1). Palette locale passée en variables (`--pp-bg`, `--pp-avatar`, `#7eb0ff` → `--gold-2`, nuit identique) + variante jour. Galerie : 7 → 2 sortes de textes sous le seuil.
- **Statistiques** : palette `--s2-*` de nuit sous des panneaux qui suivent le thème (titres à 1.04:1) → variante jour.
- **Contenu riche affiché** (bios, trame, fiches) : lisait les variables de l'éditeur (`--rtq-*`), définies seulement dans l'éditeur → replis de nuit ; variante jour hors éditeur.
- **Hauts-faits** : filtres joueurs/mission et boutons actifs (bleus pâles ≈ 1.1:1) → variante jour.
- Mesure finale (sortes de textes sous le seuil, jour) : fiche perso 13 → 7, Hauts-faits 9 → 3, Joueurs 9 → 2 ; nuit inchangée partout.
- **Reste** : couleurs venues des données (couleur de joueur, KPI des stats écrits en `style=""` par le JS : à adapter côté JS), couleurs saisies par les auteurs dans le contenu riche, couleurs de rareté et de forme d'arme en dur (fiche, boutique), libellé de menu actif à 4.05:1, `vtt.css`. Collection et éditeur Quill = îlots sombres voulus (décision de design). Nuit : `--pp-dim` à 3.28:1 (Joueurs), bouton primaire blanc sur `#4f8cff` à 3.22:1.

### ✅ Lot 5 — îlots sombres (`.theme-night`)
**Cause** : beaucoup de composants sont dessinés en sombre (fond fixe `#0d1520`, `rgba(8,13,21,.8)`…) mais écrivent leur texte avec les tokens (`var(--text)`, `var(--text-dim)`), qui passent au foncé en thème jour → texte foncé sur fond sombre (1.1 à 3:1). Le compte de hex ne le voit pas : c'est le **mélange** fond fixe / texte de thème qui casse.

**Mécanisme** : `tokens.css` déclare la palette de nuit sur `:root, .theme-night`. Le thème jour ne redéfinit les tokens que sur `<html>` : un élément `.theme-night` les redéclare avec les valeurs de nuit, que tout son sous-arbre hérite. `base.css` y relance aussi `color: var(--text)` (sinon un texte sans couleur propre hérite de la couleur déjà calculée hors de l'îlot) et `color-scheme: dark`.

**Règle** :
- fond **fixé en sombre** → `theme-night` sur la racine du composant (son fond ne bouge pas, son texte s'aligne : c'est la plus petite correction, pas une refonte) ;
- fond qui **suit le thème** → le texte suit aussi (variante jour, ou `--*-tx` pour un texte coloré) ;
- îlot fait de couches **translucides** → fond opaque `var(--surface-1)` en thème jour seulement (le `var()` y vaut la nuit), sinon la modale claire transparaît.

**Appliqué** :
- **Îlots** : messagerie (tiroir, languette, échos, 4 menus flottants) ; éditeur de pages libres (racine + 5 calques ouverts sur `<body>`) ; visionneuse des Hauts-faits ; sélecteur d'équipement et formulaire manuel des PNJ ; menu du brouillard VTT ; infobulle de relation (Joueurs) ; voiles sur image (actions et indice d'image de la boutique, recadrage, légende de galerie, indice du héros du Guide) ; pastilles de dossier VTT, sélecteur des Statistiques, initiales et avatars sombres du VTT.
- **Variante jour** : bandeaux réseau et synchro (même traitement que le toast « Nouvelle version »).
- **Texte clair fixe sur surface de thème** (initiales, pastilles, segments actifs) : variante jour ; nouveaux tokens `--arcane-tx` (`#6d28d9`) et `--crimson-tx` (`#b91c1c`) sur le modèle de `--amber-tx`.
- Messagerie, nuit comprise : gris secondaire `#62718a` (3.71:1) → `var(--text-dim)` de l'îlot (5.52:1).
- 3 règles mortes que l'outil ne voyait pas (suffixe dynamique `${x}-edit`) : `.pp-card-image-wrap`, `.npc-portrait-edit`, `.bst-panel-img-edit`.

**Mesure** (`contrastScan(racine)`, scanner désormais chargeable par `<script>` : la CSP refuse `eval`) : messagerie rendue avec des messages factices, 0 texte sous le seuil dans les deux thèmes (avant : « Aucun message » à 2.95:1 le jour, gris secondaire à 3.71:1 jour et nuit) ; 14 composants montés avec leurs vraies feuilles sur une surface de modale : **24 textes sous le seuil en jour → 0**, nuit 0 → 0. **Non vérifié connecté** : les mêmes écrans avec de vraies données.

**Reste** : traité au lot 6 ci-dessous, sauf les couleurs saisies dans le contenu riche (choix de l'auteur). Le compteur « hex = token de thème » (439) compte aussi les îlots, où le hex fixe est voulu : ce n'est plus un indicateur de défaut.

### ✅ Lot 6 — couleurs venues des données, ambre/émeraude du VTT, défauts de nuit
**Cause** : une couleur de donnée (rareté, joueur, groupe, stat, type de dégâts, forme d'arme…) est posée par le JS dans une variable (`--rar`, `--c`, `--rc`…) ou un `style="color:…"`. Choisies pour la nuit, ces teintes sont claires : `#f4c430` en texte fait 1.45:1 sur fond clair.

**Mécanisme** : token `--tx-cap` (1 la nuit et dans les îlots, `.48` le jour) et `color: oklch(from <couleur> min(l, var(--tx-cap)) c h)` : **même teinte, même saturation, luminosité plafonnée** (oklch l ≤ .48 ⇒ ≥ 4.5:1 sur les fonds jour). Une seule règle couvre toutes les couleurs, y compris celles que le MJ choisit (raretés, types de dégâts).
- **CSS** : 146 règles dont le texte prend une variable posée par le JS reçoivent une variante `:where([data-theme="light"]) <sélecteur>` en fin de feuille (17 feuilles). `:where()` garde la spécificité d'origine : un `:hover`, un `.is-off` ou une règle plus précise gardent la main. Exclues : `vtt.css`, `chat.css`, pages libres et contenu riche (îlots ou couleurs d'auteur), règles sur fond sombre fixe, règles qui ont déjà une variante jour.
- **JS** : `textColor(c)` (`shared/format.js`, testé) pour les `style="color:${…}"` de données : Hauts-faits, fiche (style de combat, raretés), sorts (portée, zone, forme), PNJ, Trame, carte d'action de sort. Hors VTT (fond sombre).

**Aussi** : `vtt.css` ambre/émeraude en texte → `--amber-tx` / `--emerald-tx` (64 règles, aucune sur fond sombre fixe ; identiques la nuit) ; menu actif `--gold` → `--gold-dark` le jour (4.0 → 4.9:1) ; nuit : `--pp-dim` `#56657a` → `#74859d` (2.9-3.3 → ≥ 4.6:1), bouton `.btn-gold` en dégradé `#3a73eb → --gold-dark` (texte blanc 2.6-3.2 → ≥ 4.3:1).

**Mesure** (`contrastScan`) : 15 composants à couleur de donnée montés avec 5 couleurs claires réelles : **12 textes sous le seuil en jour → 0**, nuit 0 → 0 ; bouton, menu actif, gris du Roster, pastilles VTT : 0 dans les deux thèmes ; dans un îlot, `--tx-cap` revaut 1 (couleur de nuit intacte). **Non vérifié connecté.**

### Reste à faire, dans l'ordre
1. **Couleurs qui ne suivent pas le thème jour** — composants sombres traités en îlots (lot 5), couleurs de données plafonnées (lot 6). Reste : mesure connectée page par page (583 hex identiques à `--text`, `--gold`, `--crimson`…). Le compte de hex n'est qu'un indice : des fonds de nuit sont aussi écrits en `rgba()` (ex. le toast « Nouvelle version disponible », illisible en thème jour). La mesure fiable est le **contraste réel** de chaque texte sur son fond, page par page, dans les deux thèmes (couper les transitions avant de mesurer : dans un onglet en arrière-plan elles restent figées sur leur valeur de départ). Le remplacement change le thème jour, donc **pas d'automatisation** : composant par composant, en vérifiant les deux thèmes (un texte clair sur une image sombre doit rester clair).
2. ✅ **Typographie** (lot 7) — **mesure** : 4 900 `font-size`, 171 valeurs ; usage dense entre 9 et 14 px, dont 45 % en demi-pixel (11,5 ×564, 12,5 ×449, 10,5 ×445, 9,5 ×264). **Échelle** (`tokens.css`) : `--fs-4xs` 9 · `--fs-3xs` 10 · `--fs-2xs` 11 · `--fs-xs` 12 · `--fs-dense` 13 · `--fs-sm` 14 · `--fs-base` 16 · `--fs-md` 18 · `--fs-lg` 20 · `--fs-xl` 26 · `--fs-2xl` 34 (pas de 1 px dans la zone dense : 8 crans n'y suffisaient pas sans changer la densité). **Appliqué** aux tailles en **px** : 1 087 identiques + 1 226 arrondies de ≤ 0,5 px (demi-pixel → cran supérieur : lisibilité) → token, dans 22 feuilles. **Pas les `rem`** (≈ 2 200) : la racine vaut `clamp(16px, 0.35vw + 14px, 19px)` et l'option « texte large » la change ; les passer en px réduirait le texte sur ordinateur et casserait l'option. **Restent hors échelle** (320 en px, à > 0,5 px d'un cran) : 15 ×81, 17 ×43, 19 ×29, ≤ 8 px ×79, titres décoratifs ≥ 21 px — choix de design, au cas par cas. **Garde-fou** : `css-tokens --strict` (hook, CI) refuse une taille px à ≤ 0,5 px d'un cran. **Non vérifié connecté** : un texte qui gagne 0,5 px peut passer en « … » là où il tenait au pixel près.
3. ✅ **z-index** : les 47 couches ad hoc sont rattachées à des familles `--z-*` (lot 4, voir 1 ter).
4. **Points de rupture** : échelle déclarée dans `tokens.css` (lot 4) ; 268 requêtes hors échelle, `css-tokens --media` les liste. Migration écran par écran.
5. `!important` : **1 309** (vtt 295, characters 254, histoire 169, features 107, shop 105) — baisser en corrigeant la spécificité, au fil des retouches.
6. Taille : `vtt.css` 14 900 lignes, `characters.css` 13 300 — à découper par panneau / onglet.

---

## 6. ✅ Accessibilité des templates

`shared/a11y.js` fait déjà le gros du travail à l'exécution : tout élément `role="button"` reçoit `tabindex` et réagit à Entrée/Espace, et un bouton icône seule reprend son `title` comme `aria-label`. Les correctifs se limitent donc aux templates qui ne lui donnaient pas prise.

| Constat | Avant | Fait | Laissé volontairement |
|---|---|---|---|
| Éléments non-bouton cliquables | 42 | **29** reçoivent `role="button"` (lignes, cartes, onglets, chips éditables ; posé dans la condition quand l'action l'est) ; l'interrupteur de sort de la mini-fiche annonce son état (`aria-pressed`) | 14 : fonds de modale cliquables (une touche Échap ou un bouton Fermer existent), wrappers `data-sh-action="stop"`, racine de délégation de la Collection, cellules `<td>` éditables des PNJ (un `role` casserait le tableau), barre de progression musicale (position de la souris) |
| Boutons sans nom accessible | 68 détectés | **60** reçoivent un `aria-label` (− / + → « Diminuer » / « Augmenter », ✕ → « Fermer », ✏️, 🗑️, ↺, interrupteurs sans texte, pastilles de couleur, grille de tableau de l'éditeur) | 8 : exemples en commentaire, contenu posé dynamiquement, interrupteurs déjà nommés par leur `<label>` |
| `<img>` sans `alt` | 7 | — | Faux positifs : tous dans des commentaires. L'image cliquable du Bestiaire a maintenant `alt="Agrandir l’image"` |
| `href="#"` | 4 | Fil d'Ariane de la carte : `preventDefault` ajouté (un clic ajoutait `#` à l'URL) | Les 3 autres l'annulaient déjà |
| `prompt()` natif | 1 (`rich-text-quill.js`, texte alternatif d'image) | Remplacé par `promptModal` (modale empilée, fonctionne dans une modale) | — |

---

## 7. Outils et commandes

| Contrôle | Commande |
|---|---|
| Lint JS | `npm run lint` (après `npm install`) |
| Tests | `node --test` |
| CSS mort | `node tools/css-unused.mjs` |
| CSS en double / écrasé | `node tools/css-dupes.mjs` (`--overridden`) |
| **Variables CSS non définies** | `node tools/css-vars.mjs` |
| **Replis `var()` inutiles** | `node tools/css-vars.mjs --fallbacks` (`--fix-fallbacks` les retire) |
| **Boutons sans type, handlers inline** | `node --test tests/markup-hygiene.test.js` |
| **Adoption des tokens** | `node tools/css-tokens.mjs` (`--fix`, `--strict`, `--media` pour les points de rupture hors échelle) |

✅ **Hook `.githooks/pre-commit`** : syntaxe, espaces, **ESLint sur les .js stagés** (`--max-warnings 0`), **`css-vars.mjs --strict --fallbacks`**, **`css-tokens.mjs --strict`**, puis tests. Pour l'activer sur une copie du repo : `git config core.hooksPath .githooks`.

✅ **CI GitHub Actions** (`.github/workflows/quality.yml`) : `npm ci`, lint (`--max-warnings 0`), `css-vars --strict --fallbacks`, `css-tokens --strict` et `node --test` sur chaque PR et chaque push sur `main`, fuseau `Europe/Paris`. Contrairement au hook, elle couvre tout le dépôt et ne se contourne pas. Pour la rendre bloquante : règle de protection de `main` (Settings → Branches) exigeant le check « Qualité / check ».

## 8. Méthode
- Duplication : extraction des fonctions de tous les modules, comparaison des corps normalisés (copies exactes) puis des noms et des motifs (mêmes intentions). Seules les copies **strictement équivalentes** ont été fusionnées ici ; les variantes sont listées avec leur piège.
- CSS : comptage sur les feuilles sans commentaires ; variables croisées entre CSS, HTML et templates JS.
- Corrections d'affichage (section 2) vérifiées à l'œil dans les deux thèmes, sur les composants rendus avec les vraies feuilles CSS.
