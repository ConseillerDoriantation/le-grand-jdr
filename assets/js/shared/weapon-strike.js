// La fiche, la mini-fiche et le VTT partagent le même calcul hors effets temporaires.
// Seule une vraie attaque de la deuxième main bénéficie des règles de cette main.
import { getMod, getMaitriseBonus } from './char-stats.js';
import { getArmorSetData } from './equipment-utils.js';

export function weaponStrike(c, weapon, { formats, secondary = false, style, fallbackKey = 'force' } = {}) {
  const keys = Array.isArray(weapon?.degatsStats) ? weapon.degatsStats.filter(Boolean) : [];
  if (!keys.length) keys.push(weapon?.degatsStat || weapon?.degatStat || weapon?.statAttaque || fallbackKey || 'force');
  const hitKey = weapon?.toucherStats?.[0] || weapon?.toucherStat || weapon?.statAttaque || keys[0];
  const hitMod = c ? getMod(c, hitKey) : 0;
  const rules = secondary ? style?.rules : null;
  const actionType = rules?.secondaryAction === 'bonus' ? 'bonus' : 'action';
  const suppressed = rules?.secondaryDamageMod === false;
  const damageParts = suppressed ? [] : keys.map(key => ({ key, mod:c ? getMod(c, key) : 0 }));
  const damageMod = damageParts.reduce((sum, p) => sum + p.mod, 0);
  const mastery = weapon?.isDefault ? 0 : getMaitriseBonus(c, weapon, formats);
  const set = c ? getArmorSetData(c).modifiers : null;
  const hitSet = Number(set?.toucherBonus) || 0;
  const damageSet = Number(set?.damageBonus) || 0;
  return {
    actionType, hitKey, hitMod, hitSet, hitTotal:hitMod + hitSet,
    keys, damageParts, suppressed, damageMod, mastery, damageSet,
    damageTotal:damageMod + mastery + damageSet,
  };
}
