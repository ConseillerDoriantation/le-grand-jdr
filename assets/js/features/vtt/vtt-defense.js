// La CA du carnet est une base par espèce. Les ajustements sont ceux de
// l’instance placée, jamais enregistrés dans le carnet des autres joueurs.
import { effectIsActive } from './vtt-effect-clock.js';
import { combinedTechniqueTargetCA } from '../../shared/weapon-techniques.js';

const integer = (value, fallback = 0) => {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^[+-]?\d+$/.test(value.trim()))) return fallback;
  const num = Number(value);
  return Number.isSafeInteger(num) ? num : fallback;
};

// À la pose, seul le décalage du modèle est mémorisé sur le pion,
// jamais sa CA secrète. Les anciens pions partent d'un décalage nul.
export function catalogArmorShift(beast, token = null) {
  const value = integer(beast?.ca, 10);
  return value - integer(beast?.caOrigin, value) - integer(token?.caShiftAtPlacement);
}

export function tokenDefense(token, base, traitBonus, round, hide, estimate, modelShift = 0) {
  const initial = integer(base);
  const local = integer(token.defense, initial);
  let effects = 0;
  for (const buff of token.buffs || []) {
    if (buff?.type === 'ca' && effectIsActive(buff, round)) effects += integer(buff.bonus);
  }
  const realDefense = local + integer(traitBonus) + effects;
  const origin = initial - modelShift;
  const caAdjustment = realDefense - origin;
  const caReference = hide ? integer(estimate, null) : origin;
  const displayDefense = caReference == null ? null : caReference + caAdjustment;
  return {
    realDefense, caModelBase:initial, displayDefense, caReference, caAdjustment, caBadge:String(displayDefense ?? '?'),
    caBaseChange:local - origin, caTrait:integer(traitBonus),
  };
}

// Même ordre des opérations que pour la résolution. Un jet passé conserve
// l'écart de CE tour ; ne jamais lui appliquer les effets actifs aujourd'hui.
export function estimatedAttackDefense(estimate, target, techniques, penetration) {
  const base = integer(estimate, null);
  if (base == null) return '?';
  const ca = base + integer(target.caAdjustment);
  const effective = penetration > 0 ? Math.round(ca * (1 - penetration / 100)) : ca;
  const bonus = target.techniqueDefenseBonus;
  if (bonus == null || !Number.isFinite(Number(bonus))) return combinedTechniqueTargetCA(effective, techniques);
  const ignore = techniques.map(({armorIgnorePct}) => ({armorIgnorePct}));
  return combinedTechniqueTargetCA(effective, ignore) + Math.max(0,Number(bonus));
}

// Le carnet peut passer de « ? » à trois chiffres sans reconstruire le pion.
export function defenseLabelSize(label) {
  return Math.min(12, 27 / Math.max(1, label.length));
}

export function caChange(value) {
  return value > 0 ? '+' + value : value < 0 ? '−' + Math.abs(value) : '';
}

export function defenseCaption(defense) {
  const {caReference,caBadge,caAdjustment} = defense;
  if (!caAdjustment) return caBadge;
  const sign = caAdjustment > 0 ? '+' : '−';
  const formula = (caReference ?? '?') + ' ' + sign + ' ' + Math.abs(caAdjustment);
  return caReference == null ? formula : formula + ' = ' + caBadge;
}
