import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENDA_DAYS, AGENDA_SLOTS, createAgendaPlan } from '../assets/js/features/agenda-plan.js';
import { agendaMarkup, createAgendaView } from '../assets/js/features/agenda-view.js';
import { agendaSessionTime, confirmedAgendaSessions, isAgendaSessionUpcoming } from '../assets/js/shared/agenda-sessions.js';
import { compactDashboardSessions } from '../assets/js/shared/dashboard-summary.js';

const today = new Date(2026, 10, 30, 12);
const date = '2026-12-01';
const a = { id: 'a', titre: 'Approche', short: 'Approche', c: 'var(--blue)', members: [{ uid: 'ancien', nom: 'Lune' }] };
const b = { id: 'b', titre: 'Bastion', short: 'Bastion', c: 'var(--arcane)', members: [{ uid: 'live', nom: 'Aurore' }, { uid: 'two', nom: 'Léo' }] };
const s = (questId, d, patch = {}) => ({ questId, date: d, slot: 's', ...patch });
const rec = state => ({ recurring: { tue: { s: state } }, slots: {} });
function plan({ avails = {}, sessions = [], cadence = {} } = {}) {
  const alias = uid => uid === 'ancien' ? 'live' : uid;
  return createAgendaPlan({ today, activeGroups: [a, b], sessions, cadence, gmUid: 'gm', identityKey: alias, resolveAvailability: uid => avails[alias(uid)] });
}

test('agenda : un non explicite remplace la semaine type et exclut la date des suggestions', () => {
  const L = plan({ avails: { live: { ...rec('ok'), slots: { [date]: { s: 'no' } } } } });
  assert.equal(L.slotSource('ancien', date, 's'), 'exp');
  assert.equal(L.conv(a, date, 's').lvl, 'x');
  assert.equal(L.suggest(a, { days: 3 }).length, 0);
});

test('agenda : indisponibilité du MJ et séance existante sont distinguées, même avec plusieurs MJ', () => {
  const avails = { gm: rec('no'), live: rec('ok') };
  assert.equal(plan({ avails }).conv(a, date, 's').lvl, 'off');
  assert.equal(plan({ avails }).suggest(a, { days: 3 }).length, 0);
  const own = s('b', date, { validatedBy: 'gm', participantUids: ['two'] });
  const other = { ...own, validatedBy: 'co-mj' };
  assert.equal(plan({ sessions: [own] }).conv(a, date, 's').lvl, 'busy');
  assert.equal(plan({ sessions: [other] }).mjBusy(date, 's', a.id), null);
});

test('agenda : deux personnages du même joueur provoquent un conflit entre groupes, même avec un ancien UID', () => {
  const booked = s('b', date, { participantUids: ['live'], validatedBy: 'co-mj' });
  const L = plan({ sessions: [booked], avails: { live: rec('ok') } });
  assert.equal(L.playerConflict('ancien', date, 's', a.id).ch.nom, 'Aurore');
  assert.equal(L.conv(a, date, 's').lvl, 'x');
  assert.equal(L.suggest(a, { days: 3 }).length, 0);
});

test('agenda : un sondage n’est répondu qu’après la saisie de toutes les dates et ne bloque pas un autre groupe', () => {
  const proposals = [s('a', date, { status: 'proposed', participantUids: ['ancien'] }), s('a', '2026-12-08', { status: 'proposed' })];
  const avail = { ...rec('maybe'), slots: { [date]: { s: 'ok' } } };
  const L = plan({ sessions: proposals, avails: { live: avail } });
  assert.equal(L.poll(a).answered.length, 0);
  assert.equal(L.mjBusy(date, 's', b.id), null);
  assert.equal(L.playerConflict('live', date, 's', b.id), null);
  assert.equal(L.visibleTo(proposals[0], 'live'), true);
  assert.equal(L.visibleTo(proposals[0], 'two'), false);
  avail.slots['2026-12-08'] = { s: 'maybe' };
  assert.equal(L.poll(a).answered.length, 1);
  assert.equal(L.confirmProp(L.keyOf(proposals[0])), 1);
  assert.equal(L.ST.sessions[0].status, 'confirmed');
  assert.equal(proposals[0].status, 'proposed');
});

test('agenda : le rythme signale un retard et n’utilise jamais les propositions comme référence', () => {
  const L = plan({ sessions: [s('a', '2026-11-16', { done: true }), s('a', date, { status: 'proposed' })], cadence: { a: 7 } });
  assert.equal(L.status(a).late, 7);
  assert.equal(L.status(a).kind, 'poll');
  L.setCadence(a.id, 0);
  assert.equal(L.status(a).late, 0);
});

test('agenda : la répétition ignore les conflits et un déplacement respecte les séances existantes', () => {
  const L = plan({ sessions: [s('b', '2026-12-08', { validatedBy: 'gm' })], avails: { live: { slots: { '2026-12-15': { s: 'no' } } } } });
  const result = L.program(a.id, date, 's', '21:00', 7);
  assert.deepEqual(result.skipped.map(x => x.iso), ['2026-12-08', '2026-12-15']);
  assert.equal(result.made.length, 2);
  const key = L.keyOf(result.made[0]);
  assert.equal(L.moveSess(key, '2026-11-29', 'm').ok, false);
  assert.equal(L.moveSess(key, '2026-12-08', 's').ok, false);
  assert.equal(L.moveSess(key, '2026-12-22', 's').ok, false);
  assert.equal(L.moveSess(key, '2026-12-03', 'a').x.time, '14:30');
});

test('agenda : les lecteurs en dehors de l’agenda excluent les propositions et gardent l’heure confirmée', () => {
  const proposed = s('a', date, { status: 'proposed' }), legacy = s('b', date), fixed = s('a', '2026-12-08', { status: 'confirmed', time: '20:00' });
  const doc = { sessions: [proposed, legacy, fixed] };
  assert.deepEqual(confirmedAgendaSessions(doc), [legacy, fixed]);
  assert.equal(isAgendaSessionUpcoming(proposed, '2026-11-30'), false);
  assert.equal(isAgendaSessionUpcoming(legacy, '2026-11-30'), true);
  assert.equal(agendaSessionTime(legacy), '20:30');
  assert.equal(compactDashboardSessions(doc)[1].time, '20:00');
});

test('agenda : les gabarits MJ couvrent les trois modes, et la vue joueur affiche uniquement ses propositions', () => {
  const L = plan({ sessions: [s('a', date, { status: 'proposed', participantUids: ['ancien'] }), s('b', '2026-12-08', { status: 'proposed', participantUids: ['two'] })] });
  const U = { role: 'mj', mode: 'plan', start: L.mondayOf(today), weeks: 5, answers: new Map() };
  const V = createAgendaView(L, { mj: 'gm', player: 'live', slots: AGENDA_SLOTS, days: AGENDA_DAYS, ago: () => 'hier' }, U);
  assert.match(agendaMarkup(V.calHtml()), /ag-v2-m-ov|ag-v2-gut-ln/);
  U.focus = 'a'; U.drawer = 'a'; U.pop = { gid: 'a', iso: date, slot: 's' };
  assert.match(V.calHtml(), /frw/);
  assert.match(V.drawerHtml(), /Meilleurs créneaux/);
  assert.match(V.popHtml(), /Confirmer cette date/);
  U.weeks = 1;
  assert.match(V.calHtml(), /class="mob-day/);
  assert.doesNotMatch(V.calHtml(), /class="cal-row/);
  U.focus = null;
  assert.match(V.calHtml(), /data-a="slot"/);
  U.weeks = 5;
  U.role = 'player';
  assert.doesNotMatch(V.calHtml(), /cal-mobile/);
  U.weeks = 1;
  assert.match(V.calHtml(), /cal-mobile/);
  assert.equal((V.calHtml().match(/data-paint="d"/g) || []).length, 21);
  assert.match(V.playerHtml(), /Le MJ attend ta réponse/);
  assert.doesNotMatch(V.playerHtml(), /b\|2026-12-08/);
});
