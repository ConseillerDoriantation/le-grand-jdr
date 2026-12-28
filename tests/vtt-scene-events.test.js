import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  actionIssue, changedPassage, enteredZone, eventMatch, fitsZone, hiddenParties, pendingEvents,
  scenarioForCopy, temporaryGround, triggerIssue, watchedPlayers,
} from '../assets/js/features/vtt/vtt-event-rules.js';
import { groundsAt, terrainScene } from '../assets/js/features/vtt/vtt-terrain.js';
import { eventKey, initSceneEvents, readEvents } from '../assets/js/features/vtt/vtt-scene-events.js';

const page = {id:'p',cols:25,rows:18,walls:[{id:'d',type:'door',locked:true},{id:'m',type:'wall'}]};
const enemy = {type:'enemy',pageId:'p',id:'a',visible:false,hp:20,hpMax:40};
const board = {page, actors:new Map([['a',{token:enemy,name:'Chef',enemy:true,hp:20,max:40}]]),
  premium:true, combat:{active:true,round:3},conditions:[{id:'mud'}],stats:[{id:'force'}]};
const zone = {col:3,row:1,w:2,h:3};

test('seuils, zéro PV et round : seulement une demande, jamais une exécution', () => {
  const hp = {type:'hp',actorId:'a',percent:50}, round = {type:'round',round:2};
  assert.equal(eventMatch(hp,board),'Chef · 20/40 PV');
  assert.equal(eventMatch({...hp,percent:49},board),'');
  assert.equal(eventMatch({...hp,percent:0},{...board,actors:new Map([['a',{name:'Chef',hp:0,max:11}]])}),'Chef · 0/11 PV');
  assert.equal(eventMatch(hp,{...board,actors:new Map([['a',{name:'Chef',hp:null,max:10}]])}),'');
  assert.equal(eventMatch(round,{...board,combat:{round:3,active:false}}),'');
  const armed = [{id:'hp',trigger:hp,status:'armed'}, {id:'tour',trigger:round,status:'armed'},
    ...['applied','skipped','paused'].map(status => ({status,trigger:round}))];
  const next = pendingEvents(armed,board);
  assert.deepEqual(next.map(r=>r.status),['pending','pending','applied','skipped','paused']);
  assert.equal(armed[0].status,'armed');
  assert.equal(pendingEvents(next,board),next);
  assert.equal(!!triggerIssue({...hp,actorId:'absent'},board),true);
  assert.equal(!!triggerIssue({...hp,percent:101},board),true);
});

test('zone : pas de faux positif au chargement, en restant dedans ou pour un fantôme', () => {
  const player = {id:'pj',type:'player',pageId:'p',col:4,row:3};
  const watch = (...tokens) => watchedPlayers(tokens,'p',t => ({w:t.width || 1,h:1}));
  const inside = watch(player), outside = watch({...player,col:0});
  assert.equal(enteredZone(zone,null,inside),null);
  assert.equal(enteredZone(zone,new Map(),inside),null);
  assert.equal(enteredZone(zone,inside,watch({...player,col:3})),null);
  assert.equal(enteredZone(zone,outside,inside),'pj');
  assert.equal(enteredZone(zone,outside,watch({...player,col:2,width:2})),'pj');
  assert.equal(enteredZone(zone,outside,watch({...player,col:7}),()=>[[1,3],[2,3],[3,3],[6,3]]),'pj');
  assert.equal(enteredZone(zone,outside,watch({...player,col:7}),()=>[[1,4],[2,4],[3,4],[6,4]]),null);
  assert.equal(watch(enemy,{...player,visible:false},{...player,summonOwnerId:'a'},{...player,pageId:'q'}).size,0);
  assert.equal(fitsZone({...zone,col:-1},page),false);
  assert.equal(fitsZone({...zone,col:24},page),false);
  assert.equal(fitsZone({...zone,w:10},page),false);
  assert.equal(fitsZone({...zone,h:NaN},page),false);
  assert.equal(fitsZone({...zone,col:23,row:15},page),true);
});

test('renforts : une vague précise, aucune créature visible, invoquée ou déplacée', () => {
  const first = {...enemy,id:'r',encounterId:'e',waveId:'w'};
  const waves = hiddenParties([enemy,first,{...first,id:'r2'}, {...first,id:'r3',encounterId:'e2'},
    {...first,id:'v',visible:true},{...first,id:'other',pageId:'q'},{...first,summonKind:'wolf'}],'p');
  assert.deepEqual(waves.map(w => w.map(p=>p.id)),[['a'],['r','r2'],['r3']]);
  assert.equal(actionIssue({type:'reveal',ids:['a']},board),'');
  assert.ok(actionIssue({type:'reveal',ids:['a','moved']},board));
  assert.ok(actionIssue({type:'reveal',ids:[]},board));
});

test('passage : ouvrir déverrouille, fermer ne touche pas aux autres structures', () => {
  const action = {type:'door',wallId:'d',open:true};
  const opened = changedPassage(page.walls,action);
  assert.deepEqual(opened[0],{id:'d',type:'door',locked:false,open:true});
  assert.equal(changedPassage(opened,action),opened);
  assert.equal(changedPassage(opened,{...action,open:false})[0].open,false);
  assert.equal(opened[1],page.walls[1]);
  assert.equal(page.walls[0].locked,true);
  assert.ok(actionIssue({...action,wallId:'m'},board));
  assert.ok(actionIssue(action,{...board,premium:false}));
});

test('le terrain est actif uniquement sur le rectangle et pendant les tours indiqués', () => {
  const action = {type:'ground',condition:'mud',label:'Ralenti',dc:12,stat:'force',turns:2,zone};
  assert.equal(actionIssue(action,board),'');
  assert.ok(actionIssue({...action,condition:'unknown'},board));
  assert.ok(actionIssue({...action,dc:0},board));
  assert.ok(actionIssue({...action,turns:0},board));
  const row = {...temporaryGround(action,page,64,5),id:'g'};
  const at = (turn,col) => groundsAt(terrainScene([row],'p',turn,64),{...enemy,col,row:1});
  assert.equal(at(4,3).length,0);
  assert.equal(at(5,2).length,0);
  assert.equal(at(5,3)[0].stat,'force');
  assert.equal(at(6,4)[0].condition,'mud');
  assert.equal(at(6,5).length,0);
  assert.equal(at(7,3).length,0);
});

test('la copie réarme les décisions avec les bons pions et suspend les références manquantes', () => {
  const base = {title:'Renforts',status:'applied',trigger:{type:'hp',actorId:'b'},action:{type:'reveal',ids:['c']}};
  const copy = scenarioForCopy([base,{...base,status:'paused'},{...base,action:{type:'reveal',ids:['c','d']}}],
    new Map([['b',{id:'boss'}],['c',{id:'renfort'}]]),()=>'id');
  assert.equal(copy[0].status,'armed');
  assert.equal(copy[0].trigger.actorId,'boss');
  assert.deepEqual(copy[0].action.ids,['renfort']);
  assert.equal(copy[1].status,'paused');
  assert.equal(copy[2].status,'paused');
  assert.deepEqual(base.action.ids,['c']);
  assert.equal(base.trigger.actorId,'b');
});

test('un adversaire dont la fiche arrive en retard ne déclenche pas la règle avec un plafond fictif', () => {
  const trigger = {type:'hp',actorId:'b',percent:50};
  const withMax = max => ({...board, actors:new Map([['b',{hp:8,max,name:'Garde'}]])});
  const initial = [{trigger,status:'armed'}];
  assert.equal(pendingEvents(initial,withMax(null)),initial);
  assert.equal(pendingEvents(initial,withMax(12)),initial);
  assert.equal(pendingEvents(initial,withMax(16))[0].status,'pending');
});

test('la régie réinitialise le suivi à la reconnexion, ne déclenche rien en privé et ne valide jamais seule', t => {
  const memory = new Map(), badge = {}, writes = [];
  const fake = {
    window:new EventTarget(), document:{ getElementById:() => badge },
    localStorage:{ getItem:key=>memory.get(key), setItem:(key,raw)=>{writes.push(key); memory.set(key,raw);} },
  };
  for (const [k,v] of Object.entries(fake)) {
    const old = Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{configurable:true,value:v});
    t.after(()=>{ if (old) Object.defineProperty(globalThis,k,old); else delete globalThis[k]; });
  }
  const scope = {adventure:'av',uid:'gm',pageId:'p',instance:'A',ready:true,live:false};
  const key = eventKey(scope);
  const event = {id:'a',status:'armed',trigger:{type:'zone',zone},action:{type:'note'}};
  memory.set(key,JSON.stringify([event]));
  let col = 0, samples = 0;
  const controller = initSceneEvents({
    context:() => scope,
    board:() => {
      samples++;
      return {...board, after:new Map([['pj',{col,row:2,w:1,h:1}]])};
    },
    apply:() => assert.fail('jamais de validation automatique'),
  });
  controller.update();
  assert.equal(samples,0);
  scope.live = true;
  controller.update();
  controller.disconnect();
  col = 4;
  controller.update();
  assert.equal(badge.hidden,true);
  assert.equal(writes.length,0);
  col = 2;
  controller.update();
  col = 3;
  controller.update();
  controller.update();
  assert.equal(badge.hidden,false);
  assert.equal(readEvents(key)[0].status,'pending');
  assert.deepEqual(writes,[key]);
  scope.live = false;
  controller.update();
  assert.equal(badge.hidden,true);
  scope.live = true;
  controller.update();
  assert.equal(badge.hidden,false);
  const total = samples;
  for (const attr of ['uid','adventure','pageId','instance']) {
    const old = scope[attr];
    scope[attr] = 'other';
    controller.update();
    assert.equal(badge.hidden,true);
    scope[attr] = old;
  }
  assert.equal(samples,total);
  assert.deepEqual(writes,[key]);
  controller.stop();
});
