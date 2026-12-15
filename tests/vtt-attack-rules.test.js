import test from 'node:test';
import assert from 'node:assert/strict';

import { classicImpact, attackRollHitsTarget, canTargetZoneToken, gridDistanceForRange, receivesOffensiveDamageBonus } from '../assets/js/features/vtt/vtt-attack-rules.js';

test('l’effet classique explicite ne dépend pas des anciens types ou du noyau', () => {
  const spell = { designMode:'classic', classicEffect:'damage', degats:'1d6' };
  assert.equal(classicImpact(spell), 'damage');
  assert.equal(classicImpact({ ...spell, types:['utilitaire'] }), 'damage');
  assert.equal(classicImpact({ ...spell, classicEffect:'heal', soin:'1d4+1', types:['offensif'] }), 'heal');
  assert.equal(classicImpact({ ...spell, degats:'   ' }), null);
  assert.equal(classicImpact({ ...spell, designMode:'runes' }), null);
  assert.equal(classicImpact({ ...spell, classicEffect:'utility' }), null);
});

test('Renforcé s’applique à l’attaque de base d’une invocation', () => {
  assert.equal(receivesOffensiveDamageBonus({ id:'summon_attack', actionType:'action' }), true);
});

test('les autres attaques directes et sorts offensifs gardent leur bonus', () => {
  assert.equal(receivesOffensiveDamageBonus({ id:'weapon' }), true);
  assert.equal(receivesOffensiveDamageBonus({ id:'npc_attack' }), true);
  assert.equal(receivesOffensiveDamageBonus({ id:'beast_0' }), true);
  assert.equal(receivesOffensiveDamageBonus({ id:'summon_action_0', sortIdx:'summon_x_0' }), true);
});

test('un bonus offensif ne se greffe pas sur une action bonus ou une réaction', () => {
  assert.equal(receivesOffensiveDamageBonus({ id:'summon_attack', actionType:'bonus' }), false);
  assert.equal(receivesOffensiveDamageBonus({ id:'summon_action_0', sortIdx:'summon_x_0', actionType:'reaction' }), false);
  assert.equal(receivesOffensiveDamageBonus({ id:'utility' }), false);
});

test('une explosion compare le jet commun à la CA individuelle de chaque cible', () => {
  assert.equal(attackRollHitsTarget({ hitTotal: 12, targetCA: 1 }), true);
  assert.equal(attackRollHitsTarget({ hitTotal: 12, targetCA: 20 }), false);
  assert.equal(attackRollHitsTarget({ hitTotal: 30, targetCA: 1, isFumble: true }), false);
  assert.equal(attackRollHitsTarget({ hitTotal: 1, targetCA: 20, autoHit: true }), true);
});

test('les soins et régénérations de PV peuvent cibler leur lanceur dans la zone', () => {
  const caster = { pageId: 'arena', visible: true, type: 'enemy' };
  const context = { isCaster: true, pageId: 'arena', isAdmin: true };
  assert.equal(canTargetZoneToken(caster, { isHeal: true, friendlyOnly: true }, context), true);
  assert.equal(canTargetZoneToken(caster, { isRegen: true }, context), true);
  assert.equal(canTargetZoneToken(caster, { hostileOnly: true }, context), false);
  assert.equal(canTargetZoneToken(caster, { isHeal: true, isMana: true }, context), false);
});

test('le ciblage de zone conserve la scène, la visibilité et les filtres des autres cibles', () => {
  const target = { pageId: 'arena', visible: true, type: 'enemy' };
  const context = { isCaster: false, pageId: 'arena', isAdmin: false };
  const heal = { isHeal: true, friendlyOnly: true };
  assert.equal(canTargetZoneToken(target, heal, context), false);
  assert.equal(canTargetZoneToken({ ...target, type: 'player' }, heal, context), true);
  assert.equal(canTargetZoneToken(target, { hostileOnly: true }, context), true);
  assert.equal(canTargetZoneToken({ ...target, visible: false }, {}, context), false);
  assert.equal(canTargetZoneToken({ ...target, pageId: 'other' }, heal, { ...context, isCaster: true }), false);
});

test('Le camp d’une zone se lit depuis la créature et non le MJ qui la contrôle', () => {
  const source = {type:'enemy',pageId:'s',visible:true};
  const context = {source,isCaster:false,isAdmin:true,pageId:'s'};
  const heal = {isHeal:true,friendlyOnly:true};
  assert.ok(canTargetZoneToken({...source},heal,context));
  assert.equal(canTargetZoneToken({...source},{hostileOnly:true},context),false);
  for (const type of ['player','npc']) {
    assert.equal(canTargetZoneToken({...source,type},heal,context),false);
    assert.ok(canTargetZoneToken({...source,type},{hostileOnly:true},context));
    assert.ok(canTargetZoneToken({...source,type},{},context));
  }
  assert.equal(canTargetZoneToken(source,{hostileOnly:true,isHeal:true},{...context,isCaster:true}),false);
});

test('une invocation à portée 1 accepte les huit cases adjacentes', () => {
  assert.equal(gridDistanceForRange(1, 1, 1), 1);
  assert.equal(gridDistanceForRange(-1, 1, 1), 1);
  assert.equal(gridDistanceForRange(2, 1, 1), 2);
});

test('les portées supérieures conservent la distance Manhattan', () => {
  assert.equal(gridDistanceForRange(1, 1, 2), 2);
  assert.equal(gridDistanceForRange(2, 1, 3), 3);
});

test('une zone ne révèle pas aux joueurs les pions masqués par le brouillard', () => {
  const token = {pageId:'a',visible:true};
  const context = {pageId:'a', isCaster:false, inSight:false};
  assert.equal(canTargetZoneToken(token,{},context),false);
  assert.equal(canTargetZoneToken(token,{}, {...context,isAdmin:true}),true);
});
