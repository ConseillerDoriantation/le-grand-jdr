// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// BESTIARY.JS â€” Le Bestiaire
// âœ“ Admin : CRUD crÃ©atures, image+crop, attaques/traits/butins dynamiques
// âœ“ Joueur : galerie + suivi personnel (PV/PM live, notes)
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
import { isTypingTarget } from '../shared/typing-target.js';
import { loadCollection, getCachedCollection, addToCol, updateInCol, updateInAdventureCol, getCurrentAdventureId, getDocData, saveDoc, deleteFieldValue, batchUpdateInCol, useFullCollection } from '../data/firestore.js';
import { confirmDelete } from '../shared/crud.js';
import { unwatch, watchPageCollection, watchPageDoc } from '../shared/realtime.js';
import { openModal, closeModal, confirmModal, promptModal } from '../shared/modal.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { STATE } from '../core/state.js';
import { _ensureFeatureCss, navigate } from '../core/navigation.js';
import PAGES from './pages.js';
import { _esc, normalizeImageUrl, _norm, _searchIncludes, slugify, plural as fmtPlural } from '../shared/html.js';
import { consumeTargetEntity, setTargetEntity } from '../shared/entity-navigation.js';
import { loadDamageTypes } from '../shared/damage-types.js';
import { sortCharactersForDisplay, modStr, getModFromScore } from '../shared/char-stats.js';
import { panZoomCropHTML, attachPanZoomCrop } from '../shared/image-crop.js';
import { pickImageFile, readImageFileAsDataUrl } from '../shared/image-upload.js';
import { openImageLightbox } from '../shared/image-lightbox.js';
import { _rareteLabel, _rareteColor } from '../shared/rarity.js';
import { readShopIndex } from '../shared/shop-index.js';
import { drawCreatureLoot, lootChancePercent, rollLootFormula } from '../shared/loot-draw.js';
import { bindScopedActions } from '../shared/scoped-actions.js';
import { registerActions } from '../core/actions.js';
import { makeSortable } from '../shared/sortable-helper.js';
import { runeBadges } from '../shared/spell-action-card.js';
import { spellCostText, spellCostRes, _getSortAction } from './characters/spells-calc.js';
import { DAMAGE_RELATIONS } from '../shared/damage-profile.js';
import { FORMS, HIT_REL, DMG_REL, ETAT_REL, PROFILS, ON, HIT_FX, USAGE, RIDER_TPL, CR_STATS, hitFx, pHit, pCrit, odds, fmtP, parseDice, testAttack, makeCreatureText,
  WHEN, fxAllowed, traitTag, pvThreshold, TRAIT_TPL, whenDef, tfxDef, beastAttackRiderWarnings, attackTriggerIssue, legacyAttacks, ensureAttackIds, ARMES_TPL } from '../shared/creature-rules.js';
import { loadConditionLibrary } from '../shared/conditions.js';
import { calcCriticalEffectTotal } from '../shared/character-rules.js';
import { lsJson } from '../shared/local-storage.js';
import { creatureScore, creatureSpellStats, attackDamageLabel, attackDiceInput, naturalWeaponDamageFormula, spellWeapon } from '../shared/bestiary-combat.js';
import { BST_STAT_FIELD, carnetAttackRows, carnetFieldRows, setCarnetDeduction, mergeCarnetChanges, carnetValueChange, carnetCertaintyKey, carnetHasValue, carnetIsCertain, carnetProgress, carnetRelGuess, carnetSlotValue } from '../shared/bestiary-carnet.js';
import { openCatalogAdmin } from '../shared/catalog-admin.js';
import { catalogAutoPlural, catalogReplacementFor } from '../shared/catalog-admin-utils.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';
import { jsonClone } from '../shared/clone.js';
import { icon, summaryValue, actionFieldPatch, editorCreature, withoutCreatureRow, catalogueFacets, catalogueTools, catalogueHead, sortCreatures, modelResults, copyCombat, libraryRows, copyAbility, playerFindings, playerTerms } from './bestiary-workspace.js';
import { localDayKey } from '../shared/format.js';
import { changeInteraction, damageRows, defenseCount, prepareDefenses, previewProfile, renderDefenses } from './bestiary-defenses.js';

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
  order:'manual', filterPlace:'', layout:{}, pins:[],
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
  section: '', drafts: new Map(), trackerWrites:new Map(),
  playersList:   [],      // [{ uid, pseudo }] peuplÃ© cÃ´tÃ© admin
};


let _bstSortable = null;
let _bstDragBlockClick = false;
let _bstClickGuardInstalled = false;
let _bstReordering = false;
let _pendingTargetBeastId = null;
let _bstTableSource = null; // seulement pour l’aller-retour depuis une créature sur la table
let _pendingRouteBeastId = null;
let _bstTrackerLoaded = false;   // carnet lu au moins une fois (cf. _saveTracker)
let _bstTrackerRequest = 0;
let _bstVisit = 0;
let _bstBulkMode = false;
let _bstBulkWork = false;
const _bstBulkSelected = new Set();

function _bstRoute(sub = getRouteSub('bestiaire')) {
  const [id,book = 'main',section = ''] = String(sub || '').split('/');
  return { id:id === '_' ? '' : id,book,section };
}

function _bstSub(id, section = '') {
  const book = STORE.bestiaireId || 'main';
  if (book === 'main' && !(id && section)) return id || '';
  return [id || '_',book,id && section].filter(Boolean).join('/');
}

function _bstSyncRoute({ replace = false } = {}) {
  setRouteSub('bestiaire', _bstSub(STORE.activeId,STORE.section), { replace });
}

// ── Refonte fiche MJ (v2) — état local des sections éditables ─────────────────
let _bstRiderMenuAid = null;      // arme dont le menu « + effet à l'impact » est ouvert
let _bstDrawResult = null;        // dernier tirage d'essai du butin { id, txt }
let _bstShop = {};
const _bstShopItems = () => getCachedCollection('shop') || _bstShop.items;
// Éditeur ouvert sur la ligne d’attaque ou de capacité de la fiche MJ.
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
    && !STORE.filterPlace && STORE.order === 'manual'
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
  { key:'dexterite',    short:'Dex', label:'Dextérité' },
  { key:'intelligence', short:'Int', label:'Intelligence' },
  { key:'sagesse',      short:'Sag', label:'Sagesse' },
  { key:'constitution', short:'Con', label:'Constitution' },
  { key:'charisme',     short:'Cha', label:'Charisme' },
];

function _bstUuid() { return 'a_' + Math.random().toString(36).slice(2, 9); }

// Les sorts reprennent l’arme de référence, comme sur la table.
function _bstCreatureToChar(c) {
  const arme = spellWeapon(c?.armesNaturelles);
  const stats = creatureSpellStats(c);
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

function _bstActionInfo(a) {
  const { action, concentration } = _getSortAction(a);
  const mode = { action:'Action', action_bonus:'Action bonus', reaction:'Réaction' }[action];
  const distance = a.portee === 0 || a.portee === '0' ? 'Sur soi'
    : /^\d+$/.test(a.portee) ? fmtPlural(Number(a.portee),'case') : a.portee;
  const facts = [distance, concentration ? 'Concentration' : '',
    a.degats ? `Dégâts : ${a.degats}` : '', a.soin ? `Soin : ${a.soin}` : '',
    a.cooldownTurns ? `Recharge : ${fmtPlural(a.cooldownTurns,'tour')}` : '',
    a.zoneW && a.zoneH ? `Zone ${a.zoneW} × ${a.zoneH}` : '',
    a.noyau, ...(Array.isArray(a.types) ? a.types : [])].filter(v => typeof v === 'string' && v);
  return { mode, facts };
}

function _bstActionRow(a, idx) {
  const { mode,facts } = _bstActionInfo(a);
  const runes = Array.isArray(a.runes) ? runeBadges(a.runes,{className:'bst-rune'}) : '';
  return `<div class="bst-action-line">
    <button type="button" class="bst-eln" data-bst-action="editAction" data-idx="${idx}" aria-label="Modifier ${_esc(a.nom || 'l’action')}">
      <span class="bst-eln-t"><b>${_esc(a.nom || 'Action sans nom')}</b><em>${mode}</em>
        <span class="bst-cost">${_esc(spellCostText(a))}</span></span>
      ${facts.length ? `<span>${_esc(facts.join(' · '))}</span>` : ''}
      ${runes ? `<span class="bst-spell-runes">${runes}</span>` : ''}
      ${a.effet || a.info ? `<span class="bst-note-fx">${_esc(a.effet || a.info)}</span>` : ''}
      ${icon('edit')}
    </button>
    <button type="button" class="bst-tiny bst-danger" data-bst-action="removeAction" data-idx="${idx}" title="Supprimer" aria-label="Supprimer ${_esc(a.nom || 'cette action')}">${icon('bin')}</button>
  </div>`;
}

// Seuls les champs indépendants de la composition sont retouchés sur la fiche.
// Le moteur de sorts reste responsable des effets, des runes et de leur coût.
function _bstActionFields(a, idx) {
  const field = key => `data-bst-action="saveActionField" data-bst-on="change" data-field="${key}" data-idx="${idx}" data-action-id="${_esc(a.id || '')}"`;
  const classic = a.designMode === 'classic';
  const desc = a.effet == null && a.info != null ? 'info' : 'effet';
  const mode = _getSortAction(a).action;
  return `<div class="bst-inline-editor bst-action-editor" role="group" aria-label="Modifier l’action">
    <div class="bst-editor-head"><strong>${classic ? 'Action classique' : 'Sort'}</strong>
      <button type="button" class="bst-control" data-bst-action="fullAction" data-idx="${idx}">${icon('spell')} Éditeur complet</button>
      <button type="button" class="bst-control is-primary bst-done" data-bst-action="closeAction" data-idx="${idx}">${icon('check')} Terminé</button>
    </div>
    <div class="bst-builder">
      <label class="bst-builder-name">Nom<input class="bst-ae-name" ${field('nom')} value="${_esc(a.nom || '')}"></label>
      <label class="bst-ae-field"><span>Description</span><textarea rows="2" ${field(desc)}>${_esc(a[desc] || '')}</textarea></label>
      ${classic ? `<div class="bst-field-grid">
        <label>Type d’action<select ${field('actionMode')}>${[['action','Action'],['action_bonus','Action bonus'],['reaction','Réaction']].map(([value,label]) =>
          `<option value="${value}"${mode === value ? ' selected' : ''}>${label}</option>`).join('')}</select></label>
        <label>Recharge (tours)<input type="number" min="0" max="99" ${field('cooldownTurns')} value="${_esc(a.cooldownTurns ?? 0)}"></label>
        ${a.costResource !== 'none' ? `<label>Coût (${_esc(spellCostRes(a).label)})<input type="number" min="0" max="99" ${field('pm')} value="${_esc(a.pmOverride ?? a.pm ?? 0)}"></label>` : ''}
        ${!a.targetSelf && a.classicTarget !== 'self' ? `<label>Portée (cases)<input type="number" min="0" max="99" ${field('portee')} value="${_esc(a.portee ?? 1)}"></label>` : ''}
      </div>` : `<p class="bst-ae-hint">Utilise l’éditeur complet pour modifier les runes, le coût ou les effets.</p>`}
    </div>
  </div>`;
}

function _bstActionEditor(el, open) {
  const idx = Number(el.dataset.idx);
  const a = _bstCreature(STORE.activeId)?.actions?.[idx];
  if (!a || !_isAdminView()) return;
  const row = el.closest('.bst-action-line,.bst-action-editor');
  if (!row) return;
  const host = row.parentElement;
  row.outerHTML = open ? _bstActionFields(a,idx) : _bstActionRow(a,idx);
  const next = host.children[idx];
  if (open && next) _bstRevealEditor(next);
  next?.querySelector(open ? 'input' : 'button')?.focus({ preventScroll:true });
}

function _bstSaveActionField(el) {
  const c = _bstCreature(STORE.activeId);
  const { field,idx,actionId } = el.dataset;
  const a = c?.actions?.[idx];
  if (!a || String(a.id || '') !== actionId || !_isAdminView() || !el.isConnected) return;
  const patch = actionFieldPatch(a,field,el.value);
  if (!patch || !el.validity.valid) {
    el.value = el.defaultValue;
    showNotif(field === 'nom' ? 'Le nom ne peut pas être vide.' : 'Valeur invalide. La valeur précédente est conservée.','warning');
    return;
  }
  el.value = patch[field];
  el.defaultValue = el.value;
  const actions = [...c.actions];
  actions[idx] = { ...a,...patch };
  _bstQueueSave(c.id,{ actions });
}

function _bstSaveActions(c, actions, notify = true) {
  // Seul le tableau « actions » appartient à l’éditeur de sorts. Les attaques
  // des premières versions restent jouables sur la table tant qu’elles existent.
  _bstQueueSave(c.id,{ actions });
  _bstRefreshRows(c,'actions');
  if (_bstIsDraft(c.id)) {
    if (notify) showNotif('Action mise à jour dans le brouillon.');
    return;
  }
  document.dispatchEvent(new CustomEvent('bestiary:creature-updated',{ detail:{ id:c.id,patch:{actions} } }));
  _bstFlushSaves();
}

async function _bstEditAction(idx = -1, template = null) {
  const c = _bstCreature(STORE.activeId);
  if (!c || !_isAdminView() || (idx !== -1 && !c.actions?.[idx])) return;
  const visit = _bstVisit, original = jsonClone(c.actions || []);
  const current = () => visit === _bstVisit && STATE.currentPage === 'bestiaire' && _isAdminView() && STORE.activeId === c.id && _bstCreature(c.id);
  const mod = await _bstEnsureSpellsModule();
  if (!current()) return;
  const fakeItem = { actions:ensureAttackIds(jsonClone(original)), nom:c.nom || 'Créature' };
  if (template) idx = fakeItem.actions.push(template) - 1;
  const save = item => {
    const active = current();
    if (!active || !_bstSame(active.actions || [],original)) {
      showNotif('Cette fiche a changé. Rouvre l’action pour la modifier.','warning');
    } else _bstSaveActions(active,item.actions);
    return false; // statut dans la fiche ; un brouillon n’est pas encore enregistré
  };
  mod.editItemSpell(fakeItem,idx,save,_bstCreatureToChar(c));
}

// Restaurer uniquement si la liste est toujours celle issue du retrait. La
// fiche et le brouillon peuvent avoir changé pendant la durée du message.
function _bstRemoveRow(c, field, index, message) {
  const { id } = c, col = _bstCol(), visit = _bstVisit;
  const draft = _bstIsDraft(id) ? _bstDraft() : null;
  const before = jsonClone(c[field]);
  const after = withoutCreatureRow(before,field,index);
  const write = (target, rows) => {
    if (field === 'actions') return _bstSaveActions(target,rows,false);
    _bstQueueSave(id,{ [field]:rows });
    if (field === 'butins' && document.querySelector('.bst-rewards')) _bstSyncLootInfo(target,true);
    else _bstRefreshRows(target,field);
  };
  write(c,jsonClone(after));
  showNotif(message,'info',{ duration:8000, action:{
    label:'↶ Annuler',
    onClick:() => {
      const current = _bstCreature(id);
      if (STATE.currentPage !== 'bestiaire' || !_isAdminView() || col !== _bstCol() || visit !== _bstVisit
          || STORE.activeId !== id || (draft && (draft !== _bstDraft() || draft.saving)) || !_bstSame(current?.[field],after)) {
        return showNotif('Cette fiche a changé. Annulation impossible.','warning');
      }
      if (field === 'traits' && _bstDrawer?.kind === 'trait' && !_bstDrawer.addition && _bstDrawer.ti >= index) _bstDrawer.ti++;
      write(current,before);
    },
  } });
}

async function _bstRemoveAction(idx) {
  const c = _bstCreature(STORE.activeId);
  if (!_isAdminView() || !c?.actions?.[idx]) return;
  const visit = _bstVisit;
  if (!await confirmModal('Cette action sera retirée de la fiche.', { title:'Supprimer cette action ?',confirmLabel:'Supprimer' })) return;
  const active = _bstCreature(STORE.activeId);
  if (visit !== _bstVisit || !_isAdminView() || active?.id !== c.id || !_bstSame(active.actions,c.actions)) return;
  _bstRemoveRow(active,'actions',idx,'Action retirée.');
}

function _bstMod(c, statKey) {
  if (!statKey || statKey === 'none') return 0;
  return getModFromScore(creatureScore(c,statKey) ?? 10);
}
const _bstSgn = (n) => (n > 0 ? `+${n}` : String(n));
const _bstUsageTxt = (u) => (!u || u.k === 'volonte') ? '' : u.k === 'recharge' ? `recharge ${u.v || 5}–6` : `${u.v || 1}× par combat`;
// Ce que le VTT jettera réellement pour cette arme (mod de carac + bonus fixe).
function _bstResolveArme(c, a) {
  const dStat = a.degatsStat || 'force', tStat = a.toucherStat || dStat;
  const dMod = _bstMod(c, dStat);
  const fixed = parseInt(a.degatsFlat) || 0;
  const bonus = !String(a.degats || '').trim() ? 0 : dMod + fixed;
  const hit = a.toucherAuto ? null : _bstMod(c, tStat) + (parseInt(a.toucherFlat) || 0);
  const dice = String(a.degats || '').trim() || '0';
  const statLbl = (_BST_STAT_OPTIONS.find(s => s.key === dStat) || {}).short || '';
  return {
    hit, bonus,
    dmg: attackDamageLabel(dice,bonus),
    parts: dMod || fixed ? [dice, dMod && `${statLbl} ${_bstSgn(dMod)}`, fixed && `Fixe ${_bstSgn(fixed)}`].filter(Boolean).join(' · ') : '',
  };
}
// Ligne « résolue » lisible comme le jet : +3 au toucher · 2d8+4 Poison · contact.
function _bstAttackRange(a) {
  const cases = parseInt(a.portee) || 1;
  return cases === 1 ? 'Contact · 1 case' : fmtPlural(cases, 'case');
}

function _bstArmeLine(c, a) {
  const r = _bstResolveArme(c, a);
  const typeLbl = (STORE.damageTypes || []).find(t => t.id === a.damageTypeId)?.label || a.damageTypeId || '';
  return `<span class="bst-arme-hit">${a.toucherAuto ? 'touche auto' : `${_bstSgn(r.hit)} au toucher`}</span>
    <span class="bst-arme-dmgv">${a.degats ? `Dégâts : ${_esc(r.dmg)} ${_esc(typeLbl)}` : 'Sans dégâts de base'}</span>
    <span class="bst-arme-rng">${_esc(_bstAttackRange(a))}</span>${a.format === 'magique' ? '<span class="bst-arme-mag">magique</span>' : ''}
    ${a.usage && a.usage.k !== 'volonte' ? `<span class="bst-arme-use">${_esc(_bstUsageTxt(a.usage))}</span>` : ''}
    ${a.info ? `<span class="bst-arme-inf">▸ ${_esc(a.info)}</span>` : ''}`;
}

// Ligne repliée : nom, calcul et résumé des effets.
function _bstAttackEffects(a) {
  const T = _bstTxtOf();
  const diceCount = parseDice(a.degats).dice.length;
  return (a.effets || []).map(x => {
    const issue = attackTriggerIssue(x.quand,diceCount,a.toucherAuto);
    return `<span class="bst-eln-fx">↳ ${_esc(T.riderWhen(x))} : ${_esc(T.riderWhat(x))}${x.js?.stat && hitFx(x.k).save ? ` · ${_esc(T.jsTxt(x.js))}` : ''}
      ${issue ? `<span class="bst-ae-bad">Inactif : ${_esc(issue.reason)}.</span>` : ''}</span>`;
  }).join('');
}

function _bstSpellReference(weapons) {
  const active = spellWeapon(weapons);
  if (!active) return '';
  const label = a => a.nom || 'Attaque sans nom';
  if (weapons.length === 1) return `<p class="bst-attack-hint">Référence des sorts liés à l’arme : ${_esc(label(active))}.</p>`;
  return `<label class="bst-spell-reference">
    <span>Attaque de référence<small>Pour les sorts qui utilisent l’arme.</small></span>
    <select data-bst-action="spellReference" data-bst-on="change" aria-label="Attaque de référence des sorts">${weapons.map(a =>
      `<option value="${_esc(a.id)}"${a === active ? ' selected' : ''}>${_esc(label(a))} · ${_esc(_bstAttackRange(a))}</option>`
    ).join('')}</select>
  </label>`;
}

function _bstSetReference(id) {
  const c = _bstCreature(STORE.activeId);
  const rows = c?.armesNaturelles;
  if (!_isAdminView() || !rows?.some(a => a.id === id) || spellWeapon(rows)?.id === id) return;
  const armesNaturelles = rows.map(a => {
    const next = { ...a };
    if (a.id === id) next.referenceSort = true;
    else delete next.referenceSort;
    return next;
  });
  _bstQueueSave(c.id,{ armesNaturelles });
  _bstRefreshRows(c,'armesNaturelles');
  document.querySelector('.bst-spell-reference select')?.focus({ preventScroll:true });
}

function _bstArmeLineRow(c, a) {
  if (_bstDrawer?.cid === c.id && _bstDrawer.kind === 'arme' && !_bstDrawer.addition && _bstDrawer.id === a.id) return _bstInlineEditorBlock(c);
  return `<button type="button" class="bst-eln" data-bst-action="openArme" data-id="${_esc(c.id)}" data-aid="${_esc(a.id)}">
    <span class="bst-eln-t"><b>${_esc(a.nom || 'Sans nom')}</b>${c.armesNaturelles?.length > 1 && spellWeapon(c.armesNaturelles) === a ? '<em class="bst-weapon-ref">Référence des sorts</em>' : ''}</span>
    <span class="bst-eln-line">${_bstArmeLine(c,a)}</span>${_bstAttackEffects(a)}
    ${icon('edit')}</button>`;
}

function _bstTraitLineRow(c, t, ti) {
  if (_bstDrawer?.cid === c.id && _bstDrawer.kind === 'trait' && !_bstDrawer.addition && _bstDrawer.ti === ti) return _bstInlineEditorBlock(c);
  const T = _bstTxtOf(), tag = traitTag(t), fx = t.fx || [];
  const desc = _bstTraitDesc(t);
  return `<button type="button" class="bst-eln" data-bst-action="openTrait" data-id="${_esc(c.id)}" data-ti="${ti}">
    <span class="bst-eln-t"><b>${_esc(t.nom || 'Sans nom')}</b>
      <span class="bst-ttag ${tag}" title="${_esc(_BST_TRAIT_TAG[tag][1])}">${_BST_TRAIT_TAG[tag][0]}</span>
      ${t.usages ? `<em>${_esc(t.usages)} × par combat</em>` : ''}</span>
    ${fx.length ? `<span><strong>${_esc(T.whenTxt(t.quand || { k:'toujours' }))}</strong> · ${_esc(fx.map(f => T.tfxTxt(f)).join(' · '))}</span>` : ''}
    ${desc ? `<span class="bst-note-fx">${_esc(desc)}</span>` : ''}
    ${icon('edit')}</button>`;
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
const _bstRiderBad = (r, o) => attackTriggerIssue(r.quand,o.sizes.length,o.auto)?.reason;

// Éditeur d'un effet : Quand → Alors (+params) → Résiste (JS). Selects = change
// (structure), nombres/dés = input (patch des % seuls, focus préservé).
function _bstRiderEditor(c, a, r, j) {
  const d = hitFx(r.k), base = `data-id="${_esc(c.id)}" data-aid="${_esc(a.id)}" data-j="${j}"`;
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
    <div class="bst-ae-odds" data-rodds="${_esc(a.id)}:${j}">${_bstRiderOddsShort(c, a, r)}</div>
    <button type="button" class="bst-ae-x" data-bst-action="rmRider" ${base} title="Retirer cet effet" aria-label="Retirer cet effet">×</button>
  </div>`;
}
// Probabilité courte affichée sous un effet : « ≈ 3,4 % des attaques ».
const _bstDiceValid = a => _bstDrawer?.invalidDice == null && attackDiceInput(a.degats) != null;
const _bstDiceHint = 'Ex. 2d6 + 1 ou 5. Laisse vide pour une attaque qui applique seulement ses effets.';
const _bstDiceError = 'Formule non enregistrée. Utilise un montant fixe ou un seul groupe de 1 à 30 dés (ex. 2d6 + 1).';

function _bstRiderOddsShort(c, a, r) {
  if (!_bstDiceValid(a)) return '';
  const o = _bstAtkCtx(c, a), bad = _bstRiderBad(r, o), od = odds(r, o);
  return bad ? `<span class="bst-ae-bad">Impossible : ${_esc(bad)}.</span>` : `≈ <b>${fmtP(od.p)}</b> des attaques`;
}
// Carte d'attaque à deux états : ligne résolue toujours visible, réglages repliés.
// Le labo emploie les mêmes jets d’essai que les règles des créatures.
// Aucune action, consommation de ressource ou entrée du chat n’est envoyée au VTT.
function _bstSimulation(c, a) {
  if (!_bstDiceValid(a)) return '<p class="bst-ae-bad">Corrige la formule de dégâts pour reprendre la simulation.</p>';
  const o = _bstAtkCtx(c,a);
  const hit = pHit(o), crit = pCrit(o);
  const resolved = _bstResolveArme(c,a);
  const type = (STORE.damageTypes || []).find(t => t.id === a.damageTypeId)?.label || a.damageTypeId || '';
  const text = _bstTxtOf();
  const low = parseDice(o.dice).flat + o.flat + o.sizes.length;
  const high = low + o.sizes.reduce((v,n) => v+n-1,0);
  const bounds = high > low ? `${Math.max(0,low)} à ${Math.max(0,high)}${high > 1 ? ' dégâts' : ' dégât'} hors critique` : 'Valeur fixe';
  const effects = (a.effets || []).map(r => {
    const bad = _bstRiderBad(r,o);
    return `<li><b>${_esc(text.riderWhen(r))}</b><span>${_esc(text.riderWhat(r))}</span>
      ${r.js?.stat && hitFx(r.k).save ? `<small>${_esc(text.jsTxt(r.js))}</small>` : ''}
      <small class="${bad ? 'bst-ae-bad':''}">${bad ? `Déclenchement impossible : ${_esc(bad)}.` : `${_esc(fmtP(odds(r,o).p))} des essais`}</small></li>`;
  }).join('');
  return `<h3>${_esc(a.nom || 'Attaque sans nom')}</h3>
    <p>${_esc(_bstAttackRange(a))} · ${a.format === 'magique' ? 'Magique':'Physique'} · ${_esc(_bstUsageTxt(a.usage) || 'À volonté')}</p>
    <div class="bst-prob"><span>${o.auto ? 'Touche automatique' : `Toucher ${_bstSgn(o.bonus)}`}</span><b>${_esc(fmtP(hit))}</b></div>
    <div class="bst-prob-track" aria-hidden="true"><div style="width:${hit*100}%"></div></div>
    <small>${o.auto ? 'Pas de dé de toucher' : `Contre CA ${o.ca} · dont ${_esc(fmtP(crit))} de critiques`}</small>
    <div class="bst-prob"><span>${_esc(a.degats ? type : 'Sans dégâts de base')}</span><b>${_esc(resolved.dmg)}</b></div>
    ${a.degats ? `${resolved.parts ? `<small>${_esc(resolved.parts)}</small>` : ''}<small>${bounds}</small>` : ''}
    ${effects ? `<ul>${effects}</ul>` : ''}`;
}

function _bstLab(c,a) {
  const target = _bstTgt();
  return `<details class="bst-lab bst-lab-test">
    <summary class="bst-side-label">${icon('sword')} Simuler l’attaque ${icon('next')}</summary>
    <div data-bst-sim>${_bstSimulation(c,a)}</div>
    <div class="bst-target">
      <label>CA cible<input type="number" aria-label="CA de la cible d’essai" data-bst-action="tgtSet" data-bst-on="input" data-k="ca" value="${target.ca}"></label>
      <label>Bonus de sauvegarde<input type="number" aria-label="Bonus de sauvegarde de la cible" data-bst-action="tgtSet" data-bst-on="input" data-k="js" value="${target.js}"></label>
    </div>
    <button type="button" class="bst-control" data-bst-action="armeTest" data-id="${_esc(c.id)}" data-aid="${_esc(a.id)}"${_bstDiceValid(a) ? '':' disabled'}>Tester l’attaque</button>
    <output class="bst-ae-testres" aria-live="polite"></output>
    <small>Essai local, sans capacités conditionnelles ni défenses de la cible.</small>
  </details>`;
}

function _bstRefreshSimulation(c,a) {
  const panel = document.querySelector('.bst-pn-drawer');
  const results = panel?.querySelector('[data-bst-sim]');
  if (!results || !a) return;
  results.innerHTML = _bstSimulation(c,a);
  const valid = _bstDiceValid(a);
  panel.querySelector('[data-bst-action="armeTest"]').disabled = !valid;
  panel.querySelector('[data-f="degats"]').setAttribute('aria-invalid', String(!valid));
  const help = panel.querySelector('#bst-dice-help');
  help.classList.toggle('bst-ae-bad', !valid);
  const hint = valid ? _bstDiceHint : _bstDiceError;
  if (help.textContent !== hint) help.textContent = hint;
  _bstShowSaveState();
  panel.querySelector('.bst-ae-testres').textContent = '';
  panel.querySelectorAll('[data-rodds]').forEach((host,idx) => {
    const rider = a.effets?.[idx];
    if (rider) host.innerHTML = _bstRiderOddsShort(c,a,rider);
  });
}

function _bstRenderArmeRow(a, c) {
  const cid = _esc(c.id), aid = _esc(a.id);
  const u = a.usage || { k:'volonte' };
  const inA = `data-bst-action="saveArmes" data-bst-on="input" data-id="${cid}"`;
  const chA = `data-bst-action="saveArmes" data-bst-on="change" data-id="${cid}"`;
  const statSel = (f, v) => `<select data-f="${f}" ${chA}>${_BST_STAT_OPTIONS.map(s =>
    `<option value="${s.key}"${s.key === (v || 'force') ? ' selected' : ''}>${_esc(s.label)}${s.key === 'none' ? '' : ` (${_bstSgn(_bstMod(c,s.key))})`}</option>`).join('')}</select>`;
  const currentType = a.damageTypeId || 'physique';
  const types = [...(STORE.damageTypes || [])];
  if (!types.some(t => t.id === currentType)) types.push({ id:currentType, label:currentType });
  const typeSel = `<select data-f="damageTypeId" ${chA}>${types.map(t =>
    `<option value="${_esc(t.id)}"${currentType === t.id ? ' selected' : ''}>${_esc(t.label)}</option>`).join('')}</select>`;
  const seg = (action, opts, cur) => `<div class="bst-ae-seg">${opts.map(([k,l]) =>
    `<button type="button" aria-pressed="${cur === k}" data-bst-action="${action}" data-id="${cid}" data-aid="${aid}" data-f="format" data-v="${k}">${_esc(l)}</button>`).join('')}</div>`;
  return `<div class="bst-arme-card bst-builder" data-arme-id="${aid}">
    <label class="bst-builder-name">Nom de l’attaque<input class="bst-ae-name" data-f="nom" value="${_esc(a.nom || '')}" placeholder="Ex. Souffle de givre" ${inA}></label>
    <div class="bst-field-grid">
      <label>Portée en cases<input type="number" min="1" step="1" data-f="portee" value="${_esc(parseInt(a.portee) || 1)}" ${inA}></label>
      <div><span>Nature</span>${seg('armeFmt',[['physique','Physique'],['magique','Magique']],a.format || 'physique')}</div>
    </div>
    <section>
      <div class="bst-ae-bh"><b>Toucher</b><label class="bst-ae-ck"><input type="checkbox" data-bst-action="armeAuto" data-bst-on="change" data-id="${cid}" data-aid="${aid}" data-f="toucherAuto"${a.toucherAuto ? ' checked':''}>Automatique</label></div>
      ${a.toucherAuto ? '<p class="bst-ae-hint">Aucun jet de toucher. Les effets sur critique ne pourront pas se déclencher.</p>' : `<div class="bst-field-grid">
        <label>Caractéristique${statSel('toucherStat',a.toucherStat || a.degatsStat)}</label>
        <label>Bonus fixe<input type="number" data-f="toucherFlat" value="${_esc(a.toucherFlat ?? 0)}" ${inA}></label></div>`}
    </section>
    <section>
      <div class="bst-ae-bh"><b>Dégâts de base</b></div>
      <div class="bst-field-grid damage">
        <label>Dés<input data-f="degats" aria-invalid="${!_bstDiceValid(a)}" aria-describedby="bst-dice-help" value="${_esc(_bstDrawer?.invalidDice ?? a.degats ?? '')}" placeholder="Aucun" ${inA}></label>
        <label>Caractéristique${statSel('degatsStat',a.degatsStat)}</label>
        <label>Bonus fixe<input type="number" data-f="degatsFlat" value="${_esc(a.degatsFlat ?? 0)}" ${inA}></label>
        <label>Type${typeSel}</label>
      </div>
      <p class="bst-ae-hint${_bstDiceValid(a) ? '' : ' bst-ae-bad'}" id="bst-dice-help" role="status">${_bstDiceValid(a) ? _bstDiceHint : _bstDiceError}</p>
    </section>
    <section>
      <div class="bst-ae-bh"><b>Utilisation</b></div>
      <div class="bst-availability">${seg('usageSet',[['volonte','À volonté'],['recharge','Recharge'],['combat','Par combat']],u.k)}
        ${u.k === 'volonte' ? '' : `<label>${u.k === 'recharge' ? 'Seuil sur 1d6' : 'Utilisations'}
          <input type="number" min="1" ${u.k === 'recharge' ? 'max="6"' : ''} value="${_esc(u.v ?? 1)}" data-bst-action="usageV" data-bst-on="change" data-id="${cid}" data-aid="${aid}"></label>`}
      </div>
    </section>
    <section class="bst-ae-blk">
      <div class="bst-ae-bh"><b>Effets sur la cible</b>
        <button type="button" class="bst-control" data-bst-action="riderMenu" data-aid="${aid}" aria-expanded="${_bstRiderMenuAid === a.id}">${icon('book')} Modèles</button></div>
      ${(a.effets || []).map((r,j) => _bstRiderEditor(c, a, r, j)).join('')}
      ${_bstRiderMenuAid === a.id ? _bstRiderMenuHtml(c, a) : `<button type="button" class="bst-ae-add" data-bst-action="addRider" data-i="-1" data-id="${cid}" data-aid="${aid}">${icon('plus')} Ajouter un effet</button>`}
    </section>
    <label class="bst-ae-field"><span class="bst-ae-l">Note du MJ</span><textarea class="bst-ae-note" data-f="info" rows="2" placeholder="Indication libre, sans effet automatique." ${inA}>${_esc(a.info || '')}</textarea></label>
  </div>`;
}

// Ajoute une attaque vide (hérite portée/format/type de la dernière), l'ouvre.
function _bstOldAttacks(c, attacks) {
  const name = fmtPlural(attacks.length,'attaque');
  return `<div class="bst-elns">
    ${attacks.map(a => `<div class="bst-eln bst-old-attack">
      <span class="bst-eln-t"><b>${_esc(a.nom)}</b><span class="bst-eln-line">${_bstArmeLine(c,a)}</span></span>
    </div>`).join('')}</div>
    <p class="bst-attack-hint">Ces attaques de l’ancien Bestiaire sont utilisées en jeu. Reprends-les pour les modifier ou en ajouter, sans perdre les formules existantes.</p>
    <button type="button" class="bst-control" data-bst-action="keepAttacks" data-id="${_esc(c.id)}">${icon('edit')} Reprendre ${name}</button>`;
}

async function _bstKeepAttacks(id) {
  const c = _bstCreature(id), visit = _bstVisit;
  if (!c || !_isAdminView() || !legacyAttacks(c).length) return;
  if (!await confirmModal('Les formules et les bonus actuels seront repris tels quels, sans ajouter de bonus de caractéristique.',
    { title:'Reprendre les attaques dans l’éditeur ?', confirmLabel:'Reprendre' })) return;
  const current = _bstCreature(id);
  if (!current || STORE.activeId !== id || visit !== _bstVisit || !_isAdminView()) return;
  if (!_bstSame(c.attaques,current.attaques) || current.armesNaturelles?.length) {
    showNotif('Cette créature a changé. Vérifie ses attaques avant de réessayer.', 'error');
    return;
  }
  // Les anciennes lignes sans dégâts n’étaient pas jouées : ne pas les effacer.
  _bstQueueSave(id, { armesNaturelles:legacyAttacks(current), attaques:current.attaques.filter(a => !a?.degats) });
  _bstResyncPanel();
}

function _bstAddArme(cid) {
  const c = _bstCreature(cid); if (!c) return;
  const last = c.armesNaturelles?.at(-1);
  const a = { id: _bstUuid(), nom: '', degats: '1d6', degatsStat: 'force', degatsFlat: 0, toucherStat: 'force', toucherFlat: 0, toucherAuto: false,
    portee: parseInt(last?.portee) || 1, format: last?.format || 'physique', damageTypeId: last?.damageTypeId || 'physique', info: '' };
  _bstNewRow(cid,'arme',a);
}
// Crée une arme naturelle depuis un gabarit (ARMES_TPL) : jouable en un clic.
function _bstAddArmeFromTpl(cid, i) {
  const c = _bstCreature(cid); if (!c) return;
  const tpl = ARMES_TPL[i]; if (!tpl) return;
  const a = { degatsFlat: 0, toucherFlat: 0, toucherAuto: false, info: '', ...jsonClone(tpl.a), id: _bstUuid() };
  a.toucherStat = a.toucherStat || a.degatsStat || 'force';
  // Replie le type de dégâts sur un type existant de la base si le gabarit en cite un absent.
  const types = STORE.damageTypes || [];
  if (!types.some(t => t.id === a.damageTypeId)) a.damageTypeId = types[0]?.id || 'physique';
  _bstNewRow(cid,'arme',a);
}
function _bstDupArme(cid, aid) {
  if (_bstDrawer?.invalidDice != null) { _bstFocusDice(); return; }
  const c = _bstCreature(cid); if (!c) return;
  const src = (c.armesNaturelles || []).find(a => a.id === aid); if (!src) return;
  const cp = { ...jsonClone(src), id: _bstUuid(), nom: `${src.nom || 'Attaque'} (bis)` };
  _bstNewRow(cid,'arme',cp);
}

// Un seul champ change à la fois. Ne pas reconstruire l’arme en relisant les
// contrôles visibles : le mode automatique masque le toucher sans l’effacer.
function _bstSaveArmes(cid, el) {
  const c = _bstEditorCreature(cid);
  const aid = el.closest('.bst-arme-card')?.dataset.armeId;
  const a = c?.armesNaturelles?.find(x => x.id === aid);
  const field = el.dataset.f;
  if (!a || !['nom','degats','degatsStat','degatsFlat','toucherStat','toucherFlat','portee','format','damageTypeId','info'].includes(field)) return;
  if (field === 'degats') {
    // Conserver la saisie partielle dans l’éditeur, y compris si un réglage
    // redessine le formulaire. L’auto-enregistrement ne voit que la valeur valide.
    if (_bstDrawer?.id !== aid) return;
    const formula = attackDiceInput(el.value);
    if (formula === null) {
      _bstDrawer.invalidDice = el.value;
      _bstRefreshSimulation(c,a);
      return;
    }
    delete _bstDrawer.invalidDice;
    if (formula === a.degats) { _bstRefreshSimulation(c,a); return; }
    a.degats = formula;
  } else if (field === 'portee') a.portee = Math.max(1,parseInt(el.value) || 1);
  else a[field] = field === 'format' ? el.dataset.v : el.type === 'number' ? (parseInt(el.value) || 0) : el.value.trim();
  _bstSaveEditedRow(cid,{ armesNaturelles:c.armesNaturelles });
  _bstRefreshSimulation(c,a);
}

// ── Actions A2a : usage + effets à l'impact (mutent la mémoire + _bstQueueSave) ──
function _bstUsageSet(cid, aid, k) {
  const c = _bstEditorCreature(cid); if (!c) return;
  const a = (c.armesNaturelles || []).find(x => x.id === aid); if (!a) return;
  if (k === 'volonte') delete a.usage;
  else a.usage = { k, v: a.usage?.k === k ? a.usage.v : (USAGE.find(x => x.k === k)?.def ?? 1) };
  _bstSaveEditedRow(cid, { armesNaturelles: c.armesNaturelles });
  _bstRefreshEditor();
}
function _bstUsageV(cid,aid,el) {
  const c = _bstEditorCreature(cid);
  const a = c?.armesNaturelles?.find(x => x.id === aid);
  if (!a?.usage) return;
  const count = Math.max(1,parseInt(el.value) || 1);
  a.usage.v = a.usage.k === 'recharge' ? Math.min(6,count) : count;
  el.value = a.usage.v;
  _bstSaveEditedRow(cid,{ armesNaturelles:c.armesNaturelles });
  _bstRefreshSimulation(c,a);
}
// Galerie de modèles d'effet à l'impact — option SECONDAIRE, ouverte à la demande
// (le flux principal « ＋ Ajouter un effet » pose un effet vide directement éditable).
function _bstRiderMenuHtml(c, a) {
  const tpls = RIDER_TPL.map((x, i) => `<button type="button" class="bst-ae-tpl" data-bst-action="addRider" data-i="${i}" data-id="${_esc(c.id)}" data-aid="${_esc(a.id)}"><b>${_esc(x.lbl)}</b><small>${_esc((ON.find(o => o.k === x.r.quand)?.sh || x.r.quand) + ' · ' + hitFx(x.r.k).lbl)}</small></button>`).join('');
  return `<div class="bst-ae-gal"><div class="bst-ae-bh"><b>Choisir un modèle</b><button type="button" class="bst-ae-cancel" data-bst-action="riderMenu" data-aid="${_esc(a.id)}">Annuler</button></div>
    <div class="bst-ae-tpls">${tpls}<button type="button" class="bst-ae-tpl blank" data-bst-action="addRider" data-i="-1" data-id="${_esc(c.id)}" data-aid="${_esc(a.id)}"><b>Vide</b><small>à régler soi-même</small></button></div></div>`;
}
function _bstAddRider(cid, aid, i) {
  const c = _bstEditorCreature(cid); if (!c) return;
  const a = (c.armesNaturelles || []).find(x => x.id === aid); if (!a) return;
  const r = i >= 0
    ? jsonClone(RIDER_TPL[i].r)
    : { quand: 'touche', k: 'etat', ...jsonClone(hitFx('etat').def) };
  a.effets = [...(a.effets || []), r];
  _bstRiderMenuAid = null;
  _bstSaveEditedRow(cid, { armesNaturelles: c.armesNaturelles });
  _bstRefreshEditor();
}
function _bstRmRider(cid, aid, j) {
  const c = _bstEditorCreature(cid); if (!c) return;
  const a = (c.armesNaturelles || []).find(x => x.id === aid); if (!a) return;
  (a.effets || []).splice(j, 1);
  if (!a.effets.length) delete a.effets;
  _bstSaveEditedRow(cid, { armesNaturelles: c.armesNaturelles });
  _bstRefreshEditor();
}
// Édition d'un champ d'effet. Select = changement de structure → re-render ; input
// (nombre/dés) → mutation + patch du seul décompte de %, le champ garde son focus.
function _bstSaveRider(el) {
  const cid = el.dataset.id, aid = el.dataset.aid, j = parseInt(el.dataset.j);
  const c = _bstEditorCreature(cid); if (!c) return;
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
  _bstSaveEditedRow(cid, { armesNaturelles: c.armesNaturelles });
  if (el.tagName === 'SELECT') { _bstRefreshEditor(); return; }
  _bstRefreshSimulation(c,a);
}
// Jet d'essai ⚄ : un tirage contre la cible type. Le bonus critique vient de la
// VRAIE formule de l'aventure (calcCriticalEffectTotal), injectée en hook pur.
function _bstRunTest(cid, aid) {
  const c = _bstEditorCreature(cid); if (!c) return;
  const a = (c.armesNaturelles || []).find(x => x.id === aid); if (!a || !_bstDiceValid(a)) return;
  const o = _bstAtkCtx(c, a);
  o.critTotal = (args) => calcCriticalEffectTotal(args);
  const output = document.querySelector('.bst-ae-testres');
  if (output) output.innerHTML = _bstTestLine(testAttack(o));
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
      const lbl = _esc(hitFx(o.r.k)?.lbl || o.r.k);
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
  const base = `data-id="${_esc(c.id)}" data-ti="${ti}" data-fi="${fi}"`;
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
  const saufRow = f.k === 'regen' ? `<div class="bst-ae-s">${(STORE.damageTypes || []).map(d => `<button type="button" class="bst-ae-mini${(f.sauf || []).includes(d.id) ? ' on' : ''}" data-bst-action="traitSauf" data-id="${_esc(c.id)}" data-ti="${ti}" data-fi="${fi}" data-t="${d.id}">${_esc(d.label)}</button>`).join('')}</div>` : '';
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
function _bstTraitPreview(t) {
  const T = _bstTxtOf(), tag = traitTag(t);
  const effects = t.fx || [];
  return `<div class="bst-side-label">${icon('spell')} En jeu</div>
    <h3>${_esc(t.nom || 'Capacité sans nom')}</h3>
    ${t.quand ? `<p>${_esc(T.whenTxt(t.quand))}</p>` : ''}
    ${effects.length ? `<ul>${effects.map(f => `<li><b>${_esc(T.tfxTxt(f))}</b></li>`).join('')}</ul>` : ''}
    ${t.usages ? `<p>${fmtPlural(t.usages,'utilisation')} par combat</p>` : ''}
    ${_bstTraitDesc(t) ? `<p class="bst-preview-quote">${_esc(_bstTraitDesc(t))}</p>` : ''}
    <div class="bst-trait-mode">${t.quand && !effects.length ? '<strong>Sans effet</strong><small>Choisis un effet pour activer ce déclencheur en jeu.</small>' :
      `<strong>${_BST_TRAIT_TAG[tag][0]}</strong><small>${_BST_TRAIT_TAG[tag][1]}</small>`}</div>`;
}

function _bstUpdateTraitPreview(t) {
  const host = document.querySelector('[data-bst-trait-preview]');
  if (host) host.innerHTML = _bstTraitPreview(t);
}

function _bstTraitCard(c, t, ti, T) {
  const q = t.quand, w = q ? whenDef(q.k) : null, fx = t.fx || [];
  const base = `data-id="${_esc(c.id)}" data-ti="${ti}"`;
  const optQ = (x) => `<option value="${x.k}"${q?.k === x.k ? ' selected' : ''}>${_esc(x.lbl)}</option>`;
  const qSel = `<select aria-label="Déclencheur de la capacité" class="bst-ae-tok" data-bst-action="saveWhen" data-bst-on="change" data-wf="k" ${base}><option value=""${!q ? ' selected' : ''}>Texte seul (aucune règle)</option><optgroup label="Tant que… (continu)">${WHEN.filter(x => x.fam === 'mod').map(optQ).join('')}</optgroup><optgroup label="Quand… (déclencheur)">${WHEN.filter(x => x.fam === 'evt').map(optQ).join('')}</optgroup></select>`;
  const wSel = (f, opts, v) => `<select class="bst-ae-tok" data-bst-action="saveWhen" data-bst-on="change" data-wf="${f}" ${base}>${opts.map(([k, l]) => `<option value="${k}"${String(k) === String(v ?? '') ? ' selected' : ''}>${_esc(l)}</option>`).join('')}</select>`;
  const wNum = (f, v) => `<input type="number" class="bst-ae-tok" value="${_esc(v ?? '')}" data-bst-action="saveWhen" data-bst-on="input" data-wf="${f}" ${base}>`;
  let qp = '';
  if (q?.k === 'pv') qp = `${wSel('cmp', [['le', '≤'], ['ge', '≥']], q.cmp)}${wNum('v', q.v)}${wSel('u', [['pct', '% PV max'], ['pv', 'PV']], q.u)}<span class="bst-ae-mut">${_esc(_bstPvThTxt(c, q))}</span>`;
  else if (q?.k === 'cible') qp = wSel('etat', (STORE.conditions || []).map(x => [x.id, `${x.icon || ''} ${x.label}`]), q.etat);
  else if (q?.k === 'charge') qp = `<span>≥</span>${wNum('cases', q.cases)}<span>case(s)</span>`;
  else if (q?.k === 'touchee') qp = wSel('portee', [['contact', 'au contact'], ['toute', 'par toute attaque']], q.portee);
  const hint = !q ? `Choisis « ${whenDef('toujours').lbl} » pour un effet passif, ou un événement pour le déclencher.` : (w.fam === 'mod' ? 'Actif tant que la condition est vraie.' : 'Se déclenche à ce moment-là.') + (w.ask ? ' Le VTT le proposera au MJ, qui confirme.' : '');
  const left = q ? fxAllowed(q.k).filter(f => !fx.some(x => x.k === f.k)) : [];
  const addFx = (q && left.length) ? `<select aria-label="Ajouter un effet à la capacité" class="bst-ae-add bst-ae-addfx" data-bst-action="addFxPick" data-bst-on="change" ${base}><option value="">${fx.length ? '＋ Ajouter un effet' : 'Choisir un effet…'}</option>${left.map(f => `<option value="${f.k}">${_esc(f.lbl)}</option>`).join('')}</select>` : '';
  const cross = fx.some(f => f.k === 'avantage' || f.k === 'desavantage') ? `<div class="bst-tr-cross">Ce réglage modifie les jets de la créature. <button type="button" class="bst-lnk" data-bst-action="gotoDef" data-id="${_esc(c.id)}">Régler ceux de ses adversaires dans Défenses</button></div>` : '';
  return `<div class="bst-tr-card bst-builder">
    <label class="bst-builder-name">Nom de la capacité<input class="bst-ae-name" value="${_esc(t.nom || '')}" placeholder="Nom de la capacité" data-bst-action="saveTrait" data-bst-on="input" data-tf="nom" ${base}></label>
    <div class="bst-ae-form">
      <span class="bst-ae-l">Déclencheur</span><div class="bst-ae-s">${qSel}${qp}</div>
      <span></span><p class="bst-ae-hint">${_esc(hint)}</p>
      ${q && w.fam === 'evt' ? `<span class="bst-ae-l">Limite</span><div class="bst-ae-s"><input type="number" aria-label="Utilisations par combat" min="1" class="bst-ae-tok" value="${t.usages ?? ''}" placeholder="∞" data-bst-action="saveUses" data-bst-on="input" ${base}><span>× par combat</span><span class="bst-ae-mut">vide = illimité</span></div>` : ''}
    </div>
    ${q ? `<div class="bst-ae-blk"><div class="bst-ae-bh"><b>Effets</b></div>${fx.map((f, fi) => _bstTraitFxRow(c, t, ti, fi, T)).join('')}${addFx}</div>${cross}` : ''}
    <label class="bst-ae-field"><span class="bst-ae-l">Texte affiché</span><textarea class="bst-ae-note" data-bst-action="saveTrait" data-bst-on="input" data-tf="desc" rows="2" placeholder="La règle en clair ou une phrase d’ambiance." ${base}>${_esc(_bstTraitDesc(t))}</textarea></label>
  </div>`;
}
// Menu de modèles de traits (prêts à l'emploi) + trait libre.
function _bstTraitMenuHtml(c, T) {
  return `<div class="bst-rmenu">${TRAIT_TPL.map((x, i) => {
    const t = x.t, tag = traitTag(t);
    const sub = (t.fx || []).length ? `${_esc(T.whenTxt(t.quand || { k: 'toujours' }))} → ${_esc((t.fx || []).map(f => T.tfxTxt(f)).join(' + '))}` : 'Trait purement descriptif.';
    return `<button type="button" class="bst-rmi" data-bst-action="addTrait" data-i="${i}" data-id="${_esc(c.id)}"><b>${_esc(x.lbl)}${tag !== 'txt' ? ` <span class="bst-ttag ${tag}">${_BST_TRAIT_TAG[tag][0]}</span>` : ''}</b><span>${sub}</span></button>`;
  }).join('')}</div>`;
}

// ── Mutations A3 (mutent la mémoire + _bstQueueSave, comme les riders) ──────────
function _bstTraitArr(c) { return Array.isArray(c.traits) ? c.traits : []; }
function _bstAddTrait(cid, i) {
  const c = _bstCreature(cid); if (!c) return;
  const tpl = i >= 0 ? TRAIT_TPL[i] : TRAIT_TPL[TRAIT_TPL.length - 1]; // dernier = « Trait libre »
  if (!tpl) return;
  const t = jsonClone(tpl.t);
  if (tpl === TRAIT_TPL.at(-1)) t.nom = '';
  _bstNewRow(cid,'trait',t);
}
// Nom / description : saisie libre → mutation + save, PAS de resync (focus gardé).
function _bstSaveTraitField(el) {
  const c = _bstEditorCreature(el.dataset.id); if (!c) return;
  const t = _bstTraitArr(c)[parseInt(el.dataset.ti)]; if (!t) return;
  if (el.dataset.tf === 'nom') t.nom = el.value;
  else { t.description = el.value; delete t.desc; } // stockage historique = `description`
  _bstSaveEditedRow(el.dataset.id, { traits: c.traits });
  _bstUpdateTraitPreview(t);
}
function _bstAddFxPick(cid, ti, k) {
  const c = _bstEditorCreature(cid); if (!c) return;
  const t = _bstTraitArr(c)[ti]; if (!t || !k) return;
  const def = fxAllowed(t.quand?.k).find(x => x.k === k);
  if (!def || t.fx?.some(f => f.k === k)) return;
  t.fx = [...(t.fx || []), { k, ...jsonClone(def.def || {}) }];
  _bstSaveEditedRow(cid, { traits: c.traits });
  _bstRefreshEditor();
}
function _bstRmFx(cid, ti, fi) {
  const c = _bstEditorCreature(cid); if (!c) return;
  const t = _bstTraitArr(c)[ti]; if (!t) return;
  (t.fx || []).splice(fi, 1);
  if (!t.fx.length) delete t.fx;
  _bstSaveEditedRow(cid, { traits: c.traits });
  _bstRefreshEditor();
}
// Édition d'un champ du déclencheur. Select = structure → resync ; nombre → patch
// jauge + libellé du bouton (focus préservé).
async function _bstSaveWhen(el) {
  const c = _bstEditorCreature(el.dataset.id); if (!c) return;
  const ti = parseInt(el.dataset.ti), t = _bstTraitArr(c)[ti]; if (!t) return;
  const path = el.dataset.wf, raw = el.type === 'number' ? (parseInt(el.value) || 0) : el.value;
  if (path === 'k') {
    const allowed = raw ? fxAllowed(raw) : [];
    const effects = t.fx || [];
    const compatible = f => allowed.some(x => x.k === f.k);
    const removed = effects.filter(f => !compatible(f)).map(f => tfxDef(f.k).lbl);
    const clearUses = !raw || whenDef(raw).fam === 'mod';
    if (clearUses && t.usages) removed.push('limite par combat');
    if (removed.length) {
      // Ne pas substituer un effet arbitraire lorsqu'un déclencheur change.
      el.value = t.quand?.k || '';
      const visit = _bstVisit, drawer = _bstDrawer;
      const ok = await confirmModal(`Ces réglages sont incompatibles et seront retirés : ${removed.join(', ')}.`,
        { title:'Changer le déclencheur ?', confirmLabel:'Changer' });
      if (!ok || drawer !== _bstDrawer || visit !== _bstVisit || !_isAdminView() || _bstEditorCreature(c.id)?.traits?.[ti] !== t) return;
    }
    if (raw) t.quand = { k:raw, ...jsonClone(whenDef(raw).def || {}) };
    else delete t.quand;
    t.fx = effects.filter(compatible);
    if (clearUses) delete t.usages;
  } else { const q = t.quand || (t.quand = { k: 'toujours' }); q[path] = raw; }
  _bstSaveEditedRow(el.dataset.id, { traits: c.traits });
  if (el.tagName === 'SELECT') { _bstRefreshEditor(); return; }
  if (t.quand?.k === 'pv') { const mut = el.closest('.bst-ae-s')?.querySelector('.bst-ae-mut'); if (mut) mut.textContent = _bstPvThTxt(c, t.quand); }
  _bstUpdateTraitPreview(t);
}
// Édition d'un champ d'effet. Select = structure → resync ; nombre/dés → patch de
// la pastille concernée + aperçu de l'éditeur (focus préservé).
function _bstSaveFx(el) {
  const c = _bstEditorCreature(el.dataset.id); if (!c) return;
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
  _bstSaveEditedRow(el.dataset.id, { traits: c.traits });
  if (el.tagName === 'SELECT') { _bstRefreshEditor(); return; }
  _bstUpdateTraitPreview(t);
}
function _bstTraitSauf(cid, ti, fi, typeId) {
  const c = _bstEditorCreature(cid); if (!c) return;
  const f = (_bstTraitArr(c)[ti]?.fx || [])[fi]; if (!f) return;
  const set = new Set(f.sauf || []);
  set.has(typeId) ? set.delete(typeId) : set.add(typeId);
  f.sauf = [...set];
  _bstSaveEditedRow(cid, { traits: c.traits });
  _bstRefreshEditor();
}

function _beastSearchText(c = {}) {
  if (!_isAdminView()) {
    // Une recherche joueur ne révèle ni le butin ni les capacités du MJ.
    return [c.nom, c.type, c.environnement, c.description, c.rang, c.niveau,
      playerTerms(c,STORE.tracker[c.id],STORE.damageTypes || [])].filter(Boolean).join(' ');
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
    ? c.actions.map(a => [a.nom, a.noyau, a.effet, a.info].filter(Boolean).join(' ')).join(' ')
    : '';
  const traits = Array.isArray(c.traits)
    ? c.traits.map(t => [t.nom, t.description, t.desc, t.quand?.k,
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
    !c.armesNaturelles?.length && Array.isArray(c.attaques) ? c.attaques.map(a => a?.nom).join(' ') : '',
    actions,
    traits,
    butins,
  ].filter(v => v !== undefined && v !== null && v !== '').join(' '));
}

function _beastAlerts(c) {
  const alerts = [];
  const hasActions = [c.actions, c.armesNaturelles].some(list => Array.isArray(list) && list.length > 0)
    || (Array.isArray(c.attaques) && c.attaques.some(a => a?.degats));
  const hasLoot = !!c.or || Array.isArray(c.butins) && c.butins.length > 0;
  if (!String(c.nom || '').trim() || /^nouvelle cr/i.test(String(c.nom || ''))) alerts.push({ key:'name', label:'nom', level:'hard' });
  if (!(parseInt(c.pvMax) > 0)) alerts.push({ key:'pv', label:'PV', level:'hard' });
  if (!(parseInt(c.ca) > 0)) alerts.push({ key:'ca', label:'CA', level:'hard' });
  if (!hasActions) alerts.push({ key:'actions', label:'action', level:'hard' });
  if (!c.imageUrl) alerts.push({ key:'image', label:'image', level:'soft' });
  if (!hasLoot) alerts.push({ key:'loot', label:'butin', level:'soft' });
  // Une alerte par attaque. Les réglages facultatifs (image, butin) ne
  // masquent jamais un problème que le MJ rencontrera effectivement en jeu.
  for (const a of c.armesNaturelles || []) {
    const name = a.nom || 'Attaque';
    const issue = attackDiceInput(a.degats) === null ? `${name} : formule de dégâts invalide`
      : beastAttackRiderWarnings(a)[0]?.lbl;
    if (issue) alerts.push({ key:'attack', label:issue, name, aid:a.id, level:'hard' });
  }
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
    case 'pinned':   return STORE.pins.includes(c.id);
    case 'noted':    return _bstCarnetPct(c).filled > 0 || !!STORE.tracker[c.id]?.notes?.trim();
    case 'unknown':  return !_beastMatchesPrep(c, 'noted');
    case 'complete': return _bstCarnetPct(c).pct === 100;
    case 'visible': return !c.hidden;
    case 'loot': return !!c.or || (Array.isArray(c.butins) && c.butins.length > 0);
    case 'noAction': return _beastHardAlerts(c).some(a => a.key === 'actions');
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
  return (!STORE.filterPlace || (c.environnement || '').trim() === STORE.filterPlace) && matchSearch && matchType && matchRang && _beastMatchesPrep(c, prep);
}

// ── Carnet joueur : complétion (calcul pur dans shared/bestiary-carnet.js) ──
// Estimation joueur des relations aux dégâts (MÊME présentation que le MJ : une
// ligne par type + segment exclusif), mais stockée dans le CARNET du joueur
// (tracker.relGuess = { faiblesses:[ids], resistances:[…], immunites:[…], absorptions:[…] }),
// jamais dans la créature. Le joueur devine ; le MJ garde la vérité.
function _bstRelGuess(cid) { return carnetRelGuess(STORE.tracker[cid]); }
function _bstSetPlayerRel(el) {
  const { id,t } = el.dataset;
  if (_isAdminView() || !_bstTrackerLoaded || id !== STORE.activeId) return;
  const entry = STORE.tracker[id] ||= {};
  entry.relGuess = changeInteraction(_bstRelGuess(id),t,el.value);
  _bstStyleRule(el);
  _saveTracker(id,{relGuess:entry.relGuess});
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
const _bstSending = new Map();
let _bstSaveTimer = null;
const _bstCol = () => STORE.currentCol || 'bestiary';
const _bstPendingKey = id => `${getCurrentAdventureId()}/${_bstCol()}/${id}`;
// Édition en attente dans le bestiaire affiché (une attente ailleurs ne doit
// pas faire ignorer le premier instantané du bestiaire ouvert ensuite).
const _bstHasPendingHere = () => [..._bstPending.values(),..._bstSending.values()]
  .some(entry => entry.adventureId === getCurrentAdventureId() && entry.col === _bstCol() && !entry.failed);

function _bstOptimisticPatch(id, patch = {}) {
  const idx = STORE.creatures.findIndex(c => c.id === id);
  if (idx >= 0) Object.assign(STORE.creatures[idx], patch);

}

// Re-render d'UNE seule vignette en place (nom, rang, niveau, drapeaux, cachée)
// sans _render global → pas de saut de scroll ni de perte de focus panneau.
function _bstReplaceCard(id) {
  const c = STORE.creatures.find(x => x.id === id);
  const el = document.querySelector(`.bst-bc[data-beast-id="${CSS.escape(id)}"]`);
  if (c && el) el.outerHTML = _renderCard(c);
}

function _bstShowSaveState() {
  const host = document.querySelector('.bst-pn [data-bst-save-state]');
  if (!host) return;
  const admin = _isAdminView();
  const key = _bstPendingKey(STORE.activeId);
  const pending = admin ? _bstPending.get(key) : STORE.trackerWrites.get(_bstTrackerUid());
  const invalid = admin && _bstDrawer?.invalidDice != null;
  const status = pending?.failed ? 'failed' : invalid ? 'invalid'
    : pending || (admin && _bstSending.has(key)) ? 'saving' : 'saved';
  host.hidden = !admin && status === 'saved';
  if (host.dataset.status === status) return;
  host.dataset.status = status;
  host.title = status === 'failed' ? 'Échec de l’enregistrement : réessayer' : '';
  if (status === 'failed') {
    host.innerHTML = `<button type="button" class="bst-control" data-bst-action="retrySave"
      title="Échec de l’enregistrement" aria-label="Réessayer l’enregistrement">${icon('retry')}<span>Réessayer</span></button>`;
  } else if (status === 'invalid') {
    host.title = 'La formule de dégâts n’est pas enregistrée';
    host.innerHTML = `${icon('edit')}<span>Formule à corriger</span>`;
  } else {
    const label = status === 'saving' ? 'Enregistrement…' : 'Enregistré';
    host.innerHTML = `${icon(status === 'saving' ? 'more' : 'check')}<span>${label}</span>`;
    host.title = label;
  }
}

function _bstRetrySave(key) {
  const pending = _bstPending.get(key);
  if (!pending?.failed || !_isAdminView() || pending.scope !== STORE.scope || key !== _bstPendingKey(pending.id)) return;
  pending.failed = false;
  _bstFlushSaves();
}

async function _bstSend(key, entry) {
  if (_bstSending.has(key)) return;
  _bstPending.delete(key);
  entry.patch = jsonClone(entry.patch);
  const { adventureId, col, id, patch } = entry;
  _bstSending.set(key,entry);
  try {
    entry.write = updateInAdventureCol(adventureId, col, id, patch);
    await entry.write;
  } catch (error) {
    // Une saisie plus récente est prioritaire. Sans autre saisie, laisser le
    // MJ relancer l'envoi : aucune boucle de réécriture en cas de refus.
    const queued = _bstPending.get(key);
    if (!entry.discarded && entry.scope === STORE.scope) {
      _bstPending.set(key, {
        ...entry, ...queued, failed:!queued, ready:!!queued?.ready,
        patch:{ ...patch, ...queued?.patch },
      });
      if (!queued && (STATE.currentPage !== 'bestiaire' || STORE.activeId !== id || !_isAdminView())) showNotif(
        'Fiche non enregistrée. Réessaie avant de recharger la page.', 'error', {
        duration:8000, link:{ label:'Réessayer', onClick:() => _bstRetrySave(key) },
      });
    }
    console.warn('[bestiary] enregistrement',error);
  } finally {
    _bstSending.delete(key);
    const queued = _bstPending.get(key);
    if (queued?.ready && !queued.failed) void _bstSend(key,queued);
    _bstShowSaveState();
    _bstDrainLive();
  }
  if (adventureId !== getCurrentAdventureId() || col !== _bstCol()) return;
  if (!entry.discarded && patch.actions && !_bstPending.has(key) && !_bstSending.has(key)) {
    document.dispatchEvent(new CustomEvent('bestiary:creature-updated',{detail:{id,patch}}));
  }
}

function _bstFlushSaves() {
  if (_bstHasPendingHere()) _bstRefreshStatus();
  _bstPending.forEach((entry,key) => {
    if (entry.failed) return;
    if (_bstSending.has(key)) entry.ready = true;
    else void _bstSend(key,entry);
  });
  _bstShowSaveState();
}

function _bstQueueSave(id, patch) {
  if (_bstIsDraft(id)) {
    const draft = _bstDraft();
    if (!draft || draft.saving || !_isAdminView()) return;
    Object.assign(draft.data, patch);
    draft.dirty = true;
    _bstScheduleDraft(draft);
    _bstUpdateGuide(draft.data);
    return;
  }
  // Référence stable des pions déjà sur la table. Le décalage d'une
  // rencontre ne doit jamais être réécrit dans les carnets des joueurs.
  if ('ca' in patch && _bstCol() === 'bestiary') {
    const current = _bstCreature(id);
    if (current && current.caOrigin == null && current.ca !== patch.ca) {
      patch = { ...patch, caOrigin:current.ca ?? 10 };
    }
  }
  _bstOptimisticPatch(id, patch);
  if (patch.nom !== undefined || patch.pvMax !== undefined || patch.ca !== undefined) _bstUpdateGuide(_bstCreature(id));
  const key = _bstPendingKey(id);
  _bstPending.set(key, {
    adventureId: getCurrentAdventureId(), col: _bstCol(), id,
    scope:STORE.scope,
    patch: { ...(_bstPending.get(key)?.patch || {}), ...patch },
  });
  _bstShowSaveState();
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
  if (!_isAdminView()) return;
  const c = _bstCreature(id);
  if (!c) return;
  const next = !c.hidden;
  c.hidden = next;
  _bstQueueSave(id, { hidden: next });
  _bstPatchHiddenUi(id, next);
}

function _bstPatchHiddenUi(id) {
  _bstReplaceCard(id);
  _bstRefreshStatus();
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
  _bstQueueSave(id, { [key]: Number.isFinite(parseInt(val)) ? parseInt(val) : null });
  const n = parseInt(val);
  let txt = '', cls = 'zero';
  if (!isNaN(n)) {
    const m = getModFromScore(n);
    txt = modStr(m);
    cls = m > 0 ? 'pos' : m < 0 ? 'neg' : 'zero';
  }
  const modEl = document.querySelector(`[data-bst-mod="${CSS.escape(id)}-${CSS.escape(key)}"]`);
  if (modEl) { modEl.textContent = txt; modEl.className = cls; }
}

// Changement de rang : sauve + met Ã  jour cartes + panneau (couleurs + label)
function _bstSelectRangPanel(id, rang) {
  _bstQueueSave(id, { rang });
  _bstReplaceCard(id);
  if (STORE.activeId === id) _syncActivePanel();
}

// Butin MJ : édition par ligne. La boutique n'est chargée qu'à l'ouverture du
// sélecteur. Les fiches existantes restent consultables avec leur copie du nom.
function _bstLootBounds(value, floor = 0) {
  const lo = Math.max(floor,rollLootFormula(value,{ minimum:true }));
  const hi = Math.max(floor,rollLootFormula(value,{ maximum:true }));
  return lo === hi ? String(lo) : `${lo} à ${hi}`;
}

function _bstLootIdentity(b, items) {
  const ref = items?.find(x => x.id === b.itemId);
  const nom = ref?.nom || b.nom || 'Objet lié';
  const src = ref?.image || ref?.imageUrl || b.image;
  const rar = ref?.rarete || b.rarete;
  const orphan = items && !ref && b.itemId;
  const detail = orphan ? 'Absent de la boutique' : !b.itemId && !b.id ? 'Objet libre' : rar ? _rareteLabel(rar) || rar : '';
  return `<span class="bst-loot-name">
    ${src ? `<img loading="lazy" decoding="async" src="${_esc(src)}" alt="">` : icon('loot')}
    <span><b>${_esc(nom)}</b>${detail ? `<small style="--loot-rank:${orphan ? 'var(--crimson)' : _rareteColor(rar)}">${_esc(detail)}</small>` : ''}</span>
  </span>`;
}

function _bstLootRow(b, id, i, items) {
  const nom = _esc(b.nom || 'cet objet');
  const attrs = `data-id="${_esc(id)}" data-idx="${i}"`;
  return `<div class="bst-lrow">
    ${_bstLootIdentity(b, items)}
    <label><span>Quantité</span><input aria-label="Quantité de ${nom}" type="text" value="${_esc(b.quantite || '')}" placeholder="1"
      data-bst-action="saveQuantity" data-bst-on="input" ${attrs}></label>
    <label><span>Chance</span><input aria-label="Chance pour ${nom} en pourcentage" type="number" min="0" max="100" step="1" value="${lootChancePercent(b.chance)}"
      data-bst-action="saveChance" data-bst-on="change" ${attrs}><i>%</i></label>
    <span class="bst-lactions">
      <button type="button" class="bst-tiny" data-bst-action="pickerEdit" data-id="${_esc(id)}" data-idx="${i}"
        title="Remplacer l’objet" aria-label="Modifier ${nom}">${icon('edit')}</button>
      <button type="button" class="bst-tiny bst-danger" data-bst-action="removeRow" ${attrs}
        title="Retirer du butin" aria-label="Retirer ${nom}">${icon('bin')}</button>
    </span>
  </div>`;
}

function _bstLootPreview(c) {
  const items = _bstShopItems();
  const line = (label, amount, chance) => `<li><b>${_esc(label)}</b><span>${_esc(amount)} · ${chance}</span></li>`;
  const rows = (c.butins || []).map(b => {
    const chance = lootChancePercent(b.chance);
    const name = items?.find(x => x.id === b.itemId)?.nom || b.nom || 'Objet';
    return line(name,_bstLootBounds(b.quantite,1),chance === 100 ? 'Garanti' : chance ? `${chance} %` : 'Jamais');
  });
  const result = _bstDrawResult?.id === c.id ? _bstDrawResult.txt : '';
  if (!rows.length && !c.or) return '';
  return `<div class="bst-loot-test">
      <details><summary>Quantités possibles</summary><ul>${c.or ? line('Or',_bstLootBounds(c.or),'Montant') : ''}${rows.join('')}</ul></details>
      <button type="button" class="bst-control" data-bst-action="drawLoot" data-id="${_esc(c.id)}" title="Tirage d’essai, sans effet sur la table">Simuler un tirage</button>
    </div><output aria-live="polite">${_esc(result)}</output>`;
}

function _bstLootPanel(c) {
  const items = _bstShopItems();
  const id = _esc(c.id);
  return `<section class="bst-sheet-block bst-rewards" id="s-loot">
    <div class="bst-block-title"><h3>${icon('loot')}Butin</h3>
      <button type="button" class="bst-control" data-bst-action="pickerOpen" data-id="${id}">${icon('plus')} Ajouter un objet</button>
    </div>
    <div class="bst-gold"><label>Or<input type="text" aria-label="Or du butin" value="${_esc(c.or ?? '')}" placeholder="0"
      data-bst-action="saveOr" data-bst-on="input" data-id="${id}"></label>
      <p>Or et quantités : nombre (20), intervalle (2-5) ou dés (1d6+3).</p></div>
    <div data-bst-loot-list>${(c.butins || []).map((b,i) => _bstLootRow(b,c.id,i,items)).join('')}</div>
    <p class="bst-empty-row" data-bst-no-loot ${c.butins?.length ? 'hidden' : ''}>Aucun objet associé.</p>
    <div data-bst-loot-preview>${_bstLootPreview(c)}</div>
  </section>`;
}

function _bstSyncLootInfo(c, rebuild = false) {
  const panel = document.querySelector('.bst-rewards');
  if (!panel || !c || STORE.activeId !== c.id) return;
  _bstDrawResult = null;
  if (!panel.querySelector('[data-loot-choices]')) panel.querySelector('[data-bst-loot-preview]').innerHTML = _bstLootPreview(c);
  if (!rebuild) return;
  const items = _bstShopItems();
  const loot = c.butins || [];
  panel.querySelector('[data-bst-loot-list]').innerHTML = loot.map((b,i) => _bstLootRow(b,c.id,i,items)).join('');
  panel.querySelector('[data-bst-no-loot]').hidden = !!loot.length;
}

function _bstChangeLoot(el, field) {
  const c = _bstCreature(el.dataset.id);
  if (!c || !_isAdminView()) return;
  const i = Number(el.dataset.idx);
  if (!c.butins?.[i]) return;
  if (!field) return _bstRemoveRow(c,'butins',i,'Objet retiré du butin.');
  const butins = [...c.butins];
  let v = el.value.trim();
  if (field === 'chance') {
    el.value = String(lootChancePercent(v === '' ? 100 : v));
    v = el.value + '%';
  }
  butins[i] = { ...butins[i], [field]:v };
  _bstQueueSave(c.id,{butins});
  _bstSyncLootInfo(c);
}

function _bstDrawLoot(id) {
  const c = _bstCreature(id);
  if (!c || !_isAdminView()) return;
  const shop = _bstShopItems();
  const { items, gold } = drawCreatureLoot(c);
  const out = items.map(it => `${shop?.find(x => x.id === it.itemId)?.nom || it.nom} × ${it.qty}`);
  if (gold) out.unshift(`${gold} or`);
  _bstDrawResult = { id, txt:out.length ? out.join(' · ') : 'Aucun butin obtenu.' };
  const host = document.querySelector('[data-bst-loot-preview] output');
  if (host) host.textContent = _bstDrawResult.txt;
}

async function _bstButinPickerOpen(creatureId, editIndex = null) {
  const panel = document.querySelector('[data-bst-loot-preview]');
  const creature = _bstCreature(creatureId);
  if (!panel || !_isAdminView() || !creature) return;
  const editing = Number.isInteger(editIndex) && editIndex >= 0;
  const target = editing && creature.butins?.[editIndex];
  if (editing && !target) return;
  const visit = _bstVisit, col = _bstCol();
  panel.innerHTML = `<div data-loot-choices>
    <div class="bst-ae-bh"><b>${editing ? 'Remplacer un objet' : 'Boutique'}</b>
      <button class="bst-tiny" type="button" aria-label="Fermer la sélection">${icon('x')}</button></div>
    ${editing ? `<p>À la place de « ${_esc(target.nom || 'Objet')} ». Quantité et chance conservées.</p>` : ''}
    <input type="search" autocomplete="off" placeholder="Rechercher un objet…" aria-label="Rechercher dans la boutique">
    <div class="bst-loot-results">Chargement…</div>
  </div>`;
  const picker = panel.firstElementChild;
  const input = picker.querySelector('input'), list = picker.querySelector('.bst-loot-results');
  const current = () => picker.isConnected && visit === _bstVisit && col === _bstCol() && _isAdminView() && STORE.activeId === creatureId && _bstCreature(creatureId);
  const close = () => {
    const c = current();
    if (!c) return;
    panel.innerHTML = _bstLootPreview(c);
    document.querySelector(editing ? `.bst-lrow [data-bst-action="pickerEdit"][data-idx="${editIndex}"]` : '.bst-rewards [data-bst-action="pickerOpen"]')?.focus();
  };
  picker.querySelector('button').onclick = close;
  picker.onkeydown = e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.target === input && !e.isComposing && e.key === 'Enter') list.querySelector('[data-choice]:not(:disabled)')?.click();
  };
  input.focus();
  let items;
  try {
    items = _bstShopItems() || await readShopIndex(_bstShop,current);
    if (!current()) return;
    if (!items) items = await loadCollection('shop',{throwOnError:true});
  } catch (err) {
    console.warn('[bestiary] chargement des objets',err);
    list.textContent = 'Boutique indisponible. Referme puis réessaie.';
    return;
  }
  if (!current()) return;
  items = [...(items || [])].sort((a,b) => (a.nom || '').localeCompare(b.nom || '','fr'));
  _bstShop.items = items;
  let limit = 30;
  const render = () => {
    const owned = new Set((current()?.butins || []).map(x => x.itemId));
    const query = _norm(input.value).trim();
    const filtered = items.filter(x => _norm(x.nom || '').includes(query));
    list.innerHTML = filtered.slice(0,limit).map(item => {
      const picked = owned.has(item.id);
      return `<button type="button" data-choice="${_esc(item.id)}" ${picked ? 'disabled' : ''}>
        ${_bstLootIdentity(item)}${icon(picked ? 'check' : editing ? 'next' : 'plus')}
      </button>`;
    }).join('') || (items.length ? 'Aucun résultat.' : 'La boutique est vide.');
    if (filtered.length > limit) list.insertAdjacentHTML('beforeend','<button type="button" data-more>Afficher la suite</button>');
  };
  input.oninput = () => { limit = 30; render(); list.scrollTop = 0; };
  list.onclick = e => {
    const btn = e.target.closest('button');
    const c = current();
    if (!btn || !c) return;
    if (btn.hasAttribute('data-more')) { limit += 30; render(); return; }
    const item = items.find(x => x.id === btn.dataset.choice);
    if (!item) return;
    const butins = [...(c.butins || [])];
    if (butins.some((b, index) => b.itemId === item.id && (!editing || index !== editIndex))) return;
    const previous = editing ? butins[editIndex] : null;
    if (editing && previous?.itemId !== target.itemId) {
      close();
      showNotif('Cette ligne a changé, sélectionne-la à nouveau.','warning');
      return;
    }
    const image = item.image || item.imageUrl || '';
    const next = {
      itemId:item.id, nom:item.nom || '', rarete:item.rarete || '',
      carnetId:previous?.itemId === item.id ? previous.carnetId ?? String(editIndex) : _bstUuid(),
      image:/^data:/i.test(image) ? '' : image,
      quantite: previous?.quantite || '1',
      chance: previous?.chance || '100%',
    };
    if (editing) butins[editIndex] = next;
    else butins.push(next);
    _bstQueueSave(creatureId,{butins});
    _bstSyncLootInfo(c,true);
    if (editing) close();
    else { render(); input.focus({preventScroll:true}); input.select(); }
  };
  render();
  _bstSyncLootInfo(current(),true);
}

function _bstSaveOr(id, val) {
  const c = _bstCreature(id);
  if (!c) return;
  c.or = String(val || '').trim();
  _bstQueueSave(id, { or: c.or });
  _bstSyncLootInfo(c);
}

// Matrice de relations aux dÃ©gÃ¢ts (panneau, version chips compacte)
// ── Profil de dégâts (v2) — UNE relation par type, exclusives ────────────────
// Même indicateur dans le carnet et l’éditeur MJ, sans reconstruire la fiche.
function _bstStyleRule(el, c) {
  const color = el.value && el.selectedOptions[0]?.dataset.accent;
  el.style.setProperty('--choice',color || 'var(--text-soft)');
  const total = document.querySelector('[data-bst-defense-total]');
  if (total && c) total.textContent = fmtPlural(defenseCount(c),'règle active','règles actives');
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
function _bstSetEtatRel(c, id, v, label) {
  const l = (c.resistEtats || []).filter(r => r.t !== id);
  if (v) l.push({ t: id, k: v, label: label || id });
  c.resistEtats = l;
  _bstQueueSave(c.id, { resistEtats: l });
}
// Profil : efface puis réécrit les 3 axes. Ids résolus contre l'aventure (types +
// états) — un id absent de la liste de l'aventure est ignoré (pas de données mortes).
async function _bstApplyProfil(i) {
  const profile = PROFILS[i];
  const c = _bstCreature(STORE.activeId);
  if (!_isAdminView() || !profile || !c) return;
  const patch = prepareDefenses(profile,STORE.damageTypes || [],STORE.conditions || []);
  const clear = !profile.types && !profile.formes && !profile.etats;
  if (!clear && !defenseCount(patch)) return;
  const visit = _bstVisit, col = _bstCol();
  if (defenseCount(c) && !await confirmModal('Les réglages des dégâts, des formes d’attaque et des états seront remplacés.',
    { title:clear ? 'Réinitialiser les défenses ?' : `Appliquer le profil « ${profile.lbl} » ?`, confirmLabel:clear ? 'Réinitialiser' : 'Remplacer' })) return;
  if (visit !== _bstVisit || col !== _bstCol() || STORE.activeId !== c.id || !_isAdminView()) return;
  _bstQueueSave(c.id,patch);
  const section = document.querySelector('.bst-gm #s-dmg');
  if (section) section.innerHTML = renderDefenses(c,STORE.damageTypes || [],STORE.conditions || []);
}

function _bstFilterStates(el) {
  const host = el.nextElementSibling;
  const query = _norm(el.value);
  let count = 0;
  for (const row of host.querySelectorAll('label')) {
    row.hidden = !_norm(row.firstElementChild.textContent).includes(query);
    if (!row.hidden) count++;
  }
  host.querySelector('[data-bst-no-state]').hidden = !!count;
}

// Le sélecteur de carnets ne sert qu’au MJ qui bascule en vue joueur.
// Lire les portraits dans la session, sans lancer les migrations d’inventaire de loadChars.
async function _bstPlayerOptions() {
  const chars = getCachedCollection('characters') ?? (STATE.characters?.length
    ? STATE.characters : await loadCollection('characters'));
  const seen = new Map();
  for (const c of sortCharactersForDisplay(chars || [])) {
    if (!c?.uid || c.uid === STATE.user?.uid) continue;
    const pseudo = String(c.ownerPseudo || c.nom || c.uid);
    const portraitUrl = c.photoURL || c.photo || c.avatar || c.portraitUrl || c.imageUrl || '';
    const existing = seen.get(c.uid);
    // Garder le favori, sauf si un autre personnage peut fournir un portrait.
    if (!existing || (!existing.portraitUrl && portraitUrl)) {
      seen.set(c.uid, { uid:c.uid, pseudo, charNom:c.nom || '', portraitUrl, initial:pseudo.charAt(0).toUpperCase() });
    }
  }
  return [...seen.values()].sort((a,b) => a.pseudo.localeCompare(b.pseudo, 'fr', { sensitivity:'base' }));
}

// Le MJ ne doit jamais pouvoir enregistrer depuis l’index allégé, même en
// revenant d'un autre recueil. Pour un joueur, l'index reste la source normale.
function _bstMainData() {
  useFullCollection('bestiary');
  return loadCollection('bestiary');
}

export async function renderBestiary() {
  const content = document.getElementById('main-content');
  content.innerHTML = '<div class="bst-emptyg" role="status">Chargement du bestiaire…</div>';
  const target = consumeTargetEntity('bestiary');
  const targetId = target?.id || '';
  _pendingTargetBeastId = targetId || null;
  _bstTableSource = STATE.isAdmin && target?.meta?.table?.beastId === targetId ? target.meta.table : null;
  _pendingRouteBeastId = null;

  _bstFlushTracker();
  const visit = ++_bstVisit;
  ++_bstTrackerRequest;
  unwatch('bst-tracker');
  unwatch('bst-creatures');
  unwatch('bst-ranks');
  _bstShop = {};
  const scope = getCurrentAdventureId() + ':' + STATE.user?.uid + ':' + STATE.isAdmin;
  if (STORE.scope !== scope) {
    // Une reprise ne doit jamais transférer une saisie à un autre compte.
    _bstFlushDrafts();
    for (const [key,entry] of _bstPending) if (entry.failed) _bstPending.delete(key);
    STORE.trackerWrites.clear();
    STORE.scope = scope;
    STORE.viewAsUid = STORE.activeId = null;
    STORE.drafts.clear();
    STORE.section = '';
    STORE.role = STATE.isAdmin ? 'mj' : 'player';
    STORE.bestiaireId = 'main';
    STORE.searchVal = STORE.filterType = STORE.filterRang = STORE.filterPrep = '';
    STORE.order = 'manual';
    STORE.filterPlace = '';
    STORE.layout = lsJson.get('bestiary-layout:' + scope, {}) || {};
    STORE.damageTypes = STORE.conditions = null;
    STORE.playersList = [];
    _bstBulkMode = false;
    _bstBulkSelected.clear();
    _bstDrawer = _bstDrawResult = null;
    _setBestiaryRanks();
  }

  const route = _bstRoute();
  const requested = STATE.isAdmin && !targetId ? route.book : 'main';
  const main = requested === 'main';
  // La collection principale est vivante toute la session. loadCollection attend
  // aussi la bascule index → données du MJ ; les recueils secondaires n’ont
  // qu’un seul abonnement, sans lecture préalable de tous leurs documents.
  const [meta, types, conditions, players, creatures] = await Promise.all([
    STATE.isAdmin ? getDocData('bestiary_meta', 'list') : null,
    STORE.damageTypes || loadDamageTypes(),
    STORE.conditions || loadConditionLibrary().catch(() => []),
    STATE.isAdmin && STORE.role === 'player' ? _bstPlayerOptions() : [],
    main ? _bstMainData() : null,
  ]);
  if (visit !== _bstVisit || STATE.currentPage !== 'bestiaire' || scope !== STORE.scope) return;
  const list = Array.isArray(meta?.list) ? meta.list.filter(b => b?.id) : [];
  if (!list.some(b => b.id === 'main')) list.unshift({ id:'main', label:'Bestiaire principal' });
  // Ne jamais construire un chemin Firestore à partir d'une URL non vérifiée.
  const book = list.some(b => b.id === requested) ? requested : 'main';
  const col = book === 'main' ? 'bestiary' : `bestiary_${book}`;
  const initial = !main && book === 'main' ? await _bstMainData() : creatures;
  if (visit !== _bstVisit || STATE.currentPage !== 'bestiaire' || scope !== STORE.scope) return;
  STORE.bestiaireId = book;
  STORE.bestiaireList = list;
  STORE.playersList = players;
  STORE.damageTypes = types;
  STORE.conditions = conditions;
  STORE.ranksReady = false;
  _bstWatchTracker();
  _bstMountCollection(col,initial || getCachedCollection(col),targetId);

  // Rangs et carnet sont communs aux recueils. Les conserver pendant un changement.
  watchPageDoc('bst-ranks', 'bestiary_meta', 'ranks', 'bestiaire', doc => {
    if (scope !== STORE.scope) return;
    const previous = BESTIARY_RANKS;
    STORE.ranksReady = true;
    _setBestiaryRanks(doc?.ranks);
    if (!_bstSame(previous,BESTIARY_RANKS)) _bstInvalidate();
  });
}

function _bstMountCollection(col, creatures, targetId = '') {
  const visit = _bstVisit;
  STORE.currentCol = col;
  _bstRestoreDraft(col);
  STORE.pins = lsJson.get(_bstPinsKey(), []) || [];
  STORE.loading = !creatures;
  _bstApplyData(creatures || []);
  if (targetId && STORE.activeId === targetId) {
    _bstSyncRoute({ replace: true });
  } else if (!targetId) {
    const route = _bstRoute();
    const routeId = route.book === STORE.bestiaireId ? route.id : '';
    STORE.section = routeId ? route.section : '';
    _pendingRouteBeastId = routeId || null;
    STORE.activeId = routeId && _bstCanShow(_bstCreature(routeId)) ? routeId : null;
    if (STORE.activeId) _pendingRouteBeastId = null;
  }
  _render();

  // Les rappels tardifs d’un autre recueil sont ignorés.
  watchPageCollection('bst-creatures', col, 'bestiaire', data => {
    if (visit !== _bstVisit) return;
    const wasLoading = STORE.loading;
    STORE.loading = false;
    const previous = STORE.creatures;
    const active = STORE.activeId;
    _bstApplyData(data);
    if (wasLoading || active !== STORE.activeId || !_bstSame(previous,STORE.creatures)) _bstInvalidate();
  });
}

// Point d’entrée unique pour le cache à l’ouverture et les mises à jour en direct.
function _bstApplyData(all) {
  const arr = all || [];
  STORE.creatures = arr.filter(c => STATE.isAdmin || !c.hidden).map(_bstEditableRow).sort(_bstCompareCreatures);
  const knownIds = new Set(STORE.creatures.map(creature => creature.id));
  if (STORE.activeId && !_bstCanShow(_bstCreature(STORE.activeId))) STORE.activeId = null;
  [..._bstBulkSelected].forEach(id => { if (!knownIds.has(id)) _bstBulkSelected.delete(id); });
  if (!_isAdminView()) { _bstBulkMode = false; _bstBulkSelected.clear(); }
  if (_pendingTargetBeastId && STORE.creatures.some(c => c.id === _pendingTargetBeastId && _bstCanShow(c))) {
    STORE.activeId = _pendingTargetBeastId;
    STORE.searchVal = '';
    STORE.filterType = '';
    STORE.filterRang = '';
    STORE.filterPrep = STORE.filterPlace = '';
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
        _bstDrainLive();
      }
    },
  });
}

// On compare seulement à la réception d'un instantané. Les portraits restent
// des chaînes : pas de copie JSON de tout le catalogue en changeant d'onglet.
function _bstSame(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b,k) && _bstSame(a[k],b[k]));
}

// Détacher uniquement les tableaux dont l'éditeur peut modifier les entrées.
// Ne jamais écrire dans la copie partagée de Firestore, notamment avec le VTT.
function _bstEditableRow(c) {
  if (!STATE.isAdmin) return ['armesNaturelles','traits','actions','butins'].some(key =>
    c[key] != null && !Array.isArray(c[key])) ? editorCreature(c) : c;
  const key = _bstPendingKey(c.id);
  return editorCreature({ ...c, ..._bstSending.get(key)?.patch, ..._bstPending.get(key)?.patch });
}

// L'état est actualisé immédiatement. Seule la mise à jour visuelle attend
// que l'utilisateur ait fini sa saisie, son glisser ou sa sélection d'objet.
let _bstNeedsRender = false;
function _bstInvalidate() {
  _bstNeedsRender = true;
  _bstDrainLive();
}
function _bstDrainLive() {
  if (!_bstNeedsRender || STATE.currentPage !== 'bestiaire' || _bstShouldSkipLiveRender()) return;
  _render();
}

function _bstShouldSkipLiveRender() {
  if (_bstReordering || document.body.classList.contains('bst-dragging')) return true;
  if (document.querySelector('[data-loot-choices], #modal-overlay.show, .bst-asp[open], .bst-publish[open], #bst-ctx.on')) return true;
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
// Le brouillon n'entre jamais dans le catalogue partagé (tri, export, VTT).
// Une version en mémoire par recueil, jusqu'à la création ou l'abandon explicite.
const BST_DRAFT = '__bst-draft-local__';
const _bstIsDraft = id => id === BST_DRAFT;
const _bstDraft = () => STORE.drafts.get(_bstCol());
const _bstDraftKey = col => 'bestiary-draft-v1:' + STORE.scope + ':' + col;
function _bstRestoreDraft(col) {
  if (!STATE.isAdmin || !STATE.user?.uid || STORE.drafts.has(col)) return;
  const key = _bstDraftKey(col);
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) || 'null');
    if (saved?.data?.id !== BST_DRAFT || typeof saved.data.nom !== 'string') return;
    STORE.drafts.set(col,{ key, base:saved.base, combat:!!saved.combat, dirty:true,
      data:editorCreature({ ...saved.data,hidden:true }) });
  } catch { /* Stockage de session indisponible ou brouillon incompatible. */ }
}

function _bstDraftStatus(draft) {
  if (draft?.unavailable) return 'Mémoire seule · perdu si tu actualises';
  if (!draft?.dirty) return 'Brouillon privé';
  return draft.timer ? 'Modification en cours…' : 'Conservé dans cet onglet';
}

// Pas d'écriture Firestore avant la création. Utiliser uniquement le stockage
// de l'onglet et une clé capturée à l'ouverture, jamais le compte du prochain écran.
function _bstCheckpoint(draft, clear = false) {
  clearTimeout(draft.timer);
  draft.timer = null;
  try {
    if (clear || draft.saving || !draft.dirty) sessionStorage.removeItem(draft.key);
    else {
      const { data, base, combat } = draft;
      sessionStorage.setItem(draft.key,JSON.stringify({ data,base,combat }));
      draft.unavailable = false;
    }
  } catch {
    // Une ancienne version ne doit pas revenir après un dépassement de quota.
    try { sessionStorage.removeItem(draft.key); } catch { /* stockage refusé */ }
    draft.unavailable = true;
  }
  if (draft === _bstDraft()) {
    const status = document.querySelector('[data-bst-local]');
    if (status) {
      status.textContent = _bstDraftStatus(draft);
      status.classList.toggle('is-local-only',!!draft.unavailable);
    }
  }
}

function _bstScheduleDraft(draft) {
  clearTimeout(draft.timer);
  draft.timer = setTimeout(() => _bstCheckpoint(draft),650);
}

function _bstFlushDrafts() {
  for (const draft of STORE.drafts.values()) if (draft.timer) _bstCheckpoint(draft);
}

function _bstCreature(id) {
  if (_bstIsDraft(id)) return _isAdminView() ? _bstDraft()?.data : null;
  return STORE.creatures.find(c => c.id === id);
}

function _bstNewData(source) {
  const data = source ? jsonClone(source) : {
    nom:'', emoji:'', rang:_defaultRankId(), type:'', environnement:'', niveau:0, dangerositeXp:0,
    pvMax:0, pmMax:0, ca:0, vitesse:0, initiative:0,
    force:10, dexterite:10, constitution:10, intelligence:10, sagesse:10, charisme:10,
    tokenW:1, tokenH:1, imageUrl:'', description:'',
    resistances:[], immunites:[], absorptions:[], faiblesses:[],
    armesNaturelles:[], actions:[], traits:[], butins:[],
  };
  if (source) data.nom = `${source.nom || 'Créature'} (copie)`;
  delete data.caOrigin;
  return { ...data, id:BST_DRAFT, hidden:true };
}

async function _bstCreateDraft(source = null, restart = false, combat = false) {
  if (!_isAdminView()) return;
  const previous = _bstDraft();
  const visit = _bstVisit;
  if (previous?.saving) return;
  if (previous?.dirty && (source || restart)) {
    const ok = await confirmModal(combat
      ? 'Les valeurs de combat, les attaques, les capacités et les défenses seront remplacées. Ton descriptif, ton image, les XP et le butin restent en place.'
      : 'Les modifications du brouillon seront perdues. La fiche d’origine ne changera pas.',
    { title:combat ? 'Reprendre le combat du modèle ?' : 'Remplacer ce brouillon ?', confirmLabel:'Remplacer' });
    if (!ok || visit !== _bstVisit || previous !== _bstDraft() || !_isAdminView()) {
      _syncActivePanel();
      return;
    }
  }
  if (!previous || source || restart) {
    const data = combat && source ? copyCombat(previous?.data || _bstNewData(),source) : _bstNewData(source);
    if (previous) _bstCheckpoint(previous,true);
    const draft = { data, base:source?.id || '', combat, dirty:!!source, key:_bstDraftKey(_bstCol()) };
    STORE.drafts.set(_bstCol(),draft);
    if (draft.dirty) _bstCheckpoint(draft);
  }
  if (!STORE.activeId) _bstCatalogScroll = document.querySelector('.bst-ledger')?.scrollTop || 0;
  _bstBulkMode = false;
  _bstBulkSelected.clear();
  _bstDrawer = _bstDrawResult = null;
  STORE.activeId = BST_DRAFT;
  STORE.section = 's-summary';
  _bstSyncRoute();
  _render();
  _bstSetPanelScroll(0);
  const input = document.getElementById('bst-quick-name');
  input?.focus({ preventScroll:true });
  input?.select();
}

async function _bstDiscardDraft() {
  const draft = _bstDraft();
  if (!draft || draft.saving || !_isAdminView()) return;
  if (draft.dirty && !await confirmModal('Ce brouillon ne sera pas conservé.', {title:'Abandonner la création ?', confirmLabel:'Abandonner'})) return;
  if (draft !== _bstDraft()) return;
  _bstCheckpoint(draft,true);
  STORE.drafts.delete(_bstCol());
  _bstClose({ replace:true });
  _render();
}

async function _bstCommitDraft() {
  const draft = _bstDraft();
  if (!draft || draft.saving || !_isAdminView() || !_bstIsDraft(STORE.activeId)) return;
  const name = draft.data.nom.trim();
  if (!name) {
    _bstScrollToSection('s-stats');
    document.getElementById('bst-quick-name')?.focus();
    showNotif('Donne un nom à la créature avant de la créer.', 'warning');
    return;
  }
  const col = _bstCol(), visit = _bstVisit;
  const payload = { ...draft.data, nom:name, ordre:_bstNextOrderIndex(), hidden:true };
  delete payload.id;
  const panel = document.getElementById('bst-panel-slot');
  draft.saving = true;
  // Une actualisation pendant la confirmation ne doit pas proposer de le recréer.
  _bstCheckpoint(draft,true);
  if (panel) panel.inert = true;
  try {
    const newId = await addToCol(col, payload);
    if (!newId) throw new Error('Identifiant de créature manquant.');
    if (STORE.drafts.get(col) !== draft) return;
    STORE.drafts.delete(col);
    if (visit !== _bstVisit || STATE.currentPage !== 'bestiaire' || col !== _bstCol() || !_isAdminView()) return;
    if (!STORE.creatures.some(c => c.id === newId)) STORE.creatures.push({ ...payload, id:newId });
    if (_bstIsDraft(STORE.activeId)) {
      STORE.searchVal = STORE.filterType = STORE.filterRang = STORE.filterPrep = STORE.filterPlace = '';
      STORE.activeId = newId;
      STORE.section = 's-summary';
      _bstDrawer = null;
      _bstSyncRoute({ replace:true });
    }
    _render();
    showNotif('Créature créée. Elle reste masquée aux joueurs.', 'success');
  } catch (error) {
    notifySaveError(error);
  } finally {
    draft.saving = false;
    if (STORE.drafts.get(col) === draft) _bstCheckpoint(draft);
    if (panel) panel.inert = false;
  }
}

let _bstRenderedActiveId = null;
let _bstCatalogScroll = 0;

// ══════════════════════════════════════════════════════════════════════════
// INTERACTION REFONTE — fiche à trous, menu contextuel, clavier, scroll-spy
// ══════════════════════════════════════════════════════════════════════════
let _bstInputBound = false;
let _bstToastT = null;

function _bstToast(msg) {
  const t = document.getElementById('bst-toast'); if (!t) return;
  t.textContent = msg; t.classList.add('on');
  clearTimeout(_bstToastT); _bstToastT = setTimeout(() => t.classList.remove('on'), 2100);
}

// Champs natifs : le changement d’une estimation ne remplace jamais le champ voisin.
function _bstSlot(cid, key, scope, opts = {}) {
  const filled = _bstHasSlotValue(cid, key, scope);
  const certain = filled && _bstIsCertain(cid, key, scope);
  const value = filled ? _esc(_bstGetSlot(cid, key, scope)) : '';
  const label = opts.label || opts.ph || opts.hole || 'Observation';
  const attrs = `class="bst-slot${opts.strong ? ' strong' : ''}" aria-label="${_esc(label)}" placeholder="${_esc(opts.ph || opts.hole || '')}"
    data-bst-action="saveSlot" data-bst-on="change" data-slot-key="${_esc(key)}" data-scope="${scope}" data-cid="${_esc(cid)}"
    ${_bstTrackerLoaded ? '' : 'disabled'}`;
  return `<span class="bst-slot-field${opts.wide ? ' wide' : ''}">
    ${opts.multiline ? `<textarea ${attrs} rows="2">${value}</textarea>`
      : `<input ${attrs} value="${value}"${scope === 'stat' ? ' inputmode="numeric"' : ''}>`}
    ${opts.noCert ? '' : _bstCertBtn(cid,[key],scope,filled,certain,false)}
  </span>`;
}

function _bstSaveSlot(el) {
  const { cid, slotKey:key, scope } = el.dataset;
  if (_isAdminView() || !_bstTrackerLoaded || cid !== STORE.activeId) return;
  const previous = _bstGetSlot(cid,key,scope);
  if (scope === 'stat') {
    const next = Number(el.value.trim());
    if (!Number.isSafeInteger(next) || next < 0) {
      showNotif('Saisis un nombre entier positif ou laisse la case vide.', 'warning');
      el.value = previous || '';
      return;
    }
    el.value = next || '';
    if (next !== Number(previous || 0)) _bstSetStat(cid,key,next);
  } else {
    el.value = el.value.trim();
    if (el.value !== previous) _bstSetDeduction(cid,key,el.value);
  }
  el.defaultValue = el.value;
  _bstRefreshObservations(cid);
}

function _bstRefreshObservations(cid) {
  const panel = document.getElementById('bst-panel-slot');
  const creature = _bstCreature(cid);
  if (!panel || !creature || cid !== STORE.activeId || _isAdminView()) return;
  for (const btn of panel.querySelectorAll('.bst-cert-toggle')) {
    const { scope,key,keys } = btn.dataset;
    const { any,allSure } = _bstRowCertState(cid,key ? [key] : keys.split(','),scope);
    btn.disabled = !any;
    btn.setAttribute('aria-pressed',String(allSure));
    btn.title = btn.ariaLabel = _bstCertLabel(any,allSure,!!keys);
    btn.textContent = allSure ? '✓' : '?';
  }
  const statSummary = panel.querySelector('[data-bst-estimates]');
  if (statSummary) {
    const fields = panel.querySelectorAll('.bst-st .bst-slot');
    statSummary.textContent = `${[...fields].filter(f => f.value).length} / ${fields.length}`;
  }
  panel.querySelector('.bst-carnet').outerHTML = _bstProgressView(_bstCarnetPct(creature));
}

// ── Menu contextuel ─────────────────────────────────────────────────────────
function _bstOpenCtx(x, y, c) {
  const m = document.getElementById('bst-ctx');
  if (!m || !_bstCanShow(c) || _bstBulkMode) return;
  const cmd = (key, glyph, label, danger = false) => `<button type="button" class="${danger ? 'dngr' : ''}"
      data-bst-action="${key}" data-id="${_esc(c.id)}">${icon(glyph)}${label}</button>`;
  m.innerHTML = `<div class="bst-ctx-h"><b>${_esc(c.nom || 'Sans nom')}</b>${_esc(_rankStyle(c.rang || _defaultRankId()).label)}</div>
    ${STORE.activeId === c.id ? cmd('close','list','Retour au catalogue') : cmd('open','book','Ouvrir la fiche')}
    ${cmd('pin','star',STORE.pins.includes(c.id) ? 'Retirer des favoris' : 'Ajouter aux favoris')}
    ${_isAdminView() ? `
      ${cmd('duplicateBeast','copy','Dupliquer')}
      ${cmd('quickToggleHidden',c.hidden ? 'show' : 'hide',c.hidden ? 'Montrer aux joueurs' : 'Masquer aux joueurs')}
      <hr>${cmd('openImage','image',c.imageUrl ? 'Changer l’illustration' : 'Ajouter une illustration')}
      ${c.imageUrl ? cmd('removeImage','bin','Retirer l’illustration') : ''}
      <hr>${cmd('deleteBeast','bin','Supprimer la créature',true)}`
    : _bstTrackerLoaded && STORE.tracker[c.id] ? '<hr>' + cmd('clearCarnet','bin','Effacer mes observations',true) : ''}`;
  m.classList.add('on');
  // Le pied de navigation mobile et le volet de discussion ne doivent pas couvrir les commandes.
  const rect = m.closest('.bst-root').getBoundingClientRect();
  const maxX = rect.width - m.offsetWidth - 10;
  m.style.left = Math.max(10, Math.min(x - rect.left, maxX)) + 'px';
  m.style.top = Math.max(10, Math.min(y - rect.top, rect.height - m.offsetHeight - 10)) + 'px';
  m.scrollTop = 0;
  const ledger = document.querySelector('.bst-ledger');
  if (ledger) {
    const top = ledger.scrollTop;
    ledger.onscroll = () => { if (ledger.scrollTop !== top) _bstCloseCtx(); };
  }
  m.querySelector('button')?.focus({ preventScroll:true });
}
function _bstCloseCtx() {
  const menu = document.getElementById('bst-ctx');
  if (!menu?.classList.contains('on')) return;
  const id = menu.querySelector('button')?.dataset.id;
  const restore = menu.contains(document.activeElement);
  menu.classList.remove('on');
  const ledger = document.querySelector('.bst-ledger');
  if (ledger) ledger.onscroll = null;
  const source = document.querySelector('.bst-sheet-more[aria-expanded="true"]');
  source?.setAttribute('aria-expanded','false');
  if (restore) (source || document.querySelector(`.bst-bc[data-id="${CSS.escape(id)}"]`))?.focus({ preventScroll:true });
  if (_bstNeedsRender) setTimeout(_bstDrainLive,0);
}
async function _bstClearCarnet(id) {
  if (!_bstTrackerLoaded || _isAdminView()) return;
  const request = _bstTrackerRequest;
  if (!await confirmModal('Les notes, estimations et certitudes de cette créature seront supprimées pour ce carnet.',
    { title:'Effacer les observations ?', confirmLabel:'Effacer' }) || request !== _bstTrackerRequest) return;
  delete STORE.tracker[id];
  _saveTracker(id,null,true);
  _bstToast('Notes effacées');
  _syncActivePanel(); _bstReplaceCard(id);
}

// Le contenu du sélecteur n'est construit qu'à l'ouverture du volet.
function _bstLibrary(c, group) {
  const field = group === 'traits' ? 'traits' : group === 'spells' ? 'actions' : 'armesNaturelles';
  if (!STORE.creatures.some(other => other.id !== c.id && other[field]?.length)) return '';
  const label = group === 'traits' ? 'Reprendre une capacité' : group === 'spells' ? 'Reprendre une action' : 'Reprendre une attaque';
  return `<details class="bst-model bst-library" data-origin="${group}">
    <summary>${icon('copy')}<span>${label}</span>${icon('next')}</summary>
    <input type="search" aria-label="${label}" placeholder="Nom du pouvoir ou de la créature…" autocomplete="off">
    <div class="bst-model-list"></div>
  </details>`;
}

function _bstLibraryResults(c, rows, limit) {
  if (!rows.length) return '<p class="bst-attack-hint" role="status">Aucun pouvoir trouvé dans les autres fiches.</p>';
  const T = _bstTxtOf();
  const description = (row,field) => {
    if (field === 'armesNaturelles') {
      const r = _bstResolveArme(c,row);
      return ['Attaque',row.toucherAuto ? 'Touche auto' : `${_bstSgn(r.hit)} au toucher`,
        row.degats && r.dmg, _bstAttackRange(row)].filter(Boolean).join(' · ');
    }
    if (field === 'actions') {
      const { mode,facts } = _bstActionInfo(row);
      return [mode || 'Action',spellCostText(row),...facts].filter(Boolean).join(' · ');
    }
    return row.fx?.length ? `${T.whenTxt(row.quand || {k:'toujours'})} → ${row.fx.map(f => T.tfxTxt(f)).join(' · ')}`
      : _bstTraitDesc(row) || 'Texte seul';
  };
  return rows.slice(0,limit).map(({source,field,row,index}) => `
    <button type="button" class="bst-pattern" data-bst-action="reuseRow" data-source="${_esc(source.id)}"
      data-field="${field}" data-index="${index}" data-name="${_esc(row.nom)}">
      ${source.imageUrl ? `<img src="${_esc(source.imageUrl)}" loading="lazy" decoding="async" alt="">` : icon('image')}
      <span><b>${_esc(row.nom)} <span>· ${_esc(source.nom || 'Sans nom')}</span></b>
        <small>${_esc(description(row,field))}</small></span>${icon('next')}
    </button>`).join('') + (rows.length > limit ? `<button type="button" class="bst-pattern bst-more-rows">Voir la suite (${rows.length - limit})</button>` : '');
}

function _bstBindModel(box) {
  const input = box.querySelector('input[type="search"]');
  const results = box.querySelector('.bst-model-list');
  const summary = box.querySelector('summary');
  const group = box.dataset.origin;
  const target = _bstCreature(STORE.activeId);
  let pool, limit;
  const filter = (more = false) => {
    pool ||= sortCreatures(STORE.creatures, 'name');
    const query = input.value.trim(), offset = more === true ? limit : 0;
    limit = offset + 40;
    results.innerHTML = group
      ? _bstLibraryResults(target,libraryRows(pool,target.id,group,query),limit)
      : modelResults(pool,query,rank => _rankStyle(rank).label);
    if (offset) results.children[offset]?.focus();
    else results.scrollTop = 0;
  };
  results.addEventListener('click', e => { if (e.target.closest('.bst-more-rows')) filter(true); });
  box.addEventListener('toggle', () => {
    if (!box.open) { pool = null; results.replaceChildren(); return; }
    filter();
    input.focus({preventScroll:true});
  });
  input.addEventListener('input',filter);
  box.addEventListener('keydown', e => {
    if (!box.open || e.isComposing) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      box.open = false;
      summary.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const row = e.target.closest('.bst-pattern');
      if (!row && e.target !== input) return;
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? (row ? row.nextElementSibling : results.querySelector('button'))
        : row?.previousElementSibling || input;
      next?.focus();
    } else if (e.key === 'Enter' && (e.target === input || e.target.matches('.bst-pattern'))) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) (e.target === input ? results.querySelector('button') : e.target)?.click();
    }
  });
}


function _bstBindPanelSpy() {
  const panel = document.querySelector('.bst-panel-slot');
  // Les liens déjà partagés peuvent encore désigner un ancien onglet.
  if (panel?.querySelector('.bst-sheet') && STORE.section && STORE.section !== 's-summary') {
    _bstScrollToSection(STORE.section);
    STORE.section = 's-summary';
  }
  _bstBindArtwork(panel);
  panel?.querySelectorAll('.bst-model').forEach(_bstBindModel);
  // Calculer le récapitulatif à l'ouverture, sans décaler une saisie plus bas.
  panel?.querySelector('.bst-findings')?.addEventListener('toggle',({ currentTarget:box }) => {
    const c = _bstCreature(STORE.activeId);
    if (!box.open || !c || _isAdminView()) return;
    box.querySelector('div').innerHTML = playerFindings({
      observations:carnetAttackRows(c), traits:carnetFieldRows(c,'traits'),
      butins:carnetFieldRows(c,'butins'), hasOr:!!String(c.or || '').trim(),
    },STORE.tracker[c.id],STORE.damageTypes || []) || '<p class="bst-hint">Note une attaque, une capacité, une défense ou un butin pour les retrouver ici.</p>';
  });
  _bstShowSaveState();
}

function _bstScrollToSection(id) {
  const panel = document.querySelector('.bst-sheet .bst-pn-b');
  if (!panel) return;
  if (id === 's-summary' || id === 's-stats') return _bstSetPanelScroll(0);
  const target = document.getElementById(id);
  if (!target || !panel.contains(target)) return;
  _bstSetPanelScroll(panel.scrollTop + target.getBoundingClientRect().top - panel.getBoundingClientRect().top - 12);
}

// ── Listeners globaux (installés une fois) ───────────────────────────────────
function _bstInstallInput() {
  if (_bstInputBound) return;
  _bstInputBound = true;
  let pointerDown = false;
  const drain = () => { if (_bstNeedsRender) setTimeout(_bstDrainLive,0); };
  document.addEventListener('pointerdown',() => { pointerDown = true; },true);
  const release = () => { pointerDown = false; drain(); };
  document.addEventListener('pointerup',release,true);
  document.addEventListener('pointercancel',release,true);
  document.addEventListener('focusout',() => { if (!pointerDown) drain(); });
  document.addEventListener('toggle', e => {
    if (e.target.matches?.('.bst-asp,.bst-publish') && !e.target.open) drain();
  }, true);
  const flush = () => {
    _bstFlushDrafts();
    const field = document.activeElement;
    if (field?.matches('.bst-inline,.bst-slot,.bst-log-notes textarea,[data-bst-action="saveActionField"]')) field.blur();
    _bstFlushTracker();
    if (_bstHasPendingHere()) _bstFlushSaves();
  };
  window.addEventListener('pagehide',flush);
  document.addEventListener('app:page-changed', event => {
    flush();
    if (event.detail?.page === 'vtt' && _bstIsTableSource()) {
      setTargetEntity('table-creature',_bstTableSource.tokenId,_bstTableSource);
    }
    _bstTableSource = null;
  });
  document.addEventListener('app:adventure-changed',flush);
  const inPage = () => !!document.getElementById('bst-root');

  document.addEventListener('click', (e) => {
    if (!inPage()) return;
    const ctx = document.getElementById('bst-ctx');
    if (ctx?.classList.contains('on') && !e.target.closest('.bst-sheet-more')) {
      if (!e.target.closest('#bst-ctx')) _bstCloseCtx();
      else setTimeout(_bstCloseCtx, 0);   // laisse l'action data-bst-action s'exécuter
    }
    document.querySelectorAll('.bst-asp[open],.bst-publish[open]').forEach(d => { if (!d.contains(e.target)) d.open = false; });
  });

  document.addEventListener('contextmenu', (e) => {
    if (!inPage()) return;
    const bc = e.target.closest?.('.bst-bc'); if (!bc || _bstBulkMode) return;
    e.preventDefault();
    const c = STORE.creatures.find(x => x.id === bc.dataset.id);
    if (!c) return;
    if (e.clientX || e.clientY) _bstOpenCtx(e.clientX, e.clientY, c);
    else {
      const row = bc.getBoundingClientRect();
      _bstOpenCtx(row.left + 20, row.top + 10, c);
    }
  });

  document.addEventListener('paste', e => {
    if (!inPage() || !_isAdminView() || e.defaultPrevented || document.querySelector('#modal-overlay.show')) return;
    const art = document.querySelector('[data-bst-drop]');
    const file = [...(e.clipboardData?.files || [])].find(f => f.type.startsWith('image/'));
    if (!file || !art) return;
    e.preventDefault();
    _bstReadArtwork(art, file);
  });

  // Réserver Échap à la nouvelle ligne : le gestionnaire global fermerait aussi la
  // confirmation ouverte par cette même touche, avant le choix du MJ.
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !inPage() || !_bstDrawer?.addition || e.defaultPrevented
        || e.ctrlKey || e.altKey || e.metaKey || isTypingTarget(e.target)
        || document.querySelector('#modal-overlay.show, #pp-lightbox, #bst-ctx.on, .bst-main.filters-open, .bst-publish[open], .bst-asp[open]')) return;
    if (e.target !== document.body && !e.target.closest?.('.bst-pn-drawer')) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) bstHandlers.drawerBack();
  },true);
  document.addEventListener('focusin', e => {
    const field = e.target;
    if (!field.matches?.('.bst-overview .bst-inline')) return;
    field.dataset.before = field.value;
    if (field.type === 'number') field.select();
  });
  document.addEventListener('keydown', e => {
    const field = e.target;
    if (e.isComposing || !field.matches?.('.bst-overview .bst-inline') || field.tagName === 'SELECT') return;
    if (e.key !== 'Escape' && !(e.key === 'Enter' && (field.dataset.field !== 'description' || e.ctrlKey || e.metaKey))) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') field.value = field.dataset.before ?? field.defaultValue;
    field.blur();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!inPage() || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey
        || document.querySelector('#modal-overlay.show, #pp-lightbox')) return;
    const ctx = e.target.closest?.('#bst-ctx.on');
    if (ctx) {
      if (e.key === 'Tab') _bstCloseCtx();
      if (['ArrowDown','ArrowUp','Home','End'].includes(e.key)) {
        e.preventDefault();
        const choices = [...ctx.querySelectorAll('button')];
        const diff = e.key === 'ArrowUp' ? -1 : 1;
        const pos = (choices.indexOf(e.target) + diff + choices.length) % choices.length;
        choices[e.key === 'Home' ? 0 : e.key === 'End' ? choices.length - 1 : pos]?.focus();
        return;
      }
    }
    if (e.target.matches?.('.bst-slot')) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.target.value = e.target.defaultValue;
        e.target.blur();
      } else if (e.key === 'Enter' && !e.isComposing && e.target.tagName === 'INPUT') {
        e.preventDefault();
        const slots = [...document.querySelectorAll('.bst-sheet .bst-slot')];
        const next = slots[slots.indexOf(e.target) + (e.shiftKey ? -1 : 1)];
        if (next) { next.focus(); next.select(); }
        else e.target.blur();
      }
      return;
    }
    const inField = isTypingTarget(e.target);
    const search = document.getElementById('bst-search');
    if (e.key === '/' && !inField) { e.preventDefault(); search?.focus(); search?.select(); return; }
    if (e.key === 'Escape') {
      const menu = document.querySelector('.bst-publish[open], .bst-asp[open]');
      if (menu) { menu.open = false; menu.querySelector('summary').focus(); return; }
      if (inField) { e.target.blur(); return; }
      if (document.querySelector('.bst-main.filters-open')) { _bstFilterDrawer(false); return; }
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
    <strong aria-label="${count} créatures sélectionnées">${count}<span> sélectionnée${count !== 1 ? 's' : ''}</span></strong>
    <button type="button" class="bst-bulklink" data-bst-action="bulkSelectFiltered"${filtered.length ? '' : ' disabled'}>Tout cocher (${filtered.length})</button>
    ${count ? '<button type="button" class="bst-bulklink" data-bst-action="bulkClear" aria-label="Vider la sélection">Désélectionner</button>' : ''}
    <span></span>
    ${_bstCol()==='bestiary' ? `<button type="button" class="bst-control" data-bst-action="encounters"${count ? '' : ' disabled'}>Créer une rencontre</button>` : ''}
    <select data-bst-action="bulkRank" data-bst-on="change" aria-label="Changer le rang des créatures sélectionnées"${count ? '' : ' disabled'}>
      <option value="">Rang…</option>
      ${BESTIARY_RANKS.map(rank => `<option value="${_esc(rank.id)}">${_esc(rank.label)}</option>`).join('')}
    </select>
    <button type="button" class="bst-control" data-bst-action="bulkVisibility"${count ? '' : ' disabled'}>
      ${icon(allHidden ? 'show':'hide')}${allHidden ? 'Révéler':'Masquer'}<span>aux joueurs</span></button>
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
  if (!_isAdminView() || _bstBulkWork) return;
  const col = _bstCol(), adventure = getCurrentAdventureId(), scope = STORE.scope;
  const sameCollection = () => adventure === getCurrentAdventureId() && scope === STORE.scope
    && col === _bstCol() && _isAdminView() && STATE.currentPage === 'bestiaire';
  const read = c => field === 'hidden' ? !!c.hidden : c.rang || _defaultRankId();
  const previous = _bstBulkItems().filter(c => read(c) !== value)
    .map(c => ({ id:c.id, value:read(c) }));
  if (!previous.length) {
    showNotif('Cette sélection est déjà à jour.', 'info');
    _render();
    return;
  }

  const write = async (rows, undo) => {
    if (!sameCollection() || _bstBulkWork) return false;
    _bstBulkWork = true;
    const bar = document.querySelector('.bst-bulkbar');
    if (bar) bar.inert = true;
    const updates = rows.map(row => ({ col,id:row.id,data:{ [field]:undo ? row.value : value } }));
    try {
      for (let index = 0; index < updates.length; index += 450) {
        if (!sameCollection()) return false;
        await batchUpdateInCol(updates.slice(index, index + 450));
      }
      if (!sameCollection()) return false;
      for (const update of updates) {
        _bstDropPendingField(update.id,field);
        _bstOptimisticPatch(update.id,update.data);
      }
      if (!undo) _bstBulkSelected.clear();
      return true;
    } catch (error) {
      notifySaveError(error);
      return false;
    } finally {
      _bstBulkWork = false;
      if (bar) bar.inert = false;
      if (sameCollection()) _render();
    }
  };

  if (!await write(previous,false)) return;
  showNotif(successMessage(previous.length), 'success', {
    duration:8000,
    action:{
      label: '↶ Annuler',
      onClick: async () => {
        if (!sameCollection()) return showNotif('Reviens dans le recueil d’origine pour modifier ces créatures.', 'warning');
        // Une autre modification depuis l’opération ne doit pas être écrasée.
        const untouched = previous.filter(({id}) => {
          const c = _bstCreature(id);
          return c && read(c) === value;
        });
        if (!untouched.length) return showNotif('Ces fiches ont changé entre-temps.', 'warning');
        if (await write(untouched,true)) showNotif(untouched.length === previous.length
          ? 'Action groupée annulée.' : 'Annulation partielle : les fiches modifiées depuis ont été conservées.', 'success');
      },
    },
  });
}

const _bstLayout = () => STORE.layout[STORE.role] || (_isAdminView() ? 'list' : 'tiles');
const _bstPinsKey = () => 'bestiary-stars:' + STORE.scope + ':' + STORE.currentCol;
const _bstFiltersActive = () => Boolean(STORE.searchVal || STORE.filterType || STORE.filterRang || STORE.filterPrep || STORE.filterPlace);

function _bstPrepBar(pool, admin) {
  const tabs = [['', 'Tout le bestiaire', 'book'], ['pinned', 'Favoris', 'star'], ...(admin
    ? [['todo', 'À compléter','todo'], ['ready', 'Prêtes à jouer','check'], ['hidden', 'Masquées','hide'], ['visible','Visibles','show']]
    : [['noted', 'Annotées','edit'], ['unknown', 'À découvrir','todo'], ['complete','Carnets remplis','check']])];
  return `<nav class="bst-prep" aria-label="${admin ? 'Préparation' : 'Carnet'}">${tabs.map(([value, label, symbol]) => {
    const count = value ? pool.filter(c => _beastMatchesPrep(c, value)).length : pool.length;
    return `<button type="button" data-bst-action="setPrep" data-prep="${value}" aria-pressed="${STORE.filterPrep === value}">${icon(symbol)} <span>${label}</span> <b>${count}</b></button>`;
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
  const categories = root.querySelector('.bst-categories');
  if (admin && categories) categories.innerHTML = catalogueFacets(pool, BESTIARY_RANKS, STORE, _defaultRankId(), admin);
  const warnings = root.querySelector('[data-bst-checks]');
  if (warnings && admin && c) warnings.innerHTML = _bstCheckList(c);
  const filters = root.querySelector('.bst-prep');
  if (filters) filters.outerHTML = _bstPrepBar(pool, admin);
  if (_bstFiltersActive() || STORE.order !== 'manual') _bstRefreshResults(true);
  else if (c) _bstReplaceCard(c.id);
}

const BST_MISSING = {
  name:['Nom','nom'], pv:['PV','pvMax'], ca:['CA','ca'], actions:['Attaque ou action',''],
  attack:['Attaque à corriger',''],
};

function _bstPreparation(c, hard) {
  if (!hard.length) return `<span class="bst-ready" title="Prête à jouer">${icon('check')}<span>Prête</span></span>`;
  const title = _esc('À compléter : ' + hard.map(a => a.label).join(', '));
  const first = hard[0];
  const text = first.key === 'attack' ? 'À vérifier' : `Sans ${first.label}`;
  const content = `${icon('todo')}<span>${text}${hard.length > 1 ? ' +' + (hard.length - 1) : ''}</span>`;
  if (_bstBulkMode) return `<span class="bst-ready partial" title="${title}">${content}</span>`;
  return `<button type="button" class="bst-ready partial" data-bst-action="fixMissing" data-id="${_esc(c.id)}"
    ${first.aid ? `data-aid="${_esc(first.aid)}"` : ''} data-field="${BST_MISSING[hard[0].key][1]}" title="${title}" aria-label="${_esc(c.nom || 'Créature')} · ${title}">${content}</button>`;
}

function _bstCheckList(c) {
  const hard = _beastHardAlerts(c);
  return hard.length
    ? `<div class="bst-guide"><b>Pour jouer</b>${hard.map(a => {
        const [label, field] = BST_MISSING[a.key];
        if (a.aid) return `<button type="button" data-bst-action="fixMissing" data-aid="${_esc(a.aid)}" title="${_esc(a.label)}">${_esc(a.name)} à vérifier ${icon('next')}</button>`;
        return `<button type="button" data-bst-action="fixMissing" data-field="${field}">${label} ${icon('next')}</button>`;
      }).join('')}</div>`
    : `<div class="bst-guide is-ready">${icon('check')} Prête à jouer</div>`;
}

function _render() {
  const content = document.getElementById('main-content');

  const lastLedger = content.querySelector('.bst-ledger');
  const ledgerTop = lastLedger?.scrollTop || 0;
  const wasFiltering = content.querySelector('.bst-main.filters-open');
  const filterTop = content.querySelector('.bst-facets')?.scrollTop || 0;
  if (!lastLedger) _bstCatalogScroll = 0;
  const sameActive = STORE.activeId && STORE.activeId === _bstRenderedActiveId;
  const prevSlotTop = sameActive ? (content.querySelector('.bst-pn-b')?.scrollTop || 0) : 0;
  const prevContentTop = sameActive ? (content.scrollTop || 0) : 0;
  const prevWinTop = sameActive ? (window.scrollY || 0) : 0;
  const focusState = _bstCaptureFocusState(content);

  const admin = _isAdminView();
  const pool = STORE.creatures.filter(c => admin || !c.hidden);
  const filtered = sortCreatures(STORE.creatures.filter(c => _beastMatchesFilters(c)), STORE.order);
  const hasFilters = _bstFiltersActive();
  const canReorder = _canReorderBestiary();
  const layout = _bstLayout();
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
    ${_bstExportMenu(filtered)}
    ${_bstCol()==='bestiary' ? `<button type="button" class="bst-control" data-bst-action="encounters" title="Préparer les rencontres" aria-label="Rencontres">${icon('rank')}<span>Rencontres</span></button>` : ''}
    <button type="button" class="bst-control bst-select-many" data-bst-action="bulkMode" aria-pressed="${_bstBulkMode}" title="Sélection multiple" aria-label="Sélection multiple">${icon(_bstBulkMode ? 'check' : 'todo')}<span>${_bstBulkMode ? 'Terminer' : 'Sélectionner'}</span></button>
    <button type="button" class="bst-control is-primary" data-bst-action="createDraft" title="${_esc(_bstDraft()?.data.nom || 'Nouvelle créature')}">${icon(_bstDraft() ? 'edit':'plus')}${_bstDraft() ? 'Reprendre' : '<span>Nouvelle</span>créature'}</button>` : '';
  const searchField = `<div class="bst-srch">
    <svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-4.3-4.3"/></svg>
    <input type="text" id="bst-search" aria-label="Chercher une créature" placeholder="${admin ? 'Nom, type, capacité, butin…' : 'Nom, type, observation…'}" value="${_esc(STORE.searchVal)}" autocomplete="off" data-bst-action="search" data-bst-on="input">
    ${_bstSearchAffordanceHtml()}
  </div>`;

  content.innerHTML = `
    <div class="bst-root ${admin ? 'is-master' : 'is-journal'}" id="bst-root" data-layout="${layout}">
      <header class="bst-command">
        ${scopeSel}${roleSeg}${asPlayerSel}
        ${admin ? `<div class="bst-headacts">${headActs}</div>` :
          `<div class="bst-journal-label">${icon('book')} ${_isViewingPlayer() ? 'Tu modifies le carnet de ' + _esc(cur?.pseudo || 'ce joueur') : 'Mon carnet de terrain'}</div>`}
      </header>
      ${_bstBulkBarHtml(filtered)}
      <div class="bst-main ${_bstIsDraft(STORE.activeId) ? 'creating' : STORE.activeId ? '' : 'solo'}" id="bst-main">
        <aside class="bst-facets" id="bst-facets" aria-label="Filtres du bestiaire">
          <div class="bst-facet-title"><h3>${admin ? 'Collection' : 'Mon carnet'}</h3>
            <button type="button" class="bst-tiny" data-bst-action="filterDrawer" aria-label="Fermer les filtres">${icon('x')}</button></div>
          ${_bstPrepBar(pool, admin)}
          <div class="bst-categories">${catalogueFacets(pool, BESTIARY_RANKS, STORE, _defaultRankId(), admin)}</div>
          <button type="button" class="bst-control bst-filter-done" data-bst-action="filterDrawer">Afficher les résultats</button>
        </aside>
        <section class="bst-index" aria-label="Catalogue des créatures">
          <div class="bst-tools">
            ${searchField}
            ${catalogueTools(STORE.order, layout, [STORE.filterPrep, STORE.filterPlace, STORE.filterType, STORE.filterRang].filter(Boolean).length)}
          </div>
          <div class="bst-result-info">${_bstFilterCountHtml(filtered.length,hasFilters)}</div>
          <div class="bst-ledger">
            ${catalogueHead(admin)}
            <div class="bst-grid${canReorder ? ' bst-sortable' : ''}">${_bstGridHtml(filtered,canReorder,admin)}</div>
          </div>
        </section>
        <section class="bst-panel-slot" id="bst-panel-slot" aria-label="Fiche de créature">${STORE.activeId ? _renderPanel(_bstCreature(STORE.activeId)) : ''}</section>
      </div>
      <footer class="bst-gridnote">${_bstGridnoteHtml(admin,canReorder,hasFilters)}</footer>
      <div class="bst-ctx" id="bst-ctx"></div>
      <div class="bst-toast" id="bst-toast"></div>
    </div>`;

  _mountBestiarySortable();
  _bstInstallInput();
  _bstBindPanelSpy();
  content.querySelector('.bst-ledger').scrollTop = ledgerTop;
  content.querySelector('.bst-facets').scrollTop = filterTop;
  if (wasFiltering) _bstFilterDrawer(true);
  _bstPositionList(!!STORE.activeId && !sameActive);

  if (sameActive) {
    _bstSetPanelScroll(prevSlotTop);
    if (prevContentTop) content.scrollTop = prevContentTop;
    if (prevWinTop) window.scrollTo(0, prevWinTop);
  }
  _bstRestoreFocusState(content, focusState);
  _bstRenderedActiveId = STORE.activeId;
  _bstNeedsRender = false;
}

// Morceaux de la barre de filtres / grille, partagés par _render et par la mise
// à jour ciblée de la recherche (_bstRefreshResults).
function _bstSearchAffordanceHtml() {
  return STORE.searchVal ? `<button type="button" class="clr" data-bst-action="clearSearch" title="Effacer">×</button>` : `<kbd>/</kbd>`;
}
function _bstFilterCountHtml(count, hasFilters) {
  const prep = { ready:'Prêtes à jouer', noted:'Annotées', complete:'Carnets remplis', unknown:'À découvrir', todo:'À compléter', pinned:'Favoris', hidden:'Masquées', visible:'Visibles' };
  const labels = [prep[STORE.filterPrep], STORE.filterRang && _rankStyle(STORE.filterRang).label, STORE.filterType, STORE.filterPlace].filter(Boolean);
  return `<span class="bst-fcnt" aria-live="polite">${fmtPlural(count,'créature')}</span>
    ${labels.length ? `<span class="bst-filter-label">${_esc(labels.join(' · '))}</span>` : ''}
    ${hasFilters ? '<button type="button" class="bst-freset" data-bst-action="resetFilters">Tout effacer</button>' : ''}`;
}
function _bstGridnoteHtml(admin, canReorder, hasFilters) {
  const hint = canReorder ? 'Glisser une poignée pour réordonner' : admin && (hasFilters || STORE.order !== 'manual') ? 'Tri manuel disponible sans filtre dans l’ordre du MJ' : '';
  return `<span><kbd>/</kbd> Rechercher</span><span><kbd>↑</kbd><kbd>↓</kbd> Parcourir</span><span><kbd>Échap</kbd> Retour</span>
    <span>${admin ? hint : 'Sélectionne un champ pour noter une observation.'}</span>`;
}
function _bstGridHtml(filtered, canReorder, admin) {
  if (STORE.loading) return '<div class="bst-emptyg" role="status">Chargement des créatures…</div>';
  return filtered.length
    ? filtered.map(c => _renderCard(c, canReorder)).join('')
    : `<div class="bst-emptyg"><b>${_bstFiltersActive() ? 'Aucune correspondance' : admin ? 'Ce recueil est vide' : 'Aucune créature dévoilée'}</b>
      ${_bstFiltersActive() ? '<button type="button" class="bst-control" data-bst-action="resetFilters">Réinitialiser les filtres</button>' : admin ? '<button type="button" class="bst-control" data-bst-action="createDraft">Créer ta première créature</button>' : 'Les créatures partagées par le MJ apparaîtront ici.'}</div>`;
}

// Replace le corps de la fiche à une position SANS l'animation
// `scroll-behavior: smooth` du panneau (sinon il repart du haut puis redescend).
function _bstSetPanelScroll(top) {
  const body = document.querySelector('.bst-pn-b');
  if (!body || body.scrollTop === top) return;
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
  const pct = admin ? null : _bstCarnetPct(c);
  const pinned = STORE.pins.includes(c.id);
  const id = _esc(c.id);
  const pin = pinned ? 'Retirer des favoris' : 'Ajouter aux favoris';
  const sub = [c.type, c.environnement].filter(Boolean).join(' · ') || 'Sans classification';
  const isActive = c.id === STORE.activeId;
  return `<article class="bst-bc${isActive ? ' on' : ''}${c.hidden && admin ? ' hid' : ''}${_bstBulkMode ? ' is-bulk' : ''}${_bstBulkSelected.has(c.id) ? ' is-selected' : ''}${sortable ? ' bst-sortable-item' : ''}"
    style="--rc:${rs.color}" data-beast-id="${_esc(c.id)}" data-bst-action="open" data-id="${_esc(c.id)}"
    ${_bstBulkMode ? '' : `data-nav-page="bestiaire" data-nav-sub="${_esc(_bstSub(c.id))}"`} role="button" aria-current="${isActive}" tabindex="0" aria-label="${_bstBulkMode ? 'Sélectionner' : 'Ouvrir'} ${_esc(c.nom || 'cette créature')}">
    <span class="bst-bc-m">
      ${c.imageUrl ? `<img src="${_esc(c.imageUrl)}" alt="" loading="lazy" decoding="async">` : `<span class="bst-bc-e">${_esc(c.emoji && c.emoji !== '?' ? c.emoji : (c.nom || '?').charAt(0))}</span>`}
      ${admin && _bstBulkMode ? `<button type="button" class="bst-bc-select${_bstBulkSelected.has(c.id) ? ' on' : ''}" data-bst-action="bulkToggle" data-id="${_esc(c.id)}" aria-pressed="${_bstBulkSelected.has(c.id)}" aria-label="${_bstBulkSelected.has(c.id) ? 'Retirer' : 'Ajouter'} ${_esc(c.nom || 'cette créature')} de la sélection">${_bstBulkSelected.has(c.id) ? '✓' : ''}</button>` : ''}
    </span>
    <span class="bst-bc-b">
      <span class="bst-bc-n"><span class="bst-bc-name" title="${_esc(c.nom || '')}">${_bstHighlight(c.nom || 'Sans nom')}</span></span>
      <span class="bst-bc-t" title="${_esc(sub)}">${_esc(sub)}</span>
    </span>
    <span class="bst-ranktext">${_esc(rs.label)}</span>
    <span class="bst-bc-lv"><small>Niv. </small>${_esc(c.niveau || '—')}</span>
    ${admin ? `<span class="bst-number hp"><small>PV </small>${_esc(c.pvMax || '—')}</span><span class="bst-number"><small>CA </small>${_esc(c.ca || '—')}</span>
      ${_bstPreparation(c, hard)}` : `<span class="bst-noted" title="${pct.filled} sur ${pct.total} renseignées">
        <span>${pct.filled ? `${pct.filled} / ${pct.total}` : STORE.tracker[c.id]?.notes?.trim() ? 'Annotée' : 'À découvrir'}</span>
        <meter min="0" max="100" value="${pct.pct}" aria-label="Progression du carnet"></meter></span>`}
    <span class="bst-bc-acts">
      ${admin && !_bstBulkMode ? `<button type="button" class="bst-tiny bst-eye" data-bst-action="toggleHidden" data-id="${id}" title="${c.hidden ? 'Masquée · montrer aux joueurs' : 'Visible · masquer aux joueurs'}" aria-label="${c.hidden ? 'Montrer' : 'Masquer'} ${_esc(c.nom)}">${icon(c.hidden ? 'hide':'show')}</button>` : ''}
      ${!_bstBulkMode ? `<button type="button" data-bst-action="pin" data-id="${id}" class="bst-tiny bst-star" aria-pressed="${pinned}" title="${pin}" aria-label="${pin} : ${_esc(c.nom)}">${icon('star')}</button>` : ''}
      ${sortable ? `<span class="bst-bc-drag" title="Glisser pour déplacer" aria-hidden="true">${icon('drag')}</span>` : ''}
    </span>
  </article>`;
}
function _bstArtwork(c, editable = false) {
  const name = _esc(c.nom || 'Créature');
  const id = _esc(c.id);
  const art = c.imageUrl
    ? `<button type="button" class="bst-zoom" data-bst-action="preview" data-id="${id}" aria-label="Agrandir l’illustration de ${name}"><img src="${_esc(c.imageUrl)}" alt="${name}" decoding="async"></button>`
    : editable
      ? `<button type="button" class="bst-drop" data-bst-action="openImage" data-id="${id}">${icon('image')}<b>Ajouter une illustration</b><span>Glisser, coller ou choisir un fichier</span></button>`
      : `<span class="bst-bc-e">${_esc(c.emoji && c.emoji !== '?' ? c.emoji : (c.nom || '?').charAt(0))}</span>`;
  return `<div class="bst-art" ${editable ? `data-bst-drop="${id}"` : ''}>
    <div class="bst-art-frame">${art}</div>
    ${editable ? c.imageUrl ? `<div class="bst-img-tools">
      <button type="button" class="bst-control" data-bst-action="openImage" title="Changer l’image" aria-label="Changer l’image" data-id="${id}">${icon('image')} <span class="bst-change-word">Changer</span><span>l’image</span></button>
      <button type="button" class="bst-tiny" data-bst-action="removeImage" data-id="${id}" aria-label="Retirer l’illustration" title="Retirer l’illustration">${icon('bin')}</button></div>`
      : `<label class="bst-symbol">Symbole de remplacement<input value="${_esc(c.emoji || '')}" maxlength="8" placeholder="${_esc(Array.from(c.nom?.trim() || 'Créature')[0])}" data-bst-action="update" data-bst-on="input" data-id="${id}" data-field="emoji"></label>` : ''}
    ${editable ? `<details class="bst-link-photo"><summary><span>Utiliser un lien</span><span>Lien</span></summary>
      <form><input type="url" name="imageLink" placeholder="https://…" aria-label="Adresse de l’image" required>
      <button type="submit" class="bst-tiny" title="Appliquer le lien" aria-label="Appliquer le lien">${icon('check')}</button></form>
    </details>` : ''}
  </div>`;
}

function _bstUpdateGuide(c) {
  if (c?.id !== STORE.activeId) return;
  const panel = document.getElementById('bst-panel-slot');
  const title = panel?.querySelector('[data-bst-title]');
  if (title) title.textContent = c.nom?.trim() || 'Nouvelle créature';
  const symbol = panel?.querySelector('.bst-symbol input');
  if (symbol) symbol.placeholder = Array.from(c.nom?.trim() || 'Créature')[0];
  const checks = panel?.querySelector('[data-bst-checks]');
  if (checks) checks.innerHTML = _bstCheckList(c);
}

function _bstIsTableSource(id = STORE.activeId) {
  const origin = _bstTableSource;
  return !!origin && id === origin.beastId && _isAdminView() && _bstCol() === 'bestiary'
    && origin.adventureId === getCurrentAdventureId() && origin.uid === STATE.user?.uid;
}

async function _bstReturnToTable() {
  if (!_bstIsTableSource()) return;
  const origin = _bstTableSource;
  const key = _bstPendingKey(origin.beastId);
  const started = Date.now();
  _bstFlushSaves();
  // L'envoi en cours peut être suivi de celui du dernier champ modifié.
  while (_bstSending.get(key)?.write) {
    try { await _bstSending.get(key).write; }
    catch { break; /* état d'échec et bouton Réessayer gérés par _bstSend */ }
  }
  if (_bstTableSource !== origin || !_bstIsTableSource() || STATE.currentPage !== 'bestiaire') return;
  if (_bstPending.has(key) || _bstSending.has(key)) {
    if (_bstPending.get(key)?.failed) document.querySelector('[data-bst-action="retrySave"]')?.focus();
    return;
  }
  if (Date.now() - started < 6000) await navigate('vtt', { historyMode:'replace' });
}

function _bstPanelShell(c, rs, body, admin = false) {
  const id = _esc(c.id), draft = _bstIsDraft(c.id);
  const targets = [
    ['s-summary',admin ? 'Identité et statistiques' : 'Estimations et notes'],
    ['s-atk','Attaques'], ...(admin ? [['s-actions','Actions et sorts']] : []),
    ['s-traits','Capacités'], ['s-dmg','Défenses'], ['s-loot','Butin'],
  ];
  const title = _esc(c.nom?.trim() || 'Nouvelle créature');
  const pinned = STORE.pins.includes(c.id);
  const fromTable = admin && _bstIsTableSource(c.id);
  return `<div class="bst-pn bst-sheet${admin ? ' bst-gm' : ' bst-player-sheet'}${draft ? ' is-new' : ''}" style="--rc:${rs.color}">
    <div class="bst-sheet-bar">
      ${fromTable ? `<button type="button" class="bst-control bst-table-return" data-bst-action="returnToTable" title="Revenir à la table · ${_esc(_bstTableSource.label)}" aria-label="Revenir à la table">${icon('back')}Table</button>` : ''}
      <button type="button" class="bst-control bst-back" data-bst-action="close" title="Retour au catalogue (Échap)" aria-label="Retour au catalogue">${icon(fromTable ? 'book' : 'back')}<span>Catalogue</span></button>
      ${draft ? `<strong data-bst-title>${title}</strong>` :
        `<div class="bst-step"><button type="button" class="bst-tiny" data-bst-action="step" data-step="-1" aria-label="Créature précédente" title="Créature précédente">${icon('next')}</button>
        <button type="button" class="bst-tiny" data-bst-action="step" data-step="1" aria-label="Créature suivante" title="Créature suivante">${icon('next')}</button></div>
        <strong data-bst-title>${title}</strong>
        <button type="button" class="bst-tiny bst-star" data-bst-action="pin" data-id="${id}" aria-pressed="${pinned}" title="Favori" aria-label="Favori">${icon('star')}</button>`}
      <label class="bst-jump" title="Aller à une rubrique de la fiche">
        ${icon('list')}<span>Aller à…</span>
        <select data-bst-action="jump" data-bst-on="change" aria-label="Aller à une rubrique de la fiche">
          <option value="" disabled selected>Aller à…</option>
          ${targets.map(([key,label]) => `<option value="${key}">${label}</option>`).join('')}
        </select>
      </label>
      <div class="bst-sheet-actions">
        ${draft ? `<span class="bst-private">${icon('hide')} Masquée à la création</span>` : admin ? `
          <span data-bst-save-state role="status"></span>
          <button type="button" class="bst-control bst-publication" data-bst-action="toggleHidden" data-id="${id}" aria-pressed="${!c.hidden}" title="${c.hidden ? 'Montrer aux joueurs' : 'Masquer aux joueurs'}">
            ${icon(c.hidden ? 'hide':'show')} <span>${c.hidden ? 'Masquée':'Visible'}</span></button>
          <button type="button" data-bst-action="duplicateBeast" data-id="${id}" class="bst-tiny" title="Dupliquer" aria-label="Dupliquer la créature">${icon('copy')}</button>
          <button type="button" data-bst-action="deleteBeast" data-id="${id}" class="bst-tiny bst-danger" title="Supprimer" aria-label="Supprimer la créature">${icon('bin')}</button>
          <button type="button" class="bst-tiny bst-sheet-more" data-bst-action="sheetMore" aria-controls="bst-ctx" aria-expanded="false" aria-label="Options de la créature">${icon('more')}</button>` :
          `<span data-bst-save-state role="status" hidden></span><span class="bst-private">${_isViewingPlayer() ? 'Carnet de ' + _esc(STORE.playersList.find(p => p.uid === STORE.viewAsUid)?.pseudo || 'joueur') : 'Mon carnet'}</span>`}
      </div>
    </div>
    <div class="bst-pn-b">
      <div class="bst-content" id="bst-active-page">${body}</div>
    </div>
    ${draft ? `<footer class="bst-new-foot">
      <button type="button" class="bst-tiny bst-danger" data-bst-action="discardDraft" title="Abandonner le brouillon" aria-label="Abandonner le brouillon">${icon('bin')}</button>
      <span data-bst-local class="${_bstDraft()?.unavailable ? 'is-local-only' : ''}" role="status">${_bstDraftStatus(_bstDraft())}</span>
      <button type="button" class="bst-control is-primary" data-bst-action="commitDraft">Créer la créature</button>
    </footer>` : ''}
  </div>`;
}

function _bstProgressView(k) {
  const perimeter = 2 * Math.PI * 17.25;
  return `<div class="bst-carnet" style="--kc:${_bstCarnetColor(k.pct)}">
    <span class="cring" aria-hidden="true"><svg width="38" height="38"><circle class="bg" cx="19" cy="19" r="17.25"/>
      <circle class="fg" cx="19" cy="19" r="17.25" stroke-dasharray="${perimeter}" stroke-dashoffset="${perimeter * (1 - k.pct / 100)}"/></svg><b>${k.pct}</b></span>
    <span class="txt"><b>${k.filled} / ${fmtPlural(k.total, 'observation')}</b><small>${fmtPlural(k.confirmed, 'certitude')} · ${k.pct} % du carnet</small></span>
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
  const observations = carnetAttackRows(c);
  const traits = carnetFieldRows(c,'traits');
  const butins = carnetFieldRows(c,'butins');
  const hasOr = String(c.or || '').trim().length > 0;
  const STAT = [['pv', 'PV', 'pvActuel'], ['pm', 'PM', 'pmActuel'], ['ca', 'CA', 'caEstimee'], ['vt', 'Vit.', 'vitEstimee'], ['xp', 'XP', 'xpEstimee']];
  const statDefs = STAT.filter(([, , key]) => _bstStatDefined(c, key));   // seules les stats réellement renseignées par le MJ
  const statFilled = statDefs.filter(([, , key]) => _bstGetSlot(cid, key, 'stat')).length;
  const dmgTypes = STORE.damageTypes || [];   // pastilles de types pour deviner les relations

  // Carte d'attaque « observée » : même look que la carte MJ (ligne résolue),
  // mais chaque valeur est une estimation du joueur (slot du carnet, clés inchangées).
  const obsRow = ({ label, keys:ks }) => {
    const done = ks.every(kk => _bstGetSlot(cid, kk, 'ded'));
    return `<div class="bst-jatk${done ? ' done' : ''}">
      <div class="bst-jatk-h"><span class="ix">${label}</span>${_bstSlot(cid, ks[0], 'ded', { wide: true, strong: true, ph: 'Nom observé', hole: 'nom inconnu', noCert: true })}</div>
      <div class="bst-jatk-fields">
        <label class="bst-jf"><em>Toucher</em>${_bstSlot(cid, ks[1], 'ded', { wide: true, ph: '+5', noCert: true })}</label>
        <label class="bst-jf"><em>Dégâts</em>${_bstSlot(cid, ks[2], 'ded', { wide: true, ph: '2d6', noCert: true })}</label>
        <label class="bst-jf"><em>Portée</em>${_bstSlot(cid, ks[3], 'ded', { wide: true, ph: 'contact', noCert: true })}</label>
      </div>
      <div class="bst-jatk-eff"><em>Effet observé</em>${_bstSlot(cid, ks[4], 'ded', { wide: true, multiline:true, ph: 'ce que ça fait…', hole: 'rien noté', noCert: true })}
        ${_bstRowCertBtn(cid, ks, 'ded')}</div>
    </div>`;
  };

  const identity = `<div class="bst-pn-id">
    <div class="bst-pn-rangrow">${_esc(rs.label)}${c.niveau ? ` · Niveau ${_esc(c.niveau)}` : ''}</div>
    <h2 class="bst-pn-nm">${_esc(c.nom || 'Créature')}</h2>
    <span class="bst-pn-mt">${_esc([c.type, c.environnement].filter(Boolean).join(' · ') || 'Sans classification')}</span>
  </div>`;
  const track = STORE.tracker[cid] || {};
  const overview = () => `<div class="bst-log-grid bst-notebook">
    <div class="bst-notebook-art">${_bstArtwork(c)}
      ${_bstProgressView(k)}
    </div>
    <div class="bst-log-about">${identity}
      ${c.description ? `<p class="bst-flavour">${_esc(c.description)}</p>` : ''}
      ${statDefs.length ? `<section class="bst-sc" id="s-stats">
      <div class="bst-sc-h"><b>Estimations</b><em data-bst-estimates>${statFilled} / ${statDefs.length}</em></div>
      <div class="bst-hint">Ces valeurs apparaissent sur la table. Clique sur « ? » pour confirmer une valeur.</div>
      <div class="bst-stats5">${statDefs.map(([cls, lbl, key]) => {
        const v = _bstGetSlot(cid, key, 'stat');
        return `<div class="bst-st ${cls}${v ? '' : ' void'}"><small>${lbl}</small>${_bstSlot(cid, key, 'stat', { wide: true, strong: true, ph: '—', label:lbl + ' estimés' })}</div>`;
      }).join('')}</div>
    </section>` : ''}
      <label class="bst-log-notes"><b>Notes de terrain</b>
        <textarea rows="4" placeholder="Où l’as-tu croisée ? Que faut-il retenir ?" data-bst-action="saveNotes" data-bst-on="change" data-id="${_esc(cid)}" ${!_bstTrackerLoaded ? 'disabled' : ''}>${_esc(track.notes || '')}</textarea>
      </label>
      <div class="bst-log-foot"><span>${_isViewingPlayer() ? 'Carnet du joueur sélectionné' : 'Visible par toi et le MJ'}</span>
        <button type="button" class="bst-freset" data-bst-action="clearCarnet" data-id="${_esc(cid)}">Effacer les observations</button></div>
      <details class="bst-findings">
        <summary>Récapitulatif des observations</summary>
        <div></div>
      </details>
    </div>
  </div>`;
  const attacks = () => `
    <section class="bst-sc" id="s-atk"><div class="bst-sc-h"><b>Attaques observées</b><em>${observations.length} en combat</em></div>
      <div class="bst-hint">Décris les actions que tu as vues. Tu peux confirmer chaque ligne séparément.</div>
      ${observations.map(obsRow).join('')}
      ${!observations.length ? `<div class="bst-blind">Aucune attaque à renseigner.</div>` : ''}
    </section>`;
  const abilities = () => `
    <section class="bst-sc" id="s-traits"><div class="bst-sc-h"><b>Capacités observées</b><em>${traits.length + ' à identifier'}</em></div>
      ${traits.length ? traits.map((ks, i) => { const done = ks.every(kk => _bstGetSlot(cid, kk, 'ded')); return `<div class="bst-jrow${done ? ' done' : ''}"><div class="bst-jrow-t"><span class="ix">Trait ${i + 1}</span>${_bstSlot(cid, ks[0], 'ded', { wide: true, strong: true, ph: 'Nom du trait', hole: 'non identifié', noCert: true })}${_bstRowCertBtn(cid, ks, 'ded')}</div><div class="bst-jrow-e"><em>Ce que ça fait</em>${_bstSlot(cid, ks[1], 'ded', { wide: true, multiline:true, ph: 'description…', hole: 'rien noté', noCert: true })}</div></div>`; }).join('') : `<div class="bst-blind">Aucun trait particulier remarqué.</div>`}
    </section>`;
  const spoils = () => `
    <section class="bst-sc" id="s-loot"><div class="bst-sc-h"><b>Butin supposé</b><em>${butins.length}${hasOr ? ' + or' : ''} à deviner</em></div>
      ${(butins.length || hasOr)
        ? `<div class="bst-jlhead"><span>Objet supposé</span><span>Quantité</span></div>
           <div class="bst-jloot">
             ${butins.map((ks, i) => { const done = _bstGetSlot(cid, ks[0], 'ded'); return `<div class="bst-jlrow${done ? ' done' : ''}"><span class="ix">${i + 1}</span>${_bstSlot(cid, ks[0], 'ded', { wide: true, strong: true, ph: 'Objet supposé', hole: 'inconnu', noCert: true })}${_bstSlot(cid, ks[1], 'ded', { ph: '1', noCert: true })}${_bstRowCertBtn(cid, ks, 'ded')}</div>`; }).join('')}
             ${hasOr ? `<div class="bst-jlrow or${_bstGetSlot(cid, 'but_nom_or', 'ded') ? ' done' : ''}"><span class="ix" style="color:var(--amber-tx)">Or</span>${_bstSlot(cid, 'but_nom_or', 'ded', { wide: true, strong: true, ph: 'Bourse, gemmes…', hole: 'inconnu', noCert: true })}${_bstSlot(cid, 'but_qte_or', 'ded', { ph: '~20', noCert: true })}${_bstRowCertBtn(cid, ['but_nom_or', 'but_qte_or'], 'ded')}</div>` : ''}
           </div>`
        : `<div class="bst-blind">Elle ne porte rien qui vaille la peine.</div>`}
    </section>`;
  const defenses = () => `
    <section class="bst-sc" id="s-dmg"><div class="bst-sc-h"><b>Défenses observées</b><em>Estimations personnelles</em></div>
      <div class="bst-defense-grid">
        <section>
          <h3>Types de dégâts</h3>
          <p>Indique ce que tu as observé. « Inconnu » efface une estimation.</p>
          ${damageRows(cid,_bstRelGuess(cid),dmgTypes,true,_bstTrackerLoaded)}
        </section>
        <section>
          <h3>Particularités</h3>
          <p>Note ses réactions aux attaques et aux états.</p>
          ${_bstSlot(cid, 'dmg_particularites', 'ded', { wide:true, multiline:true, ph:'Ex. Insensible à la peur, difficile à toucher au contact…', noCert:true })}
        </section>
      </div>
    </section>`;
  return _bstPanelShell(c, rs, `${overview()}
    <div class="bst-pagesheet">
      <div class="bst-stack">${attacks()}${abilities()}</div>
      <div class="bst-stack">${defenses()}${spoils()}</div>
    </div>`);
}

// Ajouter, dupliquer ou essayer un modèle ne modifie pas encore la fiche.
// Seule la nouvelle ligne est isolée : les autres suivent le direct pendant la saisie.
function _bstNewRow(cid, kind, value) {
  if (!_isAdminView() || cid !== STORE.activeId || !_bstCreature(cid)) return;
  const attack = kind === 'arme';
  if (attack) delete value.referenceSort;
  const field = attack ? 'armesNaturelles' : 'traits';
  _bstOpenEditor({ cid,kind,id:attack ? value.id : null,ti:0,
    addition:{ field, value, initial:jsonClone(value) },
  },true);
}

function _bstEditorCreature(id) {
  const c = _bstCreature(id);
  const local = _bstDrawer?.addition;
  if (!c || !local || _bstDrawer.cid !== id) return c;
  return { ...c, [local.field]:[local.value] };
}

function _bstSaveEditedRow(id, patch) {
  if (!_isAdminView() || id !== STORE.activeId) return;
  // Les contrôles modifient déjà la ligne locale par référence.
  if (!_bstDrawer?.addition) _bstQueueSave(id,patch);
}

function _bstFocusDice() {
  const input = document.querySelector('.bst-pn-drawer [data-f="degats"]');
  input?.focus();
  input?.select();
}

function _bstCommitRow() {
  const c = _bstCreature(STORE.activeId);
  const local = _bstDrawer?.addition;
  if (!c || !local || !_isAdminView() || _bstDrawer.cid !== c.id) return;
  const { field,value } = local;
  if (field === 'armesNaturelles' && !_bstDiceValid(value)) { _bstFocusDice(); return; }
  value.nom = (value.nom || '').trim();
  if (!value.nom) {
    const input = document.querySelector('.bst-pn-drawer .bst-ae-name');
    if (input) {
      input.setCustomValidity('Indique un nom avant d’ajouter la ligne.');
      input.reportValidity();
      input.addEventListener('input', () => input.setCustomValidity(''), { once:true });
    }
    return;
  }
  if (field === 'traits') value.carnetId = _bstUuid();
  _bstQueueSave(c.id,{ [field]:[...(c[field] || []), value] });
  _bstExitEditor();
}

async function _bstLeaveRow(leave) {
  const drawer = _bstDrawer, local = drawer?.addition, visit = _bstVisit;
  if (drawer?.invalidDice != null || (local && !_bstSame(local.value,local.initial))) {
    const message = local ? 'La nouvelle ligne n’a pas encore été ajoutée à la créature.'
      : 'La formule est incomplète. Seule la dernière valeur valide sera conservée.';
    const ok = await confirmModal(message, {
      title:'Abandonner la saisie ?', confirmLabel:'Abandonner', cancelLabel:'Continuer',
    });
    if (!ok || drawer !== _bstDrawer || visit !== _bstVisit || !_isAdminView()) return;
  }
  return leave();
}

// Le contenu du reste de la fiche (recherche, défenses, modèles) reste en place.
function _bstRefreshRows(c, field) {
  if (!c || c.id !== STORE.activeId) return;
  const list = document.querySelector(`[data-bst-list="${field}"]`);
  if (!list) return;
  list.innerHTML = _bstAbilities(c,field);
  _bstUpdateGuide(c);
}

function _bstRefreshEditor() {
  const box = document.querySelector('[data-bst-editor]');
  if (!box || !_bstDrawer) return;
  const c = _bstEditorCreature(_bstDrawer.cid);
  if (!c) return;
  const body = box.querySelector('.bst-editor-grid');
  const sim = body?.querySelector('details[open]');
  if (body) body.outerHTML = _bstRenderDrawerBody(c);
  if (sim) box.querySelector('details')?.setAttribute('open','');
}

function _bstRevealEditor(editor, anchorY) {
  const scroll = editor.closest('.bst-pn-b');
  const bounds = scroll.getBoundingClientRect();
  const box = editor.getBoundingClientRect();
  const visible = Math.min(box.height + 8,380,bounds.height - 16);
  const target = Math.max(bounds.top + 6, Math.min(anchorY ?? box.top,bounds.bottom - visible));
  _bstSetPanelScroll(scroll.scrollTop + box.top - target);
}

function _bstOpenEditor(item, focusName = false) {
  return _bstLeaveRow(() => {
    const c = _bstCreature(item.cid);
    if (!c || item.cid !== STORE.activeId || !_isAdminView()) return;
    const field = item.kind === 'arme' ? 'armesNaturelles' : 'traits';
    const list = document.querySelector(`[data-bst-list="${field}"]`);
    if (!list) return;
    const prev = _bstDrawer;
    const scroll = list.closest('.bst-pn-b');
    const before = scroll.scrollTop;
    const row = !item.addition && [...list.querySelectorAll('button.bst-eln')].find(el =>
      item.kind === 'arme' ? el.dataset.aid === item.id : Number(el.dataset.ti) === item.ti);
    if (!item.addition && !row) return;
    const prevY = row ? row.getBoundingClientRect().top : null;
    _bstRiderMenuAid = null;
    _bstDrawer = { ...item, field, scroll:before };
    if (prev && prev.field !== field) _bstRefreshRows(c,prev.field);
    for (const box of list.parentElement.querySelectorAll('.bst-sources details[open]')) box.open = false;
    _bstRefreshRows(c,field);
    const editor = list.querySelector('[data-bst-editor]');
    if (!editor) { _bstDrawer = null; return; }
    // La fermeture d’une autre ligne peut retirer plusieurs centaines de pixels
    // au-dessus. Recalculer le retour à partir de la ligne qui vient d’être cliquée.
    if (prevY != null) _bstDrawer.scroll = scroll.scrollTop + editor.getBoundingClientRect().top - prevY;
    _bstRevealEditor(editor,prevY);
    const input = editor.querySelector('.bst-ae-name');
    if (focusName) {
      input?.focus({ preventScroll:true });
      input?.select();
    } else editor.focus({ preventScroll:true });
    _bstShowSaveState();
  });
}

function _bstExitEditor() {
  const drawer = _bstDrawer;
  if (!drawer) return;
  _bstDrawer = _bstRiderMenuAid = null;
  _bstRefreshRows(_bstCreature(drawer.cid),drawer.field);
  _bstSetPanelScroll(drawer.scroll);
  _bstShowSaveState();
}

function _bstDuplicateTrait(cid,ti) {
  const c = _bstCreature(cid);
  const trait = c?.traits?.[ti];
  if (!trait || !_isAdminView()) return;
  const copy = { ...jsonClone(trait), nom:`${trait.nom || 'Capacité'} (copie)` };
  _bstNewRow(cid,'trait',copy);
}

async function _bstRemoveFromEditor(el) {
  const drawer = _bstDrawer;
  if (!drawer || drawer.addition || !_isAdminView() || drawer.cid !== el.dataset.id) return;
  const attack = drawer.kind === 'arme';
  const visit = _bstVisit, col = _bstCol();
  const field = attack ? 'armesNaturelles' : 'traits';
  const rows = _bstCreature(drawer.cid)?.[field] || [];
  const idx = attack ? rows.findIndex(a => a.id === drawer.id) : drawer.ti;
  if (!rows[idx]) return;
  if (!await confirmModal('Cette modification concerne uniquement la créature ouverte.',{
    title:attack ? 'Supprimer cette attaque ?' : 'Supprimer cette capacité ?', confirmLabel:'Supprimer',
  })) return;
  if (drawer !== _bstDrawer || visit !== _bstVisit || col !== _bstCol() || !_isAdminView()) return;
  const current = _bstCreature(drawer.cid);
  if (!_bstSame(current?.[field],rows)) return showNotif('Cette liste a changé. Vérifie la ligne avant de la retirer.','warning');
  _bstDrawer = _bstRiderMenuAid = null;
  _bstRemoveRow(current,field,idx,attack ? 'Attaque retirée.' : 'Capacité retirée.');
  _bstSetPanelScroll(drawer.scroll || 0);
}

function _bstRenderDrawerBody(c) {
  if (_bstDrawer.kind === 'arme') {
    const i = (c.armesNaturelles || []).findIndex(a => a.id === _bstDrawer.id);
    if (i < 0) return '';
    const a = c.armesNaturelles[i];
    return `<div class="bst-editor-grid"><div id="bst-p-armes-${_esc(c.id)}" class="bst-drawer-one">${_bstRenderArmeRow(a,c)}</div>${_bstLab(c,a)}</div>`;
  }
  const ti = _bstDrawer.ti, t = (c.traits || [])[ti];
  if (!t) return '';
  return `<div class="bst-editor-grid"><div id="bst-p-traits-${_esc(c.id)}" class="bst-drawer-one">${_bstTraitCard(c,t,ti,_bstTxtOf())}</div><aside class="bst-lab" data-bst-trait-preview>${_bstTraitPreview(t)}</aside></div>`;
}

// Éditeur d'attaque/capacité déplié EN LIGNE dans l'Aperçu (plus de tiroir plein
// écran). Le conteneur garde la classe .bst-pn-drawer pour réutiliser tout le CSS
// et les sélecteurs JS existants ; seul l'emplacement change.
function _bstInlineEditorBlock(c) {
  const d = _bstDrawer;
  if (!d || d.cid !== c.id) return '';
  const body = _bstRenderDrawerBody(_bstEditorCreature(c.id));
  if (!body) return '';
  const attack = d.kind === 'arme';
  const params = `data-id="${_esc(c.id)}" ${attack ? `data-aid="${_esc(d.id)}"` : `data-ti="${d.ti}"`}`;
  const foot = d.addition
    ? `<button type="button" class="bst-control" data-bst-action="cancelRow">Annuler</button>
       <button type="button" class="bst-control is-primary bst-done" data-bst-action="commitRow">${icon('plus')} Ajouter</button>`
    : `<button type="button" class="bst-tiny bst-danger" data-bst-action="removeFromEditor" ${params} title="Supprimer" aria-label="Supprimer">${icon('bin')}</button>
       <button type="button" class="bst-control" data-bst-action="${attack ? 'dupArme' : 'dupTrait'}" ${params}>${icon('copy')} Dupliquer</button>
       <button type="button" class="bst-control is-primary bst-done" data-bst-action="drawerBack">${icon('check')} Terminé</button>`;
  return `<div class="bst-pn-drawer bst-inline-editor" data-bst-editor tabindex="-1" role="group" aria-label="${attack ? 'Attaque' : 'Capacité'}">
    <div class="bst-editor-head"><strong>${attack ? (d.addition ? 'Nouvelle attaque' : 'Attaque') : (d.addition ? 'Nouvelle capacité' : 'Capacité')}</strong>${foot}</div>
    ${body}
  </div>`;
}

function _bstDefenseLines(c) {
  const text = _bstTxtOf();
  const defenses = DAMAGE_RELATIONS.filter(r => c[r.key]?.length).map(r =>
    `<div class="bst-combat-line"><b style="--pc:${r.color}">${_esc(r.label)}</b><span>${_esc(c[r.key].map(key => text.tl(key)).join(', '))}</span></div>`);
  for (const f of FORMS) {
    const rule = _bstFormOf(c, f.k);
    const values = [rule.toucher && HIT_REL.find(r => r.v === rule.toucher)?.lbl,
      rule.degats && DMG_REL.find(r => r.v === rule.degats)?.lbl].filter(Boolean);
    if (values.length) defenses.push(`<div class="bst-combat-line"><b>${_esc(f.lbl)}</b><span>${_esc(values.join(' · '))}</span></div>`);
  }
  const states = new Map();
  for (const e of c.resistEtats || []) {
    if (!e.k) continue;
    if (!states.has(e.k)) states.set(e.k, new Set());
    states.get(e.k).add(STORE.conditions?.find(x => x.id === e.t)?.label || e.label || e.t);
  }
  for (const [kind, names] of states) {
    const relation = ETAT_REL.find(r => r.v === kind);
    defenses.push(`<div class="bst-combat-line"><b>${_esc(relation?.short || kind)}</b><span>${_esc([...names].join(', '))}</span></div>`);
  }
  return defenses.join('');
}

// L’aperçu enregistre au changement, sans remplacer le contenu de la fiche.
// Le clic qui valide une cellule peut ainsi ouvrir la suivante immédiatement.
function _bstSummaryEdit(el) {
  const { id, field, before } = el.dataset;
  if (!_isAdminView() || id !== STORE.activeId || !el.isConnected) return;
  const c = _bstCreature(id);
  if (!c) return;
  const value = summaryValue(field,el.value,BESTIARY_RANKS);
  if (value === undefined || el.validity.badInput) {
    el.value = before ?? c[field] ?? '';
    showNotif(field === 'nom' ? 'Le nom ne peut pas être vide.' : 'Valeur invalide. La valeur précédente est conservée.','warning');
    return;
  }
  el.value = value ?? '';
  el.dataset.before = el.value;
  if (value === c[field]) return;
  if (CR_STATS.some(([key]) => field === key)) {
    _bstUpdateCarac(id,field,el.value);
    const lines = el.closest('.bst-overview').querySelectorAll('[data-bst-action="openArme"] .bst-eln-line');
    for (const line of lines) {
      const row = c.armesNaturelles?.find(a => a.id === line.closest('button').dataset.aid);
      if (row) line.innerHTML = _bstArmeLine(c,row);
    }
    if (_bstDrawer?.kind === 'arme') {
      // Ne pas remplacer le prochain champ entre le blur de la stat et son clic.
      const current = _bstEditorCreature(id);
      const stat = _BST_STAT_OPTIONS.find(s => s.key === field);
      for (const select of document.querySelectorAll('.bst-builder :is([data-f="toucherStat"],[data-f="degatsStat"])')) {
        const option = [...select.options].find(o => o.value === field);
        if (option && stat) option.textContent = `${stat.label} (${_bstSgn(_bstMod(current,field))})`;
      }
      _bstRefreshSimulation(current,current.armesNaturelles.find(a => a.id === _bstDrawer.id));
    }
    return;
  }
  _bstUpdate(id,field,value);
  if (field === 'pvMax' && _bstDrawer?.kind === 'trait') {
    const current = _bstEditorCreature(id);
    const q = current.traits?.[_bstDrawer.ti]?.quand;
    const hint = document.querySelector('.bst-tr-card .bst-ae-s .bst-ae-mut');
    if (hint && q?.k === 'pv') hint.textContent = _bstPvThTxt(current,q);
  }
  if (field === 'rang') el.closest('.bst-sheet').style.setProperty('--rc',_rankStyle(value).color);
}

function _bstSuggestions(field) {
  return [...new Set(STORE.creatures.map(b => b[field]).filter(Boolean))]
    .sort((a,b) => String(a).localeCompare(String(b), 'fr'))
    .map(v => `<option value="${_esc(v)}"></option>`).join('');
}

function _bstAbilities(c, field) {
  const rows = Array.isArray(c[field]) ? c[field] : [];
  const adding = _bstDrawer?.cid === c.id && _bstDrawer.addition?.field === field;
  if (field === 'armesNaturelles') {
    const old = legacyAttacks(c);
    if (old.length) return _bstOldAttacks(c,old);
    return rows.map(a => _bstArmeLineRow(c,a)).join('')
      + (adding ? _bstInlineEditorBlock(c) : !rows.length ? '<p class="bst-empty-row">Aucune attaque.</p>' : '')
      + (_bstSpellReference(rows) || '');
  }
  if (field === 'actions') return rows.map((a,i) => _bstActionRow(a,i)).join('') || '<p class="bst-empty-row">Aucune action spéciale ni sort.</p>';
  return rows.map((t,i) => _bstTraitLineRow(c,t,i)).join('')
    + (adding ? _bstInlineEditorBlock(c) : !rows.length ? '<p class="bst-empty-row">Aucune capacité particulière.</p>' : '');
}

function _bstAbilitySection(c, field, anchor, symbol, title, action, label, library, presets = '') {
  const legacy = field === 'armesNaturelles' && legacyAttacks(c).length;
  return `<section id="${anchor}" class="bst-sheet-block bst-ability">
    <div class="bst-block-title">
      <h3>${icon(symbol)}${title}</h3>
      ${legacy ? '' : `<button type="button" class="bst-control" data-bst-action="${action}" data-id="${_esc(c.id)}" data-i="-1" aria-label="${label}">${icon('plus')} Ajouter</button>`}
    </div>
    <div class="bst-ability-list" data-bst-list="${field}">${_bstAbilities(c,field)}</div>
    ${legacy ? '' : `<div class="bst-sources">${presets}${_bstLibrary(c,library)}</div>`}
  </section>`;
}

function _bstOverview(c, model) {
  const id = _esc(c.id);
  const fitText = globalThis.CSS?.supports?.('field-sizing:content') ? 'data-no-auto-grow' : '';
  const inline = (field,label) => `class="bst-inline" aria-label="${label}" data-bst-action="quickEdit" data-bst-on="change" data-id="${id}" data-field="${field}"`;
  const number = (field,label,value=c[field]) => `<input type="number" step="1" ${field === 'initiative' ? '' : 'min="0"'} ${inline(field,label)} value="${_esc(value ?? '')}" placeholder="—">`;
  const stat = (label,field,cls) => `<label class="${cls}"><span>${label}</span>${number(field,label)}</label>`;
  const dimension = (field,label) => `<select ${inline(field,label)}>${[1,2,3,4,5].map(n =>
    `<option${Number(c[field] || c.tokenSize || 1) === n ? ' selected' : ''}>${n}</option>`).join('')}</select>`;
  const attacks = `<details class="bst-presets">
    <summary>${icon('book')} Modèles d’attaque ${icon('next')}</summary>
    <div>${ARMES_TPL.map(({lbl,a},i) => `<button type="button" data-bst-action="tplArme" data-id="${id}" data-i="${i}"><strong>${_esc(lbl)}</strong>${icon('plus')}<span>${_esc(a.degats)} · ${_esc(_bstAttackRange(a))}</span></button>`).join('')}</div>
  </details>`;
  const traits = `<details class="bst-presets">
    <summary>${icon('book')} Modèles de capacité ${icon('next')}</summary>
    ${_bstTraitMenuHtml(c, _bstTxtOf())}
  </details>`;
  return `<div class="bst-overview" id="s-summary">
    ${model()}
    <section class="bst-identity" id="s-stats">
      ${_bstArtwork(c,true)}
      <div class="bst-bio">
        <div class="bst-identity-top">
          <h2><textarea ${fitText} rows="1" id="bst-quick-name" ${inline('nom','Nom de la créature')} placeholder="Nouvelle créature">${_esc(c.nom || '')}</textarea></h2>
          <div data-bst-checks>${_bstCheckList(c)}</div>
        </div>
        <div class="bst-id-fields">
          <label><span>Rang</span><select ${inline('rang','Rang')}>${BESTIARY_RANKS.map(r => `<option value="${_esc(r.id)}"${(c.rang || _defaultRankId()) === r.id ? ' selected' : ''}>${_esc(r.label)}</option>`).join('')}</select></label>
          <label><span>Niveau</span>${number('niveau','Niveau')}</label>
          <label><span>Type</span><input ${inline('type','Type')} list="bst-types" value="${_esc(c.type || '')}" placeholder="Ex. Humanoïde"></label>
          <label><span>Environnement</span><input ${inline('environnement','Environnement')} list="bst-habitats" value="${_esc(c.environnement || '')}" placeholder="Habitat ou lieu"></label>
          <div class="bst-token-size"><span>Jeton · cases</span><div>${dimension('tokenW','Largeur du jeton')} × ${dimension('tokenH','Hauteur du jeton')}</div></div>
        </div>
        <datalist id="bst-types">${_bstSuggestions('type')}</datalist><datalist id="bst-habitats">${_bstSuggestions('environnement')}</datalist>
        <textarea ${fitText} rows="2" ${inline('description','Description')} placeholder="Apparence, comportement, histoire…">${_esc(c.description || '')}</textarea>
      </div>
      <div class="bst-values">
        <div class="bst-vitals">
          ${stat('PV','pvMax','pv')}${stat('PM','pmMax','pm')}${stat('CA','ca','ca')}
          ${stat('Vitesse','vitesse','vt')}${stat('Initiative','initiative','in')}${stat('XP','dangerositeXp','xp')}
        </div>
        <div class="bst-attributes">${CR_STATS.map(([key,label]) => {
          const value = creatureScore(c,key), mod = _bstMod(c,key);
          return `<label><span>${label}</span>${number(key,label,value)}<small class="${mod > 0 ? 'pos' : mod < 0 ? 'neg' : 'zero'}" data-bst-mod="${id}-${key}">${value != null ? modStr(mod) : ''}</small></label>`;
        }).join('')}</div>
      </div>
    </section>
    <div class="bst-pagesheet">
      <div class="bst-stack">
        ${_bstAbilitySection(c,'armesNaturelles','s-atk','sword','Attaques','addArme','Ajouter une attaque','weapons',attacks)}
        ${_bstAbilitySection(c,'actions','s-actions','spell','Actions et sorts','addAction','Ajouter une action ou un sort','spells')}
        ${_bstAbilitySection(c,'traits','s-traits','rank','Capacités','addTrait','Ajouter une capacité','traits',traits)}
      </div>
      <div class="bst-stack">
        <section class="bst-sheet-block" id="s-dmg">${renderDefenses(c,STORE.damageTypes || [],STORE.conditions || [])}</section>
        ${_bstLootPanel(c)}
      </div>
    </div>
  </div>`;
}

function _renderPanelAdmin(c, rs) {
  const draft = _bstIsDraft(c.id);
  const model = () => {
    if (!draft || !STORE.creatures.length) return '';
    const from = _bstDraft()?.base;
    const source = STORE.creatures.find(b => b.id === from);
    const combat = _bstDraft()?.combat;
    return `<details class="bst-model">
      <summary>${icon('copy')}<span>${source ? `${combat ? 'Combat' : 'Modèle'} : ${_esc(source.nom)}` : 'Partir d’un modèle'}</span>${icon('next')}</summary>
      <input type="search" aria-label="Rechercher un modèle" placeholder="Nom, type, rang, lieu…" autocomplete="off">
      <label class="bst-copy-mode"><input type="checkbox"${combat ? ' checked' : ''}>
        <span>Combat uniquement<small>Conserve l’identité et les récompenses du brouillon.</small></span></label>
      <div class="bst-model-list"></div>
      ${_bstDraft()?.dirty ? '<button type="button" class="bst-bulklink" data-bst-action="useModel">Repartir d’une fiche vierge</button>' : ''}
    </details>`;
  };
  return _bstPanelShell(c,rs,_bstOverview(c,model),true);
}

export async function deleteBeast(id) {
  if (!_isAdminView()) return;
  const col = _bstCol(), key = _bstPendingKey(id);
  const c = _bstCreature(id);
  if (!c || _bstIsDraft(id)) return;
  if (!await confirmDelete(col, id, `Supprimer "${c.nom || 'cette créature'}" ?`, {
    title: 'Supprimer la créature',
    snapshot: c,
    successMessage: 'Créature supprimée.',
    onRestore: async () => { await _bstHydrate(); _render(); },
  })) return;
  _bstPending.delete(key);
  const sending = _bstSending.get(key);
  if (sending) sending.discarded = true;
  if (key !== _bstPendingKey(id)) return;
  if (STORE.activeId === id) STORE.activeId = null;
  await _bstHydrate();
  _render();
}

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// SUIVI JOUEUR
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
function _bstTrackerUid() {
  return (STATE.isAdmin && STORE.viewAsUid) || STATE.user?.uid;
}

let _bstTrackerTimer = null;

function _saveTracker(id, change, immediate = false) {
  _bstRefreshStatus();
  const uid = _bstTrackerUid();
  if (!uid || _isAdminView()) return;
  // Grouper uniquement les cellules modifiées. Même sur une fiche en cours
  // de saisie, une observation provenant de la table doit rester visible.
  const previous = STORE.trackerWrites.get(uid)?.changes;
  const changes = id ? mergeCarnetChanges(previous,{ [id]:change },null) : previous;
  if (!changes || !Object.keys(changes).length) return;
  const pending = { changes, adventure:getCurrentAdventureId() };
  STORE.trackerWrites.set(uid, pending);
  _bstShowSaveState();
  clearTimeout(_bstTrackerTimer);
  // Une seule écriture pour une ligne renseignée au clavier et sa confirmation.
  _bstTrackerTimer = setTimeout(_bstFlushTracker, 520);
  if (!id || immediate) return _bstFlushTracker();
}

async function _bstFlushTracker() {
  if (_bstTrackerTimer === null) return;
  clearTimeout(_bstTrackerTimer);
  _bstTrackerTimer = null;
  const uid = _bstTrackerUid();
  const pending = STORE.trackerWrites.get(uid);
  if (!pending || _isAdminView() || pending.adventure !== getCurrentAdventureId()) return;
  const data = mergeCarnetChanges({},pending.changes,deleteFieldValue());
  try { await saveDoc('bestiary_tracker',uid,{ data }); }
  catch (error) {
    if (STORE.trackerWrites.get(uid) !== pending) return;
    pending.failed = true;
    if (uid !== _bstTrackerUid() || !document.querySelector('.bst-pn [data-bst-save-state]')) notifySaveError(error);
    else console.warn('[bestiary] carnet', error);
  } finally {
    if (!pending.failed && STORE.trackerWrites.get(uid) === pending) STORE.trackerWrites.delete(uid);
    _bstShowSaveState();
  }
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
  const inset = ledger.querySelector('.bst-colhead')?.offsetHeight || 0;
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
  const record = _bstCreature(STORE.activeId);
  const activeCreature = _bstCanShow(record) ? record : null;

  const ledger = main?.querySelector('.bst-ledger');
  const wasSolo = main?.classList.contains('solo');
  if (wasSolo && activeCreature) _bstCatalogScroll = ledger?.scrollTop || 0;
  main?.classList.toggle('solo', !activeCreature);
  main?.classList.toggle('creating', _bstIsDraft(activeCreature?.id));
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
}

export function openBestiaryEntry(id) {
  _bstOpen(id);
}

function _bstOpen(id, { syncRoute = true, replace = false, section = '' } = {}) {
  if (_bstDragBlockClick || !STORE.creatures.some(c => c.id === id && _bstCanShow(c))) return;
  _bstDrawer = null;   // ne pas reprendre l’édition de la fiche précédente
  STORE.activeId = STORE.activeId === id ? null : id;
  STORE.section = section;
  if (syncRoute) _bstSyncRoute({ replace });
  _syncActivePanel();
}
function _bstClose({ syncRoute = true, replace = false } = {}) {
  _bstDrawer = null;
  STORE.activeId = null;
  STORE.section = '';
  if (syncRoute) _bstSyncRoute({ replace });
  _syncActivePanel();
}

async function _loadBestiaryRankUsage() {
  const meta = await getDocData('bestiary_meta', 'list');
  const ids = new Set(['main', ...(meta?.list || []).map(entry => entry.id).filter(Boolean)]);
  const lists = await Promise.all([...ids].map(async id => {
    const col = id === 'main' ? 'bestiary' : `bestiary_${id}`;
    const items = await loadCollection(col);
    return items.map(({id,rang,nom,type,environnement,niveau,imageUrl}) =>
      ({id,col,rang,nom,type,environnement,niveau,imageUrl}));
  }));
  return lists.flat();
}

async function _reassignBestiaryRanks(usage, changes) {
  const affected = usage
    .map(entry => ({ entry, to: catalogReplacementFor(entry.effectiveId, changes) }))
    .filter(change => change.to);
  const updates = affected.map(({ entry, to }) => ({ col: entry.col, id: entry.id, data: { rang: to } }));
  for (let index = 0; index < updates.length; index += 450) await batchUpdateInCol(updates.slice(index, index + 450));
  affected.forEach(({ entry, to }) => {
    entry.rang = to;
    entry.effectiveId = to;
  });
  STORE.filterRang = catalogReplacementFor(STORE.filterRang, changes) || STORE.filterRang;
  const localRanks = new Map(affected
    .filter(({ entry }) => entry.col === STORE.currentCol)
    .map(({ entry, to }) => [entry.id, to]));
  STORE.creatures.forEach(creature => { if (localRanks.has(creature.id)) creature.rang = localRanks.get(creature.id); });
}

export async function openBestiaryRanksAdmin() {
  if (!STATE.isAdmin) return;
  const adventure = getCurrentAdventureId();
  let usage;
  try {
    const live = STATE.currentPage === 'bestiaire' && STORE.ranksReady;
    const [doc, rows] = await Promise.all([
      live ? null : getDocData('bestiary_meta', 'ranks'), _loadBestiaryRankUsage(),
    ]);
    if (adventure !== getCurrentAdventureId() || !STATE.isAdmin) return;
    if (!live) _setBestiaryRanks(doc?.ranks);
    usage = rows;
  } catch (error) {
    console.warn('[bestiary] lecture des rangs',error);
    showNotif('Impossible de compter les créatures des différents bestiaires. Réessaie dans un instant.', 'error');
    return;
  }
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
    // La fenêtre demande un recomptage après chaque sauvegarde. Réutiliser
    // le relevé de l’ouverture, mis à jour lors de chaque réaffectation.
    count: (ranks, defaultId) => {
      const counts = Object.fromEntries(ranks.map(r => [r.id,0]));
      for (const entry of usage) {
        entry.effectiveId = Object.hasOwn(counts,entry.rang) ? entry.rang : defaultId;
        if (entry.effectiveId) counts[entry.effectiveId]++;
      }
      return counts;
    },
    setColor: (rank, color) => { rank.glow = `${color}2e`; rank.border = `${color}66`; rank.bg = `${color}1a`; },
    save: ranks => {
      if (adventure !== getCurrentAdventureId() || !STATE.isAdmin) throw new Error('L’aventure a changé.');
      return _saveBestiaryRanks(ranks);
    },
    reassign: changes => _reassignBestiaryRanks(usage, changes),
    sample: () => {
      const creature = usage.find(c => c.col === STORE.currentCol && c.imageUrl) || usage[0] || {};
      return {
        title: creature.nom || 'Chef gobelin',
        subtitle: [creature.type, creature.environnement].filter(Boolean).join(' · ') || 'Humanoïde · Forêt',
        meta: creature.niveau ? `Niv. ${creature.niveau}` : '',
        image: creature.imageUrl || '',
      };
    },
    afterSave: () => { if (STATE.currentPage === 'bestiaire' && document.getElementById('bst-root')) _bstInvalidate(); },
    onError: notifySaveError,
  });
}

function _bstFilterDrawer(open) {
  const main = document.querySelector('.bst-main');
  if (!main) return;
  const on = main.classList.toggle('filters-open', open ?? !main.classList.contains('filters-open'));
  main.querySelector('.bst-mobile-filter').setAttribute('aria-expanded', String(on));
}

function _bstPin(el) {
  const id = el.dataset.id;
  const checked = !STORE.pins.includes(id);
  STORE.pins = checked ? [...STORE.pins, id] : STORE.pins.filter(value => value !== id);
  lsJson.set(_bstPinsKey(), STORE.pins);
  _bstRefreshStatus();
  document.querySelector('.bst-sheet .bst-star')?.setAttribute('aria-pressed',String(STORE.pins.includes(STORE.activeId)));
  _bstReplaceCard(id);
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
  const filtered = sortCreatures(STORE.creatures.filter(c => _beastMatchesFilters(c)), STORE.order);
  const hasFilters = _bstFiltersActive();
  const canReorder = _canReorderBestiary();
  grid.classList.toggle('bst-sortable', canReorder);
  grid.innerHTML = _bstGridHtml(filtered, canReorder, admin);
  const bulkBar = root.querySelector('.bst-bulkbar');
  if (bulkBar) bulkBar.outerHTML = _bstBulkBarHtml(filtered);
  const publish = root.querySelector('.bst-publish');
  if (publish) publish.outerHTML = _bstExportMenu(filtered);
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
  if (_isAdminView()) return;
  const uid = (STATE.isAdmin && STORE.viewAsUid) || STATE.user?.uid;
  if (!uid) return;
  watchPageDoc('bst-tracker', 'bestiary_tracker', uid, 'bestiaire', doc => {
    if (request !== _bstTrackerRequest) return;
    const initial = !_bstTrackerLoaded;
    const pending = STORE.trackerWrites?.get(uid);
    const next = pending ? mergeCarnetChanges(doc?.data,pending.changes) : doc?.data || {};
    if (!initial && _bstSame(next,STORE.tracker)) return;
    STORE.tracker = next;
    _bstTrackerLoaded = true;
    _bstInvalidate();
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
  STORE.section = '';
  STORE.filterPrep = '';
  STORE.filterPlace = STORE.filterType = STORE.filterRang = STORE.searchVal = '';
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
  STORE.filterPlace = '';
  _render();
}
async function _bstDuplicateBeast(id) {
  if (!STATE.isAdmin || !id) return;
  const source = STORE.creatures.find(c => c.id === id);
  if (!source) return;
  return _bstCreateDraft(source);
}

// Switch de bestiaire (admin uniquement)
async function _bstSwitchBestiaire(id) {
  if (!STATE.isAdmin || STORE.bestiaireId === id || !STORE.bestiaireList.some(b => b.id === id)) return;
  const visit = _bstVisit;
  const col = id === 'main' ? 'bestiary' : `bestiary_${id}`;
  const rows = id === 'main' ? await _bstMainData() : getCachedCollection(col);
  if (visit !== _bstVisit || STATE.currentPage !== 'bestiaire' || !STATE.isAdmin) return;
  ++_bstVisit;
  _pendingRouteBeastId = _pendingTargetBeastId = null;
  _bstDrawer = _bstDrawResult = null;
  STORE.section = '';
  _bstBulkMode = false;
  _bstBulkSelected.clear();
  STORE.bestiaireId = id;
  STORE.activeId    = null;
  STORE.searchVal   = '';
  STORE.filterType  = '';
  STORE.filterRang  = '';
  STORE.filterPrep  = '';
  STORE.filterPlace = '';
  _bstSyncRoute({ replace: true });
  _bstMountCollection(col, rows);
  const ledger = document.querySelector('.bst-ledger');
  if (ledger) ledger.scrollTop = 0;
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
  if (!STATE.isAdmin) return;
  const visit = _bstVisit, adventure = getCurrentAdventureId();
  const valid = () => STATE.isAdmin && visit === _bstVisit && adventure === getCurrentAdventureId() && STATE.currentPage === 'bestiaire';
  const label = (await promptModal('Nom du nouveau recueil', { title:'Nouveau recueil', required:true }))?.trim();
  if (!label || !valid()) return;
  if (STORE.bestiaireList.some(b => _norm(b.label) === _norm(label))) {
    showNotif('Un recueil porte déjà ce nom.', 'warning');
    return;
  }
  const id = 'bst_' + Date.now();
  const list = [...STORE.bestiaireList, { id,label }];
  try {
    await saveDoc('bestiary_meta', 'list', { list });
  } catch (error) {
    notifySaveError(error);
    return;
  }
  if (!valid()) return;
  STORE.bestiaireList = list;
  await _bstSwitchBestiaire(id);
}

// Déductions du joueur
function _bstSetDeduction(id, key, val) {
  const entry = STORE.tracker[id] ||= {};
  if (setCarnetDeduction(entry,key,val)) _saveTracker(id,carnetValueChange(entry,key));
}

function _bstCertLabel(filled, certain, row) {
  if (!filled) return 'Renseigne une valeur avant de la confirmer';
  if (row) return certain ? 'Marquer la ligne comme incertaine' : 'Confirmer les valeurs de la ligne';
  return certain ? 'Marquer cette estimation comme incertaine' : 'Confirmer cette estimation';
}

function _bstCertBtn(cid, keys, scope, filled, certain, row) {
  const title = _bstCertLabel(filled,certain,row);
  return `<button type="button" class="bst-cert-toggle" data-bst-action="toggleRowCert" data-id="${_esc(cid)}"
    ${row ? `data-keys="${_esc(keys.join(','))}"` : `data-key="${_esc(keys[0])}"`} data-scope="${scope}"
    aria-pressed="${certain}" title="${title}" aria-label="${title}"${filled ? '' : ' disabled'}>${certain ? '✓' : '?'}</button>`;
}

function _bstRowCertState(cid, keys, scope) {
  const filled = keys.filter(k => _bstHasSlotValue(cid, k, scope));
  return { any: filled.length > 0, allSure: filled.length > 0 && filled.every(k => _bstIsCertain(cid, k, scope)) };
}
function _bstRowCertBtn(cid, keys, scope) {
  const { any, allSure } = _bstRowCertState(cid,keys,scope);
  return _bstCertBtn(cid,keys,scope,any,allSure,true);
}
function _bstToggleRowCertainty(el) {
  if (_isAdminView() || !_bstTrackerLoaded) return;
  const { id, scope, key } = el.dataset;
  const keys = key ? [key] : String(el.dataset.keys || '').split(',').filter(Boolean);
  const filled = keys.filter(k => _bstHasSlotValue(id, k, scope));
  if (!filled.length) return;
  const t = STORE.tracker[id]; if (!t) return;
  if (!t.certainties) t.certainties = {};
  const makeSure = !filled.every(k => _bstIsCertain(id, k, scope));
  const certainties = {};
  for (const k of filled) {
    const ck = _bstCertaintyKey(scope,k);
    if (makeSure) t.certainties[ck] = true;
    else delete t.certainties[ck];
    certainties[ck] = makeSure || null;
  }
  _saveTracker(id,{ certainties });
  _bstRefreshObservations(id);
}

function _bstSetStat(id, key, val) {
  if (!STORE.tracker[id]) STORE.tracker[id] = {};
  const next = parseInt(val) || 0;
  if ((STORE.tracker[id][key] !== next || !next) && STORE.tracker[id].certainties) {
    delete STORE.tracker[id].certainties[_bstCertaintyKey('stat', key)];
  }
  if (next) STORE.tracker[id][key] = next;
  else delete STORE.tracker[id][key];
  _saveTracker(id,carnetValueChange(STORE.tracker[id],key,'stat'));
}

// â”€â”€ Override PAGES.bestiaire + exports â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
PAGES.bestiaire = renderBestiary;

// La fiche ouverte appartient à l'historique de navigation, mais sa restauration
// reste purement locale : les créatures et le tracker déjà abonnés sont réutilisés.
document.addEventListener('app:route-sub-changed', event => {
  if (event.detail?.page !== 'bestiaire' || !document.getElementById('bst-root')) return;
  const {id,book,section} = _bstRoute(event.detail.sub);
  if (book !== STORE.bestiaireId) return;
  if (id && !_bstCanShow(_bstCreature(id))) return;
  event.preventDefault();
  _pendingRouteBeastId = null;
  _bstDrawer = null;
  STORE.activeId = id || null;
  STORE.section = section;
  _syncActivePanel();
});

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// MODAL IMAGE â€” Ã©diteur d'image dÃ©diÃ© de la crÃ©ature (depuis le panneau)
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Même expérience que les portraits de personnages (character-photo.js) :
// choix du fichier → recadrage pan/zoom (shared/image-crop.js) → base64.
async function _bstReadArtwork(art, file) {
  try {
    const dataUrl = await readImageFileAsDataUrl(file);
    if (!art.isConnected) return;
    if (dataUrl) _bstShowCropModal(dataUrl, art.dataset.bstDrop);
    else showNotif('Choisis un fichier image.', 'warning');
  } catch (err) {
    console.warn('[bestiaire] Lecture du fichier', err);
    showNotif('Impossible de lire cette image.', 'error');
  }
}

function _bstBindArtwork(panel) {
  const art = panel?.querySelector('[data-bst-drop]');
  if (!art || art.dataset.bound) return;
  art.dataset.bound = 'true';
  art.addEventListener('dragover', e => {
    e.preventDefault();
    art.classList.add('receiving');
  });
  art.addEventListener('dragleave', e => {
    if (!art.contains(e.relatedTarget)) art.classList.remove('receiving');
  });
  art.addEventListener('drop', e => {
    e.preventDefault();
    art.classList.remove('receiving');
    const file = e.dataTransfer?.files?.[0];
    if (file) _bstReadArtwork(art, file);
  });
  art.querySelector('form')?.addEventListener('submit', e => {
    e.preventDefault();
    const form = e.currentTarget;
    const url = normalizeImageUrl(form.elements.imageLink.value.trim());
    if (!/^https:\/\//i.test(url)) {
      showNotif('Utilise un lien HTTPS direct vers une image.', 'warning');
      return;
    }
    const test = new Image();
    const button = form.querySelector('button');
    button.disabled = true;
    test.onload = () => {
      button.disabled = false;
      if (art.isConnected) _bstApplyImage(art.dataset.bstDrop, url);
    };
    test.onerror = () => {
      button.disabled = false;
      if (art.isConnected) showNotif('Image inaccessible. Vérifie le lien ou glisse le fichier ici.', 'warning');
    };
    test.src = url;
  });
}

export function openBeastImageModal(id) {
  if (!_isAdminView() || !_bstCreature(id)) return;
  const visit = _bstVisit, col = _bstCol();
  pickImageFile({ onImage: ({ dataUrl }) => {
    if (visit === _bstVisit && _bstCol() === col) _bstShowCropModal(dataUrl, id);
  } });
}

function _bstShowCropModal(dataUrl, id) {
  if (!_isAdminView() || !_bstCreature(id) || STATE.currentPage !== 'bestiaire') return;
  _bstCropper?.destroy();
  const viewW = Math.min(320, window.innerWidth - 92, Math.max(192, Math.floor((window.innerHeight - 275) * 8 / 9)));
  const size = { idPrefix:'bst-crop', viewW, viewH:Math.round(viewW * 9 / 8) };
  const col = _bstCol(), visit = _bstVisit;
  openModal('Cadrer l’illustration', `
    <div class="bst-cropper">
      ${panZoomCropHTML({ ...size, hint:false })}
      <div class="bst-fit"><button type="button" class="bst-control" id="bst-contain">Image entière</button>
        <button type="button" class="bst-control" id="bst-cover">Remplir</button></div>
      <footer><button type="button" class="bst-control" id="bst-crop-cancel">Annuler</button>
        <button type="button" class="bst-control is-primary" id="bst-crop-save" disabled>Appliquer</button></footer>
    </div>`, { subtitle:'Glisse l’image et zoome pour ajuster le portrait de la galerie.' });
  const save = document.getElementById('bst-crop-save');
  if (!save) return;
  const cropper = _bstCropper = attachPanZoomCrop({
    ...size, dataUrl, outputW:720, outputH:810, jpegQuality:.84,
    onReady:() => { save.disabled = false; },
    onError:() => showNotif('Image illisible.', 'error'),
  });
  function close() {
    cropper.destroy();
    _bstCropper = null;
    closeModal();
  }
  document.getElementById('bst-contain').addEventListener('click', () => cropper.fitContain());
  document.getElementById('bst-cover').addEventListener('click', () => cropper.fitCover());
  document.getElementById('bst-crop-cancel').addEventListener('click', close);
  save.addEventListener('click', () => {
    if (visit !== _bstVisit || col !== _bstCol()) return close();
    const data = cropper.getBase64();
    if (data && _bstApplyImage(id, data)) close();
  });
}

function _bstApplyImage(id, imageUrl) {
  if (!_isAdminView() || !_bstCreature(id)) return false;
  if (imageUrl.length > 850_000) {
    showNotif('Illustration trop lourde. Utilise un lien vers l’image.', 'warning');
    return false;
  }
  _bstQueueSave(id, { imageUrl });
  if (STORE.activeId === id) _syncActivePanel();
  _bstReplaceCard(id);
  return true;
}

async function _bstRemoveImage(id) {
  const visit = _bstVisit, col = _bstCol();
  if (!_isAdminView() || !await confirmModal('La créature conservera son symbole de remplacement.', {title:'Retirer l’illustration ?', confirmLabel:'Retirer'})) return;
  if (visit === _bstVisit && col === _bstCol()) _bstApplyImage(id, '');
}

// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// HANDLERS DE DÃ‰LÃ‰GATION â€” chaque entrÃ©e lit ses paramÃ¨tres dans `el.dataset`
// et appelle la fonction existante. Les fonctions restent sur `window` tant que
// d'autres features (legacy) peuvent encore les invoquer.
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// Export à la demande : ni chargement de collection ni carnet des joueurs.
function _bstExportMenu(filtered) {
  const choice = (scope,title,count) => `<button type="button" data-bst-action="exportBeasts" data-scope="${scope}"${count ? '' : ' disabled'}>
    ${title}<small>${count}</small></button>`;
  return `<details class="bst-publish">
    <summary class="bst-control bst-export" title="Exporter le bestiaire" aria-label="Exporter le bestiaire">${icon('export')}<span>Exporter</span></summary>
    <div class="bst-asp-pop">
      <b>Document du MJ</b>
      ${_bstBulkMode ? choice('selected','Sélection',_bstBulkSelected.size) : ''}
      ${_bstFiltersActive() ? choice('filtered','Résultats affichés',filtered.length) : ''}
      ${choice('all','Recueil complet',STORE.creatures.length)}
      <p>Fichier HTML imprimable. Inclut les secrets et les créatures masquées.</p>
    </div>
  </details>`;
}

async function _bstExportDocument(scope) {
  if (!_isAdminView()) return;
  const items = scope === 'selected' ? _bstBulkItems() : scope === 'filtered'
    ? STORE.creatures.filter(c => _beastMatchesFilters(c)) : STORE.creatures;
  if (!items.length) return showNotif('Aucune créature à exporter.', 'info');
  const label = STORE.bestiaireList.find(b => b.id === STORE.bestiaireId)?.label || 'Bestiaire';
  const date = new Date();
  const visit = _bstVisit;
  try {
    const { bestiaryDocument } = await import('./bestiary-export.js');
    if (visit !== _bstVisit || !_isAdminView() || STATE.currentPage !== 'bestiaire') return;
    const list = sortCreatures(items,STORE.order).map(_bstExportRow);
    const html = bestiaryDocument(list, label, date.toLocaleDateString('fr-FR'));
    const url = URL.createObjectURL(new Blob([html], { type:'text/html;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slugify(label) || 'bestiaire'}-${localDayKey(date)}.html`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url),2000);
    showNotif(`Bestiaire exporté · ${fmtPlural(list.length,'créature')}`,'success');
  } catch (error) {
    console.error('[bestiary] export', error);
    showNotif('Impossible de préparer le document.','error');
  }
}

function _bstDmgLabel(v) {
  const id = (v && typeof v === 'object') ? (v.id || v.type || v.damageTypeId || '') : v;
  const dt = (STORE.damageTypes || []).find(t => t.id === id);
  return dt ? `${dt.icon || ''} ${dt.label}`.trim() : String(id || '');
}
function _bstDmgList(arr) {
  return (Array.isArray(arr) ? arr : []).map(_bstDmgLabel).filter(Boolean);
}

function _bstExportRow(c) {
  const T = _bstTxtOf();
  const weapons = c.armesNaturelles?.length ? c.armesNaturelles : legacyAttacks(c);
  const data = {
    nom:c.nom || 'Sans nom', rang:c.rang || _defaultRankId(), type:c.type || '', environnement:c.environnement || '',
    niveau:c.niveau ?? null, xp:c.dangerositeXp ?? null,
    pvMax:c.pvMax ?? null, pmMax:c.pmMax ?? null, ca:c.ca ?? null, vitesse:c.vitesse ?? null, initiative:c.initiative ?? null,
    tokenW:c.tokenW || 1, tokenH:c.tokenH || 1, stats:Object.fromEntries(CR_STATS.map(([key]) => [key,creatureScore(c,key)])),
    resistances:_bstDmgList(c.resistances), immunites:_bstDmgList(c.immunites),
    absorptions:_bstDmgList(c.absorptions), faiblesses:_bstDmgList(c.faiblesses),
    formesAttaque:c.formesAttaque || {}, resistEtats:c.resistEtats || [],
    traits:(c.traits || []).map(t => typeof t === 'string' ? {nom:t} : {
      nom:t.nom, effet:_bstTraitDesc(t), quand:t.quand, fx:t.fx,
      regle:t.fx?.length ? `${T.whenTxt(t.quand || {k:'toujours'})} → ${t.fx.map(f => T.tfxTxt(f)).join(' · ')}` : '',
    }),
    armesNaturelles:weapons.map(a => ({ ...a, typeDegats:_bstDmgLabel(a.damageTypeId) })),
    actions:(c.actions || []).map(a => ({
      nom:a.nom, effet:a.effet || a.info, pm:a.pmOverride ?? a.pm ?? null, costResource:a.costResource || 'pm',
      cout:spellCostText(a), portee:a.portee ?? '', types:a.types, noyau:a.noyau, runes:a.runes,
      degats:a.degats, degatsStat:a.degatsStat, degatsFlat:a.degatsFlat, soin:a.soin, ..._bstActionInfo(a),
    })),
    butins:(c.butins || []).map(b => typeof b === 'string' ? {nom:b} : {
      nom:b.nom, itemId:b.itemId, quantite:b.quantite || '1', chance:b.chance,
    }),
    or:c.or || '', description:c.description || '', cacheJoueurs:!!c.hidden,
  };
  return {
    data, rank:_rankStyle(c.rang).label, defenses:_bstDefenseLines(c),
    attacks:weapons.map(a => _bstArmeLine(c,a) + _bstAttackEffects(a)),
  };
}

Object.assign(bstHandlers, {
  // Galerie / navigation
  open:           (el) => _bstBulkMode ? _bstToggleBulkItem(el.dataset.id) : _bstLeaveRow(() => _bstOpen(el.dataset.id)),
  exportBeasts: el => { el.closest('details').open = false; _bstExportDocument(el.dataset.scope); },
  close:          ()   => _bstLeaveRow(_bstClose),
  returnToTable:  ()   => _bstLeaveRow(_bstReturnToTable),
  step:           (el) => _bstLeaveRow(() => _bstStep(Number(el.dataset.step))),
  preview:        (el) => {
    const c = _bstCreature(el.dataset.id);
    if (_bstCanShow(c) && c.imageUrl) openImageLightbox({ photos:[{ url:c.imageUrl }], alt:c.nom || 'Créature' });
  },
  createDraft:    ()   => _bstLeaveRow(_bstCreateDraft),
  discardDraft:   () => _bstDiscardDraft(),
  commitDraft: () => {
    if (_bstDrawer?.invalidDice != null) return _bstFocusDice();
    if (_bstDrawer?.addition) {
      _bstCommitRow();
      if (_bstDrawer) return;
    }
    return _bstCommitDraft();
  },
  reuseRow: el => {
    const {source,field,index,name} = el.dataset;
    const c = _bstCreature(STORE.activeId);
    if (!_isAdminView() || !c || c.id === source || !['actions','armesNaturelles','traits'].includes(field)) return;
    const row = STORE.creatures.find(other => other.id === source)?.[field]?.[index];
    if (!row || row.nom !== name) {
      showNotif('La fiche d’origine a changé. Relance la recherche.', 'warning');
      return;
    }
    const copy = copyAbility(row,field,_bstUuid());
    if (field === 'actions') return _bstEditAction(-1,copy);
    _bstNewRow(c.id,field === 'traits' ? 'trait' : 'arme',copy);
  },
  useModel: el => {
    if (!_bstIsDraft(STORE.activeId)) return;
    const source = STORE.creatures.find(c => c.id === el.dataset.id);
    if (el.dataset.id && !source) return;
    return _bstCreateDraft(source,true,!!source && el.closest('.bst-model').querySelector('.bst-copy-mode input').checked);
  },
  jump: el => {
    _bstScrollToSection(el.value);
    el.value = '';
  },
  openFinding: el => {
    if (_isAdminView()) return;
    const {section,key} = el.dataset;
    el.closest('details').open = false;
    _bstScrollToSection(section);
    const field = document.querySelector(`.bst-content :is([data-slot-key="${CSS.escape(key)}"],[data-t="${CSS.escape(key)}"])`);
    field?.scrollIntoView({block:'center',behavior:'instant'});
    field?.focus({preventScroll:true});
  },
  saveNotes: el => {
    if (_isAdminView() || !_bstTrackerLoaded) return;
    const id = el.dataset.id;
    const entry = STORE.tracker[id] ||= {};
    const notes = el.value.trim() ? el.value : null;
    if ((entry.notes || null) === notes) return;
    if (notes) entry.notes = notes;
    else delete entry.notes;
    return _saveTracker(id,{ notes });
  },
  switchBest:     (el) => _bstLeaveRow(() => _bstSwitchBestiaire(el.dataset.id)),
  fixMissing: el => _bstLeaveRow(() => {
    if (!_isAdminView() || _bstBulkMode) return;
    const { id, field } = el.dataset;
    if (!id && el.closest('.bst-overview') && !el.dataset.aid) {
      const fieldEl = el.closest('.bst-overview').querySelector(field
        ? `.bst-inline[data-field="${field}"]` : '[data-bst-action="addArme"],[data-bst-action="addAction"]');
      if (fieldEl) { fieldEl.focus(); fieldEl.select?.(); return; }
    }
    const section = field ? 's-stats' : 's-atk';
    if (id && id !== STORE.activeId) {
      _bstOpen(id, { section });
      if (id !== STORE.activeId) return;
    } else if (!el.closest('.bst-overview')) _bstScrollToSection(section);
    if (el.dataset.aid) {
      const cid = STORE.activeId;
      if (_bstCreature(cid)?.armesNaturelles?.some(a => a.id === el.dataset.aid)) {
        _bstOpenEditor({ cid,kind:'arme',id:el.dataset.aid });
      }
      return;
    }
    if (field) {
      const input = document.querySelector(`.bst-overview .bst-inline[data-field="${field}"]`);
      input?.focus();
      input?.select();
    }
  }),
  selectBest: el => {
    const next = el.value;
    el.value = STORE.bestiaireId;
    if (next !== '__new__') return _bstLeaveRow(() => _bstSwitchBestiaire(next));
    return _bstCreateBestiaire();
  },
  createBest:     ()   => _bstCreateBestiaire(),
  retrySave: () => {
    if (_isAdminView()) return _bstRetrySave(_bstPendingKey(STORE.activeId));
    if (_bstTrackerLoaded && STORE.trackerWrites.get(_bstTrackerUid())?.failed) return _saveTracker(null);
  },
  setRole: el => _bstLeaveRow(async () => {
    if (!STATE.isAdmin) return;
    const role = el.dataset.role;
    if (role === 'player' && role !== STORE.role) {
      const visit = _bstVisit;
      const players = await _bstPlayerOptions();
      if (visit !== _bstVisit || STATE.currentPage !== 'bestiaire') return;
      STORE.playersList = players;
    }
    _bstFlushTracker();
    _bstSetRole(role);
  }),
  setRang:        (el) => _bstSetRang(el.dataset.rang ?? el.value),
  setType:        (el) => _bstSetType(el.dataset.type ?? el.value),
  setPrep:        (el) => _bstSetPrep(el.dataset.prep),
  layout: el => {
    STORE.layout[STORE.role] = el.dataset.mode;
    lsJson.set('bestiary-layout:' + STORE.scope, STORE.layout);
    _render();
  },
  order: el => { STORE.order = el.value; _render(); },
  place: el => { STORE.filterPlace = el.value; _render(); },
  filterDrawer: () => _bstFilterDrawer(),
  pin: el => _bstPin(el),
  sheetMore: el => {
    const active = _bstCreature(STORE.activeId);
    if (!active || !_isAdminView()) return;
    if (el.getAttribute('aria-expanded') === 'true') return _bstCloseCtx();
    const rect = el.getBoundingClientRect();
    _bstOpenCtx(rect.left,rect.bottom + 5,active);
    el.setAttribute('aria-expanded','true');
  },
  encounters: () => _bstLeaveRow(async () => {
    const visit = _bstVisit;
    const {openEncounters} = await import('./encounters.js');
    if (visit !== _bstVisit || !_isAdminView() || STATE.currentPage !== 'bestiaire' || _bstCol() !== 'bestiary') return;
    openEncounters({ beasts:() => STORE.creatures, selected:_bstBulkMode ? _bstBulkItems() : [] });
  }),
  bulkMode:       () => _bstLeaveRow(() => {
    _bstBulkMode = !_bstBulkMode;
    if (!_bstBulkMode) _bstBulkSelected.clear();
    _bstDrawer = null;
    STORE.activeId = null;
    _render();
  }),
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
    return _bstApplyBulk('rang', rank, count => `${fmtPlural(count, 'créature')} passée${count > 1 ? 's' : ''} au rang « ${label} ».`);
  },
  bulkVisibility: () => {
    const selected = _bstBulkItems();
    const hidden = !selected.every(creature => !!creature.hidden);
    return _bstApplyBulk('hidden', hidden, count => {
      const plural = count > 1 ? 's' : '';
      return `${count} créature${plural} ${hidden ? `cachée${plural}` : `rendue${plural} visible${plural}`}.`;
    });
  },
  resetFilters:   ()   => _bstResetFilters(),
  search:         (el) => _bstSearchInput(el.value),
  clearSearch:    ()   => { STORE.searchVal = ''; _render(); document.getElementById('bst-search')?.focus(); },
  viewAs:         (el) => _bstViewAs(el.dataset.uid !== undefined ? el.dataset.uid : (el.value || '')),
  pickPlayer: el => {
    _bstFlushTracker();
    _bstViewAs(el.dataset.uid || '');
  },
  clearCarnet:    (el) => _bstClearCarnet(el.dataset.id),
  quickToggleHidden: (el, ev) => { ev?.stopPropagation?.(); _bstToggleHidden(el.dataset.id); },
  duplicateBeast: (el, ev) => { ev?.stopPropagation?.(); return _bstLeaveRow(() => _bstDuplicateBeast(el.dataset.id)); },

  // Panneau admin : Ã©dition inline
  quickEdit: _bstSummaryEdit,
  updateNom:      (el) => _bstUpdateNom(el.dataset.id, el.value),
  update:         (el) => _bstUpdate(el.dataset.id, el.dataset.field, el.value),
  updateNum:      (el) => _bstUpdateNum(el.dataset.id, el.dataset.field, el.value),
  updateCarac:    (el) => _bstUpdateCarac(el.dataset.id, el.dataset.key, el.value),
  selectRang:     (el) => _bstSelectRangPanel(el.dataset.id, el.dataset.rang),
  toggleHidden:   (el) => _bstToggleHidden(el.dataset.id),
  setRel: el => {
    const c = _bstCreature(el.dataset.id);
    if (!c || !_isAdminView()) return;
    _bstQueueSave(c.id,changeInteraction(c,el.dataset.t,el.value));
    _bstStyleRule(el,c);
  },
  formSet: el => {
    const c = _bstCreature(el.dataset.id);
    if (!c || !_isAdminView()) return;
    _bstSetForm(c,el.dataset.f,el.dataset.ax,el.value);
    _bstStyleRule(el,c);
  },
  setEtatRel: el => {
    const c = _bstCreature(el.dataset.id);
    if (!c || !_isAdminView()) return;
    const tid = el.dataset.t;
    const label = STORE.conditions?.find(state => state.id === tid)?.label || c.resistEtats?.find(s => s.t === tid)?.label;
    _bstSetEtatRel(c,tid,el.value,label);
    _bstStyleRule(el,c);
  },
  previewProfil: el => {
    const preview = document.querySelector('.bst-preset-preview');
    if (preview) preview.innerHTML = previewProfile(el.value,STORE.damageTypes || [],STORE.conditions || []);
  },
  toggleRules: el => {
    const open = el.getAttribute('aria-expanded') !== 'true';
    el.setAttribute('aria-expanded',String(open));
    el.querySelector('span').textContent = open ? 'Réduire' : 'Tout afficher';
    const search = el.nextElementSibling.querySelector('.bst-state-search');
    if (!open && search?.value) {
      search.value = '';
      _bstFilterStates(search);
    }
  },
  filterStates: el => _bstFilterStates(el),
  applyProfil: el => _bstApplyProfil(Number(el.dataset.i)),
  gotoDef:        ()   => _bstScrollToSection('s-dmg'),

  // Édition sur place des attaques et capacités.
  openArme: el => _bstOpenEditor({ cid:el.dataset.id, kind:'arme', id:el.dataset.aid }),
  openTrait: el => _bstOpenEditor({ cid:el.dataset.id, kind:'trait', ti:parseInt(el.dataset.ti) }),
  dupTrait: el => _bstDuplicateTrait(el.dataset.id,Number(el.dataset.ti)),
  removeFromEditor: el => _bstRemoveFromEditor(el),
  drawerBack: () => _bstLeaveRow(_bstExitEditor),
  cancelRow: () => _bstLeaveRow(_bstExitEditor),
  commitRow: () => _bstCommitRow(),


  // Attaques v3 : cible type, usage, effets à l'impact
  tgtSet: el => {
    const c = _bstEditorCreature(_bstDrawer?.cid);
    const a = c?.armesNaturelles?.find(x => x.id === _bstDrawer.id);
    if (!a) return;
    _bstSetTgt({ [el.dataset.k]:parseInt(el.value) || 0 });
    _bstRefreshSimulation(c,a);
  },
  usageSet:       (el) => _bstUsageSet(el.dataset.id, el.dataset.aid, el.dataset.v ?? el.value),
  usageV: el => _bstUsageV(el.dataset.id,el.dataset.aid,el),
  armeFmt: el => {
    el.parentElement.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed',String(b === el)));
    _bstSaveArmes(el.dataset.id,el);
  },
  armeAuto:       (el) => { const c = _bstEditorCreature(el.dataset.id); const a = c?.armesNaturelles?.find(x => x.id === el.dataset.aid); if (!a) return; a.toucherAuto = el.checked; _bstSaveEditedRow(el.dataset.id, { armesNaturelles: c.armesNaturelles }); _bstRefreshEditor(); },
  riderJs:        (el) => { const c = _bstEditorCreature(el.dataset.id); const a = c?.armesNaturelles?.find(x => x.id === el.dataset.aid); const r = (a?.effets || [])[parseInt(el.dataset.j)]; if (!r) return; r.js = el.checked ? { stat: 'constitution', dd: 12, ok: 'annule' } : null; _bstSaveEditedRow(el.dataset.id, { armesNaturelles: c.armesNaturelles }); _bstRefreshEditor(); },
  riderMenu:      (el) => { _bstRiderMenuAid = _bstRiderMenuAid === el.dataset.aid ? null : el.dataset.aid; _bstRefreshEditor(); },
  addRider:       (el) => _bstAddRider(el.dataset.id, el.dataset.aid, parseInt(el.dataset.i)),
  rmRider:        (el) => _bstRmRider(el.dataset.id, el.dataset.aid, parseInt(el.dataset.j)),
  saveRider:      (el) => _bstSaveRider(el),
  armeTest:       (el) => _bstRunTest(el.dataset.id, el.dataset.aid),
  focusInput:     (el) => el.querySelector('input')?.focus(),

  // Traits v3 : cartes QUAND → ALORS
  addTrait:       (el) => _bstAddTrait(el.dataset.id, parseInt(el.dataset.i)),
  saveTrait:      (el) => _bstSaveTraitField(el),
  addFxPick:      (el) => _bstAddFxPick(el.dataset.id, parseInt(el.dataset.ti), el.value),
  rmFx:           (el) => _bstRmFx(el.dataset.id, parseInt(el.dataset.ti), parseInt(el.dataset.fi)),
  saveWhen:       (el) => _bstSaveWhen(el),
  saveFx:         (el) => _bstSaveFx(el),
  traitFxJs:      (el) => { const c = _bstEditorCreature(el.dataset.id); const t = _bstTraitArr(c)[parseInt(el.dataset.ti)]; const f = (t?.fx || [])[parseInt(el.dataset.fi)]; if (!f) return; f.js = el.checked ? { stat: 'constitution', dd: 12, ok: 'annule' } : null; _bstSaveEditedRow(el.dataset.id, { traits: c.traits }); _bstRefreshEditor(); },
  saveUses:       (el) => { const c = _bstEditorCreature(el.dataset.id); const t = _bstTraitArr(c)[parseInt(el.dataset.ti)]; if (!t) return; const v = parseInt(el.value); if (Number.isFinite(v) && v > 0) t.usages = v; else delete t.usages; _bstUpdateTraitPreview(t); _bstSaveEditedRow(el.dataset.id, { traits: c.traits }); },
  traitSauf:      (el) => _bstTraitSauf(el.dataset.id, parseInt(el.dataset.ti), parseInt(el.dataset.fi), el.dataset.t),

  // Vue joueur : estimations / dÃ©ductions
  saveSlot:       (el) => _bstSaveSlot(el),
  toggleRowCert:  (el) => _bstToggleRowCertainty(el),
  setRelGuess:    (el) => _bstSetPlayerRel(el),

  // Sections dynamiques (armes / actions / traits / butins)
  keepAttacks:    el => _bstKeepAttacks(el.dataset.id),
  spellReference: el => _bstSetReference(el.value),
  addArme:        (el) => _bstAddArme(el.dataset.id),
  tplArme:        (el) => _bstAddArmeFromTpl(el.dataset.id, parseInt(el.dataset.i, 10)),
  saveArmes:      (el) => _bstSaveArmes(el.dataset.id, el),
  dupArme:        (el) => _bstDupArme(el.dataset.id, el.dataset.aid),
  addAction:      ()   => _bstEditAction(),
  editAction:     (el) => _bstActionEditor(el,true),
  closeAction:    (el) => _bstActionEditor(el,false),
  saveActionField:(el) => _bstSaveActionField(el),
  fullAction:     (el) => _bstEditAction(Number(el.dataset.idx)),
  removeAction:   (el) => _bstRemoveAction(parseInt(el.dataset.idx)),
  saveQuantity:   el => _bstChangeLoot(el,'quantite'),
  saveChance:     el => _bstChangeLoot(el,'chance'),
  saveOr:         (el) => _bstSaveOr(el.dataset.id, el.value),
  removeRow:      el => _bstChangeLoot(el),
  drawLoot:       (el) => _bstDrawLoot(el.dataset.id),

  pickerOpen:     (el) => _bstButinPickerOpen(el.dataset.id),
  pickerEdit:     (el) => _bstButinPickerOpen(el.dataset.id, parseInt(el.dataset.idx)),

  // Image
  openImage:      (el) => openBeastImageModal(el.dataset.id),
  removeImage:    (el) => _bstRemoveImage(el.dataset.id),

  // Suppression crÃ©ature
  deleteBeast:    (el, ev) => { ev?.stopPropagation?.(); deleteBeast(el.dataset.id); },
});

registerActions({
  openBestiaryRanksAdmin: () => openBestiaryRanksAdmin(),
});
