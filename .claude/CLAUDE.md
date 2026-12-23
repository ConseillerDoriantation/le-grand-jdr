# CLAUDE.md — Le Grand JDR

App web de gestion de campagne JDR multi-joueurs. Réponses **directement exploitables**, signal max, bruit min.

## Stack & déploiement
- Web statique **sans build**, HTML/CSS/JS en ES modules, données **Firebase Firestore**, hébergé sur **GitHub Pages**.
- Doit rester déployable tel quel : pas de build, framework ou dépendance lourde sans demande explicite.
- Issu d'un refactor monolithe → modulaire. Reste du legacy de données et quelques ponts de compat ; cible = `data-action`/`bindScopedActions`/registre VTT. Le fonctionnement prime sur la pureté archi.
- **CSS mort** : `node tools/css-unused.mjs` (rapport, `--verbose`) / `--write --all` (purge des règles dont tous les sélecteurs sont morts). Classe construite dynamiquement → préfixe `foo${` ou suffixe littéral pour rester détectée.
- **Variables CSS non définies** : `node tools/css-vars.mjs` (lues sans repli, définies nulle part = déclaration ignorée en silence). Pas de repli sur un token de `tokens.css` (`var(--text)`, jamais `var(--text, #e8edf4)` : le repli ne sert jamais et ne suit pas le thème jour) : `--fix-fallbacks` les retire.
- **Tokens du design system** (`assets/css/tokens.css`) : `node tools/css-tokens.mjs` (rapport d'adoption) / `--fix`. Une taille de police en px, une durée de transition/animation ou une couche z-index ≥ 999 **identique** à un token s'écrit `var(--fs-*|--dur-*|--z-*)` (vérifié par le hook et la CI). Tout `z-index` ≥ 500 passe par une couche `--z-*` (`calc(var(--z-chat) + 10)`), et tout nouveau `@media` prend une largeur de l'échelle `@breakpoints` de `tokens.css` (`css-tokens --media`). Couleurs : un hex identique à un token de la palette nuit ne suit pas le thème jour, mais le remplacer change le thème jour → au cas par cas, en vérifiant les deux thèmes. Composant à fond fixé en sombre → classe `theme-night` sur sa racine (îlot : tokens de nuit pour tout son sous-arbre, voir `tokens.css`) ; jamais un texte `var(--text…)` sur un fond sombre en dur sans elle. Texte coloré par une donnée (rareté, joueur, stat) : `textColor(c)` (`shared/format.js`) en JS, `oklch(from <c> min(l, var(--tx-cap)) c h)` en CSS.
- **Pas de handler inline** (`onclick=`, `onkeydown=`…) : la CSP les refuse, ils ne s'exécutent jamais.
- **Pas de `catch {}` muet** (ESLint `no-empty`) : commentaire si le silence est voulu (`catch { /* stockage indisponible */ }`), sinon `console.warn('[module] contexte', err)`.
- **Hook pre-commit** `.githooks/pre-commit` (syntaxe, lint des .js stagés, `css-vars --strict --fallbacks`, `css-tokens --strict`, tests) : `git config core.hooksPath .githooks` pour l'activer. **CI** `.github/workflows/quality.yml` : les mêmes contrôles sur tout le dépôt à chaque PR et push sur `main` (TZ Europe/Paris).
- **Cache des assets** : toute modif CSS → `node tools/bump-assets.mjs` (bump `ASSET_VERSION` de `core/version.js` + les `?v=` d'index.html, jamais à la main). **Interdit** de versionner un import JS (`from './x.js?v=…'`) : deux URLs = module chargé en double.
- Droits admin côté client (`STATE.isAdmin`) = **confort UI, jamais une sécurité**. La vraie protection = règles Firestore.

## Carte du repo
- `index.html` — entrée · `assets/js/app.js` — entrée JS · `assets/css/` — styles globaux + par domaine
- `assets/js/config/` — Firebase · `assets/js/data/firestore.js` — **toute** la couche d'accès Firestore (+ `data/firestore-queries.js` : requêtes ciblées `where`+`orderBy` avec repli si index absent ; `data/firestore-transactions.js` : transaction multi-documents `runDocsTransaction` + requête multi-égalités)
- `assets/js/core/` — état global + câblage · `assets/js/shared/` — helpers · `assets/js/features/` — métier (découplés)
- `docs/` — `architecture.md`, `migration-plan.md`, `firestore-rules.md`, `realtime-database.md` (relais des pions, règles RTDB), `security.md`, `vtt-decomposition.md`, `window-globals-inventory.md`, `audit-technique-2026-12.md` (perf, quota Firestore, sécurité, qualité : fait / reste à faire, priorisé), `audit-firestore-2026-12.md` (quota Firestore : mesure de référence, fait, leviers restants, écartés), `audit-qualite-2026-12.md` (duplication, bugs silencieux, design system CSS, a11y : fait / reste à faire, priorisé)

## Index — où chercher directement (ne pas re-explorer)

### core/ (câblage)
`state.js` source unique de vérité (`STATE`, `setPage`) · `navigation.js` router + `FEATURE_MAP` (page→import lazy) + délégation d'événements · `actions.js` registry `data-action` · `auth.js` connexion · `adventure.js` sélection d'aventure (démarre présence/session) · `init.js` bootstrap · `layout.js` rendu app/auth/aventure · `invite-link.js` invitation par lien (`#rejoindre/…`, règle `isInviteLinkJoin`). Démo jouable : `features/demo-adventure.js` · page publique : `decouvrir.html`.

### Page → module feature (lazy via `FEATURE_MAP` dans navigation.js)
La plupart : id = fichier. Exceptions : `recettes`→`recipes.js`, `bestiaire`→`bestiary.js`, `map`→`map.js` (shim vers `features/map/`), `vtt`→`features/vtt/vtt.js`, `statistiques`→`statistics.js`, `admin`→`admin-console.js`, `sessions`→`session-center.js`. Importé une fois puis caché par le navigateur.

### Feature → fichier (`assets/js/features/`)
Personnages `characters.js` (+ sous-dossier `characters/`) · Boutique `shop.js` + `shop-export.js` (export/import JSON/CSV/MD, module leaf recevant un contexte injecté depuis shop.js) + `shop-item-stats.js` (helpers purs stats/rareté, réutilisés par shop.js et shop-export.js) · PNJ & affinités `npcs.js` · Trame/narration `story.js` (écriture) + `histoire.js` (éditeur mission, lecture via `shared/histoire-ctx.js`) · Bastion `bastion.js` + Marché du Bastion `bastion-market-ui.js` (objet joint à une annonce Offre, laissé dans l'inventaire jusqu'à la vente ; prix fixe ou enchère ; achat/offre/clôture/retrait en une transaction ; onglet Marché ; modale de mise en vente aussi ouverte depuis la fiche Inventaire) — logique pure `shared/bastion-market.js` (tests `tests/bastion-market.test.js`) ; faits d'objet en données (nature, famille, bonus, « Si tu l'équipes »), partagés avec la fiche Inventaire v11 : `shared/item-facts.js` · Guide (infos MJ : règles maison/univers ; ex-« Monde », id interne `world`) `world.js` · Hauts-faits `achievements.js` · Collection `collection.js` · Roster `players.js` · Recettes/craft `recipes.js` · Bestiaire `bestiary.js` · Compte `account.js` · Carte `map/` · Aventures (admin) `aventures.js` · VTT — `features/vtt/vtt.js` (coeur canvas/tokens/combat/inspector/tray/chat, cohésif) + modules périphériques dans `features/vtt/` : fog/murs/lumière `vtt-fog.js`, état partagé `vtt-state.js` (objet `VS`), musique `vtt-music.js`, butin `vtt-loot.js`, court repos `vtt-rest.js`, overlay combat `vtt-combat-tracker.js`, dés libres `vtt-dice.js`, présence `vtt-presence.js`, relais direct des pions MJ → joueurs `vtt-direct.js` (logique pure `data/direct-table.js`, connexion `config/realtime.js` ; Firestore garde toutes les écritures), minuteur `vtt-timer.js`, mini-fiche perso `vtt-mini-fiche.js`, regroupement d'écritures d'un token (pur, testé) `vtt-patch-batcher.js` (déc. `docs/vtt-decomposition.md`) · Groupes/quêtes via `story.js` + dashboard · Agenda/dispos `agenda.js` · Artisanat `artisan.js` · Dashboard/accueil `pages.js` (+ stubs de pages ; ne pas y remettre de grosse page) · Statistiques `statistics.js` (s'enregistre dans `PAGES`, scope demandé via `requestStatsScope`/`takeRequestedStatsScope` de pages.js) + onglet MJ « Activité » `stats-activity.js` (chargé à la demande : connexions/jour, pages, heures, carnets du bestiaire, journaux) — mesure côté joueur `shared/activity-tracker.js` (localStorage, ≤ 1 écriture/15 min, doc `activity/{uid}`), logique pure `shared/activity-log.js` · Console MJ `admin-console.js` · Recherche Ctrl+K `command-palette.js` · Messagerie (bulle flottante toutes pages) `chat.js` — aventure/groupes/DM, réactions, émotes, mentions, images (collection `chatImages`), `/roll` ; logique pure testée dans `chat/chat-format.js` (tests `tests/chat-format.test.js`) ; monté par `core/adventure.js` (`initChat`).

### Sous-modules
`features/characters/` : `combat.js`, `equipment.js`, `inventory.js`, `spells.js` (onglet Sorts = liste par catégorie + fiche éditable, forge avec navigation ‹ ›) + `spells-calc.js` (calcul pur) + `spell-facts.js` (faits/effets lisibles d'un sort, partagés fiche + file MJ) + `spell-review.js` (file de validation MJ multi-persos avec diff, chargée à la demande), `forms.js`, `tabs.js`, `inline-edit.js`, `quick-view.js`, `data.js`, `export.js` + onglets de fiche V3 extraits de `characters.js` : `ledger.js` (Compte), `journal.js` (Notes/Quêtes/Relations), `profil.js` (radar/identité/bio). Ces onglets re-render via le seam `charSession.renderTab(tab,…)` et sont câblés dans le registre de `characters.js` (le sous-module exporte, `characters.js` importe).
`features/map/` : `index.js` (expose `initMap`), `map.controller.js` (orchestrateur), `map.state.js` (pub/sub), `render/` (markers, fog, viewport), `ui/` (formulaires, sidepanel, settings), `data/*.repo.js` (accès Firestore par entité).

### Helpers partagés (`assets/js/shared/`) — réutiliser avant de recoder
HTML/chaînes `html.js` (`_esc`, `foldText` minuscules sans accents, `slugify`, `_norm`/`_searchIncludes` recherche, `plural(n, 'mot')` accord, `utf8Length`) · Copie profonde `clone.js` (`jsonClone`, `deepClone`, `isPlainObject`) · Identifiant aléatoire `ids.js` (`randomId`, UUID avec repli) · Format `format.js` (`formatGold`/`goldLabel` or, `formatClock` HH:MM, `pad2`, `signedNumber` `+3`/`0`/`-2`, `localDayKey` jour local — jamais `toISOString().slice(0, 10)` pour dater) · Toast `notifications.js` (`showNotif`, option `action` pour « Annuler ») · Modale `modal.js` · CRUD récurrent `crud.js` · Rendu de liste `list-renderer.js` · Abonnements `realtime.js` · Or des persos `economy.js` · Stats perso `char-stats.js` · Contexte fiche courante `char-session.js` · Inventaire (normalisation "1 entrée=1 unité") `inventory-utils.js` · Équipement `equipment-utils.js` · Éditeurs contenteditable `rich-text.js` · Image `image-upload.js`/`image-crop.js`/`upload-cloudinary.js` · Sorts `spell-matrices.js`/`spell-runes.js`/`spell-action-card.js` + `spell-validation.js` (changements « en jeu » qui renvoient un sort au MJ : liste blanche, tout nouveau champ de sort à y classer) · Complétion du carnet de bestiaire (pur) `bestiary-carnet.js` · Règles `conditions.js`/`damage-types.js`/`weapon-formats.js` (les « formats » = types d'arme porteurs des techniques) + `weapon-family.js` (type résolu d'une arme, maniement 1/2 mains) · Améliorations d'équipement : tarifs/plafonds `upgrade-settings.js` (world/upgrade_settings) + `upgrade-value.js` (pur : catégorie, valeur au tarif actuel, reprise à la revente — toute vente passe par lui) · Présence `presence.js` · Thème `theme.js` · localStorage `local-storage.js` · Sortable `sortable-helper.js` · Délégation scopée `scoped-actions.js` · État « action en cours » des 3 dispatchers `action-pending.js` · Avatar de profil (résolution URL + défaut) `avatar.js` · Import « dossier GitHub » (émotes/avatars/biblio VTT, dédup par nom de fichier) `github-folder.js` · Store d'une collection de pages abonnée toute la session `live-page-store.js` (`createLivePageStore`) · Modales + toasts chargés à l'ouverture d'un écran MJ `admin-ui.js` (`loadAdminUi`) · Version des assets `core/version.js` (bump : `node tools/bump-assets.mjs`) · CSS lazy (dédup + ordre de cascade) `stylesheet.js` (`ensureStylesheet`) — `FEATURE_CSS` de navigation.js s'en sert.

## Câblage UI → code (4 systèmes coexistants — savoir lequel s'applique)
1. **Global (cible propre)** : HTML `data-action="x"` / `data-change` / `data-input` → la feature fait `registerActions({ x: (btn, event) => … })` ; dispatch dans `navigation.js`.
2. **Scopé par préfixe** (shop, bestiary, players) : `bindScopedActions('sh', handlers)` + HTML `data-sh-action="open"` (option `data-sh-on="input"`). Voir `shared/scoped-actions.js`.
3. **VTT** : dispatcher propre `data-vtt-fn` + registre local `VTT_ACTIONS` dans `features/vtt/vtt.js` ; quelques fallbacks `window.*` subsistent uniquement pour compat ciblée.
4. **Legacy** : compat de données. Plus aucun pont applicatif `window.*` (historique dans `docs/window-globals-inventory.md`) : n'en pas réintroduire, passer par `registerActions`/imports ES. Les usages navigateur natifs (`scrollTo`, `getSelection`, `addEventListener`, `Konva`) ne sont pas une dette à supprimer.

## Méthode de travail
1. Lire l'existant et les fichiers liés avant de conclure.
2. Réutiliser helpers / patterns / conventions déjà présents (ne pas re-créer).
3. Choisir l'option **la plus simple compatible avec l'existant** : patch local, pas refonte ; pas d'archi "enterprise" ni de sur-abstraction pour un besoin simple.
4. Respecter le style du fichier modifié, imports minimaux.
5. Signaler les **vrais** risques et les tests manuels utiles.

En cas d'hésitation : robuste > élégant, patch net > grande réorganisation, une seule recommandation > trois pistes.

## Refactor (quand demandé)
But : réduire taille/duplication/verbosité **sans changer le comportement observable**.
- Privilégier : extraction de helpers locaux, factorisation de logique répétée, clarification des flux verbeux, suppression de branches mortes sûres.
- Éviter : refactors transverses durs à vérifier, renommages massifs sans gain, mélange structure+style+comportement, optimisation "maligne" fragile.
- Ne jamais sacrifier la fiabilité pour alléger.

## QUOTA Firestore — priorité absolue (lectures/écritures facturées)

**Toujours passer par `assets/js/data/firestore.js`.** Ne jamais importer `config/firebase.js` dans une feature pour lire/écrire. API : `loadCollection`, `getDocData`, `subscribeCollection`, `saveDoc`, `addToCol`, `updateInCol`, `deleteFromCol`, ou `shared/realtime.js` (`watch`/`watchDoc`/`watchPageCollection`/`watchPageDoc`). Seules exceptions assumées : `data/chat-repo.js` (messagerie : requêtes paginées, écritures silencieuses et lots ; c'est la couche d'accès du chat, `chat.js` n'importe jamais Firebase), `features/vtt/vtt.js` / `features/vtt/vtt-fog.js` et petits modules VTT temps réel tactique, et `shared/stats.js` (compteurs `increment()` écrits dans un doc capturé avant un éventuel changement d'aventure, journal local rejoué : les helpers visent l'aventure courante et recopieraient les `increment()` dans le cache).

Cache déjà en place (ne pas réinventer) :
1. **Session-live** : un `onSnapshot` unique par collection/doc vivant toute la session → page qui le consomme = **0 lecture en plus**. Couvre `story`, `achievements`, `quests`, `characters`, `collection` + lazy (`shop`, `shopCategories`, `npcs`, `organizations`, `players`, `*_secret` MJ) + docs (`bastion/main`, `world/main`, `agenda_session/next`, `settings/dashboardSummary`…).
   - **Dashboard joueur** : lit le résumé `settings/dashboardSummary` (helpers purs `shared/dashboard-summary.js`, tenu par le client MJ via `features/dashboard-summary-maintainer.js`) au lieu de Trame/Hauts-faits/Collection complètes ; repli automatique si absent.
2. **Cache TTL mémoire** (`_CACHE_TTL`/`_DOC_CACHE_TTL`) pour le page-scoped.
3. **Cache IndexedDB Firestore** à froid. + coalescing in-flight + patch chirurgical du cache après écriture.

Réflexes avant tout accès :
- S'abonner via `watchPageCollection`/`watchPageDoc` : si session-live, zéro nouveau listener.
- Écriture pendant drag/slider/saisie → commit au `dragend`/`change`/blur ou debounce, **jamais par frame/keystroke** (réf. tokens VTT).
- Timer/heartbeat/autosave → **suspendre quand `document.hidden`** (réf. `shared/presence.js`). La présence bat toutes les 15 min et expire à 20 min côté lecture (`shared/presence-ttl.js`).
- Collection abonnée = bornée ; éphémères (pings, reactions) keyées par uid (1 doc/joueur).
- Filtrer côté client sur le cache live (`loadCollectionWhere`) plutôt que multiplier les `where` serveur.
- Une modif de données/permissions peut nécessiter une MAJ des règles Firestore → le rappeler.

## UI / UX
- Lisible immédiatement ; densité OK si la hiérarchie reste nette ; actions principales évidentes.
- Cartes/panneaux/modales/fiches : structure stable. Couleurs = hiérarchiser l'info, pas décorer.
- Sur écran chargé : simplifier la lecture avant d'ajouter. Pas de redesign ni d'effets gratuits qui nuisent à la clarté ou à la rapidité ; ne pas casser l'identité du projet.
- Desktop prioritaire sans casser mobile.

## Debug
Repro probable → flux de données → listeners/imports/exports → effets de bord DOM → accès Firestore & permissions.

## Format de réponse (sauf demande contraire)
Aller droit au but, pas de blabla. Structure : **Résumé** (objectif 1-2 lignes) · **Plan** · **Fichiers** (lus/modifiés) · **Patch** (localisé) · **Tests** (manuels utiles) · **Risques** (réels uniquement).
