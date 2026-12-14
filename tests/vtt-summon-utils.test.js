import test from 'node:test';
import assert from 'node:assert/strict';

import { isTemporarySummonToken, reserveSummonTokens, resolveInvocationManaChange, summonCastStats } from '../assets/js/features/vtt/vtt-summon-utils.js';

test('une invocation ou sentinelle est temporaire, contrairement aux personnages et PNJ', () => {
  assert.equal(isTemporarySummonToken({ summonKind:'invocation' }), true);
  assert.equal(isTemporarySummonToken({ summonKind:'sentinelle' }), true);
  assert.equal(isTemporarySummonToken({ summonOwnerId:'caster-1' }), true);
  assert.equal(isTemporarySummonToken({ characterId:'char-1', type:'player' }), false);
  assert.equal(isTemporarySummonToken({ npcId:'npc-1', type:'npc' }), false);
});

test('le nettoyage cible seulement les summons sans scène', () => {
  const tokens = [
    { id:'blocked', summonKind:'invocation', pageId:null },
    { id:'active', summonKind:'invocation', pageId:'scene-1' },
    { id:'player', characterId:'char-1', pageId:null },
    { id:'npc', npcId:'npc-1' },
  ];
  assert.deepEqual(reserveSummonTokens(tokens).map(token => token.id), ['blocked']);
});

test('les PM restaurés d’une invocation sont bornés par sa réserve', () => {
  const invocation = { summonKind:'invocation', pmMax:12 };
  assert.deepEqual(resolveInvocationManaChange(invocation, 7), { value:7, max:12 });
  assert.deepEqual(resolveInvocationManaChange(invocation, 99), { value:12, max:12 });
  assert.deepEqual(resolveInvocationManaChange(invocation, -3), { value:0, max:12 });
});

test('un token sans réserve propre ne reçoit pas de PM d’invocation', () => {
  assert.equal(resolveInvocationManaChange({ summonKind:'invocation', pmMax:0 }, 4), null);
  assert.equal(resolveInvocationManaChange({ characterId:'char-1', pmMax:10 }, 4), null);
  assert.equal(resolveInvocationManaChange({ summonKind:'invocation', pmMax:10 }, 'invalide'), null);
});

test('le sélecteur et le pion appliquent les mêmes runes et gardent les PV persistants', () => {
  const def = { stats:{ pv:10, ca:11, attaque:'1d4', portee:4 }, currentHp:6 };
  const base = summonCastStats(def);
  const enhanced = summonCastStats(def,{ nbProt:2, nbP:1, nbCh:1, nbAmp:1 });
  assert.equal(enhanced.pv,base.pv + 10);
  assert.equal(enhanced.hp,6);
  assert.equal(enhanced.ca,base.ca + 4);
  assert.equal(enhanced.toucher,base.toucher + 2);
  assert.equal(enhanced.attaque,'2d4');
  assert.equal(enhanced.deplacement,base.deplacement + 3);
  assert.equal(enhanced.portee,4);
  assert.equal(summonCastStats({ ...def,currentHp:0 }).hp,0);
  assert.equal(summonCastStats({ ...def,currentHp:'err' }).hp,base.pv);
  assert.equal(summonCastStats({ ...def,currentHp:1000 }).hp,base.pv);
});
