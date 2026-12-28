import test from 'node:test';
import assert from 'node:assert/strict';
import {expectedImpact, simulateTurns} from '../assets/js/shared/build-lab.js';
import {actionSupplies} from '../assets/js/features/vtt/vtt-action-cost.js';

const target = {ca:12,attack:1,damage:12};
const pc = {pv:20,pm:5,ca:12,reduction:2,gold:10};
const sword = {id:'w',dice:'1d6',bonus:1,fixed:3};
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-8, a+' ≠ '+b);
test('3 tours contre la même CA : le dé critique est doublé, pas les bonus', () => {
  const result = simulateTurns(pc,[sword,sword,sword],target);
  const first = result.turns[0];
  near(first.hit,.5);
  near(first.crit,.05);
  near(first.critical,10);
  near(result.damage,3*(.45*6.5+.05*10));
  near(result.taken,15);
  near(result.live,.5);
  near(expectedImpact({...sword,chance:true},target).critical,12.5);
  near(expectedImpact(sword,{...target,mode:'adv'}).hit,.75);
  near(expectedImpact(sword,{...target,mode:'dis'}).crit,.0025);
  assert.equal(expectedImpact({...sword,dice:'selon les PV'},target),null);
});

test('budget du build, recharge et composants sont partagés entre les tours mais la fiche reste intacte', () => {
  const spell = {id:'s',dice:'2d4',heal:true,resource:'pm',cost:3, cooldown:2};
  const use = {id:'p',dice:'8',heal:true,auto:true,itemKey:'p',itemName:'Flacon',itemQty:2,ingredients:[0,1,2],required:true};
  const result = simulateTurns(pc,[spell,spell,spell],target);
  assert.equal(result.spent.pm,3);
  assert.equal(result.turns[1].reason,'En recharge');
  assert.equal(result.turns[2].reason,'PM insuffisants');
  assert.equal(pc.pm,5);
  const items = simulateTurns(pc,[use,use,sword],target);
  assert.equal(items.turns[1].reason,'Ingrédient manquant : Flacon (1/2)');
  assert.equal(items.heal,8);
  assert.equal(items.costs.get('p'),2);
  assert.equal(simulateTurns(pc,[{...spell,resource:'pv',cost:20,keepAlive:true}],target).spent.pv,0);
});

test('la garde ne se recharge pas fictivement et un sacrifice ne peut pas abattre le lanceur', () => {
  const parry = {id:'p',dice:'1d4',resource:'garde',cost:2};
  const result = simulateTurns({...pc,garde:3},[parry,parry,{...parry,resource:'pv',cost:20,keepAlive:true}],target);
  assert.equal(result.funds.garde,1);
  assert.equal(result.spent.garde,2);
  assert.equal(result.turns[1].reason,'Garde insuffisante');
  assert.equal(result.turns[2].reason,'Il faut conserver 1 PV');
  assert.equal(result.funds.pv,20);
});

test('un sort libre et un sort lié à la boutique ne peuvent pas dépenser deux fois le même exemplaire', () => {
  const inv = [{nom:'Plume',itemId:'pl'},{nom:'Plume',itemId:'pl'}];
  const spell = (itemId,cost = 0) => {
    const {ingredients} = actionSupplies(inv,{consumable:{itemId,nom:'Plume'}},new Set([0]));
    return {id:itemId || 'ancien',dice:'1d4',itemKey:itemId || 'Plume',itemName:'Plume',required:true,ingredients,cost,resource:'pm'};
  };
  const {turns,costs} = simulateTurns(pc,[spell('pl',8),spell(''),spell('pl')],target);
  assert.equal(turns[0].reason,'PM insuffisants');
  assert.ok(turns[1].mean);
  assert.equal(turns[2].reason,'Ingrédient manquant : Plume (0/1)');
  assert.deepEqual([...costs],[['Plume',1]]);
});
