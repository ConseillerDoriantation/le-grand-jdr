// ══════════════════════════════════════════════════════════════════════════════
// Le point de navigation signale uniquement les nouveautés. Le mur et sa
// lecture sont communs à l’aventure ; les quêtes sont propres au Bastion
// choisi. On réutilise le document de lecture personnel et les données de
// session : ni requête de quêtes ni abonnement au fil pour afficher le point.

import { STATE } from '../core/state.js';
import { saveDoc, subscribeCollection, subscribeDoc } from '../data/firestore.js';
import { subscribeWhereEquals } from '../data/firestore-transactions.js';
import { isFeatureEnabled } from './features.js';
import { bastionWallSeenKey } from './bastion-wall.js';
import { bastionQuestList, bastionQuestVersion } from './bastion-quests.js';
import { lsJson } from './local-storage.js';
import { bastionRoomProjects } from './bastion-investments.js';
import { accessibleBastions, BASTION_DIRECTORY, bastionInvestmentScope, selectBastion } from './bastion-access.js';
import { plural } from './html.js';

let _lastActivityAt = 0;
let _recentNews = null;
let _unsubRead = null;
let _wallSeen = 0;
let _questSeen = {};
let _remoteRead = null;
let _unsubActivity = null;
let _unsubBastion = null;
let _unsubInvestments = null;
let _unsubDirectory = null;
let _directoryReady = false;
let _choices = [];
let _bastionId = '';
let _ready = false;
let _session = 0;
let _scope = 0;
let _bastion = null;
let _bastionError = ''; // code d'erreur de lecture du Bastion courant ('' = lu)
let _investments = [];

// Marque une nouvelle activité du mur (appelé à chaque publication / réponse).
export function touchBastionWallActivity(postedAt = Date.now()) {
  // Même date que le contenu : si le signal arrive après sa lecture, il ne
  // doit pas le faire apparaître une seconde fois. Ne jamais reculer pour
  // autant si l’horloge de l’auteur retarde.
  const now = Math.max(postedAt, _lastActivityAt + 1);
  // Notre propre message ne doit pas rallumer le point.
  if (!bastionWallHasUnread()) rememberBastionWallRead(now);
  _lastActivityAt = Math.max(_lastActivityAt, now);
  void saveDoc('bastionWall', 'meta', { lastActivityAt: now }, { silent: true });
  refreshBastionWallDot();
}

const wallKey = () => bastionWallSeenKey(STATE.adventure?.id, STATE.user?.uid);
const questKey = () => `bastion-quests-seen:${STATE.adventure?.id}:${STATE.user?.uid}:${_bastionId}`;

export function bastionWallSeenAt() {
  return Math.max(_wallSeen, Number(lsJson.get(wallKey())) || 0);
}

export function bastionWallReadThrough(activity = 0) {
  return Math.max(_lastActivityAt, bastionWallSeenAt(), Number(activity) || 0);
}

export function rememberBastionWallRead(at) {
  _wallSeen = Math.max(bastionWallSeenAt(), Number(at) || 0);
  lsJson.set(wallKey(), _wallSeen);
}

export function bastionWallHasUnread(seenAt = 0) {
  return _lastActivityAt > Math.max(bastionWallSeenAt(), Number(seenAt) || 0);
}

// En suivant un lien du tableau de bord vers une quête, réutiliser les
// publications déjà visibles sans abonner le registre au flux des messages.
export function rememberBastionNews(posts) {
  _recentNews = { at: Date.now(), activity: _lastActivityAt, posts: posts.slice(0, 4) };
}

export function recentBastionNews() {
  if (!_recentNews || _recentNews.activity < _lastActivityAt || Date.now() - _recentNews.at > 60000) return [];
  return _recentNews.posts;
}

export function bastionQuestState() {
  return bastionQuestList(_bastion, _questSeen, STATE.user?.uid);
}

function syncQuestReads() {
  if (!_bastionId || !_bastion) return;
  const remote = _remoteRead?.questReads?.[_bastionId];
  const local = lsJson.get(questKey(), {});
  const { active, past } = bastionQuestState();
  const next = Object.fromEntries([...active, ...past].map(({ id }) =>
    [id, Math.max(Number(remote?.[id]) || 0, Number(local?.[id]) || 0, Number(_questSeen[id]) || 0)]
  ).filter(([, version]) => version > 0));
  _questSeen = next;
  if (JSON.stringify(local) !== JSON.stringify(next)) lsJson.set(questKey(), next);
}

// Un clic = au plus une fusion sur le document de l’utilisateur. N'écrire que
// les versions effectivement consultées : deux appareils peuvent lire en parallèle.
export async function markBastionRead({ questId, all = false, wallAt = 0 } = {}) {
  const uid = STATE.user?.uid;
  if (!uid) return;
  const patch = {};
  const { active, unread } = bastionQuestState();
  const changes = active.filter(q => unread.has(q.id) && (all || q.id === questId));
  if (changes.length) {
    const versions = Object.fromEntries(changes.map(q => [q.id, bastionQuestVersion(q)]));
    _questSeen = { ..._questSeen, ...versions };
    lsJson.set(questKey(), _questSeen);
    patch.questReads = { [_bastionId]: versions };
  }
  if (all && (bastionWallHasUnread() || wallAt > bastionWallSeenAt())) {
    patch.seenAt = bastionWallReadThrough(wallAt);
    rememberBastionWallRead(patch.seenAt);
  }
  if (!Object.keys(patch).length) return;
  refreshBastionWallDot();
  await saveDoc('bastionWallReads', uid, { uid, ...patch, updatedAt: Date.now() }, { silent: true });
}

export function bastionSignalSnapshot() {
  return { bastion: _bastion, bastionId: _bastionId, error: _bastionError, investments: _investments, choices: _choices,
    directoryReady: _directoryReady, ready: _ready, projects: bastionRoomProjects(_bastion || {}, _investments) };
}

const choiceKey = () => `bastion:choice:${STATE.adventure?.id}:${STATE.user?.uid}`;

function scopeChanged() {
  refreshBastionWallDot();
  document.dispatchEvent(new CustomEvent('app:bastion-scope-changed'));
}

function setBastionScope(id) {
  if (id === _bastionId) {
    if (!id) _ready = true;
    scopeChanged();
    return;
  }
  const scope = ++_scope;
  _unsubBastion?.();
  _unsubInvestments?.();
  _unsubBastion = _unsubInvestments = null;
  _bastionId = id;
  _questSeen = {};
  _bastion = null;
  _bastionError = '';
  _investments = [];
  _ready = !id;
  scopeChanged();
  if (!id) return;
  // Échec de lecture ≠ Bastion absent : sans cette distinction, un Bastion
  // « main » illisible s'affichait vide (période 1) et une action MJ pouvait
  // l'enregistrer par-dessus le vrai. Une coupure passagère se reprend seule.
  _unsubBastion = subscribeDoc('bastion', id, data => {
    if (scope !== _scope) return;
    _bastion = data || null;
    syncQuestReads();
    _bastionError = '';
    _ready = true;
    scopeChanged();
  }, { silent: true, onError: (error, { retrying }) => {
    if (scope !== _scope) return;
    console.warn(`[bastion] lecture de ${id} impossible`, error?.code || error);
    if (_bastion && retrying) return; // la dernière version reçue reste affichée
    _bastion = null;
    _bastionError = error?.code || 'unknown';
    _ready = true;
    scopeChanged();
  } });
  const { col, fields } = bastionInvestmentScope(id);
  const onInvestments = data => {
    if (scope !== _scope) return;
    _investments = data || [];
    scopeChanged();
  };
  _unsubInvestments = fields.bastionId
    ? subscribeWhereEquals(col, fields, { max: null }, onInvestments, { onUnavailable: () => onInvestments([]) })
    : subscribeCollection(col, onInvestments);
}

export function updateBastionDirectory(directory) {
  _directoryReady = true;
  const uid = STATE.user?.uid;
  _choices = accessibleBastions(directory, uid, STATE.isAdmin);
  let preferred = '';
  try { preferred = localStorage.getItem(choiceKey()) || ''; } catch { /* privé */ }
  setBastionScope(selectBastion(_choices, uid, preferred, STATE.isAdmin));
}

export function chooseBastion(id) {
  if (!_choices.some(choice => choice.id === id)) return false;
  try { localStorage.setItem(choiceKey(), id); } catch { /* privé */ }
  setBastionScope(id);
  return true;
}

export function waitForBastionScope() {
  if (_ready) return Promise.resolve(bastionSignalSnapshot());
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timer);
      document.removeEventListener('app:bastion-scope-changed', changed);
      resolve(bastionSignalSnapshot());
    };
    const changed = () => { if (_ready) finish(); };
    const timer = setTimeout(finish, 2500);
    document.addEventListener('app:bastion-scope-changed', changed);
  });
}

// Affiche/masque la pastille sur les entrées de navigation « Bastion ».
export function refreshBastionWallDot() {
  const count = bastionQuestState().unread.size;
  const quests = count ? plural(count, 'quête', 'quêtes') : '';
  const wall = bastionWallHasUnread();
  const name = _choices.length > 1 && (_bastion?.nom || _choices.find(c => c.id === _bastionId)?.name);
  const label = [
    count ? plural(count, 'quête à lire', 'quêtes à lire') + (name ? ' · ' + name : '') : '',
    wall ? 'Nouveautés sur le mur' : '',
  ].filter(Boolean).join(' · ');
  document.querySelectorAll('.bastion-nav-dot').forEach(el => {
    el.hidden = !label;
    el.title = label;
    el.setAttribute('data-quests', quests);
    el.setAttribute('data-count', count ? String(count) : '');
    el.setAttribute('data-wall', String(wall));
    el.setAttribute('aria-label', label);
  });
  document.dispatchEvent(new CustomEvent('app:bastion-signal-changed'));
}

// Abonnement au doc d'activité pour toute la session, ré-armé à chaque
// changement d'aventure. Il passe par subscribeDoc (doc session-live, cf.
// _LAZY_SESSION_DOCS de firestore.js) et NON par watchDoc : realtime.js coupe
// ses abonnements à chaque navigation, ce qui figeait la pastille dès le premier
// changement de page. Bastion désactivé → aucun abonnement (pastille masquée,
// pas de lecture refusée facturée).
export function initBastionWallSignal() {
  const session = ++_session;
  ++_scope;
  _unsubActivity?.();
  _unsubRead?.();
  _unsubRead = null;
  _remoteRead = null;
  _recentNews = null;
  _wallSeen = 0;
  _questSeen = {};
  _unsubBastion?.();
  _unsubInvestments?.();
  _unsubDirectory?.();
  _unsubActivity = null;
  _unsubBastion = null;
  _unsubInvestments = null;
  _unsubDirectory = null;
  _lastActivityAt = 0;
  _bastion = null;
  _bastionError = '';
  _investments = [];
  _directoryReady = false;
  _choices = [];
  _bastionId = '';
  _ready = !isFeatureEnabled('bastion');
  scopeChanged();
  if (!isFeatureEnabled('bastion')) return;
  _unsubActivity = subscribeDoc('bastionWall', 'meta', (data) => {
    if (session !== _session) return;
    _lastActivityAt = Math.max(_lastActivityAt, Number(data?.lastActivityAt) || 0);
    refreshBastionWallDot();
  }, { silent: true });
  // Ce document personnel est déjà partagé par le tableau de bord, les
  // notifications et le mur (session-live). Pas de nouvelle collection.
  if (STATE.user?.uid) _unsubRead = subscribeDoc('bastionWallReads', STATE.user.uid, data => {
    if (session !== _session) return;
    _remoteRead = data;
    if (data?.seenAt > bastionWallSeenAt()) rememberBastionWallRead(data.seenAt);
    syncQuestReads();
    refreshBastionWallDot();
  }, { silent: true });
  _unsubDirectory = subscribeDoc(BASTION_DIRECTORY.col, BASTION_DIRECTORY.id, directory => {
    if (session === _session) updateBastionDirectory(directory);
  }, { silent: true, serverConfirmed: true });
}
