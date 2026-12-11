// ══════════════════════════════════════════════════════════════════════════════
// NOTIFICATION-CENTER : cloche 🔔 + panneau d'historique (monté par global-qol)
//
// Deux cloches pilotent UN panneau : celle de la sidebar (desktop, à côté du
// profil) et celle de l'en-tête (mobile, où la sidebar est masquée). Le panneau
// liste les événements consignés par notifyEvent (notifications.js) : groupés par
// jour, filtrables par catégorie, « Voir » pour ouvrir la cible, « Couper » pour
// passer la catégorie sur Rien sans ouvrir les réglages. Les nouveautés depuis le
// dernier passage sont surlignées le temps de l'ouverture.
// 0 lecture Firestore : historique et préférences vivent en localStorage.
// ══════════════════════════════════════════════════════════════════════════════

import { STATE } from '../core/state.js';
import { _esc } from './html.js';
import {
  clearNotificationHistory,
  getNotificationHistory,
  getNotificationReadAt,
  getUnreadNotificationCount,
  markNotificationsRead,
  openNotificationTarget,
  showNotif,
} from './notifications.js';
import {
  NOTIF_CATEGORIES,
  categoriesForRole,
  categoryDef,
  getNotifPref,
  isNotifPaused,
  setNotifPref,
} from './notification-prefs.js';
import {
  categoryOf,
  countByCategory,
  filterByCategory,
  groupNotificationsByDay,
  isUnread,
  notificationTimeLabel,
} from './notification-feed.js';
import { openNotificationSettings, toggleNotificationPause } from './notification-settings.js';

// Icônes au trait (même grammaire que le sprite : 24 px, trait 1,75, bouts ronds).
const ICONS = {
  bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
  bellOff: '<path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.9 17.9 0 0 1 18 8"/><path d="M6.26 6.26A5.9 5.9 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.33-5"/><path d="M2 2l20 20"/>',
  moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  chevron: '<path d="M9 18l6-6-6-6"/>',
};

function _icon(name, cls = 'ntf-ic') {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

const CATEGORY_ORDER = NOTIF_CATEGORIES.map(c => c.id);
const OTHER_META = { icon: '🔔', label: 'Autre' };
const _meta = cat => categoryDef(cat) || OTHER_META;
const _plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;

function _createBell(id, variant) {
  const bell = document.createElement('button');
  bell.type = 'button';
  bell.id = id;
  bell.className = `ntf-bell ${variant}`;
  bell.setAttribute('aria-haspopup', 'dialog');
  bell.setAttribute('aria-controls', 'global-notification-panel');
  bell.setAttribute('aria-expanded', 'false');
  bell.innerHTML = `${_icon('bell')}<span class="ntf-bell-dnd" hidden>${_icon('moon')}</span><span class="ntf-bell-count" hidden></span>`;
  return bell;
}

function _itemHtml(item, readAt, now) {
  const cat = categoryOf(item);
  const meta = _meta(cat);
  const target = !!item.page;
  const unread = isUnread(item, readAt);
  const at = Number(item.at) || 0;
  const tag = target ? 'button' : 'div';
  const muteable = !!categoryDef(cat) && getNotifPref(cat) !== 'off';
  return `<li class="ntf-item is-${_esc(item.type || 'info')}${unread ? ' is-unread' : ''}${target ? ' is-actionable' : ''}">
    <${tag} class="ntf-item-main"${target ? ` type="button" data-ntf-act="open" data-id="${_esc(item.id)}"` : ''}>
      <span class="ntf-item-ico" aria-hidden="true">${meta.icon}</span>
      <span class="ntf-item-body">
        <span class="ntf-item-msg">${unread ? '<span class="ntf-sr">Nouveau : </span>' : ''}${_esc(item.message)}</span>
        <span class="ntf-item-meta">${_esc(meta.label)} · <time datetime="${new Date(at).toISOString()}" data-at="${at}">${notificationTimeLabel(at, now)}</time></span>
      </span>
      ${target ? _icon('chevron', 'ntf-ic ntf-item-go') : ''}
    </${tag}>
    ${muteable ? `<button type="button" class="ntf-item-mute" data-ntf-act="mute" data-cat="${_esc(cat)}" title="Ne plus être prévenu : ${_esc(meta.label)}" aria-label="Ne plus être prévenu : ${_esc(meta.label)}">${_icon('bellOff')}<span aria-hidden="true">Couper</span></button>` : ''}
  </li>`;
}

export function mountNotificationCenter() {
  if (document.getElementById('global-notification-panel')) return;

  const bells = [];
  const profile = document.getElementById('sidebar-profile');
  if (profile?.parentElement) {
    const bell = _createBell('global-notification-toggle', 'ntf-bell--sidebar');
    profile.parentElement.classList.add('has-ntf-bell');
    profile.after(bell);
    bells.push(bell);
  }
  const headerUser = document.querySelector('.app-header .header-user');
  if (headerUser) {
    const bell = _createBell('global-notification-toggle-header', 'ntf-bell--header');
    headerUser.insertBefore(bell, headerUser.querySelector('.btn-logout'));
    bells.push(bell);
  }

  const panel = document.createElement('section');
  panel.id = 'global-notification-panel';
  panel.className = 'ntf-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Notifications');
  panel.tabIndex = -1;
  panel.hidden = true;
  document.body.appendChild(panel);

  let filter = 'all';
  let readAtOnOpen = 0;   // surligne ce qui est arrivé depuis le passage précédent
  let opener = null;
  let clockTimer = null;

  const isOpen = () => !panel.hidden;

  const renderBells = () => {
    const unread = getUnreadNotificationCount();
    const paused = isNotifPaused();
    const label = `Notifications${unread ? ` : ${_plural(unread, 'nouvelle')}` : ''}${paused ? ' · ne pas déranger' : ''}`;
    for (const bell of bells) {
      bell.classList.toggle('is-paused', paused);
      bell.querySelector('.ntf-bell-dnd').hidden = !paused;
      const count = bell.querySelector('.ntf-bell-count');
      count.textContent = unread > 99 ? '99+' : String(unread);
      count.hidden = unread === 0;
      bell.setAttribute('aria-label', label);
      bell.title = label;
    }
  };

  const panelHtml = () => {
    const now = Date.now();
    const history = getNotificationHistory();
    const paused = isNotifPaused();
    const counts = countByCategory(history, CATEGORY_ORDER);
    if (filter !== 'all' && !counts.some(c => c.cat === filter)) filter = 'all';
    const fresh = history.filter(item => isUnread(item, readAtOnOpen)).length;
    const allOff = categoriesForRole(!!STATE.isAdmin, { wiredOnly: true }).every(c => getNotifPref(c.id) === 'off');
    const adventure = STATE.adventure?.nom || 'Cette aventure';

    const chips = counts.length > 1 ? `<div class="ntf-filters" role="toolbar" aria-label="Filtrer par catégorie">
        <button type="button" class="ntf-chip${filter === 'all' ? ' is-on' : ''}" data-ntf-act="filter" data-cat="all" aria-pressed="${filter === 'all'}">Tout<span class="ntf-chip-n">${history.length}</span></button>
        ${counts.map(({ cat, count }) => {
          const meta = _meta(cat);
          const on = filter === cat;
          return `<button type="button" class="ntf-chip${on ? ' is-on' : ''}" data-ntf-act="filter" data-cat="${_esc(cat)}" aria-pressed="${on}" title="${_esc(meta.label)}" aria-label="${_esc(meta.label)} : ${count}"><span aria-hidden="true">${meta.icon}</span><span class="ntf-chip-n" aria-hidden="true">${count}</span></button>`;
        }).join('')}
      </div>` : '';

    const banner = paused
      ? `<div class="ntf-banner">${_icon('moon')}<span><b>Ne pas déranger</b> : aucune alerte, tout arrive ici.</span><button type="button" class="ntf-link" data-ntf-act="pause">Réactiver</button></div>`
      : allOff
        ? `<div class="ntf-banner is-warn">${_icon('bellOff')}<span>Toutes tes notifications sont sur <b>Rien</b>.</span><button type="button" class="ntf-link" data-ntf-act="settings">Régler</button></div>`
        : '';

    const groups = groupNotificationsByDay(filterByCategory(history, filter), now);
    const list = groups.length
      ? groups.map(group => `<section class="ntf-day" aria-label="${_esc(group.label)}">
          <h3 class="ntf-day-h">${_esc(group.label)}</h3>
          <ol class="ntf-items">${group.items.map(item => _itemHtml(item, readAtOnOpen, now)).join('')}</ol>
        </section>`).join('')
      : `<div class="ntf-empty">
          <span class="ntf-empty-ic">${_icon('bell')}</span>
          <strong>Rien de neuf</strong>
          <small>Ventes, séances, quêtes, or reçu et hauts-faits de l’aventure arriveront ici.</small>
          <button type="button" class="ntf-link" data-ntf-act="settings">Choisir ce que je reçois</button>
        </div>`;

    return `<header class="ntf-head">
        <div class="ntf-head-tt">
          <h2>Notifications</h2>
          <small><span title="${_esc(adventure)}">${_esc(adventure)}</span>${fresh ? `<b>· ${_plural(fresh, 'nouvelle')}</b>` : ''}</small>
        </div>
        <div class="ntf-head-acts">
          <button type="button" class="ntf-ib${paused ? ' is-on' : ''}" data-ntf-act="pause" aria-pressed="${paused}" title="Ne pas déranger : plus de toasts ni d’alertes, la cloche garde tout" aria-label="Ne pas déranger">${_icon('moon')}</button>
          <button type="button" class="ntf-ib" data-ntf-act="settings" title="Réglages des notifications" aria-label="Réglages des notifications">${_icon('sliders')}</button>
          <button type="button" class="ntf-ib" data-ntf-act="clear" title="Tout effacer" aria-label="Tout effacer"${history.length ? '' : ' disabled'}>${_icon('trash')}</button>
        </div>
      </header>
      ${banner}${chips}
      <div class="ntf-list">${list}</div>`;
  };

  // Re-rendu sans perdre le défilement ni le focus (nouvel événement pendant la lecture).
  const renderPanel = () => {
    if (!isOpen()) return;
    const scroll = panel.querySelector('.ntf-list')?.scrollTop || 0;
    const focused = panel.contains(document.activeElement) ? document.activeElement : null;
    const focusKey = focused?.dataset?.ntfAct ? `[data-ntf-act="${focused.dataset.ntfAct}"]${focused.dataset.id ? `[data-id="${CSS.escape(focused.dataset.id)}"]` : ''}${focused.dataset.cat ? `[data-cat="${CSS.escape(focused.dataset.cat)}"]` : ''}` : '';
    panel.innerHTML = panelHtml();
    const list = panel.querySelector('.ntf-list');
    if (list) list.scrollTop = scroll;
    if (focused) ((focusKey && panel.querySelector(focusKey)) || panel).focus({ preventScroll: true });
  };

  const render = () => {
    if (isOpen() && getUnreadNotificationCount() > 0 && markNotificationsRead()) {
      // L'enregistrement a relancé render() via app:notifications-changed.
      return;
    }
    renderBells();
    renderPanel();
  };

  const refreshClocks = () => {
    if (!isOpen() || document.hidden) return;
    const now = Date.now();
    panel.querySelectorAll('time[data-at]').forEach(time => {
      time.textContent = notificationTimeLabel(Number(time.dataset.at), now);
    });
  };

  const open = (from) => {
    opener = from || bells.find(b => b.offsetParent) || bells[0] || null;
    readAtOnOpen = getNotificationReadAt();
    filter = 'all';
    panel.hidden = false;
    bells.forEach(b => b.setAttribute('aria-expanded', 'true'));
    render();
    panel.focus({ preventScroll: true });
    clearInterval(clockTimer);
    clockTimer = setInterval(refreshClocks, 30_000);
  };

  const close = ({ restoreFocus = false } = {}) => {
    if (!isOpen()) return;
    panel.hidden = true;
    panel.replaceChildren();
    clearInterval(clockTimer);
    clockTimer = null;
    bells.forEach(b => b.setAttribute('aria-expanded', 'false'));
    if (restoreFocus) opener?.focus({ preventScroll: true });
  };

  const mute = (cat) => {
    const meta = categoryDef(cat);
    if (!meta) return;
    const previous = getNotifPref(cat);
    setNotifPref(cat, 'off');
    showNotif(`${meta.icon} « ${meta.label} » coupé : tu ne seras plus prévenu.`, 'info', {
      duration: 6000,
      action: { label: '↺ Annuler', onClick: () => setNotifPref(cat, previous) },
    });
  };

  const actions = {
    filter: (btn) => {
      filter = btn.dataset.cat || 'all';
      renderPanel();
      panel.querySelector('.ntf-list')?.scrollTo?.({ top: 0 });
    },
    open: (btn) => {
      const item = getNotificationHistory().find(entry => entry.id === btn.dataset.id);
      close();
      if (item?.page) void openNotificationTarget(item);
    },
    mute: (btn) => mute(btn.dataset.cat),
    pause: () => { toggleNotificationPause(); },
    settings: () => { close({ restoreFocus: true }); openNotificationSettings(); },
    clear: () => {
      const undo = clearNotificationHistory();
      showNotif('Historique effacé.', 'info', { duration: 6000, action: { label: '↺ Annuler', onClick: undo } });
    },
  };

  panel.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-ntf-act]');
    if (!btn || !panel.contains(btn) || btn.disabled) return;
    actions[btn.dataset.ntfAct]?.(btn, event);
  });

  bells.forEach(bell => bell.addEventListener('click', (event) => {
    event.stopPropagation();
    if (isOpen()) close();
    else open(bell);
  }));

  // Clic à l'extérieur : ferme. On lit le chemin de l'événement (figé au clic) et
  // non `target` : un filtre ou « Couper » re-rend le panneau, la cible est alors
  // détachée du DOM. Le toast (#notif) compte comme « dedans » : son « Annuler »
  // (après Couper / Tout effacer) ne doit pas refermer le panneau.
  document.addEventListener('click', (event) => {
    if (!isOpen()) return;
    const path = event.composedPath();
    if (path.some(el => el === panel || el?.id === 'notif' || el?.classList?.contains('ntf-bell'))) return;
    close();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen()) close({ restoreFocus: true });
  });
  document.addEventListener('app:modal-opened', () => close());
  document.addEventListener('app:notifications-changed', render);
  document.addEventListener('app:notif-prefs-changed', () => { renderBells(); renderPanel(); });
  document.addEventListener('app:adventure-changed', () => {
    close();
    renderBells();
  });
  renderBells();
}
