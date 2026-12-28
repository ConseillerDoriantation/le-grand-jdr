// ══════════════════════════════════════════════════════════════════════════════
// VTT-MINI-FICHE.JS — Mini-fiche personnage (Table de Jeu Virtuelle)
// ══════════════════════════════════════════════════════════════════════════════
// Extrait de vtt.js (Phase 1 du découpage, voir docs/vtt-decomposition.md).
// Panneau flottant à 5 onglets (Combat / Capacités / Sorts / Sac / Journal)
// joueur. État partagé miniUid/miniCharId via VS ; affichage de sorts réutilisé
// depuis vtt.js (helpers _vttSort*/_vttDisplayRunes, circulaires).
// ══════════════════════════════════════════════════════════════════════════════

import { db, updateDoc, writeBatch, addDoc, serverTimestamp } from '../../config/firebase.js';
import { STATE } from '../../core/state.js';
import { VS } from './vtt-state.js';
import { buildSelect } from './vtt-builds.js';
import { actionKindFilters, bindKindFilters } from './vtt-action-picker.js';
import { _esc, _norm, loadingHtml, foldText, plural } from '../../shared/html.js';
import { showNotif } from '../../shared/notifications.js';
import { openModal, confirmModal } from '../../shared/modal.js';
import { buildInventoryEquipPatch, getArmorSetData, getCharFullDamageProfile, syncEquipmentAfterInventoryMutation, _getTraits } from '../../shared/equipment-utils.js';
import { calcSpellDuration, calcSpellTargets, getProtectionRestoreMode, isLightSpell, lightSpellRadius } from '../../shared/spell-runes.js';
import { recipeRunes, runeEffect, isRuneSpecial, weaveText } from '../../shared/rune-forge.js';
import { pulseText } from '../../shared/rune-pulses.js';
import { ZONE_SHAPES, _zoneDims, _zoneCount } from '../../shared/spell-zones.js';
import { getDamageTypeById, damageTypeEmitsLight } from '../../shared/damage-types.js';
import {
  calcCA,
  calcDeckMax,
  calcPalier,
  calcVitesse,
  calcOr,
  computeEquipStatsBonus,
  getItemStatBonus,
  statShort,
  getMod,
  favoriteFirst,
} from '../../shared/char-stats.js';
import { useGold } from '../../shared/economy.js';
import { updateInCol, loadCollection, loadCollectionWhere, getDocData, getCurrentAdventureId } from '../../data/firestore.js'; // lecture recettes/boutique (couche quota)
// ── Craft génératif (« Forger ») ─────────────────────────────────────────────
import { craftCategoryFor, craftCategoryForItem, itemCraftSignals, craftDD, craftRecycleQty, resolveCraftAttempt, countInventoryItem } from '../../shared/craft-engine.js';
import { loadCraftSettings, getCraftSettings, craftRecipeMaterials } from '../../shared/craft-settings.js';
import { loadUpgradeSettings, getUpgradeSettings } from '../../shared/upgrade-settings.js';
import { loadRarities, _rareteLabel } from '../../shared/rarity.js';
import { loadWeaponFormats } from '../../shared/weapon-formats.js';
import { prepareLevelGain, levelSummaryHtml } from '../characters/level-summary.js';
import { weaponStrike } from '../../shared/weapon-strike.js';
import { talentStatus } from '../../shared/character-talents.js';
import { getMainWeapon } from '../../shared/equipment-utils.js';
import { normalizeWeaponDefaults, weaponHands } from '../../shared/weapon-family.js';
import { normalizeDiceSkills, DICE_SKILLS_DEFAULT } from '../../shared/dice-skills.js';
import { formatArmorSetEffect, getArmorSetDefinition, getArmorTypeOptions } from '../../shared/armor-set-settings.js';
import { shopItemToInvEntry } from '../../shared/inventory-utils.js';
import { inventoryArt, hydrateSheetArt } from '../../shared/inventory-art.js';
import { inventoryHistoryPayload, makeInventoryHistoryEntry } from '../../shared/inventory-history.js';
import { recyclableTraits } from '../../shared/trait-recycling.js';
import { bumpSkill, statsRollContext } from '../../shared/stats.js';
import { _chrRef, _logCol } from './vtt-refs.js'; // refs Firestore perso + log VTT (leaf)
import { _STAT_COLOR } from './vtt-constants.js'; // constantes pures (leaf)
import { _vttPanelError } from './vtt-utils.js'; // frontière d'erreur (leaf)
import { isCharacterGrantedToUid, resolveCharacterControlToken } from './vtt-token-control.js';
import { _effectDisplay, _vttSortDmgFormula,
         _vttSortSoinFormula, _vttSpellActionMode, _vttDisplayRunes,
         } from './vtt-spell-display.js'; // formules de sorts (leaf — mini-fiche découplée de vtt.js)
import { spellVM, _calcSortMana, _getSortCA, _calcSortReduction, _calcSortDeplacement } from '../characters/spells-calc.js'; // ressource de coût + régén PM
import { spellCastRangeLabel, getSpellCastConsumable } from '../../shared/spell-cast-requirements.js';
import { checkModeLabel, prepareChecks } from './vtt-checks.js';
import { CONDITION_BY_ID, _conditionStatRollMode, _savingThrowRollMode, _miniCaster, _sheetSpellValues } from './vtt.js';
import { spellKey, assignedSpell } from './vtt-command-keys.js';
import { _spellKeys, _slotOptions, sheetSpellOptions } from './vtt-spell-bindings.js';
import { _live, _vttBestWeaponRange } from './vtt-effective.js';
import { _renderPresenceCol } from './vtt-presence.js'; // circ. (toggle mini → refresh colonne)
import {
  equipmentSlotAcceptsItem, getEquipmentSlot, getEquipmentSlots,
  getPrimaryWeaponSlotId,
} from '../../shared/equipment-slots.js';
import { deckHasRoomFor, getDeckUsage, isAlwaysPreparedSpell, spellValidationState } from '../../shared/spell-deck.js';
import { lsJson } from '../../shared/local-storage.js';
import { characterPortraitSrc } from '../../shared/portraits.js';
import { combatStyleRuleLabels, detectCombatStyle, splitStyleLabel } from '../../shared/combat-styles.js';
import { localDayKey } from '../../shared/format.js';
import { jsonClone } from '../../shared/clone.js';

let _miniTab = 'combat'; // onglet actif de la mini-fiche (état local)
let _msSac   = 'obj';    // sous-onglet du Sac : 'obj' | 'craft'
let _miniRosterUid = null; // joueur dont on affiche personnages possédés + délégués
let _msStyleOpen = false;
let _msOpenCap = null;
let _msHistoryOpen = false;

// ── Constantes & état local ─────────────────────────────────────────
const _MS_STATS   = [
  { key:'force',        abbr:'FOR' }, { key:'dexterite',    abbr:'DEX' },
  { key:'constitution', abbr:'CON' }, { key:'intelligence', abbr:'INT' },
  { key:'sagesse',      abbr:'SAG' }, { key:'charisme',     abbr:'CHA' },
];
let _msOpenNote   = null; // index de la note dépliée (onglet Notes)
let _msNoteQuery = '';
let _msOpenSpell  = null; // id/index du sort déplié (onglet Sorts)
let _msInvQuery   = '', _msInvCat  = 'all';
let _msSortQuery  = '', _msSortCat = 'prep';
let _msSortKind = '';
let _msCraftQuery = '';   // filtre de recherche de l'onglet Craft

// MINI-FICHE PERSONNAGE — V2
// ═══════════════════════════════════════════════════════════════════

// Slots canoniques — mêmes clés que la vraie fiche personnage (characters/combat.js
// + characters/equipment.js). NE PAS inventer d'emplacements ici.
const _msSlots = () => getEquipmentSlots();

// ─── Helpers locaux ───────────────────────────────────────────────

function _msCatItem(item) {
  const t = _norm(item?.template || item?.type || '');
  if (t === 'consommable') return 'consommable';
  if (t === 'arme'   || item?.degats)                     return 'arme';
  if (t === 'armure' || item?.slotArmure || item?.typeArmure) return 'armure';
  if (t === 'bijou'  || item?.slotBijou)                  return 'bijou';
  return 'divers';
}

function _msEquipStatBonuses(item = {}) {
  return _MS_STATS
    .map(s => ({ ...s, value: getItemStatBonus(item, s.key) }))
    .filter(s => s.value);
}

function _msEquipTraits(item = {}) {
  return _getTraits(item).map(t => String(t || '').trim()).filter(Boolean);
}

function _msEquipSourceItem(equipped = {}, inv = []) {
  if (!equipped?.nom) return equipped;
  const idx = Number(equipped.sourceInvIndex);
  const source = Number.isInteger(idx) && idx >= 0 ? inv[idx] : null;
  if (!source?.nom) return equipped;
  if (equipped.itemId && source.itemId && equipped.itemId !== source.itemId) return equipped;
  if (equipped.itemId && source.itemId === equipped.itemId) return source;
  return _norm(source.nom || '') === _norm(equipped.nom || '') ? source : equipped;
}

function _msEquipContributionHtml(item = {}, opts = {}) {
  if (!item?.nom) return '';
  const compact = !!opts.compact;
  const label = opts.label ? `<span class="vtt-ms-equip-label">${_esc(opts.label)}</span>` : '';
  const stats = _msEquipStatBonuses(item);
  const traits = _msEquipTraits(item);
  const statHtml = stats.map(s => `
    <span class="vtt-ms-equip-chip is-stat ${s.value > 0 ? 'is-positive' : 'is-negative'}">
      ${s.abbr} ${s.value > 0 ? '+' : ''}${s.value}
    </span>`).join('');
  const shownTraits = compact ? traits.slice(0, 3) : traits;
  const traitHtml = shownTraits.map(t =>
    `<span class="vtt-ms-equip-chip is-trait" title="${_esc(t)}">${_esc(t)}</span>`
  ).join('');
  const hiddenCount = traits.length - shownTraits.length;
  const moreHtml = hiddenCount > 0
    ? `<span class="vtt-ms-equip-chip is-more" title="${_esc(traits.slice(shownTraits.length).join(', '))}">+${hiddenCount}</span>`
    : '';
  if (!statHtml && !traitHtml && !moreHtml) return '';
  return `<div class="vtt-ms-equip-contrib${compact ? ' is-compact' : ''}">${label}${statHtml}${traitHtml}${moreHtml}</div>`;
}

function _msRarityMeta(item = {}) {
  const raw = foldText(item.rarete || item.rarity || '').trim().replace(/[\s-]+/g, '_');
  const map = {
    '1': ['Commun', '#9ca3af'], commun: ['Commun', '#9ca3af'], commune: ['Commun', '#9ca3af'],
    '2': ['Peu commun', '#22c38e'], peu_commun: ['Peu commun', '#22c38e'], peu_commune: ['Peu commun', '#22c38e'],
    '3': ['Rare', '#4f8cff'], rare: ['Rare', '#4f8cff'],
    '4': ['Très rare', '#b47fff'], tres_rare: ['Très rare', '#b47fff'],
    '5': ['Légendaire', '#f59e0b'], legendaire: ['Légendaire', '#f59e0b'],
  };
  const [label, color] = map[raw] || [_rareteLabel(item.rarete) || 'Commun', '#9ca3af'];
  return { label, color };
}

function _msWeaponUsesTwoHands(item = {}) {
  return weaponHands(item) === 2;
}

function _msSigned(value) {
  const number = Number(value) || 0;
  return `${number >= 0 ? '+' : ''}${number}`;
}

function _msBuildEquipItem(slot, item, invIndex) {
  if (!item) return null;
  const isWeapon = getEquipmentSlot(slot)?.kind === 'weapon';
  const base = {
    nom: item.nom||'',
    fo: getItemStatBonus(item, 'force'), dex: getItemStatBonus(item, 'dexterite'),
    in: getItemStatBonus(item, 'intelligence'), sa:  getItemStatBonus(item, 'sagesse'),
    co: getItemStatBonus(item, 'constitution'), ch:  getItemStatBonus(item, 'charisme'),
    traits: _msEquipTraits(item),
    sourceInvIndex: invIndex, itemId: item.itemId||'',
  };
  if (isWeapon) {
    const statAtk = item.toucherStat || item.statAttaque
      || (String(item.format||'').includes('Mag.') ? 'intelligence'
          : String(item.format||'').includes('Dist.') ? 'dexterite' : 'force');
    return { ...base,
      degats: item.degats||'', degatsStat: item.degatsStat||statAtk,
      toucherStat: statAtk, typeArme: item.typeArme||'',
      sousType: item.sousType||'', mains: item.mains||item.maniement||'', rarete: item.rarete||'',
      portee: item.portee||'', particularite: item.particularite||item.effet||'',
      format: item.format||'' };
  }
  return { ...base,
    ca: parseInt(item.ca)||0, typeArmure: item.typeArmure||'',
    slotArmure: item.slotArmure||'', slotBijou: item.slotBijou||'' };
}

function _msCharacterGrantedToUid(character, uid) {
  return isCharacterGrantedToUid(character, VS.tokens, uid, VS.characters);
}

function _msControlsCharacter(character, uid = STATE.user?.uid) {
  return !!STATE.isAdmin || _msCharacterGrantedToUid(character, uid);
}

function _msCanEdit(uid, charId = VS.miniCharId) {
  if (STATE.isAdmin) return true;
  const character = charId ? VS.characters[charId] : null;
  if (character) return _msControlsCharacter(character);
  return !!uid && STATE.user?.uid === uid;
}

function _msAvailableCharacters(uid) {
  const all = Object.values(VS.characters || {});
  // Le menu représente le roster du joueur ouvert, pas les droits globaux du
  // spectateur MJ. Il réunit propriété, délégation canonique et anciens tokens.
  const controllerUid = STATE.isAdmin ? uid : (STATE.user?.uid || uid);
  const available = all.filter(character => _msCharacterGrantedToUid(character, controllerUid));
  return favoriteFirst(available);
}

// Sécurité — droit d'OUVRIR/VOIR une mini-feuille (contenu privé : équipement,
// sac, or, notes…). Un joueur ne peut voir que la sienne, ou celle d'un
// personnage qu'il contrôle réellement via un token possédé/délégué. Le MJ, tout.
// Empêche de consulter la fiche d'un autre joueur depuis la présence ou un token.
function _msCanView(uid, charId = null) {
  if (_msCanEdit(uid, charId)) return true;
  if (charId) return !!resolveCharacterControlToken(charId, VS.tokens, STATE.user?.uid, VS.characters);
  return false;
}

// La délégation donne accès à la fiche complète. Le fallback token conserve la
// compatibilité avec une ancienne délégation pas encore migrée sur le personnage.
function _msCanEditVitals(charId, uid) {
  if (_msCanEdit(uid, charId)) return true;
  return !!resolveCharacterControlToken(charId, VS.tokens, STATE.user?.uid, VS.characters);
}

// Reproduit STRICTEMENT la logique de characters/equipment.js (editEquipSlot)
// pour que les items équipables dans la vraie fiche le soient aussi ici.
function _msItemFitsSlot(item, slot, equip, idx) {
  if (!item?.nom) return false;
  // Déjà équipé dans un autre slot → exclu
  if (Object.entries(equip).some(([s, e]) => s !== slot && e?.sourceInvIndex === idx)) return false;

  return equipmentSlotAcceptsItem(slot, item);
}

// ─── Icônes SVG monochromes (remplacent les emojis multicolores, incohérents) ──
// Style « ligne » (currentColor), taille 1em, cohérent avec le reste du design.
const _MS_ICONS = {
  combat: '<path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="m13 19 6-6"/><path d="m16 16 4 4"/><path d="m19 21 2-2"/>',
  equip:  '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  sorts:  '<path d="M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1m0-12.8-2.1 2.1M7.7 16.3l-2.1 2.1"/><circle cx="12" cy="12" r="3.2"/>',
  inv:    '<path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/>',
  craft:  '<path d="m15.5 12.5-8 8a2.12 2.12 0 0 1-3-3l8-8"/><path d="M17.64 15 22 10.64"/><path d="m20.9 11.7-1.24-1.25c-.6-.6-.94-1.4-.94-2.25v-.86L16 4.6a5.56 5.56 0 0 0-3.94-1.64H9l.92.82A6.18 6.18 0 0 1 12 8.4v1.56l2 2h.86c.85 0 1.65.34 2.25.94l1.24 1.24"/>',
  compte: '<circle cx="8" cy="8" r="6"/><path d="M18.09 10.37A6 6 0 1 1 10.34 18"/><path d="M7 6h1v4"/><path d="m16.71 13.88.7.71-2.82 2.82"/>',
  notes:  '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
  dice:   '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.1"/><circle cx="15.5" cy="15.5" r="1.1"/><circle cx="15.5" cy="8.5" r="1.1"/><circle cx="8.5" cy="15.5" r="1.1"/>',
  bolt:   '<path d="M13 2 3 14h7l-1 8 10-12h-7z"/>',
  unlock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
  send:   '<path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><path d="M16 6 12 2 8 6"/><path d="M12 2v13"/>',
  trash:  '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  recycle:'<path d="M7 19H4.8a2 2 0 0 1-1.7-3l1.5-2.6"/><path d="m13.5 4.3 1.2-2a2 2 0 0 1 3.5 0l1.3 2.3"/><path d="M17 19h2.2a2 2 0 0 0 1.7-3l-1.3-2.2"/><path d="m8.5 4.3-3 5.2"/><path d="m14 22-3.2-5.5 6.2.1"/><path d="m3.3 10.5 5.2-1.4"/>',
  ring:   '<circle cx="12" cy="15" r="5.5"/><path d="M8.5 10 12 4l3.5 6"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  check:  '<path d="m5 12 4 4L19 6"/>',
  x:      '<path d="M18 6 6 18M6 6l12 12"/>',
  potion: '<path d="M9 3h6"/><path d="M10 3v5L5 17a3 3 0 0 0 2.6 4.5h8.8A3 3 0 0 0 19 17l-5-9V3"/>',
  misc:   '<rect x="4" y="7" width="16" height="13" rx="2"/><path d="M9 7V5a3 3 0 0 1 6 0v2"/>',
  capa:   '<path d="M12 3.5l2.5 5.2 5.7.8-4.1 4 1 5.6L12 16.4l-5.1 2.7 1-5.6-4.1-4 5.7-.8z"/>',
  journal:'<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 1 6.5 18H20v3H6.5"/>',
  shield: '<path d="M12 3l7 3v5.5c0 4.3-3 7.7-7 9.5-4-1.8-7-5.2-7-9.5V6z"/>',
  move:   '<path d="M13 4a1.6 1.6 0 1 1 0 .01M9 20l2.5-6 3 2.5V21M8 11l3-3 3.5 2 2.5 3.5M11.5 8 9.5 13"/>',
  out:    '<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>',
  down:   '<path d="M6 9l6 6 6-6"/>',
  plus:   '<path d="M12 5v14M5 12h14"/>',
  minus:  '<path d="M5 12h14"/>',
  give:   '<path d="M4 12h12M12 7l5 5-5 5"/><path d="M20 5v14"/>',
  coin:   '<circle cx="12" cy="12" r="8"/><path d="M9.5 9.5c0-1 1-1.8 2.5-1.8s2.5.7 2.5 1.8-1 1.7-2.5 1.7-2.5.7-2.5 1.8 1 1.8 2.5 1.8 2.5-.8 2.5-1.8M12 6.3v11.4"/>',
  lock:   '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
};
function _msIco(name, cls = 'vtt-ms-ic') {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${_MS_ICONS[name] || ''}</svg>`;
}

// ─── Handlers exposés ────────────────────────────────────────────

function _vttMsTab(tab) { _miniTab = tab; _msPop = null; if (VS.miniUid) _renderMiniSheet(VS.miniUid); }
function _vttMsStyleToggle() { _msStyleOpen = !_msStyleOpen; if (VS.miniUid) _renderMiniSheet(VS.miniUid); }
function _vttMsToggleCap(idx) { idx = parseInt(idx); _msOpenCap = _msOpenCap === idx ? null : idx; if (VS.miniUid) _renderMiniSheet(VS.miniUid); }
function _vttMsToggleHistory() { _msHistoryOpen = !_msHistoryOpen; if (VS.miniUid) _renderMiniSheet(VS.miniUid); }
function _vttMsEscape(allowSheet = true) {
  if (_msPop) { _msClosePop(); return true; }
  if (allowSheet && VS.miniUid) { _vttToggleMiniSheet(VS.miniUid, VS.miniCharId); return true; }
  return false;
}
function _vttMsFocusSearch() {
  if (!VS.miniUid) return false;
  const input = document.querySelector('#vtt-mini-panel .vtt-ms-fsearch-input');
  if (!input) return false;
  input.focus(); input.select();
  return true;
}

// ── Filtres des onglets Sac / Sorts ──────────────────────────────
// Barre commune : puces de catégorie + champ de recherche. `kind` = 'inv'|'sorts'.
// `chips` = [{ key, label, color? }] ; la puce active vient de l'état module.
function _msFilterBar(kind, chips, query) {
  const activeCat = kind === 'inv' ? _msInvCat : kind === 'sorts' ? _msSortCat : 'all';
  const catFn     = kind === 'inv' ? '_vttMsInvCat' : '_vttMsSortCat';
  const searchFn  = kind === 'inv' ? '_vttMsInvSearch' : kind === 'sorts' ? '_vttMsSortSearch' : '_vttMsCraftSearch';
  const clrFn     = kind === 'inv' ? '_vttMsInvClear' : kind === 'sorts' ? '_vttMsSortClear' : '_vttMsCraftClear';
  // ch.label / ch.color viennent de noms de catégorie saisis par le joueur → échappés.
  const chipsHtml = chips.map(ch =>
    `<button type="button" class="vtt-ms-fchip${activeCat===ch.key?' active':''}"${ch.color?` style="--chip-col:${_esc(ch.color)}"`:''}
      data-vtt-fn="${catFn}" data-vtt-args="${ch.key}|$this">${_esc(ch.label)}</button>`
  ).join('');
  const ph = kind === 'inv' ? 'Rechercher un objet…' : kind === 'sorts' ? 'Rechercher un sort…' : 'Rechercher…';
  return `<div class="vtt-ms-filter" data-kind="${kind}">
    <div class="vtt-ms-fsearch">
      <span class="vtt-ms-fsearch-ic">${_msIco('search')}</span>
      <input type="text" id="vtt-ms-search-${kind}" aria-label="${ph}" class="vtt-ms-fsearch-input" placeholder="${ph}"
        value="${_esc(query)}" data-vtt-fn="${searchFn}" data-vtt-on="input" data-vtt-args="$value">
      ${query ? `<button type="button" class="vtt-ms-fsearch-clr" title="Effacer" data-vtt-fn="${clrFn}">${_msIco('x')}</button>` : '<kbd class="vtt-ms-fsearch-kbd">/</kbd>'}
    </div>
    ${chipsHtml ? `<div class="vtt-ms-fchips">${chipsHtml}</div>` : ''}
  </div>`;
}

// Applique le filtre Sac (catégorie + recherche) par show/hide, sans re-render.
function _msApplyInvFilter() {
  const q = _norm(_msInvQuery);
  const items = document.querySelectorAll('#vtt-mini-panel .vtt-ms-inv-item');
  let anyVisible = false;
  items.forEach(item => {
    const familyOk = _msInvCat === 'all' || item.dataset.family === _msInvCat;
    const visible = familyOk && (!q || (item.dataset.name || '').includes(q));
    item.style.display = visible ? '' : 'none';
    if (visible) anyVisible = true;
  });
  _msToggleEmpty('inv', anyVisible || !items.length);
}

// Applique le filtre Sorts (catégorie / deck actif + recherche) sans re-render.
function _msApplySortFilter() {
  const q = _norm(_msSortQuery);
  const cards = document.querySelectorAll('#vtt-mini-panel .vtt-ms-spellgrid .vtt-ms-sp');
  let anyVisible = false;
  cards.forEach(card => {
    const catOk = _msSortCat === 'all'
      || (_msSortCat === 'prep' ? card.dataset.actif === '1' : card.dataset.type === _msSortCat);
    const m = catOk && (!_msSortKind || card.dataset.actionKind === _msSortKind) && (!q || (card.dataset.name || '').includes(q));
    card.style.display = m ? '' : 'none';
    if (m) anyVisible = true;
  });
  _msToggleEmpty('sorts', anyVisible || !cards.length);
}

// Applique le filtre Craft (recherche : nom / type / effet / ingrédients) sans re-render.
function _msApplyCraftFilter() {
  const q = _norm(_msCraftQuery);
  const cards = document.querySelectorAll('#vtt-mini-panel .vtt-ms-craft .vtt-ms-craft-card');
  let anyVisible = false;
  cards.forEach(card => {
    const m = !q || (card.dataset.name || '').includes(q);
    card.style.display = m ? '' : 'none';
    if (m) anyVisible = true;
  });
  _msToggleEmpty('craft', anyVisible || !cards.length);
}

function _msToggleEmpty(kind, anyVisible) {
  const el = document.querySelector(`#vtt-mini-panel .vtt-ms-filter-empty[data-kind="${kind}"]`);
  if (el) el.style.display = anyVisible ? 'none' : '';
}

function _msSetActiveChip(kind, btn) {
  const root = document.querySelector(`#vtt-mini-panel .vtt-ms-filter[data-kind="${kind}"]`);
  root?.querySelectorAll('.vtt-ms-fchip').forEach(b => b.classList.toggle('active', b === btn));
}

function _vttMsInvSearch(val)  { _msInvQuery = val || ''; _msApplyInvFilter(); _msSyncClearBtn('inv'); }
function _vttMsInvCat(cat, btn){ _msInvCat = cat; _msSetActiveChip('inv', btn); _msApplyInvFilter(); }
function _vttMsInvClear()      { _msInvQuery = ''; if (VS.miniUid) _renderMiniSheet(VS.miniUid); }
function _vttMsSortSearch(val) { _msSortQuery = val || ''; _msApplySortFilter(); _msSyncClearBtn('sorts'); }
function _vttMsSortCat(cat,btn){ _msSortCat = cat; _msSetActiveChip('sorts', btn); _msApplySortFilter(); }
function _vttMsSortClear()     { _msSortQuery = ''; if (VS.miniUid) _renderMiniSheet(VS.miniUid); }
function _vttMsCraftSearch(val){ _msCraftQuery = val || ''; _msApplyCraftFilter(); _msSyncClearBtn('craft'); }
function _vttMsCraftClear()    { _msCraftQuery = ''; if (VS.miniUid) _renderMiniSheet(VS.miniUid); }

// Affiche/masque le bouton ✕ de la recherche sans re-render complet (préserve le focus).
function _msSyncClearBtn(kind) {
  const query = kind === 'inv' ? _msInvQuery : kind === 'sorts' ? _msSortQuery : _msCraftQuery;
  const wrap  = document.querySelector(`#vtt-mini-panel .vtt-ms-filter[data-kind="${kind}"] .vtt-ms-fsearch`);
  if (!wrap) return;
  let btn = wrap.querySelector('.vtt-ms-fsearch-clr');
  if (query && !btn) {
    btn = document.createElement('button');
    btn.className = 'vtt-ms-fsearch-clr'; btn.title = 'Effacer'; btn.textContent = '✕';
    btn.dataset.vttFn = kind === 'inv' ? '_vttMsInvClear' : kind === 'sorts' ? '_vttMsSortClear' : '_vttMsCraftClear';
    wrap.appendChild(btn);
  } else if (!query && btn) {
    btn.remove();
  }
}

// _msVitalCard / _msVitalColor retirés : les PV/PM ne sont plus affichés dans la
// mini-feuille (le dock d'identité du pupitre les gère, en live et éditables).

// Neutralisé par la refonte : l'en-tête d'onglet est remplacé par la zone fixe
// (chiffres clés + caractéristiques). Conservé (vide) le temps que tous les
// onglets soient migrés.
function _msTabIntro() { return ''; }

// ── Zone fixe (refonte) : anneau XP, chiffres clés, caractéristiques ──
function _msXpUp(c) { const p = calcPalier(parseInt(c?.niveau) || 1); return p > 0 && (parseInt(c?.exp) || 0) >= p; }
function _msRingHtml(c, size = 58) {
  const xp = parseInt(c?.exp) || 0, niv = parseInt(c?.niveau) || 1, palier = calcPalier(niv);
  const p = palier > 0 ? Math.min(1, xp / palier) : 0;
  const r = size / 2 - 2.5, L = 2 * Math.PI * r, up = _msXpUp(c);
  return `<svg class="vtt-ms-ring${up ? ' up' : ''}" viewBox="0 0 ${size} ${size}" aria-hidden="true">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--border-md)" stroke-width="3"/>
    <circle class="fill" cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${up ? '#f59e0b' : 'var(--arcane)'}" stroke-width="3" stroke-linecap="round" stroke-dasharray="${(L * p).toFixed(1)} ${L.toFixed(1)}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
  </svg>`;
}
function _msStatsFixedHtml(c) {
  return `<div class="vtt-ms-stats2">${_MS_STATS.map(s => {
    const base = (c?.stats || {})[s.key] || 8, bonus = (c?.statsBonus || {})[s.key] || 0;
    const total = Number(base) + Number(bonus), mod = getMod(c, s.key), col = _STAT_COLOR[s.abbr];
    const sgn = n => (n >= 0 ? '+' + n : '' + n);
    return `<div class="vtt-ms-st" style="--sc:${col}" title="${s.abbr} ${total} · base ${base}${bonus ? ` ${sgn(bonus)} équipement` : ''}"><small>${s.abbr}</small><b class="${mod > 0 ? 'pos' : mod < 0 ? 'neg' : ''}">${sgn(mod)}</b><span>${total}${bonus ? `<i>${sgn(bonus)}</i>` : ''}</span></div>`;
  }).join('')}</div>`;
}

function _msItemArt(item, fallback, equipped) {
  const { src, deferred } = inventoryArt(item, equipped);
  return src ? `<img class="vtt-ms-art" src="${_esc(src)}" alt="" loading="lazy">`
    : `<span class="vtt-ms-art item-outline"${deferred}>${fallback}</span>`;
}

// Seule l'ouverture de l'onglet Recettes demande les entrées accessibles.
function _msTabSac(c, uid, canEdit) {
  if (!['obj', 'craft', 'gold'].includes(_msSac)) _msSac = 'obj';
  const n = (c?.inventaire || []).length;
  const known = _msRecipeKey === _msRecipeScope(uid) && _msCraftRecipes ? _msKnownRecipes(uid) : null;
  const counts = known ? _msInvNameCounts(c) : null;
  const craftBadge = known?.length ? `${known.filter(r => _msRecipeIngrStatus(r, counts).allOk).length}/${known.length}` : '';
  const seg = `<div class="vtt-ms-seg">${[['obj', 'Objets', n], ['craft', 'Recettes', craftBadge], ['gold','Bourse',calcOr(c).toLocaleString('fr-FR')]].map(([k, l, b]) =>
    `<button type="button" class="${_msSac === k ? 'on' : ''}" aria-pressed="${_msSac === k}" data-vtt-fn="_vttMsSac" data-vtt-args="${k}">${l}${b !== '' ? ` <small>${b}</small>` : ''}</button>`).join('')}</div>`;
  const body = _msSac === 'craft' ? _msTabCraft(c, uid, canEdit)
    : _msSac === 'gold' ? _msTabCompte(c, uid, canEdit, { compact:true })
    : _msTabInventaire(c, uid, canEdit);
  return seg + body;
}
function _vttMsSac(sub) { _msSac = sub; if (VS.miniUid) _renderMiniSheet(VS.miniUid); }

// ── Popover unique interne au panneau (remplace modales + <select>) ──
// _msPop = { v:'char'|'xp'|'slot'|'equipto'|'send'|'gold', pid, arg }
let _msPop = null;
let _msPopInit = false;
// Ne pas remplacer le bouton entre le pointerdown (blur de l’XP) et
// le click (édition du niveau). Une seule actualisation après le geste.
let _pressedSheet = false, _refreshAfterClick = false;
export function refreshMiniFromSnapshot() {
  if (_pressedSheet) { _refreshAfterClick = true; return; }
  if (VS.miniUid) _renderMiniSheet(VS.miniUid);
}
function _releaseSheet() {
  if (!_pressedSheet) return;
  _pressedSheet = false;
  if (!_refreshAfterClick) return;
  _refreshAfterClick = false;
  requestAnimationFrame(refreshMiniFromSnapshot);
}
function _msClosePop() {
  document.querySelector('#vtt-ms-pop #vtt-ms-edit-progress')?.blur();
  _msPop = null;
  document.getElementById('vtt-ms-pop')?.remove();
  document.querySelector('#vtt-mini-panel .vtt-ms-pick-name')?.setAttribute('aria-expanded','false');
  document.querySelectorAll('#vtt-mini-panel [data-pid].sel').forEach(button => button.classList.remove('sel'));
}
function _vttMsPop(v, pid, arg = '') {
  if (v === 'close') { _msClosePop(); return; }
  if (_msPop && _msPop.pid === pid) { _msClosePop(); return; }
  _msPop = { v, pid, arg };
  if (VS.miniUid) _renderMiniSheet(VS.miniUid);
}
function _msInitPop() {
  if (_msPopInit) return; _msPopInit = true;
  window.addEventListener('pointerup', _releaseSheet, true);
  window.addEventListener('pointercancel', _releaseSheet, true);
  window.addEventListener('blur', _releaseSheet);
  document.addEventListener('pointerdown', e => {
    _pressedSheet = !!e.target.closest?.('#vtt-mini-panel');
    if (!_msPop) return;
    const panel = document.getElementById('vtt-mini-panel');
    if (!panel || !panel.contains(e.target)) { _msClosePop(); return; }
    if (e.target.closest('#vtt-ms-pop')) return;
    const trig = e.target.closest('[data-vtt-fn="_vttMsPop"]');
    if (trig && trig.dataset.pid === _msPop.pid) return;   // le toggle du clic s'en charge
    _msClosePop();
  }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && _msPop && e.target.id !== 'vtt-ms-edit-progress') { e.preventDefault(); e.stopImmediatePropagation(); _msClosePop(); } }, true);
  // Entrée valide le montant du Compte (ex-onkeydown inline, refusé par la CSP).
  document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches?.('.vtt-ms-tx-inp.amt')) e.target.blur(); });
}
function _msPopHtml(c, uid) {
  const p = _msPop; if (!p) return '';
  let h = '';
  if (p.v === 'char') {
    const chars = _msAvailableCharacters(_miniRosterUid || uid);
    h = `<div class="vtt-ms-pop-lbl">${STATE.isAdmin ? 'Personnages' : 'Personnages contrôlés'}</div>`
      + chars.map(x => {
          const photo = characterPortraitSrc(x);
          const initial = _esc((x.nom || '?')[0].toUpperCase());
          const delegated = !STATE.isAdmin && x.uid !== STATE.user?.uid;
          const meta = _esc([x.race, x.classe, x.titreActuel || x.titre].filter(Boolean).join(' · '));
          return `<button type="button" class="vtt-ms-pop-it vtt-ms-pop-char${x.id === c.id ? ' on' : ''}" data-vtt-fn="_vttSelectMiniChar" data-vtt-args="${_esc(x.uid || uid)}|${x.id}">
            <span class="vtt-ms-pop-av">${photo ? `<img src="${_esc(photo)}" alt="">` : initial}</span>
            <span class="vtt-ms-pop-char-name"><b>${_esc(x.nom || 'Personnage')}</b><small>${delegated ? '<em class="vtt-ms-pop-delegated">Délégué</em>' : ''}${meta ? `<span>${meta}</span>` : ''}</small></span>
          </button>`;
        }).join('');
  } else if (p.v === 'slot') {
    const slotId = p.arg;
    const equip = c?.equipement || {}, inv = c?.inventaire || [];
    const cur = equip[slotId];
    const slotDef = _msSlots().find(s => s.id === slotId);
    const curSource = cur?.nom ? _msEquipSourceItem(cur, inv) : null;
    const opts = inv.map((it, i) => ({ it, i })).filter(({ it, i }) => it !== curSource && _msItemFitsSlot(it, slotId, equip, i));
    const blocked = slotDef?.role === 'secondaryWeapon' && _msWeaponUsesTwoHands(equip[_msSlots().find(s => s.role === 'primaryWeapon')?.id]);
    const tile = (item, fallback = 'equip') => {
      const source = _msEquipSourceItem(item, inv);
      return `<span class="vtt-ms-pop-option-tile">${_msItemArt(source, _msIco(fallback), item)}</span>`;
    };
    const rarityName = item => {
      const rarity = _msRarityMeta(item);
      return `<b style="--rar:${rarity.color}"><i>◆</i>${_esc(item?.nom || 'Objet')}</b>`;
    };
    h = `${curSource ? `<div class="vtt-ms-pop-current">
        ${tile(curSource, slotDef?.icon || 'equip')}
        <span class="vtt-ms-pop-option-body">${rarityName(curSource)}<small>Équipé</small></span>
        <button type="button" class="vtt-ms-pop-remove" data-vtt-fn="_vttMsUnequip" data-vtt-args="${c.id}|${uid}|${slotId}">Retirer</button>
      </div>` : ''}
      ${blocked ? `<p class="vtt-ms-pop-hint">${_msIco('lock')}Arme principale à deux mains</p>` : ''}
      ${opts.length ? `<div class="vtt-ms-pop-list">${opts.map(({ it, i }) => {
        const detail = [
          it.degats, it.typeArme || it.typeArmure || it.slotBijou || it.template,
          ..._msEquipStatBonuses(it).map(s => s.abbr + ' ' + _msSigned(s.value)), ..._msEquipTraits(it),
        ].filter(Boolean).join(' · ');
        return `<button type="button" class="vtt-ms-pop-option" data-vtt-fn="_vttMsEquip" data-vtt-args="${c.id}|${uid}|${slotId}|${i}" ${blocked ? 'disabled' : ''}>
          ${tile(it, slotDef?.icon || 'equip')}
          <span class="vtt-ms-pop-option-body">${rarityName(it)}<small>${_esc(detail || 'Compatible avec cet emplacement')}</small></span>
        </button>`;
      }).join('')}</div>` : '<p class="vtt-ms-pop-hint">Aucun autre objet compatible dans le sac.</p>'}`;
  } else if (p.v === 'equipto') {
    const invIndex = parseInt(p.arg);
    const item = (c?.inventaire || [])[invIndex];
    const slots = item ? _msSlots().filter(s => _msItemFitsSlot(item, s.id, {}, invIndex)) : [];
    h = `<div class="vtt-ms-pop-lbl">Équiper ${_esc(item?.nom || 'l’objet')}</div>`
      + (slots.length ? slots.map(s => `<button type="button" class="vtt-ms-pop-it" data-vtt-fn="_vttMsEquip" data-vtt-args="${c.id}|${uid}|${s.id}|${invIndex}"><span>${_esc(s.label)}</span><em>${_esc(s.role === 'primaryWeapon' ? 'arme principale' : s.role === 'secondaryWeapon' ? 'arme secondaire' : '')}</em></button>`).join('') : '<div class="vtt-ms-pop-empty">Aucun emplacement compatible.</div>');
  } else if (p.v === 'xp') {
    const niv = parseInt(c?.niveau) || 1, xp = parseInt(c?.exp) || 0, palier = calcPalier(niv), up = palier > 0 && xp >= palier;
    const canEdit = _msCanEdit(uid, c?.id);
    const pct = palier > 0 ? Math.min(100, Math.round(xp / palier * 100)) : 0;
    h = `<div class="vtt-ms-xp-pop"><div><b>${_msProgressValue(c,'exp',canEdit)}</b><span>/ ${palier.toLocaleString('fr-FR')} XP</span><em>${_msProgressValue(c,'niveau',canEdit)}</em></div><i><b style="width:${pct}%"></b></i></div>`
      + (canEdit
        ? `<div class="vtt-ms-pop-form"><div class="vtt-ms-xp-row"><label>XP gagnée<input class="vtt-ms-pop-inp" id="vtt-ms-xp-add" type="number" min="1" placeholder="ex. 150" data-vtt-fn="_vttMsAddXp" data-vtt-on="keydown-enter" data-vtt-args="${c.id}|$this"></label><button type="button" class="vtt-ms-pop-btn" data-vtt-fn="_vttMsAddXp" data-vtt-args="${c.id}">Ajouter</button></div>${up ? `<button type="button" class="vtt-ms-pop-btn amber" data-vtt-fn="_vttMsLevelUp" data-vtt-args="${c.id}">Passer niveau ${niv + 1} · garde ${xp - palier} XP</button>` : `<div class="vtt-ms-pop-note">Encore ${palier - xp} XP avant le niveau ${niv + 1}.</div>`}</div>`
        : '');
    h += levelSummaryHtml(c,VS.weaponFormats,STATE);
  } else if (p.v === 'gold' && (p.arg === 'in' || p.arg === 'out')) {
    const positive = p.arg === 'in';
    h = `<div class="vtt-ms-pop-lbl">${positive ? 'Ajouter une recette' : 'Ajouter une dépense'}</div>
      <div class="vtt-ms-pop-form"><label>Libellé<input class="vtt-ms-pop-inp" id="vtt-ms-cpt-lib" type="text" maxlength="60" placeholder="${positive ? 'Vente, récompense…' : 'Auberge, achat…'}"></label><label>Montant<input class="vtt-ms-pop-inp" id="vtt-ms-cpt-amt" type="number" min="1" inputmode="numeric" placeholder="0"></label><button type="button" class="vtt-ms-pop-btn ${positive ? '' : 'danger'}" data-vtt-fn="_vttMsCompteAdd" data-vtt-args="${c.id}|${uid}|${positive ? 1 : -1}">${positive ? 'Ajouter' : 'Dépenser'}</button></div>`;
  } else if (p.v === 'gold') {
    const solde = calcOr(c);
    const targets = _msPresentTargets(c.id);
    h = `<div class="vtt-ms-pop-lbl">Donner de l'or</div>`
      + (targets.length
        ? `<div class="vtt-ms-pop-form"><label>Montant (solde ${solde})<input class="vtt-ms-pop-inp" id="vtt-ms-gold-amt" type="number" min="1" max="${solde}" value="${Math.min(10, solde) || 1}"></label></div>`
          + targets.map(t => `<button type="button" class="vtt-ms-pop-it" data-vtt-fn="_vttMsConfirmSendGold" data-vtt-args="${_esc(c.id)}|${_esc(uid)}|${_esc(t.charId)}">${_msTargetAvatar(t)}<span>${_esc(t.charNom)}</span><em>${_esc(t.pseudo)}</em></button>`).join('')
        : '<div class="vtt-ms-pop-empty">Aucun autre personnage sur la scène.</div>');
  } else if (p.v === 'send') {
    const inv = c?.inventaire || [];
    const itemIndex = parseInt(p.arg);
    const item = inv[itemIndex];
    const available = item?.itemId ? inv.filter(entry => entry?.itemId === item.itemId).length : (item ? 1 : 0);
    const targets = _msPresentTargets(c.id);
    h = `<div class="vtt-ms-pop-lbl">Donner ${_esc(item?.nom || 'l\'objet')}</div>`
      + (targets.length
        ? `${available > 1 ? `<div class="vtt-ms-pop-form"><label>Quantité disponible : ${available}<input class="vtt-ms-pop-inp" id="vtt-ms-give-qty" type="number" min="1" max="${available}" value="1" inputmode="numeric"></label></div>` : ''}`
          + targets.map(t => `<button type="button" class="vtt-ms-pop-it" data-vtt-fn="_vttMsConfirmSend" data-vtt-args="${_esc(c.id)}|${_esc(uid)}|${_esc(p.arg)}|${_esc(t.charId)}">${_msTargetAvatar(t)}<span>${_esc(t.charNom)}</span><em>${_esc(t.pseudo)}</em></button>`).join('')
        : '<div class="vtt-ms-pop-empty">Aucun autre personnage sur la scène.</div>');
  }
  const title = p.v === 'xp' ? 'Expérience' : p.v === 'char' ? 'Personnages' : p.v === 'send' ? 'Donner un objet' : p.v === 'gold' ? 'Bourse' : p.v === 'equipto' ? 'Équipement' : p.v === 'slot' ? (_msSlots().find(s => s.id === p.arg)?.label || 'Emplacement') : 'Emplacement';
  return `<div class="vtt-ms-pop" id="vtt-ms-pop"><header class="vtt-ms-pop-hd"><b>${title}</b><button type="button" data-vtt-fn="_vttMsPop" data-vtt-args="close|close" aria-label="Fermer">${_msIco('x')}</button></header><div class="vtt-ms-pop-bd">${h}</div></div>`;
}
function _msPlacePop() {
  const panel = document.getElementById('vtt-mini-panel');
  const pop = document.getElementById('vtt-ms-pop');
  if (!pop || !_msPop || !panel) return;
  let anchor; try { anchor = panel.querySelector(`[data-pid="${(window.CSS && CSS.escape) ? CSS.escape(_msPop.pid) : _msPop.pid}"]`); } catch { anchor = null; }
  if (!anchor) { _msClosePop(); return; }
  const ar = anchor.getBoundingClientRect(), pr = panel.getBoundingClientRect();
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  const x = Math.max(8, Math.min(pr.width - pw - 8, ar.left - pr.left + ar.width / 2 - pw / 2));
  let y = ar.bottom - pr.top + 8;
  if (y + ph > pr.height - 8) y = Math.max(8, ar.top - pr.top - ph - 8);
  pop.style.left = x + 'px';
  pop.style.top = y + 'px';
}

async function _vttMsEquip(charId, uid, slot, invIndex) {
  if (!_msCanEdit(uid)) return;
  const c = VS.characters[charId]; if (!c) return;
  invIndex = parseInt(invIndex);
  const item = (c.inventaire||[])[invIndex]; if (!item) return;
  const equipPatch = buildInventoryEquipPatch(c, invIndex, slot);
  if (!equipPatch) { showNotif('Cet objet ne peut pas occuper cet emplacement.', 'info'); return; }
  const equip = equipPatch.equipement;
  const bonus = equipPatch.statsBonus;
  _msPop = null;
  c.equipement = equip; c.statsBonus = bonus;   // optimiste : reflet immédiat + ferme le popover
  _renderMiniSheet(uid);
  try {
    await updateDoc(_chrRef(charId), { equipement: equip, statsBonus: bonus });
    showNotif(`${item.nom} → ${slot}`, 'success');
  } catch(e) { showNotif('Erreur sauvegarde', 'error'); }
}

async function _vttMsUnequip(charId, uid, slot) {
  if (!_msCanEdit(uid)) return;
  const c = VS.characters[charId]; if (!c) return;
  const equip = { ...(c.equipement||{}) };
  const nom = equip[slot]?.nom || slot;
  delete equip[slot];
  const bonus = computeEquipStatsBonus(equip);
  _msPop = null;
  c.equipement = equip; c.statsBonus = bonus;   // optimiste : reflet immédiat + ferme le popover
  _renderMiniSheet(uid);
  try {
    await updateDoc(_chrRef(charId), { equipement: equip, statsBonus: bonus });
    showNotif(`${nom} retiré`, 'success');
  } catch(e) { showNotif('Erreur sauvegarde', 'error'); }
}

// Appelé par le <select> de l'onglet Équipement
function _vttMsSlotChange(sel, charId, uid, slotIdx) {
  const slot = _msSlots()[parseInt(slotIdx)]?.id; if (!slot) return;
  const val = sel.value;
  if (val === '') _vttMsUnequip(charId, uid, slot);
  else            _vttMsEquip(charId, uid, slot, parseInt(val));
}

// Ouvre le popover interne pour choisir le slot cible depuis l'inventaire.
function _vttMsEquipPicker(charId, uid, invIndex) {
  if (!_msCanEdit(uid)) return;
  const c = VS.characters[charId]; if (!c) return;
  invIndex = parseInt(invIndex);
  const item = (c.inventaire||[])[invIndex]; if (!item) return;
  // Seuls les slots compatibles avec cet item (sans check "usedElsewhere" pour qu'on puisse déplacer)
  const slots = _msSlots().filter(s => _msItemFitsSlot(item, s.id, {}, invIndex));
  if (!slots.length) { showNotif('Aucun slot compatible pour cet objet', 'info'); return; }
  if (slots.length === 1) { _vttMsEquip(charId, uid, slots[0].id, invIndex); return; }
  _vttMsPop('equipto', `equip-${invIndex}`, String(invIndex));
}

// Déséquipe un item depuis l'inventaire (tous les slots où il est équipé)
async function _vttMsUnequipAll(charId, uid, invIndex) {
  if (!_msCanEdit(uid)) return;
  invIndex = parseInt(invIndex);
  const c = VS.characters[charId]; if (!c) return;
  const equip = { ...(c.equipement||{}) };
  Object.keys(equip).forEach(s => { if (equip[s]?.sourceInvIndex === invIndex) delete equip[s]; });
  const bonus = computeEquipStatsBonus(equip);
  try {
    await updateDoc(_chrRef(charId), { equipement: equip, statsBonus: bonus });
    showNotif('Déséquipé', 'success');
  } catch(e) { showNotif('Erreur sauvegarde', 'error'); }
}

// Active / désactive un sort
async function _vttToggleMsSort(charId, uid, idx) {
  if (!_msCanEdit(uid)) return;
  const c = VS.characters[charId]; if (!c) return;
  const sorts = [...(c.deck_sorts||[])];
  const s = sorts[idx]; if (!s) return;
  if (isAlwaysPreparedSpell(s)) {
    showNotif('Ce sort est toujours prêt et ne consomme aucun emplacement.', 'info');
    return;
  }
  // Un joueur ne peut mettre dans son Deck qu'un sort VALIDÉ par le MJ (le MJ n'est pas limité).
  const isValidated = spellValidationState(s) === 'ok';
  if (!s.actif && !isValidated && !STATE.isAdmin) {
    showNotif('Ce sort doit être validé par le MJ avant d\'entrer dans le Deck.', 'error');
    return;
  }
  const deckMax = calcDeckMax(c);
  const deckCount = getDeckUsage(sorts).used;
  if (!deckHasRoomFor(s, sorts, deckMax)) {
    showNotif(`Deck plein (${deckCount}/${deckMax}) — retire un sort avant d'en ajouter un.`, 'error');
    return;
  }
  sorts[idx] = { ...s, actif: !s.actif };
  try { await updateDoc(_chrRef(charId), { deck_sorts: sorts }); }
  catch(e) { showNotif('Erreur sauvegarde', 'error'); }
}

// Popover interne pour choisir le destinataire d'un objet.
function _vttMsSendPicker(charId, uid, invIndex) {
  if (!_msCanEdit(uid)) return;
  invIndex = parseInt(invIndex);
  const c = VS.characters[charId]; if (!c) return;
  const item = (c.inventaire||[])[invIndex]; if (!item) return;
  const targets = _msPresentTargets(charId);
  if (!targets.length) { showNotif('Aucun autre personnage sur la scène', 'info'); return; }
  _vttMsPop('send', `send-${invIndex}`, String(invIndex));
}

// Effectue le transfert d'objet entre deux personnages
async function _vttMsConfirmSend(senderCharId, senderUid, invIndex, recipCharId) {
  if (!_msCanEdit(senderUid, senderCharId)) return;
  invIndex = parseInt(invIndex);
  const sender = VS.characters[senderCharId]; if (!sender) return;
  const recip  = VS.characters[recipCharId];  if (!recip)  return;
  const senderInv = [...(sender.inventaire||[])];
  const item = senderInv[invIndex]; if (!item) return;
  const matches = item.itemId
    ? senderInv.map((entry, index) => entry?.itemId === item.itemId ? index : -1).filter(index => index >= 0)
    : [invIndex];
  const requestedQty = Math.floor(Number(document.getElementById('vtt-ms-give-qty')?.value) || 1);
  const qty = Math.max(1, Math.min(matches.length, requestedQty));
  const removedIndices = matches.slice(0, qty);
  const removed = removedIndices.map(index => ({ ...senderInv[index] }));
  const nextSenderInv = senderInv.filter((_, index) => !removedIndices.includes(index));
  const sync = syncEquipmentAfterInventoryMutation(sender, removedIndices);
  const senderEquip = sync.equipement;
  const senderBonus = sync.statsBonus;
  const recipInv = [...(recip.inventaire||[]), ...removed];
  const senderHistory = inventoryHistoryPayload(sender, makeInventoryHistoryEntry('send', item, qty, {
    actorUid: STATE.user?.uid || '',
    actorName: STATE.user?.pseudo || STATE.user?.displayName || STATE.user?.email || '',
    source: 'VTT',
    targetName: recip.nom || '',
  }));
  const recipHistory = inventoryHistoryPayload(recip, makeInventoryHistoryEntry('receive', item, qty, {
    actorUid: STATE.user?.uid || '',
    actorName: STATE.user?.pseudo || STATE.user?.displayName || STATE.user?.email || '',
    source: sender.nom || 'VTT',
    targetName: sender.nom || '',
  }));
  _msPop = null;
  try {
    const batch = writeBatch(db);
    batch.update(_chrRef(senderCharId), { inventaire: nextSenderInv, equipement: senderEquip, statsBonus: senderBonus, ...senderHistory });
    batch.update(_chrRef(recipCharId), { inventaire: recipInv, ...recipHistory });
    await batch.commit();
    sender.inventaire = nextSenderInv;
    sender.equipement = senderEquip;
    sender.statsBonus = senderBonus;
    sender.inventoryHistory = senderHistory.inventoryHistory;
    recip.inventaire = recipInv;
    recip.inventoryHistory = recipHistory.inventoryHistory;
    if (VS.miniUid) _renderMiniSheet(VS.miniUid);
    showNotif(`${qty > 1 ? `${qty}× ` : ''}${item.nom||'Objet'} envoyé à ${recip.nom||'joueur'}`, 'success');
  } catch(e) {
    console.error('[vtt] send item', e);
    showNotif(e?.code === 'permission-denied'
      ? "Envoi refusé : règle Firestore d'inventaire manquante (don d'objet)"
      : 'Erreur envoi', 'error');
  }
}

// Supprime définitivement un exemplaire de l'inventaire (sans destinataire).
// Même logique de réindexation de l'équipement que _vttMsConfirmSend.
// Suppression SANS confirmation, avec « Annuler » (4 s) dans le toast.
// Écriture immédiate + ré-écriture à l'annulation : robuste face au listener
// temps réel des personnages (une écriture différée laisserait un snapshot
// entrant faire réapparaître l'objet). La réindexation est inchangée.
async function _vttMsDeleteItem(charId, uid, invIndex) {
  if (!_msCanEdit(uid)) return;
  invIndex = parseInt(invIndex);
  const c = VS.characters[charId]; if (!c) return;
  const prevInv   = Array.isArray(c.inventaire) ? [...c.inventaire] : [];
  const prevEquip = { ...(c.equipement || {}) };
  const prevBonus = { ...(c.statsBonus || {}) };
  const prevHist  = Array.isArray(c.inventoryHistory) ? [...c.inventoryHistory] : c.inventoryHistory;
  const item = prevInv[invIndex]; if (!item) return;

  const inv = [...prevInv]; inv.splice(invIndex, 1);
  const sync = syncEquipmentAfterInventoryMutation(c, [invIndex]);
  const equip = sync.equipement;
  const bonus = sync.statsBonus;
  const historyPatch = inventoryHistoryPayload(c, makeInventoryHistoryEntry('delete', item, 1, {
    actorUid: STATE.user?.uid || '',
    actorName: STATE.user?.pseudo || STATE.user?.displayName || STATE.user?.email || '',
    source: 'VTT',
  }));

  _msPop = null;
  c.inventaire = inv; c.equipement = equip; c.statsBonus = bonus; c.inventoryHistory = historyPatch.inventoryHistory;
  _renderMiniSheet(uid);
  try {
    await updateDoc(_chrRef(charId), { inventaire: inv, equipement: equip, statsBonus: bonus, ...historyPatch });
  } catch (e) {
    console.error('[vtt] delete item', e);
    c.inventaire = prevInv; c.equipement = prevEquip; c.statsBonus = prevBonus; c.inventoryHistory = prevHist;
    _renderMiniSheet(uid);
    showNotif('Erreur suppression', 'error');
    return;
  }

  showNotif(`${item.nom || 'Objet'} supprimé`, 'info', { duration: 4000, action: { label: 'Annuler', onClick: async () => {
    const cc = VS.characters[charId]; if (!cc) return;
    cc.inventaire = prevInv; cc.equipement = prevEquip; cc.statsBonus = prevBonus; cc.inventoryHistory = prevHist;
    _renderMiniSheet(uid);
    updateDoc(_chrRef(charId), { inventaire: prevInv, equipement: prevEquip, statsBonus: prevBonus, ...(prevHist !== undefined ? { inventoryHistory: prevHist } : {}) })
      .catch(err => { console.error('[vtt] undo delete', err); showNotif('Restauration impossible', 'error'); });
  } } });
}

// Consomme exactement une unité. L'inventaire suit la convention 1 entrée = 1
// unité : retirer l'index choisi décrémente donc naturellement la pile affichée.
async function _vttMsConsumeItem(charId, uid, invIndex) {
  if (!_msCanEdit(uid, charId)) return;
  invIndex = parseInt(invIndex);
  const c = VS.characters[charId]; if (!c) return;
  const prevInv = [...(c.inventaire || [])];
  const item = prevInv[invIndex]; if (!item || _msCatItem(item) !== 'consommable') return;
  const prevEquip = { ...(c.equipement || {}) };
  const prevBonus = { ...(c.statsBonus || {}) };
  const prevHist = Array.isArray(c.inventoryHistory) ? [...c.inventoryHistory] : c.inventoryHistory;
  const inv = prevInv.filter((_, index) => index !== invIndex);
  const sync = syncEquipmentAfterInventoryMutation(c, [invIndex]);
  const historyPatch = inventoryHistoryPayload(c, makeInventoryHistoryEntry('consume', item, 1, {
    actorUid: STATE.user?.uid || '',
    actorName: STATE.profile?.pseudo || STATE.user?.displayName || c.nom || '',
    source: 'VTT · mini-fiche',
  }));
  c.inventaire = inv; c.equipement = sync.equipement; c.statsBonus = sync.statsBonus; c.inventoryHistory = historyPatch.inventoryHistory;
  _renderMiniSheet(uid);
  try {
    await updateDoc(_chrRef(charId), { inventaire: inv, equipement: sync.equipement, statsBonus: sync.statsBonus, ...historyPatch });
    showNotif(`${item.nom || 'Objet'} consommé`, 'success');
  } catch (error) {
    console.error('[vtt] consume item', error);
    c.inventaire = prevInv; c.equipement = prevEquip; c.statsBonus = prevBonus; c.inventoryHistory = prevHist;
    _renderMiniSheet(uid); showNotif('Consommation impossible', 'error');
  }
}

// Démonter (recyclage) : détruit un objet craftable pour récupérer une partie
// de ses matériaux (fraction réglable côté MJ) ET débloquer ses traits sous
// forme de fragments réutilisables au Forgeron (palier 2★/3★). C'est la boucle
// de longévité : loot → démontage → fragments → re-craft.
async function _vttMsRecycle(charId, uid, invIndex) {
  if (!_msCanEdit(uid)) return;
  invIndex = parseInt(invIndex);
  const c = VS.characters[charId]; if (!c) return;
  const prevInv = Array.isArray(c.inventaire) ? [...c.inventaire] : [];
  const item = prevInv[invIndex]; if (!item) return;

  const cat = craftCategoryForItem(item);
  if (!cat) { showNotif('Cet objet ne peut pas être démonté.', 'info'); return; }

  const scope = getCurrentAdventureId();
  try { await Promise.all([loadCraftSettings(), loadUpgradeSettings()]); }
  catch (err) {
    console.warn('[vtt-mini-fiche] chargement des réglages d’artisanat', err);
    showNotif('Réglages indisponibles. L’objet a été conservé.', 'error');
    return;
  }
  if (scope !== getCurrentAdventureId()) return;
  const cfg = getCraftSettings();
  const upgradeCfg = getUpgradeSettings();
  const cost = Math.max(0, Number(upgradeCfg.trait?.deconstructCost) || 0);
  if (cost > calcOr(c)) { showNotif(`Or insuffisant (${cost} PO requis).`, 'error'); return; }
  const tier = Math.max(1, Math.min(3, parseInt(item.rarete) || 1));

  // 1) Matériaux rendus = fraction de la recette du palier (rareté de l'objet).
  const materials = craftRecipeMaterials(cat, tier, cfg);
  const ids = materials.filter(r => r.itemId && craftRecycleQty(r.quantite, cfg) > 0).map(r => r.itemId);
  const catalogMap = new Map(await Promise.all([...new Set(ids)].map(async id => {
    const data = await getDocData('shop', id);
    return [id, data && { ...data, id }];
  })));
  if (scope !== getCurrentAdventureId() || c !== VS.characters[charId] || c.inventaire?.[invIndex] !== item) return;
  const returned = [];        // entrées d'inventaire à rendre
  const returnedLog = [];     // { shopItem, qty } pour l'historique / toast
  for (const r of materials) {
    const qty = craftRecycleQty(r.quantite, cfg);
    const shopItem = catalogMap.get(r.itemId);
    if (qty <= 0 || !r.itemId) continue;
    if (!shopItem) {
      showNotif('Matériau indisponible. L’objet n’a pas été démonté.', 'error');
      return;
    }
    for (let k = 0; k < qty; k++) returned.push(shopItemToInvEntry(shopItem, { source: 'recyclage' }));
    returnedLog.push({ shopItem, qty });
  }

  // 2) Fragments de trait débloqués (slot selon le type d'objet).
  const sig = itemCraftSignals(item);
  const slot = sig.kind === 'armure' ? (item.slotArmure || '')
             : sig.kind === 'bijou'  ? (item.slotBijou  || '')
             : 'arme';
  const itemTraits = recyclableTraits(item, _getTraits(item).filter(Boolean).map(String));
  let traits = upgradeCfg.trait?.extractAllTraits ? itemTraits : itemTraits.slice(0, 1);
  if (!upgradeCfg.trait?.extractAllTraits && itemTraits.length > 1) {
    let selectedIndex = -1;
    const choicePromise = confirmModal(
      `<div class="vtt-recycle-choice"><b>Quel trait veux-tu récupérer ?</b><small>Un seul deviendra un fragment. Les autres seront perdus avec l’objet.</small>${itemTraits.map((trait, index) => `<label><input type="radio" name="vtt-recycle-trait" data-trait-index="${index}"><span>◆ ${_esc(trait)}</span></label>`).join('')}</div>`,
      { title: 'Choisir le trait à recycler', confirmLabel: 'Démonter avec ce trait', cancelLabel: 'Annuler', danger: true, icon: '♻️' },
    );
    const confirmButton = document.getElementById('cm-confirm');
    if (confirmButton) confirmButton.disabled = true;
    document.querySelectorAll('input[name="vtt-recycle-trait"]').forEach(input => {
      input.addEventListener('change', () => {
        selectedIndex = Number(input.dataset.traitIndex);
        if (confirmButton) confirmButton.disabled = false;
      });
    });
    if (!await choicePromise || selectedIndex < 0) return;
    traits = [itemTraits[selectedIndex]];
  }
  const gainFrags = !!(slot && traits.length);

  if (!returnedLog.length && !gainFrags) {
    showNotif('Rien à récupérer sur cet objet (aucun matériau lié ni trait).', 'info');
    return;
  }

  if (scope !== getCurrentAdventureId() || !_msCanEdit(uid, charId) || c !== VS.characters[charId]
      || prevInv.length !== c.inventaire?.length || prevInv.some((entry, i) => entry !== c.inventaire[i]) || cost > calcOr(c)) {
    showNotif('L’inventaire a changé. Vérifie la pièce avant de recommencer.', 'info');
    return;
  }
  // 3) Snapshots pour l'annulation.
  const prevEquip = { ...(c.equipement || {}) };
  const prevBonus = { ...(c.statsBonus || {}) };
  const prevHist  = Array.isArray(c.inventoryHistory) ? [...c.inventoryHistory] : c.inventoryHistory;
  const prevFrags = c.traitFragments ? jsonClone(c.traitFragments) : undefined;
  const prevCompte = c.compte ? jsonClone(c.compte) : undefined;

  const frags = c.traitFragments ? jsonClone(c.traitFragments) : {};
  if (gainFrags) {
    frags[slot] = frags[slot] || {};
    for (const t of traits) frags[slot][t] = (parseInt(frags[slot][t]) || 0) + 1;
  }

  // 4) Nouvel inventaire : retire l'objet, ajoute les matériaux ; resync équip.
  const newInv = prevInv.filter((_, i) => i !== invIndex).concat(returned);
  c.inventaire = newInv;
  const sync = syncEquipmentAfterInventoryMutation(c, [invIndex]);

  const actor = { actorUid: STATE.user?.uid || '', actorName: STATE.profile?.pseudo || STATE.user?.pseudo || c.nom || '', source: 'VTT · recyclage' };
  const hist = [ makeInventoryHistoryEntry('delete', item, 1, { ...actor, note: 'démonté' }) ];
  for (const { shopItem, qty } of returnedLog) hist.push(makeInventoryHistoryEntry('add', shopItemToInvEntry(shopItem, {}), qty, actor));
  const historyPatch = inventoryHistoryPayload(c, hist);

  c.equipement = sync.equipement; c.statsBonus = sync.statsBonus;
  c.traitFragments = frags; c.inventoryHistory = historyPatch.inventoryHistory;
  if (cost > 0) {
    const compte = { recettes: [], depenses: [], ...(c.compte || {}) };
    c.compte = { ...compte, depenses: [...(compte.depenses || []), {
      date: localDayKey(), libelle: `Démontage : ${item.nom || 'objet'}`, montant: cost,
    }] };
  }
  _msPop = null;
  _renderMiniSheet(uid);
  try {
    await updateDoc(_chrRef(charId), { inventaire: newInv, equipement: sync.equipement, statsBonus: sync.statsBonus, traitFragments: frags, compte: c.compte || { recettes: [], depenses: [] }, ...historyPatch });
  } catch (e) {
    console.error('[vtt] recycle', e);
    c.inventaire = prevInv; c.equipement = prevEquip; c.statsBonus = prevBonus;
    c.traitFragments = prevFrags; c.inventoryHistory = prevHist; c.compte = prevCompte;
    _renderMiniSheet(uid); showNotif('Erreur démontage', 'error'); return;
  }

  const matTxt  = returnedLog.length ? returnedLog.map(x => `${x.qty}× ${x.shopItem.nom}`).join(', ') : 'aucun matériau';
  const fragTxt = gainFrags ? ` · trait${traits.length>1?'s':''} débloqué${traits.length>1?'s':''} : ${traits.join(', ')}` : '';
  showNotif(`🔧 ${item.nom || 'Objet'} démonté → ${matTxt}${fragTxt}`, 'success', { action: { label: 'Annuler', onClick: async () => {
    const cc = VS.characters[charId]; if (!cc) return;
    cc.inventaire = prevInv; cc.equipement = prevEquip; cc.statsBonus = prevBonus;
    cc.traitFragments = prevFrags; cc.inventoryHistory = prevHist; cc.compte = prevCompte;
    _renderMiniSheet(uid);
    updateDoc(_chrRef(charId), { inventaire: prevInv, equipement: prevEquip, statsBonus: prevBonus, traitFragments: prevFrags ?? {}, compte: prevCompte ?? { recettes: [], depenses: [] }, ...(prevHist !== undefined ? { inventoryHistory: prevHist } : {}) })
      .catch(err => { console.error('[vtt] undo recycle', err); showNotif('Restauration impossible', 'error'); });
  } } });
}

// ─── Rendus par onglet ────────────────────────────────────────────

// Combat (refonte) : carte d'attaque en AFFICHAGE SEUL (aucun jet), apports
// d'arme complets (traits non tronqués) et bonus de set. Les caracs, les
// chiffres clés et l'XP sont dans la zone fixe ; l'équipement est ajouté ensuite.
function _msTabCombat(c, uid, canEdit) {
  const slots = _msSlots();
  const weaponSlots = slots.filter(slot => slot.kind === 'weapon');
  const primaryId = getPrimaryWeaponSlotId();
  const primary = c?.equipement?.[primaryId];
  const activeStyle = detectCombatStyle(c, VS.combatStyles || [], VS.weaponFormats || []);

  const weaponCards = weaponSlots.map((slot, index) => {
    const blocked = slot.role === 'secondaryWeapon' && _msWeaponUsesTwoHands(primary);
    const weapon = slot.id === primaryId ? getMainWeapon(c) : c?.equipement?.[slot.id];
    const pid = `attack-slot-${slot.id}`;
    if (blocked) {
      return `<div class="vtt-ms-weapon blocked">
        ${_msIco('lock')}<span><b>${_esc(slot.label)} occupée</b> · Arme principale à deux mains</span>
      </div>`;
    }
    if (!weapon?.nom) {
      return `<div class="vtt-ms-weapon empty">
        <span class="vtt-ms-weapon-empty"><small>${_esc(slot.label)}</small><b>Emplacement libre</b></span>
        ${canEdit ? `<button type="button" class="vtt-ms-change" data-vtt-fn="_vttMsPop" data-vtt-args="slot|${_esc(pid)}|${_esc(slot.id)}" data-pid="${_esc(pid)}">Changer</button>` : ''}
      </div>`;
    }

    const source = weapon.isDefault ? null : _msEquipSourceItem(weapon, c?.inventaire || []);
    const rarity = _msRarityMeta(source || weapon);
    const strike = weaponStrike(c, weapon, {
      formats:VS.weaponFormats, secondary:slot.role === 'secondaryWeapon', style:activeStyle,
    });
    const {hitKey, hitMod, hitSet, hitTotal:touchTotal, damageTotal, mastery, damageSet} = strike;
    const damage = weapon.degats ? `${weapon.degats}${damageTotal ? ` ${_msSigned(damageTotal)}` : ''}` : '—';
    const damageTypeId = weapon.damageTypeId || weapon.elementId || weapon.noyauTypeId || weapon.typeDegats || weapon.typeDegat || '';
    const damageType = damageTypeId ? getDamageTypeById(VS.damageTypes || [], damageTypeId) : null;
    const damageTypeLabel = damageType?.label || damageTypeId;
    const hitDetail = `${statShort(hitKey) || hitKey} ${_msSigned(hitMod)}${hitSet ? ` · Set ${_msSigned(hitSet)}` : ''}`;
    const damageDetail = weapon.degats ? [weapon.degats,
      ...strike.damageParts.map(p => `${statShort(p.key) || p.key} ${_msSigned(p.mod)}`),
      strike.suppressed && 'Sans mod. de carac.', mastery && `Maîtrise +${mastery}`,
      damageSet && `Set ${_msSigned(damageSet)}`].filter(Boolean).join(' · ') : '';
    const meta = [strike.actionType === 'bonus' && 'Action bonus', weapon.typeArme || weapon.sousType,
      weapon.isDefault ? 'À mains nues' : weapon.mains || weapon.format, weapon.portee && plural(weapon.portee, 'case')].filter(Boolean).join(' · ');
    return `<article class="vtt-ms-weapon" style="--rar:${rarity.color}">
      <header>
        <span class="vtt-ms-weapon-tile">${_msItemArt(source, _msIco(index === 0 ? 'combat' : 'shield'), weapon)}</span>
        <span class="vtt-ms-weapon-id"><small>${_esc(slot.label)}</small><b>${rarity.label !== 'Commun' ? '<i>◆</i>' : ''}${_esc(weapon.nom)}</b><em>${_esc(meta)}</em></span>
        ${canEdit ? `<button type="button" class="vtt-ms-change${_msPop?.v === 'slot' && _msPop.arg === slot.id ? ' sel' : ''}" data-vtt-fn="_vttMsPop" data-vtt-args="slot|${_esc(pid)}|${_esc(slot.id)}" data-pid="${_esc(pid)}">Changer</button>` : ''}
      </header>
      <div class="vtt-ms-weapon-values">
        <div><small>Toucher</small><b>1d20 ${_msSigned(touchTotal)}</b><em>${_esc(hitDetail)}</em></div>
        <div><small>Dégâts</small><b>${_esc(damage)}${damageTypeLabel ? ` <i>${_esc(damageTypeLabel)}</i>` : ''}</b><em>${_esc(damageDetail)}</em></div>
      </div>
      ${_msEquipContributionHtml({ ...weapon, ...source })}
      ${weapon.particularite ? `<p class="vtt-ms-atk-note">${_esc(weapon.particularite)}</p>` : ''}
    </article>`;
  }).join('');

  const deckUsage = getDeckUsage(c?.deck_sorts);
  const deckMax = calcDeckMax(c);
  const defenses = `<div class="vtt-ms-defenses">
    <div class="vtt-ms-defense" title="Classe d’armure calculée · équipement et ensemble inclus">${_msIco('shield')}<span><b>${calcCA(c)}</b><small>Armure</small></span></div>
    <div class="vtt-ms-defense" title="${plural(deckUsage.used, 'sort')} préparé${deckUsage.used > 1 ? 's' : ''} sur ${deckMax}">${_msIco('sorts')}<span><b>${deckUsage.used}/${deckMax}</b><small>Deck</small></span></div>
    <div class="vtt-ms-defense" title="Vitesse calculée · équipement et effets inclus">${_msIco('move')}<span><b>${calcVitesse(c)} m</b><small>Vitesse</small></span></div>
  </div>`;
  const styleParts = activeStyle ? splitStyleLabel(activeStyle.label || '') : null;
  const styleRules = activeStyle ? combatStyleRuleLabels(activeStyle) : [];
  const styleHtml = activeStyle ? `<div class="vtt-ms-style${_msStyleOpen ? ' open' : ''}" style="--style-c:${_esc(activeStyle.couleur || '#7eb0ff')}"><button type="button" data-vtt-fn="_vttMsStyleToggle"><span class="vtt-ms-style-icon">${_esc(styleParts?.icon || '✦')}</span><span><small>Style de combat</small><b>${_esc(styleParts?.name || activeStyle.label || 'Style actif')}</b><em>${styleRules.map(r => _esc(r.label)).join(' · ')}</em></span><i>›</i></button>${_msStyleOpen && activeStyle.description ? `<p>${_esc(activeStyle.description)}</p>` : ''}</div>` : '';

  return `${canEdit ? buildSelect(c) : ''}${defenses}
    <section class="vtt-ms-section"><header><h4>Armes en main</h4></header>
      <div class="vtt-ms-weapons">${weaponCards || '<div class="vtt-ms-empty">Aucun emplacement d’arme configuré.</div>'}</div>
    </section>
    ${styleHtml}${_msTabEquipement(c, uid, canEdit)}`;
}

function _msProgressValue(c, field, writable) {
  const level = field === 'niveau';
  const n = parseInt(c?.[field]) || (level ? 1 : 0);
  const label = level ? 'Modifier le niveau' : 'Modifier l’XP actuelle';
  const value = level ? `Niv. ${n}${_msXpUp(c) ? ' ↑' : ''}` : n.toLocaleString('fr-FR');
  if (!writable) return value;
  return `<button type="button" class="vtt-ms-progress-value" data-field="${field}"
    data-vtt-fn="_vttMsEditProgress" data-vtt-args="$this" title="${label}" aria-label="${label} : ${n}">${value}</button>`;
}

async function _saveMiniProgress(c, patch) {
  if (!c || !_msCanEdit(c.uid, c.id)) return;
  const confirmGain = patch.niveau != null ? prepareLevelGain(c,VS.weaponFormats,STATE,patch.niveau) : null;
  try {
    await updateInCol('characters', c.id, patch);
  } catch (error) {
    console.warn('[vtt] Progression non enregistrée', error);
    showNotif('Progression non enregistrée. Vérifie la connexion et les droits sur la fiche.', 'error');
    if (VS.miniCharId === c.id) _renderMiniSheet(VS.miniUid);
    return;
  }
  if (confirmGain) {
    confirmGain();
    if (VS.miniCharId === c.id && VS.miniUid && _msPop?.v === 'xp') _renderMiniSheet(VS.miniUid);
  }
}

// La correction manuelle d'un niveau ne dépense pas le palier.
function _vttMsEditProgress(button, draft) {
  const c = VS.characters[VS.miniCharId];
  const field = button.dataset.field;
  if (!c || !_msCanEdit(c.uid, c.id) || !['niveau','exp'].includes(field)) return;
  const level = field === 'niveau';
  const current = () => parseInt(VS.characters[c.id]?.[field]) || (level ? 1 : 0);
  const initial = draft ? Number(draft.dataset.initial) : current();
  const input = document.createElement('input');
  input.id = 'vtt-ms-edit-progress';
  input.dataset.initial = initial;
  input.dataset.field = field;
  input.dataset.character = c.id;
  input.inputMode = 'numeric';
  input.autocomplete = 'off';
  input.setAttribute('aria-label', level ? 'Niveau' : 'XP actuelle');
  input.value = draft ? draft.value : initial;
  button.replaceWith(input);
  let cancel = false;
  input.addEventListener('keydown', e => {
    if (e.isComposing || !['Enter','Escape'].includes(e.key)) return;
    e.stopPropagation();
    e.preventDefault();
    cancel = e.key === 'Escape';
    input.blur();
    if (cancel) button.focus({preventScroll:true});
  });
  input.addEventListener('blur', () => {
    if (input.dataset.restoring || !input.isConnected) return;
    input.replaceWith(button);
    if (cancel || VS.miniCharId !== c.id) return;
    const raw = input.value.replace(/\s/g,'');
    if (!raw || Number(raw) === initial) return;
    if (!/^\d+$/.test(raw) || (level ? +raw < 1 || +raw > 20 : +raw > 999999)) {
      showNotif(level ? 'Saisis un niveau entre 1 et 20.' : 'Saisis un nombre entier entre 0 et 999 999 XP.', 'warning');
      return;
    }
    if (current() !== initial) {
      if (current() !== +raw) showNotif('Cette valeur a changé pendant ta saisie. La dernière valeur reçue est conservée.', 'warning');
      return;
    }
    void _saveMiniProgress(VS.characters[c.id], { [field]: Number(raw) });
  }, { once:true });
  input.focus({preventScroll:true});
  if (!draft) input.select();
  return input;
}

function _vttMsAddXp(charId, input) {
  if (!input) input = document.getElementById('vtt-ms-xp-add');
  if (!input || VS.miniCharId !== charId) return;
  const c = VS.characters[charId], delta = Number(input.value);
  if (!c || !Number.isSafeInteger(delta) || delta <= 0) return;
  input.value = '';
  return _saveMiniProgress(c, { exp: Math.max(0, parseInt(c.exp) || 0) + delta });
}

function _vttMsLevelUp(charId) {
  const c = VS.characters[charId];
  if (!c || !_msXpUp(c)) return;
  const level = parseInt(c.niveau) || 1;
  return _saveMiniProgress(c, { niveau: level + 1, exp: parseInt(c.exp) - calcPalier(level) });
}

// Équipement (refonte) : emplacements PLEINS en lignes pleine largeur avec tous
// les apports (traits entiers), emplacements LIBRES regroupés en pastilles. Un
// clic ouvre un popover de choix d'objet (compatibles + Retirer). Plus de <select>.
function _msTabEquipement(c, uid, canEdit) {
  const equip = c?.equipement || {}, inv = c?.inventaire || [];
  const slots = _msSlots().filter(slot => slot.kind !== 'weapon');
  const occupied = slots.filter(s => equip[s.id]?.nom);
  const full = occupied;
  const free = slots.filter(s => !equip[s.id]?.nom);
  const setData = getArmorSetData(c);
  const sIco = s => s?.icon ? _esc(s.icon) : _msIco(s.kind === 'weapon' ? 'combat' : s.kind === 'armor' ? 'equip' : 'ring');
  const pa = sid => canEdit ? `data-vtt-fn="_vttMsPop" data-vtt-args="slot|slot-${sid}|${sid}" data-pid="slot-${sid}"` : '';
  const on = sid => (_msPop?.v === 'slot' && _msPop.arg === sid) ? ' sel' : '';

  const fullHtml = full.map(s => {
    const it = equip[s.id];
    const source = _msEquipSourceItem(it, inv);
    const chips = _msEquipContributionHtml({ ...it, ...source }, { label: '' });
    const rarity = _msRarityMeta(source || it);
    return `<button type="button" class="vtt-ms-eq${on(s.id)}" style="--rar:${rarity.color}" ${pa(s.id)}>
      <span class="vtt-ms-eq-ic">${_msItemArt(source, sIco(s), it)}</span>
      <span class="vtt-ms-eq-b"><small>${_esc(s.label)}</small><span class="vtt-ms-eq-nm">${rarity.label !== 'Commun' ? '<i>◆</i>' : ''}${_esc(it.nom)}</span>${chips}</span>
    </button>`;
  }).join('');
  const freeHtml = free.length
    ? `<div class="vtt-ms-eq-free"><span>Libres</span>${free.map(s => `<button type="button" class="vtt-ms-efree${on(s.id)}" ${pa(s.id)} title="Équiper : ${_esc(s.label)}">${canEdit ? _msIco('plus') : ''}${_esc(s.label)}</button>`).join('')}</div>`
    : '';
  const setDef = setData?.fullType ? getArmorSetDefinition(setData.fullType) : null;
  const setEffect = setDef ? formatArmorSetEffect({ ...setDef, modifiers: setData.modifiers }) : '';
  const setHtml = setData?.isActive ? `<div class="vtt-ms-setrow"><small>Ensemble</small><b>${_esc(setData.fullType || setData.dominantType)}</b>${setEffect ? `<span>${_esc(setEffect)}</span>` : ''}</div>` : '';

  return `<section class="vtt-ms-section vtt-ms-equipment-section">
    <header><h4>Équipement porté</h4><span>${occupied.length}/${slots.length}</span></header>
    <div class="vtt-ms-eqs">${fullHtml || (occupied.length ? '' : '<div class="vtt-ms-atk-empty">Rien d\'équipé.</div>')}</div>
    ${freeHtml}${setHtml}
  </section>`;
}

function _msTabCapacites(c) {
  const capKinds = { classe: 'Classe', class: 'Classe', race: 'Race', histo: 'Historique', autre: 'Autre' };
  const actor = Object.values(VS.tokens).find(entry => entry.data?.characterId === c.id &&
    entry.data.pageId === VS.activePage?.id)?.data || { characterId:c.id };
  const showMode = mode => mode === 'advantage' || mode === 'disadvantage'
    ? `<span class="vtt-ms-mode ${mode}" title="${checkModeLabel(mode)}" aria-label="${checkModeLabel(mode)}">${mode === 'advantage' ? '↑' : '↓'}</span>` : '';
  const saveBonuses = getArmorSetData(c)?.modifiers?.saveBonus || {};
  const saves = _MS_STATS.map(stat => {
    const set = Number(saveBonuses[stat.key]) || 0;
    const value = getMod(c, stat.key) + set;
    const mode = _savingThrowRollMode(actor, stat.key);
    return `<div class="vtt-ms-save" title="Sauvegarde ${stat.abbr}${set ? ' · Ensemble ' + _msSigned(set) : ''} · ${checkModeLabel(mode)}"><span>${stat.abbr}</span>${showMode(mode)}<b>${_msSigned(value)}</b></div>`;
  }).join('');
  const profile = getCharFullDamageProfile(c) || { resistances: [], immunites: [], absorptions: [], faiblesses: [] };
  const rels = [['resistances', '½', 'res'], ['immunites', '∅', 'imm'], ['absorptions', '+', 'abs'], ['faiblesses', '×2', 'vul']];
  const damage = rels.flatMap(([key, value, cls]) => (profile[key] || []).map(id => {
    const meta = getDamageTypeById(VS.damageTypes || [], id);
    return `<span class="vtt-ms-res ${cls}">${_esc(meta?.icon || '◆')} ${_esc(meta?.label || id)} <b>${value}</b></span>`;
  })).join('');
  const statKey = { FOR:'force', DEX:'dexterite', CON:'constitution', INT:'intelligence', SAG:'sagesse', CHA:'charisme' };
  const check = prepareChecks(c, { statMod:key => key ? getMod(c, key) : 0,
    conditionMode:key => key ? _conditionStatRollMode(actor, key) : '' });
  const skills = normalizeDiceSkills(VS.diceSkills?.length ? VS.diceSkills : DICE_SKILLS_DEFAULT).map(skill => {
    const row = check(statKey[skill.stat], skill.name);
    return { ...skill, ...row };
  }).sort((a, b) => b.base - a.base || a.name.localeCompare(b.name, 'fr'));
  const caps = Array.isArray(c?.capacites) ? c.capacites.filter(Boolean) : [];
  const langs = Array.isArray(c?.langues) ? c.langues : [];
  return `<section class="vtt-ms-section"><header><h4>Sauvegardes</h4><span>Armure et états inclus</span></header><div class="vtt-ms-saves">${saves}</div>${damage ? `<div class="vtt-ms-res-row"><small>Dégâts</small>${damage}</div>` : ''}</section>
    <section class="vtt-ms-section"><header><h4>Capacités</h4><span>${caps.length}</span></header><div class="vtt-ms-capas">${caps.length ? caps.map((cap, index) => {
      const open = _msOpenCap === index;
      const kind = capKinds[cap.kind] || cap.kind || 'Autre';
      const t = talentStatus(c, cap);
      const detail = [!t.active && `Débloqué au niv. ${t.minLevel}`,
        t.skillName && t.skillRank && `${t.skillName} · ${t.skillRank === 'expert' ? 'Expert' : 'Formé'}`,
        cap.usage, cap.cost].filter(Boolean).join(' · ');
      return `<div class="vtt-ms-capa${open ? ' open' : ''}"><button type="button" data-vtt-fn="_vttMsToggleCap" data-vtt-args="${index}"><span><b>${_esc(cap.nom || 'Capacité')}</b><small><i>${_esc(kind)}</i>${_esc(detail)}</small></span><i>›</i></button>${open && cap.desc ? `<p>${_esc(cap.desc)}</p>` : ''}</div>`;
    }).join('') : '<div class="vtt-ms-empty">Aucune capacité.</div>'}</div></section>
    <section class="vtt-ms-section"><header><h4>Compétences</h4><span>Hors bonus ponctuels</span></header>
      <div class="vtt-ms-skills">${skills.map(skill => `<div class="vtt-ms-skill">
        <span>${_esc(skill.name)}</span><i>${skill.level === 'expert' ? 'Expert' : skill.level === 'forme' ? 'Formé' : ''}</i>
        <small style="--sc:${_STAT_COLOR[skill.stat] || 'var(--text-muted)'}">${_esc(skill.stat || '—')}</small>
        <b>${showMode(skill.effectiveRollMode)}${_msSigned(skill.base)}</b>
      </div>`).join('')}</div>
    </section>
    ${langs.length ? `<p class="vtt-ms-languages"><small>Langues</small>${langs.map(lang => _esc(typeof lang === 'string' ? lang : `${lang.nom}${lang.niv ? ` (${lang.niv})` : ''}`)).join(' · ')}</p>` : ''}`;
}

// Chips d'effets clés (dégâts/soin/cibles/zone/durée), calculés avec les helpers
// natifs du VTT (cache-free → cohérents avec les options d'attaque du VTT).
function _vttSpellChips(s, c, preview) {
  const chips = [];
  const isClassic = s?.designMode === 'classic';
  const types = (Array.isArray(s.types) && s.types.length) ? s.types
              : (s.typeSoin ? ['defensif'] : (s.noyau ? ['offensif'] : []));
  const runes = s.runes || [];
  const _isLac = runes.includes('Lacération') || (s.afflictionMode === 'laceration' && runes.includes('Affliction'));
  const path = runeEffect(s);
  const type = s.runeV2?.effect;
  if (path) {
    const info = val => chips.push({icon:'✦',val,color:'#74dfc9',lbl:path.name});
    if (isRuneSpecial(s)) { info(pulseText(s.runeV2) || path.name); return chips; }
    if (type === 'regen') info((s.regenerationFormula || '1d4')+'/tour');
    if (type === 'guard' || type === 'guardEnchant' || type === 'shield') info(_getSortCA(s));
    if (type === 'resist' || type === 'resistEnchant') info(`−${_calcSortReduction(s).value} dégâts`);
    if (type === 'dome') info(CONDITION_BY_ID[s.runeV2.condition]?.label || path.name);
    if (path.enchants && type !== 'enchant') {
      const ids = s.enchantEtatIds?.length ? s.enchantEtatIds : [s.enchantEtatId];
      info(ids.map(id => CONDITION_BY_ID[id]?.label).filter(Boolean).join(' · ') || 'Enchantement');
    }
    if (type === 'move') info(`${_calcSortDeplacement(s)?.max || 3} cases`);
    if (['luck','summon','sentinel','conjure','weaken','enchant'].includes(type)) info(path.name);
  }
  if (path ? path.kind === 'damage' : types.includes('offensif') || _isLac) {
    const hit = preview?.value && !preview.heal;
    const dmg = hit ? preview.value : _effectDisplay(s, _vttSortDmgFormula(s, c));
    if (dmg) chips.push({ icon:'⚔️', val:dmg, color:'#ff6b6b', lbl:'Dégâts infligés' + (hit && preview.stat ? ' · ' + preview.stat : '') });
  }
  if (runes.includes('Protection') && runes.includes('Affliction') && !_isLac) {
    const nbProt = runes.filter(r => r === 'Protection').length;
    const nbAff = runes.filter(r => r === 'Affliction').length;
    const regenFormula = `${(s.regenerationFormula || '').trim() || `${nbProt + nbAff}d4`}/t`;
    chips.push({ icon:'💚', val:_effectDisplay(s, regenFormula), color:'#22c38e', lbl:'Soin par tour (Régénération)' });
  }
  const isAmpSupportHeal = !path && types.includes('defensif')
    && runes.includes('Amplification')
    && s.ampMode !== 'deplacement'
    && !runes.includes('Protection');
  const protectionRestoreMode = getProtectionRestoreMode(s);
  if (type !== 'regen' && !(runes.includes('Protection') && runes.includes('Affliction') && !_isLac)
      && (protectionRestoreMode === 'soin' || (!path && s.typeSoin) || isAmpSupportHeal)) {
    const heal = preview?.value && preview.heal;
    const soin = heal ? preview.value : _effectDisplay(s, _vttSortSoinFormula(s, c));
    if (soin) chips.push({ icon:'💚', val:soin, color:'#22c38e', lbl:'Soin' + (heal && preview.stat ? ' · ' + preview.stat : '') });
  }
  if (protectionRestoreMode === 'mana') {
    chips.push({ icon:'💙', val:`${_calcSortMana(s, c)} PM`, color:'#8b5cf6', lbl:'Régénération de PM' });
  }
  if (isClassic && s.classicEffect === 'utility' && s.effet) {
    chips.push({ icon:'✨', val:s.effet, color:'#b47fff', lbl:'Effet utilitaire' });
  }
  if (isClassic && s.classicEffect === 'summon') {
    const maxInv = Math.max(1, parseInt(s.invocation?.max ?? s.classicInvocationCount) || 1);
    chips.push({ icon:'🐾', val:`${plural(maxInv, 'invocation')}`, color:'#a16207', lbl:'Créature invoquée' });
  }
  if (isClassic && s.classicStateId) {
    chips.push({
      icon:s.classicStateIcon || '◈',
      val:s.classicStateLabel || 'État',
      color:s.classicTarget === 'enemy' ? '#ef4444' : '#e8b84b',
      lbl:s.classicTarget === 'enemy'
        ? `Jet de sauvegarde DD ${parseInt(s.classicStateDC) || 11}`
        : 'État appliqué à la cible',
    });
  }
  const nbT = calcSpellTargets(s);
  if (nbT > 1) chips.push({ icon:'🎯', val:`×${nbT}`, color:'#4f8cff', lbl:'Nombre de cibles', dim:true });
  const nbAmp = runes.filter(r => r === 'Amplification').length;
  // Avec Enchantement (hors Invocation), l'Amplification booste l'effet → pas de zone.
  const _enchNoZone = runes.includes('Enchantement') && !runes.includes('Invocation');
  const _zoneIcon = (shp) => shp === 'cross' ? '✕' : shp === 'cone' ? '🔺' : shp === 'ring' ? '◯' : shp === 'line' ? '▬' : shp === 'diamond' ? '◇' : '📐';
  const _zoneLbl  = (shp) => shp === 'cross' ? 'Zone en croix diagonale' : shp === 'cone' ? 'Zone en cône' : shp === 'ring' ? 'Zone en anneau' : shp === 'line' ? 'Zone en ligne' : shp === 'diamond' ? 'Zone circulaire sur la grille' : 'Zone rectangulaire';
  // Sort Lumière : l'Amplification règle le rayon de la lumière (pas une zone).
  const _isLight = isLightSpell(s, damageTypeEmitsLight(getDamageTypeById(VS.damageTypes, s.noyauTypeId)));
  if (_isLight) {
    chips.push({ icon:'💡', val:`Lumière ${lightSpellRadius(s)}c`, color:'#f9d71c', lbl:'Lumière posée au sol ou sur un token (+3 m d’éclairage)' });
  } else if (isClassic && (parseInt(s.zoneW) || 0) > 0 && (parseInt(s.zoneH) || 0) > 0) {
    chips.push({ icon:_zoneIcon(s.zoneShape), val:`${parseInt(s.zoneW)}×${parseInt(s.zoneH)} cases`, color:'#b47fff', lbl:_zoneLbl(s.zoneShape), dim:true });
  } else if (nbAmp > 0 && s.ampMode !== 'deplacement' && !_enchNoZone) {
    // Modèle zones v2 : Amplification pilote la taille (forme au choix), Dispersion répète.
    const shp = ZONE_SHAPES.includes(s.zoneShape) ? s.zoneShape : 'rect';
    const d = _zoneDims(shp, nbAmp) || { w: 0, h: 0, shape: 'rect' };
    const nbDisp = runes.filter(r => r === 'Dispersion').length;
    const poses = nbDisp >= 1 ? ` ·×${_zoneCount(nbDisp)}` : '';
    chips.push({ icon:_zoneIcon(d.shape), val:`${d.w}×${d.h}${poses}`, color:'#b47fff', lbl:_zoneLbl(d.shape), dim:true });
  }
  if ((isClassic && (parseInt(s.classicDuration ?? s.dureeBase) || 0) > 0)
      || runes.includes('Durée') || (s.dureeBase && s.dureeBase >= 2)) {
    chips.push({ icon:'⏱️', val:`${calcSpellDuration(s)}t`, color:'#9ca3af', lbl:'Durée de l\'effet (tours)', dim:true });
  }
  if ((isClassic || path) && (parseInt(s.cooldownTurns) || 0) > 0) {
    chips.push({ icon:'↻', val:`${parseInt(s.cooldownTurns)}t`, color:'#fbbf24', lbl:'Temps de recharge en combat', dim:true });
  }
  return chips;
}

// Sort déplié (id ou index) — clic sur la ligne (hors interrupteur de Deck).
function _vttMsToggleSpell(id) { _msOpenSpell = String(_msOpenSpell) === String(id) ? null : id; if (VS.miniUid) _renderMiniSheet(VS.miniUid); }

// Ligne de sort compacte (refonte) : interrupteur Deck · icône teintée · nom +
// badges · action + 2 effets · coût. Un clic déplie tout (effets/desc/MJ/runes).
function _msSpellLine(s, i, c, uid, canEdit, deckCount, deckMax, { options, slots, range, setPm, onStage, previews }) {
  const runes = recipeRunes(s);
  const types = (Array.isArray(s.types) && s.types.length) ? s.types : (s.typeSoin ? ['defensif'] : (s.noyau ? ['offensif'] : []));
  const action = _vttSpellActionMode(s);
  const ACT = {
    action: ['Action', '#4f8cff', 'action'],
    action_bonus: ['Action bonus', '#f97316', 'bonus'],
    reaction: ['Réaction', '#ec4899', 'reaction'],
  };
  const acfg = ACT[action] || ACT.action;
  const vs = spellValidationState(s);
  const typeCol = types.includes('offensif') ? '#ff6b6b' : types.includes('defensif') ? '#22c38e' : '#b47fff';
  const actual = previews.get(i);
  const chips = _vttSpellChips(s, c, actual);
  const primary = chips[0] || null;
  const concentration = s.runeV2?.effect !== 'reserve' && !!(s.concentration || runes.includes('Concentration'));
  const alwaysPrepared = isAlwaysPreparedSpell(s);
  const validationAllows = STATE.isAdmin || vs === 'ok';
  const deckAllows = deckHasRoomFor(s, c.deck_sorts, deckMax);
  const canActivate = validationAllows && deckAllows;
  const lockTitle = s.actif ? 'Retirer du deck' : !validationAllows ? 'Doit être validé par le MJ'
    : !deckAllows ? `Deck plein (${deckCount}/${deckMax}) — retire un sort` : 'Ajouter au deck';
  const toggle = alwaysPrepared
    ? '<span class="vtt-ms-sp-tg always" title="Toujours prêt · aucun emplacement"></span>'
    : canEdit
      ? `<button type="button" class="vtt-ms-sp-tg${s.actif ? ' on' : ''}${(!canActivate && !s.actif) ? ' lock' : ''}" data-vtt-fn="_vttToggleMsSort" data-vtt-args="${c.id}|${uid}|${i}" title="${lockTitle}" aria-label="${_esc(s.nom)} · ${lockTitle}" aria-pressed="${!!s.actif}">${_msIco(!validationAllows ? 'lock' : 'check')}</button>`
      : `<span class="vtt-ms-sp-tg${s.actif ? ' on' : ''}">${s.actif ? _msIco('check') : ''}</span>`;
  const cost = spellVM(s, setPm);
  const price = actual?.cost ?? cost.pm ?? 0;
  const reduced = price < cost.pmBase;
  const costHtml = reduced
    ? `<s>${cost.pmBase}</s> <b>${price} ${_esc(cost.resLabel)}</b>`
    : `${price} ${_esc(cost.resLabel)}`;
  const cooldown = actual?.cooldown > 0 ? plural(actual.cooldown, 'tour') : '';
  const badges = `${concentration ? '<span class="vtt-ms-sp-badge conc" title="Concentration">C</span>' : ''}${alwaysPrepared ? '<span class="vtt-ms-sp-badge inf" title="Toujours prêt">∞</span>' : ''}${vs === 'pending' ? '<span class="vtt-ms-sp-badge wait">À valider</span>' : vs === 'no' ? '<span class="vtt-ms-sp-badge no">Refusé</span>' : ''}`;
  const binding = spellKey(options[i]);
  const slot = assignedSpell(options, binding) ? slots.indexOf(binding)+1 : 0;
  const shortcut = slot ? `<kbd title="Maj + ${slot}">⇧${slot}</kbd>` : '';
  const reagent = getSpellCastConsumable(s);
  const component = reagent ? `<span class="vtt-ms-reagent">${_msIco('inv')} ${reagent.qty} × ${_esc(reagent.nom)}${reagent.required ? '' : ' (facultatif)'}</span>` : '';
  const reach = spellCastRangeLabel(s, range);
  const open = String(_msOpenSpell) === String(s.id || i);
  let expand = '';
  if (open) {
    const counts = {}; _vttDisplayRunes(runes).forEach(r => { counts[r] = (counts[r] || 0) + 1; });
    const runeChips = Object.keys(counts).length ? `<div class="vtt-ms-sp-chips">${Object.entries(counts).map(([name,n]) =>
      `<span class="vtt-ms-sp-rune">${_esc(name)}${n > 1 ? ` ×${n}` : ''}</span>`).join('')}</div>` : '';
    const allChips = chips.map(ch => `<div class="vtt-ms-sp-detail"><span>${_esc(ch.lbl || 'Effet')}</span><b>${_esc(ch.val)}</b></div>`).join('');
    const assign = canEdit && assignedSpell(options, binding)
      ? `<label class="vtt-assign-key"><span>Raccourci</span>
        <select data-char="${_esc(c.id)}" data-spell="${_esc(binding)}" aria-label="Raccourci de ${_esc(s.nom)}" data-vtt-fn="_vttSetSpellSlot" data-vtt-on="change" data-vtt-args="$this">
          ${_slotOptions(options, slots, slot)}
        </select></label>` : '';
    const cast = !cooldown && onStage && assign && validationAllows && (STATE.isAdmin || !VS.session?.combat?.active || s.actif || alwaysPrepared)
      ? `<button type="button" class="vtt-ms-cast" data-vtt-fn="_vttUseSheetSpell" data-vtt-args="$this"
          data-char="${_esc(c.id)}" data-spell="${_esc(binding)}">${_msIco('target')} Lancer avec ${_esc(c.nom || 'ce personnage')}</button>` : '';
    const saving = actual?.suspended ? 'Sort suspendu · lancement gratuit' : reduced ? 'Réduction de l’équipement' : '';
    const reason = saving ? `<div class="vtt-ms-sp-detail"><span>Coût</span><b>${saving}</b></div>` : '';
    const path = runeEffect(s);
    const route = path ? [weaveText(s,id => CONDITION_BY_ID[id]?.label || id),pulseText(s.runeV2),path.help].filter(Boolean).join(' · ') : '';
    expand = `<div class="vtt-ms-sp-x">${route ? `<p>${_esc(route)}</p>` : ''}${allChips}${reason}${s.effet ? `<p>${_esc(s.effet)}</p>` : ''}${s.mjNotes ? `<div class="vtt-ms-sp-mjn"><b>Note du MJ</b>${_esc(s.mjNotes)}</div>` : ''}${runeChips}${assign}${cast}</div>`;
  }
  const filterType = types.includes('offensif') ? 'off' : types.includes('defensif') ? 'def' : 'uti';
  return `<div class="vtt-ms-sp${open ? ' open' : ''}${s.actif ? ' on' : ''}" style="--tc:${typeCol}" data-name="${_esc(_norm([s.nom, acfg[0], ...runes, reagent?.nom].filter(Boolean).join(' ')))}" data-cat="${_esc(s.catId || '__none')}" data-action-kind="${acfg[2]}" data-type="${filterType}" data-actif="${s.actif || alwaysPrepared ? 1 : 0}">
    <div class="vtt-ms-sp-row">
      <button type="button" class="vtt-ms-sp-open" aria-expanded="${open}" data-vtt-fn="_vttMsToggleSpell" data-vtt-args="${_esc(String(s.id || i))}">
        <span class="vtt-ms-sp-nm"><span>${_esc(s.nom || 'Sans nom')}</span>${badges}${shortcut}</span>
        <span class="vtt-ms-sp-main"${primary ? ` style="--fxc:${primary.color}" title="${_esc(primary.lbl || '')}"` : ''}><b>${primary ? _esc(primary.val) : ''}</b></span>
        <span class="vtt-ms-sp-meta"><span class="vtt-ms-sp-act ${acfg[2]}" style="--ac:${acfg[1]}">${acfg[0]}</span><span class="vtt-ms-sp-cost-label${reduced ? ' reduced' : ''}">${costHtml}</span><span>${reach}</span>${cooldown ? `<span class="vtt-ms-sp-badge wait">Recharge · ${cooldown}</span>` : ''}</span>
        ${component}
      </button>
      ${toggle}
    </div>${expand}</div>`;
}

// Ne pas reconstruire le grimoire au moindre pas, ping ou jet d'un autre joueur.
let _msSpellState = '';
function _spellState({ token, ambiguous }) {
  const combat = VS.session?.combat;
  return JSON.stringify([token?.id, ambiguous, combat?.active, combat?.round, token?.range,
    token?.buffs, token?.conditions, token?.spellCooldowns]);
}

export function _refreshMiniSpells() {
  if (_miniTab !== 'sorts' || !VS.miniUid || !VS.miniCharId) return;
  if (_spellState(_miniCaster(VS.miniCharId)) !== _msSpellState) _renderMiniSheet(VS.miniUid);
}

function _msTabSorts(c, uid, canEdit) {
  const caster = _miniCaster(c.id);
  _msSpellState = _spellState(caster);
  const sorts = c?.deck_sorts || [];
  if (!sorts.length) return '<div class="vtt-ms-empty">Aucun sort</div>';
  const deckUsage = getDeckUsage(sorts);
  const deckCount = deckUsage.used, deckMax = calcDeckMax(c);
  const full = deckCount >= deckMax;
  const setPm = Number(getArmorSetData(c)?.modifiers?.spellPmDelta) || 0;
  const { token, ambiguous } = caster;
  const range = token ? (_live(token)?.displayRange ?? 1) : _vttBestWeaponRange(c);
  const bindings = {
    options:sheetSpellOptions(c), slots:_spellKeys({ characterId:c.id }), setPm,
    range, onStage:!!token, previews:_sheetSpellValues(token, c, range),
  };
  const gauge = `<div class="vtt-ms-deck${full ? ' full' : ''}"><div><b>Deck · ${deckCount}/${deckMax}</b><small>${full ? 'Complet' : plural(deckMax - deckCount, 'place') + (deckMax - deckCount > 1 ? ' libres' : ' libre')}</small></div>
    <div class="vtt-ms-deck-g">${Array.from({ length: Math.min(deckMax, 40) }, (_, k) => `<i class="${k < deckCount ? 'on' : ''}"></i>`).join('')}</div></div>`;

  const chips = [{ key: 'prep', label: 'Préparés' }, { key: 'all', label: 'Tous' }, { key: 'off', label: 'Offensifs' }, { key: 'def', label: 'Défensifs' }, { key: 'uti', label: 'Utilitaires' }];
  if (!chips.some(ch => ch.key === _msSortCat)) _msSortCat = 'prep';
  const filterBar = _msFilterBar('sorts', chips, _msSortQuery);

  return `${gauge}${filterBar}${actionKindFilters(null)}
    ${ambiguous ? '<div class="vtt-ms-empty">Sélectionne le pion qui doit lancer les sorts.</div>' : ''}
    <div class="vtt-ms-spellgrid">${sorts.map((s, i) => _msSpellLine(s, i, c, uid, canEdit, deckCount, deckMax, bindings)).join('')}</div>
    <div class="vtt-ms-filter-empty" data-kind="sorts" style="display:none">Aucun sort ne correspond.</div>`;
}

// ─── Onglet Compte (or : recettes / dépenses) ─────────────────────
// Réutilise la couche economy.js (useGold) + le modèle c.compte de la fiche.
// Destinataires d'un don : tous les tokens de personnages réellement placés
// sur la scène, même si leur joueur n'est pas connecté au VTT.
function _msPresentTargets(senderCharId) {
  const pageId = VS.activePage?.id;
  if (!pageId) return [];
  const seen = new Set();
  return Object.values(VS.tokens || {})
    .map(entry => entry?.data || entry)
    .filter(token => token?.pageId === pageId
      && token.characterId
      && token.characterId !== senderCharId)
    .map(token => {
      if (seen.has(token.characterId)) return null;
      const character = VS.characters[token.characterId];
      if (!character) return null;
      seen.add(token.characterId);
      const presence = VS.presence?.[character.uid];
      return {
        charId: character.id,
        charNom: character.nom || token.name || 'Personnage',
        pseudo: presence?.pseudo || character.ownerPseudo || 'Présent sur la scène',
        image: characterPortraitSrc(character) || token.imageUrl || '',
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.charNom.localeCompare(b.charNom, 'fr', { sensitivity: 'base' }));
}

function _msTargetAvatar(target) {
  const initial = _esc((target.charNom || '?').trim()[0]?.toUpperCase() || '?');
  return `<span class="vtt-ms-pop-av vtt-ms-target-av">${target.image
    ? `<img src="${_esc(target.image)}" alt="">`
    : initial}</span>`;
}
const _msParseDate = (d) => { const m = String(d || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/); return m ? new Date(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2] - 1, +m[1]).getTime() : 0; };

// Bourse (refonte) : solde en grand, reçus/dépensés, ajout, don en popover,
// historique FUSIONNÉ chronologique (au lieu de deux colonnes).
function _msTabCompte(c, uid, canEdit, { compact = false } = {}) {
  const compte   = c?.compte || { recettes: [], depenses: [] };
  const recettes = compte.recettes || [];
  const depenses = compte.depenses || [];
  const solde  = calcOr(c);

  const merged = [
    ...recettes.map((r, i) => ({ ...r, type: 'recettes', idx: i, sign: 1 })),
    ...depenses.map((r, i) => ({ ...r, type: 'depenses', idx: i, sign: -1 })),
  ].map((e, order) => ({ ...e, _o: order }))
   .sort((a, b) => (_msParseDate(b.date) - _msParseDate(a.date)) || (b._o - a._o));

  const purse = `<div class="vtt-ms-purse">
    <span class="vtt-ms-purse-ico">${_msIco('coin')}</span>
    <div class="vtt-ms-purse-v"><b>${solde.toLocaleString('fr-FR')}</b><span>pièces d'or</span></div>
    ${canEdit ? `<div class="vtt-ms-purse-actions"><button type="button" data-vtt-fn="_vttMsPop" data-vtt-args="gold|gold-in|in" data-pid="gold-in" title="Recette">${_msIco('plus')}</button><button type="button" data-vtt-fn="_vttMsPop" data-vtt-args="gold|gold-out|out" data-pid="gold-out" title="Dépense">${_msIco('minus')}</button>${solde > 0 ? `<button type="button" data-vtt-fn="_vttMsPop" data-vtt-args="gold|gold|give" data-pid="gold" title="Donner">${_msIco('give')}</button>` : ''}</div>` : ''}
  </div>`;

  const addForm = canEdit ? `<div class="vtt-ms-tx-add">
      <input id="vtt-ms-cpt-lib" class="vtt-ms-tx-inp" type="text" placeholder="Libellé (ex. Vente potion)" maxlength="60">
      <input id="vtt-ms-cpt-amt" class="vtt-ms-tx-inp amt" type="number" min="1" step="1" placeholder="Montant" inputmode="numeric">
    </div>
    <div class="vtt-ms-tx-btns">
      <button type="button" class="vtt-ms-tx-btn pos" data-vtt-fn="_vttMsCompteAdd" data-vtt-args="${c.id}|${uid}|1">+ Recette</button>
      <button type="button" class="vtt-ms-tx-btn neg" data-vtt-fn="_vttMsCompteAdd" data-vtt-args="${c.id}|${uid}|-1">− Dépense</button>
    </div>` : '';

  const visibleHistory = compact && !_msHistoryOpen ? merged.slice(0, 3) : merged;
  const hist = visibleHistory.length
    ? visibleHistory.map(e => `<div class="vtt-ms-tx">
        <small>${_esc(e.date || '')}</small>
        <span title="${_esc(e.libelle || '')}">${_esc(e.libelle || '—')}</span>
        <b class="${e.sign > 0 ? 'pos' : 'neg'}">${e.sign > 0 ? '+' : '−'}${e.montant || 0}</b>
        ${canEdit ? `<button type="button" class="vtt-ms-tx-del" data-vtt-fn="_vttMsCompteDel" data-vtt-args="${c.id}|${uid}|${e.type}|${e.idx}" title="Supprimer">${_msIco('trash')}</button>` : ''}
      </div>`).join('')
    : '<div class="vtt-ms-empty">Aucun mouvement.</div>';

  const historyToggle = compact && merged.length > 3 ? `<button type="button" class="vtt-ms-history-toggle" data-vtt-fn="_vttMsToggleHistory">${_msHistoryOpen ? 'Réduire' : `Historique complet (${merged.length})`}</button>` : '';
  const history = `<div class="vtt-ms-txlist">${hist}</div>${historyToggle}`;
  return compact ? `<div class="vtt-ms-purse-block">${purse}${history}</div>` : `${purse}${addForm}<div class="vtt-ms-sect-label">Historique <em>${merged.length}</em></div>${history}`;
}

// Ajoute une recette (sign>0) ou dépense (sign<0). Réutilise useGold (vérifie le
// solde pour une dépense, 1 seule écriture, libellé cohérent avec la fiche).
async function _vttMsCompteAdd(charId, uid, sign) {
  if (!_msCanEdit(uid)) return;
  const c = VS.characters[charId]; if (!c) return;
  const amtEl = document.getElementById('vtt-ms-cpt-amt');
  const libEl = document.getElementById('vtt-ms-cpt-lib');
  const montant = Math.abs(parseFloat(amtEl?.value) || 0);
  if (!montant) { showNotif('Montant invalide', 'info'); amtEl?.focus(); return; }
  const s = parseInt(sign) < 0 ? -1 : 1;
  const reason = (libEl?.value || '').trim() || (s > 0 ? 'Recette' : 'Dépense');
  const res = await useGold(charId, s * montant, reason, { charObj: c, refreshUI: false });
  if (!res.ok) { showNotif(res.error || 'Erreur', 'error'); return; }
  showNotif(`${s > 0 ? '+' : '−'}${montant} or — ${reason}`, 'success');
  _msPop = null;
  if (VS.miniUid) _renderMiniSheet(VS.miniUid);
}

// Supprime une ligne de compte (recettes|depenses).
async function _vttMsCompteDel(charId, uid, type, idx) {
  if (!_msCanEdit(uid)) return;
  if (type !== 'recettes' && type !== 'depenses') return;
  idx = parseInt(idx);
  const c = VS.characters[charId]; if (!c) return;
  const prevCompte = { recettes: [], depenses: [], ...(c.compte || {}) };
  const list = [...(prevCompte[type] || [])];
  const removed = list[idx]; if (!removed) return;
  list.splice(idx, 1);
  const newCompte = { ...prevCompte, [type]: list };
  c.compte = newCompte;
  if (VS.miniUid) _renderMiniSheet(VS.miniUid);
  try { await updateDoc(_chrRef(charId), { compte: newCompte }); }
  catch (e) { console.error('[vtt] compte del', e); c.compte = prevCompte; if (VS.miniUid) _renderMiniSheet(VS.miniUid); showNotif('Erreur suppression', 'error'); return; }
  showNotif('Mouvement supprimé', 'info', { action: { label: 'Annuler', onClick: () => {
    const cc = VS.characters[charId]; if (!cc) return;
    cc.compte = prevCompte;
    if (VS.miniUid) _renderMiniSheet(VS.miniUid);
    updateDoc(_chrRef(charId), { compte: prevCompte }).catch(() => showNotif('Restauration impossible', 'error'));
  } } });
}

// Envoyer de l'or à un joueur présent — choix du montant + destinataire (mini-fiche).
function _vttMsSendGoldPicker(charId, uid) {
  if (!_msCanEdit(uid)) return;
  const c = VS.characters[charId]; if (!c) return;
  const solde = calcOr(c);
  if (solde <= 0) { showNotif('Solde vide', 'info'); return; }
  const targets = _msPresentTargets(charId);
  if (!targets.length) { showNotif('Aucun autre personnage sur la scène', 'info'); return; }
  _vttMsPop('gold', 'gold', 'give');
}

// Effectue le transfert d'or entre deux persos (débit + crédit, rollback si échec).
// La règle Firestore autorise un non-propriétaire à modifier le `compte` d'un
// autre perso (cf. don d'objet) ; on passe charObj car STATE.characters est vide
// côté VTT (les persos vivent dans VS.characters).
async function _vttMsConfirmSendGold(senderCharId, senderUid, recipCharId) {
  if (!_msCanEdit(senderUid)) return;
  const sender = VS.characters[senderCharId]; if (!sender) return;
  const recip  = VS.characters[recipCharId];  if (!recip)  return;
  const amtEl = document.getElementById('vtt-ms-gold-amt');   // encore présent (popover pas re-rendu)
  _msPop = null;                                              // fermé au prochain rendu
  const montant = Math.floor(Math.abs(parseFloat(amtEl?.value) || 0));
  if (!montant) { showNotif('Montant invalide', 'info'); amtEl?.focus(); return; }
  if (montant > calcOr(sender)) { showNotif('Solde insuffisant', 'error'); return; }
  const debit = await useGold(senderCharId, -montant, `Don → ${recip.nom || 'joueur'}`, { charObj: sender, refreshUI: false });
  if (!debit.ok) { showNotif(debit.error || 'Erreur', 'error'); return; }
  const credit = await useGold(recipCharId, +montant, `Don ← ${sender.nom || 'joueur'}`, { charObj: recip, refreshUI: false });
  if (!credit.ok) {
    await useGold(senderCharId, +montant, 'Annulation du don', { charObj: sender, refreshUI: false }).catch(() => {});
    showNotif(/refus|permission/i.test(credit.error || '')
      ? "Envoi refusé : règle Firestore compte manquante (don d'or)" : (credit.error || 'Erreur — don annulé'), 'error');
    return;
  }
  showNotif(`💰 ${montant} or envoyé à ${recip.nom || 'joueur'}`, 'success');
  if (VS.miniUid) _renderMiniSheet(VS.miniUid);
}

function _msTabInventaire(c, uid, canEdit) {
  const inv = c?.inventaire||[];
  if (!inv.length) return '<div class="vtt-ms-empty">Inventaire vide</div>';

  const equip = c?.equipement||{};
  const cats = { arme:[], armure:[], bijou:[], consommable:[], divers:[] };

  // 1) Empilage par `itemId` UNIQUEMENT (objets boutique). Les entrées sans
  //    itemId restent une ligne par exemplaire — pas de fusion sur le nom.
  const stacksById = new Map();
  const singletons = [];
  inv.forEach((item, i) => {
    if (!item?.nom) return;
    if (item.itemId) {
      if (!stacksById.has(item.itemId)) stacksById.set(item.itemId, { item, indices: [] });
      stacksById.get(item.itemId).indices.push(i);
    } else {
      singletons.push({ item, indices: [i] });
    }
  });
  // 2) Range les groupes/singletons par catégorie
  for (const g of [...stacksById.values(), ...singletons]) {
    cats[_msCatItem(g.item)].push(g);
  }
  const totalUnitsAll = Object.values(cats).flat().reduce((s, g) => s + g.indices.length, 0);
  const equippedCount = Object.values(equip).filter(e => e?.nom).length;

  const _rarColor = rar => _msRarityMeta({ rarete: rar }).color;

  let filterBar = '';
  if (inv.length >= 4) {
    const chips = [
      { key:'all', label:'Tout' },
      { key:'consommable', label:'Consommables' },
      { key:'equipement', label:'Équipement' },
      { key:'divers', label:'Divers' },
    ];
    if (!chips.some(ch => ch.key === _msInvCat)) _msInvCat = 'all';
    filterBar = _msFilterBar('inv', chips, _msInvQuery);
  } else { _msInvCat = 'all'; _msInvQuery = ''; }

  let html = _msTabIntro('inv', 'Sac', `${totalUnitsAll}`, `${plural(equippedCount, 'équipé')}`)
    + filterBar
    + `<button type="button" class="vtt-ms-carried-link" data-vtt-fn="_vttMsTab" data-vtt-args="combat">${plural(equippedCount, 'objet')} porté${equippedCount > 1 ? 's' : ''} · détail dans Combat ${_msIco('out')}</button>`
    + '<div class="vtt-ms-inv">';
  for (const [cat, groups] of Object.entries(cats)) {
    if (!groups.length) continue;
    const family = cat === 'consommable' ? 'consommable' : ['arme', 'armure', 'bijou'].includes(cat) ? 'equipement' : 'divers';
    const catIco = { arme: 'combat', armure: 'equip', bijou: 'ring', consommable: 'potion', divers: 'misc' }[cat] || 'inv';
    for (const g of groups) {
      const item = g.item;
      const firstIdx = g.indices[0];
      const total = g.indices.length;
      const equippedIdx = g.indices.find(idx => Object.values(equip).some(e => e?.sourceInvIndex === idx));
      const isEq = equippedIdx !== undefined;
      const idxToEquip = g.indices.find(idx => !Object.values(equip).some(e => e?.sourceInvIndex === idx)) ?? firstIdx;
      const idxToUnequip = equippedIdx ?? firstIdx;
      const detail = item.degats
        ? `${item.degats}${item.typeArme?' · '+item.typeArme:''}${item.portee?' · '+item.portee:''}`
        : (item.typeArmure ? `${item.typeArmure}${item.ca?' · CA +'+item.ca:''}` : '');
      const stats = _msEquipStatBonuses(item).map(stat => `${stat.abbr} ${_msSigned(stat.value)}`);
      const traits = _msEquipTraits(item);
      const detailLine = [detail, ...stats, ...traits].filter(Boolean).join(' · ') || _msRarityMeta(item).label;
      const isEquipCat = (cat === 'arme' || cat === 'armure' || cat === 'bijou');
      const rarityColor = _rarColor(item.rarete);
      const description = _msNoteText(item.description || item.desc);
      const ref = `${firstIdx}:${item.itemId || item.id || item.nom}`;
      html += `<details name="vtt-ms-bag" class="vtt-ms-inv-item vtt-ms-it${isEq?' eq':''}" data-ref="${_esc(ref)}"
        data-name="${_esc(_norm([item.nom, detailLine, description].join(' ')))}" data-family="${family}" style="--rar:${rarityColor}">
        <summary>
          <span class="vtt-ms-it-img" style="--rc:${rarityColor}">${_msItemArt(item, _msIco(catIco))}</span>
          <span class="vtt-ms-it-b">
            <span class="vtt-ms-it-nm"><span>${_esc(item.nom)}</span></span>
            <span class="vtt-ms-it-d">${isEq ? '<em>Porté</em> · ' : ''}${_esc(detailLine)}</span>
          </span>
          ${total>1?`<span class="vtt-ms-it-q">×${total}</span>`:''}
          <i class="vtt-ms-it-arrow" aria-hidden="true">${_msIco('down')}</i>
        </summary>
        ${description ? `<p>${_esc(description)}</p>` : ''}
        ${canEdit?`<div class="vtt-ms-it-acts">
          ${cat === 'consommable' ? `<button type="button" class="vtt-ms-it-btn consume" data-vtt-fn="_vttMsConsumeItem" data-vtt-args="${c.id}|${uid}|${firstIdx}" title="Consommer" aria-label="Consommer">${_msIco('potion')}Consommer</button>` : ''}
          ${isEquipCat && (!isEq || total > 1) ? `<button type="button" class="vtt-ms-it-btn" data-vtt-fn="_vttMsEquipPicker" data-vtt-args="${c.id}|${uid}|${idxToEquip}" data-pid="equip-${idxToEquip}" title="Équiper" aria-label="Équiper">${_msIco('equip')}Équiper</button>` : ''}
          ${isEq ? `<button type="button" class="vtt-ms-it-btn" data-vtt-fn="_vttMsUnequipAll" data-vtt-args="${c.id}|${uid}|${idxToUnequip}" title="Déséquiper" aria-label="Déséquiper">${_msIco('unlock')}Déséquiper</button>` : ''}
          <button type="button" class="vtt-ms-it-btn" data-vtt-fn="_vttMsPop" data-vtt-args="send|send-${firstIdx}|${firstIdx}" data-pid="send-${firstIdx}" title="Donner" aria-label="Donner">${_msIco('send')}Donner</button>
          ${craftCategoryForItem(item) ? `<button type="button" class="vtt-ms-it-btn" data-vtt-fn="_vttMsRecycle" data-vtt-args="${c.id}|${uid}|${firstIdx}" title="Démonter (récupérer matériaux + traits)" aria-label="Démonter">${_msIco('recycle')}Démonter</button>` : ''}
          <button type="button" class="vtt-ms-it-btn danger" data-vtt-fn="_vttMsDeleteItem" data-vtt-args="${c.id}|${uid}|${firstIdx}" title="Supprimer" aria-label="Supprimer">${_msIco('trash')}Supprimer</button>
        </div>`:''}
      </details>`;
    }
  }
  html += '</div>';
  html += `<div class="vtt-ms-filter-empty" data-kind="inv" style="display:none">Aucun objet ne correspond.</div>`;
  return html;
}

// ── Onglet Craft (recette rapide) ───────────────────────────────────────
// Liste les recettes connues du joueur (collection `recipes`, partagées via
// `acces`). Crafter consomme les ingrédients présents en sac et lance un jet
// d'Artisanat (d20 + mod INT) vs DD 11. Réussite → ajoute le résultat (objet
// boutique réel si la recette y est liée via shopItemId, sinon un consommable).
// Échec → ingrédients perdus quand même. Le jet est posté dans le log VTT.
const _MS_CRAFT_DD = 11;
// Type de recette → clé d'icône SVG (_msIco).
const _MS_CRAFT_TYPE_ICON = { cuisine:'craft', potion:'craft', arme:'combat', armure:'equip', bijou:'sorts' };

let _msCraftRecipes = null;
let _msRecipeKey = '', _msRecipeRequest = null;
const _msRecipeScope = uid => [getCurrentAdventureId(), STATE.user?.uid, uid].join(':');
let _msCraftConfirm = null;   // id de recette en confirmation inline
const _msCraftResult  = {};     // id de recette → { win, txt } affiché 6 s sur la carte
// Le cache Firestore sait aussi filtrer la collection déjà chargée en mémoire.
async function _msEnsureCraftRecipes(uid) {
  const key = _msRecipeScope(uid);
  if (_msRecipeKey === key && (_msCraftRecipes !== null || _msRecipeRequest)) return;
  _msRecipeKey = key;
  _msCraftRecipes = null;
  _msCraftConfirm = null;
  const request = _msRecipeRequest = loadCollectionWhere('recipes', 'acces', 'array-contains', uid);
  const recipes = await request;
  if (_msRecipeRequest !== request) return;
  _msRecipeRequest = null;
  if (_msRecipeScope(uid) !== key) return;
  _msCraftRecipes = recipes;
  if (VS.miniUid === uid && _miniTab === 'sac' && _msSac === 'craft') _renderMiniSheet(uid);
}

// Recettes connues du personnage : même filtre pour le MJ afin que le segment
// n'apparaisse pas sur une fiche qui ne connaît réellement aucune recette.
function _msKnownRecipes(uid) {
  const list = _msCraftRecipes || [];
  return list.filter(r => (r.acces || []).includes(uid));
}

// Compte les unités d'inventaire par nom normalisé (convention 1 entrée = 1 unité).
function _msInvNameCounts(c) {
  const counts = new Map();
  (c?.inventaire || []).forEach(it => {
    if (!it?.nom) return;
    const k = _norm(it.nom);
    counts.set(k, (counts.get(k) || 0) + 1);
  });
  return counts;
}

// État des ingrédients d'une recette vis-à-vis du sac.
function _msRecipeIngrStatus(recipe, counts) {
  const ingrs = (Array.isArray(recipe.ingredients) ? recipe.ingredients : []).filter(ig => ig?.nom);
  const rows = ingrs.map(ig => {
    const need = Math.max(1, parseInt(ig.quantite) || 1);
    const have = counts.get(_norm(ig.nom)) || 0;
    return { nom: ig.nom, need, have, ok: have >= need };
  });
  return { rows, hasIngr: ingrs.length > 0, allOk: ingrs.length > 0 && rows.every(r => r.ok) };
}

function _msTabCraft(c, uid, canEdit) {
  if (_msRecipeKey !== _msRecipeScope(uid) || _msCraftRecipes === null) {
    _msEnsureCraftRecipes(uid);
    return loadingHtml('Chargement des recettes…', { compact:true });
  }

  const forgeBtn = canEdit
    ? `<button type="button" class="vtt-ms-forge-link vtt-forge-entry" data-vtt-fn="_vttForgeOpen" data-vtt-args="${c.id}|${uid}">${_msIco('craft')} Forger un équipement</button>`
    : '';

  const known = _msKnownRecipes(uid);
  if (!known.length) return forgeBtn + '<div class="vtt-ms-empty">Aucune recette connue.</div>';

  const counts = _msInvNameCounts(c);
  const cards  = known
    .map(r => ({ r, st: _msRecipeIngrStatus(r, counts) }))
    .sort((a, b) => (b.st.allOk - a.st.allOk) || (a.r.nom || '').localeCompare(b.r.nom || ''));

  const intMod = getMod(c, 'intelligence');
  const header = `<div class="vtt-ms-sect-label">Artisanat · INT ${intMod >= 0 ? '+' + intMod : intMod} contre DD ${_MS_CRAFT_DD}</div>`;
  return forgeBtn + header
    + _msFilterBar('craft', [], _msCraftQuery)
    + `<div class="vtt-ms-filter-empty" data-kind="craft" style="display:none">Aucune recette ne correspond.</div>`
    + `<div class="vtt-ms-craft">${cards.map(({ r, st }) => {
    const icon = _msIco(_MS_CRAFT_TYPE_ICON[r.type] || 'craft');
    const searchTxt = _norm([r.nom, r.type, r.effet, ...((r.ingredients || []).map(ig => ig?.nom))].filter(Boolean).join(' '));
    const ingrHtml = st.hasIngr
      ? `<div class="vtt-ms-craft-ingrs">${st.rows.map(row =>
          `<span class="vtt-ms-craft-ingr">${_esc(row.nom)}<b class="${row.ok ? 'ok' : 'ko'}">${row.have}/${row.need}</b></span>`).join('')}</div>`
      : `<div class="vtt-ms-craft-noingr">Pas d'ingrédients listés — non craftable ici.</div>`;
    const canCraft = canEdit && st.allOk;
    const confirming = _msCraftConfirm === r.id && canCraft;
    const res = _msCraftResult[r.id];
    const successTxt = r.shopItemId ? 'Réussite : l\'objet va dans le sac.' : 'Réussite : effet à appliquer à la main.';
    const footer = !canEdit ? ''
      : confirming
        ? `<div class="vtt-ms-craft-ft"><p>Ingrédients consommés même en cas d'échec.</p><button type="button" class="vtt-ms-craft-btn ghost" data-vtt-fn="_vttMsCraftCancel">Annuler</button><button type="button" class="vtt-ms-craft-btn amber" data-vtt-fn="_vttMsCraft" data-vtt-args="${c.id}|${uid}|${r.id}">Lancer le jet</button></div>`
        : `<div class="vtt-ms-craft-ft"><p>${successTxt}</p><button type="button" class="vtt-ms-craft-btn${canCraft ? ' pri' : ''}" ${canCraft ? `data-vtt-fn="_vttMsCraftAsk" data-vtt-args="${r.id}"` : 'disabled'} title="${st.allOk ? `Jet d'Artisanat (INT) DD ${_MS_CRAFT_DD}` : 'Ingrédients manquants'}">${_msIco('craft')} Crafter</button></div>`;
    return `<div class="vtt-ms-craft-card${st.allOk ? ' craftable' : ''}" data-name="${_esc(searchTxt)}">
      <div class="vtt-ms-craft-hd">
        <span class="vtt-ms-craft-type${st.allOk ? ' ok' : ''}" title="${_esc(r.type || '')}">${icon}</span>
        <span class="vtt-ms-craft-name" title="${_esc(r.nom || '')}">${_esc(r.nom || '?')}</span>
        ${r.effet ? `<span class="vtt-ms-craft-effet" title="${_esc(r.effet)}">${_esc(r.effet)}</span>` : ''}
      </div>
      ${ingrHtml}
      ${res ? `<div class="vtt-ms-craft-res ${res.win ? 'win' : 'lose'}">${_esc(res.txt)}</div>` : ''}
      ${footer}
    </div>`;
  }).join('')}</div>`;
}

// Objet produit par un craft réussi : l'objet boutique lié à la recette, ou
// null si la recette n'a pas d'objet associé (ex. cuisine) — dans ce cas le
// craft se limite à consommer les ingrédients (résultat ajouté à la main).
async function _msBuildCraftResult(recipe) {
  if (!recipe.shopItemId) return null;
  const data = await getDocData('shop', recipe.shopItemId);
  const shopItem = data && { ...data, id:recipe.shopItemId };
  return shopItem ? shopItemToInvEntry(shopItem, { source: 'craft' }) : null;
}

// Le compteur et le message utilisent la séance du jet, même si la sauvegarde
// de la besace finit après la fin du live. Une sauvegarde refusée n'arrive pas ici.
async function _msRecordCraft(c, charId, context, skill, result) {
  if (context.adventureId !== getCurrentAdventureId()) return;
  const { d20, total } = result;
  const { bucket } = context;
  const authorName = STATE.profile?.pseudo || STATE.profile?.prenom || c.nom || 'Joueur';
  addDoc(_logCol(), {
    type:'craft', authorId:STATE.user?.uid || null, authorName,
    characterId:charId, charName:c.nom || '', statLabel:skill,
    ...result,
    ...(bucket.field === 'bySession' ? { statsSessionKey:bucket.key, statsSessionDate:bucket.date } : { statsDayKey:bucket.key }),
    createdAt:serverTimestamp(),
  }).catch(err => console.warn('[vtt-mini-fiche] journal de fabrication', err));
  try {
    await bumpSkill(charId, c.nom || '', skill, {
      natural:d20, total, crit:d20 === 20, fumble:d20 === 1, context,
    });
  } catch (err) {
    console.warn('[vtt-mini-fiche] statistique du jet de fabrication', err);
  }
}

// Tente le craft : jet d'Artisanat (INT) DD 11. Consomme les ingrédients
// (succès OU échec) ; ajoute le résultat uniquement si réussi.
async function _vttMsCraft(charId, uid, recipeId) {
  if (!_msCanEdit(uid) || _msCraftConfirm !== recipeId) return;
  const c = VS.characters[charId]; if (!c) return;
  if (_msRecipeKey !== _msRecipeScope(uid)) return;
  const recipe = (_msCraftRecipes || []).find(r => r.id === recipeId); if (!recipe) return;

  const status = _msRecipeIngrStatus(recipe, _msInvNameCounts(c));
  if (!status.hasIngr) { showNotif('Recette sans ingrédients structurés.', 'info'); return; }
  if (!status.allOk)   { showNotif('Ingrédients insuffisants.', 'error'); return; }
  // La confirmation « Ingrédients consommés même en cas d'échec » est désormais
  // inline (sur la carte, cf. _vttMsCraftAsk). Ici on lance directement le jet.
  _msCraftConfirm = null;

  // 1) Indices des entrées à consommer (les `need` premières par nom normalisé).
  const oldInv = [...(c.inventaire || [])];
  const removedSet = new Set();
  for (const row of status.rows) {
    const key = _norm(row.nom);
    let left = row.need;
    for (let i = 0; i < oldInv.length && left > 0; i++) {
      if (!removedSet.has(i) && oldInv[i]?.nom && _norm(oldInv[i].nom) === key) { removedSet.add(i); left--; }
    }
    if (left > 0) { showNotif('Ingrédients insuffisants.', 'error'); return; } // garde-fou (course)
  }

  // 2) Jet d'Artisanat INT DD 11 (nat 1 = échec auto, nat 20 = succès auto).
  const mod    = getMod(c, 'intelligence');
  const d20    = Math.floor(Math.random() * 20) + 1;
  const total  = d20 + mod;
  const passed = d20 !== 1 && (d20 === 20 || total >= _MS_CRAFT_DD);
  const context = statsRollContext();

  // 3) Nouvel inventaire (ingrédients retirés) + objet appendé si réussite & objet lié.
  const removedIdx = [...removedSet];
  const newInv = oldInv.filter((_, i) => !removedSet.has(i));
  let produced = null;
  if (passed) {
    produced = await _msBuildCraftResult(recipe);
    if (!produced && recipe.shopItemId) {
      showNotif('Résultat indisponible en boutique. Les ingrédients ont été conservés.', 'error');
      return;
    }
    if (produced) newInv.push(produced);
  }
  const historyEntries = status.rows.map(row => makeInventoryHistoryEntry('consume', { nom: row.nom }, row.need, {
    actorUid: STATE.user?.uid || '',
    actorName: STATE.user?.pseudo || STATE.user?.displayName || STATE.user?.email || '',
    source: 'Craft VTT',
    note: recipe.nom || '',
  }));
  if (produced) {
    historyEntries.push(makeInventoryHistoryEntry('add', produced, 1, {
      actorUid: STATE.user?.uid || '',
      actorName: STATE.user?.pseudo || STATE.user?.displayName || STATE.user?.email || '',
      source: 'Craft VTT',
      note: recipe.nom || '',
    }));
  }
  const historyPatch = inventoryHistoryPayload(c, historyEntries);

  // 4) Réindexe l'équipement (mêmes règles que l'artisan : indices d'origine).
  if (getCurrentAdventureId() !== context.adventureId || c !== VS.characters[charId]
    || oldInv.length !== c.inventaire?.length || oldInv.some((entry, index) => entry !== c.inventaire[index])) return;
  const sync = syncEquipmentAfterInventoryMutation(c, removedIdx);

  try {
    await updateDoc(_chrRef(charId), { inventaire: newInv, equipement: sync.equipement, statsBonus: sync.statsBonus, ...historyPatch });
    c.inventaire = newInv;
    c.equipement = sync.equipement; c.statsBonus = sync.statsBonus; c.inventoryHistory = historyPatch.inventoryHistory;
  } catch (e) { console.error('[vtt] craft', e); showNotif('Erreur sauvegarde', 'error'); return; }

  await _msRecordCraft(c, charId, context, 'Artisanat', {
    characterImage:characterPortraitSrc(c) || null, recipeName:recipe.nom || '',
    statLabel:'Artisanat (INT)', mod, d20, total, dd:_MS_CRAFT_DD, passed,
  });

  const okMsg = produced ? `✅ ${produced.nom || recipe.nom} crafté !` : '✅ Réussi — ingrédients consommés';
  showNotif(
    `🔨 Artisanat : d20[${d20}]${mod >= 0 ? '+' : ''}${mod} = ${total} vs DD ${_MS_CRAFT_DD} → ` +
    (passed ? okMsg : '❌ Échec — ingrédients perdus'),
    passed ? 'success' : 'error');

  // Résultat affiché sur la carte pendant 6 s.
  _msCraftResult[recipeId] = {
    win: passed,
    txt: `d20 [${d20}] ${mod >= 0 ? '+' : ''}${mod} = ${total} contre DD ${_MS_CRAFT_DD} · ${passed ? (produced ? 'réussi, ajouté au sac' : 'réussi') : 'échec, ingrédients perdus'}`,
  };
  if (VS.miniUid) _renderMiniSheet(VS.miniUid);
  setTimeout(() => { delete _msCraftResult[recipeId]; if (VS.miniUid && _miniTab === 'sac' && _msSac === 'craft') _renderMiniSheet(VS.miniUid); }, 6000);
}

// Confirmation inline « Crafter » (1er clic) puis « Lancer le jet » (2e).
function _vttMsCraftAsk(recipeId) { _msCraftConfirm = recipeId; if (VS.miniUid) _renderMiniSheet(VS.miniUid); }
function _vttMsCraftCancel() { _msCraftConfirm = null; if (VS.miniUid) _renderMiniSheet(VS.miniUid); }

// ══════════════════════════════════════════════════════════════════════════════
// FORGER UN ÉQUIPEMENT (craft génératif) — APERÇU SANS ÉCRITURE (v1 : armes)
// Famille + nature → catégorie déduite (craftCategoryFor) → palier (matériaux
// liés) → 1 trait (tiré des objets boutique de la catégorie × rareté) → nom →
// jet (d20 + mod de la compétence de discipline vs DD). Prévisualisation seule :
// AUCUNE mutation d'inventaire tant que le rendu n'est pas validé par le MJ.
// ══════════════════════════════════════════════════════════════════════════════
const _FORGE_STAT = { FOR:'force', DEX:'dexterite', CON:'constitution', INT:'intelligence', SAG:'sagesse', CHA:'charisme' };
const _FORGE_ARMOR_SLOTS = ['Tête', 'Torse', 'Pieds'];
const _FORGE_BIJOU_SLOTS = ['Anneau', 'Amulette'];
let _forgeData = null;      // { formats, skills, shop, armorTypes } | null = pas chargé
let _forgeLoading = false;
let _forgeOpen = false;
let _forgeCtx = null;       // { charId, uid }
let _forge = { kind:'arme', familyId:'', nature:'physique', armorType:'', armorSlot:'Torse', bijouSlot:'Anneau', tier:1, traitName:'', name:'' };
let _forgeResult = null;    // { success, txt }

async function _forgeEnsureData() {
  if (_forgeData || _forgeLoading) return;
  _forgeLoading = true;
  try {
    const [formats, , , skillsDoc, shop] = await Promise.all([
      loadWeaponFormats().catch(() => []),
      loadCraftSettings().catch(() => null),
      loadRarities().catch(() => []),
      getDocData('world', 'dice_skills').catch(() => null),
      loadCollection('shop').catch(() => []),
    ]);
    let armorTypes = [];
    try { armorTypes = getArmorTypeOptions() || []; } catch { armorTypes = []; }
    if (!armorTypes.length) armorTypes = ['Légère', 'Intermédiaire', 'Lourde'];
    _forgeData = {
      formats: Array.isArray(formats) ? formats : [],
      skills: normalizeDiceSkills(skillsDoc?.skills || skillsDoc || DICE_SKILLS_DEFAULT, DICE_SKILLS_DEFAULT),
      shop: Array.isArray(shop) ? shop : [],
      armorTypes,
    };
    if (!_forge.armorType) _forge.armorType = armorTypes[0] || '';
  } catch { _forgeData = { formats: [], skills: [], shop: [], armorTypes: ['Légère', 'Intermédiaire', 'Lourde'] }; }
  finally { _forgeLoading = false; if (_forgeOpen) _renderForge(); }
}

// Toutes les familles d'armes (bouclier et main libre INCLUS : mappés à part).
function _forgeFamilies() { return (_forgeData?.formats || []).filter(f => f?.label); }
function _forgeFamily() { return _forgeFamilies().find(f => f.id === _forge.familyId) || null; }

// Catégorie-matériau (bucket) déduite selon le genre + nature (+ portée).
// Cas particuliers d'armes : Bouclier → armure lourde (résistants) ;
// Main libre (gants/poings) → armes distance (souples).
function _forgeCategory() {
  if (_forge.kind === 'armure') return craftCategoryFor({ kind: 'armure', armorType: _forge.armorType });
  if (_forge.kind === 'bijou')  return craftCategoryFor({ kind: 'bijou', bijouSlot: _forge.bijouSlot });
  const fam = _forgeFamily(); if (!fam) return null;
  if (/bouclier/i.test(fam.label))       return 'armureLourde';
  if (/main\s*libre/i.test(fam.label))   return 'armeDist';
  const def = normalizeWeaponDefaults(fam);
  const m = String(def.portee || '').replace(',', '.').match(/(\d+(?:\.\d+)?)\s*m/i);
  const ranged = !!m && parseFloat(m[1]) > 1.5;
  return craftCategoryFor({ kind: 'arme', nature: _forge.nature, ranged });
}

// Slot de fragment pour le pool de traits (arme / Tête-Torse-Pieds / Anneau-Amulette).
function _forgeFragSlot() {
  if (_forge.kind === 'armure') return _forge.armorSlot;
  if (_forge.kind === 'bijou')  return _forge.bijouSlot;
  return 'arme';
}

function _forgeCompetence(c) {
  const cat = _forgeCategory();
  const cfg = getCraftSettings();
  const disc = cat && cfg.categorieDiscipline?.[cat];
  const compName = disc && cfg.disciplineCompetence?.[disc];
  if (!compName) return { bonus: 0, label: disc ? `${disc} — compétence non reliée` : '', disc };
  const skill = (_forgeData?.skills || []).find(s => s.name === compName);
  const statFull = _FORGE_STAT[skill?.stat] || 'intelligence';
  const bonus = getMod(c, statFull);
  return { bonus, label: `${compName} (${skill?.stat || '—'}) ${bonus >= 0 ? '+' + bonus : bonus}`, disc };
}

// Pool de traits proposé au craft.
//  - Palier 1★ : LIBRE — traits des objets boutique du même slot & rareté 1.
//  - Paliers 2★/3★ : VERROUILLÉ — uniquement les traits DÉBLOQUÉS (fragments
//    possédés pour ce slot, obtenus en recyclant du loot). C'est ça qui donne au
//    craft sa longévité : loot → recyclage → fragments → re-craft.
function _forgeTraitPool() {
  const slot = _forgeFragSlot();
  if (_forge.tier >= 2) {
    const c = VS.characters[_forgeCtx?.charId];
    const frags = c?.traitFragments?.[slot] || {};
    return Object.keys(frags).filter(t => (parseInt(frags[t]) || 0) > 0).sort((a, b) => a.localeCompare(b, 'fr'));
  }
  const match = (it) => {
    if ((parseInt(it?.rarete) || 0) !== 1) return false;
    if (_forge.kind === 'arme')   return (it.template || '').toLowerCase() === 'arme' || /arme|baguette|bouclier|main\s*libre/i.test(it.format || '');
    if (_forge.kind === 'armure') return it.slotArmure === slot;
    return it.slotBijou === slot;
  };
  const names = new Set();
  for (const it of (_forgeData?.shop || [])) {
    if (match(it)) recyclableTraits(it).forEach(t => { if (t) names.add(String(t)); });
  }
  return [...names].sort((a, b) => a.localeCompare(b, 'fr'));
}

function _forgeRequirements() {
  const cat = _forgeCategory(); if (!cat) return [];
  return craftRecipeMaterials(cat, _forge.tier, getCraftSettings());
}
function _forgeMatRows(c) {
  return _forgeRequirements().map(r => {
    const name = (_forgeData?.shop || []).find(it => it.id === r.itemId)?.nom || r.itemId;
    const have = countInventoryItem(c.inventaire, r.itemId);
    return { itemId: r.itemId, name, need: r.quantite, have, ok: have >= r.quantite };
  });
}

// Socle de stats de l'objet produit. Armes : défauts du type (weapon_formats).
// Armures/bijoux : objet boutique représentatif de la catégorie × rareté (champs
// de la boutique), slot imposé par le choix joueur.
function _forgeBase() {
  const tier = _forge.tier, shop = _forgeData?.shop || [];
  if (_forge.kind === 'arme') {
    const fam = _forgeFamily(); if (!fam) return null;
    return { ...normalizeWeaponDefaults(fam), typeArme: fam.label, sousType: fam.label, format: fam.label, template: 'arme' };
  }
  if (_forge.kind === 'armure') {
    const rep = shop.find(it => it.slotArmure && _norm(it.typeArmure || '') === _norm(_forge.armorType) && (parseInt(it.rarete) || 0) === tier)
             || shop.find(it => it.slotArmure && _norm(it.typeArmure || '') === _norm(_forge.armorType));
    return { ...(rep || {}), typeArmure: _forge.armorType, slotArmure: _forge.armorSlot, template: 'armure' };
  }
  const rep = shop.find(it => it.slotBijou === _forge.bijouSlot && (parseInt(it.rarete) || 0) === tier)
           || shop.find(it => it.slotBijou === _forge.bijouSlot);
  return { ...(rep || {}), slotBijou: _forge.bijouSlot, template: 'bijou' };
}

// Résumé lisible du socle (pour l'aperçu).
function _forgeBaseSummary(base) {
  if (!base) return '';
  if (_forge.kind === 'arme') return [base.degats && `⚔️ ${base.degats}`, base.portee && `🎯 ${base.portee}`, base.mains].filter(Boolean).map(_esc).join(' · ');
  if (_forge.kind === 'armure') return [base.slotArmure, base.typeArmure, (base.ca || base.caBonus) && `🛡️ CA +${(parseInt(base.ca) || 0) + (parseInt(base.caBonus) || 0)}`].filter(Boolean).map(_esc).join(' · ');
  return _esc(base.slotBijou || '');
}

function _openForgeModal(charId, uid) {
  _forge = { kind:'arme', familyId:'', nature:'physique', armorType:'', armorSlot:'Torse', bijouSlot:'Anneau', tier:1, traitName:'', name:'' };
  _forgeResult = null;
  _forgeOpen = true;
  _forgeCtx = { charId, uid };
  if (!_forgeData) _forgeEnsureData();
  else if (!_forge.armorType) _forge.armorType = _forgeData.armorTypes?.[0] || '';
  _renderForge();
}

function _renderForge() {
  if (!_forgeOpen) return;
  const { charId } = _forgeCtx || {};
  const c = VS.characters[charId]; if (!c) { _forgeOpen = false; return; }
  if (!_forgeData) { openModal('🔨 Forger un équipement', loadingHtml('Chargement du forgeron…', { compact: true })); return; }
  const maxCraftTier = Math.max(1, Math.min(3, parseInt(getCraftSettings().maxTier, 10) || 3));
  if (_forge.tier > maxCraftTier) _forge.tier = maxCraftTier;

  const cat = _forgeCategory();
  const base = _forgeBase();
  const matRows = _forgeMatRows(c);
  const matsOk = matRows.length > 0 && matRows.every(m => m.ok);
  const traitPool = _forgeTraitPool();
  const comp = _forgeCompetence(c);
  const dd = craftDD(_forge.tier) || '—';
  const typeChosen = _forge.kind === 'arme' ? !!_forgeFamily() : true;
  const canForge = typeChosen && !!_forge.traitName && matsOk;

  const opt = (v, cur, lbl) => `<option value="${_esc(v)}" ${v === cur ? 'selected' : ''}>${_esc(lbl)}</option>`;
  const kindSeg = `<label class="vtt-forge-row"><span>Objet</span><select id="forge-kind">
      ${opt('arme', _forge.kind, '⚔️ Arme')}${opt('armure', _forge.kind, '🛡️ Armure')}${opt('bijou', _forge.kind, '💍 Bijou')}
    </select></label>`;

  let specific = '';
  if (_forge.kind === 'arme') {
    specific = `<label class="vtt-forge-row"><span>Type d'arme</span><select id="forge-family">
        <option value="">— type d'arme —</option>
        ${_forgeFamilies().map(f => opt(f.id, _forge.familyId, f.label)).join('')}
      </select></label>
      <label class="vtt-forge-row"><span>Nature</span><select id="forge-nature">
        ${opt('physique', _forge.nature, 'Physique')}${opt('magique', _forge.nature, 'Magique')}
      </select></label>`;
  } else if (_forge.kind === 'armure') {
    specific = `<label class="vtt-forge-row"><span>Type d'armure</span><select id="forge-armorType">
        ${(_forgeData.armorTypes || []).map(t => opt(t, _forge.armorType, t)).join('')}
      </select></label>
      <label class="vtt-forge-row"><span>Emplacement</span><select id="forge-armorSlot">
        ${_FORGE_ARMOR_SLOTS.map(s => opt(s, _forge.armorSlot, s)).join('')}
      </select></label>`;
  } else {
    specific = `<label class="vtt-forge-row"><span>Bijou</span><select id="forge-bijouSlot">
        ${_FORGE_BIJOU_SLOTS.map(s => opt(s, _forge.bijouSlot, s)).join('')}
      </select></label>`;
  }

  const traitEmpty = _forge.tier >= 2 ? '🔒 aucun trait débloqué — recycle du loot de ce slot' : 'aucun trait à ce palier';
  const traitOpts = traitPool.length
    ? `<option value="">— choisir —</option>` + traitPool.map(t => opt(t, _forge.traitName, t)).join('')
    : `<option value="">${traitEmpty}</option>`;
  const traitLock = _forge.tier >= 2 ? `<div class="vtt-forge-meta">🔒 Palier ${'★'.repeat(_forge.tier)} : seuls les traits <b>débloqués</b> (recyclage/loot) sont disponibles.</div>` : '';
  const matHtml = matRows.length
    ? matRows.map(m => `<span class="vtt-ms-craft-ingr">${_esc(m.name)}<b class="${m.ok ? 'ok' : 'ko'}">${m.have}/${m.need}</b></span>`).join('')
    : `<span class="vtt-forge-warn">Aucun matériau lié pour « ${cat || '?'} » ${_rareteLabel(_forge.tier)} — à définir dans Artisanat › Fabriquer.</span>`;
  const baseSum = _forgeBaseSummary(base);

  openModal('🔨 Forger un équipement', `
    <div class="vtt-forge">
      <p class="vtt-forge-hint">⚠️ Les matériaux sont <b>consommés même en cas d'échec</b>.</p>
      ${kindSeg}
      ${specific}
      <label class="vtt-forge-row"><span>Palier</span><select id="forge-tier">
        ${[1, 2, 3].filter(t => t <= maxCraftTier).map(t => opt(String(t), String(_forge.tier), `${'★'.repeat(t)} — ${_rareteLabel(t) || t}`)).join('')}
      </select></label>
      ${cat ? `<div class="vtt-forge-meta">Catégorie : <b>${cat}</b> · Discipline : <b>${comp.disc || '—'}</b> · Jet : d20 + ${_esc(comp.label || '—')} vs DD <b>${dd}</b></div>` : ''}
      ${baseSum ? `<div class="vtt-forge-base">Base : ${baseSum}</div>` : ''}
      <div class="vtt-forge-mats"><span class="vtt-forge-lbl">Matériaux requis</span><div class="vtt-ms-craft-ingrs">${matHtml}</div></div>
      ${traitLock}
      <label class="vtt-forge-row"><span>Trait</span><select id="forge-trait">${traitOpts}</select></label>
      <label class="vtt-forge-row"><span>Nom</span><input id="forge-name" type="text" maxlength="40" placeholder="Nom de ton objet" value="${_esc(_forge.name)}"></label>
      ${_forgeResult ? `<div class="vtt-ms-craft-res ${_forgeResult.success ? 'win' : 'lose'}">${_esc(_forgeResult.txt)}</div>` : ''}
      <div class="vtt-forge-ft">
        <button type="button" class="vtt-ms-craft-btn${canForge ? ' pri' : ''}" id="forge-run" ${canForge ? '' : 'disabled'} title="${canForge ? 'Lancer le jet d\'Artisanat' : 'Choisis type, matériaux et trait'}">🔨 Forger</button>
      </div>
    </div>`, { subtitle: 'Craft génératif', accent: '#e8b84b' });

  _bindForge();
}

// Liaison manuelle des contrôles (le dispatcher VTT est au clic, pas au change).
function _bindForge() {
  const set = (id, key, cast) => {
    const el = document.getElementById(id); if (!el) return;
    el.onchange = () => { _forge[key] = cast ? cast(el.value) : el.value; _renderForge(); };
  };
  set('forge-kind', 'kind');
  set('forge-family', 'familyId');
  set('forge-nature', 'nature');
  set('forge-armorType', 'armorType');
  set('forge-armorSlot', 'armorSlot');
  set('forge-bijouSlot', 'bijouSlot');
  set('forge-tier', 'tier', v => Math.max(1, Math.min(3, parseInt(v, 10) || 1)));
  set('forge-trait', 'traitName');
  const nameEl = document.getElementById('forge-name');
  if (nameEl) nameEl.oninput = () => { _forge.name = nameEl.value; };   // pas de re-render : garde le focus
  const run = document.getElementById('forge-run');
  if (run) run.onclick = () => _forgeRun();
}

// Forge RÉELLE : jet d'Artisanat → consomme les matériaux (succès OU échec),
// ajoute l'objet si réussi, rend les matériaux selon le % de remboursement en
// cas d'échec. Mirrore le chemin inventaire éprouvé de _vttMsCraft + log table.
let _forgeBusy = false;
async function _forgeRun() {
  if (_forgeBusy) return;
  const { charId, uid } = _forgeCtx || {};
  if (!_msCanEdit(uid)) return;
  const c = VS.characters[charId]; if (!c) return;
  const maxCraftTier = Math.max(1, Math.min(3, parseInt(getCraftSettings().maxTier, 10) || 3));
  if (_forge.tier > maxCraftTier) { showNotif(`La fabrication est limitée à ${'★'.repeat(maxCraftTier)}. Utilise la reforge pour aller plus loin.`, 'error'); return; }
  const base = _forgeBase(); if (!base) { showNotif('Choisis un type.', 'info'); return; }
  const nameEl = document.getElementById('forge-name'); if (nameEl) _forge.name = nameEl.value;
  if (!_forge.traitName) { showNotif('Choisis un trait.', 'info'); return; }
  const requirements = _forgeRequirements();
  if (!requirements.length) { showNotif('Aucun matériau lié pour cette catégorie/palier (Artisanat › Fabriquer).', 'error'); return; }

  // 1) Entrées à consommer, par itemId (convention 1 entrée = 1 unité).
  const oldInv = [...(c.inventaire || [])];
  const removedSet = new Set();
  const removedByReq = [];
  for (const req of requirements) {
    let left = req.quantite; const removed = [];
    for (let i = 0; i < oldInv.length && left > 0; i++) {
      if (!removedSet.has(i) && oldInv[i]?.itemId === req.itemId) { removedSet.add(i); removed.push(oldInv[i]); left--; }
    }
    if (left > 0) { showNotif('Matériaux insuffisants.', 'error'); return; }
    removedByReq.push({ req, removed });
  }

  // 2) Jet (compétence de discipline) via le moteur.
  const comp = _forgeCompetence(c);
  const context = statsRollContext();
  const d20 = Math.floor(Math.random() * 20) + 1;
  const res = resolveCraftAttempt({
    inventory: c.inventaire || [], requirements,
    d20, competenceBonus: comp.bonus, tier: _forge.tier, config: getCraftSettings(),
    base, trait: { nom: _forge.traitName },
    name: _forge.name, nature: _forge.kind === 'arme' ? _forge.nature : '', rarete: _forge.tier,
    author: STATE.user?.uid || '',
  });
  if (!res.ok) { showNotif('Matériaux insuffisants.', 'error'); return; }
  const dd = craftDD(_forge.tier);

  // 3) Nouvel inventaire : retire les matériaux, ajoute l'objet (succès) ou rend
  //    les remboursements (échec).
  const actor = { actorUid: STATE.user?.uid || '', actorName: STATE.profile?.pseudo || STATE.user?.pseudo || c.nom || '' };
  const removedIdx = [...removedSet];
  const newInv = oldInv.filter((_, i) => !removedSet.has(i));
  const hist = [];
  for (const { req, removed } of removedByReq) {
    hist.push(makeInventoryHistoryEntry('consume', removed[0] || { itemId: req.itemId, nom: req.itemId }, req.quantite, { ...actor, source: 'Forge VTT', note: _forge.name || '' }));
  }
  let produced = null, totalRendu = 0;
  if (res.success) {
    produced = res.item; newInv.push(produced);
    hist.push(makeInventoryHistoryEntry('add', produced, 1, { ...actor, source: 'Forge VTT', note: _forge.name || '' }));
  } else {
    for (const { req, removed } of removedByReq) {
      const rendu = (res.refunds || []).find(x => x.itemId === req.itemId)?.rendu || 0;
      for (let k = 0; k < rendu; k++) newInv.push({ ...(removed[0] || { itemId: req.itemId }) });
      if (rendu > 0) { totalRendu += rendu; hist.push(makeInventoryHistoryEntry('add', removed[0] || { itemId: req.itemId }, rendu, { ...actor, source: 'Forge VTT · remboursement', note: _forge.name || '' })); }
    }
  }
  const historyPatch = inventoryHistoryPayload(c, hist);

  // 4) Resync équipement (indices retirés) + écriture unique.
  _forgeBusy = true;

  const sync = syncEquipmentAfterInventoryMutation(c, removedIdx);
  try {
    await updateDoc(_chrRef(charId), { inventaire: newInv, equipement: sync.equipement, statsBonus: sync.statsBonus, ...historyPatch });
    c.inventaire = newInv;
    c.equipement = sync.equipement; c.statsBonus = sync.statsBonus; c.inventoryHistory = historyPatch.inventoryHistory;
  } catch (e) {
    console.error('[vtt] forge', e);
    showNotif('Erreur sauvegarde', 'error'); return;
  } finally {
    _forgeBusy = false;
  }

  await _msRecordCraft(c, charId, context, comp.disc ? `Forge · ${comp.disc}` : 'Forge', {
    recipeName:produced?.nom || _forge.name || 'Forge',
    mod:comp.bonus, d20, total:res.roll.total, dd, passed:res.success,
  });

  const perte = totalRendu > 0 ? 'matériaux en partie récupérés' : 'matériaux perdus';
  _forgeResult = res.success
    ? { success: true,  txt: `✅ d20[${d20}] +${comp.bonus} = ${res.roll.total} ≥ DD ${dd} → « ${produced.nom} » forgé et ajouté au sac !` }
    : { success: false, txt: `❌ d20[${d20}] +${comp.bonus} = ${res.roll.total} < DD ${dd} → échec, ${perte}.` };
  showNotif(res.success ? `🔨 « ${produced.nom} » forgé !` : '🔨 Échec — matériaux perdus', res.success ? 'success' : 'error');
  if (VS.miniUid) _renderMiniSheet(VS.miniUid);   // rafraîchit le sac en fond
  _renderForge();
}

function _vttForgeOpen(charId, uid) { if (!_msCanEdit(uid)) return; _openForgeModal(charId, uid); }

// ── Onglet Notes (modèle notesList partagé avec la vraie fiche) ──────────
// Carnet (refonte) : + note ouvre directement, titre éditable sur place,
// textarea AUTOSAVE (débounce, sans re-render pendant la frappe).
function _msTabNotes(c, uid, canEdit) {
  // Un re-rendu pendant la frappe (PV du perso modifiés…) réaffiche le brouillon
  // en attente plutôt que la dernière version enregistrée.
  const notes = (c?.notesList || []).map((note, i) => {
    const draft = _msNoteDrafts.get(`${c.id}|${i}`);
    return draft ? { ...note, titre: draft.titre, contenu: draft.contenu } : note;
  });
  let html = `<div class="vtt-ms-notes"><div class="vtt-ms-notes-head"><span><b>Notes personnelles</b><small>${notes.length}</small></span>${canEdit ? `<button type="button" class="vtt-ms-note-add" data-vtt-fn="_vttMsAddNote" data-vtt-args="${c.id}|${uid}">${_msIco('plus')} Nouvelle</button>` : ''}</div>`;
  if (notes.length > 1 || _msNoteQuery) {
    html += `<label class="vtt-ms-fsearch">${_msIco('search')}<input type="search" class="vtt-ms-fsearch-input" id="vtt-ms-search-notes" aria-label="Rechercher dans les notes" value="${_esc(_msNoteQuery)}" placeholder="Titre, contenu, catégorie…"></label>`;
  }
  if (!notes.length) return html + `<div class="vtt-ms-empty"><b>Aucune note</b><span>Garde ici ce que tu ne veux pas oublier.</span></div></div>`;
  notes.forEach((note, i) => {
    const open = _msOpenNote === i;
    const preview = _msNoteText(note.contenu).split('\n')[0] || '';
    const tag = note.tag || note.categorie || note.category || 'Notes';
    if (!open) {
      html += `<button type="button" class="vtt-ms-note-card" data-vtt-fn="_vttMsToggleNote" data-vtt-args="${i}" aria-expanded="false">
        <span class="vtt-ms-note-main"><b>${_esc(note.titre || 'Sans titre')}</b><small>${_esc(preview || 'Note vide')}</small></span>
        <span class="vtt-ms-note-meta"><i>${_esc(tag)}</i><small class="vtt-ms-note-date">${_esc(note.date || '')}</small></span>
      </button>`;
      return;
    }
    html += `<div class="vtt-ms-note-card open">
      ${canEdit
        ? `<input class="vtt-ms-note-title-inp" id="vtt-ms-nt-t-${i}" data-note-idx="${i}" value="${_esc(note.titre || '')}" placeholder="Titre" maxlength="80" aria-label="Titre de la note">
          <textarea class="vtt-ms-note-area" id="vtt-ms-nt-x-${i}" data-note-idx="${i}" rows="5" placeholder="Écris ici…" aria-label="Contenu de la note">${_esc(_msNoteText(note.contenu))}</textarea>
          <div class="vtt-ms-note-ft"><span class="vtt-ms-note-status" id="vtt-ms-nt-s-${i}">Enregistrement automatique</span><button type="button" class="vtt-ms-note-del" data-vtt-fn="_vttMsDeleteNote" data-vtt-args="${c.id}|${uid}|${i}" title="Supprimer la note">${_msIco('trash')} Supprimer</button><button type="button" class="vtt-ms-note-close" data-vtt-fn="_vttMsToggleNote" data-vtt-args="${i}">Fermer</button></div>`
        : `<b class="vtt-ms-note-title-ro">${_esc(note.titre || 'Sans titre')}</b><p class="vtt-ms-note-content">${_esc(_msNoteText(note.contenu)) || '—'}</p><div class="vtt-ms-note-ft"><span></span><button type="button" class="vtt-ms-note-close" data-vtt-fn="_vttMsToggleNote" data-vtt-args="${i}">Fermer</button></div>`}
    </div>`;
  });
  return html + '<div class="vtt-ms-empty" id="vtt-ms-note-none" style="display:none">Aucune note trouvée.</div></div>';
}

// Autosave du Carnet — lie le titre + le textarea de la note ouverte, écrit sans
// re-render (focus/caret préservés). Appelé après le rendu.
// Quota : chaque écriture renvoie la fiche entière (gros doc) à tous les clients
// du VTT → 1,5 s de pause (au lieu de 600 ms), et enregistrement immédiat quand
// le champ perd le focus. Le texte est capturé À LA FRAPPE (brouillon) : fermer
// ou re-rendre la mini-fiche avant l'échéance ne fait plus perdre la saisie.
const _MS_NOTE_SAVE_MS = 1500;
const _msNoteTimers = {};
const _msNoteDrafts = new Map();   // `${charId}|${idx}` → { charId, uid, idx, titre, contenu }
function _bindMiniNotes(charId, uid) {
  const search = document.getElementById('vtt-ms-search-notes');
  if (search) {
    const rows = Array.from(search.closest('.vtt-ms-notes').querySelectorAll('.vtt-ms-note-card'), (el, i) => {
      const note = VS.characters[charId]?.notesList?.[i];
      return { el, text:_norm(el.textContent + ' ' + _msNoteText(note?.contenu)) };
    });
    const filter = () => {
      _msNoteQuery = search.value;
      const q = _norm(_msNoteQuery.trim());
      let found = false;
      for (const { el, text } of rows) {
        const match = !q || text.includes(q) || el.classList.contains('open');
        el.style.display = match ? '' : 'none';
        if (match) found = true;
      }
      document.getElementById('vtt-ms-note-none').style.display = found ? 'none' : '';
    };
    search.addEventListener('input', filter);
    filter();
  }
  const idx = _msOpenNote; if (idx === null || idx === undefined) return;
  const t = document.getElementById(`vtt-ms-nt-t-${idx}`);
  const x = document.getElementById(`vtt-ms-nt-x-${idx}`);
  const key = `${charId}|${idx}`;
  const initialText = x?.value;
  const initialContent = VS.characters[charId]?.notesList?.[idx]?.contenu;
  const onInput = () => {
    const s = document.getElementById(`vtt-ms-nt-s-${idx}`);
    if (s) { s.textContent = 'Enregistrement…'; s.classList.remove('saved'); }
    const note = VS.characters[charId]?.notesList?.[idx] || {};
    _msNoteDrafts.set(key, {
      charId, uid, idx,
      titre: t ? t.value : (note.titre || ''),
      // Renommer une note ne doit pas aplatir le texte enrichi de la grande fiche.
      contenu: x && x.value !== initialText ? x.value : (initialContent || ''),
    });
    clearTimeout(_msNoteTimers[key]);
    _msNoteTimers[key] = setTimeout(() => _msNoteAutosave(key), _MS_NOTE_SAVE_MS);
  };
  const onBlur = () => { if (_msNoteDrafts.has(key)) void _msNoteAutosave(key); };
  if (t) { t.oninput = () => onInput(t); t.onblur = onBlur; }
  if (x) { x.oninput = () => onInput(x); x.onblur = onBlur; }
}
async function _msNoteAutosave(key) {
  clearTimeout(_msNoteTimers[key]); delete _msNoteTimers[key];
  const draft = _msNoteDrafts.get(key); if (!draft) return;
  _msNoteDrafts.delete(key);
  const { charId, uid, idx } = draft;
  if (!_msCanEdit(uid)) return;
  const c = VS.characters[charId]; if (!c) return;
  const notes = [...(c.notesList || [])];
  if (!notes[idx]) return;
  notes[idx] = { ...notes[idx], titre: draft.titre.trim() || 'Sans titre', contenu: draft.contenu };
  c.notesList = notes;   // reflet local, PAS de re-render → frappe non interrompue
  const ok = await updateDoc(_chrRef(charId), { notesList: notes }).then(() => true).catch(() => false);
  const s = document.getElementById(`vtt-ms-nt-s-${idx}`);
  if (s && !_msNoteDrafts.has(key)) { s.textContent = ok ? 'Enregistré' : 'Non enregistré'; s.classList.toggle('saved', ok); }
}
// Enregistre tout brouillon en attente (avant ajout/suppression/repli d'une note,
// dont les index changent, et à la sortie du VTT avant le vidage des caches).
function _msFlushNoteDrafts() {
  return Promise.all([..._msNoteDrafts.keys()].map(_msNoteAutosave));
}

// Texte affiché dans le textarea : si la note vient de l'éditeur riche de la vraie
// fiche (HTML), on la convertit en texte lisible pour ne pas montrer de balises.
function _msNoteText(contenu) {
  if (!contenu || typeof contenu !== 'string') return '';
  if (!/<[a-z][\s\S]*>/i.test(contenu)) return contenu; // déjà du texte brut
  const tmp = document.createElement('template');
  tmp.innerHTML = contenu.replace(/<\/(p|div|li)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n');
  return (tmp.content.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
}

async function _vttMsAddNote(charId, uid) {
  if (!_msCanEdit(uid)) return;
  void _msFlushNoteDrafts();
  const c = VS.characters[charId]; if (!c) return;
  const notes = [...(c.notesList || [])];
  notes.push({ titre: '', contenu: '', date: new Date().toLocaleDateString('fr-FR') });
  const newIdx = notes.length - 1;
  _msOpenNote = newIdx;
  _msNoteQuery = '';
  c.notesList = notes;                 // reflet local → note ouverte tout de suite
  if (VS.miniUid) _renderMiniSheet(VS.miniUid);
  setTimeout(() => document.getElementById(`vtt-ms-nt-t-${newIdx}`)?.focus(), 30);
  await updateDoc(_chrRef(charId), { notesList: notes }).catch(() => showNotif('Erreur sauvegarde', 'error'));
}

function _vttMsToggleNote(idx) {
  idx = parseInt(idx);
  void _msFlushNoteDrafts();
  _msOpenNote = _msOpenNote === idx ? null : idx;
  if (VS.miniUid) _renderMiniSheet(VS.miniUid);
}

// Suppression sans confirmation + toast « Annuler » (comme le Sac / la Bourse).
async function _vttMsDeleteNote(charId, uid, idx) {
  if (!_msCanEdit(uid)) return;
  idx = parseInt(idx);
  void _msFlushNoteDrafts();
  const c = VS.characters[charId]; if (!c) return;
  const prev = [...(c.notesList || [])];
  if (!prev[idx]) return;
  const prevOpen = _msOpenNote;
  const notes = [...prev];
  notes.splice(idx, 1);
  if (_msOpenNote === idx) _msOpenNote = null;
  else if (_msOpenNote > idx) _msOpenNote--;
  c.notesList = notes;
  if (VS.miniUid) _renderMiniSheet(VS.miniUid);
  if (!await updateDoc(_chrRef(charId), { notesList: notes }).then(() => true).catch(() => false)) {
    c.notesList = prev; _msOpenNote = prevOpen;
    if (VS.miniUid) _renderMiniSheet(VS.miniUid);
    showNotif('Suppression impossible', 'error');
    return;
  }
  showNotif('Note supprimée', 'info', { action: { label: 'Annuler', onClick: () => {
    const cc = VS.characters[charId]; if (!cc) return;
    cc.notesList = prev; _msOpenNote = prevOpen;
    if (VS.miniUid) _renderMiniSheet(VS.miniUid);
    updateDoc(_chrRef(charId), { notesList: prev }).catch(() => showNotif('Restauration impossible', 'error'));
  } } });
}

// ─── Rendu principal ─────────────────────────────────────────────

// Défilement propre à chaque section. Un changement de personnage recrée
// le contexte pour ne pas appliquer à la fiche suivante une ligne déjà ouverte.
const _msScroll = new Map();
function _renderMiniSheet(uid) {
  try { return _renderMiniSheetImpl(uid); }
  catch (e) { _vttPanelError('Mini-fiche', e, 'vtt-mini-panel'); }
}
function _renderMiniSheetImpl(uid) {
  const panel = document.getElementById('vtt-mini-panel');
  if (!panel) return;

  if (!uid) { _miniRosterUid = null; panel.classList.remove('open', 'closing'); panel.innerHTML = ''; return; }
  const ownerName = (id, character) => VS.presence[id]?.pseudo
    || STATE.adventure?.memberProfiles?.[id]?.pseudo || character?.ownerPseudo
    || (id === STATE.user?.uid ? (STATE.profile?.pseudo || STATE.user?.displayName) : '');

  // Favori en tête → sélection d'office du perso favori si aucun choix explicite.
  const rosterUid = _miniRosterUid || (STATE.isAdmin ? uid : (STATE.user?.uid || uid));
  const chars = _msAvailableCharacters(rosterUid);
  if (!chars.length) {
    panel.classList.add('open');
    panel.innerHTML = `<div class="vtt-ms-empty">Aucun personnage lié pour ${_esc(ownerName(uid) || 'ce joueur')}.</div>`;
    return;
  }

  const validId = chars.find(c => c.id === VS.miniCharId) ? VS.miniCharId : chars[0].id;
  VS.miniCharId = validId;
  const c = chars.find(c => c.id === validId);
  // Le contexte suit toujours le propriétaire réel du personnage sélectionné.
  // Les contrôleurs délégués gardent leurs droits via `_msCanEdit`.
  uid = c?.uid || uid;
  VS.miniUid = uid;
  const playerLabel = ownerName(uid, c);
  // Sécurité (défense en profondeur) : ne jamais rendre la fiche d'un tiers, même
  // si l'ouverture est déclenchée par ailleurs. Seuls MJ / propriétaire / contrôleur
  // réel (délégation sur CE personnage) sont autorisés.
  if (!_msCanView(uid, c?.id)) {
    VS.miniUid = null; VS.miniCharId = null;
    panel.classList.remove('open'); panel.innerHTML = '';
    _syncMiniSheetLaunchers();
    return;
  }
  const canEdit = _msCanEdit(uid, c?.id);

  const img      = characterPortraitSrc(c) || null;
  const init     = (c?.nom || '?')[0].toUpperCase();

  // Migration des anciennes clés d'onglet vers la mini-fiche v2.
  if (_miniTab === 'equip') _miniTab = 'combat';
  else if (_miniTab === 'inv' || _miniTab === 'craft' || _miniTab === 'compte') {
    _msSac = _miniTab === 'craft' ? 'craft' : 'obj';
    _miniTab = 'sac';
  }
  if (_miniTab === 'notes') _miniTab = 'journal';

  const niv = parseInt(c?.niveau) || 1;
  const up  = _msXpUp(c);
  const tabs = [['combat','Combat'],['capa','Capacités']];
  if (c?.deck_sorts?.length) tabs.push(['sorts','Sorts']);
  tabs.push(['sac','Sac'],['journal','Journal']);
  if (!tabs.some(([key]) => key === _miniTab)) _miniTab = 'combat';
  const tabBarHtml = `<nav class="vtt-ms-tabbar" role="tablist" aria-label="Sections de la fiche">${tabs.map(([k, label]) =>
    `<button type="button" class="vtt-ms-tab${_miniTab === k ? ' active' : ''}" data-vtt-fn="_vttMsTab" data-vtt-args="${k}" role="tab" aria-selected="${_miniTab === k}" aria-controls="vtt-ms-current">${label}</button>`).join('')}</nav>`;
  const previous = panel.querySelector('.vtt-ms-tab-content');
  const openItem = panel.dataset.character === c.id && previous?.querySelector('.vtt-ms-it[open]')?.dataset.ref;
  if (panel.dataset.character !== c.id) {
    _msOpenCap = _msOpenSpell = _msOpenNote = _msCraftConfirm = _msPop = null;
    _msScroll.clear();
    _msNoteQuery = '';
    _msSortKind = '';
    panel.dataset.character = c.id;
  } else if (previous) _msScroll.set(previous.dataset.view, previous.scrollTop);
  const view = _miniTab === 'sac' ? _msSac : _miniTab;

  const tabHtml =
      _miniTab === 'sorts' ? _msTabSorts(c, uid, canEdit)
    : _miniTab === 'capa'  ? _msTabCapacites(c)
    : _miniTab === 'sac'   ? _msTabSac(c, uid, canEdit)
    : _miniTab === 'journal' ? _msTabNotes(c, uid, canEdit)
    :                        _msTabCombat(c, uid, canEdit);

  const roBanner = !canEdit ? `<div class="vtt-ms-ro">${_msIco('lock')}<span>Lecture seule · fiche partagée</span></div>` : '';
  const identityText = [c?.classe, c?.race].filter(Boolean).map(_esc).join(' · ');
  const titleText = c?.titreActuel || c?.titre || '';

  // Préserve le défilement + le focus/caret (recherches, notes, bourse).
  const ae = document.activeElement, fid = ae && panel.contains(ae) ? ae.id : null;
  const draft = fid === 'vtt-ms-edit-progress' && ae.dataset.character === c.id ? ae : null;
  const draftInPop = !!draft?.closest('#vtt-ms-pop');
  if (draft) draft.dataset.restoring = '1';
  const caret = fid && typeof ae.selectionStart === 'number' ? ae.selectionStart : null;
  const end = caret != null ? ae.selectionEnd : null;
  const contentScroll = _msScroll.get(view) || 0;

  const xp = parseInt(c?.exp) || 0;
  const xpMax = calcPalier(niv);
  const aura = c?.auraColor || c?.couleurAura || c?.aura || '#7b87f5';
  panel.classList.add('open');
  panel.classList.remove('closing');
  panel.style.setProperty('--aura', aura);
  panel.innerHTML = `
    <div class="vtt-ms-resize" role="separator" aria-orientation="vertical" tabindex="0" title="Glisser pour redimensionner la mini-fiche" aria-label="Redimensionner la mini-fiche"></div>
    <div class="vtt-ms-header">
      <div class="vtt-ms-portrait${up ? ' up' : ''}">
        <button type="button" class="vtt-ms-open-progress" data-vtt-fn="_vttMsPop" data-vtt-args="xp|xp" data-pid="xp" aria-label="Progression : ${xp} sur ${xpMax} XP" title="Gérer la progression">
          ${_msRingHtml(c)}
          ${img ? `<img class="vtt-ms-avatar" src="${_esc(img)}" alt="">` : `<div class="vtt-ms-avatar-init">${init}</div>`}
        </button>
        <span class="vtt-ms-niv">${_msProgressValue(c,'niveau',canEdit)}</span>
      </div>
      <div class="vtt-ms-info">
        <button type="button" class="vtt-ms-pick-name" data-vtt-fn="_vttMsPop" data-vtt-args="char|char" data-pid="char" title="Changer de personnage" aria-expanded="${_msPop?.v === 'char'}"><b>${_esc(c?.nom || 'Personnage')}</b><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg></button>
        ${(identityText || titleText) ? `<div class="vtt-ms-sub">${identityText}${identityText && titleText ? ' · ' : ''}${titleText ? `<i>${_esc(titleText)}</i>` : ''}</div>` : ''}
        <div class="vtt-ms-xp-summary"><b>${_msProgressValue(c,'exp',canEdit)}</b><span>/ ${xpMax.toLocaleString('fr-FR')} XP${(STATE.isAdmin || uid !== STATE.user?.uid) && playerLabel ? ` · ${_esc(playerLabel)}` : ''}</span></div>
      </div>
      <div class="vtt-ms-head-actions">
        <button type="button" class="vtt-ms-full" data-vtt-fn="_vttOpenSource" data-vtt-args="char|${c.id}|${_miniTab === 'sac' ? (_msSac === 'gold' ? 'compte' : 'inv') : _miniTab === 'capa' ? 'capacites' : _miniTab}" title="Ouvrir la fiche complète" aria-label="Ouvrir la fiche complète">${_msIco('out')}</button>
        <button type="button" class="vtt-ms-close" data-vtt-fn="_vttToggleMiniSheet" data-vtt-args="${uid}|${c.id}" title="Fermer · C" aria-label="Fermer la mini-fiche">${_msIco('x')}</button>
      </div>
    </div>
    ${roBanner}
    ${tabBarHtml}
    <div class="vtt-ms-tab-content" data-view="${view}" role="tabpanel" id="vtt-ms-current">
      ${['combat','capa'].includes(_miniTab) ? _msStatsFixedHtml(c) : ''}${tabHtml}
    </div>
    ${_msPopHtml(c, uid)}`;

  hydrateSheetArt(panel);
  // Applique le filtre de l'onglet actif sur le DOM fraîchement rendu.
  if (_miniTab === 'sac' && _msSac === 'obj') {
    _msApplyInvFilter();
    if (openItem) {
      const row = Array.from(panel.querySelectorAll('.vtt-ms-it')).find(el => el.dataset.ref === openItem);
      if (row) row.open = true;
    }
  }
  else if (_miniTab === 'sorts') {
    _msSortKind = bindKindFilters(panel, _msSortKind, kind => {
      _msSortKind = kind;
      _msApplySortFilter();
    });
    _msApplySortFilter();
  }
  else if (_miniTab === 'journal')            _bindMiniNotes(c.id, uid);
  _msInitResize(); _msApplyStoredWidth();
  _syncMiniSheetGeometry();
  const content = panel.querySelector('.vtt-ms-tab-content');
  content.scrollTop = contentScroll;
  _msInitPop();
  _msPlacePop();
  if (_msPop) content.addEventListener('scroll', _msPlacePop, { passive:true });
  const progress = draft && panel.querySelector(`${draftInPop ? '#vtt-ms-pop' : '.vtt-ms-header'} .vtt-ms-progress-value[data-field="${draft.dataset.field}"]`);
  const focus = progress ? _vttMsEditProgress(progress, draft) : fid && panel.querySelector('#' + CSS.escape(fid));
  if (focus) {
    if (fid === 'vtt-ms-xp-add' && !ae.dataset.actionPending) focus.value = ae.value;
    focus.focus({ preventScroll:true });
    if (caret != null) focus.setSelectionRange?.(caret, end);
  } else if (_msPop?.v === 'xp') document.getElementById('vtt-ms-xp-add')?.focus({ preventScroll:true });
}

let _msGeometryInit = false;
function _syncMiniSheetGeometry() {
  const panel = document.getElementById('vtt-mini-panel');
  const root = panel?.closest('.vtt-root');
  if (!panel || !root || !panel.classList.contains('open')) return;
  const rr = root.getBoundingClientRect();
  const band = root.querySelector('.vtt-band');
  const ribbon = root.querySelector('.vtt-ribbon:not([aria-hidden="true"])');
  const dock = root.querySelector('.vtt-fiche-dock');
  const topAnchor = ribbon?.getBoundingClientRect().bottom || band?.getBoundingClientRect().bottom || rr.top;
  const bottomAnchor = dock?.getBoundingClientRect().top || rr.bottom;
  const top = Math.max(8, Math.round(topAnchor - rr.top + 12));
  const bottom = Math.max(8, Math.round(rr.bottom - bottomAnchor + 12));
  panel.style.top = `${top}px`;
  panel.style.bottom = `${bottom}px`;
  if (!_msGeometryInit) {
    _msGeometryInit = true;
    window.addEventListener('resize', _syncMiniSheetGeometry, { passive: true });
  }
}

function _syncMiniSheetLaunchers() {
  document.querySelectorAll('.vtt-who-sheet').forEach(button => {
    const active = VS.miniUid === button.dataset.miniUid
      && VS.miniCharId === button.dataset.miniChar;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function _vttToggleMiniSheet(uid, charId = null) {
  const sameCharacter = VS.miniUid === uid && (!charId || VS.miniCharId === charId);
  if (sameCharacter) {
    _msClosePop();
    _msFlushNoteDrafts();
    _miniRosterUid = null;
    VS.miniUid = null; VS.miniCharId = null;
    const panel = document.getElementById('vtt-mini-panel');
    if (panel) {
      panel.classList.add('closing');
      panel.classList.remove('open');
      setTimeout(() => {
        if (!VS.miniUid && panel.classList.contains('closing')) {
          panel.classList.remove('closing'); panel.innerHTML = '';
        }
      }, 160);
    }
  } else {
    // Sécurité : refuser l'ouverture de la fiche d'un autre joueur (contenu privé).
    if (!_msCanView(uid, charId)) { showNotif('Fiche réservée à son propriétaire.', 'info'); return; }
    _miniRosterUid = STATE.isAdmin ? uid : (STATE.user?.uid || uid);
    VS.miniUid = uid; VS.miniCharId = charId || null;
    _renderMiniSheet(uid);
  }
  _syncMiniSheetLaunchers();
  _renderPresenceCol();
}

function _vttSelectMiniChar(uid, charId) {
  if (!_msCanView(uid, charId)) { showNotif('Fiche réservée à son propriétaire.', 'info'); return; }
  _msFlushNoteDrafts();
  _msPop = null;
  VS.miniUid = VS.characters[charId]?.uid || uid;
  VS.miniCharId = charId;
  // Reset des filtres : l'inventaire/les sorts diffèrent d'un perso à l'autre.
  _msSortKind = '';
  _msInvQuery = ''; _msInvCat = 'all'; _msSortQuery = ''; _msSortCat = 'prep'; _msCraftQuery = ''; _msNoteQuery = '';
  _renderMiniSheet(VS.miniUid);
  _syncMiniSheetLaunchers();
}

// Touche C : ouvre/ferme la fiche du personnage contrôlé (token sélectionné,
// sinon son propre perso). Câblée dans _keyHandler (hors saisie, sans modif.).
function _vttMsKeyToggle() {
  if (VS.miniUid) { _vttToggleMiniSheet(VS.miniUid, VS.miniCharId); return; }
  const uid = STATE.user?.uid;
  const selT = VS.selected ? VS.tokens[VS.selected]?.data : null;
  if (selT?.characterId) {
    const sUid = selT.ownerId || VS.characters[selT.characterId]?.uid || uid;
    if (_msCanView(sUid, selT.characterId)) { _vttToggleMiniSheet(sUid, selT.characterId); return; }
  }
  const controlled = _msAvailableCharacters(uid);
  if (controlled.length) { _vttToggleMiniSheet(controlled[0].uid || uid, controlled[0].id); return; }
  showNotif('Aucune fiche à afficher', 'info');
}

// Largeur réglable du panneau (340–520 px), mémorisée dans localStorage.
const _MS_W_MIN = 340, _MS_W_MAX = 520;
function _msApplyStoredWidth() {
  const panel = document.getElementById('vtt-mini-panel'); if (!panel) return;
  const root = panel.closest('.vtt-root'); if (!root) return;
  const w = parseInt(lsJson.get('vtt-ms-width', 0));
  if (w >= _MS_W_MIN && w <= _MS_W_MAX) root.style.setProperty('--vtt-mini-w', w + 'px');
}
let _msResizeInit = false;
function _msInitResize() {
  if (_msResizeInit) return; _msResizeInit = true;
  let dragging = false, activePanel = null, activeRoot = null;
  const applyWidth = (panel, root, width) => {
    const w = Math.max(_MS_W_MIN, Math.min(_MS_W_MAX, Math.round(width)));
    root.style.setProperty('--vtt-mini-w', w + 'px');
    return w;
  };
  document.addEventListener('pointerdown', e => {
    const handle = e.target.closest('.vtt-ms-resize');
    if (!handle || window.matchMedia('(max-width: 700px)').matches) return;
    const panel = document.getElementById('vtt-mini-panel'); if (!panel) return;
    const root = panel.closest('.vtt-root'); if (!root) return;
    e.preventDefault(); dragging = true; activePanel = panel; activeRoot = root; panel.classList.add('resizing');
    try { handle.setPointerCapture(e.pointerId); } catch { /* noop */ }
  });
  document.addEventListener('pointermove', e => {
    if (!dragging || !activePanel || !activeRoot) return;
    applyWidth(activePanel, activeRoot, e.clientX - activePanel.getBoundingClientRect().left);
  });
  document.addEventListener('pointerup', () => {
    if (!dragging) return; dragging = false;
    activePanel?.classList.remove('resizing');
    const w = parseInt((activeRoot?.style.getPropertyValue('--vtt-mini-w') || '').replace('px', ''));
    if (w >= _MS_W_MIN && w <= _MS_W_MAX) lsJson.set('vtt-ms-width', w);
    activePanel = null; activeRoot = null;
  });
  document.addEventListener('keydown', e => {
    if (!e.target.closest('.vtt-ms-resize') || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const panel = document.getElementById('vtt-mini-panel');
    const root = panel?.closest('.vtt-root'); if (!panel || !root) return;
    e.preventDefault();
    const current = panel.getBoundingClientRect().width;
    const w = applyWidth(panel, root, current + (e.key === 'ArrowRight' ? 16 : -16));
    lsJson.set('vtt-ms-width', w);
  });
}

export {
  _msApplyInvFilter,
  _msApplySortFilter,
  _vttMsKeyToggle,
  _vttMsEscape,
  _vttMsFocusSearch,
  _msInitResize,
  _msApplyStoredWidth,
  _msBuildEquipItem,
  _msCanEdit,
  _msCanView,
  _msAvailableCharacters,
  _msCanEditVitals,
  _msFlushNoteDrafts,
  _msCatItem,
  _msFilterBar,
  _msItemFitsSlot,
  _msNoteText,
  _msSetActiveChip,
  _msSyncClearBtn,
  _msTabCombat,
  _msTabCompte,
  _msTabCraft,
  _msTabEquipement,
  _msTabInventaire,
  _msTabNotes,
  _msTabSorts,
  _msToggleEmpty,
  _vttMsEditProgress,
  _vttMsAddXp,
  _vttMsLevelUp,
  _renderMiniSheet,
  _vttMsAddNote,
  _vttMsCompteAdd,
  _vttMsSendGoldPicker,
  _vttMsConfirmSendGold,
  _vttMsCompteDel,
  _vttMsConfirmSend,
  _vttMsCraft,
  _vttMsCraftAsk,
  _vttMsCraftCancel,
  _vttForgeOpen,
  _vttMsCraftSearch,
  _vttMsCraftClear,
  _vttMsConsumeItem,
  _vttMsDeleteItem,
  _vttMsRecycle,
  _vttMsDeleteNote,
  _vttMsEquip,
  _vttMsEquipPicker,
  _vttMsInvCat,
  _vttMsInvClear,
  _vttMsInvSearch,
  _vttMsSac,
  _vttMsPop,
  _vttMsToggleSpell,
  _vttMsSendPicker,
  _vttMsSlotChange,
  _vttMsSortCat,
  _vttMsSortClear,
  _vttMsSortSearch,
  _vttMsTab,
  _vttMsStyleToggle,
  _vttMsToggleCap,
  _vttMsToggleHistory,
  _vttMsToggleNote,
  _vttMsUnequip,
  _vttMsUnequipAll,
  _vttSelectMiniChar,
  _vttSpellChips,
  _vttToggleMiniSheet,
  _vttToggleMsSort,
};
