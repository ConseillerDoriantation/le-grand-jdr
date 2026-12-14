import test from 'node:test';
import assert from 'node:assert/strict';
import { clockText, clockValue, nextClock, turnClockValue, changeTurnClock, newTurnClock } from '../assets/js/features/vtt/vtt-clock.js';

test('même décompte dans la table, y compris à une arrivée tardive', () => {
  const combat = { turnSeconds:90, turnStartedAt:{toMillis:() => 1000} };
  const expected = { duration:90, remaining:29, tone:'soon', nextIn:700 };
  assert.deepEqual(turnClockValue(combat, 1000, 62_300), expected);
  assert.deepEqual(turnClockValue(combat, 60_000, 62_300), expected);
  assert.equal(turnClockValue(combat, 1000, 81_000).tone, 'urgent');
  assert.equal(turnClockValue(combat, 1000, 91_000).tone, 'expired');
  assert.equal(turnClockValue(combat, 1000, 99_000).remaining, 0);
  assert.equal(turnClockValue(combat, 1000, 900).remaining, 90);
});

test('ancien combat : le temps part de la première apparition et respecte les bornes', () => {
  assert.equal(turnClockValue({}, 1000, 8000).remaining, 113);
  assert.equal(turnClockValue({turnSeconds:2}, 5000, 5100).duration, 15);
  assert.equal(turnClockValue({turnSeconds:3600}, 5000, 5100).duration, 600);
});

test('une pause est commune, conserve les fractions et survit à la reconnexion', () => {
  const initial = {active:true,turnSeconds:60,...newTurnClock(1000)};
  const paused = {...initial,...changeTurnClock(initial,'pause',1000,null,7100)};
  assert.equal(paused.turnElapsedMs,6100);
  assert.equal(turnClockValue(paused,88_000,99_999).remaining,54);
  assert.equal(turnClockValue(paused,88_000,99_999).tone,'paused');
  assert.equal(changeTurnClock(paused,'pause',0,0),null);
  const resumed = {...paused,...changeTurnClock(paused,'resume',0,110_000)};
  assert.equal(turnClockValue(resumed,1,110_900).remaining,53);
  assert.equal(turnClockValue(resumed,1,110_900).tone,'running');
});

test('l’extension ajoute 30 secondes au tour, même après expiration, et jamais au suivant', () => {
  const original = Object.freeze({active:true,turnSeconds:90,...newTurnClock(1000)});
  assert.equal(changeTurnClock(original,'pause',0,0,180_000),null);
  const late = {...original,...changeTurnClock(original,'extend',0,180_000,180_000)};
  assert.equal(turnClockValue(late,0,180_000).remaining,30);
  const paused = {...late,...changeTurnClock(late,'pause',0,null,200_000)};
  const plus = {...paused,...changeTurnClock(paused,'extend',0,null,218_000)};
  assert.equal(turnClockValue(plus,0,230_000).remaining,40);
  assert.equal(turnClockValue(plus,0,230_000).tone,'paused');
  assert.equal(turnClockValue({...plus,...newTurnClock(250_000)},0,250_000).remaining,90);
  assert.deepEqual(changeTurnClock(plus,'restart',0,250_000),newTurnClock(250_000));
  assert.equal(changeTurnClock({...original,active:false},'extend',0,1000),null);
  assert.equal(changeTurnClock(original,'invalide',0,1000),null);
  assert.deepEqual(changeTurnClock(original,'30',0,1000),{turnSeconds:30});
});

test('le chronomètre historique continue depuis le repère reçu sans mise à jour périodique', () => {
  const running = { running:true, startedAt:5000, label:'Pause', accumulated:60000 };
  assert.equal(clockText(clockValue(running, 7000).seconds), '01:02');
  const paused = nextClock(running, 'toggle', 7200);
  assert.equal(paused.accumulated, 62200);
  assert.equal(paused.running, false);
  assert.equal(clockValue(paused, 100000).elapsed, 62200);
  const resumed = nextClock(paused, 'toggle', 200000);
  assert.equal(clockValue(resumed, 201000).elapsed, 63200);
  assert.equal(clockText(clockValue(resumed, 3800000).seconds), '1:01:02');
});

test('la dernière fraction de seconde reste visible ; la fin du décompte est locale', () => {
  const t = Object.freeze({ running:true, startedAt:3000, durationMs:60000, accumulated:10000 });
  assert.equal(clockValue(t, 2900).seconds, 50);
  assert.equal(clockValue(t, 52999).seconds, 1);
  assert.deepEqual(clockValue(t, 53000), { duration:60000, running:false, expired:true, elapsed:60000, seconds:0 });
  assert.equal(clockValue(t, 1e9).seconds, 0);
  assert.equal(t.running, true);
  assert.equal(clockValue(nextClock(t, 'toggle', 53000), 53000).seconds, 60);
});

test('réinitialiser arrête et conserve le mode, la durée et le libellé de la table', () => {
  const timer = { accumulated:20000, label:'Pont', durationMs:50000, running:true, startedAt:40000 };
  assert.deepEqual(nextClock(timer,'reset', 42000), { label:'Pont', durationMs:50000, accumulated:0, running:false, startedAt:null });
  assert.equal(clockValue({ running:true, startedAt:null }, 100000).running, false);
  assert.equal(clockText(clockValue().seconds), '00:00');
});
