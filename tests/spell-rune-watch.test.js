import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathRunes, runeWeave } from '../assets/js/shared/rune-forge.js';
import { prepareRuneSeal } from '../assets/js/shared/rune-pulses.js';
import { observeRune } from '../assets/js/features/vtt/vtt-rune-watch.js';

const caster = {id:'c', hp:16, max:16, col:0, row:0, ally:true, states:[]};
const ally = {...caster, id:'a',hp:11,col:2};
const enemy = {...caster,id:'e',ally:false,col:3,hp:6};
const distance = (a,b) => Math.abs(a.col-b.col)+Math.abs(a.row-b.row);
function watch(effect,trigger) {
  const seal = prepareRuneSeal(runeWeave({effect,trigger,runes:pathRunes(effect)}),{
    id:'s', casterId:'c',targetId:'a',round:2,now:300,origin:caster,
  });
  let memory;
  return (unit = ally, messages = [], round = 2) => {
    memory = observeRune(memory,seal,[unit,caster,enemy],{distance,round,messages,now:500});
    return memory;
  };
}
const roll = {id:'evt',type:'attack',hitD20:19,isCrit:true,hit:true,sourceTokenId:'a',defenderTokenId:'e'};
test('Pas de réaction sur le chargement, le retour arrière, un jet libre ou les critiques annulés', () => {
  const see = watch('rescue','critical');
  assert.equal(see(ally,[roll]).plan,null);
  assert.equal(see(ally,[roll,{...roll,id:'2',type:'dice-free'}]).plan,null);
  assert.equal(see(ally,[{...roll,id:'3',isCrit:false,hitD20:20}]).plan,null);
  const event = {...roll,id:'4'};
  assert.equal(see(ally,[event]).plan.heal,'3d6+2');
  assert.equal(see(ally,[{...event,actionUndone:true}]).plan,null);
});
test('Blessure, seuil et fin de tour ne se réarment pas à chaque rendu', () => {
  const see = watch('rescue','threshold');
  const low = {...ally,hp:8};
  assert.equal(see().plan,null);
  const event = see(low);
  assert.deepEqual(event.plan.targets,['a']);
  event.event = null; // passer
  assert.equal(see({...low,hp:7}).plan,null);
  see(ally);
  assert.equal(see(low,[{id:'spell',runePulse:true,runeTargets:['a']}]).plan,null);
  const end = watch('rescue','end');
  end();
  assert.ok(end({...ally,finished:true}).plan);
  assert.equal(end(ally).plan,null);
  assert.ok(end(ally,[],3).plan);
});
test('Riposte : le lanceur du vrai coup, même en zone, et les dégâts réellement encaissés', () => {
  const see = watch('reprisal');
  const strike = {id:'z',type:'attack-multi',sourceTokenId:'e',targets:[
    {tokenId:'c',dmgApplied:25},{tokenId:'a',dmgTotal:23,dmgApplied:5},
  ]};
  see();
  const result = see(ally,[strike]);
  assert.equal(result.plan.damage,'2d6+2');
  assert.deepEqual(result.plan.targets,['e']);
  assert.equal(see(ally,[{...strike,shieldCancelled:true}]).plan,null);
});
