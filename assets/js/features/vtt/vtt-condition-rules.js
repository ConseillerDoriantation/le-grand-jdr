import { isDirectAttackOption } from './vtt-attack-rules.js';
import { getArmorSetRollModeFor } from '../../shared/armor-set-settings.js';
import { applyDamageTypeInteraction } from '../../shared/damage-profile.js';
import { applyBeastMitigations } from '../../shared/creature-rules.js';
import { parseDiceAverage } from '../../shared/weapon-sim.js';
import { conditionDamageFormula } from '../../shared/condition-bonuses.js';

const _list = value => Array.isArray(value) ? value : (value ? [value] : []);

export { conditionDamageFormula };

// Un seul bonus offensif d'état. Comparer les moyennes AVANT le jet :
// l'ordre de pose de Rage et Renforcé ne doit pas décider du gagnant.
export function bestConditionBonus(active, level, option) {
  let best = null;
  for (const {cond,lib} of active) {
    const effects = lib.effects;
    if (option && !conditionDamageBonusApplies(effects,option)) continue;
    const formula = conditionDamageFormula(effects,level,cond.dmgDealtBonusFormula);
    if (!formula) continue;
    const average = Number(formula) || parseDiceAverage(formula).avg;
    if (!best || average > best.average) best = {cond,lib,formula,average};
  }
  return best;
}

/** Les filtres fins d'un état autorisent-ils son bonus sur cette attaque ? */
export function conditionDamageBonusApplies(effects = {}, option = {}) {
  if (effects.dmgDealtWeaponOnly && (option.sortIdx != null || !isDirectAttackOption(option))) return false;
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

/** Une résistance d'état se décide par composante, jamais sur la seule
 * nature de l'arme. Une résistance du profil compte une fois, même si
 * plusieurs états la confèrent. Immunité et absorption restent prioritaires. */
export function conditionReduction(active, damageTypeId, interaction) {
  if (interaction === 'Immunité' || interaction === 'Absorption') return null;
  let best = null;
  let threshold = interaction === 'Résistance' ? 50 : 0;
  for (const {lib} of active) {
    const pct = Math.min(100, Number(lib?.effects?.dmgReductionPct) || 0);
    if (pct <= threshold || !conditionDamageReductionApplies(lib.effects,damageTypeId)) continue;
    best = { lib, pct };
    threshold = pct;
  }
  return best;
}

function reduceConditionDamage(active, type, raw, resolved) {
  if (!(resolved.dmgTotal > 0)) return null;
  const reduction = conditionReduction(active, type, resolved.interaction);
  if (!reduction) return null;
  const {lib,pct} = reduction;
  const before = resolved.interaction === 'Résistance' ? raw : resolved.dmgTotal;
  const after = pct >= 100 ? 0 : Math.max(1, Math.floor(before * (100 - pct) / 100));
  if (after >= resolved.dmgTotal) return null;
  return {
    type:'reduction_pct', damageTypeId:type || 'physique', pct,
    icon:lib.icon || '🛡', label:lib.label || 'Réduction',
    before, after, total:before - after,
  };
}

/** Une frappe peut mêler une lame, une technique et un effet élémentaire.
 * Appliquer les résistances avant la réduction plate des traits de créature. */
export function resolveDamagePiece(raw, type, profile, active, formeRel = '', rd = 0) {
  const base = applyDamageTypeInteraction(raw, type, profile);
  const net = formeRel
    ? applyBeastMitigations(raw, {typeInteraction:base.interaction, formeRel})
    : base;
  const detail = reduceConditionDamage(active, type, raw, net);
  let dmgTotal = detail?.after ?? net.dmgTotal;
  if (rd > 0 && dmgTotal > 0) dmgTotal = Math.max(1, dmgTotal - rd);
  const interaction = detail && net.interaction === 'Résistance' ? null : net.interaction;
  return {dmgTotal, interaction, detail};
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
