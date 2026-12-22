import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createImpactWriter } from '../assets/js/features/vtt/vtt-patch-batcher.js';
import { effectRound } from '../assets/js/features/vtt/vtt-effect-clock.js';
import { enchantmentType } from '../assets/js/features/vtt/vtt-attack-rules.js';
import { mergeConditionLibrary } from '../assets/js/shared/conditions.js';
import { canExtendCondition, enchantCritical, enchantmentDuration } from '../assets/js/shared/rune-states.js';

const source = readFileSync(new URL('../assets/js/features/vtt/vtt-spell-effects.js',import.meta.url),'utf8')
  .match(/^export (async function _vttApplyEnchantBuffs\([\s\S]*?^\})/m)[1];
const scale = readFileSync(new URL('../assets/js/features/vtt/vtt-effective.js',import.meta.url),'utf8')
  .match(/^export (function _scaledEnchantConditionFields\([\s\S]*?^\})/m)[1];

for (const refused of [false,true]) {
  test('Armure enchantée : ' + (refused ? 'un refus préserve la concentration' : 'Rage ne coupe la concentration qu’après paiement'), async () => {
    const prior = {id:'focused',source:'Brume',concentrationSpell:true};
    const other = {id:'swift',source:'Vent'};
    const target = {name:'Katara',conditions:[prior,other]};
    const writes = [], events = [];
    const context = {
      VS:{tokens:{c:{data:target}},session:{combat:{active:true,round:4}},damageTypes:[]},
      CONDITION_BY_ID:{rage:mergeConditionLibrary().find(s => s.id === 'rage')},
      etatResistanceEntry:()=>null,
      _buffShared:()=>({}), _tokRef:path=>({path}), _live:t=>t, updateDoc:()=>assert.fail(),
      _vttPatchTokenOptimistically:(id,patch)=>Object.assign(target,patch),
      _vttBreakConcentrationEffects:async (id,cond)=>events.push(cond.source),
      enchantmentType,effectRound,enchantmentDuration,canExtendCondition,enchantCritical,showNotif:()=>{},console,
    };
    runInNewContext(scale + '\n' + source,context);
    const writer = createImpactWriter(()=>({
      update:(ref,patch)=>writes.push([ref.path,patch]),
      commit:async ()=>{
        events.push('commit');
        if (refused) throw new Error('refus');
      },
    }));
    const result = Promise.all([
      writer({path:'caster'},{pm:47}),
      writer({path:'c'},{buffs:[{type:'ca',value:2}]}),
      context._vttApplyEnchantBuffs('caster',['c'],{
        label:'Rempart de rage',weave:{effect:'guardEnchant',runes:['Protection','Enchantement','Enchantement']},
        enchantedSupport:true,mods:{enchantEtatIds:['rage']},
      },writer),
    ]);
    if (refused) {
      await assert.rejects(result,/refus/);
      assert.deepEqual(events,['commit']);
      assert.deepEqual(target.conditions,[prior,other]);
    } else {
      await result;
      assert.deepEqual(events,['commit','Brume']);
      assert.equal(target.conditions[0],other);
      assert.equal(target.conditions[1].id,'rage');
      assert.equal(target.conditions[1].expiresAtRound,5);
      assert.equal(target.conditions[1].dmgDealtBonusFormula,undefined);
    }
    assert.equal(writes.length,2);
    assert.equal(writes[1][1].buffs[0].value,2);
    assert.equal(writes[1][1].conditions[1].id,'rage');
  });
}

test('Un porteur immunisé ne perd pas sa concentration et ne reçoit pas Rage', async () => {
  const prior = {id:'focused',source:'Brume',concentrationSpell:true};
  const target = {name:'Katara',conditions:[prior]};
  const ctx = {
    VS:{tokens:{c:{data:target}},session:{combat:{active:true,round:4}},damageTypes:[]},
    CONDITION_BY_ID:{rage:mergeConditionLibrary().find(s => s.id === 'rage')},
    _buffShared:()=>({}),etatResistanceEntry:()=>({k:'imm'}),effectRound,enchantmentType,
    _vttPatchTokenOptimistically:assert.fail,updateDoc:assert.fail,
    _vttBreakConcentrationEffects:assert.fail,showNotif:()=>{},
  };
  runInNewContext(source,ctx);
  assert.equal(await ctx._vttApplyEnchantBuffs('caster',['c'],{label:'Furie',mods:{enchantEtatIds:['rage']}}),false);
  assert.deepEqual(target.conditions,[prior]);
});
