import test from 'node:test';
import assert from 'node:assert/strict';
import { castPresentation, actionCosts, tableRollPreview, rollDistinction } from '../assets/js/features/vtt/vtt-chat-result.js';

test('le dé retenu, pas la somme, décide de la distinction', () => {
  assert.equal(rollDistinction({ type:'roll', rollRaw:16, rollResult:20 }), null);
  assert.equal(rollDistinction({ type:'roll', rollRaw:20, rollResult:18 }).tone, 'crit');
  assert.equal(rollDistinction({ type:'dice-free', groups:[{faces:20, rolls:[20,12], kept:12}] }), null);
  assert.equal(rollDistinction({ type:'dice-free', groups:[{faces:20, rolls:[20,1], kept:1}] }).tone, 'fumble');
  assert.equal(rollDistinction({ type:'dice-free', groups:[{faces:20, rolls:[20,1]}] }), null);
  assert.equal(rollDistinction({ type:'dice-free', groups:[{faces:6, rolls:[1]}] }), null);
  assert.equal(rollDistinction({ type:'save', d20:20 }), null);
});

test('les seuils du moteur restent prioritaires, y compris pour un soin et un sort utilitaire', () => {
  for (const type of ['attack', 'attack-multi']) {
    assert.equal(rollDistinction({ type, isHeal:true, hitD20:18, isCrit:true }).label, 'Réussite critique');
    assert.equal(rollDistinction({ type, hitD20:20, isCrit:false }), null);
    assert.equal(rollDistinction({ type, autoHit:true, hitD20:20 }), null);
    assert.equal(rollDistinction({ type, hitD20:20, actionUndone:true }), null);
  }
  assert.equal(rollDistinction({ type:'cast', castIsCrit:true, castD20:18 }).natural, 18);
  assert.equal(rollDistinction({ type:'cast', castEC:true }).label, 'Échec critique');
});

test('le rappel garde auteur, valeur et critique sans divulguer les PV ni la CA', () => {
  const skill = tableRollPreview({ type:'roll', characterName:'Mira', rollSkill:'Perception',
    rollResult:22, rollRaw:20 });
  assert.equal(skill.result, 22);
  assert.equal(skill.special.natural, 20);
  assert.equal(skill.actor, 'Mira');
  const attack = tableRollPreview({ type:'attack', attackerName:'Sol', hitD20:19, hitTotal:24,
    isCrit:true, targetCA:18, newHp:63, hpMax:78, dmgApplied:15 });
  assert.equal(attack.result, 24);
  assert.doesNotMatch(JSON.stringify(attack), /63|78|18|15/);
  const target = {type:'attack',optLabel:'Arc',attackerName:'Mira',dmgTotal:30,hit:true,
    isCrit:true,hitD20:20,dmgApplied:6,newHp:0,hpMax:27};
  assert.equal(tableRollPreview(target).title, '30 dégâts · Arc');
  assert.equal(tableRollPreview({...target, dmgTotal:0,interaction:'Immunité'}).title, 'Immunisé · Arc');
  assert.equal(tableRollPreview({...target, dmgTotal:-8}).title, '+8 PV · Arc');
  assert.equal(tableRollPreview({...target, shieldCancelled:true}).title, 'Bloqué · Arc');
});

test('l’enchantement sépare le dé de l’effet sans effacer le lancer des anciens messages', () => {
  const castEffect = '🎲 19 💥 RC · ⚔️ +1d4 +2 / arme alliée';
  assert.deepEqual(castPresentation({castEffect, castD20:19}), { natural:19, effect:'+1d4 +2 aux dégâts' });
  assert.deepEqual(castPresentation({castEffect}), { natural:null, effect:castEffect });
  assert.equal(castPresentation({castEffect:'💔 Échec critique (d20 = 1) — sort raté, 3 PM perdus', castEC:true, castD20:1}).effect,'Sort raté');
  assert.equal(castPresentation({castEffect:'Déplacement de 2 cases',castD20:25}).effect,'Déplacement de 2 cases');
});

test('la dépense du journal respecte la ressource et additionne les techniques du même type', () => {
  assert.deepEqual(actionCosts({pmCost:5}), [['pm',5]]);
  assert.deepEqual(actionCosts({pmCost:0}), []);
  assert.deepEqual(actionCosts({costRes:'none',pmCost:2}), []);
  assert.deepEqual(actionCosts({costRes:'pv',pmCost:2}, [
    {resourceType:'garde', resourceCost:3}, {resourceType:'pv', resourceCost:4}, {resourceType:'or', resourceCost:6}
  ]), [['pv',6],['garde',3],['or',6]]);
});
