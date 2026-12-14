// Règles pures communes aux options d'attaque du VTT.

export function isDirectAttackOption(option) {
  if (!option) return false;
  const id = String(option.id || '');
  return id === 'weapon'
    || id === 'weapon_secondary'
    || id === 'npc_attack'
    || id === 'summon_attack'
    || id.startsWith('beast_');
}

/** Une action reçoit-elle les bonus offensifs actifs du lanceur
 * (état Renforcé, enchantement de dégâts, etc.) ? */
export function receivesOffensiveDamageBonus(option) {
  if (!option) return false;
  const isDirectAttack = isDirectAttackOption(option);
  const isStandardAction = !option.actionType || option.actionType === 'action';
  return isStandardAction && (isDirectAttack || option.sortIdx !== undefined);
}

/** Compare un jet de toucher commun à la CA propre d'une cible. */
export function attackRollHitsTarget({ hitTotal = 0, targetCA = 10, autoHit = false, isCrit = false, isFumble = false } = {}) {
  if (autoHit || isCrit) return true;
  if (isFumble) return false;
  return Number(hitTotal) >= Number(targetCA);
}

/** Filtre les cibles d'une zone avant le test géométrique de leur empreinte. */
export function canTargetZoneToken(token, option, { isCaster, pageId, isAdmin, inSight = true }) {
  if (!token || token.pageId !== pageId || (!isAdmin && (!token.visible || !inSight))) return false;
  // Le lanceur est toujours son propre allié, même si son token est de type ennemi.
  if (isCaster) return Boolean((option.isHeal && !option.isMana) || option.isRegen);
  if (option.friendlyOnly && token.type === 'enemy') return false;
  if (option.hostileOnly && token.type !== 'enemy') return false;
  return true;
}

/**
 * Distance tactique utilisée par les portées du VTT.
 * À portée 1, les huit cases adjacentes sont autorisées (diagonales incluses).
 * Au-delà, la mesure historique reste Manhattan.
 */
export function gridDistanceForRange(dx = 0, dy = 0, range = null) {
  const x = Math.abs(Number(dx) || 0);
  const y = Math.abs(Number(dy) || 0);
  return Number(range) === 1 ? Math.max(x, y) : x + y;
}
