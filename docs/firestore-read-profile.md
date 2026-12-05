# Profil des lectures Firestore — où part le quota

But : comprendre et réduire les **lectures facturées**, sans passer au plan Blaze.
Contexte : une séance de 3 h / 3 joueurs est passée d'environ **25k à 45k lectures**
« depuis les refontes de pages ». Cet audit (statique) localise le vrai centre de coût.

## TL;DR
- L'architecture d'abonnement est **saine** : pas de fuite, pas de sur-abonnement.
  Les pages visitées souvent (Hauts-faits, Joueurs, PNJ, Bestiaire) sont **session-live**
  → revisite = **0 lecture**. Optimiser ces pages ne baissera quasiment rien.
- Le vrai coût en séance = **fan-out d'écriture en combat** : chaque changement d'un
  doc abonné coûte **1 lecture × chaque client connecté** (~4 : 3 joueurs + MJ).

## Ce qui est déjà bien fait (ne pas « réoptimiser »)
- **Session-live** (`data/firestore.js`) : `characters` (eager) + lazy `shop`,
  `shopCategories`, `quests`, `npcs`, `organizations`, `players`, `characterPages`,
  `worldPages`, `story`, `achievements`, `collection`, `bestiary`, `*_secret`
  + docs (`agenda_session/next`, `world/main`, `settings/dashboardSummary`…).
  Un `watchPageCollection`/`watchPageDoc` sur une de ces collections **ne crée aucun
  listener** et ne facture rien (il se branche sur le listener existant).
- `unwatchAll()` à chaque navigation → aucun listener page-scoped orphelin.
- `chat.js` : requêtes bornées (`limit`, `where convoId`/`members`), désabonnement à
  la fermeture, présence seulement panneau ouvert, garde `document.hidden`.
- `dashboard-summary-maintainer.js` : MJ-only, debounce 3 s, écrit uniquement si le
  résumé change (`sameSummary`), observe des collections déjà session-live.

## Le centre de coût : fan-out d'écriture temps réel
Chaque écriture d'un doc abonné est **répliquée en lecture à tous les clients abonnés**.
En combat, ~4 clients écoutent `characters` en permanence, donc par PJ :
- **PV** — `_setHp` → `updateDoc(characters,{hp})` (`features/vtt/vtt.js`, ~l.875) → ~4 lectures
- **Garde** — +1 par coup bloqué → `updateDoc(characters,{garde})` (~l.846) → ~4 lectures
- PV ennemis → doc token de scène → fan-out vers les abonnés de la scène.

Le chemin chaud est déjà minimal (1 écriture par tick ; la condition « Inconscient »
n'est écrite qu'au passage de seuil 0 PV, pas à chaque tick). Le coût est **structurel**,
proportionnel à (clients connectés × changements d'état de combat).

### Pourquoi ça a augmenté avec les refontes
Plus de surfaces reflètent les PV **en direct** (onglet Combat v16, mini-fiche VTT,
contrôles ressource dans le dock) + état plus granulaire (Garde à chaque blocage,
conditions auto) → plus de fan-out à durée/joueurs constants.

## Confirmer (mesure réelle, sans rien taper pendant la partie)
Chaque navigateur enregistre seul sa consommation par chargement de l'app
(`shared/firestore-metrics.js`, localStorage, 0 accès Firestore). Après la séance,
sur le PC du MJ, console :
```js
firebaseUsage.history()     // séances enregistrées (10 dernières)
firebaseUsage.history(-1)   // détail de la dernière, par collection
```
Colonnes : `initialReads` = remplissage à l'ouverture (entrée VTT, rechargement),
`liveReads` = deltas reçus en direct (fan-out). Pour un seul combat :
`firebaseUsage.reset()` au début, `firebaseUsage.print()` à la fin.
Prédiction : `characters` (+ tokens de scène) **dominent** en `liveReads`, pas les
collections de pages. Si autre chose domine → c'est un vrai bug à traquer, pas le fan-out.

## Leviers de réduction (par risque croissant — décision MJ requise)
| Levier | Gain | Risque |
|---|---|---|
| Coalescer la Garde (flush fin de tour) | faible | change *quand* le +1 se persiste ; perte possible si onglet fermé |
| Debounce écritures PV/Garde | faible | blocages/dégâts déjà discrets → coalesce rarement |
| **PV des PJ token-local en combat, resync fin de combat** | **fort** | casse la synchro PV bidirectionnelle temps réel (fiche ⇄ token) |

Le seul levier à fort gain (#3) change la synchro live ; à ne faire que **confirmation
par `firebaseUsage.history()` à l'appui**, et en réversible.

## Piste secondaire : collections non session-live relues à chaque visite
Ces collections sont abonnées par des pages mais **absentes** du set session-live, donc
**relues à chaque visite** de la page pendant la séance :
- `npc_affinites` (page PNJ) · `bastionAnnonces` + `bastionWallComments` (Bastion/Marché)
  · `availabilities` (Agenda).

Les promouvoir dans `_LAZY_SESSION_COLLECTIONS` rendrait la **revisite gratuite**, MAIS
installe un listener permanent (= lectures delta à chaque écriture de la collection
pendant la séance). Gain net **seulement si** la page est revisitée souvent ET la
collection peu mouvementée — même arbitrage que `presence` (volontairement laissé
page-scoped). À trancher **avec `firebaseUsage.history()`** : si l'une de ces collections ressort
grosse en revisite, l'ajouter ; sinon laisser tel quel. Ne pas éditer le set à l'aveugle.
