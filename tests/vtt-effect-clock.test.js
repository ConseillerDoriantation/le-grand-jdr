import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { effectRound, effectIsActive, effectTurnsLeft, resolvePendingDuration } from '../assets/js/features/vtt/vtt-effect-clock.js';
import { tokenActiveEffects } from '../assets/js/features/vtt/vtt-token-visual.js';
import { roundTurnReset, nextTurnEpoch } from '../assets/js/features/vtt/vtt-turn-flags.js';

// Vraies transitions MJ + mise à jour des documents en mémoire. Aucun accès Firebase.
const turns = readFileSync(new URL('../assets/js/features/vtt/vtt-combat-turns.js', import.meta.url), 'utf8');
function table(combat, data) {
  const VS = { session: { combat }, tokens: { pj: { data } } };
  const writes = [], zones = [], breaks = [];
  const ctx = {
    VS, STATE:{ isAdmin:true }, effectRound, effectIsActive, resolvePendingDuration, nextTurnEpoch, roundTurnReset,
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
    _vttBreakConcentrationEffects:id=>breaks.push(id), showNotif:()=>{},
  };
  runInNewContext(turns.slice(turns.indexOf('function _turnResetPatch')).replaceAll('export ', ''), ctx);
  return { VS, writes, zones, breaks, toggle:ctx._vttToggleCombat, next:ctx._vttNextRound,
    durations:()=>tokenActiveEffects(data, {}, effectRound(VS.session.combat)).map(e=>e.turnsLeft) };
}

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
  await t.next();
  assert.equal(t.VS.tokens.inv, undefined);
  assert.deepEqual(t.durations(), [1]);
});
