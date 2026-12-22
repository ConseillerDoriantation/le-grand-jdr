// Une seule décomposition pour la création, le grimoire et la table.
// La table peut apporter les valeurs déjà résolues d'une créature ou d'une arme invoquée.
import { getMod, getMaitriseBonus } from './char-stats.js';
import { getMainWeapon, getArmorSetData, DEFAULT_UNARMED } from './equipment-utils.js';
import { runeCount, resolveSpellModifierStat, usesArmorSetBonuses, usesSpellMastery } from './spell-runes.js';
import { scaleSpellDiceFormula, splitSpellDiceFormula } from './spell-math.js';

export function signedFormula(dice, bonus) {
  if (/^-?\d+$/.test(dice)) return String(Number(dice) + bonus);
  return dice + (bonus > 0 ? '+' + bonus : bonus < 0 ? String(bonus) : '');
}

export function attackParts(s, c, options = {}) {
  const {
    source = 'spell', includePower = true,
    fallbackTouchStat, fallbackTouchMod, fallbackDmgStat, fallbackDmgMod, touchSetBonus,
  } = options;
  const main = c ? getMainWeapon(c) : null;
  const final = s.designMode === 'classic' && s.classicFormulaFinal;
  const input = String(s.degats ?? '').trim();
  const custom = !!input && input.toLowerCase() !== '= arme';
  const base = final || custom ? input : String(main?.degats || DEFAULT_UNARMED.degats).trim();
  const rank = includePower && !final ? runeCount(s, 'Puissance') : 0;
  // Une base numérique n'a pas de taille de dé : conserver le d6 de Puissance.
  const scaled = rank && /^\d+$/.test(base) ? rank + 'd6+' + base : scaleSpellDiceFormula(base, rank);
  const simple = /^\d+d\d+(?:[+-]\d+)*$/i.test(scaled.replace(/\s/g,''));
  const { rawDice, fixed } = simple ? splitSpellDiceFormula(scaled) : { rawDice:scaled, fixed:0 };
  const damageKey = main?.statAttaque || main?.toucherStat || 'force';
  const hitKey = main?.toucherStats?.[0] || main?.toucherStat || main?.degatsStats?.[0] || main?.degatsStat || 'force';
  const statKey = resolveSpellModifierStat(s, 'degatsStat', final ? '' : fallbackDmgStat || damageKey);
  const touchKey = resolveSpellModifierStat(s, 'toucherStat', fallbackTouchStat || hitKey);
  const mod = (key, override, fallback) => {
    if (!key) return 0;
    if (!override && Number.isFinite(fallback)) return fallback;
    return c ? getMod(c, key) : 0;
  };
  const statMod = mod(statKey, s.degatsStat, fallbackDmgMod);
  const touchMod = mod(touchKey, s.toucherStat, fallbackTouchMod);
  const mastery = c && s.designMode !== 'classic' && usesSpellMastery(s) ? getMaitriseBonus(c, main || {}, options.formats) : 0;
  const sets = usesArmorSetBonuses(s, { source });
  const armor = c && sets ? getArmorSetData(c)?.modifiers : null;
  const setBonus = armor?.damageSpellBonus || 0;
  const touchBonus = sets ? (touchSetBonus ?? armor?.toucherBonus ?? 0) : 0;
  const hitFormula = signedFormula('1d20', touchMod + touchBonus);
  // Les formules historiques en texte libre restent inchangées.
  const formula = simple || /^-?\d+$/.test(scaled)
    ? signedFormula(rawDice, fixed + statMod + mastery + setBonus) : scaled;
  return { formula, rawDice, fixed, statKey, statMod, mastery, setBonus, hitFormula, touchKey, touchMod, touchBonus,
    baseFormula:signedFormula(rawDice, fixed + mastery) };
}
