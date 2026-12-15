import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareChecks, checkModeLabel, groupRollChoices, tableCheck, checkReplies, checkInvitation } from '../assets/js/features/vtt/vtt-checks.js';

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

test('la demande publique ne reprend ni le DD secret ni le texte ou les données du scénario', () => {
  const skill = { name:'Acrobaties', stat:'DEX' };
  const doc = { ...skill, dd:15, title:'Guet-apens', notes:'Piège', bonus:8, hidden:true };
  const skills = [{ ...skill, formula:'1d20', extra:'Privé' }];
  const expected = { type:'chat', text:'Jet demandé : Acrobaties · DEX', checkRequest:skill };
  assert.deepEqual(checkInvitation(doc, skills), expected);
  assert.deepEqual(checkInvitation(doc, skills, 'false'), expected);
  assert.deepEqual(checkInvitation(doc, skills, true), {
    ...expected, text:expected.text + ' · DD 15', checkRequest:{ ...skill, dd:15 },
  });
  assert.equal(doc.dd,15);
});

test('la demande utilise le test exact de l’aventure et jamais les arguments reçus', () => {
  const skills = [{name:'Combat',stat:''},{nom:'Acrobaties',stat:'dex'}];
  assert.deepEqual(tableCheck({name:' combat ',stat:'', dd:0}, skills), skills[0]);
  assert.deepEqual(tableCheck({name:'acrobaties',stat:'DEX',dd:31}, skills), { name:'Acrobaties',stat:'DEX' });
  assert.equal(checkInvitation({name:'Acrobaties', stat:'FOR'}, skills), null);
  assert.equal(checkInvitation({name:'Acrobaties', stat:'DEX'}, []), null);
  assert.equal(tableCheck(null, skills), null);
  assert.equal(tableCheck({ name:'Combat|$this', stat:'' }, [{name:'Combat|$this'}]), null);
});

test('synthèse du test : dernier résultat public confirmé par pion, pas par compte', () => {
  const skill = { name:'Acrobaties', stat:'DEX' };
  const msg = { id:'inv', ...checkInvitation(skill, [skill]) };
  const base = { type:'roll', rollKind:'skill', rollSkill:skill.name, rollStat:'DEX', checkId:'inv',
    authorId:'uid', id:'a', tokenId:'t0', characterName:'Willow', rollResult:13 };
  const replies = checkReplies([
    msg, base, { ...base, id:'b', tokenId:'t1', characterName:'Gunnar', rollResult:16 },
    { ...base, id:'c', rollResult:21 },
    ...[{ simulated:true }, { gmOnly:true }, { actionUndone:true }, { _optimistic:true },
      { rollSkill:'Autre' }, { rollKind:'ability' }, { checkId:'autre' }, { rollStat:'FOR' },
      { rollResult:'0' }].map((flag,i) => ({ ...base, id:'x' + i, ...flag })),
  ], [skill]);
  assert.deepEqual([...replies.get('inv').players.values()], [
    { name:'Willow', total:21, uid:'uid' }, { name:'Gunnar', total:16, uid:'uid' },
  ]);
  assert.equal(checkReplies([{ ...msg, text:'Autre jet' }], [skill]).size, 0);
  assert.equal(checkReplies([msg,base], []).size, 0);
});
