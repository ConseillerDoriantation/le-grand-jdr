// ══════════════════════════════════════════════════════════════════════════════
// PLAYERS.JS — Roster de campagne
//
// Registre maître/détail des personnages de l'aventure, complété par une
// galerie de personnages et une carte des relations d'aventure.
//
// Admin : drag pour réordonner, toggle visibilité, modal de création/édition
// avec illustration cropable et confidentialité des infos de jeu.
//
// Pattern d'événements : data-pp-action="X" + handlers dans `ppHandlers`
// (cohérent avec bestiary/shop).
// ══════════════════════════════════════════════════════════════════════════════
import { makeSortable } from '../shared/sortable-helper.js';
import { confirmDelete } from '../shared/crud.js';

let _ppEditingPlayer = null;
import { STATE } from '../core/state.js';
import { navigate } from '../core/navigation.js';
import { ensureCharacterPage, onCharacterPagesChange, saveCharacterProfileBio } from '../shared/character-pages.js';
import { characterBiographyHtml } from '../shared/character-biography.js';
import { PRESENTATION_GROUPS, presentationFlag, presentationIdentity, presentationCropStyle as _portraitStyle, presentationGallery, presentationGallerySlots, presentationImageUrl } from '../shared/presentation.js';
import { characterPortraitSrc } from '../shared/portraits.js';
import { openImageLightbox } from '../shared/image-lightbox.js';
import { resolveAvatarUrl } from '../shared/avatar.js';
import { getCachedCollection, loadCollection, addToCol, updateInCol } from '../data/firestore.js';
import { watchPageCollection } from '../shared/realtime.js';
import { openModal, closeModalDirect, setModalCloseGuard, clearModalCloseGuard } from '../shared/modal.js';
import { showNotif } from '../shared/notifications.js';
import PAGES from './pages.js';
import { _esc, _norm, _initials, plural } from '../shared/html.js';
import {
  calcCA,
  calcPVMax,
  calcPMMax,
  calcOr,
  calcVitesse,
  STAT_META,
  statShort,
  getModFromScore,
  modStr,
} from '../shared/char-stats.js';
import { attachPanZoomCrop } from '../shared/image-crop.js';
import { bindImageUploadDropZone, uploadJpeg } from '../shared/image-upload.js';
import { uploadCloudinary, hasCloudinaryConfig, CLOUDINARY_ENABLED } from '../shared/upload-cloudinary.js';
import { lsJson } from '../shared/local-storage.js';
import { richTextContentHtml } from '../shared/rich-text.js';
import { quillEditorHtml, getQuillHtml, markQuillSaved, bindQuillEditors } from '../shared/rich-text-quill.js';
import { bindScopedActions } from '../shared/scoped-actions.js';
import { getEquipmentSlots } from '../shared/equipment-slots.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';
import { activeGroupsFromSources } from '../shared/dashboard-summary.js';
import { adventureGroups } from './story-reading.js';

// ══════════════════════════════════════════════════════════════════════════════
// DÉLÉGATION D'ÉVÉNEMENTS (cohérent bestiary/shop, voir shared/scoped-actions.js)
// Pattern : <button type="button" data-pp-action="open" data-id="…">…</button>
// ══════════════════════════════════════════════════════════════════════════════
const ppHandlers = {};
bindScopedActions('pp', ppHandlers);

// ── Palette tags (couleur stable par hash du libellé) ─────────────────────────

// Couleur d'accent stable par nom (pour le portrait fallback + accents)
const _ACCENT_COLORS = ['#4f8cff','#22c38e','#e8b84b','#ff6b6b','#b47fff','#f59e0b'];
const _accentColor = (nom = '') => _ACCENT_COLORS[(nom.charCodeAt(0) || 0) % _ACCENT_COLORS.length];


function _ppIcon(name, className = 'pp-icon') {
  const icons = {
    expand: '<path d="M9 3H3v6M15 3h6v6M3 15v6h6M21 15v6h-6"/>',
    search: '<circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.5-3.5"></path>',
    x: '<path d="M18 6 6 18"></path><path d="m6 6 12 12"></path>',
    eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"></path><circle cx="12" cy="12" r="3"></circle>',
    eyeOff: '<path d="m2 2 20 20"></path><path d="M10.6 10.6a3 3 0 0 0 3.8 3.8"></path><path d="M9.9 5.2A10.5 10.5 0 0 1 12 5c6.5 0 10 7 10 7a18.5 18.5 0 0 1-2.3 3.2"></path><path d="M6.1 6.1C3.4 7.9 2 12 2 12s3.5 7 10 7c1.3 0 2.5-.3 3.6-.8"></path>',
    edit: '<path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"></path>',
    trash: '<path d="M4 7h16"></path><path d="M10 11v6"></path><path d="M14 11v6"></path><path d="m6 7 1 13h10l1-13"></path><path d="M9 7V4h6v3"></path>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1 1"></path><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"></path>',
    grip: '<path d="M9 5h.01"></path><path d="M15 5h.01"></path><path d="M9 12h.01"></path><path d="M15 12h.01"></path><path d="M9 19h.01"></path><path d="M15 19h.01"></path>',
    cards: '<rect x="5" y="4" width="12" height="16" rx="2"></rect><path d="M9 8h4"></path><path d="M9 12h4"></path><path d="M7 20h10"></path>',
    relations: '<circle cx="6" cy="7" r="3"></circle><circle cx="18" cy="7" r="3"></circle><circle cx="12" cy="18" r="3"></circle><path d="m8.5 9.5 2 5"></path><path d="m15.5 9.5-2 5"></path><path d="M9 7h6"></path>',
    arrowLeft: '<path d="m12 19-7-7 7-7"></path><path d="M19 12H5"></path>',
    arrowRight: '<path d="M5 12h14"></path><path d="m12 5 7 7-7 7"></path>',
    chevronDown: '<path d="m6 9 6 6 6-6"></path>',
    book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path><path d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5Z"></path>',
    calendar: '<path d="M8 2v4"></path><path d="M16 2v4"></path><rect x="3" y="4" width="18" height="18" rx="2"></rect><path d="M3 10h18"></path>',
    flag: '<path d="M4 22V4"></path><path d="M4 4h13l-1.5 4L17 12H4"></path>',
    image: '<rect x="3" y="5" width="18" height="14" rx="2"></rect><circle cx="8.5" cy="10.5" r="1.5"></circle><path d="m21 15-5-5L5 21"></path>',
    mapPin: '<path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"></path><circle cx="12" cy="10" r="3"></circle>',
    trophy: '<path d="M8 21h8"></path><path d="M12 17v4"></path><path d="M7 4h10v5a5 5 0 0 1-10 0Z"></path><path d="M5 6H3v2a4 4 0 0 0 4 4"></path><path d="M19 6h2v2a4 4 0 0 1-4 4"></path>',
    plus: '<path d="M12 5v14"></path><path d="M5 12h14"></path>',
    upload: '<path d="M12 16V4"></path><path d="m6 10 6-6 6 6"></path><path d="M4 20h16"></path>',
    reset: '<path d="M3 12a9 9 0 1 0 3-6.7"></path><path d="M3 4v6h6"></path>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"></rect><path d="M8 11V8a4 4 0 0 1 8 0v3"></path>',
    heart: '<path d="M20.8 8.6c0 5.1-8.8 10.4-8.8 10.4S3.2 13.7 3.2 8.6A4.6 4.6 0 0 1 12 6a4.6 4.6 0 0 1 8.8 2.6Z"></path>',
    spark: '<path d="M12 2 9.5 9.5 2 12l7.5 2.5L12 22l2.5-7.5L22 12l-7.5-2.5Z"></path>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"></path>',
    coin: '<circle cx="12" cy="12" r="8"></circle><path d="M12 8v8"></path><path d="M9.5 10.5c0-1.2 1.1-2 2.5-2 1.3 0 2.5.7 2.5 2 0 1.2-1 1.6-2.5 2s-2.5.8-2.5 2c0 1.3 1.2 2 2.5 2 1.4 0 2.5-.8 2.5-2"></path>',
    user: '<circle cx="12" cy="8" r="4"></circle><path d="M4 21a8 8 0 0 1 16 0"></path>',
    users: '<path d="M16 21a6 6 0 0 0-12 0"></path><circle cx="10" cy="8" r="4"></circle><path d="M22 21a5 5 0 0 0-5-5"></path><path d="M17 4a4 4 0 0 1 0 8"></path>',
    list: '<path d="M9 6h11"></path><path d="M9 12h11"></path><path d="M9 18h11"></path><path d="M4 6h.01"></path><path d="M4 12h.01"></path><path d="M4 18h.01"></path>',
    external: '<path d="M14 4h6v6"></path><path d="M20 4 10 14"></path><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"></path>',
    star: '<path d="m12 3 2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7Z"></path>',
  };
  return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true">${icons[name] || icons.user}</svg>`;
}

// ── État module ───────────────────────────────────────────────────────────────
let _ppCardCropper = null;         // cropper de l'image de la card (pan-zoom 3:4)
let _ppCardCropParams = null;      // { offX, offY, imgW, imgH } après confirmation
let _ppGallery = [];               // galerie en cours d'édition (URLs externes uniquement)
let _ppModalImageUrl = '';
let _ppModalVisible = true;
let _ppModalPreview = 'card';
let _ppModalDirty = false;
let _ppBioDirty = false;
let _ppBioCharId = '';
let _ppSavingPresentation = false;
let _ppModalConfirm = '';
let _ppModalCleanup = null;
let _ppOrigin = null; // édition depuis l’onglet Profil
const PP_GALLERY_MAX = 12;         // pas de limite stricte de taille : on stocke des URLs
const PP_GALLERY_UPLOAD = { max: 1600, quality: 0.88 }; // compression avant upload Cloudinary
const STORE = {
  items:         [],     // dataset assemblé (perso + presentation)
  activeId:      '',     // id de l'item ouvert en fiche (vide = sommaire)
  filterSearch:  '',
  galleryScroll: 0,
  registerScroll: 0,
  parties: [], partyId: '', groupsReady:false,
  viewMode:      'gallery', // 'register' | 'gallery' | 'relations'
  detailSection: 'presentation',
  collapsedGroups: {},
  mobileDetail:  false,
  presentations: [],
  characters:    [],
  achievements:  [],
  story:         [],     // missions / événements de trame (pour top compagnons)
  quests:        [],     // groupes de la trame, normalisés sans fusionner les tablées
  relMode:       'characters',
  relSource:     'shared', // 'shared' = aventures partagées (dérivé) | 'declared' = liens déclarés sur les fiches
  relLayout:     'pairs',
  relDuo:        null, // { a, b } : identifiants stables, même après un rafraîchissement
  relDetail:     false,
  relSort:       'count',
  relMin:        1,
  relSelectedId: '',
  relTableId:    null,
  relQuery:      '',
  pairLimit:     6,
  relShowNever:  false,
};

// ── Groupes (quêtes liées aux missions) — source des partenaires d'aventure ───
// Chaque quête-groupe = un tableau de charIds (ses participants). Deux PJ sont
// partenaires s'ils figurent dans le MÊME groupe (même quête).
function _allGroupMemberLists() {
  return _sharedGroups().map(row => row.members);
}

// Le statut « active » est aussi celui d’un groupe fraîchement créé. Seul
// un résultat explicite permet de compter une tablée d’une mission prévue.
function _playedOutcome(group) {
  const state = _missionStatus(group);
  if (state[0] === 'failed') return state;
  if (group.statut || group.status) {
    const status = _norm(group.statut || group.status);
    return /^(terminee?|reussie?|completed|done)$/.test(status) ? state : null;
  }
  const score = group.reussite;
  if (score == null || String(score).trim() === '' || !Number.isFinite(+score)) return null;
  return +score >= 50 ? ['done','Terminée'] : ['failed','Échouée'];
}

function _sharedGroups() {
  const plannedMissionIds = new Set((STORE.story || [])
    .filter(mission => _missionStatus(mission)[0] === 'planned')
    .map(mission => mission.id));
  return (STORE.quests || [])
    .filter(q => _missionStatus(q)[0] !== 'planned'
      && (!plannedMissionIds.has(q.missionId) || _playedOutcome(q)))
    .map(group => ({ group, members:[...new Set((group.participants || []).map(p => p.charId).filter(Boolean))] }))
    .filter(row => row.members.length > 1);
}

// Les deux modes du graphe s'appuient sur les mêmes groupes. En mode joueur,
// deux personnages d'un même compte ne doublent pas les aventures du duo.
function _pairAdventures(a, b) {
  const idsA = new Set(a.items.map(item => item.charId));
  const idsB = new Set(b.items.map(item => item.charId));
  const missions = new Map(STORE.story.map(mission => [mission.id, mission]));
  return _sharedGroups()
    .filter(({ members }) => members.some(id => idsA.has(id)) && members.some(id => idsB.has(id)))
    .map(({ group }) => ({ group, mission:missions.get(group.missionId) }))
    .sort((x, y) => _compareMissionsChronoDesc(x.group.date ? x.group : x.mission || x.group, y.group.date ? y.group : y.mission || y.group));
}
// Groupes encore existants auxquels le personnage appartient pour une mission.
// La liste `story.participants` est un historique cumulatif : elle peut encore
// contenir les membres d'un groupe supprimé. Elle ne doit donc jamais servir à
// reconstruire la chronique ni ses compagnons.
function _missionGroupsForChar(missionId, currentCharId) {
  if (!missionId || !currentCharId) return [];
  return (STORE.quests || [])
    .filter(q => q.missionId === missionId)
    .map(q => [...new Set((q.participants || []).map(p => p.charId).filter(Boolean))])
    .filter(members => members.includes(currentCharId));
}

function _missionGroupMemberIds(missionId, currentCharId) {
  return new Set(_missionGroupsForChar(missionId, currentCharId).flat());
}

// Les préférences du registre appartiennent à un compte et à une aventure.
const _viewScope = () => (STATE.adventure?.id || '') + ':' + (STATE.user?.uid || '');
const _getLocalOrdre = () => lsJson.get('pp-ordre:' + _viewScope(), null) ?? lsJson.get('pp-ordre', null);
const _setLocalOrdre = ids => lsJson.set('pp-ordre:' + _viewScope(), ids);
function _restoreRosterPreferences(scope) {
  if (STORE.scope === scope) return;
  STORE.scope = scope;
  const saved = lsJson.get('pp-view-state:' + scope, {}) || {};
  STORE.activeId = String(saved.activeId || '');
  STORE.collapsedGroups = saved.collapsedGroups || {};
  STORE.relSelectedId = '';
  STORE.relTableId = null;
  STORE.relQuery = '';
  STORE.pairLimit = 6;
  STORE.relMin = 1;
  STORE.relShowNever = false;
  STORE.relMode = 'characters';
  STORE.relSource = 'shared';
  STORE.relLayout = 'pairs';
  STORE.relDuo = null;
  STORE.relDetail = false;
  STORE.relSort = 'count';
  _relationViewports.clear();
  _relationLayoutCache.clear();
}
function _saveViewState() {
  lsJson.set('pp-view-state:' + _viewScope(), {
    activeId: STORE.activeId,
    collapsedGroups: STORE.collapsedGroups,
  });
}

const _PLAYER_VIEWS = new Set(['register', 'gallery', 'relations']);
const _PLAYER_DETAIL_TABS = new Set(['presentation', 'chronicle', 'companions', 'gallery']);

function _playersRouteSub() {
  if (STORE.viewMode === 'gallery') return STORE.partyId ? 'gallery/' + STORE.partyId : 'gallery';
  if (STORE.viewMode === 'relations') {
    const selected = STORE.relSelectedId ? `/${encodeURIComponent(STORE.relSelectedId)}` : '';
    const path = `relations/${STORE.relMode}`;
    const source = STORE.relSource === 'declared' ? 'declared' : 'shared';
    if (STORE.relLayout === 'map') return `${path}${selected || '/_'}/${source}/map`;
    if (STORE.relDetail && STORE.relDuo) {
      return `${path}${selected || '/_'}/${source}/duo/${encodeURIComponent(STORE.relDuo.a)}/${encodeURIComponent(STORE.relDuo.b)}`;
    }
    if (source === 'declared') return `${path}${selected || '/_'}/declared`;
    return `relations/${STORE.relMode}${selected}`;
  }
  const sub = STORE.detailSection && STORE.detailSection !== 'presentation' ? `/${STORE.detailSection}` : '';
  return STORE.activeId && (STORE.mobileDetail || !(globalThis.innerWidth <= 860)) ? `register/${STORE.activeId}${sub}` : 'register';
}

function _restorePlayersRoute() {
  const [view, first = '', second = '', third = '', layout, a, b] = getRouteSub('players').split('/');
  if (!_PLAYER_VIEWS.has(view)) return false;
  STORE.viewMode = view;
  STORE.mobileDetail = false;
  if (view === 'gallery') STORE.partyId = !STORE.groupsReady || STORE.parties.some(p => p.id === first) ? first : '';
  if (view === 'register') {
    if (first) STORE.activeId = first;
    STORE.mobileDetail = Boolean(first) && globalThis.innerWidth <= 860;
    STORE.detailSection = _PLAYER_DETAIL_TABS.has(second) ? second : 'presentation';
  } else if (view === 'relations') {
    STORE.relMin = 1;
    STORE.relQuery = '';
    STORE.relMode = first === 'players' ? 'players' : 'characters';
    STORE.relSelectedId = second && second !== '_' ? decodeURIComponent(second) : '';
    STORE.relSource = third === 'declared' ? 'declared' : 'shared';
    STORE.relLayout = layout === 'map' ? 'map' : 'pairs';
    STORE.relDetail = Boolean(layout === 'duo' && a && b);
    STORE.relDuo = STORE.relDetail ? { a:decodeURIComponent(a), b:decodeURIComponent(b) } : null;
    if (STORE.relSource === 'declared') STORE.relMode = 'characters';
    STORE.relTableId = null;
  }
  return true;
}

function _syncPlayersRoute({ replace = false } = {}) {
  setRouteSub('players', _playersRouteSub(), { replace });
}

document.addEventListener('app:route-sub-changed', event => {
  if (event.detail?.page !== 'players' || !_restorePlayersRoute()) return;
  event.preventDefault();
  if (!STORE.items.some(item => item.id === STORE.activeId)) STORE.activeId = STORE.items[0]?.id || '';
  if (STORE.viewMode === 'register' && !_applyFilters(STORE.items).some(item => item.id === STORE.activeId)) STORE.filterSearch = '';
  _refreshView({ restoreSection: true });
});
const _chroniqueCollator = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });

function _chroniqueDateValue(value) {
  const s = String(value || '').trim();
  if (!s) return null;

  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return Number(m[1]) * 10000 + Number(m[2]) * 100 + Number(m[3]);

  m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2}|\d{4})$/);
  if (!m) return null;
  const year = Number(m[3].length === 2 ? '20' + m[3] : m[3]);
  return year * 10000 + Number(m[2]) * 100 + Number(m[1]);
}

function _compareMissionsChronoDesc(a, b) {
  const dateA = String(a.date || '').trim();
  const dateB = String(b.date || '').trim();
  if (dateA && dateB) {
    const valueA = _chroniqueDateValue(dateA);
    const valueB = _chroniqueDateValue(dateB);
    if (valueA !== null && valueB !== null && valueA !== valueB) return valueB - valueA;
    const byDateLabel = _chroniqueCollator.compare(dateB, dateA);
    if (byDateLabel) return byDateLabel;
  }

  const orderA = Number.isFinite(Number(a.ordre)) ? Number(a.ordre) : 0;
  const orderB = Number.isFinite(Number(b.ordre)) ? Number(b.ordre) : 0;
  if (orderA !== orderB) return orderB - orderA;

  return _chroniqueCollator.compare(b.titre || '', a.titre || '');
}

// ══════════════════════════════════════════════════════════════════════════════
// DONNÉES — assemblage perso × présentation
// ══════════════════════════════════════════════════════════════════════════════
const _getStat = (c, k) => (Number(c?.stats?.[k]) || 8) + (Number(c?.statsBonus?.[k]) || 0);

function _canManageCharacter(char) {
  const uid = STATE.user?.uid || '';
  if (STATE.isAdmin) return true;
  if (!uid || !char) return false;
  return char.uid === uid || (Array.isArray(char.controlDelegates) && char.controlDelegates.includes(uid));
}

function _canManageItem(item) {
  return STATE.isAdmin || _canManageCharacter(item?.char);
}

function _buildRecord(char = null, pres = null) {
  const nom    = char?.nom?.trim() || pres?.nom?.trim() || 'Personnage';
  const classe = char?.classe?.trim() || pres?.classe?.trim() || '';
  const race   = char?.race?.trim()   || pres?.race?.trim()   || '';
  const profile = STATE.adventure?.memberProfiles?.[char?.uid || pres?.uid];
  const joueur = char?.ownerPseudo || pres?.joueur?.trim() || profile?.pseudo || profile?.displayName || '';
  const portrait = char ? characterPortraitSrc(char) : '';
  const show = (key, def) => presentationFlag(char, pres, key, def);

  return {
    id:             pres?.id || `c:${char?.id || Math.random().toString(36).slice(2)}`,
    presentationId: pres?.id || '',
    charId:         pres?.charId || char?.id || '',
    nom, classe, race, joueur,
    ownerUid:       char?.uid || pres?.uid || '',
    level:          Number(char?.niveau) || 1,
    subtitle:       [classe, race].filter(Boolean).join(' · '),
    titles:         char?.titres || [],
    imageUrl:       pres?.imageUrl || portrait || '',
    portraitUrl:    portrait || pres?.imageUrl || '',
    photoX:         char?.photoX || 0,
    photoY:         char?.photoY || 0,
    // Position de recadrage dans la card du Roster (0-100, défaut 50/50 = centré).
    // Séparé de char?.photoX/Y pour que le PJ puisse avoir un cadrage différent
    // dans sa fiche perso vs sa card de présentation.
    initials:       _initials(nom),
    get content() { return characterBiographyHtml(char, pres); },
    // Traits = c.tags (source écrite par l'éditeur V3) ; pres.tags (doc players)
    // n'est qu'un fallback legacy — sinon un tags:[] périmé masquait les traits.
    tags:           Array.isArray(char?.tags) ? char.tags : (pres?.tags || []),
    stats:          char ? STAT_META.map(m => ({ ...m, value: _getStat(char, m.key) })) : [],
    // Cadrage de la card du Roster — coords du pan-zoom (4 nombres, ~50 octets).
    // Appliqué via CSS au render → précis ET léger (vs base64 qui faisait
    // dépasser la limite Firestore de 1 MiB par document).
    //   { offX, offY, imgW, imgH }  — fractions relatives au viewport 3:4
    cardCrop:       pres?.cardCrop || null,
    gallery: presentationGallery(pres, portrait),
    // Affichage public — flags configurables par presentation
    visible: show('visible'),
    ...Object.fromEntries(_PP_VIS_ENTRIES.map(({ key, def }) => [key, show(key, def)])),
    // Champs nouveaux propagés depuis le character doc
    quote:    char?.quote || '',
    identity: Array.isArray(char?.identity) ? char.identity : [],
    // Vitaux calculés
    pvActuel:       char?.pvActuel ?? null,
    pvMax:          char ? calcPVMax(char) : null,
    pmActuel:       char?.pmActuel ?? null,
    pmMax:          char ? calcPMMax(char) : null,
    ca:             char ? calcCA(char)    : null,
    vitesse:        char ? calcVitesse(char) : null,
    gold:           char ? calcOr(char)    : null,
    ordre:          pres?.ordre ?? 999,
    char,
  };
}

function _buildDataset(presentations = [], characters = []) {
  const usedPresIds = new Set();
  const byCharId = new Map(presentations.filter(p => p?.charId).map(p => [p.charId, p]));
  const byName   = new Map();
  presentations.forEach(p => {
    if (p?.charId || p?.standalone) return; // Ne pas rattacher les homonymes ni les présentations volontairement indépendantes.
    const k = _norm(p?.nom); if (!k) return;
    const b = byName.get(k) || []; b.push(p); byName.set(k, b);
  });

  const items = characters.map(c => {
    let p = byCharId.get(c.id) || null;
    if (!p) {
      const m = byName.get(_norm(c.nom)) || [];
      p = m.find(x => !usedPresIds.has(x.id) && (!x.uid || x.uid === c.uid)) || null;
    }
    if (p?.id) usedPresIds.add(p.id);
    return _buildRecord(c, p);
  });
  presentations.filter(p => !usedPresIds.has(p.id)).forEach(p => items.push(_buildRecord(null, p)));

  const lsOrdre = _getLocalOrdre();
  return items
    .filter(item => _canManageItem(item) || item.visible !== false)
    .sort((a, b) => {
      const ao = (a.ordre ?? 999) !== 999 ? a.ordre : (lsOrdre ? (lsOrdre.indexOf(a.id) + 1 || 999) : 999);
      const bo = (b.ordre ?? 999) !== 999 ? b.ordre : (lsOrdre ? (lsOrdre.indexOf(b.id) + 1 || 999) : 999);
      if (ao !== bo) return ao - bo;
      // À ordre égal : joueur alpha → personnage par défaut → nom alpha
      const ja = (a.joueur || '').toLowerCase(), jb = (b.joueur || '').toLowerCase();
      if (ja !== jb) return ja.localeCompare(jb, 'fr');
      const da = a.char?.isDefault ? 0 : 1;
      const db = b.char?.isDefault ? 0 : 1;
      if (da !== db) return da - db;
      return a.nom.localeCompare(b.nom, 'fr', { sensitivity: 'base' });
    });
}

function _applyFilters(items) {
  const s = STORE.viewMode === 'relations' ? '' : _norm(STORE.filterSearch);
  const party = STORE.viewMode === 'gallery' && STORE.partyId && STORE.parties.find(p => p.id === STORE.partyId);
  const filtered = items.filter(it => {
    if (party && !party.ids.has(it.charId)) return false;
    if (s) {
      const hay = _norm([it.nom, it.classe, it.race, it.joueur, it.afficherTags ? (it.tags || []).join(' ') : ''].join(' '));
      if (!hay.includes(s)) return false;
    }
    return true;
  });
  // La galerie respecte l'ordre de la collection, y compris pendant une recherche.
  if (STORE.viewMode === 'gallery') return filtered;
  return filtered.sort((a, b) => {
    const aMine = Boolean(a.ownerUid && a.ownerUid === STATE.user?.uid);
    const bMine = Boolean(b.ownerUid && b.ownerUid === STATE.user?.uid);
    if (aMine !== bMine) return aMine ? -1 : 1;
    const byPlayer = (a.joueur || 'Sans joueur').localeCompare(b.joueur || 'Sans joueur', 'fr', { sensitivity: 'base' });
    if (byPlayer) return byPlayer;
    const byMain = Number(Boolean(b.char?.isDefault)) - Number(Boolean(a.char?.isDefault));
    if (byMain) return byMain;
    return (Number(b.level) || 0) - (Number(a.level) || 0)
      || a.nom.localeCompare(b.nom, 'fr', { sensitivity: 'base' });
  });
}

// ── Calcul des missions du PJ (pour la chronologie de fiche) ─────────────────
function _computeRecentMissions(currentCharId, limit = 5) {
  if (!currentCharId || !STORE.story.length) return [];
  const all = STORE.story
    // Une mission n'appartient à la chronique que si un groupe encore existant
    // contient réellement le personnage. Cela écarte les anciennes affectations
    // conservées dans `story.participants` après suppression d'un groupe.
    .filter(ev => _missionGroupsForChar(ev.id, currentCharId).length > 0)
    .sort(_compareMissionsChronoDesc);
  return Number.isFinite(limit) ? all.slice(0, limit) : all;
}

// ── Calcul des partenaires d'aventure (basé sur les quêtes-groupes) ──────────
// Les partenaires sont les personnages qui partagent le MÊME groupe (même quête)
// que le PJ courant. Chaque groupe partagé compte +1.
function _computeTopAdventurers(currentCharId, items, limit = 4) {
  if (!currentCharId) return [];
  const counter = new Map();
  _allGroupMemberLists().forEach(members => {
    if (!members.includes(currentCharId)) return;
    members.forEach(id => {
      if (id === currentCharId) return;
      counter.set(id, (counter.get(id) || 0) + 1);
    });
  });
  return [...counter.entries()]
    .map(([charId, count]) => ({ count, item: items.find(it => it.charId === charId) }))
    .filter(x => x.item)
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

// ══════════════════════════════════════════════════════════════════════════════
// RENDU — HERO HEADER (compteurs + filtres)
// ══════════════════════════════════════════════════════════════════════════════

// ══════════════════════════════════════════════════════════════════════════════
// RENDU — CARTE IMMERSIVE DANS LA GALERIE
// ══════════════════════════════════════════════════════════════════════════════

// ══════════════════════════════════════════════════════════════════════════════
// RENDU — SOMMAIRE (galerie de cards filtrables)
// ══════════════════════════════════════════════════════════════════════════════

// ══════════════════════════════════════════════════════════════════════════════
// RELATIONS — graphe pur, tablées et layout déterministe
// ══════════════════════════════════════════════════════════════════════════════
const RELATION_TABLE_COLORS = [
  'oklch(.72 .13 250)', 'oklch(.74 .14 160)', 'oklch(.8 .13 80)',
  'oklch(.7 .15 20)', 'oklch(.72 .13 310)',
];
const _relationLayoutCache = new Map();
const _relationViewports = new Map();
let _relationPanSuppressUntil = 0;

function _relationViewport(mode = STORE.relMode) {
  if (!_relationViewports.has(mode)) _relationViewports.set(mode, { x: 0, y: 0, width: 1000, height: 680 });
  return _relationViewports.get(mode);
}

function _clampRelationViewport(viewport) {
  const width = Math.max(280, Math.min(1250, Number(viewport.width) || 1000));
  const height = width * .68;
  const marginX = 250 + (Math.max(1, _relationRuntimeGraph?.sx || 1) - 1) * 500;
  const marginY = 170 + (Math.max(1, _relationRuntimeGraph?.sy || 1) - 1) * 340;
  return {
    x: Math.max(-marginX, Math.min(1000 + marginX - width, Number(viewport.x) || 0)),
    y: Math.max(-marginY, Math.min(680 + marginY - height, Number(viewport.y) || 0)),
    width,
    height,
  };
}

function _applyRelationViewport() {
  const svg = document.getElementById('pp-rel-net');
  if (!svg) return;
  const viewport = _relationViewport();
  svg.setAttribute('viewBox', `${viewport.x} ${viewport.y} ${viewport.width} ${viewport.height}`);
  _fitRelationText();
}

function _zoomRelation(factor, focus = null) {
  const current = _relationViewport();
  const nextWidth = Math.max(280, Math.min(1250, current.width * factor));
  const nextHeight = nextWidth * .68;
  const point = focus || { x: current.x + current.width / 2, y: current.y + current.height / 2 };
  const ratioX = (point.x - current.x) / current.width;
  const ratioY = (point.y - current.y) / current.height;
  _relationViewports.set(STORE.relMode, _clampRelationViewport({
    x: point.x - ratioX * nextWidth,
    y: point.y - ratioY * nextHeight,
    width: nextWidth,
  }));
  _applyRelationViewport();
}

export function _relationGraph(items = [], mode = 'characters', groupLists = _allGroupMemberLists()) {
  const visibleItems = items.filter(item => item?.charId);
  const byCharId = new Map(visibleItems.map(item => [item.charId, item]));
  const primaryByPlayer = new Map();
  visibleItems.forEach(item => {
    const key = _playerKey(item);
    const current = primaryByPlayer.get(key);
    if (!current || item.char?.isDefault) primaryByPlayer.set(key, item);
  });

  const nodesById = new Map();
  if (mode === 'players') {
    visibleItems.forEach(item => {
      const id = _playerKey(item);
      if (!nodesById.has(id)) {
        nodesById.set(id, {
          id,
          label: item.joueur || 'Sans joueur',
          sub: '',
          accent: _accentColor(item.joueur || item.nom),
          items: [],
          item: null,
          deg: 0,
          w: 0,
          adv: 0,
        });
      }
      nodesById.get(id).items.push(item);
    });
    nodesById.forEach(node => {
      node.items.sort((a, b) => Number(Boolean(b.char?.isDefault)) - Number(Boolean(a.char?.isDefault))
        || a.nom.localeCompare(b.nom, 'fr', { sensitivity: 'base' }));
      node.item = node.items.find(item => item.char?.isDefault) || node.items[0] || null;
      node.sub = node.items.map(item => item.nom).join(', ');
    });
  } else {
    visibleItems.forEach(item => {
      const playerKey = _playerKey(item);
      nodesById.set(item.charId, {
        id: item.charId,
        label: item.nom,
        sub: [item.classe, item.joueur].filter(Boolean).join(' · '),
        accent: _accentColor(item.nom),
        item,
        items: [item],
        secondary: primaryByPlayer.get(playerKey)?.charId !== item.charId,
        deg: 0,
        w: 0,
        adv: 0,
      });
    });
  }

  const edgeWeights = new Map();
  const keyForChar = charId => {
    const item = byCharId.get(charId);
    return item ? (mode === 'players' ? _playerKey(item) : charId) : '';
  };
  for (const members of groupLists) {
    const ids = [...new Set(members.map(keyForChar).filter(id => id && nodesById.has(id)))].sort();
    ids.forEach(id => { nodesById.get(id).adv += 1; });
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const key = `${ids[i]}\u0000${ids[j]}`;
        edgeWeights.set(key, (edgeWeights.get(key) || 0) + 1);
      }
    }
  }

  const edges = [...edgeWeights.entries()].map(([key, n]) => {
    const [a, b] = key.split('\u0000');
    return { a, b, n };
  }).sort((a, b) => a.a.localeCompare(b.a) || a.b.localeCompare(b.b));
  edges.forEach(edge => {
    const a = nodesById.get(edge.a);
    const b = nodesById.get(edge.b);
    if (!a || !b) return;
    a.deg += 1; b.deg += 1;
    a.w += edge.n; b.w += edge.n;
  });
  const nodes = [...nodesById.values()].sort((a, b) => a.label.localeCompare(b.label, 'fr', { sensitivity: 'base' }) || a.id.localeCompare(b.id));
  return {
    mode,
    nodes,
    edges,
    nodeById: new Map(nodes.map(node => [node.id, node])),
    total: nodes.length * (nodes.length - 1) / 2,
  };
}

// Couleurs/labels des sentiments des liens déclarés (alignés sur l'éditeur de la fiche).
const _REL_SENT_COLOR = { '': 'rgba(200,212,232,.55)', lien: '#c8aaff', allie: '#5dd5a8', neutre: '#f4c430', ennemi: '#ff8ca7', mefiance: '#ffb070' };
const _REL_SENT_LBL = { lien: 'Allié', allie: 'Amical', neutre: 'Neutre', ennemi: 'Hostile', mefiance: 'Méfiant', '': '' };

// Détail DIRECTIONNEL d'un lien déclaré : un lien peut être à sens unique ou
// réciproque, et chaque côté déclare SON propre rôle/sentiment. On expose donc
// chaque sens saisi séparément (qui → qui, et ce qu'il a mis), plutôt qu'un seul
// libellé fusionné. Trié pour un ordre d'affichage stable (fromId puis toId).
function _declaredDirections(edge, graph) {
  const dirs = edge?.dirs || {};
  return Object.entries(dirs).map(([key, d]) => {
    const i = key.indexOf('>');
    const fromId = key.slice(0, i), toId = key.slice(i + 1);
    const role = (d.role || '').trim();
    const sentNamed = _REL_SENT_LBL[d.sent] || '';
    const sentiment = (d.sentiment || '').trim();
    const main = role || sentNamed || 'Lien';
    const label = sentiment && sentiment.toLowerCase() !== main.toLowerCase() ? `${main} · ${sentiment}` : main;
    return {
      fromId, toId,
      fromLabel: graph.nodeById.get(fromId)?.label || '?',
      toLabel: graph.nodeById.get(toId)?.label || '?',
      sent: d.sent || '', label,
    };
  }).sort((a, b) => a.fromId.localeCompare(b.fromId) || a.toId.localeCompare(b.toId));
}

// Graphe des LIENS DÉCLARÉS : arêtes construites depuis les relations saisies sur
// les fiches (champ `relations` avec `charId`), pas depuis les aventures partagées.
// Même forme {a,b,n} que _relationGraph → réutilise layout/tablées/SVG tels quels.
// `n` = nombre de directions déclarées (1 = à sens unique, 2 = réciproque).
export function _declaredRelationGraph(items = []) {
  const graph = _relationGraph(items, 'characters', []); // noeuds persos, 0 arête dérivée
  graph.nodes.forEach(node => { node.deg = 0; node.w = 0; node.adv = 0; });
  const byPair = new Map();
  graph.nodes.forEach(node => {
    const rels = node.item?.char?.relations;
    if (!Array.isArray(rels)) return;
    for (const r of rels) {
      const target = r?.charId;
      if (!target || target === node.id || !graph.nodeById.has(target)) continue;
      const a = node.id < target ? node.id : target;
      const b = node.id < target ? target : node.id;
      const key = `${a}\u0000${b}`;
      const rec = byPair.get(key) || { a, b, dirs: {} };
      rec.dirs[`${node.id}>${target}`] = { sent: r.sent || '', role: (r.role || '').trim(), sentiment: (r.sentiment || '').trim() };
      byPair.set(key, rec);
    }
  });
  const edges = [...byPair.values()].map(rec => {
    const rep = rec.dirs[`${rec.a}>${rec.b}`] || rec.dirs[`${rec.b}>${rec.a}`] || { sent: '', role: '', sentiment: '' };
    return { a: rec.a, b: rec.b, n: Object.keys(rec.dirs).length, sent: rep.sent, role: rep.role, sentiment: rep.sentiment, dirs: rec.dirs };
  }).sort((x, y) => x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
  edges.forEach(edge => {
    const a = graph.nodeById.get(edge.a), b = graph.nodeById.get(edge.b);
    if (!a || !b) return;
    a.deg += 1; b.deg += 1; a.w += edge.n; b.w += edge.n; a.adv += 1; b.adv += 1;
  });
  graph.edges = edges;
  graph.declared = true;
  graph.total = graph.nodes.length * (graph.nodes.length - 1) / 2;
  return graph;
}

export function _detectTables(graph) {
  const nodes = graph?.nodes || [];
  const index = new Map(nodes.map((node, i) => [node.id, i]));
  const labels = nodes.map((_, i) => i);
  const neighbours = nodes.map(() => []);
  (graph?.edges || []).forEach(edge => {
    const a = index.get(edge.a), b = index.get(edge.b);
    if (a === undefined || b === undefined) return;
    neighbours[a].push([b, edge.n]);
    neighbours[b].push([a, edge.n]);
  });
  for (let iteration = 0; iteration < 12; iteration++) {
    nodes.forEach((_, i) => {
      const scores = new Map();
      neighbours[i].forEach(([other, weight]) => scores.set(labels[other], (scores.get(labels[other]) || 0) + weight));
      let best = labels[i], bestWeight = -1;
      [...scores.entries()].sort((a, b) => a[0] - b[0]).forEach(([label, weight]) => {
        if (weight > bestWeight || (weight === bestWeight && label < best)) {
          best = label;
          bestWeight = weight;
        }
      });
      labels[i] = best;
    });
  }
  const groups = new Map();
  labels.forEach((label, i) => {
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(nodes[i]);
  });
  return [...groups.entries()]
    .filter(([, members]) => members.length > 1)
    .sort((a, b) => b[1].length - a[1].length || a[0] - b[0])
    .map(([, members], id) => {
      const memberIds = members.map(member => member.id);
      const memberSet = new Set(memberIds);
      const core = [...members].sort((a, b) => b.w - a.w || a.label.localeCompare(b.label, 'fr'))[0];
      const internal = (graph.edges || []).filter(edge => memberSet.has(edge.a) && memberSet.has(edge.b))
        .reduce((sum, edge) => sum + edge.n, 0);
      return { id, color: RELATION_TABLE_COLORS[id % RELATION_TABLE_COLORS.length], memberIds, coreId: core.id, internal };
    });
}

export function _bridgeNodes(graph, tables = graph?.tables || _detectTables(graph)) {
  const tableByNode = new Map();
  tables.forEach(table => table.memberIds.forEach(id => tableByNode.set(id, table.id)));
  return (graph?.nodes || []).map(node => {
    const own = tableByNode.get(node.id);
    const otherTables = new Set();
    (graph.edges || []).forEach(edge => {
      const otherId = edge.a === node.id ? edge.b : edge.b === node.id ? edge.a : '';
      if (!otherId) return;
      const tableId = tableByNode.get(otherId);
      if (tableId !== undefined && tableId !== own) otherTables.add(tableId);
    });
    return { id: node.id, tableIds: [...otherTables].sort((a, b) => a - b), count: otherTables.size };
  }).filter(bridge => bridge.count >= 2);
}

function _relationLayout(graph) {
  const signature = `${graph.mode}|${graph.nodes.map(node => node.id).join(',')}|${graph.edges.map(edge => `${edge.a}:${edge.b}:${edge.n}`).join(',')}`;
  const cached = _relationLayoutCache.get(signature);
  if (cached) return cached;
  if (!graph.nodes.length) return new Map();
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const width = 1000, height = 680, count = graph.nodes.length;
  const k = Math.sqrt(width * height / count) * .78;
  const points = graph.nodes.map((node, i) => {
    const angle = i / count * Math.PI * 2 + Math.max(0, node.tableId ?? 0);
    return { id: node.id, x: width / 2 + Math.cos(angle) * 260 + (random() - .5) * 80, y: height / 2 + Math.sin(angle) * 200 + (random() - .5) * 80 };
  });
  const pointById = new Map(points.map((point, i) => [point.id, i]));
  for (let iteration = 0, temperature = 60; iteration < 420; iteration++, temperature *= .992) {
    const delta = points.map(() => [0, 0]);
    for (let i = 0; i < count; i++) {
      for (let j = i + 1; j < count; j++) {
        let dx = points[i].x - points[j].x, dy = points[i].y - points[j].y;
        const length = Math.hypot(dx, dy) || .01, force = k * k / length;
        dx /= length; dy /= length;
        delta[i][0] += dx * force; delta[i][1] += dy * force;
        delta[j][0] -= dx * force; delta[j][1] -= dy * force;
      }
    }
    graph.edges.forEach(edge => {
      const i = pointById.get(edge.a), j = pointById.get(edge.b);
      if (i === undefined || j === undefined) return;
      let dx = points[i].x - points[j].x, dy = points[i].y - points[j].y;
      const length = Math.hypot(dx, dy) || .01;
      const force = length * length / k * (.2 + Math.min(edge.n, 6) * .1);
      dx /= length; dy /= length;
      delta[i][0] -= dx * force; delta[i][1] -= dy * force;
      delta[j][0] += dx * force; delta[j][1] += dy * force;
    });
    points.forEach((point, i) => {
      delta[i][0] += (width / 2 - point.x) * .55;
      delta[i][1] += (height / 2 - point.y) * .75;
      const length = Math.hypot(delta[i][0], delta[i][1]) || .01;
      point.x += delta[i][0] / length * Math.min(length, temperature);
      point.y += delta[i][1] / length * Math.min(length, temperature);
    });
  }
  const xs = points.map(point => point.x), ys = points.map(point => point.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const scale = Math.min((width - 120) / (maxX - minX || 1), (height - 110) / (maxY - minY || 1));
  points.forEach(point => {
    point.x = 60 + (point.x - minX) * scale + ((width - 120) - (maxX - minX) * scale) / 2;
    point.y = 45 + (point.y - minY) * scale + ((height - 110) - (maxY - minY) * scale) / 2;
  });

  const result = new Map(points.map(point => [point.id, { x: point.x, y: point.y }]));
  if (_relationLayoutCache.size >= 8) _relationLayoutCache.delete(_relationLayoutCache.keys().next().value);
  _relationLayoutCache.set(signature, result);
  return result;
}

function _prepareRelationGraph(items, withLayout = true) {
  const graph = STORE.relSource === 'declared'
    ? _declaredRelationGraph(items)
    : _relationGraph(items, STORE.relMode, _allGroupMemberLists());
  if (!withLayout) return graph;
  graph.tables = _detectTables(graph);
  const tableByNode = new Map();
  graph.tables.forEach(table => table.memberIds.forEach(id => tableByNode.set(id, table.id)));
  const bridgeByNode = new Map(_bridgeNodes(graph, graph.tables).map(bridge => [bridge.id, bridge]));
  graph.nodes.forEach(node => {
    node.tableId = tableByNode.has(node.id) ? tableByNode.get(node.id) : -1;
    node.bridge = bridgeByNode.get(node.id) || null;
  });
  graph.layout = _relationLayout(graph);
  graph.baseLayout = graph.layout;
  graph.sx = graph.sy = 1;
  return graph;
}

// ══════════════════════════════════════════════════════════════════════════════
// RENDU — FICHE NARRATIVE DÉTAILLÉE (hero immersif + 2 colonnes)
// ══════════════════════════════════════════════════════════════════════════════

// ── Hexagone des stats (SVG radar) ───────────────────────────────────────────

// ── Bloc Équipement ──────────────────────────────────────────────────────────

// ── Bloc Hauts-Faits (compteurs par catégorie) ───────────────────────────────

// ── Bloc Galerie photos (carrousel + lightbox) ───────────────────────────────

// ── Bloc Chronique des aventures (timeline des missions du PJ) ──────────────

// ── Bloc Top partenaires d'aventure ──────────────────────────────────────────

// ══════════════════════════════════════════════════════════════════════════════
// ROSTER V4 — registre maître/détail, galerie et carte des relations
// ══════════════════════════════════════════════════════════════════════════════
function _playerKey(item) {
  return item.ownerUid || item.joueur || 'sans-joueur';
}

function _playerGroups(items = STORE.items) {
  const groups = new Map();
  items.forEach(item => {
    const key = _playerKey(item);
    if (!groups.has(key)) groups.set(key, { key, name: item.joueur || 'Sans joueur', items: [] });
    const group = groups.get(key);
    group.items.push(item);
  });
  return [...groups.values()]
    .map(group => ({
      ...group,
      items: group.items.sort((a, b) => Number(Boolean(b.char?.isDefault)) - Number(Boolean(a.char?.isDefault))
        || (Number(b.level) || 0) - (Number(a.level) || 0)
        || a.nom.localeCompare(b.nom, 'fr', { sensitivity: 'base' })),
    }))
    .sort((a, b) => {
      const aMine = a.key === STATE.user?.uid;
      const bMine = b.key === STATE.user?.uid;
      if (aMine !== bMine) return aMine ? -1 : 1;
      return a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' });
    });
}

function _playerGroupLabel(group) {
  return group.key === STATE.user?.uid ? 'Mes personnages' : group.name;
}

function _playerAvatar(group, cls = '') {
  const photo = resolveAvatarUrl(STATE.adventure?.memberProfiles?.[group.key]?.avatarIcon);
  return `<span class="pp-player-avatar ${cls}" aria-hidden="true">${photo
    ? `<img src="${_esc(photo)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
    : _esc((group.name || '?').charAt(0).toUpperCase())}</span>`;
}

function _portrait(item, className = 'pp-register-portrait') {
  const square = className === 'pp-register-portrait' || className.endsWith('-chip-portrait') || className.endsWith('-companion-portrait');
  const image = (square && item.portraitUrl) || item.imageUrl || item.portraitUrl;
  return `<span class="${className}" style="--pp-accent:${_accentColor(item.nom)}">${image
    ? `<img src="${_esc(image)}" alt="Portrait de ${_esc(item.nom)}" loading="lazy" decoding="async" referrerpolicy="no-referrer" style="${square ? 'width:100%;height:100%;object-fit:cover' : _portraitStyle(item)}">`
    : `<b>${_esc(item.initials)}</b>`}</span>`;
}

function _renderRosterTop(items) {
  const groups = _playerGroups(items);
  const views = [
    ['gallery', 'Galerie', 'cards'],
    ['register', 'Registre', 'list'],
    ['relations', 'Liens du groupe', 'relations'],
  ];
  return `<header class="pp-roster-top">
    <div class="pp-roster-views" role="tablist" aria-label="Affichage">
      ${views.map(([mode, label, icon]) => {
        const sub = mode === 'register'
          ? (STORE.activeId ? `register/${STORE.activeId}` : 'register')
          : mode === 'relations' ? `relations/${STORE.relMode}${STORE.relSelectedId ? `/${encodeURIComponent(STORE.relSelectedId)}` : ''}` : STORE.partyId ? 'gallery/' + STORE.partyId : 'gallery';
        return `<button type="button" role="tab" aria-selected="${STORE.viewMode === mode}" class="${STORE.viewMode === mode ? 'is-active' : ''}" data-pp-action="setViewMode" data-mode="${mode}" data-nav-page="players" data-nav-sub="${_esc(sub)}">${_ppIcon(icon)}<span>${label}</span></button>`;
      }).join('')}
    </div>
    <span class="pp-roster-totals">${plural(items.length, 'personnage')} <i>·</i> ${plural(groups.filter(g => g.key !== 'sans-joueur').length, 'joueur')}</span>
    ${STATE.isAdmin ? `<button type="button" class="pp-roster-primary" data-pp-action="newPlayer" aria-label="Nouvelle présentation">${_ppIcon('plus')}<span>Nouvelle présentation</span></button>` : ''}
  </header>`;
}

function _bindPartyMenu(menu) {
  if (!menu) return;
  menu.addEventListener('toggle', async () => {
    if (!menu.open) return;
    if (!STORE.groupsReady) await _loadRosterContext();
    if (!menu.isConnected || !menu.open) return;
    const choice = (id, name, subtitle, total) => `<button type="button" value="${_esc(id)}" data-pp-action="selectParty" aria-pressed="${STORE.partyId === id}">
      <span>${_esc(name)}${subtitle ? `<small>${_esc(subtitle)}</small>` : ''}</span><b>${total}</b></button>`;
    const list = menu.querySelector('.pp-party-list');
    list.innerHTML = choice('', 'Tous les groupes', '', STORE.items.length)
      + (STORE.parties.length
        ? STORE.parties.map(p => choice(p.id, p.title, p.mission, STORE.items.filter(it => p.ids.has(it.charId)).length)).join('')
        : '<p>Aucun groupe actif.</p>');
  });
  menu.addEventListener('focusout', event => {
    if (event.relatedTarget && !menu.contains(event.relatedTarget)) menu.open = false;
  });
  menu.addEventListener('keydown', event => {
    if (!menu.open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      menu.open = false;
      menu.querySelector('summary').focus();
    } else if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      const options = [...menu.querySelectorAll('button')];
      const index = options.indexOf(document.activeElement);
      const next = event.key === 'ArrowDown' ? index + 1 : (index <= 0 ? options.length : index) - 1;
      options[next % options.length]?.focus();
    }
  });
}

function _renderRosterSearch() {
  const active = STORE.parties.find(p => p.id === STORE.partyId);
  const party = STORE.viewMode === 'gallery'
    ? `<details class="pp-party">
      <summary title="Filtrer par groupe de la Trame" class="${active ? 'is-selected' : ''}">${_ppIcon('users')}<span>${_esc(active?.title || 'Tous les groupes')}</span>${_ppIcon('chevronDown')}</summary>
      <div class="pp-party-list" role="group" aria-label="Groupes de la Trame"><p role="status">Chargement…</p></div>
    </details>`
    : '';
  return `<div class="pp-roster-filters">
    <div class="pp-roster-search">${_ppIcon('search')}<input type="search" data-no-persist-view aria-label="Rechercher un personnage ou un joueur" placeholder="Nom, joueur, classe…" title="Rechercher par nom, joueur, classe, race ou trait" value="${_esc(STORE.filterSearch)}" autocomplete="off" data-pp-action="search" data-pp-on="input"><kbd ${STORE.filterSearch ? 'hidden' : ''}>/</kbd><button type="button" data-pp-action="clearSearch" aria-label="Effacer" ${STORE.filterSearch ? '' : 'hidden'}>${_ppIcon('x')}</button></div>
    ${party}
  </div>`;
}

function _registerRows(items) {
  const row = (item, showOwner = false) => {
    const subtitle = [item.classe || item.race, showOwner ? item.joueur : item.race].filter(Boolean).join(' · ');
    return `<div class="pp-register-row-wrap" data-pp-id="${_esc(item.id)}">
      <button type="button" class="pp-register-row ${item.id === STORE.activeId ? 'is-selected' : ''}" data-pp-action="selectItem" data-id="${_esc(item.id)}" aria-current="${item.id === STORE.activeId}">
        ${_portrait(item)}
        <span class="pp-register-row-text"><b>${_esc(item.nom)}</b><small>${_esc(subtitle || 'Personnage')}</small></span>
        <span class="pp-register-marks">${!showOwner && item.char?.isDefault ? `<span class="is-main" title="Personnage principal">${_ppIcon('star')}</span>` : ''}${item.visible === false ? `<span class="is-hidden" title="Masqué aux joueurs">${_ppIcon('lock')}</span>` : ''}${item.afficherNiveau ? `<span class="pp-register-level">Niv. ${item.level}</span>` : ''}</span>
      </button>
    </div>`;
  };
  const groups = _playerGroups(items);
  const searching = Boolean(STORE.filterSearch.trim());
  const rows = groups.map(group => {
    if (group.items.length === 1 && group.key !== STATE.user?.uid) return row(group.items[0], true);
    const collapsed = !searching && Boolean(STORE.collapsedGroups[group.key]);
    return `<section class="pp-register-group-block ${collapsed ? 'is-collapsed' : ''}">
      <button type="button" class="pp-register-group ${group.key === STATE.user?.uid ? 'is-mine' : ''}" data-pp-action="togglePlayerGroup" data-group="${_esc(group.key)}" ${searching ? 'disabled' : ''} aria-expanded="${!collapsed}">
        <span class="pp-register-chevron">${_ppIcon('chevronDown')}</span>${_playerAvatar(group)}<span class="pp-register-group-name">${_esc(_playerGroupLabel(group))}</span><b>${group.items.length}</b>
      </button>
      ${collapsed ? '' : group.items.map(item => row(item)).join('')}
    </section>`;
  }).join('');

  return rows || `<div class="pp-roster-empty">Aucun personnage.<button type="button" data-pp-action="resetFilters">Réinitialiser les filtres</button></div>`;
}

function _renderRegisterList(items) {
  return `<aside class="pp-register-rail">
    <div class="pp-register-tools">${_renderRosterSearch()}</div>
    <div class="pp-register-list" id="pp-register-list">${_registerRows(items)}</div>
    <div class="pp-register-keys"><span class="pp-match-count" aria-live="polite">${plural(items.length, 'personnage')}</span><span><kbd>↑</kbd><kbd>↓</kbd> Parcourir</span></div>
  </aside>`;
}

function _renderVitalBar(label, current, max, cls) {
  const pct = max ? Math.max(0, Math.min(100, Math.round(Number(current ?? max) / Number(max) * 100))) : 0;
  return `<div class="pp-detail-vital ${cls}"><div><span>${label}</span><b>${current ?? max}<small>/${max}</small></b></div><i><span style="width:${pct}%"></span></i></div>`;
}

function _biographyMessage(status) {
  return status === 'error'
    ? '<div class="pp-presentation-empty">Récit indisponible.<button type="button" data-pp-action="retryBiography">Réessayer</button></div>'
    : '<p class="pp-mn-hint" role="status">Chargement du récit…</p>';
}

function _presentationNarrative(item) {
  if (item.afficherBio && item.charId) {
    const status = ensureCharacterPage(item.charId);
    if (status !== 'ready') return _biographyMessage(status);
  }
  const empty = `<div class="pp-presentation-empty"><span>${_ppIcon('book')}</span><p>${item.afficherBio ? 'Pas encore de présentation.' : 'Présentation masquée.'}</p>${_canManageItem(item) ? `<button type="button" data-pp-action="editItem" data-id="${_esc(item.id)}">Modifier la présentation</button>` : ''}</div>`;
  const content = item.afficherBio ? item.content : '';
  return content?.trim()
    ? richTextContentHtml({ html: content, className: 'pp-rich-content', fallback: empty })
    : empty;
}

function _presentationHtml(item) {
  const narrative = _presentationNarrative(item);
  const identity = item.afficherIdentite ? presentationIdentity(item.identity) : [];
  const stats = item.afficherStats ? item.stats || [] : [];
  const best = stats.length ? Math.max(...stats.map(s => Number(s.value) || 0)) : 0;
  const equipment = item.afficherEquip && item.char ? getEquipmentSlots().map(slot => {
    const equipped = item.char.equipement?.[slot.id];
    return equipped?.nom ? { slot: slot.label, name: equipped.nom } : null;
  }).filter(Boolean) : [];
  const hasAside = Boolean(identity.length || stats.length || equipment.length);
  return `<div class="pp-presentation-layout${hasAside ? ' has-aside' : ''}"><article class="pp-detail-bio">${narrative}</article>
    ${hasAside ? `<aside class="pp-detail-aside pp-presentation-aside" aria-label="Informations du personnage">
      ${identity.length ? `<section><h3>Identité</h3><dl>${identity.map(row => `<dt>${_esc(row.k)}</dt><dd>${_esc(row.v)}</dd>`).join('')}</dl></section>` : ''}
      ${stats.length ? `<section><h3>Caractéristiques</h3><div class="pp-detail-stats">${stats.map(stat => { const mod = getModFromScore(Number(stat.value) || 0); return `<div class="${Number(stat.value) === best ? 'is-best' : ''}" style="--stat:${stat.color || _accentColor(item.nom)}"><span>${_esc(statShort(stat.key).toUpperCase())}</span><b>${stat.value}</b><em>${modStr(mod)}</em></div>`; }).join('')}</div></section>` : ''}
      ${equipment.length ? `<section><h3>Équipement</h3><ul class="pp-detail-equipment">${equipment.map(row => `<li><span>${_esc(row.slot)}</span><b>${_esc(row.name)}</b></li>`).join('')}</ul></section>` : ''}
    </aside>` : ''}
  </div>`;
}

function _missionStatus(mission) {
  const raw = _norm(mission.statut || mission.status || '');
  if (raw.includes('cours') || raw === 'active') return ['active', 'En cours'];
  if (raw.includes('prev') || raw.includes('plan') || raw.includes('attente')) return ['planned', 'Prévue'];
  if (raw.includes('echou') || raw === 'failed') return ['failed', 'Échouée'];
  return ['done', 'Terminée'];
}

// L'état de la tablée prime sur la clôture globale d'une mission.
function _groupStatus(mission, charId) {
  const fallback = _missionStatus(mission);
  const groups = STORE.quests.filter(q => q.missionId === mission.id
    && q.participants?.some(p => p.charId === charId));
  if (fallback[0] === 'planned') return groups.map(_playedOutcome).find(Boolean) || fallback;
  const states = groups.map(q => q.statut || q.status ? _missionStatus(q) : _playedOutcome(q)).filter(Boolean);
  return states.find(([key]) => key === 'active') || states[0] || fallback;
}

function _chronicleDate(raw) {
  const key = _chroniqueDateValue(raw);
  if (!key) return raw || '';
  const date = new Date(Math.floor(key / 10000), Math.floor(key / 100) % 100 - 1, key % 100);
  if (date.getDate() !== key % 100 || date.getMonth() + 1 !== Math.floor(key / 100) % 100) return raw;
  return date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
}

function _missionMembers(mission, currentCharId, items) {
  const ids = _missionGroupMemberIds(mission.id, currentCharId);
  ids.delete(currentCharId);
  return [...ids].map(id => items.find(it => it.charId === id)).filter(Boolean);
}

function _chronicleHtml(item, items, missions) {
  const achievements = STORE.achievements.filter(a => item.charId && (a.contributeurs || a.by || []).includes(item.charId));
  if (!missions.length && !achievements.length) return `<p class="pp-detail-empty">Aucune aventure pour l’instant.</p>`;
  const rows = missions.map(mission => {
    const [statusClass, statusLabel] = _groupStatus(mission, item.charId);
    const members = _missionMembers(mission, item.charId, items);
    const meta = [mission.acte, _chronicleDate(mission.date), mission.lieu].filter(Boolean);
    return `<li class="${statusClass}">
      <button type="button" class="pp-mission-link" data-pp-action="openChroniqueMission" data-id="${_esc(mission.id)}">
        <span class="pp-mission-cover">${mission.imageUrl ? `<img src="${_esc(mission.imageUrl)}" loading="lazy" decoding="async" alt="">` : _ppIcon('book')}</span>
        <span class="pp-mission-copy"><b>${_esc(mission.titre || mission.nom || 'Sans titre')}</b><small>${_esc(meta.join(' · '))}</small></span>
        <span class="pp-mission-status">${statusLabel}</span>${_ppIcon('arrowRight')}
      </button>
      ${members.length ? `<div class="pp-detail-chips">${members.map(_memberLink).join('')}</div>` : ''}
    </li>`;
  }).join('');
  return `<div class="pp-detail-columns">
    ${rows ? `<ol class="pp-detail-timeline">${rows}</ol>` : '<p class="pp-detail-empty">Pas encore de mission en groupe.</p>'}
    <aside class="pp-detail-aside"><section>
      <h3>Hauts-faits · ${achievements.length}</h3>
      ${achievements.length ? `<ul class="pp-detail-achievements">${achievements.map(a => `<li>
        <button type="button" data-pp-action="openChronicleAchievement" data-id="${_esc(a.id)}">
          <span class="pp-mission-cover">${a.imageUrl ? `<img src="${_esc(a.imageUrl)}" loading="lazy" decoding="async" alt="">` : _ppIcon('trophy')}</span>
          <span>${_esc(a.titre || a.nom || 'Haut-fait')}${a.date ? `<small>${_esc(_chronicleDate(a.date))}</small>` : ''}</span>
        </button>
      </li>`).join('')}</ul>` : '<p class="pp-detail-empty">Aucun pour l’instant.</p>'}
    </section></aside>
  </div>`;
}

function _memberLink(member) {
  return `<button type="button" data-pp-action="selectItem" data-id="${_esc(member.id)}">
    ${_portrait(member, 'pp-detail-chip-portrait')}<span>${_esc(member.nom)}</span>
  </button>`;
}

function _companionsHtml(item, items, partners) {
  const max = Math.max(1, ...partners.map(p => p.count));
  const met = new Set(partners.map(p => p.item.id));
  const never = items.filter(other => other.id !== item.id && other.charId && !met.has(other.id));
  return `${partners.length ? `<div class="pp-detail-companions">${partners.map(({ item: other, count }) => `<button type="button" data-pp-action="selectItem" data-id="${_esc(other.id)}">
    ${_portrait(other, 'pp-detail-companion-portrait')}
    <span><b>${_esc(other.nom)}</b><small>${_esc([other.classe, other.joueur].filter(Boolean).join(' · '))}</small></span>
    <em>${plural(count, 'aventure')}<i><span style="width:${Math.round(count / max * 100)}%"></span></i></em>
  </button>`).join('')}</div>` : '<p class="pp-detail-empty">Aucune aventure partagée à ce jour.</p>'}
  ${never.length ? `<details class="pp-detail-never"><summary>Pas encore croisés · ${never.length}</summary><div class="pp-detail-chips">${never.map(_memberLink).join('')}</div></details>` : ''}`;
}

function _galleryDetailHtml(item) {
  const photos = item.gallery || [];
  const add = _canManageItem(item) ? `<button type="button" class="pp-detail-gallery-add" data-pp-action="editItem" data-id="${_esc(item.id)}">${_ppIcon('plus')}<span>Ajouter</span></button>` : '';
  return photos.length || add ? `<div class="pp-detail-gallery">${photos.map((photo, index) => `<button type="button" data-pp-action="lightbox" data-pres-id="${_esc(item.presentationId || item.id)}" data-idx="${index}"><img src="${_esc(photo.url || photo.thumb)}" alt="Illustration ${index + 1} de ${_esc(item.nom)}" loading="lazy" decoding="async"><span class="theme-night">${photo.isPortrait ? 'Portrait' : `Illustration ${index + 1}`}</span></button>`).join('')}${add}</div>` : `<div class="pp-roster-empty">${_ppIcon('image')}<p>Aucune illustration.</p></div>`;
}

function _detailArtwork(item) {
  const photos = item.gallery || [];
  const index = Math.max(0, photos.findIndex(photo => photo.isPortrait));
  const portrait = _portrait(item, 'pp-detail-portrait');
  const label = _esc(item.nom);
  return `<figure class="pp-detail-art">
    ${photos.length ? `<button type="button" class="pp-detail-portrait-button" data-pp-action="lightbox" data-pres-id="${_esc(item.id)}" data-idx="${index}" aria-label="Agrandir le portrait de ${label}">${portrait}<span>${_ppIcon('expand')}</span></button>` : portrait}
    ${photos.length > 1 ? `<figcaption class="pp-detail-film">${photos.map((photo, i) => `<button type="button" data-pp-action="previewArt" data-idx="${i}" aria-label="Afficher l’illustration ${i + 1}" aria-pressed="${i === index}"><img src="${_esc(photo.thumb || photo.url)}" alt="" decoding="async" loading="lazy"></button>`).join('')}</figcaption>` : ''}
  </figure>`;
}

function _detailIdentity(item) {
  const group = _playerGroups(STORE.items).find(g => g.key === _playerKey(item));
  const traits = item.afficherTags ? item.tags || [] : [];
  const subtitle = [item.classe, item.race, item.afficherNiveau && item.char && `Niveau ${item.level}`].filter(Boolean);
  return `<header class="pp-detail-identity">
    <div class="pp-detail-heading">
      <div class="pp-detail-player">${group && item.joueur ? `${_playerAvatar(group)}<span>Joué par <b>${_esc(group.name)}</b></span>` : ''}
        ${item.visible === false ? `<span class="pp-private">${_ppIcon('lock')} Masqué</span>` : ''}</div>
      <h2>${_esc(item.nom)}</h2>
      ${subtitle.length ? `<p>${subtitle.map(el => `<span>${_esc(el)}</span>`).join('')}</p>` : ''}
      ${traits.length ? `<div class="pp-detail-tags">${traits.map(tag => `<span>${_esc(tag)}</span>`).join('')}</div>` : ''}
    </div>
    ${item.afficherCitation && item.quote?.trim() ? `<blockquote>${_esc(item.quote.trim())}</blockquote>` : ''}
  </header>`;
}

function _detailVitals(item) {
  const vitalParts = STATE.isAdmin ? [
    item.afficherPV && item.pvMax != null ? _renderVitalBar('PV', item.pvActuel, item.pvMax, 'is-pv') : '',
    item.afficherPM && item.pmMax != null ? _renderVitalBar('PM', item.pmActuel, item.pmMax, 'is-pm') : '',
    item.afficherCA && item.ca != null ? `<div class="pp-detail-simple"><span>CA</span><b>${item.ca}</b></div>` : '',
    item.afficherOr && item.gold != null ? `<div class="pp-detail-simple"><span>Or</span><b>${item.gold}</b></div>` : '',
  ].filter(Boolean) : [];
  return vitalParts.length ? `<section class="pp-detail-vitals"><span class="pp-detail-mj" title="Visible du MJ uniquement">${_ppIcon('lock')} MJ</span>${vitalParts.join('')}</section>` : '';
}

function _detailActions(item, items) {
  const index = items.findIndex(it => it.id === item.id);
  const id = _esc(item.id);
  const publish = item.visible === false ? 'Publier' : 'Masquer';
  return `<div class="pp-detail-actions">
    ${_canManageItem(item) ? `<div class="pp-detail-edit">
      ${item.char ? `<button type="button" data-pp-action="openCharacter" data-char-id="${_esc(item.charId)}" title="Fiche de jeu" aria-label="Fiche de jeu">${_ppIcon('external')}<span>Fiche de jeu</span></button>` : ''}
      <button type="button" data-pp-action="editItem" data-id="${id}" title="Modifier la présentation" aria-label="Modifier la présentation">${_ppIcon('edit')}<span>Modifier</span></button>
      <button type="button" data-pp-action="toggleVisible" data-id="${id}" title="${publish} la présentation" aria-label="${publish} la présentation">${_ppIcon(item.visible === false ? 'eyeOff' : 'eye')}</button>
    </div>` : ''}
    <div class="pp-detail-nav">
      <button type="button" data-pp-action="stepItem" data-step="-1" aria-label="Personnage précédent" title="Personnage précédent (↑)" ${index <= 0 ? 'disabled' : ''}>${_ppIcon('arrowLeft')}</button>
      <span>${index + 1} / ${items.length}</span>
      <button type="button" data-pp-action="stepItem" data-step="1" aria-label="Personnage suivant" title="Personnage suivant (↓)" ${index >= items.length - 1 ? 'disabled' : ''}>${_ppIcon('arrowRight')}</button>
    </div>
  </div>`;
}

function _renderRegisterDetail(item, items) {
  if (!item) return `<main class="pp-register-detail"><div class="pp-roster-empty">${_ppIcon('search')}<p>Aucun personnage à afficher.</p></div></main>`;
  // La recherche ne limite que la liste de gauche, jamais la chronique du personnage.
  const missions = _computeRecentMissions(item.charId, Infinity);
  const partners = _computeTopAdventurers(item.charId, STORE.items, Infinity);
  const tabs = [
    ['presentation', 'Présentation'],
    ['gallery', 'Illustrations'],
    ['chronicle', 'Chronique'],
    ['companions', 'Compagnons'],
  ];
  return `<main class="pp-register-detail" data-character="${_esc(item.id)}" aria-label="${_esc(item.nom)}">
    <div class="pp-detail-bar">
      <button type="button" class="pp-mobile-list" data-pp-action="mobileBack" aria-label="Retour à la liste">${_ppIcon('arrowLeft')} Liste</button>
      <nav class="pp-detail-tabs" aria-label="Sections de la fiche">${tabs.map(([key, label], tabIndex) => `<button type="button" aria-current="${STORE.detailSection === key ? 'true' : 'false'}" class="${STORE.detailSection === key ? 'is-active' : ''}" data-pp-action="jumpDetailSection" data-section="${key}" title="${label} (${tabIndex + 1})">${label}</button>`).join('')}</nav>
      ${_detailActions(item, items)}
    </div>
    <div class="pp-detail-stack">
      <section id="pp-section-presentation" class="pp-detail-section" data-detail-section="presentation">
        ${_detailArtwork(item)}
        ${_detailIdentity(item)}
        ${_detailVitals(item)}
        ${_presentationHtml(item)}
      </section>
      <section id="pp-section-gallery" class="pp-detail-section" data-detail-section="gallery">
        <h3>Illustrations <span>${item.gallery.length}</span></h3>${_galleryDetailHtml(item)}
      </section>
      <section id="pp-section-chronicle" class="pp-detail-section" data-detail-section="chronicle">
        <h3>Chronique <span>${missions.length}</span></h3>${_chronicleHtml(item, STORE.items, missions)}
      </section>
      <section id="pp-section-companions" class="pp-detail-section" data-detail-section="companions">
        <h3>Compagnons <span>${partners.length}</span>${item.charId && partners.length ? `<button type="button" data-pp-action="mapCompanions" data-id="${_esc(item.charId)}">${_ppIcon('relations')} Explorer les liens</button>` : ''}</h3>
        ${_companionsHtml(item, STORE.items, partners)}
      </section>
    </div>
  </main>`;
}

function _galleryResults(items) {
  const groupByKey = new Map(_playerGroups(STORE.items).map(group => [group.key, group]));
  const canReorder = STATE.isAdmin;
  const card = item => {
    const group = groupByKey.get(_playerKey(item));
    const canManage = _canManageItem(item);
    return `<article class="pp-gallery-card ${item.id === STORE.activeId ? 'is-selected' : ''}" data-pp-id="${_esc(item.id)}" style="--pp-accent:${_accentColor(item.nom)}">
      <button type="button" class="pp-gallery-card-open" data-pp-action="openRegister" data-id="${_esc(item.id)}" aria-label="Ouvrir ${_esc(item.nom)}">
        <span class="pp-gallery-image">${_portrait(item, 'pp-gallery-portrait')}${item.afficherNiveau ? `<em>${item.level}</em>` : ''}${item.visible === false ? `<i title="Masqué">${_ppIcon('lock')}</i>` : ''}${item.char?.isDefault ? `<span class="pp-gallery-main" title="Personnage principal">${_ppIcon('star')}</span>` : ''}${canReorder ? `<span class="pp-gallery-drag" title="Réordonner" aria-label="Réordonner">${_ppIcon('grip')}</span>` : ''}</span>
        <span class="pp-gallery-copy"><b>${_esc(item.nom)}</b><small>${_esc([group?.name || item.joueur, item.classe || item.race].filter(Boolean).join(' · '))}</small></span>
      </button>
      ${canManage ? `<span class="pp-gallery-quick-actions"><button type="button" data-pp-action="editItem" data-id="${_esc(item.id)}" title="Modifier ${_esc(item.nom)}" aria-label="Modifier ${_esc(item.nom)}">${_ppIcon('edit')}</button><button type="button" class="${item.visible === false ? 'is-hidden' : ''}" data-pp-action="toggleVisible" data-id="${_esc(item.id)}" title="${item.visible === false ? 'Publier' : 'Masquer'} ${_esc(item.nom)}" aria-label="${item.visible === false ? 'Publier' : 'Masquer'} ${_esc(item.nom)}">${_ppIcon(item.visible === false ? 'eyeOff' : 'eye')}</button></span>` : ''}
    </article>`;
  };
  return items.length ? `<div id="pp-gallery-grid" class="pp-gallery-grid">${items.map(card).join('')}</div>` : `<div class="pp-roster-empty">Aucun personnage.<button type="button" data-pp-action="resetFilters">Réinitialiser les filtres</button></div>`;
}

function _renderGalleryScreen(items) {
  return `<div class="pp-gallery-screen">
    <div class="pp-gallery-toolbar">${_renderRosterSearch()}<div class="pp-gallery-toolbar-row"><span class="pp-match-count" aria-live="polite">${items.length !== STORE.items.length ? plural(items.length, 'résultat') : ''}</span>${STATE.isAdmin ? `<span class="pp-gallery-order-hint">${_ppIcon('grip')} Glisser pour réordonner</span>` : ''}</div></div>
    <div id="pp-gallery-results">${_galleryResults(items)}</div>
  </div>`;
}

let _relationRuntimeGraph = null;
let _relationObserver = null;

function _relationPartners(graph, id) {
  return graph.edges.filter(edge => edge.a === id || edge.b === id).map(edge => ({
    node: graph.nodeById.get(edge.a === id ? edge.b : edge.a),
    count: edge.n,
    edge,
  })).filter(partner => partner.node).sort((a, b) => b.count - a.count || a.node.label.localeCompare(b.node.label, 'fr'));
}

function _relationNodeRadius(node) {
  return 16 + Math.min(10, node.deg * .74);
}

function _relationTable(graph, node) {
  return node?.tableId >= 0 ? graph.tables[node.tableId] : null;
}

function _relationTableColor(graph, node) {
  return _relationTable(graph, node)?.color || '#56657a';
}

function _relationImage(node) {
  const account = STORE.relMode === 'players' && STATE.adventure?.memberProfiles?.[node.id];
  return resolveAvatarUrl(account?.avatarIcon) || node.item?.char?.photo || node.item?.portraitUrl || '';
}

function _relationShortName(node) {
  const letters = Array.from(node.label);
  return letters.length > 14 ? letters.slice(0, 13).join('').trimEnd() + '…' : node.label;
}

function _relationLegend(declared) {
  return `<details class="pp-rel-key"><summary>Lire la carte</summary>
    ${declared
      ? '<p>La flèche indique qui a déclaré le lien. Un trait plein indique un lien réciproque, les pointillés un lien à sens unique. Sélectionne un personnage pour lire chaque point de vue.</p>'
      : '<p>Une couleur par tablée. Les traits épais indiquent davantage d’aventures partagées. Les pointillés relient les tablées, le point doré signale les personnages qui font le lien entre elles. Sélectionne un duo pour voir ses aventures communes. Un groupe partagé compte une fois, même si plusieurs personnages ont le même joueur.</p>'}
  </details>`;
}

function _relationAvatar(node, className = '') {
  const item = node?.item;
  const image = _relationImage(node);
  const position = `${50 + (Number(item?.photoX) || 0) * 50}% ${50 + (Number(item?.photoY) || 0) * 50}%`;
  return `<span class="pp-rel-avatar ${className}" style="--rel-color:${_relationTableColor(_relationRuntimeGraph, node)}">${image
    ? `<img src="${_esc(image)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" style="object-position:${position}">`
    : `<b>${_esc(_initials(node?.label || '?'))}</b>`}</span>`;
}

// Les flèches suivent le bord des portraits même lorsque le zoom compense leur taille.
function _declaredLine(a, b, pa, pb, unit) {
  const dx = pb.x - pa.x, dy = pb.y - pa.y;
  const length = Math.hypot(dx, dy) || 1;
  const fraction = node => Math.min(.48, (_relationNodeRadius(node) + 4) * unit / length);
  const from = fraction(a), to = fraction(b);
  return {
    x1: (pa.x + dx * from).toFixed(1), y1: (pa.y + dy * from).toFixed(1),
    x2: (pb.x - dx * to).toFixed(1), y2: (pb.y - dy * to).toFixed(1),
  };
}

function _relationSvg(graph) {
  const viewport = _relationViewport();
  const edges = graph.edges.slice().sort((a, b) => a.n - b.n);
  const declared = !!graph.declared;
  const edgeHtml = edges.map(edge => {
    const a = graph.nodeById.get(edge.a), b = graph.nodeById.get(edge.b);
    const pa = graph.layout.get(edge.a), pb = graph.layout.get(edge.b);
    if (!a || !b || !pa || !pb) return '';
    const sameTable = a.tableId >= 0 && a.tableId === b.tableId;
    const midX = (pa.x + pb.x) / 2, midY = (pa.y + pb.y) / 2;
    if (declared) {
      // Couleur = sentiment. Le SENS est porté par des FLÈCHES (pas de libellé
      // texte sur le trait : illisible quand les traits sont longs / se croisent).
      //  - flèche vers B  = A a déclaré un lien vers B
      //  - flèche vers A  = B a déclaré un lien vers A
      //  - deux flèches (trait plein) = réciproque ; une seule (pointillé) = à sens
      //    unique. Le « qui a mis quoi » s'affiche au survol du trait + panneau latéral.
      const color = _REL_SENT_COLOR[edge.sent] || _REL_SENT_COLOR[''];
      const dirs = edge.dirs || {};
      const aToB = !!dirs[`${edge.a}>${edge.b}`];
      const bToA = !!dirs[`${edge.b}>${edge.a}`];
      const reciprocal = aToB && bToA;
      const { x1, y1, x2, y2 } = _declaredLine(a, b, pa, pb, graph.unit || 1);
      return `<g class="pp-rel-edge is-declared" data-pp-action="duoFromMap" data-a="${_esc(edge.a)}" data-b="${_esc(edge.b)}" data-n="${edge.n}">
      <line class="pp-rel-edge-hit" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="transparent" stroke-width="14" vector-effect="non-scaling-stroke"></line>
      <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="2.4" vector-effect="non-scaling-stroke" ${reciprocal ? '' : 'stroke-dasharray="5 3"'}${aToB ? ' marker-end="url(#pp-rel-arrow)"' : ''}${bToA ? ' marker-start="url(#pp-rel-arrow)"' : ''}></line>
    </g>`;
    }
    const color = sameTable ? _relationTableColor(graph, a) : 'var(--text-muted)';
    return `<g class="pp-rel-edge" data-pp-action="duoFromMap" data-a="${_esc(edge.a)}" data-b="${_esc(edge.b)}" data-n="${edge.n}">
      <line x1="${pa.x.toFixed(1)}" y1="${pa.y.toFixed(1)}" x2="${pb.x.toFixed(1)}" y2="${pb.y.toFixed(1)}" stroke="transparent" stroke-width="10" vector-effect="non-scaling-stroke" class="pp-rel-edge-hit"></line>
      <line x1="${pa.x.toFixed(1)}" y1="${pa.y.toFixed(1)}" x2="${pb.x.toFixed(1)}" y2="${pb.y.toFixed(1)}" stroke="${color}" stroke-width="${Math.min(6, .9 + edge.n * .72).toFixed(1)}" vector-effect="non-scaling-stroke" ${sameTable ? '' : 'stroke-dasharray="4 4"'}></line>
      <g class="pp-rel-edge-label" transform="translate(${midX.toFixed(1)},${midY.toFixed(1)})"><g class="pp-rel-edge-label-visual"><rect x="-11" y="-9" width="22" height="18" rx="9"></rect><text x="0" y="0" dy=".35em">${edge.n}</text></g></g>
    </g>`;
  }).join('');
  const markerDefs = declared
    ? `<marker id="pp-rel-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0.5,1 L9,5 L0.5,9 z" fill="context-stroke"></path></marker>`
    : '';
  const definitions = markerDefs + graph.nodes.map((node, index) => `<clipPath id="pp-rel-clip-${index}"><circle r="${_relationNodeRadius(node) - 2}"></circle></clipPath>`).join('');
  const nodes = graph.nodes.map((node, index) => {
    const point = graph.layout.get(node.id);
    if (!point) return '';
    const radius = _relationNodeRadius(node), color = _relationTableColor(graph, node);
    const image = _relationImage(node);
    const photoX = Number(node.item?.photoX) || 0, photoY = Number(node.item?.photoY) || 0;
    const portraitAlign = `${photoX < -.18 ? 'xMin' : photoX > .18 ? 'xMax' : 'xMid'}${photoY < -.18 ? 'YMin' : photoY > .18 ? 'YMax' : 'YMid'}`;
    const selected = node.id === STORE.relSelectedId;
    return `<g class="pp-rel-node ${selected ? 'is-selected' : ''}" data-pp-action="relationSelect" data-id="${_esc(node.id)}" tabindex="0" role="button" aria-label="${_esc(`${node.label}, ${node.adv} aventures, ${node.deg} partenaires`)}" transform="translate(${point.x.toFixed(1)},${point.y.toFixed(1)})">
      <g class="pp-rel-node-visual">
        <circle class="pp-rel-halo" r="${radius + 7}" stroke="${color}"></circle>
        <circle class="pp-rel-node-disc" r="${radius}" fill="color-mix(in srgb, ${color} 26%, #111b2a)" stroke="${color}" stroke-width="${node.secondary ? 1.5 : 2.2}" ${node.secondary ? 'stroke-dasharray="3 2"' : ''}></circle>
        ${image ? `<image href="${_esc(image)}" x="${-radius + 2}" y="${-radius + 2}" width="${(radius - 2) * 2}" height="${(radius - 2) * 2}" preserveAspectRatio="${portraitAlign} slice" clip-path="url(#pp-rel-clip-${index})"></image>` : `<text class="pp-rel-node-initials" dy=".35em" style="font-size:${Math.round(radius * .72)}px">${_esc(_initials(node.label))}</text>`}
        ${node.bridge ? `<circle class="pp-rel-bridge-dot" cx="${(radius * .72).toFixed(1)}" cy="${(-radius * .72).toFixed(1)}" r="5.5"></circle>` : ''}
        <text class="pp-rel-label" y="${(radius + 14).toFixed(1)}">${_esc(_relationShortName(node))}</text>
      </g>
    </g>`;
  }).join('');
  return `<svg id="pp-rel-net" class="pp-relations-svg" viewBox="${viewport.x} ${viewport.y} ${viewport.width} ${viewport.height}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Réseau des liens du groupe"><defs>${definitions}</defs>${edgeHtml}${nodes}</svg>`;
}

function _pairButton(a, b) {
  return `data-pp-action="relationPair" data-a="${_esc(a.id)}" data-b="${_esc(b.id)}" aria-expanded="false"`;
}

function _pairHistory(a, b) {
  const members = [a, b].filter(node => node.id !== STORE.relSelectedId);
  return `<div class="pp-rel-history">
    <ol>${_pairAdventures(a, b).map(({ mission, group }) => {
      const title = mission?.titre || mission?.nom || '';
      const name = group.titre || group.nom || '';
      const info = [title && name !== title ? name : '', _chronicleDate(group.date || mission?.date)].filter(Boolean);
      return `<li>${_esc(title || name || 'Aventure sans titre')}${info.length ? `<small>${_esc(info.join(' · '))}</small>` : ''}</li>`;
    }).join('')}</ol>
    ${members.map(node => `<button type="button" data-pp-action="relationSelect" data-id="${_esc(node.id)}">${_esc(node.label)} ${_ppIcon('arrowRight')}</button>`).join('')}
  </div>`;
}

function _relationFilterNotice(hidden, unit) {
  if (hidden < 1) return '';
  const count = plural(hidden,unit);
  return `<button type="button" class="pp-rel-unfilter" data-pp-action="relationUnfilter">
    <span>${count} ${hidden > 1 ? 'masqués' : 'masqué'} par le filtre</span>
    <b>Tout afficher</b>
  </button>`;
}

function _renderRelationSide(graph) {
  const DECL = !!graph.declared;
  const selected = graph.nodeById.get(STORE.relSelectedId);
  if (selected) {
    const allPartners = _relationPartners(graph, selected.id);
    const partners = allPartners.filter(p => p.count >= STORE.relMin);
    const met = new Set(allPartners.map(partner => partner.node.id));
    const never = graph.nodes.filter(node => node.id !== selected.id && !met.has(node.id));
    const table = _relationTable(graph, selected);
    const otherTables = selected.bridge?.tableIds.map(id => graph.tables[id]).filter(Boolean) || [];
    const maxCount = Math.max(1, ...partners.map(partner => partner.count));
    return `<div class="pp-rel-side-head"><button type="button" class="pp-rel-close" data-pp-action="relationClear" aria-label="Fermer">${_ppIcon('x')}</button>${_relationAvatar(selected, 'is-large')}<div><h2>${_esc(selected.label)}</h2><small>${_esc(selected.sub || (STORE.relMode === 'players' ? 'Joueur' : 'Personnage'))}</small></div></div>
      <button type="button" class="pp-rel-open" data-pp-action="relationOpen">Ouvrir la fiche ${_ppIcon('arrowRight')}</button>
      <div class="pp-rel-kpis">${DECL
        ? `<span><b>${allPartners.length}</b>Relations</span><span><b>${allPartners.filter(p => p.count >= 2).length}</b>Réciproques</span>`
        : `<span><b>${selected.adv}</b>Aventures</span><span><b>${allPartners.length}</b>Partenaires</span>`}
        <span><b>${never.length}</b>${DECL ? 'Sans lien' : 'Non croisés'}</span>
      </div>
      ${table && !DECL ? `<div class="pp-rel-table-banner" style="--rel-color:${table.color}"><b>Autour de ${_esc(graph.nodeById.get(table.coreId)?.label || selected.label)}</b>${otherTables.length ? `<span>${_ppIcon('relations')} fait le pont avec ${otherTables.map(other => `<button type="button" data-pp-action="relationTable" data-table="${other.id}">Autour de ${_esc(graph.nodeById.get(other.coreId)?.label || '')}</button>`).join(', ')}</span>` : ''}</div>` : ''}
      <h3>${DECL ? 'Liens déclarés' : 'Joue le plus avec'}</h3>
      ${_relationFilterNotice(allPartners.length - partners.length,'partenaire')}
      <div class="pp-rel-partners${DECL ? ' is-declared' : ''}">${partners.map(partner => {
        const detail = DECL
          ? (() => {
              const dirs = _declaredDirections(partner.edge, graph);
              const out = dirs.find(d => d.fromId === selected.id);   // ce que le perso sélectionné a déclaré
              const inc = dirs.find(d => d.toId === selected.id);     // ce que le partenaire a déclaré en retour
              // Une ligne par personne : « <nom> : <ce qu'il a déclaré> ». Chaque côté
              // déclare son propre ressenti, donc on montre les deux explicitement.
              const row = (d, whoLabel) => `<span class="pp-rel-dir${d ? '' : ' none'}"${d ? ` style="--sc:${_REL_SENT_COLOR[d.sent] || _REL_SENT_COLOR['']}"` : ''}><i></i><span class="pp-rel-dir-who">${_esc(whoLabel)}</span><b>${d ? _esc(d.label) : 'rien déclaré'}</b></span>`;
              return `<em class="pp-rel-dirs">${row(out, selected.label)}${row(inc, partner.node.label)}</em>`;
            })()
          : `<em><i><span style="width:${partner.count / maxCount * 100}%"></span></i>${partner.count}${_ppIcon('chevronDown')}</em>`;
        const action = DECL ? `data-pp-action="relationSelect" data-id="${_esc(partner.node.id)}"` : _pairButton(selected, partner.node);
        return `<button type="button" ${action}>${_relationAvatar(partner.node, 'is-small')}<span><b>${_esc(partner.node.label)}</b><small>${_esc(partner.node.sub)}</small></span>${detail}</button>`;
      }).join('') || (allPartners.length ? '' : `<p class="pp-rel-muted">${DECL ? 'Aucun lien déclaré.' : 'Aucune aventure partagée.'}</p>`)}</div>
      ${never.length ? `<button type="button" class="pp-rel-never-toggle" data-pp-action="relationNever">${STORE.relShowNever ? 'Masquer' : 'Voir'} les ${never.length} ${DECL ? 'sans lien' : 'jamais croisés'}</button>${STORE.relShowNever ? `<div class="pp-rel-chips">${never.map(node => `<button type="button" data-pp-action="relationSelect" data-id="${_esc(node.id)}">${_esc(node.label)}</button>`).join('')}</div>` : ''}` : ''}
      `;
  }

  return _relationSummary(graph);
}

function _relationSummary(graph) {
  const declared = Boolean(graph.declared);
  const links = graph.edges.filter(edge => edge.n >= STORE.relMin);
  const duos = links.slice().sort((a, b) => b.n - a.n || a.a.localeCompare(b.a));
  const bridges = graph.nodes.filter(node => node.bridge).sort((a, b) => b.bridge.count - a.bridge.count || b.w - a.w);
  const unit = STORE.relMode === 'players' ? 'joueur' : 'personnage';
  const query = _norm(STORE.relQuery);
  if (query || STORE.relTableId != null) {
    const group = graph.tables[STORE.relTableId];
    const nodes = graph.nodes.filter(node => query
      ? _norm(`${node.label} ${node.sub}`).includes(query)
      : group?.memberIds.includes(node.id));
    return `<header class="pp-rel-summary"><h2>${query ? 'Résultats' : 'Tablée'}</h2><button type="button" class="pp-rel-close" data-pp-action="relationClear" aria-label="Effacer le filtre">${_ppIcon('x')}</button></header>
      <p class="pp-rel-muted">${plural(nodes.length, unit)}</p><div class="pp-rel-partners">
      ${nodes.map(node => `<button type="button" data-pp-action="relationSelect" data-id="${_esc(node.id)}">
        ${_relationAvatar(node)}<span><b>${_esc(node.label)}</b><small>${_esc(node.sub)}</small></span>${_ppIcon('arrowRight')}
      </button>`).join('') || '<p class="pp-rel-muted">Aucun résultat. Essaie un autre nom.</p>'}</div>`;
  }
  return `<header class="pp-rel-summary"><h2>${declared ? 'Liens déclarés' : 'Vue du groupe'}</h2></header>
    <p class="pp-rel-muted">${plural(graph.nodes.length, unit)} · ${plural(links.length, 'lien')}${STORE.relMin > 1 ? ' après filtre' : ''}</p>
    ${_relationFilterNotice(graph.edges.length - links.length,'lien')}
    ${!declared && graph.tables.length ? `<h3>Tablées</h3>
      <div class="pp-rel-tables">${graph.tables.map(table => {
        const core = graph.nodeById.get(table.coreId);
        const members = table.memberIds.map(id => graph.nodeById.get(id)).filter(Boolean);
        return `<button type="button" data-pp-action="relationTable" data-table="${table.id}" style="--rel-color:${table.color}">
          <i></i><span><b>Autour de ${_esc(core?.label || '')}</b><small>${plural(members.length, unit)}</small></span>
          <em>${members.slice(0, 3).map(node => _relationAvatar(node, 'is-stack')).join('')}${members.length > 3 ? `<i>+${members.length - 3}</i>` : ''}</em>
        </button>`;
      }).join('')}</div>` : ''}
    <h3>${declared ? 'Relations' : 'Duos les plus fréquents'}</h3>
    <div class="pp-rel-duos">${duos.slice(0, declared ? duos.length : STORE.pairLimit).map(edge => {
      const a = graph.nodeById.get(edge.a), b = graph.nodeById.get(edge.b);
      const names = `${a.label} · ${b.label}`;
        const action = declared ? `data-pp-action="relationSelect" data-id="${_esc(a.id)}"` : _pairButton(a, b);
        return `<button type="button" ${action} title="${_esc(names)}">
        <span class="pp-rel-pair">${_relationAvatar(a, 'is-stack')}${_relationAvatar(b, 'is-stack')}</span>
        <span class="pp-rel-names"><b>${_esc(names)}</b>${declared
          ? _declaredDirections(edge, graph).map(d => `<small class="pp-rel-dir" style="--sc:${_REL_SENT_COLOR[d.sent] || _REL_SENT_COLOR['']}"><i></i>${_esc(d.fromLabel)} : ${_esc(d.label)}</small>`).join('')
          : `<small>${plural(edge.n, 'aventure')}</small>`}</span>${_ppIcon(declared ? 'arrowRight' : 'chevronDown')}
      </button>`;
    }).join('') || '<p class="pp-rel-muted">Aucun duo pour ce filtre.</p>'}</div>
    ${!declared && duos.length > 6 ? `<button type="button" class="pp-rel-never-toggle" data-pp-action="relationAllPairs" aria-expanded="${STORE.pairLimit === Infinity}">${STORE.pairLimit === Infinity ? 'Afficher moins' : duos.length === 7 ? 'Voir le dernier duo' : `Voir les ${duos.length - 6} autres duos`}</button>` : ''}
    ${!declared && bridges.length ? `<h3>Ponts entre tablées</h3><div class="pp-rel-chips">${bridges.map(node => `<button type="button" data-pp-action="relationSelect" data-id="${_esc(node.id)}">${_relationAvatar(node, 'is-stack')}${_esc(node.label)}</button>`).join('')}</div>` : ''}`;
}

// Le carnet et le réseau lisent les mêmes arêtes. Pas de calcul de positions
// ni de parcours de la Trame par duo pendant une recherche.
function _duoRows(graph, { relSelectedId, relQuery, relMin, relSort }) {
  const tokens = _norm(relQuery || '').split(/[\s,&+]+/).filter(Boolean);
  const names = new Map(graph.nodes.map(node => [node.id, _norm(`${node.label} ${node.sub}`)]));
  const rows = [];
  for (const edge of graph.edges) {
    if (edge.n < relMin || (relSelectedId && edge.a !== relSelectedId && edge.b !== relSelectedId)) continue;
    if (tokens.length && !tokens.every(word => names.get(edge.a)?.includes(word) || names.get(edge.b)?.includes(word))) continue;
    let a = graph.nodeById.get(edge.a), b = graph.nodeById.get(edge.b);
    if (!a || !b) continue;
    if (relSelectedId ? b.id === relSelectedId : _chroniqueCollator.compare(a.label,b.label) > 0) [a, b] = [b, a];
    rows.push({ a, b, edge });
  }
  return rows.sort((x, y) => (relSort === 'name' ? 0 : y.edge.n - x.edge.n)
    || _chroniqueCollator.compare(x.a.label,y.a.label) || _chroniqueCollator.compare(x.b.label,y.b.label));
}

function _duoCurrent(rows) {
  const prev = STORE.relDuo;
  const match = rows.find(({ edge }) => edge.a === prev?.a && edge.b === prev.b);
  if (!match) STORE.relDetail = false;
  const edge = (match || rows[0])?.edge;
  STORE.relDuo = edge ? { a:edge.a, b:edge.b } : null;
  return match || rows[0];
}

function _duoResults(graph, rows, current) {
  if (!rows.length) {
    const filtered = STORE.relMin > 1 || STORE.relQuery || STORE.relSelectedId;
    return `<div class="pp-duo-none">${_ppIcon('users')}<b>${filtered ? 'Aucun duo ne correspond' : graph.declared ? 'Aucun lien déclaré' : 'Pas encore d’aventure partagée'}</b>
      ${filtered ? '<button type="button" data-pp-action="duoReset">Effacer les filtres</button>'
        : graph.declared ? 'Les liens renseignés sur les fiches apparaîtront ici.' : 'Les duos se forment quand deux personnages jouent dans le même groupe.'}
    </div>`;
  }
  const max = Math.max(...graph.edges.map(edge => edge.n), 1);
  const who = node => `<span class="pp-duo-who">${_relationAvatar(node)}<span><b>${_esc(node.label)}</b><small>${_esc(node.sub)}</small></span></span>`;
  return rows.map(({ a, b, edge }) => {
    const caption = graph.declared ? (edge.n === 2 ? 'Réciproque' : 'Sens unique') : plural(edge.n,'aventure');
    return `<button type="button" class="pp-duo-row" aria-pressed="${current?.edge === edge}" data-pp-action="duoRead" data-first="${_esc(a.id)}" data-a="${_esc(edge.a)}" data-b="${_esc(edge.b)}"
        title="${_esc(a.label)} et ${_esc(b.label)} · ${caption}">
      ${who(a)}${who(b)}
      ${graph.declared ? `<span class="pp-duo-kind">${caption}</span>`
        : `<span class="pp-duo-weight" aria-label="${caption}"><b>${edge.n}</b><i style="--share:${100 * edge.n/max}%"></i></span>`}
    </button>`;
  }).join('');
}

function _duoAdventure({ group, mission }, a, b) {
  const title = mission?.titre || mission?.nom || '';
  const name = group.titre || group.nom || '';
  const raw = group.date || mission?.date;
  const [status, label] = _playedOutcome(group) || _missionStatus(group.statut || group.status ? group : mission || group);
  const groupIds = new Set(group.participants.map(p => p.charId));
  const characters = node => node.items.filter(it => groupIds.has(it.charId)).map(it => it.nom).join(', ');
  const info = [mission?.acte, name && title && name !== title ? name : '', mission?.lieu].filter(Boolean);
  const body = `<span class="pp-duo-cover">${mission?.imageUrl
    ? `<img loading="lazy" decoding="async" src="${_esc(mission.imageUrl)}" alt="">` : _ppIcon('book')}</span>
    <span class="pp-duo-story"><b>${_esc(title || name || 'Aventure sans titre')}</b>
      ${info.length ? `<small>${_esc(info.join(' · '))}</small>` : ''}
      ${STORE.relMode === 'players' ? `<small>${_esc(characters(a))} &amp; ${_esc(characters(b))}</small>` : ''}
    </span>
    <span class="pp-duo-stage is-${status}">${label}</span>`;
  return `<li><span class="pp-duo-date">${_esc(_chronicleDate(raw) || 'Non datée')}</span>
    ${mission?.id ? `<button type="button" class="pp-duo-adventure" data-pp-action="openChroniqueMission" data-id="${_esc(mission.id)}">${body}${_ppIcon('arrowRight')}</button>`
      : `<span class="pp-duo-adventure">${body}</span>`}</li>`;
}

function _duoDetail(graph, row) {
  if (!row) return '';
  const { a, b, edge } = row;
  const history = _pairAdventures(a, b);
  const identity = node => `<div class="pp-duo-person">
    <button type="button" class="pp-duo-identity" data-pp-action="openFiche" data-id="${_esc(node.item.id)}" title="Voir la fiche de ${_esc(node.item.nom)}">
      ${_relationAvatar(node)}<b>${_esc(node.label)} ${_ppIcon('external')}</b><small>${_esc(node.sub)}</small>
    </button>
    <button type="button" data-pp-action="duoFocus" data-id="${_esc(node.id)}" aria-pressed="${STORE.relSelectedId === node.id}">${_ppIcon('users')}${plural(node.deg,graph.declared ? 'lien' : 'partenaire')}</button>
  </div>`;
  const declared = graph.declared ? edge : graph.declaredLinks?.find(d => d.a === edge.a && d.b === edge.b);
  const dirs = declared ? _declaredDirections(declared,graph) : [];
  return `<article class="pp-duo-sheet">
    <div class="pp-duo-sheet-actions">
      <button type="button" class="pp-duo-back" data-pp-action="duoBack">${_ppIcon('arrowLeft')} Duos</button>
      <button type="button" data-pp-action="duoMap" title="Voir les deux membres du duo dans le réseau">${_ppIcon('relations')} Situer sur le réseau</button>
    </div>
    <div class="pp-duo-intro">
      ${identity(a)}
      <div class="pp-duo-score">${graph.declared
        ? `${_ppIcon('link')}<small>${edge.n === 2 ? 'Réciproque' : 'Sens unique'}</small>`
        : `<strong>${edge.n}</strong><small>${edge.n === 1 ? 'aventure ensemble' : 'aventures ensemble'}</small>`}
      </div>
      ${identity(b)}
    </div>
    ${dirs.length ? `<section class="pp-duo-sentiments">
      <h3>Liens déclarés</h3>
      ${dirs.map(d => `<div><span>${_esc(d.fromLabel)} ${_ppIcon('arrowRight')} ${_esc(d.toLabel)}</span>
        <b style="--sc:${_REL_SENT_COLOR[d.sent] || _REL_SENT_COLOR['']}">${_esc(d.label)}</b></div>`).join('')}
    </section>` : ''}
    <section class="pp-duo-journal">
      <h3>Historique commun${graph.declared && history.length ? `<span>${plural(history.length, 'aventure')}</span>` : ''}</h3>
      ${history.length ? `<ol>${history.map(item => _duoAdventure(item, a, b)).join('')}</ol>` : '<p>Aucune aventure dans le même groupe pour le moment.</p>'}
    </section>
  </article>`;
}

function _duoCounter(graph, rows) {
  const count = plural(rows.length,'duo');
  return rows.length < graph.edges.length ? `${count} sur ${graph.edges.length}` : count;
}

function _duoLayout(graph, items, max, search, mode) {
  if (!graph.declared && graph.mode === 'characters') graph.declaredLinks = _declaredRelationGraph(items).edges;
  const rows = _duoRows(graph, STORE);
  const current = _duoCurrent(rows);
  const person = graph.nodeById.get(STORE.relSelectedId);
  const filter = graph.declared
    ? `<button type="button" class="pp-duo-mutual" data-pp-action="relationMutual" aria-pressed="${STORE.relMin === 2}">Réciproques</button>`
    : `<select aria-label="Nombre minimum d’aventures partagées" data-pp-action="duoMin" data-pp-on="change">
        ${Array.from(new Set([1,...graph.edges.map(e => e.n),STORE.relMin])).sort((a,b) => a-b).map(n =>
          `<option value="${n}" ${STORE.relMin === n ? 'selected' : ''}>${n === 1 ? 'Dès 1 aventure' : n + ' et plus'}</option>`).join('')}
      </select>`;
  return `<div class="pp-duos ${STORE.relDetail ? 'is-reading' : ''}">
    <section class="pp-duo-index" aria-label="Liste des duos">
      <div class="pp-duo-tools">
        ${!graph.declared ? mode : ''}${search}
        ${person ? `<button type="button" class="pp-duo-only" data-pp-action="duoFocus" data-id="">Avec ${_esc(person.label)} ${_ppIcon('x')}</button>` : ''}
      </div>
      <div class="pp-duo-sort">
        <b role="status">${_duoCounter(graph, rows)}</b>
        <select aria-label="Trier les duos" data-pp-action="duoSort" data-pp-on="change">
          <option value="count">${graph.declared ? 'Par réciprocité' : 'Par fréquence'}</option>
          <option value="name" ${STORE.relSort === 'name' ? 'selected' : ''}>Ordre alphabétique</option>
        </select>
        ${graph.declared || max > 1 ? filter : ''}
      </div>
      <div class="pp-duo-list">${_duoResults(graph, rows, current)}</div>
    </section>
    <div class="pp-duo-book" aria-label="Détail du duo" tabindex="-1">${_duoDetail(graph, current)}</div>
  </div>`;
}

function _renderRelationsScreen(items) {
  const map = STORE.relLayout === 'map';
  const graph = _prepareRelationGraph(items.filter(item => item.charId), map);
  _relationRuntimeGraph = graph;
  if (STORE.relSelectedId && !graph.nodeById.has(STORE.relSelectedId)) STORE.relSelectedId = '';
  if (STORE.relTableId !== null && !graph.tables?.[STORE.relTableId]) STORE.relTableId = null;
  const declared = graph.declared === true;
  const players = STORE.relMode === 'players';
  const max = declared ? 2 : Math.max(1, ...graph.edges.map(edge => edge.n));
  STORE.relMin = Math.min(max, STORE.relMin);
  const search = `<div class="pp-relations-search">${_ppIcon('search')}
          <input type="search" data-no-persist-view aria-label="Rechercher dans les liens" placeholder="${!map ? 'Un ou deux noms…' : players ? 'Chercher un joueur…' : 'Chercher un personnage…'}" value="${_esc(STORE.relQuery)}" autocomplete="off" data-pp-action="relationSearch" data-pp-on="input">
        </div>`;
  const mode = `<div class="pp-relations-segment" role="group" aria-label="Regrouper par">
            <button type="button" aria-pressed="${!players}" data-pp-action="relationMode" data-mode="characters">Personnages</button>
            <button type="button" aria-pressed="${players}" data-pp-action="relationMode" data-mode="players">Joueurs</button>
          </div>`;
  return `<section class="pp-rel-space">
    <div class="pp-rel-nav">
      <div class="pp-rel-sources" role="group" aria-label="Source des liens">
          <button type="button" aria-pressed="${!declared}" data-pp-action="relationSource" data-source="shared" title="Aventures jouées dans les mêmes groupes">Aventures partagées</button>
          <button type="button" aria-pressed="${declared}" data-pp-action="relationSource" data-source="declared" title="Liens saisis sur les fiches des personnages">Liens déclarés</button>
        </div>
      <div class="pp-relations-segment" role="group" aria-label="Affichage des liens">
        <button type="button" aria-pressed="${!map}" data-pp-action="relationLayout" data-layout="pairs">${_ppIcon('list')} Duos</button>
        <button type="button" aria-pressed="${map}" data-pp-action="relationLayout" data-layout="map">${_ppIcon('relations')} Réseau</button>
      </div>
    </div>
    ${map ? _networkLayout(graph, declared, max, search, mode) : _duoLayout(graph, items, max, search, mode)}
  </section>`;
}

function _networkLayout(graph, declared, max, search, mode) {
  return `<div class="pp-relations-screen">
    <main class="pp-relations-main">
      <div class="pp-relations-bar">
        ${search}
        ${_relationLegend(declared)}
      </div>
      <div class="pp-relations-stage" data-pp-action="relationClear">
        ${graph.nodes.length ? _relationSvg(graph) : '<div class="pp-roster-empty">Aucun personnage à afficher.</div>'}
        <div class="pp-rel-tooltip theme-night" role="tooltip"></div>
      </div>
      <div class="pp-rel-controls">
        ${declared ? `<button type="button" data-pp-action="relationMutual" aria-pressed="${STORE.relMin === 2}">${_ppIcon('relations')} Réciproques uniquement</button>`
          : `${mode}
           <label class="pp-relations-min"><span>Minimum</span><input aria-label="Nombre minimum d’aventures partagées" type="range" min="1" max="${max}" step="1" value="${STORE.relMin}" data-pp-action="relationMin" data-pp-on="input" ${max === 1 ? 'disabled' : ''}><output>${plural(STORE.relMin, 'aventure')}</output></label>`}
        <div class="pp-relations-zoom" aria-label="Navigation dans le réseau">
          <button type="button" data-pp-action="relationZoom" data-factor="1.25" aria-label="Dézoomer">−</button>
          <button type="button" data-pp-action="relationResetView" aria-label="Recentrer le réseau" title="Recentrer le réseau">${_ppIcon('reset')} <span>100 %</span></button>
          <button type="button" data-pp-action="relationZoom" data-factor="0.8" aria-label="Zoomer">+</button>
        </div>
      </div>
    </main>
    <button type="button" class="pp-rel-drawer" data-pp-action="relationDetails" aria-expanded="false" aria-controls="pp-rel-side">
      ${_ppIcon('relations')}<b>Vue du groupe</b><span>Détails</span>${_ppIcon('chevronDown')}
    </button>
    <aside id="pp-rel-side" class="pp-relations-side">${_renderRelationSide(graph)}</aside>
  </div>`;
}

// Repère 1000 × 680. Écarter les noms à l’ouverture et au redimensionnement,
// jamais pendant le déplacement. Les portraits gardent leurs proportions.
function _spreadRelationNodes(graph, stageWidth, stageHeight) {
  const scale = Math.min(stageWidth / 1000, stageHeight / 680);
  const halfW = stageWidth / (2 * scale), halfH = stageHeight / (2 * scale);
  const u = graph.unit;
  const points = graph.nodes.map(node => {
    const p = graph.baseLayout.get(node.id);
    const r = _relationNodeRadius(node);
    const w = graph.dense ? r + 5 : Math.max(r + 7, _relationShortName(node).length * 3.65 + 6);
    return {
      id: node.id, x: 500 + (p.x - 500) * graph.sx, y: 340 + (p.y - 340) * graph.sy,
      width:w * u, height:(r + (graph.dense ? 5 : 12)) * u,
    };
  });
  const clamp = p => {
    const x = Math.max(0, halfW - p.width), y = Math.max(0, halfH - p.height - 11 * u);
    p.x = Math.min(500 + x - graph.insetRight / scale, Math.max(500 - x, p.x));
    p.y = Math.min(340 + y, Math.max(340 - y, p.y));
  };
  points.forEach(clamp);
  for (let iteration = 0; iteration < 55; iteration++) {
    let moved = false;
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      for (let j = 0; j < i; j++) {
        const b = points[j];
        const overlapX = a.width + b.width - Math.abs(a.x - b.x);
        const overlapY = a.height + b.height - Math.abs(a.y - b.y);
        if (overlapX < .3 || overlapY < .3) continue;
        const axis = overlapX < overlapY ? 'x' : 'y';
        const push = Math.min(overlapX, overlapY) * (a[axis] < b[axis] ? -.52 : .52);
        a[axis] += push;
        b[axis] -= push;
        clamp(a);
        clamp(b);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return new Map(points.map(({ id, x, y }) => [id, { x, y }]));
}

function _relationUnit(scale, graph) {
  return Math.min(graph.maxUnit, Math.max(1, 1 / scale));
}

function _fitRelationLayout(stage) {
  const graph = _relationRuntimeGraph;
  const svg = stage.querySelector('#pp-rel-net');
  if (!graph || !svg || !stage.clientHeight || !stage.clientWidth) return;
  const ratio = stage.clientWidth / stage.clientHeight * .68;
  const inset = stage.clientWidth < 500 ? .86 : .98;
  const sx = Math.min(1.9, Math.max(inset, ratio * inset));
  const sy = Math.min(2.4, Math.max(1, .95 / ratio));
  const insetRight = stage.getBoundingClientRect().right > window.innerWidth - 44 && document.querySelector('.chat-edge-tab:not([hidden])') ? 40 : 0;
  const area = (stage.clientWidth - insetRight) * stage.clientHeight / Math.max(1, graph.nodes.length);
  const dense = area < 5550;
  const scale = Math.min(stage.clientWidth / 1000, stage.clientHeight / 680);
  graph.maxUnit = Math.max(1, Math.min(2.6, Math.sqrt(area / 4800) / scale));
  const unit = _relationUnit(scale, graph);
  if (graph.dense !== dense || graph.insetRight !== insetRight || Math.abs(unit - graph.unit) > .04
    || Math.abs(sx - graph.sx) > .04 || Math.abs(sy - graph.sy) > .04) {
    graph.dense = dense;
    graph.insetRight = insetRight;
    graph.sx = sx;
    graph.sy = sy;
    graph.unit = unit;
    graph.layout = _spreadRelationNodes(graph, stage.clientWidth, stage.clientHeight);
    svg.insertAdjacentHTML('beforebegin', _relationSvg(graph));
    svg.remove();
    _refreshRelationGraph({ syncRoute: false });
    if (STORE.relSelectedId) _focusRelationNode(STORE.relSelectedId);
  }
  _fitRelationText();
}

function _fitRelationText() {
  const svg = document.getElementById('pp-rel-net');
  if (!svg) return;
  const rect = svg.getBoundingClientRect();
  const viewport = _relationViewport();
  const scale = Math.min(rect.width / viewport.width, rect.height / viewport.height) || 1;
  const graph = _relationRuntimeGraph;
  if (!graph) return;
  const u = _relationUnit(scale, graph);
  svg.classList.toggle('is-dense', graph.dense && viewport.width > 575);
  if (svg.style.getPropertyValue('--u') !== u.toFixed(3)) {
    svg.style.setProperty('--u', u.toFixed(3));
    if (graph.declared) {
      const marker = svg.querySelector('#pp-rel-arrow');
      marker?.setAttribute('markerWidth', 8 * u);
      marker?.setAttribute('markerHeight', 8 * u);
      svg.querySelectorAll('.pp-rel-edge.is-declared').forEach(edge => {
        const { a, b } = edge.dataset;
        const coords = _declaredLine(graph.nodeById.get(a), graph.nodeById.get(b), graph.layout.get(a), graph.layout.get(b), u);
        for (const line of edge.children) {
          for (const key in coords) line.setAttribute(key, coords[key]);
        }
      });
    }
  }
  const zoom = document.querySelector('.pp-relations-zoom span');
  if (zoom) zoom.textContent = Math.round(100000 / viewport.width) + ' %';
}

function _relationPointFromClient(svg, clientX, clientY) {
  const rect = svg.getBoundingClientRect();
  const viewport = _relationViewport();
  const scale = Math.min(rect.width / viewport.width, rect.height / viewport.height) || 1;
  const offsetX = (rect.width - viewport.width * scale) / 2;
  const offsetY = (rect.height - viewport.height * scale) / 2;
  return {
    x: viewport.x + (clientX - rect.left - offsetX) / scale,
    y: viewport.y + (clientY - rect.top - offsetY) / scale,
    scale,
  };
}

function _relationFocusIds(graph, hoverId = '') {
  if (!hoverId && graph.focusDuo) return new Set([graph.focusDuo.a, graph.focusDuo.b]);
  const focusId = hoverId || STORE.relSelectedId;
  if (focusId) return new Set([focusId, ..._relationPartners(graph, focusId).filter(partner => partner.count >= STORE.relMin).map(partner => partner.node.id)]);
  if (STORE.relTableId !== null) return new Set(graph.tables[STORE.relTableId]?.memberIds || []);
  const query = _norm(STORE.relQuery);
  if (query) return new Set(graph.nodes.filter(node => _norm(`${node.label} ${node.sub}`).includes(query)).map(node => node.id));
  return null;
}

function _applyRelationFocus(hoverId = '') {
  const graph = _relationRuntimeGraph;
  const screen = document.querySelector('.pp-relations-screen');
  if (!graph || !screen) return;
  const focus = _relationFocusIds(graph, hoverId);
  const pivot = hoverId || STORE.relSelectedId;
  screen.querySelectorAll('.pp-rel-node').forEach(element => element.classList.toggle('is-dim', Boolean(focus && !focus.has(element.dataset.id))));
  screen.querySelectorAll('.pp-rel-edge').forEach(element => {
    const connected = pivot ? (element.dataset.a === pivot || element.dataset.b === pivot) : Boolean(focus?.has(element.dataset.a) && focus?.has(element.dataset.b));
    element.classList.toggle('is-hot', Boolean(focus && connected));
    element.classList.toggle('is-dim', Boolean(focus && !connected));
  });
}

function _bindRelationView() {
  _relationObserver?.disconnect();
  _relationObserver = null;
  const screen = document.querySelector('.pp-relations-screen');
  if (!screen) {
    _pairScroll();
    return;
  }
  const stage = screen.querySelector('.pp-relations-stage');
  _refreshRelationGraph({ syncRoute: false });
  _fitRelationLayout(stage);
  if (STORE.relSelectedId) _focusRelationNode(STORE.relSelectedId);
  if ('ResizeObserver' in window) {
    _relationObserver = new ResizeObserver(() => _fitRelationLayout(stage));
    _relationObserver.observe(stage);
  }
  const tooltip = screen.querySelector('.pp-rel-tooltip');
  const placeTooltip = (rect, edge = false) => {
    const bounds = stage.getBoundingClientRect();
    const x = rect.left - bounds.left + rect.width / 2;
    const y = rect.top - bounds.top + (edge ? rect.height / 2 : 0);
    const above = y - tooltip.offsetHeight - 8;
    const below = (edge ? y : rect.bottom - bounds.top) + 8;
    tooltip.style.left = Math.max(6, Math.min(x - tooltip.offsetWidth / 2, bounds.width - tooltip.offsetWidth - 6)) + 'px';
    tooltip.style.top = Math.max(6, above > 6 ? above : Math.min(below, bounds.height - tooltip.offsetHeight - 6)) + 'px';
    tooltip.classList.add('is-visible');
  };
  const showTooltip = element => {
    const node = _relationRuntimeGraph?.nodeById.get(element?.dataset.id);
    if (!node || !tooltip) return;
    tooltip.innerHTML = `<b>${_esc(node.label)}</b><small>${_esc(node.sub)}</small><span>${_relationRuntimeGraph.declared ? plural(node.deg, 'relation') : `${plural(node.adv, 'aventure')} · ${plural(node.deg, 'partenaire')}`}</span>`;
    placeTooltip(element.getBoundingClientRect());
  };
  // Montrer aussi les liens faibles dont le compteur disparaît sur les réseaux denses.
  const showEdgeTooltip = element => {
    const graph = _relationRuntimeGraph;
    if (!graph || !tooltip) return;
    const a = element.dataset.a, b = element.dataset.b;
    const aLabel = graph.nodeById.get(a)?.label || '?', bLabel = graph.nodeById.get(b)?.label || '?';
    if (!graph.declared) {
      const n = Number(element.dataset.n);
      tooltip.innerHTML = `<b>${_esc(aLabel)} · ${_esc(bLabel)}</b><span>${plural(n, 'aventure')} partagée${n === 1 ? '' : 's'}</span>`;
      placeTooltip(element.querySelector('line').getBoundingClientRect(), true);
      return;
    }
    const edge = graph.edges.find(e => e.a === a && e.b === b);
    if (!edge) return;
    const dirs = _declaredDirections(edge, graph);
    tooltip.innerHTML = `<b>${_esc(aLabel)} ${dirs.length === 2 ? '↔' : dirs[0]?.fromId === a ? '→' : '←'} ${_esc(bLabel)}</b>`
      + dirs.map(d => `<span>${_esc(d.fromLabel)} → ${_esc(d.toLabel)} : ${_esc(d.label)}</span>`).join('');
    const line = element.querySelector('line');
    const r = (line || element).getBoundingClientRect();
    placeTooltip(r, true);
  };
  screen.addEventListener('pointerover', event => {
    if (event.pointerType === 'touch') return;
    const node = event.target.closest('.pp-rel-node');
    if (node) {
      if (node.contains(event.relatedTarget)) return;
      _applyRelationFocus(node.dataset.id);
      showTooltip(node);
      return;
    }
    const edge = event.target.closest('.pp-rel-edge');
    if (edge && !edge.contains(event.relatedTarget)) showEdgeTooltip(edge);
  });
  screen.addEventListener('pointerout', event => {
    const node = event.target.closest('.pp-rel-node');
    if (node && !node.contains(event.relatedTarget)) { _applyRelationFocus(); tooltip?.classList.remove('is-visible'); return; }
    const edge = event.target.closest('.pp-rel-edge');
    if (edge && !edge.contains(event.relatedTarget)) tooltip?.classList.remove('is-visible');
  });
  screen.addEventListener('focusin', event => {
    const node = event.target.closest('.pp-rel-node');
    if (!node) return;
    _applyRelationFocus(node.dataset.id);
    showTooltip(node);
  });
  screen.addEventListener('focusout', event => {
    const node = event.target.closest('.pp-rel-node');
    if (!node || node.contains(event.relatedTarget)) return;
    _applyRelationFocus();
    tooltip?.classList.remove('is-visible');
  });
  stage?.addEventListener('wheel', event => {
    const svg = screen.querySelector('#pp-rel-net');
    if (!svg) return;
    event.preventDefault();
    const point = _relationPointFromClient(svg, event.clientX, event.clientY);
    _zoomRelation(Math.exp(Math.max(-240, Math.min(240, event.deltaY)) * .0018), point);
  }, { passive: false });

  const pointers = new Map();
  let drag = null;
  let pinch = 0;
  const span = (a,b) => Math.hypot(a.x - b.x, a.y - b.y);
  stage?.addEventListener('pointerdown', event => {
    const svg = screen.querySelector('#pp-rel-net');
    if (!svg || event.button !== 0 || event.target.closest('button')) return;
    pointers.set(event.pointerId, { x:event.clientX, y:event.clientY });
    if (pointers.size > 1) {
      pinch = span(...pointers.values());
      drag = null;
      _relationPanSuppressUntil = Date.now() + 300;
      return;
    }
    const point = _relationPointFromClient(svg, event.clientX, event.clientY);
    drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, scale: point.scale, viewport: { ..._relationViewport() } };
    _relationPanSuppressUntil = 0;
  });
  stage?.addEventListener('pointermove', event => {
    if (!pointers.has(event.pointerId)) return;
    pointers.set(event.pointerId, { x:event.clientX, y:event.clientY });
    if (pointers.size === 2) {
      const [a, b] = pointers.values();
      const svg = screen.querySelector('#pp-rel-net');
      const distance = span(a,b);
      if (svg && pinch && distance) _zoomRelation(pinch / distance, _relationPointFromClient(svg, (a.x+b.x)/2, (a.y+b.y)/2));
      pinch = distance;
      _relationPanSuppressUntil = Date.now() + 300;
      return;
    }
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX, dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) <= 5) return;
    if (!drag.moved) {
      drag.moved = true;
      stage.setPointerCapture?.(event.pointerId);
      stage.classList.add('is-panning');
      tooltip?.classList.remove('is-visible');
    }
    _relationPanSuppressUntil = Date.now() + 300;
    _relationViewports.set(STORE.relMode, _clampRelationViewport({
      ...drag.viewport,
      x: drag.viewport.x - dx / drag.scale,
      y: drag.viewport.y - dy / drag.scale,
    }));
    _applyRelationViewport();
  });
  const stopPan = event => {
    if (!pointers.delete(event.pointerId)) return;
    if (pinch || drag?.moved) _relationPanSuppressUntil = Date.now() + 300;
    if (pointers.size < 2) pinch = 0;
    stage.classList.remove('is-panning');
    drag = null;
  };
  stage?.addEventListener('pointerup', stopPan);
  stage?.addEventListener('pointercancel', stopPan);
  stage?.addEventListener('pointerleave', stopPan);
}

function _locateDuo(duo) {
  const graph = _relationRuntimeGraph;
  const a = graph.layout.get(duo.a), b = graph.layout.get(duo.b);
  const bar = document.querySelector('.pp-relations-bar');
  if (!a || !b || !bar) return;
  graph.focusDuo = duo;
  const width = Math.max(480, Math.abs(a.x - b.x) + 230, (Math.abs(a.y - b.y) + 180) / .68);
  _relationViewports.set(STORE.relMode, _clampRelationViewport({
    x: (a.x + b.x - width) / 2, y: (a.y + b.y - width * .68) / 2, width,
  }));
  _applyRelationViewport();
  _applyRelationFocus();
  bar.insertAdjacentHTML('beforeend', `<button type="button" class="pp-duo-pin" data-pp-action="duoFromMap" data-a="${_esc(duo.a)}" data-b="${_esc(duo.b)}">
    ${_ppIcon('arrowLeft')}<span>${_esc(graph.nodeById.get(duo.a).label)} &amp; ${_esc(graph.nodeById.get(duo.b).label)}</span>
  </button>`);
}

function _focusRelationNode(id) {
  const pos = _relationRuntimeGraph?.layout.get(id);
  if (!pos) return;
  const width = Math.min(780, _relationViewport().width);
  _relationViewports.set(STORE.relMode, _clampRelationViewport({
    x: pos.x - width / 2, y: pos.y - width * .34, width,
  }));
  _applyRelationViewport();
}

function _clearRelationQuery() {
  STORE.relQuery = '';
  const input = document.querySelector('.pp-relations-search input');
  if (input) input.value = '';
}

function _pairScroll(y, target) {
  const list = document.querySelector('.pp-duo-list');
  if (!list) return;
  if (typeof y === 'number') list.scrollTop = y;
  const active = list.querySelector('[aria-pressed=true]');
  if (target === 'row') active?.focus({ preventScroll:true });
  if (active && list.clientHeight) {
    const rect = active.getBoundingClientRect();
    const box = list.getBoundingClientRect();
    if (rect.top < box.top) list.scrollTop -= box.top - rect.top;
    else if (rect.bottom > box.bottom) list.scrollTop += rect.bottom - box.bottom;
  }
}

function _duoRead(button) {
  const graph = _relationRuntimeGraph;
  const { a, b } = button.dataset;
  const edge = graph?.edges.find(e => e.a === a && e.b === b);
  const pane = document.querySelector('.pp-duos');
  if (!edge || !pane) return;
  const selected = pane.querySelector('.pp-duo-row[aria-pressed=true]');
  selected?.setAttribute('aria-pressed', 'false');
  button.setAttribute('aria-pressed', 'true');
  STORE.relDuo = { a, b };
  STORE.relDetail = true;
  pane.classList.add('is-reading');
  const book = pane.querySelector('.pp-duo-book');
  const [first, second] = button.dataset.first === a ? [a,b] : [b,a];
  if (selected !== button || !book.firstElementChild) {
    const row = { edge, a:graph.nodeById.get(first), b:graph.nodeById.get(second) };
    book.innerHTML = _duoDetail(graph,row);
  }
  book.scrollTop = 0;
  if (!button.clientHeight) pane.querySelector('.pp-duo-back')?.focus({ preventScroll:true });
  _syncPlayersRoute({ replace:true });
}

function _duoBack() {
  STORE.relDetail = false;
  document.querySelector('.pp-duos')?.classList.remove('is-reading');
  _pairScroll(null,'row');
  _syncPlayersRoute({ replace:true });
}

function _refreshDuoList() {
  const graph = _relationRuntimeGraph;
  const pane = document.querySelector('.pp-duos');
  if (!graph || !pane) return;
  const prev = STORE.relDuo;
  const rows = _duoRows(graph, STORE);
  const current = _duoCurrent(rows);
  pane.classList.toggle('is-reading', STORE.relDetail);
  pane.querySelector('.pp-duo-sort b').textContent = _duoCounter(graph, rows);
  const list = pane.querySelector('.pp-duo-list');
  list.innerHTML = _duoResults(graph, rows, current);
  list.scrollTop = 0;
  if (prev?.a !== STORE.relDuo?.a || prev?.b !== STORE.relDuo?.b) {
    const book = pane.querySelector('.pp-duo-book');
    book.innerHTML = _duoDetail(graph, current);
    book.scrollTop = 0;
  }
  _syncPlayersRoute({ replace:true });
}

function _refreshRelationView({ syncRoute = true } = {}) {
  const area = document.getElementById('pp-view-area');
  if (!area) return;
  const listTop = area.querySelector('.pp-duo-list')?.scrollTop;
  const bookTop = area.querySelector('.pp-duo-book')?.scrollTop;
  area.innerHTML = _renderRelationsScreen(_applyFilters(STORE.items));
  if (syncRoute) _syncPlayersRoute();
  _bindRelationView();
  if (!syncRoute && listTop != null && area.querySelector('.pp-duos')) {
    area.querySelector('.pp-duo-list').scrollTop = listTop;
    area.querySelector('.pp-duo-book').scrollTop = bookTop || 0;
  }
}

function _refreshRelationGraph({ syncRoute = true } = {}) {
  const graph = _relationRuntimeGraph;
  const svg = document.getElementById('pp-rel-net');
  const side = document.querySelector('.pp-relations-side');
  if (!graph || !svg || !side) return;
  graph.focusDuo = null;
  document.querySelector('.pp-duo-pin')?.remove();
  svg.querySelectorAll('.pp-rel-edge').forEach(edge => {
    edge.toggleAttribute('hidden', Number(edge.dataset.n) < STORE.relMin);
  });
  svg.querySelectorAll('.pp-rel-node').forEach(node => {
    const selected = node.dataset.id === STORE.relSelectedId;
    node.classList.toggle('is-selected', selected);
    node.setAttribute('aria-pressed', String(selected));
  });
  side.innerHTML = _renderRelationSide(graph);
  side.scrollTop = 0;
  const drawer = side.previousElementSibling;
  drawer.querySelector('b').textContent = graph.nodeById.get(STORE.relSelectedId)?.label
    || (STORE.relQuery ? 'Résultats de la recherche' : side.querySelector('h2')?.textContent || 'Vue du groupe');
  if (syncRoute) _syncPlayersRoute();
  _applyRelationFocus();
}

// ══════════════════════════════════════════════════════════════════════════════
// PAGE PRINCIPALE — entrée + dispatch sommaire/fiche
// ══════════════════════════════════════════════════════════════════════════════
// La galerie n’utilise ni les quêtes ni les récits. Le registre, le filtre
// de groupe et la carte se partagent les mêmes données à leur première ouverture.
async function _loadRosterContext(withAchievements = false) {
  const visit = STORE.visit;
  const [story, quests, achievements] = await Promise.all([
    STORE.groupsReady ? null : loadCollection('story'),
    STORE.groupsReady ? null : loadCollection('quests'),
    withAchievements && !STORE.achievements ? loadCollection('achievements') : null,
  ]);
  if (STORE.scope !== _viewScope() || visit !== STORE.visit || (STATE.currentPage && STATE.currentPage !== 'players')) return;
  if (achievements) STORE.achievements = STATE.isAdmin ? achievements : achievements.filter(a => !a.secret);
  if (!story || !quests) return;
  _setRosterGroups(story, quests);
  // Le premier snapshot peut ne contenir que les groupes actifs du tableau
  // de bord. Observer le même flux lazy, uniquement après la première demande.
  if (!visit || visit.groups || STATE.currentPage !== 'players') return;
  const source = visit.groups = { story, quests };
  let frame = 0;
  for (const col of ['story', 'quests']) {
    watchPageCollection('roster-' + col, col, 'players', rows => {
      if (visit !== STORE.visit || rows === source[col]) return;
      source[col] = rows;
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        if (visit !== STORE.visit || _viewScope() !== STORE.scope || STATE.currentPage !== 'players') return;
        const filtered = STORE.partyId;
        _setRosterGroups(source.story, source.quests);
        if (STORE.viewMode !== 'gallery' || filtered) _refreshRosterData();
      });
    });
  }
}

function _setRosterGroups(story, quests) {
  STORE.story = STATE.isAdmin ? story : story.filter(m => m.visibleJoueurs !== false);
  const hidden = new Set(STATE.isAdmin ? [] : story.filter(m => m.visibleJoueurs === false).map(m => m.id));
  const visible = hidden.size ? quests.filter(q => !hidden.has(q.missionId)) : quests;
  STORE.quests = adventureGroups(STORE.story, visible, STORE.characters);
  STORE.parties = visible.length ? activeGroupsFromSources(STORE.story, visible)
    .filter(g => STATE.isAdmin || g.participants.some(p => p.uid === STATE.user?.uid
      || STORE.items.some(it => it.charId === p.charId && it.ownerUid === STATE.user?.uid)))
    .map(g => {
      const ids = new Set(g.participants.map(p => p.charId).filter(Boolean));
      return { id:g.id, title:g.title, mission:g.missionTitle, ids };
    })
    .filter(g => STORE.items.some(it => g.ids.has(it.charId))) : [];
  STORE.groupsReady = true;
  if (!STORE.parties.some(p => p.id === STORE.partyId)) STORE.partyId = '';
}

function _needsRosterContext() {
  if (STORE.viewMode === 'gallery') return STORE.partyId && !STORE.groupsReady;
  return !STORE.groupsReady || (STORE.viewMode === 'register' && !STORE.achievements);
}

export async function renderPlayersPage() {
  const content = document.getElementById('main-content');
  if (!content) return;
  _bindRosterKeyboard();
  const scope = _viewScope();
  _restoreRosterPreferences(scope);
  const visit = STORE.visit = {};

  const [presentations, characters] = await Promise.all([
    loadCollection('players', { throwOnError:true }),
    loadCollection('characters'),
  ]);
  if (visit !== STORE.visit || scope !== _viewScope() || (STATE.currentPage && STATE.currentPage !== 'players')) return;
  STORE.presentations = presentations;
  STORE.characters = characters;
  STORE.items = _buildDataset(presentations, characters);
  STORE.groupsReady = false;
  STORE.story = [];
  STORE.quests = [];
  STORE.parties = [];
  STORE.achievements = null;
  STORE.partyId = '';
  STORE.filterSearch = '';
  STORE.galleryScroll = 0;
  STORE.registerScroll = 0;
  // Une nouvelle ouverture de #players commence toujours par la galerie. Seule
  // une sous-route explicite restaure le registre ou le réseau de liens.
  STORE.viewMode = 'gallery';
  STORE.detailSection = 'presentation';
  STORE.mobileDetail = false;
  _restorePlayersRoute();
  if (_needsRosterContext()) await _loadRosterContext(STORE.viewMode === 'register');
  if (scope !== _viewScope() || characters !== STORE.characters || (STATE.currentPage && STATE.currentPage !== 'players')) return;

  if (!STORE.items.some(item => item.id === STORE.activeId)) {
    STORE.activeId = STORE.items.find(item => item.ownerUid === STATE.user?.uid && item.char?.isDefault)?.id
      || STORE.items.find(item => item.ownerUid === STATE.user?.uid)?.id
      || STORE.items[0]?.id
      || '';
  }
  // Une URL de page nue (#players) devient immédiatement l'état affiché exact.
  // Ainsi, le premier Retour après plusieurs onglets retrouve aussi cette vue.
  _syncPlayersRoute({ replace: true });

  _renderView(content, { restoreSection: STORE.viewMode === 'register' && STORE.detailSection !== 'presentation' });
  _initSortable();
  _watchRoster(visit);
}

let _detailSectionObserver = null;
let _ppReordering = false;
let _afterRosterOrder = null;

// Les deux collections sont déjà actives. Conserver les changements de fiche
// pour le prochain clic, sans reconstruire la galerie à chaque PV perdu en jeu.
function _sameRosterCard(a, b) {
  return a.id === b?.id && a.charId === b.charId && a.nom === b.nom && a.joueur === b.joueur
    && a.ownerUid === b.ownerUid && a.classe === b.classe && a.race === b.race
    && a.level === b.level && a.afficherNiveau === b.afficherNiveau && a.visible === b.visible
    && a.imageUrl === b.imageUrl && a.portraitUrl === b.portraitUrl
    && a.char?.isDefault === b.char?.isDefault && _canManageItem(a) === _canManageItem(b)
    && a.afficherTags === b.afficherTags && JSON.stringify(a.tags) === JSON.stringify(b.tags)
    && JSON.stringify(a.cardCrop) === JSON.stringify(b.cardCrop);
}

// Le MJ voit les ressources en direct. Un tour de combat ne doit pas faire
// perdre l’illustration choisie, la sélection de texte ou la position de lecture.
function _sameRegisterDetail(a, b) {
  if (!a || !b) return a === b;
  return a.quote === b.quote && _PP_VIS_ENTRIES.every(({ key }) => a[key] === b[key])
    && a.gallery.length === b.gallery.length && a.gallery.every((p, i) =>
      p.isPortrait === b.gallery[i].isPortrait && p.url === b.gallery[i].url && p.thumb === b.gallery[i].thumb)
    && (!a.afficherBio || a.content === b.content)
    && (!a.afficherIdentite || JSON.stringify(a.identity) === JSON.stringify(b.identity))
    && (!a.afficherStats || a.stats.every((stat, i) => stat.value === b.stats[i]?.value))
    && (!a.afficherEquip || getEquipmentSlots().every(({ id }) =>
      a.char?.equipement?.[id]?.nom === b.char?.equipement?.[id]?.nom));
}

function _watchRoster(visit) {
  const pending = {};
  let frame = 0;
  function flush() {
    frame = 0;
    if (visit !== STORE.visit || STORE.scope !== _viewScope() || STATE.currentPage !== 'players') return;
    if (_ppReordering) {
      _afterRosterOrder = flush;
      return;
    }
    const before = STORE.items;
    const previous = before.find(it => it.id === STORE.activeId);
    Object.assign(STORE, pending);
    delete pending.presentations;
    delete pending.characters;
    const items = STORE.items = _buildDataset(STORE.presentations, STORE.characters);
    const sameList = before.length === items.length && items.every((it, i) =>
      _sameRosterCard(it, before[i]) && (STORE.viewMode !== 'relations'
        || JSON.stringify(it.char?.relations) === JSON.stringify(before[i].char?.relations)));
    if (sameList) {
      if (STORE.viewMode !== 'register') return;
      const active = items.find(it => it.id === STORE.activeId);
      if (_sameRegisterDetail(active, previous)) {
        if (STATE.isAdmin && active && _detailVitals(active) !== _detailVitals(previous)) {
          const detail = document.querySelector('.pp-register-detail');
          const vitals = detail?.querySelector('.pp-detail-vitals');
          if (vitals && detail.dataset.character === active.id) vitals.outerHTML = _detailVitals(active);
        }
        return;
      }
    }
    if (STORE.groupsReady && visit.groups) _setRosterGroups(visit.groups.story,visit.groups.quests);
    if (previous && !items.some(it => it.id === previous.id)) {
      STORE.activeId = items.find(it => it.charId && it.charId === previous.charId)?.id || '';
    }
    _refreshRosterData();
  }
  for (const [col, key] of [['players', 'presentations'], ['characters', 'characters']]) {
    watchPageCollection('roster-' + col, col, 'players', data => {
      if (data === STORE[key] || visit !== STORE.visit) return;
      pending[key] = data;
      if (!frame) frame = requestAnimationFrame(flush);
    });
  }
}

function _refreshRosterData() {
  const panel = document.getElementById('pp-view-area');
  if (!panel || panel.inert) return;
  if (!STORE.items.length || !panel.querySelector('.pp-roster-search, .pp-relations-search')) {
    _refreshView();
  } else {
    document.querySelector('.pp-roster-top').outerHTML = _renderRosterTop(STORE.items);
    if (STORE.viewMode === 'relations') {
      const field = panel.querySelector('.pp-relations-search input');
      const caret = document.activeElement === field ? [field.selectionStart, field.selectionEnd] : null;
      _refreshRelationView({ syncRoute:false });
      if (caret) {
        const input = panel.querySelector('.pp-relations-search input');
        input.focus({ preventScroll:true });
        input.setSelectionRange(...caret);
      }
    } else _filterRoster(STORE.filterSearch, true);
  }
  _syncPlayersRoute({ replace:true });
}

function _releasePlayerView() {
  _relationObserver?.disconnect();
  _relationObserver = null;
  _relationRuntimeGraph = null;
  _detailSectionObserver?.disconnect();
  _detailSectionObserver = null;
  _ppSortable?.destroy();
  _ppSortable = null;
}
document.addEventListener('app:page-changed', () => {
  _ppReordering = false;
  _afterRosterOrder = null;
  _releasePlayerView();
});

function _setActiveDetailSection(section) {
  if (!_PLAYER_DETAIL_TABS.has(section)) return;
  STORE.detailSection = section;
  document.querySelectorAll('.pp-detail-tabs [data-section]').forEach(button => {
    const active = button.dataset.section === section;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-current', active ? 'true' : 'false');
  });
}

function _detailSectionTop(detail, sectionEl) {
  const navHeight = detail.querySelector('.pp-detail-bar')?.offsetHeight || 0;
  return sectionEl.getBoundingClientRect().top - detail.getBoundingClientRect().top + detail.scrollTop - navHeight - 6;
}

function _scrollDetailSection(section, { smooth = true } = {}) {
  const detail = document.querySelector('.pp-register-detail');
  const sectionEl = detail?.querySelector(`[data-detail-section="${section}"]`);
  if (!detail || !sectionEl) return;
  _setActiveDetailSection(section);
  detail.dataset.targetSection = section;
  if (smooth) _syncPlayersRoute();
  const top = _detailSectionTop(detail, sectionEl);
  const animate = smooth && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  detail.scrollTo({ top, behavior: animate ? 'smooth' : 'instant' });
}

function _bindDetailSectionSpy() {
  _detailSectionObserver?.disconnect();
  _detailSectionObserver = null;
  const detail = document.querySelector('.pp-register-detail');
  const sections = [...(detail?.querySelectorAll('[data-detail-section]') || [])];
  if (!detail || !sections.length || !('IntersectionObserver' in window)) return;
  const track = () => {
    if (!detail.isConnected || !detail.clientHeight) return;
    const atEnd = detail.scrollTop > 0 && detail.scrollTop + detail.clientHeight >= detail.scrollHeight - 2;
    // Sur une fiche courte, plusieurs rubriques partagent la même butée.
    // Ne pas substituer « Compagnons » à une rubrique choisie explicitement.
    const target = sections.find(node => node.dataset.detailSection === detail.dataset.targetSection);
    if (target) {
      const expected = Math.min(detail.scrollHeight - detail.clientHeight, Math.max(0, _detailSectionTop(detail, target)));
      if (Math.abs(detail.scrollTop - expected) < 3) {
        _setActiveDetailSection(target.dataset.detailSection);
        return;
      }
    }
    const top = detail.getBoundingClientRect().top + detail.querySelector('.pp-detail-bar').offsetHeight + 10;
    const current = atEnd ? sections.at(-1) : sections.filter(node => node.getBoundingClientRect().top <= top).at(-1);
    if (current) _setActiveDetailSection(current.dataset.detailSection);
  };
  _detailSectionObserver = new IntersectionObserver(track, { root: detail, rootMargin: '-90px 0px -55% 0px', threshold: [0, .01] });
  sections.forEach(section => _detailSectionObserver.observe(section));
  detail.addEventListener('scrollend', track);
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    detail.addEventListener(type, () => { delete detail.dataset.targetSection; }, { passive: true });
  }
}

function _renderView(content, { restoreSection = false } = {}) {
  _releasePlayerView();
  const filtered = _applyFilters(STORE.items);
  if (filtered.length && !filtered.some(item => item.id === STORE.activeId)) STORE.activeId = filtered[0].id;
  const activeItem = filtered.find(item => item.id === STORE.activeId) || null;
  const body = !STORE.items.length
    ? `<div class="pp-roster-empty">${_ppIcon(STATE.isAdmin ? 'cards' : 'eyeOff')}
        <p>${STATE.isAdmin ? 'Aucun personnage dans cette aventure.' : 'Aucune présentation publiée.'}</p>
        ${STATE.isAdmin ? '<button type="button" data-pp-action="newPlayer">Créer la première présentation</button>' : ''}
      </div>`
    : STORE.viewMode === 'register'
    ? `<div class="pp-register-layout ${STORE.mobileDetail ? 'is-mobile-detail' : ''}">${_renderRegisterList(filtered)}${_renderRegisterDetail(activeItem, filtered)}</div>`
    : STORE.viewMode === 'relations'
      ? _renderRelationsScreen(filtered)
      : _renderGalleryScreen(filtered);
  content.innerHTML = `
    <div class="pp-roster-page" data-no-persist-view>
      ${_renderRosterTop(STORE.items)}
      <div id="pp-view-area" class="pp-roster-body">${body}</div>
    </div>`;
  _saveViewState();
  _bindDetailSectionSpy();
  if (STORE.items.length && STORE.viewMode === 'relations') _bindRelationView();
  const list = content.querySelector('.pp-register-list');
  const gallery = content.querySelector('.pp-gallery-screen');
  if (list) list.scrollTop = STORE.registerScroll;
  if (gallery) {
    _bindPartyMenu(gallery.querySelector('.pp-party'));
    gallery.scrollTop = STORE.galleryScroll;
  }
  if (restoreSection && STORE.viewMode === 'register') _scrollDetailSection(STORE.detailSection, { smooth: false });
}

// Conserver le même champ et son curseur (y compris les compositions IME).
// Ne reconstruire ni la barre d'outils ni le récit si le personnage reste visible.
function _filterRoster(value, live = false) {
  STORE.filterSearch = value;
  const search = document.querySelector('.pp-roster-search');
  if (!search) return;
  const input = search.querySelector('input');
  if (input.value !== value) input.value = value;
  search.querySelector('kbd').hidden = Boolean(value);
  search.querySelector('button').hidden = !value;
  const filtered = _applyFilters(STORE.items);
  const count = document.querySelector('.pp-match-count');
  if (STORE.viewMode === 'gallery') {
    document.getElementById('pp-gallery-results').innerHTML = _galleryResults(filtered);
    if (!live) document.querySelector('.pp-gallery-screen').scrollTop = 0;
    count.textContent = filtered.length === STORE.items.length ? '' : plural(filtered.length, 'résultat');
    _initSortable();
    return;
  }
  const active = filtered.find(item => item.id === STORE.activeId) || filtered[0];
  const detail = document.querySelector('.pp-register-detail');
  if (active) STORE.activeId = active.id;
  const list = document.getElementById('pp-register-list');
  list.innerHTML = _registerRows(filtered);
  if (!live) list.scrollTop = 0;
  count.textContent = plural(filtered.length, 'personnage');
  const same = active && detail.dataset.character === active.id;
  const scroll = detail.scrollTop;
  if (same && !live) {
    detail.querySelector('.pp-detail-actions').outerHTML = _detailActions(active, filtered);
  } else {
    detail.outerHTML = _renderRegisterDetail(active, filtered);
    _bindDetailSectionSpy();
    if (same) document.querySelector('.pp-register-detail').scrollTop = scroll;
    else if (active) {
      _scrollDetailSection(STORE.detailSection, { smooth: false });
      _syncPlayersRoute({ replace: true });
    }
  }
}

function _clearRosterSearch() {
  _filterRoster('');
  document.querySelector('.pp-roster-search input')?.focus({ preventScroll: true });
}

let _rosterRequest = 0;
async function _refreshView(options = {}) {
  const content = document.getElementById('main-content');
  if (!content || STATE.currentPage !== 'players') return;
  const request = ++_rosterRequest;
  if (_needsRosterContext()) {
    // Les onglets restent utilisables. Une réponse lente ne peut ni remplacer
    // un onglet plus récent, ni remettre le focus sur l’ancienne sélection.
    const body = content.querySelector('#pp-view-area');
    if (!body) return;
    body.setAttribute('aria-busy', 'true');
    body.inert = true;
    try {
      await _loadRosterContext(STORE.viewMode === 'register');
    } finally {
      if (request === _rosterRequest) {
        body.removeAttribute('aria-busy');
        body.inert = false;
      }
    }
    if (request !== _rosterRequest || !body.isConnected || STATE.currentPage !== 'players' || _needsRosterContext()) return;
  }
  const list = content.querySelector('.pp-register-list');
  const gallery = content.querySelector('.pp-gallery-screen');
  const detail = content.querySelector('.pp-register-detail');
  if (list) STORE.registerScroll = list.scrollTop;
  if (gallery) STORE.galleryScroll = options.resetGallery ? 0 : gallery.scrollTop;
  const keepScroll = detail?.dataset.character === STORE.activeId && !options.restoreSection;
  const top = detail?.scrollTop;
  _renderView(content, options);
  if (keepScroll) content.querySelector('.pp-register-detail')?.scrollTo(0, top);
  if (options.reveal) content.querySelector('.pp-register-row.is-selected')?.scrollIntoView({ block: 'nearest' });
  _initSortable();
}

// Seul le récit ouvert requiert une biographie. Les nouveaux instantanés ne
// reconstruisent ni le registre ni une saisie déjà en cours dans l’éditeur.
onCharacterPagesChange(id => {
  const host = document.querySelector('#modal-overlay.show .pp-mn-shell #pp-bio-editor[data-waiting-for]');
  if (host && (!id || id === host.dataset.waitingFor)) _ppLoadBiography(host);
  if (STATE.currentPage !== 'players' || STORE.viewMode !== 'register') return;
  const item = STORE.items.find(it => it.id === STORE.activeId);
  if (!item?.afficherBio || (id && id !== item.charId)) return;
  const detail = document.querySelector('.pp-register-detail');
  if (detail?.dataset.character !== item.id) return;
  const article = detail.querySelector('.pp-detail-bio');
  if (article) article.innerHTML = _presentationNarrative(item);
});

function _visibleRegisterItems() {
  const items = _applyFilters(STORE.items);
  if (STORE.filterSearch.trim()) return _playerGroups(items).flatMap(group => group.items);
  return _playerGroups(items).flatMap(group => (group.items.length > 1 || group.key === STATE.user?.uid) && STORE.collapsedGroups[group.key] ? [] : group.items);
}

function _stepRoster(direction) {
  const items = STORE.viewMode === 'register' ? _visibleRegisterItems() : _applyFilters(STORE.items);
  if (!items.length || !direction) return;
  const current = items.findIndex(item => item.id === STORE.activeId);
  const next = items[Math.max(0, Math.min(items.length - 1, (current < 0 ? 0 : current) + direction))];
  if (!next) return;
  STORE.activeId = next.id;
  if (STORE.viewMode === 'register' && window.innerWidth <= 860) STORE.mobileDetail = true;
  _syncPlayersRoute({ replace: true });
  _refreshView({ restoreSection: STORE.viewMode === 'register', reveal: true });
}

let _rosterKeyboardBound = false;
function _bindRosterKeyboard() {
  if (_rosterKeyboardBound) return;
  _rosterKeyboardBound = true;
  document.addEventListener('pointerdown', event => {
    if (STATE.currentPage !== 'players') return;
    const menu = document.querySelector('.pp-party[open]');
    if (menu && !menu.contains(event.target)) menu.open = false;
  });
  document.addEventListener('keydown', event => {
    if (!document.querySelector('.pp-roster-page')) return;
    // La visionneuse de galerie possède sa propre navigation. Tant qu'elle est
    // ouverte, aucune flèche ne doit changer le personnage situé en arrière-plan.
    if (document.getElementById('pp-lightbox')) return;
    // Dans une présentation en diaporama, ←/→ appartiennent aux diapos. Les
    // touches ↑/↓ et j/k restent disponibles pour changer de personnage.
    if (document.querySelector('[data-free-page-reader][data-free-page-keyboard] [data-fpe-reader-nav]')
      && ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(event.key)) return;
    const active = document.activeElement;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(active?.tagName) || active?.isContentEditable;
    const search = document.querySelector('.pp-roster-search input, .pp-relations-search input');
    if (event.key === 'Escape' && active === search) {
      event.preventDefault();
      if (STORE.viewMode === 'relations') {
        if (STORE.relLayout === 'pairs') {
          _clearRelationQuery();
          _refreshDuoList();
          return;
        }
        STORE.relQuery = '';
        STORE.relSelectedId = '';
        STORE.relTableId = null;
        STORE.relShowNever = false;
        active.value = '';
        _refreshRelationGraph();
        return;
      }
      _clearRosterSearch();
      return;
    }
    if (event.key === '/' && !typing) {
      event.preventDefault();
      search?.focus();
      return;
    }
    if (typing) {
      if (active?.matches?.('[data-pp-action="relationSearch"]') && event.key === 'Enter') {
        if (STORE.relLayout === 'pairs') {
          event.preventDefault();
          document.querySelector('.pp-duo-row')?.click();
          return;
        }
        const query = _norm(STORE.relQuery);
        const first = _relationRuntimeGraph?.nodes.find(node => _norm(`${node.label} ${node.sub}`).includes(query));
        if (first) {
          event.preventDefault();
          STORE.relSelectedId = first.id;
          _focusRelationNode(first.id);
          STORE.relTableId = null;
          STORE.relQuery = '';
          active.value = '';
          _refreshRelationGraph();
        }
        return;
      }
      if (active === search && event.key === 'Enter' && STORE.viewMode === 'gallery') {
        const first = _applyFilters(STORE.items)[0];
        if (first) {
          event.preventDefault();
          STORE.activeId = first.id;
          STORE.viewMode = 'register';
          STORE.detailSection = 'presentation';
          STORE.mobileDetail = window.innerWidth <= 860;
          _syncPlayersRoute();
          _refreshView();
        }
        return;
      }
      if (active === search && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        _stepRoster(event.key === 'ArrowDown' ? 1 : -1);
        requestAnimationFrame(() => document.querySelector('.pp-roster-search input')?.focus());
      }
      return;
    }
    if (STORE.viewMode === 'relations' && STORE.relLayout === 'pairs') {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (STORE.relDetail) _duoBack();
        else document.querySelector('[data-pp-action="duoReset"], .pp-duo-only')?.click();
      }
      if (['ArrowDown', 'ArrowUp'].includes(event.key) && active?.matches('.pp-duo-row')) {
        const next = event.key === 'ArrowDown' ? active.nextElementSibling : active.previousElementSibling;
        event.preventDefault();
        if (next) {
          next.focus({ preventScroll:true });
          _duoRead(next);
          _pairScroll();
        }
      }
      return;
    }
    if (STORE.viewMode === 'relations' && event.key === 'Escape') {
      _clearRelationQuery();
      event.preventDefault();
      STORE.relSelectedId = '';
      STORE.relTableId = null;
      STORE.relShowNever = false;
      _refreshRelationGraph();
      return;
    }
    if (STORE.viewMode === 'relations' && event.key === 'Enter' && active?.classList?.contains('pp-rel-node')) {
      event.preventDefault();
      STORE.relSelectedId = active.dataset.id;
      STORE.relTableId = null;
      STORE.relShowNever = false;
      _refreshRelationGraph();
      return;
    }
    if (event.key === 'Escape' && STORE.viewMode === 'register') {
      event.preventDefault();
      STORE.viewMode = 'gallery';
      STORE.mobileDetail = false;
      _syncPlayersRoute();
      _refreshView();
      return;
    }
    if (STORE.viewMode === 'register' && ['ArrowDown', 'j'].includes(event.key)) {
      event.preventDefault(); _stepRoster(1); return;
    }
    if (STORE.viewMode === 'register' && ['ArrowUp', 'k'].includes(event.key)) {
      event.preventDefault(); _stepRoster(-1); return;
    }
    if (STORE.viewMode === 'register' && /^[1-4]$/.test(event.key)) {
      const section = ['presentation', 'gallery', 'chronicle', 'companions'][Number(event.key) - 1];
      event.preventDefault();
      _scrollDetailSection(section);
    }
  });
}

// ══════════════════════════════════════════════════════════════════════════════
// HANDLERS — délégation data-pp-action
// ══════════════════════════════════════════════════════════════════════════════
function _selectRosterItem(id, { keepSection = false, section = 'presentation' } = {}) {
  const item = STORE.items.find(it => it.id === id);
  if (!item) return;
  STORE.activeId = id;
  STORE.viewMode = 'register';
  if (STORE.filterSearch && !_applyFilters([item]).length) STORE.filterSearch = '';
  delete STORE.collapsedGroups[_playerKey(item)];
  STORE.detailSection = keepSection ? STORE.detailSection : section;
  STORE.mobileDetail = window.innerWidth <= 860;
  _syncPlayersRoute();
  _refreshView({ restoreSection: keepSection || section !== 'presentation', reveal: true });
}

Object.assign(ppHandlers, {
  previewArt: el => {
    const item = STORE.items.find(it => it.id === STORE.activeId);
    const photo = item?.gallery?.[Number(el.dataset.idx)];
    const frame = el.closest('.pp-detail-art');
    const button = frame?.querySelector('.pp-detail-portrait-button');
    if (!photo || !button) return;
    button.dataset.idx = el.dataset.idx;
    const image = button.querySelector('img');
    if (image) {
      image.style.cssText = photo.isPortrait ? _portraitStyle(item) : 'width:100%;height:100%;object-fit:contain';
      image.src = photo.url;
      image.alt = `Illustration ${Number(el.dataset.idx) + 1} de ${item.nom}`;
    }
    frame.querySelectorAll('[aria-pressed]').forEach(node => node.setAttribute('aria-pressed', String(node === el)));
  },
  mapCompanions: el => {
    STORE.viewMode = 'relations';
    STORE.relMode = 'characters';
    STORE.relSource = 'shared';
    STORE.relLayout = 'pairs';
    STORE.relDuo = null;
    STORE.relDetail = false;
    STORE.relSelectedId = el.dataset.id;
    STORE.relMin = 1;
    STORE.relQuery = '';
    STORE.relTableId = null;
    _syncPlayersRoute();
    _refreshView();
  },
  openFiche:     (el) => _selectRosterItem(el.dataset.id),
  selectItem:    (el) => _selectRosterItem(el.dataset.id, { keepSection: Boolean(el.closest('.pp-register-rail')) }),
  selectSibling: (el) => _selectRosterItem(el.dataset.id),
  openRegister:  (el) => _selectRosterItem(el.dataset.id),
  relationLayout: el => {
    const layout = el.dataset.layout === 'map' ? 'map' : 'pairs';
    if (layout === STORE.relLayout) return;
    STORE.relLayout = layout;
    STORE.relDetail = false;
    STORE.relTableId = null;
    STORE.relQuery = '';
    STORE.relShowNever = false;
    _refreshRelationView();
  },
  duoRead: _duoRead,
  duoBack: _duoBack,
  duoFocus: el => {
    const id = el.dataset.id;
    STORE.relSelectedId = STORE.relSelectedId === id ? '' : id;
    STORE.relQuery = '';
    STORE.relMin = 1;
    STORE.relDetail = false;
    _refreshRelationView();
    _pairScroll(0);
  },
  duoMap: () => {
    if (!STORE.relDuo) return;
    STORE.relLayout = 'map';
    STORE.relDetail = false;
    STORE.relSelectedId = '';
    STORE.relQuery = '';
    STORE.relTableId = null;
    _relationViewports.delete(STORE.relMode);
    _refreshRelationView();
    _locateDuo(STORE.relDuo);
  },
  duoReset: () => {
    STORE.relSelectedId = '';
    STORE.relQuery = '';
    STORE.relMin = 1;
    STORE.relDetail = false;
    _refreshRelationView();
  },
  duoSort: el => {
    STORE.relSort = el.value === 'name' ? 'name' : 'count';
    _refreshDuoList();
  },
  duoMin: el => {
    STORE.relMin = Math.max(1, Number(el.value) || 1);
    _refreshDuoList();
  },
  relationMode: (el) => {
    const mode = el.dataset.mode === 'players' ? 'players' : 'characters';
    if (mode === STORE.relMode) return;
    STORE.relMode = mode;
    STORE.relDetail = false;
    STORE.relDuo = null;
    STORE.relMin = 1;
    _relationViewports.delete(mode);
    STORE.relSelectedId = '';
    STORE.relTableId = null;
    STORE.relQuery = '';
    STORE.relShowNever = false;
    _refreshRelationView();
  },
  relationSource: (el) => {
    const source = el.dataset.source === 'declared' ? 'declared' : 'shared';
    if (source === STORE.relSource) return;
    STORE.relSource = source;
    STORE.relDetail = false;
    STORE.relDuo = null;
    if (source === 'declared') STORE.relMode = 'characters'; // liens déclarés = niveau personnage
    STORE.relMin = 1;
    _relationViewports.delete(STORE.relMode);
    STORE.relSelectedId = '';
    STORE.relTableId = null;
    STORE.relQuery = '';
    STORE.relShowNever = false;
    _refreshRelationView();
  },
  relationDetails: el => {
    const open = el.getAttribute('aria-expanded') !== 'true';
    el.setAttribute('aria-expanded', String(open));
    el.querySelector('span').textContent = open ? 'Carte' : 'Détails';
  },
  relationSelect: (el) => {
    if (el.closest('.pp-relations-stage') && Date.now() < _relationPanSuppressUntil) return;
    const id = el.dataset.id || '';
    _clearRelationQuery();
    STORE.relSelectedId = STORE.relSelectedId === id ? '' : id;
    STORE.relTableId = null;
    STORE.relShowNever = false;
    _refreshRelationGraph();
    if (STORE.relSelectedId && !el.closest('.pp-relations-stage')) _focusRelationNode(id);
  },
  relationClear: () => {
    if (Date.now() < _relationPanSuppressUntil) return;
    if (!_relationRuntimeGraph?.focusDuo && !STORE.relSelectedId && STORE.relTableId === null && !STORE.relQuery) return;
    _clearRelationQuery();
    STORE.relSelectedId = '';
    STORE.relTableId = null;
    STORE.relShowNever = false;
    _refreshRelationGraph();
  },
  duoFromMap: el => {
    if (Date.now() < _relationPanSuppressUntil) return;
    STORE.relDuo = { a:el.dataset.a, b:el.dataset.b };
    STORE.relLayout = 'pairs';
    STORE.relDetail = true;
    STORE.relQuery = '';
    STORE.relSelectedId = '';
    STORE.relTableId = null;
    _refreshRelationView();
  },
  relationZoom: (el) => _zoomRelation(Number(el.dataset.factor) || 1),
  relationResetView: () => {
    _relationViewports.delete(STORE.relMode);
    _applyRelationViewport();
  },
  relationTable: (el) => {
    const id = Number(el.dataset.table);
    STORE.relSelectedId = '';
    STORE.relTableId = STORE.relTableId === id ? null : id;
    STORE.relShowNever = false;
    _refreshRelationGraph();
  },
  relationPair: el => {
    const graph = _relationRuntimeGraph;
    const a = graph?.nodeById.get(el.dataset.a);
    const b = graph?.nodeById.get(el.dataset.b);
    if (!a || !b || graph.declared) return;
    const prev = el.parentElement.querySelector('[aria-expanded="true"]');
    if (prev) {
      prev.setAttribute('aria-expanded', 'false');
      prev.nextElementSibling?.closest('.pp-rel-history')?.remove();
    }
    if (prev === el) return;
    el.setAttribute('aria-expanded', 'true');
    el.insertAdjacentHTML('afterend', _pairHistory(a, b));
    el.scrollIntoView({ block:'nearest' });
  },
  relationAllPairs: el => {
    const side = el.closest('.pp-relations-side');
    const top = side.scrollTop;
    const expand = STORE.pairLimit !== Infinity;
    STORE.pairLimit = expand ? Infinity : 6;
    side.innerHTML = _renderRelationSide(_relationRuntimeGraph);
    side.scrollTop = top;
    const next = side.querySelector(expand ? '.pp-rel-duos button:nth-child(7)' : '[data-pp-action="relationAllPairs"]');
    next?.focus({ preventScroll:true });
    next?.scrollIntoView({ block:'nearest' });
  },
  relationNever: () => {
    STORE.relShowNever = !STORE.relShowNever;
    const side = document.querySelector('.pp-relations-side');
    if (side && _relationRuntimeGraph) side.innerHTML = _renderRelationSide(_relationRuntimeGraph);
  },
  relationOpen: () => {
    const node = _relationRuntimeGraph?.nodeById.get(STORE.relSelectedId);
    if (node?.item) _selectRosterItem(node.item.id, { section: 'companions' });
  },
  relationSearch: (el) => {
    STORE.relQuery = el.value;
    if (STORE.relLayout === 'pairs') return _refreshDuoList();
    STORE.relSelectedId = '';
    STORE.relTableId = null;
    STORE.relShowNever = false;
    _refreshRelationGraph({ syncRoute: false });
    _syncPlayersRoute({ replace: true });
  },
  relationUnfilter: () => {
    STORE.relMin = 1;
    const min = document.querySelector('[data-pp-action="relationMin"]');
    if (min) {
      min.value = '1';
      min.nextElementSibling.textContent = plural(1,'aventure');
    }
    document.querySelector('[data-pp-action="relationMutual"]')?.setAttribute('aria-pressed','false');
    _refreshRelationGraph({ syncRoute:false });
    document.querySelector('.pp-relations-side :is(.pp-rel-partners, .pp-rel-duos) button')?.focus({ preventScroll:true });
  },
  relationMutual: el => {
    STORE.relMin = STORE.relMin === 2 ? 1 : 2;
    el.setAttribute('aria-pressed', String(STORE.relMin === 2));
    if (STORE.relLayout === 'pairs') return _refreshDuoList();
    _refreshRelationGraph({ syncRoute: false });
  },
  relationMin: (el) => {
    STORE.relMin = Math.max(1, Math.min(Number(el.max), Number(el.value) || 1));
    const output = el.nextElementSibling;
    if (output) output.textContent = `${plural(STORE.relMin, 'aventure')}`;
    _refreshRelationGraph({ syncRoute: false });
  },
  mobileBack:    () => { STORE.mobileDetail = false; _syncPlayersRoute(); _refreshView(); },
  selectParty: el => {
    STORE.partyId = el.value;
    _syncPlayersRoute();
    _refreshView({ resetGallery: true });
    document.querySelector('.pp-party summary')?.focus({ preventScroll: true });
  },
  search: el => _filterRoster(el.value),
  clearSearch: _clearRosterSearch,
  setViewMode:   (el) => {
    STORE.viewMode = el.dataset.mode || 'gallery';
    if (STORE.viewMode === 'register') STORE.detailSection = 'presentation';
    STORE.mobileDetail = false;
    _syncPlayersRoute();
    _refreshView();
  },
  togglePlayerGroup: (el) => {
    const key = el.dataset.group;
    if (!key || STORE.filterSearch.trim()) return;
    STORE.collapsedGroups[key] = !STORE.collapsedGroups[key];
    _saveViewState();
    const list = document.getElementById('pp-register-list');
    const scroll = list.scrollTop;
    list.innerHTML = _registerRows(_applyFilters(STORE.items));
    list.scrollTop = scroll;
  },
  jumpDetailSection: (el) => _scrollDetailSection(el.dataset.section),
  stepItem:      (el) => _stepRoster(Number(el.dataset.step) || 0),
  openCharacter: (el) => openCharacterSheetFromShowcase(el.dataset.charId),
  openChronicleAchievement: async el => {
    const id = el.dataset.id;
    if (!STORE.achievements?.some(a => a.id === id)) return;
    await navigate('achievements');
    if (STATE.currentPage !== 'achievements') return;
    const { openAchievementLightbox } = await import('./achievements.js');
    await openAchievementLightbox(id);
  },
  openChroniqueMission: async (el) => {
    const id = el.dataset.id;
    if (!id) return;
    try {
      await navigate('story');
      if (STATE.currentPage !== 'story') return;
      const { openStoryDetail } = await import('./story.js');
      await openStoryDetail(id);
    } catch (err) {
      console.warn('[players] ouverture mission chronique impossible', err);
      showNotif('Impossible d’ouvrir cette mission dans la Trame.', 'error');
    }
  },
  resetFilters:  ()   => {
    STORE.filterSearch = '';
    STORE.partyId = '';
    _syncPlayersRoute();
    _refreshView();
  },
  toggleVisible: (el) => _toggleVisible(el.dataset.id),
  lightbox:      (el) => _openLightbox(el.dataset.presId, parseInt(el.dataset.idx, 10) || 0),
  editPres:      (el) => _editPlayerPresent(el.dataset.id),
  editItem:      (el) => _editPlayerItem(el.dataset.id),
  newPlayer:     ()   => openPlayerPresentModal(),
});

// Se servir du résultat de l’écriture sans recharger les cinq collections de la page.
// L’entrée synthétique c:<id> devient une vraie présentation (et inversement).
function _applyPresentationChange(saved, removedId = '') {
  if (STATE.currentPage !== 'players') return;
  const id = removedId || saved.id;
  const previous = STORE.items.find(item => item.presentationId === id);
  const oldId = previous?.id || 'c:' + saved?.charId;
  const nextId = saved?.id || (previous?.charId ? 'c:' + previous.charId : '');
  STORE.presentations = STORE.presentations.filter(p => p.id !== id);
  if (saved) STORE.presentations.push(saved);
  if (oldId !== nextId && nextId) {
    const order = _getLocalOrdre();
    if (order?.includes(oldId)) _setLocalOrdre(order.map(key => key === oldId ? nextId : key));
    if (STORE.activeId === oldId) {
      STORE.activeId = nextId;
      const detail = document.querySelector('.pp-register-detail');
      if (detail?.dataset.character === oldId) detail.dataset.character = nextId;
    }
  }
  STORE.items = _buildDataset(STORE.presentations, STORE.characters);
  _refreshView();
  _syncPlayersRoute({ replace: true });
}

async function _toggleVisible(id) {
  const item = STORE.items.find(i => i.id === id);
  if (!item || !_canManageItem(item)) return;
  const visible = item.visible === false;
  try {
    if (!item.presentationId) {
      if (!item.charId) return;
      const data = { charId: item.charId, visible, ordre: item.ordre ?? 999, content: '', imageUrl: '' };
      const created = await addToCol('players', data);
      if (STORE.items.includes(item)) _applyPresentationChange({ ...data, id: created });
    } else {
      await updateInCol('players', item.presentationId, { visible });
      const pres = STORE.presentations.find(p => p.id === item.presentationId);
      if (pres && STORE.items.includes(item)) _applyPresentationChange({ ...pres, visible });
    }
  } catch (error) {
    console.warn('[players] visibilité', error);
    showNotif('Erreur lors du changement de visibilité.', 'error');
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// SORTABLE (admin : drag pour réordonner)
// ══════════════════════════════════════════════════════════════════════════════
let _ppSortable = null;
let _ppGallerySortable = null;
async function _persistRosterOrder(container) {
  const movedIds = [...container.querySelectorAll('[data-pp-id]')].map(el => el.dataset.ppId).filter(Boolean);
  if (!movedIds.length) return;

  // Quand la galerie est filtrée, seules les positions occupées par le
  // sous-ensemble visible sont remplacées. Les personnages masqués par le
  // filtre gardent ainsi leur place relative.
  const ordered = [...STORE.items];
  const movedSet = new Set(movedIds);
  const slots = ordered.map((item, index) => movedSet.has(item.id) ? index : -1).filter(index => index >= 0);
  const byId = new Map(STORE.items.map(item => [item.id, item]));
  slots.forEach((slot, index) => { ordered[slot] = byId.get(movedIds[index]); });

  const writes = [];
  ordered.forEach((item, index) => {
    if (!item) return;
    const ordre = index + 1;
    if (Number(item.ordre) !== ordre && item.presentationId) {
      writes.push(updateInCol('players', item.presentationId, { ordre }));
    }
    item.ordre = ordre;
  });
  STORE.items = ordered;
  _setLocalOrdre(ordered.map(item => item.id));
  await Promise.all(writes);
  if (STORE.items === ordered && writes.length) {
    const ranks = new Map(ordered.map(item => [item.presentationId, item.ordre]));
    STORE.presentations = STORE.presentations.map(p => ranks.has(p.id) ? { ...p, ordre:ranks.get(p.id) } : p);
  }
}

function _initSortable() {
  _ppSortable?.destroy();
  _ppSortable = null;
  if (!STATE.isAdmin || STORE.viewMode !== 'gallery') return;
  const list = document.getElementById('pp-gallery-grid');
  if (!list) return;
  _ppSortable = makeSortable(list, {
    prefix: 'pp',
    draggable: '.pp-gallery-card',
    handle: '.pp-gallery-drag',
    filter: 'a, input, select, textarea, .btn, .btn-icon',
    delay: 80,
    swapThreshold: .62,
    fallbackTolerance: 4,
    onStart: () => { _ppReordering = true; },
    onEnd: async () => {
      const visit = STORE.visit;
      try {
        await _persistRosterOrder(list);
      } catch (error) {
        console.warn('[players] réorganisation impossible', error);
        showNotif('Impossible d’enregistrer ce nouvel ordre.', 'error');
      } finally {
        if (visit === STORE.visit) {
          _ppReordering = false;
          _afterRosterOrder?.();
          _afterRosterOrder = null;
        }
      }
    },
  });
}

// ══════════════════════════════════════════════════════════════════════════════
// MODAL ADMIN — création / édition (upload + crop illustration)
// ══════════════════════════════════════════════════════════════════════════════
const _PP_VIS_ENTRIES = PRESENTATION_GROUPS.flatMap(group => group.items);

function _ppModalChar() {
  const id = document.getElementById('pp-char-id')?.value ?? _ppEditingPlayer?.charId ?? '';
  if (_ppOrigin) return id === _ppOrigin.char.id ? _ppOrigin.char : null;
  return STORE.characters.find(char => char.id === id) || null;
}

function _ppBioIsLocked(char) {
  return !STATE.isAdmin && char?.bioLocked === true;
}

async function _ppLoadBiography(host, retry = false) {
  const char = _ppModalChar();
  const status = char?.id ? ensureCharacterPage(char.id, retry) : 'ready';
  if (status !== 'ready') {
    host.dataset.waitingFor = char.id;
    host.innerHTML = _biographyMessage(status);
    return;
  }
  delete host.dataset.waitingFor;
  host.innerHTML = _ppBiographyEditorHtml(char, _ppEditingPlayer);
  await _ppBindBiographyEditor(host);
  if (host.isConnected) _ppRenderModalPreview();
}

function _ppBiographyEditorHtml(char, presentation) {
  const html = characterBiographyHtml(char, presentation);
  if (_ppBioIsLocked(char)) {
    return `<p class="pp-mn-hint">Le MJ a verrouillé la modification de la biographie.</p>
      ${richTextContentHtml({ html, className: 'pp-rich-content' })}`;
  }
  return quillEditorHtml({ id: 'pp-content', html, minHeight: 210, placeholder: 'Décris ton personnage…' });
}

function _ppBindBiographyEditor(host) {
  return bindQuillEditors(host, { onUserEdit: () => {
    _ppBioDirty = true;
    _ppMarkModalDirty();
    _ppRenderModalPreview();
  } });
}

function _ppModalFlag(key) {
  const entry = _PP_VIS_ENTRIES.find(item => item.key === key);
  return document.getElementById(entry?.id)?.checked ?? entry?.def ?? true;
}

function _ppModalCropParams() {
  return _ppCardCropper?.getCropParams?.() || _ppCardCropParams || null;
}

function _ppModalName(char) {
  return char?.nom || document.getElementById('pp-unlinked-name')?.value.trim() || _ppEditingPlayer?.nom || 'Nouvelle présentation';
}

function _ppModalPreviewItem(char) {
  const nom = _ppModalName(char);
  return {
    nom,
    initials: _initials(nom),
    imageUrl: _ppModalImageUrl,
    portraitUrl: _ppModalImageUrl || (char && characterPortraitSrc(char)) || '',
    cardCrop: _ppModalCropParams(),
  };
}

function _ppMarkModalDirty() {
  if (_ppModalDirty) return;
  _ppModalDirty = true;
  _ppRenderModalFooter();
}

function _ppRenderModalFooter() {
  const footer = document.getElementById('pp-mn-footer');
  if (!footer) return;
  if (_ppModalConfirm === 'delete') {
    footer.innerHTML = `<div class="pp-mn-confirm">Supprimer la présentation ? <button type="button" class="is-danger" data-pp-action="confirmPresentationDelete" data-id="${_esc(_ppEditingPlayer?.id || '')}">Supprimer</button><button type="button" data-pp-action="cancelPresentationConfirm">Annuler</button></div>`;
    return;
  }
  if (_ppModalConfirm === 'close') {
    footer.innerHTML = `<div class="pp-mn-confirm">Fermer sans enregistrer ? <button type="button" class="is-danger" data-pp-action="discardPresentationChanges">Fermer</button><button type="button" data-pp-action="cancelPresentationConfirm">Continuer les modifications</button></div>`;
    return;
  }
  footer.innerHTML = `${STATE.isAdmin && _ppEditingPlayer?.id && !_ppOrigin ? `<button type="button" class="pp-mn-foot-btn is-delete" data-pp-action="askPresentationDelete">${_ppIcon('trash')} Supprimer</button>` : '<span></span>'}<span class="pp-mn-foot-space"></span><span class="pp-mn-dirty ${_ppModalDirty ? 'is-dirty' : ''}">${_ppModalDirty ? 'Modifications en attente' : ''}</span><button type="button" class="pp-mn-foot-btn" data-pp-action="cancelPresentation">Annuler</button><button type="button" class="pp-mn-foot-btn is-primary" data-pp-action="save" data-id="${_esc(_ppEditingPlayer?.id || '')}">Enregistrer <kbd>Ctrl S</kbd></button>`;
}

function _ppUpdateModalHeader() {
  const char = _ppModalChar();
  const name = _ppModalName(char);
  const player = char?.ownerPseudo || _ppEditingPlayer?.joueur || 'Sans joueur';
  const title = document.getElementById('pp-mn-title');
  const overline = document.getElementById('pp-mn-overline');
  if (title) title.textContent = name;
  if (overline) overline.textContent = `Présentation · ${player}`;
  const sheet = document.getElementById('pp-mn-open-sheet');
  if (sheet) sheet.disabled = !char?.id;
}

function _ppRenderModalPreview() {
  const root = document.getElementById('pp-mn-preview-body');
  if (!root) return;
  const char = _ppModalChar();
  const item = _ppModalPreviewItem(char);
  const level = Number(char?.niveau) || 1;
  const tags = Array.isArray(char?.tags) ? char.tags : [];
  const identity = presentationIdentity(char?.identity);
  const stats = char ? STAT_META.map(({ key, color }) => ({
    label:statShort(key).toUpperCase(), value:_getStat(char, key), color,
  })) : [];
  const equipment = char ? getEquipmentSlots().map(slot => {
    const equipped = char.equipement?.[slot.id];
    return equipped?.nom ? { slot: slot.label, name: equipped.nom } : null;
  }).filter(Boolean) : [];
  const bio = document.querySelector('#pp-bio-editor .ql-editor')
    ? getQuillHtml('pp-content')
    : document.querySelector('#pp-bio-editor[data-waiting-for]') ? '' : characterBiographyHtml(char, _ppEditingPlayer);
  const story = _ppModalFlag('afficherBio') && bio?.trim()
    ? richTextContentHtml({ html: bio, className: 'pp-rich-content' }) : '';
  const card = `<div class="pp-mn-pv-card ${_ppModalVisible ? '' : 'is-hidden'}"><div class="pp-mn-pv-image">${_portrait(item, 'pp-gallery-portrait')}${char && _ppModalFlag('afficherNiveau') ? `<em data-v="afficherNiveau">Niv. ${level}</em>` : ''}${_ppModalVisible ? '' : `<span>${_ppIcon('lock')} Masqué</span>`}</div><div class="pp-mn-pv-copy"><b>${_esc(item.nom)}</b><small>${_esc([char?.classe, char?.race].filter(Boolean).join(' · '))}</small><i>${_esc(char?.ownerPseudo || 'Sans joueur')}</i></div></div>`;
  const vitals = [
    _ppModalFlag('afficherPV') ? `<span data-v="afficherPV"><i>PV</i><b>${char?.pvActuel ?? calcPVMax(char || {})}/${calcPVMax(char || {})}</b></span>` : '',
    _ppModalFlag('afficherPM') ? `<span data-v="afficherPM"><i>PM</i><b>${char?.pmActuel ?? calcPMMax(char || {})}/${calcPMMax(char || {})}</b></span>` : '',
    _ppModalFlag('afficherCA') ? `<span data-v="afficherCA"><i>CA</i><b>${calcCA(char || {})}</b></span>` : '',
    _ppModalFlag('afficherOr') ? `<span data-v="afficherOr"><i>OR</i><b>${calcOr(char || {})}</b></span>` : '',
  ].filter(Boolean);
  const fiche = `<div class="pp-mn-pv-sheet"><header>${_portrait(item, 'pp-mn-pv-portrait')}<div><h4>${_esc(item.nom)}</h4><p>${_esc([char?.classe, char?.race].filter(Boolean).join(' · '))}${char && _ppModalFlag('afficherNiveau') ? ` · <b data-v="afficherNiveau">Niv. ${level}</b>` : ''}</p>${_ppModalFlag('afficherTags') && tags.length ? `<div class="pp-mn-pv-tags" data-v="afficherTags">${tags.map(tag => `<span>${_esc(tag)}</span>`).join('')}</div>` : ''}${_ppModalFlag('afficherCitation') && char?.quote ? `<q data-v="afficherCitation">${_esc(char.quote)}</q>` : ''}</div></header>${char && vitals.length ? `<div class="pp-mn-pv-vitals">${vitals.join('')}<small>${_ppIcon('lock')} MJ</small></div>` : ''}${_ppModalFlag('afficherBio') ? `<div class="pp-mn-pv-bio" data-v="afficherBio">${story || '<i>Pas encore de présentation.</i>'}</div>` : ''}${_ppModalFlag('afficherIdentite') && identity.length ? `<dl data-v="afficherIdentite">${identity.map(row => `<dt>${_esc(row.k)}</dt><dd>${_esc(row.v)}</dd>`).join('')}</dl>` : ''}${_ppModalFlag('afficherStats') && stats.length ? `<div class="pp-mn-pv-stats" data-v="afficherStats">${stats.map(stat => `<span style="--pp-stat:${stat.color}"><i>${_esc(stat.label)}</i><b>${stat.value}</b><em>${modStr(getModFromScore(stat.value))}</em></span>`).join('')}</div>` : ''}${_ppModalFlag('afficherEquip') && equipment.length ? `<ul data-v="afficherEquip">${equipment.map(row => `<li><span>${_esc(row.slot)}</span><b>${_esc(row.name)}</b></li>`).join('')}</ul>` : ''}</div>`;
  root.innerHTML = _ppModalPreview === 'card' ? card : fiche;
  document.querySelectorAll('[data-pp-preview]').forEach(button => button.classList.toggle('is-active', button.dataset.ppPreview === _ppModalPreview));
  const note = document.getElementById('pp-mn-preview-note');
  if (note) note.textContent = _ppModalVisible ? 'Visible par tous les joueurs dans la Galerie.' : 'Masquée : seuls toi et le MJ la voyez.';
}

const _presentationSections = [
  ['images', 'Illustrations', 'image'],
  ['story', 'Récit', 'book'],
  ['sharing', 'Visibilité', 'eye'],
  ['preview', 'Aperçu', 'cards'],
];

function _ppSelectPanel(panel, shell = document.querySelector('.pp-mn-shell')) {
  if (!shell || !_presentationSections.some(([name]) => name === panel)) return;
  shell.dataset.panel = panel;
  shell.querySelectorAll('[data-pp-panel]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.ppPanel === panel));
  });
  shell.querySelectorAll('[data-editor]').forEach(block => { block.hidden = block.dataset.editor !== panel; });
  shell.querySelector('.pp-mn-editor').scrollTop = 0;
  if (panel !== 'preview') _ppModalPreview = panel === 'images' ? 'card' : 'sheet';
  _ppRenderModalPreview();
}

// Depuis Profil, la fiche déjà chargée est la seule cible possible. Ce chemin
// ne dépend pas du registre de la dernière aventure consultée.
export function editProfilePresentation(char, pres, onSave, panel = 'images') {
  if (!_canManageCharacter(char) || (pres?.charId && pres.charId !== char.id)) return;
  return openPlayerPresentModal({ ...pres, charId: char.id }, { char, onSave, panel });
}

async function openPlayerPresentModal(player = null, origin = null) {
  const characters = origin ? [origin.char] : STORE.characters.length ? STORE.characters : await loadCollection('characters');
  _ppOrigin = origin;
  const selectableCharacters = STATE.isAdmin ? characters : characters.filter(_canManageCharacter);
  const curCharId = player?.charId || '';
  const occupied = new Set(origin ? [] : STORE.presentations
    .filter(p => p.id !== player?.id && p.charId).map(p => p.charId));
  const options = selectableCharacters.slice().sort((a, b) =>
    Number(occupied.has(a.id)) - Number(occupied.has(b.id)) || (a.nom || '').localeCompare(b.nom || '', 'fr'));
  const modifiedFlags = new Set();
  _ppEditingPlayer = player;
  _ppModalImageUrl = player?.imageUrl || '';
  _ppCardCropParams = player?.cardCrop || null;
  _ppModalVisible = player?.visible !== false;
  _ppModalPreview = 'card';
  _ppModalDirty = false;
  _ppBioDirty = false;
  _ppBioCharId = curCharId;
  _ppModalConfirm = '';
  _ppGallery = presentationGallerySlots(player);

  const linkedChar = characters.find(char => char.id === curCharId) || null;
  const title = linkedChar?.nom || player?.nom || 'Nouvelle présentation';
  const owner = linkedChar?.ownerPseudo || player?.joueur || 'Sans joueur';
  const visibilityHtml = PRESENTATION_GROUPS.map(group => `<div class="pp-mn-vis-group">
    <h4>${_esc(group.label)}${group.note ? `<small>${_ppIcon('lock')} ${_esc(group.note)}</small>` : ''}</h4>
    <div class="pp-mn-vis-list">${group.items.map(item => {
      const checked = presentationFlag(linkedChar, player, item.key, item.def);
      return `<button type="button" class="pp-mn-vis-pill ${checked ? 'is-on' : ''}" data-vis-key="${item.key}" data-vis-input="${item.id}" aria-pressed="${checked}">
        <span class="pp-mn-vis-icons" aria-hidden="true">${_ppIcon('eye', 'pp-icon is-visible')}${_ppIcon('eyeOff', 'pp-icon is-hidden')}</span><span>${_esc(item.label)}</span>
      </button><input class="pp-mn-vis-input" type="checkbox" id="${item.id}" ${checked ? 'checked' : ''} tabindex="-1" aria-hidden="true">`;
    }).join('')}</div>
  </div>`).join('');

  openModal('', `<div class="pp-mn-shell">
    <header class="pp-mn-header">
      <div class="pp-mn-heading"><small id="pp-mn-overline">Présentation · ${_esc(owner)}</small><h2 id="pp-mn-title">${_esc(title)}</h2></div>
      <div class="pp-mn-publish" aria-label="Publication">
        <button type="button" class="${_ppModalVisible ? 'is-on' : ''}" data-pp-action="setPresentationVisibility" data-visible="true" aria-pressed="${_ppModalVisible}">${_ppIcon('eye')} Publiée</button>
        <button type="button" class="${!_ppModalVisible ? 'is-on is-off' : ''}" data-pp-action="setPresentationVisibility" data-visible="false" aria-pressed="${!_ppModalVisible}">${_ppIcon('eyeOff')} Masquée</button>
      </div>
      <button type="button" class="pp-mn-close" data-pp-action="cancelPresentation" aria-label="Fermer">${_ppIcon('x')}</button>
    </header>

    <div class="pp-mn-layout">
      <nav class="pp-mn-tabs" aria-label="Modifier la présentation">
        ${_presentationSections.map(([name, label, icon]) => `<button type="button" data-pp-action="presentationPanel" data-pp-panel="${name}" aria-pressed="${name === 'images'}">${_ppIcon(icon)}${label}</button>`).join('')}
      </nav>
      <main class="pp-mn-editor">
        <section class="pp-mn-binding" ${origin || !STATE.isAdmin ? 'hidden' : ''}>
          <div class="pp-mn-block-head"><h3>Personnage</h3></div>
          <div class="pp-mn-link-row">
            <label class="pp-mn-select">${_ppIcon('link')}<select id="pp-char-id" aria-label="Personnage lié" ${STATE.isAdmin ? '' : 'disabled'}>
              <option value="">Sans fiche de jeu</option>
              ${options.map(char => `<option value="${_esc(char.id)}" ${char.id === curCharId ? 'selected' : ''} ${occupied.has(char.id) ? 'disabled' : ''}>${_esc(char.nom || '?')}${char.classe ? ` — ${_esc(char.classe)}` : ''}${char.ownerPseudo ? ` (${_esc(char.ownerPseudo)})` : ''}${occupied.has(char.id) ? ' · Présentation existante' : ''}</option>`).join('')}
            </select></label>
            <button type="button" id="pp-mn-open-sheet" class="pp-mn-mini-link" data-pp-action="openPresentationCharacter" ${linkedChar ? '' : 'disabled'}>${_ppIcon('external')} Fiche de jeu</button>
          </div>
          <label class="pp-mn-name" ${linkedChar ? 'hidden' : ''}>
            Nom <input id="pp-unlinked-name" value="${_esc(player?.nom || '')}" maxlength="100" placeholder="Nom du personnage" autocomplete="off">
          </label>
        </section>

        <section class="pp-mn-block" data-editor="images">
          <div class="pp-mn-block-head"><h3>Illustrations <em id="pp-mn-image-count">${_ppGallery.length}/${PP_GALLERY_MAX}</em></h3><span class="pp-mn-hint">${STATE.isAdmin ? 'Glisse pour réordonner. L’étoile choisit le portrait.' : 'Glisse pour réordonner. Le MJ choisit le portrait.'}</span></div>
          <div id="pp-gallery-list" class="pp-mn-images" tabindex="-1"></div>
          <form id="pp-gallery-add" class="pp-mn-image-form" hidden>
            <label for="pp-gallery-url">Ajouter une image par lien</label>
            <div class="pp-mn-image-form-row">
              <span class="pp-mn-image-field">${_ppIcon('link')}<input id="pp-gallery-url" type="text" inputmode="url" autocomplete="off" spellcheck="false" placeholder="https://…/image.png" aria-describedby="pp-gallery-hint pp-gallery-status"></span>
              <button type="submit" class="pp-mn-ghost pp-mn-image-submit">Ajouter</button>
              <button type="button" class="pp-mn-close" data-pp-gallery-cancel aria-label="Fermer l’ajout d’image" title="Fermer">${_ppIcon('x')}</button>
            </div>
            <p id="pp-gallery-hint" class="pp-mn-hint">Lien direct vers l’image ou lien vers un fichier sur GitHub.</p>
            ${CLOUDINARY_ENABLED ? `<button type="button" id="pp-gallery-upload" class="pp-mn-ghost">${_ppIcon('upload')} Importer un fichier</button>` : ''}
          </form>
          <div id="pp-gallery-status" class="pp-mn-status" aria-live="polite"></div>
          <div id="pp-card-crop-host"></div>
        </section>

        <section class="pp-mn-block" data-editor="story" hidden>
          <div class="pp-mn-block-head"><h3>Biographie</h3><span class="pp-mn-hint">Même récit dans le Profil et le registre.</span></div>
          <div id="pp-bio-editor"></div>
        </section>

        <section class="pp-mn-block" data-editor="sharing" hidden>
          <div class="pp-mn-block-head"><h3>Informations partagées</h3></div>
          ${visibilityHtml}
        </section>
      </main>

      <aside class="pp-mn-preview">
        <div class="pp-mn-preview-head"><span>Aperçu</span><div class="pp-mn-segment"><button type="button" class="${_ppModalPreview === 'card' ? 'is-active' : ''}" data-pp-action="setPresentationPreview" data-pp-preview="card">Carte</button><button type="button" class="${_ppModalPreview === 'sheet' ? 'is-active' : ''}" data-pp-action="setPresentationPreview" data-pp-preview="sheet">Fiche</button></div></div>
        <div id="pp-mn-preview-body" class="pp-mn-preview-body"></div>
        <p id="pp-mn-preview-note" class="pp-mn-preview-note"></p>
      </aside>
    </div>
    <footer id="pp-mn-footer" class="pp-mn-footer"></footer>
  </div>`);

  const shell = document.querySelector('.pp-mn-shell');
  shell.dataset.scope = _viewScope();
  const bioEditor = shell?.querySelector('#pp-bio-editor');
  const ready = _ppLoadBiography(bioEditor);
  _renderGalleryEditor();
  const cleanupGalleryAdd = _bindPlayerGalleryAdd(shell);
  _ppRenderCropEditor();
  _ppRenderModalFooter();
  _ppSelectPanel(origin?.panel || 'images', shell);

  const onChange = async event => {
    if (event.target.id === 'pp-char-id') {
      if (_ppBioDirty || _ppSavingPresentation) {
        event.target.value = _ppBioCharId;
        if (_ppBioDirty && !_ppSavingPresentation) showNotif('Enregistre la biographie avant de changer de personnage.', 'info');
        return;
      }
      _ppBioCharId = event.target.value;
      const char = _ppModalChar();
      shell.querySelector('.pp-mn-name').hidden = !!char;
      for (const { id, key, def } of _PP_VIS_ENTRIES) {
        if (modifiedFlags.has(key)) continue;
        const checked = presentationFlag(char, player, key, def);
        const pill = shell.querySelector('[data-vis-input="' + id + '"]');
        document.getElementById(id).checked = checked;
        pill.classList.toggle('is-on', checked);
        pill.setAttribute('aria-pressed', String(checked));
      }
      _ppUpdateModalHeader();
      _ppMarkModalDirty();
      _ppRenderModalPreview();
      await _ppLoadBiography(bioEditor);
    }
  };
  const onClick = event => {
    const pill = event.target.closest?.('.pp-mn-vis-pill');
    if (!pill || !shell?.contains(pill)) return;
    event.preventDefault();
    event.stopPropagation();
    const input = document.getElementById(pill.dataset.visInput || '');
    if (!input) return;
    modifiedFlags.add(pill.dataset.visKey);
    input.checked = !input.checked;
    pill.classList.toggle('is-on', input.checked);
    pill.setAttribute('aria-pressed', String(input.checked));
    _ppRenderModalPreview();
    _ppMarkModalDirty();
  };
  const onOver = event => {
    const pill = event.target.closest('.pp-mn-vis-pill');
    if (!pill || pill.contains(event.relatedTarget)) return;
    _ppHighlightPreview(pill.dataset.visKey);
  };
  const onOut = event => {
    const pill = event.target.closest('.pp-mn-vis-pill');
    if (!pill || pill.contains(event.relatedTarget)) return;
    document.querySelectorAll('#pp-mn-preview-body .is-highlighted').forEach(node => node.classList.remove('is-highlighted'));
  };
  const onKeydown = event => {
    if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 's') return;
    event.preventDefault();
    _savePlayerPresent(_ppEditingPlayer?.id || '');
  };
  shell?.querySelector('#pp-unlinked-name')?.addEventListener('input', () => {
    _ppUpdateModalHeader();
    _ppRenderModalPreview();
    _ppMarkModalDirty();
  });
  shell?.addEventListener('change', onChange);
  shell?.addEventListener('click', onClick);
  shell?.addEventListener('mouseover', onOver);
  shell?.addEventListener('mouseout', onOut);
  document.addEventListener('keydown', onKeydown);
  const closed = () => _ppCleanupPresentationModal();
  document.addEventListener('app:modal-closed', closed, { once: true });
  _ppModalCleanup = () => {
    cleanupGalleryAdd();
    shell?.removeEventListener('change', onChange);
    shell?.removeEventListener('click', onClick);
    shell?.removeEventListener('mouseover', onOver);
    shell?.removeEventListener('mouseout', onOut);
    document.removeEventListener('keydown', onKeydown);
    document.removeEventListener('app:modal-closed', closed);
  };
  setModalCloseGuard(() => {
    if (_ppSavingPresentation) return true;
    if (!_ppModalDirty) return false;
    _ppModalConfirm = 'close';
    _ppRenderModalFooter();
    return true;
  });
  await ready;
  if (!shell?.isConnected) return;
  const first = player ? shell.querySelector('[aria-pressed=true][data-pp-panel]') : document.getElementById('pp-char-id');
  first?.focus({ preventScroll: true });
}

function _renderGalleryEditor() {
  const list = document.getElementById('pp-gallery-list');
  if (!list) return;
  _ppGallerySortable?.destroy(); _ppGallerySortable = null;
  const form = document.getElementById('pp-gallery-add');
  if (form && _ppGallery.length >= PP_GALLERY_MAX) form.hidden = true;
  list.innerHTML = `${_ppGallery.map((photo, index) => {
    const isPortrait = !!photo?.portrait;
    const src = isPortrait ? _ppModalImageUrl : (photo?.thumb || photo?.url || '');
    return `<article class="pp-mn-thumb ${isPortrait ? 'is-portrait' : ''}" data-gal-idx="${index}">
      <img src="${_esc(src)}" alt="Photo ${index + 1}" loading="lazy">
      <span class="pp-mn-thumb-grip" title="Réordonner">${_ppIcon('grip')}</span>
      ${isPortrait
        ? `<span class="pp-mn-thumb-flag">${_ppIcon('star')} Portrait</span>`
        : STATE.isAdmin ? `<button type="button" class="pp-mn-thumb-star" data-pp-action="setGalleryPortrait" data-idx="${index}" title="Utiliser comme portrait">${_ppIcon('star')}</button>` : ''}
      ${!isPortrait || STATE.isAdmin ? `<button type="button" class="pp-mn-thumb-delete" data-pp-action="removeGalleryPhoto" data-idx="${index}" title="Retirer">${_ppIcon('x')}</button>` : ''}
    </article>`;
  }).join('')}${_ppGallery.length < PP_GALLERY_MAX ? `<button type="button" id="pp-gallery-add-toggle" class="pp-mn-image-add" aria-controls="pp-gallery-add" aria-expanded="${form?.hidden === false}">${_ppIcon('plus')}<b>Ajouter</b><small>Par lien${CLOUDINARY_ENABLED ? ' ou fichier' : ''}</small></button>` : ''}`;
  const count = document.getElementById('pp-mn-image-count');
  if (count) count.textContent = `${_ppGallery.length}/${PP_GALLERY_MAX}`;
  _ppGallerySortable = makeSortable(list, {
    prefix: 'pp',
    draggable: '.pp-mn-thumb',
    handle: '.pp-mn-thumb-grip',
    filter: 'button',
    delay: 70,
    fallbackTolerance: 4,
    onEnd: () => {
      const newOrder = [...list.querySelectorAll('[data-gal-idx]')]
        .map(el => parseInt(el.dataset.galIdx, 10))
        .map(i => _ppGallery[i])
        .filter(Boolean);
      _ppGallery = newOrder;
      _ppMarkModalDirty();
      _renderGalleryEditor();
    },
  });
}

function _ppAddGalleryPhoto(photo) {
  if (!photo?.url || _ppGallery.length >= PP_GALLERY_MAX) return false;
  const firstPhoto = STATE.isAdmin && !_ppModalImageUrl;
  if (firstPhoto) {
    _ppModalImageUrl = photo.url;
    _ppGallery.push({ portrait: true });
    _ppCardCropParams = null;
  } else {
    _ppGallery.push(photo);
  }
  _ppMarkModalDirty();
  _renderGalleryEditor();
  if (firstPhoto) _ppRenderCropEditor();
  _ppRenderModalPreview();
  return true;
}

function _bindPlayerGalleryAdd(shell) {
  const list = shell?.querySelector('#pp-gallery-list');
  const form = shell?.querySelector('#pp-gallery-add');
  if (!list || !form) return () => {};
  const input = form.querySelector('#pp-gallery-url');
  const submit = form.querySelector('[type="submit"]');
  const status = shell.querySelector('#pp-gallery-status');
  const toggle = () => list.querySelector('#pp-gallery-add-toggle');
  let cancelCheck = null;
  let uploading = false;
  let openVersion = 0;
  const setBusy = busy => {
    submit.disabled = busy;
    form.setAttribute('aria-busy', String(busy));
  };
  const feedback = (text = '', error = false) => {
    status.textContent = text;
    status.classList.toggle('is-error', error);
    if (error) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  };
  const close = () => {
    openVersion += 1;
    cancelCheck?.();
    form.reset();
    form.hidden = true;
    toggle()?.setAttribute('aria-expanded', 'false');
    (toggle() || list).focus({ preventScroll: true });
    feedback();
  };
  const add = photo => {
    if (!shell.isConnected || form.hidden || _ppSavingPresentation) return;
    if (!_ppAddGalleryPhoto(photo)) return;
    close();
    feedback('Image ajoutée.');
  };

  list.addEventListener('click', event => {
    const button = event.target.closest('#pp-gallery-add-toggle');
    if (!button) return;
    if (!form.hidden) { close(); return; }
    form.hidden = false;
    button.setAttribute('aria-expanded', 'true');
    feedback();
    input.focus();
  });
  form.querySelector('[data-pp-gallery-cancel]').addEventListener('click', close);
  form.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    close();
  });
  input.addEventListener('input', () => {
    cancelCheck?.();
    feedback();
  });
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (cancelCheck || uploading || _ppSavingPresentation) return;
    const url = presentationImageUrl(input.value);
    if (!url) {
      feedback('Colle un lien direct vers une image (http ou https).', true);
      input.focus();
      return;
    }
    if (url === _ppModalImageUrl || _ppGallery.some(photo => photo.url === url)) {
      feedback('Cette image est déjà dans la galerie.', true);
      return;
    }
    const image = new Image();
    image.referrerPolicy = 'no-referrer';
    const finish = ok => {
      cancelCheck?.();
      if (!shell.isConnected || form.hidden) return;
      if (ok) add({ url, thumb: url, deleteUrl: '' });
      else feedback('Impossible de charger l’image. Vérifie que le lien est public et qu’il pointe vers une image.', true);
    };
    const timeout = setTimeout(() => finish(false), 10000);
    cancelCheck = () => {
      clearTimeout(timeout);
      image.onload = null;
      image.onerror = null;
      image.removeAttribute('src');
      setBusy(false);
      cancelCheck = null;
    };
    image.onload = () => finish(image.naturalWidth > 0);
    image.onerror = () => finish(false);
    feedback('Vérification du lien…');
    setBusy(true);
    image.src = url;
  });

  const upload = form.querySelector('#pp-gallery-upload');
  if (!upload) return () => cancelCheck?.();
  const uploader = bindImageUploadDropZone(upload, {
    onImage: async ({ file }) => {
      if (!file || uploading || cancelCheck || form.hidden || _ppGallery.length >= PP_GALLERY_MAX) return;
      if (!hasCloudinaryConfig()) {
        feedback('Hébergement non configuré. Tu peux ajouter l’image par lien.', true);
        return;
      }
      const version = openVersion;
      uploading = true;
      upload.disabled = true;
      setBusy(true);
      feedback('Import en cours…');
      try {
        const encoded = await uploadJpeg(file, PP_GALLERY_UPLOAD);
        const uploaded = await uploadCloudinary(encoded, { folder: 'gallery', tags: ['gallery'] });
        if (version === openVersion) add({ url: uploaded.url, thumb: uploaded.thumbUrl || '', deleteUrl: '' });
      } catch (error) {
        console.error('[players gallery]', error);
        if (version === openVersion && shell.isConnected && !form.hidden) feedback('Import impossible. Essaie une autre image ou utilise un lien.', true);
      } finally {
        uploading = false;
        upload.disabled = false;
        setBusy(false);
      }
    },
  });
  return () => {
    cancelCheck?.();
    uploader.destroy();
  };
}

function _ppRenderCropEditor({ restore = true } = {}) {
  const host = document.getElementById('pp-card-crop-host');
  if (!host) return;
  _ppCardCropper?.destroy();
  _ppCardCropper = null;
  if (!_ppModalImageUrl) {
    host.innerHTML = '';
    return;
  }
  host.innerHTML = `<div class="pp-mn-crop">
    <div class="pp-mn-crop-main"><div id="pp-card-zone"><img id="pp-card-img" alt="" draggable="false"><span class="pp-mn-crop-grid"></span></div></div>
    <div class="pp-mn-crop-copy"><b>Cadrage du portrait</b><p>Déplace l’image pour ajuster le cadre de la galerie. L’original reste intact.</p><label class="pp-mn-crop-zoom"><span>Zoom</span><input type="range" id="pp-card-zoom" min="0.1" max="4" step="0.01" value="1"><output id="pp-card-zoom-output">100 %</output></label><button type="button" class="pp-mn-ghost" data-pp-action="resetCardCrop">${_ppIcon('reset')} Recentrer</button></div>
  </div>`;
  const syncZoomOutput = () => {
    const ratio = _ppCardCropper?.getZoomRatio?.();
    const output = document.getElementById('pp-card-zoom-output');
    if (output && Number.isFinite(ratio)) output.textContent = `${Math.round(ratio * 100)} %`;
  };
  _ppCardCropper = attachPanZoomCrop({
    idPrefix: 'pp-card',
    dataUrl: _ppModalImageUrl,
    viewW: 180,
    viewH: 240,
    background: '#0b1118',
    constrainCover: true,
    onChange: () => {
      _ppCardCropParams = _ppCardCropper?.getCropParams?.() || _ppCardCropParams;
      syncZoomOutput();
      _ppMarkModalDirty();
      // Déplacer uniquement l’image : garder le texte et le défilement de l’aperçu.
      const photo = document.querySelector('.pp-mn-preview-body :is(.pp-gallery-portrait, .pp-mn-pv-portrait) img');
      if (photo) photo.style.cssText = _portraitStyle({ cardCrop:_ppCardCropParams });
    },
  });
  if (restore && _ppCardCropParams) _ppCardCropper?.setCropParams?.(_ppCardCropParams);
  document.getElementById('pp-card-img')?.addEventListener('load', () => requestAnimationFrame(syncZoomOutput), { once: true });
}

function _ppSetGalleryPortrait(index) {
  if (!STATE.isAdmin) return;
  const photo = _ppGallery[index];
  if (!photo || photo.portrait || !photo.url) return;
  const previousIndex = _ppGallery.findIndex(entry => entry?.portrait);
  if (previousIndex >= 0) {
    _ppGallery[previousIndex] = { url: _ppModalImageUrl, thumb: _ppModalImageUrl, deleteUrl: '' };
  }
  _ppModalImageUrl = photo.url;
  _ppGallery[index] = { portrait: true };
  _ppCardCropParams = null;
  _ppMarkModalDirty();
  _renderGalleryEditor();
  _ppRenderCropEditor({ restore: false });
  _ppRenderModalPreview();
}

function _ppRemoveGalleryPhoto(index) {
  const photo = _ppGallery[index];
  if (!photo) return;
  const wasPortrait = !!photo.portrait;
  if (wasPortrait && !STATE.isAdmin) return;
  _ppGallery.splice(index, 1);
  if (wasPortrait) {
    const replacementIndex = _ppGallery.findIndex(entry => entry?.url);
    if (replacementIndex >= 0) {
      _ppModalImageUrl = _ppGallery[replacementIndex].url;
      _ppGallery[replacementIndex] = { portrait: true };
    } else {
      _ppModalImageUrl = '';
    }
    _ppCardCropParams = null;
  }
  _ppMarkModalDirty();
  _renderGalleryEditor();
  if (wasPortrait) _ppRenderCropEditor({ restore: false });
  _ppRenderModalPreview();
}

function _ppHighlightPreview(key) {
  if (key !== 'afficherNiveau' && _ppModalPreview !== 'sheet') {
    _ppModalPreview = 'sheet';
    _ppRenderModalPreview();
  }
  requestAnimationFrame(() => document.querySelectorAll(`#pp-mn-preview-body [data-v="${key}"]`).forEach(node => node.classList.add('is-highlighted')));
}

function _ppCleanupPresentationModal() {
  // La modale fermée reste dans le DOM : ne pas déclencher une seconde
  // confirmation lors de la navigation après enregistrement ou abandon.
  markQuillSaved('pp-content');
  _ppModalCleanup?.();
  _ppModalCleanup = null;
  _ppOrigin = null;
  _ppGallerySortable?.destroy();
  _ppGallerySortable = null;
  _ppCardCropper?.destroy();
  _ppCardCropper = null;
  clearModalCloseGuard();
}

// ── Modal handlers ────────────────────────────────────────────────────────────
Object.assign(ppHandlers, {
  retryBiography: el => {
    const host = el.closest('#pp-bio-editor');
    if (host) return _ppLoadBiography(host, true);
    const item = STORE.items.find(it => it.id === STORE.activeId);
    if (!item?.afficherBio || !item.charId) return;
    ensureCharacterPage(item.charId, true);
    el.closest('.pp-detail-bio').innerHTML = _presentationNarrative(item);
  },
  presentationPanel: el => _ppSelectPanel(el.dataset.ppPanel),
  save: el => _savePlayerPresent(el.dataset.id || ''),
  cancelPresentation: () => closeModalDirect(),
  cancelPresentationConfirm: () => { _ppModalConfirm = ''; _ppRenderModalFooter(); },
  discardPresentationChanges: () => {
    _ppModalDirty = false;
    clearModalCloseGuard();
    closeModalDirect();
  },
  askPresentationDelete: () => { _ppModalConfirm = 'delete'; _ppRenderModalFooter(); },
  confirmPresentationDelete: el => _deletePlayerPresent(el.dataset.id, { confirmed: true }),
  setPresentationVisibility: el => {
    _ppModalVisible = el.dataset.visible === 'true';
    document.querySelectorAll('[data-pp-action="setPresentationVisibility"]').forEach(button => {
      const active = button.dataset.visible === String(_ppModalVisible);
      button.classList.toggle('is-on', active);
      button.classList.toggle('is-off', active && !_ppModalVisible);
      button.setAttribute('aria-pressed', String(active));
    });
    _ppRenderModalPreview();
    _ppMarkModalDirty();
  },
  setPresentationPreview: el => {
    _ppModalPreview = el.dataset.ppPreview === 'sheet' ? 'sheet' : 'card';
    _ppRenderModalPreview();
  },
  openPresentationCharacter: async () => {
    const charId = document.getElementById('pp-char-id')?.value || '';
    if (!charId) return;
    if (_ppModalDirty) {
      _ppModalConfirm = 'close';
      _ppRenderModalFooter();
      return;
    }
    clearModalCloseGuard();
    closeModalDirect();
    await openCharacterSheetFromShowcase(charId);
  },
  setGalleryPortrait: el => _ppSetGalleryPortrait(parseInt(el.dataset.idx, 10)),
  removeGalleryPhoto: el => _ppRemoveGalleryPhoto(parseInt(el.dataset.idx, 10)),
  resetCardCrop: () => {
    _ppCardCropParams = null;
    _ppRenderCropEditor({ restore: false });
    _ppRenderModalPreview();
    _ppMarkModalDirty();
  },
});

// Deux éditeurs peuvent être ouverts (fiche et registre). N'envoyer que les
// différences : un changement de niveau affiché ne doit ni republier un profil
// masqué entre-temps ni remplacer les images ajoutées par une autre personne.
function _presentationPatch(previous, char, values) {
  if (!previous || (previous.charId || '') !== values.charId) return values;
  const baseline = {
    ...previous, imageUrl: previous.imageUrl || '', cardCrop: previous.cardCrop || null,
    visible: previous.visible !== false, gallery: presentationGallerySlots(previous),
  };
  for (const { key, def } of _PP_VIS_ENTRIES) baseline[key] = presentationFlag(char, previous, key, def);
  return Object.fromEntries(Object.entries(values).filter(([key, value]) => {
    if (key === 'cardCrop' && values.imageUrl !== undefined && values.imageUrl !== baseline.imageUrl) return true;
    if (key === 'gallery' || key === 'cardCrop') return JSON.stringify(value) !== JSON.stringify(baseline[key]);
    return value !== baseline[key];
  }));
}

async function _savePlayerPresent(id = '') {
  if (_ppSavingPresentation) return;
  if (document.querySelector('#pp-gallery-add[aria-busy="true"]:not([hidden])')) {
    showNotif('Attends la fin de l’ajout de l’image avant d’enregistrer.', 'info');
    return;
  }
  const charId = document.getElementById('pp-char-id')?.value || '';
  const origin = _ppOrigin;
  const linkedChar = _ppModalChar();
  if (origin && origin.char.id !== charId) return;
  const editor = document.querySelector('.pp-mn-shell');
  if (!editor || editor.dataset.scope !== _viewScope()) return;
  const nameInput = editor.querySelector('#pp-unlinked-name');
  if (STATE.isAdmin && !linkedChar && !nameInput?.value.trim()) {
    _ppSelectPanel('images', editor);
    nameInput?.focus();
    showNotif('Associe une fiche ou donne un nom à cette présentation.', 'info');
    return;
  }
  if (!origin && charId && STORE.presentations.some(p => p.charId === charId && p.id !== id)) {
    showNotif('Ce personnage possède déjà une présentation. Modifie-la depuis sa carte.', 'info');
    return;
  }
  if (!STATE.isAdmin && !_canManageCharacter(linkedChar)) {
    showNotif('Tu ne peux modifier que la présentation de ton personnage.', 'error');
    return;
  }
  if (_ppBioDirty && (_ppBioIsLocked(linkedChar) || _ppBioCharId !== charId)) {
    showNotif('Cette biographie ne peut pas être modifiée.', 'error');
    return;
  }
  const bioHtml = _ppBioDirty ? getQuillHtml('pp-content') : null;
  const existing = id ? _ppEditingPlayer : null;
  const imageUrl = _ppModalImageUrl;
  const cardCrop = imageUrl ? _ppCardCropParams : null;
  const data = _presentationPatch(existing, linkedChar, {
    charId,
    ...(!linkedChar ? { nom:nameInput.value.trim(), standalone:true } : existing?.standalone ? { standalone:false } : {}),
    ...(!linkedChar && bioHtml !== null ? { bioHtml } : {}),
    // Réservée au MJ : même ajouter une clé vide sur une ancienne présentation
    // serait refusé au joueur. Le tri est enregistré par la galerie uniquement.
    ...(STATE.isAdmin ? { imageUrl } : {}),
    cardCrop,
    ...(!id ? { ordre:999 } : {}),
    visible: _ppModalVisible,
    ...Object.fromEntries(_PP_VIS_ENTRIES.map(({ key }) => [key, _ppModalFlag(key)])),
    gallery: _ppGallery.slice(0, PP_GALLERY_MAX),
  });
  const changed = Object.keys(data).length > 0;
  _ppSavingPresentation = true;
  let savedId = id;
  try {
    if (linkedChar && bioHtml !== null) {
      savedId ||= crypto.randomUUID();
      await saveCharacterProfileBio(charId, bioHtml, {
        presentation: changed ? {
          id: savedId,
          data: id ? data : { ...data, createdAt: new Date().toISOString() },
        } : null,
      });
    } else if (id) {
      if (changed) await updateInCol('players', id, data);
    } else {
      savedId = await addToCol('players', data);
    }
  } catch (error) {
    console.error('[players] sauvegarde de la biographie', error);
    showNotif('La présentation n’a pas pu être enregistrée. Tes modifications sont toujours dans l’éditeur.', 'error');
    return;
  } finally {
    _ppSavingPresentation = false;
  }
  if (!editor.isConnected || editor.dataset.scope !== _viewScope()) return;
  _ppModalDirty = false;
  clearModalCloseGuard();
  closeModalDirect();
  showNotif('Présentation enregistrée.', 'success');
  const latest = getCachedCollection('players')?.find(p => p.id === savedId);
  const saved = { ...(latest || existing), ...data, id: savedId };
  if (origin) return origin.onSave(saved);
  _applyPresentationChange(saved);
}

async function _deletePlayerPresent(id, { confirmed = false } = {}) {
  if (!STATE.isAdmin) return;
  const snapshot = STORE.presentations.find(p => p.id === id);
  if (!await confirmDelete('players', id, 'Supprimer cette présentation ?', {
    snapshot,
    successMessage: 'Présentation supprimée.',
    onRestore: restored => _applyPresentationChange(restored),
    confirmed,
  })) return;
  _ppModalDirty = false;
  clearModalCloseGuard();
  closeModalDirect();
  _applyPresentationChange(null, id);
}

async function _editPlayerPresent(id) {
  const p = STORE.presentations.find(e => e.id === id);
  if (!p) return;
  const char = STORE.characters.find(c => c.id === p.charId);
  if (_canManageCharacter(char)) openPlayerPresentModal(p);
}

async function _editPlayerItem(id) {
  const item = STORE.items.find(entry => entry.id === id);
  if (!item || !_canManageItem(item)) return;
  if (item.presentationId) {
    await _editPlayerPresent(item.presentationId);
    return;
  }
  if (item.charId) openPlayerPresentModal({ charId: item.charId, visible: item.visible });
}

function _openLightbox(presId, startIdx = 0) {
  const item = STORE.items.find(i => i.id === presId);
  if (!item?.gallery?.length) return;
  openImageLightbox({ photos:item.gallery, selected:startIdx, alt:item.nom });
}

function openCharacterSheetFromShowcase(charId) {
  const char = STORE.characters.find(c => c.id === charId);
  if (!char || !_canManageCharacter(char)) return;
  return navigate('characters', { sub: charId + '/apercu' });
}

// ── Override + exports ────────────────────────────────────────────────────────
PAGES.players = renderPlayersPage;

