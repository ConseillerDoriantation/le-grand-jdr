import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  prepChoice, prepMenu, prepScope, previousPrep, readPrep, rememberPrep, updatePrep, prepFile, parsePrepFile,
} from '../assets/js/shared/campaign-prep.js';

function fakeStorage() {
  const values = new Map();
  return {
    key: i => [...values.keys()][i] ?? null,
    get length() { return values.size; },
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
}
const original = new Map(['localStorage', 'sessionStorage'].map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
beforeEach(() => {
  for (const k of original.keys()) Object.defineProperty(globalThis, k, { value:fakeStorage(), configurable:true });
});
afterEach(() => {
  for (const [k, descriptor] of original) {
    if (descriptor) Object.defineProperty(globalThis, k, descriptor);
    else delete globalThis[k];
  }
});

const group = { id:'veilleurs', title:'Les Veilleurs' };
const meeting = (date, slot = 's') => prepChoice({group, session:{questId:group.id, date, slot}});
const today = meeting('2026-12-22');
const later = meeting('2026-12-24');
const scope = prepScope('aventure', 'mj');

test('transfert privé : séance exacte, aucune URL importée et aucune écriture si le carnet a changé', () => {
  const item = {note:'Ne pas montrer', tasks:[{text:'Porte',done:true}], scene:{id:'s-1',name:'Entrée',image:'https://exemple.fr/secret'}};
  const file = prepFile('aventure',today.key,item);
  assert.doesNotMatch(file,/https|image/);
  const input = JSON.parse(file);
  input.scene.image = 'https://exemple.fr/inconnu';
  const prep = parsePrepFile(JSON.stringify(input),'aventure',today.key);
  assert.deepEqual(prep.scene,{id:'s-1',name:'Entrée'});
  assert.throws(() => parsePrepFile(file,'autre',today.key));
  assert.throws(() => parsePrepFile(file,'aventure',later.key));
  input.scene.id = '../autre';
  assert.throws(() => parsePrepFile(JSON.stringify(input),'aventure',today.key));
  const before = JSON.stringify(readPrep(scope,today.key));
  assert.ok(updatePrep(scope,today,{type:'import',prep,before}).ok);
  assert.deepEqual(readPrep(scope,today.key),prep);
  updatePrep(scope,today,{type:'note',text:'Changement concurrent'});
  assert.ok(updatePrep(scope,today,{type:'import',prep,before}).stale);
  assert.equal(readPrep(scope,today.key).note,'Changement concurrent');
});

test('prépa MJ : compatibilité avec les notes du tableau de bord, les créneaux et les groupes sans date', () => {
  const original = { note:'Passage secret', scene:{ id:'x', name:'Crypte' }, tasks:[] };
  localStorage.setItem('grimorium:desk:aventure:mj:prep:veilleurs|2026-12-22|s', JSON.stringify(original));
  assert.deepEqual(readPrep(scope, today.key), original);
  assert.match(today.when, /22 déc.*20:30/);
  assert.equal(prepChoice({group}).key, 'prep:veilleurs');
  assert.equal(prepChoice({}).key, 'prep:general');
  assert.equal(readPrep(scope, meeting('2026-12-22', 'm').key).note, '');
  assert.equal(readPrep(scope, later.key).note, '');
});

test('prépa MJ : une coche depuis la table préserve la note et la scène éditées ailleurs', () => {
  const first = readPrep(scope, today.key);
  const scene = { id:'s', name:'Port' };
  updatePrep(scope, today, { type:'note', text:'Ne pas montrer la carte.' });
  updatePrep(scope, today, { type:'scene', scene });
  updatePrep(scope, today, { type:'task', index:0, text:first.tasks[0].text, done:true });
  const result = updatePrep(scope, today, { type:'add', text:'  Offrir une récompense  ' });
  assert.equal(result.ok, true);
  assert.equal(result.item.tasks[0].done, true);
  assert.deepEqual(result.item.tasks[3], { text:'Offrir une récompense', done:false });
  assert.equal(result.item.note, 'Ne pas montrer la carte.');
  assert.deepEqual(result.item.scene, scene);
  assert.deepEqual(readPrep(scope, today.key), result.item);
});

test('prépa MJ : une suppression dans un autre onglet ne décale pas une coche en cours', () => {
  const text = readPrep(scope, today.key).tasks[0].text;
  updatePrep(scope, today, { type:'remove', index:0, text });
  const attempt = updatePrep(scope, today, { type:'task', index:0, text, done:true });
  assert.equal(attempt.stale, true);
  assert.equal(readPrep(scope, today.key).tasks.some(t => t.done), false);
});

test('prépa MJ : un report ne mélange pas les notes et les autres MJ et campagnes restent isolés', () => {
  const home = prepScope('test', 'chef');
  updatePrep(home, today, { type:'note', text:'Révélation privée' });
  rememberPrep(home, later, [later]);
  const { current, choices, saved } = prepMenu(home);
  assert.equal(current.key, later.key);
  assert.equal(readPrep(home, current.key).note, '');
  assert.equal(choices.length, 2);
  assert.deepEqual(saved.map(c => c.key), [today.key]);
  assert.equal(readPrep(home, saved[0].key).note, 'Révélation privée');
  assert.doesNotMatch(JSON.stringify(saved) + sessionStorage.getItem(home + 'table'), /Révélation privée/);
  for (const other of [prepScope('autre', 'chef'), prepScope('test', 'chef2')]) {
    assert.equal(prepMenu(other).current.key, 'prep:general');
    assert.equal(prepMenu(other).saved.length, 0);
    assert.equal(readPrep(other, today.key).note, '');
  }
});

test('prépa MJ : indisponibilité du stockage explicitement signalée', () => {
  localStorage.setItem = () => { throw new Error('Quota atteint'); };
  const attempt = updatePrep(scope, today, {type:'note', text:'Rappel'});
  assert.equal(attempt.ok, false);
  assert.equal(readPrep(scope, today.key).note, '');
});

test('prépa MJ : au retour les choix restent disponibles, sans recopier de texte dans les références', () => {
  const campaign = prepScope('test', 'gm3');
  localStorage.setItem(campaign + 'prep:veilleurs', JSON.stringify({ note:'Secret', scene:{ id:'x', name:'Crypte' } }));
  rememberPrep(campaign, today, [today, { ...later, note:'Secret' }]);
  const snapshot = sessionStorage.getItem(campaign + 'table');
  assert.doesNotMatch(snapshot, /Secret|Crypte/);
  rememberPrep(prepScope('autre', 'gm3'), prepChoice({}), []);
  const { current, choices, saved } = prepMenu(campaign);
  assert.equal(current.key, today.key);
  assert.ok(choices.some(c => c.key === later.key));
  assert.equal(saved[0].name, 'Les Veilleurs');
  assert.equal(saved[0].when, '');
});

test('prépa MJ : reprise explicite avant planification puis report, sans écrasement ni copie entre groupes', () => {
  const undated = prepChoice({group});
  const session = {questId:group.id, date:'2026-12-22',slot:'s'};
  const future = { ...session, date:'2026-12-24' };
  updatePrep(scope, undated, { type:'note', text:'Scénario de base' });
  updatePrep(scope, later, { type:'note', text:'Autre scénario à venir' });
  const prior = previousPrep(scope, group, session, [session, future]);
  assert.equal(prior.key, undated.key);
  const copy = { type:'copy', source:prior.key };
  assert.equal(updatePrep(scope, today, copy).ok, true);
  assert.equal(readPrep(scope, today.key).note, 'Scénario de base');
  updatePrep(scope, today, { type:'note', text:'Copie retouchée' });
  assert.equal(readPrep(scope, prior.key).note, 'Scénario de base');
  assert.equal(previousPrep(scope, group, session, [session, future]), null);
  assert.equal(updatePrep(scope, today, copy).ok, false);
  assert.equal(readPrep(scope, today.key).note, 'Copie retouchée');
  const other = prepChoice({group:{id:'b'}, session:{ ...session, questId:'b' }});
  assert.equal(updatePrep(scope, other, copy).ok, false);
  assert.equal(readPrep(scope, other.key).note, '');
  const moved = meeting('2026-12-26');
  assert.equal(updatePrep(scope, moved, {type:'copy', source:today.key}).ok, true);
  assert.equal(readPrep(scope, moved.key).note, 'Copie retouchée');
});
