import test from 'node:test';
import assert from 'node:assert/strict';
import { rememberTurn, lastTurn, turnBrief } from '../assets/js/features/vtt/vtt-turn-brief.js';

const combat = {active:true,round:4,turnEpoch:10,techniqueCombatKey:1000};
const pawn = {id:'p',characterId:'alice'};
const hit = {id:'attack',type:'attack',hit:true,round:4,defenderTokenId:'p',dmgTotal:5,optLabel:'Griffe', createdAt:{toMillis:()=>2000}};

test('Fin de tour confirmée et reprise : un repère par compte, aventure, combat et pion',()=>{
  const keys=new Map();
  const storage={get:k=>keys.get(k),set:(k,v)=>keys.set(k,v)};
  const mark=(id='p',battle=combat,scope='a:u')=>lastTurn(scope,id,battle,storage);
  rememberTurn('a:u','p',{...combat,turnEpoch:9},true,1200,storage);
  rememberTurn('a:u','p',combat,true,2400,storage);
  rememberTurn('a:u','q',combat,true,2100,storage);
  assert.equal(mark(),2400);
  assert.equal(mark('q'),2100);
  assert.equal(mark('p',{...combat,techniqueCombatKey:2100}),0);
  assert.equal(mark('p',combat,'a:v'),0);
  assert.equal(mark('p',combat,'b:u'),0);
  assert.deepEqual(turnBrief([hit],pawn,combat,mark()),[]);
  rememberTurn('a:u','p',combat,false,2401,storage);
  assert.equal(mark(),1200);
  assert.equal(mark('q'),2100);
  assert.equal(turnBrief([hit],pawn,combat,mark())[0].result,'−5 PV');
});

test('Les événements du joueur excluent les jets privés, les simulations, les annulations et les anciens combats',()=>{
  const rows=[{gmOnly:true},{simulated:true},{actionUndone:true},{_optimistic:true},
    {combatKey:999},{createdAt:{toMillis:()=>900}},{round:0},{defenderTokenId:'p2',characterId:'alice'}]
    .map((r,i)=>({...hit,id:'bad'+i,...r}));
  assert.deepEqual(turnBrief(rows,pawn,combat),[]);
  assert.deepEqual(turnBrief([hit],pawn,{...combat,active:false}),[]);
  const dot={id:'tick',type:'dot-tick',round:4,effectOf:'attack',tokenId:'p',total:3};
  assert.deepEqual(turnBrief([dot,{...hit,actionUndone:true}],pawn,combat),[]);
  assert.deepEqual(turnBrief([{...dot,effectOf:'sort123'},{...hit,statsActionId:'sort123',actionUndone:true}],pawn,combat),[]);
  assert.equal(turnBrief([hit,{...dot,tokenId:'p2'}],pawn,combat).length,1);
});

test('Récapitulatif joueur : seule sa part de la zone, effet, soins, mana et résistance',()=>{
  const area={...hit,type:'attack-multi',dmgTotal:90,targets:[{tokenId:'p2',dmgTotal:7,hit:true},{tokenId:'p',dmgTotal:3,halfDmg:true}]};
  const mana={...hit,id:'mana',isHeal:true,isMana:true,dmgTotal:7};
  const save={id:'s',type:'save',round:3,tokenId:'p',passed:true};
  const heal={id:'h',type:'dot-tick',round:4,tokenId:'p',isHeal:true,total:4};
  const shield={...hit,id:'shield',shieldCancelled:true};
  const rows=turnBrief([area,save,heal,mana,shield],pawn,combat);
  assert.deepEqual(rows.map(r=>r.result),['Bloqué','+7 PM','+4 PV','Résisté','−3 PV']);
  assert.deepEqual(turnBrief([{...area,targets:area.targets.slice(0,1)}],pawn,combat),[]);
  assert.deepEqual(turnBrief([{...hit,round:1}],pawn,combat),[]);
  assert.equal(turnBrief([{...hit,round:1}],pawn,combat,1500).length,1);
});

test('un coup affiche la perte réelle et non les dégâts au-delà de zéro', () => {
  const blow = {...hit,dmgTotal:12,undo:{tokens:{p:{hp:3}}},newHp:0};
  assert.equal(turnBrief([blow],pawn,combat)[0].result,'−3 PV');
  const area = {...blow,type:'attack-multi',targets:[{tokenId:'p',hit:true,newHp:0,dmgTotal:12}]};
  assert.equal(turnBrief([area],pawn,combat)[0].result,'−3 PV');
});

test('Soins, mana et effets périodiques affichent uniquement la variation de la jauge',()=>{
  const heal={...hit,isHeal:true,dmgTotal:10,applied:2};
  const zone={...heal,id:'z',type:'attack-multi',targets:[{tokenId:'p',applied:0,dmgTotal:10}]};
  const mana={...heal,id:'m',isMana:true,applied:1};
  const inverse={...heal,id:'i',soinInverse:true,applied:0,harmed:3};
  const tick={id:'tick',type:'dot-tick',round:4,tokenId:'p',total:7,applied:1};
  assert.deepEqual(turnBrief([heal,zone,mana,inverse,tick],pawn,combat).map(r=>r.result),
    ['−1 PV','−3 PV','+1 PM','Sans gain','+2 PV']);
});
