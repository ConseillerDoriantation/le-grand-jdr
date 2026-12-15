// ══════════════════════════════════════════════════════════════════════════════
// ACHIEVEMENTS.JS — Hauts-Faits
// ✓ Photos et boucles courtes, couverture et cadrage partagés
// ✓ Hauts-faits sans image affichés correctement (emoji + fond)
// ✓ Tri manuel d'une catégorie, ordre persisté dans Firestore
// ✓ Ordre partagé pour tous les utilisateurs
// ══════════════════════════════════════════════════════════════════════════════
import { bindGallerySort, mergeGalleryCategoryOrder, moveGalleryCard, moveGalleryCardWithinDay } from '../shared/achievement-gallery-sort.js';
import { confirmDelete, tryDoc } from '../shared/crud.js';
import { loadCollection, deleteFromCol, getDocData, saveDoc, updateInCol, batchUpdateInCol, useFullCollection, serverTimestampValue } from '../data/firestore.js';
import { watchPageCollection, watchPageDoc } from '../shared/realtime.js';
import { openModal, closeModal } from '../shared/modal.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { _esc, utf8Length, foldText, slugify, plural as fmtPlural } from '../shared/html.js';
import { STATE } from '../core/state.js';
import { _ensureFeatureCss, navigate } from '../core/navigation.js';
import { bindAchievementMedia, bindGalleryClips, clipBadge, clipFields, supportsAchievementFile } from './achievements-media.js';
import { bindViewer, viewerIcon } from './achievements-viewer.js';
import { videoFile } from '../shared/achievement-video.js';
import { buildFresqueLayout } from '../shared/justified-layout.js';
import { buildChronicle } from './achievements-chronicle-model.js';
import { achievementDiscussionHtml, bindAchievementDiscussion } from './achievements-discussion.js';
import { bindChronicle, chroniclePreset, renderChronicle } from './achievements-chronicle.js';
import { resolveHorizontalSwipe } from '../shared/lightbox-layout.js';
import { isTypingTarget } from '../shared/typing-target.js';
import { getMyCharacters, sortCharactersForDisplay } from '../shared/char-stats.js';
import { characterAvatarHtml } from '../shared/portraits.js';
import { lsJson } from '../shared/local-storage.js';
import PAGES from './pages.js';
import { registerActions } from '../core/actions.js';
import { openCatalogAdmin } from '../shared/catalog-admin.js';
import { catalogReplacementFor } from '../shared/catalog-admin-utils.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';
import { localDayKey } from '../shared/format.js';

// ── Constantes ────────────────────────────────────────────────────────────────
const DEFAULT_ACH_CATS = [
  { id:'epique',   label:'Épique',   emoji:'⚔️',  color:'#4f8cff', glow:'rgba(79,140,255,0.18)',  line:'rgba(79,140,255,0.35)', enabled:true },
  { id:'comique',  label:'Comique',  emoji:'🎭',  color:'#e8b84b', glow:'rgba(232,184,75,0.18)',  line:'rgba(232,184,75,0.35)', enabled:true },
  { id:'histoire', label:'Histoire', emoji:'📖',  color:'#22c38e', glow:'rgba(34,195,142,0.18)', line:'rgba(34,195,142,0.35)', enabled:true },
];
let ACH_CATS = DEFAULT_ACH_CATS.map(c => ({ ...c }));
const ACH_CAT_PALETTE = ['#4f8cff', '#e8b84b', '#22c38e', '#b47fff', '#ff5a7e', '#55d6aa', '#f97316', '#f8fafc'];

function _achCategoryId(value = '') {
  return slugify(value || '', '_') || `categorie_${Date.now()}`;
}

function _normalizeAchCategory(raw = {}, index = 0) {
  const base = DEFAULT_ACH_CATS[index] || DEFAULT_ACH_CATS[0];
  const label = String(raw.label || raw.nom || base.label || 'Catégorie').trim();
  const emoji = String(raw.emoji || base.emoji || '🏆').trim();
  const color = String(raw.color || base.color || '#7eb0ff').trim();
  return {
    id: _achCategoryId(raw.id || label),
    label,
    emoji,
    color,
    glow: raw.glow || `${color}29`,
    line: raw.line || `${color}59`,
    enabled: raw.enabled !== false,
  };
}

function _setAchievementCategories(categories = DEFAULT_ACH_CATS) {
  const normalized = (Array.isArray(categories) && categories.length ? categories : DEFAULT_ACH_CATS)
    .map(_normalizeAchCategory)
    .filter(c => c.enabled !== false);
  ACH_CATS = normalized.length ? normalized : DEFAULT_ACH_CATS.map(c => ({ ...c }));
  if (STORE.filter !== 'all' && !ACH_CATS.some(c => c.id === STORE.filter)) STORE.filter = 'all';
}

function _achDefaultCategoryId() {
  return ACH_CATS[0]?.id || DEFAULT_ACH_CATS[0].id;
}


async function _loadAchievementCategories() {
  const doc = await getDocData('achievements_meta', 'categories').catch(() => null);
  _setAchievementCategories(Array.isArray(doc?.categories) && doc.categories.length ? doc.categories : DEFAULT_ACH_CATS);
  return ACH_CATS;
}

async function _saveAchievementCategories(categories) {
  const normalized = (categories || []).map(_normalizeAchCategory).filter(c => c.enabled !== false);
  await saveDoc('achievements_meta', 'categories', { categories: normalized });
  _setAchievementCategories(normalized);
  return ACH_CATS;
}


const STORE = {
  items:         [],        // hauts-faits affichés (public + secret fusionnés, MJ)
  publicItems:   [],        // miroir de la collection `achievements` (lue par tous)
  secretItems:   [],        // sous-collection `achievements_secret` (MJ-only), [] côté joueur
  missions:      [],        // missions de la Trame disponibles pour les liaisons
  lightboxItems: {},        // haut-fait par id, lecteurs et visionneuse
  filter:        'all',     // 'all' | 'epique' | 'comique' | 'histoire'
  missionFilter: 'all',     // 'all' | '__none' | missionId
  charFilter:    'all',     // 'all' | charId
  charFilters:   [],        // sélection multiple de personnages
  charMatchMode: 'any',     // 'any' = au moins un sélectionné | 'shared' = tous les sélectionnés
  charPickerOpen:false,
  view:          'galerie', // 'galerie' | 'timeline' | 'missions'
  search:        '',
  timelineDesc:  false,     // true = plus récent en haut
  timelineMode:  'recit',
  group:         'none',    // 'none' | 'mission' | 'month'
  density:       'm',       // 's' | 'm' | 'l'
  galleryOrder:  'asc',     // 'asc' | 'desc'
  lastSeen:      '',
  order:         [],        // miroir de l'ordre Firestore
  sameDayOrder:  [],        // ordre secondaire pour les cartes de la même date
};

let _achSortCleanup = null;
let _achSortSaving = false;
let _achDragRefreshPending = false;
let _achKeyboardInstalled = false;
let _achUploader = null;
let _achClipCleanup = null;
function _achWatchClips() {
  _achClipCleanup?.();
  const root = document.getElementById('ach-content');
  _achClipCleanup = root && bindGalleryClips(root, STORE.lightboxItems || {});
}
let _achLightboxKeyHandler = null;
let _achPreferencesKey = '';
const _achRatioCache = new Map();
const _achGalleryCanvases = new WeakMap();
let _achGalleryResizeObserver = null;
let _achGalleryResizeTimer = null;
let _achObservedGalleryWidth = 0;
let _achRenderedContentEl = null;
let _achLastRenderSignature = '';
let _achRenderEpoch = 0;
let _achLocalMutationDepth = 0;
// Images base64 différées : la galerie en contient ~100 Mo (illustrations
// 1400 px + avatars répétés). Inlinées dans le HTML, le navigateur devait
// analyser et décoder le tout à chaque rendu (~1,3 s de gel). Le HTML ne porte
// qu'une clé ; le vrai src est posé quand l'image approche de l'écran.
const _achLazyKeys = new Map();
const _achLazyUrls = [];
function _achImgSrcAttr(url) {
  if (!url || !/^data:/i.test(url)) return `src="${_esc(url || '')}"`;
  let key = _achLazyKeys.get(url);
  if (key === undefined) { key = _achLazyUrls.push(url) - 1; _achLazyKeys.set(url, key); }
  return `data-ach-lazy="${key}"`;
}
function _achHydrateLazyImages(root) {
  if (!root) return;
  const imgs = root.matches?.('img[data-ach-lazy]') ? [root] : root.querySelectorAll('img[data-ach-lazy]');
  imgs.forEach(img => {
    const url = _achLazyUrls[+img.dataset.achLazy];
    img.removeAttribute('data-ach-lazy');
    if (url) img.src = url;
  });
}
let _achBulkMode = false;
const _achBulkSelected = new Set();
let _achScrollHost = null;
let _achScrollHandler = null;
let _achScrollRaf = 0;
let _achScrollIdleTimer = null;
let _achScrollTargets = [];
let _achScrollObserver = null;
let _achPageActive = false;
let _achSlideshowTimer = null;
let _achPageDropInstalled = false;
const _achSeries = { files: [], createdIds: [], baseOrder: null, transition: false, chroniclePreset: null };
const _achSeriesPreviewUrls = new Map();
let _achLightboxReturnId = '';
let _achRailCleanup = null;
let _achCardPositionCache = { gallery: null, count: 0, cards: [] };
let _achMiniRenderKey = '';
let _achMiniRenderEl = null;
let _achRailActiveId = '';
let _achRailTrackHeight = 0;
let _achRailThumbHeight = 0;
let _achImageWarmCleanup = null;
let _achChronicle = null;
let _achChronicleModel = null;
const _achChronicleChapterById = new Map();
let _achChronicleCrumb = null;
let _achChronicleDropTarget = null;

let _achSelectCat = () => {};
let _achToggleContrib = () => {};
let _achFilterContrib = () => {};

export function getAchievementsShellState() {
  return {
    items: STORE.items, filter: STORE.filter, missionFilter: STORE.missionFilter,
    view: STORE.view, search: STORE.search, group: STORE.group,
    density: STORE.density, galleryOrder: STORE.galleryOrder,
  };
}

function _achSelectedCharIds() {
  if (Array.isArray(STORE.charFilters) && STORE.charFilters.length) {
    return [...new Set(STORE.charFilters.filter(Boolean))];
  }
  return STORE.charFilter && STORE.charFilter !== 'all' ? [STORE.charFilter] : [];
}

function _achSetSelectedCharIds(ids) {
  const clean = [...new Set((ids || []).filter(Boolean))];
  STORE.charFilters = clean;
  STORE.charFilter = clean.length === 1 ? clean[0] : 'all';
  if (clean.length < 2) STORE.charMatchMode = 'any';
}

function _achPreferencesStorageKey() {
  const adventureId = STATE.adventure?.id || 'default';
  const userId = STATE.user?.uid || 'guest';
  return `grimorium:achievements:prefs:${adventureId}:${userId}`;
}

function _achRestorePreferences() {
  const key = _achPreferencesStorageKey();
  if (_achPreferencesKey === key) return;
  _achPreferencesKey = key;
  const prefs = lsJson.get(key, {});
  STORE.view = ['galerie', 'timeline', 'missions'].includes(prefs?.view) ? prefs.view : 'galerie';
  STORE.timelineDesc = prefs?.timelineDesc === true;
  STORE.timelineMode = prefs?.timelineMode === 'sommaire' ? 'sommaire' : 'recit';
  STORE.group = ['none', 'mission', 'month'].includes(prefs?.group) ? prefs.group : 'none';
  STORE.density = ['s', 'm', 'l'].includes(prefs?.density) ? prefs.density : 'm';
  STORE.galleryOrder = prefs?.order === 'desc' ? 'desc' : 'asc';
  STORE.lastSeen = typeof prefs?.lastSeen === 'string' ? prefs.lastSeen : '';
}

function _achSavePreferences() {
  const key = _achPreferencesStorageKey();
  _achPreferencesKey = key;
  lsJson.set(key, {
    view: ['galerie', 'timeline', 'missions'].includes(STORE.view) ? STORE.view : 'galerie',
    timelineDesc: STORE.timelineDesc === true,
    timelineMode: STORE.timelineMode,
    group: ['none', 'mission', 'month'].includes(STORE.group) ? STORE.group : 'none',
    density: ['s', 'm', 'l'].includes(STORE.density) ? STORE.density : 'm',
    order: STORE.galleryOrder === 'desc' ? 'desc' : 'asc',
    lastSeen: STORE.lastSeen || '',
  });
}

function _achInstallScrollUi() {
  if (_achScrollHandler) _achScrollTargets.forEach(target => target?.removeEventListener?.('scroll', _achScrollHandler));
  if (_achScrollHandler) document.removeEventListener('scroll', _achScrollHandler, true);
  _achScrollTargets = [];
  _achScrollObserver?.disconnect();
  _achScrollObserver = null;
  if (_achScrollRaf) cancelAnimationFrame(_achScrollRaf);
  if (_achScrollIdleTimer) clearTimeout(_achScrollIdleTimer);
  const host = document.getElementById('main-content');
  const command = document.querySelector('.hall-command');
  const mini = document.querySelector('.ach-mini');
  if (!host || !command || !mini) return;
  _achScrollHost = host;
  const setMiniVisible = visible => {
    if (mini.classList.contains('is-visible') === visible) return;
    const source = visible ? 'ach-search-input' : 'ach-mini-search-input';
    const target = visible ? 'ach-mini-search-input' : 'ach-search-input';
    const active = document.activeElement;
    mini.classList.toggle('is-visible', visible);
    if (active?.id === source) {
      // Un résultat très court peut retirer le bandeau en pleine saisie.
      const next = document.getElementById(target);
      next?.focus({ preventScroll:true });
      next?.setSelectionRange(active.selectionStart, active.selectionEnd);
    }
    mini.setAttribute('aria-hidden', String(!visible));
  };
  const updateProgress = () => {
    _achScrollRaf = 0;
    if (!document.contains(mini) || !document.contains(command)) return;
    // Le shell utilise selon le navigateur soit #main-content, soit le document
    // comme scroller. La position réelle est plus fiable que les rectangles du
    // bandeau, dont les coordonnées restent parfois figées dans un overflow.
    const { top } = _achScrollMetrics();
    const commandBottom = command.getBoundingClientRect().bottom;
    const miniTop = Number.parseFloat(getComputedStyle(mini).top) || 0;
    // Le bandeau doit être réellement interactif au même instant où il devient
    // visible. La géométrie couvre les restaurations de scroll imbriquées pour
    // lesquelles scrollTop peut encore être à zéro pendant une frame.
    const visible = top > command.offsetHeight + 4 || commandBottom <= miniTop + 4;
    setMiniVisible(visible);
    if (STORE.view === 'timeline') _achChronicle?.sync();
    else _achUpdateRailUi(null, { updateActive: false });
  };
  const updateActiveItem = () => {
    _achScrollIdleTimer = null;
    if (!document.contains(mini)) return;
    if (STORE.view === 'timeline') return;
    const topItem = _achTopVisibleItem();
    _achUpdateMiniBar(topItem);
    _achUpdateRailUi(topItem, { updateProgress: false });
  };
  _achScrollHandler = event => {
    const target = event?.target;
    if (target instanceof Element && target.closest('.hall-command,.ach-mini,.ach-lightbox-rich,.modal')) return;
    if (STORE.view === 'timeline' && ![host, window, document, document.scrollingElement].includes(target)) return;
    if (target instanceof HTMLElement && target.scrollHeight > target.clientHeight + 1) _achScrollHost = target;
    if (!_achScrollRaf) _achScrollRaf = requestAnimationFrame(updateProgress);
    if (STORE.view === 'timeline') return;
    if (_achScrollIdleTimer) clearTimeout(_achScrollIdleTimer);
    _achScrollIdleTimer = setTimeout(updateActiveItem, 90);
  };
  _achScrollTargets = [...new Set([host, document.scrollingElement, window].filter(Boolean))];
  _achScrollTargets.forEach(target => target.addEventListener('scroll', _achScrollHandler, { passive: true }));
  // Capture aussi les wrappers scrollables créés par le layout de la page.
  document.addEventListener('scroll', _achScrollHandler, { capture: true, passive: true });
  // Chrome peut restaurer la position d'un conteneur après l'initialisation
  // sans renvoyer d'évènement scroll. Observer le bandeau rend l'état compact
  // indépendant de ce timing et couvre aussi les changements de mise en page.
  if ('IntersectionObserver' in window) {
    const style = getComputedStyle(host);
    const root = host.scrollHeight > host.clientHeight + 1 && /auto|scroll/.test(style.overflowY) ? host : null;
    _achScrollObserver = new IntersectionObserver(([entry]) => {
      if (entry) {
        updateProgress();
        updateActiveItem();
      }
    }, { root, threshold: 0 });
    _achScrollObserver.observe(command);
  }
  updateProgress();
  updateActiveItem();
}

function _achCurrentScrollHost() {
  const main = document.getElementById('main-content');
  const root = document.scrollingElement;
  if (STORE.view === 'timeline' && main?.querySelector('.is-chronicle')) {
    return matchMedia('(min-width:769px)').matches ? main : root;
  }
  if ((_achScrollHost?.scrollTop || 0) > 0) return _achScrollHost;
  if ((main?.scrollTop || 0) > 0) return main;
  if ((root?.scrollTop || 0) > 0) return root;
  if (main && main.scrollHeight > main.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(main).overflowY)) return main;
  return root || main;
}

function _achScrollMetrics() {
  const host = _achCurrentScrollHost();
  if (!host) return { host: null, top: 0, height: window.innerHeight, total: document.documentElement.scrollHeight };
  return {
    host,
    top: host.scrollTop || 0,
    height: host === document.scrollingElement ? window.innerHeight : host.clientHeight,
    total: host.scrollHeight,
  };
}

function _achInvalidateCardPositionCache() {
  _achCardPositionCache = { gallery: null, count: 0, cards: [] };
}

function _achCardPositions(gallery) {
  const elements = [...gallery.querySelectorAll('[data-ach-id]')];
  if (_achCardPositionCache.gallery === gallery && _achCardPositionCache.count === elements.length) {
    return _achCardPositionCache.cards;
  }
  const galleryRect = elements.some(element => element.parentElement !== gallery)
    ? gallery.getBoundingClientRect()
    : null;
  const cards = elements.map(element => {
    if (!galleryRect) {
      const top = Number.parseFloat(element.style.top) || 0;
      const left = Number.parseFloat(element.style.left) || 0;
      const height = Number.parseFloat(element.style.height) || element.offsetHeight;
      return { element, top, bottom: top + height, left };
    }
    const rect = element.getBoundingClientRect();
    return {
      element,
      top: rect.top - galleryRect.top,
      bottom: rect.bottom - galleryRect.top,
      left: rect.left - galleryRect.left,
    };
  }).sort((a, b) => a.top - b.top || a.left - b.left);
  _achCardPositionCache = { gallery, count: elements.length, cards };
  return cards;
}

function _achWarmCardPositionCache(gallery) {
  if (!gallery?.isConnected) return;
  const warm = () => {
    if (gallery.isConnected && _achCardPositionCache.gallery !== gallery) _achCardPositions(gallery);
  };
  if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 350 });
  else setTimeout(warm, 0);
}

function _achInstallImageWarmup(gallery) {
  _achImageWarmCleanup?.();
  _achImageWarmCleanup = null;
  if (!gallery?.isConnected) return;
  const host = document.getElementById('main-content');
  const root = host && host.scrollHeight > host.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(host).overflowY)
    ? host
    : null;
  const queue = [];
  const queued = new WeakSet();
  const dirtyCanvases = new Set();
  let active = 0;
  let scheduled = 0;
  let scrolling = false;
  let scrollIdleTimer = null;
  let ratioTimer = null;
  let stopped = false;
  const scheduleRatioLayout = () => {
    if (stopped || scrolling || ratioTimer !== null || !dirtyCanvases.size) return;
    ratioTimer = setTimeout(() => {
      ratioTimer = null;
      if (stopped || scrolling || !gallery.isConnected) return;
      if (_achSortSaving || document.body.classList.contains('ach-dragging')) {
        scheduleRatioLayout();
        return;
      }
      _achRefreshLoadedImageFrames(gallery, dirtyCanvases);
      dirtyCanvases.clear();
    }, 100);
  };
  const rememberRatio = image => {
    if (stopped || !image.matches?.('img.ach-img')) return;
    const ratio = image.naturalWidth / image.naturalHeight, url = image.getAttribute('src');
    if (!url || !Number.isFinite(ratio) || ratio <= 0) return;
    _achRatioCache.set(url, ratio);
    const card = image.parentElement;
    if (card?.querySelector('[data-ach-clip]')) return; // La couverture peut avoir un autre format que la boucle.
    const canvas = card?.parentElement;
    if (!canvas || !_achGalleryCanvases.has(canvas)) return;
    const frameRatio = parseFloat(card.style.width) / parseFloat(card.style.height);
    if (Math.abs(Math.log(ratio / frameRatio)) <= .002) return;
    dirtyCanvases.add(canvas);
    scheduleRatioLayout();
  };
  const pump = () => {
    if (stopped || scrolling || active + scheduled >= 2 || !queue.length) return;
    const image = queue.shift();
    scheduled += 1;
    const start = () => {
      scheduled -= 1;
      if (stopped || !image?.isConnected) { pump(); return; }
      if (scrolling) {
        queue.unshift(image);
        return;
      }
      active += 1;
      image.loading = 'eager';
      image.fetchPriority = 'low';
      const decoded = typeof image.decode === 'function' ? image.decode() : Promise.resolve();
      decoded.catch(() => {}).finally(() => {
        active -= 1;
        pump();
      });
      pump();
    };
    if ('requestIdleCallback' in window) requestIdleCallback(start);
    else setTimeout(start, 0);
  };
  const scrollTarget = root || window;
  const onScroll = () => {
    scrolling = true;
    if (scrollIdleTimer) clearTimeout(scrollIdleTimer);
    scrollIdleTimer = setTimeout(() => {
      scrollIdleTimer = null;
      scrolling = false;
      scheduleRatioLayout();
      pump();
    }, 160);
  };
  scrollTarget.addEventListener('scroll', onScroll, { passive: true });
  const onImageLoad = event => rememberRatio(event.target);
  gallery.addEventListener('load', onImageLoad, true);
  // On observe les cartes (pas les images) : une carte sans illustration porte
  // aussi des avatars différés. Approche de l'écran → src posés, puis décodage.
  const observer = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    entries.forEach(entry => {
      if (!entry.isIntersecting || queued.has(entry.target)) return;
      queued.add(entry.target);
      observer.unobserve(entry.target);
      _achHydrateLazyImages(entry.target);
      const image = entry.target.querySelector('img.ach-img');
      if (image) queue.push(image);
    });
    pump();
  }, { root, rootMargin: '1400px 0px', threshold: 0 }) : null;
  if (!observer) _achHydrateLazyImages(gallery);
  gallery.querySelectorAll('[data-ach-id]').forEach(card => {
    const image = card.querySelector('img.ach-img');
    if (image?.complete && image.getAttribute('src')) rememberRatio(image);
    observer?.observe(card);
  });
  _achImageWarmCleanup = () => {
    stopped = true;
    if (scrollIdleTimer) clearTimeout(scrollIdleTimer);
    if (ratioTimer !== null) clearTimeout(ratioTimer);
    queue.length = 0;
    dirtyCanvases.clear();
    observer?.disconnect();
    gallery.removeEventListener('load', onImageLoad, true);
    scrollTarget.removeEventListener('scroll', onScroll);
  };
}

function _achTopVisibleItem() {
  const host = _achCurrentScrollHost();
  const gallery = document.getElementById('ach-gallery');
  if (!host || !gallery) return null;
  const isRoot = host === document.scrollingElement;
  const hostRect = isRoot ? { top: 0, bottom: window.innerHeight } : host.getBoundingClientRect();
  const galleryRect = gallery.getBoundingClientRect();
  const top = hostRect.top + 64 - galleryRect.top;
  const bottom = hostRect.bottom - galleryRect.top;
  const cards = _achCardPositions(gallery);
  if (!cards.length) return null;
  let low = 0;
  let high = cards.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (cards[middle].bottom < top - 240) low = middle + 1;
    else high = middle;
  }
  let closest = null;
  let closestDistance = Infinity;
  for (let index = Math.max(0, low - 2); index < cards.length; index++) {
    const card = cards[index];
    if (card.top > bottom + 240) break;
    const distance = Math.abs(card.top - top);
    if (distance < closestDistance) {
      closest = card.element;
      closestDistance = distance;
    }
  }
  return closest;
}

function _achUpdateMiniBar(topItem = _achTopVisibleItem()) {
  const mini = document.querySelector('.ach-mini');
  if (!mini) return;
  const renderKey = [
    STORE.view, _achChronicleCrumb?.key, _achChronicleCrumb?.label, _achChronicleCrumb?.mission, _achChronicleCrumb?.position,
    topItem?.dataset.achId || '', STORE.group, STORE.galleryOrder, STORE.items?.length, STORE.filter || 'all', STORE.missionFilter || 'all',
    _achSelectedCharIds().join(','), STORE.charMatchMode || 'any', STORE.search || '',
  ].join('|');
  if (_achMiniRenderEl === mini && _achMiniRenderKey === renderKey) return;
  _achMiniRenderEl = mini;
  _achMiniRenderKey = renderKey;
  const item = topItem ? (STORE.items || []).find(entry => entry.id === topItem.dataset.achId) : null;
  const mission = _missionFor(item);
  const crumb = mini.querySelector('.ach-mini-crumb');
  if (crumb) {
    const month = item ? _achMonthLabel(_achMonthKey(item)) : 'Fresque de campagne';
    const title = STORE.group === 'mission'
      ? (mission?.titre || 'Interlude')
      : STORE.group === 'month'
        ? month
        : [month, mission?.titre].filter(Boolean).join(' · ');
    const art = crumb.querySelector('.ach-mini-art');
    const kicker = crumb.querySelector('.ach-mini-kicker');
    const label = crumb.querySelector('.ach-mini-label');
    const position = crumb.querySelector('.ach-mini-pos');
    if (STORE.view === 'timeline') {
      const session = _achChronicleCrumb;
      crumb.dataset.session = session?.key || '';
      if (art) art.innerHTML = session ? `<b>${session.day}</b><small>${session.month}</small>` : '✦';
      if (kicker) kicker.textContent = session?.mission || 'Chronique';
      if (label) label.textContent = session?.label || 'Chronique de campagne';
      if (position) position.textContent = session?.position || '';
    } else if (STORE.view === 'missions') {
      delete crumb.dataset.session;
      if (art) art.innerHTML = '<svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-book"/></svg>';
      if (kicker) kicker.textContent = 'Albums';
      if (label) label.textContent = _achMissionFilterLabel();
    } else {
      delete crumb.dataset.session;
      if (art) art.innerHTML = mission?.imageUrl ? `<img src="${_esc(mission.imageUrl)}" alt="">` : _esc(item?.emoji || _achCategoryFor(item || {}).emoji || '✦');
      if (kicker) kicker.textContent = mission?.acte || (STORE.group === 'month' ? 'Période' : 'Fresque');
      if (label) label.textContent = title || 'Fresque de campagne';
    }
    if (position && STORE.view !== 'timeline') {
      const visible = item ? _achLightboxSequence(item.id) : [];
      const index = item ? visible.findIndex(entry => entry.id === item.id) : -1;
      position.textContent = index >= 0 ? `${index + 1} / ${visible.length}` : '';
    }
    crumb.dataset.id = item?.id || '';
  }
  const selected = _achSelectedCharIds();
  const chips = [];
  if ((STORE.filter || 'all') !== 'all') {
    const category = ACH_CATS.find(entry => entry.id === STORE.filter);
    chips.push({ kind: 'category', label: `${category?.emoji || ''} ${category?.label || STORE.filter}`.trim() });
  }
  if ((STORE.missionFilter || 'all') !== 'all') chips.push({ kind: 'mission', label: _achMissionFilterLabel() });
  if (selected.length) chips.push({ kind: 'characters', label: selected.length === 1 ? ((STATE.characters || []).find(entry => entry.id === selected[0])?.nom || 'Personnage') : `${selected.length} personnages` });
  if ((STORE.search || '').trim()) chips.push({ kind: 'search', label: `“${STORE.search.trim()}”` });
  const filters = mini.querySelector('#ach-mini-filters');
  if (filters) filters.innerHTML = chips.map(chip => `<button type="button" data-action="_achRemoveMiniFilter" data-filter-kind="${chip.kind}" title="Retirer ce filtre">${_esc(chip.label)} <span>×</span></button>`).join('');
  mini.querySelectorAll('#ach-mini-search-input, #ach-search-input').forEach(input => {
    if (input !== document.activeElement && input.value !== STORE.search) input.value = STORE.search || '';
  });
}

function _achUpdateRailUi(topItem = _achTopVisibleItem(), { updateProgress = true, updateActive = true } = {}) {
  const rail = document.querySelector('.ach-rail');
  const track = rail?.querySelector('.ach-rail-track');
  const { host, top, height, total } = _achScrollMetrics();
  if (!host || !rail || !track) return;
  if (updateProgress) {
    const maxScroll = Math.max(1, total - height);
    const progress = Math.max(0, Math.min(1, top / maxScroll));
    const visibleRatio = Math.max(.08, Math.min(1, height / total));
    const thumb = rail.querySelector('.ach-rail-thumb');
    if (thumb) {
      _achRailTrackHeight ||= track.clientHeight;
      const nextHeight = Math.max(22, Math.round(_achRailTrackHeight * visibleRatio));
      if (_achRailThumbHeight !== nextHeight) {
        _achRailThumbHeight = nextHeight;
        thumb.style.height = `${nextHeight}px`;
      }
      const travel = Math.max(0, _achRailTrackHeight - nextHeight);
      thumb.style.transform = `translate3d(0,${Math.round(progress * travel)}px,0)`;
    }
  }
  if (!updateActive) return;
  const activeId = topItem?.dataset.achId || '';
  if (_achRailActiveId !== activeId) {
    _achRailActiveId = activeId;
    const current = STORE.lightboxItems?.[activeId];
    const currentKey = current && _achRailKey(current);
    rail.querySelectorAll('[data-ach-rail-id]').forEach(button => {
      const match = currentKey && button.dataset.railKey === currentKey;
      button.classList.toggle('active', !!match);
      if (match) button.setAttribute('aria-current', 'location');
      else button.removeAttribute('aria-current');
    });
  }
}

function _achBindRail() {
  _achRailCleanup?.();
  _achRailCleanup = null;
  _achRailActiveId = '';
  _achRailTrackHeight = 0;
  _achRailThumbHeight = 0;
  const rail = document.querySelector('.ach-rail');
  const track = rail?.querySelector('.ach-rail-track');
  if (!rail || !track) return;
  const seek = clientY => {
    const rect = track.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    const { host, height, total } = _achScrollMetrics();
    host?.scrollTo?.({ top: ratio * Math.max(0, total - height), behavior: 'instant' });
  };
  let origin = 0;
  const down = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    // Un clic appartient au repère. Seul un glisser transfère la capture à la piste.
    const marker = event.target.closest('[data-ach-rail-id]');
    origin = event.clientY;
    (marker || track).setPointerCapture(event.pointerId);
    if (!marker) seek(origin);
  };
  const move = event => {
    if (!event.isPrimary) return;
    if (!track.hasPointerCapture(event.pointerId)) {
      if (!event.target.hasPointerCapture?.(event.pointerId) || Math.abs(event.clientY - origin) < 4) return;
      track.setPointerCapture(event.pointerId);
    }
    seek(event.clientY);
  };
  const observer = new ResizeObserver(() => {
    _achRailTrackHeight = 0;
    _achUpdateRailUi(null, { updateActive: false });
  });
  observer.observe(track);
  // Vignette d'infobulle chargée au premier survol/focus (sinon ~10 Mo cachés).
  const reveal = event => _achHydrateLazyImages(event.target.closest?.('[data-ach-rail-id]'));
  track.addEventListener('pointerdown', down);
  track.addEventListener('pointermove', move);
  track.addEventListener('pointerover', reveal);
  track.addEventListener('focusin', reveal);
  _achRailCleanup = () => {
    observer.disconnect();
    track.removeEventListener('pointerdown', down);
    track.removeEventListener('pointermove', move);
    track.removeEventListener('pointerover', reveal);
    track.removeEventListener('focusin', reveal);
  };
  _achUpdateRailUi();
}

function _achResetSeries() {
  _achSeriesPreviewUrls.forEach(url => URL.revokeObjectURL(url));
  _achSeriesPreviewUrls.clear();
  _achSeries.files = [];
  _achSeries.createdIds = [];
  _achSeries.baseOrder = null;
  _achSeries.transition = false;
  _achSeries.chroniclePreset = null;
}

function _achSeriesPreview(file) {
  if (!file) return '';
  if (!_achSeriesPreviewUrls.has(file)) _achSeriesPreviewUrls.set(file, URL.createObjectURL(file));
  return _achSeriesPreviewUrls.get(file);
}

async function _achFlushSeriesOrder() {
  if (!_achSeries.createdIds.length || !_achSeries.baseOrder) return;
  const order = [..._achSeries.baseOrder, ..._achSeries.createdIds.filter(id => !_achSeries.baseOrder.includes(id))];
  await _saveOrder(order);
  STORE.order = order;
  _achResetSeries();
}

function _achStartImageSeries(files, preset = {}) {
  if (!STATE.isAdmin) return;
  const images = [...(files || [])].filter(supportsAchievementFile);
  if (!images.length) return;
  _achResetSeries();
  _achSeries.files = images;
  _achSeries.chroniclePreset = preset;
  openAchievementModal(null, { ...preset, series: true });
}

function _achDropSession(event) {
  const row = (STORE.view === 'timeline' && event?.target?.closest?.('.cr-ses, .cr-next')) || null;
  if (_achChronicleDropTarget === row) return row;
  _achChronicleDropTarget?.classList.remove('drop-on');
  _achChronicleDropTarget = row;
  row?.classList.add('drop-on');
  const hint = document.getElementById('ach-chronicle-drop');
  if (hint) {
    hint.hidden = !row;
    if (row) hint.textContent = row.dataset.key === 'next' ? 'Déposer pour consigner une nouvelle séance'
      : `Déposer sur la séance du ${row.getAttribute('aria-label')}`;
  }
  document.querySelector('.hall-root')?.classList.toggle('ach-drop-on-session', !!row);
  return row;
}

function _achInstallPageImageDrop() {
  if (_achPageDropInstalled) return;
  _achPageDropInstalled = true;
  document.addEventListener('dragover', event => {
    if (!STATE.isAdmin || !document.getElementById('ach-content') || event.target?.closest?.('.achm')) return;
    if (![...(event.dataTransfer?.types || [])].includes('Files')) return;
    event.preventDefault();
    document.querySelector('.hall-root')?.classList.add('ach-drop-active');
    _achDropSession(event);
  });
  document.addEventListener('dragleave', event => {
    if (!event.relatedTarget) {
      document.querySelector('.hall-root')?.classList.remove('ach-drop-active');
      _achDropSession(null);
    }
  });
  document.addEventListener('drop', event => {
    const root = document.querySelector('.hall-root');
    root?.classList.remove('ach-drop-active');
    const allowed = STATE.isAdmin && document.getElementById('ach-content') && !event.target?.closest?.('.achm');
    const row = allowed && _achDropSession(event);
    _achDropSession(null);
    if (!allowed) return;
    event.preventDefault();
    _achStartImageSeries(event.dataTransfer?.files, row ? chroniclePreset(_achChronicleModel, row.dataset.key, _todayISO()) : null);
  });
  document.addEventListener('paste', event => {
    if (!STATE.isAdmin || !document.getElementById('ach-content') || event.target?.matches?.('input,textarea,[contenteditable="true"]')) return;
    const files = [...(event.clipboardData?.files || [])].filter(supportsAchievementFile);
    if (files.length) { event.preventDefault(); _achStartImageSeries(files); }
  });
  document.addEventListener('app:modal-closed', () => {
    if (_achSeries.transition) return;
    if (_achSeries.createdIds.length) void _achFlushSeriesOrder();
    else if (_achSeries.files.length) _achResetSeries();
  });
}

function _achCreatedAt(item = {}) {
  const explicit = Date.parse(item.createdAt || '');
  if (Number.isFinite(explicit)) return explicit;
  const fromId = String(item.id || '').match(/^ach_(\d{10,})/);
  if (fromId) return Number(fromId[1]) || 0;
  return parseDate(item.date) || 0;
}

function _achIsNew(item) {
  const seenAt = Date.parse(STORE.lastSeen || '') || 0;
  return !!seenAt && _achCreatedAt(item) > seenAt;
}

function _achMatchesCharSelection(item, selectedIds = _achSelectedCharIds()) {
  if (!selectedIds.length) return true;
  const contribs = Array.isArray(item?.contributeurs) ? item.contributeurs : [];
  if ((STORE.charMatchMode || 'any') === 'shared' && selectedIds.length > 1) {
    return selectedIds.every(id => contribs.includes(id));
  }
  return selectedIds.some(id => contribs.includes(id));
}

function _missionFor(item) {
  return item?.missionId ? (STORE.missions || []).find(m => m.id === item.missionId) : null;
}

function _achSearchHaystack(item) {
  const mission = _missionFor(item);
  const cat = _achCategoryFor(item);
  const chars = (item?.contributeurs || [])
    .map(id => (STATE.characters || []).find(c => c.id === id)?.nom)
    .filter(Boolean);
  return _normalize([
    item?.titre,
    item?.description,
    item?.date,
    item?.emoji,
    cat?.label,
    mission?.titre,
    mission?.acte,
    mission?.date,
    mission?.type === 'event' ? 'événement' : mission ? 'mission' : '',
    ...chars,
  ].filter(Boolean).join(' '));
}

function _achMissionFilterLabel() {
  const val = STORE.missionFilter || 'all';
  if (val === 'all') return 'Toutes les missions';
  if (val === '__none') return 'Sans mission liée';
  return (STORE.missions || []).find(m => m.id === val)?.titre || 'Mission introuvable';
}

// Icône selon le type d'élément de Trame
function _trameIco(m) { return m?.type === 'event' ? '📖' : '🎯'; }

function _achMissionThumbHtml(mission, className, fallback = '🎯') {
  if (mission?.imageUrl) {
    return `<span class="${className}"><img src="${_esc(mission.imageUrl)}" alt="" loading="lazy"></span>`;
  }
  return `<span class="${className} ${className}--empty">${mission ? _trameIco(mission) : fallback}</span>`;
}

function _achLightboxContextHtml(item) {
  const mission = _missionFor(item);
  if (!mission) return '';
  const typeLabel = mission.type === 'event' ? 'Événement' : 'Mission';
  const art = mission.imageUrl
    ? `<span class="ach-lb-context-art"><img ${_achImgSrcAttr(mission.imageUrl)} alt=""></span>`
    : `<span class="ach-lb-context-art ach-lb-context-art--empty">${_trameIco(mission)}</span>`;
  return `<section class="ach-lb-context">
    <button type="button" class="ach-lb-context-card" data-action="_achOpenMission" data-id="${_esc(mission.id)}">
      ${art}
      <span class="ach-lb-context-body">
        <small>Trame · ${_esc(mission.acte || typeLabel)}</small>
        <b>${_esc(mission.titre || typeLabel)}</b>
      </span>
      <span class="ach-lb-context-go">${viewerIcon('arrow')}</span>
    </button>
  </section>`;
}

function _achLightboxRelatedHtml(item, visible) {
  if (!item?.missionId) return '';
  const related = _sortAchievementsByDate(
    visible.filter(a => a.id !== item.id && a.missionId === item.missionId),
    true,
  ).slice(0, 4);
  if (!related.length) return '';
  return `<section class="ach-lb-related">
    <div class="ach-lb-related-title">Dans le même chapitre</div>
    <div class="ach-lb-related-list">
      ${related.map(a => {
        const cat = _achCategoryFor(a);
        return `<button type="button" class="ach-lb-related-item" data-action="_achOpenLightbox" data-id="${_esc(a.id)}" data-stop-propagation>
          <span class="ach-lb-related-art">${a.imageUrl ? `<img ${_achImgSrcAttr(a.imageUrl)} alt="" loading="lazy" decoding="async">` : _esc(a.emoji || cat.emoji)}</span>
          <span><b>${_esc(a.titre || 'Haut-Fait')}</b><small>${_esc([cat.label,_formatDateFr(a.date)].filter(Boolean).join(' · '))}</small></span>
          ${viewerIcon(a.videoUrl ? 'play' : 'next')}
        </button>`;
      }).join('')}
    </div>
  </section>`;
}

// Normalisation recherche : minuscules sans accents
function _normalize(s) {
  return foldText(s || '');
}

// ── Sélecteur custom d'élément de Trame (vignette + titre + méta) ─────────────
let _achPickItems = [];   // éléments de Trame proposés (missions + événements)
let _achTogglePick = () => {};
let _achPickSelect = () => {};
let _achPickSearch = () => {};

function _achPickArt(m, size = 34) {
  return m?.imageUrl
    ? `<span class="achm-pick-art"><img src="${_esc(m.imageUrl)}" alt=""></span>`
    : `<span class="achm-pick-art achm-pick-art--ph">${_trameIco(m)}</span>`;
}
function _achPickTriggerHtml(m) {
  if (!m) return `<span class="achm-pick-art achm-pick-art--ph">✦</span>
    <span class="achm-pick-txt"><span class="achm-pick-title">Hors Trame</span></span>
    <span class="achm-pick-caret">▾</span>`;
  return `${_achPickArt(m)}
    <span class="achm-pick-txt">
      <span class="achm-pick-title">${_esc(m.titre || 'Sans titre')}</span>
    </span>
    <span class="achm-pick-caret">▾</span>`;
}
function _achPickOptionHtml(m, selectedId) {
  return `<button type="button" class="achm-pick-opt ${m.id === selectedId ? 'is-active' : ''}"
    data-action="_achPickSelect" data-id="${_esc(m.id)}">
    ${_achPickArt(m)}
    <span class="achm-pick-txt">
      <span class="achm-pick-title">${_esc(m.titre || 'Sans titre')}</span>
      <span class="achm-pick-meta">${m.type === 'event' ? 'Événement' : 'Mission'}${m.date ? ` · ${_esc(m.date)}` : ''}</span>
    </span>
  </button>`;
}
function _achPickOptionsHtml(items, selectedId) {
  let lastAct = null;
  return items.map(item => {
    const act = item.acte || 'Hors Trame';
    const separator = act !== lastAct ? `<div class="achm-pick-separator">${_esc(act)}</div>` : '';
    lastAct = act;
    return separator + _achPickOptionHtml(item, selectedId);
  }).join('');
}


function _achContribCountLabel(count) {
  return count > 0 ? `${fmtPlural(count, 'sélectionné')}` : 'Aucun sélectionné';
}
function _achContribOptionHtml(character, selectedIds) {
  const name = character.nom || '?';

  const selected = selectedIds.includes(character.id);
  return `<button type="button" class="achm-contrib${selected ? ' is-active' : ''}"
    id="ach-contrib-${_esc(character.id)}" data-action="_achToggleContrib" data-id="${_esc(character.id)}"
    data-search="${_esc(_normalize(name))}" title="${_esc(name)}" aria-pressed="${selected}">
    ${characterAvatarHtml(character, {
      size: 38, className:'achm-contrib-avatar',
      border:'none', background:'var(--surface-3)', color:'var(--text)',
    })}
    <span class="achm-contrib-name">${_esc(name)}</span>
    <span class="achm-contrib-check" aria-hidden="true">✓</span>
  </button>`;
}

async function _achOpenMission(id) {
  _achDismissLightbox();
  await _ensureFeatureCss('story');
  const { openStoryDetail } = await import('./story.js');
  openStoryDetail(id);
}

// ── MODAL PRINCIPAL ──────────────────────────────────────────────────────────
export async function createAchievementForMission(missionId) {
  if (!STATE.isAdmin || !missionId) return;
  if (!STORE.missions?.length) {
    STORE.missions = await loadCollection('story').catch(() => []);
  }
  await Promise.all([_loadAchievementCategories(), _ensureFeatureCss('achievements')]);
  const mission = (STORE.missions || []).find(item => item.id === missionId);
  openAchievementModal(null, { missionId, date: _toISO(mission?.date) || _todayISO() });
}

export async function openAchievementsForMission(missionId, view = 'galerie') {
  _achRestorePreferences();
  STORE.missionFilter = missionId || 'all';
  STORE.view = ['galerie', 'timeline', 'missions'].includes(view) ? view : 'galerie';
  _achSavePreferences();
  STORE.search = '';
  await navigate('achievements');
}

export function openAchievementModal(id = null, preset = {}) {
  _achDismissLightbox();
  const ex = id ? (STORE.items || []).find(a => a.id === id) : null;
  // Éléments de Trame liables : missions ET événements
  const trame = (STORE.missions || [])
    .filter(m => m.type === 'mission' || m.type === 'event')
    .sort((a, b) =>
      (a.acte || '').localeCompare(b.acte || '') ||
      (a.ordre || 0) - (b.ordre || 0) ||
      (a.date || '').localeCompare(b.date || ''));
  _achPickItems = trame;
  const currentMissionFilter = STORE.missionFilter && !['all', '__none'].includes(STORE.missionFilter)
    ? STORE.missionFilter
    : '';
  const initialMissionId = ex?.missionId ?? preset.missionId ?? (!id ? currentMissionFilter : '');
  const curTrame = initialMissionId ? trame.find(m => m.id === initialMissionId) : null;
  _achUploader?.destroy(); _achUploader = null;

  const modalCats = ACH_CATS;
  const curCat = modalCats.find(c => c.id === (ex?.categorie || preset.categorie || _achDefaultCategoryId())) || modalCats[0];
  const initialFocus = ex?.focus || ((Number(ex?.aspectRatio) || 1) < .9 ? '50% 22%' : '50% 40%');
  const characters = sortCharactersForDisplay(STATE.characters || []);
  const contributors = ex?.contributeurs || preset.contributeurs || [];
  const contributorSet = new Set(contributors);
  const suggestionCounts = new Map();
  if (preset.suggestedContributors) {
    preset.suggestedContributors.forEach(charId => { if (!contributorSet.has(charId)) suggestionCounts.set(charId, 1); });
  } else if (initialMissionId) {
    (STORE.items || []).filter(item => item.missionId === initialMissionId).forEach(item => {
      (item.contributeurs || []).forEach(charId => {
        if (!contributorSet.has(charId)) suggestionCounts.set(charId, (suggestionCounts.get(charId) || 0) + 1);
      });
    });
  }
  const suggestedContributors = characters
    .filter(character => suggestionCounts.has(character.id))
    .sort((a, b) => suggestionCounts.get(b.id) - suggestionCounts.get(a.id))
    .slice(0, preset.suggestedContributors ? undefined : 5);

  openModal(id ? (ex?.titre || 'Modifier le Haut-Fait') : 'Ajouter un souvenir', `
    <div class="achm">
      ${preset.context ? `<p class="achm-chronicle-context">${_esc(preset.context)}</p>` : ''}

      ${preset.series && _achSeries.files.length ? `<div class="ach-series"><div><strong>${_achSeries.createdIds.length ? fmtPlural(_achSeries.createdIds.length, 'haut-fait') + ' enregistré' + (_achSeries.createdIds.length > 1 ? 's' : '') : 'Création en série'}</strong><span>${fmtPlural(_achSeries.files.length, 'fichier')} restant${_achSeries.files.length > 1 ? 's' : ''}</span></div><div class="ach-series-queue">${_achSeries.files.slice(0, 7).map((file, index) => `<span class="${index === 0 ? 'active' : ''}" title="${_esc(file.name || `Fichier ${index + 1}`)}">${videoFile(file) ? '<i aria-label="Vidéo">▷</i>' : `<img src="${_esc(_achSeriesPreview(file))}" alt="">`}<b>${index + 1}</b></span>`).join('')}</div><button type="button" data-action="_achSkipSeriesImage">Passer</button></div>` : ''}

      <div class="achm-scroll">

      <div class="achm-layout">
      <div class="achm-column achm-column--main">

      <!-- ── Identité ──────────────────────────────────────────── -->
      <section class="achm-section achm-section--identity">
        <div class="form-group">
          <label for="ach-titre">Titre <span class="achm-required">Obligatoire</span></label>
          <input class="input-field" id="ach-titre" value="${_esc(ex?.titre || '')}"
            placeholder="Ex. L'œuf de Dragon" required aria-describedby="ach-title-error"
            data-modal-initial-focus autocomplete="off">
          <span class="achm-field-error" id="ach-title-error" hidden>Donnez un titre à ce Haut-Fait.</span>
        </div>
        <div class="form-group">
          <label>Catégorie</label>
          <div class="achm-cats">
            ${modalCats.map(c => `<button type="button" id="ach-cat-${_esc(c.id)}" class="achm-cat"
              data-action="_achSelectCat" data-id="${_esc(c.id)}" style="--cc:${_esc(c.color)}">${_esc(c.label)}</button>`).join('')}
          </div>
          <input type="hidden" id="ach-categorie" value="${ex?.categorie || preset.categorie || _achDefaultCategoryId()}">
        </div>
        <div class="achm-grid2 achm-date-trame-row">
          <div class="form-group">
            <label for="ach-date">Date</label>
            <input type="date" class="input-field" id="ach-date"
              value="${id ? _toISO(ex?.date) : (preset.date ?? _todayISO())}">
          </div>
          <div class="form-group achm-trame-field">
            <label for="ach-pick-trigger">Chapitre de la Trame</label>
            <input type="hidden" id="ach-mission-id" value="${_esc(curTrame?.id || '')}">
            <div class="achm-pick" id="ach-pick">
              <button type="button" class="achm-pick-trigger" id="ach-pick-trigger" aria-expanded="false" aria-controls="ach-pick-menu" data-action="_achTogglePick">
                ${_achPickTriggerHtml(curTrame)}
              </button>
            </div>
          </div>
          <div class="achm-pick-menu" id="ach-pick-menu" hidden>
            <input class="input-field achm-pick-search" id="ach-pick-search"
              aria-label="Chercher dans la Trame" placeholder="Rechercher une mission ou un événement…" data-input="_achPickSearch" autocomplete="off">
            <div class="achm-pick-list" id="ach-pick-list">
              <button type="button" class="achm-pick-opt achm-pick-opt--none ${!curTrame ? 'is-active' : ''}"
                data-action="_achPickSelect" data-id="">
                <span class="achm-pick-art achm-pick-art--ph">✦</span>
                <span class="achm-pick-txt"><span class="achm-pick-title">Hors Trame</span><span class="achm-pick-meta">Interlude, séance spéciale</span></span>
              </button>
              ${_achPickOptionsHtml(trame, curTrame?.id || '')}
            </div>
          </div>
        </div>
        <div class="form-group achm-emoji-field" ${ex?.imageUrl ? 'hidden' : ''}>
          <label for="ach-emoji">Symbole sans illustration</label>
          <input class="input-field achm-emoji-input" id="ach-emoji"
            value="${_esc(ex?.emoji || '🏆')}" maxlength="8">
        </div>
      </section>

      <!-- ── Récit & lien Trame ───────────────────────────────── -->
      <section class="achm-section achm-section--narrative">
        <div class="form-group">
          <label for="ach-desc">Récit <span class="achm-hint">visible par les joueurs</span></label>
          <textarea class="input-field achm-description" id="ach-desc" rows="5"
            placeholder="Racontez ce qui s'est passé et pourquoi ce moment mérite d'être retenu…">${_esc(ex?.description || '')}</textarea>
        </div>
      </section>

      <!-- ── Illustration ─────────────────────────────────────── -->
      </div>
      <div class="achm-column achm-column--side">
      <section class="achm-section achm-section--illustration">
        <div class="achm-section-t">Image ou vidéo <small>Facultatif</small></div>
        <div class="achm-head" ${ex?.imageUrl ? '' : 'hidden'}>
          <div class="achm-head-art" id="ach-head-art" tabindex="0" role="group" aria-label="Point focal de l’image, clic ou flèches pour régler" title="Clique sur le sujet à conserver dans les vignettes">
            <img id="ach-head-img" alt="" ${ex?.imageUrl ? `src="${_esc(ex.imageUrl)}"` : ''}>
            <video id="ach-head-video" playsinline muted loop hidden></video>
            <span class="achm-focus-marker" id="ach-focus-marker" style="left:${_esc(initialFocus.split(' ')[0])};top:${_esc(initialFocus.split(' ')[1])}"></span>
          </div>
          <input type="hidden" id="ach-focus" value="${_esc(initialFocus)}">
        </div>
        <button type="button" id="ach-drop-zone" class="achm-drop" ${ex?.imageUrl ? 'hidden' : ''}>
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 16V4m-5 5 5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></svg>
          <span><b>Choisir ou déposer un fichier</b><span class="achm-drop-meta">Image · 5 Mo max.<br>MP4 ou WebM · 10 s max. · boucle sans son</span></span>
        </button>
        <div class="achm-image-tools" id="ach-image-tools" ${ex?.imageUrl ? '' : 'hidden'}>
          <div><span id="ach-image-format">Illustration</span>
            <span id="ach-focus-label" aria-live="polite">Point focal : ${_esc(initialFocus)}</span></div>
          <button type="button" data-action="_achReplaceImage">Remplacer</button>
          <button type="button" class="is-danger" data-action="_achRemoveImage">Retirer</button>
        </div>
        ${clipFields(ex)}
      </section>

      ${STATE.isAdmin ? `
      <section class="achm-section achm-section--visibility">
        <div class="achm-section-t">Visibilité</div>
        <div class="achm-secret achm-featured">
          <input type="checkbox" id="ach-featured" ${ex?.featured ? 'checked' : ''} ${ex?.imageUrl ? '' : 'disabled'}>
          <label for="ach-featured">
            <span class="achm-secret-t">Mettre à la une</span>
            <span class="achm-secret-d">Agrandir ce visuel dans la galerie.</span>
          </label>
        </div>
        <div class="achm-secret">
          <input type="checkbox" id="ach-secret" ${ex?.secret ? 'checked' : ''}>
          <label for="ach-secret">
            <span class="achm-secret-t">Réserver au MJ</span>
            <span class="achm-secret-d">Les joueurs ne verront pas ce haut-fait.</span>
          </label>
        </div>
      </section>` : ''}

      </div>

      ${characters.length ? `<section class="achm-section achm-section--contributors">
        <div class="achm-section-t">
          Personnages contributeurs
          <small id="ach-contrib-count">${_achContribCountLabel(contributors.length)}</small>
        </div>
        ${characters.length > 6 ? `<input class="input-field achm-contrib-search"
          placeholder="Rechercher un personnage…" data-input="_achFilterContrib"
          autocomplete="off" aria-label="Rechercher un personnage">` : ''}
        <div class="achm-contrib-grid" id="ach-contrib-grid">
          ${characters.map(c => _achContribOptionHtml(c, contributors)).join('')}
        </div>
        ${suggestedContributors.length ? `<div class="achm-contrib-suggest"><div><strong>${preset.suggestedContributors ? 'Personnages de la séance' : 'Souvent présents dans ce chapitre'}</strong><span>${suggestedContributors.map(character => _esc(character.nom || '?')).join(' · ')}</span></div><button type="button" data-action="_achAddSuggestedContributors" data-ids="${suggestedContributors.map(character => _esc(character.id)).join(',')}">Les ajouter</button></div>` : ''}
        <div class="achm-contrib-empty" id="ach-contrib-empty" hidden>Aucun personnage trouvé.</div>
        <input type="hidden" id="ach-contributeurs" value="${contributors.join(',')}">
      </section>` : ''}

      </div>
      </div>

      <footer class="achm-actions">
        ${id ? `<button type="button" class="achm-delete" data-action="_achDeleteFromDrawer" data-id="${_esc(id)}" aria-label="Supprimer" title="Supprimer"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M3 4h10M6 4V2.8h4V4m2 0-.6 9H4.6L4 4m2.4 2.2v4.5m3.2-4.5v4.5"/></svg><span>Supprimer</span></button>` : '<span></span>'}
        <div class="achm-actions-buttons">
          <button type="button" class="btn btn-outline" data-action="close-modal">Annuler</button>
          ${id ? '' : preset.series && _achSeries.files.length ? '' : `<button type="button" class="btn btn-outline" data-action="saveAchievementContinue">Créer et continuer</button>`}
          <button type="button" class="btn btn-gold achm-save"
            data-action="${preset.series && _achSeries.files.length ? 'saveAchievementContinue' : 'saveAchievement'}" data-id="${id || ''}">
            ${id ? 'Enregistrer' : preset.series && _achSeries.files.length > 1 ? 'Créer et suivant' : 'Créer le Haut-Fait'}
          </button>
        </div>
      </footer>
    </div>
    `,
    {
      icon: '🏆',
      subtitle: id ? 'Modifier le haut-fait' : 'Nouveau haut-fait',
      accent: curCat.glow,
    }
  );

  requestAnimationFrame(() => {
    const scroll = document.querySelector('.achm-scroll');
    if (scroll) scroll.scrollTop = 0;
  });

  const headImg = document.getElementById('ach-head-img');
  document.getElementById('ach-titre')?.addEventListener('input', e => {

    e.target.classList.remove('is-invalid');
    e.target.removeAttribute('aria-invalid');
    const error = document.getElementById('ach-title-error');
    if (error) error.hidden = true;
  });
  const pick = document.getElementById('ach-pick');
  const menu = document.getElementById('ach-pick-menu');
  const trigger = document.getElementById('ach-pick-trigger');
  const closePicker = () => {
    menu.hidden = true;
    trigger.setAttribute('aria-expanded','false');
    pick.classList.remove('is-open');
  };
  _achTogglePick = () => {
    if (!menu.hidden) { closePicker(); return; }
    menu.hidden = false;
    pick.classList.add('is-open');
    trigger.setAttribute('aria-expanded','true');
    const search = document.getElementById('ach-pick-search');
    search.value = '';
    _achPickSearch('');
    menu.querySelector('.achm-pick-list').scrollTop = 0;
    search.focus({ preventScroll:true });
    menu.scrollIntoView({ block:'nearest' });
  };
  const editor = pick.closest('.achm');
  editor.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || menu.hidden) return;
    event.preventDefault();
    event.stopPropagation();
    closePicker();
    trigger.focus({ preventScroll:true });
  });
  editor.addEventListener('click', event => {
    if (menu.hidden || pick.contains(event.target) || menu.contains(event.target)) return;
    closePicker();
  });
  _achPickSelect = (pickId) => {
    const hidden = document.getElementById('ach-mission-id');
    if (hidden) hidden.value = pickId || '';

    if (trigger) trigger.innerHTML = _achPickTriggerHtml(_achPickItems.find(m => m.id === pickId) || null);
    document.querySelectorAll('#ach-pick-list .achm-pick-opt').forEach(b =>
      b.classList.toggle('is-active', (b.dataset.id || '') === (pickId || '')));
    closePicker();
    trigger.focus({ preventScroll:true });
  };
  _achPickSearch = (raw) => {
    const q = _normalize(raw);
    let section;
    document.querySelectorAll('#ach-pick-list .achm-pick-opt, #ach-pick-list .achm-pick-separator').forEach(b => {
      if (b.classList.contains('achm-pick-separator')) {
        section = b;
        section.hidden = true;
        return;
      }
      if (b.classList.contains('achm-pick-opt--none')) return;
      const m = _achPickItems.find(x => x.id === b.dataset.id);
      b.hidden = !!q && !_normalize([m?.titre, m?.acte, m?.date].filter(Boolean).join(' ')).includes(q);
      if (!b.hidden && section) section.hidden = false;
    });
  };

  // Sélecteur catégorie
  _achSelectCat = (catId) => {
    document.getElementById('ach-categorie').value = catId;
    modalCats.forEach(c => {
      const btn = document.getElementById(`ach-cat-${c.id}`);
      if (!btn) return;
      btn.classList.toggle('is-active', c.id === catId);
      btn.setAttribute('aria-pressed', String(c.id === catId));
    });
  };
  _achSelectCat(ex?.categorie || preset.categorie || _achDefaultCategoryId());

  const frame = document.getElementById('ach-head-art');
  const focusInput = document.getElementById('ach-focus');
  const marker = document.getElementById('ach-focus-marker');
  const label = document.getElementById('ach-focus-label');
  const asPercent = n => `${Math.round(Math.min(100, Math.max(0, n)))}%`;
  const setFocus = (x, y) => {
    marker.style.left = asPercent(x);
    marker.style.top = asPercent(y);
    focusInput.value = `${asPercent(x)} ${asPercent(y)}`;
    label.textContent = `Point focal : ${focusInput.value}`;
  };
  frame.addEventListener('click', event => {
    const bounds = frame.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    setFocus((event.clientX - bounds.left) * 100 / bounds.width, (event.clientY - bounds.top) * 100 / bounds.height);
  });
  frame.addEventListener('keydown', event => {
    const delta = { ArrowLeft:[-1,0], ArrowRight:[1,0], ArrowDown:[0,1], ArrowUp:[0,-1] }[event.key];
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    const [x,y] = focusInput.value.split(' ').map(parseFloat);
    const step = event.shiftKey ? 10 : 1;
    setFocus(x + step * delta[0], y + step * delta[1]);
  });
  const headVideo = document.getElementById('ach-head-video');
  const imageMetadata = () => {
    const video = !headVideo.hidden;
    const w = video ? headVideo.videoWidth : headImg.naturalWidth;
    const h = video ? headVideo.videoHeight : headImg.naturalHeight;
    if (!w || !h || !headImg.isConnected) return;
    document.getElementById('ach-image-format').textContent = `${video ? 'Boucle · ' : ''}${_achImageFormatLabel(w,h)} · ${w} × ${h}`;
    if (headImg.dataset.replaced === 'yes') setFocus(50, w/h < .9 ? 22 : 40);
    delete headImg.dataset.replaced;
  };
  if (!ex?.focus) headImg.dataset.replaced = 'yes';
  headImg.addEventListener('load', imageMetadata);
  headVideo.addEventListener('loadedmetadata', imageMetadata);
  headVideo.addEventListener('error', imageMetadata);
  if (headImg.complete) imageMetadata();

  _achToggleContrib = (charId) => {
    const hidden = document.getElementById('ach-contributeurs');
    if (!hidden) return;
    const current = hidden.value ? hidden.value.split(',') : [];
    const idx     = current.indexOf(charId);
    const next    = idx >= 0 ? current.filter(x => x !== charId) : [...current, charId];
    hidden.value  = next.join(',');
    const card    = document.getElementById(`ach-contrib-${charId}`);
    if (!card) return;
    const active  = next.includes(charId);
    card.classList.toggle('is-active', active);
    card.setAttribute('aria-pressed', String(active));
    const count = document.getElementById('ach-contrib-count');
    if (count) count.textContent = _achContribCountLabel(next.length);
  };

  _achFilterContrib = (raw) => {
    const query = _normalize(raw);
    let visible = 0;
    document.querySelectorAll('#ach-contrib-grid .achm-contrib').forEach(card => {
      const show = !query || (card.dataset.search || '').includes(query);
      card.hidden = !show;
      if (show) visible++;
    });
    const empty = document.getElementById('ach-contrib-empty');
    if (empty) empty.hidden = visible > 0;
  };

  _achUploader = bindAchievementMedia(ex, (b64, keepFocus) => {
      if (!headImg.isConnected) return;
      if (b64) {
        headImg.dataset.replaced = keepFocus ? 'no' : 'yes';
        headImg.src = b64;
      } else headImg.removeAttribute('src');
      const imageFrame = document.querySelector('.achm-head');
      const dropZone = document.getElementById('ach-drop-zone');
      if (imageFrame) imageFrame.hidden = !b64;
      if (dropZone) dropZone.hidden = Boolean(b64);
      const emojiField = document.querySelector('.achm-emoji-field');
      if (emojiField) emojiField.hidden = Boolean(b64);

      const tools = document.getElementById('ach-image-tools');
      if (tools) tools.hidden = !b64;
      const featured = document.getElementById('ach-featured');
      if (featured) { featured.disabled = !b64; if (!b64) featured.checked = false; }
  });
  if (preset.series && _achSeries.files[0]) void _achUploader?.loadFile?.(_achSeries.files[0]);
}

// ── SAUVEGARDER ───────────────────────────────────────────────────────────────
async function saveAchievement(id = '', { continueEditing = false } = {}) {
  let mutationStarted=false;
  let mutationFailed=false;
  let viewportAnchor=null;
  try {
    if (_achUploader?.isBusy()) {
      showNotif('Attends la fin de la préparation du fichier.', 'info');
      return false;
    }
    const titleInput = document.getElementById('ach-titre');
    const titre = titleInput?.value?.trim();
    if (!titre) {
      titleInput?.classList.add('is-invalid');
      titleInput?.setAttribute('aria-invalid', 'true');
      const error = document.getElementById('ach-title-error');
      if (error) error.hidden = false;
      titleInput?.focus();
      titleInput?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      showNotif('Le titre est requis.', 'error');
      return false;
    }
    // La fermeture de la modale rend le focus à son déclencheur et peut faire
    // défiler la page. On capture donc la fresque avant toute mutation/fermeture.
    viewportAnchor=_achCaptureViewportAnchor();

    const uploaded = _achUploader?.getResult();
    const ex = id ? (STORE.items || []).find(a => a.id === id) : null;
    const previousVisibleIds=_achFilteredItemsForCurrentState({ ordered:true }).map(item=>item.id);
    const previousRatio=Number(ex?.aspectRatio)||0;
    const imageUrl = uploaded?.imageUrl ?? ex?.imageUrl ?? '';
    const videoUrl = uploaded?.videoUrl ?? ex?.videoUrl ?? '';
    const existingRatio = Number(ex?.aspectRatio);
    const knownRatio = _achRatioCache.get(imageUrl);
    const previewImg = document.getElementById('ach-head-img');
    let aspectRatio = 1;
    if (imageUrl) {
      const clipRatio = Number(uploaded?.aspectRatio ?? existingRatio);
      if (videoUrl && Number.isFinite(clipRatio) && clipRatio > 0) {
        aspectRatio = clipRatio;
      } else if (knownRatio) {
        aspectRatio = knownRatio;
      } else if (uploaded === undefined && Number.isFinite(existingRatio) && existingRatio > 0) {
        aspectRatio = existingRatio;
      } else if (previewImg?.naturalWidth && previewImg?.naturalHeight) {
        aspectRatio = previewImg.naturalWidth / previewImg.naturalHeight;
      } else {
        aspectRatio = await _achMeasureImageRatio(imageUrl);
      }
      if (!videoUrl) _achRatioCache.set(imageUrl, aspectRatio);
    }

    const contribRaw = document.getElementById('ach-contributeurs')?.value || '';
    const contributeurs = contribRaw ? contribRaw.split(',').filter(Boolean) : [];
    const payload = {
      titre,
      categorie:    document.getElementById('ach-categorie')?.value || _achDefaultCategoryId(),
      description:  document.getElementById('ach-desc')?.value?.trim()  || '',
      imageUrl,
      ...(videoUrl || ex?.videoUrl ? { videoUrl, videoDuration:videoUrl ? Number(uploaded?.videoDuration || ex?.videoDuration) || 0 : 0 } : {}),
      aspectRatio,
      emoji:        document.getElementById('ach-emoji')?.value?.trim() || '🏆',
      // Date : on conserve la valeur du champ. En édition, si le champ est vide
      // alors que le haut-fait avait une date legacy non affichable (format FR),
      // on ne l'écrase pas par du vide.
      date:         (() => {
        const v = document.getElementById('ach-date')?.value?.trim() || '';
        if (v) return v;
        return (id && ex?.date && !_toISO(ex.date)) ? ex.date : '';
      })(),
      missionId:    document.getElementById('ach-mission-id')?.value || '',
      contributeurs,
      secret:       !!document.getElementById('ach-secret')?.checked,
      featured:     !!imageUrl && !!document.getElementById('ach-featured')?.checked,
      focus:        document.getElementById('ach-focus')?.value || ex?.focus || '',
      createdAt:    ex?.createdAt || (id && _achCreatedAt(ex) ? new Date(_achCreatedAt(ex)).toISOString() : new Date().toISOString()),
    };

    if (utf8Length(JSON.stringify(payload)) > 990000) {
      showNotif('Fichier trop lourd pour ce haut-fait. Utilise un lien vidéo ou une image plus légère.', 'error');
      return false;
    }
    // Un HF secret vit dans `achievements_secret` (MJ-only) ; sinon dans la
    // collection publique lue par les joueurs.
    const newCol = payload.secret ? 'achievements_secret' : 'achievements';
    // Horodatage public indépendant de la date du récit et de la création
    // d'un secret. Une simple retouche ne redéclenche jamais la cloche.
    const published = !payload.secret && (!id || ex?.secret);
    const write = published ? { ...payload, revealedAt: serverTimestampValue() } : payload;

    let docId = id;
    _achLocalMutationDepth += 1;
    mutationStarted=true;
    if (!id) {
      docId = `ach_${Date.now()}`;
      await saveDoc(newCol, docId, write);
      if (_achSeries.files.length) {
        _achSeries.baseOrder ||= await _loadOrder();
        _achSeries.createdIds.push(docId);
        STORE.order = [..._achSeries.baseOrder, ..._achSeries.createdIds];
      } else {
        const order = await _loadOrder();
        order.push(docId);
        await _saveOrder(order);
        STORE.order=order;
      }
    } else {
      const oldCol = (ex && ex.secret) ? 'achievements_secret' : 'achievements';
      await saveDoc(newCol, docId, write);
      // Toggle secret↔public = déplacement : on a écrit la nouvelle collection,
      // on nettoie l'ancienne.
      if (oldCol !== newCol) {
        try { await deleteFromCol(oldCol, docId); }
        catch (e) { console.warn('[ach] nettoyage déplacement', docId, e); }
      }
    }
    _storeUpsert(docId, payload);
    const visibleAfterSave = _achFilteredItemsForCurrentState({ ordered: true }).some(item => item.id === docId);

    const seriesActive = !id && _achSeries.files.length > 0;
    if (seriesActive) _achSeries.files.shift();
    const continueSeries = continueEditing && _achSeries.files.length > 0;
    const nextPreset = continueEditing ? {
      ..._achSeries.chroniclePreset,
      categorie: payload.categorie, date: payload.date, missionId: payload.missionId,
      contributeurs: [...payload.contributeurs], series: continueSeries,
    } : null;
    _achUploader?.destroy(); _achUploader = null;
    _achSeries.transition = seriesActive;
    closeModal();
    if (!id || !!ex?.featured !== payload.featured || !_achPatchVisibleCard(docId,previousVisibleIds,previousRatio)) {
      await _achRenderContentPreserveViewport({}, viewportAnchor);
    } else {
      _achRestoreViewportAnchorAfterFrame(viewportAnchor);
    }
    if (continueEditing && (!seriesActive || continueSeries)) {
      _achSeries.transition = false;
      openAchievementModal(null, nextPreset);
      return;
    }
    const createdCount = seriesActive ? _achSeries.createdIds.length : 1;
    if (seriesActive) await _achFlushSeriesOrder();
    const linkedMission = payload.missionId ? (STORE.missions || []).find(mission => mission.id === payload.missionId) : null;
    const message = createdCount > 1 ? `${createdCount} hauts-faits ajoutés.`
      : `« ${titre} » ajouté${linkedMission?.titre ? ` · ${linkedMission.titre}` : ''}.`;
    showNotif(id ? 'Haut-Fait mis à jour.' : message, 'success', id ? {} : {
      duration: 6500,
      action: {
        label: visibleAfterSave ? 'Voir' : 'Afficher',
        onClick: async () => {
          if (!visibleAfterSave) {
            STORE.filter = 'all';
            STORE.missionFilter = 'all';
            STORE.search = '';
            _achSetSelectedCharIds([]);
            await _achRenderContentPreserveViewport({ force: true });
          }
          _achFlashCard(docId);
        },
      },
    });
  } catch (e) { mutationFailed=mutationStarted; notifySaveError(e); return false; }
  finally {
    if (mutationStarted && _achLocalMutationDepth>0) _achLocalMutationDepth -= 1;
    if (mutationFailed) void _achRenderContentPreserveViewport({ force:true }, viewportAnchor);
  }
}

// ── ÉDITER ────────────────────────────────────────────────────────────────────
async function editAchievement(id) {
  if (!STORE.items?.length) {
    STORE.publicItems = await loadCollection('achievements').catch(() => []);
    if (STATE.isAdmin) STORE.secretItems = await loadCollection('achievements_secret').catch(() => []);
    STORE.items = _composeItems();
  }
  openAchievementModal(id);
}

// ── SUPPRIMER ─────────────────────────────────────────────────────────────────
async function deleteAchievement(id) {
  let mutationStarted=false;
  let mutationFailed=false;
  try {
    const col = (STORE.secretItems || []).some(a => a.id === id) ? 'achievements_secret' : 'achievements';
    const snapshot = (col === 'achievements_secret' ? STORE.secretItems : STORE.publicItems)?.find(a => a.id === id);
    const previousOrder = [...(STORE.order || [])];
    _achLocalMutationDepth += 1;
    mutationStarted=true;
    if (!await confirmDelete(col, id, 'Supprimer ce haut-fait définitivement ?')) return;
    STORE.publicItems = (STORE.publicItems || []).filter(a => a.id !== id);
    STORE.secretItems = (STORE.secretItems || []).filter(a => a.id !== id);
    if (STORE.items) STORE.items = STORE.items.filter(a => a.id !== id);
    const order = (await _loadOrder()).filter(oid => oid !== id);
    await _saveOrder(order);
    STORE.order = order;
    await _achRenderContentPreserveViewport();
    showNotif('Haut-Fait supprimé.', 'success', snapshot ? {
      duration: 7000,
      action: {
        label: '↶ Annuler',
        onClick: async () => {
          const { id: _ignored, ...data } = snapshot;
          await saveDoc(col, id, data);
          _storeUpsert(id, snapshot);
          const restoredOrder = previousOrder.includes(id) ? previousOrder : [...previousOrder, id];
          await _saveOrder(restoredOrder);
          STORE.order = restoredOrder;
          await _achRenderContentPreserveViewport({ force: true });
          showNotif('Suppression annulée.', 'success');
        },
      },
    } : {});
  } catch (e) { mutationFailed=mutationStarted; notifySaveError(e); }
  finally {
    if (mutationStarted && _achLocalMutationDepth>0) _achLocalMutationDepth -= 1;
    if (mutationFailed) void _achRenderContentPreserveViewport({ force:true });
  }
}

// ── ORDRE ─────────────────────────────────────────────────────────────────────
const _achOrderIds = value => Array.isArray(value) ? value : [];
const _loadOrderDoc = () => getDocData('achievements_meta', 'order');
const _loadOrder = async () => _achOrderIds((await _loadOrderDoc())?.order);
const _saveOrder = (order) => tryDoc('achievements_meta', 'order', { order });
const _saveSameDayOrder = (sameDayOrder) => tryDoc('achievements_meta', 'order', { sameDayOrder });
function _applyOrder(items, order) {
  if (!order.length) return items;
  const map     = Object.fromEntries(items.map(a => [a.id, a]));
  const ordered = order.filter(id => map[id]).map(id => map[id]);
  const rest    = items.filter(a => !order.includes(a.id));
  return [...ordered, ...rest];
}

// Fusionne la source publique (`achievements`) et secrète (`achievements_secret`,
// MJ-only) en un seul tableau ordonné. Côté joueur, secretItems = [] → no-op.
function _composeItems() {
  return _applyOrder(
    [...(STORE.publicItems || []), ...(STORE.secretItems || [])],
    STORE.order || [],
  );
}

// Upsert local après écriture : retire l'id des deux sources, le replace dans la
// bonne selon `payload.secret`, puis recompose STORE.items.
function _storeUpsert(id, payload) {
  STORE.publicItems = (STORE.publicItems || []).filter(a => a.id !== id);
  STORE.secretItems = (STORE.secretItems || []).filter(a => a.id !== id);
  (payload.secret ? STORE.secretItems : STORE.publicItems).push({ id, ...payload });
  STORE.items = _composeItems();
}

function _sortAchievementsByDate(items, desc = false) {
  const ranks = new Map(STORE.sameDayOrder.map((id, rank) => [id, rank]));
  const endRank = STORE.sameDayOrder.length;
  const tie = (a, b) => (ranks.get(a.item.id) ?? endRank) - (ranks.get(b.item.id) ?? endRank) || a.idx - b.idx;
  const compareTie = (a, b) => desc ? tie(b, a) : tie(a, b);
  return [...items]
    .map((item, idx) => ({ item, idx, ts: parseDate(item.date) }))
    .sort((a, b) => {
      if (!a.ts && !b.ts) return compareTie(a, b);
      if (!a.ts) return 1;
      if (!b.ts) return -1;
      return (desc ? b.ts - a.ts : a.ts - b.ts) || compareTie(a, b);
    })
    .map(entry => entry.item);
}

function _achCategoryFor(item) {
  return ACH_CATS.find(c => c.id === (item?.categorie || _achDefaultCategoryId())) || ACH_CATS[0];
}

function _achFilteredItemsForCurrentState({ ordered = false } = {}) {
  const filter = STORE.filter || 'all';
  let missionFilter = STORE.missionFilter || 'all';
  if (missionFilter !== 'all' && missionFilter !== '__none' && !(STORE.missions || []).some(m => m.id === missionFilter)) {
    STORE.missionFilter = '__none';
    missionFilter = '__none';
  }

  const selectedCharIds = _achSelectedCharIds();
  const search = _normalize(STORE.search || '');
  const knownMissionIds = new Set((STORE.missions || []).map(m => m.id));

  let filtered = STATE.isAdmin ? [...(STORE.items || [])] : (STORE.items || []).filter(a => !a.secret);
  if (filter !== 'all') filtered = filtered.filter(a => (a.categorie || _achDefaultCategoryId()) === filter);
  if (missionFilter !== 'all') {
    filtered = filtered.filter(a => missionFilter === '__none'
      ? !a.missionId || !knownMissionIds.has(a.missionId)
      : a.missionId === missionFilter);
  }
  if (selectedCharIds.length) filtered = filtered.filter(a => _achMatchesCharSelection(a, selectedCharIds));
  if (search) filtered = filtered.filter(a => _achSearchHaystack(a).includes(search));

  if (!ordered) return filtered;
  if ((STORE.view || 'galerie') === 'timeline') return _sortAchievementsByDate(filtered, !!STORE.timelineDesc);
  if ((STORE.view || 'galerie') === 'missions') return _sortAchievementsByDate(filtered, true);
  return filter === 'all' ? _sortAchievementsByDate(filtered, STORE.galleryOrder === 'desc') : filtered;
}

function _achBulkItems() {
  return (STORE.items || []).filter(item => _achBulkSelected.has(item.id));
}

function _achSyncBulkToggle() {
  const button = document.querySelector('[data-action="_achToggleBulkMode"]');
  if (!button) return;
  button.classList.toggle('is-active', _achBulkMode);
  button.setAttribute('aria-pressed', String(_achBulkMode));
  const label = button.querySelector('[data-ach-bulk-label]');
  if (label) label.textContent = _achBulkMode ? 'Terminer' : 'Sélectionner';
}

function _achBulkBarHtml(filtered = []) {
  if (!STATE.isAdmin || !_achBulkMode) return '';
  const selected = _achBulkItems();
  const count = selected.length;
  const filteredIds = new Set(filtered.map(item => item.id));
  const filteredSelected = filtered.length > 0 && filtered.every(item => _achBulkSelected.has(item.id));
  const categoryOptions = ACH_CATS.map(category =>
    `<option value="${_esc(category.id)}">${_esc(`${category.emoji || ''} ${category.label}`.trim())}</option>`
  ).join('');
  return `<section class="ach-bulkbar" aria-label="Classement groupé des hauts-faits">
    <strong>${count} sélectionné${count !== 1 ? 's' : ''}</strong>
    <button type="button" class="ach-bulklink" data-action="_achBulkSelectFiltered"${filtered.length ? '' : ' disabled'}>${filteredSelected ? 'Retirer les résultats' : `Sélectionner les résultats (${filteredIds.size})`}</button>
    ${count ? '<button type="button" class="ach-bulklink" data-action="_achBulkClear">Effacer</button>' : ''}
    <span></span>
    <label class="ach-bulk-category">
      <span>Classer dans</span>
      <select data-change="_achBulkCategory"${count ? '' : ' disabled'}>
        <option value="">Choisir une catégorie…</option>
        ${categoryOptions}
      </select>
    </label>
    <button type="button" class="ach-bulk-feature" data-action="_achBulkFeatured"${count ? '' : ' disabled'}>★ À la une</button>
    <button type="button" class="ach-bulk-done" data-action="_achToggleBulkMode">Terminer</button>
  </section>`;
}

function _achToggleBulkSelection(id) {
  if (!_achBulkMode || !id) return;
  const focused = document.activeElement?.matches('.cr-hit') && document.activeElement.dataset.id === id;
  if (_achBulkSelected.has(id)) _achBulkSelected.delete(id);
  else _achBulkSelected.add(id);
  _achRenderContentPreserveViewport({ force: true });
  if (focused) document.querySelector(`.cr-hit[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
}

function _achPatchCategoriesLocally(items) {
  const byId = new Map(items.map(item => [item.id, item.categorie]));
  const patch = list => (list || []).map(item => byId.has(item.id)
    ? { ...item, categorie: byId.get(item.id) }
    : item);
  STORE.publicItems = patch(STORE.publicItems);
  STORE.secretItems = patch(STORE.secretItems);
  STORE.items = _composeItems();
}

async function _achPersistCategories(items) {
  const secretIds = new Set((STORE.secretItems || []).map(item => item.id));
  const updates = items.map(item => ({
    col: secretIds.has(item.id) ? 'achievements_secret' : 'achievements',
    id: item.id,
    data: { categorie: item.categorie || _achDefaultCategoryId() },
  }));
  for (let index = 0; index < updates.length; index += 450) {
    await batchUpdateInCol(updates.slice(index, index + 450));
  }
}

async function _achApplyBulkCategory(categoryId) {
  if (!STATE.isAdmin || !_achBulkMode || !ACH_CATS.some(category => category.id === categoryId)) return;
  const selected = _achBulkItems();
  if (!selected.length) return;
  const before = selected.map(item => ({ id: item.id, categorie: item.categorie || _achDefaultCategoryId() }));
  const after = selected.map(item => ({ id: item.id, categorie: categoryId }));
  const category = ACH_CATS.find(item => item.id === categoryId);
  _achLocalMutationDepth += 1;
  try {
    await _achPersistCategories(after);
    _achPatchCategoriesLocally(after);
    _achBulkSelected.clear();
    await _achRenderContentPreserveViewport({ force: true });
    showNotif(`${fmtPlural(selected.length, 'haut')}-fait${selected.length > 1 ? 's' : ''} classé${selected.length > 1 ? 's' : ''} dans ${category?.label || 'la catégorie'}.`, 'success', {
      duration: 8000,
      action: {
        label: '↶ Annuler',
        onClick: async () => {
          _achLocalMutationDepth += 1;
          try {
            await _achPersistCategories(before);
            _achPatchCategoriesLocally(before);
            await _achRenderContentPreserveViewport({ force: true });
            showNotif('Classement groupé annulé.', 'success');
          } finally {
            _achLocalMutationDepth = Math.max(0, _achLocalMutationDepth - 1);
          }
        },
      },
    });
  } catch (error) {
    notifySaveError(error);
  } finally {
    _achLocalMutationDepth = Math.max(0, _achLocalMutationDepth - 1);
  }
}

function _achPatchFeaturedLocally(updates) {
  const values = new Map(updates.map(item => [item.id, item.featured === true]));
  const patch = list => (list || []).map(item => values.has(item.id) ? { ...item, featured: values.get(item.id) } : item);
  STORE.publicItems = patch(STORE.publicItems);
  STORE.secretItems = patch(STORE.secretItems);
  STORE.items = _composeItems();
}

function _achFeaturedLabel(featured) {
  return `<span aria-hidden="true">${featured ? '★' : '☆'}</span> ${featured ? 'Retirer de la une' : 'Mettre à la une'}`;
}

async function _achToggleFeatured(id) {
  if (!STATE.isAdmin || !id) return;
  const item = (STORE.items || []).find(entry => entry.id === id);
  if (!item) return;
  const featured = item.featured !== true;
  _achLocalMutationDepth += 1;
  try {
    await updateInCol(item.secret ? 'achievements_secret' : 'achievements', id, { featured });
    _achPatchFeaturedLocally([{ id, featured }]);
    const current = document.getElementById('ach-lightbox');
    if (current?.dataset.itemId === id) {
      const pin = current.querySelector('[data-action="_achToggleFeatured"]');
      if (pin) {
        pin.innerHTML = _achFeaturedLabel(featured);
        pin.classList.toggle('active', featured);
        pin.setAttribute('aria-pressed', String(featured));
      }
    }
    await _achRenderContentPreserveViewport({ force: true });
    showNotif(featured ? 'Haut-fait mis à la une.' : 'Haut-fait retiré de la une.', 'success');
  } catch (error) { notifySaveError(error); }
  finally { _achLocalMutationDepth = Math.max(0, _achLocalMutationDepth - 1); }
}

async function _achBulkFeatured() {
  if (!STATE.isAdmin) return;
  const selected = _achBulkItems();
  if (!selected.length) return;
  const featured = selected.some(item => item.featured !== true);
  const updates = selected.map(item => ({ id: item.id, featured }));
  _achLocalMutationDepth += 1;
  try {
    await batchUpdateInCol(selected.map(item => ({ col: item.secret ? 'achievements_secret' : 'achievements', id: item.id, data: { featured } })));
    _achPatchFeaturedLocally(updates);
    _achBulkSelected.clear();
    await _achRenderContentPreserveViewport({ force: true });
    showNotif(`${fmtPlural(selected.length, 'haut')}-fait${selected.length > 1 ? 's' : ''} ${featured ? 'mis à la une' : 'retirés de la une'}.`, 'success');
  } catch (error) { notifySaveError(error); }
  finally { _achLocalMutationDepth = Math.max(0, _achLocalMutationDepth - 1); }
}

function _achCompactImageSignature(url = '') {
  const value=String(url || '');
  return `${value.length}:${value.slice(0,24)}:${value.slice(-24)}`;
}

function _achRenderSignature() {
  const items=(STORE.items || []).map(item=>[
    item.id, item.titre, item.categorie, item.description, item.date, item.missionId,
    item.emoji, item.secret === true, item.featured === true, item.focus || '', item.createdAt || '', Number(item.aspectRatio)||0,
    (item.contributeurs || []).join(','), _achCompactImageSignature(item.imageUrl),
    _achCompactImageSignature(item.videoUrl), item.videoDuration || 0,
  ]);
  const missions=(STORE.missions || []).map(item=>[
    item.id, item.titre, item.acte, item.date, item.type, _achCompactImageSignature(item.imageUrl),
  ]);
  return JSON.stringify([
    STORE.filter, STORE.missionFilter, STORE.view, STORE.search,
    STORE.timelineDesc, STORE.timelineMode, STORE.group, STORE.density, STORE.galleryOrder, STORE.lastSeen,
    STORE.charMatchMode, _achSelectedCharIds(), STORE.order, STORE.sameDayOrder,
    _achBulkMode, [..._achBulkSelected].sort(),
    ACH_CATS.map(cat=>[cat.id,cat.label,cat.emoji,cat.color]), items, missions,
  ]);
}

function _achCaptureViewportAnchor() {
  const host=_achCurrentScrollHost();
  const root=document.scrollingElement;
  const isRoot=host===root;
  const hostRect=isRoot
    ? { top:0, bottom:window.innerHeight }
    : (host?.getBoundingClientRect?.() || { top:0, bottom:window.innerHeight });
  const viewportTop=hostRect.top;
  const viewportBottom=hostRect.bottom;
  const candidates=[...document.querySelectorAll('#ach-content [data-ach-id]')];
  const isChronicle = STORE.view === 'timeline' && !!document.querySelector('#ach-content .cr');
  const mini = document.querySelector('.ach-mini.is-visible');
  const unobstructedTop = mini
    ? Math.max(viewportTop, ...[...mini.children].filter(el => el.offsetHeight).map(el => el.getBoundingClientRect().bottom))
    : viewportTop;
  const visibleIndex=candidates.findIndex(element=>{
    const rect=element.getBoundingClientRect();
    return rect.bottom>unobstructedTop+8 && rect.top<viewportBottom-8;
  });
  const visible=candidates[visibleIndex];
  if (visible) {
    const rect=visible.getBoundingClientRect();
    return {
      id:visible.dataset.achId,
      top:rect.top-viewportTop,
      fallbackIds:(isChronicle
        ? [...candidates.slice(visibleIndex + 1, visibleIndex + 13), ...candidates.slice(Math.max(0, visibleIndex - 12), visibleIndex).reverse()]
        : candidates).map(element=>element.dataset.achId),
      view:STORE.view,
      scrollY:host?.scrollTop ?? window.scrollY,
      host:isRoot ? 'root' : 'main',
    };
  }
  return {
    id:null,
    top:null,
    fallbackIds:[],
    view:STORE.view,
    scrollY:host?.scrollTop ?? window.scrollY,
    host:isRoot ? 'root' : 'main',
  };
}

function _achRestoreViewportAnchor(anchor) {
  if (!anchor || typeof window === 'undefined') return;
  if (anchor.view !== STORE.view && [anchor.view, STORE.view].includes('timeline')) return;
  const root=document.scrollingElement;
  const preferred=anchor.host==='root' ? root : document.getElementById('main-content');
  const host=preferred || _achCurrentScrollHost();
  const isRoot=host===root;
  const hostTop=isRoot ? 0 : (host?.getBoundingClientRect?.().top || 0);
  const ids = anchor.scrollY <= 1 ? [] : [anchor.id, ...(anchor.fallbackIds || [])].filter(Boolean);
  const element=ids.map(id=>document.querySelector(`#ach-content [data-ach-id="${CSS.escape(id)}"]`)).find(Boolean);
  if (element && typeof anchor.top === 'number') {
    const delta=(element.getBoundingClientRect().top-hostTop)-anchor.top;
    if (Math.abs(delta)>1) isRoot ? window.scrollBy(0,delta) : host?.scrollBy(0,delta);
  } else if (Number.isFinite(anchor.scrollY)) {
    isRoot ? window.scrollTo({ top:anchor.scrollY }) : host?.scrollTo({ top:anchor.scrollY });
  }
}

function _achRestoreViewportAnchorAfterFrame(anchor) {
  const schedule=typeof requestAnimationFrame==='function' ? requestAnimationFrame : (callback)=>setTimeout(callback,0);
  schedule(()=>_achRestoreViewportAnchor(anchor));
}

function _achDisconnectGalleryResize() {
  _achGalleryResizeObserver?.disconnect();
  _achGalleryResizeObserver=null;
  if (_achGalleryResizeTimer) clearTimeout(_achGalleryResizeTimer);
  _achGalleryResizeTimer=null;
  _achObservedGalleryWidth=0;
}

function _refreshAchievementCounters() {
  const all = STORE.items || [];
  const missionFilter = STORE.missionFilter || 'all';
  const knownMissionIds = new Set((STORE.missions || []).map(mission => mission.id));
  const selectedCharIds = _achSelectedCharIds();
  const search = _normalize(STORE.search || '');
  const visible = (STATE.isAdmin ? all : all.filter(a => !a.secret)).filter(item => {
    if (missionFilter !== 'all') {
      const matchesMission = missionFilter === '__none'
        ? !item.missionId || !knownMissionIds.has(item.missionId)
        : item.missionId === missionFilter;
      if (!matchesMission) return false;
    }
    if (selectedCharIds.length && !_achMatchesCharSelection(item, selectedCharIds)) return false;
    if (search && !_achSearchHaystack(item).includes(search)) return false;
    return true;
  });
  const counts = { all: visible.length };
  ACH_CATS.forEach(c => {
    counts[c.id] = visible.filter(a => (a.categorie || _achDefaultCategoryId()) === c.id).length;
  });
  document.querySelectorAll('.hall-filter-card[data-filter]').forEach(el => {
    const active = el.dataset.filter === (STORE.filter || 'all');
    el.classList.toggle('active', active);
    el.setAttribute('aria-pressed', String(active));
    const num = el.querySelector('.hall-filter-num');
    if (num) num.textContent = counts[el.dataset.filter] ?? 0;
  });
}

function _achEndGallerySort() {
  const pending = _achDragRefreshPending;
  _achDragRefreshPending = false;
  if (pending) void _achRenderContentPreserveViewport();
  else void _achRelayoutGallery();
}

async function _persistGalleryMove(catId, canvas, source, target, after, keyboard = false) {
  if (_achSortSaving) return;
  if (!STATE.isAdmin || STORE.filter !== catId || !_achCanManualSortCurrentGallery()) { _achEndGallerySort(); return; }
  const items = STORE.items || [];
  const sameDay = catId === 'all';
  let merged;
  if (sameDay) {
    const visibleIds = new Set((_achGalleryCanvases.get(canvas)?.items || []).map(item => item.id));
    merged = moveGalleryCardWithinDay(items, STORE.sameDayOrder, visibleIds, _achGalleryDay, source, target, after, {
      descending: STORE.galleryOrder === 'desc',
    });
    if (merged === STORE.sameDayOrder) { _achEndGallerySort(); return; }
  } else {
    const category = items.filter(item => (item.categorie || _achDefaultCategoryId()) === catId).map(item => item.id);
    const order = moveGalleryCard(category, source, target, after);
    if (order === category) { _achEndGallerySort(); return; }
    merged = mergeGalleryCategoryOrder(STORE.order || [], items.map(item => item.id), new Set(category), order);
  }
  const content = document.getElementById('ach-content');
  const anchor = _achCaptureViewportAnchor();
  _achSortSaving = true;
  _achLocalMutationDepth += 1;
  try {
    const saved = await (sameDay ? _saveSameDayOrder(merged) : _saveOrder(merged));
    if (!saved) { _achEndGallerySort(); return; }
    if (!content?.isConnected) return;
    if (sameDay) STORE.sameDayOrder = merged;
    else {
      STORE.order = merged;
      STORE.items = _composeItems();
    }
    _achDragRefreshPending = false;
    const stillInCategory = STORE.view === 'galerie' && STORE.filter === catId;
    await _achRenderContentPreserveViewport({ force: true }, stillInCategory ? anchor : null);
    if (keyboard && stillInCategory) content.querySelector(`[data-ach-id="${CSS.escape(source)}"] [data-ach-drag]`)?.focus({ preventScroll: true });
    showNotif(sameDay ? 'Ordre des hauts-faits de la même date enregistré.' : 'Ordre de la catégorie enregistré.', 'success');
  } catch (error) {
    _achEndGallerySort();
    notifySaveError(error);
  } finally {
    _achSortSaving = false;
    _achLocalMutationDepth = Math.max(0, _achLocalMutationDepth - 1);
  }
}

function _installAchievementKeyboard() {
  if (_achKeyboardInstalled) return;
  _achKeyboardInstalled = true;
  // Les menus restent dans le bandeau ; ils ne masquent jamais une autre page.
  document.addEventListener('pointerdown', event => {
    const menu = document.querySelector('.hall-command .hall-pop[open]');
    if (menu && !menu.contains(event.target)) menu.open = false;
  }, true);
  document.addEventListener('toggle', event => {
    const panel = event.target;
    if (!panel.isConnected || !panel.matches?.('.hall-command details')) return;
    if (panel.matches('.hall-filter-pop')) {
      if (panel.open) _achRenderControlsExtras();
      else STORE.charPickerOpen = false;
    }
    if (panel.matches('.ach-player-picker')) STORE.charPickerOpen = panel.open;
  }, true);
  document.addEventListener('keydown', (event) => {
    const hall = document.querySelector('.hall-command');
    if (!hall || !document.getElementById('ach-content') || document.getElementById('ach-lightbox')) return;
    const menu = hall.querySelector('.hall-pop[open]');
    if (menu && !document.querySelector('.achm') && event.key === 'Escape') {
      event.preventDefault();
      menu.open = false;
      menu.querySelector('summary')?.focus({ preventScroll:true });
      return;
    }
    if (event.target.closest?.('.hall-command .view-tab') && ['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
      const tabs = [...hall.querySelectorAll('.view-tab')];
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
        : (tabs.indexOf(event.target) + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      event.preventDefault();
      tabs[index].focus();
      tabs[index].click();
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && document.querySelector('.achm')) {
      event.preventDefault();
      document.querySelector('.achm-save')?.click();
      return;
    }
    if (document.querySelector('#modal-overlay.show, .achm')) return;
    if (event.key === 'Escape' && _achBulkMode) {
      event.preventDefault();
      _achToggleBulkMode();
      return;
    }
    const editing = isTypingTarget(event.target);
    if (!editing && event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      const compact = document.querySelector('.ach-mini.is-visible #ach-mini-search-input');
      (compact?.offsetWidth ? compact : document.getElementById('ach-search-input'))?.focus();
      return;
    }
    if (!editing && STATE.isAdmin && event.key.toLowerCase() === 'n' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      openAchievementModal();
      return;
    }
    const card = event.target?.closest?.('[data-ach-open-card]');
    if (!card || event.target !== card || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    card.click();
  });
}

function _destroyAchievementSortables() {
  _achSortCleanup?.();
  _achSortCleanup = null;
}

// ── DRAG & DROP ───────────────────────────────────────────────────────────────
function setupAchievementsDnd(catId) {
  _destroyAchievementSortables();
  const grid = document.getElementById('ach-gallery');
  if (!STATE.isAdmin || !catId || !grid) return;
  const canvases = STORE.group === 'none' ? [grid] : [...grid.querySelectorAll('.ach-chapter-canvas')];
  const cleanups = canvases.filter(canvas => canvas.querySelector('[data-ach-sort-group]')).map(canvas => bindGallerySort(canvas, {
    scrollHost: _achCurrentScrollHost,
    onMove: (source, target, after, keyboard) => void _persistGalleryMove(catId, canvas, source, target, after, keyboard),
    onCancel: _achEndGallerySort,
  }));
  _achSortCleanup = () => cleanups.forEach(cleanup => cleanup());
}

// ── LIGHTBOX IMAGE ────────────────────────────────────────────────────────────
// ── JUSTIFIED LAYOUT ENGINE ───────────────────────────────────────────────────

function _achMeasureImageRatio(imageUrl, fallback = 4 / 3) {
  if (!imageUrl) return Promise.resolve(1);
  const cached = _achRatioCache.get(imageUrl);
  if (cached) return Promise.resolve(cached);
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const ratio = img.naturalWidth / img.naturalHeight;
      const safeRatio = Number.isFinite(ratio) && ratio > 0 ? ratio : fallback;
      _achRatioCache.set(imageUrl, safeRatio);
      resolve(safeRatio);
    };
    img.onerror = () => resolve(fallback);
    img.src = imageUrl;
  });
}

// ── HTML d'une carte galerie ──────────────────────────────────────────────────
function _achCardHTML(item, isAdmin, canSort = false) {
  const cat = _achCategoryFor(item);
  const handle = isAdmin && canSort
    ? `<button type="button" class="ach-tile-action ach-sort-handle" data-ach-drag="${_esc(item.titre || 'Haut-Fait')}" title="${STORE.filter === 'all' ? 'Réordonner à la même date' : 'Glisser pour déplacer'} · flèches au clavier" aria-label="Déplacer ${_esc(item.titre || 'ce haut-fait')}">⠿</button>` : '';
  const adminHtml = isAdmin && !_achBulkMode ? `<div class="ach-admin-btns">
    ${handle}
    <button type="button" class="ach-tile-action${item.featured ? ' is-on' : ''}" data-action="_achToggleFeatured" data-id="${_esc(item.id)}" data-stop-propagation title="${item.featured ? 'Retirer de la une' : 'Mettre à la une'}" aria-label="${item.featured ? 'Retirer de la une' : 'Mettre à la une'}"><svg aria-hidden="true"><use href="./assets/img/icons.svg#icon-star"/></svg></button>
    <button type="button" class="ach-tile-action" data-action="editAchievement" data-id="${_esc(item.id)}" data-stop-propagation title="Modifier" aria-label="Modifier"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 16 13-13 4 4-13 13-5 1zM14 6l4 4"/></svg></button>
  </div>` : '';

  const imageHtml = item.imageUrl
    ? `<img class="ach-img" ${_achImgSrcAttr(item.imageUrl)} alt="${_esc(item.nom || item.titre || '')}" loading="lazy" decoding="async" draggable="false"${item.focus ? ` style="object-position:${_esc(item.focus)}"` : ''}>`
    : '';
  const badges = [
    isAdmin && item.secret ? '<span class="album-secret" title="Caché aux joueurs">Secret</span>' : '',
    _achIsNew(item) ? '<span class="album-new" title="Nouveau" aria-label="Nouveau"></span>' : '',
    item.featured ? '<span class="album-featured" title="À la une" aria-hidden="true"><svg><use href="./assets/img/icons.svg#icon-star-fill"/></svg></span>' : '',
  ].join('');
  const selection = isAdmin && _achBulkMode
    ? `<span class="ach-bulk-check${_achBulkSelected.has(item.id) ? ' is-on' : ''}" aria-hidden="true">${_achBulkSelected.has(item.id) ? '✓' : ''}</span>`
    : '';

  const date = _formatDateFr(item.date);
  return `
    ${badges && !_achBulkMode ? `<div class="album-marks">${badges}</div>` : ''}
    ${selection}
    ${adminHtml}
    ${imageHtml}${clipBadge(item)}
    <div class="album-caption">
      <small>${!imageHtml && item.emoji ? _esc(item.emoji) + ' ' : ''}${_esc(cat.label)}${date ? ` · ${_esc(date)}` : ''}</small>
      <strong>${_esc(item.titre || 'Haut-Fait')}</strong>
      ${!imageHtml && item.description ? `<p>${_esc(item.description)}</p>` : ''}
    </div>`;
}

// ── Rendu justified dans le conteneur ────────────────────────────────────────
function _achBuildGalleryLayout(catId, items, container) {
  const containerW = container.clientWidth || 900;
  const baseHeight = containerW < 560 ? 200 : containerW < 900 ? 220 : containerW < 1300 ? 270 : 300;
  const densityFactor = STORE.density === 's' ? .66 : STORE.density === 'l' ? 1.4 : 1;
  const targetH = Math.round(baseHeight * densityFactor), gap = containerW < 560 ? 5 : 8;
  const layout = buildFresqueLayout(items.map(item => ({
    ...item, ratio: item.imageUrl ? ((!item.videoUrl && _achRatioCache.get(item.imageUrl)) || Number(item.aspectRatio) || 4 / 3) : 1,
  })), {
    width: containerW, height: targetH, gap, preserveOrder: catId !== 'all' || STORE.sameDayOrder.length > 0,
  });
  return { ...layout, gap };
}

const _achGalleryCellStyle = cell => `width:${cell.w}px;height:${cell.h}px;left:${cell.x}px;top:${cell.y}px`;
function _achGalleryTailHtml(tail, preset) {
  if (!STATE.isAdmin || !(tail?.w >= 108)) return '';
  return `<button type="button" class="ach-tail-add" style="${_achGalleryCellStyle(tail)}" data-action="_achCreateAtTail" data-mission-id="${_esc(preset.missionId || '')}" data-date="${_esc(preset.date || '')}"><span>+</span> Ajouter ici</button>`;
}

async function _achRenderJustified(catId, items, container, preset = {}) {
  const layout = _achBuildGalleryLayout(catId, items, container);
  _achGalleryCanvases.set(container, { catId, items: items.slice(), preset });
  const isAdmin = STATE.isAdmin;
  const canSort = isAdmin && _achCanManualSortCurrentGallery();
  const counts = new Map();
  if (canSort && catId === 'all') items.forEach(item => {
    const day = _achGalleryDay(item);
    counts.set(day, (counts.get(day) || 0) + 1);
  });
  container.style.height = `${layout.height}px`;
  container.style.setProperty('--ach-gap', `${layout.gap}px`);
  container.innerHTML = layout.cells.map(cell => {
    const item = cell.item, category = _achCategoryFor(item), selected = _achBulkSelected.has(item.id);
    const day = canSort && catId === 'all' ? _achGalleryDay(item) : '';
    const sortGroup = !canSort ? '' : catId === 'all'
      ? ((counts.get(day) || 0) > 1 ? day : '')
      : (items.length > 1 ? catId : '');
    return `<div class="ach-item${item.featured ? ' is-featured' : ''}${_achIsNew(item) ? ' is-new' : ''}${_achBulkMode ? ' is-bulk' : ''}${selected ? ' is-selected' : ''}${item.imageUrl ? '' : ' no-image'}" data-ach-id="${_esc(item.id)}"
      role="button" tabindex="0" data-ach-open-card aria-label="${_achBulkMode ? (selected ? 'Retirer' : 'Ajouter') : 'Ouvrir'} le Haut-Fait ${_esc(item.titre || 'Haut-Fait')}${item.featured ? ' · À la une' : ''}"
      aria-pressed="${_achBulkMode ? String(selected) : 'false'}"
      style="${_achGalleryCellStyle(cell)};--c:${category.color};--c-glow:${category.glow};--c-line:${category.line}"
      data-action="${_achBulkMode ? '_achToggleBulkSelection' : '_achOpenLightbox'}" data-id="${_esc(item.id)}"${sortGroup ? ` data-ach-sort-group="${_esc(sortGroup)}"` : ''}>${_achCardHTML(item, isAdmin, !!sortGroup)}</div>`;
  }).join('') + _achGalleryTailHtml(layout.tail, preset);
  _achInvalidateCardPositionCache();
}

function _achRefreshLoadedImageFrames(gallery, canvases) {
  const anchor = _achCaptureViewportAnchor();
  const focused = document.activeElement;
  for (const canvas of canvases) {
    if (!gallery.contains(canvas)) continue;
    const config = _achGalleryCanvases.get(canvas);
    if (!config) continue;
    const { catId, items, preset } = config;
    const layout = _achBuildGalleryLayout(catId, items, canvas);
    const cards = new Map([...canvas.children].filter(card => card.dataset.achId).map(card => [card.dataset.achId, card]));
    if (cards.size !== layout.cells.length || layout.cells.some(cell => !cards.has(cell.id))) continue;
    canvas.style.height = `${layout.height}px`;
    let cursor = canvas.firstElementChild;
    for (const cell of layout.cells) {
      const card = cards.get(cell.id);
      if (card !== cursor) canvas.insertBefore(card, cursor);
      cursor = card.nextElementSibling;
      card.style.width = `${cell.w}px`;
      card.style.height = `${cell.h}px`;
      card.style.left = `${cell.x}px`;
      card.style.top = `${cell.y}px`;
    }
    const tailButton = cursor?.matches('.ach-tail-add') ? cursor : null;
    if (STATE.isAdmin && layout.tail?.w >= 108) {
      if (tailButton) tailButton.style.cssText = _achGalleryCellStyle(layout.tail);
      else canvas.insertAdjacentHTML('beforeend', _achGalleryTailHtml(layout.tail, preset));
    } else tailButton?.remove();
  }
  _achInvalidateCardPositionCache();
  if (gallery.contains(focused) && document.activeElement !== focused) focused.focus({ preventScroll: true });
  _achRestoreViewportAnchor(anchor);
}

function _achMonthKey(item) {
  const timestamp = parseDate(item?.date);
  if (!timestamp) return 'sans-date';
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

function _achMonthLabel(key) {
  if (key === 'sans-date') return 'Sans date';
  const [year, month] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(new Date(year, month - 1, 1));
}

function _achChapterGroups(items) {
  if (STORE.group === 'none') return [{ key: 'all', items }];
  const groups = [], byKey = new Map();
  items.forEach(item => {
    const key = STORE.group === 'month' ? _achMonthKey(item) : (item.missionId || `interlude:${_achMonthKey(item)}`);
    let group = byKey.get(key);
    if (!group) { group = { key, items: [] }; byKey.set(key, group); groups.push(group); }
    group.items.push(item);
  });
  return groups;
}

function _achChapterHeaderHtml(group) {
  const mission = STORE.group === 'mission' && !group.key.startsWith('interlude:')
    ? (STORE.missions || []).find(item => item.id === group.key)
    : null;
  const title = STORE.group === 'month' ? _achMonthLabel(group.key) : (mission?.titre || 'Interlude');
  const dates = group.items.map(item => parseDate(item.date)).filter(Boolean).sort((a, b) => a - b);
  const range = STORE.group === 'month' ? '' : [...new Set([dates[0], dates.at(-1)])]
    .filter(Boolean).map(date => _formatDateFr(localDayKey(new Date(date)))).join(' — ');
  const label = [mission?.acte, range, fmtPlural(group.items.length, 'souvenir')].filter(Boolean).join(' · ');
  const contributorIds = [...new Set(group.items.flatMap(item => item.contributeurs || []))].slice(0, 5);
  const contributors = contributorIds.map(id => (STATE.characters || []).find(character => character.id === id)).filter(Boolean);
  return `<header class="ach-chapter-head">
    ${mission?.imageUrl ? `<img class="ach-chapter-art" src="${_esc(mission.imageUrl)}" loading="lazy" decoding="async" alt="">` : ''}
    <div class="ach-chapter-copy"><h2>${_esc(title)}</h2><p>${_esc(label)}</p></div>
    <div class="ach-chapter-avatars">${contributors.map(character => characterAvatarHtml(character, { className: 'ach-chapter-avatar' })).join('')}</div>
    ${STATE.isAdmin ? `<button type="button" class="ach-chapter-add" data-action="${mission ? '_achCreateForMission' : 'openAchievementModal'}"${mission ? ` data-mission-id="${_esc(mission.id)}"` : ''}>+ Ajouter</button>` : ''}
  </header>`;
}

// still (premier rendu seulement) : après ~24 cartes, rend les chapitres suivants
// par lots en rendant la main entre chaque, pour afficher vite le haut de page ;
// still() faux = un autre rendu a pris le relais → on s'arrête.
async function _achRenderGallerySections(items, root, { still = null } = {}) {
  const groups = _achChapterGroups(items);
  if (STORE.group === 'none') {
    root.className = 'ach-justified';
    await _achRenderJustified(STORE.filter || 'all', items, root);
    return;
  }
  root.className = 'ach-chapters';
  root.style.height = '';
  root.innerHTML = groups.map((group, index) => {
    return `<section class="ach-chapter" data-ach-chapter="${_esc(group.key)}">
      ${_achChapterHeaderHtml(group)}<div class="ach-justified ach-chapter-canvas" data-ach-chapter-canvas="${index}"></div>
    </section>`;
  }).join('');
  let rendered = 0;
  for (let index = 0; index < groups.length; index++) {
    if (still && rendered >= 24) {
      await new Promise(resolve => setTimeout(resolve));
      if (!still()) return;
    }
    const canvas = root.querySelector(`[data-ach-chapter-canvas="${index}"]`);
    if (canvas) {
      rendered += groups[index].items.length;
      const missionId = STORE.group === 'mission' && !groups[index].key.startsWith('interlude:') ? groups[index].key : '';
      const dated = groups[index].items.map(item => _toISO(item.date)).filter(Boolean).sort();
      await _achRenderJustified(STORE.filter || 'all', groups[index].items, canvas, { missionId, date: dated.at(-1) || _todayISO() });
    }
  }
}

function _achCanManualSortCurrentGallery() {
  if (STORE.view !== 'galerie' || _achBulkMode) return false;
  if ((STORE.filter || 'all') === 'all') return true;
  return STORE.group === 'none' && (STORE.missionFilter || 'all') === 'all'
    && !_achSelectedCharIds().length && !_normalize(STORE.search || '');
}

const _achGalleryDay = item => _toISO(item?.date) || 'sans-date';

function _achPatchVisibleCard(id, previousIds = [], previousRatio = 0) {
  if ((STORE.view || 'galerie') !== 'galerie') return false;
  const gallery=document.getElementById('ach-gallery');
  const card=gallery?.querySelector(`[data-ach-id="${CSS.escape(id)}"]`);
  const item=(STORE.items || []).find(entry=>entry.id===id);
  if (!gallery || !card || !item) return false;
  const canvasItems = _achGalleryCanvases.get(card.parentElement)?.items;
  const index = canvasItems?.findIndex(entry => entry.id === id);
  const before = canvasItems?.[index];
  // Un changement de chapitre, de date ou d'auteur modifie aussi les en-têtes et le rail.
  if (!before || before.date !== item.date || before.missionId !== item.missionId
    || before.imageUrl !== item.imageUrl || before.titre !== item.titre
    || (before.contributeurs || []).join(',') !== (item.contributeurs || []).join(',')) return false;

  const nextItems=_achFilteredItemsForCurrentState({ ordered:true });
  const nextIds=nextItems.map(entry=>entry.id);
  const sameOrder=previousIds.length===nextIds.length && previousIds.every((entry,index)=>entry===nextIds[index]);
  const nextRatio=Number(item.aspectRatio)||0;
  if (!sameOrder || Math.abs(nextRatio-(Number(previousRatio)||0))>.001) return false;

  const cat=_achCategoryFor(item);
  card.classList.toggle('no-image', !item.imageUrl);
  card.classList.toggle('is-new', _achIsNew(item));
  card.style.setProperty('--c',cat.color);
  card.style.setProperty('--c-glow',cat.glow);
  card.style.setProperty('--c-line',cat.line);
  card.innerHTML=_achCardHTML(item,STATE.isAdmin,card.hasAttribute('data-ach-sort-group'));
  _achHydrateLazyImages(card);
  if (index >= 0) canvasItems[index] = item;
  STORE.lightboxItems=Object.fromEntries((STATE.isAdmin ? STORE.items : STORE.items.filter(entry=>!entry.secret)).map(entry=>[entry.id,entry]));
  _achWatchClips();
  _refreshAchievementCounters();
  _achRenderControlsExtras();
  _achRenderedContentEl=document.getElementById('ach-content');
  _achLastRenderSignature=_achRenderSignature();
  return true;
}

async function _achRelayoutGallery() {
  const gallery=document.getElementById('ach-gallery');
  if (!gallery?.isConnected || (STORE.view || 'galerie') !== 'galerie' || document.body.classList.contains('ach-dragging')) return;
  const width=Math.round(gallery.clientWidth || 0);
  if (!width || Math.abs(width-_achObservedGalleryWidth)<2) return;
  _achObservedGalleryWidth=width;
  const anchor=_achCaptureViewportAnchor();
  _destroyAchievementSortables();
  gallery.classList.add('is-relayout');
  await _achRenderGallerySections(_achFilteredItemsForCurrentState({ ordered:true }), gallery);
  _achWarmCardPositionCache(gallery);
  _achInstallImageWarmup(gallery);
  _achWatchClips();
  setupAchievementsDnd(_achCanManualSortCurrentGallery() ? STORE.filter : null);
  requestAnimationFrame(()=>_achRestoreViewportAnchor(anchor));
}

function _achObserveGalleryResize(gallery, laidOutWidth = null) {
  _achDisconnectGalleryResize();
  _achImageWarmCleanup?.();
  _achImageWarmCleanup = null;
  if (!gallery || typeof ResizeObserver === 'undefined') return;
  // Référence = largeur de la mise en page réelle (sinon la largeur actuelle) :
  // le premier rappel de l'observateur rattrape un redimensionnement survenu avant.
  _achObservedGalleryWidth=laidOutWidth ?? Math.round(gallery.clientWidth || 0);
  _achGalleryResizeObserver=new ResizeObserver(entries=>{
    if (!gallery.isConnected) { _achDisconnectGalleryResize(); return; }
    const width=Math.round(entries[0]?.contentRect?.width || gallery.clientWidth || 0);
    if (!width || Math.abs(width-_achObservedGalleryWidth)<2) return;
    if (_achGalleryResizeTimer) clearTimeout(_achGalleryResizeTimer);
    _achGalleryResizeTimer=setTimeout(()=>{
      _achGalleryResizeTimer=null;
      void _achRelayoutGallery();
    },80);
  });
  _achGalleryResizeObserver.observe(gallery);
}

// ── parseDate helper ──────────────────────────────────────────────────────────
// Accepte plusieurs formats : "15 mars 2024", "15/03/2024", "15-03-2024",
// "2024-03-15" (ISO), "15.03.2024". Retourne le timestamp ms ou 0 si invalide.
const _MOIS = {
  janvier:0, fevrier:1, février:1, mars:2, avril:3, mai:4, juin:5,
  juillet:6, aout:7, août:7, septembre:8, octobre:9, novembre:10,
  decembre:11, décembre:11,
  // formes abrégées courantes
  janv:0, fevr:1, févr:1, juil:6, sept:8, oct:9, nov:10, dec:11, déc:11,
};
function parseDate(str) {
  if (!str) return 0;
  const s = String(str).trim();
  if (!s) return 0;

  // ISO yyyy-mm-dd (ou yyyy/mm/dd)
  let m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3]).getTime() || 0;

  // dd/mm/yyyy, dd-mm-yyyy, dd.mm.yyyy (français)
  m = s.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
  if (m) {
    let y = +m[3]; if (y < 100) y += 2000;
    return new Date(y, +m[2] - 1, +m[1]).getTime() || 0;
  }

  // "15 mars 2024" — mois en lettres (avec ou sans accent)
  m = s.match(/(\d{1,2})\s+([A-Za-zÀ-ÿ]+)\.?\s+(\d{2,4})/);
  if (m) {
    const moisKey = foldText(m[2]);
    const moisIdx = _MOIS[moisKey] ?? _MOIS[m[2].toLowerCase()];
    if (moisIdx == null) return 0;
    let y = +m[3]; if (y < 100) y += 2000;
    return new Date(y, moisIdx, +m[1]).getTime() || 0;
  }

  return 0;
}

// ── helpers date : ISO (stockage / input) vs FR (affichage) ──────────────────
function _todayISO() {
  return localDayKey();
}
function _achImageFormatLabel(width, height) {
  const ratio = Number(width) / Math.max(1, Number(height));
  if (!Number.isFinite(ratio) || ratio <= 0) return 'Format libre';
  const formats = [
    { ratio: 2 / 3, label: 'Portrait 2:3' },
    { ratio: 3 / 4, label: 'Portrait 3:4' },
    { ratio: 1, label: 'Carré 1:1' },
    { ratio: 4 / 3, label: 'Paysage 4:3' },
    { ratio: 3 / 2, label: 'Paysage 3:2' },
    { ratio: 16 / 9, label: 'Paysage 16:9' },
  ];
  const closest = formats.reduce((best, current) =>
    Math.abs(current.ratio - ratio) < Math.abs(best.ratio - ratio) ? current : best
  );
  if (Math.abs(closest.ratio - ratio) <= .09) return closest.label;
  return ratio < .9 ? 'Portrait' : ratio > 1.15 ? 'Paysage' : 'Format libre';
}
function _toISO(str) {
  const ts = parseDate(str);
  if (!ts) return '';
  return localDayKey(new Date(ts));
}
function _formatDateFr(str) {
  const ts = parseDate(str);
  if (!ts) return str ? String(str) : '';
  return new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

function _achMissionComparator(a, b) {
  return (a?.acte || '').localeCompare(b?.acte || '') ||
    (a?.ordre || 0) - (b?.ordre || 0) ||
    (a?.date || '').localeCompare(b?.date || '') ||
    (a?.titre || '').localeCompare(b?.titre || '');
}

function _achMissionContextHtml(missionFilter, count) {
  if (!missionFilter || missionFilter === 'all' || (STORE.view || 'galerie') === 'missions') return '';
  const mission = missionFilter === '__none' ? null : (STORE.missions || []).find(m => m.id === missionFilter);
  const isUnlinked = missionFilter === '__none' || !mission;
  const title = isUnlinked ? 'Sans mission liée' : mission.titre || 'Mission';
  const meta = [mission?.type === 'event' && 'Événement', mission?.acte, fmtPlural(count, 'souvenir')].filter(Boolean).join(' · ');
  const art = mission?.imageUrl
    ? `<img src="${_esc(mission.imageUrl)}" alt="">`
    : `<span>${isUnlinked ? '∅' : _trameIco(mission)}</span>`;
  return `<section class="ach-mission-context${isUnlinked ? ' is-unlinked' : ''}">
    <div class="ach-mission-context-art">${art}</div>
    <div class="ach-mission-context-main">
      <small>${_esc(meta)}</small>
      <strong>${_esc(title)}</strong>

    </div>
    <div class="ach-mission-context-actions">
      <button type="button" data-action="_achSetMissionFilter" data-mission-id="all">Tout revoir</button>
      ${mission ? `<button type="button" data-action="_achSetView" data-val="missions">Voir l’album</button>` : ''}
      ${mission ? `<button type="button" data-action="_achOpenMission" data-id="${_esc(mission.id)}">Trame</button>` : ''}
      ${STATE.isAdmin && mission ? `<button type="button" class="is-primary" data-action="_achCreateForMission" data-mission-id="${_esc(mission.id)}">Ajouter</button>` : ''}
    </div>
  </section>`;
}

function _renderMissionGroups(items) {
  const chars = sortCharactersForDisplay(STATE.characters || []);
  const missions = [...(STORE.missions || [])].sort(_achMissionComparator);
  const missionOrder = new Map(missions.map((m, index) => [m.id, index]));
  const missionsById = new Map(missions.map(m => [m.id, m]));
  const knownMissionIds = new Set(missions.map(m => m.id));
  const missionFilter = STORE.missionFilter || 'all';
  const isIsolated = missionFilter !== 'all';
  const buckets = new Map();

  items.forEach(item => {
    const key = item.missionId && knownMissionIds.has(item.missionId) ? item.missionId : '__none';
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(item);
  });

  const groups = [...buckets.entries()]
    .map(([key, list]) => ({
      key,
      mission: key === '__none' ? null : missionsById.get(key),
      items: _sortAchievementsByDate(list, true),
    }))
    .sort((a, b) => {
      if (a.key === '__none') return 1;
      if (b.key === '__none') return -1;
      const ia = missionOrder.has(a.key) ? missionOrder.get(a.key) : 9999;
      const ib = missionOrder.has(b.key) ? missionOrder.get(b.key) : 9999;
      if (ia !== ib) return ia - ib;
      return (a.mission?.titre || '').localeCompare(b.mission?.titre || '');
    });

  const groupContribs = (list) => {
    const counts = new Map();
    list.forEach(item => (item.contributeurs || []).forEach(id => counts.set(id, (counts.get(id) || 0) + 1)));
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([id, count]) => ({ char: chars.find(c => c.id === id), count }))
      .filter(x => x.char);
  };
  const thumbnail = (item) => {
    const title = _esc(item.titre || 'Haut-fait');
    const date = _esc(_formatDateFr(item.date));
    const label = [title, date, item.secret && 'Secret'].filter(Boolean).join(' · ');
    return `<button type="button" class="ach-album-photo${item.imageUrl ? '' : ' is-text'}" data-action="_achOpenLightbox" data-id="${_esc(item.id)}" aria-label="${label}" title="${label}">
      ${item.imageUrl ? `<img src="${_esc(item.imageUrl)}" loading="lazy" decoding="async" alt="">` : ''}${clipBadge(item)}
      ${item.secret ? '<span class="ach-album-secret">Secret</span>' : ''}
      <span class="ach-album-caption"><b>${title}</b>${date ? `<small>${date}</small>` : ''}</span>
    </button>`;
  };

  return `${isIsolated ? '<div class="ach-mission-return"><button type="button" data-action="_achSetMissionFilter" data-mission-id="all">← Toutes les missions</button></div>' : ''}
  <div class="ach-mission-board${isIsolated ? ' is-expanded' : ''}">
    ${groups.map(group => {
      const { mission, items: list } = group;
      const title = _esc(mission?.titre || 'Sans mission liée');
      const actionId = _esc(group.key);
      const contributors = groupContribs(list);
      const meta = [mission?.acte, mission?.type === 'event' && 'Événement', _formatDateFr(list[0]?.date)].filter(Boolean);
      const counts = new Map();
      for (const item of list) {
        const { id } = _achCategoryFor(item);
        counts.set(id, (counts.get(id) || 0) + 1);
      }
      const categories = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([id, n]) => {
        const cat = _achCategoryFor({ categorie: id });
        return `<span style="--c:${_esc(cat.color)}">${_esc(cat.label)} ${n}</span>`;
      }).join('');
      const visible = isIsolated ? list : list.slice(0, 5);
      const amount = `${list.length} haut${list.length > 1 ? 's-faits' : '-fait'}`;
      return `<article class="ach-mission-group" data-album-id="${actionId}">
        <header class="ach-album-head">
          ${mission?.imageUrl ? `<img src="${_esc(mission.imageUrl)}" alt="" loading="lazy" decoding="async">` : ''}
          <div class="ach-album-name">
            ${meta.length ? `<small>${_esc(meta.join(' · '))}</small>` : ''}
            <h3>${mission ? `<button type="button" title="Ouvrir cette mission dans la Trame" data-action="_achOpenMission" data-id="${actionId}">${title} <span aria-hidden="true">↗</span></button>` : title}</h3>
          </div>
          ${STATE.isAdmin && mission ? `<button type="button" class="ach-album-add" data-action="_achCreateForMission" data-mission-id="${actionId}" title="Ajouter un haut-fait à cette mission" aria-label="Ajouter un haut-fait à ${title}">+</button>` : ''}
        </header>
        <div class="ach-album-strip" data-count="${visible.length}">${visible.map(thumbnail).join('')}</div>
        <footer class="ach-album-meta">
          ${contributors.length ? `<div class="ach-album-party">${contributors.map(({char, count}) => characterAvatarHtml(char, {
            tag: 'span', className: 'ach-mission-group-avatar', border: '2px solid var(--surface-1)',
            background: 'var(--surface-3)', color: 'var(--text)', title: `${char.nom || 'Personnage'} · ${count}`,
          })).join('')}</div>` : ''}
          <div class="ach-album-tags">${categories}</div>
          ${isIsolated ? `<span>${amount}</span>` : `<button type="button" data-action="_achSetMissionFilter" data-mission-id="${actionId}">${list.length > 1 ? 'Voir les' : 'Voir le'} ${list.length > 1 ? amount : 'haut-fait'} →</button>`}
        </footer>
      </article>`;
    }).join('')}
  </div>`;
}

// ── Barre additionnelle : chips par perso + sens timeline ────────────────────
function _achRenderControlsExtras() {
  // Les filtres avancés appartiennent à la ligne 2 du bandeau. Le fallback
  // conserve la compatibilité avec un shell mis en cache pendant une navigation.
  const root = document.getElementById('ach-controls-extra') || document.querySelector('.hall-content');
  if (!root) return;
  const popup = root.closest('.hall-filter-pop');
  if (popup) {
    const count = _achSelectedCharIds().length + Number(STORE.missionFilter !== 'all');
    const badge = popup.querySelector('[data-hall-active]');
    badge.textContent = String(count);
    badge.hidden = !count;
    popup.hidden = !count && !STORE.items.length && !(STATE.characters || []).length;
    // Pas de récopie de tous les portraits au moindre caractère saisi.
    if (!popup.open) return;
  }
  let bar = document.getElementById('ach-extra-bar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'ach-extra-bar';
    bar.className = 'ach-extra-bar';
    root.insertBefore(bar, root.firstChild);
  }

  // Filtre perso : seulement ceux qui ont au moins 1 HF visible pour l'utilisateur.
  const all = STORE.items || [];
  const visible = STATE.isAdmin ? all : all.filter(a => !a.secret);
  const counts = new Map();
  visible.forEach(a => (a.contributeurs || []).forEach(cid => counts.set(cid, (counts.get(cid)||0)+1)));
  const chars = sortCharactersForDisplay(STATE.characters || [])
    .filter(c => c?.id)
    .sort((a, b) => (counts.get(b.id) || 0) - (counts.get(a.id) || 0) || (a.nom || '').localeCompare(b.nom || ''));
  const CHAR_COLS = ['#4f8cff','#22c38e','#e8b84b','#ff6b6b','#b47fff','#f59e0b'];
  const charColor = (c) => CHAR_COLS[(c?.nom?.charCodeAt(0) || 0) % CHAR_COLS.length];
  const selectedIds = _achSelectedCharIds();
  const selectedSet = new Set(selectedIds);
  const selectedChars = chars.filter(c => selectedSet.has(c.id));
  const myChars = getMyCharacters(chars, STATE.user?.uid).filter(c => c?.id);
  const myCharIds = myChars.map(c => c.id);
  const myCharsActive = myCharIds.length > 0 && selectedIds.length === myCharIds.length && myCharIds.every(id => selectedSet.has(id));
  const matchMode = selectedIds.length > 1 ? (STORE.charMatchMode || 'any') : 'any';
  const filterLabel = selectedChars.length === 1
    ? selectedChars[0].nom
    : selectedChars.length > 1
      ? `${selectedChars.length} personnages`
      : 'Tous les personnages';
  let missionFilter = STORE.missionFilter || 'all';
  if (missionFilter !== 'all' && missionFilter !== '__none' && !(STORE.missions || []).some(m => m.id === missionFilter)) {
    STORE.missionFilter = '__none';
    missionFilter = '__none';
  }
  const missionBase = visible
    .filter(item => (STORE.filter || 'all') === 'all' || (item.categorie || _achDefaultCategoryId()) === STORE.filter)
    .filter(item => !selectedIds.length || _achMatchesCharSelection(item, selectedIds))
    .filter(item => {
      const s = _normalize(STORE.search || '');
      return !s || _achSearchHaystack(item).includes(s);
    });
  const missionCounts = new Map();
  const knownMissionIds = new Set((STORE.missions || []).map(m => m.id));
  let noMissionCount = 0;
  missionBase.forEach(item => {
    if (item.missionId && knownMissionIds.has(item.missionId)) missionCounts.set(item.missionId, (missionCounts.get(item.missionId) || 0) + 1);
    else noMissionCount += 1;
  });
  const missionOptions = (STORE.missions || [])
    .filter(m => missionCounts.get(m.id) || m.id === missionFilter)
    .sort((a, b) =>
      (a.acte || '').localeCompare(b.acte || '') ||
      (a.ordre || 0) - (b.ordre || 0) ||
      (a.date || '').localeCompare(b.date || '') ||
      (a.titre || '').localeCompare(b.titre || ''));
  const missionLabel = _achMissionFilterLabel();
  const activeMission = missionFilter !== 'all' && missionFilter !== '__none'
    ? (STORE.missions || []).find(m => m.id === missionFilter)
    : null;
  let previousAct = null;
  const missionOptionsHtml = missionOptions.map(m => {
    const count = missionCounts.get(m.id) || 0;
    const active = missionFilter === m.id;
    const act = m.acte || 'Hors Trame';
    const separator = act !== previousAct ? `<div class="ach-mission-act">${_esc(act)}</div>` : '';
    previousAct = act;
    const searchValue = _normalize([m.titre, m.acte, m.date, m.type === 'event' ? 'événement' : 'mission'].filter(Boolean).join(' '));
    return `${separator}<button type="button" class="ach-mission-option${active ? ' active' : ''}${count ? '' : ' is-empty'}" data-ach-option-search="${_esc(searchValue)}" aria-pressed="${active}" data-action="_achSetMissionFilter" data-mission-id="${_esc(m.id)}">
      ${_achMissionThumbHtml(m, 'ach-mission-option-art')}
      <span class="ach-mission-option-main"><b>${_esc(m.titre || 'Mission')}</b>${m.date ? `<small>${_esc(m.date)}</small>` : ''}</span>
      <span class="ach-mission-option-count">${count}</span>
    </button>`;
  }).join('');
  const missionFilterHtml = (missionOptions.length || noMissionCount || missionFilter !== 'all') ? `
    <section class="ach-mission-filter" aria-label="Filtrer les hauts-faits par mission">
      <details class="ach-mission-picker" name="hall-scope">
        <summary class="ach-mission-summary">
          ${activeMission ? _achMissionThumbHtml(activeMission, 'ach-mission-summary-art') : '<svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-book"/></svg>'}
          <span class="ach-mission-summary-copy">
            <b>${_esc(missionLabel)}</b>
          </span>
          <span class="ach-mission-chevron">⌄</span>
        </summary>
        <div class="ach-mission-menu">
          ${missionOptions.length > 5 ? `<label class="ach-mission-search">
            <input type="search" aria-label="Rechercher une mission" placeholder="Rechercher une mission…" data-input="_achFilterOptions" autocomplete="off">
          </label>` : ''}
          <button type="button" class="ach-mission-option${missionFilter === 'all' ? ' active' : ''}" data-action="_achSetMissionFilter" data-mission-id="all">
            <span class="ach-mission-option-icon">✦</span>
            <span class="ach-mission-option-main"><b>Toutes les missions</b></span>
            <span class="ach-mission-option-count">${missionBase.length}</span>
          </button>
          ${noMissionCount || missionFilter === '__none' ? `<button type="button" class="ach-mission-option${missionFilter === '__none' ? ' active' : ''}" data-action="_achSetMissionFilter" data-mission-id="__none">
            <span class="ach-mission-option-icon">∅</span>
            <span class="ach-mission-option-main"><b>Sans mission liée</b></span>
            <span class="ach-mission-option-count">${noMissionCount}</span>
          </button>` : ''}
          ${missionOptionsHtml}
          <div class="ach-mission-search-empty" hidden>Aucune mission trouvée.</div>
        </div>
      </details>
    </section>` : '';
  const selectedPreview = selectedChars.slice(0, 4).map(c => {
    const col = charColor(c);
    return characterAvatarHtml(c, {
      tag: 'span',
      className: 'ach-player-picker-av',
      border: 'none',
      background: 'transparent',
      color: col,
      fallbackStyle: "font-family:'Cinzel',serif;font-weight:700",
    });
  }).join('');

  const charChips = chars.length ? `
    <section class="ach-player-filter" aria-label="Filtrer les hauts-faits par joueur">
      <details class="ach-player-picker" name="hall-scope"${STORE.charPickerOpen ? ' open' : ''}>
        <summary class="ach-player-picker-summary">
          ${selectedPreview
            ? `<span class="ach-player-picker-stack">${selectedPreview}${selectedChars.length > 4 ? `<span class="ach-player-picker-more">+${selectedChars.length - 4}</span>` : ''}</span>`
            : '<svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-users"/></svg>'}
          <span class="ach-player-picker-copy">
            <strong>${selectedChars.length ? _esc(filterLabel) : 'Personnages'}</strong>
          </span>
          <span class="ach-player-picker-chevron">⌄</span>
        </summary>
        <div class="ach-player-menu">
          <div class="ach-player-menu-tools">
            ${chars.length > 6 ? `<label class="ach-mission-search">
              <input type="search" aria-label="Rechercher un personnage" placeholder="Rechercher un personnage…" data-input="_achFilterOptions" autocomplete="off">
            </label>` : ''}
            <div class="ach-player-shortcuts">
              <button type="button" class="ach-player-clear${!selectedIds.length ? ' active' : ''}"
                data-action="_achClearCharFilters" title="Afficher tous les personnages">
                Tous
              </button>
              ${myCharIds.length ? `<button type="button" class="ach-player-mine${myCharsActive ? ' active' : ''}"
                data-action="_achSelectMyCharacters" title="Sélectionner les personnages de mon compte">
                Mes personnages <span>${myCharIds.length}</span>
              </button>` : ''}
            </div>
            ${selectedIds.length > 1 ? `
              <div class="ach-player-mode" aria-label="Mode de filtre">
                <button type="button" class="${matchMode === 'any' ? 'active' : ''}" data-action="_achSetCharMatchMode" data-mode="any">
                  Chacun
                </button>
                <button type="button" class="${matchMode === 'shared' ? 'active' : ''}" data-action="_achSetCharMatchMode" data-mode="shared">
                  Ensemble
                </button>
              </div>` : ''}
          </div>
          ${chars.map(c => {
            const col = charColor(c);
            const isOn = selectedSet.has(c.id);
            const count = counts.get(c.id) || 0;
            return `<button type="button" class="ach-player-option${isOn?' active':''}${count ? '' : ' is-empty'}" data-charid="${_esc(c.id)}"
            data-ach-option-search="${_esc(_normalize(c.nom || ''))}" aria-pressed="${isOn}" data-action="_achToggleCharFilter"
            title="${_esc(c.nom || '?')} · ${fmtPlural(count,'souvenir')}">
            ${characterAvatarHtml(c, {
              tag: 'span',
              className: 'ach-player-option-av',
              border: 'none',
              background: 'transparent',
              color: col,
              fallbackStyle: "font-family:'Cinzel',serif;font-weight:700",
            })}
            <span class="ach-player-option-main">
              <strong>${_esc(c.nom||'?')}</strong>
            </span>
            <span class="ach-player-option-count">${count}</span>
            <span class="ach-player-option-check" aria-hidden="true">${isOn ? '✓' : ''}</span>
          </button>`;
          }).join('')}
          ${chars.length > 6 ? '<div class="ach-mission-search-empty" hidden>Aucun personnage trouvé.</div>' : ''}
        </div>
      </details>
    </section>` : '';

  const hasActiveFilters = (STORE.filter || 'all') !== 'all' ||
    missionFilter !== 'all' ||
    selectedIds.length > 0 ||
    !!(STORE.search || '').trim();
  const resetBtn = hasActiveFilters ? `
    <button class="ach-reset-filters" type="button" data-action="_achResetFilters" title="Réinitialiser tous les filtres">
      Réinitialiser
    </button>` : '';
  const actionsHtml = resetBtn ? `<div class="ach-extra-actions">${resetBtn}</div>` : '';

  const before = bar.querySelector('.ach-player-menu')?.scrollTop || 0;
  const query = STORE.charPickerOpen && bar.querySelector('.ach-player-menu input')?.value;
  const focused = document.activeElement?.closest?.('.ach-player-option')?.dataset.charid;
  bar.innerHTML = charChips + missionFilterHtml + actionsHtml;
  bar.style.display = (missionFilterHtml || charChips || actionsHtml) ? 'flex' : 'none';
  const playerMenu = bar.querySelector('.ach-player-menu');
  if (playerMenu && STORE.charPickerOpen) {
    const input = playerMenu.querySelector('input');
    if (query && input) {
      input.value = query;
      _achFilterOptions(query, input);
    }
    playerMenu.scrollTop = before;
    if (focused) playerMenu.querySelector(`[data-charid="${CSS.escape(focused)}"]`)?.focus({ preventScroll:true });
  }
}

function _achNewBannerHtml(items) {
  const fresh = items.filter(_achIsNew);
  if (!fresh.length) return '';
  const first = fresh[0], mission = _missionFor(first);
  const previews = fresh.slice(0, 4).map(item => {
    const category = _achCategoryFor(item);
    return `<span>${item.imageUrl ? `<img src="${_esc(item.imageUrl)}" alt="">` : _esc(item.emoji || category.emoji)}</span>`;
  }).join('');
  return `<aside class="ach-new-banner"><div class="ach-new-stack">${previews}</div><div class="ach-new-copy"><strong>${fresh.length} nouveau${fresh.length > 1 ? 'x' : ''} haut${fresh.length > 1 ? 's' : ''}-fait${fresh.length > 1 ? 's' : ''}</strong><small> depuis ta dernière visite${mission?.titre ? ` · ${_esc(mission.titre)}` : ''}</small></div><button type="button" data-action="_achShowNew" data-id="${_esc(first.id)}">Voir</button><button type="button" data-action="_achMarkSeen">Marquer comme vus</button></aside>`;
}

function _achDisposeChronicle() {
  _achChronicle?.dispose();
  _achChronicle = _achChronicleModel = _achChronicleCrumb = null;
  _achChronicleChapterById.clear();
  if (_achChronicleDropTarget) {
    _achChronicleDropTarget.closest('.hall-root')?.classList.remove('ach-drop-active', 'ach-drop-on-session');
    _achDropSession(null);
  }
}

function _achRenderChronicle(content, all, filtered, hasFilters, bulkBar) {
  const model = buildChronicle(all, STORE.missions, {
    desc: STORE.timelineDesc, isAdmin: STATE.isAdmin, filteredIds: new Set(filtered.map(item => item.id)),
    toDate: item => /^\d{4}-\d{2}-\d{2}$/.test(item.date || '') ? item.date : _toISO(item.date),
  });
  _achChronicleModel = model;
  const ordered = model.visible.flatMap(s => s.shown);
  for (const s of model.visible) for (const item of s.shown) _achChronicleChapterById.set(item.id, s.chapter);
  const root = content.closest('.hall-root');
  const animate = !content.querySelector('.cr');
  const view = renderChronicle(model, {
    categories: ACH_CATS, categoryFor: _achCategoryFor, isNew: _achIsNew, characters: STATE.characters || [],
    isAdmin: STATE.isAdmin, bulk: _achBulkMode, selected: _achBulkSelected, search: STORE.search,
    hasFilters, desc: STORE.timelineDesc, mode: STORE.timelineMode,
    news: _achNewBannerHtml(ordered), bulkBar, animate,
  });
  const compact = root.querySelector('.ach-chronicle-compact');
  compact.innerHTML = view.compact;
  content.innerHTML = view.html;
  root.querySelector('.hall-command-title small').textContent =
    `${model.sessions.length} séance${model.sessions.length === 1 ? '' : 's'}${model.months ? ` · ${model.months} mois` : ''}`;
  root.querySelectorAll('[data-ach-chronicle-mode]').forEach(btn => {
    const active = btn.dataset.achChronicleMode === STORE.timelineMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  const order = root.querySelector('[data-action="_achToggleTimelineDir"]');
  order.textContent = STORE.timelineDesc ? '↓ Plus récents d’abord' : '↑ Plus anciens d’abord';
  order.setAttribute('aria-pressed', String(STORE.timelineDesc));
  _achChronicle = bindChronicle(content, compact, model, {
    getScroll: _achScrollMetrics,
    getInset: () => matchMedia('(min-width:900px)').matches && model.dated.length ? 100 : 56,
    categoryFor: _achCategoryFor,
    onCurrent: current => { _achChronicleCrumb = current; _achUpdateMiniBar(null); },
  });
}

function _achRailKey(item) {
  return STORE.group === 'mission' ? (item.missionId || 'interlude') : _achMonthKey(item);
}

function _achRailHtml(items) {
  if (!items.length) return '';
  const markers = [], seen = new Set();
  let previousBand = '';
  items.forEach(item => {
    const key = _achRailKey(item);
    if (seen.has(key)) return;
    seen.add(key);
    const mission = _missionFor(item);
    const timestamp = parseDate(item?.date);
    const year = timestamp ? String(new Date(timestamp).getFullYear()) : '';
    const band = STORE.group === 'mission' ? (mission?.acte || 'Hors Trame') : year;
    const showBand = !!band && band !== previousBand;
    previousBand = band || previousBand;
    const month = _achMonthLabel(_achMonthKey(item));
    const label = STORE.group === 'mission'
      ? [mission?.acte, mission?.titre || 'Interlude'].filter(Boolean).join(' · ')
      : STORE.group === 'none'
        ? [month, mission?.titre].filter(Boolean).join(' · ')
        : month;
    markers.push({
      item,
      label,
      fresh: _achIsNew(item),
      band,
      showBand,
    });
  });
  const denominator = Math.max(1, markers.length - 1);
  return `<nav class="ach-rail" aria-label="Frise de navigation">
    <div class="ach-rail-track" style="--tick-height:${100 / denominator}%" aria-label="Faire défiler la fresque">
      <div class="ach-rail-line"></div><div class="ach-rail-thumb"></div>
      ${markers.map((marker, index) => {
        const position = index / denominator * 100;
        const category = _achCategoryFor(marker.item);
        const art = marker.item.imageUrl
          ? `<span class="ach-rail-tip-art"><img ${_achImgSrcAttr(marker.item.imageUrl)} alt=""></span>`
          : `<span class="ach-rail-tip-art">${_esc(marker.item.emoji || category.emoji)}</span>`;
        return `${marker.showBand ? `<b class="ach-rail-year" style="--rail-y:${position}%">${_esc(marker.band)}</b>` : ''}<button type="button" class="${marker.showBand ? 'is-band ' : ''}${marker.fresh ? 'is-new' : ''}" style="--rail-y:${position}%" data-action="_achRailJump" data-id="${_esc(marker.item.id)}" data-ach-rail-id="${_esc(marker.item.id)}" data-rail-key="${_esc(_achRailKey(marker.item))}" aria-label="${_esc(marker.label)}"><span class="ach-rail-tick"></span><em class="ach-rail-tip">${art}<span><small>${_esc(marker.band)}</small><b>${_esc(marker.label)}</b></span></em></button>`;
      }).join('')}
    </div>
  </nav>`;
}

function _achSummaryLabel(items) {
  let first = Infinity, last = -Infinity;
  for (const item of items) {
    const timestamp = parseDate(item.date);
    if (!timestamp) continue;
    const date = new Date(timestamp);
    const month = date.getFullYear() * 12 + date.getMonth();
    first = Math.min(month, first);
    last = Math.max(month, last);
  }
  return fmtPlural(items.length, 'souvenir') + (last >= first ? ` · ${last - first + 1} mois` : '');
}

function _achEndHtml(items, label) {
  const characters = new Set(items.flatMap(item => item.contributeurs || [])).size;
  const filtered = (STORE.filter || 'all') !== 'all' || (STORE.missionFilter || 'all') !== 'all' || _achSelectedCharIds().length || !!(STORE.search || '').trim();
  const reverse = (STORE.filter || 'all') === 'all' && STORE.galleryOrder === 'desc';
  return `<footer class="ach-fresque-end"><strong>${reverse ? 'Tout a commencé ici' : 'À suivre…'}</strong><p>${label}${characters ? ` · ${fmtPlural(characters, 'personnage')}` : ''}</p><div>${STATE.isAdmin && !reverse ? '<button type="button" class="is-primary" data-action="openAchievementModal">+ Ajouter la suite</button>' : ''}${filtered ? '<button type="button" data-action="_achResetFilters">Voir toute la galerie</button>' : ''}<button type="button" data-action="_achScrollTop">Revenir au début</button></div></footer>`;
}

// ── Rendu du contenu (filtre + vue) ──────────────────────────────────────────
async function _achRenderContent({ force=false } = {}) {
  const contentEl = document.getElementById('ach-content');
  if (!contentEl) return;
  const knownIds = new Set((STORE.items || []).map(item => item.id));
  [..._achBulkSelected].forEach(id => { if (!knownIds.has(id)) _achBulkSelected.delete(id); });
  const signature=_achRenderSignature();
  if (!force && _achRenderedContentEl===contentEl && _achLastRenderSignature===signature) return;
  const renderEpoch = ++_achRenderEpoch;
  _achRenderedContentEl=contentEl;
  _achLastRenderSignature=signature;
  _destroyAchievementSortables();
  _achDisconnectGalleryResize();
  _refreshAchievementCounters();
  _achRenderControlsExtras();

  const all        = STORE.items || [];
  const filter     = STORE.filter || 'all';
  const orderButton = document.querySelector('[data-ach-order]');
  if (orderButton) orderButton.hidden = filter !== 'all';
  let missionFilter = STORE.missionFilter || 'all';
  if (missionFilter !== 'all' && missionFilter !== '__none' && !(STORE.missions || []).some(m => m.id === missionFilter)) {
    STORE.missionFilter = '__none';
    missionFilter = '__none';
  }
  const selectedCharIds = _achSelectedCharIds();
  const search     = _normalize(STORE.search || '');   // minuscules + sans accents
  const isAdmin    = STATE.isAdmin;

  // 1. Filtre secret (joueurs ne voient pas les HF secrets)
  let filtered = isAdmin ? all : all.filter(a => !a.secret);
  // 2. Filtre catégorie
  if (filter !== 'all') filtered = filtered.filter(a => (a.categorie || _achDefaultCategoryId()) === filter);
  if (missionFilter !== 'all') {
    const knownMissionIds = new Set((STORE.missions || []).map(m => m.id));
    filtered = filtered.filter(a => missionFilter === '__none'
      ? !a.missionId || !knownMissionIds.has(a.missionId)
      : a.missionId === missionFilter);
  }
  // 3. Filtre par perso contributeur
  if (selectedCharIds.length) filtered = filtered.filter(a => _achMatchesCharSelection(a, selectedCharIds));
  // 4. Recherche
  if (search) {
    filtered = filtered.filter(a => _achSearchHaystack(a).includes(search));
  }

  // Map lightbox (limitée aussi pour les joueurs : pas d'ouverture d'un HF secret)
  const visibleForLightbox = isAdmin ? all : all.filter(a => !a.secret);
  STORE.lightboxItems = Object.fromEntries(visibleForLightbox.map(a => [a.id, a]));
  const missionContextHtml = _achMissionContextHtml(missionFilter, filtered.length);
  const bulkBarHtml = _achBulkBarHtml(filtered);
  const hall = contentEl.closest('.hall-root');
  const chronicle = STORE.view === 'timeline';
  hall.classList.toggle('is-chronicle', chronicle);
  const displayMenu = hall.querySelector('.hall-display-pop');
  if (displayMenu) displayMenu.hidden = STORE.view === 'missions';
  const sortHelp = hall.querySelector('.hall-sort-help');
  if (sortHelp) sortHelp.hidden = true;
  _achDisposeChronicle();
  _achRailCleanup?.();
  _achRailCleanup = null;
  _achImageWarmCleanup?.();
  _achImageWarmCleanup = null;
  _achClipCleanup?.(); _achClipCleanup = null;
  if (chronicle) {
    _achRenderChronicle(contentEl, all, filtered, filter !== 'all' || missionFilter !== 'all' || selectedCharIds.length > 0 || !!search, bulkBarHtml);
    _achWatchClips();
    return;
  }
  hall.querySelector('.ach-chronicle-compact').replaceChildren();
  const subtitle = hall.querySelector('.hall-command-title small');
  const summary = _achSummaryLabel(filtered);
  subtitle.textContent = summary;

  if (!filtered.length) {
    const catDef = ACH_CATS.find(c => c.id === filter);
    const selectedNames = selectedCharIds
      .map(id => (STATE.characters || []).find(c => c.id === id)?.nom)
      .filter(Boolean);
    const charName = selectedNames.length === 1
      ? selectedNames[0]
      : selectedNames.length > 1
        ? ((STORE.charMatchMode || 'any') === 'shared'
          ? `ces ${selectedNames.length} personnages ensemble`
          : `${selectedNames.length} personnages sélectionnés`)
        : null;
    const missionName = missionFilter !== 'all' ? _achMissionFilterLabel() : null;
    let title = 'Aucun haut-fait';
    let sub = STATE.isAdmin ? 'Ajoutez le premier !' : '';
    if (search) { title = 'Aucun résultat'; sub = `pour « ${_esc((STORE.search || '').trim())} »`; }
    else if (missionName) { title = 'Aucun haut-fait'; sub = `pour « ${_esc(missionName)} »`; }
    else if (charName) { title = `Aucun haut-fait`; sub = `pour « ${_esc(charName)} »`; }
    const hasActiveFilters = filter !== 'all' || missionFilter !== 'all' || selectedCharIds.length > 0 || !!search;
    const resetAction = hasActiveFilters
      ? `<button type="button" class="btn btn-outline btn-sm" data-action="_achResetFilters">Réinitialiser les filtres</button>`
      : '';
    const createAction = STATE.isAdmin && !search
      ? `<button type="button" class="btn btn-gold btn-sm" data-action="openAchievementModal">＋ Créer un haut-fait</button>`
      : '';
    contentEl.innerHTML = `
      ${missionContextHtml}
      ${bulkBarHtml}
      <div class="hall-empty">
        <div class="hall-empty-icon">${catDef?.emoji || '🏆'}</div>
        <div class="hall-empty-title">${title}</div>
        <div class="hall-empty-sub">${sub}</div>
        ${(resetAction || createAction) ? `<div class="hall-empty-actions">${resetAction}${createAction}</div>` : ''}
      </div>`;
    _achUpdateMiniBar();
    return;
  }

  if ((STORE.view || 'galerie') === 'missions') {
    contentEl.innerHTML = _renderMissionGroups(filtered);
    _achWatchClips();
    setupAchievementsDnd(null);
    _achUpdateMiniBar();
    return;
  }

  if (filter === 'all') filtered = _sortAchievementsByDate(filtered, STORE.galleryOrder === 'desc');

  // Galerie justified
  const canManualSort = !_achBulkMode && _achCanManualSortCurrentGallery();
  const galleryEl = document.createElement('div');
  galleryEl.id        = 'ach-gallery';
  galleryEl.className = 'ach-justified';
  const canSortSameDate = filter === 'all' && canManualSort && _achChapterGroups(filtered).some(({ items }) =>
    new Set(items.map(_achGalleryDay)).size < items.length
  );
  if (sortHelp && isAdmin && canManualSort && (filter === 'all' ? canSortSameDate : filtered.length > 1)) {
    sortHelp.hidden = false;
    sortHelp.textContent = filter === 'all'
      ? 'À date égale, utilise la poignée sur chaque image pour changer sa place.'
      : 'Utilise les poignées des images pour modifier l’ordre de cette catégorie.';
  }
  contentEl.innerHTML = missionContextHtml + bulkBarHtml + _achNewBannerHtml(filtered);
  contentEl.appendChild(galleryEl);

  // Largeur au début du rendu par lots : si la fenêtre change pendant les lots,
  // l'observateur la compare à celle-ci et relance la mise en page.
  const layoutWidth = Math.round(galleryEl.clientWidth || 0);
  await _achRenderGallerySections(filtered, galleryEl, {
    still: () => renderEpoch === _achRenderEpoch && document.contains(galleryEl),
  });
  if (renderEpoch !== _achRenderEpoch || !document.contains(galleryEl) || contentEl !== document.getElementById('ach-content')) return;
  setupAchievementsDnd(canManualSort ? filter : null);
  _achObserveGalleryResize(galleryEl, layoutWidth);
  _achWarmCardPositionCache(galleryEl);
  _achInstallImageWarmup(galleryEl);
  _achWatchClips();
  contentEl.insertAdjacentHTML('beforeend', _achEndHtml(filtered, summary) + _achRailHtml(filtered));
  _achBindRail();
  _achUpdateMiniBar();
  _achLastRenderSignature=_achRenderSignature();
}

// ── Actions état (appelées depuis les boutons HTML) ───────────────────────────
function _achRenderContentPreserveViewport(options = {}, capturedAnchor = null) {
  const anchor=capturedAnchor || _achCaptureViewportAnchor();
  const rendered = _achRenderContent(options);
  Promise.resolve(rendered).finally(() => {
    _achRestoreViewportAnchorAfterFrame(anchor);
  });
  return rendered;
}

function _achSetFilter(filter) {
  STORE.filter = filter;
  document.querySelectorAll('.hall-filter-card').forEach(el => {
    const active = el.dataset.filter === filter;
    el.classList.toggle('active', active);
    el.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  _achRenderContentPreserveViewport();
};
function _achSetView(view, { syncRoute = true } = {}) {
  if (!['galerie', 'timeline', 'missions'].includes(view)) return;
  const changesScrollHost = view !== STORE.view && (view === 'timeline' || STORE.view === 'timeline');
  if (changesScrollHost) {
    // Les coordonnées d'une carte de Galerie n'ont pas de sens dans le récit.
    // Changer de vue ouvre son bandeau, tandis que les actions dans la vue gardent l'ancre.
    _achCurrentScrollHost()?.scrollTo({ top: 0, behavior: 'instant' });
  }
  if (view === 'missions' && _achBulkMode) {
    _achBulkMode = false;
    _achBulkSelected.clear();
    _achSyncBulkToggle();
  }
  STORE.view = view;
  _achSavePreferences();
  if (syncRoute) setRouteSub('achievements', view);
  document.querySelectorAll('.view-tab').forEach((btn) => {
    const active = btn.dataset.val === view;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  if (changesScrollHost) {
    const render = _achRenderContent();
    document.getElementById('main-content')?.scrollTo({ top: 0, behavior: 'instant' });
    document.scrollingElement?.scrollTo({ top: 0, behavior: 'instant' });
    _achInstallScrollUi();
    return render;
  }
  return _achRenderContentPreserveViewport();
};
function _achSetGroup(group) {
  if (!['none', 'mission', 'month'].includes(group)) return;
  STORE.group = group;
  _achSavePreferences();
  document.querySelectorAll('[data-ach-group]').forEach(btn => btn.classList.toggle('active', btn.dataset.achGroup === group));
  _achRenderContentPreserveViewport({ force: true });
}
function _achSetDensity(density) {
  if (!['s', 'm', 'l'].includes(density)) return;
  STORE.density = density;
  _achSavePreferences();
  document.querySelectorAll('[data-ach-density]').forEach(btn => btn.classList.toggle('active', btn.dataset.achDensity === density));
  _achRenderContentPreserveViewport({ force: true });
}
function _achSetGalleryOrder(order) {
  STORE.galleryOrder = order === 'desc' ? 'desc' : 'asc';
  _achSavePreferences();
  document.querySelectorAll('[data-ach-order]').forEach(btn => {
    btn.dataset.achOrder = STORE.galleryOrder === 'desc' ? 'asc' : 'desc';
    btn.classList.toggle('active', STORE.galleryOrder === 'desc');
    btn.setAttribute('aria-pressed', String(STORE.galleryOrder === 'desc'));
    btn.textContent = STORE.galleryOrder === 'desc' ? '↓ Plus récents d’abord' : '↑ Plus anciens d’abord';
  });
  _achRenderContentPreserveViewport({ force: true });
}
function _achFlashCard(id) {
  const card = document.querySelector(`[data-ach-id="${CSS.escape(id || '')}"]`);
  if (!card) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  card.scrollIntoView({ block: 'center', behavior: reduced ? 'instant' : 'smooth' });
  card.classList.remove('ach-flash');
  requestAnimationFrame(() => card.classList.add('ach-flash'));
  setTimeout(() => card.classList.remove('ach-flash'), 1800);
}
function _achMarkSeen() {
  STORE.lastSeen = new Date().toISOString();
  _achSavePreferences();
  _achRenderContentPreserveViewport({ force: true });
}
function _achScrollTop() {
  document.getElementById('main-content')?.scrollTo({ top: 0, behavior: 'smooth' });
  document.scrollingElement?.scrollTo({ top: 0, behavior: 'smooth' });
}
function _achSlideshowChapterKey(item) {
  if (STORE.view === 'timeline') return _achChronicleChapterById.get(item?.id);
  if ((STORE.group || 'none') === 'mission') return item?.missionId || 'interlude';
  if (STORE.group === 'month') return _achMonthKey(item);
  return '';
}
function _achLightboxSequence(currentId) {
  if (STORE.view === 'timeline' && _achChronicleModel) return _achChronicleModel.visible.flatMap(s => s.shown);
  const items = _achFilteredItemsForCurrentState({ ordered: true });
  if (STORE.view === 'galerie' && STORE.group !== 'none') return _achChapterGroups(items).flatMap(group => group.items);
  if (STORE.view === 'missions') {
    // Un album ouvert depuis la mosaïque ne doit pas défiler vers une autre mission.
    const current = items.find(entry => entry.id === (currentId || document.getElementById('ach-lightbox')?.dataset.itemId));
    if (current) {
      const missions = new Set((STORE.missions || []).map(m => m.id));
      const key = item => missions.has(item.missionId) ? item.missionId : '__none';
      return items.filter(entry => key(entry) === key(current));
    }
  }
  return items;
}
function _achScheduleSlideshow() {
  if (!_achSlideshowTimer) return;
  clearTimeout(_achSlideshowTimer);
  const overlay = document.getElementById('ach-lightbox');
  const clip = overlay?.querySelector('.hf-clip:not([hidden])');
  // Attendre la première vraie image. Un lien lent ne doit ni couper la vidéo,
  // ni bloquer le diaporama si l’hébergeur ne répond plus.
  const loading = clip && (clip.readyState < 3 || clip.seeking || clip.paused);
  const duration = clip ? Math.max(4000,Math.min(11000,Number(overlay.dataset.clipMs) || 0)) : 4000;
  overlay?.classList.toggle('hf-waiting', !!loading);
  overlay?.style.setProperty('--hf-period',duration+'ms');
  _achSlideshowTimer = setTimeout(_achAdvanceSlideshow,loading ? 16000 : duration);
}
function _achAdvanceSlideshow() {
  const overlay = document.getElementById('ach-lightbox');
  const currentId = overlay?.dataset.itemId;
  const items = _achLightboxSequence();
  const index = items.findIndex(entry => entry.id === currentId);
  const next = items[index + 1];
  if (!overlay || !next) {
    clearTimeout(_achSlideshowTimer);
    _achSlideshowTimer = null;
    overlay?.classList.remove('is-slideshow');
    overlay?.dispatchEvent(new Event('ach-lb-discussion-visibility'));
    overlay?.querySelector('.ach-lb-slideshow')?.classList.remove('active');
    if (overlay) {
      const chronicle = STORE.view === 'timeline';
      const reverse = chronicle ? STORE.timelineDesc : STORE.galleryOrder === 'desc';
      overlay.insertAdjacentHTML('beforeend', `<div class="ach-lb-card ach-lb-card--end"><div><small>${chronicle ? 'Fin de la chronique' : 'Fin du diaporama'}</small><h2>${reverse ? 'Tout a commencé ici' : 'À suivre…'}</h2><p>${fmtPlural(items.length, 'souvenir')} parcouru${items.length > 1 ? 's' : ''}</p><button type="button" data-action="_achRestartSlideshow">Recommencer</button><button type="button" class="ach-lb-exit">Fermer le diaporama</button></div></div>`);
      overlay.querySelector('.ach-lb-exit')?.addEventListener('click', () => overlay.querySelector('.ach-lb-close').click());
      overlay.querySelector('.ach-lb-card--end button')?.focus();
    }
    return;
  }
  const current = items[index];
  const changesChapter = _achSlideshowChapterKey(current) !== _achSlideshowChapterKey(next);
  if (changesChapter && (STORE.view === 'timeline' || STORE.group !== 'none')) {
    const chronicle = STORE.view === 'timeline';
    const mission = chronicle ? _achChronicleModel?.chapters.find(c => c.key === _achSlideshowChapterKey(next))?.mission : _missionFor(next);
    const byMonth = !chronicle && STORE.group === 'month';
    const title = byMonth ? _achMonthLabel(_achMonthKey(next)) : (mission?.titre || 'Interlude');
    const overline = byMonth ? 'Nouveau chapitre' : (mission?.acte || 'Hors Trame');
    overlay.insertAdjacentHTML('beforeend', `<div class="ach-lb-card"><div><small>${_esc(overline)}</small><h2>${_esc(title)}</h2><p>La suite de l’aventure</p></div></div>`);
    _achSlideshowTimer = setTimeout(() => _achOpenLightbox(next.id), 1200);
    return;
  }
  _achOpenLightbox(next.id);
}
function _achToggleSlideshow() {
  const overlay = document.getElementById('ach-lightbox');
  if (_achSlideshowTimer) {
    clearTimeout(_achSlideshowTimer);
    _achSlideshowTimer = null;
    document.querySelector('.ach-lb-slideshow')?.classList.remove('active');
    overlay?.classList.remove('is-slideshow','hf-waiting');
    overlay?.querySelector('.ach-lb-card')?.remove();
    overlay?.dispatchEvent(new Event('ach-lb-discussion-visibility'));
    return;
  }
  document.querySelector('.ach-lb-slideshow')?.classList.add('active');
  overlay?.classList.add('is-slideshow');
  overlay?.dispatchEvent(new Event('ach-lb-discussion-visibility'));
  _achSlideshowTimer = -1;
  _achScheduleSlideshow();
}
function _achRestartSlideshow() {
  const first = _achLightboxSequence()[0];
  if (!first) return;
  _achSlideshowTimer = -1;
  _achOpenLightbox(first.id);
}
function _achSkipSeriesImage() {
  if (!_achSeries.files.length) return;
  _achSeries.files.shift();
  if (!_achSeries.files.length) { _achResetSeries(); closeModal(); return; }
  const preset = {
    ..._achSeries.chroniclePreset,
    series: true,
    categorie: document.getElementById('ach-categorie')?.value || _achDefaultCategoryId(),
    date: document.getElementById('ach-date')?.value ?? _todayISO(),
    missionId: document.getElementById('ach-mission-id')?.value || '',
    contributeurs: (document.getElementById('ach-contributeurs')?.value || '').split(',').filter(Boolean),
  };
  _achUploader?.destroy(); _achUploader = null;
  _achSeries.transition = true;
  closeModal();
  _achSeries.transition = false;
  openAchievementModal(null, preset);
}
function _achReplaceImage() {
  _achUploader?.open?.();
}
function _achRemoveImage() {
  _achUploader?.reset?.();
  const featured = document.getElementById('ach-featured');
  if (featured) featured.checked = false;
}
function _achAddSuggestedContributors(rawIds) {
  const ids = String(rawIds || '').split(',').filter(Boolean);
  ids.forEach(id => {
    const hidden = document.getElementById('ach-contributeurs');
    const current = hidden?.value ? hidden.value.split(',').filter(Boolean) : [];
    if (!current.includes(id)) _achToggleContrib(id);
  });
  document.querySelector('.achm-contrib-suggest')?.remove();
}
function _achDeleteFromDrawer(id) {
  if (!id) return;
  _achUploader?.destroy();
  _achUploader = null;
  closeModal();
  void deleteAchievement(id);
}
function _achToggleBulkMode() {
  if (!STATE.isAdmin) return;
  _achBulkMode = !_achBulkMode;
  if (!_achBulkMode) _achBulkSelected.clear();
  if (_achBulkMode && STORE.view === 'missions') {
    STORE.view = 'galerie';
    _achSavePreferences();
    setRouteSub('achievements', 'galerie');
    document.querySelectorAll('.view-tab').forEach((button) => {
      const active = button.dataset.val === 'galerie';
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
    });
  }
  _achSyncBulkToggle();
  _achRenderContentPreserveViewport({ force: true });
}
function _achBulkSelectFiltered() {
  if (!_achBulkMode) return;
  const filtered = _achFilteredItemsForCurrentState();
  const allSelected = filtered.length > 0 && filtered.every(item => _achBulkSelected.has(item.id));
  filtered.forEach(item => {
    if (allSelected) _achBulkSelected.delete(item.id);
    else _achBulkSelected.add(item.id);
  });
  _achRenderContentPreserveViewport({ force: true });
}
function _achBulkClear() {
  _achBulkSelected.clear();
  _achRenderContentPreserveViewport({ force: true });
}
function _achSetMissionFilter(missionId) {
  const previous = STORE.missionFilter;
  STORE.missionFilter = missionId || 'all';
  const popup = document.querySelector('.hall-filter-pop');
  if (popup?.open) {
    popup.open = false;
    popup.querySelector('summary')?.focus({ preventScroll:true });
  }
  if (STORE.view !== 'missions') return _achRenderContentPreserveViewport();
  _achRenderContent().then(() => {
    if (STORE.view !== 'missions') return;
    if (STORE.missionFilter === 'all' && previous) {
      const album = document.querySelector(`[data-album-id="${CSS.escape(previous)}"]`);
      album?.scrollIntoView({ block: 'nearest' });
      album?.querySelector('[data-action="_achSetMissionFilter"]')?.focus({ preventScroll:true });
    } else {
      _achCurrentScrollHost()?.scrollTo({ top: 0, behavior:'instant' });
      document.querySelector('.ach-mission-return button')?.focus({ preventScroll:true });
    }
  });
}
function _achFilterOptions(raw, input) {
  const menu = input?.closest('.ach-mission-menu, .ach-player-menu');
  if (!menu) return;
  const query = _normalize(raw);
  let visible = 0;
  let section = null;
  menu.querySelectorAll('.ach-mission-act, [data-ach-option-search]').forEach(option => {
    if (option.classList.contains('ach-mission-act')) {
      section = option;
      section.hidden = true;
      return;
    }
    const show = !query || (option.dataset.achOptionSearch || '').includes(query);
    option.hidden = !show;
    if (show) {
      if (section) section.hidden = false;
      visible++;
    }
  });
  const empty = menu.querySelector('.ach-mission-search-empty');
  if (empty) empty.hidden = visible > 0;
}
let _achSearchTimer = null;
function _achSetSearch(val) {
  STORE.search = val;
  document.querySelectorAll('#ach-search-input, #ach-mini-search-input').forEach(input => {
    if (input !== document.activeElement && input.value !== val) input.value = val;
  });
  _achUpdateMiniBar();
  clearTimeout(_achSearchTimer);
  _achSearchTimer = setTimeout(_achRenderContentPreserveViewport, 240);
};
function _achSetCharFilter(charId) {
  STORE.charPickerOpen = true;
  _achSetSelectedCharIds(charId && charId !== 'all' ? [charId] : []);
  document.querySelectorAll('.ach-player-option').forEach(el => {
    el.classList.toggle('active', el.dataset.charid === STORE.charFilter);
  });
  _achRenderContentPreserveViewport();
};
function _achToggleCharFilter(charId) {
  if (!charId || charId === 'all') return _achClearCharFilters();
  STORE.charPickerOpen = true;
  const selected = new Set(_achSelectedCharIds());
  selected.has(charId) ? selected.delete(charId) : selected.add(charId);
  _achSetSelectedCharIds([...selected]);
  document.querySelectorAll('.ach-player-option').forEach(el => {
    el.classList.toggle('active', selected.has(el.dataset.charid));
  });
  _achRenderContentPreserveViewport();
};
function _achClearCharFilters() {
  STORE.charPickerOpen = true;
  _achSetSelectedCharIds([]);
  _achRenderContentPreserveViewport();
};
function _achSelectMyCharacters() {
  const myIds = getMyCharacters(STATE.characters || [], STATE.user?.uid).map(c => c.id).filter(Boolean);
  if (!myIds.length) return;
  STORE.charPickerOpen = true;
  STORE.charMatchMode = 'any';
  _achSetSelectedCharIds(myIds);
  _achRenderContentPreserveViewport();
};
function _achSetCharMatchMode(mode) {
  STORE.charPickerOpen = true;
  STORE.charMatchMode = mode === 'shared' ? 'shared' : 'any';
  _achRenderContentPreserveViewport();
};
function _achToggleTimelineDir() {
  STORE.timelineDesc = !STORE.timelineDesc;
  _achSavePreferences();
  _achRenderContentPreserveViewport();
};
function _achResetFilters() {
  STORE.filter = 'all';
  STORE.missionFilter = 'all';
  STORE.search = '';
  STORE.charPickerOpen = false;
  _achSetSelectedCharIds([]);
  document.querySelectorAll('.hall-filter-card').forEach(el => {
    el.classList.toggle('active', el.dataset.filter === 'all');
  });
  const searchInput = document.getElementById('ach-search-input');
  if (searchInput) searchInput.value = '';
  _achRenderContentPreserveViewport();
};
function _achRemoveMiniFilter(kind) {
  if (kind === 'category') STORE.filter = 'all';
  else if (kind === 'mission') STORE.missionFilter = 'all';
  else if (kind === 'characters') _achSetSelectedCharIds([]);
  else if (kind === 'search') {
    STORE.search = '';
    document.querySelectorAll('#ach-search-input, #ach-mini-search-input').forEach(input => { input.value = ''; });
  }
  _achRenderContentPreserveViewport({ force: true });
}
function _achSetChronicleMode(mode) {
  if (!['recit', 'sommaire'].includes(mode) || mode === STORE.timelineMode) return;
  STORE.timelineMode = mode;
  _achSavePreferences();
  _achRenderContentPreserveViewport();
}
function _achChronicleAdd(key) {
  if (!STATE.isAdmin || STORE.view !== 'timeline' || _achBulkMode) return;
  const preset = chroniclePreset(_achChronicleModel, key, _todayISO());
  if (preset) openAchievementModal(null, preset);
}
function _achMiniCrumb(id) {
  if (STORE.view === 'timeline' && id) return _achChronicle?.jump(id);
  if (id) return _achFlashCard(id);
  _achScrollTop();
}
function _achFocusMissionGroup(missionId) {
  if (!missionId) return;
  _achDismissLightbox();
  STORE.missionFilter = missionId;
  STORE.view = 'missions';
  _achSavePreferences();
  document.querySelectorAll('.view-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.val === 'missions');
  });
  _achRenderContentPreserveViewport();
};
function _achCreateForMission(missionId) {
  if (!STATE.isAdmin || !missionId) return;
  const mission = (STORE.missions || []).find(item => item.id === missionId);
  openAchievementModal(null, { missionId, date: _toISO(mission?.date) || _todayISO() });
};
function _achCreateAtTail(missionId, date) {
  if (!STATE.isAdmin) return;
  openAchievementModal(null, { missionId: missionId || '', date: date || _todayISO() });
}
function _achEditFromLightbox(itemId) {
  if (!STATE.isAdmin || !itemId) return;
  editAchievement(itemId);
};
function _achDeleteFromLightbox(itemId) {
  if (!STATE.isAdmin || !itemId) return;
  _achDismissLightbox();
  deleteAchievement(itemId);
};

// ── LIGHTBOX ENRICHIE ─────────────────────────────────────────────────────────
function _achClearLightboxKeyHandler() {
  if (!_achLightboxKeyHandler) return;
  document.removeEventListener('keydown', _achLightboxKeyHandler);
  _achLightboxKeyHandler = null;
}

function _achStopLightboxControls() {
  clearTimeout(_achSlideshowTimer);
  _achSlideshowTimer = null;
  _achClearLightboxKeyHandler();
}

function _achDismissLightbox() {
  // Retirer le DOM ne désabonne pas le raccourci de document ni le diaporama.
  _achStopLightboxControls();
  const overlay = document.getElementById('ach-lightbox');
  overlay?.dispatchEvent(new Event('ach-lb-teardown'));
  overlay?.remove();
  _achLightboxReturnId = '';
}

const _achShortDate = new Intl.DateTimeFormat('fr-FR',{ day:'numeric', month:'short', year:'numeric' });
function _achLightboxStripHtml(items, activeId) {
  return items.map(entry => {
    const category = _achCategoryFor(entry);
    const title = _esc(entry.titre || 'Haut-Fait');
    const date = parseDate(entry.date);
    const context = _esc(date ? _achShortDate.format(date) : category.label);
    const art = entry.imageUrl ? `<img ${_achImgSrcAttr(entry.imageUrl)} alt="" loading="lazy" decoding="async">` : _esc(entry.emoji || category.emoji);
    const video = entry.videoUrl ? `<i>${viewerIcon('play')}</i>` : '';
    return `<button type="button" class="${entry.id === activeId ? 'active' : ''}" data-action="_achOpenLightbox"
        data-id="${_esc(entry.id)}" aria-current="${entry.id === activeId}" data-stop-propagation title="${title}">
      <span class="hf-thumb">${art}${video}</span>
      <span class="hf-index-label"><b>${title}</b><small>${context}${entry.secret ? ' · Secret MJ' : ''}</small></span>
    </button>`;
  }).join('');
}

function _achRestoreLightboxTile(id) {
  const escaped = CSS.escape(id || '');
  const card = document.querySelector(`[data-ach-id="${escaped}"], .ach-album-photo[data-id="${escaped}"]`);
  const host = document.getElementById('main-content');
  if (!card || !host) return;
  card.focus({ preventScroll:true });
  const cardRect = card.getBoundingClientRect();
  const hostRect = host.getBoundingClientRect();
  if (cardRect.bottom < Math.max(hostRect.top, 0) + 60 || cardRect.top > Math.min(hostRect.bottom, window.innerHeight)) {
    if (card.matches('.ach-album-photo')) card.scrollIntoView({ block:'nearest' });
    else _achFlashCard(id);
  } else {
    card.classList.remove('ach-flash');
    requestAnimationFrame(() => card.classList.add('ach-flash'));
    setTimeout(() => card.classList.remove('ach-flash'), 1800);
  }
}

function _achOpenLightbox(itemId) {
  const item = (STORE.lightboxItems || {})[itemId] || (STORE.items || []).find(a => a.id === itemId);
  if (!item || (!STATE.isAdmin && item.secret)) return;
  const cat       = _achCategoryFor(item);

  const chars     = sortCharactersForDisplay(STATE.characters || []);
  const contribs  = [...new Set(item.contributeurs || [])].map(id => chars.find(c => c.id === id)).filter(Boolean);
  const sequence = _achLightboxSequence(item.id);
  const navItems = sequence.some(entry => entry.id === item.id) ? sequence : [item];
  const navIndex = navItems.findIndex(a => a.id === item.id);
  const prevItem = navIndex > 0 ? navItems[navIndex - 1] : null;
  const nextItem = navIndex >= 0 && navIndex < navItems.length - 1 ? navItems[navIndex + 1] : null;

  const existing = document.getElementById('ach-lightbox');
  const indexScroll = existing?.querySelector('.ach-lb-strip')?.scrollTop || 0;
  const reuseIndex = existing?._achItems?.length === navItems.length && navItems.every((it,i) => existing._achItems[i] === it)
    ? existing.querySelector('.ach-lb-strip') : null;
  if (!existing) _achLightboxReturnId = itemId;
  if (existing) {
    existing.dispatchEvent(new Event('ach-lb-teardown'));
    existing.remove();
  }
  _achClearLightboxKeyHandler();

  const contribsHtml = contribs.length ? `
    <section class="ach-lb-contrib-section">
      <div class="ach-lb-section-title">Contributeurs</div>
      <div class="ach-lb-contribs">
      ${contribs.map(c => `<span class="ach-lb-contrib">
        ${characterAvatarHtml(c, { size:38, className: 'ach-lb-contrib-av', border:'none', background:'var(--surface-3)', color:'var(--text)' })}
        <span>${_esc(c.nom || '?')}${c.ownerPseudo ? `<small>${_esc(c.ownerPseudo)}</small>` : ''}</span>
      </span>`).join('')}
      </div>
    </section>` : '';

  const dateDisplay = _formatDateFr(item.date);
  const secretHtml = STATE.isAdmin && item.secret ? `<span class="ach-lb-pill ach-lb-pill--secret">${viewerIcon('lock')} Secret MJ</span>` : '';
  const adminTools = STATE.isAdmin ? `<div class="ach-lb-admin">
    <button type="button" data-action="_achEditFromLightbox" data-id="${_esc(item.id)}">${viewerIcon('edit')} Modifier</button>
    <button type="button" class="${item.featured ? 'active' : ''}" aria-pressed="${!!item.featured}" data-action="_achToggleFeatured" data-id="${_esc(item.id)}">${_achFeaturedLabel(item.featured)}</button>
    <button type="button" class="is-danger" data-action="_achDeleteFromLightbox" data-id="${_esc(item.id)}" aria-label="Supprimer" title="Supprimer"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4h10M6 4V2.8h4V4m2 0-.6 9H4.6L4 4m2.4 2.2v4.5m3.2-4.5v4.5"/></svg></button>
  </div>` : '';
  const overlay = document.createElement('div');
  overlay.id = 'ach-lightbox';
  overlay.setAttribute('role','dialog');
  overlay.setAttribute('aria-modal','true');
  overlay.setAttribute('aria-labelledby','ach-viewing-title');
  overlay.tabIndex = -1;
  // theme-night : visionneuse sur fond noir dans les deux thèmes (tokens.css).
  overlay.className = `ach-lightbox-rich theme-night${_achSlideshowTimer ? ' is-slideshow' : ''}`;
  overlay.dataset.itemId = item.id;
  const focused = existing?.classList.contains('hf-focus') && !!item.imageUrl;
  const discussion = achievementDiscussionHtml(item);
  const title = _esc(item.titre || 'Haut-Fait');
  const label = STORE.view === 'timeline' ? 'Chronologie' : STORE.view === 'missions' ? 'Missions' : 'Galerie';
  const position = navIndex < 0 ? '' : `<span class="hf-position"><b>${navIndex + 1}</b> / ${navItems.length}</span>`;
  const nav = (entry, direction, name) => `<button type="button" class="ach-lb-nav ach-lb-nav--${direction}"
    aria-label="Haut-fait ${name}" title="${_esc(entry?.titre || name)}" data-id="${_esc(entry?.id || '')}" ${entry ? '' : 'disabled'}>${viewerIcon(direction)}</button>`;
  overlay.classList.toggle('hf-focus',!!focused);
  overlay._achItems = navItems;
  const hasIndex = navItems.length > 1;
  overlay.classList.toggle('hf-indexed',hasIndex);
  overlay.classList.toggle('hf-folded',!!existing?.classList.contains('hf-folded'));
  overlay.innerHTML = `
    <header class="hf-toolbar">
      <div class="hf-place">
        <button type="button" class="hf-back" title="Retour" aria-label="Retour">${viewerIcon('back')}<span>${label}</span></button>
        ${hasIndex ? `<button type="button" class="hf-browse" aria-controls="hf-index" aria-label="Sommaire" title="Sommaire">${viewerIcon('list')}<span>Sommaire</span></button>` : ''}
        ${position}
      </div>
      <div class="hf-tools">
        ${item.imageUrl && !item.videoUrl ? `<button type="button" data-hf-zoom aria-label="Agrandir l’image" title="Agrandir l’image (Z)">${viewerIcon('zoom')}</button>` : ''}
        ${item.imageUrl ? `<button type="button" data-hf-focus aria-pressed="${!!focused}" aria-label="Voir le visuel seul" title="Visuel seul (F)">${viewerIcon('expand')}</button>` : ''}
        ${navItems.length > 1 ? `<button type="button" class="ach-lb-slideshow" data-action="_achToggleSlideshow" aria-label="Diaporama" aria-pressed="${!!_achSlideshowTimer}" title="Diaporama (Espace)">
          ${viewerIcon('play')}${viewerIcon('pause')}<span>Diaporama</span></button>` : ''}
      </div>
    </header>
    <button class="ach-lb-close" type="button" aria-label="Fermer" title="Fermer (Échap)">${viewerIcon('close')}</button>
    <section class="hf-stage" aria-label="${title}">
      <div class="ach-lb-media${item.imageUrl ? '' : ' is-empty'}">
        ${item.imageUrl
          ? `<img class="ach-lb-image-rich" alt="${title}" draggable="false" decoding="async">`
          : `<div class="hf-text-page"><span>${_esc(item.emoji || cat.emoji)}</span><strong>${title}</strong>${dateDisplay ? `<small>${_esc(dateDisplay)}</small>` : ''}</div>`}
        ${item.videoUrl ? `<video class="hf-clip" muted playsinline loop aria-label="${title}"></video>` : ''}
      </div>
      ${navItems.length > 1 ? nav(prevItem,'prev','précédent') + nav(nextItem,'next','suivant') : ''}
      <div class="hf-caption">${title}</div>
    </section>
    <div class="hf-film">
      ${item.videoUrl ? `<div class="hf-transport">
        <button type="button" data-hf-play title="Lire la vidéo" aria-label="Lire la vidéo">${viewerIcon('play')}</button>
        <input type="range" min="0" max="${Number(item.videoDuration)||1}" value="0" step=".01" aria-label="Position dans la vidéo">
        <output></output><span>En boucle</span>
      </div>` : ''}
    </div>
    ${hasIndex ? `<aside class="hf-index" id="hf-index" aria-label="Sommaire">
      <label class="hf-search">${viewerIcon('find')}<input type="search" aria-label="Chercher dans le sommaire" placeholder="Chercher un haut-fait…" autocomplete="off"></label>
      <nav class="ach-lb-strip" aria-label="Autres hauts-faits">${reuseIndex ? '' : _achLightboxStripHtml(navItems, item.id)}</nav>
      <p class="hf-no-match" hidden>Aucun titre correspondant.</p>
    </aside>` : ''}
    <aside class="hf-aside">
      <nav class="hf-tabs" aria-label="À propos du haut-fait">
        <button type="button" data-hf-tab="story" aria-pressed="true">${viewerIcon('read')} Récit</button>
        ${discussion ? `<button type="button" data-hf-tab="chat" aria-pressed="false">${viewerIcon('discuss')} Discussion <small data-hf-count></small></button>` : secretHtml}
      </nav>
      <div class="ach-lb-info">
        <div class="hf-article">
          <div class="hf-date-line">
            <span class="hf-category" style="--category:${_esc(cat.color)}">${_esc(cat.label)}</span>
            ${dateDisplay ? `<span>${viewerIcon('calendar')}${_esc(dateDisplay)}</span>` : ''}
          </div>
          <h2 class="ach-lb-title" id="ach-viewing-title">${title}</h2>
          ${item.description ? `<div class="ach-lb-desc">${_esc(item.description)}</div>` : ''}
          ${contribsHtml}
          ${_achLightboxContextHtml(item)}
        </div>
        ${discussion ? `<div class="hf-topic">${title}</div>${discussion}` : ''}
        ${_achLightboxRelatedHtml(item, navItems)}
      </div>
      ${adminTools}
    </aside>
    <div class="ach-lb-slideshow-progress" aria-hidden="true"><span></span></div>
  `;

  let swipeStart = null;
  overlay.addEventListener('touchstart', event => {
    if (event.touches.length !== 1 || event.target?.closest?.('button, a, input, textarea, select, .ach-discussion, .hf-aside, .hf-film, .ach-lb-media.is-zoomed')) {
      swipeStart = null;
      return;
    }
    const touch = event.touches[0];
    swipeStart = { x: touch.clientX, y: touch.clientY };
  }, { passive: true });
  overlay.addEventListener('touchend', event => {
    if (!swipeStart || event.changedTouches.length !== 1) return;
    const touch = event.changedTouches[0];
    const direction = resolveHorizontalSwipe({
      startX: swipeStart.x,
      startY: swipeStart.y,
      endX: touch.clientX,
      endY: touch.clientY,
    });
    swipeStart = null;
    const target = direction === 'next' ? nextItem : direction === 'previous' ? prevItem : null;
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    _achOpenLightbox(target.id);
  }, { passive: false });
  overlay.addEventListener('touchcancel', () => { swipeStart = null; }, { passive: true });

  const close = () => {
    if (overlay.classList.contains('is-leaving')) return;
    overlay.classList.add('is-leaving');
    _achStopLightboxControls();
    overlay.dispatchEvent(new Event('ach-lb-teardown'));
    overlay.style.opacity = '0';
    const currentId = overlay.dataset.itemId;
    const returnId = STORE.view === 'missions' && !document.querySelector(`.ach-album-photo[data-id="${CSS.escape(currentId)}"]`)
      ? _achLightboxReturnId : currentId || _achLightboxReturnId;
    _achLightboxReturnId = '';
    setTimeout(() => {
      if (!overlay.isConnected) return;
      overlay.remove();
      _achRestoreLightboxTile(returnId);
    }, 160);
  };
  // Les actions de la fiche sont déléguées au document via `data-action`.
  // Ne jamais bloquer leur propagation : seule la zone noire de fond ferme la
  // visionneuse. L'ancien stopPropagation posé sur tout le cadre rendait les
  // boutons Modifier, Supprimer et les raccourcis de mission inopérants.
  overlay.addEventListener('click', event => {
    if (event.target === overlay) close();
  });
  const mediaEl = overlay.querySelector('.ach-lb-media');
  const mediaImg = overlay.querySelector('.ach-lb-image-rich');
  if (mediaImg && !item.videoUrl) {
    // Mesurer le visuel, pas les marges du cadre : le zoom démarre là où l'on clique.
    const size = () => {
      if (!mediaImg.naturalWidth || !mediaImg.naturalHeight) return;
      mediaImg.style.setProperty('--photo-ratio', String(mediaImg.naturalWidth / mediaImg.naturalHeight));
      mediaImg.style.setProperty('--photo-max', `${mediaImg.naturalWidth * 2}px`);
      mediaImg.classList.add('is-ready');
    };
    mediaImg.addEventListener('load', size, { once:true });
    if (mediaImg.complete) size();
    mediaImg.setAttribute('role','button');
    mediaImg.setAttribute('aria-label', 'Agrandir l’image');
    mediaImg.tabIndex = 0;
    mediaImg.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      const bounds = mediaImg.getBoundingClientRect();
      mediaImg.dispatchEvent(new MouseEvent('click', {
        clientX: bounds.left + bounds.width/2, clientY: bounds.top + bounds.height/2,
      }));
    });
  }
  // ── Déplacement (pan) à la souris quand l'image est zoomée ──
  // Maintenir le clic gauche et glisser fait défiler la zone visible ; un clic
  // simple (sans glisser) dézoome. Le tactile garde le scroll natif + swipe.
  const PAN_THRESHOLD = 4; // px avant de considérer que c'est un glissement, pas un clic
  let _panActive = false, _panMoved = false, _panX = 0, _panY = 0, _panL = 0, _panT = 0;
  if (mediaImg && mediaEl && !item.videoUrl) {
    mediaImg.addEventListener('pointerdown', event => {
      if (event.pointerType === 'touch') return;          // tactile : scroll natif
      if (event.button !== 0) return;                      // clic gauche uniquement
      if (!mediaEl.classList.contains('is-zoomed')) return; // pan seulement en zoomé
      _panActive = true; _panMoved = false;
      _panX = event.clientX; _panY = event.clientY;
      _panL = mediaEl.scrollLeft; _panT = mediaEl.scrollTop;
      mediaImg.setPointerCapture?.(event.pointerId);
      mediaEl.classList.add('is-panning');
      event.preventDefault();
    });
    mediaImg.addEventListener('pointermove', event => {
      if (!_panActive) return;
      const dx = event.clientX - _panX, dy = event.clientY - _panY;
      if (Math.abs(dx) > PAN_THRESHOLD || Math.abs(dy) > PAN_THRESHOLD) _panMoved = true;
      mediaEl.scrollLeft = _panL - dx;
      mediaEl.scrollTop  = _panT - dy;
    });
    const _endPan = event => {
      if (!_panActive) return;
      _panActive = false;
      mediaEl.classList.remove('is-panning');
      mediaImg.releasePointerCapture?.(event.pointerId);
    };
    mediaImg.addEventListener('pointerup', _endPan);
    mediaImg.addEventListener('pointercancel', _endPan);
  }
  if (!item.videoUrl) mediaImg?.addEventListener('click', event => {
    event.stopPropagation();
    if (!mediaEl) return;
    // Un glissement (pan) vient de se terminer → ne pas dézoomer.
    if (_panMoved) { _panMoved = false; return; }

    if (mediaEl.classList.contains('is-zoomed')) {
      mediaEl.classList.remove('is-zoomed');
      mediaImg.title = 'Cliquer pour zoomer';
      mediaImg.setAttribute('aria-label', 'Agrandir l’image');
      mediaImg.style.removeProperty('width');
      mediaImg.style.removeProperty('height');
      mediaEl.scrollTo({ left: 0, top: 0 });
      return;
    }

    // Partir du rectangle du visuel tel qu'affiché, pas de la zone avec ses
    // marges autour : sur un portrait, le clic peut être loin du bord du cadre.
    const fitted = mediaImg.getBoundingClientRect();
    if (!mediaImg.naturalWidth || !fitted.width || !fitted.height) return;
    const zoomFactor = 2;
    const focusX = (event.clientX - fitted.left) / fitted.width;
    const focusY = (event.clientY - fitted.top) / fitted.height;

    mediaEl.classList.add('is-zoomed');
    mediaImg.title = 'Cliquer pour dézoomer';
    mediaImg.setAttribute('aria-label', 'Revenir à l’image entière');
    mediaImg.style.width = `${fitted.width * zoomFactor}px`;
    mediaImg.style.height = `${fitted.height * zoomFactor}px`;
    requestAnimationFrame(() => {
      if (!mediaEl.classList.contains('is-zoomed')) return;
      const bounds = mediaEl.getBoundingClientRect();
      const enlarged = mediaImg.getBoundingClientRect();
      mediaEl.scrollLeft += enlarged.left + focusX * enlarged.width - (bounds.left + bounds.width / 2);
      mediaEl.scrollTop += enlarged.top + focusY * enlarged.height - (bounds.top + bounds.height / 2);
    });
  });
  overlay.querySelector('.ach-lb-close').addEventListener('click', e => { e.stopPropagation(); close(); });
  overlay.querySelectorAll('.ach-lb-nav').forEach(btn => btn.addEventListener('click', e => {
    e.stopPropagation();
    _achOpenLightbox(btn.dataset.id);
  }));
  _achLightboxKeyHandler = (e) => {
    if (!overlay.isConnected || e.defaultPrevented || e.isComposing) return;
    if (e.key === 'Tab') {
      const within = overlay.querySelector('.ach-lb-card--end') || overlay;
      const stops = [...within.querySelectorAll('button:not(:disabled), a[href], input, textarea, select, [tabindex="0"], summary')]
        .filter(el => el.tabIndex >= 0 && el.getClientRects().length);
      const first = stops[0], last = stops.at(-1);
      if (first && (e.shiftKey ? (e.target === first || !stops.includes(e.target)) : e.target === last || !stops.includes(e.target))) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus({ preventScroll:true });
      }
      return;
    }
    if (isTypingTarget(e.target)) return;
    if (e.key !== 'Escape' && overlay.querySelector?.('.ach-lb-card')) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.target?.closest?.('.ach-discussion')) return;
    if (e.altKey || e.ctrlKey || e.metaKey || e.target?.matches?.('input[type="range"]')) return;
    if (e.key.toLowerCase() === 'f') overlay.querySelector('[data-hf-focus]')?.click();
    if (e.key.toLowerCase() === 'z') overlay.querySelector('[data-hf-zoom]')?.click();
    if (e.key === ' ' && !e.target?.closest?.('button, a[href]')) { e.preventDefault(); _achToggleSlideshow(); return; }
    if (e.key === 'ArrowLeft' && prevItem) {
      e.preventDefault();
      _achOpenLightbox(prevItem.id);
    }
    if (e.key === 'ArrowRight' && nextItem) {
      e.preventDefault();
      _achOpenLightbox(nextItem.id);
    }
  };
  document.addEventListener('keydown', _achLightboxKeyHandler);
  document.body.appendChild(overlay);
  overlay.focus({ preventScroll:true });
  overlay.addEventListener('ach-clip-started', () => {
    if (overlay.isConnected && overlay.classList.contains('hf-waiting')) _achScheduleSlideshow();
  });
  if (reuseIndex) {
    overlay.querySelector('.ach-lb-strip').replaceWith(reuseIndex);
    reuseIndex.scrollTop = indexScroll;
  }
  bindViewer(overlay,item,close,_achHydrateLazyImages);
  // Les brouillons ne survivent qu’au feuilletage dans cette visionneuse.
  overlay._achDrafts = existing && !existing.classList.contains('is-leaving') ? existing._achDrafts : new Map();
  bindAchievementDiscussion(overlay, item, overlay._achDrafts);
  if (_achSlideshowTimer) _achScheduleSlideshow();
}

let _achCatalogUsage = [];

async function _loadAchievementCategoryUsage(categories, defaultId) {
  const [publicItems, secretItems] = await Promise.all([
    loadCollection('achievements'),
    loadCollection('achievements_secret').catch(() => []),
  ]);
  STORE.publicItems = publicItems || [];
  STORE.secretItems = secretItems || [];
  STORE.items = _composeItems();
  _achCatalogUsage = [
    ...STORE.publicItems.map(item => ({ item, col: 'achievements', effectiveId: item.categorie || defaultId })),
    ...STORE.secretItems.map(item => ({ item, col: 'achievements_secret', effectiveId: item.categorie || defaultId })),
  ];
  const counts = Object.fromEntries(categories.map(category => [category.id, 0]));
  _achCatalogUsage.forEach(({ effectiveId }) => { if (effectiveId in counts) counts[effectiveId] += 1; });
  return counts;
}

async function _reassignAchievementCategories(changes) {
  const affected = _achCatalogUsage
    .map(entry => ({ entry, to: catalogReplacementFor(entry.effectiveId, changes) }))
    .filter(change => change.to);
  const updates = affected.map(({ entry, to }) => ({ col: entry.col, id: entry.item.id, data: { categorie: to } }));
  for (let index = 0; index < updates.length; index += 450) await batchUpdateInCol(updates.slice(index, index + 450));
  affected.forEach(({ entry, to }) => {
    entry.item.categorie = to;
    entry.effectiveId = to;
  });
  STORE.items = _composeItems();
  STORE.filter = catalogReplacementFor(STORE.filter, changes) || STORE.filter;
}

export async function openAchievementCategoriesAdmin() {
  if (!STATE.isAdmin) return;
  await _loadAchievementCategories();
  return openCatalogAdmin({
    kind: 'achievements', icon: '🏆', accent: '#e8b84b',
    title: 'Catégories de hauts-faits',
    sub: 'Galerie, filtres et création des hauts-faits de cette aventure.',
    noun: ['catégorie', 'catégories'], fem: true,
    item: ['haut-fait', 'hauts-faits'], itemFem: false, all: 'Tous',
    emoji: true, plural: false, idPrefix: 'categorie_',
    defaultNote: 'La première catégorie est proposée par défaut à la création d’un haut-fait.',
    palette: ACH_CAT_PALETTE,
    emojis: ['⚔️','🎭','📖','🏆','👑','💀','🐉','🗺️','🍺','💰','🎲','🔥','❤️','🧙','🏰','⭐','🗡️','🛡️','🌙','🎉','😂','🤝','🧩','📜'],
    load: () => ACH_CATS,
    count: _loadAchievementCategoryUsage,
    setColor: (category, color) => { category.glow = `${color}29`; category.line = `${color}59`; },
    save: _saveAchievementCategories,
    reassign: _reassignAchievementCategories,
    sample: () => {
      const item = STORE.items[0] || {};
      return { title: item.titre || item.title || 'Le pont de Khazad-Bur', subtitle: item.description || 'Un exploit digne de rester dans les mémoires.', meta: item.date || 'Chronique de l’aventure' };
    },
    afterSave: async () => { if (document.getElementById('ach-content')) await _achRenderContentPreserveViewport({ force: true }); },
    onError: notifySaveError,
  });
}
// Ouverture de la lightbox depuis un autre module (ex. fiche mission de la Trame).
// Charge les hauts-faits si nécessaire (collection session-live → 0 lecture en plus).
export async function openAchievementLightbox(id) {
  const adventureId = STATE.adventure?.id;
  const [missions, items, secrets] = await Promise.all([
    loadCollection('story').catch(() => []),
    loadCollection('achievements'),
    STATE.isAdmin ? loadCollection('achievements_secret').catch(() => []) : [],
    _ensureFeatureCss('achievements'),
  ]);
  if (STATE.adventure?.id !== adventureId) return;
  STORE.missions = missions.filter(item => item.type === 'mission' || item.type === 'event');
  STORE.publicItems = items;
  STORE.secretItems = STATE.isAdmin ? secrets : [];
  STORE.items = _composeItems();
  STORE.lightboxItems = Object.fromEntries(STORE.items.filter(a => STATE.isAdmin || !a.secret).map(a => [a.id,a]));
  _achOpenLightbox(id);
}

// ── OVERRIDE PAGES.ACHIEVEMENTS ───────────────────────────────────────────────
const _origPage = PAGES.achievements.bind(PAGES);
PAGES.achievements = async function() {
  // Page d'édition : le MJ lit la collection complète, pas l'index.
  useFullCollection('achievements');
  _achDisconnectGalleryResize();
  _achRenderedContentEl=null;
  _achLastRenderSignature='';
  _achBulkMode = false;
  _achBulkSelected.clear();
  _achRestorePreferences();
  const routeView = getRouteSub('achievements');
  if (['galerie', 'timeline', 'missions'].includes(routeView)) STORE.view = routeView;
  let [items, orderDoc, story] = await Promise.all([
    loadCollection('achievements'),
    _loadOrderDoc(),
    loadCollection('story').catch(() => []),
    _loadAchievementCategories(),
  ]);

  // Hauts-faits secrets : chargés (MJ uniquement) depuis la sous-collection MJ-only.
  // Migration douce idempotente : tout HF encore marqué secret dans la collection
  // publique est déplacé vers `achievements_secret` (copy-then-delete, ré-exécutable).
  STORE.secretItems = [];
  if (STATE.isAdmin) {
    STORE.secretItems = await loadCollection('achievements_secret').catch(() => []);
    const strays = (items || []).filter(a => a.secret === true);
    if (strays.length) {
      for (const a of strays) {
        const { id: _omit, ...data } = a;
        try {
          await saveDoc('achievements_secret', a.id, data);
          await deleteFromCol('achievements', a.id);
        } catch (e) { console.warn('[ach] migration secret', a.id, e); }
      }
      items = await loadCollection('achievements').catch(() => (items || []).filter(a => a.secret !== true));
      STORE.secretItems = await loadCollection('achievements_secret').catch(() => STORE.secretItems);
    }
  }

  STORE.order       = _achOrderIds(orderDoc?.order);
  STORE.sameDayOrder = _achOrderIds(orderDoc?.sameDayOrder);
  STORE.publicItems = items || [];
  STORE.items       = _composeItems();
  STORE.missions    = (story || []).filter(item => item.type === 'mission' || item.type === 'event');
  STORE.filter ??= 'all';
  if (!Array.isArray(STORE.charFilters)) STORE.charFilters = STORE.charFilter && STORE.charFilter !== 'all' ? [STORE.charFilter] : [];
  STORE.charMatchMode = STORE.charMatchMode === 'shared' ? 'shared' : 'any';
  STORE.view = ['galerie', 'timeline', 'missions'].includes(STORE.view) ? STORE.view : 'galerie';
  if (routeView !== STORE.view) setRouteSub('achievements', STORE.view, { replace: true });
  STORE.search ??= '';
  PAGES._achievementsShellState = { ...getAchievementsShellState(), categories: ACH_CATS };

  await _origPage();    // génère le shell (hero + controls + #ach-content)
  _achSyncBulkToggle();
  _installAchievementKeyboard();
  _achInstallPageImageDrop();
  await _achRenderContent();
  _achPageActive = true;
  _achInstallScrollUi();

  // ── Abonnements temps réel ─────────────────────────────────────────────
  // Réception des données pendant le drag, sans remplacer la grille sous le pointeur.
  // unwatchAll() côté navigation s'occupe du cleanup.
  watchPageCollection('ach-items', 'achievements', 'achievements', items => {
    STORE.publicItems = items || [];
    STORE.items = _composeItems();
    _achRenderAfterSnapshot();
  });

  watchPageCollection('ach-story', 'story', 'achievements', items => {
    STORE.missions = (items || []).filter(item => item.type === 'mission' || item.type === 'event');
    _achRenderAfterSnapshot();
  });

  watchPageDoc('ach-order', 'achievements_meta', 'order', 'achievements', doc => {
    STORE.order = _achOrderIds(doc?.order);
    STORE.sameDayOrder = _achOrderIds(doc?.sameDayOrder);
    STORE.items = _composeItems();
    _achRenderAfterSnapshot();
  });

  watchPageDoc('ach-categories', 'achievements_meta', 'categories', 'achievements', doc => {
    _setAchievementCategories(doc?.categories);
    PAGES._achievementsShellState = { ...getAchievementsShellState(), categories: ACH_CATS };
    _achRenderAfterSnapshot();
  });
};

function _achRenderAfterSnapshot() {
  if (document.body.classList.contains('ach-dragging')) { _achDragRefreshPending = true; return; }
  if (!_achLocalMutationDepth) void _achRenderContentPreserveViewport();
}

document.addEventListener('app:route-sub-changed', (event) => {
  const { page, sub } = event.detail || {};
  if (page !== 'achievements' || !document.getElementById('ach-content')) return;
  if (!['galerie', 'timeline', 'missions'].includes(sub)) return;
  event.preventDefault();
  _achSetView(sub, { syncRoute: false });
});

function _achLeavePage(savePreferences) {
  _achDismissLightbox();
  if (_achPageActive) {
    if (savePreferences) {
      STORE.lastSeen = new Date().toISOString();
      _achSavePreferences();
    }
    _achPageActive = false;
    _destroyAchievementSortables();
    _achDragRefreshPending = false;
    _achRenderEpoch += 1;
    if (_achScrollRaf) cancelAnimationFrame(_achScrollRaf);
    _achScrollRaf = 0;
    if (_achScrollIdleTimer) clearTimeout(_achScrollIdleTimer);
    _achScrollIdleTimer = null;
    if (_achScrollHandler) _achScrollTargets.forEach(target => target?.removeEventListener?.('scroll', _achScrollHandler));
    if (_achScrollHandler) document.removeEventListener('scroll', _achScrollHandler, true);
    _achScrollTargets = [];
    _achScrollObserver?.disconnect();
    _achScrollObserver = null;
    _achRailCleanup?.();
    _achRailCleanup = null;
    _achDisposeChronicle();
    _achImageWarmCleanup?.();
    _achImageWarmCleanup = null;
    _achClipCleanup?.(); _achClipCleanup = null;
    _achScrollHost = null;
    _achScrollHandler = null;
    _achDisconnectGalleryResize();
    _achInvalidateCardPositionCache();
    _achMiniRenderEl = _achRenderedContentEl = null;
  }
}

function _achReleaseSession() {
  _achLeavePage(false);
  _achResetSeries();
  _achUploader?.destroy();
  _achUploader = null;
  _achSelectCat = _achToggleContrib = _achFilterContrib = () => {};
  _achPreferencesKey = '';
  _achRatioCache.clear();
  _achLazyKeys.clear();
  _achLazyUrls.length = 0;
  _achCatalogUsage = [];
  PAGES._achievementsShellState = null;
  Object.assign(STORE, {
    publicItems:[], secretItems:[], items:[], missions:[], order:[], sameDayOrder:[], lightboxItems:{},
    search:'', filter:'all', missionFilter:'all', charFilter:'all', charFilters:[], charMatchMode:'any',
    charPickerOpen:false, lastSeen:'', view:'galerie', group:'none', galleryOrder:'asc',
  });
  _setAchievementCategories(DEFAULT_ACH_CATS);
}

document.addEventListener('app:page-changed', event => {
  const page = event.detail?.page || event.detail?.to;
  if (page === 'achievements') _achDismissLightbox();
  else if (page) _achLeavePage(true);
});
document.addEventListener('app:session-releasing', _achReleaseSession);
document.addEventListener('app:adventure-changed', _achReleaseSession);

registerActions({
  _achToggleBulkMode:    ()    => _achToggleBulkMode(),
  _achToggleBulkSelection: (btn) => _achToggleBulkSelection(btn.dataset.id),
  _achBulkSelectFiltered:()    => _achBulkSelectFiltered(),
  _achBulkClear:         ()    => _achBulkClear(),
  _achBulkFeatured:      ()    => _achBulkFeatured(),
  _achBulkCategory:      (el)  => _achApplyBulkCategory(el.value),
  _achSetSearch:         (el)  => _achSetSearch(el.value),
  _achFilterOptions: (el) => _achFilterOptions(el.value, el),
  _achSetFilter:         (btn) => _achSetFilter(btn.dataset.val),
  _achSetMissionFilter:  (btn) => _achSetMissionFilter(btn.dataset.missionId),
  _achSetView:           (btn) => _achSetView(btn.dataset.val),
  _achSetGroup:          (btn) => _achSetGroup(btn.dataset.achGroup),
  _achSetDensity:        (btn) => _achSetDensity(btn.dataset.achDensity),
  _achSetGalleryOrder:   (btn) => _achSetGalleryOrder(btn.dataset.achOrder),
  _achToggleFeatured:    (btn) => _achToggleFeatured(btn.dataset.id),
  _achShowNew:           (btn) => _achFlashCard(btn.dataset.id),
  _achMarkSeen:          () => _achMarkSeen(),
  _achRailJump:          (btn) => _achFlashCard(btn.dataset.id),
  _achRemoveMiniFilter:  (btn) => _achRemoveMiniFilter(btn.dataset.filterKind),
  _achMiniCrumb:         (btn) => _achMiniCrumb(btn.dataset.session || btn.dataset.id),
  _achScrollTop:         () => _achScrollTop(),
  _achToggleSlideshow:   () => _achToggleSlideshow(),
  _achRestartSlideshow:  () => _achRestartSlideshow(),
  _achSkipSeriesImage:   () => _achSkipSeriesImage(),
  _achReplaceImage:      () => _achReplaceImage(),
  _achRemoveImage:       () => _achRemoveImage(),
  _achAddSuggestedContributors: (btn) => _achAddSuggestedContributors(btn.dataset.ids),
  _achDeleteFromDrawer:  (btn) => _achDeleteFromDrawer(btn.dataset.id),
  openAchievementModal:  ()    => openAchievementModal(),
  openAchievementCategoriesAdmin: () => openAchievementCategoriesAdmin(),
  _achSelectCat:         (btn) => _achSelectCat(btn.dataset.id),
  _achTogglePick:        ()    => _achTogglePick(),
  _achPickSelect:        (btn) => _achPickSelect(btn.dataset.id || ''),
  _achPickSearch:        (el)  => _achPickSearch(el.value),
  _achFilterContrib:     (el)  => _achFilterContrib(el.value),
  _achToggleContrib:     (btn) => _achToggleContrib(btn.dataset.id),
  saveAchievement:       (btn) => saveAchievement(btn.dataset.id || ''),
  saveAchievementContinue: () => saveAchievement('', { continueEditing: true }),
  editAchievement:       (btn) => editAchievement(btn.dataset.id),
  deleteAchievement:     (btn) => deleteAchievement(btn.dataset.id),
  _achOpenLightbox:      (btn) => _achOpenLightbox(btn.dataset.id),
  _achSetCharFilter:     (btn) => _achSetCharFilter(btn.dataset.charid),
  _achToggleCharFilter:  (btn) => _achToggleCharFilter(btn.dataset.charid),
  _achClearCharFilters:  ()    => _achClearCharFilters(),
  _achSelectMyCharacters:()    => _achSelectMyCharacters(),
  _achSetCharMatchMode:  (btn) => _achSetCharMatchMode(btn.dataset.mode),
  _achToggleTimelineDir: ()    => _achToggleTimelineDir(),
  _achSetChronicleMode:  (btn) => _achSetChronicleMode(btn.dataset.achChronicleMode),
  _achChronicleAdd:      (btn) => _achChronicleAdd(btn.dataset.key),
  _achResetFilters:      ()    => _achResetFilters(),
  _achFocusMissionGroup: (btn) => _achFocusMissionGroup(btn.dataset.missionId),
  _achCreateForMission:  (btn) => _achCreateForMission(btn.dataset.missionId),
  _achCreateAtTail:      (btn) => _achCreateAtTail(btn.dataset.missionId, btn.dataset.date),
  _achEditFromLightbox:  (btn) => _achEditFromLightbox(btn.dataset.id),
  _achDeleteFromLightbox:(btn) => _achDeleteFromLightbox(btn.dataset.id),
  _achOpenMission:       (btn) => _achOpenMission(btn.dataset.id),
});
