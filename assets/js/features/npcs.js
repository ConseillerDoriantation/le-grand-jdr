// ══════════════════════════════════════════════════════════════════════════════
// NPCS.JS — PNJ & Affinités
// ✓ Fiches PNJ : nom, rôle, lieu, description, portrait reconnaissable
// ✓ Affinité groupe   : posture, journal et événements éditables sur la fiche
// ✓ Affinités spécifiques : emoji + couleur + label, créées par l'admin
//     → quick add inline dans la fiche
//     → gestionnaire intégré (ajout / modif dans la même modal)
// ✓ Firestore :
//     npcs/{id}                          → fiche PNJ + affinité groupe
//     npc_affinites/{id}                 → relation individuelle PNJ ↔ joueur
//     npc_affinites/npc_affinite_types   → types d'affinités {id,label,emoji,couleur}
//     npc_affinites/npc_affinite_seuils  → seuils valeur→niveau
// ══════════════════════════════════════════════════════════════════════════════
import { loadCollection, addToCol, updateInCol, deleteFromCol, saveDoc, batchSaveInCol } from '../data/firestore.js';
import { watchPageCollection } from '../shared/realtime.js';
import { openModal, closeModal, pushModal, popModal, updateModalContent, confirmModal } from '../shared/modal.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { STATE } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { isFeatureEnabled } from '../shared/features.js';
import PAGES from './pages.js';
import { _esc, _norm, _searchIncludes, plural } from '../shared/html.js';
import { consumeTargetEntity } from '../shared/entity-navigation.js';
import { getRecentNavigation, recordRecentNavigation } from '../shared/recent-navigation.js';
import { getItemStatBonus, sortCharactersForDisplay, getModFromScore,
  computeEquipStatsBonus, computeEquipDerivedBonus, formatItemBonusText,
  calcPVMax, calcPMMax, calcCA, calcVitesse, calcDeckMax } from '../shared/char-stats.js';
// Réutilisation DU moteur de sorts perso pour l'onglet Sorts des PNJ (rendu
// identique). Le moteur devient « hôte-agnostique » via setNpcSpellHost/clearSpellHost.
import { renderCharDeck as _renderSpellDeck, setNpcSpellHost, clearSpellHost } from './characters/spells.js';
// Actions de gestion du deck (définies dans forms.js) — enregistrées ici pour être
// disponibles sur la page PNJ même sans avoir ouvert de fiche perso.
import { toggleSort as _spellToggle, duplicateSort as _spellDuplicate, setSortValidation as _spellSetVal, deleteSort as _spellDelete } from './characters/forms.js';
import {
  buildEquippedItemFromInventory,
  getArmorSetData,
  getArmorSetChipText,
  getArmorTypeMeta,
  getMainWeapon,
  normalizeStatKey,
} from '../shared/equipment-utils.js';
import { loadWeaponFormats } from '../shared/weapon-formats.js';
import { resolveWeaponFamily } from '../shared/weapon-family.js';
import { loadDamageTypes } from '../shared/damage-types.js';
import { getDeckUsage } from '../shared/spell-deck.js';
import { loadRarities, getRarities, RARETE_NAMES, _rareteColor } from '../shared/rarity.js';
import { _getTraits } from './characters/data.js';
import { compactRelation, compactRelations } from './characters/relations-utils.js';
import {
  DEFAULT_AFFINITE_TYPE, _defaultAffiniteTypes, _sortAffiniteTypes, SEUILS_DEFAULT,
  npcLevelFromScore, npcFeeling, npcFeelingPatch, npcFeelingId,
} from '../shared/npc-affinities.js';
import { listPlaces } from './map/data/places.repo.js';
import { listOrganizations } from './map/data/organizations.repo.js';
import { pickImageFile, compressDataUrl } from '../shared/image-upload.js';
import { panZoomCropHTML, attachPanZoomCrop } from '../shared/image-crop.js';
import { confirmDelete, trySave } from '../shared/crud.js';
import { captureViewContext, restoreViewContext, replaceHtmlPreservingView } from '../shared/view-context.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';
import { lsJson } from '../shared/local-storage.js';
import { makeSortable } from '../shared/sortable-helper.js';
import { getArmorTypeOptions } from '../shared/armor-set-settings.js';
import { signedNumber as _signedNum, textColor } from '../shared/format.js';

// ── Stats PNJ (admin) ────────────────────────────────────────────────────────
// Les vitales/caractéristiques saisies sont les valeurs DE BASE. Les objets
// équipés (n.equipement, même forme que les persos joueurs) ajoutent leurs
// bonus par-dessus, calculés via les helpers purs de char-stats.js. Un PNJ sans
// équipement affiche donc exactement ses valeurs de base (rétro-compat).
const NPC_VITALS = [
  { key: 'pv',      field: 'pvBase', label: 'PV',   icon: '❤️', editable: true },
  { key: 'pm',      field: 'pmBase', label: 'PM',   icon: '✨', editable: true },
  { key: 'ca',      label: 'CA',      icon: '🛡️' },
  { key: 'vitesse', label: 'Vit.',    icon: '👟' },
];
const NPC_STATS = [
  { key: 'force',        short: 'FOR' },
  { key: 'dexterite',    short: 'DEX' },
  { key: 'intelligence', short: 'INT' },
  { key: 'constitution', short: 'CON' },
  { key: 'sagesse',      short: 'SAG' },
  { key: 'charisme',     short: 'CHA' },
];
const NPC_STAT_LABELS = {
  force: 'Force',
  dexterite: 'Dextérité',
  constitution: 'Constitution',
  intelligence: 'Intelligence',
  sagesse: 'Sagesse',
  charisme: 'Charisme',
};
const NPC_BASE_STATS = Object.fromEntries(NPC_STATS.map(s => [s.key, 10]));
const NPC_BASE_VITALS = { pv: 20, pm: 0, ca: 10, vitesse: 6 };
const NPC_UI_ICON_PATHS = {
  file: '<path d="M5 3h9l5 5v13H5zM14 3v6h5M8 12h8M8 16h8M8 8h2"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m7-11-3 3 3 3"/>',
  link: '<path d="m9 15 6-6m-4-2 2-2a4.25 4.25 0 0 1 6 6l-3 3m-3 3-2 2a4.25 4.25 0 0 1-6-6l3-3"/>',
  arrow: '<path d="M3 12h18m-6-6 6 6-6 6"/>',
  more: '<use href="./assets/img/icons.svg#icon-more"/>',
  calendar: '<use href="./assets/img/icons.svg#icon-calendar"/>',
  swords: '<use href="./assets/img/icons.svg#icon-swords"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  reset: '<path d="M3 11a9 9 0 1 1 2.7 7M3 4v7h7"/>',
  close: '<path d="M5 5l14 14M19 5 5 19"/>',
  shield: '<path d="M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6z"/>',
  jewel: '<path d="M6 4h12l4 6-10 11L2 10zM2 10h20M12 4 8 10l4 11 4-11-4-6"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="m3 3 18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.9 8.4 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  pin: '<path d="M12 21s-7-6.1-7-11a7 7 0 0 1 14 0c0 4.9-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  role: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  users: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
  sword: '<path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="m13 19 6-6M16 16l4 4M19 21l2-2"/>',
  sparkles: '<path d="m12 3 1.9 4.6 4.6 1.9-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="m18.5 15.5.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
  book: '<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2zM22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  cog: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  bastion: '<path d="M4 10V4h4v3h3V4h4v3h3V4h2v16H4z"/><path d="M8 20v-6h8v6M4 10h16"/>',
  tag: '<path d="M20 13 13 20 4 11V4h7z"/><circle cx="8.5" cy="8.5" r="1.5"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z"/>',
  chev: '<path d="m6 9 6 6 6-6"/>',
  chart: '<path d="M4 20V10h3v10zM11 20V4h3v16zM18 20v-7h3v7z"/>',
  filter: '<path d="M3 7h7m4 0h7M3 17h11m4 0h3"/><circle cx="12" cy="7" r="2"/><circle cx="16" cy="17" r="2"/>',
  list: '<path d="M8 5h13M8 12h13M8 19h13M3 5h.3M3 12h.3M3 19h.3"/>',
};
const _npcUiIcon = (name, className = '') => `<svg class="npc-rd-icon${className ? ` ${className}` : ''}" viewBox="0 0 24 24" aria-hidden="true">${NPC_UI_ICON_PATHS[name] || ''}</svg>`;
// `actions` est l'ancien stockage des capacités PNJ. Le nouvel onglet Sorts
// utilise `deck_sorts`, tout en gardant les anciennes actions lisibles tant
// qu'un PNJ n'a pas encore enregistré son deck au nouveau format.
const _npcSpellList = (n = {}) => Array.isArray(n.deck_sorts)
  ? n.deck_sorts
  : (Array.isArray(n.actions) ? n.actions : []);
// Emplacements d'équipement PNJ — identiques aux persos joueurs. `kind` pilote
// le filtrage des objets boutique éligibles au slot.
const NPC_EQUIP_SLOTS = [
  { slot: 'Main principale', icon: '⚔️', kind: 'weapon' },
  { slot: 'Main secondaire', icon: '🗡️', kind: 'weapon' },
  { slot: 'Tête',            icon: '🪖', kind: 'armor', armVal: 'Tête' },
  { slot: 'Torse',           icon: '🛡️', kind: 'armor', armVal: 'Torse' },
  { slot: 'Bottes',          icon: '🥾', kind: 'armor', armVal: 'Pieds' },
  { slot: 'Amulette',        icon: '📿', kind: 'bijou' },
  { slot: 'Anneau',          icon: '💍', kind: 'bijou' },
  { slot: 'Objet magique',   icon: '🔮', kind: 'bijou' },
];
const NPC_ACTIVITES = [
  ['forge', '🔨 Forge'], ['atelier_confection', '🧵 Confection'],
  ['atelier_orfevre', '💎 Orfèvre'], ['herboristerie', '🌿 Herboristerie'],
  ['taverne', '🍻 Taverne'], ['comptoir', '💰 Comptoir'],
  ['bibliotheque', '📜 Bibliothèque'], ['sanctuaire', '✨ Sanctuaire'],
  ['voliere', '🦅 Volière'],
];
const _actLabel = (slug) => NPC_ACTIVITES.find(([s]) => s === slug)?.[1] ?? slug;

const _modStr = (v) => { const m = getModFromScore(Number(v) || 8); return m >= 0 ? `+${m}` : String(m); };
const _npcBaseStats = (n = {}) => ({ ...NPC_BASE_STATS, ...(n.stats || {}) });
const _npcBaseVital = (n = {}, key) => {
  const raw = key === 'pv' ? (n?.pvBase ?? n?.pv)
    : key === 'pm' ? (n?.pmBase ?? n?.pm)
      : n?.[key];
  const v = parseInt(raw, 10);
  return Number.isFinite(v) ? v : NPC_BASE_VITALS[key];
};
const _npcEffectiveStat = (n = {}, key) => {
  const base = parseInt(_npcBaseStats(n)[key], 10);
  const safeBase = Number.isFinite(base) ? base : 10;
  const bonus = computeEquipStatsBonus(n?.equipement || {})[key] || 0;
  return safeBase + bonus;
};
const _npcEffectiveMod = (n = {}, key) => getModFromScore(_npcEffectiveStat(n, key));
const _npcCalcEntity = (n = {}, equipement = n?.equipement || {}) => ({
  ...n,
  niveau: Math.max(1, parseInt(n?.niveau, 10) || 1),
  pvBase: _npcBaseVital(n, 'pv'),
  pmBase: _npcBaseVital(n, 'pm'),
  stats: _npcBaseStats(n),
  statsBonus: computeEquipStatsBonus(equipement),
  equipement,
});
const _npcVitalTotals = (n = {}) => {
  const { equip, sBonus, dBonus, caEquip, setData } = _npcEquipEffect(n);
  const totalEntity = _npcCalcEntity(n, equip);
  const nakedEntity = _npcCalcEntity(n, {});
  const totals = {
    pv: calcPVMax(totalEntity), pm: calcPMMax(totalEntity),
    ca: calcCA(totalEntity), vitesse: calcVitesse(totalEntity),
  };
  const withoutEquipment = {
    pv: calcPVMax(nakedEntity), pm: calcPMMax(nakedEntity),
    ca: calcCA(nakedEntity), vitesse: calcVitesse(nakedEntity),
  };
  const bases = { pv: _npcBaseVital(n, 'pv'), pm: _npcBaseVital(n, 'pm'), ca: withoutEquipment.ca, vitesse: withoutEquipment.vitesse };
  const equipBonus = Object.fromEntries(Object.keys(totals).map(key => [key, totals[key] - withoutEquipment[key]]));
  const levelBonus = { pv: withoutEquipment.pv - bases.pv, pm: withoutEquipment.pm - bases.pm, ca: 0, vitesse: 0 };
  return { equip, sBonus, dBonus, caEquip, setData, bases, levelBonus, equipBonus, totals };
};
const _npcWeaponInfo = (n = {}) => {
  const weapon = getMainWeapon({ equipement: n?.equipement || {} });
  const dmgStats = Array.isArray(weapon?.degatsStats) && weapon.degatsStats.length
    ? weapon.degatsStats
    : [weapon?.degatsStat || weapon?.statAttaque || 'force'];
  const touchStat = weapon?.toucherStats?.[0] || weapon?.toucherStat || weapon?.statAttaque || dmgStats[0] || 'force';
  const dmgMod = dmgStats.reduce((sum, key) => sum + _npcEffectiveMod(n, key), 0);
  const dmgDice = weapon?.degats || '2d4';
  const damage = `${dmgDice}${dmgMod ? _signedNum(dmgMod) : ''}`;
  return {
    weapon,
    damage,
    range: parseInt(weapon?.portee, 10) || 1,
    touch: _npcEffectiveMod(n, touchStat) + (getArmorSetData({ equipement: n?.equipement || {} }).modifiers?.toucherBonus || 0),
    dmgStatLabel: dmgStats.map(s => statShortNpc(s)).join('+'),
    touchStatLabel: statShortNpc(touchStat),
  };
};
const statShortNpc = (key) => (NPC_STATS.find(s => s.key === key)?.short || key || '').toUpperCase();
const _isShopWeapon = (item = {}) => item.template === 'arme' || item.degats;
const _searchPart = (value) => {
  if (Array.isArray(value)) return value.map(_searchPart).join(' ');
  if (value && typeof value === 'object') return Object.values(value).map(_searchPart).join(' ');
  return value === null || value === undefined ? '' : String(value);
};
const _npcSearchText = (n = {}) => _norm([
  n.nom,
  n.role,
  n.lieu,
  n.organisations,
  n.description,
  n.combat?.weaponName,
  n.combat?.weapon,
  n.combat?.damage,
].map(_searchPart).join(' '));
const _npcMatchesSearch = (n, query) => _searchIncludes(_npcSearchText(n), query);
const _serializeShopWeapon = (item = {}) => ({
  itemId: item.id || item.itemId || '',
  nom: item.nom || '',
  degats: item.degats || '',
  degatsStat: item.degatsStat || item.statAttaque || '',
  degatsStats: Array.isArray(item.degatsStats) ? [...item.degatsStats] : (item.degatsStat ? [item.degatsStat] : []),
  toucherStat: item.toucherStat || item.statAttaque || '',
  statAttaque: item.statAttaque || item.toucherStat || '',
  typeArme: item.typeArme || item.sousType || '',
  sousType: item.sousType || '',
  mains: item.mains || '',
  portee: item.portee || '',
  traits: _getTraits(item),
  format: item.format || '',
  formatId: item.formatId || '',
  damageTypeId: item.damageTypeId || '',
  elementId: item.elementId || '',
  toucher: item.toucher || '',
  particularite: item.particularite || item.effet || '',
  stats: item.stats || '',
  fo: getItemStatBonus(item, 'force'),
  dex: getItemStatBonus(item, 'dexterite'),
  in: getItemStatBonus(item, 'intelligence'),
  sa: getItemStatBonus(item, 'sagesse'),
  co: getItemStatBonus(item, 'constitution'),
  ch: getItemStatBonus(item, 'charisme'),
});

// ── Affinité groupe — 5 niveaux fixes ────────────────────────────────────────
const AFFINITE = [
  { niveau: 0, label: "Hostile",  couleur: '#ff4757', bg: 'rgba(255,71,87,.12)',   border: 'rgba(255,71,87,.3)',   icon: '💢', desc: 'Cherche activement à nuire au groupe' },
  { niveau: 1, label: 'Méfiant',  couleur: '#ff9f43', bg: 'rgba(255,159,67,.1)',   border: 'rgba(255,159,67,.28)', icon: '👁️', desc: 'Prudent, peu coopératif' },
  { niveau: 2, label: 'Neutre',   couleur: '#a0aec0', bg: 'rgba(160,174,192,.08)', border: 'rgba(160,174,192,.22)',icon: '😐', desc: 'Ni ami ni ennemi' },
  { niveau: 3, label: 'Amical',   couleur: '#4f8cff', bg: 'rgba(79,140,255,.1)',   border: 'rgba(79,140,255,.28)', icon: '🤝', desc: 'Bienveillant, prêt à aider' },
  { niveau: 4, label: 'Allié',    couleur: '#22c38e', bg: 'rgba(34,195,142,.1)',   border: 'rgba(34,195,142,.28)', icon: '⚔️', desc: 'Loyal, combattra aux côtés du groupe' },
];

// ── Émojis et couleurs pour les affinités spécifiques ────────────────────────
const EMOJI_PRESET = [
  '🤝','❤️','🖤','💔','💘','🫂','🙏','🫡',
  '😊','😏','🤔','😐','🤨','😤','😒','😨','💢',
  '⚔️','🗡️','🛡️','☠️','🩸','👹',
  '😈','👑','🏆','🎖️','🪖','⚖️',
  '🔮','🧙','🧛','🧝','🧟','🪄','📜',
  '👁️','🧠','🤫','🗝️','🎪',
  '🌿','🌲','🌙','⛈️','❄️',
  '🐉','🦅','🐺','🐍',
  '🎭','🎲','📖','🧭','⛓️',
  '💎','🔥','⚡'
];

const TYPE_COLORS = ['#d63031','#e74c3c','#ff6b6b','#ff7675','#ff4757','#e84393','#fd79a8','#ff6f91','#ff9ff3',
  '#e17055','#ff9f43','#ffb142','#e8b84b','#fdcb6e','#ffeaa7','#f6e58d','#6ab04c','#2ecc71','#22c38e','#00b894',
  '#55efc4','#7bed9f','#00cec9','#0abde3','#81ecec','#48dbfb','#00a8ff','#4f8cff','#0984e3','#3742fa','#6c5ce7',
  '#9c88ff','#a29bfe','#b47fff','#8e44ad','#636e72','#2d3436'
];
const AFFINITE_TYPE_PALETTE = ['#ff5a7e', '#ff4757', '#ff9544', '#f4c430', '#22c38e', '#34d399', '#7dd3fc', '#4f8cff', '#9d6fff', '#bca0ff', '#a0aec0'];

// Une fiche PNJ reste un document Firestore unique. La galerie est donc bornée
// et chaque variante est recompressée : plusieurs portraits ne doivent jamais
// faire approcher silencieusement la limite de 1 Mio du document.
const NPC_MAX_PORTRAITS = 6;
const NPC_PORTRAIT_BYTES = 36_000;
const NPC_PORTRAIT_FULL_BYTES = 55_000;

const afx = (n) => AFFINITE[Math.max(0, Math.min(4, n ?? 2))];
// Variables CSS inline pour les couleurs dynamiques d'affinité (consommées par npcs.css).
const _afVars = (af) => `--af:${af.couleur};--af-bg:${af.bg};--af-bd:${af.border}`;
const AFFINITE_TYPES_DOC_ID  = 'npc_affinite_types';
const AFFINITE_TYPES_DEFAULTS_VERSION = 1;
const AFFINITE_SEUILS_DOC_ID = 'npc_affinite_seuils';
const ORG_ICONS_DOC_ID       = 'npc_org_icons'; // { icons: { [orgName]: emoji } }

const SEUILS_KEYS    = ['hostile', 'mefiant', 'neutre', 'amical', 'allie'];

// ── État local ────────────────────────────────────────────────────────────────
let _npcs           = [];
let _affiPerso      = [];   // [{id, npcId, charId, charNom, typeId, typeLabel, note, notePublique}]
let _affiniteTypes  = [];   // [{id, label, emoji, couleur}]
let _affiniteSeuils = { ...SEUILS_DEFAULT };
// Dernier état d'affinité effectivement rendu. Firestore émet aussi nos propres
// écritures dans le listener temps réel : cette signature évite de reconstruire
// deux fois la fiche pour une seule interaction locale.
let _npcAffiRenderedSignature = '';
let _places        = [];   // [{ id, name }] — alimente l'autocomplete Lieu
let _organisations = [];   // [{ id, name }] — alimente la sélection Organisations
let _orgIcons      = {};   // { [orgName]: emoji } — émoji personnalisé par catégorie (MJ)
let _shopWeapons   = [];   // armes issues de la boutique pour l'espace combat PNJ
let _shopItems     = [];   // tous les objets boutique (armes/armures/bijoux) — équipement PNJ
let _weaponFormats = [];
let _damageTypes   = [];
let _rarities      = [];
let _relationCharacters = []; // cache characters pour retrouver les portraits côté joueur
let _playerProfiles = [];  // profils publics de la page Joueurs, utiles pour les portraits visibles côté joueur
let _activeId      = null;
let _pendingTargetNpcId = null;
let _filterSearch  = '';
let _activeOrgFilter = null;
let _listView      = 'place';  // 'org' | 'place' | 'az'
let _filterStatus  = '';     // ''=tous | 'mort' | 'disparu' | 'alive' (ni mort ni disparu)
let _filterHidden  = false;  // MJ : n'afficher que les PNJ cachés
let _filterIncomplete = false;
let _filterMine = false;
let _histEditDelta = 0;
let _npcSheetTab   = 'fiche';   // onglet actif conservé quand on change de PNJ
let _npcRelSel     = null;       // id du lien d'affinité sélectionné dans le Cercle des relations
let _npcLink       = { npcId: null, charId: null, charNom: '', typeId: null };  // sélection en cours dans le modal « Lier »
let _aftFormState = { editingId: '', emoji: EMOJI_PRESET[0], couleur: TYPE_COLORS[0], label: '' };
let _npcView = 'mj';
let _npcPreviewUid = '';
let _npcCreatePending = false;
const _npcCollapsedGroups = new Set(lsJson.get('npc:collapsed-groups', []));
let _npcCrossFilter = 'all';
let _npcCrossSearch = '';
let _npcCrossSort = 'name';
let _npcCrossOpen = '';
let _npcFeelingCharId = '';
let _npcFiltersOpen = false;
let _npcRegisterCollapsed = false;
let _npcPageScope = '';
let _npcPostureOpen = '';
// Brouillons uniquement en mémoire : un pointage commencé sur un PNJ ne doit
// jamais appliquer son montant à la fiche suivante.
const _npcEventDrafts = new Map();
const _npcEventsPending = new Set();
const _npcCompact = () => window.matchMedia('(max-width: 900px)').matches;
const _npcExpandedHistories = new Set();
let _npcSavedFlashTimer = null;
let _npcHeaderObserver = null;
let _affiniteDefaultsWritePending = false;
let _affiniteTypesSortable = null;

// « relations » reste adressable : c'est désormais la vue dépliée dans la fiche.
const NPC_ROUTE_SHEET_TABS = ['fiche', 'combat', 'sorts', 'bastion', 'relations'];
const NPC_ROUTE_ALIASES = {
  dossier: 'fiche', chronologie: 'fiche', tactique: 'combat',
};

function _npcAllowedTab(value, id = _activeId) {
  const tab = NPC_ROUTE_ALIASES[value] || value;
  if (!NPC_ROUTE_SHEET_TABS.includes(tab)) return 'fiche';
  if (tab === 'bastion') {
    if (!_npcIsPlayerView()) return isFeatureEnabled('bastion') ? tab : 'fiche';
    const npc = _npcs.find(item => item.id === id);
    return npc && _npcBastionAvailable(npc, true) ? tab : 'fiche';
  }
  return _npcIsPlayerView() && tab !== 'relations' ? 'fiche' : tab;
}

function _npcRouteSub(id = _activeId, sheetTab = _npcSheetTab) {
  if (!id) return '';
  const safeTab = _npcAllowedTab(sheetTab, id);
  return `${id}/${safeTab}`;
}

function _applyNpcRoute(sub) {
  const parts = String(sub || '').split('/').filter(Boolean);
  const id = parts[0];
  if (!id || !_npcs.some(npc => npc.id === id && (!_npcIsPlayerView() || npc.embauchable !== false))) return false;
  const requested = parts.length >= 3 ? parts[1] : (parts[1] || 'fiche');
  const sheetTab = _npcAllowedTab(requested, id);
  if (_activeId !== id) _npcCrossOpen = '';
  _activeId = id;
  _npcSheetTab = sheetTab;
  _clearNpcFilters();
  return true;
}

function _clearNpcFilters() {
  clearTimeout(_npcSearchTimer);
  _npcSearchTimer = null;
  _filterSearch = '';
  _filterStatus = '';
  _filterHidden = false;
  _filterIncomplete = false;
  _filterMine = false;
  _activeOrgFilter = null;

}

function _syncNpcRoute({ replace = false } = {}) {
  setRouteSub('npcs', _npcRouteSub(), { replace });
}
let _equipPickerState = {
  npcId: '', slot: '', q: '', sort: 'name', filtersOpen: true,
  filters: { type: '', rarity: '', stat: '', damage: '', trait: '', feature: '', availability: '' },
};

// ── Chargement ────────────────────────────────────────────────────────────────
// `npcs`, `organizations` et `shop` sont session-live (0 lecture une fois
// amorcés). `npc_affinites` est piloté entièrement par le watch plus bas
// (collection unique avec docs spéciaux types/seuils + relations PJ↔PNJ).
// `places` reste un fetch page-scoped (cache TTL 5 min). Lieux (autocomplétion
// du champ Lieu) et boutique (équipement, arme) ne servent qu'à l'édition :
// jamais lus pour un joueur (quota : `places` + `map_lieux` relus en entier à
// chaque visite hors TTL). Le catalogue n'est consulté qu'à l'ouverture du sélecteur.
async function _load() {
  const adventure = STATE.adventure?.id;
  const editor = STATE.isAdmin;
  const [npcs, places, orgs, relationCharacters, playerProfiles, rarities] = await Promise.all([
    loadCollection('npcs'),
    editor ? listPlaces().catch(() => []) : [],
    listOrganizations().catch(() => []),
    loadCollection('characters').catch(() => []),
    loadCollection('players').catch(() => []),
    editor ? loadRarities().catch(() => []) : [],
  ]);
  if (STATE.currentPage !== 'npcs' || STATE.adventure?.id !== adventure) return;
  _npcs           = npcs || [];
  _places        = (places || []).filter(p => p?.name).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  _organisations = (orgs   || []).filter(o => o?.name).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  _shopItems = [];
  _shopWeapons = [];
  _relationCharacters = relationCharacters || [];
  _playerProfiles = playerProfiles || [];
  _weaponFormats = [];
  _damageTypes = [];
  _rarities = rarities?.length ? rarities : getRarities();
}

// ── Helpers types ─────────────────────────────────────────────────────────────
const _affiniteTypeChoices  = () => [
  DEFAULT_AFFINITE_TYPE,
  ..._affiniteTypes.filter(t => t?.id && t.id !== DEFAULT_AFFINITE_TYPE.id),
];
const _getAffiniteType      = (id) => _affiniteTypeChoices().find(t => t.id === id) || null;
const _getAffiniteTypeLabel = (id, fb = '') => _getAffiniteType(id)?.label   || fb || '';
const _getAffiniteTypeColor = (id) => _getAffiniteType(id)?.couleur || TYPE_COLORS[0];
const _getAffiniteTypeEmoji = (id) => _getAffiniteType(id)?.emoji   || '✨';
const _decodeHtmlEntities = (v = '') => String(v)
  .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n) || 0))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16) || 0))
  .replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'")
  .replace(/&apos;/g, "'")
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&amp;/g, '&');
const _displayText = (v = '') => _decodeHtmlEntities(v).trim();

// ── Helpers affinité (mode groupe vs valeur) ─────────────────────────────────
// En mode "valeur", le niveau est dérivé de la valeur cumulée et des seuils.
const _niveauFromValeur = (v, s = _affiniteSeuils) => npcLevelFromScore(v, s);
const _affiniteNiveau = (n) => {
  const a = n?.affinite || {};
  return a.mode === 'valeur' ? _niveauFromValeur(a.valeur) : (a.niveau ?? 2);
};
const _affiniteMode = (n) => n?.affinite?.mode === 'valeur' ? 'valeur' : 'groupe';

const NPC_SENT_TO_LEVEL = { ennemi: 0, mefiance: 1, neutre: 2, allie: 3, lien: 4 };
const NPC_LEVEL_TO_SENT = ['ennemi', 'mefiance', 'neutre', 'allie', 'lien'];

function _npcCharacterOwnerUid(c = {}) {
  return c.uid || c.ownerUid || c.userId || c.ownerId || '';
}

function _npcMyCharacters() {
  const uid = STATE.isAdmin && _npcView === 'player'
    ? (_npcPreviewUid || _npcCharacterOwnerUid(_npcLinkableCharacters()[0]))
    : STATE.user?.uid;
  return uid ? sortCharactersForDisplay(_npcLinkableCharacters().filter(character => _npcCharacterAssignedToUid(character, uid))) : [];
}

function _npcOpinionCharacter(mine) {
  const uid = STATE.isAdmin && _npcIsPlayerView() ? _npcPreviewUid : STATE.user?.uid;
  const owned = mine.filter(c => _npcCharacterOwnerUid(c) === uid);
  return mine.find(c => c.id === _npcFeelingCharId)
    || owned.find(c => c.isDefault) || owned[0] || mine[0];
}

function _npcCharacterAssignedToUid(character, uid) {
  if (!character || !uid) return false;
  if ([character.uid, character.ownerUid, character.userId, character.ownerId].includes(uid)) return true;
  if (Array.isArray(character.controlDelegates) && character.controlDelegates.includes(uid)) return true;
  const profile = _playerProfiles.find(item => {
    const charId = item?.charId || item?.characterId || item?.persoId || item?.linkedCharId || '';
    return charId === character.id;
  });
  return !!profile && [profile.uid, profile.userId, profile.ownerUid, profile.ownerId, profile.id].includes(uid);
}

function _npcPlayerChoices() {
  const byUid = new Map();
  _npcLinkableCharacters().forEach(c => {
    const uid = _npcCharacterOwnerUid(c);
    if (!uid || byUid.has(uid)) return;
    const profile = _playerProfiles.find(p => (p.uid || p.userId || p.id) === uid);
    byUid.set(uid, profile?.pseudo || profile?.displayName || c.ownerPseudo || c.ownerName || c.joueur || 'Joueur');
  });
  return [...byUid.entries()].sort((a, b) => a[1].localeCompare(b[1], 'fr'));
}

function _npcExceptionFor(npcId, charId) {
  const npcKey = String(npcId || '').trim();
  const charKey = String(charId || '').trim();
  if (!npcKey || !charKey) return null;
  return _affiPerso.find(a =>
    String(a?.npcId || '').trim() === npcKey
    && String(a?.charId || '').trim() === charKey
  ) || null;
}

function _npcFeelingFor(npcId, character) {
  const npcKey = String(npcId || '').trim();
  if (!npcKey) return null;
  const stored = _npcExceptionFor(npcKey, character?.id);
  const feeling = npcFeeling(stored);
  if (feeling) return { ...feeling, uid:stored.feelingUid || '' };
  return (character?.relations || []).find(r => String(r?.npcId || '').trim() === npcKey) || null;
}

function _npcExceptionLevel(n, exception, { player = false } = {}) {
  if (!exception || (player && exception.secret)) return null;
  const raw = exception.niveau;
  return raw === null || raw === undefined || raw === ''
    ? null
    : Math.max(0, Math.min(4, parseInt(raw, 10)));
}

function _npcCombatUntouched(n = {}) {
  const stats = _npcBaseStats(n);
  return Math.max(1, parseInt(n.niveau, 10) || 1) === 1
    && NPC_STATS.every(s => Number(stats[s.key] ?? 10) === 10)
    && !Object.keys(n.equipement || {}).length
    && !_npcSpellList(n).length;
}

function _npcMissing(n = {}) {
  const items = [];
  if (!(n.description || '').trim()) items.push('Description');
  if (!(n.lieu || '').trim() && !(n.organisations || []).filter(Boolean).length) items.push('Lieu ou organisation');
  if (_npcCombatUntouched(n)) items.push('Combat');
  return items;
}

function _npcIsPlayerView() {
  return !STATE.isAdmin || _npcView === 'player';
}

function _npcFlashSaved() {
  const el = document.getElementById('npc-rd-saved');
  if (!el) return;
  el.classList.add('is-on');
  clearTimeout(_npcSavedFlashTimer);
  _npcSavedFlashTimer = setTimeout(() => el.classList.remove('is-on'), 1500);
}

function _npcAffiUiSignature() {
  const links = _affiPerso.map(link => [
    link.id || '', link.npcId || '', link.charId || '', link.niveau ?? null,
    !!link.secret, link.typeId || '', link.typeLabel || '',
    link.notePublique || '', link.note || '', link.feelingSent || '',
    link.feelingSentiment || '', link.feelingNote || '', link.feelingUid || '',
  ]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  const types = _affiniteTypes.map(type => [
    type.id || '', type.label || '', type.emoji || '', type.couleur || '', Number(type.order) || 0,
  ]);
  const thresholds = SEUILS_KEYS.map(key => [key, Number(_affiniteSeuils[key]) || 0]);
  const icons = Object.entries(_orgIcons || {}).sort(([a], [b]) => a.localeCompare(b, 'fr'));
  return JSON.stringify({ links, types, thresholds, icons });
}

function _bindNpcStickyIdentity() {
  _npcHeaderObserver?.disconnect();
  const header = document.querySelector('.npc-rd-sheethead .npc-rd-name');
  const tabs = document.querySelector('.npc-rd-tabs');
  const detail = document.getElementById('npc-detail-panel');
  if (!detail || !header || !tabs || typeof IntersectionObserver !== 'function') return;
  // Le nom revient dans la barre dès qu’il passe sous les onglets.
  _npcHeaderObserver = new IntersectionObserver(([entry]) => {
    tabs.classList.toggle('is-condensed', !entry.isIntersecting && entry.boundingClientRect.top < tabs.getBoundingClientRect().bottom);
  }, { root: detail, rootMargin: '-52px 0px 0px' });
  _npcHeaderObserver.observe(header);
}

function _npcHighlight(text = '') {
  const safe = _esc(text);
  const q = (_filterSearch || '').trim();
  if (!q) return safe;
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return safe.replace(new RegExp(`(${escaped})`, 'ig'), '<mark>$1</mark>');
}

// ── Montant des événements de relation ──────────────────────────────────────
const _FIXED_EVENT_DELTAS = [-2, -1, 1, 2];
const _formatRelationDelta = value => Number(value) > 0 ? `+${Number(value)}` : String(Number(value) || 0);

function _relationDeltaButtonsHtml() {
  const customActive = !_FIXED_EVENT_DELTAS.includes(_histEditDelta);
  const customValue = customActive ? _histEditDelta : 0;
  const fixedButton = value => `<button type="button" class="${_histEditDelta === value ? 'is-on ' : ''}${value > 0 ? 'is-pos' : 'is-neg'}" data-action="npcEventDelta" data-value="${value}">${_formatRelationDelta(value)}</button>`;
  return `${fixedButton(-2)}${fixedButton(-1)}<button type="button" class="npc-rd-event-delta-custom${customActive ? ' is-on' : ''}${customValue > 0 ? ' is-pos' : customValue < 0 ? ' is-neg' : ''}" data-action="npcEventDeltaCustom" data-custom-delta title="Définir un montant libre" aria-label="Définir un montant libre de points">${_formatRelationDelta(customValue)}</button>${fixedButton(1)}${fixedButton(2)}`;
}

function _syncRelationDeltaButtons() {
  const draft = _npcEventDrafts.get(_activeId);
  if (draft) draft.delta = _histEditDelta;
  document.querySelectorAll('.npc-rd-event-deltas [data-value]').forEach(button => {
    button.classList.toggle('is-on', Number(button.dataset.value) === _histEditDelta);
  });
  const custom = document.querySelector('.npc-rd-event-deltas [data-custom-delta]');
  if (!custom) return;
  const customActive = !_FIXED_EVENT_DELTAS.includes(_histEditDelta);
  const customValue = customActive ? _histEditDelta : 0;
  custom.textContent = _formatRelationDelta(customValue);
  custom.classList.toggle('is-on', customActive);
  custom.classList.toggle('is-neg', customValue < 0);
  custom.classList.toggle('is-pos', customValue > 0);
}

// Persiste { affinite } sur un PNJ + met à jour le cache local + UI.
async function _persistAffinite(npcId, affinite, msg, { close = true } = {}) {
  if (!await trySave('npcs', npcId, { affinite })) return;
  const idx = _npcs.findIndex(x => x.id === npcId);
  if (idx >= 0) _npcs[idx] = { ..._npcs[idx], affinite };
  if (close) closeModal();
  showNotif(msg, 'success');
  _refreshActivePanel();
  _refreshList();
}

// En mode 'valeur', applique un changement de valeur cumulée et recalcule le niveau.
// `deltaChange` = différence à appliquer (suppression: -delta, édition: nouv-anc).
function _withValeurDelta(n, baseAffinite, deltaChange) {
  if (_affiniteMode(n) !== 'valeur' || !deltaChange) return baseAffinite;
  const valeur = (Number(n.affinite?.valeur) || 0) + deltaChange;
  return { ...baseAffinite, valeur, niveau: _niveauFromValeur(valeur) };
}

// ── Rendu principal ───────────────────────────────────────────────────────────
export async function renderNpcs() {
  const content = document.getElementById('main-content');
  const adventure = STATE.adventure?.id;
  const scope = [adventure, STATE.user?.uid, STATE.isAdmin].join(':');
  // Pas de loader propre ici : la navigation affiche déjà le splash pleine page
  // (cf. _renderLoading dans navigation.js). En ajouter un second = flash splash→
  // spinner disgracieux. Le splash reste visible pendant _load, puis _renderPage.
  await _load();
  if (STATE.currentPage !== 'npcs' || scope !== [STATE.adventure?.id, STATE.user?.uid, STATE.isAdmin].join(':')) return;
  // Le module est conservé entre deux campagnes. Ne jamais rendre les brouillons,
  // filtres ou exceptions de la précédente pendant l'arrivée du premier instantané.
  if (_npcPageScope !== scope) {
    _npcPageScope = scope;
    _activeId = null;
    _npcSheetTab = 'fiche';
    _npcView = 'mj';
    _npcPreviewUid = _npcCrossOpen = _npcCrossSearch = _npcPostureOpen = '';
    _npcCrossFilter = 'all';
    _npcCrossSort = 'name';
    _npcEventDrafts.clear();
    _histEditDelta = 0;
    _npcExpandedHistories.clear();
    _affiPerso = [];
    _affiniteTypes = [];
    _affiniteSeuils = { ...SEUILS_DEFAULT };
    _orgIcons = {};
    _clearNpcFilters();
  }
  _npcView = STATE.isAdmin ? (_npcView === 'player' ? 'player' : 'mj') : 'player';
  if (STATE.isAdmin && !_npcPreviewUid) _npcPreviewUid = STATE.user?.uid || '';
  _npcFeelingCharId = '';
  const target = consumeTargetEntity('npc');
  const targetId = target?.id || '';
  _pendingTargetNpcId = target?.id || _pendingTargetNpcId;
  if (_pendingTargetNpcId && _npcs.some(n => n.id === _pendingTargetNpcId)) {
    _activeId = _pendingTargetNpcId;
    _clearNpcFilters();
    _pendingTargetNpcId = null;
  }
  if (!targetId) _applyNpcRoute(getRouteSub('npcs'));
  if (!_npcs.some(npc => npc.id === _activeId && (!_npcIsPlayerView() || npc.embauchable !== false))) {
    _activeId = _getFiltered()[0]?.id || null;
  }
  _syncNpcRoute({ replace: true });
  _renderPage(content);
  let renderedNpcs = _npcs;
  _npcAffiRenderedSignature = _npcAffiUiSignature();
  _bindCharPickOutside();

  // ── Abonnements temps réel ─────────────────────────────────────────────
  // Pour `npcs` (session-live) le watch ne refait aucune lecture facturée.
  // Pour `npc_affinites` (page-scoped), le watch sert aussi de fetch initial
  // → pas de double-read.
  watchPageCollection('npcs-list', 'npcs', 'npcs', data => {
    // Collection session-live : le premier rappel (synchrone ou presque) renvoie
    // le cache qu'on vient d'afficher → ne pas reconstruire liste + fiche
    // (~2 Mo, ~60 ms) pour rien. Uniquement ce premier rappel : un cache patché
    // en place garderait la même référence lors des vraies mises à jour.
    const firstEcho = data === renderedNpcs && data === _npcs && !_pendingTargetNpcId;
    renderedNpcs = null;
    if (firstEcho) return;
    _npcs = data;
    if (_pendingTargetNpcId && _npcs.some(n => n.id === _pendingTargetNpcId)) {
      _activeId = _pendingTargetNpcId;
      _clearNpcFilters();
      _pendingTargetNpcId = null;
      _syncNpcRoute({ replace: true });
    }
    _refreshList({ keepScroll: true });
    _refreshActivePanel();
  });

  // Une seule subscription pour la collection npc_affinites : on y range
  // les relations PNJ↔joueur + les 2 docs spéciaux (types, seuils).
  watchPageCollection('npcs-affi', 'npc_affinites', 'npcs', data => {
    _affiPerso = data.filter(a => a.id !== AFFINITE_TYPES_DOC_ID && a.id !== AFFINITE_SEUILS_DOC_ID && a.id !== ORG_ICONS_DOC_ID);
    const typesDoc  = data.find(a => a.id === AFFINITE_TYPES_DOC_ID);
    const seuilsDoc = data.find(a => a.id === AFFINITE_SEUILS_DOC_ID);
    _orgIcons = data.find(a => a.id === ORG_ICONS_DOC_ID)?.icons || {};
    const storedTypes = Array.isArray(typesDoc?.types) ? typesDoc.types.map(type => ({ ...type })) : null;
    const needsDefaultMigration = !!typesDoc
      && Number(typesDoc.defaultsVersion || 0) < AFFINITE_TYPES_DEFAULTS_VERSION;
    if (needsDefaultMigration) {
      // Migration unique des aventures qui avaient déjà leur propre catalogue :
      // on ajoute seulement les libellés manquants. Le marqueur de version évite
      // qu'un type supprimé volontairement ne revienne ensuite.
      const merged = [...(storedTypes || [])];
      const labels = new Set(merged.map(type => _norm(type.label || '')));
      _defaultAffiniteTypes().forEach(type => {
        if (!labels.has(_norm(type.label))) merged.push(type);
      });
      _affiniteTypes = _sortAffiniteTypes(merged);
      if (STATE.isAdmin && !_affiniteDefaultsWritePending) {
        _affiniteDefaultsWritePending = true;
        saveDoc('npc_affinites', AFFINITE_TYPES_DOC_ID, {
          types: _affiniteTypes,
          defaultsVersion: AFFINITE_TYPES_DEFAULTS_VERSION,
        }).catch(error => console.error('[npcs] initialisation des types de relation', error))
          .finally(() => { _affiniteDefaultsWritePending = false; });
      }
    } else {
      // Document absent = première utilisation. Un document versionné avec un
      // tableau vide signifie au contraire que le MJ a tout supprimé.
      _affiniteTypes = _sortAffiniteTypes(storedTypes ?? _defaultAffiniteTypes());
    }
    _affiniteSeuils = { ...SEUILS_DEFAULT, ...(seuilsDoc || {}) };
    // Un premier événement local peut arriver avant la résolution d'addToCol.
    // L'éditeur de la même ligne a déjà sa mise à jour ciblée après la création.
    const awaitingLink = _creatingNpcLinks.size && _affiPerso.some(a =>
      a.npcId === _activeId && _creatingNpcLinks.has(_npcWriteKey(a.npcId, a.charId)));
    if (!awaitingLink) _refreshNpcAffiUi({ list: true });
  });
}

function _renderPage(content) {
  const filtered = _getFiltered();
  const selected = _npcs.find(n => n.id === _activeId) || null;
  const active   = (_npcIsPlayerView() && selected?.embauchable === false ? null : selected) || filtered[0] || null;
  if (active?.id !== _activeId) {
    _activeId = active?.id || null;
    _syncNpcRoute({ replace:true });
  }

  _rememberNpc(active);
  content.innerHTML = _renderNpcsShell(filtered, active);
  _bindNpcListScroll();
  _scheduleNpcListScrollHint();
  _bindNpcRegister();
  _bindNpcStickyIdentity();
  if (_npcSheetTab === 'relations') _revealNpcRelations();
}

function _rememberNpc(npc) {
  if (!npc || (_npcIsPlayerView() && npc.embauchable === false)) return;
  const first = getRecentNavigation()[0];
  if (first?.type !== 'npc' || first.id !== npc.id) {
    recordRecentNavigation({ type:'npc', id:npc.id, title:npc.nom || npc.name || '' });
  }
}

function _renderNpcRecents() {
  // L’historique est propre au compte et à l’aventure. Ne réutiliser ni son ancien
  // libellé, ni une entrée supprimée ou masquée entre-temps.
  const allowed = new Map(_npcs.filter(n => n.id !== _activeId && (!_npcIsPlayerView() || n.embauchable !== false))
    .map(n => [n.id, n]));
  const recent = getRecentNavigation().filter(item => item?.type === 'npc' && allowed.has(item.id)).slice(0, 3);
  if (!recent.length) return '';
  return _npcUiIcon('clock') + recent.map(({ id }) => {
    const n = allowed.get(id);
    return `<button type="button" data-action="npcRecent" data-id="${_esc(id)}" title="${_esc(n.nom || 'Sans nom')}" aria-label="Revenir à ${_esc(n.nom || 'Sans nom')}">${n.imageUrl ? `<img src="${_esc(n.imageUrl)}" alt="">` : _esc((n.nom || '?')[0].toUpperCase())}</button>`;
  }).join('');
}

function _renderNpcsShell(filtered, active) {
  const playerChoices = STATE.isAdmin && _npcView === 'player' ? _npcPlayerChoices() : [];
  if (playerChoices.length && !playerChoices.some(([uid]) => uid === _npcPreviewUid)) _npcPreviewUid = playerChoices[0][0];
  const playerMode = _npcIsPlayerView();
  const preview = STATE.isAdmin && playerMode;
  return `
  <div class="npc-rd-page${playerMode ? ' is-player' : ''}${_npcRegisterCollapsed ? ' is-collapsed' : ''}" data-managed-focus>
    <span id="npc-rd-saved" class="npc-rd-saved" role="status">Enregistré</span>
    ${preview ? `<div class="npc-rd-preview">
      ${_npcUiIcon('eye')}<span>Aperçu joueur</span>
      ${playerChoices.length ? `<select class="npc-rd-player-select" aria-label="Joueur prévisualisé" data-change="npcSetPreviewPlayer">
        ${playerChoices.map(([uid, name]) => `<option value="${_esc(uid)}" ${uid === _npcPreviewUid ? 'selected' : ''}>${_esc(name)}</option>`).join('')}
      </select>` : ''}
      <button type="button" class="npc-rd-topbtn" data-action="npcSetView" data-view="mj">Retour MJ</button>
    </div>` : ''}
    <div class="npc-rd-workspace">
      <button type="button" class="npc-rd-register-btn" data-action="npcRegister" aria-controls="npc-register" aria-expanded="false" aria-label="Ouvrir le registre" title="Ouvrir le registre (/)">${_npcUiIcon('panel')}<span>Registre</span></button>
      <aside class="npc-rd-roster" id="npc-register" aria-label="Registre des PNJ">
        <div class="npc-rd-roster-title"><b>Registre</b><span aria-live="polite"><span data-npc-count>${filtered.length}</span> PNJ</span>
          <button type="button" data-action="npcRegister" title="Replier le registre" aria-label="Replier le registre">${_npcUiIcon('panel')}</button>
        </div>
        <div class="npc-rd-query">
          <label class="npc-rd-search">${_npcUiIcon('search')}<input data-no-persist-view id="npc-search" type="search" aria-label="Rechercher un PNJ" placeholder="Nom, rôle, lieu…" value="${_esc(_filterSearch)}" data-input="_npcSearch" aria-keyshortcuts="/"></label>
          <button type="button" class="npc-rd-filter-btn" title="Filtres du registre" aria-label="Filtres du registre" aria-expanded="${_npcFiltersOpen}" aria-controls="npc-filters" data-action="npcToggleFilters">${_npcUiIcon('filter')}</button>
        </div>
        <div id="npc-filters" ${_npcFiltersOpen ? '' : 'hidden'}>
          <select aria-label="Organisation" data-change="npcSetOrgFilter">
            <option value="">Toutes les organisations</option>
            ${_npcKnownOrganizations().map(org => `<option value="${_esc(org)}" ${org === _activeOrgFilter ? 'selected' : ''}>${_esc(org)}</option>`).join('')}
          </select>
          <div id="npc-statuses"></div>
        </div>
        <div class="npc-rd-roster-nav">
          <label class="npc-rd-grouping">
            <select aria-label="Regrouper" data-change="npcSetGroupBy">
              <option value="place" ${_listView === 'place' ? 'selected' : ''}>Par lieu</option>
              <option value="org" ${_listView === 'org' ? 'selected' : ''}>Par organisation</option>
              <option value="az" ${_listView === 'az' ? 'selected' : ''}>A → Z</option>
            </select>
          </label>
          <div class="npc-rd-recents" role="group" aria-label="PNJ récents" title="PNJ récents">${_renderNpcRecents()}</div>
        </div>
        <div id="npc-list-shell" class="npc-rd-list-shell">
          <div id="npc-list-items" class="npc-rd-list">${_buildListHtml(filtered)}</div>
        </div>
        ${playerMode ? '' : `<footer class="npc-rd-roster-foot"><button type="button" class="npc-rd-new" data-action="npcCreate" title="Nouveau PNJ (N)" aria-keyshortcuts="N">${_npcUiIcon('plus')} Nouveau PNJ</button></footer>`}
      </aside>
      <main id="npc-detail-panel" class="npc-rd-detail">
        ${active ? _renderFiche(active) : _renderEmpty()}
      </main>
    </div>
    ${playerMode ? '' : `<datalist id="npc-rd-places">${_places.map(p => `<option value="${_esc(p.name)}"></option>`).join('')}</datalist>
    <datalist id="npc-rd-orgs">${_npcKnownOrganizations().map(o => `<option value="${_esc(o)}"></option>`).join('')}</datalist>`}
  </div>`;
}

function _npcKnownOrganizations() {
  const names = new Set(_organisations.map(o => o.name).filter(Boolean));
  _npcs.filter(n => !_npcIsPlayerView() || n.embauchable !== false)
    .forEach(n => (n.organisations || []).forEach(o => o && names.add(o)));
  return [...names].sort((a, b) => a.localeCompare(b, 'fr'));
}

function _renderNavItem(n, persona) {
  const active = n.id === _activeId;
  const playerView = _npcIsPlayerView();
  const sent = persona ? _npcFeelingFor(n.id, persona)?.sent : '';
  const feeling = AFFINITE[NPC_SENT_TO_LEVEL[sent]];
  const rolePlace = [n.role, _listView !== 'place' && n.lieu].filter(Boolean).join(' · ');
  const initial = _esc((n.nom || '?')[0].toUpperCase());
  return `<button type="button" class="npc-rd-row${active ? ' is-active' : ''}${n.statut === 'mort' ? ' is-dead' : ''}" aria-current="${active ? 'true' : 'false'}" data-action="selectNpc" data-id="${_esc(n.id)}" data-nav-page="npcs" data-nav-sub="${_esc(_npcRouteSub(n.id))}">
    <span class="npc-rd-row-avatar">${n.imageUrl ? `<img loading="lazy" decoding="async" src="${_esc(n.imageUrl)}" alt="">` : initial}${n.statut === 'mort' ? '<i>☠</i>' : n.statut === 'disparu' ? '<i>?</i>' : ''}</span>
    <span class="npc-rd-row-copy"><b>${_npcHighlight(n.nom || 'Sans nom')}${n.isNew ? '<em>nouveau</em>' : ''}</b><small>${_npcHighlight(rolePlace || (n.role ? '' : n.lieu) || 'Rôle non renseigné')}</small></span>
    ${STATE.isAdmin && _npcView === 'mj' && n.embauchable === false ? `<span class="npc-rd-hidden" title="Caché des joueurs">${_npcUiIcon('eyeOff')}</span>` : ''}
    ${playerView && feeling ? `<span class="npc-rd-row-aff" style="--posture:${_esc(feeling.couleur)}" title="${_esc(persona.nom || 'Mon personnage')} : ${_esc(feeling.label)}"></span>` : ''}
  </button>`;
}

// ══ Fiche PNJ — composants ════════════════════════════════════════════════════

function _npcBastionAvailable(n, playerView) {
  return isFeatureEnabled('bastion') && (!playerView || (
    n.recrutable !== false && _affiniteNiveau(n) >= 3 && !!(n.activites?.length || n.passif || n.salaireSuggere)
  ));
}

function _renderBastionProfil(n) {
  const adm = !_npcIsPlayerView();
  const recrutable = n.recrutable !== false;
  const niv = _affiniteNiveau(n);
  const canRecruit = niv >= 4;
  const actSet = new Set(n.activites || []);
  if (adm) {
    const visibility = !recrutable
      ? 'Masqué des joueurs · recrutement désactivé.'
      : niv < 3
        ? 'Masqué des joueurs · visible à partir d’Amical.'
        : 'Visible des joueurs · recrutable une fois Allié.';
    return `<section class="npc-rd-bastion${recrutable ? '' : ' is-off'}">
      <header class="npc-rd-bastion-head"><div><h2>${_npcUiIcon('bastion')} Bastion</h2><p>Profil de recrutement</p></div><button type="button" class="npc-rd-bastion-toggle${recrutable ? ' is-on' : ''}" data-action="npcToggleRecrutable" data-id="${_esc(n.id)}" aria-pressed="${recrutable}" title="Autoriser ou non le recrutement de ce PNJ"><i></i><span>${recrutable ? 'Recrutable' : 'Non recrutable'}</span></button></header>
      <div class="npc-rd-bastion-activities" aria-label="Activités du Bastion">${NPC_ACTIVITES.map(([slug, label]) => `<button type="button" class="${actSet.has(slug) ? 'is-on' : ''}" data-action="npcToggleActivite" data-id="${_esc(n.id)}" data-slug="${_esc(slug)}">${_esc(label)}</button>`).join('')}</div>
      <div class="npc-rd-bastion-fields"><label><span>Passif d’employé</span><input type="text" class="npc-inline" data-change="npcInlineSave" data-npc-id="${_esc(n.id)}" data-field="passif" value="${_esc(n.passif || '')}" placeholder="Réparations d’armes gratuites pour le groupe"></label><label class="npc-rd-bastion-salary"><span>Salaire</span><span><input type="number" min="0" class="npc-inline" data-change="npcInlineSave" data-npc-id="${_esc(n.id)}" data-field="salaireSuggere" value="${parseInt(n.salaireSuggere, 10) || ''}" placeholder="0"><small>or / sem.</small></span></label></div>
      <footer>${visibility}</footer>
    </section>`;
  }
  const activites = [...actSet].map(_actLabel);
  return `<section class="npc-rd-bastion is-readonly"><header class="npc-rd-bastion-head"><div><h2>${_npcUiIcon('bastion')} Bastion</h2><p>Profil de recrutement</p></div><span class="npc-rd-bastion-state${canRecruit ? ' is-on' : ''}">${canRecruit ? 'Recrutable' : 'Bientôt recrutable'}</span></header>${activites.length ? `<div class="npc-rd-bastion-activities">${activites.map(label => `<span class="is-on">${_esc(label)}</span>`).join('')}</div>` : ''}<div class="npc-rd-bastion-fields">${n.passif ? `<div><span>Passif d’employé</span><p>${_esc(n.passif)}</p></div>` : ''}${n.salaireSuggere ? `<div class="npc-rd-bastion-salary"><span>Salaire</span><b>${parseInt(n.salaireSuggere, 10) || 0} <small>or / sem.</small></b></div>` : ''}</div><footer>${canRecruit ? 'Ce PNJ peut rejoindre le Bastion.' : 'Recrutable une fois Allié.'}</footer></section>`;
}

function _renderFiche(n) {
  const playerView = _npcIsPlayerView();
  _npcSheetTab = _npcAllowedTab(_npcSheetTab);
  const af = afx(_affiniteNiveau(n));
  if (!playerView && _npcSheetTab === 'sorts') {
    n.deck_sorts = _npcSpellList(n).map(spell => spell && typeof spell === 'object' && typeof spell.actif !== 'boolean'
      ? { ...spell, actif: true }
      : spell);
    n.__spellCol = 'npcs';
    setNpcSpellHost(n, () => _refreshActivePanel());
  } else clearSpellHost();

  let body;
  if (_npcSheetTab === 'bastion') {
    body = _renderBastionProfil(n);
  } else if (!playerView && _npcSheetTab === 'combat') {
    body = _renderNpcCombatRedesign(n);
  } else if (!playerView && _npcSheetTab === 'sorts') {
    body = _renderNpcSpellsRedesign(n);
  } else {
    body = playerView ? _renderNpcPlayerSheet(n) : _renderNpcDossierRedesign(n);
  }
  return `<article class="npc-rd-sheet npc-sheet cs-v3" data-npc-id="${_esc(n.id)}" data-section="${_npcSheetTab}" style="${_afVars(af)}">
    ${_renderNpcRedesignHeader(n, playerView)}
    ${_renderNpcRedesignTabs(n, playerView)}
    <div class="npc-rd-body">${body}</div>
  </article>`;
}

function _renderNpcRedesignHeader(n, playerView) {
  const orgs = (n.organisations || []).filter(Boolean);
  const initial = _esc((n.nom || '?')[0].toUpperCase());
  const portrait = n.imageUrl ? `<img src="${_esc(n.imageUrl)}" alt="">` : `<span>${initial}</span>`;
  const portraitNode = n.imageUrl
    ? `<button type="button" class="npc-rd-portrait" data-action="npcViewPhoto" data-id="${_esc(n.id)}" title="Voir le portrait">${portrait}</button>`
    : playerView
      ? `<div class="npc-rd-portrait is-empty" aria-hidden="true">${portrait}</div>`
      : `<button type="button" class="npc-rd-portrait is-empty" data-action="npcSetPhoto" data-id="${_esc(n.id)}" title="Choisir un portrait">${_npcUiIcon('plus')}<span>Ajouter un portrait</span></button>`;
  const portraits = playerView ? [] : _npcPortraitEntries(n);
  const active = portraits.length > 1 ? _npcActivePortrait(n) : null;
  const portraitBlock = `<div class="npc-rd-portrait-wrap${n.imageUrl ? '' : ' is-placeholder'}">
    <div class="npc-rd-frame">${portraitNode}
      ${playerView || !n.imageUrl ? '' : `<button type="button" class="npc-rd-portrait-manage theme-night" data-action="npcSetPhoto" data-id="${_esc(n.id)}" title="Gérer les portraits" aria-label="Gérer les portraits de ${_esc(n.nom || 'ce PNJ')}">${_npcUiIcon('edit')} Portraits</button>`}
    </div>
    ${active ? `<div class="npc-rd-variants" role="group" aria-label="Portrait actif sur la fiche et la table">
      ${portraits.map((p, index) => `<button type="button" data-action="npcSelectPortrait" data-id="${_esc(n.id)}" data-portrait-id="${_esc(p.id)}" aria-pressed="${active.id === p.id}" title="Utiliser le portrait ${index + 1} sur la fiche et la table" aria-label="Activer le portrait ${index + 1}"><img src="${_esc(p.imageUrl)}" alt=""></button>`).join('')}
    </div>` : ''}
  </div>`;
  const id = _esc(n.id);
  const hidden = n.embauchable === false;
  const level = Math.max(1, parseInt(n.niveau, 10) || 1);
  const states = [['', 'En vie'], ['mort', 'Mort'], ['disparu', 'Disparu']];
  const status = states.find(([key]) => key === n.statut) || states[0];
  const orgLabel = `${_npcUiIcon('users')}<span>${_esc(orgs.join(' · ') || 'Organisation')}</span>`;
  const actions = playerView ? '' : `<div class="npc-rd-head-actions">
    <button type="button" class="npc-rd-visible${hidden ? ' is-hidden' : ''}" data-action="npcToggleEmbauchable" data-id="${id}" aria-label="${hidden ? 'Montrer aux joueurs' : 'Cacher aux joueurs'}" title="${hidden ? 'Montrer aux joueurs' : 'Cacher aux joueurs'}">${_npcUiIcon(hidden ? 'eyeOff' : 'eye')}<span>${hidden ? 'Masqué' : 'Visible'}<span> aux joueurs</span></span></button>
    <details data-transient-menu class="npc-rd-pop npc-rd-more">
      <summary aria-label="Options du PNJ" title="Options du PNJ">${_npcUiIcon('more')}</summary>
      <div>
        <button type="button" data-action="npcSetView" data-view="player">${_npcUiIcon('eye')} Aperçu joueur</button>
        <button type="button" data-action="npcSetPhoto" data-id="${id}">${_npcUiIcon('role')} Gérer les portraits</button>
        <button type="button" data-action="openAffiniteTypesManager">${_npcUiIcon('tag')} Types de relation</button>
        <button type="button" data-action="_openMjStatsView">${_npcUiIcon('chart')} Statistiques rapides</button>
        <button type="button" class="npc-rd-delete" data-action="deleteNpc" data-id="${id}">${_npcUiIcon('trash')} Supprimer ce PNJ</button>
      </div>
    </details>
  </div>`;
  const name = _esc(n.nom || '');
  return `<header class="npc-rd-sheethead${(n.nom || '').length > 26 ? ' has-long-name' : ''}">
    ${portraitBlock}
    <div class="npc-rd-identity">
      <div class="npc-rd-nameline">
        ${playerView ? `<h1 class="npc-rd-name">${name || 'PNJ'}</h1>` : `<label class="npc-rd-editname">
          <textarea rows="1" data-no-auto-grow class="npc-inline npc-rd-name" data-change="npcInlineSave" data-npc-id="${id}" data-field="nom" aria-label="Nom du PNJ" placeholder="Nom du PNJ">${name}</textarea>
          ${_npcUiIcon('edit')}
        </label>`}
        ${actions}
      </div>
      ${playerView
        ? (n.role ? `<span class="npc-rd-role">${_esc(n.role)}</span>` : '')
        : `<textarea rows="1" data-no-auto-grow class="npc-inline npc-rd-role" data-change="npcInlineSave" data-npc-id="${id}" data-field="role" placeholder="Métier ou rôle" aria-label="Métier ou rôle">${_esc(n.role || '')}</textarea>`}
      <div class="npc-rd-meta">
        ${playerView
          ? `${n.lieu ? `<span class="npc-rd-field">${_npcUiIcon('pin')}${_esc(n.lieu)}</span>` : ''}${orgs.length ? `<span class="npc-rd-field">${orgLabel}</span>` : ''}`
          : `<label class="npc-rd-field">${_npcUiIcon('pin')}<span class="npc-rd-place">
            <span aria-hidden="true">${_esc(n.lieu || 'Lieu')}</span>
            <input class="npc-inline" list="npc-rd-places" data-change="npcInlineSave" data-npc-id="${id}" data-field="lieu" value="${_esc(n.lieu || '')}" placeholder="Lieu" aria-label="Lieu">
          </span></label>
          <details data-transient-menu class="npc-rd-pop npc-rd-organizations">
            <summary title="Modifier les organisations">${orgLabel}</summary>
            <div>
              ${orgs.map(o => `<button type="button" data-action="npcRemoveOrg" data-id="${id}" data-org="${_esc(o)}" aria-label="Retirer de ${_esc(o)}">${_esc(o)} ${_npcUiIcon('close')}</button>`).join('')}
              <input class="npc-inline" list="npc-rd-orgs" data-change="npcAddOrg" data-id="${id}" placeholder="Ajouter une organisation" aria-label="Ajouter une organisation">
            </div>
          </details>`}
      </div>
      <div class="npc-rd-statusline">
        ${playerView ? `<span class="npc-rd-status" data-status="${status[0]}">${status[1]}</span>` : `<details data-transient-menu class="npc-rd-pop npc-rd-status" data-status="${status[0]}">
          <summary title="Changer le statut">${status[1]}${_npcUiIcon('chev')}</summary>
          <div>${states.map(([key, label]) => `<button type="button" data-action="npcSetStatut" data-id="${id}" data-statut="${key}" aria-pressed="${key === status[0]}">${label}</button>`).join('')}</div>
        </details>`}
        <span aria-hidden="true">·</span>
        ${playerView ? `<span>Niv. <b>${level}</b></span>` : `<button type="button" class="npc-rd-level" data-action="npcEditLevel" data-id="${id}" title="Modifier le niveau">Niv. <b>${level}</b></button>`}
      </div>
    </div>
  </header>`;
}

function _renderNpcRedesignTabs(n, playerView) {
  const tabs = [['fiche', 'file', 'Fiche']];
  if (!playerView) tabs.push(['combat', 'swords', 'Combat'], ['sorts', 'sparkles', 'Sorts']);
  if (_npcBastionAvailable(n, playerView)) tabs.push(['bastion', 'bastion', 'Bastion']);
  const selected = _npcSheetTab === 'relations' ? 'fiche' : _npcSheetTab;
  return `<header class="npc-rd-tabs">
    <nav aria-label="Sections de la fiche">
      ${tabs.map(([id, icon, label], idx) => `<button type="button" aria-current="${selected === id ? 'page' : 'false'}" class="${selected === id ? 'is-on' : ''}" data-action="npcSetTab" data-tab="${id}" data-nav-page="npcs" data-nav-sub="${_esc(_npcRouteSub(n.id, id))}" title="${label} (${idx + 1})">${_npcUiIcon(icon)}${label}</button>`).join('')}
    </nav>
    <span class="npc-rd-tab-identity" title="${_esc(n.nom || 'PNJ')}">${n.imageUrl ? `<img src="${_esc(n.imageUrl)}" alt="">` : ''}<b>${_esc(n.nom || 'PNJ')}</b></span>
  </header>`;
}

function _renderNpcDossierRedesign(n) {
  const note = (field, title, icon, placeholder) => `<section class="npc-rd-note${field === 'noteMJ' ? ' is-private' : ''}">
    <h2><label for="npc-rd-${field}">${_npcUiIcon(icon)}${title}${_npcUiIcon('edit')}</label></h2>
    <textarea rows="2" data-no-auto-grow aria-label="${title}" id="npc-rd-${field}" class="npc-inline npc-rd-textarea" data-change="npcInlineSave" data-npc-id="${_esc(n.id)}" data-field="${field}" placeholder="${placeholder}">${_esc(n[field] || '')}</textarea>
  </section>`;
  return `<div class="npc-rd-dual">
      ${note('description', 'Description publique', 'eye', 'Ajouter une description pour les joueurs…')}
      ${note('noteMJ', 'Notes MJ', 'lock', 'Ajouter une note privée…')}
    </div>
    ${_renderNpcPosture(n)}
    ${_renderNpcCrossRelations(n, true)}`;
}

function _renderNpcEventList(n, admin) {
  const full = Array.isArray(n.affinite?.historique) ? n.affinite.historique : [];
  const expanded = _npcExpandedHistories.has(n.id);
  const recent = (expanded ? full : full.slice(-4)).slice().reverse();
  if (!recent.length) return admin ? '<p class="npc-rd-event-empty">Aucun événement pour l’instant.</p>' : '';
  return `<div class="npc-rd-event-list" aria-label="Historique des événements">${recent.map((entry, i) => {
    const index = full.length - i - 1;
    const delta = Number(entry.delta) || 0;
    const signed = `npc-rd-delta${delta < 0 ? ' is-neg' : delta > 0 ? ' is-pos' : ''}`;
    const title = _esc(entry.texte || entry.text || '');
    const date = `<time>${_esc(entry.date || 'Sans date')}</time>`;
    const edit = `data-action="editHistoriqueEntry" data-npc-id="${_esc(n.id)}" data-idx="${index}"`;
    return `<div>${_npcUiIcon('calendar')}
      ${admin ? `<button type="button" class="npc-rd-event-edit npc-rd-event-date" ${edit} data-focus="date" title="Modifier la date">${date}</button>
      <button type="button" class="npc-rd-event-edit ${signed}" ${edit} data-focus="delta" title="Modifier les points">${_formatRelationDelta(delta)}</button>
      <button type="button" class="npc-rd-event-edit npc-rd-event-text" ${edit} data-focus="text" title="Modifier l’événement">${title}</button>
      <button type="button" class="npc-rd-event-pencil" data-action="npcEditEventText" title="Modifier l’événement" aria-label="Modifier l’événement">${_npcUiIcon('edit')}</button>
      <button type="button" class="npc-rd-event-delete" data-action="npcDeleteRelationEvent" data-id="${_esc(n.id)}" data-index="${index}" title="Supprimer cet événement" aria-label="Supprimer cet événement">${_npcUiIcon('trash')}</button>`
      : `${date}<span class="${signed}">${_formatRelationDelta(delta)}</span><span class="npc-rd-event-text">${title}</span>`}
    </div>`;
  }).join('')}</div>
  ${full.length > 4 ? `<button type="button" class="npc-rd-history-more" data-action="npcToggleRelationHistory" data-id="${_esc(n.id)}">${expanded ? 'Réduire' : `Tout afficher · ${full.length}`}</button>` : ''}`;
}

function _renderNpcPosture(n) {
  const level = _affiniteNiveau(n);
  const af = afx(level);
  const aff = n.affinite || {};
  const exceptionCount = _affiPerso.filter(a => a.npcId === n.id && _npcExceptionLevel(n, a) != null).length;
  const inherited = Math.max(0, _npcLinkableCharacters().length - exceptionCount);
  const thresholdLabel = index => index === 0
    ? `< ${Number(_affiniteSeuils.mefiant) || 0}`
    : `≥ ${Number([0, _affiniteSeuils.mefiant, _affiniteSeuils.neutre, _affiniteSeuils.amical, _affiniteSeuils.allie][index]) || 0}`;
  const currentValue = Number(aff.valeur) || 0;
  const nextThresholds = [
    ['Méfiant', Number(_affiniteSeuils.mefiant) || 0],
    ['Neutre', Number(_affiniteSeuils.neutre) || 0],
    ['Amical', Number(_affiniteSeuils.amical) || 0],
    ['Allié', Number(_affiniteSeuils.allie) || 0],
  ];
  const nextThreshold = nextThresholds.find(([, value]) => currentValue < value);
  const nextThresholdText = nextThreshold ? `${nextThreshold[0]} à ${nextThreshold[1] >= 0 ? '+' : ''}${nextThreshold[1]}` : 'palier maximum';
  const scored = _affiniteMode(n) === 'valeur';
  const id = _esc(n.id);
  const expanded = _npcPostureOpen === n.id;
  const draft = _npcEventDrafts.get(n.id);
  const eventOpen = !!draft;
  _histEditDelta = draft?.delta ?? 0;
  return `<section id="npc-rd-posture" class="npc-rd-section npc-rd-posture-card">
    <div class="npc-rd-heading">
      <h2>${_npcUiIcon('users')} Relation avec le groupe</h2>
      <button type="button" class="npc-rd-affinity" data-action="npcPostureSettings" data-id="${id}" aria-expanded="${expanded}" aria-controls="npc-posture-settings" title="Régler la relation du groupe">
        ${_renderNpcLevelChip(level)}${scored ? `<b>${_formatRelationDelta(currentValue)}</b>` : ''}${_npcUiIcon('chev')}
      </button>
      <button type="button" class="npc-rd-event-toggle" data-action="npcToggleEvent" data-id="${id}" aria-expanded="${eventOpen}" aria-controls="npc-event-composer">${_npcUiIcon('plus')} Événement</button>
    </div>
    <div id="npc-posture-settings" ${expanded ? '' : 'hidden'}>
      <div class="npc-rd-posture-mode"><span>Réglage</span>
        <div class="npc-rd-segment">
          <button type="button" class="${scored ? '' : 'is-on'}" aria-pressed="${!scored}" data-action="npcSetAffiniteMode" data-id="${id}" data-mode="groupe">Direct</button>
          <button type="button" class="${scored ? 'is-on' : ''}" aria-pressed="${scored}" data-action="npcSetAffiniteMode" data-id="${id}" data-mode="valeur">Par événements</button>
        </div>
        ${scored ? `<button type="button" class="npc-rd-seuils" data-action="openAffiniteSeuilsModal">${_npcUiIcon('cog')} Seuils</button>` : ''}
      </div>
      <div class="npc-rd-scale">${AFFINITE.map((item, idx) => `<button type="button" class="${idx === level ? 'is-on' : ''}" style="--scale:${item.couleur}" data-action="npcSetAffiniteNiveau" data-id="${id}" data-niveau="${idx}" aria-pressed="${level === idx}" ${scored ? 'disabled' : ''}><span><i></i><b>${item.label}</b></span>${scored ? `<small>${thresholdLabel(idx)}</small>` : ''}</button>`).join('')}</div>
      <div class="npc-rd-posture-summary"><span>${af.desc}</span>${scored ? `<span>Prochain palier : ${nextThresholdText}</span>` : ''}<small>${_npcUiIcon('users')} ${inherited} sur ${_npcLinkableCharacters().length}${exceptionCount ? ` · ${plural(exceptionCount, 'exception')}` : ''}</small></div>
      <textarea class="npc-inline npc-rd-posture-note" data-change="npcInlineSave" data-npc-id="${id}" data-field="affinite.note" aria-label="Note de posture" placeholder="Note de posture…">${_esc(aff.note || '')}</textarea>
    </div>
    <div id="npc-event-composer" ${eventOpen ? '' : 'hidden'}>
      <div class="npc-rd-event-form">
        <div class="npc-rd-event-deltas" role="group" aria-label="Raccourcis de variation">${_relationDeltaButtonsHtml()}</div>
        <input id="npc-rd-event-text" class="npc-inline" type="text" data-npc-id="${id}" aria-label="Événement du groupe" data-input="npcEventDraft" value="${_esc(draft?.text || '')}" placeholder="Que s’est-il passé ?" autocomplete="off">
        <button type="button" class="npc-rd-event-add" data-action="npcAddRelationEvent" data-id="${id}">Ajouter</button>
      </div>
      <small>${scored ? 'Les points s’ajoutent au score du groupe.' : 'Mode direct : le journal ne modifie pas la posture.'} Clique sur le nombre central pour saisir une autre valeur.</small>
    </div>
    ${_renderNpcEventList(n, true)}
  </section>`;
}

function _npcCrossRows(n) {
  return _npcLinkableCharacters().map(character => {
    const exception = _npcExceptionFor(n.id, character.id);
    const feeling = _npcFeelingFor(n.id, character);
    const exLevel = _npcExceptionLevel(n, exception);
    const feelingLevel = feeling?.sent ? NPC_SENT_TO_LEVEL[feeling.sent] ?? null : null;
    return { character, exception, feeling, exLevel, feelingLevel };
  });
}

function _renderNpcDistributions(n, rows) {
  const inheritedLevel = _affiniteNiveau(n);
  const npcCounts = [0, 0, 0, 0, 0];
  const feelingCounts = [0, 0, 0, 0, 0];
  let inherited = 0;
  let noFeeling = 0;
  rows.forEach(row => {
    const shownLevel = row.exLevel == null ? inheritedLevel : row.exLevel;
    if (row.exLevel == null) inherited += 1; else npcCounts[shownLevel] += 1;
    if (row.feelingLevel == null) noFeeling += 1; else feelingCounts[row.feelingLevel] += 1;
  });
  const segment = (count, level, className = '') => count
    ? `<span class="${className}" style="--dist:${AFFINITE[level].couleur};flex:${count}" title="${count} · ${_esc(AFFINITE[level].label)}"></span>`
    : '';
  const key = (count, level, { inherited: isInherited = false } = {}) => count
    ? `<span><i class="${isInherited ? 'is-inherited' : ''}" style="--dist:${AFFINITE[level].couleur}"></i><b>${count}</b> ${_esc(AFFINITE[level].label)}${isInherited ? ' · posture du groupe' : ''}</span>`
    : '';
  const npcSegments = `${segment(inherited, inheritedLevel, 'is-inherited')}${npcCounts.map((count, level) => segment(count, level)).join('')}`;
  const feelingSegments = `${feelingCounts.map((count, level) => segment(count, level)).join('')}${noFeeling ? `<span class="is-none" style="flex:${noFeeling}" title="${noFeeling} sans avis"></span>` : ''}`;
  const npcKeys = `${key(inherited, inheritedLevel, { inherited: true })}${npcCounts.map((count, level) => key(count, level)).join('')}`;
  const feelingKeys = `${feelingCounts.map((count, level) => key(count, level)).join('')}${noFeeling ? `<span><i class="is-none"></i><b>${noFeeling}</b> sans avis</span>` : ''}`;
  return `<div class="npc-rd-distribution">
    <span class="npc-rd-dist-label">${_esc(n.nom || 'PNJ')} → persos</span><div class="npc-rd-dist-bar">${npcSegments}</div><div class="npc-rd-dist-keys">${npcKeys}</div>
    <span class="npc-rd-dist-label">Persos → ${_esc(n.nom || 'PNJ')}</span><div class="npc-rd-dist-bar">${feelingSegments}</div><div class="npc-rd-dist-keys">${feelingKeys}</div>
  </div>`;
}

function _renderNpcTypeChip(exception, { pick = false } = {}) {
  if (!exception?.typeId) return '';
  return `<span class="npc-rd-typechip${pick ? ' is-pick' : ''}" style="--tc:${_esc(_getAffiniteTypeColor(exception.typeId))}">${_esc(_getAffiniteTypeEmoji(exception.typeId))} ${_esc(_getAffiniteTypeLabel(exception.typeId, exception.typeLabel))}</span>`;
}

function _npcHasException(row, admin) {
  const e = row.exception;
  return !!e && (row.exLevel != null || !!e.typeId || !!e.notePublique || (admin && !!(e.secret || e.note)));
}

function _renderNpcCrossRelations(n, admin) {
  const expanded = _npcSheetTab === 'relations';
  const all = _npcCrossRows(n).map(row => !admin && row.exception?.secret
    ? { ...row, exception: null, exLevel: null }
    : row);
  const hasException = row => _npcHasException(row, admin);
  const notable = row => hasException(row) || !!row.feeling;
  let rows = all.filter(row => {
    if (!expanded) return notable(row) || (admin && _npcCrossOpen === _npcCrossKey(n.id, row.character.id));
    if (_npcCrossFilter === 'exceptions') return hasException(row);
    if (_npcCrossFilter === 'feelings') return !!row.feeling;
    if (_npcCrossFilter === 'notables') return notable(row);
    return true;
  });
  const q = expanded ? _norm(_npcCrossSearch) : '';
  if (q) rows = rows.filter(row => _norm([row.character.nom, row.character.ownerPseudo, row.character.ownerName, row.feeling?.sentiment, row.exception?.typeLabel].join(' ')).includes(q));
  const myCharacterIds = admin ? null : new Set(_npcMyCharacters().map(character => character.id));
  rows.sort((a, b) => {
    if (!admin) {
      const ownOrder = Number(myCharacterIds.has(b.character.id)) - Number(myCharacterIds.has(a.character.id));
      if (ownOrder) return ownOrder;
    }
    if (_npcCrossSort === 'player') return (a.character.ownerPseudo || '').localeCompare(b.character.ownerPseudo || '', 'fr');
    if (_npcCrossSort === 'discord') {
      const da = Math.abs((a.exLevel ?? _affiniteNiveau(n)) - (a.feelingLevel ?? _affiniteNiveau(n)));
      const db = Math.abs((b.exLevel ?? _affiniteNiveau(n)) - (b.feelingLevel ?? _affiniteNiveau(n)));
      if (db !== da) return db - da;
    }
    return (a.character.nom || '').localeCompare(b.character.nom || '', 'fr');
  });
  const filterChoices = admin
    ? [['all', 'Tous'], ['notables', 'Notables'], ['exceptions', 'Exceptions'], ['feelings', 'Ressentis']]
    : [['all', 'Tous'], ['notables', 'Avec un lien']];
  const firstName = (n.nom || 'PNJ').trim().split(/\s+/)[0];
  return `<section class="npc-rd-section npc-rd-cross" id="npc-rd-cross-relations" data-npc-id="${_esc(n.id)}">
    <div class="npc-rd-heading">
      <h2>${_npcUiIcon('link')} Liens particuliers</h2>
      ${admin ? `<button type="button" class="npc-rd-add-link" data-action="npcShowAllRelations" data-npc-id="${_esc(n.id)}">${_npcUiIcon('plus')} Ajouter</button>` : ''}
      ${expanded ? `<button type="button" class="npc-rd-outline" data-action="npcFoldRelations">Réduire ${_npcUiIcon('chev')}</button>` : ''}
    </div>
    ${expanded ? `<div class="npc-rd-cross-all">
      ${_renderNpcDistributions(n, all)}
      <div class="npc-rd-cross-tools"><label>${_npcUiIcon('search')}<input data-no-persist-view type="search" aria-label="Rechercher un personnage ou un joueur" placeholder="Personnage ou joueur…" value="${_esc(_npcCrossSearch)}" data-input="npcCrossSearch"></label><div class="npc-rd-cross-filters">${filterChoices.map(([id, label]) => `<button type="button" class="${_npcCrossFilter === id ? 'is-on' : ''}" aria-pressed="${_npcCrossFilter === id}" data-action="npcCrossFilter" data-filter="${id}">${label} <b>${id === 'notables' ? all.filter(notable).length : id === 'exceptions' ? all.filter(hasException).length : id === 'feelings' ? all.filter(r => r.feeling).length : all.length}</b></button>`).join('')}</div><select data-change="npcCrossSort" aria-label="Trier les relations"><option value="name" ${_npcCrossSort === 'name' ? 'selected' : ''}>Nom</option><option value="player" ${_npcCrossSort === 'player' ? 'selected' : ''}>Joueur</option>${admin ? `<option value="discord" ${_npcCrossSort === 'discord' ? 'selected' : ''}>Désaccords d’abord</option>` : ''}</select></div>
    </div>` : ''}
    <div class="npc-rd-cross-table${expanded ? ' is-full' : ''}">
      ${rows.length ? `<div class="npc-rd-cross-head"><span>Personnage</span><span>${_esc(firstName)} envers le personnage</span><span>Avis du personnage</span><span></span></div>
        ${rows.map(row => _renderNpcCrossRow(n, row, admin)).join('')}` : `<p class="npc-rd-empty">${!all.length ? 'Aucun personnage disponible.' : expanded ? 'Aucun personnage ne correspond.' : 'Aucun lien particulier pour le moment.'}</p>`}
    </div>
    ${!expanded && all.length ? `<button type="button" class="npc-rd-see-all" data-action="npcShowAllRelations" data-npc-id="${_esc(n.id)}" data-browse="true">Toutes les relations ${_npcUiIcon('arrow')}</button>` : ''}
  </section>`;
}

function _renderNpcLevelChip(level, { inherited = false, secret = false } = {}) {
  if (level == null) return '<span class="npc-rd-none">—</span>';
  return `<span class="npc-rd-levelchip${inherited ? ' is-inherited' : ''}" style="--lv:${AFFINITE[level].couleur}"><i></i>${AFFINITE[level].label}${inherited ? ' · groupe' : ''}${secret ? ' ▣' : ''}</span>`;
}

function _renderNpcCrossRow(n, row, admin) {
  const { character: c, exception: e, feeling: f, exLevel, feelingLevel } = row;
  const detailed = _npcSheetTab === 'relations';
  const open = _npcCrossOpen === _npcCrossKey(n.id, c.id);
  const profile = _playerProfileForChar(c.id, c.nom);
  const src = _charPortraitSrc(c, profile);
  const exShown = exLevel == null ? _affiniteNiveau(n) : exLevel;
  return `<div class="npc-rd-cross-row${open ? ' is-open' : ''}">
    <button type="button" class="npc-rd-cross-summary${admin ? ' is-clickable' : ''}" data-action="npcCrossOpen" data-npc-id="${_esc(n.id)}" data-char-id="${_esc(c.id)}" ${admin ? `aria-expanded="${open}"` : 'disabled'}>
      <span class="npc-rd-person">${src ? `<img src="${_esc(src)}" alt="">` : `<i>${_esc((c.nom || '?')[0])}</i>`}<b>${_esc(c.nom || '?')}${detailed ? `<small>${_esc(c.ownerPseudo || c.ownerName || '')}</small>` : ''}</b></span>
      <span class="npc-rd-cross-cell" data-dir="Du PNJ">${_renderNpcLevelChip(exShown, { inherited: exLevel == null })}${_renderNpcTypeChip(e)}${e?.secret ? `<i class="npc-rd-secret" title="Exception cachée aux joueurs">${_npcUiIcon('lock')}</i>` : ''}${!open && e?.notePublique ? `<em>${_esc(e.notePublique)}</em>` : ''}</span>
      <span class="npc-rd-cross-cell" data-dir="Du personnage">${detailed || !f?.sentiment ? _renderNpcLevelChip(feelingLevel) : ''}${f?.sentiment ? `<span class="npc-rd-feeling-label">${_esc(f.sentiment)}</span>` : ''}${!open && f?.note ? `<em>${_esc(f.note)}</em>` : ''}</span>
      <span class="npc-rd-cross-chevron">${admin ? _npcUiIcon('chev') : ''}</span>
    </button>
    ${open && admin ? _renderNpcCrossEditor(n, c, e, f, true) : ''}
  </div>`;
}

function _renderNpcCrossEditor(n, c, e, f, admin) {
  const exLevel = _npcExceptionLevel(n, e);
  const feelingLevel = f?.sent ? NPC_SENT_TO_LEVEL[f.sent] ?? null : null;
  const owner = c.ownerPseudo || c.ownerName || c.joueur || 'le joueur';
  const exceptionScale = `<div class="npc-rd-inline-scale npc-rd-inline-scale--six">
    <button type="button" class="is-inherit ${exLevel == null ? 'is-on' : ''}" style="--scale:${AFFINITE[_affiniteNiveau(n)].couleur}" data-action="npcSetExceptionLevel" data-npc-id="${_esc(n.id)}" data-char-id="${_esc(c.id)}" data-value=""><b>Comme le groupe</b><small>${_esc(AFFINITE[_affiniteNiveau(n)].label)}</small></button>
    ${AFFINITE.map((item, idx) => `<button type="button" class="${exLevel === idx ? 'is-on' : ''}" style="--scale:${item.couleur}" data-action="npcSetExceptionLevel" data-npc-id="${_esc(n.id)}" data-char-id="${_esc(c.id)}" data-value="${idx}"><span><i></i>${_esc(item.label)}</span></button>`).join('')}
  </div>`;
  const feelingScale = `<div class="npc-rd-inline-scale npc-rd-inline-scale--six">
    <button type="button" class="is-none ${feelingLevel == null ? 'is-on' : ''}" data-action="npcSetFeelingLevel" data-npc-id="${_esc(n.id)}" data-char-id="${_esc(c.id)}" data-value="">Pas d’avis</button>
    ${AFFINITE.map((item, idx) => `<button type="button" class="${feelingLevel === idx ? 'is-on' : ''}" style="--scale:${item.couleur}" data-action="npcSetFeelingLevel" data-npc-id="${_esc(n.id)}" data-char-id="${_esc(c.id)}" data-value="${NPC_LEVEL_TO_SENT[idx]}"><span><i></i>${_esc(item.label)}</span></button>`).join('')}
  </div>`;
  const relationTypes = _affiniteTypeChoices();
  return `<div class="npc-rd-cross-editor${admin ? '' : ' is-player'}" data-npc-id="${_esc(n.id)}" data-char-id="${_esc(c.id)}">
    ${admin ? `<div class="npc-rd-editor-col"><div class="npc-rd-editor-head"><h3>${_esc(n.nom || 'PNJ')} envers ${_esc(c.nom || 'ce personnage')}</h3>${e ? `<button type="button" class="npc-rd-danger-link" data-action="npcRemoveException" data-id="${_esc(e.id)}">Retirer l’exception</button>` : ''}</div>
      ${exceptionScale}
      <div class="npc-rd-editor-label">Nature du lien <span>· optionnel</span></div><div class="npc-rd-type-picker">${_affiniteTypeChoices().map(type => `<button type="button" class="npc-rd-typechip is-pick${e?.typeId === type.id ? ' is-on' : ''}" style="--tc:${_esc(type.couleur || TYPE_COLORS[0])}" data-action="npcSetExceptionType" data-npc-id="${_esc(n.id)}" data-char-id="${_esc(c.id)}" data-value="${_esc(type.id)}">${_esc(type.emoji || '')} ${_esc(type.label)}</button>`).join('')}</div>
      <label>Ce que les joueurs voient<input type="text" value="${_esc(e?.notePublique || '')}" data-change="npcSaveException" data-field="notePublique" data-npc-id="${_esc(n.id)}" data-char-id="${_esc(c.id)}" placeholder="Ex. : lui doit 40 po depuis l’hiver."></label>
      <label><span>${_npcUiIcon('lock')} Note MJ secrète</span><input class="is-secret" type="text" value="${_esc(e?.note || '')}" data-change="npcSaveException" data-field="note" data-npc-id="${_esc(n.id)}" data-char-id="${_esc(c.id)}" placeholder="Ce que ${_esc(n.nom || 'ce PNJ')} cache…"></label>
      <label class="npc-rd-check"><input type="checkbox" data-change="npcSaveException" data-field="secret" data-npc-id="${_esc(n.id)}" data-char-id="${_esc(c.id)}" ${e?.secret ? 'checked' : ''}> Exception cachée aux joueurs</label>
    </div>` : ''}
    <div class="npc-rd-editor-col"><div class="npc-rd-editor-head"><h3>${_esc(c.nom || 'Personnage')} envers ${_esc(n.nom || 'ce PNJ')}</h3>${admin ? `<small>Ressenti de ${_esc(owner)}</small>` : ''}</div>
      ${feelingScale}
      ${feelingLevel == null ? '<p class="npc-rd-hint">Commence par situer cette relation sur l’échelle. L’étiquette et la note suivent.</p>' : `<div class="npc-rd-editor-label">Étiquette <span>· type défini ou texte personnalisé</span></div><div class="npc-rd-type-picker">${relationTypes.map(type => `<button type="button" class="npc-rd-typechip is-pick${f?.sentiment === type.label ? ' is-on' : ''}" style="--tc:${_esc(type.couleur || TYPE_COLORS[0])}" data-action="npcSetFeelingSuggestion" data-npc-id="${_esc(n.id)}" data-char-id="${_esc(c.id)}" data-value="${_esc(type.label)}">${_esc(type.emoji || '')} ${_esc(type.label)}</button>`).join('')}</div><label>Étiquette personnalisée<input type="text" value="${_esc(f?.sentiment || '')}" data-change="npcSaveFeeling" data-field="sentiment" data-npc-id="${_esc(n.id)}" data-char-id="${_esc(c.id)}" placeholder="Mentor, rival, dette, client…"></label><label>Note<textarea rows="2" data-change="npcSaveFeeling" data-field="note" data-npc-id="${_esc(n.id)}" data-char-id="${_esc(c.id)}" placeholder="Ce que ${_esc(c.nom || 'ce personnage')} en pense vraiment…">${_esc(f?.note || '')}</textarea></label>`}
    </div>
  </div>`;
}

function _renderNpcCombatRedesign(n) {
  const { totals, bases, levelBonus, equipBonus, equip, sBonus } = _npcVitalTotals(n);
  const weapon = _npcWeaponInfo(n);
  const deck = getDeckUsage(_npcSpellList(n).map(s => typeof s?.actif === 'boolean' ? s : { ...s, actif: true }));
  const initiative = _npcEffectiveMod(n, 'dexterite');
  const statSpent = Object.values(n.statsLevelUps || {}).reduce((sum, value) => sum + (parseInt(value, 10) || 0), 0);
  const statBudget = Math.max(0, (parseInt(n.niveau, 10) || 1) - 1);
  const resource = (kind, title, field) => {
    const max = totals[kind];
    const current = _npcCurrentResource(n, field, max);
    const bonus = [levelBonus[kind] && `${_signedNum(levelBonus[kind])} progression`,
      equipBonus[kind] && `${_signedNum(equipBonus[kind])} équipement`].filter(Boolean).join(' · ');
    return `<div class="npc-rd-current" data-kind="${kind}">
      <div class="npc-rd-res-head">
        <h3>${title}</h3>
        <div class="npc-rd-step">
          <button type="button" aria-label="Retirer 1 ${kind.toUpperCase()}" data-action="npcAdjustCurrent" data-id="${_esc(n.id)}" data-field="${field}" data-delta="-1" ${current <= 0 ? 'disabled' : ''}>−</button>
          <input type="number" class="npc-inline" min="0" max="${max}" value="${current}" data-change="npcSetCurrent" aria-label="${kind.toUpperCase()} actuels" data-id="${_esc(n.id)}" data-field="${field}">
          <span>/ ${max}</span>
          <button type="button" aria-label="Ajouter 1 ${kind.toUpperCase()}" data-action="npcAdjustCurrent" data-id="${_esc(n.id)}" data-field="${field}" data-delta="1" ${current >= max ? 'disabled' : ''}>+</button>
        </div>
        <button type="button" title="Rétablir les ${kind.toUpperCase()} au maximum" aria-label="Rétablir les ${kind.toUpperCase()} au maximum" data-action="npcResetCurrent" data-id="${_esc(n.id)}" data-field="${field}" ${current >= max ? 'disabled' : ''}>${_npcUiIcon('reset')}</button>
      </div>
      <div class="npc-rd-meter"><i style="width:${max ? Math.round(current / max * 100) : 0}%"></i></div>
      <div class="npc-rd-base-res"><label>Base <input class="npc-inline" type="number" min="${kind === 'pv' ? 1 : 0}" value="${bases[kind]}" aria-label="${kind.toUpperCase()} de base" data-change="npcInlineSave" data-npc-id="${_esc(n.id)}" data-field="${kind}Base"></label>${bonus ? `<small>${bonus}</small>` : ''}</div>
    </div>`;
  };
  return `<section class="npc-rd-current-grid" aria-label="Ressources de la table virtuelle">
      ${resource('pv', 'Points de vie', 'hp')}
      ${resource('pm', 'Points de mana', 'pmCurrent')}
    </section>
    <section class="npc-rd-combat-strip" aria-label="Valeurs calculées">${[
      ['CA', totals.ca, `${bases.ca} de base${equipBonus.ca ? ' · ' + _signedNum(equipBonus.ca) + ' éq.' : ''}`],
      ['Vitesse', `${totals.vitesse} m`, `${bases.vitesse} de base${equipBonus.vitesse ? ' · ' + _signedNum(equipBonus.vitesse) + ' éq.' : ''}`],
      ['Initiative', _signedNum(initiative), 'DEX'], ['Toucher', _signedNum(weapon.touch), weapon.touchStatLabel],
      ['Dégâts', weapon.damage, weapon.weapon?.nom || 'Sans arme'], ['Deck', `${deck.used}/${calcDeckMax(n)}`, 'Sorts préparés'],
    ].map(([label, value, sub]) => `<div><small>${label}</small><b>${_esc(String(value))}</b><span title="${_esc(sub)}">${_esc(sub)}</span></div>`).join('')}</section>
    <section class="npc-rd-card"><div class="npc-rd-cardhead"><div><h2>Caractéristiques</h2><p>${statBudget - statSpent >= 0 ? `${plural(statBudget - statSpent, 'point')} à répartir` : `${plural(statSpent - statBudget, 'point')} en trop`}</p></div><label class="npc-rd-level-input">Niveau <input class="npc-inline" type="number" min="1" max="99" value="${Math.max(1, parseInt(n.niveau, 10) || 1)}" data-change="npcInlineSave" data-npc-id="${_esc(n.id)}" data-field="niveau"></label></div>
      <div class="npc-rd-stats">${NPC_STATS.map(stat => {
      const base = Number(_npcBaseStats(n)[stat.key]) || 10;
      const lvl = Number(n.statsLevelUps?.[stat.key]) || 0;
      const eq = sBonus[stat.key] || 0;
      const total = _npcEffectiveStat(n, stat.key);
      return `<div title="${_esc(NPC_STAT_LABELS[stat.key])}"><span>${stat.short}</span><b>${total}</b><em>${_modStr(total)}</em><label>Base <input aria-label="${_esc(NPC_STAT_LABELS[stat.key])} de base" class="npc-inline" type="number" min="1" max="30" value="${Math.max(1, base - lvl)}" data-change="npcInlineSave" data-npc-id="${_esc(n.id)}" data-field="statBase:${stat.key}"></label><small>Équip. ${_signedNum(eq)}</small><div><button type="button" aria-label="Retirer un point de ${NPC_STAT_LABELS[stat.key]}" data-action="npcAllocateStat" data-npc-id="${_esc(n.id)}" data-stat="${stat.key}" data-delta="-1" ${lvl <= 0 ? 'disabled' : ''}>−</button><span>${_signedNum(lvl)}</span><button type="button" aria-label="Ajouter un point de ${NPC_STAT_LABELS[stat.key]}" data-action="npcAllocateStat" data-npc-id="${_esc(n.id)}" data-stat="${stat.key}" data-delta="1" ${statSpent >= statBudget ? 'disabled' : ''}>+</button></div></div>`;
    }).join('')}</div></section>
    <section class="npc-rd-card"><div class="npc-rd-cardhead"><div><h2>Équipement</h2><p>Les bonus sont intégrés aux valeurs calculées.</p></div></div>${_renderNpcEquip(n, equip)}</section>`;
}

function _renderNpcSpellsRedesign(n) {
  return `<section class="npc-rd-card npc-rd-spells"><div class="npc-rd-cardhead"><div><h2>Deck de sorts</h2><p>Seuls les sorts préparés sont disponibles sur la table.</p></div></div>${_renderSpellDeck(n, true)}</section>`;
}

function _renderNpcPlayerHistory(n) {
  return `<section class="npc-rd-section npc-rd-player-history" aria-label="Historique des événements">
    <div class="npc-rd-heading"><h2>${_npcUiIcon('users')} Relation avec le groupe</h2>${_renderNpcLevelChip(_affiniteNiveau(n))}</div>
    ${_renderNpcEventList(n, false)}
  </section>`;
}

function _renderNpcPlayerSheet(n) {
  return `${n.description ? `<section class="npc-rd-note"><h2>${_npcUiIcon('eye')} Description publique</h2><p>${_esc(n.description)}</p></section>` : ''}
    ${_renderNpcPlayerHistory(n)}
    ${_renderNpcMyOpinions(n)}
    ${_renderNpcCrossRelations(n, false)}`;
}

function _renderNpcMyOpinions(n) {
  const mine = _npcMyCharacters();
  const c = _npcOpinionCharacter(mine);
  if (!c) return '<p class="npc-rd-empty">Aucun de tes personnages ne peut donner son avis pour le moment.</p>';
  const exception = _npcExceptionFor(n.id, c.id);
  const personal = _npcExceptionLevel(n, exception, { player: true });
  const preview = STATE.isAdmin && _npcIsPlayerView();
  return `<section class="npc-rd-my-feeling">
    <header>
      <h2>Mon avis</h2>
      <span>${preview ? 'Aperçu en lecture seule' : 'Visible par tout le groupe'}</span>
    </header>
    <div class="npc-rd-personas" role="group" aria-label="Personnage qui donne son avis">
      ${mine.map(person => {
        const src = _charPortraitSrc(person, _playerProfileForChar(person.id, person.nom));
        const uid = preview ? _npcPreviewUid : STATE.user?.uid;
        const delegated = _npcCharacterOwnerUid(person) !== uid && person.controlDelegates?.includes(uid);
        return `<button type="button" data-action="npcFeelingCharacter" data-char-id="${_esc(person.id)}" aria-pressed="${c.id === person.id}">
          ${src ? `<img src="${_esc(src)}" alt="">` : `<i>${_esc((person.nom || '?')[0])}</i>`}
          <b>${_esc(person.nom || 'Sans nom')}</b>${delegated ? '<small>Délégué</small>' : ''}
        </button>`;
      }).join('')}
    </div>
    <div class="npc-rd-player-relhead">${_esc(n.nom || 'Ce PNJ')} envers ${_esc(c.nom || 'ce personnage')} ${_renderNpcLevelChip(personal ?? _affiniteNiveau(n), { inherited: personal == null })}</div>
    <fieldset ${preview ? 'disabled' : ''}>
      ${_renderNpcCrossEditor(n, c, exception, _npcFeelingFor(n.id, c), false)}
    </fieldset>
  </section>`;
}

function _npcFeelingCharacter(btn) {
  const id = btn?.dataset.charId;
  if (!_npcIsPlayerView() || !_npcMyCharacters().some(c => c.id === id)) return;
  const section = btn.closest('.npc-rd-my-feeling');
  const npc = _npcs.find(item => item.id === _activeId);
  if (!section || !npc) return;
  _npcFeelingCharId = id;
  _refreshList({ keepScroll: true });
  section.outerHTML = _renderNpcMyOpinions(npc);
  document.querySelector('.npc-rd-personas [aria-pressed="true"]')?.focus({ preventScroll: true });
}

function _npcSetPanel(panel, { syncRoute = true } = {}) {
  _npcSetSheetTab(_npcAllowedTab(panel), { syncRoute });
}

function _npcSetSheetTab(sheetTab, { syncRoute = true } = {}) {
  if (!NPC_ROUTE_SHEET_TABS.includes(sheetTab)) return;
  _npcSheetTab = _npcAllowedTab(sheetTab);
  if (syncRoute) _syncNpcRoute();
  _refreshActivePanel();
  if (_npcSheetTab === 'relations') _revealNpcRelations();
  else document.getElementById('npc-detail-panel')?.scrollTo(0, 0);
}

function _npcCalcChar(n = {}) {
  const equip = n.equipement || {};
  return {
    id: n.id || 'npc',
    nom: n.nom || 'PNJ',
    niveau: Math.max(1, parseInt(n.niveau, 10) || 1),
    stats: _npcBaseStats(n),
    statsBonus: computeEquipStatsBonus(equip),
    equipement: equip,
    maitrises: {},
    sort_cats: [],
    deck_sorts: Array.isArray(n.actions) ? n.actions : [],
    elements: [],
  };
}

function _renderEmpty() {
  const playerView = _npcIsPlayerView();
  return `<div class="npc-rd-empty-sheet">
    ${_npcUiIcon('users')}
    <h2>${playerView ? 'Aucun PNJ visible' : 'Le registre est vide'}</h2>
    ${playerView ? '<p>Les personnages révélés par le MJ apparaîtront ici.</p>' : `<button type="button" class="npc-rd-new" data-action="npcCreate">${_npcUiIcon('plus')} Créer le premier PNJ</button>`}
  </div>`;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function _getFiltered() {
  // Visibilité joueurs : un PNJ avec embauchable === false est caché (toggle
  // « 🚫 Caché joueurs » de la fiche). Le MJ voit tout. (Filtrage UI ; la vraie
  // confidentialité passerait par les règles Firestore — cf. note.)
  const playerView = _npcIsPlayerView();
  let base = playerView ? _npcs.filter(n => n.embauchable !== false) : _npcs;
  if (!playerView && _filterHidden) base = base.filter(n => n.embauchable === false);
  if (!playerView && _filterIncomplete) base = base.filter(n => _npcMissing(n).length > 0);
  if (playerView && _filterMine) {
    const own = _npcMyCharacters();
    const mine = new Set(own.map(c => c.id));
    base = base.filter(n => _affiPerso.some(a => a.npcId === n.id && mine.has(a.charId) && !a.secret)
      || own.some(c => _npcFeelingFor(n.id, c)));
  }
  if (_filterStatus === 'mort')         base = base.filter(n => n.statut === 'mort');
  else if (_filterStatus === 'disparu') base = base.filter(n => n.statut === 'disparu');
  else if (_filterStatus === 'alive')   base = base.filter(n => n.statut !== 'mort' && n.statut !== 'disparu');
  if (_activeOrgFilter) base = base.filter(n => (n.organisations || []).includes(_activeOrgFilter));
  return base.filter(n => _npcMatchesSearch(n, _filterSearch));
}

// ── Sélection & filtres ───────────────────────────────────────────────────────
function _showNpcRegister(open, { focusSearch = false } = {}) {
  const panel = document.getElementById('npc-register');
  if (!panel) return;
  const compact = _npcCompact();
  panel.classList.toggle('is-open', compact && open);
  if (!compact) {
    _npcRegisterCollapsed = !open;
    panel.closest('.npc-rd-page')?.classList.toggle('is-collapsed', !open);
  }
  const trigger = document.querySelector('.npc-rd-register-btn');
  trigger?.setAttribute('aria-expanded', String(open));
  if (open) _revealNpcSelection();
  if (focusSearch) document.getElementById('npc-search')?.focus({ preventScroll:true });
  else if (!open && panel.contains(document.activeElement)) trigger?.focus({ preventScroll:true });
}

function _revealNpcSelection() {
  const list = document.getElementById('npc-list-items');
  const row = list?.querySelector('.npc-rd-row.is-active');
  if (!row || !list.clientHeight) return;
  const frame = list.getBoundingClientRect();
  const box = row.getBoundingClientRect();
  const gap = list.querySelector('.npc-rd-grouphead')?.offsetHeight || 0;
  if (box.top < frame.top + gap) list.scrollTop -= frame.top + gap - box.top;
  else if (box.bottom > frame.bottom) list.scrollTop += box.bottom - frame.bottom;
}

// Le blur d’un champ déclenche « change » avant le clic sur le bouton voisin.
// Même une réponse locale de Firestore peut remplacer ce bouton avant le clic.
// Seul le volet visé attend la fin du geste, jamais l’écriture elle-même.
let _npcPress = null;
function _protectNpcPress(event) {
  if (!event.isPrimary || event.button !== 0) return;
  const control = event.target.closest?.('button, input, textarea, select, summary, [data-action]');
  const pane = control?.closest('#npc-register, #npc-detail-panel');
  if (!pane) return;
  _npcPress?.finish();
  const events = new AbortController();
  const opts = { capture: true, signal: events.signal };
  const press = { pane, control, finish, refresh: null };
  _npcPress = press;
  function finish() {
    if (_npcPress !== press) return;
    _npcPress = null;
    events.abort();
    if (press.refresh) requestAnimationFrame(() => {
      // Un clic qui vient de changer de fiche a déjà fait le travail.
      if (control.isConnected) press.refresh();
    });
  }
  window.addEventListener('click', finish, opts);
  window.addEventListener('blur', e => { if (e.target === window) finish(); }, opts);
  window.addEventListener('pointercancel', e => { if (e.pointerId === event.pointerId) finish(); }, opts);
  window.addEventListener('pointerup', e => {
    if (e.pointerId === event.pointerId) setTimeout(finish, 0); // glisser hors du bouton, sans clic
  }, opts);
}

function _bindNpcRegister() {
  const panel = document.getElementById('npc-register');
  if (!panel) return;
  const page = panel.closest('.npc-rd-page');
  page.addEventListener('pointerdown', _protectNpcPress, true);
  page.addEventListener('click', event => {
    page.querySelectorAll('details.npc-rd-pop[open]').forEach(menu => {
      if (!menu.contains(event.target) || event.target.closest('button')) menu.open = false;
    });
  });
  _syncNpcSearchControls(_getFiltered());
  if (_npcCompact() && !_activeId) _showNpcRegister(true);
  else requestAnimationFrame(_revealNpcSelection);
}

function _toggleNpcFilters() {
  _npcFiltersOpen = !_npcFiltersOpen;
  const filters = document.getElementById('npc-filters');
  if (filters) filters.hidden = !_npcFiltersOpen;
  document.querySelector('.npc-rd-filter-btn')?.setAttribute('aria-expanded',String(_npcFiltersOpen));
}

function _syncNpcSearchControls(filtered) {
  const panel = document.getElementById('npc-register');
  if (!panel) return;
  document.querySelectorAll('.npc-rd-page [data-npc-count]').forEach(el => { el.textContent = filtered.length; });
  panel.querySelector('.npc-rd-recents').innerHTML = _renderNpcRecents();
  const search = panel.querySelector('#npc-search');
  if (search.value !== _filterSearch) search.value = _filterSearch;
  const orgFilter = panel.querySelector('[data-change="npcSetOrgFilter"]');
  const names = _npcKnownOrganizations();
  // Les organisations saisies sur la fiche sont utilisables immédiatement,
  // sans recréer un sélecteur qui peut être ouvert pendant un écho serveur.
  if (orgFilter.options.length !== names.length + 1 || names.some((name, i) => orgFilter.options[i + 1].value !== name)) {
    orgFilter.replaceChildren(orgFilter.options[0], ...names.map(name => new Option(name, name)));
    document.getElementById('npc-rd-orgs')?.replaceChildren(...names.map(name => new Option(name, name)));
  }
  orgFilter.value = _activeOrgFilter || '';
  panel.querySelector('.npc-rd-filter-btn').classList.toggle('has-filter',
    !!(_activeOrgFilter || _filterStatus || _filterIncomplete || _filterHidden || _filterMine));
  const tools = panel.querySelector('#npc-statuses');
  const focus = tools.contains(document.activeElement)
    ? [...tools.querySelectorAll('button')].indexOf(document.activeElement) : -1;
  tools.innerHTML = _npcStatusFilters();
  if (focus >= 0) tools.querySelectorAll('button')[focus]?.focus({ preventScroll:true });
}

function _selectNpcRow(id, { fromSearch = false } = {}) {
  selectNpc(id);
  _revealNpcSelection();
  if (fromSearch) return;
  if (_npcCompact()) _showNpcRegister(false);
  const detail = document.getElementById('npc-detail-panel');
  if (_npcCompact() || detail?.getBoundingClientRect().top < 0) {
    detail?.scrollIntoView({ block:'start', behavior:'instant' });
  }
}

export function selectNpc(id, { syncRoute = true, replace = false } = {}) {
  if (!_npcs.some(item => item.id === id && (!_npcIsPlayerView() || item.embauchable !== false))) return;
  if (_activeId !== id) {
    document.getElementById('npc-detail-panel')?.scrollTo(0, 0);
    _npcCrossOpen = '';
    _npcCrossSearch = '';
  }
  _activeId = id;
  _npcSheetTab = _npcAllowedTab(_npcSheetTab, id);
  const npc = _npcs.find(item => item.id === id);
  _rememberNpc(npc);
  const recents = document.querySelector('.npc-rd-recents');
  if (recents) recents.innerHTML = _renderNpcRecents();

  if (syncRoute) _syncNpcRoute({ replace });

  const list = document.getElementById('npc-list-items');
  list?.querySelectorAll('.npc-rd-row').forEach(row => {
    const active = row.dataset.id === id;
    row.classList.toggle('is-active', active);
    row.setAttribute('aria-current', String(active));
  });
  _refreshActivePanel();
}

// Frappe dans la recherche PNJ : l'état répond tout de suite, la reconstruction
// de la liste (déjà ciblée sur #npc-list-items, input intact) est débouncée pour
// coalescer une frappe rapide sur un gros casting.
let _npcSearchTimer = null;
function _npcSearch(val) {
  _filterSearch = val;
  clearTimeout(_npcSearchTimer);
  _npcSearchTimer = setTimeout(() => { _npcSearchTimer = null; _refreshList({ keepScroll: false }); }, 120);
}

function _refreshList({ keepScroll = true } = {}) {
  const list = document.getElementById('npc-list-items');
  if (!list) return;
  if (_npcPress?.pane.contains(list)) {
    _npcPress.refresh = () => _refreshList({ keepScroll });
    return;
  }
  const scrollTop = keepScroll ? list.scrollTop : 0;
  const filtered = _getFiltered();
  _syncNpcSearchControls(filtered);
  list.innerHTML = _buildListHtml(filtered);
  list.scrollTop = scrollTop;
  _scheduleNpcListScrollHint();
}

function _bindNpcListScroll() {
  const list = document.getElementById('npc-list-items');
  if (list) list.onscroll = () => _updateNpcListScrollHint(list);
}

function _scheduleNpcListScrollHint() {
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => _updateNpcListScrollHint());
    return;
  }
  _updateNpcListScrollHint();
}

function _updateNpcListScrollHint(list = document.getElementById('npc-list-items')) {
  const shell = document.getElementById('npc-list-shell');
  if (!shell || !list) return;

  const maxScroll = list.scrollHeight - list.clientHeight;
  const canScroll = maxScroll > 4;
  const atTop = list.scrollTop <= 2;
  const atBottom = list.scrollTop >= maxScroll - 2;

  shell.classList.toggle('is-scrollable', canScroll);
  shell.classList.toggle('can-scroll-up', canScroll && !atTop);
  shell.classList.toggle('can-scroll-down', canScroll && !atBottom);
}


// ── Groupement par organisation (navigation par catégories) ──────────────────

const NO_ORG_KEY = '__no_org__';

function _groupNpcsByOrg(npcs) {
  // Map<orgName, npc[]> — préserve l'ordre des _organisations connues, "Sans
  // organisation" en dernier. Les NPCs avec plusieurs orgs apparaissent dans
  // chaque groupe correspondant.
  const groups = new Map();
  _organisations.forEach(o => groups.set(o.name, []));
  npcs.forEach(n => {
    const orgs = (Array.isArray(n.organisations) ? n.organisations : []).filter(Boolean);
    if (!orgs.length) return; // traité ci-dessous
    orgs.forEach(orgName => {
      if (!groups.has(orgName)) groups.set(orgName, []); // org orpheline (renommée/supprimée)
      groups.get(orgName).push(n);
    });
  });
  // "Sans organisation" toujours en dernier.
  groups.set(NO_ORG_KEY, npcs.filter(n =>
    !Array.isArray(n.organisations) || !n.organisations.filter(Boolean).length
  ));
  // Tri alphabétique des PNJ à l'intérieur de chaque groupe (nom, insensible à la casse/accents)
  for (const arr of groups.values()) {
    arr.sort((a, b) => (a.nom || '').localeCompare(b.nom || '', 'fr', { sensitivity: 'base' }));
  }
  return groups;
}

function _orgLabel(orgName) {
  return orgName === NO_ORG_KEY ? 'Sans organisation' : orgName;
}

function _orgIcon(orgName) {
  if (orgName === NO_ORG_KEY) return '👤';
  return _orgIcons[orgName] || '🏛️';
}

function _visibleOrgEntries(groups) {
  return [...groups.entries()].filter(([, items]) => items.length > 0);
}

function _npcGroupEntries(list) {
  const sorted = [...list].sort((a, b) => (a.nom || '').localeCompare(b.nom || '', 'fr', { sensitivity: 'base' }));
  if (_listView === 'az') {
    const groups = new Map();
    sorted.forEach(n => {
      const key = (n.nom || '?')[0].toUpperCase();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(n);
    });
    return [...groups.entries()].map(([key, items]) => ({ key: `az:${key}`, label: key, icon: '', items }));
  }
  if (_listView === 'place') {
    const groups = new Map();
    sorted.forEach(n => {
      const key = n.lieu || 'Sans lieu';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(n);
    });
    return [...groups.entries()].sort((a, b) => a[0] === 'Sans lieu' ? 1 : b[0] === 'Sans lieu' ? -1 : a[0].localeCompare(b[0], 'fr'))
      .map(([key, items]) => ({ key: `place:${key}`, label: key, icon: '', items }));
  }
  return _visibleOrgEntries(_groupNpcsByOrg(sorted)).map(([key, items]) => ({
    key: `org:${key}`, label: _orgLabel(key), icon: _orgIcon(key), org: key, items,
  }));
}

function _npcStatusFilters() {
  const playerView = _npcIsPlayerView();
  const all = playerView ? _npcs.filter(n => n.embauchable !== false) : _npcs;
  const own = playerView ? _npcMyCharacters() : [];
  const myCharacterIds = new Set(own.map(c => c.id));
  const linkedToMe = playerView ? all.filter(n => (
    _affiPerso.some(a => a.npcId === n.id && myCharacterIds.has(a.charId) && !a.secret)
    || own.some(c => _npcFeelingFor(n.id, c))
  )).length : 0;
  const count = status => status === 'alive'
    ? all.filter(n => n.statut !== 'mort' && n.statut !== 'disparu').length
    : all.filter(n => n.statut === status).length;
  return `<div class="npc-rd-statusfilters">
    <button type="button" class="${!_filterStatus ? 'is-on' : ''}" data-action="npcSetStatusFilter" data-status="">Tous</button>
    <button type="button" class="${_filterStatus === 'alive' ? 'is-on' : ''}" data-action="npcSetStatusFilter" data-status="alive">Vivants</button>
    <button type="button" class="${_filterStatus === 'mort' ? 'is-on' : ''}" data-action="npcSetStatusFilter" data-status="mort">Morts ${count('mort')}</button>
    <button type="button" class="${_filterStatus === 'disparu' ? 'is-on' : ''}" data-action="npcSetStatusFilter" data-status="disparu">Disparus ${count('disparu')}</button>
    ${playerView
      ? `<button type="button" class="${_filterMine ? 'is-on' : ''}" data-action="npcToggleMine">Liés à moi ${linkedToMe}</button>`
      : `<button type="button" class="${_filterIncomplete ? 'is-on' : ''}" data-action="npcToggleIncomplete">À compléter ${all.filter(n => _npcMissing(n).length).length}</button><button type="button" class="${_filterHidden ? 'is-on' : ''}" data-action="npcToggleHiddenFilter">Masqués ${all.filter(n => n.embauchable === false).length}</button>`}
  </div>`;
}

function _buildListHtml(filtered = _getFiltered()) {
  if (!filtered.length) {
    return `<div class="npc-rd-noresult"><p>Aucun PNJ trouvé.</p><button type="button" data-action="npcClearFilters">Effacer les filtres</button>${STATE.isAdmin && _npcView === 'mj' && _filterSearch.trim() ? `<button type="button" data-action="npcCreateFromSearch">Créer « ${_esc(_filterSearch.trim())} »</button>` : ''}</div>`;
  }
  const groups = _npcGroupEntries(filtered);
  const persona = _npcIsPlayerView() ? _npcOpinionCharacter(_npcMyCharacters()) : null;
  return `<div class="npc-rd-groups">${groups.map(group => {
    const closed = !_filterSearch.trim() && _npcCollapsedGroups.has(group.key);
    return `<section class="npc-rd-group${closed ? ' is-closed' : ''}">
      <div class="npc-rd-grouphead"><button type="button" data-action="npcToggleGroup" data-key="${_esc(group.key)}" aria-expanded="${!closed}" ${_filterSearch.trim() ? 'disabled' : ''}>${_npcUiIcon('chev')}${group.icon ? `<i>${_esc(group.icon)}</i>` : ''}<b>${_esc(group.label)}</b><small>${group.items.length}</small></button>${!_npcIsPlayerView() && group.org && group.org !== NO_ORG_KEY ? `<button type="button" class="npc-rd-group-emoji" data-action="npcEditOrgIcon" data-org="${_esc(group.org)}" title="Changer l’emoji">${_npcUiIcon('edit')}</button>` : ''}</div>
      ${closed ? '' : `<div>${group.items.map(n => _renderNavItem(n, persona)).join('')}</div>`}
    </section>`;
  }).join('')}</div>`;
}

function _npcSelectOrg(btn) {
  const key = btn?.dataset?.orgKey;
  if (key == null) return;
  _activeOrgFilter = key;
  _refreshList({ keepScroll: false });
}

function _npcBackToOrgs() {
  _activeOrgFilter = null;
  _refreshList({ keepScroll: false });
}

function _npcSetListView(btn) {
  _listView = ['org', 'place', 'az'].includes(btn.dataset.view) ? btn.dataset.view : 'org';
  _refreshList({ keepScroll: false });
}
function _npcSetStatusFilter(btn) {
  _filterStatus = btn.dataset.status || '';
  _refreshList({ keepScroll: false });
}
function _npcToggleHiddenFilter() {
  _filterHidden = !_filterHidden;
  _refreshList({ keepScroll: false });
}

async function _npcSetStatut(btn) {
  if (!STATE.isAdmin) return;
  const id = btn.dataset.id; const statut = btn.dataset.statut || '';
  const n = _npcs.find(x => x.id === id); if (!n) return;
  n.statut = statut;
  if (await trySave('npcs', id, { statut })) {
    _npcFlashSaved();
    _refreshActivePanel();
    _refreshList({ keepScroll: true });
  }
}

// ── Émoji personnalisé par catégorie (organisation) ───────────────────────────
const ORG_ICON_PALETTE = ['🏛️','⚔️','🛡️','👑','💰','🏰','⛪','🗡️','🏴‍☠️','🐉','🌲','⚜️','🔮','🧙','🐺','🦅','🌟','🔥','❄️','💀','🎭','📜','⚖️','🍺','⚒️','🏹','🌹','🕯️','👁️','🦁','🌊','🪙'];

function _npcEditOrgIcon(btn) {
  if (!STATE.isAdmin) return;
  const org = btn.dataset.org; if (!org) return;
  const cur = _orgIcons[org] || '';
  openModal(`🎨 Emoji de « ${_esc(org)} »`, `
    <div class="npc-emoji-pick">
      <div class="npc-emoji-grid">
        ${ORG_ICON_PALETTE.map(e => `<button type="button" class="npc-emoji-opt ${e === cur ? 'is-on' : ''}" data-action="npcPickOrgIcon" data-org="${_esc(org)}" data-emoji="${e}">${e}</button>`).join('')}
      </div>
      <div class="npc-emoji-free">
        <input type="text" class="input-field" id="npc-emoji-input" maxlength="8" value="${_esc(cur)}" placeholder="…ou colle ton propre emoji" autocomplete="off">
        <button type="button" class="btn btn-gold btn-sm" data-action="npcApplyOrgIconInput" data-org="${_esc(org)}">OK</button>
      </div>
      <div class="npc-emoji-foot">
        <button type="button" class="btn btn-outline btn-sm" data-action="npcResetOrgIcon" data-org="${_esc(org)}">↺ Émoji par défaut (🏛️)</button>
      </div>
    </div>`);
}

async function _saveOrgIcon(org, emoji) {
  if (!STATE.isAdmin || !org) return;
  // On stocke '' (= défaut) plutôt que de supprimer la clé : compatible avec un
  // saveDoc en merge, et _orgIcon retombe sur 🏛️ pour une valeur vide.
  _orgIcons = { ..._orgIcons, [org]: (emoji || '').trim() };
  try {
    await saveDoc('npc_affinites', ORG_ICONS_DOC_ID, { icons: _orgIcons });
    closeModal();
    _npcFlashSaved();
    _refreshList({ keepScroll: true });
  } catch (e) { console.error('[org icon]', e); showNotif("Échec de l'enregistrement de l'emoji.", 'error'); }
}

function _npcPickOrgIcon(btn)       { _saveOrgIcon(btn.dataset.org, btn.dataset.emoji); }
function _npcResetOrgIcon(btn)      { _saveOrgIcon(btn.dataset.org, ''); }
function _npcApplyOrgIconInput(btn) { _saveOrgIcon(btn.dataset.org, document.getElementById('npc-emoji-input')?.value || ''); }

// ── Équipement PNJ ────────────────────────────────────────────────────────────
const _isShield = (i = {}) => (i.sousType || i.nom || '').toLowerCase().includes('bouclier');

// Objets boutique éligibles à un slot donné.
function _shopItemsForSlot(def) {
  if (def.kind === 'weapon') return _shopItems.filter(i => _isShopWeapon(i) || _isShield(i));
  if (def.kind === 'armor')  return _shopItems.filter(i => i.slotArmure === def.armVal);
  return _shopItems.filter(i => i.slotBijou === def.slot);
}

// Contribution agrégée de l'équipement (bonus de stats + bonus dérivés + CA).
function _npcEquipEffect(n) {
  const equip   = n?.equipement || {};
  const sBonus  = computeEquipStatsBonus(equip);
  const dBonus  = computeEquipDerivedBonus(equip);
  const caEquip = Object.values(equip).reduce((s, it) => s + (parseInt(it?.ca) || 0), 0);
  const setData = getArmorSetData({ equipement: equip });
  return { equip, sBonus, dBonus, caEquip, setData };
}

function _npcEquipSearchText(item = {}) {
  return _norm([
    item.nom,
    item.type,
    item.template,
    item.sousType,
    item.typeArme,
    item.typeArmure,
    item.slotArmure,
    item.slotBijou,
    item.rarete,
    item.degats,
    item.effet,
    item.particularite,
    item.description,
    formatItemBonusText(item),
    item.traits,
    item.skillBonuses,
    item.damageProfile,
    item.actions,
    item.pvMaxBonus,
    item.pmMaxBonus,
    item.vitesseBonus,
    item.initiativeBonus,
    item.caBonus,
    item.prix,
    item.dispo,
  ].map(_searchPart).join(' '));
}

const _npcEquipFeatureLabels = {
  ca: 'Classe d’armure', pv: 'PV max', pm: 'PM max', speed: 'Vitesse', initiative: 'Initiative',
  skill: 'Compétences', resistance: 'Résistance', immunity: 'Immunité', absorption: 'Absorption',
  weakness: 'Faiblesse', action: 'Actions', effect: 'Effet spécial', magic: 'Magique',
};
const _npcUnique = values => [...new Set((values || []).map(v => String(v || '').trim()).filter(Boolean))]
  .sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base', numeric: true }));
const _npcRarityValue = (item = {}) => {
  const direct = parseInt(item.rarete, 10);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const wanted = _norm(item.rarete || '');
  return _rarities.find(r => _norm(r.name) === wanted)?.value || 0;
};
const _npcRarityMeta = (item = {}) => {
  const value = _npcRarityValue(item);
  const configured = _rarities.find(r => r.value === value);
  const name = configured?.name || RARETE_NAMES[value] || (item.rarete ? String(item.rarete) : '');
  return { value, name, color: configured?.color || (name ? _rareteColor(name) : '') };
};
const _npcEquipTypes = (item = {}, def = {}) => _npcUnique(def.kind === 'weapon'
  ? [item.format, item.sousType, item.typeArme, item.type]
  : def.kind === 'armor'
    ? [item.typeArmure]
    : [item.slotBijou, item.type]);
const _npcEquipStats = (item = {}) => _npcUnique([
  normalizeStatKey(item.toucherStat),
  ...(Array.isArray(item.degatsStats) ? item.degatsStats : [item.degatsStat, item.statAttaque]).map(normalizeStatKey),
  ...NPC_STATS.filter(stat => getItemStatBonus(item, stat.key)).map(stat => stat.key),
]);
const _npcEquipFeatures = (item = {}, def = {}) => {
  const values = [];
  if ((parseInt(item.ca) || 0) + (parseInt(item.caBonus) || 0)) values.push('ca');
  if (parseInt(item.pvMaxBonus) || 0) values.push('pv');
  if (parseInt(item.pmMaxBonus) || 0) values.push('pm');
  if (parseInt(item.vitesseBonus) || 0) values.push('speed');
  if (parseInt(item.initiativeBonus) || 0) values.push('initiative');
  if (Object.values(item.skillBonuses || {}).some(v => parseInt(v) || 0)) values.push('skill');
  if (item.damageProfile?.resistances?.length) values.push('resistance');
  if (item.damageProfile?.immunites?.length) values.push('immunity');
  if (item.damageProfile?.absorptions?.length) values.push('absorption');
  if (item.damageProfile?.faiblesses?.length) values.push('weakness');
  if (Array.isArray(item.actions) && item.actions.length) values.push('action');
  if (item.effet || item.particularite || item.description) values.push('effect');
  const fmt = resolveWeaponFamily(_weaponFormats, item);
  const dmgType = _damageTypes.find(t => t.id === (item.damageTypeId || item.elementId));
  if (def.kind === 'weapon' && (fmt?.isMagic || dmgType?.isMagic)) values.push('magic');
  return _npcUnique(values);
};

function _npcEquipFacetData(items, def) {
  return {
    types: _npcUnique(items.flatMap(item => _npcEquipTypes(item, def))),
    rarities: [...new Set(items.map(_npcRarityValue).filter(Boolean))].sort((a, b) => a - b),
    stats: _npcUnique(items.flatMap(_npcEquipStats)),
    damages: _npcUnique(items.map(item => item.degats)),
    traits: _npcUnique(items.flatMap(item => _getTraits(item) || [])),
    features: _npcUnique(items.flatMap(item => _npcEquipFeatures(item, def))),
    availabilities: _npcUnique(items.map(item => item.dispo)),
  };
}

function _npcEquipMatchesFilters(item, def, state) {
  const f = state.filters || {};
  const query = _norm(state.q || '');
  if (query && !_searchIncludes(_npcEquipSearchText(item), query)) return false;
  if (f.type && !_npcEquipTypes(item, def).includes(f.type)) return false;
  if (f.rarity && String(_npcRarityValue(item)) !== String(f.rarity)) return false;
  if (f.stat && !_npcEquipStats(item).includes(f.stat)) return false;
  if (f.damage && String(item.degats || '') !== f.damage) return false;
  if (f.trait && !(_getTraits(item) || []).includes(f.trait)) return false;
  if (f.feature && !_npcEquipFeatures(item, def).includes(f.feature)) return false;
  if (f.availability && String(item.dispo || '') !== f.availability) return false;
  return true;
}

function _npcDamageAverage(formula = '') {
  const match = String(formula).toLowerCase().match(/(\d*)d(\d+)(?:\s*([+-])\s*(\d+))?/);
  if (!match) return parseFloat(formula) || 0;
  const count = parseInt(match[1], 10) || 1;
  const faces = parseInt(match[2], 10) || 0;
  const flat = (parseInt(match[4], 10) || 0) * (match[3] === '-' ? -1 : 1);
  return count * (faces + 1) / 2 + flat;
}

function _npcSortEquipItems(items, sort) {
  const list = [...items];
  const byName = (a, b) => (a.nom || '').localeCompare(b.nom || '', 'fr', { sensitivity: 'base' });
  if (sort === 'rarity') return list.sort((a, b) => _npcRarityValue(b) - _npcRarityValue(a) || byName(a, b));
  if (sort === 'damage') return list.sort((a, b) => _npcDamageAverage(b.degats) - _npcDamageAverage(a.degats) || byName(a, b));
  if (sort === 'ca') return list.sort((a, b) => ((parseInt(b.ca) || 0) + (parseInt(b.caBonus) || 0)) - ((parseInt(a.ca) || 0) + (parseInt(a.caBonus) || 0)) || byName(a, b));
  if (sort === 'price_asc') return list.sort((a, b) => (parseFloat(a.prix) || 0) - (parseFloat(b.prix) || 0) || byName(a, b));
  if (sort === 'price_desc') return list.sort((a, b) => (parseFloat(b.prix) || 0) - (parseFloat(a.prix) || 0) || byName(a, b));
  return list.sort(byName);
}

const _npcFacetOptions = (values, current, label, valueLabel = value => value) => `
  <option value="">${_esc(label)}</option>
  ${values.map(value => `<option value="${_esc(value)}" ${String(value) === String(current) ? 'selected' : ''}>${_esc(valueLabel(value))}</option>`).join('')}`;
const _npcStatLabel = key => NPC_STAT_LABELS[key] || key;
const _npcStatTone = key => {
  const normalized = normalizeStatKey(key);
  return NPC_STATS.some(stat => stat.key === normalized) ? `stat-tone stat-${normalized}` : '';
};
const _npcDerivedTone = key => ({
  pvMaxBonus: 'derived-tone derived-pv',
  pmMaxBonus: 'derived-tone derived-pm',
  vitesseBonus: 'derived-tone derived-speed',
  initiativeBonus: 'derived-tone derived-init',
  caBonus: 'derived-tone derived-ca',
}[key] || '');

function _npcEquipCardHtml(item, def, current, npcId, slot) {
  const built = buildEquippedItemFromInventory(def.slot, item, null) || { ...item };
  const preview = { ...item, ...built };
  const rarity = _npcRarityMeta(item);
  const image = item.image || item.imageUrl || '';
  const selected = current?.itemId === item.id;
  const types = _npcEquipTypes(item, def);
  const stats = _npcEquipStats(item);
  const traits = _getTraits(item) || [];
  const derived = [
    ['pvMaxBonus', 'PV'], ['pmMaxBonus', 'PM'], ['vitesseBonus', 'Vit.'],
    ['initiativeBonus', 'Init.'], ['caBonus', 'CA'],
  ].flatMap(([key, label]) => {
    const value = parseInt(item[key]) || 0;
    return value ? [{ label: `${label} ${value > 0 ? '+' : ''}${value}`, cls: _npcDerivedTone(key) }] : [];
  });
  const statBonuses = NPC_STATS.flatMap(stat => {
    const value = getItemStatBonus(item, stat.key);
    return value ? [{ label: `${stat.short} ${value > 0 ? '+' : ''}${value}`, cls: _npcStatTone(stat.key) }] : [];
  });
  const skillCount = Object.values(item.skillBonuses || {}).filter(v => parseInt(v) || 0).length;
  const profileCount = Object.values(item.damageProfile || {}).reduce((sum, list) => sum + (Array.isArray(list) ? list.length : 0), 0);
  const facts = def.kind === 'weapon'
    ? [
      item.degats && { label: `🎲 ${item.degats}`, cls: 'is-damage' },
      item.toucherStat && { label: `Toucher ${_npcStatLabel(normalizeStatKey(item.toucherStat))}`, cls: _npcStatTone(item.toucherStat) },
      item.portee && { label: `Portée ${item.portee}`, cls: 'is-range' },
    ]
    : def.kind === 'armor'
      ? [((parseInt(preview.ca) || 0) + (parseInt(preview.caBonus) || 0)) && {
        label: `🛡️ CA +${(parseInt(preview.ca) || 0) + (parseInt(preview.caBonus) || 0)}`,
        cls: 'derived-tone derived-ca',
      }]
      : [];
  const extra = [
    ...statBonuses,
    ...derived,
    skillCount ? { label: `${plural(skillCount, 'compétence')}`, cls: 'is-skill' } : null,
    profileCount ? { label: `${plural(profileCount, 'protection')}`, cls: 'is-protection' } : null,
  ].filter(Boolean);
  const effect = item.particularite || item.effet || item.description || '';
  const commerce = [item.dispo, item.prix != null && item.prix !== '' ? `${item.prix} 🪙` : ''].filter(Boolean).join(' · ');
  return `
    <button type="button" class="npc-equip-result${selected ? ' is-selected' : ''}"
      style="--equip-accent:${_esc(rarity.color || '#4f8cff')}"
      data-action="npcPickEquipItem" data-npc-id="${_esc(npcId)}" data-slot="${_esc(slot)}" data-item-id="${_esc(item.id)}">
      <span class="npc-equip-result-visual ${image ? 'has-image' : ''}">
        ${image ? `<img src="${_esc(image)}" alt="">` : `<span>${def.icon}</span>`}
      </span>
      <span class="npc-equip-result-body">
        <span class="npc-equip-result-top">
          <span class="npc-equip-result-main">
            <strong>${_esc(item.nom || 'Objet sans nom')}</strong>
            <small>${_esc([types.slice(0, 2).join(' · ') || 'Équipement compatible', commerce].filter(Boolean).join(' · '))}</small>
          </span>
          ${rarity.name ? `<span class="npc-equip-rarity" style="--rarity:${_esc(rarity.color || '#9ca3af')}">${_esc(rarity.name)}</span>` : ''}
        </span>
        ${facts.filter(Boolean).length ? `<span class="npc-equip-result-facts">${facts.filter(Boolean).map(fact => `<b class="${fact.cls || ''}">${_esc(fact.label)}</b>`).join('')}</span>` : ''}
        ${extra.length ? `<span class="npc-eq-badges">${extra.slice(0, 9).map(entry => `<span class="npc-eq-badge ${entry.cls || ''}">${_esc(entry.label)}</span>`).join('')}</span>` : '<span class="npc-equip-no-bonus">Aucun bonus direct</span>'}
        ${(stats.length || traits.length) ? `<span class="npc-equip-result-tags">
          ${stats.slice(0, 4).map(stat => `<i class="${_npcStatTone(stat)}">${_esc(_npcStatLabel(stat))}</i>`).join('')}
          ${traits.slice(0, 3).map(trait => `<i>${_esc(trait)}</i>`).join('')}
          ${stats.length + traits.length > 7 ? `<i>+${stats.length + traits.length - 7}</i>` : ''}
        </span>` : ''}
        ${effect ? `<span class="npc-equip-result-effect">${_esc(effect)}</span>` : ''}
      </span>
      <span class="npc-equip-result-cta">${selected ? '✓ Équipé' : 'Équiper'}</span>
    </button>`;
}

function _npcEquipPickerTitle() {
  const def = NPC_EQUIP_SLOTS.find(s => s.slot === _equipPickerState.slot);
  return `Équiper ${def?.slot || 'PNJ'}`;
}

function _renderEquipPickerHtml() {
  const { npcId, slot, q, filters, sort, filtersOpen } = _equipPickerState;
  const n = _npcs.find(x => x.id === npcId);
  const def = NPC_EQUIP_SLOTS.find(s => s.slot === slot);
  if (!n || !def) return '<div class="npc-equip-picker-empty">Emplacement introuvable.</div>';

  const equip = n.equipement || {};
  const current = equip[slot] || null;
  const all = _shopItemsForSlot(def);
  const facets = _npcEquipFacetData(all, def);
  const filtered = _npcSortEquipItems(all.filter(item => _npcEquipMatchesFilters(item, def, _equipPickerState)), sort);
  const shown = filtered.slice(0, 80);
  const more = Math.max(0, filtered.length - shown.length);
  const activeFilters = Object.entries(filters || {}).filter(([, value]) => value);

  return `
    <div class="npc-equip-picker theme-night">
      <div class="npc-equip-picker-head">
        <div>
          <div class="npc-equip-picker-slot">${def.icon} ${_esc(def.slot)}</div>
          <div class="npc-equip-picker-current">${current ? `Actuel : <b>${_esc(current.nom || 'Objet équipé')}</b>` : 'Aucun objet équipé'}</div>
        </div>
        <div class="npc-equip-picker-head-actions">
          <button type="button" class="btn btn-outline btn-sm" data-action="npcOpenManualEquip"
            data-npc-id="${_esc(npcId)}" data-slot="${_esc(slot)}">${current ? 'Personnaliser' : 'Créer manuellement'}</button>
          ${current ? `<button type="button" class="btn btn-outline btn-sm is-danger" data-action="npcClearEquipSlot"
            data-npc-id="${_esc(npcId)}" data-slot="${_esc(slot)}">Retirer</button>` : ''}
        </div>
      </div>

      <div class="npc-equip-picker-searchrow">
        <span aria-hidden="true">🔎</span>
        <input class="input-field npc-equip-search" data-input="npcEquipPickerSearch"
          value="${_esc(q || '')}" placeholder="Nom, effet, compétence, trait…" autocomplete="off">
        ${q ? `<button type="button" data-action="npcEquipPickerClearSearch" title="Effacer la recherche">✕</button>` : ''}
      </div>

      <div class="npc-equip-filter-panel${filtersOpen ? '' : ' is-collapsed'}">
        <div class="npc-equip-filter-head">
          <button type="button" class="npc-equip-filter-toggle" data-action="npcEquipPickerToggleFilters" aria-expanded="${filtersOpen ? 'true' : 'false'}">
            <span>${filtersOpen ? '▾' : '▸'}</span><strong>Filtres${activeFilters.length ? ` · ${plural(activeFilters.length, 'actif')}` : ''}</strong>
          </button>
          ${filtersOpen ? (activeFilters.length ? `<button type="button" data-action="npcEquipPickerReset">Tout réinitialiser</button>` : '<span>Combine plusieurs critères</span>') : '<span>Type, rareté, stats, dégâts…</span>'}
        </div>
        ${filtersOpen ? `<div class="npc-equip-filter-grid">
          <label><span>Type</span><select data-change="npcEquipPickerFilter" data-filter="type">${_npcFacetOptions(facets.types, filters.type, 'Tous les types')}</select></label>
          <label><span>Rareté</span><select data-change="npcEquipPickerFilter" data-filter="rarity">
            <option value="">Toutes les raretés</option>
            ${facets.rarities.map(value => { const rarity = _rarities.find(r => r.value === value); return `<option value="${value}" ${String(value) === String(filters.rarity) ? 'selected' : ''}>${_esc(rarity?.name || RARETE_NAMES[value] || `Rareté ${value}`)}</option>`; }).join('')}
          </select></label>
          <label><span>Caractéristique</span><select data-change="npcEquipPickerFilter" data-filter="stat">${_npcFacetOptions(facets.stats, filters.stat, 'Toutes les caractéristiques', _npcStatLabel)}</select></label>
          ${def.kind === 'weapon' ? `<label><span>Dégâts</span><select data-change="npcEquipPickerFilter" data-filter="damage">${_npcFacetOptions(facets.damages, filters.damage, 'Toutes les formules')}</select></label>` : ''}
          <label><span>Trait</span><select data-change="npcEquipPickerFilter" data-filter="trait">${_npcFacetOptions(facets.traits, filters.trait, 'Tous les traits')}</select></label>
          <label><span>Atout</span><select data-change="npcEquipPickerFilter" data-filter="feature">
            <option value="">Tous les atouts</option>
            ${facets.features.map(value => `<option value="${_esc(value)}" ${value === filters.feature ? 'selected' : ''}>${_esc(_npcEquipFeatureLabels[value] || value)}</option>`).join('')}
          </select></label>
          ${facets.availabilities.length ? `<label><span>Disponibilité</span><select data-change="npcEquipPickerFilter" data-filter="availability">${_npcFacetOptions(facets.availabilities, filters.availability, 'Toutes les disponibilités')}</select></label>` : ''}
          <label><span>Trier</span><select data-change="npcEquipPickerSort">
            <option value="name" ${sort === 'name' ? 'selected' : ''}>Nom A → Z</option>
            <option value="rarity" ${sort === 'rarity' ? 'selected' : ''}>Rareté décroissante</option>
            ${def.kind === 'weapon' ? `<option value="damage" ${sort === 'damage' ? 'selected' : ''}>Dégâts moyens</option>` : ''}
            ${def.kind === 'armor' ? `<option value="ca" ${sort === 'ca' ? 'selected' : ''}>CA décroissante</option>` : ''}
            <option value="price_asc" ${sort === 'price_asc' ? 'selected' : ''}>Prix croissant</option>
            <option value="price_desc" ${sort === 'price_desc' ? 'selected' : ''}>Prix décroissant</option>
          </select></label>
        </div>` : ''}
      </div>
      <div class="npc-equip-picker-meta">
        <strong>${filtered.length}</strong> objet${filtered.length !== 1 ? 's' : ''} trouvé${filtered.length !== 1 ? 's' : ''} sur ${all.length}
        ${more ? `<span>${more} autres disponibles en affinant la recherche</span>` : ''}
      </div>

      <div class="npc-equip-results">
        ${shown.length ? shown.map(item => _npcEquipCardHtml(item, def, current, npcId, slot)).join('') : `
          <div class="npc-equip-picker-empty">
            <b>Aucun objet ne correspond à tous ces critères.</b>
            <span>Retire un filtre, change la recherche ou crée cet équipement manuellement.</span>
            <button type="button" class="btn btn-outline btn-sm" data-action="npcEquipPickerReset">Réinitialiser les filtres</button>
          </div>`}
      </div>
    </div>`;
}

// La boutique est déjà mutualisée par le cache de session. Ne jamais amorcer
// les centaines d'articles à la simple consultation d'un dossier ou d'un combat.
let _catalogueRequest = 0;
async function _loadNpcCatalogue(control) {
  if (_npcIsPlayerView() || !control) return false;
  const adventure = STATE.adventure?.id;
  const request = ++_catalogueRequest;
  const [items, formats, types] = await Promise.all([
    loadCollection('shop', { throwOnError: true }).catch(() => null),
    loadWeaponFormats().catch(() => []),
    loadDamageTypes().catch(() => []),
  ]);
  if (request !== _catalogueRequest || !control.isConnected || control.dataset.npcId !== _activeId
      || STATE.currentPage !== 'npcs' || STATE.adventure?.id !== adventure || _npcIsPlayerView()) return false;
  _shopItems = (items || []).slice().sort((a, b) => (a.nom || '').localeCompare(b.nom || '', 'fr'));
  _shopWeapons = _shopItems.filter(_isShopWeapon);
  _weaponFormats = formats || [];
  _damageTypes = types || [];
  if (!items) showNotif('Boutique indisponible. Tu peux toujours créer un équipement personnalisé.', 'warning');
  return true;
}

async function _npcOpenEquipPicker(btn) {
  if (!await _loadNpcCatalogue(btn)) return;
  _equipPickerState = {
    npcId: btn.dataset.npcId || '', slot: btn.dataset.slot || '', q: '', sort: 'name',
    filtersOpen: !window.matchMedia?.('(max-width: 560px)').matches,
    filters: { type: '', rarity: '', stat: '', damage: '', trait: '', feature: '', availability: '' },
  };
  openModal(_npcEquipPickerTitle(), _renderEquipPickerHtml(), { subtitle: 'Catalogue compatible et équipement personnalisé' });
  requestAnimationFrame(() => document.querySelector('.npc-equip-search')?.focus());
}

function _npcRerenderEquipPicker({ focusSearch = false, caret = null } = {}) {
  updateModalContent(_npcEquipPickerTitle(), _renderEquipPickerHtml(), { subtitle: 'Catalogue compatible et équipement personnalisé' });
  if (!focusSearch) return;
  requestAnimationFrame(() => {
    const next = document.querySelector('.npc-equip-search');
    if (!next) return;
    next.focus();
    if (caret != null) try { next.setSelectionRange(caret, caret); } catch { /* input sans sélection (type number…) */ }
  });
}

function _npcEquipPickerSearch(el) {
  if (!el) return;
  const caret = el.selectionStart || 0;
  _equipPickerState.q = el.value || '';
  _npcRerenderEquipPicker({ focusSearch: true, caret });
}

function _npcEquipPickerFilter(el) {
  const key = el?.dataset?.filter;
  if (!key || !(key in (_equipPickerState.filters || {}))) return;
  _equipPickerState.filters[key] = el.value || '';
  _npcRerenderEquipPicker();
}

function _npcEquipPickerSort(el) {
  _equipPickerState.sort = el?.value || 'name';
  _npcRerenderEquipPicker();
}

function _npcEquipPickerToggleFilters() {
  _equipPickerState.filtersOpen = !_equipPickerState.filtersOpen;
  _npcRerenderEquipPicker();
}

function _npcEquipPickerReset({ keepSearch = false } = {}) {
  if (!keepSearch) _equipPickerState.q = '';
  _equipPickerState.filters = { type: '', rarity: '', stat: '', damage: '', trait: '', feature: '', availability: '' };
  _equipPickerState.sort = 'name';
  _npcRerenderEquipPicker({ focusSearch: keepSearch });
}

function _npcEquipPickerClearSearch() {
  _equipPickerState.q = '';
  _npcRerenderEquipPicker({ focusSearch: true, caret: 0 });
}

const _npcManualInput = (id, label, value = '', opts = '', cls = '') => `
  <label class="npc-manual-field ${cls}"><span>${_esc(label)}</span><input id="${id}" value="${_esc(value ?? '')}" ${opts}></label>`;
const _npcManualNumber = (id, label, value = 0, cls = '') => _npcManualInput(id, label, value || '', 'type="number" step="1"', cls);
const _npcManualStatOptions = (selected = '', emptyLabel = 'Aucune') => `
  <option value="">${_esc(emptyLabel)}</option>
  ${NPC_STATS.map(stat => `<option value="${stat.key}" ${stat.key === selected ? 'selected' : ''}>${stat.short} · ${_esc(NPC_STAT_LABELS[stat.key])}</option>`).join('')}`;
const _npcManualCheckedValues = name => [...document.querySelectorAll(`input[name="${name}"]:checked`)].map(input => input.value).filter(Boolean);

function _npcManualInitialItem(n, slot) {
  const equipped = n?.equipement?.[slot] || {};
  const source = equipped.itemId ? _shopItems.find(item => item.id === equipped.itemId) : null;
  return { ...(source || {}), ...equipped };
}

function _npcManualProfileField(key, label, current = []) {
  const selected = new Set(Array.isArray(current) ? current : []);
  return `
    <fieldset class="npc-manual-profile-field">
      <legend>${_esc(label)}</legend>
      <div class="npc-manual-profile-options">
        ${_damageTypes.map(type => `<label><input type="checkbox" name="npc-manual-profile-${key}" value="${_esc(type.id)}" ${selected.has(type.id) ? 'checked' : ''}><span>${type.icon || ''} ${_esc(type.label || type.id)}</span></label>`).join('')}
      </div>
    </fieldset>`;
}

function _renderManualEquipHtml(n, def, item) {
  const rarityValue = _npcRarityValue(item);
  const damageStats = new Set(Array.isArray(item.degatsStats) && item.degatsStats.length
    ? item.degatsStats.map(normalizeStatKey) : [normalizeStatKey(item.degatsStat || item.statAttaque)].filter(Boolean));
  const traits = (_getTraits(item) || []).join('\n');
  const skills = Object.entries(item.skillBonuses || {}).map(([name, value]) => `${name}: ${value}`).join('\n');
  const armorTypes = _npcUnique([...getArmorTypeOptions({ includeDisabled: false }), item.typeArmure]);
  const formats = _npcUnique([..._weaponFormats.map(format => format.label), item.format]);
  const rarityChoices = _rarities.length ? _rarities : [1, 2, 3, 4, 5].map(value => ({ value, name: RARETE_NAMES[value] || `Rareté ${value}` }));
  const bonusStep = def.kind === 'bijou' ? 2 : 3;
  const traitsStep = bonusStep + 1;
  const profileStep = traitsStep + 1;
  const weaponFields = def.kind === 'weapon' ? `
    <section class="npc-manual-section is-slot-specific">
      <div class="npc-manual-section-head"><span>2</span><div><b>Attaque de l’arme</b><small>Ces valeurs alimentent directement le VTT.</small></div></div>
      <div class="npc-manual-grid npc-manual-grid--weapon">
        <label class="npc-manual-field"><span>Type d’arme</span><select id="npc-manual-format">
          <option value="">Format libre / non défini</option>
          ${formats.map(value => `<option value="${_esc(value)}" ${value === item.format ? 'selected' : ''}>${_esc(value)}</option>`).join('')}
        </select></label>
        ${_npcManualInput('npc-manual-subtype', 'Type d’arme', item.sousType || item.typeArme || '', 'placeholder="Épée, arc, bâton…"')}
        ${_npcManualInput('npc-manual-damage', 'Formule de dégâts', item.degats || '', 'placeholder="1d8+2"')}
        ${_npcManualNumber('npc-manual-range', 'Portée (cases)', parseInt(item.portee, 10) || 1)}
        <label class="npc-manual-field"><span>Caractéristique de toucher</span><select id="npc-manual-touch-stat">${_npcManualStatOptions(item.toucherStat || item.statAttaque || '')}</select></label>
        <label class="npc-manual-field"><span>Type de dégâts imposé</span><select id="npc-manual-damage-type">
          <option value="">Automatique selon le format</option>
          ${_damageTypes.map(type => `<option value="${_esc(type.id)}" ${type.id === (item.damageTypeId || item.elementId) ? 'selected' : ''}>${type.icon || ''} ${_esc(type.label || type.id)}</option>`).join('')}
        </select></label>
      </div>
      <fieldset class="npc-manual-stat-picks"><legend>Caractéristiques ajoutées aux dégâts</legend>
        ${NPC_STATS.map(stat => `<label class="${_npcStatTone(stat.key)}"><input type="checkbox" name="npc-manual-damage-stat" value="${stat.key}" ${damageStats.has(stat.key) ? 'checked' : ''}><span><b>${stat.short}</b><small>${_esc(NPC_STAT_LABELS[stat.key])}</small></span></label>`).join('')}
      </fieldset>
    </section>` : '';
  const armorFields = def.kind === 'armor' ? `
    <section class="npc-manual-section is-slot-specific">
      <div class="npc-manual-section-head"><span>2</span><div><b>Protection de l’armure</b><small>Le type participe aux bonus de set de l’aventure.</small></div></div>
      <div class="npc-manual-grid">
        <label class="npc-manual-field"><span>Type d’armure</span><select id="npc-manual-armor-type">
          <option value="">Sans type de set</option>
          ${armorTypes.map(value => `<option value="${_esc(value)}" ${value === item.typeArmure ? 'selected' : ''}>${_esc(value)}</option>`).join('')}
        </select></label>
        ${_npcManualNumber('npc-manual-ca', 'CA de l’armure', parseInt(item.ca, 10) || 0)}
      </div>
    </section>` : '';
  return `
    <form class="npc-equip-manual theme-night" data-npc-id="${_esc(n.id)}" data-slot="${_esc(def.slot)}">
      <div class="npc-manual-intro">
        <span class="npc-manual-intro-icon">${def.icon}</span>
        <div><b>${_esc(def.slot)}</b><span>Équipement propre à ${_esc(n.nom || 'ce PNJ')} · aucun article boutique ne sera créé.</span></div>
      </div>

      <section class="npc-manual-section">
        <div class="npc-manual-section-head"><span>1</span><div><b>Identité</b><small>Ce que tu retrouveras immédiatement sur la fiche.</small></div></div>
        <div class="npc-manual-grid">
          ${_npcManualInput('npc-manual-name', 'Nom de l’équipement', item.nom || '', 'required placeholder="Nom obligatoire"')}
          <label class="npc-manual-field"><span>Rareté</span><select id="npc-manual-rarity">
            <option value="">Non définie</option>
            ${rarityChoices.map(rarity => `<option value="${rarity.value}" ${rarity.value === rarityValue ? 'selected' : ''}>${_esc(rarity.name)}</option>`).join('')}
          </select></label>
        </div>
      </section>

      ${weaponFields}${armorFields}

      <section class="npc-manual-section">
        <div class="npc-manual-section-head"><span>${bonusStep}</span><div><b>Bonus</b><small>Valeurs ajoutées tant que l’objet reste équipé.</small></div></div>
        <div class="npc-manual-subtitle">Caractéristiques</div>
        <div class="npc-manual-bonus-grid">
          ${NPC_STATS.map(stat => _npcManualNumber(`npc-manual-stat-${stat.key}`, `${stat.short} · ${NPC_STAT_LABELS[stat.key]}`, getItemStatBonus(item, stat.key), _npcStatTone(stat.key))).join('')}
        </div>
        <div class="npc-manual-subtitle">Valeurs dérivées</div>
        <div class="npc-manual-bonus-grid">
          ${_npcManualNumber('npc-manual-pv', 'PV max', parseInt(item.pvMaxBonus) || 0, 'derived-tone derived-pv')}
          ${_npcManualNumber('npc-manual-pm', 'PM max', parseInt(item.pmMaxBonus) || 0, 'derived-tone derived-pm')}
          ${_npcManualNumber('npc-manual-speed', 'Vitesse', parseInt(item.vitesseBonus) || 0, 'derived-tone derived-speed')}
          ${_npcManualNumber('npc-manual-init', 'Initiative', parseInt(item.initiativeBonus) || 0, 'derived-tone derived-init')}
          ${_npcManualNumber('npc-manual-ca-bonus', 'CA supplémentaire', parseInt(item.caBonus) || 0, 'derived-tone derived-ca')}
        </div>
        <label class="npc-manual-field is-wide"><span>Bonus de compétences</span><textarea id="npc-manual-skills" rows="3" placeholder="Perception: 2&#10;Intimidation: 1">${_esc(skills)}</textarea><small>Une compétence par ligne, sous la forme Nom: bonus.</small></label>
      </section>

      <section class="npc-manual-section">
        <div class="npc-manual-section-head"><span>${traitsStep}</span><div><b>Traits et effet</b><small>Informations visibles sur la carte équipée.</small></div></div>
        <div class="npc-manual-grid">
          <label class="npc-manual-field"><span>Traits</span><textarea id="npc-manual-traits" rows="4" placeholder="Un trait par ligne">${_esc(traits)}</textarea></label>
          <label class="npc-manual-field"><span>Effet / particularité</span><textarea id="npc-manual-effect" rows="4" placeholder="Réaction, passif, condition…">${_esc(item.particularite || item.effet || item.description || '')}</textarea></label>
        </div>
      </section>

      <details class="npc-manual-section npc-manual-profiles" ${item.damageProfile ? 'open' : ''}>
        <summary><span>${profileStep}</span><div><b>Interactions de dégâts</b><small>Optionnel · résistances, immunités, absorptions et faiblesses.</small></div></summary>
        <div class="npc-manual-profile-grid">
          ${_npcManualProfileField('resistances', 'Résistances', item.damageProfile?.resistances)}
          ${_npcManualProfileField('immunites', 'Immunités', item.damageProfile?.immunites)}
          ${_npcManualProfileField('absorptions', 'Absorptions', item.damageProfile?.absorptions)}
          ${_npcManualProfileField('faiblesses', 'Faiblesses', item.damageProfile?.faiblesses)}
        </div>
      </details>

      <div class="npc-manual-footer">
        <button type="button" class="btn btn-outline" data-action="npcManualEquipCancel">Retour au catalogue</button>
        <button type="button" class="btn btn-gold" data-action="npcSaveManualEquip" data-npc-id="${_esc(n.id)}" data-slot="${_esc(def.slot)}">Enregistrer et équiper</button>
      </div>
    </form>`;
}

function _npcOpenManualEquip(btn) {
  if (!STATE.isAdmin || !btn) return;
  const n = _npcs.find(entry => entry.id === btn.dataset.npcId);
  const def = NPC_EQUIP_SLOTS.find(entry => entry.slot === btn.dataset.slot);
  if (!n || !def) return;
  const item = _npcManualInitialItem(n, def.slot);
  pushModal(`Créer · ${def.slot}`, _renderManualEquipHtml(n, def, item), () => _npcRerenderEquipPicker(), {
    subtitle: 'Équipement personnalisé du PNJ',
  });
  requestAnimationFrame(() => document.getElementById('npc-manual-name')?.focus());
}

function _npcParseSkillBonuses(value = '') {
  const result = {};
  String(value).split(/\r?\n|;/).forEach(line => {
    const match = line.trim().match(/^(.+?)\s*[:=]\s*([+-]?\d+)$/);
    if (!match) return;
    const amount = parseInt(match[2], 10) || 0;
    if (amount) result[match[1].trim()] = amount;
  });
  return result;
}

const _npcManualNum = id => parseInt(document.getElementById(id)?.value, 10) || 0;

async function _npcSaveManualEquip(btn) {
  if (!STATE.isAdmin || !btn) return;
  const n = _npcs.find(entry => entry.id === btn.dataset.npcId);
  const def = NPC_EQUIP_SLOTS.find(entry => entry.slot === btn.dataset.slot);
  const nameInput = document.getElementById('npc-manual-name');
  const name = nameInput?.value?.trim() || '';
  if (!n || !def) return;
  if (!name) {
    showNotif('Donne un nom à cet équipement.', 'warning');
    nameInput?.focus();
    return;
  }

  const previous = _npcManualInitialItem(n, def.slot);
  const statAliases = { force: 'fo', dexterite: 'dex', constitution: 'co', intelligence: 'in', sagesse: 'sa', charisme: 'ch' };
  const item = {
    nom: name,
    itemId: '',
    manual: true,
    rarete: _npcManualNum('npc-manual-rarity') || '',
    traits: String(document.getElementById('npc-manual-traits')?.value || '').split(/\r?\n/).map(v => v.trim()).filter(Boolean),
    particularite: document.getElementById('npc-manual-effect')?.value?.trim() || '',
    skillBonuses: _npcParseSkillBonuses(document.getElementById('npc-manual-skills')?.value || ''),
    pvMaxBonus: _npcManualNum('npc-manual-pv'),
    pmMaxBonus: _npcManualNum('npc-manual-pm'),
    vitesseBonus: _npcManualNum('npc-manual-speed'),
    initiativeBonus: _npcManualNum('npc-manual-init'),
    caBonus: _npcManualNum('npc-manual-ca-bonus'),
    image: previous.image || '',
    actions: Array.isArray(previous.actions) ? previous.actions.map(action => ({ ...action })) : [],
  };
  NPC_STATS.forEach(stat => { item[statAliases[stat.key]] = _npcManualNum(`npc-manual-stat-${stat.key}`); });
  const damageProfile = {};
  ['resistances', 'immunites', 'absorptions', 'faiblesses'].forEach(key => {
    const values = _npcManualCheckedValues(`npc-manual-profile-${key}`);
    if (values.length) damageProfile[key] = values;
  });
  if (Object.keys(damageProfile).length) item.damageProfile = damageProfile;

  if (def.kind === 'weapon') {
    item.format = document.getElementById('npc-manual-format')?.value || '';
    item.formatId = _weaponFormats.find(format => format.label === item.format)?.id || '';
    item.sousType = document.getElementById('npc-manual-subtype')?.value?.trim() || '';
    item.typeArme = item.sousType;
    item.degats = document.getElementById('npc-manual-damage')?.value?.trim() || '';
    item.portee = Math.max(0, _npcManualNum('npc-manual-range'));
    item.toucherStat = document.getElementById('npc-manual-touch-stat')?.value || '';
    item.damageTypeId = document.getElementById('npc-manual-damage-type')?.value || '';
    item.degatsStats = [...document.querySelectorAll('input[name="npc-manual-damage-stat"]:checked')].map(input => input.value);
    item.degatsStat = item.degatsStats[0] || '';
    item.statAttaque = item.toucherStat || item.degatsStat || '';
  } else if (def.kind === 'armor') {
    item.typeArmure = document.getElementById('npc-manual-armor-type')?.value || '';
    item.slotArmure = def.armVal || def.slot;
    item.ca = _npcManualNum('npc-manual-ca');
  } else {
    item.slotBijou = def.slot;
  }

  const equip = { ...(n.equipement || {}), [def.slot]: item };
  const statsBonus = computeEquipStatsBonus(equip);
  if (!(await trySave('npcs', n.id, { equipement: equip, statsBonus }))) return;
  n.equipement = equip;
  n.statsBonus = statsBonus;
  showNotif(`${name} équipé sur ${def.slot}.`, 'success');
  popModal();
  closeModal();
  _refreshActivePanel();
}

function _npcBonusChips(item = {}, def = {}) {
  const chips = [];
  if (def.kind === 'weapon' && item.format) chips.push({ lbl: item.format, cls: '' });
  const rarity = _npcRarityMeta(item);
  if (rarity.name) chips.push({ lbl: rarity.name, cls: 'rarity' });
  if (item.manual) chips.push({ lbl: 'Personnalisé', cls: 'manual' });
  // Le type d'armure est déjà affiché dans l'en-tête de la carte : ne pas le
  // répéter dans les bonus juste en dessous.
  const caTotal = (parseInt(item.ca) || 0) + (parseInt(item.caBonus) || 0);
  if (caTotal) chips.push({ lbl: `CA ${caTotal > 0 ? '+' : ''}${caTotal}`, cls: 'derived-tone derived-ca' });
  NPC_STATS.forEach(s => {
    let v = 0;
    try { v = getItemStatBonus(item, s.key); } catch (err) { console.debug('[npcs] bonus de stat d’objet', err); }
    if (v) chips.push({ lbl: `${s.short} ${v > 0 ? '+' : ''}${v}`, cls: `${v > 0 ? 'pos' : 'neg'} ${_npcStatTone(s.key)}` });
  });
  [['pvMaxBonus', 'PV'], ['pmMaxBonus', 'PM'], ['vitesseBonus', 'Vit.'], ['initiativeBonus', 'Init.']].forEach(([key, label]) => {
    const v = parseInt(item[key]) || 0;
    if (v) chips.push({ lbl: `${label} ${v > 0 ? '+' : ''}${v}`, cls: _npcDerivedTone(key) });
  });
  return chips.map(chip => `<span class="badge-chip ${chip.cls || ''}"${chip.style || ''}>${_esc(chip.lbl)}</span>`).join('');
}

function _npcDisplayTraits(item = {}) {
  return (_getTraits?.(item) || [])
    .map(trait => String(trait || '').trim())
    .filter(trait => trait && !['-', '--', '—'].includes(trait));
}

function _npcWeaponParts(n, item = {}) {
  const dmgStats = Array.isArray(item.degatsStats) && item.degatsStats.length
    ? item.degatsStats
    : [item.degatsStat || item.statAttaque || 'force'];
  const touchStat = item.toucherStats?.[0] || item.toucherStat || item.statAttaque || dmgStats[0] || 'force';
  const setBonus = getArmorSetData({ equipement: n?.equipement || {} }).modifiers?.toucherBonus || 0;
  const touch = _npcEffectiveMod(n, touchStat) + setBonus;
  const dmgMod = dmgStats.reduce((sum, key) => sum + _npcEffectiveMod(n, key), 0);
  const dice = item.degats || '2d4';
  return {
    touchRoll: `1d20${touch ? _signedNum(touch) : ''}`,
    damageRoll: `${dice}${dmgMod ? _signedNum(dmgMod) : ''}`,
    touchSub: `${statShortNpc(touchStat)}${setBonus ? ` - Set ${_signedNum(setBonus)}` : ''}`,
    damageSub: dmgStats.map(statShortNpc).join('+'),
    range: parseInt(item.portee, 10) || 1,
  };
}

function _renderNpcEquip(n, equip = {}) {
  const set = getArmorSetData({ equipement: equip });
  const setText = getArmorSetChipText(set);
  const slot = def => {
    const filled = !!equip[def.slot]?.nom;
    const fallback = !filled && def.slot === 'Main principale';
    const item = fallback ? (_npcWeaponInfo(n).weapon || {}) : equip[def.slot] || {};
    const name = fallback ? (item.nom || 'Poings') : item.nom || '';
    const image = item.image || item.imageUrl;
    const slotAttrs = `data-npc-id="${_esc(n.id)}" data-slot="${_esc(def.slot)}"`;
    const icon = def.kind === 'weapon' ? 'sword' : def.kind === 'armor' ? 'shield' : 'jewel';
    const parts = name && def.kind === 'weapon' ? _npcWeaponParts(n, item) : null;
    const traits = _npcDisplayTraits(item);
    const type = item.typeArmure && (getArmorTypeMeta(item.typeArmure)?.label || item.typeArmure);
    return `<article class="npc-rd-slot${name ? '' : ' is-empty'}">
      <div class="npc-rd-slot-line">
        <button type="button" class="npc-rd-slot-pick" data-action="npcOpenEquipPicker" ${slotAttrs} title="${filled ? 'Changer' : 'Équiper'} · ${_esc(def.slot)}">
          <span class="npc-rd-item-thumb">${image ? `<img loading="lazy" decoding="async" src="${_esc(image)}" alt="">` : _npcUiIcon(icon)}</span>
          <span><small>${_esc(def.slot)}${type ? ` · ${_esc(type)}` : ''}${fallback ? ' · Par défaut' : ''}</small>
          <b>${_esc(name || 'Équiper')}</b></span>${_npcUiIcon(filled ? 'edit' : 'plus')}
        </button>
        ${filled ? `<button type="button" class="npc-rd-slot-clear" title="Déséquiper" aria-label="Déséquiper ${_esc(name)}" data-action="npcClearEquipSlot" ${slotAttrs}>${_npcUiIcon('close')}</button>` : ''}
      </div>
      ${parts ? `<dl class="npc-rd-rolls">
        <div><dt>Toucher · ${_esc(parts.touchSub)}</dt><dd>${_esc(parts.touchRoll)}</dd></div>
        <div><dt>Dégâts · ${_esc(parts.damageSub)}</dt><dd>${_esc(parts.damageRoll)}</dd></div>
        <div><dt>Portée</dt><dd>${plural(parts.range, 'case')}</dd></div>
      </dl>` : ''}
      ${filled ? `<div class="npc-rd-slot-bonus">${_npcBonusChips(item, def)}</div>` : ''}
      ${item.particularite ? `<p>${_esc(item.particularite)}</p>` : ''}
      ${traits.length ? `<ul>${traits.map(trait => `<li>${_esc(trait)}</li>`).join('')}</ul>` : ''}
    </article>`;
  };
  return `<div class="npc-equipment-section">
    <div class="npc-rd-slots is-weapons">${NPC_EQUIP_SLOTS.filter(d => d.kind === 'weapon').map(slot).join('')}</div>
    <div class="npc-rd-slots">${NPC_EQUIP_SLOTS.filter(d => d.kind !== 'weapon').map(slot).join('')}</div>
    ${setText ? `<p class="npc-rd-set${set.isActive ? ' is-active' : ''}"><b>Ensemble ${set.equippedCount || 0}/${set.trackedSlots?.length || 0}</b> ${_esc(setText)}</p>` : ''}
  </div>`;
}

// Équipe / retire un objet boutique sur un slot PNJ, recalcule le bonus de stats.
async function _npcEquipSlot(el) {
  if (_npcIsPlayerView() || !el || (el.value && !await _loadNpcCatalogue(el))) return;
  await _npcApplyEquipSlot(el.dataset.npcId, el.dataset.slot, el.value);
}

async function _npcPickEquipItem(btn) {
  if (!STATE.isAdmin || !btn) return;
  await _npcApplyEquipSlot(btn.dataset.npcId, btn.dataset.slot, btn.dataset.itemId, { closePicker: true });
}

async function _npcClearEquipSlot(btn) {
  if (!STATE.isAdmin || !btn) return;
  await _npcApplyEquipSlot(btn.dataset.npcId, btn.dataset.slot, '', { closePicker: !!btn.closest('.npc-equip-picker') });
}

async function _npcApplyEquipSlot(id, slot, itemId, { closePicker = false } = {}) {
  if (!STATE.isAdmin) return;
  const n = _npcs.find(x => x.id === id); if (!n || !slot) return;
  const equip = { ...(n.equipement || {}) };
  if (!itemId) {
    delete equip[slot];
  } else {
    const item = _shopItems.find(i => i.id === itemId);
    if (!item) return;
    const built = buildEquippedItemFromInventory(slot, item, null);
    if (!built) return;
    built.itemId = item.id; // identité boutique (buildEquipped… lit item.itemId, absent ici)
    // Les PNJ n'ont pas d'inventaire source à relire plus tard : conserver ici
    // les métadonnées utiles au catalogue, au VTT et aux actions d'équipement.
    built.rarete = item.rarete || '';
    built.image = item.image || item.imageUrl || '';
    built.formatId = item.formatId || '';
    built.damageTypeId = item.damageTypeId || item.elementId || '';
    built.actions = Array.isArray(item.actions) ? item.actions.map(action => ({ ...action })) : [];
    equip[slot] = built;
  }
  const statsBonus = computeEquipStatsBonus(equip);
  const picker = closePicker && document.querySelector('.npc-equip-picker');
  if (!(await trySave('npcs', id, { equipement: equip, statsBonus }))) return;
  n.equipement = equip;
  n.statsBonus = statsBonus;
  if (STATE.currentPage !== 'npcs' || _activeId !== id) return;
  showNotif(itemId ? 'Équipement mis à jour.' : 'Emplacement vidé.', 'success');
  if (picker?.isConnected) closeModal();
  _refreshActivePanel();
}

// ── Vue MJ : tableau condensé de tous les PNJ avec stats ────────────────────
async function _npcPersistActions(n, actions) {
  const clean = Array.isArray(actions) ? actions.map(a => ({ ...a, actif: true })) : [];
  if (!(await trySave('npcs', n.id, { actions: clean }))) return;
  n.actions = clean;
  if (STATE.currentPage !== 'npcs' || _activeId !== n.id) return;
  showNotif('Actions du PNJ mises à jour.', 'success');
  _refreshActivePanel();
}

async function _npcEditAction(btn) {
  if (!STATE.isAdmin || !btn) return;
  const n = _npcs.find(x => x.id === btn.dataset.npcId);
  if (!n) return;
  const idx = parseInt(btn.dataset.idx, 10);
  const holder = { nom: n.nom || 'PNJ', actions: Array.isArray(n.actions) ? n.actions.map(a => ({ ...a })) : [] };
  const { editItemSpell } = await import('./characters/spells.js');
  editItemSpell(holder, Number.isFinite(idx) ? idx : -1, async (updated) => {
    await _npcPersistActions(n, updated?.actions || []);
  }, _npcCalcChar(n));
}

async function _npcDeleteAction(btn) {
  if (!STATE.isAdmin || !btn) return;
  const n = _npcs.find(x => x.id === btn.dataset.npcId);
  const idx = parseInt(btn.dataset.idx, 10);
  if (!n || !Number.isFinite(idx)) return;
  if (!await confirmModal('Supprimer cette action PNJ ?', { title: 'Confirmation' })) return;
  const actions = Array.isArray(n.actions) ? [...n.actions] : [];
  actions.splice(idx, 1);
  await _npcPersistActions(n, actions);
}

const _mjVitalCellInner = (v) => v == null ? '—' : String(v);
const _mjStatCellInner  = (s) => s == null ? '—'
  : `${s}<br><span style="font-size:.6rem;color:var(--text-muted)">${_modStr(s)}</span>`;

function _renderMjStatsRow(n) {
  const af    = afx(_affiniteNiveau(n));
  const stats = n.stats || {};

  const vitalCells = NPC_VITALS.map(v => `
    <td data-mj-cell="${n.id}-${v.key}"
      data-action="_mjEditField" data-npc-id="${n.id}" data-field="${v.key}"
      title="Cliquer pour modifier ${v.label}"
      style="cursor:pointer;text-align:center;padding:.4rem .25rem;font-weight:700;
      color:${n[v.key] == null ? 'var(--text-dim)' : 'var(--text)'};
      background:rgba(232,184,75,.05)">${_mjVitalCellInner(n[v.key])}</td>`).join('');

  const statCells = NPC_STATS.map(s => `
    <td data-mj-cell="${n.id}-stats.${s.key}"
      data-action="_mjEditField" data-npc-id="${n.id}" data-field="stats.${s.key}"
      title="Cliquer pour modifier ${s.short}"
      style="cursor:pointer;text-align:center;padding:.4rem .2rem;line-height:1.1;
      color:${stats[s.key] == null ? 'var(--text-dim)' : 'var(--text)'};
      background:rgba(232,184,75,.05)">${_mjStatCellInner(stats[s.key])}</td>`).join('');

  return `
    <tr style="border-bottom:1px solid rgba(255,255,255,.04)"
      data-hov-bg="rgba(255,255,255,.02)">
      <td style="padding:.35rem;text-align:left;cursor:pointer;color:var(--text);
        max-width:120px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis"
        data-action="_mjOpenNpc" data-id="${n.id}" title="Ouvrir la fiche">
        <span style="display:inline-block;width:6px;height:6px;border-radius:50%;
          background:${af.couleur};margin-right:.4rem;vertical-align:middle"></span>
        <strong>${_esc(n.nom || '?')}</strong>
      </td>
      ${vitalCells}
      ${statCells}
    </tr>`;
}

let _mjFilter = '';

function _mjFilteredNpcs() {
  return _npcs.filter(n => _npcMatchesSearch(n, _mjFilter));
}

function _renderMjStatsTbody() {
  const list = _mjFilteredNpcs();
  if (!list.length) {
    return `<tr><td colspan="${1 + NPC_VITALS.length + NPC_STATS.length}"
      style="text-align:center;padding:2rem;color:var(--text-dim);font-style:italic">
      ${_npcs.length ? `Aucun PNJ pour « ${_esc(_mjFilter)} »` : 'Aucun PNJ'}</td></tr>`;
  }
  return list.map(_renderMjStatsRow).join('');
}

function _mjStatsFilter(val) {
  _mjFilter = val || '';
  const tbody = document.querySelector('#mj-stats-table tbody');
  if (tbody) tbody.innerHTML = _renderMjStatsTbody();
}

function _openMjStatsView() {
  if (!STATE.isAdmin) return;
  _mjFilter = '';

  openModal('📊 Stats des PNJ', `
    <input id="mj-stats-search" class="input-field"
      placeholder="🔍 Rechercher par nom ou organisation…"
      data-input="_mjStatsFilter"
      style="font-size:.85rem;padding:.45rem .7rem;margin-bottom:.65rem">
    <div style="overflow-x:auto;margin:0 -.5rem">
      <table id="mj-stats-table" style="width:100%;border-collapse:collapse;font-size:.78rem">
        <thead>
          <tr style="border-bottom:1px solid var(--border);color:var(--text-muted)">
            <th style="text-align:left;padding:.4rem .35rem;font-weight:600">PNJ</th>
            ${NPC_VITALS.map(v =>
              `<th style="text-align:center;padding:.4rem .25rem;font-weight:600;width:42px"
                title="${v.label}">${v.icon}</th>`).join('')}
            ${NPC_STATS.map(s =>
              `<th style="text-align:center;padding:.4rem .2rem;font-weight:700;width:34px;
                font-size:.68rem;letter-spacing:.04em">${s.short}</th>`).join('')}
          </tr>
        </thead>
        <tbody>${_renderMjStatsTbody()}</tbody>
      </table>
    </div>
    <div style="margin-top:.65rem;font-size:.7rem;color:var(--text-dim);font-style:italic;text-align:center">
      Clic sur n'importe quelle valeur pour la modifier (Entrée = valider, Échap = annuler) <br> • Clic sur le nom d'un PNJ pour ouvrir sa fiche
    </div>
  `, { subtitle: 'Édition rapide des caractéristiques', accent: '#4f8cff' });
}


function _mjOpenNpc(id) {
  closeModal();
  selectNpc(id);
}

function _mjEditField(id, field) {
  const cell = document.querySelector(`[data-mj-cell="${id}-${field}"]`);
  if (!cell) return;

  const isStat   = field.startsWith('stats.');
  const statKey  = isStat ? field.slice(6) : null;
  const renderInner = isStat ? _mjStatCellInner : _mjVitalCellInner;
  const prevHtml = cell.innerHTML;

  const npc  = _npcs.find(n => n.id === id);
  const prev = isStat ? (npc?.stats || {})[statKey] : npc?.[field];

  const input = document.createElement('input');
  input.type  = 'number';
  input.value = prev ?? '';
  input.style.cssText = 'width:42px;text-align:center;background:var(--bg-elevated);'
    + 'border:1px solid var(--gold);color:var(--text);border-radius:4px;'
    + 'padding:1px 3px;font-size:.85rem;outline:none';
  cell.innerHTML = '';
  cell.appendChild(input);
  input.focus();
  input.select();

  const setCellContent = (val) => {
    cell.innerHTML = renderInner(val);
    cell.style.color = val == null ? 'var(--text-dim)' : 'var(--text)';
  };

  let cancelled = false;
  const save = async () => {
    if (cancelled) return;
    cancelled = true;
    const raw = input.value.trim();
    const v   = raw === '' ? null : parseInt(raw, 10);
    const newVal = (raw === '' || !Number.isFinite(v)) ? null : v;
    try {
      await updateInCol('npcs', id, { [field]: newVal });
      const idx = _npcs.findIndex(n => n.id === id);
      if (idx >= 0) {
        if (isStat) {
          _npcs[idx] = {
            ..._npcs[idx],
            stats: { ...(_npcs[idx].stats || {}), [statKey]: newVal },
          };
        } else {
          _npcs[idx] = { ..._npcs[idx], [field]: newVal };
        }
      }
      setCellContent(newVal);
      if (_activeId === id) _refreshActivePanel();
    } catch (e) {
      console.error('[mj edit]', e);
      showNotif('Erreur de sauvegarde.', 'error');
      cell.innerHTML = prevHtml;
    }
  };
  input.addEventListener('blur', save);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
    if (e.key === 'Escape') { cancelled = true; cell.innerHTML = prevHtml; input.blur(); }
  });
}

export async function deleteNpc(id) {
  try {
    const snapshot = _npcs.find(n => n.id === id);
    if (!snapshot || !STATE.isAdmin) return false;
    const toDelete = _affiPerso.filter(a => a.npcId === id);
    if (!await confirmModal(`Supprimer <b>${_esc(snapshot.nom || 'ce PNJ')}</b> et ses affinités (${toDelete.length}) ? Le tout restera récupérable 7 jours dans la corbeille de ce navigateur.`, { title:'Supprimer le PNJ',confirmLabel:'Supprimer',danger:true })) return false;
    const { trashRecord, recoverEntry } = await import('../shared/recovery.js');
    if (!_npcs.includes(snapshot)) return false;
    const entry = await trashRecord('npcs',id);
    _npcs      = _npcs.filter(n => n.id !== id);
    _affiPerso = _affiPerso.filter(a => a.npcId !== id);
    if (_activeId === id) _activeId = _npcs[0]?.id || null;
    _syncNpcRoute({ replace: true });
    showNotif('PNJ supprimé.', 'success', {
      duration: 7000,
      action: {
        label: '↶ Annuler',
        onClick: async () => {
          const {skipped} = await recoverEntry(entry);
          if (STATE.currentPage !== 'npcs' || skipped) return;
          if (!_npcs.some(n => n.id === snapshot.id)) _npcs.push(snapshot);
          toDelete.forEach(affinity => {
            if (!_affiPerso.some(item => item.id === affinity.id)) _affiPerso.push(affinity);
          });
          _activeId = id;
          _syncNpcRoute({ replace: true });
          _renderPage(document.getElementById('main-content'));
          showNotif('Suppression annulée.', 'success');
        },
      },
    });
    _renderPage(document.getElementById('main-content'));
    return true;
  } catch (e) { notifySaveError(e); return false; }
}


// ── Modal de configuration des seuils (mode valeur) ──────────────────────────
export function openAffiniteSeuilsModal() {
  if (!STATE.isAdmin) return;
  const s = _affiniteSeuils;
  const rows = SEUILS_KEYS.map((key, i) => {
    const a = AFFINITE[i];
    return `
      <div style="display:flex;align-items:center;gap:.6rem;padding:.4rem .55rem;
        background:${a.bg};border:1px solid ${a.border};border-radius:8px;margin-bottom:.4rem">
        <span style="font-size:1rem">${a.icon}</span>
        <span style="flex:1;font-size:.82rem;font-weight:600;color:${textColor(a.couleur)}">${a.label}</span>
        <span style="font-size:.7rem;color:var(--text-dim)">à partir de</span>
        <input type="number" id="afs-${key}" class="input-field" value="${s[key] ?? SEUILS_DEFAULT[key]}"
          style="width:90px;text-align:center;font-weight:700">
      </div>`;
  }).join('');

  pushModal('⚙️ Seuils d\'affinité (mode valeur)', `
    <div style="font-size:.74rem;color:var(--text-dim);margin-bottom:.7rem;line-height:1.5">
      Chaque seuil = valeur minimale (incluse) pour atteindre ce niveau.<br>
      Les seuils s'appliquent à tous les PNJ en mode valeur.
    </div>
    ${rows}
    <div style="display:flex;gap:.5rem;margin-top:.85rem">
      <button type="button" class="btn btn-gold" style="flex:1" data-action="saveAffiniteSeuils">Enregistrer</button>
      <button type="button" class="btn btn-outline btn-sm" data-action="resetAffiniteSeuils">Valeurs par défaut</button>
      <button type="button" class="btn btn-outline btn-sm" data-action="close-modal">Annuler</button>
    </div>
  `);
}

export function resetAffiniteSeuils() {
  SEUILS_KEYS.forEach(k => {
    const el = document.getElementById(`afs-${k}`);
    if (el) el.value = SEUILS_DEFAULT[k];
  });
}

export async function saveAffiniteSeuils() {
  if (!STATE.isAdmin) return;
  const next = {};
  for (const k of SEUILS_KEYS) {
    const raw = document.getElementById(`afs-${k}`)?.value;
    const v   = parseInt(raw, 10);
    next[k] = Number.isFinite(v) ? v : SEUILS_DEFAULT[k];
  }
  // Cohérence : ordre croissant strict — sinon le mapping valeur→niveau devient ambigu.
  for (let i = 1; i < SEUILS_KEYS.length; i++) {
    if (next[SEUILS_KEYS[i]] <= next[SEUILS_KEYS[i - 1]]) {
      showNotif('Les seuils doivent être strictement croissants.', 'error');
      return;
    }
  }
  await saveDoc('npc_affinites', AFFINITE_SEUILS_DOC_ID, next);
  _affiniteSeuils = next;
  closeModal();
  showNotif('Seuils enregistrés !', 'success');
  _refreshActivePanel();
  _refreshList();
}

// ══ Gestionnaire des affinités spécifiques ════════════════════════════════════
// Formulaire inline — pas de push modal enfant

function _aftEmojiGrid(selectedEmoji) {
  return EMOJI_PRESET.map(emoji => `<button type="button" class="npc-rd-emoji-option${emoji === selectedEmoji ? ' is-on' : ''}" data-emoji="${emoji}" data-action="_aftSelectEmoji" data-val="${emoji}" aria-label="Choisir ${emoji}" aria-pressed="${emoji === selectedEmoji}">${emoji}</button>`).join('');
}

function _aftColorGrid(selectedColor) {
  return AFFINITE_TYPE_PALETTE.map(hex => `<button type="button" class="npc-rd-type-swatch${hex === selectedColor ? ' is-on' : ''}" style="--sw:${hex}" data-color="${hex}" data-action="_aftSelectColor" data-val="${hex}" aria-label="Couleur ${hex}" aria-pressed="${hex === selectedColor}"></button>`).join('');
}

function _aftNormalizeHex(raw = '') {
  const value = String(raw).trim();
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(value)) return `#${[...value.slice(1)].map(char => char + char).join('')}`.toLowerCase();
  return '';
}

function _getAffiniteTypesManagerHtml() {
  const s     = _aftFormState || { editingId: '', emoji: EMOJI_PRESET[0], couleur: TYPE_COLORS[0], label: '' };
  const isEdit = !!s.editingId;
  const types = _affiniteTypeChoices();
  const typesList = types.map(type => {
    const usage = _affiPerso.filter(link => link.typeId === type.id).length;
    const builtin = type.id === DEFAULT_AFFINITE_TYPE.id;
    return `<div class="npc-rd-type-row${s.editingId === type.id ? ' is-editing' : ''}${builtin ? ' is-builtin' : ''}" style="--tc:${_esc(type.couleur || TYPE_COLORS[0])}" data-type-id="${_esc(type.id)}" data-sortable="${!builtin}">
      ${builtin ? '<span class="npc-rd-type-drag is-locked" title="Type système">••</span>' : '<span class="npc-rd-type-drag" title="Glisser pour réordonner" aria-label="Glisser pour réordonner">⠿</span>'}
      <span class="npc-rd-typechip">${_esc(type.emoji || '✨')} ${_esc(_displayText(type.label))}</span><small>${plural(usage, 'lien')}${builtin ? ' · par défaut' : ''}</small><span class="npc-rd-type-row-actions">${builtin ? '' : `<button type="button" data-action="_aftEditType" data-id="${_esc(type.id)}" title="Modifier ${_esc(type.label)}" aria-label="Modifier ${_esc(type.label)}">${_npcUiIcon('edit')}</button><button type="button" class="is-danger" data-action="deleteAffiniteType" data-id="${_esc(type.id)}" title="Supprimer ${_esc(type.label)}" aria-label="Supprimer ${_esc(type.label)}">${_npcUiIcon('trash')}</button>`}</span></div>`;
  }).join('');
  return `<div class="npc-rd-types-modal">
    <p>La nature d’une exception : Mentor, Rival, Dette… Ces mêmes types sont proposés aux joueurs pour décrire leur ressenti, avec une étiquette libre possible.</p>
    <div class="npc-rd-type-list">${typesList}</div>
    <section class="npc-rd-type-form"><header><b>${isEdit ? 'Modifier le type' : 'Nouveau type'}</b>${isEdit ? `<span>${_esc(_displayText(_affiniteTypes.find(type => type.id === s.editingId)?.label || ''))}</span>` : ''}</header>
      <div class="npc-rd-type-form-row"><div class="npc-rd-type-emoji"><label><span>Emoji</span><input id="aft-emoji-val" value="${_esc(s.emoji)}" maxlength="4" aria-label="Emoji du type"></label><details><summary>Choisir</summary><div id="aft-emoji-grid">${_aftEmojiGrid(s.emoji)}</div></details></div><label><span>Nom</span><input id="aft-label" value="${_esc(s.label)}" placeholder="Protecteur, Rival, Dette…" autocomplete="off"></label></div>
      <div class="npc-rd-type-colors"><span>Couleur</span><span id="aft-color-grid">${_aftColorGrid(s.couleur)}</span><div class="npc-rd-custom-color"><label><span>Sélecteur</span><input type="color" id="aft-color-picker" value="${_esc(s.couleur)}" data-input="_aftColorPickerInput" aria-label="Choisir une couleur personnalisée"></label><label><span>Hexadécimal</span><input type="text" id="aft-color-hex" value="${_esc(s.couleur)}" maxlength="7" spellcheck="false" data-input="_aftColorHexInput" data-change="_aftColorHexCommit" placeholder="#4f8cff"></label></div></div>
      <input type="hidden" id="aft-color" value="${_esc(s.couleur)}"><input type="hidden" id="aft-editing-id" value="${_esc(s.editingId)}">
      <footer>${isEdit ? `<button type="button" class="npc-rd-type-cancel" data-action="_aftCancelEdit">Annuler</button>` : ''}<button type="button" class="npc-rd-type-save" data-action="saveAffiniteType">${isEdit ? 'Enregistrer' : 'Ajouter le type'}</button></footer>
    </section>
  </div>`;
}

function _destroyAffiniteTypesSortable() {
  try { _affiniteTypesSortable?.destroy?.(); } catch { /* déjà détruit */ }
  _affiniteTypesSortable = null;
}

async function _persistAffiniteTypesOrder(list) {
  if (!STATE.isAdmin || !list) return;
  const ids = [...list.querySelectorAll('.npc-rd-type-row[data-sortable="true"][data-type-id]')]
    .map(row => row.dataset.typeId)
    .filter(Boolean);
  const previousIds = _affiniteTypes.map(type => type.id);
  if (ids.length !== previousIds.length || ids.every((id, index) => id === previousIds[index])) return;

  const previous = _affiniteTypes.map(type => ({ ...type }));
  const byId = new Map(previous.map(type => [type.id, type]));
  const reordered = ids.map(id => byId.get(id)).filter(Boolean)
    .map((type, index) => ({ ...type, order: (index + 1) * 10 }));
  _affiniteTypes = reordered;
  try {
    await saveDoc('npc_affinites', AFFINITE_TYPES_DOC_ID, {
      types: reordered,
      defaultsVersion: AFFINITE_TYPES_DEFAULTS_VERSION,
    });
    showNotif('Ordre des types enregistré.', 'success');
  } catch (error) {
    _affiniteTypes = previous;
    notifySaveError(error);
  }
  _refreshAffiniteTypesManager();
  _refreshActivePanel();
}

function _mountAffiniteTypesSortable() {
  _destroyAffiniteTypesSortable();
  const list = document.querySelector('.npc-rd-types-modal .npc-rd-type-list');
  if (!STATE.isAdmin || !list || list.querySelectorAll('[data-sortable="true"]').length < 2) return;
  _affiniteTypesSortable = makeSortable(list, {
    prefix: 'npc-rd-type',
    draggable: '.npc-rd-type-row[data-sortable="true"]',
    handle: '.npc-rd-type-drag:not(.is-locked)',
    filter: 'button, input, select, textarea, .is-builtin',
    animation: 120,
    fallbackTolerance: 3,
    onStart: () => list.classList.add('is-sorting'),
    onEnd: () => {
      list.classList.remove('is-sorting');
      void _persistAffiniteTypesOrder(list);
    },
    onUnchoose: () => list.classList.remove('is-sorting'),
  });
}

function _scheduleAffiniteTypesSortable() {
  requestAnimationFrame(_mountAffiniteTypesSortable);
}

document.addEventListener('app:modal-closed', _destroyAffiniteTypesSortable);

export async function deleteHistoriqueEntry(npcId, index) {
  const n = _npcs.find(x => x.id === npcId);
  if (!n || !STATE.isAdmin) return;

  if (!await confirmModal('Supprimer cet événement de l\'historique ?', {title: 'Confirmation de suppression' })) return;

  const historique = [...(n.affinite?.historique || [])];
  const removed = historique[index];
  historique.splice(index, 1);

  // En mode valeur, on annule l'impact du delta supprimé sur la valeur cumulée.
  const affinite = _withValeurDelta(n, { ...(n.affinite || {}), historique }, -(removed?.delta || 0));
  await _persistAffinite(npcId, affinite, 'Événement supprimé.', { close: false });
}

// Modifier / Supprimer les entrées des historiques des NPCS
async function _saveHistoriqueEntryField(npcId, index, field, rawValue) {
  const n = _npcs.find(x => x.id === npcId);
  if (!n || !STATE.isAdmin) return false;

  const historique = [...(n.affinite?.historique || [])];
  if (!historique[index]) return false;

  const oldDelta = Number(historique[index].delta) || 0;
  const next = { ...historique[index] };
  if (field === 'delta') {
    const delta = Number(String(rawValue).trim().replace(',', '.'));
    if (!Number.isFinite(delta)) {
      showNotif('Indique un montant de points valide.', 'error');
      return false;
    }
    next.delta = delta;
  } else if (field === 'date') {
    next.date = String(rawValue).trim();
  } else {
    const texte = String(rawValue).trim();
    if (!texte) {
      showNotif('Le texte de l’événement est requis.', 'error');
      return false;
    }
    next.texte = texte;
  }
  historique[index] = next;

  // En mode valeur, on rejoue la différence de delta sur la valeur cumulée.
  const newDelta = Number(next.delta) || 0;
  const previousAffinite = n.affinite || {};
  const affinite = _withValeurDelta(n, { ...previousAffinite, historique }, newDelta - oldDelta);

  // Mise à jour locale immédiate : un second champ peut être édité sans attendre
  // le réseau. L'écriture Firestore ne part qu'une fois, au blur / Entrée.
  n.affinite = affinite;
  const saved = await trySave('npcs', npcId, { affinite });
  if (!saved) {
    if (n.affinite === affinite) n.affinite = previousAffinite;
    return false;
  }
  _npcFlashSaved();
  return true;
}

function _restoreHistoriqueFieldButton(button, input, field, value) {
  if (field === 'delta') {
    const delta = Number(value) || 0;
    button.textContent = _formatRelationDelta(delta);
    button.classList.toggle('is-neg', delta < 0);
    button.classList.toggle('is-pos', delta > 0);
  } else if (field === 'date') {
    const time = document.createElement('time');
    time.textContent = String(value).trim();
    button.replaceChildren(time);
  } else {
    button.textContent = String(value).trim();
  }
  if (input.isConnected) input.replaceWith(button);
}

// Édition directe dans la ligne : aucun dialogue et aucune écriture par frappe.
export function editHistoriqueEntry(button, npcId, index, field = 'text') {
  const n = _npcs.find(x => x.id === npcId);
  if (!button || !n || !STATE.isAdmin) return;

  const entry = n.affinite?.historique?.[index];
  if (!entry) return;

  const safeField = ['delta', 'date', 'text'].includes(field) ? field : 'text';
  const initial = safeField === 'delta'
    ? String(Number(entry.delta) || 0)
    : String(safeField === 'date' ? entry.date || '' : entry.texte || entry.text || '');
  const input = document.createElement('input');
  input.type = 'text';
  input.value = initial;
  input.className = `npc-inline npc-rd-event-inline-input npc-rd-event-inline-input--${safeField}`;
  input.dataset.npcId = npcId;
  input.dataset.index = String(index);
  input.dataset.field = safeField;
  input.setAttribute('aria-label', safeField === 'delta' ? 'Points' : safeField === 'date' ? 'Date' : 'Nom de l’événement');
  if (safeField === 'delta') input.inputMode = 'decimal';

  let finished = false;
  const cancel = () => {
    if (finished) return;
    finished = true;
    if (input.isConnected) input.replaceWith(button);
  };
  const commit = async () => {
    if (finished) return;
    const value = input.value;
    if (value === initial) {
      cancel();
      return;
    }
    finished = true;
    input.disabled = true;
    input.classList.add('is-saving');
    const saved = await _saveHistoriqueEntryField(npcId, index, safeField, value);
    if (saved) {
      _restoreHistoriqueFieldButton(button, input, safeField, value);
      return;
    }
    finished = false;
    input.disabled = false;
    input.classList.remove('is-saving');
    input.focus({ preventScroll: true });
    input.select();
  };

  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      input.blur();
    }
  });
  input.addEventListener('blur', () => { void commit(); });
  button.replaceWith(input);
  input.focus({ preventScroll: true });
  input.select();
}

// Affinités spéciales
export function openAffiniteTypesManager() {
  _aftFormState = { editingId: '', emoji: EMOJI_PRESET[0], couleur: TYPE_COLORS[0], label: '' };
  openModal('Types de relation', _getAffiniteTypesManagerHtml());
  _scheduleAffiniteTypesSortable();
}

function _refreshAffiniteTypesManager() {
  _destroyAffiniteTypesSortable();
  updateModalContent('Types de relation', _getAffiniteTypesManagerHtml());
  _scheduleAffiniteTypesSortable();
}

function _aftSelectEmoji(emoji) {
  const inp = document.getElementById('aft-emoji-val');
  if (inp) inp.value = emoji;
  if (_aftFormState) _aftFormState.emoji = emoji;
  document.querySelectorAll('#aft-emoji-grid button').forEach(btn => {
    const sel = btn.dataset.emoji === emoji;
    btn.classList.toggle('is-on', sel);
    btn.setAttribute('aria-pressed', String(sel));
  });
}

function _aftApplyColor(hex) {
  const normalized = _aftNormalizeHex(hex);
  if (!normalized) return false;
  const inp = document.getElementById('aft-color');
  const picker = document.getElementById('aft-color-picker');
  const text = document.getElementById('aft-color-hex');
  if (inp) inp.value = normalized;
  if (picker) picker.value = normalized;
  if (text && document.activeElement !== text) text.value = normalized;
  if (_aftFormState) _aftFormState.couleur = normalized;
  document.querySelectorAll('#aft-color-grid button').forEach(btn => {
    const sel = btn.dataset.color?.toLowerCase() === normalized;
    btn.classList.toggle('is-on', sel);
    btn.setAttribute('aria-pressed', String(sel));
  });
  return true;
}

function _aftSelectColor(hex) { _aftApplyColor(hex); }
function _aftColorPickerInput(el) { _aftApplyColor(el?.value); }
function _aftColorHexInput(el) { if (_aftNormalizeHex(el?.value)) _aftApplyColor(el.value); }
function _aftColorHexCommit(el) {
  const normalized = _aftNormalizeHex(el?.value);
  if (!normalized) {
    showNotif('Utilise une couleur hexadécimale comme #4f8cff.', 'error');
    if (el) el.value = document.getElementById('aft-color')?.value || TYPE_COLORS[0];
    return;
  }
  _aftApplyColor(normalized);
  if (el) el.value = normalized;
}

function _aftEditType(typeId) {
  const t = _affiniteTypes.find(x => x.id === typeId);
  if (!t) return;
  _aftFormState = {
    editingId: typeId,
    emoji:     t.emoji   || EMOJI_PRESET[0],
    couleur:   t.couleur || TYPE_COLORS[0],
    label:     t.label   || '',
  };
  _refreshAffiniteTypesManager();
}

function _aftCancelEdit() {
  _aftFormState = { editingId: '', emoji: EMOJI_PRESET[0], couleur: TYPE_COLORS[0], label: '' };
  _refreshAffiniteTypesManager();
}

export async function saveAffiniteType() {
  const label     = document.getElementById('aft-label')?.value?.trim();
  const emoji     = document.getElementById('aft-emoji-val')?.value || EMOJI_PRESET[0];
  const couleur   = _aftNormalizeHex(document.getElementById('aft-color-hex')?.value || document.getElementById('aft-color')?.value) || '';
  const editingId = document.getElementById('aft-editing-id')?.value || '';

  if (!label) { showNotif('Donne un nom au type.', 'error'); return; }
  if (!couleur) { showNotif('La couleur hexadécimale est invalide.', 'error'); return; }
  if (_affiniteTypeChoices().some(type => type.id !== editingId && _norm(type.label) === _norm(label))) {
    showNotif('Un type porte déjà ce nom.', 'error');
    return;
  }
  const nextTypes = _affiniteTypes.map(type => ({ ...type }));
  if (editingId) {
    const idx = nextTypes.findIndex(t => t.id === editingId);
    if (idx >= 0) nextTypes[idx] = { ...nextTypes[idx], label, emoji, couleur };
  } else {
    const id = `aft_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const lastOrder = nextTypes.reduce((max, type) => Math.max(max, Number(type?.order) || 0), 0);
    nextTypes.push({ id, label, emoji, couleur, order: lastOrder + 10 });
  }
  const sortedTypes = _sortAffiniteTypes(nextTypes);
  try {
    await saveDoc('npc_affinites', AFFINITE_TYPES_DOC_ID, {
      types: sortedTypes,
      defaultsVersion: AFFINITE_TYPES_DEFAULTS_VERSION,
    });
  } catch (error) {
    notifySaveError(error);
    return;
  }
  _affiniteTypes = sortedTypes;
  _aftFormState = { editingId: '', emoji: EMOJI_PRESET[0], couleur: TYPE_COLORS[0], label: '' };
  showNotif(editingId ? 'Type modifié !' : 'Type créé !', 'success');
  _refreshAffiniteTypesManager();
  _refreshActivePanel();
}

export async function deleteAffiniteType(typeId) {
  const type = _affiniteTypes.find(item => item.id === typeId);
  if (!type) return;
  const affected = _affiPerso.filter(link => link.typeId === typeId).map(link => ({ ...link }));
  if (!await confirmModal(`Supprimer « ${type.label} » ?${affected.length ? ` Le type sera retiré de ${plural(affected.length, 'lien')}.` : ''}`, { title: 'Supprimer le type de relation' })) return;
  const previousTypes = _affiniteTypes.map(item => ({ ...item }));
  const nextTypes = _affiniteTypes.filter(item => item.id !== typeId);
  const updates = [
    { col: 'npc_affinites', id: AFFINITE_TYPES_DOC_ID, data: {
      types: nextTypes,
      defaultsVersion: AFFINITE_TYPES_DEFAULTS_VERSION,
    } },
    ...affected.map(link => ({ col: 'npc_affinites', id: link.id, data: { typeId: '', typeLabel: '' } })),
  ];
  try {
    await batchSaveInCol(updates);
  } catch (error) {
    notifySaveError(error);
    return;
  }
  _affiniteTypes = nextTypes;
  _affiPerso = _affiPerso.map(link => link.typeId === typeId ? { ...link, typeId: '', typeLabel: '' } : link);
  if (_aftFormState?.editingId === typeId) {
    _aftFormState = { editingId: '', emoji: EMOJI_PRESET[0], couleur: TYPE_COLORS[0], label: '' };
  }
  showNotif(`Type « ${type.label} » supprimé.`, 'success', {
    duration: 7000,
    action: {
      label: '↶ Annuler',
      onClick: async () => {
        try {
          await batchSaveInCol([
            { col: 'npc_affinites', id: AFFINITE_TYPES_DOC_ID, data: {
              types: previousTypes,
              defaultsVersion: AFFINITE_TYPES_DEFAULTS_VERSION,
            } },
            ...affected.map(link => { const { id, ...data } = link; return { col: 'npc_affinites', id, data }; }),
          ]);
          _affiniteTypes = previousTypes;
          const restored = new Map(affected.map(link => [link.id, link]));
          _affiPerso = _affiPerso.map(link => restored.get(link.id) || link);
          _refreshAffiniteTypesManager();
          _refreshActivePanel();
          showNotif('Suppression annulée.', 'success');
        } catch (error) { notifySaveError(error); }
      },
    },
  });
  _refreshAffiniteTypesManager();
  _refreshActivePanel();
}

// ══ Modal affinité individuelle (édition) ════════════════════════════════════




// ── Édition inline depuis la fiche (admin) ───────────────────────────────────
// Sauvegarde directe Firestore champ par champ (déclenchée par l'event `change`,
// càd au blur / Entrée). Gère les champs simples, numériques, stats imbriquées.
async function _npcInlineSave(el) {
  if (!STATE.isAdmin || !el) return;
  const id = el.dataset.npcId, field = el.dataset.field;
  const n = _npcs.find(x => x.id === id);
  if (!n || !field) return;

  const NUM_FIELDS = ['pv', 'pm', 'pvBase', 'pmBase', 'niveau', 'ca', 'vitesse', 'salaireSuggere'];
  const toNum = (raw) => {
    const t = (raw ?? '').toString().trim();
    if (t === '') return null;
    const v = parseInt(t, 10);
    return Number.isFinite(v) ? v : null;
  };

  let patch;
  if (field.startsWith('statBase:')) {
    const key = field.slice(9);
    const stats = { ...(n.stats || {}) };
    const levelUp = Math.max(0, parseInt(n.statsLevelUps?.[key], 10) || 0);
    const v = toNum(el.value);
    if (v == null) delete stats[key]; else stats[key] = v + levelUp;
    n.stats = stats; patch = { stats };
  } else if (field.startsWith('stat:')) {
    const key = field.slice(5);
    const stats = { ...(n.stats || {}) };
    const v = toNum(el.value);
    if (v == null) delete stats[key]; else stats[key] = v;
    n.stats = stats; patch = { stats };
  } else if (field === 'affinite.note') {
    const affinite = { ...(n.affinite || {}), note: (el.value || '').trim() };
    n.affinite = affinite; patch = { affinite };
  } else if (NUM_FIELDS.includes(field)) {
    const v = toNum(el.value);
    const safe = field === 'niveau' ? Math.max(1, v || 1) : v;
    n[field] = safe; patch = { [field]: safe };
  } else {
    const raw = (el.value || '').trim();
    const v = ['nom','role'].includes(field) ? raw.replace(/[\r\n]+/g, ' ') : raw;
    n[field] = v; patch = { [field]: v };
  }

  const saved = await trySave('npcs', id, patch);
  if (saved) {
    _npcFlashSaved();
    _refreshActivePanel();
    if (['nom', 'role', 'lieu'].includes(field)) _refreshList({ keepScroll: true });
  }
}

function _npcPreviewDerived(el) {
  const n = _npcs.find(item => item.id === el?.dataset?.npcId);
  const field = el?.dataset?.field;
  if (!n || !['niveau', 'pvBase', 'pmBase'].includes(field)) return;
  const value = parseInt(el.value, 10);
  const preview = { ...n, [field]: Number.isFinite(value) ? value : (field === 'niveau' ? 1 : 0) };
  const { totals } = _npcVitalTotals(preview);
  const scope = el.closest('.npc-character-stats');
  Object.entries(totals).forEach(([key, total]) => {
    const target = scope?.querySelector(`[data-npc-derived="${key}"]`);
    if (target) target.textContent = total;
  });
}

async function _npcAllocateStat(btn) {
  if (!STATE.isAdmin) return;
  const n = _npcs.find(item => item.id === btn?.dataset?.npcId);
  const key = btn?.dataset?.stat;
  const delta = parseInt(btn?.dataset?.delta, 10) || 0;
  if (!n || !NPC_STATS.some(stat => stat.key === key) || !delta) return;
  const level = Math.max(1, parseInt(n.niveau, 10) || 1);
  const levelUps = { ...(n.statsLevelUps || {}) };
  const current = Math.max(0, parseInt(levelUps[key], 10) || 0);
  const spent = NPC_STATS.reduce((sum, stat) => sum + (parseInt(levelUps[stat.key], 10) || 0), 0);
  if (delta > 0 && spent >= level - 1) return;
  if (delta < 0 && current <= 0) return;
  const stats = { ..._npcBaseStats(n), [key]: (_npcBaseStats(n)[key] || 10) + delta };
  levelUps[key] = Math.max(0, current + delta);
  n.stats = stats;
  n.statsLevelUps = levelUps;
  if (await trySave('npcs', n.id, { stats, statsLevelUps: levelUps })) _refreshActivePanel();
}

// Stepper « Valeur actuelle » PV/PM du PNJ (comme la fiche perso). Le courant est
// borné à [0, max calculé] ; par défaut (jamais touché) il vaut le max.
async function _npcAdjustVital(btn) {
  if (!STATE.isAdmin) return;
  const id = btn?.dataset?.id, field = btn?.dataset?.field;
  const delta = parseInt(btn?.dataset?.delta, 10) || 0;
  const n = _npcs.find(x => x.id === id);
  if (!n || !delta || !['pvActuel', 'pmActuel'].includes(field)) return;
  const { totals } = _npcVitalTotals(n);
  const max = field === 'pvActuel' ? totals.pv : totals.pm;
  const cur = Number.isFinite(n[field]) ? Math.max(0, Math.min(n[field], max)) : max;
  const next = Math.max(0, Math.min(max, cur + delta));
  if (next === cur) return;
  n[field] = next;
  if (await trySave('npcs', id, { [field]: next })) _refreshActivePanel();
}

// Posture du PNJ envers le groupe : clic sur un segment de l'échelle (mode groupe).
async function _npcSetAffiniteNiveau(btn) {
  if (!STATE.isAdmin) return;
  const id = btn?.dataset?.id;
  const k = Math.max(0, Math.min(4, parseInt(btn?.dataset?.niveau, 10)));
  const n = _npcs.find(x => x.id === id);
  if (!n || !Number.isFinite(k)) return;
  if (_affiniteMode(n) === 'valeur') return;   // en mode valeur, l'échelle est dérivée (chronologie)
  const affinite = { ...(n.affinite || {}), mode: 'groupe', niveau: k };
  n.affinite = affinite;
  if (await trySave('npcs', id, { affinite })) {
    _npcFlashSaved();
    _refreshActivePanel();
    _refreshList({ keepScroll: true });
  }
}

// Niveau du PNJ : badge « Niv. N » propre → clic = édition inline (input) qui
// réutilise le save/preview standard, puis re-render de la fiche.
function _npcEditLevel(btn) {
  if (_npcIsPlayerView()) return;
  const n = _npcs.find(x => x.id === btn?.dataset?.id);
  if (!n) return;
  const input = document.createElement('input');
  input.type = 'number';
  input.min = '1';
  input.max = '99';
  input.className = 'npc-inline npc-rd-edit-level';
  input.setAttribute('aria-label', 'Niveau du PNJ');
  input.value = Math.max(1, parseInt(n.niveau, 10) || 1);
  input.dataset.npcId = n.id;
  input.dataset.field = 'niveau';
  let cancelled = false;
  input.addEventListener('keydown', event => {
    if (event.key !== 'Escape' && event.key !== 'Enter') return;
    event.preventDefault();
    event.stopPropagation();
    cancelled = event.key === 'Escape';
    input.blur();
    btn.focus({ preventScroll:true });
  });
  input.addEventListener('blur', () => {
    if (!input.isConnected) return;
    const valid = !cancelled && input.value && input.checkValidity();
    input.replaceWith(btn);
    if (valid && Number(input.value) !== (Number(n.niveau) || 1)) _npcInlineSave(input);
  }, { once:true });
  btn.replaceWith(input);
  input.focus({ preventScroll:true });
  input.select();
}

// Galerie de portraits PNJ. Les anciennes fiches ne possèdent que imageUrl /
// imageFull : elles sont exposées comme une première entrée « legacy » puis
// migrées naturellement lors du premier ajout ou de la première suppression.
function _npcPortraitEntries(n = {}) {
  const portraits = (Array.isArray(n.portraits) ? n.portraits : [])
    .filter(item => item?.imageUrl)
    .map((item, index) => ({
      id: String(item.id || `portrait_${index + 1}`),
      imageUrl: String(item.imageUrl || ''),
      imageFull: String(item.imageFull || item.imageUrl || ''),
    }));
  if (n.imageUrl && !portraits.some(item => item.imageUrl === n.imageUrl)) {
    portraits.unshift({ id: 'legacy', imageUrl: n.imageUrl, imageFull: n.imageFull || n.imageUrl });
  }
  return portraits.slice(0, NPC_MAX_PORTRAITS);
}

function _npcActivePortrait(n = {}) {
  const portraits = _npcPortraitEntries(n);
  return portraits.find(item => item.id === n.activePortraitId)
    || portraits.find(item => item.imageUrl === n.imageUrl)
    || portraits[0]
    || null;
}

async function _npcCompactPortrait(portrait) {
  let imageUrl = portrait.imageUrl || '';
  let imageFull = portrait.imageFull || imageUrl;
  if (imageUrl.startsWith('data:image/') && imageUrl.length > NPC_PORTRAIT_BYTES) {
    imageUrl = await compressDataUrl(imageUrl, {
      max: 320, quality: 0.78, maxBytes: NPC_PORTRAIT_BYTES, minSide: 220,
    }) || imageUrl;
  }
  if (imageFull.startsWith('data:image/') && imageFull.length > NPC_PORTRAIT_FULL_BYTES) {
    imageFull = await compressDataUrl(imageFull, {
      max: 960, quality: 0.72, maxBytes: NPC_PORTRAIT_FULL_BYTES, minSide: 320,
    }) || imageUrl;
  }
  if (imageFull.length > NPC_PORTRAIT_FULL_BYTES * 1.15) imageFull = imageUrl;
  return { ...portrait, imageUrl, imageFull };
}

const _npcPortraitModalTitle = (n = {}) => `Portraits de ${n.nom || 'ce PNJ'}`;

function _npcPortraitManagerHtml(n) {
  const portraits = _npcPortraitEntries(n);
  const active = _npcActivePortrait(n);
  const cards = portraits.map((portrait, index) => {
    const selected = portrait.id === active?.id;
    return `<article class="npc-rd-portrait-card${selected ? ' is-active' : ''}">
      <button type="button" class="npc-rd-portrait-choice" data-action="npcSelectPortrait" data-id="${_esc(n.id)}" data-portrait-id="${_esc(portrait.id)}" aria-pressed="${selected}" title="${selected ? 'Portrait actuellement utilisé' : 'Utiliser ce portrait'}">
        <img src="${_esc(portrait.imageUrl)}" alt="Portrait ${index + 1} de ${_esc(n.nom || 'ce PNJ')}">
        <span>${selected ? 'Actif · VTT' : `Portrait ${index + 1}`}</span>
      </button>
      <button type="button" class="npc-rd-portrait-remove" data-action="npcDeletePortrait" data-id="${_esc(n.id)}" data-portrait-id="${_esc(portrait.id)}" title="Supprimer ce portrait" aria-label="Supprimer le portrait ${index + 1}">${_npcUiIcon('trash')}</button>
    </article>`;
  }).join('');
  const canAdd = portraits.length < NPC_MAX_PORTRAITS;
  return `<div class="npc-rd-portrait-manager">
    <p>Le portrait actif est utilisé sur la fiche, dans le chat et sur le token du VTT. Le changement est immédiat pour tous les joueurs.</p>
    <div class="npc-rd-portrait-gallery">${cards || '<div class="npc-rd-portrait-empty">Aucun portrait enregistré.</div>'}
      ${canAdd ? `<button type="button" class="npc-rd-portrait-add" data-action="npcAddPortrait" data-id="${_esc(n.id)}"><b>＋</b><span>Ajouter un portrait</span><small>${portraits.length}/${NPC_MAX_PORTRAITS}</small></button>` : ''}
    </div>
    ${canAdd ? '' : `<small class="npc-rd-portrait-limit">Limite de ${NPC_MAX_PORTRAITS} portraits atteinte. Supprime une image pour en ajouter une autre.</small>`}
  </div>`;
}

function _npcRefreshPortraitManager(n) {
  updateModalContent(_npcPortraitModalTitle(n), _npcPortraitManagerHtml(n), { icon: '◉', subtitle: 'Galerie et portrait actif' });
}

// Clic sur le bouton appareil photo → gestionnaire de galerie. L'ajout passe
// ensuite par le cropper pan/zoom commun au reste de l'application.
let _npcPhotoCrop = null;
let _npcPhotoSrc = null; // image originale (avant cadrage) → stockée en imageFull
function _npcSetPhoto(btn) {
  if (!STATE.isAdmin) return;
  const n = _npcs.find(item => item.id === btn?.dataset?.id);
  if (!n) return;
  openModal(_npcPortraitModalTitle(n), _npcPortraitManagerHtml(n), { icon: '◉', subtitle: 'Galerie et portrait actif' });
}

function _npcAddPortrait(btn) {
  if (!STATE.isAdmin) return;
  const n = _npcs.find(item => item.id === btn?.dataset?.id);
  if (!n) return;
  if (_npcPortraitEntries(n).length >= NPC_MAX_PORTRAITS) {
    showNotif(`Un PNJ peut conserver jusqu’à ${NPC_MAX_PORTRAITS} portraits.`, 'error');
    return;
  }
  pickImageFile({ onImage: ({ dataUrl }) => _npcShowCropModal(dataUrl, n.id) });
}

function _npcShowCropModal(dataUrl, id) {
  _npcPhotoSrc = dataUrl;
  pushModal('Cadrer le portrait', `
    ${panZoomCropHTML({ idPrefix: 'npc-crop', viewSize: 300 })}
    <div style="display:flex;gap:.6rem;justify-content:flex-end;width:300px;margin:.8rem auto 0">
      <button type="button" class="btn btn-outline" id="npc-photo-cancel">Annuler</button>
      <button type="button" class="btn btn-gold" id="npc-photo-save">Ajouter le portrait</button>
    </div>`, null, { icon: '◉', subtitle: 'Déplacer et zoomer dans le cadre', onDismiss: () => {
      _npcPhotoCrop?.destroy?.(); _npcPhotoCrop = null; _npcPhotoSrc = null;
    }});
  requestAnimationFrame(() => {
    _npcPhotoCrop?.destroy?.();
    _npcPhotoCrop = attachPanZoomCrop({ idPrefix: 'npc-crop', dataUrl, viewSize: 300, outputSize: 300 });
    document.getElementById('npc-photo-cancel')?.addEventListener('click', () => {
      popModal();
    }, { once: true });
    document.getElementById('npc-photo-save')?.addEventListener('click', () => _npcSaveCroppedPhoto(id));
  });
}

async function _npcSaveCroppedPhoto(id) {
  const rawCrop = _npcPhotoCrop?.getBase64();
  const n = _npcs.find(x => x.id === id);
  if (!rawCrop || !n) { showNotif('Erreur : cadrage non initialisé.', 'error'); return; }

  const imageUrl = await compressDataUrl(rawCrop, {
    max: 320, quality: 0.78, maxBytes: NPC_PORTRAIT_BYTES, minSide: 220,
  });
  let imageFull = _npcPhotoSrc ? await compressDataUrl(_npcPhotoSrc, {
    max: 960, quality: 0.72, maxBytes: NPC_PORTRAIT_FULL_BYTES, minSide: 320,
  }) : '';
  if (!imageUrl) { showNotif('Cette image ne peut pas être compressée.', 'error'); return; }
  if (!imageFull || imageFull.length > NPC_PORTRAIT_FULL_BYTES * 1.15) imageFull = imageUrl;

  const portraits = await Promise.all(_npcPortraitEntries(n).map(_npcCompactPortrait));
  if (portraits.length >= NPC_MAX_PORTRAITS) {
    showNotif(`La limite de ${NPC_MAX_PORTRAITS} portraits est atteinte.`, 'error');
    return;
  }
  const portrait = {
    id: `portrait_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    imageUrl,
    imageFull,
  };
  const nextPortraits = [...portraits, portrait];
  const patch = { portraits: nextPortraits, activePortraitId: portrait.id, imageUrl, imageFull };
  if (await trySave('npcs', id, patch)) {
    Object.assign(n, patch);
    _npcPhotoCrop?.destroy?.(); _npcPhotoCrop = null; _npcPhotoSrc = null;
    popModal();
    _npcRefreshPortraitManager(n);
    showNotif('Portrait ajouté et sélectionné.', 'success');
    _refreshActivePanel(); _refreshList();
  }
}

async function _npcSelectPortrait(btn) {
  if (!STATE.isAdmin) return;
  const n = _npcs.find(item => item.id === btn?.dataset?.id);
  const portrait = _npcPortraitEntries(n).find(item => item.id === btn?.dataset?.portraitId);
  if (!n || !portrait || _npcActivePortrait(n)?.id === portrait.id) return;
  const patch = {
    activePortraitId: portrait.id,
    imageUrl: portrait.imageUrl,
    imageFull: portrait.imageFull || portrait.imageUrl,
  };
  if (!await trySave('npcs', n.id, patch)) return;
  Object.assign(n, patch);
  if (btn.closest('.npc-rd-portrait-manager')) _npcRefreshPortraitManager(n);
  _refreshActivePanel(); _refreshList();
  showNotif('Portrait actif mis à jour sur la fiche et le VTT.', 'success');
}

async function _npcDeletePortrait(btn) {
  if (!STATE.isAdmin) return;
  const n = _npcs.find(item => item.id === btn?.dataset?.id);
  if (!n) return;
  const portraits = _npcPortraitEntries(n);
  const removed = portraits.find(item => item.id === btn?.dataset?.portraitId);
  if (!removed || !await confirmModal('Supprimer définitivement ce portrait ?', { title: 'Supprimer le portrait' })) return;
  const nextPortraits = portraits.filter(item => item.id !== removed.id);
  const current = _npcActivePortrait(n);
  const nextActive = current?.id === removed.id ? (nextPortraits[0] || null) : current;
  const patch = {
    portraits: nextPortraits,
    activePortraitId: nextActive?.id || '',
    imageUrl: nextActive?.imageUrl || '',
    imageFull: nextActive?.imageFull || nextActive?.imageUrl || '',
  };
  if (!await trySave('npcs', n.id, patch)) return;
  Object.assign(n, patch);
  _npcRefreshPortraitManager(n);
  _refreshActivePanel(); _refreshList();
  showNotif('Portrait supprimé.', 'success');
}

// Lightbox : affiche l'image pleine (non cadrée) du PNJ — accessible à TOUS
// (joueurs compris). Fallback sur le portrait cadré pour les anciens PNJ sans
// imageFull. Clic n'importe où ou Échap pour fermer.
function _npcViewPhoto(btn) {
  const n = _npcs.find(x => x.id === btn.dataset.id); if (!n) return;
  const src = n.imageFull || n.imageUrl; if (!src) return;
  document.getElementById('npc-img-lightbox')?.remove();
  const ov = document.createElement('div');
  ov.id = 'npc-img-lightbox';
  ov.className = 'npc-img-lightbox';
  ov.innerHTML = `<img src="${src}" alt="${_esc(n.nom || '')}"><button type="button" class="npc-img-lightbox-close" title="Fermer (Échap)">✕</button>`;
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  ov.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  document.body.appendChild(ov);
}

// Organisations en texte libre séparé par des virgules → tableau.
async function _npcSaveOrgs(el) {
  if (!STATE.isAdmin) return;
  const n = _npcs.find(x => x.id === el.dataset.npcId); if (!n) return;
  const orgs = (el.value || '').split(',').map(s => s.trim()).filter(Boolean);
  n.organisations = orgs;
  await trySave('npcs', el.dataset.npcId, { organisations: orgs });
}

// Toggle d'une activité bastion (pastille cliquable).
async function _npcToggleActivite(btn) {
  if (!STATE.isAdmin) return;
  const id = btn.dataset.id, slug = btn.dataset.slug;
  const n = _npcs.find(x => x.id === id); if (!n) return;
  const set = new Set(n.activites || []);
  set.has(slug) ? set.delete(slug) : set.add(slug);
  const activites = [...set];
  n.activites = activites;
  btn.classList.toggle('is-on');
  await trySave('npcs', id, { activites });
}

// Toggle visibilité joueurs du profil bastion.
async function _npcToggleEmbauchable(btn) {
  if (!STATE.isAdmin) return;
  const id = btn.dataset.id;
  const n = _npcs.find(x => x.id === id); if (!n) return;
  const current = n.embauchable !== false;   // défaut = visible (true)
  n.embauchable = !current;
  if (await trySave('npcs', id, { embauchable: n.embauchable })) {
    _npcFlashSaved();
    _refreshActivePanel();
    _refreshList({ keepScroll: true });
  }
}

// Toggle : ce PNJ peut-il être recruté au Bastion ? (défaut = oui)
async function _npcToggleRecrutable(btn) {
  if (!STATE.isAdmin) return;
  const id = btn.dataset.id;
  const n = _npcs.find(x => x.id === id); if (!n) return;
  n.recrutable = !(n.recrutable !== false);
  await trySave('npcs', id, { recrutable: n.recrutable });
  _refreshActivePanel();
}

// Sélection d'arme (boutique) en inline.
async function _npcSetWeapon(el) {
  if (_npcIsPlayerView() || !el || (el.value && !await _loadNpcCatalogue(el))) return;
  const id = el.dataset.npcId;
  const n = _npcs.find(x => x.id === id); if (!n) return;
  const w = el.value ? _shopWeapons.find(x => x.id === el.value) : null;
  if (el.value && !w) return;
  const weapon = w ? _serializeShopWeapon(w) : null;
  const combat = weapon ? { weapon, weaponName: weapon.nom || '', damage: weapon.degats || '', range: null } : null;
  n.combat = combat;
  await trySave('npcs', id, { combat });
  _refreshActivePanel();
}

// Ajout d'un événement d'affinité directement depuis la fiche (sans modal).
// Réplique la logique de l'ancien saveAffiniteGroupe : cumul en mode 'valeur',
// niveau dérivé des seuils, entrée datée dans l'historique.
async function _npcAddEvent(btn) {
  if (!STATE.isAdmin) return;
  const id = btn.dataset.id;
  const n = _npcs.find(x => x.id === id); if (!n) return;
  const dEl = document.getElementById(`afg-d-${id}`);
  const eEl = document.getElementById(`afg-e-${id}`);
  const delta = parseInt(dEl?.value, 10) || 0;
  const texte = (eEl?.value || '').trim();
  if (delta === 0 && !texte) { showNotif('Indique une variation et/ou un intitulé.', 'error'); return; }
  if (delta !== 0 && !texte) { showNotif('Ajoute un intitulé pour conserver la variation.', 'error'); return; }

  const curHisto = n.affinite?.historique || [];
  const newHisto = [...curHisto, { date: new Date().toLocaleDateString('fr-FR'), texte, delta }];
  let affinite;
  if (delta !== 0 || _affiniteMode(n) === 'valeur') {
    const valeur = (Number(n.affinite?.valeur) || 0) + delta;
    affinite = { ...(n.affinite || {}), mode: 'valeur', valeur, niveau: _niveauFromValeur(valeur), historique: newHisto };
  } else {
    affinite = { ...(n.affinite || {}), historique: newHisto };
  }
  n.affinite = affinite;
  await _persistAffinite(id, affinite, 'Événement ajouté !', { close: false });
}

// Édition inline d'une affinité spécifique existante (type / notes).
async function _npcAffiField(el) {
  if (!STATE.isAdmin) return;
  const a = _affiPerso.find(x => x.id === el.dataset.affId); if (!a) return;
  const field = el.dataset.field;
  const patch = {};
  if (field === 'typeId') {
    const type = _getAffiniteType(el.value);
    patch.typeId = el.value; patch.typeLabel = type?.label || '';
  } else {
    patch[field] = (el.value || '').trim();
  }
  const previous = { ...a };
  Object.assign(a, patch);
  _refreshNpcAffiUi({ summary: true, npcId: a.npcId, charId: a.charId });
  if (!await trySave('npc_affinites', a.id, patch)) {
    Object.assign(a, previous);
    _refreshNpcAffiUi({ summary: true, npcId: a.npcId, charId: a.charId });
  }
}

// Ajout inline d'une affinité spécifique (personnage + type) — sans modal.
function _npcLinkableCharacters() {
  const byId = new Map();
  // Le cache propre à la page est chargé dans _load(). STATE.characters reste
  // prioritaire lorsqu'il est disponible, car il porte les mutations locales
  // les plus récentes. Aucun accès Firestore supplémentaire n'est déclenché ici.
  for (const character of _relationCharacters || []) {
    if (character?.id) byId.set(character.id, character);
  }
  for (const character of STATE.characters || []) {
    if (character?.id) byId.set(character.id, character);
  }
  // Une présentation Joueurs liée constitue un repli fiable lorsque le cache
  // characters a été amorcé partiellement. On ne crée qu'un stub d'affichage :
  // aucune lecture supplémentaire et aucune présentation non liée n'est ajoutée.
  for (const profile of _playerProfiles || []) {
    const id = profile?.charId || profile?.characterId || profile?.persoId || profile?.linkedCharId || '';
    if (!id || byId.has(id)) continue;
    byId.set(id, {
      id,
      nom: profile.nom || profile.name || 'Personnage',
      uid: profile.uid || profile.userId || '',
      ownerPseudo: profile.joueur || profile.ownerPseudo || profile.displayName || '',
      photo: profile.portraitUrl || profile.photo || profile.avatar || profile.avatarUrl || profile.imageUrl || '',
      relations: [],
      _profileFallback: true,
    });
  }
  return sortCharactersForDisplay([...byId.values()]);
}

const _npcLinkCharacter = (charId) => _npcLinkableCharacters().find(c => c.id === charId) || null;

async function _npcAddAffiPerso(btn) {
  if (!STATE.isAdmin) return;
  const npcId = btn.dataset.npcId;
  const charSel = document.getElementById(`afp-char-${npcId}`)?.value;
  const typeId  = document.getElementById(`afp-type-${npcId}`)?.value;
  if (!charSel) { showNotif('Choisis un personnage.', 'error'); return; }
  if (!typeId)  { showNotif('Choisis un type d\'affinité.', 'error'); return; }
  const [charId, charNom] = charSel.split('|');
  const char = _npcLinkCharacter(charId);
  const type = _getAffiniteType(typeId);
  const data = {
    npcId,
    charId,
    charNom,
    charPhoto: _charPortraitSrc(char),
    typeId,
    typeLabel: type?.label || '',
    note: '',
    notePublique: '',
  };
  try {
    const newId = await addToCol('npc_affinites', data);
    const entry = { id: newId || `afp_${Date.now()}`, ...data };
    if (!_affiPerso.find(x => x.id === entry.id)) _affiPerso.push(entry);
    _refreshNpcAffiUi({ list: true });
  } catch (e) { notifySaveError(e); }
}

// ── Flux « Lier un personnage » : modal en 2 étapes (personnage + relation) ───
async function _npcCreateLink(npcId, charId, charNom, typeId) {
  const char = _npcLinkCharacter(charId);
  const type = _getAffiniteType(typeId);
  const data = {
    npcId, charId, charNom, charPhoto: _charPortraitSrc(char),
    typeId, typeLabel: type?.label || '', note: '', notePublique: '',
  };
  try {
    const newId = await addToCol('npc_affinites', data);
    const entry = { id: newId || `afp_${Date.now()}`, ...data };
    if (!_affiPerso.find(x => x.id === entry.id)) _affiPerso.push(entry);
    _refreshNpcAffiUi({ list: true });
    return true;
  } catch (e) { notifySaveError(e); return false; }
}

function _npcOpenLinkModal(btn) {
  if (!STATE.isAdmin) return;
  const npcId = btn?.dataset?.npcId;
  const n = _npcs.find(x => x.id === npcId); if (!n) return;
  const hasCustomTypes = _affiniteTypes.length > 0;
  _npcLink = {
    npcId, charId: null, charNom: '',
    typeId: hasCustomTypes ? null : DEFAULT_AFFINITE_TYPE.id,
  };
  const linked = new Set(_affiPerso.filter(a => a.npcId === npcId).map(a => a.charId));
  const chars = _npcLinkableCharacters().filter(c => !linked.has(c.id));
  const tiles = chars.length
    ? chars.map(c => `
        <button type="button" class="npc-linkmodal-tile" data-action="npcLinkPickChar" data-char-id="${c.id}" data-char-nom="${_esc(c.nom || '?')}">
          <span class="npc-linkmodal-av">${_charAvatar(c)}</span>
          <span class="npc-linkmodal-nm">${_esc(c.nom || '?')}</span>
          <small>${_esc(c.ownerPseudo || '')}</small>
        </button>`).join('')
    : `<div class="npc-empty-line">Tous les personnages ont déjà un lien avec ce PNJ.</div>`;
  const chips = _affiniteTypeChoices().map(t => `
        <button type="button" class="npc-linkmodal-type${t.id === _npcLink.typeId ? ' is-sel' : ''}" data-action="npcLinkPickType" data-type-id="${t.id}" style="--rc:${t.couleur || '#4f8cff'}">
          <span class="npc-linkmodal-type-emo">${t.emoji || '✨'}</span> ${_esc(_displayText(t.label))}</button>`).join('');
  openModal(`🔗 Lier un personnage à ${_esc(n.nom || 'ce PNJ')}`, `
    <div class="npc-linkmodal">
      <div class="npc-linkmodal-step">
        <div class="npc-linkmodal-head"><span class="npc-linkmodal-num">1</span> Quel personnage ?</div>
        <input type="text" class="npc-linkmodal-search" data-input="npcLinkModalFilter" placeholder="🔍 Rechercher un personnage…" autocomplete="off">
        <div class="npc-linkmodal-grid">${tiles}</div>
      </div>
      <div class="npc-linkmodal-step">
        <div class="npc-linkmodal-head"><span class="npc-linkmodal-num">2</span> Quelle relation particulière ?</div>
        <div class="npc-linkmodal-types">${chips}</div>
      </div>
      <div class="npc-linkmodal-actions">
        <button type="button" class="btn btn-outline" data-action="npcCloseModal">Annuler</button>
        <button type="button" class="btn btn-gold npc-linkmodal-confirm" data-action="npcLinkConfirm" disabled>🔗 Créer le lien</button>
      </div>
    </div>`);
}

function _npcLinkUpdateConfirm() {
  const btn = document.querySelector('.npc-linkmodal-confirm');
  if (btn) btn.disabled = !(_npcLink.charId && _npcLink.typeId);
}

async function _npcLinkConfirm() {
  if (!_npcLink.npcId || !_npcLink.charId || !_npcLink.typeId) {
    showNotif('Choisis un personnage et une relation.', 'error');
    return;
  }
  const ok = await _npcCreateLink(_npcLink.npcId, _npcLink.charId, _npcLink.charNom, _npcLink.typeId);
  if (ok) { closeModal(); showNotif('Lien créé.', 'success'); }
}

// ── Sélecteur de personnage avec portraits (pour l'ajout d'affinité) ─────────
const _profilePortraitSrc = (p = {}) =>
  p?.portraitUrl || p?.photo || p?.avatar || p?.avatarUrl || '';
const _playerProfileForChar = (charId = '', charNom = '') => {
  const byId = charId ? _playerProfiles.find(p =>
    p.charId === charId || p.characterId === charId || p.persoId === charId || p.linkedCharId === charId
  ) : null;
  if (byId) return byId;
  const targetName = _norm(charNom || '');
  return targetName ? _playerProfiles.find(p => _norm(p.nom || p.name || '') === targetName) || null : null;
};
const _charPortraitSrc = (c = {}, profile = null) =>
  c?.photo || c?.portraitUrl || c?.avatar || c?.avatarUrl || _profilePortraitSrc(profile);
const _charAvatar = (c) => {
  const src = _charPortraitSrc(c);
  return src
    ? `<img class="npc-charpick-av" src="${_esc(src)}" alt="">`
    : `<span class="npc-charpick-av npc-charpick-av--ph">${_esc((c?.nom || '?')[0].toUpperCase())}</span>`;
};

function _npcCharPickToggle(btn) {
  const pick = btn.closest('.npc-charpick'); if (!pick) return;
  const willOpen = !pick.classList.contains('is-open');
  document.querySelectorAll('.npc-charpick.is-open').forEach(p => p.classList.remove('is-open'));
  if (willOpen) pick.classList.add('is-open');
}

function _npcCharPickSelect(btn) {
  const npcId = btn.dataset.npcId;
  const pick = btn.closest('.npc-charpick'); if (!pick) return;
  const hidden = document.getElementById(`afp-char-${npcId}`);
  if (hidden) hidden.value = `${btn.dataset.charId}|${btn.dataset.charNom}`;
  const cur = pick.querySelector('.npc-charpick-current');
  if (cur) {
    const av = btn.querySelector('.npc-charpick-av')?.outerHTML || '';
    cur.innerHTML = `${av}<span class="npc-charpick-selname">${_esc(btn.dataset.charNom || '?')}</span>`;
  }
  pick.classList.remove('is-open');
}

// Ferme les sélecteurs ouverts sur clic extérieur (lié une seule fois).
let _charPickBound = false;
function _bindCharPickOutside() {
  if (_charPickBound) return;
  _charPickBound = true;
  document.addEventListener('click', (e) => {
    if (e.target.closest('.npc-charpick')) return;
    document.querySelectorAll('.npc-charpick.is-open').forEach(p => p.classList.remove('is-open'));
  });
}

// Création inline : crée un PNJ vierge et le sélectionne (plus besoin de modal).
async function _npcCreate({ nom = 'Nouveau PNJ', role = '', organisations = null } = {}) {
  if (!STATE.isAdmin || _npcCreatePending) return;
  _npcCreatePending = true;
  try {
    const data = _npcBasePayload({
      nom,
      role,
      organisations: organisations ?? (_activeOrgFilter ? [_activeOrgFilter] : []),
    });
    const adventure = STATE.adventure?.id;
    const newId = await addToCol('npcs', data);
    if (STATE.currentPage !== 'npcs' || STATE.adventure?.id !== adventure || _npcIsPlayerView()) return;
    const entry = { id: newId || `npc_${Date.now()}`, ...data };
    if (!_npcs.some(n => n.id === entry.id)) _npcs.push(entry);
    _activeId = entry.id;
    _npcSheetTab = 'fiche';
    _npcCrossOpen = '';
    _clearNpcFilters();
    _syncNpcRoute();
    _renderPage(document.getElementById('main-content'));
    const name = document.querySelector('#npc-detail-panel .npc-rd-name');
    name?.focus();
    name?.select();
    document.getElementById('npc-detail-panel')?.scrollIntoView({block:'start',behavior:'instant'});
  } catch (e) { notifySaveError(e); }
  finally { _npcCreatePending = false; }
}

function _refreshActivePanel() {
  const panel = document.getElementById('npc-detail-panel');
  if (!panel) return;
  if (_npcPress?.pane === panel) {
    _npcPress.refresh = _refreshActivePanel;
    return;
  }

  // Ne pas casser une édition inline en cours : le watch temps réel se déclenche
  // sur nos propres écritures. Si un champ inline du panneau a le focus, on diffère
  // le re-render (il se fera au prochain refresh une fois l'édition terminée).
  const filtered = _getFiltered();
  const selected = _npcs.find(x => x.id === _activeId) || null;
  const active = (_npcIsPlayerView() && selected?.embauchable === false ? null : selected) || filtered[0] || null;
  const sheet = panel.querySelector('.npc-rd-sheet');
  const sameSheet = active && sheet?.dataset.npcId === active.id && sheet.dataset.section === _npcSheetTab;
  const ae = document.activeElement;
  if (sameSheet && panel.contains(ae) && ae?.classList?.contains('npc-inline')) return;

  if (active?.id !== _activeId) {
    _activeId = active?.id || null;
    _syncNpcRoute({ replace: true });
  }

  // Les menus natifs doivent rester ouverts sans attendre deux frames, ni
  // reprendre la main après un nouveau clic ou un changement de personnage.
  const opts = { includeFocus:true, includeWindow:true, includeMenus:true };
  const focusedMenu = sameSheet && ae?.matches('.npc-rd-pop[open] > summary');
  const context = sameSheet && captureViewContext(panel, opts);
  panel.innerHTML = active ? _renderFiche(active) : _renderEmpty();
  if (context) restoreViewContext(panel, context, opts);
  else panel.scrollTop = 0;
  if (focusedMenu) panel.querySelector('.npc-rd-pop[open] > summary')?.focus({ preventScroll:true });
  requestAnimationFrame(_bindNpcStickyIdentity);
}

function _refreshNpcCrossRelationsSection(npcId = _activeId) {
  const section = document.getElementById('npc-rd-cross-relations');
  const npc = _npcs.find(item => item.id === npcId);
  if (!section || !npc || section.dataset.npcId !== npc.id) return false;
  if (_npcPress && section.contains(_npcPress.control)) {
    _npcPress.refresh ??= () => _refreshNpcCrossRelationsSection(npcId);
    return true;
  }

  const scratch = document.createElement('div');
  scratch.innerHTML = _renderNpcCrossRelations(npc, STATE.isAdmin && !_npcIsPlayerView());
  const next = scratch.firstElementChild;
  if (!next) return false;
  const search = section.querySelector('[data-input="npcCrossSearch"]');
  if (search && document.activeElement === search) {
    // Ne jamais détacher la recherche pendant la frappe (curseur, IME).
    section.querySelector('.npc-rd-cross-table')?.replaceWith(next.querySelector('.npc-rd-cross-table'));
  } else {
    replaceHtmlPreservingView(section, next.innerHTML, { includeFocus: true, includeWindow: true });
  }
  return true;
}

function _refreshNpcCrossSummary(npcId, charId) {
  const npc = _npcs.find(item => item.id === npcId);
  if (npcId !== _activeId) return false;
  const current = document.querySelector(`.npc-rd-cross-summary[data-char-id="${CSS.escape(charId || '')}"]`);
  if (!npc || !current) return false;
  const admin = STATE.isAdmin && !_npcIsPlayerView();
  let row = _npcCrossRows(npc).find(item => item.character.id === charId);
  if (!row) return false;
  if (!admin && row.exception?.secret) row = { ...row, exception: null, exLevel: null };

  const scratch = document.createElement('div');
  scratch.innerHTML = _renderNpcCrossRow(npc, row, admin);
  const next = scratch.querySelector('.npc-rd-cross-summary');
  if (!next) return false;
  // Le formulaire ouvert reste physiquement en place : un blur/change ne peut
  // donc plus supprimer le bouton que l'utilisateur est justement en train de cliquer.
  current.innerHTML = next.innerHTML;
  return true;
}

function _refreshNpcFeelingEditors(npcId, charId) {
  const npc = _npcs.find(item => item.id === npcId);
  const character = _npcLinkCharacter(charId);
  if (!npc || !character) return false;
  const selector = `.npc-rd-cross-editor[data-npc-id="${CSS.escape(npcId || '')}"][data-char-id="${CSS.escape(charId || '')}"]`;
  const editors = [...document.querySelectorAll(selector)];
  if (!editors.length) return false;
  const exception = _npcExceptionFor(npcId, charId);
  const feeling = _npcFeelingFor(npcId, character);

  editors.forEach(editor => {
    const scratch = document.createElement('div');
    scratch.innerHTML = _renderNpcCrossEditor(npc, character, exception, feeling, STATE.isAdmin && !_npcIsPlayerView());
    const next = scratch.firstElementChild;
    if (next) replaceHtmlPreservingView(editor, next.innerHTML, { includeFocus: true, includeWindow: true });
  });
  return true;
}

function _refreshNpcAffiUi({ list = false, targeted = false, summary = false, npcId = '', charId = '' } = {}) {
  const signature = _npcAffiUiSignature();
  if (signature === _npcAffiRenderedSignature) return false;
  _npcAffiRenderedSignature = signature;
  if (list) _refreshList({ keepScroll: true });
  if (summary && _refreshNpcCrossSummary(npcId, charId)) return true;
  if (!targeted || !_refreshNpcCrossRelationsSection()) _refreshActivePanel();
  return true;
}

function _npcSetView(btn) {
  if (!STATE.isAdmin) return;
  _npcView = btn?.dataset?.view === 'player' ? 'player' : 'mj';
  _npcSheetTab = _npcAllowedTab(_npcSheetTab);
  if (_npcView === 'player' && !_npcPreviewUid) _npcPreviewUid = _npcPlayerChoices()[0]?.[0] || '';
  _npcFeelingCharId = '';
  _clearNpcFilters();
  _npcCrossFilter = 'all';
  _npcCrossSearch = '';
  _npcCrossOpen = '';
  if (_npcView === 'player' && _npcCrossSort === 'discord') _npcCrossSort = 'name';
  _renderPage(document.getElementById('main-content'));
  _syncNpcRoute({ replace:true });
}

function _npcSetPreviewPlayer(el) {
  if (!STATE.isAdmin) return;
  _npcPreviewUid = el?.value || '';
  _npcFeelingCharId = '';
  _filterMine = false;
  _renderPage(document.getElementById('main-content'));
}

function _npcSetOrgFilter(el) {
  _activeOrgFilter = el?.value || null;
  _refreshList({ keepScroll: false });
}

function _npcSetGroupBy(el) {
  _listView = ['org', 'place', 'az'].includes(el?.value) ? el.value : 'org';
  _refreshList({ keepScroll: false });
}

function _npcToggleGroup(btn) {
  const key = btn?.dataset?.key;
  if (!key) return;
  if (_npcCollapsedGroups.has(key)) _npcCollapsedGroups.delete(key);
  else _npcCollapsedGroups.add(key);
  lsJson.set('npc:collapsed-groups', [..._npcCollapsedGroups]);
  _refreshList({ keepScroll: true });
}

function _npcToggleIncomplete() {
  _filterIncomplete = !_filterIncomplete;
  _refreshList({ keepScroll: false });
}

function _npcToggleMine() {
  _filterMine = !_filterMine;
  _refreshList({ keepScroll: false });
}

function _npcCreateFromSearch() {
  const nom = _filterSearch.trim() || 'Nouveau PNJ';
  _filterSearch = '';
  return _npcCreate({ nom });
}

export function _npcBasePayload({ nom = 'Nouveau PNJ', role = '', organisations = [] } = {}) {
  return {
    nom, role, lieu: '', organisations, description: '', noteMJ: '',
    imageUrl: '', imageFull: '', portraits: [], activePortraitId: '', embauchable: true,
    activites: [], niveau: 1, pvBase: NPC_BASE_VITALS.pv, pmBase: NPC_BASE_VITALS.pm,
    hp: NPC_BASE_VITALS.pv, pmCurrent: NPC_BASE_VITALS.pm, stats: { ...NPC_BASE_STATS },
    statsLevelUps: {}, equipement: {}, statsBonus: {}, actions: [], deck_sorts: [],
    affinite: { mode: 'groupe', niveau: 2, valeur: 0, note: '', historique: [] },
  };
}

async function _npcSetAffiniteMode(btn) {
  if (!STATE.isAdmin) return;
  const n = _npcs.find(item => item.id === btn?.dataset?.id);
  const mode = btn?.dataset?.mode === 'valeur' ? 'valeur' : 'groupe';
  if (!n || _affiniteMode(n) === mode) return;
  const currentLevel = _affiniteNiveau(n);
  const thresholdKeys = ['hostile', 'mefiant', 'neutre', 'amical', 'allie'];
  const affinite = {
    ...(n.affinite || {}), mode, niveau: currentLevel,
    ...(mode === 'valeur' ? { valeur: Number(_affiniteSeuils[thresholdKeys[currentLevel]]) || 0 } : {}),
  };
  n.affinite = affinite;
  if (await trySave('npcs', n.id, { affinite })) { _npcFlashSaved(); _refreshActivePanel(); _refreshList(); }
}

function _npcEventDelta(btn) {
  _histEditDelta = Number(btn?.dataset?.value) || 0;
  _syncRelationDeltaButtons();
}

function _toggleNpcEvent(btn) {
  const form = document.getElementById('npc-event-composer');
  if (!form || _npcIsPlayerView() || btn.dataset.id !== _activeId) return;
  const open = form.hidden;
  form.hidden = !open;
  btn.setAttribute('aria-expanded', String(open));
  const input = form.querySelector('#npc-rd-event-text');
  if (open) {
    _npcEventDrafts.set(_activeId, { text:input.value, delta:_histEditDelta });
    input.focus();
  } else {
    _npcEventDrafts.delete(_activeId);
    input.value = '';
    _histEditDelta = 0;
    _syncRelationDeltaButtons();
  }
}

function _npcEventDeltaCustom(button) {
  if (!button || button.parentElement?.querySelector('.npc-rd-event-delta-inline')) return;
  const previous = _histEditDelta;
  const current = _FIXED_EVENT_DELTAS.includes(previous) ? 0 : previous;
  const input = document.createElement('input');
  input.type = 'text';
  input.inputMode = 'decimal';
  input.value = String(current);
  input.className = 'npc-inline npc-rd-event-delta-inline';
  input.setAttribute('aria-label', 'Montant libre de points');

  let finished = false;
  const restore = value => {
    if (finished) return;
    finished = true;
    if (Number.isFinite(value)) _histEditDelta = value;
    if (input.isConnected) input.replaceWith(button);
    _syncRelationDeltaButtons();
  };
  const commit = () => {
    const value = Number(input.value.trim().replace(',', '.'));
    if (!Number.isFinite(value)) {
      showNotif('Indique un montant de points valide.', 'error');
      requestAnimationFrame(() => {
        input.focus({ preventScroll: true });
        input.select();
      });
      return;
    }
    restore(value);
  };

  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      restore(previous);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      commit();
    }
  });
  input.addEventListener('blur', commit);
  button.replaceWith(input);
  input.focus({ preventScroll: true });
  input.select();
}

async function _npcAddRelationEvent(btn) {
  if (_npcIsPlayerView()) return;
  const n = _npcs.find(item => item.id === btn?.dataset?.id);
  const input = document.getElementById('npc-rd-event-text');
  const text = input?.value.trim() || '';
  if (!n || n.id !== input?.dataset.npcId || !text) return input?.focus();
  const key = _npcPageScope + ':' + n.id;
  if (_npcEventsPending.has(key)) return;
  if (document.querySelector('.npc-rd-event-delta-inline')) return;
  const delta = Number(_histEditDelta);
  if (!Number.isFinite(delta)) {
    showNotif('Indique un montant de points valide.', 'error');
    return;
  }
  const before = _affiniteNiveau(n);
  const history = [...(n.affinite?.historique || []), {
    delta,
    texte: text,
    date: new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }),
  }];
  const affinite = { ...(n.affinite || {}), historique: history };
  if (_affiniteMode(n) === 'valeur') {
    affinite.valeur = (Number(affinite.valeur) || 0) + delta;
    affinite.niveau = _niveauFromValeur(affinite.valeur);
  }
  const draft = _npcEventDrafts.get(n.id);
  _npcEventsPending.add(key);
  try {
    if (!await trySave('npcs', n.id, { affinite })) return;
    if (key !== _npcPageScope + ':' + n.id) return;
    n.affinite = affinite;
    if (_npcEventDrafts.get(n.id) === draft) _npcEventDrafts.delete(n.id);
    if (n.id !== _activeId) return;
    if (input === document.activeElement) input.blur();
    const after = _affiniteNiveau(n);
    _npcFlashSaved();
    _refreshActivePanel();
    _refreshList();
    showNotif(before !== after ? `${AFFINITE[before].label} → ${AFFINITE[after].label}` : 'Événement ajouté.', 'success');
  } finally {
    _npcEventsPending.delete(key);
  }
}

function _npcToggleRelationHistory(btn) {
  const id = btn?.dataset?.id;
  if (!id) return;
  _npcExpandedHistories.has(id) ? _npcExpandedHistories.delete(id) : _npcExpandedHistories.add(id);
  _refreshActivePanel();
}

async function _npcDeleteRelationEvent(btn) {
  if (!STATE.isAdmin) return;
  const n = _npcs.find(item => item.id === btn?.dataset?.id);
  const index = parseInt(btn?.dataset?.index, 10);
  const beforeAffinite = n ? { ...(n.affinite || {}), historique: [...(n.affinite?.historique || [])] } : null;
  const previous = beforeAffinite?.historique || [];
  if (!n || !Number.isInteger(index) || index < 0 || index >= previous.length) return;
  const removed = previous[index];
  const historique = previous.filter((_, itemIndex) => itemIndex !== index);
  const base = { ...beforeAffinite, historique };
  const affinite = _withValeurDelta(n, base, -(Number(removed?.delta) || 0));
  n.affinite = affinite;
  if (!await trySave('npcs', n.id, { affinite })) {
    n.affinite = beforeAffinite;
    return;
  }
  _npcFlashSaved();
  _refreshActivePanel();
  showNotif('Événement supprimé.', 'success', {
    duration: 7000,
    action: {
      label: '↶ Annuler',
      onClick: async () => {
        const restored = { ...beforeAffinite, historique: previous };
        if (await trySave('npcs', n.id, { affinite: restored })) {
          n.affinite = restored;
          _npcFlashSaved();
          _refreshActivePanel();
        }
      },
    },
  });
}

function _npcGoPosture() {
  if (_npcIsPlayerView()) return;
  if (_npcSheetTab !== 'fiche') {
    _npcSheetTab = 'fiche';
    _syncNpcRoute();
    _refreshActivePanel();
  }
  requestAnimationFrame(() => document.getElementById('npc-rd-posture')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
}

function _npcGoMissing(btn) {
  const target = btn?.dataset?.target || '';
  if (target === 'Combat') return _npcSetSheetTab('combat');
  document.querySelector(target === 'Description' ? '#npc-rd-description' : '.npc-rd-field [data-field="lieu"]')?.focus();
}

function _npcCrossFilterSet(btn) {
  _npcCrossFilter = btn?.dataset?.filter || 'notables';
  _npcCrossOpen = '';
  _refreshNpcCrossRelationsSection();
}

let _npcCrossSearchTimer = null;
function _npcCrossSearchInput(el) {
  _npcCrossSearch = el?.value || '';
  clearTimeout(_npcCrossSearchTimer);
  _npcCrossSearchTimer = setTimeout(() => {
    if (el.isConnected) _refreshNpcCrossRelationsSection();
  }, 120);
}

function _npcCrossSortSet(el) { _npcCrossSort = el?.value || 'name'; _refreshNpcCrossRelationsSection(); }
function _npcCrossKey(npcId, charId) { return `${String(npcId || '').trim()}::${String(charId || '').trim()}`; }
function _npcCrossOpenRow(btn) {
  if (!STATE.isAdmin || _npcIsPlayerView()) return;
  const npcId = btn?.dataset?.npcId || _activeId;
  const charId = btn?.dataset?.charId || '';
  if (!npcId || npcId !== _activeId || !_npcLinkCharacter(charId)) return;
  const key = _npcCrossKey(npcId, charId);
  _npcCrossOpen = _npcCrossOpen === key ? '' : key;
  _refreshNpcCrossRelationsSection();
}
function _npcShowAllRelations(btn) {
  const npcId = btn?.dataset?.npcId || _activeId;
  if (!npcId || npcId !== _activeId) return;
  _npcCrossFilter = 'all';
  _npcCrossSearch = '';
  _npcCrossOpen = '';
  _npcSheetTab = 'relations';
  _syncNpcRoute();
  _refreshNpcCrossRelationsSection();
  _revealNpcRelations(!btn.dataset.browse);
}

function _revealNpcRelations(search = false) {
  const section = document.getElementById('npc-rd-cross-relations');
  section?.scrollIntoView({ block:'start', behavior:'instant' });
  if (search) section?.querySelector('[data-input="npcCrossSearch"]')?.focus({ preventScroll:true });
}

function _npcFoldRelations() {
  _npcSheetTab = 'fiche';
  _npcCrossOpen = '';
  _syncNpcRoute();
  _refreshNpcCrossRelationsSection();
  document.querySelector('.npc-rd-see-all')?.focus({ preventScroll:true });
}

function _npcSetExceptionLevel(btn) {
  return _npcSaveException({
    dataset: { npcId: btn?.dataset?.npcId, charId: btn?.dataset?.charId, field: 'niveau' },
    value: btn?.dataset?.value || '',
  });
}

function _npcSetExceptionType(btn) {
  const current = _npcExceptionFor(btn?.dataset?.npcId, btn?.dataset?.charId)?.typeId || '';
  const value = current === (btn?.dataset?.value || '') ? '' : (btn?.dataset?.value || '');
  return _npcSaveException({
    dataset: { npcId: btn?.dataset?.npcId, charId: btn?.dataset?.charId, field: 'typeId' },
    value,
  });
}

function _npcSetFeelingLevel(btn) {
  return _npcSaveFeeling({
    dataset: { npcId: btn?.dataset?.npcId, charId: btn?.dataset?.charId, field: 'sent' },
    value: btn?.dataset?.value || '',
  });
}

function _npcSetFeelingSuggestion(btn) {
  const current = _npcFeelingFor(btn?.dataset?.npcId, _npcLinkCharacter(btn?.dataset?.charId))?.sentiment || '';
  const value = current === (btn?.dataset?.value || '') ? '' : (btn?.dataset?.value || '');
  return _npcSaveFeeling({
    dataset: { npcId: btn?.dataset?.npcId, charId: btn?.dataset?.charId, field: 'sentiment' },
    value,
  });
}

// Saisie dans une relation encore vierge puis clic sur son niveau ou son type :
// les deux changements doivent viser le même document, même si sa création
// n'a pas encore été confirmée par le serveur.
const _creatingNpcLinks = new Map();
function _npcWriteKey(npcId, charId) {
  return STATE.adventure?.id + ':' + _npcCrossKey(npcId, charId);
}

async function _npcSaveException(el) {
  if (!STATE.isAdmin) return;
  const npcId = el?.dataset?.npcId, charId = el?.dataset?.charId, field = el?.dataset?.field;
  const character = _npcLinkCharacter(charId);
  if (!npcId || !character || !field) return;
  const choiceAction = !el?.tagName;
  const writeKey = _npcWriteKey(npcId, charId);
  const pending = _creatingNpcLinks.get(writeKey);
  if (pending) {
    await pending;
    if (writeKey !== _npcWriteKey(npcId, charId)) return;
  }
  let entry = _npcExceptionFor(npcId, charId);
  const value = field === 'secret' ? !!el.checked
    : field === 'niveau' ? (el.value === '' ? null : Math.max(0, Math.min(4, parseInt(el.value, 10))))
      : (el.value || '').trim();
  const patch = { [field]: value };
  if (field === 'typeId') patch.typeLabel = _getAffiniteType(value)?.label || '';
  const hasData = candidate => candidate && (
    _npcExceptionLevel(npcId, candidate) != null
    || !!candidate.typeId
    || !!String(candidate.notePublique || '').trim()
    || !!String(candidate.note || '').trim()
    || ['feelingSent', 'feelingSentiment', 'feelingNote'].some(key => Object.hasOwn(candidate, key))
  );
  const candidate = {
    ...(entry || { niveau: null, secret: false, typeId: null, typeLabel: '', notePublique: '', note: '' }),
    ...patch,
  };
  if (!hasData(candidate)) {
    if (entry) {
      await deleteFromCol('npc_affinites', entry.id);
      _affiPerso = _affiPerso.filter(item => item.id !== entry.id);
      _npcFlashSaved();
      _refreshNpcAffiUi({ list: true });
    }
    return;
  }
  if (!entry) {
    const data = { npcId, charId, charNom: character.nom || '', charPhoto: _charPortraitSrc(character), niveau: null, secret: false, typeId: null, typeLabel: '', notePublique: '', note: '', ...patch };
    const creation = Promise.resolve().then(() => addToCol('npc_affinites', data));
    // Garder une promesse résolue pour les changements suivants. L'erreur de
    // création est présentée par ce gestionnaire une seule fois.
    _creatingNpcLinks.set(writeKey, creation.catch(() => null));
    try {
      const id = await creation;
      if (writeKey !== _npcWriteKey(npcId, charId)) return;
      entry = { id, ...data };
      if (!_affiPerso.some(item => item.id === entry.id)) _affiPerso.push(entry);
    } catch (error) { notifySaveError(error); return; }
    finally { _creatingNpcLinks.delete(writeKey); }
    _refreshNpcAffiUi({ list:true, summary:!choiceAction, npcId, charId });
  } else {
    const previous = { ...entry };
    Object.assign(entry, patch);
    // Un bouton doit refléter immédiatement sa sélection. La sortie d'un champ
    // ne touche en revanche qu'au résumé afin de laisser le clic suivant aboutir.
    _refreshNpcAffiUi({
      targeted: choiceAction,
      summary: !choiceAction,
      npcId,
      charId,
    });
    if (!await trySave('npc_affinites', entry.id, patch)) {
      Object.assign(entry, previous);
      _refreshNpcAffiUi({
        targeted: choiceAction,
        summary: !choiceAction,
        npcId,
        charId,
      });
      return;
    }
  }
  _npcFlashSaved();
}

async function _npcRemoveException(btn) {
  const id = btn?.dataset?.id;
  if (!id) return;
  const entry = _affiPerso.find(item => item.id === id);
  if (entry && ['feelingSent', 'feelingSentiment', 'feelingNote'].some(key => Object.hasOwn(entry, key))) {
    const patch = { niveau: null, secret: false, typeId: null, typeLabel: '', notePublique: '', note: '' };
    const previous = { ...entry };
    Object.assign(entry, patch);
    if (!await trySave('npc_affinites', id, patch)) Object.assign(entry, previous);
    else _npcFlashSaved();
    _refreshNpcAffiUi({ list: true });
    _npcCrossOpen = '';
    return;
  }
  await deleteAffinitePerso(id);
  _npcCrossOpen = '';
}

async function _npcSaveFeeling(el) {
  const npcId = el?.dataset?.npcId, charId = el?.dataset?.charId, field = el?.dataset?.field;
  const character = _npcLinkCharacter(charId);
  const n = _npcs.find(item => item.id === npcId);
  if (!character || !n || !field) return;
  if (STATE.isAdmin && _npcIsPlayerView()) return;
  if (!STATE.isAdmin && !_npcCharacterAssignedToUid(character, STATE.user?.uid)) return;
  const writeKey = _npcWriteKey(npcId, charId);
  const pending = _creatingNpcLinks.get(writeKey);
  if (pending) {
    await pending;
    if (writeKey !== _npcWriteKey(npcId, charId)) return;
  }
  const choiceAction = !el?.tagName;
  const previousRelations = Array.isArray(character.relations) ? character.relations : [];
  // Sans copie du portrait PNJ (lu sur sa fiche) : cf. compactRelation.
  const relations = compactRelations(previousRelations).slice();
  const index = relations.findIndex(r => r?.npcId === npcId);
  const previous = index >= 0 ? relations[index] : null;
  const opinion = _npcFeelingFor(npcId, character);
  const value = (el.value || '').trim();
  const next = compactRelation({
    ...(previous || {}), npcId, nom: n.nom || 'PNJ',
    sent: opinion?.sent || '', sentiment: opinion?.sentiment || '', note: opinion?.note || '',
    [field]: value,
  });
  if (!next.sent && !next.sentiment && !next.note && !next.role) {
    if (index >= 0) relations.splice(index, 1);
  } else if (index >= 0) relations[index] = next;
  else relations.push(next);
  character.relations = relations;
  let entry = _npcExceptionFor(npcId, charId);
  const affinityPatch = npcFeelingPatch(next, STATE.user?.uid);
  const previousEntry = entry ? { ...entry } : null;
  if (entry) Object.assign(entry, affinityPatch);
  else {
    const id = npcFeelingId(npcId, charId);
    entry = {
      id, npcId, charId, charNom: character.nom || '', charPhoto: _charPortraitSrc(character),
      niveau: null, secret: false, typeId: null, typeLabel: '', notePublique: '', note: '',
      ...affinityPatch,
    };
    _affiPerso.push(entry);
  }
  if (choiceAction) {
    const editorUpdated = _refreshNpcFeelingEditors(npcId, charId);
    const summaryUpdated = _refreshNpcCrossSummary(npcId, charId);
    if (!editorUpdated && !summaryUpdated) _refreshActivePanel();
  } else if (!_refreshNpcCrossSummary(npcId, charId)) {
    _refreshActivePanel();
  }
  const affinitySaved = previousEntry
    ? await trySave('npc_affinites', entry.id, affinityPatch)
    : await saveDoc('npc_affinites', entry.id, entry).then(() => true).catch(error => { notifySaveError(error); return false; });
  if (!affinitySaved) {
    character.relations = previousRelations;
    if (previousEntry) Object.assign(entry, previousEntry);
    else _affiPerso = _affiPerso.filter(item => item !== entry);
    if (choiceAction) {
      const editorUpdated = _refreshNpcFeelingEditors(npcId, charId);
      const summaryUpdated = _refreshNpcCrossSummary(npcId, charId);
      if (!editorUpdated && !summaryUpdated) _refreshActivePanel();
    } else if (!_refreshNpcCrossSummary(npcId, charId)) {
      _refreshActivePanel();
    }
    return;
  }
  // Compatibilité avec le journal personnage et les anciennes vues. Cette copie
  // est secondaire : un ancien rattachement peut la refuser sans empêcher le
  // ressenti canonique enregistré dans npc_affinites.
  const canWriteLegacy = STATE.isAdmin || character.uid === STATE.user?.uid
    || (Array.isArray(character.controlDelegates) && character.controlDelegates.includes(STATE.user?.uid));
  if (canWriteLegacy) void saveDoc('characters', charId, { relations }).catch(() => {});
  _npcFlashSaved();
  if (_filterMine) _refreshList({ keepScroll: true });
}

async function _npcAddOrg(el) {
  if (!STATE.isAdmin) return;
  const n = _npcs.find(item => item.id === el?.dataset?.id);
  const value = (el?.value || '').trim();
  if (!n || !value) return;
  const organisations = [...new Set([...(n.organisations || []), value])];
  n.organisations = organisations;
  if (await trySave('npcs', n.id, { organisations })) { _npcFlashSaved(); _refreshActivePanel(); _refreshList(); }
}

async function _npcRemoveOrg(btn) {
  if (!STATE.isAdmin) return;
  const n = _npcs.find(item => item.id === btn?.dataset?.id);
  if (!n) return;
  const organisations = (n.organisations || []).filter(org => org !== btn.dataset.org);
  n.organisations = organisations;
  if (await trySave('npcs', n.id, { organisations })) { _npcFlashSaved(); _refreshActivePanel(); _refreshList(); }
}

function _npcCurrentResource(n, field, max) {
  const value = n[field];
  if (value == null || value === '' || !Number.isFinite(Number(value))) return max;
  return Math.max(0, Math.min(max, Math.trunc(Number(value))));
}

async function _npcEditCurrent(control, action) {
  if (_npcIsPlayerView()) return;
  const n = _npcs.find(item => item.id === control?.dataset?.id);
  const field = control?.dataset?.field;
  if (!n || !['hp', 'pmCurrent'].includes(field)) return;
  const totals = _npcVitalTotals(n).totals;
  const max = field === 'hp' ? totals.pv : totals.pm;
  const current = _npcCurrentResource(n, field, max);
  const next = action === 'reset' ? max : action === 'step' ? current + Number(control.dataset.delta)
    : control.value.trim() ? Number(control.value) : current;
  const value = Number.isFinite(next) ? Math.min(max, Math.max(0, Math.trunc(next))) : current;
  if (action === 'edit') control.value = String(value);
  if (value === current) return;
  const previous = n[field];
  n[field] = value;
  const saved = await trySave('npcs', n.id, { [field]: value });
  if (saved) _npcFlashSaved();
  else if (n[field] === value) n[field] = previous;
  if (n.id === _activeId) _refreshActivePanel();
}

export async function deleteAffinitePerso(id) {
  const snapshot = _affiPerso.find(a => a.id === id);
  if (!await confirmDelete('npc_affinites', id, 'Supprimer cette affinité ?', {
    title: 'Confirmation de suppression',
    snapshot,
    successMessage: 'Affinité supprimée.',
    onRestore: (restored) => { _affiPerso.push(restored); _refreshActivePanel(); },
  })) return;
  _affiPerso = _affiPerso.filter(a => a.id !== id);
  _refreshActivePanel();
}

// ── Override PAGES.npcs ───────────────────────────────────────────────────────
PAGES.npcs = renderNpcs;

// Retour/Avance entre deux PNJ ou deux panneaux : on réutilise les données déjà
// en mémoire et les abonnements existants, sans remonter la page ni relire Firestore.
document.addEventListener('app:route-sub-changed', event => {
  if (event.detail?.page !== 'npcs' || !document.querySelector('.npc-rd-page')) return;
  const editing = document.querySelector('#npc-detail-panel .npc-inline:focus');
  if (!_applyNpcRoute(event.detail.sub)) return;
  event.preventDefault();
  editing?.blur();
  _refreshList({ keepScroll: true });
  if (_npcCompact()) _showNpcRegister(false);
  _revealNpcSelection();
  _refreshActivePanel();
  if (_npcSheetTab === 'relations') _revealNpcRelations();
  else document.getElementById('npc-detail-panel')?.scrollTo(0, 0);
});

document.addEventListener('keydown', event => {
  if (!document.querySelector('.npc-rd-page')) return;
  const target = event.target;
  if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented || event.isComposing) return;
  if (target?.closest?.('dialog, .modal, .cs-fly') || document.querySelector('.modal-overlay.open,dialog[open]')) return;
  const menu = document.querySelector('.npc-rd-pop[open]');
  if (event.key === 'Escape' && menu) {
    menu.open = false;
    menu.querySelector('summary')?.focus({ preventScroll:true });
    return;
  }
  if (event.key === 'Escape' && document.querySelector('.npc-rd-roster.is-open')) {
    if (target?.id === 'npc-search' && target.value) return;
    _showNpcRegister(false);
    document.querySelector('.npc-rd-register-btn')?.focus({preventScroll:true});
    return;
  }
  if (target?.id === 'npc-search' && ['Enter','ArrowUp','ArrowDown'].includes(event.key) && _npcSearchTimer) {
    clearTimeout(_npcSearchTimer);
    _npcSearchTimer = null;
    _refreshList({ keepScroll:false });
  }
  if (target?.id === 'npc-search' && event.key === 'Enter') {
    event.preventDefault();
    const row = document.querySelector('#npc-list-items .npc-rd-row.is-active') || document.querySelector('#npc-list-items .npc-rd-row');
    if (row) {
      _selectNpcRow(row.dataset.id);
      if (!_npcCompact()) row.focus({preventScroll:true});
    }
    return;
  }
  const typing = target?.matches?.('input, textarea, select, [contenteditable="true"]');
  if (target?.matches?.('.npc-rd-name,.npc-rd-role,.npc-rd-place input,[data-change="npcAddOrg"]') && event.key === 'Enter') {
    event.preventDefault();
    target.blur();
    return;
  }
  if (target?.id === 'npc-rd-event-text' && event.key === 'Enter') {
    event.preventDefault();
    _npcAddRelationEvent({ dataset: { id: target.dataset.npcId } });
    return;
  }
  if (!typing && event.key === '/') {
    event.preventDefault();
    _showNpcRegister(true, { focusSearch:true });
    return;
  }
  if (!typing && event.key.toLowerCase() === 'n' && STATE.isAdmin && _npcView === 'mj') {
    event.preventDefault();
    _npcCreate();
    return;
  }
  if (!typing && /^[1-4]$/.test(event.key)) {
    const button = document.querySelectorAll('.npc-rd-tabs [data-tab]')[Number(event.key) - 1];
    if (!button) return;
    event.preventDefault();
    _npcSetSheetTab(button.dataset.tab);
    return;
  }
  if ((!typing || target?.id === 'npc-search') && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
    const list = [...new Set([...document.querySelectorAll('#npc-list-items .npc-rd-row')].map(row => row.dataset.id))];
    if (!list.length) return;
    event.preventDefault();
    const index = list.indexOf(_activeId);
    const next = event.key === 'ArrowDown' ? Math.min(list.length - 1, index + 1) : Math.max(0, index - 1);
    _selectNpcRow(list[next], {fromSearch:target?.id === 'npc-search'});
  }
});


registerActions({
  _npcSearch:                 (el) => _npcSearch(el.value),
  npcRegister:                (btn) => {
    const open = btn.classList.contains('npc-rd-register-btn');
    _showNpcRegister(open, { focusSearch:open });
  },
  npcRecent:                  (btn) => {
    _clearNpcFilters();
    const group = _npcGroupEntries(_getFiltered()).find(g => g.items.some(n => n.id === btn.dataset.id));
    if (group && _npcCollapsedGroups.delete(group.key)) lsJson.set('npc:collapsed-groups', [..._npcCollapsedGroups]);
    _refreshList();
    _selectNpcRow(btn.dataset.id);
  },
  npcToggleFilters:           _toggleNpcFilters,
  npcClearFilters:            () => { _clearNpcFilters(); _refreshList({keepScroll:false}); },
  npcSetView:                (btn) => _npcSetView(btn),
  npcSetPreviewPlayer:       (el) => _npcSetPreviewPlayer(el),
  npcSetOrgFilter:           (el) => _npcSetOrgFilter(el),
  npcSetGroupBy:             (el) => _npcSetGroupBy(el),
  npcToggleGroup:            (btn) => _npcToggleGroup(btn),
  npcToggleIncomplete:       () => _npcToggleIncomplete(),
  npcToggleMine:             () => _npcToggleMine(),
  npcCreateFromSearch:       () => _npcCreateFromSearch(),
  npcInlineSave:             (el) => _npcInlineSave(el),
  npcPreviewDerived:         (el) => _npcPreviewDerived(el),
  npcAllocateStat:           (btn) => _npcAllocateStat(btn),
  npcAdjustVital:            (btn) => _npcAdjustVital(btn),
  npcEditLevel:              (btn) => _npcEditLevel(btn),
  npcSetAffiniteNiveau:      (btn) => _npcSetAffiniteNiveau(btn),
  npcSetAffiniteMode:        (btn) => _npcSetAffiniteMode(btn),
  npcEventDelta:             (btn) => _npcEventDelta(btn),
  npcToggleEvent:            _toggleNpcEvent,
  npcEditEventText:          (btn) => btn.parentElement.querySelector('[data-focus="text"]')?.click(),
  npcEventDraft:             (el) => { _npcEventDrafts.set(el.dataset.npcId, { text:el.value, delta:_histEditDelta }); },
  npcPostureSettings:        (btn) => {
    const settings = document.getElementById('npc-posture-settings');
    settings.hidden = !settings.hidden;
    _npcPostureOpen = settings.hidden ? '' : btn.dataset.id;
    btn.setAttribute('aria-expanded', String(!settings.hidden));
  },
  npcEventDeltaCustom:       (btn) => _npcEventDeltaCustom(btn),
  npcAddRelationEvent:       (btn) => _npcAddRelationEvent(btn),
  npcToggleRelationHistory:  (btn) => _npcToggleRelationHistory(btn),
  npcDeleteRelationEvent:    (btn) => _npcDeleteRelationEvent(btn),
  npcGoPosture:              () => _npcGoPosture(),
  npcGoMissing:              (btn) => _npcGoMissing(btn),
  npcCrossFilter:            (btn) => _npcCrossFilterSet(btn),
  npcCrossSearch:            (el) => _npcCrossSearchInput(el),
  npcFoldRelations:          _npcFoldRelations,
  npcCrossSort:              (el) => _npcCrossSortSet(el),
  npcCrossOpen:              (btn) => _npcCrossOpenRow(btn),
  npcShowAllRelations:       (btn) => _npcShowAllRelations(btn),
  npcSetExceptionLevel:      (btn) => _npcSetExceptionLevel(btn),
  npcSetExceptionType:       (btn) => _npcSetExceptionType(btn),
  npcFeelingCharacter:       (btn) => _npcFeelingCharacter(btn),
  npcSetFeelingLevel:        (btn) => _npcSetFeelingLevel(btn),
  npcSetFeelingSuggestion:   (btn) => _npcSetFeelingSuggestion(btn),
  npcSaveException:          (el) => _npcSaveException(el),
  npcRemoveException:        (btn) => _npcRemoveException(btn),
  npcSaveFeeling:            (el) => _npcSaveFeeling(el),
  npcAddOrg:                 (el) => _npcAddOrg(el),
  npcRemoveOrg:              (btn) => _npcRemoveOrg(btn),
  npcAdjustCurrent:          (btn) => _npcEditCurrent(btn, 'step'),
  npcResetCurrent:           (btn) => _npcEditCurrent(btn, 'reset'),
  npcSetCurrent:             (el) => _npcEditCurrent(el, 'edit'),
  npcRelSelect:              (btn) => { const id = btn?.dataset?.affId || null; _npcRelSel = (id && _npcRelSel !== id) ? id : null; _refreshActivePanel(); },
  npcCharPickFilter:         (el)  => { const q = (el.value || '').trim().toLowerCase(); el.closest('.npc-charpick-panel')?.querySelectorAll('.npc-charpick-opt').forEach(o => { o.style.display = o.textContent.toLowerCase().includes(q) ? '' : 'none'; }); },
  npcOpenLinkModal:          (btn) => _npcOpenLinkModal(btn),
  npcCloseModal:             ()    => closeModal(),
  npcLinkPickChar:           (btn) => { _npcLink.charId = btn.dataset.charId; _npcLink.charNom = btn.dataset.charNom; document.querySelectorAll('.npc-linkmodal-tile').forEach(t => t.classList.toggle('is-sel', t === btn)); _npcLinkUpdateConfirm(); },
  npcLinkPickType:           (btn) => { _npcLink.typeId = btn.dataset.typeId; document.querySelectorAll('.npc-linkmodal-type').forEach(t => t.classList.toggle('is-sel', t === btn)); _npcLinkUpdateConfirm(); },
  npcLinkModalFilter:        (el)  => { const q = (el.value || '').trim().toLowerCase(); document.querySelectorAll('.npc-linkmodal-tile').forEach(t => { t.style.display = t.textContent.toLowerCase().includes(q) ? '' : 'none'; }); },
  npcLinkConfirm:            ()    => _npcLinkConfirm(),
  npcSetTab:                 (btn) => _npcSetSheetTab(btn?.dataset?.tab),
  // Deck de sorts PNJ (hôte-aware via forms.js) — dispo sur la page PNJ.
  toggleSort:                (btn) => _spellToggle(Number(btn.dataset.idx), btn),
  duplicateSort:             (btn) => _spellDuplicate(Number(btn.dataset.idx)),
  setSortValidation:         (btn) => _spellSetVal(Number(btn.dataset.idx), btn.dataset.val),
  deleteSort:                (btn) => _spellDelete(Number(btn.dataset.idx)),
  npcSaveOrgs:               (el) => _npcSaveOrgs(el),
  npcSetWeapon:              (el) => _npcSetWeapon(el),
  npcEquipSlot:              (el) => _npcEquipSlot(el),
  npcOpenEquipPicker:        (btn) => _npcOpenEquipPicker(btn),
  npcEquipPickerSearch:      (el) => _npcEquipPickerSearch(el),
  npcEquipPickerFilter:      (el) => _npcEquipPickerFilter(el),
  npcEquipPickerSort:        (el) => _npcEquipPickerSort(el),
  npcEquipPickerToggleFilters: () => _npcEquipPickerToggleFilters(),
  npcEquipPickerReset:       () => _npcEquipPickerReset(),
  npcEquipPickerClearSearch: () => _npcEquipPickerClearSearch(),
  npcPickEquipItem:          (btn) => _npcPickEquipItem(btn),
  npcClearEquipSlot:         (btn) => _npcClearEquipSlot(btn),
  npcOpenManualEquip:        (btn) => _npcOpenManualEquip(btn),
  npcSaveManualEquip:        (btn) => _npcSaveManualEquip(btn),
  npcManualEquipCancel:      () => popModal(),
  npcEditAction:             (btn) => _npcEditAction(btn),
  npcDeleteAction:           (btn) => _npcDeleteAction(btn),
  npcSetPanel:               (btn) => _npcSetPanel(btn?.dataset?.panel),
  npcSetPhoto:               (btn) => _npcSetPhoto(btn),
  npcAddPortrait:            (btn) => _npcAddPortrait(btn),
  npcSelectPortrait:         (btn) => _npcSelectPortrait(btn),
  npcDeletePortrait:         (btn) => _npcDeletePortrait(btn),
  npcViewPhoto:              (btn) => _npcViewPhoto(btn),
  npcSetStatut:              (btn) => _npcSetStatut(btn),
  npcSetListView:            (btn) => _npcSetListView(btn),
  npcSetStatusFilter:        (btn) => _npcSetStatusFilter(btn),
  npcToggleHiddenFilter:     ()    => _npcToggleHiddenFilter(),
  npcEditOrgIcon:            (btn) => _npcEditOrgIcon(btn),
  npcPickOrgIcon:            (btn) => _npcPickOrgIcon(btn),
  npcResetOrgIcon:           (btn) => _npcResetOrgIcon(btn),
  npcApplyOrgIconInput:      (btn) => _npcApplyOrgIconInput(btn),
  npcToggleActivite:         (btn) => _npcToggleActivite(btn),
  npcToggleEmbauchable:      (btn) => _npcToggleEmbauchable(btn),
  npcToggleRecrutable:       (btn) => _npcToggleRecrutable(btn),
  npcAddEvent:               (btn) => _npcAddEvent(btn),
  npcAffiField:              (el) => _npcAffiField(el),
  npcAddAffiPerso:           (btn) => _npcAddAffiPerso(btn),
  npcCharPickToggle:         (btn) => _npcCharPickToggle(btn),
  npcCharPickSelect:         (btn) => _npcCharPickSelect(btn),
  npcCreate:                 () => _npcCreate(),
  _mjStatsFilter:            (el) => _mjStatsFilter(el.value),
  deleteNpc:               (btn) => deleteNpc(btn.dataset.id),
  _deleteNpcThenClose:     (btn) => deleteNpc(btn.dataset.id).then(ok => { if (ok) closeModal(); }),
  selectNpc:                  (btn) => _selectNpcRow(btn.dataset.id),
  deleteAffinitePerso:     (btn) => deleteAffinitePerso(btn.dataset.id),
  openAffiniteTypesManager:()   => openAffiniteTypesManager(),
  saveAffiniteSeuils:      ()   => saveAffiniteSeuils(),
  resetAffiniteSeuils:     ()   => resetAffiniteSeuils(),
  openAffiniteSeuilsModal: ()   => openAffiniteSeuilsModal(),
  editHistoriqueEntry:     (btn) => editHistoriqueEntry(btn, btn.dataset.npcId, Number(btn.dataset.idx), btn.dataset.focus),
  deleteHistoriqueEntry:   (btn) => deleteHistoriqueEntry(btn.dataset.npcId, Number(btn.dataset.idx)),
  deleteAffiniteType:      (btn) => deleteAffiniteType(btn.dataset.id),
  saveAffiniteType:        ()   => saveAffiniteType(),
  _aftCancelEdit:          ()   => _aftCancelEdit(),
  _aftEditType:            (btn) => _aftEditType(btn.dataset.id),
  _aftSelectEmoji:         (btn) => _aftSelectEmoji(btn.dataset.val),
  _aftSelectColor:         (btn) => _aftSelectColor(btn.dataset.val),
  _aftColorPickerInput:    (el) => _aftColorPickerInput(el),
  _aftColorHexInput:       (el) => _aftColorHexInput(el),
  _aftColorHexCommit:      (el) => _aftColorHexCommit(el),
  _openMjStatsView:        ()   => _openMjStatsView(),
  _npcSelectOrg:           (btn) => _npcSelectOrg(btn),
  _npcBackToOrgs:          ()   => _npcBackToOrgs(),
  _mjEditField:            (btn) => _mjEditField(btn.dataset.npcId, btn.dataset.field),
  _mjOpenNpc:              (btn) => _mjOpenNpc(btn.dataset.id),
});
