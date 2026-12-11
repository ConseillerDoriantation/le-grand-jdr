// ══════════════════════════════════════════════
// NOTIFICATIONS — Toast système
// ══════════════════════════════════════════════

import { STATE } from '../core/state.js';
import { lsJson } from './local-storage.js';
import { resolveChannel } from './notification-prefs.js';

const OS_NOTIF_TITLE = 'Le Grand JDR';

let _timer = null;
let _hideAt = 0;
let _remaining = 0;
let _activeToastAction = null;
const HISTORY_LIMIT = 30;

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

function _historyKey() {
  return `jdr-notifications:${STATE.user?.uid || 'anonymous'}:${STATE.adventure?.id || 'global'}`;
}

function _readKey() {
  return `${_historyKey()}:read`;
}

function _dispatchHistoryChanged() {
  if (typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    document.dispatchEvent(new CustomEvent('app:notifications-changed', {
      detail: { key: _historyKey() },
    }));
  }
}

export function getNotificationHistory() {
  return lsJson.get(_historyKey(), []) || [];
}

export function getUnreadNotificationCount() {
  const readAt = Number(lsJson.get(_readKey(), 0)) || 0;
  return getNotificationHistory().filter(item => Number(item.at) > readAt).length;
}

export function markNotificationsRead() {
  const newestAt = Number(getNotificationHistory()[0]?.at) || Date.now();
  lsJson.set(_readKey(), newestAt);
  _dispatchHistoryChanged();
}

export function clearNotificationHistory() {
  lsJson.set(_historyKey(), []);
  lsJson.set(_readKey(), Date.now());
  _dispatchHistoryChanged();
}

export function recordNotification(msg, type = 'info', opts = {}) {
  const message = String(msg || '').trim();
  if (!message) return;
  const history = getNotificationHistory();
  if (opts.id && history.some(item => item.id === opts.id)) return;
  const previous = history[0];
  const now = Number(opts.at) || Date.now();
  if (previous?.message === message && previous?.type === type && now - previous.at < 2000) return;
  const normalizedType = ['success', 'error', 'warning', 'info'].includes(type) ? type : 'info';
  history.unshift({
    id: opts.id || `${now}-${Math.random().toString(36).slice(2, 7)}`,
    message,
    type: normalizedType,
    at: now,
    page: opts.page || '',
    sub: opts.sub || '',
  });
  lsJson.set(_historyKey(), history.slice(0, HISTORY_LIMIT));
  _dispatchHistoryChanged();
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
 *   action   — { label, onClick } : bouton d'action dans le toast (ex. « ↺ Annuler »)
 *   duration — durée d'affichage en ms (défaut : 3000, ou 6000 pour error/warning)
 */
export function showNotif(msg, type = 'success', opts = {}) {
  const el = document.getElementById('notif');
  if (!el) return;
  _bindToastQol(el);
  if (opts.history !== false) recordNotification(msg, type, opts.historyMeta || {});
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
 * Renvoie true si une notification a été émise.
 */
export function fireOsNotification({ title, body, tag } = {}) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return false;
    if (!document.hidden) return false;
    const n = new Notification(title || OS_NOTIF_TITLE, { body: body || '', tag: tag || 'grandjdr' });
    n.onclick = () => { try { window.focus(); } catch { /* focus refusé */ } n.close(); };
    return true;
  } catch { /* best-effort */ return false; }
}

/**
 * Événement applicatif routé selon les PRÉFÉRENCES de l'utilisateur (catégorie,
 * cf. notification-prefs.js). Chemin générique des événements « hors chat » :
 *   inapp → entrée d'historique 🔔 (+ toast si l'onglet est visible)
 *   os    → en plus, notification bureau si l'onglet est en arrière-plan
 * Si l'utilisateur a mis la catégorie sur « Rien », on ne fait rien.
 * `opts` : { message, type, page, sub, id, osTitle, osBody, osTag, duration }.
 */
export function notifyEvent(category, opts = {}) {
  const message = String(opts.message || '').trim();
  if (!message) return;
  const { inApp, os } = resolveChannel(category);
  if (!inApp && !os) return;
  const type = opts.type || 'info';
  if (inApp) {
    recordNotification(message, type, { id: opts.id, page: opts.page, sub: opts.sub });
    if (!document.hidden) showNotif(message, type, { history: false, duration: opts.duration });
  }
  if (os) fireOsNotification({ title: opts.osTitle || OS_NOTIF_TITLE, body: opts.osBody || message, tag: opts.osTag || `grandjdr-${category}` });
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
