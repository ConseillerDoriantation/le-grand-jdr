import test from 'node:test';
import assert from 'node:assert/strict';
import { allotFairLoot, drawCreatureLoot, lootChancePercent, rollLootFormula } from '../assets/js/shared/loot-draw.js';

test('Aperçu de butin : mêmes bornes que la table, sans jet et sans modifier la créature', t => {
  t.mock.method(Math, 'random', () => { throw Error('jet pendant un aperçu'); });
  for (const [value, lo, hi] of [['1d6+3',4,9],['2d8-6',0,10],['7-2',2,7],['20',20,20],['',0,0]]) {
    assert.equal(rollLootFormula(value, { minimum:true }),lo);
    assert.equal(rollLootFormula(value, { maximum:true }),hi);
  }
  assert.deepEqual([undefined, 0, '0%', '15', '42%', '150%', '-7'].map(lootChancePercent),[100,0,0,15,42,100,0]);
});

test('Tout : or et quantités minimums par créature, même sans objets et sans jet caché', t => {
  t.mock.method(Math, 'random', () => { throw Error('jet inattendu'); });
  const all = { draw:false, count:2 };
  assert.deepEqual(drawCreatureLoot({ or:'23' }, all), { items:[], gold:46 });
  assert.deepEqual(drawCreatureLoot({
    or:'1d6+3', butins:[{ itemId:'A', nom:'Perle', quantite:'7-2', chance:'5%' },
      { itemId:'A', nom:'Perle', quantite:'2d4+1' }],
  }, all), { items:[{ itemId:'A', nom:'Perle', qty:10 }], gold:8 });
});

test('Tirer : chaque créature a sa chance, sa quantité et sa propre bourse', t => {
  const values = [0.2, 0.6, 0, 0.7, 0.99];
  t.mock.method(Math, 'random', () => values.shift());
  const group = { or:'1d6', butins:[{ itemId:'a', nom:'Rune', quantite:'1-5', chance:'50%' }] };
  assert.deepEqual(drawCreatureLoot(group, { count:2 }), { items:[{ itemId:'a', nom:'Rune', qty:4 }], gold:7 });
  assert.deepEqual(drawCreatureLoot(group, { count:0 }), { items:[], gold:0 });
  assert.equal(values.length, 0);
});

test('Partage équitable : priorité de la première demande au dernier tour, plafonds et surplus', () => {
  const requests = [['a',{ qty:1 }], ['b',{ qty:7 }], ['c',{ qty:4 }], ['d',{ qty:0 }]];
  assert.deepEqual(allotFairLoot(requests, 8), { a:1, b:4, c:3, d:0 });
  assert.deepEqual(allotFairLoot(requests, 99), { a:1, b:7, c:4, d:0 });
  assert.deepEqual(allotFairLoot([['a',{ qty:1e10 }],['b',{ qty:1e10 }]], 1e10 + 1), { a:5e9+1, b:5e9 });
});
