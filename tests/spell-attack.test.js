import test from 'node:test';
import assert from 'node:assert/strict';
import { attackParts } from '../assets/js/shared/spell-attack.js';

const c = { stats:{ force:12, dexterite:16, intelligence:18, sagesse:8 } };
test('La prévision et les valeurs du lancer décomposent exactement le même impact', () => {
  const s = { degats:'1d8+4-2', maitriseActive:false, toucherStat:'dexterite', degatsStat:'intelligence', runes:['Puissance','Puissance'] };
  const attack = attackParts(s,c);
  assert.equal(attack.formula,'3d8+6');
  assert.equal(attack.hitFormula,'1d20+3');
  assert.equal(attack.rawDice,'3d8');
  assert.equal(attack.fixed,2);
  assert.equal(attackParts(s,c,{includePower:false}).baseFormula,'1d8+2');
  assert.equal(attackParts({...s,degatsStat:'none',toucherStat:'none'},c).formula,'3d8+2');
});
test('Créatures : le modificateur fourni s’applique seulement en mode automatique', () => {
  const base = { degats:'1d8', maitriseActive:false };
  const options = { fallbackDmgStat:'force', fallbackDmgMod:5, fallbackTouchStat:'dexterite', fallbackTouchMod:7 };
  assert.equal(attackParts(base,c,options).formula,'1d8+5');
  assert.equal(attackParts(base,c,options).hitFormula,'1d20+7');
  assert.equal(attackParts({...base,degatsStat:'sagesse'},c,options).formula,'1d8-1');
  assert.equal(attackParts({...base,degatsStat:'none'},c,options).formula,'1d8');
  assert.equal(attackParts({...base,degats:'6',designMode:'classic',classicFormulaFinal:true},c,options).formula,'6');
});
