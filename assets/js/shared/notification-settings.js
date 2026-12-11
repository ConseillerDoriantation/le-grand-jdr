// ══════════════════════════════════════════════════════════════════════════════
// NOTIFICATION-SETTINGS — Modale « Mes notifications »
//
// Ouverte depuis le ⚙️ du panneau 🔔 (global-qol). Chaque catégorie reliée reçoit
// un sélecteur Rien · Dans l'app · App + bureau ; les catégories pas encore
// reliées sont montrées grisées (« Bientôt ») pour donner à voir le plan complet.
// Réglage propre à l'utilisateur et à l'appareil (cf. notification-prefs.js).
// ══════════════════════════════════════════════════════════════════════════════

import { openModal } from './modal.js';
import { _esc } from './html.js';
import { STATE } from '../core/state.js';
import { showNotif } from './notifications.js';
import {
  NOTIF_CHANNELS,
  categoriesForRole,
  getNotifPref,
  setNotifPref,
  osPermissionState,
  ensureOsPermission,
} from './notification-prefs.js';

const CHANNEL_LABELS = { off: 'Rien', inapp: 'Dans l’app', os: 'App + bureau' };

function _row(cat) {
  if (!cat.wired) {
    return `<div class="ntf-prefs-row is-soon">
      <span class="ntf-prefs-ico" aria-hidden="true">${cat.icon}</span>
      <span class="ntf-prefs-txt"><b>${_esc(cat.label)}</b><small>${_esc(cat.desc)}</small></span>
      <span class="ntf-prefs-soon">Bientôt</span>
    </div>`;
  }
  const cur = getNotifPref(cat.id);
  const options = NOTIF_CHANNELS
    .map(ch => `<option value="${ch}"${ch === cur ? ' selected' : ''}>${CHANNEL_LABELS[ch]}</option>`)
    .join('');
  return `<div class="ntf-prefs-row">
    <span class="ntf-prefs-ico" aria-hidden="true">${cat.icon}</span>
    <span class="ntf-prefs-txt"><b>${_esc(cat.label)}</b><small>${_esc(cat.desc)}</small></span>
    <select class="ntf-prefs-sel" data-ntf-cat="${_esc(cat.id)}" aria-label="Notifications : ${_esc(cat.label)}">${options}</select>
  </div>`;
}

function _permNote(state) {
  if (state === 'denied') return '<p class="ntf-prefs-note is-warn">⚠️ Les notifications bureau sont bloquées par ton navigateur. Autorise-les dans les réglages du site pour pouvoir choisir « App + bureau ».</p>';
  if (state === 'unsupported') return '<p class="ntf-prefs-note">Ton navigateur ne gère pas les notifications bureau — seul « Dans l’app » est disponible.</p>';
  return '<p class="ntf-prefs-note">« App + bureau » affiche une notification système quand l’onglet est en arrière-plan.</p>';
}

export function openNotificationSettings() {
  const cats = categoriesForRole(!!STATE.isAdmin);
  openModal('Mes notifications', `
    <div class="ntf-prefs">
      <p class="ntf-prefs-intro">Choisis, pour chaque type d’événement, comment tu veux être prévenu. Réglage propre à toi et à cet appareil.</p>
      <div class="ntf-prefs-list">${cats.map(_row).join('')}</div>
      ${_permNote(osPermissionState())}
    </div>`, { icon: '🔔', subtitle: 'Personnalise tes alertes', accent: '#69a8ff' });

  document.getElementById('modal-body')?.querySelectorAll('.ntf-prefs-sel').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const id = sel.dataset.ntfCat;
      const value = sel.value;
      if (value === 'os' && !(await ensureOsPermission())) {
        sel.value = 'inapp';
        setNotifPref(id, 'inapp');
        showNotif('Notifications bureau non autorisées — réglé sur « Dans l’app ».', 'warning');
        return;
      }
      setNotifPref(id, value);
      showNotif('Préférence enregistrée.', 'success', { duration: 1500 });
    });
  });
}
