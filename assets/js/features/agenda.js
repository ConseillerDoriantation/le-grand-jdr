// Agenda v2 — données temps réel, actions de page et sauvegarde.
import { STATE } from '../core/state.js';
import { deleteFromCol, getCachedCollection, getCurrentAdventureId, mutateInCol, replaceDoc, saveDoc } from '../data/firestore.js';
import { navigate } from '../core/navigation.js';
import { sessionRoute, sessionSelection, withReminder } from '../shared/campaign-session.js';
import { sessionOverview, sessionsHtml } from './agenda-sessions-view.js';
import { watchPageCollection, watchPageDoc } from '../shared/realtime.js';
import { isTypingTarget } from '../shared/typing-target.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { _esc } from '../shared/html.js';
import { localDayKey, pad2 } from '../shared/format.js';
import { timeAgo } from '../shared/relative-time.js';
import { confirmModal } from '../shared/modal.js';
import { characterPortraitSrc } from '../shared/portraits.js';
import { isFeatureEnabled } from '../shared/features.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';
import { agendaSessionsFromDoc, agendaSessionTime, validAgendaTime } from '../shared/agenda-sessions.js';
import { mergeRecurringPreset } from './agenda-utils.js';
import { isUsableSummary } from '../shared/dashboard-summary.js';
import { AGENDA_DAYS, AGENDA_SLOTS, createAgendaPlan } from './agenda-plan.js';
import { agendaClass as cls, agendaMarkup as markup, createAgendaView } from './agenda-view.js';
import PAGES from './pages.js';
import { deepClone as clone } from '../shared/clone.js';

let _ag, U, L, V;
let bound = false;
const agendaWeeks = () => matchMedia('(max-width: 768px)').matches ? 1 : 5;
const el = id => document.getElementById('ag-v2-' + id);
const root = () => el('root');
const active = () => root() && STATE.currentPage === 'agenda';
const isoDay = () => new Date();
const weekStart = () => U.weeks === 1 ? L.TODAY : L.mondayOf(L.TODAY);
const GROUP_COLORS = ['var(--arcane)', 'var(--blue)', 'var(--arcane-light)', 'color-mix(in srgb,var(--blue) 75%,var(--emerald))', 'color-mix(in srgb,var(--arcane) 34%,var(--text-muted))'];
// identity()/_availabilityForUid() reparcourent membres + dispos à chaque appel,
// appelés par créneau et par participant → coût quadratique sur un rendu. Mémo
// valable le temps d'un rendu seulement (données figées), jamais entre deux.
let _idMemo = null, _availMemo = null;
function withRenderMemo(fn) {
  if (_idMemo) return fn();
  _idMemo = new Map(); _availMemo = new Map();
  try { return fn(); } finally { _idMemo = _availMemo = null; }
}
const identity = uid => {
  if (_idMemo?.has(uid)) return _idMemo.get(uid);
  const key = _myUidAliases().includes(uid) ? _uidIdentityKey(STATE.user?.uid) : _uidIdentityKey(uid);
  _idMemo?.set(uid, key);
  return key;
};
const json = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const same = (a, b) => json(a) === json(b);
const safeDay = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso || '');
const safeSlot = slot => AGENDA_SLOTS.some(s => s.id === slot);
const validState = v => ['', 'ok', 'maybe', 'no'].includes(v);
const ret = (done, message) => ({ done, message });

function _uniq(arr = []) {
  return [...new Set((arr || []).filter(Boolean))];
}
function _emailKey(email = '') {
  return String(email || '').trim().toLowerCase();
}
function _userUid(u) {
  return (u && (u.uid || u.id)) || '';
}
function _userAliases(u) {
  if (!u) return [];
  return _uniq([
    u.id,
    u.uid,
    ...(Array.isArray(u.previousUids) ? u.previousUids : []),
    ...(Array.isArray(u.uidAliases) ? u.uidAliases : []),
  ]);
}
function _userForUid(uid) {
  if (!uid) return null;
  return (_ag.users || []).find(u => _userAliases(u).includes(uid)) || null;
}
// Membres de l'aventure courante sous forme d'objets {id,uid,pseudo,email}, dérivés
// du doc aventure (memberProfiles + tableaux d'uid) — sans lire la collection `users`.
function _membersFromAdventure() {
  const adv = STATE.adventure;
  if (!adv) return [];
  const profiles = adv.memberProfiles || {};
  const uids = _uniq([...(adv.admins || []), ...(adv.players || []), ...(adv.accessList || [])]);
  return uids.map(uid => {
    const p = profiles[uid];
    const prof = (p && typeof p === 'object') ? p : {};
    return { ...prof, id: uid, uid, pseudo: prof.pseudo || '', email: prof.email || '' };
  });
}
function _uidIdentityKey(uid) {
  const user = _userForUid(uid);
  const email = _emailKey(user?.email);
  return email ? `email:${email}` : `uid:${uid || ''}`;
}
function _aliasesForIdentity(key) {
  const aliases = new Set();
  if (STATE.user?.uid && identity(STATE.user.uid) === key) _myUidAliases().forEach(uid => aliases.add(uid));
  (_ag.users || []).forEach(u => {
    const uid = _userUid(u);
    if (!uid || identity(uid) !== key) return;
    _userAliases(u).forEach(alias => aliases.add(alias));
  });
  (_ag.allAvails || []).forEach(a => {
    const uid = a.uid || a.id;
    if (uid && identity(uid) === key) aliases.add(uid);
  });
  return aliases;
}
function _availabilityForUid(uid) {
  if (_availMemo?.has(uid)) return _availMemo.get(uid);
  const key = identity(uid);
  const aliases = _aliasesForIdentity(key);
  const candidates = (_ag.allAvails || []).filter(a => aliases.has(a.uid || a.id));
  const updated = a => Number(a.updatedAt?.toMillis?.() ?? a.updatedAt) || 0;
  const found = candidates.length ? candidates.sort((a, b) => updated(b) - updated(a))[0] : null;
  _availMemo?.set(uid, found);
  return found;
}
function _canonicalUserForIdentity(key) {
  const users = (_ag.users || []).filter(u => {
    const uid = _userUid(u);
    return uid && _uidIdentityKey(uid) === key;
  });
  if (!users.length) return null;
  const current = users.find(u => _userUid(u) === STATE.user?.uid);
  if (current) return current;
  return users.sort((a, b) => _userAliases(b).length - _userAliases(a).length)[0];
}
function _normalizedParticipant(p = {}) {
  const key = identity(p.uid);
  const av = _availabilityForUid(p.uid);
  const user = _canonicalUserForIdentity(key);
  const uid = av?.uid || av?.id || _userUid(user) || p.uid;
  return {
    ...p,
    uid,
    nom: p.nom || user?.pseudo || av?.pseudo || '?',
  };
}
function _dedupeParticipants(parts = []) {
  const byKey = new Map();
  (Array.isArray(parts) ? parts : []).forEach(raw => {
    if (!raw?.uid) return;
    const p = _normalizedParticipant(raw);
    const key = identity(raw.uid);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, p);
      return;
    }
    const pHasAvail = !!_availabilityForUid(p.uid);
    const prevHasAvail = !!_availabilityForUid(prev.uid);
    if (p.uid === STATE.user?.uid || (pHasAvail && !prevHasAvail)) byKey.set(key, { ...prev, ...p });
  });
  return [...byKey.values()];
}
function _questParticipants(quest = {}) {
  return _dedupeParticipants(quest.participants || []);
}
// Groupes de planification = groupes issus de la Trame (quêtes liées à une mission,
// statut « En cours »). Les anciennes quêtes autonomes (sans missionId) sont ignorées.
function _planningGroups() {
  return (_ag.quests || []).filter(q => q && q.missionId);
}
function _activePlanningGroups() {
  return _planningGroups().filter(q => (q.statut || 'active') === 'active');
}
// Anciennes quêtes autonomes (sans missionId) — à supprimer (on se base sur la Trame).
function _legacyQuests() {
  return (_ag.quests || []).filter(q => q && !q.missionId);
}
function _myUidAliases() {
  return _uniq([
    STATE.user?.uid,
    ...(Array.isArray(STATE.profile?.previousUids) ? STATE.profile.previousUids : []),
    ...(Array.isArray(STATE.profile?.uidAliases) ? STATE.profile.uidAliases : []),
  ]);
}

function groupModel(q, missions, chars) {
  const source = missions.get(q.missionId);
  const hidden = source?.visibleJoueurs === false && !STATE.isAdmin;
  const mission = hidden ? null : source;
  const titre = String(q.titre || q.nom || 'Groupe');
  const hash = String(q.id).split('').reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 0);
  return {
    id: q.id, titre, short: titre,
    mission: mission?.titre || mission?.nom || (!hidden && q.missionTitle) || 'Mission de la Trame',
    missionId: !hidden && isFeatureEnabled('story') ? q.missionId : '',
    cover: mission?.imageUrl || '', act: mission?.acte || '',
    lieu: q.lieu || mission?.lieu || '',
    c: GROUP_COLORS[hash % GROUP_COLORS.length],
    members: _questParticipants(q).map(p => {
      const c = chars.get(p.charId || p.characterId) || {};
      return { uid: p.uid, aliases: [..._aliasesForIdentity(identity(p.uid))], nom: String(c.nom || p.nom || '?'), cl: c.classe || p.classe || '', photo: characterPortraitSrc(c) || characterPortraitSrc(p), photoX: c.photoX ?? p.photoX, photoY: c.photoY ?? p.photoY };
    }),
  };
}

function plan(doc = _ag.nextSession) {
  const missions = new Map(_ag.summaryGroups);
  for (const m of getCachedCollection('story') || []) missions.set(m.id, m);
  const chars = new Map((STATE.characters || []).map(c => [c.id, c]));
  const allGroups = _planningGroups().map(q => groupModel(q, missions, chars));
  const activeIds = new Set(_activePlanningGroups().map(g => g.id));
  const sessions = agendaSessionsFromDoc(doc).filter(x => safeDay(x.date) && safeSlot(x.slot)).map(x => ({ ...x, questId: x.questId || '' }));
  const known = new Set(allGroups.map(g => g.id));
  for (const x of sessions) if (!known.has(x.questId)) {
    known.add(x.questId);
    allGroups.push({ id: x.questId || '', titre: x.questTitle || 'Groupe', short: x.questTitle || 'Groupe', c: 'var(--blue)', members: [] });
  }
  const uid = STATE.user?.uid || '';
  return createAgendaPlan({
    today: isoDay(), sessions, cadence: doc?.cadence, activeGroups: allGroups.filter(g => activeIds.has(g.id)), allGroups,
    gmUid: uid, identityKey: identity,
    resolveAvailability: u => identity(u) === identity(uid) ? _ag.myAvail : _availabilityForUid(u),
    pseudo: u => _userForUid(u)?.pseudo || _availabilityForUid(u)?.pseudo || (u === uid ? STATE.profile?.pseudo : '') || '?',
  });
}
const ago = ts => timeAgo(ts, { invalid: 'à une date inconnue', prefix: 'il y a ' });
function refreshView() {
  withRenderMemo(() => {
    L = plan();
    V = createAgendaView(L, {
      slots: AGENDA_SLOTS, days: AGENDA_DAYS, mj: STATE.user?.uid || '', player: STATE.user?.uid || '',
      legacyCount: _legacyQuests().length, ago,
    }, U);
  });
}
function html(id, value) {
  const target = el(id); if (!target) return;
  target.innerHTML = markup(value);
  if (id === 'top') target.querySelectorAll('[data-a="mode"]').forEach(btn => {
    btn.setAttribute('data-nav-sub', MODE_SUB[btn.dataset.m]);
  });
}
function hideTip() { el('tip')?.classList.remove(cls('on')); if (_ag) _ag.tip = null; }
function placePop() {
  const p = el('pop'); if (!p || p.hidden || !U.pop) return;
  const { gid, iso, slot } = U.pop;
  const a = el('cal').querySelector('[data-a="slot"][data-g="' + CSS.escape(gid) + '"][data-iso="' + iso + '"][data-slot="' + slot + '"]');
  if (!a) return;
  a.classList.add(cls('is-anchor'));
  const nav = document.querySelector('#app .bottom-nav');
  const bottom = nav?.offsetHeight ? Math.min(innerHeight, nav.getBoundingClientRect().top) : innerHeight;
  p.style.maxHeight = Math.max(100, bottom - 20) + 'px';
  const r = a.getBoundingClientRect(), w = p.offsetWidth, h = p.offsetHeight;
  let x = r.right + 12;
  if (x + w > innerWidth - 12) x = r.left - w - 12;
  p.style.left = Math.max(8, Math.min(innerWidth - w - 8, x)) + 'px';
  p.style.top = Math.max(8, Math.min(bottom - h - 8, r.top + r.height / 2 - 70)) + 'px';
}
function renderPop() {
  const p = el('pop'); if (!p) return;
  el('cal').querySelectorAll('.' + cls('is-anchor')).forEach(a => a.classList.remove(cls('is-anchor')));
  const g = U.pop && L.group(U.pop.gid);
  p.hidden = !g || !V.isMJ();
  html('pop', p.hidden ? '' : V.popHtml());
  if (!p.hidden) {
    p.style.setProperty('--gc', g.c);
    p.style.left = '8px'; p.style.top = '8px';
    placePop();
  }
}
function render(options) { withRenderMemo(() => renderNow(options)); }
function renderNow({ force = false } = {}) {
  if (!active() || (!force && (_ag.paint || _ag.drag?.on))) return;
  const scroll = el('scroll').scrollLeft, drawerScroll = el('drw').scrollTop;
  const activeCell = root().contains(document.activeElement) && document.activeElement.matches('[data-paint]')
    ? document.activeElement.dataset : null;
  const listTop = el('sessions').querySelector('.' + cls('meeting-index'))?.scrollTop || 0;
  const weeks = agendaWeeks();
  if (weeks !== U.weeks) {
    const delta = L.diff(U.start, weekStart());
    U.weeks = weeks;
    U.start = L.addDays(weekStart(), Math.round(delta / 7) * 7);
    U.pop = null;
  }
  hideTip(); refreshView();
  if (!L.group(U.focus)) U.focus = null;
  if (!L.group(U.drawer)) U.drawer = null;
  if (U.move && !L.byKey(U.move)) U.move = null;
  const mj = V.isMJ(), mode = V.calMode();
  html('top', V.topHtml());
  root().style.setProperty('--hdr-h', Math.max(0, el('hdr').getBoundingClientRect().bottom) + 'px');
  const overview = U.mode === 'sessions';
  el('sessions').hidden = !overview;
  html('sessions', overview ? sessionsHtml(meeting(), L, V, _ag.myAvailLoaded) : '');
  if (overview) {
    const index = el('sessions').querySelector('.' + cls('meeting-index'));
    if (index) {
      index.scrollTop = listTop;
      const current = index.querySelector('[aria-current=true]');
      if (current?.offsetWidth) {
        const top = current.getBoundingClientRect().top - index.getBoundingClientRect().top;
        if (top < 0 || top + current.offsetHeight > index.clientHeight) index.scrollTop += top;
      }
    }
  }
  el('cal-sec').hidden = overview;
  el('pl').hidden = overview || mj; html('pl', el('pl').hidden ? '' : V.playerHtml());
  el('groups').hidden = !mj || U.mode !== 'plan'; html('groups', el('groups').hidden ? '' : V.cardsHtml());
  for (const section of el('wrap').children) section.classList.remove(cls('is-first'));
  [...el('wrap').children].find(section => !section.hidden)?.classList.add(cls('is-first'));
  if (!overview) {
    html('cal-hd', V.calHdHtml());
    html('cal-tools', mode === 'mi' ? V.brushHtml() : V.moveBarHtml());
    html('rec', mode === 'mi' && U.recOpen ? V.recHtml() : '');
    el('cal').className = [cls('cal'), cls('m-' + mode), U.move ? cls('is-moving') : ''].join(' ');
    html('cal', V.calHtml());
    if (U.move) el('cal').querySelector('[data-key="' + CSS.escape(U.move) + '"]')?.classList.add(cls('is-src'));
    html('leg', V.legHtml());
  }
  const drawer = mj && Boolean(U.drawer);
  root().classList.toggle(cls('drw-open'), drawer);
  root().classList.toggle(cls('paint-armed'), U.armed);
  el('drw').hidden = !drawer; html('drw', drawer ? V.drawerHtml() : '');
  el('drw').scrollTop = drawerScroll;
  el('scroll').scrollLeft = scroll;
  syncSaveStatus();
  renderPop();
  if (activeCell) {
    const key = activeCell.day ? 'day' : 'iso';
    const selector = `[data-paint="${CSS.escape(activeCell.paint)}"][data-${key}="${CSS.escape(activeCell[key])}"][data-slot="${CSS.escape(activeCell.slot)}"]`;
    root().querySelector(selector)?.focus({ preventScroll:true });
  }
}
// Coalesce les rafales d'abonnements (dispos/quêtes/séance arrivent ensemble à
// l'ouverture) → un seul rendu complet (~150 ms chacun) au lieu de quatre.
let _renderQueued = false;
function renderSoon() {
  if (_renderQueued) return;
  _renderQueued = true;
  queueMicrotask(() => { _renderQueued = false; render(); });
}
function scrollToCal() { el('cal-sec')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
function toast(message, undo = null) {
  if (!active()) return;
  _ag.undo = undo;
  html('toast', '<span>' + _esc(message) + '</span>' + (undo ? '<button type="button" data-a="undo">Annuler</button>' : ''));
  el('toast').classList.add(cls('on'));
  clearTimeout(_ag.toastTimer);
  _ag.toastTimer = setTimeout(() => { el('toast')?.classList.remove(cls('on')); }, undo ? 7000 : 3800);
}
function syncSaveStatus() {
  const node = document.getElementById('ag-save-status');
  if (!node) return;
  const status = _ag.saveStatus;
  node.textContent = { pending: '● Modifications…', saving: '↻ Enregistrement…', saved: '✓ Enregistré', error: 'Échec de sauvegarde' }[status] || '';
  node.className = cls('save') + (status ? ' is-' + status : '');
}
function _setSaveStatus(status = '', scope = _ag) {
  scope.saveStatus = status;
  if (_ag === scope) syncSaveStatus();
  clearTimeout(scope.saveStatusTimer);
  if (status === 'saved') scope.saveStatusTimer = setTimeout(() => _setSaveStatus('', scope), 1800);
}
function _scheduleSave() {
  const scope = _ag;
  clearTimeout(scope.saveTimer);
  const rev = ++scope.saveRevision;
  scope.savePending = true;
  _setSaveStatus('pending');
  scope.saveTimer = setTimeout(() => _saveAvail(scope, rev), 600);
}
async function _saveAvail(scope = _ag, rev = scope?.saveRevision) {
  if (!scope?.savePending || scope.writeRevision === rev || scope.adventureId !== getCurrentAdventureId() || scope.uid !== STATE.user?.uid) return;
  const payload = { ...clone(scope.myAvail), uid: scope.uid, pseudo: STATE.profile?.pseudo || STATE.user.email || '?', updatedAt: Date.now() };
  scope.writeRevision = rev;
  if (rev === scope.saveRevision) _setSaveStatus('saving', scope);
  try {
    await replaceDoc('availabilities', scope.uid, payload);
    if (rev === scope.saveRevision) {
      scope.savePending = false;
      scope.myAvail.updatedAt = payload.updatedAt;
      _setSaveStatus('saved', scope);
    }
  } catch (e) {
    scope.writeRevision = null;
    notifySaveError(e);
    if (rev === scope.saveRevision) _setSaveStatus('error', scope);
  }
}
function _setSlotVal(dateISO, slotId, val) {
  if (!_ag.myAvail) _ag.myAvail = { slots: {}, recurring: {} };
  _ag.myAvail.slots = _ag.myAvail.slots || {};
  _ag.myAvail.slots[dateISO] = _ag.myAvail.slots[dateISO] || {};
  if (val) _ag.myAvail.slots[dateISO][slotId] = val;
  else delete _ag.myAvail.slots[dateISO][slotId];
  if (Object.keys(_ag.myAvail.slots[dateISO]).length === 0) delete _ag.myAvail.slots[dateISO];
}
function _setRecVal(dayId, slotId, val) {
  if (!_ag.myAvail) _ag.myAvail = { slots: {}, recurring: {} };
  _ag.myAvail.recurring = _ag.myAvail.recurring || {};
  _ag.myAvail.recurring[dayId] = _ag.myAvail.recurring[dayId] || {};
  if (val) _ag.myAvail.recurring[dayId][slotId] = val;
  else delete _ag.myAvail.recurring[dayId][slotId];
  if (Object.keys(_ag.myAvail.recurring[dayId]).length === 0) delete _ag.myAvail.recurring[dayId];
}


function changeAvailability(change, message) {
  const before = clone(_ag.myAvail);
  change();
  if (!same(before, _ag.myAvail)) {
    _scheduleSave();
    const revision = _ag.saveRevision;
    if (message) toast(message, () => {
      if (_ag.saveRevision !== revision) return toast('Tes disponibilités ont changé depuis.');
      _ag.myAvail = before; _scheduleSave(); render(); toast('Action annulée');
    });
  }
  render();
}
function sessionBits(doc) {
  const p = plan(doc);
  return { sessions: clone(p.ST.sessions), cadence: clone(p.ST.cadence) };
}
async function commitSessions(change, { undo = true } = {}) {
  if (!STATE.isAdmin || !V.isMJ() || _ag.sessionWriting || _ag.adventureId !== getCurrentAdventureId()) return;
  const scope = _ag, beforeDoc = scope.nextSession, before = sessionBits(beforeDoc), working = plan(beforeDoc);
  const outcome = change(working) || {};
  if (!outcome.done) { if (outcome.message) toast(outcome.message); return; }
  const patch = {};
  if (!same(before.sessions, working.ST.sessions)) patch.sessions = working.ST.sessions;
  if (!same(before.cadence, working.ST.cadence)) patch.cadence = Object.fromEntries(Object.entries(working.ST.cadence).filter(([id, value]) => before.cadence[id] !== value));
  if (!Object.keys(patch).length) return;
  scope.sessionWriting = true;
  try {
    await saveDoc('agenda_session', 'next', patch);
    if (scope !== _ag || !active()) return;
    const latest = scope.nextSession;
    if (latest === beforeDoc || Object.keys(patch).every(k => same(latest?.[k], beforeDoc?.[k]))) {
      scope.nextSession = { ...latest, ...patch, ...(patch.cadence ? { cadence: { ...latest?.cadence, ...patch.cadence } } : {}) };
    }
    if (outcome.close) { U.pop = null; U.move = null; }
    render();
    const undoFn = undo ? () => commitSessions(p => {
      if ((patch.sessions && !same(p.ST.sessions, patch.sessions)) || (patch.cadence && p.ST.cadence[outcome.cadenceId] !== patch.cadence[outcome.cadenceId])) return ret(false, 'Le planning a changé depuis. Annulation impossible.');
      if (patch.sessions) p.ST.sessions = before.sessions;
      if (patch.cadence) p.ST.cadence[outcome.cadenceId] = before.cadence[outcome.cadenceId] || 0;
      return ret(true, 'Action annulée');
    }, { undo: false }) : null;
    toast(outcome.message, undoFn);
  } catch (e) {
    if (e?.code === 'permission-denied') showNotif('Règle Firestore manquante pour agenda_session.', 'error');
    else notifySaveError(e);
  } finally { scope.sessionWriting = false; }
}
const MODE_SUB = { sessions: 'seances', mine: 'mes-dispos', plan: 'planning' };
const modeFor = sub => sub === 'planning' ? (STATE.isAdmin ? 'plan' : 'mine') : sub === 'mes-dispos' ? 'mine' : 'sessions';
function meeting() {
  return sessionOverview(L, _ag, { uid: _ag.uid, isAdmin: V.isMJ(), selected: U.session });
}
function selectSession(key) {
  const x = L.byKey(key);
  if (!x || !L.isConf(x) || (!V.isMJ() && !L.visibleTo(x, V.me()))) return;
  U.session = key;
  setRouteSub('agenda', sessionRoute(x));
  render();
  const nav = el('sessions').querySelector('.' + cls('meeting-index'));
  const current = nav?.querySelector('[aria-current="true"]');
  const target = current?.offsetWidth ? current : nav?.querySelector('select');
  target?.focus({ preventScroll:true });
}

function selectMode(mode, fromHistory = false) {
  if (!Object.hasOwn(MODE_SUB, mode) || (mode === 'plan' && !STATE.isAdmin)) return;
  U.mode = mode;
  U.pop = U.move = U.drawer = null;
  U.armed = false;
  if (!fromHistory) {
    const current = mode === 'sessions' && U.session && L.byKey(U.session);
    setRouteSub('agenda', current ? sessionRoute(current) : MODE_SUB[mode]);
  }
  render();
}
const label = (p, iso, slot) => V.fI(iso) + ' · ' + p.SLOT(slot).label;
const inWindow = date => L.diff(date, U.start) >= 0 && L.diff(date, L.addDays(U.start, U.weeks * 7)) < 0;
const isPast = x => L.dayDiff(x.date) < 0;
function jumpTo(x, move = false) {
  if (!x) return;
  const d = L.fromIso(x.date);
  if (!inWindow(d)) U.start = U.weeks === 1 ? d : L.mondayOf(d);
  U.focus = x.questId; U.mode = 'plan';
  U.move = move ? L.keyOf(x) : null;
  U.pop = move ? null : { gid: x.questId, iso: x.date, slot: x.slot };
  if (move) U.drawer = null;
  render(); scrollToCal();
}
function moveTo(k, iso, slot) {
  return commitSessions(p => {
    const r = p.moveSess(k, iso, slot);
    return { ...ret(r.ok, r.ok ? 'Séance déplacée · ' + label(p, iso, slot) : r.why), close: r.ok };
  });
}
function schedule(gid, iso, slot, time, repeat, force = false) {
  return commitSessions(p => {
    const r = p.program(gid, iso, slot, time, repeat, { force });
    const skipped = r.skipped.map(s => V.fI(s.iso) + ' (' + s.why + ')').join(', ');
    const msg = r.made.length ? r.made.length + (r.made.length > 1 ? ' séances programmées' : ' séance programmée · ' + label(p, iso, slot)) : 'Ce créneau n’est plus disponible.';
    return { ...ret(r.made.length > 0, msg + (skipped ? ' · Ignoré : ' + skipped : '')), close: true };
  });
}
function propose(gid, iso, slot, time) {
  return commitSessions(p => {
    const x = p.propose(gid, iso, slot, time);
    return { ...ret(Boolean(x), x ? 'Date proposée · ' + label(p, iso, slot) : 'Ce créneau n’est plus disponible.'), close: true };
  });
}
function fill(kind, index) {
  const uid = V.me(), cells = [];
  for (let w = 0; w < U.weeks; w++) for (let i = 0; i < 7; i++) {
    if ((kind === 'col' && i !== index) || (kind === 'week' && w !== index)) continue;
    const d = L.addDays(U.start, w * 7 + i);
    if (L.diff(d, L.TODAY) >= 0) AGENDA_SLOTS.forEach(slot => cells.push([L.toIso(d), slot.id]));
  }
  const clear = cells.every(([d, sl]) => L.slotSource(uid, d, sl) === 'exp' && L.slotState(uid, d, sl) === U.brush);
  changeAvailability(() => cells.forEach(([d, sl]) => _setSlotVal(d, sl, clear ? '' : U.brush)), 'Disponibilités mises à jour');
}
function exportIcs(x) {
  const g = L.group(x.questId);
  const txt = s => String(s || '').replace(/\\/g, '\\\\').replace(/\r?\n|\r/g, '\\n').replace(/[;,]/g, c => '\\' + c);
  const d = x.date.replaceAll('-', ''), [h, m] = agendaSessionTime(x).split(':').map(Number);
  const end = Math.min(23 * 60 + 59, (h + 3) * 60 + m);
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Grimorium//Agenda//FR', 'BEGIN:VEVENT',
    'UID:' + encodeURIComponent(x.questId || 'seance') + '-' + d + '-' + x.slot + '@grimorium',
    'DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z',
    'DTSTART:' + d + 'T' + pad2(h) + pad2(m) + '00',
    'DTEND:' + d + 'T' + pad2(Math.floor(end / 60)) + pad2(end % 60) + '00',
    'SUMMARY:' + txt('Séance · ' + g.titre), 'DESCRIPTION:' + txt(g.mission), 'END:VEVENT', 'END:VCALENDAR', ''];
  const url = URL.createObjectURL(new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = 'seance-' + x.date + '.ics';
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('Fichier .ics téléchargé');
}

const mjAction = new Set(['focus','drawer','drawer-close','slot','pop-close','time','program','propose','propose-q','poll-top','poll-close','confirm','unpropose','quick','cancel-sess','done','undone','move-start','move-cancel','jump','copy','cadence','legacy','reminder']);
const A = {
  calendar: () => scrollToCal(),
  nav: t => { const d = +t.dataset.d; U.start = d ? L.addDays(U.start, d * 7) : weekStart(); U.pop = null; render(); },
  mode: t => selectMode(t.dataset.m),
  'session-pick': t => selectSession(t.dataset.key),
  mission: t => {
    const { session, group } = meeting();
    if (group?.missionId && t.dataset.key === L.keyOf(session)) return navigate('story', { sub:'apercu/' + group.missionId });
  },
  attendance: t => {
    const { session, mine } = meeting(), value = t.dataset.v;
    if (!session || !mine || !_ag.myAvailLoaded || V.isMJ() || t.dataset.key !== L.keyOf(session) || !value || !validState(value)) return;
    changeAvailability(() => _setSlotVal(session.date, session.slot, value), 'Présence mise à jour');
  },
  brief: t => {
    const { session, shared } = meeting();
    if (shared && session?.questId && t.dataset.key === L.keyOf(session)) return navigate('dashboard', { sub: 'reprise/' + session.questId });
  },
  reminder: async t => {
    const scope = _ag, { session, pending } = meeting();
    if (!session || !scope.myAvailLoaded || !pending.length || t.dataset.key !== L.keyOf(session) || scope.reminding) return;
    scope.reminding = true;
    try {
      const sent = await mutateInCol('agenda_session', 'next', doc => {
        if (!active() || _ag !== scope || !STATE.isAdmin || U.mode !== 'sessions') return null;
        const latest = meeting();
        if (!latest.session || L.keyOf(latest.session) !== t.dataset.key) return null;
        const ids = pending.filter(p => latest.pending.some(next => p.uid === next.uid)).map(p => p.uid);
        return withReminder(doc, session, ids, localDayKey(), Date.now());
      });
      if (active() && _ag === scope) showNotif(sent ? 'Rappel envoyé aux personnes sans réponse.' : 'Séance modifiée ou rappel déjà envoyé.', sent ? 'success' : 'info');
    } finally { scope.reminding = false; }
  },
  focus: t => { if (U.move) return; U.focus = U.focus === t.dataset.g ? null : t.dataset.g || null; U.pop = null; if (U.focus && U.drawer) U.drawer = U.focus; render(); if (U.focus) scrollToCal(); },
  drawer: t => { U.drawer = U.focus = t.dataset.g; U.pop = null; render(); },
  'drawer-close': () => { U.drawer = null; render(); },
  slot: t => {
    const { g, iso, slot } = t.dataset;
    if (U.move) { if (L.byKey(U.move)?.questId === g) return moveTo(U.move, iso, slot); return; }
    if (U.pop?.gid === g && U.pop.iso === iso && U.pop.slot === slot) U.pop = null;
    else Object.assign(U, { pop: { gid: g, iso, slot }, popTime: null, popRepeat: 0 });
    renderPop();
  },
  'pop-close': () => { U.pop = null; renderPop(); },
  time: t => {
    if (!U.pop || !validAgendaTime(t.dataset.t)) return;
    const P = U.pop, time = t.dataset.t, x = L.slotSess(P.gid, P.iso, P.slot);
    if (!x) { U.popTime = time; renderPop(); return; }
    return commitSessions(p => ret(Boolean(p.patchSess(p.keyOf(x), { time })), 'Heure de la séance · ' + V.hFr(time)));
  },
  program: () => {
    if (!U.pop) return;
    const P = U.pop;
    return schedule(P.gid, P.iso, P.slot, U.popTime, U.popRepeat, L.conv(L.group(P.gid), P.iso, P.slot).out);
  },
  quick: t => schedule(t.dataset.g, t.dataset.iso, t.dataset.slot),
  propose: () => U.pop && propose(U.pop.gid, U.pop.iso, U.pop.slot, U.popTime),
  'propose-q': t => propose(t.dataset.g, t.dataset.iso, t.dataset.slot),
  'poll-top': t => commitSessions(p => {
    const g = p.group(t.dataset.g), n = p.suggest(g, { limit: 3 }).filter(s => p.propose(g.id, s.iso, s.sl.id)).length;
    return ret(n > 0, n ? n + ' dates proposées' : 'Aucun créneau disponible.');
  }),
  'poll-close': t => commitSessions(p => { p.closePoll(t.dataset.g); return ret(true, 'Sondage clos'); }),
  confirm: t => commitSessions(p => {
    const x = p.byKey(t.dataset.key), n = p.confirmProp(t.dataset.key, { force: t.dataset.force === '1' });
    return { ...ret(n !== null, n === null ? 'Ce créneau n’est plus disponible.' : 'Séance confirmée · ' + label(p, x.date, x.slot) + (n ? ' · autres dates retirées' : '')), close: true };
  }),
  unpropose: t => commitSessions(p => ({ ...ret(p.removeSess(t.dataset.key), 'Date retirée du sondage'), close: true })),
  'cancel-sess': t => commitSessions(p => ({ ...ret(p.removeSess(t.dataset.key), 'Séance retirée'), close: true })),
  done: t => commitSessions(p => ({ ...ret(Boolean(p.patchSess(t.dataset.key, { done: true, doneAt: Date.now() })), 'Séance marquée jouée'), close: true })),
  undone: t => commitSessions(p => ({ ...ret(Boolean(p.patchSess(t.dataset.key, { done: false, doneAt: null })), 'Séance rouverte'), close: true })),
  'move-start': t => jumpTo(L.byKey(t.dataset.key), true),
  'move-cancel': () => { U.move = null; render(); },
  jump: t => jumpTo(L.byKey(t.dataset.key)),
  copy: async t => {
    const x = L.byKey(t.dataset.key); if (!x) return;
    const g = L.group(x.questId), cast = L.members(g).map(m => m.nom + ' (' + L.pseudo(m.uid) + ')');
    try { await navigator.clipboard.writeText('Prochaine séance · ' + g.titre + '\n' + V.cap(V.fL(L.fromIso(x.date))) + ' à ' + V.hFr(x.time) + (cast.length ? '\nAvec ' + cast.join(', ') : '')); toast('Annonce copiée pour Discord'); }
    catch { toast('Impossible de copier l’annonce.'); }
  },
  cadence: t => commitSessions(p => {
    p.setCadence(t.dataset.g, +t.dataset.v);
    return { ...ret(true, 'Rythme enregistré'), cadenceId: t.dataset.g };
  }),
  ics: t => { const x = L.byKey(t.dataset.key); if (x && L.isConf(x) && (V.isMJ() || L.visibleTo(x, V.me()))) exportIcs(x); },
  absent: t => {
    const x = L.byKey(t.dataset.key); if (!x || !L.isConf(x) || isPast(x) || !L.visibleTo(x, V.me())) return;
    const comes = L.slotState(V.me(), x.date, x.slot) === 'no';
    changeAvailability(() => _setSlotVal(x.date, x.slot, comes ? 'ok' : 'no'), comes ? 'Ta présence est confirmée' : 'Absence signalée au MJ');
  },
  ask: t => {
    const x = L.byKey(t.dataset.key);
    if (!x || L.isConf(x) || isPast(x) || !L.visibleTo(x, V.me()) || !validState(t.dataset.v) || !t.dataset.v) return;
    U.answers.set(t.dataset.key, t.dataset.v);
    html('pl', V.playerHtml());
  },
  'ask-ok': t => {
    const g = L.group(t.dataset.g); if (!g) return;
    const props = L.poll(g).props.filter(x => L.visibleTo(x, V.me()));
    const answers = props.map(x => [x, U.answers.get(L.keyOf(x)) || L.slotState(V.me(), x.date, x.slot)]);
    if (!answers.length || answers.some(([, v]) => !v)) return;
    changeAvailability(() => answers.forEach(([x, v]) => { _setSlotVal(x.date, x.slot, v); U.answers.delete(L.keyOf(x)); }), 'Réponses enregistrées dans tes disponibilités');
  },
  brush: t => setBrush(t.dataset.v),
  unarm: () => { U.armed = false; render(); },
  rec: () => { U.recOpen = !U.recOpen; render(); },
  preset: async t => {
    const preset = t.dataset.p, scope = _ag;
    if (preset === 'reset' && !await confirmModal('Effacer la semaine type ? Tes dates sont conservées.', { title: 'Semaine type', confirmLabel: 'Effacer' })) return;
    if (scope !== _ag || !active()) return;
    changeAvailability(() => { _ag.myAvail.recurring = preset === 'reset' ? {} : mergeRecurringPreset(_ag.myAvail.recurring, preset); }, 'Semaine type mise à jour');
  },
  'fill-col': t => fill('col', +t.dataset.col),
  'fill-week': t => fill('week', +t.dataset.w),
  'clear-exp': async () => {
    const scope = _ag;
    if (!Object.keys(scope.myAvail.slots || {}).length) return toast('Aucune disponibilité datée à effacer');
    if (!await confirmModal('Effacer toutes tes disponibilités datées, y compris tes réponses ? Ta semaine type est conservée.', { title: 'Disponibilités', confirmLabel: 'Effacer', danger: true })) return;
    if (scope === _ag && active()) changeAvailability(() => { scope.myAvail.slots = {}; }, 'Disponibilités datées effacées');
  },
  legacy: async () => {
    const scope = _ag, old = _legacyQuests();
    if (!old.length || !await confirmModal('Supprimer les ' + old.length + ' anciennes quêtes autonomes ?', { title: 'Anciennes quêtes', confirmLabel: 'Supprimer', danger: true })) return;
    if (_ag !== scope || !STATE.isAdmin || scope.adventureId !== getCurrentAdventureId()) return;
    const result = await Promise.allSettled(old.map(q => deleteFromCol('quests', q.id)));
    toast(result.filter(r => r.status === 'fulfilled').length + ' ancienne(s) quête(s) supprimée(s)');
  },
  undo: () => { const fn = _ag.undo; if (fn) fn(); },
};
function setBrush(value) {
  if (!validState(value)) return;
  U.armed = !(U.armed && U.brush === value); U.brush = value; render();
}
function paintTarget(e) { return document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-paint]'); }
function applyPaint(t) {
  const paint = _ag.paint, { paint: type, day, iso, slot } = t.dataset, uid = V.me();
  if (!root().contains(t) || t.classList.contains(cls('is-locked')) || type !== paint.type) return;
  const key = (iso || day) + '|' + slot;
  if (paint.seen.has(key)) return;
  paint.seen.add(key);
  if (type === 'r') _setRecVal(day, slot, paint.value);
  else _setSlotVal(iso, slot, paint.value);
  const s = L.SLOT(slot);
  t.outerHTML = markup(type === 'r' ? V.recCell(uid, day, s) : t.classList.contains(cls('mr')) ? V.mRow(uid, iso, s, false) : V.pip(uid, iso, s, false));
}
function endPointer(e, cancelled = false) {
  if (!active()) return;
  const tap = _ag.tap;
  if (tap?.pointer === e.pointerId) {
    _ag.tap = null;
    if (!cancelled && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 8) {
      if (!U.armed) U.brush = tap.value;
      changeAvailability(() => (tap.type === 'r' ? _setRecVal : _setSlotVal)(tap.when, tap.slot, tap.value));
    }
  }
  if (_ag.paint?.pointer === e.pointerId) {
    const p = _ag.paint; _ag.paint = null;
    if (cancelled) _ag.myAvail = p.before;
    else if (!same(p.before, _ag.myAvail)) _scheduleSave();
    render();
  }
  if (_ag.drag?.pointer !== e.pointerId) return;
  const d = _ag.drag; _ag.drag = null;
  if (!d.on) return;
  _ag.suppressClick = true;
  setTimeout(() => { if (_ag) _ag.suppressClick = false; }, 0);
  root().classList.remove(cls('is-grabbing')); el('ghost').hidden = true;
  render();
  if (!cancelled && d.target) moveTo(d.key, d.target.dataset.iso, d.target.dataset.slot);
}

function installInput() {
  if (bound) return;
  bound = true;
  document.addEventListener('app:route-sub-changed', e => {
    if (!active() || e.detail?.page !== 'agenda') return;
    e.preventDefault();
    U.session = sessionSelection(e.detail.sub);
    selectMode(modeFor(e.detail.sub), true);
  });
  document.addEventListener('app:page-changed', e => {
    if (e.detail?.page !== 'agenda' && _ag?.savePending) { clearTimeout(_ag.saveTimer); void _saveAvail(); }
  });
  window.addEventListener('pagehide', () => { if (_ag?.savePending) { clearTimeout(_ag.saveTimer); void _saveAvail(); } });
  document.addEventListener('click', e => {
    if (!active()) return;
    const t = e.target.closest('[data-a]');
    if (e.defaultPrevented || (t?.hasAttribute('data-nav-sub') && (e.ctrlKey || e.metaKey))) return;
    if (_ag.suppressClick && t && root().contains(t)) { e.preventDefault(); e.stopPropagation(); return; }
    if (U.pop && !el('pop').contains(e.target) && t?.dataset.a !== 'slot') { U.pop = null; renderPop(); }
    for (const m of root().querySelectorAll('details[open]')) if (!m.contains(e.target) || t?.dataset.a === 'legacy' || t?.dataset.a === 'clear-exp') m.open = false;
    if (!t || !root().contains(t) || t.disabled || (mjAction.has(t.dataset.a) && !V.isMJ())) return;
    Promise.resolve().then(() => A[t.dataset.a]?.(t)).catch(err => { console.error('[agenda]', err); showNotif('Action impossible dans l’agenda.', 'error'); });
  });
  document.addEventListener('change', e => {
    if (active() && el('sessions').contains(e.target) && e.target.dataset.change === 'session') {
      selectSession(e.target.value);
    }
    if (active() && el('pop').contains(e.target) && e.target.dataset.change === 'repeat') U.popRepeat = +e.target.value;
  });
  document.addEventListener('keydown', e => {
    if (!active() || isTypingTarget(e.target) || document.querySelector('.modal-overlay.open, .modal-overlay.active')) return;
    if (e.key === 'Escape') {
      if (U.pop) U.pop = null; else if (U.move) U.move = null; else if (U.drawer) U.drawer = null; else if (U.armed) U.armed = false; else return;
      e.preventDefault(); render(); return;
    }
    if (U.mode === 'sessions' || e.altKey || e.ctrlKey || e.metaKey) return;
    if (/^[1-4]$/.test(e.key) && (V.calMode() === 'mi' || V.isMJ())) {
      e.preventDefault();
      if (!e.repeat) { U.brush = L.CYCLE[+e.key % 4]; U.armed = true; render(); }
      return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && root().contains(e.target) && e.target.matches('[data-a]:not(button)')) { e.preventDefault(); e.target.click(); }
    if ((e.key === 'Enter' || e.key === ' ') && root().contains(e.target) && e.target.matches('[data-paint]:not(.' + cls('is-locked') + ')')) {
      e.preventDefault();
      const t = e.target, { paint, day, iso, slot } = t.dataset, v = paint === 'r' ? L.recState(V.me(), day, slot) : L.slotState(V.me(), iso, slot);
      const value = U.armed ? (v === U.brush ? '' : U.brush) : L.nextState(v);
      if (!U.armed) U.brush = value;
      changeAvailability(() => (paint === 'r' ? _setRecVal : _setSlotVal)(day || iso, slot, value));
    }
  });
  document.addEventListener('pointerdown', e => {
    if (!active() || e.button !== 0 || _ag.drag || _ag.paint || _ag.tap || !_ag.myAvailLoaded || !root().contains(e.target)) return;
    const t = e.target.closest('[data-paint]');
    if (t && !t.classList.contains(cls('is-locked'))) {
      const { paint, day, iso, slot } = t.dataset;
      const v = paint === 'r' ? L.recState(V.me(), day, slot) : L.slotState(V.me(), iso, slot);
      const value = U.armed ? (v === U.brush ? '' : U.brush) : L.nextState(v);
      if (e.pointerType === 'touch' && !U.armed && U.weeks === 1) {
        _ag.tap = { pointer: e.pointerId, type: paint, when: day || iso, slot, value, x: e.clientX, y: e.clientY };
        return;
      }
      e.preventDefault(); hideTip();
      if (!U.armed) U.brush = value;
      _ag.paint = { pointer: e.pointerId, before: clone(_ag.myAvail), value, type: paint, seen: new Set() };
      applyPaint(t); return;
    }
    const s = V.isMJ() && !U.move && e.target.closest('.' + cls('is-sess') + '[data-key]');
    if (s && el('cal').contains(s)) _ag.drag = { pointer: e.pointerId, key: s.dataset.key, gid: s.dataset.g, x: e.clientX, y: e.clientY, source: s };
  });
  document.addEventListener('pointermove', e => {
    if (!active()) return;
    if (_ag.paint?.pointer === e.pointerId) { const t = paintTarget(e); if (t) applyPaint(t); return; }
    const d = _ag.drag;
    if (d?.pointer !== e.pointerId) return;
    if (!d.on) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
      const x = L.byKey(d.key), g = x && L.group(x.questId); if (!g) { _ag.drag = null; return; }
      d.on = true; hideTip(); U.pop = null; renderPop();
      html('ghost', '<i></i><b>' + _esc(g.short) + '</b>' + V.hFr(x.time));
      el('ghost').style.setProperty('--gc', g.c); el('ghost').hidden = false;
      root().classList.add(cls('is-grabbing')); d.source.classList.add(cls('is-src'));
    }
    el('ghost').style.left = e.clientX + 14 + 'px'; el('ghost').style.top = e.clientY + 12 + 'px';
    const t = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-a="slot"]');
    const target = t?.dataset.g === d.gid && el('cal').contains(t) && t !== d.source ? t : null;
    if (target === d.target) return;
    d.target?.classList.remove(cls('drop-ok'), cls('drop-bad'));
    d.target = target;
    if (target) {
      const { iso, slot } = target.dataset, x = L.byKey(d.key);
      const ok = L.dayDiff(iso) >= 0 && !L.slotSess(d.gid, iso, slot) && !L.mjBusy(iso, slot, d.gid, x?.validatedBy || STATE.user.uid);
      target.classList.add(cls(ok ? 'drop-ok' : 'drop-bad'));
    }
  });
  document.addEventListener('pointerup', e => endPointer(e));
  document.addEventListener('pointercancel', e => endPointer(e, true));
  document.addEventListener('pointerover', e => {
    if (!active() || _ag.paint || _ag.drag?.on || e.pointerType === 'touch') return;
    const t = e.target.closest('[data-tip]');
    if (!t || !root().contains(t)) return hideTip();
    if (_ag.tip === t) return;
    _ag.tip = t; html('tip', V.tipHtml(t));
    const tip = el('tip'), r = t.getBoundingClientRect();
    tip.classList.add(cls('on'));
    tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, r.left + (r.width - tip.offsetWidth) / 2)) + 'px';
    tip.style.top = (r.top - tip.offsetHeight - 10 < 8 ? r.bottom + 10 : r.top - tip.offsetHeight - 10) + 'px';
  });
  const reposition = () => {
    if (!active()) return;
    hideTip(); placePop();
    root().style.setProperty('--hdr-h', Math.max(0, el('hdr').getBoundingClientRect().bottom) + 'px');
  };
  document.addEventListener('scroll', reposition, { capture: true, passive: true });
  window.addEventListener('resize', () => {
    if (active() && U.weeks !== agendaWeeks()) render();
    reposition();
  });
}

export default function renderAgendaPage() {
  const content = document.getElementById('main-content');
  if (!content) return;
  if (_ag?.savePending) { clearTimeout(_ag.saveTimer); void _saveAvail(); }
  const scope = _ag = {
    adventureId: getCurrentAdventureId(), uid: STATE.user?.uid, myAvail: { slots: {}, recurring: {} },
    allAvails: [], quests: [], users: [], nextSession: null, saveRevision: 0,
  };
  scope.users = _membersFromAdventure();
  const mj = STATE.isAdmin;
  const mode = modeFor(getRouteSub('agenda'));
  U = { role: mj ? 'mj' : 'player', mode, session: sessionSelection(getRouteSub('agenda')), weeks: agendaWeeks(), answers: new Map(), brush: 'ok', armed: false };
  refreshView(); U.start = weekStart();
  const sub = U.session ? getRouteSub('agenda') : MODE_SUB[mode];
  if (getRouteSub('agenda') !== sub) setRouteSub('agenda', sub, { replace: true });
  content.innerHTML = markup('<div id="ag-v2-root" class="root"><header class="hdr" id="ag-v2-hdr"><div id="ag-v2-top" class="top"></div></header>'
    + '<div id="ag-v2-wrap" class="wrap"><section id="ag-v2-sessions" class="sec" hidden></section><section id="ag-v2-pl" class="sec" hidden></section><section id="ag-v2-groups" class="sec" hidden></section>'
    + '<section id="ag-v2-cal-sec" class="sec"><div id="ag-v2-cal-hd" class="sec-hd"></div><div id="ag-v2-cal-tools"></div><div id="ag-v2-rec"></div>'
    + '<div id="ag-v2-scroll" class="cal-scroll" data-view-scroll-key="agenda-calendar"><div id="ag-v2-cal" class="cal"></div></div><div id="ag-v2-leg" class="leg"></div></section></div>'
    + '<div id="ag-v2-pop" class="pop" role="dialog" aria-label="Créneau" hidden></div><aside id="ag-v2-drw" class="drw" aria-label="Détails du groupe" hidden></aside>'
    + '<div id="ag-v2-tip" class="tip" role="tooltip"></div><div id="ag-v2-toast" class="toast" role="status" aria-live="polite"></div><div id="ag-v2-ghost" class="dnd-ghost" hidden></div></div>');
  installInput(); renderSoon();
  // Quêtes et séances partagent les abonnements de l'aventure. Seules les
  // disponibilités sont chargées pour cette page ; aucun appel par créneau.
  watchPageCollection('agenda-avails', 'availabilities', 'agenda', data => {
    if (_ag !== scope) return;
    scope.allAvails = data;
    if (!scope.myAvailLoaded) {
      scope.myAvailLoaded = true;
      const mine = _availabilityForUid(scope.uid);
      if (mine) scope.myAvail = { slots: clone(mine.slots || {}), recurring: clone(mine.recurring || {}), updatedAt: mine.updatedAt || 0 };
    }
    renderSoon();
  });
  // Réutiliser le résumé compact déjà partagé avec l’accueil, jamais charger
  // toute la Trame pour les intitulés d’un agenda joueur.
  if (!mj && !getCachedCollection('story')) {
    watchPageDoc('agenda-summary', 'settings', 'dashboardSummary', 'agenda', data => {
      if (_ag !== scope) return;
      scope.summaryGroups = new Map((isUsableSummary(data) ? data.groups : []).map(g =>
        [g.missionId, { titre:g.missionTitle, acte:g.act, imageUrl:g.missionThumb }]));
      renderSoon();
    });
  }
  watchPageCollection('agenda-quests', 'quests', 'agenda', data => { if (_ag === scope) { scope.quests = data; renderSoon(); } });
  watchPageDoc('agenda-session', 'agenda_session', 'next', 'agenda', data => { if (_ag === scope) { scope.nextSession = data; renderSoon(); } });
}
PAGES.agenda = renderAgendaPage;
