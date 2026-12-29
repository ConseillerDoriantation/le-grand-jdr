import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  planArrival, travelingPlayer, travelAccounts, routeViewers, duplicateTraveler,
} from '../assets/js/features/vtt/vtt-transition.js';
import { entryPoint } from '../assets/js/features/vtt/vtt-placement.js';
import { publicDecor, decorIssue } from '../assets/js/features/vtt/vtt-decor.js';
import { sceneForViewer } from '../assets/js/features/vtt/vtt-scene-state.js';

const page = {id:'dest',cols:8,rows:7};
const source = {id:'src',cols:14,rows:15};
const token = {type:'player',pageId:'src',col:4,row:5,id:'one',characterId:'c',ownerId:'ancien'};
const ally = {...token,id:'two',col:5,row:6,w:2,h:2};
const center = {col:4,row:3};

test('passage : centre rétrocompatible, arrivée bornée, jamais publiée avec la destination', () => {
  assert.deepEqual(entryPoint(page),center);
  assert.deepEqual(entryPoint(page,{col:0,row:0}),{col:0,row:0});
  assert.equal(entryPoint(page,{col:8,row:0}),null);
  assert.equal(entryPoint(page,{col:0,row:3.5}),null);
  const passage = {id:'e',kind:'passage',rev:'p',title:'Porte',col:2,row:2,pageId:'dest',arrival:center};
  const exposed = publicDecor(passage);
  assert.equal('pageId' in exposed || 'arrival' in exposed,false);
  const ctx = {page:source,pages:{dest:page}};
  assert.equal(decorIssue(passage,ctx),'');
  assert.match(decorIssue({...passage,arrival:{col:-1,row:0}},ctx),/arrivée/);
});

test('passage : formation d’origine, empreintes et repli sans empilement', () => {
  const members = [token,ally];
  assert.deepEqual(planArrival(page,[],members,center),{formation:true,targets:[center,{col:5,row:4}]});
  const shifted = planArrival(page,[{col:6,row:5}],members,center);
  assert.ok(shifted.formation);
  assert.notDeepEqual(shifted.targets[0],center);
  assert.equal(shifted.targets[1].row,shifted.targets[0].row+1);
  const edge = planArrival(page,[],members,{col:7,row:6});
  assert.ok(edge.formation);
  assert.deepEqual(edge.targets,[{col:5,row:4},{col:6,row:5}]);
  assert.ok(!planArrival(page,[],[token,{...ally,col:8}],{col:7,row:6}).formation);
  assert.ok(edge.targets[1].col<=6 && edge.targets[1].row<=5);
  const crowded = planArrival({cols:2,rows:2},[],members);
  assert.equal(crowded,null);
  assert.equal(planArrival(page,[],members,{col:-1,row:0}),null);
  assert.ok(!planArrival(page,[],[token,{...ally,pageId:'elsewhere'}]).formation);
});

test('passage : aucune fiche en double, sans confondre deux personnages d’un compte', () => {
  assert.equal(duplicateTraveler([token],[ally]),ally);
  assert.equal(duplicateTraveler([],[token,ally]),ally);
  assert.equal(duplicateTraveler([token],[{...ally,characterId:'other'}]),null);
  assert.equal(duplicateTraveler([{}],[{characterId:null},{}]),null);
});

test('passage : suivre son joueur, le relais actif et le délégué demandeur uniquement', () => {
  const people = {c:{uid:'owner',controlDelegates:['dorian','léa','sacha'],controlRelayUid:'léa'}};
  const canTravel = (patch,dims={w:1,h:1}) => travelingPlayer({...token,...patch},source,dims);
  assert.ok(canTravel({}));
  for (const patch of [{col:-1},{row:15},{visible:false},{type:'enemy'},{pageId:'dest'}]) {
    assert.ok(!canTravel(patch));
  }
  assert.ok(!canTravel({col:13},{w:2,h:1}));
  assert.ok(!planArrival(page,[{col:null,row:7}],[token]));
  assert.ok(!planArrival(page,[],[{...token,w:0}]));
  assert.ok(!planArrival(page,[],[{...token,col:1e25}]));
  assert.deepEqual(travelAccounts(token,people),['owner','léa']);
  assert.deepEqual(travelAccounts(token,people,{authorId:'sacha',decorRequest:{actorId:token.id}}),['owner','léa','sacha']);
});

test('passage : aller, retour, deuxième séparation et rassemblement sans détourner les autres joueurs', () => {
  const session = {activePageId:'src',playerPages:{luc:'autre'}};
  const move = {from:'src',to:'dest',mode:'group',uids:['lea']};
  const split = routeViewers(session,move);
  assert.deepEqual(split,{activePageId:'src',playerPages:{luc:'autre',lea:'dest'}});
  const viewer = uid => sceneForViewer({pages:{src:source,dest:page},session:split,uid,pagesReady:true,sessionReady:true}).page;
  assert.equal(viewer('lea'),page);
  assert.equal(viewer('tom'),source);
  assert.deepEqual(routeViewers(split,{...move,from:'dest',to:'src'}),session);
  assert.deepEqual(routeViewers(split,{...move,mode:'scene'}),{activePageId:'dest',playerPages:{luc:'autre'}});
  assert.deepEqual(routeViewers(split,{from:'dest',to:'autre',mode:'scene'}),{activePageId:'src',playerPages:{luc:'autre',lea:'autre'}});
  assert.deepEqual(routeViewers(split,{mode:'all',to:'dest'}),{activePageId:'dest',playerPages:{}});
  assert.equal(routeViewers(session,{...move,uids:['luc']}),null);
  assert.equal(routeViewers(session,{...move,uids:[]}),null);
  assert.equal(routeViewers({...session,combat:{active:true}},move),null);
});
