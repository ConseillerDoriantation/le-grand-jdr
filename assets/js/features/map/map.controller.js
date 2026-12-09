// ══════════════════════════════════════════════════════════════════════════════
// MAP CONTROLLER — orchestrateur unique du module Carte.
// Seul fichier qui connaît à la fois les repos, le rendu et l'UI.
// Les autres modules ne communiquent que via map.state (pub/sub).
// ══════════════════════════════════════════════════════════════════════════════

import { state, emit, on, resetListeners, getPlaceById, getOrgById, placeMatchesSearch } from './map.state.js';

// Data
import { DEFAULT_PLACE_TYPES, listPlaceTypes } from './data/types.repo.js';
import { listPlaces, savePlace, removePlace } from './data/places.repo.js';
import { listOrganizations, saveOrganization, removeOrganization } from './data/organizations.repo.js';
import { loadMap, loadFogZones } from './data/maps.repo.js';
import { listLinkedNpcs } from './data/npcs.repo.js';
import { listMissionsWithPlaces } from './data/story.repo.js';

// Rendu
import { bindViewport, applyTransform, zoom, resetView, screenToNorm } from './render/viewport.js';
import { bindMarkers, renderMarkers, updateMarkerScales } from './render/markers.js';
import { bindFog, renderFog, startFogDraw, stopFogDraw, togglePlayerPreview, updateFogScales } from './render/fog.js';

// UI
import { bindSidepanel } from './ui/sidepanel.js';
import { openPlaceForm } from './ui/place.form.js';
import { openOrganizationForm } from './ui/organization.form.js';
import { openMapSettingsModal } from './ui/settings.js';

// Intégration projet
import { STATE } from '../../core/state.js';
import { showNotif } from '../../shared/notifications.js';
import { confirmModal } from '../../shared/modal.js';
import { _esc } from '../../shared/html.js';

let rootContainer = null;
let stylesReady = null;
let initSequence = 0;

// ── Entrée publique ──────────────────────────────────────────────────────────

export async function initMap(containerEl) {
  const sequence = ++initSequence;
  rootContainer = containerEl;
  if (!rootContainer) return null;
  resetListeners();
  // La feuille doit être appliquée avant le montage : le cadrage initial se
  // calcule sur la taille réelle de la zone carte.
  const stylesPromise = injectStyles();

  // Priorité absolue au fond de carte et au fog : les collections parfois
  // lourdes (notamment missions et PNJ) ne partagent pas leur bande passante
  // avant que l'image puisse commencer à charger.
  const mapPromise = loadMap();
  const fogPromise = loadFogZones();
  const [map, fogZones] = await Promise.all([mapPromise, fogPromise, stylesPromise]);
  if (!isCurrentInit(sequence, containerEl)) return null;

  state.map = map;
  state.types = DEFAULT_PLACE_TYPES;
  state.places = [];
  state.organizations = [];
  state.npcs = [];
  state.missions = [];
  state.fogZones = fogZones;
  state.selection = null;
  state.mode = 'navigate';
  state.modeContext = null;
  // Cadrage réel calculé par resetView() dès que la taille de l'image est connue.
  state.viewport = { scale: 1, offsetX: 0, offsetY: 0 };
  // La recherche persiste entre deux visites de la page (comme boutique/bestiaire) ;
  // les filtres de type repartent à zéro à chaque ouverture.
  state.filters = { types: new Set(), onlyRevealed: false, query: state.filters?.query || '' };

  // 2. Monter le shell DOM
  containerEl.innerHTML = shellHTML();
  const root      = containerEl.querySelector('#map-root');
  const transform = containerEl.querySelector('#map-transform');
  const img       = containerEl.querySelector('#map-img');
  const svg       = containerEl.querySelector('#map-svg');
  const canvas    = containerEl.querySelector('#map-fog');
  const panel     = containerEl.querySelector('#map-sidepanel');

  // 3. Réactivité (AVANT les binds : bindViewport peut émettre 'viewport:ready'
  //    de façon synchrone si l'image est déjà en cache du navigateur).
  on('viewport:ready',     onViewportReady);
  on('viewport:error',     onViewportError);
  on('viewport:changed',   onViewportChanged);
  on('places:changed',     () => { renderMarkers(); renderFilters(containerEl); });
  on('types:changed',      () => { renderMarkers(); renderFilters(containerEl); });
  on('organizations:changed', () => { renderMarkers(); });
  on('selection:changed',  () => { renderMarkers(); });
  on('filters:changed',    () => { renderMarkers(); });
  on('fog:mode',           onFogModeChanged);
  on('marker:click',       onMarkerClick);
  on('panel:action',       onPanelAction);

  // 4. Brancher les modules de rendu
  bindMarkers(svg);
  bindFog(canvas, root, transform);
  bindSidepanel(panel);
  bindViewport(root, transform, img);

  // 5. Événements UI (toolbar, carte, recherche, filtres)
  wireToolbar(containerEl);
  wireMapClick(root);
  wireSearch(containerEl);
  wireFilters(containerEl);

  applyTransform();

  // Fire-and-forget : la navigation est rendue interactive sans attendre les
  // collections secondaires. Le garde-fou empêche une ancienne visite de
  // repeindre la page après une navigation ou un remontage des paramètres.
  const deferredLoads = [
    ['types', listPlaceTypes(), 'types:changed'],
    ['places', listPlaces(), 'places:changed'],
    ['organizations', listOrganizations(), 'organizations:changed'],
    ['npcs', listLinkedNpcs(), 'details:changed'],
    // Missions = contenu MJ privé : on ne le charge que pour l'admin.
    ['missions', STATE.isAdmin ? listMissionsWithPlaces() : Promise.resolve([]), 'details:changed'],
  ];
  deferredLoads.forEach(([key, promise, eventName]) => {
    Promise.resolve(promise).then(value => {
      if (!isCurrentInit(sequence, containerEl)) return;
      state[key] = Array.isArray(value) ? value : [];
      emit(eventName);
    }).catch(error => {
      console.warn(`[map] chargement différé indisponible (${key})`, error?.code || error);
    });
  });

  return map;
}

function isCurrentInit(sequence, containerEl) {
  return sequence === initSequence
    && rootContainer === containerEl
    && containerEl?.isConnected;
}

// ── Shell HTML ───────────────────────────────────────────────────────────────

function shellHTML() {
  const hasImage = !!state.map?.imageUrl;
  const isAdmin = STATE.isAdmin;
  const regionName = state.map?.regionName || 'Carte du monde';

  return `
    <div class="map-layout">

      <header class="map-page-top">
        <div class="map-page-top__inner">
          <div class="map-page-top__row">
            <div class="map-page-brand">
              <h1>Carte</h1>
              <small>${_esc(regionName)}</small>
            </div>
            <div class="map-page-help" aria-label="Aide à la navigation sur la carte">
              <span aria-hidden="true">⌖</span>
              <span>Molette : zoom · Glisser : naviguer</span>
            </div>
          </div>
          <div class="map-topbar">
            <div class="map-topbar__search">
              <span class="map-topbar__search-icon" aria-hidden="true">⌕</span>
              <input type="search" id="map-search" aria-label="Rechercher sur la carte" placeholder="Rechercher un lieu, une organisation…" autocomplete="off" value="${_esc(state.filters.query)}">
            </div>
            <div class="map-topbar__filters" id="map-filters" aria-label="Filtrer les lieux"></div>
          </div>
        </div>
      </header>

      <div class="map-workspace">
        <div id="map-root" class="map-root${hasImage ? ' is-loading' : ''}">
          <div class="map-loader" aria-hidden="true"><span class="map-loader__text">Chargement de la carte</span></div>
          <div id="map-transform" class="map-transform">
            ${hasImage
              ? `<img id="map-img" src="${_esc(state.map.imageUrl)}" draggable="false" alt="${_esc(state.map.name || state.map.nom || 'Carte du monde')}" decoding="async" fetchpriority="high">`
              : `<div class="map-placeholder">
                   ${isAdmin
                     ? 'Aucune image. Ouvre ⚙️ Paramètres pour en ajouter une.'
                     : 'La carte sera dévoilée par le Maître de Jeu.'}
                 </div>`}
            <svg id="map-svg" xmlns="http://www.w3.org/2000/svg"></svg>
            <canvas id="map-fog"></canvas>
          </div>

          <div class="map-controls">
            <button type="button" data-toolbar="zoom-in" title="Zoom +">+</button>
            <button type="button" data-toolbar="zoom-out" title="Zoom −">−</button>
            <button type="button" data-toolbar="reset" title="Réinitialiser">⌂</button>
          </div>

          ${isAdmin ? `
          <div class="map-admin-bar">
            <button type="button" data-toolbar="new-place">📍 Nouveau lieu</button>
            <button type="button" data-toolbar="fog">🌫️ Fog</button>
            <button type="button" data-toolbar="player-preview">👁️ Vue joueur</button>
            <button type="button" data-toolbar="settings">⚙️ Paramètres</button>
          </div>
          <div class="map-mode-hint" id="map-mode-hint" hidden></div>
          ` : ''}
        </div>

        <aside id="map-sidepanel" class="map-sidepanel"></aside>
      </div>
    </div>
  `;
}

// ── Filtres & recherche ──────────────────────────────────────────────────────

function wireFilters(container) {
  const wrap = container.querySelector('#map-filters');
  if (!wrap) return;
  renderFilters(container);

  wrap.addEventListener('click', e => {
    const btn = e.target.closest('[data-filter-type]');
    if (!btn) return;
    const id = btn.dataset.filterType;
    if (state.filters.types.has(id)) state.filters.types.delete(id);
    else state.filters.types.add(id);
    btn.classList.toggle('is-active', state.filters.types.has(id));
    emit('filters:changed');
  });
}

function renderFilters(container) {
  const wrap = container?.querySelector('#map-filters');
  if (!wrap) return;
  wrap.innerHTML = state.types
    .filter(t => state.places.some(p => p.type === t.id))
    .map(t => `<button type="button" class="map-chip map-chip--filter${state.filters.types.has(t.id) ? ' is-active' : ''}" data-filter-type="${t.id}" style="--chip:${t.color}">${t.icon} ${_esc(t.label)}</button>`)
    .join('');
}

function wireSearch(container) {
  const input = container.querySelector('#map-search');
  if (!input) return;
  let t = null;
  input.addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(() => {
      state.filters.query = input.value.trim();
      emit('filters:changed');
      // Si un seul résultat matche un lieu, on le sélectionne
      if (state.filters.query.length >= 2) {
        const hit = state.places.find(p => placeMatchesSearch(p, state.filters.query));
        if (hit) {
          state.selection = { kind: 'place', id: hit.id };
          emit('selection:changed');
        }
      }
    }, 150);
  });
}

// ── Toolbar (zoom, admin) ────────────────────────────────────────────────────

function wireToolbar(container) {
  container.addEventListener('click', e => {
    const btn = e.target.closest('[data-toolbar]');
    if (!btn) return;
    const action = btn.dataset.toolbar;

    switch (action) {
      case 'zoom-in':  zoom(1.2); break;
      case 'zoom-out': zoom(0.83); break;
      case 'reset':    resetView(); break;
      case 'new-place': onNewPlace(); break;
      case 'fog':
        if (state.mode === 'fog') stopFogDraw();
        else startFogDraw();
        break;
      case 'player-preview': {
        const active = togglePlayerPreview();
        btn.classList.toggle('is-active', active);
        break;
      }
      case 'settings':
        openMapSettingsModal(async () => {
          state.map = await loadMap();
          // Re-monter le shell pour intégrer la nouvelle image
          initMap(rootContainer);
        });
        break;
    }
  });
}

// ── Clic sur la carte (placement / repositionnement) ────────────────────────

function wireMapClick(root) {
  root.addEventListener('click', async e => {
    if (state.mode !== 'placing' && state.mode !== 'repositioning') return;
    const { x, y } = screenToNorm(e.clientX, e.clientY);
    if (x < 0 || x > 1 || y < 0 || y > 1) return;

    const placeId = state.modeContext?.placeId;
    const place = getPlaceById(placeId);
    if (!place) { exitPlacingMode(); return; }

    place.marker = { mapId: state.activeMapId, x, y, icon: null };
    await runAction('save marker', async () => {
      await savePlace(place);
      exitPlacingMode();
      emit('places:changed');
      showNotif(`${place.name} placé sur la carte.`, 'success');
    }, 'Erreur de sauvegarde de la position.');
  });
}

// ── Wrapper try/catch commun aux actions Firestore ───────────────────────────
// Renvoie true si fn() s'est exécutée sans erreur, false sinon (notif + log).
async function runAction(label, fn, errorMsg) {
  try {
    await fn();
    return true;
  } catch (e) {
    console.error(`[map] ${label}`, e);
    showNotif(errorMsg, 'error');
    return false;
  }
}

// ── Hooks réactifs ───────────────────────────────────────────────────────────

function onViewportReady() {
  renderMarkers();
  renderFog();
  lastScale = state.viewport.scale;
  // Révéler la carte seulement après le premier rendu complet (image + fog).
  rootContainer?.querySelector('#map-root')?.classList.remove('is-loading');
}

// Image de fond injoignable : le loader devient un message explicite.
function onViewportError() {
  const root = rootContainer?.querySelector('#map-root');
  const loader = root?.querySelector('.map-loader');
  if (!loader) return;
  root.classList.remove('is-loading');
  root.classList.add('is-error');
  loader.removeAttribute('aria-hidden');
  loader.setAttribute('role', 'alert');
  loader.querySelector('.map-loader__text').textContent = STATE.isAdmin
    ? "Impossible de charger l'image de la carte. Vérifie son lien dans ⚙️ Paramètres."
    : 'La carte est momentanément indisponible.';
}

// Pan seul : la transform CSS parent suffit → rien à refaire ici.
// Zoom : on ne reconstruit pas les SVG, on ne met à jour que le contre-zoom
// des marqueurs et des ✕ de fog. rAF-throttlé pour encaisser les salves de molette.
let rafPending = false;
let lastScale = null;
function onViewportChanged() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => {
    rafPending = false;
    const cur = state.viewport?.scale;
    if (cur === lastScale) return;
    lastScale = cur;
    updateMarkerScales();
    updateFogScales();
  });
}

function onMarkerClick({ id }) {
  state.selection = { kind: 'place', id };
  emit('selection:changed');
}

function onFogModeChanged({ active }) {
  const hint = document.getElementById('map-mode-hint');
  if (hint) {
    hint.hidden = !active;
    hint.textContent = active
      ? 'Fog : clic = point · double-clic/Entrée = fermer · Suppr = annuler · Échap = quitter'
      : '';
  }
  const fogBtn = rootContainer?.querySelector('[data-toolbar="fog"]');
  fogBtn?.classList.toggle('is-active', active);
}

async function onPanelAction({ action, placeId, orgId }) {
  switch (action) {
    case 'close':
      state.selection = null;
      emit('selection:changed');
      break;

    case 'new-org': {
      const place = getPlaceById(placeId);
      if (!place) return;
      const created = await openOrganizationForm({ placeId, placeName: place.name });
      if (!created) return;
      await runAction('save org', async () => {
        await saveOrganization(created);
        state.organizations = await listOrganizations();
        emit('organizations:changed');
        showNotif('Organisation créée.', 'success');
      }, 'Erreur de création.');
      break;
    }

    case 'edit-place': {
      const place = getPlaceById(placeId);
      if (!place) return;
      const updated = await openPlaceForm(place);
      if (!updated) return;
      await runAction('save place', async () => {
        await savePlace(updated);
        state.places = await listPlaces();
        emit('places:changed');
        showNotif('Lieu mis à jour.', 'success');
      }, 'Erreur de sauvegarde.');
      break;
    }

    case 'reposition': {
      const place = getPlaceById(placeId);
      if (!place) return;
      state.mode = 'repositioning';
      state.modeContext = { placeId: place.id };
      showHint(`Cliquez sur la carte pour ${place.marker ? 'repositionner' : 'placer'} ${place.name}.`);
      break;
    }

    case 'delete-place': {
      const place = getPlaceById(placeId);
      if (!place) return;
      if (!await confirmModal(`Supprimer "${place.name}" ?`, { title: 'Supprimer un lieu' })) return;
      await runAction('delete place', async () => {
        await removePlace(place.id);
        state.places = state.places.filter(p => p.id !== place.id);
        state.selection = null;
        emit('places:changed');
        emit('selection:changed');
        showNotif('Lieu supprimé.', 'success');
      }, 'Erreur de suppression.');
      break;
    }

    case 'edit-org': {
      const org = getOrgById(orgId);
      if (!org) return;
      const updated = await openOrganizationForm({
        placeId: org.placeId,
        existing: org,
        placeName: getPlaceById(org.placeId)?.name || '',
      });
      if (!updated) return;
      await runAction('save org', async () => {
        await saveOrganization(updated);
        state.organizations = await listOrganizations();
        emit('organizations:changed');
        showNotif('Organisation mise à jour.', 'success');
      }, 'Erreur de sauvegarde.');
      break;
    }

    case 'delete-org': {
      const org = getOrgById(orgId);
      if (!org) return;
      if (!await confirmModal(`Supprimer "${org.name}" ?`, { title: 'Supprimer une organisation'})) return;
      await runAction('delete org', async () => {
        await removeOrganization(org.id);
        state.organizations = state.organizations.filter(o => o.id !== org.id);
        // Retour à la fiche du lieu parent
        state.selection = org.placeId ? { kind: 'place', id: org.placeId } : null;
        emit('organizations:changed');
        emit('selection:changed');
        showNotif('Organisation supprimée.', 'success');
      }, 'Erreur de suppression.');
      break;
    }

    case 'back-to-place':
      state.selection = placeId ? { kind: 'place', id: placeId } : null;
      emit('selection:changed');
      break;
  }
}

// ── Création d'un nouveau lieu ───────────────────────────────────────────────

async function onNewPlace() {
  const created = await openPlaceForm(null);
  if (!created) return;
  const ok = await runAction('create place', async () => {
    await savePlace(created);
    state.places = await listPlaces();
    emit('places:changed');
    showNotif(`${created.name} créé.`, 'success');
  }, 'Erreur de création.');
  if (!ok) return;

  if (await confirmModal(`Placer "${created.name}" sur la carte maintenant ?`, {
    confirmLabel: 'Placer',
    cancelLabel: 'Plus tard',
    danger: false,
    icon: '📍',
  })) {
    state.selection = { kind: 'place', id: created.id };
    state.mode = 'placing';
    state.modeContext = { placeId: created.id };
    showHint(`Cliquez sur la carte pour placer ${created.name}.`);
    emit('selection:changed');
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function exitPlacingMode() {
  state.mode = 'navigate';
  state.modeContext = null;
  hideHint();
}

function showHint(text) {
  const hint = document.getElementById('map-mode-hint');
  if (!hint) return;
  hint.hidden = false;
  hint.textContent = text;
}
function hideHint() {
  const hint = document.getElementById('map-mode-hint');
  if (!hint) return;
  hint.hidden = true;
  hint.textContent = '';
}

// ── Styles (injectés une seule fois) ─────────────────────────────────────────

function injectStyles() {
  if (stylesReady) return stylesReady;
  stylesReady = new Promise(resolve => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = 'assets/js/features/map/map.css';
    // En cas d'échec réseau, on n'empêche pas la carte de s'afficher.
    link.onload = link.onerror = () => resolve();
    document.head.appendChild(link);
  });
  return stylesReady;
}
