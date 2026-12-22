// ══════════════════════════════════════════════════════════════════════════════
// BASTION — Comptoir multi-activités
//
// Modèle Firestore : adventures/{aid}/bastion/main = {
//   nom, description, lieu, emoji,
//   semaine,                              // # semaine actuelle
//   or, renommee, influence,              // ressources
//   roomCatalog: [ { slug, nom, emoji, desc, color, niveaux } ],
//   salles: { [slug]: { niveau, builtAt, weeksLeftToBuild, targetNiveau } },
//   roomInvestmentSpent: { [slug]: number }, // contributions déjà consommées
//   coffre: [ { id, nom, quantite, emoji, source, weekAdded } ],
//   historique: [ { week, type, msg } ], // last 30
//   createdAt,
// }
// Une seule source de vérité, sync temps réel via watchDoc.
// ══════════════════════════════════════════════════════════════════════════════

import { STATE } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { getCachedCollection, getDocData, getDocDataSilent, updateInCol, loadCollection, loadCollectionWhere, replaceDoc, saveDoc, addToCol, deleteFromCol, mutateInCol } from '../data/firestore.js';
import { newDocId, runDocsTransaction } from '../data/firestore-transactions.js';
import { readShopIndex } from '../shared/shop-index.js';
import { tryDoc } from '../shared/crud.js';
import { watchPageCollection, watchRecent, watchDoc, unwatch } from '../shared/realtime.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { timeAgo } from '../shared/relative-time.js';
import { openModal, closeModal, confirmModal } from '../shared/modal.js';
import { _esc, _norm, appSplashHtml, skeletonHtml, slugify, plural } from '../shared/html.js';
import { captureViewContext, restoreViewContext } from '../shared/view-context.js';
import { calcOr, getDefaultCharForUser, sortCharactersForDisplay } from '../shared/char-stats.js';
import { canControlCharacter, getVisibleCharacters } from '../shared/character-state.js';
import { npcRecruitable } from '../shared/npc-affinities.js';
import { characterAvatarHtml, characterColor, characterPortraitSrc } from '../shared/portraits.js';
import { resolveAvatarUrl } from '../shared/avatar.js';
import { openImageLightbox } from '../shared/image-lightbox.js';
import { pickImageFile, compressDataUrl } from '../shared/image-upload.js';
import { applyEmotes, linkify } from './chat/chat-format.js';
import { EMOJI_CATEGORIES, ALL_EMOJIS } from '../shared/emoji-catalog.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';
import {
  BASTION_WALL_STATUSES,
  BASTION_WALL_TYPES,
  appendBastionWallComment,
  bastionWallCommentsForPost,
  bastionWallFilterForTarget,
  bastionWallLastActivity,
  bastionWallMentionedCharacters,
  bastionWallNotificationTargets,
  bastionWallUnreadCount,
  sortBastionWallPosts,
  toggleBastionWallReaction,
} from '../shared/bastion-wall.js';
import { bastionQuestVersion, priorityBastionQuests, recentQuestMentions } from '../shared/bastion-quests.js';
import { bastionNextPeriod, nextBastionWeek } from '../shared/bastion-period.js';
import { goldLabel, formatGold, signedNumber } from '../shared/format.js';
import { buildGoldAccount } from '../shared/economy.js';
import { BastionChestError, bastionChestDocumentItem, bastionTransferApplied, bastionDepositGroups, planBastionDeposit, planBastionWithdraw } from '../shared/bastion-chest.js';
import { getInventoryReadableDocument, normalizeInventaire } from '../shared/inventory-utils.js';
import { loadItemDocument, openItemDocumentReader } from '../shared/item-document-reader.js';
import { shouldRestoreLegacyBastionCatalog } from '../shared/bastion-catalog.js';
import { bastionActivity, isPublicBastionEntry } from '../shared/bastion-activity.js';
import { bastionRoomProjects, roomFundingPlan, roomInvestmentAvailable, roomInvestmentContributors as investmentContributors } from '../shared/bastion-investments.js';
import {
  bastionQuestState, markBastionRead, rememberBastionWallRead, recentBastionNews, bastionWallReadThrough, bastionWallSeenAt, bastionWallHasUnread, bastionSignalSnapshot, chooseBastion, updateBastionDirectory, waitForBastionScope, touchBastionWallActivity, refreshBastionWallDot } from '../shared/bastion-signal.js';
import { BASTION_DIRECTORY, LEGACY_BASTION_ID, MAX_BASTIONS, bastionAccessMap, bastionDirectoryEntries, bastionInvestmentScope } from '../shared/bastion-access.js';
import { REMOVED_CHARACTER_NAME } from '../shared/character-removal.js';
import { wallReactionGroups, reactionNames, reactionPeopleHtml } from '../shared/reaction-people.js';
import { normalizeEmoteCatalog } from '../shared/emote-admin.js';
import {
  bastionItemThumb as _itemThumb, initBastionMarket, isEscrowListing, isMarketListing, marketOpenCount, marketSideLabel, marketWallBlockHtml,
  renderMarketTab, resetBastionMarket, startMarketFeed, withdrawMarketListing,
} from './bastion-market-ui.js';
import { jsonClone as _clone, sameJsonData } from '../shared/clone.js';


const STORE = {
  bastion:        null,          // document du Bastion affiché
  bastionId:      '',
  bastionChoices: [],
  scopeReady:     false,
  bastionError:   '',            // code d'erreur si le Bastion courant est illisible
  rawBastion:     undefined,
  depositGroups:  [],            // groupes de dépôt actifs
  bagDeposit:     null,          // lignes exactes actuellement proposées dans Ma besace
  bagConfirm:     null,          // dépôt de Ma besace en attente de confirmation (modale)
  editingItems:   [[], [], []],  // items en édition dans les 3 niveaux
  pickerFilters:  {},
  roomEditor:     null,
  accessEditor:   null,
  shopItemsCache: null,          // cache items boutique (lazy)
  shopCatsCache:  null,          // cache catégories boutique (lazy)
  hireNpcsCache:  null,          // cache PNJ embauchables (lazy)
  npcsCache:      null,          // cache tous les PNJ (lazy)
  hireInProgress: false,
  coffreFilter:   'all',         // 'all'|'armes'|'armures'|…
  coffreSearch:   '',            // recherche normalisée (filtrage)
  coffreSearchRaw:'',            // texte saisi (affichage)
  chestOrder: 'recent',
  chestMode: 'chest',
  takeChar: '',
  bagQuery: '',
  coffreOpen:     null,          // id de l'objet du coffre déplié pour « Prendre »
  takeQty:        1,             // quantité choisie dans la ligne dépliée
  histoExpanded:  false,
  catalogMigrationInFlight: false,
  addingCustomRoom: false,
  investments: [],             // cagnotte ciblée par salle (1 doc / joueur / perso / salle)
  investmentInProgress: false,
  transferInProgress: false,
  tab:            null,          // onglet actif : 'salles' | 'mur' | 'coffre' (résolu via _bsGetTab)
  roomSel:        null,          // slug de la salle sélectionnée (fiche de droite)
  roomFilter:     'all',         // 'all'|'built'|'funding'|'building'|'todo'
  roomQuery:      '',
  pledge:         null,
  investmentFlash:'',            // segment brièvement éclairé après une cotisation
};

// Les prix et les durées sont éditables sans demander le catalogue d’objets.
async function _loadShopItems() {
  const feeds = _feeds;
  const [items, cats] = await Promise.all([
    getCachedCollection('shop') || STORE.shopItemsCache || readShopIndex(feeds, () => feeds === _feeds).then(items =>
      items || (feeds === _feeds && loadCollection('shop', { throwOnError: true }))),
    getCachedCollection('shopCategories') || STORE.shopCatsCache || loadCollection('shopCategories', { throwOnError: true }),
  ]);
  if (feeds !== _feeds) return;
  STORE.shopItemsCache = items;
  STORE.shopCatsCache = cats;
}
function _findShopItem(id) {
  if (!id) return null;
  const items = getCachedCollection('shop') || STORE.shopItemsCache;
  return items ? items.find(it => it.id === id) || null : _feeds.items?.get(id) || null;
}

// L’aperçu n’a besoin d’aucun catalogue. Au coffre/marché, on préfère le
// catalogue de session, puis l’index publié, sinon les seules références utiles.
async function _shopReferences(ids) {
  if (getCachedCollection('shop') || STORE.shopItemsCache) return false;
  const feeds = _feeds;
  const known = feeds.items ||= new Map();
  const missing = [...new Set(ids.filter(id => id && !known.has(id)))];
  if (!missing.length) return false;
  if (missing.length > 2) {
    const catalog = await readShopIndex(feeds, () => feeds === _feeds, missing.length);
    if (feeds !== _feeds) return false;
    if (catalog) {
      STORE.shopItemsCache = catalog;
      return true;
    }
  }
  await Promise.all(missing.map(async id => {
    const item = await getDocDataSilent('shop', id);
    known.set(id, item ? { ...item, id } : null);
  }));
  return feeds === _feeds && missing.some(id => known.get(id));
}

function _displayShopReferences(ids) {
  const feeds = _feeds;
  void _shopReferences(ids).then(changed => {
    if (changed && feeds === _feeds && STATE.currentPage === 'bastion' && ['coffre', 'marche'].includes(STORE.tab)) _renderPage();
  }).catch(err => console.warn('[bastion] références des objets', err));
}
function _findShopCat(id) {
  return (STORE.shopCatsCache || []).find(c => c.id === id) || null;
}

// ══════════════════════════════════════════════════════════════════════════════
// CATALOGUE DE SALLES
// Chaque salle a 3 niveaux. Production = ce qui est généré chaque semaine.
// ══════════════════════════════════════════════════════════════════════════════
// Ancien catalogue historique. Il ne doit plus être injecté dans toutes les
// aventures : il sert uniquement à migrer l'aventure originale `le-grand-jdr`.
const LEGACY_BASTION_ADVENTURE_ID = 'le-grand-jdr';
const ROOM_CATALOG_VERSION = 1;
const DEFAULT_ROOM_CATALOG = [
  {
    slug: 'forge', nom: 'Forge', emoji: '🔨',
    desc: 'Armes de corps-à-corps physiques et armures lourdes.',
    color: '#ff9544',
    niveaux: [
      { cout: 200,  semaines: 1, renommee: 0,  prod: { or: 0,  items: [] }, gainRenommee: 3, bonus: 'Réparation gratuite d\'une arme CaC ou armure lourde entre chaque mission.' },
      { cout: 500,  semaines: 2, renommee: 25, prod: { or: 0,  items: [] }, gainRenommee: 5, bonus: '+1 au jet de toucher du groupe pour les armes CaC lors des combats préparés.' },
      { cout: 1500, semaines: 3, renommee: 60, prod: { or: 0,  items: [] }, gainRenommee: 8, bonus: 'Une arme CaC ou une armure lourde du coffre peut être enchantée par session.' },
    ],
  },
  {
    slug: 'atelier_confection', nom: 'Atelier de confection', emoji: '🧵',
    desc: 'Armes à distance physiques et armures intermédiaires.',
    color: '#7eb0ff',
    niveaux: [
      { cout: 200,  semaines: 1, renommee: 0,  prod: { or: 0,  items: [] }, gainRenommee: 3, bonus: 'Cordes/munitions/cuir gratuits pour la prochaine mission.' },
      { cout: 500,  semaines: 2, renommee: 25, prod: { or: 0,  items: [] }, gainRenommee: 5, bonus: '+1 au jet de toucher du groupe pour les armes à distance.' },
      { cout: 1500, semaines: 3, renommee: 60, prod: { or: 0,  items: [] }, gainRenommee: 8, bonus: 'Une arme à distance ou armure intermédiaire du coffre peut être enchantée par session.' },
    ],
  },
  {
    slug: 'atelier_orfevre', nom: 'Atelier d\'orfèvre', emoji: '💎',
    desc: 'Armes magiques et bijoux enchantés.',
    color: '#b47fff',
    niveaux: [
      { cout: 250,  semaines: 2, renommee: 10, prod: { or: 0, items: [] }, gainRenommee: 3, bonus: 'Identification gratuite d\'un objet magique par mission.' },
      { cout: 700,  semaines: 3, renommee: 35, prod: { or: 0, items: [] }, gainRenommee: 5, bonus: 'Un bijou mineur peut être ré-enchanté par session.' },
      { cout: 2000, semaines: 4, renommee: 70, prod: { or: 0, items: [] }, gainRenommee: 8, bonus: 'Création d\'un bijou rare par mois (au choix du groupe).' },
    ],
  },
  {
    slug: 'herboristerie', nom: 'Herboristerie', emoji: '🌿',
    desc: 'Cultive plantes médicinales et distille des potions.',
    color: '#22c38e',
    niveaux: [
      { cout: 150,  semaines: 1, renommee: 0,  prod: { or: 0,  items: [{ nom: 'Potion de soin mineure',  emoji: '🧪', q: 2 }] }, gainRenommee: 2, bonus: 'Chaque joueur démarre la session avec 1 potion mineure gratuite.' },
      { cout: 400,  semaines: 2, renommee: 20, prod: { or: 0,  items: [{ nom: 'Potion de soin',          emoji: '🧪', q: 2 }, { nom: 'Antidote', emoji: '💚', q: 1 }] }, gainRenommee: 4, bonus: 'Immunité au poison commun pour le groupe pendant 1 mission/semaine.' },
      { cout: 1200, semaines: 3, renommee: 55, prod: { or: 0,  items: [{ nom: 'Potion de soin majeure',  emoji: '🧪', q: 2 }, { nom: 'Élixir rare', emoji: '⚗️', q: 1 }] }, gainRenommee: 7, bonus: 'Un élixir d\'amélioration de carac (+1 temporaire) accessible par session.' },
    ],
  },
  {
    slug: 'taverne', nom: 'Taverne', emoji: '🍻',
    desc: 'Génère de l\'or et permet de glaner des rumeurs.',
    color: '#e8b84b',
    niveaux: [
      { cout: 100,  semaines: 1, renommee: 0,  prod: { or: 30,  items: [] }, gainRenommee: 4, bonus: 'Une rumeur fiable par session (info MJ sur les quêtes en cours).' },
      { cout: 300,  semaines: 2, renommee: 15, prod: { or: 70,  items: [{ nom: 'Rumeur', emoji: '💬', q: 1 }] }, gainRenommee: 6, bonus: 'Repos long gratuit dans la taverne (récupération complète PV/PM).' },
      { cout: 900,  semaines: 3, renommee: 45, prod: { or: 150, items: [{ nom: 'Rumeur précieuse', emoji: '💎', q: 1 }] }, gainRenommee: 10, bonus: 'Contact direct avec un PNJ influent par mois (au choix du MJ).' },
    ],
  },
  {
    slug: 'comptoir', nom: 'Comptoir', emoji: '💰',
    desc: 'Réseau marchand : or passif, achats à bon prix.',
    color: '#f4c430',
    niveaux: [
      { cout: 250,  semaines: 1, renommee: 5,  prod: { or: 50,  items: [] }, gainRenommee: 2, bonus: '-5% sur les achats à la boutique pour tout le groupe.' },
      { cout: 700,  semaines: 2, renommee: 30, prod: { or: 120, items: [] }, gainRenommee: 4, bonus: '-10% sur les achats + revente à 60% (au lieu de 50%).' },
      { cout: 2000, semaines: 3, renommee: 65, prod: { or: 300, items: [] }, gainRenommee: 7, bonus: 'Accès à un marché caché : 1 objet rare achetable par mois.' },
    ],
  },
  {
    slug: 'bibliotheque', nom: 'Bibliothèque', emoji: '📜',
    desc: 'Scrolls, savoir arcanique et recherche.',
    color: '#9d6fff',
    niveaux: [
      { cout: 200,  semaines: 2, renommee: 10, prod: { or: 0,  items: [{ nom: 'Scroll mineur', emoji: '📜', q: 1 }] }, gainRenommee: 3, bonus: 'Avantage à 1 jet d\'Intelligence / session pour le groupe.' },
      { cout: 600,  semaines: 3, renommee: 35, prod: { or: 0,  items: [{ nom: 'Scroll commun', emoji: '📜', q: 1 }, { nom: 'Savoir ancien', emoji: '🔮', q: 1 }] }, gainRenommee: 5, bonus: 'Le groupe connaît la faiblesse d\'une créature avant la rencontre.' },
      { cout: 1800, semaines: 4, renommee: 70, prod: { or: 0,  items: [{ nom: 'Scroll rare',   emoji: '📜', q: 1 }, { nom: 'Tome arcanique', emoji: '📕', q: 1 }] }, gainRenommee: 9, bonus: 'Apprentissage d\'un sort supplémentaire au prochain levelup.' },
    ],
  },
  {
    slug: 'entrepot', nom: 'Entrepôt', emoji: '📦',
    desc: 'Étend la capacité de stockage du coffre commun. +10 par niveau, jusqu\'à 99.',
    color: '#a0a8b8',
    // Mode spécial : niveau illimité jusqu'à maxLevel, pas de PNJ assignable
    unlimited: true,
    maxLevel: 99,
    baseCost: 100,             // coût du 1er niveau
    costMultiplier: 1.10,      // x1.10 par niveau (croissance douce)
    baseSemaines: 1,
    capacitePerLevel: 10,      // +10 capacité par niveau
    gainRenommeePerLevel: 1,
    niveaux: [],               // non utilisé
  },
  {
    slug: 'sanctuaire', nom: 'Sanctuaire', emoji: '✨',
    desc: 'Soigne et bénit le groupe entre les sessions.',
    color: '#f0f9ff',
    niveaux: [
      { cout: 250,  semaines: 2, renommee: 15, prod: { or: 0, items: [{ nom: 'Bénédiction mineure', emoji: '✨', q: 1 }] }, gainRenommee: 3, bonus: 'Récupération complète des PV en début de chaque session.' },
      { cout: 700,  semaines: 3, renommee: 40, prod: { or: 0, items: [{ nom: 'Bénédiction', emoji: '✨', q: 1 }, { nom: 'Eau bénite', emoji: '💧', q: 2 }] }, gainRenommee: 5, bonus: 'Résurrection possible 1× par mois (avec coût narratif).' },
      { cout: 1800, semaines: 4, renommee: 75, prod: { or: 0, items: [{ nom: 'Bénédiction majeure', emoji: '🌟', q: 1 }, { nom: 'Relique sacrée', emoji: '🏵️', q: 1 }] }, gainRenommee: 9, bonus: 'Bénédiction permanente (+1 jet de soin choisi) pour le groupe.' },
    ],
  },
  {
    slug: 'voliere', nom: 'Volière', emoji: '🦅',
    desc: 'Messagerie rapide, exploration et reconnaissance.',
    color: '#4f8cff',
    niveaux: [
      { cout: 180,  semaines: 1, renommee: 5,  prod: { or: 0, items: [{ nom: 'Message rapide', emoji: '📨', q: 1 }] }, gainRenommee: 2, bonus: 'Communication instantanée avec un PNJ connu (1×/session).' },
      { cout: 500,  semaines: 2, renommee: 25, prod: { or: 0, items: [{ nom: 'Reconnaissance', emoji: '🗺️', q: 1 }] }, gainRenommee: 4, bonus: 'Carte aérienne d\'une zone d\'exploration (avant la mission).' },
      { cout: 1400, semaines: 3, renommee: 55, prod: { or: 0, items: [{ nom: 'Info stratégique', emoji: '🎯', q: 1 }] }, gainRenommee: 6, bonus: 'Surprise au combat impossible : le groupe agit en premier.' },
    ],
  },
];

const NIVEAU_LABEL = ['', 'I', 'II', 'III'];

// ══════════════════════════════════════════════════════════════════════════════
// STATE + HELPERS
// ══════════════════════════════════════════════════════════════════════════════

function _defaultBastion() {
  return {
    nom: 'Le Bastion',
    description: '',
    lieu: '',
    emoji: '🏰',
    semaine: 1,
    or: 0,
    renommee: 0,
    influence: 0,
    salles: {},     // { [slug]: { niveau, builtAt, weeksLeftToBuild, targetNiveau } }
    coffre: [],     // [ { id, nom, quantite, emoji, source, weekAdded } ]
    historique: [], // last 30
    annonces: [],   // mur des annonces : [ { id, uid, author, type, text, ts } ] — newest first
    roomCatalog: [], // catalogue propre à cette aventure
    roomCatalogVersion: ROOM_CATALOG_VERSION,
    createdAt: Date.now(),
  };
}

function _isLegacyBastionAdventure() {
  return STATE.adventure?.id === LEGACY_BASTION_ADVENTURE_ID;
}

function _normalizeRoomDef(def = {}) {
  const room = {
    ...def,
    niveaux: Array.isArray(def.niveaux) ? def.niveaux.map(n => ({
      ...n,
      application: n?.application === 'auto' ? 'auto' : 'session',
      prod: {
        or: parseInt(n?.prod?.or) || 0,
        items: Array.isArray(n?.prod?.items) ? n.prod.items.map(it => ({ ...it })) : [],
      },
    })) : [],
  };
  room.slug = room.slug || `custom_${Date.now().toString(36)}`;
  room.nom = room.nom || 'Salle sans nom';
  room.emoji = room.emoji || '🏠';
  room.desc = room.desc || '';
  room.color = room.color || '#7eb0ff';
  return room;
}

function _legacyRoomCatalogFrom(b = {}) {
  const ov = b?.catalogOverrides || {};
  const defaults = DEFAULT_ROOM_CATALOG.map(def => {
    const o = ov[def.slug];
    if (!o) return _normalizeRoomDef(_clone(def));
    const niveaux = (def.niveaux || []).map((n, i) => ({ ...n, ...(o.niveaux?.[i] || {}) }));
    return _normalizeRoomDef({ ...def, ...o, slug: def.slug, niveaux, isCustom: false });
  });
  const customs = (b?.customRooms || []).map(c => _normalizeRoomDef({ ...c, isCustom: true }));
  return [...defaults, ...customs];
}

function _shouldRestoreLegacyRoomCatalog(source = {}) {
  return shouldRestoreLegacyBastionCatalog(source, {
    isLegacyAdventure: _isLegacyBastionAdventure(),
    legacySlugs: DEFAULT_ROOM_CATALOG.map(room => room.slug),
  });
}

function _normalizeBastionDoc(data, id) {
  const source = (data && typeof data === 'object') ? data : {};
  const b = { ..._defaultBastion(), ...source, id };
  const storedCatalog = Array.isArray(source.roomCatalog)
    ? source.roomCatalog.map(_normalizeRoomDef).filter(r => r.slug)
    : null;

  if (storedCatalog?.length) {
    b.roomCatalog = storedCatalog;
    b.roomCatalogVersion = source.roomCatalogVersion || ROOM_CATALOG_VERSION;
    return { bastion: b, migrated: false };
  }

  // Un tableau vide ne doit pas effacer visuellement le catalogue historique.
  // On restaure aussi les aventures non historiques portant encore des traces
  // explicites de l'ancien modèle (salles, overrides, customs ou personnel).
  if (data && id === LEGACY_BASTION_ID && _shouldRestoreLegacyRoomCatalog(source)) {
    b.roomCatalog = _legacyRoomCatalogFrom(source);
    b.roomCatalogVersion = ROOM_CATALOG_VERSION;
    b.legacyRoomCatalogMigratedAt = b.legacyRoomCatalogMigratedAt || Date.now();
    return { bastion: b, migrated: true };
  }

  b.roomCatalog = [];
  b.roomCatalogVersion = ROOM_CATALOG_VERSION;
  return { bastion: b, migrated: false };
}

async function _persistBastionCatalogMigration(b) {
  if (!STATE.isAdmin || STORE.catalogMigrationInFlight || !b?.legacyRoomCatalogMigratedAt) return;
  STORE.catalogMigrationInFlight = true;
  try {
    await _save(b);
  } catch (e) {
    console.warn('[bastion] migration catalogue non persistée', e?.code || e);
  } finally {
    STORE.catalogMigrationInFlight = false;
  }
}

// Catalogue effectif = catalogue stocké dans le Bastion courant.
function _getRoomCatalog(b) {
  const catalog = Array.isArray(b?.roomCatalog)
    ? b.roomCatalog.map(_normalizeRoomDef).filter(r => r.slug)
    : [];
  if (catalog.length) return catalog;
  return b?.id === LEGACY_BASTION_ID && _shouldRestoreLegacyRoomCatalog(b) ? _legacyRoomCatalogFrom(b) : [];
}

function _getRoomDef(slug, b) {
  return _getRoomCatalog(b || STORE.bastion).find(r => r.slug === slug);
}

// Capacité totale du coffre = base + (niveau Entrepôt × capacitePerLevel)
function _bastionCapacity(b) {
  const BASE = 20;
  const cat = _getRoomCatalog(b);
  const entrepot = cat.find(r => r.slug === 'entrepot');
  if (!entrepot) return BASE;
  const niv = _roomNiveau(b, 'entrepot');
  if (niv <= 0) return BASE;
  // Mode unlimited : capacité linéaire ; sinon, niveau du catalogue
  if (entrepot.unlimited) {
    return BASE + niv * (entrepot.capacitePerLevel || 10);
  }
  return entrepot.niveaux[niv - 1]?.capacite || BASE;
}

// Renvoie les données du niveau (cout, semaines, etc.) — gère unlimited
function _getNiveauData(def, targetNiveau) {
  if (def.unlimited) {
    const mult = def.costMultiplier || 1.1;
    const baseCost = def.baseCost || 100;
    return {
      cout:         Math.round(baseCost * Math.pow(mult, targetNiveau - 1)),
      semaines:     def.baseSemaines || 1,
      renommee:     0,
      gainRenommee: def.gainRenommeePerLevel || 1,
      prod:         { or: 0, items: [] },
      bonus:        `Capacité du coffre : ${20 + targetNiveau * (def.capacitePerLevel || 10)} objets.`,
      application:  'auto',
    };
  }
  return def.niveaux[targetNiveau - 1];
}

// Niveau max d'une salle (3 par défaut, ou maxLevel pour unlimited)
function _maxLevel(def) {
  return def.unlimited ? (def.maxLevel || 99) : 3;
}

// Nombre d'objets actuellement stockés (somme des quantités)
function _bastionInvCount(b) {
  return (b?.coffre || []).reduce((s, it) => s + (it.quantite || 0), 0);
}

// Renvoie le niveau actuellement actif d'une salle (0 = pas construite)
function _roomNiveau(b, slug) {
  return b?.salles?.[slug]?.niveau || 0;
}

// True si la salle est en construction
function _roomBuilding(b, slug) {
  const s = b?.salles?.[slug];
  return !!(s && s.weeksLeftToBuild > 0);
}

function _roomInvestmentAvailable(b, slug) {
  return roomInvestmentAvailable(b, STORE.investments, slug);
}

function _roomInvestmentContributors(slug) {
  return investmentContributors(STORE.bastion || {}, STORE.investments, slug);
}

function _decodeBastionEntities(value = '') {
  let text = String(value ?? '');
  const named = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
  };
  for (let i = 0; i < 3; i++) {
    const next = text.replace(/&(#(\d+)|#x([0-9a-f]+)|[a-z]+);/gi, (m, body, dec, hex) => {
      if (dec) return String.fromCodePoint(Number(dec));
      if (hex) return String.fromCodePoint(parseInt(hex, 16));
      return named[body.toLowerCase()] ?? m;
    });
    if (next === text) break;
    text = next;
  }
  return text;
}

function _mojibakeScore(text = '') {
  return (String(text).match(/[ÃÂâð]|�/g) || []).length;
}

function _repairBastionText(value = '') {
  let text = _decodeBastionEntities(value);
  if (!_mojibakeScore(text)) return text;

  if ([...text].every(ch => ch.codePointAt(0) <= 255) && typeof TextDecoder !== 'undefined') {
    try {
      const bytes = Uint8Array.from([...text], ch => ch.codePointAt(0));
      const fixed = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (_mojibakeScore(fixed) < _mojibakeScore(text)) return fixed;
    } catch { /* pas du mojibake : texte gardé tel quel */ }
  }

  const replacements = [
    ['Ã€', 'À'], ['Ã‚', 'Â'], ['Ã‡', 'Ç'], ['Ãˆ', 'È'], ['Ã‰', 'É'], ['ÃŠ', 'Ê'], ['Ã‹', 'Ë'],
    ['ÃŽ', 'Î'], ['Ã', 'Ï'], ['Ã”', 'Ô'], ['Ã™', 'Ù'], ['Ã›', 'Û'], ['Ãœ', 'Ü'],
    ['Ã ', 'à'], ['Ã¢', 'â'], ['Ã§', 'ç'], ['Ã¨', 'è'], ['Ã©', 'é'], ['Ãª', 'ê'], ['Ã«', 'ë'],
    ['Ã®', 'î'], ['Ã¯', 'ï'], ['Ã´', 'ô'], ['Ã¶', 'ö'], ['Ã¹', 'ù'], ['Ã»', 'û'], ['Ã¼', 'ü'],
    ['Å“', 'œ'], ['Å’', 'Œ'], ['Ã¦', 'æ'], ['Ã†', 'Æ'],
    ['Â·', '·'], ['Â«', '«'], ['Â»', '»'], ['Â°', '°'], ['Â²', '²'], ['Â ', ' '],
    ['â€“', '-'], ['â€”', '-'], ['â€¦', '…'], ['â€˜', "'"], ['â€™', "'"], ['â€œ', '"'], ['â€', '"'],
  ];
  for (const [from, to] of replacements) text = text.split(from).join(to);
  return text;
}

function _addHistorique(b, type, msg) {
  const e = { week: b.semaine, type, msg: _repairBastionText(msg), ts: Date.now() };
  b.historique = [e, ...(b.historique || [])].slice(0, 30);
}

function _addToCoffre(b, item, source) {
  // On regroupe par shopItemId si présent, sinon par nom
  // Une production ne doit pas hériter des améliorations d'un dépôt joueur.
  const matchKey = (c) => !String(c.source || '').startsWith('🎒 ') && (item.shopItemId
    ? c.originalItem?.itemId === item.shopItemId
    : c.nom === item.nom && !c.originalItem?.itemId);
  const existing = (b.coffre || []).find(matchKey);
  if (existing) {
    existing.quantite = (existing.quantite || 0) + (item.q || 1);
    existing.weekAdded = b.semaine;
    return;
  }
  const entry = {
    id: `c_${Date.now()}_${Math.random().toString(36).slice(2,7)}`,
    nom: item.nom,
    emoji: item.emoji || '📦',
    quantite: item.q || 1,
    source,
    weekAdded: b.semaine,
  };
  // Si l'item est lié à la boutique, snapshot complet → retrait fidèle dans l'inventaire
  if (item.shopItemId) {
    const shopItem = _findShopItem(item.shopItemId);
    entry.originalItem = { ...(shopItem || { nom: item.nom }), itemId: item.shopItemId, qte: 1 };
  }
  b.coffre = [...(b.coffre || []), entry];
}

// ══════════════════════════════════════════════════════════════════════════════
// FIRESTORE — Sauvegarde + listener temps réel
// ══════════════════════════════════════════════════════════════════════════════
const _save = ({ id, ...b }) => id && id === STORE.bastionId && tryDoc('bastion', id, b);

// Mur des annonces : collection dédiée `bastionAnnonces` (écrivable par les
// membres, contrairement au doc bastion/main réservé au MJ). Chargée en direct.
let _annonces = [];
let _legacyAnnonces = [];
let _wallComments = [];
let _wallRead = null;
const _wallMedia = new Map();
let _wallEmotes = [];
let _wallAdventureId = '';
const _wallUi = {
  composing: false,
  draftText: '',
  query: '',
  type: 'message',
  charId: '',
  images: [],
  visible: 12,
  pickerOpen: false,
  filter: 'all',
  reactionPostId: '',
  replyOpen: new Set(),
  replyDrafts: new Map(),
  menuPostId: '',
  editPostId: '',
  editPostText: '',
  editPostType: 'message',
  editCommentId: '',
  editCommentText: '',
  focusedPostId: '',
};

let _wallDraftTimer = null;
let _wallSeenTimer = null;
let _wallSeenWriteAt = 0;
let _wallSeenSig = null;   // contenu du Mur couvert par l'accusé de cette visite (null = aucun)
let _wallSeenSend = 0;     // numéro du dernier accusé envoyé (un refus ancien ne touche pas au suivant)
let _wallRenderedTab = null;

// Ouvrir le Mur (page ou onglet, par n'importe quel chemin) est une nouvelle
// visite : son premier rendu envoie un accusé, comme avant ; les suivants
// seulement sur activité nouvelle. Quitter le Mur annule l'accusé différé.
function _wallTrackVisit(tab) {
  if (tab !== 'mur' || _wallRenderedTab !== 'mur') {
    clearTimeout(_wallSeenTimer);
    _wallSeenTimer = null;
    _wallSeenSig = null;
  }
  _wallRenderedTab = tab;
}

// Activité affichée : publications et réponses par id et version. Une nouvelle
// publication est vue même si son horodatage (horloge de l'auteur) est plus
// ancien que la plus récente déjà là.
function _wallActivitySig(posts, comments) {
  return [
    ...posts.map(post => `${post.id}:${post.ts || 0}:${post.updatedAt || 0}`),
    ...comments.map(comment => `${comment.id}:${comment.ts || 0}:${comment.editedAt || 0}`),
  ].join('|');
}

function _wallDraftKey() {
  return `bastion-wall-draft:${STATE.adventure?.id || 'default'}:${STATE.user?.uid || 'anon'}`;
}

function _wallPersistDraft() {
  clearTimeout(_wallDraftTimer);
  _wallDraftTimer = setTimeout(() => {
    try {
      const hasDraft = _wallUi.draftText.trim() || _wallUi.images.length;
      if (!hasDraft) localStorage.removeItem(_wallDraftKey());
      else localStorage.setItem(_wallDraftKey(), JSON.stringify({
        text: _wallUi.draftText,
        type: _wallUi.type,
        charId: _wallUi.charId,
        images: _wallUi.images,
        savedAt: Date.now(),
      }));
    } catch (error) {
      console.warn('[bastion] brouillon local indisponible', error);
    }
  }, 180);
}

function _wallRestoreDraft() {
  try {
    const draft = JSON.parse(localStorage.getItem(_wallDraftKey()) || 'null');
    if (!draft || typeof draft !== 'object') return;
    _wallUi.draftText = String(draft.text || '').slice(0, 4000);
    _wallUi.type = BASTION_WALL_TYPES[draft.type] ? draft.type : 'message';
    _wallUi.charId = String(draft.charId || '');
    _wallUi.images = (Array.isArray(draft.images) ? draft.images : []).filter(Boolean).slice(0, 3);
  } catch { /* brouillon absent ou corrompu */ }
}

function _wallClearDraft() {
  clearTimeout(_wallDraftTimer);
  try { localStorage.removeItem(_wallDraftKey()); } catch { /* stockage privé */ }
}

function _wallTargetFromRoute() {
  const match = getRouteSub('bastion').match(/^post:([\w.-]+)$/);
  return match?.[1] || '';
}

// Une notification peut viser une annonce plus ancienne que les 80 dernières.
// On ne charge alors qu’un seul document et on le place en tête du filtre,
// sans développer plusieurs pages ni récupérer les médias intermédiaires.
function _wallPrepareLink(posts) {
  const id = _wallTargetFromRoute();
  const feeds = _feeds;
  if (!id || feeds.target === id) return;
  const post = posts.find(p => p.id === id);
  if (!post) {
    if (!feeds.historyReady || !feeds.legacyReady || feeds.requestedPost === id) return;
    feeds.requestedPost = id;
    void getDocDataSilent('bastionAnnonces', id).then(data => {
      if (_feeds !== feeds || STATE.currentPage !== 'bastion' || _wallTargetFromRoute() !== id) return;
      if (!data || id === 'main' || !(data.kind === 'post' || data.text)) {
        showNotif('Cette publication n’est plus disponible.', 'info');
        return;
      }
      feeds.linkedPost = { ...data, id };
      _renderPage();
    }).catch(err => {
      console.warn('[bastion] publication liée', err);
      if (_feeds === feeds) feeds.requestedPost = null;
    });
    return;
  }
  feeds.target = id;
  _wallUi.focusedPostId = '';
  _wallUi.query = '';
  _wallUi.filter = bastionWallFilterForTarget('all', post);
  _wallUi.visible = 12;
}

function _wallLeaveLink() {
  _feeds.target = null;
  _feeds.requestedPost = null;
  if (_wallTargetFromRoute()) setRouteSub('bastion', 'mur', { replace: true });
}

function _wallFocusTarget() {
  const id = _wallTargetFromRoute();
  if (!id || _wallUi.focusedPostId === id) return;
  const card = document.getElementById(`bastion-post-${id}`);
  if (!card) return;
  _wallUi.focusedPostId = id;
  card.classList.add('is-targeted');
  card.scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => card.classList.remove('is-targeted'), 3200);
}

function _wallImages(post) {
  if (post.images?.length) return post.images;
  return _wallMedia.get(post.id) || [];
}

function _wallReceivePosts(docs = []) {
  _feeds.historyReady = true;
  _annonces = sortBastionWallPosts((docs || []).filter(entry =>
    entry.id !== 'main' && (entry.kind === 'post' || entry.text)
  ));
  if (STATE.currentPage === 'bastion' && ['mur','marche'].includes(STORE.tab)) _renderPage();
  if (['apercu', 'quetes'].includes(STORE.tab)) _refreshBastionNews();
}

async function _wallHydrateMedia(posts = []) {
  const loading = _feeds.mediaLoading ??= new Set();
  const pending = posts.filter(post => post.imageCount > 0 && !post.images?.length && !loading.has(post.id) && !_wallMedia.has(post.id));
  if (!pending.length) return;
  const feeds = _feeds;
  await Promise.all(pending.map(async post => {
    loading.add(post.id);
    const media = await getDocDataSilent('bastionWallMedia', post.mediaId || post.id).catch(() => null);
    loading.delete(post.id);
    if (feeds !== _feeds) return;
    _wallMedia.set(post.id, (Array.isArray(media?.images) ? media.images : []).filter(Boolean).slice(0, 3));
  }));
  if (feeds === _feeds && STATE.currentPage === 'bastion' && STORE.tab === 'mur') _renderPage();
}

function _syncBastionScope(snapshot = bastionSignalSnapshot()) {
  const switched = snapshot.bastionId !== STORE.bastionId;
  if (switched) {
    STORE.bastionId = snapshot.bastionId;
    _feeds.selectedQuest = '';
    STORE.roomSel = STORE.coffreOpen = null;
    STORE.investmentFlash = '';
    STORE.roomQuery = '';
    STORE.roomFilter = 'all';
    STORE.pledge = null;
    STORE.chestMode = 'chest';
    STORE.coffreFilter = 'all';
    STORE.coffreSearch = STORE.coffreSearchRaw = STORE.bagQuery = '';
  }
  STORE.bastionChoices = snapshot.choices;
  STORE.scopeReady = snapshot.ready;
  STORE.bastionError = snapshot.error || '';
  STORE.investments = [...snapshot.investments];
  if (switched || STORE.rawBastion !== snapshot.bastion || (!STORE.bastion && snapshot.ready && snapshot.bastionId)) {
    const prevWeek = switched ? null : STORE.bastion?.semaine;
    STORE.rawBastion = snapshot.bastion;
    STORE.bastion = null;
    // Bastion « main » absent = jamais créé → valeurs par défaut. Illisible
    // (snapshot.error) = rien d'affiché ni d'enregistrable : état indisponible.
    if (snapshot.ready && snapshot.bastionId && (snapshot.bastion || (snapshot.bastionId === LEGACY_BASTION_ID && !snapshot.error))) {
      const { bastion, migrated } = _normalizeBastionDoc(snapshot.bastion, snapshot.bastionId);
      STORE.bastion = bastion;
      STORE.roomSel ||= getRouteSub('bastion').match(/^room:([\w.-]+)$/)?.[1] || null;
      if (migrated) void _persistBastionCatalogMigration(bastion);
      if (prevWeek != null && bastion.semaine > prevWeek && !STATE.isAdmin) {
        showNotif(`Période ${bastion.semaine} : votre Bastion a changé !`, 'success');
      }
    }
  }
  _renderPage();
}

document.addEventListener('app:bastion-scope-changed', () => {
  if (STATE.currentPage === 'bastion' && document.querySelector('.bs-page')) _syncBastionScope();
});

// Un épisode de navigation = un abonnement au plus par flux. Les snapshots
// du Bastion, des cotisations et de l’activité du Mur sont déjà en session.
let _feeds = {};

// Le cache de session reçoit aussi les achats, les dépôts d’un autre onglet et
// les changements de délégation. N’invalider la vue que pour ce qu’elle affiche :
// un changement de PV pendant un combat ne doit pas interrompre une saisie.
function _syncBastionCharacters(chars) {
  const previous = STATE.characters || [];
  const selected = _bastionScopeChar()?.id;
  const next = sortCharactersForDisplay(chars).map(c => {
    const inventaire = normalizeInventaire(c.inventaire);
    return inventaire === c.inventaire ? c : { ...c, inventaire };
  });
  STATE.characters = next;
  const changed = next.length !== previous.length || next.some((c, i) => {
    const old = previous[i];
    if (c === old) return false;
    if (c.id !== old?.id || c.uid !== old.uid || c.nom !== old.nom || c.classe !== old.classe
      || c.isDefault !== old.isDefault || canControlCharacter(c) !== canControlCharacter(old)
      || characterPortraitSrc(c) !== characterPortraitSrc(old) || c.photoX !== old.photoX
      || c.photoY !== old.photoY || c.auraColor !== old.auraColor) return true;
    if (canControlCharacter(c) && calcOr(c) !== calcOr(old)) return true;
    return c.id === selected && ['coffre', 'marche'].includes(STORE.tab)
      && (!sameJsonData(c.inventaire, old.inventaire) || !sameJsonData(c.equipement, old.equipement));
  });
  if (changed) _renderPage();
}

function _startWallPosts() {
  if (_feeds.posts) return;
  _feeds.posts = true;
  unwatch('bsOverviewPosts');
  watchRecent('bastionAnnonces', 'bastionAnnonces', _wallReceivePosts, { field: 'ts', max: 80 });
}

function _attachListener(tab) {
  if (tab === 'salles') _staffPortraits();
  // Deux annonces suffisent pour l’aperçu. Le Mur prend ensuite le relais
  // sans maintenir ce deuxième flux ni charger réponses, images ou émotes ici.
  if (tab === 'apercu' && STORE.bastion && !_feeds.preview && !_feeds.posts) {
    const feeds = _feeds;
    feeds.preview = true;
    watchRecent('bsOverviewPosts', 'bastionAnnonces', docs => {
      if (_feeds !== feeds || feeds.posts) return;
      feeds.latestPosts = sortBastionWallPosts(docs.filter(p => p.id !== 'main' && (p.kind === 'post' || p.text)));
      _refreshBastionNews();
    }, { field: 'ts', max: 2, silent: true });
  }
  if (tab === 'coffre' && STORE.bastion) {
    const ids = (STORE.bastion.coffre || []).map(it => bastionChestDocumentItem(it)?.itemId);
    _displayShopReferences(ids.concat((_bastionScopeChar()?.inventaire || []).map(it => it?.itemId)));
  }
  if (tab === 'marche' && !_feeds.market) {
    _feeds.market = true;
    startMarketFeed();
  }
  if (tab !== 'mur' || _feeds.wall) return;
  _startWallPosts();
  _feeds.wall = true;
  const feeds = _feeds;
  watchDoc('bastionAnnoncesLegacy', 'bastionAnnonces', 'main', main => {
    if (feeds !== _feeds) return;
    feeds.legacyReady = true;
    _legacyAnnonces = (Array.isArray(main?.items) ? main.items : []).map((item, index) => ({
      ...item, id: item.id || `legacy_${index}`, legacy: true, legacyIndex: index,
    }));
    if (STATE.currentPage === 'bastion' && STORE.tab === 'mur') _renderPage();
  });
  watchRecent('bastionWallComments', 'bastionWallComments', docs => {
    if (feeds !== _feeds) return;
    feeds.commentsReady = true;
    _wallComments = docs || [];
    if (STATE.currentPage === 'bastion' && STORE.tab === 'mur') _renderPage();
  }, { field: 'ts', max: 200, silent: true });
  if (STATE.user?.uid) watchDoc('bastionWallRead', 'bastionWallReads', STATE.user.uid, data => {
    if (feeds !== _feeds) return;
    _wallRead = data || null;
    if (!feeds.readReady) {
      feeds.readReady = true;
      queueMicrotask(_wallMarkSeen);
    }
  }, { silent: true });
  void _loadWallEmotes().then(emotes => {
    if (feeds !== _feeds || STATE.currentPage !== 'bastion') return;
    _wallEmotes = emotes;
    if (STORE.tab === 'mur' && emotes.length) _renderPage();
  });
}

// ══════════════════════════════════════════════════════════════════════════════
// ACTIONS — MJ
// ══════════════════════════════════════════════════════════════════════════════
async function _bastionBuild(slug) {
  if (!STATE.isAdmin || !STORE.bastion) return;
  const before = STORE.bastion;
  const b = { ...before };
  const def = _getRoomDef(slug);
  if (!def) return;

  const curNiv = _roomNiveau(b, slug);
  const max = _maxLevel(def);
  if (curNiv >= max) { showNotif('Niveau maximum atteint.', 'error'); return; }
  if (_roomBuilding(b, slug)) { showNotif('Déjà en construction.', 'error'); return; }

  const target = curNiv + 1;
  const niveauDef = _getNiveauData(def, target);

  // La cagnotte ciblée est consommée avant le trésor commun. Les contributions
  // restent dans leur journal dédié ; `roomInvestmentSpent` mémorise la part
  // déjà utilisée afin qu'une même pièce d'or ne finance jamais deux niveaux.
  const plan = roomFundingPlan(niveauDef.cout, _roomInvestmentAvailable(b, slug), b.or || 0);
  if (!plan.canFund) {
    showNotif(`Financement insuffisant : ${plan.missing} or manquants.`, 'error');
    return;
  }

  if (plan.treasuryUsed > 0) {
    const ok = await confirmModal(`${_esc(def.nom)} · niveau ${_roomLevelLabel(def,target)}\n\n${goldLabel(plan.investmentUsed)} de cotisations et ${goldLabel(plan.treasuryUsed)} du trésor.\nSolde après travaux : ${goldLabel(b.or - plan.treasuryUsed)}.`, {
      title: 'Financer les travaux ?', confirmLabel: 'Lancer le chantier', danger: false, icon: '',
    }).catch(() => false);
    if (!ok) return;
    if (before !== STORE.bastion || _roomInvestmentAvailable(b, slug) !== plan.investmentUsed) {
      showNotif('Le financement a changé. Vérifie les montants avant de relancer.', 'info');
      return;
    }
  }
  b.or = (b.or || 0) - plan.treasuryUsed;
  b.roomInvestmentSpent = { ...(b.roomInvestmentSpent || {}) };
  b.roomInvestmentSpent[slug] = (Number(b.roomInvestmentSpent[slug]) || 0) + plan.investmentUsed;
  b.salles = { ...(b.salles || {}) };
  b.salles[slug] = {
    niveau: curNiv,                  // niveau actuel inchangé tant que construction pas finie
    targetNiveau: target,
    weeksLeftToBuild: niveauDef.semaines,
    builtAt: b.salles[slug]?.builtAt || null,
    investmentUsed: plan.investmentUsed,
    treasuryUsed: plan.treasuryUsed,
  };
  _addHistorique(b, 'construction',
    `🏗 ${def.emoji} ${def.nom} — construction niveau ${def.unlimited ? target : NIVEAU_LABEL[target]} commencée (${niveauDef.semaines} période, ${niveauDef.cout} or · ${plan.investmentUsed} investis · ${plan.treasuryUsed} trésor)`);

  if (await _commitBastionUpdate(before, _constructionFields(b))) {
    showNotif(`Construction de ${def.nom} ${_roomLevelLabel(def,target)} lancée.`, 'success');
  }
}

function _constructionFields(b) {
  return { or: b.or, salles: b.salles, historique: b.historique, roomInvestmentSpent: b.roomInvestmentSpent || {} };
}

// Annule une construction EN COURS : rembourse l'or et remet la salle dans son
// état d'avant le lancement (niveau actuel inchangé, plus de chantier).
async function _bastionCancelBuild(slug) {
  if (!STATE.isAdmin) return;
  const before = STORE.bastion;
  const b = _clone(before || {});
  const s = b.salles?.[slug];
  if (!s || !(s.weeksLeftToBuild > 0)) { showNotif('Aucune construction en cours ici.', 'error'); return; }
  const def = _getRoomDef(slug, b);
  const target = s.targetNiveau;
  const niveauDef = def ? _getNiveauData(def, target) : null;
  const legacyRefund = niveauDef?.cout || 0;
  const investmentRefund = Math.max(0, Number(s.investmentUsed) || 0);
  const treasuryRefund = s.treasuryUsed == null
    ? legacyRefund
    : Math.max(0, Number(s.treasuryUsed) || 0);
  const tLabel = def?.unlimited ? `${target}` : (NIVEAU_LABEL[target] || target);
  const ok = await confirmModal(
    `Annuler la construction de ${def?.emoji || ''} ${_esc(def?.nom || slug)} (niveau ${tLabel}) ?\n\n${treasuryRefund} or retourneront au trésor${investmentRefund ? ` et ${investmentRefund} or à la cagnotte de la salle` : ''}.`,
    { title: 'Annuler la construction', confirmLabel: 'Annuler la construction', cancelLabel: 'Garder' }
  ).catch(() => false);
  if (!ok) return;

  b.or = (b.or || 0) + treasuryRefund;
  if (investmentRefund > 0) {
    b.roomInvestmentSpent = { ...(b.roomInvestmentSpent || {}) };
    b.roomInvestmentSpent[slug] = Math.max(0, (Number(b.roomInvestmentSpent[slug]) || 0) - investmentRefund);
  }
  const prevNiv = s.niveau || 0;
  // Remet la salle à son niveau d'avant le chantier (0 = non construite). On écrit
  // des valeurs explicites car la sauvegarde est en merge (un delete serait ignoré).
  b.salles = { ...(b.salles || {}) };
  b.salles[slug] = {
    niveau: prevNiv,
    targetNiveau: null,
    weeksLeftToBuild: 0,
    builtAt: s.builtAt || null,
    investmentUsed: 0,
    treasuryUsed: 0,
  };
  _addHistorique(b, 'construction',
    `✖ ${def?.emoji || ''} ${def?.nom || slug} — construction annulée (${treasuryRefund} or au trésor${investmentRefund ? `, ${investmentRefund} or rendus disponibles dans la cagnotte` : ''})`);
  if (await _commitBastionUpdate(before, _constructionFields(b))) {
    showNotif('Construction annulée — financement restauré.', 'success');
  }
}

function _periodView(b) {
  const catalog = new Map(_getRoomCatalog(b).map(def => [def.slug, def]));
  return { ...bastionNextPeriod(b, catalog), catalog };
}

function _periodFields(b) {
  return { semaine: b.semaine, or: b.or, salles: b.salles, coffre: b.coffre, historique: b.historique };
}

function _canUndoPeriod(b) {
  return !!b._undoSnapshot && b.historique?.[0]?.type === 'week'
    && Number(b._undoSnapshot.semaine) + 1 === Number(b.semaine);
}

// Cette lecture unique à la validation évite qu'un dépôt/retrait pendant
// la confirmation soit écrasé par une sauvegarde de la période précédente.
async function _commitBastionUpdate(before, data) {
  if (STORE.bastion !== before || STATE.currentPage !== 'bastion') {
    showNotif('Le Bastion a changé. Vérifie le bilan avant de réessayer.', 'info');
    return false;
  }
  const ref = { col: 'bastion', id: before.id };
  const expected = STORE.rawBastion;
  try {
    return await runDocsTransaction([ref], ([doc]) => {
      if (_periodRevision(doc) !== _periodRevision(expected)) throw new Error('bastion-changed');
      return { writes: [{ ...ref, data, op: doc ? 'update' : 'set' }], result: true };
    });
  } catch (err) {
    if (err.message === 'bastion-changed') showNotif('Nouvelle activité au Bastion. Vérifie le bilan avant de réessayer.', 'info');
    else notifySaveError(err);
    return false;
  }
}

function _periodRevision(b) {
  if (!b) return '';
  const { id, ...fields } = b;
  // La transaction et le cache peuvent ordonner les mêmes champs différemment.
  return JSON.stringify(fields, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);
}

function _periodSummary(step) {
  return [
    step.earned ? `+${goldLabel(step.earned)} produits` : '',
    step.quantity ? `+${plural(step.quantity, 'objet')}` : '',
    step.paid ? `−${goldLabel(step.paid)} de salaires` : '',
    step.unpaid ? `${goldLabel(step.unpaid)} impayés` : '',
    ...step.finished.map(slug => `${step.catalog.get(slug)?.nom || slug} : niveau ${step.salles[slug].niveau}`),
  ].filter(Boolean).join(' · ') || 'Aucune production';
}

async function _bastionAdvanceWeek() {
  const before = STORE.bastion;
  if (!STATE.isAdmin || !before) return;
  const step = _periodView(before);
  const overflow = _bastionInvCount(before) + step.quantity - _bastionCapacity({ ...before, salles: step.salles });
  const ok = await confirmModal([
    _periodSummary(step),
    `Trésor : ${goldLabel(before.or)} → ${goldLabel(step.or)}.`,
    overflow > 0 && step.quantity ? `Capacité du coffre dépassée de ${plural(overflow, 'objet')}.` : '',
  ].filter(Boolean).join('\n'), {
    title: `Passer à la période ${step.semaine} ?`, icon: '', danger: false, confirmLabel: 'Passer la période', cancelLabel: 'Annuler',
  }).catch(() => false);
  if (!ok || before !== STORE.bastion) return;
  await _shopReferences(step.production.map(item => item.shopItemId));
  if (before !== STORE.bastion) return;
  const b = { ...before, semaine: step.semaine, salles: step.salles, or: step.or, coffre: _clone(before.coffre || []) };
  for (const item of step.production) {
    const def = step.catalog.get(item.slug);
    _addToCoffre(b, item, `${def.emoji || ''} ${def.nom}`.trim());
  }
  _addHistorique(b, 'week', `Période ${b.semaine} · ${_periodSummary(step)}`);
  if (await _commitBastionUpdate(before, { ..._periodFields(b), _undoSnapshot: _periodFields(before) })) {
    showNotif(`Période ${b.semaine} · ${_periodSummary(step)}`, 'success');
  }
}

async function _bastionUndoWeek() {
  const b = STORE.bastion;
  if (!STATE.isAdmin || !b || !_canUndoPeriod(b)) return;
  const previous = _periodFields({ ..._defaultBastion(), ...b._undoSnapshot });
  const ok = await confirmModal(`Le trésor reviendra à ${goldLabel(previous.or)} et le coffre, les travaux et les salaires seront rétablis.`, {
    title: `Revenir à la période ${previous.semaine} ?`, icon: '', confirmLabel: 'Rétablir', cancelLabel: 'Garder',
  }).catch(() => false);
  if (ok && await _commitBastionUpdate(b, { ...previous, _undoSnapshot: null })) {
    showNotif(`Période ${previous.semaine} rétablie.`, 'success');
  }
}

function _coverImage(value) {
  const src = String(value || '').trim();
  return /^(?:https:\/\/|\/(?!\/)|\.\/|(?:assets|images?)\/|data:image\/(?:png|jpeg|webp|gif);base64,)/i.test(src) ? src : '';
}

function _bastionEditIdentite() {
  if (!STATE.isAdmin || !STORE.bastion) return;
  const b = STORE.bastion;
  openModal('Identité du Bastion', `
    <div class="bs-identity-edit" data-bastion="${_esc(b.id)}">
      <div class="bs-fields">
        <label>Nom<input class="input-field" id="bas-nom" value="${_esc(b.nom || '')}"></label>
        <label>Icône<input class="input-field" id="bas-emoji" value="${_esc(b.emoji || '🏰')}" maxlength="8"></label>
      </div>
      <label>Lieu<input class="input-field" id="bas-lieu" value="${_esc(b.lieu || '')}" placeholder="Ex. Marches du Nord"></label>
      <label>Paysage<input class="input-field" id="bas-cover" value="${_esc(b.imageUrl || '')}" placeholder="https://…" data-change="_bastionCoverPreview"></label>
      <div class="bs-cover-preview">${_coverPreview(b.imageUrl)}</div>
      <small>Utilise un lien HTTPS vers une image panoramique. Vide le champ pour rétablir le paysage par défaut.</small>
      <label>Histoire du Bastion<textarea class="input-field" id="bas-desc" rows="4" placeholder="Histoire, ambiance, particularités…">${_esc(b.description || '')}</textarea></label>
      <div class="bs-dialog-actions"><button type="button" class="bs-btn is-primary" data-action="_bastionSaveIdentite">Enregistrer</button></div>
      <details class="bs-reset"><summary>Réinitialiser le Bastion</summary>
        <p>Cette action efface notamment le trésor, les salles, le personnel, les objets, la chronique et les quêtes de ce Bastion.</p>
        <button type="button" class="bs-btn is-danger" data-action="_bastionResetAll">Tout réinitialiser</button>
      </details>
    </div>`);
}

function _coverPreview(value) {
  const url = _coverImage(value);
  return url ? `<img src="${_esc(url)}" alt="Aperçu du paysage">` : '';
}

async function _bastionResetAll() {
  if (!STATE.isAdmin) return;
  const { bastionId } = STORE;
  if (!bastionId || !STORE.bastion) return;
  const ok = await confirmModal(
    'Cette action est IRRÉVERSIBLE.\n\nElle efface : salles, employés, coffre, or, chronique, quêtes, overrides et salles custom.\n\nElle conserve uniquement la sauvegarde JSON si tu l\'as téléchargée.\n\nContinuer ?',
    { title: '🗑 Réinitialiser tout le Bastion', confirmLabel: '🗑 Tout effacer', cancelLabel: 'Annuler' }
  ).catch(() => false);
  if (!ok) return;

  const fresh = { ..._defaultBastion(), nom: STORE.bastionChoices.find(entry => entry.id === bastionId)?.name || 'Le Bastion' };
  try {
    // Écriture COMPLÈTE (pas de merge) : remplace le doc entier.
    // _save() utilise merge:true → les anciens objets imbriqués persisteraient.
    await replaceDoc('bastion', bastionId, fresh);
    closeModal();
    showNotif('Bastion réinitialisé. Bonne campagne !', 'success');
  } catch (e) { notifySaveError(e); }
}
async function _bastionSaveIdentite() {
  if (!STATE.isAdmin) return;
  const b = { ...STORE.bastion };
  b.nom         = document.getElementById('bas-nom')?.value?.trim() || 'Le Bastion';
  b.emoji       = document.getElementById('bas-emoji')?.value?.trim() || '🏰';
  b.lieu        = document.getElementById('bas-lieu')?.value?.trim() || '';
  b.description = document.getElementById('bas-desc')?.value?.trim() || '';
  if (!b.id || document.querySelector('.bs-identity-edit')?.dataset.bastion !== b.id) return;
  const imageUrl = document.getElementById('bas-cover')?.value?.trim() || '';
  if (imageUrl !== b.imageUrl && imageUrl && (!/^https:\/\//i.test(imageUrl) || !URL.canParse(imageUrl))) {
    showNotif('Indique un lien HTTPS valide ou laisse le paysage vide.', 'info');
    return;
  }
  try {
    const { id, nom, emoji, lieu, description } = b;
    await _writeBastionDirectory(id, entry => ({ ...entry, name: nom }), [
      { col: 'bastion', id, data: { nom, emoji, lieu, description, imageUrl }, op: 'merge' },
    ]);
    closeModal();
    showNotif('Identité mise à jour.', 'success');
  } catch (error) { notifySaveError(error); }
}

async function _writeBastionDirectory(id, change, writes = []) {
  const adventureId = STATE.adventure?.id;
  const directory = await runDocsTransaction([BASTION_DIRECTORY], ([current]) => {
    const entries = bastionDirectoryEntries(current);
    const index = entries.findIndex(entry => entry.id === id);
    if (index < 0 && entries.length >= MAX_BASTIONS) throw new Error('Limite de Bastions atteinte.');
    if (!current && STORE.bastion?.id === LEGACY_BASTION_ID) entries[0].name = STORE.bastion.nom;
    const updated = change(entries[index]);
    if (index < 0) entries.push(updated);
    else entries[index] = updated;
    const data = { entries, access: bastionAccessMap(entries) };
    return { writes: [{ ...BASTION_DIRECTORY, data, op: 'set' }, ...writes], result: data };
  });
  if (STATE.adventure?.id === adventureId) updateBastionDirectory(directory);
}

function _bastionChoose(id) {
  if (id === STORE.bastionId || STORE.transferInProgress || STORE.investmentInProgress) return;
  if (!bastionSignalSnapshot().choices.some(entry => entry.id === id)) return;
  STORE.roomSel = null;
  if (getRouteSub('bastion').startsWith('room:')) setRouteSub('bastion', 'salles', { replace: true });
  if (getRouteSub('bastion').startsWith('quest:')) setRouteSub('bastion', 'quetes', { replace: true });
  chooseBastion(id);
}

function _bastionManage(create = false) {
  if (!STATE.isAdmin) return;
  const id = create ? '' : STORE.bastionId;
  const entry = STORE.bastionChoices.find(b => b.id === id);
  if (!create && !entry) return;
  const adv = STATE.adventure || {};
  const uids = [...new Set([...(adv.players || []), ...(adv.accessList || []), ...(entry?.members || [])])]
    .filter(uid => typeof uid === 'string' && uid && uid !== adv.createdBy && !adv.admins?.includes(uid));
  const source = STORE.bastion;
  STORE.accessEditor = { adventureId: adv.id, source, baseline: entry && JSON.stringify([entry.open, entry.members]) };
  const names = uids.map(uid => {
    const profile = adv.memberProfiles?.[uid];
    const characters = (STATE.characters || []).filter(c => c.uid === uid);
    const char = getDefaultCharForUser(characters, uid) || characters[0];
    const name = (typeof profile === 'string' ? profile : profile?.pseudo || profile?.displayName || profile?.name)
      || char?.joueur || char?.nom || profile?.email || 'Joueur ' + uid.slice(0, 6);
    const avatar = resolveAvatarUrl(profile?.avatarIcon || profile?.photoURL);
    const portrait = avatar ? `<img src="${_esc(avatar)}" alt="" loading="lazy">`
      : characterAvatarHtml(char || { nom: name }, { size: 31, radius: '50%', border: '0' });
    return { uid, name: String(name), portrait, heroes: characters.map(c => c.nom).filter(Boolean).join(' · ') };
  }).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const copyAvailable = create && !!source?.roomCatalog?.length;
  openModal(create ? 'Créer un Bastion' : 'Accès au Bastion', `<div class="bs-access-form">
    ${create ? '<label class="bs-access-field"><span>Nom du Bastion</span><input id="bs-access-name" class="input-field" maxlength="80" placeholder="Ex. Fort des Veilleurs" required></label>' : ''}
    <div class="bs-access-scope" role="radiogroup" aria-label="Qui peut utiliser ce Bastion ?">
      <label><input id="bs-access-open" type="radio" name="bs-access" data-change="_bastionAccessFilter"${entry?.open ? ' checked' : ''}>Toute l’aventure</label>
      <label><input type="radio" name="bs-access" data-change="_bastionAccessFilter"${!entry?.open ? ' checked' : ''}>Sur sélection</label>
    </div>
    <div class="bs-access-members-head">
      <b aria-live="polite"></b>
      ${names.length ? `<label class="bs-search">${_bsIcon('search')}<input type="search" data-input="_bastionAccessFilter" aria-label="Filtrer les joueurs" placeholder="Joueur ou personnage…"></label>` : ''}
    </div>
    <div class="bs-access-members">
      ${names.map(({ uid, name, portrait, heroes }) => `<label title="${_esc(heroes || name)}">
        ${portrait}<span class="bs-row-label"><b>${_esc(name)}</b><small>${_esc(heroes || 'Sans personnage')}</small></span>
        <input class="bs-access-member" type="checkbox" data-change="_bastionAccessFilter" value="${_esc(uid)}"${entry?.members.includes(uid) ? ' checked' : ''}></label>`).join('')}
      <p class="bs-no-match" hidden>${names.length ? 'Aucun joueur trouvé.' : 'Aucun joueur dans l’aventure.'}</p>
    </div>
    <small class="bs-access-hint"></small>
    ${copyAvailable ? `<label class="bs-access-copy"><input id="bs-access-copy" type="checkbox" checked>
      <span>Copier les plans de ${_esc(source.nom)}<small>Sans les niveaux, les ressources ni le personnel</small></span></label>` : ''}
    <small>Les MJ ont toujours accès. Le Mur et le Marché sont communs à l’aventure.</small>
    <footer class="bs-dialog-actions">
      <button type="button" class="bs-btn" data-action="_bastionCloseModal">Annuler</button>
      <button type="button" class="bs-btn is-primary" data-modal-save data-action="_bastionSaveAccess" data-id="${_esc(id)}">${create ? 'Créer le Bastion' : 'Enregistrer'}</button>
    </footer>
  </div>`, { subtitle: create ? 'Coffre, trésor, personnel et salles indépendants' : source?.nom || entry.name });
  _bastionAccessFilter();
}

function _bastionAccessFilter() {
  const panel = document.querySelector('.bs-access-form');
  if (!panel) return;
  const open = panel.querySelector('#bs-access-open').checked;
  const term = _norm(panel.querySelector('input[type="search"]')?.value || '');
  const members = panel.querySelectorAll('.bs-access-members label');
  let visible = 0;
  members.forEach(el => {
    el.hidden = !_norm(el.textContent).includes(term);
    if (!el.hidden) visible++;
  });
  const n = panel.querySelectorAll('.bs-access-member:checked').length;
  panel.querySelector('.bs-no-match').hidden = visible > 0;
  panel.querySelector('.bs-access-members-head b').textContent = (open ? 'Affectations' : 'Joueurs autorisés') + ' · ' + n + '/' + members.length;
  panel.querySelector('.bs-access-hint').textContent = open
    ? 'Tous les joueurs ont accès. Les cases cochées proposent ce Bastion par défaut, sans remplacer un choix personnel.'
    : n ? 'Seuls les joueurs cochés ont accès à ce Bastion.' : 'Sans sélection, seuls les MJ ont accès à ce Bastion.';
}

async function _bastionSaveAccess(button) {
  if (!STATE.isAdmin || button.disabled) return;
  const id = button.dataset.id;
  const { adventureId, source, baseline } = STORE.accessEditor || {};
  if (STATE.adventure?.id !== adventureId || (id && id !== STORE.bastionId)) return;
  const name = document.getElementById('bs-access-name')?.value.trim();
  if (!id && !name) { document.getElementById('bs-access-name')?.focus(); return; }
  const open = !!document.getElementById('bs-access-open')?.checked;
  const members = [...document.querySelectorAll('.bs-access-member:checked')].map(input => input.value);
  const bastionId = id || newDocId('bastion');
  const writes = [];
  if (!id) {
    const roomCatalog = document.getElementById('bs-access-copy')?.checked ? _clone(source?.roomCatalog || []) : [];
    writes.push({ col: 'bastion', id: bastionId, data: { ..._defaultBastion(), nom: name, roomCatalog }, op: 'set' });
  }
  button.disabled = true;
  try {
    await _writeBastionDirectory(bastionId, current => {
      if (id && JSON.stringify([current?.open, current?.members]) !== baseline) throw new Error('bastion-access-changed');
      return { id: bastionId, name: name || current?.name || source?.nom || 'Le Bastion', open, members };
    }, writes);
    closeModal();
    if (!id) _bastionChoose(bastionId);
    showNotif(id ? 'Accès enregistrés.' : 'Bastion créé.', 'success');
  } catch (error) {
    if (error.message === 'bastion-access-changed') showNotif('Un autre MJ a modifié les accès. Rouvre la liste avant de réessayer.', 'info');
    else notifySaveError(error);
  } finally { button.disabled = false; }
}

// ══════════════════════════════════════════════════════════════════════════════
// ACTIONS — Inventaire (déposer / retirer un objet)
// ══════════════════════════════════════════════════════════════════════════════
function _bastionOpenDeposit() {
  if (!STORE.bastion || !STORE.bastionId) return;
  const chars = _eligibleChars().filter(c => bastionDepositGroups(c).length);
  if (!chars.length) { showNotif('Aucun objet rangé à déposer.', 'info'); return; }

  const capacity = _bastionCapacity(STORE.bastion);
  const used = _bastionInvCount(STORE.bastion);
  if (used >= capacity) { showNotif(`Coffre plein (${used}/${capacity}). Améliore l'Entrepôt.`, 'error'); return; }

  const defaultChar = chars.find(c => c.id === _wallUi.charId) || getDefaultCharForUser(chars, STATE.user?.uid) || chars[0];

  openModal('Déposer au coffre', `<div class="bs-money">
    <label for="bas-dep-char">Depuis la besace de</label>
    <select class="bs-select" id="bas-dep-char" data-change="_bastionRefreshDepositItems">
      ${chars.map(c => `<option value="${_esc(c.id)}"${c.id === defaultChar.id ? ' selected' : ''}>${_esc(c.nom || '?')}</option>`).join('')}
    </select>
    <label for="bas-dep-item">Objet à déposer</label>
    <select class="bs-select" id="bas-dep-item" data-change="_bastionRefreshDepositMax"></select>
    <div class="bs-money-amount"><label for="bas-dep-qte">Quantité</label><span id="bas-dep-info"></span></div>
    <div class="bs-money-input">
      <div class="bs-amount"><input type="number" id="bas-dep-qte" min="1" value="1" inputmode="numeric"></div>
      <button type="button" class="bs-btn" data-action="_bastionFillDepositMax">Tout</button>
    </div>
    <div class="bs-dialog-actions">
      <button type="button" class="bs-btn" data-action="_bastionCloseModal">Annuler</button>
      <button type="button" class="bs-btn is-primary" data-action="_bastionDoDeposit" data-bastion-id="${_esc(STORE.bastionId)}">Déposer</button>
    </div>
  </div>`, { subtitle: `${STORE.bastion.nom || 'Bastion'} · ${used} / ${capacity} emplacements occupés` });
  _bastionRefreshDepositItems();
}
function _bastionFillDepositMax() {
  const qte = document.getElementById('bas-dep-qte');
  if (qte && qte.max) qte.value = qte.max;
}

function _bastionRefreshDepositItems() {
  const charId = document.getElementById('bas-dep-char')?.value;
  const char = _eligibleChars().find(c => c.id === charId);
  const sel = document.getElementById('bas-dep-item');
  if (!sel) return;
  STORE.depositGroups = char ? bastionDepositGroups(char) : [];
  sel.innerHTML = STORE.depositGroups.length
    ? STORE.depositGroups.map((g, i) => `<option value="${i}">${_esc(g.item.nom || '?')} ×${g.totalQte}${g.item.rarete ? ` (${_esc(g.item.rarete)})` : ''}</option>`).join('')
    : `<option value="">Aucun objet rangé</option>`;
  _bastionRefreshDepositMax();
}
function _bastionRefreshDepositMax() {
  const gi = parseInt(document.getElementById('bas-dep-item')?.value);
  const qte = document.getElementById('bas-dep-qte');
  const info = document.getElementById('bas-dep-info');
  if (!qte) return;
  const maxQte = Math.max(0, Math.min(STORE.depositGroups[gi]?.totalQte || 0, _bastionCapacity(STORE.bastion) - _bastionInvCount(STORE.bastion)));
  qte.max = maxQte;
  qte.value = maxQte ? 1 : '';
  qte.disabled = !maxQte;
  const submit = document.querySelector('[data-action="_bastionDoDeposit"]');
  if (submit) submit.disabled = !maxQte;
  if (info) info.textContent = maxQte ? `(maximum : ${maxQte})` : '';
}

// bastionId : par défaut le Bastion affiché ; un dépôt groupé de Ma besace
// passe celui affiché à l'ouverture de sa confirmation (il a pu changer depuis).
async function _bastionChestTransfer(char, plan, { deposit = false, onSuccess, bastionId = STORE.bastionId, transferId = '' } = {}) {
  if (!bastionId || !canControlCharacter(char)) return;
  if (STORE.transferInProgress) return 'busy';
  STORE.transferInProgress = true;
  try {
    const result = await runDocsTransaction([
      { col: 'bastion', id: bastionId }, { col: 'characters', id: char.id },
    ], ([raw, freshChar]) => {
      if (!freshChar || !raw) throw new Error('Données du transfert introuvables.');
      if (!canControlCharacter(freshChar)) throw new BastionChestError('Ce personnage ne peut pas effectuer ce transfert.');
      if (bastionTransferApplied(raw, transferId)) {
        // Fiche locale reprise de la relecture, champs du transfert seulement
        // (une édition en cours des PV/PM n'est pas écrasée).
        const character = Object.fromEntries(['inventaire', 'equipement', 'statsBonus', 'inventoryHistory']
          .filter(key => key in freshChar).map(key => [key, freshChar[key]]));
        return { result: { character, message: deposit ? 'Dépôt enregistré.' : 'Retrait enregistré.' }, writes: [] };
      }
      const { bastion: b } = _normalizeBastionDoc(raw, bastionId);
      const change = plan(b, freshChar);
      return { result: change, writes: [
        { col: 'bastion', id: bastionId, data: change.bastionPatch || { coffre: b.coffre, historique: b.historique } },
        { col: 'characters', id: char.id, data: change.character },
      ] };
    });
    Object.assign(char, result.character);
    onSuccess?.();
    showNotif(result.message, 'success');
  } catch (error) {
    if (error instanceof BastionChestError) showNotif(error.message, 'error');
    else notifySaveError(error, error?.code === 'permission-denied' ? `${deposit ? 'Dépôt' : 'Retrait'} refusé : vérifie l’accès au Bastion et la mise à jour des règles du coffre.` : undefined);
  }
  finally { STORE.transferInProgress = false; }
}

async function _bastionDoDeposit(button) {
  if (button.dataset.bastionId !== STORE.bastionId) { showNotif('Le Bastion a changé. Rouvre le dépôt.', 'error'); return; }
  const charId = document.getElementById('bas-dep-char')?.value;
  const char = _eligibleChars().find(c => c.id === charId);
  const groupKey = STORE.depositGroups[parseInt(document.getElementById('bas-dep-item')?.value)]?.key;
  const amount = Number(document.getElementById('bas-dep-qte')?.value);
  if (!char || !groupKey || !Number.isSafeInteger(amount) || amount <= 0) { showNotif('Sélection invalide.', 'error'); return; }
  await _bastionDepositItem(char, groupKey, amount, () => { if (button.isConnected) closeModal(); });
}

// upTo (Ma besace) : la quantité demandée est un plafond, ramené dans la
// transaction à ce que l'inventaire et le coffre relus permettent encore.
// La modale garde la validation stricte de la quantité saisie.
async function _bastionDepositItem(char, groupKey, amount, onSuccess, { upTo = false, bastionId } = {}) {
  const id = newDocId('bastion'), actorUid = STATE.user?.uid || '', now = Date.now();
  return _bastionChestTransfer(char, (b, freshChar) => {
    const available = _bastionCapacity(b) - _bastionInvCount(b);
    let qty = amount;
    if (upTo) {
      const group = bastionDepositGroups(freshChar).find(entry => entry.key === groupKey);
      if (group) qty = Math.min(qty, group.totalQte);
      if (available >= 1) qty = Math.min(qty, available);
    }
    return planBastionDeposit({ bastion: b, character: { ...freshChar, id: char.id }, key: groupKey, amount: qty, available, actorUid, id, now });
  }, { deposit: true, onSuccess, transferId: id, ...(bastionId ? { bastionId } : {}) });
}

// Ma besace : « Déposer » ouvre une confirmation (objet, quantité). La ligne
// exacte et le Bastion visés sont figés à l'ouverture : un changement de
// personnage ou de Bastion pendant que la modale est ouverte ne les détourne pas.
function _bastionDepositFromBag(button) {
  const { bagDeposit, bastionId } = STORE;
  if (!button.isConnected || button.disabled || !bagDeposit || bagDeposit.bastionId !== bastionId || STORE.transferInProgress) return;
  const char = _bastionScopeChar();
  const group = bagDeposit.groups[Number(button.dataset.index)];
  if (!char || char.id !== bagDeposit.charId || !group) return;
  const room = _bastionCapacity(STORE.bastion) - _bastionInvCount(STORE.bastion);
  const max = Math.min(group.totalQte, room);
  if (max < 1) { showNotif('Coffre plein. Améliore l’Entrepôt.', 'error'); return; }
  const item = group.item;
  STORE.bagConfirm = { adventureId: STATE.adventure?.id, bastionId, char, key: group.key, max };
  openModal('Déposer au coffre', `<div class="bs-money">
    <div class="bs-item-choice">
      ${_itemThumb(item, _findShopItem(item.itemId))}
      <span class="bs-row-label"><b>${_esc(item.nom || 'Objet')}</b><small>${_esc(char.nom || '?')} · ${group.totalQte} en besace${item.rarete ? ` · ${_esc(item.rarete)}` : ''}</small></span>
    </div>
    ${max > 1 ? `<div class="bs-money-amount">
      <label for="bas-bag-qte">Quantité</label><span>Maximum : ${max}</span></div>
      <div class="bs-money-input">
        <div class="bs-amount"><input id="bas-bag-qte" type="number" min="1" max="${max}" value="1" inputmode="numeric" data-modal-initial-focus></div>
        <button type="button" class="bs-btn" data-action="_bastionBagDepositMax">Tout</button>
      </div>` : ''}
    <div class="bs-dialog-actions">
      <button type="button" class="bs-btn" data-action="_bastionCloseModal">Annuler</button>
      <button type="button" class="bs-btn is-primary" data-action="_bastionConfirmBagDeposit">Déposer</button>
    </div>
  </div>`, { subtitle: STORE.bastion?.nom || 'Bastion' });
}
function _bastionBagDepositMax() {
  const qte = document.getElementById('bas-bag-qte');
  if (qte && STORE.bagConfirm) qte.value = STORE.bagConfirm.max;
}
async function _bastionConfirmBagDeposit(button) {
  const pending = STORE.bagConfirm;
  if (!pending || STATE.adventure?.id !== pending.adventureId) { closeModal(); return; }
  const input = document.getElementById('bas-bag-qte');
  const amount = input ? Number(input.value) : 1;
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > pending.max) { showNotif(`Quantité entre 1 et ${pending.max}.`, 'error'); return; }
  const { adventureId, bastionId, char, key } = pending;
  button.disabled = true;
  try {
    const status = await _bastionDepositItem(char, key, amount, () => {
      STORE.bagConfirm = null;
      if (button.isConnected) closeModal();
      if (STATE.currentPage === 'bastion' && STATE.adventure?.id === adventureId && STORE.bastionId === bastionId && _bsGetTab() === 'coffre') _renderPage();
    }, { upTo: true, bastionId });
    if (status === 'busy') showNotif('Dépôt non envoyé : un autre transfert du coffre était en cours. Réessaie.', 'info');
  } finally { if (button.isConnected) button.disabled = false; }
}

async function _bastionDoWithdraw(coffreId) {
  const charId = document.getElementById('bas-wd-char')?.value;
  const char = _eligibleChars().find(c => c.id === charId);
  const qte = parseInt(document.getElementById('bas-wd-qte')?.value) || 0;
  if (!char || qte <= 0) { showNotif('Sélection invalide.', 'error'); return; }
  const id = newDocId('bastion'), actorUid = STATE.user?.uid || '', now = Date.now();
  await _bastionChestTransfer(char, (b, freshChar) => planBastionWithdraw({
    bastion: b, character: { ...freshChar, id: char.id }, entryId: coffreId, amount: qte, actorUid, id, now,
  }), { transferId: id });
}

// ══════════════════════════════════════════════════════════════════════════════
// ACTIONS — Éditeur de salles (MJ uniquement)
// ══════════════════════════════════════════════════════════════════════════════
function _bastionOpenCatalogEditor() {
  if (!STATE.isAdmin || !STORE.bastion) return;
  const b = STORE.bastion;
  const catalog = _getRoomCatalog(b);
  const rows = catalog.map(def => {
    const level = _roomNiveau(b, def.slug);
    const building = _roomBuilding(b, def.slug);
    const status = building ? 'Travaux en cours' : level > 0 ? `Niveau ${_roomLevelLabel(def, level)}` : 'À construire';
    const prices = def.unlimited ? `<small>+${def.capacitePerLevel || 10} places par niveau</small>`
      : def.niveaux.map((n, i) => `<span><small>${NIVEAU_LABEL[i + 1]}</small>${goldLabel(n.cout || 0)}<small>${plural(n.semaines || 1, 'période')}</small></span>`).join('');
    return `<button type="button" class="bs-plan" ${def.unlimited ? 'disabled' : `data-action="_bastionEditRoom" data-slug="${_esc(def.slug)}"`}>
      ${_roomSymbol(def)}
      <span class="bs-row-label"><b>${_esc(def.nom)}</b><small>${status}${def.isCustom ? ' · Personnalisée' : ''}</small></span>
      <span class="bs-plan-cost">${prices}</span>${def.unlimited ? '<small>Fixe</small>' : _bsIcon('edit')}
    </button>`;
  }).join('');
  openModal('Catalogue des salles', `<div class="bs-room-manager">
    <div class="bs-plan-tools">
      <label class="bs-search">${_bsIcon('search')}<input type="search" data-input="_bastionFindPlan" aria-label="Filtrer les plans" placeholder="Rechercher une salle…"></label>
      <button type="button" class="bs-btn is-primary" data-action="_bastionAddCustomRoom">${_bsIcon('plus')} Nouvelle salle</button>
    </div>
    <div class="bs-plans">${rows}</div>
    <p class="bs-no-match"${rows ? ' hidden' : ''}>Aucune salle trouvée.</p>
  </div>`, { subtitle: `${b.nom || 'Bastion'} · ${plural(catalog.length, 'plan')} · Coûts et durées par niveau` });
}

function _bastionFindPlan(el) {
  const panel = el.closest('.bs-room-manager');
  const term = _norm(el.value);
  const plans = panel.querySelectorAll('.bs-plan');
  let visible = 0;
  plans.forEach(plan => {
    plan.hidden = !_norm(plan.querySelector('.bs-row-label').textContent).includes(term);
    if (!plan.hidden) visible++;
  });
  panel.querySelector('.bs-no-match').hidden = visible > 0;
}


const BASTION_ROOM_TEMPLATES = {
  production: {
    label: 'Production',
    icon: '⚒️',
    nom: 'Atelier',
    emoji: '⚒️',
    desc: 'Produit des ressources utiles au groupe à chaque période.',
    color: '#f59e0b',
    niveaux: [
      { cout: 200, semaines: 1, renommee: 0, gainRenommee: 2, prod: { or: 20, items: [] }, bonus: '' },
      { cout: 500, semaines: 2, renommee: 20, gainRenommee: 4, prod: { or: 50, items: [] }, bonus: '' },
      { cout: 1500, semaines: 3, renommee: 50, gainRenommee: 6, prod: { or: 120, items: [] }, bonus: '' },
    ],
  },
  service: {
    label: 'Service',
    icon: '✨',
    nom: 'Salle de service',
    emoji: '✨',
    desc: 'Débloque une activité de soutien entre deux sessions.',
    color: '#7eb0ff',
    niveaux: [
      { cout: 200, semaines: 1, renommee: 0, gainRenommee: 2, prod: { or: 0, items: [] }, bonus: 'Service mineur disponible.' },
      { cout: 500, semaines: 2, renommee: 20, gainRenommee: 4, prod: { or: 0, items: [] }, bonus: 'Service amélioré.' },
      { cout: 1500, semaines: 3, renommee: 50, gainRenommee: 6, prod: { or: 0, items: [] }, bonus: 'Service majeur disponible.' },
    ],
  },
  stockage: {
    label: 'Stockage',
    icon: '📦',
    nom: 'Réserve',
    emoji: '📦',
    desc: 'Organise les ressources et sécurise les biens du Bastion.',
    color: '#22c38e',
    niveaux: [
      { cout: 150, semaines: 1, renommee: 0, gainRenommee: 1, prod: { or: 0, items: [] }, bonus: '+10 capacité de coffre.' },
      { cout: 400, semaines: 1, renommee: 15, gainRenommee: 3, prod: { or: 0, items: [] }, bonus: '+25 capacité de coffre.' },
      { cout: 1000, semaines: 2, renommee: 35, gainRenommee: 5, prod: { or: 0, items: [] }, bonus: '+50 capacité de coffre.' },
    ],
  },
  recrutement: {
    label: 'Recrutement',
    icon: '👥',
    nom: 'Quartier du personnel',
    emoji: '👥',
    desc: 'Permet d’accueillir, d’organiser et de valoriser le personnel.',
    color: '#b47fff',
    niveaux: [
      { cout: 250, semaines: 1, renommee: 0, gainRenommee: 2, prod: { or: 0, items: [] }, bonus: '1 contact recrutable.' },
      { cout: 650, semaines: 2, renommee: 25, gainRenommee: 4, prod: { or: 0, items: [] }, bonus: 'Réseau de recrutement fiable.' },
      { cout: 1600, semaines: 3, renommee: 55, gainRenommee: 6, prod: { or: 0, items: [] }, bonus: 'Personnel spécialisé plus facile à obtenir.' },
    ],
  },
};

function _bastionTemplate(kind = 'service') {
  return BASTION_ROOM_TEMPLATES[kind] || BASTION_ROOM_TEMPLATES.service;
}

function _bastionFillCreateRoomTemplate(kind = 'service') {
  const tpl = _bastionTemplate(kind);
  document.querySelectorAll('.bs-room-template').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.template === kind);
    btn.setAttribute('aria-pressed', btn.dataset.template === kind);
  });
  const setVal = (id, value) => {
    const el = document.getElementById(id);
    if (el) el.value = value ?? '';
  };
  setVal('bas-room-emoji', tpl.emoji);
  setVal('bas-room-nom', tpl.nom);
  setVal('bas-room-color', tpl.color);
  setVal('bas-room-desc', tpl.desc);
  tpl.niveaux.forEach((n, i) => {
    setVal(`bas-room-cout-${i}`, n.cout || 0);
    setVal(`bas-room-sem-${i}`, n.semaines || 1);
    setVal(`bas-room-prod-${i}`, n.prod?.or || 0);
    setVal(`bas-room-bonus-${i}`, n.bonus || '');
  });
}

function _bastionReadCreateRoom() {
  const nom = document.getElementById('bas-room-nom')?.value?.trim();
  if (!nom) return null;
  return _normalizeRoomDef({
    slug: '',
    isCustom: true,
    nom,
    emoji: document.getElementById('bas-room-emoji')?.value?.trim() || '🏠',
    color: document.getElementById('bas-room-color')?.value || '#7eb0ff',
    desc: document.getElementById('bas-room-desc')?.value?.trim() || '',
    niveaux: [0, 1, 2].map(i => ({
      cout: parseInt(document.getElementById(`bas-room-cout-${i}`)?.value) || 0,
      semaines: Math.max(1, parseInt(document.getElementById(`bas-room-sem-${i}`)?.value) || 1),
      renommee: i === 0 ? 0 : i === 1 ? 20 : 50,
      gainRenommee: i === 0 ? 2 : i === 1 ? 4 : 6,
      prod: { or: parseInt(document.getElementById(`bas-room-prod-${i}`)?.value) || 0, items: [] },
      bonus: document.getElementById(`bas-room-bonus-${i}`)?.value?.trim() || '',
    })),
  });
}

function _bastionCreateRoomHasChanges() {
  const room = _bastionReadCreateRoom();
  const tpl = _bastionTemplate('service');
  if (!room) return true;
  if (room.nom !== tpl.nom || room.emoji !== tpl.emoji || room.color !== tpl.color || room.desc !== tpl.desc) return true;
  return room.niveaux.some((n, i) => {
    const base = tpl.niveaux[i] || {};
    return n.cout !== (base.cout || 0)
      || n.semaines !== (base.semaines || 1)
      || n.prod.or !== (base.prod?.or || 0)
      || n.bonus !== (base.bonus || '');
  });
}

async function _bastionCancelCreateRoom() {
  if (_bastionCreateRoomHasChanges()) {
    const ok = await confirmModal('Abandonner la création de cette salle ?', {
      title: 'Création non enregistrée', confirmLabel: 'Abandonner', cancelLabel: 'Continuer la création',
    }).catch(() => false);
    if (!ok) return;
  }
  _bastionOpenCatalogEditor();
}

function _bastionAddCustomRoom() {
  if (!STATE.isAdmin) return;
  const tpl = _bastionTemplate('service');
  const levelRow = (n, i) => `
    <div class="bs-room-create-level">
      <strong>Niv. ${NIVEAU_LABEL[i + 1]}</strong>
      <label>Coût<input type="number" class="input-field" id="bas-room-cout-${i}" value="${n.cout || 0}" min="0"></label>
      <label>Périodes<input type="number" class="input-field" id="bas-room-sem-${i}" value="${n.semaines || 1}" min="1"></label>
      <label>Or / période<input type="number" class="input-field" id="bas-room-prod-${i}" value="${n.prod?.or || 0}" min="0"></label>
      <label class="bs-room-create-bonus">Bonus
        <input type="text" class="input-field" id="bas-room-bonus-${i}" value="${_esc(n.bonus || '')}" placeholder="ex: permet de...">
      </label>
    </div>`;

  openModal('Nouvelle salle', `
    <div class="bs-room-create">
      <div class="bs-room-create-templates" aria-label="Modèles rapides">
        ${Object.entries(BASTION_ROOM_TEMPLATES).map(([key, item]) => `
          <button type="button" class="bs-room-template${key === 'service' ? ' active' : ''}" aria-pressed="${key === 'service'}" data-action="_bastionPickRoomTemplate" data-template="${key}">
            ${_bsIcon({ production: 'coins', service: 'tools', stockage: 'chest', recrutement: 'users' }[key])}
            <strong>${_esc(item.label)}</strong>
          </button>`).join('')}
      </div>
      <div class="bs-room-create-card">
        <div class="bs-room-create-id">
          <label>Icône<input type="text" class="input-field" id="bas-room-emoji" value="${_esc(tpl.emoji)}" maxlength="12"></label>
          <label>Nom<input type="text" class="input-field" id="bas-room-nom" value="${_esc(tpl.nom)}" placeholder="Nom de la salle"></label>
          <label>Couleur<input type="color" class="input-field" id="bas-room-color" value="${tpl.color}"></label>
        </div>
        <label>Description
          <textarea class="input-field" id="bas-room-desc" rows="3" placeholder="Ce que cette salle apporte au Bastion...">${_esc(tpl.desc)}</textarea>
        </label>
      </div>
      <div class="bs-room-create-levels">
        ${tpl.niveaux.map(levelRow).join('')}
      </div>
      <div class="bs-dialog-actions">
        <button type="button" class="bs-link" data-action="_bastionCancelCreateRoom">${_bsIcon('back')} Catalogue</button>
        <button type="button" class="bs-btn is-primary" data-modal-save data-action="_bastionCreateCustomRoom">Créer la salle</button>
      </div>
    </div>
  `, { subtitle: 'Choisis un modèle puis adapte les coûts et les bonus.' });
}

function _isRoomEditorCurrent(def) {
  if (def && STORE.roomEditor?.id === STORE.bastionId && STORE.roomEditor.revision === _periodRevision(def)) return true;
  showNotif('Cette salle a changé. Rouvre son plan avant de la modifier.', 'info');
  return false;
}

// Ne met à jour que le catalogue : un transfert ou une nouvelle quête ne doit
// jamais être remplacé par le contenu du formulaire ouvert plus tôt.
async function _writeRoomCatalog(fields, message) {
  const before = STORE.bastion;
  if (!await _commitBastionUpdate(before, fields) || STORE.bastionId !== before.id || STATE.currentPage !== 'bastion') return;
  if (STORE.bastion === before) {
    STORE.bastion = { ...before, ...fields };
    _renderPage();
  }
  if (document.querySelector('.bs-room-editor, .bs-room-create')) _bastionOpenCatalogEditor();
  showNotif(message, 'success');
}

async function _bastionCreateCustomRoom() {
  if (!STATE.isAdmin || STORE.addingCustomRoom || !STORE.bastion) return;
  const invalid = document.querySelector('.bs-room-create input:invalid');
  if (invalid) { invalid.reportValidity(); return; }
  const newRoomData = _bastionReadCreateRoom();
  if (!newRoomData) {
    showNotif('Le nom de la salle est requis.', 'error');
    return;
  }
  const current = STORE.bastion || _defaultBastion();
  const existingSlugs = new Set(_getRoomCatalog(current).map(room => room.slug));
  const slugBase = `custom_${Date.now().toString(36)}`;
  let slug = slugBase;
  let suffix = 2;
  while (existingSlugs.has(slug)) slug = `${slugBase}_${suffix++}`;
  const newRoom = _normalizeRoomDef({ ...newRoomData, slug, isCustom: true });
  STORE.addingCustomRoom = true;
  try {
    await _writeRoomCatalog({ roomCatalog: [..._getRoomCatalog(current), newRoom] }, 'Salle créée.');
  } finally {
    STORE.addingCustomRoom = false;
  }
}

async function _bastionDeleteCustomRoom(slug) {
  if (!STATE.isAdmin) return;
  const { bastionId } = STORE;
  if (!slug.startsWith('custom_')) return;
  const def = _getRoomDef(slug);
  if (!_isRoomEditorCurrent(def)) return;
  const ok = await confirmModal(`Retirer « ${def.nom} » du catalogue ? Cette action est définitive.`, {
    title: 'Supprimer la salle', confirmLabel: 'Supprimer', cancelLabel: 'Annuler',
  }).catch(() => false);
  if (!ok || bastionId !== STORE.bastionId || !_isRoomEditorCurrent(_getRoomDef(slug))) return;
  const b = STORE.bastion;
  if (_roomNiveau(b, slug) || _roomBuilding(b, slug) || _roomInvestmentAvailable(b, slug) > 0) {
    showNotif('Une salle construite, en chantier ou financée ne peut pas être retirée du catalogue.', 'info');
    return;
  }
  await _writeRoomCatalog({
    roomCatalog: _getRoomCatalog(b).filter(r => r.slug !== slug),
    customRooms: (b.customRooms || []).filter(r => r.slug !== slug),
  }, 'Salle supprimée.');
}

function _bastionEditRoom(slug) {
  if (!STATE.isAdmin) return;
  const def = _getRoomDef(slug);
  if (!def || def.unlimited) return;
  STORE.roomEditor = { id: STORE.bastionId, revision: _periodRevision(def) };

  // Buffer module-local de production items en cours d'édition (par niveau)
  // Chaque entrée : { shopItemId?, nom, emoji, q }
  STORE.editingItems = [0, 1, 2].map(i => {
    const items = def.niveaux[i]?.prod?.items || [];
    return items.map(it => ({ ...it }));
  });
  // Reset filtres du picker (catégorie + recherche) pour chaque ouverture
  [0, 1, 2].forEach(i => { STORE.pickerFilters[i] = { open: false, cat: 'all', search: '' }; });

  const niveauForm = (i) => {
    const n = def.niveaux[i] || {};
    const itemCount = (n.prod?.items || []).reduce((sum, item) => sum + (parseInt(item.q) || 1), 0);
    return `
      <details class="bs-edit-niv" name="bs-room-levels" ${i === 0 ? 'open' : ''}>
        <summary>
          <span class="bs-edit-niv-title">Niveau ${NIVEAU_LABEL[i + 1]}</span>
          <span class="bs-edit-niv-summary">
            <span>${goldLabel(n.cout || 0)}</span>
            <span>${plural(n.semaines || 1, 'période')}</span>
            ${n.prod?.or > 0 ? `<span>+${goldLabel(n.prod.or)}</span>` : ''}
            ${itemCount > 0 ? `<span>${plural(itemCount, 'objet')}</span>` : ''}
          </span>
        </summary>
        <div class="bs-edit-niv-grid">
          <label>Coût en or<input min="0" type="number" required class="input-field" id="ed-cout-${i}" value="${n.cout || 0}"></label>
          <label>Périodes<input type="number" required class="input-field" id="ed-sem-${i}" value="${n.semaines || 1}" min="1"></label>
          <label>Or / période<input type="number" required class="input-field" id="ed-prodor-${i}" value="${n.prod?.or || 0}" min="0"></label>
          ${slug === 'entrepot' ? `<label>Capacité coffre<input type="number" class="input-field" id="ed-cap-${i}" value="${n.capacite || 50}" min="20"></label>` : ''}
        </div>
        <div class="bs-edit-full">
          <span>Objets par période</span>
          <div id="ed-items-list-${i}" class="bs-items-list"></div>
          <div class="bs-items-picker" id="ed-items-picker-${i}"></div>
        </div>
        <label class="bs-edit-full">Bonus passif (texte libre)
          <textarea class="input-field" id="ed-bonus-${i}" rows="2">${_esc(n.bonus || '')}</textarea>
        </label>
        <label class="bs-edit-full">Application du bonus
          <select class="input-field" id="ed-application-${i}">
            <option value="session"${n.application !== 'auto' ? ' selected' : ''}>À réclamer en session</option>
            <option value="auto"${n.application === 'auto' ? ' selected' : ''}>Automatique</option>
          </select>
        </label>
      </details>`;
  };

  openModal(def.nom, `
    <div class="bs-room-editor bs-edit-form">
      <div class="bs-room-editor-layout">
        <aside class="bs-room-editor-identity">
          <h3>Identité</h3>
          <div class="bs-edit-id-row">
            <label>Icône<input type="text" class="input-field" id="ed-emoji" value="${_esc(def.emoji || '')}" maxlength="12"></label>
            <label>Couleur<input type="color" class="input-field" id="ed-color" value="${_esc(def.color || '#888888')}"></label>
          </div>
          <label>Nom<input type="text" class="input-field" id="ed-nom" value="${_esc(def.nom)}" required></label>
          <label>Description<textarea class="input-field" id="ed-desc" rows="5">${_esc(def.desc)}</textarea></label>
        </aside>
        <section class="bs-room-editor-levels">
          <h3>Construction et production</h3>
          ${[0, 1, 2].map(niveauForm).join('')}
        </section>
      </div>
      <div class="bs-dialog-actions">
        <button type="button" class="bs-link" data-action="_bastionReturnToCatalog" data-slug="${_esc(slug)}">${_bsIcon('back')} Catalogue</button>
        ${def.isCustom
          ? `<button type="button" class="bs-btn is-danger" data-action="_bastionDeleteCustomRoom" data-slug="${_esc(slug)}">${_bsIcon('trash')} Supprimer</button>`
          : `<button type="button" class="bs-btn" data-action="_bastionResetRoom" data-slug="${_esc(slug)}">Rétablir par défaut</button>`}
        <button type="button" class="bs-btn is-primary" data-modal-save data-action="_bastionSaveRoom" data-slug="${_esc(slug)}">Enregistrer</button>
      </div>
    </div>
  `, { subtitle: def.isCustom ? 'Salle personnalisée' : 'Catalogue des salles' });
  [0, 1, 2].forEach(_renderItemPicker);
}

function _bastionEditorHasChanges(slug) {
  const def = _getRoomDef(slug);
  if (!def || !document.getElementById('ed-nom')) return false;
  if ((document.getElementById('ed-nom')?.value?.trim() || '') !== (def.nom || '')) return true;
  if ((document.getElementById('ed-emoji')?.value?.trim() || '') !== (def.emoji || '')) return true;
  if ((document.getElementById('ed-color')?.value || '') !== (def.color || '#888888').toLowerCase()) return true;
  if ((document.getElementById('ed-desc')?.value?.trim() || '') !== (def.desc || '')) return true;
  return [0, 1, 2].some(i => {
    const n = def.niveaux[i] || {};
    const items = (n.prod?.items || []).map(it => ({
      shopItemId: it.shopItemId || null,
      nom: it.nom || '?', emoji: it.emoji || '📦', q: parseInt(it.q) || 1,
    }));
    const editingItems = (STORE.editingItems[i] || []).map(it => ({
      shopItemId: it.shopItemId || null,
      nom: it.nom || '?', emoji: it.emoji || '📦', q: parseInt(it.q) || 1,
    }));
    return (parseInt(document.getElementById(`ed-cout-${i}`)?.value) || 0) !== (parseInt(n.cout) || 0)
      || (parseInt(document.getElementById(`ed-sem-${i}`)?.value) || 1) !== (parseInt(n.semaines) || 1)
      || (parseInt(document.getElementById(`ed-prodor-${i}`)?.value) || 0) !== (parseInt(n.prod?.or) || 0)
      || (document.getElementById(`ed-bonus-${i}`)?.value?.trim() || '') !== (n.bonus || '')
      || (document.getElementById(`ed-application-${i}`)?.value || 'session') !== (n.application === 'auto' ? 'auto' : 'session')
      || JSON.stringify(editingItems) !== JSON.stringify(items);
  });
}

async function _bastionReturnToCatalog(slug) {
  if (_bastionEditorHasChanges(slug)) {
    const ok = await confirmModal('Abandonner les modifications de cette salle ?', {
      title: 'Modifications non enregistrées', confirmLabel: 'Abandonner', cancelLabel: 'Continuer l’édition',
    }).catch(() => false);
    if (!ok) return;
  }
  _bastionOpenCatalogEditor();
}

// Une seule ouverture charge la boutique. La saisie ne remplace jamais le champ actif.
async function _bastionPickProduction(i) {
  const editing = STORE.editingItems;
  const filter = STORE.pickerFilters[i];
  filter.open = !filter.open;
  _renderItemPicker(i);
  if (!filter.open) return;
  if (!STORE.shopItemsCache || !STORE.shopCatsCache) {
    try { await _loadShopItems(); }
    catch (err) {
      console.warn('[bastion] production', err);
      filter.open = false;
      if (editing === STORE.editingItems) showNotif('Boutique indisponible. Réessaie dans un instant.', 'error');
    }
    if (editing !== STORE.editingItems || !document.getElementById(`ed-items-picker-${i}`)) return;
    _renderItemPicker(i);
  }
  document.getElementById(`ed-items-search-${i}`)?.focus();
}

function _renderItemPicker(i) {
  const list = document.getElementById(`ed-items-list-${i}`);
  const picker = document.getElementById(`ed-items-picker-${i}`);
  if (!list || !picker) return;
  const filter = STORE.pickerFilters[i];
  list.innerHTML = STORE.editingItems[i].map((it, idx) => {
    const item = _findShopItem(it.shopItemId);
    return `<div class="bs-item-row">
      ${_itemThumb(it, item)}
      <span class="bs-row-label"><b>${_esc(item?.nom || it.nom)}</b>${it.shopItemId ? '' : '<small>Hors boutique</small>'}</span>
      <input type="number" class="input-field" value="${Number(it.q) || 1}" min="1" required
        aria-label="Quantité de ${_esc(it.nom)}" data-change="_bastionEditItemQty" data-i="${i}" data-idx="${idx}">
      <button type="button" class="bs-btn" data-action="_bastionRemoveItem" data-i="${i}" data-idx="${idx}" aria-label="Retirer ${_esc(it.nom)}">${_bsIcon('close')}</button>
    </div>`;
  }).join('');
  picker.innerHTML = `<button type="button" class="bs-link" data-action="_bastionPickProduction" data-i="${i}" aria-expanded="${filter.open}">
    ${filter.open ? _bsIcon('close') + ' Fermer le catalogue' : _bsIcon('plus') + ' Choisir dans la boutique'}</button>`;
  if (!filter.open) return;
  if (!STORE.shopItemsCache || !STORE.shopCatsCache) {
    picker.insertAdjacentHTML('beforeend', skeletonHtml(2));
    return;
  }
  const opts = STORE.shopCatsCache.map(cat => `<option value="${_esc(cat.id)}"${cat.id === filter.cat ? ' selected' : ''}>${_esc(cat.nom)}</option>`);
  picker.insertAdjacentHTML('beforeend', `<div class="bs-pick-filters">
      <input type="search" class="input-field" id="ed-items-search-${i}" aria-label="Rechercher dans la boutique" placeholder="Nom de l’objet…" value="${_esc(filter.search)}" data-input="_bastionSetPickerSearch" data-i="${i}">
      <select class="input-field" data-change="_bastionSetPickerCat" data-i="${i}" aria-label="Catégorie">
        <option value="all">Toutes catégories</option>${opts.join('')}
        <option value="none"${filter.cat === 'none' ? ' selected' : ''}>Sans catégorie</option>
      </select>
      <input type="number" min="1" class="input-field" id="ed-items-q-${i}" value="1" aria-label="Quantité à ajouter">
    </div><div class="bs-pick-results" id="ed-items-results-${i}"></div>`);
  _updateProductionResults(i);
}

function _updateProductionResults(i, more = false) {
  const panel = document.getElementById(`ed-items-results-${i}`);
  if (!panel) return;
  const filter = STORE.pickerFilters[i];
  const term = _norm(filter.search);
  const items = STORE.shopItemsCache.filter(it => (filter.cat === 'all'
    || (filter.cat === 'none' ? !_findShopCat(it.categorieId) : it.categorieId === filter.cat))
    && _norm(it.nom).includes(term));
  const pageSize = 30;
  const start = more ? panel.querySelectorAll('[data-id]').length : 0;
  if (!more) { panel.replaceChildren(); panel.scrollTop = 0; }
  const rows = items.slice(start, start + pageSize).map(it =>
    `<button type="button" class="bs-item-choice" data-action="_bastionAddShopItem" data-i="${i}" data-id="${_esc(it.id)}">
      ${_itemThumb(it, it)}
      <span class="bs-row-label"><b>${_esc(it.nom)}</b><small>${_esc(_findShopCat(it.categorieId)?.nom || 'Sans catégorie')}</small></span>
      ${_bsIcon('plus')}</button>`).join('');
  panel.querySelector('.bs-link')?.remove();
  panel.insertAdjacentHTML('beforeend', rows || '<p class="bs-no-match">Aucun objet trouvé.</p>');
  if (items.length > start + pageSize) panel.insertAdjacentHTML('beforeend', `<button type="button" class="bs-link"
    data-action="_bastionMoreProduction" data-i="${i}">Afficher la suite · ${items.length - start - pageSize} restants</button>`);
}

function _bastionSetPickerCat(i, val) {
  STORE.pickerFilters[i].cat = val;
  _updateProductionResults(i);
}
function _bastionSetPickerSearch(i, val) {
  STORE.pickerFilters[i].search = val;
  _updateProductionResults(i);
}

function _bastionAddShopItem(i, id) {
  const field = document.getElementById(`ed-items-q-${i}`);
  if (!field?.reportValidity()) return;
  const q = Number(field.value) || 1;
  if (!Number.isSafeInteger(q) || q < 1) return;
  const shopItem = _findShopItem(id);
  if (!shopItem) { showNotif('Article introuvable.', 'error'); return; }
  // Si déjà présent → cumul de la quantité
  const existing = STORE.editingItems[i].find(it => it.shopItemId === id);
  if (existing) {
    existing.q = (parseInt(existing.q) || 1) + q;
  } else {
    STORE.editingItems[i].push({
      shopItemId: id,
      nom: shopItem.nom || '?',
      emoji: shopItem.icone || shopItem.emoji || '📦',
      q,
    });
  }
  STORE.pickerFilters[i].open = false;
  _renderItemPicker(i);
  document.getElementById(`ed-items-picker-${i}`)?.querySelector('button')?.focus();
}

function _bastionRemoveItem(i, idx) {
  STORE.editingItems[i].splice(idx, 1);
  _renderItemPicker(i);
}
function _bastionEditItemQty(i, idx, val) {
  const q = parseInt(val) || 1;
  if (STORE.editingItems[i][idx]) STORE.editingItems[i][idx].q = Math.max(1, q);
}

async function _bastionSaveRoom(slug) {
  if (!STATE.isAdmin) return;
  const sourceDef = _getRoomDef(slug);
  if (!_isRoomEditorCurrent(sourceDef)) return;
  const invalid = document.querySelector('.bs-room-editor input:invalid');
  if (invalid) {
    const group = invalid.closest('details');
    if (group) group.open = true;
    invalid.reportValidity();
    return;
  }

  const override = {
    nom:   document.getElementById('ed-nom')?.value?.trim() || '',
    emoji: document.getElementById('ed-emoji')?.value?.trim() || '',
    color: document.getElementById('ed-color')?.value || '',
    desc:  document.getElementById('ed-desc')?.value?.trim() || '',
    niveaux: [0, 1, 2].map(i => {
      // Items proviennent du buffer STORE.editingItems (alimenté par le picker shop)
      const items = (STORE.editingItems[i] || []).map(it => ({
        shopItemId: it.shopItemId || null,
        nom: it.nom || '?',
        emoji: it.emoji || '📦',
        q: parseInt(it.q) || 1,
      })).filter(it => it.q > 0);
      const ov = {
        cout:         parseInt(document.getElementById(`ed-cout-${i}`)?.value) || 0,
        semaines:     parseInt(document.getElementById(`ed-sem-${i}`)?.value) || 1,
        prod:         { or: parseInt(document.getElementById(`ed-prodor-${i}`)?.value) || 0, items },
        bonus:        document.getElementById(`ed-bonus-${i}`)?.value?.trim() || '',
        application:  document.getElementById(`ed-application-${i}`)?.value === 'auto' ? 'auto' : 'session',
      };
      const cap = document.getElementById(`ed-cap-${i}`);
      if (cap) ov.capacite = parseInt(cap.value) || 0;
      return { ...(sourceDef?.niveaux?.[i] || {}), ...ov };
    }),
  };

  const b = { ...STORE.bastion };
  const catalog = _getRoomCatalog(b);
  const current = catalog.find(r => r.slug === slug) || { slug, isCustom: slug.startsWith('custom_') };
  const nextRoom = _normalizeRoomDef({
    ...current,
    ...override,
    slug,
    isCustom: current.isCustom ?? slug.startsWith('custom_'),
  });
  b.roomCatalog = catalog.some(r => r.slug === slug)
    ? catalog.map(r => r.slug === slug ? nextRoom : r)
    : [...catalog, nextRoom];
  await _writeRoomCatalog({ roomCatalog: b.roomCatalog }, 'Salle mise à jour.');
}

async function _bastionResetRoom(slug) {
  if (!STATE.isAdmin) return;
  const { bastionId } = STORE;
  const def = DEFAULT_ROOM_CATALOG.find(r => r.slug === slug);
  if (!def || !_isRoomEditorCurrent(_getRoomDef(slug))) return;
  const ok = await confirmModal(`Rétablir les coûts, productions et bonus d’origine de « ${def.nom} » ?`, {
    title: 'Rétablir les valeurs par défaut', confirmLabel: 'Rétablir', cancelLabel: 'Annuler',
  }).catch(() => false);
  if (!ok || bastionId !== STORE.bastionId || !_isRoomEditorCurrent(_getRoomDef(slug))) return;
  const b = STORE.bastion;
  await _writeRoomCatalog({
    roomCatalog: _getRoomCatalog(b).map(r => r.slug === slug ? _normalizeRoomDef(_clone(def)) : r),
    catalogOverrides: { ...(b.catalogOverrides || {}), [slug]: null },
  }, 'Valeurs par défaut rétablies.');
}

// ══════════════════════════════════════════════════════════════════════════════
// ACTIONS — Personnel (employés du bastion)
// b.personnel = [{ id, nom, role, salaire, bonus, hiredAtWeek }]
// Les salaires sont débités du trésor à chaque "Passer la semaine".
// ══════════════════════════════════════════════════════════════════════════════
function _employeeAvatar(employee, candidate) {
  const roster = getCachedCollection('npcs') || STORE.npcsCache;
  const npc = candidate || (roster ? roster.find(n => n.id === employee.npcId) : _feeds.staff?.get(employee.npcId));
  const photo = npc?.portraits?.find?.(p => p.id === npc.activePortraitId)?.imageUrl || npc?.imageUrl || npc?.photo;
  return characterAvatarHtml({ nom: employee.nom, photo }, { size: 36, radius: '50%', border: '0' });
}

function _employeeRow(employee, canManage) {
  const role = employee.role || 'Employé';
  return `<div class="bs-employee">
    <span data-bs-employee="${_esc(employee.id)}">${_employeeAvatar(employee)}</span>
    <div class="bs-row-label"><b>${_esc(employee.nom || 'Sans nom')}</b><small>${_esc(role)}${employee.bonus ? ` · ${_esc(employee.bonus)}` : ''}</small></div>
    <span class="bs-salary">${goldLabel(employee.salaire || 0)}<small>par période</small></span>
    ${canManage ? `<button type="button" class="bs-btn is-danger" data-action="_bastionFireEmployee" data-id="${_esc(employee.id)}">Renvoyer</button>` : ''}
  </div>`;
}

// Seuls les portraits employés et visibles sont nécessaires. On remplit leur
// emplacement en place pour ne pas déplacer la liste ni interrompre la saisie.
function _staffPortraits() {
  if (getCachedCollection('npcs') || STORE.npcsCache) return;
  const feeds = _feeds;
  const staff = feeds.staff ||= new Map();
  const employees = STORE.bastion?.personnel || [];
  const visible = new Set([...document.querySelectorAll('[data-bs-employee]')].map(el => el.dataset.bsEmployee));
  for (const employee of employees) {
    const id = employee.npcId;
    if (!id || staff.has(id) || !visible.has(employee.id)) continue;
    staff.set(id, null);
    void getDocDataSilent('npcs', id).then(npc => {
      if (!npc || feeds !== _feeds || STATE.currentPage !== 'bastion') return;
      staff.set(id, npc);
      for (const el of document.querySelectorAll('[data-bs-employee]')) {
        const match = STORE.bastion?.personnel?.find(e => e.id === el.dataset.bsEmployee && e.npcId === id);
        if (match) el.innerHTML = _employeeAvatar(match);
      }
    }).catch(err => console.warn('[bastion] portrait', err));
  }
}

function _bastionOpenPersonnel() {
  const b = STORE.bastion;
  if (!b) return;
  const people = b.personnel || [];
  const groups = _getRoomCatalog(b).filter(def => !def.unlimited && _roomNiveau(b, def.slug));
  const other = people.filter(e => !groups.some(def => def.slug === e.roomSlug));
  const vacancies = groups.reduce((sum, def) => sum + _roomNiveau(b, def.slug), 0) - people.length + other.length;
  openModal('Personnel du Bastion', `<div class="bs-staff-list">
    <div class="bs-staff-summary"><span>${plural(people.length,'employé')} · ${plural(Math.max(0,vacancies),'poste libre','postes libres')}</span>
      <b>${goldLabel(_periodView(b).wages)} par période</b>
    </div>
    ${groups.map(def => _renderRoomPersonnel(def, b, true)).join('')}
    ${other.length ? `<section class="bs-staff"><h3>Sans affectation</h3>${other.map(e => _employeeRow(e, STATE.isAdmin)).join('')}</section>` : ''}
    ${!groups.length && !people.length ? '<p>La première salle construite débloquera des postes.</p>' : ''}
  </div>`);
  _staffPortraits();
}

async function _bastionOpenHire(roomSlug) {
  if (!STATE.isAdmin) return;
  if (!roomSlug) { showNotif('Aucune salle ciblée.', 'error'); return; }
  const def = _getRoomDef(roomSlug);
  if (!def) return;
  if (def.unlimited) { showNotif('L\'Entrepôt n\'accueille pas de personnel.', 'error'); return; }
  const curNiv = _roomNiveau(STORE.bastion, roomSlug);
  if (curNiv <= 0) { showNotif('Construis cette salle d\'abord.', 'error'); return; }
  const assigned = (STORE.bastion?.personnel || []).filter(e => e.roomSlug === roomSlug).length;
  if (assigned >= curNiv) { showNotif(`${def.nom} est plein (${assigned}/${curNiv}).`, 'error'); return; }

  const before = STORE.bastion;
  const current = _feeds;
  try {
    // Réutiliser le catalogue en mémoire ou cibler l'activité. Ne pas amorcer
    // tous les PNJ de l’aventure simplement pour remplir une place.
    const candidates = await loadCollectionWhere('npcs', 'activites', 'array-contains', roomSlug, {
      preferQuery: true, throwOnError: true,
    });
    const occupied = new Set((before.personnel || []).map(e => e.npcId));
    const free = candidates.filter(n => n.recrutable !== false && !occupied.has(n.id));
    const config = free.some(n => n.affinite?.mode === 'valeur')
      ? await getDocData('npc_affinites', 'npc_affinite_seuils') : null;
    if (current !== _feeds || STATE.currentPage !== 'bastion' || STORE.bastionId !== before.id) return;
    STORE.hireNpcsCache = free.filter(n => npcRecruitable(n, config || undefined))
      .sort((a,b) => (a.nom || '').localeCompare(b.nom || '', 'fr'));
  } catch (err) {
    console.warn('[bastion] candidats', err);
    showNotif('Impossible de charger les candidats. Réessaie dans un instant.', 'error');
    return;
  }
  const eligible = STORE.hireNpcsCache;
  const title = `Recrutement · ${def.nom}`;
  if (!eligible.length) {
    openModal(title, `<div class="bs-no-match">
      <strong>Aucun candidat disponible.</strong>
      <p>Un PNJ doit être allié au groupe, recrutable, sans autre poste dans ce Bastion et formé à l’activité « ${_esc(def.nom)} ».</p>
    </div>`);
    return;
  }

  const wage = (before.personnel || []).reduce((total, e) => total + (Number(e.salaire) || 0), 0);
  openModal(title, `<div class="bs-staff-list">
    <div class="bs-hire-cards">
      ${eligible.map(n => `<button type="button" class="bs-hire-card" data-action="_bastionSelectHireCard" data-id="${_esc(n.id)}" aria-pressed="false">
        ${_employeeAvatar({ nom: n.nom }, n)}
        <span class="bs-row-label"><b>${_esc(n.nom || 'Sans nom')}</b><small>${_esc([n.role, n.passif].filter(Boolean).join(' · ') || 'Allié')}</small></span>
        <span class="bs-salary">${goldLabel(n.salaireSuggere || 0)}<small>par période</small></span>
      </button>`).join('')}
    </div>
    <div class="bs-hire-cost">Salaires par période <b id="bs-hire-total" data-base="${wage}">${goldLabel(wage)}</b></div>
    <div class="bs-dialog-actions">
      <button type="button" class="bs-btn" data-action="_bastionCloseModal">Annuler</button>
      <button type="button" class="bs-btn is-primary" id="bs-hire-submit" data-bastion-id="${_esc(before.id)}"
        data-room="${_esc(roomSlug)}" data-action="_bastionDoHire" disabled>Embaucher</button>
    </div>
  </div>`, { subtitle: `${assigned} / ${curNiv} postes occupés` });
}

function _bastionSelectHireCard(npcId) {
  const npc = STORE.hireNpcsCache?.find(n => n.id === npcId);
  const btn = document.getElementById('bs-hire-submit');
  if (!npc || !btn) return;
  document.querySelectorAll('.bs-hire-card').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.id === npcId)));
  btn.disabled = false;
  btn.dataset.npc = npcId;
  const total = document.getElementById('bs-hire-total');
  total.textContent = `${goldLabel(total.dataset.base)} → ${goldLabel(Number(total.dataset.base) + (Number(npc.salaireSuggere) || 0))}`;
}


async function _bastionDoHire(btn) {
  if (STORE.hireInProgress || !STATE.isAdmin) return;
  const before = STORE.bastion;
  const { npc: npcId, room: roomSlug, bastionId } = btn.dataset;
  if (!npcId || !roomSlug || !before || before.id !== bastionId) return;
  const npc = (STORE.hireNpcsCache || []).find(n => n.id === npcId);
  if (!npc) { showNotif('PNJ introuvable.', 'error'); return; }
  // Sécurité : revérifier slot libre + critères (race possible si plusieurs MJs)
  const def = _getRoomDef(roomSlug);
  const curNiv = _roomNiveau(STORE.bastion, roomSlug);
  const assigned = (STORE.bastion?.personnel || []).filter(e => e.roomSlug === roomSlug).length;
  if (assigned >= curNiv) { showNotif(`${def?.nom || 'Salle'} pleine.`, 'error'); return; }
  if (before.personnel?.some(e => e.npcId === npcId)) {
    showNotif('Ce personnage est déjà employé au Bastion.', 'info');
    return;
  }
  STORE.hireInProgress = true;
  const b = { ...before };
  b.personnel = [...(b.personnel || []), {
    id:       `emp_${Date.now().toString(36)}`,
    nom:      npc.nom || '?',
    role:     npc.role || '',
    salaire:  Math.max(0, parseInt(npc.salaireSuggere, 10) || 0),
    bonus:    npc.passif || '',
    npcId,
    roomSlug,
    hiredAtWeek: b.semaine || 1,
  }];
  _addHistorique(b, 'hire', `${npc.nom || '?'} rejoint ${def?.nom || 'le bastion'}`);
  try {
    (_feeds.staff ||= new Map()).set(npcId, npc);
    if (!await _commitBastionUpdate(before, { personnel: b.personnel, historique: b.historique })) return;
    closeModal();
    showNotif(`✓ ${npc.nom} affecté à ${def?.nom || 'la salle'}.`, 'success');
  } finally {
    STORE.hireInProgress = false;
  }
}

async function _bastionFireEmployee(empId) {
  if (!STATE.isAdmin) return;
  const before = STORE.bastion;
  const emp = (before?.personnel || []).find(e => e.id === empId);
  if (!emp) return;
  const ok = await confirmModal(`Renvoyer ${emp.nom} ?`, {
    title: 'Renvoyer un employé', confirmLabel: 'Renvoyer', cancelLabel: 'Annuler',
  }).catch(() => false);
  if (!ok || before !== STORE.bastion) return;
  const b = { ...before };
  b.personnel = (b.personnel || []).filter(e => e.id !== empId);
  _addHistorique(b, 'fire', `${emp.nom || '?'} quitte le Bastion`);
  if (!await _commitBastionUpdate(before, { personnel: b.personnel, historique: b.historique })) return;
  closeModal();
  showNotif(`${emp.nom} a quitté le bastion.`, 'success');
}

// ══════════════════════════════════════════════════════════════════════════════
// EXPORT JSON — backup du bastion
// ══════════════════════════════════════════════════════════════════════════════
// ══════════════════════════════════════════════════════════════════════════════
// PRÉVISUALISATION MJ — projette l'état dans N semaines sans rien modifier
// ══════════════════════════════════════════════════════════════════════════════
function _bastionOpenPreview() {
  const b = STORE.bastion;
  if (!b) return;
  openModal('Prévisions du Bastion', `
    <div class="bs-forecast" data-bastion="${_esc(b.id)}">
      <label>Simuler <input type="number" class="input-field" id="bs-preview-n" value="4" min="1" max="52" data-input="_bastionRunPreview"> périodes</label>
      <p class="bs-forecast-note">Les travaux déjà engagés sont inclus. Rien ne sera enregistré.</p>
      <div id="bs-preview-result" aria-live="polite"></div>
    </div>`);
  _bastionRunPreview();
}

function _bastionRunPreview() {
  const n = Number(document.getElementById('bs-preview-n')?.value);
  const out = document.getElementById('bs-preview-result');
  const start = STORE.bastion;
  if (!out || !start || out.closest('.bs-forecast')?.dataset.bastion !== start.id) return;
  if (!Number.isInteger(n) || n < 1 || n > 52) {
    out.textContent = 'Choisis un nombre entier de 1 à 52.';
    return;
  }
  let b = start;
  let used = _bastionInvCount(b);
  let outstanding = 0;
  let earned = 0;
  let paid = 0;
  const rows = [];
  for (let i = 0; i < n; i++) {
    const next = _periodView(b);
    earned += next.earned;
    paid += next.paid;
    outstanding += next.unpaid;
    used += next.quantity;
    b = { ...b, salles: next.salles, or: next.or, semaine: next.semaine };
    const capacity = _bastionCapacity(b);
    const notes = next.finished.map(slug => `${next.catalog.get(slug)?.nom || slug} · niveau ${next.salles[slug].niveau}`);
    if (next.unpaid) notes.push(`${goldLabel(next.unpaid)} impayés`);
    if (used > capacity) notes.push(`Coffre : ${used - capacity} en trop`);
    rows.push(`<tr>
      <th scope="row">${b.semaine}</th><td>+${formatGold(next.earned)}</td><td>${next.paid ? '−' : ''}${formatGold(next.paid)}</td>
      <td>${goldLabel(next.or)}</td><td${used > capacity ? ' class="bs-negative"' : ''}>${used}/${capacity}</td>
    </tr>${notes.length ? `<tr class="bs-forecast-info"><td colspan="5">${_esc(notes.join(' · '))}</td></tr>` : ''}`);
  }
  out.innerHTML = `<dl class="bs-ledger">
    <div><dt>Production totale</dt><dd class="bs-positive">+${goldLabel(earned)}</dd></div>
    <div><dt>Salaires versés</dt><dd>${paid ? '−' : ''}${goldLabel(paid)}</dd></div>
    <div><dt>Trésor à la période ${b.semaine}</dt><dd>${goldLabel(b.or)}</dd></div>
  </dl>
  ${outstanding ? `<p class="bs-warning">Salaires impayés sur la période simulée : ${goldLabel(outstanding)}.</p>` : ''}
  <div class="bs-forecast-scroll"><table aria-label="Prévisions par période">
    <thead><tr><th>Pér.</th><th>Entrées</th><th>Paie</th><th>Trésor</th><th>Coffre</th></tr></thead>
    <tbody>${rows.join('')}</tbody>
  </table></div>`;
}

function _bastionExportJSON() {
  if (!STORE.bastion) { showNotif('Aucune donnée à exporter.', 'error'); return; }
  const payload = {
    type: 'le-grand-jdr.bastion',
    version: 1,
    exportedAt: new Date().toISOString(),
    bastion: STORE.bastion,
  };
  const date = new Date().toISOString().slice(0, 10);
  const slug = slugify(STORE.bastion.nom || 'bastion') || 'bastion';
  const filename = `${slug}-${date}.json`;
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(() => { try { document.body.removeChild(a); } catch { /* lien déjà retiré */ } URL.revokeObjectURL(url); }, 100);
  showNotif(`💾 ${filename} téléchargé`, 'success');
}

// ══════════════════════════════════════════════════════════════════════════════
// ACTIONS — Transfert d'or (verser / retirer) — joueurs & MJ
// ══════════════════════════════════════════════════════════════════════════════
// Renvoie la liste des personnages que l'utilisateur peut piloter pour transférer
// (MJ : tous · joueur : ses persos uniquement). Default = perso du joueur connecté.
function _eligibleChars() {
  return getVisibleCharacters({ sorted: true });
}

function _bastionOpenTransfer(direction) {
  // direction = 'deposit' | 'withdraw'
  const isDeposit = direction === 'deposit';
  const chars = _eligibleChars();
  if (!chars.length) { showNotif('Aucun personnage disponible.', 'error'); return; }

  const defaultChar = _bastionScopeChar();
  const title = isDeposit ? 'Verser au trésor' : 'Retirer du trésor';
  const action = isDeposit ? 'Verser' : 'Retirer';
  openModal(title, `<div class="bs-money" data-bastion-id="${_esc(STORE.bastionId)}">
    <label for="bas-tx-char">${isDeposit ? 'Depuis la bourse de' : 'Vers la bourse de'}</label>
    <select class="bs-select" id="bas-tx-char" data-change="_bastionRefreshTransfer" data-direction="${direction}">
      ${chars.map(c => `<option value="${_esc(c.id)}"${c.id === defaultChar.id ? ' selected' : ''}>${_esc(c.nom || '?')} · ${goldLabel(calcOr(c))}</option>`).join('')}
    </select>
    <div class="bs-money-amount">
      <label for="bas-tx-montant">Montant</label>
      <span id="bas-tx-info"></span>
    </div>
    <div class="bs-money-input">
      <div class="bs-amount">
        <input id="bas-tx-montant" type="number" step="1" inputmode="numeric" min="1" placeholder="0" data-modal-initial-focus data-input="_bastionRefreshTransfer" data-direction="${direction}">or
      </div>
      ${[10,50,100].map(n => `<button type="button" class="bs-btn" data-action="_bastionAmount" data-sum="${n}">${n}</button>`).join('')}
      <button type="button" class="bs-btn" data-action="_bastionAmount" data-sum="max">Tout</button>
    </div>
    <div id="bs-money-result" class="bs-money-result" aria-live="polite"></div>
    <div class="bs-dialog-actions">
      <button type="button" class="bs-btn" data-action="_bastionCloseModal">Annuler</button>
      <button type="button" class="bs-btn is-primary" data-action="_bastionDoTransfer" data-dir="${direction}" disabled>${action}</button>
    </div>
  </div>`, { subtitle: STORE.bastion.nom || 'Bastion' });
  _bastionRefreshTransfer(direction);
}

function _bastionRefreshTransfer(direction) {
  const panel = document.querySelector('.bs-money');
  if (!panel) return;
  const char = _eligibleChars().find(c => c.id === panel.querySelector('#bas-tx-char').value);
  const input = panel.querySelector('#bas-tx-montant');
  const current = char ? calcOr(char) : 0;
  const balance = Number(STORE.bastion?.or) || 0;
  const deposit = direction === 'deposit';
  const max = deposit ? current : balance;
  const amount = input.valueAsNumber;
  const valid = !!char && Number.isSafeInteger(amount) && amount >= 1 && amount <= max;
  input.max = max;
  panel.querySelector('#bas-tx-info').textContent = `${goldLabel(max)} disponibles`;
  panel.querySelectorAll('[data-sum]').forEach(btn => {
    btn.disabled = !max || Number(btn.dataset.sum) > max;
  });
  const result = panel.querySelector('#bs-money-result');
  const delta = valid ? (deposit ? amount : -amount) : 0;
  const row = (name, old, next) => `<div><span>${_esc(name)}</span>${valid ? `<small>${goldLabel(old)} →</small>` : ''}<b>${goldLabel(next)}</b></div>`;
  result.innerHTML = row(char?.nom || 'Bourse', current, current - delta)
    + row('Trésor', balance, balance + delta)
    + (!valid && input.value ? '<p>Choisis un montant entier disponible.</p>' : '');
  panel.querySelector('[data-action="_bastionDoTransfer"]').disabled = !valid || STORE.transferInProgress;
}


async function _bastionDoTransfer(direction) {
  if (STORE.transferInProgress) return;
  const { bastionId } = STORE;
  if (!bastionId || !STORE.bastion || document.querySelector('.bs-money')?.dataset.bastionId !== bastionId) {
    showNotif('Le Bastion a changé. Rouvre le transfert.', 'info');
    return;
  }
  const isDeposit = direction === 'deposit';
  const charId = document.getElementById('bas-tx-char')?.value;
  const amount = document.getElementById('bas-tx-montant')?.valueAsNumber;
  const char   = (STATE.characters || []).find(c => c.id === charId);
  if (!char) { showNotif('Personnage introuvable.', 'error'); return; }
  if (!Number.isSafeInteger(amount) || amount <= 0) { showNotif('Montant invalide.', 'error'); return; }

  const monOr = calcOr(char);
  const bastionOr = Math.max(0, Number(STORE.bastion?.or) || 0);
  if (isDeposit && amount > monOr) { showNotif(`${char.nom||'?'} n'a que ${monOr} or.`, 'error'); return; }
  if (!isDeposit && amount > bastionOr) { showNotif(`Le trésor n'a que ${bastionOr} or.`, 'error'); return; }

  STORE.transferInProgress = true;
  const submit = document.querySelector('[data-action="_bastionDoTransfer"]');
  if (submit) submit.disabled = true;
  try {
    const reason = isDeposit ? 'Or versé au Bastion' : 'Or retiré du Bastion';
    const delta  = isDeposit ? -amount : +amount;
    const verb = isDeposit ? 'verse' : 'retire';
    const ico  = isDeposit ? '💰' : '💸';
    const transferAt = Date.now();
    const transferId = `gold_${transferAt}_${Math.random().toString(36).slice(2, 9)}`;
    const result = await runDocsTransaction([
      { col: 'bastion', id: bastionId },
      { col: 'characters', id: char.id },
    ], ([freshBastion, freshChar]) => {
      if (!freshBastion || !freshChar) throw new Error('Données du transfert introuvables.');
      // Rejeu d'un commit déjà appliqué (ACK réseau perdu → le SDK relance la
      // transaction sur des valeurs fraîches) : ne PAS re-débiter/créditer l'or.
      // Même garde que le coffre d'objets (bastionTransferApplied), via l'entrée
      // d'historique qui porte ce transferId une fois le commit passé.
      if (bastionTransferApplied(freshBastion, transferId)) {
        return { writes: [], result: {
          or: Math.max(0, Number(freshBastion.or) || 0),
          historique: freshBastion.historique || [],
          compte: freshChar.compte,
          transfer: freshBastion.lastGoldTransfer || freshChar.bastionGoldTransfer || null,
        } };
      }
      const uid = STATE.user?.uid || '';
      const canControl = STATE.isAdmin || freshChar.uid === uid
        || (Array.isArray(freshChar.controlDelegates) && freshChar.controlDelegates.includes(uid));
      if (!canControl) throw new Error('Ce personnage ne peut pas effectuer ce transfert.');

      const currentCharacterGold = calcOr(freshChar);
      const currentBastionGold = Math.max(0, Number(freshBastion.or) || 0);
      if (isDeposit && amount > currentCharacterGold) throw new Error(`${freshChar.nom || 'Ce personnage'} n’a plus assez d’or.`);
      if (!isDeposit && amount > currentBastionGold) throw new Error('Le trésor ne contient plus assez d’or.');

      const nextBastionGold = currentBastionGold + (isDeposit ? amount : -amount);
      const nextCompte = buildGoldAccount(freshChar, [{ delta, reason }], {
        now: transferAt,
        date: new Date(transferAt).toLocaleDateString('fr-FR'),
      });
      const transfer = {
        id: transferId,
        bastionId,
        uid,
        charId: char.id,
        direction: isDeposit ? 'deposit' : 'withdraw',
        amount,
        bastionBefore: currentBastionGold,
        bastionAfter: nextBastionGold,
        characterBefore: currentCharacterGold,
        characterAfter: calcOr({ ...freshChar, compte: nextCompte }),
        at: transferAt,
      };
      const historyEntry = {
        week: freshBastion.semaine,
        type: isDeposit ? 'depot' : 'retrait',
        msg: _repairBastionText(`${ico} ${freshChar.nom || 'Un héros'} ${verb} ${amount} or${isDeposit ? ' au bastion' : ' du trésor'}`),
        ts: transferAt,
        transferId,
      };
      const historique = [historyEntry, ...(freshBastion.historique || [])].slice(0, 30);
      return {
        writes: [
          { col: 'bastion', id: bastionId, data: { or: nextBastionGold, historique, lastGoldTransfer: transfer } },
          { col: 'characters', id: char.id, data: { compte: nextCompte, bastionGoldTransfer: transfer } },
        ],
        result: { or: nextBastionGold, historique, compte: nextCompte, transfer },
      };
    });

    // Retour immédiat sans attendre les deux snapshots temps réel.
    char.compte = result.compte;
    char.bastionGoldTransfer = result.transfer;
    if (STORE.bastion?.id === bastionId) STORE.bastion = {
      ...STORE.bastion,
      or: result.or,
      historique: result.historique,
      lastGoldTransfer: result.transfer,
    };

    closeModal();
    _renderPage();
    showNotif(`✓ ${amount} or ${isDeposit ? 'versés' : 'retirés'}.`, 'success');
  } catch (e) {
    notifySaveError(e);
    showNotif('Transfert annulé : aucun or n’a été déplacé.', 'error');
  } finally {
    STORE.transferInProgress = false;
    if (submit?.isConnected) submit.disabled = false;
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// ACTIONS — Investissement ciblé dans une salle (joueurs & MJ)
// ══════════════════════════════════════════════════════════════════════════════
function _investmentDocId(uid, charId, roomSlug) {
  return [uid, charId, roomSlug]
    .map(value => String(value || '').replace(/[^a-zA-Z0-9_-]/g, '_'))
    .join('__');
}


function _bastionRefreshInvestment(slug) {
  const charId = document.getElementById('bas-invest-char')?.value;
  const char = _eligibleChars().find(entry => entry.id === charId);
  const input = document.getElementById('bas-invest-amount');
  const info = document.getElementById('bas-invest-info');
  const def = _getRoomDef(slug);
  if (!char || !input || !info || !def) return;
  const nextDef = _getNiveauData(def, _roomNiveau(STORE.bastion, slug) + 1);
  const remaining = Math.max(0, (Number(nextDef?.cout) || 0) - _roomInvestmentAvailable(STORE.bastion, slug));
  const balance = calcOr(char);
  const max = Math.max(0, Math.min(balance, remaining));
  input.max = max;
  if ((Number(input.value) || 0) > max) input.value = max;
  info.textContent = `${goldLabel(balance)} en bourse`;
}

function _bastionFillInvestment(slug, value) {
  _bastionRefreshInvestment(slug);
  const input = document.getElementById('bas-invest-amount');
  if (input) {
    STORE.pledge = Math.min(Number(input.max), Number(value || input.max));
    input.value = STORE.pledge;
  }
}

async function _bastionDoInvest(slug) {
  const charId = document.getElementById('bas-invest-char')?.value;
  const input = document.getElementById('bas-invest-amount');
  if (!input || !input.reportValidity()) return;
  const amount = Number(input.value);
  await _bastionInvestAmount(slug, amount, charId);
}

async function _bastionInvestAmount(slug, requestedAmount, requestedCharId = '') {
  if (STORE.investmentInProgress) return;
  const b = STORE.bastion;
  if (!b?.id) return;
  const def = _getRoomDef(slug, b);
  if (!def || _roomBuilding(b, slug)) {
    showNotif('Cette salle est déjà en construction.', 'error');
    return;
  }
  const charId = requestedCharId || _bastionScopeChar()?.id || '';
  const char = _eligibleChars().find(entry => entry.id === charId);
  const amount = Math.floor(Number(requestedAmount) || 0);
  const nextDef = _getNiveauData(def, _roomNiveau(b, slug) + 1);
  const remaining = Math.max(0, (Number(nextDef?.cout) || 0) - _roomInvestmentAvailable(b, slug));
  if (!char) { showNotif('Personnage introuvable.', 'error'); return; }
  if (amount <= 0 || amount > remaining || amount > calcOr(char)) {
    showNotif('Montant invalide ou supérieur à l’or disponible.', 'error');
    _bastionRefreshInvestment(slug);
    return;
  }

  STORE.investmentInProgress = true;
  const uid = STATE.user?.uid || '';
  const { col, prefix, fields } = bastionInvestmentScope(b.id);
  const docId = prefix + _investmentDocId(uid, char.id, slug);
  try {
    const now = Date.now();
    const { saved, compte } = await runDocsTransaction([
      { col: 'bastion', id: b.id }, { col: 'characters', id: char.id }, { col, id: docId },
    ], ([freshBastion, freshChar, current]) => {
      if (!freshChar || !freshBastion) throw new Error('Données ou solde insuffisants.');
      // Rejeu d'un commit déjà appliqué (ACK perdu → le SDK relance la transaction
      // sur des valeurs fraîches) : la cotisation porte déjà cet horodatage unique
      // (updatedAt === now, figé hors transaction). Ne PAS re-débiter ni recompter.
      // Vérifié AVANT le solde : après un 1er débit, calcOr(freshChar) peut être
      // retombé sous `amount` et ferait échouer à tort un transfert réussi.
      if (current && Number(current.updatedAt) === now) {
        return { writes: [], result: { saved: { id: docId, ...current }, compte: freshChar.compte } };
      }
      if (calcOr(freshChar) < amount) throw new Error('Données ou solde insuffisants.');
      if (_roomBuilding(freshBastion, slug) || _roomNiveau(freshBastion, slug) !== _roomNiveau(b, slug)) {
        throw new Error('La salle a changé : vérifiez la cotisation avant de réessayer.');
      }
      const saved = {
        ...fields, uid, charId: char.id, charName: freshChar.nom || 'Personnage', roomSlug: slug,
        amount: Math.max(0, Number(current?.amount) || 0) + amount,
        createdAt: current?.createdAt || now, updatedAt: now,
      };
      const compte = buildGoldAccount(freshChar, [{ delta: -amount, reason: `Investissement Bastion : ${def.nom}` }], { now });
      return { result: { saved, compte }, writes: [
        { col, id: docId, data: saved, op: 'set' },
        { col: 'characters', id: char.id, data: { compte, ...(fields.bastionId ? { bastionPledge: docId } : {}) } },
      ] };
    });
    char.compte = compte;
    if (STORE.bastion?.id === b.id) {
      const local = { id: docId, ...saved };
      const index = STORE.investments.findIndex(entry => entry.id === docId);
      if (index >= 0) STORE.investments.splice(index, 1, local);
      else STORE.investments.push(local);
      STORE.pledge = null;
      STORE.investmentFlash = `${slug}:${char.id}`;
      _renderPage();
    }
    const rest = Math.max(0, remaining - amount);
    showNotif(rest > 0
      ? `${char.nom} +${amount} or → ${def.nom}. Plus que ${rest} or.`
      : `${def.nom} est financé ! Le MJ peut lancer le chantier.`, 'success');
    setTimeout(() => { if (STORE.investmentFlash === `${slug}:${char.id}`) STORE.investmentFlash = ''; }, 1400);
  } catch (error) {
    notifySaveError(error);
  } finally {
    STORE.investmentInProgress = false;
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// RENDU
// ══════════════════════════════════════════════════════════════════════════════
// ── Onglets (coquille de page, construite comme l'Agenda) ────────────────────
const _BS_ICONS = {
  jewel: '<path d="M1 6 4 2h8l3 4-7 8ZM1 6h14M4 2l4 12 4-12M6 6l2-4 2 4"/>',
  mug: '<path d="M2 5h9v8H2ZM11 6h2q2 0 2 2t-2 2h-2M5 8v3m3-3v3M2 5C0 3 3 1 5 2q2-2 4 0c3-1 4 2 2 3"/>',
  leaf: '<path d="M14 2C6 2 1 5 3 12c6 3 11-2 11-10ZM2 14l8-8M6 10V7"/>',
  needle: '<path d="M2 14C3 12 10 1 13 2c4 1-4 8-11 12Zm8-8 2-2M3 9C-1 4 7 0 9 5s9 8 3 9"/>',
  feather: '<path d="M2 14 11 5m-8 8 1-7 4-4c5-3 9 3 5 7l-4 4H3Zm5-5V3m-2 7h6"/>',
  keep: '<path d="M1.5 2v3h3V2h2v3h3V2h2v3h3V2M1.5 5v2l1 1v6h4v-3a1.5 1.5 0 0 1 3 0v3h4V8l1-1V5"/>',
  down: '<path d="m4 6 4 4 4-4"/>',
  arrow: '<path d="M2.5 8h11m-4-4 4 4-4 4"/>',
  right: '<path d="m6 4 4 4-4 4"/>',
  back: '<path d="m7 4-4 4 4 4M3 8h10"/>',
  settings: '<path d="M2 4h3m3 0h6M2 12h6m3 0h3"/><circle cx="6.5" cy="4" r="1.7"/><circle cx="9.5" cy="12" r="1.7"/>',
  check: '<path d="m2 8 4 4 8-8"/>',
  tack: '<path d="m9 2 5 5m-6-4-3 5-2 .5 4.5 4.5.5-2 5-3m-7.7 2.7L2 14"/>',
  pin: '<path d="M13 6c0 3-5 8-5 8S3 9 3 6a5 5 0 1 1 10 0Z"/><circle cx="8" cy="6" r="1.5"/>',
  sun: '<path d="M8 1v2m0 10v2M1 8h2m10 0h2M3 3l1.4 1.4m7.2 7.2L13 13M3 13l1.4-1.4m7.2-7.2L13 3"/><circle cx="8" cy="8" r="3"/>',
  coins: '<ellipse cx="6" cy="4.5" rx="4.5" ry="2"/><path d="M1.5 4.5v5c0 1 1.8 2 4 2M1.5 7c0 1 1.8 2 4 2m5-4.5v1"/><circle cx="11" cy="10.5" r="3.5"/>',
  tools: '<path d="m2 12 6-6 2 2-6 6H2ZM5 4l3-3 6 6-2 2-2-2M6 3l2 2"/>',
  book: '<path d="M8 4c-2-2-4-2-6-2v10c2 0 4 0 6 2 2-2 4-2 6-2V2c-2 0-4 0-6 2v10"/>',
  search: '<circle cx="7" cy="7" r="4.6"/><path d="m10.5 10.5 3.5 3.5"/>',
  close: '<path d="m3.5 3.5 9 9m-9 0 9-9"/>',
  trash: '<path d="M2 4h12M6 4V2h4v2M3.5 4l.7 10h7.6l.7-10M6.5 7v4m3-4v4"/>',
  summary: '<path d="M2 2h5v5H2zm7 0h5v5H9zM2 9h5v5H2zm7 0h5v5H9z"/>',
  rooms: '<path d="M3 13.5V5.8L8 2.5l5 3.3v7.7M5.5 13.5V8h5v5.5M2 13.5h12"/>',
  wall: '<path d="M3 11.5h2.2l6.3 2V2.5l-6.3 2H3zM5.2 11.5l1 2.2M13.5 5.2v5.6"/>',
  market: '<path d="M2.5 6.5h11M3.5 6.5v6h9v-6M2.5 6.5l1.2-3h8.6l1.2 3M6 9.2h4"/>',
  chest: '<path d="M2.5 6h11v7h-11zM2 3.5h12V6H2zM6.5 8.5h3v2h-3z"/>',
  undo: '<path d="M5.5 5H2.8V2.3M3 5a5.2 5.2 0 1 1-.2 5"/>',
  edit: '<path d="m3 11.8.4-2.7L10.8 1.7l2.5 2.5-7.4 7.4zM8.8 3.7l2.5 2.5M2.5 13.5h11"/>',
  building: '<path d="M2.5 13.5h11M3.5 13.5v-8h4v8M8.5 13.5v-11h4v11M5 7.5h1M5 10h1M10 5h1M10 7.5h1M10 10h1"/>',
  users: '<path d="M5.5 7a2.2 2.2 0 1 0 0-4.4A2.2 2.2 0 0 0 5.5 7ZM1.8 13.2c.3-2.5 1.6-4 3.7-4s3.4 1.5 3.7 4M10.2 7a1.8 1.8 0 1 0 0-3.6M10.5 9.2c2 0 3.1 1.3 3.3 3.4"/>',
  quest: '<path d="M4 2.5h8v11H4zM6.2 5.2h3.6M6.2 7.8h3.6M6.2 10.4h2.2"/>',
  preview: '<path d="M1.8 8s2.2-3.5 6.2-3.5S14.2 8 14.2 8 12 11.5 8 11.5 1.8 8 1.8 8ZM8 9.8A1.8 1.8 0 1 0 8 6.2a1.8 1.8 0 0 0 0 3.6Z"/>',
  history: '<path d="M3 5V2.5M3 5h2.5M3.2 5A5.5 5.5 0 1 1 2.5 9M8 4.8V8l2.2 1.4"/>',
  export: '<path d="M8 2.2v7M5.2 5 8 2.2 10.8 5M3 8.5v4.8h10V8.5"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  minus: '<path d="M3 8h10"/>',
  send: '<path d="m1.5 7 13-5.5-5 13-2.2-5L1.5 7Zm6 2 7-7.5"/>',
  smile: '<circle cx="8" cy="8" r="6.3"/><path d="M5.5 9.5q2.5 3 5 0M6 6h.1M10 6h.1"/>',
  image: '<rect x="1.5" y="2" width="13" height="12" rx="2"/><path d="m2 12 3.5-3 2 1.5L11 7l3.5 4"/><circle cx="5.5" cy="5.5" r=".8"/>',
  reply: '<path d="M2 3.5A1.5 1.5 0 0 1 3.5 2h9A1.5 1.5 0 0 1 14 3.5v7a1.5 1.5 0 0 1-1.5 1.5H6l-4 2z"/>',
};

function _bsIcon(name, className = '') {
  return `<svg class="bs-page-icon${className ? ` ${className}` : ''}" viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round">${_BS_ICONS[name] || _BS_ICONS.rooms}</svg>`;
}

const _BS_TABS = [
  ['apercu', 'summary', 'Aperçu'],
  ['quetes', 'quest', 'Quêtes'],
  ['salles', 'rooms', 'Salles'],
  ['coffre', 'chest', 'Coffre'],
  ['mur', 'wall', 'Mur'],
  ['marche', 'market', 'Marché'],
];
const _BS_TAB_KEY = 'bs-tab-v2';

function _bsGetTab() {
  const routeTab = getRouteSub('bastion');
  if (_BS_TABS.some(([k]) => k === routeTab)) { STORE.tab = routeTab; return routeTab; }
  if (routeTab.startsWith('quest:')) { STORE.tab = 'quetes'; return 'quetes'; }
  if (routeTab.startsWith('post:')) { STORE.tab = 'mur'; return 'mur'; }
  if (routeTab.startsWith('room:')) { STORE.tab = 'salles'; return 'salles'; }
  // Une entrée générique avec du neuf ne doit pas rouvrir le dernier
  // sous-onglet (notamment le Mur, ce qui le marquerait lu à l'insu du joueur).
  if (bastionQuestState().unread.size || bastionWallHasUnread()) STORE.tab = STORE.bastionId ? 'apercu' : 'mur';
  if (STORE.tab && _BS_TABS.some(([k]) => k === STORE.tab)) {
    setRouteSub('bastion', STORE.tab, { replace: true });
    return STORE.tab;
  }
  try {
    const t = localStorage.getItem(_BS_TAB_KEY);
    if (_BS_TABS.some(([k]) => k === t)) {
      STORE.tab = t;
      setRouteSub('bastion', t, { replace: true });
      return t;
    }
  } catch { /* stockage privé indisponible */ }
  setRouteSub('bastion', 'apercu', { replace: true });
  STORE.tab = 'apercu';
  return STORE.tab;
}
function _bastionSetTab(tab) {
  if (!_BS_TABS.some(([k]) => k === tab)) return;
  STORE.tab = tab;
  STORE.pledge = null;
  if (tab === 'coffre') STORE.chestMode = 'chest';
  STORE.roomSel = null;
  try { localStorage.setItem(_BS_TAB_KEY, tab); } catch { /* stockage privé indisponible */ }
  setRouteSub('bastion', tab);
  _renderPage();
  _bsScrollTop();
}

// Toute navigation (sortie du Bastion, changement d'aventure) clôt la visite
// du Mur : l'accusé différé ne part plus avec les données de l'ancienne visite.
document.addEventListener('app:page-changed', () => _wallTrackVisit(null));

function _bsScrollTop() {
  const page = document.querySelector('.bs-page');
  const top = page?.getBoundingClientRect().top || 0;
  if (top < 0) window.scrollBy({ top, behavior: 'instant' });
}

document.addEventListener('app:route-sub-changed', event => {
  if (event.detail?.page !== 'bastion') return;
  const sub = event.detail.sub || 'apercu';
  const room = sub.match(/^room:([\w.-]+)$/)?.[1];
  const post = sub.match(/^post:([\w.-]+)$/)?.[1];
  const quest = sub.startsWith('quest:');
  if (!room && !post && !quest && !_BS_TABS.some(([key]) => key === sub)) return;
  event.preventDefault();
  STORE.tab = room ? 'salles' : post ? 'mur' : quest ? 'quetes' : sub;
  STORE.roomSel = room || null;
  if (room) { STORE.roomFilter = 'all'; STORE.roomQuery = ''; }
  STORE.pledge = null;
  try { localStorage.setItem(_BS_TAB_KEY, STORE.tab); } catch { /* stockage privé indisponible */ }
  _renderPage();
  _bsScrollTop();
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || STATE.currentPage !== 'bastion' || document.body.classList.contains('is-modal-open')) return;
  if (_wallUi.menuPostId || _wallUi.reactionPostId) { _dismissWallChoice(true); return; }
  const people = event.target.closest?.('.reaction-people[open]');
  if (people) { people.open = false; people.querySelector('summary').focus({ preventScroll: true }); return; }
  const menu = document.querySelector('.bs-command[open]');
  if (menu) { menu.open = false; menu.querySelector('summary')?.focus(); return; }
  if (event.target.closest?.('input,textarea,select,[contenteditable]')) return;
  if (STORE.tab === 'salles' && STORE.roomSel) _bastionCloseRoom();
});

// Perso courant du scope « Je joue » (source unique = _wallUi.charId, défaut = perso ★).
function _bastionScopeChar() {
  const chars = _eligibleChars();
  if (!chars.length) return null;
  return chars.find(c => c.id === _wallUi.charId)
    || getDefaultCharForUser(chars, STATE.user?.uid)
    || chars[0];
}

function _bastionSetScopeChar(value) {
  if (!_eligibleChars().some(char => char.id === value)) return;
  _wallUi.charId = value;
  STORE.pledge = null;
  STORE.bagQuery = '';
  STORE.coffreOpen = null;
  _renderPage();
}

function _bastionWallUnread() {
  const seen = Math.max(Number(_wallRead?.seenAt) || 0, bastionWallSeenAt());
  return bastionWallUnreadCount(_feeds.historyReady ? _wallAllPosts() : _feeds.latestPosts || [], seen, STATE.user?.uid);
}

function _readAllButton() {
  const has = bastionQuestState().unread.size || bastionWallHasUnread() || _bastionWallUnread();
  return `<button type="button" class="bs-btn bs-read-all" data-action="_bastionReadAll"${has ? '' : ' hidden'}
    aria-label="Tout marquer comme lu" title="Marquer les quêtes de ce Bastion et le mur de l’aventure comme lus">${_bsIcon('check')}<span>Tout marquer comme lu</span></button>`;
}

function _ackBastion(options) {
  void markBastionRead(options).catch(error => {
    console.warn('[bastion] lecture non synchronisée', error);
    showNotif('Lecture enregistrée sur cet appareil, mais non synchronisée.', 'warning');
  });
}

function _bastionReadAll() {
  const posts = _feeds.historyReady ? _wallAllPosts() : _feeds.latestPosts || [];
  _ackBastion({ all: true, wallAt: bastionWallLastActivity(posts, _wallComments) });
  showNotif('Quêtes et mur marqués comme lus.', 'success');
}

function _refreshReadIndicators() {
  const page = document.querySelector('.bs-page');
  if (!page || STATE.currentPage !== 'bastion') return;
  const { unread } = bastionQuestState();
  const wall = bastionWallHasUnread() || _bastionWallUnread();
  page.querySelectorAll('[data-new-quest]').forEach(el => { el.hidden = !unread.has(el.dataset.newQuest); });
  page.querySelectorAll('.bs-quest-select option').forEach(el => {
    el.textContent = (unread.has(el.value) ? '• ' : '') + el.textContent.replace(/^• /, '');
  });
  page.querySelectorAll('[data-new-quests]').forEach(el => { el.hidden = !unread.size; });
  page.querySelectorAll('[data-new-wall]').forEach(el => { el.hidden = !wall; });
  page.querySelectorAll('.bs-read-all').forEach(el => { el.hidden = !unread.size && !wall; });
}

function _renderPanorama(b) {
  const image = _coverImage(b.imageUrl);
  return `<section class="bs-landscape theme-night${image ? ' has-art' : ''}">
    ${image ? `<img src="${_esc(image)}" alt="" fetchpriority="high">` : ''}
    ${STATE.isAdmin ? `<button type="button" class="bs-cover-edit" data-action="_bastionEditIdentite" aria-label="Modifier l’identité et le paysage" title="Modifier l’identité et le paysage">${_bsIcon('edit')}</button>` : ''}
    <div class="bs-identity">
      <small>Période ${b.semaine || 1}</small>
      <h1>${_esc(b.nom || 'Le Bastion')}</h1>
      ${b.lieu ? `<p>${_bsIcon('pin')}${_esc(b.lieu)}</p>` : ''}
    </div>
    <div class="bs-panorama-funds">
      <button type="button" data-action="_bastionSetTab" data-tab="coffre">${_bsIcon('coins')}Trésor <b>${goldLabel(b.or)}</b></button>
      ${b.description ? `<details class="bs-lore"><summary>Histoire du Bastion ${_bsIcon('down')}</summary><p>${_esc(b.description)}</p></details>` : ''}
    </div>
  </section>`;
}

function _renderHeader(b) {
  const hasBastion = !!b.id;
  const chars = _eligibleChars();
  const char = _bastionScopeChar();
  const tab = STORE.tab;
  const choices = STORE.bastionChoices;
  const title = hasBastion ? b.nom || 'Le Bastion' : 'Communauté';
  const selector = choices.length > 1
    ? `<label class="bs-choose" title="${_esc(title)} · Seules les quêtes de ce Bastion sont signalées."><b>${_esc(title)}</b>${_bsIcon('down')}
        <select data-change="_bastionChoose" aria-label="Bastion affiché">${choices.map(entry =>
          `<option value="${_esc(entry.id)}"${entry.id === STORE.bastionId ? ' selected' : ''}>${_esc(entry.id === b.id ? title : entry.name)}</option>`
        ).join('')}</select></label>`
    : `<strong title="${_esc(title)}">${_esc(title)}</strong>`;
  const admin = STATE.isAdmin;
  const nextWeek = nextBastionWeek(b.semaine);
  const unread = _bastionWallUnread();
  const { active, unread: newQuests } = bastionQuestState();
  const overview = tab === 'apercu' && hasBastion;
  const menu = `<details class="bs-command">
    <summary class="bs-btn" aria-label="${admin ? 'Gérer le Bastion' : 'Options du Bastion'}">${_bsIcon('settings')}<span>${admin ? 'Gérer' : 'Options'}</span>${_bsIcon('down')}</summary>
    <div class="bs-command-list">
      ${hasBastion ? `
        <button type="button" data-action="_bastionOpenHistory">${_bsIcon('history')}Historique</button>
        <button type="button" data-action="_bastionOpenPersonnel">${_bsIcon('users')}Personnel</button>
        <button type="button" data-action="_bastionOpenPreview">${_bsIcon('preview')}Prévisions</button>
        ${admin ? `
          <button type="button" class="bs-advance-compact" data-action="_bastionAdvanceWeek">${_bsIcon('arrow')}Passer à la période ${nextWeek}</button>
          ${_canUndoPeriod(b) ? `<button type="button" data-action="_bastionUndoWeek">${_bsIcon('undo')}Annuler la période</button>` : ''}
          <hr>
          <button type="button" data-action="_bastionEditIdentite">${_bsIcon('edit')}Identité du Bastion</button>
          <button type="button" data-action="_bastionOpenCatalogEditor">${_bsIcon('building')}Éditer les salles</button>
          <button type="button" data-action="_bastionOpenQuestEditor">${_bsIcon('quest')}Créer une quête</button>
          <button type="button" data-action="_bastionExportJSON">${_bsIcon('export')}Exporter en JSON</button><hr>` : ''}` : ''}
      ${admin ? `<button type="button" data-action="_bastionManage">${_bsIcon('users')}Gérer les accès</button>
        <button type="button" data-action="_bastionManageNew">${_bsIcon('plus')}Nouveau Bastion</button>` : ''}
    </div>
  </details>`;
  const counts = {
    quetes: active.length || null,
    marche: _feeds.market ? marketOpenCount() || null : null,
  };
  return `${overview ? _renderPanorama(b) : ''}<header class="bs-page-top">
    <div class="bs-toolbar">
      ${!overview || choices.length > 1 ? `<div class="bs-page-brand">${_bsIcon('keep')}${selector}</div>` : ''}
      ${hasBastion && !overview ? `<div class="bs-period"><span>Période ${b.semaine || 1}</span><b>${goldLabel(b.or)}</b></div>` : ''}
      <div class="bs-page-stats" aria-label="Résumé du Bastion">
        ${char ? `<label class="bs-page-character">
          ${characterAvatarHtml(char, { size: 30, radius: '50%', border: '0' })}
          <span><b>${_esc(char.nom || '?')}</b><small>${goldLabel(calcOr(char))}</small></span>${_bsIcon('down')}
          <select data-change="_bastionSetScopeChar" aria-label="Personnage actif">${chars.map(c =>
            `<option value="${_esc(c.id)}"${c.id === char.id ? ' selected' : ''}>${_esc(c.nom || '?')} · ${goldLabel(calcOr(c))}</option>`
          ).join('')}</select>
        </label>` : ''}
      </div>
      <div class="bs-page-actions">
        ${overview || (tab === 'quetes' && hasBastion) ? '' : _readAllButton()}
        ${admin && hasBastion ? `<button type="button" class="bs-btn is-primary bs-advance" data-action="_bastionAdvanceWeek" title="Passer à la période ${nextWeek}" aria-label="Passer à la période ${nextWeek}">${_bsIcon('arrow')}Période ${nextWeek}</button>` : ''}
        ${hasBastion || (admin && STORE.scopeReady) ? menu : ''}
      </div>
    </div>
    <nav class="ag-tabs bs-tabs" aria-label="Sections du Bastion">
      ${_BS_TABS.filter(([key]) => hasBastion || ['mur','marche'].includes(key)).map(([key,icon,name]) =>
        `<button type="button" class="bs-tab" data-action="_bastionSetTab" data-tab="${key}" data-nav-page="bastion" data-nav-sub="${key}" aria-pressed="${tab === key}">
          ${_bsIcon(icon)}${name}${counts[key] != null ? `<small>${counts[key]}</small>` : ''}
          ${key === 'quetes' ? `<i class="bs-new" data-new-quests aria-label="Quêtes à lire"${newQuests.size ? '' : ' hidden'}></i>` : ''}
          ${key === 'mur' ? `<i class="bs-new" data-new-wall aria-label="Nouvelles publications"${unread || bastionWallHasUnread() ? '' : ' hidden'}></i>` : ''}
        </button>`
      ).join('')}
    </nav>
  </header>`;
}

document.addEventListener('app:bastion-signal-changed', _refreshReadIndicators);

document.addEventListener('click', event => {
  if (STATE.currentPage !== 'bastion') return;
  if (!event.target.closest('.bs-w-menu-btn, .bs-w-rx-open, .bs-wall-post-menu, .bs-wall-reaction-picker')) _dismissWallChoice();
  const menu = document.querySelector('.bs-command[open]');
  if (menu && (!menu.contains(event.target) || event.target.closest('button'))) menu.open = false;
});

function _roomLevelLabel(def, level) {
  return def?.unlimited ? `${level}` : (NIVEAU_LABEL[level] || level);
}

function _roomApplication(def, level) {
  return def?.unlimited ? 'auto' : (_getNiveauData(def, level)?.application === 'auto' ? 'auto' : 'session');
}

function _roomProjects(b) {
  return bastionRoomProjects({ ...b, roomCatalog: _getRoomCatalog(b) }, STORE.investments);
}

function _roomContributorEntity(contributor) {
  return (STATE.characters || []).find(char => char.id === contributor.charId)
    || { id: contributor.charId, nom: contributor.charName || 'Personnage' };
}

function _roomContributorColor(contributor) {
  const char = _roomContributorEntity(contributor);
  return /^#[0-9a-f]{6}$/i.test(char.auraColor || '') ? char.auraColor : characterColor(char);
}

function _roomSegmentedBar(project) {
  const contributors = _roomInvestmentContributors(project.slug);
  return `<div class="bs2-segments" aria-label="${project.invested} or cotisés sur ${project.cost}">${contributors.map(contributor => {
    const color = _roomContributorColor(contributor);
    const width = project.cost > 0 ? Math.min(100, contributor.amount / project.cost * 100) : 0;
    const flash = STORE.investmentFlash === `${project.slug}:${contributor.charId}`;
    return `<i class="${flash ? 'is-new' : ''}" style="--segment:${color};width:${width}%" title="${_esc(contributor.charName)} · ${contributor.amount} or"></i>`;
  }).join('')}</div>`;
}

function _roomContributors(project) {
  const contributors = _roomInvestmentContributors(project.slug);
  return `<div class="bs2-contributors">${contributors.map(contributor => {
    const char = _roomContributorEntity(contributor);
    const color = _roomContributorColor(contributor);
    return `<span>${characterAvatarHtml(char, { size: 20, className: 'bs2-avatar', color, border: `1px solid ${color}66` })}<b>${_esc(contributor.charName)}</b><em>${contributor.amount} or</em></span>`;
  }).join('')}${project.remaining > 0 ? `<span class="bs2-remaining">Il manque <b>${project.remaining} or</b></span>` : ''}</div>`;
}

function _roomStep(b, def) {
  const level = _roomNiveau(b, def.slug);
  const target = level + 1;
  const next = target <= _maxLevel(def) ? _getNiveauData(def, target) : null;
  const cost = Number(next?.cout) || 0;
  const invested = Math.min(cost, _roomInvestmentAvailable(b, def.slug));
  const weeks = Number(b.salles?.[def.slug]?.weeksLeftToBuild) || 0;
  return { slug: def.slug, def, level, target, next, cost, invested, weeks, remaining: cost - invested };
}

function _renderContribution(project) {
  const { cost, invested, remaining, slug } = project;
  const char = _bastionScopeChar();
  const max = char ? Math.max(0, Math.min(remaining, calcOr(char))) : 0;
  const chosen = Math.min(max, STORE.pledge ?? Math.min(10, max));
  const offers = [10, 50, 100].filter(n => n < max);
  return `<div class="bs-pledge">
    <div class="bs-fund-total"><b>${remaining > 0 ? 'Cotisations' : 'Financement réuni'}</b>
      <span>${formatGold(invested)} / ${goldLabel(cost)}</span>
    </div>
    ${_roomSegmentedBar(project)}
    ${_roomContributors(project)}
    ${char && remaining > 0 ? `<div class="bs-pledge-form">
      <input type="hidden" id="bas-invest-char" value="${_esc(char.id)}">
      <div class="bs-donor">${characterAvatarHtml(char, { size: 32, radius: '50%', border: '0' })}
        <span class="bs-row-label"><b>${_esc(char.nom)}</b><small id="bas-invest-info">${goldLabel(calcOr(char))} en bourse</small></span>
      </div>
      ${max > 0 ? `<div class="bs-contribution">
        <label class="bs-amount"><input type="number" inputmode="numeric" id="bas-invest-amount" required min="1" max="${max}"
          aria-label="Montant de la cotisation" value="${chosen}" data-input="_bastionDraftInvestment"><span>or</span></label>
        ${offers.map(n => `<button type="button" class="bs-btn" data-action="_bastionFillInvestment" data-slug="${_esc(slug)}" data-amount="${n}">${n}</button>`).join('')}
        <button type="button" class="bs-btn" data-action="_bastionFillInvestment" data-slug="${_esc(slug)}" title="${goldLabel(max)}">Max</button>
        <button type="button" class="bs-btn is-primary" data-action="_bastionDoInvest" data-slug="${_esc(slug)}">Cotiser</button>
      </div>` : '<span>Solde insuffisant</span>'}
    </div>` : ''}
  </div>`;
}

// La production est celle du niveau actuel. Chaque palier est affiché une
// seule fois : service, projet à financer ou autre niveau de la salle.
function _roomBenefits(def, n) {
  const data = _getNiveauData(def, n);
  if (!data) return '';
  const supplies = [
    data.prod?.or > 0 ? `+${goldLabel(data.prod.or)}` : '',
    ...(data.prod?.items || []).map(it => `${_esc(it.nom || 'Objet')} ×${Number(it.q) || 1}`),
  ].filter(Boolean);
  return `${data.bonus ? `<p>${_esc(data.bonus)}</p>` : ''}
    ${supplies.length ? `<div class="bs-yield">${_bsIcon('chest')}<span>Par période</span><b>${supplies.join(' · ')}</b></div>` : ''}
    ${!data.bonus && !supplies.length ? '<p>Aucun service renseigné.</p>' : ''}`;
}

function _constructionPanel(b, project) {
  const { slug, level, next, weeks, cost, invested, target, def } = project;
  const admin = STATE.isAdmin;
  if (!next && !weeks) return '';
  const plan = roomFundingPlan(cost, invested, b.or);
  const duration = Math.max(weeks, next?.semaines || 1);
  const label = level ? `Niveau ${_roomLevelLabel(def, target)}` : 'Construction';
  return `<section class="bs-project${weeks ? ' is-building' : ''}">
    <div class="bs-fund-total"><h3>${_bsIcon('tools')}${weeks ? 'Travaux en cours' : label}<small>${_roomApplication(def, target) === 'auto' ? 'Automatique' : 'À la table'}</small></h3>
      <span>${weeks ? `Ouverture · période ${Number(b.semaine || 1) + weeks}` : `${plural(duration, 'période')} · <b>${goldLabel(cost)}</b>`}</span>
    </div>
    ${_roomBenefits(def, target)}
    ${weeks ? `<div class="bs-building">
      ${_meter(duration-weeks, duration, 'Construction')}
      <div class="bs-fund-total"><b>${plural(weeks,'période')} avant ouverture</b>
      ${admin ? `<button class="bs-btn is-danger" type="button" data-action="_bastionCancelBuild" data-slug="${_esc(slug)}">Annuler les travaux</button>` : ''}</div>
    </div>` : `${cost > 0 ? _renderContribution(project) : ''}
    ${admin ? `<div class="bs-build-action">
      <span>${!plan.canFund ? `Il manque ${goldLabel(plan.missing)}, trésor compris.`
        : plan.treasuryUsed ? `Complément du trésor : <b>${goldLabel(plan.treasuryUsed)}</b>` : 'Aucun prélèvement sur le trésor.'}</span>
      <button type="button" class="bs-btn" data-action="_bastionBuild" data-slug="${_esc(slug)}"${plan.canFund ? '' : ' disabled'}>
        ${_bsIcon('tools')}Lancer le chantier</button>
    </div>` : ''}`}
  </section>`;
}

function _levelSchedule({ def, level, target }) {
  if (def.unlimited) return '';
  const tiers = def.niveaux.map((_, i) => i + 1).filter(n => n !== level && n !== target);
  if (!tiers.length) return '';
  return `<section class="bs-tiers">
    <h3>Autres niveaux</h3>
    ${tiers.map(n => {
      const data = _getNiveauData(def, n);
      return `<div class="bs-tier">
        <b>${_roomLevelLabel(def,n)}</b>
        <div><strong>${n < level ? 'Déjà construit' : 'À débloquer'}</strong>
          <span> · ${_roomApplication(def, n) === 'auto' ? 'Automatique' : 'À la table'}</span>
          ${_roomBenefits(def, n)}
        </div>
        ${n < level ? _bsIcon('check') : `<span class="bs-tier-price">${goldLabel(data.cout)}<small>${plural(data.semaines || 1, 'période')}</small></span>`}
      </div>`;
    }).join('')}
  </section>`;
}

function _renderRoomPersonnel(def, b, all = false) {
  const capacity = _roomNiveau(b, def.slug);
  if (!capacity || def.unlimited) return '';
  const employees = (b.personnel || []).filter(e => e.roomSlug === def.slug);
  return `<section class="bs-staff">
    <div class="bs-fund-total"><h3>${all ? _esc(def.nom) : 'Personnel'} <small>${employees.length} / ${capacity}</small></h3>
      ${STATE.isAdmin && employees.length < capacity ? `<button type="button" class="bs-link" data-action="_bastionOpenHire" data-slug="${_esc(def.slug)}">${_bsIcon('plus')}Embaucher</button>` : ''}
    </div>
    ${employees.map(e => _employeeRow(e, all && STATE.isAdmin)).join('') || '<p>Aucun employé affecté.</p>'}
  </section>`;
}

function _renderRoomDetails(b, step) {
  const { def, level, target, weeks, next } = step;
  const status = weeks ? `Chantier · niveau ${_roomLevelLabel(def, target)}` : level
    ? `Niveau ${_roomLevelLabel(def, level)}${next ? '' : ' · Maximum'}` : 'À construire';
  return `<article class="bs-room-focus" aria-label="${_esc(def.nom)}">
    <button type="button" class="bs-link bs-back" data-action="_bastionCloseRoom">${_bsIcon('back')}Toutes les salles</button>
    <header class="bs-room-top${weeks ? ' is-building' : ''}">
      ${_roomSymbol(def)}
      <div>
        <div class="bs-room-heading"><h2 class="bs-title">${_esc(def.nom)}</h2><span class="bs-room-status">${status}</span></div>
        ${def.desc ? `<p>${_esc(def.desc)}</p>` : ''}
      </div>
      ${STATE.isAdmin && !def.unlimited ? `<button type="button" class="bs-btn" data-action="_bastionEditRoom" data-slug="${_esc(def.slug)}">${_bsIcon('edit')}Modifier</button>` : ''}
    </header>
    <div class="bs-room-sheet">
      <div class="bs-room-main">
        ${level ? `<section class="bs-operating">
          <div class="bs-fund-total"><h3>${_bsIcon(weeks ? 'history' : 'check')}${weeks ? 'Services suspendus' : 'En service'}</h3>
            <span>${weeks ? 'Pendant les travaux' : _roomApplication(def, level) === 'auto' ? 'Automatique' : 'À la table'}</span>
          </div>
          ${_roomBenefits(def,level)}
        </section>` : ''}
        ${_constructionPanel(b, step)}
      </div>
      <div class="bs-room-more">${_renderRoomPersonnel(def, b)}${_levelSchedule(step)}</div>
    </div>
  </article>`;
}

const ROOM_FILTERS = [
  ['all', 'Toutes'], ['built', 'Actives'], ['funding', 'Cotisations'], ['building', 'Travaux'], ['todo', 'À construire'],
];

function _roomMatches(step, filter) {
  if (filter === 'building') return step.weeks > 0;
  if (filter === 'built') return step.level > 0 && !step.weeks;
  if (filter === 'funding') return step.invested > 0 && !step.weeks;
  if (filter === 'todo') return !step.level && !step.weeks;
  return true;
}

function _roomLine(step, selected) {
  const { def, level, target, weeks, next, cost, invested, remaining } = step;
  const desc = weeks ? `Vers le niveau ${_roomLevelLabel(def, target)}`
    : level ? `Niveau ${_roomLevelLabel(def, level)}` : plural(next?.semaines || 1, 'période');
  const status = weeks ? plural(weeks, 'période') : !next ? 'Au maximum'
    : invested ? (remaining ? `${formatGold(invested)} / ${goldLabel(cost)}` : 'Financée') : goldLabel(cost);
  return `<button type="button" class="bs-room-row${weeks ? ' is-building' : level ? ' is-online' : ''}" data-action="_bastionSelectRoom"
    data-slug="${_esc(def.slug)}" aria-pressed="${def.slug === selected}">
    ${_roomSymbol(def)}
    <span class="bs-row-label"><b title="${_esc(def.nom)}">${_esc(def.nom)}</b><small>${desc}</small></span>
    <span class="bs-room-funds">${status}
      ${weeks || invested ? _meter(weeks ? (next?.semaines || 1) - weeks : invested, weeks ? next?.semaines : cost, weeks ? 'Progression' : 'Cotisations') : ''}
    </span>
    ${_bsIcon('right')}
  </button>`;
}

function _roomsContent(b) {
  const steps = _getRoomCatalog(b).map(def => _roomStep(b, def));
  const terms = _norm(STORE.roomQuery).split(/\s+/).filter(Boolean);
  const hits = terms.length ? steps.filter(({ def }) => {
    const text = _norm([def.nom, def.desc, ...(def.niveaux || []).map(n => [n.bonus, ...(n.prod?.items || []).map(it => it.nom)].join(' '))].join(' '));
    return terms.every(term => text.includes(term));
  }) : steps;
  const filtered = hits.filter(step => _roomMatches(step, STORE.roomFilter));
  const groups = [['built', 'En service'], ['building', 'En travaux'], ['todo', 'À construire']]
    .map(([key,title]) => ({ title, rows: filtered.filter(step => _roomMatches(step, key)) }))
    .filter(group => group.rows.length);
  const current = filtered.find(row => row.slug === STORE.roomSel) || groups[0]?.rows[0];
  const filters = ROOM_FILTERS.map(([key, title]) => {
    const count = hits.filter(step => _roomMatches(step, key)).length;
    return `<option value="${key}"${key === STORE.roomFilter ? ' selected' : ''}>${title} (${count})</option>`;
  }).join('');
  return {
    filters,
    list: groups.map(({ title, rows }) => `<div class="bs-room-group">
      <h3 class="bs-index-label">${title}<span>${rows.length}</span></h3>
      ${rows.map(step => _roomLine(step,current?.slug)).join('')}
    </div>`).join('') || `<div class="bs-no-match">${steps.length ? 'Aucune salle ne correspond.' : 'Aucune salle au catalogue.'}
      ${steps.length ? '<button type="button" class="bs-link" data-action="_bastionClearRoomSearch">Réinitialiser la recherche</button>' : ''}</div>`,
    detail: current ? _renderRoomDetails(b, current) : '',
  };
}

function _bastionSelectRoom(slug) {
  if (!_getRoomDef(slug)) return;
  if (STORE.tab !== 'salles') {
    STORE.roomFilter = 'all';
    STORE.roomQuery = '';
  }
  STORE.tab = 'salles';
  STORE.roomSel = slug;
  STORE.pledge = null;
  setRouteSub('bastion', `room:${slug}`);
  _renderPage();
  _bsScrollTop();
}

function _bastionCloseRoom() {
  STORE.roomSel = null;
  STORE.pledge = null;
  setRouteSub('bastion', 'salles', { replace: true });
  _renderPage();
  _bsScrollTop();
}

function _filterRooms(query, filter) {
  STORE.roomQuery = query;
  STORE.roomFilter = filter;
  STORE.pledge = null;
  if (STORE.roomSel) {
    STORE.roomSel = null;
    setRouteSub('bastion', 'salles', { replace: true });
  }
  const layout = document.querySelector('.bs-rooms');
  if (!layout || !STORE.bastion) return;
  const { filters, list, detail } = _roomsContent(STORE.bastion);
  layout.classList.remove('has-selection');
  layout.querySelector('.bs-room-filter').innerHTML = filters;
  layout.querySelector('.bs-room-list').scrollTop = 0;
  layout.querySelector('.bs-room-list').innerHTML = list;
  layout.querySelector('.bs-room-result').innerHTML = detail;
  _staffPortraits();
}

function _bastionClearRoomSearch() {
  const input = document.getElementById('bs-room-query');
  if (input) input.value = '';
  _filterRooms('', 'all');
  input?.focus();
}

function _renderRooms(b) {
  const { filters, list, detail } = _roomsContent(b);
  return `<div class="bs-rooms${STORE.roomSel && detail ? ' has-selection' : ''}">
    <section class="bs-directory">
      <div class="bs-section-head">
        <h2>Salles</h2>
        ${STATE.isAdmin ? `<button type="button" class="bs-link" data-action="_bastionAddCustomRoom">${_bsIcon('plus')}Nouvelle salle</button>` : ''}
      </div>
      <div class="bs-room-tools">
        <label class="bs-search">${_bsIcon('search')}
          <input id="bs-room-query" type="search" placeholder="Salle ou service…" aria-label="Rechercher une salle" value="${_esc(STORE.roomQuery)}" data-input="_bastionRoomSearch">
        </label>
        <select class="bs-select bs-room-filter" aria-label="Filtrer les salles" data-change="_bastionSetRoomFilter">${filters}</select>
      </div>
      <div class="bs-room-list">${list}</div>
    </section>
    <div class="bs-room-result">${detail}</div>
  </div>`;
}

async function _bastionResetRooms() {
  if (!STATE.isAdmin) return;
  const built = Object.entries(STORE.bastion?.salles || {})
    .filter(([_, s]) => (s?.niveau || 0) > 0 || s?.weeksLeftToBuild > 0)
    .length;
  if (!built) { showNotif('Aucune salle à réinitialiser.', 'error'); return; }

  const empCount = (STORE.bastion?.personnel || []).length;
  const detail = `Va effacer la construction de ${plural(built, 'salle')}.\n` +
    (empCount > 0 ? `\n⚠ Les ${plural(empCount, 'employé')} resteront en place mais deviendront « Non assignés ».\n` : '') +
    `\nLe coffre, l'or et la chronique sont conservés.`;

  const ok = await confirmModal(detail, {
    title: '🔄 Réinitialiser les salles',
    confirmLabel: 'Réinitialiser', cancelLabel: 'Annuler',
  }).catch(() => false);
  if (!ok) return;

  const b = { ...STORE.bastion };
  b.salles = {};
  await _save(b);
  showNotif('Salles réinitialisées.', 'success');
}

// Catégorise un item du coffre pour le filtrage. Heuristique :
//   1. item.originalItem.type / .categorie  → cohérent avec la boutique
//   2. fallback sur emoji
//   3. fallback "autre"
const CHEST_TYPES = {
  armes: 'Armes', armures: 'Armures', potions: 'Potions', scrolls: 'Livres et parchemins',
  bijoux: 'Bijoux', ressources: 'Ressources', autre: 'Autres',
};

function _coffreItemCategory(item, catalogItem) {
  const o = item.originalItem || item;
  const type = _norm(o.type || o.categorie || catalogItem?.type || catalogItem?.categorie || '');
  if (/parchemin|scroll|grimoire|tome|livre|lettre|livret|document/.test(type)) return 'scrolls';
  if (/armure|armor|bouclier|casque|cape|gantelet|botte|torse|heaume/.test(type)) return 'armures';
  if (/arme|epee|lance|hache|dague|\barcs?\b|arbalete|baton/.test(type)) return 'armes';
  if (/potion|elixir|breuvage|antidote/.test(type)) return 'potions';
  if (/bijou|anneau|collier|amulette/.test(type)) return 'bijoux';
  if (/ressource|mater|minera|composant|ingredient/.test(type)) return 'ressources';
  const fallback = item.emoji || o.icone || '';
  if (/⚔|🗡|🏹|🪓|🔪|🛠/.test(fallback)) return 'armes';
  if (/🛡|🎽|👢|👑/.test(fallback)) return 'armures';
  if (/🧪|💚|⚗/.test(fallback)) return 'potions';
  if (/📜|📕|📖|📚/.test(fallback)) return 'scrolls';
  if (/💎|💍|🏵/.test(fallback)) return 'bijoux';
  return 'autre';
}

function _bastionSetCoffreFilter(cat) {
  STORE.coffreFilter = cat;
  STORE.coffreOpen = null;
  _refreshChest();
}
function _bastionSetCoffreSearch(value) {
  STORE.coffreSearchRaw = value;
  STORE.coffreSearch = _norm(value);
  _refreshChest();
}

function _bastionCoffreOpen(id) {
  STORE.coffreOpen = STORE.coffreOpen === id ? null : id;
  STORE.takeQty = 1;
  STORE.takeChar = _bastionScopeChar()?.id || '';
  _refreshChest();
  const panel = document.querySelector('.bs-take');
  if (panel && panel.getBoundingClientRect().bottom > window.innerHeight - 80) panel.scrollIntoView({ block: 'center' });
}

function _bastionCoffreQty(delta, max) {
  const field = document.getElementById('bas-wd-qte');
  if (!field) return;
  const amount = (Number(field.value) || 0) + Number(delta);
  field.value = STORE.takeQty = Math.max(1, Math.min(Number(max) || 1, Math.trunc(amount)));
}

async function _bastionCoffreTake(id) {
  const field = document.getElementById('bas-wd-qte');
  if (!field || !field.reportValidity() || STORE.coffreOpen !== id || STORE.transferInProgress) return;
  await _bastionDoWithdraw(id);
  if (STORE.coffreOpen === id) STORE.coffreOpen = null;
  if (STATE.currentPage === 'bastion' && STORE.tab === 'coffre') _renderPage();
}
function _bastionCoffreExpand() { _bastionSelectRoom('entrepot'); }

function _withdrawRow(item, chars, scope) {
  const max = item.quantite || 1;
  const qty = Math.min(max, STORE.takeQty);
  const selected = chars.find(c => c.id === STORE.takeChar) || scope;
  return `<div class="bs-take">
    <label>Destinataire
      <select class="bs-select" id="bas-wd-char" data-change="_bastionTakeChar">${chars.map(c =>
        `<option value="${_esc(c.id)}"${c.id === selected.id ? ' selected' : ''}>${_esc(c.nom || '?')}</option>`
      ).join('')}</select>
    </label>
    <div class="bs-step">
      <button type="button" class="bs-btn" aria-label="Diminuer" data-action="_bastionCoffreQty" data-delta="-1" data-max="${max}">−</button>
      <input type="number" id="bas-wd-qte" min="1" max="${max}" required inputmode="numeric" value="${qty}" aria-label="Quantité à prendre" data-input="_bastionTakeQty">
      <button type="button" class="bs-btn" aria-label="Augmenter" data-action="_bastionCoffreQty" data-delta="1" data-max="${max}">+</button>
    </div>
    ${max > 1 ? `<button type="button" class="bs-link" data-action="_bastionCoffreQty" data-delta="${max}" data-max="${max}">Tout</button>` : ''}
    <button type="button" class="bs-btn is-primary" data-action="_bastionCoffreTake" data-id="${_esc(item.id)}">Confirmer</button>
  </div>`;
}

function _chestList(b, chars) {
  const hasEligibleChar = chars.length > 0;
  const canMoveItems = hasEligibleChar;
  const scope = _bastionScopeChar();
  // Les anciens dépôts n'indiquent que le nom de la besace, pas l'identifiant du personnage.
  const depositSource = scope?.nom ? `🎒 ${scope.nom}`.slice(0, 100) : '';
  const rows = (b.coffre || []).map((item, index) => {
    const doc = bastionChestDocumentItem(item);
    const shopItem = _findShopItem(doc.itemId);
    const category = _coffreItemCategory(item, shopItem);
    const readable = getInventoryReadableDocument(doc, shopItem);
    const source = String(item.source || '').replace(/^\s*\p{Extended_Pictographic}\uFE0F?\s*/u, '');
    const mine = !!depositSource && item.source === depositSource;
    return { item, index, category, readable, source, mine, shopItem };
  }).filter(({item, source, category}) => !STORE.coffreSearch
    || _norm([item.nom, source, CHEST_TYPES[category]].join(' ')).includes(STORE.coffreSearch));
  const counts = { all: rows.length, mine: 0, readable: 0 };
  rows.forEach(row => {
    counts[row.category] = (counts[row.category] || 0) + 1;
    if (row.mine) counts.mine++;
    if (row.readable) counts.readable++;
  });
  const selected = STORE.coffreFilter;
  const categories = Object.entries({ all: 'Tout', mine: 'Mes dépôts', readable: 'À lire', ...CHEST_TYPES })
    .filter(([id]) => id === 'all' || id === selected || counts[id]);
  const filters = categories.map(([id,label]) => `<option value="${id}"${id === selected ? ' selected' : ''}>${label} (${counts[id] || 0})</option>`).join('');
  const filtered = rows.filter(({category, mine, readable}) =>
    selected === 'all' || selected === category || (selected === 'mine' && mine) || (selected === 'readable' && readable));
  filtered.sort((a, b) => STORE.chestOrder === 'name' ? String(a.item.nom || '').localeCompare(b.item.nom,'fr')
    : STORE.chestOrder === 'count' ? b.item.quantite - a.item.quantite
    : (b.item.weekAdded || 0) - (a.item.weekAdded || 0) || b.index - a.index);
  const list = `<div class="bs-chest-row bs-columns"><span>Objet</span><span>Provenance</span><span>Qté</span></div>
    ${filtered.map(({ item, category, source, readable, shopItem }) => {
      const open = canMoveItems && STORE.coffreOpen === item.id;
      return `<div class="bs-chest-row${open ? ' is-open' : ''}">
        ${_itemThumb(item.originalItem || item, shopItem)}
        <span class="bs-row-label">${readable ? `<button type="button" class="bs-read" data-action="_bastionReadChestItem" data-id="${_esc(item.id)}"><b>${_esc(item.nom)}</b>${_bsIcon('book')}Lire</button>` : `<b>${_esc(item.nom)}</b>`}
          <small>${CHEST_TYPES[category]}<span class="bs-origin-mobile"> · ${_esc(source || 'Bastion')}</span></small>
        </span>
        <span class="bs-origin">${_esc(source || 'Bastion')}<small>Période ${Number(item.weekAdded) || '—'}</small></span>
        <b class="bs-qty">${Number(item.quantite) || 1}</b>
        ${canMoveItems ? `<button type="button" class="bs-btn" data-action="_bastionCoffreOpen" data-id="${_esc(item.id)}" aria-expanded="${open}" aria-label="${open ? 'Annuler' : 'Prendre'} : ${_esc(item.nom || 'Objet')}">${open ? 'Annuler' : 'Prendre'}</button>` : ''}
      </div>${open ? _withdrawRow(item, chars, scope) : ''}`;
    }).join('') || `<div class="bs-no-match">${b.coffre?.length
      ? 'Aucun objet ne correspond.<button type="button" class="bs-link" data-action="_bastionClearChest">Effacer les filtres</button>'
      : 'Le coffre est vide. Dépose un objet ou attends la prochaine production.'}</div>`}`;
  return { list, filters };
}

function _refreshChest() {
  const view = document.getElementById('bs-chest-list');
  if (!view || !STORE.bastion) return;
  const { list, filters } = _chestList(STORE.bastion, _eligibleChars());
  view.innerHTML = list;
  const filter = document.getElementById('bs-chest-filter');
  if (filter) filter.innerHTML = filters;
}

function _bagRows(full) {
  const groups = STORE.bagDeposit?.groups || [];
  const query = _norm(STORE.bagQuery);
  return groups.map((group, index) => {
    const item = group.item;
    if (query && !_norm(item.nom).includes(query)) return '';
    return `<div class="bs-bag-line">
      ${_itemThumb(item, _findShopItem(item.itemId))}
      <span class="bs-row-label"><b>${_esc(item.nom || 'Objet')}</b><small>${plural(group.totalQte, 'exemplaire')}${item.rarete ? ` · ${_esc(item.rarete)}` : ''}</small></span>
      <button type="button" class="bs-link" data-action="_bastionDepositFromBag" data-index="${index}" title="${full ? 'Coffre plein' : 'Déposer au coffre'}" aria-label="Déposer au coffre : ${_esc(item.nom || 'objet')}"${full ? ' disabled' : ''}>Déposer</button>
    </div>`;
  }).join('') || `<p class="bs-no-match">${query ? 'Aucun objet ne correspond.' : 'Aucun objet non équipé.'}</p>`;
}

function _searchBag(value) {
  STORE.bagQuery = value;
  const list = document.getElementById('bs-bag-list');
  if (list && STORE.bastion) list.innerHTML = _bagRows(_bastionInvCount(STORE.bastion) >= _bastionCapacity(STORE.bastion));
}

function _chestMode(mode) {
  const layout = document.querySelector('.bs-vault');
  if (!layout) return;
  STORE.chestMode = mode;
  layout.dataset.mode = mode;
  layout.querySelectorAll('[data-mode]').forEach(btn => btn.setAttribute('aria-pressed', btn.dataset.mode === mode));
  _bsScrollTop();
}

let _chestReaderRequest = 0;
async function _bastionReadChestItem(id) {
  const entry = STORE.bastion?.coffre?.find(item => item.id === id);
  if (!entry || STATE.currentPage !== 'bastion' || _bsGetTab() !== 'coffre') return;
  const item = bastionChestDocumentItem(entry);
  const adventureId = STATE.adventure?.id;
  const bastionId = STORE.bastionId;
  const request = ++_chestReaderRequest;
  const content = await loadItemDocument(item, _findShopItem(item.itemId));
  if (request !== _chestReaderRequest || STATE.adventure?.id !== adventureId || STORE.bastionId !== bastionId ||
      STATE.currentPage !== 'bastion' || _bsGetTab() !== 'coffre') return;
  if (!STORE.bastion?.coffre?.some(item => item.id === id)) { showNotif('Cet objet n’est plus dans le coffre.', 'info'); return; }
  if (!content) { showNotif('Aucun texte à lire pour cet objet.', 'info'); return; }
  openItemDocumentReader({ item, content, context: `Document du coffre · ${STORE.bastion.nom || 'Bastion'}`, returnLabel: 'Retour au coffre', compact: true });
}

function _renderCoffre(b) {
  const used = _bastionInvCount(b);
  const capacity = _bastionCapacity(b);
  const isFull = used >= capacity;
  const chars = _eligibleChars();
  const scope = _bastionScopeChar();
  const canDepositItems = !!scope;
  const besace = scope ? bastionDepositGroups(scope) : [];
  STORE.bagDeposit = besace.length ? { bastionId: STORE.bastionId, charId: scope.id, groups: besace } : null;
  const bagMode = canDepositItems && STORE.chestMode === 'bag';
  const recent = (b.historique || []).filter(e => isPublicBastionEntry(e) && ['depot', 'retrait', 'depot_item', 'retrait_item', 'week'].includes(e.type)).slice(0, 5);
  const { list, filters } = _chestList(b, chars);
  return `<div class="bs-vault" data-mode="${bagMode ? 'bag' : 'chest'}">
    <header class="bs-vault-total">
      <div class="bs-balance">
        <div><div class="bs-label">${_bsIcon('coins')}Trésor commun</div>
          <strong>${formatGold(b.or)} <small>or</small></strong></div>
        ${_treasuryActions(b)}
      </div>
      <div class="bs-storage${isFull ? ' is-full' : ''}">
        <div class="bs-label">${_bsIcon('chest')}${isFull ? 'Coffre plein' : plural(capacity - used,'place') + (capacity - used === 1 ? ' libre' : ' libres')} <b>${used} / ${capacity}</b></div>
        ${_meter(used, capacity, 'Occupation du coffre')}
        ${_getRoomDef('entrepot',b) ? `<button type="button" class="bs-link" data-action="_bastionCoffreExpand">Entrepôt${_bsIcon('arrow')}</button>` : ''}
      </div>
    </header>
    ${scope ? `<div class="bs-chest-mode bs-filters">
      <button type="button" data-action="_bastionChestMode" data-mode="chest" aria-pressed="${!bagMode}">Coffre</button>
      <button type="button" data-action="_bastionChestMode" data-mode="bag" aria-pressed="${bagMode}">Ma besace <span>${besace.length}</span></button>
    </div>` : ''}
    <section class="bs-stock">
      <div class="bs-section-head">
        <h2>Objets<span> du coffre</span></h2>
        ${canDepositItems ? `<button type="button" class="bs-btn is-primary" data-action="_bastionOpenDeposit" ${isFull ? 'disabled' : ''}>${_bsIcon('plus')}${isFull ? 'Coffre plein' : 'Déposer<span> un objet</span>'}</button>` : ''}
      </div>
      <div class="bs-stock-controls">
        <label class="bs-search">${_bsIcon('search')}
          <input type="search" id="bas-coffre-q" data-input="_bastionSetCoffreSearch" value="${_esc(STORE.coffreSearchRaw)}" placeholder="Objet, origine ou catégorie…" aria-label="Rechercher dans le coffre">
        </label>
        <select id="bs-chest-filter" class="bs-select" aria-label="Filtrer les objets" data-change="_bastionChestFilter">${filters}</select>
        <select class="bs-select" data-change="_bastionChestOrder" aria-label="Trier les objets">
          ${[['recent','Derniers dépôts'], ['name','Nom A à Z'], ['count','Quantité']].map(([value,label]) =>
            `<option value="${value}"${STORE.chestOrder === value ? ' selected' : ''}>${label}</option>`).join('')}
        </select>
      </div>
      <div id="bs-chest-list">${list}</div>
    </section>
    <aside class="bs-stock-side">
      ${scope ? `<section class="bs-bag">
        <div class="bs-section-head">
          <h2>Ma besace</h2><span>${characterAvatarHtml(scope, { size: 25, radius:'50%', border:'0' })}${_esc(scope.nom)}</span>
        </div>
        <label class="bs-search">${_bsIcon('search')}<input id="bs-bag-q" type="search" data-input="_bastionBagSearch" aria-label="Rechercher dans ma besace" value="${_esc(STORE.bagQuery)}" placeholder="Objets non équipés…"></label>
        ${isFull ? '<p class="bs-warning">Le coffre est plein.</p>' : ''}
        <div id="bs-bag-list" data-scroll-key="coffre-besace">${_bagRows(isFull)}</div>
      </section>` : ''}
      <section class="bs-recent">
        <div class="bs-section-head"><h2>Mouvements</h2><button type="button" class="bs-link" data-action="_bastionOpenHistory">Historique</button></div>
        ${recent.map(row => `<div class="bs-activity"><span>${_esc(String(row.msg || '').replace(/^\s*\p{Extended_Pictographic}\uFE0F?\s*/u, ''))}</span><time>P. ${Number(row.week) || '—'}</time></div>`).join('') || '<p class="bs-empty-copy">Aucun mouvement récent.</p>'}
      </section>
    </aside>
  </div>`;
}

// ══════════════════════════════════════════════════════════════════════════════
// QUÊTES DU BASTION
// Stockées dans `b.bastionQuests = [{ id, titre, description, recompense, statut, createdAt, updatedAt, updatedBy }]`
// statut : 'ouverte' | 'en_cours' | 'terminee' | 'echouee'
// ══════════════════════════════════════════════════════════════════════════════
const BQ_STATUTS = {
  ouverte:   { lbl: 'Ouverte',     color: '#7eb0ff' },
  en_cours:  { lbl: 'En cours',    color: '#e8b84b' },
  terminee:  { lbl: 'Terminée',    color: '#22c38e' },
  echouee:   { lbl: 'Échouée',     color: '#ff5a7e' },
}

function _bastionOpenQuestEditor(questId) {
  if (!STATE.isAdmin || !STORE.bastion) return;
  const q = questId ? STORE.bastion.bastionQuests?.find(x => x.id === questId) : null;
  if (questId && !q) { showNotif('Cette quête n’existe plus.', 'info'); return; }
  STORE.editingQuest = { bastionId: STORE.bastion.id, original: q };
  openModal(q ? 'Modifier la quête' : 'Nouvelle quête', `<div class="bs-quest-editor">
    <label for="bq-titre">Titre</label>
    <input id="bq-titre" data-modal-initial-focus value="${_esc(q?.titre || '')}" placeholder="Retrouver les plans de la forge">
    <div class="bs-quest-statut-seg" role="group" aria-label="Statut de la quête">
      ${Object.entries(BQ_STATUTS).map(([k, v]) => `<button type="button" class="bs-quest-statut-opt" style="--c:${v.color}"
        data-action="_bastionSetQuestStatut" data-statut="${k}" aria-pressed="${(q?.statut || 'ouverte') === k}">${v.lbl}</button>`).join('')}
    </div>
    <input type="hidden" id="bq-statut" value="${_esc(q?.statut || 'ouverte')}">
    <label for="bq-desc">Description</label>
    <textarea id="bq-desc" rows="5" placeholder="Objectif, lieu, indices…">${_esc(q?.description || '')}</textarea>
    <label for="bq-recompense">Récompense</label>
    <input id="bq-recompense" value="${_esc(q?.recompense || '')}" placeholder="200 or, accès au niveau III de la forge…">
    <div class="bs-dialog-actions">
      ${q ? `<button type="button" class="bs-btn is-danger" data-action="_bastionDeleteQuest" data-id="${_esc(q.id)}" aria-label="Supprimer la quête" title="Supprimer la quête">${_bsIcon('trash')}</button>` : ''}
      <button type="button" class="bs-btn" data-action="_bastionCloseModal">Annuler</button>
      <button type="button" class="bs-btn is-primary" data-action="_bastionSaveQuest" data-id="${_esc(q?.id || '')}">${q ? 'Enregistrer' : 'Créer la quête'}</button>
    </div>
  </div>`, { subtitle: STORE.bastion.nom || 'Bastion' });
}

function _questStillCurrent(id) {
  const { original, bastionId } = STORE.editingQuest || {};
  const b = STORE.bastion;
  if (b && b.id === bastionId && (!id || (original?.id === id
    && _periodRevision(original) === _periodRevision(b.bastionQuests?.find(q => q.id === id))))) return true;
  showNotif('Cette quête a changé. Rouvre-la pour vérifier la dernière version.', 'info');
  return false;
}


// Sélecteur segmenté de statut (sans re-render → conserve la saisie du formulaire).
function _bastionSetQuestStatut(btn) {
  const statut = btn?.dataset?.statut || 'ouverte';
  const hidden = document.getElementById('bq-statut');
  if (hidden) hidden.value = statut;
  document.querySelectorAll('.bs-quest-statut-opt').forEach(el => {
    const on = el.dataset.statut === statut;
    el.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

async function _bastionSaveQuest(id) {
  if (!STATE.isAdmin || !_questStillCurrent(id)) return;
  const titre = document.getElementById('bq-titre')?.value?.trim();
  if (!titre) { showNotif('Le titre est requis.', 'error'); return; }
  const data = {
    id:          id || `bq_${Date.now().toString(36)}`,
    titre,
    description: document.getElementById('bq-desc')?.value?.trim() || '',
    recompense:  document.getElementById('bq-recompense')?.value?.trim() || '',
    statut:      document.getElementById('bq-statut')?.value || 'ouverte',
  };
  // À la création uniquement : Firestore refuse `undefined` (l'édition conserve createdAt).
  if (!id) data.createdAt = Date.now();
  const before = STORE.bastion;
  const b = { ...before };
  const old = STORE.editingQuest?.original;
  if (old && ['titre','statut','description','recompense'].every(key => (old[key] || '') === data[key])) {
    closeModal();
    return;
  }
  data.updatedAt = data.createdAt || Math.max(Date.now(), bastionQuestVersion(old) + 1);
  data.updatedBy = STATE.user.uid;
  b.bastionQuests = [...(b.bastionQuests || [])];
  if (id) {
    const idx = b.bastionQuests.findIndex(q => q.id === id);
    if (idx >= 0) b.bastionQuests[idx] = { ...b.bastionQuests[idx], ...data };
  } else {
    b.bastionQuests.push(data);
    _addHistorique(b, 'quest', `Nouvelle quête du Bastion : ${titre}`);
  }
  if (!await _commitBastionUpdate(before, { bastionQuests: b.bastionQuests, historique: b.historique })) return;
  closeModal();
  showNotif(id ? 'Quête mise à jour.' : 'Quête créée.', 'success');
}

async function _bastionDeleteQuest(id) {
  if (!STATE.isAdmin || !_questStillCurrent(id)) return;
  const ok = await confirmModal('Supprimer cette quête définitivement ?', {
    title: 'Supprimer la quête', confirmLabel: 'Supprimer', cancelLabel: 'Annuler',
  }).catch(() => false);
  if (!ok || !_questStillCurrent(id)) return;
  const before = STORE.bastion;
  const bastionQuests = (before.bastionQuests || []).filter(q => q.id !== id);
  if (!await _commitBastionUpdate(before, { bastionQuests })) return;
  closeModal();
  showNotif('Quête supprimée.', 'success');
}

function _renderHistorique(b) {
  const history = (b.historique || []).filter(isPublicBastionEntry);
  STORE.historyView = { bastionId: b.id, history };
  const date = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return `<div class="bs-history-modal">
    ${history.length ? `<label class="bs-search">${_bsIcon('search')}
      <input type="search" aria-label="Rechercher dans les mouvements" placeholder="Nom, salle, période…" data-input="_bastionSearchHistory">
    </label>` : ''}
    <div class="bs-log">${history.map((e, idx) => {
      const dt = new Date(Number(e.ts));
      const msg = _repairBastionText(e.msg).replace(/^\s*\p{Extended_Pictographic}\uFE0F?\s*/u, '');
      return `<div class="bs-log-item">
        <small>Période ${_esc(String(e.week || '—'))}</small>
        <span>${_esc(msg)}${e.ts && Number.isFinite(dt.getTime()) ? `<time datetime="${dt.toISOString()}">${date.format(dt)}</time>` : ''}</span>
        ${STATE.isAdmin ? `<button type="button" class="bs-link" data-action="_bastionDeleteHisto" data-idx="${idx}" aria-label="Supprimer cette ligne" title="Supprimer cette ligne">${_bsIcon('trash')}</button>` : ''}
      </div>`;
    }).join('')}</div>
    <p class="bs-no-match"${history.length ? ' hidden' : ''}>Aucun mouvement à afficher.</p>
  </div>`;
}

function _bastionOpenHistory() {
  if (!STORE.bastion) return;
  openModal('Historique', _renderHistorique(STORE.bastion), {
    subtitle: `${STORE.bastion.nom || 'Bastion'} · Mouvements récents`,
  });
}

function _bastionSearchHistory(el) {
  const body = el.closest('.bs-history-modal');
  const words = _norm(el.value).split(/\s+/).filter(Boolean);
  let count = 0;
  body.querySelectorAll('.bs-log-item').forEach(row => {
    const text = _norm(row.textContent);
    row.hidden = !words.every(word => text.includes(word));
    if (!row.hidden) count++;
  });
  body.querySelector('.bs-no-match').hidden = count > 0;
}

async function _bastionDeleteHisto(idx) {
  const view = STORE.historyView;
  const entry = view?.history[idx];
  const before = STORE.bastion;
  if (!STATE.isAdmin || !entry || !before || before.id !== view.bastionId) return;
  // Une transaction reçue depuis l’ouverture peut avoir décalé toutes les lignes.
  const at = (before.historique || []).findIndex(e => _periodRevision(e) === _periodRevision(entry));
  if (at < 0) { _bastionOpenHistory(); return; }
  const ok = await confirmModal('Seule cette ligne sera retirée, sans modifier le trésor ni le coffre.', {
    title: 'Retirer ce mouvement de l’historique ?', confirmLabel: 'Retirer la ligne', cancelLabel: 'Annuler',
  }).catch(() => false);
  if (!ok) return;
  const historique = before.historique.filter((_, n) => n !== at);
  // Supprimer la trace d’un transfert ne réautorise jamais l’annulation de la période.
  const reset = before._undoSnapshot && (!_canUndoPeriod(before) || at === 0);
  if (await _commitBastionUpdate(before, { historique, ...(reset ? { _undoSnapshot: null } : {}) })) {
    _bastionOpenHistory();
  }
}


// ══════════════════════════════════════════════════════════════════════════════
// MUR DES ANNONCES — communication entre joueurs (messages, quêtes, offres, demandes)
// ══════════════════════════════════════════════════════════════════════════════
// Délègue au helper partagé (robuste aux horodatages absents/Timestamp).
// Repli '' pour conserver le comportement « rien si pas d'horodatage ».
function _annonceTimeAgo(ts) {
  return timeAgo(ts, { invalid: '', prefix: 'il y a ', maxDays: 7 });
}

function _wallCharacters() {
  return getVisibleCharacters({ sorted: true });
}

function _wallEnsureCharacter() {
  const chars = _wallCharacters();
  if (!chars.some(char => char.id === _wallUi.charId)) {
    _wallUi.charId = getDefaultCharForUser(chars, STATE.user?.uid)?.id || chars[0]?.id || '';
  }
  return chars;
}

function _wallIdentity(charId = _wallUi.charId) {
  const uid = STATE.user?.uid || '';
  const char = _wallCharacters().find(item => item.id === charId);
  if (char) return {
    uid,
    charId: char.id,
    charName: char.nom || 'Personnage',
    charImage: /^https?:/i.test(char.photo || char.image || '') ? (char.photo || char.image) : '',
  };
  // Le MJ peut modérer et publier sans devoir créer un personnage factice.
  if (STATE.isAdmin && uid) return {
    uid,
    charId: `user:${uid}`,
    charName: STATE.profile?.pseudo || 'Maître du jeu',
    charImage: '',
  };
  return null;
}

function _wallAvatar(identity, size = 38) {
  const char = (STATE.characters || []).find(item => item.id === identity?.charId);
  return characterAvatarHtml(char || {
    nom: identity?.charName || 'Personnage',
    photo: identity?.charImage || '',
  }, { size, className: 'bs-wall-avatar' });
}

function _wallText(text) {
  return applyEmotes(linkify(_esc(text || '')), _wallEmotes).replace(/\n/g, '<br>');
}

function _wallAllPosts() {
  const extra = _feeds.linkedPost;
  const posts = [..._annonces, ..._legacyAnnonces];
  if (extra && !posts.some(post => post.id === extra.id)) posts.push(extra);
  return sortBastionWallPosts(posts);
}

function _wallPostById(id) {
  return _wallAllPosts().find(post => post.id === id) || null;
}

// Quota : l'accusé serveur (`bastionWallReads/{uid}`) part au premier rendu de
// chaque visite du Mur (tout ce qui précède est vu, sur tous les appareils),
// puis seulement quand le Mur affiche une activité nouvelle (publication,
// réponse, réaction, modification). Avant, chaque rendu (filtre, saisie, « plus
// de publications »…) le réécrivait toutes les 5 s, et un minuteur en attente
// l'écrivait même depuis l'onglet Coffre. Un envoi refusé libère la garde : le
// rendu suivant le retente. La pastille et le seuil local suivent chaque rendu.
function _wallMarkSeen() {
  if (STATE.currentPage !== 'bastion' || STORE.tab !== 'mur') return;
  // Attendre la première vue complète : les publications, les réponses et le
  // dernier accusé peuvent arriver dans n’importe quel ordre.
  if (document.hidden || !_feeds.historyReady || !_feeds.commentsReady || !_feeds.legacyReady || !_feeds.readReady) return;
  if (!_annonces.length && !_legacyAnnonces.length && !_wallComments.length && !bastionWallHasUnread()) return;
  // La lecture suit la dernière activité observée, pas l’horloge du lecteur.
  // Une ancienne publication ouverte par lien ne crée pas de nouvelle activité.
  const posts = [..._annonces, ..._legacyAnnonces];
  const seenAt = bastionWallReadThrough(bastionWallLastActivity(posts, _wallComments));
  if (seenAt > bastionWallSeenAt()) {
    rememberBastionWallRead(seenAt);
    refreshBastionWallDot();
  }
  if (!STATE.user?.uid || !seenAt) return;
  const sig = _wallActivitySig(posts, _wallComments);
  if (sig === _wallSeenSig) return;
  // La temporisation utilise uniquement l’heure de ce client. Un horodatage
  // distant en avance ne doit ni repousser ni répéter indéfiniment l’envoi.
  const now = Date.now();
  const elapsed = now - _wallSeenWriteAt;
  if (elapsed >= 0 && elapsed < 5000) {
    clearTimeout(_wallSeenTimer);
    _wallSeenTimer = setTimeout(() => { _wallSeenTimer = null; _wallMarkSeen(); }, 5050 - elapsed);
    return;
  }
  _wallSeenWriteAt = now;
  const send = ++_wallSeenSend;
  _wallSeenSig = sig;
  void saveDoc('bastionWallReads', STATE.user.uid, {
    uid: STATE.user.uid,
    seenAt,
    lastActivityAt: bastionWallLastActivity(posts, _wallComments),
    updatedAt: now,
  }, { silent: true }).catch(error => {
    if (send === _wallSeenSend && _wallSeenSig === sig) _wallSeenSig = null;
    console.debug('[bastion] lecture conservée localement', error?.code || error);
  });
}

function _wallMentionSuggestions() {
  const match = _wallUi.draftText.match(/(?:^|\s)@([^@\n]{0,40})$/u);
  if (!match) return '';
  const query = _norm(match[1] || '');
  const suggestions = (STATE.characters || [])
    .filter(character => character?.nom && character.id !== _wallUi.charId)
    .filter(character => !query || _norm(character.nom).includes(query))
    .slice(0, 6);
  if (!suggestions.length) return '';
  return `<div class="bs-wall-mention-suggestions"><small>Mentionner</small>${suggestions.map(character => `<button type="button" data-action="_bastionWallMention" data-name="${_esc(character.nom)}">${_wallAvatar({ charId: character.id, charName: character.nom, charImage: character.photo || '' }, 24)}<span>${_esc(character.nom)}</span></button>`).join('')}</div>`;
}

function _wallComposerMedia() {
  if (!_wallUi.images.length) return '';
  return `<div class="bs-wall-compose-media">
    ${_wallUi.images.map((src, index) => `<figure><img src="${_esc(src)}" alt="Image ${index + 1}"><button type="button" data-action="_bastionWallRemoveImage" data-index="${index}" aria-label="Retirer l'image ${index + 1}">×</button></figure>`).join('')}
  </div>`;
}

function _wallPicker() {
  if (!_wallUi.pickerOpen) return '';
  return `<div class="bs-wall-picker" id="bs-wall-picker" aria-label="Émojis et émotes">
    ${_wallEmotes.length ? `<section><strong>Émotes de l’aventure</strong><div class="bs-wall-picker-row bs-wall-picker-emotes">${_wallEmotes.map(emote => `<button type="button" data-action="_bastionWallInsert" data-token=":${_esc(emote.name)}:" title=":${_esc(emote.name)}:"><img src="${_esc(emote.url)}" alt=":${_esc(emote.name)}:" loading="lazy"></button>`).join('')}</div></section>` : ''}
    ${EMOJI_CATEGORIES.map(category => `<section><strong>${_esc(category.label)}</strong><div class="bs-wall-picker-row">${category.emojis.map(token => `<button type="button" data-action="_bastionWallInsert" data-token="${token}" title="${token}">${token}</button>`).join('')}</div></section>`).join('')}
  </div>`;
}

function _wallReactionVisual(token) {
  const emote = _wallEmotes.find(item => `:${item.name}:` === token);
  return emote
    ? `<img class="bs-wall-reaction-emote" src="${_esc(emote.url)}" alt="${_esc(token)}" loading="lazy">`
    : _esc(token);
}

function _dismissWallChoice(focus = false) {
  if (!_wallUi.menuPostId && !_wallUi.reactionPostId) return;
  const trigger = document.querySelector('.bs-w-menu-btn[aria-expanded=true], .bs-w-rx-open[aria-expanded=true]');
  _wallUi.menuPostId = _wallUi.reactionPostId = '';
  document.querySelector('.bs-wall-post-menu')?.remove();
  document.querySelector('.bs-wall-reaction-picker')?.remove();
  trigger?.setAttribute('aria-expanded', 'false');
  trigger?.classList.remove('active');
  if (focus) trigger?.focus({ preventScroll: true });
}

function _toggleWallChoice(btn, reactions = false) {
  const post = _wallPostById(btn.dataset.id);
  const expanded = btn.getAttribute('aria-expanded') === 'true';
  _dismissWallChoice();
  if (!post || expanded) return;
  if (reactions) {
    _wallUi.reactionPostId = post.id;
    btn.classList.add('active');
    btn.closest('.bs-w-post-ft').insertAdjacentHTML('beforebegin', _wallReactionPicker(post.id));
  } else {
    _wallUi.menuPostId = post.id;
    btn.insertAdjacentHTML('afterend', _wallPostMenu(post));
  }
  btn.setAttribute('aria-expanded', 'true');
  const panel = btn.closest('.bs-w-post').querySelector('.bs-wall-post-menu, .bs-wall-reaction-picker');
  panel?.scrollIntoView({ block: 'nearest' });
  if (btn.matches(':focus-visible')) panel?.querySelector('button')?.focus({ preventScroll: true });
}

function _wallReactionPicker(postId) {
  if (_wallUi.reactionPostId !== postId) return '';
  const emotes = _wallEmotes.length ? `<section><strong>Émotes de l’aventure</strong><div class="bs-wall-reaction-grid bs-wall-reaction-grid-emotes">${_wallEmotes.map(emote => {
    const token = `:${emote.name}:`;
    return `<button type="button" data-action="_bastionWallReact" data-id="${_esc(postId)}" data-reaction="${_esc(token)}" title="${_esc(token)}"><img src="${_esc(emote.url)}" alt="${_esc(token)}" loading="lazy"></button>`;
  }).join('')}</div></section>` : '';
  const emojis = EMOJI_CATEGORIES.map(category => `<section><strong>${_esc(category.label)}</strong><div class="bs-wall-reaction-grid">${category.emojis.map(token => `<button type="button" data-action="_bastionWallReact" data-id="${_esc(postId)}" data-reaction="${token}" title="${token}">${token}</button>`).join('')}</div></section>`).join('');
  return `<div class="bs-wall-reaction-picker" aria-label="Choisir une réaction">${emotes}${emojis}</div>`;
}

// Sous-titre d'un post : classe/métier du personnage (si connu) + ancienneté.
function _wallCharSub(charId, ago) {
  const c = (STATE.characters || []).find(x => x.id === charId);
  const role = c?.classe || c?.class || c?.metier || c?.role || c?.race || '';
  return role ? `${_esc(role)} · ${ago}` : ago;
}

function _wallComposer() {
  _wallEnsureCharacter();
  const identity = _wallIdentity();
  if (!identity) {
    return `<div class="bs-section bs-w-compose" id="bs-wall-composer"><div class="bs-wall-no-character"><strong>Choisis ton identité</strong><p>Il faut un personnage de cette aventure pour écrire, réagir ou répondre sur le mur.</p><button type="button" class="bs-btn" data-navigate="characters">Voir mes personnages</button></div></div>`;
  }
  const PH = {
    message: 'Une nouvelle à partager avec le Bastion ?',
    quete:   'Pour quelle mission recherches-tu des compagnons ? Précise le lieu et la récompense…',
    offre:   'Que proposes-tu ? Un service, ou joins un objet de ton inventaire ci-dessous…',
    demande: 'De quoi as-tu besoin ?',
  };
  const PUBLISH = { message: 'Publier', quete: 'Publier l’appel', offre: 'Publier l’offre', demande: 'Publier la demande' };
  const typeBtns = Object.entries(BASTION_WALL_TYPES).map(([id, type]) =>
    `<button type="button" class="bs-w-tpick${_wallUi.type === id ? ' on' : ''}" style="--tc:${type.color}" data-action="_bastionSetAnnonceType" data-type="${id}" aria-pressed="${_wallUi.type === id}" title="${_esc(type.description)}"><i aria-hidden="true"></i>${_esc(type.label)}</button>`
  ).join('');
  const canPost = _wallUi.draftText.trim() || _wallUi.images.length;
  // Offre : l'objet vendu se joint ici → vente automatique au Marché.
  const sellHint = _wallUi.type === 'offre' && _eligibleChars().length ? `<div class="bs-w-sell-hint">
      <span>Pour vendre directement au Marché, choisis un objet et son prix.</span>
      <button type="button" class="bs-btn" data-action="_mkOpenSell" data-from="composer">${_bsIcon('market')} Joindre un objet</button>
    </div>` : '';
  return `<section class="bs-section bs-w-compose" id="bs-wall-composer" data-author="${_esc(identity.charId)}" data-kind="${_wallUi.type}">
    <div class="bs-w-compose-head">
      ${_wallAvatar(identity, 32)}
      <b>${_esc(identity.charName)}</b>
      <div class="bs-filters bs-w-tpicks" role="group" aria-label="Catégorie de la publication">${typeBtns}</div>
    </div>
    <div id="bs-annonce-text" class="bs-w-editor" contenteditable="true" role="textbox" aria-label="Texte de la publication" aria-multiline="true" data-input="_bastionWallDraft" data-placeholder="${_esc(PH[_wallUi.type] || PH.message)}">${applyEmotes(_esc(_wallUi.draftText), _wallEmotes)}</div>
    <div id="bs-wall-mention-slot">${_wallMentionSuggestions()}</div>
    <div id="bs-wall-media-preview">${_wallComposerMedia()}</div>
    ${_wallPicker()}
    ${sellHint}
    <div class="bs-w-compose-ft">
      <button type="button" class="bs-w-tool" data-action="_bastionWallTogglePicker" aria-expanded="${_wallUi.pickerOpen}" aria-label="Émojis et émotes" title="Émojis et émotes">${_bsIcon('smile')}<span>Émotes</span></button>
      <button type="button" class="bs-w-tool" data-action="_bastionWallAddImage" ${_wallUi.images.length >= 3 ? 'disabled' : ''} title="Ajouter une image" aria-label="Ajouter une image">${_bsIcon('image')}<span>Image</span>${_wallUi.images.length ? ` ${_wallUi.images.length}/3` : ''}</button>
      <button type="button" class="bs-btn is-primary" id="bs-wall-publish" data-action="_bastionPostAnnonce" ${canPost ? '' : 'disabled'}>${PUBLISH[_wallUi.type] || PUBLISH.message} ${_bsIcon('send')}</button>
    </div>
  </section>`;
}


function _wallCommentHtml(comment, post) {
  if (comment.charId && !comment.charId.startsWith('user:') && Array.isArray(STATE.characters)
    && !STATE.characters.some(char => char.id === comment.charId)) {
    comment = { ...comment, charName: REMOVED_CHARACTER_NAME, charImage: '' };
  }
  const canDelete = STATE.isAdmin || comment.uid === STATE.user?.uid;
  const isEditing = _wallUi.editCommentId === comment.id;
  return `<div class="bs-w-cmt">
    ${_wallAvatar(comment, 24)}
    <div class="bs-w-cmt-body">${isEditing
      ? `<b>${_esc(comment.charName || 'Personnage')}</b><textarea aria-label="Modifier ma réponse" rows="2" maxlength="1200" data-input="_bastionWallEditCommentDraft">${_esc(_wallUi.editCommentText)}</textarea><div class="bs-w-edit-actions"><button type="button" data-action="_bastionWallCancelCommentEdit">Annuler</button><button type="button" class="bs-btn is-primary" data-action="_bastionWallSaveComment" data-comment="${_esc(comment.id)}">Enregistrer</button></div>`
      : `<span><b>${_esc(comment.charName || 'Personnage')}</b>${_wallText(comment.text)}<small>${_annonceTimeAgo(comment.ts)}${comment.editedAt ? ' · Modifié' : ''}</small></span>`}</div>
    ${canDelete && !post.legacy && !comment.legacy && !isEditing ? `<div class="bs-w-cmt-tools"><button type="button" data-action="_bastionWallEditComment" data-id="${_esc(post.id)}" data-comment="${_esc(comment.id)}" title="Modifier">${_bsIcon('edit')}</button><button type="button" data-action="_bastionWallDeleteComment" data-id="${_esc(post.id)}" data-comment="${_esc(comment.id)}" title="Supprimer">${_bsIcon('trash')}</button></div>` : ''}
  </div>`;
}

function _wallPostMenu(post) {
  if (_wallUi.menuPostId !== post.id) return '';
  // Les publications antérieures à la refonte sont stockées ensemble dans
  // bastionAnnonces/main. Seul le MJ peut réécrire ce document historique : on
  // lui expose donc la suppression, sans proposer les actions incompatibles
  // avec ce format (édition, statut, épinglage).
  if (post.legacy) return STATE.isAdmin ? `<div class="bs-wall-post-menu" role="menu">
    <button type="button" class="is-danger" data-action="_bastionDeleteAnnonce" data-id="${_esc(post.id)}">${_bsIcon('trash')} Supprimer cette ancienne publication</button>
  </div>` : '';
  const mine = post.uid === STATE.user?.uid;
  // Une vente ne se « clôt » pas à la main : elle se conclut par l'achat ou se
  // retire, et une vente close ne se rouvre jamais.
  const statusActions = post.type === 'message' || isMarketListing(post) ? '' : Object.entries(BASTION_WALL_STATUSES)
    .filter(([id]) => id !== post.status)
    .map(([id, status]) => `<button type="button" data-action="_bastionWallSetStatus" data-id="${_esc(post.id)}" data-status="${id}">${_bsIcon({ active: 'undo', resolved: 'check', cancelled: 'close' }[id])} ${status.label}</button>`).join('');
  return `<div class="bs-wall-post-menu" role="menu">
    ${mine || STATE.isAdmin ? `<button type="button" data-action="_bastionWallEditPost" data-id="${_esc(post.id)}">${_bsIcon('edit')} Modifier</button>` : ''}
    ${STATE.isAdmin ? `<button type="button" data-action="_bastionWallPin" data-id="${_esc(post.id)}">${_bsIcon('tack')} ${post.pinned ? 'Désépingler' : 'Épingler en haut'}</button>` : ''}
    ${mine || STATE.isAdmin ? statusActions : ''}
    <button type="button" class="is-danger" data-action="_bastionDeleteAnnonce" data-id="${_esc(post.id)}">${_bsIcon('trash')} Supprimer</button>
  </div>`;
}

function _wallPostEdit(post) {
  if (_wallUi.editPostId !== post.id) return '';
  const options = Object.entries(BASTION_WALL_TYPES).map(([id, type]) => `<option value="${id}" ${_wallUi.editPostType === id ? 'selected' : ''}>${type.label}</option>`).join('');
  // Une vente reste une Offre : seul son texte se modifie (le prix, au Marché).
  const typeField = isMarketListing(post) ? '' : `<select class="bs-select" aria-label="Type de publication" data-change="_bastionWallEditPostType">${options}</select>`;
  return `<div class="bs-wall-post-edit"><textarea aria-label="Modifier la publication" rows="4" maxlength="4000" data-input="_bastionWallEditPostDraft">${_esc(_wallUi.editPostText)}</textarea><div>${typeField}<span></span><button type="button" class="bs-btn" data-action="_bastionWallCancelPostEdit">Annuler</button><button type="button" class="bs-btn is-primary" data-action="_bastionWallSavePost" data-id="${_esc(post.id)}">Enregistrer</button></div></div>`;
}

function _wallCard(post, identity) {
  const type = BASTION_WALL_TYPES[post.type] || BASTION_WALL_TYPES.message;
  const status = BASTION_WALL_STATUSES[post.status] || BASTION_WALL_STATUSES.active;
  const canDelete = STATE.isAdmin || (!post.legacy && post.uid && post.uid === STATE.user?.uid);
  const groups = wallReactionGroups(post, STATE.characters);
  const mine = identity ? post.reactions?.[identity.charId]?.emoji : '';
  const comments = bastionWallCommentsForPost(post, _wallComments);
  const replyOpen = _wallUi.replyOpen.has(post.id);
  const author = { charId: post.charId, charName: post.charName || post.author || 'Personnage', charImage: post.charImage || '' };
  const images = _wallImages(post);
  const media = images.length ? `<div class="bs-wall-media bs-wall-media-${images.length}">${images.map((_src, index) => `<button type="button" data-action="_bastionOpenPostImage" data-id="${_esc(post.id)}" data-index="${index}" aria-label="Agrandir l'image ${index + 1}"><img loading="lazy" decoding="async" src="${_esc(images[index])}" alt="Image jointe à la publication"></button>`).join('')}</div>` : (post.imageCount && !_wallMedia.has(post.id) ? '<div class="bs-wall-media-loading">Chargement des images…</div>' : '');
  const countedReactions = [...groups].map(([reaction, names]) => {
    const title = _esc(`${reaction} · ${names.join(', ')}`);
    const content = `${_wallReactionVisual(reaction)} <span>${names.length}</span>`;
    return !post.legacy && identity
      ? `<button type="button" class="bs-w-rx${mine === reaction ? ' mine' : ''}" data-action="_bastionWallReact" data-id="${_esc(post.id)}" data-reaction="${_esc(reaction)}" aria-pressed="${mine === reaction}" title="${title}" aria-label="Réagir avec ${title}">${content}</button>`
      : `<span class="bs-w-rx" title="${title}">${content}</span>`;
  }).join('');
  // Vente du Marché : son statut suit l'achat ou le retrait, jamais « Clore ».
  const listing = isMarketListing(post);
  const canResolve = post.type !== 'message' && !post.legacy && !listing && (post.uid === STATE.user?.uid || STATE.isAdmin);
  const statusLabel = listing ? (post.status === 'resolved' ? 'Vendu' : 'Retirée') : status.label;
  const tags = (post.pinned ? `<span class="bs-w-chip is-pin">${_bsIcon('tack')}Épinglé</span>` : '')
    + `${post.status !== 'active' ? `<span class="bs-w-chip">${_esc(statusLabel)}</span>` : ''}`
    + `<span class="bs-w-chip t" style="--tc:${type.color}"><i></i>${type.label}</span>`
    + `${canDelete ? `<button type="button" class="bs-w-menu-btn" data-action="_bastionWallToggleMenu" data-id="${_esc(post.id)}" aria-label="Gérer cette publication" aria-expanded="${_wallUi.menuPostId === post.id}">•••</button>${_wallPostMenu(post)}` : ''}`;

  return `<article id="bastion-post-${_esc(post.id)}" class="bs-w-post${post.status === 'resolved' ? ' done' : ''}${post.pinned ? ' is-pinned' : ''}" style="--tc:${type.color}">
    <div class="bs-w-post-hd">
      ${_wallAvatar(author, 46)}
      <div class="bs-w-who"><b>${_esc(author.charName)}</b><small>${_wallCharSub(post.charId, _annonceTimeAgo(post.ts))}${post.editedAt ? ' · Modifié' : ''}${post.legacy ? ' · archive' : ''}</small></div>
      <div class="bs-w-tags">${tags}</div>
    </div>
    ${_wallPostEdit(post) || `${post.text ? `<div class="bs-w-post-tx">${_wallText(post.text)}</div>` : ''}${listing ? '' : media}`}
    ${listing ? marketWallBlockHtml(post) : ''}
    ${comments.length ? `<div class="bs-w-cmts">${comments.slice(replyOpen ? 0 : -1).map(comment => _wallCommentHtml(comment, post)).join('')}${comments.length > 1 && !replyOpen ? `<button type="button" class="bs-w-morecmt" data-action="_bastionWallToggleReply" data-id="${_esc(post.id)}">Voir les ${comments.length} réponses</button>` : ''}</div>` : ''}
    ${replyOpen && identity && !post.legacy ? `<div class="bs-w-reply">${_wallAvatar(identity, 28)}<textarea rows="1" maxlength="1200" data-view-state-key="reply-${_esc(post.id)}" data-input="_bastionWallReplyDraft" data-id="${_esc(post.id)}" placeholder="Répondre à ${_esc(author.charName)}…">${_esc(_wallUi.replyDrafts.get(post.id) || '')}</textarea><button type="button" class="bs-w-btn" data-action="_bastionWallReply" data-id="${_esc(post.id)}">Envoyer</button></div>` : ''}
    ${_wallReactionPicker(post.id)}
    <div class="bs-w-post-ft">
      ${countedReactions}
      ${!post.legacy && identity ? `<span class="bs-w-rx-add"><button type="button" class="bs-w-rx bs-w-rx-open${_wallUi.reactionPostId === post.id ? ' active' : ''}" data-action="_bastionWallToggleReactions" data-id="${_esc(post.id)}" aria-expanded="${_wallUi.reactionPostId === post.id}" title="Ajouter une réaction">${_bsIcon('smile')}</button></span>` : ''}
      ${(identity && !post.legacy) || comments.length > 1 ? `<button type="button" class="bs-w-lk" data-action="_bastionWallToggleReply" data-id="${_esc(post.id)}">${_bsIcon('reply')} ${replyOpen ? 'Masquer' : !identity || post.legacy ? `Réponses (${comments.length})` : comments.length ? `Répondre (${comments.length})` : 'Répondre'}</button>` : ''}
      <span class="bs-w-rt">
        ${canResolve ? `<button type="button" class="bs-w-lk" data-action="_bastionWallSetStatus" data-id="${_esc(post.id)}" data-status="${post.status === 'resolved' ? 'active' : 'resolved'}">${post.status === 'resolved' ? 'Rouvrir' : 'Clore'}</button>` : ''}
      </span>
    </div>
    ${reactionPeopleHtml(groups, _wallReactionVisual, post.id)}
  </article>`;
}

function _wallFeed(posts) {
  const { query, filter } = _wallUi;
  const searchText = value => _norm(value).replace(/[’‘]/g, "'");
  const terms = searchText(query).split(/\s+/).filter(Boolean);
  const filtered = posts.filter(post => {
    if (filter === 'archive' ? post.status === 'active'
      : post.status !== 'active' || (filter !== 'all' && post.type !== filter)) return false;
    if (!terms.length) return true;
    const replies = bastionWallCommentsForPost(post, _wallComments);
    const text = searchText([post.charName, post.author, post.text, isMarketListing(post) ? marketSideLabel(post) : '',
      ...replies.map(c => `${c.charName || ''} ${c.text || ''}`)].join(' '));
    return terms.every(term => text.includes(term));
  });
  const target = _feeds.target;
  const at = target ? filtered.findIndex(post => post.id === target) : -1;
  if (at >= _wallUi.visible) filtered.unshift(...filtered.splice(at, 1));
  const visible = filtered.slice(0, _wallUi.visible);
  const more = Math.min(12, filtered.length - visible.length);
  const empty = terms.length ? 'Aucun résultat dans cette sélection.'
    : !posts.length ? (_feeds.historyReady ? 'Le Mur est vide. Écris le premier message de l’aventure.' : 'Chargement des publications…')
      : filter === 'archive' ? 'Aucune publication archivée.'
        : 'Aucune publication active dans cette sélection.';
  void _wallHydrateMedia(visible);
  const identity = _wallIdentity();
  return `${visible.map(post => _wallCard(post, identity)).join('') || `<p class="bs-no-match">${empty}</p>`}
    ${more > 0 ? `<button type="button" class="bs-w-more" data-action="_bastionWallMore">Afficher ${plural(more, 'publication')} de plus${_bsIcon('down')}</button>` : ''}`;
}

function _wallSearch(input) {
  _wallLeaveLink();
  _wallUi.query = input.value;
  _wallUi.visible = 12;
  const feed = document.querySelector('.bs-w-feed');
  if (feed) feed.innerHTML = _wallFeed(_wallAllPosts());
}

function _wallWriteLabel() {
  if (_wallUi.composing) return `${_bsIcon('close')}Réduire`;
  return `${_bsIcon('edit')}${_wallUi.draftText.trim() || _wallUi.images.length ? 'Brouillon' : 'Écrire'}`;
}

function _bastionToggleWriter(btn) {
  const panel = document.getElementById('bs-wall-writer');
  if (!panel) return;
  _wallUi.composing = !_wallUi.composing;
  panel.hidden = !_wallUi.composing;
  btn.setAttribute('aria-expanded', String(_wallUi.composing));
  btn.classList.toggle('is-primary', !_wallUi.composing);
  btn.innerHTML = _wallWriteLabel();
  if (_wallUi.composing) document.getElementById('bs-annonce-text')?.focus({ preventScroll: true });
}

function _renderAnnonces() {
  const composer = _wallComposer();
  const canWrite = !!_wallIdentity();
  return `<div class="bs-w-feedwrap">
    <header class="bs-section-head">
      <h2>Mur de l’aventure</h2>
      ${canWrite ? `<button type="button" class="bs-btn${_wallUi.composing ? '' : ' is-primary'}" data-action="_bastionToggleWriter" aria-controls="bs-wall-writer" aria-expanded="${_wallUi.composing}">${_wallWriteLabel()}</button>` : ''}
    </header>
    <div id="bs-wall-writer"${canWrite && !_wallUi.composing ? ' hidden' : ''}>${composer}</div>
    ${_wallStream()}
  </div>`;
}

function _wallStream() {
  const posts = _wallAllPosts();
  _wallPrepareLink(posts);
  const active = posts.filter(p => p.status === 'active');
  const filters = [
    ['all', 'Tout', active.length],
    ...Object.entries(BASTION_WALL_TYPES).map(([id, type]) =>
      [id, type.label, active.filter(p => p.type === id).length]),
    ['archive', 'Historique', posts.length - active.length],
  ];
  queueMicrotask(_wallMarkSeen);
  return `<section class="bs-w-stream">
      <div class="bs-w-control">
        <label class="bs-search">${_bsIcon('search')}<input type="search" id="bs-wall-search" aria-label="Rechercher sur le Mur" placeholder="Nom, message, objet…" autocomplete="off" value="${_esc(_wallUi.query)}" data-input="_bastionWallSearch"></label>
        <select class="bs-select" aria-label="Filtrer les publications" data-change="_bastionWallSetFilter">
          ${filters.map(([id,label,count]) => `<option value="${id}"${_wallUi.filter === id ? ' selected' : ''}>${_esc(id === 'all' ? 'Tout le fil' : label)} (${count})</option>`).join('')}
        </select>
      </div>
      <div class="bs-w-feed">${_wallFeed(posts)}</div>
    </section>`;
}


// Élément cliquable de la colonne droite : renvoie vers le post dans le fil.
function _wallSideItem(p) {
  const type = BASTION_WALL_TYPES[p.type] || BASTION_WALL_TYPES.message;
  const author = p.charName || p.author || 'Personnage';
  const preview = isMarketListing(p) ? marketSideLabel(p) : (p.text || '').replace(/\s+/g, ' ').trim().slice(0, 70);
  return `<button type="button" class="bs-side-item" data-action="_bastionWallJump" data-id="${_esc(p.id)}">
    ${_wallAvatar(p, 31)}
    <span class="bs-row-label"><b>${_esc(author)}</b><small>${_esc(preview || type.label)}</small></span>
    ${_bsIcon('right')}
  </button>`;
}

function _bastionShowQuest(id) {
  if (!STORE.bastion?.bastionQuests?.some(q => q.id === id)) return;
  setRouteSub('bastion', `quest:${id}`);
  _renderPage();
  _bsScrollTop();
  document.querySelector('.bs-quest-sheet h2')?.focus({ preventScroll: true });
}

function _bastionFindQuestPosts(id) {
  const quest = STORE.bastion?.bastionQuests?.find(q => q.id === id);
  if (!quest?.titre) return;
  _wallUi.query = quest.titre;
  _wallUi.filter = 'all';
  _wallUi.visible = 12;
  _bastionSetTab('mur');
  document.getElementById('bs-wall-search')?.focus({ preventScroll: true });
}

function _bastionDiscussQuest(id) {
  const q = STORE.bastion?.bastionQuests?.find(quest => quest.id === id);
  if (!q) return;
  const hasDraft = _wallUi.draftText.trim() || _wallUi.images.length;
  if (!hasDraft) {
    _wallUi.type = 'message';
    _wallUi.draftText = `« ${q.titre || 'Quête du Bastion'} » — `;
    _wallPersistDraft();
  }
  _wallUi.composing = true;
  _bastionSetTab('mur');
  const field = document.getElementById('bs-annonce-text');
  if (!field) return;
  field.focus();
  window.getSelection()?.collapse(field, field.childNodes.length);
  if (hasDraft) showNotif('Ton brouillon a été conservé.', 'info');
}

// Le MJ publie les quêtes dans le registre. Les appels et demandes des
// personnages sont des messages du mur, pas des entrées du registre.
function _renderWallSidebar() {
  const active = _wallAllPosts().filter(p => p.status === 'active');
  const state = bastionQuestState();
  const { unread } = state;
  const mjItems = priorityBastionQuests(state).map(q => {
    const st = BQ_STATUTS[q.statut || 'ouverte'] || BQ_STATUTS.ouverte;
    return `<button type="button" class="bs-side-item" data-action="_bastionShowQuest" data-id="${_esc(q.id)}">
      ${_bsIcon('quest')}
      <span class="bs-row-label"><b>${_esc(q.titre || 'Quête')} <span class="bs-unread" data-new-quest="${_esc(q.id)}"${unread.has(q.id) ? '' : ' hidden'}>À lire</span></b><small>${st.lbl}${q.recompense ? ` · ${_esc(q.recompense)}` : ''}</small></span>
      ${_bsIcon('right')}
    </button>`;
  });
  const calls = active.filter(p => p.type === 'demande' || p.type === 'quete');
  const listings = active.filter(p => p.type === 'offre');
  function side(title, rows, empty, button = '') {
    return `<section class="bs-wall-index">
      <header class="bs-section-head"><h2>${title}</h2>${rows.length ? `<span>${rows.length}</span>` : ''}</header>
      ${rows.length ? rows.slice(0, 4).join('') : `<p class="bs-empty-copy">${empty}</p>`}
      ${rows.length > 4 ? `<details class="bs-side-more"><summary>Voir les ${rows.length - 4} autres</summary>${rows.slice(4).join('')}</details>` : ''}
      ${button}
    </section>`;
  }
  return (STORE.bastion ? side('Quêtes du Bastion', mjItems, 'Aucune quête ouverte.') : '')
    + (calls.length ? side('Appels à l’aide', calls.map(_wallSideItem), '') : '')
    + side('Offres récentes', listings.map(_wallSideItem), 'Aucune offre récente.',
      `<button type="button" class="bs-link" data-action="_bastionSetTab" data-tab="marche">Ouvrir le Marché ${_bsIcon('arrow')}</button>`);
}


// Partage la même navigation que les notifications. Retour restaure le marché ou le fil.
function _bastionWallJump(id) {
  if (!_wallPostById(id)) return;
  setRouteSub('bastion', `post:${id}`);
  _feeds.target = null;
  _renderPage();
}

// Le composeur est redessiné depuis l'état : pastille cochée, invite, libellé de
// « Publier » et (Offre) encart « Joindre un objet » suivent la catégorie. L'ancien
// code visait des `.bs-annonce-type` disparus à la refonte du mur : le choix était
// enregistré sans aucun retour visuel.
function _bastionSetAnnonceType(btn) {
  _wallUi.type = BASTION_WALL_TYPES[btn.dataset.type] ? btn.dataset.type : 'message';
  _wallPersistDraft();
  const card = document.getElementById('bs-wall-composer');
  if (!card) { _renderPage(); return; }
  card.outerHTML = _wallComposer();
  document.querySelector(`#bs-wall-composer [data-action="_bastionSetAnnonceType"][data-type="${_wallUi.type}"]`)?.focus();
}

function _bastionWallDraft(el) {
  let text = '';
  const walk = node => node.childNodes.forEach(child => {
    if (child.nodeType === 3) text += child.nodeValue;
    else if (child.nodeName === 'IMG') text += child.dataset.emote || '';
    else if (child.nodeName === 'BR') text += '\n';
    else {
      const before = text.length;
      walk(child);
      if (child.nodeName === 'DIV' && text.length > before && !text.endsWith('\n')) text += '\n';
    }
  });
  walk(el);
  _wallUi.draftText = text.slice(0, 4000);
  document.getElementById('bs-wall-publish')?.toggleAttribute('disabled', !_wallUi.draftText.trim() && !_wallUi.images.length);
  const slot = document.getElementById('bs-wall-mention-slot');
  if (slot) slot.innerHTML = _wallMentionSuggestions();
  _wallPersistDraft();
}

function _bastionWallMention(btn) {
  const name = String(btn.dataset.name || '').trim();
  if (!name) return;
  _wallUi.draftText = _wallUi.draftText.replace(/(?:^|\s)@[^@\n]{0,40}$/u, match => `${/^\s/u.test(match) ? match[0] : ''}@${name} `).slice(0, 4000);
  const editor = document.getElementById('bs-annonce-text');
  if (editor) {
    editor.innerHTML = applyEmotes(_esc(_wallUi.draftText), _wallEmotes).replace(/\n/g, '<br>');
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
  const slot = document.getElementById('bs-wall-mention-slot');
  if (slot) slot.innerHTML = '';
  _wallPersistDraft();
}

function _bastionWallInsert(btn) {
  const editor = document.getElementById('bs-annonce-text');
  if (!editor) return;
  const token = btn.dataset.token || '';
  const emote = _wallEmotes.find(item => `:${item.name}:` === token);
  const node = emote ? Object.assign(document.createElement('img'), {
    className: 'chat-emote-inline', src: emote.url, alt: token, title: token,
  }) : document.createTextNode(token);
  if (emote) node.dataset.emote = token;
  editor.focus();
  const selection = window.getSelection();
  if (selection?.rangeCount && editor.contains(selection.anchorNode)) {
    const range = selection.getRangeAt(0);
    range.deleteContents();
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
  } else editor.appendChild(node);
  _bastionWallDraft(editor);
}

function _bastionWallTogglePicker() {
  _wallUi.pickerOpen = !_wallUi.pickerOpen;
  _renderPage();
  document.getElementById('bs-annonce-text')?.focus();
}

function _bastionWallRefreshMedia() {
  const slot = document.getElementById('bs-wall-media-preview');
  if (slot) slot.innerHTML = _wallComposerMedia();
  document.getElementById('bs-wall-publish')?.toggleAttribute('disabled', !_wallUi.draftText.trim() && !_wallUi.images.length);
}

function _bastionWallAddImage() {
  if (_wallUi.images.length >= 3) return;
  pickImageFile({ onImage: async ({ dataUrl }) => {
    const compressed = await compressDataUrl(dataUrl, { max: 960, quality: .72 });
    if (_wallUi.images.reduce((sum, image) => sum + image.length, 0) + compressed.length > 680000) {
      showNotif('Ces images sont trop lourdes ensemble. Retire-en une ou choisis une image plus légère.', 'error');
      return;
    }
    _wallUi.images.push(compressed);
    _bastionWallRefreshMedia();
    _wallPersistDraft();
  }});
}

async function _wallCreateNotifications(targetUids, { postId, actor, kind, text }) {
  const targets = [...new Set((targetUids || []).filter(uid => uid && uid !== STATE.user?.uid))];
  if (!targets.length) return;
  const ts = Date.now();
  await Promise.all(targets.map(targetUid => addToCol('bastionWallNotifications', {
    targetUid,
    actorUid: STATE.user?.uid || '',
    actorCharId: actor?.charId || '',
    actorName: actor?.charName || 'Personnage',
    postId,
    kind,
    text: String(text || '').replace(/\s+/g, ' ').trim().slice(0, 180),
    ts,
  }, { silent: true }).catch(error => console.debug('[bastion] notification distante indisponible', error?.code || error))));
}

async function _bastionPostAnnonce() {
  const identity = _wallIdentity();
  const text = _wallUi.draftText.trim().slice(0, 4000);
  if (!identity) { showNotif('Choisis un personnage pour publier.', 'error'); return; }
  if (!text && !_wallUi.images.length) { showNotif('Ajoute un message ou une image avant de publier.', 'error'); return; }
  const button = document.querySelector('[data-action="_bastionPostAnnonce"]');
  if (button) button.disabled = true;
  let mediaId = '';
  try {
    const images = [..._wallUi.images];
    if (images.length) {
      mediaId = await addToCol('bastionWallMedia', {
        uid: STATE.user?.uid || '',
        images,
        ts: Date.now(),
      }, { silent: true }).catch(() => '');
    }
    const compressedPreview = images[0]
      ? await compressDataUrl(images[0], { max: 160, quality: .4 }).catch(() => '')
      : '';
    const imagePreview = compressedPreview.length <= 80_000 ? compressedPreview : '';
    const postPayload = {
      kind: 'post', ...identity, type: _wallUi.type, text,
      mediaId, imageCount: images.length, imagePreview,
      ...(!mediaId && images.length ? { images } : {}),
      status: 'active', pinned: false, commentCount: 0,
      reactions: {}, ts: Date.now(),
    };
    const postId = await addToCol('bastionAnnonces', postPayload);
    // Ne dépend pas du délai de reconnexion du listener : le post enregistré
    // apparaît immédiatement, puis le snapshot serveur reprend la main.
    _annonces = sortBastionWallPosts([
      { id: postId, ...postPayload, createdAt: new Date().toISOString() },
      ..._annonces.filter(post => post.id !== postId),
    ]);
    touchBastionWallActivity(postPayload.ts);   // signale l'activité → pastille de navigation
    const mentioned = bastionWallMentionedCharacters(text, STATE.characters || []);
    await _wallCreateNotifications(mentioned.map(character => character.uid), {
      postId, actor: identity, kind: 'mention', text,
    });
    _wallUi.draftText = ''; _wallUi.images = []; _wallUi.pickerOpen = false;
    _wallUi.composing = false;
    _wallLeaveLink();
    _wallUi.filter = 'all';
    _wallUi.query = '';
    _wallUi.visible = 12;
    _wallClearDraft();
    if (STATE.currentPage === 'bastion') _renderPage();
    showNotif('Publication ajoutée au mur.', 'success');
  } catch (error) {
    if (mediaId) void deleteFromCol('bastionWallMedia', mediaId).catch(() => {});
    notifySaveError(error, 'Impossible de publier sur le mur.');
    if (button) button.disabled = false;
  }
}

async function _bastionDeleteAnnonce(id) {
  const post = _wallPostById(id);
  const canDelete = post && (STATE.isAdmin || (!post.legacy && post.uid === STATE.user?.uid));
  if (!canDelete) { showNotif('Tu ne peux supprimer que tes publications.', 'error'); return; }
  // Vente ouverte qui tient un dépôt (objet d'une vente v1, or bloqué d'une
  // offre d'enchère) : il est d'abord rendu, sinon il disparaîtrait avec
  // l'annonce. Une vente v2 sans offre n'a rien en dépôt.
  const openSale = isEscrowListing(post) && post.status === 'active';
  const confirmed = await confirmModal(openSale
    ? `Retirer la vente et supprimer la publication ?<br>${post.listing?.bid
      ? `L’offre de ${_esc(post.listing.bid.name || '?')} lui est remboursée.`
      : `L’objet revient dans l’inventaire de ${_esc(post.charName || 'son vendeur')}.`}`
    : 'Supprimer définitivement cette publication et toutes ses réponses ?', { title: 'Supprimer la publication', confirmLabel: 'Supprimer', danger: true }).catch(() => false);
  if (!confirmed) return;
  if (openSale && !await withdrawMarketListing(id, { confirm: false, deleting: true })) return;
  if (post.legacy) {
    const items = _legacyAnnonces.filter(item => item.id !== id).map(({ legacy, legacyIndex, ...item }) => {
      // Ne pas transformer les identifiants d'affichage générés par la refonte
      // en données persistées sur toutes les annonces historiques restantes.
      if (item.id === `legacy_${legacyIndex}`) delete item.id;
      return item;
    });
    if (!await tryDoc('bastionAnnonces', 'main', { items })) return;
    _legacyAnnonces = _legacyAnnonces.filter(item => item.id !== id);
  } else {
    const [comments, notifications] = await Promise.all([
      loadCollectionWhere('bastionWallComments', 'postId', '==', id).catch(() => []),
      loadCollectionWhere('bastionWallNotifications', 'postId', '==', id).catch(() => []),
    ]);
    await Promise.all([
      ...comments.map(comment => deleteFromCol('bastionWallComments', comment.id)),
      ...notifications.map(notification => deleteFromCol('bastionWallNotifications', notification.id).catch(() => {})),
    ]);
    if (post.mediaId) await deleteFromCol('bastionWallMedia', post.mediaId).catch(() => {});
    await deleteFromCol('bastionAnnonces', id);
    _annonces = _annonces.filter(item => item.id !== id);
    _wallComments = _wallComments.filter(comment => comment.postId !== id);
  }
  _wallUi.menuPostId = '';
  if (STATE.currentPage === 'bastion') _renderPage();
  showNotif(post.legacy ? 'Ancienne publication supprimée.' : 'Publication supprimée.', 'success');
}

async function _bastionWallMutate(id, mutator) {
  await mutateInCol('bastionAnnonces', id, current => {
    if (!current) return null;
    const next = mutator(current);
    const { id: _ignored, ...stored } = next;
    return stored;
  });
}

async function _bastionWallReact(btn) {
  const identity = _wallIdentity(); if (!identity) return;
  const allowed = [...ALL_EMOJIS, ..._wallEmotes.map(emote => `:${emote.name}:`)];
  _dismissWallChoice();
  await _bastionWallMutate(btn.dataset.id, post => {
    const next = toggleBastionWallReaction(post, identity, btn.dataset.reaction, allowed);
    return { ...post, reactions: next.reactions, updatedAt: next.updatedAt };
  });
}

function _bastionWallEditPost(id) {
  const post = _wallPostById(id);
  if (!post || (post.uid !== STATE.user?.uid && !STATE.isAdmin) || post.legacy) return;
  _wallUi.menuPostId = '';
  _wallUi.editPostId = id;
  _wallUi.editPostText = post.text || '';
  _wallUi.editPostType = post.type || 'message';
  _renderPage();
  document.querySelector(`#bastion-post-${CSS.escape(id)} .bs-wall-post-edit textarea`)?.focus();
}

async function _bastionWallSavePost(id) {
  const post = _wallPostById(id);
  const text = _wallUi.editPostText.trim().slice(0, 4000);
  const listing = isMarketListing(post);
  if (!post || (!text && !post.imageCount && !post.images?.length && !listing)) return;
  const oldMentionUids = new Set(bastionWallMentionedCharacters(post.text, STATE.characters || []).map(character => character.uid));
  const newMentions = bastionWallMentionedCharacters(text, STATE.characters || []).filter(character => !oldMentionUids.has(character.uid));
  const nextType = listing ? 'offre' : (BASTION_WALL_TYPES[_wallUi.editPostType] ? _wallUi.editPostType : 'message');
  await updateInCol('bastionAnnonces', id, {
    text,
    type: nextType,
    ...(nextType === 'message' && post.status !== 'active' ? { status: 'active' } : {}),
    editedAt: Date.now(),
    updatedAt: Date.now(),
  });
  await _wallCreateNotifications(newMentions.map(character => character.uid), {
    postId: id,
    actor: _wallIdentity(),
    kind: 'mention',
    text,
  });
  _wallUi.editPostId = '';
  if (STATE.currentPage === 'bastion') _renderPage();
  showNotif('Publication modifiée.', 'success');
}

async function _bastionWallSetStatus(id, status) {
  const post = _wallPostById(id);
  if (!post || !BASTION_WALL_STATUSES[status] || (post.uid !== STATE.user?.uid && !STATE.isAdmin)) return;
  if (isMarketListing(post)) { showNotif('Une vente se clôt par l’achat ou en la retirant (l’objet revient au vendeur).', 'info'); return; }
  await updateInCol('bastionAnnonces', id, { status, updatedAt: Date.now() });
  _wallUi.menuPostId = '';
  if (STATE.currentPage === 'bastion') _renderPage();
  showNotif(status === 'active' ? 'Publication rouverte.' : status === 'resolved' ? 'Publication marquée comme résolue.' : 'Publication annulée.', 'success');
}

async function _bastionWallPin(id) {
  if (!STATE.isAdmin) return;
  const post = _wallPostById(id); if (!post) return;
  await updateInCol('bastionAnnonces', id, { pinned: !post.pinned, updatedAt: Date.now() });
  _wallUi.menuPostId = '';
  if (STATE.currentPage === 'bastion') _renderPage();
}

function _bastionWallToggleReply(id) {
  _wallUi.reactionPostId = '';
  if (_wallUi.replyOpen.has(id)) _wallUi.replyOpen.delete(id); else _wallUi.replyOpen.add(id);
  _renderPage();
  document.querySelector(`.bs-w-reply textarea[data-id="${CSS.escape(id)}"]`)?.focus();
}

async function _bastionWallReply(id) {
  const identity = _wallIdentity();
  const text = String(_wallUi.replyDrafts.get(id) || '').trim().slice(0, 1200);
  const post = _wallPostById(id);
  if (!identity || !text || !post) return;
  const ts = Date.now();
  const commentPayload = { ...identity, postId: id, text, ts };
  const commentId = await addToCol('bastionWallComments', commentPayload, { silent: true }).catch(() => '');
  if (commentId) {
    await _bastionWallMutate(id, current => ({
      ...current,
      commentCount: Math.max(0, Number(current.commentCount) || 0) + 1,
      updatedAt: ts,
    })).catch(() => {});
  } else {
    // Transition douce : les règles historiques autorisaient les réponses dans
    // le post. On conserve ce chemin jusqu'au déploiement des nouvelles règles.
    await _bastionWallMutate(id, current => {
      const next = appendBastionWallComment(current, { ...commentPayload, id: `c_${ts}_${Math.random().toString(36).slice(2, 6)}` });
      return { ...current, comments: next.comments, updatedAt: next.updatedAt };
    });
  }
  touchBastionWallActivity(ts);   // une réponse = activité du mur → pastille
  const mentioned = bastionWallMentionedCharacters(text, STATE.characters || []);
  const targets = bastionWallNotificationTargets({
    post,
    comments: bastionWallCommentsForPost(post, _wallComments),
    mentioned,
    actorUid: STATE.user?.uid,
  });
  await _wallCreateNotifications(targets, { postId: id, actor: identity, kind: 'reply', text });
  _wallUi.replyDrafts.delete(id);
  _wallUi.replyOpen.add(id);
  if (STATE.currentPage === 'bastion') _renderPage();
  return commentId;
}

async function _bastionWallDeleteComment(btn) {
  const comment = _wallComments.find(item => item.id === btn.dataset.comment);
  if (!comment || (!STATE.isAdmin && comment.uid !== STATE.user?.uid)) return;
  await deleteFromCol('bastionWallComments', comment.id);
  await _bastionWallMutate(btn.dataset.id, current => ({
    ...current,
    commentCount: Math.max(0, (Number(current.commentCount) || 1) - 1),
    updatedAt: Date.now(),
  })).catch(() => {});
}

function _bastionWallEditComment(btn) {
  const comment = _wallComments.find(item => item.id === btn.dataset.comment);
  if (!comment || (!STATE.isAdmin && comment.uid !== STATE.user?.uid)) return;
  _wallUi.editCommentId = comment.id;
  _wallUi.editCommentText = comment.text || '';
  _renderPage();
  document.querySelector('.bs-w-cmt-body textarea')?.focus();
}

async function _bastionWallSaveComment(commentId) {
  const comment = _wallComments.find(item => item.id === commentId);
  const text = _wallUi.editCommentText.trim().slice(0, 1200);
  if (!comment || !text || (!STATE.isAdmin && comment.uid !== STATE.user?.uid)) return;
  await updateInCol('bastionWallComments', commentId, { text, editedAt: Date.now() });
  const oldMentionUids = new Set(bastionWallMentionedCharacters(comment.text, STATE.characters || []).map(character => character.uid));
  const newMentions = bastionWallMentionedCharacters(text, STATE.characters || []).filter(character => !oldMentionUids.has(character.uid));
  await _wallCreateNotifications(newMentions.map(character => character.uid), {
    postId: comment.postId,
    actor: _wallIdentity(),
    kind: 'mention',
    text,
  });
  _wallUi.editCommentId = '';
  if (STATE.currentPage === 'bastion') _renderPage();
}

function _bastionOpenPostImage(btn) {
  const post = _wallPostById(btn.dataset.id);
  const photos = post ? _wallImages(post).map(url => ({ url })) : [];
  if (!photos.length) return;
  openImageLightbox({ photos, selected: Number(btn.dataset.index) || 0,
    alt: post.charName ? `Publication de ${post.charName}` : 'Images de la publication' });
}

async function _loadWallEmotes() {
  const data = await getDocData('world', 'vtt_emotes').catch(() => null);
  return normalizeEmoteCatalog(data?.emotes);
}

// Contenu de l'onglet actif (une seule section à la fois → fin du long scroll).
function _meter(current, total, name) {
  const ratio = Math.min(100, Math.max(0, 100 * current / (total || 1)));
  return `<span class="bs-meter" role="meter" aria-label="${_esc(name)}" aria-valuenow="${Math.round(ratio)}"><i style="width:${ratio}%"></i></span>`;
}

function _roomSymbol(def) {
  const icon = {
    forge: 'tools', comptoir: 'coins', bibliotheque: 'book', entrepot: 'chest', atelier_orfevre: 'jewel',
    herboristerie: 'leaf', taverne: 'mug', sanctuaire: 'sun', voliere: 'feather', atelier_confection: 'needle',
  }[def.slug];
  return `<span class="bs-symbol" aria-hidden="true">${icon ? _bsIcon(icon) : def.emoji ? _esc(def.emoji) : _bsIcon('rooms')}</span>`;
}

function _workRow(b, def, project) {
  const { slug, nom } = def;
  const room = b.salles?.[slug];
  const target = project ? project.target : room.targetNiveau;
  const weeks = Number(room?.weeksLeftToBuild) || 0;
  const duration = Math.max(weeks, _getNiveauData(def, target)?.semaines || 1);
  const title = project ? (project.remaining ? 'Cotisation' : 'Financement réuni') : 'En travaux';
  return `<button type="button" class="bs-work-row${project ? '' : ' is-building'}" data-action="_bastionSelectRoom" data-slug="${_esc(slug)}">
    ${_roomSymbol(def)}
    <span class="bs-row-label"><b>${_esc(nom)} · ${_roomLevelLabel(def, target)}</b><small>${title}</small></span>
    <span class="bs-work-bar">${project
      ? _meter(project.invested, project.cost, 'Financement')
      : _meter(duration - weeks, duration, 'Construction')}</span>
    <span class="bs-work-progress">${project
      ? `${formatGold(project.invested)} / ${goldLabel(project.cost)}`
      : `${plural(weeks, 'période')}`}</span>
    ${_bsIcon('right')}
  </button>`;
}

function _bsGoto(tab, text) {
  return `<button type="button" class="bs-link" data-action="_bastionSetTab" data-tab="${tab}">${text}${_bsIcon('arrow')}</button>`;
}

function _treasuryActions(b) {
  if (!_bastionScopeChar()) return '';
  return `<div class="bs-money-actions">
    <button type="button" class="bs-btn" data-action="_bastionOpenTransfer" data-dir="deposit">${_bsIcon('plus')}Verser</button>
    <button type="button" class="bs-btn" data-action="_bastionOpenTransfer" data-dir="withdraw"${b.or > 0 ? '' : ' disabled'}>${_bsIcon('minus')}Retirer</button>
  </div>`;
}

function _renderTreasury(b, next, used, capacity) {
  const delta = next.or - b.or;
  const futureUsed = used + next.quantity;
  const futureCapacity = _bastionCapacity({ ...b, salles: next.salles });
  const willOverflow = futureUsed > futureCapacity;
  return `<section class="bs-section bs-budget">
    <div class="bs-section-head"><h2>Réserves</h2>${_bsGoto('coffre', 'Voir le coffre')}</div>
    <div class="bs-budget-balance">
      <div class="bs-label">${_bsIcon('coins')}Trésor commun</div>
      <div class="bs-balance"><strong>${formatGold(b.or)} <small>or</small></strong>${_treasuryActions(b)}</div>
    </div>
    <div class="bs-section-head">
      <h2>Période ${next.semaine}</h2>
      <button type="button" class="bs-link" data-action="_bastionOpenPreview">Prévisions${_bsIcon('arrow')}</button>
    </div>
    <dl class="bs-ledger">
      <div><dt>Production</dt><dd class="${next.earned ? 'bs-positive' : ''}">${next.earned ? '+' : ''}${goldLabel(next.earned)}</dd></div>
      <div><dt>Salaires</dt><dd>${next.wages ? '−' : ''}${goldLabel(next.wages)}</dd></div>
      <div><dt>Solde prévu</dt><dd>${delta ? `<small class="${delta < 0 ? 'bs-negative' : 'bs-positive'}">${signedNumber(delta)}</small>` : ''}${goldLabel(next.or)}</dd></div>
    </dl>
    ${next.unpaid ? `<p class="bs-warning">Il manque ${goldLabel(next.unpaid)} pour couvrir les salaires.</p>` : ''}
    <button type="button" class="bs-warehouse${willOverflow ? ' is-full' : ''}" data-action="_bastionSetTab" data-tab="coffre">
      <span>${_bsIcon('chest')}Coffre <b>${used} / ${capacity}</b>${_bsIcon('right')}</span>
      ${_meter(used,capacity,'Occupation du coffre')}
      <small>${willOverflow ? `${plural(futureUsed - futureCapacity, 'place')} à libérer`
        : next.quantity ? `+${plural(next.quantity, 'objet')} à la prochaine période`
        : plural(Math.max(0, capacity - used), 'place libre', 'places libres')}${capacity !== futureCapacity ? ` · Capacité prévue : ${futureCapacity}` : ''}</small>
    </button>
  </section>`;
}

function _questSummary(active) {
  const started = active.filter(q => q.statut === 'en_cours').length;
  return [active.length > started ? plural(active.length - started, 'quête ouverte', 'quêtes ouvertes') : '',
    started ? plural(started, 'quête en cours', 'quêtes en cours') : ''].filter(Boolean).join(' · ');
}

function _questRow(q, unread, { selected = false, compact = false } = {}) {
  const state = BQ_STATUTS[q.statut] || BQ_STATUTS.ouverte;
  const opened = !q.statut || q.statut === 'ouverte';
  const id = _esc(q.id);
  return `<button type="button" class="bs-mission${compact ? ' compact' : ''}${opened ? ' available' : ''}"
      data-action="_bastionShowQuest" data-id="${id}" data-nav-page="bastion" data-nav-sub="quest:${id}"${selected ? ' aria-current="true"' : ''}>
    ${_bsIcon(opened ? 'keep' : 'book', 'bs-mission-icon')}
    <span class="bs-mission-text">
      <strong>${_esc(q.titre || 'Quête sans titre')} <span class="bs-unread" data-new-quest="${id}"${unread.has(q.id) ? '' : ' hidden'}>${q.updatedAt && q.updatedAt !== q.createdAt ? 'Mise à jour' : 'Nouvelle'}</span></strong>
      ${!compact && q.description ? `<span>${_esc(q.description)}</span>` : ''}
    </span>
    <span class="bs-mission-meta">
      ${q.recompense ? `<span class="bs-prize" title="${_esc(q.recompense)}">${_bsIcon('coins')}<span>${_esc(q.recompense)}</span></span>` : ''}
      <span class="bs-progress-state">${state.lbl}</span>
    </span>
    ${_bsIcon('right')}
  </button>`;
}

function _newQuestButton() {
  return STATE.isAdmin ? `<button type="button" class="bs-link" data-action="_bastionOpenQuestEditor">${_bsIcon('plus')}Créer une quête</button>` : '';
}

function _renderQuests() {
  const { active, past, unread } = bastionQuestState();
  const shown = priorityBastionQuests({ active, unread }).slice(0, 4);
  return `<section class="bs-section bs-quests">
    <div class="bs-section-head">
      <h2>Quêtes du Bastion</h2>${_readAllButton()}
    </div>
    ${shown.length ? `<p class="bs-overview-note">${_esc(_questSummary(active))}</p>` : ''}
    ${shown.map(q => _questRow(q, unread)).join('') || '<p class="bs-empty-copy">Aucune quête ouverte pour le moment.</p>'}
    ${STATE.isAdmin || past.length || shown.length < active.length ? `<div class="bs-quest-more">
      ${_newQuestButton()}
      ${shown.length < active.length ? _bsGoto('quetes', 'Voir toutes les quêtes') : past.length ? `<button type="button" class="bs-link" data-action="_bastionShowQuest" data-id="${_esc(past[0].id)}">Archives (${past.length})${_bsIcon('arrow')}</button>` : ''}
    </div>` : ''}
  </section>`;
}

function _renderQuestRegister(b) {
  const { active, past, unread } = bastionQuestState();
  const all = [...active, ...past];
  const target = getRouteSub('bastion').match(/^quest:(.+)$/)?.[1];
  // Un ancien lien vers une quête supprimée ne doit surtout pas valider la
  // lecture d’une autre quête à la place de celle demandée.
  const selected = target ? all.find(q => q.id === target)
    : all.find(q => q.id === _feeds.selectedQuest) || active.find(q => unread.has(q.id)) || all[0];
  const image = _coverImage(b.imageUrl);
  const isPast = past.includes(selected);
  const item = q => _questRow(q, unread, { selected: q === selected, compact: true });
  const title = _esc(selected?.titre || 'Quête sans titre');
  const status = BQ_STATUTS[selected?.statut] || BQ_STATUTS.ouverte;
  const options = rows => rows.map(q => `<option value="${_esc(q.id)}"${q === selected ? ' selected' : ''}>${unread.has(q.id) ? '• ' : ''}${_esc(q.titre || 'Quête sans titre')} — ${(BQ_STATUTS[q.statut] || BQ_STATUTS.ouverte).lbl}</option>`).join('');
  _feeds.selectedQuest = selected?.id;
  return `<div class="bs-register">
    <aside class="bs-roster">
      ${image ? `<div class="bs-register-image theme-night"><img src="${_esc(image)}" alt="">
        <span>Période ${b.semaine || 1}</span><b>${_esc(b.nom || 'Le Bastion')}</b></div>` : ''}
      <div class="bs-section-head"><h2>Quêtes</h2>${_readAllButton()}</div>
      ${all.length ? `<select class="bs-quest-select" aria-label="Choisir une quête" data-change="_bastionPickQuest">
        ${selected ? '' : '<option disabled selected value="">Choisir une quête</option>'}
        ${active.length ? `<optgroup label="Actives">${options(active)}</optgroup>` : ''}
        ${past.length ? `<optgroup label="Archives">${options(past)}</optgroup>` : ''}
      </select>` : ''}
      <div class="bs-quest-list">
        ${active.map(item).join('') || '<p class="bs-empty-copy">Aucune quête ouverte.</p>'}
        ${past.length ? `<details class="bs-archives" data-view-state-key="past-quests"${isPast ? ' open' : ''}>
          <summary>Archives · ${past.length}${_bsIcon('down')}</summary>${past.map(item).join('')}</details>` : ''}
      </div>
      ${_newQuestButton()}
    </aside>
    ${selected ? `<article class="bs-quest-sheet" data-quest="${_esc(selected.id)}">
      <div class="bs-quest-topline"><span>Quête du Bastion</span><b>${status.lbl}</b>
        ${STATE.isAdmin ? `<button type="button" class="bs-btn" data-action="_bastionOpenQuestEditor" data-id="${_esc(selected.id)}">${_bsIcon('edit')}Modifier</button>` : ''}
      </div>
      <h2 tabindex="-1">${title}</h2>
      ${selected.recompense ? `<p class="bs-quest-reward">${_bsIcon('coins')} Récompense : <b>${_esc(selected.recompense)}</b></p>` : ''}
      <p class="bs-brief">${_esc(selected.description || 'Aucune description pour cette quête.')}</p>
      ${_wallIdentity(_bastionScopeChar()?.id) ? `<button type="button" class="bs-btn is-primary" data-action="_bastionDiscussQuest" data-id="${_esc(selected.id)}">${_bsIcon('reply')} En parler sur le mur</button>
        <p class="bs-overview-note">Le mur est partagé avec toute l’aventure.</p>` : _bsGoto('mur', 'Lire le mur de l’aventure')}
      ${_renderQuestMentions(selected)}
    </article>` : target ? `<div class="bs-quest-empty">${_bsIcon('book')}<h2>Quête indisponible</h2>
      <p>Cette quête ne figure plus dans ce Bastion.</p>
      ${all.length ? _bsGoto('quetes', 'Voir les autres quêtes') : _bsGoto('apercu', 'Retour à l’aperçu')}</div>`
    : `<div class="bs-quest-empty">${_bsIcon('book')}<h2>Aucune quête pour le moment</h2>
      <p>${STATE.isAdmin ? 'Crée une quête pour donner un objectif au groupe.' : 'Les quêtes publiées par le MJ apparaîtront ici.'}</p></div>`}
  </div>`;
}

function _announcementLink(p, size = 58) {
  const names = [...wallReactionGroups(p, STATE.characters).values()].flat();
  return `<button type="button" class="bs-headline" data-navigate="bastion" data-nav-sub="post:${_esc(p.id)}">
    <span aria-hidden="true">${_wallAvatar(p, size)}</span>
    <span><strong>${_esc(p.charName || p.author || 'Personnage')}</strong> <time>${_esc(_annonceTimeAgo(p.ts))}</time>
      <span>${_esc(isMarketListing(p) ? marketSideLabel(p) : p.text || 'Image partagée')}</span>
      ${names.length ? `<small title="${_esc(names.join(', '))}">${_bsIcon('users')}${_esc(reactionNames(names))} ${names.length === 1 ? 'a réagi' : 'ont réagi'}</small>` : ''}
    </span>
  </button>`;
}

function _renderQuestMentions(quest) {
  if (!quest.titre) return '';
  const posts = recentQuestMentions(quest, _feeds.historyReady ? _annonces : _feeds.latestPosts || recentBastionNews());
  return `<section class="bs-quest-mentions">
    <div class="bs-section-head">
      ${posts.length ? '<h3>Discussions sur le mur</h3>' : ''}
      <button type="button" class="bs-link" data-action="_bastionFindQuestPosts" data-id="${_esc(quest.id)}">${_bsIcon('search')}${posts.length ? 'Rechercher le titre' : 'Rechercher cette quête sur le mur'}</button>
    </div>
    ${posts.map(post => _announcementLink(post, 42)).join('')}
  </section>`;
}

function _refreshBastionNews() {
  if (STATE.currentPage !== 'bastion') return;
  if (STORE.tab === 'quetes') {
    const section = document.querySelector('.bs-quest-mentions');
    const quest = STORE.bastion?.bastionQuests?.find(q => q.id === _feeds.selectedQuest);
    if (section && quest) section.outerHTML = _renderQuestMentions(quest);
    return;
  }
  const panel = document.querySelector('.bs-overview .bs-news');
  if (panel) {
    panel.outerHTML = _renderBastionNews();
    _refreshReadIndicators();
  }
}

function _renderBastionNews() {
  const posts = (_feeds.historyReady ? [..._annonces].sort((a, b) => b.ts - a.ts) : _feeds.latestPosts)?.slice(0, 2);
  return `<section class="bs-section bs-news">
    <div class="bs-section-head">
      <h2>Mur du Bastion <i class="bs-new" data-new-wall aria-label="Nouvelles publications"${bastionWallHasUnread() || _bastionWallUnread() ? '' : ' hidden'}></i></h2>
      ${_bsGoto('mur', 'Ouvrir')}
    </div>
    <p class="bs-overview-note">Dernières annonces de l’aventure</p>
    ${posts?.map(p => _announcementLink(p)).join('') || `<p class="bs-empty-copy">${posts ? 'Aucune annonce pour le moment.' : 'Chargement des annonces…'}</p>`}
  </section>`;
}

function _renderBastionOverview(b) {
  const next = _periodView(b);
  const defs = [...next.catalog.values()];
  const working = defs.filter(def => _roomBuilding(b, def.slug));
  const active = defs.filter(def => _roomNiveau(b, def.slug) > 0 && !_roomBuilding(b, def.slug));
  const projects = _roomProjects(b);
  const activity = bastionActivity(b, STORE.investments, STATE.user?.uid).recent;
  const used = _bastionInvCount(b);
  const capacity = _bastionCapacity(b);
  return `<div class="bs-overview">
    <div class="bs-workbench">
      ${_renderQuests()}
      <section class="bs-section">
        <div class="bs-section-head">
          <h2>Travaux et cotisations</h2>${_bsGoto('salles','Toutes les salles')}
        </div>
        ${working.map(def => _workRow(b, def)).join('')}
        ${projects.map(project => _workRow(b, project.def, project)).join('')}
        ${working.length || projects.length ? '' : `<div class="bs-idle">
          ${_bsIcon('tools')}<span>${defs.length ? 'Aucun chantier en cours. Choisis une salle pour consulter les améliorations.' : 'Le catalogue de ce Bastion ne contient pas encore de salles.'}</span>
          ${!defs.length && STATE.isAdmin ? '<button type="button" class="bs-btn" data-action="_bastionOpenCatalogEditor">Éditer les salles</button>' : ''}
        </div>`}
      </section>
      ${active.length ? `<section class="bs-section">
        <div class="bs-section-head"><h2>Services disponibles</h2>
          <button type="button" class="bs-link" data-action="_bastionOpenPersonnel">Personnel (${b.personnel?.length || 0}) ${_bsIcon('arrow')}</button>
        </div>
        ${active.map(def => {
          const level = _roomNiveau(b, def.slug);
          const data = _getNiveauData(def, level);
          return `<button type="button" class="bs-service" data-action="_bastionSelectRoom" data-slug="${_esc(def.slug)}">
            ${_roomSymbol(def)}
            <span class="bs-row-label"><b>${_esc(def.nom)} · ${_roomLevelLabel(def, level)}</b>
              <small>${_esc(data?.bonus || def.desc || 'Voir la salle')}</small></span>
            <span class="bs-apply">${_roomApplication(def, level) === 'auto' ? 'Automatique' : 'À la table'}</span>
            ${_bsIcon('right')}
          </button>`;
        }).join('')}
      </section>` : ''}
      ${activity.length ? `<section class="bs-section">
        <div class="bs-section-head"><h2>Derniers mouvements</h2>
          <button type="button" class="bs-link" data-action="_bastionOpenHistory">Historique${_bsIcon('arrow')}</button>
        </div>
        ${activity.map(row => `<div class="bs-activity"><span>${_esc(row.label)}</span><time>${_esc(timeAgo(row.ts))}</time></div>`).join('')}
      </section>` : ''}
    </div>
    <aside class="bs-overview-side">
      ${_renderBastionNews()}
      ${_renderTreasury(b, next, used, capacity)}
    </aside>
  </div>`;
}

function _bsTabBody(b, tab) {
  if (tab === 'apercu') return _renderBastionOverview(b);
  if (tab === 'quetes') return _renderQuestRegister(b);
  if (tab === 'coffre') return _renderCoffre(b);
  if (tab === 'marche') return renderMarketTab();
  if (tab === 'mur') return `<div class="bs-mur-layout">
    <div class="bs-mur-feed">${_renderAnnonces()}</div>
    <aside class="bs-mur-side" data-scroll-key="mur-side">${_renderWallSidebar()}</aside>
  </div>`;
  return _renderRooms(b);   // 'salles' par défaut
}

function _renderPage() {
  const content = document.getElementById('main-content');
  if (!content) return;
  const b = STORE.bastion || _defaultBastion();
  const tab = _bsGetTab();
  _wallTrackVisit(tab);
  if (!_wallTargetFromRoute()) {
    _feeds.target = null;
    _feeds.requestedPost = null;
  }
  const unavailable = !STORE.bastion && !['mur', 'marche'].includes(tab);
  const listTop = content.querySelector('.bs-room-list')?.scrollTop || 0;
  const previous = content.querySelector('.bs-page');
  const same = previous?.dataset.bastionView === tab && previous.dataset.scope === STORE.bastionId;
  const context = same && captureViewContext(previous.querySelector('.bs-tab-body'), { includeFocus: true });
  const previousArchive = tab === 'quetes' && previous?.querySelector('.bs-archives [aria-current]')?.dataset.id;
  const writing = tab === 'mur' && same && document.activeElement?.id === 'bs-annonce-text';
  if (writing) {
    // Une réaction reçue en cours de saisie ne doit jamais recréer le contenteditable.
    previous.querySelector('.bs-page-top').outerHTML = _renderHeader(b);
    previous.querySelector('.bs-w-stream').outerHTML = _wallStream();
    previous.querySelector('.bs-mur-side').innerHTML = _renderWallSidebar();
  } else content.innerHTML = `
    <div class="bs-page" data-bastion-view="${tab}" data-scope="${_esc(STORE.bastionId)}">
      ${_renderHeader(b)}
      <div class="bs-wrap bs-tab-body" data-tab="${tab}">
        ${unavailable ? `<section class="bs-access-empty">
          <strong>${!STORE.scopeReady ? 'Chargement du Bastion…' : STORE.bastionId ? 'Bastion indisponible' : 'Aucun Bastion attribué'}</strong>
          <p>${!STORE.scopeReady ? 'Récupération des accès.' : STORE.bastionId ? (STORE.bastionError ? `Lecture impossible (${_esc(STORE.bastionError)}). Nouvel essai automatique ; si ça dure, recharge la page.` : 'Les données de ce Bastion ne sont pas disponibles pour le moment.') : 'Le MJ peut vous donner accès à un Bastion. Le Mur et le Marché restent accessibles.'}</p>
        </section>` : _bsTabBody(b, tab)}
      </div>
    </div>`;
  if (context) restoreViewContext(content.querySelector('.bs-tab-body'), context, { includeFocus: !writing });
  if (tab === 'mur') requestAnimationFrame(_wallFocusTarget);
  if (tab === 'salles') {
    const list = content.querySelector('.bs-room-list');
    const active = list?.querySelector('[aria-pressed=true]');
    if (list && active && list.scrollHeight > list.clientHeight) {
      list.scrollTop = listTop;
      const offset = active.getBoundingClientRect().top - list.getBoundingClientRect().top;
      if (offset < 0 || offset + active.offsetHeight > list.clientHeight) {
        list.scrollTop += offset - (list.clientHeight - active.offsetHeight) / 2;
      }
    }
  }
  _attachListener(tab);
  if (tab === 'quetes' && !unavailable) {
    // Conserver le pliage choisi, sauf si l’entrée courante vient de passer dans les archives.
    if (previousArchive !== _feeds.selectedQuest) {
      const archive = content.querySelector('.bs-archives:has([aria-current])');
      if (archive) archive.open = true;
    }
    _readDisplayedQuest();
  }
}

function _readDisplayedQuest() {
  const page = document.querySelector('.bs-page[data-bastion-view="quetes"]');
  if (document.hidden || !page || page.dataset.scope !== STORE.bastionId) return;
  const questId = page.querySelector('.bs-quest-sheet')?.dataset.quest;
  if (questId && bastionQuestState().unread.has(questId)) _ackBastion({ questId });
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden || STATE.currentPage !== 'bastion') return;
  if (STORE.tab === 'quetes') _readDisplayedQuest();
  if (STORE.tab === 'mur') _wallMarkSeen();
});

// ══════════════════════════════════════════════════════════════════════════════
// POINT D'ENTRÉE
// ══════════════════════════════════════════════════════════════════════════════
async function renderBastionPage() {
  const content = document.getElementById('main-content');
  if (!content) return;
  content.innerHTML = appSplashHtml('Chargement du Bastion…');

  const adventureId = STATE.adventure?.id || 'default';
  _wallTrackVisit(null); // nouvelle visite du Bastion
  _feeds = {};
  // Les flux de la visite précédente ont été coupés à la navigation.
  _annonces = [];
  _legacyAnnonces = [];
  _wallComments = [];
  resetBastionMarket();
  const account = `${adventureId}:${STATE.user?.uid}`;
  if (_wallAdventureId !== account) {
    clearTimeout(_wallSeenTimer);
    _wallSeenWriteAt = 0;
    _wallAdventureId = account;
    _wallRead = null;
    _wallMedia.clear();
    _wallEmotes = [];
    _wallUi.query = '';
    _wallUi.composing = false;
    _wallUi.draftText = '';
    _wallUi.type = 'message';
    _wallUi.charId = '';
    _wallUi.images = [];
    _wallUi.visible = 12;
    _wallUi.pickerOpen = false;
    _wallUi.filter = 'all';
    _wallUi.reactionPostId = '';
    _wallUi.replyOpen.clear();
    _wallUi.replyDrafts.clear();
    _wallUi.menuPostId = '';
    _wallUi.editPostId = '';
    _wallUi.editCommentId = '';
    _wallUi.focusedPostId = '';
    STORE.investments = [];
    STORE.bastion = null;
    STORE.bastionId = '';
    STORE.rawBastion = undefined;
    STORE.investmentInProgress = false;
    STORE.investmentFlash = '';
    STORE.roomSel = null;
    _wallRestoreDraft();
  }

  // Lien profond vers une publication → ouvre directement l'onglet Mur.
  if (_wallTargetFromRoute()) STORE.tab = 'mur';
  const roomTarget = getRouteSub('bastion').match(/^room:([\w.-]+)$/)?.[1] || '';
  if (roomTarget) {
    STORE.tab = 'salles';
    STORE.roomSel = roomTarget;
  }

  STORE.shopItemsCache = getCachedCollection('shop') || null;
  STORE.shopCatsCache = getCachedCollection('shopCategories') || null;
  STORE.npcsCache = getCachedCollection('npcs') || null;
  STORE.hireNpcsCache = null;

  // Le dashboard et cette page partagent les mêmes snapshots de session.
  const snapshot = await waitForBastionScope();
  if (STATE.currentPage !== 'bastion' || adventureId !== (STATE.adventure?.id || 'default')) return;
  _syncBastionScope(snapshot);
  watchPageCollection('bastionCharacters', 'characters', 'bastion', _syncBastionCharacters);
}

// Marché du Bastion (features/bastion-market-ui.js) : il lit le fil et le
// personnage « Je joue » d'ici, et y reflète ses écritures sans attendre le snapshot.
initBastionMarket({
  icon: _bsIcon,
  posts: () => _wallAllPosts(),
  requestHistory: _startWallPosts,
  historyReady: () => !!_feeds.historyReady,
  catalogItem: _findShopItem,
  displayItems: _displayShopReferences,
  scopeChar: () => _bastionScopeChar(),
  rerender: () => { if (STORE.tab === 'marche') _renderPage(); },
  patchPost: (id, patch) => {
    _annonces = sortBastionWallPosts(_annonces.map(post => (post.id === id ? { ...post, ...patch } : post)));
  },
  onPosted: post => {
    _annonces = sortBastionWallPosts([post, ..._annonces.filter(item => item.id !== post.id)]);
  },
  openPost: (id, listing) => {
    if (listing && !_wallPostById(id)) _feeds.linkedPost = listing;
    if (!_wallPostById(id)) { showNotif('Cette annonce n’est plus disponible.', 'info'); return; }
    _wallUi.query = '';
    STORE.tab = 'mur';
    try { localStorage.setItem(_BS_TAB_KEY, 'mur'); } catch { /* stockage privé indisponible */ }
    _bastionWallJump(id);
  },
  openTab: tab => _bastionSetTab(tab),
  draftText: () => _wallUi.draftText,
  clearDraft: () => {
    _wallUi.draftText = '';
    _wallUi.pickerOpen = false;
    _wallUi.composing = !!_wallUi.images.length;
    _wallPersistDraft();   // supprime le brouillon s'il ne reste aucune image
  },
});

registerActions({
  _bastionManage:           () => _bastionManage(),
  _bastionManageNew:        () => _bastionManage(true),
  _bastionAccessFilter,
  _bastionSaveAccess:       (el) => _bastionSaveAccess(el),
  _bastionChoose:           (el) => { _bastionChoose(el.value); el.value = bastionSignalSnapshot().bastionId; },
  _bastionRefreshDepositItems: () => _bastionRefreshDepositItems(),
  _bastionRefreshDepositMax:   () => _bastionRefreshDepositMax(),
  _bastionEditItemQty: (el) => _bastionEditItemQty(Number(el.dataset.i), Number(el.dataset.idx), el.value),
  _bastionSetPickerCat:    (el) => _bastionSetPickerCat(Number(el.dataset.i), el.value),
  _bastionSetPickerSearch: (el) => _bastionSetPickerSearch(Number(el.dataset.i), el.value),
  _bastionRunPreview:      () => _bastionRunPreview(),
  _bastionRefreshTransfer: (el) => _bastionRefreshTransfer(el.dataset.direction),
  _bastionAmount: (btn) => {
    const input = document.getElementById('bas-tx-montant');
    if (!input) return;
    input.value = btn.dataset.sum === 'max' ? input.max : btn.dataset.sum;
    _bastionRefreshTransfer(input.dataset.direction);
  },
  _bastionSetCoffreSearch: (el) => _bastionSetCoffreSearch(el.value),
  _bastionCoverPreview: input => {
    const preview = document.querySelector('.bs-cover-preview');
    if (preview) preview.innerHTML = _coverPreview(input.value);
  },
  _bastionSaveIdentite:     () => _bastionSaveIdentite(),
  _bastionResetAll:         () => _bastionResetAll(),
  _bastionFillDepositMax:   () => _bastionFillDepositMax(),
  _bastionDoDeposit:        (btn) => _bastionDoDeposit(btn),
  _bastionDoWithdraw:       (btn) => _bastionDoWithdraw(btn.dataset.id),
  _bastionEditRoom:         (btn) => _bastionEditRoom(btn.dataset.slug),
  _bastionReturnToCatalog:  (btn) => _bastionReturnToCatalog(btn.dataset.slug),
  _bastionFindPlan,
  _bastionAddCustomRoom:    () => _bastionAddCustomRoom(),
  _bastionCancelCreateRoom: () => _bastionCancelCreateRoom(),
  _bastionPickRoomTemplate: (btn) => _bastionFillCreateRoomTemplate(btn.dataset.template || 'service'),
  _bastionCreateCustomRoom: () => _bastionCreateCustomRoom(),
  _bastionCloseModal:       () => closeModal(),
  _bastionDeleteCustomRoom: (btn) => _bastionDeleteCustomRoom(btn.dataset.slug),
  _bastionResetRoom:        (btn) => _bastionResetRoom(btn.dataset.slug),
  _bastionSaveRoom:         (btn) => _bastionSaveRoom(btn.dataset.slug),
  _bastionRemoveItem:       (btn) => _bastionRemoveItem(Number(btn.dataset.i), Number(btn.dataset.idx)),
  _bastionPickProduction:   (btn) => _bastionPickProduction(Number(btn.dataset.i)),
  _bastionMoreProduction:   (btn) => _updateProductionResults(Number(btn.dataset.i), true),
  _bastionAddShopItem:      (btn) => _bastionAddShopItem(Number(btn.dataset.i), btn.dataset.id),
  _bastionFireEmployee:     (btn) => _bastionFireEmployee(btn.dataset.id),
  _bastionSelectHireCard:   (btn) => _bastionSelectHireCard(btn.dataset.id),
  _bastionDoHire:           _bastionDoHire,
  _bastionDoTransfer:       (btn) => _bastionDoTransfer(btn.dataset.dir),
  _bastionRefreshInvestment:(el) => _bastionRefreshInvestment(el.dataset.slug),
  _bastionFillInvestment:   (btn) => _bastionFillInvestment(btn.dataset.slug, btn.dataset.amount),
  _bastionDoInvest:         (btn) => _bastionDoInvest(btn.dataset.slug),
  _bastionDraftInvestment:  (el) => { STORE.pledge = el.value; },
  _bastionSetScopeChar:     (el) => _bastionSetScopeChar(el.value),
  _bastionOpenPersonnel:    () => _bastionOpenPersonnel(),
  _bastionEditIdentite:     () => _bastionEditIdentite(),
  _bastionOpenCatalogEditor:() => _bastionOpenCatalogEditor(),
  _bastionOpenPreview:      () => _bastionOpenPreview(),
  _bastionExportJSON:       () => _bastionExportJSON(),
  _bastionAdvanceWeek:      () => _bastionAdvanceWeek(),
  _bastionUndoWeek:         () => _bastionUndoWeek(),
  _bastionOpenTransfer:     (btn) => _bastionOpenTransfer(btn.dataset.dir),
  _bastionOpenHire:         (btn) => _bastionOpenHire(btn.dataset.slug),
  _bastionBuild:            (btn) => _bastionBuild(btn.dataset.slug),
  _bastionCancelBuild:      (btn) => _bastionCancelBuild(btn.dataset.slug),
  _bastionResetRooms:       () => _bastionResetRooms(),
  _bastionOpenDeposit:      () => _bastionOpenDeposit(),
  _bastionDepositFromBag:   (btn) => _bastionDepositFromBag(btn),
  _bastionBagDepositMax:    () => _bastionBagDepositMax(),
  _bastionConfirmBagDeposit: (btn) => _bastionConfirmBagDeposit(btn),
  _bastionSetTab:           (btn) => _bastionSetTab(btn.dataset.tab),
  _bastionSelectRoom:       (btn) => _bastionSelectRoom(btn.dataset.slug),
  _bastionCloseRoom:        () => _bastionCloseRoom(),
  _bastionSetRoomFilter:    (el) => _filterRooms(STORE.roomQuery, el.value),
  _bastionRoomSearch:       (el) => _filterRooms(el.value, STORE.roomFilter),
  _bastionClearRoomSearch,
  _bastionReadAll,
  _bastionPickQuest:        (el) => _bastionShowQuest(el.value),
  _bastionDiscussQuest:     (btn) => _bastionDiscussQuest(btn.dataset.id),
  _bastionFindQuestPosts:   (btn) => _bastionFindQuestPosts(btn.dataset.id),
  _bastionShowQuest:        (btn) => _bastionShowQuest(btn.dataset.id),
  _bastionChestFilter:      el => _bastionSetCoffreFilter(el.value),
  _bastionChestOrder:       el => { STORE.chestOrder = el.value; _refreshChest(); },
  _bastionChestMode:        btn => _chestMode(btn.dataset.mode),
  _bastionBagSearch:        el => _searchBag(el.value),
  _bastionTakeChar:         el => { STORE.takeChar = el.value; },
  _bastionTakeQty:          el => { STORE.takeQty = el.value; },
  _bastionClearChest:       () => {
    STORE.coffreFilter = 'all';
    const input = document.getElementById('bas-coffre-q');
    if (input) input.value = '';
    _bastionSetCoffreSearch('');
  },
  _bastionCoffreOpen:       (btn) => _bastionCoffreOpen(btn.dataset.id),
  _bastionReadChestItem:    (btn) => _bastionReadChestItem(btn.dataset.id),
  _bastionCoffreQty:        (btn) => _bastionCoffreQty(btn.dataset.delta, btn.dataset.max),
  _bastionCoffreTake:       (btn) => _bastionCoffreTake(btn.dataset.id),
  _bastionCoffreExpand:     () => _bastionCoffreExpand(),
  _bastionSaveQuest:        (btn) => _bastionSaveQuest(btn.dataset.id || ''),
  _bastionSetQuestStatut:   (btn) => _bastionSetQuestStatut(btn),
  _bastionDeleteQuest:      (btn) => _bastionDeleteQuest(btn.dataset.id),
  _bastionOpenQuestEditor:  (btn) => _bastionOpenQuestEditor(btn.dataset.id || undefined),
  _bastionOpenHistory:      () => _bastionOpenHistory(),
  _bastionSearchHistory,
  _bastionDeleteHisto:      (btn) => _bastionDeleteHisto(Number(btn.dataset.idx)),
  _bastionSetAnnonceType:   (btn) => _bastionSetAnnonceType(btn),
  _bastionWallDraft:        (el) => _bastionWallDraft(el),
  _bastionWallMention:      (btn) => _bastionWallMention(btn),
  _bastionWallTogglePicker: () => _bastionWallTogglePicker(),
  _bastionWallInsert:       (btn) => _bastionWallInsert(btn),
  _bastionWallAddImage:     () => _bastionWallAddImage(),
  _bastionWallRemoveImage:  (btn) => { _wallUi.images.splice(Number(btn.dataset.index), 1); _bastionWallRefreshMedia(); _wallPersistDraft(); },
  _bastionPostAnnonce:      () => _bastionPostAnnonce(),
  _bastionDeleteAnnonce:    (btn) => _bastionDeleteAnnonce(btn.dataset.id),
  _bastionWallReact:        (btn) => _bastionWallReact(btn),
  _bastionWallToggleMenu:   (btn) => _toggleWallChoice(btn),
  _bastionWallEditPost:     (btn) => _bastionWallEditPost(btn.dataset.id),
  _bastionWallEditPostDraft:(el) => { _wallUi.editPostText = el.value || ''; },
  _bastionWallEditPostType: (el) => { _wallUi.editPostType = el.value || 'message'; },
  _bastionWallCancelPostEdit:() => { _wallUi.editPostId = ''; _renderPage(); },
  _bastionWallSavePost:     (btn) => _bastionWallSavePost(btn.dataset.id),
  _bastionWallSetStatus:    (btn) => _bastionWallSetStatus(btn.dataset.id, btn.dataset.status),
  _bastionWallPin:          (btn) => _bastionWallPin(btn.dataset.id),
  _bastionWallToggleReactions: (btn) => _toggleWallChoice(btn, true),
  _bastionWallToggleReply:  (btn) => _bastionWallToggleReply(btn.dataset.id),
  _bastionWallReplyDraft:   (el) => _wallUi.replyDrafts.set(el.dataset.id, el.value || ''),
  _bastionWallReply:        (btn) => _bastionWallReply(btn.dataset.id),
  _bastionWallEditComment:  (btn) => _bastionWallEditComment(btn),
  _bastionWallEditCommentDraft: (el) => { _wallUi.editCommentText = el.value || ''; },
  _bastionWallCancelCommentEdit: () => { _wallUi.editCommentId = ''; _renderPage(); },
  _bastionWallSaveComment:  (btn) => _bastionWallSaveComment(btn.dataset.comment),
  _bastionWallDeleteComment:(btn) => _bastionWallDeleteComment(btn),
  _bastionOpenPostImage:    (btn) => _bastionOpenPostImage(btn),
  _bastionWallJump:         (btn) => _bastionWallJump(btn.dataset.id),
  _bastionWallMore:         () => { _wallUi.visible += 12; _renderPage(); },
  _bastionWallSearch:       _wallSearch,
  _bastionToggleWriter,
  _bastionWallSetFilter:    el => {
    _wallLeaveLink();
    _wallUi.filter = el.value || 'all';
    _wallUi.visible = 12;
    const feed = document.querySelector('.bs-w-feed');
    if (feed) feed.innerHTML = _wallFeed(_wallAllPosts());
  },
});

// ── Exports legacy (pour ne pas casser pages.js ailleurs) ──────────────────
export default renderBastionPage;
