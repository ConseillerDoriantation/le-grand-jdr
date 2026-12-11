// ══════════════════════════════════════════════════════════════════════════════
// NOTIFICATION-FEED : logique PURE du panneau 🔔
//
// Tri, regroupement par jour, libellés de temps, comptage par catégorie et état
// « non lu ». Aucun accès DOM / STATE / localStorage : testé sous Node
// (tests/notification-feed.test.js). Le rendu vit dans notification-center.js.
//
// Une entrée d'historique : { id, message, type, at, rcv, page, sub, cat }
//   at  = moment de l'événement (affiché) ; rcv = moment où CET appareil l'a reçu
//   (sert au « non lu » : un événement ancien livré en retard reste une nouveauté).
// ══════════════════════════════════════════════════════════════════════════════

import { formatClock, localDayKey } from './format.js';

const MINUTE = 60_000;

const _at = item => Number(item?.at) || 0;

/** Catégorie d'affichage d'une entrée : celles sans catégorie tombent dans « autre ». */
export const OTHER_CATEGORY = 'other';
export function categoryOf(item) {
  return item?.cat || OTHER_CATEGORY;
}

/** Moment de réception (repli : moment de l'événement, pour les entrées sans `rcv`). */
export function receivedAt(item) {
  return Number(item?.rcv) || _at(item);
}

/** L'entrée est-elle arrivée après le dernier passage dans le panneau ? */
export function isUnread(item, readAt) {
  return receivedAt(item) > (Number(readAt) || 0);
}

/** Du plus récent au plus ancien (moment de l'événement), sans muter l'entrée. */
export function sortByRecent(items) {
  return [...(items || [])].sort((a, b) => _at(b) - _at(a));
}

/** « à l'instant », « il y a 12 min » (même jour, moins d'une heure), sinon « 14:05 ». */
export function notificationTimeLabel(at, now = Date.now()) {
  const ms = Number(at) || 0;
  const diff = now - ms;
  if (diff < MINUTE) return 'à l’instant';
  if (diff < 60 * MINUTE && localDayKey(new Date(ms)) === localDayKey(new Date(now))) {
    return `il y a ${Math.floor(diff / MINUTE)} min`;
  }
  return formatClock(new Date(ms));
}

/** « Aujourd'hui », « Hier », sinon « Lundi 8 décembre » (+ année si ce n'est pas l'année en cours). */
export function notificationDayLabel(at, now = Date.now()) {
  const day = new Date(Number(at) || 0);
  const today = new Date(now);
  const key = localDayKey(day);
  if (key === localDayKey(today)) return 'Aujourd’hui';
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (key === localDayKey(yesterday)) return 'Hier';
  const opts = { weekday: 'long', day: 'numeric', month: 'long' };
  if (day.getFullYear() !== today.getFullYear()) opts.year = 'numeric';
  const label = day.toLocaleDateString('fr-FR', opts);
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** Groupes { key, label, items } par jour local, du plus récent au plus ancien. */
export function groupNotificationsByDay(items, now = Date.now()) {
  const groups = [];
  let current = null;
  for (const item of sortByRecent(items)) {
    const key = localDayKey(new Date(_at(item)));
    if (current?.key !== key) {
      current = { key, label: notificationDayLabel(_at(item), now), items: [] };
      groups.push(current);
    }
    current.items.push(item);
  }
  return groups;
}

/**
 * Comptes par catégorie [{ cat, count }], dans l'ordre du registre `order`
 * (catégories hors registre, dont « autre », en dernier). Sert aux filtres du panneau.
 */
export function countByCategory(items, order = []) {
  const counts = new Map();
  for (const item of items || []) {
    const cat = categoryOf(item);
    counts.set(cat, (counts.get(cat) || 0) + 1);
  }
  const rank = cat => {
    const index = order.indexOf(cat);
    return index < 0 ? order.length : index;
  };
  return [...counts].map(([cat, count]) => ({ cat, count })).sort((a, b) => rank(a.cat) - rank(b.cat));
}

/** Entrées d'une catégorie (absente ou 'all' = toutes). */
export function filterByCategory(items, cat) {
  if (!cat || cat === 'all') return [...(items || [])];
  return (items || []).filter(item => categoryOf(item) === cat);
}
