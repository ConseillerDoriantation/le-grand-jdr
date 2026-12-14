import test from 'node:test';
import assert from 'node:assert/strict';
import { adjustedEnd, inkHistory, inkReplay, inkStyle } from '../assets/js/features/vtt/vtt-tracing.js';

test('le dessin libre reste intact, Maj contraint lignes, flèches et carrés en coordonnées monde', () => {
  const origin = { x:80, y:120 }, point = { x:37, y:100 };
  for (const shape of ['pencil','line','arrow','poly','rect','circle']) {
    assert.equal(adjustedEnd(shape, origin, point, false), point);
  }
  assert.equal(adjustedEnd('pencil', origin, point, true), point);
  assert.deepEqual(adjustedEnd('rect', origin, point, true), { x:37, y:77 });
  for (const shape of ['line','arrow','poly']) {
    const end = adjustedEnd(shape, origin, point, true);
    assert.ok(Math.abs((80-end.x) - (120-end.y)) < 1e-8);
  }
  assert.deepEqual(inkStyle(4, false, false), {});
  assert.ok(inkStyle(6, true, true).pointerLength > 0);
});

test('la gomme est réversible en un geste, jamais sur une autre scène ou sur le dessin d’un tiers', () => {
  const memory = inkHistory();
  const data = { pageId:'quai', createdBy:'moi', type:'rect' };
  const entries = [{ id:'d1', data }, { id:'d2', data }];
  const action = memory.record('quai', false, entries);
  const own = d => d.createdBy === 'moi';
  assert.equal(memory.get('quai').undo.length, 1);
  assert.equal(memory.get('place').undo.length, 0);
  assert.deepEqual(inkReplay(action, true, {}, own), { remove:false, entries });
  const scene = { d1:{ data }, d2:{ data } };
  assert.equal(inkReplay(action, true, scene, own), null);
  assert.deepEqual(inkReplay(action, false, scene, own), { remove:true, entries });
  scene.d2 = { data:{ ...data, pageId:'place' } };
  assert.equal(inkReplay(action, false, scene, own), null);
  scene.d2 = { data:{ ...data, createdBy:'autre' } };
  assert.equal(inkReplay(action, false, scene, own), null);
  memory.clear();
  assert.equal(memory.get('quai').undo.length, 0);
});
