// ══════════════════════════════════════════════
// CONFIG AMÉLIORATIONS D'ÉQUIPEMENT
// Firestore : world/upgrade_settings
//
// Stocke les tarifs, plafonds et options du système d'amélioration
// gérés depuis la console MJ (boutique → Artisanat → Améliorer).
// ══════════════════════════════════════════════

import { getDocData, saveDoc } from '../data/firestore.js';
import { DEFAULT_RARITY_CAPS, DEFAULT_RING_CAPS, DEFAULT_ARMOR_CAPS, DEFAULT_AMULET_CAPS, rarityCapFromTable } from './rarity-caps.js';
import { DEFAULT_REFORGE, mergeReforge } from './reforge.js';
import { upgradeResaleBonus } from './upgrade-value.js';

let _settings = null;

// Valeurs par défaut — utilisées si le doc Firestore n'existe pas
// ou en fallback champ par champ pour les MJ qui ont une config partielle.
export const DEFAULT_UPGRADE_SETTINGS = {
  trait: {
    deconstructCost: 0,        // PO pour détruire un item et récupérer son trait
    addTraitFromFragment: 100, // PO pour poser un fragment sur slot vide
    overwriteTrait: 200,       // PO pour écraser un trait existant
    extractAllTraits: false,   // true = tous les traits, false = un trait recyclable choisi par le joueur
  },
  weapon: {
    '1H': { 1: 150, 2: 300 },                    // 1ᵉʳ, 2ᵉ point de stat
    '2H': { 1: 250, 2: 500, 3: 800, 4: 1200 },   // 1ᵉʳ, 2ᵉ, 3ᵉ, 4ᵉ point
  },
  amulet: { 1: 200, 2: 400, 3: 800, 4: 1200, 5: 1600 }, // coût par stat distincte (jusqu'à 5★ → 5 stats)
  ring:   { 1: 250, 2: 450, 3: 700, 4: 1000, 5: 1400 }, // coût par point de profondeur (sur ses stats natives)
  armor:  { 1: 150, 2: 300, 3: 500, 4: 700, 5: 900 }, // coût par point de stat d'armure
  caps: {
    weapon1H: 2,
    weapon2H: 4,
    weaponTraits1H: 2, // traits max d'une arme 1 main (bornés aussi par la rareté)
    weaponTraits2H: 3, // traits max d'une arme 2 mains
    amulet:   3,
    armorStatMax: 3,   // points d'Artisan max sur UNE même stat d'une pièce d'armure (anti-dump)
    ringStatMax:  3,   // profondeur max ajoutée par l'Artisan sur UNE même stat native d'anneau (anti-dump)
    // Slots de traits par catégorie d'item — clés alignées sur FRAGMENT_CATEGORIES (artisan.js)
    // (l'anneau utilise rarityCaps.ring, pas traitsPerItem.Anneau)
    traitsPerItem: {
      arme:            2,
      'Tête':          1,
      'Torse':         1,
      'Pieds':         1,
      'Amulette':      1,
      'Anneau':        1,
      'Objet magique': 1,
    },
  },
  // Plafonds imposés par la RARETÉ (valeur 1..N, cf. rarity.js). C'est le plafond
  // DUR : le plafond effectif d'un objet = min(plafond catégorie ci-dessus,
  // plafond rareté ici). Une 1★ ne peut donc jamais égaler une 5★ — on ne fait
  // que remplir le budget de sa rareté, défini par le MJ. 0/rareté non définie = commun (1).
  rarityCaps: { ...DEFAULT_RARITY_CAPS, ring: DEFAULT_RING_CAPS, armor: DEFAULT_ARMOR_CAPS, amulet: DEFAULT_AMULET_CAPS }, // tables pures dans rarity-caps.js
  // Amélioration des armures : activable/désactivable par aventure. false = aucune
  // amélioration possible sur les armures (stats, traits, reforge) pour cette aventure.
  armorUpgradable: true,
  // Reforge (monter la rareté) — gatée Bastion. Logique pure dans reforge.js.
  // Améliorer stats/traits reste libre ; seule la reforge dépend d'une salle.
  reforge: DEFAULT_REFORGE,
  // Revente d'un objet amélioré : + X % du tarif ACTUEL des améliorations qu'il
  // porte (cf. upgrade-value.js). ex : 0.2 = 20 %. 0 = améliorations perdues.
  refundUpgradeRatio: 0,
  // Métadonnées d'interface de la modale Artisanat. Les tarifs calculés restent
  // toujours persistés dans weapon/amulet/ring pour les consommateurs métier.
  pricing: {
    '1H': { mode: 'manuel', base: 150, mult: 2 },
    '2H': { mode: 'manuel', base: 250, mult: 2 },
    amulet: { mode: 'manuel', base: 200, mult: 2 },
    ring: { mode: 'manuel', base: 250, mult: 1 },
  },
}

// ── Fusion défensive : préserve les défauts pour tout champ manquant ─────
function _mergeDefaults(stored = {}) {
  const d = DEFAULT_UPGRADE_SETTINGS;
  return {
    trait: { ...d.trait, ...(stored.trait || {}) },
    weapon: {
      '1H': { ...d.weapon['1H'], ...(stored.weapon?.['1H'] || {}) },
      '2H': { ...d.weapon['2H'], ...(stored.weapon?.['2H'] || {}) },
    },
    amulet: { ...d.amulet, ...(stored.amulet || {}) },
    ring:   { ...d.ring,   ...(stored.ring   || {}) },
    armor:  { ...d.armor,  ...(stored.armor  || {}) },
    caps: {
      ...d.caps,
      ...(stored.caps || {}),
      traitsPerItem: { ...d.caps.traitsPerItem, ...(stored.caps?.traitsPerItem || {}) },
    },
    rarityCaps: {
      traits: { ...d.rarityCaps.traits, ...(stored.rarityCaps?.traits || {}) },
      stats:  { ...d.rarityCaps.stats,  ...(stored.rarityCaps?.stats  || {}) },
      ring: {
        traits: { ...d.rarityCaps.ring.traits, ...(stored.rarityCaps?.ring?.traits || {}) },
        stats:  { ...d.rarityCaps.ring.stats,  ...(stored.rarityCaps?.ring?.stats  || {}) },
      },
      armor: {
        traits: { ...d.rarityCaps.armor.traits, ...(stored.rarityCaps?.armor?.traits || {}) },
        stats:  { ...d.rarityCaps.armor.stats,  ...(stored.rarityCaps?.armor?.stats  || {}) },
      },
      amulet: {
        stats:  { ...d.rarityCaps.amulet.stats, ...(stored.rarityCaps?.amulet?.stats || {}) },
      },
    },
    armorUpgradable: stored.armorUpgradable ?? d.armorUpgradable,
    reforge: mergeReforge(stored.reforge),
    refundUpgradeRatio: stored.refundUpgradeRatio ?? d.refundUpgradeRatio,
    pricing: {
      '1H': { ...d.pricing['1H'], ...(stored.pricing?.['1H'] || {}) },
      '2H': { ...d.pricing['2H'], ...(stored.pricing?.['2H'] || {}) },
      amulet: { ...d.pricing.amulet, ...(stored.pricing?.amulet || {}) },
      ring: { ...d.pricing.ring, ...(stored.pricing?.ring || {}) },
    },
  };
}

// ── Plafond imposé par la rareté ─────────────────────────────────────────
// kind: 'traits' (slots) | 'stats' (points). rarete 0/non définie → commun (1).
// Rareté au-delà de la table → on prend la valeur définie la plus proche en dessous.
export function rarityCapFor(kind, rarete, settings = null) {
  const s = settings || getUpgradeSettings();
  const table = s?.rarityCaps?.[kind] || DEFAULT_RARITY_CAPS[kind];
  return rarityCapFromTable(table, rarete);
}

export async function loadUpgradeSettings() {
  if (_settings) return _settings;
  try {
    const doc = await getDocData('world', 'upgrade_settings');
    _settings = _mergeDefaults(doc || {});
  } catch {
    _settings = _mergeDefaults({});
  }
  return _settings;
}

export async function saveUpgradeSettings(settings) {
  await saveDoc('world', 'upgrade_settings', settings);
  _settings = _mergeDefaults(settings);
}

export function invalidateUpgradeSettingsCache() {
  _settings = null;
}

// Helper synchrone — renvoie le cache actuel ou les défauts si pas chargé
export function getUpgradeSettings() {
  return _settings || DEFAULT_UPGRADE_SETTINGS;
}

// ── Revente : helpers d'audit du coût investi en améliorations ───────────
/**
 * Somme des coûts (PO) loggés dans `item.upgrades.history` (audit : PO
 * réellement payées). La revente, elle, part du tarif actuel.
 */
export function getUpgradeTotalCost(item = {}) {
  const hist = item?.upgrades?.history;
  if (!Array.isArray(hist) || !hist.length) return 0;
  return hist.reduce((s, h) => s + (parseInt(h?.cost) || 0), 0);
}

/**
 * Montant repris à la revente d'un item amélioré : `refundUpgradeRatio` × tarif
 * actuel de ses améliorations (0 par défaut → aucune reprise).
 */
export function calcUpgradeRefund(item = {}, settings = null) {
  return upgradeResaleBonus(item, settings || getUpgradeSettings());
}

/**
 * Indique si l'item porte au moins une amélioration (stat, effet ou trait).
 */
export function hasUpgrades(item = {}) {
  const up = item?.upgrades;
  if (!up) return false;
  if (up.statBonus && Object.values(up.statBonus).some(v => parseInt(v) > 0)) return true;
  if (parseInt(up.effectBonus) > 0) return true;
  if (Array.isArray(up.addedTraits) && up.addedTraits.length) return true;
  if (Array.isArray(up.removedBaseTraits) && up.removedBaseTraits.length) return true;
  return false;
}

// ══════════════════════════════════════════════
// ADMIN — alias de compat : les réglages d'amélioration sont édités dans la
// modale unifiée d'artisanat (artisan-settings.js, onglet « Améliorer »).
// ══════════════════════════════════════════════

export async function openUpgradeSettingsAdmin() {
  const { openArtisanSettings } = await import('./artisan-settings.js');
  return openArtisanSettings('ameliorer');
}
