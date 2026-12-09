// ══════════════════════════════════════════════════════════════════════════════
// STATS.JS — Statistiques d'aventure (compteurs incrémentaux)
// ──────────────────────────────────────────────────────────────────────────────
// Un seul doc par aventure : adventures/{aid}/stats/main. À chaque action
// (jet de compétence, attaque, soin, émote…) on INCRÉMENTE des compteurs via
// FieldValue.increment — pas de read-modify-write, sûr en concurrence.
// Quota : les événements sont cumulés plusieurs minutes (stats-pending.js, copie
// locale anti-crash dans stats-journal.js) puis écrits en UNE fois → quelques
// écritures par séance et par joueur, 1 seule lecture pour la page.
//
// Modèle (tout en compteurs) :
//   chars: {
//     [charId]: {
//       name,                                   // dénormalisé pour l'affichage
//       skills: { [skill]: { rolls, crits, fumbles,
//                   trackedRolls, naturalTotal, resultTotal } },
//       // (phase 2) attacks, hits, crits, fumbles, dmgDealt, dmgTaken,
//       //           biggestHit, heal, kosDealt, kosTaken, pmSpent, spellsCast,
//       //           spells:{}, emotes:{}
//       // Moyennes non rétroactives : damageEvents/damageTotal,
//       // attackRolls/attackRollTotal et attackResultRolls/attackResultTotal
//       // sont incrémentés avec les mêmes actions.
//     }
//   }
// Les stats GLOBALES (table) = somme des chars, calculée à l'affichage.
// ══════════════════════════════════════════════════════════════════════════════

import { db, doc, getDoc, setDoc, updateDoc, increment, deleteField, runTransaction } from '../config/firebase.js';
import { getCurrentAdventureId, deleteFromCol, getDocDataSilent, updateInCol } from '../data/firestore.js';
import { STATE } from '../core/state.js';
import { lsJson } from './local-storage.js';
import {
  statsJournalPrefix, statsJournalKey, serializeStatsJournal, parseStatsJournal, statsJournalReplayDelay,
} from './stats-journal.js';
import { patchStatsRollupScopes } from './stats-analysis.js';
import { hideRemovedCharacterStats } from './character-removal.js';
import { buildCombatCorrectionDeltas } from './stats-corrections.js';
import {
  createStatsPending, isStatsPendingEmpty, addStatsIncrement, addStatsMax, buildStatsPatch,
} from './stats-pending.js';
import {
  statsSessionEntryForChar as _sessionEntryForChar,
  sumStatsSessionsRaw as _sumByDatesRaw,
  removeStatsSessionsFromData,
} from './stats-session-data.js';

function _statsRef() {
  const aid = getCurrentAdventureId();   // id canonique (même source que le VTT)
  return aid ? doc(db, `adventures/${aid}/stats/main`) : null;
}

async function _invalidateStatsRollup() {
  if (!getCurrentAdventureId()) return;
  await deleteFromCol('statsRollups', 'main').catch(() => {});
}

// Corrige le résumé historique (statsRollups/main) au lieu de le supprimer.
// Le supprimer forçait la page Statistiques à relire TOUT le journal VTT pour
// le reconstruire (des milliers de lectures à chaque suppression / correction).
// Ici : 1 lecture + 1 écriture. Sans résumé existant, rien à corriger.
async function _patchStatsRollup(patch) {
  if (!getCurrentAdventureId()) return;
  try {
    const rollup = await getDocDataSilent('statsRollups', 'main');
    if (!rollup?.scopes) return;
    await updateInCol('statsRollups', 'main', {
      scopes: patchStatsRollupScopes(rollup.scopes, patch),
      patchedAt: Date.now(),
    });
  } catch (error) {
    console.warn('[stats] résumé historique non corrigé', error);
  }
}

// Jour local YYYY-MM-DD. Les données historiques l'utilisent comme clé ; les
// nouvelles séances VTT disposent en plus d'un identifiant unique par démarrage.
export function statsDateKey(d = new Date()) {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
}

// Une date n'est pas une identité de séance : plusieurs groupes peuvent jouer
// le même jour. Le VTT pose ce contexte lorsqu'une session live est démarrée.
// Hors session live, on conserve le stockage historique `byDate`.
let _activeSession = null;

export function makeStatsSessionKey(dateKey = statsDateKey(), startedAt = Date.now()) {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(String(dateKey || '')) ? String(dateKey) : statsDateKey();
  const stamp = Math.max(0, Math.trunc(Number(startedAt) || Date.now())).toString(36);
  return `${safeDate}__${stamp}`;
}

export function setActiveStatsSession(session = null) {
  const key = String(session?.key || '').trim();
  const date = String(session?.date || '').trim();
  // Début ou fin d'un live : chaque client publie son tampon, la page
  // Statistiques est donc complète dès la fin de la séance.
  if (key !== (_activeSession?.key || '') && _pending) void flushStats();
  _activeSession = key ? { key, date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : statsDateKey() } : null;
}

function _statsBucket() {
  if (_activeSession) return { field: 'bySession', key: _activeSession.key, date: _activeSession.date };
  const date = statsDateKey();
  return { field: 'byDate', key: date, date };
}

// Miroir mémoire best-effort du doc (pour le « plus gros coup » : un max ne se
// fait pas avec increment()). Rafraîchi à chaque loadStats / écriture locale.
let _mem = null;

// Écriture générique : `patch` peut contenir des increment(n) imbriqués.
// setDoc(merge:true) fusionne en profondeur ET crée le doc s'il n'existe pas.
async function bumpStats(patch) {
  const ref = _statsRef();
  if (!ref || !patch) return false;
  try { await setDoc(ref, patch, { merge: true }); return true; }
  catch { return false; }
}

// ── Tampon d'écriture (quota) ────────────────────────────────────────────────
// Les compteurs d'actions sont cumulés puis écrits en un seul setDoc : 90 s après
// la dernière action (5 min au plus après la première), ou tout de suite quand
// l'onglet passe en arrière-plan, à la navigation, au début/à la fin d'un live,
// à la déconnexion et avant toute lecture/mutation MJ du doc. Personne n'écoute
// stats/main en direct : seul ce délai d'écriture change, jamais le jeu.
// Une copie locale (stats-journal.js) couvre l'onglet tué sans `pagehide` ; le
// setDoc, lui, est mis en file par le SDK (persistée en IndexedDB).
const _FLUSH_DELAY_MS = 90_000;
const _FLUSH_MAX_WAIT_MS = 5 * 60_000;
let _pending = null;
let _pendingRef = null;      // doc visé, capturé au 1er ajout (changement d'aventure sûr)
let _pendingSince = 0;
let _flushTimer = null;
let _journalKey = null;      // copie locale de CE tampon, capturée au 1er ajout

const _TAB_ID = (() => {
  try { return crypto.randomUUID(); }
  catch { return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`; }
})();

export function flushStats() {
  clearTimeout(_flushTimer);
  _flushTimer = null;
  const pending = _pending, ref = _pendingRef, journalKey = _journalKey;
  _pending = null; _pendingRef = null; _pendingSince = 0; _journalKey = null;
  // Effacée AVANT l'écriture : un rejeu ne peut pas compter deux fois.
  if (journalKey) lsJson.remove(journalKey);
  const patch = buildStatsPatch(pending, increment);
  if (!ref || !patch) return Promise.resolve(true);
  return setDoc(ref, patch, { merge: true }).then(() => true, () => false);
}

function _queueStats(apply) {
  const ref = _statsRef();
  if (!ref) return Promise.resolve(false);
  _replayOrphanJournals();
  if (_pendingRef && _pendingRef.path !== ref.path) void flushStats();
  _pending ??= createStatsPending();
  _pendingRef ??= ref;
  apply(_pending);
  if (isStatsPendingEmpty(_pending)) return Promise.resolve(true);
  const now = Date.now();
  if (!_pendingSince) _pendingSince = now;
  const uid = STATE.user?.uid;
  if (uid) {
    _journalKey ??= statsJournalKey(uid, _TAB_ID);
    lsJson.set(_journalKey, serializeStatsJournal({ path: _pendingRef.path, pending: _pending, tabId: _TAB_ID, at: now }));
  }
  clearTimeout(_flushTimer);
  const wait = Math.max(0, Math.min(_FLUSH_DELAY_MS, _pendingSince + _FLUSH_MAX_WAIT_MS - now));
  _flushTimer = setTimeout(() => { void flushStats(); }, wait);
  return Promise.resolve(true);
}

// Rejoue les tampons d'onglets disparus (plantage, coupure) de cet utilisateur.
// Un journal encore récent peut appartenir à un onglet vivant : il est revu
// à l'échéance où son propriétaire aurait forcément écrit.
let _orphanScanUid = null;
let _orphanTimer = null;
function _replayOrphanJournals({ force = false } = {}) {
  const uid = STATE.user?.uid;
  if (!uid || (!force && _orphanScanUid === uid)) return;
  _orphanScanUid = uid;
  const prefix = statsJournalPrefix(uid);
  const ownKey = statsJournalKey(uid, _TAB_ID);
  let keys = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key !== ownKey && key.startsWith(prefix)) keys.push(key);
    }
  } catch { keys = []; }
  let nextCheck = Infinity;
  const now = Date.now();
  for (const key of keys) {
    const journal = parseStatsJournal(lsJson.get(key));
    if (!journal) { lsJson.remove(key); continue; }
    const delay = statsJournalReplayDelay(journal, { tabId: _TAB_ID, now, maxWaitMs: _FLUSH_MAX_WAIT_MS });
    if (delay == null) continue;
    if (delay > 0) { nextCheck = Math.min(nextCheck, delay); continue; }
    lsJson.remove(key);
    const patch = buildStatsPatch(journal.pending, increment);
    if (patch) void setDoc(doc(db, journal.path), patch, { merge: true }).catch(() => {});
  }
  clearTimeout(_orphanTimer);
  _orphanTimer = Number.isFinite(nextCheck)
    ? setTimeout(() => _replayOrphanJournals({ force: true }), nextCheck + 1000)
    : null;
}

if (typeof document !== 'undefined') {
  const flushNow = () => { if (_pending) void flushStats(); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) flushNow(); });
  document.addEventListener('app:page-changed', flushNow);
  document.addEventListener('app:session-releasing', flushNow);
  window.addEventListener('pagehide', flushNow);
}

export async function registerStatsSession({ key = '', date = '', startedAt = Date.now() } = {}) {
  const sessionKey = String(key || '').trim();
  if (!sessionKey) return false;
  const dateKey = /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? String(date) : statsDateKey();
  const previous = _mem?.sessions?.[sessionKey] || {};
  const entry = { ...previous, date: dateKey, startedAt: Math.max(0, Math.trunc(Number(startedAt) || Date.now())) };
  const saved = await bumpStats({ sessions: { [sessionKey]: entry } });
  if (saved && _mem) (_mem.sessions ??= {})[sessionKey] = entry;
  return saved;
}

export async function loadStats() {
  void flushStats();   // la lecture locale inclut alors les compteurs encore en tampon
  _replayOrphanJournals();
  const ref = _statsRef();
  if (!ref) return null;
  const snap = await getDoc(ref).catch(() => null);
  const d = snap?.exists() ? snap.data() : null;
  _mem = hideRemovedCharacterStats(d) || {};
  return d ? _mem : null;
}

// La suppression a déjà été validée en base. Invalide aussi le miroir local,
// sans relecture ni nouvelle écriture Firestore.
export function forgetRemovedCharacterStats(adventureId, charId) {
  if (getCurrentAdventureId() !== adventureId || !_mem) return;
  _mem = hideRemovedCharacterStats({ ..._mem, removedCharacters: { ..._mem.removedCharacters, [charId]: true } });
}

// Remise à zéro de toutes les statistiques de l'aventure (MJ).
export async function resetStats() {
  void flushStats();
  const ref = _statsRef();
  if (!ref) return false;
  try { await setDoc(ref, {}, { merge: false }); await _invalidateStatsRollup(); _mem = {}; return true; }
  catch { return false; }
}

// Supprime les stats d'UN personnage (ex. jets de test) sans toucher aux autres.
export async function deleteCharStats(charId) {
  void flushStats();
  const ref = _statsRef();
  if (!ref || !charId) return false;
  try {
    await updateDoc(ref, { [`chars.${charId}`]: deleteField() });
    await _patchStatsRollup({ removeCharacter: charId });
    if (_mem?.chars) delete _mem.chars[charId];
    return true;
  } catch { return false; }
}

// Supprime les statistiques d'UN personnage pour UNE séance uniquement.
// Les compteurs datés sont soustraits de ses totaux de campagne, mais la séance,
// son lien mission/groupe et les statistiques des autres personnages restent.
// Le cutoff empêche le journal VTT historique de reconstruire les moyennes que
// le MJ vient volontairement de retirer ; les nouvelles actions restent suivies.
export async function deleteCharDateStats(charId, dateKey) {
  void flushStats();
  const ref = _statsRef();
  if (!ref || !charId || !dateKey) return false;
  const snap = await getDoc(ref).catch(() => null);
  const data = snap?.exists() ? snap.data() : null;
  const char = data?.chars?.[charId];
  const bucket = _sessionEntryForChar(char, dateKey);
  if (!bucket.value) return false;
  const sum = _sumByDatesRaw(char, [dateKey]);
  try {
    await setDoc(ref, { chars: { [charId]: {
      ..._incTree(sum, -1),
      [bucket.field]: { [dateKey]: deleteField() },
      vttLogCutoffs: { [dateKey]: Date.now() },
    } } }, { merge: true });
    await _patchStatsRollup({ removeCharacterSession: { charId, key: dateKey } });
    _mem = null;
    return true;
  } catch { return false; }
}

// Lien d'une séance (date) → mission de la Trame + groupe de cette mission,
// édité par le MJ. Stocké dans le même doc stats (sessions.{sessionKey}) — 0 lecture.
export async function setSessionMission(dateKey, { mission = '', missionId = '', groupId = '', group = '' } = {}) {
  if (!dateKey) return false;
  const previous = _mem?.sessions?.[dateKey] || {};
  const inferredDate = /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : String(dateKey).slice(0, 10);
  const entry = {
    ...previous,
    date: previous.date || (/^\d{4}-\d{2}-\d{2}$/.test(inferredDate) ? inferredDate : ''),
    mission: (mission || '').trim(), missionId: missionId || '',
    groupId: groupId || '', group: (group || '').trim(),
  };
  const saved = await bumpStats({ sessions: { [dateKey]: entry } });
  if (saved && _mem) (_mem.sessions ??= {})[dateKey] = entry;
  return saved;
}

// ── Suppression ciblée de stats (MJ) ────────────────────────────────────────
// Supprime les stats enregistrées pour un ENSEMBLE de dates : soustrait leur
// miroir des totaux campagne (champs sommables) puis retire les entrées de séance
// et la description de séance. Les records « max » ne sont pas soustraits comme
// des compteurs ; le journal permet de retrouver le maximum des scopes restants.
// Réservé au MJ (règle doc stats).
export async function deleteDatesStats(dates) {
  void flushStats();
  const ref = _statsRef();
  if (!ref || !Array.isArray(dates) || !dates.length) return false;
  const sessionKeys = [...new Set(dates.filter(Boolean))];
  const deletedAt = Date.now();
  try {
    const changed = await runTransaction(db, async transaction => {
      const snap = await transaction.get(ref);
      if (!snap.exists()) return false;
      const data = snap.data();
      const hasChange = removeStatsSessionsFromData(data, sessionKeys, deletedAt);
      if (!hasChange) return false;
      transaction.set(ref, data);
      return true;
    });
    if (!changed) return false;
    await _patchStatsRollup({ removeSessions: sessionKeys });
    // Applique la même suppression au miroir mémoire → la vue peut se rafraîchir
    // SANS relecture réseau (évite un aller-retour Firestore et l'impression de
    // lenteur). En cas d'imprévu on invalide le cache pour forcer un re-fetch propre.
    if (_mem && typeof _mem === 'object') {
      try { removeStatsSessionsFromData(_mem, sessionKeys, deletedAt); }
      catch { _mem = null; }
    }
    return true;
  } catch (error) {
    console.error('[stats] suppression de séance impossible', error);
    return false;
  }
}

// Miroir mémoire courant du doc stats (ou null si invalidé). Permet à l'UI de se
// rafraîchir sans relecture réseau après une mutation qui garde le cache à jour.
export function peekStats() { return _mem; }

// Finalise la migration historique calculée depuis vttLog. Seuls les records
// « plus gros coup » doivent être réécrits : les autres corrections restent dans
// le rollup immuable et sont appliquées à l'affichage aux compteurs futurs.
export async function applyStatsLegacyRollup(scopes = {}, version = 1) {
  void flushStats();
  const ref = _statsRef();
  if (!ref || !scopes || typeof scopes !== 'object') return false;
  const patch = { legacyRollupVersion: version, legacyRollupAt: Date.now() };
  const campaign = scopes['*']?.byCharacter || {};
  for (const [charId, details] of Object.entries(campaign)) {
    patch[`chars.${charId}.combat.biggestHit`] = Math.max(0, Number(details?.combat?.biggestHit) || 0);
  }
  for (const [scopeKey, detail] of Object.entries(scopes)) {
    if (scopeKey === '*') continue;
    for (const [charId, values] of Object.entries(detail?.byCharacter || {})) {
      const char = _mem?.chars?.[charId];
      const bucketField = char?.bySession?.[scopeKey] ? 'bySession' : 'byDate';
      if (!char?.[bucketField]?.[scopeKey]) continue;
      patch[`chars.${charId}.${bucketField}.${scopeKey}.combat.biggestHit`] = Math.max(0, Number(values?.combat?.biggestHit) || 0);
    }
  }
  try {
    await updateDoc(ref, patch);
    if (_mem) {
      _mem.legacyRollupVersion = version;
      _mem.legacyRollupAt = patch.legacyRollupAt;
      for (const [charId, details] of Object.entries(campaign)) {
        const combat = ((_mem.chars ??= {})[charId] ??= {}).combat ??= {};
        combat.biggestHit = Math.max(0, Number(details?.combat?.biggestHit) || 0);
      }
      for (const [scopeKey, detail] of Object.entries(scopes)) {
        if (scopeKey === '*') continue;
        for (const [charId, values] of Object.entries(detail?.byCharacter || {})) {
          const char = _mem.chars?.[charId];
          const bucket = char?.bySession?.[scopeKey] || char?.byDate?.[scopeKey];
          if (bucket) (bucket.combat ??= {}).biggestHit = Math.max(0, Number(values?.combat?.biggestHit) || 0);
        }
      }
    }
    return true;
  } catch (error) {
    console.error('[stats] migration du rollup historique impossible', error);
    return false;
  }
}

export const deleteDateStats = (dateKey) => deleteDatesStats(dateKey ? [dateKey] : []);

// Correction MJ ciblée sur une séance et un personnage. Chaque différence est
// répercutée sur le miroir daté ET sur le total campagne, afin que tous les scopes
// restent cohérents. Les totaux servant aux moyennes suivent les dégâts corrigés.
export async function correctDateCombatStats(charId, dateKey, values = {}) {
  void flushStats();
  const ref = _statsRef();
  if (!ref || !charId || !dateKey) return false;
  const snap = await getDoc(ref).catch(() => null);
  const data = snap?.exists() ? snap.data() : null;
  const bucket = _sessionEntryForChar(data?.chars?.[charId], dateKey);
  const current = bucket.value?.combat;
  if (!current) return false;

  const deltas = buildCombatCorrectionDeltas(current, values);
  const patch = {};
  for (const [field, delta] of Object.entries(deltas)) {
    patch[`chars.${charId}.combat.${field}`] = increment(delta);
    patch[`chars.${charId}.${bucket.field}.${dateKey}.combat.${field}`] = increment(delta);
  }
  // Une valeur validée manuellement devient prioritaire sur la reconstruction
  // du journal pour cette séance, afin d'éviter une double correction au reload.
  if (Object.hasOwn(values, 'dmgTaken')) patch[`chars.${charId}.${bucket.field}.${dateKey}.combat.manualDamageTaken`] = 1;
  if (Object.hasOwn(values, 'dmgDealt')) patch[`chars.${charId}.${bucket.field}.${dateKey}.combat.manualDamageDealt`] = 1;
  if (!Object.keys(patch).length) return true;
  try {
    await updateDoc(ref, patch);
    await _patchStatsRollup({ manualCorrection: {
      charId, key: dateKey,
      taken: Object.hasOwn(values, 'dmgTaken'),
      dealt: Object.hasOwn(values, 'dmgDealt'),
    } });
    _mem = null;
    return true;
  } catch {
    return false;
  }
}

// Supprime toutes les stats liées à une mission (toutes ses séances datées).
export async function deleteMissionStats(missionId) {
  void flushStats();
  const ref = _statsRef();
  if (!ref || !missionId) return false;
  const snap = await getDoc(ref).catch(() => null);
  const d = snap?.exists() ? snap.data() : null;
  if (!d) return false;
  const dates = Object.entries(d.sessions || {}).filter(([, s]) => s?.missionId === missionId).map(([dk]) => dk);
  if (!dates.length) return false;
  return deleteDatesStats(dates);
}

// ── Jet de compétence (Athlétisme, Acrobaties…) ──────────────────────────────
// Comptabilise 1 jet, + crit (20 nat) et + échec critique (1 nat). La réussite
// n'est pas auto-déterminée (pas de DD systématique) → on ne compte pas succès/échec.
// ── Attaque (arme / sort offensif) ───────────────────────────────────────────
// Pour pouvoir ANNULER une action (et réverser ses stats), on accumule un delta
// en NOMBRES BRUTS (sérialisable → stockable dans le log), puis on l'applique
// avec un signe (+1 pose l'action, −1 l'annule). On ne compte que les PJ.
//
// `acc` = { chars: { [id]: { name, combat: {…compteurs nombres…} } } }
export function accAttackDelta(acc, { attackerId, attackerName, targetId, targetName, hit, crit, fumble, roll = null, result = null, dmg = 0, ko = false, countAction = true } = {}) {
  acc.chars ??= {};
  const bucket = _statsBucket();
  const add = (id, name, fields) => {
    if (!id) return;
    const c = (acc.chars[id] ??= { name: name || '', combat: {} });
    if (name) c.name = name;
    const dc = (((c[bucket.field] ??= {})[bucket.key] ??= { combat: {} }).combat);   // miroir par séance
    for (const [k, v] of Object.entries(fields)) {
      c.combat[k] = (c.combat[k] || 0) + v;
      dc[k] = (dc[k] || 0) + v;
    }
  };
  const trackedRoll = roll !== null && roll !== '' && Number.isFinite(Number(roll)) ? Number(roll) : null;
  const trackedResult = result !== null && result !== '' && Number.isFinite(Number(result)) ? Number(result) : null;
  const trackedDamage = dmg > 0 ? Number(dmg) : 0;
  add(attackerId, attackerName, {
    attacks: countAction ? 1 : 0,
    hits: countAction && hit ? 1 : 0,
    crits: countAction && crit ? 1 : 0,
    fumbles: countAction && fumble ? 1 : 0,
    attackRolls: countAction && trackedRoll != null ? 1 : 0,
    attackRollTotal: countAction ? (trackedRoll || 0) : 0,
    attackResultRolls: countAction && trackedResult != null ? 1 : 0,
    attackResultTotal: countAction ? (trackedResult || 0) : 0,
    dmgDealt: trackedDamage, damageEvents: trackedDamage > 0 ? 1 : 0,
    damageTotal: trackedDamage, kosDealt: ko ? 1 : 0,
  });
  if (targetId && targetId !== attackerId) add(targetId, targetName, {
    attacksTaken: 1, attacksAvoided: hit ? 0 : 1,
    dmgTaken: trackedDamage, damageTakenEvents: trackedDamage > 0 ? 1 : 0,
    damageTakenTotal: trackedDamage, kosTaken: ko ? 1 : 0,
  });
  return acc;
}

// Cast d'un sort : +1 sort lancé, +PM dépensés, +1 sur la répartition par sort,
// +soin éventuel. Accumulé dans le même delta réversible que l'attaque.
export function accCastDelta(acc, {
  casterId, casterName, spellName, pm = 0, heal = 0, mana = 0,
  tactical = 0, support = 0, affliction = 0, control = 0,
  natural = null, result = null, crit = false, fumble = false,
} = {}) {
  if (!casterId) return acc;
  acc.chars ??= {};
  const bucket = _statsBucket();
  const c = (acc.chars[casterId] ??= { name: casterName || '', combat: {} });
  if (casterName) c.name = casterName;
  const dEntry = ((c[bucket.field] ??= {})[bucket.key] ??= { combat: {} });
  const bump = (grp, key, val) => {
    (c[grp] ??= {})[key] = (c[grp][key] || 0) + val;
    (dEntry[grp] ??= {})[key] = (dEntry[grp][key] || 0) + val;
  };
  bump('combat', 'spellsCast', 1);
  if (pm > 0)    bump('combat', 'pmSpent', pm);
  if (heal > 0)  bump('combat', 'heal', heal);
  if (mana > 0)  bump('combat', 'manaHealed', mana);
  if (tactical > 0)   bump('combat', 'tacticalSpells', tactical);
  if (support > 0)    bump('combat', 'supportSpells', support);
  if (affliction > 0) bump('combat', 'afflictionSpells', affliction);
  if (control > 0)    bump('combat', 'controlSpells', control);
  const trackedNatural = natural !== null && natural !== '' && Number.isFinite(Number(natural)) ? Number(natural) : null;
  const trackedResult = result !== null && result !== '' && Number.isFinite(Number(result)) ? Number(result) : null;
  if (trackedNatural != null) {
    bump('combat', 'supplementalRolls', 1);
    bump('combat', 'supplementalNaturalTotal', trackedNatural);
    if (trackedResult != null) {
      bump('combat', 'supplementalResultRolls', 1);
      bump('combat', 'supplementalResultTotal', trackedResult);
    }
    if (crit) bump('combat', 'supplementalCrits', 1);
    if (fumble) bump('combat', 'supplementalFumbles', 1);
  }
  if (spellName) bump('spells', spellName, 1);
  return acc;
}

// Applique un delta brut via increment(). sign = +1 (pose) ou −1 (annulation).
// Récursif : tout NOMBRE (à n'importe quelle profondeur : combat, spells, emotes,
// byDate.{date}.combat…) devient un increment ; les chaînes (name) sont conservées.
function _incTree(node, sign) {
  if (typeof node === 'number') return increment(sign * node);
  if (node && typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) out[k] = (typeof v === 'string') ? v : _incTree(v, sign);
    return out;
  }
  return node;
}
export function applyStatsDelta(delta, sign = 1) {
  if (!delta?.chars || !Object.keys(delta.chars).length) return;
  return _queueStats(p => addStatsIncrement(p, { chars: delta.chars }, sign));
}

// ── Records "max" (plus gros coup infligé / reçu) ────────────────────────────
// increment() ne sait pas faire un max → on compare au miroir mémoire (_mem,
// amorcé d'un seul getDoc par session si besoin) et on n'écrit que si record.
// Non réversible à l'annulation (un record reste un record) — acceptable.
async function _bumpMaxField(charId, charName, field, val) {
  if (!charId || !(val > 0)) return;
  // Capture le périmètre avant la lecture réseau : terminer la session pendant
  // ce court délai ne doit pas déplacer le record vers le jour générique.
  const bucket = _statsBucket();
  if (!_mem) _mem = (await loadStats()) || {};
  const cur = Number(_mem?.chars?.[charId]?.combat?.[field]) || 0;
  const dateCur = Number(_mem?.chars?.[charId]?.[bucket.field]?.[bucket.key]?.combat?.[field]) || 0;
  if (val <= cur && val <= dateCur) return;
  const char = ((_mem.chars ??= {})[charId] ??= {});
  const patch = { chars: { [charId]: { name: charName || '' } } };
  if (val > cur) {
    (char.combat ??= {})[field] = val;
    patch.chars[charId].combat = { [field]: val };
  }
  if (val > dateCur) {
    (((char[bucket.field] ??= {})[bucket.key] ??= {}).combat ??= {})[field] = val;
    patch.chars[charId][bucket.field] = { [bucket.key]: { combat: { [field]: val } } };
  }
  return _queueStats(p => addStatsMax(p, patch));
}
export const bumpBiggestHit   = (charId, name, dmg) => _bumpMaxField(charId, name, 'biggestHit', dmg);
export const bumpBiggestTaken = (charId, name, dmg) => _bumpMaxField(charId, name, 'biggestTaken', dmg);

// ── Soin direct (ex. tick de Régénération) ───────────────────────────────────
// Non réversible (un HoT par tour ne se « défait » pas proprement à l'annulation).
export function bumpHeal(charId, charName, amount) {
  if (!charId || !(amount > 0)) return;
  const bucket = _statsBucket();
  return _queueStats(p => addStatsIncrement(p, { chars: { [charId]: {
    name: charName || '',
    combat: { heal: amount },
    [bucket.field]: { [bucket.key]: { combat: { heal: amount } } },
  } } }));
}

// ── Émote utilisée (par perso) ───────────────────────────────────────────────
// Pas d'annulation possible.
export function bumpDamageTaken(charId, charName, amount, { ko = false } = {}) {
  const dmg = Math.max(0, Number(amount) || 0);
  if (!charId || (dmg <= 0 && !ko)) return;
  const bucket = _statsBucket();
  const combat = {};
  if (dmg > 0) combat.dmgTaken = dmg;
  if (ko) combat.kosTaken = 1;
  return _queueStats(p => addStatsIncrement(p, { chars: { [charId]: {
    name: charName || '',
    combat,
    [bucket.field]: { [bucket.key]: { combat } },
  } } }));
}

export function bumpEmote(charId, charName, emoteName) {
  if (!charId || !emoteName) return;
  const bucket = _statsBucket();
  return _queueStats(p => addStatsIncrement(p, { chars: { [charId]: {
    name: charName || '',
    emotes: { [emoteName]: 1 },
    [bucket.field]: { [bucket.key]: { emotes: { [emoteName]: 1 } } },
  } } }));
}

export function bumpSkill(charId, charName, skill, { crit = false, fumble = false, natural = null, total = null } = {}) {
  if (!charId || !skill) return;
  // Les clés de map (charId, skill) peuvent contenir accents/espaces → on passe
  // par des OBJETS imbriqués (pas des field-paths pointés) pour rester valide.
  const bucket = _statsBucket();
  const hasDetail = natural !== null && natural !== '' && total !== null && total !== ''
    && Number.isFinite(Number(natural)) && Number.isFinite(Number(total));
  const sk = () => ({
    rolls: 1,
    crits: crit ? 1 : 0,
    fumbles: fumble ? 1 : 0,
    trackedRolls: hasDetail ? 1 : 0,
    naturalTotal: hasDetail ? Number(natural) : 0,
    resultTotal: hasDetail ? Number(total) : 0,
  });
  return _queueStats(p => addStatsIncrement(p, { chars: { [charId]: {
    name: charName || '',
    skills: { [skill]: sk() },
    [bucket.field]: { [bucket.key]: { skills: { [skill]: sk() } } },
  } } }));
}
