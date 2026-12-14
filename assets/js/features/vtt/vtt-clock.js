// Un repère de départ partagé. Tout l'affichage, y compris l'expiration, est local.
import { pad2 } from '../../shared/format.js';

// L'heure commune vient de l'écriture du tour, pas d'un battement réseau.
// Pendant le délai d'acquittement et pour les combats hérités, garder le
// premier instant d'affichage, y compris si quelqu'un termine ou reprend.
// Une pause conserve la fraction de seconde déjà écoulée. La reprise utilise
// un nouvel instant serveur, donc le temps passé en pause ne compte jamais.
function elapsedForTurn(combat, firstSeen, now) {
  const carry = Math.max(0, Number(combat?.turnElapsedMs) || 0);
  if (combat?.turnPaused) return carry;
  const mark = combat?.turnStartedAt;
  const time = typeof mark?.toMillis === 'function' ? mark.toMillis() : Number(mark);
  const startedAt = Number.isFinite(time) && time > 0 ? time : firstSeen;
  return carry + Math.max(0, now - startedAt);
}

export const turnSeconds = combat => Math.max(15, Math.min(600, Math.trunc(Number(combat?.turnSeconds) || 120)));
export const newTurnClock = start => ({
  turnStartedAt:start, turnPaused:false, turnElapsedMs:0, turnExtraSeconds:0,
});

export function turnClockValue(combat, firstSeen, now = Date.now()) {
  const extra = Math.max(0, Math.min(600, Math.trunc(Number(combat?.turnExtraSeconds) || 0)));
  const duration = turnSeconds(combat) + extra;
  const elapsed = elapsedForTurn(combat, firstSeen, now);
  const remaining = Math.max(0, duration - Math.floor(elapsed / 1000));
  const tone = remaining === 0 ? 'expired' : combat?.turnPaused ? 'paused' : remaining <= 10 ? 'urgent'
    : remaining <= Math.min(30, duration / 2) ? 'soon' : 'running';
  return { duration, remaining, tone, nextIn:1000 - elapsed % 1000 };
}

export function changeTurnClock(combat, command, firstSeen, start, now = Date.now()) {
  if (!combat?.active) return null;
  const { duration, remaining } = turnClockValue(combat, firstSeen, now);
  if (command === 'restart') return newTurnClock(start);
  if (command === 'pause') {
    if (!remaining || combat.turnPaused) return null;
    return {turnElapsedMs:elapsedForTurn(combat, firstSeen, now), turnPaused:true, turnStartedAt:null};
  }
  if (command === 'resume') {
    return combat.turnPaused ? {turnPaused:false, turnStartedAt:start} : null;
  }
  if (command === 'extend') {
    const extra = duration - turnSeconds(combat);
    if (extra >= 600) return null;
    // À zéro, le délai supplémentaire démarre au clic, sans retard accumulé.
    const patch = {turnExtraSeconds:Math.min(extra + 30, 600)};
    if (!remaining || (!combat.turnStartedAt && !combat.turnPaused)) {
      patch.turnElapsedMs = Math.min(duration * 1000, elapsedForTurn(combat, firstSeen, now));
      patch.turnStartedAt = combat.turnPaused ? null : start;
    }
    return patch;
  }
  const seconds = Number(command);
  if (!Number.isInteger(seconds) || seconds < 15 || seconds > 600 || seconds === turnSeconds(combat)) return null;
  return {turnSeconds:seconds, ...(!combat.turnPaused && !combat.turnStartedAt ? {turnStartedAt:start} : {})};
}

export function clockValue(timer = {}, now = Date.now()) {
  const started = Number(timer.startedAt);
  const startedAt = Number.isFinite(started) && started > 0 ? started : null;
  const duration = Math.max(0, Number(timer.durationMs) || 0);
  const accumulated = Math.max(0, Number(timer.accumulated) || 0);
  const elapsed = accumulated + (timer.running && startedAt ? Math.max(0, now - startedAt) : 0);
  const expired = duration > 0 && elapsed >= duration;
  const running = !!(timer.running && startedAt) && !expired;
  return {
    duration, running, expired, elapsed:duration ? Math.min(duration, elapsed) : elapsed,
    seconds:duration ? Math.max(0, Math.ceil((duration - elapsed) / 1000)) : Math.floor(elapsed / 1000),
  };
}

export function clockText(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return (h > 0 ? h + ':' : '') + pad2(m) + ':' + pad2(seconds % 60);
}

export function nextClock(timer, command, now = Date.now()) {
  const view = clockValue(timer, now);
  const label = String(timer.label || '').slice(0, 40);
  if (command === 'reset') return { running:false, label, durationMs:view.duration, startedAt:null, accumulated:0 };
  return {
    label, durationMs:view.duration, startedAt:view.running ? null : now,
    running:!view.running, accumulated:view.expired ? 0 : view.elapsed,
  };
}
