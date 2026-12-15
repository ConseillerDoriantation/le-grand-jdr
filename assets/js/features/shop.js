import { STATE } from '../core/state.js';
import { loadCollection, loadChars, addToCol, updateInCol, batchUpdateInCol, getDocDataSilent,
  saveShopArticleAndText, deleteFieldValue as deleteField, getCurrentAdventureId } from '../data/firestore.js';
import { confirmDelete, trySave } from '../shared/crud.js';
import { openModal, pushModal, popModal, updateModalContent, closeModalDirect, confirmModal, setModalCloseGuard, clearModalCloseGuard } from '../shared/modal.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { timeAgo } from '../shared/relative-time.js';
import { RARETE_NAMES, _rareteColor, buildRaretePicker, loadRarities, getRarities, openRaritiesAdmin } from '../shared/rarity.js';
import { _esc, _norm, _searchIncludes, loadingHtml, eyeIcon, plural } from '../shared/html.js';
import { _shopIcon, shopSymbol, shopPicture, shopMotif } from './shop-visuals.js';
import { lsJson } from '../shared/local-storage.js';
import { calcOr, computeEquipStatsBonus, getItemStatBonus, getMod, calcCA, calcPVMax, calcPMMax, calcVitesse, ITEM_STAT_META, statShort as _statShort, getDefaultCharForUser } from '../shared/char-stats.js';
import { useGold } from '../shared/economy.js';
import { buildGoldAccount } from '../shared/ledger-logic.js';
import { loadWeaponFormats } from '../shared/weapon-formats.js';
import { WEAPON_HANDS_OPTIONS, hasWeaponDefaults, normalizeWeaponDefaults, resolveWeaponFamily, weaponHands, weaponHandsLabel } from '../shared/weapon-family.js';
import { getDamageTypes, loadDamageTypes } from '../shared/damage-types.js';
import { DAMAGE_RELATIONS } from '../shared/damage-profile.js';
import {
  getShopItemEditableText, normalizeShopItemForTemplate, SHOP_TEMPLATE_MANAGED_FIELDS,
  shopItemToInvEntry, syncInventoryEntryFromShop,
  inventoryHistoryActor,
} from '../shared/inventory-utils.js';
import { sanitizeRichTextHtml } from '../shared/rich-text.js';
import { bindQuillEditors, getQuillHtml, markQuillSaved, quillEditorHtml } from '../shared/rich-text-quill.js';
import { inventoryHistoryPayload, makeInventoryHistoryEntry, inventoryHistoryEntries } from '../shared/inventory-history.js';
import { loadUpgradeSettings, getUpgradeSettings, hasUpgrades } from '../shared/upgrade-settings.js';
import { upgradeResaleBonus } from '../shared/upgrade-value.js';
import { openArtisanSettings } from '../shared/artisan-settings.js';
import { getArmorTypeOptions } from '../shared/armor-set-settings.js';
import { mountArtisanPage, unmountArtisanPage } from './artisan.js';
import {
  openShopExport, switchShopExportTab, selectAllShopExport,
  doShopExport, previewShopImport, doShopImport,
} from './shop-export.js';
import {
  ITEM_STATS, ITEM_STAT_BY_KEY,
  shopDisplayStats, _legacyStatsTextFromData,
  _formatDegatsStatsText, _legacyToucherTextFromData,
  _getRareteNum, _getItemStatFilterKeys,
} from './shop-item-stats.js';
import { openWeaponFormatsAdmin, getWeaponToucherParts, getWeaponDegatsParts } from './characters/data.js';
import { relationsCompactionPatch } from './characters/relations-utils.js';
import { getItemTraits, buildEquippedItemFromInventory, resolveEquippedInventoryIndices, syncInventoryLoadouts, equippedBuildNames, normalizeStatKey as _normalizeStatKey, getWeaponDamageStatKeys as _getDegatsStats, isWeaponLikeItem } from '../shared/equipment-utils.js';
import { autocompleteHTML, initAutocomplete } from '../shared/autocomplete.js';
import { bindScopedActions } from '../shared/scoped-actions.js';
import { getShopCharId, setShopCharId } from '../shared/shop-session.js';
import { characterAvatarHtml } from '../shared/portraits.js';
import { loadConditionLibrary } from '../shared/conditions.js';
import { makeSortable } from '../shared/sortable-helper.js';
import { compareManualOrder, manualOrderValue, mergeVisibleManualOrder, nextManualOrder } from '../shared/manual-order.js';
import { getVisibleCharacters } from '../shared/character-state.js';
import { consumeTargetEntity } from '../shared/entity-navigation.js';
import { characterBuildsForStorage, patchBuildLocally } from '../shared/character-builds.js';
import { compressDataUrl, readImageFileAsDataUrl } from '../shared/image-upload.js';
import { panZoomCropHTML, attachPanZoomCrop } from '../shared/image-crop.js';
import { shopAffinityScore, shopCartTotals, shopItemBuyState, shopUpgradeGain } from '../shared/shop-cart.js';
import { atelierEquipPlan, atelierOwnedSlots, atelierApplyBuild, atelierCompactSlots, atelierMissingItems, atelierGainScore, atelierNetCost } from '../shared/shop-atelier.js';
import { damageProfileToRelations, parseShopItemQuickEntry, parseShopTraits, relationsToDamageProfile } from '../shared/shop-item-editor.js';
import { cleanNonRecyclableTraits, nonRecyclableTraitNames, isTraitRecyclable } from '../shared/trait-recycling.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';
import {
  equipmentSlotAcceptsItem, getEquipmentItemOptions, getEquipmentSlot,
  getEquipmentSlots, resolveEquipmentSlotForItem,
} from '../shared/equipment-slots.js';
import { deepClone, jsonClone } from '../shared/clone.js';
import { formatGold as _fmtOr, signedNumber as signed } from '../shared/format.js';

// ══════════════════════════════════════════════════════════════════════════════
// DÉLÉGATION D'ÉVÉNEMENTS — remplace les onclick/oninput/onchange inline
// Pattern : <button type="button" data-sh-action="open" data-id="…">…</button>
// + shHandlers.open = (el) => openItemModal(el.dataset.id)
// ══════════════════════════════════════════════════════════════════════════════
const shHandlers = {};
bindScopedActions('sh', shHandlers);
document.addEventListener('keydown', _shopKeyboardQol);
document.addEventListener('keydown', _shopCatKeydown, true);
document.addEventListener('paste', _shopCatPaste);

// ══════════════════════════════════════════════════════════════════════════════
// TEMPLATES DE CHAMPS PAR TYPE DE BOUTIQUE
// ══════════════════════════════════════════════════════════════════════════════
const TEMPLATES = {
  arme: {
    label: '⚔️ Arme',
    fields: [
      { id:'format',      label:'Type d\'arme',  type:'format_select' },
      { id:'nature',      label:'Nature',        type:'select', options: ['Physique', 'Magique'] },
      { id:'mains',       label:'Maniement',     type:'select', options: WEAPON_HANDS_OPTIONS },
      { id:'rarete',      label:'Rareté',        type:'rarete' },
      { id:'degats',      label:'Dégâts',        type:'damage_with_stat', placeholder:'1D10, 2D6...' },
      { id:'toucherStat', label:'Toucher',       type:'stat_select' },
      { id:'portee',      label:'Portée',        type:'text',   placeholder:'Contact, 1m50, 9m / 27m...' },
      { id:'statBonuses', label:'Bonus de stats',type:'stat_bonus_grid' },
      { id:'derivedBonuses', label:'Bonus dérivés', type:'derived_bonus_grid' },
      { id:'skillBonuses',   label:'Bonus de compétences', type:'skill_bonus_grid' },
      { id:'traits',      label:'Traits',        type:'trait_list', placeholder:'Ajouter un trait...' },
      { id:'prix',        label:'Prix 🪙',       type:'number', placeholder:'0' },
      { id:'dispo',       label:'Dispo',         type:'dispo' },
    ],
  },
  armure: {
    label: '🛡️ Armure',
    fields: [
      { id:'slotArmure',  label:'Emplacement',   type:'select',
        options:['Tête','Torse','Pieds'] },
      { id:'typeArmure',  label:'Type',          type:'select',
        options:[] },
      { id:'rarete',      label:'Rareté',        type:'rarete' },
      { id:'ca',          label:'CA bonus',      type:'number', placeholder:'0' },
      { id:'statBonuses', label:'Bonus de stats',type:'stat_bonus_grid' },
      { id:'derivedBonuses', label:'Bonus dérivés', type:'derived_bonus_grid' },
      { id:'skillBonuses',   label:'Bonus de compétences', type:'skill_bonus_grid' },
      { id:'traits',      label:'Traits',        type:'trait_list', placeholder:'Ajouter un trait...' },
      { id:'prix',        label:'Prix 🪙',       type:'number', placeholder:'0' },
      { id:'dispo',       label:'Dispo',         type:'dispo' },
    ],
  },
  bijou: {
    label: '💍 Bijou',
    fields: [
      { id:'slotBijou',   label:'Emplacement',   type:'select',
        options:['Amulette','Anneau','Objet magique'] },
      { id:'rarete',      label:'Rareté',        type:'rarete' },
      { id:'statBonuses', label:'Bonus de stats',type:'stat_bonus_grid' },
      { id:'derivedBonuses', label:'Bonus dérivés', type:'derived_bonus_grid' },
      { id:'skillBonuses',   label:'Bonus de compétences', type:'skill_bonus_grid' },
      { id:'traits',      label:'Traits',        type:'trait_list', placeholder:'Ajouter un trait...' },
      { id:'prix',        label:'Prix 🪙',       type:'number', placeholder:'0' },
      { id:'dispo',       label:'Dispo',         type:'dispo' },
    ],
  },
  classique: {
    label: '🧪 Classique',
    fields: [
      { id:'type',        label:'Type',          type:'text',     placeholder:'Consommable, Matériau, Accessoire...' },
      { id:'rarete',      label:'Rareté',        type:'rarete' },
      { id:'effet',       label:'Description',   type:'textarea', placeholder:'(Action) Rend 10 PV...' },
      { id:'prix',        label:'Prix 🪙',       type:'number',   placeholder:'0' },
      { id:'dispo',       label:'Dispo',         type:'dispo' },
    ],
  },
};

function _normalizeShopTemplate(template) {
  if (template === 'libre') return 'classique';
  return TEMPLATES[template] ? template : 'classique';
}

function _normalizeLegacyShopItem(item = {}) {
  if (item.template !== 'libre') return normalizeShopItemForTemplate(item);
  const description = item.effet || item.description || '';
  return normalizeShopItemForTemplate({ ...item, template: 'classique', effet: description, description });
}

async function _persistLegacyShopTemplates(categories = [], items = []) {
  if (!STATE.isAdmin) return;
  const updates = [
    ...categories.filter(category => category.template === 'libre')
      .map(category => ({ col: 'shopCategories', id: category.id, data: { template: 'classique' } })),
    ...items.filter(item => item.template === 'libre').map(item => {
      const description = item.effet || item.description || '';
      return { col: 'shop', id: item.id, data: { template: 'classique', effet: description, description } };
    }),
  ];
  if (!updates.length) return;
  try {
    for (let index = 0; index < updates.length; index += 450) {
      await batchUpdateInCol(updates.slice(index, index + 450));
    }
  } catch (error) {
    console.warn('[shop] migration du type Libre vers Classique non persistée', error);
  }
}

const PRIX_VENTE_RATIO = 0.6; // 60%


// ══════════════════════════════════════════════════════════════════════════════
// ÉTAT
// ══════════════════════════════════════════════════════════════════════════════
let _cats  = [];
let _items = [];
let _shopReadableDraft = null;
let _shopCharactersScope = '';
let _shopCharactersLoad = null;
let _shopInventorySyncScope = '';
let _shopInventorySyncPromise = null;
// Index local id → texte normalisé : recherches et filtres sans lecture Firestore.
let _shopSearchText = new Map();
let _catalogById = new Map();
function _setShopCharId(id = '') {
  setShopCharId(id);
}
let _weaponFormats = [];
let _view  = 'home';   // 'home' (tous les articles) | 'items' (une catégorie)
let _shopSection = 'shop'; // shop | atelier | artisan
let _artisanNeedsReset = false;
let _activeCat = null;
let _page = 1;
let _pendingTargetShopItemId = null;
let _pendingTargetShopMode = '';
let _bulkMode = false;
const _bulkSelected = new Set();
const PAGE_SIZE = 24; // divisible par 2, 3, 4 et 6 colonnes

// Filtres actifs (multi-sélection)
let _filterSearch = '';
const _filterTags   = new Set(); // valeurs de tags actifs
let _filterSort   = localStorage.getItem('shop_sort') || 'ordre'; // ordre | nom | prix_asc | prix_desc | rarete
// ── Smart filters (refonte boutique — lot 3) ────────────────────────────────
// Ensemble de chips actives parmi : fav | payable | boost | upgrade | new.
// Les filtres se cumulent en AND ; les compteurs sont recalculés à chaque render.
const _smartFilters = new Set();

// Panier local : aucun document Firestore supplémentaire et aucun listener.
// Il est volontairement vidé au changement de personnage pour éviter qu'un
// achat soit payé par le mauvais personnage.
const _cart = new Map();       // itemId → quantité
const _cartTrades = new Map(); // emplacement → reprise acceptée
let _cartOpen = false;
let _detailItemId = null;
// Le comptoir et la comparaison sont locaux, distincts des tiroirs mobiles.
let _counterId = null;
let _comparedId = null;
let _shopHomeTop = 0;
let _basketOwner = '';

// ── Favoris boutique (par utilisateur, en localStorage → aucun coût Firestore) ──
let _shopFavs = null;
function _favKey() { return `shopFavs:${STATE.user?.uid || 'anon'}`; }
function _getFavs() {
  if (!_shopFavs) _shopFavs = new Set(lsJson.get(_favKey(), []) || []);
  return _shopFavs;
}
function _isFav(id) { return _getFavs().has(id); }
function toggleFav(id) {
  if (!id) return;
  const f = _getFavs();
  if (f.has(id)) f.delete(id); else f.add(id);
  lsJson.set(_favKey(), [...f]);
  // Atelier ouvert : on le rafraîchit ; catalogue : résultats + compteurs seulement.
  if (document.getElementById('atelier-items-col')) _renderAtelier();
  else if (document.getElementById('sh-items-results')) {
    if (_smartFilters.has('fav')) _refreshSmartFiltersFromCache();
    else {
      const smart = document.getElementById('sh-smart');
      if (smart) smart.innerHTML = _renderSmartChips();
      const on = f.has(id);
      document.querySelectorAll(`.shc-card-fav[data-id="${CSS.escape(id)}"]`).forEach(btn => {
        btn.classList.toggle('is-on', on);
        btn.title = on ? 'Retirer des favoris' : 'Ajouter aux favoris';
        btn.setAttribute('aria-pressed', String(on));
      });
    }
    _syncCommerceChrome();
  }
  else renderShop();
}
const SMART_KINDS = ['fav', 'payable', 'boost', 'upgrade', 'new', 'stock'];
const CHAR_SMART_KINDS = new Set(['payable', 'boost', 'upgrade']);

// ── Préférences d'affichage (localStorage, propres à ce navigateur) ──
function _lsGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function _lsSet(key, val) { try { localStorage.setItem(key, val); } catch { /* stockage indisponible */ } }
let _shopView = _lsGet('shop_counter_layout') === 'grille' ? 'grille' : 'liste';
let _filtersOpen = _lsGet('shop_filters_open') === '1';

// Menus déroulants <details> de l'en-tête (Gérer, personnage) : fermés au clic
// extérieur et dès qu'une option est choisie.
document.addEventListener('click', (e) => {
  if (!e.target.closest?.('.shc-rail,.shc-choose') || e.target.closest?.('.shc-rail-add')) _closeShopRail();
  document.querySelectorAll('.shc-manage[open], .sh-char-picker[open]').forEach(d => {
    if (!d.contains(e.target) || e.target.closest('.shc-manage-opt')) d.open = false;
  });
});

// ══════════════════════════════════════════════════════════════════════════════
// CHARGEMENT
// ══════════════════════════════════════════════════════════════════════════════
async function loadShopData() {
  const [cats, items, weaponFormats] = await Promise.all([
    loadCollection('shopCategories'),
    loadCollection('shop'),
    loadWeaponFormats(),
    loadRarities(),
  ]);
  _cats = cats.map(category => category.template === 'libre' ? { ...category, template: 'classique' } : category);
  _items = items.map(_normalizeLegacyShopItem);
  const knownItemIds = new Set(_items.map(item => item.id));
  [..._bulkSelected].forEach(id => { if (!knownItemIds.has(id)) _bulkSelected.delete(id); });
  if (!STATE.isAdmin) { _bulkMode = false; _bulkSelected.clear(); }
  _weaponFormats = weaponFormats;
  _cats.sort((a,b) => (a.ordre||0)-(b.ordre||0));
  _items.sort(compareManualOrder);
  _rebuildShopSearchIndex();
  _persistLegacyShopTemplates(cats, items);
}

async function loadShopCharacters() {
  const scope = `${STATE.adventure?.id || ''}:${STATE.isAdmin ? 'all' : STATE.user?.uid || ''}`;
  if (_shopCharactersScope === scope) return;
  if (_shopCharactersLoad?.scope === scope) return _shopCharactersLoad.promise;

  // La délégation est portée par chaque fiche : il faut donc charger la
  // collection live complète avant de filtrer propriétaire + délégués.
  const promise = loadChars()
    .then(chars => {
      STATE.characters = chars;
      _shopCharactersScope = scope;
    })
    .finally(() => {
      if (_shopCharactersLoad?.scope === scope) _shopCharactersLoad = null;
    });
  _shopCharactersLoad = { scope, promise };
  return promise;
}

// ══════════════════════════════════════════════════════════════════════════════
// HELPERS
// ══════════════════════════════════════════════════════════════════════════════
function _catEmoji(cat) {
  const motif = shopMotif({}, cat.template,cat);
  return CAT_EDITOR_EMOJIS.find(([,glyph]) => glyph === motif)?.[0] || '📦';
}

function _catImageFocus(cat = {}) {
  const focus = cat.imageFocus || {};
  const clamp = value => Math.max(0, Math.min(100, Number.isFinite(Number(value)) ? Number(value) : 50));
  return { x: clamp(focus.x), y: clamp(focus.y) };
}

function _catImageStyle(cat = {}) {
  if (!cat.image) return '';
  const focus = _catImageFocus(cat);
  return `background-image:url(${_esc(JSON.stringify(String(cat.image)))});background-position:${focus.x}% ${focus.y}%`;
}

// ──────────────────────────────────────────────────────────────────────────────
// VISIBILITÉ — une catégorie « masquée » et tous ses articles sont cachés aux
// joueurs dans la boutique. Ils restent accessibles via le butin et leur
// revente fonctionne toujours (le prix de revente est stocké sur l'objet).
// ──────────────────────────────────────────────────────────────────────────────
function _visibleCats() {
  return STATE.isAdmin ? _cats : _cats.filter(c => !c.masquee);
}
function _visibleItems() {
  if (STATE.isAdmin) return _items;
  const hidden = new Set(_cats.filter(c => c.masquee).map(c => c.id));
  // Un article `masque` (par le MJ) est caché aux joueurs, comme une catégorie
  // masquée. Il reste récupérable en butin et revendable (prix stocké sur l'objet).
  return _items.filter(i => !i.masque && !hidden.has(i.categorieId));
}

// ══════════════════════════════════════════════════════════════════════════════
// RENDER PRINCIPAL
// ══════════════════════════════════════════════════════════════════════════════
// Menu MJ « Gérer » de l'en-tête (remplace l'ancienne barre de 6 boutons).
function _renderManageMenu() {
  if (!STATE.isAdmin) return '';
  const opt = (action, label, symbol, title) =>
    `<button type="button" class="shc-manage-opt" role="menuitem" data-sh-action="${action}" title="${title}">${_shopIcon(symbol)}${label}</button>`;
  return `<details class="shc-manage">
    <summary class="shc-btn" aria-label="Gérer la boutique" title="Gérer la boutique">
      <svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-cog"/></svg>
      <span class="shc-btn-lbl">Gérer</span>${_shopIcon('down', 'shc-caret')}
    </summary>
    <div class="shc-manage-menu" role="menu">
      ${opt('openItemModal', 'Nouvel article', 'plus', 'Créer un article')}
      ${opt('openCatModal', 'Nouvelle catégorie', 'grid', 'Créer une catégorie')}
      <hr>
      ${opt('openWeaponFmts', 'Types d’arme', 'sword', 'Types d’arme et techniques')}
      ${opt('openRarities', 'Raretés', 'gem', 'Paliers et couleurs de rareté')}
      ${opt('openRecipes', 'Recettes', 'book', 'Gérer les recettes et les ingrédients')}
      ${opt('openArtisanStg', 'Artisanat', 'hammer', 'Fabrication, amélioration, reforge et démontage')}
      <hr>
      ${opt('openExport', 'Exporter ou importer', 'swap', 'Exporter ou importer la boutique')}
    </div>
  </details>`;
}

function _shopWallet(gold, cart) {
  const projection = cart.total
    ? `<span>après panier : </span><i aria-hidden="true">→ </i>${_fmtOr(cart.remaining)}`
    : 'solde';
  return `<span><span class="sh-char-strip-or-val" id="sh-char-or-value">${_fmtOr(gold)}</span><small>or</small></span>
    <em class="sh-char-strip-after${cart.remaining < 0 ? ' is-negative' : ''}" aria-label="${cart.total ? `Solde après panier : ${_fmtOr(cart.remaining)} or` : 'Solde'}">${projection}</em>`;
}

function _shopCartLabel(totals) {
  const count = totals.count;
  return `${_shopIcon('cart')}<span class="shc-btn-lbl">Panier</span><strong>${count}</strong>${count ? `<b>${_fmtOr(totals.total)} or</b>` : ''}`;
}

function _shopCharacterFilter(el) {
  const menu = el.closest('.sh-char-picker-menu');
  let matches = 0;
  menu.querySelectorAll('.sh-char-picker-option').forEach(button => {
    button.hidden = !_searchIncludes(button.querySelector('.sh-char-picker-option-copy').textContent, el.value.trim());
    if (!button.hidden) matches++;
  });
  menu.querySelector('.sh-char-empty').hidden = matches > 0;
}

export async function renderShop() {
  await Promise.all([loadShopData(), loadShopCharacters()]);
  // Une seule passe par aventure/session. Elle ne fait aucune lecture et
  // n'écrit que les personnages qui possèdent encore une copie obsolète.
  if (STATE.isAdmin) await _syncAllLinkedInventoryCopies();
  // Tarifs d'amélioration : seulement si un objet amélioré peut être repris.
  if ((STATE.characters || []).some(c => Array.isArray(c.inventaire) && c.inventaire.some(hasUpgrades))) await loadUpgradeSettings();
  // Un panier appartient au personnage dans cette aventure, y compris si la
  // sélection a changé depuis une autre page ou via une délégation révoquée.
  const owner = _shopBasketOwner(_getActiveShopChar());
  if (_basketOwner !== owner) {
    _clearCart();
    _counterId = null;
    _comparedId = null;
    _shopHomeTop = 0;
    _detailItemId = null;
    _basketOwner = owner;
    _shopFavs = null;
  }
  if (!STATE.isAdmin) { _bulkMode = false; _bulkSelected.clear(); }
  for (const id of _cart.keys()) {
    if (!_visibleItems().some(item => item.id === id)) _cart.delete(id);
  }
  if (_detailItemId && !_visibleItems().some(item => item.id === _detailItemId)) _detailItemId = null;
  const routeSection = getRouteSub('shop').split('/')[0];
  if (routeSection === 'atelier') _shopSection = _prepareAtelier() ? 'atelier' : 'shop';
  else if (routeSection === 'artisan') _shopSection = 'artisan';
  else if (routeSection === 'shop') _shopSection = 'shop';
  const target = consumeTargetEntity('shop');
  const targetItemId = target?.id || _pendingTargetShopItemId;
  const targetMode = target?.meta?.mode || _pendingTargetShopMode || 'detail';
  let targetItemToOpen = null;
  if (targetItemId) {
    const item = _items.find(i => i.id === targetItemId);
    if (item) {
      _shopSection = 'shop';
      _view = 'items';
      _activeCat = _cats.some(c => c.id === item.categorieId) ? item.categorieId : '__uncategorized__';
      _filterSearch = '';
      _filterTags.clear();
      _smartFilters.clear();
      const visibleItems = _getFilteredItems(_activeCat);
      const idx = visibleItems.findIndex(i => i.id === item.id);
      _page = idx >= 0 ? Math.floor(idx / PAGE_SIZE) + 1 : 1;
      if (idx >= 0) _counterId = item.id;
      targetItemToOpen = { id: item.id, mode: targetMode };
      _pendingTargetShopItemId = null;
      _pendingTargetShopMode = '';
    } else {
      _pendingTargetShopItemId = targetItemId;
      _pendingTargetShopMode = targetMode;
    }
  }
  // Un joueur ne peut pas rester sur une catégorie devenue masquée (ni personne
  // sur une catégorie supprimée entre-temps).
  if (_view === 'items' && _activeCat !== '__uncategorized__') {
    const cat = _cats.find(c => c.id === _activeCat);
    if (!cat || (!STATE.isAdmin && cat.masquee)) { _view = 'home'; _activeCat = null; }
  }
  if (routeSection !== _shopSection) setRouteSub('shop', _shopSection, { replace: true });
  const content = document.getElementById('main-content');
  if (!content) return;

  const previous = content.querySelector('.sh-page--v2');
  const viewKey = _shopSection === 'shop' ? _activeCat ? `cat:${_activeCat}` : 'home' : _shopSection;
  const changedView = previous && previous.dataset.shopView !== viewKey;
  if (changedView && previous.dataset.shopView === 'home') _shopHomeTop = window.scrollY;
  const railTop = previous?.querySelector('.shc-rail-viewport')?.scrollTop || 0;
  let html = `<div class="sh-page sh-page--v2" data-shop-view="${_esc(viewKey)}">`;
  // Le contexte reste le même dans les trois sections.
  const activeChar = _getActiveShopChar();
  const chars      = _getShopChars();
  const charStripHtml = chars.length ? (() => {
    const or = calcOr(activeChar);
    const cartSummary = _cartTotals(activeChar);
    // Portrait résolu proprement (photoURL/photo/avatar…) via le helper partagé,
    // plus grand → on voit d'un coup d'œil pour qui on achète.
    const avatar = (c, size) => characterAvatarHtml(c, { size, border: '1px solid var(--rule)' });
    const subOf = (c) => [c?.niveau ? `Niv.${c.niveau}` : '', c?.classe ? _esc(c.classe) : ''].filter(Boolean).join(' · ');
    const orPill = `<span class="sh-char-strip-or" id="sh-char-or-display" title="Solde du personnage">
          ${_shopWallet(or, cartSummary)}
        </span>`;
    const triggerInner = `<span class="sh-char-trigger-portrait">${avatar(activeChar, 32)}</span>
        <span class="sh-char-picker-copy"><strong title="${_esc(activeChar?.nom || '')}">${_esc(activeChar?.nom || '?')}</strong>${subOf(activeChar) ? `<small>${subOf(activeChar)}</small>` : ''}</span>`;

    // Un seul personnage : pas de menu, juste la carte identité.
    if (chars.length === 1) {
      return `<div class="sh-char-strip" title="Personnage actif">
        <div class="sh-char-picker-trigger sh-char-picker-trigger--solo">${triggerInner}</div>
        ${orPill}
      </div>`;
    }

    // Plusieurs : menu déroulant à portraits.
    return `<div class="sh-char-strip">
        <details class="sh-char-picker">
          <summary class="sh-char-picker-trigger" aria-label="Changer de personnage">
            ${triggerInner}
            ${_shopIcon('down', 'sh-char-picker-chevron')}
          </summary>
          <div class="sh-char-picker-menu">
            ${chars.length > 4 ? `<label class="sh-char-search">${_shopIcon('search')}<input type="search" data-sh-action="findChar" data-sh-on="input" placeholder="Nom, joueur, classe…" aria-label="Rechercher un personnage"></label>
              <p class="sh-char-empty" hidden>Aucun personnage trouvé.</p>` : ''}
            ${chars.map(c => {
              const sub = [subOf(c), (STATE.isAdmin && c.ownerPseudo) ? _esc(c.ownerPseudo) : ''].filter(Boolean).join(' — ');
              return `<button type="button" class="sh-char-picker-option${c.id === activeChar?.id ? ' is-active' : ''}" data-sh-action="setChar" data-id="${_esc(c.id)}">
              ${avatar(c, 34)}
              <span class="sh-char-picker-option-copy"><strong>${_esc(c.nom || '?')}</strong>${sub ? `<small>${sub}</small>` : ''}</span>
              <span class="sh-char-picker-gold">${_fmtOr(calcOr(c))} or</span>
              ${c.id === activeChar?.id ? '<span class="sh-char-picker-check" aria-hidden="true">✓</span>' : ''}
            </button>`;
            }).join('')}
          </div>
        </details>
        ${orPill}
      </div>`;
  })() : '';

  const tools = `<div class="sh-topbar-tools">
    <div class="sh-topbar-character">${charStripHtml}</div>
    <button type="button" class="shc-btn" data-sh-action="openShopHistory" title="Historique des objets achetés et vendus" aria-label="Historique">${_shopIcon('history')}<span class="shc-btn-lbl">Historique</span></button>
    ${_renderManageMenu()}
    ${activeChar ? `<button type="button" class="shc-cart-trigger" id="shc-cart-trigger" data-sh-action="cartToggle" aria-label="Ouvrir le panier" aria-controls="shc-cart-panel" aria-expanded="${_cartOpen}">${_shopCartLabel(_cartTotals(activeChar))}</button>` : ''}
  </div>`;
  html += `
    <header class="sh-page-top">
      <div class="sh-page-top-in">
      <nav class="sh-page-tabs" role="tablist" aria-label="Sections de la boutique">
        <button type="button" class="sh-page-tab ${_shopSection === 'shop' ? 'active' : ''}"
          data-sh-action="setSection" data-section="shop" data-nav-page="shop" data-nav-sub="shop" role="tab" aria-selected="${_shopSection === 'shop'}">
          ${_shopIcon('bag')} Comptoir
        </button>
        <button type="button" class="sh-page-tab ${_shopSection === 'atelier' ? 'active' : ''}"
          data-sh-action="setSection" data-section="atelier" data-nav-page="shop" data-nav-sub="atelier" role="tab" aria-selected="${_shopSection === 'atelier'}">
          ${_shopIcon('wand')} Essayage
        </button>
        <button type="button" class="sh-page-tab ${_shopSection === 'artisan' ? 'active' : ''}"
          data-sh-action="setSection" data-section="artisan" data-nav-page="shop" data-nav-sub="artisan" role="tab" aria-selected="${_shopSection === 'artisan'}">
          ${_shopIcon('hammer')} Artisan
        </button>
      </nav>
      ${tools}
      </div>
    </header>

    <div class="sh-page-body">
      ${_shopSection === 'atelier'
        ? _renderAtelierPage()
        : _shopSection === 'artisan'
          ? `<div class="sh-artisan-page" id="sh-artisan-page" aria-live="polite">${loadingHtml('Préparation de l\'amélioration…')}</div>`
          : _renderCatalog()}
    </div>
    ${_renderCommerceOverlays()}
  </div>`;

  _railObserver?.disconnect();
  content.innerHTML = html;
  if (changedView && !targetItemToOpen) {
    window.scrollTo({ top:viewKey === 'home' ? _shopHomeTop : 0, behavior:'instant' });
  }
  if (_shopSection === 'shop') {
    unmountArtisanPage();
    _mountSortables();
    _mountShopRail(railTop);
    _hydrateShopVisuals();
  } else if (_shopSection === 'atelier') {
    unmountArtisanPage();
    _renderAtelier();
  } else {
    const root = document.getElementById('sh-artisan-page');
    await mountArtisanPage('sh-artisan-page', {
      reset: _artisanNeedsReset, onChange: _syncCommerceChrome, characterId: activeChar?.id || '', catalog: _items,
    });
    if (root?.isConnected) _artisanNeedsReset = false;
  }
  if (targetItemToOpen) {
    requestAnimationFrame(() => {
      const card = [...document.querySelectorAll('[data-item-id]')]
        .find(el => el.dataset.itemId === targetItemToOpen.id);
      card?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      if (targetItemToOpen.mode !== 'list') openShopItemDetail(targetItemToOpen.id);
    });
  }
}

function _renderNoCharBanner() {
  if (_getActiveShopChar()) return '';
  const hasAnyChar = _getShopChars().length > 0;
  const msg = hasAnyChar
    ? 'Sélectionne un personnage pour pouvoir acheter.'
    : 'Crée un personnage pour pouvoir acheter dans la boutique.';
  return `<div class="sh-no-char-banner" role="status">
    ${_shopIcon('info')}
    <span class="sh-no-char-banner-text">${msg}</span>
  </div>`;
}

// ══════════════════════════════════════════════════════════════════════════════
// CATALOGUE — rail des catégories + barre d'outils + résultats.
// « Tout » (_view 'home', _activeCat null) et une catégorie partagent le même
// rendu : seule la base d'articles change.
// ══════════════════════════════════════════════════════════════════════════════

function _catInfo(catId) {
  if (!catId) return { id: null, nom: 'Tous les articles' };
  if (catId === '__uncategorized__') return { id: catId, nom: 'Non classé', emoji: '📦', template: 'classique' };
  return _cats.find(c => c.id === catId) || null;
}

function _renderRail() {
  const items = _visibleItems();
  const countBy = new Map();
  items.forEach(i => countBy.set(i.categorieId, (countBy.get(i.categorieId) || 0) + 1));
  const categories = _visibleCats();
  const known = new Set(_cats.map(c => c.id));
  const orphans = items.filter(i => !known.has(i.categorieId)).length;
  const link = ({ id = null, nom, ico, count, masked = false, sortable = false, accent = 'var(--gold)', image = '', imageFocus = null }) => {
    const active = id ? (_view === 'items' && _activeCat === id) : _view === 'home';
    const imageCat = image ? { image, imageFocus } : null;
    return `<button type="button" class="shc-rail-link${active ? ' is-active' : ''}${masked ? ' is-masked' : ''}${sortable ? ' sh-sortable-item' : ''}"
      title="${_esc(nom)}" style="--cat-accent:${_esc(accent || 'var(--gold)')}" data-sh-action="${id ? 'goCat' : 'goHome'}"${id ? ` data-id="${_esc(id)}" data-cat-id="${_esc(id)}"` : ''}${active ? ' aria-current="page"' : ''}>
      <span class="shc-rail-ico${imageCat ? ' has-image' : ''}" aria-hidden="true"${imageCat ? ` style="${_catImageStyle(imageCat)}"` : ''}>${imageCat ? '' : ico}</span>
      <span class="shc-rail-name">${_esc(nom)}</span>
      ${masked ? `<span class="shc-rail-eye" title="Masquée aux joueurs">${eyeIcon(true)}</span>` : ''}
      <span class="shc-rail-count">${count}</span>
    </button>`;
  };
  return `<nav class="shc-rail" id="sh-rayons" aria-label="Catégories de la boutique">
    <div class="shc-rail-head"><strong>Rayons</strong>
      ${STATE.isAdmin ? `<button type="button" class="shc-rail-add" data-sh-action="openCatModal" aria-label="Nouvelle catégorie" title="Nouvelle catégorie">${_shopIcon('plus')}</button>` : ''}
      <button type="button" class="shc-icon-btn shc-rail-close" data-sh-action="closeRail" aria-label="Fermer les rayons">${_shopIcon('x')}</button>
    </div>
    ${categories.length >= 8 ? `<label class="shc-rail-find">${_shopIcon('search')}
      <input type="search" data-sh-action="findCategory" data-sh-on="input" placeholder="Trouver un rayon…" autocomplete="off" aria-label="Rechercher une catégorie">
    </label>` : ''}
      ${link({ nom: 'Tous les articles', ico: _shopIcon('store'), count: items.length })}
    <div class="shc-rail-viewport">
    <div class="shc-rail-list${STATE.isAdmin ? ' sh-sortable' : ''}" id="sh-cat-rail">
      ${categories.map(cat => link({
        id: cat.id, nom: cat.nom, ico: _categoryIcon(cat),
        count: countBy.get(cat.id) || 0, masked: !!cat.masquee, sortable: STATE.isAdmin,
        accent: cat.couleur || 'var(--gold)', image: cat.image || '', imageFocus: cat.imageFocus,
      })).join('')}
    </div>
    ${orphans ? link({ id: '__uncategorized__', nom: 'Non classé', ico: _shopIcon('cube'), count: orphans, accent: 'var(--text-dim)' }) : ''}
      <p class="shc-rail-none" role="status" hidden>Aucun rayon correspondant.</p>
    </div>
  </nav>`;
}

// État calculé une fois par rendu (en-tête, filtres et résultats le partagent).
function _catalogState() {
  const base = _getBaseItems(_activeCat);
  const items = _getFilteredItems(_activeCat);
  const organizeAll = _isManualOrganizeMode();
  const total = items.length;
  const pages = organizeAll ? 1 : Math.max(1, Math.ceil(total / PAGE_SIZE));
  const p = organizeAll ? 1 : Math.max(1, Math.min(_page, pages));
  const slice = organizeAll ? items : items.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE);
  const hasFilters = Boolean(_norm(_filterSearch) || _filterTags.size || _smartFilters.size);
  return { base, items, organizeAll, total, pages, p, slice, hasFilters, groups: _buildTagGroups(base) };
}

function _catalogMetaText(st) {
  const n = st.base.length;
  let txt = `${n} article${n !== 1 ? 's' : ''}`;
  if (st.hasFilters && st.total !== n) txt += ` · ${st.total} affiché${st.total !== 1 ? 's' : ''}`;
  if (st.organizeAll && n > 1) txt += ' · glisser pour réordonner';
  return txt;
}

function _renderCatalog() {
  _resetShopVisuals();
  const st = _catalogState();
  _chooseCounterItem(st);
  return `<div class="shc">
    ${_renderRail()}
    <section class="shc-main" aria-label="Articles">
      ${_renderCatalogMain(st)}
    </section>
    <aside class="sh-inspector" id="sh-inspector" data-view="${_esc(_counterKey())}" aria-label="Fiche de l’article">${_counterHtml()}</aside>
  </div>`;
}

function _renderCatalogMain(st) {
  return `${_renderNoCharBanner()}
      ${_renderCatalogHead(st)}
      <div class="shc-filters" id="sh-filters"${_filtersOpen ? '' : ' hidden'}>
        <div class="shc-smart" id="sh-smart" role="group" aria-label="Filtres rapides">${_renderSmartChips()}</div>
        <div class="shc-inline-filters" id="sh-inline-filters">${_renderFilterGroups(st.groups)}</div>
      </div>
      <div class="shc-active" id="sh-active-filters">${_renderActiveFilters(st.groups)}</div>
      <div class="sh-pin" id="sh-pin">${_pinMessage()}</div>
      <div class="shc-results" id="sh-items-results">${_renderResultsHtml(st)}</div>`;
}

function _renderCatalogHead(st) {
  const cat = _catInfo(_activeCat) || _catInfo(null);
  const isRealCat = _view === 'items' && cat.id && cat.id !== '__uncategorized__';
  const edit = STATE.isAdmin;
  const sortOpt = (v, l) => `<option value="${v}"${_filterSort === v ? ' selected' : ''}>${l}</option>`;
  const viewBtn = (v, label, svg) => `<button type="button" class="shc-view-btn${_shopView === v ? ' is-on' : ''}"
    data-sh-action="setView" data-view="${v}" aria-pressed="${_shopView === v}" title="${label}" aria-label="${label}">${svg}</button>`;
  return `<div class="shc-head">
    <div class="shc-title${cat.id ? '' : ' is-home'}">
      <div class="shc-title-txt">
        <button type="button" class="shc-choose" data-sh-action="showRail" aria-controls="sh-rayons" aria-expanded="false" title="Changer de rayon : ${_esc(cat.nom)}">
          ${cat.id ? _categoryIcon(cat) : _shopIcon('store')}<span>${_esc(cat.nom)}</span>${_shopIcon('down')}
        </button>
        <h2>${_esc(cat.nom)}${cat.masquee ? ` <span class="shc-title-eye" title="Masquée aux joueurs">${eyeIcon(true)}</span>` : ''}</h2>
        <span class="shc-title-meta" id="sh-category-meta" role="status" aria-live="polite">${_catalogMetaText(st)}</span>
      </div>
      ${edit && isRealCat ? `<div class="shc-title-admin">
        <button type="button" class="shc-icon-btn" data-sh-action="openCatModal" data-id="${_esc(cat.id)}" title="Modifier la catégorie" aria-label="Modifier la catégorie">${_shopIcon('edit')}</button>
        <button type="button" class="shc-icon-btn" data-sh-action="deleteCat" data-id="${_esc(cat.id)}" title="Supprimer la catégorie" aria-label="Supprimer la catégorie">${_shopIcon('trash')}</button>
      </div>` : ''}
    </div>
    <div class="shc-admin">
      ${edit ? `<button type="button" class="shc-btn shc-bulk-mode${_bulkMode ? ' is-on' : ''}" data-sh-action="bulkMode" aria-pressed="${_bulkMode}" title="${_bulkMode ? 'Terminer la sélection' : 'Sélectionner plusieurs articles'}" aria-label="${_bulkMode ? 'Terminer la sélection' : 'Sélectionner plusieurs articles'}">
        ${_shopIcon('select')}<span>${_bulkMode ? 'Terminer' : 'Sélectionner'}</span>
      </button>
      <button type="button" class="shc-btn is-primary" data-sh-action="openItemModal" title="Créer un article${isRealCat ? ' dans cette catégorie' : ''}" aria-label="Créer un article">${_shopIcon('plus')}<span>Nouvel article</span></button>` : ''}
    </div>
  </div>
  <div class="shc-tools">
      <div class="shc-search">
        ${_shopIcon('search')}
        <input type="search" id="sh-search" class="shc-search-input"
          placeholder="${_view === 'home' ? 'Rechercher un objet, un effet, un trait…' : `Rechercher dans ${_esc(cat.nom)}…`}"
          value="${_esc(_filterSearch)}" data-sh-action="search" data-sh-on="input"
          autocomplete="off" aria-label="Rechercher dans la boutique" aria-controls="sh-items-results">
        <button type="button" class="shc-search-clear" data-sh-action="clearSearch" aria-label="Effacer la recherche"${_filterSearch ? '' : ' hidden'}>${_shopIcon('x')}</button>
        <kbd aria-hidden="true">/</kbd>
      </div>
      <select class="input-field shc-sort" data-sh-action="setSort" data-sh-on="change" aria-label="Trier les articles">
        ${sortOpt('ordre', _view === 'home' ? 'Par catégorie' : 'Ordre manuel')}
        ${sortOpt('recommande', 'Recommandé pour moi')}
        ${sortOpt('nom', 'Nom (A → Z)')}
        ${sortOpt('prix_asc', 'Prix croissant')}
        ${sortOpt('prix_desc', 'Prix décroissant')}
        ${sortOpt('rarete', 'Rareté')}
      </select>
      ${_renderFilterToggle()}
      <div class="shc-view" role="group" aria-label="Affichage des articles">
        ${viewBtn('liste', 'Liste', _shopIcon('rows'))}${viewBtn('grille', 'Galerie', _shopIcon('grid'))}
      </div>
  </div>`;
}

// ── Suggestions personnalisées (favoris, budget, progression) ─────────────────
// Parlent au joueur ; les critères propres aux objets restent dans « Filtres ».
const SMART_META = [
  { k: 'fav',     lbl: 'Favoris',             tip: 'Articles marqués ☆ en favori' },
  { k: 'stock',   lbl: 'En stock',            tip: 'Exclure les articles épuisés' },
  { k: 'payable', lbl: 'Dans mon budget',           compact: 'Budget', tip: 'Articles que ton personnage peut payer' },
  { k: 'boost',   lbl: 'Bonus de stat',      compact: 'Bonus', tip: 'Articles qui augmentent la stat principale du personnage' },
  { k: 'upgrade', lbl: 'Gain d’équipement', compact: 'Gain', tip: 'Meilleurs que l’objet équipé au même emplacement (stat principale ou CA)' },
  { k: 'new',     lbl: 'Nouveautés',          compact: 'Récents', tip: 'Ajouts récents du MJ' },
];

function _renderSmartChips() {
  const base = _getBaseItems(_activeCat);
  const ctx = _shopSmartCtx();
  const chips = SMART_META.map(m => {
    const unavailable = CHAR_SMART_KINDS.has(m.k) && !ctx.char;
    const on = !unavailable && _smartFilters.has(m.k);
    const n = unavailable ? 0 : base.filter(it => _shopItemMatchesSmart(it, m.k, ctx)).length;
    const lbl = m.k === 'boost' && ctx.char && ITEM_STAT_BY_KEY[ctx.primary] ? `Bonus ${ITEM_STAT_BY_KEY[ctx.primary].short}` : m.lbl;
    return `<button type="button" class="shc-chip shc-chip--${m.k}${on ? ' is-on' : ''}"
      data-sh-action="toggleSmart" data-smart="${m.k}" aria-pressed="${on}"${unavailable || (!n && !on) ? ' disabled' : ''}
      title="${_esc(unavailable ? 'Sélectionne un personnage' : m.tip)}">
      ${m.k === 'fav' ? _shopIcon('star') : ''}${m.compact && !(m.k === 'boost' && ctx.char)
        ? `<span class="shc-full">${_esc(lbl)}</span><span class="shc-short">${m.compact}</span>`
        : _esc(lbl)}<span class="shc-chip-n">${unavailable ? '—' : n}</span>
    </button>`;
  }).join('');
  return chips;
}

function _renderFilterToggle() {
  const n = _filterTags.size + _smartFilters.size;
  return `<button type="button" class="shc-chip shc-filter-toggle${n ? ' has-active' : ''}" id="sh-filter-toggle"
    data-sh-action="toggleFilters" aria-expanded="${_filtersOpen}" aria-controls="sh-filters">
    ${_shopIcon('sliders')}Filtres${n ? `<span class="shc-chip-n">${n}</span>` : ''}
  </button>`;
}

function _renderFilterGroups(groups) {
  return groups.map(g => `<div class="shc-fgroup">
    <span class="shc-fgroup-lbl">${_esc(g.label)}</span>
    <div class="shc-fgroup-tags">
      ${g.tags.map(t => {
        const on = _filterTags.has(t.value);
        return `<button type="button" class="shc-tag${on ? ' is-on' : ''}" style="--tag:${_esc(t.color)}"
          data-tag-value="${_esc(t.value)}" data-sh-action="toggleTag" data-tag="${_esc(t.value)}" aria-pressed="${on}">${_esc(t.label)}</button>`;
      }).join('')}
    </div>
  </div>`).join('');
}

// Filtres actifs rappelés en pastilles retirables (utile panneau replié).
function _renderActiveFilters(groups) {
  if (!_filterTags.size && !_smartFilters.size) return '';
  const labelOf = new Map(groups.flatMap(g => g.tags.map(t => [t.value, t.label])));
  return [..._smartFilters].map(k => `<button type="button" class="shc-active-chip" data-sh-action="toggleSmart" data-smart="${k}" title="Retirer ce filtre">
      ${_esc(SMART_META.find(m => m.k === k)?.lbl || k)}<span aria-hidden="true">✕</span>
    </button>`).join('')
    + [..._filterTags].map(v => `<button type="button" class="shc-active-chip" data-sh-action="toggleTag" data-tag="${_esc(v)}" title="Retirer ce filtre">
      ${_esc(labelOf.get(v) || v.split(':').slice(1).join(':'))}<span aria-hidden="true">✕</span>
    </button>`).join('')
    + '<button type="button" class="shc-link" data-sh-action="resetFilters">Tout effacer</button>';
}

function _bulkSelectedItems() {
  return _items.filter(item => _bulkSelected.has(item.id));
}

function _renderBulkBar(st) {
  const selected = _bulkSelectedItems();
  const count = selected.length;
  const pageIds = st.slice.map(item => item.id);
  const filteredIds = st.items.map(item => item.id);
  const allHidden = count > 0 && selected.every(item => !!item.masque);
  const categoryOptions = [
    '<option value="">Déplacer vers…</option>',
    ..._cats.map(cat => `<option value="${_esc(cat.id)}">${_esc(cat.nom)}</option>`),
    '<option value="__uncategorized__">📦 Non classé</option>',
  ].join('');
  return `<div class="shc-bulk-bar" role="region" aria-label="Actions groupées">
    <strong>${count} sélectionné${count !== 1 ? 's' : ''}</strong>
    <div class="shc-bulk-pick" role="group" aria-label="Étendre la sélection">
      <button type="button" class="shc-link" data-sh-action="bulkSelect" data-scope="page"${pageIds.length ? '' : ' disabled'}>Page (${pageIds.length})</button>
      <button type="button" class="shc-link" data-sh-action="bulkSelect" data-scope="filtered"${filteredIds.length ? '' : ' disabled'}>Tous les résultats (${filteredIds.length})</button>
      ${count ? '<button type="button" class="shc-link" data-sh-action="bulkClear">Effacer</button>' : ''}
    </div>
    <span class="shc-bulk-spacer"></span>
    <select class="input-field shc-bulk-category" data-sh-action="bulkMove" data-sh-on="change" aria-label="Déplacer les articles sélectionnés"${count ? '' : ' disabled'}>${categoryOptions}</select>
    <button type="button" class="shc-btn" data-sh-action="bulkVisibility"${count ? '' : ' disabled'}>${allHidden ? '◉ Rendre visibles' : '◉ Masquer'}</button>
  </div>`;
}

function _syncBulkModeButton() {
  const button = document.querySelector('[data-sh-action="bulkMode"]');
  if (!button) return;
  button.classList.toggle('is-on', _bulkMode);
  button.setAttribute('aria-pressed', String(_bulkMode));
  button.innerHTML = _shopIcon(_bulkMode ? 'check' : 'select') + `<span>${_bulkMode ? 'Terminer' : 'Sélectionner'}</span>`;
}

function _toggleBulkItem(itemId) {
  if (!_bulkMode || !itemId) return;
  if (_bulkSelected.has(itemId)) _bulkSelected.delete(itemId);
  else _bulkSelected.add(itemId);
  _updateResults();
}

async function _applyBulkShopPatch(dataForItem, successMessage) {
  const selected = _bulkSelectedItems();
  if (!STATE.isAdmin || !selected.length) return;
  const changes = selected.map(item => {
    const data = dataForItem(item);
    const before = Object.fromEntries(Object.keys(data).map(key => [
      key,
      Object.prototype.hasOwnProperty.call(item, key) ? item[key] : (key === 'masque' ? false : ''),
    ]));
    const localBefore = Object.fromEntries(Object.keys(data).map(key => [key, {
      exists: Object.prototype.hasOwnProperty.call(item, key),
      value: item[key],
    }]));
    return { id: item.id, data, before, localBefore };
  });
  const updates = changes.map(({ id, data }) => ({ col: 'shop', id, data }));
  try {
    for (let index = 0; index < updates.length; index += 450) {
      await batchUpdateInCol(updates.slice(index, index + 450));
    }
    changes.forEach(({ id, data }) => {
      const item = _items.find(entry => entry.id === id);
      if (item) Object.assign(item, data);
    });
    _bulkSelected.clear();
    _rebuildShopSearchIndex();
    showNotif(successMessage(selected.length), 'success', {
      duration: 8000,
      action: {
        label: '↶ Annuler',
        onClick: async () => {
          const reverse = changes.map(({ id, before }) => ({ col: 'shop', id, data: before }));
          for (let index = 0; index < reverse.length; index += 450) {
            await batchUpdateInCol(reverse.slice(index, index + 450));
          }
          changes.forEach(({ id, localBefore }) => {
            const item = _items.find(entry => entry.id === id);
            if (!item) return;
            Object.entries(localBefore).forEach(([key, previous]) => {
              if (previous.exists) item[key] = previous.value;
              else delete item[key];
            });
          });
          _rebuildShopSearchIndex();
          if (document.getElementById('sh-items-results')) _updateResults();
          showNotif('Action groupée annulée.', 'success');
        },
      },
    });
    _updateResults();
  } catch (error) {
    notifySaveError(error);
  }
}

function _renderResultsHtml(st) {
  const bulkBar = STATE.isAdmin && _bulkMode ? _renderBulkBar(st) : '';
  if (!st.slice.length) {
    if (st.hasFilters) {
      return `${bulkBar}<div class="shc-empty">
        <p>Aucun article ne correspond à ces critères.</p>
        <button type="button" class="shc-btn" data-sh-action="resetFilters">Réinitialiser la recherche et les filtres</button>
      </div>`;
    }
    const emptyShop = _view === 'home';
    return `${bulkBar}<div class="shc-empty">
      <p>${emptyShop ? 'La boutique est vide.' : 'Aucun article dans cette catégorie.'}</p>
      ${STATE.isAdmin ? `<button type="button" class="shc-btn is-primary" data-sh-action="${emptyShop && !_cats.length ? 'openCatModal' : 'openItemModal'}">${emptyShop && !_cats.length ? 'Créer une catégorie' : 'Ajouter un article'}</button>` : ''}
    </div>`;
  }
  const ctx = _cardCtx();
  const opts = { showCat: _view === 'home', sortable: STATE.isAdmin && _view === 'items' && !_bulkMode };
  // MJ, catégorie réelle, dernière page : tuile « + Nouvel article » en fin de liste.
  // Hors `.sh-sortable-item` → ignorée par le drag et le calcul d'ordre.
  const addTile = opts.sortable && _activeCat && _activeCat !== '__uncategorized__' && st.p === st.pages
    ? `<button type="button" class="shc-add-tile${_shopView === 'liste' ? ' is-row' : ''}" data-sh-action="openItemModal" title="Créer un article dans cette catégorie">＋ Nouvel article</button>`
    : '';
  const body = _shopView === 'liste'
    ? _renderItemList(st.slice, ctx, opts, addTile)
    : `<div class="shc-grid${opts.sortable ? ' sh-sortable' : ''}" id="sh-items-grid">${st.slice.map(it => _renderCard(it, ctx, opts)).join('')}${addTile}</div>`;
  return bulkBar + body + _renderPagination(st.p, st.pages);
}

function _renderPagination(p, pages) {
  if (pages <= 1) return '';
  const btn = (n, label = n) => `<button type="button" class="shc-page${n === p ? ' is-on' : ''}" data-sh-action="page" data-page="${n}"${n === p ? ' aria-current="page"' : ''}>${label}</button>`;
  const gap = '<span class="shc-page-gap" aria-hidden="true">…</span>';
  const st = Math.max(1, p - 2), en = Math.min(pages, p + 2);
  let html = p > 1 ? btn(p - 1, '← Précédent') : '';
  if (st > 1) html += btn(1) + (st > 2 ? gap : '');
  for (let i = st; i <= en; i++) html += btn(i);
  if (en < pages) html += (en < pages - 1 ? gap : '') + btn(pages);
  if (p < pages) html += btn(p + 1, 'Suivant →');
  return `<nav class="shc-pages" aria-label="Pagination">${html}</nav>`;
}

/**
 * Score « Recommandé » pour le tri intelligent.
 * Plus le score est élevé, plus l'item est pertinent pour le perso actif.
 * Le cœur du score vient de l'affinité avec l'équipement porté : famille et
 * nature d'arme, type d'armure et caractéristiques dominantes. Le gain réel,
 * le budget et le stock départagent ensuite les articles compatibles.
 */
function _shopItemRecommendScore(item, ctx) {
  const { char, remaining, profile } = ctx;
  if (!char) return 0;
  let score = 0;
  const prix = parseFloat(item.prix) || 0;
  const dispo = (item.dispo !== undefined && item.dispo !== '' && item.dispo !== null) ? parseInt(item.dispo) : null;
  const epuise = dispo === 0;
  if (epuise) score -= 1200;
  score += prix <= remaining ? 140 : -90;
  const comparison = _itemDeltas(item, char);
  if (!comparison.current && comparison.slot) score += 80;
  else if (comparison.gain > 0) score += Math.min(240, 70 + comparison.gain * 35);
  else if (comparison.gain < 0) score -= Math.min(220, Math.abs(comparison.gain) * 45);
  const candidate = _shopRecommendationCandidate(item);
  score += shopAffinityScore(candidate, profile);
  if (!_shopRecommendationCompatible(candidate, profile)) score -= 160;
  // Rareté
  const rare = _getRareteNum(item.rarete);
  if (rare > 0) score += Math.min(40, rare * 8);
  // Stock
  if (dispo === null || dispo < 0) score += 20;        // illimité = bonus léger
  else if (dispo >= 3) score += 30;
  else if (dispo > 0) score += 10;
  score += Math.min(15, prix / 50);
  return score;
}

function _shopWeaponNature(item = {}) {
  const explicit = _norm(item.nature);
  if (explicit.includes('mag')) return 'magique';
  if (explicit.includes('phy')) return 'physique';
  const family = resolveWeaponFamily(_weaponFormats, item);
  if (family?.isMagic === true) return 'magique';
  if (family?.isMagic === false) return 'physique';
  const legacy = _norm(`${item.format || ''} ${item.sousType || ''}`);
  if (legacy.includes('mag')) return 'magique';
  if (legacy.includes('phy')) return 'physique';
  return '';
}

function _shopRecommendationCandidate(item = {}) {
  const weapon = isWeaponLikeItem(item);
  const family = weapon ? resolveWeaponFamily(_weaponFormats, item) : null;
  const slot = _resolveSlotForItem(item) || '';
  return {
    kind: weapon ? 'weapon' : item.slotArmure ? 'armor' : 'other',
    slot,
    weaponFamily: weapon ? _norm(family?.label || _itemWeaponType(item)) : '',
    weaponNature: weapon ? _shopWeaponNature(item) : '',
    weaponHands: weapon ? _itemWeaponHands(item) : '',
    attackStat: weapon ? _normalizeStatKey(item.toucherStat || family?.defaults?.toucherStat || '') : '',
    armorType: item.slotArmure ? _norm(item.typeArmure) : '',
    statBonuses: Object.fromEntries(ITEM_STAT_META.map(meta => [meta.full, getItemStatBonus(item, meta.full)])),
  };
}

function _shopRecommendationCompatible(candidate = {}, profile = {}) {
  if (candidate.kind === 'weapon' && profile.weaponFamilies?.length) {
    if (!candidate.weaponFamily || !profile.weaponFamilies.includes(candidate.weaponFamily)) return false;
    if (candidate.weaponNature && profile.weaponNatures?.length && !profile.weaponNatures.includes(candidate.weaponNature)) return false;
  }
  if (candidate.kind === 'armor' && profile.armorType && candidate.armorType && candidate.armorType !== profile.armorType) return false;
  return true;
}

// Helper : template à utiliser pour rendre un item (priorité item.template,
// fallback cat.template, fallback 'classique').
function _resolveItemTemplate(item) {
  if (item?.template) return _normalizeShopTemplate(item.template);
  const cat = _cats.find(c => c.id === item?.categorieId);
  return _normalizeShopTemplate(cat?.template);
}

// ══════════════════════════════════════════════════════════════════════════════
// FILTRAGE — recherche temps réel + suggestions + tags, sans lecture Firestore
// ══════════════════════════════════════════════════════════════════════════════
// catId null = tous les articles visibles (vue « Tout »).
function _getBaseItems(catId) {
  const items = _visibleItems();
  if (!catId) return items;
  return catId === '__uncategorized__'
    ? items.filter(i => !_cats.find(c => c.id === i.categorieId))
    : items.filter(i => i.categorieId === catId);
}

function _itemSearchText(item = {}) {
  return _norm([
    item.nom,
    item.type,
    item.sousType,
    item.categorie,
    item.format,
    item.slotArmure,
    item.typeArmure,
    item.slotBijou,
    item.description,
    item.effet,
    ...(Array.isArray(item.traits) ? item.traits : []),
  ].filter(Boolean).join(' '));
}

function _rebuildShopSearchIndex() {
  _shopSearchText = new Map(_items.map(item => [item.id, _itemSearchText(item)]));
  _catalogById = new Map(_items.map(item => [item.id, item]));
}

function _getFilteredItems(catId) {
  let items = _getBaseItems(catId);

  // 🔎 Recherche
  const search = _norm(_filterSearch);
  if (search) {
    items = items.filter(i => _searchIncludes(_shopSearchText.get(i.id) ?? _itemSearchText(i), search));
  }

  // ⚡ Smart filters (cumulables en AND)
  items = _shopApplySmart(items);

  // 🏷️ Tags
  if (_filterTags.size > 0) {
    const tagGroups = _buildTagGroups(_getBaseItems(catId));
    const activeByGroup = new Map();

    for (const group of tagGroups) {
      const active = group.tags
        .filter(t => _filterTags.has(t.value))
        .map(t => t.value);

      if (active.length > 0) {
        activeByGroup.set(group.key, new Set(active));
      }
    }

    items = items.filter(i => {
      const iTags = _getItemTags(i);

      for (const [, groupVals] of activeByGroup) {
        if (![...groupVals].some(v => iTags.has(v))) return false;
      }

      return true;
    });
  }

  // 🔀 Tri
  if (!_filterSort || _filterSort === 'ordre') {
    // Toujours recalculer l'ordre manuel : les retours du cache Firestore et
    // les mises à jour partielles ne garantissent pas l'ordre du tableau reçu.
    // Vue « Tout » : regroupé par catégorie (ordre des catégories), puis manuel.
    if (catId) {
      items = [...items].sort(compareManualOrder);
    } else {
      const catRank = new Map(_cats.map((c, i) => [c.id, i]));
      const rank = it => catRank.has(it.categorieId) ? catRank.get(it.categorieId) : _cats.length;
      items = [...items].sort((a, b) => rank(a) - rank(b) || compareManualOrder(a, b));
    }
  } else {
    // Pour le tri "Recommandé", on précalcule les scores (évite N appels au getter)
    let recoScores = null;
    if (_filterSort === 'recommande') {
      const ctx = _shopSmartCtx();
      if (ctx.char) {
        recoScores = new Map(items.map(it => [it.id, _shopItemRecommendScore(it, ctx)]));
      } else {
        // Pas de perso actif → fallback rareté (impossible de scorer)
        recoScores = null;
      }
    }
    items = [...items].sort((a, b) => {
      switch (_filterSort) {
        case 'nom':
          return (a.nom || '').localeCompare(b.nom || '', 'fr', { sensitivity:'base' });
        case 'prix_asc':
          return (parseFloat(a.prix)||0) - (parseFloat(b.prix)||0);
        case 'prix_desc':
          return (parseFloat(b.prix)||0) - (parseFloat(a.prix)||0);
        case 'rarete':
          return _getRareteNum(b.rarete) - _getRareteNum(a.rarete);
        case 'recommande': {
          if (!recoScores) return _getRareteNum(b.rarete) - _getRareteNum(a.rarete);
          return (recoScores.get(b.id) || 0) - (recoScores.get(a.id) || 0);
        }
        default:
          return 0;
      }
    });
  }

  return items;
}

// Réorganisation manuelle (MJ) : dans une catégorie, en « Ordre manuel » →
// tous les articles sont affichés (pas de pagination) pour pouvoir les glisser.
function _isManualOrganizeMode() {
  return STATE.isAdmin && _view === 'items' && (!_filterSort || _filterSort === 'ordre');
}

// Type d'arme affiché/filtré : le format EST le type d'arme. Une ancienne arme
// (format « Arme 1M CaC Phy. ») est rangée sous son type saisi (sousType).
function _itemWeaponType(item) {
  if (!item.format && !item.sousType) return '';
  return resolveWeaponFamily(_weaponFormats, item)?.label || item.sousType || item.format || '';
}
function _itemWeaponHands(item) {
  return (item.format || item.sousType || item.mains) && isWeaponLikeItem(item) ? weaponHandsLabel(item) : '';
}

function _getItemTags(item) {
  const tags = new Set();

  const weaponType = _itemWeaponType(item);
  if (weaponType)      tags.add(`typeArme:${weaponType}`);
  const hands = _itemWeaponHands(item);
  if (hands)           tags.add(`mains:${hands}`);
  if (item.slotArmure) tags.add(`slotArmure:${item.slotArmure}`);
  if (item.typeArmure) tags.add(`typeArmure:${item.typeArmure}`);
  if (item.slotBijou)  tags.add(`slotBijou:${item.slotBijou}`);
  if (item.type)       tags.add(`type:${item.type}`);

  _getItemStatFilterKeys(item).forEach(key => tags.add(`stat:${key}`));

  const rareteNum = _getRareteNum(item.rarete);
  if (rareteNum) tags.add(`rarete:${RARETE_NAMES[rareteNum] || String(rareteNum)}`);

  const dispo = item.dispo !== undefined && item.dispo !== '' ? parseInt(item.dispo) : null;
  if (dispo !== null && dispo > 0) tags.add('dispo:En stock');
  if (dispo === null || dispo < 0) tags.add('dispo:Illimité');

  return tags;
}

function _buildTagGroups(items) {
  const uniq = arr => [...new Set(arr)].sort();
  // Ordre forcé pour certains groupes (sinon alpha). Type armure : ordre configuré par le MJ.
  const TYPE_ARMURE_ORDER = getArmorTypeOptions({ includeDisabled: true });
  const orderBy = (arr, ref) => [...new Set(arr)].sort((a, b) => {
    const ia = ref.indexOf(a), ib = ref.indexOf(b);
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b, 'fr');
  });
  const mk = (label, key, values, color) =>
    values.length ? { label, key, tags: values.map(v => ({ value: `${key}:${v}`, label: v, color })) } : null;

  const groups = [
    mk('Type d’arme', 'typeArme',   uniq(items.map(_itemWeaponType).filter(Boolean)), '#e8b84b'),
    mk('Maniement',   'mains',      uniq(items.map(_itemWeaponHands).filter(Boolean)), '#e8b84b'),
    mk('Emplacement', 'slotArmure', uniq(items.filter(i => i.slotArmure).map(i => i.slotArmure)), '#4f8cff'),
    mk('Type armure', 'typeArmure', orderBy(items.filter(i => i.typeArmure).map(i => i.typeArmure), TYPE_ARMURE_ORDER), '#4f8cff'),
    mk('Bijou',       'slotBijou',  uniq(items.filter(i => i.slotBijou).map(i => i.slotBijou)), '#c084fc'),
    mk('Type',        'type',       uniq(items.filter(i => i.type && !i.format && !i.slotArmure && !i.slotBijou).map(i => i.type)), 'var(--text-muted)'),
  ].filter(Boolean);

  const statKeys = ITEM_STATS
    .map(stat => stat.key)
    .filter(key => items.some(item => _getItemStatFilterKeys(item).includes(key)));

  if (statKeys.length) {
    groups.push({
      label: 'Stats',
      key: 'stat',
      tags: statKeys.map(key => {
        const visual = _statVisual(key);
        const stat = ITEM_STAT_BY_KEY[key];
        return {
          value: `stat:${key}`,
          label: stat?.short || visual.short,
          color: visual.color,
        };
      }),
    });
  }

  const raretes = uniq(items.map(i => _getRareteNum(i.rarete)).filter(Boolean));
  if (raretes.length) {
    groups.push({
      label: 'Rareté',
      key: 'rarete',
      tags: raretes.map(r => ({
        value: `rarete:${RARETE_NAMES[r] || String(r)}`,
        label: `${'★'.repeat(r)} ${RARETE_NAMES[r] || ''}`,
        color: _rareteColor(RARETE_NAMES[r]),
      })),
    });
  }

  if (items.some(i => {
    const d = i.dispo != null && i.dispo !== '' ? parseInt(i.dispo) : null;
    return d === null || d > 0;
  })) {
    groups.push({
      label: 'Dispo',
      key: 'dispo',
      tags: [
        { value: 'dispo:En stock', label: 'En stock', color: '#22c38e' },
        { value: 'dispo:Illimité', label: '∞ Illimité', color: '#22c38e' },
      ],
    });
  }

  return groups;
}

function _getShopChars() {
  return getVisibleCharacters();
}

// ══════════════════════════════════════════════════════════════════════════════
// SMART FILTERS — payable / boost / upgrade / stock / new
// Sélectionne automatiquement les articles pertinents pour le personnage actif :
//   • payable : prix ≤ or du personnage
//   • boost   : item donne un bonus > 0 sur la stat principale du perso
//   • upgrade : item ferait progresser le slot équivalent (stat principale OU CA)
//   • stock   : dispo > 0 ou illimité
//   • new     : flag créé côté admin (fallback : 14 derniers jours)
// ══════════════════════════════════════════════════════════════════════════════

// Stat "principale" déduite du personnage : la plus haute parmi For/Dex/Int.
// Si tie, on prend INT pour les casters (présence de deck_sorts).
function _shopPrimaryStat(c) {
  if (!c) return 'intelligence';
  const s = c.stats || {};
  const candidates = ['force', 'dexterite', 'intelligence', 'sagesse', 'constitution', 'charisme'];
  let best = candidates[0], bestVal = -Infinity;
  for (const k of candidates) {
    const v = (parseInt(s[k]) || 0) + (parseInt(c.statsBonus?.[k]) || 0);
    if (v > bestVal) { bestVal = v; best = k; }
  }
  return best;
}

function _shopRecommendationProfile(c) {
  if (!c) return { dominantStats: [], weaponFamilies: [], weaponNatures: [], weaponHands: [], armorBySlot: {}, armorType: '', summary: '' };
  const stats = ['force', 'dexterite', 'intelligence', 'sagesse', 'constitution', 'charisme']
    .map(key => ({ key, value: (parseInt(c.stats?.[key]) || 0) + (parseInt(c.statsBonus?.[key]) || 0) }))
    .sort((a, b) => b.value - a.value);
  const equipped = Object.entries(c.equipement || {}).filter(([, item]) => item?.nom);
  const weapons = equipped.map(([, item]) => item).filter(isWeaponLikeItem);
  const weaponFamilies = [...new Set(weapons.map(item => _norm(_itemWeaponType(item))).filter(Boolean))];
  const weaponNatures = [...new Set(weapons.map(_shopWeaponNature).filter(Boolean))];
  const weaponHands = [...new Set(weapons.map(_itemWeaponHands).filter(Boolean))];
  const armorBySlot = {};
  const armorLabels = new Map();
  equipped.forEach(([slot, item]) => {
    const type = _norm(item.typeArmure);
    if (!type) return;
    armorBySlot[slot] = type;
    const entry = armorLabels.get(type) || { label: item.typeArmure, count: 0 };
    entry.count += 1;
    armorLabels.set(type, entry);
  });
  const armorEntry = [...armorLabels.entries()].sort((a, b) => b[1].count - a[1].count)[0];
  const armorType = armorEntry?.[0] || '';
  const labels = [];
  if (weaponFamilies.length) labels.push(weaponFamilies.map(key => weapons.find(item => _norm(_itemWeaponType(item)) === key)).map(_itemWeaponType).filter(Boolean).join(' / '));
  if (weaponNatures.length === 1) labels.push(weaponNatures[0]);
  if (armorEntry?.[1]?.label) labels.push(armorEntry[1].label);
  labels.push(stats.slice(0, 2).map(entry => _statShort(entry.key)).filter(Boolean).join(' / '));
  return {
    dominantStats: stats.slice(0, 2).map(entry => entry.key),
    weaponFamilies,
    weaponNatures,
    weaponHands,
    armorBySlot,
    armorType,
    summary: labels.filter(Boolean).join(' · '),
  };
}

// Date d'expiration « nouveauté » en ms (0 si non défini). Gère Timestamp
// Firestore ({seconds}) ET number (ms) selon la source.
function _itemNewUntilMs(item) {
  const v = item?.newUntil;
  if (v == null) return 0;
  return v?.seconds ? v.seconds * 1000 : (parseInt(v) || 0);
}

function _shopItemMatchesSmart(item, kind, ctx) {
  const { char, primary, remaining } = ctx;
  switch (kind) {
    case 'fav': return _isFav(item.id);
    case 'payable': {
      if (!char) return false;
      return (parseFloat(item.prix) || 0) <= remaining;
    }
    case 'boost': {
      if (!char) return false;
      try { return getItemStatBonus(item, primary) > 0; } catch { return false; }
    }
    case 'stock': return !_itemBuyState(item, ctx).epuise;
    case 'new': {
      // Toggle admin (newUntil) = autoritatif dès qu'il a été défini (0 ou date).
      if (item.newUntil !== undefined && item.newUntil !== null) {
        return _itemNewUntilMs(item) > Date.now();
      }
      // Legacy : flag permanent OU heuristique createdAt 14 j (items jamais réenregistrés).
      if (item.isNew === true) return true;
      const ts = item.createdAt?.seconds ? item.createdAt.seconds * 1000 : (parseInt(item.createdAt) || 0);
      if (!ts) return false;
      return (Date.now() - ts) < 14 * 24 * 3600 * 1000;
    }
    case 'upgrade': {
      if (!char) return false;
      return _itemDeltas(item, char).gain > 0;
    }
  }
  return true;
}

function _shopSmartCtx() {
  const char = _getActiveShopChar();
  const gold = calcOr(char);
  return {
    char,
    primary: _shopPrimaryStat(char),
    profile: _shopRecommendationProfile(char),
    gold,
    remaining: _cartTotals(char).remaining,
  };
}

function _shopApplySmart(items) {
  if (!_smartFilters.size) return items;
  const ctx = _shopSmartCtx();
  const active = [..._smartFilters]
    .filter(k => ctx.char || !CHAR_SMART_KINDS.has(k));
  return items.filter(it => active.every(k => _shopItemMatchesSmart(it, k, ctx)));
}

function _getActiveShopChar() {
  const chars = _getShopChars();
  if (!chars.length) {
    _setShopCharId('');
    return null;
  }

  let active = chars.find(c => c.id === getShopCharId());

  if (!active) {
    // Pas de sélection en cours → perso favori (★ par défaut) du joueur, sinon premier
    active = getDefaultCharForUser(chars, STATE.user?.uid) || chars[0];
    _setShopCharId(active?.id || '');
  }

  return active || null;
}

// Revente d'un objet d'inventaire : prix de reprise + part de ses améliorations
// au tarif actuel (Gérer → Améliorations).
function _resaleCredit(invItem) {
  return (parseFloat(invItem?.prixVente) || 0) + upgradeResaleBonus(invItem, getUpgradeSettings());
}

function _shopBasketOwner(char) {
  return JSON.stringify([STATE.adventure?.id, STATE.user?.uid, char?.id]);
}

// Une reprise engage un exemplaire précis, pas le prochain objet porté au même emplacement.
function _tradeQuote(char, slot, indices = resolveEquippedInventoryIndices(char)) {
  const equipped = char?.equipement?.[slot];
  const index = equipped?.sourceInvIndex;
  if (index == null || index === '') return null;
  const invIndex = indices.get(slot);
  const item = Number.isInteger(invIndex) ? char?.inventaire?.[invIndex] : null;
  const credit = item ? _resaleCredit(item) : 0;
  if (!item || !(credit > 0)) return null;
  return { slot, item, invIndex, credit };
}

function _selectTrade(slot) {
  const trade = _tradeQuote(_getActiveShopChar(), slot);
  if (trade) _cartTrades.set(slot, { ...trade, signature: JSON.stringify(trade.item) });
}

function _tradeEntries(char = _getActiveShopChar()) {
  if (!char || !_cartTrades.size) return [];
  const indices = resolveEquippedInventoryIndices(char);
  return [..._cartTrades.values()].flatMap(prev => {
    const next = _tradeQuote(char, prev.slot, indices);
    const valid = next && next.invIndex === prev.invIndex && next.credit === prev.credit
      && JSON.stringify(next.item) === prev.signature;
    return valid ? [next] : [];
  });
}

function _cartLines() {
  if (!_cart.size) return [];
  const catalog = new Map(_visibleItems().map(item => [item.id, item]));
  return [..._cart].map(([id, qty]) => {
    const item = catalog.get(id);
    return item ? { id, item, qty, price: parseFloat(item.prix) || 0 } : null;
  }).filter(Boolean);
}

function _cartTotals(char = _getActiveShopChar()) {
  return shopCartTotals(calcOr(char), _cartLines(), _tradeEntries(char));
}

function _clearCart({ close = true } = {}) {
  _cart.clear();
  _cartTrades.clear();
  if (close) _cartOpen = false;
}

function _cartQty(itemId) { return Math.max(0, parseInt(_cart.get(itemId), 10) || 0); }

function _diceAverage(formula) {
  const match = String(formula || '').replace(/\s+/g, '').match(/^(\d*)d(\d+)([+-]\d+)?$/i);
  if (!match) return Number(formula) || 0;
  const count = parseInt(match[1] || '1', 10);
  const faces = parseInt(match[2], 10);
  const flat = parseInt(match[3] || '0', 10);
  return count * (faces + 1) / 2 + flat;
}

// ══════════════════════════════════════════════════════════════════════════════
// PRÉSENTATION D'UN ARTICLE — helpers partagés carte / ligne / fiche détail
// ══════════════════════════════════════════════════════════════════════════════
function _statVisual(statKey) {
  const key = _normalizeStatKey(statKey);

  const map = {
    force:        { color: '#ef4444', short: 'For'  },
    dexterite:    { color: '#22c55e', short: 'Dex' },
    intelligence: { color: '#60a5fa', short: 'Int' },
    sagesse:      { color: '#a78bfa', short: 'Sag' },
    constitution: { color: '#f59e0b', short: 'Con' },
    charisme:     { color: '#ec4899', short: 'Cha' },
  };

  return map[key] || {
    color: 'var(--text-dim)',
    short: _statShort(statKey) || '?',
  };
}

function _getStatBonusEntries(item = {}) {
  const parsed = shopDisplayStats(item);

  return ITEM_STATS
    .map(stat => {
      const val = parseInt(parsed[stat.store]) || 0;
      if (!val) return null;

      const visual = _statVisual(stat.key);

      return {
        short: stat.short,
        val,
        color: visual.color,
      };
    })
    .filter(Boolean);
}

function _getItemTraits(item) {
  if (Array.isArray(item.traits)) return item.traits.filter(Boolean);
  if (item.trait) return String(item.trait).split(',').map(t => t.trim()).filter(Boolean);
  return [];
}

function _traitPurchaseStatus(item, trait) {
  const recyclable = isTraitRecyclable(Array.isArray(item?.traits) ? item : { ...item, traits: _getItemTraits(item) }, trait);
  return {
    recyclable,
    label: recyclable ? 'Recyclable' : 'Non recyclable',
    explanation: recyclable
      ? 'Ce trait pourra être récupéré en démontant l’objet.'
      : 'Ce trait permanent ne peut être ni remplacé ni récupéré au démontage.',
  };
}

function _traitPurchasePill(item, trait, { detail = false, compact = false } = {}) {
  const status = _traitPurchaseStatus(item, trait);
  const label = compact ? String(trait).split(/\s*:\s+|\s+[–—]\s+/u)[0].trim() || trait : trait;
  return `<span class="shc-trait ${status.recyclable ? 'is-recyclable' : 'is-bound'}${detail ? ' is-detail' : ''}"
    title="${_esc(`${trait} — ${status.label}. ${status.explanation}`)}" aria-label="${_esc(`${trait}, ${status.label}`)}">
    ${_shopIcon(status.recyclable ? 'undo' : 'lock', 'shc-trait-mark')}<span class="shc-trait-name">${_esc(label)}</span>${detail ? `<small>${status.recyclable ? status.label : 'Permanent'}</small>` : ''}
  </span>`;
}

// Contexte commun à tous les articles d'un rendu (calculé une seule fois).
function _cardCtx() {
  const ctx = _shopSmartCtx();
  const owned = new Map();
  for (const entry of ctx.char?.inventaire || []) {
    if (entry?.itemId) owned.set(entry.itemId, (owned.get(entry.itemId) || 0) + 1);
  }
  return { ...ctx, owned, favs: _getFavs() };
}

// Stock : null = illimité (champ vide ou négatif).
function _itemDispo(item) {
  const raw = item.dispo !== undefined && item.dispo !== null && item.dispo !== '' ? parseInt(item.dispo) : null;
  return raw == null || Number.isNaN(raw) || raw < 0 ? null : raw;
}

function _itemBuyState(item, ctx) {
  return shopItemBuyState(item, ctx);
}

function _itemRarity(item) {
  const n = _getRareteNum(item.rarete);
  const name = n ? (RARETE_NAMES[n] || '') : '';
  return { n, name, color: n ? _rareteColor(name) : '' };
}

// Sous-titre : type d'arme + maniement, ou emplacement + type d'armure, ou type.
function _itemTypeChips(item) {
  const chips = [];
  const weaponType = _itemWeaponType(item);
  const hands = _itemWeaponHands(item);
  if (weaponType)      chips.push(weaponType);
  if (hands)           chips.push(hands);
  if (item.slotArmure) chips.push(item.slotArmure);
  if (item.typeArmure) chips.push(item.typeArmure);
  if (item.slotBijou)  chips.push(item.slotBijou);
  if (item.type && !chips.length) chips.push(item.type);
  return chips;
}

// Caractéristiques clés (dégâts, toucher, portée, CA).
function _itemFacts(item) {
  const facts = [];
  if (item.degats) {
    const arr = _getDegatsStats(item);
    facts.push({ lbl: 'Dégâts', val: `${item.degats}${arr.length ? ` + ${_formatDegatsStatsText(arr)}` : ''}`, cls: 'dmg' });
  }
  if (item.toucherStat) facts.push({ lbl: 'Toucher', val: _statShort(item.toucherStat), color: _statVisual(item.toucherStat).color });
  if (item.portee) facts.push({ lbl: 'Portée', val: item.portee });
  const ca = parseInt(item.ca) || 0;
  if (ca) facts.push({ lbl: 'CA', val: `${ca > 0 ? '+' : ''}${ca}`, cls: 'ca' });
  return facts;
}

// Écarts vs l'objet équipé au même emplacement. Les dégâts utilisent leur
// moyenne et sont pondérés à moitié dans le score de recommandation.
function _itemDeltas(item, char) {
  const slot = char ? _resolveSlotForItem(item) : null;
  if (!slot) return { slot: null, current: null, diffs: [], gain: 0 };
  const cur = (char.equipement || {})[slot] || null;
  const diffs = [];
  if (item.degats || cur?.degats) {
    const before = cur?.degats || '—';
    const after = item.degats || '—';
    const d = _diceAverage(item.degats) - _diceAverage(cur?.degats);
    if (before !== after) diffs.push({ lbl: 'Dégâts', before, after, d, dice: true });
  }
  ITEM_STAT_META.forEach(m => {
    let cb = 0, nb = 0;
    try { cb = cur ? getItemStatBonus(cur, m.full) : 0; } catch (err) { console.debug('[shop] bonus de stat d’objet', err); }
    try { nb = getItemStatBonus(item, m.full); } catch (err) { console.debug('[shop] bonus de stat d’objet', err); }
    if (nb !== cb) diffs.push({ lbl: m.short, before: cb, after: nb, d: nb - cb });
  });
  const curCa  = (parseInt(cur?.ca) || 0) + (parseInt(cur?.caBonus) || 0);
  const itemCa = (parseInt(item.ca) || 0) + (parseInt(item.caBonus) || 0);
  if (itemCa !== curCa) diffs.push({ lbl: 'CA', before: curCa, after: itemCa, d: itemCa - curCa });
  return { slot, current: cur, diffs, gain: shopUpgradeGain(diffs) };
}

// Bouton panier partagé carte ↔ liste ↔ fiche. Une ligne déjà ajoutée devient
// un stepper afin d'éviter l'ancienne modale de quantité.
function _buyBtnHtml(item, hasChar, st, { detail = false, compact = false } = {}) {
  const qty = _cartQty(item.id);
  const max = st.dispo == null ? 99 : st.dispo;
  if (qty) return `<div class="shc-step${detail ? ' is-detail' : ''}" data-sh-action="stop">
    <button type="button" data-sh-action="cartDec" data-id="${_esc(item.id)}" aria-label="Retirer un exemplaire">−</button>
    <b>${qty}</b>
    <button type="button" data-sh-action="cartInc" data-id="${_esc(item.id)}" aria-label="Ajouter un exemplaire"${qty >= max || st.prix > (_shopSmartCtx().remaining) ? ' disabled' : ''}>＋</button>
  </div>`;
  if (compact) {
    const hint = !hasChar ? 'Sélectionne un personnage pour acheter' : st.epuise ? 'Épuisé'
      : st.tropCher ? `Il manque ${_fmtOr(st.manque)} or` : `Ajouter ${_esc(item.nom || 'cet article')} au panier`;
    return `<button type="button" class="sh-pick-add" data-sh-action="cartInc" data-id="${_esc(item.id)}" aria-label="${hint}" title="${hint}"${!hasChar || st.tropCher || st.epuise ? ' disabled' : ''}>${_shopIcon('plus')}</button>`;
  }
  if (!hasChar)    return `<button type="button" class="shc-buy" disabled title="Sélectionne un personnage pour acheter">Ajouter</button>`;
  if (st.epuise)   return `<button type="button" class="shc-buy" disabled title="Cet article est épuisé">Épuisé</button>`;
  if (st.tropCher) return `<button type="button" class="shc-buy is-short" disabled title="Il te manque ${_fmtOr(st.manque)} or">Manque ${_fmtOr(st.manque)} or</button>`;
  return `<button type="button" class="shc-buy" data-sh-action="cartInc" data-id="${_esc(item.id)}">${_shopIcon('plus')}Ajouter</button>`;
}

function _tryBtnHtml(item) {
  return `<button type="button" class="shc-try" data-sh-action="openAtelier" data-id="${_esc(item.id)}" title="Essayer dans l’Atelier" aria-label="Essayer dans l’Atelier">${_shopIcon('wand')}</button>`;
}

function _adminItemBtns(item, st) {
  return `${st.epuise ? `<button type="button" class="shc-icon-btn" data-sh-action="restockItem" data-id="${_esc(item.id)}" title="Restocker +1" aria-label="Restocker +1">${_shopIcon('plus')}</button>` : ''}
    <button type="button" class="shc-icon-btn" data-sh-action="toggleItemVis" data-id="${_esc(item.id)}"
      title="${item.masque ? 'Rendre visible aux joueurs' : 'Masquer aux joueurs'}" aria-label="${item.masque ? 'Rendre visible' : 'Masquer'}">${_shopIcon(item.masque ? 'eyeOff' : 'eye')}</button>
    <button type="button" class="shc-icon-btn" data-sh-action="openItemModal" data-id="${_esc(item.id)}" title="Modifier l’article" aria-label="Modifier l’article">${_shopIcon('edit')}</button>
    <button type="button" class="shc-icon-btn" data-sh-action="deleteItem" data-id="${_esc(item.id)}" title="Supprimer l’article" aria-label="Supprimer l’article">${_shopIcon('trash')}</button>`;
}

// Visuels base64 différés : ~110 fonds de carte inlinés (~5 Mo) étaient analysés
// et décodés à chaque visite (~300 ms de gel). Le HTML ne porte qu'une clé ; le
// fond est posé quand la carte approche de l'écran (_hydrateShopVisuals).
const _shLazyVis = [];
const _shLazyVisKeys = new Map();
let _shVisObserver = null;
function _resetShopVisuals() {
  _shVisObserver?.disconnect();
  _shLazyVis.length = 0;
  _shLazyVisKeys.clear();
}
function _itemVisStyle(item) {
  if (!item.image) return '';
  let key = _shLazyVisKeys.get(item.image);
  if (key === undefined) { key = _shLazyVis.push(item.image) - 1; _shLazyVisKeys.set(item.image, key); }
  return ` data-sh-vis="${key}"`;
}
function _showShopVisual(el) {
  const url = _shLazyVis[+el.dataset.shVis];
  el.removeAttribute('data-sh-vis');
  if (url && el.isConnected) el.style.backgroundImage = `url(${JSON.stringify(String(url))})`;
}
function _hydrateShopVisuals() {
  // Repart de zéro à chaque rendu : les anciennes cartes ont quitté le DOM.
  _shVisObserver?.disconnect();
  const pending = document.querySelectorAll('#main-content [data-sh-vis]');
  if (!pending.length) return;
  if (typeof IntersectionObserver !== 'function') { pending.forEach(_showShopVisual); return; }
  _shVisObserver ||= new IntersectionObserver(entries => entries.forEach(entry => {
    if (!entry.isIntersecting) return;
    _shVisObserver.unobserve(entry.target);
    _showShopVisual(entry.target);
  }), { rootMargin: '600px' });
  pending.forEach(el => _shVisObserver.observe(el));
}

// Variables CSS de couleur : --rar (rareté) et --tint (couleur de catégorie,
// sinon rareté) pour le fond de la vignette sans image.
function _itemColorVars(rar, cat) {
  const tint = cat?.couleur || rar.color;
  return [rar.color && `--rar:${_esc(rar.color)}`, tint && `--tint:${_esc(tint)}`].filter(Boolean).join(';');
}

// ══════════════════════════════════════════════════════════════════════════════
// CARTE ARTICLE (vue grille)
// ══════════════════════════════════════════════════════════════════════════════
function _itemHighlights(item) {
  const facts = _itemFacts(item);
  const traits = _getItemTraits(item);
  const actions = Array.isArray(item.actions) ? item.actions.length : 0;
  const desc = item.effet || item.description || '';
  const tags = [
    ..._getStatBonusEntries(item).map(b => `<span class="shc-bonus" style="--stat:${b.color}">${_esc(b.short)} ${signed(b.val)}</span>`),
    ...traits.slice(0, 2).map(t => _traitPurchasePill(item, t, { compact:true })),
    traits.length > 2 ? `<span class="shc-trait is-more" title="${_esc(traits.slice(2).join(' · '))}">+${traits.length - 2}</span>` : '',
    actions ? `<span class="shc-action-count">${_shopIcon('wand')}${actions} action${actions === 1 ? '' : 's'}</span>` : '',
    item.hasReadableContent || item.readableContent ? `<span class="shc-action-count">${_shopIcon('book')}À lire</span>` : '',
  ].join('');
  return `${facts.length ? `<dl class="shc-facts">${facts.map(f => `<div class="shc-fact"><dt>${f.lbl}</dt><dd${f.color ? ` style="--stat:${f.color}"` : ''}>${_esc(f.val)}</dd></div>`).join('')}</dl>` : ''}
    ${desc && !facts.length ? `<p class="shc-card-desc">${_esc(desc)}</p>` : ''}
    ${tags ? `<div class="shc-card-tags">${tags}</div>` : ''}`;
}

// Une seule lecture des propriétés, quel que soit le format (rayon, grille ou liste).
function _renderCard(item, ctx, { showCat = false, sortable = false, row = false } = {}) {
  const cat = _cats.find(c => c.id === item.categorieId);
  const edit = STATE.isAdmin;
  const st = _itemBuyState(item, ctx);
  const rar = _itemRarity(item);
  const fav = ctx.favs.has(item.id);
  const cartQty = _cartQty(item.id);
  const owned = ctx.owned?.get(item.id) || 0;
  const slot = ctx.char && _resolveSlotForItem(item);
  const id = _esc(item.id);
  const nom = _esc(item.nom || 'Sans nom');
  const subtitle = [...new Set([..._itemTypeChips(item), ...(showCat && cat ? [cat.nom] : [])])].map(_esc).join(' · ');
  const stock = st.dispo == null ? (row ? '<span class="shc-stock" title="Stock illimité">∞</span>' : '')
    : st.epuise ? '<span class="shc-stock is-out">Épuisé</span>'
    : `<span class="shc-stock${st.dispo < 3 ? ' is-low' : ''}">${row ? st.dispo : `${st.dispo} en stock`}</span>`;
  const masked = edit && (item.masque || cat?.masquee);
  const selected = _bulkSelected.has(item.id);
  const fresh = _shopItemMatchesSmart(item, 'new', ctx);
  const mark = edit && _bulkMode
    ? `<button type="button" class="shc-card-select${selected ? ' is-on' : ''}" data-sh-action="bulkToggle" data-id="${id}" aria-pressed="${selected}" aria-label="Sélectionner ${nom}">${selected ? _shopIcon('check') : ''}</button>`
    : `<button type="button" class="shc-card-fav${fav ? ' is-on' : ''}" data-sh-action="toggleFav" data-id="${id}" aria-pressed="${fav}"
        title="${fav ? 'Retirer des favoris' : 'Ajouter aux favoris'}" aria-label="Favori : ${nom}">${_shopIcon('star')}</button>`;
  return `<article class="${row ? 'shc-row' : 'shc-card'}${_counterId === item.id ? ' is-current' : ''}${_comparedId === item.id ? ' is-compared' : ''}${st.epuise ? ' is-out' : ''}${masked ? ' is-masked' : ''}${cartQty ? ' is-in-cart' : ''}${_bulkMode ? ' is-bulk' : ''}${selected ? ' is-selected' : ''}${sortable ? ' sh-sortable-item' : ''}"
      style="${_itemColorVars(rar, cat)}" data-item-id="${id}" data-sh-action="openDetail" data-id="${id}"
      ${_counterId === item.id ? 'aria-current="true"' : ''} data-sh-key-card="item" tabindex="0" role="button" aria-label="${_bulkMode ? 'Sélectionner' : 'Ouvrir'} ${nom}">
    <div class="shc-card-vis${item.image ? ' has-img' : ''}"${_itemVisStyle(item)}>
      ${item.image ? '' : shopPicture(item, _resolveItemTemplate(item), cat)}
      ${fresh ? '<span class="shc-new-badge" title="Nouveauté" aria-label="Nouveauté"></span>' : ''}
    </div>
    <div class="shc-card-identity">
      <div class="shc-card-kicker">
        ${rar.n ? `<span class="shc-rar">${_esc(rar.name)}</span>` : ''}
        ${masked ? `<span class="shc-masked-eye" title="Masqué aux joueurs">${_shopIcon('eyeOff')}Masqué</span>` : ''}
        ${owned ? `<span class="shc-owned" title="Déjà dans ton inventaire">${_shopIcon('check')}Possédé${owned > 1 ? ` ×${owned}` : ''}</span>` : ''}
      </div>
      <div class="shc-card-name" title="${nom}">${nom}</div>
      ${subtitle ? `<div class="shc-card-type">${subtitle}</div>` : ''}
    </div>
    <div class="shc-card-controls">${mark}</div>
    <div class="shc-card-body">${_itemHighlights(item)}</div>
    <div class="shc-card-state">
      ${stock}
      ${edit && !_bulkMode ? `<div class="shc-card-admin" data-sh-action="stop">${_adminItemBtns(item, st)}</div>` : ''}
    </div>
    <div class="shc-card-foot">
      <span class="shc-price${st.tropCher && !st.epuise && !cartQty ? ' is-short' : ''}"><b>${_fmtOr(st.prix)}</b> or</span>
      <div class="shc-card-cta" data-sh-action="stop">
        ${slot ? _tryBtnHtml(item) : ''}
        ${_buyBtnHtml(item, !!ctx.char, st, { compact:row })}
      </div>
    </div>
  </article>`;
}

// ══════════════════════════════════════════════════════════════════════════════
// VUE LISTE — tableau dense : 1 ligne par article, colonnes alignées.
// L'en-tête est HORS du conteneur sortable (#sh-items-grid) pour ne pas
// décaler les index de drag.
// ══════════════════════════════════════════════════════════════════════════════
function _renderItemList(items, ctx, opts = {}, addTile = '') {
  return `<div class="shc-list${STATE.isAdmin ? ' shc-list--admin' : ''}">
    <div class="shc-row shc-row--head" aria-hidden="true">
      <span>Article</span><span>Propriétés et traits</span><span>Stock</span><span>Prix et achat</span>
    </div>
    <div class="shc-list-body${opts.sortable ? ' sh-sortable' : ''}" id="sh-items-grid">
      ${items.map(item => _renderCard(item, ctx, { ...opts, row: true })).join('')}${addTile}
    </div>
  </div>`;
}

// ── Comparaison d'équipement (boutique → fiche perso) ─────────────────────────
// Résout le slot d'équipement ciblé par un item boutique.
// Armes → 'Main principale' par défaut. Armures/bijoux → leur slot dédié.
function _resolveSlotForItem(item) {
  return resolveEquipmentSlotForItem(item);
}

// Passer par les mêmes projections que la fiche : PV/PM, maîtrise,
// attributs de dégâts et emplacements configurés par l’aventure.
function _buildSimEquipFromShop(slot, shopItem) {
  return {
    ...buildEquippedItemFromInventory(slot, { ...shopItem, itemId: shopItem.itemId || shopItem.id }, -1),
    image: shopItem.image || '', rarete: shopItem.rarete || '', template: shopItem.template || '',
  };
}

/** Simule un perso avec plusieurs slots overrides (map slot → shopItem|null).
 *  Si la valeur est null pour un slot → on retire l'équipement actuel. */
function _simulateCharWithBuild(c, slotMap) {
  const equip = { ...(c.equipement || {}) };
  Object.entries(slotMap || {}).forEach(([slot, item]) => {
    if (item === null) delete equip[slot];
    else if (item)     equip[slot] = _buildSimEquipFromShop(slot, item);
  });
  const statsBonus = computeEquipStatsBonus(equip);
  return { ...c, equipement: equip, statsBonus };
}

// Vente intégrée : revend l'objet d'inventaire actuellement équipé sur ce slot.
async function _sellCurrentEquipForShop(slot, draft = null) {
  const c = draft?.char || _getActiveShopChar();
  if (!c) return;
  const trade = _tradeQuote(c, slot);
  if (!trade) {
    if (!draft) showNotif('Cet équipement ne peut pas être repris.', 'error');
    return { ok:false };
  }
  const { invIndex, item: invItem, credit: prixVente } = trade;
  const itemNom = invItem.nom || 'cet objet';
  if (draft) {
    if (draft.tradeIndices.has(invIndex)) return { ok: true, duplicate: true };
    draft.tradeIndices.add(invIndex);
    draft.reprises += prixVente;
    draft.history.push(makeInventoryHistoryEntry('sell', invItem, 1, {
      ...inventoryHistoryActor(STATE.user),
      source: 'Boutique',
      note: `${prixVente} or`,
    }));
    if (invItem.itemId) {
      const shopItem = _items.find(item => item.id === invItem.itemId);
      if (_itemDispo(shopItem || {}) !== null) {
        draft.stockDeltas.set(invItem.itemId, (draft.stockDeltas.get(invItem.itemId) || 0) + 1);
      }
    }
    return { ok: true, credit: prixVente, invIndex, item: invItem };
  }
  const ok = await confirmModal(
    `Tu vas vendre l'objet équipé sur <strong>${_esc(slot)}</strong> :<br>
    <strong>${_esc(itemNom)}</strong>${prixVente ? ` pour <strong>${prixVente} or</strong>` : ''}.<br>
    Aucun achat ne sera effectué.`,
    {
      title: 'Vendre l’équipement porté',
      confirmLabel: 'Vendre cet objet',
      cancelLabel: 'Garder l’objet',
      icon: '💰',
    },
  );
  if (!ok) return;

  closeModalDirect();
  await sellInvItemFromShop(c.id, invIndex, { skipConfirm: true });
}
// La comparaison est indépendante du rayon. L’article affiché, lui, doit
// toujours faire partie des résultats visibles de la page courante.
function _publicItem(id) {
  const item = id && _catalogById.get(id);
  if (!item || (!STATE.isAdmin && (item.masque || _cats.some(c => c.id === item.categorieId && c.masquee)))) return null;
  return item;
}

function _chooseCounterItem({slice}) {
  if (!_publicItem(_comparedId)) _comparedId = null;
  if (!slice.some(item => item.id === _counterId)) _counterId = slice[0]?.id || null;
}

function _pinMessage() {
  const pinned = _publicItem(_comparedId);
  if (!pinned || _bulkMode) return '';
  return `${_shopIcon('swap')}<span>Comparer <b>${_esc(pinned.nom)}</b> avec un autre article</span>
    <button type="button" class="shc-link" data-sh-action="unpinItem">Terminer</button>`;
}

function _counterHtml() {
  if (_bulkMode) return _selectionSummary();
  const item = _publicItem(_counterId);
  if (item) return _renderDetailPanelHtml(item, true);
  return `<div class="shd-empty">${_shopIcon('bag')}<span>Aucun article à afficher</span></div>`;
}

function _counterKey() {
  return JSON.stringify([_counterId, _comparedId, _bulkMode]);
}

function _paintCounter() {
  const panel = document.getElementById('sh-inspector');
  if (!panel) return;
  const notice = document.getElementById('sh-pin');
  if (notice) notice.innerHTML = _pinMessage();
  document.querySelectorAll('#sh-items-results [data-item-id]').forEach(row => {
    const current = row.dataset.itemId === _counterId;
    row.classList.toggle('is-current', current);
    row.classList.toggle('is-compared', row.dataset.itemId === _comparedId);
    if (current) row.setAttribute('aria-current','true');
    else row.removeAttribute('aria-current');
  });
  const key = _counterKey();
  // Conserver la lecture pendant l’ajout au panier et les favoris.
  if (panel.dataset.view === key) _replaceShopPanel(panel, _counterHtml(), '.shc-detail-body');
  else {
    panel.dataset.view = key;
    panel.innerHTML = _counterHtml();
  }
}

function _pinItem(id) {
  if (!_publicItem(id)) return;
  _comparedId = id;
  if (_detailItemId) _closeShopItemDetail();
  else _paintCounter();
}

function _selectCounterItem(id) {
  _counterId = id;
  _paintCounter();
}

function _selectionSummary() {
  const list = _bulkSelectedItems();
  const masked = list.filter(item => item.masque || _catInfo(item.categorieId)?.masquee).length;
  return `<header class="sh-pair-head"><h2>Sélection (${list.length})</h2>
      <button type="button" class="shc-link" data-sh-action="bulkMode">Terminer</button></header>
    <div class="shc-detail-body">
      ${list.length ? `<p>${list.length - masked} en vente · ${masked} masqué${masked === 1 ? '' : 's'}</p>
        ${list.map(item => `<button type="button" class="sh-check-item" data-sh-action="bulkToggle" data-id="${_esc(item.id)}" title="Retirer de la sélection">
          <span>${_esc(item.nom)}</span><small>${_esc(_catInfo(item.categorieId)?.nom || 'Non classé')}</small>${_shopIcon('x')}</button>`).join('')}`
        : '<p>Sélectionne des articles pour les déplacer ou changer leur visibilité ensemble. Tu peux changer de rayon sans perdre la sélection.</p>'}
    </div>`;
}

function _pairRows(item) {
  const stock = _itemDispo(item);
  const traits = _getItemTraits(item);
  const actions = (Array.isArray(item.actions) ? item.actions : []).filter(Boolean);
  return new Map([
    ['Prix', `${_fmtOr(item.prix)} or`],
    ['Stock', stock == null ? 'Illimité' : stock === 0 ? 'Épuisé' : String(stock)],
    ['Rareté', _itemRarity(item).name],
    ['Type', _itemTypeChips(item).join(' · ')],
    ..._itemFacts(item).map(({lbl,val}) => [lbl, String(val)]),
    ..._getStatBonusEntries(item).map(b => [b.short, signed(b.val)]),
    ['Autres effets', _itemExtraEffects(item).map(effect => effect.text).join('\n')],
    ['Traits', traits.map(t => t + (_traitPurchaseStatus(item,t).recyclable ? ' · Recyclable' : ' · Permanent')).join('\n')],
    ['Actions', actions.map(act => act.nom || act.resume || 'Action').join('\n')],
    ['Effet', item.effet || item.description],
  ]);
}

function _compareTwoItems(a, b, docked) {
  const ctx = _cardCtx();
  const items = [a,b];
  const rows = items.map(_pairRows);
  const labels = [...new Set(rows.flatMap(r => [...r.keys()]))];
  const gap = (Number(b.prix) || 0) - (Number(a.prix) || 0);
  const delta = gap ? `${_fmtOr(Math.abs(gap))} or de ${gap > 0 ? 'plus' : 'moins'}` : 'Même prix';
  return `<header class="sh-pair-head"><h2>Comparaison</h2>
      <button type="button" class="shc-link" data-sh-action="unpinItem">Terminer</button>
      ${docked ? '' : _closeDetailButton()}
    </header>
    <div class="shc-detail-body">
      <div class="sh-pair-pieces">${items.map(item => `<div>
          <span>${_shopThumbnail(item, _catInfo(item.categorieId))}</span>
          <b>${_esc(item.nom)}</b></div>`).join('')}</div>
      <p class="sh-pair-gap"><b>${_esc(b.nom)}</b> · ${delta}</p>
      <table class="sh-pair-table" aria-label="Comparaison des articles">
        <thead><tr><th>Critère</th>${items.map(item => `<th scope="col">${_esc(item.nom)}</th>`).join('')}</tr></thead>
        <tbody>${labels.map(key => {
          const [one, two] = rows.map(r => r.get(key));
          if (!one && !two) return '';
          return `<tr class="${one === two ? 'equal' : 'different'}"><th scope="row">${_esc(key)}</th>
            <td>${_esc(one || '—')}</td><td>${_esc(two || '—')}</td></tr>`;
        }).join('')}</tbody>
      </table>
    </div>
    <div class="shc-detail-foot sh-pair-foot">${items.map(item => `<div role="group" aria-label="${_esc(item.nom)}">
      <small title="${_esc(item.nom)}">${_esc(item.nom)}</small>
      ${_buyBtnHtml(item, !!ctx.char, _itemBuyState(item, ctx), { detail:true })}</div>`).join('')}</div>`;
}

function _closeDetailButton() {
  return `<button type="button" class="shc-detail-close" data-sh-action="closeDetail" aria-label="Fermer">${_shopIcon('x')}</button>`;
}

function _itemExtraEffects(item) {
  const relations = Object.entries(damageProfileToRelations(item?.damageProfile || {}));
  const types = relations.length ? getDamageTypes() : [];
  return [
    ...['pvMaxBonus','pmMaxBonus','vitesseBonus','initiativeBonus','caBonus'].filter(key => Number(item?.[key])).map(key => ({
      text: `${({ pvMaxBonus:'PV', pmMaxBonus:'PM', vitesseBonus:'Vitesse', initiativeBonus:'Initiative', caBonus:'CA' })[key]} ${signed(item[key])}`,
      negative: Number(item[key]) < 0,
    })),
    ...Object.entries(item?.skillBonuses || {}).filter(([, value]) => Number(value)).map(([name, value]) => ({
      text: `${name} ${signed(value)}`,
      negative: Number(value) < 0,
    })),
    ...relations.map(([typeId, relationKey]) => {
      const relation = DAMAGE_RELATIONS.find(entry => entry.key === relationKey);
      const damageType = types.find(entry => entry.id === typeId);
      return {
        text: `${relation?.name || relationKey} ${(damageType?.label || typeId).toLowerCase()}`,
        color: _shopEditorRelationColor(relationKey),
      };
    }),
  ];
}

// Contenu public partagé : ni lecture du livre avant achat, ni commandes du MJ.
function _publicArticleDetails(item, st, readable = item.hasReadableContent || item.readableContent) {
  const traits = _getItemTraits(item);
  const bonuses = _getStatBonusEntries(item);
  const effects = _itemExtraEffects(item);
  const facts = [
    ..._itemFacts(item),
    { lbl: 'Stock', val: st.dispo == null ? 'Illimité' : st.epuise ? 'Épuisé' : String(st.dispo) },
    { lbl: 'Revente', val: `${_fmtOr(Math.round(st.prix * PRIX_VENTE_RATIO))} or` },
  ];
  const desc = item.effet || item.description || '';
  const actions = Array.isArray(item.actions) ? item.actions.filter(Boolean) : [];
  return `<div class="shc-detail-facts">${facts.map(fact => `<div><small>${_esc(fact.lbl)}</small><b${fact.color ? ` style="--stat:${fact.color}"` : ''}>${_esc(fact.val)}</b></div>`).join('')}</div>
      ${bonuses.length || effects.length ? `<div class="shc-detail-pills">${bonuses.map(b => `<span class="shc-bonus" style="--stat:${b.color}">${_esc(b.short)} ${b.val > 0 ? '+' : ''}${b.val}</span>`).join('')}${effects.map(effect =>
        `<span class="shc-bonus" style="--stat:${effect.color || (effect.negative ? 'var(--life)' : 'var(--action-text)')}">${_esc(effect.text)}</span>`).join('')}</div>` : ''}
      ${traits.length ? `<section class="shc-detail-traits"><div class="shc-detail-traits-head"><b>Traits</b></div><div class="shc-detail-pills">${traits.map(trait => _traitPurchasePill(item, trait, { detail: true })).join('')}</div><p>Un trait recyclable peut devenir un fragment au démontage. Un trait permanent ne peut être ni remplacé ni recyclé.</p></section>` : ''}
      ${desc ? `<p class="shc-detail-desc">${_esc(desc)}</p>` : ''}
      ${actions.length ? `<section class="shd-abilities"><div class="shc-detail-label">Actions de l’objet</div>${actions.map(action => _shopRenderActionCard(action, null)).join('')}</section>` : ''}
      ${readable ? `<span class="shd-book">${_shopIcon('book')}À lire après achat${item.readableTitle ? ` : ${_esc(item.readableTitle)}` : ''}</span>` : ''}`;
}

function _renderDetailPanelHtml(item = _publicItem(_detailItemId), docked = false) {
  if (!item) return '';
  const pinned = _publicItem(_comparedId);
  if (pinned && pinned.id !== item.id && !document.getElementById('shc-history')) {
    return _compareTwoItems(pinned, item, docked);
  }
  const ctx = _cardCtx();
  const cat = _cats.find(entry => entry.id === item.categorieId);
  const st = _itemBuyState(item, ctx);
  const rar = _itemRarity(item);
  const typeLine = [_esc(cat?.nom || ''), ..._itemTypeChips(item).map(_esc)].filter(Boolean).join(' · ');
  const owned = ctx.owned.get(item.id) || 0;
  const compare = ctx.char ? _itemDeltas(item, ctx.char) : { slot: null, current: null, diffs: [] };
  const trade = compare.slot ? _tradeEntries(ctx.char).find(entry => entry.slot === compare.slot) : null;
  const equipped = compare.current;
  const offer = compare.slot && _tradeQuote(ctx.char, compare.slot);
  const canTrade = !!offer;
  const sourceItem = offer?.item;
  const tradeCredit = offer?.credit;
  const compareHtml = compare.slot ? `<div class="shc-detail-section">
    <div class="shc-detail-label">Comparé à ton équipement</div>
    <div class="shc-compare">
      <div class="shc-compare-head">${_esc(compare.slot)} · <b>${equipped?.nom ? _esc(equipped.nom) : 'Emplacement libre'}</b></div>
      ${compare.diffs.length ? compare.diffs.map(diff => `<div class="shc-compare-row">
        <span>${_esc(diff.lbl)}</span><i>${_esc(diff.before)}</i><span>→</span><b>${_esc(diff.after)}</b>
        <em class="${diff.d > 0 ? 'is-up' : diff.d < 0 ? 'is-down' : ''}">${diff.d ? (diff.dice ? (diff.d > 0 ? '▲' : '▼') : `${diff.d > 0 ? '+' : ''}${diff.d}`) : '='}</em>
      </div>`).join('') : '<div class="shc-compare-empty">Caractéristiques principales équivalentes.</div>'}
      ${canTrade ? `<label class="shc-trade"><input type="checkbox" data-sh-action="cartTrade" data-sh-on="change" data-slot="${_esc(compare.slot)}"${trade ? ' checked' : ''}>
        <span><b>Revendre ${_esc(sourceItem.nom || equipped.nom)}</b><small>Crédité lors du paiement du panier</small></span><strong>+${_fmtOr(tradeCredit)} or</strong>
      </label>` : ''}
    </div>
  </div>` : '';

  return `<div class="shc-detail-body">
    <header class="shc-detail-hero" style="${_itemColorVars(rar, cat)}">
      <div class="shd-podium${item.image ? ' has-art' : ''}">
        <span class="shd-visual" aria-hidden="true">${_shopThumbnail(item, cat)}</span>
        <div class="shd-actions">
          ${docked ? '' : _closeDetailButton()}
          <button type="button" class="shc-detail-fav${_isFav(item.id) ? ' is-on' : ''}" data-sh-action="toggleFav" data-id="${_esc(item.id)}" aria-pressed="${_isFav(item.id)}" aria-label="Favori" title="${_isFav(item.id) ? 'Retirer des favoris' : 'Ajouter aux favoris'}">${_shopIcon('star')}</button>
        </div>
      </div>
      <div class="shd-heading">
        <div class="shd-status">
          ${rar.n ? `<span class="shc-rar">${_esc(rar.name)}</span>` : ''}
          ${owned ? `<span>Possédé ×${owned}</span>` : ''}
          ${(item.masque || cat?.masquee) && STATE.isAdmin ? '<span>Masqué</span>' : ''}
        </div>
        <h2>${_esc(item.nom || 'Article')}</h2>
        ${typeLine ? `<p>${typeLine}</p>` : ''}
      </div>
    </header>
      <div class="shd-actions-row">
        ${pinned?.id === item.id ? `<button type="button" class="shc-btn is-on" data-sh-action="unpinItem">${_shopIcon('check')}Épinglé</button>` :
          `<button type="button" class="shc-btn" data-sh-action="pinItem" data-id="${_esc(item.id)}" title="Garder cet article pour le comparer à un autre">${_shopIcon('swap')}Comparer</button>`}
        ${compare.slot ? `<button type="button" class="shc-btn" data-sh-action="tryFromDetail" data-id="${_esc(item.id)}">${_shopIcon('wand')}Essayer</button>` : ''}
        ${STATE.isAdmin ? `<div class="shd-manage">${_adminItemBtns(item, st)}
          <button type="button" class="shc-icon-btn" data-sh-action="copyArticle" data-id="${_esc(item.id)}" aria-label="Dupliquer l’article" title="Dupliquer l’article">${_shopIcon('copy')}</button>
        </div>` : ''}
      </div>
      ${_publicArticleDetails(item, st)}
      ${compareHtml}
    </div>
    ${_cartQty(item.id) ? `<button type="button" class="shd-review" data-sh-action="cartToggle">${_shopCartLabel(_cartTotals(ctx.char))}${_shopIcon('chevron')}</button>` : ''}
    <div class="shc-detail-foot">
      <span class="shc-price${st.tropCher && !_cartQty(item.id) ? ' is-short' : ''}"><b>${_fmtOr(st.prix)}</b> or</span>
      <span class="shc-detail-spacer"></span>
      ${_buyBtnHtml(item, !!ctx.char, st, { detail: true })}
    </div>`;
}

// Modifier une quantité sans déplacer le curseur ni perdre un clic sur « Payer ».
function _cartEditQty(input, event) {
  if (event.type === 'click' || _buyInProgress) return;
  const id = input.dataset.id;
  const line = _cartLines().find(entry => entry.id === id);
  if (!line) return;
  const panel = input.closest('.shc-cart-panel');
  const current = _cartTotals();
  const maxCost = line.price > 0 ? line.qty + Math.floor(current.remaining / line.price) : Infinity;
  const max = Math.min(_itemDispo(line.item) ?? 99, Math.max(line.qty, maxCost));
  const value = input.valueAsNumber;
  const valid = Number.isInteger(value) && value >= 1 && value <= max;
  if (!valid && event.type === 'input') {
    input.setAttribute('aria-invalid', 'true');
    panel.querySelector('.shc-cart-pay').disabled = true;
    return;
  }
  input.removeAttribute('aria-invalid');
  const qty = valid ? value : line.qty;
  if (!valid) {
    input.value = String(qty);
    showNotif(`Quantité attendue : de 1 à ${max} pour ce panier.`, 'error');
  }
  _cart.set(id, qty);
  const totals = _cartTotals();
  const pay = panel.querySelector('.shc-cart-pay');
  pay.disabled = totals.remaining < 0 || !totals.count;
  pay.innerHTML = _cartPayLabel(totals);
  panel.querySelector('.shc-cart-summary').innerHTML = _cartSummaryHtml(totals);
  input.closest('.shc-cart-line').querySelector('strong').textContent = `${_fmtOr(qty * line.price)} or`;
  for (const { id: key, qty: n, price, item } of _cartLines()) {
    const plus = panel.querySelector(`[data-sh-action="cartInc"][data-id="${CSS.escape(key)}"]`);
    if (plus) plus.disabled = n >= (_itemDispo(item) ?? 99) || price > totals.remaining;
  }
  if (event.type === 'change') {
    _syncShopPrices();
    const smart = document.getElementById('sh-smart');
    if (smart) smart.innerHTML = _renderSmartChips();
  }
}

function _shopThumbnail(item, cat) {
  return item.image ? `<img src="${_esc(item.image)}" alt="" decoding="async">` : shopPicture(item, _resolveItemTemplate(item), cat);
}

function _cartPayLabel(totals) {
  return `${_shopIcon('coin')}${totals.total < 0 ? 'Recevoir' : 'Payer'} ${_fmtOr(Math.abs(totals.total))} or`;
}

function _cartSummaryHtml(totals) {
  return `<div><span>Articles (${totals.count})</span><b>${_fmtOr(totals.articles)} or</b></div>
    ${totals.reprises ? `<div><span>Reprises</span><b class="is-up">−${_fmtOr(totals.reprises)} or</b></div>` : ''}
    <div class="is-total"><span>Total</span><b>${_fmtOr(totals.total)} or</b></div>
    <div class="${totals.remaining < 0 ? 'is-negative' : ''}"><span>Solde après achat</span><b>${_fmtOr(totals.remaining + totals.total)} → ${_fmtOr(totals.remaining)} or</b></div>
    ${totals.remaining < 0 ? `<p class="shc-cart-warning">Il manque ${_fmtOr(-totals.remaining)} or.</p>` : ''}`;
}

function _renderCartPanelHtml() {
  const char = _getActiveShopChar();
  const lines = _cartLines();
  const trades = _tradeEntries(char);
  const totals = _cartTotals(char);
  if (!lines.length && !trades.length) return `<div class="shc-cart-head"><h3>Panier</h3>
    <button type="button" class="shc-detail-close" data-sh-action="cartClose" aria-label="Fermer">${_shopIcon('x')}</button></div>
    <div class="shc-empty-cart">${_shopIcon('cart')}<strong>Ton panier est vide</strong>
    <span>Ajoute des articles pour ${_esc(char?.nom || 'ton personnage')} depuis le catalogue.</span>
    <button type="button" class="shc-btn" data-sh-action="cartBrowse">Parcourir la boutique</button></div>`;
  return `<div class="shc-cart-head"><h3><span>Panier</span><small>pour ${_esc(char?.nom || '—')}</small></h3>
      <button type="button" class="shc-cart-clear" data-sh-action="cartClear">Vider</button>
      <button type="button" class="shc-detail-close" data-sh-action="cartClose" aria-label="Fermer">${_shopIcon('x')}</button></div>
    <div class="shc-cart-lines">
      ${lines.map(({ item, qty, price }) => {
        const cat = _cats.find(c => c.id === item.categorieId);
        const id = _esc(item.id);
        const stock = _itemDispo(item);
        return `<div class="shc-cart-line" data-shop-line="${id}">
          <span class="shc-cart-thumb" style="${_itemColorVars(_itemRarity(item), cat)}">${_shopThumbnail(item, cat)}</span>
          <div class="shc-cart-item"><b>${_esc(item.nom || 'Article')}</b>
            <small>${_fmtOr(price)} or / unité${stock == null ? '' : ` · ${stock} en stock`}</small></div>
          <button type="button" class="shc-cart-remove" data-sh-action="cartDelete" data-id="${id}" aria-label="Retirer ${_esc(item.nom)} du panier" title="Retirer l’article">${_shopIcon('trash')}</button>
          <div class="shc-step">
            <button type="button" data-sh-action="cartDec" data-id="${id}" aria-label="Retirer un exemplaire">${_shopIcon('minus')}</button>
            <input type="number" inputmode="numeric" min="1" max="${stock ?? 99}" value="${qty}" data-sh-action="cartQty" data-id="${id}" aria-label="Quantité de ${_esc(item.nom)}">
            <button type="button" data-sh-action="cartInc" data-id="${id}" aria-label="Ajouter un exemplaire"${qty >= (stock ?? 99) || price > totals.remaining ? ' disabled' : ''}>${_shopIcon('plus')}</button>
          </div>
          <strong>${_fmtOr(price * qty)} or</strong>
        </div>`;
      }).join('')}
      ${trades.map(trade => {
        const names = equippedBuildNames(char, trade.invIndex);
        return `<div class="shc-cart-line is-trade"><span class="shc-cart-thumb">↺</span><span><b>Reprise : ${_esc(trade.item.nom || 'Équipement')}</b><small>${_esc(trade.slot)}</small>
          ${names.length ? `<small class="shc-cart-impact">Retiré de : ${_esc(names.join(', '))}</small>` : ''}</span>
        <button type="button" class="shc-cart-remove" data-sh-action="cartUntrade" data-slot="${_esc(trade.slot)}" aria-label="Annuler la reprise">${_shopIcon('x')}</button><strong>+${_fmtOr(trade.credit)} or</strong></div>`;
      }).join('')}
    </div>
    <div class="shc-cart-summary" aria-live="polite">${_cartSummaryHtml(totals)}</div>
    <div class="shc-cart-foot"><button type="button" class="shc-cart-pay" data-sh-action="cartPay"${totals.remaining < 0 || !totals.count || _buyInProgress ? ' disabled' : ''}>${_cartPayLabel(totals)}</button></div>`;
}

function _renderCommerceOverlays() {
  const detailOpen = !!(_detailItemId && _visibleItems().some(item => item.id === _detailItemId));
  const cartOpen = _cartOpen && !detailOpen;
  return `<div class="shc-commerce">
    <div class="shc-detail-scrim${detailOpen || cartOpen ? ' is-open' : ''}" data-sh-action="dismissPanel"></div>
    <aside class="shc-detail-sheet${detailOpen ? ' is-open' : ''}" id="shc-detail-sheet"${detailOpen ? '' : ' inert'} role="dialog" aria-modal="true" aria-label="Fiche article">${_renderDetailPanelHtml()}</aside>
    <section class="shc-cart-panel${cartOpen ? ' is-open' : ''}" id="shc-cart-panel" role="dialog" aria-modal="true" aria-label="Panier"${cartOpen ? '' : ' inert'}>${cartOpen ? _renderCartPanelHtml() : ''}</section>
  </div>`;
}

// Conserver la ligne d'action et le défilement dans le panier / la fiche.
function _replaceShopPanel(panel, html, bodySelector) {
  const active = panel.contains(document.activeElement) ? document.activeElement.dataset : null;
  const top = panel.querySelector(bodySelector)?.scrollTop || 0;
  panel.innerHTML = html;
  const body = panel.querySelector(bodySelector);
  if (body && top) body.scrollTop = top;
  if (!active?.shAction || (!panel.classList.contains('is-open') && panel.id !== 'sh-inspector')) return;
  const target = Array.from(panel.querySelectorAll('[data-sh-action]:enabled'))
    .find(el => el.dataset.shAction === active.shAction && el.dataset.id === active.id && el.dataset.slot === active.slot);
  (target || panel.querySelector('.shc-step button:enabled, .shc-buy:enabled') || panel.querySelector('.shc-detail-close'))?.focus({ preventScroll:true });
}

function _syncCommerceChrome({ bump = false } = {}) {
  const commerce = document.querySelector('.shc-commerce');
  const totals = _cartTotals();
  const trigger = document.getElementById('shc-cart-trigger');
  if (trigger) {
    trigger.setAttribute('aria-expanded', String(_cartOpen));
    trigger.innerHTML = _shopCartLabel(totals);
    if (bump) trigger.animate?.([{ opacity: .65 }, { opacity: 1 }], 160);
  }
  if (commerce) {
    const detailOpen = !!(_detailItemId && _visibleItems().some(item => item.id === _detailItemId));
    const scrim = commerce.querySelector('.shc-detail-scrim');
    const sheet = commerce.querySelector('#shc-detail-sheet');
    const history = commerce.querySelector('#shc-history');
    const panel = commerce.querySelector('.shc-cart-panel');
    if (_cartOpen) history?.remove();
    if (history) {
      history.inert = detailOpen;
      history.classList.toggle('is-open', !detailOpen);
    }
    scrim?.classList.toggle('is-open', detailOpen || _cartOpen || !!history);
    if (sheet) {
      sheet.classList.toggle('is-open', detailOpen);
      sheet.inert = !detailOpen;
      _replaceShopPanel(sheet, _renderDetailPanelHtml(), '.shc-detail-body');
    }
    if (panel) {
      const wasOpen = panel.classList.contains('is-open');
      panel.classList.toggle('is-open', _cartOpen);
      panel.inert = !_cartOpen;
      _replaceShopPanel(panel, _cartOpen ? _renderCartPanelHtml() : '', '.shc-cart-lines');
      if (_cartOpen && !wasOpen) panel.querySelector('.shc-detail-close')?.focus({ preventScroll:true });
      if (!_cartOpen && wasOpen && !detailOpen) trigger?.focus({ preventScroll:true });
    }
  }
  const char = _getActiveShopChar();
  const wallet = document.getElementById('sh-char-or-display');
  if (wallet) wallet.innerHTML = _shopWallet(calcOr(char), totals);
  const picked = document.querySelector('.sh-char-picker-option.is-active .sh-char-picker-gold');
  if (picked) picked.textContent = _fmtOr(calcOr(char)) + ' or';
  _paintCounter();
}

// Ne refiltrer le catalogue que si le budget en change l’ordre ou le contenu.
function _syncShopPrices() {
  const root = document.getElementById('sh-items-results');
  if (!root) return;
  if (_smartFilters.has('payable') || _filterSort === 'recommande') return _updateResults();
  const byId = new Map(_items.map(item => [item.id, item]));
  const ctx = _shopSmartCtx();
  root.querySelectorAll('[data-item-id]').forEach(row => {
    const item = byId.get(row.dataset.itemId);
    const action = row.querySelector('.shc-buy, .shc-step, .sh-pick-add');
    if (!item || !action) return;
    const compact = row.classList.contains('shc-row');
    const st = _itemBuyState(item, ctx);
    const qty = _cartQty(item.id);
    row.classList.toggle('is-in-cart', qty > 0);
    row.querySelector('.shc-price')?.classList.toggle('is-short', st.tropCher && !st.epuise && !qty);
    const focus = action.contains(document.activeElement) && document.activeElement.dataset.shAction;
    action.outerHTML = _buyBtnHtml(item, !!ctx.char, st, { compact });
    if (focus) {
      const next = row.querySelector(`[data-sh-action="${CSS.escape(focus)}"]:enabled`)
        || row.querySelector('.shc-step button:enabled, .shc-buy:enabled, .sh-pick-add:enabled');
      (next || row).focus({ preventScroll:true });
    }
  });
}

function _refreshCommerceUi(opts = {}) {
  const smart = document.getElementById('sh-smart');
  if (smart) smart.innerHTML = _renderSmartChips();
  if (opts.cart) _syncShopPrices();
  else if (_shopSection === 'shop') _updateResults();
  _syncCommerceChrome(opts);
}

let _itemOpener = null;
function openShopItemDetail(itemId, opener = null) {
  if (!_publicItem(itemId)) return;
  const panel = document.getElementById('sh-inspector');
  const fromCounter = !opener || opener.closest('#sh-items-results');
  if (panel?.offsetWidth && fromCounter && !_bulkMode) {
    _selectCounterItem(itemId);
    return;
  }
  if (fromCounter) _counterId = itemId;
  _itemOpener = opener || document.activeElement;
  _cartOpen = false;
  _detailItemId = itemId;
  _syncCommerceChrome();
  document.querySelector('#shc-detail-sheet .shc-detail-close')?.focus({ preventScroll:true });
}

function _closeShopItemDetail() {
  if (!_detailItemId) return;
  _detailItemId = null;
  _syncCommerceChrome();
  const target = _itemOpener?.isConnected ? _itemOpener : document.getElementById('sh-search');
  target?.focus({ preventScroll:true });
  _itemOpener = null;
}

// ══════════════════════════════════════════════════════════════════════════════
// SÉLECTEUR PERSONNAGE
// ══════════════════════════════════════════════════════════════════════════════
function shopSetChar(charId) {
  if (_buyInProgress) return;
  const changed = charId !== getShopCharId();
  _setShopCharId(charId);
  if (changed) {
    _clearCart();
    _detailItemId = null;
  }
  if (_shopSection === 'artisan' && changed) _artisanNeedsReset = true;
  const c  = STATE.characters?.find(x => x.id === charId);
  const or = calcOr(c);
  const valEl = document.getElementById('sh-char-or-value');
  if (valEl) valEl.textContent = or;
  renderShop();
}

// ══════════════════════════════════════════════════════════════════════════════
// ACHAT — préparation pure puis commit atomique personnage + stocks.
// ══════════════════════════════════════════════════════════════════════════════
function _newPurchaseDraft(char) {
  return {
    char,
    inventory: Array.isArray(char?.inventaire) ? [...char.inventaire] : [],
    history: [],
    stockDeltas: new Map(),
    tradeIndices: new Set(),
    removedIndices: [],
    articles: 0,
    reprises: 0,
    count: 0,
  };
}

function _applyPurchase(char, item, qty, draft = _newPurchaseDraft(char)) {
  qty = Math.max(1, parseInt(qty, 10) || 1);
  const dispo = _itemDispo(item);
  if (!char || !item?.id) return { ok: false, error: 'Achat invalide', draft };
  if (dispo !== null && dispo < qty) return { ok: false, error: `Stock insuffisant pour « ${item.nom || 'Article'} »`, draft };

  const prix = parseFloat(item.prix) || 0;
  const invItem = shopItemToInvEntry(item, {
    source: 'boutique',
    template: _resolveItemTemplate(item),
    prixAchat: prix,
    prixVente: Math.round(prix * PRIX_VENTE_RATIO),
  });
  for (let i = 0; i < qty; i++) draft.inventory.push({ ...invItem });
  draft.history.push(makeInventoryHistoryEntry('add', invItem, qty, {
    ...inventoryHistoryActor(STATE.user),
    source: 'Boutique',
    note: `${prix * qty} or`,
  }));
  draft.articles += prix * qty;
  draft.count += qty;
  if (dispo !== null) draft.stockDeltas.set(item.id, (draft.stockDeltas.get(item.id) || 0) - qty);
  return { ok: true, draft, total: prix * qty };
}

function _accountPayloadForPurchase(char, delta, reason) {
  return buildGoldAccount(char, [{ delta, reason }]);
}

function _shopEquipmentRemoval(c, removed) {
  if (!removed.length) return { patch:{} };
  const { equipement, statsBonus, changed, removedSlots, builds } = syncInventoryLoadouts(c, removed);
  const patch = changed ? { equipement, statsBonus } : {};
  if (builds) patch.builds = characterBuildsForStorage({ ...c, ...patch, builds });
  return { patch, builds, removedSlots };
}

async function _commitPurchaseDraft(draft, { toast = true } = {}) {
  const char = draft?.char;
  if (!char || !draft.count) return { ok: false, error: 'Panier vide' };
  const total = draft.articles - draft.reprises;
  if (calcOr(char) - total < 0) return { ok: false, error: `Il manque ${_fmtOr(total - calcOr(char))} or` };

  const removed = [...draft.tradeIndices].sort((a, b) => a - b);
  if (removed.length) {
    const removedSet = new Set(removed);
    draft.inventory = draft.inventory.filter((_, index) => !removedSet.has(index));
  }
  const equipment = _shopEquipmentRemoval(char, removed);
  const historyPatch = inventoryHistoryPayload(char, draft.history);
  const compte = _accountPayloadForPurchase(char, -total, `Achat : ${plural(draft.count, 'article')}`);
  const payload = {
    inventaire: draft.inventory,
    inventoryHistory: historyPatch.inventoryHistory,
    compte,
    ...equipment.patch,
    // Fiche alourdie par d'anciennes copies de portraits PNJ (> 1 Mio) :
    // l'achat l'allège dans la même écriture, sans attendre la migration.
    ...relationsCompactionPatch(char),
  };
  const updates = [{ col: 'characters', id: char.id, data: payload }];
  draft.stockDeltas.forEach((delta, itemId) => {
    const shopItem = _items.find(item => item.id === itemId);
    const dispo = _itemDispo(shopItem || {});
    if (dispo !== null) updates.push({ col: 'shop', id: itemId, data: { dispo: Math.max(0, dispo + delta) } });
  });

  try {
    await batchUpdateInCol(updates);
  } catch (error) {
    return { ok: false, error: error?.message || 'Le paiement n’a pas été appliqué' };
  }

  Object.assign(char, payload);
  if (equipment.builds) char.builds = equipment.builds;
  draft.stockDeltas.forEach((delta, itemId) => {
    const shopItem = _items.find(item => item.id === itemId);
    const dispo = _itemDispo(shopItem || {});
    if (shopItem && dispo !== null) shopItem.dispo = Math.max(0, dispo + delta);
  });
  if (toast) {
    const money = total >= 0 ? `−${_fmtOr(total)}` : `+${_fmtOr(Math.abs(total))}`;
    showNotif(`${plural(draft.count, 'article')} ajouté${draft.count > 1 ? 's' : ''} à l’inventaire · ${money} or`, 'success');
  }
  return { ok: true, total, count: draft.count, newBalance: calcOr(char) };
}

function _cartAdd(itemId) {
  if (_buyInProgress) return;
  const char = _getActiveShopChar();
  const item = _items.find(entry => entry.id === itemId);
  if (!char) { showNotif('Sélectionne un personnage.', 'error'); return; }
  if (!item || (!STATE.isAdmin && !_visibleItems().some(entry => entry.id === itemId))) return;
  const qty = _cartQty(itemId);
  const state = _itemBuyState(item, _shopSmartCtx());
  if (state.epuise || (state.dispo !== null && qty >= state.dispo)) { showNotif('Stock insuffisant.', 'error'); return; }
  if (state.tropCher) { showNotif(`Il manque ${_fmtOr(state.manque)} or.`, 'error'); return; }
  _cart.set(itemId, qty + 1);
  _refreshCommerceUi({ cart:true, bump:true });
}

function _cartRemove(itemId) {
  if (_buyInProgress) return;
  const qty = _cartQty(itemId) - 1;
  if (qty > 0) _cart.set(itemId, qty); else _cart.delete(itemId);
  if (!_cart.size) _cartTrades.clear();
  _refreshCommerceUi({ cart:true });
}

async function _payCart() {
  if (_buyInProgress) return;
  const char = _getActiveShopChar();
  if (!char || _shopBasketOwner(char) !== _basketOwner) {
    _clearCart();
    showNotif('Le personnage actif a changé. Vérifie ton panier.', 'warning');
    await renderShop();
    return;
  }
  const lines = _cartLines();
  const trades = _tradeEntries(char);
  if (_cartTrades.size !== trades.length || lines.length !== _cart.size) {
    const slots = new Set(trades.map(t => t.slot));
    for (const slot of _cartTrades.keys()) if (!slots.has(slot)) _cartTrades.delete(slot);
    const visible = new Set(lines.map(line => line.id));
    for (const id of _cart.keys()) if (!visible.has(id)) _cart.delete(id);
    _refreshCommerceUi({ cart:true });
    showNotif('Le catalogue ou ton équipement a changé. Vérifie le panier avant de régler.', 'warning');
    return;
  }
  if (!lines.length) return;
  const draft = _newPurchaseDraft(char);
  try {
    _buyInProgress = true;
    _syncCommerceChrome();
    for (const trade of trades) {
      const result = await _sellCurrentEquipForShop(trade.slot, draft);
      if (!result?.ok) { showNotif('La reprise n’est plus disponible.', 'warning'); return; }
    }
    for (const { item, qty } of lines) {
      const applied = _applyPurchase(char, item, qty, draft);
      if (!applied.ok) { showNotif(applied.error, 'error'); return; }
    }
    const result = await _commitPurchaseDraft(draft);
    if (!result.ok) { showNotif(result.error, 'error'); return; }
    _clearCart();
    _detailItemId = null;
    _refreshCommerceUi();
    if (_shopSection === 'atelier' || _shopSection === 'artisan') await renderShop();
  } finally {
    _buyInProgress = false;
    _syncCommerceChrome();
  }
}

let _buyInProgress = false;
async function confirmBuyItem(itemId, directQty) {
  if (_buyInProgress) return;
  try {
    _buyInProgress = true;
    const item = _items.find(i => i.id === itemId);
    const char = _getActiveShopChar();
    if (!item || !char) return { ok: false };
    const qty = directQty != null
      ? Math.max(1, parseInt(directQty) || 1)
      : Math.max(1, parseInt(document.getElementById('buy-qty')?.value)||1);
    const draft = _newPurchaseDraft(char);
    const applied = _applyPurchase(char, item, qty, draft);
    if (!applied.ok) { showNotif(applied.error, 'error'); return applied; }
    const result = await _commitPurchaseDraft(draft, { toast: false });
    if (!result.ok) { showNotif(result.error, 'error'); return result; }
    if (directQty == null) closeModalDirect();
    showNotif(`×${qty} « ${item.nom} » ajouté${qty > 1 ? 's' : ''} à l’inventaire · −${_fmtOr(result.total)} or`, 'success');
    if (_shopSection === 'shop') _refreshCommerceUi();
    return result;
  } catch (e) { notifySaveError(e); }
  finally { _buyInProgress = false; }
}

// ── Historique boutique : achats & ventes du personnage courant ──────────────
// Source : c.inventoryHistory (déjà alimenté par l'achat `add` et la vente
// `sell`). Chaque ligne rouvre la fiche de l'objet si l'article existe encore.
// Délègue au helper partagé (robuste aux horodatages absents/Timestamp).
function _shHistoryTimeAgo(ts) {
  return timeAgo(ts, { prefix: 'il y a ', maxDays: 30 });
}

const _SH_HIST_KINDS = { buy:'Achat', sell:'Vente', add:'Autre ajout' };

function _shHistKind(e) {
  if (e.type === 'sell') return 'sell';
  return e.source === 'Boutique' ? 'buy' : 'add';
}

// Le journal lit uniquement les mouvements déjà chargés sur les personnages.
function _shHistoryBuild(filter) {
  const chars = STATE.characters || [];
  const isAll = STATE.isAdmin && filter === '__all';
  const character = chars.find(ch => ch.id === (STATE.isAdmin ? filter : getShopCharId()));
  if (!isAll && !character) return '';
  const owners = isAll ? chars : [character];
  const entries = owners.flatMap(ch => inventoryHistoryEntries(ch.inventoryHistory)
    .filter(e => e.type === 'add' || e.type === 'sell')
    .map(e => ({ ...e, owner:ch, kind:_shHistKind(e) })))
    .sort((a,b) => (Number(b.at) || 0) - (Number(a.at) || 0));
  const recent = entries.slice(0, 300);
  const items = new Map(_visibleItems().map(it => [it.id, it]));
  const scope = isAll ? 'Toute la campagne' : character.nom || 'Personnage';
  const allIcon = `<span class="sh-hist-all">${_shopIcon('rows')}</span>`;
  const avatar = ch => characterAvatarHtml(ch, { size:28, className:'sh-hist-av', title:false });
  const picker = STATE.isAdmin && chars.length ? `
    <details class="sh-hist-picker">
      <summary>${isAll ? allIcon : avatar(character)}<strong>${_esc(scope)}</strong>${_shopIcon('down')}</summary>
      <div class="sh-hist-pick-menu">
        ${chars.length > 6 ? `<label class="sh-hist-query">${_shopIcon('search')}<input type="search" placeholder="Rechercher un personnage…" aria-label="Rechercher un personnage" data-sh-action="histPickSearch" data-sh-on="input" autocomplete="off"></label>` : ''}
        <button type="button" class="sh-hist-pick-opt" data-sh-action="historyScope" data-scope="__all" aria-pressed="${isAll}">
          ${allIcon}<strong>Toute la campagne</strong><small>${chars.length}</small>
        </button>
        ${[...chars].sort((a,b) => String(a.nom || '').localeCompare(b.nom || '', 'fr')).map(ch => `
          <button type="button" class="sh-hist-pick-opt" data-sh-action="historyScope" data-scope="${_esc(ch.id)}" data-name="${_esc(ch.nom || '')}" aria-pressed="${!isAll && ch.id === filter}">
            ${avatar(ch)}<strong>${_esc(ch.nom || 'Personnage')}</strong><small>${_fmtOr(calcOr(ch))} or</small>
          </button>`).join('')}
      </div>
    </details>` : '';
  const filters = [['all','Tout'],['buy','Achats'],['sell','Ventes'],['add','Autres']];
  const rows = recent.map(e => {
    const item = items.get(e.itemId);
    const qty = Math.max(1, parseInt(e.qty,10) || 1);
    const name = e.name || item?.nom || 'Objet';
    const src = e.image || item?.image;
    const time = _shHistoryTimeAgo(e.at);
    const owner = isAll ? e.owner.nom || 'Personnage' : '';
    const caption = [owner, e.kind === 'add' && e.source, time].filter(Boolean).join(' · ');
    const date = Number(e.at) ? new Date(Number(e.at)).toLocaleString('fr-FR') : '';
    return `<button type="button" class="sh-hist-row" data-kind="${e.kind}" data-name="${_esc([name, owner, e.source].join(' '))}"
        ${item ? `data-sh-action="historyOpenItem" data-id="${_esc(e.itemId)}"` : 'disabled'}>
      <span class="sh-hist-media">${src ? `<img loading="lazy" decoding="async" src="${_esc(src)}" alt="">` : shopPicture(item || { nom:name }, item ? _resolveItemTemplate(item) : '')}</span>
      <span class="sh-hist-main">
        <span class="sh-hist-meta" title="${_esc(date)}"><b>${_SH_HIST_KINDS[e.kind]}</b> · ${_esc(caption)}</span>
        <strong>${_esc(name)}${qty > 1 ? ` × ${qty}` : ''}</strong>
        ${item ? '' : '<small>Hors catalogue</small>'}
      </span>
      ${e.note ? `<span class="sh-hist-note">${_esc(e.note)}</span>` : ''}
      ${item ? _shopIcon('chevron') : ''}
    </button>`;
  }).join('');
  return `<header class="shc-cart-head">
      <h2>Historique${!picker ? `<small>${_esc(scope)}</small>` : ''}</h2>
      <button type="button" class="shc-detail-close" data-sh-action="dismissPanel" aria-label="Fermer l’historique">${_shopIcon('x')}</button>
    </header>
    <div class="sh-hist-filters">
      ${picker}
      ${rows ? `<label class="sh-hist-query">${_shopIcon('search')}<input type="search" data-sh-action="historySearch" data-sh-on="input" placeholder="Objet, origine${isAll ? ', personnage' : ''}…" aria-label="Filtrer l’historique" autocomplete="off"></label>
      <div class="sh-hist-kinds" role="group" aria-label="Nature du mouvement">
        ${filters.map(([key,label]) => `<button type="button" data-sh-action="historyKind" data-filter="${key}" aria-pressed="${key === 'all'}">${label} <small>${key === 'all' ? recent.length : recent.filter(e => e.kind === key).length}</small></button>`).join('')}
      </div>` : ''}
    </div>
    <div class="sh-hist-list">
      ${rows}
      <div class="sh-hist-empty"${rows ? ' hidden' : ''}>${_shopIcon('history')}
        <strong>${rows ? 'Aucun résultat' : 'Aucun mouvement'}</strong>
        ${rows ? 'Change le filtre ou la recherche.' : 'Les achats, ventes et autres ajouts apparaîtront ici.'}
      </div>
    </div>
    ${entries.length > recent.length ? `<small class="sh-hist-limit">Les ${recent.length} derniers mouvements sont affichés.</small>` : ''}`;
}

function _filterShopHistory(filter) {
  const panel = document.getElementById('shc-history');
  if (!panel) return;
  const query = panel.querySelector('[data-sh-action="historySearch"]').value.trim();
  const kind = filter || panel.querySelector('[data-filter][aria-pressed=true]').dataset.filter;
  let count = 0;
  panel.querySelectorAll('[data-filter]').forEach(btn => btn.setAttribute('aria-pressed', String(kind === btn.dataset.filter)));
  panel.querySelectorAll('.sh-hist-row').forEach(row => {
    row.hidden = (kind !== 'all' && kind !== row.dataset.kind) || !_searchIncludes(row.dataset.name, query);
    if (!row.hidden) count++;
  });
  panel.querySelector('.sh-hist-empty').hidden = count > 0;
  panel.querySelector('.sh-hist-list').scrollTop = 0;
}

export function openShopHistory(scope) {
  const sheet = document.getElementById('shc-detail-sheet');
  if (!sheet) return;
  const html = _shHistoryBuild(scope || _getActiveShopChar()?.id || '__all');
  if (!html) { showNotif('Sélectionne un personnage pour voir son historique.', 'error'); return; }
  let panel = document.getElementById('shc-history');
  if (!panel) {
    panel = document.createElement('section');
    panel.id = 'shc-history';
    panel.className = 'shc-detail-sheet sh-hist-panel is-open';
    panel.setAttribute('role','dialog');
    panel.setAttribute('aria-modal','true');
    panel.setAttribute('aria-label','Historique de la boutique');
    sheet.before(panel);
  }
  panel.innerHTML = html;
  _syncCommerceChrome();
  panel.querySelector(scope ? '.sh-hist-picker summary' : '.shc-detail-close')?.focus({ preventScroll:true });
}

function _dismissShopPanel() {
  if (_detailItemId) { _closeShopItemDetail(); return; }
  const history = document.getElementById('shc-history');
  if (history) {
    history.remove();
    document.querySelector('[data-sh-action="openShopHistory"]')?.focus({ preventScroll:true });
  }
  _cartOpen = false;
  _syncCommerceChrome();
}

export async function restockShopItem(itemId) {
  const shopItem = _items.find(i => i.id === itemId);
  if (!shopItem) return;
  const cur = shopItem.dispo !== undefined && shopItem.dispo !== '' ? parseInt(shopItem.dispo) : null;
  if (cur !== null && cur >= 0) {
    await updateInCol('shop', itemId, { dispo: cur + 1 });
    shopItem.dispo = cur + 1;
  }
}

// MJ : bascule la visibilité d'un article aux joueurs (un clic, sans modale).
// Retourne le nouvel état `masque` pour le feedback appelant.
export async function toggleShopItemVisibility(itemId) {
  const shopItem = _items.find(i => i.id === itemId);
  if (!shopItem) return null;
  const next = !shopItem.masque;
  await updateInCol('shop', itemId, { masque: next });
  shopItem.masque = next;
  return next;
}

// ══════════════════════════════════════════════════════════════════════════════
// VENDRE un item de l'inventaire (appelé depuis characters.js)
// ══════════════════════════════════════════════════════════════════════════════
export async function sellInvItemFromShop(charId, invIndex, opts = {}) {
  try {
    const c = STATE.characters?.find(x => x.id === charId);
    if (!c) return;

    const inv  = Array.isArray(c.inventaire) ? [...c.inventaire] : [];
    const item = inv[invIndex];
    if (!item) return;

    const prixVente = _resaleCredit(item);
    const itemNom   = item.nom || 'cet objet';

    if (!opts.skipConfirm && !await confirmModal(`Vendre "${_esc(itemNom)}" pour ${prixVente} or ?`, { title: 'Confirmation de vente' })) return;

    if (item.itemId) {
      const shopItem = await import('../data/firestore.js').then(m => m.getDocData('shop', item.itemId)).catch(()=>null);
      if (shopItem) {
        const curDispo = shopItem.dispo !== undefined && shopItem.dispo !== '' ? parseInt(shopItem.dispo) : null;
        if (curDispo !== null && curDispo >= 0) {
          await updateInCol('shop', item.itemId, { dispo: curDispo + 1 });
          const si = _items.find(i => i.id === item.itemId);
          if (si) si.dispo = curDispo + 1;
        }
      }
    }

    inv.splice(invIndex, 1);
    const equipSync = _shopEquipmentRemoval(c, [invIndex]);
    const historyPatch = inventoryHistoryPayload(c, makeInventoryHistoryEntry('sell', item, 1, {
      ...inventoryHistoryActor(STATE.user),
      source: 'Boutique',
      note: `${prixVente} or`,
    }));
    const extraPayload = { inventaire: inv, ...historyPatch, ...equipSync.patch };

    const res = await useGold(charId, +prixVente, `Vente : ${itemNom}`, {
      charObj: c,
      extraPayload,
    });
    if (!res.ok) { showNotif(res.error || 'Erreur vente', 'error'); return; }
    c.inventoryHistory = historyPatch.inventoryHistory;
    if (equipSync.builds) c.builds = equipSync.builds;

    const unequipMsg = equipSync.removedSlots.length
      ? ' Objet déséquipé automatiquement.'
      : '';
    showNotif(`💰 "${itemNom}" vendu pour ${prixVente} or !${unequipMsg}`, 'success');
  } catch (e) { notifySaveError(e); }
}


// ══════════════════════════════════════════════════════════════════════════════
// NAVIGATION
// ══════════════════════════════════════════════════════════════════════════════
function shopGoHome() { return shopGoCat(null); }

export function shopGoCat(catId) {
  if (catId && catId !== '__uncategorized__' && !_visibleCats().some(c => c.id === catId)) catId = null;
  _view = catId ? 'items' : 'home';
  _activeCat = catId;
  _page = 1;
  _filterSearch = '';
  _filterTags.clear();
  clearTimeout(_shSearchTimer);
  const page = document.querySelector('.sh-page--v2');
  const main = page?.querySelector('.shc-main');
  if (!main || _shopSection !== 'shop') return renderShop();

  // La barre, le panier et la fiche restent montés. Changer de rayon
  // ne relance ni le chargement du catalogue ni celui des personnages.
  const key = catId ? `cat:${catId}` : 'home';
  if (page.dataset.shopView === 'home' && catId) _shopHomeTop = window.scrollY;
  page.dataset.shopView = key;
  page.querySelectorAll('.shc-rail-link').forEach(button => {
    const current = (button.dataset.catId || null) === catId;
    button.classList.toggle('is-active', current);
    if (current) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  const mobile = _closeShopRail();
  const search = page.querySelector('.shc-rail-find input');
  if (search?.value) { search.value = ''; _findCategory(search); }
  _scrollToCategory(page.querySelector('.shc-rail-viewport'));
  const st = _catalogState();
  _chooseCounterItem(st);
  _resetShopVisuals();
  main.innerHTML = _renderCatalogMain(st);
  _paintCounter();
  _hydrateShopVisuals();
  _scheduleSortablesMount();
  if (mobile) page.querySelector('.shc-choose')?.focus({ preventScroll:true });
  window.scrollTo({ top:catId ? 0 : _shopHomeTop, behavior:'instant' });
}
function shopPage(p) {
  _page = p;
  _updateResults();
  window.scrollTo({ top:0, behavior:'instant' });
}

// ── Fonctions de filtre ───────────────────────────────────────────────────────
function shopSetSort(val) {
  _filterSort = val;
  _lsSet('shop_sort', val);
  _page = 1;
  _updateResults();
}

export function shopFilterSearch(val) {
  _filterSearch = val;
  _page = 1;
  _updateResults();
  _syncShopSearchChrome();
}

// Frappe dans la recherche : l'état + le bouton « effacer » répondent tout de
// suite, mais la reconstruction des résultats (déjà ciblée via _updateResults)
// est débouncée pour coalescer une frappe rapide. Les appels programmatiques
// (effacer, changement de catégorie) passent par shopFilterSearch, immédiat.
let _shSearchTimer = null;
function shopSearchInput(val) {
  _filterSearch = val;
  _page = 1;
  _syncShopSearchChrome();
  clearTimeout(_shSearchTimer);
  _shSearchTimer = setTimeout(() => { _shSearchTimer = null; _updateResults(); }, 120);
}
// Force l'application immédiate d'une recherche en attente (avant une sélection
// clavier, pour ne pas agir sur des résultats périmés).
function _shFlushSearch() {
  if (_shSearchTimer == null) return;
  clearTimeout(_shSearchTimer);
  _shSearchTimer = null;
  _updateResults();
}

function _syncShopSearchChrome() {
  const clear = document.querySelector('.shc-search-clear');
  if (clear) clear.hidden = !_filterSearch;
}

function shopClearSearch() {
  const input = document.getElementById('sh-search');
  if (input) input.value = '';
  shopFilterSearch('');
  requestAnimationFrame(() => input?.focus({ preventScroll: true }));
}

function _shopKeyboardQol(event) {
  if (event.defaultPrevented || !document.querySelector('.sh-page--v2') || event.target?.closest?.('.modal')) return;
  const history = document.getElementById('shc-history');
  if ((_detailItemId || _cartOpen || history) && event.key !== 'Escape') {
    if (event.key !== 'Tab') return;
    const buttons = Array.from(document.querySelectorAll('.shc-commerce [role="dialog"].is-open :is(button:enabled,input:enabled,summary,select:enabled,a[href])'))
      .filter(el => el.tabIndex >= 0 && el.getClientRects().length);
    const start = buttons[0];
    const end = buttons[buttons.length - 1];
    if (start && event.target === (event.shiftKey ? start : end)) {
      event.preventDefault();
      (event.shiftKey ? end : start).focus();
    }
    return;
  }
  const menu = event.target?.closest?.('.shc-rail');
  if (event.key === 'Escape' && (menu || document.querySelector('#sh-rayons.is-open'))) {
    event.preventDefault();
    const search = menu?.querySelector('input');
    if (search?.value) { search.value = ''; _findCategory(search); search.focus(); }
    else _closeShopRail(true);
    return;
  }
  if (menu && event.target.matches('input') && ['Enter','ArrowDown'].includes(event.key)) {
    event.preventDefault();
    const match = menu.querySelector('[data-cat-id]:not([hidden])');
    if (event.key === 'Enter') match?.click();
    else match?.focus();
    return;
  }
  if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.target?.matches?.('input, textarea, [contenteditable="true"]')) {
    const input = document.getElementById('sh-search');
    if (input) { event.preventDefault(); input.focus(); return; }
  }
  if (event.key === 'Escape') {
    if (_detailItemId || _cartOpen || history) {
      event.preventDefault();
      const picker = history?.querySelector('details[open]');
      if (picker && !_detailItemId) { picker.open = false; picker.querySelector('summary')?.focus(); }
      else _dismissShopPanel();
      return;
    }
    const menu = document.querySelector('.shc-manage[open], .sh-char-picker[open]');
    if (menu) { menu.open = false; menu.querySelector('summary')?.focus(); return; }
    if (_shopSection === 'atelier' && _atelier.review) { event.preventDefault(); _atelierStopReview(); return; }
    if (_shopSection === 'shop' && _filterSearch) { event.preventDefault(); shopClearSearch(); return; }
    if (_comparedId && _shopSection === 'shop') { event.preventDefault(); _comparedId = null; _paintCounter(); }
  }
  const search = event.target?.closest?.('#sh-search');
  if (search && (event.key === 'Enter' || event.key === 'ArrowDown')) {
    _shFlushSearch(); // applique une recherche débouncée en attente avant de sélectionner
    const first = document.getElementById('sh-items-results')?.querySelector('[data-sh-key-card="item"]');
    if (!first) return;
    event.preventDefault();
    if (event.key === 'Enter' && !document.getElementById('sh-inspector')?.offsetWidth) first.click();
    else _focusCounterItem(first);
    return;
  }

  if (event.target?.matches?.('.shc-rail-link') && !event.altKey && !event.ctrlKey && !event.metaKey) {
    const links = [...event.target.closest('.shc-rail').querySelectorAll('.shc-rail-link:not([hidden])')];
    const index = links.indexOf(event.target);
    const to = { ArrowDown:index + 1, ArrowUp:index - 1, ArrowRight:index + 1, ArrowLeft:index - 1, Home:0, End:links.length - 1 }[event.key];
    if (links[to]) { event.preventDefault(); links[to].focus(); }
    return;
  }
  const card = event.target?.closest?.('[data-sh-key-card]');
  if (!card || event.target !== card || event.altKey || event.ctrlKey || event.metaKey) return;
  if (['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
    const cards = [...document.querySelectorAll('#sh-items-results [data-sh-key-card="item"]')];
    const index = cards.indexOf(card);
    if (index < 0) return;
    const columns = _shopView === 'grille'
      ? Math.max(1, getComputedStyle(card.parentElement).gridTemplateColumns.split(' ').length) : 1;
    const step = {ArrowDown:columns, ArrowUp:-columns, ArrowLeft:-1, ArrowRight:1, Home:-index, End:cards.length-1-index};
    event.preventDefault();
    const next = index + step[event.key];
    if (next < 0) document.getElementById('sh-search')?.focus();
    else if (cards[next]) _focusCounterItem(cards[next]);
    return;
  }
  if (['Enter', ' '].includes(event.key)) {
    event.preventDefault();
    card.click();
  }
}

function _focusCounterItem(card) {
  card.focus({ preventScroll:true });
  card.scrollIntoView({ block:'nearest', inline:'nearest' });
  if (!_bulkMode) _selectCounterItem(card.dataset.itemId);
}

// Capture avant le gestionnaire Escape global de navigation : la modale de
// catégorie ferme d'abord son popover, puis sa confirmation de suppression.
function _shopCatKeydown(event) {
  if (!_catEditorState || !document.querySelector('#modal-body > .shcat')) return;
  if (event.key === 'Escape') {
    event.preventDefault(); event.stopImmediatePropagation();
    if (_catEditorState.emojiOpen) _catEditorMutate(state => { state.emojiOpen = false; });
    else if (_catEditorState.deleting) _catEditorMutate(state => { state.deleting = false; });
    else _catClose();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault(); event.stopImmediatePropagation(); saveCat(); return;
  }
  if (event.key === 'Enter' && event.target?.id === 'shcat-name') {
    event.preventDefault(); event.stopImmediatePropagation(); saveCat(); return;
  }
  if (event.target?.classList?.contains('shcat-drop') && ['Enter', ' '].includes(event.key)) {
    event.preventDefault(); event.stopImmediatePropagation(); document.getElementById('shcat-file')?.click();
  }
}

function shopToggleTag(val) {
  if (_filterTags.has(val)) _filterTags.delete(val);
  else _filterTags.add(val);
  _page = 1;
  _updateResults();
}

function shopFilterReset() {
  _filterSearch = '';
  _filterTags.clear();
  _smartFilters.clear();
  _page = 1;
  const inp = document.getElementById('sh-search');
  if (inp) inp.value = '';
  _syncShopSearchChrome();
  _refreshSmartFiltersFromCache();
}

// Rend le focus à l'élément équivalent après un re-rendu partiel (clavier).
function _refocus(selector) {
  if (!selector) return;
  requestAnimationFrame(() => document.querySelector(selector)?.focus({ preventScroll: true }));
}
function _focusKey() {
  const el = document.activeElement;
  if (el?.dataset?.smart) return `[data-smart="${el.dataset.smart}"]`;
  if (!el?.closest('#shc-detail-sheet') && el?.dataset?.shAction === 'toggleFav' && el.dataset.id) return `[data-sh-action="toggleFav"][data-id="${CSS.escape(el.dataset.id)}"]`;
  return '';
}

// ── Mise à jour partielle : résultats + compteurs + filtres, sans toucher le
// champ de recherche (la saisie garde le focus et le curseur).
function _updateResults() {
  const results = document.getElementById('sh-items-results');
  if (!results) { renderShop(); return; }
  const refocus = _focusKey();
  const st = _catalogState();

  const meta = document.getElementById('sh-category-meta');
  if (meta) meta.textContent = _catalogMetaText(st);

  _chooseCounterItem(st);
  const toggle = document.getElementById('sh-filter-toggle');
  if (toggle) toggle.outerHTML = _renderFilterToggle();
  const inline = document.getElementById('sh-inline-filters');
  if (inline) inline.innerHTML = _renderFilterGroups(st.groups);
  const active = document.getElementById('sh-active-filters');
  if (active) active.innerHTML = _renderActiveFilters(st.groups);

  _resetShopVisuals();
  results.innerHTML = _renderResultsHtml(st);
  _paintCounter();
  _hydrateShopVisuals();
  _refocus(refocus);
  // Le remplacement de innerHTML détruit l'ancien conteneur Sortable. Le
  // remonter à la frame suivante permet d'enchaîner les déplacements sans
  // recharger la page, y compris après le re-rendu déclenché par un drag.
  _scheduleSortablesMount();
}

// Le même menu reste dans la page sur grand écran et s'ouvre depuis
// l'en-tête du catalogue ailleurs. Seuls les rayons défilent.
let _railObserver;
function _scrollToCategory(box) {
  const active = box?.querySelector('.is-active:not([hidden])');
  if (!active || !box.clientHeight) return;
  const { top,bottom } = box.getBoundingClientRect();
  const link = active.getBoundingClientRect();
  if (link.top < top || link.bottom > bottom) box.scrollTop += link.top - top - (box.clientHeight - link.height) / 2;
}

function _findCategory(input) {
  const menu = input.closest('.shc-rail');
  const query = input.value.trim();
  let matches = 0;
  menu.querySelectorAll('.shc-rail-link[data-cat-id]').forEach(button => {
    button.hidden = !!query && !_searchIncludes(button.title,query);
    if (!button.hidden) matches++;
  });
  menu.querySelector('.shc-rail-none').hidden = !query || matches > 0;
  menu.classList.toggle('is-filtered',!!query);
  _sortCats?.option?.('disabled',!!query);
  const viewport = menu.querySelector('.shc-rail-viewport');
  if (query) viewport.scrollTop = 0;
  else _scrollToCategory(viewport);
}

function _closeShopRail(focus = false) {
  const rail = document.querySelector('#sh-rayons.is-open');
  if (!rail) return false;
  rail.classList.remove('is-open');
  const button = document.querySelector('.shc-choose');
  button?.setAttribute('aria-expanded','false');
  if (focus) button?.focus({ preventScroll:true });
  return true;
}

function _toggleShopRail(button) {
  if (_closeShopRail(true)) return;
  const rail = document.getElementById('sh-rayons');
  if (!rail) return;
  button.setAttribute('aria-expanded','true');
  rail.classList.add('is-open');
  _scrollToCategory(rail.querySelector('.shc-rail-viewport'));
  const search = rail.querySelector('input');
  const target = search && window.matchMedia('(pointer:fine)').matches ? search
    : rail.querySelector('.is-active:not([hidden])') || rail.querySelector('.shc-rail-link');
  target?.focus({ preventScroll:true });
}

function _mountShopRail(top) {
  const box = document.querySelector('.shc-rail-viewport');
  if (!box) return;
  box.scrollTop = top;
  if (!top) _scrollToCategory(box);
  if (typeof ResizeObserver === 'function') {
    _railObserver = new ResizeObserver(() => {
      if (!document.querySelector('.shc-choose')?.offsetWidth) _closeShopRail();
      _scrollToCategory(box);
    });
    _railObserver.observe(box.closest('.shc'));
  }
}

function _refreshSmartFiltersFromCache() {
  const refocus = _focusKey();
  const smart = document.getElementById('sh-smart');
  if (smart) smart.innerHTML = _renderSmartChips();
  _updateResults();
  _refocus(refocus);
}

// ══════════════════════════════════════════════════════════════════════════════
// DRAG & DROP (SortableJS) — Catégories & Articles
// ══════════════════════════════════════════════════════════════════════════════
let _sortCats = null, _sortItems = null, _dragBlockClick = false, _clickGuardInstalled = false;
let _sortMountFrame = null;

function _scheduleSortablesMount() {
  if (_sortMountFrame) cancelAnimationFrame(_sortMountFrame);
  _sortMountFrame = requestAnimationFrame(() => {
    _sortMountFrame = null;
    _mountSortables();
  });
}

function _installClickGuard() {
  if (_clickGuardInstalled) return;
  _clickGuardInstalled = true;
  // Sur window (et non document) : la délégation data-sh-action écoute déjà
  // document en capture ; window passe avant elle, sinon le clic qui suit le
  // lâcher (Firefox) ouvrait la carte / la catégorie glissée.
  window.addEventListener('click', (e) => {
    if (_dragBlockClick) { e.stopPropagation(); e.preventDefault(); }
  }, true);
}

function _mountSortables() {
  if (!STATE.isAdmin) return;
  _installClickGuard();

  _sortCats?.destroy(); _sortCats = null;
  _sortItems?.destroy(); _sortItems = null;

  const shOpts = {
    prefix: 'sh',
    animation: 120,
    draggable: '.sh-sortable-item',
    filter: 'button, a, input, select, textarea, .shc-card-admin, .shc-card-cta, .shc-row-actions',
    onStart: () => { document.body.classList.add('sh-dragging'); _dragBlockClick = true; },
  };
  const finishDrag = () => {
    document.body.classList.remove('sh-dragging');
    setTimeout(() => { _dragBlockClick = false; }, 350);
  };

  // Catégories : réordonnées en glissant les liens du rail (des <button type="button"> →
  // pas de filtre « button » ici, le garde-clic évite l'ouverture au lâcher).
  const catRail = document.getElementById('sh-cat-rail');
  if (catRail?.classList.contains('sh-sortable')) {
    _sortCats = makeSortable(catRail, {
      ...shOpts,
      direction: 'vertical',
      disabled: catRail.closest('.shc-rail').classList.contains('is-filtered'),
      filter: '.shc-rail-eye',
      onEnd: async (evt) => {
        finishDrag();
        if (evt.oldIndex === evt.newIndex) return;
        const [moved] = _cats.splice(evt.oldIndex, 1);
        _cats.splice(evt.newIndex, 0, moved);
        try {
          // N'écrire que les catégories dont l'ordre change réellement
          // (déplacer 1 item ≈ 2 writes au lieu de N).
          const writes = [];
          _cats.forEach((cat, i) => { if (Number(cat.ordre) !== i) writes.push(updateInCol('shopCategories', cat.id, { ordre: i })); });
          await Promise.all(writes);
          _cats.forEach((cat, i) => { cat.ordre = i; });
          if (_view === 'home') _updateResults(); // « Tout » est groupé par catégorie
        } catch (err) { notifySaveError(err); renderShop(); }
      },
    });
  }

  const itemGrid = document.getElementById('sh-items-grid');
  if (itemGrid && itemGrid.classList.contains('sh-sortable')) {
    _sortItems = makeSortable(itemGrid, {
      ...shOpts,
      onEnd: async (evt) => {
        finishDrag();
        if (evt.oldIndex === evt.newIndex) return;

        // L'ordre du DOM est la seule source fiable ici : les index Sortable
        // portent sur la page affichée, qui peut être filtrée, paginée ou triée.
        const domIds = [...itemGrid.children]
          .filter(element => element.classList.contains('sh-sortable-item'))
          .map(element => element.dataset.itemId)
          .filter(Boolean);
        const displayed = _getFilteredItems(_activeCat);
        const pageStart = _isManualOrganizeMode() ? 0 : (Math.max(1, _page) - 1) * PAGE_SIZE;
        const desiredVisibleIds = displayed.map(item => item.id);
        desiredVisibleIds.splice(pageStart, domIds.length, ...domIds);

        const base = [..._getBaseItems(_activeCat)].sort(compareManualOrder);
        const reordered = mergeVisibleManualOrder(base, desiredVisibleIds);
        const previousSort = _filterSort;
        _filterSort = 'ordre';
        localStorage.setItem('shop_sort', 'ordre');
        try {
          // Les lots réduisent les allers-retours sans dépasser la limite
          // Firestore. Tous les articles déplacés reçoivent un ordre unique.
          const updates = reordered
            .map((item, ordre) => ({ item, ordre }))
            .filter(({ item, ordre }) => manualOrderValue(item) !== ordre)
            .map(({ item, ordre }) => ({ col: 'shop', id: item.id, data: { ordre } }));
          for (let i = 0; i < updates.length; i += 450) {
            await batchUpdateInCol(updates.slice(i, i + 450));
          }
          reordered.forEach((item, ordre) => { item.ordre = ordre; });
          _items.sort(compareManualOrder);
          if (previousSort !== 'ordre') showNotif('Ordre manuel activé et enregistré.', 'success');
          _updateResults();
        } catch (err) { notifySaveError(err); renderShop(); }
      },
    });
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// MODAL CATÉGORIE
// ══════════════════════════════════════════════════════════════════════════════
const CAT_EDITOR_COLORS = ['#4f8cff', '#22c38e', '#f4c430', '#ff9544', '#ff5a7e', '#9d6fff', '#38bdf8', '#a3a3a3'];
// Les identifiants historiques restent lisibles dans les autres pages et exports.
// Même jeu d’icônes pour le menu, la recherche et l’éditeur de rayons.
const CAT_EDITOR_EMOJIS = [
  ['⚔️','sword','Armes'], ['🗡️','dagger','Dagues'], ['🏹','bow','Arcs'], ['🪓','axe','Haches'],
  ['🔨','hammer','Marteaux'], ['🛡️','shield','Protections'], ['👕','armor','Armures'], ['🥾','boots','Bottes'],
  ['🧤','glove','Gants'], ['👑','crown','Tête'], ['💍','ring','Anneaux'], ['📿','pendant','Amulettes'],
  ['🔮','orb','Orbes'], ['✨','mana','Magie'], ['🪄','wand','Sorts'], ['📜','scroll','Parchemins'],
  ['📖','book','Livres'], ['🧪','flask','Potions'], ['⚗️','potion','Alchimie'], ['🌿','leaf','Herbes'],
  ['🍖','food','Provisions'], ['🍞','bread','Pains'], ['🔧','tool','Outils'], ['🧭','compass','Exploration'],
  ['🗝️','key','Quêtes'], ['💎','gem','Gemmes'], ['🪙','coin','Monnaies'], ['🎒','bag','Équipement'],
  ['🧶','hide','Matériaux'], ['🎁','chest','Butin'], ['❤️','heart','Soins'], ['📦','cube','Divers'],
];
const CAT_GLYPHS = new Map(CAT_EDITOR_EMOJIS.map(([id,glyph]) => [id.replaceAll('️',''),glyph]));
for (const [id,glyph] of Object.entries({ '🔑':'key','🍎':'food','🍄':'leaf','⛑':'crown','⛏':'axe','📚':'book' })) CAT_GLYPHS.set(id,glyph);
let _catEditorState = null;

function _catGuessTemplate(nom = '') {
  const value = _norm(nom);
  if (value.includes('armure')) return 'armure';
  if (value.includes('arme')) return 'arme';
  if (/bijou|anneau|amulette/.test(value)) return 'bijou';
  return null;
}

function _categoryIcon(cat) {
  const key = String(cat.emoji || _catEmoji(cat)).replaceAll('️','');
  const glyph = CAT_GLYPHS.get(key);
  if (glyph) return _shopIcon(glyph,'shc-symbol');
  return _esc(cat.emoji);
}

function _catEditorPersisted(state = _catEditorState) {
  const focus = _catImageFocus({ imageFocus: state?.imageFocus });
  return {
    nom: String(state?.nom || '').trim(),
    emoji: state?.emoji || '',
    couleur: state?.couleur || '',
    template: _normalizeShopTemplate(state?.template),
    image: state?.image || '',
    imageFocus: focus,
    masquee: !!state?.masquee,
  };
}

function _catEditorDirty() {
  return !!_catEditorState && JSON.stringify(_catEditorPersisted()) !== _catEditorState.original;
}

function _catEditorCount(catId) {
  return catId ? _items.filter(item => item.categorieId === catId).length : 0;
}

function _catTemplateParts(key) {
  const label = TEMPLATES[key]?.label || key;
  const match = label.match(/^(\p{Extended_Pictographic}(?:\uFE0F)?)[\s\u00a0]+(.+)$/u);
  return { emoji: match?.[1] || '📦', label: match?.[2] || label };
}

function _catDeleteFooterHtml(state) {
  const count = _catEditorCount(state.id);
  const options = _cats.filter(cat => cat.id !== state.id).map(cat => `<option value="${_esc(cat.id)}"${state.destination === cat.id ? ' selected' : ''}>${_esc(cat.nom || 'Catégorie')}</option>`).join('');
  return `<div class="shcat-delete-copy">${count
    ? `<span>Ses <b>${plural(count, 'article')}</b> iront dans</span><select data-sh-action="catDeleteDestination" data-sh-on="change"><option value="">📦 Non classé</option>${options}</select>`
    : '<span>Cette catégorie est vide.</span>'}</div>
    <span class="shcat-footer-spacer"></span>
    <button type="button" class="ghost" data-sh-action="catDeleteCancel">Garder</button>
    <button type="button" class="shcat-delete-confirm" data-sh-action="catDeleteConfirm" data-id="${_esc(state.id)}">${_shopIcon('trash', 'shcat-icon')} Supprimer « ${_esc(state.nom || '?')} »</button>`;
}

function _categoryTypes(state) {
  const hints = {
    arme:'Type, maniement, toucher, dégâts et portée',
    armure:'Emplacement, type d’armure et protection',
    bijou:'Emplacement, bonus et traits',
    classique:'Consommables, matériaux, livres et autres objets',
  };
  return Object.keys(TEMPLATES).map(key => `<button type="button" data-sh-action="catTemplate"
    data-value="${key}" aria-pressed="${state.template === key}">
      ${shopSymbol({},key)}<span><b>${_esc(_catTemplateParts(key).label)}</b><small>${hints[key] || ''}</small></span>
      ${_shopIcon('check')}
    </button>`).join('');
}

function _catEditorHtml() {
  const state = _catEditorState;
  if (!state) return '';
  const dirty = _catEditorDirty();
  const focus = _catImageFocus(state);
  return `<div class="shcat" style="--shcat-accent:${_esc(state.couleur || 'var(--action)')}">
    <header class="shcat-head">
      <h2>${state.id ? 'Modifier la catégorie' : 'Nouvelle catégorie'}</h2>
      ${state.id ? `<small>${plural(_catEditorCount(state.id), 'article')}</small>` : ''}
      <button type="button" class="shcat-close" data-sh-action="catClose" aria-label="Fermer (Échap)">${_shopIcon('x')}</button>
    </header>
    <div class="shcat-body">
      <div class="shcat-identity">
          <button type="button" class="shcat-emoji-btn" data-sh-action="catToggleEmoji" aria-label="Choisir l’icône" aria-expanded="${state.emojiOpen}">${_categoryIcon(state)}</button>
          <label class="shcat-name"><small>Nom de la catégorie</small>
            <input id="shcat-name" maxlength="40" placeholder="Nom de la catégorie" value="${_esc(state.nom)}" autocomplete="off" data-sh-action="catName" data-sh-on="input" data-modal-initial-focus>
            <span class="shcat-error" role="alert">${_esc(state.error || '')}</span>
          </label>
          <div class="shcat-emoji-popover"${state.emojiOpen ? '' : ' hidden'}>
            <h4>Icône${state.emoji ? '' : ' · auto d’après le nom'}</h4>
            <div class="shcat-emoji-grid">${CAT_EDITOR_EMOJIS.map(([emoji,glyph,label]) =>
              `<button type="button" data-sh-action="catEmoji" data-value="${emoji}" class="${emoji === state.emoji ? 'is-on' : ''}" aria-label="${label}" title="${label}">${_shopIcon(glyph)}</button>`).join('')}</div>
            <div class="shcat-emoji-own"><input maxlength="8" placeholder="Ou colle un emoji…" data-sh-action="catEmojiOwn" data-sh-on="input"><button type="button" class="shcat-btn" data-sh-action="catEmojiAuto">Auto</button></div>
          </div>
        </div>
      <div class="shcat-grid">
        <div class="shcat-fields">
          <section class="shcat-field">
            <h3>Type des nouveaux articles</h3>
            <div class="shcat-types">${_categoryTypes(state)}</div>
            <small>Chaque article peut ensuite avoir son propre type.</small>
          </section>
          <section class="shcat-field">
            <h3>Visibilité</h3>
            <div class="shcat-visibility">
              <button type="button" data-sh-action="catVisibility" data-hidden="false" aria-pressed="${!state.masquee}">${_shopIcon('eye')} Visible</button>
              <button type="button" data-sh-action="catVisibility" data-hidden="true" aria-pressed="${state.masquee}">${_shopIcon('eyeOff')} Masquée</button>
            </div>
            <small>${state.masquee ? 'Réservée au MJ. Butin et revente restent possibles.' : 'Visible par tous, sauf les articles masqués.'}</small>
          </section>
        </div>
        <div class="shcat-fields">
          <section class="shcat-field">
            <h3>Couleur du rayon</h3>
            <div class="shcat-swatches">${CAT_EDITOR_COLORS.map(color => `<button type="button" style="--swatch:${color}" class="${state.couleur === color ? 'is-on' : ''}" data-sh-action="catColor" data-value="${color}" aria-label="Couleur ${color}" aria-pressed="${state.couleur === color}"></button>`).join('')}
              <button type="button" class="is-none${state.couleur ? '' : ' is-on'}" data-sh-action="catColor" data-value="" aria-label="Aucune couleur" aria-pressed="${!state.couleur}"></button>
              <label class="shcat-custom-color" title="Couleur personnalisée"${state.couleur && !CAT_EDITOR_COLORS.includes(state.couleur) ? ` style="background:${_esc(state.couleur)};color:#fff"` : ''}>${_shopIcon('plus', 'shcat-icon')}<input type="color" value="${_esc(state.couleur || '#4f8cff')}" data-sh-action="catCustomColor" data-sh-on="change" aria-label="Choisir une couleur personnalisée"></label>
            </div>
          </section>
          <section class="shcat-field">
            <h3>Vignette <small>Facultatif</small></h3>
            <button type="button" class="shcat-drop${state.image ? ' has-image' : ''}" data-sh-action="catImageZone"
                aria-label="${state.image ? 'Cliquer pour placer le point focal' : 'Ajouter une illustration'}">
              ${state.image
                ? `<img src="${_esc(state.image)}" alt="" style="object-position:${focus.x}% ${focus.y}%">`
                : `${_shopIcon('image')}<b>Ajouter une image</b><small>Cliquer, déposer ou coller</small>`}
            </button>
            <input type="file" id="shcat-file" accept="image/*" hidden data-sh-action="catImageFile" data-sh-on="change">
            ${state.image ? `<div class="shcat-image-actions">
              <button type="button" data-sh-action="catPickImage">${_shopIcon('swap')} Remplacer</button>
              <button type="button" data-sh-action="catRemoveImage">${_shopIcon('trash')} Retirer</button>
            </div>` : ''}
            <small>${state.image ? 'Clique sur l’image pour ajuster le cadrage.' : 'Dans le catalogue, la vignette remplace l’icône du rayon.'}</small>
          </section>
        </div>
      </div>
    </div>
    <footer class="shcat-footer">${state.deleting ? _catDeleteFooterHtml(state) : `
      ${state.id ? `<button type="button" class="ghost shcat-delete-arm" data-sh-action="catDeleteArm" aria-label="Supprimer la catégorie">${_shopIcon('trash')}<span>Supprimer</span></button>` : ''}
      <span class="shcat-footer-spacer"></span><span class="shcat-dirty"${dirty ? '' : ' hidden'}>Modifications non enregistrées</span>
      <button type="button" class="ghost" data-sh-action="catClose">Annuler</button>
      <button type="button" class="primary" data-sh-action="saveCat"${state.id && !dirty ? ' disabled' : ''}>${state.id ? 'Enregistrer' : 'Créer la catégorie'} <kbd>Ctrl ↵</kbd></button>`}
    </footer>
  </div>`;
}

function _bindCatEditorDom() {
  const drop = document.querySelector('.shcat-drop');
  if (!drop || drop.dataset.bound === 'true') return;
  drop.dataset.bound = 'true';
  drop.addEventListener('dragover', event => { event.preventDefault(); drop.classList.add('is-dragging'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('is-dragging'));
  drop.addEventListener('drop', event => {
    event.preventDefault(); drop.classList.remove('is-dragging');
    _catLoadImage([...event.dataTransfer?.files || []].find(file => file.type?.startsWith('image/')));
  });
}

function _renderCatEditor({ focusId = '', selection = null } = {}) {
  if (!_catEditorState) return;
  const top = document.querySelector('.shcat-body')?.scrollTop || 0;
  updateModalContent('', _catEditorHtml());
  _bindCatEditorDom();
  const body = document.querySelector('.shcat-body');
  if (body && top) body.scrollTop = top;
  if (focusId) requestAnimationFrame(() => {
    const input = document.getElementById(focusId);
    input?.focus({ preventScroll: true });
    if (selection != null && input?.setSelectionRange) input.setSelectionRange(selection, selection);
  });
}

function openCatModal(catId) {
  if (!STATE.isAdmin) return;
  const cat = catId ? _cats.find(entry => entry.id === catId) : null;
  const focus = _catImageFocus(cat || {});
  _catEditorState = {
    id: cat?.id || '', nom: cat?.nom || '', emoji: cat?.emoji || '', couleur: cat?.couleur || (cat ? '' : '#4f8cff'),
    template: _normalizeShopTemplate(cat?.template), templateAuto: !cat,
    image: cat?.image || '', imageFocus: focus, masquee: !!cat?.masquee,
    emojiOpen: false, deleting: false, destination: '', error: '',
  };
  _catEditorState.original = JSON.stringify(_catEditorPersisted(_catEditorState));
  openModal('', _catEditorHtml());
  setModalCloseGuard(() => {
    if (_catEditorState?.saving) return true;
    if (!_catEditorState || !_catEditorDirty()) { _catEditorState = null; return false; }
    const guardedState = _catEditorState;
    confirmModal('Fermer sans enregistrer les modifications ?', { title: 'Modifications non enregistrées', confirmLabel: 'Fermer', danger: true }).then(ok => {
      if (!ok || _catEditorState !== guardedState) return;
      _catEditorState = null; clearModalCloseGuard(); closeModalDirect();
    });
    return true;
  });
  _bindCatEditorDom();
}

function _catClose() {
  closeModalDirect();
}

async function saveCat() {
  const state = _catEditorState;
  if (!state || !STATE.isAdmin || state.saving || state.deleting) return false;
  if (state.loadingImage) { showNotif('Patiente pendant la préparation de la vignette.', 'info'); return false; }
  try {
    const nom = state.nom.trim();
    if (!nom) {
      state.error = 'Donne un nom à la catégorie.';
      _renderCatEditor({ focusId: 'shcat-name' });
      return false;
    }
    if (_cats.some(cat => cat.id !== state.id && _norm(cat.nom) === _norm(nom))) {
      state.error = 'Une catégorie porte déjà ce nom.';
      _renderCatEditor({ focusId: 'shcat-name' });
      return false;
    }
    state.saving = true;
    const dialog = document.querySelector('.shcat');
    if (dialog) dialog.inert = true;
    const data = { ..._catEditorPersisted(state), nom, emoji: state.emoji || _catEmoji(state) };
    if (state.id) await updateInCol('shopCategories', state.id, data);
    else await addToCol('shopCategories', { ...data, ordre: _cats.length, sousCats: [] });
    const edited = state.id ? _cats.find(cat => cat.id === state.id) : null;
    if (edited) Object.assign(edited, data);
    if (_catEditorState !== state) return true;
    _catEditorState = null; clearModalCloseGuard(); closeModalDirect();
    showNotif(state.id ? 'Catégorie mise à jour.' : 'Catégorie créée !', 'success'); renderShop();
    return true;
  } catch (error) { notifySaveError(error); return false; }
  finally {
    state.saving = false;
    const dialog = document.querySelector('.shcat');
    if (dialog && _catEditorState === state) dialog.inert = false;
  }
}

async function _catBatchMove(items, categorieId) {
  const updates = items.map(item => ({ col: 'shop', id: item.id, data: { categorieId } }));
  for (let index = 0; index < updates.length; index += 450) await batchUpdateInCol(updates.slice(index, index + 450));
  items.forEach(item => { item.categorieId = categorieId; });
}

async function deleteCat(catId, { destination = '', confirmed = false } = {}) {
  try {
    const cat = _cats.find(entry => entry.id === catId);
    if (!cat) return false;
    const affected = _items.filter(item => item.categorieId === catId);
    const n = affected.length;
    const message = n > 0
      ? `Supprimer cette catégorie ? Ses ${plural(n, 'article')} passeront dans « Non classé » et ne seront pas supprimés.`
      : 'Supprimer cette catégorie ?';
    if (!confirmed && !await confirmModal(message, { title: 'Confirmation de suppression', confirmLabel: 'Supprimer', danger: true })) return false;
    const validDestination = destination && _cats.some(entry => entry.id === destination && entry.id !== catId) ? destination : '';
    if (affected.length) await _catBatchMove(affected, validDestination);
    const deleted = await confirmDelete('shopCategories', catId, message, {
      confirmed: true,
      snapshot: cat,
      title: 'Confirmation de suppression',
      successMessage: n > 0 ? `Catégorie supprimée · ${plural(n, 'article')} conservé${n > 1 ? 's' : ''}.` : 'Catégorie supprimée.',
      onRestore: async () => { if (affected.length) await _catBatchMove(affected, catId); renderShop(); },
    });
    if (!deleted) {
      if (affected.length) await _catBatchMove(affected, catId);
      return false;
    }
    if(_activeCat===catId){_view='home';_activeCat=null;}
    if (_catEditorState?.id === catId) { _catEditorState = null; clearModalCloseGuard(); closeModalDirect(); }
    renderShop();
    return true;
  } catch (error) { notifySaveError(error); return false; }
}

function _catEditorMutate(mutator, options = {}) {
  if (!_catEditorState || _catEditorState.saving) return;
  mutator(_catEditorState);
  _renderCatEditor(options);
}

function _catNameInput(input) {
  const state = _catEditorState;
  if (!state) return;
  state.nom = input.value;
  state.error = '';
  const dialog = input.closest('.shcat');
  dialog.querySelector('.shcat-error').textContent = '';
  if (state.templateAuto) {
    const template = _catGuessTemplate(input.value) || 'classique';
    if (template !== state.template) {
      state.template = template;
      dialog.querySelector('.shcat-types').innerHTML = _categoryTypes(state);
    }
  }
  if (!state.emoji) dialog.querySelector('.shcat-emoji-btn').innerHTML = _categoryIcon(state);
  const dirty = _catEditorDirty();
  const marker = dialog.querySelector('.shcat-dirty');
  if (marker) marker.hidden = !dirty;
  const button = dialog.querySelector('[data-sh-action=saveCat]');
  if (button) button.disabled = !!(state.id && !dirty) || !!state.loadingImage;
}

function _catReadFile(file) {
  return new Promise(resolve => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

async function _catLoadImage(file) {
  const state = _catEditorState;
  if (!state || state.saving || !file) return;
  if (!file.type?.startsWith('image/')) { showNotif('Choisis un fichier image.', 'error'); return; }
  const task = {};
  state.loadingImage = task;
  const save = document.querySelector('.shcat [data-sh-action=saveCat]');
  if (save) save.disabled = true;
  try {
    const dataUrl = await _catReadFile(file);
    if (!dataUrl) throw new Error('Fichier illisible');
    const image = await compressDataUrl(dataUrl, { max: 640, quality: 0.8 });
    if (!image) throw new Error('Image non prise en charge');
    if (state !== _catEditorState || task !== state.loadingImage) return;
    state.image = image;
    state.imageFocus = { x: 50, y: 50 };
  } catch (error) {
    if (state === _catEditorState && task === state.loadingImage) {
      console.warn('[boutique] vignette de catégorie', error);
      showNotif('Impossible de préparer cette image.', 'error');
    }
  } finally {
    if (state === _catEditorState && task === state.loadingImage) {
      state.loadingImage = null;
      _renderCatEditor();
    }
  }
}

function _shopCatPaste(event) {
  if (!_catEditorState || !document.querySelector('#modal-body > .shcat')) return;
  const file = [...event.clipboardData?.files || []].find(entry => entry.type?.startsWith('image/'));
  if (!file) return;
  event.preventDefault();
  _catLoadImage(file);
}

// ══════════════════════════════════════════════════════════════════════════════
// ÉDITEUR D'ACTIONS — chaque article peut exposer 1+ Actions/Bonus/Réactions
// ──────────────────────────────────────────────────────────────────────────────
// Schéma d'une action :
//   { id, type:'action'|'bonus'|'reaction', nom, description,
//     pmCost, consommable,
//     degats (formule), degatsStat (force/dex/in/sa/co/ch),
//     typeId (damageType), portee, nbCibles, isHeal, targetSelf }
// ══════════════════════════════════════════════════════════════════════════════
let _shopDamageTypes = null;
async function _shopEnsureDamageTypes() {
  if (!_shopDamageTypes) _shopDamageTypes = await loadDamageTypes();
  return _shopDamageTypes;
}

// ── Profil de dégâts porté (résistances / immunités / absorptions / faiblesses) ──
// Affiché dans l'onglet « Bonus » des objets équipables (arme/armure/bijou).
// Appliqué côté VTT quand le perso est touché (cf. getCharDamageProfile + applyDamageTypeInteraction).

const _SHOP_EDITOR_RELATION_COLORS = {
  resistances: '#4f8cff',
  immunites: '#22c38e',
  absorptions: '#9d6fff',
  faiblesses: '#ff5a7e',
};

function _shopEditorRelationColor(key) {
  return _SHOP_EDITOR_RELATION_COLORS[key] || DAMAGE_RELATIONS.find(rel => rel.key === key)?.color || 'transparent';
}

function _shopRenderDamageProfileSection(item) {
  const prof  = item?.damageProfile || {};
  const types = _shopDamageTypes;
  const rows = !types
    ? loadingHtml('Chargement des types de dégâts…', { compact: true })
    : (() => {
        const byType = damageProfileToRelations(prof);
        return types.map(type => {
          const selected = DAMAGE_RELATIONS.find(rel => byType[type.id] === rel.key);
          const selectedColor = _shopEditorRelationColor(selected?.key);
          return `<div class="sh-dmgprof-row si-dmgprof-type" style="--row-rel:${selectedColor};--row-bg:${selected ? `${selectedColor}18` : 'transparent'}">
          <div class="sh-dmgprof-head"><span>${type.icon || '◆'}</span><span>${_esc(type.label)}</span></div>
          <div class="sh-dmgprof-chips">${['resistances','immunites','absorptions','faiblesses'].map(key => DAMAGE_RELATIONS.find(rel => rel.key === key)).filter(Boolean).map(rel => {
            const on = byType[type.id] === rel.key;
            const short = ({ resistances:'Rés.', immunites:'Imm.', absorptions:'Abs.', faiblesses:'Faib.' })[rel.key];
            return `<button type="button" class="sh-dmgprof-chip${on ? ' is-on' : ''}" style="--rel:${_shopEditorRelationColor(rel.key)}" data-sh-action="toggleDmgProfile" data-rel="${rel.key}" data-tid="${type.id}" aria-pressed="${on}" title="${_esc(rel.label)} · ${_esc(rel.shortLabel)}">${short}</button>`;
          }).join('')}</div>
        </div>`;
        }).join('');
      })();
  return `<div class="sh-dmgprof sh-field-full">
    <div class="sh-dmgprof-title">Résistances accordées <span class="sh-dmgprof-sub">un seul effet par type · Immunité &gt; Absorption &gt; Faiblesse &gt; Résistance</span></div>
    <div id="si-dmgprof-rows">${rows}</div>
  </div>`;
}

/** Lit le profil de dégâts coché dans le modal. Retourne null si la section est absente. */
function _shopCollectDamageProfile() {
  const host = document.getElementById('si-dmgprof-rows');
  if (!host || !_shopDamageTypes) return null;
  const out = { resistances: [], immunites: [], absorptions: [], faiblesses: [] };
  host.querySelectorAll('.sh-dmgprof-chip.is-on').forEach(ch => {
    const rel = ch.dataset.rel, tid = ch.dataset.tid;
    if (out[rel] && tid && !out[rel].includes(tid)) out[rel].push(tid);
  });
  return out;
}

/** Toggle d'un type sur une relation (résistance/immunité/…). État porté par le DOM jusqu'au save. */
function _shopToggleDmgProfile(btn) {
  if (!btn) return;
  const on = !btn.classList.contains('is-on');
  const rel = DAMAGE_RELATIONS.find(r => r.key === btn.dataset.rel);
  const color = _shopEditorRelationColor(rel?.key);
  document.querySelectorAll(`.sh-dmgprof-chip[data-tid="${CSS.escape(btn.dataset.tid || '')}"]`).forEach(other => {
    other.classList.remove('is-on'); other.setAttribute('aria-pressed', 'false');
  });
  btn.classList.toggle('is-on', on);
  btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  const row = btn.closest('.si-dmgprof-type');
  row?.style.setProperty('--row-rel', on && rel ? color : 'transparent');
  row?.style.setProperty('--row-bg', on && rel ? `${color}18` : 'transparent');
}

// Cache des compétences de dés (chargées depuis world/dice_skills)
let _shopDiceSkillsCache = null;
async function _shopLoadDiceSkills() {
  if (_shopDiceSkillsCache) return _shopDiceSkillsCache;
  try {
    const { getDocData } = await import('../data/firestore.js');
    const doc = await getDocData('world', 'dice_skills');
    if (doc?.skills?.length) {
      _shopDiceSkillsCache = doc.skills;
      return _shopDiceSkillsCache;
    }
  } catch (err) { console.warn('[shop] chargement des compétences de dés', err); }
  // Fallback : liste par défaut
  try {
    const mod = await import('../shared/dice-skills.js');
    _shopDiceSkillsCache = mod.DICE_SKILLS_DEFAULT || [];
  } catch {
    _shopDiceSkillsCache = [];
  }
  return _shopDiceSkillsCache;
}

/** Rend une chip de bonus de compétence (skillName + value + bouton ✕). */
function _shopRenderSkillChipHTML(skillName, val) {
  const v = parseInt(val) || 0;
  const sign = '';
  return `<span class="sh-skill-chip" data-skill="${_esc(skillName)}" data-val="${v}"
      style="display:inline-flex;align-items:center;gap:.35rem;padding:.25rem .55rem;
             background:rgba(255,255,255,.05);border:1px solid var(--border);border-radius:999px;
             font-size:.78rem;font-weight:600">
      <span>${_esc(skillName)}</span>
      <input type="number" value="${sign}${v}" min="-10" max="10" aria-label="Bonus de ${_esc(skillName)}" data-sh-action="skillValue" data-sh-on="input">
      <button type="button" data-sh-action="skillRemove" data-skill="${skillName.replace(/"/g, '&quot;')}"
        style="background:transparent;border:0;cursor:pointer;color:var(--text-dim);padding:0;
               font-size:.85rem;line-height:1;margin-left:.15rem"
        title="Retirer">✕</button>
    </span>`;
}

/** Peuple le dropdown des compétences disponibles à ajouter (exclut celles déjà sélectionnées). */
async function _shopPopulateSkillPicker(savedBonuses = {}) {
  const picker = document.getElementById('si-skill-picker');
  if (!picker) return;
  const skills = await _shopLoadDiceSkills();
  const used = new Set(Object.keys(savedBonuses));
  const list = document.getElementById('si-skill-options');
  if (picker.tagName === 'INPUT' && list) {
    list.innerHTML = skills.filter(sk => !used.has(sk.name))
      .map(sk => `<option value="${_esc(sk.name)}">${_esc(sk.name)}${sk.stat ? ` (${sk.stat})` : ''}</option>`).join('');
    picker.placeholder = skills.length ? '＋ Compétence… (Entrée)' : 'Aucune compétence configurée';
    return;
  }
  if (!skills.length) {
    picker.innerHTML = '<option value="">⚠️ Aucune compétence — définir dans Console MJ</option>';
    return;
  }
  // Filtre les compétences déjà ajoutées
  const available = skills.filter(sk => !used.has(sk.name));
  picker.innerHTML = `<option value="">— Choisir une compétence —</option>`
    + available.map(sk => `<option value="${_esc(sk.name)}">${_esc(sk.name)}${sk.stat ? ` (${sk.stat})` : ''}</option>`).join('');
}

/** Ajoute un bonus de compétence (chip) depuis le picker. */
function addSkillBonus() {
  const picker = document.getElementById('si-skill-picker');
  const valInp = document.getElementById('si-skill-val');
  const skillName = picker?.value;
  const val = parseInt(valInp?.value || '1');
  if (!skillName) { showNotif('Choisis une compétence', 'warning'); return; }
  if (!Number.isFinite(val) || val === 0) { showNotif('Valeur invalide (≠ 0)', 'warning'); return; }
  // Ajoute la chip dans le container
  const chips = document.getElementById('si-skill-chips');
  const empty = chips?.querySelector('.sh-skill-empty');
  if (empty) empty.remove();
  chips?.insertAdjacentHTML('beforeend', _shopRenderSkillChipHTML(skillName, val));
  // Retire l'option du picker
  picker.querySelector?.(`option[value="${skillName}"]`)?.remove();
  document.getElementById('si-skill-options')?.querySelector(`option[value="${CSS.escape(skillName)}"]`)?.remove();
  picker.value = '';
  if (valInp) valInp.value = '1';
}

/** Retire un bonus de compétence. */
function removeSkillBonus(skillName) {
  const chips = document.getElementById('si-skill-chips');
  const chip = chips?.querySelector(`.sh-skill-chip[data-skill="${CSS.escape(skillName)}"]`);
  chip?.remove();
  // Réinjecte dans le picker (au bon endroit alphabétique, avec sa stat)
  const picker = document.getElementById('si-skill-picker');
  if (picker?.tagName === 'SELECT' && _shopDiceSkillsCache) {
    const sk = _shopDiceSkillsCache.find(s => s.name === skillName);
    if (sk) {
      const opt = document.createElement('option');
      opt.value = sk.name;
      opt.textContent = sk.name + (sk.stat ? ` (${sk.stat})` : '');
      picker.appendChild(opt);
    }
  }
  // Si plus aucune chip : ré-affiche le placeholder vide
  if (chips && !chips.querySelector('.sh-skill-chip')) {
    chips.innerHTML = '<span class="sh-skill-empty" style="font-size:.75rem;color:var(--text-dim);font-style:italic">Aucun bonus — clique sur ＋ pour en ajouter</span>';
  }
}

// Lib des états (chargée depuis world/conditions).
async function _shopEnsureConditions() {
  return loadConditionLibrary();
}


// ═══════════════════════════════════════════════════════════════════
// ÉDITEUR D'ACTIONS — réutilise la modal de sort de perso (spells.js)
// ═══════════════════════════════════════════════════════════════════
// L'item.actions[i] est un sort complet (mêmes champs que deck_sorts).
// On ouvre la VRAIE modal de création de sort (editItemSpell) pour éditer.
// Cache mémoire pendant l'édition de l'item courant :
let _shopActionsCache = [];

/** Reset/charge le cache d'actions au moment d'ouvrir un item dans le shop. */
function _shopActionsCacheLoad(actions) {
  _shopActionsCache = Array.isArray(actions) ? actions.map(a => ({ ...a })) : [];
}

/** Carte récap d'une action (lecture seule + boutons Edit/Suppr). */
function _shopRenderActionCard(act, idx) {
  const actionType = act?.actionType === 'bonus' ? 'Action bonus' : act?.actionType === 'reaction' ? 'Réaction' : 'Action';
  const cost = act?.cout || `${act?.pmOverride ?? act?.pm ?? 0} PM · ${actionType}`;
  const summary = act?.resume || act?.description || act?.effet || act?.degats || 'Action d’objet';
  if (idx === null) return `<div class="shd-ability"><b>${_esc(act?.nom || 'Action')}</b><em>${_esc(cost)}</em><span>${_esc(summary)}</span></div>`;
  return `<div class="si-action-card">
    <span class="si-action-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M13 3 5 14h6l-1 7 8-11h-6z"></path></svg></span>
    <div><b>${_esc(act?.nom || 'Sans nom')}</b><small>${_esc(cost)} · ${_esc(summary)}</small></div>
    <button type="button" class="si-action-edit" data-sh-action="editAction" data-idx="${idx}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"></path><path d="m13.5 6.5 4 4"></path></svg><span>Modifier</span></button>
    <button type="button" class="si-action-remove" data-sh-action="removeAction" data-idx="${idx}" aria-label="Supprimer l’action"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7 7 17"></path></svg></button>
  </div>`;
}


function _shopRenderActionsSection(actions) {
  // Init le cache si pas déjà fait (premier render)
  if (actions && _shopActionsCache.length === 0 && Array.isArray(actions) && actions.length) {
    _shopActionsCacheLoad(actions);
  }
  // Précharge la lib des états (utile pour l'éditeur de sort)
  _shopEnsureConditions();
  const list = _shopActionsCache;
  return `<div id="si-actions-list" class="si-actions-list">
    ${list.map((a, i) => _shopRenderActionCard(a, i)).join('')}
    <button type="button" class="si-action-new" data-sh-action="addAction"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"></path></svg><strong>Nouvelle action</strong><small>ouvre l’éditeur de sort</small></button>
  </div>`;
}

function _shopCollectActions() {
  // Les actions sont maintenant éditées via la modal de sort qui maintient
  // _shopActionsCache. On retourne le cache courant tel quel.
  return _shopActionsCache.map(a => ({ ...a }));
}

/** Re-render in-place de la section actions depuis le cache. */
function _shopRefreshActionsHost() {
  const host = document.getElementById('si-actions-host');
  if (host) host.innerHTML = _shopRenderActionsSection(_shopActionsCache);
  _siRefreshLive();
}

/** Hook commun appelé par la modal de sort après save : met à jour le cache. */
async function _shopActionsOnSave(itemSnapshot) {
  // editItemSpell passe l'item avec son nouveau item.actions. On synchronise le cache.
  _shopActionsCache = Array.isArray(itemSnapshot?.actions)
    ? itemSnapshot.actions.map(a => ({ ...a })) : [];
  _shopRefreshActionsHost();
  setTimeout(() => { _siBindEditor(); _siRefreshLive(); }, 0);
}

/** Charge spells.js pour enregistrer ses actions et utiliser l'éditeur de sorts embarqués. */
async function _shopEnsureSpellsModule() {
  return import('./characters/spells.js');
}

async function addShopAction() {
  const mod = await _shopEnsureSpellsModule();
  if (typeof mod.addItemSpell !== 'function') {
    showNotif('Module sorts indisponible', 'error'); return;
  }
  const fakeItem = { actions: _shopActionsCache, nom: document.getElementById('si-nom')?.value || 'Objet' };
  mod.addItemSpell(fakeItem, async (updatedItem) => {
    await _shopActionsOnSave(updatedItem);
  });
}

async function editShopAction(idx) {
  const mod = await _shopEnsureSpellsModule();
  if (typeof mod.editItemSpell !== 'function') {
    showNotif('Module sorts indisponible', 'error'); return;
  }
  const fakeItem = { actions: _shopActionsCache, nom: document.getElementById('si-nom')?.value || 'Objet' };
  mod.editItemSpell(fakeItem, idx, async (updatedItem) => {
    await _shopActionsOnSave(updatedItem);
  });
}

async function removeShopAction(idx) {
  if (!Number.isFinite(idx)) return;
  const act = _shopActionsCache[idx];
  const nom = act?.nom || act?.label || 'cette action';
  if (!await confirmModal(`Supprimer <b>${_esc(nom)}</b> ?`, {
    title: 'Confirmation de suppression',
    confirmLabel: 'Supprimer',
    icon: '🗑️',
  })) return;
  _shopActionsCache.splice(idx, 1);
  _shopRefreshActionsHost();
}

// ══════════════════════════════════════════════════════════════════════════════
// ÉDITEUR D'ARTICLE « ÉTABLI » — page unique, sommaire et aperçu temps réel.
// Les IDs historiques restent inchangés : saveShopItem conserve son schéma.
// ══════════════════════════════════════════════════════════════════════════════

const _SI_SECTIONS = {
  arme:      ['identite', 'combat', 'bonus', 'traits', 'actions', 'lecture', 'commerce'],
  armure:    ['identite', 'combat', 'bonus', 'traits', 'actions', 'lecture', 'commerce'],
  bijou:     ['identite', 'combat', 'bonus', 'traits', 'actions', 'lecture', 'commerce'],
  classique: ['identite', 'description', 'actions', 'lecture', 'commerce'],
};

const _SI_SECTION_DEF = {
  identite:    { label: 'Identité' },
  combat:      { label: 'Combat' },
  bonus:       { label: 'Bonus & résistances' },
  traits:      { label: 'Traits' },
  actions:     { label: 'Actions' },
  description: { label: 'Description' },
  commerce:    { label: 'Vente & visibilité' },
  lecture:     { label: 'Texte à lire' },
};

let _siEditorState = null;
let _siImageCropper = null;
// Valeur indépendante du DOM : le cadreur vit dans une sous-couche de modale et
// le formulaire est temporairement garé/restauré. La sauvegarde doit toujours
// privilégier l'image effectivement validée par l'utilisateur.
let _siPendingImage;

function _siClone(value) {
  try { return structuredClone(value); } catch { return jsonClone(value || {}); }
}

function _siBuildFieldsSubset(tpl, item, fieldIds) {
  if (!fieldIds?.length) return '';
  const subTpl = { ...tpl, fields: tpl.fields.filter(f => fieldIds.includes(f.id)) };
  if (!subTpl.fields.length) return '';
  return _buildFieldsHtml(subTpl, item);
}

function _siTemplateButtonHtml(key, active) {
  const label = { arme:'Arme', armure:'Armure', bijou:'Bijou', classique:'Classique' }[key];
  return `<button type="button" class="${key === active ? 'is-on' : ''}" data-sh-action="setItemTemplate" data-value="${key}" aria-pressed="${key === active}">${shopPicture({},key)}${label}</button>`;
}

function _siPictureHtml(item) {
  return `<div class="si-picture">
    <label class="si-img-btn" title="Choisir ou déposer une image" tabindex="0" role="button">
      <input type="file" id="si-img-file" accept="image/*" data-sh-action="uploadImg" data-sh-on="change" data-preview="si-img-preview-thumb" data-hidden="si-img-b64" hidden>
      <input type="hidden" id="si-img-b64" value="${_esc(item?.image || '')}">
      <div id="si-img-preview-thumb" class="si-img-thumb">${_shopThumbnail(item, _catInfo(item.categorieId))}</div>
      <span>${_shopIcon('image')}<span id="si-img-caption">${item?.image ? 'Changer l’image' : 'Ajouter une image'}</span></span>
    </label>
    <button type="button" data-sh-action="editorRemoveImage" class="si-img-remove"${item?.image ? '' : ' hidden'}>Retirer</button>
  </div>`;
}

function _siIdentityHtml(item, tplKey) {
  const defCatId = item?.categorieId || '';
  const cats = _cats.map(c => `<option value="${_esc(c.id)}" ${defCatId === c.id ? 'selected' : ''}>${_esc(c.nom)}</option>`).join('');
  const rarities = getRarities();
  const rarity = parseInt(item?.rarete, 10) || 0;
  return `<div class="si-identity-grid">
    <button class="si-picture-mobile" type="button" data-sh-action="editorGoSection" data-section="commerce" title="Gérer l’image et la vente">
      ${_shopThumbnail(item, _catInfo(defCatId))}<span>Image</span>
    </button>
    <div class="si-identity-main">
      <label class="si-field"><span>Nom de l’article</span>
      <input class="input-field si-name-input" id="si-nom" value="${_esc(item?.nom || '')}" placeholder="Ex. Lame de givre" aria-label="Nom de l’article"></label>
      <div class="si-field si-template-picker"><span>Type d’article</span><div>${Object.keys(TEMPLATES).map(key => _siTemplateButtonHtml(key, tplKey)).join('')}</div><input type="hidden" id="si-template" value="${tplKey}"></div>
      <div class="si-identity-bottom">
        <label class="si-field"><span>Catégorie</span><select class="input-field sh-modal-select" id="si-cat" data-sh-action="setItemCat" data-sh-on="change"><option value="">Non classé</option>${cats}</select></label>
        <div class="si-field"><span>Rareté</span><div class="si-rarity-row" id="si-rarity-row">
          <input type="hidden" id="si-rarete" value="${rarity}">
          ${rarities.map(r => `<button type="button" class="${rarity === r.value ? 'is-on' : ''}" style="--si-rarity:${_esc(r.color)}" aria-pressed="${rarity === r.value}" data-sh-action="editorRarity" data-value="${r.value}"><i></i>${_esc(r.name)}</button>`).join('')}
        </div></div>
      </div>
    </div>
  </div>`;
}

function _siWeaponCombatHtml(item) {
  const currentFormat = resolveWeaponFamily(_weaponFormats, item || {})?.label || item?.format || '';
  const known = _weaponFormats.some(format => format.label === currentFormat);
  const hands = item?.mains || (item ? weaponHandsLabel(item) : '');
  const nature = item?.nature || '';
  const damageStats = _getDegatsStats(item || {});
  const toucher = _normalizeStatKey(item?.toucherStat || item?.toucher || item?.statAttaque || '');
  const segment = (field, selected, values) => `<select id="si-${field}" hidden><option value=""></option>${values.map(([value, label]) => `<option value="${_esc(value)}" ${selected === value ? 'selected' : ''}>${_esc(label)}</option>`).join('')}</select><div class="si-segment">${values.map(([value, label]) => `<button type="button" class="${selected === value ? 'is-on' : ''}" data-sh-action="editorSelect" data-field="${field}" data-value="${_esc(value)}">${_esc(label)}</button>`).join('')}</div>`;
  const statButtons = (selectedKeys, action, single = false) => `<div class="si-segment si-segment--stats">${ITEM_STATS.map(stat => `<button type="button" class="${selectedKeys.includes(stat.key) ? 'is-on' : ''}" data-sh-action="${action}" data-field="${single ? 'toucherStat' : ''}" data-value="${stat.key}">${stat.short}</button>`).join('')}</div>`;
  return `<div class="si-combat-grid">
    <label class="si-field"><span>Type d’arme</span><select class="input-field sh-modal-select" id="si-format" data-sh-action="weaponTypeDefaults" data-sh-on="change"><option value="">— Choisir —</option>${!known && currentFormat ? `<option value="${_esc(currentFormat)}" selected>${_esc(currentFormat)} (ancien)</option>` : ''}${_weaponFormats.map(format => `<option value="${_esc(format.label)}" ${currentFormat === format.label ? 'selected' : ''}>${_esc(format.label)}</option>`).join('')}</select></label>
    <div class="si-field"><span>Maniement</span>${segment('mains', hands, [['1 main','1 main'],['2 mains','2 mains'],['Polyvalente','Polyvalente']])}</div>
    <div class="si-field"><span>Nature</span>${segment('nature', nature, [['','Auto'],['Physique','Physique'],['Magique','Magique']])}</div>
    <div class="si-field si-combat-damage"><span>Dégâts</span><div class="si-damage-line"><input class="input-field" id="si-degats" value="${_esc(item?.degats || '')}" placeholder="1d8"><b>＋</b><input type="hidden" id="si-degats-stats-data" value="${_esc(JSON.stringify(damageStats))}">${statButtons(damageStats, 'editorDamageStat')}</div></div>
    <div class="si-field si-combat-touch"><span>Toucher</span><input type="hidden" id="si-toucherStat" value="${_esc(toucher)}">${statButtons(toucher ? [toucher] : [], 'editorSelect', true)}</div>
    <label class="si-field si-combat-range"><span>Portée</span><input class="input-field" id="si-portee" value="${_esc(item?.portee || '')}" placeholder="Contact"></label>
  </div>`;
}

function _siBonusCount(item = {}) {
  const stats = ITEM_STATS.reduce((sum, stat) => sum + Math.abs(Number(item?.[stat.store]) || 0), 0);
  const derived = ['caBonus','pvMaxBonus','pmMaxBonus','vitesseBonus','initiativeBonus'].reduce((sum, key) => sum + Math.abs(Number(item?.[key]) || 0), 0);
  const skills = Object.values(item?.skillBonuses || {}).reduce((sum, value) => sum + Math.abs(Number(value) || 0), 0);
  const relations = Object.values(item?.damageProfile || {}).reduce((sum, values) => sum + (Array.isArray(values) ? values.length : 0), 0);
  return stats + derived + skills + relations;
}

function _siStepperHtml(label, field, value) {
  const num = Number(value) || 0;
  return `<div class="si-stepper${num > 0 ? ' is-positive' : num < 0 ? ' is-negative' : ''}"><span>${label}</span><button aria-label="Diminuer" type="button" data-sh-action="editorStep" data-field="${field}" data-delta="-1">−</button><input type="number" id="si-${field}" value="${num}"><button aria-label="Augmenter" type="button" data-sh-action="editorStep" data-field="${field}" data-delta="1">＋</button></div>`;
}

function _siBonusHtml(item) {
  const parsed = shopDisplayStats(item || {});
  const skillBonuses = item?.skillBonuses || {};
  const chips = Object.entries(skillBonuses).filter(([, value]) => Number(value)).map(([name, value]) => _shopRenderSkillChipHTML(name, value)).join('');
  setTimeout(() => _shopPopulateSkillPicker(skillBonuses).catch(() => {}), 0);
  return `<div class="si-bonus-columns">
    <div><h4>Attributs</h4><div class="si-bonus-grid">${ITEM_STATS.map(stat => _siStepperHtml(stat.short, stat.store, parsed[stat.store])).join('')}</div></div>
    <div><h4>Dérivés</h4><div class="si-bonus-grid">${[
      ['CA','caBonus'],['PV','pvMaxBonus'],['PM','pmMaxBonus'],['Vit','vitesseBonus'],['Init','initiativeBonus'],
    ].map(([label, field]) => _siStepperHtml(label, field, item?.[field])).join('')}</div></div>
  </div>
  <div class="si-bonus-skills"><h4>Compétences</h4><div id="si-skill-chips" class="sh-skill-chips">${chips}</div><div class="si-skill-add"><input class="input-field" id="si-skill-picker" list="si-skill-options" placeholder="＋ Compétence… (Entrée)"><datalist id="si-skill-options"></datalist><input type="hidden" id="si-skill-val" value="1"></div></div>
  ${_shopRenderDamageProfileSection(item)}`;
}

function _siMetaHtml(item, tplKey) {
  const recipeChk = item?.hasRecipe != null ? !!item.hasRecipe : (item ? !item?.recipeMeta?.hidden : ['arme', 'armure', 'bijou'].includes(tplKey));
  const newUntilMs = _itemNewUntilMs(item);
  const newActive = item ? (newUntilMs > Date.now() || item.isNew === true) : true;
  const flag = (id, title, hint, checked) => `<label class="si-flag"><input type="checkbox" id="${id}" ${checked ? 'checked' : ''}><i></i><span><b>${title}</b><small>${hint}</small></span></label>`;
  return `<div class="si-meta-grid">
    ${flag('si-masque', 'Masqué aux joueurs', 'Disponible en butin, absent du catalogue public.', !!item?.masque)}
    ${flag('si-new', 'Nouveauté', 'Signalé pendant 14 jours.', newActive)}
    ${flag('si-has-recipe', 'Recette d’artisanat', 'Proposer dans les recettes.', recipeChk)}
  </div>`;
}

function _siCommerceHtml(item, tplKey) {
  const price = Math.max(0, Number(item?.prix) || 0);
  const rawStock = Number(item?.dispo);
  const infinite = item?.dispo == null || rawStock < 0;
  const stock = infinite ? '' : Math.max(0, Math.trunc(rawStock));
  return `<div class="si-commerce-fields">
    <label class="si-field si-commerce-price"><span>Prix d’achat</span>
      <div><input type="number" id="si-prix" value="${price || ''}" min="0" inputmode="numeric" placeholder="0" data-sh-action="prixInput" data-sh-on="input"><b>or</b></div>
      <small>Revente : <strong id="si-pv-val">${Math.round(price * PRIX_VENTE_RATIO)}</strong> or (60 %)</small>
    </label>
    <div class="si-field si-commerce-stock"><span>Stock</span><div>
      <div class="si-stock-stepper${infinite ? ' is-disabled' : ''}">
        <button aria-label="Diminuer" type="button" data-sh-action="editorStep" data-field="dispo" data-delta="-1" ${infinite ? 'disabled' : ''}>−</button>
        <input type="number" id="si-dispo" aria-label="Quantité en stock" placeholder="—" value="${stock}" min="0" inputmode="numeric" ${infinite ? 'disabled' : ''}>
        <button aria-label="Augmenter" type="button" data-sh-action="editorStep" data-field="dispo" data-delta="1" ${infinite ? 'disabled' : ''}>＋</button>
      </div>
      <input type="checkbox" id="si-dispo-infini" ${infinite ? 'checked' : ''} hidden>
      <button type="button" id="si-dispo-infini-btn" class="si-infinite-toggle${infinite ? ' is-on' : ''}" data-sh-action="dispoInfiniBtn" aria-pressed="${infinite}"><i></i><span>Illimité</span></button>
    </div></div>
  </div>${_siMetaHtml(item, tplKey)}`;
}

function _siSectionBody(section, tpl, item, tplKey) {
  if (section === 'identite') return _siIdentityHtml(item, tplKey);
  if (section === 'combat') {
    const prefill = _siEditorState?.prefill;
    const fields = tplKey === 'armure' ? ['slotArmure', 'typeArmure', 'ca'] : ['slotBijou'];
    const body = tplKey === 'arme' ? _siWeaponCombatHtml(item) : _siBuildFieldsSubset(tpl, item, fields);
    return `${prefill ? `<div class="si-prefill">✓ ${_esc(prefill.label)} a pré-rempli ${prefill.fields.map(_esc).join(', ')}.<button type="button" data-sh-action="editorUndoPrefill">Annuler</button></div>` : ''}${body}`;
  }
  if (section === 'bonus') return _siBonusHtml(item);
  if (section === 'traits') return _siBuildFieldsSubset(tpl, item, ['traits']);
  if (section === 'description') return _siBuildFieldsSubset(tpl, item, ['type', 'effet', 'description']);
  if (section === 'actions') {
    return `<input type="checkbox" id="si-consommable" ${item?.consommable ? 'checked' : ''} hidden>
    <button type="button" class="si-consumable-toggle${item?.consommable ? ' is-on' : ''}" data-sh-action="editorToggleConsumable" aria-pressed="${!!item?.consommable}"><i></i><span><b>Objet consommable</b> — perd 1 exemplaire à chaque utilisation</span></button>
    <div id="si-actions-host">${_shopRenderActionsSection(item?.actions)}</div>`;
  }
  if (section === 'commerce') return _siCommerceHtml(item, tplKey);
  if (section === 'lecture') {
    if (_shopReadableDraft?.unavailable) {
      return `<div class="si-readable-intro">${_shopIcon('book')}
        <div><strong>Texte indisponible</strong>
        <p>Rouvre l’article pour réessayer. Les autres modifications ne toucheront pas au texte enregistré.</p></div></div>`;
    }
    const readableContent = sanitizeRichTextHtml(item?.readableContent || '');
    return `<div class="si-readable-editor">
      <div class="si-readable-intro">
        ${_shopIcon('book')}
        <div>
          <strong>Contenu à découvrir après acquisition</strong>
          <p>Ce texte n'est jamais affiché dans la boutique. Le joueur pourra l'ouvrir depuis l'inventaire du personnage qui possède l'objet.</p>
        </div>
      </div>
      <label class="si-readable-title">
        <span>Titre du document</span>
        <input class="input-field" id="si-readable-title" value="${_esc(item?.readableTitle || '')}"
          placeholder="Ex. Chroniques de Vaudral — Tome I">
      </label>
      ${quillEditorHtml({
        id: 'si-readable-content',
        html: readableContent,
        placeholder: 'Écris ici l’histoire, la lettre, les notes ou le contenu du livre…',
        minHeight: 300,
      })}
      <small class="si-readable-hint">Laisse le texte vide si l'objet ne doit rien contenir de lisible.</small>
    </div>`;
  }
  return '';
}

function _siSectionHasContent(section, item = {}) {
  if (section === 'bonus') return ITEM_STATS.some(s => Number(item?.[s.store]))
    || ['pvMaxBonus','pmMaxBonus','vitesseBonus','initiativeBonus','caBonus'].some(k => Number(item?.[k]))
    || Object.values(item?.skillBonuses || {}).some(Number)
    || Object.values(item?.damageProfile || {}).some(a => Array.isArray(a) && a.length);
  if (section === 'traits') return Array.isArray(item?.traits) && item.traits.some(Boolean);
  if (section === 'actions') return !!item?.consommable || (item?.actions?.length || _shopActionsCache.length) > 0;
  if (section === 'description') return !!String(item?.effet || item?.description || item?.type || '').trim();
  if (section === 'lecture') return !!String(item?.readableTitle || '').trim() || !!sanitizeRichTextHtml(item?.readableContent || '').replace(/<[^>]*>/g, '').trim();
  return true;
}

function _siSectionStatus(section, item) {
  if (section === 'identite' && !String(item?.nom || '').trim()) return { cls: 'req', text: 'Nom requis' };
  if (section === 'combat' && item?.template === 'arme' && !item?.degats) return { cls: 'warn', text: 'Dégâts à définir' };
  if (section === 'commerce' && !(Number(item?.prix) > 0)) return { cls: 'warn', text: 'Prix à définir' };
  return _siSectionHasContent(section, item) ? { cls: 'ok', text: 'Renseigné' } : { cls: '', text: 'Facultatif' };
}

function _siSectionSummary(section, item = {}) {
  if (section === 'identite') return RARETE_NAMES[parseInt(item.rarete, 10) || 0] || '';
  if (section === 'combat') return item.template === 'arme' ? item.degats || '' : item.template === 'armure' ? (item.ca ? `CA ${item.ca}` : '') : item.slotBijou || '';
  if (section === 'bonus') { const count = _siBonusCount(item); return count ? `${count} bonus` : ''; }
  if (section === 'traits') {
    const count = Array.isArray(item.traits) ? item.traits.filter(Boolean).length : 0;
    return count ? `${plural(count, 'trait')}` : '';
  }
  if (section === 'actions') {
    const count = _shopActionsCache.length || (Array.isArray(item.actions) ? item.actions.length : 0);
    return count ? `${plural(count, 'action')}` : '';
  }
  return '';
}

function _siSectionHtml(section, tpl, item, tplKey) {
  const def = _SI_SECTION_DEF[section];
  const summary = _siSectionSummary(section, item);
  const title = section !== 'combat' ? def.label : tplKey === 'arme' ? 'Profil de combat' : 'Équipement';
  return `<section class="si-section" id="si-section-${section}" data-si-section="${section}">
    <header class="si-section-head">
      <h3>${title}</h3>
      <span class="si-section-summary"${summary ? '' : ' hidden'}>${_esc(summary)}</span>
    </header>
    <div class="si-section-body">${_siSectionBody(section, tpl, item, tplKey)}</div>
  </section>`;
}

function _siPageFor(section) {
  return ['combat', 'description'].includes(section) ? 'identite' : section;
}

const _siPageNames = { identite: 'Article', bonus: 'Bonus', traits: 'Traits', actions: 'Actions', lecture: 'Lecture', commerce: 'Image et vente' };

function _siNavHtml(sections, item) {
  const pages = sections.filter(id => id === _siPageFor(id));
  return `<div class="si-nav-buttons">${pages.map(section => {
    const status = _siSectionStatus(section, item);
    const label = _siPageNames[section];
    return `<button type="button" class="si-nav-row" data-sh-action="editorGoSection" data-section="${section}" title="${_esc(_SI_SECTION_DEF[section].label)} · Alt + ${sections.indexOf(section) + 1}">
      ${label}<i class="${status.cls}"></i></button>`;
  }).join('')}</div>
  <select id="si-nav-select" data-sh-action="editorGoSection" data-sh-on="change" aria-label="Rubrique de l’article">${pages.map(section =>
    `<option value="${section}">${_siPageNames[section]}</option>`).join('')}</select>
  <details class="si-keys"><summary aria-label="Raccourcis clavier" title="Raccourcis clavier">?</summary>
  <div class="si-nav-shortcuts"><span><kbd>Alt</kbd><i>+</i><kbd>1–${sections.length}</kbd> Aller à une section</span><span><kbd>Alt</kbd><i>+</i><kbd>Q</kbd> Saisie rapide</span><span><kbd>Ctrl</kbd><i>+</i><kbd>↵</kbd> Enregistrer</span></div></details>`;
}

// Tous les champs restent montés. Changer de rubrique ne reconstruit ni
// le texte enrichi, ni les contrôles d'action, ni l'image en cours d'édition.
function _siShowPage(section) {
  const state = _siEditorState;
  const editor = document.querySelector('.si-editor');
  if (!state || !editor) return;
  const pages = _SI_SECTIONS[state.draft.template] || _SI_SECTIONS.classique;
  state.page = pages.includes(section) ? _siPageFor(section) : 'identite';
  editor.dataset.page = state.page;
  editor.querySelectorAll('#si-editor-form [data-si-section]').forEach(panel => {
    panel.hidden = _siPageFor(panel.dataset.siSection) !== state.page;
  });
  editor.querySelectorAll('.si-nav-row').forEach(button => {
    const active = button.dataset.section === state.page;
    button.classList.toggle('is-on', active);
    button.setAttribute('aria-pressed', String(active));
  });
  const select = editor.querySelector('#si-nav-select');
  if (select) select.value = state.page;
  if (state.page === 'identite') {
    const mobile = editor.querySelector('.si-picture-mobile');
    if (mobile) mobile.innerHTML = `${_shopThumbnail(state.draft, _catInfo(state.draft.categorieId))}<span>Image</span>`;
  }
  const quick = document.getElementById('si-quick-entry');
  if (quick) quick.hidden = state.page !== 'identite' || !state.quickOpen;
  editor.querySelector('.si-quick-toggle')?.setAttribute('aria-expanded', String(!!quick && !quick.hidden));
  if (state.page === 'lecture') _siBindRichTextEditors(editor).catch(err => console.warn('[shop] Texte à lire', err));
}

function _siPreviewHtml(item) {
  const rarity = parseInt(item?.rarete, 10) || 0;
  const rarityName = RARETE_NAMES[rarity] || 'Sans rareté';
  const rarityColor = _rareteColor(rarityName) || 'var(--text-muted)';
  const tpl = item?.template || 'classique';
  const stock = Number(item?.dispo);
  const damageStats = _getDegatsStats(item || {});
  let subtype = [];
  let mainValue = '';
  let mainDetail = '';
  if (tpl === 'arme') {
    subtype = [item?.format, item?.mains || weaponHandsLabel(item || {}), item?.nature].filter(Boolean);
    mainValue = [item?.degats || '—', ...damageStats.map(_statShort)].join(' + ');
    mainDetail = [item?.toucherStat && `Toucher ${_statShort(item.toucherStat)}`, item?.portee].filter(Boolean).join(' · ');
  } else if (tpl === 'armure') {
    subtype = [item?.slotArmure, item?.typeArmure].filter(Boolean);
    mainValue = `CA ${signed(item?.ca)}`;
  } else if (tpl === 'bijou') {
    subtype = [item?.slotBijou].filter(Boolean);
  } else {
    subtype = [item?.type].filter(Boolean);
  }
  const chips = [
    ...ITEM_STATS.filter(stat => Number(item?.[stat.store])).map(stat => ({
      text: `${stat.short} ${signed(item[stat.store])}`,
      negative: Number(item[stat.store]) < 0,
      color: _statVisual(stat.key).color,
    })),
    ..._itemExtraEffects(item),
  ];
  const traits = _getItemTraits(item);
  const actionsCount = Array.isArray(item?.actions) ? item.actions.length : 0;
  const metadata = [
    actionsCount ? `${plural(actionsCount, 'action')}` : '',
    item?.consommable ? 'consommable' : '',
  ].filter(Boolean);
  const description = !['arme', 'armure', 'bijou'].includes(tpl) ? String(item?.effet || item?.description || '').trim() : '';
  const category = _cats.find(c => c.id === item?.categorieId);
  const hidden = item?.masque || category?.masquee;
  return `<article class="si-preview-card" style="--si-rarity:${_esc(rarityColor)};${_itemColorVars(_itemRarity(item), category)}">
    <div class="si-preview-body">
      <div class="si-preview-rarity">${_esc(rarityName)}${item.isNew ? '<em class="si-preview-badge is-new">Nouveau</em>' : ''}${subtype.length ? ` · <span>${_esc(subtype.join(' · '))}</span>` : ''}</div>
      <h3>${String(item?.nom || '').trim() ? _esc(item.nom) : '<span class="si-preview-placeholder">Sans nom</span>'}</h3>
    </div>
    <div class="si-preview-data">
      ${mainValue ? `<div class="si-preview-main"><b>${_esc(mainValue)}</b>${mainDetail ? `<small>${_esc(mainDetail)}</small>` : ''}</div>` : ''}
      ${description ? `<p class="si-preview-effect">${_esc(description)}</p>` : ''}
      ${chips.length ? `<div class="si-preview-chips">${chips.map(chip => `<span class="${chip.negative ? 'is-negative' : ''}"${chip.color ? ` style="--si-chip:${chip.color}"` : ''}>${_esc(chip.text)}</span>`).join('')}</div>` : ''}
      ${traits.length ? `<div class="shc-card-tags">${traits.map(t => _traitPurchasePill(item, t)).join('')}</div>` : ''}
      ${metadata.length ? `<div class="si-preview-meta">${_esc(metadata.join(' · '))}</div>` : ''}
      <footer><b>${_fmtOr(Number(item?.prix) || 0)} or</b><span>${stock < 0 || !Number.isFinite(stock) ? 'Stock illimité' : stock ? `${stock} en stock` : '<strong>Épuisé</strong>'}</span></footer>
    </div></article>
    ${hidden ? `<p class="si-preview-hidden">${_shopIcon('eyeOff')}${category?.masquee ? 'Catégorie masquée aux joueurs' : 'Masqué aux joueurs'}</p>` : ''}`;
}

function _siQuickResultsHtml(value) {
  const parsed = parseShopItemQuickEntry(value, { rarities: getRarities(), weaponFormats: _weaponFormats, damageTypes: _shopDamageTypes || [], template: _siEditorState?.draft?.template });
  if (!parsed.length) return `<span>Sépare les informations par des virgules : nom, type, dés, rareté, bonus, prix, stock…</span>`;
  const count = parsed.filter(x => !x.bad).length;
  return `<div>${parsed.map(x => `<i class="${x.bad ? 'bad' : ''}">${_esc(x.label)}</i>`).join('')}</div><button type="button" data-sh-action="editorApplyQuick" ${count ? '' : 'disabled'}>Appliquer ${plural(count, 'champ')} <kbd>↵</kbd></button>`;
}

function _siQuickHtml() {
  const value = _siEditorState?.quick || '';
  return `<div class="si-quick"><label>${_shopIcon('wand')}<input id="si-quick-input" aria-label="Saisie rapide" value="${_esc(value)}" placeholder="Saisie rapide : Lame de givre, épée, 1d8 + FOR, rare, DEX +1, 120 or, stock 2" autocomplete="off"><span class="si-quick-key"><kbd>Alt</kbd><i>+</i><kbd>Q</kbd></span></label><div id="si-quick-results">${_siQuickResultsHtml(value)}</div></div>`;
}

function _siDiffCount(current = {}, original = {}) {
  const ignored = new Set(['id', 'ordre', 'updatedAt']);
  return [...new Set([...Object.keys(current || {}), ...Object.keys(original || {})])]
    .filter(key => !ignored.has(key) && JSON.stringify(current?.[key]) !== JSON.stringify(original?.[key])).length;
}

function _siReadDraftFromDom() {
  const draft = _siEditorState?.draft;
  if (!draft) return null;
  const text = id => document.getElementById(id)?.value ?? '';
  const num = id => parseFloat(text(id)) || 0;
  draft.nom = text('si-nom').trim(); draft.categorieId = text('si-cat'); draft.template = _normalizeShopTemplate(text('si-template') || draft.template);
  draft.image = _siPendingImage ?? text('si-img-b64'); draft.rarete = parseInt(text('si-rarete'), 10) || 0;
  ['format','nature','mains','degats','toucherStat','portee','slotArmure','typeArmure','slotBijou','type','effet','description'].forEach(k => {
    const el = document.getElementById(`si-${k}`); if (el) draft[k] = el.value;
  });
  const readableTitle = document.getElementById('si-readable-title');
  if (readableTitle) draft.readableTitle = readableTitle.value;
  ['prix','ca','pvMaxBonus','pmMaxBonus','vitesseBonus','initiativeBonus','caBonus'].forEach(k => { if (document.getElementById(`si-${k}`)) draft[k] = num(`si-${k}`); });
  ITEM_STATS.forEach(stat => { if (document.getElementById(`si-${stat.store}`)) draft[stat.store] = num(`si-${stat.store}`); });
  // Les six champs visibles prennent le relais des anciens dictionnaires de
  // bonus. Sinon la preview (puis la fiche) conserve notamment un +2 retiré.
  if (document.getElementById('si-for')) {
    delete draft.fo;
    delete draft.statBonuses;
    delete draft.statsBonus;
  }
  const stockInput = document.getElementById('si-dispo');
  const stockInfinite = !!document.getElementById('si-dispo-infini')?.checked;
  const finiteStock = Math.max(0, parseInt(stockInput?.value, 10) || 0);
  if (!stockInfinite && stockInput) _siEditorState.lastFiniteStock = finiteStock;
  draft.dispo = stockInfinite ? -1 : finiteStock;
  draft.masque = !!document.getElementById('si-masque')?.checked; draft.isNew = !!document.getElementById('si-new')?.checked;
  draft.hasRecipe = !!document.getElementById('si-has-recipe')?.checked;
  draft.consommable = !!document.getElementById('si-consommable')?.checked;
  draft.actions = _shopCollectActions(); draft.damageProfile = _shopCollectDamageProfile() || draft.damageProfile || {};
  // Un changement de type masque des rubriques. Les conserver dans le brouillon
  // pour pouvoir faire demi-tour, mais jamais dans la vue du nouveau type.
  if (document.getElementById('si-traits-list')) {
    const traitRows = [...document.querySelectorAll('#si-traits-list .si-trait-row')];
    const traitLocks = _shopTraitLocksGet();
    draft.traits = traitRows.map(row => row.querySelector('textarea')?.value.trim()).filter(Boolean).concat(parseShopTraits(text('si-trait-new')));
    draft.nonRecyclableTraits = cleanNonRecyclableTraits(draft.traits,
      traitRows.map((row, index) => traitLocks[index] ? row.querySelector('textarea')?.value.trim() : '').filter(Boolean));
    delete draft.noRecycle;
  }
  if (document.getElementById('si-skill-chips')) {
    draft.skillBonuses = {};
    document.querySelectorAll('#si-skill-chips .sh-skill-chip').forEach(chip => {
      const value = parseInt(chip.dataset.val, 10);
      if (chip.dataset.skill && Number.isFinite(value) && value !== 0) draft.skillBonuses[chip.dataset.skill] = value;
    });
  }
  if (document.getElementById('si-degats-stats-data')) {
    try { draft.degatsStats = JSON.parse(text('si-degats-stats-data') || '[]'); } catch { draft.degatsStats = []; }
    draft.degatsStat = draft.degatsStats[0] || '';
    draft.statAttaque = draft.toucherStat || draft.degatsStat;
  }
  const content = document.querySelector('[data-rtq-id="si-readable-content"]');
  if (content?.classList.contains('ql-container')) draft.readableContent = getQuillHtml('si-readable-content');
  return draft;
}

function _siRefreshLive({ refreshPreview = true } = {}) {
  if (!_siEditorState || !document.getElementById('si-editor-form')) return;
  const item = _siReadDraftFromDom() || _siEditorState?.draft;
  if (!item) return;
  const subtitle = document.getElementById('si-editor-subtitle');
  if (subtitle) {
    const category = _cats.find(entry => entry.id === item.categorieId);
    subtitle.textContent = [item.nom || 'Sans nom', category?.nom || 'Non classé'].join(' · ');
  }
  const preview = document.getElementById('si-editor-preview');
  if (preview && refreshPreview) {
    const thumb = document.getElementById('si-img-preview-thumb');
    if (!item.image && thumb) {
      const art = shopPicture(item, item.template, _catInfo(item.categorieId));
      if (thumb._siArt !== art) {
        thumb.innerHTML = art;
        thumb._siArt = art;
      }
    }
    const previewHtml = _siPreviewHtml(_siDisplayItem(item));
    // Ne pas reconstruire l'aperçu à chaque frappe si son contenu n'a pas
    // réellement changé (notamment pendant l'écriture du texte enrichi).
    // Le remplacement de tout le DOM provoquait un reflow de la grille et des
    // retours à la ligne visuels dans l'éditeur central.
    if (preview._siPreviewHtml !== previewHtml) {
      preview.innerHTML = previewHtml;
      preview._siPreviewHtml = previewHtml;
    }
  }
  const sections = _SI_SECTIONS[_normalizeShopTemplate(item.template)] || _SI_SECTIONS.classique;
  sections.forEach(section => {
    const host = document.getElementById(`si-section-${section}`); if (!host) return;
    const summary = _siSectionSummary(section, item);
    const summaryEl = host.querySelector('.si-section-summary');
    if (summaryEl) { summaryEl.textContent = summary; summaryEl.hidden = !summary; }
  });
  const nav = document.getElementById('si-editor-nav');
  if (nav) sections.forEach(section => {
    const row = nav.querySelector(`.si-nav-row[data-section="${section}"]`);
    if (!row) return;
    const status = _siSectionStatus(section, item);
    const dot = row.querySelector('i');
    if (dot) dot.className = status.cls;
    row.setAttribute('aria-label', `${_siPageNames[section]} · ${status.text}`);
  });
  const dirty = document.getElementById('si-editor-dirty');
  const changes = _siDiffCount(item, _siEditorState.originalDraft || {});
  _siEditorState.dirty = !!changes;
  if (dirty) dirty.textContent = !item.nom?.trim() ? 'Nom requis' : changes ? 'Modifications non enregistrées' : '';
  dirty?.classList.toggle('is-dirty', !!changes);
  const save = document.getElementById('si-editor-save');
  const saveNew = document.getElementById('si-editor-save-new');
  if (save) save.disabled = _siEditorState.saving || !item.nom?.trim();
  if (saveNew) saveNew.disabled = _siEditorState.saving || !item.nom?.trim();
  document.querySelectorAll('.si-stepper input').forEach(input => {
    const stepper = input.closest('.si-stepper'); const value = Number(input.value) || 0;
    stepper?.classList.toggle('is-positive', value > 0); stepper?.classList.toggle('is-negative', value < 0);
  });
}

let _siRefreshFrame = 0;
let _siRefreshPreviewPending = false;
function _siScheduleRefreshLive({ refreshPreview = true } = {}) {
  _siRefreshPreviewPending ||= refreshPreview;
  if (_siRefreshFrame) return;
  _siRefreshFrame = requestAnimationFrame(() => {
    const shouldRefreshPreview = _siRefreshPreviewPending;
    _siRefreshFrame = 0;
    _siRefreshPreviewPending = false;
    _siRefreshLive({ refreshPreview: shouldRefreshPreview });
  });
}

function _siBindRichTextEditors(root) {
  return bindQuillEditors(root, {
    onUserEdit: id => {
      if (id !== 'si-readable-content') return;
      // Le texte long n'est pas affiché dans l'aperçu boutique : mettre à jour
      // seulement le brouillon et l'état « non enregistré », sans rerendre les
      // trois colonnes de la modal à chaque caractère.
      _siScheduleRefreshLive({ refreshPreview: false });
    },
  });
}

function _siRenderEditorPanels({ keepScroll = true } = {}) {
  const state = _siEditorState; if (!state) return;
  const scroll = document.getElementById('si-editor-scroll');
  const y = keepScroll ? scroll?.scrollTop || 0 : 0;
  const item = state.draft;
  const tplKey = _normalizeShopTemplate(item.template);
  const tpl = TEMPLATES[tplKey] || TEMPLATES.classique;
  const sections = _SI_SECTIONS[tplKey] || _SI_SECTIONS.classique;
  const nav = document.getElementById('si-editor-nav');
  const form = document.getElementById('si-editor-form');
  const commerce = document.getElementById('si-editor-commerce');
  if (nav) nav.innerHTML = _siNavHtml(sections, item);
  if (form) form.innerHTML = `<div id="si-quick-entry"${state.quickOpen ? '' : ' hidden'}>${_siQuickHtml()}</div>${sections.filter(section => section !== 'commerce').map(section => _siSectionHtml(section, tpl, item, tplKey)).join('')}`;
  if (commerce) commerce.innerHTML = _siSectionHtml('commerce', tpl, item, tplKey);
  _bindPrixListener(); _initAutocompletes();
  _siShowPage(state.page);
  if (scroll) scroll.scrollTop = y;
  _siRefreshLive();
}

function _siDisplayItem(draft) {
  const item = normalizeShopItemForTemplate(draft);
  if (item.template === 'classique') {
    item.description = item.effet ?? item.description ?? '';
    delete item.trait;
  }
  return item;
}

function _siHasReading(sanitized) {
  return _shopReadableDraft?.unavailable || !!sanitized.replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').trim()
    || /<(img|video|audio|iframe)\b/i.test(sanitized);
}

function _siPlayerHtml(item) {
  const cat = _cats.find(entry => entry.id === item.categorieId);
  const hidden = cat?.masquee || item.masque;
  const rarity = _itemRarity(item);
  const details = [cat?.nom, ..._itemTypeChips(item)].filter(Boolean);
  const st = shopItemBuyState(item);
  const readable = _siHasReading(sanitizeRichTextHtml(item.readableContent || ''));
  return `<div class="si-public-layout">
    <header class="si-public-hero" style="${_itemColorVars(rarity, cat)}">
      <div class="shd-podium${item.image ? ' has-art' : ''}">
        <span class="shd-visual" aria-hidden="true">${_shopThumbnail(item, cat)}</span>
      </div>
      <div class="shd-heading">
        <div class="shd-status">${rarity.n ? `<span class="shc-rar">${_esc(rarity.name)}</span>` : ''}${item.isNew ? '<span>Nouveau</span>' : ''}</div>
        <h2>${_esc(item.nom || 'Sans nom')}</h2>
        ${details.length ? `<p>${_esc(details.join(' · '))}</p>` : ''}
        <div class="shc-price"><b>${_fmtOr(st.prix)}</b> or</div>
      </div>
    </header>
    <div class="si-public-info">
      ${hidden ? `<div class="si-public-warning">${_shopIcon('eyeOff')}${cat?.masquee ? 'Catégorie masquée' : 'Article masqué'} · invisible au comptoir</div>` : ''}
      ${_publicArticleDetails(item, st, readable)}
    </div>
  </div>`;
}

// Le formulaire reste monté, notamment l’éditeur riche et ses sélections.
function _siTogglePlayerView(show) {
  const view = document.getElementById('si-player-view');
  const state = _siEditorState;
  if (!view || !state || state.saving) return;
  const editor = view.closest('.si-editor');
  const grid = editor.querySelector('.si-editor-grid');
  const trigger = editor.querySelector('[data-sh-action=editorPlayerView]');
  const open = show ?? view.hidden;
  if (open === !view.hidden) return;
  if (open) {
    _siToggleLibrary(false);
    editor.querySelector('.si-keys')?.removeAttribute('open');
    _siRefreshLive();
    view.innerHTML = _siPlayerHtml(_siDisplayItem(state.draft));
  }
  grid.hidden = open;
  view.hidden = !open;
  editor.classList.toggle('is-reading', open);
  document.getElementById('si-editor-title').textContent = open ? 'Vue joueur' : state.itemId ? 'Modifier l’article' : 'Nouvel article';
  const title = open ? 'Retour à l’édition' : 'Vue joueur';
  trigger.setAttribute('aria-pressed', String(open));
  trigger.setAttribute('aria-label', title);
  trigger.title = title;
  trigger.innerHTML = `${_shopIcon(open ? 'edit' : 'eye')}<span>${title}</span>`;
  if (open) {
    view.scrollTop = 0;
    view.focus({ preventScroll:true });
  } else {
    view.replaceChildren();
    const field = state.lastField;
    (field?.offsetWidth ? field : trigger).focus({ preventScroll:true });
  }
}

function _siEditorShellHtml(itemId, item) {
  const id = _esc(itemId || '');
  return `<div class="si-editor" data-item-id="${id}" data-page="identite">
    <header class="si-editor-head">
      <div class="si-editor-title">
        <h2 id="si-editor-title">${itemId ? 'Modifier l’article' : 'Nouvel article'}</h2>
        <small id="si-editor-subtitle">${_esc(item.nom || 'Définis ses propriétés et ses conditions de vente')}</small>
      </div>
      <button type="button" class="si-view-toggle" data-sh-action="editorPlayerView" aria-pressed="false" aria-controls="si-player-view" title="Vue joueur" aria-label="Vue joueur">${_shopIcon('eye')}<span>Vue joueur</span></button>
      <button type="button" class="si-quick-toggle" data-sh-action="editorQuick" aria-expanded="false" aria-controls="si-quick-entry" title="Saisie rapide · Alt + Q" aria-label="Saisie rapide">${_shopIcon('wand')}<span>Saisie rapide</span></button>
      <div class="si-editor-library">
        <button type="button" data-sh-action="editorToggleLibrary" aria-expanded="false" aria-controls="si-editor-library-menu" aria-label="Copier un article existant" title="Copier un article existant">${_shopIcon('copy')}<span>Partir d’un modèle</span></button>
        <div id="si-editor-library-menu" hidden>
          <label>${_shopIcon('search')}<input type="search" data-sh-action="editorFindModel" data-sh-on="input" placeholder="Rechercher un article…" aria-label="Modèle à copier"></label>
          <div id="si-library-choices"></div>
        </div>
      </div>
      <button type="button" class="si-editor-close" data-sh-action="editorCancel" aria-label="Fermer">${_shopIcon('x')}</button>
    </header>
    <div class="si-editor-grid">
      <nav id="si-editor-nav" aria-label="Rubriques de l’article"></nav>
      <main id="si-editor-scroll"><div id="si-editor-form"></div></main>
      <aside class="si-side" aria-label="Aperçu et vente">
        ${_siPictureHtml(item)}
        <div id="si-editor-preview"></div>
        <div id="si-editor-commerce"></div>
      </aside>
    </div>
    <section id="si-player-view" hidden tabindex="-1" aria-label="Vue joueur"></section>
    <footer class="si-editor-footer">
      <div id="si-editor-dirty"></div>
      <button type="button" class="ghost" data-sh-action="editorCancel">Annuler</button>
      <button type="button" id="si-editor-save-new" data-sh-action="saveItemNew" data-id="${id}" title="Ctrl+Maj+Entrée">Enregistrer &amp; nouveau</button>
      <button type="button" class="primary" id="si-editor-save" data-sh-action="saveItem" data-id="${id}" title="Ctrl+Entrée">Enregistrer <kbd>Ctrl ↵</kbd></button>
    </footer>
  </div>`;
}

function _siInstallCloseGuard() {
  setModalCloseGuard(() => {
    if (_siEditorState?.saving) return true;
    if (!_siEditorState?.dirty) return false;
    confirmModal('Quitter sans enregistrer les modifications ?', { title: 'Modifications non enregistrées' }).then(ok => {
      if (!ok) return;
      _siEditorState.dirty = false; clearModalCloseGuard(); closeModalDirect();
    });
    return true;
  });
}

async function openItemModal(itemId, seedItem = null) {
  _siPendingImage = undefined;
  const catalogItem = seedItem || (itemId ? _items.find(i=>i.id===itemId) : null);
  const adventureId = getCurrentAdventureId();
  const storedContent = itemId && catalogItem?.hasReadableContent !== false ? await getDocDataSilent('shopContent', itemId) : null;
  if (adventureId !== getCurrentAdventureId()) return;
  _shopReadableDraft = {
    unavailable: !!(catalogItem?.hasReadableContent && !storedContent?.html && !catalogItem.readableContent),
    itemId: itemId || '',
    title: storedContent?.title || catalogItem?.readableTitle || '',
    html: storedContent?.html || catalogItem?.readableContent || '',
  };
  const item = catalogItem ? {
    ...catalogItem,
    readableTitle: _shopReadableDraft.title,
    readableContent: _shopReadableDraft.html,
  } : null;
  _shopActionsCacheLoad(item?.actions || []);
  _shopEnsureSpellsModule().catch(() => {});

  const defCatId = item?.categorieId || _activeCat || '';
  const cat = _cats.find(c => c.id === defCatId);
  const draft = { ...(item || {}), categorieId: defCatId, template: _normalizeShopTemplate(item?.template || cat?.template), readableTitle: _shopReadableDraft.title, readableContent: _shopReadableDraft.html };
  _siEditorState = {
    adventureId, itemId: itemId || '', draft, originalDraft: _siClone(draft), dirty: false, quick: '', page: 'identite', saving: false,
    // Une catégorie ne doit proposer son type que tant que le MJ n'a pas
    // explicitement choisi « Arme / Armure / Bijou / Classique ». Sans cette
    // garde, choisir la catégorie après « Arme » pouvait refaire basculer une
    // création vide en « Classique » et faire disparaître le champ Toucher.
    templateExplicit: !!item?.template,
    lastFiniteStock: Number.isFinite(Number(draft.dispo)) && Number(draft.dispo) >= 0 ? Math.trunc(Number(draft.dispo)) : 0,
  };
  openModal('', _siEditorShellHtml(itemId, draft));
  document.getElementById('modal-overlay')?.setAttribute('aria-labelledby', 'si-editor-title');
  _siRenderEditorPanels({ keepScroll: false });
  _siReadDraftFromDom();
  _siEditorState.originalDraft = _siClone(_siEditorState.draft);
  _siRefreshLive();
  _siBindEditor();
  _siInstallCloseGuard();
  requestAnimationFrame(() => document.getElementById('si-nom')?.focus({ preventScroll: true }));

  // Un chargement tardif ne doit ni écraser les résistances d'origine, ni
  // réinitialiser les champs et la sélection de texte pendant la saisie.
  const current = _siEditorState;
  if (!_shopDamageTypes) _shopEnsureDamageTypes().then(() => {
    if (_siEditorState !== current) return;
    const profile = document.getElementById('si-dmgprof-rows')?.closest('.sh-dmgprof');
    if (!profile) return;
    profile.outerHTML = _shopRenderDamageProfileSection(current.draft);
    if (!current.originalDraft?.damageProfile || !Object.keys(current.originalDraft.damageProfile).length) {
      current.originalDraft.damageProfile = _siClone(_shopCollectDamageProfile() || {});
    }
    _siRefreshLive();
  }).catch(err => console.warn('[shop] Types de dégâts indisponibles', err));
}

function _siGoSection(section) {
  _siTogglePlayerView(false);
  const panel = document.getElementById(`si-section-${section}`);
  if (!panel) return;
  const narrow = window.matchMedia('(max-width: 900px)').matches;
  if (section !== 'commerce' || narrow) _siShowPage(section);
  const scroller = document.getElementById('si-editor-scroll');
  if (section === 'commerce') {
    const side = panel.closest('.si-side');
    if (side) side.scrollTop = 0;
    panel.querySelector('input:not([type="hidden"])')?.focus({ preventScroll:true });
  } else if (scroller) {
    scroller.scrollTop = 0;
    if (section !== _siPageFor(section)) panel.scrollIntoView({ block:'nearest' });
  }
}

function _siToggleQuick(force = false) {
  const entry = document.getElementById('si-quick-entry');
  if (!entry || !_siEditorState) return;
  _siEditorState.quickOpen = force || entry.hidden;
  _siGoSection('identite');
  entry.hidden = !_siEditorState.quickOpen;
  document.querySelector('.si-quick-toggle')?.setAttribute('aria-expanded', String(!entry.hidden));
  if (!entry.hidden) document.getElementById('si-quick-input')?.focus({ preventScroll:true });
}

function _siFindModel(value) {
  const result = document.getElementById('si-library-choices');
  if (!result) return;
  const matches = _items.filter(item => _searchIncludes([item.nom, item.type, _cats.find(c => c.id === item.categorieId)?.nom].join(' '), value.trim()))
    .sort((a, b) => String(a.nom || '').localeCompare(String(b.nom || ''), 'fr'));
  result.innerHTML = matches.slice(0, 30).map(item => {
    const cat = _cats.find(c => c.id === item.categorieId);
    return `<button type="button" data-sh-action="editorCopyItem" data-id="${_esc(item.id)}">
      ${shopPicture(item, _resolveItemTemplate(item), cat)}
      <span>${_esc(item.nom || 'Sans nom')}<small>${_esc(cat?.nom || 'Non classé')}</small></span><b>${_fmtOr(item.prix || 0)} or</b>
    </button>`;
  }).join('') || '<p>Aucun article trouvé.</p>';
  if (matches.length > 30) result.insertAdjacentHTML('beforeend', `<p>30 sur ${matches.length} · Précise la recherche</p>`);
  result.scrollTop = 0;
}

function _siToggleLibrary(force) {
  const menu = document.getElementById('si-editor-library-menu');
  if (!menu) return;
  menu.hidden = force == null ? !menu.hidden : !force;
  const trigger = document.querySelector('[data-sh-action="editorToggleLibrary"]');
  trigger?.setAttribute('aria-expanded', String(!menu.hidden));
  if (menu.hidden) return;
  const input = menu.querySelector('input');
  _siFindModel(input.value);
  input.focus({ preventScroll:true });
}


let _siEditorGlobalBound = false;
function _siBindEditor() {
  const editor = document.querySelector('.si-editor');
  if (!editor) return;
  if (!editor.dataset.uploadBound) {
    editor.dataset.uploadBound = '1';
    editor.addEventListener('focusin', event => {
      if (_siEditorState && event.target.closest('.si-editor-grid')) _siEditorState.lastField = event.target;
    });
    const dropTarget = event => event.target.closest('.si-picture');
    editor.addEventListener('dragover', event => {
      if (!dropTarget(event) || !event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      dropTarget(event).classList.add('is-over');
    });
    editor.addEventListener('dragleave', event => {
      const area = dropTarget(event);
      if (area && !area.contains(event.relatedTarget)) area.classList.remove('is-over');
    });
    editor.addEventListener('drop', event => {
      const area = dropTarget(event);
      if (!area || !event.dataTransfer.files.length) return;
      event.preventDefault();
      area.classList.remove('is-over');
      previewUpload('si-img-file', 'si-img-preview-thumb', 'si-img-b64', event.dataTransfer.files[0]);
    });
    editor.addEventListener('paste', event => {
      if (editor.classList.contains('is-reading') || event.target.closest('.rtq-wrap,.si-editor-library')) return;
      const image = Array.from(event.clipboardData?.files || []).find(file => file.type.startsWith('image/'));
      if (!image) return;
      event.preventDefault();
      previewUpload('si-img-file', 'si-img-preview-thumb', 'si-img-b64', image);
    });
  }
  if (!_siEditorGlobalBound) {
    _siEditorGlobalBound = true;
    document.addEventListener('app:modal-closed', () => {
      const closed = document.querySelector('#modal-body > .si-editor');
      if (!closed) return;
      closed.inert = true;
      _siEditorState = null;
      _shopReadableDraft = null;
      _siPendingImage = undefined;
    });
    window.matchMedia('(max-width: 900px)').addEventListener('change', event => {
      if (!event.matches && _siEditorState?.page === 'commerce') _siShowPage('identite');
    });
    document.addEventListener('pointerdown', event => {
      if (!_siEditorState) return;
      if (!event.target.closest('.si-editor-library')) _siToggleLibrary(false);
      if (!event.target.closest('.si-keys')) document.querySelector('.si-keys[open]')?.removeAttribute('open');
    });
    document.addEventListener('input', event => {
      if (!event.target?.closest?.('.si-editor')) return;
      if (event.target.closest('.si-editor-library')) return;
      // Quill possède son propre événement `text-change`. Laisser aussi
      // l'événement DOM remonter lançait deux actualisations par caractère.
      if (event.target?.closest?.('.rtq-wrap')) return;
      if (event.target.id === 'si-quick-input') {
        _siEditorState.quick = event.target.value;
        const out = document.getElementById('si-quick-results'); if (out) out.innerHTML = _siQuickResultsHtml(event.target.value);
        return;
      }
      _siScheduleRefreshLive();
    });
    document.addEventListener('change', event => {
      if (event.target?.closest?.('.si-editor')) _siRefreshLive();
    });
    document.addEventListener('keydown', event => {
      if (!_siEditorState || !document.querySelector('#modal-overlay.show .si-editor')) return;
      if (event.target.closest?.('.si-img-btn') && ['Enter',' '].includes(event.key)) {
        event.preventDefault(); document.getElementById('si-img-file')?.click(); return;
      }
      if (event.key === 'Escape' && document.querySelector('#si-player-view:not([hidden])')) {
        event.preventDefault(); event.stopImmediatePropagation(); _siTogglePlayerView(false); return;
      }
      if (event.key === 'Escape' && document.querySelector('#si-editor-library-menu:not([hidden])')) {
        event.preventDefault(); event.stopImmediatePropagation(); _siToggleLibrary(false);
        document.querySelector('[data-sh-action="editorToggleLibrary"]')?.focus(); return;
      }
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 'q') { event.preventDefault(); _siToggleQuick(true); return; }
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault(); document.getElementById(event.shiftKey ? 'si-editor-save-new' : 'si-editor-save')?.click(); return;
      }
      if (event.altKey && /^[1-9]$/.test(event.key)) {
        const section = (_SI_SECTIONS[_siEditorState?.draft?.template] || [])[Number(event.key) - 1];
        if (section) { event.preventDefault(); _siGoSection(section); }
      }
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.target?.id === 'si-trait-new') { event.preventDefault(); addShopTraitsFromInput(event.target); return; }
      if (event.key === 'Enter' && event.target?.id === 'si-skill-picker') { event.preventDefault(); addSkillBonus(); _siRefreshLive(); return; }
      if (event.key === 'Enter' && event.target?.id === 'si-quick-input') { event.preventDefault(); shHandlers.editorApplyQuick?.(); }
    }, true);
  }
}

function _siApplyWeaponDefaultsToDraft(draft, family) {
  if (!family || !hasWeaponDefaults(family.defaults)) return;
  const defaults = normalizeWeaponDefaults(family.defaults);
  const setIfEmpty = (key, value) => {
    if (value == null || value === '' || (Array.isArray(value) && !value.length)) return;
    if (draft[key] == null || draft[key] === '' || (Array.isArray(draft[key]) && !draft[key].length) || Number(draft[key]) === 0) draft[key] = _siClone(value);
  };
  setIfEmpty('degats', defaults.degats); setIfEmpty('degatsStats', defaults.degatsStats);
  setIfEmpty('toucherStat', defaults.toucherStat); setIfEmpty('portee', defaults.portee);
  setIfEmpty('mains', defaults.mains); setIfEmpty('nature', defaults.nature);
  if (defaults.caBonus) setIfEmpty('caBonus', defaults.caBonus);
}

function _siApplyQuick() {
  const state = _siEditorState; if (!state) return;
  const parsed = parseShopItemQuickEntry(state.quick, { rarities: getRarities(), weaponFormats: _weaponFormats, damageTypes: _shopDamageTypes || [], template: state.draft.template }).filter(result => !result.bad);
  if (!parsed.length) return;
  _siReadDraftFromDom();
  const relations = damageProfileToRelations(state.draft.damageProfile || {});
  parsed.forEach(result => {
    Object.assign(state.draft, result.patch || {});
    if (result.weapon) _siApplyWeaponDefaultsToDraft(state.draft, result.weapon);
    if (result.trait) state.draft.traits = [...(state.draft.traits || []), result.trait];
    if (result.damage) relations[result.damage.typeId] = result.damage.relation;
  });
  state.draft.damageProfile = relationsToDamageProfile(relations);
  state.quick = '';
  _siRenderEditorPanels();
  showNotif(`${plural(parsed.length, 'champ')} appliqué${parsed.length > 1 ? 's' : ''}.`, 'success');
  requestAnimationFrame(() => document.getElementById('si-quick-input')?.focus({ preventScroll: true }));
}

async function _siCopyExistingItem(itemId, fromCounter = false) {
  const state = _siEditorState;
  const source = _items.find(item => item.id === itemId);
  if (!STATE.isAdmin || !source || (!fromCounter && !state)) return;
  const scope = getCurrentAdventureId();
  if (!fromCounter) {
    _siToggleLibrary(false);
    if (state.dirty && !await confirmModal('Remplacer le brouillon par une copie de cet article ?', { title: 'Copier un article' })) return;
  }
  const content = source.hasReadableContent === false ? null : await getDocDataSilent('shopContent', itemId);
  if (scope !== getCurrentAdventureId() || !STATE.isAdmin || _siEditorState !== state) return;
  if (source.hasReadableContent && !content?.html && !source.readableContent) {
    showNotif('Texte à lire indisponible. Réessaie pour copier l’article en entier.', 'error');
    return;
  }
  if (!fromCounter && !document.querySelector('.si-editor')) return;
  _siPendingImage = undefined;
  const copy = _siClone(source);
  delete copy.id; delete copy.ordre;
  copy.nom = `${copy.nom || 'Article'} (copie)`;
  copy.readableTitle = content?.title || copy.readableTitle || '';
  copy.readableContent = content?.html || copy.readableContent || '';
  if (fromCounter) {
    if (!document.getElementById('sh-inspector') || document.querySelector('.modal-overlay.open')) return;
    await openItemModal('', copy);
    if (_siEditorState) {
      _siEditorState.originalDraft = {};
      _siEditorState.dirty = true;
      _siRefreshLive();
      document.getElementById('si-nom')?.select();
    }
    return;
  }
  _shopReadableDraft = { itemId: '', title: copy.readableTitle, html: copy.readableContent };
  _shopActionsCacheLoad(copy.actions || []);
  _siEditorState = {
    adventureId: state.adventureId, itemId: '', draft: copy, originalDraft: {}, dirty: true, quick: '', page: 'identite', templateExplicit: true, saving: false,
    lastFiniteStock: Number.isFinite(Number(copy.dispo)) && Number(copy.dispo) >= 0 ? Math.trunc(Number(copy.dispo)) : 0,
  };
  const body = document.getElementById('modal-body');
  if (body) body.innerHTML = _siEditorShellHtml('', copy);
  _siRenderEditorPanels({ keepScroll: false }); _siBindEditor(); _siRefreshLive();
  showNotif(`Copie de « ${source.nom || 'Article'} » prête.`, 'success');
}

function _siStep(field, delta) {
  const input = document.getElementById(`si-${field}`); if (!input) return;
  input.value = String((parseInt(input.value, 10) || 0) + Number(delta || 0));
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

const _pendingAutocompletes = [];

function _initAutocompletes() {
  _pendingAutocompletes.splice(0).forEach(({ id, options }) => initAutocomplete(id, options));
}

function _buildFieldsHtml(tpl,item) {
  if(!tpl?.fields) return '';
  _pendingAutocompletes.length = 0;
  let html=`<div class="sh-fields-grid">`;
  tpl.fields.forEach(f=>{
    let val = getShopItemEditableText(item, f.id);
    if(f.id==='prix'){
      const pv=Math.round((parseFloat(val)||0)*PRIX_VENTE_RATIO);
      html+=`<div class="form-group"><label>${f.label}</label>
        <div class="sh-prix-wrap">
          <input type="number" class="input-field" id="si-${f.id}" value="${val}" min="0" data-sh-action="prixInput" data-sh-on="input">
          <span class="sh-prix-vente-display" id="si-prix-vente" title="Prix de rachat — 60% du prix d'achat">🔄<strong id="si-pv-val">${pv}</strong></span>
        </div></div>`;
    } else if(f.type==='rarete'){
      html+=`<div class="form-group"><label>${f.label}</label>${buildRaretePicker('si', val)}</div>`;
    } else if(f.type==='dispo'){
      const isInfini=val!==undefined&&val!==''&&parseInt(val)<0;
      const dispoVal=isInfini?'':(val===''?'':parseInt(val)||'');
      html+=`<div class="form-group"><label>${f.label}</label>
        <div class="sh-dispo-wrap">
          <input type="number" class="input-field" id="si-dispo" value="${dispoVal}" min="0"
            placeholder="${isInfini?'∞':'3'}" ${isInfini?'disabled':''}>
          <input type="checkbox" id="si-dispo-infini" class="sh-dispo-infini-cb" ${isInfini?'checked':''}
            data-sh-action="dispoInfini" data-sh-on="change" hidden>
          <button type="button" class="sh-dispo-infini-btn ${isInfini?'is-on':''}"
            id="si-dispo-infini-btn" title="Activer le stock illimité"
            data-sh-action="dispoInfiniBtn">
            <span class="sh-dispo-infini-ico">∞</span>
            <span class="sh-dispo-infini-txt">Illimité</span>
          </button>
        </div></div>`;
    } else if(f.type==='select'){
      // Maniement : les anciennes armes le déduisent du libellé « 2M ».
      if (f.id === 'mains' && !val && item) val = weaponHandsLabel(item);
      const configured = f.id === 'slotArmure' ? getEquipmentItemOptions('armor')
        : f.id === 'typeArmure' ? getArmorTypeOptions()
        : f.id === 'slotBijou' ? getEquipmentItemOptions('accessory') : (f.options || []);
      const options = [...new Set([...configured, ...(val ? [val] : [])])];
      // « Nature » : vide = auto (physique/magique selon le type d'arme) → compat
      // ascendante, aucune arme existante n'est modifiée tant qu'on n'y touche pas.
      const emptyLabel = f.id === 'nature' ? 'Auto (selon le type d\'arme)' : '— Choisir —';
      if (f.id === 'nature' || f.id === 'mains') {
        html += `<div class="form-group"><label>${f.label}</label><select id="si-${f.id}" hidden><option value="">${emptyLabel}</option>${options.map(o=>`<option value="${_esc(o)}" ${val===o?'selected':''}>${_esc(o)}</option>`).join('')}</select>
          <div class="si-segment">${[['', f.id === 'nature' ? 'Auto' : 'Auto'], ...options.map(o => [o, o])].map(([value, label]) => `<button type="button" class="${val === value ? 'is-on' : ''}" data-sh-action="editorSelect" data-field="${f.id}" data-value="${_esc(value)}">${_esc(label)}</button>`).join('')}</div></div>`;
      } else {
        html+=`<div class="form-group"><label>${f.label}</label>
          <select class="input-field sh-modal-select" id="si-${f.id}">
            <option value="">${emptyLabel}</option>
            ${options.map(o=>`<option value="${_esc(o)}" ${val===o?'selected':''}>${_esc(o)}</option>`).join('')}
          </select></div>`;
      }
    } else if(f.type==='format_select'){
      // Type d'arme : une ancienne arme (format « Arme 1M CaC Phy. » supprimé)
      // est présélectionnée sur son type saisi ; une valeur inconnue est conservée.
      const current = resolveWeaponFamily(_weaponFormats, item || {})?.label || val;
      const known = _weaponFormats.some(o => o.label === current);
      html+=`<div class="form-group"><label>${f.label}</label>
        <select class="input-field sh-modal-select" id="si-${f.id}" data-sh-action="weaponTypeDefaults" data-sh-on="change">
          <option value="">— Choisir —</option>
          ${!known && current ? `<option value="${_esc(current)}" selected>${_esc(current)} (ancien)</option>` : ''}
          ${_weaponFormats.map(o=>`<option value="${_esc(o.label)}" ${current===o.label?'selected':''}>${_esc(o.label)}</option>`).join('')}
        </select></div>`;
    } else if(f.type==='damage_with_stat'){
      const statsArr = _getDegatsStats(item||{});
      const statsJson = JSON.stringify(statsArr).replace(/"/g,'&quot;');
      html+=`<div class="form-group sh-field-full"><label>${f.label}</label>
        <div class="sh-dmg-row">
          <input class="input-field sh-dmg-dice" id="si-degats" value="${item?.degats||''}" placeholder="${f.placeholder||'1d6, 2d4...'}">
          <input type="hidden" id="si-degats-stats-data" value="${statsJson}">
          <div id="si-degats-stats-list" class="sh-dmg-chips">
            ${statsArr.map((key,i)=>_renderDegatsStatChip(key,i)).join('')}
          </div>
          <button type="button" class="sh-dmg-add" data-sh-action="degatsAdd">+ Mod</button>
        </div>
        <div style="font-size:0.72rem;color:var(--text-dim);margin-top:0.4rem">Ex : 2d4 + For + Sa pour les Bandes du moine.</div>
      </div>`;
    } else if(f.type==='stat_select'){
      const selected = _normalizeStatKey(item?.[f.id] || item?.toucher || item?.statAttaque || '');
      html+=`<div class="form-group"><label>${f.label}</label><select id="si-${f.id}" hidden><option value="">— Choisir —</option>${ITEM_STATS.map(stat=>`<option value="${stat.key}" ${selected===stat.key?'selected':''}>${stat.label}</option>`).join('')}</select>
        <div class="si-segment si-segment--stats">${ITEM_STATS.map(stat => `<button type="button" class="${selected === stat.key ? 'is-on' : ''}" data-sh-action="editorSelect" data-field="${f.id}" data-value="${stat.key}">${stat.short}</button>`).join('')}</div></div>`;
    } else if(f.type==='stat_bonus_grid'){
      const parsed = shopDisplayStats(item || {});
      html+=`<div class="form-group sh-field-full"><label>${f.label}</label>
        <div class="sh-bonus-row">
          ${ITEM_STATS.map(stat=>`<div class="si-stepper"><span>${stat.short}</span><button aria-label="Diminuer" type="button" data-sh-action="editorStep" data-field="${stat.store}" data-delta="-1">−</button><input type="number" id="si-${stat.store}" value="${parsed[stat.store]||0}"><button aria-label="Augmenter" type="button" data-sh-action="editorStep" data-field="${stat.store}" data-delta="1">＋</button></div>`).join('')}
        </div>
      </div>`;
    } else if(f.type==='derived_bonus_grid'){
      // Bonus dérivés : +X PV max, +X PM max, +X Vitesse, +X Initiative
      const D = [
        { id:'pvMaxBonus',     short:'PV',   label:'PV max',     icon:'❤️' },
        { id:'pmMaxBonus',     short:'PM',   label:'PM max',     icon:'✨' },
        { id:'vitesseBonus',   short:'Vit',  label:'Vitesse',    icon:'👢' },
        { id:'initiativeBonus',short:'Init', label:'Initiative', icon:'⚡' },
        { id:'caBonus',        short:'CA',   label:'Classe d\'Armure', icon:'🛡️' },
      ];
      html+=`<div class="form-group sh-field-full"><label>${f.label} <span style="font-size:.7rem;color:var(--text-dim);font-weight:400">— ajoutés au calcul de base quand l'objet est équipé</span></label>
        <div class="sh-bonus-row">
          ${D.map(d=>`<div class="si-stepper" title="${d.label}"><span>${d.icon} ${d.short}</span><button aria-label="Diminuer" type="button" data-sh-action="editorStep" data-field="${d.id}" data-delta="-1">−</button><input type="number" id="si-${d.id}" value="${item?.[d.id]||0}"><button aria-label="Augmenter" type="button" data-sh-action="editorStep" data-field="${d.id}" data-delta="1">＋</button></div>`).join('')}
        </div>
      </div>`;
    } else if(f.type==='skill_bonus_grid'){
      // Bonus de compétences en mode "chips ajoutables" — UX compacte.
      // Le MJ ajoute uniquement les compétences pertinentes via un sélecteur.
      const sb = item?.skillBonuses || {};
      const chips = Object.entries(sb)
        .filter(([_, v]) => parseInt(v) !== 0 && v !== '')
        .map(([name, val]) => _shopRenderSkillChipHTML(name, val))
        .join('');
      html+=`<div class="form-group sh-field-full">
        <label>${f.label} <span style="font-size:.7rem;color:var(--text-dim);font-weight:400">— bonus sur les jets de compétences (Intimidation, Perception…)</span></label>
        <div id="si-skill-chips" class="sh-skill-chips" style="display:flex;flex-wrap:wrap;gap:.4rem;margin-bottom:.4rem;min-height:1.5rem">
          ${chips || '<span class="sh-skill-empty" style="font-size:.75rem;color:var(--text-dim);font-style:italic">Aucun bonus — clique sur ＋ pour en ajouter</span>'}
        </div>
        <div style="display:flex;gap:.4rem;align-items:center">
          <select class="input-field" id="si-skill-picker" style="flex:1">
            <option value="">— Choisir une compétence —</option>
          </select>
          <input type="number" class="input-field" id="si-skill-val" placeholder="+1" min="-10" max="10"
            style="width:80px;text-align:center">
          <button aria-label="Ajouter une compétence" type="button" class="btn btn-outline btn-sm" data-sh-action="skillAdd">＋</button>
        </div>
      </div>`;
      // Le HTML n'est pas encore dans le DOM (on construit la string).
      // On défère le populate au prochain tick pour que getElementById trouve le select.
      setTimeout(() => _shopPopulateSkillPicker(sb).catch(() => {}), 0);
    } else if(f.type==='textarea'){
      html+=`<div class="form-group sh-field-full"><label>${f.label}</label>
        <textarea class="input-field" id="si-${f.id}" rows="2">${_esc(val)}</textarea></div>`;
    } else if(f.type==='trait_list'){
      const traitsArr = Array.isArray(item?.traits) ? item.traits : (item?.trait ? [item.trait] : []);
      const traitsJson = JSON.stringify(traitsArr).replace(/"/g,'&quot;');
      const locked = new Set(nonRecyclableTraitNames(item).map(name => _norm(name)));
      const locksJson = JSON.stringify(traitsArr.map(name => locked.has(_norm(name)))).replace(/"/g,'&quot;');
      html+=`<div class="form-group sh-field-full">
        <p class="si-trait-notice">Un trait recyclable peut devenir un fragment. Un trait permanent ne peut être ni remplacé ni récupéré au démontage.</p>
        <input type="hidden" id="si-traits-data" value="${traitsJson}">
        <input type="hidden" id="si-trait-locks-data" value="${locksJson}">
        <div id="si-traits-list" class="si-traits-list">
          ${traitsArr.map((t, i) => _siTraitRow(t, i, locked.has(_norm(t)))).join('')}
        </div>
        <div class="si-trait-entry"><textarea class="input-field si-trait-new" id="si-trait-new" rows="1" placeholder="Nom et effet · un trait par ligne" aria-label="Nouveau trait" autocomplete="off"></textarea>
          <button type="button" class="shc-btn" data-sh-action="editorAppendTrait">${_shopIcon('plus')}Ajouter</button></div>
      </div>`;
    } else {
      if (f.type === 'autocomplete') {
        const opts = [...new Set(_items.map(i => i?.[f.id]).filter(Boolean))];
        const inputId = `si-${f.id}`;
        _pendingAutocompletes.push({ id: inputId, options: opts });
        html+=`<div class="form-group" style="position:relative"><label>${f.label}</label>
          ${autocompleteHTML({ id: inputId, value: val, placeholder: f.placeholder || '' })}
        </div>`;
      } else {
        const inputType = f.type === 'number' ? 'number' : 'text';
        html+=`<div class="form-group"><label>${f.label}</label>
          <input type="${inputType}" class="input-field" id="si-${f.id}" value="${val}" placeholder="${f.placeholder||''}"></div>`;
      }
    }
  });
  html+=`</div>`;
  return html;
}

function _bindPrixListener() {
  const input=document.getElementById('si-prix');
  if(input) input.addEventListener('input',()=>updatePrixVente(input.value));
}

// ── Gestion dynamique des traits (trait_list) ─────────────────────────────────
function _shopTraitsGet() {
  const hidden = document.getElementById('si-traits-data');
  try { return JSON.parse(hidden?.value || '[]'); } catch { return []; }
}
function _shopTraitsSet(arr) {
  const hidden = document.getElementById('si-traits-data');
  if (hidden) hidden.value = JSON.stringify(arr);
}
function _shopTraitLocksGet() {
  const hidden = document.getElementById('si-trait-locks-data');
  try { return JSON.parse(hidden?.value || '[]').map(Boolean); } catch { return []; }
}
function _shopTraitLocksSet(arr) {
  const hidden = document.getElementById('si-trait-locks-data');
  if (hidden) hidden.value = JSON.stringify(arr.map(Boolean));
}
function _siTraitRow(t, i, permanent) {
  return `<div class="si-trait-row${permanent ? ' is-no-recycle' : ''}" data-trait-idx="${i}">
    <textarea rows="1" class="input-field" data-sh-action="traitUpdate" data-sh-on="input" data-idx="${i}" aria-label="Trait ${i + 1}" placeholder="Nom et effet">${_esc(t)}</textarea>
    <button type="button" class="si-trait-recycle" data-sh-action="traitRecycle" data-idx="${i}"
      title="${permanent ? 'Rendre ce trait recyclable' : 'Rendre ce trait permanent'}"
      aria-label="${permanent ? 'Trait non recyclable' : 'Trait recyclable'}" aria-pressed="${permanent}">
      ${_shopIcon(permanent ? 'lock' : 'undo')}${permanent ? 'Permanent' : 'Recyclable'}
    </button>
    <button type="button" data-sh-action="traitRemove" data-idx="${i}" aria-label="Retirer le trait">${_shopIcon('x')}</button>
  </div>`;
}

function _shopTraitsRender(arr) {
  const list = document.getElementById('si-traits-list');
  if (!list) return;
  const locks = _shopTraitLocksGet();
  list.innerHTML = arr.map((trait, i) => _siTraitRow(trait, i, !!locks[i])).join('');
}
function addShopTrait() {
  const arr = _shopTraitsGet(); const locks = _shopTraitLocksGet(); arr.push(''); locks.push(false); _shopTraitsSet(arr); _shopTraitLocksSet(locks); _shopTraitsRender(arr);
  const list = document.getElementById('si-traits-list');
  const inputs = list?.querySelectorAll('textarea');
  inputs?.[inputs.length-1]?.focus();
}
function updateShopTrait(i, val) {
  const arr = _shopTraitsGet(); arr[i] = val; _shopTraitsSet(arr);
}
function removeShopTrait(i) {
  const arr = _shopTraitsGet(); const locks = _shopTraitLocksGet(); arr.splice(i,1); locks.splice(i,1); _shopTraitsSet(arr); _shopTraitLocksSet(locks); _shopTraitsRender(arr);
}
function toggleShopTraitRecycling(i) {
  const locks = _shopTraitLocksGet(); locks[i] = !locks[i]; _shopTraitLocksSet(locks); _shopTraitsRender(_shopTraitsGet());
}

// ── Gestion dynamique des modificateurs de dégâts ─────────────────────────────
function _renderDegatsStatChip(key, i) {
  return `<span class="sh-dmg-sep">+</span><span class="sh-dmg-chip" data-dstat-idx="${i}">
    <select data-sh-action="degatsUpdate" data-sh-on="change" data-idx="${i}">
      ${ITEM_STATS.map(s=>`<option value="${s.key}" ${key===s.key?'selected':''}>${s.short}</option>`).join('')}
    </select>
    <button type="button" title="Retirer ce modificateur" data-sh-action="degatsRemove" data-idx="${i}">✕</button>
  </span>`;
}
function _shopDegatsStatsGet() {
  const hidden = document.getElementById('si-degats-stats-data');
  try { return JSON.parse(hidden?.value || '[]'); } catch { return []; }
}
function _shopDegatsStatsSet(arr) {
  const hidden = document.getElementById('si-degats-stats-data');
  if (hidden) hidden.value = JSON.stringify(arr);
}
function _shopDegatsStatsRender(arr) {
  const list = document.getElementById('si-degats-stats-list');
  if (!list) return;
  list.innerHTML = arr.map((key,i)=>_renderDegatsStatChip(key,i)).join('');
}
function addShopDegatsStat() {
  const arr = _shopDegatsStatsGet();
  arr.push(ITEM_STATS[0].key);
  _shopDegatsStatsSet(arr);
  _shopDegatsStatsRender(arr);
}
function updateShopDegatsStat(i, val) {
  const arr = _shopDegatsStatsGet(); arr[i] = val; _shopDegatsStatsSet(arr);
}
function removeShopDegatsStat(i) {
  const arr = _shopDegatsStatsGet(); arr.splice(i,1); _shopDegatsStatsSet(arr); _shopDegatsStatsRender(arr);
}

// ── Pré-remplissage par type d'arme ─────────────────────────────────────────
// Applique les défauts du type choisi aux champs VIDES, ou encore égaux à ce
// qu'un type précédent avait pré-rempli (data-type-default) : une valeur saisie
// à la main n'est jamais écrasée.
function _siApplyWeaponFamilyIdentity(target, selectedValue) {
  if (!target) return null;
  const selected = String(selectedValue || '').trim();
  const family = _weaponFormats.find(entry => entry.label === selected) || null;
  const label = family?.label || selected;
  // `formatId`, `format`, `sousType` et `typeArme` ont tous servi de source de
  // vérité au fil des versions. Les garder alignés évite qu'une ancienne valeur
  // reprenne la priorité quand l'éditeur reconstruit la section Combat.
  target.format = label;
  target.formatId = family?.id || '';
  target.sousType = label;
  target.typeArme = label;
  return family;
}

function applyWeaponTypeDefaults(select) {
  const family = _siApplyWeaponFamilyIdentity(_siEditorState?.draft, select?.value);
  if (!family || !hasWeaponDefaults(family.defaults)) return;
  const trackedFields = ['degats','toucherStat','portee','mains','nature','caBonus'];
  const before = Object.fromEntries(trackedFields.map(key => [key, document.getElementById(`si-${key}`)?.value ?? '']));
  before.degatsStats = _shopDegatsStatsGet();
  const d = normalizeWeaponDefaults(family.defaults);
  const filled = [];
  const fill = (el, value, label) => {
    if (!el || value === '' || value == null) return;
    const current = String(el.value ?? '');
    const untouched = current === '' || (el.dataset.typeDefault != null && el.dataset.typeDefault === current)
      || (el.type === 'number' && (parseInt(current, 10) || 0) === 0);
    if (!untouched) return;
    el.value = String(value);
    el.dataset.typeDefault = String(value);
    filled.push(label);
  };
  fill(document.getElementById('si-degats'), d.degats, 'dégâts');
  fill(document.getElementById('si-toucherStat'), d.toucherStat, 'toucher');
  fill(document.getElementById('si-portee'), d.portee, 'portée');
  fill(document.getElementById('si-mains'), d.mains, 'maniement');
  if (d.caBonus) fill(document.getElementById('si-caBonus'), d.caBonus, 'CA');
  const hidden = document.getElementById('si-degats-stats-data');
  if (hidden && d.degatsStats.length) {
    const current = hidden.value || '[]';
    if (current === '[]' || current === hidden.dataset.typeDefault) {
      _shopDegatsStatsSet(d.degatsStats);
      _shopDegatsStatsRender(d.degatsStats);
      hidden.dataset.typeDefault = hidden.value;
      filled.push('stats de dégâts');
    }
  }
  if (filled.length) {
    if (_siEditorState) _siEditorState.prefill = { label: family.label, fields: filled, before };
    showNotif(`📋 ${family.label} : ${filled.join(', ')} pré-rempli${filled.length > 1 ? 's' : ''}`, 'info');
  }
}
function addShopTraitsFromInput(input) {
  const additions = parseShopTraits(input?.value);
  if (!additions.length) return;
  const arr = [..._shopTraitsGet(), ...additions];
  const locks = [..._shopTraitLocksGet(), ...additions.map(() => false)];
  _shopTraitsSet(arr); _shopTraitLocksSet(locks); _shopTraitsRender(arr);
  input.value = '';
  _siRefreshLive();
  requestAnimationFrame(() => input.focus({ preventScroll: true }));
}

function toggleDispoInfini(cb){
  const input=document.getElementById('si-dispo');
  const btn=document.getElementById('si-dispo-infini-btn');
  if(!input) return;
  if(cb.checked){
    const current = Math.max(0, parseInt(input.value, 10) || 0);
    if (_siEditorState) _siEditorState.lastFiniteStock = current;
    input.value=''; input.disabled=true; input.placeholder='∞';
    btn?.classList.add('is-on');
    btn?.setAttribute('aria-pressed', 'true');
  } else {
    const previous = Math.max(0, Number(_siEditorState?.lastFiniteStock) || 0);
    input.disabled=false; input.placeholder='0'; input.value=String(previous);
    btn?.classList.remove('is-on');
    btn?.setAttribute('aria-pressed', 'false');
    input.focus();
  }
  const stepper = input.closest('.si-stock-stepper');
  stepper?.classList.toggle('is-disabled', cb.checked);
  stepper?.querySelectorAll('button').forEach(step => { step.disabled = cb.checked; });
  _siRefreshLive();
}
function toggleDispoInfiniBtn(){
  const cb=document.getElementById('si-dispo-infini'); if(!cb) return;
  cb.checked=!cb.checked;
  toggleDispoInfini(cb);
}
function updatePrixVente(val){ const pv=Math.round((parseFloat(val)||0)*PRIX_VENTE_RATIO); const el=document.getElementById('si-pv-val'); if(el) el.textContent=pv; }

function refreshItemFields(catId) {
  const cat = _cats.find(c => c.id === catId);
  if (!_siEditorState) return;
  _siReadDraftFromDom();
  _siEditorState.draft.categorieId = catId || '';
  // Sur un article encore vide, choisir une catégorie adopte naturellement son
  // type. Une fiche déjà renseignée ne change jamais de structure toute seule.
  if (!_siEditorState.itemId && !_siEditorState.templateExplicit && cat?.template) {
    _siEditorState.draft.template = _normalizeShopTemplate(cat.template);
  }
  _siRenderEditorPanels();
}

/** Re-render les champs de la modale article selon le type sélectionné. */
function refreshTemplateFields(tplKey) {
  if (!_siEditorState || !TEMPLATES[tplKey]) return;
  _siReadDraftFromDom();
  _siEditorState.draft.template = tplKey;
  _siEditorState.templateExplicit = true;
  _siRenderEditorPanels();
}

// ── Upload image ──────────────────────────────────────────────────────────────
function _siDestroyImageCropper() {
  _siImageCropper?.destroy?.();
  _siImageCropper = null;
}

function _siApplyCroppedImage(b64, previewId, hiddenId) {
  _siPendingImage = b64;
  const hidden = document.getElementById(hiddenId);
  if (hidden) hidden.value = b64;
  const thumb = document.getElementById(previewId);
  if (thumb) {
    thumb._siArt = null;
    if (b64) thumb.innerHTML = `<img src="${_esc(b64)}" alt="Aperçu de l’article">`;
  }
  const caption = document.getElementById('si-img-caption');
  if (caption) caption.textContent = b64 ? 'Changer l’image' : 'Ajouter une image';
  const remove = document.querySelector('.si-img-remove');
  if (remove) remove.hidden = !b64;
  if (_siEditorState?.draft) _siEditorState.draft.image = b64;
  _siRefreshLive();
}

async function _siSaveCroppedImage(previewId, hiddenId) {
  const cropper = _siImageCropper;
  const raw = cropper?.getBase64?.();
  if (!raw) {
    showNotif('Le cadreur d’image n’est pas encore prêt.', 'warning');
    return;
  }
  const saveBtn = document.getElementById('si-image-crop-save');
  if (saveBtn) saveBtn.disabled = true;
  const b64 = await compressDataUrl(raw, {
    max: 640, quality: 0.78, maxBytes: 120_000, minSide: 320,
  }) || raw;
  if (_siImageCropper !== cropper || !saveBtn?.isConnected) return;
  popModal();
  _siApplyCroppedImage(b64, previewId, hiddenId);
  const kb = Math.round(b64.length * 3 / 4 / 1024);
  showNotif(`Image cadrée (${kb} Ko).`, 'success');
}

function _siOpenImageCropper(dataUrl, previewId, hiddenId) {
  if (!dataUrl) {
    showNotif('Impossible de charger cette image.', 'error');
    return;
  }
  _siReadDraftFromDom();
  _siDestroyImageCropper();
  const cropW = Math.max(212, Math.min(480, (window.innerWidth || 560) - 74, Math.floor(((window.innerHeight || 800) - 294) / .75)));
  const cropH = Math.round(cropW * 0.75);
  pushModal('Cadrer l’image', `
    <div class="si-image-crop-dialog">
      <header class="si-image-crop-intro"><div><h2>Cadrer l’image</h2>
        <span>Déplace l’image puis ajuste le zoom à la molette ou avec le curseur.</span></div>
        <button type="button" class="shc-icon-btn" id="si-image-crop-close" aria-label="Fermer">${_shopIcon('x')}</button>
      </header>
      <div class="si-image-crop-stage">
        ${panZoomCropHTML({ idPrefix: 'si-image-crop', viewW: cropW, viewH: cropH, hint: false })}
        <div id="si-image-crop-status" class="si-image-crop-status theme-night is-loading" role="status"><i></i><span>Chargement de l’image…</span></div>
      </div>
      <div class="si-image-crop-presets" aria-label="Modes de cadrage">
        <button type="button" id="si-image-crop-contain">Image entière</button>
        <button type="button" id="si-image-crop-cover">Remplir le cadre</button>
      </div>
      <div class="si-image-crop-footer">
        <small id="si-image-crop-meta">Format final 4:3 · 640 × 480 px</small>
        <button type="button" id="si-image-crop-cancel">Annuler</button>
        <button type="button" id="si-image-crop-save" disabled>Utiliser cette image</button>
      </div>
    </div>
  `, null, {
    onDismiss: _siDestroyImageCropper,
  });
  requestAnimationFrame(() => {
    const saveBtn = document.getElementById('si-image-crop-save');
    if (!saveBtn) return;
    const status = document.getElementById('si-image-crop-status');
    const meta = document.getElementById('si-image-crop-meta');
    _siImageCropper = attachPanZoomCrop({
      idPrefix: 'si-image-crop', dataUrl,
      viewW: cropW, viewH: cropH, outputW: 640, outputH: 480,
      constrainCover: false,
      initialFit: 'contain',
      onReady: ({ width, height }) => {
        if (status) status.hidden = true;
        if (meta) meta.textContent = `Source ${width} × ${height} px · sortie 640 × 480 px`;
        if (saveBtn) saveBtn.disabled = false;
      },
      onError: () => {
        if (status) {
          status.classList.remove('is-loading');
          status.classList.add('is-error');
          status.innerHTML = '<span>Cette image ne peut pas être affichée. Essaie un fichier JPG, PNG ou WebP.</span>';
        }
      },
    });
    document.getElementById('si-image-crop-contain')?.addEventListener('click', () => _siImageCropper?.fitContain?.());
    document.getElementById('si-image-crop-cover')?.addEventListener('click', () => _siImageCropper?.fitCover?.());
    document.getElementById('si-image-crop-cancel')?.addEventListener('click', popModal, { once: true });
    document.getElementById('si-image-crop-close')?.addEventListener('click', popModal, { once: true });
    document.getElementById('si-image-crop-save')?.addEventListener('click', () => _siSaveCroppedImage(previewId, hiddenId), { once: true });
  });
}

async function previewUpload(fileInputId, previewId, hiddenId, suppliedFile = null) {
  const input = document.getElementById(fileInputId);
  const file = suppliedFile || input?.files?.[0];
  if (!file || !input) return;
  input.value = '';
  const imageByType = file.type?.startsWith('image/');
  const imageByName = /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)$/i.test(file.name || '');
  if (!imageByType && !imageByName) {
    showNotif('Sélectionne un fichier image.', 'warning');
    return;
  }
  try {
    const dataUrl = await readImageFileAsDataUrl(file);
    if (!dataUrl) throw new Error('Fichier image illisible.');
    if (!input.isConnected || _siEditorState?.saving) return;
    _siOpenImageCropper(dataUrl, previewId, hiddenId);
  } catch (error) {
    console.warn('[shop] lecture image impossible', error);
    showNotif('Impossible de lire cette image. Essaie un fichier JPG, PNG ou WebP.', 'error');
  }
}

async function saveShopItem(itemId, { createAnother = false } = {}) {
  const state = _siEditorState;
  if (!state || state.saving) return;
  if (state.adventureId !== getCurrentAdventureId()) {
    showNotif('L’aventure a changé. Rouvre cet article dans la bonne boutique.', 'error');
    return;
  }
  const name = document.getElementById('si-nom');
  if (!name?.value.trim()) { _siGoSection('identite'); name?.focus(); return; }
  for (const id of ['si-prix', 'si-dispo']) {
    const input = document.getElementById(id);
    if (!input || input.disabled || input.validity.valid) continue;
    _siGoSection('commerce');
    input.focus(); input.reportValidity(); return;
  }
  const pendingTrait = document.getElementById('si-trait-new');
  if (pendingTrait?.value.trim()) addShopTraitsFromInput(pendingTrait);
  state.saving = true;
  _siRefreshLive();
  try {
    const item = itemId ? _items.find(i=>i.id===itemId) : null;
    const catId=document.getElementById('si-cat')?.value||'';
    const cat=_cats.find(c=>c.id===catId);
    // Le template vient désormais du select dédié de la modale ; fallback
    // sur le template de la catégorie (rétrocompat avec les items créés avant
    // l'unification de la modale).
    const tplKey = _normalizeShopTemplate(document.getElementById('si-template')?.value
                || item?.template
                || cat?.template
                || 'classique');
    const tpl=TEMPLATES[tplKey]||TEMPLATES.classique;
    const nom=document.getElementById('si-nom')?.value.trim();

    const sameCategory = item && item.categorieId === catId;
    const categoryItems = _items.filter(entry => entry.id !== itemId && entry.categorieId === catId);
    const existingOrder = manualOrderValue(item);
    const imageField = document.getElementById('si-img-b64');
    const selectedImage = _siPendingImage !== undefined
      ? _siPendingImage
      : (imageField?.value ?? _siEditorState?.draft?.image ?? item?.image ?? '');
    const data={
      nom,
      categorieId:catId,
      template:tplKey,
      image:selectedImage,
      // La rareté appartient à tous les articles, pas seulement aux templates
      // d'équipement. Elle est lue depuis l'identité commune afin que les
      // consommables, composants, livres et objets libres la conservent aussi.
      rarete:parseInt(document.getElementById('si-rarete')?.value,10)||0,
      // Une modification conserve sa place. Un nouvel article, ou un article
      // déplacé vers une autre catégorie, est ajouté proprement à la fin.
      ordre: sameCategory && existingOrder !== null
        ? existingOrder
        : nextManualOrder(categoryItems),
    };

    // Si l'onglet Texte n'a jamais été ouvert, Quill n'est pas chargé pour rien
    // et le contenu catalogue existant est conservé tel quel.
    const readableEditor = document.querySelector('[data-rtq-id="si-readable-content"]');
    const readableTitle = _shopReadableDraft?.unavailable ? (item?.readableTitle || '')
      : document.getElementById('si-readable-title')?.value.trim() || '';
    const readableContent = readableEditor?.classList.contains('ql-container')
      ? getQuillHtml('si-readable-content')
      : String(_siEditorState?.draft?.readableContent ?? item?.readableContent ?? '');
    const sanitizedReadableContent = sanitizeRichTextHtml(readableContent);
    const hasReadableContent = _siHasReading(sanitizedReadableContent);
    data.readableTitle = readableTitle;
    data.hasReadableContent = hasReadableContent;
    // Migration des anciens articles : le texte long quitte le document boutique.
    if (itemId && item?.readableContent != null) data.readableContent = deleteField();

    tpl.fields.forEach(f=>{
      if(f.type==='dispo'){
        const infini=document.getElementById('si-dispo-infini')?.checked;
        data[f.id]=infini?-1:(parseInt(document.getElementById('si-dispo')?.value)||0);
      } else if (f.type === 'damage_with_stat') {
        data.degats = document.getElementById('si-degats')?.value.trim() || '';
        let statsArr = [];
        try { statsArr = JSON.parse(document.getElementById('si-degats-stats-data')?.value || '[]'); } catch { /* valeur illisible : liste vide */ }
        statsArr = statsArr.map(_normalizeStatKey).filter(Boolean);
        data.degatsStats = statsArr;
        data.degatsStat = statsArr[0] || '';
      } else if (f.type === 'stat_select') {
        data[f.id] = document.getElementById(`si-${f.id}`)?.value || '';
      } else if (f.type === 'stat_bonus_grid') {
        ITEM_STATS.forEach(stat => {
          data[stat.store] = parseInt(document.getElementById(`si-${stat.store}`)?.value) || 0;
        });
      } else if (f.type === 'derived_bonus_grid') {
        // Bonus dérivés : PV/PM max, Vitesse, Initiative, CA
        ['pvMaxBonus','pmMaxBonus','vitesseBonus','initiativeBonus','caBonus'].forEach(k => {
          const v = parseInt(document.getElementById(`si-${k}`)?.value);
          data[k] = Number.isFinite(v) ? v : 0;
        });
      } else if (f.type === 'skill_bonus_grid') {
        // Bonus de compétences : lecture depuis les chips ajoutées
        const out = {};
        document.querySelectorAll('#si-skill-chips .sh-skill-chip').forEach(chip => {
          const name = chip.dataset.skill;
          const v = parseInt(chip.dataset.val);
          if (name && Number.isFinite(v) && v !== 0) out[name] = v;
        });
        data.skillBonuses = out;
      } else if (f.type === 'trait_list') {
        data.traits = state.draft.traits || [];
        data.nonRecyclableTraits = state.draft.nonRecyclableTraits || [];
      } else if (f.type === 'textarea') {
        const el = document.getElementById(`si-${f.id}`);
        if (el) data[f.id] = el.value;
      } else {
        const el=document.getElementById(`si-${f.id}`);
        if(el) data[f.id]=f.type==='number'?(parseFloat(el.value)||0):el.value.trim();
      }
    });

    // Migration douce des anciens articles : la boutique a historiquement
    // alterné entre `effet` et `description`. Les deux restent synchronisés
    // pour qu'un prochain changement de template ne vide plus le champ.
    if (tplKey === 'classique') {
      const description = data.effet || data.description || '';
      data.effet = description;
      data.description = description;
    }

    if (tplKey === 'arme') {
      // Le type d'arme (ex-format) alimente aussi sousType : maîtrises, filtres, recettes.
      _siApplyWeaponFamilyIdentity(data, data.format);
      data.toucher = _legacyToucherTextFromData(data);
      data.stats = _legacyStatsTextFromData(data);
      // `statAttaque` reste écrit pour les anciens consommateurs, mais doit
      // refléter le Toucher choisi — pas le modificateur de dégâts.
      data.statAttaque = data.toucherStat || data.degatsStat || '';
    } else if (tplKey === 'armure' || tplKey === 'bijou') {
      data.stats = _legacyStatsTextFromData(data);
    }

    data.prixVente=Math.round((parseFloat(data.prix)||0)*PRIX_VENTE_RATIO);

    // Actions/Bonus/Réactions définies sur l'item — propagées à l'inventaire
    data.actions = _shopCollectActions();
    // Profil de dégâts porté (résistances/immunités/…) — uniquement si la section existe (équipables)
    const dmgProfile = _shopCollectDamageProfile();
    if (dmgProfile) data.damageProfile = dmgProfile;
    // Flag consommable (item-level) : retire 1 exemplaire à chaque usage d'action
    data.consommable = !!document.getElementById('si-consommable')?.checked;
    // Masqué aux joueurs (MJ) — confort d'affichage, cf. _visibleItems.
    data.masque = !!document.getElementById('si-masque')?.checked;
    // Migration terminée : le verrou est désormais porté par chaque trait.
    delete data.noRecycle;

    // Nouveauté : toggle → fenêtre de 2 semaines (newUntil). On ne ré-arme la
    // fenêtre que si elle n'est pas déjà active (éditer un item en cours de
    // période ne remet pas le compteur à zéro). Décoché → 0 (désactivé).
    {
      const checked = document.getElementById('si-new')?.checked;
      const existing = _itemNewUntilMs(item);
      data.newUntil = checked
        ? (existing > Date.now() ? existing : Date.now() + 14 * 24 * 3600 * 1000)
        : 0;
    }

    const hasRecipe = document.getElementById('si-has-recipe')?.checked;
    if (hasRecipe) {
      if (item?.recipeMeta) {
        const recipeMeta = { ...item.recipeMeta };
        delete recipeMeta.hidden;
        data.recipeMeta = recipeMeta;
      }
    } else {
      data.recipeMeta = { hidden: true };
    }

    let savedItemId = itemId;
    let inventorySyncItem = null;
    if (itemId) {
      inventorySyncItem = normalizeShopItemForTemplate({ ...item, ...data, id: itemId });
      // stock historique : fo > for et les dictionnaires priment sur les
      // champs plats. La nouvelle source unique est celle saisie dans Bonus.
      for (const key of ['fo', 'statBonuses', 'statsBonus']) {
        if (item?.[key] === undefined) continue;
        delete inventorySyncItem[key];
        data[key] = deleteField();
      }
      // updateDoc fusionne les champs : retire explicitement ceux de l'ancien
      // type, sinon une potion issue d'une arme garde ses dégâts en mémoire.
      SHOP_TEMPLATE_MANAGED_FIELDS.forEach(key => {
        if (item?.[key] !== undefined && inventorySyncItem[key] === undefined) data[key] = deleteField();
      });
    }
    const targetTitle = readableTitle || nom;
    const contentChanged = hasReadableContent
      ? !itemId || !item?.hasReadableContent || !!item.readableContent ||
        _shopReadableDraft?.html !== sanitizedReadableContent || _shopReadableDraft?.title !== targetTitle
      : !!(item?.hasReadableContent || item?.readableContent);
    if (!_shopReadableDraft?.unavailable && contentChanged) {
      const content = hasReadableContent
        ? { title: targetTitle, html: sanitizedReadableContent, updatedAt: new Date().toISOString() }
        : null;
      savedItemId = await saveShopArticleAndText(itemId, data, content);
    } else if(itemId) await updateInCol('shop',itemId,data);
    else savedItemId = await addToCol('shop',data);
    if (getCurrentAdventureId() !== state.adventureId) return;

    // `updateInCol` confirme bien l'écriture et patche le cache Firestore, mais
    // `_items` est une copie normalisée propre à la page. Sans ce patch local,
    // le rendu suivant réutilisait encore l'ancienne image jusqu'au rechargement
    // complet de la boutique, donnant l'impression que le changement était perdu.
    const persistedItem = itemId
      ? { ...(inventorySyncItem || normalizeShopItemForTemplate({ ...item, ...data })), id: itemId }
      : { ...normalizeShopItemForTemplate(data), id: savedItemId };
    // Le texte long vit dans shopContent ; ne jamais conserver un deleteField
    // ou une ancienne copie lourde dans l'état local du catalogue.
    delete persistedItem.readableContent;
    const localIndex = _items.findIndex(entry => entry.id === savedItemId);
    if (localIndex >= 0) _items[localIndex] = persistedItem;
    else _items.push(persistedItem);
    _items.sort(compareManualOrder);

    const sync = itemId ? await _syncCharactersAfterItemUpdate(itemId, inventorySyncItem || { ...data, id: itemId }) : null;
    if (getCurrentAdventureId() !== state.adventureId || _siEditorState !== state) return;

    markQuillSaved('si-readable-content');
    const nextSeed = createAnother ? { categorieId: catId, template: tplKey } : null;
    if (_siEditorState) { _siEditorState.dirty = false; _siEditorState.saving = false; }
    _siPendingImage = undefined;
    clearModalCloseGuard();
    closeModalDirect();
    if (!itemId && !nextSeed && document.getElementById('sh-inspector')) {
      // Retrouver la création, même dans un rayon paginé. Une modification
      // d'un article existant ne doit en revanche pas déplacer la liste.
      _pendingTargetShopItemId = savedItemId;
      _pendingTargetShopMode = 'list';
      _comparedId = null;
    }
    await renderShop();
    if (getCurrentAdventureId() !== state.adventureId) return;
    if (sync) _reportInventorySync(sync, 'Article enregistré');
    else showNotif('Article enregistré.', 'success');
    if (nextSeed) await openItemModal('', nextSeed);
  } catch (e) {
    if (_siEditorState === state) { state.saving = false; _siRefreshLive(); _siInstallCloseGuard(); }
    notifySaveError(e);
  }
}

/**
 * Après modification d'un article boutique :
 * - Met à jour toutes les copies liées par itemId, quelle que soit leur provenance
 * - Met à jour les slots d'équipement qui référencent cet itemId
 */
async function _syncCharactersAfterItemUpdate(itemId, newData) {
  return _syncCharactersWithCatalog(new Map([[itemId, { ...newData, id: itemId }]]));
}

async function _syncCharactersWithCatalog(catalogById, onlyIds) {
  const characters = (STATE.characters || []).filter(c => !onlyIds || onlyIds.has(c.id));
  const results = await Promise.allSettled(characters.map(async c => {
    const before = Array.isArray(c.inventaire) ? c.inventaire : [];
    let changed = false;
    const inventaire = before.map(entry => {
      const linkedId = entry?.itemId || entry?.shopItemId;
      const catalogItem = linkedId && catalogById.get(linkedId);
      if (!catalogItem) return entry;
      const next = syncInventoryEntryFromShop(entry, catalogItem);
      if (next !== entry) changed = true;
      return next;
    });
    if (!changed) return false;

    // Ne jamais appliquer le nouveau bonus à l’écran si la fiche est refusée.
    const draft = { ...c, inventaire };
    const { equipement, statsBonus, builds } = syncInventoryLoadouts(draft);
    if (builds) draft.builds = builds;
    patchBuildLocally(draft, { equipement, statsBonus });
    const payload = {
      inventaire, equipement, statsBonus, activeBuildId: draft.activeBuildId,
      builds: characterBuildsForStorage(draft),
    };
    await updateInCol('characters', c.id, payload);
    // Un instantané plus récent peut avoir remplacé l’inventaire entre-temps.
    if (c.inventaire === before) Object.assign(c, payload, { builds: draft.builds });
    return true;
  }));
  const failed = new Set();
  let updated = 0;
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      failed.add(characters[index].id);
      console.warn('[shop] Synchronisation d’inventaire incomplète', result.reason);
    } else if (result.value) updated++;
  });
  return { updated, failed };
}

function _reportInventorySync({ updated, failed }, prefix = '') {
  if (!failed.size) {
    const status = updated ? `${plural(updated, 'inventaire')} à jour` : '';
    if (prefix || status) showNotif([prefix, status].filter(Boolean).join(' · '), 'success');
    return;
  }
  const scope = getCurrentAdventureId();
  showNotif([prefix, `${plural(failed.size, 'inventaire')} à actualiser`].filter(Boolean).join(' · '), 'warning', {
    duration: 10000,
    link: { label: 'Réessayer', onClick: async () => {
      if (!STATE.isAdmin || scope !== getCurrentAdventureId()) return;
      if (!document.querySelector('.sh-page--v2')) {
        _shopInventorySyncScope = '';
        showNotif('La mise à jour reprendra à la prochaine ouverture de la boutique.', 'info');
        return;
      }
      const result = await _syncCharactersWithCatalog(new Map(_items.map(item => [item.id, item])), failed);
      if (scope === getCurrentAdventureId()) _reportInventorySync(result, !result.updated && !result.failed.size ? 'Inventaires à jour' : '');
    } },
  });
}

async function _syncAllLinkedInventoryCopies() {
  const scope = STATE.adventure?.id || '';
  if (!scope || _shopInventorySyncScope === scope) return;
  if (_shopInventorySyncPromise?.scope === scope) return _shopInventorySyncPromise.promise;
  const promise = _syncCharactersWithCatalog(new Map(_items.map(item => [item.id, item])))
    .then(result => {
      if (STATE.adventure?.id !== scope) return;
      _shopInventorySyncScope = scope;
      _reportInventorySync(result);
    })
    .finally(() => {
      if (_shopInventorySyncPromise?.scope === scope) _shopInventorySyncPromise = null;
    });
  _shopInventorySyncPromise = { scope, promise };
  return promise;
}

async function deleteShopItem(itemId) {
  try {
    const item = _items.find(entry => entry.id === itemId);
    if (!item) return;
    const deleted = await confirmDelete('shop', itemId, 'Supprimer cet article ?', {
      snapshot: item,
      title: 'Confirmation de suppression',
      successMessage: 'Article supprimé.',
      onRestore: () => renderShop(),
    });
    if (deleted) renderShop();
  } catch (e) { notifySaveError(e); }
}

// ══════════════════════════════════════════════════════════════════════════════
// ATELIER D'ÉQUIPEMENT — builds différentiels, aperçu et panier local
// ══════════════════════════════════════════════════════════════════════════════
const _cloneSlots = slots => Object.fromEntries(Object.entries(slots || {}).map(([slot, id]) => [slot, id ?? null]));
const _atelierSlots = getEquipmentSlots;

function _newAtelierState({ sort = 'gain' } = {}) {
  return {
    buildId: 'equip', draft: {}, cmp: 'equip', slot: getEquipmentSlots()[0]?.id || null,
    src: 'all', sort, q: '', preview: undefined, resale: false, panel: 'doll', renaming: null,
    review: null, applying: false,
    contextBuild: null, working: new Map(), localBuilds: [],
  };
}

let _atelier = _newAtelierState();

function _atelierBuilds(c = _getActiveShopChar()) {
  const saved = Array.isArray(c?.shopBuilds) ? c.shopBuilds : [];
  return [...saved, ..._atelier.localBuilds.filter(local => !saved.some(build => build.id === local.id))];
}

function _atelierBuild(buildId = _atelier.buildId) {
  return _atelierBuilds().find(build => build.id === buildId) || null;
}

function _atelierWork(buildId = _atelier.buildId) {
  if (buildId === 'equip') return null;
  if (!_atelier.working.has(buildId)) {
    const build = _atelierBuild(buildId);
    if (!build) return null;
    _atelier.working.set(buildId, {
      name: build.name || 'Sans nom',
      slots: _cloneSlots(build.slots),
      savedName: build.name || 'Sans nom',
      savedSlots: _cloneSlots(build.slots),
      isNew: _atelier.localBuilds.some(local => local.id === buildId),
    });
  }
  return _atelier.working.get(buildId);
}

function _atelierUseBuild(buildId) {
  if (buildId !== 'equip' && !_atelierBuild(buildId)) return;
  _atelier.buildId = buildId;
  const work = _atelierWork(buildId);
  _atelier.draft = work?.slots || {};
  _atelier.preview = undefined;
  if (_atelier.cmp === buildId) _atelier.cmp = 'equip';
}

function _atelierNewBuild({ rename = false } = {}) {
  const id = `bld_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const build = { id, name: `Build ${_atelierBuilds().length + 1}`, slots: {}, createdAt: Date.now() };
  _atelier.localBuilds.push(build);
  _atelier.working.set(id, { name: build.name, slots: {}, savedName: build.name, savedSlots: {}, isNew: true });
  _atelierUseBuild(id);
  _atelier.renaming = rename ? id : null;
  return _atelierWork(id);
}

function _atelierDirty(buildId = _atelier.buildId) {
  const work = _atelierWork(buildId);
  if (!work) return false;
  if (work.isNew) return true;
  return work.name !== work.savedName
    || JSON.stringify(atelierCompactSlots(_atelierEquippedIds(), work.slots)) !== JSON.stringify(atelierCompactSlots(_atelierEquippedIds(), work.savedSlots));
}

function _atelierCatalogId(entry, slot = '') {
  if (!entry) return null;
  const id = entry.itemId || entry.shopItemId;
  if (id) return id;
  if (entry.id && _catalogById.has(entry.id)) return entry.id;
  const sameName = _items.find(item => item.nom && item.nom === entry.nom && (!slot || equipmentSlotAcceptsItem(slot, item)));
  return sameName?.id || (slot ? `@equip:${slot}` : null);
}

function _atelierEquippedIds(c = _getActiveShopChar()) {
  return Object.fromEntries(_atelierSlots().map(slot => [slot.id, _atelierCatalogId(c?.equipement?.[slot.id], slot.id)]));
}

function _atelierItemById(id, slot = '', c = _getActiveShopChar()) {
  if (!id) return null;
  if (String(id).startsWith('@equip:')) return c?.equipement?.[slot] || null;
  return _catalogById.get(id) || c?.inventaire?.find(entry => (entry?.itemId || entry?.shopItemId) === id)
    || (c?.equipement?.[slot] && _atelierCatalogId(c.equipement[slot], slot) === id ? c.equipement[slot] : null);
}

function _atelierPrimarySlot() {
  return _atelierSlots().find(slot => slot.role === 'primaryWeapon')?.id || _atelierSlots().find(slot => slot.kind === 'weapon')?.id || 'Main principale';
}

function _atelierSecondarySlot() {
  const weapons = _atelierSlots().filter(slot => slot.kind === 'weapon');
  return weapons.find(slot => slot.role === 'secondaryWeapon')?.id || weapons[1]?.id || 'Main secondaire';
}

function _atelierTwoHanded(item) {
  return weaponHands(item) === 2;
}

function _atelierSnapshot(c = _getActiveShopChar()) {
  const inventory = Array.isArray(c?.inventaire) ? c.inventaire : [];
  return { c, inventory, worn: resolveEquippedInventoryIndices(c, { linkedOnly:true }), equipped: _atelierEquippedIds(c) };
}

function _atelierEffectiveIds(slots = _atelier.draft, preview, { c, equipped } = _atelierSnapshot()) {
  const overrides = _cloneSlots(slots);
  if (preview !== undefined && _atelier.slot) overrides[_atelier.slot] = preview;
  return atelierApplyBuild(equipped, overrides, {
    primarySlot: _atelierPrimarySlot(),
    secondarySlot: _atelierSecondarySlot(),
    isTwoHanded: id => _atelierTwoHanded(_atelierItemById(id, _atelierPrimarySlot(), c)),
  });
}

function _atelierSim(slots = _atelier.draft, preview, snapshot = _atelierSnapshot()) {
  const { c, equipped, inventory, worn } = snapshot;
  if (!c) return null;
  const effective = _atelierEffectiveIds(slots, preview, snapshot);
  const owned = atelierOwnedSlots(effective, inventory, worn);
  const overrides = {};
  for (const [slot, id] of Object.entries(effective)) {
    if (id === (equipped[slot] ?? null)) continue;
    const source = owned.get(slot) || _atelierItemById(id, slot, c);
    overrides[slot] = source || null;
  }
  return _simulateCharWithBuild(c, overrides);
}

function _atelierCmpSlots() {
  if (_atelier.review || _atelier.cmp === 'equip') return {};
  return _atelierWork(_atelier.cmp)?.slots || _atelierBuild(_atelier.cmp)?.slots || {};
}

function _atelierPlan(c = _getActiveShopChar()) {
  if (!c || _shopBasketOwner(c) !== _atelier.owner) return { error:'Le personnage actif a changé.' };
  const equipped = _atelierEquippedIds(c);
  const effective = _atelierEffectiveIds(_atelier.draft, undefined, { c, equipped });
  const plan = atelierEquipPlan(c, equipped, effective);
  if (plan.error) return plan;
  const build = c.builds?.find(b => b.id === c.activeBuildId) || c.builds?.[0];
  const name = build?.name || build?.nom || 'Principal';
  // Le contrôle porte sur les emplacements et les sources, jamais sur les
  // portraits ou les journaux du personnage. Aucun nouveau chargement.
  const key = JSON.stringify([c.id, c.nom, c.activeBuildId, name, _atelier.buildId,
    plan.equipement, plan.changes.map(x => [x.slot, x.before?.itemId, x.before?.nom, x.index])]);
  return { ...plan, key, name };
}

function _atelierStopReview() {
  const review = _atelier.review;
  if (!review || _atelier.applying) return;
  _atelier.review = null;
  document.getElementById('atelier-review')?.remove();
  const stats = document.getElementById('atelier-results');
  if (stats) stats.innerHTML = _renderAtelierStats();
  _atelierGo(review.panel);
  const list = document.querySelector('#atelier-items-col .at3-picker-list');
  if (list) list.scrollTop = review.listTop;
  review.opener?.focus({ preventScroll:true });
}

function _atelierReview(opener) {
  const host = document.getElementById('atelier-items-col');
  if (!host || _atelier.applying || _atelier.buildId === 'equip') return;
  if (_atelier.review) { _atelierGo('items'); document.getElementById('atelier-review')?.focus(); return; }
  const c = _getActiveShopChar();
  const plan = _atelierPlan(c);
  if (plan.error || !plan.changes.length) {
    showNotif(plan.error || 'Cette tenue est déjà portée.', 'warning');
    _renderAtelier();
    return;
  }
  _atelier.preview = undefined;
  _atelier.review = { key:plan.key, opener, panel:_atelier.panel, listTop:host.querySelector('.at3-picker-list')?.scrollTop || 0 };
  const stats = document.getElementById('atelier-results');
  if (stats) stats.innerHTML = _renderAtelierStats();
  const piece = (entry, def, fallback) => `<div class="at3-outfit-piece${entry?.nom ? '' : ' is-empty'}">
    ${entry?.nom ? _atelierItemVisual(entry, def) : ''}<span>${_esc(entry?.nom || fallback)}</span></div>`;
  const rows = plan.changes.map(({ slot, label, before, after }) => {
    const def = getEquipmentSlot(slot);
    return `<li><small>${_esc(label)}</small>
      ${piece(before, def, 'Vide')}${_shopIcon('arrow')}${piece(after, def, 'Emplacement libre')}
    </li>`;
  }).join('');
  // Le bilan recalcule les bonus portés, y compris sur les anciennes fiches.
  const effects = _atelierDiffs(_atelierSim({}), { ...c, equipement:plan.equipement, statsBonus:plan.statsBonus }).map(diff => {
    const label = { degats:'Dégâts moy.', pv:'PV max.', pm:'PM max.', vitesse:'Vitesse' }[diff.key] || diff.label;
    return `<div>${_esc(label)} <b class="${diff.delta > 0 ? 'is-up' : 'is-down'}">${_esc(diff.delta.toLocaleString('fr-FR',{ signDisplay:'always', maximumFractionDigits:1 }))}</b></div>`;
  }).join('');
  host.insertAdjacentHTML('beforeend', `<div id="atelier-review" tabindex="-1" aria-labelledby="atelier-review-title">
    <div class="at3-panel-head"><h2 id="atelier-review-title">Changer d’équipement</h2>
      <button type="button" class="shc-icon-btn" data-sh-action="atelierCancelReview" aria-label="Retour à l’essai">${_shopIcon('x')}</button>
    </div>
    <div class="at3-review-main">
      <div class="at3-review-owner">${characterAvatarHtml(c,{size:44,title:false})}<div>
        <b>${_esc(c.nom || 'Personnage')}</b><span>Build actif · ${_esc(plan.name)}</span>
      </div></div>
      <ul>${rows}</ul>
      ${effects ? `<div class="at3-effects">${effects}</div>` : ''}
      <p>Les pièces retirées restent dans le sac. Ton solde ne change pas.</p>
    </div>
    <footer><button type="button" class="shc-btn" data-sh-action="atelierCancelReview">Retour</button>
      <button type="button" class="shc-btn is-primary" data-sh-action="atelierConfirm">${_shopIcon('check')}Confirmer</button></footer>
  </div>`);
  _atelierGo('items');
  const panel = document.getElementById('atelier-review');
  panel.focus({ preventScroll:true });
  if (!document.getElementById('atelier-doll-col')?.offsetWidth) panel.scrollIntoView({ block:'nearest' });
}

async function _atelierConfirm() {
  const session = _atelier, review = session.review;
  const panel = document.getElementById('atelier-review');
  if (!review || !panel || session.applying || _shopSection !== 'atelier' || _buyInProgress) return;
  const c = _getActiveShopChar();
  const plan = _atelierPlan(c);
  if (plan.error || review.key !== plan.key) {
    showNotif('L’équipement a changé. Vérifie la tenue avant de confirmer.', 'warning');
    await renderShop();
    return;
  }
  session.applying = true;
  const shell = panel.closest('.at3-shell');
  const draft = { ...c };
  const { equipement, statsBonus } = plan;
  try {
    panel.setAttribute('aria-busy','true');
    if (shell) shell.inert = true;
    patchBuildLocally(draft,{ equipement, statsBonus });
    const data = { equipement, statsBonus, activeBuildId:draft.activeBuildId, builds:characterBuildsForStorage(draft) };
    await updateInCol('characters', c.id, data);
    // Le choix est explicite et ne modifie ni l’inventaire ni la bourse.
    Object.assign(c, data, { builds:draft.builds });
    if (session !== _atelier || !panel.isConnected) return;
    showNotif(`Équipement de ${c.nom} mis à jour.`, 'success');
    _atelierUseBuild('equip');
    _atelierGo('doll');
    _renderAtelier();
  } catch (error) {
    notifySaveError(error);
  } finally {
    session.applying = false;
    panel.removeAttribute('aria-busy');
    if (shell) shell.inert = false;
  }
}

function _atelierItemsForSlot(slot, snapshot) {
  const list = new Map(_visibleItems().filter(item => item.nom && equipmentSlotAcceptsItem(slot, item)).map(item => [item.id, item]));
  // Les objets du sac ne dépendent pas de la mise en vente de leur référence.
  for (const entry of snapshot.inventory) {
    const id = entry?.itemId || entry?.shopItemId;
    if (id && !list.has(id) && entry.nom && equipmentSlotAcceptsItem(slot, entry)) list.set(id, { ...entry, id });
  }
  return [...list.values()].filter(item => slot !== _atelierSecondarySlot() || !_atelierTwoHanded(item));
}

function _atelierItemVisual(item, slot) {
  // La copie portée peut ne garder que le nom et les bonus. Son visuel
  // provient alors du catalogue, pas d'un type d'objet générique.
  const source = item && _catalogById.get(item.itemId || item.shopItemId || item.id);
  if (source) item = { ...source, ...item, image: item.image || source.image, template:item.template || source.template };
  const cat = item && _catInfo(item.categorieId);
  const icon = slot?.kind === 'weapon' ? 'sword' : slot?.kind === 'armor' ? 'shield' : 'gem';
  return `<span class="at3-visual" aria-hidden="true" style="${_itemColorVars(_itemRarity(item || {}), cat)}">
    ${item?.image ? `<img src="${_esc(item.image)}" alt="" loading="lazy" decoding="async">`
      : item ? shopPicture(item, item.template || (slot?.kind === 'weapon' ? 'arme' : slot?.kind === 'armor' ? 'armure' : cat?.template), cat) : _shopIcon(icon)}
  </span>`;
}

function _atelierOwnedCounts(c = _getActiveShopChar()) {
  const counts = new Map();
  (c?.inventaire || []).forEach(item => {
    const id = item?.itemId || item?.shopItemId;
    if (id) counts.set(id, (counts.get(id) || 0) + 1);
  });
  return counts;
}

function _atelierMoney() {
  const c = _getActiveShopChar();
  const equipped = _atelierEquippedIds(c);
  const effective = _atelierEffectiveIds();
  const needed = atelierMissingItems(effective, _atelierOwnedCounts(c), equipped);
  const toBuy = [], replaced = [], out = [];
  const visible = new Set(_visibleItems().map(item => item.id));
  const indices = resolveEquippedInventoryIndices(c);
  for (const [id, quantity] of needed) {
    const item = _atelierItemById(id);
    if (!item || !visible.has(id)) { out.push('Pièce indisponible'); continue; }
    const stock = _itemDispo(item);
    if (stock != null && quantity > stock) out.push(item.nom);
    toBuy.push({ item, quantity });
  }
  for (const [slot, id] of Object.entries(equipped)) {
    if (!id || id === effective[slot]) continue;
    // Un objet déplacé vers un autre emplacement n'est jamais proposé à la revente.
    if (Object.values(effective).includes(id)) continue;
    const offer = _tradeQuote(c, slot, indices);
    if (offer) replaced.push(offer);
  }
  const gross = toBuy.reduce((sum, line) => sum + line.quantity * (Number(line.item.prix) || 0), 0);
  const resaleCredit = replaced.reduce((sum, entry) => sum + entry.credit, 0);
  const count = toBuy.reduce((sum, line) => sum + line.quantity, 0);
  const money = atelierNetCost({ purchase: gross, resaleCredit, resale: count > 0 && _atelier.resale });
  return { ...money, resaleCredit, toBuy, count, replaced, out, remaining: calcOr(c) - money.net };
}

function _atelierBuildTabs() {
  const builds = _atelierBuilds(), active = _atelier.buildId;
  const dirty = _atelierDirty(), changed = _atelierWork()?.isNew && !Object.keys(_atelier.draft).length;
  return `<div class="at3-buildbar">
    ${_atelier.renaming ? '' : `<select class="at3-build-select" data-sh-action="atelierSelectBuild" data-sh-on="change" aria-label="Build à essayer">
      <option value="equip">Équipement actuel</option>${builds.map(build => `<option value="${_esc(build.id)}"${active === build.id ? ' selected' : ''}>
        ${_esc(_atelierWork(build.id)?.name || build.name)}${_atelierDirty(build.id) ? ' · modifié' : ''}</option>`).join('')}</select>`}
    <div class="at3-builds" role="group" aria-label="Build à essayer">
      <button type="button" class="at3-build" data-sh-action="atelierSelectBuild" data-id="equip" aria-pressed="${active === 'equip'}">${_shopIcon('lock')}Équipement actuel</button>
      ${builds.map(build => {
        const name = _atelierWork(build.id)?.name || build.name;
        if (_atelier.renaming === build.id) return `<input id="atelier-build-rename" value="${_esc(name)}" maxlength="32" data-sh-action="atelierRenameInput" data-sh-on="input" aria-label="Nom du build">`;
        return `<button type="button" class="at3-build" aria-pressed="${active === build.id}" data-sh-action="atelierSelectBuild" data-id="${_esc(build.id)}" data-atelier-build="${_esc(build.id)}" title="${_esc(name)}">
          <span>${_esc(name)}</span>${_atelierDirty(build.id) ? '<i class="at3-dirty" title="Modifications non enregistrées"></i>' : ''}</button>`;
      }).join('')}
    </div>
    <button type="button" class="shc-btn at3-new" data-sh-action="atelierNewBuild" title="Nouveau build" aria-label="Nouveau build">${_shopIcon('plus')}<span>Nouveau</span></button>
    ${active === 'equip' ? '' : `<div class="at3-editbar">
      <button type="button" class="shc-icon-btn" data-sh-action="atelierRename" aria-label="Renommer le build" title="Renommer">${_shopIcon('edit')}</button>
      <button type="button" class="shc-icon-btn" data-sh-action="atelierDuplicateBuild" data-id="${_esc(active)}" aria-label="Dupliquer le build" title="Dupliquer">${_shopIcon('copy')}</button>
      <button type="button" class="shc-icon-btn at3-danger" data-sh-action="atelierDeleteBuild" data-id="${_esc(active)}" aria-label="Supprimer le build" title="Supprimer">${_shopIcon('trash')}</button>
      <button type="button" class="shc-btn" data-sh-action="atelierReset" ${!dirty || changed ? 'disabled' : ''} title="Annuler les changements">${_shopIcon('undo')}<span>Rétablir</span></button>
      <button type="button" class="shc-btn is-primary" data-sh-action="atelierSaveBuild" ${!dirty ? 'disabled' : ''}>${_shopIcon(dirty ? 'save' : 'check')}${dirty ? 'Enregistrer' : 'Enregistré'}</button>
    </div>`}
    ${_atelier.contextBuild ? `<div class="at3-build-menu" role="menu" style="left:${Math.max(8, Number(_atelier.contextBuild.x) || 8)}px;top:${Math.max(8, Number(_atelier.contextBuild.y) || 8)}px">
      <button type="button" role="menuitem" data-sh-action="atelierDuplicateBuild" data-id="${_esc(_atelier.contextBuild.id)}">${_shopIcon('plus')}Dupliquer</button>
      <button type="button" role="menuitem" class="is-danger" data-sh-action="atelierDeleteBuild" data-id="${_esc(_atelier.contextBuild.id)}">${_shopIcon('trash')}Supprimer</button>
    </div>` : ''}
  </div>`;
}

function _renderAtelierDoll() {
  const c = _getActiveShopChar();
  if (!c) return '';
  const ids = _atelierEffectiveIds(), equipped = _atelierEquippedIds(c);
  const secondaryLocked = _atelierTwoHanded(_atelierItemById(ids[_atelierPrimarySlot()], _atelierPrimarySlot(), c));
  const slots = _atelierSlots();
  const slotsHtml = slots.map(slot => {
    const locked = slot.id === _atelierSecondarySlot() && secondaryLocked;
    const id = ids[slot.id] ?? null;
    const item = locked ? null : _atelierItemById(id, slot.id, c);
    const changed = id !== (equipped[slot.id] ?? null);
    const active = _atelier.slot === slot.id;
    const title = locked ? 'Arme à deux mains' : item?.nom || (id ? 'Indisponible' : 'Vide');
    return `<div class="at3-slot-row${active ? ' is-active' : ''}${changed ? ' is-changed' : ''}">
      <button type="button" class="at3-slot${item ? '' : ' is-empty'}" data-sh-action="atelierSelectSlot" data-slot="${_esc(slot.id)}"
        aria-pressed="${active}" title="${_esc(slot.label)} · ${_esc(title)}">
        ${_atelierItemVisual(item, slot)}
        <span class="at3-slot-copy"><small>${_esc(slot.label)}</small><b>${_esc(title)}</b></span>
        ${locked ? _shopIcon('lock') : changed ? '' : _shopIcon('chevron')}
      </button>
      ${changed && !locked ? `<button type="button" class="shc-icon-btn" data-sh-action="atelierRevertSlot" data-slot="${_esc(slot.id)}" aria-label="Rétablir : ${_esc(slot.label)}" title="Rétablir cet emplacement">${_shopIcon('undo')}</button>` : ''}
    </div>`;
  }).join('');
  return `<div class="at3-panel-head"><h2>Équipement</h2><span>${Object.values(ids).filter(Boolean).length} / ${slots.length}</span></div>
    <div class="at3-slots">${slotsHtml || '<p class="at3-muted">Aucun emplacement défini dans cette aventure.</p>'}</div>
    ${_atelierBudget()}`;
}

function _atelierBudget() {
  if (_atelier.buildId === 'equip') return `<div class="at3-help">${_shopIcon('info')}<span>Choisis une pièce pour l’essayer dans un nouveau build. Ta fiche ne changera pas.</span></div>`;
  const money = _atelierMoney();
  if (!money.count) {
    if (money.out.length) return `<div class="at3-help">${_shopIcon('info')}Rétablis ou remplace la pièce indisponible avant de poursuivre.</div>`;
    const plan = _atelierPlan();
    if (plan.error) return `<div class="at3-help">${_shopIcon('info')}${_esc(plan.error)}</div>`;
    if (!plan.changes.length) return `<div class="at3-help">${_shopIcon('check')}Cette tenue est déjà portée.</div>`;
    return `<div class="at3-budget at3-ready">
      <div class="at3-money"><span>${plural(plan.changes.length, 'changement')}</span><b>Sans achat</b></div>
      <button type="button" class="shc-btn is-primary" data-sh-action="atelierReview" aria-controls="atelier-items-col">${_shopIcon('check')}Équiper la tenue</button>
    </div>`;
  }
  const short = money.remaining < 0;
  return `<div class="at3-budget">
    <div class="at3-money"><span>${plural(money.count, 'article') + ' à acheter'}</span><b>${_fmtOr(money.gross)} or</b></div>
    ${money.replaced.length ? `<label class="at3-resale"><input type="checkbox" ${_atelier.resale ? 'checked' : ''} data-sh-action="atelierToggleResale" data-sh-on="change">
      <span>Revendre les pièces remplacées<small>${money.replaced.map(entry => _esc(entry.item.nom)).join(', ')}</small></span><b>−${_fmtOr(money.resaleCredit)} or</b></label>` : ''}
    <div class="at3-money is-total"><span>${money.net < 0 ? 'Crédit' : 'Coût net'}</span><b>${_fmtOr(Math.abs(money.net))} or</b></div>
    <div class="at3-money${short ? ' is-down' : ''}"><span>${short ? 'Or manquant' : 'Solde estimé'}</span><b>${_fmtOr(Math.abs(money.remaining))} or</b></div>
    ${money.out.length ? `<p class="at3-warning">Stock insuffisant : ${money.out.map(_esc).join(', ')}.</p>` : ''}
    <button type="button" class="shc-btn at3-budget-link" data-sh-action="atelierBudget">Voir le budget ${_shopIcon('arrow')}</button>
    <button type="button" class="shc-btn is-primary" data-sh-action="atelierToCart" ${money.out.length ? 'disabled' : ''}>
      ${_shopIcon('cart')}Ajouter au panier</button>
  </div>`;
}

function _atelierTotalStat(c, key) {
  return (parseInt(c?.stats?.[key], 10) || 8) + (parseInt(c?.statsBonus?.[key], 10) || 0);
}

function _atelierAttack(c) {
  const weapon = c?.equipement?.[_atelierPrimarySlot()] || null;
  const fallback = weapon?.statAttaque || 'force';
  const damage = getWeaponDegatsParts(c, weapon || { degats: '1d4' }, fallback);
  const touch = getWeaponToucherParts(c, weapon || {}, fallback);
  const avg = damage ? _diceAverage(weapon?.degats || '1d4') + damage.statMod + damage.maitriseBonus + damage.setDmgBonus : null;
  return { weapon, damage, touch, avg };
}

function _atelierDiffs(base, next) {
  const diffs = [
    { key: 'ca', label: 'CA', delta: calcCA(next) - calcCA(base) },
    { key: 'pv', label: 'PV', delta: calcPVMax(next) - calcPVMax(base) },
    { key: 'pm', label: 'PM', delta: calcPMMax(next) - calcPMMax(base) },
    { key: 'vitesse', label: 'Vit.', delta: calcVitesse(next) - calcVitesse(base) },
    { key: 'degats', label: 'Dégâts', delta: (_atelierAttack(next).avg ?? 0) - (_atelierAttack(base).avg ?? 0) },
    ...ITEM_STAT_META.map(meta => ({ key: `stat:${meta.full}`, label: meta.short, delta: _atelierTotalStat(next, meta.full) - _atelierTotalStat(base, meta.full) })),
  ];
  return diffs.filter(diff => diff.delta);
}

function _atelierCompareOptions() {
  const options = [['equip','Équipement actuel'], ..._atelierBuilds()
    .filter(build => build.id !== _atelier.buildId)
    .map(build => [build.id, _atelierWork(build.id)?.name || build.name])];
  if (!options.some(([id]) => id === _atelier.cmp)) _atelier.cmp = 'equip';
  return `<label class="at3-compare">Comparer à <select data-sh-action="atelierSetCompare" data-sh-on="change">
    ${options.map(([id,name]) => `<option value="${_esc(id)}"${_atelier.cmp === id ? ' selected' : ''}>${_esc(name)}</option>`).join('')}
  </select></label>`;
}

function _atelierDelta(delta) {
  return delta ? `<span class="at3-delta ${delta > 0 ? 'is-up' : 'is-down'}">${signed(Math.round(delta * 10) / 10)}</span>` : '<span class="at3-delta">—</span>';
}

function _atelierPair(before, after, previewing) {
  const changedSlot = _atelier.review && before[_atelier.slot] === after[_atelier.slot]
    ? Object.keys(after).find(id => before[id] !== after[id]) : null;
  const slot = getEquipmentSlot(changedSlot || _atelier.slot);
  if (!slot) return '';
  const same = before[slot.id] === after[slot.id];
  const piece = (id, label) => {
    const item = _atelierItemById(id, slot.id);
    return `<div class="at3-compared">
      ${_atelierItemVisual(item, slot)}
      <span><small>${_esc(label)}</small><b title="${_esc(item?.nom || '')}">${_esc(item?.nom || 'Vide')}</b></span>
    </div>`;
  };
  return `<div class="at3-pair${same ? ' is-single' : ''}">
    ${same ? '' : piece(before[slot.id], 'Référence') + _shopIcon('arrow')}
    ${piece(after[slot.id], previewing ? 'Aperçu' : same ? slot.label : _atelier.review ? 'Après' : 'Build')}
  </div>`;
}

function _renderAtelierStats() {
  const base = _atelierSim(_atelierCmpSlots());
  const target = _atelierSim(_atelier.draft, _atelier.preview);
  if (!base || !target) return '';
  const previewing = _atelier.preview !== undefined;
  const line = (name, old, current, extra = '') => `<div class="at3-metric${old !== current ? ' has-change' : ''}">
    <span>${name}</span><span>${old}</span><strong>${current}${extra}</strong>${_atelierDelta(current - old)}
  </div>`;
  const stats = ITEM_STAT_META.map(meta => {
    const value = _atelierTotalStat(target, meta.full);
    const old = _atelierTotalStat(base, meta.full);
    const key = `<i style="--stat:${_statVisual(meta.full).color}"></i>${_esc(meta.label || meta.short)}`;
    return line(key, old, value, `<small>${signed(getMod(target, meta.full))}</small>`);
  }).join('');
  const attack = _atelierAttack(target), baseAttack = _atelierAttack(base);
  const average = attack.avg == null ? '—' : attack.avg.toLocaleString('fr-FR');
  const now = _atelierEffectiveIds(_atelier.draft, _atelier.preview);
  const then = _atelierEffectiveIds(_atelierCmpSlots());
  const changed = _atelierSlots().filter(slot => now[slot.id] !== then[slot.id]);
  const changes = changed.map(slot => {
    const item = _atelierItemById(now[slot.id], slot.id);
    const before = _atelierItemById(then[slot.id], slot.id);
    return `<div class="at3-change"><span>${_esc(slot.label)}</span>
      <p>${_esc(before?.nom || 'Vide')} ${_shopIcon('arrow')} <strong>${_esc(item?.nom || 'Vide')}</strong></p></div>`;
  }).join('');
  return `<div class="at3-analysis">
    ${_atelierPair(then, now, previewing)}
    <div class="at3-metric is-legend"><span>Profil</span><span>${_atelier.review ? 'Avant' : 'Réf.'}</span><span>${_atelier.review ? 'Après' : previewing ? 'Essai' : _atelier.buildId === 'equip' ? 'Actuel' : 'Build'}</span><span>Écart</span></div>
    ${line('Classe d’armure', calcCA(base), calcCA(target))}
    ${line('PV max.', calcPVMax(base), calcPVMax(target))}
    ${line('PM max.', calcPMMax(base), calcPMMax(target))}
    ${line('Vitesse', calcVitesse(base), calcVitesse(target))}
    <h3>Attaque principale</h3>
    <div class="at3-attack">
      ${_atelierItemVisual(_atelierItemById(now[_atelierPrimarySlot()], _atelierPrimarySlot()) || attack.weapon, getEquipmentSlot(_atelierPrimarySlot()))}
      <div><strong>${_esc(attack.weapon?.nom || 'Mains nues')}</strong>
        <span>Toucher ${_esc(attack.touch.roll)}</span>
        ${attack.damage ? `<span>Dégâts ${_esc(attack.damage.roll)}${attack.damage.statLabel ? ' · ' + _esc(attack.damage.statLabel) : ''}</span>` : ''}
      </div>
    </div>
    <div class="at3-metric"><span>Dégâts moy.</span><span>${baseAttack.avg?.toLocaleString('fr-FR') ?? '—'}</span>
      <strong>${average}</strong>${_atelierDelta(attack.avg != null && baseAttack.avg != null ? attack.avg - baseAttack.avg : 0)}</div>
    <h3>Caractéristiques</h3>${stats}
    ${changes ? `<h3>Équipement modifié</h3>${changes}` : ''}
  </div>`;
}

function _atelierCandidateInfo(itemId, current, snapshot) {
  const next = _atelierSim(_atelier.draft, itemId, snapshot);
  const diffs = current && next ? _atelierDiffs(current, next) : [];
  return { diffs, score: atelierGainScore(diffs) };
}

function _renderAtelierItems() {
  const slot = getEquipmentSlot(_atelier.slot);
  if (!slot) return '<div class="at3-empty">Choisis un emplacement à essayer.</div>';
  const snapshot = _atelierSnapshot();
  const ids = _atelierEffectiveIds(_atelier.draft, undefined, snapshot);
  const currentId = ids[slot.id] ?? null;
  const locked = slot.id === _atelierSecondarySlot() && _atelierTwoHanded(_atelierItemById(ids[_atelierPrimarySlot()], _atelierPrimarySlot()));
  if (locked) return `<div class="at3-panel-head"><h2>${_esc(slot.label)}</h2>${_shopIcon('lock')}</div>
    <div class="at3-empty">La main secondaire est occupée par une arme à deux mains.
      <button type="button" class="shc-btn" data-sh-action="atelierSelectSlot" data-slot="${_esc(_atelierPrimarySlot())}">Changer l’arme principale</button>
    </div>`;
  const { c, equipped, inventory, worn } = snapshot;
  const baseline = _atelierSim(_atelier.draft, undefined, snapshot);
  const gold = calcOr(c);
  const fromBag = new Set();
  const idsInBag = _atelierOwnedCounts(c);
  const rows = [];
  for (const model of _atelierItemsForSlot(slot, snapshot)) {
    const id = model.id;
    // Un exemplaire porté à un autre emplacement n’est pas disponible deux fois.
    const source = idsInBag.has(id)
      ? atelierOwnedSlots({ ...ids, [slot.id]: id }, inventory, worn).get(slot.id) : null;
    const own = !!source || equipped[slot.id] === id;
    if (_atelier.src !== 'all' && (_atelier.src === 'own') !== own) continue;
    if (own) fromBag.add(id);
    const item = source ? { ...model, ...source, id, image: source.image || model.image, traits: getItemTraits(source) } : model;
    rows.push({ item, ..._atelierCandidateInfo(id, baseline, snapshot) });
  }
  const byName = (a, b) => (a.item.nom || '').localeCompare(b.item.nom || '', 'fr');
  rows.sort(_atelier.sort === 'prix'
    ? (a, b) => ((fromBag.has(a.item.id) ? 0 : parseFloat(a.item.prix) || 0) - (fromBag.has(b.item.id) ? 0 : parseFloat(b.item.prix) || 0)) || byName(a, b)
    : _atelier.sort === 'rar'
      ? (a, b) => _getRareteNum(b.item.rarete) - _getRareteNum(a.item.rarete) || byName(a, b)
      : (a, b) => b.score - a.score || byName(a, b));
  const row = ({ item, diffs }) => {
    const active = currentId === item.id;
    const own = fromBag.has(item.id);
    const eq = equipped[slot.id] === item.id;
    const stock = _itemDispo(item);
    const rarity = _itemRarity(item);
    const price = own ? 0 : parseFloat(item.prix) || 0;
    const facts = _itemFacts(item).map(({ lbl, val }) => `${lbl} ${val}`);
    const traits = _getItemTraits(item);
    return `<button type="button" class="at3-item${active ? ' is-selected' : ''}${stock === 0 && !own ? ' is-out' : ''}" data-sh-action="atelierPickItem" data-id="${_esc(item.id)}" data-atelier-preview="${_esc(item.id)}" aria-pressed="${active}">
      ${_atelierItemVisual(item, slot)}
      <span class="at3-item-copy"><strong>${_esc(item.nom)}</strong>
        <span class="at3-item-meta">${rarity.name ? `<i style="--rar:${_esc(rarity.color)}">${_esc(rarity.name)}</i>` : ''}${_esc(_itemTypeChips(item).join(' · '))}</span>
        ${facts.length ? `<small>${_esc(facts.join(' · '))}</small>` : ''}
      </span>
      <span class="at3-item-side">${eq ? '<em>Équipé</em>' : own ? '<em>Possédé</em>' : `<strong class="${price > gold ? 'is-down' : ''}">${_fmtOr(price)} or</strong>`}
        ${!own && stock === 0 ? '<small class="is-down">Épuisé</small>' : !own && stock != null && stock < 3 ? `<small>Stock : ${stock}</small>` : ''}</span>
      ${traits.length ? `<span class="at3-traits">${traits.map(t => _traitPurchasePill(item, t, { compact:true })).join('')}</span>` : ''}
      <span class="at3-impacts">${active ? `${_shopIcon('check')}Sélectionné` : diffs.length ? diffs.map(diff => `<i class="${diff.delta > 0 ? 'is-up' : 'is-down'}">${_esc(diff.label)} ${signed(+diff.delta.toFixed(1))}</i>`).join('') : 'Aucune variation chiffrée'}</span>
    </button>`;
  };
  let list = '';
  if (currentId) list += `<button type="button" class="at3-clear" data-sh-action="atelierPickItem" data-id="" data-atelier-preview="">${_shopIcon('x')}Laisser cet emplacement vide</button>`;
  if (_atelier.src === 'all' && _atelier.sort === 'gain') {
    const ownedRows = rows.filter(entry => fromBag.has(entry.item.id));
    const shopRows = rows.filter(entry => !fromBag.has(entry.item.id));
    if (ownedRows.length) list += `<div class="at3-picker-group">Dans ton inventaire</div>${ownedRows.map(row).join('')}`;
    if (shopRows.length) list += `<div class="at3-picker-group">En boutique</div>${shopRows.map(row).join('')}`;
  } else list += rows.map(row).join('');
  list += '<div class="at3-empty">Aucune pièce ne correspond à ces filtres.</div>';
  const current = _atelierItemById(currentId, slot.id);
  return `<div class="at3-panel-head"><h2>${_esc(slot.label)}</h2><span id="atelier-count"></span></div>
    ${current ? `<p class="at3-current">Écarts par rapport à <b>${_esc(current.nom)}</b></p>` : ''}
    <div class="at3-picker-tools"><label class="at3-search">${_shopIcon('search')}<input id="atelier-search" aria-label="Filtrer les pièces" type="search" value="${_esc(_atelier.q)}" placeholder="Filtrer les pièces…" data-sh-action="atelierSearch" data-sh-on="input" autocomplete="off"></label>
      <div class="at3-picker-row"><div class="at3-segment">${[['all', 'Tout'], ['own', 'Inventaire'], ['shop', 'Boutique']].map(([value, label]) => `<button type="button" class="${_atelier.src === value ? 'is-active' : ''}" data-sh-action="atelierSetSource" data-source="${value}" aria-pressed="${_atelier.src === value}">${label}</button>`).join('')}</div><select aria-label="Trier les pièces" data-sh-action="atelierSetSort" data-sh-on="change"><option value="gain"${_atelier.sort === 'gain' ? ' selected' : ''}>Meilleur gain</option><option value="prix"${_atelier.sort === 'prix' ? ' selected' : ''}>Prix</option><option value="rar"${_atelier.sort === 'rar' ? ' selected' : ''}>Rareté</option></select></div>
    </div><div class="at3-picker-list">${list}</div><div class="at3-picker-foot">${_shopIcon('eye')}<span>Au survol : aperçu. Au clic : essai sans achat.</span><span class="at3-on-touch">Choisis une pièce, puis ouvre son bilan.</span></div>`;
}

function _filterAtelierList() {
  const list = document.querySelector('#atelier-items-col .at3-picker-list');
  if (!list) return;
  const query = _norm(_atelier.q);
  // On ne touche qu’aux lignes déjà simulées pour cet emplacement.
  let count = 0;
  let group;
  for (const row of list.children) {
    if (row.classList.contains('at3-picker-group')) {
      group = row;
      group.hidden = true;
    } else if (row.dataset.id) {
      const match = !query || _searchIncludes(_shopSearchText.get(row.dataset.id) || '', query) || _searchIncludes(row.textContent, query);
      row.hidden = !match;
      if (match) {
        count++;
        if (group) group.hidden = false;
      }
    } else if (row.classList.contains('at3-empty')) row.hidden = count > 0;
  }
  const badge = document.getElementById('atelier-count');
  if (badge) badge.textContent = plural(count, 'pièce');
  list.scrollTop = 0;
}

function _atelierGo(panel) {
  const shell = document.querySelector('.at3-shell');
  if (!shell || !['items', 'stats', 'doll'].includes(panel)) return;
  _atelier.panel = panel;
  shell.dataset.panel = panel;
  shell.querySelectorAll('.at3-jump button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.panel === panel)));
}

function _renderAtelier({ resetList = false } = {}) {
  _atelier.review = null;
  const buildbar = document.getElementById('atelier-buildbar');
  const doll = document.getElementById('atelier-doll-col');
  const stats = document.getElementById('atelier-stats-col');
  const items = document.getElementById('atelier-items-col');
  const previousList = items?.querySelector('.at3-picker-list');
  const listTop = resetList ? 0 : previousList?.scrollTop || 0;
  const focused = document.activeElement;
  const activeId = previousList?.contains(focused) ? focused.dataset.id : null;
  const slotList = doll?.querySelector('.at3-slots');
  const slotTop = slotList?.scrollTop || 0;
  _atelierGo(_atelier.panel);
  if (buildbar) {
    buildbar.innerHTML = _atelierBuildTabs();
    const strip = buildbar.querySelector('.at3-builds');
    const active = strip.querySelector('[aria-pressed=true],input');
    if (active) strip.scrollLeft = active.offsetLeft + active.offsetWidth / 2 - strip.clientWidth / 2;
  }
  if (doll) {
    doll.innerHTML = _renderAtelierDoll();
    const list = doll.querySelector('.at3-slots');
    if (list) list.scrollTop = slotTop;
  }
  if (stats) stats.innerHTML = `<div class="at3-panel-head"><h2>Bilan</h2>${_atelierCompareOptions()}</div>
    <div id="atelier-results">${_renderAtelierStats()}</div>`;
  if (items) {
    items.innerHTML = _renderAtelierItems();
    _filterAtelierList();
    const list = items.querySelector('.at3-picker-list');
    if (list) {
      list.scrollTop = listTop;
      if (activeId != null) {
        const match = Array.from(list.children).find(row => row.dataset.id === activeId && !row.hidden);
        (match || items).focus({ preventScroll:true });
      }
    }
  }
  if (_atelier.renaming) requestAnimationFrame(() => document.getElementById('atelier-build-rename')?.select());
}

function _atelierSetSlot(slot, itemId) {
  if (_atelier.buildId === 'equip') _atelierNewBuild();
  const work = _atelierWork();
  if (!work || !slot) return;
  const equipped = _atelierEquippedIds();
  if ((itemId ?? null) === (equipped[slot] ?? null)) delete work.slots[slot];
  else work.slots[slot] = itemId ?? null;
  work.slots = atelierCompactSlots(equipped, work.slots);
  _atelier.draft = work.slots;
  _atelier.preview = undefined;
}

async function _atelierSaveBuild() {
  const c = _getActiveShopChar(), work = _atelierWork();
  const session = _atelier;
  if (!c || !work) return;
  const slots = atelierCompactSlots(_atelierEquippedIds(c), work.slots);
  const saved = (c.shopBuilds || []).map(build => ({ ...build }));
  const index = saved.findIndex(build => build.id === _atelier.buildId);
  const next = { id: _atelier.buildId, name: work.name.trim() || 'Sans nom', slots, createdAt: index >= 0 ? saved[index].createdAt || Date.now() : Date.now() };
  if (index >= 0) saved[index] = next; else saved.push(next);
  if (!await trySave('characters', c.id, { shopBuilds: saved })) return;
  c.shopBuilds = saved;
  if (_atelier !== session) return;
  _atelier.localBuilds = _atelier.localBuilds.filter(build => build.id !== next.id);
  work.savedSlots = _cloneSlots(slots); work.savedName = next.name; work.isNew = false;
  if (!work.name.trim()) work.name = next.name;
  showNotif(`Build « ${next.name} » enregistré.`, 'success');
  _renderAtelier();
}

async function _atelierDeleteBuild(buildId = _atelier.buildId) {
  const c = _getActiveShopChar();
  if (!c || buildId === 'equip') return;
  const clone = deepClone;
  const wasActive = buildId === _atelier.buildId;
  const savedIndex = (c.shopBuilds || []).findIndex(build => build.id === buildId);
  const localIndex = _atelier.localBuilds.findIndex(build => build.id === buildId);
  const savedSnapshot = savedIndex >= 0 ? clone(c.shopBuilds[savedIndex]) : null;
  const localSnapshot = localIndex >= 0 ? clone(_atelier.localBuilds[localIndex]) : null;
  if (!savedSnapshot && !localSnapshot) return;
  const workingSnapshot = _atelier.working.has(buildId) ? clone(_atelier.working.get(buildId)) : null;
  const deletedName = workingSnapshot?.name || savedSnapshot?.name || localSnapshot?.name || 'Sans nom';
  const exists = savedIndex >= 0;
  if (exists) {
    const ok = await confirmModal('Supprimer définitivement ce build ?', { title: 'Supprimer le build', confirmLabel: 'Supprimer', danger: true });
    if (!ok) return;
    const builds = c.shopBuilds.filter(build => build.id !== buildId);
    if (!await trySave('characters', c.id, { shopBuilds: builds })) return;
    c.shopBuilds = builds;
  }
  _atelier.localBuilds = _atelier.localBuilds.filter(build => build.id !== buildId);
  _atelier.working.delete(buildId);
  _atelier.contextBuild = null;
  if (wasActive) _atelierUseBuild('equip');
  _renderAtelier();
  showNotif(`Build « ${deletedName} » supprimé.`, 'success', {
    duration: 8000,
    action: {
      label: '↶ Annuler',
      onClick: async () => {
        if (savedSnapshot) {
          const restored = [...(c.shopBuilds || [])];
          if (!restored.some(build => build.id === buildId)) {
            restored.splice(Math.min(savedIndex, restored.length), 0, clone(savedSnapshot));
            if (!await trySave('characters', c.id, { shopBuilds: restored })) return;
            c.shopBuilds = restored;
          }
        } else if (localSnapshot && !_atelier.localBuilds.some(build => build.id === buildId)) {
          _atelier.localBuilds.splice(Math.min(localIndex, _atelier.localBuilds.length), 0, clone(localSnapshot));
        }
        if (workingSnapshot) _atelier.working.set(buildId, clone(workingSnapshot));
        else _atelier.working.delete(buildId);
        _atelierUseBuild(buildId);
        _renderAtelier();
        showNotif('Suppression du build annulée.', 'success');
      },
    },
  });
}

function _atelierDuplicateBuild(buildId) {
  const source = _atelierWork(buildId) || (() => {
    const build = _atelierBuild(buildId);
    return build ? { name: build.name || 'Build', slots: _cloneSlots(build.slots) } : null;
  })();
  if (!source) return;
  const id = `bld_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const name = `${source.name || 'Build'} (copie)`;
  const slots = _cloneSlots(source.slots);
  _atelier.localBuilds.push({ id, name, slots: _cloneSlots(slots), createdAt: Date.now() });
  _atelier.working.set(id, { name, slots, savedName: name, savedSlots: _cloneSlots(slots), isNew: true });
  _atelier.contextBuild = null;
  _atelierUseBuild(id);
  showNotif(`Build « ${source.name || 'Build'} » dupliqué.`, 'success');
  _renderAtelier();
}

function _atelierToCart() {
  const money = _atelierMoney();
  if (money.out.length || !money.count) return;
  for (const { item, quantity } of money.toBuy) {
    _cart.set(item.id, Math.max(quantity, _cartQty(item.id)));
  }
  money.replaced.forEach(({ slot }) => {
    if (_atelier.resale) _selectTrade(slot);
    else _cartTrades.delete(slot);
  });
  _cartOpen = true;
  _refreshCommerceUi({ cart:true });
}

function _prepareAtelier(prefillItemId = '') {
  const c = _getActiveShopChar();
  if (!c) return false;
  const owner = JSON.stringify([STATE.adventure?.id, STATE.user?.uid, c.id]);
  if (_atelier.owner !== owner) {
    _atelier = _newAtelierState({ sort: _atelier.sort });
    _atelier.owner = owner;
  }
  _atelier.preview = undefined;
  if (prefillItemId) {
    const item = _visibleItems().find(entry => entry.id === prefillItemId);
    const slot = item ? _resolveSlotForItem(item) : null;
    if (item && slot) {
      _atelier.slot = slot;
      _atelier.q = '';
      _atelier.src = 'all';
      _atelierSetSlot(slot, item.id);
      _atelier.panel = 'items';
    }
  }
  return true;
}

function _renderAtelierShell() {
  return `<div class="at3-shell"><div id="atelier-buildbar"></div>
    <nav class="at3-jump" aria-label="Aller à">
      <button type="button" data-sh-action="atelierGo" data-panel="doll">Équipement</button>
      <button type="button" data-sh-action="atelierGo" data-panel="items">Pièces</button>
      <button type="button" data-sh-action="atelierGo" data-panel="stats">Bilan</button>
    </nav>
    <div class="at3-grid">
      <section class="at3-panel" id="atelier-doll-col" aria-label="Équipement" tabindex="-1"></section>
      <section class="at3-panel at3-picker" id="atelier-items-col" aria-label="Choix d’équipement" tabindex="-1"></section>
      <section class="at3-panel" id="atelier-stats-col" aria-label="Bilan du build" tabindex="-1"></section>
    </div>
  </div>`;
}

function _renderAtelierPage() {
  if (!_getActiveShopChar()) return `<div class="sh-atelier-page">${_renderNoCharBanner()}</div>`;
  return `<div class="sh-atelier-page" role="tabpanel">${_renderAtelierShell()}</div>`;
}

function shopOpenAtelier(prefillItemId = '') {
  if (!_prepareAtelier(prefillItemId)) { showNotif('Sélectionne d’abord un personnage.', 'error'); return; }
  _shopSection = 'atelier';
  setRouteSub('shop', 'atelier');
  renderShop();
}

function shopSetSection(section) {
  if (!['shop', 'atelier', 'artisan'].includes(section) || section === _shopSection) return;
  if (section === 'atelier' && !_prepareAtelier()) { showNotif('Sélectionne d’abord un personnage.', 'error'); return; }
  if (section === 'artisan') _artisanNeedsReset = true;
  else unmountArtisanPage();
  _shopSection = section;
  setRouteSub('shop', section);
  renderShop();
}

document.addEventListener('app:route-sub-changed', event => {
  if (event.detail?.page !== 'shop') return;
  const section = String(event.detail.sub || '').split('/')[0];
  if (!['shop', 'atelier', 'artisan'].includes(section)) return;
  if (section === 'atelier' && !_prepareAtelier()) return;
  event.preventDefault();
  if (section === 'artisan') _artisanNeedsReset = true;
  else unmountArtisanPage();
  _shopSection = section;
  renderShop();
});

// Le survol et la navigation au clavier ne redessinent que le bilan.
let _atelierPreviewFrame = 0;
function _atelierPreview(event, entering) {
  if (_shopSection !== 'atelier' || _atelier.review || event.pointerType === 'touch') return;
  const row = event.target.closest?.('[data-atelier-preview]');
  if (!row || row.contains(event.relatedTarget)) return;
  const id = row.dataset.atelierPreview || null;
  _atelier.preview = entering && !row.classList.contains('is-selected') ? id : undefined;
  if (_atelierPreviewFrame) return;
  _atelierPreviewFrame = requestAnimationFrame(() => {
    _atelierPreviewFrame = 0;
    const stats = document.getElementById('atelier-results');
    if (stats && stats.offsetWidth) stats.innerHTML = _renderAtelierStats();
  });
}

function _atelierPointerOver(event) { _atelierPreview(event, true); }
function _atelierPointerOut(event) { _atelierPreview(event, false); }

function _atelierRenameKey(event) {
  if (_atelier.contextBuild && event.key === 'Escape') {
    _atelier.contextBuild = null;
    const bar = document.getElementById('atelier-buildbar');
    if (bar) bar.innerHTML = _atelierBuildTabs();
    return;
  }
  if (event.target?.id !== 'atelier-build-rename' || !['Enter', 'Escape'].includes(event.key)) return;
  event.preventDefault();
  const work = _atelierWork(_atelier.renaming);
  if (event.key === 'Escape' && work) work.name = work.savedName;
  else if (work) work.name = event.target.value.trim() || work.name;
  _atelier.renaming = null;
  _renderAtelier();
}

function _atelierRenameBlur(event) {
  if (event.target?.id !== 'atelier-build-rename' || !_atelier.renaming) return;
  const work = _atelierWork(_atelier.renaming);
  if (work) work.name = event.target.value.trim() || work.name;
  _atelier.renaming = null;
  setTimeout(() => _shopSection === 'atelier' && _renderAtelier(), 0);
}

function _atelierBuildContextMenu(event) {
  if (_shopSection !== 'atelier') return;
  const build = event.target.closest?.('[data-atelier-build]');
  if (!build) return;
  event.preventDefault();
  _atelier.contextBuild = {
    id: build.dataset.atelierBuild,
    x: Math.min(event.clientX, window.innerWidth - 180),
    y: Math.min(event.clientY, window.innerHeight - 96),
  };
  const bar = document.getElementById('atelier-buildbar');
  if (bar) bar.innerHTML = _atelierBuildTabs();
  requestAnimationFrame(() => bar?.querySelector('.at3-build-menu button')?.focus({ preventScroll: true }));
}

function _atelierCloseContextMenu(event) {
  if (!_atelier.contextBuild || event.target.closest?.('.at3-build-menu')) return;
  _atelier.contextBuild = null;
  const bar = document.getElementById('atelier-buildbar');
  if (bar) bar.innerHTML = _atelierBuildTabs();
}

document.addEventListener('pointerover', _atelierPointerOver);
document.addEventListener('pointerout', _atelierPointerOut);
document.addEventListener('focusin', _atelierPointerOver);
document.addEventListener('focusout', _atelierPointerOut);
document.addEventListener('keydown', _atelierRenameKey);
document.addEventListener('focusout', _atelierRenameBlur);
document.addEventListener('contextmenu', _atelierBuildContextMenu);
document.addEventListener('click', _atelierCloseContextMenu);

// ──────────────────────────────────────────────────────────────────────────────
// HANDLERS DE DÉLÉGATION (data-sh-action="…")
// ──────────────────────────────────────────────────────────────────────────────
Object.assign(shHandlers, {
  // Header / navigation principale
  setSection:     (el) => shopSetSection(el?.dataset?.section || 'shop'),
  openArtisan:    () => shopSetSection('artisan'),
  openAtelier:    (el) => shopOpenAtelier(el?.dataset?.id || ''),
  // Atelier (builds différentiels + aperçu local)
  atelierSelectBuild: (el, event) => {
    const id = el.dataset.id || el.value || 'equip';
    if (event?.detail > 1 && id !== 'equip') _atelier.renaming = id;
    _atelierUseBuild(id);
    _renderAtelier();
  },
  atelierNewBuild: () => { _atelierNewBuild({ rename: true }); _renderAtelier(); },
  atelierRename: () => { _atelier.renaming = _atelier.buildId; _renderAtelier(); },
  atelierRenameInput: (el) => {
    const work = _atelierWork(_atelier.renaming);
    if (work) work.name = el.value;
  },
  atelierSetCompare: (el) => { _atelier.cmp = el.value || 'equip'; _renderAtelier(); },
  atelierGo: (el) => _atelierGo(el.dataset.panel),
  atelierBudget: () => {
    _atelierGo('doll');
    const budget = document.querySelector('#atelier-doll-col .at3-budget');
    budget?.scrollIntoView({ block:'center' });
    budget?.querySelector('input, [data-sh-action=atelierToCart]')?.focus({ preventScroll:true });
  },
  atelierSelectSlot: (el) => {
    _atelier.slot = el.dataset.slot || null;
    _atelier.q = '';
    _atelier.preview = undefined;
    _renderAtelier({ resetList: true });
    _atelierGo('items');
  },
  atelierRevertSlot: (el, event) => {
    event?.stopPropagation?.();
    const work = _atelierWork();
    if (work && el.dataset.slot) { delete work.slots[el.dataset.slot]; _atelier.draft = work.slots; _atelier.preview = undefined; _renderAtelier(); }
  },
  atelierPickItem: el => {
    const id = el.dataset.id || null;
    if (id === (_atelierEffectiveIds()[_atelier.slot] ?? null)) return;
    _atelierSetSlot(_atelier.slot, id);
    _renderAtelier();
  },
  atelierReset: () => {
    const work = _atelierWork();
    if (!work) return;
    work.slots = _cloneSlots(work.savedSlots); work.name = work.savedName;
    _atelier.draft = work.slots; _atelier.preview = undefined; _renderAtelier();
  },
  atelierSearch: (el) => { _atelier.q = el.value || ''; _filterAtelierList(); },
  atelierSetSource: (el) => { _atelier.src = el.dataset.source || 'all'; _renderAtelier({ resetList:true }); },
  atelierSetSort: (el) => { _atelier.sort = el.value || 'gain'; _renderAtelier({ resetList:true }); },
  atelierToggleResale: (el) => { _atelier.resale = !!el.checked; _renderAtelier(); },
  atelierToCart: () => _atelierToCart(),
  atelierReview: el => _atelierReview(el),
  atelierCancelReview: () => _atelierStopReview(),
  atelierConfirm: () => _atelierConfirm(),
  atelierSaveBuild: () => _atelierSaveBuild(),
  atelierDuplicateBuild: (el, event) => { event?.stopPropagation?.(); _atelierDuplicateBuild(el.dataset.id); },
  atelierDeleteBuild: (el, event) => { event?.stopPropagation?.(); _atelierDeleteBuild(el.dataset.id || _atelier.buildId); },
  // Restock 1-clic MJ (carte épuisée)
  restockItem:    async (el, ev) => {
    ev?.stopPropagation?.();
    if (!STATE.isAdmin) return;
    const itemId = el.dataset.id; if (!itemId) return;
    await restockShopItem(itemId);
    showNotif('📦 Stock +1', 'success');
    renderShop();
  },
  toggleItemVis:  async (el, ev) => {
    ev?.stopPropagation?.();
    if (!STATE.isAdmin) return;
    const itemId = el.dataset.id; if (!itemId) return;
    const masque = await toggleShopItemVisibility(itemId);
    showNotif(masque ? 'Article masqué aux joueurs' : 'Article visible', masque ? 'info' : 'success');
    renderShop();
  },
  // Affichage : grille / liste (préférence locale) + panneau Filtres
  setView:        (el) => {
    const v = el.dataset.view;
    if (!['grille', 'liste'].includes(v) || v === _shopView) return;
    _shopView = v;
    _lsSet('shop_counter_layout', v);
    document.querySelectorAll('.shc-view-btn').forEach(b => {
      const on = b.dataset.view === v;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', String(on));
    });
    _updateResults();
  },
  bulkMode:       () => {
    _bulkMode = !_bulkMode;
    if (!_bulkMode) _bulkSelected.clear();
    _syncBulkModeButton();
    _updateResults();
  },
  bulkToggle:     (el, event) => {
    event?.stopPropagation?.();
    _toggleBulkItem(el.dataset.id || '');
  },
  bulkSelect:     (el) => {
    const st = _catalogState();
    const items = el.dataset.scope === 'filtered' ? st.items : st.slice;
    items.forEach(item => _bulkSelected.add(item.id));
    _updateResults();
  },
  bulkClear:      () => { _bulkSelected.clear(); _updateResults(); },
  bulkMove:       (el) => {
    const categoryId = el.value;
    if (!categoryId) return;
    const targetName = categoryId === '__uncategorized__'
      ? 'Non classé'
      : (_cats.find(cat => cat.id === categoryId)?.nom || 'la catégorie');
    _applyBulkShopPatch(
      () => ({ categorieId: categoryId === '__uncategorized__' ? '' : categoryId }),
      count => `${plural(count, 'article')} déplacé${count > 1 ? 's' : ''} vers « ${targetName} ».`,
    );
  },
  bulkVisibility: () => {
    const selected = _bulkSelectedItems();
    const masque = !selected.every(item => !!item.masque);
    _applyBulkShopPatch(
      () => ({ masque }),
      count => `${plural(count, 'article')} ${masque ? 'masqué' : 'rendu visible'}${count > 1 ? 's' : ''}.`,
    );
  },
  toggleFilters:  (el) => {
    _filtersOpen = !_filtersOpen;
    _lsSet('shop_filters_open', _filtersOpen ? '1' : '0');
    const panel = document.getElementById('sh-filters');
    if (panel) panel.hidden = !_filtersOpen || !panel.childElementCount;
    el.setAttribute('aria-expanded', String(_filtersOpen));
  },
  openCatModal:   (el) => openCatModal(el.dataset.id || ''),
  openItemModal:  el => { _closeShopItemDetail(); return openItemModal(el.dataset.id || ''); },
  openWeaponFmts: () => openWeaponFormatsAdmin(),
  openRarities:   () => openRaritiesAdmin(),
  openRecipes: async () => {
    if (!STATE.isAdmin) return;
    const { openRecipesModal } = await import('./recipes.js');
    return openRecipesModal();
  },
  openArtisanStg: () => openArtisanSettings(),
  openExport:     () => openShopExport({
    getCats: () => _cats,
    getItems: () => _items,
    onImported: () => renderShop(),
  }),
  closeModal:     () => closeModalDirect(),
  // Smart filters (lot 3)
  toggleSmart:    (el) => {
    const k = el.dataset.smart;
    if (!k || !SMART_KINDS.includes(k)) return;
    if (_smartFilters.has(k)) _smartFilters.delete(k); else _smartFilters.add(k);
    _page = 1;
    _refreshSmartFiltersFromCache();
  },
  resetSmart:     () => {
    _smartFilters.clear();
    _page = 1;
    _refreshSmartFiltersFromCache();
  },
  toggleFav:      (el) => toggleFav(el?.dataset?.id || ''),
  // Sidebar / catégories
  goHome:         () => shopGoHome(),
  goCat:          (el) => shopGoCat(el.dataset.id),
  findCategory: _findCategory,
  showRail: _toggleShopRail,
  closeRail: () => _closeShopRail(true),
  findChar:       _shopCharacterFilter,
  setChar:        (el) => shopSetChar(el.dataset.id || el.value),
  search:         (el) => shopSearchInput(el.value),
  clearSearch:    () => shopClearSearch(),
  setSort:        (el) => shopSetSort(el.value),
  resetFilters:   () => shopFilterReset(),
  resetTags:      () => {
    _filterTags.clear();
    _page = 1;
    _updateResults();
  },
  toggleTag:      (el) => shopToggleTag(el.dataset.tag),
  page:           (el) => shopPage(parseInt(el.dataset.page)),
  deleteCat:      (el) => deleteCat(el.dataset.id),
  catClose:       () => _catClose(),
  catName:        (el) => _catNameInput(el),
  catToggleEmoji: () => _catEditorMutate(state => { state.emojiOpen = !state.emojiOpen; }),
  catEmoji:       (el) => _catEditorMutate(state => { state.emoji = el.dataset.value || ''; state.emojiOpen = false; }),
  catEmojiOwn:    (el) => {
    const value = el.value.trim();
    if (value) _catEditorMutate(state => { state.emoji = value; state.emojiOpen = false; });
  },
  catEmojiAuto:   () => _catEditorMutate(state => { state.emoji = ''; state.emojiOpen = false; }),
  catColor:       (el) => _catEditorMutate(state => { state.couleur = el.dataset.value || ''; }),
  catCustomColor: (el) => _catEditorMutate(state => { state.couleur = el.value || ''; }),
  catTemplate:    (el) => {
    if (!TEMPLATES[el.dataset.value]) return;
    _catEditorMutate(state => { state.template = el.dataset.value; state.templateAuto = false; });
  },
  catVisibility:  (el) => _catEditorMutate(state => { state.masquee = el.dataset.hidden === 'true'; }),
  catPickImage:   () => document.getElementById('shcat-file')?.click(),
  catImageFile:   (el) => { const file = el.files?.[0]; el.value = ''; return _catLoadImage(file); },
  catRemoveImage: () => _catEditorMutate(state => { state.loadingImage = null; state.image = ''; state.imageFocus = { x: 50, y: 50 }; }),
  catImageZone:   (el, event) => {
    if (!_catEditorState?.image) { document.getElementById('shcat-file')?.click(); return; }
    const rect = el.getBoundingClientRect();
    const x = Math.round((event.clientX - rect.left) / rect.width * 100);
    const y = Math.round((event.clientY - rect.top) / rect.height * 100);
    _catEditorMutate(state => { state.imageFocus = { x: Math.max(0, Math.min(100, x)), y: Math.max(0, Math.min(100, y)) }; });
  },
  catDeleteArm:    () => _catEditorMutate(state => { state.deleting = true; state.emojiOpen = false; }),
  catDeleteCancel: () => _catEditorMutate(state => { state.deleting = false; }),
  catDeleteDestination: (el) => { if (_catEditorState) _catEditorState.destination = el.value || ''; },
  catDeleteConfirm: (el) => deleteCat(el.dataset.id, { destination: _catEditorState?.destination || '', confirmed: true }),
  // Items
  buyItem:        (el, ev) => { ev?.stopPropagation?.(); _cartAdd(el.dataset.id); },
  confirmBuy:     (el) => confirmBuyItem(el.dataset.id),
  openDetail:     (el) => _bulkMode ? _toggleBulkItem(el.dataset.id) : openShopItemDetail(el.dataset.id, el),
  pinItem:        el => _pinItem(el.dataset.id),
  unpinItem:      () => { _comparedId = null; _syncCommerceChrome(); },
  copyArticle:    el => {
    if (!STATE.isAdmin) return;
    _closeShopItemDetail();
    return _siCopyExistingItem(el.dataset.id, true);
  },
  closeDetail:    () => _closeShopItemDetail(),
  cartInc:        (el, ev) => { ev?.stopPropagation?.(); _cartAdd(el.dataset.id); },
  cartDec:        (el, ev) => { ev?.stopPropagation?.(); _cartRemove(el.dataset.id); },
  cartQty:        _cartEditQty,
  cartDelete:     (el) => { if (!_buyInProgress) { _cart.delete(el.dataset.id); if (!_cart.size) _cartTrades.clear(); _refreshCommerceUi({ cart:true }); } },
  cartToggle:     () => { _detailItemId = null; _cartOpen = !_cartOpen; _syncCommerceChrome(); },
  dismissPanel:   () => _dismissShopPanel(),
  cartBrowse:     () => { _cartOpen = false; _syncCommerceChrome(); shopSetSection('shop'); },
  cartClose:      () => { _cartOpen = false; _syncCommerceChrome(); },
  cartClear:      () => { if (_buyInProgress) return; _clearCart(); _refreshCommerceUi({ cart:true }); },
  cartPay:        () => _payCart(),
  cartTrade:      (el) => {
    const slot = el.dataset.slot;
    if (!slot || _buyInProgress) return;
    if (el.checked) _selectTrade(slot); else _cartTrades.delete(slot);
    _refreshCommerceUi({ cart:true });
  },
  cartUntrade:    (el) => { if (_buyInProgress) return; _cartTrades.delete(el.dataset.slot); _refreshCommerceUi({ cart:true }); },
  openShopHistory:(el, ev) => { ev?.stopPropagation?.(); openShopHistory(); },
  historyScope:   (el) => openShopHistory(el.dataset.scope),
  histPickSearch: (el) => {
    el.closest('.sh-hist-pick-menu')?.querySelectorAll('[data-name]')
      .forEach(o => { o.hidden = !_searchIncludes(o.dataset.name, el.value.trim()); });
  },
  historyKind:     (el) => _filterShopHistory(el.dataset.filter),
  historySearch:   () => _filterShopHistory(),
  historyOpenItem: (el) => openShopItemDetail(el.dataset.id, el),
  deleteItem:     (el) => deleteShopItem(el.dataset.id),
  buyFromDetail:  (el) => _cartAdd(el.dataset.id),
  tryFromDetail:  (el) => { _detailItemId = null; _syncCommerceChrome(); shopOpenAtelier(el.dataset.id || ''); },
  sellEquip:      (el) => _sellCurrentEquipForShop(el.dataset.slot),
  // Stepper quantité achat
  qtyDown:        (el) => { const inp = el.nextElementSibling; inp?.stepDown(); inp?.dispatchEvent(new Event('input')); },
  qtyUp:          (el) => { const inp = el.previousElementSibling; inp?.stepUp(); inp?.dispatchEvent(new Event('input')); },
  qtyInput:       (el) => _shBuyQtyInput(el),
  // Éditeur d'article « Établi »
  editorGoSection:(el) => _siGoSection(el.dataset.section || el.value),
  editorAppendTrait: () => addShopTraitsFromInput(document.getElementById('si-trait-new')),
  editorToggleLibrary: () => _siToggleLibrary(),
  editorFindModel: el => _siFindModel(el.value),
  editorQuick: () => _siToggleQuick(),
  editorPlayerView: () => _siTogglePlayerView(),
  editorRemoveImage: () => _siApplyCroppedImage('', 'si-img-preview-thumb', 'si-img-b64'),
  editorCopyItem: (el) => _siCopyExistingItem(el.dataset.id),
  editorApplyQuick: () => _siApplyQuick(),
  editorRarity: (el) => {
    const current = parseInt(document.getElementById('si-rarete')?.value, 10) || 0;
    const clicked = parseInt(el.dataset.value, 10) || 0;
    const value = current === clicked ? 0 : clicked;
    const hidden = document.getElementById('si-rarete'); if (hidden) hidden.value = String(value);
    document.getElementById('si-nom')?.style.setProperty('--si-rarity', value ? (el.style.getPropertyValue('--si-rarity') || 'var(--text)') : 'var(--text)');
    document.querySelectorAll('#si-rarity-row button').forEach(btn => {
      const active = value > 0 && btn === el;
      btn.classList.toggle('is-on', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    _siRefreshLive();
  },
  editorDamageStat: (el) => {
    const hidden = document.getElementById('si-degats-stats-data'); if (!hidden) return;
    let values = []; try { values = JSON.parse(hidden.value || '[]'); } catch { /* valeur illisible : liste vide */ }
    const key = el.dataset.value;
    values = values.includes(key) ? values.filter(value => value !== key) : [...values, key];
    hidden.value = JSON.stringify(values);
    el.classList.toggle('is-on', values.includes(key));
    _siRefreshLive();
  },
  editorToggleConsumable: (el) => {
    const input = document.getElementById('si-consommable'); if (!input) return;
    input.checked = !input.checked;
    el.classList.toggle('is-on', input.checked);
    el.setAttribute('aria-pressed', input.checked ? 'true' : 'false');
    _siRefreshLive();
  },
  editorStep: (el) => _siStep(el.dataset.field, el.dataset.delta),
  editorSelect: (el) => {
    const field = el.dataset.field;
    const select = document.getElementById(`si-${field}`); if (!select) return;
    select.value = el.dataset.value || '';
    el.parentElement?.querySelectorAll('button').forEach(btn => btn.classList.toggle('is-on', btn === el));
    _siRefreshLive();
  },
  editorUndoPrefill: () => {
    const prefill = _siEditorState?.prefill; if (!prefill) return;
    _siReadDraftFromDom();
    Object.assign(_siEditorState.draft, prefill.before);
    _siEditorState.prefill = null;
    _siRenderEditorPanels();
  },
  editorCancel: () => closeModalDirect(),
  refreshFields:  (el) => refreshItemFields(el.value),
  setItemTemplate:(el) => refreshTemplateFields(el.dataset.value || el.value),
  setItemCat:     (el) => refreshItemFields(el.value),
  toggleDmgProfile: (el) => { _shopToggleDmgProfile(el); _siRefreshLive(); },
  prixInput:      (el) => updatePrixVente(el.value),
  dispoInfini:    (el) => toggleDispoInfini(el),
  dispoInfiniBtn: ()   => toggleDispoInfiniBtn(),
  uploadImg:      (el) => previewUpload(el.id, el.dataset.preview, el.dataset.hidden),
  saveItem:       (el) => saveShopItem(el.dataset.id || ''),
  saveItemNew:    (el) => saveShopItem(el.dataset.id || '', { createAnother: true }),
  // Modal article : actions/sorts
  addAction:      () => addShopAction(),
  editAction:     (el) => editShopAction(parseInt(el.dataset.idx)),
  removeAction:   (el) => removeShopAction(parseInt(el.dataset.idx)),
  // Modal article : traits + degats stats + skills
  traitAdd:       () => { addShopTrait(); _siRefreshLive(); },
  traitUpdate:    (el) => { updateShopTrait(parseInt(el.dataset.idx), el.value); _siRefreshLive(); },
  traitRecycle:   (el) => { toggleShopTraitRecycling(parseInt(el.dataset.idx)); _siRefreshLive(); },
  traitRemove:    (el) => { removeShopTrait(parseInt(el.dataset.idx)); _siRefreshLive(); },
  degatsAdd:      () => { addShopDegatsStat(); _siRefreshLive(); },
  degatsUpdate:   (el) => { updateShopDegatsStat(parseInt(el.dataset.idx), el.value); _siRefreshLive(); },
  weaponTypeDefaults: (el) => { applyWeaponTypeDefaults(el); _siReadDraftFromDom(); _siRenderEditorPanels(); },
  degatsRemove:   (el) => { removeShopDegatsStat(parseInt(el.dataset.idx)); _siRefreshLive(); },
  skillAdd:       () => { addSkillBonus(); _siRefreshLive(); },
  skillValue:     (el) => { const chip = el.closest('.sh-skill-chip'); if (chip) chip.dataset.val = String(parseInt(el.value, 10) || 0); _siRefreshLive(); },
  skillRemove:    (el) => { removeSkillBonus(el.dataset.skill); _siRefreshLive(); },
  // Modal catégorie
  saveCat:        () => saveCat(),
  // Export / import
  tabSwitch:      (el) => switchShopExportTab(el.dataset.tab),
  exportSelectAll:(el) => selectAllShopExport(el.dataset.all === 'true'),
  doExport:       () => doShopExport(),
  previewImport:  (el) => previewShopImport(el),
  doImport:       () => doShopImport(),
  // No-op : juste pour empêcher la propagation au parent (équivalent stopPropagation)
  stop:           (el, ev) => ev?.stopPropagation?.(),
});

// Handler dédié à l'input de quantité de l'achat (calcul total live)
function _shBuyQtyInput(el) {
  const max = parseInt(el.max) || 1;
  const prix = parseInt(el.dataset.prix) || 0;
  const v = Math.min(Math.max(1, parseInt(el.value) || 1), max);
  el.value = v;
  const total = document.getElementById('buy-total');
  const confirmBtn = document.getElementById('buy-confirm');
  if (total) total.textContent = (v * prix) + ' or';
  if (confirmBtn) confirmBtn.textContent = `🛒 Acheter ×${v} — ${v * prix} or`;
}
