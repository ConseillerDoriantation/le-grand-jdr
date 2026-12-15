import test from 'node:test';
import assert from 'node:assert/strict';
import { isExtra, combatWithoutTokens } from '../assets/js/features/vtt/vtt-extras.js';

test('Placer : la corbeille des figurants distingue les fiches durables et les invocations', () => {
  const pion = {improvised:true,type:'npc',pageId:null};
  assert.ok(isExtra(pion));
  assert.ok(isExtra({...pion,type:'enemy',pageId:'carte'}));
  for (const patch of [{type:'player'},{npcId:'éclaireur'},{beastId:'ours'},{characterId:'lou'},
    {summonKind:'spirit'},{summonOwnerId:'alice'},{improvised:false}]) assert.equal(isExtra({...pion,...patch}),false);
  assert.equal(isExtra(null),false);
});

test('Placer : retrait ciblé dans plusieurs scènes, pas de réinitialisation du tour d’un tiers', () => {
  const combat = {active:true,turnOrders:{a:['joueur','r1','r2'], b:['r1','ours'], c:['r3']}, activeTokenId:'joueur'};
  const changes = combatWithoutTokens(combat,['r1','r2'],'instant');
  assert.deepEqual(changes,{turnOrders:{a:['joueur'], b:['ours']}});
  assert.equal(combatWithoutTokens(combat,['r4'],'instant'),null);
  const own = combatWithoutTokens(combat,['joueur'],'instant');
  assert.equal(own.activeTokenId,null);
  assert.equal(own.turnStartedAt,'instant');
  assert.deepEqual(own.turnOrders,{a:['r1','r2']});
  assert.equal(combat.turnOrders.a.length,3);
  assert.equal(combat.activeTokenId,'joueur');
});
