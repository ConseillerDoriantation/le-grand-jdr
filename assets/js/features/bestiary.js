// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// BESTIARY.JS â€” Le Bestiaire
// âœ“ Admin : CRUD crÃ©atures, image+crop, attaques/traits/butins dynamiques
// âœ“ Joueur : galerie + suivi personnel (PV/PM live, notes)
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
import { isTypingTarget } from '../shared/typing-target.js';
import { loadCollection, getCachedCollection, loadChars, addToCol, updateInCol, updateInAdventureCol, getCurrentAdventureId, getDocData, saveDoc, replaceDoc, batchUpdateInCol, useFullCollection } from '../data/firestore.js';
import { trySave, confirmDelete } from '../shared/crud.js';
import { unwatch, watchPageCollection, watchPageDoc } from '../shared/realtime.js';
import { openModal, closeModal, popModal, confirmModal, promptModal } from '../shared/modal.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { STATE } from '../core/state.js';
import { _ensureFeatureCss } from '../core/navigation.js';
import PAGES from './pages.js';
import { _esc, _norm, _searchIncludes, slugify, plural as fmtPlural } from '../shared/html.js';
import { consumeTargetEntity } from '../shared/entity-navigation.js';
import { loadDamageTypes } from '../shared/damage-types.js';
import { sortCharactersForDisplay, modStr } from '../shared/char-stats.js';
import { panZoomCropHTML, attachPanZoomCrop } from '../shared/image-crop.js';
import { pickImageFile } from '../shared/image-upload.js';
import { openImageLightbox } from '../shared/image-lightbox.js';
import { openShopPicker, getRareteColor } from '../shared/shop-picker.js';
import { drawCreatureLoot } from '../shared/loot-draw.js';
import { bindScopedActions } from '../shared/scoped-actions.js';
import { registerActions } from '../core/actions.js';
import { makeSortable } from '../shared/sortable-helper.js';
import { spellActionCardHtml } from '../shared/spell-action-card.js';
import { DAMAGE_RELATIONS } from '../shared/damage-profile.js';
import { FORMS, HIT_REL, DMG_REL, ETAT_REL, PROFILS, ON, HIT_FX, USAGE, RIDER_TPL, CR_STATS, hitFx, odds, fmtP, parseDice, testAttack, makeCreatureText,
  WHEN, fxAllowed, traitTag, pvThreshold, TRAIT_TPL, whenDef, tfxDef, beastAttackRiderWarnings, ARMES_TPL } from '../shared/creature-rules.js';
import { loadConditionLibrary } from '../shared/conditions.js';
import { calcCriticalEffectTotal } from '../shared/character-rules.js';
import { lsJson } from '../shared/local-storage.js';
import { naturalWeaponDamageFormula } from '../shared/bestiary-combat.js';
import { BST_STAT_FIELD, carnetCertaintyKey, carnetHasValue, carnetIsCertain, carnetProgress, carnetRelGuess, carnetSlotValue } from '../shared/bestiary-carnet.js';
import { openCatalogAdmin } from '../shared/catalog-admin.js';
import { catalogAutoPlural, catalogReplacementFor } from '../shared/catalog-admin-utils.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';
import { jsonClone } from '../shared/clone.js';

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// DÃ‰LÃ‰GATION D'Ã‰VÃ‰NEMENTS â€” remplace les onclick/oninput/onchange inline
// Pattern : <button type="button" data-bst-action="open" data-id="â€¦">â€¦</button>
// + bstHandlers.open = (el) => _bstOpen(el.dataset.id)
// Un seul listener par type d'Ã©vÃ©nement, idempotent, scope module.
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
const bstHandlers = {};
bindScopedActions('bst', bstHandlers);

// â”€â”€ Ã‰tat local â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
let _bstCropper = null;
const STORE = {
  creatures:     [],      // liste des crÃ©atures du bestiaire actif
  tracker:       {},      // { [creatureId]: { pvActuel, pmActuel, notes, deductions } }
  damageTypes:   null,    // types de dÃ©gÃ¢ts (chargÃ©s au premier affichage)
  searchVal:     '',
  filterType:    '',      // filtre par type de crÃ©ature
  filterRang:    '',      // filtre par rang (classique, elite, boss)
  filterPrep:    '',      // filtre de preparation MJ (pret, incomplet, cache, etc.)
  activeId:      null,    // crÃ©ature ouverte dans le panneau
  bestiaireId:   'main',  // id du bestiaire actif
  currentCol:    'bestiary',
  bestiaireList: [{ id: 'main', label: 'Bestiaire principal' }],
  viewAsUid:     null,    // admin : voir le bestiaire d'un joueur
  role:          'mj',    // admin : 'mj' | 'player' (aperçu fiche à trous)
  scope: '',
  playersList:   [],      // [{ uid, pseudo }] peuplÃ© cÃ´tÃ© admin
};


let _bstSortable = null;
let _bstDragBlockClick = false;
let _bstClickGuardInstalled = false;
let _bstReordering = false;
let _pendingTargetBeastId = null;
let _pendingRouteBeastId = null;
let _bstTrackerLoaded = false;   // carnet lu au moins une fois (cf. _saveTracker)
let _bstTrackerRequest = 0;
let _bstVisit = 0;
let _bstBulkMode = false;
const _bstBulkSelected = new Set();

function _bstRouteId() {
  return String(getRouteSub('bestiaire') || '').split('/')[0] || '';
}

function _bstSyncRoute({ replace = false } = {}) {
  setRouteSub('bestiaire', STORE.activeId || '', { replace });
}

// ── Refonte fiche MJ (v2) — état local des sections éditables ─────────────────
let _bstDmgEdit  = false;         // Défenses : mode édition (segments) vs lecture
const _bstArmeOpen = new Set();   // ids d'armes dépliées (tiroir « régler le détail »)
let _bstRiderMenuAid = null;      // arme dont le menu « + effet à l'impact » est ouvert
const _bstTest = {};              // dernier jet d'essai ⚄ par arme (id → résultat testAttack)
let _bstDrawResult = null;        // dernier tirage d'essai du butin { id, txt }
let _bstTraitEd = null;           // éditeur ouvert d'un trait : { cid, ti, k:'when'|'fx', fi }
let _bstTraitMenuCid = null;      // créature dont le menu « + Ajouter » un trait est ouvert
// Tiroir d'édition (v6) : clic sur une ligne d'arme/capacité → éditeur plein panneau.
// { cid, kind:'arme', id } ou { cid, kind:'trait', ti }. null = vue fiche (4 sections).
let _bstDrawer = null;

// Re-render du panneau actif en préservant le scroll du corps (clics structurels :
// segments, profils, ajout/suppression d'arme, pastille de chance, tirage…).
function _bstResyncPanel() {
  const top = document.querySelector('.bst-pn-b')?.scrollTop || 0;
  _syncActivePanel();
  const b = document.querySelector('.bst-pn-b');
  if (b) b.scrollTop = top;
}

// Vue "MJ" effective : admin ET pas en train de consulter un joueur.
// Quand l'admin bascule sur un joueur, on rend exactement comme cÃ´tÃ© joueur
// pour pouvoir voir/modifier ses estimations.
// Vue joueur d'un AUTRE joueur (bannière + cible de sauvegarde) : admin en rôle
// joueur ayant sélectionné le carnet d'un tiers.
function _isViewingPlayer() {
  return STATE.isAdmin && STORE.role === 'player' && STORE.viewAsUid && STORE.viewAsUid !== STATE.user?.uid;
}
// Vue MJ effective = admin ET rôle 'mj'. Sinon (non-admin, ou admin en aperçu
// joueur) on rend la fiche à trous.
function _isAdminView() {
  return STATE.isAdmin && STORE.role !== 'player';
}

// L'ordre manuel ne concerne que le recueil principal complet. Désactiver le
// drag pendant une recherche/filtration évite d'enregistrer un ordre partiel
// difficile à comprendre (et de déplacer involontairement les fiches masquées).
function _canReorderBestiary() {
  return _isAdminView()
    && !_bstBulkMode
    && STORE.bestiaireId === 'main'
    && STORE.currentCol === 'bestiary'
    && !STORE.searchVal
    && !STORE.filterType
    && !STORE.filterRang
    && !STORE.filterPrep;
}

function _bstOrderValue(c) {
  const n = Number(c?.ordre);
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
}

function _bstCompareCreatures(a, b) {
  const oa = _bstOrderValue(a);
  const ob = _bstOrderValue(b);
  if (oa !== ob) return oa - ob;
  return (a.nom || '').localeCompare(b.nom || '', 'fr', { sensitivity: 'base' });
}

function _bstNextOrderIndex() {
  const orders = STORE.creatures
    .map(c => Number(c?.ordre))
    .filter(Number.isFinite);
  return orders.length ? Math.max(...orders) + 1 : STORE.creatures.length;
}

const DEFAULT_BESTIARY_RANKS = [
  { id:'classique', label:'Classique', plural:'Classiques', color:'#94a3b8', glow:'rgba(148,163,184,0.18)', border:'rgba(148,163,184,0.40)', bg:'rgba(148,163,184,0.10)', enabled:true },
  { id:'elite',     label:'Elite',     plural:'Elites',     color:'#e8b84b', glow:'rgba(232,184,75,0.22)',  border:'rgba(232,184,75,0.40)',  bg:'rgba(232,184,75,0.12)',  enabled:true },
  { id:'boss',      label:'Boss',      plural:'Boss',       color:'#ff5a7e', glow:'rgba(255,90,126,0.24)',  border:'rgba(255,90,126,0.40)',  bg:'rgba(255,90,126,0.12)',  enabled:true },
];
const BESTIARY_RANK_PALETTE = ['#94a3b8', '#e8b84b', '#ff5a7e', '#4f8cff', '#22c38e', '#b47fff', '#f97316', '#f8fafc'];
let BESTIARY_RANKS = DEFAULT_BESTIARY_RANKS.map(r => ({ ...r }));
let RANG_STYLE = Object.fromEntries(BESTIARY_RANKS.map(r => [r.id, r]));

function _rankId(value = '') {
  return slugify(value || '', '_') || `rang_${Date.now()}`;
}

function _normalizeBestiaryRank(raw = {}, index = 0) {
  const base = DEFAULT_BESTIARY_RANKS[index] || DEFAULT_BESTIARY_RANKS[0];
  const label = String(raw.label || raw.nom || base.label || 'Rang').trim();
  const color = String(raw.color || base.color || '#94a3b8').trim();
  return {
    id: _rankId(raw.id || label),
    label,
    plural: String(raw.plural || raw.labelPlural || catalogAutoPlural(label)).trim(),
    color,
    glow: raw.glow || `${color}2e`,
    border: raw.border || `${color}66`,
    bg: raw.bg || `${color}1a`,
    enabled: raw.enabled !== false,
  };
}

function _setBestiaryRanks(ranks = DEFAULT_BESTIARY_RANKS) {
  const normalized = (Array.isArray(ranks) && ranks.length ? ranks : DEFAULT_BESTIARY_RANKS)
    .map(_normalizeBestiaryRank)
    .filter(r => r.enabled !== false);
  BESTIARY_RANKS = normalized.length ? normalized : DEFAULT_BESTIARY_RANKS.map(r => ({ ...r }));
  RANG_STYLE = Object.fromEntries(BESTIARY_RANKS.map(r => [r.id, r]));
  if (STORE.filterRang && !RANG_STYLE[STORE.filterRang]) STORE.filterRang = '';
}

function _defaultRankId() {
  return BESTIARY_RANKS[0]?.id || DEFAULT_BESTIARY_RANKS[0].id;
}

function _rankStyle(id) {
  return RANG_STYLE[id] || RANG_STYLE[_defaultRankId()] || DEFAULT_BESTIARY_RANKS[0];
}

async function _loadBestiaryRanks() {
  const doc = await getDocData('bestiary_meta', 'ranks').catch(() => null);
  _setBestiaryRanks(Array.isArray(doc?.ranks) && doc.ranks.length ? doc.ranks : DEFAULT_BESTIARY_RANKS);
  return BESTIARY_RANKS;
}

async function _saveBestiaryRanks(ranks) {
  const normalized = (ranks || []).map(_normalizeBestiaryRank).filter(r => r.enabled !== false);
  await saveDoc('bestiary_meta', 'ranks', { ranks: normalized });
  _setBestiaryRanks(normalized);
  return BESTIARY_RANKS;
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// ARMES NATURELLES + ACTIONS â€” mÃ©tadonnÃ©es partagÃ©es avec la modal de sorts.
// Les actions de crÃ©ature utilisent EXACTEMENT le mÃªme schÃ©ma que les sorts de
// personnage et les actions d'objet (boutique). On dÃ©lÃ¨gue Ã  `editItemSpell`.
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

const _BST_STAT_OPTIONS = [
  { key:'none',         short:'-',   label:'Aucun' },
  { key:'force',        short:'For', label:'Force' },
  { key:'dexterite',    short:'Dex', label:'Dexterite' },
  { key:'intelligence', short:'Int', label:'Intelligence' },
  { key:'sagesse',      short:'Sag', label:'Sagesse' },
  { key:'constitution', short:'Con', label:'Constitution' },
  { key:'charisme',     short:'Cha', label:'Charisme' },
];

function _bstUuid() { return 'a_' + Math.random().toString(36).slice(2, 9); }

// Les lignes de butin conservent déjà nom et image. Le sélecteur partagé
// est le seul à charger la boutique, à la demande du MJ.
function _bstRefreshButinSelects(cid) {
  const host = document.getElementById(`bst-p-butins-${cid}`);
  if (!host) return;
  const c = STORE.creatures.find(x => x.id === cid);
  const butins = Array.isArray(c?.butins) ? c.butins : [];
  host.innerHTML = butins.map((b, i) => _bstLootRow(b, cid, i)).join('');
  _bstSyncLootInfo(c);
}

function _bstLootSummary(c) {
  const hasGold = String(c.or || '').trim() ? 1 : 0;
  const items = c.butins || [];
  const sure = items.filter(b => String(b.chance || '100%').trim() === '100%').length + hasGold;
  return fmtPlural(items.length + hasGold, 'ligne') + (sure ? ` · ${fmtPlural(sure, 'garantie')}` : '');
}

function _bstSyncLootInfo(c) {
  if (!c || STORE.activeId !== c.id) return;
  const loot = document.getElementById('s-loot');
  if (!loot) return;
  const count = loot.querySelector('[data-bst-loot-count]');
  if (count) count.textContent = _bstLootSummary(c);
  const empty = loot.querySelector('[data-bst-no-loot]');
  if (empty) empty.hidden = !!c.butins?.length;
  const gold = loot.querySelector('.bst-lrow.or .bst-lch');
  if (gold) {
    gold.classList.toggle('on', !!c.or);
    gold.textContent = c.or ? 'toujours' : '—';
  }
}

/** Convertit une crÃ©ature en "char-like" object utilisable par la modal de sort.
 *  L'arme naturelle choisie est placÃ©e sur l'emplacement "Main principale". */
function _bstCreatureToChar(c, armeId) {
  const armes = Array.isArray(c?.armesNaturelles) ? c.armesNaturelles : [];
  const arme  = armes.find(a => a.id === armeId) || armes[0] || null;
  const stats = {
    force:        parseInt(c?.force)        || 10,
    dexterite:    parseInt(c?.dexterite)    || 10,
    intelligence: parseInt(c?.intelligence) || 10,
    sagesse:      parseInt(c?.sagesse)      || 10,
    constitution: parseInt(c?.constitution) || 10,
    charisme:     parseInt(c?.charisme)     || 10,
  };
  const equipement = {};
  if (arme) {
    equipement['Main principale'] = {
      nom:         arme.nom || 'Arme naturelle',
      degats:      naturalWeaponDamageFormula(arme),
      degatsStat:  arme.degatsStat  || 'force',
      degatsStats: [arme.degatsStat || 'force'],
      toucherStat: arme.toucherStat || arme.degatsStat || 'force',
      statAttaque: arme.toucherStat || arme.degatsStat || 'force',
      toucherFlat: parseInt(arme.toucherFlat) || 0,
      portee:      arme.portee || '',
      typeArme:    'CaC',
      format:      'Arme naturelle',
      sousType:    arme.nom || '',
      traits:      [],
    };
  }
  return {
    id:        c?.id || '',
    nom:       c?.nom || 'Creature',
    photoURL:  c?.imageUrl || '',
    stats,
    statsBonus: {},
    equipement,
    deck_sorts: Array.isArray(c?.actions) ? c.actions : [],
  };
}

// Cache local des actions de la crÃ©ature en cours d'Ã©dition (admin)
let _bstActionsCache = [];
let _bstActionsCreatureId = null;
let _bstActionsArmeIdCtx  = null; // arme naturelle utilisÃ©e pour le calcul

function _bstActionsCacheLoad(creatureId, actions) {
  _bstActionsCreatureId = creatureId || null;
  _bstActionsCache = Array.isArray(actions) ? actions.map(a => ({ ...a })) : [];
}

async function _bstEnsureSpellsModule() {
  // L'Ã©diteur de sorts est stylÃ© par characters.css (+ shop.css pour le sous-modal
  // matrices) â€” chargÃ©s en lazy uniquement sur la page Perso. Ouvert depuis le
  // bestiaire sans y Ãªtre passÃ© â†’ CSS absente = modale non stylÃ©e. On la charge ici.
  const [mod] = await Promise.all([
    import('./characters/spells.js'),
    _ensureFeatureCss('characters'),
  ]);
  return mod;
}

async function _bstActionsPersist() {
  if (!_bstActionsCreatureId) return;
  const creatureId = _bstActionsCreatureId;
  const patch = { actions: _bstActionsCache.map(a => ({ ...a })), attaques: [] };
  const c = STORE.creatures.find(x => x.id === _bstActionsCreatureId);
  if (c) Object.assign(c, patch);
  // Recale la signature de rendu : sans ça, l'écho Firestore de cette écriture
  // rerendait tout le panneau (scroll remis à zéro → la fiche d'identité « remonte »).
  _bstRenderSig = _bstSig();
  _bstRefreshStatus();
  const count = document.querySelector(`[data-bst-count="${_bstActionsCreatureId}-actions"]`);
  if (count) count.textContent = _bstActionsCache.length;

  // Une action est un enregistrement explicite depuis une modale : elle doit être
  // disponible immédiatement dans le VTT. Le debounce des champs inline créait
  // une course : le VTT pouvait recharger l'ancienne formule avant l'écriture,
  // puis la conserver jusqu'à la prochaine ouverture de la table.
  document.dispatchEvent(new CustomEvent('bestiary:creature-updated', {
    detail: { id: creatureId, patch },
  }));
  await updateInCol(STORE.currentCol || 'bestiary', creatureId, patch);
  // Si le module VTT a été chargé pendant l'écriture, ce second signal lui donne
  // aussi la valeur confirmée sans ajouter de listener Firestore permanent.
  document.dispatchEvent(new CustomEvent('bestiary:creature-updated', {
    detail: { id: creatureId, patch },
  }));
}

function _bstRefreshActionsHost() {
  if (!_bstActionsCreatureId) return;
  const host = document.getElementById(`bst-p-actions-${_bstActionsCreatureId}`);
  if (host) host.innerHTML = _bstRenderActionsList();
}

function _bstRenderActionCard(act, idx) {
  return spellActionCardHtml(act, idx, {
    className: 'bst-action-card',
    actionAttr: 'data-bst-action',
  });
}

function _bstRenderActionsList() {
  if (!_bstActionsCache.length) {
    return '<div class="bst-blind">Aucune action spéciale.</div>';
  }
  return _bstActionsCache.map((a,i) => _bstRenderActionCard(a,i)).join('');
}

async function _bstAddAction() {
  const mod = await _bstEnsureSpellsModule();
  if (typeof mod.addItemSpell !== 'function') { showNotif('Module sorts indisponible', 'error'); return; }
  const c = STORE.creatures.find(x => x.id === _bstActionsCreatureId);
  if (!c) return;
  const charForCalc = _bstCreatureToChar(c, _bstActionsArmeIdCtx);
  const fakeItem = { actions: _bstActionsCache, nom: c.nom || 'Creature' };
  mod.addItemSpell(fakeItem, async (updatedItem) => {
    _bstActionsCache = Array.isArray(updatedItem?.actions) ? updatedItem.actions.map(a => ({...a})) : [];
    await _bstActionsPersist();
    _bstRefreshActionsHost();
  }, charForCalc);
}

async function _bstEditAction(idx) {
  const mod = await _bstEnsureSpellsModule();
  if (typeof mod.editItemSpell !== 'function') { showNotif('Module sorts indisponible', 'error'); return; }
  const c = STORE.creatures.find(x => x.id === _bstActionsCreatureId);
  if (!c) return;
  const charForCalc = _bstCreatureToChar(c, _bstActionsArmeIdCtx);
  const fakeItem = { actions: _bstActionsCache, nom: c.nom || 'Creature' };
  mod.editItemSpell(fakeItem, idx, async (updatedItem) => {
    _bstActionsCache = Array.isArray(updatedItem?.actions) ? updatedItem.actions.map(a => ({...a})) : [];
    await _bstActionsPersist();
    _bstRefreshActionsHost();
  }, charForCalc);
}

async function _bstRemoveAction(idx) {
  if (!Number.isFinite(idx) || !_bstActionsCache[idx]) return;
  if (!await confirmModal('Supprimer cette action ?', { title: 'Action', confirmLabel: 'Supprimer' })) return;
  _bstActionsCache.splice(idx, 1);
  await _bstActionsPersist();
  _bstRefreshActionsHost();
}

// â”€â”€ Armes naturelles : Ã©dition inline â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Modificateur de caractéristique d'une créature (règle D&D classique, comme la fiche).
function _bstMod(c, statKey) {
  if (!statKey || statKey === 'none') return 0;
  const v = parseInt(c?.[statKey]);
  return Number.isFinite(v) ? Math.floor((v - 10) / 2) : 0;
}
const _bstSgn = (n) => (n > 0 ? `+${n}` : String(n));
const _bstUsageTxt = (u) => (!u || u.k === 'volonte') ? '' : u.k === 'recharge' ? `recharge ${u.v || 5}–6` : `${u.v || 1}× par combat`;
// Ce que le VTT jettera réellement pour cette arme (mod de carac + bonus fixe).
function _bstResolveArme(c, a) {
  const dStat = a.degatsStat || 'force', tStat = a.toucherStat || dStat;
  const dMod = _bstMod(c, dStat);
  const bonus = dMod + (parseInt(a.degatsFlat) || 0);
  const hit = a.toucherAuto ? null : _bstMod(c, tStat) + (parseInt(a.toucherFlat) || 0);
  const dice = a.degats || '—';
  const statLbl = (_BST_STAT_OPTIONS.find(s => s.key === dStat) || {}).short || '';
  return {
    hit, bonus,
    dmg: bonus ? `${dice}${_bstSgn(bonus)}` : dice,
    parts: [dice, dMod ? `${_bstSgn(dMod)} (${statLbl})` : '', (parseInt(a.degatsFlat) || 0) ? _bstSgn(parseInt(a.degatsFlat)) : ''].filter(Boolean).join(' '),
  };
}
// Ligne « résolue » lisible comme le jet : +3 au toucher · 2d8+4 Poison · contact.
function _bstArmeLine(c, a) {
  const r = _bstResolveArme(c, a);
  const typeLbl = (STORE.damageTypes || []).find(t => t.id === a.damageTypeId)?.label || a.damageTypeId || '';
  return `<span class="bst-arme-hit">${a.toucherAuto ? 'touche auto' : `${_bstSgn(r.hit)} au toucher`}</span>
    <span class="bst-arme-dmgv">Dégâts : ${_esc(r.dmg)} ${_esc(typeLbl)}</span>
    <span class="bst-arme-rng">Portée : ${_esc(a.portee || 'contact')}</span>${a.format === 'magique' ? '<span class="bst-arme-mag">magique</span>' : ''}
    ${a.usage && a.usage.k !== 'volonte' ? `<span class="bst-arme-use">${_esc(_bstUsageTxt(a.usage))}</span>` : ''}
    ${a.info ? `<span class="bst-arme-inf">▸ ${_esc(a.info)}</span>` : ''}`;
}

// Ligne compacte (v6) : nom + ligne résolue + résumé des effets → ouvre le tiroir.
function _bstArmeLineRow(c, a) {
  const T = _bstTxtOf();
  const fx = (a.effets || []).map(x => `<span class="bst-eln-fx">↳ ${_esc(T.riderWhen(x))} : ${_esc(T.riderWhat(x))}${x.js?.stat && hitFx(x.k).save ? ` · ${_esc(T.jsTxt(x.js))}` : ''}</span>`).join('');
  return `<button type="button" class="bst-eln" data-bst-action="openArme" data-id="${c.id}" data-aid="${a.id}">
    <span class="bst-eln-t"><b>${_esc(a.nom || 'Sans nom')}</b> <span class="bst-eln-line">${_bstArmeLine(c, a)}</span></span>${fx}
    <i class="bst-eln-chev">›</i></button>`;
}
// Ligne compacte d'une capacité/trait → ouvre le tiroir.
function _bstTraitLineRow(c, t, ti) {
  const T = _bstTxtOf(), tag = traitTag(t), fx = t.fx || [];
  const body = fx.length
    ? _esc(`${T.whenTxt(t.quand || { k: 'toujours' })} → ${fx.map(f => T.tfxTxt(f)).join(' · ')}`)
    : `<i>${_esc(_bstTraitDesc(t) || 'texte seul')}</i>`;
  return `<button type="button" class="bst-eln" data-bst-action="openTrait" data-id="${c.id}" data-ti="${ti}">
    <span class="bst-eln-t"><b>${_esc(t.nom || 'Sans nom')}</b> ${body}${t.usages ? ` · ${t.usages}×/combat` : ''} <span class="bst-ttag ${tag}">${_BST_TRAIT_TAG[tag][0]}</span></span>
    <i class="bst-eln-chev">›</i></button>`;
}

// ── Attaques v3 : cible type + effets à l'impact (probabilités via creature-rules) ──
// Cible type (CA / bonus JS) : référence des % et des jets d'essai, persistée.
const _bstTgt = () => { const t = lsJson.get('bst_tgt', {}) || {}; return { ca: Number.isFinite(+t.ca) ? +t.ca : 13, js: Number.isFinite(+t.js) ? +t.js : 0 }; };
const _bstSetTgt = (patch) => lsJson.set('bst_tgt', { ..._bstTgt(), ...patch });
const _bstTxtOf = () => makeCreatureText({ damageTypes: STORE.damageTypes || [], conditions: STORE.conditions || [] });

// Contexte d'une attaque pour le module (odds/testAttack). `mods` = couche de traits
// (avantage/désavantage/crit/dés en plus) — vide tant que A3 n'est pas branché.
function _bstAtkCtx(c, a, mods = {}) {
  const r = _bstResolveArme(c, a);
  const tgt = _bstTgt();
  return {
    auto: !!a.toucherAuto, bonus: r.hit || 0, ca: tgt.ca, jsMod: tgt.js,
    mode: mods.mode || '', critMin: mods.critMin || 20,
    sizes: parseDice(a.degats).dice, dice: a.degats || '', flat: r.bonus || 0,
    extra: mods.extra || [], riders: a.effets || [],
  };
}
const _bstRiderBad = (r, o) => (r.quand === 'double' && o.sizes.length < 2) || ((r.quand === 'critique' || r.quand === 'marge') && o.auto);

// Éditeur d'un effet : Quand → Alors (+params) → Résiste (JS). Selects = change
// (structure), nombres/dés = input (patch des % seuls, focus préservé).
function _bstRiderEditor(c, a, r, j) {
  const d = hitFx(r.k), base = `data-id="${c.id}" data-aid="${a.id}" data-j="${j}"`;
  const sel = (f, opts, v) => `<select class="bst-ae-tok" data-bst-action="saveRider" data-bst-on="change" data-rf="${f}" ${base}>${opts.map(([k, l]) => `<option value="${k}"${String(k) === String(v ?? '') ? ' selected' : ''}>${_esc(l)}</option>`).join('')}</select>`;
  const num = (f, v) => `<input type="number" class="bst-ae-tok" value="${_esc(v ?? '')}" data-bst-action="saveRider" data-bst-on="input" data-rf="${f}" ${base}>`;
  const dice = (f, v, ph) => `<input class="bst-ae-tok dice" value="${_esc(v ?? '')}" placeholder="${ph}" data-bst-action="saveRider" data-bst-on="input" data-rf="${f}" ${base}>`;
  const types = () => (STORE.damageTypes || []).map(t => [t.id, t.label]);
  const what = {
    etat:   () => `${sel('etat', (STORE.conditions || []).map(x => [x.id, `${x.icon || ''} ${x.label}`]), r.etat)}${num('duree', r.duree)}<span>tour(s)</span>`,
    dot:    () => `${dice('f', r.f, '1d4')}${sel('type', types(), r.type)}<span>/ tour ×</span>${num('duree', r.duree)}<span>tours</span>`,
    bonus:  () => `<span>+</span>${dice('f', r.f, '1d6')}${sel('type', types(), r.type)}`,
    pousse: () => `${num('cases', r.cases)}<span>case(s)</span>`,
    attire: () => `${num('cases', r.cases)}<span>case(s)</span>`,
    drain:  () => `${num('pct', r.pct)}<span>% des dégâts la soignent</span>`,
  }[r.k]?.() || '';
  const on = !!r.js?.stat;
  const jsLine = d.save ? `<div class="bst-ae-s"><label class="bst-ae-ck"><input type="checkbox" data-bst-action="riderJs" data-bst-on="change" ${base}${on ? ' checked' : ''}>JS</label>${on
    ? `${sel('js.stat', CR_STATS.map(([k, l]) => [k, l]), r.js.stat)}<span>DD</span>${num('js.dd', r.js.dd)}${d.half ? sel('js.ok', [['annule', 'réussi : annule'], ['moitie', 'réussi : moitié']], r.js.ok) : '<span class="bst-ae-mut">réussi : annule</span>'}`
    : '<span class="bst-ae-mut">aucun jet : l’effet s’applique</span>'}</div>` : '';
  return `<div class="bst-ae-fx">
    <div class="bst-ae-s">${sel('quand', ON.map(x => [x.k, x.lbl]), r.quand)}${r.quand === 'marge' ? `${num('marge', r.marge)}<span>ou +</span>` : ''}</div>
    <div class="bst-ae-s"><span class="bst-ae-eq">→</span>${sel('k', HIT_FX.map(x => [x.k, x.lbl]), r.k)}${what}</div>
    ${jsLine}
    <div class="bst-ae-odds" data-rodds="${a.id}:${j}">${_bstRiderOddsShort(c, a, r)}</div>
    <button type="button" class="bst-ae-x" data-bst-action="rmRider" ${base} title="Retirer cet effet" aria-label="Retirer cet effet">×</button>
  </div>`;
}
// Probabilité courte affichée sous un effet : « ≈ 3,4 % des attaques ».
function _bstRiderOddsShort(c, a, r) {
  const o = _bstAtkCtx(c, a), bad = _bstRiderBad(r, o), od = odds(r, o);
  return bad ? `<span class="bst-ae-bad">impossible avec ces dés / cette attaque</span>` : `≈ <b>${fmtP(od.p)}</b> des attaques`;
}
// Carte d'attaque à deux états : ligne résolue toujours visible, réglages repliés.
// Tous les champs restent dans le DOM (le tiroir est masqué par CSS) → _bstSaveArmes
// scrape l'ensemble et ne perd rien quand la carte est repliée.
function _bstRenderArmeRow(a = {}, cid, idx) {
  const c = STORE.creatures.find(x => x.id === cid) || {};
  const r = _bstResolveArme(c, a);
  const u = a.usage || { k: 'volonte' };
  const tgt = _bstTgt();
  const inA = `data-bst-action="saveArmes" data-bst-on="input" data-id="${cid}"`;
  const chA = `data-bst-action="saveArmes" data-bst-on="change" data-id="${cid}"`;
  const statSel = (f, v, withNone) => `<select class="bst-ae-tok" data-f="${f}" ${chA}>${(withNone ? [['none', '—']] : []).concat(_BST_STAT_OPTIONS.map(s => [s.key, s.short])).map(([k, l]) =>
    `<option value="${k}"${k === (v || (withNone ? 'none' : 'force')) ? ' selected' : ''}>${_esc(l)}</option>`).join('')}</select>`;
  const typeSel = `<select class="bst-ae-tok" data-f="damageTypeId" ${chA}>${(STORE.damageTypes || []).map(t =>
    `<option value="${t.id}"${(a.damageTypeId || 'physique') === t.id ? ' selected' : ''}>${_esc(t.label)}</option>`).join('')}</select>`;
  const seg = (action, opts, cur) => `<div class="bst-ae-seg">${opts.map(([k, l]) =>
    `<button type="button" class="${cur === k ? 'on' : ''}" data-bst-action="${action}" data-id="${cid}" data-aid="${a.id}" data-v="${k}">${_esc(l)}</button>`).join('')}</div>`;
  const usageV = u.k === 'recharge'
    ? `<input type="number" class="bst-ae-tok" value="${u.v ?? 5}" data-bst-action="usageV" data-bst-on="input" data-id="${cid}" data-aid="${a.id}"><span class="bst-ae-mut">–6 au d6</span>`
    : u.k === 'combat'
      ? `<input type="number" class="bst-ae-tok" value="${u.v ?? 1}" data-bst-action="usageV" data-bst-on="input" data-id="${cid}" data-aid="${a.id}"><span class="bst-ae-mut">×/combat</span>` : '';
  return `<div class="bst-arme-card open" data-arme-id="${a.id || ''}">
    <input type="hidden" data-f="format" value="${_esc(a.format || 'physique')}">
    <input class="bst-ae-name" data-f="nom" value="${_esc(a.nom || '')}" placeholder="Nom de l’attaque" ${inA}>
    <div class="bst-ae-form">
      <span class="bst-ae-l">Toucher</span>
      <div class="bst-ae-s">${a.toucherAuto
        ? '<span class="bst-ae-mut">automatique</span>'
        : `${statSel('toucherStat', a.toucherStat || a.degatsStat)}<span>+</span><input type="number" class="bst-ae-tok" data-f="toucherFlat" value="${a.toucherFlat ?? ''}" placeholder="0" ${inA}><span class="bst-ae-eq">=</span><b class="bst-ae-res" data-ae-hit>${_bstSgn(r.hit || 0)}</b>`}
        <label class="bst-ae-ck"><input type="checkbox" data-bst-action="armeAuto" data-bst-on="change" data-id="${cid}" data-aid="${a.id}" data-f="toucherAuto"${a.toucherAuto ? ' checked' : ''}>sans jet</label></div>
      <span class="bst-ae-l">Dégâts</span>
      <div class="bst-ae-s"><input class="bst-ae-tok dice" data-f="degats" value="${_esc(a.degats || '')}" placeholder="1d6" ${inA}><span>+</span>${statSel('degatsStat', a.degatsStat, true)}<span>+</span><input type="number" class="bst-ae-tok" data-f="degatsFlat" value="${a.degatsFlat ?? ''}" placeholder="0" ${inA}>${typeSel}<span class="bst-ae-eq">=</span><b class="bst-ae-res" data-ae-dmg>${_esc(r.dmg || '—')}</b></div>
      <span class="bst-ae-l">Portée</span>
      <div class="bst-ae-s"><input class="bst-ae-tok wide" data-f="portee" value="${_esc(a.portee || '')}" placeholder="contact, 9 m…" ${inA}>${seg('armeFmt', [['physique', 'Physique'], ['magique', 'Magique']], a.format || 'physique')}</div>
      <span class="bst-ae-l">Usage</span>
      <div class="bst-ae-s">${seg('usageSet', [['volonte', 'À volonté'], ['recharge', 'Recharge'], ['combat', 'Par combat']], u.k)}${usageV}</div>
    </div>
    <div class="bst-ae-blk">
      <div class="bst-ae-bh"><b>Effets sur la cible</b><small>quand ce coup porte</small></div>
      ${(a.effets || []).map((rr, j) => _bstRiderEditor(c, a, rr, j)).join('')}
      ${_bstRiderMenuAid === a.id ? _bstRiderMenuHtml(c, a) : `<div class="bst-ae-addrow"><button type="button" class="bst-ae-add" data-bst-action="addRider" data-i="-1" data-id="${cid}" data-aid="${a.id}">＋ Ajouter un effet</button><button type="button" class="bst-ae-fb bst-ae-tpllink" data-bst-action="riderMenu" data-aid="${a.id}" title="Partir d'un modèle">✨ modèles</button></div>`}
      ${(a.effets || []).length ? `<div class="bst-ae-s bst-ae-tgt"><span>% contre CA</span><input type="number" class="bst-ae-tok" data-bst-action="tgtSet" data-bst-on="change" data-k="ca" value="${tgt.ca}"><span>· JS</span><input type="number" class="bst-ae-tok" data-bst-action="tgtSet" data-bst-on="change" data-k="js" value="${tgt.js}"></div>` : ''}
    </div>
    <label class="bst-ae-field"><span class="bst-ae-l">Note MJ</span><textarea class="bst-ae-note" data-f="info" rows="2" placeholder="Précision libre, non automatisée." ${inA}>${_esc(a.info || '')}</textarea></label>
    <div class="bst-ae-test"><button type="button" class="bst-ae-fb" data-bst-action="armeTest" data-id="${cid}" data-aid="${a.id}">⚄ Jet d’essai</button>${_bstTest[a.id] ? `<span class="bst-ae-testres">${_bstTestLine(_bstTest[a.id])}</span>` : '<span class="bst-ae-mut">simule une attaque sur une cible type</span>'}</div>
  </div>`;
}

// Ajoute une attaque vide (hérite portée/format/type de la dernière), l'ouvre.
function _bstAddArme(cid) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const armes = Array.isArray(c.armesNaturelles) ? [...c.armesNaturelles] : [];
  const last = armes[armes.length - 1];
  const a = { id: _bstUuid(), nom: '', degats: '1d6', degatsStat: 'force', degatsFlat: 0, toucherStat: 'force', toucherFlat: 0, toucherAuto: false,
    portee: last?.portee || 'contact', format: last?.format || 'physique', damageTypeId: last?.damageTypeId || 'physique', info: '' };
  armes.push(a); c.armesNaturelles = armes; _bstArmeOpen.add(a.id);
  _bstDrawer = { cid, kind: 'arme', id: a.id };
  _bstQueueSave(cid, { armesNaturelles: armes });
  _bstResyncPanel();
}
// Crée une arme naturelle depuis un gabarit (ARMES_TPL) : jouable en un clic.
function _bstAddArmeFromTpl(cid, i) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const tpl = ARMES_TPL[i]; if (!tpl) return;
  const armes = Array.isArray(c.armesNaturelles) ? [...c.armesNaturelles] : [];
  const a = { degatsFlat: 0, toucherFlat: 0, toucherAuto: false, info: '', ...jsonClone(tpl.a), id: _bstUuid() };
  a.toucherStat = a.toucherStat || a.degatsStat || 'force';
  // Replie le type de dégâts sur un type existant de la base si le gabarit en cite un absent.
  const types = STORE.damageTypes || [];
  if (!types.some(t => t.id === a.damageTypeId)) a.damageTypeId = types[0]?.id || 'physique';
  armes.push(a); c.armesNaturelles = armes; _bstArmeOpen.add(a.id);
  _bstDrawer = { cid, kind: 'arme', id: a.id };
  _bstQueueSave(cid, { armesNaturelles: armes });
  _bstResyncPanel();
}
function _bstDupArme(cid, aid) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const src = (c.armesNaturelles || []).find(a => a.id === aid); if (!src) return;
  const cp = { ...jsonClone(src), id: _bstUuid(), nom: `${src.nom || 'Attaque'} (bis)` };
  const arr = [...c.armesNaturelles]; arr.splice(arr.indexOf(src) + 1, 0, cp);
  c.armesNaturelles = arr; _bstArmeOpen.add(cp.id);
  _bstDrawer = { cid, kind: 'arme', id: cp.id };
  _bstQueueSave(cid, { armesNaturelles: arr });
  _bstResyncPanel();
}
// Déplier / replier une carte SANS re-render (préserve focus et scroll).
function _bstToggleArme(cid, aid) {
  const open = _bstArmeOpen.has(aid);
  if (open) _bstArmeOpen.delete(aid); else _bstArmeOpen.add(aid);
  const card = document.querySelector(`.bst-arme-card[data-arme-id="${aid}"]`);
  if (card) {
    card.classList.toggle('open', !open);
    const btn = card.querySelector('.bst-arme-more');
    if (btn) { btn.textContent = !open ? '⌃ replier' : '⌄ régler le détail'; btn.setAttribute('aria-expanded', String(!open)); }
  }
}
function _bstRemoveArme(cid, btn) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const aid = btn?.dataset?.aid || btn?.closest?.('.bst-arme-card')?.dataset.armeId;
  c.armesNaturelles = (c.armesNaturelles || []).filter(a => a.id !== aid);
  _bstArmeOpen.delete(aid);
  if (_bstDrawer?.kind === 'arme' && _bstDrawer.id === aid) _bstDrawer = null;
  if (cid === _bstActionsCreatureId && !c.armesNaturelles.find(a => a.id === _bstActionsArmeIdCtx)) {
    _bstActionsArmeIdCtx = c.armesNaturelles[0]?.id || null;
  }
  _bstQueueSave(cid, { armesNaturelles: c.armesNaturelles });
  _bstResyncPanel();
}

// Persistance des armes : scrape TOUTES les cartes (champs toujours présents dans
// le DOM, tiroir masqué par CSS) → contrat inchangé. Patche en place la ligne
// résolue de la carte éditée pour ne pas re-render pendant la saisie.
function _bstSaveArmes(cid, srcEl) {
  const host = document.getElementById(`bst-p-armes-${cid}`);
  if (!host) return;
  const rows = [...host.querySelectorAll('.bst-arme-card')];
  const c = STORE.creatures.find(x => x.id === cid);
  // Les sous-objets effets/usage ne sont PAS dans le scrape DOM : on les repêche
  // en mémoire (par id) pour ne pas les perdre à chaque frappe des champs plats.
  const prevById = Object.fromEntries((c?.armesNaturelles || []).map(x => [x.id, x]));
  const scraped = rows.map(r => {
    const flatD = parseInt(r.querySelector('[data-f=degatsFlat]')?.value);
    const flatT = parseInt(r.querySelector('[data-f=toucherFlat]')?.value);
    const prev = prevById[r.dataset.armeId] || {};
    return {
      id:          r.dataset.armeId || _bstUuid(),
      nom:         r.querySelector('[data-f=nom]')?.value?.trim() || '',
      degats:      r.querySelector('[data-f=degats]')?.value?.trim() || '',
      degatsStat:  r.querySelector('[data-f=degatsStat]')?.value || 'force',
      degatsFlat:  Number.isFinite(flatD) ? flatD : 0,
      toucherStat: r.querySelector('[data-f=toucherStat]')?.value || 'force',
      toucherFlat: Number.isFinite(flatT) ? flatT : 0,
      toucherAuto: r.querySelector('[data-f=toucherAuto]')?.checked || false,
      portee:      r.querySelector('[data-f=portee]')?.value?.trim() || '',
      format:      r.querySelector('[data-f=format]')?.value || 'physique',
      damageTypeId: r.querySelector('[data-f=damageTypeId]')?.value || 'physique',
      info:        r.querySelector('[data-f=info]')?.value?.trim() || '',
      ...(Array.isArray(prev.effets) && prev.effets.length ? { effets: prev.effets } : {}),
      ...(prev.usage && prev.usage.k && prev.usage.k !== 'volonte' ? { usage: prev.usage } : {}),
    };
  }).filter(a => a.nom || a.degats);
  // Vue fiche = toutes les cartes présentes → remplace (contrat inchangé). Tiroir =
  // une seule carte → fusionne par id pour ne pas perdre les autres armes.
  let armes = scraped;
  if (c && rows.length < (c.armesNaturelles || []).length) {
    const byId = Object.fromEntries(scraped.map(a => [a.id, a]));
    armes = (c.armesNaturelles || []).map(a => byId[a.id] || a);
  }
  if (c) c.armesNaturelles = armes;
  _bstQueueSave(cid, { armesNaturelles: armes });
  if (cid === _bstActionsCreatureId && !armes.find(a => a.id === _bstActionsArmeIdCtx)) {
    _bstActionsArmeIdCtx = armes[0]?.id || null;
  }
  // Patch en place : ligne résolue + rappel des dés + jet de dégâts de la carte éditée.
  const card = srcEl?.closest?.('.bst-arme-card');
  if (card && c) {
    const a = armes.find(x => x.id === card.dataset.armeId);
    if (a) {
      const line = card.querySelector(`[data-arme-line="${a.id}"]`); if (line) line.innerHTML = _bstArmeLine(c, a);
      const dref = card.querySelector('.bst-arme-dref'); if (dref) dref.textContent = a.degats || '—';
      const brk = card.querySelector(`[data-arme-brk="${a.id}"]`); if (brk) brk.textContent = _bstResolveArme(c, a).parts || '—';
      const chk = card.querySelector('.bst-arme-chk'); if (chk) chk.classList.toggle('on', a.toucherAuto);
      // Éditeur v6 : résultats « = +4 » (toucher) et « = 2d8+4 » (dégâts) en direct.
      const rr = _bstResolveArme(c, a);
      const hitEl = card.querySelector('[data-ae-hit]'); if (hitEl) hitEl.textContent = _bstSgn(rr.hit || 0);
      const dmgEl = card.querySelector('[data-ae-dmg]'); if (dmgEl) dmgEl.textContent = rr.dmg || '—';
    }
  }
}

// ── Actions A2a : usage + effets à l'impact (mutent la mémoire + _bstQueueSave) ──
function _bstUsageSet(cid, aid, k) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const a = (c.armesNaturelles || []).find(x => x.id === aid); if (!a) return;
  if (k === 'volonte') delete a.usage;
  else a.usage = { k, v: a.usage?.k === k ? a.usage.v : (USAGE.find(x => x.k === k)?.def ?? 1) };
  _bstQueueSave(cid, { armesNaturelles: c.armesNaturelles });
  _bstResyncPanel();
}
function _bstUsageV(cid, aid, v) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const a = (c.armesNaturelles || []).find(x => x.id === aid); if (!a || !a.usage) return;
  a.usage.v = parseInt(v) || 0;
  _bstQueueSave(cid, { armesNaturelles: c.armesNaturelles });
}
// Galerie de modèles d'effet à l'impact — option SECONDAIRE, ouverte à la demande
// (le flux principal « ＋ Ajouter un effet » pose un effet vide directement éditable).
function _bstRiderMenuHtml(c, a) {
  const tpls = RIDER_TPL.map((x, i) => `<button type="button" class="bst-ae-tpl" data-bst-action="addRider" data-i="${i}" data-id="${c.id}" data-aid="${a.id}"><b>${_esc(x.lbl)}</b><small>${_esc((ON.find(o => o.k === x.r.quand)?.sh || x.r.quand) + ' · ' + hitFx(x.r.k).lbl)}</small></button>`).join('');
  return `<div class="bst-ae-gal"><div class="bst-ae-bh"><b>Choisir un modèle</b><button type="button" class="bst-ae-cancel" data-bst-action="riderMenu" data-aid="${a.id}">Annuler</button></div>
    <div class="bst-ae-tpls">${tpls}<button type="button" class="bst-ae-tpl blank" data-bst-action="addRider" data-i="-1" data-id="${c.id}" data-aid="${a.id}"><b>Vide</b><small>à régler soi-même</small></button></div></div>`;
}
function _bstAddRider(cid, aid, i) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const a = (c.armesNaturelles || []).find(x => x.id === aid); if (!a) return;
  const r = i >= 0
    ? jsonClone(RIDER_TPL[i].r)
    : { quand: 'touche', k: 'etat', ...jsonClone(hitFx('etat').def) };
  a.effets = [...(a.effets || []), r];
  _bstRiderMenuAid = null;
  _bstQueueSave(cid, { armesNaturelles: c.armesNaturelles });
  _bstResyncPanel();
}
function _bstRmRider(cid, aid, j) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const a = (c.armesNaturelles || []).find(x => x.id === aid); if (!a) return;
  (a.effets || []).splice(j, 1);
  if (!a.effets.length) delete a.effets;
  _bstQueueSave(cid, { armesNaturelles: c.armesNaturelles });
  _bstResyncPanel();
}
// Édition d'un champ d'effet. Select = changement de structure → re-render ; input
// (nombre/dés) → mutation + patch du seul décompte de %, le champ garde son focus.
function _bstSaveRider(el) {
  const cid = el.dataset.id, aid = el.dataset.aid, j = parseInt(el.dataset.j);
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const a = (c.armesNaturelles || []).find(x => x.id === aid); if (!a) return;
  const r = (a.effets || [])[j]; if (!r) return;
  const path = el.dataset.rf;
  const raw = el.type === 'number' ? (parseInt(el.value) || 0) : el.value;
  if (path === 'js.stat') { if (!raw) r.js = null; else { r.js = r.js || { dd: 10, ok: 'annule' }; r.js.stat = raw; } }
  else if (path.startsWith('js.')) { r.js = r.js || {}; r.js[path.slice(3)] = raw; }
  else if (path === 'k') {
    r.k = raw;
    Object.keys(r).forEach(kk => { if (!['quand', 'k', 'marge'].includes(kk)) delete r[kk]; });
    Object.assign(r, jsonClone(hitFx(raw).def || {}));
  } else r[path] = raw;
  _bstQueueSave(cid, { armesNaturelles: c.armesNaturelles });
  if (el.tagName === 'SELECT') { _bstResyncPanel(); return; }
  const host = document.querySelector(`[data-rodds="${aid}:${j}"]`);
  if (host) host.innerHTML = _bstRiderOddsShort(c, a, r);
}
// Jet d'essai ⚄ : un tirage contre la cible type. Le bonus critique vient de la
// VRAIE formule de l'aventure (calcCriticalEffectTotal), injectée en hook pur.
function _bstRunTest(cid, aid) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const a = (c.armesNaturelles || []).find(x => x.id === aid); if (!a) return;
  const o = _bstAtkCtx(c, a);
  o.critTotal = (args) => calcCriticalEffectTotal(args);
  _bstTest[aid] = testAttack(o);
  _bstResyncPanel();
}
// Résultat compact d'un jet d'essai ⚄ (pour l'éditeur d'attaque).
function _bstTestLine(res) {
  if (!res) return '';
  const parts = [];
  if (res.auto) parts.push('touche automatique');
  else {
    const dice = (res.d20s || [res.d20]).join(', ');
    const outcome = res.crit ? 'CRITIQUE' : res.hit ? 'touche' : 'raté';
    parts.push(`d20 [${dice}] ${_bstSgn(res.bonus || 0)} = <b>${res.total}</b> vs CA ${res.ca} → <b>${outcome}</b>`);
  }
  if (res.hit) {
    parts.push(`<b>${res.dmg}</b> dégât${res.dmg > 1 ? 's' : ''}`);
    (res.fired || []).forEach(o => {
      const lbl = hitFx(o.r.k)?.lbl || o.r.k;
      parts.push(o.save ? `${lbl} : JS ${o.save.ok ? `réussi${o.applied ? ' (½)' : ' → annulé'}` : 'raté'}` : `${lbl}${o.bonus ? ` +${o.bonus}` : ''}`);
    });
  }
  return parts.join(' · ');
}

// ══════════════════════════════════════════════════════════════════════════════
// A3 — Traits & règles : cartes QUAND → ALORS. Tous les champs (quand/fx/usages)
// sont OPTIONNELS ; un trait {nom, description} legacy reste « texte seul » et
// propose « + lui donner un effet ». Catalogue + textes : creature-rules.js.
// ══════════════════════════════════════════════════════════════════════════════
const _BST_TRAIT_TAG = {
  auto: ['appliqué', 'Le VTT l’applique tout seul.'],
  ask:  ['sur demande', 'Le VTT te le propose au bon moment ; tu confirmes.'],
  txt:  ['texte seul', 'Rien d’automatique : le texte s’affiche dans la fiche.'],
};
const _BST_TFX_PORTEES = [['toutes', 'à toutes ses attaques'], ['contact', 'seulement au contact'], ['distance', 'seulement à distance']];
const _bstTraitDesc = (t) => (t.desc ?? t.description ?? '');

// Seuil de PV résolu d'un déclencheur « pv », en texte court.
const _bstPvThTxt = (c, q) => { const max = +c.pvMax || 0; if (!max) return 'PV max non renseignés'; const thr = Math.max(0, Math.min(max, pvThreshold(q, max))); return `soit ${q.cmp === 'ge' ? '≥' : '≤'} ${thr} PV`; };
// Une rangée d'effet « Alors » (toujours dépliée, style éditeur d'attaque v6).
function _bstTraitFxRow(c, t, ti, fi, T) {
  const f = (t.fx || [])[fi]; if (!f) return '';
  const base = `data-id="${c.id}" data-ti="${ti}" data-fi="${fi}"`;
  const sel = (fl, opts, v) => `<select class="bst-ae-tok" data-bst-action="saveFx" data-bst-on="change" data-ff="${fl}" ${base}>${opts.map(([k, l]) => `<option value="${k}"${String(k) === String(v ?? '') ? ' selected' : ''}>${_esc(l)}</option>`).join('')}</select>`;
  const num = (fl, v) => `<input type="number" class="bst-ae-tok" value="${_esc(v ?? '')}" data-bst-action="saveFx" data-bst-on="input" data-ff="${fl}" ${base}>`;
  const dice = (fl, v, ph) => `<input class="bst-ae-tok dice" value="${_esc(v ?? '')}" placeholder="${ph}" data-bst-action="saveFx" data-bst-on="input" data-ff="${fl}" ${base}>`;
  const types = () => (STORE.damageTypes || []).map(x => [x.id, x.label]);
  const conds = (STORE.conditions || []).map(x => [x.id, `${x.icon || ''} ${x.label}`]);
  const P = {
    degats:      () => `<span>+</span>${dice('f', f.f, '1d6')}${sel('type', [['', 'du type de l’arme'], ...types()], f.type || '')}${sel('portee', _BST_TFX_PORTEES, f.portee)}`,
    avantage:    () => sel('portee', _BST_TFX_PORTEES, f.portee),
    desavantage: () => sel('portee', _BST_TFX_PORTEES, f.portee),
    crit:        () => `<span>sur</span>${num('v', f.v)}<span>–20</span>`,
    impact:      () => `${sel('etat', conds, f.etat)}${num('duree', f.duree)}<span>tour(s)</span>${sel('portee', _BST_TFX_PORTEES, f.portee)}`,
    ca:          () => `${num('v', f.v)}<span>CA (négatif = baisse)</span>`,
    rd:          () => `<span>−</span>${num('v', f.v)}${sel('t', [['physiques', 'physiques'], ['magiques', 'magiques'], ['de toute source', 'toute source']], f.t)}`,
    seuil:       () => `<span>ignore ≤</span>${num('v', f.v)}<span>dégâts</span>`,
    vit:         () => `${sel('t', [['Vol', 'Vol'], ['Nage', 'Nage'], ['Escalade', 'Escalade'], ['Fouissement', 'Fouissement']], f.t)}${num('v', f.v)}<span>m</span>`,
    pm:          () => `<span>−</span>${num('v', f.v)}<span>PM / sort</span>`,
    regen:       () => `${num('v', f.v)}<span>PV / tour, sauf :</span>`,
    aura:        () => `<span>à</span>${num('rayon', f.rayon)}<span>case(s)</span>${dice('f', f.f, '1d6')}${sel('type', [['', '—'], ...types()], f.type)}${sel('etat', [['', 'aucun état'], ...conds], f.etat)}`,
    riposte:     () => `${dice('f', f.f, '1d4')}${sel('type', types(), f.type)}`,
    explose:     () => `${dice('f', f.f, '3d6')}${sel('type', types(), f.type)}<span>à</span>${num('rayon', f.rayon)}<span>case(s)</span>`,
  }[f.k];
  const saufRow = f.k === 'regen' ? `<div class="bst-ae-s">${(STORE.damageTypes || []).map(d => `<button type="button" class="bst-ae-mini${(f.sauf || []).includes(d.id) ? ' on' : ''}" data-bst-action="traitSauf" data-id="${c.id}" data-ti="${ti}" data-fi="${fi}" data-t="${d.id}">${_esc(d.label)}</button>`).join('')}</div>` : '';
  const hasJs = ['impact', 'aura', 'explose'].includes(f.k);
  const half = f.k !== 'impact';
  const on = !!f.js?.stat;
  const jsLine = hasJs ? `<div class="bst-ae-s"><label class="bst-ae-ck"><input type="checkbox" data-bst-action="traitFxJs" data-bst-on="change" ${base}${on ? ' checked' : ''}>JS</label>${on
    ? `${sel('js.stat', CR_STATS.map(([k, l]) => [k, l]), f.js.stat)}<span>DD</span>${num('js.dd', f.js.dd)}${half ? sel('js.ok', [['annule', 'réussi : annule'], ['moitie', 'réussi : moitié']], f.js.ok) : '<span class="bst-ae-mut">réussi : annule</span>'}`
    : '<span class="bst-ae-mut">aucun jet : l’effet s’applique</span>'}</div>` : '';
  return `<div class="bst-ae-fx">
    <div class="bst-ae-s"><b class="bst-ae-fxn">${_esc(tfxDef(f.k).lbl)}</b>${P ? P() : ''}</div>
    ${saufRow}${jsLine}
    <button type="button" class="bst-ae-x" data-bst-action="rmFx" ${base} title="Retirer cet effet" aria-label="Retirer">×</button>
  </div>`;
}
function _bstTraitCard(c, t, ti, T) {
  const q = t.quand, w = q ? whenDef(q.k) : null, fx = t.fx || [];
  const base = `data-id="${c.id}" data-ti="${ti}"`;
  const optQ = (x) => `<option value="${x.k}"${q?.k === x.k ? ' selected' : ''}>${_esc(x.lbl)}</option>`;
  const qSel = `<select class="bst-ae-tok" data-bst-action="saveWhen" data-bst-on="change" data-wf="k" ${base}><option value=""${!q ? ' selected' : ''}>Texte seul (aucune règle)</option><optgroup label="Tant que… (continu)">${WHEN.filter(x => x.fam === 'mod').map(optQ).join('')}</optgroup><optgroup label="Quand… (déclencheur)">${WHEN.filter(x => x.fam === 'evt').map(optQ).join('')}</optgroup></select>`;
  const wSel = (f, opts, v) => `<select class="bst-ae-tok" data-bst-action="saveWhen" data-bst-on="change" data-wf="${f}" ${base}>${opts.map(([k, l]) => `<option value="${k}"${String(k) === String(v ?? '') ? ' selected' : ''}>${_esc(l)}</option>`).join('')}</select>`;
  const wNum = (f, v) => `<input type="number" class="bst-ae-tok" value="${_esc(v ?? '')}" data-bst-action="saveWhen" data-bst-on="input" data-wf="${f}" ${base}>`;
  let qp = '';
  if (q?.k === 'pv') qp = `${wSel('cmp', [['le', '≤'], ['ge', '≥']], q.cmp)}${wNum('v', q.v)}${wSel('u', [['pct', '% PV max'], ['pv', 'PV']], q.u)}<span class="bst-ae-mut">${_esc(_bstPvThTxt(c, q))}</span>`;
  else if (q?.k === 'cible') qp = wSel('etat', (STORE.conditions || []).map(x => [x.id, `${x.icon || ''} ${x.label}`]), q.etat);
  else if (q?.k === 'charge') qp = `<span>≥</span>${wNum('cases', q.cases)}<span>case(s)</span>`;
  else if (q?.k === 'touchee') qp = wSel('portee', [['contact', 'au contact'], ['toute', 'par toute attaque']], q.portee);
  const hint = !q ? 'Rien d’automatique : seul le texte s’affiche.' : (w.fam === 'mod' ? 'Actif tant que la condition est vraie.' : 'Se déclenche à ce moment-là.') + (w.ask ? ' Le VTT le proposera au MJ, qui confirme.' : '');
  const left = q ? fxAllowed(q.k).filter(f => !fx.some(x => x.k === f.k)) : [];
  const addFx = (q && left.length) ? `<select class="bst-ae-add bst-ae-addfx" data-bst-action="addFxPick" data-bst-on="change" ${base}><option value="">＋ Ajouter un effet</option>${left.map(f => `<option value="${f.k}">${_esc(f.lbl)}</option>`).join('')}</select>` : '';
  const cross = fx.some(f => f.k === 'avantage' || f.k === 'desavantage') ? `<div class="bst-tr-cross">Ceci change <b>ses</b> jets d’attaque à elle. Pour un avantage/désavantage à <b>ceux qui l’attaquent</b>, c’est une défense. <button type="button" class="bst-lnk" data-bst-action="gotoDef" data-id="${c.id}">Régler dans « Quand on l’attaque » ›</button></div>` : '';
  return `<div class="bst-tr-card">
    <input class="bst-ae-name" value="${_esc(t.nom || '')}" placeholder="Nom de la capacité" data-bst-action="saveTrait" data-bst-on="input" data-tf="nom" ${base}>
    <div class="bst-ae-form">
      <span class="bst-ae-l">Quand</span><div class="bst-ae-s">${qSel}${qp}</div>
      <span></span><p class="bst-ae-hint">${_esc(hint)}</p>
      ${q && w.fam === 'evt' ? `<span class="bst-ae-l">Limite</span><div class="bst-ae-s"><input type="number" class="bst-ae-tok" value="${t.usages ?? ''}" placeholder="∞" data-bst-action="saveUses" data-bst-on="input" ${base}><span>× par combat</span><span class="bst-ae-mut">vide = illimité</span></div>` : ''}
    </div>
    ${q ? `<div class="bst-ae-blk"><div class="bst-ae-bh"><b>Alors</b></div>${fx.map((f, fi) => _bstTraitFxRow(c, t, ti, fi, T)).join('')}${addFx}</div>${cross}` : ''}
    <label class="bst-ae-field"><span class="bst-ae-l">Texte affiché</span><textarea class="bst-ae-note" data-bst-action="saveTrait" data-bst-on="input" data-tf="desc" rows="2" placeholder="La règle en clair ou une phrase d’ambiance." ${base}>${_esc(_bstTraitDesc(t))}</textarea></label>
  </div>`;
}
// Menu de modèles de traits (prêts à l'emploi) + trait libre.
function _bstTraitMenuHtml(c, T) {
  return `<div class="bst-rmenu" role="menu">${TRAIT_TPL.map((x, i) => {
    const t = x.t, tag = traitTag(t);
    const sub = (t.fx || []).length ? `${_esc(T.whenTxt(t.quand || { k: 'toujours' }))} → ${_esc((t.fx || []).map(f => T.tfxTxt(f)).join(' + '))}` : 'Trait purement descriptif.';
    return `<button type="button" class="bst-rmi" role="menuitem" data-bst-action="addTrait" data-i="${i}" data-id="${c.id}"><b>${_esc(x.lbl)}${tag !== 'txt' ? ` <span class="bst-ttag ${tag}">${_BST_TRAIT_TAG[tag][0]}</span>` : ''}</b><span>${sub}</span></button>`;
  }).join('')}</div>`;
}

// ── Mutations A3 (mutent la mémoire + _bstQueueSave, comme les riders) ──────────
function _bstTraitArr(c) { return Array.isArray(c.traits) ? c.traits : []; }
function _bstAddTrait(cid, i) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const tpl = i >= 0 ? TRAIT_TPL[i] : TRAIT_TPL[TRAIT_TPL.length - 1]; // dernier = « Trait libre »
  const t = jsonClone(tpl.t);
  c.traits = [..._bstTraitArr(c), t];
  _bstTraitMenuCid = null;
  _bstDrawer = { cid, kind: 'trait', ti: c.traits.length - 1 };
  _bstQueueSave(cid, { traits: c.traits });
  _bstResyncPanel();
}
function _bstRmTrait(cid, ti) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const arr = [..._bstTraitArr(c)]; arr.splice(ti, 1); c.traits = arr;
  if (_bstTraitEd?.cid === cid) _bstTraitEd = null;
  if (_bstDrawer?.kind === 'trait' && _bstDrawer.cid === cid) _bstDrawer = null;
  _bstQueueSave(cid, { traits: arr });
  _bstResyncPanel();
}
// Nom / description : saisie libre → mutation + save, PAS de resync (focus gardé).
function _bstSaveTraitField(el) {
  const c = STORE.creatures.find(x => x.id === el.dataset.id); if (!c) return;
  const t = _bstTraitArr(c)[parseInt(el.dataset.ti)]; if (!t) return;
  if (el.dataset.tf === 'nom') t.nom = el.value;
  else { t.description = el.value; delete t.desc; } // stockage historique = `description`
  _bstQueueSave(el.dataset.id, { traits: c.traits });
}
function _bstEdWhen(cid, ti) {
  _bstTraitEd = (_bstTraitEd?.k === 'when' && _bstTraitEd.ti === ti && _bstTraitEd.cid === cid) ? null : { cid, ti, k: 'when' };
  _bstResyncPanel();
}
function _bstEdFx(cid, ti, fi) {
  _bstTraitEd = (_bstTraitEd?.k === 'fx' && _bstTraitEd.ti === ti && _bstTraitEd.fi === fi && _bstTraitEd.cid === cid) ? null : { cid, ti, k: 'fx', fi };
  _bstResyncPanel();
}
function _bstEdClose() { _bstTraitEd = null; _bstResyncPanel(); }
// « + lui donner un effet » : pose un déclencheur « En permanence » + un premier
// effet compatible, et ouvre son éditeur.
function _bstGiveFx(cid, ti) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const t = _bstTraitArr(c)[ti]; if (!t) return;
  if (!t.quand) t.quand = { k: 'toujours' };
  const first = fxAllowed(t.quand.k)[0] || tfxDef('rd');
  t.fx = [{ k: first.k, ...jsonClone(first.def || {}) }];
  _bstTraitEd = { cid, ti, k: 'fx', fi: 0 };
  _bstQueueSave(cid, { traits: c.traits });
  _bstResyncPanel();
}
function _bstAddFx(cid, ti) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const t = _bstTraitArr(c)[ti]; if (!t) return;
  const allowed = fxAllowed(t.quand?.k);
  const first = allowed[0] || tfxDef('rd');
  t.fx = [...(t.fx || []), { k: first.k, ...jsonClone(first.def || {}) }];
  _bstTraitEd = { cid, ti, k: 'fx', fi: t.fx.length - 1 };
  _bstQueueSave(cid, { traits: c.traits });
  _bstResyncPanel();
}
// Ajout d'un effet CHOISI (select) : rien n'est posé tant qu'un type n'est pas pris.
function _bstAddFxPick(cid, ti, k) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const t = _bstTraitArr(c)[ti]; if (!t || !k) return;
  const def = tfxDef(k);
  t.fx = [...(t.fx || []), { k, ...jsonClone(def.def || {}) }];
  _bstTraitEd = { cid, ti, k: 'fx', fi: t.fx.length - 1 };
  _bstQueueSave(cid, { traits: c.traits });
  _bstResyncPanel();
}
function _bstRmFx(cid, ti, fi) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const t = _bstTraitArr(c)[ti]; if (!t) return;
  (t.fx || []).splice(fi, 1);
  if (!t.fx.length) delete t.fx;
  if (_bstTraitEd?.k === 'fx' && _bstTraitEd.ti === ti && _bstTraitEd.fi === fi) _bstTraitEd = null;
  _bstQueueSave(cid, { traits: c.traits });
  _bstResyncPanel();
}
// Édition d'un champ du déclencheur. Select = structure → resync ; nombre → patch
// jauge + libellé du bouton (focus préservé).
function _bstSaveWhen(el) {
  const c = STORE.creatures.find(x => x.id === el.dataset.id); if (!c) return;
  const ti = parseInt(el.dataset.ti), t = _bstTraitArr(c)[ti]; if (!t) return;
  const path = el.dataset.wf, raw = el.type === 'number' ? (parseInt(el.value) || 0) : el.value;
  if (path === 'k') {
    if (!raw) { delete t.quand; t.fx = []; delete t.usages; } // « Texte seul » : plus aucune règle
    else {
      t.quand = { k: raw, ...jsonClone(whenDef(raw).def || {}) };
      const ok = fxAllowed(raw);
      t.fx = (t.fx || []).filter(f => ok.some(x => x.k === f.k)); // ne garder que les effets compatibles
      if (!t.fx.length && ok[0]) t.fx = [{ k: ok[0].k, ...jsonClone(ok[0].def || {}) }]; // sinon un premier effet d'office
      if (whenDef(raw).fam === 'mod') delete t.usages; // « Tant que… » = continu, pas de limite
    }
  } else { const q = t.quand || (t.quand = { k: 'toujours' }); q[path] = raw; }
  _bstQueueSave(el.dataset.id, { traits: c.traits });
  if (el.tagName === 'SELECT') { _bstResyncPanel(); return; }
  if (t.quand?.k === 'pv') { const mut = el.closest('.bst-ae-s')?.querySelector('.bst-ae-mut'); if (mut) mut.textContent = _bstPvThTxt(c, t.quand); }
}
// Édition d'un champ d'effet. Select = structure → resync ; nombre/dés → patch de
// la pastille concernée + aperçu de l'éditeur (focus préservé).
function _bstSaveFx(el) {
  const c = STORE.creatures.find(x => x.id === el.dataset.id); if (!c) return;
  const ti = parseInt(el.dataset.ti), fi = parseInt(el.dataset.fi), t = _bstTraitArr(c)[ti]; if (!t) return;
  const f = (t.fx || [])[fi]; if (!f) return;
  const path = el.dataset.ff, raw = el.type === 'number' ? (parseInt(el.value) || 0) : el.value;
  if (path === 'js.stat') { if (!raw) f.js = null; else { f.js = f.js || { dd: 12, ok: 'annule' }; f.js.stat = raw; } }
  else if (path.startsWith('js.')) { f.js = f.js || {}; f.js[path.slice(3)] = raw; }
  else if (path === 'k') {
    f.k = raw;
    Object.keys(f).forEach(kk => { if (kk !== 'k') delete f[kk]; });
    Object.assign(f, jsonClone(tfxDef(raw).def || {}));
  } else f[path] = raw;
  _bstQueueSave(el.dataset.id, { traits: c.traits });
  if (el.tagName === 'SELECT') { _bstResyncPanel(); return; }
  const T = _bstTxtOf(), card = el.closest('.bst-tr');
  const chip = card?.querySelector(`.bst-tfxc[data-fi="${fi}"]`);
  if (chip) chip.childNodes[0].nodeValue = T.tfxTxt(f) + ' ';
  const sum = el.closest('.bst-ride')?.querySelector('.bst-tedf span'); if (sum) sum.textContent = T.tfxTxt(f);
}
function _bstTraitUses(cid, ti, d) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const t = _bstTraitArr(c)[ti]; if (!t) return;
  const next = Math.max(0, (t.usages || 0) + d);
  if (next) t.usages = next; else delete t.usages;
  _bstQueueSave(cid, { traits: c.traits });
  _bstResyncPanel();
}
function _bstTraitSauf(cid, ti, fi, typeId) {
  const c = STORE.creatures.find(x => x.id === cid); if (!c) return;
  const f = (_bstTraitArr(c)[ti]?.fx || [])[fi]; if (!f) return;
  const set = new Set(f.sauf || []);
  set.has(typeId) ? set.delete(typeId) : set.add(typeId);
  f.sauf = [...set];
  _bstQueueSave(cid, { traits: c.traits });
  _bstResyncPanel();
}
function _bstTraitMenu(cid) {
  _bstTraitMenuCid = _bstTraitMenuCid === cid ? null : cid;
  _bstResyncPanel();
}

function _beastSearchText(c = {}) {
  if (!_isAdminView()) {
    // Une recherche joueur ne révèle ni le butin ni les capacités du MJ.
    const notes = STORE.tracker[c.id] || {};
    return [c.nom, c.type, c.environnement, c.description, c.rang, c.niveau, notes.notes, notes.description,
      ...Object.values(notes.deductions || {}).filter(value => typeof value === 'string')].filter(Boolean).join(' ');
  }
  const condLbl = id => (STORE.conditions || []).find(x => x.id === id)?.label || id || '';
  const dtypeLbl = id => (STORE.damageTypes || []).find(t => t.id === id)?.label || id || '';
  // Libellés des effets à l'impact d'un rider / d'un fx de trait (état, type, formule).
  const fxTxt = r => [r.quand?.k || r.quand, r.k, r.etat, condLbl(r.etat), r.type, dtypeLbl(r.type), r.f]
    .filter(Boolean).join(' ');
  const armes = Array.isArray(c.armesNaturelles)
    ? c.armesNaturelles.map(a => {
        const effs = (Array.isArray(a.effets) ? a.effets : []).map(fxTxt).join(' ');
        return [a.nom, a.degats, a.portee, dtypeLbl(a.damageTypeId), a.info, effs].filter(Boolean).join(' ');
      }).join(' ')
    : '';
  const actions = Array.isArray(c.actions)
    ? c.actions.map(a => [a.nom, a.noyau].filter(Boolean).join(' ')).join(' ')
    : '';
  const traits = Array.isArray(c.traits)
    ? c.traits.map(t => [t.nom, t.description, t.quand?.k,
        ...(Array.isArray(t.fx) ? t.fx.map(fxTxt) : [])].filter(Boolean).join(' ')).join(' ')
    : '';
  const butins = Array.isArray(c.butins)
    ? c.butins.map(b => [b.nom, b.quantite, b.chance].filter(Boolean).join(' ')).join(' ')
    : '';

  return _norm([
    c.nom,
    c.type,
    c.environnement,
    c.description,
    c.emoji,
    c.rang,
    c.niveau,
    c.dangerositeXp,
    armes,
    actions,
    traits,
    butins,
  ].filter(v => v !== undefined && v !== null && v !== '').join(' '));
}

function _beastAlerts(c) {
  const alerts = [];
  const hasActions = [c.actions, c.armesNaturelles].some(list => Array.isArray(list) && list.length > 0);
  const hasLoot = Array.isArray(c.butins) && c.butins.length > 0;
  if (!String(c.nom || '').trim() || /^nouvelle cr/i.test(String(c.nom || ''))) alerts.push({ key:'name', label:'nom', level:'hard' });
  if (!(parseInt(c.pvMax) > 0)) alerts.push({ key:'pv', label:'PV', level:'hard' });
  if (!(parseInt(c.ca) > 0)) alerts.push({ key:'ca', label:'CA', level:'hard' });
  if (!hasActions) alerts.push({ key:'actions', label:'action', level:'hard' });
  if (!c.imageUrl) alerts.push({ key:'image', label:'image', level:'soft' });
  if (!hasLoot) alerts.push({ key:'loot', label:'butin', level:'soft' });
  // Effets à l'impact mal configurés (rider qui ne partira jamais) — module partagé.
  (c.armesNaturelles || []).forEach(a => beastAttackRiderWarnings(a)
    .forEach(w => alerts.push({ key:w.key, label:w.lbl, level:'soft' })));
  return alerts;
}

function _beastHardAlerts(c) {
  return _beastAlerts(c).filter(a => a.level === 'hard');
}

function _beastIsReady(c) {
  return _beastHardAlerts(c).length === 0;
}

function _beastMatchesPrep(c, prep = STORE.filterPrep) {
  switch (prep) {
    case 'ready': return _beastIsReady(c);
    case 'todo': return _beastHardAlerts(c).length > 0;   // injouable (blocage dur)
    case 'incomplete': return _beastAlerts(c).length > 0;
    case 'hidden': return !!c.hidden;
    case 'noted': return _bstCarnetPct(c).filled > 0;
    case 'unknown': return !_bstCarnetPct(c).filled;
    case 'visible': return !c.hidden;
    case 'loot': return Array.isArray(c.butins) && c.butins.length > 0;
    case 'noAction': return !(Array.isArray(c.actions) && c.actions.length > 0);
    default: return true;
  }
}

function _beastMatchesFilters(c, { search = STORE.searchVal, type = STORE.filterType, rang = STORE.filterRang, prep = STORE.filterPrep } = {}) {
  if (!_bstCanShow(c)) return false;
  const q = _norm(search);
  const fType = _norm(type);
  const fRang = _norm(rang);
  const matchSearch = !q || _searchIncludes(_beastSearchText(c), search);
  const matchType = !fType || _norm(c.type) === fType;
  const matchRang = !fRang || _norm(c.rang || _defaultRankId()) === fRang;
  return matchSearch && matchType && matchRang && _beastMatchesPrep(c, prep);
}

// ── Carnet joueur : complétion (calcul pur dans shared/bestiary-carnet.js) ──
// Estimation joueur des relations aux dégâts (MÊME présentation que le MJ : une
// ligne par type + segment exclusif), mais stockée dans le CARNET du joueur
// (tracker.relGuess = { faiblesses:[ids], resistances:[…], immunites:[…], absorptions:[…] }),
// jamais dans la créature. Le joueur devine ; le MJ garde la vérité.
function _bstRelGuess(cid) { return carnetRelGuess(STORE.tracker[cid]); }
function _bstPlayerRelOf(cid, tid) {
  const g = _bstRelGuess(cid);
  return _BST_REL_SEG.find(s => s.k && (g[s.k] || []).includes(tid)) || _BST_REL_SEG.find(s => !s.k);
}
function _bstSetPlayerRel(el) {
  if (_isAdminView() || !_bstTrackerLoaded) return;
  const { id, t: tid, k: key } = el.dataset;
  if (!STORE.tracker[id]) STORE.tracker[id] = {};
  const g = STORE.tracker[id].relGuess && typeof STORE.tracker[id].relGuess === 'object'
    ? STORE.tracker[id].relGuess : (STORE.tracker[id].relGuess = {});
  _BST_REL_KEYS.forEach(k => { g[k] = (Array.isArray(g[k]) ? g[k] : []).filter(x => x !== tid); });
  if (key) (g[key] = g[key] || []).push(tid);
  _saveTracker();
  _bstResyncPanel();            // reflète les segments + l'anneau (scroll préservé)
  _bstReplaceCard(id);          // anneau de carnet sur la vignette
}

function _bstStatDefined(c, statKey) { return parseInt(c[BST_STAT_FIELD[statKey]]) > 0; }
function _bstGetSlot(cid, key, scope) { return carnetSlotValue(STORE.tracker[cid], key, scope); }
function _bstHasSlotValue(cid, key, scope) { return carnetHasValue(STORE.tracker[cid], key, scope); }
const _bstCertaintyKey = carnetCertaintyKey;
function _bstIsCertain(cid, key, scope) { return carnetIsCertain(STORE.tracker[cid], key, scope); }
function _bstCarnetPct(c) { return carnetProgress(c, STORE.tracker[c.id]); }
function _bstCarnetColor(p) {
  return p >= 80 ? 'var(--emerald)' : p >= 35 ? 'var(--amber)' : p > 0 ? 'var(--ember)' : 'var(--text-dim)';
}
function _bstRing(pct, size = 30, sw = 3) {
  const r = (size - sw) / 2, C = 2 * Math.PI * r;
  return `<span class="bst-ring" style="--kc:${_bstCarnetColor(pct)};width:${size}px;height:${size}px">
    <svg width="${size}" height="${size}"><circle class="bg" cx="${size / 2}" cy="${size / 2}" r="${r}"/>
    <circle class="fg" cx="${size / 2}" cy="${size / 2}" r="${r}" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct / 100)}"/></svg>
    <b>${pct}</b></span>`;
}
function _bstHighlight(nom) {
  const q = _norm(STORE.searchVal).trim();
  const safe = _esc(nom || '');
  if (!q) return safe;
  const i = _norm(nom).indexOf(q);
  if (i < 0) return safe;
  return _esc(nom.slice(0, i)) + '<mark>' + _esc(nom.slice(i, i + q.length)) + '</mark>' + _esc(nom.slice(i + q.length));
}
// Portrait d'un joueur (perso favori) pour le picker de carnet. p=null → moi.
function _bstPlayerAvatar(p, size = 22) {
  const s = `width:${size}px;height:${size}px`;
  if (p && p.portraitUrl) return `<span class="bst-asp-av" style="${s};background-image:url('${_esc(p.portraitUrl)}')"></span>`;
  if (p) return `<span class="bst-asp-av is-i" style="${s}">${_esc(p.initial || '?')}</span>`;
  const meP = STATE.profile?.photoURL || STATE.profile?.photo || '';
  if (meP) return `<span class="bst-asp-av" style="${s};background-image:url('${_esc(meP)}')"></span>`;
  return `<span class="bst-asp-av is-i" style="${s}">${_esc((STATE.profile?.pseudo || 'M').charAt(0).toUpperCase())}</span>`;
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// Ã‰DITION INLINE â€” Panneau admin (auto-save Firestore)
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// File d'enregistrement adressée à la modification : aventure et bestiaire
// figés, clé `aventure/collection/id`, champs cumulés. Changer de bestiaire ou
// d'aventure pendant l'attente (1,2 s) n'envoie plus le patch dans la nouvelle
// cible (créature de même id écrasée, ou écriture refusée et édition perdue).
const _bstPending = new Map(); // clé → { adventureId, col, id, patch }
let _bstSaveTimer = null;
const _bstCol = () => STORE.currentCol || 'bestiary';
const _bstPendingKey = id => `${getCurrentAdventureId()}/${_bstCol()}/${id}`;
// Édition en attente dans le bestiaire affiché (une attente ailleurs ne doit
// pas faire ignorer le premier instantané du bestiaire ouvert ensuite).
const _bstHasPendingHere = () => [..._bstPending.values()]
  .some(entry => entry.adventureId === getCurrentAdventureId() && entry.col === _bstCol());

function _bstOptimisticPatch(id, patch = {}) {
  const idx = STORE.creatures.findIndex(c => c.id === id);
  if (idx >= 0) Object.assign(STORE.creatures[idx], patch);

}

// Re-render d'UNE seule vignette en place (nom, rang, niveau, drapeaux, cachée)
// sans _render global → pas de saut de scroll ni de perte de focus panneau.
function _bstReplaceCard(id) {
  const c = STORE.creatures.find(x => x.id === id);
  const el = document.querySelector(`.bst-bc[data-beast-id="${id}"]`);
  if (c && el) el.outerHTML = _renderCard(c);
}

function _bstFlushSaves() {
  if (_bstHasPendingHere()) {
    // Une seule sérialisation par salve, pas une par frappe (portraits inclus).
    _bstRenderSig = _bstSig();
    _bstRefreshStatus();
  }
  const entries = [..._bstPending.values()];
  _bstPending.clear();
  entries.forEach(({ adventureId, col, id, patch }) => {
    updateInAdventureCol(adventureId, col, id, patch)
      .then(() => {
        if (adventureId !== getCurrentAdventureId() || col !== _bstCol()) return;
        // La saisie a pu continuer le temps de recevoir la réponse du serveur.
        if (_bstPending.has(_bstPendingKey(id))) return;
        const idx = STORE.creatures.findIndex(c => c.id === id);
        if (idx >= 0) Object.assign(STORE.creatures[idx], patch);
      })
      .catch(notifySaveError);
  });
}

function _bstQueueSave(id, patch) {
  _bstOptimisticPatch(id, patch);
  const key = _bstPendingKey(id);
  _bstPending.set(key, {
    adventureId: getCurrentAdventureId(), col: _bstCol(), id,
    patch: { ...(_bstPending.get(key)?.patch || {}), ...patch },
  });
  clearTimeout(_bstSaveTimer);
  _bstSaveTimer = setTimeout(_bstFlushSaves, 1200);
}

// Auto-save generique (texte / select)
function _bstUpdate(id, field, val) {
  _bstQueueSave(id, { [field]: val });
  _bstPatchCardBasics(id);
}
function _bstUpdateNum(id, field, val) {
  _bstQueueSave(id, { [field]: parseInt(val) || 0 });
  _bstPatchCardBasics(id);
}
function _bstToggleHidden(id) {
  const c = STORE.creatures.find(x => x.id === id);
  if (!c) return;
  const next = !c.hidden;
  c.hidden = next;
  _bstQueueSave(id, { hidden: next });
  _bstPatchHiddenUi(id, next);
}

function _bstPatchHiddenUi(id) {
  _bstReplaceCard(id);
  if (STORE.activeId === id) _syncActivePanel();   // chip du héros + '· cachée'
}

// Nom : sync visuel des cartes et du hero
function _bstUpdateNom(id, val) {
  _bstQueueSave(id, { nom: val });
  _bstReplaceCard(id);
}

function _bstPatchCardBasics(id) {
  _bstReplaceCard(id);
}

// Caracs : sauve + recalcule le modificateur affichÃ©
function _bstUpdateCarac(id, key, val) {
  _bstQueueSave(id, { [key]: parseInt(val) || 0 });
  const n = parseInt(val);
  let txt = '', cls = 'zero';
  if (!isNaN(n)) {
    const m = Math.floor((n - 10) / 2);
    txt = modStr(m);
    cls = m > 0 ? 'pos' : m < 0 ? 'neg' : 'zero';
  }
  const modEl = document.querySelector(`[data-bst-mod="${id}-${key}"]`);
  if (modEl) { modEl.textContent = txt; modEl.className = `bst-carac-mod ${cls}`; }
}

// Changement de rang : sauve + met Ã  jour cartes + panneau (couleurs + label)
function _bstSelectRangPanel(id, rang) {
  _bstQueueSave(id, { rang });
  _bstReplaceCard(id);
  if (STORE.activeId === id) _syncActivePanel();
}

// Lecture + save d'un tableau dynamique (traits / butins) depuis le panneau.
// Les attaques sont gÃ©rÃ©es via `actions` + `armesNaturelles` ailleurs.
function _bstSaveArr(id, type) {
  const container = document.getElementById(`bst-p-${type}-${id}`);
  if (!container) return;
  const rows = [...container.querySelectorAll('.bst-p-row')];
  // butins : objets boutique. Préserve la dénorm (nom/image) existante du butin
  // pour ne pas la perdre quand l'utilisateur modifie juste qte/chance avant que
  // le cache boutique soit chargé.
  const items = getCachedCollection('shop') || [];
  const creature = STORE.creatures.find(x => x.id === id);
  const prev    = Array.isArray(creature?.butins) ? creature.butins : [];
  const prevById = Object.fromEntries(prev.filter(b => b.itemId).map(b => [b.itemId, b]));
  const arr = rows.map(row => {
    const itemId = row.querySelector('[data-f=itemId]')?.value || '';
    const ref    = itemId ? items.find(x => x.id === itemId) : null;
    const prevB  = itemId ? prevById[itemId] : null;
    return {
      itemId,
      nom:      ref?.nom   || prevB?.nom   || '',
      image:    ref?.image || ref?.imageUrl || prevB?.image || '',
      quantite: row.querySelector('[data-f=qte]')?.value?.trim()    || '',
      chance:   row.querySelector('[data-f=chance]')?.value?.trim() || '',
    };
  }).filter(b => b.itemId);
  _bstQueueSave(id, { [type]: arr });
  _bstSyncLootInfo(creature);
}

function _bstRemovePanelRow(id, type, btn) {
  const row = btn?.closest?.('.bst-p-row');
  if (!row) return;
  row.remove();
  _bstSaveArr(id, type);
}

// Chance de tomber : pastille cyclique. Stockage inchangé (« 100% », « 75% »…),
// « 100% » affiché « toujours » (garanti, mis en évidence).
const _BST_CHANCES = ['100%', '75%', '50%', '25%', '10%'];
const _bstChanceLbl = (ch) => { const s = String(ch || '').trim(); return (!s || s === '100%') ? 'toujours' : s; };

// Ligne « Or lâché » — une ligne du tableau comme une autre (teinte ambre),
// toujours présente, éditable ; garantie dès qu'elle porte une valeur.
function _bstLootOrRow(c) {
  const has = !!String(c.or || '').trim();
  return `<div class="bst-lrow or">
    <span class="bst-ldot" style="background:var(--amber)"></span>
    <span class="bst-lname">Or lâché</span><span class="bst-lrar">monnaie</span>
    <input class="bst-lqte" type="text" aria-label="Or du butin" value="${_esc(c.or || '')}" placeholder="2d4 ou 20" title="Or lâché : nombre brut ou formule XdY — le jet est fait dans le VTT."
      data-bst-action="saveOr" data-bst-on="input" data-id="${c.id}">
    <span class="bst-lch${has ? ' on' : ''}" aria-hidden="true">${has ? 'toujours' : '—'}</span>
    <span></span>
  </div>`;
}

// Ligne d'objet : pastille de rareté · nom · rareté · Qté · Chance (pastille) · actions.
// `.bst-p-row` conservé → _bstSaveArr (scrape) et removeRow fonctionnent inchangés ;
// la chance vit dans un input caché synchronisé avec la pastille.
function _bstLootRow(b = {}, id, i) {
  const items = getCachedCollection('shop');
  const ref   = b.itemId ? items?.find(x => x.id === b.itemId) : null;
  const nom   = ref?.nom    || b.nom || (items ? 'Objet supprimé' : 'Objet lié');
  const image = ref?.image || ref?.imageUrl || b.image || '';
  const rar   = ref?.rarete || b.rarete || '';
  const rarColor = _bstRarColor(rar);
  const orphan = !!(items && b.itemId && !ref);
  const chance = String(b.chance || '100%').trim() || '100%';
  const sure = chance === '100%';
  return `<div class="bst-lrow bst-p-row${orphan ? ' is-orphan' : ''}" data-butin-id="${b.itemId || ''}" title="${_esc(nom)}${orphan ? ' (supprimé de la boutique)' : ''}">
    ${image ? `<img loading="lazy" decoding="async" src="${_esc(image)}" alt="">` : `<span class="bst-ldot" style="background:${rarColor}"></span>`}
    <span class="bst-lname">${_esc(nom)}${orphan ? ' <span class="bst-lorphan">!</span>' : ''}</span>
    <span class="bst-lrar" style="--loot-rank:${rarColor}">${_esc(rar || '—')}</span>
    <input class="bst-lqte" aria-label="Quantité de ${_esc(nom)}" data-f="qte" type="text" value="${_esc(b.quantite || '')}" placeholder="1" title="Quantité — nombre ou formule"
      data-bst-action="saveArr" data-bst-on="input" data-id="${id}" data-type="butins">
    <button type="button" class="bst-lch${sure ? ' on' : ''}" data-bst-action="cycleChance" data-id="${id}" data-idx="${i}"
      title="Chance de tomber — clic pour changer" aria-label="Chance de tomber : ${_bstChanceLbl(chance)}">${_bstChanceLbl(chance)}</button>
    <input type="hidden" data-f="chance" value="${_esc(chance)}">
    <input type="hidden" data-f="itemId" value="${_esc(b.itemId || '')}">
    <span class="bst-lactions">
      <button type="button" class="bst-arme-ic" data-bst-action="pickerEdit" data-id="${id}" data-idx="${i}"
        title="Modifier l’objet" aria-label="Modifier ${_esc(nom)}">✎</button>
      <button type="button" class="bst-arme-ic dngr" data-bst-action="removeRow" data-id="${id}" data-type="butins"
        title="Retirer" aria-label="Retirer ${_esc(nom)}">×</button>
    </span>
  </div>`;
}

// Fait tourner la pastille de chance d'un objet et sauvegarde (format « 100% »… conservé).
function _bstCycleChance(id, i) {
  const c = STORE.creatures.find(x => x.id === id); if (!c) return;
  const b = (c.butins || [])[i]; if (!b) return;
  const cur = _BST_CHANCES.indexOf(String(b.chance || '100%').trim());
  b.chance = _BST_CHANCES[(cur + 1) % _BST_CHANCES.length];
  _bstQueueSave(id, { butins: c.butins });
  _bstResyncPanel();
}

// « Tirer le butin » : simule la chute (chances + quantités + or). Vérification MJ.
function _bstDrawLoot(id) {
  const c = STORE.creatures.find(x => x.id === id); if (!c) return;
  const shopItems = getCachedCollection('shop') || [];
  const { items, gold } = drawCreatureLoot(c, { draw: true, count: 1 });
  const out = items.map(it => {
    const nom = shopItems.find(x => x.id === it.itemId)?.nom || it.nom || 'Objet';
    return `${nom} ×${it.qty}`;
  });
  if (gold) out.push(`${gold} or`);
  _bstDrawResult = { id, txt: out.length ? out.join(' · ') : 'rien ne tombe' };
  _bstResyncPanel();
}

// Couleur par raretÃ© â€” dÃ©lÃ¨gue au composant partagÃ©.
const _bstRarColor = getRareteColor;

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// PICKER OBJET BOUTIQUE â€” utilise le composant partagÃ© shared/shop-picker.js
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
async function _bstButinPickerOpen(creatureId, editIndex = null) {
  if (!creatureId) return;
  const c = STORE.creatures.find(x => x.id === creatureId);
  if (!c) return;
  const editing = Number.isInteger(editIndex) && editIndex >= 0;
  if (editing && !c.butins?.[editIndex]) return;
  await openShopPicker({
    title: editing ? 'Modifier le butin' : 'Ajouter un butin',
    modalMode: 'push',
    hint: editing
      ? 'Choisis l’objet qui remplacera celui de cette ligne.'
      : 'Tu peux enchainer les ajouts sans fermer cette fenetre.',
    ownedBadgeTitle: 'Deja dans le butin',
    alreadyPicked: () => new Set((c.butins || [])
      .filter((_, index) => !editing || index !== editIndex)
      .map(b => b.itemId)
      .filter(Boolean)),
    onPick: (item) => {
      const butins = Array.isArray(c.butins) ? [...c.butins] : [];
      if (butins.some((b, index) => b.itemId === item.id && (!editing || index !== editIndex))) {
        showNotif('Deja dans le butin de cette creature', 'warning');
        return false; // empÃªche l'ajout
      }
      const previous = editing ? butins[editIndex] : null;
      const next = {
        itemId:   item.id,
        nom:      item.nom   || '',
        image:    item.image || item.imageUrl || '',
        quantite: previous?.quantite || '1',
        chance:   previous?.chance   || '100%',
      };
      if (editing) butins[editIndex] = next;
      else butins.push(next);
      c.butins = butins;
      _bstQueueSave(creatureId, { butins });
      _bstRefreshButinSelects(creatureId);
      if (editing) popModal();
    },
  });
}

// Or lÃ¢chÃ© par la crÃ©ature : nombre brut ("20") ou formule de dÃ©s ("5d4").
// Le jet n'est pas fait ici â€” il l'est dans le VTT Ã  l'envoi vers la rÃ©serve MJ.
function _bstSaveOr(id, val) {
  const c = STORE.creatures.find(x => x.id === id);
  if (!c) return;
  c.or = String(val || '').trim();
  _bstQueueSave(id, { or: c.or });
  _bstSyncLootInfo(c);
}

// Matrice de relations aux dÃ©gÃ¢ts (panneau, version chips compacte)
// ── Profil de dégâts (v2) — UNE relation par type, exclusives ────────────────
// Segments compacts : glyphe local, mais couleur / libellé / règle proviennent de
// DAMAGE_RELATIONS (source unique — shared/damage-profile.js). Le stockage NE CHANGE
// PAS : on écrit toujours dans faiblesses / resistances / immunites / absorptions.
const _BST_REL_GLYPH = { absorptions: '+', immunites: '∅', resistances: '½', faiblesses: '×2' };
// Ordre des segments : « Normal » d'abord (le choix le plus fréquent).
const _BST_REL_SEG = [null, 'absorptions', 'immunites', 'resistances', 'faiblesses'].map(k => {
  if (k === null) return { k: null, g: '—', label: 'Normal', rule: 'dégâts normaux', color: '#5b6b7f' };
  const r = DAMAGE_RELATIONS.find(x => x.key === k) || {};
  return { k, g: _BST_REL_GLYPH[k], label: r.label || k, rule: r.shortLabel || '', color: r.color || '#5b6b7f' };
});
const _BST_REL_KEYS = ['absorptions', 'immunites', 'resistances', 'faiblesses'];

function _bstRelOf(c, tid) {
  return _BST_REL_SEG.find(s => s.k && (c[s.k] || []).includes(tid)) || _BST_REL_SEG.find(s => !s.k);
}
// Invariant : retire le type des QUATRE tableaux avant de l'ajouter à un seul.
function _bstSetRel(c, tid, key) {
  _BST_REL_KEYS.forEach(k => { c[k] = (Array.isArray(c[k]) ? c[k] : []).filter(x => x !== tid); });
  if (key) (c[key] = c[key] || []).push(tid);
  _bstQueueSave(c.id, { absorptions: c.absorptions, immunites: c.immunites, resistances: c.resistances, faiblesses: c.faiblesses });
}
// ── Défenses v3 : formes d'attaque + résistances d'état (champs optionnels) ──
// Stockage à part des relations de type : formesAttaque (objet par forme) et
// resistEtats (forme EXACTE des résistances d'état perso {t,k,label}).
const _bstFormOf = (c, k) => (c.formesAttaque || {})[k] || {};
function _bstSetForm(c, k, ax, v) {
  const all = { ...(c.formesAttaque || {}) };
  const o = { ...(all[k] || {}) };
  if (v) o[ax] = v; else delete o[ax];
  if (!o.toucher && !o.degats) delete all[k]; else all[k] = o;
  c.formesAttaque = all;
  _bstQueueSave(c.id, { formesAttaque: all });
}
const _bstEtatOf = (c, id) => (c.resistEtats || []).find(r => r.t === id)?.k || '';
function _bstSetEtatRel(c, id, v, label) {
  const l = (c.resistEtats || []).filter(r => r.t !== id);
  if (v) l.push({ t: id, k: v, label: label || id });
  c.resistEtats = l;
  _bstQueueSave(c.id, { resistEtats: l });
}
// Profil : efface puis réécrit les 3 axes. Ids résolus contre l'aventure (types +
// états) — un id absent de la liste de l'aventure est ignoré (pas de données mortes).
function _bstApplyProfil(c, i) {
  const p = PROFILS[i]; if (!p) return;
  const tset = new Set((STORE.damageTypes || []).map(t => t.id));
  const conds = STORE.conditions || [];
  const cset = new Set(conds.map(x => x.id));
  const keepT = arr => (Array.isArray(arr) ? arr : []).filter(id => tset.has(id));
  const t = p.types || {};
  c.absorptions = [];
  c.immunites   = keepT(t.immunites);
  c.resistances = keepT(t.resistances);
  c.faiblesses  = keepT(t.faiblesses);
  c.formesAttaque = p.formes ? jsonClone(p.formes) : {};
  c.resistEtats = Object.entries(p.etats || {}).filter(([id]) => cset.has(id))
    .map(([id, k]) => ({ t: id, k, label: conds.find(x => x.id === id)?.label || id }));
  _bstQueueSave(c.id, {
    absorptions: c.absorptions, immunites: c.immunites, resistances: c.resistances,
    faiblesses: c.faiblesses, formesAttaque: c.formesAttaque, resistEtats: c.resistEtats,
  });
  showNotif(`Profil « ${p.lbl} » appliqué`, 'success');
}

// Contenu de la section « Défenses » : types de dégâts + formes d'attaque + états.
function _renderDamageMatrixPanel(c, types) {
  types = types || [];
  const conds = STORE.conditions || [];
  const T = makeCreatureText({ damageTypes: types, conditions: conds });
  const typesX = types.map(t => ({ t, r: _bstRelOf(c, t.id) })).filter(x => x.r.k);
  const formsX = FORMS.map(f => ({ f, o: _bstFormOf(c, f.k) })).filter(x => x.o.toucher || x.o.degats);
  const etatsX = (c.resistEtats || []).filter(r => r.k);
  const n = typesX.length + formsX.length + etatsX.length;
  const head = `<div class="bst-sc-h"><b>Défenses</b>
    <em>${n ? `${fmtPlural(n, 'particularité')}` : 'standard'}</em></div>`;

  // Ajout d'une entrée via menu déroulant (＋). Opts vide = pas de menu.
  const addSel = (action, extra, opts, lbl) => opts.length
    ? `<select class="bst-def-add" data-bst-action="${action}" data-bst-on="change" data-id="${c.id}"${extra}><option value="">${lbl}</option>${opts.map(([k, l]) => `<option value="${_esc(k)}">${_esc(l)}</option>`).join('')}</select>` : '';

  const profs = `<div class="bst-def-profils"><span>Profil</span>${PROFILS.filter(p => p.types || p.etats || p.formes).map(p =>
    `<button type="button" class="bst-def-prof" data-bst-action="applyProfil" data-i="${PROFILS.indexOf(p)}" data-id="${c.id}">${_esc(p.lbl)}</button>`).join('')}<button type="button" class="bst-def-prof clr" data-bst-action="profClear" data-id="${c.id}">Effacer</button></div>`;

  // Libellés/indices calqués sur la maquette v6 (adjectif + règle courte).
  const REL_META = { immunites: ['Immunisée', 'aucun dégât'], resistances: ['Résiste', 'dégâts divisés par 2'], faiblesses: ['Faiblesse', 'dégâts doublés'], absorptions: ['Absorbe', 'ces dégâts la soignent'] };
  const ETAT_META = { imm: ['Immunisée', 'jamais affectée'], res: ['Résiste', 'avantage à son jet de sauvegarde'], vul: ['Vulnérable', 'désavantage à son jet de sauvegarde'] };

  // Types de dégâts : une ligne par relation, puces + menu d'ajout.
  const typeRows = _BST_REL_SEG.filter(s => s.k).map(s => {
    const list = (c[s.k] || []);
    const meta = REL_META[s.k] || [s.label, s.rule];
    const chips = list.map(id => `<span class="bst-def-chip2" style="--pc:${s.color}">${_esc(T.tl(id))}<button type="button" data-bst-action="relDel" data-id="${c.id}" data-t="${id}" aria-label="Retirer">×</button></span>`).join('');
    const add = addSel('relAdd', ` data-k="${s.k}"`, types.filter(t => !list.includes(t.id)).map(t => [t.id, t.label]), '＋');
    return `<div class="bst-def-rr"><div class="bst-def-rl2" style="--pc:${s.color}"><b>${_esc(meta[0])}</b><small>${_esc(meta[1])}</small></div><div class="bst-def-chips2">${chips}${add}</div></div>`;
  }).join('');

  // Formes d'attaque configurées (toucher + dégâts) + menu d'ajout.
  const configured = FORMS.filter(f => { const o = _bstFormOf(c, f.k); return o.toucher || o.degats; });
  const HIT_SEL = HIT_REL.map(r => ({ v: r.v, l: r.v === 'dis' ? 'désavantage' : r.v === 'adv' ? 'avantage' : 'normal' }));
  const DMG_SEL = DMG_REL.map(r => ({ v: r.v, l: r.v === 'imm' ? 'annulés' : r.v === 'res' ? '½' : r.v === 'vul' ? '×2' : 'normaux' }));
  const fsel = (f, ax, opts, cur) => `<select class="bst-def-fsel" data-bst-action="formSet" data-bst-on="change" data-id="${c.id}" data-f="${f.k}" data-ax="${ax}">${opts.map(r => `<option value="${r.v}"${(cur || '') === r.v ? ' selected' : ''}>${_esc(r.l)}</option>`).join('')}</select>`;
  const formRows = configured.map(f => {
    const o = _bstFormOf(c, f.k);
    const tou = f.hit ? `<span>toucher</span>${fsel(f, 'toucher', HIT_SEL, o.toucher)}` : '<span class="bst-def-na">jet de sauvegarde</span>';
    return `<div class="bst-def-fr2"><div class="bst-def-frm"><b>${f.ico} ${_esc(f.lbl)}</b><div class="bst-def-fs">${tou}<span>· dégâts</span>${fsel(f, 'degats', DMG_SEL, o.degats)}</div></div><button type="button" class="bst-def-fx2" data-bst-action="formDel" data-id="${c.id}" data-f="${f.k}" aria-label="Retirer">×</button></div>`;
  }).join('');
  const formAdd = addSel('formAdd', '', FORMS.filter(f => !configured.includes(f)).map(f => [f.k, `${f.ico} ${f.lbl}`]), '＋ Ajouter une règle');

  // États : une ligne par relation (Immunisée / Résiste / Vulnérable).
  const etatRows = ETAT_REL.filter(r => r.v).map(r => {
    const list = (c.resistEtats || []).filter(x => x.k === r.v);
    const chips = list.map(x => { const cd = conds.find(y => y.id === x.t); const lbl = cd ? `${cd.icon || ''} ${cd.label}` : (x.label || x.t); return `<span class="bst-def-chip2" style="--pc:${r.c}">${_esc(lbl)}<button type="button" data-bst-action="etatDel" data-id="${c.id}" data-t="${x.t}" aria-label="Retirer">×</button></span>`; }).join('');
    const add = addSel('etatAdd', ` data-k="${r.v}"`, conds.filter(cd => !list.some(x => x.t === cd.id)).map(cd => [cd.id, `${cd.icon || ''} ${cd.label}`]), '＋');
    const meta = ETAT_META[r.v] || [r.short || r.lbl, ''];
    return `<div class="bst-def-rr"><div class="bst-def-rl2" style="--pc:${r.c}"><b>${_esc(meta[0])}</b>${meta[1] ? `<small>${_esc(meta[1])}</small>` : ''}</div><div class="bst-def-chips2">${chips}${add}</div></div>`;
  }).join('');

  return head + profs
    + `<div class="bst-effects"><div><h4 class="bst-def-h">Types de dégâts</h4>${typeRows}</div><div>`
    + `<h4 class="bst-def-h">Formes d’attaque</h4>${formRows || `<p class="bst-def-none">Ex. une nuée : désavantage pour la toucher à distance.</p>`}<div class="bst-def-chips2" style="margin-top:6px">${formAdd}</div>`
    + `<h4 class="bst-def-h">États</h4>${conds.length ? etatRows : `<p class="bst-def-none">Bibliothèque d'états indisponible.</p>`}</div></div>`;
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// BANDEAU AVATARS â€” sÃ©lecteur de vue (MJ â†” joueur)
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
export async function renderBestiary() {
  // Page d'édition : le MJ lit la collection complète, pas l'index.
  useFullCollection('bestiary');
  const content = document.getElementById('main-content');
  content.innerHTML = `<div style="text-align:center;padding:3rem;color:var(--text-dim)"><div style="font-size:2rem">...</div></div>`;
  const target = consumeTargetEntity('bestiary');
  const targetId = target?.id || '';
  _pendingTargetBeastId = target?.id || _pendingTargetBeastId;

  const visit = ++_bstVisit;
  const scope = getCurrentAdventureId() + ':' + STATE.user?.uid + ':' + STATE.isAdmin;
  if (STORE.scope !== scope) {
    STORE.scope = scope;
    STORE.viewAsUid = STORE.activeId = null;
    STORE.role = STATE.isAdmin ? 'mj' : 'player';
    STORE.bestiaireId = 'main';
    STORE.searchVal = STORE.filterType = STORE.filterRang = STORE.filterPrep = '';
    STORE.damageTypes = STORE.conditions = null;
    STORE.playersList = [];
    _bstBulkMode = false;
    _bstBulkSelected.clear();
    _bstDrawer = _bstTraitEd = _bstDrawResult = null;
    _setBestiaryRanks();
  }

  // Admin : charger la liste des bestiaires disponibles
  if (STATE.isAdmin) {
    const meta = await getDocData('bestiary_meta', 'list');
    const list = meta?.list || [];
    if (!list.find(b => b.id === 'main')) list.unshift({ id:'main', label:'Bestiaire principal' });
    STORE.bestiaireList = list;

    // Liste des joueurs (uid + pseudo) pour la vue "bestiaire d'un joueur".
    // Source primaire : STATE.characters (dÃ©jÃ  chargÃ© via la page d'accueil).
    // Fallback : loadChars(null) si on arrive direct au bestiaire.
    let chars = STATE.characters;
    if (!chars || !chars.length) {
      try { chars = await loadChars(null); } catch { chars = []; }
    }
    // Portrait du PJ : mÃªme ordre de fallback que le VTT pour la cohÃ©rence.
    // Tout est dÃ©jÃ  en mÃ©moire (STATE.characters), aucune lecture Firestore en plus.
    const seen = new Map();
    // ItÃ¨re sur la liste triÃ©e â†’ le perso â˜… par dÃ©faut est rencontrÃ© en premier
    // pour chaque uid, et devient donc le "visage" du joueur.
    sortCharactersForDisplay(chars || []).forEach(c => {
      if (!c?.uid || c.uid === STATE.user?.uid) return;
      const pseudo = c.ownerPseudo || c.nom || c.uid;
      const photo  = c.photoURL || c.photo || c.avatar || c.portraitUrl || c.imageUrl || '';
      const existing = seen.get(c.uid);
      // Le premier rencontrÃ© (â˜… par dÃ©faut) gagne, sauf si lui n'a pas de photo
      // et qu'un autre en a une.
      if (!existing || (!existing.portraitUrl && photo)) {
        seen.set(c.uid, {
          uid:         c.uid,
          pseudo,
          charNom:     c.nom || '',
          portraitUrl: photo,
          initial:     (pseudo || '?').charAt(0).toUpperCase(),
        });
      }
    });
    STORE.playersList = [...seen.values()]
      .sort((a,b) => a.pseudo.localeCompare(b.pseudo, 'fr', { sensitivity:'base' }));
  }

  // Bestiaire actif â€” hydratÃ© depuis le cache TTL (instant si chaud) puis
  // tenu Ã  jour par le watch ci-dessous.
  const col = STORE.bestiaireId === 'main' ? 'bestiary' : `bestiary_${STORE.bestiaireId}`;
  STORE.currentCol = col;

  if (!STORE.damageTypes) STORE.damageTypes = await loadDamageTypes();
  // États : nécessaires à l'onglet « États » des Défenses (session-live via cache).
  if (!STORE.conditions) STORE.conditions = await loadConditionLibrary().catch(() => []);

  if (visit !== _bstVisit || STATE.currentPage !== 'bestiaire') return;
  const cachedCreatures = getCachedCollection(col);
  _bstApplyData(cachedCreatures || []);
  _bstWatchTracker();
  if (targetId && STORE.activeId === targetId) {
    _bstSyncRoute({ replace: true });
  } else if (!targetId) {
    const routeId = _bstRouteId();
    _pendingRouteBeastId = routeId || null;
    STORE.activeId = routeId && STORE.creatures.some(creature => creature.id === routeId && _bstCanShow(creature)) ? routeId : null;
    if (STORE.activeId) _pendingRouteBeastId = null;
  }
  _render();


  // â”€â”€ Abonnements temps rÃ©el â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  // Les noms 'bst-creatures'/'bst-tracker' sont rÃ©utilisÃ©s : si l'admin
  // switche de bestiaire/viewAs, watch() kill l'ancien listener et crÃ©e
  // le nouveau sur la bonne collection / doc.
  watchPageCollection('bst-creatures', col, 'bestiaire', data => {
    if (visit !== _bstVisit || _bstShouldSkipLiveRender()) return;
    _bstApplyData(data);
    if (_bstSig() === _bstRenderSig) return;
    _render();
  });

  watchPageDoc('bst-ranks', 'bestiary_meta', 'ranks', 'bestiaire', doc => {
    if (visit !== _bstVisit) return;
    _setBestiaryRanks(doc?.ranks);
    _render();
  });

}

// Applique une liste fraÃ®che Ã  STORE.creatures : filtre les `hidden` pour les
// joueurs et trie par ordre manuel puis par nom. Source unique utilisÃ©e par le watch et l'hydratation
// â€” toute logique de mise Ã  jour de la liste doit passer par ici.
function _bstApplyData(all) {
  const arr = all || [];
  STORE.creatures = (STATE.isAdmin ? [...arr] : arr.filter(c => !c.hidden))
    .sort(_bstCompareCreatures);
  const knownIds = new Set(STORE.creatures.map(creature => creature.id));
  if (STORE.activeId && !STORE.creatures.some(c => c.id === STORE.activeId && _bstCanShow(c))) STORE.activeId = null;
  [..._bstBulkSelected].forEach(id => { if (!knownIds.has(id)) _bstBulkSelected.delete(id); });
  if (!_isAdminView()) { _bstBulkMode = false; _bstBulkSelected.clear(); }
  if (_pendingTargetBeastId && STORE.creatures.some(c => c.id === _pendingTargetBeastId && _bstCanShow(c))) {
    STORE.activeId = _pendingTargetBeastId;
    STORE.searchVal = '';
    STORE.filterType = '';
    STORE.filterRang = '';
    _pendingTargetBeastId = null;
    _bstSyncRoute({ replace: true });
  }
  if (!_pendingTargetBeastId && _pendingRouteBeastId && STORE.creatures.some(c => c.id === _pendingRouteBeastId && _bstCanShow(c))) {
    STORE.activeId = _pendingRouteBeastId;
    _pendingRouteBeastId = null;
  }
}

// Re-charge STORE.creatures depuis loadCollection (cache TTL en mÃ©moire patchÃ© par
// addToCol/updateInCol/deleteFromCol, sinon IndexedDB Firestore). Sert Ã 
// rester cohÃ©rent juste aprÃ¨s une opÃ©ration CRUD, sans dÃ©pendre du timing du
// watch (qui peut Ãªtre skippÃ© si un input du panneau prÃ©cÃ©dent a le focus).
async function _bstHydrate() {
  const col = STORE.currentCol || 'bestiary';
  _bstApplyData(await loadCollection(col));
}

// â”€â”€ Drag & drop : ordre manuel partagÃ© â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function _installBestiaryClickGuard() {
  if (_bstClickGuardInstalled) return;
  _bstClickGuardInstalled = true;
  document.addEventListener('click', (e) => {
    if (!_bstDragBlockClick) return;
    e.stopPropagation();
    e.preventDefault();
  }, true);
}

function _finishBestiaryDrag() {
  document.body.classList.remove('bst-dragging');
  setTimeout(() => { _bstDragBlockClick = false; }, 350);
}

function _destroyBestiarySortable() {
  _bstSortable?.destroy();
  _bstSortable = null;
}

function _visibleBestiaryCardIds(grid) {
  return [...(grid || document).querySelectorAll('.bst-bc[data-beast-id]')]
    .filter(el => el.offsetParent !== null && el.style.display !== 'none')
    .map(el => el.dataset.beastId)
    .filter(Boolean);
}

function _mergeBestiaryVisibleOrder(visibleOrder) {
  const next = STORE.creatures.map(c => c.id);
  const visibleSet = new Set(visibleOrder);
  let i = 0;
  return next.map(id => visibleSet.has(id) ? visibleOrder[i++] : id);
}

async function _persistBestiaryManualOrder(visibleOrder) {
  if (!_canReorderBestiary() || visibleOrder.length !== STORE.creatures.length) return false;
  const col = STORE.currentCol || 'bestiary';
  const fullOrder = _mergeBestiaryVisibleOrder(visibleOrder);
  const orderById = new Map(fullOrder.map((id, idx) => [id, idx]));
  const saves = [];

  STORE.creatures = STORE.creatures.map(c => {
    const ordre = orderById.get(c.id);
    if (ordre === undefined) return c;
    if (Number(c.ordre) !== ordre) saves.push(updateInCol(col, c.id, { ordre }));
    return { ...c, ordre };
  }).sort(_bstCompareCreatures);

  if (!saves.length) return false;
  await Promise.all(saves);
  return true;
}

function _mountBestiarySortable() {
  _destroyBestiarySortable();
  if (!_canReorderBestiary()) return;

  const grid = document.querySelector('.bst-grid.bst-sortable');
  if (!grid) return;

  _installBestiaryClickGuard();
  _bstSortable = makeSortable(grid, {
    prefix: 'bst',
    animation: 120,
    draggable: '.bst-sortable-item',
    handle: '.bst-bc-drag',
    // Le filtre partagé contient `button`. Or une carte du bestiaire est elle-même
    // un bouton : Sortable remontait jusqu'à sa racine et annulait tout drag.
    filter: 'a, input, select, textarea, .btn, .btn-icon, [data-no-drag]',
    onStart: () => {
      document.body.classList.add('bst-dragging');
      _bstDragBlockClick = true;
    },
    onEnd: async (evt) => {
      if (evt.oldIndex === evt.newIndex && evt.from === evt.to) {
        _finishBestiaryDrag();
        return;
      }

      const visibleOrder = _visibleBestiaryCardIds(grid);
      _bstReordering = true;
      _finishBestiaryDrag();

      try {
        const changed = await _persistBestiaryManualOrder(visibleOrder);
        if (changed) showNotif('Ordre du bestiaire sauvegarde.', 'success');
        _render();
      } catch (err) {
        notifySaveError(err);
        await _bstHydrate();
        _render();
      } finally {
        _bstReordering = false;
      }
    },
  });
}

// Signature des donnÃ©es qui pilotent le rendu de la page (cartes + panneau
// joueur). Mise Ã  jour par _render Ã  la fin, comparÃ©e par les watchers
// onSnapshot avant de re-rendre : un fire qui n'apporte aucun changement
// (cache â†’ serveur, hydratation â†’ 1er fire) ne reconstruit pas le DOM et
// les cartes ne clignotent pas.
let _bstRenderSig = '';
// SÃ©rialisation stable (clÃ©s triÃ©es rÃ©cursivement) : Firestore renvoie les clÃ©s
// de map triÃ©es alphabÃ©tiquement alors que l'objet local est en ordre d'insertion.
// Sans Ã§a, l'Ã©cho d'une Ã©criture crÃ©ant de nouvelles clÃ©s (1re estimation saisie)
// produirait une signature diffÃ©rente â†’ _render() inutile â†’ scroll qui remonte.
function _stableStringify(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(_stableStringify).join(',') + ']';
  return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + _stableStringify(v[k])).join(',') + '}';
}
function _bstSig() { return JSON.stringify(STORE.creatures) + '|' + _stableStringify(STORE.tracker); }

// Ã‰vite d'Ã©craser une Ã©dition admin en cours : la fiche du panneau a des
// inputs/textarea avec auto-save debouncÃ© (_bstQueueSave 400ms). Si on
// re-render alors qu'un champ est focus, le curseur saute. On prÃ©fÃ¨re
// attendre le prochain snapshot (qui arrivera aprÃ¨s la sauvegarde).
function _bstShouldSkipLiveRender() {
  if (_bstReordering || document.body.classList.contains('bst-dragging')) return true;
  if (_bstHasPendingHere()) return true;
  const ae = document.activeElement;
  if (!ae) return false;
  const tag = ae.tagName;
  if (
    tag !== 'INPUT' &&
    tag !== 'TEXTAREA' &&
    tag !== 'SELECT' &&
    !ae.isContentEditable
  ) return false;
  const main = document.getElementById('main-content');
  return !!(main && main.contains(ae));
}

// â”€â”€ CrÃ©ation rapide d'une crÃ©ature sans modal â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
async function _bstCreateDraft() {
  if (!STATE.isAdmin) return;
  const col = STORE.currentCol || 'bestiary';
  const data = {
    nom: 'Nouvelle créature', emoji: '?', rang: _defaultRankId(),
    type: '', environnement: '', niveau: 0, dangerositeXp: 0,
    pvMax: 0, pmMax: 0, ca: 0, vitesse: 0, initiative: 0,
    force: 0, dexterite: 0, constitution: 0, intelligence: 0, sagesse: 0, charisme: 0,
    tokenW: 1, tokenH: 1, imageUrl: '', description: '',
    resistances: [], immunites: [], absorptions: [], faiblesses: [],
    armesNaturelles: [], actions: [], traits: [], butins: [],
    ordre: _bstNextOrderIndex(),
  };
  try {
    const newId = await addToCol(col, data);
    await _bstHydrate();
    STORE.activeId = newId;
    _bstSyncRoute();
    _render();
    setTimeout(() => {
      const nameInput = document.querySelector('.bst-pn-nm-input');
      nameInput?.focus();
      nameInput?.select();
    }, 50);
  } catch (e) { notifySaveError(e); }
};

let _bstRenderedActiveId = null;
let _bstCatalogScroll = 0;

// ══════════════════════════════════════════════════════════════════════════
// INTERACTION REFONTE — fiche à trous, menu contextuel, clavier, scroll-spy
// ══════════════════════════════════════════════════════════════════════════
let _bstInputBound = false;
let _bstEditingSlot = null;
let _bstToastT = null;

function _bstToast(msg) {
  const t = document.getElementById('bst-toast'); if (!t) return;
  t.textContent = msg; t.classList.add('on');
  clearTimeout(_bstToastT); _bstToastT = setTimeout(() => t.classList.remove('on'), 2100);
}

// Un trou du carnet : imprimé si rempli, pointillé cliquable sinon.
function _bstSlot(cid, key, scope, opts = {}) {
  const v = _bstGetSlot(cid, key, scope);
  const filled = _bstHasSlotValue(cid, key, scope);
  const certain = filled && _bstIsCertain(cid, key, scope);
  const cls = ['bst-slot', filled ? 'full' : '', opts.wide ? 'wide' : '', opts.strong ? 'strong' : ''].filter(Boolean).join(' ');
  const status = certain ? 'Sûr' : 'À confirmer';
  return `<span class="bst-slot-field${opts.wide ? ' wide' : ''}${filled ? (certain ? ' is-sure' : ' is-unsure') : ''}">
    <span class="${cls}" role="button" tabindex="0" data-slot-key="${_esc(key)}" data-scope="${scope}" data-cid="${_esc(cid)}" data-val="${_esc(v)}" data-ph="${_esc(opts.ph || '')}"${opts.multiline ? ' data-ml="1"' : ''}>${filled ? _esc(v) : _esc(opts.hole || '?')}</span>
    ${filled && !opts.noCert ? `<button type="button" class="bst-cert-toggle" data-bst-action="toggleCertainty" data-id="${_esc(cid)}" data-key="${_esc(key)}" data-scope="${scope}" aria-label="${certain ? 'Marquer cette estimation comme incertaine' : 'Marquer cette estimation comme sûre'}" aria-pressed="${certain}" title="${status} — cliquer pour changer">${certain ? '✓' : '?'}</button>` : ''}
  </span>`;
}
// Transforme un trou en input, valide/annule, saute au suivant.
function _bstSlotOpen(el) {
  if (_bstEditingSlot || !el || !_bstTrackerLoaded || _isAdminView()) return;
  const editing = _bstTrackerRequest;
  const { cid, slotKey, scope, val, ph, ml } = el.dataset;
  _bstEditingSlot = el;
  el.innerHTML = ml
    ? `<textarea class="bst-slotin bst-slotin-ml" rows="2" placeholder="${_esc(ph || '')}">${_esc(val || '')}</textarea>`
    : `<input class="bst-slotin" value="${_esc(val || '')}" placeholder="${_esc(ph || '')}">`;
  const inp = el.firstElementChild; inp.focus(); inp.select();
  let done = false;
  const panelSlot = () => document.querySelector('.bst-panel-slot');
  // _syncActivePanel conserve la position de lecture de la fiche.
  const finish = (next) => {
    if (done || editing !== _bstTrackerRequest || STATE.currentPage !== 'bestiaire') return;
    done = true;
    _bstEditingSlot = null;
    const v = inp.value;
    if (scope === 'stat' && (parseInt(v) || 0) !== (parseInt(val) || 0)) _bstSetStat(cid, slotKey, v);
    else if (scope !== 'stat' && v !== val) _bstSetDeduction(cid, slotKey, v);
    const slots = panelSlot() ? [...panelSlot().querySelectorAll('.bst-slot')] : [];
    const idx = slots.indexOf(el);
    _syncActivePanel();          // reflète valeur + ligne .done + anneau + compteur
    _bstReplaceCard(cid);        // anneau de carnet sur la vignette
    if (next) {
      const l2 = panelSlot() ? [...panelSlot().querySelectorAll('.bst-slot')] : [];
      const nx = l2[idx + 1] || l2[0];
      if (nx) _bstSlotOpen(nx);
    }
  };
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') { e.preventDefault(); finish(true); }
    else if (e.key === 'Enter' && ml && (e.ctrlKey || e.metaKey)) { e.preventDefault(); finish(false); }
    else if (e.key === 'Enter' && !ml) { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); done = true; _bstEditingSlot = null; _syncActivePanel(); }
  });
  inp.addEventListener('blur', () => setTimeout(() => finish(false), 0));
}

// ── Menu contextuel ─────────────────────────────────────────────────────────
function _bstOpenCtx(x, y, c) {
  const m = document.getElementById('bst-ctx'); if (!m) return;
  const admin = _isAdminView();
  m.innerHTML = `<div class="bst-ctx-h"><b>${_esc(c.nom || '?')}</b>${_esc(_rankStyle(c.rang || _defaultRankId()).label)}</div>
    <button type="button" data-bst-action="open" data-id="${_esc(c.id)}"><i>›</i>Ouvrir la fiche</button>
    ${admin ? `
      <button type="button" data-bst-action="openImage" data-id="${_esc(c.id)}"><i>▣</i>${c.imageUrl ? 'Changer' : 'Ajouter'} l'illustration</button>
      ${c.imageUrl ? `<button type="button" data-bst-action="removeImage" data-id="${_esc(c.id)}"><i>▢</i>Retirer l'illustration</button>` : ''}
      <button type="button" data-bst-action="duplicateBeast" data-id="${_esc(c.id)}"><i>⧉</i>Dupliquer</button>
      <button type="button" data-bst-action="quickToggleHidden" data-id="${_esc(c.id)}"><i>${c.hidden ? '◉' : '◒'}</i>${c.hidden ? 'Rendre visible' : 'Cacher aux joueurs'}</button>
      <hr><button type="button" class="dngr" data-bst-action="deleteBeast" data-id="${_esc(c.id)}"><i>⌫</i>Supprimer</button>`
    : `<button type="button" data-bst-action="clearCarnet" data-id="${_esc(c.id)}"><i>⌫</i>Effacer mes notes</button>`}`;
  m.classList.add('on');
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, window.innerWidth - r.width - 10) + 'px';
  m.style.top = Math.min(y, window.innerHeight - r.height - 10) + 'px';
}
function _bstCloseCtx() { document.getElementById('bst-ctx')?.classList.remove('on'); }
function _bstClearCarnet(id) {
  if (!_bstTrackerLoaded || _isAdminView()) return;
  delete STORE.tracker[id];
  _saveTracker();
  _bstToast('Notes effacées');
  _syncActivePanel(); _bstReplaceCard(id);
}

// ── Sommaire collant (scroll-spy) ────────────────────────────────────────────
function _bstSpy() {
  const body = document.querySelector('.bst-pn-b'); if (!body) return;
  const secs = [...body.querySelectorAll('.bst-sc[id]:not(#s-desc)')];
  let cur = secs[0];
  if (body.scrollTop && body.scrollTop + body.clientHeight >= body.scrollHeight - 2) cur = secs.at(-1);
  else secs.forEach(s => { if (s.offsetTop - body.scrollTop <= 24) cur = s; });
  document.querySelectorAll('.bst-pnav button').forEach(button => {
    const on = button.dataset.bstSec === cur?.id;
    if (button.classList.toggle('on', on)) button.setAttribute('aria-current', 'location');
    else button.removeAttribute('aria-current');
  });
}
function _bstBindPanelSpy() {
  const body = document.querySelector('.bst-pn-b');
  if (!body || body._spyBound) return;
  body._spyBound = true;
  body.addEventListener('scroll', _bstSpy, { passive: true });
  _bstSpy();
}
function _bstScrollToSection(id) {
  const t = document.getElementById(id), body = document.querySelector('.bst-pn-b');
  if (t && body) body.scrollTo({ top:id === 's-stats' ? 0 : t.offsetTop - 8,
    behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
}

// ── Listeners globaux (installés une fois) ───────────────────────────────────
function _bstInstallInput() {
  if (_bstInputBound) return;
  _bstInputBound = true;
  const inPage = () => !!document.getElementById('bst-root');

  document.addEventListener('click', (e) => {
    if (!inPage()) return;
    const ctx = document.getElementById('bst-ctx');
    if (ctx?.classList.contains('on')) {
      if (!e.target.closest('#bst-ctx')) _bstCloseCtx();
      else setTimeout(_bstCloseCtx, 0);   // laisse l'action data-bst-action s'exécuter
    }
    document.querySelectorAll('.bst-asp[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; });
    const slot = e.target.closest?.('.bst-slot');
    if (slot && !_isAdminView()) { _bstSlotOpen(slot); return; }
    const sec = e.target.closest?.('[data-bst-sec]');
    if (sec) { _bstScrollToSection(sec.dataset.bstSec); return; }
  });

  document.addEventListener('contextmenu', (e) => {
    if (!inPage()) return;
    const bc = e.target.closest?.('.bst-bc'); if (!bc) return;
    e.preventDefault();
    const c = STORE.creatures.find(x => x.id === bc.dataset.id);
    if (c) _bstOpenCtx(e.clientX, e.clientY, c);
  });

  document.addEventListener('keydown', (e) => {
    if (!inPage() || _bstEditingSlot || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey
        || document.querySelector('#modal-overlay.show, #pp-lightbox')) return;
    const slot = e.target.closest?.('.bst-slot');
    if (slot && !_isAdminView()) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); _bstSlotOpen(slot); }
      else if (e.key === 'Escape') slot.blur();
      return;
    }
    const inField = isTypingTarget(e.target);
    const search = document.getElementById('bst-search');
    if (e.key === '/' && !inField) { e.preventDefault(); search?.focus(); search?.select(); return; }
    if (e.key === 'Escape') {
      if (inField) { e.target.blur(); return; }
      if (document.getElementById('bst-ctx')?.classList.contains('on')) { _bstCloseCtx(); return; }
      if (_bstBulkMode) { _bstBulkMode = false; _bstBulkSelected.clear(); _render(); return; }
      if (_bstDrawer) { bstHandlers.drawerBack(); return; }
      if (STORE.activeId) _bstClose();
      return;
    }
    if (inField || (e.target !== document.body && !e.target.matches('.bst-bc'))) return;
    if (!['ArrowRight', 'ArrowLeft', 'ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) return;
    const cards = [...document.querySelectorAll('.bst-bc')];
    if (!cards.length) return;
    const focused = cards.indexOf(e.target);
    if (e.key === 'Enter' || e.key === ' ') {
      if (focused >= 0) { e.preventDefault(); bstHandlers.open(cards[focused]); }
      return;
    }
    const grid = document.querySelector('.bst-grid');
    const cols = Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').length);
    const step = { ArrowRight:1, ArrowLeft:-1, ArrowDown:cols, ArrowUp:-cols }[e.key];
    e.preventDefault();
    const current = focused >= 0 ? focused : cards.findIndex(card => card.dataset.id === STORE.activeId);
    const next = cards[current < 0 ? 0 : current + step];
    if (!next) return;
    if (STORE.activeId && !_bstBulkMode && !_bstDrawer && STORE.activeId !== next.dataset.id) {
      _bstOpen(next.dataset.id, { replace:true });
    }
    next.focus();
  });
}

function _bstBulkItems() {
  return STORE.creatures.filter(creature => _bstBulkSelected.has(creature.id));
}

function _bstBulkBarHtml(filtered) {
  if (!_isAdminView() || !_bstBulkMode) return '';
  const selected = _bstBulkItems();
  const count = selected.length;
  const allHidden = count > 0 && selected.every(creature => !!creature.hidden);
  return `<div class="bst-bulkbar" role="region" aria-label="Actions groupées du bestiaire">
    <strong>${count} sélectionnée${count !== 1 ? 's' : ''}</strong>
    <button type="button" class="bst-bulklink" data-bst-action="bulkSelectFiltered"${filtered.length ? '' : ' disabled'}>Tout ce filtre (${filtered.length})</button>
    ${count ? '<button type="button" class="bst-bulklink" data-bst-action="bulkClear">Effacer</button>' : ''}
    <span></span>
    <select data-bst-action="bulkRank" data-bst-on="change" aria-label="Changer le rang des créatures sélectionnées"${count ? '' : ' disabled'}>
      <option value="">Changer le rang…</option>
      ${BESTIARY_RANKS.map(rank => `<option value="${_esc(rank.id)}">${_esc(rank.label)}</option>`).join('')}
    </select>
    <button type="button" class="bst-pill" data-bst-action="bulkVisibility"${count ? '' : ' disabled'}>${allHidden ? '◉ Rendre visibles' : '◉ Cacher aux joueurs'}</button>
  </div>`;
}

function _bstToggleBulkItem(id) {
  if (!_bstBulkMode || !id) return;
  if (_bstBulkSelected.has(id)) _bstBulkSelected.delete(id);
  else _bstBulkSelected.add(id);
  _render();
}

function _bstDropPendingField(id, field) {
  const key = _bstPendingKey(id);
  const pending = _bstPending.get(key)?.patch;
  if (!pending || !(field in pending)) return;
  delete pending[field];
  if (!Object.keys(pending).length) _bstPending.delete(key);
}

async function _bstApplyBulk(field, value, successMessage) {
  const selected = _bstBulkItems();
  if (!_isAdminView() || !selected.length) return;
  const col = STORE.currentCol || 'bestiary';
  const previous = selected.map(creature => ({
    id: creature.id,
    value: field === 'hidden' ? !!creature.hidden : (creature[field] || _defaultRankId()),
  }));
  selected.forEach(creature => _bstDropPendingField(creature.id, field));
  const updates = selected.map(creature => ({ col, id: creature.id, data: { [field]: value } }));
  try {
    for (let index = 0; index < updates.length; index += 450) {
      await batchUpdateInCol(updates.slice(index, index + 450));
    }
    selected.forEach(creature => { creature[field] = value; });
    _bstBulkSelected.clear();
    showNotif(successMessage(selected.length), 'success', {
      duration: 8000,
      action: {
        label: '↶ Annuler',
        onClick: async () => {
          const reverse = previous.map(entry => ({ col, id: entry.id, data: { [field]: entry.value } }));
          for (let index = 0; index < reverse.length; index += 450) {
            await batchUpdateInCol(reverse.slice(index, index + 450));
          }
          if ((STORE.currentCol || 'bestiary') === col) {
            previous.forEach(entry => {
              const creature = STORE.creatures.find(candidate => candidate.id === entry.id);
              if (creature) creature[field] = entry.value;
            });
            if (document.getElementById('bst-root')) _render();
          }
          showNotif('Action groupée annulée.', 'success');
        },
      },
    });
    _render();
  } catch (error) {
    notifySaveError(error);
  }
}

function _bstPrepBar(pool, admin) {
  const tabs = admin
    ? [['', 'Tout'], ['todo', 'À compléter'], ['ready', 'Prêtes'], ['hidden', 'Masquées']]
    : [['', 'Tout'], ['noted', 'Annotées'], ['unknown', 'À découvrir']];
  return `<nav class="bst-prep" aria-label="${admin ? 'Préparation' : 'Carnet'}">${tabs.map(([value, label]) => {
    const count = value ? pool.filter(c => _beastMatchesPrep(c, value)).length : pool.length;
    return `<button type="button" data-bst-action="setPrep" data-prep="${value}" aria-pressed="${STORE.filterPrep === value}">${label} <b>${count}</b></button>`;
  }).join('')}</nav>`;
}

// Rafraîchir le statut, les compteurs et, si nécessaire, les résultats
// sans recréer la fiche ni interrompre la saisie.
function _bstRefreshStatus() {
  const root = document.getElementById('bst-root');
  if (!root || STATE.currentPage !== 'bestiaire') return;
  const admin = _isAdminView();
  const pool = STORE.creatures.filter(_bstCanShow);
  const c = pool.find(item => item.id === STORE.activeId);
  const warnings = root.querySelector('[data-bst-checks]');
  if (warnings && admin && c) warnings.innerHTML = _bstCheckList(c);
  const filters = root.querySelector('.bst-prep');
  if (filters) filters.outerHTML = _bstPrepBar(pool, admin);
  if (STORE.filterPrep || STORE.filterType || STORE.filterRang || STORE.searchVal) _bstRefreshResults(true);
  else if (c) _bstReplaceCard(c.id);
}

function _bstCheckList(c) {
  const alerts = _beastAlerts(c);
  if (!alerts.length) return '';
  const names = { name:'Nom', pv:'PV', ca:'CA', actions:'Attaque ou action', image:'Illustration', loot:'Butin' };
  return `<div class="bst-warns"><b>À vérifier</b>${alerts.map(a => `<span class="${a.level === 'hard' ? 'hard' : ''}">${_esc(names[a.key] || a.label)}</span>`).join('')}</div>`;
}

function _render() {
  const content = document.getElementById('main-content');

  const lastLedger = content.querySelector('.bst-ledger');
  const ledgerTop = lastLedger?.scrollTop || 0;
  if (!lastLedger) _bstCatalogScroll = 0;
  const sameActive = STORE.activeId && STORE.activeId === _bstRenderedActiveId;
  const prevSlotTop = sameActive ? (content.querySelector('.bst-pn-b')?.scrollTop || 0) : 0;
  const prevContentTop = sameActive ? (content.scrollTop || 0) : 0;
  const prevWinTop = sameActive ? (window.scrollY || 0) : 0;
  const focusState = _bstCaptureFocusState(content);

  const admin = _isAdminView();
  const pool = STORE.creatures.filter(c => admin || !c.hidden);
  const allTypes = [...new Set(pool.map(c => c.type || '').filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
  const filtered = STORE.creatures.filter(c => _beastMatchesFilters(c));
  const hasFilters = Boolean(STORE.searchVal || STORE.filterType || STORE.filterRang || STORE.filterPrep);
  const canReorder = _canReorderBestiary();
  const byRang = Object.fromEntries(BESTIARY_RANKS.map(r => [r.id, 0]));
  pool.forEach(c => { const r = RANG_STYLE[c.rang] ? c.rang : _defaultRankId(); byRang[r] = (byRang[r] || 0) + 1; });

  const scopeSel = STATE.isAdmin ? `<div class="bst-scope"><small>Recueil</small>
    <select data-bst-action="selectBest" data-bst-on="change" aria-label="Recueil">
      ${(STORE.bestiaireList || [{ id: 'main', label: 'Bestiaire principal' }]).map(b => `<option value="${_esc(b.id)}"${b.id === STORE.bestiaireId ? ' selected' : ''}>${_esc(b.label)}</option>`).join('')}
      <option value="__new__">+ Nouveau recueil…</option>
    </select></div>` : '';
  const roleSeg = STATE.isAdmin ? `<div class="bst-segm">
    <button type="button" data-bst-action="setRole" data-role="mj" class="${STORE.role !== 'player' ? 'on' : ''}">Vue MJ</button>
    <button type="button" data-bst-action="setRole" data-role="player" class="${STORE.role === 'player' ? 'on' : ''}">Vue joueur</button>
  </div>` : '';
  const cur = STORE.playersList.find(p => p.uid === STORE.viewAsUid) || null;
  const asPlayerSel = (STATE.isAdmin && STORE.role === 'player' && STORE.playersList.length) ? `
    <details class="bst-asp">
      <summary class="bst-asp-btn">${_bstPlayerAvatar(cur)}<span>${cur ? `Carnet de ${_esc(cur.pseudo)}` : 'Mon propre carnet'}</span><i>▾</i></summary>
      <div class="bst-asp-pop">
        <button type="button" data-bst-action="pickPlayer" data-uid=""${!cur ? ' class="on"' : ''}>${_bstPlayerAvatar(null)}<span>Mon propre carnet</span></button>
        ${STORE.playersList.map(p => `<button type="button" data-bst-action="pickPlayer" data-uid="${_esc(p.uid)}"${p.uid === STORE.viewAsUid ? ' class="on"' : ''}>${_bstPlayerAvatar(p)}<span>Carnet de ${_esc(p.pseudo)}</span></button>`).join('')}
      </div>
    </details>` : '';
  const headActs = admin ? `
    <button type="button" class="bst-pill" data-action="openBestiaryRanksAdmin">Rangs</button>
    <button type="button" class="bst-pill" data-bst-action="exportBeasts">Exporter</button>
    <button type="button" class="bst-pill${_bstBulkMode ? ' is-on' : ''}" data-bst-action="bulkMode" aria-pressed="${_bstBulkMode}">${_bstBulkMode ? '✓ Terminer' : 'Sélectionner'}</button>
    <button type="button" class="bst-pill go" data-bst-action="createDraft">+ Créature</button>` : '';

  const rangSeg = `<select class="bst-fsel${STORE.filterRang ? ' on' : ''}" data-bst-action="setRang" data-bst-on="change" aria-label="Rang">
    <option value="">Tous les rangs</option>
    ${BESTIARY_RANKS.map(r => `<option value="${_esc(r.id)}"${STORE.filterRang === r.id ? ' selected' : ''}>${_esc(r.plural || r.label)} (${byRang[r.id] || 0})</option>`).join('')}
  </select>`;
  const typeSel = `<select class="bst-fsel${STORE.filterType ? ' on' : ''}" data-bst-action="setType" data-bst-on="change" aria-label="Type">
    <option value="">Tous les types</option>
    ${allTypes.map(t => `<option value="${_esc(t)}"${_norm(t) === _norm(STORE.filterType) ? ' selected' : ''}>${_esc(t)}</option>`).join('')}
  </select>`;

  const searchField = `<div class="bst-srch">
    <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-4.3-4.3"/></svg>
    <input type="text" id="bst-search" aria-label="Chercher une créature" placeholder="${admin ? 'Nom, type, capacité, butin…' : 'Nom, type, observation…'}" value="${_esc(STORE.searchVal)}" autocomplete="off" data-bst-action="search" data-bst-on="input">
    ${_bstSearchAffordanceHtml()}
  </div>`;

  content.innerHTML = `
  <div class="bst-root${admin ? ' is-master' : ' is-journal'}" id="bst-root">
    <header class="bst-top">
      <div class="bst-top-row">
        ${scopeSel}${roleSeg}${asPlayerSel}
        ${admin ? `<div class="bst-headacts">${headActs}</div>` : `<div class="bst-journal-label">${_isViewingPlayer() ? 'Modifications dans le carnet du joueur' : 'Mon carnet de terrain'}</div>`}
      </div>
      <div class="bst-fbar">
        ${searchField}${rangSeg}${typeSel}${_bstPrepBar(pool, admin)}
      </div>
    </header>
    ${_bstBulkBarHtml(filtered)}
    <div class="bst-main ${STORE.activeId ? '' : 'solo'}" id="bst-main">
      <section class="bst-ledger" aria-label="Catalogue des créatures">
        <div class="bst-result-info">${_bstFilterCountHtml(filtered.length,hasFilters)}</div>
        <div class="bst-grid${canReorder ? ' bst-sortable' : ''}">${_bstGridHtml(filtered,canReorder,admin)}</div>
      </section>
      <aside class="bst-panel-slot" id="bst-panel-slot" aria-label="Fiche de créature">${STORE.activeId ? _renderPanel(STORE.creatures.find(c => c.id === STORE.activeId)) : ''}</aside>
    </div>
    <footer class="bst-gridnote">${_bstGridnoteHtml(admin,canReorder,hasFilters)}</footer>
    <div class="bst-ctx" id="bst-ctx"></div>
    <div class="bst-toast" id="bst-toast"></div>
  </div>`;

  _mountBestiarySortable();
  _bstInstallInput();
  _bstBindPanelSpy();
  content.querySelector('.bst-ledger').scrollTop = ledgerTop;
  _bstPositionList(!!STORE.activeId && !sameActive);

  if (sameActive) {
    _bstSetPanelScroll(prevSlotTop);
    if (prevContentTop) content.scrollTop = prevContentTop;
    if (prevWinTop) window.scrollTo(0, prevWinTop);
  }
  _bstSpy();
  _bstRestoreFocusState(content, focusState);
  _bstRenderedActiveId = STORE.activeId;
  _bstRenderSig = _bstSig();
}

// Morceaux de la barre de filtres / grille, partagés par _render et par la mise
// à jour ciblée de la recherche (_bstRefreshResults).
function _bstSearchAffordanceHtml() {
  return STORE.searchVal ? `<button type="button" class="clr" data-bst-action="clearSearch" title="Effacer">×</button>` : `<kbd>/</kbd>`;
}
function _bstFilterCountHtml(count, hasFilters) {
  return `<span class="bst-fcnt" aria-live="polite">${count} créature${count > 1 ? 's' : ''}</span>${hasFilters ? '<button type="button" class="bst-freset" data-bst-action="resetFilters">Tout afficher</button>' : ''}`;
}
function _bstGridnoteHtml(admin, canReorder, hasFilters) {
  const hint = canReorder ? 'Glisser pour réordonner' : admin && hasFilters ? 'Enlève les filtres pour réordonner' : '';
  return `<span><kbd>/</kbd> Rechercher</span><span><kbd>↑</kbd><kbd>↓</kbd> Parcourir</span><span><kbd>Échap</kbd> Retour</span>
    <span>${admin ? hint : 'Sélectionne un champ pour noter une observation.'}</span>`;
}
function _bstGridHtml(filtered, canReorder, admin) {
  return filtered.length
    ? filtered.map(c => _renderCard(c, canReorder)).join('')
    : `<div class="bst-emptyg"><b>${STORE.creatures.length ? 'Aucun résultat' : 'Recueil vide'}</b>${STORE.searchVal ? `Rien ne correspond à « ${_esc(STORE.searchVal)} ».` : (admin ? 'Ajoute une créature pour commencer.' : 'Reviens quand tu auras rencontré des créatures.')}</div>`;
}

// Replace le corps de la fiche à une position SANS l'animation
// `scroll-behavior: smooth` du panneau (sinon il repart du haut puis redescend).
function _bstSetPanelScroll(top) {
  const body = document.querySelector('.bst-pn-b');
  if (!body || !top) return;
  body.style.scrollBehavior = 'auto';
  body.scrollTop = top;
  body.style.scrollBehavior = '';
}

function _bstCaptureFocusState(root) {
  const el = document.activeElement;
  if (!root || !el || !root.contains(el)) return null;
  if (!el.matches?.('input, textarea, select, [contenteditable="true"]')) return null;
  const esc = (value) => globalThis.CSS?.escape
    ? globalThis.CSS.escape(String(value))
    : String(value).replace(/["\\]/g, '\\$&');
  const selector = [
    el.dataset?.bstAction ? `[data-bst-action="${esc(el.dataset.bstAction)}"]` : '',
    el.dataset?.id ? `[data-id="${esc(el.dataset.id)}"]` : '',
    el.dataset?.field ? `[data-field="${esc(el.dataset.field)}"]` : '',
    el.dataset?.key ? `[data-key="${esc(el.dataset.key)}"]` : '',
    el.dataset?.type ? `[data-type="${esc(el.dataset.type)}"]` : '',
    el.dataset?.f ? `[data-f="${esc(el.dataset.f)}"]` : '',
    el.id ? `#${esc(el.id)}` : '',
  ].filter(Boolean).join('');
  const matches = selector ? [...root.querySelectorAll(selector)] : [];
  return {
    selector,
    index: Math.max(0, matches.indexOf(el)),
    value: 'value' in el ? el.value : '',
    start: Number.isFinite(el.selectionStart) ? el.selectionStart : null,
    end: Number.isFinite(el.selectionEnd) ? el.selectionEnd : null,
  };
}

function _bstRestoreFocusState(root, state) {
  if (!root || !state?.selector) return;
  const matches = [...root.querySelectorAll(state.selector)];
  const el = matches[state.index] || matches[0];
  if (!el) return;
  if ('value' in el && state.value !== undefined) el.value = state.value;
  el.focus?.({ preventScroll: true });
  if (state.start !== null && typeof el.setSelectionRange === 'function') {
    try { el.setSelectionRange(state.start, state.end ?? state.start); } catch { /* input sans sélection (type number…) */ }
  }
}

// â”€â”€ Card crÃ©ature â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function _renderCard(c, sortable = _canReorderBestiary()) {
  const rs = _rankStyle(c.rang || _defaultRankId());
  const admin = _isAdminView();
  const hard = admin ? _beastHardAlerts(c) : [];
  const pct = admin ? 0 : _bstCarnetPct(c).pct;
  const sub = [c.type, c.environnement].filter(Boolean).join(' · ') || 'Sans classification';
  const isActive = c.id === STORE.activeId;
  return `<article class="bst-bc${isActive ? ' on' : ''}${c.hidden && admin ? ' hid' : ''}${_bstBulkMode ? ' is-bulk' : ''}${_bstBulkSelected.has(c.id) ? ' is-selected' : ''}${sortable ? ' bst-sortable-item' : ''}"
    style="--rc:${rs.color}" data-beast-id="${_esc(c.id)}" data-bst-action="open" data-id="${_esc(c.id)}"
    ${_bstBulkMode ? '' : `data-nav-page="bestiaire" data-nav-sub="${_esc(c.id)}"`} role="button" aria-current="${isActive}" tabindex="0" aria-label="${_bstBulkMode ? 'Sélectionner' : 'Ouvrir'} ${_esc(c.nom || 'cette créature')}">
    <span class="bst-bc-m">
      ${c.imageUrl ? `<img src="${_esc(c.imageUrl)}" alt="" loading="lazy" decoding="async">` : `<span class="bst-bc-e">${_esc(c.emoji || (c.nom || '?').charAt(0))}</span>`}
      ${admin && _bstBulkMode ? `<button type="button" class="bst-bc-select${_bstBulkSelected.has(c.id) ? ' on' : ''}" data-bst-action="bulkToggle" data-id="${_esc(c.id)}" aria-pressed="${_bstBulkSelected.has(c.id)}" aria-label="${_bstBulkSelected.has(c.id) ? 'Retirer' : 'Ajouter'} ${_esc(c.nom || 'cette créature')} de la sélection">${_bstBulkSelected.has(c.id) ? '✓' : ''}</button>` : ''}
      <span class="bst-bc-flags">
        ${hard.length ? `<span class="bst-bc-flag warn" title="${_esc(hard.map(a => a.label).join(' · '))}">!</span>` : ''}
        ${c.hidden && admin ? `<span class="bst-bc-flag eye" title="Cachée aux joueurs">Masquée</span>` : ''}
      </span>
      ${c.niveau ? `<span class="bst-bc-lv">Niv. ${_esc(c.niveau)}</span>` : ''}
      ${!admin ? _bstRing(pct) : ''}
    </span>
    <span class="bst-bc-b">
      <span class="bst-bc-n"><i></i><span class="bst-bc-name">${_bstHighlight(c.nom || '?')}</span>${sortable ? `<span class="bst-bc-drag" title="Glisser pour déplacer" aria-hidden="true">⠿</span>` : ''}</span>
      <span class="bst-bc-t">${_esc(sub)}</span>
      <span class="bst-bc-data"><span>${_esc(rs.label)}</span>${admin
        ? `<small>PV <b>${_esc(c.pvMax ?? '—')}</b></small><small>CA <b>${_esc(c.ca ?? '—')}</b></small>`
        : `<small>${pct ? `${pct} % du carnet` : 'À découvrir'}</small>`}</span>
    </span>
  </article>`;
}
function _bstPanelShell(c, rs, sections, identity, overview, body, admin = false) {
  const name = _esc(c.nom || 'Créature');
  const id = _esc(c.id);
  const art = c.imageUrl
    ? `<button type="button" class="bst-zoom" data-bst-action="preview" data-id="${id}" aria-label="Agrandir l’illustration de ${name}"><img src="${_esc(c.imageUrl)}" alt="${name}" decoding="async"></button>`
    : admin
      ? `<input class="bst-pn-e-in" value="${_esc(c.emoji || '')}" maxlength="8" placeholder="${name.charAt(0)}" data-bst-action="update" data-bst-on="input" data-id="${id}" data-field="emoji" aria-label="Symbole de la créature">`
      : `<span class="bst-bc-e">${_esc(c.emoji || (c.nom || '?').charAt(0))}</span>`;
  return `<div class="bst-pn" style="--rc:${rs.color}">
    <div class="bst-navline">
      <button type="button" class="bst-back" data-bst-action="close" title="Retour au catalogue (Échap)" aria-label="Retour au catalogue">
        <svg viewBox="0 0 24 24"><path d="M20 12H4m7-7-7 7 7 7"/></svg><span>Catalogue</span>
      </button>
      <nav class="bst-pnav" aria-label="Sections de la fiche">${sections.map(([key, label]) => `<button type="button" data-bst-sec="${key}">${label}</button>`).join('')}</nav>
      <div class="bst-step">
        <button type="button" data-bst-action="step" data-step="-1" aria-label="Créature précédente" title="Créature précédente"><svg viewBox="0 0 24 24"><path d="m15 6-6 6 6 6"/></svg></button>
        <button type="button" data-bst-action="step" data-step="1" aria-label="Créature suivante" title="Créature suivante"><svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg></button>
      </div>
    </div>
    <div class="bst-pn-b">
      <div class="bst-intro">
        <div class="bst-art"><div class="bst-art-frame">${art}</div>
          ${admin ? `<button type="button" class="bst-pn-imgedit" data-bst-action="openImage" data-id="${id}">${c.imageUrl ? 'Modifier l’image' : 'Ajouter une image'}</button>` : ''}
        </div>
        <div class="bst-specimen">${identity}${overview}</div>
      </div>
      ${body}
    </div>
  </div>`;
}

function _renderPanel(c) {
  if (!_bstCanShow(c)) return '';
  const rs = _rankStyle(c.rang || _defaultRankId());

  // MJ : panneau entièrement éditable (auto-save Firestore)
  if (_isAdminView()) return _renderPanelAdmin(c, rs);

  // ── Vue joueur : fiche à trous ──────────────────────────────────────────
  const cid = c.id;
  const k = _bstCarnetPct(c);
  const kc = _bstCarnetColor(k.pct);
  const C = 2 * Math.PI * 17.25;
  const armes = Array.isArray(c.armesNaturelles) ? c.armesNaturelles : [];
  const acts = Array.isArray(c.actions) ? c.actions : [];
  const traits = Array.isArray(c.traits) ? c.traits : [];
  const butins = Array.isArray(c.butins) ? c.butins : [];
  const hasOr = String(c.or || '').trim().length > 0;
  const STAT = [['pv', 'PV', 'pvActuel'], ['pm', 'PM', 'pmActuel'], ['ca', 'CA', 'caEstimee'], ['vt', 'Vit.', 'vitEstimee'], ['xp', 'XP', 'xpEstimee']];
  const statDefs = STAT.filter(([, , key]) => _bstStatDefined(c, key));   // seules les stats réellement renseignées par le MJ
  const statFilled = statDefs.filter(([, , key]) => _bstGetSlot(cid, key, 'stat')).length;
  const dmgTypes = STORE.damageTypes || [];   // pastilles de types pour deviner les relations

  // Carte d'attaque « observée » : même look que la carte MJ (ligne résolue),
  // mais chaque valeur est une estimation du joueur (slot du carnet, clés inchangées).
  const obsRow = (prefix, key, i, label) => {
    const ks = ['nom', 'toucher', 'degats', 'portee', 'effet'].map(f => `${prefix}_${f}_${key}`);
    const done = ks.every(kk => _bstGetSlot(cid, kk, 'ded'));
    return `<div class="bst-jatk${done ? ' done' : ''}">
      <div class="bst-jatk-h"><span class="ix">${label} ${i + 1}</span>${_bstSlot(cid, ks[0], 'ded', { wide: true, strong: true, ph: 'Nom observé', hole: 'nom inconnu', noCert: true })}</div>
      <div class="bst-jatk-fields">
        <label class="bst-jf"><em>Toucher</em>${_bstSlot(cid, ks[1], 'ded', { wide: true, ph: '+5', noCert: true })}</label>
        <label class="bst-jf"><em>Dégâts</em>${_bstSlot(cid, ks[2], 'ded', { wide: true, ph: '2d6', noCert: true })}</label>
        <label class="bst-jf"><em>Portée</em>${_bstSlot(cid, ks[3], 'ded', { wide: true, ph: 'contact', noCert: true })}</label>
      </div>
      <div class="bst-jatk-eff"><em>Effet observé</em>${_bstSlot(cid, ks[4], 'ded', { wide: true, ph: 'ce que ça fait…', hole: 'rien noté', noCert: true })}
        ${_bstRowCertBtn(cid, ks, 'ded')}</div>
    </div>`;
  };

  const SEC = [['s-stats', 'Fiche'], ['s-atk', 'Attaques'], ['s-traits', 'Traits'], ['s-loot', 'Butin'], ['s-dmg', 'Défenses']];
  const identity = `<div class="bst-pn-id">
    <div class="bst-pn-rangrow">${_esc(rs.label)}${c.niveau ? ` · Niveau ${_esc(c.niveau)}` : ''}</div>
    <h2 class="bst-pn-nm">${_esc(c.nom || 'Créature')}</h2>
    <span class="bst-pn-mt">${_esc([c.type, c.environnement].filter(Boolean).join(' · ') || 'Sans classification')}</span>
  </div>`;
  const overview = `
    <div class="bst-carnet" style="--kc:${kc}">
      <span class="cring"><svg width="38" height="38"><circle class="bg" cx="19" cy="19" r="17.25"/>
        <circle class="fg" cx="19" cy="19" r="17.25" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - k.pct / 100)}"/></svg><b>${k.pct}</b></span>
      <span class="txt"><b>${k.filled} / ${k.total} informations notées · ${k.confirmed} sûres</b>
        <small>Clique sur une valeur pour la noter, puis sur <span class="bst-cert-legend unsure">?</span> pour la confirmer. <kbd>Entrée</kbd> passe à la suivante.</small></span>
    </div>
    <section class="bst-sc" id="s-stats"><div class="bst-sc-h"><b>Ce que tu estimes</b><em>${statFilled}/${statDefs.length}</em></div>
      <div class="bst-hint">Ces valeurs apparaissent sur la table virtuelle. Un tiret indique une valeur non applicable.</div>
      <div class="bst-stats5">${STAT.map(([cls, lbl, key]) => {
        if (!_bstStatDefined(c, key)) return `<div class="bst-st ${cls} na" title="Non applicable à cette créature"><small>${lbl}</small><span class="bst-na">—</span></div>`;
        const v = _bstGetSlot(cid, key, 'stat');
        return `<div class="bst-st ${cls}${v ? '' : ' void'}"><small>${lbl}</small>${_bstSlot(cid, key, 'stat', { wide: true, strong: true, ph: '?' })}</div>`;
      }).join('')}</div>
    </section>
    <section class="bst-sc" id="s-desc"><div class="bst-sc-h"><b>Apparence</b></div>
      ${c.description ? `<div class="bst-pn-desc">${_esc(c.description).replace(/\n/g, '<br>')}</div>` : `<div class="bst-blind">Rien de notable dans son apparence.</div>`}
    </section>`;
  const body = `
    <section class="bst-sc" id="s-atk"><div class="bst-sc-h"><b>Attaques observées</b><em>${armes.length + acts.length} en combat</em></div>
      <div class="bst-hint">Le MJ te dit combien d'attaques la créature possède ; à toi de noter lesquelles.</div>
      ${armes.map((a, i) => obsRow('arme', a.id || `idx_${i}`, i, 'Arme')).join('')}
      ${acts.map((a, i) => obsRow('act', a.id || `idx_${i}`, i, 'Action')).join('')}
      ${!armes.length && !acts.length ? `<div class="bst-blind">Elle n'a jamais attaqué devant toi.</div>` : ''}
    </section>
    <section class="bst-sc" id="s-traits"><div class="bst-sc-h"><b>Traits devinés</b><em>${fmtPlural(traits.length, 'soupçonné')}</em></div>
      ${traits.length ? traits.map((_, i) => { const ks = [`tr_nom_${i}`, `tr_desc_${i}`]; const done = ks.every(kk => _bstGetSlot(cid, kk, 'ded')); return `<div class="bst-jrow${done ? ' done' : ''}"><div class="bst-jrow-t"><span class="ix">Trait ${i + 1}</span>${_bstSlot(cid, ks[0], 'ded', { wide: true, strong: true, ph: 'Nom du trait', hole: 'non identifié', noCert: true })}${_bstRowCertBtn(cid, ks, 'ded')}</div><div class="bst-jrow-e"><em>Ce que ça fait</em>${_bstSlot(cid, ks[1], 'ded', { wide: true, ph: 'description…', hole: 'rien noté', noCert: true })}</div></div>`; }).join('') : `<div class="bst-blind">Aucun trait particulier remarqué.</div>`}
    </section>
    <section class="bst-sc" id="s-loot"><div class="bst-sc-h"><b>Butin supposé</b><em>${butins.length}${hasOr ? ' + or' : ''} à deviner</em></div>
      ${(butins.length || hasOr)
        ? `<div class="bst-jlhead"><span>Objet supposé</span><span>Quantité</span></div>
           <div class="bst-jloot">
             ${butins.map((_, i) => { const ks = [`but_nom_${i}`, `but_qte_${i}`]; const done = _bstGetSlot(cid, ks[0], 'ded'); return `<div class="bst-jlrow${done ? ' done' : ''}"><span class="ix">${i + 1}</span>${_bstSlot(cid, ks[0], 'ded', { wide: true, strong: true, ph: 'Objet supposé', hole: 'inconnu', noCert: true })}${_bstSlot(cid, ks[1], 'ded', { ph: '1', noCert: true })}${_bstRowCertBtn(cid, ks, 'ded')}</div>`; }).join('')}
             ${hasOr ? `<div class="bst-jlrow or${_bstGetSlot(cid, 'but_nom_or', 'ded') ? ' done' : ''}"><span class="ix" style="color:var(--amber)">Or</span>${_bstSlot(cid, 'but_nom_or', 'ded', { wide: true, strong: true, ph: 'Bourse, gemmes…', hole: 'inconnu', noCert: true })}${_bstSlot(cid, 'but_qte_or', 'ded', { ph: '~20', noCert: true })}${_bstRowCertBtn(cid, ['but_nom_or', 'but_qte_or'], 'ded')}</div>` : ''}
           </div>`
        : `<div class="bst-blind">Elle ne porte rien qui vaille la peine.</div>`}
    </section>
    <section class="bst-sc" id="s-dmg"><div class="bst-sc-h"><b>Relations aux dégâts</b><em>tes estimations</em></div>
      <div class="bst-hint">Note ce que tu observes en combat : pour chaque type, choisis la réaction que tu soupçonnes. C'est ton estimation, pas la vérité du MJ.</div>
      ${dmgTypes.length
        ? `<div class="bst-dmg-types">${dmgTypes.map(t => {
            const cur = _bstPlayerRelOf(cid, t.id);
            return `<div class="bst-dmg-trow${cur.k ? ' on' : ''}" style="--pc:${cur.color}">
              <span class="bst-dmg-tname"><i>${_esc(t.icon || '◆')}</i>${_esc(t.label)}</span>
              <div class="bst-dmg-seg" role="group" aria-label="Ton estimation pour les dégâts ${_esc(t.label)}">
                ${_BST_REL_SEG.map(s => `<button type="button" class="${s === cur ? 'on' : ''}" style="--pc:${s.color}"
                  data-bst-action="setRelGuess" data-id="${cid}" data-t="${t.id}" data-k="${s.k || ''}"
                  aria-pressed="${s === cur}" aria-label="${_esc(t.label)} : ${_esc((s.label || '').toLowerCase())}, ${_esc(s.rule)}"
                  title="${_esc(s.label)} — ${_esc(s.rule)}">${s.g}</button>`).join('')}
              </div></div>`;
          }).join('')}</div>`
        : `<div class="bst-blind">Aucun type de dégâts défini par le MJ.</div>`}
      <div class="bst-def-particus"><em>Particularités observées</em>
        <div class="bst-hint">Au-delà des types : esquive au corps à corps, flèches qui ricochent, insensible à la peur, résiste au poison… tout ce que tu remarques.</div>
        ${_bstSlot(cid, 'dmg_particularites', 'ded', { wide: true, multiline: true, ph: 'ex. flèches peu efficaces, insensible à la peur…', hole: 'rien noté', noCert: true })}</div>
    </section>`;

  return _bstPanelShell(c, rs, SEC, identity, overview, body);
}

// Corps du tiroir d'édition : une seule arme (carte dépliée) ou une seule capacité.
// Réutilise les éditeurs éprouvés (_bstRenderArmeRow / _bstTraitCard) tels quels.
function _bstRenderDrawerBody(c) {
  if (_bstDrawer.kind === 'arme') {
    const i = (c.armesNaturelles || []).findIndex(a => a.id === _bstDrawer.id);
    if (i < 0) return '';
    _bstArmeOpen.add(_bstDrawer.id);
    return `<div id="bst-p-armes-${c.id}" class="bst-p-rows bst-drawer-one">${_bstRenderArmeRow(c.armesNaturelles[i], c.id, i)}</div>`;
  }
  const ti = _bstDrawer.ti, t = (c.traits || [])[ti];
  if (!t) return '';
  return `<div id="bst-p-traits-${c.id}" class="bst-p-rows bst-drawer-one">${_bstTraitCard(c, t, ti, _bstTxtOf())}</div>`;
}

function _renderPanelAdmin(c, rs) {
  // Tiroir ouvert sur cette créature : éditeur plein panneau (‹ retour), sections masquées.
  if (_bstDrawer && _bstDrawer.cid === c.id) {
    const body = _bstRenderDrawerBody(c);
    if (body) {
      const kick = _bstDrawer.kind === 'arme' ? 'Attaque' : 'Capacité';
      return `<div class="bst-pn bst-pn-drawer" style="--rc:${rs.color}">
        <div class="bst-pn-bar"><button type="button" class="bst-pn-back" data-bst-action="drawerBack">‹ <span>${_esc(c.emoji || '')} ${_esc(c.nom || 'Créature')}</span></button><span class="bst-pn-kick">${kick}</span></div>
        <div class="bst-pn-b">${body}</div>
        <div class="bst-pn-drawfoot">${_bstDrawer.kind === 'arme' ? `<button type="button" class="bst-ae-fb" data-bst-action="dupArme" data-id="${c.id}" data-aid="${_bstDrawer.id}">Dupliquer</button><button type="button" class="bst-ae-fb dngr" data-bst-action="removeArme" data-id="${c.id}" data-aid="${_bstDrawer.id}">Supprimer</button>` : ''}<span class="bst-ae-spacer"></span><button type="button" class="bst-done" data-bst-action="drawerBack">Terminé</button></div>
      </div>`;
    }
    _bstDrawer = null;   // item introuvable → retombe sur la fiche
  }
  const types = STORE.damageTypes || [];
  const traits = Array.isArray(c.traits) ? c.traits : [];
  const butins = Array.isArray(c.butins) ? c.butins : [];
  const armes = Array.isArray(c.armesNaturelles) ? c.armesNaturelles : [];
  const acts = Array.isArray(c.actions) ? c.actions : [];
  const modOf = (val) => {
    const n = parseInt(val);
    if (!val || isNaN(n)) return { txt: '', cls: 'zero' };
    const m = Math.floor((n - 10) / 2);
    return { txt: modStr(m), cls: m > 0 ? 'pos' : m < 0 ? 'neg' : 'zero' };
  };
  // Actions de la créature active, sans amorcer la collection boutique.
  _bstActionsCacheLoad(c.id, acts);
  _bstActionsArmeIdCtx = armes[0]?.id || null;

  const identity = `<div class="bst-pn-id">
    <div class="bst-pn-rangrow">${c.hidden ? 'Masquée aux joueurs' : 'Visible des joueurs'}</div>
    <input class="bst-pn-nm-input" aria-label="Nom de la créature" value="${_esc(c.nom || '')}" placeholder="Nom de la créature…" data-bst-action="updateNom" data-bst-on="input" data-id="${c.id}">
    <div class="bst-pn-meta-input">
      <label>Type<input placeholder="Ex. Élémentaire" value="${_esc(c.type || '')}" data-bst-action="update" data-bst-on="input" data-id="${c.id}" data-field="type"></label>
      <label>Environnement<input placeholder="Ex. Montagnes" value="${_esc(c.environnement || '')}" data-bst-action="update" data-bst-on="input" data-id="${c.id}" data-field="environnement"></label>
    </div>
  </div>`;

  const statField = (cls, lbl, field, val) => `<label class="bst-st ${cls}${val ? '' : ' void'}"><small>${lbl}</small><input type="number" min="0" value="${val || ''}" placeholder="0" data-bst-action="updateNum" data-bst-on="input" data-id="${c.id}" data-field="${field}"></label>`;
  const caracField = (lbl, key) => { const { txt, cls } = modOf(c[key]); return `<label class="bst-e6car"><span>${lbl}</span><input type="number" min="0" value="${c[key] || ''}" placeholder="–" data-bst-action="updateCarac" data-bst-on="input" data-id="${c.id}" data-key="${key}"><b class="${cls}" data-bst-mod="${c.id}-${key}">${txt}</b></label>`; };

  // ── Sections (ordre MJ) ──────────────────────────────────────────────────
  const statsSec = `
    <section class="bst-sc" id="s-stats">
      <div class="bst-e6meta"><label class="bst-e6lvl">Niv.<input type="number" value="${c.niveau || ''}" placeholder="–" data-bst-action="updateNum" data-bst-on="input" data-id="${c.id}" data-field="niveau"></label>
        <div class="bst-e6rang">
          ${BESTIARY_RANKS.map(rst => { const active = (c.rang || _defaultRankId()) === rst.id;
            return `<button type="button" data-bst-rang-btn="${rst.id}" class="bst-rangchip${active ? ' on' : ''}" style="--rc:${rst.color}" data-bst-action="selectRang" data-id="${c.id}" data-rang="${rst.id}">${_esc(rst.label)}</button>`; }).join('')}
          <button type="button" class="bst-rangchip bst-hidden-toggle${c.hidden ? ' on' : ''}" style="--rc:var(--arcane)" data-bst-action="toggleHidden" data-id="${c.id}" title="${c.hidden ? 'Cachée aux joueurs — clic pour afficher' : 'Cacher aux joueurs'}">${c.hidden ? 'Masquée' : 'Visible'}</button>
        </div>
      </div>
      <div class="bst-stats6">${statField('pv', 'PV', 'pvMax', c.pvMax)}${statField('ca', 'CA', 'ca', c.ca)}${statField('vt', 'Vit.', 'vitesse', c.vitesse)}${statField('in', 'Init.', 'initiative', c.initiative)}${statField('pm', 'PM', 'pmMax', c.pmMax)}${statField('xp', 'XP', 'dangerositeXp', c.dangerositeXp)}</div>
      <div class="bst-cars3">${caracField('FOR', 'force')}${caracField('DEX', 'dexterite')}${caracField('CON', 'constitution')}${caracField('INT', 'intelligence')}${caracField('SAG', 'sagesse')}${caracField('CHA', 'charisme')}</div>
      <div class="bst-e6jeton"><span>Taille du jeton</span><select data-bst-action="updateNum" data-bst-on="change" data-id="${c.id}" data-field="tokenW" aria-label="Largeur du jeton en cases">${[1, 2, 3, 4, 5].map(n => `<option value="${n}"${(c.tokenW || c.tokenSize || 1) === n ? ' selected' : ''}>${n}</option>`).join('')}</select><span>×</span><select data-bst-action="updateNum" data-bst-on="change" data-id="${c.id}" data-field="tokenH" aria-label="Hauteur du jeton en cases">${[1, 2, 3, 4, 5].map(n => `<option value="${n}"${(c.tokenH || c.tokenSize || 1) === n ? ' selected' : ''}>${n}</option>`).join('')}</select><span>cases</span></div>
      <div data-bst-checks>${_bstCheckList(c)}</div>
      <label class="bst-story">Apparence et comportement<textarea class="bst-panel-textarea bst-e6desc" placeholder="Apparence, comportement, lore…" rows="2" data-bst-action="update" data-bst-on="input" data-id="${c.id}" data-field="description">${_esc(c.description || '')}</textarea></label>
    </section>`;

  const dmgSec = `
    <section class="bst-sc bst-sc-def" id="s-dmg">
      ${_renderDamageMatrixPanel(c, types)}</section>`;

  const atkSec = `
    <section class="bst-sc bst-sc-atk" id="s-atk">
      <div class="bst-sc-h"><b>Attaques</b><em>${armes.length}</em>
        <button type="button" class="add" data-bst-action="addArme" data-id="${c.id}">+ Ajouter</button></div>
      <div class="bst-elns">${armes.map(a => _bstArmeLineRow(c, a)).join('') || `<div class="bst-blind">Aucune attaque naturelle.</div>`}</div>
      <div class="bst-sc-h" style="margin-top:13px"><b>Actions</b><em data-bst-count="${c.id}-actions">${acts.length}</em><button type="button" class="add" data-bst-action="addAction">+ Ajouter</button></div>
      <div id="bst-p-actions-${c.id}" class="bst-p-rows bst-actions-host">${_bstRenderActionsList()}</div>
    </section>`;

  const _T = _bstTxtOf();
  const _liveTr = traits.filter(t => (t.fx || []).length).length;
  const _trMenu = _bstTraitMenuCid === c.id;
  const traitsSec = `
    <section class="bst-sc bst-sc-atk" id="s-traits"><div class="bst-sc-h"><b>Capacités</b><em>${traits.length}${_liveTr ? ` · ${_liveTr} en jeu` : ''}</em><button type="button" class="add" data-bst-action="addTrait" data-i="-1" data-id="${c.id}">+ Ajouter</button><button type="button" class="add bst-tpllink${_trMenu ? ' on' : ''}" data-bst-action="traitMenu" data-id="${c.id}" title="Partir d'un modèle">${_trMenu ? 'Fermer' : 'Modèles'}</button></div>
      ${_trMenu ? _bstTraitMenuHtml(c, _T) : ''}
      <div class="bst-elns">${traits.map((t, i) => _bstTraitLineRow(c, t, i)).join('') || `<div class="bst-blind">Aucune capacité. Choisis un modèle ou crée la tienne.</div>`}</div>
    </section>`;

  const lootSec = `
    <section class="bst-sc" id="s-loot"><div class="bst-sc-h"><b>Butin</b>
        <em data-bst-loot-count>${_bstLootSummary(c)}</em>
        <button type="button" class="add" data-bst-action="pickerOpen" data-id="${c.id}">+ Objet</button></div>
      <div class="bst-lhead"><span>Objet</span><span>Qté</span><span>Chance</span></div>
      <div class="bst-loot">
        ${_bstLootOrRow(c)}
        <div id="bst-p-butins-${c.id}" class="bst-p-rows bst-loot-items">${butins.map((b, i) => _bstLootRow(b, c.id, i)).join('')}</div>
      </div>
      <div class="bst-blind" data-bst-no-loot ${butins.length ? 'hidden' : ''}>Aucun objet associé.</div>
      <div class="bst-drawbar"><button type="button" class="bst-draw" data-bst-action="drawLoot" data-id="${c.id}">Simuler un tirage</button>${_bstDrawResult && _bstDrawResult.id === c.id ? `<span class="bst-drawr">${_esc(_bstDrawResult.txt)}</span>` : `<span class="bst-dmg-note" style="margin:0">Ne modifie pas le butin de la table.</span>`}</div>
      <div class="bst-pn-foot"><button type="button" class="bst-btn-delete" data-bst-action="deleteBeast" data-id="${c.id}">Supprimer cette créature</button></div>
    </section>`;

  const sections = [['s-stats', 'Fiche'], ['s-atk', 'Attaques'], ['s-traits', 'Capacités'], ['s-dmg', 'Défenses'], ['s-loot', 'Butin']];
  return _bstPanelShell(c, rs, sections, identity, statsSec, atkSec + traitsSec + dmgSec + lootSec, true);
}

export async function deleteBeast(id) {
  const col = STORE.currentCol || 'bestiary';
  const c = STORE.creatures.find(x=>x.id===id);
  if (!await confirmDelete(col, id, `Supprimer "${c?.nom||'cette creature'}" ?`, {
    title: 'Supprimer la creature',
    snapshot: c,
    successMessage: 'Creature supprimee.',
    onRestore: async () => { await _bstHydrate(); _render(); },
  })) return;
  if (STORE.activeId === id) STORE.activeId = null;
  await _bstHydrate();
  _render();
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// SUIVI JOUEUR
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
async function _saveTracker() {
  // Le tracker vient d'Ãªtre mutÃ© localement et le DOM reflÃ¨te dÃ©jÃ  la saisie
  // (input.value, barres PV/PM patchÃ©es par _bstAdjust). On aligne la signature
  // de rendu sur cet Ã©tat AVANT l'Ã©criture : quand l'Ã©cho du watch reviendra avec
  // exactement la mÃªme donnÃ©e, `_bstSig() === _bstRenderSig` â†’ pas de _render(),
  // donc pas de rebuild innerHTML qui remettrait le scroll du panneau en haut.
  _bstRenderSig = _bstSig();
  _bstRefreshStatus();
  // viewAsUid n'est respectÃ© QUE pour un admin â€” sinon un joueur Ã©crirait dans le
  // doc d'un autre joueur (uid pÃ©rimÃ© d'une session MJ prÃ©cÃ©dente).
  const uid = (STATE.isAdmin && STORE.viewAsUid) || STATE.user?.uid; if (!uid) return;
  // Remplacement, pas fusion : en merge:true, une estimation effacée (clé
  // supprimée) restait dans le doc et l'écho du watch la faisait revenir.
  // Tant que le carnet n'a pas été lu, STORE.tracker est partiel → fusion, pour
  // ne jamais écraser les autres créatures.
  const write = _bstTrackerLoaded ? replaceDoc : saveDoc;
  try { await write('bestiary_tracker', uid, { data: STORE.tracker }); }
  catch (e) { notifySaveError(e); }
}

// La liste vient du filtre actif. Suivre la carte visible sans faire défiler
// les autres panneaux ni déplacer la page de l’application.
function _bstPositionList(reveal = false) {
  const ledger = document.querySelector('.bst-ledger');
  if (!ledger) return;
  const cards = [...ledger.querySelectorAll('.bst-bc')];
  const idx = cards.findIndex(card => card.dataset.id === STORE.activeId);
  document.querySelectorAll('.bst-step button').forEach(button => {
    const next = idx + Number(button.dataset.step);
    button.disabled = idx < 0 || next < 0 || next >= cards.length;
  });
  if (!reveal || idx < 0 || !ledger.clientHeight) return;
  const card = cards[idx];
  const inset = ledger.querySelector('.bst-result-info')?.offsetHeight || 0;
  const top = card.getBoundingClientRect().top - ledger.getBoundingClientRect().top;
  if (top < inset) ledger.scrollTop += top - inset;
  else if (top + card.offsetHeight > ledger.clientHeight) ledger.scrollTop += top + card.offsetHeight - ledger.clientHeight;
}

function _bstStep(delta) {
  const cards = [...document.querySelectorAll('.bst-bc')];
  const idx = cards.findIndex(card => card.dataset.id === STORE.activeId);
  if (idx < 0 || !cards[idx + delta]) return;
  _bstOpen(cards[idx + delta].dataset.id, { replace:true });
}

function _syncActivePanel() {
  const main = document.querySelector('.bst-main');
  const panelSlot = document.querySelector('.bst-panel-slot');
  const activeCreature = STORE.creatures.find(c => c.id === STORE.activeId && _bstCanShow(c));

  const ledger = main?.querySelector('.bst-ledger');
  const wasSolo = main?.classList.contains('solo');
  if (wasSolo && activeCreature) _bstCatalogScroll = ledger?.scrollTop || 0;
  main?.classList.toggle('solo', !activeCreature);
  if (!activeCreature && ledger && !wasSolo) ledger.scrollTop = _bstCatalogScroll;

  document.querySelectorAll('.bst-bc').forEach(card => {
    const current = card.dataset.beastId === STORE.activeId;
    card.classList.toggle('on', current);
    card.setAttribute('aria-current', String(current));
  });
  if (panelSlot) {
    // Même fiche re-rendue après une modification : on garde la position de
    // lecture (l'innerHTML recrée le corps défilant, remis tout en haut sinon).
    const keepTop = activeCreature && STORE.activeId === _bstRenderedActiveId
      ? panelSlot.querySelector('.bst-pn-b')?.scrollTop || 0
      : 0;
    try {
      panelSlot.innerHTML = activeCreature ? _renderPanel(activeCreature) : '';
    } catch (err) {
      console.error('[bestiary] render panel failed:', err, activeCreature);
      panelSlot.innerHTML = activeCreature ? `
        <div class="bst-pn"><div class="bst-pn-b"><div class="bst-sc">
          <div class="bst-sc-h"><b>Fiche créature</b></div>
          <div class="bst-pn-nm">${_esc(activeCreature.nom || 'Créature')}</div>
          <div class="bst-hint">Impossible d'afficher toutes les informations de cette créature.</div>
        </div></div></div>` : '';
    }
    _bstSetPanelScroll(keepTop);
    _bstBindPanelSpy();
  }
  _bstPositionList(!!activeCreature && STORE.activeId !== _bstRenderedActiveId);
  _bstRenderedActiveId = STORE.activeId;
  _bstRenderSig = _bstSig();
}

export function openBestiaryEntry(id) {
  _bstOpen(id);
}

function _bstOpen(id, { syncRoute = true, replace = false } = {}) {
  if (_bstDragBlockClick || !STORE.creatures.some(c => c.id === id && _bstCanShow(c))) return;
  _bstDrawer = null; _bstTraitEd = null;   // pas de tiroir résiduel d'une autre fiche
  STORE.activeId = STORE.activeId === id ? null : id;
  if (syncRoute) _bstSyncRoute({ replace });
  _syncActivePanel();
}
function _bstClose({ syncRoute = true, replace = false } = {}) {
  _bstDrawer = null; _bstTraitEd = null;
  STORE.activeId = null;
  if (syncRoute) _bstSyncRoute({ replace });
  _syncActivePanel();
}

let _bstCatalogUsage = [];

async function _loadBestiaryRankUsage(ranks, defaultId) {
  const meta = await getDocData('bestiary_meta', 'list').catch(() => null);
  const lists = Array.isArray(meta?.list) ? meta.list : STORE.bestiaireList;
  const ids = new Set(['main', ...(lists || []).map(entry => entry.id).filter(Boolean)]);
  const collections = [...ids].map(id => ({ id, col: id === 'main' ? 'bestiary' : `bestiary_${id}` }));
  const loaded = await Promise.all(collections.map(async entry => ({ ...entry, items: await loadCollection(entry.col).catch(() => []) })));
  _bstCatalogUsage = loaded.flatMap(entry => entry.items.map(item => ({ item, col: entry.col, effectiveId: item.rang || defaultId })));
  const counts = Object.fromEntries(ranks.map(rank => [rank.id, 0]));
  _bstCatalogUsage.forEach(({ effectiveId }) => { if (effectiveId in counts) counts[effectiveId] += 1; });
  return counts;
}

async function _reassignBestiaryRanks(changes) {
  const affected = _bstCatalogUsage
    .map(entry => ({ entry, to: catalogReplacementFor(entry.effectiveId, changes) }))
    .filter(change => change.to);
  const updates = affected.map(({ entry, to }) => ({ col: entry.col, id: entry.item.id, data: { rang: to } }));
  for (let index = 0; index < updates.length; index += 450) await batchUpdateInCol(updates.slice(index, index + 450));
  affected.forEach(({ entry, to }) => {
    entry.item.rang = to;
    entry.effectiveId = to;
  });
  STORE.filterRang = catalogReplacementFor(STORE.filterRang, changes) || STORE.filterRang;
  const localRanks = new Map(affected
    .filter(({ entry }) => entry.col === STORE.currentCol)
    .map(({ entry, to }) => [entry.item.id, to]));
  STORE.creatures.forEach(creature => { if (localRanks.has(creature.id)) creature.rang = localRanks.get(creature.id); });
}

export async function openBestiaryRanksAdmin() {
  if (!STATE.isAdmin) return;
  await _loadBestiaryRanks();
  return openCatalogAdmin({
    kind: 'bestiary', icon: '👹', accent: '#ff5a7e',
    title: 'Rangs du bestiaire',
    sub: 'Filtres, cartes, fiches de créatures et exports de cette aventure.',
    noun: ['rang', 'rangs'], fem: false,
    item: ['créature', 'créatures'], itemFem: true, all: 'Toutes',
    emoji: false, plural: true, idPrefix: 'rang_',
    defaultNote: 'Le premier rang est attribué aux créatures sans rang et aux nouvelles créatures.',
    palette: BESTIARY_RANK_PALETTE,
    load: () => BESTIARY_RANKS,
    count: _loadBestiaryRankUsage,
    setColor: (rank, color) => { rank.glow = `${color}2e`; rank.border = `${color}66`; rank.bg = `${color}1a`; },
    save: _saveBestiaryRanks,
    reassign: _reassignBestiaryRanks,
    sample: () => {
      const creature = _bstCatalogUsage[0]?.item || STORE.creatures[0] || {};
      return {
        title: creature.nom || 'Chef gobelin',
        subtitle: [creature.type, creature.environnement].filter(Boolean).join(' · ') || 'Humanoïde · Forêt',
        meta: [`PV ${creature.pvMax ?? '—'}`, `CA ${creature.ca ?? '—'}`, creature.dangerositeXp != null ? `${creature.dangerositeXp} XP` : 'FP —'].join(' · '),
        image: creature.imageUrl || '',
      };
    },
    afterSave: () => { if (document.querySelector('.bst-page-v2')) _render(); },
    onError: notifySaveError,
  });
}

function _bstSetRang(rang) { STORE.filterRang = rang; _render(); }
// Recherche : met à jour la valeur puis, après une courte pause de frappe, la
// grille seule (pas de rerender complet → focus et curseur du champ intacts).
let _bstSearchTimer = null;
function _bstSearchInput(val) {
  STORE.searchVal = val;
  clearTimeout(_bstSearchTimer);
  _bstSearchTimer = setTimeout(() => { _bstSearchTimer = null; _bstRefreshResults(); }, 150);
}

// Reconstruit les cartes depuis STORE.creatures : une recherche élargie doit
// faire réapparaître des créatures absentes du DOM depuis le dernier rendu.
function _bstRefreshResults(keepPosition = false) {
  const root = document.getElementById('bst-root');
  const grid = root?.querySelector('.bst-grid');
  if (!grid) return;
  const admin = _isAdminView();
  const filtered = STORE.creatures.filter(c => _beastMatchesFilters(c));
  const hasFilters = Boolean(STORE.searchVal || STORE.filterType || STORE.filterRang || STORE.filterPrep);
  const canReorder = _canReorderBestiary();
  grid.classList.toggle('bst-sortable', canReorder);
  grid.innerHTML = _bstGridHtml(filtered, canReorder, admin);
  const bulkBar = root.querySelector('.bst-bulkbar');
  if (bulkBar) bulkBar.outerHTML = _bstBulkBarHtml(filtered);
  _mountBestiarySortable();
  root.querySelector('.bst-srch .clr, .bst-srch kbd')?.replaceWith(
    document.createRange().createContextualFragment(_bstSearchAffordanceHtml()));
  root.querySelector('.bst-result-info').innerHTML = _bstFilterCountHtml(filtered.length,hasFilters);
  const note = root.querySelector('.bst-gridnote');
  if (note) note.innerHTML = _bstGridnoteHtml(admin, canReorder, hasFilters);
  if (!keepPosition) {
    root.querySelector('.bst-ledger').scrollTop = 0;
    _bstCatalogScroll = 0;
  }
  _bstPositionList();
}

function _bstSetType(type) { STORE.filterType = type || ''; _render(); }
function _bstSetPrep(prep) { STORE.filterPrep = prep || ''; _render(); }
function _bstCanShow(c) {
  return !!c && (_isAdminView() || !c.hidden);
}

// Le carnet affiché, son écoute et la cible d’écriture changent ensemble.
// Inutile de relire la collection des créatures quand le MJ change de joueur.
function _bstWatchTracker() {
  const request = ++_bstTrackerRequest;
  unwatch('bst-tracker');
  STORE.tracker = {};
  _bstTrackerLoaded = false;
  _bstEditingSlot = null;
  if (_isAdminView()) return;
  const uid = STORE.viewAsUid || STATE.user?.uid;
  if (!uid) return;
  watchPageDoc('bst-tracker', 'bestiary_tracker', uid, 'bestiaire', doc => {
    if (request !== _bstTrackerRequest || (_bstTrackerLoaded && _bstShouldSkipLiveRender())) return;
    const initial = !_bstTrackerLoaded;
    STORE.tracker = doc?.data || {};
    _bstTrackerLoaded = true;
    if (initial || _bstSig() !== _bstRenderSig) _render();
  });
}

function _bstSetRole(role) {
  if (!STATE.isAdmin) return;
  const next = role === 'player' ? 'player' : 'mj';
  if (next === STORE.role) return;
  STORE.role = next;
  STORE.viewAsUid = null;
  _bstBulkMode = false;
  _bstBulkSelected.clear();
  _bstDrawer = null;
  STORE.filterPrep = '';
  if (!STORE.creatures.some(c => c.id === STORE.activeId && _bstCanShow(c))) STORE.activeId = null;
  _bstWatchTracker();
  _bstSyncRoute({ replace:true });
  _render();
}
function _bstResetFilters() {
  STORE.searchVal = '';
  STORE.filterType = '';
  STORE.filterRang = '';
  STORE.filterPrep = '';
  _render();
}
async function _bstDuplicateBeast(id) {
  if (!STATE.isAdmin || !id) return;
  const source = STORE.creatures.find(c => c.id === id);
  if (!source) return;
  const col = STORE.currentCol || 'bestiary';
  const copy = jsonClone(source);
  delete copy.id;
  copy.nom = `${source.nom || 'Creature'} (copie)`;
  copy.hidden = true;
  copy.ordre = _bstNextOrderIndex();
  try {
    const newId = await addToCol(col, copy);
    await _bstHydrate();
    STORE.activeId = newId;
    _render();
    showNotif('Creature dupliquee et cachee aux joueurs.', 'success');
  } catch (e) {
    notifySaveError(e);
  }
}

// Switch de bestiaire (admin uniquement)
async function _bstSwitchBestiaire(id) {
  _bstBulkMode = false;
  _bstBulkSelected.clear();
  STORE.bestiaireId = id;
  STORE.activeId    = null;
  STORE.searchVal   = '';
  STORE.filterType  = '';
  STORE.filterRang  = '';
  STORE.filterPrep  = '';
  _bstSyncRoute({ replace: true });
  await renderBestiary();
}

function _bstViewAs(uid) {
  if (!STATE.isAdmin || _isAdminView()) return;
  const next = uid && uid !== STATE.user?.uid ? uid : null;
  if (next === STORE.viewAsUid) return;
  STORE.viewAsUid = next;
  _bstWatchTracker();
  _render();
}

async function _bstCreateBestiaire() {
  const label = await promptModal('Nom du nouveau bestiaire :', { title: 'Nouveau bestiaire', required: true });
  if (!label?.trim()) return;
  const id    = 'bst_' + Date.now();
  const list  = STORE.bestiaireList || [{ id:'main', label:'Bestiaire principal' }];
  list.push({ id, label: label.trim() });
  await saveDoc('bestiary_meta', 'list', { list });
  STORE.bestiaireList = list;
  STORE.bestiaireId = id;
  STORE.activeId    = null;
  STORE.filterRang  = '';
  STORE.filterPrep  = '';
  _bstSyncRoute({ replace: true });
  await renderBestiary();
}

// Affiche/retire la croix d'une ligne de butin selon qu'elle est remplie, en DOM
// pur (pas de _render â†’ pas de saut de scroll). La dÃ©lÃ©gation scopÃ©e capte les
// boutons ajoutÃ©s dynamiquement.
function _bstLootRefreshDel(id, idx) {
  const row = document.querySelector(`.bst-loot-est[data-loot-cid="${id}"][data-loot-idx="${idx}"]`);
  if (!row) return;
  const ded    = STORE.tracker[id]?.deductions || {};
  const filled = !!(ded[`but_nom_${idx}`] || ded[`but_qte_${idx}`]);
  if (filled === !!row.querySelector('.bst-loot-del')) return;  // dÃ©jÃ  dans le bon Ã©tat
  row.querySelector('.bst-loot-del, .bst-loot-del-spacer')?.remove();
  if (filled) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bst-loot-del';
    btn.dataset.bstAction = 'clearLoot';
    btn.dataset.id = id;
    btn.dataset.idx = idx;
    btn.title = 'Effacer cette ligne';
    btn.textContent = 'x';
    row.appendChild(btn);
  } else {
    const sp = document.createElement('span');
    sp.className = 'bst-loot-del-spacer';
    row.appendChild(sp);
  }
}

// Saisie d'un input de butin : sauvegarde + bascule la croix immÃ©diatement.
function _bstSetLoot(el) {
  _bstSetDeduction(el.dataset.id, el.dataset.key, el.value);
  _bstLootRefreshDel(el.dataset.id, el.dataset.idx);
}

// Efface une ligne de butin estimÃ© en un clic : retire les clÃ©s, vide les inputs
// et la croix dans le DOM (pas de _render â†’ pas de saut de scroll, cf. _saveTracker).
function _bstClearLoot(id, idx) {
  const d = STORE.tracker[id]?.deductions;
  if (d) { delete d[`but_nom_${idx}`]; delete d[`but_qte_${idx}`]; }
  const certainties = STORE.tracker[id]?.certainties;
  if (certainties) { delete certainties[`ded:but_nom_${idx}`]; delete certainties[`ded:but_qte_${idx}`]; }
  const row = document.querySelector(`.bst-loot-est[data-loot-cid="${id}"][data-loot-idx="${idx}"]`);
  if (row) row.querySelectorAll('.bst-deduct-input').forEach(inp => { inp.value = ''; });
  _bstLootRefreshDel(id, idx);  // ligne vide â†’ remplace la croix par le spacer
  _saveTracker();
}

// DÃ©ductions joueur
function _bstSetDeduction(id, key, val) {
  if (!STORE.tracker[id]) STORE.tracker[id] = {};
  if (!STORE.tracker[id].deductions) STORE.tracker[id].deductions = {};
  if ((STORE.tracker[id].deductions[key] !== val || !val) && STORE.tracker[id].certainties) {
    delete STORE.tracker[id].certainties[_bstCertaintyKey('ded', key)];
  }
  if (val === '' || val === null || val === undefined) {
    delete STORE.tracker[id].deductions[key];
  } else {
    STORE.tracker[id].deductions[key] = val;
  }
  _saveTracker();
}

function _bstToggleCertainty(el) {
  const { id, key, scope } = el.dataset;
  if (_isAdminView() || !['stat', 'ded'].includes(scope) || !_bstHasSlotValue(id, key, scope)) return;
  const tracker = STORE.tracker[id];
  if (!tracker.certainties) tracker.certainties = {};
  const certaintyKey = _bstCertaintyKey(scope, key);
  const certain = tracker.certainties[certaintyKey] !== true;
  if (certain) tracker.certainties[certaintyKey] = true;
  else delete tracker.certainties[certaintyKey];

  const field = el.closest('.bst-slot-field');
  field?.classList.toggle('is-sure', certain);
  field?.classList.toggle('is-unsure', !certain);
  el.textContent = certain ? '✓' : '?';
  el.title = `${certain ? 'Sûr' : 'À confirmer'} — cliquer pour changer`;
  el.setAttribute('aria-pressed', String(certain));
  el.setAttribute('aria-label', certain ? 'Marquer cette estimation comme incertaine' : 'Marquer cette estimation comme sûre');
  const creature = STORE.creatures.find(c => c.id === id);
  const count = creature && _bstCarnetPct(creature);
  const summary = document.querySelector('.bst-carnet .txt b');
  if (count && summary) summary.textContent = `${count.filled} / ${count.total} informations notées · ${count.confirmed} sûres`;
  return _saveTracker();
}

// Certitude « au niveau de la LIGNE » (trait, ligne de butin) : un seul bouton ✓/?
// pour tous les champs de la ligne, au lieu d'un par champ.
function _bstRowCertState(cid, keys, scope) {
  const filled = keys.filter(k => _bstHasSlotValue(cid, k, scope));
  return { any: filled.length > 0, allSure: filled.length > 0 && filled.every(k => _bstIsCertain(cid, k, scope)) };
}
function _bstRowCertBtn(cid, keys, scope) {
  const st = _bstRowCertState(cid, keys, scope);
  if (!st.any) return '';
  return `<button type="button" class="bst-cert-toggle" data-bst-action="toggleRowCert" data-id="${_esc(cid)}" data-keys="${_esc(keys.join(','))}" data-scope="${scope}" aria-pressed="${st.allSure}" title="${st.allSure ? 'Sûr' : 'À confirmer'} — cliquer pour changer">${st.allSure ? '✓' : '?'}</button>`;
}
function _bstToggleRowCertainty(el) {
  if (_isAdminView()) return;
  const { id, scope } = el.dataset;
  const keys = String(el.dataset.keys || '').split(',').filter(Boolean);
  const filled = keys.filter(k => _bstHasSlotValue(id, k, scope));
  if (!filled.length) return;
  const t = STORE.tracker[id]; if (!t) return;
  if (!t.certainties) t.certainties = {};
  const makeSure = !filled.every(k => _bstIsCertain(id, k, scope));
  filled.forEach(k => { const ck = _bstCertaintyKey(scope, k); if (makeSure) t.certainties[ck] = true; else delete t.certainties[ck]; });
  _saveTracker();
  _bstResyncPanel();
  _bstReplaceCard(id);
}

function _bstSetStat(id, key, val) {
  if (!STORE.tracker[id]) STORE.tracker[id] = {};
  const next = parseInt(val) || 0;
  if ((STORE.tracker[id][key] !== next || !next) && STORE.tracker[id].certainties) {
    delete STORE.tracker[id].certainties[_bstCertaintyKey('stat', key)];
  }
  STORE.tracker[id][key] = next;
  _saveTracker();
}

// â”€â”€ Override PAGES.bestiaire + exports â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
PAGES.bestiaire = renderBestiary;

// La fiche ouverte appartient à l'historique de navigation, mais sa restauration
// reste purement locale : les créatures et le tracker déjà abonnés sont réutilisés.
document.addEventListener('app:route-sub-changed', event => {
  if (event.detail?.page !== 'bestiaire' || !document.getElementById('bst-root')) return;
  const id = String(event.detail.sub || '').split('/')[0] || '';
  if (id && !STORE.creatures.some(creature => creature.id === id && _bstCanShow(creature))) return;
  event.preventDefault();
  _pendingRouteBeastId = null;
  _bstDrawer = _bstTraitEd = null;
  STORE.activeId = id || null;
  _syncActivePanel();
});

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// MODAL IMAGE â€” Ã©diteur d'image dÃ©diÃ© de la crÃ©ature (depuis le panneau)
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Même expérience que les portraits de personnages (character-photo.js) :
// choix du fichier → recadrage pan/zoom (shared/image-crop.js) → base64.
export function openBeastImageModal(id) {
  const c = STORE.creatures.find(x => x.id === id);
  if (!c) return;
  pickImageFile({ onImage: ({ dataUrl }) => _bstShowCropModal(dataUrl, id) });
}

function _bstShowCropModal(dataUrl, id) {
  _bstCropper?.destroy?.(); _bstCropper = null;
  openModal('🖼 Cadrer l’illustration', `
    ${panZoomCropHTML({ idPrefix: 'bst-crop', viewW: 320, viewH: 240 })}
    <div style="display:flex;gap:.6rem;justify-content:flex-end;width:320px;max-width:100%;margin:.8rem auto 0">
      <button type="button" class="btn btn-outline" id="bst-crop-cancel">Annuler</button>
      <button type="button" class="btn btn-gold" id="bst-crop-save">✅ Enregistrer</button>
    </div>
  `, { subtitle: 'Zoome et déplace pour cadrer (ratio 4:3)', accent: '#4f8cff' });
  requestAnimationFrame(() => {
    _bstCropper?.destroy?.(); _bstCropper = null;
    _bstCropper = attachPanZoomCrop({ idPrefix: 'bst-crop', dataUrl, viewW: 320, viewH: 240, outputW: 800, outputH: 600 });
    document.getElementById('bst-crop-cancel')?.addEventListener('click', () => { _bstCropper?.destroy?.(); _bstCropper = null; closeModal(); }, { once: true });
    document.getElementById('bst-crop-save')?.addEventListener('click', () => _bstSaveImage(id));
  });
}

async function _bstSaveImage(id) {
  const cropResult = _bstCropper?.getBase64?.();
  const current = STORE.creatures.find(c => c.id === id)?.imageUrl || '';
  const imageUrl = typeof cropResult === 'string' && cropResult ? cropResult : current;
  if (imageUrl && imageUrl.length > 900_000) {
    showNotif('Image trop grande, recadrez plus petit.', 'error');
    return;
  }
  const col = STORE.currentCol || 'bestiary';
  if (await trySave(col, id, { imageUrl })) {
    const idx = STORE.creatures.findIndex(c => c.id === id);
    if (idx >= 0) STORE.creatures[idx].imageUrl = imageUrl;
    _bstCropper?.destroy(); _bstCropper = null;
    closeModal();
    _syncActivePanel();
    _bstReplaceCard(id);
    showNotif('Image mise à jour.', 'success');
  }
}

async function _bstRemoveImage(id) {
  const col = STORE.currentCol || 'bestiary';
  if (await trySave(col, id, { imageUrl: '' })) {
    const idx = STORE.creatures.findIndex(c => c.id === id);
    if (idx >= 0) STORE.creatures[idx].imageUrl = '';
    _bstCropper?.destroy(); _bstCropper = null;
    closeModal();
    _syncActivePanel();
    _bstReplaceCard(id);
    showNotif('Image retirée.', 'success');
  }
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// HANDLERS DE DÃ‰LÃ‰GATION â€” chaque entrÃ©e lit ses paramÃ¨tres dans `el.dataset`
// et appelle la fonction existante. Les fonctions restent sur `window` tant que
// d'autres features (legacy) peuvent encore les invoquer.
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// â”€â”€ Export : document HTML imprimable de toutes les crÃ©atures (MJ) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// GÃ©nÃ¨re un fichier .html autonome (lisible + imprimable en PDF depuis le
// navigateur) listant chaque crÃ©ature et ses infos. TÃ©lÃ©chargement direct.
async function _bstExportDocument() {
  if (!STATE.isAdmin) return;
  const list = (STORE.creatures || []).slice()
    .sort((a, b) => (a.nom || '').localeCompare(b.nom || '', 'fr', { sensitivity: 'base' }));
  if (!list.length) { showNotif('Aucune creature a exporter', 'info'); return; }
  // Types de dÃ©gÃ¢ts (pour rÃ©soudre id â†’ libellÃ© des rÃ©sistances/immunitÃ©sâ€¦).
  if (!STORE.damageTypes) { try { STORE.damageTypes = await loadDamageTypes(); } catch { STORE.damageTypes = []; } }
  try {
    const blob = new Blob([_bstBuildExportHtml(list)], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bestiaire-${new Date().toISOString().slice(0, 10)}.html`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    showNotif(`Bestiaire exporte (${fmtPlural(list.length, 'creature')}).`, 'success');
  } catch (e) {
    console.error('[bestiaire] export', e);
    showNotif("Echec de l'export", 'error');
  }
}

// id (ou objet) de type de dÃ©gÃ¢t â†’ libellÃ© lisible (via STORE.damageTypes).
function _bstDmgLabel(v) {
  const id = (v && typeof v === 'object') ? (v.id || v.type || v.damageTypeId || '') : v;
  const dt = (STORE.damageTypes || []).find(t => t.id === id);
  return dt ? `${dt.icon || ''} ${dt.label}`.trim() : String(id || '');
}
function _bstDmgList(arr) {
  return (Array.isArray(arr) ? arr : []).map(_bstDmgLabel).filter(Boolean);
}

function _bstBuildExportHtml(list) {
  const e = _esc;
  const txt = v => e(v && typeof v === 'object' ? (v.nom || v.label || v.description || '') : String(v ?? ''));
  const statsHtml = (c) => [['FOR', 'force'], ['DEX', 'dexterite'], ['CON', 'constitution'], ['INT', 'intelligence'], ['SAG', 'sagesse'], ['CHA', 'charisme']]
    .map(([l, k]) => (c[k] != null && c[k] !== '') ? `<span><b>${l}</b> ${e(String(c[k]))}</span>` : '')
    .filter(Boolean).join('');
  // Trait : nom + effet (description).
  const traitLine = (t) => {
    if (!t || typeof t !== 'object') return `<li>${txt(t)}</li>`;
    return `<li><b>${e(t.nom || 'Trait')}</b>${t.description ? ` - ${e(t.description)}` : ''}</li>`;
  };
  // Arme naturelle : dÃ©gÃ¢ts (+ bonus, type), portÃ©e, toucher, info.
  const armeLine = (a) => {
    const parts = [];
    if (a.degats) parts.push(`${e(a.degats)}${a.degatsFlat ? '+' + e(String(a.degatsFlat)) : ''}`);
    const dt = a.damageTypeId ? _bstDmgLabel(a.damageTypeId) : '';
    if (dt) parts.push(dt);
    if (a.portee) parts.push(`portee ${e(a.portee)}`);
    const toucher = a.toucherAuto ? 'toucher auto'
      : (a.toucherFlat ? `toucher +${e(String(a.toucherFlat))}` : '');
    if (toucher) parts.push(toucher);
    const meta = parts.length ? ` - ${parts.join(' - ')}` : '';
    const info = a.info ? ` <i>${e(a.info)}</i>` : '';
    return `<li><b>${e(a.nom || 'Arme')}</b>${meta}${info}</li>`;
  };
  // Action (sort de crÃ©ature) : PM, dÃ©gÃ¢ts, portÃ©e, types, runes, effet.
  const actLine = (a) => {
    const parts = [];
    const pm = a.pmOverride ?? a.pm;
    if (pm != null && pm !== '') parts.push(`${e(String(pm))} PM`);
    if (a.degats) parts.push(`${e(a.degats)}${a.degatsFlat ? '+' + e(String(a.degatsFlat)) : ''}`);
    if (a.portee) parts.push(`portee ${e(a.portee)}`);
    if (Array.isArray(a.types) && a.types.length) parts.push(a.types.map(e).join('/'));
    if (Array.isArray(a.runes) && a.runes.length) parts.push(`runes : ${a.runes.map(e).join(', ')}`);
    const meta = parts.length ? ` - ${parts.join(' - ')}` : '';
    const info = a.info ? ` <i>${e(a.info)}</i>` : '';
    return `<li><b>${a.icon ? e(a.icon) + ' ' : ''}${e(a.nom || 'Action')}</b>${meta}${info}</li>`;
  };
  // Butin : objet (quantitÃ© Â· chance). L'or Ã©ventuel est ajoutÃ© Ã  part.
  const butinLine = (b) => {
    if (!b || typeof b !== 'object') return `<li>${txt(b)}</li>`;
    const meta = [b.quantite && `x${e(String(b.quantite))}`, b.chance && e(String(b.chance))].filter(Boolean).join(' - ');
    return `<li><b>${e(b.nom || 'Objet')}</b>${meta ? ` - ${meta}` : ''}</li>`;
  };
  const butinsSection = (c) => {
    const items = (Array.isArray(c.butins) ? c.butins : []).map(butinLine).join('');
    const or = c.or ? `<li><b>Or :</b> ${e(String(c.or))}</li>` : '';
    return (items || or) ? `<h3>Butins</h3><ul>${items}${or}</ul>` : '';
  };
  const ul = (arr, fn) => (Array.isArray(arr) && arr.length) ? `<ul>${arr.map(fn).join('')}</ul>` : '';
  const section = (label, html) => html ? `<h3>${label}</h3>${html}` : '';
  const relHtml = (c) => {
    const rows = [
      ['Resistances (1/2 degats)', _bstDmgList(c.resistances)],
      ['Immunites (0 degat)',    _bstDmgList(c.immunites)],
      ['Absorptions (soigne)',   _bstDmgList(c.absorptions)],
      ['Faiblesses (x2 degats)', _bstDmgList(c.faiblesses)],
    ].filter(([, v]) => v.length);
    return rows.length ? `<ul>${rows.map(([l, v]) => `<li><b>${l} :</b> ${v.map(e).join(', ')}</li>`).join('')}</ul>` : '';
  };
  const card = (c) => {
    const rs = _rankStyle(c.rang);
    const meta = [rs.label, c.type, c.environnement].filter(Boolean).map(e).join(' - ');
    const vit = [c.pvMax && `${e(String(c.pvMax))} PV`, c.pmMax && `${e(String(c.pmMax))} PM`,
      c.ca && `CA ${e(String(c.ca))}`, c.vitesse && `${e(String(c.vitesse))} m`,
      c.initiative && `Init ${e(String(c.initiative))}`,
      c.dangerositeXp && `${e(String(c.dangerositeXp))} XP`,
      ((+c.tokenW > 1) || (+c.tokenH > 1)) && `${e(String(c.tokenW || 1))}x${e(String(c.tokenH || 1))} cases`].filter(Boolean).join(' - ');
    const st = statsHtml(c);
    return `<article class="card">
      <h2>${e(c.emoji || '?')} ${e(c.nom || '?')}${c.niveau ? ` <span class="lvl">Niv. ${e(String(c.niveau))}</span>` : ''}${c.hidden ? ` <span class="hid">cache aux joueurs</span>` : ''}</h2>
      ${meta ? `<div class="meta">${meta}</div>` : ''}
      ${vit ? `<div class="vit">${vit}</div>` : ''}
      ${st ? `<div class="stats">${st}</div>` : ''}
      ${section('Relations aux degats', relHtml(c))}
      ${section('Traits', ul(c.traits, traitLine))}
      ${section('Armes naturelles', ul(c.armesNaturelles, armeLine))}
      ${section('Actions', ul(c.actions, actLine))}
      ${butinsSection(c)}
      ${c.description ? `<div class="desc">${e(c.description)}</div>` : ''}
    </article>`;
  };
  // DonnÃ©es structurÃ©es (pour analyse automatique : id de dÃ©gÃ¢t â†’ libellÃ© rÃ©solu).
  const data = list.map(c => ({
    nom: c.nom || '', rang: c.rang || _defaultRankId(), type: c.type || '', environnement: c.environnement || '',
    niveau: c.niveau ?? null, xp: c.dangerositeXp ?? null,
    pvMax: c.pvMax ?? null, pmMax: c.pmMax ?? null, ca: c.ca ?? null, vitesse: c.vitesse ?? null, initiative: c.initiative ?? null,
    tokenW: c.tokenW ?? 1, tokenH: c.tokenH ?? 1,
    stats: { force: c.force ?? null, dexterite: c.dexterite ?? null, constitution: c.constitution ?? null,
             intelligence: c.intelligence ?? null, sagesse: c.sagesse ?? null, charisme: c.charisme ?? null },
    resistances: _bstDmgList(c.resistances), immunites: _bstDmgList(c.immunites),
    absorptions: _bstDmgList(c.absorptions), faiblesses: _bstDmgList(c.faiblesses),
    traits: (c.traits || []).map(t => (t && typeof t === 'object') ? { nom: t.nom || '', effet: t.description || '' } : { nom: t, effet: '' }),
    armesNaturelles: (c.armesNaturelles || []).map(a => ({
      nom: a.nom || '', degats: a.degats || '', degatsFlat: a.degatsFlat ?? null, degatsStat: a.degatsStat || '',
      toucherStat: a.toucherStat || '', toucherFlat: a.toucherFlat ?? null, toucherAuto: !!a.toucherAuto,
      portee: a.portee || '', typeDegats: _bstDmgLabel(a.damageTypeId || ''), info: a.info || '',
    })),
    actions: (c.actions || []).map(a => ({
      nom: a.nom || '', pm: a.pmOverride ?? a.pm ?? null,
      degats: a.degats || '', degatsFlat: a.degatsFlat ?? null, degatsStat: a.degatsStat || '',
      portee: a.portee || '', types: Array.isArray(a.types) ? a.types : [], runes: Array.isArray(a.runes) ? a.runes : [],
      noyau: a.noyau || '', effet: a.info || '',
    })),
    butins: (c.butins || []).map(b => (b && typeof b === 'object') ? { nom: b.nom || '', quantite: b.quantite || '', chance: b.chance || '' } : { nom: b, quantite: '', chance: '' }),
    or: c.or || '',
    description: c.description || '', cacheJoueurs: !!c.hidden,
  }));
  const jsonEmbed = JSON.stringify(data, null, 1).replace(/</g, '\\u003c');
  const css = `*{box-sizing:border-box}body{font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1f2937;background:#fff;margin:0;padding:24px;line-height:1.45}`
    + `h1{font-size:1.6rem;margin:0 0 .2rem}header p{color:#64748b;margin:0 0 1.2rem;font-size:.9rem}`
    + `.card{border:1px solid #e2e8f0;border-radius:10px;padding:14px 16px;margin:0 0 14px;page-break-inside:avoid;break-inside:avoid}`
    + `.card h2{font-size:1.1rem;margin:0 0 4px}.lvl{font-size:.8rem;color:#64748b;font-weight:400}.hid{font-size:.72rem;color:#ef4444;font-weight:400}`
    + `.meta{color:#64748b;font-size:.85rem;margin-bottom:6px}.vit{font-size:.9rem;margin-bottom:6px}`
    + `.stats{display:flex;flex-wrap:wrap;gap:10px;font-size:.85rem;color:#334155;margin-bottom:6px}`
    + `.card h3{font-size:.78rem;text-transform:uppercase;letter-spacing:.04em;color:#475569;margin:10px 0 3px}`
    + `.card ul{margin:0;padding-left:18px;font-size:.88rem}.card li{margin:2px 0}`
    + `.desc{font-size:.88rem;color:#334155;margin-top:8px;white-space:pre-wrap}`
    + `.data{margin-top:28px;font-size:.78rem;color:#64748b;border-top:1px solid #e2e8f0;padding-top:12px}`
    + `.data pre{background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;overflow:auto;white-space:pre-wrap;word-break:break-word;font-size:.72rem;color:#334155}`
    + `@media print{body{padding:0}.card{border-color:#cbd5e1}.data{display:none}}`;
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8">`
    + `<meta name="viewport" content="width=device-width,initial-scale=1">`
    + `<title>Bestiaire (${list.length})</title><style>${css}</style></head>`
    + `<body><header><h1>Bestiaire</h1><p>${fmtPlural(list.length, 'creature')} - exporte le ${e(new Date().toLocaleDateString('fr-FR'))}</p></header>`
    + `${list.map(card).join('')}`
    + `<details class="data"><summary>Donnees structurees (JSON) - pour analyse automatique</summary><pre>${jsonEmbed}</pre></details>`
    + `<script type="application/json" id="bestiaire-data">${jsonEmbed}</script>`
    + `</body></html>`;
}

Object.assign(bstHandlers, {
  // Galerie / navigation
  open:           (el) => _bstBulkMode ? _bstToggleBulkItem(el.dataset.id) : _bstOpen(el.dataset.id),
  exportBeasts:   ()   => _bstExportDocument(),
  close:          ()   => _bstClose(),
  step:           (el) => _bstStep(Number(el.dataset.step)),
  preview:        (el) => {
    const c = STORE.creatures.find(item => item.id === el.dataset.id);
    if (_bstCanShow(c) && c.imageUrl) openImageLightbox({ photos:[{ url:c.imageUrl }], alt:c.nom || 'Créature' });
  },
  createDraft:    ()   => _bstCreateDraft(),
  switchBest:     (el) => _bstSwitchBestiaire(el.dataset.id),
  selectBest:     (el) => { if (el.value === '__new__') _bstCreateBestiaire(); else _bstSwitchBestiaire(el.value); },
  createBest:     ()   => _bstCreateBestiaire(),
  setRole:        (el) => _bstSetRole(el.dataset.role),
  setRang:        (el) => _bstSetRang(el.dataset.rang ?? el.value),
  setType:        (el) => _bstSetType(el.dataset.type ?? el.value),
  setPrep:        (el) => _bstSetPrep(el.dataset.prep),
  bulkMode:       () => {
    _bstBulkMode = !_bstBulkMode;
    if (!_bstBulkMode) _bstBulkSelected.clear();
    STORE.activeId = null;
    _render();
  },
  bulkToggle:     (el, event) => { event?.stopPropagation?.(); _bstToggleBulkItem(el.dataset.id); },
  bulkSelectFiltered: () => {
    STORE.creatures.filter(creature => _beastMatchesFilters(creature)).forEach(creature => _bstBulkSelected.add(creature.id));
    _render();
  },
  bulkClear:      () => { _bstBulkSelected.clear(); _render(); },
  bulkRank:       (el) => {
    const rank = el.value;
    if (!rank || !RANG_STYLE[rank]) return;
    const label = _rankStyle(rank).label;
    _bstApplyBulk('rang', rank, count => `${fmtPlural(count, 'créature')} passée${count > 1 ? 's' : ''} au rang « ${label} ».`);
  },
  bulkVisibility: () => {
    const selected = _bstBulkItems();
    const hidden = !selected.every(creature => !!creature.hidden);
    _bstApplyBulk('hidden', hidden, count => {
      const plural = count > 1 ? 's' : '';
      return `${count} créature${plural} ${hidden ? `cachée${plural}` : `rendue${plural} visible${plural}`}.`;
    });
  },
  resetFilters:   ()   => _bstResetFilters(),
  search:         (el) => _bstSearchInput(el.value),
  clearSearch:    ()   => { STORE.searchVal = ''; _render(); document.getElementById('bst-search')?.focus(); },
  viewAs:         (el) => _bstViewAs(el.dataset.uid !== undefined ? el.dataset.uid : (el.value || '')),
  pickPlayer:     (el) => _bstViewAs(el.dataset.uid || ''),
  clearCarnet:    (el) => _bstClearCarnet(el.dataset.id),
  quickToggleHidden: (el, ev) => { ev?.stopPropagation?.(); _bstToggleHidden(el.dataset.id); },
  duplicateBeast: (el, ev) => { ev?.stopPropagation?.(); _bstDuplicateBeast(el.dataset.id); },

  // Panneau admin : Ã©dition inline
  updateNom:      (el) => _bstUpdateNom(el.dataset.id, el.value),
  update:         (el) => _bstUpdate(el.dataset.id, el.dataset.field, el.value),
  updateNum:      (el) => _bstUpdateNum(el.dataset.id, el.dataset.field, el.value),
  updateCarac:    (el) => _bstUpdateCarac(el.dataset.id, el.dataset.key, el.value),
  selectRang:     (el) => _bstSelectRangPanel(el.dataset.id, el.dataset.rang),
  toggleHidden:   (el) => _bstToggleHidden(el.dataset.id),
  dmgEdit:        ()   => { _bstDmgEdit = !_bstDmgEdit; _bstResyncPanel(); },
  setRel:         (el) => { const c = STORE.creatures.find(x => x.id === el.dataset.id); if (c) { _bstSetRel(c, el.dataset.t, el.dataset.k || null); _bstResyncPanel(); } },
  setForm:        (el) => { const c = STORE.creatures.find(x => x.id === el.dataset.id); if (!c) return; const cur = _bstFormOf(c, el.dataset.f)[el.dataset.ax] || ''; _bstSetForm(c, el.dataset.f, el.dataset.ax, cur === el.dataset.v ? '' : el.dataset.v); _bstResyncPanel(); },
  setEtatRel:     (el) => { const c = STORE.creatures.find(x => x.id === el.dataset.id); if (!c) return; const cur = _bstEtatOf(c, el.dataset.t); const cd = (STORE.conditions || []).find(x => x.id === el.dataset.t); _bstSetEtatRel(c, el.dataset.t, cur === el.dataset.v ? '' : el.dataset.v, cd?.label); _bstResyncPanel(); },
  applyProfil:    (el) => { const c = STORE.creatures.find(x => x.id === el.dataset.id); if (c) { _bstApplyProfil(c, parseInt(el.dataset.i)); _bstResyncPanel(); } },
  gotoDef:        ()   => { _bstScrollToSection('s-dmg'); const s = document.getElementById('s-dmg'); if (s) { s.classList.remove('bst-flash'); void s.offsetWidth; s.classList.add('bst-flash'); } },

  // Tiroir d'édition (v6) : ouvrir une arme / une capacité ; retour à la fiche.
  openArme:       (el) => { _bstDrawer = { cid: el.dataset.id, kind: 'arme', id: el.dataset.aid }; _bstResyncPanel(); },
  openTrait:      (el) => { _bstDrawer = { cid: el.dataset.id, kind: 'trait', ti: parseInt(el.dataset.ti) }; _bstResyncPanel(); },
  drawerBack:     ()   => { _bstDrawer = null; _bstTraitEd = null; _bstResyncPanel(); },

  // Défenses en puces : types / formes / états par menu d'ajout + retrait.
  relAdd:         (el) => { const c = STORE.creatures.find(x => x.id === el.dataset.id); if (c && el.value) { _bstSetRel(c, el.value, el.dataset.k); _bstResyncPanel(); } },
  relDel:         (el) => { const c = STORE.creatures.find(x => x.id === el.dataset.id); if (c) { _bstSetRel(c, el.dataset.t, null); _bstResyncPanel(); } },
  formSet:        (el) => { const c = STORE.creatures.find(x => x.id === el.dataset.id); if (c) { _bstSetForm(c, el.dataset.f, el.dataset.ax, el.value || ''); _bstResyncPanel(); } },
  formAdd:        (el) => { const c = STORE.creatures.find(x => x.id === el.dataset.id); if (!c || !el.value) return; const f = FORMS.find(x => x.k === el.value); _bstSetForm(c, el.value, f && f.hit ? 'toucher' : 'degats', f && f.hit ? 'dis' : 'vul'); _bstResyncPanel(); },
  formDel:        (el) => { const c = STORE.creatures.find(x => x.id === el.dataset.id); if (!c) return; _bstSetForm(c, el.dataset.f, 'toucher', ''); _bstSetForm(c, el.dataset.f, 'degats', ''); _bstResyncPanel(); },
  etatAdd:        (el) => { const c = STORE.creatures.find(x => x.id === el.dataset.id); if (!c || !el.value) return; const cd = (STORE.conditions || []).find(x => x.id === el.value); _bstSetEtatRel(c, el.value, el.dataset.k, cd?.label); _bstResyncPanel(); },
  etatDel:        (el) => { const c = STORE.creatures.find(x => x.id === el.dataset.id); if (c) { _bstSetEtatRel(c, el.dataset.t, '', null); _bstResyncPanel(); } },
  profClear:      (el) => { const c = STORE.creatures.find(x => x.id === el.dataset.id); if (!c) return; Object.assign(c, { absorptions: [], immunites: [], resistances: [], faiblesses: [], formesAttaque: {}, resistEtats: [] }); _bstQueueSave(c.id, { absorptions: [], immunites: [], resistances: [], faiblesses: [], formesAttaque: {}, resistEtats: [] }); _bstResyncPanel(); showNotif('Défenses effacées', 'success'); },

  // Attaques v3 : cible type, usage, effets à l'impact
  tgtSet:         (el) => { _bstSetTgt({ [el.dataset.k]: parseInt(el.value) || 0 }); _bstResyncPanel(); },
  usageSet:       (el) => _bstUsageSet(el.dataset.id, el.dataset.aid, el.dataset.v ?? el.value),
  usageV:         (el) => _bstUsageV(el.dataset.id, el.dataset.aid, el.value),
  armeFmt:        (el) => { const card = el.closest('.bst-arme-card'); const hid = card?.querySelector('input[data-f="format"]'); if (hid) hid.value = el.dataset.v; el.parentElement.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === el)); _bstSaveArmes(el.dataset.id, el); },
  armeAuto:       (el) => { const c = STORE.creatures.find(x => x.id === el.dataset.id); const a = c?.armesNaturelles?.find(x => x.id === el.dataset.aid); if (!a) return; a.toucherAuto = el.checked; _bstQueueSave(el.dataset.id, { armesNaturelles: c.armesNaturelles }); _bstResyncPanel(); },
  riderJs:        (el) => { const c = STORE.creatures.find(x => x.id === el.dataset.id); const a = c?.armesNaturelles?.find(x => x.id === el.dataset.aid); const r = (a?.effets || [])[parseInt(el.dataset.j)]; if (!r) return; r.js = el.checked ? { stat: 'constitution', dd: 12, ok: 'annule' } : null; _bstQueueSave(el.dataset.id, { armesNaturelles: c.armesNaturelles }); _bstResyncPanel(); },
  riderMenu:      (el) => { _bstRiderMenuAid = _bstRiderMenuAid === el.dataset.aid ? null : el.dataset.aid; _bstResyncPanel(); },
  addRider:       (el) => _bstAddRider(el.dataset.id, el.dataset.aid, parseInt(el.dataset.i)),
  rmRider:        (el) => _bstRmRider(el.dataset.id, el.dataset.aid, parseInt(el.dataset.j)),
  saveRider:      (el) => _bstSaveRider(el),
  armeTest:       (el) => _bstRunTest(el.dataset.id, el.dataset.aid),
  focusInput:     (el) => el.querySelector('input')?.focus(),

  // Traits v3 : cartes QUAND → ALORS
  traitMenu:      (el) => _bstTraitMenu(el.dataset.id),
  addTrait:       (el) => _bstAddTrait(el.dataset.id, parseInt(el.dataset.i)),
  rmTrait:        (el) => _bstRmTrait(el.dataset.id, parseInt(el.dataset.ti)),
  saveTrait:      (el) => _bstSaveTraitField(el),
  edWhen:         (el) => _bstEdWhen(el.dataset.id, parseInt(el.dataset.ti)),
  edFx:           (el) => _bstEdFx(el.dataset.id, parseInt(el.dataset.ti), parseInt(el.dataset.fi)),
  edClose:        ()   => _bstEdClose(),
  giveFx:         (el) => _bstGiveFx(el.dataset.id, parseInt(el.dataset.ti)),
  addFx:          (el) => _bstAddFx(el.dataset.id, parseInt(el.dataset.ti)),
  addFxPick:      (el) => _bstAddFxPick(el.dataset.id, parseInt(el.dataset.ti), el.value),
  rmFx:           (el) => _bstRmFx(el.dataset.id, parseInt(el.dataset.ti), parseInt(el.dataset.fi)),
  saveWhen:       (el) => _bstSaveWhen(el),
  saveFx:         (el) => _bstSaveFx(el),
  traitFxJs:      (el) => { const c = STORE.creatures.find(x => x.id === el.dataset.id); const t = _bstTraitArr(c)[parseInt(el.dataset.ti)]; const f = (t?.fx || [])[parseInt(el.dataset.fi)]; if (!f) return; f.js = el.checked ? { stat: 'constitution', dd: 12, ok: 'annule' } : null; _bstQueueSave(el.dataset.id, { traits: c.traits }); _bstResyncPanel(); },
  saveUses:       (el) => { const c = STORE.creatures.find(x => x.id === el.dataset.id); const t = _bstTraitArr(c)[parseInt(el.dataset.ti)]; if (!t) return; const v = parseInt(el.value); if (Number.isFinite(v) && v > 0) t.usages = v; else delete t.usages; _bstQueueSave(el.dataset.id, { traits: c.traits }); },
  traitUses:      (el) => _bstTraitUses(el.dataset.id, parseInt(el.dataset.ti), parseInt(el.dataset.d)),
  traitSauf:      (el) => _bstTraitSauf(el.dataset.id, parseInt(el.dataset.ti), parseInt(el.dataset.fi), el.dataset.t),

  // Vue joueur : estimations / dÃ©ductions
  setStat:        (el) => _bstSetStat(el.dataset.id, el.dataset.key, el.value),
  setDeduction:   (el) => _bstSetDeduction(el.dataset.id, el.dataset.key, el.value),
  toggleCertainty:(el) => _bstToggleCertainty(el),
  toggleRowCert:  (el) => _bstToggleRowCertainty(el),
  setRelGuess:    (el) => _bstSetPlayerRel(el),
  setLoot:        (el) => _bstSetLoot(el),
  clearLoot:      (el) => _bstClearLoot(el.dataset.id, el.dataset.idx),

  // Sections dynamiques (armes / actions / traits / butins)
  addArme:        (el) => _bstAddArme(el.dataset.id),
  tplArme:        (el) => _bstAddArmeFromTpl(el.dataset.id, parseInt(el.dataset.i, 10)),
  saveArmes:      (el) => _bstSaveArmes(el.dataset.id, el),
  removeArme:     (el) => _bstRemoveArme(el.dataset.id, el),
  dupArme:        (el) => _bstDupArme(el.dataset.id, el.dataset.aid),
  toggleArme:     (el) => _bstToggleArme(el.dataset.id, el.dataset.aid),
  addAction:      ()   => _bstAddAction(),
  editAction:     (el) => _bstEditAction(parseInt(el.dataset.idx)),
  removeAction:   (el) => _bstRemoveAction(parseInt(el.dataset.idx)),
  saveArr:        (el) => _bstSaveArr(el.dataset.id, el.dataset.type),
  saveOr:         (el) => _bstSaveOr(el.dataset.id, el.value),
  removeRow:      (el) => _bstRemovePanelRow(el.dataset.id, el.dataset.type, el),
  cycleChance:    (el) => _bstCycleChance(el.dataset.id, parseInt(el.dataset.idx)),
  drawLoot:       (el) => _bstDrawLoot(el.dataset.id),

  // Picker de butin (dÃ©lÃ©gation au composant partagÃ© shop-picker.js â€” pas de handlers locaux)
  pickerOpen:     (el) => _bstButinPickerOpen(el.dataset.id),
  pickerEdit:     (el) => _bstButinPickerOpen(el.dataset.id, parseInt(el.dataset.idx)),

  // Image
  openImage:      (el) => openBeastImageModal(el.dataset.id),
  saveImage:      (el) => _bstSaveImage(el.dataset.id),
  removeImage:    (el) => _bstRemoveImage(el.dataset.id),

  // Suppression crÃ©ature
  deleteBeast:    (el, ev) => { ev?.stopPropagation?.(); deleteBeast(el.dataset.id); },
});

registerActions({
  openBestiaryRanksAdmin: () => openBestiaryRanksAdmin(),
});
