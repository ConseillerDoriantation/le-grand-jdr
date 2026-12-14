import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activityDayKey, activityPageKey, addActivity, mergeActivity, isActivityEmpty,
  buildActivityPayload, activityDayRange, summarizeActivity,
  activityPrunePlan, ACTIVITY_KEEP_DAYS, ACTIVITY_PRUNE_START,
} from '../assets/js/shared/activity-log.js';

test('la clé de jour suit la date locale', () => {
  assert.equal(activityDayKey(new Date(2026, 11, 5, 23, 59)), '2026-12-05');
  assert.equal(activityDayKey(new Date(2026, 0, 1, 0, 1)), '2026-01-01');
});

test('une page au nom exotique ne casse jamais un champ Firestore', () => {
  assert.equal(activityPageKey('statistiques'), 'statistiques');
  assert.equal(activityPageKey('a.b/c'), 'autre');
  assert.equal(activityPageKey(''), 'autre');
});

test('les évènements se cumulent par jour, page et heure', () => {
  const pending = {};
  addActivity(pending, { day: '2026-12-05', sessions: 1 });
  addActivity(pending, { day: '2026-12-05', page: 'vtt', minutes: 1, hour: 21 });
  addActivity(pending, { day: '2026-12-05', page: 'vtt', minutes: 1, hour: 21 });
  addActivity(pending, { day: '2026-12-05', page: 'shop', views: 1 });
  assert.deepEqual(pending, { '2026-12-05': { s: 1, m: 2, p: { vtt: 2 }, h: { 21: 2 }, n: { shop: 1 } } });
  assert.equal(isActivityEmpty(pending), false);
  assert.equal(isActivityEmpty({}), true);
  addActivity(pending, { day: '2026-12-05' }); // rien à compter
  assert.equal(pending['2026-12-05'].m, 2);
});

test('un envoi raté est remis en file sans perte', () => {
  const current = { '2026-12-05': { m: 1, p: { vtt: 1 } } };
  mergeActivity(current, { '2026-12-05': { s: 1, m: 3, p: { vtt: 2, shop: 1 }, h: { 20: 3 } }, '2026-12-04': { m: 5 } });
  assert.deepEqual(current, {
    '2026-12-05': { m: 4, p: { vtt: 3, shop: 1 }, s: 1, h: { 20: 3 } },
    '2026-12-04': { m: 5 },
  });
});

test('la charge utile transforme chaque feuille en incrément', () => {
  const inc = (n) => ({ inc: n });
  const payload = buildActivityPayload({ '2026-12-05': { s: 1, m: 2, p: { vtt: 2 }, n: { vtt: 1 }, h: { 21: 2 } } }, inc);
  assert.deepEqual(payload, { days: { '2026-12-05': {
    s: { inc: 1 }, m: { inc: 2 }, p: { vtt: { inc: 2 } }, n: { vtt: { inc: 1 } }, h: { 21: { inc: 2 } },
  } } });
});

test('la plage de jours inclut aujourd’hui et franchit les mois', () => {
  const now = new Date(2026, 11, 2, 12).getTime();
  assert.deepEqual(activityDayRange(3, now), ['2026-11-30', '2026-12-01', '2026-12-02']);
});

test('le résumé MJ agrège joueurs, jours, pages et heures sur la période', () => {
  const now = new Date(2026, 11, 5, 22).getTime();
  const docs = [
    { id: 'a', uid: 'a', pseudo: 'Alice', lastSeen: { toMillis: () => now - 60_000 }, days: {
      '2026-12-05': { s: 1, m: 90, p: { vtt: 80, characters: 10 }, n: { vtt: 1, characters: 2 }, h: { 21: 60, 22: 30 } },
      '2026-12-04': { s: 2, m: 20, p: { shop: 20 }, n: { shop: 3 } },
      '2026-10-01': { s: 1, m: 500 }, // hors période
    } },
    { id: 'b', uid: 'b', pseudo: 'Bob', days: { '2026-12-05': { s: 1, m: 30, p: { vtt: 30 }, h: { 21: 30 } } } },
    { id: 'c', uid: 'c', pseudo: 'Cléo', days: {} },
  ];
  const summary = summarizeActivity(docs, { days: 7, now });
  assert.equal(summary.dayKeys.length, 7);
  assert.equal(summary.totals.activePlayers, 2);
  assert.equal(summary.totals.minutes, 140);
  assert.equal(summary.totals.sessions, 4);
  assert.equal(summary.totals.busiestDay, '2026-12-05');
  const today = summary.days.at(-1);
  assert.deepEqual([today.players, today.minutes], [2, 120]);
  assert.equal(summary.players[0].uid, 'a');
  assert.equal(summary.players[0].activeDays, 2);
  assert.equal(summary.players[0].topPages[0][0], 'vtt');
  assert.equal(summary.players.at(-1).activeDays, 0);
  assert.deepEqual(summary.pages[0], { page: 'vtt', minutes: 110, views: 1, players: 2 });
  assert.equal(summary.hours[21], 90);
  assert.equal(summary.hours[22], 30);
});

test('purge : jours au-delà de la rétention supprimés par lots, sans repartir de zéro', () => {
  assert.ok(ACTIVITY_KEEP_DAYS > 90, 'la plus grande plage de l’onglet (90 j) reste complète');
  // Avant la fin de la première période de rétention : rien à supprimer.
  const early = activityPrunePlan('', new Date(2027, 0, 10, 12));
  assert.deepEqual(early.days, []);
  assert.equal(early.through, ACTIVITY_PRUNE_START);

  // 7/12 + 120 j + 3 → les 3 premiers jours enregistrés partent.
  const now = new Date(2026, 11, 7 + ACTIVITY_KEEP_DAYS + 3, 9);
  const first = activityPrunePlan('', now);
  assert.deepEqual(first.days, ['2026-12-08', '2026-12-09', '2026-12-10']);
  assert.equal(first.cutoff, '2026-12-10');
  assert.equal(first.through, '2026-12-10');
  assert.deepEqual(activityPrunePlan(first.through, now).days, []);
  assert.deepEqual(activityPrunePlan('n’importe quoi', now).days, first.days);

  // Longue absence : rattrapage borné, repris à l'envoi suivant (passage d'année compris).
  const late = new Date(2028, 0, 15, 9);
  const batch = activityPrunePlan('2026-12-20', late, { max: 31 });
  assert.equal(batch.days.length, 31);
  assert.equal(batch.days[0], '2026-12-21');
  assert.equal(batch.days[11], '2027-01-01');
  assert.equal(activityPrunePlan(batch.through, late).days[0], '2027-01-21');
});

test('purge : date du serveur web, jamais l’horloge locale seule ; verrou posé avant toute attente', async () => {
  const { readFile } = await import('node:fs/promises');
  const tracker = (await readFile(new URL('../assets/js/shared/activity-tracker.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const flush = tracker.slice(tracker.indexOf('async function _flush'), tracker.indexOf('function _tick'));
  assert.ok(flush.indexOf('_flushing = true') < flush.indexOf('await _serverNow()'), 'verrou avant l’attente');
  assert.ok(flush.indexOf('await _serverNow()') < flush.indexOf('const state = _read();'), 'tampon relu après l’attente');
  assert.match(flush, /const prune = serverNow \? activityPrunePlan\(state\.prunedThrough, serverNow\) : null;/);
  // Plafond de 15 min revérifié après l'attente (un autre onglet a pu envoyer).
  assert.equal((flush.match(/if \(!force && Date\.now\(\) - (first|state)\.lastFlushAt < FLUSH_MS\) return;/g) || []).length, 2);
  assert.match(tracker, /fetch\(location\.href, \{ method: 'HEAD', cache: 'no-store' \}\)/);
  assert.match(tracker, /Date\.parse\(res\.headers\.get\('date'\) \|\| ''\)/);
});

test('une consultation brève compte comme visite mais ne crée ni minute ni connexion', () => {
  const now = new Date(2026, 11, 5, 11).getTime();
  const data = summarizeActivity([{ uid:'a', days:{
    '2026-12-05':{ n:{ statistiques:2 } },
    '2026-12-04':{ n:{ vtt:0 } },
  } }], { now, days:7 });
  assert.equal(data.totals.minutes,0);
  assert.equal(data.totals.sessions,0);
  assert.equal(data.players[0].activeDays,1);
  assert.equal(data.players[0].views,2);
  assert.deepEqual(data.pages,[{ page:'statistiques',minutes:0,views:2,players:1 }]);
});
