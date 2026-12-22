import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeConditionLibrary, conditionSpellRunes } from '../assets/js/shared/conditions.js';
import { enchantmentDuration, canManipulateCondition, runeStateIssue, runeStateText, runeStateNote } from '../assets/js/shared/rune-states.js';
import { manualCondition } from '../assets/js/features/vtt/vtt-manual-condition.js';
import { effectIsActive } from '../assets/js/features/vtt/vtt-effect-clock.js';

const library = rows => Object.fromEntries(mergeConditionLibrary(rows).map(s => [s.id,s]));
const { rage } = library();
const compose = (...extra) => ({effect:'enchant',version:2,runes:['Enchantement','Enchantement',...extra]});

test('Rage : deux Enchantements, sans jet de sauvegarde, sans dôme ni Puissance gratuite', () => {
  assert.equal(conditionSpellRunes(rage),2);
  assert.deepEqual(rage.spellUsage,{enchantment:true,affliction:false});
  assert.equal(canManipulateCondition(rage,'dome'),false);
  assert.equal(rage.effects.breakConcentration,true);
  assert.equal(rage.effects.cantCastSpells,true);
  const issue = runes => runeStateIssue({runeV2:runes},[rage],conditionSpellRunes);
  assert.equal(issue(compose()),'');
  assert.match(issue({...compose(),runes:['Enchantement']}),/manque/);
  assert.match(issue(compose('Puissance')),/Puissance/);
  const text = runeStateText({runeV2:compose()},rage);
  for (const note of ['+2','+3 niv. 9','+4 niv. 16','mêlée','Force','50 %','physiques','sauvegardes','sorts bloqués','2 tours']) {
    assert.ok(text.includes(note),note);
  }
  assert.doesNotMatch(text,/d4/);
  assert.equal(runeStateNote({runeV2:compose()},rage),text+' · Puissance sans effet sur ce bonus');
  assert.match(runeStateNote({runeV2:compose()},{...rage,desc:'Effet de campagne'}),/Effet de campagne/);
});

test('Rage : le tour de pose compte, un supplément de durée se paie, la durée MJ est explicite', () => {
  const state = manualCondition(rage,{round:7});
  assert.equal(state.saveStat,null);
  assert.equal(state.expiresAtRound,8);
  assert.equal(effectIsActive(state,8),true);
  assert.equal(effectIsActive(state,9),false);
  assert.equal(enchantmentDuration({},rage),2);
  assert.equal(enchantmentDuration({weave:compose('Durée')},rage),4);
  assert.equal(enchantmentDuration({stateRunes:['Durée']},rage),4);
  assert.equal(enchantmentDuration({classicDuration:1},rage),1);
});

test('Concentration et Rage : possible sur un allié, jamais sur soi', () => {
  const runeV2 = compose('Concentration');
  const issue = x => runeStateIssue({runeV2,...x},[rage],conditionSpellRunes);
  assert.match(issue({portee:0}),/sur soi/);
  assert.match(issue({targetSelf:true,portee:5}),/sur soi/);
  assert.equal(issue({portee:5}),'');
  assert.equal(enchantmentDuration({weave:runeV2},rage),10);
});

test('La migration de Rage ne rejoue pas les autres réglages du catalogue', () => {
  const legacy = { ...rage, balanceVersion:3, defaultDuration:10, desc:'Rage D&D : avantage aux tests et JS de Force, bonus de dégâts aux attaques de mêlée utilisant la Force (+2, puis +3 niv. 9 et +4 niv. 16), résistance aux dégâts contondants, perforants et tranchants. Impossible de lancer des sorts ou de maintenir une concentration. Sort : 2 runes Enchantement pour ce seul état.' };
  const stunned = {...library().stunned,balanceVersion:3, defaultDuration:4,desc:'Assommé maison'};
  const updated = library([legacy,stunned]);
  assert.deepEqual(updated.rage,rage);
  assert.equal(legacy.defaultDuration,10);
  assert.equal(updated.stunned.defaultDuration,4);
  assert.equal(updated.stunned.desc,stunned.desc);
  for (const duration of [null,4]) {
    assert.equal(library([{...legacy, defaultDuration:duration}]).rage.defaultDuration,duration);
  }
  const custom = {...legacy, desc:'Furie des steppes',spellRunes:3,effects:{...rage.effects,dmgReductionPct:30}};
  const loaded = library([custom]).rage;
  assert.deepEqual(loaded,{...custom,balanceVersion:rage.balanceVersion});
  const edited = {...rage,defaultDuration:10};
  assert.deepEqual(library([edited]).rage,edited);
});
