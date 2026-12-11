// ══════════════════════════════════════════════
// NOTIFICATIONS : toast système + historique 🔔
//
// Deux usages bien séparés :
//   showNotif()   → retour IMMÉDIAT d'une action (« Sauvegardé », erreur…) :
//                   toast éphémère, n'entre PAS dans l'historique (sauf opt-in
//                   `historyMeta`) ; sinon il noie les vrais événements.
//   notifyEvent() → ÉVÉNEMENT de l'aventure (vente, séance, quête…) : routé par
//                   les préférences (notification-prefs.js), consigné et
//                   catégorisé dans l'historique 🔔 (notification-center.js).
// ══════════════════════════════════════════════

import { STATE } from '../core/state.js';
import { lsJson } from './local-storage.js';
import { categoryDef, isNotifPaused, resolveChannel } from './notification-prefs.js';
import { receivedAt } from './notification-feed.js';

const OS_NOTIF_TITLE = 'Le Grand JDR';

let _timer = null;
let _hideAt = 0;
let _remaining = 0;
let _activeToastAction = null;
const HISTORY_LIMIT = 50;

function _hideToast(el) {
  clearTimeout(_timer);
  _timer = null;
  _hideAt = 0;
  _remaining = 0;
  _activeToastAction = null;
  el?.classList.remove('show');
}

function _scheduleHide(el, duration) {
  clearTimeout(_timer);
  _remaining = Math.max(300, Number(duration) || 3000);
  _hideAt = Date.now() + _remaining;
  _timer = setTimeout(() => _hideToast(el), _remaining);
}

function _pauseHide() {
  if (!_timer) return;
  _remaining = Math.max(300, _hideAt - Date.now());
  clearTimeout(_timer);
  _timer = null;
}

function _resumeHide(el) {
  if (_timer || !el?.classList.contains('show')) return;
  _scheduleHide(el, _remaining || 1200);
}

function _bindToastQol(el) {
  if (el.dataset.qolBound === 'true') return;
  el.dataset.qolBound = 'true';
  el.setAttribute('aria-atomic', 'true');
  el.addEventListener('mouseenter', _pauseHide);
  el.addEventListener('mouseleave', () => _resumeHide(el));
  el.addEventListener('focusin', _pauseHide);
  el.addEventListener('focusout', (event) => {
    if (!el.contains(event.relatedTarget)) _resumeHide(el);
  });
}

function _runToastAction(el) {
  const action = _activeToastAction;
  if (!action || !el?.classList.contains('show')) return false;
  _activeToastAction = null;
  _hideToast(el);
  Promise.resolve(action()).catch(err => notifySaveError(err, "L'action n'a pas pu être annulée."));
  return true;
}

export function triggerLatestNotificationAction() {
  return _runToastAction(document.getElementById('notif'));
}

// v2 : les événements catégorisés sont séparés des anciens retours d'action.
function _scope() {
  return `${STATE.user?.uid || 'anonymous'}:${STATE.adventure?.id || 'global'}`;
}

function _historyKey() {
  return `jdr-notifications:v2:${_scope()}`;
}

function _readKey() {
  return `${_historyKey()}:read`;
}

// La v1 ne stockait pas la catégorie : on récupère uniquement les événements
// reconnaissables. La copie d'origine reste intacte ; une liste v2 même vide
// empêche toute réimportation après « Tout effacer ».
function _migrateLegacyHistory(key) {
  const legacyKey = `jdr-notifications:${_scope()}`;
  const legacy = lsJson.get(legacyKey);
  if (!Array.isArray(legacy)) return [];
  const history = legacy.flatMap(item => {
    if (typeof item?.message !== 'string' || !Number.isFinite(Number(item.at))) return [];
    const message = item.message.trim();
    const cat = item.page === 'bastion' || String(item.id || '').startsWith('wall:') ? 'bastion'
      : /^🗓️? .*(mis à jour (ses|leurs) dispos)/u.test(message) ? 'availability'
      : /^🗓️? (Séance programmée|\d+ séances programmées)/u.test(message) ? 'session'
      : /^💰 .*(a reçu \d+|or reçus)/u.test(message) ? 'loot'
      : /^🧭 (Quête terminée|\d+ quêtes terminées)/u.test(message) ? 'quest'
      : /^🏆 (Nouveau haut-fait|\d+ nouveaux hauts-faits)/u.test(message) ? 'achievement'
      : /^✨ (Un sort est à valider|\d+ sorts sont à valider)/u.test(message) ? 'spellReview'
      : '';
    if (!cat) return [];
    const icon = categoryDef(cat)?.icon;
    return [{ ...item, cat, message: icon && message.startsWith(icon) ? message.slice(icon.length).trim() : message }];
  }).slice(0, HISTORY_LIMIT);
  lsJson.set(key, history);
  const readAt = Number(lsJson.get(`${legacyKey}:read`, 0)) || 0;
  if (readAt && !lsJson.get(_readKey())) lsJson.set(_readKey(), readAt);
  return history;
}

function _dispatchHistoryChanged() {
  if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    document.dispatchEvent(new CustomEvent('app:notifications-changed', {
      detail: { key: _historyKey() },
    }));
  }
}

export function getNotificationHistory() {
  const key = _historyKey();
  const history = lsJson.get(key);
  return Array.isArray(history) ? history : _migrateLegacyHistory(key);
}

/** Moment du dernier passage dans le panneau 🔔 (0 = jamais). */
export function getNotificationReadAt() {
  return Number(lsJson.get(_readKey(), 0)) || 0;
}

// « Non lu » = REÇU après le dernier passage (`rcv`), pas daté après : un
// événement ancien livré en retard (mur du Bastion hors ligne) compte encore.
export function getUnreadNotificationCount() {
  const history = getNotificationHistory();
  const readAt = getNotificationReadAt();
  return history.filter(item => receivedAt(item) > readAt).length;
}

export function markNotificationsRead() {
  const newest = getNotificationHistory().reduce((max, item) => Math.max(max, receivedAt(item)), 0);
  const saved = lsJson.set(_readKey(), Math.max(Date.now(), newest));
  if (saved) _dispatchHistoryChanged();
  return saved;
}

/** Vide l'historique de l'aventure courante. Renvoie une fonction d'annulation. */
export function clearNotificationHistory() {
  const key = _historyKey();
  const cleared = getNotificationHistory();
  lsJson.set(key, []);
  lsJson.set(_readKey(), Date.now());
  _dispatchHistoryChanged();
  return () => {
    if (key !== _historyKey()) return; // aventure changée entre-temps
    const current = getNotificationHistory();
    const ids = new Set(current.map(item => item.id));
    lsJson.set(key, [...current, ...cleared.filter(item => !ids.has(item.id))].slice(0, HISTORY_LIMIT));
    _dispatchHistoryChanged();
  };
}

/**
 * Consigne une entrée dans l'historique 🔔. `opts` : { id (dédoublonnage),
 * at (moment de l'événement, défaut maintenant), page, sub (cible « Voir »),
 * cat (catégorie de notification-prefs.js) }.
 */
export function recordNotification(msg, type = 'info', opts = {}) {
  const message = String(msg || '').trim();
  if (!message) return false;
  const history = getNotificationHistory();
  if (opts.id && history.some(item => item.id === opts.id)) return false;
  const previous = history[0];
  const rcv = Math.max(Date.now(), getNotificationReadAt() + 1, receivedAt(previous) + 1);
  if (!opts.id && previous?.message === message && previous.type === type
      && previous.cat === (opts.cat || '') && rcv - receivedAt(previous) < 2000) return false;
  const normalizedType = ['success', 'error', 'warning', 'info'].includes(type) ? type : 'info';
  history.unshift({
    id: opts.id || `${rcv}-${Math.random().toString(36).slice(2, 7)}`,
    message,
    type: normalizedType,
    at: Number.isFinite(Number(opts.at)) && Number(opts.at) ? Number(opts.at) : Date.now(),
    rcv,
    page: opts.page || '',
    sub: opts.sub || '',
    cat: opts.cat || '',
  });
  lsJson.set(_historyKey(), history.slice(0, HISTORY_LIMIT));
  _dispatchHistoryChanged();
  return true;
}

/** Ouvre la cible d'une notification (page + sous-route). Import paresseux : pas de cycle. */
export function openNotificationTarget({ page, sub } = {}) {
  if (!page) return Promise.resolve();
  return import('../core/navigation.js')
    .then(({ navigate }) => navigate(page, { sub: sub || null }))
    .catch(err => console.warn('[notifications] ouverture de la cible', err));
}

// Durée d'affichage par défaut d'un toast. Les erreurs et avertissements portent
// le message le plus long et le plus important (ex. erreur Firestore détaillée) :
// on les laisse plus longtemps à l'écran. Une durée explicite a toujours priorité.
// (Le survol/focus met déjà la fermeture en pause — cf. _pauseHide.)
export function toastDuration(type, explicit) {
  if (explicit) return explicit;
  return (type === 'error' || type === 'warning') ? 6000 : 3000;
}

/**
 * Toast. `opts` (optionnel) :
 *   action      → { label, onClick } : bouton d'action (ex. « ↺ Annuler »), aussi déclenché par Ctrl+Z
 *   link        → { label, onClick } : lien de navigation (ex. « Voir »), jamais déclenché par Ctrl+Z
 *   duration    → durée d'affichage en ms (défaut : 3000, ou 6000 pour error/warning)
 *   historyMeta → { cat, page, sub, id } : consigne AUSSI le toast dans l'historique 🔔
 *                 (opt-in ; par défaut un toast n'y entre pas). `history` : obsolète, ignoré.
 */
export function showNotif(msg, type = 'success', opts = {}) {
  const el = document.getElementById('notif');
  if (!el) return;
  _bindToastQol(el);
  if (opts.historyMeta) recordNotification(msg, type, opts.historyMeta);
  // Erreurs/avertissements : annonce assertive (lecteurs d'écran) posée AVANT le
  // changement de texte pour que la zone « live » l'énonce aussitôt.
  const urgent = type === 'error' || type === 'warning';
  el.setAttribute('role', urgent ? 'alert' : 'status');
  el.setAttribute('aria-live', urgent ? 'assertive' : 'polite');
  el.textContent = msg;
  _activeToastAction = typeof opts.action?.onClick === 'function' ? opts.action.onClick : null;
  if (opts.action?.label && typeof opts.action.onClick === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'notif-action';
    btn.textContent = opts.action.label;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      _runToastAction(el);
    }, { once: true });
    el.appendChild(btn);
  }
  if (opts.link?.label && typeof opts.link.onClick === 'function') {
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'notif-action notif-link';
    link.textContent = opts.link.label;
    link.addEventListener('click', (e) => {
      e.stopPropagation();
      _hideToast(el);
      opts.link.onClick();
    }, { once: true });
    el.appendChild(link);
  }
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'notif-close';
  close.setAttribute('aria-label', 'Fermer la notification');
  close.title = 'Fermer';
  close.textContent = '×';
  close.addEventListener('click', (event) => {
    event.stopPropagation();
    _hideToast(el);
  }, { once: true });
  el.appendChild(close);
  el.className   = `notif ${type} show`;
  _scheduleHide(el, toastDuration(type, opts.duration));
}

/**
 * Notification bureau (OS), best-effort. Ne s'affiche que si l'API existe, la
 * permission est accordée ET l'onglet est en arrière-plan (sinon l'in-app suffit).
 * Un clic ramène sur l'onglet et ouvre `target` ({ page, sub }) s'il est fourni.
 * Renvoie true si une notification a été émise.
 */
export function fireOsNotification({ title, body, tag, target } = {}) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return false;
    if (!document.hidden) return false;
    const n = new Notification(title || OS_NOTIF_TITLE, { body: body || '', tag: tag || 'grandjdr' });
    n.onclick = () => {
      try { window.focus(); } catch { /* focus refusé */ }
      n.close();
      if (target?.page) void openNotificationTarget(target);
    };
    return true;
  } catch { /* best-effort */ return false; }
}

/** Texte du toast d'un événement : icône de sa catégorie en tête (sans doublon). */
export function eventToastText(category, message) {
  const icon = categoryDef(category)?.icon || '';
  return icon && !message.startsWith(icon) ? `${icon} ${message}` : message;
}

/**
 * Événement applicatif routé selon les PRÉFÉRENCES de l'utilisateur (catégorie,
 * cf. notification-prefs.js). Chemin générique des événements « hors chat » :
 *   inapp → entrée d'historique 🔔 catégorisée (+ toast si l'onglet est visible)
 *   os    → en plus, notification bureau si l'onglet est en arrière-plan
 * « Rien » → aucune trace. « Ne pas déranger » → historique seulement.
 * `message` sans emoji de tête : l'icône vient de la catégorie (toast, panneau).
 * `opts` : { message, type, page, sub, id, osTitle, osBody, osTag, duration }.
 */
export function notifyEvent(category, opts = {}) {
  const message = String(opts.message || '').trim();
  if (!message) return;
  const { inApp, os } = resolveChannel(category);
  if (!inApp && !os) return;
  const type = opts.type || 'info';
  const target = opts.page ? { page: opts.page, sub: opts.sub || '' } : null;
  if (!recordNotification(message, type, { id: opts.id, at: opts.at, page: opts.page, sub: opts.sub, cat: category })) return;
  if (isNotifPaused()) return;
  if (inApp && !document.hidden) {
    showNotif(eventToastText(category, message), type, {
      duration: opts.duration,
      link: target ? { label: 'Voir', onClick: () => openNotificationTarget(target) } : null,
    });
  }
  if (os) fireOsNotification({ title: opts.osTitle || OS_NOTIF_TITLE, body: opts.osBody || message, tag: opts.osTag || `grandjdr-${category}`, target });
}

/**
 * Loggue une erreur de sauvegarde et affiche un toast.
 * Centralise le pattern try/catch présent dans toutes les features.
 * Si l'erreur a un code Firebase reconnaissable, le toast l'expose pour aider au diag.
 */
export function notifySaveError(e, message = 'Erreur de sauvegarde. Réessaie.') {
  console.error('[save]', e);
  // Détection des causes fréquentes pour un toast plus parlant
  const raw = String(e?.message || e || '').toLowerCase();
  const code = e?.code || '';
  let hint = '';
  if (code === 'permission-denied' || raw.includes('permission-denied')) {
    hint = 'Permissions Firestore insuffisantes.';
  } else if (raw.includes('size') && (raw.includes('1 mib') || raw.includes('limit') || raw.includes('1048487'))) {
    hint = 'Document trop volumineux (limite Firestore 1 MiB) — réduis l\'inventaire ou les notes.';
  } else if (code === 'unavailable' || raw.includes('offline') || raw.includes('unavailable')) {
    hint = 'Hors-ligne ou serveur indisponible.';
  } else if (code === 'invalid-argument' || raw.includes('nested arrays') || raw.includes('invalid data')) {
    hint = 'Données invalides (tableaux imbriqués ou champ corrompu).';
  } else if (code) {
    hint = `(${code})`;
  }
  showNotif(hint ? `${message} ${hint}` : message, 'error');
  // Signal global pour le bandeau persistant « sauvegarde non enregistrée »
  // (shared/save-status.js). Découplé via événement : pas d'import croisé.
  if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
    document.dispatchEvent(new CustomEvent('app:data-write-failed', { detail: { code: code || '' } }));
  }
}
