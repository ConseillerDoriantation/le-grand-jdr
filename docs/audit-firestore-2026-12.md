# Audit Firestore — décembre 2026

But : lister ce qui coûte encore des lectures, écritures et suppressions
Firestore et ce qu'il reste à gagner. Trois garde-fous pour tout levier :
**règles métier** intactes (aucun bug ni régression), **performances** (aucune
page plus lente), **qualité du code** (conventions du CLAUDE.md). Chaque levier
est contesté en binôme avec Codex avant d'être retenu. Ni sécurité dégradée.

Depuis le 23 décembre 2026, les pions passent par un relais Realtime Database
(décision du propriétaire, voir `realtime-database.md`). Firestore garde toutes
les écritures et leurs règles.

Mesure de référence : une grosse séance côté MJ (291 min), relevée avec
`firebaseUsage()` **avant** les PR #683 → #689.

| Poste | Lectures | Écritures | Nature |
|---|---:|---:|---|
| Total client MJ | 6 468 | 1 024 | |
| `vttTokens` | 3 016 | 553 | récurrent (fan-out : 1 écriture = 1 lecture par client à l'écoute) |
| `vttSons` | 640 | — | ponctuel (repli : index des sons pas encore écrit) |
| `shop` | 490 | — | ponctuel (chargement à froid MJ, collection complète) |
| `vttLog` | 472 | — | récurrent (fan-out du journal) |
| `presence` | 378 | — | récurrent (battement toutes les 3 min à l'époque) |
| `vttPings` | 269 | — | récurrent (pings, 1 doc/joueur) |
| `achievements` | 148 | — | ponctuel (chargement à froid MJ) |

## 1. Déjà en place (ne pas refaire)

Couche données (`data/firestore.js`) :
- listeners **session-live** (1 `onSnapshot` par collection/doc pour toute la
  session, 0 lecture de plus d'une page à l'autre) ; cache TTL mémoire pour le
  reste ; cache IndexedDB à froid ; coalescing des lectures en vol ;
- **index groupés** (`shopIndex`, achievements, bestiary, story, collection) :
  les joueurs lisent 1 document au lieu de la collection ;
- `settings/dashboardSummary` : le dashboard joueur ne lit plus
  Trame/Hauts-faits/Collection ;
- `vtt/soundsIndex` : la bibliothèque de sons tient en 1 document. Les 640
  lectures de la séance de référence venaient du repli (index absent) ; le MJ
  écrit l'index au premier chargement complet, le coût ne se reproduit pas.

VTT et présence (PR #683 → #689) :
| PR | Changement | Effet attendu |
|---|---|---|
| #683 | Mesure des écritures par forme (`firebaseUsage().printWrites()`) | outil de diagnostic, 0 coût |
| #684 | Déplacements clavier regroupés (commit après 300 ms d'arrêt, vidage à l'onglet masqué / `pagehide`) | une rafale de flèches = 1 écriture au lieu d'une par appui |
| #685 | Attaque : PV + états + types de dégâts de la cible en **1** écriture | −1 écriture par cible touchée qui consomme un état |
| #686 | Coût de l'action (PM/mana) + action utilisée sur la source en **1** écriture (`vtt-patch-batcher.js`) | −1 écriture par action payante |
| #687-#688 | Présence : battement 3 → 15 min, expiration 20 min | ≈ −80 % des écritures de présence et de leur fan-out |
| #689 | Présence écrite tout de suite au retour sur l'onglet si le dernier battement est périmé | corrige l'arrivée « invisible » sans coût en plus |

Déjà présents avant : époque de tour (aucune écriture de token au reset de
round), règle MJ limitée à 1 écriture / 600 ms, flux visuels (pings, casts,
réactions, pages, tokens, dessins) mis en pause après 2 min d'onglet masqué (1 min depuis L4),
rafales de PV/PM différées.

## 2. Ce qui reste — leviers classés

Le gros du coût restant est **le fan-out des tokens** : chaque déplacement,
PV, état… est une écriture lue par chaque client présent. Il est fixé par les
règles métier (tout le monde voit la table en direct) : on est proche du
plancher. Les leviers restants valent chacun quelques pourcents.

| # | Levier | Gain estimé | Effort | Risque | Respecte les contraintes |
|---|---|---|---|---|---|
| L1 ✅ | **MJ : lire l'index** des collections indexées réservées au MJ en écriture (achievements, bestiary, story, collection) au lieu de la collection complète, hors pages d'édition | ≈ 240 lectures par séance MJ, quand le MJ n'ouvre pas ces pages ni n'y écrit | moyen | faible : bascule sur la collection complète (qui republie l'index) dès que le MJ écrit dedans ou ouvre la page qui l'édite ; `loadCollection` attend alors la réponse serveur. Restauration : index retiré puis republié | oui |
| L2 | **Boutique : sortir le stock** (`dispo`, écrit par les joueurs à l'achat) dans un document à part, pour que le MJ puisse lui aussi lire `shopIndex` | ≈ 490 lectures par chargement à froid MJ | élevé : touche la transaction d'achat, le Marché et l'export | moyen-élevé | oui, mais migration de données |
| L3 (écarté) | Règle MJ : 600 → 1 000 ms entre deux écritures | ≈ −40 % des écritures de règle MJ et de leur fan-out | trivial | UX : la règle paraît un peu plus saccadée chez les joueurs | oui |
| L4 ✅ | Pause des flux après 60 s d'onglet masqué au lieu de 120 s | faible, dépend du nombre d'onglets laissés en fond | trivial | faible | oui |
| L6 ✅ | **Discussions des hauts-faits** : réactions + commentaires écoutés seulement après 700 ms sur un haut-fait de la visionneuse | ≈ 6 lectures par haut-fait passé aux flèches/miniatures (2 requêtes, ≥ 1 lecture même vides, + lectures des règles) | trivial | faible : « Chargement… » 0,7 s de plus | oui |
| L7 ✅ | **Export de campagne** : discussions des hauts-faits exportées seulement si la case « Inclure les réactions et commentaires » est cochée | ≈ 3 lectures par haut-fait et par export (1 requête par haut-fait, ≥ 1 lecture même vide, + règles) | trivial | faible : un backup sans la case ne contient pas les discussions (signalé dans le toast) | oui |
| L8 ✅ | **Bastion, « Déposer » de Ma besace** : clics rapprochés (600 ms) sur une même ligne regroupés en une transaction ×N (depuis remplacé par une modale de confirmation avec quantité : toujours une transaction ×N) | ≈ 2 lectures + 2 écritures (et leur fan-out sur `bastion/main` et `characters`) par unité au-delà de la première | faible | faible : le dépôt part 0,6 s après le dernier clic (immédiat quand la ligne ou la place est épuisée), vers le Bastion et le personnage d'origine même si l'on change entre-temps ; quantité ramenée dans la transaction à ce qui tient encore ; « transfert en cours » signalé | oui |
| L9 ✅ | **« Lire » un document d'objet** (fiche Inventaire, coffre du Bastion) : `shopContent/{itemId}` lu seulement si l'article (ou, hors catalogue, l'objet) porte `hasReadableContent` | 1 lecture par ouverture d'un texte déjà présent dans l'objet ou le catalogue (et un document absent, jamais mis en cache, relu à chaque fois) | trivial | faible : repli si l'objet annonce un texte que le catalogue ne fournit pas (article retiré, écriture boutique en deux temps) | oui |
| L10 ✅ | **Activité des joueurs** (`activity/{uid}`) : jours de plus de 120 j supprimés (`deleteField`) dans l'envoi suivant, sans lecture ; date prise dans l'en-tête HTTP `Date` du site (jamais l'horloge locale seule) ; curseur en localStorage, ≤ 31 jours par envoi | taille du doc bornée (sinon ≈ 1 Ko par jour actif, sans fin) : bande passante de la lecture MJ, plafond de 1 Mio | faible | faible : l'onglet Activité va jusqu'à 90 j ; un tampon local plus vieux que 120 j n'est pas renvoyé | oui |
| L11 ✅ | **Cache après écriture à sentinelles** (`increment`, `serverTimestamp`, `deleteField`) : le doc et la liste en cache sont oubliés au lieu d'être patchés avec des sentinelles ; une lecture partie avant une écriture ne remplit plus le cache à son retour (génération par chemin) | correction (données fausses servies jusqu'à expiration du TTL) ; coût : 1 relecture au prochain chargement de la liste, en pratique `activity` à la demande du MJ | faible | faible : les collections session-live ne passent pas par ce cache | oui |
| L12 ✅ | **VTT : rouvrir la scène déjà écoutée** (re-clic, pellicule d'une scène, scène créée puis ouverte) ne relance plus les requêtes tokens + dessins de la scène | ~10 à 25 lectures par réouverture, selon le contenu de la scène et le jeton de reprise | faible : garde levée si un flux est en erreur, en pause ou arrêté ; la sélection de dessin reste remise à zéro | oui |
| L13 (écarté) | Court repos : ne pas réécrire une fiche déjà au plein | 1 écriture + ~7 relectures par fiche au plein | trivial | **revue Codex** : chez le MJ, la fiche peut paraître au plein alors qu'une blessure toute fraîche n'est pas encore arrivée → repos consommé sans soin | oui |
| L14 (écarté) | Lire un doc depuis la liste complète en cache TTL (ex. `story_histories` chargé par la carte) | 1 lecture par mission ouverte dans le TTL | trivial | **revue Codex** : l'éditeur de mission peut ouvrir une version périmée (modifiée dans un autre onglet) puis la réécrire en changeant de mission | oui |
| L15 (écarté) | Statistiques : `settings/mvpOverrides` et `statsHidden` en cache 5 min | 2 lectures par retour sur la page | trivial | **revue Codex** : `statsHidden` est réécrit en entier depuis la copie locale → un 2ᵉ onglet MJ annule un masquage ; un joueur verrait un ancien MVP | oui |
| L16 ✅ | **Carte MJ : index des mentions @lieu** (`story_meta/placeMentions`, `shared/place-mentions.js`) au lieu de relire tous les `story_histories` à chaque chargement hors TTL | 1 lecture au lieu d'une par mission (30 à 80) par chargement de la carte | moyen | moyen : l'éditeur écrit l'entrée de la mission **dans le même commit** que l'historique, à la 1re sauvegarde de chaque session d'édition puis quand les mentions changent (un onglet resté sur une ancienne version recale l'index) ; index absent ou partiel → relecture complète puis republication ; retiré, avec le cache des historiques, à la restauration. Reste : un autre onglet MJ voit un changement de mentions en ≤ 5 min (TTL `story_meta`) ; un client resté sur l'ancien JS (≤ 10 min après déploiement) n'écrit pas l'index | oui |
| L17 ✅ | **Éditeur de mission** : changer de mission ou quitter sans rien modifier n'écrit plus `story_histories` | 1 écriture par changement de mission sans modification | trivial | faible : référence = HTML resérialisé par l'éditeur ; sauvegardes en file (une annulation faite pendant une écriture lente est renvoyée) ; rien n'est sauvegardé pendant « Chargement… » | oui |
| L18 ✅ | **Cache après `saveDoc`** : fusion profonde des maps imbriquées, comme `setDoc(merge)` (avant : `{ missions: { a } }` effaçait les autres clés de `missions` dans la copie en cache) | correction | trivial | faible : tableaux, maps vides et objets non ordinaires remplacés, comme côté serveur | oui |
| L19 ✅ | **VTT, rupture de concentration** : buffs en sursis et conditions rompues de la cible en 1 écriture au lieu de 2 | 1 écriture + ~7 relectures par rupture mixte | trivial | faible : la cascade des effets liés part après l'écriture, comme avant | oui |
| L20 ✅ | **Messagerie, « Messages plus anciens » par curseur** (`features/chat/chat-thread.js`) : la tête (40 derniers) reste écoutée, chaque clic ajoute une page écoutée depuis un curseur au lieu de relancer la requête avec une limite plus grande | 1er clic 80 → 41 lectures, 2e 120 → 41, etc. (≈ 40 à 120 par fil exploré) | moyen | faible : pages réactives (éditions, réactions, suppressions), ordre Firestore conservé ; si de nouveaux messages font glisser la tête au-delà de la 1re page, le fil revient à une fenêtre bornée couvrant l'affiché (relue une fois, comme l'ancien « charger plus ») ; curseur local non confirmé → page différée ; page refusée → réessayable | oui |
| L21 ✅ | **Messagerie, dernier fil privé gardé 30 s** après l'avoir quitté (aller-retour vers l'Aventure, tiroir refermé puis rouvert) | jusqu'à 40 lectures + la lecture de règle (`chatConvos`) par retour ; avec la persistance IndexedDB et le jeton de reprise, souvent bien moins : **à mesurer** | trivial | faible : un seul fil gardé, tête seule (l'historique chargé repart à 40) ; jamais un fil en erreur ; fermé au changement d'aventure ou de compte, s'il disparaît de mes conversations, ou sur erreur d'accès | oui |
| L22 ✅ | **VTT, index des sons** (`vtt/soundsIndex`) : en ligne, un index absent ou incomplet livré par le cache IndexedDB attend la réponse du serveur avant de basculer sur `vttSons` complet (`includeMetadataChanges`, comme `collection-index.js`) | 0 à ≈ 640 lectures par entrée au VTT quand l'index existe côté serveur mais pas (ou ancien) dans le cache local ; évite aussi la republication de l'index qui s'ensuivait côté MJ | trivial | faible : index exploitable du cache affiché tout de suite ; hors ligne, sur erreur ou sans réponse du serveur en 8 s, repli sur la collection comme avant ; le MJ republie l'index même si `vttSons` en cache est déjà à jour (confirmation serveur écoutée). Reste (antérieur) : après un repli, un index redevenu valide n'est repris qu'à la session suivante ; à froid sans réponse serveur, le panneau attend `vttSons`/`vttPlaylists` comme avant | oui |
| L23 ✅ | **Messagerie, accusés de lecture en route** : un accusé déjà envoyé (pas encore confirmé) qui couvre le dernier message n'est pas renvoyé (tiroir refermé puis rouvert sur réseau lent) | ≈ 1 écriture + lecture de règle par doublon (≈ 6 par séance) | trivial | faible : un message plus récent garde son envoi ; si l'envoi en route échoue alors qu'une demande a été écartée, une relance unique part ; remis à zéro avec la génération du chat | oui |
| L24 ✅ | **Messagerie, réparation des profils** (super-admin) : un profil déjà en cours de lecture ou un compte supprimé n'est plus relu à chaque rendu de la fiche des membres | ≤ 6 lectures + 2 écritures par ouverture concurrente ; 1 lecture par rendu et par compte supprimé | trivial | faible : garde par génération du chat, aventure et uid, levée en fin de traitement (même en erreur) ; une réponse arrivée après un changement d'aventure ou de compte est ignorée. Reste (antérieur) : une publication des profils refusée n'est pas retentée avant le rechargement | oui |
| L25 ✅ | **Messagerie, image + message en un lot** (`sendChatImageMessage` dans `data/chat-repo.js`) : l'image et son message sont créés dans le même `writeBatch` | 1 lecture de règle par image du canal Aventure, 2 par image privée (aventure + conversation lues une fois pour les deux créations) ; plus d'image orpheline (1 écriture et 1 suppression éventuelle) si le message est refusé | faible | faible : écritures inchangées (2 par image) ; l'aperçu de la conversation reste envoyé à part, au mieux (dans le lot, son échec bloquerait l'envoi) | oui |
| L26 ✅ | **Messagerie, cible figée à l'envoi** (défaut) : l'aperçu `chatConvos` relisait le fil ouvert après l'`await` (texte, jet, image) ; l'image relisait le fil entre le blob et le message | correction : un aperçu dans le mauvais fil coûtait 1 écriture + 1 lecture par membre qui suit ce fil, et un badge faux | trivial | faible : fil, aventure, auteur et citation capturés avant l'envoi ; l'aperçu suit le message dans son aventure (le destinataire garde son badge), abandonné seulement si le compte a changé ; une image refusée quitte le cache mémoire | oui |
| L27 ✅ | **Présence, aventure figée** (défaut) : `saveDoc`/`deleteFromCol` résolvaient l'aventure à l'exécution de la file ; un retrait ou une annonce en attente pouvait viser l'aventure suivante | correction : 1 suppression ou 1 écriture (+ fan-out) mal ciblée par bascule touchée | trivial | faible : retrait par `deleteFromAdventureCol(advId)` ; annonce en file ignorée si l'aventure a changé (la nouvelle présence est annoncée par son propre `startPresence`) | oui |
| L28 ✅ | **VTT, doublons de réserve** (défaut) : `_cleanupReserveDuplicates` (`auto_` d'abord) et `_syncAutoTokens` (1er rencontré), lancés dans le même callback, pouvaient garder chacun un survivant différent et supprimer les deux tokens | correction : 1 suppression indue (et 1 token de réserve perdu jusqu'au rechargement) par paire de doublons historiques ; 0 sur une table saine | trivial | faible : un seul choix du survivant (`_reserveDuplicateIds`) ; l'auto-sync ignore ces doublons (ni suppression ni correction d'owner, qui ferait échouer son lot sur un doc supprimé). Défaut antérieur corrigé au passage : le lot de l'auto-sync, calculé avant la vérification serveur, est abandonné si le MJ change d'aventure pendant l'attente (collection capturée, génération) | oui |
| L29 ✅ | **Pastille « Jouer » de la barre latérale** (`core/layout.js`) : elle écoute `vtt/status` (`live`, écrit par le MJ dans le **même lot** que `vtt/session` quand il déclare ou termine la séance) au lieu de `vtt/session`, réécrit à chaque tour de combat, minuteur, vote de repos et mesure de la règle du MJ (toutes les 600 ms) | 1 lecture par écriture de `vtt/session` et par client joueur **hors du VTT** (fiche ouverte en pleine séance, dashboard…) : ≈ 250 écritures de session par séance × part du temps passée hors table. Au VTT : +1 cible `status` (lue au démarrage et à chaque bascule, ≈ 2 par séance) | faible | faible : règle `vtt/{docId}` existante (lecture membres, écriture MJ), rien à publier. Joueur : repli sur `vtt/session` tant que le statut n'existe pas. MJ : écoute aussi `vtt/session` (cible déjà ouverte par son VTT) et **recale** le statut quand les deux divergent (statut absent, sauvegarde restaurée, bascule faite par un ancien client) : en ligne, deux réponses serveur, après 1,5 s, seulement si toujours divergents ; refus → recalage coupé pour l'aventure ; le délai n'est pas repoussé par le flux de la règle. Revue Codex : pas d'écriture d'amorçage sur simple absence (valeur périmée possible). Reste : tant que seul un client MJ sur l'ancien JS est connecté, la pastille des joueurs peut être fausse (jusqu'à son rechargement) ; un recalage croisé entre deux co-MJ peut coûter 1 écriture de plus | oui |
| L30 ✅ | **Page PNJ côté joueur** (`features/npcs.js` `_load`) : lieux (`places` + `map_lieux`, autocomplétion du champ Lieu) et boutique (équipement, arme) lus seulement pour le MJ, Aperçu joueur compris | par visite d'un joueur hors TTL (5 min) : `max(1, lieux) + max(1, lieux legacy)` lectures + les lectures de règle (≈ 43 pour 40 lieux) ; l'index boutique n'est plus amorcé par cette page (reporté à la Boutique) | trivial | faible : le joueur n'affiche que `n.lieu` ; organisations toujours chargées (filtre, regroupement) | oui |
| L31 ✅ | **Recettes, file d'enregistrement** (défaut, `features/recipes.js` `_rcQueue`) : un 2ᵉ champ saisi ou un clic immédiat dans les 500 ms remplaçait le patch en attente (le 1er champ n'était jamais écrit) ; l'aventure était résolue à l'envoi | correction : champ perdu (puis ressaisi et réécrit), écriture dans l'autre aventure après bascule. Toujours 1 écriture par envoi | trivial | faible : file par `col/id`, champs cumulés, aventure figée et dans la clé de file (`updateInAdventureCol`), deux aventures au même id ne se mélangent pas | oui |
| L32 ✅ | **Musique, « Nettoyer les sons manquants »** (`vtt-music.js`) : une écriture par playlist touchée au lieu d'une par couple son–playlist | `K − P` écritures (+ fan-out) par nettoyage (ex. 5 sons dans 2 playlists : 10 → 2) | trivial | faible : `arrayRemove` des seuls sons morts (un ajout concurrent est conservé, revue Codex) ; échec d'une playlist signalé ; arrêt musique/ambiance et suppression des sons inchangés (succès partiel par son) | oui |
| L33 ✅ | **Reprise des écoutes** (défaut, `data/listen-retry.js`, PR #723) : le délai de reprise (2 s → 60 s) était remis à zéro par **tout** instantané, y compris celui du cache local livré à chaque réouverture avant la réponse du serveur | correction : une cible refusée par le serveur avec un code passager était relancée toutes les 2 s (≈ 1 800 essais/h par cible et par client, chacun une nouvelle requête, plus un re-rendu complet de la page) au lieu de 60/h | trivial | faible : remise à zéro sur une réponse du serveur (`!fromCache`) ou si l'écoute a tenu 60 s sans erreur (écoutes sans métadonnées, qui ne voient pas une confirmation sans changement) ; `resource-exhausted` reste à 60 s ; erreurs définitives toujours sans reprise. Reste (revue Codex) : après plusieurs erreurs, le retour peut attendre jusqu'à 60 s même si le réseau revient | oui |
| L34 ✅ | **Mur du Bastion, accusés de lecture** (`features/bastion.js` `_wallMarkSeen`, relevé par Codex) : `bastionWallReads/{uid}` part au **premier rendu de chaque visite** du Mur (page ouverte ou passage à l'onglet Mur), puis seulement quand le Mur affiche une activité nouvelle (publication, réponse, réaction, modification) ; plus depuis l'onglet Coffre | avant : 1 écriture (+ 1 lecture de règle, + 1 lecture par écoute de cet accusé chez le joueur) à chaque rendu du Mur espacé de 5 s (filtre, saisie, « plus de publications », minuteur resté armé), jusqu'à ≈ 12/min par client | trivial | faible : une visite marque toujours tout comme lu sur tous les appareils (compteur du dashboard, cloche) ; visite détectée au rendu de l'onglet (tous les chemins, « Voir l'annonce » du Marché compris), accusé différé annulé en quittant le Mur ; activité comparée par id et version des publications et réponses (une publication à l'horloge en retard compte) ; pastille et seuil locaux suivent chaque rendu ; refus du dernier envoi → garde relâchée, retenté au rendu suivant (comme L23). Revues Codex : un critère « activité déjà couverte par `lastActivityAt` » faisait diverger les non-lus entre appareils aux horloges décalées ; un minuteur survivant à la sortie consommait la visite suivante | oui |
| L35 ✅ | **Bestiaire, file d'édition** (défaut, `features/bestiary.js` `_bstQueueSave`, relevé par Codex) : le patch en attente (1,2 s) partait vers le bestiaire et l'aventure **affichés à l'envoi** | correction : changer de bestiaire ou d'aventure pendant l'attente écrivait la créature de même id ailleurs, ou l'écriture était refusée et l'édition perdue | trivial | faible : clé `aventure/collection/id`, champs cumulés, `updateInAdventureCol` ; patch optimiste rejoué au retour seulement si le même bestiaire est affiché ; le rendu en direct n'est suspendu que par une attente du bestiaire affiché (revue Codex : sinon le 1er instantané du bestiaire ouvert ensuite était ignoré). Reste (antérieur) : le tirage de butin et l'annulation d'une action groupée capturent leur cible plus tard | oui |
| L36 ✅ | **Carte, nettoyage d'un lieu legacy** (`map/data/places.repo.js` `savePlace`, relevé par Codex) : la suppression `map_lieux` vise l'aventure capturée avant l'écriture et n'est plus redemandée par chaque sauvegarde suivante du même objet (repositionnement) | 1 suppression facturée (même sur un document absent) par sauvegarde d'un lieu déjà migré ; 1 suppression mal ciblée par bascule pendant l'écriture | trivial | faible : `deleteFromAdventureCol(advId)` ; `_legacy` retiré de l'objet après un nettoyage réussi, gardé sur échec (retenté par la sauvegarde suivante de cet objet) | oui |
| L37 ✅ | **Coffre du Bastion, transfert rejoué** (défaut d'intégrité, relevé par Codex) : si la réponse d'un commit réussi se perd (`deadline-exceeded`, `unavailable`), le SDK rejoue la transaction sur les valeurs fraîches ; le plan retirait ou déposait une 2ᵉ fois (le MJ passe la branche admin des règles, sans la garde de marqueur) | 2 écritures (+ leur fan-out, ≈ 14 lectures) et un objet en double ou perdu par rejeu ; 0 en séance saine | trivial | faible : `bastionTransferApplied` (pur, testé) reconnaît l'id du transfert dans `lastItemDeposit`/`lastItemWithdraw` ou l'historique ; rejeu → aucune mutation, succès, inventaire, équipement et historique locaux repris de la lecture du rejeu, sans toucher une édition en cours des PV/PM (revues Codex : sinon « Ma besace » montrait l'objet déjà déposé). La preuve disparaît après 30 entrées d'historique une fois le marqueur remplacé (rejeu immédiat seul couvert) | oui |
| L5 ✅ | Messagerie : n'écouter que le document « en train d'écrire » de la conversation ouverte au lieu de toute `chatTyping` | faible (petite collection, écoutée seulement conversation ouverte) | faible | faible | oui |

L1, L4 à L12 et L16 à L37 sont appliqués (`_hasFieldSentinel` dans `data/firestore.js`, `activityPrunePlan` dans `shared/activity-log.js`, `loadItemDocument` dans `shared/item-document-reader.js`, `_bastionConfirmBagDeposit` dans `features/bastion.js`, `includeDiscussions` de `exportAdventure`, `SUBSCRIBE_DELAY_MS` dans `features/achievements-discussion.js`, `useFullCollection` dans `data/firestore.js`,
`VTT_HIDDEN_PAUSE_MS` dans `vtt.js`, `watchTyping(convoId)` dans `data/chat-repo.js`). L3 est écarté
(décision MJ : garder la règle fluide chez les joueurs), L13 à L15 aussi (risque de donnée périmée relevé par la revue Codex, pour un gain de quelques lectures). L2 ne vaut le coup
que si la boutique grossit encore.

## 3. Écartés (avec la raison)

- **Realtime Database pour l'éphémère** (pings, présence, règle) : ses règles
  ne vérifient pas l'appartenance à l'aventure. Refusé en écriture directe. Les
  pions utilisent un relais tenu par le MJ, protégé par une clé éphémère
  (`realtime-database.md`) ; le reste attend la mesure d'une vraie séance.
- **Dédupliquer les deux abonnements tokens** (scène `pageId==` + base MJ
  `type in [player,npc]` / joueur `ownerId==`) : types de tokens ouverts,
  anciens tokens sans `pageId`, compteurs « ailleurs » du tray qui en
  dépendent ; facturation du recouvrement incertaine. Risque de régression
  supérieur au gain.
- **Mettre en pause le journal VTT** (`vttLog`, limite 60 + 20 MJ) quand
  l'onglet est masqué : au retour, la ré-écoute refacture les entrées arrivées
  entre-temps (elles sont dans la fenêtre des 60), et **toute** la fenêtre si
  l'absence dépasse 30 min. Gain nul, voire négatif. Laissé tel quel.
- **PV des PJ locaux au token pendant le combat** : casse la synchro en direct
  de la fiche → change une règle métier.
- **Statistiques** (≈ 4-5 petits documents par visite, déjà en cache TTL) :
  négligeable.
- **Bestiaire du VTT en une requête `documentId() in`** au lieu d'un `getDoc`
  par fiche absente (audit Codex, 2e tour) : seules les lectures de règles
  baisseraient (≈ 48 par séance, si les tokens arrivent groupés) ; les fiches
  restent lues. Gain incertain pour un effort moyen.
- **Présence partagée chat ↔ VTT avec fermeture différée** : le SDK partage
  déjà la requête quand les deux écrans se recouvrent ; le gain (0 à ≈ 16
  lectures) dépend d'une reprise facturée qu'il faudrait d'abord mesurer.
- `npc_affinites`, `bastionAnnonces`, `availabilities` (TTL 5 min) : relus à
  chaque visite après expiration, mais petits et bornés ; à revoir seulement si
  une mesure les fait remonter.
- **Connexion : une requête `or()`** (UID + e-mail) au lieu de deux (audit
  Codex, 3e tour) : ≈ 7 lectures par séance, sur le chemin critique de la
  connexion ; une branche refusée par les règles (alias d'UID) ferait échouer
  toute la requête. Risque supérieur au gain.
- **Aperçu `chatConvos` dans le lot du message** : 1 lecture de règle par envoi
  privé, mais un aperçu refusé bloquerait l'envoi (aujourd'hui best-effort).
- **Base de caractéristique inchangée** (`inlineEditStat`) : le chemin
  reconstruit parfois une base absente ou incohérente et projette le build ;
  « inchangé » n'est pas un vrai no-op. 0 à quelques écritures par séance.
- **Tête du canal Aventure réduite tant que le tiroir est fermé** : l'ouverture
  relancerait une 2e requête de 40 messages ; gain nul ou négatif si les
  joueurs ouvrent le tiroir.
- **Borner `vttPages`, `chatConvos` ou le rattrapage `vttLog`** : listes
  complètes attendues, frontière inclusive des journaux ; un `limit` casserait
  ces garanties.
- **Suppressions en lots** : chaque document supprimé reste facturé ; les lots
  rendraient atomiques des suppressions qui acceptent aujourd'hui un succès
  partiel (dessins d'un joueur sans droits sur toute la sélection).
- **Purge d'un personnage en requêtes `or()`** (audit Codex, 4e tour) :
  10 requêtes filtrées → 4, ≈ 12 lectures par purge. Action rare, chemin
  destructif (plan de suppression atomique) et index à valider sur un projet
  isolé : risque supérieur au gain.
- **Dénormaliser les droits pour éviter des `get()` de règles** : décisions
  prises sur des droits ou soldes périmés. Refusé.
- **`canUseBastion` : MJ inscrit puis membre/annuaire avant `isAdmin()`**
  (audit Codex, 5e tour) : évite `users/{uid}` dans l'expression, mais
  l'`allow update` du Bastion évalue `isAdvAdmin()` en premier (qui le lit déjà
  pour un joueur) et l'ordre entre clauses `allow` distinctes n'est pas
  documenté. Gain limité aux `get`/écoutes (≈ 1 lecture de règle par joueur et
  par écoute) pour une republication manuelle des règles.
- **Mur du Bastion écouté toute la session** (5e tour) : paierait aussi chaque
  publication, réponse et réaction reçue hors du Bastion. Voir « À mesurer ».

## 4. À mesurer avant de faire (3e tour)

- **PNJ côté joueur au VTT** (Codex) : `_syncPlayerNpcWatch` ouvre un
  `subscribeDoc('npcs', id)` par PNJ visible, même quand le flux session-live
  `npcs` est déjà ouvert (page PNJ, Carte, Bastion, Ctrl+K). La facturation de
  deux cibles qui se recouvrent sur un même client n'est pas documentée. Gain
  plausible : quelques dizaines de lectures par séance. Mesurer d'abord
  (collection seule puis collection + doc, dans un projet isolé).
- **Ciblage multi-cibles** : `_mtBroadcast` réécrit `vttCasting/{uid}` à chaque
  cible ajoutée ou retirée, relu par les 6 autres clients. Regrouper les
  bascules sur ≈ 300 ms n'économise que si l'on clique vite. Compter d'abord,
  sur une séance, les publications qu'une telle fenêtre aurait absorbées.

- **`places` en session-live** (4e tour) : hors TTL (5 min), chaque visite de
  la Carte relit toute la collection. Le listener permanent ne gagne que si
  `lieux × relectures évitées` dépasse les lieux modifiés livrés entre deux
  visites ; poids réel des docs (`image` en `data:` ?) inconnu. Mesurer d'abord
  le nombre de visites hors TTL ; garder `map_lieux` en TTL (legacy, migré à la
  première sauvegarde).
- **PNJ VTT sur la collection `npcs` déjà écoutée** (4e tour, précise le point
  ci-dessus) : si on le fait, opt-in pour `_syncPlayerNpcWatch` seulement,
  jamais d'amorçage de `npcs` pour ce motif, collection complète non indexée du
  même chemin, notification par `docChanges()`, et ne jamais conclure à
  l'absence d'un PNJ depuis un cache incomplet ou le filet de 6 s.

- **Mur du Bastion rouvert à chaque visite** (5e tour) : 4 écoutes
  page-scoped (80 publications, 200 commentaires, legacy `main`, accusé) + le
  Marché (≤ 100 offres), jusqu'à ≈ 380 documents à froid. La doc Firebase ne
  garantit la reprise au différentiel que pour une écoute déconnectée ; après
  désabonnement explicite, le SDK peut réutiliser la cible persistée, sans
  garantie. Mesurer la taille réelle des fenêtres, les retours courts (< 30 s)
  et longs (> 30 min) dans un projet isolé. Si les retours courts dominent :
  garder la paire posts/commentaires 30 s après le départ (comme L21), sans
  rendu, accusé ni média hors page, fermée à expiration, erreur, bascule ou
  déconnexion.
- **Non-lus du dashboard avec un seuil provisoire** (Codex, 5e tour) : sur un
  navigateur neuf, la requête `ts > seenAt` part avec `seenAt = 0` avant la
  réponse de `bastionWallReads`, puis est rouverte avec le bon seuil : jusqu'à
  80 lectures par démarrage touché. Mesurer la fréquence et le délai du premier
  compteur juste si l'on attend l'accusé (avec filet hors ligne, comme L22).

## 5. Défaut hors quota

- **Suppression d'aventure incomplète** (`core/adventure.js`) : la liste des
  sous-collections omet notamment le chat et le VTT, et la racine est supprimée
  même si un lot échoue ; les sous-collections restent stockées. La corriger
  coûtera des lectures et une suppression par document restant : à traiter à
  part.

- **Courses préexistantes relevées par Codex (4e tour)** : une bascule
  d'aventure pendant la modale « Terminer la séance » ou pendant le nettoyage
  des sons peut viser la nouvelle aventure (refs résolues après l'attente).
  Capturer l'aventure avant la confirmation et la revérifier après.

- **Relevés par Codex (5e tour), hors quota** :
  - `_primeCol` (L1) : à la bascule index → collection complète, une réponse
    serveur sans changement (`docChanges()` vide) n'est pas rendue ; une entrée
    fantôme de l'index reste dans `entry.data` et `fullReady` se résout avec.
    Traiter le premier instantané fiable de la collection complète comme une
    nouvelle source.
  - `shared/bastion-signal.js` : annuaire, Bastion et cotisations ne sont
    fermés qu'au prochain `initBastionWallSignal`, après les chargements de la
    nouvelle aventure ; une mise à jour de l'ancien annuaire peut recalculer la
    portée avec les chemins de la nouvelle. À brancher sur le cycle de session.
  - `shared/local-cache-repair.js` : après 4 s d'attente, l'effacement
    d'IndexedDB part même si des écritures hors ligne restent en file (elles
    sont perdues) ; le bouton « Réparer » du toast saute la confirmation.

## 6. Vérifier après la prochaine séance

Relever `firebaseUsage().seance()` puis `firebaseUsage().printWrites()` côté
MJ et comparer aux chiffres du tableau ci-dessus : `presence`, `vttTokens`
(écritures) et `vttSons` doivent avoir baissé nettement ; `shop` et
`achievements` restent identiques (ponctuels, voir L1/L2).
