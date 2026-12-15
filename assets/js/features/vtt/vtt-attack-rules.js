// Règles pures communes aux options d'attaque du VTT.
import { effectIsActive } from './vtt-effect-clock.js';

// Les actions classiques importées (dont celles du bestiaire) ne portent
// pas forcément les anciens indicateurs, parfois conservés après conversion.
export function classicImpact(spell) {
  if (spell?.designMode !== 'classic') return null;
  if (spell.classicEffect === 'damage' && String(spell.degats || '').trim()) return 'damage';
  if (spell.classicEffect === 'heal' && String(spell.soin || '').trim()) return 'heal';
  return null;
}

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

/** L'infusion change la nature de l'attaque, pas le nombre de dés. Elle suit
 * l'effet qui la porte : dissipation, annulation et fin de durée sont immédiates.
 * Ne jamais inférer un élément du nom du sort ou d'un élément favori. */
export function enchantmentType(types, id) {
  if (!id) return null;
  const type = types?.find(t => t.id === id);
  return type && type.isMagic !== false && type.id !== 'physique' ? type : null;
}

export function activeEnchantment(token, round, types, conditions) {
  let latest = null;
  let time = -1;
  function consider(effect, id) {
    if (!id || !effectIsActive(effect, round)) return;
    const applied = Number(effect.appliedAt) || 0;
    if (applied < time) return;
    const type = enchantmentType(types, id);
    if (!type) return;
    latest = type;
    time = applied;
  }
  for (const buff of token?.buffs || []) {
    const weapon = buff?.type === 'dmg_bonus' && buff.slot === 'arme';
    consider(buff, buff?.enchantElement || (weapon && buff.element));
  }
  for (const state of token?.conditions || []) {
    if (state?.enchantElement && conditions?.[state.id]) consider(state, state.enchantElement);
  }
  return latest;
}

export function attackEnchantment(option, element) {
  if (!option || !element || option.isHeal || option.isMana || option.isRegen
      || option.isUtil || option.isCaSort || option.isEnchant || option.isAffliction
      || option.noDamage || option.isDeplacement) return null;
  return isDirectAttackOption(option) || option.sortIdx != null || option.rawDice ? element : null;
}

export function attackPieceType(option, ownType) {
  return option?.enchantedElement || ownType || option?.damageTypeId || 'physique';
}

/** Compare un jet de toucher commun à la CA propre d'une cible. */
export function attackRollHitsTarget({ hitTotal = 0, targetCA = 10, autoHit = false, isCrit = false, isFumble = false } = {}) {
  if (autoHit || isCrit) return true;
  if (isFumble) return false;
  return Number(hitTotal) >= Number(targetCA);
}

// Les PNJ et les PJ forment le même camp. « Allié » et « ennemi »
// se lisent depuis le lanceur, et non depuis le compte connecté.
export function sameCamp(source,target) {
  return (source?.type === 'enemy') === (target?.type === 'enemy');
}

export function targetCampIssue(option, source, target) {
  const friend = sameCamp(source,target);
  if (option.friendlyOnly && !friend) return 'Cette action nécessite une cible alliée.';
  if (option.hostileOnly && friend) return 'Cette action nécessite une cible ennemie.';
  return '';
}

/** Filtre les cibles d'une zone avant le test géométrique de leur empreinte. */
export function canTargetZoneToken(token, option, { source, isCaster, pageId, isAdmin, inSight = true }) {
  if (!token || token.pageId !== pageId || (!isAdmin && (!token.visible || !inSight))) return false;
  // Le lanceur est toujours son propre allié, même si son token est de type ennemi.
  if (isCaster) return !option.hostileOnly && Boolean((option.isHeal && !option.isMana) || option.isRegen);
  return !targetCampIssue(option,source,token);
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
