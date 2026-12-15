import test from 'node:test';
import assert from 'node:assert/strict';
import { incomingTraits, keepInnateEffect, reactionKeys, reactionUses, creatureRegen, activeAuras, auraCondition, inAura, supportsPack, creatureUseKey, creatureUsage, spendCreatureUse, pendingRecharges, rechargeCreature } from '../assets/js/features/vtt/vtt-creature-uses.js';
import { tokenActiveEffects, roundEffects } from '../assets/js/features/vtt/vtt-token-visual.js';
import { creatureTraitState } from '../assets/js/features/vtt/vtt-creature-sheet.js';
import { changedFields, reversibleFields, captureCounters, restoreCounters } from '../assets/js/features/vtt/vtt-action-effects.js';

test('aura : pas de tour pour un pion à 0 PV, en réserve ou dont la durée vient de finir', () => {
  const beast = { pvMax:20, traits:[{nom:'Feu',quand:{k:'debut'},fx:[{k:'aura',f:'4',rayon:1}]}] };
  const t = {id:'a',pageId:'s',type:'enemy',summonExpiresAtRound:5};
  assert.deepEqual(activeAuras({...t,hp:0},beast,5),[]);
  assert.deepEqual(activeAuras({...t,pageId:null},beast,5),[]);
  assert.deepEqual(activeAuras(t,beast,6),[]);
  const [aura] = activeAuras(t,beast,5);
  assert.equal(aura.nom,'Feu');
  const pj = {...t,id:'b',type:'player'};
  assert.ok(inAura(t,pj,aura,5,()=>1));
  assert.equal(inAura(t,pj,aura,5,()=>2),false);
  assert.equal(inAura(t,{...pj,summonExpiresAtRound:4},aura,5,()=>0),false);
  assert.equal(inAura(t,{...pj,pageId:'x'},aura,5,()=>0),false);
  const ally = { ...t, type:'npc' };
  assert.equal(inAura(ally,pj,aura,5,()=>1),false);
});

test('meute : exclure les autres scènes, les adversaires, le lanceur, les K.O. et les invocations expirées', () => {
  const beast = {id:'a',pageId:'s',type:'enemy'};
  const pj = {id:'pj',type:'player',pageId:'s'};
  const can = (actor,friend) => supportsPack({id:'b',pageId:'s',type:actor.type,hp:3,...friend},
    actor,actor.id === 'a' ? pj : beast,5,t=>!t.far,t=>t.hp);
  assert.ok(can(beast,{}));
  assert.ok(can(pj,{type:'npc'}));
  for (const patch of [{pageId:'x'},{pageId:null},{type:'npc'},{id:'a'},{hp:0},{summonExpiresAtRound:4},{far:true}]) {
    assert.equal(can(beast,patch),false);
  }
  assert.ok(can(beast,{summonExpiresAtRound:5}));
});

test('aura : pas de jet en double pour un état encore actif, une immunité reste prioritaire', () => {
  const effects = { lent:{label:'Entrave'} };
  const t = { conditions:[{id:'lent',expiresAtRound:4}] };
  const aura = {etat:'lent'};
  assert.equal(auraCondition(t,aura,4,effects,()=>null), null);
  assert.equal(auraCondition(t,aura,5,effects,()=>({ k:'imm' })), null);
  assert.equal(auraCondition(t,aura,5,effects,()=>null), effects.lent);
});

const claws = {id:'a1',nom:'Griffes',usage:{k:'combat',v:3}};
const breath = {id:'a2',nom:'Souffle',usage:{k:'recharge',v:5}};
const rows = [claws,breath];
const combat = {active:true, techniqueCombatKey:123, round:2};
const opt = (w, idx) => ({id:'beast_arme_'+idx,beastKey:creatureUseKey(w,idx),beastUsage:w.usage});

test('déplacer une attaque conserve ses charges et ne débloque pas ses voisines', () => {
  const token = {};
  for (const [w,i] of [[claws,0],[claws,0],[breath,1]]) {
    Object.assign(token,spendCreatureUse(token,opt(w,i),combat,rows).patch);
  }
  assert.equal(creatureUsage(token,opt(claws,1),combat).remaining,1);
  assert.equal(creatureUsage(token,opt(breath,0),combat).blocked,true);
  assert.equal(creatureUsage(token,opt(breath,0),{active:false}).blocked,false);
  assert.equal(creatureUsage(token,opt(claws,0),{...combat,techniqueCombatKey:456}).remaining,3);
  assert.equal(spendCreatureUse(token,opt(claws,0),{active:false},rows),null);
});

test('ancien combat : la première dépense migre les compteurs ; annuler ne rend qu’une charge', () => {
  const token = { beastCombatUses:{beast_arme_0:2}, beastCombatKey:123 };
  assert.equal(creatureUsage(token,opt(claws,0),combat).remaining,1);
  const spend = spendCreatureUse(token,opt(claws,0),combat,rows);
  assert.deepEqual(token.beastCombatUses,{beast_arme_0:2});
  const counters = captureCounters({...token,...spend.before},spend.patch,{combat});
  Object.assign(token,spend.patch);
  assert.equal(creatureUsage(token,opt(claws,1),combat).blocked,true);
  assert.deepEqual(restoreCounters(token,counters,{combat:{...combat,techniqueCombatKey:124}}),{});
  Object.assign(token,restoreCounters(token,counters,{combat}));
  assert.equal(creatureUsage(token,opt(claws,1),combat).remaining,1);
});

test('la recharge tire le bon dé après déplacement et ne notifie pas une capacité supprimée', () => {
  const spent = spendCreatureUse({},opt(breath,1),combat,rows).patch.beastRecharge;
  const reversed = [breath,claws];
  assert.deepEqual(pendingRecharges(spent,reversed),[{ key:'naturelle_a2',name:'Souffle',threshold:5,pending:spent.naturelle_a2 }]);
  assert.equal(rechargeCreature(spent,reversed,()=>4),null);
  assert.deepEqual(rechargeCreature(spent,reversed,()=>5),{next:{},ready:[{name:'Souffle',d6:5}]});
  assert.equal(rechargeCreature(spent,null,()=>assert.fail()),null);
  assert.deepEqual(rechargeCreature(spent,[claws],()=>assert.fail()),{next:{},ready:[]});
  assert.deepEqual(rechargeCreature({beast_arme_1:true},rows,()=>6),{next:{},ready:[{name:'Souffle',d6:6}]});
});

test('créature importée sans identifiants : les utilisations existantes restent lisibles', () => {
  const old = {...breath,id:undefined};
  const source = {beast_arme_0:true};
  assert.equal(creatureUsage({beastRecharge:source},opt(old,0),combat).blocked,true);
  assert.equal(rechargeCreature(source,[old],()=>4),null);
  assert.equal(rechargeCreature(source,[old],()=>5).ready[0].name,'Souffle');
});

test('coup reçu d’un joueur : riposte et survie dans les effets, une seule fois par combat, annulables', () => {
  const combat = {active:true, techniqueCombatKey:'test', effectRound:4};
  const poison = {type:'dot',formula:'3',expiresAtRound:6};
  const token = {buffs:[poison], beastTraitCombatKey:'test', beastTraitUses:{jsrate_2:2}};
  const rp = {key:'touchee_0',usages:1};
  const resistance = {key:'jsrate_2',usages:3};
  const trait = {quand:{k:'touchee'},fx:[{k:'riposte'}],usages:1};
  const hit = incomingTraits(token,combat);
  assert.equal(hit.use(rp),true);
  assert.equal(hit.use({key:'zero_1',usages:1}),true);
  assert.equal(hit.use(resistance),true);
  assert.equal(hit.left(resistance),0);
  assert.equal(hit.use(rp),false);
  assert.deepEqual(Object.keys(hit.patch()),['buffs']);
  const now = {...token,...hit.patch()};
  assert.deepEqual(token.buffs,[poison]);
  assert.deepEqual(reactionUses(now,combat),{touchee_0:1,zero_1:1,jsrate_2:3});
  assert.equal(tokenActiveEffects(now,{},4).length,1);
  assert.equal(creatureTraitState(trait,0,now,{},combat),'Épuisée');
  const next = incomingTraits(now,{...combat,effectRound:5});
  assert.equal(next.use(rp),false);
  assert.equal(next.use(resistance),false);
  assert.equal(next.patch(),null);
  const started = {...combat,techniqueCombatKey:'next'};
  assert.deepEqual(reactionUses(now,started),{});
  assert.equal(creatureTraitState(trait,0,now,{},started),'1/1');
  const again = incomingTraits(now,started);
  assert.equal(again.use(rp),true);
  assert.equal(again.patch().buffs.length,2);
  const rollback = reversibleFields(changedFields(token,now),now,[]);
  assert.deepEqual(rollback.buffs,[poison]);
});

test('régénération : seul un élément bloquant infligé suspend le soin, pour une seule échéance', () => {
  const trait = {nom:'Croissance',quand:{k:'debut'},fx:[{k:'regen',v:3,sauf:['feu']}]};
  const traits = [trait];
  const combat = {active:true,round:2,effectRound:11};
  const pawn = {hp:21,maxHp:32};
  const hit = incomingTraits(pawn,combat);
  hit.damage(traits,[{resolved:0,damageTypeId:'feu'},{resolved:3,damageTypeId:'lumiere'}]);
  assert.equal(hit.patch(),null);
  const fire = [{resolved:2,damageTypeId:'feu'}];
  hit.damage(traits,fire);
  const after = {...pawn,...hit.patch()};
  assert.equal(keepInnateEffect(after.buffs[0],combat,11),true);
  assert.equal(keepInnateEffect(after.buffs[0],combat,12),false);
  assert.equal(creatureRegen(after,traits,11)[0].blocked,true);
  assert.equal(creatureTraitState(trait,0,after,{},combat),'Bloquée ce tour');
  assert.equal(roundEffects(after,{},11,null,traits)[0].next,'Bloquée');
  assert.equal(roundEffects(after,{},12,null,traits)[0].next,'Soin +3 PV');
  assert.equal(roundEffects(after,{},11).length,0);
  const again = incomingTraits(after,combat);
  again.damage(traits,fire);
  assert.equal(again.patch(),null);
  assert.equal(creatureRegen({dmgTypesSinceTurn:['feu']},traits,11)[0].blocked,true);
});

test('retirer une capacité du bestiaire ne doit ni offrir une seconde riposte ni épuiser sa remplaçante', () => {
  const trait = {nom:'Frisson',quand:{k:'touchee'},fx:[{k:'riposte'}],usages:1};
  const combat = {active:true,techniqueCombatKey:'test'};
  const first = incomingTraits({},combat,[{quand:{k:'debut'}},trait]);
  assert.ok(first.use({key:'touchee_1',usages:1}));
  const pawn = first.patch();
  const after = [{...trait,carnetId:'1'}, {...trait,carnetId:'nouvelle'}];
  const next = incomingTraits(pawn,combat,after);
  assert.equal(next.use({key:'touchee_0',usages:1}),false);
  assert.equal(next.use({key:'touchee_1',usages:1}),true);
  const keys = reactionKeys(after);
  const charges = {keys,uses:reactionUses(pawn,combat,keys)};
  assert.equal(creatureTraitState(after[0],0,pawn,{},combat,charges),'Épuisée');
  assert.equal(creatureTraitState(after[1],1,pawn,{},combat,charges),'1/1');
  assert.equal(next.patch().buffs.length,2);
  const legacy = {beastTraitCombatKey:'test',beastTraitUses:{touchee_1:1}};
  assert.equal(incomingTraits(legacy,combat,after).use({key:'touchee_1',usages:1}),false);
});
