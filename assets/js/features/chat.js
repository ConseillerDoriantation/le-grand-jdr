// ══════════════════════════════════════════════════════════════════════════════
// CHAT.JS — Chat flottant de l'aventure (style Messenger)
// ✓ Bulle flottante en bas à droite, sur toutes les pages
// ✓ Conversation « Aventure » (tous les membres) + discussions de GROUPE
//   (sous-ensemble de membres choisis) — temps réel
// ✓ Badge de non-lus (par conversation, doc chatReads/{uid} = map convoId→millis)
// ✓ Quota : 1 onSnapshot messages Aventure + 1 onSnapshot de MES groupes
//   (metadata) pour la session ; les messages d'un GROUPE ne sont écoutés que
//   quand il est ouvert. Écriture d'état de lecture ~à l'ouverture/fermeture.
//
// Données (scope aventure) :
//   adventures/{advId}/chatMessages/{id} : { convoId, text, senderId, senderName, at,
//                                            editedAt?, deleted?, reactions?:{uid:emoji} }
//   adventures/{advId}/chatConvos/{id}   : { type:'group'|'dm', name, members[], createdBy,
//                                            lastText, lastSenderName, lastSenderId, lastAt }
//     · DM : id déterministe `dm_<uidA>_<uidB>` (1 par paire), name vide (affiche l'autre).
//   adventures/{advId}/chatReads/{uid}   : { [convoId]: millis }
//
// Fonctions : chat d'aventure + groupes + DM 1-à-1 · édition/suppression de ses
// messages · réactions emoji · gestion de groupe (renommer / membres / quitter /
// supprimer). Edit/delete/réactions/gestion nécessitent les règles Firestore MAJ.
// ══════════════════════════════════════════════════════════════════════════════
import {
  watchMyConvos, watchConvoMessages, watchTyping, watchChatReadsOf,
  loadChatReads, loadChatImage, loadUserProfile,
  sendChatMessage, sendChatImageMessage, editChatMessage, setChatReaction, deleteChatMessage, deleteChatImage,
  createGroupConvo, createDmConvo, updateConvo, bumpConvoPreview, deleteConvo,
  saveChatRead, writeTyping, saveMemberProfiles,
} from '../data/chat-repo.js';
import { getCurrentAdventureId, getDocData, subscribeCollection } from '../data/firestore.js';
import { PRESENCE_TTL_MS } from '../shared/presence-ttl.js';
import { STATE } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { showNotif, fireOsNotification } from '../shared/notifications.js';
import { isNotifPaused, resolveChannel } from '../shared/notification-prefs.js';
import { confirmModal } from '../shared/modal.js';
import { avatarSrcOf } from '../shared/avatar.js';
import { uploadJpeg } from '../shared/image-upload.js';
import {
  linkify, applyEmotes, applyMentions, mentionsToTokens, dayLabel, calendarDaysAgo, rollDice, rollCardHtml,
} from './chat/chat-format.js';
import { _esc, plural } from '../shared/html.js';
import { CHAT_REACTIONS as REACTIONS, EMOJI_CATEGORIES as EMOJI_CATS } from '../shared/emoji-catalog.js';
import { normalizeEmoteCatalog } from '../shared/emote-admin.js';
import { formatClock } from '../shared/format.js';
import { createMessageThread } from './chat/chat-thread.js';

const ADV = 'adventure';   // id de la conversation d'aventure
const HISTORY = 40;
let _uid = null, _open = false, _view = 'convo';
let _openId = null;                                // conv ouverte (ADV | convoId)
let _editingId = null;                             // message en cours d'édition (id) | null
let _replyTo = null;                               // message cité { id, senderName, text } | null
let _mentionQ = null, _mentionOutside = null;      // autocomplétion @pseudo
let _searchOpen = false, _searchQ = '', _listQ = ''; // recherche dans la conv ouverte + filtre conversations
let _muted = false, _audioCtx = null, _soundReady = false;   // notif sonore (pas de bip au 1er rendu)
let _chatEmotes = [];                              // émotes custom :nom: (world/vtt_emotes)
let _lastRenderedLastId = null;                    // dernier msg rendu (scroll intelligent)
let _imgCache = new Map();                         // imageId → dataUrl (session)
let _advThread = null, _convoThread = null;         // fils paginés (chat/chat-thread.js)
let _advPreview = false;
// Quota : le dernier fil privé fermé reste écouté PARKED_MS. Y revenir (aller-
// retour vers l'Aventure, tiroir refermé puis rouvert) ne relance pas la requête.
const PARKED_MS = 30_000;
let _parked = null;                                // { id, thread, timer } | null
let _advMsgs = [];                                 // messages Aventure (live session)
let _groups  = [];                                 // convos de groupe où je suis membre
let _convoMsgs = [];                               // messages du GROUPE ouvert
let _reads = {};                                   // convoId → millis lus
let _readsSaved = {};                              // idem, tel qu'ENREGISTRÉ dans chatReads (quota)
let _readsPending = {};                            // accusés en cours d'envoi (pas de doublon sur réseau lent)
let _readsRetry = new Set();                       // accusés écartés car en route : relancés si l'envoi échoue
let _ghosts = new Set();                            // uids confirmés fantômes (compte supprimé) → masqués
let _unsubGroups = null;
let _unsubTyping = null, _unsubReads = null;       // « écrit… » (conv ouverte) + « vu » (DM ouvert)
let _unsubPresence = null, _online = new Set();    // statut en ligne (abonné quand panneau ouvert)
let _typing = [], _otherReads = 0;                 // uids en train d'écrire · millis lus par l'autre (DM)
let _typingWroteAt = 0, _typingClearTimer = null, _typingRenderTimer = null;
let _prevUnread = 0;                               // pour ne pulser QUE sur du neuf
let _sheet = null;                                 // 'new' | 'manage' | null (feuille dans le tiroir)
let _sheetSelection = [], _sheetName = '';
let _pinned = false, _tabY = 50;                   // préférences locales du tiroir
let _unreadCutoff = 0;                             // lecture connue avant l'ouverture du fil
let _deleteArmedId = null, _deleteArmTimer = null; // suppression en deux clics
let _mentionIndex = 0;
let _tabDrag = null;
// Les puces de dés insérées dans un texte enrichi utilisent le même moteur et
// le même canal que la commande /roll : le jet est donc visible de tous.
if (typeof document !== 'undefined') document.addEventListener('app:rich-text-dice', (event) => {
  const roll = _rollDice(event.detail?.formula || '');
  if (!roll) { showNotif('Jet invalide. Ex : 1d20+3', 'error'); return; }
  if (!_uid || !_openId) { showNotif('Ouvre une aventure pour lancer ce jet.', 'info'); return; }
  _sendRoll(roll);
});
let _tabBound = false, _keyboardBound = false;
const _echoKeys = new Set();

const _CHAT_ICONS = {
  chat: '<path d="M4 5.5h16v11H9l-5 4v-15z"/>',
  flag: '<path d="M6 21V4m0 1h11l-2 4 2 4H6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  bell: '<path d="M18 8a6 6 0 00-12 0c0 7-3 7-3 8h18c0-1-3-1-3-8M10 20h4"/>',
  belloff: '<path d="M13.7 4.2A6 6 0 006 9c0 7-3 7-3 8h14M10 20h4M3 3l18 18"/>',
  pin: '<path d="M9 4h6m-5 0v5l-2 4h8l-2-4V4M12 17v4"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2m0 14v2M3 12h2m14 0h2M5.6 5.6L7 7m10 10 1.4 1.4M5.6 18.4 7 17m10-10 1.4-1.4"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8.5 10h.01M15.5 10h.01M8.5 14.5c1.7 1.7 5.3 1.7 7 0"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  dice: '<path d="m12 3 8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9"/>',
  send: '<path d="m4 4 17 8-17 8 3-8zM7 12h14"/>',
  reply: '<path d="M9 8 4 12l5 4v-3h5c3 0 5 1 6 4 0-6-3-8-8-8H9z"/>',
  edit: '<path d="M4 20l1-4L16 5l3 3L8 19z"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
};
const _chatIcon = (name, cls = '') => `<svg class="chat-ic${cls ? ` ${cls}` : ''}" viewBox="0 0 24 24" aria-hidden="true">${_CHAT_ICONS[name] || ''}</svg>`;

// ── Refs ──────────────────────────────────────────────────────────────────────
const _adv = () => getCurrentAdventureId();
// Accès Firestore : data/chat-repo.js (suppose une aventure → garde _adv()).
const _canWrite = () => !!(_adv() && _uid);
const _dmId = (a, b) => 'dm_' + [a, b].sort().join('_');   // id déterministe → 1 DM par paire
const _atMillis = (m) => (m?.at?.toMillis ? m.at.toMillis() : (Number(m?.at) || 0));
const _lastMillis = (g) => (g?.lastAt?.toMillis ? g.lastAt.toMillis() : (Number(g?.lastAt) || 0));

// ── Non-lus ───────────────────────────────────────────────────────────────────
const _advUnread = () => _advMsgs.filter(m => m.senderId !== _uid && _atMillis(m) > (_reads[ADV] || 0)).length;
const _groupUnread = (g) => (g.lastSenderId && g.lastSenderId !== _uid && _lastMillis(g) > (_reads[g.id] || 0)) ? 1 : 0;
const _totalUnread = () => _advUnread() + _groups.reduce((s, g) => s + _groupUnread(g), 0);

// ── Cycle de vie ──────────────────────────────────────────────────────────────
// Génération : une initialisation dépassée (déconnexion, autre aventure pendant
// l'attente de chatReads) ne touche plus à l'état et ne s'abonne pas.
let _chatGen = 0;
export async function initChat(uid) {
  const gen = ++_chatGen;
  _uid = uid || STATE.user?.uid || null;
  const advAtStart = _adv();
  _teardownListeners();
  _advMsgs = []; _groups = []; _convoMsgs = []; _open = false; _view = 'convo'; _openId = ADV;
  _editingId = null; _ghosts = new Set(); _replyTo = null; _searchOpen = false; _searchQ = '';
  _muted = localStorage.getItem('chat-muted') === '1'; _soundReady = false;
  _pinned = localStorage.getItem('chat-drawer-pinned') === '1';
  _tabY = Math.max(12, Math.min(88, Number(localStorage.getItem('chat-tab-y')) || 50));
  _sheet = null; _unreadCutoff = 0; _echoKeys.clear();
  _imgCache = new Map();
  _chatEmotes = [];
  _loadChatEmotes().then(() => { if (_open && _view === 'convo') _renderMessages(); });
  _prevUnread = 0;
  _mount();

  _readsSaved = {}; _readsPending = {}; _readsRetry = new Set();
  let reads = {};
  try { const d = await loadChatReads(_uid); reads = { ...d, [ADV]: Number(d[ADV] ?? d.at) || 0 }; }
  catch { reads = {}; }
  // Aventure ou compte changés pendant la lecture (le prochain initChat suit).
  if (gen !== _chatGen || _adv() !== advAtStart || (STATE.user?.uid || null) !== _uid) return;
  _reads = reads; _readsSaved = { ...reads };

  _subscribeAdv(_open ? 0 : _reads[ADV]);

  if (_canWrite()) _unsubGroups = watchMyConvos(_uid,
    list => {
      _groups = list.sort((a, b) => _lastMillis(b) - _lastMillis(a));
      if (_parked && !_groups.some(g => g.id === _parked.id)) _dropParked();   // plus membre / supprimé
      _onData('groups');
    },
    err => console.warn('[chat] groups', err?.code || err),
  );
}

// Déconnexion : auth.js n'importe pas le chat (chargé à la demande) — il se
// démonte sur l'événement de fin de session.
document.addEventListener('app:session-releasing', () => { try { teardownChat(); } catch { /* noop */ } });

export function teardownChat() {
  _chatGen++;
  _teardownListeners();
  document.getElementById('chat-widget')?.remove();
  document.body.classList.remove('chat-drawer-pinned');
  _open = false; _advMsgs = []; _groups = []; _convoMsgs = []; _prevUnread = 0; _tabBound = false;
}

// Notifications discrètes (aucune règle Firestore) : pulsation de la bulle
// quand du NON-LU apparaît (chat fermé ou autre conversation). Préférence
// « Messagerie » sur Rien, ou « Ne pas déranger » : ni pulsation, ni son, ni
// aperçu, ni bureau (le compteur de non-lus de la bulle reste à jour).
const _chatAlertsOn = () => resolveChannel('chat').inApp && !isNotifPaused();
function _notify() {
  const n = _totalUnread();
  if (n > _prevUnread && _chatAlertsOn()) {
    _pulseBubble();
    if (_soundReady) {
      _beep();
      _desktopNotify();
      if (!_open) _showEcho(_latestUnreadEvent());
    }
  }
  _prevUnread = n; _soundReady = true;   // les non-lus déjà là au chargement ne sonnent pas
}

const _mentionsMe = (text = '') => !!_uid && String(text || '').includes(`@[${_uid}]`);
function _latestUnreadEvent() {
  let event = null;
  const advLast = [..._advMsgs].reverse().find(m => m.senderId !== _uid && _atMillis(m) > (_reads[ADV] || 0));
  if (advLast) event = { key: `${ADV}:${advLast.id}`, convoId: ADV, senderId: advLast.senderId, senderName: advLast.senderName, text: advLast.text || '📷 Image', at: _atMillis(advLast) };
  for (const g of _groups) {
    const at = _lastMillis(g);
    if (!g.lastSenderId || g.lastSenderId === _uid || at <= (_reads[g.id] || 0) || at <= (event?.at || 0)) continue;
    event = { key: `${g.id}:${at}`, convoId: g.id, senderId: g.lastSenderId, senderName: g.lastSenderName, text: g.lastText || 'Nouveau message', at };
  }
  return event;
}

// Aperçu du message non-lu le plus récent (pour la notif desktop).
function _lastPreview() {
  let best = null, bestAt = 0;
  const a = _advMsgs[_advMsgs.length - 1];
  if (a && a.senderId !== _uid) { best = `${a.senderName || ''}: ${a.text || '📷'}`; bestAt = _atMillis(a); }
  for (const g of _groups) {
    const at = _lastMillis(g);
    if (g.lastSenderId && g.lastSenderId !== _uid && at > bestAt) { best = `${g.lastSenderName || ''}: ${g.lastText || ''}`; bestAt = at; }
  }
  return best;
}
// Popup navigateur : onglet caché + permission accordée + son non coupé + la
// préférence « Messagerie » de l'utilisateur sur « App + bureau » (prefs par appareil).
// fireOsNotification gère le reste (API dispo, permission, onglet en arrière-plan).
function _desktopNotify() {
  if (_muted || !resolveChannel('chat').os) return;
  fireOsNotification({ title: 'Le Grand JDR — messagerie', body: _lastPreview() || 'Nouveau message', tag: 'grandjdr-chat' });
}
// Bip court (WebAudio, sans asset). Coupé si mute ; best-effort (autoplay).
function _beep() {
  if (_muted) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext; if (!Ctx) return;
    _audioCtx = _audioCtx || new Ctx();
    const ctx = _audioCtx; if (ctx.state === 'suspended') ctx.resume();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(660, ctx.currentTime);
    o.frequency.setValueAtTime(880, ctx.currentTime + 0.08);
    g.gain.setValueAtTime(0.05, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.22);
    o.connect(g); g.connect(ctx.destination);
    o.start(); o.stop(ctx.currentTime + 0.22);
  } catch { /* autoplay bloqué → silencieux */ }
}
function _pulseBubble() {
  const el = document.getElementById('chat-widget'); if (!el) return;
  el.classList.remove('chat-notify'); void el.offsetWidth; el.classList.add('chat-notify');
  setTimeout(() => el.classList.remove('chat-notify'), 1200);
}

function _dismissEcho(el) {
  if (!el || el.classList.contains('is-leaving')) return;
  el.classList.add('is-leaving');
  setTimeout(() => el.remove(), 240);
}
function _clearEchoes() {
  document.querySelectorAll('#chat-echoes .chat-echo').forEach(_dismissEcho);
}
function _showEcho(event) {
  if (!event || _echoKeys.has(event.key)) return;
  const mention = _mentionsMe(event.text);
  if (_muted && !mention) return;
  _echoKeys.add(event.key);
  const host = document.getElementById('chat-echoes'); if (!host) return;
  const g = event.convoId === ADV ? null : _convoById(event.convoId);
  const title = event.convoId === ADV ? 'L’aventure' : _convoTitle(g);
  const el = document.createElement('article');
  el.className = `chat-echo${mention ? ' is-mention' : ''}`;
  el.dataset.convo = event.convoId;
  el.innerHTML = `${_conversationIconHtml(event.convoId, 'chat-ci--echo')}
    <div class="chat-echo-copy"><span><b>${_esc(event.senderName || _nameOf(event.senderId))}</b>${event.convoId === ADV || g?.type === 'dm' ? '' : ` · ${_esc(title)}`}</span><p>${_esc(event.text)}</p></div>
    <button type="button" class="chat-echo-close" aria-label="Ignorer">${_chatIcon('close')}</button>
    <form class="chat-echo-reply"><input maxlength="1000" placeholder="Répondre…" aria-label="Réponse rapide"><button type="submit" aria-label="Envoyer">${_chatIcon('send')}</button></form>`;
  host.prepend(el);
  while (host.children.length > 3) host.lastElementChild?.remove();
  let timer = null;
  const arm = () => { clearTimeout(timer); timer = setTimeout(() => _dismissEcho(el), 6500); };
  arm();
  el.addEventListener('mouseenter', () => clearTimeout(timer));
  el.addEventListener('mouseleave', () => { if (!el.contains(document.activeElement)) arm(); });
  el.addEventListener('click', e => {
    if (e.target.closest('.chat-echo-close')) { e.stopPropagation(); _dismissEcho(el); return; }
    if (e.target.closest('form')) return;
    _openDrawer(event.convoId);
  });
  el.querySelector('form')?.addEventListener('submit', async e => {
    e.preventDefault();
    const input = e.currentTarget.querySelector('input');
    const text = input?.value.trim(); if (!text) return;
    if (await _sendTextTo(event.convoId, text)) _dismissEcho(el);
  });
}
function _teardownListeners() {
  [_unsubGroups, _unsubTyping, _unsubReads, _unsubPresence].forEach(u => { if (u) try { u(); } catch { /* déjà désabonné */ } });
  _unsubGroups = _unsubTyping = _unsubReads = _unsubPresence = null;
  _advThread?.stop(); _convoThread?.stop(); _dropParked();
  _advThread = _convoThread = null;
  _advPreview = false;
  clearTimeout(_typingClearTimer); clearTimeout(_typingRenderTimer);
}

// ── Statut en ligne (présence) : abonné seulement quand le panneau est ouvert ──
const _isOnline = (uid) => _online.has(uid);
function _subscribePresence() {
  if (_unsubPresence) return;
  if (!_adv()) return;
  _unsubPresence = subscribeCollection('presence', rows => {
    const now = Date.now(); const on = new Set();
    rows.forEach(p => {
      const ms = p.lastSeen?.toMillis?.() ?? (typeof p.lastSeen === 'number' ? p.lastSeen : 0);
      if (p.id !== _uid && now - ms < PRESENCE_TTL_MS) on.add(p.id);   // présence expirée exclue, hors moi
    });
    _online = on;
    _updateOnlineDots();
  });
}
function _teardownPresence() {
  if (_unsubPresence) { try { _unsubPresence(); } catch { /* déjà désabonné */ } _unsubPresence = null; }
  _online = new Set();
}
// Bascule la pastille sur les avatars déjà rendus (sans re-render → cases cochées préservées).
function _updateOnlineDots() {
  document.querySelectorAll('#chat-widget [data-online-uid]').forEach(el => {
    el.classList.toggle('is-online', _online.has(el.getAttribute('data-online-uid')));
  });
  if (_open) _renderHead();
}

// Abonnements messages : fil paginé (« Messages plus anciens » = 1 page de plus).
function _newThread(convoId, onChange, onError, since = 0) {
  // Fil lié à son aventure : après un changement de portée (avant le prochain
  // initChat), une page ou une tête élargie n'ouvre rien dans la nouvelle.
  const adventureId = _adv();
  const thread = createMessageThread({
    watch: (range, onList, onErr) => (_adv() === adventureId
      ? watchConvoMessages(convoId, { ...range, since }, onList, onErr)
      : () => {}),
    pageSize: HISTORY,
    // Message local sans horodatage serveur : pas de curseur possible (une
    // réaction en attente, elle, ne gêne pas : seul `at` compte).
    canUseCursor: snap => snap?.get?.('at', { serverTimestamps: 'none' }) != null,
    onChange: () => onChange(thread),
    onError: err => onError(thread, err),
  });
  return thread;
}
function _subscribeAdv(since = 0) {
  _advThread?.stop(); _advThread = null;
  _advPreview = Number.isFinite(since) && since > 0 && since <= Date.now();
  if (!_adv()) return;
  _advThread = _newThread(ADV,
    thread => { if (thread !== _advThread) return; _advMsgs = thread.messages(); _onData(ADV); },
    (thread, err) => {
      if (thread === _advThread && _advPreview && err?.code === 'failed-precondition') return _subscribeAdv();
      console.warn('[chat] adv', err?.code, err?.message || err);
      if (thread === _advThread && err?.code === 'permission-denied') {
        thread.stop();
        _advMsgs = [];
        _onData(ADV);
      }
    }, _advPreview ? since : 0);
  _advThread.start();
}
function _subscribeConvo(id) {
  _convoThread?.stop(); _convoThread = null;
  if (!_adv()) return;
  if (_parked?.id === id) {
    // Fil gardé au chaud : déjà à jour, aucune requête relancée.
    const { thread, timer } = _parked;
    clearTimeout(timer); _parked = null;
    _convoThread = thread;
    _convoMsgs = thread.messages();
    _onData('convo');
    return;
  }
  _convoThread = _newThread(id,
    thread => { if (thread === _convoThread) { _convoMsgs = thread.messages(); _onData('convo'); } },
    (thread, err) => {
      console.warn('[chat] convo', err?.code, err?.message || err);
      if (_parked?.thread === thread) _dropParked();   // accès perdu pendant l'attente
      else if (thread === _convoThread && err?.code === 'permission-denied') {
        // Accès retiré pendant la lecture : plus rien de ce fil n'est affiché.
        thread.stop();
        _convoMsgs = [];
        _onData('convo');
      }
    });
  _convoThread.start();
}
// Met de côté le fil privé qu'on quitte (un seul à la fois).
function _parkConvo() {
  const thread = _convoThread; _convoThread = null;
  if (!thread) return;
  _dropParked();
  const id = _openId;
  // Fil en erreur (accès retiré…) : jamais remis au chaud.
  // Fil élargi par l'historique : fermé plutôt que gardé (il repart à 40).
  if (!id || id === ADV || thread.failed() || !thread.trimToHead()) { thread.stop(); return; }
  _parked = { id, thread, timer: setTimeout(_dropParked, PARKED_MS) };
}
function _dropParked() {
  if (!_parked) return;
  clearTimeout(_parked.timer);
  _parked.thread.stop();
  _parked = null;
}

// Nouveau lot de données reçu (source = ADV | 'groups' | 'convo')
function _onData(source) {
  _renderTab();
  if (!_open) { _notify(); return; }
  _renderRail();
  _renderHead();
  if ((_openId === ADV && source === ADV) || (_openId !== ADV && source === 'convo')) {
    _renderMessages();
    _markReadLocal(_openId);
  }
  if (_sheet === 'manage' && source === 'groups') _renderSheet();
  _notify();
}

// ── Montage ───────────────────────────────────────────────────────────────────
function _mount() {
  let el = document.getElementById('chat-widget');
  // theme-night : le tiroir est un îlot sombre, y compris en thème jour (tokens.css).
  if (!el) { el = document.createElement('div'); el.id = 'chat-widget'; el.className = 'theme-night'; document.body.appendChild(el); }
  el.innerHTML = `<button type="button" class="chat-edge-tab" id="chat-edge-tab" aria-label="Ouvrir la messagerie"></button>
    <div class="chat-echoes" id="chat-echoes" aria-live="polite"></div>
    <aside class="chat-drawer" id="chat-drawer" role="dialog" aria-label="Messagerie" aria-hidden="true"></aside>`;
  _bindTabDrag();
  _bindKeyboard();
  _renderTab();
}

function _panelShell(title, headLeft, body, foot = '', headRight = '', subtitle = '') {
  return `<div class="chat-panel chat-panel--${_esc(_view)}" role="dialog" aria-label="Discussions">
    <div class="chat-head">
      <span class="chat-head-left">${headLeft}<span class="chat-head-copy"><span class="chat-head-title">${_esc(title)}</span>${subtitle ? `<span class="chat-head-subtitle">${_esc(subtitle)}</span>` : ''}</span></span>
      <span class="chat-head-right">${headRight}<button type="button" class="chat-close" data-action="chatToggle" aria-label="Fermer">✕</button></span>
    </div>
    ${body}${foot}
  </div>`;
}

// Vue LISTE : Aventure + groupes
function _renderList() {
  const el = document.getElementById('chat-widget'); if (!el) return;
  const advPrev = _advMsgs.length ? `${_advMsgs[_advMsgs.length - 1].senderName || ''} : ${_advMsgs[_advMsgs.length - 1].text || ''}` : 'Aucun message';
  const advN = _advUnread();
  const queryText = _listQ.trim().toLowerCase();
  const matches = (name, preview) => !queryText
    || String(name || '').toLowerCase().includes(queryText)
    || String(preview || '').toLowerCase().includes(queryText);
  const advRow = matches('Chat de l\'aventure', advPrev)
    ? _convoRow(ADV, '💬', 'Chat de l\'aventure', advPrev, advN, {
        meta: `${_advMembers().length + 1} membres`,
        time: _advMsgs.length ? _formatTime(_atMillis(_advMsgs[_advMsgs.length - 1])) : '',
        featured: true,
      })
    : '';
  const groupRows = _groups.map(g => {
    const isDm = g.type === 'dm';
    const prev = g.lastText ? `${g.lastSenderName || ''} : ${g.lastText}` : (isDm ? 'Nouvelle discussion' : 'Nouveau groupe');
    if (!matches(_convoTitle(g), prev)) return '';
    // DM : avatar de l'autre membre ; groupe : avatar du dernier auteur.
    const avUid = isDm ? _otherDmUid(g) : g.lastSenderId;
    const ico = avUid
      ? `<img class="chat-conv-avimg${isDm && _isOnline(avUid) ? ' is-online' : ''}"${isDm ? ` data-online-uid="${_esc(avUid)}"` : ''} src="${_esc(avatarSrcOf(_profileOf(avUid)))}" alt="">`
      : (isDm ? '👤' : '👥');
    return _convoRow(g.id, ico, _convoTitle(g), prev, _groupUnread(g) ? '•' : 0, {
      meta: isDm ? (_isOnline(avUid) ? 'En ligne' : 'Message privé') : `${(g.members || []).length} membres`,
      time: _formatTime(_atMillis({ at: g.lastAt })),
      online: isDm && _isOnline(avUid),
    });
  }).join('');
  const rows = `${advRow}${groupRows}` || `<div class="chat-empty chat-empty--list">${queryText ? 'Aucune discussion trouvée.' : 'Aucune discussion pour le moment.'}</div>`;
  const unread = _totalUnread();
  el.innerHTML = _panelShell('Messages', '',
    `<div class="chat-list-tools">
       <div class="chat-list-search">
         <span class="chat-list-search-ico">🔎</span>
         <input id="chat-list-search" value="${_esc(_listQ)}" placeholder="Rechercher une discussion..." autocomplete="off">
         ${_listQ ? '<button type="button" class="chat-list-clear" data-action="chatClearListSearch" aria-label="Effacer la recherche">✕</button>' : ''}
       </div>
     </div>
     <div class="chat-convo-list">${rows}</div>`,
    `<div class="chat-list-foot"><button type="button" class="chat-newbtn" data-action="chatNew">＋ Nouvelle discussion</button></div>`,
    `<button type="button" class="chat-gear" data-action="chatToggleMute" title="${_muted ? 'Activer le son' : 'Couper le son'}" aria-label="Son des notifications">${_muted ? '🔕' : '🔔'}</button>`,
    unread ? `${unread} non lu${unread > 1 ? 's' : ''}` : 'Aventure et messages privés');
  const search = el.querySelector('#chat-list-search');
  search?.addEventListener('input', (e) => {
    _listQ = e.target.value;
    _renderList();
    const next = document.getElementById('chat-list-search');
    next?.focus();
    next?.setSelectionRange(next.value.length, next.value.length);
  });
}

function _convoRow(id, icon, name, preview, badge, opts = {}) {
  const b = badge === '•' ? '<span class="chat-conv-dot"></span>'
          : (badge > 0 ? `<span class="chat-badge chat-badge--inline">${badge > 99 ? '99+' : badge}</span>` : '');
  return `<button type="button" class="chat-conv${opts.featured ? ' chat-conv--featured' : ''}" data-action="chatOpenConvo" data-convo="${_esc(id)}">
    <span class="chat-conv-ico${opts.online ? ' is-online' : ''}">${icon}</span>
    <span class="chat-conv-body">
      <span class="chat-conv-top"><span class="chat-conv-name">${_esc(name)}</span>${opts.time ? `<span class="chat-conv-time">${_esc(opts.time)}</span>` : ''}</span>
      <span class="chat-conv-prev">${_esc(preview)}</span>
      ${opts.meta ? `<span class="chat-conv-meta">${_esc(opts.meta)}</span>` : ''}
    </span>
    ${b}</button>`;
}


// ── Interface tiroir 2026 ───────────────────────────────────────────────────
function _conversationUnread(id) {
  return id === ADV ? _advUnread() : _groupUnread(_convoById(id));
}
function _conversationHasMention(id) {
  const cutoff = _reads[id] || 0;
  if (id === ADV) return _advMsgs.some(m => m.senderId !== _uid && _atMillis(m) > cutoff && _mentionsMe(m.text));
  const g = _convoById(id);
  return !!(g?.lastSenderId && g.lastSenderId !== _uid && _lastMillis(g) > cutoff && _mentionsMe(g.lastText));
}
function _conversationIds() {
  return [ADV, ..._groups.slice().sort((a, b) => _lastMillis(b) - _lastMillis(a)).map(g => g.id)];
}
function _conversationIconHtml(id, extra = '') {
  if (id === ADV) return `<span class="chat-ci is-adventure ${extra}">${_chatIcon('flag')}</span>`;
  const g = _convoById(id);
  if (g?.type === 'dm') {
    const uid = _otherDmUid(g);
    return `<span class="chat-ci ${extra}"><img src="${_esc(avatarSrcOf(_profileOf(uid)))}" alt="" data-online-uid="${_esc(uid || '')}" class="${_isOnline(uid) ? 'is-online' : ''}"></span>`;
  }
  const members = (g?.members || []).filter(uid => uid !== _uid).slice(0, 2);
  return `<span class="chat-ci is-group ${extra}">${members.map(uid => `<img src="${_esc(avatarSrcOf(_profileOf(uid)))}" alt="">`).join('') || '<span>G</span>'}</span>`;
}
function _renderTab() {
  const tab = document.getElementById('chat-edge-tab'); if (!tab) return;
  const unreadIds = _conversationIds().filter(id => _conversationUnread(id));
  const total = _totalUnread(), mention = unreadIds.some(_conversationHasMention);
  tab.hidden = _open;
  tab.style.top = `${_tabY}%`;
  tab.innerHTML = `${_chatIcon('chat')}${total ? `<b class="chat-tab-count${mention ? ' is-mention' : ''}">${total > 99 ? '99+' : total}</b>` : ''}
    ${unreadIds.length ? `<span class="chat-tab-avatars">${unreadIds.slice(0, 3).map(id => _conversationIconHtml(id, 'is-tab')).join('')}</span>` : ''}<i></i>`;
  tab.title = total ? `${plural(total, 'message')} non lu${total > 1 ? 's' : ''} — Entrée pour ouvrir` : 'Messagerie — Entrée pour ouvrir';
  const echoes = document.getElementById('chat-echoes'); if (echoes) echoes.style.top = `${_tabY}%`;
  // VTT : la languette est masquée (CSS) et remplacée par le bouton « Messages » de la table.
  const vttBtn = document.querySelector('.vtt-slide-edge-btn[data-edge-mode="messages"]');
  if (vttBtn) {
    vttBtn.classList.toggle('active', _open);
    vttBtn.setAttribute('aria-pressed', _open ? 'true' : 'false');
    const badge = document.getElementById('vtt-edge-msg-count');
    if (badge) {
      badge.textContent = total > 99 ? '99+' : String(total);
      badge.hidden = !total;
      badge.classList.toggle('is-mention', mention);
    }
  }
}
/** Ouvre/ferme le tiroir depuis un autre module (bouton « Messages » du VTT). */
export function toggleChatDrawer() { if (document.getElementById('chat-drawer')) chatToggle(); }
/** Resynchronise la languette et ses relais (badge du VTT après son montage). */
export function syncChatTab() { _renderTab(); }
function _bindTabDrag() {
  const tab = document.getElementById('chat-edge-tab');
  if (!tab || _tabBound) return;
  _tabBound = true;
  tab.addEventListener('pointerdown', e => { _tabDrag = { y: e.clientY, moved: false }; tab.setPointerCapture?.(e.pointerId); });
  tab.addEventListener('pointermove', e => {
    if (!_tabDrag) return;
    if (Math.abs(e.clientY - _tabDrag.y) > 4) { _tabDrag.moved = true; tab.classList.add('is-dragging'); }
    if (!_tabDrag.moved) return;
    _tabY = Math.max(12, Math.min(88, e.clientY / window.innerHeight * 100));
    tab.style.top = `${_tabY}%`;
    const echoes = document.getElementById('chat-echoes'); if (echoes) echoes.style.top = `${_tabY}%`;
  });
  tab.addEventListener('pointerup', () => {
    const moved = _tabDrag?.moved; _tabDrag = null; tab.classList.remove('is-dragging');
    if (moved) localStorage.setItem('chat-tab-y', String(_tabY)); else _openDrawer();
  });
}
function _renderRail() {
  const rail = document.getElementById('chat-rail'); if (!rail) return;
  const items = _conversationIds().map(id => {
    const n = _conversationUnread(id), mention = _conversationHasMention(id);
    const title = id === ADV ? 'L’aventure' : _convoTitle(_convoById(id));
    return `<button type="button" class="chat-rail-item${id === _openId ? ' is-active' : ''}${n ? ' is-unread' : ''}" data-action="chatSwitchConvo" data-convo="${_esc(id)}" title="${_esc(title)}" aria-label="${_esc(title)}">${_conversationIconHtml(id)}${n ? `<b class="chat-rail-badge${mention ? ' is-mention' : ''}">${n > 99 ? '99+' : n}</b>` : ''}</button>`;
  });
  rail.innerHTML = `${items.shift() || ''}<hr>${items.join('')}<button type="button" class="chat-rail-btn is-new" data-action="chatNew" title="Nouvelle discussion" aria-label="Nouvelle discussion">${_chatIcon('plus')}</button><span class="chat-rail-spacer"></span>
    <button type="button" class="chat-rail-btn${_muted ? ' is-active' : ''}" data-action="chatToggleMute" title="${_muted ? 'Réactiver les notifications' : 'Couper les notifications'}" aria-label="Notifications">${_chatIcon(_muted ? 'belloff' : 'bell')}</button>
    <button type="button" class="chat-rail-btn${_pinned ? ' is-active' : ''}" data-action="chatTogglePin" title="${_pinned ? 'Détacher le tiroir' : 'Épingler à côté du site'}" aria-label="Épingler le tiroir">${_chatIcon('pin')}</button>`;
}
function _headerMembers() {
  if (_openId === ADV) return [_uid, ..._advMembers()];
  return _convoById(_openId)?.members || [];
}
function _renderHead() {
  const head = document.getElementById('chat-head'); if (!head) return;
  const g = _convoById(_openId), otherUid = g?.type === 'dm' ? _otherDmUid(g) : null;
  const title = _openId === ADV ? 'L’aventure' : _convoTitle(g);
  const members = _headerMembers();
  const online = members.filter(uid => uid === _uid || _isOnline(uid)).length;
  const subtitle = g?.type === 'dm'
    ? (_isOnline(otherUid) ? '<span class="chat-head-online"></span>En ligne' : 'Hors ligne')
    : `${plural(members.length, 'membre')} · ${online} en ligne`;
  const avatars = g?.type === 'dm' ? '' : `<span class="chat-head-avatars">${members.filter(uid => uid !== _uid).slice(0, 5).map(uid => `<img src="${_esc(avatarSrcOf(_profileOf(uid)))}" alt="" class="${_isOnline(uid) ? 'is-online' : ''}" data-online-uid="${_esc(uid)}">`).join('')}</span>`;
  head.innerHTML = `<div class="chat-head-title"><h2>${_esc(title)}</h2><p>${subtitle}</p></div>${avatars}
    <button type="button" class="chat-head-btn${_searchOpen ? ' is-active' : ''}" data-action="chatSearchToggle" title="Rechercher (Ctrl+F)" aria-label="Rechercher">${_chatIcon('search')}</button>
    ${g && g.type !== 'dm' ? `<button type="button" class="chat-head-btn" data-action="chatManage" title="Gérer le groupe" aria-label="Gérer le groupe">${_chatIcon('gear')}</button>` : ''}
    <button type="button" class="chat-head-btn" data-action="chatToggle" title="Fermer (Échap)" aria-label="Fermer">${_chatIcon('close')}</button>`;
  const search = document.getElementById('chat-search'); if (search) search.hidden = !_searchOpen;
  const composer = document.getElementById('chat-input'); if (composer) composer.dataset.placeholder = _composerPlaceholder();
}
function _composerPlaceholder() {
  const g = _convoById(_openId);
  if (_openId === ADV) return "Écrire à l’aventure…";
  if (g?.type === 'dm') return `Message à ${_convoTitle(g)}…`;
  return `Écrire à ${_convoTitle(g)}…`;
}
function _renderDrawer() {
  const drawer = document.getElementById('chat-drawer'); if (!drawer) return;
  drawer.classList.toggle('is-open', _open);
  drawer.setAttribute('aria-hidden', _open ? 'false' : 'true');
  if (!_open) return;
  drawer.innerHTML = `<nav class="chat-rail" id="chat-rail" aria-label="Conversations"></nav><section class="chat-pane">
    <header class="chat-drawer-head" id="chat-head"></header>
    <div class="chat-drawer-search" id="chat-search" ${_searchOpen ? '' : 'hidden'}>${_chatIcon('search')}<input id="chat-search-inp" placeholder="Rechercher dans ce fil…" value="${_esc(_searchQ)}" autocomplete="off"><small id="chat-search-count"></small></div>
    <div class="chat-msgs chat-thread" id="chat-msgs"></div>
    <button type="button" class="chat-new-pill" id="chat-new-pill" data-action="chatScrollBottom" hidden>${_chatIcon('down')} Nouveaux messages</button>
    <form class="chat-form chat-composer" id="chat-form"><div class="chat-typing" id="chat-typing" hidden></div><div class="chat-edit-bar" id="chat-edit-bar" hidden></div><div class="chat-reply-bar" id="chat-reply-bar" hidden></div>
      <div class="chat-composer-box"><div id="chat-input" class="chat-input-ce" contenteditable="true" role="textbox" aria-label="Message" data-placeholder="${_esc(_composerPlaceholder())}"></div>
        <button type="button" class="chat-compose-btn" data-action="chatEmojiToggle" title="Emoji" aria-label="Insérer un emoji">${_chatIcon('smile')}</button>
        <button type="button" class="chat-compose-btn" data-action="chatPickImage" title="Envoyer une image" aria-label="Envoyer une image">${_chatIcon('image')}</button>
        <button type="button" class="chat-compose-btn" data-action="chatDiceToggle" title="Lancer des dés" aria-label="Lancer des dés">${_chatIcon('dice')}</button>
        <input type="file" id="chat-file" accept="image/*" hidden><button type="submit" class="chat-send" aria-label="Envoyer">${_chatIcon('send')}</button></div>
      <div class="chat-compose-hints"><span><kbd>Entrée</kbd> envoyer</span><span><kbd>↑</kbd> modifier</span><span><kbd>@</kbd> mentionner</span><span><kbd>/roll 1d20+3</kbd></span></div></form>
    <section class="chat-sheet" id="chat-sheet" hidden></section></section>`;
  _renderRail(); _renderHead(); _renderSheet();
  drawer.querySelector('#chat-form')?.addEventListener('submit', e => { e.preventDefault(); _send(); });
  drawer.querySelector('#chat-search-inp')?.addEventListener('input', e => { _searchQ = e.target.value; _renderMessages(); });
  drawer.querySelector('#chat-file')?.addEventListener('change', e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) _sendImage(f); });
  const ce = drawer.querySelector('#chat-input');
  ce?.addEventListener('input', _onComposerInput);
  ce?.addEventListener('keydown', _onComposerKeydown);
  drawer.querySelector('#chat-msgs')?.addEventListener('scroll', e => { const list = e.target; if (list.scrollHeight - list.scrollTop - list.clientHeight < 60) _hideNewPill(); });
  if (_typing.length) _renderTyping();
  if (_replyTo) _showReplyBar();
  if (_editingId) _showEditBar(); else _restoreDraft();
  _renderMessages();
  drawer.querySelector(_searchOpen ? '#chat-search-inp' : '#chat-input')?.focus();
}
function _onComposerKeydown(e) {
  const mentionButtons = [...document.querySelectorAll('#chat-mention-menu [data-uid]')];
  if (mentionButtons.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault(); _mentionIndex = (_mentionIndex + (e.key === 'ArrowDown' ? 1 : mentionButtons.length - 1)) % mentionButtons.length;
    mentionButtons.forEach((button, index) => button.classList.toggle('is-active', index === _mentionIndex)); return;
  }
  if (mentionButtons.length && (e.key === 'Enter' || e.key === 'Tab')) { e.preventDefault(); mentionButtons[_mentionIndex]?.click(); return; }
  if (e.key === 'ArrowUp' && !_composerText()) {
    const msgs = _openId === ADV ? _advMsgs : _convoMsgs;
    const last = [...msgs].reverse().find(m => m.senderId === _uid && m.text && !m.deleted);
    if (last) { e.preventDefault(); chatEditMsg({ dataset: { msg: last.id } }); return; }
  }
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); _send(); }
}
function _isTypingTarget(target = document.activeElement) {
  return !!target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/i.test(target.tagName));
}
function _bindKeyboard() {
  if (_keyboardBound) return;
  _keyboardBound = true;
  document.addEventListener('keydown', e => {
    const typing = _isTypingTarget(e.target);
    if (e.key === 'Enter' && !_open && !typing && !e.altKey && !e.ctrlKey && !e.metaKey) {
      // Entrée active d’abord le contrôle au clavier (p. ex. un portrait de la fiche).
      if (e.defaultPrevented || e.isComposing
        || e.target.closest?.('button, a[href], summary, dialog, [role="dialog"], [role="button"], [role="menuitem"], [role="tab"]')) return;
      e.preventDefault(); _openDrawer(); return;
    }
    if (!_open) return;
    if (e.key === 'Escape') {
      if (document.getElementById('chat-mention-menu')) { _closeMentionMenu(); return; }
      if (document.getElementById('chat-emoji-pop')) { _closeEmojiPop(); return; }
      if (document.getElementById('chat-dice-pop')) { _closeDicePop(); return; }
      if (_sheet) { _sheet = null; _renderSheet(); return; }
      if (_editingId) { chatCancelEdit(); return; }
      if (_replyTo) { chatCancelReply(); return; }
      if (_searchOpen && document.activeElement?.id === 'chat-search-inp') { chatSearchToggle(); return; }
      if (!typing || document.getElementById('chat-drawer')?.contains(e.target)) _closeDrawer();
      return;
    }
    if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const ids = _conversationIds(), index = Math.max(0, ids.indexOf(_openId));
      _switchConversation(ids[(index + (e.key === 'ArrowDown' ? 1 : ids.length - 1)) % ids.length]);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && document.getElementById('chat-drawer')?.contains(e.target)) {
      e.preventDefault();
      if (!_searchOpen) { _searchOpen = true; _renderHead(); }
      document.getElementById('chat-search-inp')?.focus();
    }
  });
}

// Libellé de jour pour les séparateurs de date (logique pure → chat-format.js).
const _dayLabel = (ms) => dayLabel(ms);
function _formatTime(ms) {
  if (!ms) return '';
  const d = new Date(ms);
  const diff = calendarDaysAgo(ms);
  if (diff === 0) return formatClock(d);
  if (diff === 1) return 'Hier';
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
}
function _showNewPill() { document.getElementById('chat-new-pill')?.removeAttribute('hidden'); }
function _hideNewPill() { document.getElementById('chat-new-pill')?.setAttribute('hidden', ''); }

function _renderMessages() {
  const list = document.getElementById('chat-msgs'); if (!list) return;
  const all = _openId === ADV ? _advMsgs : _convoMsgs;
  const q = _searchOpen ? _searchQ.trim().toLowerCase() : '';
  const msgs = q ? all.filter(m => !m.deleted && (m.text || '').toLowerCase().includes(q)) : all;

  // Scroll intelligent : suivre le bas seulement si on y est déjà.
  const prevTop = list.scrollTop, prevHeight = list.scrollHeight;
  const nearBottom = prevHeight - prevTop - list.clientHeight < 60;
  const lastId = all.length ? all[all.length - 1].id : null;
  const isNew = lastId && lastId !== _lastRenderedLastId;

  let html = '';
  const thread = _openId === ADV ? _advThread : _convoThread;
  if (!msgs.length) {
    html = `<div class="chat-empty">${q ? 'Aucun message trouvé.' : 'Aucun message. Lance la discussion !'}</div>`;
  } else {
    if (!q) {
      const g = _convoById(_openId);
      const title = _openId === ADV ? 'L’aventure' : _convoTitle(g);
      const intro = _openId === ADV
        ? 'Le fil commun de la table. Tout le monde le voit, MJ compris.'
        : g?.type === 'dm' ? `Début de ta conversation privée avec ${title}.` : `Groupe privé · ${(g?.members || []).length} membres.`;
      html += `<div class="chat-thread-intro">${_conversationIconHtml(_openId, 'is-intro')}<h3>${_esc(title)}</h3><p>${_esc(intro)}</p></div>`;
    }
    // Il y a peut-être plus ancien si on a atteint la limite courante.
    if (!q && thread?.hasMore()) html += `<button type="button" class="chat-load-more" data-action="chatLoadMore">⤒ Messages plus anciens</button>`;
    let prevDay = '', prevSender = null, prevAt = 0, unreadLine = false;
    for (const m of msgs) {
      const at = _atMillis(m) || Date.now();
      const day = _dayLabel(at);
      const dayChanged = day !== prevDay;
      if (dayChanged) { html += `<div class="chat-date-sep"><span>${_esc(day)}</span></div>`; prevDay = day; prevSender = null; }
      if (!q && !unreadLine && _unreadCutoff && m.senderId !== _uid && at > _unreadCutoff) {
        html += '<div class="chat-unread-line">Nouveaux</div>';
        unreadLine = true; prevSender = null;
      }
      // Regroupement : même auteur, < 5 min, même jour → on masque avatar + nom.
      const grouped = !dayChanged && !m.deleted && !m.replyTo && m.senderId === prevSender && (at - prevAt) < 300000;
      html += _msgRow(m, grouped);
      prevSender = m.deleted ? null : m.senderId; prevAt = at;
    }
  }
  // « Vu » (DM) : sous mon dernier message si l'autre l'a lu.
  if (!q && _convoById(_openId)?.type === 'dm') {
    const mine = all.filter(m => m.senderId === _uid && !m.deleted);
    const last = mine[mine.length - 1];
    if (last && _otherReads >= _atMillis(last)) html += '<div class="chat-seen">Vu</div>';
  }
  list.innerHTML = html;
  const count = document.getElementById('chat-search-count');
  if (count) count.textContent = q ? `${plural(msgs.length, 'résultat')}` : '';

  if (q) { list.scrollTop = 0; }
  else if (!prevHeight && list.querySelector('.chat-unread-line')) {
    list.scrollTop = Math.max(0, list.querySelector('.chat-unread-line').offsetTop - 70);
    _hideNewPill();
  }
  else if (nearBottom) { list.scrollTop = list.scrollHeight; _hideNewPill(); }
  else {
    list.scrollTop = prevTop + (list.scrollHeight - prevHeight);   // préserve la position
    if (isNew) _showNewPill();
  }
  _lastRenderedLastId = lastId;
  _hydrateImages();   // charge les images référencées (async, cache d'abord)
}

// Profil (pour l'avatar) d'un uni : le mien via STATE, les autres via
// memberProfiles (avatar dénormalisé → aucune lecture users/{uid}).
function _profileOf(uid) {
  if (uid === _uid) return STATE.profile || {};
  const p = (STATE.adventure?.memberProfiles || {})[uid];
  return (p && typeof p === 'object') ? p : {};
}
function _nameOf(uid) { const p = _profileOf(uid); return p.pseudo || p.email || `Joueur ${String(uid || '').slice(0, 6)}…`; }
const _CHAT_PALETTE = ['#6ea2ff', '#34d399', '#f4c430', '#ff9f5a', '#b18cff', '#ff6f91'];
function _chatIdentity(uid, fallback = '') {
  const name = fallback || _nameOf(uid) || '?';
  const hash = [...String(uid || name)].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return { name, initial: [...name.trim()][0]?.toUpperCase() || '?', color: _CHAT_PALETTE[hash % _CHAT_PALETTE.length] };
}

// Membres de l'aventure (hors moi et hors fantômes confirmés). Source AUTORITAIRE :
// union de accessList/admins/players/memberProfiles → un vrai membre apparaît
// toujours, même sans profil dénormalisé (les noms/avatars, eux, viennent de
// memberProfiles, complété au besoin par _healMembers pour le super-admin).
function _advMembers() {
  const adv = STATE.adventure || {};
  const set = new Set([
    ...(adv.accessList || []), ...(adv.admins || []),
    ...(adv.players || []), ...Object.keys(adv.memberProfiles || {}),
  ]);
  return [...set].filter(u => u && u !== _uid && !_ghosts.has(u));
}

// Groupe ↔ DM : titre + autre interlocuteur. Un DM (type:'dm') affiche l'AUTRE
// membre (nom + avatar) ; un groupe affiche son nom.
const _convoById = (id) => _groups.find(g => g.id === id) || null;
function _otherDmUid(g) { return (g?.members || []).find(u => u !== _uid) || null; }
function _convoTitle(g) {
  if (!g) return 'Discussion';
  if (g.id === ADV) return 'Chat de l\'aventure';
  if (g.type === 'dm') return _nameOf(_otherDmUid(g));
  return g.name || 'Groupe';
}

// Agrège reactions {uid:emoji} → puces {emoji: count}, la mienne surlignée.
function _reactionsHtml(m) {
  const r = m.reactions || {};
  const counts = {};
  for (const u in r) { const e = r[u]; if (e) counts[e] = (counts[e] || 0) + 1; }
  const emojis = Object.keys(counts);
  if (!emojis.length) return '';
  const mine = r[_uid] || '';
  return `<span class="chat-msg-reacts">${emojis.map(e =>
    `<button type="button" class="chat-react-chip${e === mine ? ' is-mine' : ''}" data-action="chatReact" data-msg="${_esc(m.id)}" data-emo="${_esc(e)}" aria-label="${_esc(`${e} · ${plural(counts[e], 'réaction')}`)}">${e}<span>${counts[e]}</span></button>`
  ).join('')}</span>`;
}

// Émotes custom :nom: → <img> (mêmes émotes que le VTT, world/vtt_emotes).
async function _loadChatEmotes() {
  try { const d = await getDocData('world', 'vtt_emotes'); _chatEmotes = normalizeEmoteCatalog(d?.emotes); }
  catch { _chatEmotes = []; }
}
// Wrappers : la logique pure vit dans chat/chat-format.js (testée) ; ici on ne
// fait qu'injecter l'état du module (émotes chargées, uid courant, pseudos).
const _applyChatEmotes  = (s) => applyEmotes(s, _chatEmotes);
const _applyMentions    = (s) => applyMentions(s, _uid, _nameOf);
const _mentionsToTokens = (s) => mentionsToTokens(s, _nameOf);
const _linkify          = linkify;
const _rollDice         = rollDice;
const _rollCardHtml     = rollCardHtml;

function _msgRow(m, grouped = false) {
  const mine = m.senderId === _uid;
  const time = formatClock(_atMillis(m) || Date.now());
  const authorName = m.senderName || _nameOf(m.senderId) || '?';
  const identity = _chatIdentity(m.senderId, authorName);
  const av = grouped
    ? `<span class="chat-msg-group-time">${time}</span>`
    : `<img class="chat-msg-av" src="${_esc(avatarSrcOf(_profileOf(m.senderId)))}" alt="" loading="lazy">`;
  const isGm = !!(_profileOf(m.senderId)?.isAdmin || (STATE.adventure?.admins || []).includes(m.senderId));
  const author = grouped ? '' : `<span class="chat-msg-author" style="--author-c:${identity.color}"><b>${_esc(authorName)}</b>${isGm ? '<i>MJ</i>' : ''}<time>${time}</time></span>`;
  const grpCls = grouped ? ' chat-msg--grouped' : '';
  if (m.deleted) {
    return `<div class="chat-msg chat-msg--compact${mine ? ' chat-msg--mine' : ''}${grpCls}" data-mid="${_esc(m.id)}">${av}<span class="chat-msg-content">${author}<span class="chat-msg-bubble chat-msg-bubble--del">Message supprimé</span></span></div>`;
  }
  const edited = m.editedAt ? '<span class="chat-msg-edited">(modifié)</span>' : '';
  const quote = m.replyTo
    ? `<button type="button" class="chat-msg-quote" data-action="chatJumpTo" data-msg="${_esc(m.replyTo.id || '')}" title="Aller au message"><span class="chat-quote-name">${_esc(m.replyTo.senderName || '')}</span><span class="chat-quote-text">${_applyMentions(_esc(m.replyTo.text || '📷 Image'))}</span></button>` : '';
  const imageName = m.imageName || m.fileName || 'image.jpg';
  const image = m.image
    ? `<img class="chat-msg-img" src="${_esc(m.image)}" alt="${_esc(imageName)}" loading="lazy">`                    // legacy inline
    : (m.imageId ? `<img class="chat-msg-img chat-msg-img--loading" data-img-id="${_esc(m.imageId)}" alt="${_esc(imageName)}">` : '');
  const img = image ? `<span class="chat-msg-image">${image}<small>${_esc(imageName)}</small></span>` : '';
  // Ordre : échappe → linkify (sur texte pur) → émotes/mentions. Linkifier en
  // dernier capturait l'URL du src des <img> d'émote (→ src cassé, 404).
  const txt = m.text ? `<span class="chat-msg-btext">${_applyMentions(_applyChatEmotes(_linkify(_esc(m.text))))}</span>` : '';
  const mentionsMe = !mine && _uid && (m.text || '').includes(`@[${_uid}]`);
  const quickActions = `<span class="chat-msg-actions"><button type="button" data-action="chatReact" data-msg="${_esc(m.id)}" data-emo="👍" aria-label="Réagir 👍">👍</button><button type="button" data-action="chatReact" data-msg="${_esc(m.id)}" data-emo="😂" aria-label="Réagir 😂">😂</button><button type="button" data-action="chatReact" data-msg="${_esc(m.id)}" data-emo="❤️" aria-label="Réagir ❤️">❤️</button><button type="button" data-action="chatMsgMenu" data-msg="${_esc(m.id)}" aria-label="Autres réactions">${_chatIcon('smile')}</button><i></i><button type="button" data-action="chatReplyMsg" data-msg="${_esc(m.id)}" aria-label="Répondre">${_chatIcon('reply')}</button>${mine && m.text ? `<button type="button" data-action="chatEditMsg" data-msg="${_esc(m.id)}" aria-label="Modifier">${_chatIcon('edit')}</button>` : ''}${mine || STATE.isAdmin ? `<button type="button" data-action="chatDeleteMsg" data-msg="${_esc(m.id)}" aria-label="Supprimer">${_deleteArmedId === m.id ? 'Supprimer ?' : _chatIcon('trash')}</button>` : ''}</span>`;
  return `<div class="chat-msg chat-msg--compact${mine ? ' chat-msg--mine' : ''}${mentionsMe ? ' chat-msg--mention' : ''}${grpCls}" data-mid="${_esc(m.id)}">${av}<span class="chat-msg-content">${author}${quote}<span class="chat-msg-bubble${((m.image || m.imageId) && !m.text) || m.roll ? ' chat-msg-bubble--media' : ''}">${m.roll ? _rollCardHtml(m.roll) : `${img}${txt}`}${edited}</span>${_reactionsHtml(m)}</span>${quickActions}</div>`;
}

function _sheetPersonRow(uid, control = '') {
  return `<label class="chat-sheet-person"><img src="${_esc(avatarSrcOf(_profileOf(uid)))}" alt="" data-online-uid="${_esc(uid)}" class="${_isOnline(uid) ? 'is-online' : ''}"><span><b>${_esc(_nameOf(uid))}</b><small>${_isOnline(uid) ? 'En ligne' : 'Hors ligne'}</small></span>${control}</label>`;
}
function _renderSheet() {
  const sheet = document.getElementById('chat-sheet'); if (!sheet) return;
  if (!_sheet) { sheet.hidden = true; sheet.innerHTML = ''; return; }
  sheet.hidden = false;
  if (_sheet === 'new') {
    const members = _advMembers();
    sheet.innerHTML = `<header><h2>Nouvelle discussion</h2><button type="button" data-action="chatBack" aria-label="Fermer">${_chatIcon('close')}</button></header>
      <div class="chat-sheet-body"><p class="chat-sheet-note">Choisis une personne pour un message privé, ou plusieurs pour créer un groupe.</p>
        <div class="chat-sheet-people" id="chat-members">${members.map(uid => _sheetPersonRow(uid, `<input type="checkbox" value="${_esc(uid)}" ${_sheetSelection.includes(uid) ? 'checked' : ''}>`)).join('') || '<div class="chat-empty">Aucun autre membre.</div>'}</div>
        ${_sheetSelection.length > 1 ? `<label class="chat-sheet-field">Nom du groupe<input id="chat-new-name" maxlength="40" value="${_esc(_sheetName)}" placeholder="${_esc(_sheetSelection.map(_nameOf).join(', '))}"></label>` : '<input id="chat-new-name" type="hidden" value="">'}
      </div><footer><button type="button" class="chat-sheet-btn" data-action="chatBack">Annuler</button><button type="button" class="chat-sheet-btn is-primary" data-action="chatCreateGroup" ${_sheetSelection.length ? '' : 'disabled'}>${_sheetSelection.length > 1 ? `Créer le groupe (${_sheetSelection.length + 1})` : _sheetSelection.length ? `Écrire à ${_esc(_nameOf(_sheetSelection[0]))}` : 'Choisis quelqu’un'}</button></footer>`;
    sheet.querySelectorAll('#chat-members input').forEach(input => input.addEventListener('change', () => {
      _sheetSelection = [...sheet.querySelectorAll('#chat-members input:checked')].map(el => el.value);
      _sheetName = document.getElementById('chat-new-name')?.value || _sheetName;
      _renderSheet();
    }));
    sheet.querySelector('#chat-new-name')?.addEventListener('input', e => { _sheetName = e.target.value; });
    _healMembers(members);
    return;
  }
  const g = _convoById(_openId);
  if (!g || g.type === 'dm') { _sheet = null; sheet.hidden = true; return; }
  const members = g.members || [], amCreator = g.createdBy === _uid;
  const addable = amCreator ? _advMembers().filter(uid => !members.includes(uid)) : [];
  sheet.innerHTML = `<header><h2>Gérer le groupe</h2><button type="button" data-action="chatManageBack" aria-label="Fermer">${_chatIcon('close')}</button></header><div class="chat-sheet-body">
    ${amCreator ? `<label class="chat-sheet-field">Nom<input id="chat-mng-name" maxlength="40" value="${_esc(g.name || '')}"></label>` : ''}
    <section><h3>Membres · ${members.length}</h3><div class="chat-sheet-people">${members.map(uid => _sheetPersonRow(uid, amCreator && uid !== _uid ? `<button type="button" data-action="chatRemoveMember" data-uid="${_esc(uid)}">Retirer</button>` : '')).join('')}</div></section>
    ${addable.length ? `<section><h3>Ajouter</h3><div class="chat-sheet-people">${addable.map(uid => _sheetPersonRow(uid, `<button type="button" class="is-add" data-action="chatAddMember" data-uid="${_esc(uid)}">Ajouter</button>`)).join('')}</div></section>` : ''}
    </div><footer><button type="button" class="chat-sheet-btn is-danger" data-action="chatLeaveGroup">Quitter</button>${amCreator ? '<button type="button" class="chat-sheet-btn" data-action="chatRenameGroup">Enregistrer le nom</button>' : ''}<button type="button" class="chat-sheet-btn is-primary" data-action="chatManageBack">Terminé</button></footer>`;
  _healMembers([...members, ...addable]);
}

// Super-admin uniquement : complète memberProfiles (pseudo + email + avatar) pour
// les membres au profil manquant/incomplet en lisant users/{uid} (autorisé au
// super-admin). Un compte SUPPRIMÉ (doc users absent) est marqué fantôme → masqué.
// Affichage immédiat (mémoire) + persistance best-effort (profite à tous si tu es
// admin de l'aventure). Sans ça, la liste reste correcte (source = accessList).
// Profils en cours de lecture (aventure|uid) : la fiche se re-rend à chaque
// sélection, sans relire ni republier un profil déjà en route.
const _healing = new Set();
async function _healMembers(members) {
  if (!STATE.isSuperAdmin) return;
  const adv = STATE.adventure; if (!adv?.id) return;
  const gen = _chatGen;   // autre aventure / compte pendant les lectures → on s'arrête
  const key = u => `${gen}|${adv.id}|${u}`;
  adv.memberProfiles = adv.memberProfiles || {};
  const profiles = adv.memberProfiles;
  const toCheck = members.filter(u => {
    if (_ghosts.has(u) || _healing.has(key(u))) return false;   // compte supprimé / déjà en route
    const p = profiles[u];
    return !(p && typeof p === 'object' && p.pseudo && p.avatarIcon !== undefined);
  });
  if (!toCheck.length) return;
  toCheck.forEach(u => _healing.add(key(u)));
  const patch = {}; let changed = false;
  try {
    for (const u of toCheck) {
      if (gen !== _chatGen) return;             // session de chat remplacée : rien à appliquer
      try {
        const d = await loadUserProfile(u);
        if (gen !== _chatGen) return;           // session de chat remplacée : rien à appliquer
        if (!d) { _ghosts.add(u); continue; }   // compte supprimé
        const entry = { pseudo: d.pseudo || d.email || '', email: d.email || '', avatarIcon: d.avatarIcon || '' };
        profiles[u] = { ...(typeof profiles[u] === 'object' && profiles[u] ? profiles[u] : {}), ...entry };
        patch[`memberProfiles.${u}`] = profiles[u];
        changed = true;
      } catch { /* accès refusé → on ignore, la liste reste bonne */ }
    }
    if (gen !== _chatGen) return;
    // Le patch vise l'aventure d'origine ; la fiche n'est re-rendue que si on y est encore.
    if (_open && _sheet && STATE.adventure?.id === adv.id) _renderSheet();
    if (changed) await saveMemberProfiles(adv.id, patch).catch(() => {});
  } finally {
    toCheck.forEach(u => _healing.delete(key(u)));
  }
}

// ── Actions ───────────────────────────────────────────────────────────────────
function chatToggle() {
  if (_open) _closeDrawer(); else _openDrawer();
}
function _syncPinnedLayout() {
  document.body.classList.toggle('chat-drawer-pinned', _open && _pinned);
  clearTimeout(_syncPinnedLayout._timer);
  window.dispatchEvent(new Event('resize'));
  _syncPinnedLayout._timer = setTimeout(() => window.dispatchEvent(new Event('resize')), 380);
}
function _openDrawer(convoId = null) {
  _open = true; _view = 'convo'; _sheet = null;
  _subscribePresence(); _clearEchoes();
  if (_advPreview) _subscribeAdv();
  _switchConversation(convoId || _openId || ADV, true);
  _renderDrawer(); _renderTab(); _syncPinnedLayout();
}
function _closeDrawer() {
  if (_openId) _markRead(_openId);
  _saveDraft(); _open = false; _sheet = null;
  _teardownConvo(); _teardownPresence(); _closeDicePop();
  document.getElementById('chat-drawer')?.classList.remove('is-open');
  document.getElementById('chat-drawer')?.setAttribute('aria-hidden', 'true');
  _renderTab(); _syncPinnedLayout();
  (document.querySelector('.vtt-slide-edge-btn[data-edge-mode="messages"]') || document.getElementById('chat-edge-tab'))?.focus();
}
function chatBack() {
  if (_sheet) { _sheet = null; _renderSheet(); return; }
  _closeDrawer();
}

function chatOpenConvo(btn) {
  const id = btn?.dataset?.convo; if (!id) return;
  _switchConversation(id);
}
function _switchConversation(id, silent = false) {
  if (!id) return;
  if (_openId === id && !silent) { _sheet = null; _renderDrawer(); return; }
  _saveDraft();
  _teardownConvo();
  _openId = id; _view = 'convo';
  _sheet = null; _unreadCutoff = _reads[id] || 0;
  if (!silent) _renderDrawer();
  if (id === ADV) { _markRead(ADV); }
  else {
    _subscribeConvo(id);
    _markRead(id);
  }
  _subscribeTyping(id);
  if (_convoById(id)?.type === 'dm') _subscribeReads(id);
  if (!silent) setTimeout(() => document.getElementById('chat-input')?.focus(), 0);
}
function _teardownConvo() {
  _parkConvo();
  if (_unsubTyping) { try { _unsubTyping(); } catch { /* déjà désabonné */ } _unsubTyping = null; }
  if (_unsubReads) { try { _unsubReads(); } catch { /* déjà désabonné */ } _unsubReads = null; }
  _convoMsgs = []; _typing = []; _otherReads = 0; _lastRenderedLastId = null;
  clearTimeout(_typingClearTimer); clearTimeout(_typingRenderTimer);
  if (_typingWroteAt) _clearTyping();   // signale qu'on n'écrit plus
  _editingId = null; _replyTo = null; _searchOpen = false; _searchQ = '';   // états liés à la conv
  _closeEmojiPop(); _closeDicePop(); _closeMentionMenu();
}

// ── « écrit… » (typing) — quota strict : 1 doc/joueur, write throttlé à 4 s,
// suspendu si onglet caché, listener seulement quand une conv est ouverte. ──
function _subscribeTyping(convoId) {
  if (!_adv()) return;
  _unsubTyping = watchTyping(convoId, list => {
    const now = Date.now();
    _typing = list
      .filter(t => t.uid !== _uid && t.convoId === convoId && _atMillis({ at: t.at }) > now - 6000)
      .map(t => t.uid);
    _renderTyping();
  }, err => console.warn('[chat] typing', err?.code || err));
}
function _signalTyping() {
  if (document.hidden || !_openId) return;
  const now = Date.now();
  if (now - _typingWroteAt > 4000) {   // throttle : jamais par frappe
    _typingWroteAt = now;
    if (_canWrite()) writeTyping(_uid, _openId).catch(() => {});
  }
  clearTimeout(_typingClearTimer);
  // Arrêt de frappe : aucune écriture « effacer » (les lecteurs expirent déjà
  // l'indicateur 6 s après le dernier signal) ; la frappe suivante ré-émet tout de suite.
  _typingClearTimer = setTimeout(() => { _typingWroteAt = 0; }, 5000);
}
function _clearTyping() {
  clearTimeout(_typingClearTimer);
  if (!_typingWroteAt) return;
  _typingWroteAt = 0;
  if (_canWrite()) writeTyping(_uid, '').catch(() => {});
}
function _renderTyping() {
  const el = document.getElementById('chat-typing'); if (!el) return;
  const names = _typing.map(_nameOf);
  if (!names.length) { el.innerHTML = ''; el.hidden = true; return; }
  const label = names.length === 1 ? `<b>${_esc(names[0])}</b> écrit…` : `<b>${_esc(names.slice(0, 2).join(', '))}${names.length > 2 ? '…' : ''}</b> écrivent…`;
  el.innerHTML = `<span class="chat-typing-dots"><i></i><i></i><i></i></span><span>${label}</span>`;
  el.hidden = false;
  clearTimeout(_typingRenderTimer);
  _typingRenderTimer = setTimeout(() => { _typing = []; _renderTyping(); }, 6000);
}

// ── « Vu » (DM) : on écoute le doc chatReads de l'AUTRE (1 listener). ──
function _subscribeReads(convoId) {
  const other = _otherDmUid(_convoById(convoId)); if (!other) return;
  if (!_adv()) return;
  _unsubReads = watchChatReadsOf(other, data => {
    _otherReads = Number(data[convoId]) || 0;
    if (_view === 'convo' && _openId === convoId) _renderMessages();
  }, err => console.warn('[chat] reads', err?.code || err));
}

function chatNew() {
  _sheet = 'new'; _sheetSelection = []; _sheetName = '';
  _renderSheet();
}

async function chatCreateGroup() {
  const name = (document.getElementById('chat-new-name')?.value || '').trim();
  const picked = [...document.querySelectorAll('#chat-members input:checked')].map(c => c.value);
  if (!picked.length) { showNotif('Choisis au moins un membre.', 'error'); return; }
  if (picked.length === 1) { await chatStartDm({ dataset: { uid: picked[0] } }); _sheet = null; _renderSheet(); return; }
  if (!_adv()) return;
  const members = [...new Set([_uid, ...picked])];
  const groupName = name || picked.map(_nameOf).join(', ');
  try {
    const groupId = await createGroupConvo({ type: 'group', name: groupName, members, createdBy: _uid });
    showNotif('Groupe créé.', 'success');
    // Ouvre directement le nouveau groupe (le listener le fera aussi apparaître dans la liste)
    _sheet = null;
    _switchConversation(groupId);
  } catch (e) { console.warn('[chat] createGroup', e?.code || e); showNotif('Création impossible (règles Firestore ?).', 'error'); }
}

function _senderName() { return STATE.profile?.pseudo || STATE.user?.email?.split('@')[0] || 'Joueur'; }
// Met à jour l'aperçu du dernier message (groupe/DM) pour la liste + non-lus.
// Cible capturée AVANT l'envoi (`_sendTarget`) : après l'await, le fil ouvert ou
// l'aventure ont pu changer, mais l'aperçu suit le message (sinon le
// destinataire perdrait son badge). Abandonné seulement si le compte a changé.
const _sendTarget = () => ({ adv: _adv(), uid: _uid });
function _bumpConvoPreviewFor(convoId, preview, senderName, target) {
  if (convoId === ADV || !target?.adv || !target.uid || (STATE.user?.uid || null) !== target.uid) return;
  bumpConvoPreview(target.adv, convoId, preview, senderName, target.uid).catch(() => {});
}
async function _sendTextTo(convoId, text) {
  text = String(text || '').trim();
  if (!text || !convoId || !_canWrite()) return false;
  const senderName = _senderName(), target = _sendTarget();
  try {
    await sendChatMessage({ convoId, text, senderId: _uid, senderName });
    _bumpConvoPreviewFor(convoId, text, senderName, target);
    return true;
  } catch (error) {
    console.warn('[chat] quick reply', error?.code || error);
    showNotif('Réponse non envoyée — règles Firestore ?', 'error');
    return false;
  }
}

// Envoi d'un message texte (réutilisé pour l'envoi direct d'une émote).
async function _sendText(text, preview) {
  text = (text || '').trim();
  if (!text || !_openId) return false;
  if (!_canWrite()) return false;
  const senderName = _senderName();
  const reply = _replyTo; _clearReply();
  const msg = { convoId: _openId, text, senderId: _uid, senderName };
  if (reply) msg.replyTo = reply;
  _clearTyping();
  const target = _sendTarget();
  try {
    await sendChatMessage(msg);
    _bumpConvoPreviewFor(msg.convoId, preview || text, senderName, target);
    return true;
  } catch (e) {
    console.warn('[chat] send', e?.code || e);
    showNotif('Message non envoyé — règles Firestore ?', 'error');
    return false;
  }
}

async function _send() {
  if (!_openId) return;
  const text = _composerText();
  if (!text) return;
  if (_editingId) { _saveEdit(text); return; }        // mode édition d'un message
  // Commande /roll (ou /r) : jet de dés → message-jet.
  const rm = text.match(/^\/(?:roll|r)\s+(.+)$/i);
  if (rm) {
    const roll = _rollDice(rm[1]);
    if (roll) { _clearComposer(); _clearDraft(); _sendRoll(roll); return; }
    showNotif('Jet invalide. Ex : /roll 1d20+3', 'error'); return;
  }
  _clearComposer();
  const ok = await _sendText(text);
  if (!ok) _setComposer(text);                         // restaure en cas d'échec
  else _clearDraft();
}
async function _sendRoll(roll) {
  if (!_canWrite() || !_openId) return;
  const senderName = _senderName();
  const fallback = `🎲 ${roll.expr} = ${roll.total}`;
  const reply = _replyTo; _clearReply();
  const msg = { convoId: _openId, text: fallback, roll, senderId: _uid, senderName };
  if (reply) msg.replyTo = reply;
  _clearTyping();
  const target = _sendTarget();
  try { await sendChatMessage(msg); _bumpConvoPreviewFor(msg.convoId, fallback, senderName, target); }
  catch (e) { console.warn('[chat] roll', e?.code || e); showNotif('Jet non envoyé — règles Firestore ?', 'error'); }
}

// Envoi d'une image : compressée en JPEG base64 borné (reste sous la limite
// Firestore de 1 Mo). QUOTA : le binaire vit dans sa PROPRE collection
// (chatImages) et le message ne porte qu'un `imageId` → la liste des messages
// reste légère (le listener session-live du chat d'aventure ne re-télécharge
// plus les blobs), et l'image n'est chargée qu'à l'affichage, une fois par
// session (cache mémoire + IndexedDB). Compat : les anciens messages `image`
// inline restent rendus tels quels.
async function _sendImage(file) {
  if (!file || !_openId) return;
  if (!_canWrite()) return;
  // Fil capturé avant la compression : l'image et son message partent ensemble
  // dans ce fil, même si l'on en change pendant l'envoi.
  const convoId = _openId, gen = _chatGen, reply = _replyTo, target = _sendTarget();
  let image;
  try { image = await uploadJpeg(file, { max: 1000, quality: 0.72 }); }
  catch { showNotif('Image invalide.', 'error'); return; }
  // Aventure ou compte changés pendant la compression : les écritures du chat
  // viseraient la nouvelle aventure.
  if (gen !== _chatGen) return;
  if (!image || image.length > 950000) { showNotif('Image trop lourde même compressée.', 'error'); return; }
  const senderName = _senderName();
  // La citation capturée part avec l'image ; celle d'un autre fil ouvert entre-temps reste.
  if (_openId === convoId && _replyTo === reply) _clearReply();
  let imageId = null;
  try {
    const imageName = String(file.name || 'image.jpg').slice(0, 120);
    const msg = { convoId, text: '', imageName, senderId: _uid, senderName };
    if (reply) msg.replyTo = reply;
    const sent = sendChatImageMessage({ convoId, data: image, imageName, senderId: _uid }, msg);
    imageId = sent.imageId;
    _imgCache.set(imageId, image);   // affichage immédiat sans relire
    await sent.done;
    _bumpConvoPreviewFor(convoId, '📷 Image', senderName, target);
  } catch (e) {
    if (imageId) _imgCache.delete(imageId);   // envoi refusé : pas de blob gardé en mémoire
    console.warn('[chat] img', e?.code || e); showNotif('Image non envoyée — règles Firestore ?', 'error');
  }
}

// Charge une image référencée : mémoire → cache IndexedDB (0 lecture facturée)
// → serveur (1 lecture, une seule fois par session).
async function _getImage(id) {
  if (_imgCache.has(id)) return _imgCache.get(id);
  if (!_adv()) return null;
  const data = await loadChatImage(id);
  if (data) _imgCache.set(id, data);
  return data;
}
// Remplit les <img data-img-id> du fil après rendu (async, sans re-render).
function _hydrateImages() {
  document.querySelectorAll('#chat-msgs img[data-img-id]:not([src])').forEach(async (el) => {
    const data = await _getImage(el.getAttribute('data-img-id'));
    if (!data) { el.closest('.chat-msg-bubble')?.insertAdjacentHTML('beforeend', '<span class="chat-msg-btext" style="opacity:.6">📷 Image indisponible</span>'); el.remove(); return; }
    const list = document.getElementById('chat-msgs');
    const stick = list && (list.scrollHeight - list.scrollTop - list.clientHeight < 60);
    el.src = data;
    el.onload = () => { if (stick && list) list.scrollTop = list.scrollHeight; };
  });
}

function _markReadLocal(convoId) {
  const msgs = convoId === ADV ? _advMsgs : (_openId === convoId ? _convoMsgs : []);
  const latest = msgs.length ? _atMillis(msgs[msgs.length - 1]) : 0;
  _reads[convoId] = Math.max(_reads[convoId] || 0, latest, Date.now());
}
// Dernier message connu d'une conversation, sans lecture supplémentaire : fil
// Aventure (toujours écouté) ou aperçu `lastAt` du groupe / MP (toujours écouté).
function _latestAt(convoId) {
  if (convoId === ADV) return _advMsgs.length ? _atMillis(_advMsgs[_advMsgs.length - 1]) : 0;
  const open = _openId === convoId && _convoMsgs.length ? _atMillis(_convoMsgs[_convoMsgs.length - 1]) : 0;
  return Math.max(open, _lastMillis(_convoById(convoId)));
}
async function _markRead(convoId) {
  _markReadLocal(convoId);
  _renderRail(); _renderTab();
  _notify();                       // titre d'onglet à jour après lecture
  // Quota : aucun message depuis le dernier accusé ENREGISTRÉ → rien à écrire
  // (ouvrir/fermer la bulle ne coûte plus d'écriture ; non-lus et « Vu » inchangés).
  // Un accusé déjà en route qui couvre ce message compte aussi (tiroir refermé
  // puis rouvert sur réseau lent) ; un message plus récent garde son envoi.
  const saved = Number(_readsSaved[convoId]) || 0;
  const latest = _latestAt(convoId);
  if (latest <= saved) return;
  if (latest <= (Number(_readsPending[convoId]) || 0)) { _readsRetry.add(convoId); return; }
  if (!_canWrite()) return;
  const value = _reads[convoId];
  const gen = _chatGen;
  const ok = await _sendRead(convoId, value, gen);
  // Une demande a été écartée pendant l'envoi et il a échoué : on renvoie UNE
  // fois la même valeur (pas de recalcul, pas de boucle si l'échec persiste),
  // sauf si un accusé plus récent est déjà en route (il ne doit pas reculer).
  if (gen === _chatGen && _readsRetry.delete(convoId) && !ok
      && value > (Number(_readsSaved[convoId]) || 0)
      && !((Number(_readsPending[convoId]) || 0) > value)) await _sendRead(convoId, value, gen);
}
async function _sendRead(convoId, value, gen) {
  _readsPending[convoId] = value;
  try {
    await saveChatRead(_uid, convoId, value);
    if (gen === _chatGen) _readsSaved[convoId] = Math.max(Number(_readsSaved[convoId]) || 0, value);
    return true;
  } catch {
    return false;   // non bloquant : l'accusé suivant (ou la relance) réessaie
  } finally {
    if (gen === _chatGen && _readsPending[convoId] === value) delete _readsPending[convoId];
  }
}

// ── Messages privés (DM) ────────────────────────────────────────────────────
// Convo déterministe (1 par paire). Créée à la volée si absente, puis ouverte.
async function chatStartDm(btn) {
  const other = btn?.dataset?.uid; if (!other || other === _uid || !_uid) return;
  const id = _dmId(_uid, other);
  // Le DM existe déjà (déjà dans mes convos via le listener array-contains) → on ouvre.
  // On NE lit PAS le doc : lire un doc inexistant fait échouer la règle read
  // (resource == null) → permission-denied. Sinon on le CRÉE (règle create OK).
  if (_convoById(id)) { chatOpenConvo({ dataset: { convo: id } }); return; }
  if (!_adv()) return;
  try {
    await createDmConvo(id, {
      // members TRIÉS : la règle Firestore vérifie cid == 'dm_'+members[0]+'_'+members[1]
      // (anti-squattage : l'id d'un DM doit correspondre exactement à sa paire).
      type: 'dm', name: '', members: [_uid, other].sort(), createdBy: _uid,
    });
    // Optimiste : présent tout de suite (le listener le confirmera).
    _groups = [{ id, type: 'dm', members: [_uid, other], name: '', lastAt: 0 }, ..._groups];
    chatOpenConvo({ dataset: { convo: id } });
  } catch (e) {
    console.warn('[chat] startDm', e?.code || e);
    // Cas rare : l'autre vient de créer le DM (course) → il apparaîtra via le
    // listener ; on tente une ouverture directe plutôt qu'une erreur.
    if (e?.code === 'permission-denied' || e?.code === 'already-exists') {
      chatOpenConvo({ dataset: { convo: id } });
    } else {
      showNotif('Ouverture du DM impossible (règles Firestore ?).', 'error');
    }
  }
}

// ── Réactions emoji ─────────────────────────────────────────────────────────
async function chatReact(btn) {
  const id = btn?.dataset?.msg, emo = btn?.dataset?.emo;
  if (!id || !emo || !_uid) return;
  _closeMsgMenu();
  const msgs = _openId === ADV ? _advMsgs : _convoMsgs;
  const m = msgs.find(x => x.id === id); if (!m || m.deleted) return;
  const cur = (m.reactions || {})[_uid] || '';
  if (!_adv()) return;
  try { await setChatReaction(id, _uid, cur === emo ? '' : emo); }
  catch (e) { console.warn('[chat] react', e?.code || e); showNotif('Réaction refusée — règles Firestore ?', 'error'); }
}

// ── Édition / suppression de SES messages ───────────────────────────────────
function chatEditMsg(btn) {
  const id = btn?.dataset?.msg; if (!id) return;
  _closeMsgMenu();
  const msgs = _openId === ADV ? _advMsgs : _convoMsgs;
  const m = msgs.find(x => x.id === id); if (!m || m.senderId !== _uid || m.deleted) return;
  _editingId = id;
  _setComposer(m.text || '');
  _replyTo = null; _clearReply(); _showEditBar();
}
function _showEditBar() {
  const bar = document.getElementById('chat-edit-bar'); if (!bar || !_editingId) return;
  bar.innerHTML = `${_chatIcon('edit')}<span><b>Modification</b> · Échap pour annuler</span><button type="button" data-action="chatCancelEdit" aria-label="Annuler">${_chatIcon('close')}</button>`;
  bar.removeAttribute('hidden');
}
function _cancelEditUi() { _editingId = null; document.getElementById('chat-edit-bar')?.setAttribute('hidden', ''); }
function chatCancelEdit() { _cancelEditUi(); _clearComposer(); }

async function _saveEdit(text) {
  const id = _editingId; if (!id || !_adv()) return;
  try {
    await editChatMessage(id, text);
    _cancelEditUi();
    _clearComposer();
    // Si c'était le dernier message d'un groupe/DM, met l'aperçu à jour.
    if (_openId !== ADV) {
      const msgs = _convoMsgs; const last = msgs[msgs.length - 1];
      if (last && last.id === id) updateConvo(_openId, { lastText: text }).catch(() => {});
    }
  } catch (e) { console.warn('[chat] edit', e?.code || e); showNotif('Modification refusée — règles Firestore ?', 'error'); }
}

async function chatDeleteMsg(btn) {
  const id = btn?.dataset?.msg; if (!id) return;
  const msgs = _openId === ADV ? _advMsgs : _convoMsgs;
  const m = msgs.find(x => x.id === id); if (!m || (m.senderId !== _uid && !STATE.isAdmin)) return;
  if (_deleteArmedId !== id) {
    _deleteArmedId = id;
    clearTimeout(_deleteArmTimer);
    _deleteArmTimer = setTimeout(() => { _deleteArmedId = null; _renderMessages(); }, 3000);
    _closeMsgMenu(); _renderMessages();
    return;
  }
  _deleteArmedId = null; clearTimeout(_deleteArmTimer); _closeMsgMenu();
  if (_editingId === id) chatCancelEdit();
  if (!_adv()) return;
  try {
    await deleteChatMessage(id);   // vraie suppression : le message disparaît
    if (m.imageId) deleteChatImage(m.imageId).catch(() => {});   // blob orphelin
  }
  catch (e) { console.warn('[chat] del', e?.code || e); showNotif('Suppression refusée — règles Firestore ?', 'error'); }
}

// ── Gestion d'un groupe ─────────────────────────────────────────────────────
function chatManage() { const g = _convoById(_openId); if (!g || g.type === 'dm') return; _sheet = 'manage'; _renderSheet(); }
function chatManageBack() { _sheet = null; _renderSheet(); _renderHead(); }

async function chatRenameGroup() {
  const name = (document.getElementById('chat-mng-name')?.value || '').trim();
  if (!name) { showNotif('Le nom ne peut pas être vide.', 'error'); return; }
  if (!_adv()) return;
  try { await updateConvo(_openId, { name }); showNotif('Groupe renommé.', 'success'); }
  catch (e) { console.warn('[chat] rename', e?.code || e); showNotif('Renommage refusé — règles Firestore ?', 'error'); }
}

async function _updateMembers(members, okMsg) {
  if (!_adv()) return;
  try { await updateConvo(_openId, { members }); showNotif(okMsg, 'success'); }
  catch (e) { console.warn('[chat] members', e?.code || e); showNotif('Modification refusée — règles Firestore ?', 'error'); }
}
async function chatAddMember(btn) {
  const u = btn?.dataset?.uid; const g = _convoById(_openId); if (!u || !g) return;
  await _updateMembers([...new Set([...(g.members || []), u])], 'Membre ajouté.');
}
async function chatRemoveMember(btn) {
  const u = btn?.dataset?.uid; const g = _convoById(_openId); if (!u || !g) return;
  await _updateMembers((g.members || []).filter(x => x !== u), 'Membre retiré.');
}

async function chatLeaveGroup() {
  const g = _convoById(_openId); if (!g) return;
  if (!await confirmModal('Quitter ce groupe ?')) return;
  if (!_adv()) return;
  try {
    await updateConvo(_openId, { members: (g.members || []).filter(x => x !== _uid) });
    _sheet = null; _switchConversation(ADV);
    showNotif('Tu as quitté le groupe.', 'success');
  } catch (e) { console.warn('[chat] leave', e?.code || e); showNotif('Impossible de quitter — règles Firestore ?', 'error'); }
}
async function chatDeleteGroup() {
  const g = _convoById(_openId); if (!g || g.createdBy !== _uid) return;
  if (!await confirmModal('Supprimer définitivement ce groupe ?')) return;
  if (!_adv()) return;
  try {
    await deleteConvo(_openId);
    _sheet = null; _switchConversation(ADV);
    showNotif('Groupe supprimé.', 'success');
  } catch (e) { console.warn('[chat] delGroup', e?.code || e); showNotif('Suppression refusée — règles Firestore ?', 'error'); }
}

// ── Menu ⋯ d'un message (réactions + modifier/supprimer) ─────────────────────
// Popover ancré au bouton, ajouté au body (échappe au clip du scroll). Découvrable
// (bouton visible) et compatible tactile — remplace les actions au survol.
let _msgMenuOutside = null;
function _closeMsgMenu() {
  document.getElementById('chat-msg-menu')?.remove();
  if (_msgMenuOutside) { document.removeEventListener('mousedown', _msgMenuOutside, true); _msgMenuOutside = null; }
}
function chatMsgMenu(btn) {
  const id = btn?.dataset?.msg;
  const already = document.getElementById('chat-msg-menu');
  _closeMsgMenu();
  if (already && already.dataset.msg === id) return;   // re-clic = fermer
  if (!id) return;
  const msgs = _openId === ADV ? _advMsgs : _convoMsgs;
  const m = msgs.find(x => x.id === id); if (!m || m.deleted) return;
  const mine = m.senderId === _uid;
  const pop = document.createElement('div');
  pop.id = 'chat-msg-menu'; pop.className = 'chat-msg-menu theme-night'; pop.dataset.msg = id;
  pop.innerHTML = `
    <div class="chat-msg-menu-reacts">${REACTIONS.map(e =>
      `<button type="button" class="chat-act-emo" data-action="chatReact" data-msg="${_esc(id)}" data-emo="${e}" title="Réagir ${e}">${e}</button>`).join('')}</div>
    <button type="button" class="chat-msg-menu-item" data-action="chatReplyMsg" data-msg="${_esc(id)}">↩︎ Répondre</button>
    ${mine ? `<button type="button" class="chat-msg-menu-item" data-action="chatEditMsg" data-msg="${_esc(id)}">✏️ Modifier</button>` : ''}
    ${(mine || STATE.isAdmin) ? `<button type="button" class="chat-msg-menu-item" data-action="chatDeleteMsg" data-msg="${_esc(id)}">🗑️ Supprimer${!mine ? ' (MJ)' : ''}</button>` : ''}`;
  document.body.appendChild(pop);
  const r = btn.getBoundingClientRect();
  const w = pop.offsetWidth || 220, h = pop.offsetHeight || 40;
  pop.style.left = `${Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8))}px`;
  // au-dessus si pas la place en dessous
  pop.style.top = (r.bottom + h + 8 > window.innerHeight) ? `${Math.max(8, r.top - h - 4)}px` : `${r.bottom + 4}px`;
  _msgMenuOutside = (e) => { if (!pop.contains(e.target) && e.target !== btn) _closeMsgMenu(); };
  requestAnimationFrame(() => document.addEventListener('mousedown', _msgMenuOutside, true));
}

// ── Emoji dans la saisie ─────────────────────────────────────────────────────
let _emojiOutside = null;
const _emojiBtn = () => document.querySelector('[data-action="chatEmojiToggle"]');
function _closeEmojiPop() {
  document.getElementById('chat-emoji-pop')?.remove();
  _emojiBtn()?.classList.remove('is-open');
  if (_emojiOutside) { document.removeEventListener('mousedown', _emojiOutside, true); _emojiOutside = null; }
}
// Récents (localStorage) : la ligne du haut du picker.
function _emojiRecents() { try { return JSON.parse(localStorage.getItem('chat-emoji-recents') || '[]'); } catch { return []; } }
function _pushEmojiRecent(emo) {
  const r = [emo, ..._emojiRecents().filter(x => x !== emo)].slice(0, 16);
  localStorage.setItem('chat-emoji-recents', JSON.stringify(r));
}
const _emojiOptBtn = (e) => `<button type="button" class="chat-emoji-opt" data-action="chatInsertEmoji" data-emo="${e}" title="${e}">${e}</button>`;
function _emojiPickerHtml() {
  const rec = _emojiRecents();
  // Émotes custom :nom: de l'aventure (images), insérées comme balise texte.
  const emoteBlock = _chatEmotes.length
    ? `<div class="chat-emoji-cat"><div class="chat-emoji-catlbl">😄 Émotes</div><div class="chat-emoji-grid chat-emote-grid">${_chatEmotes.map(em =>
        `<button type="button" class="chat-emoji-opt chat-emote-opt" data-action="chatInsertEmote" data-emo=":${_esc(em.name)}:" title=":${_esc(em.name)}:"><img src="${_esc(em.url)}" alt=":${_esc(em.name)}:" loading="lazy"></button>`).join('')}</div></div>`
    : '';
  const recBlock = rec.length
    ? `<div class="chat-emoji-cat"><div class="chat-emoji-catlbl">🕘 Récents</div><div class="chat-emoji-grid">${rec.map(_emojiOptBtn).join('')}</div></div>` : '';
  const cats = EMOJI_CATS.map(c =>
    `<div class="chat-emoji-cat"><div class="chat-emoji-catlbl">${_esc(c.label)}</div><div class="chat-emoji-grid">${c.emojis.map(_emojiOptBtn).join('')}</div></div>`).join('');
  return emoteBlock + recBlock + cats;
}

// Popover ancré au body + positionné en JS (comme le menu ⋯) → indépendant du
// flux du formulaire : s'affiche juste au-dessus du bouton 😊, ne décale rien.
function chatEmojiToggle() {
  _closeDicePop();
  if (document.getElementById('chat-emoji-pop')) { _closeEmojiPop(); return; }
  const btn = _emojiBtn(); if (!btn) return;
  const pop = document.createElement('div');
  pop.id = 'chat-emoji-pop'; pop.className = 'chat-emoji-pop theme-night';
  pop.innerHTML = _emojiPickerHtml();
  document.body.appendChild(pop);
  btn.classList.add('is-open');
  const r = btn.getBoundingClientRect();
  const w = pop.offsetWidth || 300, h = pop.offsetHeight || 300;
  pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
  pop.style.top = `${Math.max(8, r.top - h - 8)}px`;   // au-dessus du bouton
  _emojiOutside = (e) => { if (!pop.contains(e.target) && e.target !== btn && !btn.contains(e.target)) _closeEmojiPop(); };
  requestAnimationFrame(() => document.addEventListener('mousedown', _emojiOutside, true));
}
let _diceOutside = null;
function _closeDicePop() {
  document.getElementById('chat-dice-pop')?.remove();
  if (_diceOutside) { document.removeEventListener('mousedown', _diceOutside, true); _diceOutside = null; }
}
function chatDiceToggle() {
  _closeEmojiPop();
  if (document.getElementById('chat-dice-pop')) { _closeDicePop(); return; }
  const btn = document.querySelector('[data-action="chatDiceToggle"]'); if (!btn) return;
  const pop = document.createElement('div');
  pop.id = 'chat-dice-pop'; pop.className = 'chat-dice-pop theme-night';
  pop.innerHTML = `<h4>Lancer rapide</h4><div>${[4, 6, 8, 10, 12, 20, 100].map(faces => `<button type="button" data-action="chatQuickRoll" data-die="${faces}">d${faces}</button>`).join('')}</div><p>Ou tape <code>/roll 2d6+3</code> dans le message.</p>`;
  document.body.appendChild(pop);
  const rect = btn.getBoundingClientRect(), width = pop.offsetWidth || 300, height = pop.offsetHeight || 120;
  pop.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
  pop.style.top = `${Math.max(8, rect.top - height - 8)}px`;
  _diceOutside = e => { if (!pop.contains(e.target) && !btn.contains(e.target)) _closeDicePop(); };
  requestAnimationFrame(() => document.addEventListener('mousedown', _diceOutside, true));
}
function chatQuickRoll(btn) {
  const faces = Math.max(2, parseInt(btn?.dataset?.die, 10) || 20);
  const roll = _rollDice(`1d${faces}`); if (!roll) return;
  _closeDicePop(); _sendRoll(roll);
}
// Composer = div contenteditable : les émotes y sont des <img> (data-emote).
// Sérialisation → texte + balises :nom: (émotes) + \n (sauts de ligne).
function _composerEl() { return document.getElementById('chat-input'); }
function _composerText() {
  const el = _composerEl(); if (!el) return '';
  let out = '';
  const walk = (node) => node.childNodes.forEach(n => {
    if (n.nodeType === 3) out += n.nodeValue;
    else if (n.nodeName === 'IMG') out += n.dataset.emote || '';
    else if (n.nodeName === 'BR') out += '\n';
    else if (n.nodeType === 1 && n.dataset && n.dataset.uid) out += `@[${n.dataset.uid}]`;   // mention
    else walk(n);
  });
  walk(el);
  return out.trim().slice(0, 1000);
}
function _clearComposer() { const el = _composerEl(); if (el) el.innerHTML = ''; }
function _setComposer(text) { const el = _composerEl(); if (el) { el.innerHTML = _mentionsToTokens(_applyChatEmotes(_esc(text || ''))); el.focus(); } }
function _insertNodeAtCursor(node) {
  const el = _composerEl(); if (!el) return;
  el.focus();
  const sel = window.getSelection();
  if (sel && sel.rangeCount && el.contains(sel.anchorNode)) {
    const range = sel.getRangeAt(0);
    range.deleteContents(); range.insertNode(node);
    range.setStartAfter(node); range.collapse(true);
    sel.removeAllRanges(); sel.addRange(range);
  } else {
    el.appendChild(node);
  }
}
function _insertText(str) { _insertNodeAtCursor(document.createTextNode(str)); }
function chatInsertEmoji(btn) {
  const emo = btn?.dataset?.emo; if (!emo) return;
  _insertText(emo);
  _pushEmojiRecent(emo);   // remonté dans « Récents » à la prochaine ouverture
}
// Clic sur une émote → l'insère dans le composer sous forme d'IMAGE (pas de texte
// :nom: visible). L'envoi se fait à la validation (Entrée / bouton ➤).
function chatInsertEmote(btn) {
  const tag = btn?.dataset?.emo; if (!tag) return;
  const em = _chatEmotes.find(e => `:${e.name}:` === tag); if (!em) return;
  const img = document.createElement('img');
  img.className = 'chat-emote-inline'; img.dataset.emote = tag; img.src = em.url; img.alt = tag;
  _insertNodeAtCursor(img);
  _signalTyping();
}

// ── Autocomplétion @mention ──────────────────────────────────────────────────
function _mentionQuery() {
  const el = _composerEl(); if (!el) return null;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return null;
  const node = sel.anchorNode;
  if (!node || node.nodeType !== 3 || !el.contains(node)) return null;
  const before = node.nodeValue.slice(0, sel.anchorOffset);
  const m = before.match(/(?:^|\s)@([\p{L}0-9_]{0,20})$/u);
  if (!m) return null;
  return { q: m[1], node, from: sel.anchorOffset - m[1].length - 1, to: sel.anchorOffset };
}
function _closeMentionMenu() {
  document.getElementById('chat-mention-menu')?.remove();
  _mentionQ = null;
  if (_mentionOutside) { document.removeEventListener('mousedown', _mentionOutside, true); _mentionOutside = null; }
}
function _renderMentionMenu(mq) {
  const ql = mq.q.toLowerCase();
  // Cible : membres de la conversation (groupe/DM) ; tout le monde en chat d'aventure.
  const pool = _openId === ADV
    ? _advMembers()
    : (_convoById(_openId)?.members || []).filter(u => u && u !== _uid && !_ghosts.has(u));
  const members = pool.map(u => ({ u, name: _nameOf(u) }))
    .filter(x => !ql || x.name.toLowerCase().includes(ql)).slice(0, 6);
  _closeMentionMenu();
  if (!members.length) return;
  _mentionQ = mq; _mentionIndex = 0;
  const el = _composerEl(); if (!el) return;
  const pop = document.createElement('div');
  pop.id = 'chat-mention-menu'; pop.className = 'chat-mention-menu theme-night';
  pop.innerHTML = members.map((x, index) =>
    `<button type="button" class="chat-mention-item${index === 0 ? ' is-active' : ''}" data-action="chatPickMention" data-uid="${_esc(x.u)}">
       <img class="chat-member-av" src="${_esc(avatarSrcOf(_profileOf(x.u)))}" alt="">
       <span class="chat-member-name">${_esc(x.name)}</span>
     </button>`).join('');
  document.body.appendChild(pop);
  const r = el.getBoundingClientRect();
  const w = pop.offsetWidth || 220, h = pop.offsetHeight || 40;
  pop.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
  pop.style.top = `${Math.max(8, r.top - h - 6)}px`;
  _mentionOutside = (e) => { if (!pop.contains(e.target) && !el.contains(e.target)) _closeMentionMenu(); };
  requestAnimationFrame(() => document.addEventListener('mousedown', _mentionOutside, true));
}
function chatPickMention(btn) {
  const uid = btn?.dataset?.uid, mq = _mentionQ; if (!uid || !mq) return;
  const range = document.createRange();
  try { range.setStart(mq.node, mq.from); range.setEnd(mq.node, mq.to); } catch { _closeMentionMenu(); return; }
  range.deleteContents();
  const span = document.createElement('span');
  span.className = 'chat-mention'; span.contentEditable = 'false'; span.dataset.uid = uid; span.textContent = '@' + _nameOf(uid);
  range.insertNode(span);
  const sp = document.createTextNode(' '); span.after(sp);
  const sel = window.getSelection(); const r2 = document.createRange();
  r2.setStartAfter(sp); r2.collapse(true); sel.removeAllRanges(); sel.addRange(r2);
  _closeMentionMenu();
  _composerEl()?.focus();
}
function _onComposerInput() {
  _signalTyping();
  _saveDraft();
  const composer = _composerEl();
  if (composer) {
    composer.style.height = 'auto';
    composer.style.height = `${Math.min(140, Math.max(24, composer.scrollHeight))}px`;
  }
  const mq = _mentionQuery();
  if (mq) _renderMentionMenu(mq); else _closeMentionMenu();
}

// ── Répondre / citer ─────────────────────────────────────────────────────────
function _showReplyBar() {
  const bar = document.getElementById('chat-reply-bar'); if (!bar || !_replyTo) return;
  bar.innerHTML = `${_chatIcon('reply')}<span>Réponse à <b>${_esc(_replyTo.senderName || '')}</b> — ${_esc(_replyTo.text || '📷 Image')}</span><button type="button" data-action="chatCancelReply" aria-label="Annuler la réponse">${_chatIcon('close')}</button>`;
  bar.removeAttribute('hidden');
}
function _clearReply() {
  _replyTo = null;
  const bar = document.getElementById('chat-reply-bar'); if (bar) { bar.innerHTML = ''; bar.setAttribute('hidden', ''); }
}
function chatCancelReply() { _clearReply(); }
function chatReplyMsg(btn) {
  const id = btn?.dataset?.msg; if (!id) return;
  _closeMsgMenu();
  const msgs = _openId === ADV ? _advMsgs : _convoMsgs;
  const m = msgs.find(x => x.id === id); if (!m || m.deleted) return;
  _replyTo = { id, senderName: m.senderName || _nameOf(m.senderId), text: (m.text || (m.image ? '📷 Image' : '')).slice(0, 120) };
  _showReplyBar();
  document.getElementById('chat-input')?.focus();
}

// ── Recherche / image / son ──────────────────────────────────────────────────
function chatSearchToggle() {
  _searchOpen = !_searchOpen;
  if (!_searchOpen) _searchQ = '';
  _renderHead();
  const bar = document.getElementById('chat-search');
  if (bar) { if (_searchOpen) bar.removeAttribute('hidden'); else bar.setAttribute('hidden', ''); }
  _renderMessages();
  if (_searchOpen) document.getElementById('chat-search-inp')?.focus();
}
function chatPickImage() { document.getElementById('chat-file')?.click(); }
function chatRollHint() { const el = _composerEl(); if (!el) return; el.focus(); _insertText('/roll 1d20'); }
function chatScrollBottom() {
  const list = document.getElementById('chat-msgs'); if (list) list.scrollTop = list.scrollHeight;
  _hideNewPill();
}
// Charge une page plus ancienne (seuls ces messages sont lus).
function chatLoadMore() {
  (_openId === ADV ? _advThread : _convoThread)?.loadMore();
}
// Clic sur une citation → défile jusqu'au message d'origine + flash.
function chatJumpTo(btn) {
  const id = btn?.dataset?.msg; if (!id) return;
  let el = null;
  try { el = document.querySelector(`.chat-msg[data-mid="${CSS.escape(id)}"]`); } catch { el = null; }
  if (!el) { showNotif('Message trop ancien — charge plus haut.', 'info'); return; }
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove('chat-msg--flash'); void el.offsetWidth; el.classList.add('chat-msg--flash');
  setTimeout(() => el.classList.remove('chat-msg--flash'), 1600);
}

// ── Brouillon par conversation (localStorage) ────────────────────────────────
function _draftKey() { return `chat-draft-${_adv()}-${_openId}`; }
function _saveDraft() {
  try {
    if (!_openId || _editingId) return;
    const t = _composerText();
    if (t) localStorage.setItem(_draftKey(), t); else localStorage.removeItem(_draftKey());
  } catch { /* localStorage indispo */ }
}
function _restoreDraft() { try { const d = _openId && localStorage.getItem(_draftKey()); if (d) _setComposer(d); } catch { /* stockage indisponible */ } }
function _clearDraft() { try { localStorage.removeItem(_draftKey()); } catch { /* stockage indisponible */ } }
function chatToggleMute() {
  _muted = !_muted;
  localStorage.setItem('chat-muted', _muted ? '1' : '0');
  _renderRail(); _renderTab();
}
function chatTogglePin() {
  _pinned = !_pinned;
  localStorage.setItem('chat-drawer-pinned', _pinned ? '1' : '0');
  _renderRail(); _syncPinnedLayout();
}
function chatClearListSearch() {
  _listQ = '';
  if (_view === 'list') _renderList();
}

registerActions({
  chatToggle:      () => chatToggle(),
  chatBack:        () => chatBack(),
  chatOpenConvo:   (btn) => chatOpenConvo(btn),
  chatSwitchConvo: (btn) => chatOpenConvo(btn),
  chatNew:         () => chatNew(),
  chatCreateGroup: () => chatCreateGroup(),
  chatStartDm:     (btn) => chatStartDm(btn),
  chatMsgMenu:     (btn) => chatMsgMenu(btn),
  chatEmojiToggle: () => chatEmojiToggle(),
  chatDiceToggle:  () => chatDiceToggle(),
  chatQuickRoll:   (btn) => chatQuickRoll(btn),
  chatInsertEmoji: (btn) => chatInsertEmoji(btn),
  chatInsertEmote: (btn) => chatInsertEmote(btn),
  chatPickMention: (btn) => chatPickMention(btn),
  chatReplyMsg:    (btn) => chatReplyMsg(btn),
  chatCancelReply: () => chatCancelReply(),
  chatSearchToggle:() => chatSearchToggle(),
  chatPickImage:   () => chatPickImage(),
  chatRollHint:    () => chatRollHint(),
  chatScrollBottom:() => chatScrollBottom(),
  chatLoadMore:    () => chatLoadMore(),
  chatJumpTo:      (btn) => chatJumpTo(btn),
  chatToggleMute:  () => chatToggleMute(),
  chatTogglePin:   () => chatTogglePin(),
  chatClearListSearch: () => chatClearListSearch(),
  chatReact:       (btn) => chatReact(btn),
  chatEditMsg:     (btn) => chatEditMsg(btn),
  chatDeleteMsg:   (btn) => chatDeleteMsg(btn),
  chatCancelEdit:  () => chatCancelEdit(),
  chatManage:      () => chatManage(),
  chatManageBack:  () => chatManageBack(),
  chatRenameGroup: () => chatRenameGroup(),
  chatAddMember:   (btn) => chatAddMember(btn),
  chatRemoveMember:(btn) => chatRemoveMember(btn),
  chatLeaveGroup:  () => chatLeaveGroup(),
  chatDeleteGroup: () => chatDeleteGroup(),
});
