// Agenda v2 — données temps réel, actions de page et sauvegarde.
import { STATE } from '../core/state.js';
import { deleteFromCol, getCachedCollection, getCurrentAdventureId, getDocDataSilent, mutateInCol, replaceDoc, saveDoc } from '../data/firestore.js';
import { navigate } from '../core/navigation.js';
import { agendaAccounts, agendaAvailabilityByAccount, planningRoute, planningSelection, preparationRoute, sessionRoute, sessionSelection, withPollReminder, withReminder } from '../shared/campaign-session.js';
import { dashboardAvailability } from '../shared/global-qol.js';
import { icon } from './agenda-ui.js';
import { planningGroups, planningRail, planningHtml, draftActions } from './agenda-planning-view.js';
import { sessionOverview, sessionsHtml, calendarEvents, monthHtml } from './agenda-sessions-view.js';
import { watchPageCollection, watchPageDoc } from '../shared/realtime.js';
import { isTypingTarget } from '../shared/typing-target.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { _esc, foldText } from '../shared/html.js';
import { localDayKey, pad2 } from '../shared/format.js';
import { timeAgo } from '../shared/relative-time.js';
import { confirmModal } from '../shared/modal.js';
import { characterPortraitSrc } from '../shared/portraits.js';
import { isFeatureEnabled } from '../shared/features.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';
import { agendaSessionsFromDoc, agendaSessionTime, validAgendaTime, isAgendaSessionUpcoming } from '../shared/agenda-sessions.js';
import { agendaMissionImage, agendaMissionSummary, mergeRecurringPreset } from './agenda-utils.js';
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
// Les identifiants sont indexés une fois, les réponses à chaque instantané.
const identity = uid => _ag.accounts.owner(uid);
const _availabilityForUid = uid => _ag.availability.get(identity(uid));
const _userForUid = uid => STATE.adventure?.memberProfiles?.[identity(uid)];
const json = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const same = (a, b) => json(a) === json(b);
const safeDay = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso || '');
const safeSlot = slot => AGENDA_SLOTS.some(s => s.id === slot);
const validState = v => ['', 'ok', 'maybe', 'no'].includes(v);
const ret = (done, message) => ({ done, message });

function _questParticipants(quest = {}) {
  const members = new Map();
  for (const raw of Array.isArray(quest.participants) ? quest.participants : []) {
    if (!raw?.uid) continue;
    const uid = identity(raw.uid);
    // Privilégier la fiche du compte courant à celle de son ancien alias.
    if (members.has(uid) && raw.uid !== uid) continue;
    const nom = raw.nom || _userForUid(uid)?.pseudo || _availabilityForUid(uid)?.pseudo || '?';
    members.set(uid, { ...raw, uid, nom });
  }
  return [...members.values()];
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
function groupModel(q, missions, chars) {
  const source = missions.get(q.missionId);
  const hidden = source?.visibleJoueurs === false && !STATE.isAdmin;
  const mission = hidden ? null : source;
  const titre = String(q.titre || q.nom || 'Groupe');
  const roster = (Array.isArray(q.participants) ? q.participants : []).filter(Boolean).map(p => {
    const charId = p.charId || p.characterId || '';
    return { ...p, charId, uid:p.uid || chars.get(charId)?.uid || '' };
  });
  const hash = String(q.id).split('').reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0, 0);
  return {
    id: q.id, titre, short: titre,
    mission: mission?.titre || mission?.nom || (!hidden && q.missionTitle) || '',
    missionId: !hidden && isFeatureEnabled('story') ? q.missionId : '',
    cover: mission?.imageUrl || '', coverId: mission?.thumb ? q.missionId : '', act: mission?.acte || '',
    lieu: q.lieu || mission?.lieu || '',
    c: GROUP_COLORS[hash % GROUP_COLORS.length],
    roster,
    members: _questParticipants({ participants:roster }).map(p => {
      const c = chars.get(p.charId || p.characterId) || {};
      return { uid: p.uid, aliases: _ag.accounts.aliases(p.uid), nom: String(c.nom || p.nom || '?'), cl: c.classe || p.classe || '', photo: characterPortraitSrc(c) || characterPortraitSrc(p), photoX: c.photoX ?? p.photoX, photoY: c.photoY ?? p.photoY };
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
  L = plan();
  V = createAgendaView(L, {
    slots: AGENDA_SLOTS, days: AGENDA_DAYS, mj: STATE.user?.uid || '', player: STATE.user?.uid || '',
    legacyCount: _legacyQuests().length, ago,
  }, U);
}
function html(id, value) {
  const target = el(id); if (!target) return;
  target.innerHTML = markup(value);
  if (id === 'top') target.querySelectorAll('[data-a="mode"]').forEach(btn => {
    btn.setAttribute('data-nav-sub', MODE_SUB[btn.dataset.m]);
  });
}
function removeCover(img) {
  img.closest('.' + cls('billboard'))?.classList.remove('theme-night');
  img.remove();
}
function loadVisibleCovers(scope) {
  scope.coverObserver?.disconnect();
  const images = root().querySelectorAll('img[data-cover]:not([src])');
  if (!images.length) return;
  const current = img => _ag === scope && active() && img.isConnected
    && scope.adventureId === getCurrentAdventureId() && scope.uid === STATE.user?.uid;
  const load = async img => {
    if (!current(img)) return;
    const id = img.dataset.cover;
    const art = await agendaMissionImage(scope.summaryGroups?.get(id), id, getDocDataSilent);
    if (!current(img)) return;
    if (art?.url && (!art.hidden || STATE.isAdmin)) img.src = art.url;
    else removeCover(img);
  };
  if (typeof IntersectionObserver === 'undefined') return images.forEach(load);
  scope.coverObserver ??= new IntersectionObserver((entries, observer) => {
    for (const { target, isIntersecting } of entries) if (isIntersecting) {
      observer.unobserve(target);
      void load(target);
    }
  });
  // Après un changement de groupe ou un vote, réutiliser l'image déjà
  // demandée avant la prochaine peinture, sans attendre l'observateur.
  for (const img of images) {
    if (scope.summaryGroups?.get(img.dataset.cover)?.illustration) void load(img);
    else scope.coverObserver.observe(img);
  }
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
    hideTip();
    p.style.setProperty('--gc', g.c);
    p.style.left = '8px'; p.style.top = '8px';
    placePop();
  }
}
// Ne déplacer que la liste horizontale, jamais la page ou les en-têtes fixes.
function showInStrip(strip, item, inset = 0) {
  if (!item || item.hidden || strip.scrollWidth <= strip.clientWidth) return;
  const { left, right } = item.getBoundingClientRect();
  const bounds = strip.getBoundingClientRect();
  if (left < bounds.left + inset) strip.scrollLeft += left - bounds.left - inset;
  else if (right > bounds.right) strip.scrollLeft += right - bounds.right;
}
function render({ force = false } = {}) {
  if (!active() || (!force && (_ag.paint || _ag.drag?.on))) return;
  const scroll = el('scroll').scrollLeft, drawerScroll = el('drw').scrollTop;
  const activeCell = root().contains(document.activeElement) && document.activeElement.matches('[data-paint]')
    ? document.activeElement.dataset : null;
  const oldRail = el('groups').querySelector('.' + cls('plan-index'));
  const listTop = oldRail?.scrollTop || 0, listLeft = oldRail?.scrollLeft || 0;
  const oldGroup = oldRail?.querySelector('[aria-pressed="true"]')?.dataset.g;
  const oldTable = el('groups').querySelector('.' + cls('date-scroll'));
  const compareLeft = oldTable?.scrollLeft || 0;
  const oldKey = oldTable?.querySelector('[data-picked="true"]')?.dataset.key;
  const field = document.activeElement;
  const editing = el('groups').contains(field) && (field.matches('[data-search-groups]') ? '[data-search-groups]'
    : field.dataset.draft && `[data-draft="${CSS.escape(field.dataset.draft)}"]`);
  const caret = editing && field.selectionStart, end = editing && field.selectionEnd;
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
  const mj = V.isMJ(), ready = _ag.myAvailLoaded;
  const overview = U.mode === 'sessions', calendar = U.mode === 'month';
  const planning = mj && U.mode === 'plan' && !U.slots;
  const groups = mj && (planning || overview) ? planningGroups(L) : [];
  if (planning && U.requestedGroup && _ag.groupsLoaded) {
    U.focus = groups.find(o => o.g.id === U.requestedGroup)?.g.id || null;
    U.requestedGroup = '';
    U.option = U.draft = null;
    if (!U.focus) {
      setRouteSub('agenda', MODE_SUB.plan, {replace:true});
      showNotif('Ce groupe n’est plus actif. Choisis un groupe à planifier.', 'info');
    }
  }
  if (planning && !groups.some(o => o.g.id === U.focus)) {
    U.focus = groups[0]?.g.id || null;
    U.option = U.draft = null;
  }
  if (overview && U.filter && !L.ST.sessions.some(x => x.questId === U.filter
    && (mj || L.visibleTo(x, V.me())) && isAgendaSessionUpcoming(x, L.toIso(L.TODAY)))) U.filter = '';
  const mode = V.calMode();
  html('top', V.topHtml());
  root().style.setProperty('--hdr-h', Math.max(0, el('hdr').getBoundingClientRect().bottom) + 'px');
  el('sessions').hidden = !overview && !calendar;
  if (calendar) {
    const grid = calendarEvents(L, V, U.month || L.TODAY);
    U.monthKey = grid.chosen ? L.keyOf(grid.chosen) : '';
    html('sessions', monthHtml(grid, meeting(), L, V, ready));
  } else {
    const side = overview && (mj ? planningRail(groups, V, ready) : V.playerHtml());
    html('sessions', overview ? sessionsHtml(meeting(), L, V, ready, side) : '');
  }
  el('groups').hidden = !planning;
  html('groups', planning ? planningHtml(groups, L, V, ready) : '');
  loadVisibleCovers(_ag);
  if (planning) {
    filterGroups();
    const rail = root().querySelector('.' + cls('plan-index'));
    const table = root().querySelector('.' + cls('date-scroll'));
    if (rail) {
      rail.scrollTop = listTop;
      rail.scrollLeft = listLeft;
      if (oldGroup !== U.focus) showInStrip(rail, rail.querySelector('[aria-pressed="true"]'));
    }
    if (table) {
      const selected = table.querySelector('[data-picked="true"]');
      if (oldGroup === U.focus) table.scrollLeft = compareLeft;
      if (oldKey !== selected?.dataset.key) showInStrip(table, selected, table.querySelector('th').offsetWidth + 2);
    }
    const field = editing && root().querySelector(editing);
    if (field) {
      field.focus({ preventScroll:true });
      if (caret != null) field.setSelectionRange(caret, end);
    }
  }
  el('cal-sec').hidden = overview || calendar || planning;
  if (el('cal-sec').hidden && el('cal').hasChildNodes()) {
    // Ne pas garder en mémoire une grille de cinq semaines devenue invisible.
    el('cal').replaceChildren(); el('rec').replaceChildren();
  }
  for (const section of el('wrap').children) section.classList.remove(cls('is-first'));
  [...el('wrap').children].find(section => !section.hidden)?.classList.add(cls('is-first'));
  if (!el('cal-sec').hidden) {
    const back = U.slots ? '<button type="button" class="cal-link" data-a="mode" data-m="plan">' + icon('chevron-left') + 'Retour aux groupes</button>' : '';
    html('cal-hd', back + V.calHdHtml() + V.weekNavHtml());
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
  if (!_ag.myAvailLoaded) return toast('Chargement des disponibilités en cours…');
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
    if (outcome.close) { U.pop = U.move = U.draft = null; }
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
const MODE_SUB = { sessions: 'seances', mine: 'mes-dispos', plan: 'planning', month: 'calendrier' };
const modeFor = sub => sub === 'planning' || planningSelection(sub) ? (STATE.isAdmin ? 'plan' : 'mine') : sub === 'mes-dispos' ? 'mine' : sub === 'calendrier' ? 'month' : 'sessions';
function meeting() {
  return sessionOverview(L, _ag, { uid: _ag.uid, isAdmin: V.isMJ(), selected: U.mode === 'month' ? U.monthKey : U.session,
    filter: U.filter, calendar: U.mode === 'month' });
}
function filterGroups() {
  const box = el('groups');
  const term = foldText(U.query || '').trim();
  let total = 0;
  box.querySelectorAll('.' + cls('plan-index') + ' section').forEach(section => {
    let count = 0;
    for (const row of section.querySelectorAll('[data-match]')) {
      row.hidden = !row.dataset.match.includes(term);
      if (!row.hidden) count++;
    }
    section.hidden = !count;
    total += count;
  });
  const empty = box.querySelector('[data-empty-search]');
  if (empty) empty.hidden = total > 0;
}
function focusSection(selector) {
  const target = root().querySelector(selector);
  if (!target) return;
  target.focus({ preventScroll:true });
  const { top, bottom } = target.getBoundingClientRect();
  if (top < el('hdr').getBoundingClientRect().bottom || bottom > innerHeight) target.scrollIntoView({ block: 'start' });
}
function selectSession(key) {
  const x = L.byKey(key);
  if (!x || !L.isConf(x) || (!V.isMJ() && !L.visibleTo(x, V.me()))) return;
  U.session = key;
  setRouteSub('agenda', sessionRoute(x));
  render();
  focusSection('[data-event="' + CSS.escape(key) + '"]');
}

function selectGroup(id, key = null) {
  if (!L.groups().some(g => g.id === id)) return;
  U.focus = id;
  U.option = key;
  U.draft = U.drawer = null;
  if (U.mode !== 'plan' || U.slots) selectMode('plan');
  else render();
  setRouteSub('agenda', planningRoute(id), {replace:true});
  focusSection('.' + cls('plan-main'));
}
function openDraft(propose, { iso, slot } = {}) {
  const groups = planningGroups(L);
  const gid = propose || (U.mode === 'plan' && !U.slots && U.focus) ? U.focus : (groups.find(o => o.rank === 1) || groups[0])?.g.id;
  if (!gid) return;
  const s = L.SLOT(slot);
  const date = iso || L.toIso(L.TODAY);
  Object.assign(U, { draft: { propose, date, slot:s.id, time:s.def, repeat:0 }, focus:gid,
    mode:'plan', slots:false, drawer:null, move:null, pop:null, armed:false, query:'' });
  setRouteSub('agenda', planningRoute(gid));
  render();
  focusSection('[data-draft="' + (propose ? 'date' : 'group') + '"]');
}
function draftChange(field) {
  const draft = U.draft;
  if (!draft || !V.isMJ()) return;
  const prop = field.dataset.draft, value = field.value;
  if (prop === 'group') {
    if (!L.groups().some(g => g.id === value)) return;
    U.focus = value; U.option = null; setRouteSub('agenda', planningRoute(value), {replace:true}); render(); return;
  }
  if (prop === 'slot' && safeSlot(value)) {
    draft.slot = value;
    draft.time = L.SLOT(value).def;
    el('groups').querySelector('[data-draft="time"]').value = draft.time;
  } else if (prop === 'repeat') draft.repeat = [7,14].includes(+value) ? +value : 0;
  else if (prop === 'date') draft.date = safeDay(value) ? value : '';
  else if (prop === 'time') draft.time = validAgendaTime(value) ? value : '';
  el('groups').querySelector('[data-draft-actions]').innerHTML = markup(draftActions(L, V, L.group(U.focus), _ag.myAvailLoaded));
}
function saveDraft(poll) {
  if (!U.draft || !_ag.myAvailLoaded) return;
  const { date, slot, time, repeat } = U.draft;
  if (!safeSlot(slot) || !safeDay(date) || !validAgendaTime(time)) return;
  return poll ? propose(U.focus, date, slot, time) : schedule(U.focus, date, slot, time, repeat);
}
function openSlots(gid) {
  Object.assign(U, { mode:'plan', slots:true, focus:gid || null, drawer:null, draft:null, pop:null, move:null });
  setRouteSub('agenda', MODE_SUB.plan);
  render(); scrollToCal();
}

function selectMode(mode, fromHistory = false) {
  if (!Object.hasOwn(MODE_SUB, mode) || (mode === 'plan' && !STATE.isAdmin)) return;
  if (!fromHistory && mode === 'month' && U.mode === 'sessions' && U.session) {
    const selected = meeting().session;
    if (selected) { U.month = L.fromIso(selected.date); U.monthKey = L.keyOf(selected); }
  }
  U.mode = mode; U.slots = false;
  U.pop = U.move = U.drawer = U.draft = null;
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
  U.focus = x.questId; U.mode = 'plan'; U.slots = true; U.draft = U.drawer = null;
  setRouteSub('agenda', MODE_SUB.plan);
  U.move = move ? L.keyOf(x) : null;
  U.pop = move ? null : { gid: x.questId, iso: x.date, slot: x.slot };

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
async function remind(key, gid) {
  const scope = _ag;
  if (scope.reminding || !scope.myAvailLoaded || !STATE.isAdmin) return;
  const recipient = m => scope.accounts.owner(m.uid);
  const pending = p => p.poll(p.group(gid)).pending.filter(m => !p.sameUid(m.uid, scope.uid)).map(recipient);
  const target = key ? meeting() : null;
  if (key ? !target?.session || L.keyOf(target.session) !== key : !gid || U.focus !== gid) return;
  const ids = new Set(key ? target.pending.map(recipient) : pending(L));
  if (!ids.size) return;
  scope.reminding = true;
  try {
    const sent = await mutateInCol('agenda_session', 'next', doc => {
      if (!active() || _ag !== scope || !STATE.isAdmin || scope.adventureId !== getCurrentAdventureId()) return null;
      const p = plan(doc);
      if (!key) {
        if (U.mode !== 'plan' || U.focus !== gid || !p.group(gid)) return null;
        return withPollReminder(doc, gid, pending(p).filter(uid => ids.has(uid)), localDayKey(), Date.now());
      }
      const latest = sessionOverview(p, scope, { uid:scope.uid, isAdmin:true, selected:key });
      if (!latest.session || p.keyOf(latest.session) !== key) return null;
      const recipients = latest.pending.map(recipient).filter(uid => ids.has(uid));
      return withReminder(doc, latest.session, recipients, localDayKey(), Date.now(), scope.accounts.owner);
    });
    if (active() && _ag === scope) showNotif(sent ? 'Rappel envoyé aux personnes sans réponse.' : 'Planning modifié ou rappel déjà envoyé.', sent ? 'success' : 'info');
  } finally { scope.reminding = false; }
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

const mjAction = new Set(['focus','drawer','drawer-close','slot','pop-close','time','program','propose','propose-q','poll-top','poll-close','confirm','unpropose','quick','cancel-sess','done','undone','move-start','move-cancel','jump','copy','cadence','legacy','reminder','poll-reminder','new','group','pick-date','slots','draft','draft-close','draft-fix','draft-poll','draft-review']);
const A = {
  nav: t => { const d = +t.dataset.d; U.start = d ? L.addDays(U.start, d * 7) : weekStart(); U.pop = null; render(); },
  mode: t => selectMode(t.dataset.m),
  'session-pick': t => selectSession(t.dataset.key),
  'month-nav': t => {
    const d = +t.dataset.d, date = U.month || L.TODAY;
    U.month = d ? new Date(date.getFullYear(), date.getMonth() + d, 1) : L.TODAY;
    U.monthKey = ''; render();
    root().querySelector('[data-a="month-nav"][data-d="' + d + '"]')?.focus({ preventScroll:true });
  },
  'month-event': t => {
    U.monthKey = t.dataset.key; render();
    const detail = root().querySelector('.' + cls('month-detail'));
    if (detail && detail.getBoundingClientRect().top > innerHeight * 0.6) focusSection('.' + cls('month-detail'));
    else root().querySelector('[data-a="month-event"][aria-pressed="true"]')?.focus({ preventScroll:true });
  },
  'poll-open': t => {
    const g = t.dataset.g;
    const key = t.dataset.key;
    if (V.isMJ()) {
      if (key && !L.groups().some(o => o.id === g)) return jumpTo(L.byKey(key));
      U.query = '';
      selectGroup(g, key);
    } else {
      selectMode('sessions');
      const survey = '[data-survey="' + CSS.escape(g) + '"]';
      focusSection(key ? survey + ' [data-a="ask"][data-key="' + CSS.escape(key) + '"]' : survey);
    }
  },
  group: t => selectGroup(t.dataset.g),
  'pick-date': t => {
    const x = L.byKey(t.dataset.key);
    if (!x || x.questId !== U.focus || L.isConf(x)) return;
    U.option = t.dataset.key;
    render();
    root().querySelector('[data-picked="true"] button')?.focus({ preventScroll:true });
  },
  slots: t => openSlots(t.dataset.g),
  new: () => openDraft(false),
  draft: t => openDraft(true, t.dataset),
  'draft-close': () => { U.draft = null; render(); },
  'draft-fix': () => saveDraft(false),
  'draft-poll': () => saveDraft(true),
  'draft-review': () => {
    if (!U.draft) return;
    const { date, slot, time, repeat } = U.draft;
    Object.assign(U, { popTime:time, popRepeat:repeat });
    jumpTo({ questId:U.focus, date, slot });
  },
  mission: t => {
    const { session, group } = t.dataset.g && V.isMJ() ? { group:L.group(t.dataset.g) } : meeting();
    if (group?.missionId && (session ? t.dataset.key === L.keyOf(session) : group.id === U.focus)) return navigate('story', { sub:'apercu/' + group.missionId });
  },
  attendance: t => {
    const { session, mine } = meeting(), value = t.dataset.v;
    if (!session || !mine || !_ag.myAvailLoaded || V.isMJ() || t.dataset.key !== L.keyOf(session) || !value || !validState(value)) return;
    changeAvailability(() => _setSlotVal(session.date, session.slot, value), 'Présence mise à jour');
  },
  prepare: t => {
    const { session } = meeting();
    if (V.isMJ() && session && t.dataset.key === L.keyOf(session) && isAgendaSessionUpcoming(session, localDayKey())) {
      return navigate('dashboard', { sub:preparationRoute(session) });
    }
  },
  brief: t => {
    const { session, shared } = meeting();
    if (shared && session?.questId && t.dataset.key === L.keyOf(session)) return navigate('dashboard', { sub: 'reprise/' + session.questId });
  },
  reminder: t => remind(t.dataset.key),
  'poll-reminder': t => remind('', t.dataset.g),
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
  ask: t => {
    const x = L.byKey(t.dataset.key);
    if (!x || L.isConf(x) || isPast(x) || !L.visibleTo(x, V.me()) || !validState(t.dataset.v) || !t.dataset.v) return;
    U.answers.set(t.dataset.key, t.dataset.v);
    render();
    root().querySelector('[data-a="ask"][data-key="' + CSS.escape(t.dataset.key) + '"][aria-pressed=true]')?.focus({ preventScroll:true });
  },
  'ask-ok': t => {
    const g = L.group(t.dataset.g); if (!g || !_ag.myAvailLoaded) return;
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

function receiveAvailability(scope, data) {
  if (_ag !== scope) return;
  scope.availability = agendaAvailabilityByAccount(data, scope.accounts);
  if (!scope.savePending && !scope.paint && !scope.tap) {
    const mine = _availabilityForUid(scope.uid);
    scope.myAvailLoaded = true;
    const stamp = Number(mine?.updatedAt?.toMillis?.() ?? mine?.updatedAt) || 0;
    if (mine && (!scope.myAvail.updatedAt || stamp > scope.myAvail.updatedAt)) {
      scope.myAvail = { slots:clone(mine.slots || {}), recurring:clone(mine.recurring || {}), updatedAt:stamp };
      scope.saveRevision++;
    }
  }
  renderSoon();
}
function installInput() {
  if (bound) return;
  bound = true;
  document.addEventListener('app:availability-changed', () => {
    if (!active() || !_ag.sharedAvailability) return;
    const docs = dashboardAvailability();
    if (docs) receiveAvailability(_ag, docs);
  });
  document.addEventListener('app:route-sub-changed', e => {
    if (!active() || e.detail?.page !== 'agenda') return;
    e.preventDefault();
    U.session = sessionSelection(e.detail.sub);
    U.requestedGroup = STATE.isAdmin && planningSelection(e.detail.sub);
    if (U.requestedGroup) U.query = '';
    U.filter = '';
    selectMode(modeFor(e.detail.sub), true);
  });
  document.addEventListener('app:page-changed', e => {
    if (e.detail?.page !== 'agenda') _ag?.coverObserver?.disconnect();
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
  document.addEventListener('input', e => {
    if (!active() || !el('groups').contains(e.target)) return;
    if (e.target.matches('[data-search-groups]')) { U.query = e.target.value; filterGroups(); }
    else if (e.target.matches('input[data-draft]')) draftChange(e.target);
  });
  document.addEventListener('change', e => {
    if (!active() || !root().contains(e.target)) return;
    if (e.target.hasAttribute('data-filter-group')) {
      U.filter = e.target.value; U.session = '';
      setRouteSub('agenda', 'seances', { replace:true }); render();
      el('sessions').querySelector('[data-filter-group]')?.focus({ preventScroll:true });
    }
    if (e.target.matches('select[data-draft]')) draftChange(e.target);
    if (active() && el('pop').contains(e.target) && e.target.dataset.change === 'repeat') U.popRepeat = +e.target.value;
  });
  document.addEventListener('keydown', e => {
    if (!active() || isTypingTarget(e.target) || document.querySelector('.modal-overlay.open, .modal-overlay.active')) return;
    if (e.key === 'Escape') {
      if (U.pop) U.pop = null; else if (U.move) U.move = null; else if (U.drawer) U.drawer = null; else if (U.draft) U.draft = null; else if (U.armed) U.armed = false; else return;
      e.preventDefault(); render(); return;
    }
    if (el('cal-sec').hidden || e.altKey || e.ctrlKey || e.metaKey) return;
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
    if (!active() || U.pop || U.drawer || _ag.paint || _ag.drag?.on || e.pointerType === 'touch') return;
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
  _ag?.coverObserver?.disconnect();
  if (_ag?.savePending) { clearTimeout(_ag.saveTimer); void _saveAvail(); }
  const scope = _ag = {
    adventureId: getCurrentAdventureId(), uid: STATE.user?.uid, myAvail: { slots: {}, recurring: {} },
    accounts: agendaAccounts(STATE.adventure || {}, STATE.user?.uid, STATE.profile),
    availability: new Map(), quests: [], nextSession: null, saveRevision: 0,
  };
  const mj = STATE.isAdmin;
  const mode = modeFor(getRouteSub('agenda'));
  U = { role: mj ? 'mj' : 'player', mode, session: sessionSelection(getRouteSub('agenda')), weeks: agendaWeeks(), answers: new Map(), brush: 'ok', armed: false };
  U.requestedGroup = mj && planningSelection(getRouteSub('agenda'));
  refreshView(); U.start = weekStart();
  const sub = U.session || U.requestedGroup ? getRouteSub('agenda') : MODE_SUB[mode];
  if (getRouteSub('agenda') !== sub) setRouteSub('agenda', sub, { replace: true });
  content.innerHTML = markup('<div id="ag-v2-root" class="root"><header class="hdr" id="ag-v2-hdr"><div id="ag-v2-top" class="top"></div></header>'
    + '<div id="ag-v2-wrap" class="wrap"><section id="ag-v2-sessions" class="sec" hidden></section><section id="ag-v2-groups" class="sec" hidden></section>'
    + '<section id="ag-v2-cal-sec" class="sec"><div id="ag-v2-cal-hd" class="sec-hd"></div><div id="ag-v2-cal-tools"></div><div id="ag-v2-rec"></div>'
    + '<div id="ag-v2-scroll" class="cal-scroll" data-view-scroll-key="agenda-calendar"><div id="ag-v2-cal" class="cal"></div></div><div id="ag-v2-leg" class="leg"></div></section></div>'
    + '<div id="ag-v2-pop" class="pop" role="dialog" aria-label="Créneau" hidden></div><aside id="ag-v2-drw" class="drw" aria-label="Détails du groupe" hidden></aside>'
    + '<div id="ag-v2-tip" class="tip" role="tooltip"></div><div id="ag-v2-toast" class="toast" role="status" aria-live="polite"></div><div id="ag-v2-ghost" class="dnd-ghost" hidden></div></div>');
  root().addEventListener('error', e => {
    if (e.target.matches?.('img[data-cover]')) removeCover(e.target);
  }, true);
  installInput(); renderSoon();
  // Réutiliser le flux déjà ouvert pour les notifications MJ. En accès
  // direct avant son premier instantané, garder le suivi limité à la page.
  const snapshot = mj && dashboardAvailability();
  scope.sharedAvailability = Boolean(snapshot);
  if (snapshot) receiveAvailability(scope, snapshot);
  else watchPageCollection('agenda-avails', 'availabilities', 'agenda', data => receiveAvailability(scope, data));
  // Réutiliser le résumé compact déjà partagé avec l’accueil, jamais charger
  // toute la Trame pour les intitulés d’un agenda joueur.
  if (!getCachedCollection('story')?.length) {
    watchPageDoc('agenda-summary', 'settings', 'dashboardSummary', 'agenda', data => {
      if (_ag !== scope) return;
      scope.summaryGroups = agendaMissionSummary(isUsableSummary(data) ? data.groups : [], scope.summaryGroups);
      renderSoon();
    });
  }
  watchPageCollection('agenda-quests', 'quests', 'agenda', data => { if (_ag === scope) { scope.quests = data; scope.groupsLoaded = true; renderSoon(); } });
  watchPageDoc('agenda-session', 'agenda_session', 'next', 'agenda', data => { if (_ag === scope) { scope.nextSession = data; renderSoon(); } });
}
PAGES.agenda = renderAgendaPage;
