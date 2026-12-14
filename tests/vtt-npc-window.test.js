import test from 'node:test';
import assert from 'node:assert/strict';
import { npcMatches, npcWindow, NPC_BLOCK } from '../assets/js/features/vtt/vtt-npc-window.js';

function directory() {
  const calls = [];
  const group = npcWindow({
    listen(ids, ready, fail) {
      const row = { ids, ready, fail, closed:false };
      calls.push(row);
      return () => { row.closed = true; };
    },
    fallback() { calls.push('all'); },
  });
  const list = Array.from({length:107}, (_,i) => ({id:'n'+i,nom:'Prénom '+String(i).padStart(3,'0')}));
  return {calls,group,list};
}

test('Distribution : nom, lieu et métier sans accents, avant découpage en lots', () => {
  const {group,calls,list} = directory();
  list[96].lieu = 'Cité haute';
  list[96].metier = 'Armurière';
  assert.ok(npcMatches(list[96],'HAUTE armuriere'));
  assert.ok(!npcMatches(list[96],'boulanger'));
  assert.deepEqual(group.show(list, 'cite 096'), {more:false,pending:true});
  assert.deepEqual(calls[0].ids,['n96']);
  calls[0].ready(new Set(['n96']));
  assert.deepEqual(group.show(list, '096'), {more:false,pending:false});
  assert.equal(calls.length,1);
});

test('Les pions ne sont demandés qu’une fois et jamais par lots de plus de 30', () => {
  const {group,calls,list} = directory();
  assert.deepEqual(group.show(list,''), {more:true,pending:true});
  assert.equal(calls[0].ids.length,NPC_BLOCK);
  group.show(list,'',80);
  group.show(list,'',107);
  for (const call of calls) {
    assert.ok(call.ids.length <= 30);
    call.ready(new Set(call.ids));
  }
  assert.deepEqual(group.show(list,'',107), {more:false,pending:false});
  const scope = calls.flatMap(c=>c.ids);
  assert.equal(scope.length,list.length);
  assert.equal(new Set(scope).size,107);
  group.stop();
  calls[0].fail();
  assert.ok(calls.every(c => c.closed));
  assert.equal(group.includes('n1'),false);
});

test('Fiche sans pion : un seul retour au contrôle complet, jamais de création sur une liste partielle', () => {
  const {group,calls,list} = directory();
  group.show(list,'',70);
  calls[1].ready(new Set());
  calls[0].ready(new Set());
  calls[2].fail();
  assert.ok(calls.slice(0,3).every(c => c.closed));
  assert.deepEqual(calls.slice(3),['all']);
});
