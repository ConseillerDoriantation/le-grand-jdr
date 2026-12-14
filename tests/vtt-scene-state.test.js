import test from 'node:test';
import assert from 'node:assert/strict';
import { tokenChange, tokenVisualChanged, sameCharacterData, combinedStep, playerSceneFeed, gmSceneFeed, sceneForViewer, sceneRemovalPlan, sceneLayerChanged } from '../assets/js/features/vtt/vtt-scene-state.js';

test('Fiches : ne redessiner que le pion dont les données affichées changent', () => {
  const avatar = 'data:image/png;base64,' + 'A'.repeat(220000);
  const c = {nom:'Aly', hp:8, niveau:5, portraitUrl:avatar, equipement:{
    main:{image:avatar,traits:[{nom:'Givre',effet:{portee:3}}]},
  }, notesList:[{texte:'Hier'}]};
  const copy = structuredClone(c);
  assert.equal(tokenVisualChanged(c, copy),false);
  assert.equal(sameCharacterData(c, copy),true);
  copy.notesList[0].texte = 'Aujourd’hui';
  assert.equal(tokenVisualChanged(c, copy),false);
  assert.equal(sameCharacterData(c, copy),false, 'le journal ouvert reçoit bien la nouvelle note');
  copy.equipement.main.traits[0].effet.portee++;
  assert.equal(tokenVisualChanged(c, copy),true);
  for (const change of [{uid:'nouveau'},{controlDelegates:['sam']},{controlDelegates:[]},{hp:0},{niveau:6},{portraitUrl:'autre'},{statsBonus:{dex:1}}]) {
    assert.equal(tokenVisualChanged(c, {...c,...change}),true);
  }
  assert.equal(tokenVisualChanged(c,null),true);
  assert.equal(tokenVisualChanged(undefined,c),true);
  assert.equal(sameCharacterData(c, {...c, controlDelegates:['autre']}),false);
});

test('PNJ : suivre le portrait actif sans comparer les images inutilisées', () => {
  const npc = {activePortraitId:'a',portraits:[{id:'a',imageUrl:'actif'},{id:'b',imageUrl:'second'}]};
  const next = structuredClone(npc);
  next.portraits[1].imageUrl = 'remplacement';
  assert.equal(tokenVisualChanged(npc,next),false);
  next.portraits[0].imageUrl = 'recadré';
  assert.equal(tokenVisualChanged(npc,next),true);
  assert.equal(tokenVisualChanged(npc,{...npc,activePortraitId:'b'}),true);
});

test('Pion : flèche puis clic ou annulation, une destination et le bon repli', () => {
  const origin = {col:2,row:4};
  const patch = {col:3,row:4,turnEpoch:10,moveOrigin:origin,movedCells:1};
  const current = {...patch,pageId:'carte'};
  const pending = {pageId:current.pageId,patch,confirmed:{...origin,movedCells:0,turnEpoch:undefined}};
  const next = {col:5,row:4,movedCells:3};
  const step = combinedStep(current,next,pending);
  assert.deepEqual(step.patch,{...patch,...next});
  assert.equal(step.previous.col,2);
  assert.equal(step.previous.turnEpoch,undefined);
  assert.equal(step.previous.movedCells,0);
  assert.equal(combinedStep(current,{...origin,moveOrigin:null},pending).patch.moveOrigin,null);
  assert.equal(combinedStep(current,next,null).previous.col,3);
  assert.equal(combinedStep({...current,pageId:'autre'},next,pending).previous.col,3);
  assert.equal(combinedStep(current,{...next,turnEpoch:11},pending).previous.col,3);
});

test('Pion : séparer un pas, une confirmation et un changement de fiche ou de droits', () => {
  const active = {id:'p',pageId:'x',ownerId:'a',controlDelegates:['b'],conditions:[{id:'a',rounds:2}],col:3,row:4,visible:true};
  const move = {...structuredClone(active),row:5,movedCells:1,moveOrigin:{col:3,row:4}};
  assert.equal(tokenChange(null, active),'full');
  assert.equal(tokenChange(active, move),'move');
  assert.equal(tokenChange(move, structuredClone(move)),'same');
  assert.equal(tokenChange(active, {...move,turnEpoch:0}),'move');
  assert.equal(tokenChange(active, {...active,turnEpoch:1}),'full');
  assert.equal(tokenChange(active, {...move,turnEpoch:1,attackedThisTurn:false}),'full');
  assert.equal(tokenChange(move, active),'move');
  for (const change of [{hp:12},{pageId:null},{visible:false},{ownerId:'b'},{controlDelegates:[]},
    {turnDoneEpoch:3},{conditions:[{id:'a',rounds:1}]},{imageUrl:'/portrait'},{tokenW:2}]) {
    assert.equal(tokenChange(active, {...move,...change}), 'full');
  }
});

test('suppression : réserver les personnages, cibler les seuls éléments de la scène', () => {
  const pawns = [
    {id:'a',pageId:'x',type:'player'}, {id:'b',pageId:'x',type:'npc'},
    {id:'c',pageId:'x',type:'enemy'}, {id:'d',pageId:'y',type:'enemy'},
    {id:'e',pageId:'x',type:'enemy',npcId:'m'}, {id:'f',pageId:'y',summonOwnerId:'a'},
  ];
  const art = [{id:'old',pageId:'x'}, {id:'other',pageId:'y'}];
  assert.deepEqual(sceneRemovalPlan('x',pawns,art,{activePageId:'y'}),{reserve:['a','b','e'],erase:['c'],art:['old']});
});

test('suppression : refuser une scène partagée, une invocation ou un tour actif', () => {
  const block = (session,pawn = {}) => !!sceneRemovalPlan('x',[{id:'p',pageId:'x',...pawn}],[],session).reason;
  assert.ok(block({activePageId:'x'}));
  assert.ok(block({playerPages:{u:'x'}}));
  assert.ok(block({combat:{active:true,activeTokenId:'p'}}));
  assert.ok(block({},{summonKind:'invocation'}));
  assert.equal(block({combat:{active:false,activeTokenId:'p'}}),false);
});

test('l’actualisation de la scène distingue les fonds des portes et de leur état', () => {
  const img = {url:'a',x:10,y:15}, other = {...img,url:'b'};
  assert.equal(sceneLayerChanged(undefined,[]),false);
  assert.equal(sceneLayerChanged([img],[{y:15,x:10,url:'a'}]),false);
  assert.equal(sceneLayerChanged([img],[{...img,x:20}]),true);
  assert.equal(sceneLayerChanged([img,other],[other,img]),true);
  assert.equal(sceneLayerChanged([{id:'door',open:true}],[{id:'door',open:false}]),true);
  assert.equal(sceneLayerChanged([{id:'door',open:false}],[]),true);
});

const pages = { secret:{ id:'secret',order:0 }, inn:{ id:'inn',order:1 }, room:{ id:'room',order:2 } };
const base = { pages, uid:'u', session:{ activePageId:'inn' }, pagesReady:true, sessionReady:true };

test('La liste des scènes et la séance peuvent arriver dans les deux ordres', () => {
  for (const key of ['pagesReady', 'sessionReady']) {
    assert.equal(sceneForViewer({ ...base,[key]:false }).status, 'loading');
  }
  assert.equal(sceneForViewer(base).page, pages.inn);
  assert.equal(sceneForViewer({ ...base,session:{} }).status, 'waiting');
  assert.equal(sceneForViewer({ ...base,session:{activePageId:'removed'},current:'secret' }).status, 'waiting');
});

test('Le joueur suit son affectation, jamais les aperçus du MJ', () => {
  const personal = { ...base,current:'secret',startingScene:'secret',session:{ ...base.session,playerPages:{u:'room'} } };
  assert.equal(sceneForViewer(personal).page, pages.room);
  assert.equal(sceneForViewer({ ...personal,uid:'b' }).page, pages.inn);
  assert.equal(sceneForViewer({ ...personal,pages:{inn:pages.inn} }).page, pages.inn);
});

test('Le MJ peut ouvrir sa préparation sans envoyer le groupe sur la carte', () => {
  const gm = { ...base,admin:true };
  assert.equal(sceneForViewer(gm).page, pages.inn);
  assert.equal(sceneForViewer({ ...gm,current:'secret' }).page, pages.secret);
  assert.equal(sceneForViewer({ ...gm,startingScene:'room',current:'secret' }).page, pages.room);
  assert.equal(sceneForViewer({ ...gm,session:{} }).page, pages.secret);
  assert.equal(sceneForViewer({ ...gm,pages:{} }).status, 'empty');
  assert.equal(gm.session.activePageId,'inn');
});

test('partage joueur : un document, repli seulement si nécessaire, aucun retour tardif', () => {
  const calls = [], open = new Map(), shown = [];
  const feed = playerSceneFeed((id, cb) => {
    calls.push(id);
    open.set(id, cb);
    return () => open.delete(id);
  }, page => shown.push(page));
  const select = (mine, common) => feed.sync({ playerPages:{ a:mine }, activePageId:common }, 'a');
  select('room', 'inn');
  assert.equal(shown.at(-1), undefined);
  const old = open.get('room');
  old(pages.room);
  select('room','secret');
  select('room','secret');
  assert.deepEqual(calls, ['room']);
  assert.equal(shown.at(-1), pages.room);
  old(null);
  assert.deepEqual(calls, ['room', 'secret']);
  open.get('secret')(pages.secret);
  assert.equal(shown.at(-1), pages.secret);
  old(pages.room);
  assert.deepEqual([...open.keys()], ['room']);
  select(null, 'inn');
  open.get('inn')(pages.inn);
  old(pages.room);
  assert.equal(shown.at(-1), pages.inn);
  assert.deepEqual([...open.keys()], ['inn']);
  feed.pause();
  assert.equal(open.size, 0);
  select(null, 'inn');
  assert.equal(calls.length, 4);
  select('invalid/path', null);
  assert.equal(shown.at(-1), null);
  assert.equal(open.size, 0);
});

function simulatedGm() {
  const events = [], failures = [];
  let receive, respond;
  const feed = gmSceneFeed({
    listen(id, next) {
      events.push('suivi ' + id);
      receive = next;
      return () => events.push('fin ' + id);
    },
    catalog(next, fail) {
      events.push('liste');
      respond = (cache = false) => next({metadata:{fromCache:cache}}, false);
      failures.push(fail);
      return () => events.push('fin liste');
    },
    show:p => events.push('vue ' + p.id),
    showCatalog:(_,first) => events.push(first ? 'initiale' : 'delta'),
    error:e => events.push(e.message),
  });
  return {feed,events,failures,emit:p => receive(p),reply:cache => respond(cache)};
}

test('MJ compact : retirer puis repartager la scène ne réabonne pas le catalogue', () => {
  const {feed,events,emit} = simulatedGm();
  feed.sync('port');
  emit({id:'port'});
  feed.sync(null);
  feed.sync('port');
  assert.deepEqual(events,['suivi port','vue port']);
});

test('MJ compact : une seule scène jusqu’à réception de la bibliothèque, sans double flux', async () => {
  const {feed,events,emit,reply} = simulatedGm();
  feed.sync('port');
  feed.sync('port');
  emit({id:'port'});
  const request = feed.expand();
  assert.equal(feed.expand(),request);
  reply(true);
  emit({id:'port'});
  assert.deepEqual(events,['suivi port','vue port','liste','vue port']);
  reply();
  assert.ok(await request);
  emit({id:'après relais'});
  reply();
  feed.stop();
  reply();
  assert.deepEqual(events.slice(4),['fin port','initiale','delta','fin liste']);
});

test('MJ compact : une scène supprimée ou un partage modifié ouvre le catalogue une seule fois', async () => {
  for (const reason of ['absente','modifiée']) {
    const {feed,events,emit,reply} = simulatedGm();
    feed.sync('port');
    if (reason === 'absente') emit(null);
    else feed.sync('colline');
    feed.sync('forêt');
    assert.deepEqual(events,['suivi port','liste']);
    reply();
    assert.equal(await feed.expand(),true);
    feed.stop();
  }
});

test('MJ compact : une navigation en attente est annulée à la sortie, le catalogue peut être relancé', async () => {
  const {feed,events,failures,reply} = simulatedGm();
  const early = feed.sync('invalid/path');
  failures[0](new Error('interrompu'));
  assert.equal(await early,false);
  const retry = feed.expand();
  feed.stop();
  reply();
  assert.equal(await retry,false);
  assert.deepEqual(events,['liste','interrompu','liste','fin liste']);
});
