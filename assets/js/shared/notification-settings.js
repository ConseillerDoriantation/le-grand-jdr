// ══════════════════════════════════════════════════════════════════════════════
// NOTIFICATION-SETTINGS : modale « Mes notifications »
//
// Ouverte depuis le panneau 🔔 (réglages, bandeaux). En tête, l'interrupteur
// « Ne pas déranger ». Puis une ligne par catégorie reliée avec un sélecteur
// segmenté Rien · Dans l'app · + Bureau (radios natives : flèches au clavier,
// lecteurs d'écran), les catégories MJ à part. En pied, l'état réel de la
// permission bureau (« Autoriser » quand le navigateur peut encore la demander)
// et « Rétablir les défauts ». Chaque choix s'applique tout de suite, sans toast.
// Réglage propre à l'utilisateur et à l'appareil (cf. notification-prefs.js).
// ══════════════════════════════════════════════════════════════════════════════

import { closeModal, openModal } from './modal.js';
import { _esc } from './html.js';
import { STATE } from '../core/state.js';
import { showNotif } from './notifications.js';
import {
  NOTIF_CHANNELS,
  categoriesForRole,
  ensureOsPermission,
  getNotifPref,
  hasCustomNotifPrefs,
  isNotifPaused,
  osPermissionState,
  resetNotifPrefs,
  setNotifPaused,
  setNotifPref,
} from './notification-prefs.js';

const CHANNELS = {
  off:   { label: 'Rien',       title: 'Aucune alerte et rien dans la cloche' },
  inapp: { label: 'Dans l’app', title: 'Toast à l’écran et entrée dans la cloche 🔔' },
  os:    { label: '+ Bureau',   title: 'Dans l’app, plus une notification système quand l’onglet est en arrière-plan' },
};
// La messagerie a sa propre bulle : elle n'écrit pas dans la cloche.
const CHAT_TITLES = {
  off:   'Ni aperçu ni son (le compteur de la bulle reste à jour)',
  inapp: 'Aperçu à l’écran et son',
};

const MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

const _osBlocked = state => state === 'denied' || state === 'unsupported';

function _row(cat, osState) {
  const cur = getNotifPref(cat.id);
  const labelId = `ntf-set-l-${cat.id}`;
  const options = NOTIF_CHANNELS.map((ch) => {
    const blocked = ch === 'os' && _osBlocked(osState);
    const title = blocked
      ? 'Notifications bureau indisponibles sur ce navigateur'
      : (cat.id === 'chat' && CHAT_TITLES[ch]) || CHANNELS[ch].title;
    return `<label class="ntf-seg-opt${blocked ? ' is-blocked' : ''}" title="${_esc(title)}">
      <input type="radio" name="ntf-set-${_esc(cat.id)}" value="${ch}" data-ntf-cat="${_esc(cat.id)}"${ch === cur ? ' checked' : ''}${blocked ? ' disabled' : ''}>
      <span>${CHANNELS[ch].label}</span>
    </label>`;
  }).join('');
  return `<div class="ntf-set-row${cur === 'off' ? ' is-off' : ''}" data-ntf-row="${_esc(cat.id)}">
    <span class="ntf-set-ico" aria-hidden="true">${cat.icon}</span>
    <span class="ntf-set-txt" id="${labelId}"><b>${_esc(cat.label)}</b><small>${_esc(cat.desc)}</small></span>
    <div class="ntf-seg" role="radiogroup" aria-labelledby="${labelId}">${options}</div>
  </div>`;
}

function _section(title, cats, osState) {
  if (!cats.length) return '';
  return `<section class="ntf-set-sec">
    <h3 class="ntf-set-h">${_esc(title)}</h3>
    <div class="ntf-set-list">${cats.map(cat => _row(cat, osState)).join('')}</div>
  </section>`;
}

function _permHtml(state) {
  if (state === 'granted') {
    return '<p class="ntf-set-perm is-ok"><span aria-hidden="true">✓</span><span><b>Bureau autorisé.</b> Les notifications système s’affichent quand l’onglet est en arrière-plan.</span></p>';
  }
  if (state === 'denied') {
    return '<p class="ntf-set-perm is-warn"><span aria-hidden="true">⚠️</span><span><b>Bureau bloqué par ton navigateur.</b> Pour « + Bureau », autorise les notifications dans les réglages du site (icône à gauche de l’adresse), puis rouvre cette fenêtre.</span></p>';
  }
  if (state === 'unsupported') {
    return '<p class="ntf-set-perm"><span aria-hidden="true">ℹ️</span><span>Ce navigateur ne gère pas les notifications bureau : « Dans l’app » reste disponible.</span></p>';
  }
  return '<p class="ntf-set-perm"><span aria-hidden="true">ℹ️</span><span><b>Bureau pas encore autorisé.</b> Ton navigateur le demandera au premier choix « + Bureau ».</span><button type="button" class="ntf-link" data-ntf-perm>Autoriser</button></p>';
}

function _bodyHtml() {
  const osState = osPermissionState();
  const cats = categoriesForRole(!!STATE.isAdmin, { wiredOnly: true });
  const paused = isNotifPaused();
  return `<div class="ntf-set">
      <label class="ntf-set-pause${paused ? ' is-on' : ''}">
        <span class="ntf-set-pause-ic">${MOON}</span>
        <span class="ntf-set-txt"><b>Ne pas déranger</b><small>Coupe toasts, sons et alertes bureau. La cloche 🔔 continue de tout garder.</small></span>
        <input type="checkbox" role="switch" class="ntf-switch" data-ntf-pause${paused ? ' checked' : ''} aria-label="Ne pas déranger">
      </label>
      ${_section('Événements de l’aventure', cats.filter(c => c.role !== 'mj'), osState)}
      ${_section('Réservé au MJ', cats.filter(c => c.role === 'mj'), osState)}
      ${_permHtml(osState)}
    </div>
    <div class="ntf-set-foot">
      <span class="ntf-set-scope">Réglage propre à cet appareil.</span>
      <button type="button" class="ntf-link" data-ntf-reset${hasCustomNotifPrefs(cats) ? '' : ' hidden'}>Rétablir les défauts</button>
      <button type="button" class="btn btn-gold btn-sm" data-ntf-done>Terminé</button>
    </div>`;
}

/** Bascule « Ne pas déranger » avec un retour visible (panneau 🔔, palette Ctrl K). */
export function toggleNotificationPause() {
  const paused = setNotifPaused(!isNotifPaused());
  showNotif(paused
    ? '🌙 Ne pas déranger activé : plus aucune alerte, la cloche garde tout.'
    : 'Alertes réactivées.', 'info', { duration: 3500 });
  return paused;
}

export function openNotificationSettings() {
  openModal('Mes notifications', _bodyHtml(), { icon: '🔔', subtitle: 'Ce que tu reçois, et comment', accent: '#69a8ff' });
  const body = document.getElementById('modal-body');
  if (!body?.querySelector('.ntf-set')) return;
  const cats = categoriesForRole(!!STATE.isAdmin, { wiredOnly: true });

  const syncRow = (id) => {
    const value = getNotifPref(id);
    const row = body.querySelector(`[data-ntf-row="${CSS.escape(id)}"]`);
    row?.classList.toggle('is-off', value === 'off');
    const input = row?.querySelector(`input[value="${value}"]`);
    if (input) input.checked = true;
    const reset = body.querySelector('[data-ntf-reset]');
    if (reset) reset.hidden = !hasCustomNotifPrefs(cats);
  };

  // La permission bureau change l'état des segments « + Bureau » : on reconstruit
  // le contenu sur place (même modale) puis on rend le focus à la ligne touchée.
  const rebuild = (focusId) => {
    if (!body.querySelector('.ntf-set')) return; // modale fermée entre-temps
    body.innerHTML = _bodyHtml();
    bind();
    const target = focusId
      ? body.querySelector(`input[name="ntf-set-${CSS.escape(focusId)}"]:checked`)
      : body.querySelector('[data-ntf-done]');
    target?.focus({ preventScroll: true });
  };

  const onChange = async (event) => {
    const input = event.target;
    if (input.matches('[data-ntf-pause]')) {
      setNotifPaused(input.checked);
      input.closest('.ntf-set-pause')?.classList.toggle('is-on', input.checked);
      return;
    }
    const id = input.dataset.ntfCat;
    if (!id || !input.checked) return;
    if (input.value === 'os' && osPermissionState() !== 'granted') {
      const granted = await ensureOsPermission();
      setNotifPref(id, granted ? 'os' : 'inapp');
      rebuild(id);
      if (!granted) showNotif('Notifications bureau non autorisées : réglé sur « Dans l’app ».', 'warning');
      return;
    }
    setNotifPref(id, input.value);
    syncRow(id);
  };

  function bind() {
    body.querySelector('.ntf-set')?.addEventListener('change', (event) => { void onChange(event); });
    body.querySelector('[data-ntf-perm]')?.addEventListener('click', async () => {
      await ensureOsPermission();
      rebuild();
    });
    body.querySelector('[data-ntf-reset]')?.addEventListener('click', () => {
      resetNotifPrefs();
      cats.forEach(cat => syncRow(cat.id));
      body.querySelector('[data-ntf-done]')?.focus();
    });
    body.querySelector('[data-ntf-done]')?.addEventListener('click', () => closeModal());
  }
  bind();
}
