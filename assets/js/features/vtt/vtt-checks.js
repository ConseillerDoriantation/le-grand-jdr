// Une seule règle pour la préparation du jet, le lancer et le message envoyé.
// La fiche et les états sont relus au moment du jet : aucun résultat n'est
// conservé entre deux lancers. Les bonus de compétence ne touchent pas aux
// jets de caractéristique, même si les deux portent le même nom.
import { foldText } from '../../shared/html.js';
import { computeEquipSkillBonus } from '../../shared/char-stats.js';
import { getArmorSetData } from '../../shared/equipment-utils.js';
import { combineArmorRollMode, getArmorSetRollModeFor } from '../../shared/armor-set-settings.js';

// Une seule entrée par test. Une compétence MJ portant le nom d'une
// caractéristique conserve son calcul (maîtrise, équipement, armure et stats).
// Une association volontaire à une autre stat reste dans les compétences.
export function groupRollChoices(abilities = [], skills = []) {
  const byName = new Map(skills.map(s => [foldText(s.name).trim(), s]));
  const shortcuts = [];
  const used = new Set();
  for (const ability of abilities) {
    const configured = byName.get(foldText(ability.name).trim());
    if (!configured) {
      shortcuts.push({ ...ability, ability:true });
    } else if (configured.stat === ability.stat) {
      shortcuts.push(configured);
      used.add(configured);
    }
  }
  return { shortcuts, other:skills.filter(s => !used.has(s)) };
}

export function checkModeLabel(mode) {
  return mode === 'advantage' ? 'Avantage' : mode === 'disadvantage' ? 'Désavantage' : 'Normal';
}

export function prepareChecks(character, { mode = 'normal', bonus = 0, statMod, conditionMode } = {}) {
  const armor = character && getArmorSetData(character);
  const stats = new Map();
  return (key, name, ability = false) => {
    if (!stats.has(key)) stats.set(key, {
      mod:statMod?.(key) || 0,
      conditionRollMode:conditionMode?.(key) || '',
    });
    const { mod, conditionRollMode } = stats.get(key);
    const armorRollMode = armor ? getArmorSetRollModeFor(armor, { stat:key, skill:ability ? '' : name }) : '';
    const equipSkillBonus = character && !ability ? computeEquipSkillBonus(character.equipement || {}, name) : 0;
    const skills = character?.competences;
    const level = !ability && skills && !Array.isArray(skills) ? skills[name] : null;
    const skillProfBonus = level === 'forme' || level === 'expert' ? 2 : 0;
    const skillMode = level === 'expert' ? 'advantage' : '';
    const effectiveRollMode = [armorRollMode,conditionRollMode,skillMode].reduce(combineArmorRollMode, mode);
    const base = mod + equipSkillBonus + skillProfBonus;
    return {
      mod, base, totalModifier:base + bonus, level, equipSkillBonus, skillProfBonus,
      armorRollMode, conditionRollMode, effectiveRollMode,
    };
  };
}
