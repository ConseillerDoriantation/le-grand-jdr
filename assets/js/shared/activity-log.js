// ══════════════════════════════════════════════════════════════════════════════
// ACTIVITY-LOG.JS — Journal d'activité des joueurs (logique pure, testée)
//
// Un doc par joueur et par aventure : adventures/{advId}/activity/{uid}
//   { uid, pseudo, lastSeen, days: { 'AAAA-MM-JJ': { s, m, p, n, h } } }
//     s = connexions (reprises après ≥ 30 min sans activité)
//     m = minutes actives (onglet visible + saisie récente)
//     p = { page: minutes } · n = { page: ouvertures } · h = { heure: minutes }
//
// Le client accumule ces compteurs en localStorage et les envoie en un seul
// setDoc(merge) à incréments (≤ 1 écriture / 15 min / joueur) : voir
// activity-tracker.js. Le MJ lit la collection à la demande (1 lecture / joueur).
// ══════════════════════════════════════════════════════════════════════════════

import { localDayKey } from './format.js';

export const ACTIVITY_COL = 'activity';
export const ACTIVITY_IDLE_MS = 10 * 60_000;     // sans saisie depuis 10 min → inactif
export const ACTIVITY_SESSION_GAP_MS = 30 * 60_000; // reprise après 30 min → nouvelle connexion
// Rétention : > plus grande plage de l'onglet Activité (90 j). Au-delà, les jours
// sont supprimés du doc, sans lecture, dans l'envoi suivant (activityPrunePlan).
export const ACTIVITY_KEEP_DAYS = 120;
// Veille du premier jour jamais enregistré (onglet livré le 8/12/2026) : rien à purger avant.
export const ACTIVITY_PRUNE_START = '2026-12-07';
const ACTIVITY_PRUNE_MAX = 31; // jours supprimés au plus par envoi (rattrapage progressif)


// Jour LOCAL (pas UTC) : une séance du soir reste sur la bonne date.
export function activityDayKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return localDayKey(d);
}

// Clé de page sûre pour un champ Firestore (pas de point, pas de slash).
export function activityPageKey(page) {
  const key = String(page || '').trim();
  return /^[a-z0-9_-]{1,40}$/i.test(key) ? key : 'autre';
}

function _bump(map, key, value) {
  if (!value) return;
  map[key] = (Number(map[key]) || 0) + value;
}

// Ajoute un évènement aux compteurs en attente (muté et renvoyé).
export function addActivity(pending, { day, page = '', minutes = 0, views = 0, sessions = 0, hour = null } = {}) {
  const target = pending && typeof pending === 'object' ? pending : {};
  if (!day || !(minutes || views || sessions)) return target;
  const bucket = target[day] || (target[day] = {});
  _bump(bucket, 's', sessions);
  _bump(bucket, 'm', minutes);
  const pageKey = page ? activityPageKey(page) : '';
  if (pageKey && minutes) _bump(bucket.p || (bucket.p = {}), pageKey, minutes);
  if (pageKey && views) _bump(bucket.n || (bucket.n = {}), pageKey, views);
  if (minutes && Number.isInteger(hour) && hour >= 0 && hour < 24) _bump(bucket.h || (bucket.h = {}), String(hour), minutes);
  return target;
}

// Fusionne deux jeux de compteurs (remise en file après un envoi raté).
export function mergeActivity(target, source) {
  const out = target && typeof target === 'object' ? target : {};
  for (const [day, bucket] of Object.entries(source || {})) {
    if (!bucket || typeof bucket !== 'object') continue;
    const dest = out[day] || (out[day] = {});
    _bump(dest, 's', Number(bucket.s) || 0);
    _bump(dest, 'm', Number(bucket.m) || 0);
    for (const field of ['p', 'n', 'h']) {
      for (const [key, value] of Object.entries(bucket[field] || {})) {
        _bump(dest[field] || (dest[field] = {}), key, Number(value) || 0);
      }
    }
  }
  return out;
}

export function isActivityEmpty(pending) {
  return !Object.values(pending || {}).some(bucket => bucket && (bucket.s || bucket.m || Object.keys(bucket.n || {}).length));
}

// Jours à supprimer du doc à cet envoi, sans le lire : ceux qui suivent le
// curseur `prunedThrough` (dernier jour déjà supprimé, gardé en localStorage)
// jusqu'à `cutoff` (aujourd'hui − keepDays), au plus `max`. Supprimer un champ
// absent ne coûte rien : un autre appareil peut rejouer la même plage.
export function activityPrunePlan(prunedThrough, now = Date.now(), { keepDays = ACTIVITY_KEEP_DAYS, max = ACTIVITY_PRUNE_MAX } = {}) {
  const base = new Date(now);
  const cutoff = activityDayKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() - keepDays));
  const from = /^\d{4}-\d{2}-\d{2}$/.test(prunedThrough || '') && prunedThrough > ACTIVITY_PRUNE_START ? prunedThrough : ACTIVITY_PRUNE_START;
  const [y, m, d] = from.split('-').map(Number);
  const days = [];
  for (let i = 1; days.length < max; i += 1) {
    const key = activityDayKey(new Date(y, m - 1, d + i));
    if (key > cutoff) break;
    days.push(key);
  }
  return { cutoff, days, through: days.at(-1) || from };
}

// Transforme les compteurs en charge utile setDoc(merge) : chaque feuille devient
// un incrément serveur → plusieurs onglets/appareils s'additionnent sans conflit.
export function buildActivityPayload(pending, inc) {
  const days = {};
  for (const [day, bucket] of Object.entries(pending || {})) {
    const out = {};
    if (bucket.s) out.s = inc(bucket.s);
    if (bucket.m) out.m = inc(bucket.m);
    for (const field of ['p', 'n', 'h']) {
      const entries = Object.entries(bucket[field] || {}).filter(([, value]) => value);
      if (entries.length) out[field] = Object.fromEntries(entries.map(([key, value]) => [key, inc(value)]));
    }
    if (Object.keys(out).length) days[day] = out;
  }
  return { days };
}

// Liste des N derniers jours (du plus ancien au plus récent), jour courant inclus.
export function activityDayRange(count, now = Date.now()) {
  const keys = [];
  const base = new Date(now);
  for (let i = count - 1; i >= 0; i -= 1) {
    keys.push(activityDayKey(new Date(base.getFullYear(), base.getMonth(), base.getDate() - i)));
  }
  return keys;
}

const _ms = (raw) => {
  if (!raw) return 0;
  if (typeof raw.toMillis === 'function') return raw.toMillis();
  if (typeof raw.seconds === 'number') return raw.seconds * 1000;
  const n = typeof raw === 'number' ? raw : Date.parse(raw);
  return Number.isFinite(n) ? n : 0;
};

const _top = (map) => Object.entries(map).sort((a, b) => b[1] - a[1]);

// Agrège les docs d'activité sur les `days` derniers jours pour l'écran MJ.
export function summarizeActivity(docs = [], { days = 30, now = Date.now() } = {}) {
  const dayKeys = activityDayRange(days, now);
  const inRange = new Set(dayKeys);
  const perDay = Object.fromEntries(dayKeys.map(day => [day, { day, players: 0, minutes: 0, sessions: 0, who: [] }]));
  const pages = {};
  const hours = Array.from({ length: 24 }, () => 0);
  const players = [];

  for (const docData of docs || []) {
    if (!docData) continue;
    const uid = docData.uid || docData.id || '';
    const row = {
      uid,
      pseudo: docData.pseudo || '',
      lastSeen: _ms(docData.lastSeen),
      minutes: 0, sessions: 0, activeDays: 0, views: 0,
      perDay: {}, pages: {},
    };
    for (const [day, bucket] of Object.entries(docData.days || {})) {
      if (!inRange.has(day) || !bucket) continue;
      const minutes = Number(bucket.m) || 0;
      const sessions = Number(bucket.s) || 0;
      // Une page peut être ouverte juste avant minuit ou fermée avant que
      // le compteur de minutes ne progresse. Conserver la visite, pas du temps fictif.
      if (!minutes && !sessions && !Object.values(bucket.n || {}).some(n => Number(n) > 0)) continue;
      row.minutes += minutes;
      row.sessions += sessions;
      row.activeDays += 1;
      row.perDay[day] = minutes;
      const dayRow = perDay[day];
      dayRow.players += 1;
      dayRow.minutes += minutes;
      dayRow.sessions += sessions;
      dayRow.who.push(uid);
      for (const [page, value] of Object.entries(bucket.p || {})) {
        const v = Number(value) || 0;
        row.pages[page] = (row.pages[page] || 0) + v;
        const agg = pages[page] || (pages[page] = { page, minutes: 0, views: 0, players: new Set() });
        agg.minutes += v;
        agg.players.add(uid);
      }
      for (const [page, value] of Object.entries(bucket.n || {})) {
        const v = Number(value) || 0;
        row.views += v;
        const agg = pages[page] || (pages[page] = { page, minutes: 0, views: 0, players: new Set() });
        agg.views += v;
        agg.players.add(uid);
      }
      for (const [hour, value] of Object.entries(bucket.h || {})) {
        const h = Number(hour);
        if (Number.isInteger(h) && h >= 0 && h < 24) hours[h] += Number(value) || 0;
      }
    }
    row.topPages = _top(row.pages);
    players.push(row);
  }

  players.sort((a, b) => b.minutes - a.minutes || b.lastSeen - a.lastSeen || a.pseudo.localeCompare(b.pseudo, 'fr'));
  const pageRows = Object.values(pages)
    .map(page => ({ ...page, players: page.players.size }))
    .sort((a, b) => b.minutes - a.minutes || b.views - a.views);
  const dayRows = dayKeys.map(day => perDay[day]);
  const busiest = dayRows.reduce((best, day) => (day.minutes > (best?.minutes || 0) ? day : best), null);
  return {
    dayKeys,
    days: dayRows,
    players,
    pages: pageRows,
    hours,
    totals: {
      activePlayers: players.filter(player => player.activeDays > 0).length,
      minutes: players.reduce((sum, player) => sum + player.minutes, 0),
      sessions: players.reduce((sum, player) => sum + player.sessions, 0),
      busiestDay: busiest?.minutes ? busiest.day : '',
    },
  };
}
