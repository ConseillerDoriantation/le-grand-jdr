// Helpers purs pour conserver fidèlement les valeurs d'une arme naturelle
// lorsqu'une créature du bestiaire est convertie en combattant VTT/éditeur.
import { CR_STATS } from './creature-rules.js';

const keys = new Set(CR_STATS.map(([key]) => key));

/** Une case vidée explicitement (null) doit rester vide, même si la fiche
 * importée avait autrefois une valeur dans « stats ». Zéro est un score. */
export function creatureScore(beast, key) {
  if (!keys.has(key)) return null;
  const raw = beast?.[key] === undefined ? beast?.stats?.[key] : beast[key];
  if (typeof raw !== 'number' && !(typeof raw === 'string' && /^\d+$/.test(raw.trim()))) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** Même personnage de calcul dans l’éditeur et sur la table. */
export function creatureSpellStats(beast) {
  return Object.fromEntries(CR_STATS.map(([key]) => [key, creatureScore(beast,key) ?? 10]));
}

/** Une référence explicite évite de changer l'ordre des attaques en jeu.
 * Les fiches historiques continuent d'utiliser la première de la liste. */
export function spellWeapon(weapons) {
  if (!Array.isArray(weapons)) return null;
  return weapons.find(w => w?.referenceSort === true) || weapons[0] || null;
}

/** Le VTT attend un montant fixe ou un seul groupe de dés et son modificateur.
 * Le simulateur développe au plus 30 dés. Un champ vide signifie « effets seuls ».
 * Ne jamais transformer une faute de saisie en nombre fixe (parseInt du VTT). */
export function attackDiceInput(input) {
  const raw = String(input ?? '').replace(/\s+/g,'').toLowerCase();
  if (!raw) return '';
  if (/^\d+$/.test(raw)) return Number.isSafeInteger(+raw) ? String(+raw) : null;
  const m = /^(\d*)d(\d+)([+-]\d+)?$/.exec(raw);
  if (!m) return null;
  const count = +(m[1] || 1), sides = +m[2], offset = +(m[3] || 0);
  if (!count || count > 30 || !sides || !Number.isSafeInteger(count * sides + Math.abs(offset))) return null;
  return String(count) + 'd' + sides + (offset > 0 ? '+' + offset : offset || '');
}

/** Résumé de lecture uniquement : ne change ni les dés ni les bonus sauvegardés. */
export function attackDamageLabel(dice, bonus = 0) {
  const clean = attackDiceInput(dice);
  if (clean == null) return 'Formule à corriger';
  if (!clean) return '0';
  if (!clean.includes('d')) return String(Math.max(0,+clean + bonus));
  const [base] = clean.split(/[+-]/);
  const fixed = Number(clean.slice(base.length)) + bonus;
  return base + (fixed > 0 ? '+' + fixed : fixed || '');
}

/** Formule complète de l'arme, bonus fixe inclus une seule fois. */
export function naturalWeaponDamageFormula(weapon = {}, fallback = '') {
  let formula = String(weapon?.degats || fallback || '').trim();
  const flat = parseInt(weapon?.degatsFlat) || 0;
  if (flat && !/[+\-]\s*\d+\s*$/.test(formula)) {
    formula = `${formula}${flat > 0 ? ' +' : ' '}${flat}`.trim();
  }
  return formula;
}

/**
 * Valeurs de combat automatiques d'une arme naturelle.
 * Le toucher fixe appartient à l'arme : il doit s'ajouter au modificateur de
 * caractéristique, y compris lorsque la caractéristique vaut « aucune ».
 */
export function naturalWeaponCombatContext(weapon = {}, statModifier = () => 0) {
  const damageStat = weapon?.degatsStat || 'force';
  const touchStat = weapon?.toucherStat || damageStat;
  const damageStatMod = damageStat === 'none' ? 0 : (Number(statModifier(damageStat)) || 0);
  const touchStatMod = touchStat === 'none' ? 0 : (Number(statModifier(touchStat)) || 0);
  const touchFlat = parseInt(weapon?.toucherFlat) || 0;

  return {
    damageFormula: naturalWeaponDamageFormula(weapon, '1d4'),
    damageStat,
    touchStat,
    damageStatMod,
    touchStatMod,
    touchFlat,
    touchTotal: touchStatMod + touchFlat,
  };
}
