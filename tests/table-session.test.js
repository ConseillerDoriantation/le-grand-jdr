import test from 'node:test';
import assert from 'node:assert/strict';
import { preparationRoute, preparationSelection, sessionKey } from '../assets/js/shared/campaign-session.js';
import { sessionLink, preparationForStart, expectedParty, tableAttendance } from '../assets/js/shared/table-session.js';
import { reviewSession, markSessionPlayed } from '../assets/js/shared/session-review.js';

const evening = {questId:'g1',date:'2026-12-10',slot:'s',participantUids:['p1','p2','p3']};
const stamp = new Date(2026,11,10,23).getTime();

test('démarrage VTT : un seul créneau du jour ou un choix explicite, jamais le premier de plusieurs groupes', () => {
  const a = {key:'prep:a',session:evening};
  const b = {key:'prep:b',session:{...evening,questId:'g2'}};
  const next = {key:'prep:c',session:{...evening,date:'2026-12-11'}};
  const choose = (options,key = '') => preparationForStart(options,key,evening.date);
  assert.equal(choose([a,b]),null);
  assert.equal(choose([a,b],b.key),b);
  assert.equal(choose([a,next]),a);
  assert.equal(choose([a,next],next.key),next);
  assert.equal(choose([a],'prep:general'),null);
  assert.equal(choose([next]),null);
  assert.equal(choose([b],a.key),null);
  assert.equal(choose([a,a],a.key),null);
});

test('préparation et clôture : uniquement le bon groupe / jour / créneau, aucune note privée dans le lien', () => {
  const key = sessionKey(evening);
  assert.equal(preparationSelection(preparationRoute(evening)), key);
  const context = { groupId:'g1',missionId:'m',mission:'Forêt',group:'Guet',agendaKey:key };
  assert.deepEqual(sessionLink({...context,note:'SECRET',tasks:[1],participantUids:['p1']}),context);
  assert.equal(sessionLink({groupId:'g1'}),null);
  const doc = {other:'ok',sessions:[{...evening,slot:'m'},evening,{...evening,questId:'g2'}]};
  const result = markSessionPlayed(doc,key,stamp);
  assert.deepEqual(result,{...doc,sessions:[doc.sessions[0],{...evening,done:true,doneAt:stamp},doc.sessions[2]]});
  assert.equal(markSessionPlayed(result,key,stamp),null);
  assert.equal(markSessionPlayed({sessions:[evening, evening]},key,stamp),null);
  assert.equal(markSessionPlayed({...evening,status:'proposed'},key,stamp),null);
  assert.equal(markSessionPlayed(evening,key,stamp-86400000),null);
  assert.equal(markSessionPlayed(evening,key,stamp).done,true);
});

test('invités uniquement, pas de choix arbitraire pour un compte multiple, pas de doublon de pion', () => {
  const chars = ['p1','p2','p3','p3','p4'].map((uid,i) => ({id:'c'+i,nom:'PJ'+i,uid}));
  const group = {participants:[{charId:'c0',uid:'alt'},{charId:'c1'},{charId:'c0'},{charId:'c4'}]};
  const crew = expectedParty(group,evening,[{uid:'p2',answer:'no'}],chars,{owner:v => v === 'alt' ? 'p1' : v});
  assert.deepEqual(crew.map(r => r.charId),['c0','c1','']);
  const token = {pageId:'carte',type:'player',characterId:'c0'};
  const state = tableAttendance(crew,[{...token,pageId:'autre'},{...token,type:'npc'}],'carte');
  assert.deepEqual(state.missing,['c0']);
  assert.deepEqual(state.rows.map(r => r.status),['missing','absent','unknown']);
  const hidden = {...token,visible:false};
  assert.deepEqual(tableAttendance(crew,[hidden],'carte').missing,[]);
  assert.equal(tableAttendance(crew,[token,hidden],'carte').ready,1);
});

test('bilan limité au direct, aux distributions identifiées et aux personnages non supprimés', () => {
  const key = '2026-12-10__a';
  const data = { chars:{
    a:{ bySession:{[key]:{combat:{attacks:2,crits:1,dmgDealt:22}}},byDate:{'2026-12-10':{combat:{attacks:99}}} },
    b:{ name:'B',bySession:{[key]:{saves:{rolls:1}}} },
    c:{ name:'C',bySession:{[key]:{combat:{dmgDealt:30}}} },
  },removedCharacters:{c:true} };
  const gold = {charId:'d',sessionKey:key,amount:50};
  const result = reviewSession(key,data,{a:{nom:'A'},d:{nom:'D'}},{
    log:[gold,{...gold,charId:'c'},{...gold,sessionKey:'autre'},{text:'ancien'}],
    loot:[{kind:'gold',amount:0},{qty:1}],
  });
  assert.deepEqual(result.participants,['A','B','D']);
  assert.deepEqual(result.transfers,['D · 50 or']);
  assert.equal(result.pending.length,1);
  assert.deepEqual([result.total.rolls,result.total.dmg,result.total.crits],[3,22,1]);
  assert.deepEqual(reviewSession(key,null).events,[]);
});
