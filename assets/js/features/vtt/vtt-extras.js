// Les figurants ne sont pas des fiches de la campagne. Une promotion vers
// les PNJ ou le bestiaire doit retirer le droit de les effacer comme figurants.
import { isTemporarySummonToken } from './vtt-summon-utils.js';
import { newTurnClock } from './vtt-clock.js';

export function isExtra(token) {
  return token?.improvised === true && (token.type === 'npc' || token.type === 'enemy')
    && !token.characterId && !token.beastId && !token.npcId && !isTemporarySummonToken(token);
}

// L’ordre peut encore référencer un pion transféré sur une autre scène.
// Ne pas avancer le tour automatiquement ni modifier les autres compteurs.
export function combatWithoutTokens(combat, ids, now) {
  if (!combat || !ids.length) return null;
  const removed = new Set(ids);
  const changes = {};
  for (const [page, order] of Object.entries(combat.turnOrders || {})) {
    if (!Array.isArray(order) || !order.some(id => removed.has(id))) continue;
    (changes.turnOrders ??= {})[page] = order.filter(id => !removed.has(id));
  }
  if (removed.has(combat.activeTokenId)) {
    changes.activeTokenId = null;
    if (combat.active) Object.assign(changes, newTurnClock(now));
  }
  return Object.keys(changes).length ? changes : null;
}
