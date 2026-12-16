// Un passage sur les événements DÉJÀ reçus. Un rafraîchissement de la table,
// l'arrivée d'un pion ou la première lecture du journal ne sont pas un coup.
// Ni requête ni minuteur : une occasion dure au plus jusqu'au tour suivant.
import { canWatchRune, runeEdge, runeReactionPlan } from '../../shared/rune-pulses.js';
import { rollDistinction } from './vtt-chat-result.js';

const targetId = hit => hit.defenderTokenId || hit.tokenId;
const inactive = m => m.actionUndone || m.shieldCancelled || m.shieldBlocked;
const hits = m => m.type === 'attack-multi' ? (m.targets || []) : m.type === 'attack' ? [m] : [];
const logged = new Set(['hit', 'critical', 'fumble']);

function logTrigger(seal, subject, messages) {
  const {trigger, effect} = seal.weave;
  for (const m of messages) {
    if (m.runePulse || inactive(m) || m.gmOnly || m.type === 'dice-free') continue;
    if (m.createdAt?.toMillis?.() < seal.createdAt || m.runeSealId === seal.id) continue;
    if (m.isHeal && (effect === 'reprisal' || trigger === 'hit')) continue;
    if (effect === 'reprisal') {
      const blow = hits(m).find(t => !inactive(t) && targetId(t) === subject.id && (t.dmgApplied ?? t.dmgTotal) > 0);
      if (blow && m.sourceTokenId) return {otherId:m.sourceTokenId, damage:blow.dmgApplied ?? blow.dmgTotal, logId:m.id};
      continue;
    }
    const source = m.sourceTokenId ? m.sourceTokenId === subject.id
      : m.type === 'roll' && subject.characterId && m.characterId === subject.characterId;
    if (!source) continue;
    if (trigger === 'hit') {
      if (hits(m).some(t => !inactive(t) && t.hit && !t.techniqueSplash)) return {logId:m.id};
      continue;
    }
    if (rollDistinction(m)?.tone === (trigger === 'critical' ? 'crit' : 'fumble')) return {logId:m.id};
  }
  return null;
}

function change(seal, subject, before, previous, context) {
  const w = seal.weave;
  const {round,distance,fresh} = context;
  if (logged.has(w.trigger) || w.effect === 'reprisal') return logTrigger(seal,subject,fresh);
  if (!before) return null;
  if (w.trigger === 'start') return previous.round < round ? {} : null;
  if (w.trigger === 'end') {
    // Un tour peut être clos par le joueur (Espace) ou directement par le MJ.
    if (!before.finished && subject.finished) return {finished:true};
    return previous.round < round && !before.finished ? {} : null;
  }
  if (fresh.some(m => m.runePulse && m.runeTargets?.includes(subject.id))) return null;
  if (!runeEdge(w,before,subject,unit => distance(unit,seal))) return null;
  const hit = fresh.find(m => !m.isHeal && hits(m).some(t => targetId(t) === subject.id));
  const result = hit ? {logId:hit.id} : {};
  if (w.effect === 'spread') {
    result.carried = before.states.includes(w.condition);
    result.element = subject.stateElements?.[w.condition] || before.stateElements?.[w.condition];
    result.turns = subject.stateTurns?.[w.condition] ?? before.stateTurns?.[w.condition];
  }
  return result;
}

// Si plusieurs pions franchissent une frontière simultanément, conserver
// la première cible éligible. Après « Passer », il faut une nouvelle transition.
export function observeRune(previous, seal, units, context) {
  const {round,messages,now} = context;
  const watched = units.filter(t => canWatchRune(seal,t));
  const memory = {
    round, subjects:new Map(watched.map(t => [t.id,t])),
    seen:new Set(messages.map(m => m.id)), event:null, plan:null,
  };
  if (!previous || previous.round > round) return memory;
  const {trigger} = seal.weave;
  function offer(event) {
    if (event.logId && messages.some(m => m.id === event.logId && inactive(m))) return false;
    const plan = runeReactionPlan(seal,event,units,context);
    if (!plan) return false;
    Object.assign(memory,{event,plan});
    return true;
  }
  const last = previous.event;
  const fresh = messages.filter(m => !previous.seen.has(m.id) && m.id);
  if (last && previous.round === round
      && (!last.finished || memory.subjects.get(last.subjectId)?.finished)
      && !fresh.some(m => m.runePulse && m.runeTargets?.includes(last.subjectId))
      && offer(last)) return memory;
  for (const subject of watched) {
    const delta = change(seal,subject,previous.subjects.get(subject.id),previous,{...context,fresh});
    if (delta && offer({sealId:seal.id, subjectId:subject.id, trigger, at:now, ...delta})) break;
  }
  return memory;
}
