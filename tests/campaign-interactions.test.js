import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignCalendar, campaignChoices, sessionKey, sessionRoute, sessionSelection } from '../assets/js/shared/campaign-session.js';
import { isAgendaSessionConfirmed as isConf } from '../assets/js/shared/agenda-sessions.js';
import { sessionOverview, sessionsHtml } from '../assets/js/features/agenda-sessions-view.js';
import { sheetRoll } from '../assets/js/shared/sheet-roll.js';
import { vttCameraAxis } from '../assets/js/features/vtt/vtt-fog-performance.js';

const first = { questId:'g1', date:'2099-01-03', slot:'s', participantUids:['p1', 'p2'] };
const second = { ...first, questId:'g2', date:'2099-01-04', participantUids:['p1', 'p2', 'p1'] };
const plan = {
  ST: { sessions:[second, { ...first, date:'2020-06-01' }, { ...first, status:'poll' }, first] },
  keyOf:sessionKey, isConf, byDate:(a,b) => a.date.localeCompare(b.date),
  visibleTo:(x, uid) => uid === 'p1' && x.questId === 'g2',
  group:id => ({ titre:'Veilleurs <' + id + '>' }),
  members:() => [{ uid:'p1', nom:'Elfe' }, { uid:'p2', nom:'Mage' }, { uid:'p3', nom:'Non invité' }],
  sameUid:(a,b) => a === b, pseudo:id => id === 'p1' ? 'P<1>' : 'B',
  slotSource:id => id === 'p1' ? 'exp' : 'rec', slotState:() => 'ok',
};
const state = { nextSession:{ briefRefs:{ g2:{ at:100, readers:['p1'] } } } };
const view = { isMJ:() => false, names:list => list.join(', '), cap:x => x, fI:x => x };

test('accueil : calendrier local du lundi au dimanche, deux créneaux, jour bissextile et changement d’année', () => {
  const morning = { ...first, date:'2024-02-29', slot:'m' };
  const evening = { ...second, date:morning.date };
  const feb = campaignCalendar([morning, evening, second], new Date(2024, 0, 31), 1);
  assert.equal(feb.skip, 3);
  assert.equal(feb.days.length, 29);
  assert.deepEqual(feb.days.at(-1), { day:29, key:'2024-02-29', sessions:[morning, evening] });
  assert.equal(feb.days[0].sessions.length, 0);
  assert.equal(campaignCalendar([], new Date(2026, 11, 31), 1).days[0].key, '2027-01-01');
  assert.equal(campaignCalendar([], new Date(2027, 0, 1), -1).days.at(-1).key, '2026-12-31');
});

test('accueil : chaque séance reste sélectionnable et un groupe sans date n’apparaît qu’une fois', () => {
  const groups = [{ id:'g1' }, { id:'g3' }];
  const otherSlot = { ...first, slot:'m' };
  const choices = campaignChoices(groups, [otherSlot, first, second]);
  assert.deepEqual(choices.map(c => c.value), [sessionKey(otherSlot), sessionKey(first), sessionKey(second), 'g:g3']);
  assert.equal(choices[0].group, groups[0]);
  assert.equal(choices[2].group, undefined);
  assert.equal(choices[3].group, groups[1]);
  assert.deepEqual(campaignChoices([], []), []);
});

test('agenda : la sélection depuis l’accueil distingue le groupe, la date et le créneau', () => {
  assert.equal(sessionSelection(sessionRoute(second)), sessionKey(second));
  assert.equal(sessionSelection(sessionRoute(null)), '');
  assert.equal(sessionSelection('seances/g2/2099-01-04'), '');
  assert.equal(sessionSelection('planning/g2/2099-01-04/s'), '');
  const model = sessionOverview(plan, state, { uid:'mj', isAdmin:true, selected:sessionKey(second) });
  assert.equal(model.session, second);
  assert.deepEqual(model.sessions, [first, second]);
  assert.equal(model.polls, 1);
});

test('agenda : un lien non autorisé ne révèle ni le groupe, ni le sondage, ni le résumé', () => {
  const model = sessionOverview(plan, state, { uid:'p1', selected:sessionKey(first) });
  assert.equal(model.session, second);
  assert.equal(model.polls, 0);
  assert.deepEqual(model.sessions, [second]);
  const hidden = sessionOverview(plan, state, { uid:'p3', selected:sessionKey(second) });
  assert.deepEqual(hidden, { polls:0 });
  const html = sessionsHtml(hidden, plan, view, true);
  assert.doesNotMatch(html, /Veilleurs|P&lt;1|data-a="brief"/);
  assert.match(html, /Aucune séance confirmée/);
});

test('agenda : invitations dédoublonnées, disponibilité récurrente non confirmée et actions par rôle', () => {
  const model = sessionOverview(plan, state, { uid:'p1' });
  assert.equal(model.people.length, 2);
  assert.equal(model.mine.answer, 'ok');
  assert.deepEqual(model.pending.map(p => p.uid), ['p2']);
  const html = sessionsHtml(model, plan, view, true);
  assert.match(html, /P&lt;1&gt;/);
  assert.match(html, /Veilleurs &lt;g2&gt;/);
  assert.match(html, /1 présence sur 2/);
  assert.match(html, /data-a="ics"/);
  assert.match(html, /data-a="attendance"/);
  assert.match(html, /data-a="brief"/);
  assert.doesNotMatch(html, /Non invité|data-a="reminder"/);
  const other = sessionOverview(plan, { nextSession:{ briefRefs:{ g2:{ at:100, readers:['p2'] } } } }, { uid:'p1' });
  assert.doesNotMatch(sessionsHtml(other, plan, view, true), /data-a="brief"/);
  const mj = sessionOverview(plan, state, { uid:'mj', isAdmin:true });
  assert.match(sessionsHtml(mj, plan, { ...view, isMJ:() => true }, true), /data-a="reminder"/);
});

test('fiche : le dé naturel reste distinct du total avec avantage, désavantage ou jet simple', () => {
  const source = () => [0, 0.999].values();
  for (const [mode, natural] of [['advantage', 20], ['disadvantage', 1]]) {
    const values = source();
    assert.deepEqual(sheetRoll(-2, mode, () => values.next().value),
      { dice:[1, 20], natural, modifier:-2, total:natural - 2 });
  }
  assert.deepEqual(sheetRoll(3, '', () => 0.5), { dice:[11], natural:11, modifier:3, total:14 });
});

test('VTT : recadrer le plateau au changement de pupitre sans dépasser la carte', () => {
  assert.equal(vttCameraAxis(-120, 600, 1000), -120);
  assert.equal(vttCameraAxis(-450, 600, 1000), -400);
  assert.equal(vttCameraAxis(10, 600, 1000), 0);
  assert.equal(vttCameraAxis(-120, 1300, 1000), 150);
  assert.equal(vttCameraAxis(-120, 0, 1000), -120);
});
