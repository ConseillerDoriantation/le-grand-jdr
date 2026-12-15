import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { linkedSpellResults } from '../assets/js/features/vtt/vtt-action-effects.js';
import { addStatsIncrement, buildStatsPatch, createStatsPending } from '../assets/js/shared/stats-pending.js';

const chat = readFileSync(new URL('../assets/js/features/vtt/vtt-chat.js',import.meta.url),'utf8');
const stats = readFileSync(new URL('../assets/js/shared/stats.js',import.meta.url),'utf8');

// Exécuter le vrai cycle d'écriture du journal sans importer le VTT ni Firebase.
function resolveSpell({ reject = false } = {}) {
  const local = new Map(), writes = [], errors = [], saves = [];
  let id = 0;
  const ctx = {
    VS: { tokens:{}, session:{ combat:{round:3}, live:true, statsSessionKey:'s1' } },
    db:{}, doc:()=>({id:String(++id)}), _logCol:()=>({}),
    _settledUndo:snap=>snap,
    _vttShowOptimisticCombatLog:(id,payload)=>local.set(id,payload),
    _vttDiscardOptimisticCombatLog:id=>local.delete(id),
    showNotif:msg=>errors.push(msg), statsRollContext:()=>({key:'s1'}),
    recordSavingThrow:(log,c)=>saves.push([log.type,c.key]),
    writeBatch:()=>{
      const batch = [];
      return {
        set:(ref,payload)=>batch.push({id:ref.id,...payload}),
        commit:async()=>{
          if (reject) throw new Error('test');
          writes.push(batch);
        },
      };
    },
  };
  runInNewContext(chat.slice(chat.indexOf('function _prepareTableLog'),chat.indexOf('// Fermer le VTT ou rafraîchir')).replaceAll('export ',''),ctx);
  const journal = ctx.createSpellJournal();
  journal.add({type:'affliction-cast',authorId:'j',statsActionId:'a',undo:{tokens:{t:{hp:30}}}});
  journal.add({type:'save',authorId:'j',effectOf:'a',tokenId:'t'});
  journal.add({type:'dot-tick',authorId:'j',effectOf:'a',tokenId:'t',immediate:true,newHp:27});
  return {journal, local, writes, errors, saves};
}

test('affliction : afficher tout de suite et publier ensemble le sort, la sauvegarde et le premier dégât', async () => {
  const {journal, local, writes, errors, saves} = resolveSpell();
  assert.equal(local.size,3);
  assert.equal(writes.length,0);
  assert.equal(saves.length,0);
  await journal.commit();
  await journal.commit();
  assert.equal(writes.length,1);
  const [lines] = writes;
  assert.deepEqual(lines.map(m=>m.spellLine),[0,1,2]);
  assert.equal(lines[0].spellResultCount,2);
  assert.equal(linkedSpellResults(lines[0],lines).length,2);
  assert.ok(lines.every(m=>m.round === 3 && m.statsSessionKey === 's1'));
  assert.deepEqual(saves,[['save','s1']]);
  assert.deepEqual(errors,[]);
});

test('lot refusé : retirer les trois lignes locales, prévenir sans créer de fausse sauvegarde', async () => {
  const {journal, local, writes, errors, saves} = resolveSpell({reject:true});
  await journal.commit();
  assert.equal(local.size,0);
  assert.equal(writes.length,0);
  assert.equal(saves.length,0);
  assert.equal(errors.length,1);
});

test('régénération annulée : retirer le soin de la séance du lancer, même après changement de séance', () => {
  let key = 's1';
  const ctx = { _statsBucket:()=>({field:'bySession',key}) };
  const src = stats.slice(stats.indexOf('export function healStatsDelta('),stats.indexOf('export function bumpHeal('));
  runInNewContext(src.replace('export ',''),ctx);
  const pending = createStatsPending();
  const heal = structuredClone(ctx.healStatsDelta('c','Alma',2));
  addStatsIncrement(pending,heal);
  key = 's2';
  addStatsIncrement(pending,heal,-1);
  const result = buildStatsPatch(pending).chars.c;
  assert.equal(result.combat.heal,0);
  assert.equal(result.bySession.s1.combat.heal,0);
  assert.equal(result.bySession.s2,undefined);
  assert.equal(ctx.healStatsDelta('c','Alma',0),null);
});
