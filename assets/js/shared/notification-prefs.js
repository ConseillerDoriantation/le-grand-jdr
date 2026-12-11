// ══════════════════════════════════════════════════════════════════════════════
// NOTIFICATION-PREFS — Préférences de notification PAR UTILISATEUR (par appareil)
//
// Chaque utilisateur choisit, pour chaque catégorie d'événement, un canal :
//   'off'   → rien
//   'inapp' → toast + historique 🔔 (pour le chat : aperçu, son et pulsation de la bulle)
//   'os'    → en plus, notification bureau quand l'onglet est en arrière-plan
// + « Ne pas déranger » (pause globale) : plus aucun toast, son ni alerte bureau,
//   mais l'historique 🔔 continue de tout consigner (cf. notifyEvent).
//
// Stockage localStorage par uid (pas Firestore : la permission bureau est déjà
// propre à l'appareil, et on ne veut aucune lecture/écriture facturée). La
// résolution de canal et le filtrage par rôle sont PURS → testés sous Node
// (tests/notification-prefs.test.js).
// ══════════════════════════════════════════════════════════════════════════════

import { STATE } from '../core/state.js';
import { lsJson } from './local-storage.js';

export const NOTIF_CHANNELS = ['off', 'inapp', 'os'];

// Registre des catégories (l'ordre est celui des réglages et des filtres du panneau 🔔).
//   role : 'all' | 'mj' | 'player' — qui voit la catégorie dans ses réglages.
//   wired: true = reliée à des événements réels ; false = à venir (masquée des réglages).
//   default: canal par défaut tant que l'utilisateur n'a rien choisi.
//   desc : ce qui déclenche VRAIMENT la notification (cf. watchers de global-qol.js).
export const NOTIF_CATEGORIES = [
  { id: 'chat',         icon: '💬', label: 'Messagerie',        desc: 'Nouveau message : aperçu à l’écran et son',       role: 'all',    wired: true,  default: 'os' },
  { id: 'bastion',      icon: '🏰', label: 'Mur du Bastion',    desc: 'Ventes, enchères et mentions qui te concernent',   role: 'all',    wired: true,  default: 'inapp' },
  { id: 'session',      icon: '🗓️', label: 'Séances',           desc: 'Une séance est programmée ou déplacée',            role: 'all',    wired: true,  default: 'inapp' },
  { id: 'loot',         icon: '💰', label: 'Or reçu',           desc: 'Ton personnage reçoit de l’or (hors ventes)',      role: 'all',    wired: true,  default: 'inapp' },
  { id: 'achievement',  icon: '🏆', label: 'Hauts-faits',       desc: 'Un nouveau haut-fait est dévoilé',                 role: 'all',    wired: true,  default: 'inapp' },
  { id: 'quest',        icon: '🧭', label: 'Quêtes terminées',  desc: 'Une de tes quêtes est marquée terminée',           role: 'all',    wired: true,  default: 'inapp' },
  { id: 'spellReview',  icon: '✨', label: 'Sorts à valider',   desc: 'Un joueur t’envoie un sort à valider',             role: 'mj',     wired: true,  default: 'inapp' },
  { id: 'availability', icon: '📋', label: 'Dispos & sondages', desc: 'Un joueur met à jour ses disponibilités',          role: 'mj',     wired: true,  default: 'inapp' },
];

const _BY_ID = new Map(NOTIF_CATEGORIES.map(c => [c.id, c]));

// ── Pur (aucun accès STATE / localStorage / DOM) ─────────────────────────────

/** Définition d'une catégorie (ou null si inconnue). */
export function categoryDef(id) {
  return _BY_ID.get(id) || null;
}

/** La catégorie de rôle `role` est-elle visible pour un MJ / un joueur ? */
export function roleAllows(role, isAdmin) {
  if (role === 'mj') return !!isAdmin;
  if (role === 'player') return !isAdmin;
  return true; // 'all'
}

/** Catégories à afficher pour ce rôle (option : seulement celles déjà reliées). */
export function categoriesForRole(isAdmin, { wiredOnly = false } = {}) {
  return NOTIF_CATEGORIES.filter(c => (!wiredOnly || c.wired) && roleAllows(c.role, isAdmin));
}

/** Décompose un canal en drapeaux. `os` implique `inApp`. */
export function channelFlags(value, fallback = 'inapp') {
  const v = NOTIF_CHANNELS.includes(value) ? value : fallback;
  return { value: v, inApp: v === 'inapp' || v === 'os', os: v === 'os' };
}

// ── Stockage par utilisateur (localStorage) ──────────────────────────────────

function _key() {
  return `jdr-notif-prefs:v1:${STATE.user?.uid || 'anonymous'}`;
}

/** Map { categoryId: canal } telle que stockée (peut être partielle). */
export function getNotifPrefs() {
  return lsJson.get(_key(), {}) || {};
}

/** Canal choisi pour une catégorie, ou son défaut si rien n'est stocké. */
export function getNotifPref(id) {
  const stored = getNotifPrefs()[id];
  if (NOTIF_CHANNELS.includes(stored)) return stored;
  return categoryDef(id)?.default || 'inapp';
}

/** Enregistre le canal d'une catégorie et notifie l'app du changement. */
export function setNotifPref(id, value) {
  const v = NOTIF_CHANNELS.includes(value) ? value : 'inapp';
  const prefs = getNotifPrefs();
  prefs[id] = v;
  lsJson.set(_key(), prefs);
  _dispatchPrefsChanged({ id, value: v });
  return v;
}

/** Drapeaux de canal résolus pour une catégorie (lecture directe en runtime). */
export function resolveChannel(id) {
  return channelFlags(getNotifPref(id), categoryDef(id)?.default || 'inapp');
}

function _dispatchPrefsChanged(detail) {
  if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
    document.dispatchEvent(new CustomEvent('app:notif-prefs-changed', { detail }));
  }
}

/** Une des catégories `cats` s'écarte-t-elle de son canal par défaut ? */
export function hasCustomNotifPrefs(cats = NOTIF_CATEGORIES) {
  return cats.some(c => getNotifPref(c.id) !== c.default);
}

/** Revient aux canaux par défaut de toutes les catégories. */
export function resetNotifPrefs() {
  lsJson.remove(_key());
  _dispatchPrefsChanged({ reset: true });
}

// ── « Ne pas déranger » (pause globale, même portée : uid + appareil) ─────────

function _pauseKey() {
  return `jdr-notif-pause:v1:${STATE.user?.uid || 'anonymous'}`;
}

/** Pause active : aucun toast, son ni alerte bureau (l'historique 🔔 continue). */
export function isNotifPaused() {
  return lsJson.get(_pauseKey(), false) === true;
}

export function setNotifPaused(on) {
  const paused = !!on;
  if (paused) lsJson.set(_pauseKey(), true);
  else lsJson.remove(_pauseKey());
  _dispatchPrefsChanged({ paused });
  return paused;
}

// ── Permission des notifications bureau (OS) ─────────────────────────────────

/** 'granted' | 'denied' | 'default' | 'unsupported'. */
export function osPermissionState() {
  try {
    return ('Notification' in window) ? Notification.permission : 'unsupported';
  } catch {
    return 'unsupported';
  }
}

/** Demande la permission bureau si besoin. Résout en true si accordée. */
export async function ensureOsPermission() {
  try {
    if (!('Notification' in window)) return false;
    if (Notification.permission === 'granted') return true;
    if (Notification.permission === 'denied') return false;
    return (await Notification.requestPermission()) === 'granted';
  } catch {
    return false;
  }
}
