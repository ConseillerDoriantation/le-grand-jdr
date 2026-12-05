# Audit technique — décembre 2026

**Performance · Quota Firestore · Sécurité · Qualité du code**

But : une application fluide sur une machine modeste, qui tient dans le quota gratuit de Firestore, sans faille d'accès et dont le code reste maintenable.

Organisation du document :
- **0. Priorités** : par quoi commencer, et pourquoi.
- **A. Ce qui est fait** : livré dans la PR #641 (en ligne depuis le 5 décembre 2026) et dans la PR #642.
- **B. Ce qui reste à faire** : par thème, du plus rentable au moins rentable.

En annexe : la méthode de mesure.

---

# 0. Priorités — sécurité, Firestore ou performance ?

| Ordre | Thème | Pourquoi |
|---|---|---|
| **1** | **Quota Firestore en séance** | Une séance de 3 h coûte **25 000 à 45 000 lectures**, pour un plafond gratuit de **50 000 par jour**. Au-delà, Firestore refuse les lectures jusqu'au lendemain, et la partie s'arrête en pleine séance. C'est le seul risque qui peut casser une partie. |
| 2 | Sécurité : e-mail non vérifié | Faille réelle mais étroite. Le correctif se fait en deux temps, sinon il bloque les joueurs dont l'e-mail n'est pas vérifié. **Étape 1 faite** (A3), étape 2 en B3. |
| 3 | Performance | Le gros du gain facile est livré (A1). Ce qui reste est surtout du confort sur appareil lent. |
| 4 | Qualité du code | Chantier continu, à faire au fil des modifications. Pas de risque immédiat. |

**Ce qui bloque le point 1** : le coût d'une séance n'a jamais été **mesuré**, seulement estimé par lecture du code. Le VTT est déjà très optimisé : PV regroupés sur 700 ms, règle du MJ sans écriture inutile, présence toutes les 3 min. Optimiser au hasard risquerait de casser la synchro en direct pour rien.

**Ce qui a été fait pour le débloquer** (voir A2) : chaque navigateur enregistre désormais tout seul sa consommation par séance. Après la prochaine partie, une commande dans la console du MJ dira **quelle collection coûte, et si c'est l'ouverture des écrans ou le direct**. La décision se prendra alors sur des chiffres (B2).

---

# ✅ A. CE QUI EST FAIT

## A1. Performance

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

### Changements livrés
- **`pages.js` découpé** (380 Ko → 74 Ko, chargé au boot). Statistiques est passé dans `features/statistics.js` et la console MJ dans `features/admin-console.js`.
  Les deux se chargent à la demande via `FEATURE_MAP`. Quand le dashboard demande un scope de stats, il passe par `requestStatsScope()` / `takeRequestedStatsScope()`.
- **Chat chargé après la connexion** : `core/adventure.js` importe `chat.js` une fois connecté. Le nettoyage passe par l'évènement `app:session-releasing`.
  Si l'utilisateur se déconnecte pendant l'import, un jeton annule le montage du chat (correctif issu de la review Codex).
- **Sortable hors du boot** : `shared/rarity.js` ne charge `catalog-admin.js` qu'à la demande.
- **Polices** : `index.html` ne charge plus que les 6 familles de l'interface. Les 12 polices décoratives et `free-page.css` ne se chargent qu'à l'affichage d'une page libre.
- **`shared/stylesheet.js`** : un seul chargeur de CSS à la demande (`ensureStylesheet`). Il évite les doublons et respecte l'ordre de cascade. `navigation.js` et `free-page.js` l'utilisent.
- **Service worker** : le réseau et le cache sont interrogés en parallèle. Si l'ETag n'a pas changé, le cache n'est pas réécrit.

## A2. Quota Firestore

- **Aucune lecture ajoutée** par les changements de performance : 13 au démarrage et 73 sur le parcours, avant comme après.
- **Profil des coûts établi** (détail : `docs/firestore-read-profile.md`). L'architecture d'abonnement est saine : pas de fuite, et les pages revisitées ne coûtent rien.
  Le coût d'une séance vient des **écritures en direct** : chaque modification d'un document suivi est relue par **chaque** client connecté (≈ 4 en séance).
- **Nouveau : historique de consommation par séance** (`shared/firestore-metrics.js`, PR #642).
  - Chaque navigateur garde le résumé de ses **10 derniers chargements de l'app** dans son propre stockage local. Rien n'est envoyé en base : **0 lecture, 0 écriture**.
  - Sauvegarde automatique toutes les minutes (onglet visible), à la mise en arrière-plan et à la fermeture.
  - Par collection, les lectures sont séparées en deux :
    - **`initialReads`** : remplissage à l'ouverture d'un écran ou d'un abonnement (entrée dans le VTT, rechargement de page) ;
    - **`liveReads`** : changements reçus en direct (fan-out des écritures des autres joueurs).
    C'est cette distinction qui permet de choisir le bon levier.
  - Commandes console : `firebaseUsage.history()` (liste des séances) et `firebaseUsage.history(-1)` (détail de la dernière).
  - Vérifié dans le navigateur : enregistrement, relecture, effacement, aucune erreur console. 2 tests ajoutés.

## A3. Sécurité

Revue des règles Firestore (`docs/firestore-rules.md`) et du modèle de menace (`docs/security.md`).

**Points solides (rien à faire)**
- **CSP stricte** en balise meta, sans `unsafe-inline` pour les scripts : une injection HTML ne peut pas exécuter de script.
- Règles **cloisonnées par aventure** (`inAdventure`, `isAdvAdmin`) ; contenus secrets dans des collections `*_secret` lisibles par le MJ seul.
- Un joueur ne peut modifier dans `users` que son e-mail, son pseudo et son avatar.
- `STATE.isAdmin` ne sert qu'à l'affichage ; la protection réelle est dans les règles.

**Correctifs livrés (PR #642)**
- **Vérification de l'adresse e-mail, étape 1** (`core/auth.js`) :
  - à l'inscription par e-mail + mot de passe, l'app envoie le lien de confirmation (`sendEmailVerification`). Un échec d'envoi ne bloque pas l'inscription ;
  - tant que l'adresse n'est pas confirmée, un bandeau « Confirme ton adresse e-mail » s'affiche, avec un bouton **Renvoyer** et une croix (masqué jusqu'au prochain chargement) ;
  - au retour sur l'onglet après le clic dans la boîte mail, l'app le détecte seule, rafraîchit le jeton et retire le bandeau. Appel Auth uniquement, 0 lecture Firestore ;
  - les comptes Google ne sont pas concernés : ils sont déjà vérifiés.
- **Règles prêtes** dans `docs/firestore-rules.md` (à copier dans la console Firebase) :
  - carnet de bestiaire : chaque joueur n'écrit plus que **son** carnet, le MJ tous ;
  - étape 2 e-mail : la condition `email_verified` est écrite **en commentaire** dans `hasEmailAccess`, `hasPreviousUid` et `isSameEmailSelfRelink`, à décommenter plus tard.

Vérifié dans le navigateur avec un faux compte : bandeau affiché une seule fois, adresse échappée, croix et déconnexion qui le retirent, rien pour un compte Google ou déjà vérifié, 0 erreur console.
Non testé : l'envoi réel de l'e-mail, qui demanderait de créer un compte sur la base réelle.

## A4. Qualité du code

- **JS** : 4 381 lignes de fonctions jamais appelées supprimées, 116 imports inutilisés retirés, 5 fichiers-stubs vides supprimés (`features/collection/*`).
- **CSS** : −717 Ko (−18 %), −23 800 lignes (−26 %).
  Plus gros gains : characters.css (−314 Ko), npcs.css (−117 Ko), features.css (−71 Ko), shop.css (−57 Ko), histoire.css (−25 Ko).
- **Bug CSS corrigé** : dans `histoire.css`, il manquait l'ouverture `/*` d'un commentaire. La règle « Modale mission V2 » (`.st-modal-section`) était donc ignorée par le navigateur depuis son ajout.
- **Outils ajoutés**
  - `node tools/css-unused.mjs` : rapport du CSS mort (`--verbose` pour le détail), `--write --all` pour purger.
    Une règle n'est retirée que si **tous** ses sélecteurs sont morts. Les classes construites dynamiquement sont détectées, préfixes courts compris (`s-${…}`). Les chaînes entre guillemets sont ignorées.
  - `shared/stylesheet.js` : `ensureStylesheet(file, { before })`.
  - Codex CLI installé sur le poste : `codex review --uncommitted` pour un second avis.

| Volume | Avant | Après |
|---|---:|---:|
| `assets/js` | 8 416 Ko · 155,6 k lignes | 8 213 Ko · 151,3 k lignes |
| `assets/css` | 4 007 Ko · 93,1 k lignes | 3 290 Ko · 69,3 k lignes |
| Tests | 1 271 ✔ | 1 273 ✔ |

### Passe lint / nettoyage (PR `claude/lint-cleanup`)

Outillage : ESLint (`no-undef`, `no-unused-vars`, `no-unreachable`) et Stylelint (`declaration-property-value-no-unknown`, doublons), lancés hors du dépôt, sans dépendance ajoutée au projet.

- **Régression de #641 trouvée par `no-undef`** : `getMainWeapon` n'était plus importé dans `characters.js`, ce qui cassait le détail « mains nues ». Corrigé dans la PR #644 (incluse dans celle-ci).
- **JS** : −1 300 lignes environ (7 701 → 7 642 Ko).
  - Variables, fonctions et imports jamais lus, retirés par analyse de portée (pas par recherche de texte). Une initialisation à effet de bord n'est jamais retirée sans relecture.
  - Blocs inatteignables après `return` dans `npcs.js` et `players.js`, branche `else if` en double dans `shop.js`.
  - `layout.js` : `openModal` importé au lieu d'être testé par `typeof`, et **échappement HTML** ajouté sur les noms, emojis et descriptions d'aventures et d'invitations.
  - `navigation.js` : un seul helper `_authAction()` pour les 5 actions de connexion.
  - Doublon local de `_esc` remplacé par `shared/html.js` (`spell-sheet-lines.js`).
- **CSS** : −136 Ko, −2 900 lignes environ (3 259 → 3 123 Ko).
  - **2 482 déclarations toujours écrasées** retirées : même sélecteur, même `@media`, même propriété redéclarée plus loin avec une importance au moins égale. Les replis volontaires sont gardés (doublons consécutifs, `dvh`, `color-mix`, préfixes `-webkit-`).
  - **6 bugs de police corrigés** (`diapo.css`, `npcs.css` ×2, `vtt.css` ×2) : un raccourci `font: … inherit` invalide faisait ignorer toute la déclaration. Ces boutons prennent enfin la taille et la graisse prévues.
  - 45 Ko de règles mortes purgés par `tools/css-unused.mjs`.
- **Vérification** : 1 273 tests ✔ ; comparaison des styles calculés avant/après sur 19 pages et 60 états (≈ 51 000 éléments), 0 erreur console. Écarts restants tous expliqués (survol, animations, focus, sous-onglet mémorisé) ; aucune ligne retirée ne touche les sélecteurs concernés.
  Non comparés visuellement : VTT et tiroir du chat (l'ouvrir écrit dans la vraie campagne). Leurs retraits sont sûrs par construction, mais à survoler (B1).

## A5. Vérifications faites

- **Tests automatiques** : 1 273 sur 1 273.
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
- [ ] **VTT** : ouverture, tokens, émotes déposées sur un token avec un fort zoom (netteté à 384 px). Après la passe lint : survol de l'inspecteur, du tray, du combat et de la mini-fiche (vtt.css nettoyé sans comparaison visuelle).
- [ ] **Mobile** : pages principales et chat.
- [ ] **Actions d'écriture** : sauvegarder, envoyer, supprimer (sur une aventure de test si possible).
- [ ] **Statistiques** : chaque onglet, et l'ouverture depuis un lien du tableau de bord.
- [ ] **Console MJ** : validation de sorts, réparations, rattachement et fusion de joueurs.
- [ ] **Pages libres** (bio, Guide, joueurs, diaporama) : polices décoratives appliquées. Un léger changement de police au premier affichage est normal.
- [ ] **Chat** : apparaît après la connexion, disparaît à la déconnexion, suit le changement d'aventure.
- [ ] **Admin raretés** : ouverture et tri par glisser.
- [ ] **Thème jour et nuit** : survol visuel des pages principales.

## B2. Quota Firestore — priorité 1

### Étape 1 : mesurer une vraie séance (aucun code à écrire)
1. Jouer la prochaine séance normalement, sur le PC du MJ, **sans recharger la page en cours de partie** si possible.
2. Après la partie, sur ce même PC : ouvrir la console du navigateur (F12) et taper `firebaseUsage.history(-1)`.
3. Lire le tableau. Le MJ reçoit à peu près les mêmes données que chaque joueur, donc **total facturé ≈ ce chiffre × nombre de connectés**.

### Étape 2 : choisir le levier selon le résultat

| Si le tableau montre… | Cause | Levier |
|---|---|---|
| `characters` en tête, surtout en `liveReads` | PV et Garde écrits pendant les combats, relus par tous | Voir les leviers PV ci-dessous |
| Tokens ou scènes en tête, surtout en `initialReads` | Entrées dans le VTT, rechargements, changements de scène | Éviter les rechargements ; garder les scènes abonnées au lieu de les relire |
| `vtt/session` ou `vttLog` en tête | Diffusions fréquentes (règle, tours, journal) | Espacer ou regrouper ces écritures |
| Une collection de page (PNJ, Bastion, Agenda) | Relue à chaque visite | La rendre « session-live » (voir plus bas) |
| Aucune collection nettement en tête | Coût réparti | Pas de levier unique ; le chantier boutique ci-dessous reste rentable |

**Leviers PV et Garde** (décision du MJ, du moins au plus risqué) :
- Garde regroupée en fin de tour : gain faible, un +1 peut se perdre si l'onglet est fermé.
- **PV des PJ gardés sur le token pendant le combat, synchronisés en fin de combat** : gain fort, mais la fiche ne suit plus les PV en direct pendant le combat.

### Autres chantiers Firestore

| Chantier | Gain | Coût | Risque |
|---|---|---|---|
| **Catalogue boutique dénormalisé** | ≈ 508 → 3 lectures par joueur et par jour | Moyen | Synchro MJ, règles Firestore |
| Collections relues à chaque visite (`npc_affinites`, `bastionAnnonces`, `bastionWallComments`, `availabilities`) | Revisites gratuites | Faible | Un abonnement permanent coûte à chaque écriture : à décider avec les chiffres de l'étape 1 |
| Statistiques sans relecture en revisite | −4 lectures par visite | Faible | Faible |

- **Catalogue boutique** : la première visite de la boutique dans une session froide lit **environ 508 documents** (1 par objet), pour chaque joueur.
  - Proposition : un ou plusieurs documents `shop_catalog/{chunk}` (environ 200 objets par document, moins de 1 Mo), maintenus par le client MJ.
  - Le modèle existe déjà : `settings/dashboardSummary` + `dashboard-summary-maintainer.js`. Repli sur la collection si le document est absent.
  - Règles Firestore à mettre à jour : autoriser la lecture du nouveau document.
- **Statistiques** : la page relit 4 documents à chaque visite. Passer par `watchPageDoc` ou le cache TTL, comme les autres pages.

## B3. Sécurité — priorité 2

### 0. Déployer les règles (à faire une fois la PR #642 mergée)
- Copier **tout** le contenu de `docs/firestore-rules.md` depuis `main` dans la console Firebase (Firestore → Règles), puis Publier.
- Ce déploiement active la règle du carnet de bestiaire. La condition `email_verified` reste en commentaire, donc **personne ne perd l'accès**.
- Attention si une autre branche modifie aussi les règles : déployer depuis `main` une fois tout mergé, pour ne pas écraser les règles d'une autre fonctionnalité.

### 1. Accès à une aventure avec un e-mail non vérifié (faille réelle, probabilité faible)
- **Constat**
  - `hasEmailAccess` donne accès à une aventure dès que `request.auth.token.email` figure dans `accessEmails`.
  - Rien ne vérifiait que l'adresse avait été **confirmée**, alors que l'app permet de créer un compte e-mail + mot de passe. Aucun e-mail de vérification n'était envoyé.
  - `hasPreviousUid` et `isSameEmailSelfRelink` (rattachement d'un ancien compte) reposent sur la même adresse non vérifiée.
- **Scénario** : le MJ invite `ami@exemple.fr`, qui n'a pas encore créé son compte. Quelqu'un qui connaît cette adresse crée le compte à sa place et entre dans l'aventure.
  - Ne marche pas sur une adresse déjà inscrite : Firebase refuse un second compte avec le même e-mail.
  - Les comptes Google sont toujours vérifiés.
- **Correctif en deux temps**
  1. ✅ **Code** (PR #642) : e-mail de vérification à l'inscription et bandeau de confirmation (voir A3).
  2. 🔜 **Règles**, quand les joueurs inscrits par e-mail ont confirmé leur adresse (le bandeau disparaît chez eux) : dans `docs/firestore-rules.md`, décommenter les 3 lignes `request.auth.token.email_verified == true &&` marquées « ÉTAPE 2 e-mail », puis redéployer.
     Un joueur pas encore confirmé perdrait alors l'accès aux aventures où il n'entre **que** par son e-mail. Il le retrouve dès qu'il clique sur le lien.

### 2. Carnet de bestiaire modifiable par n'importe quel membre
- Constat : `adventures/{id}/bestiary_tracker/{id}` était en `read, write: if inAdventure`. Or chaque document est le carnet d'**un** joueur (id = son uid). Un joueur pouvait donc écraser le carnet d'un autre.
- ✅ Règle corrigée dans `docs/firestore-rules.md` : lecture `inAdventure` ; écriture `isAdvAdmin(adventureId) || (inAdventure(adventureId) && id == request.auth.uid)`. Elle s'applique au prochain déploiement (étape 0).

### 3. Permissions à confirmer
- **`npc_affinites`** : écriture ouverte à tout membre de l'aventure. À garder si les joueurs règlent eux-mêmes leurs affinités ; sinon passer l'écriture au MJ seul.
- **`errors`** : tout joueur connecté peut créer ou modifier un document. C'est voulu (capteur d'erreurs, collection bornée par hash, lecture MJ seul).
  Risque résiduel : un joueur malveillant peut remplir la collection. Acceptable dans un groupe d'amis.

## B4. Performance

| # | Chantier | Gain | Coût | Risque |
|---|---|---|---|---|
| 1 | Vignettes d'images dans les grilles | Octets image ÷5 à ÷20 | Faible à moyen | Nul pour le quota |
| 2 | Onglets de la fiche personnage chargés à la demande | ≈ −640 Ko de JS | Faible | Câblage des actions |
| 3 | CSS spécifique aux pages sorti du boot | ≈ −200 Ko de CSS au boot | Moyen | Ordre de cascade |
| 4 | Décomposition du VTT | 1,7 Mo de JS + CSS | Élevé | Moyen |
| 5 | Galerie Hauts-faits rendue par lots | −200 ms de tâche longue | Faible | Faible |

1. **Vignettes** : `images/illustrations` pèse 160 Mo et `images/maps` 241 Mo. Collection, Hauts-faits et PNJ affichent leurs cartes en grille avec l'image en pleine résolution.
   - Pour Cloudinary : URLs de transformation (`f_auto,q_auto,w_480`) dans les grilles, image pleine seulement dans la lightbox.
   - Pour les images GitHub : une vignette `*-thumb.webp` générée à l'import (`github-folder.js`).
2. **Fiche personnage** : le premier affichage charge 1,9 Mo de JS, dont `spells.js` (327 Ko) et `free-page.js` (313 Ko). Ils sont importés statiquement alors qu'ils ne servent qu'aux onglets Sorts et Bio.
   Proposition : un `import()` dans le seam `charSession.renderTab` pour ces onglets.
3. **CSS au boot** : `features.css` (278 Ko, chargé au boot) contient des sections propres à certaines pages. Les déplacer dans `FEATURE_CSS`, page par page. `characters.css` (651 Ko) peut être scindé par onglet.
4. **VTT** : `vtt.js` (903 Ko) et `vtt.css` (778 Ko), soit 1,7 Mo à analyser avant la première image de la table.
   Continuer `docs/vtt-decomposition.md` : inspecteur, tray et combat en modules chargés à l'ouverture de leur panneau.
5. **Galerie Hauts-faits** : 144 cartes et 3 641 nœuds sont rendus en une passe. Rendre d'abord la partie visible plus un écran, puis compléter en `requestIdleCallback`.

## B5. Qualité du code

- **Uniformiser sans big-bang**
  - Règle pour tout nouveau code : `registerActions` (global) ou `bindScopedActions` (scopé), jamais de `window.*` ni de `onclick`.
  - `chat.js` : déplacer ses requêtes dans `data/firestore-queries.js`. C'est la seule vraie entorse à la règle « tout passe par la couche données ».
  - Remplacer les `style="…"` récurrents des templates par des classes, au fil des modifications.
- **CSS** : remplacer progressivement les 3 382 couleurs hex écrites en dur par des tokens, et réduire les 1 397 `!important`.
- **Tests plus robustes aux refactors**
  - Une partie notable des tests lit le **texte source** des fichiers. Tout déplacement de code les casse sans changer le comportement : 7 tests ont dû être adaptés lors du découpage de `pages.js`.
  - Privilégier les tests sur les modules purs (`shared/*`, `*-calc.js`).
- **Restes de la passe lint**
  - `vtt.js` : `closeModal` utilisé sans import (`no-undef`) et un bloc inatteignable. Non touché : fichier en cours de modification ailleurs.
  - Trois actions VTT câblées sans aucun bouton : `_vttTrayFilter`, `_vttCombatTab`, `_vttMsAttackSlot`. `vitalsHtml` est calculé mais jamais affiché dans `vtt-inspector.js`. À confirmer avant suppression.
  - Échappement HTML local (`collection/runtime`, `spell-system`, `upload-cloudinary`, `_esc` paresseux dans `armor-set-settings`, `character-rules`, `equipment-slots`) : ces copies transforment `null` en `''`, contrairement à `html._esc`. Unifier en vérifiant chaque appel.
  - 1 067 sélecteurs CSS déclarés plusieurs fois dans un même fichier : à fusionner au fil de l'eau.
  - Adopter le lint comme pratique : `npx eslint` ponctuel avant une grosse PR suffit (`no-undef` aurait évité la régression de #641).

### État des lieux structurel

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
  - VTT : volontairement exclu, car il écrit une présence visible des autres joueurs. D'où l'historique de séance (A2) pour le mesurer en conditions réelles.
- Sécurité : revue statique des règles (`docs/firestore-rules.md`) et du code d'authentification ; aucun test d'intrusion sur la base réelle.

Limites :
- Poste de dev rapide et localhost : les temps de rendu bougent peu. Le gain se lit surtout en **Ko téléchargés et analysés**, ce qui coûte cher sur un appareil lent ou en 4G.
- FCP non fiable dans le panneau du navigateur : non retenu.
- L'instantané « avant » n'avait pas le dossier `images/` : le gain sur les images est chiffré par la taille des fichiers.
