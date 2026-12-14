import test from 'node:test';
import assert from 'node:assert/strict';
import { actionResourceCosts, actionSupplies } from '../assets/js/features/vtt/vtt-action-cost.js';

test('le récapitulatif regroupe le sort et les techniques par réserve', () => {
  const technique = {resourceType:'pm', resourceCost:3};
  assert.deepEqual([...actionResourceCosts({pmCost:'2'}, [
    {resourceType:'garde',resourceCost:2},technique,technique,{resourceType:'none',resourceCost:5},
  ])], [['pm',8],['garde',2]]);
  assert.equal(actionResourceCosts({pmCost:15,costRes:'none'}).size,0);
  assert.deepEqual([...actionResourceCosts({pmCost:4,costRes:'pv'})],[['pv',4]]);
  assert.deepEqual([...actionResourceCosts({pmCost:1,costRes:'or'})],[['or',1]]);
});

const potion = {itemId:'123',nom:'Potion',consommable:true,actions:[{id:'soin'}]};
const opt = { _itemAction:{itemId:'123',itemNom:'Potion',consommable:true,actionId:'soin'} };

test('un objet déplacé est retrouvé par identité et par action, jamais par son ancien indice', () => {
  const inv = Object.freeze([{...potion,itemId:'other'}, {...potion,actions:[]}, {...potion,nom:'Élixir'},potion]);
  const plan = actionSupplies(inv,opt);
  assert.deepEqual(plan.stock,[2,3]);
  assert.deepEqual(plan.consume.map(c=>c.indices),[[2]]);
  assert.equal(actionSupplies(inv.slice(0,2),opt).stock.length,0);
});

test('la potion utilisée ne compte pas comme un second ingrédient', () => {
  const recipe = { ...opt, consumable:{nom:'Potion',itemId:'123',qty:2,required:true} };
  const partial = actionSupplies([potion,potion],recipe);
  assert.equal(partial.have,1);
  assert.equal(partial.need,2);
  assert.deepEqual(partial.consume.map(c=>c.indices),[[0]]);
  assert.deepEqual(actionSupplies([potion,potion,potion],recipe).consume.map(c=>c.indices),[[0],[1,2]]);
});

test('une composante facultative est ignorée si la quantité est insuffisante', () => {
  const recipe = { consumable:{nom:'Plume',itemId:'p',qty:2} };
  assert.deepEqual(actionSupplies([{nom:'Plume'}],recipe).consume,[]);
  const inv = [{nom:'Plume'},{nom:'Plume',itemId:'x'},{nom:'Plume rouge',itemId:'p'}];
  assert.deepEqual(actionSupplies(inv,recipe).consume[0].indices,[0,2]);
});
