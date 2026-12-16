import { isDirectAttackOption } from './vtt-attack-rules.js';
import { getArmorSetRollModeFor } from '../../shared/armor-set-settings.js';

const _list = value => Array.isArray(value) ? value : (value ? [value] : []);

/** Formule de dégâts d'un état, avec progression éventuelle par niveau. */
export function conditionDamageFormula(effects = {}, level = 1, override = '') {
  if (String(override || '').trim()) return String(override).trim();
  const lvl = Math.max(1, parseInt(level, 10) || 1);
  const progression = Array.isArray(effects.dmgDealtBonusByLevel)
    ? effects.dmgDealtBonusByLevel
      .filter(row => Number.isFinite(parseInt(row?.minLevel, 10)) && String(row?.formula || '').trim())
      .sort((a, b) => parseInt(a.minLevel, 10) - parseInt(b.minLevel, 10))
    : [];
  let formula = String(effects.dmgDealtBonus || '').trim();
  progression.forEach(row => {
    if (lvl >= parseInt(row.minLevel, 10)) formula = String(row.formula).trim();
  });
  return formula;
}

/** Les filtres fins d'un état autorisent-ils son bonus sur cette attaque ? */
export function conditionDamageBonusApplies(effects = {}, option = {}) {
  if (effects.dmgDealtWeaponOnly && !isDirectAttackOption(option)) return false;
  const isMelee = typeof option.isMeleeAttack === 'boolean'
    ? option.isMeleeAttack
    : Math.max(0, Number(option.portee) || 0) <= 1;
  if (effects.dmgDealtMeleeOnly && !isMelee) return false;
  const required = String(effects.dmgDealtRequiredStat || '').trim();
  if (required) {
    const stats = _list(option.dmgStatKeys || option.dmgStatKey).map(String);
    if (!stats.includes(required)) return false;
  }
  return true;
}

/** Une réduction conditionnelle couvre-t-elle ce type de dégâts ? */
export function conditionDamageReductionApplies(effects = {}, damageTypeId = '') {
  const allowed = _list(effects.dmgReductionTypes).map(String).filter(Boolean);
  return !allowed.length || allowed.includes(String(damageTypeId || 'physique'));
}

/** Un état se dissipe-t-il à l'issue de cette attaque ? */
export function conditionConsumedByAttack(effects = {}, { attacker = false, hit = false } = {}) {
  return attacker
    ? effects.breakOnAttack === true
    : (hit && (effects.breakOnHit === true || effects.consumedByAttackAgainst === true));
}

// Le bonus d’une marque a exactement la même fenêtre que sa consommation.
// Les modificateurs persistants restent valables sur les dégâts partiels.
export function conditionDamageTakenBonus(effects = {}, {hit,halfDmg,isTechniqueSplash} = {}) {
  if (!hit && !halfDmg) return null;
  if (effects.consumedByAttackAgainst && (isTechniqueSplash || !conditionConsumedByAttack(effects,{hit}))) return null;
  return effects.dmgTakenBonus || null;
}

/** Avantage/désavantage des états et des autres sources de ce jet. */
export function conditionStatRollMode(activeConditions = [], statKey = '', kind = 'check', otherModes = []) {
  const advKey = kind === 'save' ? 'saveAdvantageStats' : 'checkAdvantageStats';
  const disKey = kind === 'save' ? 'saveDisadvantageStats' : 'checkDisadvantageStats';
  let advantage = otherModes.includes('advantage');
  let disadvantage = otherModes.includes('disadvantage');
  activeConditions.forEach(entry => {
    const effects = entry?.lib?.effects || entry?.effects || {};
    if (_list(effects[advKey]).map(String).includes(statKey)) advantage = true;
    if (_list(effects[disKey]).map(String).includes(statKey)) disadvantage = true;
  });
  if (advantage && disadvantage) return 'normal';
  if (advantage) return 'advantage';
  if (disadvantage) return 'disadvantage';
  return '';
}

/** Une règle d'armure sur la caractéristique vaut aussi pour sa sauvegarde. */
export function savingThrowRollMode(activeConditions, statKey, { armorSet, resistance } = {}) {
  const armorMode = getArmorSetRollModeFor(armorSet, { stat: statKey });
  const resistanceMode = resistance?.k === 'res' ? 'advantage' : resistance?.k === 'vul' ? 'disadvantage' : '';
  return conditionStatRollMode(activeConditions, statKey, 'save', [armorMode, resistanceMode]) || 'normal';
}
