// Seuls les champs de l’effet choisi sont enregistrés. Le choix du sens
// du déplacement fixe le signe, même si le MJ saisit une valeur positive.
export const manualEffectTypes = {
  ca:          { label:'Classe d’armure', icon:'🛡', key:'bonus', stat:'realDefense', short:'CA' },
  move_bonus:  { label:'Déplacement augmenté', icon:'👢', key:'bonus', stat:'displayMovement', short:'Déplacement', sign:1 },
  move_debuff: { label:'Déplacement réduit', icon:'👢', key:'bonus', stat:'displayMovement', short:'Déplacement', sign:-1 },
  range_bonus: { label:'Portée', icon:'🏹', key:'bonus', stat:'displayRange', short:'Portée' },
  dot:         { label:'Dégâts par tour', icon:'🩸', key:'formula' },
  dmg_bonus:   { label:'Dégâts bonus de l’arme', icon:'⚔️', key:'formula' },
  enchantment: { label:'Enchantement libre', icon:'✨', key:'effect' },
  affliction:  { label:'Affliction libre', icon:'💀', key:'effect' },
};

export function manualTokenEffect({ type, label, duration, bonus, formula, effect }, round) {
  const spec = manualEffectTypes[type];
  const turns = Number(duration) || null;
  const buff = {
    type, icon:spec.icon, sortLabel:label.trim() || spec.label, casterId:null,
    startRound:round, totalDuration:turns, expiresAtRound:turns ? round + turns - 1 : null,
  };
  if (spec.key === 'bonus') buff.bonus = spec.sign ? spec.sign * Math.abs(bonus) : Number(bonus);
  else if (spec.key === 'formula') buff.formula = formula.trim();
  else buff.effect = effect.trim();
  if (type === 'dmg_bonus') buff.slot = 'arme';
  if (type === 'move_bonus' || type === 'move_debuff') buff.slot = 'pieds';
  return buff;
}

// Ne jamais réécrire les champs non touchés. Une ancienne valeur peut être
// une formule, et un deuxième MJ peut avoir modifié le pion entre-temps.
export function tokenOverridePatch(previous, next, current, page, creature) {
  const patch = {};
  for (const [field, value] of Object.entries(next)) {
    if (previous[field] !== value && (current[field] ?? null) !== value) patch[field] = value;
  }
  if (!page || !('tokenW' in patch || 'tokenH' in patch)) return patch;
  const token = { ...current, ...patch };
  const extent = (key) => token[key] ?? token.tokenSize ?? creature?.[key] ?? creature?.tokenSize ?? 1;
  for (const [axis, span, key] of [['col', page.cols, 'tokenW'], ['row', page.rows, 'tokenH']]) {
    const limit = Number(span) - extent(key);
    if (!Number.isFinite(limit)) continue;
    const pos = Math.max(0, Math.min(limit, token[axis] ?? 0));
    if (pos !== (token[axis] ?? 0)) patch[axis] = pos;
  }
  return patch;
}
