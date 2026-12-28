import test from 'node:test';
import assert from 'node:assert/strict';

import {
  agendaMissionImage,
  agendaMissionSummary,
  calendarDayDiff,
  mergeRecurringPreset,
  suggestionPresentation,
  weekDatesFrom,
} from '../assets/js/features/agenda-utils.js';

test('une seule lecture par illustration, même entre groupes et après mise à jour des séances', async () => {
  const group = {missionId:'m1',missionTitle:'Abbaye',missionThumb:'vignette'};
  const groups = [{...group,id:'g1'},{...group,id:'g2'},{missionId:'m2'}];
  const reads = [];
  const read = async (col,id) => {
    reads.push([col,id]);
    return {imageUrl:'/abbaye.webp',description:'Récit complet'};
  };
  const missions = agendaMissionSummary(groups);
  const image = map => agendaMissionImage(map.get('m1'),'m1',read);
  assert.equal(missions.size,2);
  assert.equal(await agendaMissionImage(missions.get('m2'),'m2',read),null);
  const updated = agendaMissionSummary([{...group,missionTitle:'Ruines'}],missions);
  const first = image(updated);
  const refreshed = agendaMissionSummary(groups,updated);
  assert.equal(updated.get('m1').titre,'Ruines');
  assert.deepEqual(await Promise.all([first,image(updated),image(refreshed)]),Array(3).fill({url:'/abbaye.webp',hidden:false}));
  assert.deepEqual(reads,[['story','m1']]);
  await image(agendaMissionSummary([{...group,missionThumb:'nouvelle'}],refreshed));
  assert.equal(reads.length,2);
});

test('illustration masquée ou introuvable : conserver la visibilité et ne jamais renvoyer la vignette', async () => {
  const get = doc => agendaMissionImage({thumb:'miniature'},'m1',async () => doc);
  assert.deepEqual(await get({visibleJoueurs:false,imageUrl:'secret.jpg'}),{url:'secret.jpg',hidden:true});
  assert.deepEqual(await get(null),{url:'',hidden:false});
});

test('les libellés relatifs comparent les jours et non les heures', () => {
  const today = new Date(2026, 8, 11, 0, 0, 0);
  assert.equal(calendarDayDiff(new Date(2026, 8, 11, 12, 0, 0), today), 0);
  assert.equal(calendarDayDiff(new Date(2026, 8, 12, 12, 0, 0), today), 1);
  assert.equal(calendarDayDiff(new Date(2026, 8, 13, 23, 59, 0), today), 2);
});

test('le calcul reste exact autour d’un changement d’heure', () => {
  assert.equal(
    calendarDayDiff(new Date(2026, 2, 30, 12, 0, 0), new Date(2026, 2, 29, 0, 0, 0)),
    1,
  );
});

test('un raccourci récurrent complète la semaine sans effacer les choix existants', () => {
  const source = { mon: { m: 'no' }, tue: { a: 'maybe' } };
  const result = mergeRecurringPreset(source, 'evenings');

  assert.deepEqual(result.mon, { m: 'no', s: 'ok' });
  assert.deepEqual(result.tue, { a: 'maybe', s: 'ok' });
  assert.equal(result.sun.s, 'ok');
  assert.deepEqual(source, { mon: { m: 'no' }, tue: { a: 'maybe' } });
});

test('le raccourci week-end ne modifie pas les jours de semaine', () => {
  const result = mergeRecurringPreset({ wed: { s: 'no' } }, 'weekends');
  assert.deepEqual(result.wed, { s: 'no' });
  assert.deepEqual(result.sat, { m: 'ok', a: 'ok', s: 'ok' });
  assert.deepEqual(result.sun, { m: 'ok', a: 'ok', s: 'ok' });
});

test('le libellé majorité exige une majorité réelle', () => {
  assert.deepEqual(
    suggestionPresentation({ okCount: 1, total: 4, missingCount: 3 }),
    { key: 'partial', label: 'En attente de 3' },
  );
  assert.deepEqual(
    suggestionPresentation({ okCount: 3, total: 4, missingCount: 1 }),
    { key: 'partial', label: 'Majorité' },
  );
});

test('une semaine mobile commence le lundi et respecte la navigation', () => {
  const dates = weekDatesFrom(new Date('2026-08-21T12:00:00'), 1);
  assert.equal(dates[0].getDay(), 1);
  assert.equal(dates[0].getDate(), 24);
  assert.equal(dates[6].getDate(), 30);
});
