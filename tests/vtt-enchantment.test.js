import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activeEnchantment, attackEnchantment, attackPieceType, receivesOffensiveDamageBonus,
} from '../assets/js/features/vtt/vtt-attack-rules.js';
import { applyDamageTypeInteraction } from '../assets/js/shared/damage-profile.js';

const types = [{id:'physique',isMagic:false}, {id:'lumiere',isMagic:true},
  {id:'ombre',isMagic:true}, {id:'poison',isMagic:false}];
const states = { empowered:{id:'empowered'} };
const legacy = {type:'dmg_bonus',slot:'arme',element:'lumiere',startRound:4,totalDuration:2};
const active = (token, round) => activeEnchantment(token, round, types, states)?.id;

test('l’élément d’un bonus d’arme existant s’applique à chaque attaque, jusqu’au dernier tour inclus', () => {
  const token = {buffs:[legacy]};
  assert.equal(active(token, 4), 'lumiere');
  assert.equal(active(token, 5), 'lumiere');
  assert.equal(active(token, 6), undefined);
  assert.equal(active({}, 4), undefined);
  for (const element of ['physique', 'poison', 'lumiere-supprimee', null]) {
    assert.equal(active({buffs:[{...legacy,element}]}, 4), undefined);
  }
  assert.equal(active({buffs:[{...legacy,slot:'tete'}]}, 4), undefined);
  assert.equal(active({buffs:[{...legacy,type:'dot'}]}, 4), undefined);
});

test('la dernière infusion active l’emporte ; retrait et expiration rendent la précédente', () => {
  const state = {id:'empowered',enchantElement:'ombre',appliedAt:123,expiresAtRound:4};
  const token = {buffs:[legacy], conditions:[state]};
  assert.equal(active(token, 4), 'ombre');
  assert.equal(active(token, 5), 'lumiere');
  assert.equal(active({...token, conditions:[]}, 4), 'lumiere');
  assert.equal(active({...token, buffs:[{...legacy,appliedAt:456}]}, 4), 'lumiere');
  assert.equal(active({conditions:[{...state, id:'ancien'}]}, 4), undefined);
  assert.equal(active({conditions:[state]}, 5), undefined);
});

test('attaques de toute source, même bonus et réactions : conversion mais pas de dés gratuits', () => {
  const light = types[1];
  for (const id of ['weapon', 'weapon_secondary', 'beast_morsure', 'npc_attack', 'summon_attack']) {
    assert.equal(attackEnchantment({id}, light), light);
  }
  for (const actionType of ['bonus', 'reaction']) {
    const option = { sortIdx:0, actionType };
    assert.equal(attackEnchantment(option, light), light);
    assert.equal(receivesOffensiveDamageBonus(option), false);
  }
  for (const key of ['isHeal','isMana','isUtil','isRegen','isEnchant','isDeplacement','noDamage','isAffliction','isCaSort']) {
    assert.equal(attackEnchantment({sortIdx:0,[key]:true}, light), null);
  }
});

test('la résistance devient celle du nouvel élément, même pour les dégâts secondaires', () => {
  const option = {damageTypeId:'physique',enchantedElement:'lumiere'};
  for (const own of [null,'physique','ombre']) {
    const type = attackPieceType(option, own);
    assert.equal(type, 'lumiere');
    const target = {immunites:['physique'],faiblesses:['lumiere']};
    assert.equal(applyDamageTypeInteraction(15, type, target).dmgTotal, 30);
    assert.equal(applyDamageTypeInteraction(15, type, {absorptions:[type]}).dmgTotal, -15);
    assert.equal(applyDamageTypeInteraction(15, type, {resistances:[type]}).dmgTotal, 7);
    assert.equal(applyDamageTypeInteraction(15, type, {immunites:[type]}).dmgTotal, 0);
  }
  assert.equal(attackPieceType({damageTypeId:'physique'}, 'ombre'), 'ombre');
});
