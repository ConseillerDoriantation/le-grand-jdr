// Les jauges estimées des joueurs suivent les résultats publics du combat,
// jamais les PV réels (newHp, hpMax ou dmgApplied) enregistrés pour le MJ.
export function combatHpDeltas(log) {
  if (!log || log.actionUndone || log.isMana) return [];
  if (log.type === 'dot-tick') {
    const total = Number(log.total);
    if (!log.tokenId || !Number.isFinite(total) || total <= 0) return [];
    return [{ tokenId:log.tokenId, delta:log.isHeal ? total : -total }];
  }
  const targets = log.type === 'attack-multi'
    ? (Array.isArray(log.targets) ? log.targets : [])
    : log.type === 'attack' ? [{ ...log, tokenId: log.defenderTokenId }] : [];
  const deltas = targets.flatMap(target => {
    if (target?.shieldCancelled || !target?.tokenId || (!log.isHeal && !target.hit && !target.halfDmg)) return [];
    const amount = Number(log.isHeal ? (target.dmgTotal ?? log.healTotal) : target.dmgTotal);
    return Number.isFinite(amount) && amount !== 0
      ? [{ tokenId: target.tokenId, delta: log.isHeal ? amount : -amount }]
      : [];
  });
  if (log.sourceTokenId && ['attack','attack-multi'].includes(log.type)) {
    const { drain, riposte } = log.sourceEffects || {};
    // Même ordre et plafonds dans la jauge estimée, sans les PV réels du MJ.
    for (const delta of [drain?.amount, -riposte?.amount]) {
      if (Number.isFinite(delta) && delta !== 0) deltas.push({ tokenId:log.sourceTokenId, delta });
    }
  }
  return deltas;
}

function combatTime(value) {
  return value?.toMillis?.() ?? (Number.isFinite(value) ? value : 0);
}

// Suppression ou simple sortie de la fenêtre des N messages ? Une attaque
// plus ancienne que la fenêtre reste acquise. Ne jamais effacer une action
// locale en attente de son accusé de réception.
export function reconcileCombatHpWindow(events, logs, limit, pending) {
  const present = new Set(logs.map(log => log.id));
  const complete = logs.length < limit;
  const oldest = combatTime(logs.at(-1)?.createdAt);
  let removed = false;
  for (const [id, event] of events) {
    if (present.has(id) || pending?.has(id)) continue;
    if (complete || (oldest && combatTime(event.createdAt) > oldest)) {
      events.delete(id);
      removed = true;
    }
  }
  return removed;
}

// Uniquement les variations déjà publiées. Conserver les ID permet à une
// annulation ou à une correction de remplacer l'entrée au lieu de la doubler.
// Pas de noms, de contenu du chat, de PV réels ni de résultats en attente.
const MAX_HISTORY = 1200;
const VALID_FOR = 12 * 60 * 60 * 1000;

export function combatHpHistory(scope, events, pending, now = Date.now()) {
  const history = [];
  for (const [id,event] of events) {
    const at = combatTime(event.createdAt);
    if (!at || !event.deltas.length || pending?.has(id)) continue;
    history.push([id,at,event.deltas.map(d => [d.tokenId,d.delta])]);
  }
  history.sort((a,b) => a[1] - b[1]);
  return { scope, savedAt:now, entries:history.slice(-MAX_HISTORY) };
}

export function previousCombatHp(scope, saved, now = Date.now()) {
  const result = new Map();
  if (!scope || scope !== saved?.scope || !Number.isFinite(saved.savedAt)
      || now - saved.savedAt > VALID_FOR || !Array.isArray(saved.entries)) return result;
  for (const row of saved.entries.slice(-MAX_HISTORY)) {
    if (!Array.isArray(row)) continue;
    const [id,createdAt,values] = row;
    if (!id || typeof id !== 'string' || !Number.isFinite(createdAt) || !Array.isArray(values)) continue;
    const deltas = values.filter(v => Array.isArray(v) && typeof v[0] === 'string' && Number.isFinite(v[1]))
      .map(([tokenId,delta]) => ({tokenId,delta}));
    if (deltas.length) result.set(id, {createdAt,deltas});
  }
  return result;
}

export function replayCombatHpEstimates(events, tokens, tracker) {
  const estimates = new Map();
  const ordered = [...events].sort((a, b) => combatTime(a.createdAt) - combatTime(b.createdAt));
  for (const event of ordered) {
    for (const { tokenId, delta } of event.deltas) {
      const token = tokens[tokenId]?.data;
      if (token?.type !== 'enemy') continue;
      const max = Number(tracker[token.beastId]?.pvActuel);
      if (!Number.isFinite(max) || max <= 0) continue;
      const current = estimates.get(tokenId)?.current ?? max;
      estimates.set(tokenId, { current: Math.max(0, Math.min(max, current + delta)), max });
    }
  }
  return estimates;
}
