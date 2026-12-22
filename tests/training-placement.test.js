import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trainingCell, canPlace, obstacleWalls } from '../assets/js/features/training/placement.js';

const stage = (x, y, sx, sy = sx) => ({ x: () => x, y: () => y, scaleX: () => sx, scaleY: () => sy });
const deepFreeze = (o) => { Object.values(o).forEach((v) => typeof v === 'object' && v && deepFreeze(v)); return Object.freeze(o); };
const ids = (w) => w.map((s) => s.id).sort();

test('trainingCell sans transformation', () => {
  assert.deepEqual(trainingCell({ x: 85, y: 39 }, stage(0, 0, 1), 40), { col: 2, row: 0 });
});

test('trainingCell avec zoom et translation', () => {
  const s = stage(100, 50, 2);
  assert.deepEqual(trainingCell({ x: 100 + 80 * 3 + 10, y: 50 + 80 + 5 }, s, 40), { col: 3, row: 1 });
  assert.deepEqual(trainingCell({ x: 100 + 80 * 3, y: 50 }, s, 40), { col: 3, row: 0 });
});

test('trainingCell zoom anisotrope, dézoom et hors grille sans clamp', () => {
  assert.deepEqual(trainingCell({ x: 30, y: 30 }, stage(0, 0, 0.5, 2), 20), { col: 3, row: 0 });
  assert.deepEqual(trainingCell({ x: 90, y: 10 }, stage(100, 50, 1), 40), { col: -1, row: -1 });
  assert.deepEqual(trainingCell({ x: 5000, y: 0 }, stage(0, 0, 1), 40), { col: 125, row: 0 });
});

const grid = { cols: 6, rows: 5 };

test('canPlace limites de grille', () => {
  assert.equal(canPlace({ col: 0, row: 0 }, grid), true);
  assert.equal(canPlace({ col: 5, row: 4 }, grid), true);
  assert.equal(canPlace({ col: 6, row: 0 }, grid), false);
  assert.equal(canPlace({ col: -1, row: 0 }, grid), false);
  assert.equal(canPlace({ col: 0, row: 5 }, grid), false);
  assert.equal(canPlace({ col: 5, row: 0, size: 2 }, grid), false);
  assert.equal(canPlace({ col: 4, row: 3, size: 2 }, grid), true);
  assert.equal(canPlace({ col: 1.5, row: 0 }, grid), false);
  assert.equal(canPlace({ col: 0, row: 0, size: 0 }, grid), false);
});

test('canPlace obstacles', () => {
  const blocks = [{ col: 2, row: 2 }];
  assert.equal(canPlace({ col: 2, row: 2 }, grid, [], blocks), false);
  assert.equal(canPlace({ col: 1, row: 1, size: 2 }, grid, [], blocks), false);
  assert.equal(canPlace({ col: 3, row: 2 }, grid, [], blocks), true);
});

test('canPlace grands pions occupés', () => {
  const tokens = [{ col: 2, row: 2, size: 2 }, { col: 0, row: 0 }];
  assert.equal(canPlace({ col: 3, row: 3 }, grid, tokens), false);
  assert.equal(canPlace({ col: 2, row: 3 }, grid, tokens), false);
  assert.equal(canPlace({ col: 4, row: 2 }, grid, tokens), true);
  assert.equal(canPlace({ col: 0, row: 0 }, grid, tokens), false);
  assert.equal(canPlace({ col: 1, row: 1, size: 2 }, grid, tokens), false);
  assert.equal(canPlace({ col: 0, row: 1, size: 2 }, grid, tokens), true);
  assert.equal(canPlace({ col: 4, row: 3, size: 2 }, grid, tokens), true);
});

test('obstacleWalls cellule isolée', () => {
  assert.deepEqual(obstacleWalls([{ col: 1, row: 2 }]), [
    { id: 'h:1,2', type: 'wall', x1: 1, y1: 2, x2: 2, y2: 2 },
    { id: 'h:1,3', type: 'wall', x1: 1, y1: 3, x2: 2, y2: 3 },
    { id: 'v:1,2', type: 'wall', x1: 1, y1: 2, x2: 1, y2: 3 },
    { id: 'v:2,2', type: 'wall', x1: 2, y1: 2, x2: 2, y2: 3 },
  ]);
  assert.deepEqual(obstacleWalls([]), []);
});

test('obstacleWalls contigus sans bord interne ni doublon', () => {
  const w = obstacleWalls([{ col: 0, row: 0 }, { col: 1, row: 0 }, { col: 0, row: 0 }]);
  assert.equal(w.length, 6);
  assert.ok(!w.some((s) => s.id === 'v:1,0'));
  assert.equal(new Set(ids(w)).size, w.length);
});

test('obstacleWalls forme concave en L', () => {
  const w = obstacleWalls([{ col: 0, row: 0 }, { col: 0, row: 1 }, { col: 1, row: 1 }]);
  assert.deepEqual(ids(w), ['h:0,0', 'h:0,2', 'h:1,1', 'h:1,2', 'v:0,0', 'v:0,1', 'v:1,0', 'v:2,1']);
});

test('obstacleWalls anneau : bords du trou conservés', () => {
  const ring = [];
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) if (c !== 1 || r !== 1) ring.push({ col: c, row: r });
  const w = obstacleWalls(ring);
  assert.equal(w.length, 16);
  for (const id of ['h:1,1', 'h:1,2', 'v:1,1', 'v:2,1']) assert.ok(w.some((s) => s.id === id));
});

test('obstacleWalls identifiants stables quel que soit l\'ordre', () => {
  const a = [{ col: 0, row: 0 }, { col: 1, row: 0 }, { col: 1, row: 1 }];
  assert.deepEqual(obstacleWalls(a), obstacleWalls([...a].reverse()));
});

test('aucune mutation des entrées', () => {
  const tokens = deepFreeze([{ col: 2, row: 2, size: 2 }]);
  const blocks = deepFreeze([{ col: 0, row: 0 }, { col: 0, row: 0 }]);
  const g = deepFreeze({ cols: 6, rows: 5 });
  const p = deepFreeze({ col: 4, row: 0 });
  assert.doesNotThrow(() => { canPlace(p, g, tokens, blocks); obstacleWalls(blocks); trainingCell(deepFreeze({ x: 1, y: 1 }), stage(0, 0, 1), 40); });
  assert.deepEqual(blocks, [{ col: 0, row: 0 }, { col: 0, row: 0 }]);
});
