// ══════════════════════════════════════════════════════════════════════════════
// SHARED / CHAR-STATS.JS — Calculs de statistiques des personnages
// Source unique de vérité : toutes les features importent d'ici.
//   import { getMod, calcCA, calcPVMax, calcPMMax, calcOr } from '../shared/char-stats.js';
// ══════════════════════════════════════════════════════════════════════════════

// ── Métadonnées des statistiques ──────────────────────────────────────────────
import { evaluateCharacterFormula, getCharacterRules } from './character-rules.js';
import { getSecondaryWeaponSlotId } from './equipment-slots.js';
import { normalizeWeaponFamilyKey, resolveWeaponFamily } from './weapon-family.js';
// Cycle assumé char-stats ↔ equipment-utils : usage UNIQUEMENT à l'exécution
// (jamais au chargement) et `getArmorSetData` est une déclaration de fonction
// hoistée → le binding existe même si equipment-utils finit d'évaluer après.
import { getArmorSetData } from './equipment-utils.js';

// Modificateurs plats accordés par les sets d'armure actifs (effets de palier).
// Enveloppé : si les réglages de set ne sont pas chargés, on ne casse pas le calcul.
function _armorSetMods(c) {
  try { return getArmorSetData(c)?.modifiers || null; } catch { return null; }
}

export const STAT_META = [
  { key: 'force',        label: 'Force',        color: '#ff6b6b' },
  { key: 'dexterite',    label: 'Dextérité',    color: '#22c38e' },
  { key: 'intelligence', label: 'Intelligence', color: '#4f8cff' },
  { key: 'constitution', label: 'Constitution', color: '#f59e0b' },
  { key: 'sagesse',      label: 'Sagesse',      color: '#b47fff' },
  { key: 'charisme',     label: 'Charisme',     color: '#fd6c9e' },
];

export const ITEM_STAT_META = [
  { full: 'force',        store: 'fo',  aliases: ['for'], short: 'For', label: 'Force' },
  { full: 'dexterite',    store: 'dex', short: 'Dex', label: 'Dextérité' },
  { full: 'intelligence', store: 'in',  short: 'Int', label: 'Intelligence' },
  { full: 'sagesse',      store: 'sa',  short: 'Sag', label: 'Sagesse' },
  { full: 'constitution', store: 'co',  short: 'Con', label: 'Constitution' },
  { full: 'charisme',     store: 'ch',  short: 'Cha', label: 'Charisme' },
];

export const ITEM_STAT_BY_FULL  = Object.fromEntries(ITEM_STAT_META.map(s => [s.full,  s]));
export const ITEM_STAT_BY_STORE = Object.fromEntries(
  ITEM_STAT_META.flatMap(s => [s.store, ...(s.aliases || [])].map(store => [store, s]))
);

/** Retourne le label court d'une stat (ex: 'dexterite' → 'Dex'). */
export function statShort(key) {
  return ITEM_STAT_BY_FULL[key]?.short || '';
}

/**
 * Lit le bonus de base d'un item, sans tenir compte des améliorations
 * (`upgrades.statBonus`). Utile pour la revente / boutique / recettes
 * où l'on veut la valeur originale de l'item.
 * Le repli fourni, par exemple un ancien texte libre, ne prime jamais sur un zéro explicite.
 */
export function getItemBaseStatBonus(item = {}, statOrStore = '', fallback = 0) {
  const meta = ITEM_STAT_BY_FULL[statOrStore] || ITEM_STAT_BY_STORE[statOrStore];
  if (!meta) return 0;
  const stores = [meta.store, meta.full, ...(meta.aliases || [])];
  const bags = [item?.statBonuses, item?.statsBonus].filter(bag => bag && typeof bag === 'object');
  for (const bag of bags) {
    for (const store of stores) {
      if (bag?.[store] === undefined || bag?.[store] === '') continue;
      const val = parseInt(bag[store]);
      return Number.isNaN(val) ? 0 : val;
    }
  }
  for (const store of stores) {
    if (item?.[store] === undefined || item?.[store] === '') continue;
    const val = parseInt(item[store]);
    return Number.isNaN(val) ? 0 : val;
  }
  return fallback;
}

/**
 * Lit la portion d'amélioration d'un bonus de stat (`upgrades.statBonus[store]`).
 * Renvoie 0 si l'item n'a pas d'améliorations.
 */
export function getItemUpgradeStatBonus(item = {}, statOrStore = '') {
  const meta = ITEM_STAT_BY_FULL[statOrStore] || ITEM_STAT_BY_STORE[statOrStore];
  if (!meta) return 0;
  const stores = [meta.store, meta.full, ...(meta.aliases || [])];
  for (const store of stores) {
    if (item?.upgrades?.statBonus?.[store] === undefined || item?.upgrades?.statBonus?.[store] === '') continue;
    const v = parseInt(item.upgrades.statBonus[store]);
    return Number.isNaN(v) ? 0 : v;
  }
  return 0;
}

/**
 * Bonus d'effet d'amélioration (anneaux : +N à l'effet flat).
 */
export function getItemEffectBonus(item = {}) {
  const v = parseInt(item?.upgrades?.effectBonus);
  return Number.isNaN(v) ? 0 : v;
}

/**
 * Texte d'effet d'un item avec amélioration appliquée.
 * Si l'effet contient un nombre (ex: "+1 vitesse", "1 CA"), il est incrémenté
 * de `effectBonus` directement (ex: "+2 vitesse" au palier 1, "+3 vitesse" au 2).
 * Sinon, fallback sur un suffixe descriptif "(renforcé +N)".
 */
export function getItemEffectText(item = {}) {
  const base  = item?.effet || '';
  const bonus = getItemEffectBonus(item);
  if (bonus <= 0) return base;

  // Tente d'incrémenter le premier nombre positif trouvé dans le texte.
  // Ex: "+1 vitesse"  → "+2 vitesse" au palier 1
  //     "1 vitesse"   → "2 vitesse"
  //     "Vitesse +1"  → "Vitesse +2"
  const m = base.match(/(?<![\d.])(\+?)(\d+)(?![\d.])/);
  if (m) {
    const sign  = m[1] || '';
    const value = parseInt(m[2]);
    const newVal = value + bonus;
    return base.replace(m[0], `${sign}${newVal}`);
  }

  // Fallback : pas de nombre trouvé, suffixe descriptif
  const suffix = base ? ` (renforcé +${bonus})` : `Effet renforcé +${bonus}`;
  return base + suffix;
}

/**
 * Lit un bonus de stat sur un item en acceptant les anciens alias boutique
 * (notamment `for` pour Force) et le format canonique d'équipement (`fo`).
 * Inclut automatiquement les améliorations issues de `item.upgrades.statBonus`.
 */
export function getItemStatBonus(item = {}, statOrStore = '') {
  return getItemBaseStatBonus(item, statOrStore) + getItemUpgradeStatBonus(item, statOrStore);
}

// ── Calculs de base ───────────────────────────────────────────────────────────

/**
 * Modificateur d'une stat selon les règles de l'aventure active.
 */
export function getMod(c, key) {
  const value = c?.stats?.[key];
  const base  = value === 0 ? 0 : value || 8;
  const bonus = (c?.statsBonus || {})[key] || 0;
  return getModFromScore(base + bonus);
}

/**
 * Même logique que getMod mais sans objet personnage (score brut).
 */
export function getModFromScore(score) {
  const rule = getCharacterRules().modifier;
  const numericScore = Number(score) || 0;
  let result = evaluateCharacterFormula(
    rule.formula,
    { score: numericScore },
    Math.floor((numericScore - 10) / 2)
  );
  if (rule.min != null) result = Math.max(Number(rule.min), result);
  if (rule.max != null) result = Math.min(Number(rule.max), result);
  return result;
}

function _characterFormulaStats(c = {}) {
  const score = key => Number((c.stats || {})[key] || 8) + Number((c.statsBonus || {})[key] || 0);
  return {
    forceScore: score('force'),
    dexScore: score('dexterite'),
    conScore: score('constitution'),
    intScore: score('intelligence'),
    sagScore: score('sagesse'),
    chaScore: score('charisme'),
    forceMod: getMod(c, 'force'),
    dexMod: getMod(c, 'dexterite'),
    conMod: getMod(c, 'constitution'),
    intMod: getMod(c, 'intelligence'),
    sagMod: getMod(c, 'sagesse'),
    chaMod: getMod(c, 'charisme'),
  };
}

/** Formate un modificateur de stat en chaîne signée : +3, -1, +0. */
export function modStr(m) {
  return m >= 0 ? `+${m}` : String(m);
}

/**
 * Résout, pour chaque slot équipé, l'entrée d'inventaire VIVANTE (par identité
 * itemId puis nom, en validant le sourceInvIndex mémorisé et sinon en la
 * retrouvant), avec repli sur l'instantané `equipement[slot]`. Sans inventaire on
 * renvoie l'instantané tel quel (comportement historique). Évite d'appliquer des
 * stats périmées quand un objet a été édité / l'inventaire réordonné après équipement.
 */
function _liveEquip(c) {
  const equip = c?.equipement || {};
  const inv = Array.isArray(c?.inventaire) ? c.inventaire : [];
  if (!inv.length) return equip;
  const same = (entry, snap) => {
    if (!entry || !snap) return false;
    if (snap.itemId && entry.itemId) return entry.itemId === snap.itemId;
    return (entry.nom || '') === (snap.nom || '');
  };
  const claimed = new Set();
  const out = {};
  for (const [slot, snap] of Object.entries(equip)) {
    if (!snap) { out[slot] = snap; continue; }
    const raw = snap.sourceInvIndex;
    let idx = Number.isInteger(raw) ? raw : parseInt(raw, 10);
    if (!(Number.isInteger(idx) && idx >= 0 && !claimed.has(idx) && same(inv[idx], snap))) {
      idx = inv.findIndex((e, i) => !claimed.has(i) && same(e, snap));
    }
    if (Number.isInteger(idx) && idx >= 0) { claimed.add(idx); out[slot] = inv[idx]; }
    else out[slot] = snap;
  }
  return out;
}
// Le bandeau doit expliquer le calcul effectué, y compris les formules
// personnalisées et les effets de set. Les appels ordinaires (VTT, listes)
// ne construisent ni modèle de présentation, ni détail supplémentaire.
function _derivedValue(formula, vars, fallback, explain, equip, setBonus = 0, minimum = -Infinity) {
  const raw = evaluateCharacterFormula(formula, vars, fallback);
  const value = Math.max(minimum, raw + setBonus);
  return explain ? { formula, vars, equip, setBonus, raw, value } : value;
}

export function characterFormulaDetails(c, key) {
  switch (key) {
    case 'ca': return _ca(c, true);
    case 'speed': return _speed(c, true);
    case 'deck': return _deck(c, true);
    case 'pv': return _pv(c, true);
    case 'pm': return _pm(c, true);
    default: return null;
  }
}

/**
 * Classe d'Armure effective du personnage.
 * Base unique + Dex + bonus explicites d'equipements + bouclier.
 */
export function calcCA(c) { return _ca(c); }
function _ca(c, explain) {
  // La projection `equipement` est un instantané figé à l'équipement. Si on édite la
  // CA d'un objet APRÈS l'avoir équipé (ou que l'inventaire est réordonné), cet
  // instantané devient périmé. On relit donc l'entrée d'inventaire VIVANTE de chaque
  // slot (par identité itemId/nom, avec repli sur l'instantané) — même robustesse que
  // le VTT côté actions d'objet. `parseInt` : une CA stockée en chaîne ("4") ne casse
  // plus le calcul (l'ancien `s + (it.ca || 0)` concaténait).
  const equip = _liveEquip(c);
  const rules = getCharacterRules();
  const caBase = rules.armorBases?.none ?? 10;

  const caEquip = Object.values(equip).reduce((s, it) => s + (parseInt(it?.ca) || 0), 0);
  // Bonus dérivé "caBonus" configurable par item (boucliers, amulettes, etc.)
  const caBonusDerived = computeEquipDerivedBonus(equip).caBonus;
  // Fallback rétrocompat : un bouclier sans caBonus défini garde +2
  const mainS  = equip[getSecondaryWeaponSlotId()];
  const stypeS = (mainS?.sousType || mainS?.nom || '').toLowerCase();
  const isShield = stypeS.includes('bouclier') || stypeS.includes('shield');
  const shieldHasOwnBonus = Number.isFinite(parseInt(mainS?.caBonus)) && parseInt(mainS.caBonus) !== 0;
  const bouclierFallback = (isShield && !shieldHasOwnBonus) ? 2 : 0;

  const formulaStats = _characterFormulaStats(c);
  const dexMod = formulaStats.dexMod;
  const armorDexMod = dexMod;
  const fallback = caBase + dexMod + caEquip + caBonusDerived + bouclierFallback;
  // Le set s'ajoute à plat, hors formule de l'aventure.
  return _derivedValue(rules.formulas.ca, {
    ...formulaStats,
    armorBase: caBase,
    armorDexMod,
    dexMod,
    equipCA: caEquip,
    equipBonus: caBonusDerived,
    shieldBonus: bouclierFallback,
    level: c?.niveau || 1,
  }, fallback, explain, equip, _armorSetMods(c)?.caBonus || 0);
}

/** Vitesse de déplacement (base + bonus items équipés). */
export function calcVitesse(c) { return _speed(c); }
function _speed(c, explain) {
  const rules = getCharacterRules();
  const formulaStats = _characterFormulaStats(c);
  const forceMod = formulaStats.forceMod;
  const bonus = computeEquipDerivedBonus(c?.equipement).vitesseBonus;
  const fallback = 3 + forceMod + bonus;
  return _derivedValue(rules.formulas.speed, {
    ...formulaStats,
    forceMod,
    equipBonus: bonus,
    level: c?.niveau || 1,
  }, fallback, explain, c?.equipement, _armorSetMods(c)?.moveDelta || 0, 0);
}

/** Capacité maximale du deck de sorts. */
export function calcDeckMax(c) { return _deck(c); }
function _deck(c, explain) {
  const rules  = getCharacterRules();
  const formulaStats = _characterFormulaStats(c);
  const modIn  = formulaStats.intMod;
  const niveau = c?.niveau || 1;
  const fallback = 3 + Math.min(0, modIn) + Math.floor(Math.max(0, modIn) * Math.pow(Math.max(0, niveau - 1), 0.75));
  return _derivedValue(rules.formulas.deck, { ...formulaStats, intMod: modIn, level: niveau }, fallback, explain);
}

/**
 * PV maximum.
 * Bonus positif : +modCon par niveau gagné.
 * Malus négatif : appliqué une seule fois (pas multiplié par niveau).
 * Bonus items équipés : ajouté à la fin.
 */
export function calcPVMax(c) { return _pv(c); }
function _pv(c, explain) {
  const rules = getCharacterRules();
  const formulaStats = _characterFormulaStats(c);
  const modCo = formulaStats.conMod;
  const niv   = c?.niveau || 1;
  const progression = modCo > 0 ? Math.floor(modCo * (niv - 1)) : modCo;
  const equipBonus = computeEquipDerivedBonus(c?.equipement).pvMaxBonus;
  const parsedPvBase = parseInt(c?.pvBase, 10);
  const pvBase = Number.isFinite(parsedPvBase) ? parsedPvBase : 10;
  const fallback = pvBase + progression + equipBonus;
  return _derivedValue(rules.formulas.pv, {
    ...formulaStats,
    pvBase,
    conMod: modCo,
    level: niv,
    equipBonus,
  }, fallback, explain, c?.equipement, 0, 1);
}

/**
 * PM maximum (même logique que PV avec Sagesse + bonus items équipés).
 */
export function calcPMMax(c) { return _pm(c); }
function _pm(c, explain) {
  const rules = getCharacterRules();
  const formulaStats = _characterFormulaStats(c);
  const modSa = formulaStats.sagMod;
  const niv   = c?.niveau || 1;
  const progression = modSa > 0 ? Math.floor(modSa * (niv - 1)) : modSa;
  const equipBonus = computeEquipDerivedBonus(c?.equipement).pmMaxBonus;
  const parsedPmBase = parseInt(c?.pmBase, 10);
  const pmBase = Number.isFinite(parsedPmBase) ? parsedPmBase : 10;
  const fallback = pmBase + progression + equipBonus;
  return _derivedValue(rules.formulas.pm, {
    ...formulaStats,
    pmBase,
    sagMod: modSa,
    level: niv,
    equipBonus,
  }, fallback, explain, c?.equipement, 0, 0);
}

// Plafond par défaut de la réserve de Garde quand la mécanique est active sans
// plafond manuel. Modifiable par perso via le champ `gardeMax` (override fiche).
export const GARDE_MAX_DEFAULT = 10;

/**
 * Plafond de « Garde » : ressource défensive gagnée en bloquant des coups (jet
 * d'attaque < CA) et dépensée par certains sorts.
 * ACTIVATION AUTOMATIQUE : dès que le perso possède au moins un sort payé en
 * Garde (dans son deck VTT `deck_sorts` ou sa bibliothèque `sorts`), la mécanique
 * s'active avec un plafond par défaut. Un `gardeMax` > 0 saisi sur la fiche prime
 * comme plafond personnalisé. 0/absent + aucun sort Garde = mécanique inactive.
 */
export function calcGardeMax(c) {
  const override = parseInt(c?.gardeMax, 10);
  if (Number.isFinite(override) && override > 0) return override;
  const usesGarde = (list) => Array.isArray(list) && list.some(s => s?.costResource === 'garde');
  return (usesGarde(c?.deck_sorts) || usesGarde(c?.sorts)) ? GARDE_MAX_DEFAULT : 0;
}

/**
 * Or disponible du personnage : recettes − dépenses.
 * Supporte à la fois le format livre de compte (recettes/dépenses) et le champ `or` direct.
 */
export function calcOr(c) {
  const compte = c?.compte || { recettes: [], depenses: [] };
  const totalR = (compte.recettes || []).reduce((s, r) => s + (parseFloat(r?.montant) || 0), 0);
  const totalD = (compte.depenses || []).reduce((s, d) => s + (parseFloat(d?.montant) || 0), 0);
  if (totalR > 0 || totalD > 0) return Math.max(0, Math.round((totalR - totalD) * 100) / 100);
  // Fallback champ direct (ancien format)
  return Math.max(0, parseInt(c?.or) || 0);
}

/**
 * Palier XP requis pour le niveau donné.
 */
export function calcPalier(niveau) {
  const level = Number(niveau) || 1;
  return Math.max(0, evaluateCharacterFormula(
    getCharacterRules().formulas.xp,
    { level },
    100 * level * level
  ));
}

export function levelPointBudget(c) {
  const earned = Math.max(0, (Number.parseInt(c?.niveau,10) || 1) - 1);
  const spent = ITEM_STAT_META.reduce((sum,{full}) => sum + (Number.parseInt(c?.statsLevelUps?.[full],10) || 0),0);
  return {earned,spent,remaining:earned-spent};
}

/** Pourcentage borné 0–100. */
export function pct(cur, max) {
  return max > 0 ? Math.max(0, Math.min(100, Math.round((cur / max) * 100))) : 0;
}

// ── Maîtrise ─────────────────────────────────────────────────────────────────

// Anciens libellés de maniement (« Arme 1M CaC Phy. », « Maniement 2M ») : ils
// décrivent une prise en main, pas un type d'arme → jamais comparés.
const _LEGACY_HANDLING_RE = /^(arme|maniement)\s/;

// Clé de comparaison d'un type d'arme : casse et accents ignorés, apostrophes
// unifiées, pluriel simple toléré mot à mot (« Épées longues » = « Épée longue »).
// Égalité stricte ensuite : « Lance » ≠ « Lance-pierre », « Épée » ≠ « Épée longue ».
function _masteryKey(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const key = normalizeWeaponFamilyKey(String(value)).replace(/[’`]/g, "'");
  if (!key || _LEGACY_HANDLING_RE.test(key)) return '';
  return key.replace(/([a-z]{3,})[sx](?![a-z])/g, '$1');
}

// Types portés par un objet. Avec la liste des formats, le format référencé
// (formatId/format) est résolu en type canonique ; sans elle, `format` est lu
// tel quel (le format d'arme est devenu le type : Épée, Dague…).
function _itemTypeKeys(item, formats) {
  const keys = new Set();
  if (!item || typeof item !== 'object') return keys;
  const add = v => { const k = _masteryKey(v); if (k) keys.add(k); };
  const list = Array.isArray(formats) ? formats.filter(f => f && typeof f === 'object') : [];
  const family = list.length ? resolveWeaponFamily(list, item) : null;
  if (family?.label) {
    add(family.label);
    // Un sous-type libre (Rapière pour Épée) est valide ; un ancien type
    // reconnu comme une autre famille du catalogue n'est pas une seconde arme.
    for (const raw of [item.sousType, item.typeArme]) {
      if (raw && !list.some(f => _masteryKey(f.label) === _masteryKey(raw))) add(raw);
    }
    return keys;
  }
  add(item.format);
  add(item.sousType);
  add(item.typeArme);
  return keys;
}

// L'entrée d'inventaire désignée par sourceInvIndex est-elle bien cet objet ?
// Même id si les deux en ont un, sinon même nom (non vide).
function _sameInventoryItem(item, inv) {
  if (!inv || typeof inv !== 'object') return false;
  const idA = String(item.itemId || item.shopItemId || item.id || '');
  const idB = String(inv.itemId || inv.shopItemId || inv.id || '');
  if (idA && idB) return idA === idB;
  const nameA = typeof item.nom === 'string' ? normalizeWeaponFamilyKey(item.nom) : '';
  const nameB = typeof inv.nom === 'string' ? normalizeWeaponFamilyKey(inv.nom) : '';
  return !!nameA && nameA === nameB;
}

/**
 * La maîtrise `mastery` s'applique-t-elle à l'objet `item` ? Logique unique du
 * badge « en main » et du bonus de dégâts. Libellé de la maîtrise : typeArme,
 * sinon nom/name (fiches anciennes). Si l'objet ne porte aucun type, repli sur
 * c.inventaire[item.sourceInvIndex] uniquement s'il s'agit du même objet.
 */
export function masteryMatches(c, item, mastery, formats = []) {
  if (!mastery || typeof mastery !== 'object') return false;
  const target = _masteryKey(mastery.typeArme || mastery.nom || mastery.name);
  if (!target) return false;
  let keys = _itemTypeKeys(item, formats);
  if (!keys.size && item && Number.isInteger(item.sourceInvIndex) && Array.isArray(c?.inventaire)) {
    const inv = c.inventaire[item.sourceInvIndex];
    if (_sameInventoryItem(item, inv)) keys = _itemTypeKeys(inv, formats);
  }
  return keys.has(target);
}

/**
 * Bonus de maîtrise d'un personnage pour un item donné : niveau (borné 0–5) de
 * la meilleure maîtrise correspondante (pas de cumul), 0 si aucune.
 */
export function getMaitriseBonus(c, item = {}, formats = []) {
  const list = Array.isArray(c?.maitrises) ? c.maitrises : [];
  let best = 0;
  for (const m of list) {
    if (!masteryMatches(c, item, m, formats)) continue;
    const level = parseInt(m.niveau, 10);
    if (Number.isFinite(level)) best = Math.max(best, Math.min(5, level));
  }
  return best;
}

/**
 * Retourne les bonus de stats conférés par les équipements.
 */
export function computeEquipStatsBonus(equip = {}) {
  const bonus = { force: 0, dexterite: 0, intelligence: 0, sagesse: 0, constitution: 0, charisme: 0 };
  Object.values(equip).forEach(it => {
    if (!it) return;
    ITEM_STAT_META.forEach(meta => {
      bonus[meta.full] += getItemStatBonus(it, meta.full);
    });
  });
  return bonus;
}

/**
 * Collecte les entrées de bonus de stat d'un item (format boutique).
 */
export function collectItemBonusEntries(item = {}) {
  return ITEM_STAT_META
    .map(s => ({ meta: s, val: getItemStatBonus(item, s.full) }))
    .filter(({ val }) => val !== 0);
}

/**
 * Formate les bonus de stats d'un item en texte court ("+2 For +1 Dex").
 */
export function formatItemBonusText(item = {}) {
  return collectItemBonusEntries(item)
    .map(({ meta, val }) => `${val > 0 ? '+' : ''}${val} ${meta.short}`)
    .join(' ');
}

// ═══════════════════════════════════════════════════════════════════
// BONUS DÉRIVÉS — PV/PM max, Vitesse, Initiative, Compétences de dés
// ═══════════════════════════════════════════════════════════════════
// Chaque item peut définir :
//   - pvMaxBonus, pmMaxBonus, vitesseBonus, initiativeBonus  (nombres)
//   - skillBonuses: { "Intimidation": 1, "Perception": 2, ... }
// Ces bonus s'ajoutent au calcul de base quand l'item est équipé.

const DERIVED_BONUS_KEYS = ['pvMaxBonus', 'pmMaxBonus', 'vitesseBonus', 'initiativeBonus', 'caBonus'];

/** Lit le palier d'amélioration "effet" appliqué à l'item (Artisan). */
function _effectUpgrade(it) {
  const v = parseInt(it?.upgrades?.effectBonus);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** Ajoute le palier d'amélioration à une valeur de bonus (positive uniquement). */
function _bumpBonus(val, upgrade) {
  if (!Number.isFinite(val) || val <= 0 || upgrade <= 0) return val;
  return val + upgrade;
}

/** Agrège les bonus dérivés de tous les items équipés (avec amélioration Artisan). */
// Mémo : fonction PURE de `equip` (ne lit que des champs des items) et
// `c.equipement` est toujours REMPLACÉ (jamais muté en place) à chaque
// changement d'équipement → cache par identité de l'objet equip, stale-proof.
// Appelée 5× par rendu de fiche (CA/PV/PM/vitesse/init) et par token au VTT.
const _edbCache = new WeakMap(); // equip → bonus dérivés (lecture seule)
export function computeEquipDerivedBonus(equip = {}) {
  const cached = _edbCache.get(equip);
  if (cached) return cached;
  const out = { pvMaxBonus: 0, pmMaxBonus: 0, vitesseBonus: 0, initiativeBonus: 0, caBonus: 0 };
  Object.values(equip || {}).forEach(it => {
    if (!it) return;
    const up = _effectUpgrade(it);
    DERIVED_BONUS_KEYS.forEach(k => {
      const v = parseInt(it[k]);
      if (Number.isFinite(v)) out[k] += _bumpBonus(v, up);
    });
  });
  _edbCache.set(equip, out);
  return out;
}

/** Bonus total sur une compétence de dés (par nom) provenant des items équipés. */
export function computeEquipSkillBonus(equip = {}, skillName = '') {
  if (!skillName) return 0;
  let total = 0;
  Object.values(equip || {}).forEach(it => {
    if (!it?.skillBonuses) return;
    const v = parseInt(it.skillBonuses[skillName]);
    if (Number.isFinite(v)) total += _bumpBonus(v, _effectUpgrade(it));
  });
  return total;
}

/** Map complète des bonus de compétences agrégés depuis les items équipés. */
export function computeEquipAllSkillBonuses(equip = {}) {
  const out = {};
  Object.values(equip || {}).forEach(it => {
    if (!it?.skillBonuses) return;
    const up = _effectUpgrade(it);
    Object.entries(it.skillBonuses).forEach(([name, val]) => {
      const v = parseInt(val);
      if (!Number.isFinite(v) || v === 0) return;
      const bumped = _bumpBonus(v, up);
      out[name] = (out[name] || 0) + bumped;
    });
  });
  return out;
}

// ══════════════════════════════════════════════════════════════════
// TRI & PERSONNAGE PAR DÉFAUT
// Source unique de vérité pour ordonner les personnages partout
// dans l'app (char-switch, groupes, affinités PNJ, players, VTT, etc.).
//
// Règle : ordre alphabétique du NOM du personnage (alpha FR), sans
// regroupement par joueur. Noms vides en dernier, tiebreak stable sur l'id.
//
// Le champ `isDefault` reste géré par setDefaultCharacter() (un seul par
// joueur) mais n'influe plus sur l'ordre d'affichage.
// ══════════════════════════════════════════════════════════════════
// Le TRI (localeCompare, coûteux) est mémoïsé par identité du tableau source :
// cette fonction est appelée de façon redondante avec le MÊME tableau (ex. par
// carte de haut-fait → O(cartes × N log N)), et STATE.characters est remplacé
// (jamais trié en place) à chaque mise à jour → clé stable, pas de péremption.
// On renvoie une COPIE (le tri est réutilisé) pour que l'appelant reste libre de
// muter le résultat — contrat historique préservé (cf. STATE.characters = sort…).
const _sortCharCache = new WeakMap(); // tableau source → tableau trié (réutilisé)
export function sortCharactersForDisplay(chars = []) {
  const src = chars || [];
  let sorted = _sortCharCache.get(src);
  if (!sorted) {
    sorted = [...src].sort((a, b) => {
      const na = (a?.nom || '').toLowerCase();
      const nb = (b?.nom || '').toLowerCase();
      if (na !== nb) {
        if (!na) return 1;   // sans nom → en dernier
        if (!nb) return -1;
        return na.localeCompare(nb, 'fr');
      }
      return (a?.id || '').localeCompare(b?.id || '');   // tiebreak stable
    });
    _sortCharCache.set(src, sorted);
  }
  return [...sorted];
}

/** Retourne le personnage par défaut d'un joueur, ou son premier sinon. */
export function getDefaultCharForUser(chars = [], uid = '') {
  if (!uid) return null;
  const mine = (chars || []).filter(c => c?.uid === uid);
  if (!mine.length) return null;
  return mine.find(c => c?.isDefault) || sortCharactersForDisplay(mine)[0];
}

/**
 * Filtre et trie les personnages qu'un joueur possède ou contrôle par délégation.
 */
export function getMyCharacters(chars = [], uid = '') {
  if (!uid) return [];
  return sortCharactersForDisplay((chars || []).filter(c => c?.uid === uid
    || (Array.isArray(c?.controlDelegates) && c.controlDelegates.includes(uid))));
}

/**
 * Réordonne une liste de personnages (supposée déjà filtrée sur un joueur) pour
 * placer le FAVORI (isDefault) en tête, le reste en ordre d'affichage habituel.
 * Sert les sélecteurs où le favori doit être proposé/sélectionné en priorité
 * (mini-fiche VTT, butin VTT…). N'affecte pas sortCharactersForDisplay (alpha pur).
 */
export function favoriteFirst(chars = []) {
  const sorted = sortCharactersForDisplay(chars);
  const fav = sorted.find(c => c?.isDefault);
  return fav ? [fav, ...sorted.filter(c => c !== fav)] : sorted;
}
