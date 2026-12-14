// ══════════════════════════════════════════════════════════════════════════════
// SIGNAL « Mur du Bastion » — pastille de non-lus sur la navigation
//
// Problème : les joueurs vont peu sur la page Bastion, donc les publications du
// mur passent inaperçues. Solution légère : une pastille (point) sur l'entrée
// « Bastion » de la navigation, visible sur TOUTES les pages, tant qu'il y a de
// l'activité plus récente que la dernière visite du mur.
//
// Quota : un seul doc `bastionWall/meta.lastActivityAt` (1 écriture par
// publication/réponse) + 1 abonnement session-live. La comparaison « vu » se fait
// en local (bastionWallSeenKey), remise à zéro par _wallMarkSeen quand le joueur
// ouvre le Mur.
// ══════════════════════════════════════════════════════════════════════════════

import { STATE } from '../core/state.js';
import { saveDoc, subscribeCollection, subscribeDoc } from '../data/firestore.js';
import { subscribeWhereEquals } from '../data/firestore-transactions.js';
import { isFeatureEnabled } from './features.js';
import { bastionWallSeenKey } from './bastion-wall.js';
import { bastionRoomProjects } from './bastion-investments.js';
import { accessibleBastions, BASTION_DIRECTORY, bastionInvestmentScope, selectBastion } from './bastion-access.js';
import { plural } from './html.js';

let _lastActivityAt = 0;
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
export function touchBastionWallActivity() {
  const now = Date.now();
  _lastActivityAt = Math.max(_lastActivityAt, now);
  void saveDoc('bastionWall', 'meta', { lastActivityAt: now }, { silent: true });
  refreshBastionWallDot();
}

function _seenAt() {
  try { return Number(localStorage.getItem(bastionWallSeenKey(STATE.adventure?.id, STATE.user?.uid))) || 0; }
  catch { return 0; }
}

export function bastionWallHasUnread(seenAt = 0) {
  return _lastActivityAt > Math.max(_seenAt(), Number(seenAt) || 0);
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
  const has = bastionWallHasUnread();
  document.querySelectorAll('.bastion-nav-dot').forEach((el) => { el.hidden = !has; });
  const count = bastionRoomProjects(_bastion || {}, _investments).length;
  document.querySelectorAll('.bastion-nav-count').forEach((el) => {
    el.textContent = String(count);
    el.hidden = has || count < 1;
    el.setAttribute('aria-label', `${plural(count, 'chantier')} ouvert${count > 1 ? 's' : ''}`);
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
    _lastActivityAt = Number(data?.lastActivityAt) || 0;
    refreshBastionWallDot();
  }, { silent: true });
  _unsubDirectory = subscribeDoc(BASTION_DIRECTORY.col, BASTION_DIRECTORY.id, directory => {
    if (session === _session) updateBastionDirectory(directory);
  }, { silent: true, serverConfirmed: true });
}
