import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  sceneParties, sameVersion, scenePieces, versionId, versionPawn, versionScene, versionDrawing, sharingConflict,
} from '../assets/js/features/vtt/vtt-group-scenes.js';

const link = {group:'Les Égarés',groupId:'g-1',missionId:'m1',mission:'Tour de guet'};

test('une version unique par mission et groupe, pas par libellé ni par date', () => {
  const pageId = versionId('modèle',link);
  assert.match(pageId,/^grp_[\w-]+$/);
  assert.equal(pageId,versionId('modèle',{...link,group:'renommé'}));
  assert.notEqual(pageId,versionId('autre',link));
  assert.notEqual(pageId,versionId('modèle',{...link,missionId:'m2'}));
  assert.notEqual(pageId,versionId('modèle',{...link,groupId:'g-2'}));
});

test('créneaux dédoublés, homonymes distincts, reprise possible après archivage', () => {
  const group = {id:link.groupId,title:link.group,missionId:link.missionId,missionTitle:link.mission};
  const choices = [{group},{group},{group:{...group,missionId:'m2'}},{session:{}}];
  const pages = [{id:'saved',sceneVersion:{...link,sourceId:'src'}},
    {id:'old',sceneVersion:{...link,sourceId:'src',groupId:'g2'}},
    {id:'other',sceneVersion:{...link,sourceId:'elsewhere',groupId:'g3'}}];
  const rows = sceneParties(choices,link,pages,'src');
  assert.equal(rows.length,3);
  assert.equal(rows[0].pageId,'saved');
  assert.equal(rows[0].current,true);
  assert.equal(rows.find(r=>r.groupId==='g2').pageId,'old');
  assert.equal(rows.find(r=>r.missionId==='m2').pageId,'');
  assert.equal(sceneParties([],null,pages,'src').length,2);
  assert.equal(sceneParties([],link,[],'src').length,1);
});

test('la copie ne contient que les pions autonomes et les dessins durables de la scène', () => {
  const enemy = {pageId:'src',type:'enemy',id:'a',hp:0,hpMax:44,pm:5,pmMax:6,tokenSize:2,attackDice:'2d6',ownerId:'joueur',controlDelegates:['x'],
    visible:false,beastId:'b',waveId:'w',encounterId:'p',buffs:[{}],conditions:[{}],attackedThisTurn:true,
    lastAttackerId:'a',turnEpoch:17,createdAt:456};
  const extra = {pageId:'src',type:'npc',improvised:true,id:'b'};
  const drawing = {id:'d',pageId:'src',type:'line',points:[1,2],createdBy:'x',createdAt:88};
  const rows = scenePieces('src',[enemy,extra,{...enemy,characterId:'pj'},{...enemy,npcId:'pnj'},
    {...enemy,type:'player'},{...enemy,pageId:'elsewhere'},{...enemy,summonOwnerId:'a'},
    {...enemy,summonKind:'sentinel'}],[drawing,{...drawing,type:'spellzone'},{...drawing,expiresAtRound:3},
    {...drawing,pageId:'other'}]);
  assert.deepEqual(rows,{pawns:[enemy,extra],drawings:[drawing]});
  const pawn = versionPawn(enemy,'dest');
  assert.equal(pawn.hp,0);
  assert.equal(pawn.pm,5);
  assert.equal(pawn.pmMax,6);
  assert.equal(pawn.tokenSize,2);
  assert.equal(pawn.visible,false);
  assert.equal(pawn.pageId,'dest');
  assert.equal(pawn.attackDice,'2d6');
  assert.equal(pawn.waveId,'w');
  assert.equal(pawn.ownerId,null);
  assert.equal(pawn.attackedThisTurn,false);
  for (const field of ['maxHp','pvMax','pv']) {
    assert.equal(versionPawn({...extra,[field]:18},'dest')[field],18);
  }
  for (const key of ['id','conditions','buffs','controlDelegates','createdAt','turnEpoch','lastAttackerId']) assert.ok(!(key in pawn));
  const copy = versionDrawing(drawing,'dest','mj');
  assert.deepEqual(copy,{pageId:'dest',type:'line',points:[1,2],createdBy:'mj'});
  copy.points[0]=4;
  assert.equal(drawing.points[0],1);
  assert.equal(enemy.ownerId,'joueur');
});

test('le décor est indépendant et une version ne peut pas devenir le modèle par erreur', () => {
  const model = {id:'s',name:'Crypte',order:9,createdAt:400,folder:'Nord',walls:[{open:false}],fogEnabled:true,
    fogOps:[{hide:true}],lightSources:[{x:2}],backgroundImages:[{id:'map'}]};
  const a = versionScene(model,'s',link,1,'instance');
  const b = versionScene(model,'s',{...link,groupId:'g2'},2,'other');
  assert.equal(sameVersion(a,'s',link),true);
  assert.equal(sameVersion(b,'s',link),false);
  assert.equal(a.order,1);
  assert.equal(a.createdAt,undefined);
  assert.equal(a.id,undefined);
  a.walls[0].open=true;
  a.fogOps.pop();
  a.backgroundImages[0].id='changed';
  assert.deepEqual(b.walls,[{open:false}]);
  assert.deepEqual(model.fogOps,[{hide:true}]);
  assert.equal(b.backgroundImages[0].id,'map');
  assert.throws(()=>versionScene(a,'a',link,2,'other'));
});

test('partage : alerte limitée au modèle et à la mauvaise version en séance', () => {
  const page = {id:'src'}, other = {id:'else'};
  const copy = {id:'copy',sceneVersion:{sourceId:page.id,...link}};
  const pages = [page,other,copy], session = {live:true,sessionContext:link};
  assert.equal(sharingConflict(page,pages,session),'model');
  assert.equal(sharingConflict(other,pages,session),'');
  assert.equal(sharingConflict(copy,pages,session),'');
  assert.equal(sharingConflict(copy,pages,{live:false,sessionContext:{groupId:'g2'}}),'');
  assert.equal(sharingConflict(copy,pages,{live:true,sessionContext:{groupId:'g2'}}),'other');
  assert.equal(sharingConflict(copy,pages,{live:true,sessionContext:{...link,missionId:'m2'}}),'other');
});
