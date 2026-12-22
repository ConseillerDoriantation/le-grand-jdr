import { normalizeWeaponFamilyKey, resolveWeaponFamily } from './weapon-family.js';
import { normalizeWeaponTechnique, selectedSpecialtyId } from './weapon-techniques.js';

// Les deux modèles de la console servent aussi de choix de départ. Ils ne
// sont pas écrits dans le catalogue et ne se cumulent pas avec une technique.
export const CONTROL_STRIKE = {
  icon:'⚔️', label:'Frappe maîtrisée', description:'Coup sûr : +2 au toucher, −2 dégâts.',
  allowWithAbilities:false, attackModifier:2, damageMalusFlat:2,
};
export const POWER_STRIKE = {
  icon:'💥', label:'Coup puissant', description:'Sacrifie la précision pour porter un impact plus lourd.',
  defenseBonus:2, extraDamageFlat:2,
};
const defaults = [
  normalizeWeaponTechnique({...CONTROL_STRIKE, id:'basic_control', specialty:true}),
  normalizeWeaponTechnique({...POWER_STRIKE, id:'basic_power', specialty:true, allowWithAbilities:false,
    description:'La CA à battre augmente de 2. En cas de touche, +2 dégâts.'}),
];

function alreadyConfigured(t, model) {
  if (t.id === model.id || normalizeWeaponFamilyKey(t.label) === normalizeWeaponFamilyKey(model.label)) return true;
  return model === defaults[0] ? t.attackModifier > 0 && t.damageMalusFlat > 0
    : (t.defenseBonus > 0 || t.attackModifier < 0) && t.extraDamageFlat > 0;
}

export function familyWithSpecialties(family, formats) {
  if (!family?.id) return null;
  const techniques = Array.isArray(family.techniques) ? family.techniques.filter(t => t?.label) : [];
  // Un choix de spécialités du MJ remplace les suggestions. Une technique
  // existante, même verrouillée ou payante, n'a jamais de copie gratuite.
  if (family.specialtiesDisabled || techniques.some(t => t.specialty)) {
    return family.techniques?.length === techniques.length ? family : {...family, techniques};
  }
  const offered = defaults.filter(model => !techniques.some(t => alreadyConfigured(t, model)));
  // Quand une famille libre rejoint le catalogue, lire l'ancien choix sans
  // réécrire la fiche. Une correspondance ambiguë ne décide pas pour le joueur.
  const key = normalizeWeaponFamilyKey(family.label);
  const unique = key && Array.isArray(formats)
    && formats.filter(f => normalizeWeaponFamilyKey(f?.label) === key).length === 1;
  const alias = unique ? {legacyChoiceId:`legacy:${key}`} : {};
  return { ...family, ...alias, techniques:[...techniques, ...offered] };
}

export function disciplineForWeapon(formats, item) {
  if (!item?.nom || item.isDefault || !item.degats) return null;
  const family = resolveWeaponFamily(formats, item);
  if (family) return familyWithSpecialties(family, formats);
  // Anciennes armes sans type configuré : choix partagé par libellé de famille.
  const label = String(item.sousType || item.typeArme || item.format || 'Autres armes').trim();
  return familyWithSpecialties({id:`legacy:${normalizeWeaponFamilyKey(label)}`, label, techniques:[], legacy:true});
}

export function strikeTechniques(character, family) {
  if (!family) return [];
  const active = selectedSpecialtyId(character, family.id, family.legacyChoiceId);
  return (family.techniques || []).filter(t => t && (!t.specialty || t.id === active));
}
