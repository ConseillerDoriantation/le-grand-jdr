// ══════════════════════════════════════════════════════════════════════════════
// ADMIN-UI.JS — Chargement à la demande des modales et toasts d'un écran d'admin
// ──────────────────────────────────────────────────────────────────────────────
// Les modules de règles (character-rules, equipment-slots, armor-set-settings)
// restent purs à l'import (testés sous Node, sans DOM) : ils ne chargent modal.js
// et notifications.js qu'à l'ouverture de leur écran MJ.
//
//   ({ openModal, closeModalDirect, setModalCloseGuard, clearModalCloseGuard, showNotif }
//     = await loadAdminUi());
// ══════════════════════════════════════════════════════════════════════════════

import { _esc } from './html.js';
import { ensureStylesheet } from './stylesheet.js';

let _promise = null;

export function adminSymbol(id) {
  return `<svg class="mj-symbol" aria-hidden="true" viewBox="0 0 24 24"><use href="./assets/img/icons.svg#icon-${_esc(id)}"/></svg>`;
}

// Même fenêtre depuis la console, la boutique ou la table. Les commandes et
// l'attribut de fermeture viennent des gabarits de chaque éditeur : ses gardes
// et son brouillon restent les seuls responsables des modifications en attente.
export function adminHeading(icon, title, subtitle, close = 'data-action="close-modal"', tools = '') {
  if (typeof document !== 'undefined') ensureStylesheet('admin-dialogs.css');
  return `<header class="mj-head">
    ${adminSymbol(icon)}
    <div class="mj-heading"><h2>${_esc(title)}</h2><p>${_esc(subtitle)}</p></div>
    ${tools ? `<div class="mj-tools">${tools}</div>` : ''}
    <button type="button" class="mj-close" ${close} aria-label="Fermer" title="Fermer (Échap)">${adminSymbol('x')}</button>
  </header>`;
}

// Le même volet sert de liste permanente sur ordinateur et de sélecteur
// dépliable sur mobile : on conserve le tri, la recherche et les créations.
export function mountAdminList(id, label, choice) {
  const list = document.getElementById(id);
  if (!list) return;
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'mj-switch';
  toggle.setAttribute('aria-controls', id);
  toggle.setAttribute('aria-expanded', 'false');
  toggle.innerHTML = `<span>${_esc(label)}</span>${adminSymbol('chevron')}`;
  list.before(toggle);
  const expanded = () => toggle.getAttribute('aria-expanded') === 'true';
  toggle.addEventListener('click', () => {
    toggle.setAttribute('aria-expanded', String(!expanded()));
    if (expanded()) list.querySelector('.on, .is-selected')?.scrollIntoView({ block: 'nearest' });
  });
  list.addEventListener('click', event => {
    if (!expanded() || !event.target.closest(choice)) return;
    toggle.setAttribute('aria-expanded', 'false');
    // L'éditeur peut choisir son propre focus (ex. nom d'un nouvel état).
    if (list.contains(document.activeElement)) toggle.focus({ preventScroll: true });
    const pane = list.nextElementSibling;
    if (pane) pane.scrollTop = 0;
  });
}

export function loadAdminUi() {
  _promise ||= Promise.all([import('./modal.js'), import('./notifications.js')])
    .then(([modal, notifications]) => ({
      openModal: modal.openModal,
      closeModalDirect: modal.closeModalDirect,
      setModalCloseGuard: modal.setModalCloseGuard,
      clearModalCloseGuard: modal.clearModalCloseGuard,
      showNotif: notifications.showNotif,
    }));
  return _promise;
}
