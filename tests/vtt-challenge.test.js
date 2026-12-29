import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import {
  newChallenge, changeChallenge, challengeScore, challengeTicket, challengeRoll,
  challengeSummary, validContributor, challengeInbox,
} from '../assets/js/features/vtt/vtt-challenge.js';
import { sharedScene, sameCharacterData } from '../assets/js/features/vtt/vtt-scene-state.js';
import { versionScene } from '../assets/js/features/vtt/vtt-group-scenes.js';

const start = {id:'defi',title:'  Fuir le temple ',goal:2,limit:2,dd:13};
const challenge = newChallenge(start);
const page = {id:'p',cols:12,rows:10,challenge};
const skills = [{name:'Athlétisme',stat:'FOR'}];
const message = {type:'roll',rollKind:'skill',id:'r',tokenId:'a',characterId:'c',authorId:'j',
  rollRaw:10,rollResult:13,rollSkill:'Athlétisme',rollStat:'FOR',characterName:'Gunnar',challengeAttempt:challengeTicket(page)};
const manual = pass => ({kind:'manual',pass,note:'  Un détour  '});

test('défi : bornes et score issus des seules étapes validées', () => {
  for (const patch of [{goal:13},{limit:9},{goal:0},{limit:1.5},{dd:31},{dd:0},{dd:'10'},{title:' '}]) {
    assert.equal(newChallenge({...start,...patch}),null);
  }
  assert.equal(challenge.title,'Fuir le temple');
  assert.deepEqual(challengeScore(challenge),{wins:0,losses:0,result:''});
  assert.equal(changeChallenge(challenge,{kind:'undo'}),null);
  assert.equal(challengeScore({...challenge,steps:[null]}),null);
  for (const field of ['limit','goal','dd','steps','revision']) {
    const invalid = {...challenge,[field]:undefined};
    assert.equal(challengeScore(invalid),null);
    assert.equal(challengeRoll({...page,challenge:invalid},message,skills),null);
  }
});

test('défi : un vrai jet public, d’une compétence de ce défi et de cette instance uniquement', () => {
  const shot = patch => challengeRoll(page,{...message,...patch},skills);
  assert.equal(shot({}).pass,true);
  assert.equal(shot({rollResult:12}).pass,false);
  assert.equal(shot({rollRaw:1,isCrit:true,rollResult:40}).pass,false);
  assert.equal(shot({rollRaw:20,rollResult:10}).pass,true);
  for (const patch of [{type:'chat'},{rollKind:'ability'},{rollResult:NaN},{rollRaw:0},{id:42},{tokenId:'a/b'},{authorId:['autre']},
    {rollStat:'CHA'},{rollSkill:'Inconnu'},{gmOnly:true},{simulated:true},{actionUndone:true},{_optimistic:true},
    {challengeAttempt:null},{challengeAttempt:{...message.challengeAttempt,pageId:'b'}},
    {challengeAttempt:{...message.challengeAttempt,id:'autre'}},{decorRequest:{}},{checkId:'autre'},
    {challengeDecision:'Non retenu'}]) assert.equal(shot(patch),null);
  assert.equal(challengeRoll({...page,sceneVersion:{instance:'copie'}},message,skills),null);
});

test('défi : un jet reste à examiner si le journal défile, sans sa photo ni sa diffusion à un autre groupe', () => {
  const inbox = challengeInbox();
  inbox.review(page,[{...message,characterImage:'portrait'}],skills);
  const [pending] = inbox.review(page,[{type:'chat'}],skills);
  assert.equal(pending.step.logId,message.id);
  assert.equal(pending.msg.characterImage,undefined);
  assert.deepEqual(inbox.review({...page,id:'ailleurs'},[],skills),[]);
  assert.deepEqual(inbox.review({...page,sceneVersion:{instance:'copie'}},[],skills),[]);
  assert.deepEqual(inbox.review(page,[{...message,challengeDecision:'Réussite'}],skills),[]);
  assert.deepEqual(inbox.review(page,[],skills),[]);
});

test('défi : un personnage présent, visible et sous contrôle direct ou délégué', () => {
  const actor = {id:'a',type:'player',characterId:'c',pageId:'p',col:3,row:1};
  const valid = (patch,character) => validContributor(message,{...actor,...patch},page,{c:character},{w:1,h:1});
  assert.equal(valid({},{uid:'j'}),true);
  assert.equal(valid({},{uid:'u',controlDelegates:['j']}),true);
  assert.equal(valid({ownerId:'j'},{uid:'m'}),false);
  for (const patch of [{id:'b'},{type:'npc'},{characterId:'d'},{pageId:'q'},{visible:false},{col:-1}]) {
    assert.equal(valid(patch,{uid:'j'}),false);
  }
});

test('défi : refus, double validation, point RP, seuil atteint puis correction', () => {
  const step = challengeRoll(page,message,skills);
  const count = {kind:'count',logId:message.id};
  assert.equal(changeChallenge(challenge,{...count,kind:'ignore'},step).next,challenge);
  const one = changeChallenge(challenge,count,step);
  assert.equal(one.decision,'Réussite');
  assert.equal(changeChallenge(one.next,count,step),null);
  assert.equal(challengeRoll({...page,challenge:one.next},message,skills),null);
  const two = changeChallenge(one.next,manual(true)).next;
  assert.equal(two.steps[1].note,'Un détour');
  assert.equal(challengeScore(two).result,'Réussi');
  assert.equal(changeChallenge(two,manual(false)),null);
  const three = changeChallenge(two,{kind:'undo'}).next;
  assert.equal(challengeScore(three).result,'');
  assert.equal(three.revision,3);
  assert.equal(changeChallenge(three,{kind:'undo'}).decision,'Point retiré');
  const end = changeChallenge(changeChallenge(three,manual(false)).next,manual(false)).next;
  assert.match(challengeSummary(end),/Échoué · 1\/2 réussites, 2\/2 échecs/);
  assert.equal(challenge.steps.length,0);
});

test('défi : une scène de groupe est partagée mais sa copie démarre sans score', () => {
  const s = {activePageId:'x',playerPages:{j:'p'}};
  assert.ok(sharedScene(s,'p'));
  assert.ok(sharedScene(s,'x'));
  assert.ok(!sharedScene(s,'b'));
  assert.equal(versionScene(page,page.id,{groupId:'g'},1,'clone').challenge,undefined);
});

test('régie : un jet, un verdict ; deux fenêtres concurrentes ne doublent pas le score', async () => {
  const src = readFileSync(new URL('../assets/js/features/vtt/vtt.js',import.meta.url),'utf8');
  const docs = {
    table:{activePageId:'p'}, p:page, r:message,
    a:{type:'player',characterId:'c',pageId:'p',col:3,row:1},
  };
  const writes = [];
  const ctx = {
    db:{}, VS:{activePage:page,diceSkills:skills,characters:{c:{uid:'j'}}},
    _eventScope:() => ({uid:'gm',pageId:'p'}), _versionError:s => new Error(s),
    _sesRef:() => 'table', _pgRef:id => id, _tokRef:id => id, _logCol:() => 'journal', doc:(_,id) => id || 'bilan',
    _tokenDims:() => ({w:1,h:1}), combatHold:() => false, sharedScene, challengeRoll, validContributor, changeChallenge,
    challengeSummary, sameCharacterData, serverTimestamp:() => 100,
    runTransaction:(_,fn) => fn({
      get:async id => ({data:() => docs[id],exists:() => !!docs[id]}),
      set:(id,item) => { docs[id] = item; writes.push(id); },
      update:(id,item) => { docs[id] = {...docs[id],...item}; writes.push(id); },
    }),
  };
  runInNewContext(src.slice(src.indexOf('async function _commitChallenge('),src.indexOf('let _decor = null;')),ctx);
  const commit = action => ctx._commitChallenge(action,() => true);
  const count = {kind:'count',logId:'r',roll:challengeRoll(page,message,skills),tokenId:'a',authorId:'j'};
  docs.a.pageId = 'ailleurs';
  await assert.rejects(commit(count),/quitté la scène/);
  docs.a.pageId = 'p';
  assert.deepEqual(writes,[]);
  await commit(count);
  assert.deepEqual(writes,['r','p']);
  assert.equal(docs.r.challengeDecision,'Réussite');
  assert.equal(challengeScore(docs.p.challenge).wins,1);
  await assert.rejects(commit(count),/a changé/);
  await assert.rejects(commit(manual(true)),/a changé/);
  ctx.VS.activePage = docs.p;
  await commit({kind:'undo'});
  assert.equal(docs.r.challengeDecision,'Point retiré');
  assert.equal(challengeScore(docs.p.challenge).wins,0);
  ctx.VS.activePage = docs.p;
  await assert.rejects(commit(count),/a changé/);
  await commit({kind:'close'});
  assert.match(docs.bilan.text,/Interrompu/);
  assert.equal(docs.p.challenge,null);
});
