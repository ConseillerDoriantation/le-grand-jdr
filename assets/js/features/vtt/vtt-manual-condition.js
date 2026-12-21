export function manualConditionDuration(lib) {
  if (lib?.effects?.consumedByAttackAgainst) return null;
  const dur = lib?.defaultDuration;
  return Number.isFinite(dur) && dur > 0 ? dur : 2;
}

export function manualCondition(lib, {
  round, uid, turns, element, aggroTokenId, aggroName, appliedAt = Date.now(),
} = {}) {
  const isConsumed = !!lib.effects?.consumedByAttackAgainst;
  const isWeak = lib.id === 'faiblesse';
  const isTaunt = lib.id === 'taunted';
  const dur = turns === undefined ? manualConditionDuration(lib) : turns;
  const expiresAtRound = isConsumed || dur === null ? null : round + dur - 1;
  return {
    id: lib.id,
    appliedAt,
    appliedBy: uid || null,
    source: '',
    saveDC: lib.defaultSaveStat ? (lib.defaultDC || 11) : null,
    saveStat: lib.defaultSaveStat || null,
    expiresAtRound,
    ...(isWeak ? { element } : {}),
    ...(isTaunt ? { aggroTokenId, aggroName } : {}),
    ...(lib.effects?.dmgDealtMalus
      ? { dmgDealtMalusFormula: String(lib.effects.dmgDealtMalus) }
      : {}),
  };
}
