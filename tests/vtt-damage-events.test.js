import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { effectRound, effectIsActive } from '../assets/js/features/vtt/vtt-effect-clock.js';
import { auraCondition, inAura } from '../assets/js/features/vtt/vtt-creature-uses.js';

const source = readFileSync(new URL('../assets/js/features/vtt/vtt.js', import.meta.url), 'utf8');
const parts = ['_vttEffectSave', '_vttTriggerConcentrationSave', '_vttBeastAoe'].map(name =>
  source.match(new RegExp('^(?:export )?((?:async )?function ' + name + '\\([\\s\\S]*?^\\})', 'm'))[1]);

function encounter({ hp = 21, refuse, hidden = false, dice = [16,3], effect = {} } = {}) {
  const concentration = { id:'focused', saveStat:'sagesse', saveDC:12, sortLabel:'Voile', concentrationSpell:true };
  const t = { id:'t', name:'Willow', visible:!hidden, type:'player', pageId:'p', hp, conditions:[concentration] };
  const owner = { id:'s', type:'enemy', pageId:'p' };
  const VS = { tokens:{ t:{ data:t }, s:{ data:owner } }, session:{ combat:{ active:true, round:4 } } };
  const logs = [], writes = [], removed = [], failures = new Set();
  const context = {
    VS, STATE:{}, _live:p=>({ displayName:p.name }), _vttLogTargetFields:() => ({}), serverTimestamp:() => null,
    _tokenCellGap:()=>1, _tokRef:id=>id, _STAT_SHORT:{ sagesse:'Sag' }, _tokenStatMod:()=>2,
    _characterForToken:()=>({}), getArmorSetData:()=>({modifiers:{saveBonus:{sagesse:1}}}),
    _savingThrowRollMode:(_t,stat)=>stat === 'sagesse' ? 'disadvantage' : 'normal',
    Math:Object.assign(Object.create(Math), { random() { assert.ok(dice.length); return (dice.shift() - 0.5) / 20; } }),
    _rollDiceDetailed:f=>({total:Number(f)}), _resolvedTokenHp:target=>({current:target.hp}),
    inAura, effectRound, effectIsActive, auraCondition, etatResistanceEntry:()=>null,
    CONDITION_BY_ID:{ focused:{}, slow:{label:'Ralenti'} },
    _vttConditionsBeforeStateApplication:async target=>target.conditions,
    _vttPatchTokenOptimistically:(id, patch)=>Object.assign(VS.tokens[id].data,patch),
    _vttBreakConcentrationEffects:async (_id, cond) => removed.push(cond.sortLabel),
    _publishCombatLog:async row=>logs.push(row),
    _setHp:async (target,n)=>{ if (refuse==='hp') throw Error('refus'); target.hp=n; },
    updateDoc:async (id,patch)=>{
      if (refuse==='state') throw Error('refus');
      writes.push(patch);
      VS.tokens[id].data = {...VS.tokens[id].data,...patch};
    },
    console:{ warn() { /* refus simulé */ } },
  };
  runInNewContext(parts.join('\n'), context);
  return { VS, logs, writes, removed, failures, dice,
    trigger:()=>context._vttBeastAoe(owner, {f:'4',rayon:1,...effect}, 4, {failures, note() { /* bilan */ }}) };
}

test('une aura déclenche une sauvegarde avec le mode d’armure et n’écrase pas la rupture en ajoutant son état', async () => {
  const {trigger, VS, logs, removed} = encounter({effect:{etat:'slow'}});
  await trigger();
  assert.equal(VS.tokens.t.data.hp, 17);
  assert.deepEqual(Array.from(VS.tokens.t.data.conditions, c=>c.id), ['slow']);
  assert.deepEqual(removed, ['Voile']);
  assert.equal(logs.length, 1);
  const save = logs[0];
  assert.deepEqual([...save.d20rolls], [16,3]);
  assert.equal(save.d20, 3);
  assert.equal(save.total, 6);
  assert.equal(save.passed, false);
  assert.equal(save.rollMode, 'disadvantage');
});

test('à 0 PV il n’y a pas de dé, et une cible masquée ne publie pas un résultat dans le journal', async () => {
  for (const hidden of [false,true]) {
    const {trigger, removed, logs} = encounter({hp:4,dice:[],hidden});
    await trigger();
    assert.deepEqual(removed,['Voile']);
    assert.equal(logs.length, hidden ? 0 : 1);
    if (!hidden) {
      assert.equal(logs[0].forcedBreak,true);
      assert.equal(logs[0].d20,null);
    }
  }
});

test('un refus ne produit ni fausse rupture ni retrait des invocations liées', async () => {
  for (const refuse of ['hp','state']) {
    const {trigger, failures, removed, logs, dice} = encounter({refuse});
    await trigger();
    assert.ok(failures.has('Willow'));
    assert.equal(removed.length,0);
    assert.equal(logs.length,0);
    if (refuse === 'hp') assert.equal(dice.length,2);
  }
});
