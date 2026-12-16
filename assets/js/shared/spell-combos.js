// Même décision, que l'on compose le sort ou qu'on le lance. Pas d'accès au réseau ici.
import { isRuneV2, forgeCombos } from './rune-forge.js';
const ACTION_RUNE = 'Déclenchement';

export function spellActionMode(s) {
  if (s?.designMode === 'classic'
      && ['action', 'action_bonus', 'reaction'].includes(s?.actionMode)) return s.actionMode;
  const runes = s?.runes || [];
  if (runes.includes(ACTION_RUNE) && (s?.actionMode === 'reaction' || s?.actionMode === 'action_bonus')) return s.actionMode;
  if (runes.includes('Réaction')) return 'reaction';
  if (runes.includes('Action Bonus')) return 'action_bonus';
  return 'action';
}

export function spellTypes(s = {}) {
  if (Array.isArray(s.types) && s.types.length) return s.types;
  // Legacy
  if (s.typeSoin) return ['defensif'];
  if (s.noyau)   return ['offensif'];
  return ['utilitaire'];
}

/** Construit le compteur des runes depuis un sort. */
export function runeCounts(s) {
  const counts = Object.create(null);
  (s?.runes || []).forEach(r => { counts[r] = (counts[r] || 0) + 1; });
  if ((counts[ACTION_RUNE] || 0) > 0) {
    if (spellActionMode(s) === 'reaction') counts.Réaction = Math.max(counts.Réaction || 0, counts[ACTION_RUNE]);
    if (spellActionMode(s) === 'action_bonus') counts['Action Bonus'] = Math.max(counts['Action Bonus'] || 0, counts[ACTION_RUNE]);
  }
  return counts;
}

export const COMBO_RULES = Object.freeze({
  drain: (counts, s) => counts.Protection > 0 && spellTypes(s).includes('offensif'),
  arme_invoquee: (counts) => counts.Enchantement > 0 && counts.Invocation > 0,
  sentinelle: (counts) => counts.Affliction > 0 && counts.Invocation > 0,
  canalise_persistant: (counts) => (counts.Durée || 0) > 0 && counts.Concentration > 0 && (counts.Réaction || 0) === 0,
  bouclier_reactif: (counts, s) => counts.Réaction > 0 && counts.Protection > 0 && (s?.protectionMode || 'ca') === 'ca',
  regeneration: (counts, s) => counts.Protection > 0 && counts.Affliction > 0 && (counts.Invocation || 0) === 0 && s?.afflictionMode !== 'laceration',
  sort_suspendu: (counts) => (counts.Concentration || 0) > 0 && counts.Réaction > 0
    && (counts.Affliction || 0) === 0 && (counts.Enchantement || 0) === 0
    && (counts.Invocation || 0) === 0 && (counts.Lacération || 0) === 0,
  coup_chance: (counts) => (counts.Chance || 0) > 0 && counts.Réaction > 0,
});
export const COMBO_IDS = Object.freeze(Object.keys(COMBO_RULES));

export const COMBO_DEFAULTS = Object.freeze({
  drain:                { enabled: true, name: 'Drain personnel' },
  arme_invoquee:        { enabled: true, name: 'Arme invoquée' },
  sentinelle:           { enabled: true, name: 'Sentinelle / Piège' },
  canalise_persistant:  { enabled: true, name: 'Sort canalisé persistant' },
  bouclier_reactif:     { enabled: true, name: 'Bouclier réactif' },
  regeneration:         { enabled: true, name: 'Régénération' },
  sort_suspendu:        { enabled: true, name: 'Sort suspendu' },
  coup_chance:          { enabled: true, name: 'Coup de chance' },
});

export function getComboConfig(matrices, comboId) {
  const def = COMBO_DEFAULTS[comboId] || { enabled: true, name: comboId };
  const ov  = matrices?.combos?.[comboId];
  return {
    enabled: ov?.enabled !== undefined ? !!ov.enabled : def.enabled,
    name:    (ov?.name && ov.name.trim()) ? ov.name.trim() : def.name,
  };
}

/** Le Drain ne porte que sur un impact. Les soins sur la durée, le contrôle
 * et les invocations passent par d'autres branches de résolution sur la table. */
export function hasRuneImpact(s, active, counts = runeCounts(s)) {
  if (active.has('coup_chance') || counts.Invocation) return false;
  if (counts.Affliction && s.afflictionMode !== 'laceration') return false;
  if (counts.Amplification && !counts.Dispersion && !counts.Enchantement && s.ampMode === 'deplacement') return false;
  if (counts.Enchantement && (!String(s.degats || '').trim()
      || s.enchantMode === 'toucher' || s.enchantMode === 'deplacement')) return false;
  return spellTypes(s).includes('offensif') || !!counts.Lacération || !!counts.Affliction;
}

export function activeRuneCombos(spell, matrices, counts = runeCounts(spell)) {
  if (!spell || spell.designMode === 'classic') return new Set();
  if (isRuneV2(spell)) return new Set(forgeCombos(spell).filter(id => getComboConfig(matrices,id).enabled));
  const active = new Set(COMBO_IDS.filter(id => COMBO_RULES[id](counts, spell) && getComboConfig(matrices, id).enabled));
  if (active.has('drain') && !hasRuneImpact(spell, active, counts)) active.delete('drain');
  return active;
}
