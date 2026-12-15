import test from 'node:test';
import assert from 'node:assert/strict';
import { equippedBuildNames, syncInventoryLoadouts } from '../assets/js/shared/equipment-utils.js';

import {
  atelierApplyBuild,
  atelierOwnedSlots,
  atelierEquipPlan,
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


const right = 'Main principale', left = 'Main secondaire';
const oneHand = (itemId, bonus = 0) => ({
  itemId, template:'arme', nom:itemId, mains:'1 main', degats:'1d6', statBonuses:{ force:bonus },
});
function wearing(inventaire) {
  return {
    equipement:{ [right]:{ ...inventaire[0],sourceInvIndex:0 }, [left]:{ ...inventaire[1],sourceInvIndex:1 } },
    inventaire, activeBuildId:'été', builds:[{ id:'été', name:'Été' },{id:'piste',name:'Piste'}],
    or:100, pvActuels:4, pmActuels:3,
  };
}

test('essayage : une permutation équipe les deux bons exemplaires sans modifier le personnage', () => {
  const c = wearing([oneHand('A'),oneHand('B',3)]);
  const initial = structuredClone(c);
  const plan = atelierEquipPlan(c, { [right]:'A',[left]:'B' }, { [right]:'B',[left]:'A' });
  assert.equal(plan.error, undefined);
  assert.equal(plan.changes.length, 2);
  assert.equal(plan.equipement[left].sourceInvIndex, 0);
  assert.equal(plan.equipement[right].sourceInvIndex, 1);
  assert.deepEqual(c,initial);
});

test('essayage : équipement à deux mains et rangement de la pièce secondaire sont indissociables', () => {
  const c = wearing([oneHand('A'),oneHand('B'),{...oneHand('C'),mains:'2 mains'}]);
  const equipped = { [right]:'A',[left]:'B' };
  const effective = { [right]:'C',[left]:null };
  const plan = atelierEquipPlan(c, equipped, effective);
  assert.equal(plan.changes.length, 2);
  assert.equal(plan.equipement[right].sourceInvIndex, 2);
  assert.ok(!(left in plan.equipement));
  assert.equal(c.inventaire.length, 3);
  assert.ok(atelierEquipPlan(c, equipped, { [right]:'A',[left]:'C' }).error);
  assert.ok(atelierEquipPlan(c, equipped, { [right]:'C',[left]:'B' }).error);
});

test('essayage : ni article fictif, ni copie d’un exemplaire, ni remplacement d’une pièce manuelle', () => {
  const c = wearing([oneHand('A'),oneHand('B')]);
  const equipped = { [right]:'A',[left]:'B' };
  const duplicate = { [right]:'B',[left]:'B' };
  for (const goal of [duplicate, { [right]:'C',[left]:null }, { ...equipped, K:'B' }, { ...equipped, Torse:'A', [right]:null }]) {
    const plan = atelierEquipPlan(c, equipped, goal);
    assert.ok(plan.error);
    assert.equal(plan.equipement,undefined);
  }
  c.equipement.Tête = { nom:'Pièce historique' };
  assert.match(atelierEquipPlan(c, {...equipped,Tête:'@equip:Tête'}, {...equipped,Tête:null}).error,/sac/);
});

test('essayage : un exemplaire déjà porté conserve ses améliorations, même avec un ancien index', () => {
  const c = wearing([oneHand('A'),oneHand('B',3),oneHand('B')]);
  c.equipement[left].sourceInvIndex = 99;
  const plan = atelierEquipPlan(c,{ [right]:'A',[left]:'B' },{ [right]:'B',[left]:'B' });
  assert.equal(plan.equipement[left].sourceInvIndex,1);
  assert.equal(plan.equipement[right].sourceInvIndex,2);
  assert.equal(c.equipement[left].sourceInvIndex,99);
  assert.ok(!JSON.stringify(plan.equipement).includes('data:image/'));
});

test('boutique : céder un exemplaire commun à deux builds conserve le second exemplaire et les pièces manuelles', () => {
  const c = wearing([oneHand('A',1), oneHand('A',3)]);
  const manual = { nom:'A', sourceInvIndex:null, effet:'Manuel' };
  c.builds[1].equipement = { [left]:c.equipement[right], [right]:c.equipement[left], Torse:manual };
  assert.deepEqual(equippedBuildNames(c,0), ['Été','Piste']);
  const initial = structuredClone(c);
  const updated = syncInventoryLoadouts(c,[0]);
  assert.equal(updated.equipement[left].sourceInvIndex,0);
  assert.equal(updated.equipement[right],undefined);
  assert.equal(updated.builds[1].equipement[left],undefined);
  assert.equal(updated.builds[1].equipement[right].sourceInvIndex,0);
  assert.equal(updated.builds[1].statsBonus.force,3);
  assert.deepEqual(updated.builds[1].equipement.Torse,manual);
  assert.deepEqual(c,initial);
});
