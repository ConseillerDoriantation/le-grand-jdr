import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathRunes, runeWeave } from '../assets/js/shared/rune-forge.js';
import {
  pactShares, echoShare, mostWounded, prepareRuneSeal, runeEdge, runeReactionPlan, withinRuneGate,
} from '../assets/js/shared/rune-pulses.js';

const distance = (a,b) => Math.abs(a.col-b.col)+Math.abs(a.row-b.row);
const unit = (id,hp = 10, col = 1, ally = true) => ({id,hp,max:20,col,row:1,states:[],ally});
const me = unit('me'), friend = unit('friend',6,2), foe = unit('foe',12,3,false);
const seal = (effect,target,params = {}) => prepareRuneSeal(
  runeWeave({effect,runes:pathRunes(effect),...params}),
  {id:'seal',casterId:me.id,targetId:target.id,origin:me,round:2,now:500,label:'Sigil'}
);
const plan = (s,t,others = [], event = {}, options = {}) => runeReactionPlan(s,{
  sealId:s.id,trigger:s.weave.trigger,subjectId:t.id,at:600,...event,
},[t,...others,...(t.id === me.id ? [] : [me])],{round:2,distance,...options});

test('Le pacte ne multiplie pas les dégâts et ne sacrifie jamais le dernier PV du gardien', () => {
  for (let hp = 0; hp <= 100; hp++) for (let dmg = 0; dmg <= 150; dmg++) {
    const {guardian,target} = pactShares(dmg,hp,6);
    assert.equal(target + guardian,dmg);
    assert.ok(guardian <= Math.max(0,hp-1));
  }
  assert.deepEqual(pactShares(10,12,6),{target:7,guardian:3});
  assert.deepEqual(pactShares(10,12,7),{target:10,guardian:0});
  assert.equal(echoShare(9,30),4);
  assert.equal(echoShare(18,3),3);
  assert.equal(echoShare(0,30),0);
  assert.equal(mostWounded([me,friend,unit('dead',0)]),friend);
});

test('Un seuil, une entrée et un état sont des transitions et non des positions permanentes', () => {
  const below = {trigger:'threshold',threshold:50};
  assert.ok(runeEdge(below,unit('f',11),unit('f',10)));
  assert.ok(!runeEdge(below,unit('f',10),unit('f',9)));
  assert.ok(!runeEdge(below,unit('f',10),unit('f',20)));
  const zone = seal('trap',me);
  const from = pos => distance(zone,pos);
  assert.ok(runeEdge(zone.weave,unit('e',5,4),unit('e',5,3),from));
  assert.ok(!runeEdge(zone.weave,unit('e',5,3),unit('e',5,2),from));
  assert.ok(!runeEdge(zone.weave,null,unit('e',5,2),from));
  assert.ok(runeEdge({...zone.weave,trigger:'leave'},unit('e',5,3),unit('e',5,4),from));
  assert.ok(runeEdge({trigger:'gained',state:'poison'},me,{...me,states:['poison']}));
  assert.ok(!runeEdge({trigger:'lost',state:'poison'},me,{...me,states:['poison']}));
  assert.ok(!withinRuneGate({gate:'quarter'},friend,2));
  assert.ok(withinRuneGate({gate:'near'},friend,3));
  assert.ok(!withinRuneGate({gate:'near'},friend,4));
});

test('Le déclenchement respecte expiration, état, équipe et annulation de la cause', () => {
  const heal = seal('rescue',friend,{gate:'half'});
  assert.equal(heal.expiresAtRound,4);
  assert.equal(plan(heal,friend).heal,'3d6+2');
  assert.equal(plan(heal,{...friend,hp:14}),null);
  assert.equal(plan(heal,{...friend,ally:false}),null);
  assert.equal(plan(heal,friend,[],{at:499}),null);
  assert.equal(plan(heal,friend,[],{pulse:true}),null);
  assert.equal(plan(heal,friend,[],{sealId:'other'}),null);
  assert.equal(plan(heal,friend,[],{},{round:5}),null);
  assert.ok(plan(heal,friend,[],{},{round:4}));
  assert.equal(plan(seal('trap',me),friend),null);
  assert.equal(plan(seal('trap',me),foe).damage,'3d6');
  assert.equal(plan(seal('sanctuary',me),friend).heal,'3d6+2');
  const reprisal = seal('reprisal',friend);
  assert.equal(plan(reprisal,friend,[foe],{damage:20,otherId:'foe'}).damage,'2d6+8');
  assert.equal(plan(reprisal,friend,[foe],{damage:20,otherId:'me'}),null);
});

test('Floraison est bornée, Contagion ne saute qu’une fois et Retour ne restaure pas les PV', () => {
  const fall = {...foe,hp:0};
  const bloom = seal('bloom',foe);
  assert.equal(plan(bloom,foe),null);
  assert.deepEqual(plan(bloom,fall,[friend,unit('d',2,3),unit('c',1,3),unit('a',1,9),unit('b',0,3)]).targets,['c','d','friend']);
  const spread = seal('spread',foe,{condition:'poison'});
  const close = unit('x',10,4,false);
  assert.equal(plan(spread,fall,[close]),null);
  const infection = plan(spread,{...fall,states:['poison']},[friend,unit('f',2,5,false),close]);
  assert.deepEqual(infection.targets,['x']);
  assert.equal(infection.dc,11);
  assert.equal(plan(spread,{...fall,states:['poison']},[friend,{...close,states:['poison']}]),null);
  assert.equal(plan(spread,{...fall,states:['poison'],stateTurns:{poison:1}},[close]).turns,1);
  const moved = {...me,col:5};
  const recall = seal('recall',me);
  assert.equal(plan(recall,me),null);
  assert.equal(plan(recall,moved,[],{},{blocked:() => true}),null);
  assert.deepEqual(plan(recall,moved).destination,{col:1,row:1});
  assert.equal(plan(recall,moved).heal,undefined);
  assert.equal(plan(seal('portal',friend),foe),null);
  assert.deepEqual(plan(seal('portal',friend),friend).destination,{col:1,row:1});
});
