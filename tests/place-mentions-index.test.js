import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const repoSource = read('../assets/js/features/map/data/story.repo.js');
const firestore = read('../assets/js/data/firestore.js');
const histoire = read('../assets/js/features/histoire.js');

function loadRepo({ index, histories, story = [] }) {
  const calls = { reads: [], lists: [], saves: [] };
  const body = repoSource.replace(/^import .*$/gm, '').replace(/^export /gm, '');
  const make = new Function('loadCollection', 'getDocDataSilent', 'saveDoc', 'PLACE_MENTIONS_DOC', 'extractPlaceIds',
    `${body}\nreturn { listMissionsWithPlaces };`);
  return {
    calls,
    ...make(
      async (col) => { calls.lists.push(col); return col === 'story' ? story : histories; },
      async (...path) => { calls.reads.push(path.join('/')); return index; },
      async (...args) => { calls.saves.push(args); },
      ['story_meta', 'placeMentions'],
      html => [...html.matchAll(/data-id="([^"]+)"/g)].map(m => m[1]).sort(),
    ),
  };
}

const story = [{ id: 'm1', titre: 'Un', ordre: 2 }, { id: 'm2', titre: 'Deux', ordre: 1 }, { id: 'm3', titre: 'Trois', ordre: 3 }];

test('carte MJ : index complet → aucune lecture des historiques', async () => {
  const repo = loadRepo({ story, index: { complete: true, missions: { m1: ['p1'], m2: ['p2', 'p3'], gone: ['p9'] } } });
  const missions = await repo.listMissionsWithPlaces();
  assert.deepEqual(missions.map(m => [m.id, m.placeIds]), [['m2', ['p2', 'p3']], ['m1', ['p1']]]);
  assert.deepEqual(repo.calls.lists, ['story']);
  assert.deepEqual(repo.calls.saves, []);
});

test('carte MJ : index absent ou partiel → historiques lus une fois, index complet publié', async () => {
  const histories = [{ id: 'm1', content: '<span class="htag htag--lieu" data-id="p1">a</span>' }, { id: 'm3', content: '' }];
  for (const index of [null, { missions: { m2: ['p2'] } }]) {
    const repo = loadRepo({ story, index, histories });
    const missions = await repo.listMissionsWithPlaces();
    assert.deepEqual(missions.map(m => [m.id, m.placeIds]), [['m1', ['p1']]]);
    assert.deepEqual(repo.calls.lists.sort(), ['story', 'story_histories']);
    assert.deepEqual(repo.calls.saves, [['story_meta', 'placeMentions', { complete: true, missions: { m1: ['p1'], m3: [] } }, { silent: true }]]);
  }
});

test('carte MJ : lecture vide ou en échec → aucun index « complet » vide publié', async () => {
  const repo = loadRepo({ story, index: null, histories: [] });
  assert.deepEqual(await repo.listMissionsWithPlaces(), []);
  assert.deepEqual(repo.calls.saves, []);
});

test('le cache fusionne les maps imbriquées comme setDoc(merge)', () => {
  const start = firestore.indexOf('const _isPlainObject');
  const end = firestore.indexOf('function _cachePatchSave');
  const { _mergeDeep } = new Function(`${firestore.slice(start, end)}\nreturn { _mergeDeep };`)();
  const base = { complete: true, missions: { a: ['p1'], b: ['p2'] }, list: [1, 2] };
  assert.deepEqual(_mergeDeep(base, { missions: { b: [] }, list: [3] }), { complete: true, missions: { a: ['p1'], b: [] }, list: [3] });
  assert.deepEqual(_mergeDeep(base, { missions: {} }).missions, {}, 'map vide = remplacement');
  assert.deepEqual(base.missions, { a: ['p1'], b: ['p2'] }, 'base intacte');
  const date = new Date(0);
  assert.equal(_mergeDeep({ at: { x: 1 } }, { at: date }).at, date, 'objet non ordinaire remplacé tel quel');
  assert.match(firestore, /const data = _mergeDeep\(single\?\.data \|\| \{\}, partial\);/);
});

test('éditeur de mission : rien n’est écrit sans changement ; historique et index dans un même commit', () => {
  const save = histoire.slice(histoire.indexOf('let _saveChain'), histoire.indexOf('function _setSaveStatus'));
  assert.match(save, /_saveChain = _saveChain\.then\(_saveNowSerial, _saveNowSerial\);/);
  assert.match(save, /if \(!_missionId \|\| _missionLoading\) return;/);
  assert.ok(save.indexOf("if (content === _savedHtml) { _setSaveStatus('saved'); return; }") < save.indexOf('await batchSaveInCol(['));
  assert.match(save, /const withIndex = !_savedIndexSynced \|\| !samePlaceIds\(placeIds, _savedPlaceIds\);/);
  assert.doesNotMatch(save, /saveDoc\(/, 'pas d’écriture séparée de l’index');
  // Référence posée au chargement initial et à chaque changement de mission.
  assert.equal((histoire.match(/\n\s*_markSaved\(\);/g) || []).length, 2);
});

test('restaurer un backup retire l’index des mentions', () => {
  const restore = firestore.slice(firestore.indexOf('export async function importAdventure'), firestore.indexOf('export async function loadCollectionWhere'));
  assert.match(restore, /deleteDoc\(doc\(db, `adventures\/\$\{advId\}\/story_meta\/placeMentions`\)\)/);
});
