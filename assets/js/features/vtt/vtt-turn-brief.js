// Le point de reprise appartient au joueur et au pion, sur cet appareil.
// Pas de lecture supplémentaire, pas de message "fin de tour" dans le journal.
import { lsJson } from '../../shared/local-storage.js';
import { finishTurnKey } from './vtt-turn-flags.js';
import { shieldLoss } from './vtt-action-effects.js';

const stamp = row => row?.createdAt?.toMillis?.() ?? (Number(row?.createdAt?.seconds) * 1000 || 0);
const storageKey = scope => 'grimorium:turn-brief:' + scope;
const combatId = combat => combat?.techniqueCombatKey || 0;

export function rememberTurn(scope, tokenId, combat, done, mark, storage = lsJson) {
  const key = finishTurnKey(combat);
  if (!scope || !tokenId || !key || !combatId(combat)) return;
  const stored = storage.get(storageKey(scope),null);
  const rows = stored?.battle === combatId(combat) && Array.isArray(stored.rows) ? stored.rows : [];
  const keep = rows.filter(r => r.tokenId !== tokenId || r.key !== key);
  if (done) keep.push({ tokenId, key, mark });
  storage.set(storageKey(scope),{battle:combatId(combat),rows:keep.slice(-48)});
}

export function lastTurn(scope, tokenId, combat, storage = lsJson) {
  if (!scope || !combatId(combat)) return 0;
  const saved = storage.get(storageKey(scope),null);
  if (!saved || saved.battle !== combatId(combat) || !Array.isArray(saved.rows)) return 0;
  return saved.rows.findLast(r => r.tokenId === tokenId)?.mark || 0;
}

function received(row, token) {
  const id = row?.defenderTokenId || row?.tokenId;
  return id ? id === token.id : token.characterId && row?.characterId === token.characterId;
}

function eventOf(m,t) {
  if (m.type === 'attack' || m.type === 'attack-multi') {
    const target = m.type === 'attack-multi'
      ? (Array.isArray(m.targets) && m.targets.find(r => received(r,t)))
      : received(m,t) && m;
    if (!target || target.actionUndone) return;
    const label = m.optLabel || m.attackerName || (m.isHeal ? 'Soin' : 'Attaque');
    if (m.shieldCancelled || target.shieldCancelled) return {label,result:'Bloqué'};
    if (m.isFumble || (!m.isHeal && !target.hit && !target.halfDmg && !target.isCrit)) return {label,result:'Raté'};
    const gain = (m.isHeal || m.isMana) && !target.soinInverse;
    const amount = target.soinInverse ? Math.max(0, Number(target.harmed) || 0)
      : gain ? Math.max(0,Number(target.applied ?? target.dmgApplied ?? target.dmgTotal) || 0)
      : target === m ? shieldLoss(m) : shieldLoss({ ...target,defenderTokenId:target.tokenId,undo:m.undo });
    return {label,result:amount ? (gain ? '+' : '−') + amount + (m.isMana ? ' PM' : ' PV') : gain ? 'Sans gain' : 'Sans perte',
      tone:amount ? gain ? 'gain' : 'loss' : ''};
  }
  if (!received(m,t)) return;
  if (m.type === 'dot-tick') {
    return {label:m.rolls?.[0]?.sortLabel || (m.isHeal ? 'Régénération' : 'Effet périodique'),
      result:(m.isHeal ? '+' : '−') + (Number(m.applied ?? m.total) || 0) + ' PV',tone:m.isHeal ? 'gain' : 'loss'};
  }
  if (m.type === 'save' || m.type === 'concentration-save') {
    const passed = m.immune || (m.passed && !m.forcedBreak);
    return {label:m.sortLabel || m.conditionLabel || 'Sauvegarde', result:m.immune ? 'Immunisé' : passed ? 'Résisté' : 'Échec',
      tone:passed ? 'gain' : 'loss'};
  }
  if (m.type === 'cast') return {label:m.optLabel || 'Sort',result:m.castEC || m.castIsFumble ? 'Échec' : m.castEffect || 'Ciblé'};
}

// Les cibles d'une zone portent leurs propres dégâts. Le total de l'attaque
// ne doit jamais être attribué à chaque PJ. Ne pas rapprocher par nom.
export function turnBrief(messages, token, combat, mark=0) {
  const events = [];
  if (!combat?.active || !token?.id) return events;
  const undone = new Set(messages.filter(m => m?.actionUndone || m?.simulated)
    .flatMap(m => [m.id,m.statsActionId]).filter(Boolean));
  for (const m of messages) {
    if (!m?.id || m.gmOnly || m.simulated || m._optimistic || m.actionUndone || undone.has(m.effectOf)) continue;
    const time = stamp(m);
    if (m.combatKey != null ? m.combatKey !== combatId(combat) : time && time < combatId(combat)) continue;
    if (mark && time ? time <= mark : !(m.round > 0 && m.round >= combat.round-1 && m.round <= combat.round)) continue;
    const row = eventOf(m,token);
    if (row) events.unshift({id:m.id, round:m.round, ...row});
  }
  return events;
}
