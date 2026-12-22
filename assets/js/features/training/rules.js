import { loadArmorSetSettings } from '../../shared/armor-set-settings.js';
import { loadCharacterRules } from '../../shared/character-rules.js';
import { loadConditionLibrary } from '../../shared/conditions.js';
import { loadDamageTypes } from '../../shared/damage-types.js';
import { loadEquipmentSlots } from '../../shared/equipment-slots.js';
import { loadSpellMatrices } from '../../shared/spell-matrices.js';
import { loadSpellSystem } from '../../shared/spell-system.js';
import { loadWeaponFormats } from '../../shared/weapon-formats.js';
import { loadCombatStyles } from '../characters/data.js';

// Côté fiche : réutilise les caches de la session, sans nouvel abonnement.
// Côté terrain : mêmes normaliseurs, uniquement depuis les copies en mémoire.
export async function trainingRules() {
  const [armor, rules, library, types, slots, matrices, system, formats, styles] = await Promise.all([
    loadArmorSetSettings(), loadCharacterRules(), loadConditionLibrary(), loadDamageTypes(),
    loadEquipmentSlots(), loadSpellMatrices(), loadSpellSystem(), loadWeaponFormats(), loadCombatStyles(),
  ]);
  return {
    armor_sets: armor, character_rules: rules, conditions: { library }, damage_types: { types },
    equipment_slots: { slots }, spell_matrices: matrices, spell_system: system,
    weapon_formats: { formats }, combat_styles: { styles },
  };
}
