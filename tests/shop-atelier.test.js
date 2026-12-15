import test from 'node:test';
import assert from 'node:assert/strict';

import {
  atelierApplyBuild,
  atelierOwnedSlots,
  atelierCompactSlots,
  atelierGainScore,
  atelierNetCost,
  atelierMissingItems,
} from '../assets/js/shared/shop-atelier.js';

test('atelier : pas de copie des améliorations entre deux emplacements compatibles', () => {
  const ordinary = { itemId:'anneau' };
  const enhanced = { itemId:'anneau', upgrades:{ statBonus:{ sa:2 } } };
  const both = { droite:'anneau', gauche:'anneau' };
  const worn = new Map([['gauche', 0]]);
  const one = atelierOwnedSlots(both, [enhanced], worn);
  assert.equal(one.get('gauche'), enhanced);
  assert.equal(one.has('droite'), false);
  const two = atelierOwnedSlots(both, [enhanced, ordinary], worn);
  assert.equal(two.get('gauche'), enhanced);
  assert.equal(two.get('droite'), ordinary);
  const moved = atelierOwnedSlots({ droite:'anneau', gauche:null }, [enhanced, ordinary], worn);
  assert.equal(moved.get('droite'), enhanced);
});

test('atelier: les exemplaires portés ne sont ni rachetés ni comptés deux fois', () => {
  const worn = { gauche: 'bague', tête: '@equip:tête', torse: 'héritage' };
  const need = { ...worn, droite: 'bague', main: 'sceptre' };
  assert.deepEqual([...atelierMissingItems(need, new Map([['bague', 1]]), worn)], [['bague', 1], ['sceptre', 1]]);
  assert.deepEqual([...atelierMissingItems(need, new Map([['bague', 2]]), worn)], [['sceptre', 1]]);
  assert.equal(atelierMissingItems({ droite: 'bague' }, new Map(), worn).size, 0);
});

test('atelier: un build est stocké comme différence de l’équipement réel', () => {
  const equipped = { Tête: 'h1', Torse: 't1', Anneau: null };
  assert.deepEqual(
    atelierCompactSlots(equipped, { Tête: 'h1', Torse: 't2', Anneau: null, Bottes: 'b1' }),
    { Torse: 't2', Bottes: 'b1' },
  );
});

test('atelier: une arme à deux mains libère la main secondaire', () => {
  const loadout = atelierApplyBuild(
    { 'Main principale': 'w1', 'Main secondaire': 'shield' },
    { 'Main principale': 'greatsword' },
    { isTwoHanded: id => id === 'greatsword' },
  );
  assert.equal(loadout['Main secondaire'], null);
});

test('atelier: le score de gain respecte les pondérations du handoff', () => {
  assert.equal(atelierGainScore([
    { key: 'ca', delta: 1 },
    { key: 'pv', delta: 4 },
    { key: 'stat:dexterite', delta: 2 },
    { key: 'degats', delta: -1 },
  ]), 3.6);
});

test('atelier: le coût net applique la reprise seulement si demandée', () => {
  assert.deepEqual(atelierNetCost({ purchase: 100, resaleCredit: 35, resale: true }), { gross: 100, credit: 35, net: 65 });
  assert.deepEqual(atelierNetCost({ purchase: 100, resaleCredit: 35, resale: false }), { gross: 100, credit: 0, net: 100 });
});
