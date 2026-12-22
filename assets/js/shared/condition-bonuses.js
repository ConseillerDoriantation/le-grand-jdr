// Les paliers sont ceux du porteur, pas du personnage qui lance le sort.
function bonusSteps(effects) {
  return Array.isArray(effects.dmgDealtBonusByLevel)
    ? effects.dmgDealtBonusByLevel
      .filter(row => Number.isFinite(parseInt(row?.minLevel, 10)) && String(row?.formula || '').trim())
      .sort((a, b) => parseInt(a.minLevel, 10) - parseInt(b.minLevel, 10))
    : [];
}

export function conditionDamageFormula(effects = {}, level = 1, override = '') {
  if (String(override || '').trim()) return String(override).trim();
  const lvl = Math.max(1, parseInt(level, 10) || 1);
  let formula = String(effects.dmgDealtBonus || '').trim();
  for (const row of bonusSteps(effects)) {
    if (lvl >= parseInt(row.minLevel, 10)) formula = String(row.formula).trim();
  }
  return formula;
}

export function conditionDamageScale(effects, override = '') {
  if (override) return `+${override}`;
  const steps = bonusSteps(effects).map(row => `+${row.formula} niv. ${row.minLevel}`);
  return [`+${effects.dmgDealtBonus}`, ...steps].join(' / ');
}

const physical = ['physique', 'contondant', 'perforant', 'tranchant'];
const displayName = key => String(key).replace(/^./, c => c.toUpperCase());
const list = value => Array.isArray(value) ? value : value ? [value] : [];

// Un même texte pour le grimoire et le VTT ; ne pas annoncer un bonus au
// toucher, ni une réduction de tous les éléments pour un effet restreint.
export function conditionBonusNotes(effects, override = '') {
  const notes = [];
  if (effects.dmgDealtBonus && effects.dmgDealtBonusScalesWithPower === false) {
    const stat = effects.dmgDealtRequiredStat;
    const source = effects.dmgDealtMeleeOnly ? 'en mêlée' : effects.dmgDealtWeaponOnly ? 'avec une arme' : '';
    notes.push(`${conditionDamageScale(effects,override)} dégâts${source ? ' '+source : ''}${stat ? ' ('+displayName(stat)+')' : ''}`);
  }
  if (effects.dmgReductionPct) {
    const types = list(effects.dmgReductionTypes);
    const scope = types.length === physical.length && physical.every(id => types.includes(id))
      ? ' physiques' : types.length ? ` (${types.join(', ')})` : '';
    notes.push(`−${effects.dmgReductionPct} % de dégâts${scope} reçus`);
  }
  const tests = list(effects.checkAdvantageStats).map(displayName).join(', ');
  const saves = list(effects.saveAdvantageStats).map(displayName).join(', ');
  if (tests && tests === saves) notes.push(`avantage aux tests et sauvegardes de ${tests}`);
  else {
    if (tests) notes.push(`avantage aux tests de ${tests}`);
    if (saves) notes.push(`avantage aux sauvegardes de ${saves}`);
  }
  if (effects.breakConcentration) notes.push('interrompt la concentration du porteur');
  if (effects.cantCastSpells) notes.push('sorts bloqués');
  return notes;
}
