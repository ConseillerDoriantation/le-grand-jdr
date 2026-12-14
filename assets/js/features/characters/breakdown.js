// Détailler les entrées réellement utilisées par l'aventure. Les valeurs finales
// et les variables viennent du même calcul que la fiche et la table.
import { characterFormulaDetails, computeEquipDerivedBonus, calcOr, getItemStatBonus, getMod, ITEM_STAT_BY_FULL } from '../../shared/char-stats.js';
import { DEFAULT_CHARACTER_RULES, LEGACY_CHARACTER_RULES } from '../../shared/character-rules.js';
import { getDeckUsage } from '../../shared/spell-deck.js';
import { goldLabel, signedNumber } from '../../shared/format.js';
import { plural } from '../../shared/html.js';

const labels = {
  pv:'Points de vie', pm:'Points de magie', ca:'Classe d’armure', speed:'Vitesse', deck:'Capacité du deck',
};
const bonuses = { pv:'pvMaxBonus', pm:'pmMaxBonus', speed:'vitesseBonus', ca:'caBonus' };
const variableNames = {
  level:'Niveau', armorBase:'Base', equipCA:'Armure', equipBonus:'Équipement', shieldBonus:'Bouclier',
  armorDexMod:'Mod. DEX', pvBase:'Base PV', pmBase:'Base PM',
  intMod:'Mod. INT', dexMod:'Mod. DEX', conMod:'Mod. CON', sagMod:'Mod. SAG', chaMod:'Mod. CHA', forceMod:'Mod. FOR',
  intScore:'INT', dexScore:'DEX', conScore:'CON', sagScore:'SAG', chaScore:'CHA', forceScore:'FOR',
};
const normalize = s => String(s).replace(/\s+/g,'');
const row = (label, value) => ({ label, value });

function goldDetail(c) {
  const sum = list => (list || []).reduce((total, entry) => total + (parseFloat(entry?.montant) || 0), 0);
  const receipts = sum(c.compte?.recettes), expenses = sum(c.compte?.depenses);
  const tracked = receipts > 0 || expenses > 0;
  return {
    title:'Bourse', formula:tracked ? 'Gains − dépenses' : '', totalLabel:'Disponible', result:goldLabel(calcOr(c)),
    rows:tracked ? [row('Gains', '+' + goldLabel(receipts)), row('Dépenses', '−' + goldLabel(expenses))] : [],
  };
}

function scoreDetail(c, key) {
  const stat = Number(c.stats?.[key]) || 8;
  const level = Number.parseInt(c.statsLevelUps?.[key], 10) || 0;
  const equipment = Number(c.statsBonus?.[key]) || 0;
  const rows = [row('Base', stat - level), row('Points de niveau', signedNumber(level))];
  const items = Object.entries(c.equipement || {}).flatMap(([slot,item]) => {
    const n = item && getItemStatBonus(item, key);
    return n ? [{ name:item.nom || slot, n }] : [];
  });
  // Anciennes fiches : la somme enregistrée a priorité si la projection des
  // emplacements est incomplète. Ne jamais inventer un bonus pour combler l’écart.
  if (items.length && items.reduce((sum,item) => sum + item.n, 0) === equipment) {
    for (const { name,n } of items) rows.push(row(name, signedNumber(n)));
  } else rows.push(row('Équipement', signedNumber(equipment)));
  rows.push(row('Score', stat + equipment));
  return {
    title:ITEM_STAT_BY_FULL[key].label, score:true, totalLabel:'Modificateur',
    result:signedNumber(getMod(c, key)), rows,
  };
}

export function sheetBreakdown(c, key) {
  if (Object.hasOwn(ITEM_STAT_BY_FULL,key)) return scoreDetail(c, key);
  if (key === 'or') return goldDetail(c);
  const detail = characterFormulaDetails(c, key);
  if (!detail) return null;
  const { vars:v, equip, setBonus, raw, value } = detail;
  const standard = normalize(detail.formula) === normalize(DEFAULT_CHARACTER_RULES.formulas[key]);
  const legacy = normalize(detail.formula) === normalize(LEGACY_CHARACTER_RULES.formulas[key]);
  const vital = key === 'pv' || key === 'pm';
  const unit = key === 'speed' ? ' m' : '';
  const rows = [];
  let formula = '', note = '', totalLabel = vital ? 'Maximum' : 'Total';
  let result = String(value) + unit;
  const terms = new Set(String(detail.formula).match(/[a-z][a-z0-9_]*/gi));
  const baseField = vital && terms.has(key + 'Base') ? key + 'Base' : '';
  const add = (label, amount) => rows.push(row(label, signedNumber(amount) + unit));
  if (!standard && !legacy) {
    // Une formule MJ n'est pas forcément additive : afficher ses opérandes,
    // sans les faire passer pour des bonus à additionner.
    formula = String(detail.formula).replace(/[a-z][a-z0-9_]*/gi, name => variableNames[name] || name)
      .replaceAll('*','×').replaceAll('/', '÷');
    for (const term of terms) {
      if (term === baseField || !Object.hasOwn(v, term)) continue;
      rows.push(row(variableNames[term] || term, v[term]));
    }
    if (setBonus) rows.push(row('Avant effet de set', raw + unit));
  } else if (vital) {
    const stat = key === 'pv' ? 'CON' : 'SAG';
    const mod = key === 'pv' ? v.conMod : v.sagMod;
    const steps = legacy ? Math.max(0, v.level - 1) : v.level;
    if (terms.has(key === 'pv' ? 'conMod' : 'sagMod')) {
      const once = legacy && mod < 0;
      const progression = raw - v[baseField] - v.equipBonus;
      add(once ? 'Malus de ' + stat : `${stat} ${signedNumber(mod)} × ${plural(steps, 'niveau', 'niveaux')}`, progression);
    }
  } else if (key === 'ca') {
    rows.push(row('Base', v.armorBase));
    add('Dextérité', v.dexMod);
    if (v.shieldBonus) add('Bouclier', v.shieldBonus);
  } else if (key === 'speed') {
    rows.push(row('Vitesse de base', (raw - v.equipBonus - (legacy ? v.forceMod : 0)) + unit));
    if (legacy) add('Force', v.forceMod);
  } else if (key === 'deck' && standard) {
    const mods = [['Intelligence',v.intMod], ['Sagesse',v.sagMod], ['Charisme',v.chaMod]];
    const [label, best] = mods.sort((a,b) => b[1] - a[1])[0];
    rows.push(row('Niveau', v.level));
    add(label + ' · meilleur bonus', best);
    if (v.level + best < raw) add('Minimum garanti', raw - v.level - best);
  } else if (key === 'deck') {
    // Le détail de progression inclut l’arrondi de la formule historique.
    rows.push(row('Capacité de base', 3));
    add(`Intelligence · niv. ${v.level}`, raw - 3);
  }
  if ((standard || legacy) && bonuses[key]) {
    for (const [slot, item] of Object.entries(equip || {})) {
      if (!item) continue;
      const bonus = computeEquipDerivedBonus({ [slot]:item })[bonuses[key]];
      const amount = bonus + (key === 'ca' ? (parseInt(item.ca) || 0) : 0);
      if (amount) add(item.nom || slot, amount);
    }
  }
  if (setBonus) add('Bonus de set', setBonus);
  if (value > raw + setBonus) add('Minimum garanti', value - raw - setBonus);
  if (key === 'deck') {
    const { used, free } = getDeckUsage(c.deck_sorts);
    totalLabel = 'Places utilisées';
    result = `${used} / ${value}`;
    if (free) note = `Hors décompte : ${plural(free, 'sort')} toujours prêt${free > 1 ? 's' : ''}.`;
  }
  return { title:labels[key], baseField, baseValue:v[baseField], formula, rows, result, note, totalLabel };
}
