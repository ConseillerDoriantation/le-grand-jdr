// Diagnostic local des accès Firestore. Aucun compteur n'est envoyé en base :
// l'outil sert uniquement à repérer, pendant une session, une collection qui
// relit ou réécrit anormalement beaucoup de documents.
import { lsJson } from './local-storage.js';

let _startedAt = Date.now();
// Lectures réseau ventilées en 3 sources (reads = initial + live + oneShot) :
//  - initialListenerReads : remplissage d'un abonnement à son ouverture ;
//  - liveListenerReads    : changements reçus en direct par un abonnement ouvert ;
//  - oneShotReads         : lectures ponctuelles (getDoc/getDocs, transactions).
const _totals = { reads: 0, writes: 0, cacheReads: 0, initialListenerReads: 0, liveListenerReads: 0, oneShotReads: 0, listenerSnapshots: 0 };
const _paths = new Map();
// Écran affiché lors de la réception, pas nécessairement celui qui a ouvert
// le flux (ex. présence et notifications). Ne jamais mémoriser l'id de fiche.
const _pageReads = new Map();
function _recordPage(path, count, source) {
  const page = globalThis.location?.hash?.match(/^#\/?([a-zA-Z0-9_-]+)/)?.[1] || 'ouverture';
  const collection = metricCollectionName(path);
  const key = page + ':' + collection;
  let row = _pageReads.get(key);
  if (!row) {
    row = { page, collection, reads: 0, initialReads: 0, liveReads: 0, oneShotReads: 0 };
    _pageReads.set(key, row);
  }
  row.reads += count;
  row[source] += count;
}
// Écritures ventilées par « forme » : collection + type d'opération + champs
// touchés (ex. vttTokens · update col,row). Repère l'ACTION qui coûte : chaque
// écriture d'un doc abonné est relue par chaque client connecté.
const _writeShapes = new Map();
let _lastBurstWarningAt = 0;
const _recent = [];

function _bucket(path = 'inconnu') {
  const key = String(path || 'inconnu');
  if (!_paths.has(key)) _paths.set(key, { reads: 0, writes: 0, cacheReads: 0, initialReads: 0, liveReads: 0, oneShotReads: 0, snapshots: 0 });
  return _paths.get(key);
}

function _remember(kind, path, count) {
  const now = Date.now();
  _recent.push({ kind, path, count, at: now });
  while (_recent.length && _recent[0].at < now - 60_000) _recent.shift();
  const lastMinute = _recent.reduce((sum, entry) => sum + entry.count, 0);
  if (lastMinute >= 500 && now - _lastBurstWarningAt > 60_000) {
    _lastBurstWarningAt = now;
    console.warn(`[firebase] activité élevée : ~${lastMinute} opérations observées sur la dernière minute.`, firestoreMetricsSnapshot());
  }
}

export function recordFirestoreRead(path, count = 1, { cache = false, listener = false, initial = false } = {}) {
  const safeCount = Math.max(0, Math.trunc(Number(count) || 0));
  if (!safeCount) return;
  const bucket = _bucket(path);
  if (cache) {
    _totals.cacheReads += safeCount;
    bucket.cacheReads += safeCount;
    return;
  }
  _totals.reads += safeCount;
  bucket.reads += safeCount;
  if (listener) {
    _totals.listenerSnapshots += 1;
    bucket.snapshots += 1;
  }
  // Trois sources exclusives : `initial` n'a de sens que pour un abonnement.
  const isInitial = listener && initial;
  _recordPage(path, safeCount, !listener ? 'oneShotReads' : isInitial ? 'initialReads' : 'liveReads');
  if (!listener) {
    _totals.oneShotReads += safeCount;
    bucket.oneShotReads += safeCount;
  } else if (!isInitial) {
    _totals.liveListenerReads += safeCount;
    bucket.liveReads += safeCount;
  }
  if (isInitial) {
    _totals.initialListenerReads += safeCount;
    bucket.initialReads += safeCount;
  } else {
    // Le premier remplissage serveur d'un listener peut légitimement charger
    // plusieurs centaines de documents à l'entrée du VTT. Il reste comptabilisé
    // dans `reads`, mais ne doit pas être diagnostiqué comme une boucle active.
    _remember('read', path, safeCount);
  }
}

const SHAPE_MAX_FIELDS = 6;

// Forme d'une écriture à partir des arguments du SDK. kind : set | merge | update |
// add | delete. update accepte un objet ou des paires (champ, valeur, champ, valeur…).
export function writeShape(kind, data, ...rest) {
  let fields = [];
  if (kind === 'update' && typeof data === 'string') {
    fields = [data, ...rest.filter((_, i) => i % 2 === 1)].map(String);
  } else if (data && typeof data === 'object' && kind !== 'delete') {
    fields = Object.keys(data);
  }
  fields = [...new Set(fields)].sort();
  const shown = fields.slice(0, SHAPE_MAX_FIELDS).join(',');
  const more = fields.length > SHAPE_MAX_FIELDS ? `,+${fields.length - SHAPE_MAX_FIELDS}` : '';
  return shown ? `${kind} ${shown}${more}` : kind;
}

export function recordFirestoreWrite(path, count = 1, shape = '') {
  const safeCount = Math.max(0, Math.trunc(Number(count) || 0));
  if (!safeCount) return;
  _totals.writes += safeCount;
  _bucket(path).writes += safeCount;
  const collection = metricCollectionName(path);
  const key = `${collection}|${shape || '?'}`;
  const entry = _writeShapes.get(key) || { collection, shape: shape || '?', writes: 0 };
  entry.writes += safeCount;
  _writeShapes.set(key, entry);
  _remember('write', path, safeCount);
}

// Nom de la collection d'un chemin Firestore (segments alternés collection/doc) :
// 'adventures/a/vttTokens/t1' → 'vttTokens', 'adventures/a/vttTokens' → 'vttTokens'.
export function metricCollectionName(path = '') {
  const segments = String(path || '').split('/').filter(Boolean);
  if (!segments.length) return 'inconnu';
  return segments[segments.length % 2 === 0 ? segments.length - 2 : segments.length - 1];
}

export function firestoreMetricsSnapshot() {
  const byPath = [..._paths.entries()]
    .map(([path, values]) => ({ path, ...values, total: values.reads + values.writes }))
    .sort((a, b) => b.total - a.total || a.path.localeCompare(b.path));
  // Vue agrégée : les écritures sont ventilées par document (1 ligne/token…),
  // ce regroupement montre directement quelle collection consomme le quota.
  const collections = new Map();
  for (const row of byPath) {
    const name = metricCollectionName(row.path);
    const acc = collections.get(name) || { collection: name, reads: 0, initialReads: 0, liveReads: 0, oneShotReads: 0, writes: 0, cacheReads: 0, docs: 0 };
    acc.reads += row.reads;
    acc.initialReads += row.initialReads;
    acc.liveReads += row.liveReads;
    acc.oneShotReads += row.oneShotReads;
    acc.writes += row.writes;
    acc.cacheReads += row.cacheReads;
    acc.docs += 1;
    collections.set(name, acc);
  }
  const byCollection = [...collections.values()]
    .sort((a, b) => (b.writes - a.writes) || (b.reads - a.reads) || a.collection.localeCompare(b.collection));
  const byWrite = [..._writeShapes.values()]
    .map(entry => ({ ...entry }))
    .sort((a, b) => (b.writes - a.writes) || a.collection.localeCompare(b.collection) || a.shape.localeCompare(b.shape));
  const pageSources = [..._pageReads.values()].map(row => ({ ...row })).sort((a, b) => b.reads - a.reads);
  const byPage = [];
  for (const { page, collection, reads, initialReads, liveReads, oneShotReads } of pageSources) {
    let total = byPage.find(row => row.page === page);
    if (!total) {
      total = { page, reads: 0, initialReads: 0, liveReads: 0, oneShotReads: 0, primary: collection };
      byPage.push(total);
    }
    total.reads += reads;
    total.initialReads += initialReads;
    total.liveReads += liveReads;
    total.oneShotReads += oneShotReads;
  }
  byPage.sort((a, b) => b.reads - a.reads);
  return {
    startedAt: new Date(_startedAt).toISOString(),
    elapsedMinutes: Math.max(0, Math.round((Date.now() - _startedAt) / 6000) / 10),
    ..._totals,
    lastMinute: _recent.reduce((sum, entry) => sum + entry.count, 0),
    byCollection,
    byPath,
    byPage, pageSources,
    byWrite,
    note: 'Estimation client : la console Firebase reste la source de facturation officielle.',
  };
}

export function resetFirestoreMetrics() {
  _startedAt = Date.now();
  _savedTotal = -1;
  _totals.reads = 0;
  _totals.writes = 0;
  _totals.cacheReads = 0;
  _totals.initialListenerReads = 0;
  _totals.liveListenerReads = 0;
  _totals.oneShotReads = 0;
  _totals.listenerSnapshots = 0;
  _paths.clear();
  _pageReads.clear();
  _writeShapes.clear();
  _recent.length = 0;
}

// ── Historique local des séances (0 lecture / 0 écriture Firestore) ───────────
// Un chargement de page = une entrée, mise à jour en place dans le localStorage
// de CE navigateur (10 dernières). But : mesurer une vraie séance sans taper de
// commande pendant le jeu, puis la relire après coup avec firebaseUsage.history().
const HISTORY_KEY = 'firebaseUsage.history';
const HISTORY_MAX = 10;
const HISTORY_TOP = 30;   // assez pour qu'une collection active en combat ne soit pas masquée
const HISTORY_TOP_WRITES = 20;
let _savedTotal = -1;

// Résumé compact d'un instantané : totaux + collections les plus lues.
// initialReads = remplissage des abonnements à l'ouverture (entrée VTT, rechargement) ;
// liveReads    = changements reçus en direct (fan-out des écritures des autres) ;
// oneShotReads = lectures ponctuelles (ouverture d'un écran sans abonnement, transactions).
export function usageHistoryEntry(snapshot = firestoreMetricsSnapshot(), now = Date.now()) {
  const top = [...snapshot.byCollection]
    .sort((a, b) => (b.reads - a.reads) || (b.writes - a.writes))
    .slice(0, HISTORY_TOP)
    .map(({ collection, reads, initialReads = 0, liveReads = 0, oneShotReads = 0, writes }) => ({ collection, reads, initialReads, liveReads, oneShotReads, writes }));
  return {
    startedAt: snapshot.startedAt,
    endedAt: new Date(now).toISOString(),
    minutes: snapshot.elapsedMinutes,
    reads: snapshot.reads,
    initialReads: snapshot.initialListenerReads,
    liveReads: snapshot.liveListenerReads || 0,
    oneShotReads: snapshot.oneShotReads || 0,
    writes: snapshot.writes,
    top,
    pages: snapshot.byPage || [],
    topWrites: (snapshot.byWrite || []).slice(0, HISTORY_TOP_WRITES),
  };
}

// La séance à analyser = le chargement conservé (10 derniers) qui compte le plus
// d'opérations (lectures + écritures) sur les `hours` dernières heures.
// Robuste à un rechargement APRÈS la partie (history(-1) renverrait alors le
// nouveau chargement, presque vide). Limite : une partie coupée par un
// rechargement donne 2 chargements, seul le plus gros est retenu.
export function pickSessionEntry(history, now = Date.now(), hours = 24) {
  const since = now - hours * 3_600_000;
  const ops = e => (Number(e.reads) || 0) + (Number(e.writes) || 0);
  return (Array.isArray(history) ? history : [])
    .filter(e => { const t = Date.parse(e?.endedAt); return t >= since && t <= now; })   // fin dans le futur (horloge reculée) : ignorée
    .reduce((best, e) => (!best || ops(e) > ops(best) ? e : best), null);
}

// Remplace l'entrée de la même séance (même `startedAt`), garde les `max` dernières.
export function mergeUsageHistory(history, entry, max = HISTORY_MAX) {
  const list = Array.isArray(history) ? history.filter(e => e && e.startedAt !== entry.startedAt) : [];
  list.push(entry);
  return list.slice(-max);
}

let _saveFailing = false;
function _saveHistory() {
  const total = _totals.reads + _totals.writes;
  if (!total || total === _savedTotal) return true;
  const ok = lsJson.set(HISTORY_KEY, mergeUsageHistory(lsJson.get(HISTORY_KEY, []), usageHistoryEntry()));
  if (ok) _savedTotal = total;   // sinon : nouvel essai à la prochaine sauvegarde
  // Un avertissement par série d'échecs, y compris en arrière-plan.
  if (!ok && !_saveFailing) console.warn('[firebase] historique de séance non sauvegardé (stockage local refusé ou plein).');
  _saveFailing = !ok;
  return ok;
}

if (typeof window !== 'undefined') {
  // Usage console : firebaseUsage(), firebaseUsage.print() (par collection),
  // firebaseUsage.printDocs() (par document), firebaseUsage.reset(),
  // firebaseUsage.history() (séances passées) / history(-1) (détail de la dernière).
  const api = () => firestoreMetricsSnapshot();
  api.reset = resetFirestoreMetrics;
  api.print = () => console.table(firestoreMetricsSnapshot().byCollection);
  api.printDocs = () => console.table(firestoreMetricsSnapshot().byPath);
  // par écran, hors cache : firebaseUsage.parcours('vtt') pour le détail.
  api.parcours = page => {
    const { byPage, pageSources } = firestoreMetricsSnapshot();
    const rows = page ? pageSources.filter(row => row.page === page) : byPage;
    console.table(rows);
    return rows;
  };
  // printWrites() : écritures par action (collection + champs modifiés).
  api.printWrites = () => console.table(firestoreMetricsSnapshot().byWrite);
  // history() : tous les chargements gardés (la colonne `actuel` marque celui-ci).
  // history(i) : détail d'un chargement (-1 = le plus récent, souvent l'actuel).
  api.history = (index) => {
    _saveHistory();
    const list = lsJson.get(HISTORY_KEY, []);
    const current = new Date(_startedAt).toISOString();
    if (index == null) { console.table(list.map(({ top, pages, topWrites, ...row }) => ({ ...row, actuel: row.startedAt === current }))); return list; }
    const entry = list.at(index);
    if (entry) { if (entry.pages?.length) console.table(entry.pages); console.table(entry.top); if (entry.topWrites?.length) console.table(entry.topWrites); }
    return entry;
  };
  // seance() : la séance à analyser après une partie (voir pickSessionEntry).
  api.seance = () => {
    _saveHistory();
    const entry = pickSessionEntry(lsJson.get(HISTORY_KEY, []));
    if (!entry) { console.info('[firebase] aucune séance enregistrée dans les dernières 24 h.'); return null; }
    console.info(`[firebase] séance du ${new Date(entry.startedAt).toLocaleString('fr-FR')} · ${entry.minutes} min · ${entry.reads} lectures (ouverture ${entry.initialReads}, direct ${entry.liveReads ?? '?'}, ponctuelles ${entry.oneShotReads ?? '?'}) · ${entry.writes} écritures`);
    console.table(entry.top);
    if (entry.topWrites?.length) console.table(entry.topWrites);
    return entry;
  };
  api.clearHistory = () => { lsJson.remove(HISTORY_KEY); _savedTotal = -1; };
  window.firebaseUsage = api;
  // Sauvegarde : chaque minute onglet visible, et à la mise en arrière-plan / fermeture.
  setInterval(() => { if (!document.hidden) _saveHistory(); }, 60_000);   // ne fait rien onglet masqué
  document.addEventListener('visibilitychange', () => { if (document.hidden) _saveHistory(); });
  window.addEventListener('pagehide', _saveHistory);
}
