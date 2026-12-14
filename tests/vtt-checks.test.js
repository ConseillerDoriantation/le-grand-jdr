import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareChecks, checkModeLabel, groupRollChoices } from '../assets/js/features/vtt/vtt-checks.js';

test('le jet rapide de caractéristique ne prend ni expertise ni équipement de compétence', () => {
  const prepare = prepareChecks({
    competences:{ Discrétion:'expert' },
    equipement:{ bottes:{ skillBonuses:{ Discrétion:2 } } },
  },{ statMod:() => 3, bonus:1 });
  const skill = prepare('dexterite','Discrétion');
  assert.equal(skill.totalModifier,8);
  assert.equal(skill.base,7);
  assert.equal(skill.effectiveRollMode,'advantage');
  const stat = prepare('dexterite','Discrétion',true);
  assert.equal(stat.totalModifier,4);
  assert.equal(stat.effectiveRollMode,'normal');
  assert.equal(stat.skillProfBonus,0);
  assert.equal(stat.equipSkillBonus,0);
});

test('la formation donne +2 et seule une expertise peut neutraliser le désavantage', () => {
  const character = { competences:{ Athlétisme:'forme', Discrétion:'expert' } };
  const prepare = prepareChecks(character, { statMod:() => -2, bonus:-1, conditionMode:() => 'disadvantage' });
  assert.equal(prepare('force','Athlétisme').totalModifier,-1);
  assert.equal(prepare('force','Athlétisme').effectiveRollMode,'disadvantage');
  assert.equal(prepare('dexterite','Discrétion').effectiveRollMode,'normal');
  assert.equal(prepare('dexterite','Discrétion',true).effectiveRollMode,'disadvantage');
});

test('la préparation mutualise les calculs par stat, pas entre personnages ou entre deux jets', () => {
  let calls = 0;
  const statMod = () => ++calls;
  const current = prepareChecks({}, { statMod });
  assert.equal(current('force','Athlétisme').mod,1);
  assert.equal(current('force','Force',true).mod,1);
  assert.equal(current('sagesse','Perception').mod,2);
  assert.equal(prepareChecks({}, { statMod })('force','Force',true).mod,3);
  assert.equal(prepareChecks(null)('force','Athlétisme').totalModifier,0);
  assert.equal(checkModeLabel('disadvantage'),'Désavantage');
});

test('un test configuré ne double pas la caractéristique et garde son expertise', () => {
  const stats = [{ stat:'FOR',name:'Force' }, { stat:'DEX',name:'Dextérité' }];
  const config = [{ stat:'DEX',name:'dexterite',level:'expert' }, { stat:'FOR',name:'Athlétisme' }];
  const { shortcuts, other } = groupRollChoices(stats, config);
  assert.equal(shortcuts.length, 2);
  assert.equal(shortcuts[0].ability, true);
  assert.equal(shortcuts[1], config[0]);
  assert.deepEqual(other, [config[1]]);
  const custom = [{ name:'Force',stat:'CON' }];
  assert.deepEqual(groupRollChoices([stats[0]], custom), { shortcuts:[], other:custom });
});
