import test from 'node:test';
import assert from 'node:assert/strict';
import {
  captureFight, changedVitals, combatHold, frozenPawn, matchFighters, pausePatch, releaseHold, resumeDelta, resumeFight, sameFight,
} from '../assets/js/features/vtt/vtt-combat-hold.js';
import { sceneRemovalPlan } from '../assets/js/features/vtt/vtt-scene-state.js';
import { isTurnFinished, normalizeTurnFlags } from '../assets/js/features/vtt/vtt-turn-flags.js';
import { turnClockValue } from '../assets/js/features/vtt/vtt-clock.js';
import { effectTurnsLeft } from '../assets/js/features/vtt/vtt-effect-clock.js';

const page = {id:'a', cols:18,rows:24,sceneVersion:{groupId:'og',group:'OG',missionId:'m1',instance:'one'}};
const session = {
  activePageId:'a',live:true,statsSessionKey:'s1',playerPages:{x:'a',y:'b'},
  combat:{active:true,round:4,turnEpoch:17,effectRound:20,turnSeconds:60,turnStartedAt:5000,turnElapsedMs:500,
    activeTokenId:'hero',turnOrders:{a:['beast','hero'],b:['b']},techniqueCombatKey:461},
};
const hero = {pageId:'a',type:'player',characterId:'p1',id:'hero',col:2,row:4,
  hp:22,pm:19,ownerId:'person',visible:true,turnEpoch:17,attackedThisTurn:true,
  movedCells:3,moveOrigin:{col:1,row:2},conditions:[{id:'gel',expiresAtRound:21},{id:'blind',expiresAtRound:null}],
  spellCooldowns:{spell:23},techniqueCooldowns:{swing:22},buffs:[{startRound:19,totalDuration:4,bonus:2}]};
const beast = {pageId:'a',type:'enemy',beastId:'b',id:'beast',col:4,row:5,hp:0,pm:0,
  turnEpoch:16,attackedThisTurn:true,turnDoneEpoch:17,beastRecharge:{a:true}};
const tokens = [hero,beast,{id:'minion',pageId:'a',type:'npc',col:1,row:3,summonOwnerId:'hero',summonExpiresAtRound:20},
  {...hero,id:'elsewhere',pageId:'b'}];
const drawings = [{pageId:'a',id:'zone',type:'spellzone',startRound:18,expiresAtRound:21},
  {pageId:'b',type:'spellzone'},{pageId:'a',type:'line'}];
const capture = () => captureFight({session,page,tokens,drawings,now:11500});
const paused = () => ({...session,...pausePatch(session,capture(),'fight-test')});

test('reprise : aucun écho d’écriture sur les pions intacts, y compris les drapeaux périmés', () => {
  const saved = capture();
  const result = resumeFight(paused(),saved,matchFighters(saved,page,tokens,drawings));
  const [pj,enemy,pet] = result.members.map(t=>t.patch);
  assert.deepEqual(resumeDelta(tokens[2],pet),{});
  assert.deepEqual(resumeDelta(beast,enemy),{turnDoneEpoch:18});
  assert.deepEqual(resumeDelta(hero,pj),{turnEpoch:18});
  const between = {...hero,turnEpoch:16,bonusActionThisTurn:true,row:2};
  const patch = resumeDelta(between,pj);
  assert.deepEqual(patch,{turnEpoch:18,row:4,bonusActionThisTurn:false});
  assert.equal(normalizeTurnFlags({...between,...patch},18).attackedThisTurn,true);
  const legacy = {...tokens[2],reactionThisTurn:true};
  assert.deepEqual(resumeDelta(legacy,pet),{reactionThisTurn:false});
});

test('les ressources des fiches nécessitent un choix explicite, sans écraser une fiche ou un inventaire', () => {
  const saved = captureFight({session,page,tokens,drawings,vitals:() => ({hp:0,pm:5,garde:2,or:666})});
  const copy = saved.members[0];
  assert.deepEqual(copy.linked,{hp:0,pm:5,garde:2});
  assert.equal(copy.values.hp,undefined);
  assert.deepEqual(changedVitals([copy,copy],()=>({hp:9,pm:5,garde:2})),[
    {id:'hero',characterId:'p1',npcId:'',values:{hp:{now:9,saved:0}}},
  ]);
  assert.deepEqual(changedVitals([copy],()=>null),[]);
});

test('suspendre retire le partage de cette scène seulement et ne touche ni à la séance ni aux fiches', () => {
  const saved = capture(), s = paused();
  assert.equal(s.combat.active,false);
  assert.equal(s.activePageId,null);
  assert.equal(s.statsSessionKey,'s1');
  assert.equal(s.live,true);
  assert.deepEqual(s.playerPages,{y:'b'});
  assert.equal(s.combat.effectRound,20);
  assert.equal(frozenPawn(s,hero),true);
  assert.equal(frozenPawn(s,tokens[3]),false);
  assert.equal(combatHold(s,'a').round,4);
  assert.ok(sceneRemovalPlan('a',[],[],s).reason);
  assert.equal(saved.members.length,3);
  assert.equal(saved.zones.length,1);
  assert.equal(saved.group,'OG');
  for (const key of ['hp','pm','controlDelegates','ownerId']) assert.ok(!(key in saved.members[0].values));
  assert.equal(captureFight({page,session:s,tokens,drawings}),null);
  assert.equal(captureFight({page:{...page,id:'b'},session,tokens,drawings}),null);
});

test('reprise après dix tours ailleurs : horloge monotone, durées et tour individuel intacts', () => {
  const saved = capture(), s = paused();
  s.combat = {...s.combat,turnEpoch:28,effectRound:30,techniqueCombatKey:478};
  const match = matchFighters(saved,page,tokens,drawings);
  const resumed = resumeFight(s,saved,match);
  const {combat} = resumed.session;
  assert.equal(combat.active,true);
  assert.equal(combat.round,4);
  assert.equal(combat.effectRound,30);
  assert.equal(combat.turnEpoch,29);
  assert.equal(combat.techniqueCombatKey,461);
  assert.equal(combat.activeTokenId,'hero');
  assert.deepEqual(combat.turnOrders,session.combat.turnOrders);
  assert.equal(combat.turnPaused,true);
  assert.equal(turnClockValue(combat,1,99999999).remaining,53);
  assert.deepEqual(resumed.session.combatHolds,{});
  const [pj,enemy,pet] = resumed.members.map(r=>r.patch);
  assert.equal(normalizeTurnFlags(pj,29).attackedThisTurn,true);
  assert.equal(pj.movedCells,3);
  assert.deepEqual(pj.moveOrigin,hero.moveOrigin);
  assert.equal(enemy.hp,0);
  assert.equal(enemy.pm,0);
  assert.equal(enemy.attackedThisTurn,false);
  assert.ok(isTurnFinished(enemy,combat));
  assert.equal(pj.conditions[0].expiresAtRound,31);
  assert.equal(pj.conditions[1].expiresAtRound,null);
  assert.equal(effectTurnsLeft(pj.buffs[0],30),3);
  assert.equal(pj.spellCooldowns.spell,33);
  assert.equal(pj.techniqueCooldowns.swing,32);
  assert.equal(pet.summonExpiresAtRound,30);
  assert.deepEqual(resumed.zones,[{id:'zone',patch:{startRound:28,expiresAtRound:31}}]);
  assert.equal(hero.conditions[0].expiresAtRound,21);
});

test('ni réapparition, ni écrasement à la reprise : conflit de scène, de combat ou de pion', () => {
  const saved = capture(), s = paused();
  const changed = [{...hero,characterId:'other'},{...beast,pageId:'b'}];
  const result = matchFighters(saved,page,changed,[]);
  assert.equal(result.missing,3);
  assert.equal(result.missingZones,1);
  assert.equal(matchFighters(saved,{...page,sceneVersion:{instance:'new'}},tokens,drawings),null);
  assert.equal(resumeFight({...s,combat:{active:true}},saved,result),null);
  const resumed = resumeFight(s,saved,result);
  assert.equal(resumed.session.combat.activeTokenId,null);
  assert.deepEqual(resumed.members,[]);
  assert.deepEqual(resumed.zones,[]);
  assert.equal(sameFight(s.combat,{...s.combat,turnEpoch:65}),false);
  assert.deepEqual(releaseHold({combatHolds:{a:1,b:2}},'a'),{combatHolds:{b:2}});
});
