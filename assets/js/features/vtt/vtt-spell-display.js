// ══════════════════════════════════════════════════════════════════════════════
// VTT — Affichage & formules de sorts (calcul pur, sans canvas ni Firestore)
// ──────────────────────────────────────────────────────────────────────────────
// Module LEAF : ne dépend que de helpers partagés (équipement, stats) et des
// caches de règles dans VS (damageTypes/weaponFormats). Importé par vtt.js ET
// vtt-mini-fiche.js → la mini-fiche n'a plus AUCUN import depuis vtt.js.
// ══════════════════════════════════════════════════════════════════════════════
import { attackParts } from '../../shared/spell-attack.js';
import { healingParts } from '../../shared/spell-healing.js';
import { VS } from './vtt-state.js';

// Rune virtuelle d'action (Réaction / Action Bonus condensées à l'affichage).
export const VTT_ACTION_RUNE = 'Déclenchement';

// Parse "NdM[+K]" ou nombre fixe → { n, sides, mod } ou null si non-formule.
export function _parseDice(formula) {
  if (!formula) return null;
  // Tolère les espaces autour du +/- (ex: "1d4 +2", "2d6 + 3", "1d4-2")
  const cleaned = String(formula).replace(/\s+/g, '');
  const m = cleaned.match(/^(\d+)[dD](\d+)([+-]\d+)?$/);
  return m ? { n:+m[1], sides:+m[2], mod:+(m[3]||0) } : null;
}

/** Valeur maximale possible d'une formule de dés (ex: "2d6+3" → 15). */
export function _maxDice(formula) {
  const p = _parseDice(formula);
  return p ? p.n * p.sides + p.mod : Math.max(1, parseInt(formula)||1);
}

export function _maxEffectDisplay(formula, fixed = 0) {
  const str = String(formula || '').trim();
  if (!str) return '';
  const diceMatch = str.match(/(\d+\s*d\s*\d+(?:\s*[+-]\s*\d+)?)/i);
  const base = diceMatch ? _maxDice(diceMatch[1]) : parseInt(str);
  if (!Number.isFinite(base)) return str;
  const suffix = /\/\s*(tour|t)\b/i.test(str) ? '/tour' : '';
  return `${base + (parseInt(fixed) || 0)}${suffix}`;
}

export function _effectDisplay(opt, formula, fixed = 0) {
  return opt?.mjAlwaysMax ? _maxEffectDisplay(formula, fixed) : String(formula || '');
}

/** Le plafond de Drain est la frappe de base, sans les autres modificateurs. */
export function _vttSortDmgFormula(s, c, opts = {}) {
  const parts = attackParts(s, c, { formats:VS.weaponFormats, ...opts });
  return opts.includePower === false ? parts.baseFormula : parts.formula;
}

export function vttHealingParts(s, c, { source = 'spell', mana = false } = {}) {
  const magic = !!(s?.noyauTypeId && VS.damageTypes?.find(x => x.id === s.noyauTypeId)?.isMagic);
  return healingParts(s,c,{ magic, source, mana, formats:VS.weaponFormats });
}

export function _vttSortSoinFormula(s, c, options) {
  return vttHealingParts(s,c,options).formula;
}

export function _vttAmpDispCircleSize(nbAmp, nbDisp) {
  const rank = Math.min(parseInt(nbAmp) || 0, parseInt(nbDisp) || 0);
  return rank >= 1 ? (4 * rank - 1) : 0;
}

export function _vttSpellActionMode(s) {
  const runes = s?.runes || [];
  // actionMode explicite (sort/objet) honoré tel quel — il n'est jamais
  // positionné sans intention, donc pas de faux positif sur un sort normal.
  if (s?.actionMode === 'reaction' || s?.actionMode === 'action_bonus') return s.actionMode;
  if (runes.includes('Réaction')) return 'reaction';
  if (runes.includes('Action Bonus')) return 'action_bonus';
  return 'action';
}

export function _vttDisplayRunes(runes = []) {
  let hasActionRune = false;
  const out = [];
  runes.forEach(r => {
    if (r === 'Réaction' || r === 'Action Bonus' || r === VTT_ACTION_RUNE) {
      if (!hasActionRune) out.push(VTT_ACTION_RUNE);
      hasActionRune = true;
      return;
    }
    out.push(r);
  });
  return out;
}
