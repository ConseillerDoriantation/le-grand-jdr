import test from 'node:test';
import assert from 'node:assert/strict';
import { manualPlacement, orderParty, planTablePlacement, suggestParty } from '../assets/js/features/vtt/vtt-placement.js';

test('Placer : l’empreinte au survol et au lâcher reste dans la scène, sans sauter de ligne', () => {
  const page = {cols:15, rows:9};
  const dims = {w:3,h:2};
  assert.deepEqual(manualPlacement(page,dims,{col:14,row:4}), {col:12,row:4});
  assert.deepEqual(manualPlacement(page,dims,{col:6,row:8}), {col:6,row:7});
  assert.deepEqual(manualPlacement(page,dims,{col:14,row:8}), {col:12,row:7});
  assert.deepEqual(manualPlacement(page,{}, {col:0,row:0}), {col:0,row:0});
  assert.equal(manualPlacement(page,dims,{col:-1,row:4}), null);
  assert.equal(manualPlacement(page,dims,{col:15,row:4}), null);
  assert.equal(manualPlacement(page,dims,{col:7,row:9}), null);
  assert.equal(manualPlacement(page,{w:16},{col:6,row:4}), null);
});

test('Amener : après un retour, mêmes personnages aux mêmes lignes, les comptes ambigus en tête', () => {
  const rows = [
    {id:'g', ownerId:'a', player:'Léa', name:'Gunnar'},
    {id:'a', ownerId:'a', player:'Léa', name:'Aelyra'},
    {id:'k', ownerId:'b', player:'Alex', name:'Katara'},
  ];
  for (const list of [rows, [...rows].reverse()]) {
    assert.deepEqual(orderParty(list,['k']).map(t => t.id), ['a','g','k']);
  }
});

test('Amener ne choisit pas deux personnages du même compte, ni un remplaçant si le PJ est déjà là', () => {
  const a = { id:'a', ownerId:'lou', pageId:null }, b = { id:'b', ownerId:'lou', pageId:'port' };
  const c = { id:'c', ownerId:'mei', pageId:null }, d = { id:'d', ownerId:'mei', pageId:'port' };
  assert.deepEqual(suggestParty([a,b,c], [], 'port'), ['b','c']);
  assert.deepEqual(suggestParty([a,b,c], [d], 'port'), ['b']);
  assert.deepEqual(suggestParty([a,b,c], [], null), ['c']);
  assert.deepEqual(suggestParty([a,b,c,{ ...b, id:'e' }], [], 'port'), ['c']);
});

test('la réserve respecte les grandes empreintes, les bords et les pions cachés', () => {
  const page = { cols:4, rows:3 };
  const occupied = [{ col:2, row:1, w:2, h:2, visible:false }];
  const pieces = [{}, { w:2, h:2 }, {}];
  const cells = planTablePlacement(page, occupied, pieces, { col:4, row:2 });
  assert.equal(cells.length, 3);
  const taken = new Set(['2:1','3:1','2:2','3:2']);
  for (const [i,{ col,row }] of cells.entries()) {
    const {w=1,h=1} = pieces[i];
    for (let x=col; x<col+w; x++) for (let y=row; y<row+h; y++) {
      assert.ok(x>=0 && x<page.cols && y>=0 && y<page.rows);
      assert.equal(taken.has(`${x}:${y}`), false);
      taken.add(`${x}:${y}`);
    }
  }
  assert.equal(taken.size, 10);
  assert.deepEqual(pieces, [{}, { w:2, h:2 }, {}]);
});

test('pas de placement partiel ni de repli sur la case occupée', () => {
  const page = { cols:2, rows:2 };
  assert.deepEqual(planTablePlacement(page, [], [{}, { w:2, h:2 }]), []);
  assert.deepEqual(planTablePlacement(page, [{ col:1, row:0 }], [{ w:2, h:2 }]), []);
  assert.deepEqual(planTablePlacement(page, [], [{ w:3, h:1 }]), []);
  assert.deepEqual(planTablePlacement(null, [], [{}]), []);
});

test('un placement centré sans collision peut utiliser chaque case du plateau', () => {
  for (const [cols,rows] of [[1,1],[9,1],[1,8],[6,7],[9,4]]) {
    const pieces = Array.from({ length:cols*rows }, () => ({}));
    const cells = planTablePlacement({cols,rows}, [], pieces);
    assert.deepEqual(cells[0], {col:Math.floor(cols/2),row:Math.floor(rows/2)});
    assert.equal(new Set(cells.map(p => p.col + ':' + p.row)).size, cols*rows);
    assert.ok(cells.every(p => p.col >= 0 && p.col < cols && p.row >= 0 && p.row < rows));
  }
});
