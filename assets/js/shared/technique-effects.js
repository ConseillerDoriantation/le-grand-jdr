import { plural } from './html.js';

// Contreparties lisibles avant de choisir, sans ouvrir l'aide détaillée.
export function techniqueTradeoff(t) {
  const parts = [];
  if (t.attackModifier) parts.push(`${t.attackModifier > 0 ? '+' : ''}${t.attackModifier} toucher`);
  if (t.defenseBonus) parts.push(`CA cible +${t.defenseBonus}`);
  if (t.extraDamageFlat) parts.push(`+${t.extraDamageFlat} dégâts`);
  if (t.damageMalusFlat) parts.push(`−${t.damageMalusFlat} dégâts`);
  return parts.join(' · ');
}

// Les mêmes effets dans la fiche (progression) et la table (résolution).
export function techniqueEffectParts(technique, { damageTypes = [], conditions = {} } = {}) {
  if (!technique) return [];
  const parts = [];
  const triggers = { hit: 'sur touche', miss: 'sur échec', crit: 'sur critique', always: 'toujours' };
  parts.push(triggers[technique.trigger] || 'sur touche');
  if (technique.allowWithAbilities !== false) parts.push('sorts/compétences autorisés');
  if (technique.trigger === 'hit') {
    const missLabels = {
      none: 'aucun effet sur échec',
      half: 'effets + ½ dégâts sur échec',
      full: 'effets complets sur échec',
    };
    parts.push(missLabels[technique.missEffectMode] || missLabels.none);
  }
  if (technique.defenseBonus > 0) parts.push(`CA cible +${technique.defenseBonus}`);
  if (technique.attackModifier) parts.push(`${technique.attackModifier > 0 ? '+' : ''}${technique.attackModifier} au toucher`);
  if (technique.extraWeaponDice > 0) parts.push(`+${plural(technique.extraWeaponDice, 'dé')} d'arme`);
  if (technique.extraDamageFormula) parts.push(`+${technique.extraDamageFormula}`);
  if (technique.addWeaponModifier) parts.push('+ mod. de l’arme');
  if (technique.extraDamageFlat > 0) parts.push(`+${technique.extraDamageFlat} dégâts`);
  if (technique.damageTypeId) parts.push(`type ${damageTypes.find(t => t.id === technique.damageTypeId)?.label || technique.damageTypeId}`);
  if (technique.criticalMode === 'double') parts.push('bonus ×2 sur critique');
  if (technique.scalingMode !== 'none' && technique.scalingFormula) parts.push(`progression ${technique.scalingFormula} / ${technique.scalingEvery}`);
  if (technique.blastRadius > 0) {
    const shapes = { square: 'carré', circle: 'cercle', line: 'ligne', cone: 'cône' };
    parts.push(`${shapes[technique.areaShape] || 'zone'} · rayon ${technique.blastRadius}`);
  }
  if (technique.conditionId) parts.push(`état ${conditions[technique.conditionId]?.label || technique.conditionId}`);
  if (technique.forcedMovement !== 'none' && technique.forcedMovementDistance > 0) parts.push(`${technique.forcedMovement === 'pull' ? 'attire' : 'pousse'} ${technique.forcedMovementDistance}c`);
  if (technique.resourceType !== 'none' && technique.resourceCost > 0) parts.push(`${technique.resourceCost} ${({ pm:'PM', pv:'PV', or:'or' })[technique.resourceType] || technique.resourceType}`);
  if (technique.maxUses > 0 && technique.usageScope !== 'none') parts.push(`${technique.maxUses}/${technique.usageScope === 'combat' ? 'combat' : 'session'}`);
  if (technique.cooldownRounds > 0) parts.push(`recharge ${technique.cooldownRounds}t`);
  if (technique.requiresAdvantage) parts.push('avec l’avantage seulement');
  if (technique.critRangeBonus > 0) parts.push(`critique sur ${20 - technique.critRangeBonus}–20`);
  if (technique.armorIgnorePct > 0) parts.push(`ignore ${technique.armorIgnorePct}% de la CA`);
  if (technique.damageMalusFlat > 0) parts.push(`−${technique.damageMalusFlat} dégâts`);
  if (technique.missSelfCaMalus > 0) parts.push(`raté : CA −${technique.missSelfCaMalus} (1 round)`);
  if (technique.missSelfConditionId) parts.push(`raté : ${conditions[technique.missSelfConditionId]?.label || technique.missSelfConditionId} (1 round)`);
  if (technique.onHitEffect) parts.push(technique.onHitEffect);
  return parts;
}
