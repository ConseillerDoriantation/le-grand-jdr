// ══════════════════════════════════════════════════════════════════════════════
// NOTIFICATION-PREFS — Préférences de notification PAR UTILISATEUR (par appareil)
//
// Chaque utilisateur choisit, pour chaque catégorie d'événement, un canal :
//   'off'   → rien
//   'inapp' → toast + historique 🔔 (pour le chat : pulsation de la bulle)
//   'os'    → en plus, notification bureau quand l'onglet est en arrière-plan
//
// Stockage localStorage par uid (pas Firestore : la permission bureau est déjà
// propre à l'appareil, et on ne veut aucune lecture/écriture facturée). La
// résolution de canal et le filtrage par rôle sont PURS → testés sous Node
// (tests/notification-prefs.test.js).
// ══════════════════════════════════════════════════════════════════════════════

import { STATE } from '../core/state.js';
import { lsJson } from './local-storage.js';

export const NOTIF_CHANNELS = ['off', 'inapp', 'os'];

// Registre des catégories.
//   role : 'all' | 'mj' | 'player' — qui voit la catégorie dans ses réglages.
//   wired: true = déjà reliée à des événements réels (Phase 1) ; false = à venir.
//   default: canal par défaut tant que l'utilisateur n'a rien choisi.
export const NOTIF_CATEGORIES = [
  { id: 'chat',         icon: '💬', label: 'Messagerie',        desc: 'Mentions et messages directs',                     role: 'all',    wired: true,  default: 'os' },
  { id: 'bastion',      icon: '🏰', label: 'Mur du Bastion',    desc: 'Ventes, enchères et mentions qui te concernent',   role: 'all',    wired: true,  default: 'inapp' },
  { id: 'session',      icon: '🗓️', label: 'Séances',           desc: 'Séance programmée, déplacée ou annulée',           role: 'all',    wired: true,  default: 'inapp' },
  { id: 'loot',         icon: '💰', label: 'Or reçu',           desc: 'Ton personnage reçoit de l’or (hors ventes)',  role: 'all',    wired: true,  default: 'inapp' },
  { id: 'achievement',  icon: '🏆', label: 'Hauts-faits',       desc: 'Un nouveau haut-fait est dévoilé',                 role: 'all',    wired: true,  default: 'inapp' },
  { id: 'quest',        icon: '🧭', label: 'Quêtes terminées',   desc: 'Une de tes quêtes est marquée terminée',           role: 'all',    wired: true,  default: 'inapp' },
  { id: 'spellReview',  icon: '✨', label: 'Sorts à valider',   desc: 'Un joueur t’envoie un sort à valider',        role: 'mj',     wired: true,  default: 'inapp' },
  { id: 'availability', icon: '🗓️', label: 'Dispos & sondages', desc: 'Un joueur met à jour ses disponibilités',          role: 'mj',     wired: true,  default: 'inapp' },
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
  if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
    document.dispatchEvent(new CustomEvent('app:notif-prefs-changed', { detail: { id, value: v } }));
  }
  return v;
}

/** Drapeaux de canal résolus pour une catégorie (lecture directe en runtime). */
export function resolveChannel(id) {
  return channelFlags(getNotifPref(id), categoryDef(id)?.default || 'inapp');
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
