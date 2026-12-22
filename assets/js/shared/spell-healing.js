// Une formule de soin est décomposée une fois : la fiche lit « formula »,
// le VTT lance « rawDice » et applique chaque contribution une seule fois.
import { getMod, getMaitriseBonus } from './char-stats.js';
import { getMainWeapon, getArmorSetData } from './equipment-utils.js';
import { protectionRunesFor, resolveSpellModifierStat, usesArmorSetBonuses, usesHealingMastery } from './spell-runes.js';
import { scaleSpellDiceFormula, splitSpellDiceFormula } from './spell-math.js';

export function healingStat(s, main, magic) {
  const final = s.designMode === 'classic' && s.classicFormulaFinal;
  const auto = magic ? (main?.isDefault ? 'intelligence' : main?.statAttaque || 'intelligence') : 'constitution';
  return resolveSpellModifierStat(s, 'degatsStat', final ? '' : auto);
}

export function healingParts(s, c, { magic = false, source = 'spell', mana = false, formats } = {}) {
  const main = c ? getMainWeapon(c) : null;
  const final = s.designMode === 'classic' && s.classicFormulaFinal;
  const rank = final ? 0 : protectionRunesFor(s, mana ? 'mana' : 'soin');
  const input = String(s.soin ?? '').trim();
  const custom = !!input && input.toLowerCase() !== '= base';
  const base = custom ? input : mana ? Math.max(1,rank) + 'd4' : '1d4';
  const scaled = !mana && rank ? scaleSpellDiceFormula(base,rank) : base;
  const numeric = /^-?\d+$/.test(scaled);
  const dice = /^\d+d\d+(?:[+-]\d+)*$/i.test(scaled.replace(/\s/g,''));
  const { rawDice, fixed } = dice ? splitSpellDiceFormula(scaled) : { rawDice:scaled, fixed:0 };
  // Les anciennes formules libres ne doivent pas être amputées ni interprétées.
  const key = mana ? resolveSpellModifierStat(s,'degatsStat') : healingStat(s, main, magic);
  const statKey = dice || numeric ? key : null;
  const statMod = statKey && c ? getMod(c, statKey) : 0;
  const mastery = c && !mana && !final && usesHealingMastery(s, magic, statKey)
    ? getMaitriseBonus(c, main || {}, formats) : 0;
  const setBonus = c && !mana && (dice || numeric) && usesArmorSetBonuses(s, { source })
    ? getArmorSetData(c)?.modifiers?.healBonus || 0 : 0;
  const bonus = fixed + statMod + mastery + setBonus;
  const formula = numeric ? String(Number(rawDice) + bonus)
    : rawDice + (bonus > 0 ? '+' + bonus : bonus < 0 ? String(bonus) : '');
  return { formula, rawDice, fixed, statKey, statMod, mastery, setBonus };
}
