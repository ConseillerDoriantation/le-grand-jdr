// ══════════════════════════════════════════════════════════════════════════════
// VTT-TRAY.JS — Panneau latéral MJ (réserve, scène, bestiaire) + gestion des pages
// ══════════════════════════════════════════════════════════════════════════════
// Extrait de vtt.js (découpage, voir docs/vtt-decomposition.md).
// Rendu du tray MJ (tokens en scène, réserve joueurs/PNJ, bestiaire), liste des
// pages (dossiers, drag&drop, recherche) et bascule de page (_switchPage).
// État de filtre/onglet persisté via localStorage. _trayTab est exporté en
// live-binding (lu par le constructeur du panneau dans vtt.js).
// Imports circulaires runtime vers vtt.js (rendu carte/tokens au switch) — OK car
// appelés à l'exécution, pas au chargement du module.
// ══════════════════════════════════════════════════════════════════════════════
import { STATE } from '../../core/state.js';
import { VS } from './vtt-state.js';
import { makeSortable } from '../../shared/sortable-helper.js';
import { db, setDoc, updateDoc, writeBatch } from '../../config/firebase.js';
import { showNotif } from '../../shared/notifications.js';
import { _esc, _searchIncludes, normalizeImageUrl, plural } from '../../shared/html.js';
import { promptModal } from '../../shared/modal.js';
import { resolveMapImageUrl } from './vtt-map-library-utils.js';
import { sceneBackdrop } from './vtt-scene-utils.js';
import { sharedScene } from './vtt-scene-state.js';
import { _sesRef, _pgRef } from './vtt-refs.js';
import { TYPE_COLOR, hpColor } from './vtt-constants.js';
import { _live } from './vtt-effective.js';
import { _showCtxMenu, _tokenEntityKey, _vttPanelError } from './vtt-utils.js';
import { sceneFolders, sameSceneList, sceneOrderChanges, nextSceneOrder } from './vtt-scene-list.js';
import { NPC_BLOCK, npcMatches } from './vtt-npc-window.js';
import { _drawGrid, _renderMapImages } from './vtt-render.js';
import { fogRenderWalls, fogUpdateSoon } from './vtt-fog.js';
import { _renderCombatTracker } from './vtt-combat-tracker.js';
import { _renderMjRulerRemote } from './vtt-ruler.js';
import { CONDITION_BY_ID, terrainToken, deleteReserveExtras, _MAP_IMG_DEPS, _renderAllTokens, _renderAnnotLayer, _clearHL, _deselect, _canControlToken, _vttPageChanged, _vttPlacementCells, _vttCommitPlacement, _vttBringOnlinePlayers, _loadBestiaryCatalog, _playerReserveStatus, _requestNpcReserve, _requestSceneCatalog } from './vtt.js';
import { isExtra } from './vtt-extras.js';
import { refreshSceneRoster, _insIcon } from './vtt-inspector.js';
import { sceneRoster, sceneTokenSearch, tokenActiveEffects } from './vtt-token-visual.js';
import { effectRound } from './vtt-effect-clock.js';
import { setGroupVisibility } from './vtt-group-actions.js';
import { isTurnFinished } from './vtt-turn-flags.js';
import { isTemporarySummonToken, reserveSummonTokens } from './vtt-summon-utils.js';
import { charactersWithoutPawn, controlledCharacterTokens, invocableCharacterTokens, onlineTokenPlayerId, tokenPlayerNames } from './vtt-token-control.js';
import { bandPanel, closeBandPanel, showBandPanel } from './vtt-band-panel.js';

let _traySearch       = '';    // filtre texte appliqué à la réserve
let _reserveFilter    = (() => { try { const value = localStorage.getItem('vtt-reserve-filter') || 'all'; return value === 'online' ? 'player' : value; } catch { return 'all'; } })();
let _bstSearch        = '';    // filtre texte appliqué au bestiaire
let _distributionFilter = 'all'; // all | player | npc | bestiary | improvised
let _placementView = 'reserve';
let _stageFilter = '';
let _stagePage = null;
let _catalogsInView = false;
let _reserveEndObserver = null;
let _npcLimit = NPC_BLOCK;
let _searchDelay = null;
function _stopSearchDelay() {
  clearTimeout(_searchDelay);
  _searchDelay = null;
}
export let _trayTab          = (() => { try { return localStorage.getItem('vtt-tray-tab') || 'reserve'; } catch { return 'reserve'; } })(); // onglet actif du panneau MJ
let _reserveLayout = 'grid';
const _reservePicked = new Set();
let _pageSearch       = '';    // filtre texte appliqué à la liste des pages
let _pageFolderFilter = (() => { try { return localStorage.getItem('vtt-page-folder-filter') || 'all'; } catch { return 'all'; } })();
let _reelCompact      = (() => { try { return localStorage.getItem('vtt-bar-mode') !== 'strip'; } catch { return true; } })();
export const isSceneReelOpen = () => !_reelCompact;
let _reelSortable     = null;
let _reelPopoverSortables = [];
let _reelPopoverOutsideHandler = null;
const _savePageFolderFilter = () => { try { localStorage.setItem('vtt-page-folder-filter', _pageFolderFilter); } catch { /* stockage indisponible */ } };
const _pageFoldClosed = (() => { // dossiers de pages repliés (persistés)
  try { return new Set(JSON.parse(localStorage.getItem('vtt-page-folds') || '[]')); } catch { return new Set(); }
})();
const _savePageFolds = () => { try { localStorage.setItem('vtt-page-folds', JSON.stringify([..._pageFoldClosed])); } catch { /* stockage indisponible */ } };
// Sous-sections togglables (en ligne reste toujours visible) — persistées
// par navigateur via localStorage, défaut : repliées (le MJ regarde d'abord
// les joueurs présents).
const _loadTrayPref = (k, dflt = false) => {
  try { const v = localStorage.getItem('vtt-tray-' + k); return v == null ? dflt : v === '1'; }
  catch { return dflt; }
}
const _saveTrayPref = (k, v) => { try { localStorage.setItem('vtt-tray-' + k, v ? '1' : '0'); } catch { /* stockage indisponible */ } };
const _saveReserveFilter = () => { try { localStorage.setItem('vtt-reserve-filter', _reserveFilter); } catch { /* stockage indisponible */ } };
let _trayOnOpen  = _loadTrayPref('on', true); // « En ligne » ouvert par défaut (joueurs présents à invoquer)
let _trayOffOpen = _loadTrayPref('off');
let _trayNpcOpen = _loadTrayPref('npc');

// Reset du filtre de recherche réserve (appelé par le teardown de vtt.js).
export function _resetTraySearch() {
  _stopSearchDelay();
  _traySearch = _bstSearch = '';
  _catalogsInView = false;
  _npcLimit = NPC_BLOCK;
  _trayHeld = _trayPending = false;
  _reserveEndObserver?.disconnect();
  _reserveEndObserver = null;
  _distributionFilter = 'all';
  _placementView = 'reserve';
  _stagePage = null;
  _stageFilter = '';
  _reservePicked.clear();
}

// Deux inventaires sans recouvrement, une recherche commune et les mêmes
// catégories. Un PJ lié déjà placé ne réapparaît pas comme doublon en réserve.
function _placementType(token) {
  if (token.improvised) return 'improvised';
  return token.type === 'enemy' ? 'bestiary' : token.type;
}
export function currentPlacementView() { return _placementView; }
export function _vttPlacementView(view) {
  _placementView = view === 'stage' ? 'stage' : 'reserve';
  _stageFilter = '';
  _refreshDistributionResults();
}
function _refreshDistributionResults() {
  _npcLimit = NPC_BLOCK;
  const scroller = document.querySelector('#vtt-distribution .vtt-distribution-scroll');
  if (scroller) scroller.scrollTop = 0;
  _renderTraySoon();
}

// ═══════════════════════════════════════════════════════════════════
// TRAY — panneau latéral MJ
// ═══════════════════════════════════════════════════════════════════
export function _vttTraySearch(v) { _traySearch = String(v || ''); _renderTraySoon(); }
export function _vttTrayClearSearch() { _traySearch = ''; _renderTraySoon(); }
export function _vttDistributionSearch(v) {
  _traySearch = String(v || '');
  _bstSearch = _traySearch;
  _stopSearchDelay();
  _searchDelay = setTimeout(() => {
    _searchDelay = null;
    if (!document.getElementById('vtt-distribution')?.classList.contains('open')) return;
    if (_placementView !== 'stage' && _traySearch.trim() && Object.values(VS.tokens).some(({data}) => data?.pageId && !VS.pages[data.pageId])) _requestSceneCatalog();
    _renderTraySoon();
  }, 160);
  _refreshDistributionResults();
}
export function _vttDistributionFilter(filter) {
  if (filter?.startsWith('scene-')) {
    const next = filter.slice(6);
    _stageFilter = _stageFilter === next ? '' : next;
    _refreshDistributionResults();
    return;
  }
  _stageFilter = '';
  _distributionFilter = ['player', 'npc', 'bestiary', 'improvised'].includes(filter) ? filter : 'all';
  if (_distributionFilter === 'all' && _placementView === 'reserve') _catalogsInView = true;
  _reserveFilter = _distributionFilter === 'player' ? 'player' : (_distributionFilter === 'npc' || _distributionFilter === 'improvised' ? 'npc' : 'all');
  _refreshDistributionResults();
}
export function _vttReserveFilter(f) { _reserveFilter = f || 'all'; _saveReserveFilter(); _renderTraySoon(); }
export function _vttReserveLayout(layout) {
  _reserveLayout = layout === 'list' ? 'list' : 'grid';
  try { localStorage.setItem('vtt-reserve-layout', _reserveLayout); } catch { /* stockage indisponible */ }
  _renderTraySoon();
}
export function _vttReservePick(id, event = null) {
  event?.preventDefault?.();
  event?.stopPropagation?.();
  if (_reservePicked.has(id)) _reservePicked.delete(id); else _reservePicked.add(id);
  _renderTraySoon();
}
export function _vttReserveClearPicked() { _reservePicked.clear(); _renderTraySoon(); }
export function _vttReserveDeletePicked() {
  const ids = [..._reservePicked];
  if (ids.length > 400 || ids.some(id => placing.has(id) || !isExtra(VS.tokens[id]?.data))) return;
  return deleteReserveExtras(ids);
}
const _trash = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M9 6V3h6v3M5 6l1 14q0 1 1 1h10q1 0 1-1l1-14M10 10v7m4-7v7"/></svg>';
function _extraTrash(t) {
  if (!isExtra(t)) return '';
  const label = 'Supprimer le figurant : ' + _esc(t.name || 'Sans nom');
  return `<button type="button" class="vtt-extra-trash" data-vtt-fn="_vttDeleteExtra" data-vtt-args="${_esc(t.id)}" aria-label="${label}" title="${label}">${_trash}</button>`;
}

export function sceneReserve(all = Object.values(VS.tokens).map(entry => entry.data)) {
  const pageId = VS.activePage?.id;
  const reserveSeen = new Set(all.filter(t => t.pageId === pageId).map(t => _tokenEntityKey(t)).filter(Boolean));
  return all.filter(t => {
    if ((t.type === 'enemy' && !isExtra(t)) || isTemporarySummonToken(t) || t.pageId === pageId) return false;
    const key = _tokenEntityKey(t);
    if (!key) return true;
    if (reserveSeen.has(key)) return false;
    reserveSeen.add(key);
    return true;
  });
}

const placing = new Set();
async function _placeReserveTokens(ids) {
  const page = VS.activePage;
  if (!STATE.isAdmin || !page || !ids.length || ids.some(id => placing.has(id))) return;
  const valid = new Set(sceneReserve().map(t => t.id));
  const pending = ids.filter(id => valid.has(id));
  if (!pending.length) { _renderTraySoon(); return; }
  const cells = _vttPlacementCells(pending.map(id => VS.tokens[id].data));
  if (!cells.length) return;
  pending.forEach(id => placing.add(id));
  try {
    const ok = await _vttCommitPlacement(pending, cells);
    if (ok) pending.forEach(id => _reservePicked.delete(id));
  } finally {
    pending.forEach(id => placing.delete(id));
    _renderTraySoon();
  }
}
export function _vttReserveCard(id, event = null) {
  if (event?.shiftKey) return _vttReservePick(id, event);
  return _placeReserveTokens([id]);
}
export function _vttReservePlacePicked() { return _placeReserveTokens([..._reservePicked]); }
export function _vttPlaceOnlineReserve() { return _vttBringOnlinePlayers(); }

export async function _vttRevealPageTokens() {
  const review = document.querySelector('#vtt-distribution.open .vtt-stage-reveal');
  if (!STATE.isAdmin || !VS.activePage || !review?.open || review.hidden || _placementView !== 'stage'
      || _traySearch || _distributionFilter !== 'all' || (_stageFilter && _stageFilter !== 'hidden')) return;
  const pageId = VS.activePage.id;
  const ids = review.__hiddenIds || [];
  review.open = false;
  if (!ids.length || ids.some(id => {
    const token = VS.tokens[id]?.data;
    return token?.pageId !== pageId || token.visible !== false;
  })) {
    _renderTraySoon();
    return showNotif('Les pions masqués ont changé. Vérifie la liste.', 'info');
  }
  return setGroupVisibility(ids, true);
}
export function _vttBstSearch(v) { _bstSearch = String(v || ''); _renderTraySoon(); }
export function _vttBstClearSearch() { _bstSearch = ''; _renderTraySoon(); }
// Onglets du panneau MJ (Scènes / Réserve / Bestiaire / Images) — affiche une vue à la fois.
export function _vttTrayTab(tab) {
  _trayTab = tab;
  try { localStorage.setItem('vtt-tray-tab', tab); } catch { /* stockage indisponible */ }
  document.querySelectorAll('#vtt-tray .vtt-tray-tab').forEach((b) => {
    const active = b.dataset.tab === tab;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  document.querySelectorAll('#vtt-tray .vtt-tray-view').forEach((v) => {
    const active = v.dataset.view === tab;
    v.classList.toggle('active', active);
    v.hidden = !active;
  });
  if (tab === 'bestiary') void _loadBestiaryCatalog();
}
export function _vttToggleOn() { _trayOnOpen  = !_trayOnOpen;  _saveTrayPref('on',  _trayOnOpen);  _renderTraySoon(); }
export function _vttToggleOff() { _trayOffOpen = !_trayOffOpen; _saveTrayPref('off', _trayOffOpen); _renderTraySoon(); }
export function _vttToggleNpc() { _trayNpcOpen = !_trayNpcOpen; _saveTrayPref('npc', _trayNpcOpen); _renderTraySoon(); }

// Remplace le contenu seulement s'il a changé : garde le défilement et évite de
// réinjecter (et faire redécoder) des dizaines de portraits à chaque rendu du tray.
function _setHtmlIfChanged(el, html) {
  if (el.__vttHtml === html) return;
  el.__vttHtml = html;
  el.innerHTML = html;
}

// En combat un seul acteur change souvent de PV : garder les autres
// lignes (portraits, survol et focus) et le défilement du volet.
function _drawStageList(el, groups, render, hasPawns) {
  const shape = JSON.stringify([hasPawns, ...groups.map(([,rows]) => rows.map(row => row.token.id))]);
  if (shape !== el.__layout) {
    el.__layout = shape;
    el.__rows = new Map();
    const card = row => {
      const html = render(row);
      el.__rows.set(String(row.token.id), html);
      return html;
    };
    const html = groups.map(([label,rows]) => rows.length
      ? `<div class="vtt-place-group"><div class="vtt-res-group-title">${label} · ${rows.length}</div>${rows.map(card).join('')}</div>`
      : '').join('');
    el.innerHTML = html || `<div class="vtt-tray-empty">${hasPawns ? 'Aucun pion ne correspond à ces filtres.' : 'La scène est vide.'}</div>`;
    return;
  }
  const previous = el.__rows;
  const nodes = el.querySelectorAll('[data-stage-id]');
  let index = 0;
  for (const [,rows] of groups) {
    for (const row of rows) {
      const current = nodes[index++];
      const html = render(row);
      const id = String(row.token.id);
      if (previous.get(id) === html || !current) continue;
      const focus = Array.from(current.children).indexOf(document.activeElement);
      current.outerHTML = html;
      previous.set(id, html);
      if (focus >= 0) {
        const updated = el.querySelectorAll('[data-stage-id]')[index-1];
        updated?.children[focus]?.focus({ preventScroll:true });
      }
    }
  }
}

function _bestiaryPanelHtml(bsts, total) {
  const grid = bsts.length
    ? `<div class="vtt-bst-grid">${bsts.map(b => {
        const { img, pv, ca, vit, family } = b;
        const init = (b.nom || '?')[0].toUpperCase();
        return `<div class="vtt-bst-tile" role="button" tabindex="0" aria-label="Placer ${_esc(b.nom || 'Créature')}" draggable="true" data-pointer-drag data-pointer-ghost="none" data-vtt-drag="beast:${b.id}" data-vtt-fn="_vttPlaceFromBestiary" data-vtt-args="${b.id}"
            title="${_esc(b.nom || 'Créature')} · PV ${pv} · cliquer puis poser sur la carte · Échap pour terminer">
          <div class="vtt-bst-portrait">${img ? `<img src="${_esc(img)}" alt="${_esc(b.nom || '')}" loading="lazy">` : `<span class="vtt-bst-icon">${_esc(init)}</span>`}</div>
          <div class="vtt-bst-info">
            <div class="vtt-bst-name">${_esc(b.nom || 'Créature')}</div>
            ${family ? `<div class="vtt-bst-type">${_esc(family)}</div>` : ''}
            <div class="vtt-bst-meta">
              <span><i>PV</i> ${pv}</span>
              <span><i>CA</i> ${ca}</span>
              ${vit ? `<span><i>VIT</i> ${vit} m</span>` : ''}
            </div>
          </div>
        </div>`;
      }).join('')}</div>`
    : `<div class="vtt-tray-empty">${total ? 'Aucun résultat' : 'Bestiaire vide'}</div>`;
  return `
    <div class="vtt-bst-head">
      <strong>Bestiaire</strong>
      <span>${bsts.length}/${total}</span>
      <i></i>
    </div>
    <div class="vtt-bst-scroll">${grid}</div>`;
}

function _watchReserveEnd(marker, panel) {
  _reserveEndObserver?.disconnect();
  _reserveEndObserver = null;
  if (!marker) return;
  const reveal = () => {
    if (!marker.isConnected || !panel.classList.contains('open')) return;
    if (marker.dataset.reserveEnd === 'npc') _npcLimit += NPC_BLOCK;
    else if (!_catalogsInView) _catalogsInView = true;
    else return;
    _renderTraySoon();
  };
  if (!window.IntersectionObserver) { reveal(); return; }
  _reserveEndObserver = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) reveal();
  }, { root:panel.querySelector('.vtt-distribution-scroll'), rootMargin:'0px 0px 90px' });
  _reserveEndObserver.observe(marker);
}

// Coalesce les rafales de snapshots (chrs/npcs/bsts/toks au mount) → 1 render par tick
let _trayDirty = false;
let _trayHeld = false, _trayPending = false;

// Ne pas remplacer sous la souris la ligne qui porte le glisser-déposer.
// PV, présence et chargements tardifs sont appliqués ensemble au relâchement.
export function holdTray(active) {
  _trayHeld = active;
  if (!active && _trayPending) {
    _trayPending = false;
    _renderTraySoon();
  }
}
export function _renderTraySoon() {
  if (_trayDirty) return;
  _trayDirty = true;
  queueMicrotask(() => { _trayDirty = false; _renderTray(); });
}

export function _renderTray() {
  try { return _renderTrayImpl(); }
  catch (e) { _vttPanelError('Panneau MJ', e, 'vtt-tray'); }
}
export function _renderTrayImpl() {
  refreshSceneRoster();
  if (!STATE.isAdmin) { _renderPageTabs(); return; }
  // Les placements du MJ se reconstruisent à la demande à partir du cache.
  if (!document.getElementById('vtt-distribution')?.classList.contains('open')) return;
  if (_trayHeld) { _trayPending = true; return; }
  const sceneName = document.getElementById('vtt-distribution-scene');
  if (sceneName) sceneName.textContent = VS.activePage?.name || 'Aucune scène active';
  const onlineTs = Date.now();
  const isOnline = token => !!onlineTokenPlayerId(token, VS.characters, VS.presence, onlineTs);
  const combat = VS.session?.combat;
  if (_stagePage !== VS.activePage?.id) {
    _stagePage = VS.activePage?.id;
    _stageFilter = '';
  }
  if (!combat?.active && _stageFilter === 'ready') _stageFilter = '';
  // _live recalcule tout l'état effectif (fiche, buffs, états) à chaque appel ;
  // les tris l'appellent dans leurs comparateurs → des centaines d'appels par rendu.
  // Les données ne bougent pas pendant ce rendu synchrone : un calcul par token suffit.
  const liveCache = new Map();
  const live = token => {
    if (!liveCache.has(token)) liveCache.set(token, _live(token));
    return liveCache.get(token);
  };

  const all     = Object.values(VS.tokens).map(e => e.data);
  const onPage  = all.filter(t => t.pageId === VS.activePage?.id);
  const blockedSummons = reserveSummonTokens(all);
  const reserve = sceneReserve(all);
  const edgeReserveCount = document.getElementById('vtt-edge-reserve-count');
  if (edgeReserveCount) edgeReserveCount.textContent = String(reserve.length);
  const tokenInitial = (token, liveData = live(token)) => String(liveData?.displayName || token?.name || '?').trim().charAt(0).toUpperCase() || '?';
  const playerLabel = token => tokenPlayerNames(token, VS.characters, STATE.adventure, VS.presence).owner || 'Joueur';
  const sortTokensByName = tokens => [...tokens].sort((a, b) =>
    (live(a).displayName ?? a.name ?? '').localeCompare(live(b).displayName ?? b.name ?? '', 'fr', { sensitivity:'base' }));

  const staged = _placementView === 'stage';
  const filter = _distributionFilter;
  // Le premier écran de « Tout » attend les PJ avant que sa hauteur ne
  // déclenche, à tort, le chargement du bestiaire ou des PNJ plus bas.
  const players = !staged && (filter === 'all' || filter === 'player') ? _playerReserveStatus() : 'ready';
  const loadingPlayers = players === 'loading';
  const lazyTail = !staged && filter === 'all' && !_catalogsInView && !_traySearch.trim();
  const showBestiary = !staged && !lazyTail && (filter === 'all' || filter === 'bestiary');
  if (showBestiary && !_searchDelay) void _loadBestiaryCatalog();
  const npcsWindow = !staged && !lazyTail && ['all','npc','improvised'].includes(filter)
    ? (_searchDelay ? {pending:true} : _requestNpcReserve(filter, _traySearch, _npcLimit)) : null;
  const moreNpcs = npcsWindow?.more || npcsWindow?.pending;
  const marker = players === 'unavailable'
    ? '<div class="vtt-res-retry" role="status">Personnages indisponibles<button type="button" data-vtt-fn="_vttRetryPlayers">Réessayer</button></div>'
    : loadingPlayers ? '<div class="vtt-res-group-title" role="status">Chargement des personnages…</div>'
    : lazyTail ? '<div class="vtt-res-group-title" data-reserve-end>PNJ et bestiaire…</div>'
    : moreNpcs ? `<div class="vtt-res-group-title" ${npcsWindow.pending ? 'role="status"' : 'data-reserve-end="npc"'}>Chargement des PNJ…</div>` : '';
  const states = new Map();
  const sceneMatch = sceneTokenSearch(_traySearch);
  const ordered = staged ? sceneRoster(onPage, VS.activePage?.id, t => live(t).displayName || t.name) : [];
  if (staged) {
    for (const {token:t,ordinal} of ordered) {
      const ld = live(t);
      const ko = ld.displayHp != null && ld.displayHp <= 0;
      const effects = tokenActiveEffects(terrainToken(t), CONDITION_BY_ID, effectRound(combat));
      const done = isTurnFinished(t, combat);
      states.set(t, {
        ordinal, effects, ko, done, hidden:t.visible === false,
        affected:effects.length > 0,
        wounded:ko || (ld.displayHp != null && ld.displayHp < ld.displayHpMax),
        ready:!done && !ko,
      });
    }
  }
  const matches = t => {
    if (filter !== 'all' && _placementType(t) !== filter) return false;
    if (lazyTail && t.type !== 'player') return false;
    if (!_traySearch) return true;
    const npc = VS.npcs?.[t.npcId];
    if (!staged && npc && npcMatches(npc, _traySearch)) return true;
    const text = [live(t).displayName || t.name, t.role, npc?.role, npc?.lieu,
      states.get(t)?.effects.map(e => e.label).join(' '),
      t.type === 'player' && playerLabel(t) || '', VS.pages[t.pageId]?.name].filter(Boolean).join(' ');
    return staged ? sceneMatch(text,states.get(t)?.ordinal) : _searchIncludes(text, _traySearch);
  };
  const bsts = showBestiary ? Object.values(VS.bestiary || {}).filter(b =>
    !_bstSearch || _searchIncludes([b.nom, b.type, b.famille, b.categorie].filter(Boolean).join(' '), _bstSearch)) : [];
  const sceneMatches = onPage.filter(matches);
  const visibleOnPage = !staged || !_stageFilter ? sceneMatches : sceneMatches.filter(t => states.get(t)[_stageFilter]);
  const searched = reserve.filter(matches);
  const available = searched.length + bsts.length;
  const reserveIds = new Set(reserve.map(t => t.id));
  for (const id of _reservePicked) if (!reserveIds.has(id)) _reservePicked.delete(id);
  const panel = document.getElementById('vtt-distribution');
  panel.dataset.view = _placementView;
  const search = panel.querySelector('#vtt-distribution-search');
  if (search) search.placeholder = staged ? 'Nom, numéro, effet…' : 'Nom, joueur, lieu, famille…';
  panel.querySelectorAll('.vtt-place-scopes button').forEach(button => {
    const stage = button.dataset.vttArgs === 'stage';
    button.setAttribute('aria-pressed', String(stage === staged));
    button.querySelector('span').textContent = stage ? String(visibleOnPage.length)
      : staged ? '' : players === 'unavailable' ? '—' : loadingPlayers || lazyTail || moreNpcs ? (available ? `${available}+` : '…') : String(available);
  });
  panel.querySelectorAll('[data-vtt-distribution-filter]').forEach(button => {
    const active = button.dataset.vttDistributionFilter === filter;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  const distributionCount = document.getElementById('vtt-distribution-count');
  if (distributionCount) distributionCount.textContent = staged
    ? 'Nom : centrer sur le pion · Livre : voir sa fiche.'
    : filter === 'bestiary' ? 'Choisis une créature, puis clique sur ses cases.'
      : 'Clique pour placer au centre ou glisse sur la carte.';
  const stageSection = panel.querySelector('.vtt-reserve-stage');
  if (stageSection) stageSection.hidden = !staged;
  if (!staged) stageSection?.querySelector('.vtt-stage-reveal')?.removeAttribute('open');
  const create = document.getElementById('vtt-improv-launch');
  const encounters = document.getElementById('vtt-encounters-launch');
  if (encounters) encounters.hidden = staged || !!_traySearch || !['all','bestiary'].includes(filter);
  const creator = document.getElementById('vtt-improv-card');
  if (create) create.hidden = staged || !creator?.hidden || !!_traySearch || ['player','bestiary'].includes(filter);

  const mkItem = ({ token:t, full, base, ordinal }) => {
    const ld = live(t);
    const hpKnown = ld.displayHp != null && ld.displayHpMax > 0;
    const rat = hpKnown ? Math.max(0, Math.min(1, ld.displayHp / ld.displayHpMax)) : 0;
    const remove = t.type === 'enemy' && !isExtra(t);
    const name = _esc(full);
    const id = _esc(t.id);
    const { effects, ko, hidden, done } = states.get(t);
    const action = remove ? 'Supprimer de la scène' : isTemporarySummonToken(t) ? 'Dissiper cette invocation' : 'Renvoyer en réserve';
    const current = combat?.active && combat.activeTokenId === t.id;
    const indicator = ko ? 'K.O.' : done ? 'Terminé' : current ? 'En jeu' : '';
    const clues = effects.map(e => e.label + (Number.isFinite(e.turnsLeft) ? ' (' + e.turnsLeft + ' t.)' : ''));
    const details = [hpKnown ? `${ld.displayHp}/${ld.displayHpMax} PV` : null,
      ld.caBadge != null ? 'CA ' + ld.caBadge : null, hidden ? 'Masqué' : null,
      clues.length ? clues[0] + (clues.length > 1 ? ' +' + (clues.length-1) : '') : null].filter(Boolean).join(' · ');
    const hint = _esc(['Centrer sur ' + full, indicator, ...clues].filter(Boolean).join(' · '));
    const see = hidden ? 'Révéler' : 'Masquer';
    const sheet = t.beastId && VS.bestiary[t.beastId] ? `<button type="button" class="vtt-place-book"
      data-vtt-fn="_vttSelectFromTray" data-vtt-args="${id}|creature" title="Fiche de ${name}" aria-label="Fiche de ${name}">${_insIcon('book')}</button>` : '';
    return `<div class="vtt-place-row${VS.selected === t.id ? ' active' : ''}${ko ? ' is-ko' : ''}${hidden ? ' is-hidden' : ''}" data-stage-id="${id}">
      <button type="button" class="vtt-place-focus" data-vtt-fn="_vttSelectFromTray" data-vtt-args="${id}" title="${hint}">
        <span class="vtt-place-avatar" style="--hp:${Math.round(rat * 100)}%;--hc:${hpKnown ? hpColor(rat) : 'var(--border)'}">
          ${ld.displayImage ? `<img src="${_esc(ld.displayImage)}" alt="" loading="lazy">` : `<i>${_esc(tokenInitial(t, ld))}</i>`}
        </span><span class="vtt-stage-title"><strong><b>${_esc(base)}</b>${ordinal != null ? `<em>${ordinal}</em>` : ''}
          ${indicator ? `<i>${indicator}</i>` : ''}</strong>${details ? `<small>${_esc(details)}</small>` : ''}</span>
      </button>
      ${sheet}
      <button type="button" class="vtt-stage-eye" data-vtt-fn="_vttToggleVisible" data-vtt-args="${id}" title="${see} ${name}" aria-label="${see} ${name}">${_insIcon(hidden ? 'eyeoff' : 'eye')}</button>
      <button type="button" class="vtt-place-remove" data-vtt-fn="${remove ? '_vttDeleteToken' : '_vttRetireToken'}" data-vtt-args="${id}" aria-label="${action} : ${name}" title="${action}">${_insIcon(remove ? 'close' : 'undo')}</button>
      ${_extraTrash(t)}
    </div>`;
  };

  const mkResLine = t => {
    const ld = live(t);
    const col = TYPE_COLOR[t.type] ?? '#888';
    const online = t.type === 'player' && isOnline(t);
    const pageName = t.pageId && t.pageId !== VS.activePage?.id ? (VS.pages[t.pageId]?.name || 'autre scène') : '';
    const hpKnown = ld.displayHp !== null && ld.displayHpMax !== null;
    const level = t.characterId ? Number(VS.characters?.[t.characterId]?.niveau || VS.characters?.[t.characterId]?.level || 0) : 0;
    const npc = t.npcId ? VS.npcs?.[t.npcId] : null;
    const subline = t.type === 'player'
      ? `${playerLabel(t)}${level ? ` · Nv ${level}` : ''}`
      : [t.role || npc?.role || (t.improvised ? 'Figurant' : 'PNJ'), npc?.lieu].filter(Boolean).join(' · ');
    const statusDot = t.type === 'player'
      ? `<span class="vtt-res-line-status ${online ? 'is-online' : ''}" title="${online ? 'En ligne' : 'Hors ligne'}"></span>` : '';
    const name = _esc(ld.displayName ?? t.name);
    return `<div class="vtt-res-line ${pageName ? 'is-elsewhere' : ''}${t.type === 'player' && !online ? ' is-offline' : ''}${_reservePicked.has(t.id) ? ' is-picked' : ''}" role="button" tabindex="0" aria-label="Placer ${name}" draggable="true" data-pointer-drag data-pointer-ghost="none" data-vtt-drag="token:${t.id}" data-vtt-fn="_vttReserveCard" data-vtt-args="${t.id}|$event" title="Placer ${name} (clic · Maj+clic pour sélectionner · glisser sur la carte)">
      ${pageName && !isExtra(t) ? `<span class="vtt-res-where" title="Actuellement sur ${_esc(pageName)}">sur ${_esc(pageName)}</span>` : ''}
      <button type="button" class="vtt-res-check" data-vtt-fn="_vttReservePick" data-vtt-args="${t.id}|$event" title="Sélectionner" aria-label="Sélectionner ${name}" aria-pressed="${_reservePicked.has(t.id)}">✓</button>
      <span class="vtt-res-line-dot" style="border-color:${col};color:${col}">
        ${ld.displayImage ? `<img src="${_esc(ld.displayImage)}" alt="" loading="lazy">` : `<span>${_esc(tokenInitial(t, ld))}</span>`}
        ${statusDot}
      </span>
      <span class="vtt-res-line-main">
        <span class="vtt-res-line-name">${name}</span>
        <span class="vtt-res-line-meta"><i>${_esc(isExtra(t) && pageName ? 'Sur ' + pageName : subline)}</i></span>
        ${hpKnown ? `<span class="vtt-res-hp"><i style="width:${Math.round((ld.displayHp / Math.max(1, ld.displayHpMax)) * 100)}%;background:${hpColor(ld.displayHp / Math.max(1, ld.displayHpMax))}"></i></span>` : '<span class="vtt-res-hp"></span>'}
      </span>
      ${isExtra(t) ? _extraTrash(t) : `<span class="vtt-res-line-actions">
        <span class="vtt-res-line-place" title="Placer sur la scène">＋ <em>Placer</em></span>
      </span>`}
    </div>`;
  };

  const scEl = document.getElementById('vtt-scene-tokens');
  if (scEl && staged) {
    const facets = [
      ...(combat?.active ? [['ready','À jouer','Tour non terminé, hors K.O.']] : []),
      ['wounded','Blessés','PV manquants ou K.O.'],
      ['affected','Effets','Avec un état ou un effet actif'],
      ['hidden','Masqués','Invisibles aux joueurs'],
    ];
    const controls = panel.querySelector('.vtt-stage-filters');
    if (controls) {
      const current = controls.contains(document.activeElement) ? document.activeElement.dataset.vttArgs : '';
      _setHtmlIfChanged(controls,facets.map(([key,title,tip]) => {
        const count = sceneMatches.filter(t => states.get(t)[key]).length;
        return `<button type="button" aria-pressed="${_stageFilter === key}" title="${tip}"
          data-vtt-fn="_vttDistributionFilter" data-vtt-args="scene-${key}">${title} <b>${count}</b></button>`;
      }).join(''));
      if (current && !controls.contains(document.activeElement)) {
        Array.from(controls.children).find(el => el.dataset.vttArgs === current)?.focus({ preventScroll:true });
      }
    }
    const shown = new Set(visibleOnPage);
    const rows = ordered.filter(row => shown.has(row.token));
    const review = panel.querySelector('.vtt-stage-reveal');
    if (review) {
      const hidden = rows.filter(row => row.token.visible === false);
      const ids = hidden.map(row => row.token.id);
      // L'aperçu sert aussi de liste blanche. Une arrivée n'ajoute pas
      // silencieusement une créature à la liste à révéler.
      review.hidden = !ids.length || !!_traySearch || filter !== 'all' || !!(_stageFilter && _stageFilter !== 'hidden');
      if (review.hidden || review.__page !== VS.activePage?.id || review.__hiddenIds?.length !== ids.length
          || ids.some((id,i) => review.__hiddenIds[i] !== id)) {
        review.open = false;
      }
      review.__page = VS.activePage?.id;
      review.__hiddenIds = ids;
      if (!review.hidden) {
        review.querySelector('summary').textContent = ids.length === 1 ? 'Révéler le pion masqué' : `Révéler les ${ids.length} pions masqués`;
        review.querySelector('p').textContent = hidden.map(row => row.full).join(' · ');
      }
    }
    const groups = [
      ['Joueurs', rows.filter(r => r.token.type === 'player')],
      ['PNJ', rows.filter(r => r.token.type === 'npc')],
      ['Adversaires', rows.filter(r => r.token.type === 'enemy')],
      ['Autres', rows.filter(r => !['player','npc','enemy'].includes(r.token.type))],
    ];
    _drawStageList(scEl, groups, mkItem, onPage.length > 0);
  }

  const reEl = document.getElementById('vtt-reserve-body');
  if (reEl) {
    const showReserve = !staged && filter !== 'bestiary';
    const presentPlayers = sortTokensByName(searched.filter(t => t.type === 'player' && isOnline(t)));
    const absentPlayers  = sortTokensByName(searched.filter(t => t.type === 'player' && !isOnline(t)));
    const npcs           = sortTokensByName(searched.filter(t => t.type === 'npc' && !t.improvised));
    const improvised     = sortTokensByName(searched.filter(t => !!t.improvised));
    const mkBlock = (label, items) => {
      if (!items.length) return '';
      return `<div class="vtt-res-group-title">${label} · ${items.length}</div>` + items.map(mkResLine).join('');
    };
    const list = searched.length
      ? mkBlock('Joueurs en ligne', presentPlayers)
        + mkBlock('Joueurs hors ligne', absentPlayers)
        + mkBlock('PNJ', npcs)
        + mkBlock('Figurants', improvised)
      : bsts.length || marker ? '' : `<div class="vtt-tray-empty">${_traySearch || filter !== 'all' ? 'Aucun résultat à placer.' : 'Tous les personnages sont placés.'}</div>`;
    const onlineReserveCount = reserve.filter(t => t.type === 'player' && isOnline(t)).length;
    const allExtras = _reservePicked.size <= 400 && [..._reservePicked].every(id => isExtra(VS.tokens[id]?.data));
    const trash = allExtras ? `<button type="button" class="vtt-extra-trash" data-vtt-fn="_vttReserveDeletePicked" title="Supprimer les figurants sélectionnés" aria-label="Supprimer les figurants sélectionnés">${_trash}</button>` : '';
    const selectionBar = _reservePicked.size ? `<div class="vtt-res-selection"><span><b>${_reservePicked.size}</b> sélectionné${_reservePicked.size > 1 ? 's' : ''}</span>${trash}<button type="button" data-vtt-fn="_vttReserveClearPicked">Annuler</button><button type="button" class="primary" data-vtt-fn="_vttReservePlacePicked">＋ Placer</button></div>` : '';
    const selection = document.getElementById('vtt-placement-selection');
    if (selection) {
      selection.hidden = staged || !_reservePicked.size;
      _setHtmlIfChanged(selection, staged ? '' : selectionBar);
    }
    reEl.hidden = !showReserve;
    _setHtmlIfChanged(reEl, showReserve ? `
      ${blockedSummons.length ? `<div class="vtt-res-summon-warning"><span>🐾 ${plural(blockedSummons.length, 'invocation')} bloquée${blockedSummons.length > 1 ? 's' : ''}</span><button type="button" data-vtt-fn="_vttClearReserveSummons">Dissiper</button></div>` : ''}
      <div class="vtt-res-scroll vtt-res-cards is-list${_reservePicked.size ? ' is-selecting' : ''}">${list}${marker}</div>` : '');
    _watchReserveEnd(reEl.querySelector('[data-reserve-end]'), panel);

    const bringEl = document.getElementById('vtt-bring-group');
    if (bringEl) {
      const onlineReserve = reserve.filter(t => t.type === 'player' && isOnline(t));
      const pageNames = [...new Set(onlineReserve.map(token => VS.pages?.[token.pageId]?.name).filter(Boolean))];
      bringEl.hidden = staged || !!_traySearch || !onlineReserveCount || !['all','player'].includes(_distributionFilter);
      _setHtmlIfChanged(bringEl, !bringEl.hidden ? `<div class="vtt-bring-avatars">${onlineReserve.slice(0,4).map(token => { const ld = live(token); const initial = tokenInitial(token, ld); return `<span>${ld.displayImage ? `<img src="${_esc(ld.displayImage)}" alt="">` : _esc(initial)}</span>`; }).join('')}</div><span><b>${plural(onlineReserveCount, 'personnage')} en ligne</b><small>${pageNames.length === 1 ? `sur ${_esc(pageNames[0])}` : pageNames.length > 1 ? `sur ${pageNames.length} autres scènes` : 'à placer sur cette scène'}</small></span><button type="button" data-vtt-fn="_vttBringOnlinePlayers">Amener</button>` : '');
    }
  }

  const beEl = document.getElementById('vtt-bestiary-body');
  if (beEl) {
    beEl.hidden = staged || !showBestiary || (!bsts.length && filter !== 'bestiary');
    if (beEl.hidden) return;
    const entries = bsts
      .sort((a, b) => (a.nom || '').localeCompare(b.nom || '', 'fr', { sensitivity: 'base' }))
      .map(b => ({
        id: b.id,
        nom: b.nom || '',
        img: normalizeImageUrl(b.imageUrl || b.photoURL || b.photo || b.avatar || b.portraitUrl || ''),
        pv: parseInt(b.pvMax ?? b.pv ?? b.hpMax ?? 0, 10) || '?',
        ca: parseInt(b.ca ?? b.defense ?? 0, 10) || '?',
        vit: parseInt(b.vitesse ?? b.speed ?? b.movement ?? 0, 10) || 0,
        family: b.type || b.famille || b.categorie || '',
      }));
    // Le tray se redessine à chaque PV, déplacement de token ou signal de présence,
    // alors que le bestiaire ne change presque jamais. Ses portraits sont souvent
    // intégrés en base64 (~10 Mo d'HTML) : les réinjecter à chaque fois gelait
    // Firefox plusieurs secondes (« ce script ralentit la page »). On ne reconstruit
    // donc que si ce qui est affiché change (signature légère, sans les images entières).
    const total = Object.keys(VS.bestiary).length;
    const sig = JSON.stringify([total, ...entries.map(b => [b.id, b.nom, b.pv, b.ca, b.vit, b.family, b.img.length, b.img.slice(-32)])]);
    if (beEl.__vttSig !== sig) {
      beEl.__vttSig = sig;
      beEl.innerHTML = _bestiaryPanelHtml(entries, total);
    }
  }

}

// ═══════════════════════════════════════════════════════════════════
// PAGES
// ═══════════════════════════════════════════════════════════════════
function _pageTokens(pageId) {
  const toks = Object.values(VS.tokens || {}).map(e => e?.data || e).filter(t => t?.pageId === pageId);
  return {
    total: toks.length,
    players: toks.filter(t => t.type === 'player').length,
    npcs: toks.filter(t => t.type === 'npc').length,
    enemies: toks.filter(t => t.type === 'enemy').length,
  };
}

function _pageFolderLabel(folder) {
  return (folder || '').trim() || 'Sans dossier';
}

function _pageSmartSort(a, b) {
  return (a.order ?? 0) - (b.order ?? 0);
}

export function _pageThumbUrl(p) {
  const imgs = Array.isArray(p?.backgroundImages) ? p.backgroundImages : [];
  const backdrop = sceneBackdrop(imgs);
  if (backdrop && resolveMapImageUrl(backdrop)) return resolveMapImageUrl(backdrop);
  for (const image of imgs) {
    const resolved = resolveMapImageUrl(image);
    if (resolved) return resolved;
  }
  return '';
}

function _pageCard(p, broadcastId, { showFolder = false } = {}) {
  const audience = sceneAudience(p.id);
  const isPlayers = p.id === broadcastId || !!audience;
  const isMj = p.id === VS.activePage?.id;
  const stats = _pageTokens(p.id);
  const bgCount = Array.isArray(p.backgroundImages) ? p.backgroundImages.length : 0;
  const thumb = _pageThumbUrl(p);
  const cls = isMj && isPlayers ? 'mj-and-players' : isMj ? 'mj' : isPlayers ? 'players' : '';
  const status = [
    isMj ? '<span class="vtt-page-status is-mj" title="Votre vue">VOUS</span>' : '',
    isPlayers ? `<span class="vtt-page-status is-live" title="Scène envoyée aux joueurs">${audience ? plural(audience,'joueur') : splitScenes() ? 'Principal' : 'Joueurs'}</span>` : '',
    p.fogEnabled ? '<span class="vtt-page-status is-fog" title="Éclairage dynamique actif">◐ ÉCLAIRAGE</span>' : '',
  ].join('');
  const tokenSummary = stats.total
    ? `<span title="${stats.players} joueur(s), ${stats.npcs} PNJ, ${stats.enemies} ennemi(s)">♟ ${stats.total}</span>`
    : '';
  const sendIcon = '<svg class="vtt-page-action-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="2"/><path d="M8 8a5.6 5.6 0 0 0 0 8M16 8a5.6 5.6 0 0 1 0 8M5 5a10 10 0 0 0 0 14M19 5a10 10 0 0 1 0 14"/></svg>';
  return `<div class="vtt-page-item ${cls}" data-page-id="${p.id}" data-vtt-fn="_vttSwitchPage" role="button" data-vtt-args="${p.id}" title="Ouvrir ${_esc(p.name)}">
    <span class="vtt-page-item-grip" title="Glisser pour déplacer">⠿</span>
    <div class="vtt-page-thumb ${thumb ? '' : 'is-empty'}">
      ${thumb ? `<img src="${_esc(thumb)}" alt="Aperçu de ${_esc(p.name)}" loading="lazy">` : '<span class="vtt-page-thumb-grid" aria-hidden="true"></span>'}
    </div>
    <div class="vtt-page-item-main">
      <div class="vtt-page-item-top">
        <span class="vtt-page-item-name">${_esc(p.name)}</span>
      </div>
      <div class="vtt-page-item-meta">
        ${showFolder ? `<span class="is-folder">${_esc(_pageFolderLabel(p.folder))}</span>` : ''}
        <span>${p.cols||24} × ${p.rows||18}</span>
        <span>${bgCount ? `${plural(bgCount, 'carte')}` : 'Sans carte'}</span>
        ${tokenSummary}
      </div>
      <div class="vtt-page-item-status">${status}</div>
    </div>
    <div class="vtt-page-item-side">
      ${isPlayers ? '' : `<button type="button" class="vtt-page-item-menu vtt-page-item-send" data-vtt-fn="_vttSendToPage" data-vtt-args="${p.id}" title="Envoyer les joueurs sur cette scène" aria-label="Envoyer les joueurs sur ${_esc(p.name)}">${sendIcon}</button>`}
      <button type="button" class="vtt-page-item-menu" data-vtt-fn="_vttPageMenu" data-vtt-args="$event|${p.id}" title="Autres actions de la scène" aria-label="Actions pour ${_esc(p.name)}" aria-haspopup="menu">•••</button>
    </div>
  </div>`;
}

function sceneCommand(icon, label, action, args) {
  return { label:`${ri(icon)}<span>${_esc(label)}</span>`, action, args };
}

const sceneMenuLabel = text => ({label:`<strong class="vtt-scene-menu-heading">${_esc(text)}</strong>`});

const splitScenes = () => Object.keys(VS.session?.playerPages || {}).length > 0;
const sceneAudience = id => Object.values(VS.session?.playerPages || {}).filter(at => at === id).length;
const sceneStatusKey = () => JSON.stringify([VS.session?.combatHolds,VS.session?.playerPages]);

export function _pageMenuItems(pageId) {
  const page = VS.pages[pageId];
  if (!page || !STATE.isAdmin) return [];
  const live = sharedScene(VS.session,pageId);
  const preview = VS.activePage?.id === pageId;
  const items = [sceneMenuLabel(page.name || 'Sans nom')];
  const held = VS.session?.combatHolds?.[pageId];
  if (preview && held) items.push(..._holdMenu(held));
  if (!preview) items.push(sceneCommand('eye', live ? 'Rejoindre les joueurs' : 'Ouvrir en privé', '_vttOpenSceneFromPopover', pageId));
  if (!db.training) {
    items.push(sceneCommand('grid', 'Versions par groupe…', '_vttGroupScene', pageId));
    items.push(sceneCommand('scene','Ambiance et météo…','_vttAtmosphere',pageId));
    if (preview) items.push(sceneCommand('scene','Événements de la scène…','_vttSceneEvents',pageId));
    if (preview) items.push(sceneCommand('grid','Décor interactif…','_vttSceneDecor',pageId));
    if (preview) items.push(sceneCommand('play','Défi collectif…','_vttChallenge',pageId));
  }
  items.push(sceneCommand('pencil', 'Modifier la scène', '_vttEditPage', pageId));
  if (splitScenes() && !held) items.push(sceneCommand('share','Réunir le groupe ici…','_vttReunite',pageId));
  else if (!live && !held) items.push(sceneCommand('share', 'Envoyer les joueurs ici', '_vttSendToPage', pageId));
  return [
    ...items, '---',
    sceneCommand('new', 'Ajouter des images…', '_vttAddPageImages', pageId),
    sceneCommand('scene', 'Remplacer le fond…', '_vttReplacePageMap', pageId),
    sceneCommand('folder', 'Déplacer vers…', '_vttPageMoveMenu', `$event|${pageId}`),
    sceneCommand('copy', 'Dupliquer sans les pions', '_vttDuplicatePage', pageId),
    ...(live && splitScenes() ? [] : ['---',live
      ? sceneCommand('withdraw', 'Arrêter le partage', '_vttWithdrawPage', pageId)
      : sceneCommand('trash', 'Supprimer la scène', '_vttDeletePage', pageId)]),
  ];
}

export function _vttPageMoveMenu(event, pageId) {
  event?.preventDefault?.();
  event?.stopPropagation?.();
  const page = VS.pages?.[pageId];
  if (!page) return;
  const folders = arrangedScenes().map(g => g.folder).filter(Boolean);
  const rect = event?.target?.closest?.('button')?.getBoundingClientRect?.();
  _showCtxMenu(event?.clientX || rect?.left || 0, event?.clientY || rect?.bottom || 0, [
    sceneMenuLabel(`Déplacer « ${page.name || 'Sans nom'} »`),
    ...['', ...folders].map(folder => sceneCommand((page.folder || '').trim() === folder ? 'check' : 'folder',
      _pageFolderLabel(folder), '_vttMovePageToFolder', `${pageId}|${encodeURIComponent(folder)}`)),
  ]);
}

export async function _vttMovePageToFolder(pageId, encodedFolder = '') {
  const page = VS.pages?.[pageId]; if (!page) return;
  const folder = encodedFolder ? decodeURIComponent(encodedFolder) : '';
  if ((page.folder || '').trim() === folder) return;
  const order = nextSceneOrder(VS.pages, folder);
  try {
    await updateDoc(_pgRef(pageId), { folder, order });
    Object.assign(page, { folder, order });
    _renderSceneReel();
    showNotif(`Scène déplacée vers « ${_pageFolderLabel(folder)} ».`, 'success');
  } catch (error) {
    console.error('[vtt] déplacement scène', error);
    showNotif('Impossible de déplacer la scène.', 'error');
  }
}

export function _vttPageMenu(e, pageId) {
  e?.preventDefault?.();
  e?.stopPropagation?.();
  const anchor = e?.target?.closest?.('button, [data-page-id]') || e?.currentTarget;
  const rect = anchor?.getBoundingClientRect?.();
  _showCtxMenu(e?.clientX || rect?.left || 0, e?.clientY || rect?.bottom || 0, _pageMenuItems(pageId));
}

function _bindPageContextMenus(el) {
  el.querySelectorAll('.vtt-page-item').forEach(card => {
    card.oncontextmenu = e => _vttPageMenu(e, card.dataset.pageId);
  });
  el.querySelectorAll('[data-page-folder-context]').forEach(header => {
    header.oncontextmenu = e => {
      e.preventDefault();
      e.stopPropagation();
      const encoded = header.dataset.pageFolderContext || '';
      const folder = encoded ? decodeURIComponent(encoded) : '';
      const closed = _pageFoldClosed.has(folder);
      _showCtxMenu(e.clientX, e.clientY, [
        { label:`Dossier · ${_esc(_pageFolderLabel(folder))}` },
        { label:'＋ Nouvelle scène ici', action:'_vttAddPage', args:encoded },
        { label:folder ? '✏️ Renommer le dossier' : '📁 Ranger dans un dossier', action:'_vttPageFolderRename', args:encoded },
        '---',
        { label:closed ? '▾ Déplier le dossier' : '▸ Replier le dossier', action:'_vttPageFolderToggle', args:encoded },
      ]);
    };
  });
}

// ─ Navigateur de scènes dans le tray (MJ) ──────────────────────────
export function _renderPageList() {
  const el=document.getElementById('vtt-tray-pages'); if (!el) return;
  const broadcastId=VS.session.activePageId;
  const all=Object.values(VS.pages).sort((a,b)=>(a.order??0)-(b.order??0));

  const ae = document.activeElement;
  const searchFocused = ae?.id === 'vtt-page-search' && el.contains(ae);
  const caretPos = searchFocused ? ae.selectionStart : null;
  const _listTop = el.querySelector('.vtt-page-list')?.scrollTop ?? 0;

  if (!all.length) {
    el.innerHTML=`<div class="vtt-tray-empty">Aucune scène<br><small>Crée ta première scène avec ＋ Nouvelle</small></div>`;
    return;
  }

  const q = String(_pageSearch || '').trim();
  const foldersRaw = [...new Set(all.map(p => (p.folder||'').trim()))];
  const fOrder = Array.isArray(VS.session.pageFolderOrder) ? VS.session.pageFolderOrder : [];
  const fIdx = f => { const i = fOrder.indexOf(f); return i < 0 ? 1e9 : i; };
  const orderedFolders = foldersRaw.sort((a,b)=>{
    if (a==='') return 1; if (b==='') return -1;
    const d = fIdx(a) - fIdx(b); if (d) return d;
    return a.localeCompare(b,'fr',{sensitivity:'base'});
  });
  if (_pageFolderFilter !== 'all' && !orderedFolders.includes(_pageFolderFilter)) {
    _pageFolderFilter = 'all';
    _savePageFolderFilter();
  }

  const matches = p => {
    const folder = (p.folder || '').trim();
    if (_pageFolderFilter !== 'all' && folder !== _pageFolderFilter) return false;
    if (!q) return true;
    return _searchIncludes(`${p.name || ''} ${folder}`, q);
  };

  const filtered = all.filter(matches);
  const mjPage = VS.activePage;
  const playersPage = VS.pages[broadcastId];
  const sameLivePage = !!(mjPage?.id && mjPage.id === broadcastId);
  const liveSummary = `
    <div class="vtt-page-live-summary${sameLivePage ? ' is-synced' : ''}">
      <button type="button" class="vtt-page-live-card is-mj" ${mjPage ? `data-vtt-fn="_vttSwitchPage" data-vtt-args="${mjPage.id}" title="Ouvrir votre scène"` : 'disabled'}>
        <small><i></i>Votre vue</small><strong>${_esc(mjPage?.name || 'Aucune scène')}</strong>
      </button>
      <button type="button" class="vtt-page-live-card is-players" ${playersPage ? `data-vtt-fn="_vttSwitchPage" data-vtt-args="${playersPage.id}" title="Ouvrir la scène des joueurs"` : 'disabled'}>
        <small><i></i>Joueurs</small><strong>${_esc(playersPage?.name || 'Aucune scène envoyée')}</strong>
      </button>
    </div>`;
  const folderChips = [
    `<button type="button" class="vtt-page-folder-chip ${_pageFolderFilter === 'all' ? 'active' : ''}" data-vtt-fn="_vttPageFolderFilter" data-vtt-args="all">Toutes <b>${all.length}</b></button>`,
    ...orderedFolders.map(f => {
      const count = all.filter(p => (p.folder||'').trim() === f).length;
      const arg = encodeURIComponent(f);
      return `<button type="button" class="vtt-page-folder-chip ${_pageFolderFilter === f ? 'active' : ''}" data-vtt-fn="_vttPageFolderFilter" data-vtt-args="${arg}" data-page-folder-context="${arg}" title="Filtrer · clic droit pour ajouter une scène">${_esc(_pageFolderLabel(f))} <b>${count}</b></button>`;
    })
  ].join('');

  const groups = new Map();
  for (const p of filtered) {
    const f = (p.folder||'').trim();
    if (!groups.has(f)) groups.set(f, []);
    groups.get(f).push(p);
  }
  const folders = [...groups.keys()].sort((a,b)=>{
    if (a==='') return 1; if (b==='') return -1;
    const d = fIdx(a) - fIdx(b); if (d) return d;
    return a.localeCompare(b,'fr',{sensitivity:'base'});
  });

  const onlyUngrouped = folders.length === 1 && folders[0] === '';
  const flatFiltered = q || _pageFolderFilter !== 'all';
  let listHtml;
  if (!groups.size) {
    listHtml = `<div class="vtt-tray-empty">Aucune scène ne correspond</div>`;
  } else if (flatFiltered || onlyUngrouped) {
    listHtml = `<div class="vtt-page-folder-body" data-folder="${_pageFolderFilter === 'all' ? '' : encodeURIComponent(_pageFolderFilter)}">${filtered.sort(_pageSmartSort).map(p => _pageCard(p, broadcastId, { showFolder:q && _pageFolderFilter === 'all' })).join('')}</div>`;
  } else {
    listHtml = folders.map(f => {
      const rows = groups.get(f).sort((a,b)=>(a.order??0)-(b.order??0));
      const label = _pageFolderLabel(f);
      const closed = !q && _pageFoldClosed.has(f);
      return `<div class="vtt-page-folder${closed?' closed':''}" data-folder="${encodeURIComponent(f)}">
        <div class="vtt-page-folder-hd" data-vtt-fn="_vttPageFolderToggle" role="button" data-vtt-args="${encodeURIComponent(f)}" data-page-folder-context="${encodeURIComponent(f)}" title="Ouvrir ou fermer · clic droit pour les actions">
          <span class="vtt-page-folder-grip" title="Glisser pour réordonner">⠿</span>
          <span class="vtt-page-folder-chev">▸</span>
          <span class="vtt-page-folder-name">${_esc(label)}</span>
          <span class="vtt-page-folder-count">${plural(rows.length, 'scène')}</span>
          <button type="button" class="vtt-page-folder-add" data-vtt-fn="_vttAddPage" data-vtt-args="${encodeURIComponent(f)}" title="Ajouter une scène dans ${_esc(label)}" aria-label="Ajouter une scène dans ${_esc(label)}">＋</button>
        </div>
        <div class="vtt-page-folder-body" data-folder="${encodeURIComponent(f)}">${rows.map(p => _pageCard(p, broadcastId)).join('')}</div>
      </div>`;
    }).join('');
  }

  el.innerHTML = `
    <div class="vtt-page-scenes-shell">
      ${liveSummary}
      <div class="vtt-page-command-top">
        <div>
          <strong>Scènes</strong>
          <span>${filtered.length === all.length ? all.length : `${filtered.length}/${all.length}`}</span>
        </div>
        <div class="vtt-page-command-actions">
          <button type="button" class="vtt-page-command-add" data-vtt-fn="_vttAddPage" ${_pageFolderFilter === 'all' ? '' : `data-vtt-args="${encodeURIComponent(_pageFolderFilter)}"`} title="Nouvelle scène${_pageFolderFilter === 'all' ? '' : ` dans ${_esc(_pageFolderLabel(_pageFolderFilter))}`}" aria-label="Créer une nouvelle scène"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Nouvelle</button>
        </div>
      </div>
      <div class="vtt-page-search-row">
        <svg class="vtt-page-search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/></svg>
        <input type="text" id="vtt-page-search" class="vtt-page-search" placeholder="Rechercher nom, dossier…"
          autocomplete="off" value="${_esc(_pageSearch)}"
          data-vtt-fn="_vttPageSearch" data-vtt-on="input" data-vtt-args="$value">
        ${_pageSearch?`<button type="button" class="vtt-page-search-x" data-vtt-fn="_vttPageSearchClear" title="Effacer">✕</button>`:''}
      </div>
      <div class="vtt-page-folder-chips">${folderChips}</div>
      <div class="vtt-page-list">${listHtml}</div>
    </div>`;

  if (searchFocused) {
    const inp = document.getElementById('vtt-page-search');
    if (inp) { inp.focus(); if (caretPos != null) { try { inp.setSelectionRange(caretPos, caretPos); } catch { /* input sans sélection (type number…) */ } } }
  }
  const _newList = el.querySelector('.vtt-page-list');
  if (_newList) _newList.scrollTop = _listTop;
  _bindPageContextMenus(el);
  _initPageSortables(el, { pages: !q && _pageFolderFilter === 'all', folders: !q && _pageFolderFilter === 'all' && !onlyUngrouped });
}

let _pageSortables = [];
export function _destroyPageSortables() {
  _pageSortables.forEach(s => { try { s.destroy(); } catch { /* déjà détruit */ } });
  _pageSortables = [];
}
// Initialise le drag & drop : pages (entre dossiers) + dossiers (réordonner).
export function _initPageSortables(el, { pages = true, folders = true } = {}) {
  _destroyPageSortables();
  // Pages : chaque corps de dossier est une zone de dépôt partagée
  if (pages) el.querySelectorAll('.vtt-page-folder-body').forEach(body => {
    _pageSortables.push(makeSortable(body, {
      group: 'vtt-pages', animation: 150, handle: '.vtt-page-item-grip',
      filter: '',
      draggable: '.vtt-page-item', ghostClass: 'vtt-page-ghost', fallbackOnBody: true,
      onEnd: ({ item, from, to, oldIndex, newIndex }) => {
        if (from !== to || oldIndex !== newIndex) return _onPageDrop(el, item.dataset.pageId);
      },
    }));
  });
  // Dossiers : réordonner via la poignée de l'en-tête (hors recherche / mono-dossier)
  if (folders) {
    const list = el.querySelector('.vtt-page-list');
    if (list) _pageSortables.push(makeSortable(list, {
      group: 'vtt-folders', animation: 150, handle: '.vtt-page-folder-grip',
      filter: '', fallbackOnBody: false,
      draggable: '.vtt-page-folder', ghostClass: 'vtt-page-ghost',
      onEnd: () => _onFolderDrop(el),
    }));
  }
}

export function _onPageDrop(el, draggedId) {
  const sections = [...el.querySelectorAll('.vtt-page-folder-body')].map(body => ({
    folder:decodeURIComponent(body.dataset.folder || ''),
    ids:[...body.querySelectorAll('.vtt-page-item')].map(item => item.dataset.pageId),
  }));
  return _saveSceneOrder(sections, draggedId);
}

// Persiste l'ordre des dossiers (session.pageFolderOrder) d'après l'ordre DOM.
export async function _onFolderDrop(el) {
  const order = [...el.querySelectorAll('.vtt-page-folder')]
    .map(f => decodeURIComponent(f.dataset.folder || ''))
    .filter(f => f !== '');
  await setDoc(_sesRef(), { pageFolderOrder: order }, { merge: true }).catch(e => { console.error('[vtt] ordre dossiers', e); showNotif("Échec de l'enregistrement de l'ordre des dossiers", 'error'); });
}

export function _vttPageSearch(v) { _pageSearch = String(v || ''); _renderPageList(); }
export function _vttPageSearchClear() { _pageSearch = ''; _renderPageList(); }
export function _vttPageFolderFilter(f) {
  _pageFolderFilter = f === 'all' ? 'all' : decodeURIComponent(f || '');
  _savePageFolderFilter();
  _renderPageList();
}

export function _vttReelFolder(folder) {
  _pageFolderFilter = folder === 'all' ? 'all' : decodeURIComponent(folder || '');
  _savePageFolderFilter();
  _renderSceneReel();
}

export function _vttReelFolderMenu(event) {
  event?.preventDefault?.();
  event?.stopPropagation?.();
  const all = Object.values(VS.pages || {});
  const groups = arrangedScenes();
  const rect = event?.target?.closest?.('button')?.getBoundingClientRect?.();
  _showCtxMenu(event?.clientX || rect?.left || 0, event?.clientY || rect?.bottom || 0, [
    sceneMenuLabel('Afficher dans le bandeau'),
    sceneCommand(_pageFolderFilter === 'all' ? 'check' : 'grid', `Toutes les scènes · ${all.length}`, '_vttReelFolder', 'all'),
    ...groups.map(({folder,pages}) => sceneCommand(_pageFolderFilter === folder ? 'check' : 'folder',
      `${_pageFolderLabel(folder)} · ${pages.length}`, '_vttReelFolder', encodeURIComponent(folder))),
  ]);
}

export function _vttReelToggle() {
  _closeScenePopover();
  _reelCompact = !_reelCompact;
  if (!_reelCompact) _requestSceneCatalog();
  try { localStorage.setItem('vtt-bar-mode', _reelCompact ? 'compact' : 'strip'); } catch { /* stockage indisponible */ }
  _renderPageTabs();
}

const iconPath = {
  play:'M6 4l13 8-13 8z',
  eye:'M2 12S6 5 12 5s10 7 10 7-4 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  withdraw:'M4 4l16 16M2 12s4-7 10-7c5 0 9 5 10 7a19 19 0 0 1-3 4m-3 2c-1 .6-2.5 1-4 1C6 19 2 12 2 12Z',
  pencil:'m4 16 13-13 4 4L8 20l-5 1zM14 6l4 4', copy:'M9 9h12v12H9zM3 15V3h12',
  trash:'M4 6h16M9 6V3h6v3m3 0-1 15H7L6 6m4 4v7m4-7v7', check:'m4 12 5 5L20 6',
  share:'M4 5l16 7-16 7 3-7zm3 7h13', folder:'M3 19V5h7l2 3h9v11z', down:'m6 9 6 6 6-6',
  left:'m15 6-6 6 6 6', right:'m9 6 6 6-6 6', new:'M12 5v14M5 12h14', close:'M6 6l12 12M6 18 18 6',
  grid:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z', more:'M5 12h.2M12 12h.2M19 12h.2',
  scene:'M3 5h18v14H3zM3 15l4-4 4 4 4-5 6 7M7 8h.1', search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0Zm-2 5.5 5 5',
};
const ri = key => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${iconPath[key]}"${key === 'more' ? ' stroke-width="3"' : ''}/></svg>`;
const arrangedScenes = () => sceneFolders(Object.values(VS.pages || {}), VS.session?.pageFolderOrder || []);
const sceneEntry = page => ({ id:page.id, name:page.name || 'Sans nom', folder:(page.folder || '').trim(), thumb:_pageThumbUrl(page) });
let _sceneDisplay = null;
let _reelBounds = null;
let _libraryDisplay = null;
let _libraryReturn = null;

function _sceneTile(entry, library = false) {
  const {name, folder, thumb} = entry;
  const css = library ? 'vtt-scene-popover' : 'vtt-reel';
  const id = _esc(entry.id);
  const title = _esc(name);
  const details = _esc(folder ? `${folder} · ${name}` : name);
  return `<article class="${css}-card" data-page-id="${id}"${library ? ` data-scene-search="${details}"` : ''}>
    <button type="button" class="${css}-open" data-vtt-fn="${library ? '_vttOpenSceneFromPopover' : '_vttSwitchPage'}" data-vtt-args="${id}" title="Aperçu MJ · ${details}" aria-label="Ouvrir ${title}">
      <span class="vtt-scene-art">${thumb ? `<img loading="lazy" decoding="async" draggable="false" alt="" src="${_esc(thumb)}">` : ri('scene')}</span>
      <b>${title}</b><em hidden></em>
    </button>
    <div class="${css}-actions">
      ${library ? `<button type="button" class="vtt-reel-send" data-vtt-fn="_vttSendToPage" data-vtt-args="${id}" title="Envoyer les joueurs" aria-label="Envoyer les joueurs sur ${title}">${ri('share')}</button>` : ''}
      <button type="button" data-vtt-fn="_vttPageMenu" data-vtt-args="$event|${id}" title="Options de la scène" aria-label="Options de ${title}">${ri('more')}</button>
    </div>
  </article>`;
}

function _markScenes(root) {
  const selected = VS.activePage?.id;
  const live = VS.session?.activePageId;
  root.querySelectorAll('article[data-page-id]').forEach(card => {
    const active = card.dataset.pageId === selected;
    const count = sceneAudience(card.dataset.pageId);
    const players = card.dataset.pageId === live || !!count;
    card.classList.toggle('is-active', active);
    card.classList.toggle('is-players', players);
    const open = card.querySelector('button');
    open.setAttribute('aria-current', String(active));
    const note = open.querySelector('em');
    const hold = VS.session?.combatHolds?.[card.dataset.pageId];
    card.classList.toggle('is-held',!!hold);
    note.textContent = hold ? `Pause · R${hold.round}` : count ? plural(count,'joueur') :
      players ? splitScenes() ? 'Principal' : 'Joueurs' : active ? 'Aperçu MJ' : '';
    note.hidden = !players && !active && !hold;
    open.setAttribute('aria-label', [open.querySelector('b').textContent, note.textContent].filter(Boolean).join(' · '));
    const send = card.querySelector('.vtt-reel-send');
    if (send) send.hidden = players || !!hold;
  });
}

function _sceneGestures(root) {
  root.oncontextmenu = event => {
    const id = event.target.closest('article[data-page-id]')?.dataset.pageId;
    if (id) _vttPageMenu(event, id);
  };
  root.addEventListener('error', event => {
    const image = event.target;
    if (image?.matches?.('.vtt-scene-art img')) image.parentElement.innerHTML = ri('scene');
  }, {capture:true, signal:_sceneListeners.signal});
}
let _sceneListeners = null;
function _attachSceneGestures(root) {
  if (!_sceneListeners) _sceneListeners = new AbortController();
  if (root.oncontextmenu) return;
  _sceneGestures(root);
}

function _disposeSceneSortables() {
  _reelPopoverSortables.forEach(sortable => sortable?.destroy());
  _reelPopoverSortables = [];
}

function _closeScenePopover({restore = true} = {}) {
  const panel = document.getElementById('vtt-scene-popover');
  if (panel && !panel.hidden) {
    panel.hidden = true;
    _disposeSceneSortables();
    panel.replaceChildren();
    panel.onkeydown = null;
    panel.onclick = null;
  }
  document.querySelectorAll('[aria-controls="vtt-scene-popover"]').forEach(b => b.setAttribute('aria-expanded', 'false'));
  if (_reelPopoverOutsideHandler) {
    document.removeEventListener('pointerdown', _reelPopoverOutsideHandler, true);
    _reelPopoverOutsideHandler = null;
  }
  if (restore && _libraryReturn?.isConnected) _libraryReturn.focus({preventScroll:true});
  _libraryDisplay = _libraryReturn = null;
}

function _disposeReelTrack() {
  _reelSortable?.destroy();
  _reelSortable = null;
  _reelBounds?.disconnect();
  _reelBounds = null;
}

export function disposeSceneNav() {
  _closeScenePopover({restore:false});
  _disposeReelTrack();
  _sceneListeners?.abort();
  _sceneListeners = _sceneDisplay = null;
}

export async function _vttOpenSceneFromPopover(pageId) {
  _closeScenePopover({restore:false});
  await _switchPage(pageId);
}

export async function _vttSceneStep(direction = '1') {
  if (!await _requestSceneCatalog()) return;
  const pages = arrangedScenes().filter(group => _pageFolderFilter === 'all' || group.folder === _pageFolderFilter).flatMap(group => group.pages);
  if (!pages.length) return;
  const index = pages.findIndex(page => page.id === VS.activePage?.id);
  const step = Number(direction) < 0 ? -1 : 1;
  _switchPage(pages[index === -1 ? (step > 0 ? 0 : pages.length - 1) : (index + step + pages.length) % pages.length].id);
}

async function _saveSceneOrder(sections, draggedId) {
  const changes = sceneOrderChanges(VS.pages || {}, sections, draggedId);
  if (!changes.length) return;
  const batch = writeBatch(db);
  for (const {id, folder, order} of changes) batch.update(_pgRef(id), {folder, order});
  try { await batch.commit(); }
  catch (error) {
    console.error('[vtt] rangement scènes', error);
    showNotif('Impossible de ranger les scènes.', 'error');
    _sceneDisplay = _libraryDisplay = null;
    _renderSceneReel();
  }
}

function _sceneGroupRows(groups) {
  return groups.map(({folder, pages}, i) => `<section class="vtt-scene-popover-folder" data-folder="${encodeURIComponent(folder)}" data-index="${i}">
    <h4 title="Glisser pour déplacer le dossier"><i aria-hidden="true">⠿</i><span>${_esc(_pageFolderLabel(folder))}</span><b>${pages.length}</b>
      <button type="button" class="vtt-scene-folder-create" data-vtt-fn="_vttAddPage" data-vtt-args="${encodeURIComponent(folder)}" title="Créer dans ce dossier" aria-label="Créer dans ${_esc(_pageFolderLabel(folder))}">${ri('new')}</button>
    </h4>
    <div class="vtt-scene-popover-grid">${pages.map(page => _sceneTile(page, true)).join('')}</div>
  </section>`).join('');
}

function _bindLibrarySort(popover) {
  function persist({item, from, to, oldIndex, newIndex}) {
    if (from === to && oldIndex === newIndex) return;
    const sections = [...new Set([from, to])].map(grid => ({
      folder:decodeURIComponent(grid.closest('[data-folder]').dataset.folder || ''),
      ids:[...grid.querySelectorAll('[data-page-id]')].map(card => card.dataset.pageId),
    }));
    return _saveSceneOrder(sections, item.dataset.pageId);
  }
  popover.querySelectorAll('.vtt-scene-popover-grid').forEach(grid => _reelPopoverSortables.push(makeSortable(grid, {
    filter:'.vtt-scene-popover-actions', preventOnFilter:false, fallbackOnBody:false, direction:'horizontal',
    group:'vtt-scene-popover-pages', animation:140, draggable:'.vtt-scene-popover-card', onEnd:persist,
  })));
  const folders = popover.querySelector('.vtt-scene-popover-folders');
  _reelPopoverSortables.push(makeSortable(folders, {
    filter:'button', preventOnFilter:false, fallbackOnBody:false,
    animation:140, draggable:'.vtt-scene-popover-folder', handle:'h4',
    onEnd:async ({oldIndex,newIndex}) => {
      if (oldIndex === newIndex) return;
      const order = [...folders.children].map(section => decodeURIComponent(section.dataset.folder || '')).filter(Boolean);
      try { await setDoc(_sesRef(), { pageFolderOrder:order }, { merge:true }); }
      catch (error) {
        console.error('[vtt] ordre dossiers', error);
        showNotif("Impossible d’enregistrer l’ordre des dossiers.", 'error');
        _libraryDisplay = null;
        _renderSceneReel();
      }
    },
  }));
}

function _renderSceneLibrary(panel, list, selected, players) {
  const prior = _libraryDisplay;
  const changed = !sameSceneList(prior?.list, list);
  const held = sceneStatusKey();
  if (!changed && prior.selected === selected && prior.players === players && prior.held === held) return;
  _libraryDisplay = {list, selected, players, held};
  if (changed) {
    _disposeSceneSortables();
    const groups = arrangedScenes().map(g => ({folder:g.folder, pages:g.pages.map(sceneEntry)}));
    const scroller = panel.querySelector('.vtt-scene-popover-body');
    const y = scroller.scrollTop;
    const wasFolder = panel.querySelector('[data-jump][aria-pressed=true]')?.dataset.jump;
    const nav = panel.querySelector('.vtt-scene-directories');
    nav.innerHTML = [`<button type="button" data-jump="*" aria-pressed="true">${ri('grid')}<span>Toutes</span><b>${list.length}</b></button>`,
      ...groups.map(({folder,pages}) => `<button type="button" data-jump="${encodeURIComponent(folder)}" aria-pressed="false" title="${_esc(_pageFolderLabel(folder))}">${ri('folder')}<span>${_esc(_pageFolderLabel(folder))}</span><b>${pages.length}</b></button>`),
    ].join('');
    nav.hidden = groups.length < 2;
    panel.querySelector('.vtt-scene-popover-folders').innerHTML = _sceneGroupRows(groups);
    _bindLibrarySort(panel);
    _vttScenePopoverSearch(panel.querySelector('input').value, wasFolder);
    scroller.scrollTop = y;
  }
  _markScenes(panel);
}

export function _vttReelAll() {
  const popover = document.getElementById('vtt-scene-popover');
  if (!popover || !STATE.isAdmin) return;
  if (!popover.hidden) return _closeScenePopover();
  _requestSceneCatalog();
  _libraryReturn = document.activeElement;
  _attachSceneGestures(popover);
  popover.innerHTML = `<div class="vtt-scene-popover-head">
    <h3 id="vtt-library-title">Scènes <span aria-live="polite"></span></h3>
    <label class="vtt-scene-popover-search">${ri('search')}<input type="search" placeholder="Nom de scène ou dossier" aria-label="Rechercher une scène ou un dossier" data-vtt-fn="_vttScenePopoverSearch" data-vtt-on="input" data-vtt-args="$value"></label>
    <button type="button" class="vtt-scene-popover-new" data-vtt-fn="_vttAddPage">${ri('new')}Nouvelle scène</button>
    <button type="button" class="vtt-scene-popover-close" data-vtt-fn="_vttReelAll" aria-label="Fermer">${ri('close')}</button>
  </div>
  <div class="vtt-library-content">
    <nav class="vtt-scene-directories" aria-label="Filtrer par dossier"></nav>
    <div class="vtt-scene-popover-body">
      <div class="vtt-scene-popover-folders"></div>
      <div class="vtt-scene-popover-empty" hidden>Aucune scène ne correspond.<button type="button" data-vtt-fn="_vttAddPage">${ri('new')}Créer une scène</button></div>
    </div>
  </div>
  <footer>${ri('scene')}<span>Ouvrir en privé</span>${ri('share')}<span>Envoyer les joueurs</span><small>Glisser pour classer les scènes et les dossiers</small></footer>`;
  popover.hidden = false;
  document.querySelectorAll('[aria-controls="vtt-scene-popover"]').forEach(b => b.setAttribute('aria-expanded', 'true'));
  _renderSceneReel();
  const field = popover.querySelector('input');
  popover.onclick = event => {
    const folder = event.target.closest('[data-jump]');
    if (folder) _vttScenePopoverSearch(field.value, folder.dataset.jump);
  };
  popover.onkeydown = event => {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      _closeScenePopover();
    } else if (event.key === 'Enter' && event.target === field && field.value.trim()) {
      event.preventDefault();
      popover.querySelector('.vtt-scene-popover-folder:not([hidden]) article:not([hidden]) .vtt-scene-popover-open')?.click();
    } else if (event.key === 'Tab') {
      const buttons = [...popover.querySelectorAll('button:not(:disabled),input')].filter(el => el.getClientRects().length);
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if ((event.shiftKey ? first : last) === event.target) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
  };
  _reelPopoverOutsideHandler = event => {
    if (popover.contains(event.target) || event.target?.closest?.('[data-vtt-fn="_vttReelAll"],#vtt-ctx-menu')) return;
    _closeScenePopover({restore:false});
  };
  document.addEventListener('pointerdown', _reelPopoverOutsideHandler, true);
  field.focus({preventScroll:true});
}

export function _vttScenePopoverSearch(value, folder) {
  const panel = document.getElementById('vtt-scene-popover');
  if (!panel || panel.hidden) return;
  const query = String(value || '').trim();
  const filters = [...panel.querySelectorAll('[data-jump]')];
  let selected = folder ?? panel.querySelector('[data-jump][aria-pressed=true]')?.dataset.jump;
  if (!filters.some(button => button.dataset.jump === selected)) selected = '*';
  for (const button of filters) button.setAttribute('aria-pressed', String(button.dataset.jump === selected));
  let count = 0;
  panel.querySelectorAll('.vtt-scene-popover-folder').forEach(section => {
    let n = 0;
    for (const card of section.querySelectorAll('[data-scene-search]')) {
      card.hidden = !!query && !_searchIncludes(card.dataset.sceneSearch, query);
      if (!card.hidden) n++;
    }
    section.querySelector('h4 b').textContent = n;
    section.hidden = !n || (selected !== '*' && selected !== section.dataset.folder);
    if (!section.hidden) count += n;
  });
  const singleFolder = selected !== '*';
  _reelPopoverSortables.forEach(sortable => {
    const isFolderList = sortable?.el?.classList.contains('vtt-scene-popover-folders');
    sortable?.option('disabled', !!query || (singleFolder && isFolderList));
  });
  panel.toggleAttribute('data-filtered', !!query || singleFolder);
  panel.querySelector('#vtt-library-title span').textContent = count;
  panel.querySelector('.vtt-scene-popover-empty').hidden = count !== 0;
  panel.querySelector('.vtt-scene-popover-body').scrollTop = 0;
  for (const create of panel.querySelectorAll('.vtt-scene-popover-new,.vtt-scene-popover-empty button')) {
    create.dataset.vttArgs = selected === '*' ? '' : selected;
  }
}

function _holdMenu(hold) {
  return [
    sceneCommand('play',`Reprendre · Round ${hold.round}`,'_vttResumeFight','resume'),
    sceneCommand('trash','Abandonner la sauvegarde…','_vttResumeFight','discard'),
  ];
}

export function _vttRegieMenu(event) {
  event?.preventDefault?.();
  event?.stopPropagation?.();
  const rect = event?.target?.closest?.('button')?.getBoundingClientRect?.();
  const playerPage = VS.pages?.[VS.session?.activePageId];
  const page = VS.activePage;
  if (!page || !STATE.isAdmin) return;
  const items = [sceneMenuLabel(page.name || 'Sans nom')];
  if (playerPage && playerPage.id !== page.id) {
    items.push(sceneCommand('left', `Rejoindre les joueurs sur « ${playerPage.name || 'scène joueurs'} »`,
      '_vttSwitchPage', playerPage.id), '---');
  }
  const hold = VS.session?.combatHolds?.[page.id];
  if (hold) items.push(..._holdMenu(hold));
  else if (splitScenes()) items.push(sceneCommand('share','Réunir le groupe ici…','_vttReunite',page.id));
  else {
    if (playerPage?.id !== page.id) items.push(sceneCommand('share', 'Envoyer les joueurs ici', '_vttSendToPage', page.id));
    items.push(sceneCommand('grid', 'Envoyer avec les pions…', '_vttSendAndBring', page.id));
  }
  if (!db.training) items.push('---',
    sceneCommand('scene','Ambiance et météo…','_vttAtmosphere',page.id),
    sceneCommand('play', 'Défi collectif…', '_vttChallenge', page.id),
    sceneCommand('grid', 'Versions par groupe…', '_vttGroupScene', page.id),
    sceneCommand('grid', 'Décor interactif…', '_vttSceneDecor', page.id),
    sceneCommand('scene', 'Événements de la scène…', '_vttSceneEvents', page.id));
  _showCtxMenu(event?.clientX || rect?.left || 0, event?.clientY || rect?.bottom || 0, items);
}

function _alignReel(track, force = false) {
  if (!track?.isConnected || !track.clientWidth) return;
  const card = track.querySelector('.is-active');
  if (!card || !track.firstElementChild) return;
  const box = track.getBoundingClientRect();
  const item = card.getBoundingClientRect();
  if (force || item.left < box.left - 1 || item.right > box.right + 1) {
    const index = [...track.children].indexOf(card);
    track.scrollLeft = Math.max(0, index - Math.floor(track.sceneCount / 2)) * track.sceneStep;
  }
}

function _sizeReel(el, track) {
  if (!track.clientWidth || !track.isConnected) return;
  const gap = parseFloat(getComputedStyle(track).columnGap) || 0;
  const count = Math.max(1, Math.floor((track.clientWidth + gap) / (166 + gap)));
  const step = (track.clientWidth + gap) / count;
  if (step === track.sceneStep && count === track.sceneCount) return;
  const left = track.sceneStep ? Math.round(track.scrollLeft / track.sceneStep) : 0;
  const index = [...track.children].findIndex(card => card.classList.contains('is-active'));
  const keepActive = index >= left && index < left + (track.sceneCount || 0);
  track.style.setProperty('--scene-step', `${step - gap}px`);
  track.sceneCount = count;
  track.sceneStep = step;
  if (keepActive) _alignReel(track, true);
  else track.scrollLeft = left * step;
  _fitReel(el, track);
}

function _fitReel(el, track) {
  const max = track.scrollWidth - track.clientWidth;
  el.querySelector('.vtt-reel-prev').disabled = track.scrollLeft < 1;
  el.querySelector('.vtt-reel-next').disabled = track.scrollLeft >= max - 1;
}

export function _renderSceneReel() {
  const el = document.getElementById('vtt-scene-reel');
  if (!el || !STATE.isAdmin) return;
  const hidden = el.hidden;
  el.hidden = _reelCompact;
  document.getElementById('vtt-scenes')?.setAttribute('aria-expanded', String(!_reelCompact));
  const panel = document.getElementById('vtt-scene-popover');
  const opened = panel && !panel.hidden;
  if (!opened && _reelCompact) return;
  const groups = arrangedScenes();
  const all = groups.flatMap(group => group.pages.map(sceneEntry));
  const selected = VS.activePage?.id;
  const players = VS.session?.activePageId;
  if (opened) _renderSceneLibrary(panel, all, selected, players);
  if (_reelCompact) return;
  if (_pageFolderFilter !== 'all' && !groups.some(g => g.folder === _pageFolderFilter)) _pageFolderFilter = 'all';
  const pages = _pageFolderFilter === 'all' ? all : all.filter(p => p.folder === _pageFolderFilter);
  const old = _sceneDisplay;
  const before = el.querySelector('.vtt-reel-track');
  const moved = old?.selected !== selected;
  const same = old?.filter === _pageFolderFilter;
  const held = sceneStatusKey();
  _sceneDisplay = {list:pages, selected, players, total:all.length, filter:_pageFolderFilter, held};
  if (before && same && sameSceneList(old.list, pages)) {
    if (old.total !== all.length) el.querySelector('.vtt-reel-library b').textContent = all.length;
    if (moved || old.players !== players || old.held !== held) _markScenes(el);
    if (hidden || moved) _alignReel(before);
    return;
  }
  const pos = before?.scrollLeft || 0;
  _disposeReelTrack();
  const current = _pageFolderFilter === 'all' ? 'Dossiers' : _pageFolderLabel(_pageFolderFilter);
  _attachSceneGestures(el);
  el.innerHTML = `<div class="vtt-reel-select">
    <button type="button" class="vtt-reel-folder" data-vtt-fn="_vttReelFolderMenu" data-vtt-args="$event" title="Changer de dossier · ${_esc(current)}" aria-label="Dossier : ${_esc(current)}">${ri('folder')}<b>${_esc(current)}</b>${ri('down')}</button>
    <button type="button" class="vtt-reel-library" data-vtt-fn="_vttReelAll" aria-label="Toutes les scènes" title="Toutes les scènes" aria-haspopup="dialog" aria-controls="vtt-scene-popover" aria-expanded="${!!opened}">${ri('grid')}<span>Bibliothèque</span><b>${all.length}</b></button>
  </div>
  <button type="button" class="vtt-reel-prev" aria-label="Défiler à gauche" aria-controls="vtt-reel-track">${ri('left')}</button>
  <div class="vtt-reel-track" id="vtt-reel-track">${pages.map(page => _sceneTile(page)).join('')}</div>
  <button type="button" class="vtt-reel-next" aria-label="Défiler à droite" aria-controls="vtt-reel-track">${ri('right')}</button>
  <button type="button" class="vtt-reel-new" data-vtt-fn="_vttAddPage" title="Nouvelle scène" aria-label="Nouvelle scène"${_pageFolderFilter === 'all' ? '' : ` data-vtt-args="${encodeURIComponent(_pageFolderFilter)}"`}>${ri('new')}<span>Nouvelle</span></button>`;
  _markScenes(el);
  const track = el.querySelector('.vtt-reel-track');
  _sizeReel(el, track);
  const move = sign => track.scrollTo({
    left:(Math.round(track.scrollLeft / track.sceneStep) + sign * track.sceneCount) * track.sceneStep,
    behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
  });
  el.querySelector('.vtt-reel-prev').onclick = () => move(-1);
  el.querySelector('.vtt-reel-next').onclick = () => move(1);
  track.onscroll = () => _fitReel(el, track);
  _reelBounds = new ResizeObserver(() => _sizeReel(el, track));
  _reelBounds.observe(track);
  if (same) track.scrollLeft = pos;
  // En mode compact la première vignette peut être la seule connue. À
  // l’arrivée des dossiers, son rang change sans que son id ait changé.
  // Une pellicule auparavant non défilable n'a pas de position à préserver.
  if (!same || moved || hidden || old.list.length <= before?.sceneCount) _alignReel(track);
  _fitReel(el, track);
  if (pages.length > 1) {
    _reelSortable = makeSortable(track, {
      filter:'.vtt-reel-actions', preventOnFilter:false, fallbackOnBody:false, animation:140, direction:'horizontal',
      draggable:'.vtt-reel-card', ghostClass:'vtt-reel-sortable-ghost', chosenClass:'vtt-reel-sortable-chosen',
      onEnd:({item, oldIndex, newIndex}) => {
        if (oldIndex === newIndex) return;
        const folder = pages[oldIndex]?.folder;
        if (pages[newIndex]?.folder !== folder) {
          const cards = new Map([...track.children].map(card => [card.dataset.pageId,card]));
          for (const page of pages) track.append(cards.get(page.id));
          showNotif('Pour changer de dossier, déplace la scène dans la bibliothèque.', 'info');
          return;
        }
        const ids = [...track.children].map(card => card.dataset.pageId).filter(id => (VS.pages?.[id]?.folder || '').trim() === folder);
        return _saveSceneOrder([{folder, ids}], item.dataset.pageId);
      },
    });
  }
}

export function _vttPageFoldersMenu(e) {
  e?.preventDefault?.();
  e?.stopPropagation?.();
  const anchor = e?.target?.closest?.('.vtt-page-command-menu') || e?.currentTarget;
  const rect = anchor?.getBoundingClientRect?.();
  _showCtxMenu(e?.clientX || rect?.left || 0, e?.clientY || rect?.bottom || 0, [
    { label:'Gestion des dossiers' },
    { label:'▾ Tout déplier', fn:() => {
      _pageFoldClosed.clear();
      _savePageFolds();
      _renderPageList();
    } },
    { label:'▸ Tout replier', fn:() => {
      Object.values(VS.pages).forEach(page => _pageFoldClosed.add((page.folder || '').trim()));
      _savePageFolds();
      _renderPageList();
    } },
  ]);
}

export async function _vttPageFolderRename(encodedFolder = '') {
  const folder = encodedFolder ? decodeURIComponent(encodedFolder) : '';
  const pages = Object.values(VS.pages).filter(page => (page.folder || '').trim() === folder);
  if (!pages.length) return;
  const nextValue = await promptModal(
    folder
      ? `Nouveau nom pour « ${_esc(folder)} ». Si ce dossier existe déjà, les scènes seront regroupées.`
      : 'Choisis le dossier dans lequel ranger ces scènes.',
    {
      title:folder ? '📁 Renommer le dossier' : '📁 Ranger les scènes',
      default:folder,
      placeholder:'Nom du dossier',
      confirmLabel:folder ? 'Renommer' : 'Ranger',
      required:true,
    },
  );
  if (nextValue == null) return;
  const next = String(nextValue).trim();
  if (!next || next === folder) return;
  const batch = writeBatch(db);
  pages.forEach(page => batch.update(_pgRef(page.id), { folder:next }));
  const order = [...new Set((VS.session.pageFolderOrder || [])
    .map(item => item === folder ? next : item)
    .filter(Boolean))];
  if (!order.includes(next)) order.push(next);
  batch.set(_sesRef(), { pageFolderOrder:order }, { merge:true });
  try {
    await batch.commit();
    _pageFoldClosed.delete(folder);
    _pageFolderFilter = _pageFolderFilter === folder ? next : _pageFolderFilter;
    _savePageFolds();
    _savePageFolderFilter();
    showNotif(`${plural(pages.length, 'scène')} rangée${pages.length > 1 ? 's' : ''} dans « ${next} ».`, 'success');
  } catch (error) {
    console.error('[vtt] renommage dossier de scènes', error);
    showNotif('Impossible de renommer ce dossier.', 'error');
  }
}

export function _vttPageFolderToggle(f) {
  // Dossier vide ('') : le dispatcher ne passe aucun arg (data-vtt-args="") → f undefined.
  const key = f ? decodeURIComponent(f) : '';
  if (_pageFoldClosed.has(key)) _pageFoldClosed.delete(key); else _pageFoldClosed.add(key);
  _savePageFolds();
  _renderPageList();
}

// ─ Indicateur de page courant pour les joueurs (lecture seule) ──────
export function _renderPageTabs() {
  const el=document.getElementById('vtt-page-tabs'); if (!el) return;
  const paint = (key, html) => {
    if (el.dataset.renderKey === key) return;
    el.dataset.renderKey = key;
    el.innerHTML = html;
    const title = STATE.isAdmin && el.querySelector('.vtt-current-scene');
    if (title && VS.activePage) title.oncontextmenu = event => _vttPageMenu(event, VS.activePage.id);
  };
  if (STATE.isAdmin) {
    const active = VS.activePage;
    const players = VS.pages?.[VS.session?.activePageId];
    const synced = sharedScene(VS.session,active?.id);
    const count = sceneAudience(active?.id);
    const partial = count ? plural(count,'joueur') : splitScenes() ? 'Groupe principal' : '';
    const root = document.getElementById('vtt-root');
    root?.toggleAttribute('data-vtt-preview', !!active && !synced);
    if (root) root.dataset.reelCompact = _reelCompact ? '1' : '0';
    const sceneName = _esc(active?.name || 'Choisir une scène');
    const held = VS.session?.combatHolds?.[active?.id];
    const status = !active ? 'Scènes de la table' : held ? 'Combat suspendu' : synced ? 'Partagée avec les joueurs' : 'Aperçu MJ';
    const scene = `<button type="button" class="vtt-current-scene" data-vtt-fn="_vttReelAll"
        aria-expanded="false" aria-haspopup="dialog" aria-controls="vtt-scene-popover" title="Toutes les scènes · ${sceneName}">
      <span><strong>${sceneName}</strong><small><i></i>${synced ? partial || 'Partagée<span class="scene-detail"> avec les joueurs</span>' : status}</small></span>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
    </button>`;
    const playerScene = players ? `<button type="button" class="vtt-follow-scene" data-vtt-fn="_vttSwitchPage" data-vtt-args="${_esc(players.id)}" title="Revenir à la scène des joueurs" aria-label="Revenir sur la scène des joueurs : ${_esc(players.name || 'Scène sans nom')}">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 14-5-5 5-5M4 9h11a6 6 0 0 1 0 12h-2"/></svg>
      <small>Joueurs</small><span>${_esc(players.name || 'Scène sans nom')}</span></button>` : '';
    const state = !active ? scene : synced
      ? `<span class="vtt-regie-state is-live${_reelCompact ? ' is-compact' : ''}">${scene}</span>`
      : `<span class="vtt-regie-state is-preview${_reelCompact ? ' is-compact' : ''}">${scene}</span>
        <div class="vtt-scene-share">
          <button type="button" class="vtt-regie-send" data-vtt-fn="_vttSendToPage" data-vtt-args="${_esc(active.id)}" title="Envoyer les joueurs sur cette scène" aria-label="Envoyer les joueurs sur ${sceneName}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5l16 7-16 7 3-7zm3 7h13"/></svg><span>Envoyer les joueurs</span></button>
          <button type="button" class="vtt-regie-more" data-vtt-fn="_vttRegieMenu" data-vtt-args="$event" aria-label="Déplacer le groupe ou rejoindre les joueurs"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></button>
        </div>${playerScene}`;
    paint(`mj|${_reelCompact}|${active?.id || ''}|${active?.name || ''}|${players?.id || ''}|${players?.name || ''}|${synced}|${partial}|${held?.id || ''}`, state);
    root?.toggleAttribute('data-held-scene',!!held);
    _renderSceneReel();
    return;
  }
  // Le choix du personnage et les actions de rangement partagent un seul
  // panneau ancré. Le nom de la scène reste stable quand un pion en sort.
  if (!VS.activePage) {
    if (bandPanel('team')) closeBandPanel();
    const status = document.getElementById('vtt-scene-state')?.dataset.state;
    const message = status === 'loading' ? 'Synchronisation…' : status === 'unavailable' ? 'Scène indisponible' : 'Aucune scène partagée';
    paint(`waiting|${message}`, `<span class="vtt-page-current-label"><strong>${message}</strong></span>`);
    return;
  }
  const name = VS.activePage.name || 'Sans nom';
  paint(`player|${VS.activePage?.id || ''}|${name}|${!!VS.session?.live}`,
    `<span class="vtt-page-current-label" title="${_esc(name)}">
      <strong>${_esc(name)}</strong><small>${VS.session?.live ? '<i></i>Session en direct' : 'Scène actuelle'}</small>
    </span>
    <button id="vtt-my-team" class="vtt-btn-sm" type="button" aria-expanded="false" aria-haspopup="dialog"
      aria-controls="vtt-band-panel" data-vtt-fn="_vttMyTeam" hidden>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="7" r="4"/><path d="M2 21v-2a7 6 0 0 1 14 0v2M16 4a4 4 0 0 1 0 7m2 3a6 6 0 0 1 4 6v1"/></svg>
      <span>Mes personnages</span><strong></strong><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
    </button>`);
  _refreshMyTeam();
}

function _myTeam() {
  const page = VS.activePage?.id;
  const control = t => _canControlToken(t) && !!t.characterId;
  const here = page ? controlledCharacterTokens(VS.tokens, control).filter(t => t.pageId === page) : [];
  const reserve = invocableCharacterTokens(VS.tokens, page, control);
  const missing = charactersWithoutPawn(VS.characters,VS.tokens,STATE.user?.uid,page);
  return {here,reserve,missing};
}

export function _refreshMyTeam() {
  const button = document.getElementById('vtt-my-team');
  if (!button) return;
  const {here,reserve,missing} = _myTeam();
  const total = here.length + reserve.length + missing.length;
  button.hidden = !total;
  const label = `Mes personnages · ${here.length} sur la scène · ${reserve.length} en réserve` +
    (missing.length ? ` · ${missing.length} sans pion` : '');
  button.title = label;
  button.setAttribute('aria-label', label);
  const number = button.querySelector('strong');
  if (number.textContent !== String(total)) number.textContent = total;
  const panel = bandPanel('team');
  if (!panel) return;
  if (!total) return closeBandPanel();
  const player = STATE.user?.uid;
  function rows(tokens, placed) {
    if (!tokens.length) return '';
    const data = tokens.map(t => {
      const character = VS.characters?.[t.characterId];
      const live = _live(t);
      const name = live.displayName || t.name || 'Sans nom';
      const self = (character?.uid || t.ownerId) === player;
      const owner = tokenPlayerNames(t, VS.characters, STATE.adventure, VS.presence).owner;
      const status = self ? 'Mon personnage' : owner ? `Délégué par ${owner}` : 'Contrôle délégué';
      return {t,name,status,image:live.displayImage,self};
    }).sort((a,b) => +b.self - +a.self || a.name.localeCompare(b.name,'fr'));
    return `<h4>${placed ? 'Sur la scène' : 'En réserve'} · ${tokens.length}</h4>` + data.map(({t,name,status,image}) => {
      const tokenId = _esc(t.id);
      const identity = `<i>${image ? `<img alt="" src="${_esc(image)}">` : _esc(name[0])}</i>
        <span><b>${_esc(name)}</b><small>${_esc(status)}${placed && t.visible === false ? ' · Masqué' : ''}</small></span>`;
      const focus = placed && t.visible !== false;
      const action = placed ? 'Ranger' : 'Placer';
      return `<div class="vtt-team-line">
        ${focus ? `<button type="button" class="vtt-team-actor" data-vtt-fn="_vttSelectFromTray"
          data-vtt-args="${tokenId}" aria-pressed="${VS.selected === t.id}" title="Sélectionner et centrer sur ${_esc(name)}">
          ${identity}</button>` : `<div class="vtt-team-actor">${identity}</div>`}
        <button type="button" class="${placed ? 'vtt-team-retire' : 'vtt-band-main'}"
          data-vtt-fn="${placed ? '_vttRetireMyToken' : '_vttInvokeMyToken'}"
          data-vtt-args="${tokenId}" aria-label="${action} ${_esc(name)}">${action}</button></div>`;
    }).join('');
  }
  const absent = missing.length ? `<h4>Sans pion · ${missing.length}</h4>
    ${missing.map(c => `<div class="vtt-team-line">
      <div class="vtt-team-actor"><span><b>${_esc(c.nom || 'Sans nom')}</b>
        <small>${c.uid === player ? 'Mon personnage' : 'Contrôle délégué'}</small></span></div>
      <button type="button" class="vtt-band-main" data-vtt-fn="_vttRequestPawn" data-vtt-args="${_esc(c.id)}"
        aria-label="Demander un pion au MJ pour ${_esc(c.nom)}">Demander au MJ</button></div>`).join('')}
    <p>La demande sera visible dans le journal de la table.</p>` : '';
  _setHtmlIfChanged(panel.querySelector('.vtt-team-list'), rows(here,true) + rows(reserve,false) + absent);
}

export function _vttMyTeam() {
  const button = document.getElementById('vtt-my-team');
  if (STATE.isAdmin || !button || button.hidden) return;
  const panel = showBandPanel('team', button, 'Mes personnages', '<div class="vtt-team-list"></div>');
  if (panel) _refreshMyTeam();
}

export async function _switchPage(pageId) {
  if (STATE.isAdmin && !VS.pages[pageId] && !await _requestSceneCatalog()) return;
  const page = VS.pages[pageId];
  if (!page || VS.activePage?.id === pageId) return;
  if (!STATE.isAdmin) {
    const assigned = VS.session?.playerPages?.[STATE.user?.uid];
    if (pageId !== (VS.pages[assigned]?.id || VS.session?.activePageId)) return;
  }
  VS.activePage=page;
  _vttPageChanged();
  // Ne pas détruire VS.layers.map entièrement : VS.imgTr (Transformer) y vit.
  // _renderMapImages() et _renderAllTokens() gèrent leur propre nettoyage.
  VS.layers.token?.destroyChildren(); _clearHL();
  _drawGrid(); _renderMapImages(_MAP_IMG_DEPS); _renderAllTokens(); _renderAnnotLayer();
  fogRenderWalls(page, STATE.isAdmin);
  fogUpdateSoon(page, VS.tokens, STATE.isAdmin);
  _renderPageTabs(); _renderTray(); _deselect();
  _renderCombatTracker();
  _renderMjRulerRemote(VS.session?.mjRuler);
  // Le MJ navigue librement — les joueurs ne suivent que via 📡 Envoyer
}
