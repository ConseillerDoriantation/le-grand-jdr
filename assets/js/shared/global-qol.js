import { initPagePreferences } from './page-preferences.js';
import {
  allowAutomaticModalCloseOnce,
  cancelAutomaticModalCloseOnce,
  clearAutomaticModalCloseGuard,
  closeModalDirect,
  confirmModal,
  openModal,
  setAutomaticModalCloseGuard,
} from './modal.js';
import {
  clearNotificationHistory,
  fireOsNotification,
  getNotificationHistory,
  getUnreadNotificationCount,
  markNotificationsRead,
  notifyEvent,
  recordNotification,
  showNotif,
  triggerLatestNotificationAction,
} from './notifications.js';
import { resolveChannel } from './notification-prefs.js';
import { openNotificationSettings } from './notification-settings.js';
import { spellValidationState } from './spell-deck.js';
import { STATE } from '../core/state.js';
import { lsJson } from './local-storage.js';
import { getDocDataSilent, subscribeCollection, subscribeDoc, subscribeRecentCollection } from '../data/firestore.js';
import { confirmedAgendaSessions, isAgendaSessionUpcoming, agendaSessionTime } from './agenda-sessions.js';
import { subscribeRecentWhere } from '../data/firestore-queries.js';
import { captureViewContext, restoreViewContext } from './view-context.js';
import { formatClock } from './format.js';

let _initialized = false;
let _onlineTimer = null;

const PAGE_TITLES = {
  dashboard: 'Tableau de bord',
  vtt: 'Jouer',
  characters: 'Personnage',
  shop: 'Boutique',
  npcs: 'PNJ',
  story: 'Trame',
  histoire: 'Histoire',
  bastion: 'Bastion',
  world: 'Monde',
  achievements: 'Hauts-faits',
  collection: 'Collection',
  players: 'Joueurs',
  recettes: 'Recettes',
  bestiaire: 'Bestiaire',
  map: 'Carte',
  quests: 'Quêtes',
  agenda: 'Agenda',
  artisan: 'Amélioration',
  account: 'Compte',
  aventures: 'Aventures',
  admin: 'Administration',
};

function _initDocumentTitles() {
  document.title = 'Grimorium';
}

function _mountPageAnnouncer() {
  const announcer = document.createElement('div');
  announcer.className = 'global-page-announcer';
  announcer.setAttribute('role', 'status');
  announcer.setAttribute('aria-live', 'polite');
  announcer.setAttribute('aria-atomic', 'true');
  document.body.appendChild(announcer);

  document.addEventListener('app:page-rendered', (event) => {
    const page = event.detail?.page || STATE.currentPage;
    const label = PAGE_TITLES[page] || 'Page';
    announcer.textContent = `${label} affichée`;
    if (!event.detail?.changed) return;
    requestAnimationFrame(() => {
      const content = document.getElementById('main-content');
      const heading = content?.querySelector('h1, [role="heading"][aria-level="1"]');
      if (!heading) return;
      if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
      heading.focus({ preventScroll: true });
    });
  });
}

function _mountNetworkStatus() {
  const status = document.createElement('div');
  status.id = 'global-network-status';
  status.className = 'global-network-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  document.body.appendChild(status);

  const render = (online, announce = true) => {
    clearTimeout(_onlineTimer);
    status.className = `global-network-status ${online ? 'is-online' : 'is-offline'} is-visible`;
    status.innerHTML = online
      ? '<span class="global-network-dot"></span><strong>Connexion rétablie</strong><span>Les sauvegardes peuvent reprendre.</span>'
      : '<span class="global-network-dot"></span><strong>Hors connexion</strong><span>Les modifications seront synchronisées au retour du réseau.</span>';
    if (!announce) status.setAttribute('aria-live', 'off');
    else status.setAttribute('aria-live', 'polite');
    if (online) _onlineTimer = setTimeout(() => status.classList.remove('is-visible'), 2600);
  };

  window.addEventListener('offline', () => render(false));
  window.addEventListener('online', () => render(true));
  if (!navigator.onLine) render(false, false);
}

function _mountSyncStatus() {
  const status = document.createElement('div');
  status.id = 'global-sync-status';
  status.className = 'global-sync-status';
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.setAttribute('aria-atomic', 'true');
  document.body.appendChild(status);

  const pending = new Map();
  let showTimer = null;
  let hideTimer = null;

  const hideLater = (delay = 1700) => {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => status.classList.remove('is-visible'), delay);
  };
  const renderPending = () => {
    clearTimeout(hideTimer);
    const count = pending.size;
    if (!count) return;
    const offline = !navigator.onLine;
    status.className = `global-sync-status ${offline ? 'is-waiting' : 'is-saving'} is-visible`;
    status.innerHTML = `<span class="global-sync-dot" aria-hidden="true"></span><strong>${offline ? 'En attente de connexion' : 'Enregistrement…'}</strong>${count > 1 ? `<span>${count} modifications</span>` : ''}`;
  };
  const schedulePending = () => {
    clearTimeout(showTimer);
    showTimer = setTimeout(renderPending, 180);
  };
  const renderSettled = (state) => {
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    if (pending.size) {
      renderPending();
      return;
    }
    if (state === 'failed') {
      status.className = 'global-sync-status is-error is-visible';
      status.innerHTML = '<span class="global-sync-dot" aria-hidden="true"></span><strong>Échec de synchronisation</strong><span>L’action n’a pas été enregistrée.</span>';
      hideLater(7000);
      return;
    }
    status.className = 'global-sync-status is-saved is-visible';
    status.innerHTML = '<span class="global-sync-dot" aria-hidden="true"></span><strong>Synchronisé</strong>';
    hideLater();
  };

  document.addEventListener('app:data-write-state', (event) => {
    const { id, state } = event.detail || {};
    if (!id || !state) return;
    if (state === 'started') {
      pending.set(id, event.detail);
      schedulePending();
      return;
    }
    pending.delete(id);
    renderSettled(state);
  });
  window.addEventListener('offline', () => { if (pending.size) renderPending(); });
  window.addEventListener('online', () => { if (pending.size) renderPending(); });
  window.addEventListener('beforeunload', (event) => {
    if (!pending.size) return;
    event.preventDefault();
    event.returnValue = '';
  });
  document.addEventListener('app:session-releasing', () => {
    pending.clear();
    clearTimeout(showTimer);
    clearTimeout(hideTimer);
    status.classList.remove('is-visible');
  });
}

function _mountUpdateStatus() {
  const banner = document.createElement('aside');
  banner.id = 'global-update-status';
  banner.className = 'global-update-status';
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');
  banner.innerHTML = `
    <span class="global-update-icon" aria-hidden="true">↻</span>
    <div><strong>Nouvelle version disponible</strong><span>Rechargez quand vous êtes prêt.</span></div>
    <button type="button" data-update-reload>Recharger</button>
    <button type="button" class="global-update-dismiss" data-update-dismiss aria-label="Plus tard">×</button>`;
  document.body.appendChild(banner);

  let available = false;
  document.addEventListener('app:update-available', () => {
    if (available) return;
    available = true;
    banner.classList.add('is-visible');
  });
  banner.querySelector('[data-update-reload]')?.addEventListener('click', () => window.location.reload());
  banner.querySelector('[data-update-dismiss]')?.addEventListener('click', () => banner.classList.remove('is-visible'));
}

// Plusieurs pages historiques reconstruisent encore une zone avec innerHTML à
// chaque frappe. La donnée reste bonne mais le champ remplacé perd le focus et
// le curseur repart au début. On restaure uniquement le contexte d'une saisie
// utilisateur effectivement retirée du DOM, sans intervenir sur un rerender
// normal ni sur les valeurs contrôlées par la feature.
function _initRerenderContinuity() {
  let sequence = 0;
  document.addEventListener('input', (event) => {
    const field = event.target;
    if (!event.isTrusted || !field?.matches?.('input:not([type="file"]), textarea, [contenteditable="true"]')) return;
    const modal = field.closest('#modal-body');
    const scope = modal || field.closest('#main-content');
    if (!scope) return;
    const page = STATE.currentPage;
    const context = captureViewContext(scope, {
      includeWindow: !modal,
      includeFocus: true,
    });
    const run = ++sequence;

    const restoreIfReplaced = () => {
      if (run !== sequence || field.isConnected || STATE.currentPage !== page) return;
      const currentScope = modal
        ? document.getElementById('modal-body')
        : document.getElementById('main-content');
      if (!currentScope || (modal && !document.getElementById('modal-overlay')?.classList.contains('show'))) return;
      const active = document.activeElement;
      if (active && active !== document.body && active !== document.documentElement && active !== currentScope) return;
      sequence++;
      restoreViewContext(currentScope, context, {
        includeWindow: !modal,
        includeFocus: true,
      });
    };

    queueMicrotask(restoreIfReplaced);
    requestAnimationFrame(restoreIfReplaced);
    setTimeout(restoreIfReplaced, 80);
    setTimeout(restoreIfReplaced, 240);
  }, true);
}

function _mountBackToTop() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'global-back-top';
  button.setAttribute('aria-label', 'Revenir en haut de la page');
  button.title = 'Revenir en haut';
  button.innerHTML = '<span aria-hidden="true">↑</span>';
  document.body.appendChild(button);

  let mainContent = null;
  const update = () => {
    const windowY = window.scrollY || document.documentElement.scrollTop || 0;
    const y = Math.max(windowY, mainContent?.scrollTop || 0);
    const modalOpen = document.getElementById('modal-overlay')?.classList.contains('show');
    button.classList.toggle('is-visible', y > 700 && !modalOpen);
  };
  let scheduled = false;
  const scheduleUpdate = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => { scheduled = false; update(); });
  };
  const bindMainContent = () => {
    const next = document.getElementById('main-content');
    if (next === mainContent) return;
    mainContent?.removeEventListener('scroll', scheduleUpdate);
    mainContent = next;
    mainContent?.addEventListener('scroll', scheduleUpdate, { passive: true });
  };
  window.addEventListener('scroll', scheduleUpdate, { passive: true });
  document.addEventListener('app:page-rendered', () => {
    bindMainContent();
    scheduleUpdate();
  });
  document.addEventListener('click', scheduleUpdate);
  button.addEventListener('click', () => {
    window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
    mainContent?.scrollTo?.({ top: 0, left: 0, behavior: 'smooth' });
  });
  bindMainContent();
  update();
}

function _notificationTime(timestamp) {
  const date = new Date(Number(timestamp) || Date.now());
  const today = new Date();
  if (date.toDateString() === today.toDateString()) {
    return formatClock(date);
  }
  return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
}

function _mountNotificationHistory() {
  const profile = document.getElementById('sidebar-profile');
  if (!profile || document.getElementById('global-notification-toggle')) return;

  const button = document.createElement('button');
  button.id = 'global-notification-toggle';
  button.type = 'button';
  button.className = 'btn-theme sidebar-theme-btn global-notification-toggle';
  button.title = 'Notifications récentes';
  button.setAttribute('aria-label', 'Afficher les notifications récentes');
  button.setAttribute('aria-expanded', 'false');
  button.innerHTML = '<span aria-hidden="true">🔔</span><span class="global-notification-count" hidden></span>';
  const logout = profile.querySelector('.sidebar-profile-logout');
  profile.insertBefore(button, logout);

  const panel = document.createElement('aside');
  panel.id = 'global-notification-panel';
  panel.className = 'global-notification-panel';
  panel.setAttribute('aria-label', 'Notifications récentes');
  document.body.appendChild(panel);

  const render = () => {
    const history = getNotificationHistory();
    const unread = getUnreadNotificationCount();
    const count = button.querySelector('.global-notification-count');
    if (count) {
      count.textContent = String(Math.min(unread, 99));
      count.hidden = unread === 0;
    }
    button.title = unread ? `Notifications récentes — ${unread} non lue${unread > 1 ? 's' : ''}` : 'Notifications récentes';
    panel.replaceChildren();

    const header = document.createElement('header');
    header.className = 'global-notification-head';
    const title = document.createElement('div');
    title.innerHTML = '<strong>Notifications</strong><small>Activité récente de cette aventure</small>';
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'global-notification-clear';
    clear.textContent = 'Tout effacer';
    clear.hidden = history.length === 0;
    clear.addEventListener('click', clearNotificationHistory);
    const settings = document.createElement('button');
    settings.type = 'button';
    settings.className = 'global-notification-settings';
    settings.title = 'Préférences de notifications';
    settings.setAttribute('aria-label', 'Préférences de notifications');
    settings.innerHTML = '<span aria-hidden="true">⚙️</span>';
    settings.addEventListener('click', (event) => { event.stopPropagation(); close(); openNotificationSettings(); });
    header.append(title, settings, clear);
    panel.appendChild(header);

    const list = document.createElement('div');
    list.className = 'global-notification-list';
    if (!history.length) {
      const empty = document.createElement('div');
      empty.className = 'global-notification-empty';
      empty.innerHTML = '<span aria-hidden="true">✓</span><strong>Rien à signaler</strong><small>Les prochains retours utiles apparaîtront ici.</small>';
      list.appendChild(empty);
    } else {
      for (const item of history) {
        const row = document.createElement('article');
        row.className = `global-notification-item is-${item.type || 'info'}`;
        const marker = document.createElement('span');
        marker.className = 'global-notification-marker';
        marker.textContent = item.type === 'error' ? '!' : item.type === 'warning' ? '⚠' : item.type === 'success' ? '✓' : 'i';
        const content = document.createElement('div');
        const message = document.createElement('p');
        message.textContent = item.message;
        const time = document.createElement('time');
        time.dateTime = new Date(item.at).toISOString();
        time.textContent = _notificationTime(item.at);
        content.append(message, time);
        row.append(marker, content);
        if (item.page) {
          row.classList.add('is-actionable');
          row.tabIndex = 0;
          row.setAttribute('role', 'button');
          row.title = 'Ouvrir';
          const open = () => import('../core/navigation.js').then(({ navigate }) => navigate(item.page, { sub: item.sub || null }));
          row.addEventListener('click', () => { close(); void open(); });
          row.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); close(); void open(); }
          });
        }
        list.appendChild(row);
      }
    }
    panel.appendChild(list);
  };

  const close = () => {
    panel.classList.remove('is-open');
    button.setAttribute('aria-expanded', 'false');
  };
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    const open = panel.classList.toggle('is-open');
    button.setAttribute('aria-expanded', String(open));
    if (open) {
      render();
      markNotificationsRead();
    }
  });
  panel.addEventListener('click', event => event.stopPropagation());
  document.addEventListener('click', close);
  document.addEventListener('keydown', event => { if (event.key === 'Escape') close(); });
  document.addEventListener('app:notifications-changed', render);
  document.addEventListener('app:adventure-changed', () => {
    close();
    render();
  });
  render();
}

let _wallNotificationUnsubs = [];

function _mountBastionWallNotifications() {
  const stop = () => {
    _wallNotificationUnsubs.forEach(unsub => unsub?.());
    _wallNotificationUnsubs = [];
  };
  const start = () => {
    stop();
    const uid = STATE.user?.uid;
    const adventureId = STATE.adventure?.id;
    if (!uid || !adventureId) return;
    let events = null;
    let readReady = false;
    let seenAt = 0;
    const deliveredKey = `bastion-wall-notifications:${adventureId}:${uid}`;
    const process = () => {
      if (!readReady || !events) return;
      const delivered = new Set(lsJson.get(deliveredKey, []) || []);
      const unseen = events
        .filter(event => event.targetUid === uid && event.actorUid !== uid && Number(event.ts) > seenAt && !delivered.has(event.id))
        .sort((a, b) => Number(a.ts) - Number(b.ts));
      unseen.forEach(event => delivered.add(event.id));
      const pending = unseen.slice(-10);
      // Canal choisi par l'utilisateur pour le Mur du Bastion (prefs par appareil).
      const channel = resolveChannel('bastion');
      if (channel.inApp) {
        pending.forEach(event => {
          const label = {
            mention: 'vous mentionne',
            sale: 'a acheté votre offre au Marché',
            bid: 'a enchéri sur votre vente',
            outbid: 'a surenchéri sur votre offre',
            won: 'vous adjuge son enchère',
            'auction-failed': '· enchère annulée',
            'auction-unsold': '· enchère terminée',
          }[event.kind] || 'a répondu sur le mur';
          const message = `${event.actorName || 'Un personnage'} ${label}${event.text ? ` : ${event.text}` : ''}`;
          recordNotification(message, 'info', { id: `wall:${event.id}`, at: event.ts, page: 'bastion', sub: `post:${event.postId}` });
        });
      }
      if (pending.length && (channel.inApp || channel.os)) {
        const summary = pending.length === 1 && pending[0].kind === 'sale'
          ? `🪙 Vente conclue : ${pending[0].actorName || 'Un personnage'} a acheté ${pending[0].text || 'votre offre'}.`
          : pending.length === 1 && pending[0].kind === 'outbid'
            ? `⚖ ${pending[0].actorName || 'Quelqu’un'} a surenchéri : ${pending[0].text || 'votre offre est battue'}.`
            : pending.length === 1 && pending[0].kind === 'won'
              ? `⚖ Enchère remportée : ${pending[0].text || ''}`
          : pending.length === 1 ? 'Nouveau message pour vous sur le mur du Bastion.' : `${pending.length} nouveaux messages pour vous sur le mur du Bastion.`;
        if (channel.inApp) showNotif(summary, 'info', { history: false, duration: 5000 });
        if (channel.os) fireOsNotification({ title: '🏰 Mur du Bastion', body: summary });
      }
      lsJson.set(deliveredKey, [...delivered].slice(-120));
    };
    void getDocDataSilent('bastionWallReads', uid).then(read => {
      seenAt = Number(read?.seenAt) || 0;
      readReady = true;
      process();
    }).catch(() => { readReady = true; process(); });
    const onEvents = docs => {
      events = docs || [];
      process();
    };
    // Quota : seulement MES événements (index composite targetUid + ts), au lieu
    // des 100 derniers de tout le monde relus à chaque ouverture. Les 10 plus
    // récents non vus restent ceux notifiés. Sans l'index → requête historique.
    _wallNotificationUnsubs.push(subscribeRecentWhere('bastionWallNotifications',
      { field: 'targetUid', value: uid },
      { orderField: 'ts', max: 30 },
      onEvents,
      { onUnavailable: () => {
        _wallNotificationUnsubs.push(subscribeRecentCollection('bastionWallNotifications', onEvents,
          { field: 'ts', max: 100, silent: true }));
      } },
    ));
  };
  document.addEventListener('app:adventure-changed', () => setTimeout(start, 0));
  start();
}

// MJ : prévenir quand de NOUVEAUX sorts arrivent dans la file de validation.
// 0 lecture (characters est session-live) ; on s'abonne directement (hors
// realtime.js, dont unwatchAll() couperait l'abonnement à chaque navigation).
// Le 1er instantané sert de référence silencieuse (pas de spam au chargement).
let _spellReviewUnsub = null;

function _pendingSpellKeys(characters) {
  const keys = new Set();
  (characters || []).forEach(c => (c?.deck_sorts || []).forEach((s, idx) => {
    if (spellValidationState(s) === 'pending') keys.add(`${c.id}:${s?.id || `#${idx}`}`);
  }));
  return keys;
}

function _mountSpellReviewNotifications() {
  const stop = () => { _spellReviewUnsub?.(); _spellReviewUnsub = null; };
  const start = () => {
    stop();
    if (!STATE.isAdmin || !STATE.user?.uid || !STATE.adventure?.id) return; // file = MJ uniquement
    let known = null; // null = pas encore d'instantané de référence
    _spellReviewUnsub = subscribeCollection('characters', (characters) => {
      const pending = _pendingSpellKeys(characters);
      if (known === null) { known = pending; return; }
      const fresh = [...pending].filter(key => !known.has(key));
      known = pending;
      if (!fresh.length) return;
      notifyEvent('spellReview', {
        message: fresh.length === 1 ? '✨ Un sort est à valider.' : `✨ ${fresh.length} sorts sont à valider.`,
        type: 'info',
        osTitle: '✨ Sorts à valider',
        osTag: 'grandjdr-spellreview',
        duration: 5000,
      });
    });
  };
  document.addEventListener('app:adventure-changed', () => setTimeout(start, 0));
  start();
}

// Séances : prévenir quand une séance confirmée À VENIR est programmée/déplacée.
// Source agenda_session/next = session-live (0 lecture). Pertinence sans modèle
// de groupe : on prévient si participantUids me cite, ou s'il est vide/absent
// (séance ouverte). 1er instantané = référence silencieuse.
let _sessionNotifUnsub = null;

function _todayIso() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function _sessionLabel(s) {
  const parts = String(s?.date || '').split('-').map(Number);
  const dateTxt = parts.length === 3 && parts.every(Boolean)
    ? new Date(parts[0], parts[1] - 1, parts[2]).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
    : (s?.date || '');
  const slot = { m: 'matin', a: 'après-midi', s: 'soir' }[s?.slot] || '';
  const time = agendaSessionTime(s);
  return `${dateTxt}${slot ? ` (${slot}${time ? ` ${time}` : ''})` : ''}`;
}

function _mountSessionNotifications() {
  const stop = () => { _sessionNotifUnsub?.(); _sessionNotifUnsub = null; };
  const start = () => {
    stop();
    const uid = STATE.user?.uid;
    if (!uid || !STATE.adventure?.id) return;
    let known = null; // null = pas encore d'instantané de référence
    _sessionNotifUnsub = subscribeDoc('agenda_session', 'next', (doc) => {
      const today = _todayIso();
      const mine = confirmedAgendaSessions(doc).filter(s =>
        isAgendaSessionUpcoming(s, today)
        && (!Array.isArray(s.participantUids) || !s.participantUids.length || s.participantUids.includes(uid)));
      const current = new Map(mine.map(s => [`${s.questId}|${s.date}|${s.slot}`, s]));
      if (known === null) { known = new Set(current.keys()); return; }
      const fresh = [...current.keys()].filter(key => !known.has(key));
      known = new Set(current.keys());
      if (!fresh.length) return;
      notifyEvent('session', {
        message: fresh.length === 1
          ? `🗓️ Séance programmée : ${_sessionLabel(current.get(fresh[0]))}.`
          : `🗓️ ${fresh.length} séances programmées.`,
        type: 'info',
        page: 'agenda',
        osTitle: '🗓️ Séance programmée',
        osTag: 'grandjdr-session',
        duration: 6000,
      });
    });
  };
  document.addEventListener('app:adventure-changed', () => setTimeout(start, 0));
  start();
}

// Quêtes : prévenir quand une quête qui me concerne passe à « terminée ».
// Source quests = session-live (0 lecture une fois amorcée). Pertinence :
// participants me cite, ou liste vide/absente. 1er instantané = référence.
let _questNotifUnsub = null;

function _mountQuestNotifications() {
  const stop = () => { _questNotifUnsub?.(); _questNotifUnsub = null; };
  const start = () => {
    stop();
    const uid = STATE.user?.uid;
    if (!uid || !STATE.adventure?.id) return;
    let known = null; // null = pas encore d'instantané de référence ; sinon Map id→statut
    _questNotifUnsub = subscribeCollection('quests', (quests) => {
      const mine = new Map();
      (quests || []).forEach(q => {
        if (!q?.id) return;
        const parts = q.participants;
        if (Array.isArray(parts) && parts.length && !parts.includes(uid)) return; // pas pour moi
        mine.set(q.id, { statut: q.statut || 'active', nom: q.nom || q.titre || 'Une quête' });
      });
      if (known === null) { known = new Map([...mine].map(([id, q]) => [id, q.statut])); return; }
      const done = [...mine].filter(([id, q]) => q.statut === 'terminee' && known.get(id) !== 'terminee');
      known = new Map([...mine].map(([id, q]) => [id, q.statut]));
      if (!done.length) return;
      notifyEvent('quest', {
        message: done.length === 1
          ? `🧭 Quête terminée : ${done[0][1].nom}.`
          : `🧭 ${done.length} quêtes terminées.`,
        type: 'success',
        osTitle: '🧭 Quête terminée',
        osTag: 'grandjdr-quest',
        duration: 6000,
      });
    });
  };
  document.addEventListener('app:adventure-changed', () => setTimeout(start, 0));
  start();
}

// Or reçu : prévenir un joueur quand l'or d'UN DE SES persos augmente sans vente.
// Source characters = session-live (0 lecture). calcOr importé à la demande pour
// ne pas alourdir le démarrage. Heuristique anti-bruit : hausse d'or ignorée si
// l'inventaire a diminué en même temps (= vente). 1er instantané = référence.
let _lootNotifUnsub = null;
let _calcOrFn = null;

function _charGold(c) {
  try { return Number(_calcOrFn?.(c)) || 0; } catch { return 0; }
}

function _mountLootNotifications() {
  const stop = () => { _lootNotifUnsub?.(); _lootNotifUnsub = null; };
  const start = async () => {
    stop();
    const uid = STATE.user?.uid;
    if (!uid || !STATE.adventure?.id) return;
    if (!_calcOrFn) {
      try { ({ calcOr: _calcOrFn } = await import('./char-stats.js')); } catch { return; }
    }
    const aliases = new Set([uid, ...(Array.isArray(STATE.profile?.uidAliases) ? STATE.profile.uidAliases : [])]);
    let base = null; // null = pas encore de référence ; sinon Map charId → {gold, inv}
    _lootNotifUnsub = subscribeCollection('characters', (chars) => {
      const snap = new Map();
      (chars || []).forEach(c => {
        if (!c?.id || !aliases.has(c.ownerUid)) return;
        snap.set(c.id, { gold: _charGold(c), inv: Array.isArray(c.inventaire) ? c.inventaire.length : 0, nom: c.nom || c.name || 'Ton personnage' });
      });
      if (base === null) { base = snap; return; }
      const gains = [];
      snap.forEach((cur, id) => {
        const prev = base.get(id);
        if (!prev) return; // perso nouvellement visible → sert de référence, pas de notif
        const delta = cur.gold - prev.gold;
        if (delta > 0 && cur.inv >= prev.inv) gains.push({ nom: cur.nom, or: delta }); // hausse hors vente
      });
      base = snap;
      if (!gains.length) return;
      const total = gains.reduce((sum, g) => sum + g.or, 0);
      notifyEvent('loot', {
        message: gains.length === 1 ? `💰 ${gains[0].nom} a reçu ${gains[0].or} or.` : `💰 ${total} or reçus.`,
        type: 'success',
        osTitle: '💰 Or reçu',
        osTag: 'grandjdr-loot',
        duration: 5000,
      });
    });
  };
  document.addEventListener('app:adventure-changed', () => { void start(); });
  void start();
}

// Hauts-faits : prévenir quand un nouveau haut-fait est dévoilé. Le secret est
// STRUCTUREL (les joueurs ne lisent que la collection publique `achievements` ;
// `achievements_secret` est MJ-only et jamais abonnée ici) → aucun risque de
// fuite. Source `achievements` = lazy session-live (0 lecture une fois amorcée).
// 1er instantané = référence silencieuse ; un id nouveau = dévoilement.
let _achNotifUnsub = null;

function _mountAchievementNotifications() {
  const stop = () => { _achNotifUnsub?.(); _achNotifUnsub = null; };
  const start = () => {
    stop();
    if (!STATE.user?.uid || !STATE.adventure?.id) return;
    let known = null; // null = pas encore de référence ; sinon Set d'ids connus
    _achNotifUnsub = subscribeCollection('achievements', (items) => {
      const now = new Map();
      (items || []).forEach(a => { if (a?.id) now.set(a.id, a.nom || a.titre || 'Nouveau haut-fait'); });
      if (known === null) { known = new Set(now.keys()); return; }
      const fresh = [...now].filter(([id]) => !known.has(id));
      known = new Set(now.keys());
      if (!fresh.length) return;
      notifyEvent('achievement', {
        message: fresh.length === 1
          ? `🏆 Nouveau haut-fait : ${fresh[0][1]}.`
          : `🏆 ${fresh.length} nouveaux hauts-faits dévoilés.`,
        type: 'success',
        osTitle: '🏆 Haut-fait',
        osTag: 'grandjdr-achievement',
        duration: 6000,
      });
    });
  };
  document.addEventListener('app:adventure-changed', () => setTimeout(start, 0));
  start();
}

// Dispos (MJ uniquement) : prévenir quand un joueur met à jour ses dispos.
// `availabilities` n'est PAS session-live → ce watcher ajoute UN listener, mais
// MJ-only (1 client) sur une collection bornée au nb de joueurs, et les écritures
// sont déjà débouncées (agenda.js, 600 ms). 1 doc/joueur (id=uid, champ updatedAt).
// 1er instantané = référence silencieuse ; une hausse d'updatedAt = mise à jour.
let _availNotifUnsub = null;

function _mountAvailabilityNotifications() {
  const stop = () => { _availNotifUnsub?.(); _availNotifUnsub = null; };
  const start = () => {
    stop();
    if (!STATE.isAdmin || !STATE.user?.uid || !STATE.adventure?.id) return;
    const myUid = STATE.user.uid;
    let known = null; // null = pas de référence ; sinon Map uid → updatedAt
    _availNotifUnsub = subscribeCollection('availabilities', (docs) => {
      const now = new Map();
      (docs || []).forEach(d => {
        const uid = d?.uid || d?.id;
        if (uid) now.set(uid, { at: Number(d.updatedAt) || 0, who: d.pseudo || 'Un joueur' });
      });
      if (known === null) { known = new Map([...now].map(([uid, v]) => [uid, v.at])); return; }
      const updated = [...now].filter(([uid, v]) => uid !== myUid && v.at > (known.get(uid) || 0));
      known = new Map([...now].map(([uid, v]) => [uid, v.at]));
      if (!updated.length) return;
      notifyEvent('availability', {
        message: updated.length === 1
          ? `🗓️ ${updated[0][1].who} a mis à jour ses dispos.`
          : `🗓️ ${updated.length} joueurs ont mis à jour leurs dispos.`,
        page: 'agenda',
        osTitle: '🗓️ Disponibilités',
        osTag: 'grandjdr-availability',
        duration: 6000,
      });
    });
  };
  document.addEventListener('app:adventure-changed', () => setTimeout(start, 0));
  start();
}

function _isVisible(el) {
  return !!(el && !el.disabled && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
}

function _modalSaveTarget(modal) {
  const explicit = [...modal.querySelectorAll('[data-free-page-save], [data-modal-save], [data-action]')]
    .find(el => _isVisible(el) && /save|enregistr|sauvegard/i.test(`${el.dataset.action || ''} ${el.textContent || ''}`));
  if (explicit) return explicit;
  return [...modal.querySelectorAll('button[type="submit"], input[type="submit"]')].find(_isVisible) || null;
}

function _modalStatusElement() {
  const title = document.getElementById('modal-title');
  if (!title) return null;
  let status = title.querySelector('.global-modal-edit-status');
  if (!status) {
    status = document.createElement('span');
    status.className = 'global-modal-edit-status';
    status.setAttribute('role', 'status');
    title.insertBefore(status, title.querySelector('.btn-icon, button:last-child'));
  }
  return status;
}

function _setModalEditStatus(state, label) {
  if (!label) {
    document.querySelector('#modal-title .global-modal-edit-status')?.remove();
    return;
  }
  const status = _modalStatusElement();
  if (!status) return;
  status.className = `global-modal-edit-status${state ? ` is-${state}` : ''}`;
  status.textContent = label;
}

function _initModalDirtyGuard() {
  let dirty = false;
  let confirming = false;
  let pendingSaveElement = null;

  window.addEventListener('beforeunload', (event) => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = '';
  });

  const clear = () => {
    dirty = false;
    confirming = false;
    clearAutomaticModalCloseGuard();
    _setModalEditStatus('', '');
  };

  const arm = () => {
    if (dirty) return;
    dirty = true;
    _setModalEditStatus('dirty', 'À enregistrer');
    setAutomaticModalCloseGuard(() => {
      if (!dirty || confirming) return confirming;
      confirming = true;
      confirmModal(
        'Des modifications ne sont pas enregistrées. Voulez-vous vraiment fermer cette fenêtre ?',
        {
          title: 'Modifications non enregistrées',
          confirmLabel: 'Fermer sans enregistrer',
          cancelLabel: 'Continuer la modification',
          danger: true,
          icon: '⚠️',
        }
      ).then((leave) => {
        confirming = false;
        if (!leave) return;
        document.dispatchEvent(new CustomEvent('app:modal-draft-discard'));
        clear();
        closeModalDirect();
      });
      return true;
    });
  };

  document.addEventListener('input', (event) => {
    const overlay = document.getElementById('modal-overlay');
    const target = event.target;
    if (!event.isTrusted || !overlay?.classList.contains('show') || !target?.closest?.('#modal-body')) return;
    if (target.matches?.(LOCAL_SEARCH_SELECTOR) || target.dataset.noDirtyGuard !== undefined) return;
    if (!_modalSaveTarget(overlay)) return;
    arm();
  }, true);

  document.addEventListener('change', (event) => {
    const overlay = document.getElementById('modal-overlay');
    const target = event.target;
    if (!event.isTrusted || !overlay?.classList.contains('show') || !target?.closest?.('#modal-body')) return;
    if (target.matches?.(LOCAL_SEARCH_SELECTOR) || target.dataset.noDirtyGuard !== undefined) return;
    if (!_modalSaveTarget(overlay)) return;
    arm();
  }, true);

  document.addEventListener('click', (event) => {
    const overlay = document.getElementById('modal-overlay');
    if (!dirty || !overlay?.classList.contains('show')) return;
    const save = _modalSaveTarget(overlay);
    if (!save || !event.target.closest?.('button, input[type="submit"]')?.isSameNode(save)) return;
    pendingSaveElement = save;
    allowAutomaticModalCloseOnce();
    _setModalEditStatus('saving', 'Enregistrement…');
  }, true);

  document.addEventListener('app:action-settled', (event) => {
    if (!pendingSaveElement || event.detail?.element !== pendingSaveElement) return;
    if (!event.detail?.ok) {
      pendingSaveElement = null;
      cancelAutomaticModalCloseOnce();
      _setModalEditStatus('dirty', 'Échec — à enregistrer');
      return;
    }
    pendingSaveElement = null;
    dirty = false;
    clearAutomaticModalCloseGuard();
    _setModalEditStatus('saved', 'Enregistré');
    document.dispatchEvent(new CustomEvent('app:modal-save-succeeded'));
    setTimeout(() => _setModalEditStatus('', ''), 1800);
  });

  document.addEventListener('app:modal-draft-restored', arm);

  const overlay = document.getElementById('modal-overlay');
  document.addEventListener('app:modal-opened', clear);
  document.addEventListener('app:modal-closed', clear);
  new MutationObserver(() => {
    if (!overlay?.classList.contains('show')) clear();
  }).observe(overlay, { attributes: true, attributeFilter: ['class'] });
}

const MODAL_DRAFT_TTL = 14 * 24 * 60 * 60 * 1000;
const MODAL_DRAFT_MAX_CHARS = 200000;
let _activeDraftKey = '';
let _draftTimer = null;

function _draftFields(modal) {
  return [...modal.querySelectorAll('input, textarea, select, [contenteditable="true"]')]
    .filter((el) => {
      if (el.closest('[data-free-page-editor]') || el.dataset.noDraft !== undefined) return false;
      if (el.matches(LOCAL_SEARCH_SELECTOR) || el.dataset.noDirtyGuard !== undefined) return false;
      if (el instanceof HTMLInputElement && ['password', 'file', 'hidden', 'submit', 'button'].includes(el.type)) return false;
      return !el.disabled;
    });
}

function _draftFieldKey(el, index) {
  return el.dataset.draftKey || el.id || el.getAttribute('name') || el.dataset.field || `field-${index}`;
}

function _modalDraftKey(modal) {
  const title = document.getElementById('modal-title-text')?.textContent?.trim() || 'modal';
  const save = _modalSaveTarget(modal);
  const action = save?.dataset.action || save?.dataset.shAction || save?.dataset.bstAction || save?.textContent?.trim() || 'save';
  const signature = _draftFields(modal).slice(0, 12).map((el, index) => _draftFieldKey(el, index)).join('|');
  const slug = `${title}|${action}|${signature}`.toLowerCase().replace(/\s+/g, ' ').slice(0, 240);
  return `jdr-modal-draft:v1:${STATE.user?.uid || 'anonymous'}:${STATE.adventure?.id || 'global'}:${slug}`;
}

function _captureModalDraft(modal) {
  const fields = _draftFields(modal);
  const values = fields.map((el, index) => ({
    key: _draftFieldKey(el, index),
    value: el.isContentEditable ? el.innerHTML : el.value,
    checked: el.matches?.('input[type="checkbox"], input[type="radio"]') ? Boolean(el.checked) : null,
    contentEditable: Boolean(el.isContentEditable),
  }));
  const payload = { savedAt: Date.now(), values };
  if (JSON.stringify(payload).length <= MODAL_DRAFT_MAX_CHARS) lsJson.set(_activeDraftKey, payload);
}

function _clearModalDraft() {
  clearTimeout(_draftTimer);
  if (_activeDraftKey) lsJson.remove(_activeDraftKey);
}

function _restoreModalDraft(modal, draft) {
  const fields = _draftFields(modal);
  for (const saved of draft.values || []) {
    const el = fields.find((field, index) => _draftFieldKey(field, index) === saved.key);
    if (!el) continue;
    if (saved.contentEditable && el.isContentEditable) el.innerHTML = saved.value || '';
    else el.value = saved.value ?? '';
    if (saved.checked != null && 'checked' in el) el.checked = Boolean(saved.checked);
    const changeLike = el.tagName === 'SELECT' || el.matches?.('input[type="checkbox"], input[type="radio"]');
    el.dispatchEvent(new Event(changeLike ? 'change' : 'input', { bubbles: true }));
  }
  document.dispatchEvent(new CustomEvent('app:modal-draft-restored'));
}

function _offerModalDraft(modal) {
  _activeDraftKey = _modalDraftKey(modal);
  const draft = lsJson.get(_activeDraftKey, null);
  if (!draft || Date.now() - Number(draft.savedAt || 0) > MODAL_DRAFT_TTL || !draft.values?.length) {
    if (draft) _clearModalDraft();
    return;
  }
  const banner = document.createElement('div');
  banner.className = 'global-draft-recovery';
  banner.innerHTML = '<div><strong>Brouillon récupéré</strong><span>Des modifications locales non enregistrées sont disponibles.</span></div>';
  const restore = document.createElement('button');
  restore.type = 'button';
  restore.className = 'btn btn-gold btn-sm';
  restore.textContent = 'Restaurer';
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'btn btn-outline btn-sm';
  dismiss.textContent = 'Ignorer';
  restore.addEventListener('click', () => {
    _restoreModalDraft(modal, draft);
    banner.remove();
  });
  dismiss.addEventListener('click', () => {
    _clearModalDraft();
    banner.remove();
  });
  banner.append(restore, dismiss);
  document.getElementById('modal-body')?.prepend(banner);
}

function _initModalDrafts() {
  document.addEventListener('app:modal-opened', () => {
    clearTimeout(_draftTimer);
    _activeDraftKey = '';
    requestAnimationFrame(() => {
      const modal = document.getElementById('modal-overlay');
      if (modal?.classList.contains('show') && _modalSaveTarget(modal) && _draftFields(modal).length) _offerModalDraft(modal);
    });
  });

  const schedule = (event) => {
    const modal = document.getElementById('modal-overlay');
    if (!event.isTrusted || !modal?.classList.contains('show') || !event.target?.closest?.('#modal-body')) return;
    if (!_activeDraftKey || !_draftFields(modal).includes(event.target)) return;
    clearTimeout(_draftTimer);
    _draftTimer = setTimeout(() => _captureModalDraft(modal), 450);
  };
  document.addEventListener('input', schedule, true);
  document.addEventListener('change', schedule, true);
  document.addEventListener('app:modal-save-succeeded', _clearModalDraft);
  document.addEventListener('app:modal-draft-discard', _clearModalDraft);
  window.addEventListener('pagehide', () => {
    const modal = document.getElementById('modal-overlay');
    if (_activeDraftKey && modal?.classList.contains('show')) _captureModalDraft(modal);
  });
}

function _openKeyboardHelp() {
  const notificationUndoShortcut = STATE.currentPage === 'vtt'
    ? ''
    : '<div><span>Annuler l’action temporaire</span><kbd>Ctrl</kbd><kbd>Z</kbd></div>';
  const contextualShortcuts = STATE.currentPage === 'vtt' ? `
      <section>
        <h3>Table virtuelle — clavier</h3>
        <div><span>Outil règle</span><kbd>R</kbd></div>
        <div><span>Déplacer le token sélectionné</span><kbd>←</kbd><kbd>↑</kbd><kbd>↓</kbd><kbd>→</kbd></div>
        <div><span>Copier / coller la sélection</span><kbd>Ctrl</kbd><kbd>C</kbd><kbd>V</kbd></div>
        <div><span>Annuler / rétablir un tracé</span><kbd>Ctrl</kbd><kbd>Z</kbd><kbd>Y</kbd></div>
        <div><span>Retirer la sélection</span><kbd>Suppr</kbd></div>
        <div><span>Fermer un panneau / désélectionner</span><kbd>Échap</kbd></div>
      </section>
      <section>
        <h3>Table virtuelle — souris</h3>
        <div><span>Portée d'un allié (déplacement + attaque)</span><kbd>Clic</kbd></div>
        <div><span>Attaquer un ennemi</span><kbd>Clic</kbd></div>
        <div><span>Sélection multiple</span><kbd>Ctrl</kbd><kbd>Clic</kbd></div>
        <div><span>Zoomer</span><kbd>Molette</kbd></div>
        <div><span>Déplacer la vue (pan)</span><kbd>Clic droit</kbd></div>
        ${STATE.isAdmin ? `<div><span>Redimensionner l'image de fond</span><kbd>Clic sur l'image</kbd></div>` : ''}
      </section>` : '';
  openModal('Raccourcis clavier', `
    <div class="global-shortcuts-intro">
      <strong>Aller plus vite, sans quitter ce que vous faites</strong>
      <span>Les raccourcis s'adaptent à la page ou à la fenêtre ouverte.</span>
    </div>
    <div class="global-shortcuts-grid">
      <section>
        <h3>Navigation</h3>
        <div><span>Recherche globale</span><kbd>Ctrl</kbd><kbd>K</kbd></div>
        <div><span>Rechercher dans la page</span><kbd>/</kbd></div>
        <div><span>Créer sur la page courante</span><kbd>N</kbd></div>
        <div><span>Page précédente</span><kbd>Alt</kbd><kbd>←</kbd></div>
        <div><span>Page suivante</span><kbd>Alt</kbd><kbd>→</kbd></div>
        <div><span>Parcourir les onglets</span><kbd>←</kbd><kbd>→</kbd></div>
        <div><span>Premier / dernier onglet</span><kbd>Début</kbd><kbd>Fin</kbd></div>
      </section>
      <section>
        <h3>Fenêtres et formulaires</h3>
        <div><span>Enregistrer</span><kbd>Ctrl</kbd><kbd>S</kbd></div>
        <div><span>Valider</span><kbd>Ctrl</kbd><kbd>Entrée</kbd></div>
        ${notificationUndoShortcut}
        <div><span>Fermer ou effacer une recherche</span><kbd>Échap</kbd></div>
        <div><span>Afficher cette aide</span><kbd>?</kbd></div>
      </section>
      ${contextualShortcuts}
    </div>
    <p class="global-shortcuts-note">Sur macOS, utilisez <kbd>⌘</kbd> à la place de <kbd>Ctrl</kbd>.</p>
  `, {
    icon: '⌨️',
    subtitle: 'Les commandes utiles de Grimorium',
    accent: '#69a8ff',
  });
}

function _initKeyboardHelp() {
  document.addEventListener('app:open-keyboard-help', _openKeyboardHelp);
  document.addEventListener('keydown', (event) => {
    const target = event.target;
    const editing = target instanceof HTMLInputElement
      || target instanceof HTMLTextAreaElement
      || target?.isContentEditable;
    const questionMark = event.key === '?' && !event.ctrlKey && !event.metaKey && !event.altKey;
    const slashShortcut = (event.ctrlKey || event.metaKey) && event.key === '/';
    if (editing || (!questionMark && !slashShortcut)) return;
    event.preventDefault();
    _openKeyboardHelp();
  });
}

function _initModalShortcuts() {
  document.addEventListener('keydown', (event) => {
    const overlay = document.getElementById('modal-overlay');
    if (!overlay?.classList.contains('show') || event.defaultPrevented) return;
    const key = event.key.toLowerCase();
    const saveShortcut = (event.ctrlKey || event.metaKey) && key === 's';
    const confirmShortcut = (event.ctrlKey || event.metaKey) && key === 'enter';
    if (!saveShortcut && !confirmShortcut) return;

    const target = _modalSaveTarget(overlay);
    if (!target) return;
    event.preventDefault();
    if (target.form && typeof target.form.requestSubmit === 'function' && target.type === 'submit') {
      target.form.requestSubmit(target);
    } else {
      target.click();
    }
  });
}

function _initTabKeyboardNavigation() {
  const syncTabStops = (root = document) => {
    const candidateTabs = [
      ...(root?.matches?.('[role="tab"]') ? [root] : []),
      ...(root?.querySelectorAll?.('[role="tab"]') || []),
    ];
    const groups = new Set(candidateTabs.map(tab => tab.closest('[role="tablist"]') || tab.parentElement).filter(Boolean));

    for (const group of groups) {
      const tabs = [...group.querySelectorAll('[role="tab"]')]
        .filter(tab => (tab.closest('[role="tablist"]') || tab.parentElement) === group)
        .filter(_isVisible);
      if (!tabs.length) continue;
      const active = tabs.find(tab => tab.classList.contains('active') || tab.classList.contains('is-active') || tab.classList.contains('on'))
        || tabs.find(tab => tab.getAttribute('aria-selected') === 'true')
        || tabs[0];
      tabs.forEach((tab) => {
        const selected = tab === active;
        tab.tabIndex = selected ? 0 : -1;
        tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      });
    }
  };

  document.addEventListener('keydown', (event) => {
    const tab = event.target.closest?.('[role="tab"]');
    if (!tab) return;
    const tablist = tab.closest('[role="tablist"]') || tab.parentElement;
    const tabs = [...tablist.querySelectorAll('[role="tab"]')].filter(_isVisible);
    const index = tabs.indexOf(tab);
    if (index < 0 || tabs.length < 2) return;

    let next = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    if (next < 0) return;

    event.preventDefault();
    tabs[next].focus({ preventScroll: true });
    tabs[next].click();
    requestAnimationFrame(() => syncTabStops(tablist));
    tabs[next].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  document.addEventListener('click', (event) => {
    const tab = event.target.closest?.('[role="tab"]');
    if (tab) requestAnimationFrame(() => syncTabStops(tab.closest('[role="tablist"]') || tab.parentElement));
  });
  document.addEventListener('app:page-rendered', () => requestAnimationFrame(() => syncTabStops(document.getElementById('main-content'))));
  document.addEventListener('app:modal-opened', () => requestAnimationFrame(() => syncTabStops(document.getElementById('modal-body'))));
  syncTabStops();
}

const LOCAL_SEARCH_SELECTOR = [
  'input[type="search"]',
  'input[placeholder*="Rechercher" i]',
  'input[placeholder*="Filtrer" i]',
  'input[aria-label*="Rechercher" i]',
  'input[aria-label*="Filtrer" i]',
].join(',');

function _visibleLocalSearch() {
  const modal = document.getElementById('modal-overlay');
  const scope = modal?.classList.contains('show') ? modal : document.getElementById('main-content');
  return [...(scope?.querySelectorAll(LOCAL_SEARCH_SELECTOR) || [])].find(_isVisible) || null;
}

function _initSearchShortcuts() {
  document.addEventListener('keydown', (event) => {
    const target = event.target;
    const editing = target instanceof HTMLInputElement
      || target instanceof HTMLTextAreaElement
      || target?.isContentEditable;

    if (event.key === '/' && !editing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const search = _visibleLocalSearch();
      if (!search) return;
      event.preventDefault();
      search.focus({ preventScroll: true });
      search.select?.();
      search.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      return;
    }

    if (event.key !== 'Escape' || !target?.matches?.(LOCAL_SEARCH_SELECTOR) || !target.value) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    target.value = '';
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.dispatchEvent(new Event('change', { bubbles: true }));
  }, true);
}

const QUICK_CREATE_SELECTORS = {
  characters: '[data-action="createNewChar"]',
  npcs: '[data-action="npcCreate"]',
  story: '[data-action="openStoryModal"]',
  achievements: '[data-action="openAchievementModal"]',
  bestiaire: '[data-bst-action="createDraft"]',
  shop: '[data-sh-action="openItemModal"]',
  players: '[data-pp-action="newPlayer"]',
};

function _quickCreateTarget() {
  const selector = QUICK_CREATE_SELECTORS[STATE.currentPage];
  if (!selector) return null;
  return [...document.querySelectorAll(selector)].find(_isVisible) || null;
}

function _hintContextualShortcuts(root = document) {
  const searchInputs = [
    ...(root.matches?.(LOCAL_SEARCH_SELECTOR) ? [root] : []),
    ...(root.querySelectorAll?.(LOCAL_SEARCH_SELECTOR) || []),
  ];
  searchInputs.forEach((input) => {
    if (!(input instanceof HTMLInputElement)) return;
    if (!input.hasAttribute('role')) input.setAttribute('role', 'searchbox');
    if (!input.hasAttribute('enterkeyhint')) input.setAttribute('enterkeyhint', 'search');
    if (!input.hasAttribute('spellcheck')) input.spellcheck = false;
    const labelText = [...(input.labels || [])].some(label => label.textContent?.trim());
    if (!input.hasAttribute('aria-label') && !input.hasAttribute('aria-labelledby') && !labelText && input.placeholder) {
      input.setAttribute('aria-label', input.placeholder);
    }
    if (input.closest('#main-content, #modal-overlay')) input.setAttribute('aria-keyshortcuts', '/');
  });

  const titledControls = [
    ...(root.matches?.('button[title]:not([aria-label]), [role="button"][title]:not([aria-label])') ? [root] : []),
    ...(root.querySelectorAll?.('button[title]:not([aria-label]), [role="button"][title]:not([aria-label])') || []),
  ];
  titledControls.forEach((control) => {
    const text = control.textContent?.trim().replace(/\s+/g, ' ') || '';
    const explicitIcon = control.matches('.btn-icon, .icon-btn, .vtt-tool, [class*="-icon-btn"], [class*="icon-button"]');
    if (explicitIcon || [...text].length <= 2) control.setAttribute('aria-label', control.title.trim());
  });

  for (const selector of Object.values(QUICK_CREATE_SELECTORS)) {
    const buttons = [
      ...(root.matches?.(selector) ? [root] : []),
      ...(root.querySelectorAll?.(selector) || []),
    ];
    buttons.forEach((button) => {
      if (button.dataset.qolShortcutHinted === 'true') return;
      button.dataset.qolShortcutHinted = 'true';
      const current = button.title?.trim();
      button.title = current ? `${current} (N)` : 'Créer (N)';
    });
  }
  const modal = document.getElementById('modal-overlay');
  if (modal?.classList.contains('show')) {
    const save = _modalSaveTarget(modal);
    if (save && save.dataset.qolShortcutHinted !== 'true') {
      save.dataset.qolShortcutHinted = 'true';
      const current = save.title?.trim();
      save.title = current ? `${current} (Ctrl+S)` : 'Enregistrer (Ctrl+S)';
    }
  }
}

function _initContextualShortcuts() {
  document.addEventListener('keydown', (event) => {
    const target = event.target;
    const editing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target?.isContentEditable;
    const modalOpen = document.getElementById('modal-overlay')?.classList.contains('show');
    const temporaryUndo = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z';
    const vttActive = STATE.currentPage === 'vtt' || Boolean(document.getElementById('vtt-canvas-wrap'));
    if (!editing && !modalOpen && !vttActive && !event.defaultPrevented && temporaryUndo && triggerLatestNotificationAction()) {
      event.preventDefault();
      return;
    }
    if (!editing && !modalOpen && !event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 'n') {
      const create = _quickCreateTarget();
      if (!create) return;
      event.preventDefault();
      create.click();
      return;
    }
    const back = (event.altKey && event.key === 'ArrowLeft') || (event.metaKey && event.key === '[');
    const forward = (event.altKey && event.key === 'ArrowRight') || (event.metaKey && event.key === ']');
    if (!editing && !modalOpen && (back || forward)) {
      event.preventDefault();
      if (back) history.back();
      else history.forward();
    }
  });
  document.addEventListener('app:modal-opened', () => requestAnimationFrame(() => _hintContextualShortcuts()));
  new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE) _hintContextualShortcuts(node);
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
  _hintContextualShortcuts();
}

function _initOverflowNavigation() {
  document.addEventListener('click', (event) => {
    const tab = event.target.closest?.('[role="tab"]');
    if (tab) requestAnimationFrame(() => tab.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
  });

  document.addEventListener('wheel', (event) => {
    const strip = event.target.closest?.('[role="tablist"], [data-horizontal-scroll]');
    if (!strip || strip.scrollWidth <= strip.clientWidth || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    event.preventDefault();
    strip.scrollBy({ left: event.deltaY, behavior: 'auto' });
  }, { passive: false });
}

function _initFormValidationQol() {
  let scheduled = false;
  let firstInvalid = null;

  document.addEventListener('invalid', (event) => {
    const field = event.target;
    if (!field?.classList) return;
    field.classList.add('global-field-invalid');
    field.setAttribute('aria-invalid', 'true');
    if (!firstInvalid || !document.contains(firstInvalid)) firstInvalid = field;
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      const target = firstInvalid;
      firstInvalid = null;
      if (!target || !document.contains(target)) return;
      target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      setTimeout(() => target.focus({ preventScroll: true }), 180);
    });
  }, true);

  const clearInvalid = (event) => {
    const field = event.target;
    if (!field?.classList?.contains('global-field-invalid')) return;
    if (field.validity && !field.validity.valid) return;
    field.classList.remove('global-field-invalid');
    field.removeAttribute('aria-invalid');
  };
  document.addEventListener('input', clearInvalid, true);
  document.addEventListener('change', clearInvalid, true);
}

function _initCapsLockHint() {
  const hint = document.createElement('div');
  hint.id = 'global-caps-lock-hint';
  hint.className = 'global-caps-lock-hint';
  hint.setAttribute('role', 'status');
  hint.textContent = 'Verr. Maj est activé';
  hint.hidden = true;
  document.body.appendChild(hint);

  let activeInput = null;
  const hide = () => {
    hint.hidden = true;
    activeInput?.removeAttribute('aria-describedby');
    activeInput = null;
  };
  const update = (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'password') return;
    const enabled = Boolean(event.getModifierState?.('CapsLock'));
    if (!enabled) { hide(); return; }
    activeInput = input;
    input.setAttribute('aria-describedby', hint.id);
    const rect = input.getBoundingClientRect();
    hint.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 180))}px`;
    hint.style.top = `${Math.min(window.innerHeight - 38, rect.bottom + 6)}px`;
    hint.hidden = false;
  };
  document.addEventListener('keydown', update, true);
  document.addEventListener('keyup', update, true);
  document.addEventListener('focusout', (event) => {
    if (event.target === activeInput) hide();
  }, true);
  window.addEventListener('blur', hide);
}

function _initTextareaQol() {
  const grow = (textarea) => {
    if (!(textarea instanceof HTMLTextAreaElement) || textarea.dataset.noAutoGrow !== undefined) return;
    if (textarea.closest('[data-free-page-editor]')) return;
    const maxHeight = Math.min(320, Math.round(window.innerHeight * .42));
    const minHeight = Number.parseFloat(getComputedStyle(textarea).minHeight) || 0;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(Math.max(textarea.scrollHeight + 2, minHeight), maxHeight)}px`;
    textarea.style.overflowY = textarea.scrollHeight > maxHeight ? 'auto' : 'hidden';
  };

  const bind = (root) => {
    const textareas = [
      ...(root?.matches?.('textarea') ? [root] : []),
      ...(root?.querySelectorAll?.('textarea') || []),
    ];
    for (const textarea of textareas) {
      if (textarea.dataset.qolTextarea === 'true') continue;
      textarea.dataset.qolTextarea = 'true';
      if (textarea.maxLength > 0) {
        const counter = document.createElement('small');
        counter.className = 'global-char-count';
        counter.id = `global-char-count-${Math.random().toString(36).slice(2, 9)}`;
        const updateCount = () => {
          counter.textContent = `${textarea.value.length}/${textarea.maxLength}`;
          counter.classList.toggle('is-near-limit', textarea.value.length >= textarea.maxLength * .9);
        };
        textarea.insertAdjacentElement('afterend', counter);
        textarea.setAttribute('aria-describedby', [textarea.getAttribute('aria-describedby'), counter.id].filter(Boolean).join(' '));
        textarea.addEventListener('input', updateCount);
        updateCount();
      }
      textarea.addEventListener('input', () => grow(textarea));
      grow(textarea);
    }
  };

  document.addEventListener('app:modal-opened', () => requestAnimationFrame(() => bind(document.getElementById('modal-body'))));
  document.addEventListener('app:page-rendered', () => requestAnimationFrame(() => bind(document.getElementById('main-content'))));
  bind(document);
}

export function initGlobalQol() {
  if (_initialized) return;
  _initialized = true;
  _mountNetworkStatus();
  _mountSyncStatus();
  _mountUpdateStatus();
  _initDocumentTitles();
  _mountPageAnnouncer();
  _mountBackToTop();
  _mountNotificationHistory();
  _mountBastionWallNotifications();
  _mountSpellReviewNotifications();
  _mountSessionNotifications();
  _mountQuestNotifications();
  _mountLootNotifications();
  _mountAchievementNotifications();
  _mountAvailabilityNotifications();
  _initModalShortcuts();
  _initModalDirtyGuard();
  _initModalDrafts();
  _initKeyboardHelp();
  _initTabKeyboardNavigation();
  _initSearchShortcuts();
  _initContextualShortcuts();
  _initOverflowNavigation();
  _initFormValidationQol();
  _initCapsLockHint();
  _initTextareaQol();
  _initRerenderContinuity();
  initPagePreferences();
}
