import test from 'node:test';
import assert from 'node:assert/strict';
import { healingParts } from '../assets/js/shared/spell-healing.js';

const caster = { stats:{ constitution:16, intelligence:18, sagesse:8 } };

test('un ancien soin classique ne réapplique pas la caractéristique déjà comprise dans la formule', () => {
  const heal = healingParts({ designMode:'classic', classicEffect:'heal', soin:'1d4+1' }, caster);
  assert.equal(heal.formula,'1d4+4');
  assert.equal(heal.rawDice,'1d4');
  assert.equal(heal.fixed,1);
  assert.equal(3 + heal.fixed + heal.statMod + heal.mastery + heal.setBonus,7);
});

test('la formule finale classique ne reçoit que la caractéristique explicite, même négative', () => {
  const base = { designMode:'classic', classicFormulaFinal:true, soin:'2d6 + 2' };
  const formula = degatsStat => healingParts({...base,degatsStat}, caster, {magic:true}).formula;
  assert.equal(formula(),'2d6+2');
  assert.equal(formula('none'),'2d6+2');
  assert.equal(formula('sagesse'),'2d6+1');
  assert.equal(formula('intelligence'),'2d6+6');
});

test('les protections affectées aux soins et les valeurs fixes restent distinctes', () => {
  const s = { runes:['Protection','Protection'], protectionMode:'soin', soin:'1d6-1' };
  assert.equal(healingParts(s,caster).formula,'3d6+2');
  assert.equal(healingParts({...s, maitriseActive:false},caster,{magic:true}).formula,'3d6+3');
  assert.equal(healingParts({...s,degatsStat:'none'},caster).formula,'3d6-1');
  assert.equal(healingParts({...s,soin:'Texte libre'},caster).formula,'Texte libre');
  assert.equal(healingParts({...s,soin:'10', degatsStat:'none'},caster).formula,'10');
});

test('la restitution de PM ignore les bonus de soin et la stat automatique', () => {
  const s = { runes:['Protection','Protection'], protectionMode:'mana' };
  const mana = spell => healingParts(spell,caster,{magic:true,mana:true}).formula;
  assert.equal(mana(s),'2d4');
  assert.equal(mana({...s,soin:'1d4+1',degatsStat:'constitution'}),'1d4+4');
  assert.equal(mana({...s,soin:'6',degatsStat:'none'}),'6');
});
