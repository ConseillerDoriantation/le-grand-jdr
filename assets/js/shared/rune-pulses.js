// Résolution indépendante de la scène et de Firestore. Chaque sceau possède
// une unique charge : les événements offrent une réaction, jamais un second jet
// automatique. Les effets produits sont terminaux (pas de récursion).
import { runePath, runeRanks, runeRadius, sealDuration, RUNE_TRIGGERS } from './rune-forge.js';

export const RUNE_PACT_RANGE = 6;
export const RUNE_PACT_SHARE = 30;
const integer = n => Math.max(0,Math.trunc(Number(n)) || 0);
const missing = t => Math.max(0,t.max-t.hp);
const cap = (amount, limit) => Math.min(integer(amount),integer(limit));
const wounded = t => t.hp > 0 && missing(t) > 0;

// Le gardien ne reçoit aucun bonus de réduction sur les dégâts partagés.
// Au dernier PV il ne prend plus rien. Pas de cascade entre deux pactes.
export function pactShares(amount, guardianHp, distance) {
  const total = integer(amount);
  const moved = distance <= RUNE_PACT_RANGE ? cap(Math.floor(total*RUNE_PACT_SHARE/100), guardianHp-1) : 0;
  return { target:total-moved, guardian:moved };
}

export function echoShare(actual, remaining) {
  return cap(Math.floor(integer(actual)/2), remaining);
}

export function mostWounded(allies) {
  return allies.filter(wounded).sort((a,b) => missing(b)-missing(a) || a.id.localeCompare(b.id))[0] || null;
}

export function pulseDetails(weave) {
  const ranks = runeRanks(weave.runes);
  const radius = runeRadius(ranks);
  const turns = sealDuration(ranks);
  const type = weave.effect;
  const path = runePath(type);
  const out = {type, turns, radius, label:path?.name || '', description:path?.help || ''};
  const tuned = weave.balance === 1;
  switch (type) {
    case 'rescue':
    case 'sanctuary': out.heal = tuned ? `${ranks.Vitalité+2}d6+2` : `${ranks.Vitalité+1}d4`; break;
    case 'bloom': out.heal = tuned ? `${ranks.Vitalité+1}d6` : `${ranks.Vitalité}d4`; out.count = 3; break;
    case 'trap': out.damage = tuned ? `${ranks.Puissance+2}d6` : `${ranks.Puissance+1}d4`; break;
    case 'reprisal':
      if (tuned) out.damage = `${ranks.Puissance+1}d6`;
      out.maximum = tuned ? 8 : 4*ranks.Puissance;
      break;
    case 'spread': out.dc = 11 + 2*(ranks.Affliction-1); break;
    case 'returnState': out.dc = 11 + 2*(ranks.Altération-1); break;
  }
  return out;
}

export function pulseText(w) {
  const d = pulseDetails(w);
  const text = [];
  if (d.heal) text.push(`${d.heal} PV`);
  if (d.damage) text.push(`${d.damage} dégâts`);
  if (d.count) text.push(`${d.count} alliés max.`);
  if (d.maximum) text.push(`${d.damage ? '+ ' : ''}50 % des PV perdus · bonus max. ${d.maximum}`);
  if (d.dc) text.push(`Sauvegarde DD ${d.dc}`);
  if (['spread','sanctuary','trap','bloom'].includes(w.effect)) text.push(`Rayon ${d.radius} cases`);
  if (w.effect === 'pact') text.push(`${RUNE_PACT_SHARE} % · ${RUNE_PACT_RANGE} cases · ${d.turns} tours`);
  if (w.effect === 'anchor') text.push(`Poussée et attraction bloquées · ${d.turns} tours`);
  if (w.effect === 'bond') text.push(`Avantage à 3 cases ou moins · ${d.turns} tours`);
  if (w.effect === 'returnState') text.push('2 tours max.');
  return text.join(' · ');
}

// Unités vues depuis le lanceur du sceau : {id, col, row, hp, max,
// ally, states:[id]}. La table ne fournit que les pions visibles sur la scène.
export function withinRuneGate(w, subject, distance) {
  switch (w.gate) {
    case 'always': return true;
    case 'near': return distance <= 3;
    case 'state': return !!w.state && subject.states.includes(w.state);
    case 'hurt': return missing(subject) > 0;
    case 'half': return subject.max > 0 && subject.hp*2 <= subject.max;
    case 'quarter': return subject.max > 0 && subject.hp*4 <= subject.max;
    default: return false;
  }
}

export function runeEdge(weave, previous, current, fromOrigin) {
  if (!previous || !current || current.id !== previous.id) return false;
  switch (weave.trigger) {
    case 'hurt': case 'allyHurt': return current.hp < previous.hp;
    case 'threshold': return previous.max > 0 && current.max > 0
      && previous.hp*100 > weave.threshold*previous.max
      && current.hp*100 <= weave.threshold*current.max;
    case 'defeat': return previous.hp > 0 && current.hp <= 0;
    case 'gained': return !previous.states.includes(weave.state) && current.states.includes(weave.state);
    case 'lost': return previous.states.includes(weave.state) && !current.states.includes(weave.state);
    case 'enter': case 'leave': {
      const radius = runeRadius(runeRanks(weave.runes));
      const wasIn = fromOrigin(previous) <= radius;
      return (weave.trigger === 'leave') === wasIn && wasIn !== (fromOrigin(current) <= radius);
    }
    default: return false;
  }
}

export function prepareRuneSeal(weave, {id, casterId, targetId, origin, round, now, label, element, saveStat}) {
  const turns = sealDuration(runeRanks(weave.runes));
  return {
    id, type:['pact','bond','anchor'].includes(weave.effect) ? 'rune_'+weave.effect : 'rune_seal', casterId, targetId,
    startRound:round, totalDuration:turns, expiresAtRound:round+turns-1, createdAt:now,
    label, weave, col:origin.col, row:origin.row, element:element || '', saveStat:saveStat || 'constitution',
  };
}

export function canWatchRune(seal, subject) {
  const path = runePath(seal?.weave?.effect);
  if (!path?.seal || !subject) return false;
  if (path.seal === 'zone') return subject.ally === (seal.weave.effect === 'sanctuary');
  if (subject.id !== seal.targetId) return false;
  switch (path.seal) {
    case 'ally': return subject.ally && subject.id !== seal.casterId;
    case 'friend': return subject.ally;
    case 'enemy': return !subject.ally;
    case 'self': return subject.id === seal.casterId;
    default: return true;
  }
}

// Recalculer les cibles au moment de confirmer : un déplacement, un soin
// ou une dissipation intervenus depuis l'offre peuvent avoir changé la scène.
export function runeReactionPlan(seal, event, units, {round, distance, blocked = () => false}) {
  const w = seal?.weave;
  const caster = units.find(t => t.id === seal?.casterId);
  const subject = units.find(t => t.id === event?.subjectId);
  if (!w || !caster || caster.hp <= 0 || !canWatchRune(seal,subject)
      || event.trigger !== w.trigger || event.sealId !== seal.id || event.pulse
      || round > seal.expiresAtRound || round < seal.startRound || event.at < seal.createdAt
      || !withinRuneGate(w,subject,distance(caster,subject))) return null;
  if (w.trigger === 'threshold' && subject.hp*100 > w.threshold*subject.max) return null;
  if (w.trigger === 'gained' && !subject.states.includes(w.state)) return null;
  if (w.trigger === 'lost' && subject.states.includes(w.state)) return null;
  if (['enter','leave'].includes(w.trigger) &&
      (distance(subject,seal) <= runeRadius(runeRanks(w.runes))) !== (w.trigger === 'enter')) return null;

  const details = pulseDetails(w);
  const plan = { effect:w.effect, targets:[], label:RUNE_TRIGGERS[w.trigger] };
  switch (w.effect) {
    case 'rescue':
    case 'sanctuary':
      if (!wounded(subject)) return null;
      plan.heal = details.heal;
      plan.targets.push(subject.id);
      break;
    case 'bloom':
      if (subject.hp > 0) return null;
      plan.heal = details.heal;
      plan.targets = units.filter(t => t.ally && t.id !== subject.id && wounded(t) && distance(subject,t) <= details.radius)
        .sort((a,b) => missing(b)-missing(a) || a.id.localeCompare(b.id)).slice(0,details.count).map(t => t.id);
      break;
    case 'spread': {
      if (!w.condition) return null;
      if (w.trigger === 'defeat') {
        if (subject.hp > 0 || (!subject.states.includes(w.condition) && !event.carried)) return null;
      } else if (w.trigger === 'lost') {
        if (w.state !== w.condition || !event.carried) return null;
      } else if (!subject.states.includes(w.condition)) return null;
      const options = units.filter(t => !t.ally && t.hp > 0 && t.id !== subject.id
        && !t.states.includes(w.condition) && distance(subject,t) <= details.radius);
      options.sort((a,b) => distance(subject,a)-distance(subject,b) || a.id.localeCompare(b.id));
      plan.condition = w.condition;
      if (event.element) plan.element = event.element;
      const turns = subject.stateTurns?.[w.condition] ?? event.turns;
      if (Number.isFinite(turns)) plan.turns = Math.max(1,Math.min(2,turns));
      plan.dc = details.dc;
      if (options.length) plan.targets.push(options[0].id);
      break;
    }
    case 'reprisal': {
      const aggressor = units.find(t => t.id === event.otherId);
      if (!aggressor || aggressor.hp <= 0 || aggressor.ally) return null;
      const damage = cap(event.damage/2,details.maximum);
      if (!integer(event.damage) || (!damage && !details.damage)) return null;
      plan.damage = details.damage ? details.damage + (damage ? '+' + damage : '') : String(damage);
      plan.targets.push(aggressor.id);
      break;
    }
    case 'trap':
      if (subject.hp <= 0) return null;
      plan.damage = details.damage;
      plan.targets.push(subject.id);
      break;
    case 'recall':
    case 'portal':
      if (subject.hp <= 0 || !distance(subject,seal) || blocked(seal,subject)) return null;
      plan.destination = {col:seal.col,row:seal.row};
      plan.targets.push(subject.id);
      break;
    default: return null;
  }
  return plan.targets.length ? plan : null;
}
