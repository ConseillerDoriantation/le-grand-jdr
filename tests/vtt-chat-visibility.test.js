import test from 'node:test';
import assert from 'node:assert/strict';
import { isMyTableRoll, combatTargetResourceVisibility, trackedCombatResourceValues, visibleCombatDamage } from '../assets/js/features/vtt/vtt-chat-visibility.js';

test('mes jets suivent le lanceur, jamais le nom ni le propriétaire du personnage délégué', () => {
  for (const type of ['roll','dice-free','attack','attack-multi','cast','affliction-cast','craft']) {
    const log = { type, authorId:'alice', characterId:'c1', ownerUid:'bob', authorName:'Bob' };
    assert.equal(isMyTableRoll(log, 'alice'), true);
    assert.equal(isMyTableRoll(log, 'bob'), false);
  }
  for (const type of ['chat','save','concentration-save','dot-tick']) {
    assert.equal(isMyTableRoll({ type, authorId:'alice' }, 'alice'), false);
  }
  assert.equal(isMyTableRoll({ type:'roll' }, undefined), false);
  assert.equal(isMyTableRoll({ type:'roll', authorId:null }, null), false);
});

test('le MJ et le contrôleur voient les ressources exactes', () => {
  assert.equal(combatTargetResourceVisibility({ isAdmin: true }), 'exact');
  assert.equal(combatTargetResourceVisibility({ token: { type: 'player' }, canControl: true }), 'exact');
});

test('un personnage allié connu conserve ses ressources lisibles', () => {
  assert.equal(combatTargetResourceVisibility({
    target: { characterId: 'character-1' },
    token: { type: 'player' },
  }), 'exact');
});

test('un ennemi utilise seulement l estimation personnelle', () => {
  assert.equal(combatTargetResourceVisibility({
    target: { beastId: 'beast-1' },
    token: { type: 'enemy' },
  }), 'estimate');
});

test('un ennemi reste masqué même si son token est contrôlable', () => {
  assert.equal(combatTargetResourceVisibility({
    target: { beastId: 'beast-1' },
    token: { type: 'enemy', beastId: 'beast-1' },
    canControl: true,
  }), 'estimate');
});

test('un ancien token lié au bestiaire reste masqué même sans type enemy', () => {
  assert.equal(combatTargetResourceVisibility({
    target: { beastId: 'beast-1' },
    token: { type: 'npc', beastId: 'beast-1' },
  }), 'estimate');
});

test('un ancien PNJ hostile non contrôlé ne révèle aucune valeur', () => {
  assert.equal(combatTargetResourceVisibility({
    target: { npcId: 'npc-1' },
    token: { type: 'npc' },
  }), 'hidden');
});

test('sans estimation joueur, les PV restent entièrement inconnus', () => {
  assert.deepEqual(trackedCombatResourceValues({
    tracker: {},
    token: { hp: 99999, pvCombatHp: 99999 },
  }), { current:null, max:null });
});

test('un compteur réel ne peut jamais dépasser l estimation du joueur', () => {
  assert.deepEqual(trackedCombatResourceValues({
    tracker: { pvActuel: 20 },
    token: { hp: 99999, pvCombatHp: 99999 },
    estimateCurrent: 99999,
  }), { current:20, max:20 });
});

test('le suivi estimé connu reste affichable sans utiliser les PV réels', () => {
  assert.deepEqual(trackedCombatResourceValues({
    tracker: { pvActuel: 20 },
    token: { hp: 99999, pvCombatHp: 99999 },
    estimateCurrent: 7,
  }), { current:7, max:20 });
});

test('un ancien compteur sans provenance est ignoré même sous le maximum estimé', () => {
  assert.deepEqual(trackedCombatResourceValues({
    tracker: { pvActuel: 20 },
    token: { hp: 13, pvCombatHp: 13 },
  }), { current:20, max:20 });
});

test('le MJ voit les PV réellement retirés par une attaque de zone', () => {
  assert.equal(visibleCombatDamage({
    isAdmin: true,
    target: { beastId:'beast-1', dmgTotal:9, dmgApplied:1 },
    token: { type:'enemy', beastId:'beast-1' },
  }), 1);
  assert.equal(visibleCombatDamage({
    isAdmin: true,
    target: { beastId:'beast-1', dmgTotal:9, dmgApplied:9 },
    token: { type:'enemy', beastId:'beast-1' },
  }), 9);
});

test('un joueur conserve le résultat public sans apprendre les vrais PV ennemis', () => {
  assert.equal(visibleCombatDamage({
    target: { beastId:'beast-1', dmgTotal:9, dmgApplied:1 },
    token: { type:'enemy', beastId:'beast-1' },
  }), 9);
});

test('les anciens journaux et les absorptions conservent leur valeur publique', () => {
  assert.equal(visibleCombatDamage({ isAdmin:true, target:{ dmgTotal:9 } }), 9);
  assert.equal(visibleCombatDamage({ isAdmin:true, target:{ dmgTotal:-4, dmgApplied:0 } }), -4);
});
