// ══════════════════════════════════════════════════════════════════════════════
// BESTIARY-CARNET.JS — Complétion du carnet joueur d'une créature (pur, testé)
//
// Source unique partagée par la page Bestiaire (anneau de carnet, compteurs)
// et les statistiques MJ (classement des carnets). `entry` = l'entrée du
// carnet du joueur pour cette créature : bestiary_tracker/{uid}.data[creatureId].
// ══════════════════════════════════════════════════════════════════════════════
import { ensureAttackIds, legacyAttacks } from './creature-rules.js';

// Le total de trous est dérivé de la créature réelle. Les clés = exactement
// celles écrites par la fiche à trous.
export const BST_STAT_CARNET = ['pvActuel', 'pmActuel', 'caEstimee', 'vitEstimee', 'xpEstimee'];
// Une estimation de stat n'existe que si le MJ a renseigné la valeur réelle
// (>0). PM vide / « - » → pas de trou, pas comptée. (Idem relations : seulement
// celles que la créature possède réellement.)
export const BST_STAT_FIELD = { pvActuel: 'pvMax', pmActuel: 'pmMax', caEstimee: 'ca', vitEstimee: 'vitesse', xpEstimee: 'dangerositeXp' };
export const BST_REL_KEYS = ['absorptions', 'immunites', 'resistances', 'faiblesses'];

export const carnetCertaintyKey = (scope, key) => `${scope}:${key}`;

// Une correction modifie la certitude du seul champ concerné, sur la table
// comme dans le bestiaire. Une valeur inchangée n’entraîne aucune écriture.
export function setCarnetDeduction(entry, key, value) {
  const next = String(value ?? '').trim();
  const previous = entry.deductions?.[key] ?? '';
  if (previous === next) return false;
  if (entry.certainties) delete entry.certainties[carnetCertaintyKey('ded',key)];
  if (next) (entry.deductions ||= {})[key] = next;
  else if (entry.deductions) delete entry.deductions[key];
  return true;
}

// Seules les cellules touchées sont enregistrées. null signifie « effacer » :
// on le conserve pour regrouper la saisie, on l’omet sur l’écho local et on
// le remplace par deleteFieldValue() pour la fusion avec le document distant.
export function mergeCarnetChanges(base, changes, deletion) {
  const out = { ...base };
  for (const [key,value] of Object.entries(changes)) {
    if (value === null && deletion === undefined) delete out[key];
    else if (value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = mergeCarnetChanges(base?.[key],value,deletion);
    } else out[key] = value === null ? deletion : value;
  }
  return out;
}

// Modifier une déduction invalide sa certitude, mais pas les autres.
export function carnetValueChange(entry, key, scope = 'ded') {
  const value = carnetSlotValue(entry,key,scope) || null;
  const patch = scope === 'stat' ? { [key]:value } : { deductions:{ [key]:value } };
  patch.certainties = { [carnetCertaintyKey(scope,key)]:null };
  return patch;
}

const _statDefined = (c, statKey) => parseInt(c[BST_STAT_FIELD[statKey]]) > 0;

export function carnetSlotValue(entry, key, scope) {
  if (!entry) return '';
  if (scope === 'stat') return entry[key] ?? '';
  return entry.deductions?.[key] ?? '';
}

export function carnetHasValue(entry, key, scope) {
  const value = carnetSlotValue(entry, key, scope);
  return value !== null && value !== undefined && String(value).trim() !== ''
    && (scope !== 'stat' || Number(value) !== 0);
}

export function carnetIsCertain(entry, key, scope) {
  return entry?.certainties?.[carnetCertaintyKey(scope, key)] === true;
}

export function carnetRelGuess(entry) {
  const g = entry?.relGuess;
  return g && typeof g === 'object' ? g : {};
}

// Seuls le libellé générique et les clés d’observation vont aux interfaces
// joueur. Ne pas copier les noms, dégâts ou effets privés dans la vue.
export function carnetAttackRows(c) {
  const weapons = c.armesNaturelles?.length ? c.armesNaturelles : legacyAttacks(c);
  const rows = (items,prefix,label) => {
    if (!Array.isArray(items)) return [];
    return ensureAttackIds(items.map(a => ({ id:a?.id }))).map(({id},i) => ({
      label: `${label} ${i + 1}`,
      keys:['nom','toucher','degats','portee','effet'].map(field => `${prefix}_${field}_${id}`),
    }));
  };
  return [...rows(weapons,'arme','Arme'),...rows(c.actions,'act','Action')];
}

// Les carnets historiques sont indexés par position. À la suppression d’une
// ligne on fige ce numéro sur ses voisines ; les ajouts ont une clé indépendante.
// Ces clés ne contiennent ni le nom réel du trait ni l’identifiant boutique.
export function carnetRowIds(rows) {
  const used = new Set();
  return (Array.isArray(rows) ? rows : []).map((row, i) => {
    let id = String(row?.carnetId ?? i);
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || id === 'or') id = String(i);
    while (used.has(id)) id += '_';
    used.add(id);
    return id;
  });
}

export function carnetFieldRows(c, field) {
  const ids = carnetRowIds(c[field]);
  return ids.map(id => field === 'traits' ? [`tr_nom_${id}`,`tr_desc_${id}`] : [`but_nom_${id}`,`but_qte_${id}`]);
}

export function carnetSlotKeys(c) {
  const ks = BST_STAT_CARNET.filter(k => _statDefined(c, k)).map(k => ({ key: k, scope: 'stat' }));
  for (const {keys} of carnetAttackRows(c)) {
    for (const key of keys) ks.push({ key, scope:'ded' });
  }
  for (const field of ['traits','butins']) {
    for (const keys of carnetFieldRows(c,field)) {
      for (const key of keys) ks.push({key,scope:'ded'});
    }
  }
  if (String(c.or || '').trim()) ['nom', 'qte'].forEach(f => ks.push({ key: `but_${f}_or`, scope: 'ded' }));
  // Défenses v3 : un seul trou libre « Particularités » (formes d'attaque + états
  // observés). Dénominateur constant (+1), quelle que soit la richesse mécanique.
  ks.push({ key: 'dmg_particularites', scope: 'ded' });
  // Les relations aux dégâts sont estimées par SEGMENT (entry.relGuess) et
  // comptées à part dans carnetProgress.
  return ks;
}

export function carnetProgress(c, entry) {
  const ks = carnetSlotKeys(c);
  const filledKeys = ks.filter(k => carnetHasValue(entry, k.key, k.scope));
  let filled = filledKeys.length;
  const confirmed = filledKeys.filter(k => carnetIsCertain(entry, k.key, k.scope)).length;
  let total = ks.length;
  // Relations aux dégâts : Y = type-relations posées par le MJ à découvrir ; X = combien
  // le joueur a estimées (bornées à Y). Les segments n'ont pas d'état « sûr ».
  const target = BST_REL_KEYS.reduce((n, k) => n + ((Array.isArray(c[k]) ? c[k] : []).length), 0);
  if (target > 0) {
    const g = carnetRelGuess(entry);
    const guessed = BST_REL_KEYS.reduce((n, k) => n + ((Array.isArray(g[k]) ? g[k] : []).length), 0);
    total += target;
    filled += Math.min(guessed, target);
  }
  return { pct: total ? Math.round(filled / total * 100) : 0, filled, confirmed, total };
}

// Bilan du carnet d'un joueur sur une liste de créatures (visibles des joueurs).
export function carnetSummary(creatures = [], trackerData = {}) {
  let filled = 0, total = 0, confirmed = 0, met = 0, complete = 0;
  for (const c of creatures) {
    if (!c?.id) continue;
    const k = carnetProgress(c, trackerData?.[c.id]);
    filled += k.filled;
    total += k.total;
    confirmed += k.confirmed;
    if (k.filled > 0) met += 1;
    if (k.total > 0 && k.filled >= k.total) complete += 1;
  }
  return { filled, total, confirmed, met, complete, pct: total ? Math.round(filled / total * 100) : 0 };
}
