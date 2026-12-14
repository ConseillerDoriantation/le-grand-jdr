import test from 'node:test';
import assert from 'node:assert/strict';
import { sceneFolders, sameSceneList, sceneOrderChanges, nextSceneOrder } from '../assets/js/features/vtt/vtt-scene-list.js';

const pages = {
  a:{ id:'a', folder:' Forêt ', order:1, walls:['secret'] },
  c:{ id:'c', folder:'Jardin', order:0 },
  d:{ id:'d' },
  b:{ id:'b', folder:'Forêt', order:0 },
};

test('la bande de scènes respecte les dossiers ordonnés et met les scènes libres en dernier', () => {
  const groups = sceneFolders(Object.values(pages), ['Jardin','Absent','Jardin']);
  assert.deepEqual(groups.map(g => g.folder), ['Jardin', 'Forêt', '']);
  assert.deepEqual(groups.flatMap(g => g.pages.map(p => p.id)), ['c','b','a','d']);
});

test('la sélection et une retouche de mur ne changent pas les images de la pellicule', () => {
  const current = [{...pages.a, thumb:'lac'}];
  assert.ok(sameSceneList(current, [{...current[0], walls:[], active:true}]));
  for (const key of ['id','folder','name','thumb']) {
    assert.ok(!sameSceneList(current, [{...current[0], [key]:'autre'}]));
  }
});

test('déplacer une seule scène ne modifie pas les données des autres dossiers', () => {
  const move = [{folder:'Jardin',ids:['c','a']},{folder:'Forêt',ids:['b']}];
  assert.deepEqual(sceneOrderChanges(pages, move), [{id:'a', folder:'Jardin', order:1}]);
  assert.deepEqual(sceneOrderChanges(pages, [{folder:'Forêt', ids:['b','a']}]), []);
  assert.equal(pages.a.folder,' Forêt ');
});

test('une insertion entre deux scènes distantes enregistre uniquement la scène déplacée', () => {
  const others = Object.fromEntries(Array.from({length:100},(_,i) => ['s'+i,{id:'s'+i,folder:'A',order:i}]));
  const list = [...Object.keys(others).slice(1,90),'s0',...Object.keys(others).slice(90)];
  const changes = sceneOrderChanges(others,[{folder:'A',ids:list}],'s0');
  assert.deepEqual(changes,[{id:'s0',folder:'A',order:89.5}]);
  Object.assign(others.s0,changes[0]);
  assert.deepEqual(sceneFolders(Object.values(others))[0].pages.map(p=>p.id),list);
  assert.equal(nextSceneOrder(others, 'A'),100);
  assert.equal(nextSceneOrder(others, 'B'),0);
});

test('un ancien dossier sans numéros ou avec des égalités est réordonné localement', () => {
  const sections = [{folder:'Jardin', ids:['c','b','e']}, {folder:'Forêt',ids:['a']}];
  for (const [a,b] of [[undefined,0],[1,1+Number.EPSILON]]) {
    const data = {...pages, c:{...pages.c, order:a}, e:{id:'e',folder:'Jardin',order:b}};
    const changes = sceneOrderChanges(data,sections,'b');
    assert.ok(changes.every(change => change.folder === 'Jardin'));
    const updated = {...data,...Object.fromEntries(changes.map(item=>[item.id,item]))};
    assert.deepEqual(sceneFolders(Object.values(updated)).find(g=>g.folder==='Jardin').pages.map(p=>p.id),sections[0].ids);
  }
  assert.deepEqual(sceneOrderChanges(pages, sections,'missing'),[]);
});
