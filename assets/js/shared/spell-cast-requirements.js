// Valeurs communes au grimoire et au VTT. Pas de lecture du catalogue.

import { plural } from './html.js';
export function resolveSpellCastRange(spell, fallback = 1) {
  const explicit = parseInt(spell?.portee);
  return Number.isFinite(explicit) ? explicit : fallback;
}

export function spellTargetsCaster(spell) {
  return !!spell?.targetSelf || (spell?.designMode === 'classic' && spell.classicTarget === 'self');
}

export function spellCastRangeLabel(spell, fallback = 1) {
  const range = resolveSpellCastRange(spell, fallback);
  return spellTargetsCaster(spell) || range === 0 ? 'Sur soi' : `${plural(range, 'case')}`;
}

export function getSpellCastConsumable(spell) {
  const cons = spell?.consumable;
  return cons?.nom ? {
    itemId: cons.itemId || '', nom: cons.nom,
    qty: Math.max(1, parseInt(cons.qty) || 1), required: cons.required !== false,
  } : null;
}
