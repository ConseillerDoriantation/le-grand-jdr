import test from 'node:test';
import assert from 'node:assert/strict';
import { planCharacterCleanup } from '../assets/js/shared/character-cleanup-plan.js';
import { characterRecovery, recoveryChange } from '../assets/js/shared/recovery-plan.js';

test('corbeille : restaurer la fiche et ses liens inchangés sans ressusciter un pion ni remplacer une mission', () => {
  const records = {
    characters:[{ id:'p',nom:'Noé' }], bioPage:{texte:'Bio'},
    story:[{id:'m',groupes:[{id:'g',membres:['a','p']}]}],
    quests:[{id:'g',participants:['p','a']}],
    stats:{chars:{p:{jets:8}}}, tokens:[{id:'tok'}],
  };
  const plan = characterRecovery('p',records,planCharacterCleanup('p',records));
  const op = (col,current) => recoveryChange(plan.find(t => t.col === col),current,{primary:col==='characters',remove:'REMOVE'});
  assert.throws(() => op('characters',{nom:'Autre'}),/déjà/);
  assert.deepEqual(op('characters',null).data,{nom:'Noé'});
  assert.deepEqual(op('characterPages',null).data,{texte:'Bio'});
  assert.equal(op('quests',{participants:['a','nouveau']}),null);
  assert.deepEqual(op('story',{groupes:[{membres:['a'],id:'g'}]}).data.groupes,records.story[0].groupes);
  assert.equal(plan.some(t => t.col === 'vttTokens'),false);
  assert.deepEqual(op('stats',{removedCharacters:{p:true}}).data,{'chars.p':{jets:8},'removedCharacters.p':'REMOVE'});
  assert.equal(op('stats',{}),null);
});

test('corbeille : exclut la séance effacée après la fiche, et ne remplace jamais le détail des jets des autres', () => {
  const saved = {combat:{dmgDealt:12,biggestHit:9},bySession:{
    s1:{combat:{dmgDealt:9,biggestHit:9}},s2:{combat:{dmgDealt:3,biggestHit:3}},
  }};
  const records = {
    characters:[{id:'p'}], stats:{sessions:{s1:{},s2:{}},chars:{p:saved}},
    statsRollups:{version:2,generatedAt:44,scopes:{s1:{byCharacter:{p:{hits:2}}},s2:{byCharacter:{p:{hits:1}}}}},
  };
  const plan = characterRecovery('p',records,planCharacterCleanup('p',records));
  const stats = recoveryChange(plan.find(t => t.type === 'stats'),{removedCharacters:{p:true},sessions:{s2:{}}});
  const result = stats.data['chars.p'];
  assert.equal(result.combat.dmgDealt,3);
  assert.equal(result.combat.biggestHit,3);
  assert.equal(result.bySession.s1,undefined);
  assert.equal(saved.combat.dmgDealt,12);
  const task = plan.find(t => t.type === 'rollups');
  const current = {version:2,generatedAt:44,scopes:{s2:{byCharacter:{other:{hits:3}}}}};
  const patch = recoveryChange(task,current);
  assert.deepEqual(patch.data.scopes,{s2:{byCharacter:{p:{hits:1},other:{hits:3}}}});
  assert.equal(recoveryChange(task,{...current,generatedAt:49}),null);
  assert.equal(recoveryChange(task,{...current,...patch.data}),null);
});
