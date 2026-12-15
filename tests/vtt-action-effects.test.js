import test from 'node:test';
import assert from 'node:assert/strict';
import {
  impactOnSource, linkedSpellResults, planTokenEffect, directTokenUndo, changedFields, reversibleFields, captureCounters, restoreCounters,
} from '../assets/js/features/vtt/vtt-action-effects.js';

test('annuler une affliction : lier uniquement ses conséquences immédiates pour les bonnes cibles', () => {
  const parent = {type:'affliction-cast', statsActionId:'sort-a', authorId:'mj', undo:{tokens:{t1:{},t2:{}}}};
  const base = {authorId:'mj', effectOf:'sort-a', tokenId:'t1', type:'dot-tick', immediate:true};
  const results = [
    {...base,id:'a'}, {...base,id:'b',type:'save',tokenId:'t2'}, {...base,id:'c',immediate:false},
    {...base,id:'d',type:'attack'}, {...base,id:'e',tokenId:'t3'}, {...base,id:'f',authorId:'autre'},
    {...base,id:'g',effectOf:'sort-b'}, {...base,id:'h',actionUndone:true},
  ];
  assert.deepEqual(linkedSpellResults(parent,results).map(x=>x.id),['a','b']);
  assert.deepEqual(linkedSpellResults({...parent,statsActionId:null},results),[]);
});

test('une attaque sans coût ne restitue pas les jauges du lanceur ni les états sans rapport', () => {
  const before = Object.freeze({hp:18,pm:8,conditions:[{id:'foo'}],combatHpEstimate:{hp:9}});
  const action = changedFields(before,{hp:18,pm:8,conditions:[{id:'foo'}]});
  assert.deepEqual(action,{});
  assert.deepEqual(reversibleFields(action,{hp:4,pm:5},[]),{});
});

test('la correction manuelle des PV de la cible bloque une annulation sans effacer cette correction', () => {
  const change = changedFields({hp:12,pm:8,conditions:[]},{hp:0,pm:8,conditions:[]});
  assert.deepEqual(change,{hp:12,after:{hp:0}});
  assert.equal(reversibleFields(change,{hp:3,pm:5},[]),null);
  assert.deepEqual(reversibleFields(change,{hp:0,pm:5},[]),change);
});

test('une action de déplacement intermédiaire ne cache pas une modification ultérieure des PV', () => {
  const before = Object.freeze({ hp:20, buffs:[], pm:8 });
  const later = [{col:3,row:4},undefined,{pm:8},{hp:16,buffs:[]}];
  assert.equal(reversibleFields(before,{hp:10,pm:5},later),null);
  assert.deepEqual(reversibleFields(before,{hp:16,pm:5,buffs:[{id:'b'}]},later),{hp:20});
  assert.deepEqual(reversibleFields({pm:8},{pm:6},[{hp:10}]),{pm:8});
});

test('retirer le poison sans toucher à une protection posée plus tard, même après remise en ordre des champs', () => {
  const buff = {type:'dot',sortLabel:'Poison',expiresAtRound:4};
  const guard = {type:'ca',bonus:3};
  const change = changedFields({buffs:[]},{buffs:[buff]});
  const now = {buffs:[{expiresAtRound:4,sortLabel:'Poison',type:'dot'},guard]};
  assert.deepEqual(reversibleFields(change,now,[{buffs:[buff]}]).buffs,[guard]);
  assert.equal(reversibleFields(change,{buffs:[{...buff,expiresAtRound:8},guard]},[]),null);
  assert.equal(reversibleFields(change,{buffs:[guard]},[]),null);
});

test('rétablir la durée d’un état remplacé sans effacer un autre état', () => {
  const old = {id:'aveugle',expiresAtRound:3}, updated = {...old,expiresAtRound:7};
  const other = {id:'prone'};
  const change = changedFields({conditions:[old]},{conditions:[updated]});
  assert.deepEqual(reversibleFields(change,{conditions:[updated,other]},[]).conditions,[old,other]);
  assert.deepEqual(changedFields({conditions:[other,old]},{conditions:[old,other]}),{});
});

test('éclairage sur soi : effet et contrôle du pion ont des autorisations distinctes pour le joueur', () => {
  const effects = {buffs:[{type:'spell_light'}], conditions:[{id:'focused'}]};
  const action = {attackedThisTurn:true, turnEpoch:4, spellCooldowns:{light:4}};
  const patch = {...effects,...action};
  assert.deepEqual(planTokenEffect(patch,false),{primary:effects,extra:action});
  assert.deepEqual(planTokenEffect(patch,true),{primary:patch});
  assert.deepEqual(planTokenEffect(effects,false),{primary:effects});
  assert.deepEqual(planTokenEffect(action,false),{primary:action});
});

test('la destination reste dans le lot du paiement même si le pion a utilisé une relance', () => {
  const move = {col:0,row:2};
  assert.deepEqual(planTokenEffect({...move,buffs:[]},false),{primary:move,extra:{buffs:[]}});
});

test('ne restitue ni la vie ni la position d’une cible qui a résisté', () => {
  const before = {hp:22,pm:5,col:3,row:4,conditions:[],buffs:[]};
  assert.deepEqual(directTokenUndo(before,{}),{});
  assert.deepEqual(directTokenUndo(before,{pm:0,attackedThisTurn:true}),{pm:5});
  assert.deepEqual(directTokenUndo(before,{col:0,row:4}),{col:3,row:4,landed:{col:0,row:4}});
});

test('récupère une technique et sa recharge sans écraser celles ajoutées depuis', () => {
  const session = {combat:{active:true,round:2,turnEpoch:5,techniqueCombatKey:'abc'},techniqueSessionKey:'def'};
  const before = {techniqueCombatKey:'abc',techniqueCombatUses:{a:1,b:2}};
  const after = {...before,techniqueCombatUses:{a:2,b:2},techniqueCooldowns:{a:4},
    techniqueSessionKey:'def',techniqueSessionUses:{once:1}};
  const counters = captureCounters(before,after,session);
  assert.equal(counters.length,3);
  assert.deepEqual(restoreCounters({...after,techniqueCooldowns:{a:4,c:6}},counters,session),
    {techniqueCombatUses:{a:1,b:2},techniqueCooldowns:{c:6},techniqueSessionUses:{}});
  assert.deepEqual(restoreCounters(after,counters,{...session,combat:{...session.combat,round:3}}),
    {techniqueCombatUses:{a:1,b:2},techniqueSessionUses:{}});
  assert.deepEqual(restoreCounters(after,counters,{combat:{...session.combat,techniqueCombatKey:'new'}}),{});
});

test('une nouvelle utilisation et les champs étrangers à une technique sont protégés', () => {
  const session = {combat:{active:true,round:1,techniqueCombatKey:2}};
  const before = {beastCombatKey:1,beastCombatUses:{x:4}};
  const after = {beastCombatKey:2,beastCombatUses:{x:1},beastRecharge:{z:true}};
  const counters = captureCounters(before,after,session);
  assert.deepEqual(restoreCounters(after,counters,session),{beastCombatUses:{},beastRecharge:{}});
  assert.deepEqual(restoreCounters({...after,beastCombatUses:{x:2}},counters,session),{beastRecharge:{}});
  assert.deepEqual(restoreCounters(after,[{field:'hp',key:'x',scope:2,after:1,previous:7}],session),{});
});

test('drain puis riposte : plafonds réels, potentiel public distinct', () => {
  const hp = { current:59, max:60 };
  assert.deepEqual(impactOnSource(hp,6,9), {
    next:51, effects:{drain:{amount:6, applied:1}, riposte:{amount:9, applied:9}},
  });
  assert.equal(impactOnSource(hp,0,70).effects.riposte.applied,59);
  assert.equal(impactOnSource({current:62,max:60},6,0).next,62);
});
