import {test} from 'node:test';
import assert from 'node:assert/strict';
import { STATE } from '../assets/js/core/state.js';
import { createDecor, copyDecor, decorKey } from '../assets/js/features/vtt/vtt-scene-decor.js';
import {
  publicDecor, joinDecor, decorImage, decorResult, decorChange, decorIssue,
  decorRequest, requestIssue, decorThreshold, withinReach, decorActor,
} from '../assets/js/features/vtt/vtt-decor.js';

const page = {id:'port',cols:16,rows:18,sceneVersion:{instance:'groupe'}};
const check = {name:'Escamotage',stat:'DEX',dd:15};
const searchSkill = {name:'Perception',stat:'SAG'};
const box = {id:'coffre',rev:'a',kind:'chest',col:3,row:4,title:'Malette',gold:100,check,
  items:[{itemId:'secret',qty:2,name:'Gemme'}]};
const actor = {type:'player',id:'a',pageId:page.id,col:2,row:4};
const dims = {w:1,h:1};
const env = {page,actor,dims,skills:[check,searchSkill],controls:true,searchSkill,item:box};
const log = {type:'roll',authorId:'lila',tokenId:'a',rollResult:12,rollSkill:check.name,rollStat:check.stat,
  rollKind:'skill',decorRequest:decorRequest(page,actor,box)};
const trap = {...box,id:'mine',kind:'trap',hidden:true,detect:14,secret:'Fléchettes'};
const map = {...page,decor:[publicDecor(box)]};

test('Décor · liste publique minimale : ni seuil, ni trésor, ni destination, ni indice scellé', () => {
  assert.deepEqual(publicDecor({...box,secret:'Piégé !',pageId:'sous-sol'}),{
    id:'coffre',rev:'a',kind:'chest',col:3,row:4,title:'Malette',state:'ready',
    check:{name:'Escamotage',stat:'DEX'},
  });
  assert.equal(publicDecor(trap),null);
  const clue = {...box,kind:'inspect',note:'Le code',image:'https://test.invalid/code.png'};
  assert.equal(publicDecor(clue).note,undefined);
  assert.equal(publicDecor({...clue,check:null}).note,'Le code');
  assert.equal(publicDecor({...clue,state:'done'}).image,clue.image);
  for (const url of ['javascript:alert(1)','data:text/plain,XYZ','https://user:pass@example.com/']) {
    assert.equal(decorImage(url),'');
  }
  assert.equal(joinDecor(map,[trap]).length,2);
  assert.equal(joinDecor(map,[])[0].unavailable,true);
  assert.equal(joinDecor(map,[{...box,rev:'old'}])[0].unavailable,true);
  assert.equal(joinDecor(map,[box])[0].gold,100);
});

test('Décor · même coffre, deux demandes ou onglets : le second dépôt est refusé', () => {
  const deposit = decorResult(map,box,'use','one');
  const opened = {...map,...deposit.patch};
  assert.equal(opened.decor[0].state,'done');
  assert.equal(decorResult(opened,box,'use','two'),null);
  assert.equal(decorResult(opened,joinDecor(opened,[box])[0],'use','three'),null);
  assert.equal(decorChange(opened,box,null),null);
  assert.equal(decorChange(map,null,box),null);
  assert.equal(decorResult(page,box,'use','gone'),null);
  assert.equal(map.decor[0].state,'ready');
  assert.equal(decorResult(map,box,'use','otherGroup').patch.decor[0].state,'done');
});

test('Décor · position, contrôle, instance, visibilité et validation du jet au moment de la décision', () => {
  assert.equal(requestIssue(log,env),'');
  assert.equal(decorThreshold(log,box).pass,false);
  assert.equal(decorThreshold({...log,rollResult:15},box).pass,true);
  for (const patch of [{controls:false},{actor:{...actor,col:3}},{actor:{...actor,type:'enemy'}},
    {actor:{...actor,pageId:'ailleurs'}},{actor:{...actor,visible:false}},{skills:[]},
    {item:{...box,stamp:'used'}},{item:{...box,hidden:true}},{item:{...box,rev:'other'}},
    {item:{...box,row:6}},{item:undefined},{page:{...page,sceneVersion:{instance:'recreated'}}}]) {
    assert.ok(requestIssue(log,{...env,...patch}));
  }
  for (const patch of [{simulated:true},{authorId:''},{_optimistic:true},{tokenId:'b'},
    {decorOutcome:'Non'},{gmOnly:true},{rollResult:NaN},{type:'chat'},{rollSkill:'Saut'},{rollKind:'ability'}]) {
    assert.ok(requestIssue({...log,...patch},env));
  }
  assert.equal(decorActor({...actor,col:-1},page,dims),false);
  assert.equal(withinReach({...box,col:4},actor,{w:2,h:1},page),true);
  assert.equal(withinReach(box,actor,dims,{...page,walls:[{type:'wall',x1:3,x2:3,y1:4,y2:5}]}),false);
});

test('Décor · fouille sans fuite : la découverte ne désamorce pas le piège', () => {
  const request = decorRequest(page,actor,null);
  assert.deepEqual(request,{pageId:'port',instance:'groupe',actorId:'a',col:2,row:4,search:true});
  const search = {...log,decorRequest:request,rollSkill:'Perception',rollStat:'SAG'};
  assert.equal(requestIssue(search,{...env,item:trap}),'');
  assert.equal(decorThreshold(search,trap).dd,14);
  assert.equal(decorThreshold(search,trap).pass,false);
  assert.equal(decorResult(page,trap,'use','wrong'),null);
  const discovered = decorResult(page,trap,'reveal','found');
  const publicTrap = discovered.patch.decor[0];
  assert.equal(publicTrap.state,'ready');
  assert.equal(publicTrap.secret,undefined);
  assert.equal(publicTrap.detect,undefined);
  const updated = {...page,...discovered.patch};
  const known = joinDecor(updated,[trap])[0];
  assert.equal(known.hidden,false);
  assert.equal(decorResult(updated,known,'use','defused').patch.decor[0].state,'done');
  assert.equal(decorResult(updated,known,'trigger','ouch').patch.decor[0].state,'triggered');
  assert.equal(decorResult(updated,trap,'reveal','again'),null);
});

test('Décor · levier réutilisable, une seule inversion par demande et par porte', () => {
  const d = {type:'door',id:'wood',locked:true,open:false};
  const item = {...box,kind:'lever',wallId:'wood',mode:'toggle'};
  const start = {...page,decor:[publicDecor(item)],walls:[{...d,id:'iron'},d]};
  const a = decorResult(start,item,'use','1');
  assert.equal(a.patch.walls[0].locked,true);
  assert.equal(a.patch.walls[1].locked,false);
  assert.equal(a.patch.walls[1].open,true);
  const now = {...start,...a.patch};
  assert.equal(decorResult(now,item,'use','stale'),null);
  assert.equal(decorResult(now,a.next,'use','2').patch.walls[1].open,false);
  assert.equal(decorResult({...now,walls:[]},a.next,'use','3'),null);
});

test('Décor · saisie invalide, article sans quantité, scène absente, seuil et passage', () => {
  const env = {page,pages:{port:page,village:{id:'village'}},skills:[check]};
  assert.equal(decorIssue(box,env),'');
  for (const patch of [{gold:-2},{gold:0,items:[]},{items:[{itemId:'id',qty:0}]},{title:' '},
    {kind:'passage',pageId:'missing'},{kind:'passage',pageId:page.id},{kind:'inspect'},{col:16},
    {check:{...check,dd:0}},{check:{...check,dd:31}}]) assert.ok(decorIssue({...box,...patch},env));
  const passage = {...box,kind:'passage',pageId:'village'};
  assert.equal(decorIssue(passage,env),'');
  assert.equal(publicDecor(passage).pageId,undefined);
  const map = {...page,decor:[publicDecor(passage)]};
  const result = decorResult(map,passage,'use','one');
  assert.ok(result.outcome.includes('Passage emprunté'));
  assert.equal(result.patch,undefined);
  assert.deepEqual(decorResult(map,passage,'use','two'),result);
  assert.equal(decorResult(map,{...passage,rev:'old'},'use','three'),null);
  assert.equal(decorResult({...map,decor:[]},passage,'use','four'),null);
});

test('Décor · premier mouvement après la pose et alerte privée conservée au retour du MJ uniquement', t => {
  const memory = new Map(), notices = [], badge = {};
  const fake = {
    window:new EventTarget(),
    document:{querySelector:() => ({toggleAttribute(){},classList:{toggle:(k,v)=>{badge[k]=v;}}})},
    localStorage:{getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)},
  };
  for (const [k,v] of Object.entries(fake)) {
    const old = Object.getOwnPropertyDescriptor(globalThis,k);
    Object.defineProperty(globalThis,k,{configurable:true,value:v});
    t.after(()=>{ if (old) Object.defineProperty(globalThis,k,old); else delete globalThis[k]; });
  }
  const old = {isAdmin:STATE.isAdmin,user:STATE.user,currentPage:STATE.currentPage};
  t.after(()=>Object.assign(STATE,old));
  Object.assign(STATE,{currentPage:'vtt',user:{uid:'gm'},isAdmin:true});
  const scope = {adventure:'av',uid:'gm',pageId:page.id,instance:page.sceneVersion.instance};
  const key = decorKey(scope);
  const VS = {layers:{},activePage:page,session:{activePageId:page.id}};
  let col = 2;
  const init = () => createDecor({VS,aid:()=>scope.adventure,notify:text=>notices.push(text),
    board:() => ({actors:new Map([['a',{name:'Eryndor'}]]),after:new Map([['a',{col,row:4,...dims}]])}),
  });
  const first = init();
  memory.set(key,JSON.stringify([trap]));
  first.scene();
  col = 3;
  first.observe();
  first.observe();
  assert.equal(notices.length,1);
  assert.match(notices[0],/Eryndor/);
  first.stop();
  const second = init();
  assert.equal(badge['has-alert'],true);
  assert.equal(notices.length,1);
  VS.session.activePageId = null;
  second.observe();
  assert.equal(badge['has-alert'],false);
  VS.session.activePageId = page.id;
  second.observe();
  assert.equal(badge['has-alert'],true);
  copyDecor({...scope,source:page,pageId:'b'});
  const copy = decorKey({...scope,pageId:'b'});
  assert.ok(memory.has(copy));
  assert.equal(memory.has(copy+':crossings'),false);
  second.stop();
  STATE.isAdmin = false;
  const player = init();
  col = 2;
  player.observe();
  col = 3;
  player.observe();
  assert.equal(notices.length,1);
  player.stop();
});
