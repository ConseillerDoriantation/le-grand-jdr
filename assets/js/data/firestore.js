// ══════════════════════════════════════════════
// FIRESTORE — Couche d'accès aux données
//
// Trois niveaux de cache (du plus prioritaire au moins) :
//   1. Live session — seuls les personnages, nécessaires dans presque toute
//      l'app et dans le VTT, sont amorcés à l'entrée d'aventure.
//      Les autres collections/docs partagés restent session-live mais démarrent
//      au 1er accès (page, palette, abonnement). Coût ensuite : uniquement les
//      deltas réels (latency-compensation auto sur nos propres writes).
//   2. Cache TTL en mémoire — pour les collections page-scoped (bestiary,
//      npc_affinites, etc.). Évite de re-fetch entre nav.
//   3. Cache IndexedDB de Firestore (config/firebase.js) — servi à
//      getDocs/onSnapshot quand on n'a rien en mémoire.
//
// Dédoublonnage des requêtes "en vol" : deux loadCollection simultanés sur
// la même collection partagent la même Promise → 1 seul fetch.
// ══════════════════════════════════════════════

import {
  auth,
  db,
  doc,
  setDoc,
  getDoc,
  collection,
  getDocs,
  getDocsFromServer,
  addDoc,
  updateDoc,
  deleteDoc,
  arrayUnion,
  arrayRemove,
  query,
  where,
  orderBy,
  limit,
  writeBatch,
  runTransaction,
  deleteField,
  Timestamp,
  serverTimestamp,
  increment,
  FieldValue,
} from '../config/firebase.js';
import { achievementDiscussionCollection, isAchievementDiscussionCollection } from '../shared/achievement-discussion.js';
import { planQuestCharacterCleanup } from '../shared/character-removal.js';
import { STATE } from '../core/state.js';
import { characterHistoryPatch, tracksCharacterChange } from '../shared/character-history.js';
import { showNotif as notify } from '../shared/notifications.js';
import { randomId } from '../shared/ids.js';
import { jsonClone } from '../shared/clone.js';
import { subscribeCollectionIndex, scheduleCollectionIndexPublish, forgetCollectionIndexPublish } from './collection-index.js';
import { listenWithRetry } from './listen-retry.js';
import { releaseTableCatalogs } from './table-catalog-streams.js';
import { PRESENCE_TTL_MS } from '../shared/presence-ttl.js';

// Collections lues par les joueurs via un index groupé (collection-index.js) :
// 1 + quelques docs au lieu d'1 lecture par document. Toutes ne sont écrites que
// par le MJ (sauf le stock de la boutique) ; la règle de lecture de l'index doit
// être celle de la collection (docs/firestore-rules.md).
const _INDEXED_COLLECTIONS = {
  shop: 'shopIndex',
  achievements: 'achievementsIndex',
  bestiary: 'bestiaryIndex',
  story: 'storyIndex',
  collection: 'collectionIndex',
};
const _indexPathOf = (col, path) => (
  _INDEXED_COLLECTIONS[col] && path.startsWith('adventures/')
    ? `${path.slice(0, -col.length)}${_INDEXED_COLLECTIONS[col]}` : null
);
// Le MJ lit lui aussi l'index de ces collections (écrites par le MJ seulement) :
// dashboard, VTT, Ctrl+K, statistiques… n'ont besoin que de la liste. Il repasse
// sur la collection complète, qui republie l'index, dès qu'il écrit dedans ou
// ouvre la page qui l'édite (useFullCollection) : un formulaire ne part jamais
// d'un index qui serait en retard. La boutique en est exclue (stock écrit par
// les joueurs : le MJ doit voir la collection pour republier l'index).
const _ADMIN_INDEX_READS = new Set(['achievements', 'bestiary', 'story', 'collection']);
const _fullCollectionWanted = new Set(); // chemins que le MJ doit lire en entier

// ── Scope aventure ─────────────────────────────
let _adventureId = null;

// Collections globales — non scopées à une aventure.
// `app_config` : réglages app-wide (ex. catalogue d'avatars) — partagés par
// toutes les aventures, lecture tout membre connecté, écriture admin.
const _GLOBAL_COLS = new Set(['users', 'adventures', 'app_config']);

export function setCurrentAdventure(id) {
  if (id === _adventureId) return;
  // Tear down listeners de l'aventure précédente avant de changer de scope.
  releaseSessionData();
  _cache.clear();
  _adventureId = id;
}

export function getCurrentAdventureId() { return _adventureId; }

// Résout le chemin d'une collection : 'characters' → 'adventures/xxx/characters'
function _colPath(col) {
  if (_adventureId && !_GLOBAL_COLS.has(col)) {
    return `adventures/${_adventureId}/${col}`;
  }
  return col;
}

// ── Cache TTL legacy (pour collections NON session-live) ──────────
// Sert principalement aux pages dont la collection n'a pas été promue
// "session-live" (ex: bestiary, npc_affinites, recipes…).
const _CACHE_TTL = {
  // Contenu actif — peut changer en cours de session
  bestiary:           5 * 60_000,
  bestiary_meta:      5 * 60_000,
  npc_affinites:      5 * 60_000,
  story_meta:         5 * 60_000,  // liste des actes, change si admin crée un acte
  bestiary_tracker:   5 * 60_000,  // suivi joueur live pendant VTT
  map_lieux:          5 * 60_000,  // legacy, conserve TTL court
  places:             5 * 60_000,
  // Contenu stable — rarement modifié en session
  recipes:            30 * 60_000,
  recettes:           30 * 60_000,
  tutorial:           30 * 60_000,
  story_histories:    30 * 60_000,
  place_types:        30 * 60_000,
  organizations:      30 * 60_000,
  players:            30 * 60_000,
  collectionSettings: 30 * 60_000,
  achievements_meta:  30 * 60_000,
  vttLog:             30 * 60_000,  // historique complet chargé en arrière-plan pour les moyennes
  availabilities:      5 * 60_000,  // centre de séance du dashboard
  bastionAnnonces:     5 * 60_000,  // mur du dashboard (requête récente bornée)
  // Aventures — TTL moyen (structure change rarement en session)
  adventures:         60_000,
};

const _DOC_CACHE_TTL = {
  // Dépôts successifs de la même créature / équipement vu depuis le VTT :
  // réutiliser brièvement les documents demandés à l’unité. L'abonnement
  // de la Boutique reste prioritaire et les mutations locales corrigent le cache.
  shop:             { '*':45_000 },
  shopCategories:   { '*':45_000 },
  bestiary: {
    // Chargé au détail dans le VTT joueur : éviter de relire tout le bestiaire.
    '*':               5 * 60_000,
  },
  bestiary_meta: {
    list:              5 * 60_000,
  },
  story_meta: {
    actes:             5 * 60_000,
  },
  story_histories: {
    '*':              30 * 60_000,
  },
  shopContent: {
    '*':              30 * 60_000,
  },
  recettes: {
    main:             30 * 60_000,
  },
  world: {
    // Config de règles — modifiée par l'admin hors session, caches module-level internes
    weapon_formats:  30 * 60_000,
    damage_types:    30 * 60_000,
    spell_matrices:  30 * 60_000,
    rarities:        30 * 60_000,
    conditions:      30 * 60_000,
    dice_skills:     30 * 60_000,  // aussi couvert en lazy session-doc
    vtt_emotes:      30 * 60_000,  // repli de migration global uniquement
    upgrade_settings:30 * 60_000,
    character_rules: 30 * 60_000,
    equipment_slots:  30 * 60_000,
    spell_system:     30 * 60_000,
    combat_styles:   30 * 60_000,
    map:             30 * 60_000,  // config image/fond, ne change pas pendant le jeu
    // map_fog court : l'admin peut révéler des zones pendant une session
    map_fog:          5 * 60_000,
  },
};

const _cache = new Map(); // key → { data, ts }

function _cacheTtlForKey(key) {
  const path = key.split(':')[0];
  const colName = path.split('/').pop();
  const colTtl = _CACHE_TTL[colName];
  if (colTtl) return colTtl;

  const suffix = key.slice(path.length + 1);
  if (!suffix || suffix.includes(':')) return null;
  const docTtls = _DOC_CACHE_TTL[colName];
  return docTtls?.[suffix] || docTtls?.['*'] || null;
}

function _cacheGet(key, miss = null) {
  const entry = _cache.get(key);
  if (!entry) return miss;
  const ttl = entry.data === null ? 60_000 : _cacheTtlForKey(key);
  if (!ttl) return miss;
  if (Date.now() - entry.ts > ttl) { _cache.delete(key); return miss; }
  return entry.data;
}

function _cacheSet(key, data) {
  const ttl = _cacheTtlForKey(key);
  if (!ttl) return;
  _cache.set(key, { data, ts: Date.now() });
}

// Patch chirurgical du cache TTL après une écriture — évite l'invalidation
// totale (qui force un re-fetch complet de la collection).
function _cacheInvalidateWhere(path) {
  const prefix = `${path}:where:`;
  for (const key of _cache.keys()) {
    if (key.startsWith(prefix)) _cache.delete(key);
  }
}

// Toute écriture réussie de cette couche passe par un _cachePatch* : on y
// invalide les requêtes `where` et on signale la collection modifiée (le
// résumé du dashboard tenu par le MJ s'y accroche).
// Génération par chemin : une écriture la fait avancer, et une lecture partie
// AVANT ne remplit plus le cache à son retour (elle y remettrait l'état
// d'avant l'écriture pour tout le TTL). Le résultat est quand même renvoyé.
const _pathGen = new Map();
const _genOf = path => _pathGen.get(path) || 0;

function _afterWrite(path) {
  _pathGen.set(path, _genOf(path) + 1);
  _cacheInvalidateWhere(path);
  const col = String(path).split('/').pop();
  // MJ : une écriture sur une collection indexée (VTT, palette…) doit atteindre
  // l'index même si sa page n'a jamais été ouverte → on démarre l'abonnement
  // session-live, qui republie l'index (1 lecture de la collection par session).
  if (STATE.isAdmin && _indexPathOf(col, path) && path === _colPath(col)) {
    useFullCollection(col);
    if (!_liveCollections.has(path)) void _primeCol(col);
  }
  if (typeof document === 'undefined') return;
  document.dispatchEvent(new CustomEvent('app:data-written', {
    detail: { path, col },
  }));
}

// Écriture à sentinelles (incrément, horodatage serveur, suppression de champ) :
// leur valeur réelle n'est connue que du serveur, et `{ ...doc, ...partial }`
// remplacerait aussi des maps entières (ex. `days` d'activity/{uid}) par des
// sentinelles. On oublie alors le doc et la liste en cache : la prochaine
// lecture repart du serveur au lieu de servir un doc faux.
function _hasFieldSentinel(value) {
  if (value instanceof FieldValue) return true;
  if (Array.isArray(value)) return value.some(_hasFieldSentinel);
  return !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
    && Object.values(value).some(_hasFieldSentinel);
}
function _cacheForgetDoc(path, id) {
  _afterWrite(path);
  _cache.delete(`${path}:all`);
  _cache.delete(`${path}:${id}`);
  // Une lecture en vol date d'avant l'écriture : ne plus la partager.
  for (const key of [..._inflight.keys()]) if (key.startsWith(`${path}:`)) _inflight.delete(key);
}

function _cachePatchAdd(path, docData) {
  if (_hasFieldSentinel(docData)) { _cacheForgetDoc(path, docData.id); return; }
  _afterWrite(path);
  const allKey = `${path}:all`;
  const all = _cache.get(allKey);
  if (all) {
    // Dédupe : si un onSnapshot actif a déjà inséré le doc via
    // latency-compensation (le snapshot fire avant la résolution de addDoc),
    // on remplace plutôt que d'append — sinon on duplique l'entrée.
    const exists = all.data.some(d => d.id === docData.id);
    const data = exists
      ? all.data.map(d => d.id === docData.id ? docData : d)
      : [...all.data, docData];
    _cache.set(allKey, { data, ts: all.ts });
  }
  _cache.set(`${path}:${docData.id}`, { data: docData, ts: Date.now() });
}

function _cachePatchUpdate(path, id, partial) {
  if (_hasFieldSentinel(partial)) { _cacheForgetDoc(path, id); return; }
  _afterWrite(path);
  const allKey = `${path}:all`;
  const all = _cache.get(allKey);
  if (all) {
    const newData = all.data.map(d => d.id === id ? { ...d, ...partial } : d);
    _cache.set(allKey, { data: newData, ts: all.ts });
  }
  const single = _cache.get(`${path}:${id}`);
  if (single) {
    _cache.set(`${path}:${id}`, { data: { ...single.data, ...partial }, ts: single.ts });
  }
}

// setDoc(merge: true) fusionne les maps imbriquées champ par champ (les
// tableaux et autres valeurs sont remplacés) : le cache doit faire de même,
// sinon `{ missions: { a } }` y effacerait les autres clés de `missions`.
const _isPlainObject = v => v !== null && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
function _mergeDeep(base, partial) {
  const out = { ...base };
  for (const [key, value] of Object.entries(partial)) {
    // Map vide : Firestore la pose telle quelle (remplacement), pas de fusion.
    const merge = _isPlainObject(value) && Object.keys(value).length && _isPlainObject(base?.[key]);
    out[key] = merge ? _mergeDeep(base[key], value) : value;
  }
  return out;
}

function _cachePatchSave(path, id, partial) {
  if (_hasFieldSentinel(partial)) { _cacheForgetDoc(path, id); return; }
  _afterWrite(path);
  const allKey = `${path}:all`;
  const all = _cache.get(allKey);
  if (all) {
    const found = all.data.some(d => d.id === id);
    const data = found
      ? all.data.map(d => d.id === id ? _mergeDeep(d, partial) : d)
      : [...all.data, { id, ...partial }];
    _cache.set(allKey, { data, ts: all.ts });
  }
  const singleKey = `${path}:${id}`;
  const single = _cache.get(singleKey);
  const data = _mergeDeep(single?.data || {}, partial);
  if (single) _cache.set(singleKey, { data, ts: single.ts });
  else _cacheSet(singleKey, data);
}

function _cachePatchReplace(path, id, data) {
  if (_hasFieldSentinel(data)) { _cacheForgetDoc(path, id); return; }
  _afterWrite(path);
  const allKey = `${path}:all`;
  const all = _cache.get(allKey);
  const docData = { id, ...data };
  if (all) {
    const found = all.data.some(d => d.id === id);
    const next = found
      ? all.data.map(d => d.id === id ? docData : d)
      : [...all.data, docData];
    _cache.set(allKey, { data: next, ts: all.ts });
  }
  const singleKey = `${path}:${id}`;
  const single = _cache.get(singleKey);
  if (single) _cache.set(singleKey, { data, ts: single.ts });
  else _cacheSet(singleKey, data);
}

function _cachePatchDelete(path, id) {
  _afterWrite(path);
  const allKey = `${path}:all`;
  const all = _cache.get(allKey);
  if (all) _cache.set(allKey, { data: all.data.filter(d => d.id !== id), ts: all.ts });
  _cache.delete(`${path}:${id}`);
}


// ── Cache LIVE session ─────────────────────────
// Un onSnapshot par collection ou doc, vivant toute la session de l'aventure.
// Toutes les pages consomment ces listeners — plus jamais de re-fetch sur nav.
const _liveCollections = new Map(); // path → entry
const _liveDocs        = new Map(); // `${path}:${id}` → entry
//
// entry = {
//   data:           T[],          // données les plus récentes
//   observers:      Set<{cb}>,    // callbacks à notifier sur update
//   firstReceived:  boolean,      // true dès le 1er snapshot reçu
//   unsub:          () => void,
//   ready:          Promise<T[]>, // résolue au 1er snapshot
// }

// Filet ANTI-BLOCAGE des écoutes session : sans réponse fiable dans ce délai,
// `ready` se résout avec ce qu'on a. En ligne, la confirmation serveur arrive
// toujours (includeMetadataChanges) : ce délai ne sert qu'à une connexion très
// lente ou bloquée. 6 s rendaient vide une grosse collection après un vidage
// du cache (tout revient du serveur) ; les pages lues une fois restaient vides.
const _LIVE_READY_TIMEOUT_MS = 20000;
const _OFFLINE_READY_TIMEOUT_MS = 3000;
const _liveReadyTimeout = () => (navigator.onLine ? _LIVE_READY_TIMEOUT_MS : _OFFLINE_READY_TIMEOUT_MS);

// Le tableau MJ, le résumé des joueurs et la cloche ont besoin des groupes
// en cours, pas des années de quêtes archivées. Flux partagé jusqu'à ce
// que la Trame demande la collection complète : elle prend alors le relais.
let _activeQuests = null;
function _stopActiveQuests() {
  _activeQuests?.stop?.();
  _activeQuests?.legacyStops?.forEach(stop => stop());
  _activeQuests = null;
}

function _publishActiveQuests(feed, rows, confirmed) {
  if (feed !== _activeQuests) return;
  if (confirmed && feed.rows) {
    // Une sortie du filtre peut être une réussite, un échec ou une suppression.
    // Ne pas servir une ancienne version en cache au contrôle de la cloche.
    const active = new Set(rows.map(q => q.id));
    for (const q of feed.rows) if (!active.has(q.id)) _cache.delete(feed.path + ':' + q.id);
  }
  feed.rows = rows;
  feed.confirmed = confirmed;
  for (const callback of feed.subs) {
    try { callback(rows, confirmed); }
    catch (error) { console.error('[firestore] groupes en cours', error); }
  }
}

// Les vieux groupes sans statut n'entrent pas dans un filtre d'égalité.
// Si le dernier résumé du MJ en référençait, vérifier uniquement ces ids.
async function _receiveActiveQuests(feed, rows, confirmed) {
  feed.current = rows;
  if (!STATE.isAdmin || !confirmed) return _publishActiveQuests(feed, rows, confirmed);
  const publish = () => {
    if (feed !== _activeQuests || feed.full || feed.checking) return;
    const ids = new Set(feed.current.map(q => q.id));
    const extra = [...feed.legacy.values()].filter(q => !ids.has(q.id));
    _publishActiveQuests(feed, [...feed.current, ...extra], true);
  };
  if (feed.legacy) return publish();
  feed.checking = true;
  feed.legacy = new Map();
  feed.legacyStops = [];
  const summary = await getDocDataSilent('settings', 'dashboardSummary');
  if (feed !== _activeQuests || feed.full) return;
  const ids = new Set(feed.current.map(q => q.id));
  const missing = new Set((Array.isArray(summary?.groups) ? summary.groups : [])
    .map(g => g?.id).filter(id => id && !ids.has(id)));
  feed.checking = missing.size > 0;
  if (!feed.checking) return publish();
  for (const id of [...missing]) {
    const stop = subscribeDoc('quests', id, data => {
      missing.delete(id);
      feed.checking = missing.size > 0;
      if (data && !data.statut) feed.legacy.set(id, data);
      else {
        feed.legacy.delete(id);
        stop();
      }
      publish();
    }, { silent: true, serverConfirmed: true });
    feed.legacyStops.push(stop);
  }
}

function _useFullQuests(path, data) {
  const feed = _activeQuests;
  if (!feed || feed.path !== path) return;
  feed.stop?.();
  feed.stop = null;
  feed.legacyStops?.splice(0).forEach(stop => stop());
  feed.full = true;
  _publishActiveQuests(feed, data.filter(q => (q.statut || 'active') === 'active'), true);
}

export function subscribeActiveQuests(callback) {
  if (!_adventureId) return () => {};
  const path = _colPath('quests');
  if (!_activeQuests) {
    const feed = _activeQuests = { path, subs: new Set(), rows: null };
    const all = _liveCollections.get(path);
    if (all?.confirmed) _useFullQuests(path, all.data);
    else feed.stop = listenWithRetry(
      query(collection(db, path), where('statut', '==', 'active')),
      { includeMetadataChanges: true },
      snap => {
        if (feed.full || _activeQuests !== feed) return;
        const confirmed = !snap.metadata.fromCache && !snap.metadata.hasPendingWrites;
        if (!confirmed && (feed.confirmed || navigator.onLine)) return;
        _receiveActiveQuests(feed, snap.docs.map(d => ({ id: d.id, ...d.data() })), confirmed)
          .catch(error => console.warn('[firestore] groupes en cours', error));
      },
      (error, { retrying }) => {
        if (!retrying) _handleFirestoreError(error, 'groupes en cours');
      },
      { label: 'groupes en cours' },
    );
  }
  const feed = _activeQuests;
  feed.subs.add(callback);
  if (feed.rows) queueMicrotask(() => {
    if (feed === _activeQuests && feed.subs.has(callback)) callback(feed.rows, feed.confirmed);
  });
  return () => {
    feed.subs.delete(callback);
    if (feed === _activeQuests && !feed.subs.size) _stopActiveQuests();
  };
}

function _primeCol(col) {
  const path = _colPath(col);
  const existing = _liveCollections.get(path);
  if (existing) return existing.ready;

  const entry = {
    data: [],
    observers: new Set(),
    firstReceived: false,
    failed: false,
    unsub: null,
    ready: null,
  };
  _liveCollections.set(path, entry);

  entry.ready = new Promise(resolve => {
    let resolved = false;
    const _resolveOnce = (data) => { if (!resolved) { resolved = true; resolve(data); } };
    const _notify = (data, syncOnly = false, recovering = false) => {
      if (col === 'quests' && entry.confirmed) _useFullQuests(path, data);
      entry.observers.forEach(o => {
        if (syncOnly && !o.withSyncState) return;
        try {
          if (o.withSyncState) o.cb(data, !!entry.confirmed, recovering);
          else o.cb(data);
        } catch (e) { console.error('[firestore] observer error', e); }
      });
    };
    // Collection indexée : le MJ écoute la collection et publie l'index groupé ;
    // les joueurs lisent l'index (1 + quelques docs), repli collection sinon.
    const indexPath = _indexPathOf(col, path);
    // includeMetadataChanges : un cache VIDE confirmé tel quel par le serveur
    // n'arrive qu'en changement de métadonnées. Sans l'option, une collection
    // vide (aventure neuve) ne recevait jamais de réponse « fiable ».
    // Le premier état réseau après une coupure est un rattrapage, y compris si
    // le passage hors ligne n'a déclenché qu'un changement de métadonnées.
    let waitingForServer = true;
    const listenCollection = () => listenWithRetry(
      collection(db, path),
      { includeMetadataChanges: true },
      snap => {
        const recovering = waitingForServer || snap.metadata.fromCache;
        waitingForServer = snap.metadata.fromCache;
        // Donnée fiable = snapshot SERVEUR (!fromCache), OU cache non vide, OU
        // hors-ligne réel (le serveur ne répondra pas → on prend ce qu'on a).
        // Un 1er snapshot cache VIDE en ligne attend la confirmation serveur.
        const trustworthy = !snap.metadata.fromCache || snap.size > 0 || !navigator.onLine;
        if (!trustworthy) return;
        // L'interface peut afficher un cache partiel. En revanche une réparation
        // (ex. réserve VTT) ne doit jamais déduire une suppression de ce cache.
        const confirmed = !snap.metadata.fromCache && !snap.metadata.hasPendingWrites;
        const becameConfirmed = confirmed && !entry.confirmed;
        entry.confirmed = confirmed;
        if (entry.firstReceived && !snap.docChanges().length) {
          if (becameConfirmed) _notify(entry.data, true, recovering);
          if (entry.onFullData && !snap.metadata.fromCache) entry.onFullData();
          return;
        }
        // Les modèles de fiche sont souvent modifiés avant updateInCol.
        // Garder le snapshot d'origine, immuable, sans relire la collection.
        if (col === 'characters') entry.characterDocs = new Map(snap.docs.map(d => [d.id,d]));
        entry.data = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        entry.firstReceived = true;
        _notify(entry.data, false, recovering);          // updates live à chaque snapshot fiable
        _resolveOnce(entry.data);
        if (indexPath && STATE.isAdmin) scheduleCollectionIndexPublish(indexPath, entry.data);
        if (entry.onFullData && (!snap.metadata.fromCache || !navigator.onLine)) entry.onFullData();
      },
      (err, { retrying }) => {
        // Coupure passagère : l'écoute repart seule ; les données déjà reçues
        // restent affichées (le filet ci-dessous débloque un 1er chargement).
        waitingForServer = true;
        if (retrying) return;
        entry.failed = true;
        // Permission-denied : la règle Firestore peut filtrer cette collection
        // pour ce rôle (ex: joueur sans accès à un doc admin). Pas une erreur.
        if (err?.code !== 'permission-denied') {
          _handleFirestoreError(err, `primeSession(${path})`);
        }
        entry.firstReceived = true; // débloquer les awaits sur ready
        entry.confirmed = false;
        _notify([]);
        _resolveOnce([]);
      },
      { label: `session ${path}` },
    );
    const readIndex = indexPath && (!STATE.isAdmin
      || (_ADMIN_INDEX_READS.has(col) && !_fullCollectionWanted.has(path)));
    entry.unsub = readIndex
      ? subscribeCollectionIndex(indexPath, items => {
        entry.data = items;
        entry.firstReceived = true;
        _notify(entry.data);
        _resolveOnce(entry.data);
      }, listenCollection)
      : listenCollection();
    // MJ sur l'index : bascule vers la collection complète à la demande. Le
    // nouvel écouteur démarre avant l'arrêt de l'ancien (cache local conservé).
    if (readIndex && STATE.isAdmin) {
      entry.toFull = () => {
        entry.toFull = null;
        // loadCollection attend la 1re réponse serveur de la collection (filet 6 s).
        entry.fullReady = new Promise(done => {
          const timer = setTimeout(() => entry.onFullData?.(), 6000);
          entry.onFullData = () => { clearTimeout(timer); entry.onFullData = null; done(); };
        });
        const stopIndex = entry.unsub;
        entry.unsub = listenCollection();
        stopIndex?.();
      };
    }
    // Filet ANTI-BLOCAGE : débloque après un délai avec ce qu'on a ; l'observer
    // live continue de mettre à jour si le serveur répond plus tard.
    setTimeout(() => {
      if (resolved) return;
      console.warn(`[firestore] ${path} : pas de réponse du serveur après ${_liveReadyTimeout() / 1000} s, affichage avec le cache local`);
      entry.firstReceived = true;
      _notify(entry.data);
      _resolveOnce(entry.data);
    }, _liveReadyTimeout());
  });
  return entry.ready;
}

// MJ : lire `col` en entier (page d'édition ouverte, écriture). Sans effet pour
// un joueur ou une collection sans index. Le listener déjà actif bascule.
export function useFullCollection(col) {
  if (!STATE.isAdmin || !_ADMIN_INDEX_READS.has(col)) return;
  const path = _colPath(col);
  if (!_indexPathOf(col, path)) return;
  _fullCollectionWanted.add(path);
  _liveCollections.get(path)?.toFull?.();
}

function _primeDoc(col, id) {
  const path = _colPath(col);
  const key = `${path}:${id}`;
  const existing = _liveDocs.get(key);
  if (existing) return existing.ready;

  const entry = {
    data: null,
    observers: new Set(),
    firstReceived: false,
    failed: false,
    unsub: null,
    ready: null,
  };
  _liveDocs.set(key, entry);

  entry.ready = new Promise(resolve => {
    let resolved = false;
    let deliveredJson;
    const notify = () => entry.observers.forEach(o => {
      try { o.cb(entry.data); } catch (e) { console.error('[firestore] observer error', e); }
    });
    // includeMetadataChanges : un doc ABSENT déjà connu du cache n'est confirmé
    // absent par le serveur que par un changement de métadonnées.
    entry.unsub = listenWithRetry(
      doc(db, path, id),
      { includeMetadataChanges: true },
      snap => {
        // Fiable = serveur (!fromCache), OU doc présent en cache, OU hors-ligne.
        // Un 1er snapshot cache "absent" en ligne attend la confirmation serveur.
        const trustworthy = !snap.metadata.fromCache || snap.exists() || !navigator.onLine;
        if (!trustworthy) return;
        const data = snap.exists() ? { id: snap.id, ...snap.data() } : null;
        // Métadonnées seules : même contenu, aucun re-rendu.
        const json = JSON.stringify(data);
        if (entry.firstReceived && json === deliveredJson) return;
        deliveredJson = json;
        entry.data = data;
        entry.firstReceived = true;
        notify();
        if (!resolved) { resolved = true; resolve(entry.data); }
      },
      (err, { retrying }) => {
        if (retrying) return; // l'écoute repart seule, la donnée reçue reste
        entry.failed = true;
        entry.error = err;
        if (err?.code !== 'permission-denied') {
          _handleFirestoreError(err, `primeSessionDoc(${path}/${id})`);
        }
        entry.firstReceived = true;
        entry.data = null;
        notify();
        if (!resolved) { resolved = true; resolve(null); }
      },
      { label: `session ${path}/${id}` },
    );
    // Filet ANTI-BLOCAGE, identique a celui des collections.
    setTimeout(() => {
      if (resolved) return;
      console.warn(`[firestore] ${path}/${id} : pas de réponse du serveur après ${_liveReadyTimeout() / 1000} s, affichage avec le cache local`);
      entry.firstReceived = true;
      notify();
      resolved = true;
      resolve(entry.data);
    }, _liveReadyTimeout());
  });
  return entry.ready;
}

// Liste des collections promues "session-live" : choisies parce qu'elles
// sont lues par 3+ pages et que la donnée ne grossit pas démesurément.
// `bestiary` (collection PRINCIPALE) est désormais lazy-session : sinon elle
// était re-lue intégralement à chaque visite de la page (listener page-scoped
// ré-attaché). Promue malgré le volume base64 → compromis mémoire assumé
// (les créatures restent en RAM toute la session). Les bestiaires SECONDAIRES
// `bestiary_<id>` ne matchent pas ce Set et restent page-scoped.
// Amorçage EAGER minimal à l'entrée d'aventure : seules les collections dont
// le dashboard a besoin tout de suite ET légères. Le reste est lazy (amorcé au
// 1er accès — page, Ctrl+K, ou abonnement réactif du dashboard), ce qui réduit
// la rafale de lectures/transfert au démarrage à froid.
const _SESSION_COLLECTIONS = [
  'characters',
];
const _LAZY_SESSION_COLLECTIONS = new Set([
  // `presence` reste volontairement page-scoped : le chat ne l'écoute que
  // lorsqu'il est ouvert et le VTT seulement lorsqu'il est monté. La conserver
  // ici laisserait un listener permanent après la première ouverture.
  'shop', 'shopCategories',
  'quests',
  'npcs',
  'organizations', // utilisé par npcs.js + histoire.js, TTL 5 min insuffisant
  'players',       // utilisé par character-sheet tabs + inline-edit, sans cache TTL
  // Bio « diapo » déportée hors du doc perso (1 doc/perso, base64 lourd).
  // Amorcée uniquement à l'ouverture des pages Personnages / Joueurs.
  'characterPages',
  // Contenu « diapo » des sections du Guide, déporté hors de world/main (1 doc/section).
  'worldPages',
  // Lourdes en base64 (bannières / 1400px / cartes) et non bloquantes pour le
  // 1er rendu du dashboard (réactif : il s'y abonne et se remplit à l'arrivée).
  // Restent session-live (partagées, 0 lecture en plus) mais amorcées à la demande.
  'story',
  'achievements',
  'collection',
  // Bestiaire principal : lu par la page Bestiaire, la palette Ctrl+K et le VTT.
  // Lazy-session → 0 lecture en repeat-visit (au prix de la RAM, cf. note ci-dessus).
  'bestiary',
  // Sources complètes MJ SEULEMENT (règles : lecture admin). Sans cache, chaque
  // visite des pages Hauts-faits / Collection relisait tout (base64 compris).
  // Un joueur ne les demande jamais ; un refus éventuel → failed → [].
  'achievements_secret',
  'collection_secret',
]);
const _SESSION_DOCS = [];
const _LAZY_SESSION_DOCS = new Set([
  'agenda_session/next',    // dashboard + agenda
  'world/main',             // page Monde, parfois volumineux
  'achievements_meta/order',// page Hauts-faits
  'world/dice_skills',      // histoire.js, shop.js, vtt.js
  'world/vtt_emotes',        // messagerie, table et réactions : un seul catalogue par aventure
  'world/rarities',         // boutique/inventaire, stable par aventure
  'world/map',              // config fond de carte, stable mais image potentiellement lourde
  // Résumé compact du dashboard (tenu par le client MJ) : séances + groupes
  // actifs, sans obliger les joueurs à lire story, quests ou agenda_session.
  // Session-live → la porte « trustworthy » ne conclut jamais « absent » sur
  // un simple snapshot cache.
  'settings/dashboardSummary',
  // Pastille « Mur du Bastion » de la navigation (shared/bastion-signal.js) :
  // écoutée sur toutes les pages, elle doit survivre aux navigations.
  'bastionWall/meta',
]);
const _sessionDocKey = (col, id) => `${col}/${id}`;
const _isSessionDoc = (col, id) => _LAZY_SESSION_DOCS.has(_sessionDocKey(col, id))
  // Un seul carnet mobile entre la page Bestiaire et la table. Le MJ qui
  // consulte les notes de quelqu'un d'autre les quitte avec la page.
  || ((col === 'bastionWallReads' || col === 'bestiary_tracker') && id && id === STATE.user?.uid);

// Démarre tous les listeners session pour l'aventure courante.
// Fire-and-forget côté caller — chaque page individuelle await la `ready`
// du listener via subscribeCollection / loadCollection si besoin.
export function primeSessionData() {
  if (!_adventureId) return Promise.resolve();
  const promises = [];
  for (const col of _SESSION_COLLECTIONS) promises.push(_primeCol(col));
  for (const [col, id] of _SESSION_DOCS) promises.push(_primeDoc(col, id));
  return Promise.all(promises);
}

// Tear down tous les listeners session + vide le cache.
// Appelé : changement d'aventure, logout.
export function releaseSessionData() {
  _stopActiveQuests();
  releaseTableCatalogs();
  _stopPresenceFeed();
  _liveCollections.forEach(entry => { try { entry.unsub?.(); } catch { /* déjà désabonné */ } });
  _liveCollections.clear();
  _liveDocs.forEach(entry => { try { entry.unsub?.(); } catch { /* déjà désabonné */ } });
  _liveDocs.clear();
  _inflight.clear();
  _cache.clear();
}

// ── In-flight coalescing ───────────────────────
// Si une 2e requête arrive pendant qu'une 1ère est en vol pour la même clé,
// elle réutilise la Promise existante (1 seul fetch réseau).
const _inflight = new Map();

// ── Abonnements (subscribe) ────────────────────
// Si la collection / doc est déjà en session-live, on hook dans le listener
// existant — ZÉRO nouveau listener Firestore (donc 0 lecture supplémentaire).
// Sinon : nouveau listener éphémère (page-scoped, killé par unwatchAll).

// Le tableau MJ, le tiroir de messagerie et le VTT utilisent la même présence.
// Bornée aux battements récents, partagée pendant le chevauchement de leurs
// abonnements. Ne pas mettre ce résultat filtré dans le cache « :all ».
let _presenceFeed = null;
function _stopPresenceFeed() {
  _presenceFeed?.stop?.();
  _presenceFeed = null;
}
function _subscribePresence(path, callback) {
  if (!_presenceFeed || _presenceFeed.path !== path) {
    _stopPresenceFeed();
    const feed = _presenceFeed = { path, observers:new Set(), rows:null };
    const recent = new Date(Date.now() - PRESENCE_TTL_MS - 120_000); // petite marge d'horloge
    const notifyRows = rows => {
      if (_presenceFeed !== feed) return;
      feed.rows = rows;
      for (const listener of feed.observers) {
        try { listener(rows); } catch (err) { console.error('[firestore] présence', err); }
      }
    };
    feed.stop = listenWithRetry(
      query(collection(db, path), where('lastSeen', '>', recent), orderBy('lastSeen', 'desc'), limit(200)),
      {},
      snap => notifyRows(snap.docs.map(d => ({ ...d.data({ serverTimestamps:'estimate' }), id:d.id }))),
      (err, { retrying }) => {
        if (_isAuthTeardownPermissionError(err) || _presenceFeed !== feed) return;
        if (!retrying) _handleFirestoreError(err, 'présence');
        if (!retrying || !feed.rows) notifyRows([]);
      },
      { label:'présence' },
    );
  }
  const feed = _presenceFeed;
  feed.observers.add(callback);
  if (feed.rows) queueMicrotask(() => {
    if (feed === _presenceFeed && feed.observers.has(callback)) callback(feed.rows);
  });
  return () => {
    feed.observers.delete(callback);
    if (feed === _presenceFeed && !feed.observers.size) _stopPresenceFeed();
  };
}

// withSyncState : le 2e argument indique une collection complète confirmée
// par le serveur (jamais un index, un cache partiel ou une écriture en attente).
// Le 3e distingue une reprise de synchronisation d'une mise à jour en direct.
export function subscribeCollection(col, callback, { withSyncState = false, onlyIfLive = false } = {}) {
  const path = _colPath(col);
  // Réutiliser un catalogue déjà actif sans déclencher le chargement de
  // toute la collection : le VTT peut sinon ne suivre que la scène.
  if (onlyIfLive && (!_liveCollections.has(path) || _liveCollections.get(path).failed)) return null;
  if (col === 'presence' && _adventureId && !withSyncState) return _subscribePresence(path, callback);
  let live = _liveCollections.get(path);
  if (!live && _adventureId && _LAZY_SESSION_COLLECTIONS.has(col)) {
    _primeCol(col);
    live = _liveCollections.get(path);
  }
  if (live && !live.failed) {
    const observer = { cb: callback, withSyncState };
    live.observers.add(observer);
    // Appel asynchrone comme onSnapshot : ne pas notifier après désabonnement.
    if (live.firstReceived) Promise.resolve().then(() => {
      if (!live.observers.has(observer)) return;
      if (withSyncState) callback(live.data, !!live.confirmed, true);
      else callback(live.data);
    });
    return () => live.observers.delete(observer);
  }
  let delivered = false;
  let waitingForServer = true;
  return listenWithRetry(
    collection(db, path),
    withSyncState ? { includeMetadataChanges: true } : {},
    snap => {
      const data = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      _cacheSet(`${path}:all`, data);
      delivered = true;
      if (withSyncState) {
        const recovering = waitingForServer || snap.metadata.fromCache;
        waitingForServer = snap.metadata.fromCache;
        callback(data, !snap.metadata.fromCache && !snap.metadata.hasPendingWrites, recovering);
      } else callback(data);
    },
    (err, { retrying }) => {
      if (retrying) waitingForServer = true;
      // Un listener détaché juste avant signOut peut encore recevoir un dernier
      // refus déjà placé dans la file Firestore. Aucun log ni rendu de repli ne
      // doit être déclenché dans ce cas attendu.
      if (_isAuthTeardownPermissionError(err)) return;
      // Coupure passagère après un 1er rendu : l'écoute repart, rien à vider.
      if (retrying && delivered) return;
      if (!retrying) _handleFirestoreError(err, `subscribeCollection(${path})`);
      // Débloquer le consommateur (page en attente de son 1er fire) au lieu de le
      // laisser en chargement infini quand l'accès est refusé/indisponible.
      delivered = true;
      try { callback([]); } catch (e) { console.error('[firestore] callback error', e); }
    },
    { label: `écoute ${path}` },
  );
}

// Listener temps réel borné pour les flux chronologiques (mur, journal…).
// Il évite de maintenir une collection sociale entière en mémoire au fil des ans.
export function subscribeRecentCollection(col, callback, { field = 'ts', max = 80, since = null, silent = false, onError } = {}) {
  const path = _colPath(col);
  const safeField = String(field || 'ts');
  const safeMax = Math.max(1, Math.min(200, Math.trunc(Number(max) || 80)));
  const windowStart = since == null ? [] : [where(safeField, '>=', since)];
  let delivered = false;
  return listenWithRetry(
    query(collection(db, path), ...windowStart, orderBy(safeField, 'desc'), limit(safeMax)),
    since == null ? {} : { includeMetadataChanges: true },
    snap => {
      // Pour un flux de nouveautés, ne jamais prendre un cache partiel comme
      // référence : les autres documents seraient annoncés au retour du réseau.
      if (since != null && (snap.metadata.fromCache || snap.metadata.hasPendingWrites)) return;
      delivered = true;
      callback(snap.docs.map(d => ({ id: d.id, ...d.data() })));
    },
    (err, { retrying }) => {
      if (retrying) {
        // L'écoute repart seule : on ne débloque qu'un consommateur encore vide.
        if (since == null && !delivered && !onError) { delivered = true; try { callback([]); } catch (e) { console.error('[firestore] callback error', e); } }
        return;
      }
      if (onError) { onError(err); return; }
      if (silent) console.debug(`[firestore] optional subscription unavailable: ${path}`, err?.code || err);
      else _handleFirestoreError(err, `subscribeRecentCollection(${path})`);
      try { callback([]); } catch (e) { console.error('[firestore] callback error', e); }
    },
    { label: `écoute ${path}` },
  );
}

// onError(error, { retrying }) : l'appelant distingue « document absent »
// (callback(null)) d'une lecture en échec. Sans onError, un échec donne null.
// serverConfirmed : le 2e argument d'une écoute ciblée signale une resynchronisation.
export function subscribeDoc(col, id, callback, { silent = false, serverConfirmed = false, allowOfflineCache = true, onError } = {}) {
  const path = _colPath(col);
  const liveKey = `${path}:${id}`;
  let live = _liveDocs.get(liveKey);
  if (!live && _adventureId && _isSessionDoc(col, id)) {
    _primeDoc(col, id);
    live = _liveDocs.get(liveKey);
  }
  if (live && !live.failed) {
    const observer = { cb: data => {
      if (live.failed && onError) return onError(live.error, { retrying:false });
      // Les éditeurs du carnet modifient localement leurs cellules avant la
      // sauvegarde. Ces brouillons ne doivent jamais contaminer le cache.
      callback(col === 'bestiary_tracker' && data ? jsonClone(data) : data);
    } };
    live.observers.add(observer);
    if (live.firstReceived) Promise.resolve().then(() => {
      if (live.observers.has(observer)) observer.cb(live.data);
    });
    return () => live.observers.delete(observer);
  }
  let delivered = false;
  let waitingForServer = true;
  return listenWithRetry(
    doc(db, path, id),
    { includeMetadataChanges: serverConfirmed },
    snap => {
      const recovering = waitingForServer || snap.metadata?.fromCache;
      waitingForServer = !!snap.metadata?.fromCache;
      if (serverConfirmed && snap.metadata.fromCache && (!allowOfflineCache || navigator.onLine)) return;
      const data = snap.exists() ? { id: snap.id, ...snap.data() } : null;
      if (data) _cacheSet(`${path}:${id}`, data);
      delivered = true;
      if (serverConfirmed) callback(data, !!recovering);
      else callback(data);
    },
    (err, { retrying }) => {
      if (retrying) waitingForServer = true;
      if (_isAuthTeardownPermissionError(err)) return;
      if (onError) { onError(err, { retrying }); return; }
      // Coupure passagère après un 1er rendu : l'écoute repart, rien à vider.
      if (retrying && delivered) return;
      if (!retrying) _handleFirestoreError(err, `subscribeDoc(${path}/${id})`, { silent });
      delivered = true;
      try { callback(null); } catch (e) { console.error('[firestore] callback error', e); }
    },
    { label: `écoute ${path}/${id}` },
  );
}

// ── Gestionnaire d'erreur centralisé ───────────
function _isAuthTeardownPermissionError(error) {
  return error?.code === 'permission-denied' && !auth.currentUser;
}

// silent=true : lecture optionnelle → log seulement, pas de notif « Accès refusé »
// (ex. contenu MJ chargé au mieux dont l'échec ne casse rien).
let _lastQuotaNoticeAt = 0;
function _handleFirestoreError(e, ctx, { silent = false } = {}) {
  // Tester avant console.error : ce refus tardif est une conséquence normale de
  // la déconnexion, pas une erreur applicative à afficher ou journaliser.
  if (_isAuthTeardownPermissionError(e)) return;
  if (silent) console.debug(`[firestore] optional operation unavailable: ${ctx}`, e?.code || e);
  else console.error(`[firestore] ${ctx}`, e);

  if (silent) return;

  const code = e?.code || '';

  if (code === 'permission-denied') {
    notify(`Accès refusé — ${ctx}`, 'error');
  } else if (code === 'resource-exhausted') {
    // Un quota épuisé fait échouer en cascade tous les listeners et écritures.
    // Une seule notification explicite par minute évite d'engorger aussi l'UI.
    const now = Date.now();
    if (now - _lastQuotaNoticeAt > 60_000) {
      _lastQuotaNoticeAt = now;
      notify('Quota Firebase épuisé : la synchronisation est temporairement suspendue.', 'error');
    }
  } else if (code === 'unavailable' || code === 'deadline-exceeded') {
    notify('Connexion perdue. Vérifie ta connexion internet.', 'error');
  } else if (code === 'not-found') {
    // Silencieux — document absent est souvent attendu
  } else {
    notify(`Erreur base de données (${ctx})`, 'error');
  }
}

// ── Lectures ───────────────────────────────────
export async function loadCollection(col, { silent = false, throwOnError = false, allowOfflineCache = true } = {}) {
  const path = _colPath(col);

  // 1. Live session — 0 lecture facturée
  let live = _liveCollections.get(path);
  if (!live && _adventureId && _LAZY_SESSION_COLLECTIONS.has(col)) {
    await _primeCol(col);
    live = _liveCollections.get(path);
  }
  if (live && !live.failed) {
    if (!live.firstReceived) await live.ready;
    if (live.fullReady) await live.fullReady;
    return live.data;
  }

  // 2. Cache TTL en mémoire
  const key = `${path}:all`;
  const cached = allowOfflineCache && _cacheGet(key);
  if (cached) return cached;

  // 3. Coalescing : si une requête identique est déjà en vol, on partage
  // Un calcul durable (ex. historique) ne doit pas assimiler un refus ou
  // un cache hors ligne partiel à un journal vide. La requête reste partagée.
  const result = pending => {
    const data = pending.then(snapshot => {
      if (!allowOfflineCache && snapshot.offline) throw new Error('Données hors ligne : historique incomplet.');
      return snapshot.data;
    });
    return throwOnError ? data : data.catch(() => []);
  };
  if (_inflight.has(key)) return result(_inflight.get(key));

  // 4. Fetch (servi du cache IndexedDB de Firestore si dispo)
  const gen = _genOf(path);
  const promise = (async () => {
    await null; // `promise` existe et est dans _inflight avant que finally ne la compare
    try {
      const snap = await getDocs(collection(db, path));
      const data = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      if (_genOf(path) === gen) _cacheSet(key, data);
      return { data, offline: snap.metadata?.fromCache };
    } catch (e) {
      _handleFirestoreError(e, `loadCollection(${path})`, { silent });
      throw e;
    } finally {
      if (_inflight.get(key) === promise) _inflight.delete(key);
    }
  })();
  _inflight.set(key, promise);
  return result(promise);
}

export function getCachedCollection(col) {
  const path = _colPath(col);
  const live = _liveCollections.get(path);
  if (live && !live.failed && live.firstReceived) return live.data;
  return _cacheGet(`${path}:all`);
}

// Lecture opportuniste : ne démarre pas le flux d'une page que le joueur
// n'a pas ouverte (notamment l'agenda depuis la table).
export function getCachedDocData(col, id) {
  const key = `${_colPath(col)}:${id}`;
  const live = _liveDocs.get(key);
  if (live && !live.failed && live.firstReceived) return live.data;
  return _cacheGet(key);
}

// ── Backup complet d'une campagne ─────────────────────────────────────────────
// Liste EXPLICITE des sous-collections DURABLES à sauvegarder. Le SDK client ne
// peut pas énumérer les sous-collections d'un document → en ajouter une nouvelle
// au métier IMPLIQUE de l'ajouter ici, sinon elle sort du backup.
// Exclus volontairement : éphémères / temps réel (vttPings, presence, activity, vttCasting,
// vttEmoteReactions, bestiary_tracker, vttLogGm) et le journal volumineux vttLog
// (passer includeLog:true pour l'inclure).
export const CAMPAIGN_EXPORT_COLLECTIONS = [
  'characters', 'npcs', 'npc_affinites',
  'story', 'story_meta', 'story_histories', 'storyIndex', 'quests',
  'places', 'place_types', 'organizations', 'map_lieux',
  'world', 'informations', 'tutorial', 'settings',
  'shop', 'shopCategories', 'shopContent', 'shopIndex',
  'bestiary', 'bestiary_meta', 'bestiaryIndex',
  'collection', 'collectionSettings', 'collection_secret', 'collectionIndex',
  'achievements', 'achievements_meta', 'achievements_secret', 'achievementsIndex',
  'recettes', 'recipes', 'combat_styles', 'order',
  'bastion', 'bastionDirectory', 'bastionInvestments', 'bastionScopedInvestments', 'players', 'agenda_session', 'availabilities', 'statsRollups',
  'vtt', 'vttPages', 'vttGmPlans', 'vttAnnotations', 'vttTokens', 'vttSons', 'vttPlaylists',
];

// Lit en DIRECT (sans cache) le doc racine + toutes les sous-collections durables
// d'une aventure. Lecture par chemin explicite → indépendante du scope courant
// (_adventureId) : fonctionne pour toute aventure que le MJ peut lire, même non
// sélectionnée. Coût : 1 getDocs/collection + N docs facturés → action manuelle,
// rare, déclenchée par le MJ. Renvoie un objet sérialisable en JSON.
export async function exportAdventure(advId, { includeLog = false, includeDiscussions = false } = {}) {
  if (!advId) throw new Error('exportAdventure: advId manquant');
  const cols = includeLog ? [...CAMPAIGN_EXPORT_COLLECTIONS, 'vttLog'] : CAMPAIGN_EXPORT_COLLECTIONS;

  const rootSnap = await getDoc(doc(db, 'adventures', advId));
  const collections = {};
  const failedCols = [];
  await Promise.all(cols.map(async (col) => {
    try {
      const snap = await getDocs(collection(db, `adventures/${advId}/${col}`));
      collections[col] = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    } catch (e) {
      _handleFirestoreError(e, `exportAdventure(${col})`);
      collections[col] = [];
      failedCols.push(col);
    }
  }));

  // Les résumés sont privés à chaque groupe. L'index de l'agenda, déjà exporté,
  // suffit pour lire les documents publiés par id, sans autoriser de requête
  // globale ni ajouter de lecture aux campagnes qui ne partagent rien.
  const refs = collections.agenda_session?.find(d => d.id === 'next')?.briefRefs;
  const groupIds = Object.keys(refs || {}).filter(id => id && !id.includes('/') && refs[id]?.at);
  if (groupIds.length) {
    const briefs = [];
    try {
      for (let i = 0; i < groupIds.length; i += 12) {
        const snapshots = await Promise.all(groupIds.slice(i, i + 12).map(id =>
          getDoc(doc(db, 'adventures', advId, 'sessionBriefs', id))));
        for (const snapshot of snapshots) {
          if (!snapshot.exists()) continue;
          const { at, summary, objective, readers } = snapshot.data();
          if (at && Array.isArray(readers) && readers.length) briefs.push({ id:snapshot.id, at, summary, objective, readers });
        }
      }
    } catch (error) {
      _handleFirestoreError(error, 'exportAdventure(sessionBriefs)');
      failedCols.push('sessionBriefs');
    }
    collections.sessionBriefs = briefs;
  }

  // Les discussions sont des sous-collections par haut-fait : elles ne sont
  // jamais lues en masse par la galerie, seulement ici lors d'un export MJ, et
  // sur demande : 1 requête par haut-fait (≥ 1 lecture même vide + règles).
  // Liste des hauts-faits illisible : leurs discussions ne peuvent pas être tentées.
  let discussionsFailed = includeDiscussions && failedCols.some(col => col === 'achievements' || col === 'achievements_secret');
  const discussions = !includeDiscussions ? [] : [...new Set([...(collections.achievements || []), ...(collections.achievements_secret || [])]
    .map(item => achievementDiscussionCollection(item.id)).filter(Boolean))];
  const readDiscussion = async col => {
    const snapshot = await getDocs(collection(db, `adventures/${advId}/${col}`));
    if (!snapshot.empty) collections[col] = snapshot.docs.map(record => ({ ...record.data(), id: record.id }));
  };
  if (discussions.length) {
    try {
      // Vérifier une fois que les nouvelles règles sont déployées avant de
      // lancer les autres lectures, en particulier sur les anciens projets.
      await readDiscussion(discussions[0]);
      for (let i = 1; i < discussions.length; i += 12) await Promise.all(discussions.slice(i, i + 12).map(readDiscussion));
    } catch (error) {
      console.warn('[firestore] Export des discussions de hauts-faits indisponible', error?.code || error);
      discussionsFailed = true;
    }
  }

  return {
    type: 'le-grand-jdr.campaign',
    version: 1,
    exportedAt: new Date().toISOString(),
    adventureId: advId,
    adventure: rootSnap.exists() ? { id: rootSnap.id, ...rootSnap.data() } : null,
    collections,
    // Contenu volontairement absent (`nom`) ou illisible (`nom:error`) : le
    // fichier le dit lui-même.
    ...(() => {
      const omitted = failedCols.map(col => `${col}:error`);
      if (!includeDiscussions || discussionsFailed) omitted.push(discussionsFailed ? 'achievementDiscussions:error' : 'achievementDiscussions');
      return omitted.length ? { omitted } : {};
    })(),
  };
}

// Collections exportées mais NON restaurables par le MJ : `availabilities` a une
// règle d'écriture réservée à chaque joueur (uid == auth.uid, sans override MJ)
// → un batch.set du MJ y serait refusé. On la saute au restore (perte mineure :
// dispos d'agenda, que chaque joueur ré-renseigne).
const _RESTORE_SKIP = new Set(['availabilities']);

// Reconstruit les Timestamp Firestore sérialisés en JSON à l'export
// ({seconds,nanoseconds}) en vrais objets Timestamp. Récursif (maps + arrays).
function _reviveTimestamps(val) {
  if (Array.isArray(val)) return val.map(_reviveTimestamps);
  if (val && typeof val === 'object') {
    const keys = Object.keys(val);
    if (typeof val.seconds === 'number' && typeof val.nanoseconds === 'number'
        && keys.every(k => k === 'seconds' || k === 'nanoseconds' || k === 'type')) {
      return new Timestamp(val.seconds, val.nanoseconds);
    }
    const out = {};
    for (const k of keys) out[k] = _reviveTimestamps(val[k]);
    return out;
  }
  return val;
}

// Restaure une campagne depuis un payload produit par exportAdventure().
// Stratégie SÛRE : upsert (setDoc overwrite) — réécrit les docs du backup, n'EFFACE
// jamais ceux ajoutés depuis. Ne touche PAS au doc racine de l'aventure (membres /
// MJ / permissions préservés → on ne se reverrouille pas dehors). Écriture par
// chemin explicite, en lots writeBatch ; chaque collection est isolée (une erreur
// de règle sur l'une n'interrompt pas les autres → reportée dans `failed`).
export async function importAdventure(advId, payload, { onProgress } = {}) {
  if (!advId) throw new Error('importAdventure: advId manquant');
  if (!payload || payload.type !== 'le-grand-jdr.campaign' || !payload.collections) {
    throw new Error('Fichier de backup invalide.');
  }
  return _trackWrite(`restauration ${advId}`, async () => {
    const allowed = new Set([...CAMPAIGN_EXPORT_COLLECTIONS, 'vttLog', 'sessionBriefs']);
    const cols = Object.keys(payload.collections)
      .filter(c => allowed.has(c) && !_RESTORE_SKIP.has(c));
    // Restaurer les fiches avant leurs discussions, même si les clés JSON
    // sont réordonnées. N'accepter que les chemins de discussions connus.
    cols.push(...Object.keys(payload.collections).filter(isAchievementDiscussionCollection));

    let written = 0, skipped = 0;
    const failed = [];
    for (const col of cols) {
      const docs = Array.isArray(payload.collections[col]) ? payload.collections[col] : [];
      try {
        for (let i = 0; i < docs.length; i += 400) {   // marge sous la limite de 500 ops/batch
          const batch = writeBatch(db);
          let n = 0;
          for (const d of docs.slice(i, i + 400)) {
            if (!d || !d.id || String(d.id).includes('/')) { skipped++; continue; }
            const { id, ...data } = d;
            batch.set(doc(db, `adventures/${advId}/${col}/${id}`), _reviveTimestamps(data));
            n++;
          }
          if (n) { await batch.commit(); written += n; }
        }
        onProgress?.(col, docs.length);
      } catch (e) {
        failed.push({ col, error: e?.code || e?.message || String(e) });
      }
    }
    // La restauration n'efface pas les documents absents du backup : l'index
    // restauré peut ne plus coller à la collection. On le retire ; le prochain
    // client MJ le republie depuis la collection (lecteurs : repli collection).
    // Idem pour l'index des mentions @lieu de la carte (shared/place-mentions.js).
    if (cols.includes('story_histories') || cols.includes('story_meta')) {
      await deleteDoc(doc(db, `adventures/${advId}/story_meta/placeMentions`)).catch(e => {
        failed.push({ col: 'story_meta/placeMentions', error: e?.code || e?.message || String(e) });
      });
      // Historiques en cache = état d'avant la restauration : la carte ne doit
      // pas republier l'index à partir d'eux.
      for (const key of [..._cache.keys()]) {
        if (key === `adventures/${advId}/story_meta:placeMentions` || key.startsWith(`adventures/${advId}/story_histories:`)) _cache.delete(key);
      }
    }
    for (const col of cols) {
      const indexCol = _INDEXED_COLLECTIONS[col];
      if (!indexCol) continue;
      const indexPath = `adventures/${advId}/${indexCol}`;
      forgetCollectionIndexPublish(indexPath);
      await deleteDoc(doc(db, `${indexPath}/main`)).catch(e => {
        failed.push({ col: indexCol, error: e?.code || e?.message || String(e) });
      });
    }
    return { written, skipped, collections: cols.length, failed };
  });
}

export async function loadCollectionWhere(col, field, op, value, { throwOnError = false, preferQuery = false } = {}) {
  const path = _colPath(col);

  // Filtre client-side sur le live cache si la collection y est
  let live = _liveCollections.get(path);
  // Une fiche isolée n’a pas à amorcer toute une collection à froid.
  if (!preferQuery && !live && _adventureId && _LAZY_SESSION_COLLECTIONS.has(col)) {
    await _primeCol(col);
    live = _liveCollections.get(path);
  }
  if (live && !live.failed) {
    if (!live.firstReceived) await live.ready;
    if (!live.failed) return live.data.filter(d => _matchOp(d[field], op, value));
  }

  const key = `${path}:where:${field}:${op}:${JSON.stringify(value)}`;
  const allCached = _cacheGet(`${path}:all`);
  if (allCached) return allCached.filter(d => _matchOp(d[field], op, value));
  const cached = _cacheGet(key);
  if (cached) return cached;
  // Certains éditeurs doivent distinguer un résultat vide d'une lecture
  // échouée avant de choisir entre création et mise à jour. La requête reste partagée.
  const result = pending => throwOnError ? pending : pending.catch(() => []);
  if (_inflight.has(key)) return result(_inflight.get(key));
  const gen = _genOf(path);
  const promise = (async () => {
    await null; // `promise` existe et est dans _inflight avant que finally ne la compare
    try {
      const snap = await getDocs(query(collection(db, path), where(field, op, value)));
      const data = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      if (_genOf(path) === gen) _cacheSet(key, data);
      return data;
    } catch (e) {
      _handleFirestoreError(e, `loadCollectionWhere(${path})`);
      throw e;
    } finally {
      if (_inflight.get(key) === promise) _inflight.delete(key);
    }
  })();
  _inflight.set(key, promise);
  return result(promise);
}

// Lit uniquement la queue d'une collection chronologique. Contrairement au
// cache TTL, cette requête est volontairement fraîche : elle sert à compacter
// les nouveaux journaux dans un rollup sans jamais recharger tout l'historique.
export async function loadCollectionAfter(col, { field = 'createdAt', value } = {}) {
  const path = _colPath(col);
  if (value == null) return [];
  try {
    const snap = await getDocs(query(
      collection(db, path),
      where(String(field || 'createdAt'), '>=', value),
      orderBy(String(field || 'createdAt'), 'asc'),
    ));
    // Ne jamais avancer le curseur d'un journal à partir d'une queue partielle.
    if (snap.metadata?.fromCache) return [];
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  } catch (e) {
    _handleFirestoreError(e, `loadCollectionAfter(${path})`);
    return [];
  }
}

// Rattrapage MJ : un aperçu explicite, borné et jamais validé sur un cache partiel.
export async function loadStatsWindow(from, to) {
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to <= from || to - from > 12 * 3600000) {
    throw new Error('Choisis un créneau de 12 h maximum.');
  }
  const snap = await getDocs(query(collection(db, _colPath('vttLog')),
    where('createdAt', '>=', new Date(from)), where('createdAt', '<', new Date(to)),
    orderBy('createdAt', 'asc'), limit(201)));
  if (snap.metadata?.fromCache || snap.metadata?.hasPendingWrites) throw new Error('Journal incomplet. Réessaie une fois connecté.');
  if (snap.docs.length > 200) throw new Error('Plus de 200 entrées dans le journal. Raccourcis le créneau.');
  return snap.docs.map(d => ({ ...d.data(), id:d.id }));
}

// Charge uniquement les documents les plus récents d'une collection volumineuse.
// Le résultat passe par le même cache TTL et le même coalescing que les autres
// lectures afin que revenir sur une page ne refacture pas immédiatement le journal.
export async function loadRecentCollection(col, { field = 'createdAt', max = 500 } = {}) {
  const path = _colPath(col);
  const safeMax = Math.max(1, Math.min(1000, Math.trunc(Number(max) || 500)));
  const safeField = String(field || 'createdAt');
  const key = `${path}:recent:${safeField}:${safeMax}`;
  const cached = _cacheGet(key);
  if (cached) return cached;
  if (_inflight.has(key)) return _inflight.get(key);
  const gen = _genOf(path);
  const promise = (async () => {
    await null; // `promise` existe et est dans _inflight avant que finally ne la compare
    try {
      const snap = await getDocs(query(collection(db, path), orderBy(safeField, 'desc'), limit(safeMax)));
      const data = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      if (_genOf(path) === gen) _cacheSet(key, data);
      return data;
    } catch (e) {
      _handleFirestoreError(e, `loadRecentCollection(${path})`);
      return [];
    } finally {
      if (_inflight.get(key) === promise) _inflight.delete(key);
    }
  })();
  _inflight.set(key, promise);
  return promise;
}

function _matchOp(v, op, value) {
  if (op === '==') return v === value;
  if (op === '!=') return v !== value;
  if (op === '>')  return v >  value;
  if (op === '<')  return v <  value;
  if (op === '>=') return v >= value;
  if (op === '<=') return v <= value;
  if (op === 'array-contains') return Array.isArray(v) && v.includes(value);
  if (op === 'in')             return Array.isArray(value) && value.includes(v);
  return false;
}

// ── Documents ──────────────────────────────────
// Cœur partagé : même cascade live-doc → live-collection → cache TTL →
// coalescing → fetch. Seule la gestion d'erreur du fetch diffère :
//   silent=false → notif "Accès refusé" via _handleFirestoreError
//   silent=true  → log debug only (lecture optionnelle)
async function _readDoc(col, id, { silent, throwOnError = false } = {}) {
  const path = _colPath(col);

  // 1. Live doc (ex: bastion/main)
  const liveKey = `${path}:${id}`;
  let liveD = _liveDocs.get(liveKey);
  if (!liveD && _adventureId && _isSessionDoc(col, id)) {
    await _primeDoc(col, id);
    liveD = _liveDocs.get(liveKey);
  }
  if (liveD && !liveD.failed) {
    if (!liveD.firstReceived) await liveD.ready;
    return liveD.data ? { ...liveD.data } : null;
  }

  // 2. Live collection — chercher l'item dedans
  const liveC = _liveCollections.get(path);
  if (liveC && !liveC.failed) {
    if (!liveC.firstReceived) await liveC.ready;
    const found = liveC.data.find(d => d.id === id);
    return found ? { ...found } : null;
  }

  // 3. Cache TTL
  // Certains réglages facultatifs n'existent pas encore. Distinguer une
  // absence confirmée (null, 1 minute) d'une lecture jamais effectuée.
  const cached = _cacheGet(liveKey, false);
  if (cached !== false) return cached;

  // 4. Coalescing + fetch
  // La même lecture sert aux aperçus tolérants et aux éditeurs qui doivent
  // distinguer un document absent d'une panne avant d'autoriser l'écriture.
  const result = pending => throwOnError ? pending : pending.catch(() => null);
  if (_inflight.has(liveKey)) return result(_inflight.get(liveKey));
  const gen = _genOf(path);
  const promise = (async () => {
    await null; // `promise` existe et est dans _inflight avant que finally ne la compare
    try {
      const snap = await getDoc(doc(db, path, id));
      const data = snap.exists() ? snap.data() : null;
      const missingSetting = !data && col === 'world' && snap.metadata?.fromCache === false &&
        !snap.metadata.hasPendingWrites;
      if ((data || missingSetting) && _genOf(path) === gen) _cacheSet(liveKey, data);
      return data;
    } catch (e) {
      if (silent) console.debug(`[firestore] silent read failed: ${path}/${id}`, e?.code || e);
      else        _handleFirestoreError(e, `getDocData(${path}/${id})`);
      throw e;
    } finally {
      if (_inflight.get(liveKey) === promise) _inflight.delete(liveKey);
    }
  })();
  _inflight.set(liveKey, promise);
  return result(promise);
}

export const getDocData = (col, id, { throwOnError = false } = {}) => _readDoc(col, id, { silent: false, throwOnError });

// Variante silencieuse : pas de notif "Accès refusé" si lecture optionnelle.
export const getDocDataSilent = (col, id) => _readDoc(col, id, { silent: true });

// Les anciennes émotes se trouvaient à la racine, accessible uniquement
// aux administrateurs de l'application (et non aux MJ d'aventure).
export async function getLegacyEmotes() {
  if (!STATE.isSuperAdmin) return null;
  const uid = STATE.user?.uid;
  const key = 'world:vtt_emotes';
  const cached = _cacheGet(key, false);
  if (cached !== false) return cached;
  const snap = await getDoc(doc(db, 'world', 'vtt_emotes'));
  if (!STATE.isSuperAdmin || STATE.user?.uid !== uid) return null;
  const data = snap.exists() ? snap.data() : null;
  if (!snap.metadata?.fromCache && !snap.metadata?.hasPendingWrites) _cacheSet(key, data);
  return data;
}

// Valeur d'horloge serveur sans obliger les features à contourner la couche data.
export const serverTimestampValue = () => serverTimestamp();

// Incrément atomique côté serveur (compteurs additionnés sans lecture préalable).
export const incrementValue = (n = 1) => increment(n);

// Suppression d'un champ dans un setDoc(merge) / updateDoc (ex. jour d'activité expiré).
export const deleteFieldValue = () => deleteField();

// ── Écritures ──────────────────────────────────
// Avec un listener live actif sur la collection/doc, Firestore propage
// l'écriture localement via latency-compensation : les observers sont
// notifiés instantanément. Pour le cache TTL (non-live), on patche
// chirurgicalement pour éviter une invalidation totale.
let _writeSequence = 0;

function _emitWriteState(id, state, target, error = null) {
  if (typeof document === 'undefined' || typeof CustomEvent === 'undefined') return;
  document.dispatchEvent(new CustomEvent('app:data-write-state', {
    detail: {
      id,
      state,
      target,
      at: Date.now(),
      error: error ? {
        code: String(error.code || ''),
        message: String(error.message || error),
      } : null,
    },
  }));
}

// Cycle transversal purement local : permet à l'UI d'indiquer les sauvegardes
// en cours/échouées sans listener Firestore ni lecture supplémentaire.
async function _trackWrite(target, task, { quiet = false } = {}) {
  if (quiet) return task();
  const id = `write-${Date.now().toString(36)}-${(++_writeSequence).toString(36)}`;
  _emitWriteState(id, 'started', target);
  try {
    const result = await task();
    _emitWriteState(id, 'succeeded', target);
    return result;
  } catch (error) {
    _emitWriteState(id, 'failed', target, error);
    throw error;
  }
}

export async function saveDoc(col, id, data, { silent = false } = {}) {
  const path = _colPath(col);
  return _trackWrite(`${path}/${id}`, async () => {
    try {
      await setDoc(doc(db, path, id), data, { merge: true });
      _cachePatchSave(path, id, data);
    } catch (e) {
      _handleFirestoreError(e, `saveDoc(${path}/${id})`, { silent });
      throw e;
    }
  }, { quiet: silent });
}

export async function replaceDoc(col, id, data) {
  const path = _colPath(col);
  return _trackWrite(`${path}/${id}`, async () => {
    try {
      await setDoc(doc(db, path, id), data);
      _cachePatchReplace(path, id, data);
    } catch (e) {
      _handleFirestoreError(e, `replaceDoc(${path}/${id})`);
      throw e;
    }
  });
}

export async function addToCol(col, data, { silent = false } = {}) {
  const path = _colPath(col);
  return _trackWrite(path, async () => {
    try {
      const enriched = { ...data, createdAt: new Date().toISOString() };
      const ref = await addDoc(collection(db, path), enriched);
      _cachePatchAdd(path, { id: ref.id, ...enriched });
      return ref.id;
    } catch (e) {
      _handleFirestoreError(e, `addToCol(${path})`, { silent });
      throw e;
    }
  }, { quiet: silent });
}

export async function updateInCol(col, id, data) {
  const path = _colPath(col);
  if (col === 'characters' && tracksCharacterChange(data) && !_hasFieldSentinel(data)) {
    try {
      const before = _liveCollections.get(path)?.characterDocs?.get(id)?.data();
      const uid = STATE.user?.uid;
      if (before && uid && (STATE.isAdmin || before.uid === uid || before.controlDelegates?.includes(uid))) {
        data = characterHistoryPatch(before,data);
      }
    } catch (error) {
      console.warn('[parcours] modification non journalisée',error);
    }
  }
  return _trackWrite(`${path}/${id}`, async () => {
    try {
      await updateDoc(doc(db, path, id), data);
      _cachePatchUpdate(path, id, data);
    } catch (e) {
      _handleFirestoreError(e, `updateInCol(${path}/${id})`);
      throw e;
    }
  });
}

// Deux joueurs qui rejoignent la même tablée en même temps ne doivent pas
// se remplacer. Les objets retirés sont les valeurs brutes du flux de quêtes.
export function updateQuestMembership(id, participants, { remove = false } = {}) {
  if (!id || !participants?.length) return;
  return updateInCol('quests', id, {
    participants: remove ? arrayRemove(...participants) : arrayUnion(...participants),
  });
}

// Mutation atomique d'un document à partir de sa valeur courante. Utile pour
// les interactions concurrentes (réactions, réponses…) qui ne doivent pas
// s'écraser mutuellement avec un simple read → update côté feature.
// `mutator` retourne le document complet suivant, ou null pour annuler.
// En mode patch : seulement les champs de premier niveau à remplacer
// sur le document existant, sans retransmettre le reste (ex. grande carte).
export async function mutateInCol(col, id, mutator, { patch = false } = {}) {
  const path = _colPath(col);
  const ref = doc(db, path, id);
  return _trackWrite(`${path}/${id}`, async () => {
    try {
      const next = await runTransaction(db, async transaction => {
        const snapshot = await transaction.get(ref);
        const current = snapshot.exists() ? snapshot.data() : null;
        const value = await mutator(current);
        if (value == null) return null;
        if (patch) transaction.update(ref, value);
        else transaction.set(ref, value);
        return value;
      });
      if (next != null) {
        if (patch) _cachePatchUpdate(path, id, next);
        else _cachePatchReplace(path, id, next);
      }
      return next;
    } catch (e) {
      _handleFirestoreError(e, `mutateInCol(${path}/${id})`);
      throw e;
    }
  });
}

// Verrou distribué léger pour les migrations client coûteuses. Sans ce garde,
// plusieurs navigateurs qui constatent simultanément l'absence d'un résumé
// peuvent chacun relire la collection historique complète. La transaction ne
// coûte qu'une lecture du document cible et n'écrit que pour le propriétaire
// qui acquiert réellement le verrou.
export async function claimDocumentLease(col, id, {
  owner,
  leaseMs = 2 * 60_000,
  prefix = 'buildLease',
  isReady = () => false,
} = {}) {
  if (!owner) throw new Error('claimDocumentLease: owner requis');
  const path = _colPath(col);
  const ref = doc(db, path, id);
  const ownerField = `${prefix}Owner`;
  const untilField = `${prefix}Until`;
  try {
    return await runTransaction(db, async transaction => {
      const snapshot = await transaction.get(ref);
      const current = snapshot.exists() ? snapshot.data() : null;
      if (isReady(current)) return { status: 'ready', data: current };
      const now = Date.now();
      const until = Number(current?.[untilField]) || 0;
      if (until > now && current?.[ownerField] !== owner) {
        return { status: 'busy', data: current, until };
      }
      transaction.set(ref, {
        [ownerField]: owner,
        [untilField]: now + Math.max(10_000, Number(leaseMs) || 0),
      }, { merge: true });
      return { status: 'acquired', data: current };
    });
  } catch (e) {
    _handleFirestoreError(e, `claimDocumentLease(${path}/${id})`, { silent: true });
    throw e;
  }
}

export async function clearDocumentLease(col, id, {
  owner,
  prefix = 'buildLease',
} = {}) {
  if (!owner) return false;
  const path = _colPath(col);
  const ref = doc(db, path, id);
  const ownerField = `${prefix}Owner`;
  const untilField = `${prefix}Until`;
  try {
    return await runTransaction(db, async transaction => {
      const snapshot = await transaction.get(ref);
      const current = snapshot.exists() ? snapshot.data() : null;
      if (current?.[ownerField] !== owner) return false;
      transaction.set(ref, { [ownerField]: '', [untilField]: 0 }, { merge: true });
      return true;
    });
  } catch (e) {
    _handleFirestoreError(e, `clearDocumentLease(${path}/${id})`, { silent: true });
    return false;
  }
}

// Lors d’une prise ou d’un partage confirmé, une seule transaction vérifie le
// stock et crédite les destinataires. Le callback peut être rejoué par Firestore :
// pas d’effet de bord, les documents retournés sont des mises à jour partielles.
export async function transferVttLoot(characterIds, prepare) {
  const lootPath = _colPath('vtt');
  const characterPath = _colPath('characters');
  const lootRef = doc(db, lootPath, 'loot');
  const refs = [...new Set(characterIds)].map(id => doc(db, characterPath, id));
  if (!refs.length) return null;
  return _trackWrite(`${lootPath}/loot`, async () => {
    try {
      const transfer = await runTransaction(db, async tx => {
        const stock = await tx.get(lootRef);
        if (!stock.exists()) return null;
        const sheets = await Promise.all(refs.map(ref => tx.get(ref)));
        if (sheets.some(s => !s.exists())) return null;
        const data = prepare(stock.data(), new Map(sheets.map(s => [s.id, s.data()])));
        if (!data) return null;
        tx.update(lootRef, data.loot);
        for (const ref of refs) tx.update(ref, data.characters.get(ref.id));
        return data;
      });
      if (transfer) {
        _cachePatchUpdate(lootPath, 'loot', transfer.loot);
        for (const [id, patch] of transfer.characters) _cachePatchUpdate(characterPath, id, patch);
      }
      return transfer;
    } catch (e) {
      _handleFirestoreError(e, `transferVttLoot(${lootPath}/loot)`, { silent:true });
      throw e;
    }
  });
}

// Met a jour plusieurs documents dans un seul commit Firestore. Soit toutes
// les ecritures passent, soit aucune (transferts d'inventaire/or notamment).
export async function batchUpdateInCol(updates = []) {
  if (!Array.isArray(updates) || !updates.length) return;
  const resolved = updates.map(({ col, id, data }) => ({
    path: _colPath(col),
    id,
    data,
  }));
  return _trackWrite(`${resolved.length} documents`, async () => {
    try {
      const batch = writeBatch(db);
      resolved.forEach(({ path, id, data }) => batch.update(doc(db, path, id), data));
      await batch.commit();
      resolved.forEach(({ path, id, data }) => _cachePatchUpdate(path, id, data));
    } catch (e) {
      const targets = resolved.map(({ path, id }) => `${path}/${id}`).join(', ');
      _handleFirestoreError(e, `batchUpdateInCol(${targets})`);
      throw e;
    }
  });
}

// Le MJ pose le même état sur plusieurs pions. L'annulation vise uniquement
// l'objet posé (auteur et instant compris), jamais une copie de l'ancien tableau.
export function batchTokenCondition(ids, condition, remove = false) {
  const conditions = remove ? arrayRemove(condition) : arrayUnion(condition);
  return batchUpdateInCol(ids.map(id => ({ col:'vttTokens', id, data:{ conditions } })));
}

// Le document à lire est distinct du catalogue public. Un seul commit empêche
// une création partielle suivie d’un doublon si la sauvegarde du texte échoue.
export async function saveShopArticleAndText(itemId, data, content) {
  const path = _colPath('shop');
  const textPath = _colPath('shopContent');
  const id = itemId || randomId();
  const article = itemId ? data : { ...data, createdAt: new Date().toISOString() };
  return _trackWrite('Article et texte à lire', async () => {
    const batch = writeBatch(db);
    const ref = doc(db, path, id);
    const textRef = doc(db, textPath, id);
    if (itemId) batch.update(ref, article);
    else batch.set(ref, article);
    if (content) batch.set(textRef, content, { merge: true });
    else batch.delete(textRef);
    await batch.commit();
    if (itemId) _cachePatchUpdate(path, id, article);
    else _cachePatchAdd(path, { ...article, id });
    if (content) _cachePatchSave(textPath, id, content);
    else _cachePatchDelete(textPath, id);
    return id;
  });
}

// Enregistre plusieurs documents avec merge dans un même commit. Contrairement
// à batchUpdateInCol, la cible peut ne pas encore exister (documents de réglage
// initialisés au premier enregistrement, par exemple world/dice_skills).
export async function batchSaveInCol(updates = [], { label = '' } = {}) {
  if (!Array.isArray(updates) || !updates.length) return;
  const resolved = updates.map(({ col, id, data }) => ({
    path: _colPath(col),
    id,
    data,
  }));
  return _trackWrite(`${resolved.length} documents`, async () => {
    try {
      const batch = writeBatch(db);
      resolved.forEach(({ path, id, data }) => batch.set(doc(db, path, id), data, { merge: true }));
      await batch.commit();
      resolved.forEach(({ path, id, data }) => _cachePatchSave(path, id, data));
    } catch (e) {
      const context = label || `batchSaveInCol(${resolved.map(({ path, id }) => `${path}/${id}`).join(', ')})`;
      _handleFirestoreError(e, context);
      throw e;
    }
  });
}

// Remplace plusieurs documents dans un même commit. Utile pour les projections
// publiques qui doivent retirer les anciens champs secrets, donc sans merge.
export async function batchReplaceInCol(updates = []) {
  if (!Array.isArray(updates) || !updates.length) return;
  const resolved = updates.map(({ col, id, data }) => ({
    path: _colPath(col),
    id,
    data,
  }));
  return _trackWrite(`${resolved.length} documents`, async () => {
    try {
      const batch = writeBatch(db);
      resolved.forEach(({ path, id, data }) => batch.set(doc(db, path, id), data));
      await batch.commit();
      resolved.forEach(({ path, id, data }) => _cachePatchReplace(path, id, data));
    } catch (e) {
      const targets = resolved.map(({ path, id }) => `${path}/${id}`).join(', ');
      _handleFirestoreError(e, `batchReplaceInCol(${targets})`);
      throw e;
    }
  });
}

export async function deleteFromCol(col, id) {
  const path = _colPath(col);
  return _trackWrite(`${path}/${id}`, async () => {
    try {
      await deleteDoc(doc(db, path, id));
      _cachePatchDelete(path, id);
    } catch (e) {
      _handleFirestoreError(e, `deleteFromCol(${path}/${id})`);
      throw e;
    }
  });
}

// Pour une suppression ou réparation confirmée : ne jamais confondre un résultat
// vide avec un cache hors ligne ou une lecture refusée.
export async function readAdventureCleanupRecords(adventureId, col, { id, filter } = {}) {
  const path = `adventures/${adventureId}/${col}`;
  if (id) {
    const snapshot = await getDoc(doc(db, path, id));
    if (snapshot.metadata.fromCache) throw new Error('Connexion requise pour vérifier les données liées.');
    if (snapshot.metadata.hasPendingWrites) throw new Error('Attends la fin des enregistrements avant de réessayer.');
    return snapshot.exists() ? snapshot.data() : null;
  }
  const ref = collection(db, path);
  const snapshot = await getDocsFromServer(filter ? query(ref, where(...filter)) : ref);
  if (snapshot.docs.some(record => record.metadata.hasPendingWrites)) throw new Error('Attends la fin des enregistrements avant de réessayer.');
  return snapshot.docs.map(record => ({ ...record.data(), id: record.id }));
}

export const cleanupDeleteField = () => deleteField();

// Lecture uniquement à la demande de restauration. Le test d'absence et
// l'écriture se font dans la même transaction, y compris si deux onglets
// essaient de restaurer la même fiche.
export async function restoreAdventureRecords(adventureId, uid, tasks, changeFor) {
  const check = () => {
    if (!adventureId || _adventureId !== adventureId || !uid || STATE.user?.uid !== uid) {
      throw new Error('Le compte ou l’aventure active a changé.');
    }
  };
  check();
  if (!tasks?.length || tasks.length > 500) throw new Error('Lot de restauration incorrect.');
  const refs = tasks.map(({col,id}) => {
    if (!/^[a-zA-Z_]+$/.test(col) || typeof id !== 'string' || !id || id.includes('/')) throw new Error('Référence invalide.');
    return doc(db, `adventures/${adventureId}/${col}`, id);
  });
  return _trackWrite('Restauration', async () => {
    const changes = await runTransaction(db, async tx => {
      check();
      const docs = await Promise.all(refs.map(ref => tx.get(ref)));
      check();
      const updates = docs.map((snap,i) => changeFor(
        _reviveTimestamps(tasks[i]), snap.exists() ? snap.data() : null, i, deleteField(),
      ));
      if (!updates[0]) throw new Error('Impossible de restaurer cette fiche.');
      updates.forEach((op,i) => {
        if (!op) return;
        if (op.type === 'create' && !docs[i].exists()) tx.set(refs[i],op.data);
        else if (op.type === 'update' && docs[i].exists()) tx.update(refs[i],op.data);
        else throw new Error('Restauration interrompue : les données ont changé.');
      });
      return updates;
    });
    changes.forEach((op,i) => {
      if (!op) return;
      const {col,id} = tasks[i], path = `adventures/${adventureId}/${col}`;
      if (op.type === 'create') _cachePatchReplace(path,id,op.data);
      else if (Object.keys(op.data).some(key => key.includes('.'))) _cacheForgetDoc(path,id);
      else _cachePatchUpdate(path,id,op.data);
    });
    return changes;
  });
}

// Un seul commit : aucun nettoyage de références ne peut aboutir si la
// suppression de la fiche (ou une autre écriture du lot) est refusée.
export async function commitAdventureCleanup(adventureId, changes, { label = 'Suppression du personnage' } = {}) {
  if (!adventureId || _adventureId !== adventureId) throw new Error('L’aventure active a changé.');
  return _commitAdventureCleanupBatch(adventureId, changes, label);
}

// Départ / suppression de compte : un joueur peut écrire les participants des
// quêtes dans son aventure, mais pas les missions story réservées au MJ.
export async function deleteAdventureCharactersAndQuestLinks(adventureId, characterIds) {
  const ids = [...new Set(characterIds)];
  if (!ids.length) return;
  if (!adventureId || ids.some(id => typeof id !== 'string' || !id || id.includes('/'))) throw new Error('Personnage ou aventure introuvable.');
  const quests = await readAdventureCleanupRecords(adventureId, 'quests');
  const changes = planQuestCharacterCleanup(ids, { quests });
  for (const id of ids) changes.push({ type: 'delete', col: 'characters', id });
  await _commitAdventureCleanupBatch(adventureId, changes, 'Suppression des personnages et de leurs groupes');
}

async function _commitAdventureCleanupBatch(adventureId, changes, label) {
  if (!changes.length) return;
  if (changes.length > 500) throw new Error('Trop de références pour un seul lot. Aucune donnée n’a été modifiée.');
  return _trackWrite(label, async () => {
    const batch = writeBatch(db);
    for (const { col, id, type, data } of changes) {
      const ref = doc(db, `adventures/${adventureId}/${col}`, id);
      if (type === 'delete') batch.delete(ref);
      else if (type === 'merge') batch.set(ref, data, { merge: true });
      else batch.update(ref, data);
    }
    await batch.commit();
    for (const { col, id, type, data } of changes) {
      const path = `adventures/${adventureId}/${col}`;
      if (type === 'delete') _cachePatchDelete(path, id);
      else if (col === 'stats' || col === 'vtt' || col === 'statsRollups') {
        // Les chemins imbriqués et FieldValue n'ont pas d'équivalent dans
        // le patch superficiel du cache. Les snapshots actifs restent maîtres.
        _afterWrite(path);
        _cache.delete(`${path}:all`);
        _cache.delete(`${path}:${id}`);
      } else if (type === 'merge') _cachePatchSave(path, id, data);
      else _cachePatchUpdate(path, id, data);
    }
  });
}

// Mutations explicites dans une aventure qui n'est pas forcément la table
// courante. Réservées aux parcours rares (gestion/suppression du compte) afin
// de ne jamais changer STATE.adventure juste pour viser une sous-collection.
export async function updateInAdventureCol(adventureId, col, id, data) {
  if (!adventureId || !col || !id) throw new Error('Cible aventure invalide');
  const path = `adventures/${adventureId}/${col}`;
  return _trackWrite(`${path}/${id}`, async () => {
    try {
      await updateDoc(doc(db, path, id), data);
      _cachePatchUpdate(path, id, data);
    } catch (e) {
      _handleFirestoreError(e, `updateInAdventureCol(${path}/${id})`);
      throw e;
    }
  });
}

export async function loadAdventureCollection(adventureId, col) {
  if (!adventureId || !col) return [];
  const path = `adventures/${adventureId}/${col}`;
  try {
    const snap = await getDocs(collection(db, path));
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  } catch (e) {
    _handleFirestoreError(e, `loadAdventureCollection(${path})`);
    throw e;
  }
}

export async function deleteFromAdventureCol(adventureId, col, id) {
  if (!adventureId || !col || !id) throw new Error('Cible aventure invalide');
  const path = `adventures/${adventureId}/${col}`;
  return _trackWrite(`${path}/${id}`, async () => {
    try {
      await deleteDoc(doc(db, path, id));
      _cachePatchDelete(path, id);
    } catch (e) {
      _handleFirestoreError(e, `deleteFromAdventureCol(${path}/${id})`);
      throw e;
    }
  });
}

// ── Spécifique personnages ─────────────────────
const _inventoryNormAttempted = new Set();
const _lacerationMigrAttempted = new Set();
const _relationsCompactAttempted = new Set();

// Personnages d'UNE aventure donnée (par id), sans toucher au scope courant.
// Filtre optionnel sur `uid`. Utilise l'index single-field AUTOMATIQUE sur `uid`
// (scope collection) + la règle characters existante (inAdventure) → aucun index
// ni règle spéciale à créer. Sert à agréger les persos cross-aventures (écran
// Compte). Échec (droits) → [].
export async function loadCharsForAdventure(adventureId, uid = null, { throwOnError = false } = {}) {
  if (!adventureId) return [];
  try {
    const col = collection(db, 'adventures', adventureId, 'characters');
    const snap = await getDocs(uid ? query(col, where('uid', '==', uid)) : col);
    return snap.docs.map(d => ({ id: d.id, ...d.data() }));
  } catch (e) {
    console.warn('[firestore] loadCharsForAdventure', adventureId, e?.code || e);
    if (throwOnError) throw e;
    return [];
  }
}

export async function loadChars(uid = null) {
  const path = _colPath('characters');

  // Source : live cache si dispo, sinon loadCollection (qui peut aussi
  // tomber sur du IndexedDB Firestore cache).
  let chars;
  const live = _liveCollections.get(path);
  if (live && !live.failed) {
    if (!live.firstReceived) await live.ready;
    chars = live.data;
  } else {
    chars = await loadCollection('characters');
  }

  if (uid) chars = chars.filter(c => c.uid === uid);

  // Migration silencieuse : convention "1 entrée = 1 unité" — split les qte>1
  // Idempotente : ne s'exécute que sur les inventaires non normalisés.
  try {
    const { normalizeInventaire, inventaireNeedsNorm } = await import('../shared/inventory-utils.js');
    for (const c of chars) {
      if (!inventaireNeedsNorm(c.inventaire)) continue;
      const normKey = `${path}:${c.id}`;
      if (_inventoryNormAttempted.has(normKey)) continue;
      _inventoryNormAttempted.add(normKey);
      const normalized = normalizeInventaire(c.inventaire);
      c.inventaire = normalized;
      // Fire-and-forget : si l'écriture échoue (droits), retentée au prochain pass.
      updateDoc(doc(db, path, c.id), { inventaire: normalized })
        .then(() => {
          _cachePatchUpdate(path, c.id, { inventaire: normalized });
          console.debug(`[inv] normalized ${c.nom || c.id} (${normalized.length} entries)`);
        })
        .catch(e => console.debug(`[inv] silent normalize failed for ${c.id}:`, e?.code));
    }
  } catch (e) { console.debug('[inv] norm utility load failed:', e); }

  // Migration silencieuse : rune Lacération → branche Lacération d'Affliction.
  // Idempotente : ne s'exécute que sur les decks contenant encore la rune.
  try {
    const { deckNeedsLacerationMigration, migrateDeckLaceration } = await import('../shared/spell-migrations.js');
    for (const c of chars) {
      if (!deckNeedsLacerationMigration(c.deck_sorts)) continue;
      const lacKey = `lac:${path}:${c.id}`;
      if (_lacerationMigrAttempted.has(lacKey)) continue;
      _lacerationMigrAttempted.add(lacKey);
      const { changed, deck } = migrateDeckLaceration(c.deck_sorts);
      if (!changed) continue;
      c.deck_sorts = deck;
      updateDoc(doc(db, path, c.id), { deck_sorts: deck })
        .then(() => {
          _cachePatchUpdate(path, c.id, { deck_sorts: deck });
          console.debug(`[lac] migrated Lacération→Affliction for ${c.nom || c.id}`);
        })
        .catch(e => console.debug(`[lac] silent migrate failed for ${c.id}:`, e?.code));
    }
  } catch (e) { console.debug('[lac] migration utility load failed:', e); }

  // Migration silencieuse : les relations liées à un PNJ ne recopient plus son
  // portrait base64 (≈ 50 Ko chacun → fiche > 1 Mio, toute écriture refusée).
  // Seule la copie est retirée : l'image reste sur la fiche PNJ.
  // Idempotente : ne s'exécute que sur les fiches qui portent encore ces copies.
  try {
    const { compactRelations, relationsNeedCompaction } = await import('../features/characters/relations-utils.js');
    for (const c of chars) {
      if (!relationsNeedCompaction(c.relations)) continue;
      const relKey = `rel:${path}:${c.id}`;
      if (_relationsCompactAttempted.has(relKey)) continue;
      _relationsCompactAttempted.add(relKey);
      const relations = compactRelations(c.relations);
      // La copie locale n'est allégée qu'une fois l'écriture acceptée. Un échec
      // passager est retenté au prochain loadChars ; un refus de droits (fiche
      // d'un autre joueur) ne l'est pas : le propriétaire ou le MJ s'en chargera.
      updateDoc(doc(db, path, c.id), { relations })
        .then(() => {
          c.relations = relations;
          _cachePatchUpdate(path, c.id, { relations });
          console.info(`[rel] relations allégées pour ${c.nom || c.id}`);
        })
        .catch(e => {
          if (e?.code !== 'permission-denied') _relationsCompactAttempted.delete(relKey);
          console.debug(`[rel] compactage refusé pour ${c.id}:`, e?.code);
        });
    }
  } catch (e) { console.debug('[rel] relations utility load failed:', e); }

  return chars;
}
