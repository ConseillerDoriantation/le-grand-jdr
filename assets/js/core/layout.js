// ══════════════════════════════════════════════
// LAYOUT — Affichage app / auth / aventure
// ══════════════════════════════════════════════

import { STATE } from './state.js';
import { navigate } from './navigation.js';
import { pendingInviteLink } from './invite-link.js';
import { appSplashHtml, _esc } from '../shared/html.js';
import { CLOUDINARY_ENABLED } from '../shared/upload-cloudinary.js';
import { isToggleable, isFeatureEnabled } from '../shared/features.js';
import { avatarSrcOf } from '../shared/avatar.js';
import { routeUrl } from '../shared/route.js';
import { getCurrentAdventureId, saveDoc, subscribeDoc } from '../data/firestore.js';
import { adventureChoice, adventureEmblem, adventureIcon as avIcon, adventureSearchKey } from '../shared/adventure-display.js';

// Masque le splash de boot dès qu'un écran principal est prêt à s'afficher.
function _hideBootSplash() {
  const el = document.getElementById('boot-splash');
  if (el) el.style.display = 'none';
}

// ── Changement d'aventure : liste locale, sans interrompre la page ────────────
let adventureMenu;

export function closeAdventureSwitcher() {
  if (!adventureMenu) return;
  const { root, trigger, controller } = adventureMenu;
  adventureMenu = null;
  controller.abort();
  trigger.setAttribute('aria-expanded', 'false');
  trigger.removeAttribute('aria-controls');
  root.remove();
}

export function openAdventureSwitcher(trigger, event) {
  const toggleOff = adventureMenu && adventureMenu.trigger === trigger;
  closeAdventureSwitcher();
  if (toggleOff) return;
  const adventures = STATE.adventures || [];
  if (adventures.length <= 1 || !trigger) return navigate('aventures');
  const current = adventures.find(adv => adv.id === STATE.adventure?.id);
  const others = adventures.filter(adv => adv !== current);
  const uid = STATE.user?.uid;
  const rows = others.filter(adv => adv.status !== 'archived');
  const archived = others.filter(adv => adv.status === 'archived');
  const choices = list => list.map(adv => adventureChoice(adv, uid)).join('');
  const root = document.createElement('section');
  root.className = 'av-switch';
  root.id = 'adventure-switcher';
  root.setAttribute('aria-label', 'Changer d’aventure');
  root.tabIndex = -1;
  root.innerHTML = `
    ${others.length >= 4 ? `<label class="av-search">${avIcon('search')}
      <input type="search" placeholder="Rechercher une autre aventure" aria-label="Rechercher une autre aventure" autocomplete="off" data-search-own-escape>
    </label>` : ''}
    <div class="av-switch-list">
      ${current ? adventureChoice(current, uid, { current: true }) : ''}
      ${choices(rows)}
      ${archived.length ? `<details${rows.length ? '' : ' open'}><summary>${avIcon('chevron')}<span>Archivées (${archived.length})</span></summary>${choices(archived)}</details>` : ''}
      <p role="status" hidden>Aucune aventure ne correspond à la recherche.</p>
    </div>
    <footer><button type="button" class="av-all" data-action="_advSwitchAll">${avIcon('compass')}Toutes mes aventures${avIcon('arrow-right')}</button></footer>`;
  const controller = new AbortController();
  const { signal } = controller;
  adventureMenu = { root, trigger, controller };
  trigger.setAttribute('aria-controls', root.id);
  trigger.setAttribute('aria-expanded', 'true');
  document.body.append(root);
  const search = root.querySelector('input');
  const archive = root.querySelector('details');
  const archiveLabel = archive?.querySelector('summary span');
  const selected = root.querySelector('.is-current');
  const list = root.querySelector('.av-switch-list');
  const buttons = [...root.querySelectorAll('button.av-choice')];
  const keys = buttons.map(button => adventureSearchKey(button.querySelector('strong').textContent));
  // Hors du conteneur défilant de la barre latérale. Le clavier tactile
  // réduit la hauteur disponible sans forcément redimensionner la fenêtre.
  const viewport = window.visualViewport;
  function place() {
    const box = trigger.getBoundingClientRect();
    if (!box.width || !box.height) return closeAdventureSwitcher();
    const bottom = trigger.closest('#workspace-bar')?.getBoundingClientRect().bottom || box.bottom;
    const top = Math.max(bottom + 6, (viewport?.offsetTop || 0) + 8);
    const limit = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
    root.style.top = top + 'px';
    root.style.left = Math.max(8, Math.min(box.left, document.documentElement.clientWidth - root.offsetWidth - 8)) + 'px';
    root.style.maxHeight = Math.max(0, limit - top - 8) + 'px';
  }
  place();
  window.addEventListener('resize', place, { signal });
  viewport?.addEventListener('resize', place, { signal });
  viewport?.addEventListener('scroll', place, { signal });
  trigger.closest('.sidebar-scroll')?.addEventListener('scroll', closeAdventureSwitcher, { signal });
  for (const type of ['app:page-changed', 'app:session-releasing', 'app:modal-opened']) {
    document.addEventListener(type, closeAdventureSwitcher, { signal });
  }
  const outside = e => {
    if (!root.contains(e.target) && !trigger.contains(e.target)) closeAdventureSwitcher();
  };
  document.addEventListener('pointerdown', outside, { capture: true, signal });
  document.addEventListener('focusin', outside, { signal });
  archive?.querySelector('summary').addEventListener('click', () => {
    // Attendre que le navigateur ait déplié les lignes sous le résumé.
    requestAnimationFrame(() => {
      if (archive.open && root.isConnected) archive.scrollIntoView({ block: 'nearest' });
    });
  });
  search?.addEventListener('input', () => {
    const term = adventureSearchKey(search.value);
    if (selected) selected.hidden = !!term;
    list.scrollTop = 0;
    buttons.forEach((button, i) => { button.hidden = !keys[i].includes(term); });
    if (archive) {
      const count = archive.querySelectorAll('button:not([hidden])').length;
      archiveLabel.textContent = `Archivées (${count})`;
      archive.hidden = !count;
      archive.open = !!term || !rows.length;
    }
    root.querySelector('[role="status"]').hidden = buttons.some(button => !button.hidden);
  });
  root.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    // Les raccourcis de la page (ex. flèches et Entrée dans la console MJ)
    // ne doivent pas déclencher une seconde action derrière le menu.
    event.stopPropagation();
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeAdventureSwitcher();
      trigger.focus({ preventScroll: true });
      return;
    }
    if (event.key === 'Enter' && event.target === search) {
      const visible = buttons.filter(button => !button.hidden && (!button.closest('details') || archive.open));
      if (visible.length === 1) {
        event.preventDefault();
        visible[0].click();
      }
      return;
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const items = [...root.querySelectorAll('input, button, summary')].filter(el => el.getClientRects().length);
    const i = items.indexOf(event.target);
    const next = event.key === 'ArrowDown' ? i + 1 : (i < 0 ? -1 : i - 1);
    (items.at(next) || items[0])?.focus();
  });
  const first = search || buttons[0] || root.querySelector('.av-all');
  (event?.detail === 0 ? first : root).focus({ preventScroll: true });
}

export function showAppLoading(label = 'Chargement…') {
  const content = document.getElementById('main-content');
  if (content) content.innerHTML = appSplashHtml(label);
  showApp();
}

export function showApp() {
  _hideBootSplash();
  const authScreen  = document.getElementById('auth-screen');
  const advScreen   = document.getElementById('adventure-screen');
  const app         = document.getElementById('app');

  if (authScreen) authScreen.style.display = 'none';
  if (advScreen)  advScreen.style.display  = 'none';
  if (app)        app.style.display        = 'block';

  // Le contexte d’aventure est commun aux deux formats.
  _updateSidebarProfile();

  // ── Bandeau aventure (sidebar chip) ─────────────
  refreshAdventureBadge();

  // ── Sections sidebar repliables (état persistant) ─
  _initCollapsibleSections();
  _initSidebarExpansion();

  // ── Sidebar : rail persistant, épinglés, menus, CTA de séance ─
  _initSidebar();
  _updateMobileBottomNav();

  // ── Items admin-only ────────────────────────────
  document.querySelectorAll('.admin-only').forEach((el) => {
    el.style.display = STATE.isAdmin ? 'flex' : 'none';
  });

  // ── Fonctionnalités activées par aventure (masque la nav des features off) ──
  applyFeatureVisibility();

  // Cloudinary désactivé (mode gratuit) → masquer le bouton de config même pour
  // le MJ. Réapparaît si CLOUDINARY_ENABLED repasse à true (cf. upload-cloudinary.js).
  if (!CLOUDINARY_ENABLED) {
    const clBtn = document.querySelector('[data-action="cloudinaryConfig"]');
    if (clBtn) clBtn.style.display = 'none';
  }
}

// Masque/affiche les items de nav selon les fonctionnalités activées de l'aventure
// courante. Togglables seulement (les pages fixes/admin-only ne sont pas touchées,
// sauf pour ne pas ré-afficher un item admin-only à un non-admin). Ré-appelée après
// un changement de toggles. Couvre sidebar + more-menu (tous les [data-navigate]).
export function applyFeatureVisibility() {
  document.querySelectorAll('[data-navigate]').forEach((el) => {
    const page = el.getAttribute('data-navigate');
    if (!isToggleable(page)) return;                 // page fixe → laissée telle quelle
    if (!isFeatureEnabled(page)) { el.style.display = 'none'; return; }
    // Feature activée : réafficher, sauf si masquée par admin-only pour un non-admin.
    const adminHidden = el.classList.contains('admin-only') && !STATE.isAdmin;
    el.style.display = adminHidden ? 'none' : '';
  });
  _closePinPicker();
  _renderSidebarPins();
}

function _initSidebarExpansion() {
  const sidebar = document.getElementById('sidebar');
  if (!sidebar || sidebar.dataset.expandBound) return;
  sidebar.dataset.expandBound = '1';
  sidebar.classList.remove('is-expanded', 'nav-collapse');
}

// ── Persistance du repli des sections sidebar ──────
// Stocke un objet { sectionId: bool } dans localStorage.
function _initCollapsibleSections() {
  const KEY = 'jdr-sidebar-sections';
  let state = {};
  try { state = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* stockage indisponible */ }

  const sections = document.querySelectorAll('details.sidebar-section[data-section]');
  sections.forEach((sec) => {
    const id = sec.dataset.section;
    if (id in state) sec.open = !!state[id];
    // Évite de réattacher le listener si showApp() est rappelé
    if (sec.dataset.collapsibleBound) return;
    sec.dataset.collapsibleBound = '1';
    sec.addEventListener('toggle', () => {
      if (sec.closest('.rail')) return;
      let s = {};
      try { s = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* stockage indisponible */ }
      s[id] = sec.open;
      try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* stockage indisponible */ }
    });
  });
}

export function showAuth() {
  _hideBootSplash();
  const authScreen = document.getElementById('auth-screen');
  const advScreen  = document.getElementById('adventure-screen');
  const app        = document.getElementById('app');
  if (authScreen) authScreen.style.display = 'flex';
  // Bouton « Créer un compte » de decouvrir.html.
  if (location.hash === '#inscription') {
    history.replaceState(null, '', location.pathname + location.search);
    document.querySelector('[data-action="auth-tab-register"]')?.click();
  }
  const inviteNote = document.getElementById('auth-invite-note');
  if (inviteNote) inviteNote.hidden = !pendingInviteLink();
  if (advScreen)  advScreen.style.display  = 'none';
  if (app)        app.style.display        = 'none';
}

// ── Afficher le sélecteur d'aventure ──────────
export function showAdventurePicker(adventures = [], invitations = []) {
  _hideBootSplash();
  const authScreen = document.getElementById('auth-screen');
  const advScreen  = document.getElementById('adventure-screen');
  const app        = document.getElementById('app');

  if (authScreen) authScreen.style.display = 'none';
  if (app)        app.style.display        = 'none';
  if (!advScreen) return;

  advScreen.style.display = 'flex';
  _renderAdventurePicker(adventures, invitations);
}

export function isAdventurePickerOpen() {
  const advScreen = document.getElementById('adventure-screen');
  return !!advScreen && advScreen.style.display !== 'none';
}

// ── Échec de chargement des aventures (réseau / token) ──────
// Affiché à la place du faux "En attente d'invitation" quand la lecture a
// échoué : le joueur est peut-être bien membre. `onRetry` relance la tentative.
export function showAdventureLoadError(onRetry) {
  _hideBootSplash();
  const authScreen = document.getElementById('auth-screen');
  const advScreen  = document.getElementById('adventure-screen');
  const app        = document.getElementById('app');
  if (authScreen) authScreen.style.display = 'none';
  if (app)        app.style.display        = 'none';
  if (!advScreen) return;

  advScreen.style.display = 'flex';
  const body = document.getElementById('adventure-picker-body');
  if (!body) return;
  body.innerHTML = `
    <div class="adv-empty">
      <div class="adv-empty-icon">📡</div>
      <div class="adv-empty-title">Connexion impossible</div>
      <p class="adv-empty-text">
        Impossible de charger tes aventures pour le moment.<br>
        Vérifie ta connexion — tes aventures sont sûrement toujours là.
      </p>
      <button type="button" class="btn btn-gold" id="adv-retry-btn">🔄 Réessayer</button>
      <button type="button" class="btn btn-outline btn-sm" data-action="logout" style="margin-top:8px">Se déconnecter</button>
    </div>`;
  const btn = document.getElementById('adv-retry-btn');
  if (btn && onRetry) {
    btn.addEventListener('click', () => { btn.disabled = true; btn.textContent = '⏳ …'; onRetry(); }, { once: true });
  }
}

// ── Badge aventure dans le header ──────────────
export function refreshAdventureBadge() {
  const canSwitchAdventure = (STATE.adventures?.length || 0) > 1;
  for (const el of document.querySelectorAll('[data-action="openAdventureSwitcher"]')) {
    if (canSwitchAdventure) el.setAttribute('aria-expanded', String(el === adventureMenu?.trigger));
    else el.removeAttribute('aria-expanded');
  }

  const switcher = document.getElementById('sidebar-adventure');
  if (switcher) {
    const name = STATE.adventure?.nom || '';
    switcher.hidden = !name;
    switcher.querySelector('#sidebar-adv-name').textContent = name;
    const art = switcher.querySelector('.sidebar-adventure-art');
    if (art) art.innerHTML = name ? adventureEmblem(STATE.adventure) : '';
    switcher.title = name + (canSwitchAdventure ? ' — Changer d’aventure' : ' — Mes aventures');
  }

  // Le nom reste accessible en haut de page, y compris en mode réduit et mobile.
  const badge = document.getElementById("adventure-badge");
  if (badge) {
    if (STATE.adventure) {
      badge.textContent = STATE.adventure.nom || '';
      badge.style.display = "inline";
      badge.title = canSwitchAdventure ? "Changer d’aventure" : "Mes aventures";
      badge.setAttribute("aria-label", badge.title + ' : ' + badge.textContent);
    } else {
      badge.style.display = "none";
    }
  }
}

// ── Profil sidebar ──────────────────────────────
function _updateSidebarProfile() {
  const avatarEl = document.getElementById('sidebar-avatar');
  const pseudoEl = document.getElementById('sidebar-pseudo');
  const roleEl   = document.getElementById('sidebar-role');

  const pseudo = STATE.profile?.pseudo || STATE.user?.email?.split('@')[0] || '?';

  if (avatarEl) {
    // Toujours une image : icône choisie sinon image de base (silhouette).
    avatarEl.innerHTML = `<img src="${_esc(avatarSrcOf(STATE.profile))}" alt="" class="sidebar-avatar-img">`;
    avatarEl.classList.add('has-avatar-img');
    // Le clic sur le profil ouvre le menu (dont « Mon compte ») — pas de nav directe.
  }
  if (pseudoEl) pseudoEl.textContent = pseudo;
  if (roleEl) roleEl.textContent = STATE.isAdmin ? 'Maître du jeu' : 'Joueur';
}

// Re-render du profil sidebar (avatar + pseudo) après une modif côté compte.
export function refreshSidebarProfile() { _updateSidebarProfile(); }

// ── Bottom nav mobile dynamique ─────────────────
function _updateMobileBottomNav() {
  const nav = document.getElementById('bottom-nav');
  if (!nav) return;

  // Une seule liste de destinations (y compris les pages optionnelles). Le
  // récapitulatif mobile n'est pas nécessaire pour atteindre une page.
  const items = [..._sidebarPages.values()].filter(({ item }) => !item.classList.contains('admin-only') || STATE.isAdmin);
  const currentPage = STATE.currentPage || 'dashboard';

  nav.innerHTML = '<div class="bottom-nav-pages">' + items.map(({ id, label, iconHref }) => `
    <button class="bottom-nav-item${id === 'vtt' ? ' bottom-nav-item--primary' : ''}${currentPage === id ? ' active' : ''}"
      type="button" data-navigate="${_esc(id)}" data-page="${_esc(id)}" aria-label="${_esc(label)}"${currentPage === id ? ' aria-current="page"' : ''}>
      <svg class="bn-icon" aria-hidden="true"><use href="${_esc(iconHref)}"/></svg>
      <span>${_esc(SHORT_PAGE_LABELS[id] || label)}</span>
    </button>`).join('') + `</div>
    <button class="bottom-nav-item" type="button" data-toggle-more aria-label="Afficher toutes les pages"
      aria-expanded="false" aria-controls="more-menu" aria-haspopup="true">
      <svg class="bn-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-layers"/></svg>
      <span>Index</span>
    </button>`;

  // La barre mobile est reconstruite à chaque navigation : réappliquer
  // immédiatement l'état live déjà connu, sans attendre le prochain snapshot.
  _renderPlayCTA();
}

// ── Rendu de l'écran sélecteur ─────────────────
function _renderAdventurePicker(adventures, invitations = []) {
  const body = document.getElementById('adventure-picker-body');
  if (!body) return;

  const pseudo      = _esc(STATE.profile?.pseudo || 'Aventurier');
  const invitesHtml = _renderLinkInvitation() + _renderInvitations(invitations);

  const tagline = document.querySelector('.adv-picker-tagline');
  if (tagline) tagline.textContent = adventures.length || invitesHtml ? 'Choisissez votre aventure' : 'Votre espace de campagne';

  if (adventures.length === 0) {
    // Aucune aventure : d'abord les invitations à traiter, sinon création (ouverte à tous).
    body.innerHTML = invitesHtml
      ? `${invitesHtml}<div class="adv-picker-footer">
           <button type="button" class="btn btn-outline btn-sm" data-action="openCreateAdventureModal">+ Nouvelle aventure</button>
         </div>`
      : _renderFirstSteps(pseudo);
    return;
  }

  body.innerHTML = `
    ${invitesHtml}
    <div class="av-picker-list">
      ${[...adventures].sort((a, b) => Number(a.status === 'archived') - Number(b.status === 'archived'))
        .map(adv => adventureChoice(adv, STATE.user?.uid, { initial: true })).join('')}
    </div>
    <div class="adv-picker-footer">
      <button type="button" class="btn btn-outline btn-sm" data-action="openCreateAdventureModal">+ Nouvelle aventure</button>
    </div>
  `;
}

// Invitations en attente : carte par aventure avec Accepter / Refuser.
// Le nom de l'aventure n'est lisible qu'une fois membre : la carte reste générique.
function _renderLinkInvitation() {
  if (!pendingInviteLink()) return '';
  return `
    <section class="adv-start-card">
      <h2>Un Maître de Jeu t'invite</h2>
      <p>Tu as ouvert un lien d'invitation. Rejoins la table pour voir l'aventure et créer ton personnage.</p>
      <div class="adv-start-actions">
        <button type="button" class="btn btn-gold" data-action="acceptLinkInvitation">Rejoindre l'aventure</button>
        <button type="button" class="btn btn-outline" data-action="declineLinkInvitation">Ignorer</button>
      </div>
    </section>`;
}

function _renderInvitations(invitations = []) {
  if (!invitations?.length) return '';
  return `
    <div class="adv-invites">
      <p class="adv-picker-subtitle">Invitation${invitations.length > 1 ? 's' : ''} en attente</p>
      <div class="adv-list">
        ${invitations.map(inv => `
          <div class="adv-card adv-card--invite">
            ${adventureEmblem(inv)}
            <div class="adv-card-info">
              <div class="adv-card-nom">${_esc(inv.nom || 'Aventure')}</div>
              ${inv.description ? `<div class="adv-card-desc">${_esc(inv.description)}</div>` : ''}
            </div>
            <div class="adv-invite-actions">
              <button type="button" class="btn btn-gold btn-sm" data-action="acceptInvitation" data-id="${_esc(inv.id)}">Accepter</button>
              <button type="button" class="btn btn-outline btn-sm" data-action="declineInvitation" data-id="${_esc(inv.id)}">Refuser</button>
            </div>
          </div>`).join('')}
      </div>
    </div>
  `;
}

// Compte sans aventure ni invitation : MJ (créer) ou joueur (se faire inviter).
function _renderFirstSteps(pseudo) {
  const email = _esc(STATE.profile?.email || STATE.user?.email || '');
  return `
    <div class="adv-start">
      <p class="adv-start-title">Bienvenue, ${pseudo}</p>
      <section class="adv-start-card">
        <h2>Tu mènes la partie ?</h2>
        <p>Crée ton aventure, puis invite tes joueurs. Ou découvre d'abord Grimorium avec une rencontre prête à jouer.</p>
        <div class="adv-start-actions">
          <button type="button" class="btn btn-gold" data-action="openCreateAdventureModal">Créer une aventure</button>
          <button type="button" class="btn btn-outline" data-action="createDemoAdventure">Essayer la démo</button>
        </div>
      </section>
      <section class="adv-start-card">
        <h2>Tu rejoins une table ?</h2>
        <p>Ouvre le lien d'invitation de ton Maître de Jeu. Ou donne-lui cette adresse, puis recharge la page.</p>
        ${email ? `<p class="adv-start-email">${email}</p>` : ''}
      </section>
      <button type="button" class="btn btn-outline btn-sm" data-action="logout">Se déconnecter</button>
    </div>
  `;
}

// ══════════════════════════════════════════════════════════════════════════
// SIDEBAR — rail persistant, épinglés, menus, info-bulle, CTA de séance.
// Le markup de nav est en dur dans index.html ; ce module ne pilote que l'état.
// ══════════════════════════════════════════════════════════════════════════
const LS_RAIL = 'jdr-sidebar-rail';
const LS_PINS = 'jdr-sidebar-pins';
const ICONS = './assets/img/icons.svg?v=20261220a';
const SHORT_PAGE_LABELS = { characters:'Fiche', vtt:'Table', statistiques:'Stats', admin:'Console', achievements:'Hauts-faits' };
const _sidebarPages = new Map();

function _readPins() {
  try {
    const raw = localStorage.getItem(LS_PINS);
    // Première utilisation seulement : une liste vidée volontairement reste vide.
    if (raw === null) return ['story', 'agenda', 'map'];
    const ids = JSON.parse(raw);
    return Array.isArray(ids) ? [...new Set(ids.filter(id => typeof id === 'string'))] : [];
  } catch { return []; }
}
function _writePins(ids) {
  try { localStorage.setItem(LS_PINS, JSON.stringify(ids)); } catch { /* stockage indisponible */ }
}

// Une page = un seul bouton. Sa place d’origine reste réservée dans le groupe,
// même si tous ses liens sont épinglés. Les indicateurs de séance et du Bastion
// suivent ainsi le bouton sans dupliquer de données ni d’abonnements.
function _initSidebarPages(sb) {
  if (_sidebarPages.size) return;
  sb.querySelectorAll('.sidebar-nav-group > .nav-item[data-navigate]').forEach((item) => {
    const id = item.dataset.navigate;
    const label = item.querySelector('.nav-label').textContent.trim();
    if (SHORT_PAGE_LABELS[id]) {
      const short = document.createElement('span');
      short.className = 'nav-short';
      short.textContent = SHORT_PAGE_LABELS[id];
      item.querySelector('.nav-label').after(short);
    }
    const slot = document.createElement('div');
    slot.className = 'sidebar-slot';
    item.before(slot);
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'pin';
    pin.dataset.pin = id;
    pin.title = 'Épingler ' + label;
    pin.setAttribute('aria-label', pin.title);
    pin.innerHTML = `<svg class="nav-icon" aria-hidden="true"><use href="${ICONS}#icon-pin"/></svg>`;
    slot.append(item, pin);
    if (!item.hasAttribute('aria-label')) item.setAttribute('aria-label', label);
    _sidebarPages.set(id, { id, label, slot, item, iconHref: item.querySelector('use').getAttribute('href') });
  });
}

function _available({ id, item }) {
  return (!item.classList.contains('admin-only') || STATE.isAdmin)
    && (!isToggleable(id) || isFeatureEnabled(id));
}

function _renderSidebarPins(ids = _readPins()) {
  const host = document.getElementById('sidebar-pins');
  if (!host) return;
  const pins = ids.filter(id => _sidebarPages.has(id) && _available(_sidebarPages.get(id)));
  for (const page of _sidebarPages.values()) {
    const { id, slot, item } = page;
    const pinned = pins.includes(id);
    slot.hidden = pinned || !_available(page);
    if (pinned) {
      item.draggable = true;
      item.dataset.pointerDrag = '';
    } else if (item.parentElement === host) {
      item.removeAttribute('draggable');
      delete item.dataset.pointerDrag;
      slot.prepend(item);
      const section = item.closest('details');
      if (section && item.classList.contains('active')) section.open = true;
    }
  }
  pins.forEach((id, i) => {
    const item = _sidebarPages.get(id).item;
    if (host.children[i] !== item) host.insertBefore(item, host.children[i] || null);
  });
  document.querySelectorAll('#sidebar .sidebar-section, #sidebar .sb-home, #sidebar .sb-campaign').forEach(section => {
    section.hidden = !section.querySelector('.sidebar-slot:not([hidden])');
    if (section.tagName === 'DETAILS') section.classList.toggle('has-active', !!section.querySelector('.nav-item.active'));
  });
}

// Ne déplacer que le défilement du volet concerné, jamais celui de la page.
function _revealSidebarPage(id) {
  const item = _sidebarPages.get(id)?.item;
  const lane = item?.closest('.rail .sidebar-lanes');
  const list = lane || item?.closest('.sidebar-pins, .sidebar-scroll');
  if (!list || !list.clientHeight || list.scrollHeight <= list.clientHeight || !item.offsetHeight) return;
  const box = list.getBoundingClientRect();
  const link = item.getBoundingClientRect();
  if (link.top < box.top) list.scrollTop += link.top - box.top;
  else if (link.bottom > box.bottom) list.scrollTop += link.bottom - box.bottom;
}

function _togglePin(id) {
  const page = _sidebarPages.get(id);
  if (!page || !_available(page)) return;
  const pins = _readPins();
  const next = pins.includes(id) ? pins.filter(x => x !== id) : [...pins, id];
  _writePins(next);
  _renderSidebarPins(next);
  _revealSidebarPage(id);
  const choice = document.querySelector(`#sidebar-pin-picker [data-pin="${id}"]`);
  if (choice) choice.setAttribute('aria-pressed', String(next.includes(id)));
  else page.item.focus({ preventScroll: true });
}

function _closePinPicker(restoreFocus = false) {
  const picker = document.getElementById('sidebar-pin-picker');
  if (!picker || picker.hidden) return;
  picker.hidden = true;
  picker.querySelector('.sidebar-pin-choices').replaceChildren();
  const btn = document.getElementById('sidebar-add-pin');
  btn.setAttribute('aria-expanded', 'false');
  if (restoreFocus) btn.focus({ preventScroll:true });
}

function _togglePinPicker() {
  const picker = document.getElementById('sidebar-pin-picker');
  const btn = document.getElementById('sidebar-add-pin');
  if (!picker.hidden) { _closePinPicker(); return; }
  _closeProfileMenu();
  _closeCtx();
  _tipOff();
  const pinned = _readPins();
  const choices = picker.querySelector('.sidebar-pin-choices');
  choices.innerHTML = [..._sidebarPages.values()].filter(_available).map(({ id, label, iconHref }) => `
    <button type="button" data-pin="${_esc(id)}" aria-pressed="${pinned.includes(id)}">
      <svg class="nav-icon" aria-hidden="true"><use href="${_esc(iconHref)}"/></svg>
      <span>${_esc(label)}</span>
      <svg class="nav-icon" aria-hidden="true"><use href="${ICONS}#icon-check"/></svg>
    </button>`).join('');
  btn.setAttribute('aria-expanded', 'true');
  picker.hidden = false;
  const r = btn.getBoundingClientRect();
  picker.style.top = Math.max(8, Math.min(r.top, window.innerHeight - picker.offsetHeight - 8)) + 'px';
  choices.firstElementChild?.focus({ preventScroll: true });
}

// ── Rail (toggle explicite persisté) ──────────────────────────────────────
function _applyRail(on) {
  const sb = document.getElementById('sidebar');
  if (!sb) return;
  _closePinPicker();
  _closeProfileMenu();
  sb.classList.toggle('rail', !!on);
  for (const section of sb.querySelectorAll('details.sidebar-section')) {
    if (on) {
      section.toggleAttribute('data-was-closed', !section.open);
      section.open = true;
    } else if (section.hasAttribute('data-was-closed')) {
      section.removeAttribute('data-was-closed');
      section.open = !!section.querySelector('.nav-item.active');
    }
  }
  const btn = document.getElementById('sidebar-railbtn');
  if (btn) {
    btn.setAttribute('aria-pressed', String(!!on));
    btn.title = on ? 'Déplier la navigation — [' : 'Replier la navigation — [';
    btn.setAttribute('aria-label', on ? 'Déplier la navigation' : 'Replier la navigation');
  }
}
function _toggleRail() {
  const sb = document.getElementById('sidebar');
  if (!sb) return;
  const on = !sb.classList.contains('rail');
  _applyRail(on);
  _revealSidebarPage(STATE.currentPage);
  try { localStorage.setItem(LS_RAIL, on ? '1' : '0'); } catch { /* stockage indisponible */ }
}

// ── Menu de profil (s'ouvre vers le haut, accessible en rail) ─────────────
function _closeProfileMenu() {
  const m = document.getElementById('sidebar-profile-menu');
  const b = document.getElementById('sidebar-profile');
  if (m) m.hidden = true;
  if (b) b.setAttribute('aria-expanded', 'false');
}
function _toggleProfileMenu() {
  const m = document.getElementById('sidebar-profile-menu');
  const b = document.getElementById('sidebar-profile');
  if (!m) return;
  _tipOff();
  const willOpen = m.hidden;
  m.hidden = !willOpen;
  if (b) b.setAttribute('aria-expanded', String(willOpen));
}

// ── Info-bulle flottante en mode rail ─────────────────────────────────────
function _tipEl() {
  let t = document.getElementById('sidebar-tip');
  if (!t) { t = document.createElement('div'); t.id = 'sidebar-tip'; t.className = 'sidebar-tip'; document.body.appendChild(t); }
  return t;
}
function _tipOff() { document.getElementById('sidebar-tip')?.classList.remove('on'); }

// ── Menu contextuel (clic droit) ──────────────────────────────────────────
function _ctxEl() {
  let c = document.getElementById('sidebar-ctx');
  if (!c) { c = document.createElement('div'); c.id = 'sidebar-ctx'; c.className = 'sidebar-ctx'; document.body.appendChild(c); }
  return c;
}
function _closeCtx() { document.getElementById('sidebar-ctx')?.classList.remove('open'); }

// ── CTA « Jouer maintenant » : état déclaré de la séance ────────────────
let _sessionUnsub = null;
let _sessionAdventureId = null;
let _sessionLive = false;   // flag posé par le MJ (vtt/status.live, repli vtt/session.live)
function _renderPlayCTA() {
  const sub = document.getElementById('sidebar-play-sub');
  const dot = document.getElementById('sidebar-play-dot');
  const playBtn = document.querySelector('.sidebar-play[data-navigate="vtt"]');
  const mobileBtn = document.querySelector('.bottom-nav-item--primary[data-page="vtt"]');
  if (_sessionLive) {
    if (sub) sub.textContent = 'Séance en direct';
  } else {
    if (sub) sub.textContent = 'Table virtuelle';
  }
  if (dot) {
    dot.hidden = !_sessionLive;
    dot.classList.toggle('is-session-live', _sessionLive);
  }
  playBtn?.classList.toggle('is-session-live', _sessionLive);
  mobileBtn?.classList.toggle('is-session-live', _sessionLive);
  playBtn?.setAttribute('aria-label', _sessionLive
    ? 'Session en direct, rejoindre la table virtuelle'
    : 'Jouer maintenant, ouvrir la table virtuelle');
  mobileBtn?.setAttribute('aria-label', _sessionLive
    ? 'Session en direct, rejoindre la table virtuelle'
    : 'Jouer maintenant, ouvrir la table virtuelle');
}
// Quota : la pastille lit `vtt/status` (écrit par le MJ, dans le même lot que
// `vtt/session`, seulement quand il déclare ou termine la séance) et non plus
// `vtt/session`, réécrit à chaque tour, chaque mesure de la règle du MJ (toutes
// les 600 ms), chaque minuteur… : hors du VTT, chacune de ces écritures coûtait
// une lecture par client. Joueur : repli sur `vtt/session` tant que le statut
// n'existe pas. MJ : il écoute aussi `vtt/session` (cible déjà ouverte par son
// VTT, où il passe la séance) et recale le statut quand les deux divergent
// (statut absent, sauvegarde restaurée, bascule faite par un ancien client).
let _sessionFallbackUnsub = null;
let _statusDoc;          // undefined : inconnu · null : absent · objet : statut
let _sessionDocLive;     // undefined : inconnu · booléen : vtt/session.live
let _statusSyncTimer = null;
let _statusSyncBusy = false;
let _statusSyncBlockedFor = null;   // aventure dont le recalage a été refusé
const STATUS_SYNC_DELAY_MS = 1500;  // laisse arriver le 2e doc d'un même lot

function _applySessionLive() {
  _sessionLive = _statusDoc ? !!_statusDoc.live : !!_sessionDocLive;
  _renderPlayCTA();
}
function _unsubSessionWatch() {
  try { _sessionUnsub?.(); } catch { /* déjà désabonné */ }
  _sessionUnsub = null;
  try { _sessionFallbackUnsub?.(); } catch { /* déjà désabonné */ }
  _sessionFallbackUnsub = null;
  clearTimeout(_statusSyncTimer);
  _statusSyncTimer = null;
  _statusDoc = undefined;
  _sessionDocLive = undefined;
}
function _stopSessionWatch() {
  _unsubSessionWatch();
  _statusSyncBlockedFor = null;
  _sessionAdventureId = null;
  _sessionLive = false;
  _renderPlayCTA();
}
// MJ : recale `vtt/status` sur `vtt/session`, deux réponses serveur à l'appui
// (`serverConfirmed`), en ligne, après un délai qui absorbe l'ordre d'arrivée
// des deux docs d'un même lot. Sans écriture tant qu'ils concordent.
function _statusOutOfSync(adventureId) {
  return STATE.isAdmin && navigator.onLine
    && _sessionAdventureId === adventureId && adventureId === getCurrentAdventureId()
    && _statusSyncBlockedFor !== adventureId
    && _statusDoc !== undefined && typeof _sessionDocLive === 'boolean'
    && (_statusDoc ? !!_statusDoc.live !== _sessionDocLive : _sessionDocLive);
}
function _scheduleStatusSync(adventureId) {
  if (_statusSyncBusy || !_statusOutOfSync(adventureId)) {
    clearTimeout(_statusSyncTimer);
    _statusSyncTimer = null;
    return;
  }
  // Délai armé une seule fois : les mises à jour suivantes de vtt/session (règle
  // du MJ toutes les 600 ms) ne le repoussent pas, le contrôle est refait au terme.
  if (_statusSyncTimer) return;
  _statusSyncTimer = setTimeout(() => {
    _statusSyncTimer = null;
    if (_statusSyncBusy || !_statusOutOfSync(adventureId)) return;
    _statusSyncBusy = true;
    saveDoc('vtt', 'status', { live: _sessionDocLive }, { silent: true })
      .catch(err => {
        _statusSyncBlockedFor = adventureId;
        console.warn('[layout] recalage du statut de séance', err?.code || err);
      })
      .finally(() => {
        _statusSyncBusy = false;
        if (_sessionAdventureId) _scheduleStatusSync(_sessionAdventureId);
      });
  }, STATUS_SYNC_DELAY_MS);
}
function _watchSessionDoc(adventureId) {
  if (_sessionFallbackUnsub) return;
  _sessionFallbackUnsub = subscribeDoc('vtt', 'session', (d) => {
    if (_sessionAdventureId !== adventureId) return;
    _sessionDocLive = !!(d && d.live);
    _applySessionLive();
    _scheduleStatusSync(adventureId);
  }, { serverConfirmed: true });
}
function _startSessionWatch() {
  const adventureId = STATE.adventure?.id || null;
  if (!adventureId) { _stopSessionWatch(); return; }
  if (_sessionAdventureId && _sessionAdventureId !== adventureId) _stopSessionWatch();
  _sessionAdventureId = adventureId;
  if (!_sessionUnsub) {
    try {
      _sessionUnsub = subscribeDoc('vtt', 'status', (d) => {
        if (_sessionAdventureId !== adventureId) return;
        _statusDoc = d || null;
        if (!d || STATE.isAdmin) _watchSessionDoc(adventureId);
        else {
          try { _sessionFallbackUnsub?.(); } catch { /* déjà désabonné */ }
          _sessionFallbackUnsub = null;
          _sessionDocLive = undefined;
        }
        _applySessionLive();
        _scheduleStatusSync(adventureId);
      }, { serverConfirmed: true, silent: true });
    } catch (err) { console.warn('[layout] abonnement au statut de séance', err); }
  }
}

// Ces listeners appartiennent à la barre latérale (pas à une page) : ils ne
// sont donc pas couverts par unwatchAll(). Les arrêter explicitement avant le
// logout évite leurs refus Firestore tardifs et les réarme au prochain login.
document.addEventListener('app:session-releasing', _stopSessionWatch);

// Onglet masqué depuis 2 min : la pastille n'est pas visible, ses abonnements
// sont coupés puis rebranchés au retour (le repli sur vtt/session, doc chaud,
// garderait sinon sa cible Firestore active).
let _sessionHiddenTimer = null;
document.addEventListener('visibilitychange', () => {
  clearTimeout(_sessionHiddenTimer);
  _sessionHiddenTimer = null;
  if (document.hidden) {
    _sessionHiddenTimer = setTimeout(() => {
      _sessionHiddenTimer = null;
      if (!document.hidden || !_sessionUnsub) return;
      _unsubSessionWatch();
    }, 120_000);
  } else if (_sessionAdventureId && !_sessionUnsub) {
    _startSessionWatch();
  }
});

// ── Init (rendu idempotent ; écouteurs attachés une seule fois) ────────────
function _initSidebar() {
  const sb = document.getElementById('sidebar');
  if (!sb) return;

  _initSidebarPages(sb);
  let rail = false;
  try { rail = localStorage.getItem(LS_RAIL) === '1'; } catch { /* stockage indisponible */ }
  _applyRail(rail);
  _startSessionWatch();
  _renderPlayCTA();

  if (sb.dataset.sbBound) return;
  sb.dataset.sbBound = '1';

  document.getElementById('sidebar-railbtn')?.addEventListener('click', () => {
    _toggleRail();
    _tipOff();
  });
  document.addEventListener('app:page-changed', ({ detail }) => {
    const page = detail.page;
    const label = { dashboard: 'Tableau de bord', vtt: 'Table virtuelle', histoire: 'Scénario MJ' }[page]
      || _sidebarPages.get(page)?.label || 'Grimorium';
    document.getElementById('workspace-title').textContent = label;
    const app = document.getElementById('app');
    app.dataset.workspace = page;
    requestAnimationFrame(() => _revealSidebarPage(page));
    const preview = document.getElementById('frame-preview');
    preview.hidden = !(STATE.isAdmin && page !== 'dashboard' && STATE.adventure?.players?.length);
    preview.title = 'Aperçu de l’accueil d’un joueur';
    preview.setAttribute('aria-pressed', 'false');
    preview.querySelector('span').textContent = 'Vue joueur';
  });
  document.getElementById('frame-preview')?.addEventListener('click', () => {
    if (STATE.currentPage !== 'dashboard' && STATE.isAdmin) navigate('dashboard', { sub:'apercu' });
  });
  sb.addEventListener('click', (e) => {
    if (e.target.closest('#sidebar-add-pin')) { _togglePinPicker(); return; }
    const pin = e.target.closest('button[data-pin]');
    if (pin) { e.preventDefault(); e.stopPropagation(); _togglePin(pin.dataset.pin); return; }
    if (e.target.closest('#sidebar-profile')) { e.preventDefault(); _toggleProfileMenu(); return; }
    if (e.target.closest('#sidebar-profile-menu button')) _closeProfileMenu();
    if (e.target.closest('[data-navigate]')) { _closeProfileMenu(); _closeCtx(); _tipOff(); }
  });

  window.addEventListener('resize', () => {
    _closePinPicker();
    _tipOff();
  });
  sb.addEventListener('focusout', (e) => {
    if (e.target.closest('#sidebar-pin-picker') && e.relatedTarget && !e.relatedTarget.closest('#sidebar-pin-picker,#sidebar-add-pin')) _closePinPicker();
  });

  // Info-bulle en rail (nom + section d'origine), à droite de l'icône.
  sb.addEventListener('mouseover', (e) => {
    if (!sb.classList.contains('rail')) return;
    const t = e.target.closest('.nav-item,.sidebar-profile');
    if (!t || !sb.contains(t)) { _tipOff(); return; }
    const name = t.querySelector('.nav-label, .sidebar-profile-name')?.textContent.trim() || t.title;
    const sec = t.closest('.sidebar-section')?.querySelector('.sl-text')?.textContent.trim() || '';
    if (!name) { _tipOff(); return; }
    const tip = _tipEl();
    tip.innerHTML = (sec ? `<small>${_esc(sec)}</small>` : '') + _esc(name);
    const r = t.getBoundingClientRect();
    tip.classList.add('on');
    tip.style.left = (r.right + 10) + 'px';
    tip.style.top = (r.top + r.height / 2 - tip.offsetHeight / 2) + 'px';
  });
  sb.addEventListener('mouseout', _tipOff);
  sb.addEventListener('mouseleave', _tipOff);

  // Clic droit → menu contextuel (Ouvrir · Épingler/Détacher · Nouvel onglet).
  sb.addEventListener('contextmenu', (e) => {
    const t = e.target.closest('.nav-item[data-navigate],.sidebar-play[data-navigate],.sidebar-sigil[data-navigate]');
    if (!t) return;
    const id = t.dataset.navigate;
    const r = _sidebarPages.get(id);
    if (!r || !_available(r)) return;
    e.preventDefault();
    _closePinPicker();
    _closeProfileMenu();
    _tipOff();
    const pinned = _readPins().includes(id);
    const c = _ctxEl();
    c.innerHTML = `<div class="sidebar-ctx-head">${_esc(r.label)}</div>
      <button type="button" data-ctx="open"><svg class="nav-icon" aria-hidden="true"><use href="${ICONS}#icon-chevron"/></svg>Ouvrir</button>
      <button type="button" data-ctx="pin"><svg class="nav-icon" aria-hidden="true"><use href="${ICONS}#icon-pin"/></svg>${pinned ? 'Détacher des épinglés' : 'Épingler à gauche'}</button>
      <button type="button" data-ctx="newtab"><svg class="nav-icon" aria-hidden="true"><use href="${ICONS}#icon-layers"/></svg>Ouvrir dans un nouvel onglet</button>`;
    c.classList.add('open');
    c.style.left = Math.min(e.clientX, window.innerWidth - 215) + 'px';
    c.style.top = Math.min(e.clientY, window.innerHeight - 150) + 'px';
    c.onclick = (ev) => {
      const b = ev.target.closest('[data-ctx]');
      if (!b) return;
      const a = b.dataset.ctx;
      if (a === 'open') navigate(id);
      else if (a === 'pin') _togglePin(id);
      else if (a === 'newtab' && isFeatureEnabled(id)) window.open(routeUrl(id, ''), '_blank', 'noopener');
      _closeCtx();
    };
  });

  // Réordonner les épinglés au glisser-déposer.
  let dragId = null;
  sb.addEventListener('dragstart', (e) => {
    const t = e.target.closest('.sidebar-pins .nav-item[draggable="true"]');
    if (!t) return;
    dragId = t.dataset.navigate;
    t.classList.add('dragging');
  });
  sb.addEventListener('dragend', () => {
    dragId = null;
    sb.querySelectorAll('.dragging,.drag-over').forEach(x => x.classList.remove('dragging', 'drag-over'));
  });
  sb.addEventListener('dragover', (e) => {
    const t = e.target.closest('.sidebar-pins .nav-item[draggable="true"]');
    if (!t || !dragId) return;
    e.preventDefault();
    sb.querySelectorAll('.drag-over').forEach(x => x.classList.remove('drag-over'));
    t.classList.add('drag-over');
  });
  sb.addEventListener('drop', (e) => {
    const t = e.target.closest('.sidebar-pins .nav-item[draggable="true"]');
    if (!t || !dragId) return;
    e.preventDefault();
    const pins = _readPins();
    const to = pins.indexOf(t.dataset.navigate);
    const from = pins.indexOf(dragId);
    if (to < 0 || from < 0 || to === from) return;
    pins.splice(to, 0, pins.splice(from, 1)[0]);
    _writePins(pins);
    _renderSidebarPins(pins);
  });

  // Raccourci « [ » : replie / déplie (hors saisie).
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.target?.matches?.('input,textarea,select,[contenteditable=""],[contenteditable="true"]')) return;
    if (e.key === '[') {
      const el = document.getElementById('sidebar');
      if (!el || getComputedStyle(el).display === 'none') return;
      _toggleRail(); _tipOff();
    } else if (e.key === 'Escape') {
      _closePinPicker(true); _closeProfileMenu(); _closeCtx();
    }
  });

  // Fermer les menus au clic extérieur.
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#sidebar-profile') && !e.target.closest('#sidebar-profile-menu')) _closeProfileMenu();
    if (!e.target.closest('#sidebar-ctx')) _closeCtx();
    if (!e.target.closest('#sidebar-pin-picker,#sidebar-add-pin')) _closePinPicker();
  });

  // Rafraîchit l'état de séance malgré l'absence de snapshot (présence qui périme).
  setInterval(() => { if (!document.hidden) _renderPlayCTA(); }, 60_000);
}
