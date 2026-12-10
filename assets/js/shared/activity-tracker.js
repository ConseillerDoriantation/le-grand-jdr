// ══════════════════════════════════════════════════════════════════════════════
// ACTIVITY-TRACKER.JS — Mesure de l'activité du joueur pour les stats MJ
//
// Quota : aucune lecture ; au plus UNE écriture toutes les 15 min par joueur,
// et seulement s'il y a eu de l'activité. Entre deux envois, les compteurs
// vivent en localStorage (partagés entre onglets, conservés à la fermeture) :
// rien n'est perdu, l'envoi suivant les rattrape. Format : activity-log.js.
//
// Une minute ne compte que si l'onglet est visible ET qu'il y a eu une saisie
// (souris, clavier, toucher) dans les 10 dernières minutes : un onglet oublié
// ouvert la nuit ne gonfle pas les chiffres. Le minuteur s'arrête quand
// l'onglet est masqué.
// ══════════════════════════════════════════════════════════════════════════════
import { saveDoc, incrementValue, deleteFieldValue, serverTimestampValue, getCurrentAdventureId } from '../data/firestore.js';
import { STATE } from '../core/state.js';
import { lsJson } from './local-storage.js';
import {
  ACTIVITY_COL, ACTIVITY_IDLE_MS, ACTIVITY_SESSION_GAP_MS,
  activityDayKey, addActivity, mergeActivity, isActivityEmpty, buildActivityPayload, activityPrunePlan,
} from './activity-log.js';

const TICK_MS = 60_000;
const FLUSH_MS = 15 * 60_000;
const INPUT_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];

let _adv = '';
let _uid = '';
let _timer = null;
let _lastInputAt = 0;
let _flushing = false;
let _listeners = [];

const _key = () => `jdr-activity:${_adv}:${_uid}`;
const _read = () => {
  const state = lsJson.get(_key(), null);
  return state && typeof state === 'object'
    ? { pending: state.pending || {}, lastFlushAt: Number(state.lastFlushAt) || 0, lastActiveAt: Number(state.lastActiveAt) || 0, prunedThrough: String(state.prunedThrough || '') }
    : { pending: {}, lastFlushAt: 0, lastActiveAt: 0, prunedThrough: '' };
};
const _write = (state) => lsJson.set(_key(), state);

// Lecture-modification-écriture immédiate du localStorage : deux onglets ouverts
// cumulent dans le même tampon au lieu de s'écraser.
function _record(event, state = _read()) {
  addActivity(state.pending, { day: activityDayKey(), ...event });
  _write(state);
  return state;
}

// Marque l'utilisateur actif maintenant ; une reprise après une longue pause
// compte comme une nouvelle connexion.
function _touch() {
  const state = _read();
  const now = Date.now();
  if (now - state.lastActiveAt > ACTIVITY_SESSION_GAP_MS) addActivity(state.pending, { day: activityDayKey(), sessions: 1 });
  state.lastActiveAt = now;
  _write(state);
  return state;
}

// Heure du serveur web (en-tête `Date`, à la seconde) : référence indépendante
// de l'horloge du joueur, sans lecture Firestore.
async function _serverNow() {
  try {
    const res = await fetch(location.href, { method: 'HEAD', cache: 'no-store' });
    const ms = Date.parse(res.headers.get('date') || '');
    return Number.isFinite(ms) ? ms : null;
  } catch (err) {
    console.debug('[activity] heure serveur indisponible', err);
    return null;
  }
}

async function _flush({ force = false } = {}) {
  if (_flushing || !_uid || !_adv || getCurrentAdventureId() !== _adv) return;
  const first = _read();
  if (isActivityEmpty(first.pending)) return;
  if (!force && Date.now() - first.lastFlushAt < FLUSH_MS) return;
  _flushing = true; // avant toute attente : un 2e envoi ne doit pas repartir avec le même tampon
  const uid = _uid;
  const adv = _adv;
  try {
    // Jours expirés : supprimés du doc dans ce même envoi ; un tampon resté en
    // localStorage plus longtemps que la rétention n'est pas renvoyé. Dès que
    // l'horloge locale annonce une purge (≈ 1 fois par jour), la date est
    // reprise de l'en-tête HTTP `Date` du site (0 lecture Firestore) : une
    // horloge déréglée n'efface jamais de jours encore affichés au MJ ; sans
    // heure serveur, pas de purge.
    const serverNow = activityPrunePlan(first.prunedThrough).days.length ? await _serverNow() : null;
    if (adv !== _adv || uid !== _uid) return;
    const state = _read(); // relu après l'attente : d'autres minutes ont pu s'ajouter
    // Un autre onglet a pu envoyer pendant l'attente : le plafond vaut pour tous.
    if (!force && Date.now() - state.lastFlushAt < FLUSH_MS) return;
    const batch = state.pending;
    const prune = serverNow ? activityPrunePlan(state.prunedThrough, serverNow) : null;
    if (prune) Object.keys(batch).forEach(day => { if (day <= prune.cutoff) delete batch[day]; });
    if (isActivityEmpty(batch)) { _write({ ...state, pending: {} }); return; }
    // Le tampon est vidé AVANT l'envoi : une fois confiée au SDK (file d'écritures
    // persistée), l'écriture n'est plus à nous. En cas d'échec, on la remet en file.
    _write({ ...state, pending: {}, lastFlushAt: Date.now() });
    try {
      const payload = buildActivityPayload(batch, incrementValue);
      prune?.days.forEach(day => { payload.days[day] = deleteFieldValue(); });
      await saveDoc(ACTIVITY_COL, uid, {
        uid,
        pseudo: STATE.profile?.pseudo || STATE.user?.email?.split('@')[0] || '?',
        lastSeen: serverTimestampValue(),
        ...payload,
      }, { silent: true });
      if (prune?.days.length && adv === _adv && uid === _uid) _write({ ..._read(), prunedThrough: prune.through });
    } catch {
      if (adv === _adv && uid === _uid) {
        const current = _read();
        mergeActivity(current.pending, batch);
        _write(current);
      }
    }
  } finally {
    _flushing = false;
  }
}

function _tick() {
  _timer = setTimeout(_tick, TICK_MS);
  if (document.hidden) return;
  if (Date.now() - _lastInputAt > ACTIVITY_IDLE_MS) return;
  const state = _touch();
  _record({ page: STATE.currentPage || '', minutes: 1, hour: new Date().getHours() }, state);
  void _flush();
}

function _startTimer() {
  if (_timer || document.hidden) return;
  _timer = setTimeout(_tick, TICK_MS);
}

function _stopTimer() {
  if (_timer) { clearTimeout(_timer); _timer = null; }
}

function _on(target, type, handler, options) {
  target.addEventListener(type, handler, options);
  _listeners.push(() => target.removeEventListener(type, handler, options));
}

export function startActivityTracker(advId, uid) {
  stopActivityTracker();
  if (!advId || !uid || typeof document === 'undefined') return;
  _adv = advId;
  _uid = uid;
  _lastInputAt = Date.now();

  const onInput = () => { _lastInputAt = Date.now(); };
  INPUT_EVENTS.forEach(type => _on(window, type, onInput, { passive: true, capture: true }));
  _on(document, 'visibilitychange', () => {
    if (document.hidden) {
      _stopTimer();
      void _flush(); // même plafond de 15 min : ne coûte rien de plus
      return;
    }
    _lastInputAt = Date.now();
    _touch();
    _startTimer();
  });
  _on(document, 'app:page-changed', (event) => {
    const page = event?.detail?.page;
    if (page && !document.hidden) _record({ page, views: 1 });
  });
  _on(document, 'app:session-releasing', stopActivityTracker);

  if (!document.hidden) {
    _touch();
    if (STATE.currentPage) _record({ page: STATE.currentPage, views: 1 });
  }
  _startTimer();
}

// Les compteurs non envoyés restent en localStorage : ils partiront à la
// prochaine visite de cette aventure (aucune écriture pendant une déconnexion).
export function stopActivityTracker() {
  _stopTimer();
  _listeners.forEach(off => off());
  _listeners = [];
  _adv = '';
  _uid = '';
}
