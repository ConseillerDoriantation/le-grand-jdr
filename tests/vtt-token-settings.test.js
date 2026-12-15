import test from 'node:test';
import assert from 'node:assert/strict';
import { manualTokenEffect, tokenOverridePatch } from '../assets/js/features/vtt/vtt-token-settings.js';
import { effectIsActive } from '../assets/js/features/vtt/vtt-effect-clock.js';
import { tokenDefense } from '../assets/js/features/vtt/vtt-defense.js';

const draft = { label:' Allègement ', type:'ca', duration:'2', bonus:'-2', formula:'1d4', effect:'caché' };

test('Effet manuel : le malus expire à la bonne échéance sans changer la fiche ni l’estimation', () => {
  const change = manualTokenEffect(draft,4);
  assert.equal(change.sortLabel, 'Allègement');
  assert.equal(change.expiresAtRound,5);
  assert.equal('formula' in change || 'effect' in change,false);
  const token = { buffs:[change] };
  assert.equal(tokenDefense(token,16,0,4,true,15).caBadge,'13');
  assert.equal(tokenDefense(token,16,0,5,false).caBadge,'14');
  assert.equal(tokenDefense(token,16,0,6,true,15).caBadge,'15');
});

test('Les champs masqués ne participent pas aux effets et le sens du mouvement est explicite', () => {
  for (const bonus of [2,-2]) {
    const slow = manualTokenEffect({...draft,type:'move_debuff',bonus,duration:''},3);
    assert.equal(slow.bonus,-2);
    assert.equal(slow.expiresAtRound,null);
    assert.equal(effectIsActive(slow,25),true);
    assert.equal(manualTokenEffect({...draft,type:'move_bonus',bonus},3).bonus,2);
  }
  const dot = manualTokenEffect({...draft,type:'dot',label:'',duration:'0'},3);
  assert.equal(dot.totalDuration,null);
  assert.equal(dot.formula,'1d4');
  assert.equal(dot.sortLabel,'Dégâts par tour');
  assert.equal('bonus' in dot,false);
});

test('Modifier la CA ne déplace jamais le pion et ne remplace ni sa formule ni les changements d’un autre MJ', () => {
  const values = {attack:null, defense:null, imageUrl:null, visible:true, tokenW:null, tokenH:null};
  const current = {attack:'3d6', visible:false, imageUrl:'autre', col:9, row:8};
  const patch = extra => tokenOverridePatch(values,{...values,...extra},current,{cols:10,rows:10},{});
  assert.deepEqual(patch({defense:13}),{defense:13});
  assert.deepEqual(patch({}),{});
  assert.deepEqual(patch({tokenW:2,tokenH:4}),{tokenW:2,tokenH:4,col:8,row:6});
});
