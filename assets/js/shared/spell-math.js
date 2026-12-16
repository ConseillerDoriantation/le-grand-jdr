// ══════════════════════════════════════════════════════════════════════════════
// shared/spell-math.js — Cœurs PURS du calcul de sorts (sans DOM ni Firebase).
//
// Extrait de features/characters/spells-calc.js pour être testable « à froid »
// (node:test). Ces fonctions ne lisent QUE l'objet sort `s` (runes / champs).
// spells-calc.js les importe et les ré-exporte → API publique inchangée.
// ══════════════════════════════════════════════════════════════════════════════

/** Ajoute des dés à une formule sans perdre son bonus fixe (2d6+4 → 3d6+4). */
export function scaleSpellDiceFormula(formula, extraDice = 0) {
  const raw = String(formula || '').trim();
  const match = raw.match(/^(\d+)(d\d+)(.*)$/i);
  if (!match) return raw;
  return `${parseInt(match[1]) + (parseInt(extraDice) || 0)}${match[2]}${match[3] || ''}`;
}

/** Sépare les dés des bonus fixes (2d6+4-1 → dés 2d6, fixe +3). */
export function splitSpellDiceFormula(formula) {
  const compact = String(formula || '').replace(/\s+/g, '');
  const diceMatch = compact.match(/^(\d+d\d+)/i);
  if (!diceMatch) return { rawDice: formula, fixed: 0 };

  const rawDice = diceMatch[1];
  let fixed = 0;
  const termPattern = /([+-])(\d+)/g;
  let term;
  while ((term = termPattern.exec(compact.slice(rawDice.length))) !== null) {
    fixed += term[1] === '+' ? parseInt(term[2]) : -parseInt(term[2]);
  }
  return { rawDice, fixed };
}

/**
 * Relance tous les dés d'une action critique, sans rejouer son bonus fixe.
 * Ex. 3d6+4 produit 3 nouveaux d6 ; le +4 reste géré une seule fois par
 * la formule critique de l'aventure.
 */
export function rollCriticalDiceDetailed(formula, { maximize = false, random = Math.random } = {}) {
  const compact = String(formula || '').replace(/\s+/g, '');
  const match = compact.match(/^(\d+)[dD](\d+)(?:[+-]\d+)?$/);
  if (!match) return { rolls: [], mod: 0, total: 0, n: 0, sides: 0, formula: '0' };

  const n = Math.max(0, parseInt(match[1], 10) || 0);
  const sides = Math.max(0, parseInt(match[2], 10) || 0);
  if (!n || !sides) return { rolls: [], mod: 0, total: 0, n: 0, sides: 0, formula: '0' };

  const rolls = Array.from({ length: n }, () => (
    maximize ? sides : Math.floor(random() * sides) + 1
  ));
  return {
    rolls,
    mod: 0,
    total: rolls.reduce((sum, roll) => sum + roll, 0),
    n,
    sides,
    formula: `${n}d${sides}`,
  };
}

/** DoT d'affliction effectif (mode DoT). Manuel si fourni, sinon (1+nbPuiss)d4 +2. */
export function _calcAfflictionDot(s) {
  const manual = (s?.afflictionDotFormula || '').trim();
  if (manual) return manual;
  const nbPuiss = (s?.runes || []).filter(r => r === 'Puissance').length;
  const dice = 1 + nbPuiss;
  return `${dice}d4 +2`;
}

/** Libellé "source" du DoT auto (info UI). */
export function _autoSourceAfflictionDot(s) {
  const nbP = (s?.runes || []).filter(r => r === 'Puissance').length;
  if (nbP === 0) return '1 Affliction · base';
  if (nbP === 1) return '+1 Puiss · 1 dé bonus';
  return `+${nbP} Puiss · ${nbP} dés bonus`;
}

/** Dégâts bonus d'Enchantement (mode Dégâts). Vide en mode État. */
export function _calcEnchantDegats(s) {
  if ((s.enchantMode || 'dmg') === 'etat') return '';
  const manual = (s.enchantDegats || '').trim();
  if (manual) return manual;
  const nbPuiss = (s.runes || []).filter(r => r === 'Puissance').length;
  return `${1 + nbPuiss}d4 +2`;
}

/** Le sort présente-t-il une lacération (branche Affliction ou ancienne rune) ? */
export function _hasLaceration(s) {
  const r = s?.runes || [];
  return r.includes('Lacération')
      || (s?.afflictionMode === 'laceration' && r.includes('Affliction'));
}

/** Lacération : réduction CA cible = -1 par rune Affliction (plafond jeu -2 / -4). */
export function _calcLaceration(s) {
  const r = s?.runes || [];
  const nb = (s?.afflictionMode === 'laceration' && r.includes('Affliction'))
    ? r.filter(x => x === 'Affliction').length
    : r.filter(x => x === 'Lacération').length;
  if (!nb) return null;
  return { runes: nb, reduction: nb, max: 2, maxElite: 4 };
}

/** Chance : réduction RC critique, plafonnée à 17-20 (×1→19 · ×2→18 · ×3+→17). */
export function _calcChance(s) {
  const nb = (s.runes || []).filter(r => r === 'Chance').length;
  if (!nb) return null;
  const reduction = Math.min(nb, 3);
  return { runes: nb, rc: 20 - reduction, reduction, capped: nb > 3 };
}

/** Un drain ne restitue jamais plus de vie qu'il n'en retire. */
export function _calcDrainPct(s) {
  const ranks = (s?.runes || []).filter(r => r === 'Protection').length;
  return ranks ? Math.min(1, (ranks + 1) / 4) : 0;
}

/** Un seul plafond par lancement, même en zone, calculé hors dés de Puissance.
 * Les immunités, absorptions et dégâts au-delà des PV restants ne nourrissent pas le drain. */
export function drainHealing(targets, ratio, baseMaximum) {
  const dealt = targets.reduce((n, hit) => {
    if (!hit.hit && !hit.halfDmg) return n;
    return n + Math.max(0, Number(hit.dmgApplied ?? hit.dmgTotal) || 0);
  }, 0);
  return drainAmount(dealt, ratio, baseMaximum);
}

export function drainAmount(removed, ratio, baseMaximum) {
  const base = Math.min(removed, baseMaximum ?? removed);
  return base > 0 && ratio > 0 ? Math.max(1, Math.floor(base * Math.min(1, ratio))) : 0;
}

/** DD du JS de concentration : 11 - 2×(n-1), minimum 5. */
export function _calcConcentrationDD(s) {
  const nb = (s?.runes || []).filter(r => r === 'Concentration').length;
  if (!nb) return null;
  return Math.max(5, 11 - 2 * (nb - 1));
}

/** DD d'Affliction : base 11, +2 par rune supplémentaire. */
export function _calcAfflictionDD(s) {
  const count = (s?.runes || []).filter(r => r === 'Affliction').length;
  return count > 0 ? 11 + 2 * (count - 1) : null;
}
