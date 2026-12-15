// ══════════════════════════════════════════════════════════════════════════════
// SHARED / EQUIPMENT-UTILS.JS
// Helpers d'équipement utilisés hors du domaine characters/ :
// vtt.js, artisan.js, shop.js peuvent importer ici sans couplage cross-features.
// ══════════════════════════════════════════════════════════════════════════════
import { computeEquipStatsBonus, getItemEffectText, getItemStatBonus } from './char-stats.js';
import {
  equipmentSlotAcceptsItem,
  getEquipmentSlot,
  getEquipmentSlotsByKind,
  getPrimaryWeaponSlotId,
  getSecondaryWeaponSlotId,
  resolveEquipmentSlotForItem,
} from './equipment-slots.js';
import { weaponHands } from './weapon-family.js';
import {
  formatArmorSetEffect,
  getArmorSetDefinition,
  getArmorSetSettings,
  getArmorTypeOptions,
  getEmptyArmorSetModifiers,
  armorSetAppliedTiers,
  armorSetAggregateAtCount,
  normalizeArmorSetKey,
} from './armor-set-settings.js';
import { foldText } from './html.js';

// ── Arme par défaut (mains nues) ──────────────────────────────────────────────
export const DEFAULT_UNARMED = Object.freeze({
  nom:         'Poings',
  degats:      '2d4',
  statAttaque: 'force',
  format:      'À une main',
  portee:      1,
  icon:        '👊',
  isDefault:   true,
});

/** Retourne l'arme principale équipée, ou un objet "Poings" virtuel si vide. */
export function getMainWeapon(c) {
  const equip = c?.equipement || {};
  const configuredSlot = getPrimaryWeaponSlotId();
  // Les PNJ et les anciennes fiches stockent historiquement leur arme sous
  // « Main principale ». On conserve ce repli si l'aventure a depuis renommé
  // le slot principal, afin que les sorts et le VTT utilisent bien l'arme tenue.
  const configuredWeapon = equip[configuredSlot];
  const mainP = configuredWeapon?.nom ? configuredWeapon : equip['Main principale'];
  if (mainP && mainP.nom) return mainP;
  return { ...DEFAULT_UNARMED };
}

export function getEquippedWeaponEntries(c) {
  const equip = c?.equipement || {};
  const entries = getEquipmentSlotsByKind('weapon')
    .map(({ id }) => ({ slot: id, item: equip[id] || null }))
    .filter(({ item }) => item?.nom);
  return entries.length ? entries : [{ slot: getPrimaryWeaponSlotId(), item: getMainWeapon(c) }];
}

/** Portée de base de la fiche, hors états et overrides du token VTT. */
export function getBestEquippedWeaponRange(c) {
  return getEquippedWeaponEntries(c).reduce((max, { item }) => {
    const range = parseInt(item.portee);
    return Number.isFinite(range) ? Math.max(max, range) : max;
  }, 1);
}

// -- Traits d'items -------------------------------------------------------------

export function getBaseTraits(item = {}) {
  const removed = new Set(item?.upgrades?.removedBaseTraits || []);
  const out = [];
  if (Array.isArray(item.traits) && item.traits.length > 0) {
    item.traits.forEach(t => { if (t && !removed.has(t)) out.push(t); });
  } else if (item.trait && !removed.has(item.trait)) {
    out.push(item.trait);
  }
  return out;
}

export function getAddedTraits(item = {}) {
  return Array.isArray(item?.upgrades?.addedTraits)
    ? item.upgrades.addedTraits.filter(Boolean)
    : [];
}

export function getItemTraits(item = {}) {
  const all = [...getBaseTraits(item), ...getAddedTraits(item)];
  const bonus = parseInt(item?.upgrades?.effectBonus) || 0;
  if (bonus <= 0) return all;

  let applied = false;
  return all.map(t => {
    if (applied) return t;
    const txt = String(t);
    const m = txt.match(/(?<![\d.])(\+?)(\d+)(?![\d.])/);
    if (!m) return t;
    applied = true;
    const sign  = m[1] || '';
    const value = parseInt(m[2]);
    return txt.replace(m[0], sign + (value + bonus));
  });
}

export const _getBaseTraits = getBaseTraits;
export const _getAddedTraits = getAddedTraits;
export const _getTraits = getItemTraits;

// -- Stats d'arme ---------------------------------------------------------------

export function normalizeStatKey(value = '') {
  const raw = foldText(value || '').trim().replace(/^\+/, '');
  if (!raw) return '';
  const map = {
    for: 'force', force: 'force', str: 'force',
    dex: 'dexterite', dexterite: 'dexterite', agilite: 'dexterite',
    int: 'intelligence', intelligence: 'intelligence', in: 'intelligence',
    sag: 'sagesse', sagesse: 'sagesse', sa: 'sagesse', wis: 'sagesse',
    con: 'constitution', constitution: 'constitution', co: 'constitution',
    cha: 'charisme', charisme: 'charisme', ch: 'charisme',
  };
  return map[raw] || '';
}

export function getWeaponDamageStatKeys(item = {}) {
  if (Array.isArray(item.degatsStats) && item.degatsStats.length) {
    return item.degatsStats.map(normalizeStatKey).filter(Boolean);
  }
  const single = normalizeStatKey(item.degatsStat || item.statAttaque || '');
  return single ? [single] : [];
}

export function formatWeaponDamageStatsText(itemOrKeys = [], { statLabel = null } = {}) {
  const keys = Array.isArray(itemOrKeys) ? itemOrKeys : getWeaponDamageStatKeys(itemOrKeys);
  const label = statLabel || ((key) => key);
  return keys.map(label).filter(Boolean).join(' + ');
}

export function formatWeaponDamageText(item = {}, { statLabel = null } = {}) {
  if (!item?.degats) return '';
  const stats = formatWeaponDamageStatsText(item, { statLabel });
  return stats ? String(item.degats) + ' + ' + stats : String(item.degats);
}

export function isWeaponLikeItem(item = {}) {
  const template = String(item.template || '').toLowerCase();
  const format = String(item.format || '');
  return template === 'arme' || Boolean(item.degats || item.toucher || item.sousType || format.startsWith('Arme'));
}

// -- Projection item boutique/inventaire -> arme/equipement -------------------

export function inferAttackStatFromItem(item = {}) {
  if (item.toucherStat) return item.toucherStat;
  if (item.statAttaque) return item.statAttaque;
  const format = String(item.format || '');
  if (format.includes('Mag.')) return 'intelligence';
  if (format.includes('Dist.')) return 'dexterite';
  return 'force';
}

function inferArmorSlotValue(slot, item = {}) {
  if (item.slotArmure) return item.slotArmure;
  if (slot === 'Bottes') return 'Pieds';
  return slot;
}

function inferAccessorySlotValue(slot, item = {}) {
  return item.slotBijou || slot;
}

function copyDerivedEquipmentFields(item = {}) {
  return {
    pvMaxBonus:      parseInt(item.pvMaxBonus)      || 0,
    pmMaxBonus:      parseInt(item.pmMaxBonus)      || 0,
    vitesseBonus:    parseInt(item.vitesseBonus)    || 0,
    initiativeBonus: parseInt(item.initiativeBonus) || 0,
    caBonus:         parseInt(item.caBonus)         || 0,
    skillBonuses:    item.skillBonuses && typeof item.skillBonuses === 'object'
                     ? { ...item.skillBonuses } : {},
    ...(item.damageProfile && typeof item.damageProfile === 'object'
        ? { damageProfile: _cloneDamageProfile(item.damageProfile) } : {}),
  };
}

const _DMG_PROFILE_KEYS = ['resistances', 'immunites', 'absorptions', 'faiblesses'];

function _cloneDamageProfile(dp = {}) {
  const out = {};
  _DMG_PROFILE_KEYS.forEach(k => {
    if (Array.isArray(dp[k]) && dp[k].length) out[k] = [...dp[k]];
  });
  return out;
}

/**
 * Profil de dégâts agrégé d'un personnage à partir de TOUT son équipement
 * (résistances / immunités / absorptions / faiblesses accordées par les objets équipés).
 * Union dédupliquée → non cumulable : porter deux objets « Résistance feu » ne
 * compte qu'une fois. Forme identique à un `beast` → utilisable directement avec
 * `applyDamageTypeInteraction` (shared/damage-profile.js).
 * @returns {?{resistances:string[],immunites:string[],absorptions:string[],faiblesses:string[]}}
 *          null si aucun objet équipé n'accorde d'interaction.
 */
export function getCharDamageProfile(c) {
  const equip = c?.equipement || {};
  const out = { resistances: [], immunites: [], absorptions: [], faiblesses: [] };
  let any = false;
  for (const eq of Object.values(equip)) {
    const dp = eq?.damageProfile;
    if (!dp || typeof dp !== 'object') continue;
    for (const key of _DMG_PROFILE_KEYS) {
      const arr = Array.isArray(dp[key]) ? dp[key] : [];
      for (const id of arr) {
        if (id && !out[key].includes(id)) { out[key].push(id); any = true; }
      }
    }
  }
  return any ? out : null;
}

// Profil de dégâts COMPLET = équipement (getCharDamageProfile) + résistances
// INNÉES de la fiche (c.resistances, catégorie « degat »), dédupliqué par type.
// Non cumulable : un type présent des deux côtés n'est compté qu'une fois.
// Forme identique à getCharDamageProfile → utilisable avec applyDamageTypeInteraction.
const _RES_KIND_TO_PROFILE = { res: 'resistances', imm: 'immunites', vul: 'faiblesses', abs: 'absorptions' };
export function getCharFullDamageProfile(c) {
  const out = { resistances: [], immunites: [], absorptions: [], faiblesses: [] };
  let any = false;
  const eq = getCharDamageProfile(c);
  if (eq) for (const k of _DMG_PROFILE_KEYS) for (const id of (eq[k] || [])) {
    if (id && !out[k].includes(id)) { out[k].push(id); any = true; }
  }
  const innate = Array.isArray(c?.resistances) ? c.resistances : [];
  for (const r of innate) {
    if (r?.cat !== 'degat') continue;
    const key = _RES_KIND_TO_PROFILE[r.k];
    if (key && r.t && !out[key].includes(r.t)) { out[key].push(r.t); any = true; }
  }
  // Résistances accordées par un set d'armure actif (effet de palier « resist »).
  try {
    for (const id of (getArmorSetData(c)?.modifiers?.resistances || [])) {
      if (id && !out.resistances.includes(id)) { out.resistances.push(id); any = true; }
    }
  } catch { /* set data indisponible : on garde le profil équipement + inné */ }
  return any ? out : null;
}

function copyStatBonuses(item = {}) {
  return {
    fo:  getItemStatBonus(item, 'force'),
    dex: getItemStatBonus(item, 'dexterite'),
    in:  getItemStatBonus(item, 'intelligence'),
    sa:  getItemStatBonus(item, 'sagesse'),
    co:  getItemStatBonus(item, 'constitution'),
    ch:  getItemStatBonus(item, 'charisme'),
  };
}

export function buildEquippedItemFromInventory(slot, item, invIndex) {
  if (!item) return null;
  const isWeapon = getEquipmentSlot(slot)?.kind === 'weapon' || slot.startsWith('Main');
  const rawTraits = [...getBaseTraits(item), ...getAddedTraits(item)];
  const effectBonus = parseInt(item.upgrades?.effectBonus) || 0;
  const equipUpgrades = effectBonus > 0 ? { effectBonus } : undefined;
  const common = {
    nom: item.nom || '',
    traits: rawTraits,
    ...(equipUpgrades ? { upgrades: equipUpgrades } : {}),
    ...copyStatBonuses(item),
    ...copyDerivedEquipmentFields(item),
    sourceInvIndex: invIndex,
    itemId: item.itemId || item.shopItemId || '',
  };

  if (isWeapon) {
    const inferredStat = inferAttackStatFromItem(item);
    return {
      ...common,
      sousType: item.sousType || '',
      mains: item.mains || '',
      degats: item.degats || '',
      degatsStat: item.degatsStat || inferredStat,
      degatsStats: Array.isArray(item.degatsStats) && item.degatsStats.length
        ? [...item.degatsStats]
        : (item.degatsStat ? [item.degatsStat] : [inferredStat]),
      toucherStat: item.toucherStat || inferredStat,
      statAttaque: inferredStat,
      typeArme: item.typeArme || item.type || '',
      portee: item.portee || '',
      particularite: item.particularite || getItemEffectText(item) || item.description || '',
      format: item.format || '',
      nature: item.nature || '',   // physique / magique — découplé de la famille
      toucher: item.toucher || '',
      stats: item.stats || '',
    };
  }

  return {
    ...common,
    ca: parseInt(item.ca) || 0,
    typeArmure: item.typeArmure || '',
    slotArmure: item.slotArmure ? inferArmorSlotValue(slot, item) : '',
    slotBijou: item.slotBijou ? inferAccessorySlotValue(slot, item) : '',
  };
}

/**
 * Prépare l'unique patch nécessaire pour équiper un objet de l'inventaire.
 * L'ancien contenu du slot est remplacé, sans toucher à l'inventaire : il y
 * reste donc disponible comme objet déséquipé. La fonction ne mute pas la fiche.
 */
export function buildInventoryEquipPatch(character, invIndex, requestedSlot = '') {
  const index = Number.isInteger(invIndex) ? invIndex : parseInt(invIndex, 10);
  const item = Number.isInteger(index) ? character?.inventaire?.[index] : null;
  if (!item) return null;

  const slot = requestedSlot || resolveEquipmentSlotForItem(item);
  const slotDef = getEquipmentSlot(slot);
  if (!slotDef || !equipmentSlotAcceptsItem(slotDef, item)) return null;

  const primarySlot = getPrimaryWeaponSlotId();
  const secondarySlot = getSecondaryWeaponSlotId();
  if (slot === secondarySlot && weaponHands(character?.equipement?.[primarySlot]) === 2) return null;

  const equipement = { ...(character?.equipement || {}) };
  const replacedItem = equipement[slot]?.nom ? equipement[slot] : null;
  const displacedItems = [];

  // Une même unité d'inventaire ne peut occuper qu'un slot dans le build actif.
  Object.keys(equipement).forEach(otherSlot => {
    if (otherSlot !== slot && equipement[otherSlot]?.sourceInvIndex === index) {
      delete equipement[otherSlot];
    }
  });

  const equippedItem = buildEquippedItemFromInventory(slot, item, index);
  if (!equippedItem) return null;
  equipement[slot] = equippedItem;
  if (slot === primarySlot && weaponHands(equippedItem) === 2 && equipement[secondarySlot]?.nom) {
    displacedItems.push(equipement[secondarySlot]);
    delete equipement[secondarySlot];
  }

  return {
    item,
    slot,
    slotDef,
    replacedItem,
    displacedItems,
    equipement,
    statsBonus: computeEquipStatsBonus(equipement),
  };
}

// ── Normalisation et méta des types d'armure ─────────────────────────────────

// Résolution de type d'armure mémoïsée : dépend du libellé ET des réglages
// (un type défini par l'aventure prime). Elle reconstruit sinon la liste des
// options + un normalizeArmorSetKey par option à CHAQUE appel, alors qu'elle
// tourne ~8× par appel de getArmorSetData (par slot, partie légère non cachée),
// elle-même appelée par rendu et par token au VTT. Cache par (objet réglages,
// libellé) via WeakMap : stale-proof (`_settings` est toujours remplacé).
const _natCache = new WeakMap(); // settings → Map<label, normalized>
export function normalizeArmorType(type = '') {
  const label = String(type || '').trim();
  if (!label) return '';
  const settings = getArmorSetSettings();
  let byLabel = _natCache.get(settings);
  if (byLabel) { const hit = byLabel.get(label); if (hit !== undefined) return hit; }
  else { byLabel = new Map(); _natCache.set(settings, byLabel); }
  // 1. Type defini par l'AVENTURE : on renvoie SON libelle exact. Sans ca, un set
  //    nomme « Lourd » etait reecrit en « Lourde » par la table heritee ci-dessous,
  //    ne correspondait plus a aucun set configure, et l'effet ne se declenchait pas.
  const key = normalizeArmorSetKey(label);
  const configure = getArmorTypeOptions({ includeDisabled: true })
    .find(t => normalizeArmorSetKey(t) === key);
  const result = configure || _legacyArmorType(label);
  byLabel.set(label, result);
  return result;
}

// 2. Repli historique : anciennes fiches stockant « legere », « heavy »…
function _legacyArmorType(type = '') {
  const raw = foldText(type || '').trim();
  if (!raw) return '';
  if (['leger', 'legere', 'light'].includes(raw)) return 'Légère';
  if (['intermediaire', 'medium', 'mid'].includes(raw)) return 'Intermédiaire';
  if (['lourd', 'lourde', 'heavy'].includes(raw)) return 'Lourde';
  return String(type || '').trim();
}

export function getArmorTypeMeta(type = '') {
  const label = normalizeArmorType(type);
  const def = getArmorSetDefinition(label);
  if (def) {
    return {
      label,
      tone: def.tone || 'neutral',
      color: def.color || '',
      chipText: `${def.label || label} : ${formatArmorSetEffect(def)}`,
      modifiers: { ...getEmptyArmorSetModifiers(), ...(def.modifiers || {}) },
      set: def,
    };
  }
  return { label, tone: 'neutral', color: '', chipText: '', modifiers: getEmptyArmorSetModifiers(), set: null };
}

export function getArmorSetChipText(setData = {}, { includeNames = true } = {}) {
  if (!setData?.isActive) return '';
  // `activeEffect` décrit la définition complète du type pour compatibilité.
  // L'affichage joueur doit au contraire refléter uniquement les paliers
  // réellement atteints, déjà agrégés dans `setData.modifiers`.
  const effect = formatArmorSetEffect({ modifiers: setData.modifiers || {} });
  if (!includeNames) return effect;
  const names = (setData.activeSets || [])
    .map(active => active?.set?.label || active?.type)
    .filter(Boolean);
  const uniqueNames = [...new Set(names)];
  return uniqueNames.length ? `${uniqueNames.join(' + ')} : ${effect}` : effect;
}

// Combine plusieurs jeux de modifiers (plusieurs sets actifs) en un seul.
function _combineArmorModifiers(list = []) {
  const m = getEmptyArmorSetModifiers();
  const addRoll = (impact) => {
    Object.entries(impact.statModes || {}).forEach(([k, mode]) => {
      const cur = m.rollImpact.statModes[k];
      m.rollImpact.statModes[k] = cur && cur !== mode ? 'normal' : mode;
    });
    (impact.skillModes || []).forEach(({ name, mode }) => {
      const r = m.rollImpact.skillModes.find(x => x.name === name);
      if (r) r.mode = (r.mode !== mode ? 'normal' : mode); else m.rollImpact.skillModes.push({ name, mode });
    });
  };
  list.forEach(mod => {
    m.spellPmDelta += Number(mod.spellPmDelta || 0);
    m.toucherBonus += Number(mod.toucherBonus || 0);
    m.damageReduction += Number(mod.damageReduction || 0);
    m.caBonus += Number(mod.caBonus || 0);
    m.damageBonus += Number(mod.damageBonus || 0);
    m.damageSpellBonus += Number(mod.damageSpellBonus || 0);
    m.healBonus += Number(mod.healBonus || 0);
    m.critRangeBonus += Number(mod.critRangeBonus || 0);
    m.moveDelta += Number(mod.moveDelta || 0);
    Object.entries(mod.saveBonus || {}).forEach(([k, v]) => { m.saveBonus[k] = (m.saveBonus[k] || 0) + Number(v || 0); });
    (mod.resistances || []).forEach(el => { if (!m.resistances.includes(el)) m.resistances.push(el); });
    addRoll(mod.rollImpact || {});
  });
  Object.keys(m.rollImpact.statModes).forEach(k => { if (m.rollImpact.statModes[k] === 'normal') delete m.rollImpact.statModes[k]; });
  m.rollImpact.skillModes = m.rollImpact.skillModes.filter(r => r.mode && r.mode !== 'normal');
  m.moveDelta = Number(m.moveDelta.toFixed(2));
  return m;
}

// Partie B — paliers + plusieurs sets simultanés. Une pièce d'un autre type ne
// casse plus le set : elle ne compte simplement pas. Chaque type atteint ses
// paliers selon son nombre de pièces portées ; les effets de tous les sets
// actifs s'agrègent. Les champs historiques restent renseignés (compat).
// Mémoïsation de la partie COÛTEUSE (sets actifs + modifiers combinés). Elle ne
// dépend QUE du décompte par type (counts), du nb de slots armure (max) et des
// réglages de sets — jamais de l'identité des objets d'inventaire. On la met donc
// en cache par (objet réglages, signature de counts). Sûr sans péremption :
// `_settings` est toujours REMPLACÉ (jamais muté en place) à chaque chargement/
// sauvegarde, donc un changement de réglages = nouvel objet = WeakMap vidée pour
// l'ancien ; un changement d'équipement = nouvelle signature. getArmorSetData est
// appelée ~6-10× par rendu de fiche et par token au VTT → gain réel, répétable.
const _asdAggCache = new WeakMap(); // settings → Map<countsSig@max, agg>
function _armorSetAggregate(counts, max) {
  const settings = getArmorSetSettings();
  const sig = Object.keys(counts).sort().map(t => `${t}:${counts[t]}`).join('|') + `@${max}`;
  let byKey = _asdAggCache.get(settings);
  if (byKey) { const hit = byKey.get(sig); if (hit) return hit; }
  else { byKey = new Map(); _asdAggCache.set(settings, byKey); }

  const setsByKey = new Map((settings.sets || [])
    .filter(set => set.enabled !== false)
    .map(set => [normalizeArmorSetKey(set.type), set]));
  const activeSets = [];
  Object.entries(counts).forEach(([type, count]) => {
    const set = setsByKey.get(normalizeArmorSetKey(type));
    if (!set) return;
    const applied = armorSetAppliedTiers(set, count, max);
    if (!applied.length) return;
    activeSets.push({ type, count, set, applied, modifiers: armorSetAggregateAtCount(set, count, max) });
  });
  // fullType / activeEffect = le set actif avec le plus de pièces (compat).
  activeSets.sort((a, b) => b.count - a.count || b.applied.length - a.applied.length);
  const fullType = activeSets[0]?.type || '';
  const agg = {
    activeSets,
    fullType,
    activeEffect: fullType ? getArmorTypeMeta(fullType) : null,
    modifiers: activeSets.length ? _combineArmorModifiers(activeSets.map(s => s.modifiers)) : getEmptyArmorSetModifiers(),
  };
  byKey.set(sig, agg);
  return agg;
}

export function getArmorSetData(c = {}) {
  const equip = c?.equipement || {};
  const trackedSlots = getEquipmentSlotsByKind('armor').map(slot => slot.id);
  const max = trackedSlots.length;
  // Partie LÉGÈRE recalculée à chaque appel (dépend des objets d'inventaire vivants).
  const slots = trackedSlots.map(slot => {
    const item = equip?.[slot] || {};
    return { slot, item, type: normalizeArmorType(item?.typeArmure), equipped: Boolean(item?.nom) };
  });
  const equippedCount = slots.filter(entry => entry.equipped).length;
  const typedSlots    = slots.filter(entry => entry.type);
  const counts        = typedSlots.reduce((acc, entry) => { acc[entry.type] = (acc[entry.type] || 0) + 1; return acc; }, {});
  const dominantType  = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  const mixed         = Object.keys(counts).length > 1;

  const agg = _armorSetAggregate(counts, max);

  return {
    trackedSlots, slots, counts, equippedCount, fullType: agg.fullType, dominantType, mixed,
    activeSets: agg.activeSets,
    isComplete: max > 0 && equippedCount === max,
    isActive:   agg.activeSets.length > 0,
    activeEffect: agg.activeEffect,
    modifiers:  agg.modifiers,
  };
}

// ── Résolution de l'index inventaire COURANT de chaque slot équipé ───────────
// Le slot d'équipement mémorise un `sourceInvIndex` (index de l'entrée d'origine),
// mais cet index devient PÉRIMÉ dès que l'inventaire est réordonné par une mutation
// qui ne passe pas par syncEquipmentAfterInventoryMutation (ajout, normalisation
// "1 entrée = 1 unité", etc.). On le revalide par IDENTITÉ (itemId si dispo, sinon
// nom) et on le retrouve si besoin → la surbrillance "équipé" et le déséquipement
// à la vente ciblent toujours la BONNE entrée (bug : un matériau marqué équipé à la
// place des bottes). Retourne Map<slot, index>.
export function resolveEquippedInventoryIndices(c, { linkedOnly = false } = {}) {
  const inv = Array.isArray(c?.inventaire) ? c.inventaire : [];
  const result  = new Map();
  const claimed = new Set();
  const sameItem = (entry, eq) => {
    if (!entry || !eq) return false;
    const id = eq.itemId || eq.shopItemId, ref = entry.itemId || entry.shopItemId;
    if (id && ref) return ref === id;
    return (entry.nom || '') === (eq.nom || '');
  };
  Object.entries(c?.equipement || {}).forEach(([slot, eq]) => {
    if (!eq?.nom) return;
    const raw = eq?.sourceInvIndex;
    if (linkedOnly && (raw == null || raw === '') && !eq.itemId && !eq.shopItemId) return;
    let idx = Number.isInteger(raw) ? raw : parseInt(raw, 10);
    // 1) indice mémorisé valide ET pointant bien sur le bon objet, pas déjà pris
    if (!(Number.isInteger(idx) && idx >= 0 && !claimed.has(idx) && sameItem(inv[idx], eq))) {
      // 2) sinon : 1re entrée correspondante non encore réclamée
      idx = inv.findIndex((entry, i) => !claimed.has(i) && sameItem(entry, eq));
    }
    if (Number.isInteger(idx) && idx >= 0) { claimed.add(idx); result.set(slot, idx); }
  });
  return result;
}

/**
 * Retourne l'objet d'inventaire vivant correspondant à un slot équipé.
 * La projection `equipement` peut être ancienne et ne pas encore contenir les
 * traits/améliorations récents ; l'inventaire reste alors la source complète.
 */
export function getEquippedSourceItem(c, slot, fallback = null) {
  const equipped = fallback || c?.equipement?.[slot] || null;
  const index = resolveEquippedInventoryIndices(c).get(slot);
  return Number.isInteger(index) ? (c?.inventaire?.[index] || equipped) : equipped;
}

// ── Synchronisation équipement après mutation inventaire ─────────────────────

export function syncEquipmentAfterInventoryMutation(c, removedIndices = [], options) {
  const removed = [...new Set((removedIndices || [])
    .map(v => Number.isInteger(v) ? v : parseInt(v, 10))
    .filter(v => Number.isInteger(v) && v >= 0))].sort((a, b) => a - b);

  const currentEquip = c?.equipement || {};
  const removedSet = new Set(removed);
  const countRemovedBefore = idx => {
    let count = 0;
    for (const removedIdx of removed) { if (removedIdx < idx) count++; else break; }
    return count;
  };

  const nextEquip   = {};
  const removedSlots = [];
  let changed       = false;

  // Index COURANT réel de chaque slot (par identité) — ignore un sourceInvIndex périmé.
  const resolved = resolveEquippedInventoryIndices(c, options);

  Object.entries(currentEquip).forEach(([slot, item]) => {
    const srcIdx = resolved.has(slot) ? resolved.get(slot) : -1;

    if (!Number.isInteger(srcIdx) || srcIdx < 0) { nextEquip[slot] = item; return; }
    if (removedSet.has(srcIdx)) { changed = true; removedSlots.push(slot); return; }

    const nextIdx  = srcIdx - countRemovedBefore(srcIdx);
    const sourceItem = removed.length ? null : c?.inventaire?.[srcIdx];
    const rebuilt = sourceItem ? buildEquippedItemFromInventory(slot, sourceItem, nextIdx) : null;
    if (rebuilt) {
      nextEquip[slot] = rebuilt;
      if (JSON.stringify(item) !== JSON.stringify(rebuilt)) changed = true;
      return;
    }

    const rawStored = item?.sourceInvIndex;
    const storedIdx = Number.isInteger(rawStored) ? rawStored : parseInt(rawStored, 10);
    // Réécrit sourceInvIndex à l'index correct post-mutation (répare aussi un index périmé).
    if (nextIdx !== storedIdx) { nextEquip[slot] = { ...item, sourceInvIndex: nextIdx }; changed = true; return; }
    nextEquip[slot] = item;
  });

  const statsBonus = computeEquipStatsBonus(nextEquip);
  const prevStats  = c?.statsBonus || {};
  if (JSON.stringify(prevStats) !== JSON.stringify(statsBonus)) changed = true;

  return { equipement: nextEquip, statsBonus, changed, removedSlots };
}

function activeLoadoutIndex(c) {
  return Math.max(0, c.builds.findIndex(build => build && build.id === c.activeBuildId));
}

// Pour signaler les conséquences d'une reprise ou d'un démontage avant le clic.
export function equippedBuildNames(c, invIndex) {
  if (!c?.inventaire?.[invIndex]) return [];
  const builds = Array.isArray(c.builds) && c.builds.length ? c.builds : [{ name:'Principal' }];
  const active = builds === c.builds ? activeLoadoutIndex(c) : 0;
  return builds.flatMap((build, index) => {
    const equipement = index === active ? c.equipement : build?.equipement;
    const worn = resolveEquippedInventoryIndices({ equipement, inventaire:c.inventaire }, { linkedOnly:true });
    if (![...worn.values()].includes(invIndex)) return [];
    return [build?.name || build?.nom || (index ? `Build ${index+1}` : 'Principal')];
  });
}

// À appeler AVANT de retirer les exemplaires du sac : le même index peut
// servir dans plusieurs builds. Les données des builds non touchés restent
// intactes et chaque build conserve ses propres emplacements et réglages.
export function syncInventoryLoadouts(c, removedIndices = []) {
  const options = { linkedOnly:true };
  const active = syncEquipmentAfterInventoryMutation(c, removedIndices, options);
  if (!Array.isArray(c.builds) || !c.builds.length) return active;

  const activeIndex = activeLoadoutIndex(c);
  let changed = active.changed;
  const builds = c.builds.map((build, index) => {
    if (!build || (index !== activeIndex && !build.equipement)) return build;
    const sync = index === activeIndex ? active : syncEquipmentAfterInventoryMutation({
      inventaire:c.inventaire, equipement:build.equipement, statsBonus:build.statsBonus,
    }, removedIndices, options);
    if (!sync.changed) return build;
    changed = true;
    return { ...build, equipement:sync.equipement, statsBonus:sync.statsBonus };
  });
  return changed ? { ...active, builds } : active;
}
