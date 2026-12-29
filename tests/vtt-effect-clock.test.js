import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { effectRound, summonExpired, periodicFormula, periodicHealShares, effectIsActive, effectTurnsLeft, resolvePendingDuration } from '../assets/js/features/vtt/vtt-effect-clock.js';
import { tokenActiveEffects, tokenBuffLabel } from '../assets/js/features/vtt/vtt-token-visual.js';
import { creatureRegen, isInnateEffect, keepInnateEffect } from '../assets/js/features/vtt/vtt-creature-uses.js';
import { roundTurnReset, nextTurnEpoch } from '../assets/js/features/vtt/vtt-turn-flags.js';
import { frozenPawn, combatHold } from '../assets/js/features/vtt/vtt-combat-hold.js';
import { sameCharacterData } from '../assets/js/features/vtt/vtt-scene-state.js';

// Vraies transitions MJ + mise à jour des documents en mémoire. Aucun accès Firebase.
const turns = readFileSync(new URL('../assets/js/features/vtt/vtt-combat-turns.js', import.meta.url), 'utf8');
function table(combat, data, hooks = {}) {
  const VS = { session: { combat }, tokens: { pj: { data } } };
  const writes = [], zones = [], breaks = [];
  const ctx = {
    sameCharacterData,
    VS, creatureRegen, isInnateEffect, keepInnateEffect, STATE:{ isAdmin:true }, tokenBuffLabel, effectRound, summonExpired, periodicFormula, periodicHealShares, effectIsActive, resolvePendingDuration, nextTurnEpoch, roundTurnReset,
    TURN_EPOCH_ENABLED:true, db:{}, _sesRef:()=>'session', _tokRef:id=>id, deleteField:()=>null,
    setDoc:async (_, patch) => { VS.session.combat = { ...VS.session.combat, ...patch.combat }; },
    writeBatch:() => ({
      update(id, patch) { writes.push(id); Object.assign(VS.tokens[id].data, patch); },
      delete(id) { writes.push(id); delete VS.tokens[id]; },
      commit:async () => {},
    }),
    CONDITION_BY_ID:{}, _live:t=>t, newTurnClock:()=>({}), serverTimestamp:()=>1,
    _applyTurnEpoch:()=>{}, _requestPlayerReserve:()=>null, _vttApplyBeastAuras:()=>[],
    _vttExpireSpellZones:turn=>zones.push(turn), _persistInvocationState:()=>{},
    _vttBreakConcentrationEffects:id=>breaks.push(id), _renderCombatTrackerSoon:()=>{}, showNotif:()=>{},
    frozenPawn, combatHold, ...hooks,
  };
  runInNewContext(turns.slice(turns.indexOf('function _turnResetPatch')).replaceAll('export ', ''), ctx);
  return { VS, writes, zones, breaks, toggle:ctx._vttToggleCombat, next:ctx._vttNextRound,
    durations:()=>tokenActiveEffects(data, {}, effectRound(VS.session.combat)).map(e=>e.turnsLeft) };
}

test('une autre scène en combat ne consomme aucun effet, soin, recharge ou invocation de la scène suspendue', async () => {
  const t = table({active:true,round:7,turnEpoch:15},{pageId:'paused',id:'pj',summonExpiresAtRound:1,
    beastId:'a',beastRecharge:{ab:true},buffs:[{type:'dot'}],conditions:[{id:'gel',expiresAtRound:3}]});
  t.VS.session.combatHolds = {paused:{round:2}};
  t.VS.activePage = {id:'other'};
  await t.next();
  assert.equal(t.VS.session.combat.round,8);
  assert.deepEqual(t.writes,[]);
  t.VS.activePage = {id:'paused'};
  await t.next();
  assert.equal(t.VS.session.combat.round,8);
});

test('arrêt au round 11 : conserver les 2 tours restants, même après trois reprises et une reconnexion', async () => {
  const data = { id:'pj', turnEpoch:12, conditions:[{id:'gel', expiresAtRound:12}, {id:'permanent'}],
    buffs:[{type:'ca', expiresAtRound:12}, {type:'mana', startRound:10, totalDuration:3}] };
  const t = table({active:true, round:11, turnEpoch:12}, data);
  for (let i=0; i<3; i++) {
    await t.toggle();
    assert.equal(t.VS.session.combat.round, 0);
    assert.deepEqual(t.durations(), [2, null, 2, 2]);
    await t.toggle();
    assert.equal(t.VS.session.combat.round, 1);
    assert.deepEqual(t.durations(), [2, null, 2, 2]);
  }
  assert.equal(t.writes.length, 0, 'aucune réécriture des pions au redémarrage');
  const reload = table(structuredClone(t.VS.session.combat), structuredClone(data));
  await reload.next();
  assert.equal(reload.VS.session.combat.round, 2);
  assert.deepEqual(reload.durations(), [1, null, 1, 1]);
  await reload.next();
  assert.deepEqual(reload.durations(), [null]);
  assert.deepEqual(reload.zones, [12,13]);
  assert.deepEqual(reload.writes, ['pj']);
});

test('l’horloge ne réinitialise pas une régénération ancienne et respecte les effets permanents', async () => {
  const regen = { type:'regen', startRound:0, totalDuration:3 };
  assert.equal(effectTurnsLeft(regen, 2), 2);
  assert.equal(effectTurnsLeft({ ...regen, expiresAtRound:2 }, 2), 1);
  assert.equal(effectTurnsLeft({ pendingDuration:2 }, 12), 2);
  const t = table({ active:true, round:3 }, { id:'pj', buffs:[regen,
    {type:'ca', startRound:1, totalDuration:0},
    {type:'mana', startRound:1, totalDuration:3, canalisePersistant:true},
  ] });
  await t.toggle();
  await t.toggle();
  assert.deepEqual(t.durations(), [1, null, null]);
  await t.next(); // pas de soin supplémentaire au-delà de la dernière échéance
  assert.deepEqual(t.durations(), [null, null]);
  assert.equal(t.VS.tokens.pj.data.buffs.length, 2);
});

test('un tour hors combat consomme une seule durée, y compris les anciens états en attente', async () => {
  const t = table({ active:false, round:0, effectRound:8 }, {
    id:'pj', conditions:[{id:'gel', pendingDuration:2}, {id:'bref', pendingDuration:1},
      {id:'focused', pendingDuration:10, expiresAtRound:9, concentrationSpell:'test'}],
  });
  await t.next();
  assert.equal(t.VS.session.combat.active, false);
  assert.deepEqual(t.durations(), [1,1]);
  await t.toggle();
  assert.deepEqual(t.durations(), [1,1]);
  await t.next();
  assert.deepEqual(t.durations(), []);
  assert.deepEqual(t.breaks, ['pj']);
});

test('nouveau combat : une invocation et les états en attente n’obtiennent pas de tours supplémentaires', async () => {
  const t = table({}, { id:'pj', conditions:[{id:'gel', pendingDuration:3}] });
  t.VS.tokens.inv = { data:{id:'inv', summonExpiresAtRound:2} };
  await t.toggle();
  assert.deepEqual(t.durations(), [3]);
  await t.next();
  await t.toggle();
  await t.toggle();
  assert.deepEqual(t.durations(), [2]);
  assert.ok(t.VS.tokens.inv);
  // Plus de dégâts ni de lecture d’une fiche absente au tour de dissipation.
  t.VS.tokens.inv.data.buffs = [{type:'dot',formula:'3',expiresAtRound:8}];
  await t.next();
  assert.equal(t.VS.tokens.inv, undefined);
  assert.deepEqual(t.durations(), [1]);
});

test('PV non reçus : le tour ne passe pas, les dégâts attendent la fiche au lieu de prendre les PV du pion', async () => {
  const values = [], notes = [];
  const npc = { id:'pj', npcId:'n', name:'Estelle', hp:19, displayHp:null, displayHpMax:null,
    buffs:[{type:'dot',formula:'3',expiresAtRound:5}] };
  const t = table({ active:true, round:4 }, npc, {
    showNotif:text=>notes.push(text), _rollDiceDetailed:()=>({total:3}),
    _setHp:async (token,hp)=>values.push(hp), _vttLogTargetFields:()=>({}),
    _vttPublishOptimisticLog:async ()=>{}, _vttTriggerConcentrationSave:async ()=>[],
  });
  await t.next();
  assert.equal(t.VS.session.combat.round, 4);
  assert.deepEqual(values, []);
  assert.match(notes[0], /Estelle/);
  Object.assign(npc,{displayHp:47,displayHpMax:50});
  await t.next();
  assert.equal(t.VS.session.combat.round, 5);
  assert.deepEqual(values, [44]);
});

test('refus de la perte de PV : ni concentration, ni faux message, ni soin calculé sur une blessure absente', async () => {
  const called = [], notes = [];
  const npc = { id:'pj', npcId:'n', name:'Estelle', displayHp:47, displayHpMax:50,
    buffs:[{type:'dot',formula:'4'}, {type:'regen',formula:'2'}] };
  const t = table({active:true,round:4},npc,{
    showNotif:(text,type)=>notes.push([text,type]), _rollDiceDetailed:f=>({total:+f}),
    _setHp:async (token,hp)=>{ called.push(hp); throw new Error('test'); },
    _vttLogTargetFields:()=>({}), _vttPublishOptimisticLog:async ()=>called.push('log'),
    _vttTriggerConcentrationSave:async ()=>{called.push('save');return [];},
  });
  await t.next();
  assert.deepEqual(called,[43]);
  assert.match(notes.at(-1)[0],/Estelle/);
  assert.equal(notes.at(-1)[1],'error');
});

test('ni arrêt du combat ni round bloqué sur une fiche absente ne chargent la réserve des joueurs', async () => {
  let reads = 0;
  const data = {id:'pj',npcId:'n',buffs:[{type:'dot',formula:'3'}]};
  const t = table({active:true,round:4},data,{ _requestPlayerReserve:()=>{reads++;return Promise.resolve(true);} });
  await t.next();
  assert.equal(t.VS.session.combat.round,4);
  await t.toggle();
  assert.equal(t.VS.session.combat.active,false);
  assert.equal(reads,0);
  await t.toggle();
  assert.equal(t.VS.session.combat.active,true);
  assert.equal(reads,1);
});

test('les effets d’un round partagent un bilan MJ local, sans multiplier les messages', async () => {
  const calls = [];
  const data = {id:'pj',name:'Maël',displayHp:2,displayHpMax:30,
    buffs:[{type:'dot',formula:'6',sortLabel:'Poison'}, {type:'ca',bonus:3,expiresAtRound:2}]};
  const t = table({active:true,round:2},data,{
    _setHp:async (token,hp)=>{token.displayHp=hp;}, _vttLogTargetFields:()=>({}),
    _rollDiceDetailed:f=>({total:+f}), _vttPublishOptimisticLog:async ()=>{},
    _vttTriggerConcentrationSave:async ()=>[], showNotif:(...args)=>calls.push(args),
  });
  await t.next();
  assert.equal(calls.length,1);
  assert.match(calls[0][0],/2 effets sur 1 pion/);
  assert.ok(calls[0][2].link.onClick);
  const { entries } = t.VS.roundReport;
  assert.equal(entries[0].value,'−2 PV');
  assert.equal(entries[1].label,'CA +3');
  assert.ok(!t.VS.session.combat.entries);
  await t.toggle();
  assert.equal(t.VS.roundReport,null);
});

test('lot refusé : ni expiration annoncée ni rupture en chaîne de la concentration', async () => {
  const calls = [];
  const t = table({active:true,round:2},{id:'pj',name:'Maël',
    conditions:[{id:'magie',expiresAtRound:2,concentrationSpell:'Sort'}]}, {
    writeBatch:()=>({update:()=>{},commit:async()=>{throw new Error('test');}}),
    showNotif:(...args)=>calls.push(args),
  });
  await t.next();
  assert.deepEqual(t.breaks,[]);
  assert.equal(calls.length,1);
  assert.equal(calls[0][1],'error');
  assert.equal(t.VS.roundReport.entries.length,0);
  assert.equal(t.VS.roundReport.failures[0],'Maël');
});

test('si le MJ quitte la table pendant la sauvegarde, ne pas appliquer le round à une autre aventure', async () => {
  const other = {id:'pj',name:'Léna',buffs:[{type:'ca',expiresAtRound:2}]};
  const t = table({active:true,round:2},{id:'pj'},{
    setDoc:async()=>{t.VS.tokens={pj:{data:other}};},
  });
  await t.next();
  assert.equal(t.writes.length,0);
  assert.equal(other.buffs.length,1);
  assert.deepEqual(t.zones,[]);
});

test('régénérations simultanées : la somme attribuée est exactement le soin effectif', () => {
  const values = (...rolls) => rolls.map(rolled=>({rolled}));
  assert.deepEqual(periodicHealShares(values(3,3),1),[1,0]);
  assert.deepEqual(periodicHealShares(values(1,2,4),5),[1,1,3]);
  assert.deepEqual(periodicHealShares(values(1,-2,7),8),[1,0,7]);
  for (const rolls of [values(1,1,1), values(6,5,4,0,1), values(30,1,3,7), values(0)]) {
    const total = rolls.reduce((n,r)=>n+r.rolled,0);
    for (let amount=0; amount<=total; amount++) {
      const shares = periodicHealShares(rolls,amount);
      assert.equal(shares.reduce((a,b)=>a+b,0),amount);
      assert.ok(shares.every((n,i)=>n>=0 && n<=rolls[i].rolled));
    }
  }
});
