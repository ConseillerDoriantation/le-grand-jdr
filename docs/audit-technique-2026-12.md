# Audit technique — décembre 2026

**Objectif** : une app fluide sur une machine modeste, qui tient dans le quota gratuit de Firestore, sans faille d'accès, et dont le code reste facile à modifier.

**Comment lire ce document**
- **Section 0** : le récapitulatif en un coup d'œil (avancement, gains, schéma).
- **Section 1** suffit pour savoir où on en est et quoi faire ensuite.
- **Sections 2 à 5** : un thème chacune, toujours dans le même ordre : *Le problème* → *Fait* → *À faire*.
- **Section 6** : la liste des vérifications à faire à la main.
- **Section 7** : la méthode, pour refaire ou prolonger le travail de la même façon.
- **Annexes** : chiffres détaillés et historique des PR.

Légende : ✅ fait · 👤 à faire par toi, sans code · 🛠 chantier de code · ⏳ en attente d'une condition

Dernière mise à jour : 5 décembre 2026, après le chargement à la demande des onglets Sorts et Profil de la fiche.

---

## 0. Récapitulatif en un coup d'œil

### Avancement par thème

Chaque thème est découpé en chantiers concrets, ceux des sections 2 à 5. Le pourcentage compte les chantiers terminés, sans pondérer leur taille.

```text
Quota Firestore   ███░░░░░░░   29 %   2 / 7   ← le plus important, bloqué par la mesure de séance
Sécurité          ███████░░░   71 %   5 / 7
Performance       █████░░░░░   50 %   4 / 8
Qualité du code   █████░░░░░   50 %   5 / 10
──────────────────────────────────────────
Total             █████░░░░░   50 %  16 / 32
```

| Thème | ✅ Fait | Reste |
|---|---|---|
| **Quota** | Profil des coûts · Mesure automatique par séance | 👤 Mesurer une séance · 🛠 Levier de séance · Catalogue boutique · Statistiques · Collections relues à chaque visite |
| **Sécurité** | Revue des règles · E-mail étape 1 · Carnet de bestiaire protégé · Règles déployées · Échappement HTML | ⏳ E-mail étape 2 · 👤 Permissions `npc_affinites` à trancher |
| **Performance** | Démarrage allégé · Polices · Images réduites · Fiche personnage allégée | CSS des pages hors du démarrage · Hauts-faits par lots · Vignettes · Découpage du VTT |
| **Qualité** | Code JS mort · CSS mort · Déclarations écrasées · Bugs CSS corrigés · Passe lint | Restes VTT · Échappement unifié · `chat.js` dans la couche données · Tokens et `!important` · Lint dans `tools/` |

### Gains mesurés (avant → après)

Barre pleine = taille avant ; la longueur de la barre « après » est proportionnelle.

```text
JS au démarrage      avant ████████████████████  1 817 Ko
                     après █████████████░░░░░░░  1 208 Ko   −33 %
CSS au démarrage     avant ████████████████████    993 Ko
                     après ███████████████░░░░░    725 Ko   −27 %
Images au démarrage  avant ████████████████████    284 Ko
                     après █████░░░░░░░░░░░░░░░     64 Ko   −77 %
Fiche personnage     avant ████████████████████  2 739 Ko
                     après ███████████████░░░░░  2 008 Ko   −27 %
Émotes               avant ████████████████████    162 Mo
                     après ██░░░░░░░░░░░░░░░░░░     20 Mo   −88 %
Tâches longues       avant ████████████████████  2 045 ms
                     après █████████████░░░░░░░  1 365 ms   −33 %
CSS du projet        avant ████████████████████  4 007 Ko
                     après ████████████████░░░░  3 152 Ko   −21 %
Lectures Firestore   avant ████████████████████     13
                     après ████████████████████     13       =   (voulu : aucune lecture ajoutée)
```

Également : ≈ 5 700 lignes de JS mort et ≈ 26 600 lignes de CSS retirées · 2 failles traitées (bestiaire corrigé, e-mail à moitié) · 7 bugs d'affichage existants corrigés (6 polices, 1 commentaire CSS cassé) · 1 276 tests, tous verts.

### Vue d'ensemble

```mermaid
flowchart TB
  subgraph Q["Quota Firestore · 29 %"]
    direction LR
    Q1["✅ Profil des coûts"]:::done ~~~ Q2["✅ Mesure par séance<br/>PR 642"]:::done ~~~ Q3["👤 Mesurer une<br/>vraie séance"]:::user ~~~ Q4["🛠 Choisir le levier"]:::todo
  end
  subgraph S["Sécurité · 71 %"]
    direction LR
    S1["✅ E-mail étape 1<br/>PR 642"]:::done ~~~ S2["✅ Bestiaire protégé<br/>règles déployées"]:::done ~~~ S3["✅ Échappement HTML<br/>PR 646"]:::done ~~~ S4["⏳ E-mail étape 2"]:::wait
  end
  subgraph P["Performance · 50 %"]
    direction LR
    P1["✅ Démarrage −33 % JS<br/>PR 641"]:::done ~~~ P2["✅ Images −77 %<br/>PR 641"]:::done ~~~ P3["✅ Fiche −27 %<br/>PR 649"]:::done ~~~ P4["🛠 CSS des pages<br/>hors démarrage"]:::todo
  end
  subgraph C["Qualité du code · 50 %"]
    direction LR
    C1["✅ Code et CSS morts<br/>PR 641 · PR 646"]:::done ~~~ C2["✅ 7 bugs d'affichage<br/>corrigés"]:::done ~~~ C3["✅ Passe lint<br/>PR 646"]:::done ~~~ C4["🛠 Au fil de l'eau"]:::todo
  end
  Q ~~~ S ~~~ P ~~~ C

  classDef done fill:#1f6f43,stroke:#1f6f43,color:#fff
  classDef user fill:#1d4f91,stroke:#1d4f91,color:#fff
  classDef todo fill:#5b5b5b,stroke:#5b5b5b,color:#fff
  classDef wait fill:#8a6100,stroke:#8a6100,color:#fff
```

Vert : fait · Bleu : à faire par toi · Gris : chantier de code · Orange : en attente d'une condition. Le schéma s'affiche sur GitHub ; ailleurs, le tableau ci-dessus dit la même chose.

---

## 1. Tableau de bord

### État par thème

| # | Thème | Risque si on ne fait rien | État | Prochaine action |
|---|---|---|---|---|
| 1 | **Quota Firestore** | **Élevé** : au-delà de 50 000 lectures par jour, Firestore bloque et la séance s'arrête | Outil de mesure en place, coût réel jamais mesuré | 👤 Mesurer la prochaine séance |
| 2 | **Sécurité** | Moyen : faille réelle mais étroite | Carnet de bestiaire protégé (règles déployées) ; e-mail : étape 1 faite, étape 2 en attente | ⏳ Étape 2 e-mail |
| 3 | **Performance** | Faible : confort sur appareil lent | Gros gains faciles livrés ; fiche personnage allégée de 27 % | 🛠 CSS propre aux pages hors du démarrage |
| 4 | **Qualité du code** | Faible : ralentit les futures modifications | Code et CSS morts purgés, lint passé | 🛠 Au fil de l'eau |

### Prochaines actions, dans l'ordre

1. ✅ ~~**Déployer les règles Firestore**~~ : fait le 5 décembre 2026 → section 3.
2. 👤 **Faire la recette manuelle** en ligne, surtout le VTT et le chat → section 6.
3. 👤 **Mesurer la prochaine séance** avec `firebaseUsage.seance()` → section 2.
4. 🛠 **Choisir le chantier quota** d'après la mesure, avec le tableau de la section 2. Le catalogue boutique n'est plus le candidat par défaut : ré-estimé à un coût élevé.
5. ⏳ **Activer l'étape 2 de la vérification e-mail**, quand tous les joueurs inscrits par e-mail auront confirmé leur adresse → section 3.
6. 🛠 Chantiers de performance et de qualité, selon le temps disponible → sections 4 et 5.

---

## 2. Quota Firestore — priorité 1

### Le problème
- Une séance de 3 h coûte, **par estimation**, **25 000 à 45 000 lectures**. Le plafond gratuit est de **50 000 par jour**.
- Au-delà, Firestore refuse les lectures jusqu'au lendemain : **la partie s'arrête en pleine séance**. C'est le seul risque du rapport qui peut casser une partie.
- D'où vient le coût : chaque écriture sur un document suivi est **relue par chaque joueur connecté** (≈ 4 en séance). Ce sont donc les écritures en direct qui coûtent (PV, tokens, tours de combat), pas l'ouverture des pages.
- Ce qu'on ne sait pas encore : **le coût réel**. Il n'a jamais été mesuré, seulement estimé en lisant le code. Le VTT est déjà optimisé (PV regroupés sur 700 ms, présence toutes les 3 min) : optimiser au hasard risquerait de casser la synchro en direct pour rien.

### ✅ Fait
- **Aucune lecture ajoutée** par les changements de performance : 13 au démarrage et 73 sur le parcours de 19 pages, avant comme après.
- **Abonnements sains** : pas de fuite, et une page déjà visitée ne coûte **aucune** lecture (sauf Statistiques : 4, et Bestiaire : 1). Détail dans `docs/firestore-read-profile.md`.
- **Historique de consommation par séance** (`shared/firestore-metrics.js`, PR #642) :
  - chaque navigateur garde le résumé de ses 10 derniers chargements de l'app, **en local** : 0 lecture, 0 écriture ;
  - pour chaque collection, il sépare **`initialReads`** (ouverture d'un écran, entrée dans le VTT, rechargement) et **`liveReads`** (changements reçus en direct). C'est cette distinction qui dit quel levier utiliser.

### À faire

**Étape 1 — 👤 Mesurer une vraie séance** (aucun code)
1. Jouer la séance normalement, **sans recharger la page** si possible (un rechargement coupe la mesure en deux).
2. Après la partie, sur le PC du MJ **et** sur celui d'un joueur : F12 → Console → taper `firebaseUsage.seance()` (le chargement le plus gros des dernières 24 h, même après un rechargement).
3. Le même jour, noter le total des lectures dans la console Firebase (Firestore → Utilisation) : c'est l'estimation la plus proche de la facture (le rapport de facturation fait foi, avec un léger décalage). Les tableaux des navigateurs disent **quelle collection** coûte ; ils ne voient ni les lectures des règles ni le cache local.

**Étape 2 — 🛠 Choisir le levier selon le résultat**

| Si le tableau montre en tête… | Cause probable | Levier |
|---|---|---|
| `characters`, surtout en `liveReads` | PV et Garde écrits pendant les combats | Leviers PV ci-dessous |
| Tokens ou scènes, surtout en `initialReads` | Entrées dans le VTT, rechargements, changements de scène | Garder les scènes abonnées au lieu de les relire |
| `vtt/session` ou `vttLog` | Diffusions fréquentes (règle, tours, journal) | Espacer ou regrouper ces écritures |
| Une collection de page (PNJ, Bastion, Agenda) | Relue à chaque visite | La rendre « session-live » |
| Rien de net | Coût réparti | Le chantier boutique reste rentable |

Leviers PV et Garde, à décider par le MJ :
- Garde regroupée en fin de tour : gain faible, un +1 peut se perdre si l'onglet est fermé.
- PV des PJ gardés sur le token pendant le combat, synchronisés à la fin : gain fort, mais la fiche ne suit plus les PV en direct pendant le combat.

**Autres chantiers 🛠**

| Chantier | Gain | Coût | Risque |
|---|---|---|---|
| **Catalogue boutique en documents groupés** | ≈ 508 → 3 lectures par joueur et par session froide | **Élevé** (ré-estimé) | Stock modifié par les joueurs ; synchro ; règles Firestore |
| Statistiques sans relecture à chaque visite | −4 lectures par visite | Faible | Faible |
| Collections relues à chaque visite (`npc_affinites`, `bastionAnnonces`, `bastionWallComments`, `availabilities`) | Revisites gratuites | Faible | Un abonnement permanent coûte à chaque écriture : décider avec les chiffres de l'étape 1 |

- **Catalogue boutique** : la collection `shop` (≈ 508 objets) est lue par une dizaine de modules (fiche et inventaire, Bestiaire, Trame, PNJ, Artisan…). Chaque joueur la relit donc en entier à chaque session froide, pas seulement en visitant la boutique.
  - Proposition initiale : quelques documents `shop_catalog/{chunk}` d'environ 200 objets, tenus à jour par le client MJ, sur le modèle de `settings/dashboardSummary`.
  - **Ré-estimé le 5 décembre 2026 : coût élevé.** Les joueurs modifient eux-mêmes le stock (`dispo`) quand ils achètent ou revendent. Un catalogue tenu par le MJ serait faux tant que le MJ n'est pas connecté. Il faudrait sortir le stock dans un document à part, revoir les transactions d'achat et brancher le catalogue dans le cache de `data/firestore.js`.
  - Gain à relativiser : ≈ 500 lectures par joueur et par session froide, soit quelques pourcents du coût estimé d'une séance. À ne lancer que si la mesure de séance montre `shop` en tête.
- **Statistiques** : passer ses 4 documents par `watchPageDoc` ou le cache TTL, comme les autres pages.

---

## 3. Sécurité — priorité 2

### Le problème
Deux failles trouvées dans les règles Firestore :
1. **Accès à une aventure avec un e-mail non vérifié.** Le MJ invite `ami@exemple.fr`, qui n'a pas encore de compte. Quelqu'un qui connaît cette adresse crée le compte à sa place et entre dans l'aventure. L'app n'envoyait aucun e-mail de confirmation.
   - Impossible sur une adresse déjà inscrite (Firebase refuse un second compte).
   - Les comptes Google ne sont pas concernés : ils sont toujours vérifiés.
2. **Carnet de bestiaire modifiable par n'importe quel membre.** Chaque document est le carnet d'un joueur, mais tout membre de l'aventure pouvait l'écraser.

Points solides, rien à faire : CSP stricte (une injection HTML ne peut pas exécuter de script), règles cloisonnées par aventure, contenus secrets lisibles par le MJ seul, `users` modifiable seulement sur e-mail/pseudo/avatar, `STATE.isAdmin` utilisé pour l'affichage seulement.

### ✅ Fait
- **E-mail, étape 1 — code** (PR #642, `core/auth.js`) : le lien de confirmation est envoyé à l'inscription. Tant que l'adresse n'est pas confirmée, un bandeau propose de le renvoyer. Après le clic dans la boîte mail, l'app le détecte seule au retour sur l'onglet. Comptes Google non concernés.
- **Règles écrites** dans `docs/firestore-rules.md` :
  - carnet de bestiaire : chacun n'écrit que **son** carnet, le MJ tous ;
  - e-mail, étape 2 : la condition `email_verified` est déjà écrite **en commentaire**, prête à activer.
- **Échappement HTML** ajouté sur les noms, emojis et descriptions d'aventures et d'invitations (PR #646).
- **Règles déployées** en production le 5 décembre 2026 (version de `main` après la PR #647) : la règle du carnet de bestiaire est active. La condition e-mail reste en commentaire, donc personne n'a perdu l'accès.

### À faire

**Comment déployer les règles** (à refaire après chaque modification de `docs/firestore-rules.md`)
1. Ouvrir `docs/firestore-rules.md` **sur `main`** (pas une copie locale en cours de modification), tout copier.
2. Console Firebase → Firestore → Règles → coller → **Publier**.

Attention : si une autre branche modifie aussi les règles, déployer depuis `main` une fois tout mergé, pour ne pas écraser une autre fonctionnalité.

**👤 Prochain déploiement** : quand le suivi d'activité (onglet Statistiques › Activité, règle `activity/{uid}`) sera mergé. Sans ce redéploiement, l'onglet ne pourra ni écrire ni lire ses données.

**⏳ E-mail, étape 2** (les commentaires « ÉTAPE 2 e-mail » de `firestore-rules.md` renvoient ici, ex-section B3). Dans cet ordre :
1. 🛠 **Code d'abord, publié et vérifié en ligne avant les règles** :
   - liste des aventures (`core/adventure.js` `loadUserAdventures`, appelée par `core/init.js`) : la recherche par e-mail et celles par ancien compte sont dans le même `Promise.all` que la recherche par compte courant. Une fois l'étape 2 active, une recherche refusée fait tout échouer, y compris les aventures où le joueur est membre par son compte. Garder le résultat du compte courant, isoler les refus des recherches facultatives, ne lancer la recherche par e-mail que si l'adresse est confirmée ;
   - invitations (`loadUserInvitations`, hub `features/aventures.js`) : même requête par e-mail (`invitedEmails`), dont le refus est mis en cache comme « aucune invitation » ;
   - après confirmation de l'adresse (jeton rafraîchi) : recharger aventures **et** invitations.
2. 🛠 **Anciens chemins de rattachement** : `isAccountSelfRepair` via `hasPreviousUidAccess` (sans vérification d'e-mail) et les anciens marqueurs `lastSelfRelink` (transfert de fiche) : les fermer ou exiger l'adresse confirmée.
3. 👤 **Contrôler et nettoyer les membres** de chaque aventure : une invitation acceptée avec une adresse non confirmée a inscrit le compte pour de bon ; l'étape 2 ne le retire pas. Retirer les comptes inconnus.
4. 👤 Attendre que le bandeau « Confirme ton adresse » ait disparu chez les joueurs inscrits par e-mail (il est fermable : demander plutôt que se fier à son absence).
5. Dans `docs/firestore-rules.md`, décommenter les **6** lignes `request.auth.token.email_verified == true &&` marquées « ÉTAPE 2 e-mail » : `hasEmailAccess`, `hasPreviousUid`, `isSameEmailSelfRelink` (accès) et `hasEmailInvite`, `isInviteAccept`, `isInviteDecline` (invitations).
6. Redéployer comme ci-dessus.

Un joueur pas encore confirmé perdrait alors l'accès aux aventures où il n'entre **que** par son e-mail. Il le retrouve dès qu'il clique sur le lien.

**👤 Permissions à confirmer**
- `npc_affinites` : tout membre peut écrire. À garder si les joueurs règlent eux-mêmes leurs affinités ; sinon réserver l'écriture au MJ.
- `vttPings` : tout membre peut remplacer ou supprimer le ping d'un autre (1 document par joueur côté client) → limiter à `id == request.auth.uid`.
- Fiches (`characters`) : la branche « don entre membres / Marché du Bastion » laisse **tout membre** modifier `inventaire`, `inventoryHistory` et `compte` (l'or) de **n'importe quelle** fiche. Le plus sérieux des trois : il faut valider l'échange entier dans la règle (relevé par la relecture Codex, préexistant).
- `errors` : tout joueur connecté peut écrire. C'est voulu (capteur d'erreurs, collection bornée, lecture MJ seul). Un joueur malveillant pourrait la remplir : acceptable dans un groupe d'amis.

---

## 4. Performance — priorité 3

### Le problème
Le démarrage chargeait du code et du CSS de pages pas encore ouvertes, et des images bien plus grandes que leur affichage.

### ✅ Fait (PR #641)

| Démarrage connecté | Avant | Après |
|---|---:|---:|
| JS téléchargé | 1 817 Ko | 1 208 Ko (**−33 %**) |
| CSS de l'app | 993 Ko | 725 Ko (**−27 %**) |
| Images au démarrage | 284 Ko | 64 Ko (**−77 %**) |
| Lectures Firestore | 13 | 13 |

- Statistiques et console MJ chargées seulement quand on les ouvre (`pages.js` : 380 → 74 Ko).
- Chat chargé après la connexion ; polices décoratives chargées seulement sur les pages libres.
- Émotes : 162 Mo → 20 Mo (redimensionnées à 384 px). La page Statistiques téléchargeait 10 Mo d'émotes pour des icônes de 24 px, c'est 1,2 Mo aujourd'hui.

Détail des mesures : annexe A.

### ✅ Fait (PR #649) — fiche personnage allégée
- Les onglets **Sorts** (`spells.js` et ses dépendances) et **Profil** (`free-page.js`, l'éditeur de bio) ne se chargent plus à l'ouverture de la fiche, mais à la première ouverture de leur onglet. Un court « Chargement… » s'affiche à la place.
- Code chargé par la fiche : **2 739 Ko / 130 modules → 2 008 Ko / 121 modules (−27 %)**, mesuré sur le graphe d'imports statiques.
- Vérifié dans le navigateur : ouverture sur Combat sans aucun des deux modules ; onglet Sorts (40 sorts, forge d'un sort) ; onglet Profil (bio affichée, éditeur ouvert puis annulé) ; 0 erreur console. 1 276 tests verts.

### À faire 🛠

| # | Chantier | Gain | Coût | Risque |
|---|---|---|---|---|
| 1 | **CSS propre à certaines pages** sorti du démarrage | ≈ −200 Ko de CSS au démarrage | Moyen | Ordre de cascade |
| 2 | Galerie Hauts-faits rendue par lots | −200 ms de blocage | Faible | Faible |
| 3 | Vignettes d'images dans les grilles (à ré-estimer) | Inconnu | Inconnu | Nul pour le quota |
| 4 | Découpage du VTT | 1,7 Mo à analyser avant la première image | Élevé | Moyen |

1. **CSS** : `features.css` (chargé au démarrage) contient des sections propres à certaines pages, à déplacer dans `FEATURE_CSS`. `characters.css` peut être scindé par onglet.
2. **Hauts-faits** : 144 cartes rendues d'un coup. Rendre d'abord la partie visible, puis le reste en `requestIdleCallback`.
3. **Vignettes** : la piste « URL de transformation Cloudinary » ne s'applique pas, car Cloudinary est désactivé (`CLOUDINARY_ENABLED = false`). Les images téléversées sont déjà redimensionnées à l'envoi (≤ 1 400 px). Restent les images servies depuis GitHub (`images/illustrations` 160 Mo, `images/maps` 241 Mo) : mesurer d'abord quelles grilles les chargent en pleine taille, puis générer des `*-thumb.webp` à l'import (`github-folder.js`) si le gain le justifie.
4. **VTT** : `vtt.js` (903 Ko) + `vtt.css` (723 Ko). Continuer `docs/vtt-decomposition.md` : inspecteur, tray et combat chargés à l'ouverture de leur panneau.

---

## 5. Qualité du code — priorité 4

### Le problème
L'impression de « spaghetti » vient surtout de **fichiers trop gros**, qui mélangent HTML en chaîne, état, accès aux données et handlers. L'architecture de fond est saine : couche données avec caches, navigation chargée à la demande, registre d'actions.

### ✅ Fait

| Volume du code | Avant #641 | Aujourd'hui |
|---|---:|---:|
| `assets/js` | 8 416 Ko · 155 600 lignes | 8 155 Ko · 150 500 lignes |
| `assets/css` | 4 007 Ko · 93 100 lignes | 3 152 Ko · 66 500 lignes (**−28 %**) |
| Tests | 1 271 | 1 273, tous verts |

Le JS a aussi reçu de nouvelles fonctionnalités entre-temps (PR #643 et #645) : la baisse nette sous-estime donc le nettoyage.

- **Code mort retiré** : ≈ 5 700 lignes de JS jamais appelées ou jamais lues, plus de 116 imports inutiles, des blocs inatteignables et une branche en double.
- **CSS mort retiré** : les règles dont aucun sélecteur n'existe plus, et **2 482 déclarations toujours écrasées** par une déclaration identique plus bas dans le même fichier.
- **Vrais bugs corrigés**
  - `histoire.css` : une ouverture de commentaire `/*` manquante faisait ignorer la règle de la modale mission.
  - 6 raccourcis `font: … inherit` invalides (PNJ, diaporama, VTT) : le navigateur ignorait toute la ligne. Ces boutons ont maintenant la police prévue.
  - Régression de #641 rattrapée : un import retiré par erreur cassait l'arme « mains nues » de la fiche (PR #644).
- **Uniformisation** : un seul chargeur de CSS à la demande (`shared/stylesheet.js`) ; échappement HTML partagé (`shared/html.js`) ; actions de connexion factorisées dans `navigation.js`.

### À faire 🛠

**Petits restes, sûrs**
- `vtt.js` : `closeModal` appelé sans être importé. L'appel est protégé par un `typeof`, donc il ne fait **rien** au lieu de planter. Vérifier si une modale devait se fermer à cet endroit.
- 3 actions VTT câblées sans aucun bouton (`_vttTrayFilter`, `_vttCombatTab`, `_vttMsAttackSlot`) et `vitalsHtml` calculé mais jamais affiché (`vtt-inspector.js`) : à confirmer, puis supprimer.
- Copies locales de l'échappement HTML (`collection/runtime`, `spell-system`, `upload-cloudinary`, `armor-set-settings`, `character-rules`, `equipment-slots`) : elles transforment `null` en `''`, contrairement à `html._esc`. Unifier en vérifiant chaque appel.

**Règles pour tout nouveau code**
- Câblage : `registerActions` (global) ou `bindScopedActions` (scopé). Jamais de `window.*` ni de `onclick`.
- Données : toujours par `data/firestore.js`. Seule vraie entorse restante : `chat.js`, qui fait ses requêtes lui-même ; à déplacer dans `data/firestore-queries.js`.
- Style : une classe plutôt qu'un `style="…"` dans un template ; un token `var(--…)` plutôt qu'une couleur en dur.

**Chantiers de fond, au fil des modifications**

| Indicateur | Valeur | Objectif |
|---|---:|---|
| Couleurs hex en dur / `var(--…)` dans le CSS | ≈ 3 600 / 17 900 | Remplacer par des tokens au fil des retouches |
| `!important` | 856 | Baisser en corrigeant la spécificité, pas en en ajoutant |
| Sélecteurs déclarés plusieurs fois dans un même fichier | 1 067 | Fusionner au fil des retouches |
| `style="…"` dans les templates JS | ≈ 1 260 | Remplacer par des classes |
| Plus gros fichiers | `vtt.js` 903 Ko, `spells.js` 327, `shop.js` 315, `free-page.js` 312 | Découper par onglet ou par panneau |

**Tests plus robustes** : une partie des tests lit le **texte source** des fichiers ; tout déplacement de code les casse sans changer le comportement. Écrire les nouveaux tests sur les modules purs (`shared/*`, `*-calc.js`).

---

## 6. Recette manuelle

Ce que la comparaison automatique n'a **pas** couvert. À faire en ligne, de préférence sur une aventure de test pour les écritures.

- [ ] **VTT** : ouverture, tokens, émotes posées avec un fort zoom ; survol de l'inspecteur, du tray, du combat et de la mini-fiche (`vtt.css` nettoyé sans comparaison visuelle).
- [ ] **Chat** : ouverture du tiroir ; apparaît après la connexion, disparaît à la déconnexion, suit le changement d'aventure.
- [ ] **Modales** : fiches PNJ, lightbox des Hauts-faits, éditeurs, modale mission.
- [ ] **PNJ et diaporama** : les boutons corrigés ont une police cohérente avec le reste.
- [ ] **Fiche personnage** : détail de l'arme « mains nues » ; onglet Sorts (liste, forge, glisser pour ranger, cocher « préparé ») ; onglet Profil (bio, composer puis enregistrer) ; fiche d'un PNJ avec des sorts, puis retour sur la fiche d'un perso (les sorts affichés doivent être ceux du perso).
- [ ] **Carnet de bestiaire** (règle déployée) : un joueur coche son carnet sans erreur ; le MJ modifie le carnet d'un joueur en vue « en tant que ».
- [ ] **Actions d'écriture** : sauvegarder, envoyer, supprimer.
- [ ] **Statistiques** : chaque onglet, et l'ouverture depuis un lien du tableau de bord.
- [ ] **Console MJ** : validation de sorts, réparations, rattachement et fusion de joueurs.
- [ ] **Pages libres** (bio, Guide, joueurs, diaporama) : polices décoratives appliquées. Un léger changement de police au premier affichage est normal.
- [ ] **Admin raretés** : ouverture et tri par glisser.
- [ ] **Mobile** et **thème jour/nuit** : survol des pages principales.
- [ ] **Inscription par e-mail** (compte de test) : l'e-mail de confirmation arrive, le bandeau disparaît après le clic.

---

## 7. Méthode

### Principes
1. **Mesurer avant d'optimiser.** Aucun levier quota sans chiffres de séance ; aucun gain de performance annoncé sans mesure avant/après.
2. **Comparer à conditions égales.** Avant et après tournent dans le même navigateur, la même session, sur les mêmes données.
3. **Ne supprimer que ce qui est prouvé mort.** Par analyse du code (portée des variables, cascade CSS), jamais « à l'œil » ni par simple recherche de texte. Dans le doute, on garde.
4. **Ne jamais écrire dans la vraie campagne pour vérifier.** Ce qui ne peut pas se vérifier sans écrire va dans la recette manuelle (section 6).
5. **Un chiffre = une commande.** Chaque chiffre de ce rapport doit pouvoir être refait (voir les outils ci-dessous).
6. **Petites PR par thème**, tests verts avant ouverture, risques et zones non vérifiées écrits dans la PR.

### Comment prioriser
On classe chaque problème par **gravité**, puis par **probabilité**, puis par **coût** :

| Gravité | Exemple |
|---|---|
| 1. Casse une partie | Quota dépassé en séance |
| 2. Expose des données | Accès sans e-mail vérifié |
| 3. Gêne l'utilisateur | Lenteur sur appareil lent |
| 4. Ralentit le développement | Fichiers trop gros, code mort |

À gravité égale, on commence par ce qui est le plus probable, puis le moins cher.

### Outils

| Outil | Commande | Ce qu'il prouve | Dans le dépôt |
|---|---|---|---|
| Tests | `node --test tests/*.test.js` | Pas de régression sur la logique testée | Oui |
| CSS mort | `node tools/css-unused.mjs` (`--verbose`, `--write --all`) | Règles dont aucun sélecteur n'est utilisé | Oui |
| Version des assets | `node tools/bump-assets.mjs` | Cache navigateur invalidé après une modif CSS | Oui |
| Quota par séance | Console : `firebaseUsage.seance()` + console Firebase | Lectures et écritures réelles, par collection | Oui |
| Lint JS (ESLint) | Règles `no-undef`, `no-unused-vars`, `no-unreachable` | Imports manquants, code jamais lu ou inatteignable | Non |
| Lint CSS (Stylelint) | Règles `declaration-property-value-no-unknown`, `no-duplicate-selectors` | Valeurs que le navigateur ignore, sélecteurs en double | Non |
| Déclarations CSS écrasées | Script PostCSS | Même sélecteur + même `@media` + même propriété redéclarée plus loin | Non |
| Comparaison visuelle | Harnais injecté dans la page | Styles calculés et tailles identiques avant/après | Non |
| Graphe d'imports | Script Node (imports statiques d'un module, avec ou sans un module exclu) | Code réellement chargé par une page, gain d'un chargement à la demande | Non |

Les outils marqués « Non » ont été lancés hors du dépôt pour ne pas ajouter de dépendance. À intégrer dans `tools/` si on veut refaire ces passes régulièrement : `no-undef` seul aurait évité la régression de #641.

### Protocoles

**Performance**
- Serveur local sans cache HTTP, navigateur intégré, session MJ connectée, aventure réelle.
- Pour chaque page : temps de rendu (jusqu'à `app:page-rendered`), temps stabilisé (600 ms sans requête ni lecture), Ko de JS/CSS/images, tâches longues (> 50 ms), lectures Firestore, nombre de nœuds.
- Scénarios : démarrage connecté, première visite de 19 pages, même parcours rejoué, Hauts-faits à froid.
- « Avant » = instantané de la branche principale servi sur la même origine (même session Firebase) ; « après » = la branche de travail.

**Nettoyage JS**
1. ESLint signale les noms jamais lus et les imports manquants.
2. Un script retire uniquement ce qui est prouvé jamais lu et sans effet de bord ; il recommence jusqu'à ne plus rien trouver.
3. Relecture humaine des cas avec effet de bord, puis tests.

**Nettoyage CSS**
1. Règles mortes : `tools/css-unused.mjs`. Une règle n'est retirée que si **tous** ses sélecteurs sont morts ; les classes construites dynamiquement sont reconnues.
2. Déclarations écrasées : retirées seulement si une déclaration identique (même sélecteur, même `@media`, même propriété, importance au moins égale) suit dans le même fichier. Les replis volontaires sont gardés : doublons consécutifs, valeurs récentes (`dvh`, `color-mix`…), préfixes `-webkit-`.
3. Stylelint pour les valeurs invalides.

**Vérification visuelle**
- Pour chaque page et chaque onglet : relevé de 46 propriétés de style et de la taille de chaque élément, avant puis après, dans la même session.
- Chaque écart est expliqué ou corrigé. Écarts normaux : survol de la souris, animations, focus, sous-onglet mémorisé, images en cours de chargement.
- Dernier passage (PR #646) : 19 pages, 60 états, ≈ 51 000 éléments, 0 erreur console.

### Limites
- Poste de développement rapide et serveur local : les temps bougent peu. Le gain se lit surtout en Ko téléchargés, ce qui compte sur un appareil lent ou en 4G.
- Non mesurés : le VTT (il écrit une présence visible des autres joueurs) et les pages `sessions` et `diapo` (désactivées pour l'aventure de test).
- Sécurité : revue des règles et du code d'authentification, sans test d'intrusion sur la vraie base.

---

## Annexe A — Chiffres détaillés de performance (PR #641)

**Démarrage connecté**

| Mesure | Avant | Après | Écart |
|---|---:|---:|---:|
| JS téléchargé | 1 817 Ko · 110 modules | 1 208 Ko · 97 modules | −33 % |
| CSS de l'app | 993 Ko | 725 Ko | −27 % |
| CSS Google Fonts | 86 Ko | 39 Ko | −55 % |
| `@font-face` déclarées | 208 | 102 | −51 % |
| Images (logo, favicon…) | 284 Ko | 64 Ko | −77 % |
| Dernier fichier reçu | 1 066 ms | 874 ms | −18 % |
| Lectures Firestore | 13 | 13 | = |

Écran de connexion : 1 652 Ko / 107 modules → 935 Ko / 89 modules (−43 %).

**Première visite de 19 pages (totaux)**

| Mesure | Avant | Après |
|---|---:|---:|
| Temps de rendu | 3 202 ms | 2 981 ms |
| Temps stabilisé | 7 562 ms | 6 819 ms |
| Tâches longues | 2 045 ms | 1 365 ms (−33 %) |
| JS (démarrage + parcours) | 6 264 Ko | 5 954 Ko |
| CSS (démarrage + parcours) | 3 361 Ko | 2 712 Ko (−19 %) |
| Lectures Firestore | 73 | 73 |

Revisites : toutes les pages s'affichent entre 10 et 370 ms. Les 4,3 s des Hauts-faits au tout premier passage viennent du chargement à froid des 146 documents ; une fois la session chaude, la page s'affiche en ≈ 0,6 s.

**Images** (mêmes URL, rien à migrer ; originaux dans l'historique git)

| Lot | Avant | Après |
|---|---:|---:|
| `images/emotes/` (85 PNG affichés ≤ 48 px) | 162 Mo | 20 Mo |
| `images/avatar/Pastel_*` (9 PNG) | 13,9 Mo | 1,6 Mo |
| Logo (affiché ≤ 72 px) | 252 Ko | 31 Ko |
| `favicon.ico` | 178 Ko | 7 Ko |

## Annexe B — Historique des PR

| PR | Contenu |
|---|---|
| #641 | Performance : démarrage allégé, code et CSS morts purgés, images réduites, outil `css-unused.mjs` |
| #642 | Historique de quota par séance, vérification e-mail (étape 1), règle du carnet de bestiaire, ce rapport |
| #644 | Correctif : import `getMainWeapon` retiré par erreur en #641 |
| #646 | Passe lint JS/CSS : code mort, déclarations écrasées, 5 déclarations de police invalides (6 éléments), échappement HTML (inclut #644) |
| #647 | Ce rapport réorganisé : tableau de bord, sections par thème, méthode |
| #648 | Règles Firestore déployées (rapport) |
| #649 | Fiche personnage : onglets Sorts et Profil chargés à la demande (−27 % de code) ; catalogue boutique et vignettes ré-estimés (inclut #648) |
