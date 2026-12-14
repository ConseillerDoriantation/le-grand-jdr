import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adjustStructure, insertStructure, restoreSceneEdit, roomEdges, sceneBox, sceneEdits, structureGrip,
} from '../assets/js/features/vtt/vtt-scene-edits.js';


test('l’outil Ajuster accroche un sommet en priorité, sinon le milieu du segment', () => {
  assert.deepEqual(structureGrip([wall], 1.15, 2.1, .25), {id:'north',end:1});
  assert.deepEqual(structureGrip([wall], 5.2, 1.85, .25), {id:'north',end:0});
  assert.equal(structureGrip([wall], .5, 2, .25), null);
  const corner = {id:'corner', type:'wall', x1:4,y1:2.5,x2:4,y2:2.1};
  assert.deepEqual(structureGrip([wall,corner], 4, 2, .25), {id:'corner',end:2});
});

test('déplacer un mur solidaire respecte le cadre, ses ouvertures et les propriétés de porte', () => {
  const page = {cols:12,rows:10};
  const source = [{...wall,x2:4}, {...door,locked:true}, {...wall,id:'tail',x1:6}];
  const grip = {id:'door',end:0};
  const moved = adjustStructure(source,grip,0,-10,page);
  assert.deepEqual(moved, [{...wall,x2:4,y2:0},{...door,y1:0,y2:0,locked:true},{...wall,id:'tail',x1:6,y1:0}]);
  assert.equal(source[0].y2,2);
  assert.equal(adjustStructure(source,grip,0,1,page,false)[0],source[0]);
  assert.equal(adjustStructure(source,{id:'door',end:2},2,0,page),null,'pas de porte de longueur nulle');
  assert.equal(adjustStructure(source,{id:'door',end:2},3,0,page),null,'pas de recouvrement');
  assert.equal(adjustStructure(source,grip,NaN,0,page),null);
  assert.equal(adjustStructure(source,grip,0,0,page),source);
});
const wall = { id:'north', x1:1, x2:10, y1:2, y2:2, type:'wall' };
const door = { id:'door', type:'door', x1:6, x2:4, y1:2, y2:2, open:false };

test('la pièce bornée à la scène conserve ses quatre raccords sur la grille libre', () => {
  const box = sceneBox({ col:11, row:8 }, { col:-3, row:1.2 }, { cols:7, rows:6 });
  assert.deepEqual(roomEdges(box), [[0,1.2,7,1.2],[7,1.2,7,6],[7,6,0,6],[0,6,0,1.2]]);
  assert.equal(sceneBox({ col:9, row:1 }, { col:8, row:5 }, { cols:7 }), null);
  assert.equal(sceneBox({ col:5, row:1 }, { col:5, row:5 }, {}), null);
});

test('une porte tracée à rebours crée réellement une ouverture, réversible en un geste', () => {
  const result = insertStructure([wall], door, () => 'east');
  assert.deepEqual(result, [{ ...wall, x2:4 }, door, { ...wall, id:'east', x1:6 }]);
  assert.equal(insertStructure(result, door, () => 'extra'), null);
  assert.equal(insertStructure(result, { ...door, x1:3, x2:5 }, () => 'extra'), null);
  const edit = sceneEdits('walls', [wall], result);
  const other = { ...door, id:'other', x1:12, x2:13, open:true };
  const undo = restoreSceneEdit([...result, other], edit, true);
  assert.deepEqual(undo, [wall, other]);
  assert.deepEqual(restoreSceneEdit(undo, edit, false), [...result, other]);
  assert.equal(restoreSceneEdit(result.map(w => w === door ? { ...w, open:true } : w), edit, true), null,
    'une action concurrente sur la porte doit bloquer la restauration');
});

test('un segment adjacent est accepté, une superposition partielle refusée', () => {
  assert.deepEqual(insertStructure([wall], { ...door, x1:10, x2:11 }), [wall, { ...door, x1:10, x2:11 }]);
  assert.equal(insertStructure([wall], { ...door, x1:8, x2:11 }), null);
  assert.equal(insertStructure([wall], { ...door, type:'wall' }), null);
  assert.deepEqual(insertStructure([wall], { ...door, x1:10, x2:1, type:'window' }), [{ ...door, x1:10, x2:1, type:'window' }]);
  const diagonal = { ...wall, x1:1, y1:1, x2:9, y2:9 };
  assert.deepEqual(insertStructure([diagonal], { ...door, x1:1, y1:1, x2:4, y2:4 }, () => 'tail'),
    [{ ...door, x1:1, y1:1, x2:4, y2:4 }, { ...diagonal, id:'tail', x1:4, y1:4 }]);
});

test('annuler un masque global restaure les masques précédents dans l’ordre sans effacer un ajout tiers', () => {
  const ops = [{ id:'one', type:'hide' }, { id:'two', type:'reveal' }, { id:'three', type:'hide' }];
  const cover = { id:'four', type:'hide' };
  const add = { id:'else', type:'reveal' };
  const edit = sceneEdits('fogOps', ops, [cover]);
  const undo = restoreSceneEdit([cover, add], edit, true);
  assert.deepEqual(undo, [...ops, add]);
  assert.deepEqual(restoreSceneEdit(undo, edit, false), [cover, add]);
});
