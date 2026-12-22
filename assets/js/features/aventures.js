// AVENTURES — hub de campagnes, invitations et configuration.

import { STATE } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { isAdventurePickerOpen, refreshAdventureBadge, applyFeatureVisibility } from '../core/layout.js';
import { INVITE_LINK_DAYS, activeInviteLink, inviteLinkUrl } from '../core/invite-link.js';
import { copyText } from '../shared/clipboard.js';
import { openModal, closeModal, confirmModal } from '../shared/modal.js';
import { showNotif } from '../shared/notifications.js';
import { _esc, slugify } from '../shared/html.js';
import {
  ADVENTURE_COLORS as COLORS, adventureMonogram as _monogram, identityColor as _hashColor,
  adventureColor as _colorOf, adventureEmblem as _emblem, adventureMembers as _members,
  adventureRole, adventureIcon as icon, adventureSearchKey,
} from '../shared/adventure-display.js';
import { avatarSrcOf, resolveAvatarUrl } from '../shared/avatar.js';
import { getDefaultCharForUser } from '../shared/char-stats.js';
import { characterAvatarHtml } from '../shared/portraits.js';
import {
  createAdventure, updateAdventureMeta, deleteAdventure,
  removePlayerFromAdventure, removeSelfFromAdventure, loadMyCharacters,
  promoteToAdmin, relinkPlayerAccount, setAdventureFeatures,
  inviteByEmail, cancelInvite, loadAllUsers,
  loadUserInvitations, acceptInvitation, declineInvitation, selectAdventure, createInviteLink, disableInviteLink,
} from '../core/adventure.js';
import { exportAdventure, getCachedCollection, importAdventure } from '../data/firestore.js';
import { unwatchAll, watchPageDoc } from '../shared/realtime.js';
import { agendaSessionsFromDoc, agendaSessionTime, isAgendaSessionConfirmed, isAgendaSessionUpcoming } from '../shared/agenda-sessions.js';
import {
  TOGGLEABLE_FEATURES, enabledFeaturesOf, isPremiumFeature, isFeatureAllowedByPlan,
} from '../shared/features.js';
import { hasAdventurePremiumAccess, hasPremiumAccess } from '../shared/premium.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';

const FALLBACK_COLOR = COLORS[0];
const MANAGE_TABS = [
  ['presentation', 'Général', 'pencil'],
  ['members', 'Membres', 'users'],
  ['pages', 'Pages', 'layers'],
  ['backup', 'Données', 'download'],
  ['danger', 'Archivage', 'bookmark'],
];

const _hub = {
  filter: 'all',
  query: '',
  sort: 'recent',
  selectedId: '',
  uid: null,
  invitations: null,
  invitationsPromise: null,
  agendaAdventureId: '',
  agendaSession: undefined,
  agendaWatchMounted: false,
};

const _manage = {
  usersByAdventure: new Map(),
  pageEdits: new Map(),
};

const _email = () => STATE.profile?.email || STATE.user?.email || '';
const _isAdventureAdmin = adv => !!adv?.admins?.includes(STATE.user?.uid);
const _canManage = adv => !!(STATE.isSuperAdmin || _isAdventureAdmin(adv));
const _isArchived = adv => adv?.status === 'archived';

const _role = adv => adventureRole(adv, STATE.user?.uid);
const _enabledPages = adv => {
  const keys = _manage.pageEdits.get(adv.id)?.keys || enabledFeaturesOf(adv);
  return TOGGLEABLE_FEATURES.map(page => page.key).filter(key => keys.includes(key) && isFeatureAllowedByPlan(key, STATE.profile, adv));
};

function _profileOf(adv, uid) {
  const profile = adv?.memberProfiles?.[uid];
  const normalized = typeof profile === 'string' ? { pseudo: profile } : (profile || {});
  if (uid !== STATE.user?.uid || normalized.avatarIcon) return normalized;
  return { pseudo: STATE.profile?.pseudo, ...normalized, avatarIcon: STATE.profile?.avatarIcon || '' };
}

function _nameOf(adv, uid) {
  const profile = _profileOf(adv, uid);
  return profile.pseudo || profile.displayName || profile.name || profile.email || ('Joueur ' + String(uid || '').slice(0, 6));
}

function _characterOf(adv, uid) {
  const profile = _profileOf(adv, uid);
  const denorm = profile.character || profile.personnage || profile.characterName || profile.personnageNom;
  const cachedCharacters = adv?.id === STATE.adventure?.id ? getCachedCollection('characters') || STATE.characters || [] : null;
  const local = cachedCharacters
    ? getDefaultCharForUser(cachedCharacters, uid)
    : null;
  const char = local || (typeof denorm === 'object' ? denorm : null);
  if (char) {
    return {
      name: char.nom || char.name || 'Personnage',
      detail: [char.classe || char.class, char.niveau || char.level ? 'niv. ' + (char.niveau || char.level) : ''].filter(Boolean).join(' · '),
      photo: char.photo || char.portrait || char.portraitUrl || char.imageUrl || '',
      photoX: char.photoX,
      photoY: char.photoY,
    };
  }
  return denorm ? { name: String(denorm), detail: '' } : null;
}

function _characterAvatar(char) {
  return characterAvatarHtml({ ...char, nom: char?.name }, {
    size: 22,
    className: 'av-character-avatar',
    border: '1px solid var(--rule)',
    background: 'var(--surface-3)',
  });
}

function _toDate(value) {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value?.toDate === 'function') return value.toDate();
  if (typeof value === 'object') return _toDate(value.date || value.at || value.start || value.startsAt || value.datetime);
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return new Date(String(value) + 'T12:00:00');
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function _todayIso() {
  return localDayKey();
}

function _agendaSessionFor(adv) {
  if (!adv?.id || adv.id !== STATE.adventure?.id || _hub.agendaAdventureId !== adv.id) return null;
  const uid = STATE.user?.uid;
  return agendaSessionsFromDoc(_hub.agendaSession)
    .filter(session => STATE.isAdmin || (Array.isArray(session.participantUids) && session.participantUids.length
      ? session.participantUids.includes(uid)
      : session.status == null))
    .filter(session => isAgendaSessionUpcoming(session, _todayIso()))
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || agendaSessionTime(a).localeCompare(agendaSessionTime(b)))[0] || null;
}

function _nextSession(adv) {
  const agendaSession = _agendaSessionFor(adv);
  const raw = agendaSession || [adv?.nextSession, adv?.nextSessionAt, adv?.prochaineSession].find(session => {
    if (!isAgendaSessionConfirmed(session)) return false;
    if (!_isAdventureAdmin(adv) && session.participantUids?.length && !session.participantUids.includes(STATE.user?.uid)) return false;
    const date = _toDate(session);
    return date && isAgendaSessionUpcoming({ date: localDayKey(date), done: session.done, doneAt: session.doneAt }, _todayIso());
  }) || null;
  const source = raw && typeof raw === 'object' ? raw : {};
  const slot = { m: 'Matin', a: 'Après-midi', s: 'Soir' }[source.slot] || source.timeLabel || '';
  const slotLabel = [slot, agendaSessionTime(source)].filter(Boolean).join(' · ');
  return {
    time: agendaSessionTime(source),
    date: _toDate(raw),
    title: source.title || source.nom || source.label || source.questTitle || '',
    slotLabel,
  };
}

function _watchAgendaSession() {
  const adventureId = STATE.adventure?.id || '';
  if (!adventureId) return;
  if (_hub.agendaAdventureId !== adventureId) {
    _hub.agendaAdventureId = adventureId;
    _hub.agendaSession = undefined;
    _hub.agendaWatchMounted = false;
  }
  if (_hub.agendaWatchMounted) return;
  _hub.agendaWatchMounted = true;
  watchPageDoc('adventures-agenda-session', 'agenda_session', 'next', 'aventures', data => {
    if (STATE.adventure?.id !== adventureId || _hub.agendaSession === data) return;
    _hub.agendaSession = data;
    _updateDirectory({ route: true });
  });
}

function _dateLabel(date) {
  return date.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
}

function _relativeDay(date) {
  if (!date) return '';
  const days = (Date.parse(localDayKey(date)) - Date.parse(_todayIso())) / 86400000;
  if (days === 0) return 'Aujourd’hui';
  if (days === 1) return 'Demain';
  if (days > 1) return 'Dans ' + days + ' j';
  return 'Il y a ' + Math.abs(days) + ' j';
}

function _recentActivity(adv) {
  return _toDate(adv.lastActivityAt || adv.updatedAt || adv.createdAt)?.getTime() || 0;
}

function _lastActivity(adv) {
  const time = _recentActivity(adv);
  if (!time) return 'Activité non renseignée';
  const days = Math.max(0, Math.floor((Date.now() - time) / 86400000));
  if (days === 0) return 'Dernière activité aujourd’hui';
  if (days === 1) return 'Dernière activité hier';
  return 'Dernière activité il y a ' + days + ' j';
}

function _pendingEmails(adv) {
  const byLower = new Map();
  (adv?.invitedEmails || []).forEach(email => {
    const key = String(email).toLocaleLowerCase();
    if (!byLower.has(key) || email !== key) byLower.set(key, email);
  });
  return [...byLower.values()];
}

function _avatar(adv, uid) {
  const profile = _profileOf(adv, uid);
  const name = _nameOf(adv, uid);
  const legacyImage = profile.photoURL || profile.photo || profile.avatar || profile.image || '';
  const image = profile.avatarIcon ? avatarSrcOf(profile) : resolveAvatarUrl(legacyImage);
  const content = image
    ? '<img src="' + _esc(image) + '" alt="">'
    : _esc(name.trim().charAt(0).toLocaleUpperCase('fr-FR') || '?');
  return '<span class="av-avatar" title="' + _esc(name) + '" style="--avatar-color:' + _hashColor(uid) + '">' + content + '</span>';
}

function _colorButtons(targetId, selected) {
  const names = ['Bleu', 'Émeraude', 'Violet', 'Orange', 'Rose', 'Or', 'Turquoise', 'Gris'];
  const colors = COLORS.includes(selected) ? COLORS : [...COLORS, selected];
  return `<div class="av-color-row">${colors.map((color, i) => `<label class="av-color" style="--swatch:${color}">
    <input type="radio" name="${targetId}" id="${targetId}-${i}" aria-label="${names[i] || 'Couleur actuelle'}" value="${color}" data-change="_advPickColor"${color === selected ? ' checked' : ''}>
    ${icon('check')}</label>`).join('')}</div>`;
}

async function _ensureInvitations({ refresh = false } = {}) {
  if (!refresh && _hub.invitations) return _hub.invitations;
  if (!_hub.invitationsPromise) {
    const uid = _hub.uid;
    _hub.invitationsPromise = loadUserInvitations(_email(), { reuseRecent: !refresh })
      .then(items => {
        if (_hub.uid === uid) _hub.invitations = items;
        return items;
      })
      .catch(error => {
        console.warn('[aventures] invitations indisponibles', error);
        if (refresh) showNotif('Impossible de vérifier les invitations.', 'error');
        return null;
      })
      .finally(() => { if (_hub.uid === uid) _hub.invitationsPromise = null; });
  }
  return _hub.invitationsPromise;
}

async function _refreshInvitations(button) {
  const items = await _ensureInvitations({ refresh: true });
  if (!items || !button.isConnected) return;
  const page = button.closest('.av-page');
  page.querySelector('.av-invitations')?.remove();
  page.querySelector('.av-heading-bar').insertAdjacentHTML('afterend', _renderInvitations());
  if (!items.length) showNotif('Aucune invitation en attente.', 'info');
}

function _counts(adventures) {
  const live = adventures.filter(adv => !_isArchived(adv));
  return {
    all: live.length,
    gm: live.filter(_isAdventureAdmin).length,
    player: live.filter(adv => !_isAdventureAdmin(adv)).length,
    archived: adventures.filter(_isArchived).length,
  };
}

function _matchesSearch(adv, query) {
  if (!query) return true;
  const members = _members(adv).flatMap(uid => {
    const char = _characterOf(adv, uid);
    return [_nameOf(adv, uid), char?.name || '', char?.detail || ''];
  });
  return adventureSearchKey([adv.nom, adv.description, ...members].join(' ')).includes(query);
}

function _visibleAdventures(adventures) {
  const query = adventureSearchKey(_hub.query);
  const filtered = adventures.filter(adv => {
    if (_hub.filter === 'archived' && !_isArchived(adv)) return false;
    if (_hub.filter !== 'archived' && _isArchived(adv)) return false;
    if (_hub.filter === 'gm' && !_isAdventureAdmin(adv)) return false;
    if (_hub.filter === 'player' && _isAdventureAdmin(adv)) return false;
    return _matchesSearch(adv, query);
  });
  if (_hub.sort === 'name') return filtered.sort((a, b) => String(a.nom || '').localeCompare(String(b.nom || ''), 'fr', { numeric: true }));
  if (_hub.sort === 'next') {
    // Une seule résolution par table, les dates absentes restent à la fin.
    const dates = new Map(filtered.map(adv => {
      const { date, time } = _nextSession(adv);
      return [adv, date && !_isArchived(adv) ? localDayKey(date) + (time || '24:00') : '~'];
    }));
    return filtered.sort((a, b) => dates.get(a) < dates.get(b) ? -1 : dates.get(a) > dates.get(b) ? 1 : 0);
  }
  return filtered.sort((a, b) => {
    const current = STATE.adventure?.id;
    return Number(b.id === current) - Number(a.id === current) || _recentActivity(b) - _recentActivity(a);
  });
}

function _renderInvitations() {
  const invitations = _hub.invitations || [];
  if (!invitations.length) return '';
  return '<section class="av-invitations" aria-label="Invitations en attente">' +
    '<div class="av-inv-title"><span>Invitation' + (invitations.length > 1 ? 's' : '') + ' en attente</span><b>' + invitations.length + '</b></div>' +
    invitations.map(adv => {
      const members = _members(adv).length;
      return '<article class="av-invite">' +
        _emblem(adv, 'is-small') +
        '<div class="av-invite-copy"><strong>' + _esc(adv.nom || 'Aventure sans nom') + '</strong><span>' +
          _esc((adv.invitedByName || 'Un MJ') + ' t’invite · ' + members + ' membre' + (members > 1 ? 's' : '')) +
          (adv.description ? ' · ' + _esc(adv.description) : '') +
        '</span></div>' +
        '<div class="av-invite-actions">' +
          '<button type="button" class="av-btn is-quiet" data-action="_advDeclineInvitation" data-id="' + _esc(adv.id) + '">Refuser</button>' +
          '<button type="button" class="av-btn is-primary" data-action="_advAcceptInvitation" data-id="' + _esc(adv.id) + '">Rejoindre</button>' +
        '</div>' +
      '</article>';
    }).join('') +
  '</section>';
}

function _renderFilters(counts) {
  const filters = [
    ['all', 'Toutes'], ['gm', 'MJ'], ['player', 'Joueur'], ['archived', 'Archivées'],
  ];
  return `<div class="av-segments" role="group" aria-label="Filtrer les aventures">
    ${filters.map(([key, label]) => `<button type="button" aria-pressed="${_hub.filter === key}" data-action="_advFilter" data-filter="${key}">
      ${label}<span>${counts[key]}</span>
    </button>`).join('')}
  </div>`;
}

function _renderDirectory() {
  return `<section class="av-directory" aria-label="Mes aventures">
    <div class="av-tools">
      <label class="av-search">${icon('search')}<input type="search" value="${_esc(_hub.query)}" placeholder="Aventure, joueur, personnage…" aria-label="Rechercher une aventure" data-input="_advSearch"></label>
      <label class="av-sort" title="Trier les aventures">${icon('arrows-exchange')}
        <select aria-label="Trier les aventures" data-change="_advSort">
          <option value="recent"${_hub.sort === 'recent' ? ' selected' : ''}>Activité récente</option>
          <option value="next"${_hub.sort === 'next' ? ' selected' : ''}>Prochaine séance</option>
          <option value="name"${_hub.sort === 'name' ? ' selected' : ''}>Ordre alphabétique</option>
        </select>
      </label>
    </div>
    <div class="av-rows"></div>
  </section>`;
}

function _renderAdventureList(adventures) {
  if (!adventures.length) {
    const hasAny = STATE.adventures.length > 0;
    return `<div class="av-list-empty" role="status">${icon(hasAny ? 'search' : 'compass')}
      <strong>${hasAny ? 'Aucune aventure trouvée' : 'Pas encore d’aventure'}</strong>
      ${hasAny ? '<button type="button" class="av-link-btn" data-action="_advReset">Effacer les filtres</button>' : '<p>Crée une aventure ou accepte une invitation pour commencer.</p>'}
    </div>`;
  }
  return adventures.map(adv => {
    const current = STATE.adventure?.id === adv.id;
    const session = _nextSession(adv);
    const role = _role(adv);
    const char = role === 'Joueur' ? _characterOf(adv, STATE.user?.uid) : null;
    const name = _esc(adv.nom || 'Aventure sans nom');
    const count = _members(adv).length;
    const meta = role === 'Créateur' ? 'MJ · Créateur' : role;
    const date = session.date && !_isArchived(adv) ? _dateLabel(session.date) : '';
    return `<button type="button" class="av-row" aria-pressed="${_hub.selectedId === adv.id}" data-action="_advSelect" data-id="${_esc(adv.id)}" data-nav-page="aventures" data-nav-sub="${_esc(adv.id)}">
      ${_emblem(adv)}
      <span class="av-row-copy">
        <strong title="${name}">${name}</strong>
        <span class="av-row-role">${char ? _characterAvatar(char) : ''}<span>${char ? _esc(char.name) : meta}</span>
          <span>${count} membre${count > 1 ? 's' : ''}</span>
        </span>
        ${date ? `<span class="av-row-date">${icon('calendar')}${_esc(date)}${session.time ? ' · ' + _esc(session.time) : ''}</span>` : ''}
      </span>
      <span class="av-row-end">${current ? '<span class="av-current">Actuelle</span>' : ''}${icon('chevron-right')}</span>
    </button>`;
  }).join('');
}

function _sessionPanel(adv) {
  const session = _nextSession(adv);
  const canOpen = STATE.adventure?.id === adv.id && enabledFeaturesOf(adv).includes('agenda');
  const label = session.date ? session.date.toLocaleDateString('fr-FR', { weekday: 'long', month: 'long', day: 'numeric' }) : '';
  return `<section class="av-session">
    ${session.date ? `<time class="av-calendar" datetime="${localDayKey(session.date)}">
      <span>${session.date.toLocaleDateString('fr-FR', { month: 'short' }).replace('.', '')}</span><b>${session.date.getDate()}</b>
    </time>` : icon('calendar')}
    <div><h3>Prochaine séance${session.date ? `<span class="av-session-day"> · ${_esc(_relativeDay(session.date))}</span>` : ''}</h3>
      <strong>${label ? _esc(label + (session.slotLabel ? ' · ' + session.slotLabel : '')) : 'Aucune date prévue'}</strong>
      ${session.title && session.date ? `<p>${_esc(session.title)}</p>` : ''}
    </div>
    ${canOpen ? `<button type="button" class="av-link-btn" data-navigate="agenda">Agenda ${icon('arrow-up-right')}</button>`
      : ''}
  </section>`;
}

function _memberInfo(adv, uid) {
  const role = adventureRole(adv, uid);
  const char = _characterOf(adv, uid);
  const character = [char?.name, char?.detail].filter(Boolean).join(' · ');
  return `${_avatar(adv, uid)}
    <div class="av-member-name"><strong>${_esc(_nameOf(adv, uid))}${uid === STATE.user?.uid ? ' <small>(toi)</small>' : ''}</strong>
      ${character ? `<span title="${_esc(character)}">${_esc(character)}</span>` : ''}
    </div><span class="av-member-role${role !== 'Joueur' ? ' is-gm' : ''}">${role}</span>`;
}

function _renderDetail(adv) {
  if (!adv) return '';
  const members = _members(adv);
  const enabled = _enabledPages(adv);
  const current = STATE.adventure?.id === adv.id;
  const canManage = _canManage(adv);
  const canLeave = adv.createdBy !== STATE.user?.uid;
  const id = _esc(adv.id);
  const pending = canManage ? _pendingEmails(adv).length : 0;
  const role = _role(adv);
  const title = _esc(adv.nom || 'Aventure sans nom');
  const action = current ? `data-navigate="${enabled.includes('vtt') ? 'vtt' : 'dashboard'}"` : `data-action="pickAdventure" data-id="${id}"`;
  const manage = `data-action="openManageAdventureModal" data-id="${id}"`;
  return `<article class="av-detail" aria-labelledby="av-title" style="--adventure-color:${_colorOf(adv)}">
    <button type="button" class="av-back av-link-btn" data-action="_advCloseDetail">${icon('chevron-left')}Mes aventures</button>
    <div class="av-profile">
      <header class="av-detail-head">
        ${_emblem(adv, 'is-large')}
        <div class="av-heading">
          <div class="av-kicker">${_isArchived(adv) ? 'Archivée · ' : ''}${role === 'Créateur' ? 'Maître du jeu · Créateur' : role === 'MJ' ? 'Maître du jeu' : role}</div>
          <h2 tabindex="-1" id="av-title">${title}</h2>
        </div>
        <div class="av-detail-actions">
          ${canManage ? `<button type="button" class="av-btn" ${manage}>${icon('cog')}Gérer</button>` : ''}
          <button type="button" class="av-btn is-primary" ${action}>${icon(current && enabled.includes('vtt') ? 'dice' : 'arrow-right')}${current ? (enabled.includes('vtt') ? 'Jouer' : 'Ouvrir') : 'Entrer'}</button>
        </div>
      </header>
      ${adv.description ? `<p class="av-description">${_esc(adv.description)}</p>` : ''}
      ${!_isArchived(adv) ? _sessionPanel(adv) : ''}
    </div>
    <section class="av-roster">
      <div class="av-section-head">
        <h3>Membres <span>${members.length}</span></h3>
        ${canManage ? `<button type="button" class="av-link-btn" ${manage} data-tab="members">${icon('plus')}Inviter</button>` : ''}
      </div>
      <div class="av-roster-list">${members.map(uid => `<div class="av-member">${_memberInfo(adv, uid)}</div>`).join('')}</div>
      ${pending ? `<button type="button" class="av-link-btn av-pending" ${manage} data-tab="members">${icon('mail')}${pending} invitation${pending > 1 ? 's' : ''} en attente${icon('chevron-right')}</button>` : ''}
    </section>

    ${canManage ? `<details class="av-pages">
      <summary>${icon('layers')}Pages actives <span>${enabled.length} / ${TOGGLEABLE_FEATURES.length}</span>${icon('chevron')}</summary>
      <p>${TOGGLEABLE_FEATURES.filter(item => enabled.includes(item.key)).map(item => _esc(item.label)).join(' · ') || 'Aucune page optionnelle.'}</p>
      <button type="button" class="av-link-btn" ${manage} data-tab="pages">Configurer les pages ${icon('arrow-right')}</button>
    </details>` : ''}
    <footer class="av-end"><span>${_esc(_lastActivity(adv))}</span>
      ${canLeave ? `<button type="button" class="av-link-btn is-danger" data-action="_advLeaveAsk" data-id="${id}">${icon('logout')}Quitter l’aventure</button>` : ''}
    </footer>
  </article>`;
}

function _selectAdventure(id, { detail = true, focus = false, refresh = false } = {}) {
  const page = document.querySelector('#main-content > .av-page');
  if (!page) return;
  const adv = STATE.adventures.find(item => item.id === id);
  _hub.selectedId = adv?.id || '';
  page.classList.toggle('has-detail', !!adv && detail);
  page.classList.toggle('has-results', !!adv);
  const host = page.querySelector('.av-sheet');
  const same = host.dataset.id === _hub.selectedId;
  if (!same || refresh) {
    const top = same ? host.scrollTop : 0;
    const pagesOpen = same && host.querySelector('.av-pages')?.open;
    host.dataset.id = _hub.selectedId;
    host.innerHTML = _renderDetail(adv);
    if (pagesOpen) host.querySelector('.av-pages')?.setAttribute('open', '');
    host.scrollTop = top;
  }
  let selected;
  for (const row of page.querySelectorAll('.av-row')) {
    row.setAttribute('aria-pressed', String(row.dataset.id === id));
    if (row.dataset.id === id) selected = row;
  }
  if (refresh && selected && !same && selected.getClientRects().length) {
    const list = selected.parentElement;
    const box = selected.getBoundingClientRect();
    const bounds = list.getBoundingClientRect();
    if (box.top < bounds.top || box.bottom > bounds.bottom) list.scrollTop += box.top - bounds.top;
  }
  if (!focus) return;
  const mobile = page.querySelector('.av-back')?.getClientRects().length;
  if (mobile && detail) {
    window.scrollTo(0, 0);
    page.querySelector('.av-back').focus({ preventScroll: true });
  } else if (!detail && selected) {
    selected.focus({ preventScroll: true });
    selected.scrollIntoView({ block: 'nearest' });
  }
}

function _updateDirectory({ route = false } = {}) {
  const page = document.querySelector('#main-content > .av-page');
  if (!page) return;
  const adventures = STATE.adventures || [];
  const solo = adventures.length === 1 && !_isArchived(adventures[0]);
  page.classList.toggle('is-solo', solo);
  if (solo) {
    _hub.filter = 'all';
    _hub.query = '';
  }
  const wanted = route && adventures.find(adv => adv.id === getRouteSub('aventures'));
  let visible = _visibleAdventures(adventures);
  // Seul un lien direct ou Retour/Avance peut lever un filtre. Un changement
  // de filtre local ne doit jamais rouvrir le résultat qu'il vient d'exclure.
  if (wanted && !visible.includes(wanted)) {
    _hub.filter = _isArchived(wanted) ? 'archived' : 'all';
    _hub.query = '';
    visible = _visibleAdventures(adventures);
  }
  const input = page.querySelector('[data-input="_advSearch"]');
  if (input.value !== _hub.query) input.value = _hub.query;
  const counts = _counts(adventures);
  for (const button of page.querySelectorAll('[data-action="_advFilter"]')) {
    const key = button.dataset.filter;
    button.setAttribute('aria-pressed', String(key === _hub.filter));
    button.querySelector('span').textContent = counts[key];
  }
  const rows = page.querySelector('.av-rows');
  const top = rows.scrollTop;
  rows.innerHTML = _renderAdventureList(visible);
  rows.scrollTop = route ? top : 0;
  const selected = wanted || visible.find(adv => adv.id === _hub.selectedId) || visible[0];
  _selectAdventure(selected?.id, { detail: !!wanted, refresh: route });
  if (!wanted) setRouteSub('aventures', '', { replace: true });
}

async function renderAventuresPage() {
  const content = document.getElementById('main-content');
  if (!content) return;
  const uid = STATE.user?.uid;
  if (_hub.uid !== uid) {
    Object.assign(_hub, { uid, query: '', filter: 'all', sort: 'recent', selectedId: '', invitations: null, invitationsPromise: null });
    _manage.usersByAdventure.clear();
  }
  await _ensureInvitations();
  if (STATE.currentPage !== 'aventures' || uid !== STATE.user?.uid || !content.isConnected) return;
  content.innerHTML = `<div class="av-page">
    <header class="av-heading-bar">
      ${_renderFilters(_counts(STATE.adventures || []))}
      <div class="av-header-actions">
        <button type="button" class="av-btn is-quiet av-inbox" data-action="_advRefreshInvitations" aria-label="Vérifier les invitations reçues" title="Vérifier les invitations reçues">${icon('mail')}<span>Invitations</span></button>
        <button type="button" class="av-btn is-quiet" data-action="_advCreateFromBackup" title="Créer une aventure depuis une sauvegarde">${icon('download')}Importer</button>
        <button type="button" class="av-btn is-primary" data-action="openCreateAdventureModal">${icon('plus')}Nouvelle aventure</button>
      </div>
    </header>
    ${_renderInvitations()}
    <div class="av-split">${_renderDirectory()}<div class="av-sheet"></div></div>
  </div>`;
  _updateDirectory({ route: true });
  _watchAgendaSession();
}

function _metaFields(adv) {
  const edit = !!adv;
  const prefix = edit ? 'adv-edit' : 'adv';
  const color = edit ? _colorOf(adv) : FALLBACK_COLOR;
  return `<div class="av-identity-fields">
    <div class="av-preview" style="--adventure-color:${color}">
      <span class="av-emblem is-large" aria-hidden="true">${edit ? _esc(_monogram(adv.nom)) : '?'}</span>
      <div><strong>${_esc(adv?.nom || 'Nom de l’aventure')}</strong><small>${edit ? _members(adv).length + ' membre' + (_members(adv).length > 1 ? 's' : '') : _esc(STATE.profile?.pseudo || 'Créateur') + ' · MJ'}</small></div>
    </div>
    <label class="av-field"><span>Nom de l’aventure</span>
      <input id="${prefix}-nom" value="${_esc(adv?.nom)}" maxlength="60" required placeholder="La Chute des Dieux" data-input="_advCreatePreview"${edit ? '' : ' data-modal-initial-focus'}>
    </label>
    <fieldset class="av-palette"><legend>Couleur de l’emblème</legend>${_colorButtons(prefix + '-color', color)}</fieldset>
    <label class="av-field"><span>Description <small>Facultatif</small></span>
      <textarea id="${prefix}-desc" rows="4" placeholder="Présente le cadre de la campagne à tes joueurs…">${_esc(adv?.description)}</textarea>
    </label>
  </div>`;
}

function _closeButton() {
  return `<button type="button" class="av-close" data-action="_advClose" aria-label="Fermer">${icon('x')}</button>`;
}

function _renderCreateModal() {
  openModal('Créer une aventure', `<div class="av-create-v3" data-modal-draft-scope="adventure:create">
    <header class="av-modal-head"><h2>Nouvelle aventure</h2>${_closeButton()}</header>
    <div class="av-create-body">
      ${_metaFields(null)}
      <div class="av-alternatives">
        <button type="button" class="av-link-btn" data-action="_advCreateFromBackup">${icon('download')}Importer un fichier</button>
        <button type="button" class="av-link-btn" data-action="createDemoAdventure">${icon('dice')}Essayer la démo</button>
      </div>
    </div>
    <footer class="av-modal-footer">
      <button type="button" class="av-btn is-quiet" data-action="_advClose">Annuler</button>
      <button type="submit" class="av-btn is-primary" data-action="_doCreateAdventure">Créer l’aventure</button>
    </footer>
  </div>`);
}

export function openCreateAdventureModal() {
  _renderCreateModal();
}

// Aventure créée : depuis le sélecteur (compte neuf), l'app est encore masquée, donc
// on entre directement dans l'aventure ; depuis le hub, on y sélectionne sa ligne.
async function _showCreatedAdventure(adv) {
  if (isAdventurePickerOpen()) {
    const { pickAdventure } = await import('../core/init.js');
    await pickAdventure(adv.id);
    return;
  }

  refreshAdventureBadge();
  _hub.selectedId = adv.id;
  setRouteSub('aventures', adv.id);
  renderAventuresPage();
}

async function doCreateAdventure() {
  const nom = document.getElementById('adv-nom')?.value?.trim();
  const description = document.getElementById('adv-desc')?.value?.trim() || '';
  const color = document.querySelector('input[name="adv-color"]:checked')?.value || FALLBACK_COLOR;
  if (!nom) {
    showNotif('Donne un nom à ton aventure.', 'error');
    document.getElementById('adv-nom')?.focus();
    return false;
  }
  try {
    const adv = await createAdventure({ nom, emoji: '', description, color });
    closeModal();
    showNotif('Aventure créée.', 'success');
    await _showCreatedAdventure(adv);
  } catch (error) {
    showNotif(error.message || 'Erreur lors de la création.', 'error');
    return false;
  }
}

// Démo : une aventure normale, remplie d'une rencontre prête à jouer (~20 écritures).
// Déjà créée ? On la rouvre au lieu d'en empiler une deuxième.
export async function createDemoAdventure() {
  const uid = STATE.user?.uid;
  try {
    const { buildDemoCampaign, DEMO_NAME, DEMO_DESCRIPTION, DEMO_MAP } = await import('./demo-adventure.js');
    const existing = STATE.adventures.find(adv => adv.createdBy === uid && adv.nom === DEMO_NAME && !_isArchived(adv));
    closeModal();
    if (existing) { await _showCreatedAdventure(existing); return; }
    const adv = await createAdventure({ nom: DEMO_NAME, emoji: '', description: DEMO_DESCRIPTION, color: FALLBACK_COLOR });
    const result = await importAdventure(adv.id, buildDemoCampaign({
      uid, pseudo: STATE.profile?.pseudo || '', mapUrl: new URL(DEMO_MAP, document.baseURI).href,
    }));
    if (result.failed.length) console.warn('[aventures] démo incomplète', result.failed);
    showNotif(result.failed.length ? 'La démo est créée, mais une partie du contenu manque.' : 'La démo est prête. Ouvre la table pour jouer.',
      result.failed.length ? 'warning' : 'success');
    await _showCreatedAdventure(adv);
  } catch (error) {
    showNotif(error.message || 'Impossible de créer la démo.', 'error');
  }
}

function _manageContext(adv, allUsers) {
  const admins = adv.admins || [];
  const members = _members(adv);
  const profiles = adv.memberProfiles || {};
  const absorbed = new Set(Object.keys(adv.accountRelinks || {}));
  const memberSet = new Set(members);
  const charCount = new Map();
  (adv.id === STATE.adventure?.id ? STATE.characters || [] : []).forEach(char => {
    if (char?.uid) charCount.set(char.uid, (charCount.get(char.uid) || 0) + 1);
  });
  const emailByUid = new Map();
  allUsers.forEach(user => {
    if (user?.id && user?.email) emailByUid.set(user.id, String(user.email).trim().toLocaleLowerCase());
  });
  const emailOf = uid => {
    const profile = profiles[uid];
    return emailByUid.get(uid) || String(typeof profile === 'object' ? profile?.email || '' : '').trim().toLocaleLowerCase();
  };
  const replacementFor = uid => {
    if (absorbed.has(uid)) return '';
    const email = emailOf(uid);
    if (!email) return '';
    const candidates = allUsers.filter(user =>
      user.id !== uid && !memberSet.has(user.id) && String(user.email || '').toLocaleLowerCase() === email
    ).map(user => user.id);
    if (candidates.length) return candidates[0];
    const duplicates = members.filter(other => other !== uid && !absorbed.has(other) && emailOf(other) === email);
    if (!duplicates.length) return '';
    const target = duplicates.sort((a, b) => (charCount.get(a) || 0) - (charCount.get(b) || 0))[0];
    return (charCount.get(uid) || 0) > (charCount.get(target) || 0) ? target : '';
  };
  return { admins, members, replacementFor };
}

function _managePresentation(adv) {
  return `<h3>Identité de l’aventure</h3>
    ${_metaFields(adv)}
    <div class="av-pane-actions">
      <button type="button" class="av-btn is-primary" data-action="_advSaveMeta" data-id="${_esc(adv.id)}">Enregistrer</button>
    </div>`;
}

function _inviteLinkBlock(adv) {
  const link = activeInviteLink(adv);
  const id = _esc(adv.id);
  if (!link) return `<div class="av-link-line">
    <button type="button" class="av-link-btn" data-action="_advLinkCreate" data-id="${id}">${icon('arrow-up-right')}Créer un lien d’invitation</button>
    <small>Valable ${INVITE_LINK_DAYS} jours</small>
  </div>`;
  const until = new Date(link.until).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
  return `<div class="av-invite-field">
    <input readonly data-no-draft aria-label="Lien d’invitation" id="adv-invite-link" value="${_esc(inviteLinkUrl(adv.id, link.token))}">
    <button type="button" class="av-btn" data-action="_advLinkCopy">${icon('copy')}Copier</button>
  </div>
  <div class="av-link-line"><small>Toute personne qui a ce lien peut rejoindre l’aventure jusqu’au ${_esc(until)}.</small>
    <button type="button" class="av-link-btn is-danger" data-action="_advLinkDisable" data-id="${id}">Désactiver</button>
  </div>`;
}

function _memberRows(adv, context) {
  return context.members.map(uid => {
    const creator = uid === adv.createdBy;
    const admin = context.admins.includes(uid);
    const replacement = context.replacementFor(uid);
    const attrs = `data-adv-id="${_esc(adv.id)}" data-uid="${_esc(uid)}"`;
    const name = _esc(_nameOf(adv, uid));
    return `<div class="av-manage-member">
      ${_memberInfo(adv, uid)}
      <div class="av-member-buttons">
        ${replacement && !creator ? `<button type="button" class="av-btn" data-action="_advRelink" data-adv-id="${_esc(adv.id)}" data-old-uid="${_esc(uid)}" data-new-uid="${_esc(replacement)}">Réassocier</button>` : ''}
        ${!admin && !creator ? `<button type="button" class="av-btn" data-action="_advPromote" ${attrs} aria-label="Nommer ${name} MJ">Nommer MJ</button>` : ''}
        ${!creator && uid !== STATE.user?.uid ? `<button type="button" class="av-close is-danger" data-action="_advRemove" ${attrs} title="Retirer ${name}" aria-label="Retirer ${name}">${icon('trash')}</button>` : ''}
      </div>
    </div>`;
  }).join('');
}

function _manageMembers(adv) {
  const id = _esc(adv.id);
  const pending = _pendingEmails(adv);
  const context = _manageContext(adv, _manage.usersByAdventure.get(adv.id) || []);
  return `<h3>Inviter à la table</h3>
    <div class="av-invite-field">
      <input type="email" required data-no-dirty-guard id="adv-invite-email" aria-label="Adresse e-mail" placeholder="joueur@exemple.fr" inputmode="email" autocomplete="off">
      <button type="button" class="av-btn is-primary" data-action="_advInvite" data-id="${id}">${icon('mail')}Inviter</button>
    </div>
    ${_inviteLinkBlock(adv)}
    ${pending.length ? `<details class="av-pending-list"><summary>${icon('chevron')}Invitations en attente (${pending.length})</summary>
      ${pending.map(email => `<div><span>${_esc(email)}</span>
        <button type="button" class="av-link-btn is-danger" data-action="_advCancelInvite" data-adv-id="${id}" data-email="${_esc(email)}">Annuler</button></div>`).join('')}
    </details>` : ''}
    <div class="av-section-head">
      <h3>Membres <span>${context.members.length}</span></h3>
      ${context.members.length > 5 ? `<label class="av-search">${icon('search')}<input type="search" aria-label="Filtrer les membres" placeholder="Filtrer…" data-input="_advMemberSearch"></label>` : ''}
    </div>
    <div class="av-members-list">${_memberRows(adv, context)}<p class="av-no-member" role="status">Aucun membre trouvé.</p></div>
    ${STATE.isSuperAdmin ? `<div class="av-relink">
      ${_manage.usersByAdventure.has(adv.id) ? '<small>Comptes vérifiés. Les doublons détectés peuvent être réassociés.</small>' :
        `<button type="button" class="av-link-btn" data-action="_advCheckAccounts" data-id="${id}">Vérifier les comptes en double</button>`}
    </div>` : ''}`;
}

const FEATURE_ICONS = {
  characters: 'user', story: 'book', agenda: 'calendar', bestiaire: 'paw', shop: 'bag',
  collection: 'layers', achievements: 'trophy', map: 'map', world: 'globe', diapo: 'layers',
  npcs: 'users', players: 'swords', bastion: 'castle', recettes: 'scroll', vtt: 'dice', statistiques: 'chart',
};

function _managePages(adv) {
  const enabled = new Set(_enabledPages(adv));
  const controls = TOGGLEABLE_FEATURES.map(feature => {
    const locked = !isFeatureAllowedByPlan(feature.key, STATE.profile, adv);
    const on = !locked && enabled.has(feature.key);
    return `<button type="button" class="av-feature-toggle${on ? ' is-on' : ''}" data-action="_advToggleFeature" data-adv-id="${_esc(adv.id)}" data-feature="${feature.key}" aria-pressed="${on}"${locked ? ' aria-disabled="true"' : ''}>
      ${icon(FEATURE_ICONS[feature.key])}<span>${_esc(feature.label)}</span>
      ${locked ? `<small>${icon('lock')}Premium</small>` : '<i aria-hidden="true"></i>'}
    </button>`;
  }).join('');
  return `<h3>Pages de l’aventure</h3>
    <p>Choisis les pages accessibles au groupe. <span class="av-page-status" role="status">${_manage.pageEdits.has(adv.id) ? 'Enregistrement…' : 'Enregistrement automatique.'}</span></p>
    <div class="av-feature-grid">${controls}</div>`;
}

function _manageBackup(adv) {
  const locked = !hasAdventurePremiumAccess(adv);
  const control = (action, label) => `<button type="button" class="av-btn" data-action="${action}" data-id="${_esc(adv.id)}"${locked ? ' disabled' : ''}>${label}</button>`;
  return `<h3>Sauvegardes</h3>
    ${locked ? `<p class="av-lock">${icon('lock')}L’export et la restauration nécessitent une aventure Premium.</p>` : ''}
    <div class="av-setting">
      <div><h4>Exporter la campagne</h4>
        <p>Télécharge les données de l’aventure dans un fichier JSON.</p>
        <label class="av-option"><input type="checkbox" data-no-dirty-guard id="adv-export-discussions"${locked ? ' disabled' : ''}>
          <span>Inclure les réactions et commentaires des hauts-faits<small>Environ 3 lectures supplémentaires par haut-fait.</small></span>
        </label>
      </div>
      ${control('_advExport', 'Exporter')}
    </div>
    <div class="av-setting">
      <div><h4>Restaurer une sauvegarde</h4>
        <p>Le fichier remplace les données correspondantes. Les autres sont conservées. Tu pourras vérifier avant de confirmer.</p>
      </div>
      ${control('_advImport', 'Restaurer')}
    </div>`;
}

function _manageDanger(adv) {
  const archived = _isArchived(adv);
  return `<h3>Archivage${STATE.isSuperAdmin ? ' et suppression' : ''}</h3>
    <div class="av-setting">
      <div><h4>${archived ? 'Réactiver' : 'Archiver'} l’aventure</h4>
        <p>${archived ? 'L’aventure réapparaîtra dans la liste principale.' : 'L’aventure sera rangée dans « Archivées ». Tu pourras la réactiver ici, sans perdre son contenu.'}</p>
      </div>
      <button type="button" class="av-btn" data-action="_advArchive" data-id="${_esc(adv.id)}">${archived ? 'Réactiver' : 'Archiver'}</button>
    </div>
    ${STATE.isSuperAdmin ? `<div class="av-setting is-destructive">
      <div><h4>Supprimer définitivement</h4>
        <p>Cette action est irréversible pour tous les membres.</p>
        <label class="av-field"><span>Recopie « ${_esc(adv.nom)} » pour confirmer.</span>
          <input id="adv-delete-name" autocomplete="off" data-no-dirty-guard data-input="_advVerifyDelete"></label>
      </div>
      <button type="button" class="av-btn is-danger" data-action="_advDelete" data-id="${_esc(adv.id)}" disabled>Supprimer</button>
    </div>` : ''}`;
}

// Une fenêtre unique : passer d’une section à l’autre conserve les saisies et le défilement.
function _manageTab(tab) {
  const root = document.querySelector('#modal-body .adv-manage-v3');
  if (!root || !MANAGE_TABS.some(([key]) => key === tab)) return;
  for (const button of root.querySelectorAll('[data-tab]')) {
    button.setAttribute('aria-pressed', String(button.dataset.tab === tab));
  }
  for (const pane of root.querySelectorAll('[data-pane]')) {
    pane.hidden = pane.dataset.pane !== tab;
  }
}

function _managePane(key, adv) {
  return { presentation: _managePresentation, members: _manageMembers, pages: _managePages,
    backup: _manageBackup, danger: _manageDanger }[key](adv);
}

export function openManageAdventureModal(adventureId, tab = 'presentation') {
  const adv = STATE.adventures.find(item => item.id === adventureId);
  if (!adv || !_canManage(adv)) return;
  if (!MANAGE_TABS.some(([key]) => key === tab)) tab = 'presentation';
  const name = adv.nom || 'Aventure sans nom';
  const id = _esc(adventureId);
  const counts = { members: _members(adv).length, pages: _enabledPages(adv).length };
  const nav = MANAGE_TABS.map(([key, label, glyph]) => `<button type="button" data-action="_advManageTab" data-tab="${key}" aria-controls="av-pane-${key}" aria-pressed="${key === tab}">
    ${icon(glyph)}<span>${label}</span>${key in counts ? `<small>${counts[key]}</small>` : ''}
  </button>`).join('');
  const panes = MANAGE_TABS.map(([key, label]) => `<section class="av-manage-pane" data-pane="${key}" id="av-pane-${key}" aria-label="${label}"${key === tab ? '' : ' hidden'}>${_managePane(key, adv)}</section>`).join('');
  openModal('Gérer ' + name, `<div class="adv-manage-v3" data-id="${id}" data-modal-draft-scope="adventure:edit:${id}">
    <header class="av-modal-head">${_emblem(adv)}
      <div><small>Gestion de l’aventure</small><h2 title="${_esc(name)}">${_esc(name)}</h2></div>
      ${_closeButton()}
    </header>
    <div class="av-manage-layout">
      <nav aria-label="Gestion de l’aventure">${nav}</nav>
      ${panes}
    </div>
  </div>`);
}

function _filterMembers(input) {
  const query = adventureSearchKey(input.value);
  const pane = input.closest('.av-manage-pane');
  for (const row of pane.querySelectorAll('.av-manage-member')) {
    row.hidden = !adventureSearchKey(row.querySelector('.av-member-name').textContent).includes(query);
  }
}

// Après une écriture, n’actualiser que la partie concernée. Ne jamais rouvrir
// une fenêtre fermée entre-temps ni remplacer celle d’une autre aventure.
function _refreshPane(id, key) {
  const root = document.querySelector('#modal-body .adv-manage-v3');
  const adv = STATE.adventures.find(item => item.id === id);
  if (!adv || !_canManage(adv)) return;
  if (root?.dataset.id === id && root.closest('.show')) {
    const pane = root.querySelector(`[data-pane="${key}"]`);
    const top = pane.scrollTop;
    const search = pane.querySelector('input[type="search"]')?.value || '';
    const pending = pane.querySelector('details')?.open;
    const email = pane.querySelector('#adv-invite-email')?.value || '';
    pane.innerHTML = _managePane(key, adv);
    if (key === 'members') {
      root.querySelector('[data-tab="members"] small').textContent = _members(adv).length;
      const field = pane.querySelector('input[type="search"]');
      if (field && search) {
        field.value = search;
        _filterMembers(field);
      }
      if (pending) pane.querySelector('details')?.setAttribute('open', '');
      pane.querySelector('#adv-invite-email').value = email;
    } else if (key === 'presentation') {
      root.querySelector('.av-modal-head .av-emblem').outerHTML = _emblem(adv);
      const title = root.querySelector('.av-modal-head h2');
      title.textContent = title.title = adv.nom;
      document.getElementById('modal-title').dataset.title = 'Gérer ' + adv.nom;
      document.getElementById('modal-title-text').textContent = 'Gérer ' + adv.nom;
      root.querySelector('[data-pane="danger"]').innerHTML = _manageDanger(adv);
    }
    pane.scrollTop = top;
  }
  _updateDirectory({ route: true });
}

function _verifyDelete(input) {
  const root = input.closest('.adv-manage-v3');
  const adv = STATE.adventures.find(item => item.id === root.dataset.id);
  root.querySelector('[data-action="_advDelete"]').disabled = !input.value.trim() || input.value.trim() !== adv?.nom?.trim();
}

function _previewName(input) {
  const preview = input.closest('.av-identity-fields').querySelector('.av-preview');
  preview.querySelector('strong').textContent = input.value.trim() || 'Nom de l’aventure';
  preview.querySelector('.av-emblem').textContent = _monogram(input.value);
}

async function saveAdventureMeta(advId) {
  const nom = document.getElementById('adv-edit-nom')?.value?.trim();
  const description = document.getElementById('adv-edit-desc')?.value?.trim() || '';
  const color = document.querySelector('input[name="adv-edit-color"]:checked')?.value || FALLBACK_COLOR;
  if (!nom) {
    showNotif('Le nom ne peut pas être vide.', 'error');
    document.getElementById('adv-edit-nom')?.focus();
    return false;
  }
  try {
    await updateAdventureMeta(advId, { nom, description, color });
    refreshAdventureBadge();
    showNotif('Aventure mise à jour.', 'success');
    _refreshPane(advId, 'presentation');
  } catch (error) {
    showNotif(error.message || 'Échec de la modification.', 'error');
    return false;
  }
}

async function archiveAdventure(advId) {
  const adv = STATE.adventures.find(item => item.id === advId);
  if (!adv) return;
  try {
    await updateAdventureMeta(advId, { status: _isArchived(adv) ? 'active' : 'archived' });
    refreshAdventureBadge();
    closeModal();
    _hub.filter = _isArchived(adv) ? 'all' : 'archived';
    _hub.selectedId = advId;
    setRouteSub('aventures', advId, { replace: true });
    showNotif(_isArchived(adv) ? 'Aventure réactivée.' : 'Aventure archivée.', 'success');
    renderAventuresPage();
  } catch (error) {
    showNotif(error.message || 'Échec de la modification.', 'error');
  }
}

async function acceptHubInvitation(id) {
  const invitation = (_hub.invitations || []).find(item => item.id === id);
  if (!invitation) return;
  try {
    const joined = await acceptInvitation(invitation);
    _hub.invitations = (_hub.invitations || []).filter(item => item.id !== id);
    const { pickAdventure } = await import('../core/init.js');
    if (await pickAdventure(joined.id)) showNotif('Invitation acceptée.', 'success');
  } catch (error) {
    showNotif(error.message || 'Impossible d’accepter cette invitation.', 'error');
  }
}

async function declineHubInvitation(id) {
  const invitation = (_hub.invitations || []).find(item => item.id === id);
  if (!invitation) return;
  try {
    await declineInvitation(invitation);
    _hub.invitations = (_hub.invitations || []).filter(item => item.id !== id);
    showNotif('Invitation refusée.', 'success');
    const section = document.querySelector('.av-page .av-invitations');
    if (section) section.outerHTML = _renderInvitations();
  } catch (error) {
    showNotif(error.message || 'Impossible de refuser cette invitation.', 'error');
  }
}

async function exportAdventureBackup(advId, button) {
  const adv = STATE.adventures.find(item => item.id === advId);
  if (!hasAdventurePremiumAccess(adv)) {
    showNotif('Les backups complets sont réservés aux aventures Premium.', 'info');
    return;
  }
  const label = button?.textContent;
  if (button) {
    button.disabled = true;
    button.textContent = 'Export en cours…';
  }
  try {
    const includeDiscussions = document.getElementById('adv-export-discussions')?.checked === true;
    const payload = await exportAdventure(advId, { includeDiscussions });
    const total = Object.values(payload.collections).reduce((count, items) => count + items.length, 0);
    const slug = slugify(adv?.nom || 'campagne') || 'campagne';
    const filename = 'campagne-' + slug + '-' + new Date().toISOString().slice(0, 10) + '.json';
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      link.remove();
      URL.revokeObjectURL(url);
    }, 100);
    const unreadable = (payload.omitted || []).filter(name => name.endsWith(':error')).map(name => name.slice(0, -6));
    if (unreadable.length) showNotif(filename + ' — sauvegarde PARTIELLE : illisible(s) : ' + unreadable.join(', ') + ' (' + total + ' document(s)).', 'error');
    else showNotif(filename + ' — ' + total + ' document(s) sauvegardé(s)' + (includeDiscussions ? '' : ', sans les discussions des hauts-faits') + '.', 'success');
  } catch (error) {
    showNotif('Échec de l’export : ' + error.message, 'error');
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = label;
    }
  }
}

function createAdventureFromBackup() {
  if (!hasPremiumAccess()) {
    showNotif('La création depuis backup est réservée aux comptes Premium.', 'info');
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json,.json';
  input.hidden = true;
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    let payload;
    try {
      payload = JSON.parse(await file.text());
    } catch {
      showNotif('Fichier JSON invalide.', 'error');
      return;
    }
    if (payload?.type !== 'le-grand-jdr.campaign' || !payload.collections) {
      showNotif('Ce fichier n’est pas un backup de campagne.', 'error');
      return;
    }
    const meta = payload.adventure || {};
    const nom = String(meta.nom || '').trim() || 'Campagne restaurée';
    const total = Object.values(payload.collections).reduce((count, items) => count + (Array.isArray(items) ? items.length : 0), 0);
    const ok = await confirmModal(
      'Créer une nouvelle aventure « ' + _esc(nom) + ' » et restaurer <strong>' + total + '</strong> document(s) ?<br><br>Tu en seras l’unique MJ. Les anciens membres devront être invités de nouveau.',
      { title: 'Créer depuis un backup', confirmLabel: 'Créer et restaurer', danger: false, icon: '' }
    );
    if (!ok) return;
    try {
      const adv = await createAdventure({ nom, emoji: '', description: meta.description || '', color: meta.color || FALLBACK_COLOR });
      closeModal();
      const result = await importAdventure(adv.id, payload);
      await _showCreatedAdventure(adv);
      showNotif(result.failed.length ? 'Aventure créée avec certains échecs de restauration.' : 'Aventure restaurée.', result.failed.length ? 'error' : 'success');
    } catch (error) {
      showNotif('Échec : ' + error.message, 'error');
    }
  });
  document.body.appendChild(input);
  input.click();
}

function importAdventureBackup(advId) {
  const adv = STATE.adventures.find(item => item.id === advId);
  if (!hasAdventurePremiumAccess(adv)) {
    showNotif('La restauration est réservée aux aventures Premium.', 'info');
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'application/json,.json';
  input.hidden = true;
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.remove();
    if (!file) return;
    let payload;
    try {
      payload = JSON.parse(await file.text());
    } catch {
      showNotif('Fichier JSON invalide.', 'error');
      return;
    }
    if (payload?.type !== 'le-grand-jdr.campaign' || !payload.collections) {
      showNotif('Ce fichier n’est pas un backup de campagne.', 'error');
      return;
    }
    const total = Object.values(payload.collections).reduce((count, items) => count + (Array.isArray(items) ? items.length : 0), 0);
    const mismatch = payload.adventureId && payload.adventureId !== advId;
    const ok = await confirmModal(
      'Restaurer <strong>' + total + '</strong> document(s) dans <strong>' + _esc(adv?.nom || advId) + '</strong> ?<br><br>Les documents portant le même identifiant seront écrasés. Aucune donnée absente du backup ne sera supprimée.' + (mismatch ? '<br><br>Attention : ce backup vient d’une autre aventure.' : ''),
      { title: 'Restaurer la campagne', confirmLabel: 'Restaurer', icon: '' }
    );
    if (!ok) return;
    try {
      const result = await importAdventure(advId, payload);
      showNotif(result.failed.length ? 'Restauration partielle : ' + result.written + ' document(s).' : result.written + ' document(s) restauré(s).', result.failed.length ? 'error' : 'success');
    } catch (error) {
      showNotif('Échec de la restauration : ' + error.message, 'error');
    }
  });
  document.body.appendChild(input);
  input.click();
}

async function leaveAdventure(advId) {
  const adv = STATE.adventures.find(item => item.id === advId);
  if (!adv || adv.createdBy === STATE.user?.uid) return;
  try {
    if (STATE.adventure?.id !== advId && !await selectAdventure(adv)) return;
    const characters = await loadMyCharacters(advId);
    if (characters.length) {
      const { purgeCharacters } = await import('./characters/forms.js');
      await purgeCharacters(characters.map(character => character.id));
    }
    await removeSelfFromAdventure(advId);
    unwatchAll();
    const adventures = STATE.adventures;
    showNotif('Tu as quitté « ' + adv.nom + ' ».', 'success');
    const { showAdventurePicker } = await import('../core/layout.js');
    showAdventurePicker(adventures);
  } catch (error) {
    console.error('[leaveAdventure]', error);
    showNotif(error.message || 'Impossible de quitter cette aventure.', 'error');
  }
}

async function deleteAdventureAndRefresh(advId) {
  const adv = STATE.adventures.find(item => item.id === advId);
  const typed = document.getElementById('adv-delete-name')?.value?.trim();
  if (!STATE.isSuperAdmin || !adv || !typed || typed !== String(adv.nom || '').trim()) {
    showNotif('Saisis exactement le nom de l’aventure.', 'error');
    return;
  }
  try {
    await deleteAdventure(advId);
    closeModal();
    refreshAdventureBadge();
    showNotif('Aventure supprimée.', 'success');
    if (!STATE.adventure || !STATE.adventures.length) {
      unwatchAll();
      const { showAdventurePicker } = await import('../core/layout.js');
      showAdventurePicker(STATE.adventures);
      return;
    }
    _hub.selectedId = STATE.adventure?.id || STATE.adventures[0]?.id || '';
    setRouteSub('aventures', _hub.selectedId, { replace: true });
    renderAventuresPage();
  } catch (error) {
    showNotif(error.message || 'Échec de la suppression.', 'error');
  }
}

async function inviteAdventurePlayer(advId) {
  const input = document.getElementById('adv-invite-email');
  const email = input?.value?.trim();
  if (!email || !input.checkValidity()) {
    input?.reportValidity();
    return;
  }
  try {
    await inviteByEmail(advId, email);
    if (input.value.trim() === email) input.value = '';

    showNotif('Invitation envoyée à ' + email + '.', 'success');
    _refreshPane(advId, 'members');
  } catch (error) {
    showNotif(error.message || 'Échec de l’invitation.', 'error');
  }
}

async function changeInviteLink(advId, change, message) {
  try {
    await change(advId);
    showNotif(message, 'success');
    _refreshPane(advId, 'members');
  } catch (error) {
    showNotif(error.message || 'Échec de la modification du lien.', 'error');
  }
}

async function copyInviteLink() {
  const input = document.getElementById('adv-invite-link');
  try {
    await copyText(input.value);
    showNotif('Lien copié.', 'success');
  } catch {
    input?.select();
    showNotif('Copie impossible. Le lien est sélectionné, copie-le avec Ctrl+C.', 'warning');
  }
}

function _showPageSelection(adv, status) {
  const root = document.querySelector('#modal-body .adv-manage-v3');
  if (root?.dataset.id !== adv.id) return;
  const keys = _enabledPages(adv);
  root.querySelector('[data-tab="pages"] small').textContent = keys.length;
  root.querySelector('.av-page-status').textContent = status;
  for (const button of root.querySelectorAll('.av-feature-toggle')) {
    const on = keys.includes(button.dataset.feature);
    button.classList.toggle('is-on', on);
    button.setAttribute('aria-pressed', String(on));
  }
}

// Ne jamais lancer deux écritures concurrentes de la liste complète. Si le MJ
// continue à cliquer, le prochain envoi regroupe tous les choix intermédiaires.
async function _savePageSelection(id, edit) {
  let failed = false;
  try {
    let sent;
    do {
      sent = edit.keys;
      await setAdventureFeatures(id, sent);
      if (_manage.pageEdits.get(id) !== edit) return;
    } while (edit.keys !== sent);
  } catch (error) {
    if (_manage.pageEdits.get(id) !== edit) return;
    failed = true;
    showNotif(error.message || 'Échec de la modification.', 'error');
  }
  _manage.pageEdits.delete(id);
  const adv = STATE.adventures.find(item => item.id === id);
  if (!adv) return;
  _showPageSelection(adv, failed ? 'Échec : dernier réglage enregistré rétabli.' : 'Enregistré.');
  if (STATE.adventure?.id === id) applyFeatureVisibility();
  _updateDirectory({ route: true });
}

function toggleAdventureFeature(button) {
  const { advId, feature } = button.dataset;
  const adv = STATE.adventures.find(item => item.id === advId);
  if (!adv || !_canManage(adv)) return;
  if (isPremiumFeature(feature) && !isFeatureAllowedByPlan(feature, STATE.profile, adv)) {
    showNotif('Cette page est réservée aux aventures Premium.', 'info');
    return;
  }
  const pending = _manage.pageEdits.get(advId);
  const edit = pending || {};
  const keys = _enabledPages(adv);
  edit.keys = keys.includes(feature) ? keys.filter(key => key !== feature) : [...keys, feature];
  _manage.pageEdits.set(advId, edit);
  _showPageSelection(adv, 'Enregistrement…');
  if (!pending) void _savePageSelection(advId, edit);
}

async function cancelAdventureInvite(advId, email) {
  try {
    await cancelInvite(advId, email);

    showNotif('Invitation annulée.', 'success');
    _refreshPane(advId, 'members');
  } catch (error) {
    showNotif(error.message || 'Échec de l’annulation.', 'error');
  }
}

async function removeAdventurePlayer(advId, uid) {
  try {
    const adv = STATE.adventures.find(a => a.id === advId);
    if (!adv || uid === STATE.user?.uid || uid === adv.createdBy) return;
    const hadLink = !!activeInviteLink(adv);
    const ok = await confirmModal('Retirer <strong>' + _esc(_nameOf(adv, uid)) + '</strong> de cette aventure ?' +
      (hadLink ? '<br>Le lien d’invitation sera également désactivé.' : ''),
    { title: 'Retirer un membre', confirmLabel: 'Retirer', danger: true, icon: '' });
    if (!ok) return;
    await removePlayerFromAdventure(advId, uid);

    showNotif(hadLink ? 'Joueur retiré. Le lien d’invitation est désactivé.' : 'Joueur retiré.', 'success');
    _refreshPane(advId, 'members');
  } catch (error) {
    showNotif(error.message || 'Échec du retrait.', 'error');
  }
}

async function promoteAdventurePlayer(advId, uid) {
  try {
    const adv = STATE.adventures.find(item => item.id === advId);
    if (!adv || !await confirmModal('<strong>' + _esc(_nameOf(adv, uid)) + '</strong> aura accès aux réglages de l’aventure et aux informations réservées au MJ.',
      { title: 'Nommer maître du jeu ?', confirmLabel: 'Nommer MJ', danger: false, icon: '' })) return;
    await promoteToAdmin(advId, uid);

    showNotif('Joueur nommé MJ.', 'success');
    _refreshPane(advId, 'members');
  } catch (error) {
    showNotif(error.message || 'Échec de la promotion.', 'error');
  }
}

async function relinkAdventurePlayer(advId, oldUid, newUid) {
  if (!newUid || newUid === oldUid) return;
  const ok = await confirmModal(
    'Réassocier ce joueur à son nouveau compte ? Son accès et ses personnages seront transférés.',
    { title: 'Réassocier le joueur', confirmLabel: 'Réassocier', danger: false, icon: '' }
  );
  if (!ok) return;
  try {
    const result = await relinkPlayerAccount(advId, oldUid, newUid);

    showNotif('Compte réassocié — ' + result.migrated + ' personnage(s) transféré(s).', 'success');
    _refreshPane(advId, 'members');
  } catch (error) {
    showNotif(error.message || 'Échec de la réassociation.', 'error');
  }
}

import PAGES from './pages.js';
import { localDayKey } from '../shared/format.js';
PAGES.aventures = renderAventuresPage;

document.addEventListener('app:modal-draft-restored', () => {
  if (document.querySelector('#modal-body .adv-manage-v3')) _manageTab('presentation');
});

document.addEventListener('app:session-releasing', () => {
  _hub.uid = null;
  _hub.invitations = null;
  _hub.invitationsPromise = null;
  _manage.usersByAdventure.clear();
  _manage.pageEdits.clear();
});

document.addEventListener('app:adventure-changed', () => {
  _hub.agendaAdventureId = '';
  _hub.agendaSession = undefined;
  _hub.agendaWatchMounted = false;
  _hub.selectedId = '';
  _hub.filter = 'all';
  _hub.query = '';
  _manage.usersByAdventure.clear();
});

document.addEventListener('app:page-changed', () => {
  // navigate() désabonne la page précédente, y compris si on revient sur la même.
  _hub.agendaWatchMounted = false;
});

document.addEventListener('app:route-sub-changed', (event) => {
  const { page, sub } = event.detail || {};
  if (page !== 'aventures' || !document.querySelector('.av-page')) return;
  if (sub && !STATE.adventures.some(adv => adv.id === sub)) return;
  event.preventDefault();
  _hub.selectedId = sub || _hub.selectedId;
  _updateDirectory({ route: true });
});

registerActions({
  openCreateAdventureModal: () => openCreateAdventureModal(),
  openManageAdventureModal: button => openManageAdventureModal(button.dataset.id, button.dataset.tab),
  _advClose: () => closeModal(),
  _advFilter: button => {
    _hub.filter = button.dataset.filter;
    _updateDirectory();
  },
  _advSort: select => {
    _hub.sort = select.value;
    _updateDirectory();
  },
  _advSearch: input => {
    _hub.query = input.value;
    _updateDirectory();
  },
  _advReset: () => {
    _hub.filter = 'all';
    _hub.query = '';
    _updateDirectory();
    document.querySelector('.av-directory input')?.focus();
  },
  _advSelect: button => {
    setRouteSub('aventures', button.dataset.id);
    _selectAdventure(button.dataset.id, { focus: true });
  },
  _advCloseDetail: () => {
    setRouteSub('aventures', '', { replace: true });
    _selectAdventure(_hub.selectedId, { detail: false, focus: true });
  },
  _advLeaveAsk: async button => {
    const adv = STATE.adventures.find(item => item.id === button.dataset.id);
    if (!adv || adv.createdBy === STATE.user?.uid) return;
    if (await confirmModal('Tes personnages et leur contenu seront définitivement supprimés de cette aventure.', {
      title: 'Quitter ' + (adv.nom || 'cette aventure') + ' ?',
      confirmLabel: 'Quitter et supprimer', danger: true, icon: '',
    })) await leaveAdventure(adv.id);
  },
  _advRefreshInvitations: _refreshInvitations,
  _advAcceptInvitation: button => acceptHubInvitation(button.dataset.id),
  _advDeclineInvitation: button => declineHubInvitation(button.dataset.id),
  _advCreatePreview: _previewName,
  _advMemberSearch: _filterMembers,
  _advVerifyDelete: _verifyDelete,
  _advCheckAccounts: async button => {
    const adv = STATE.adventures.find(item => item.id === button.dataset.id);
    if (!STATE.isSuperAdmin || !adv) return;
    const users = await loadAllUsers(adv);
    if (!users.length) return showNotif('Vérification indisponible.', 'warning');
    if (!STATE.isSuperAdmin || !button.isConnected) return;
    _manage.usersByAdventure.set(adv.id, users.map(({ id, email }) => ({ id, email })));
    _refreshPane(adv.id, 'members');
  },
  _advPickColor: input => {
    if (!input.checked) return;
    input.closest('.av-identity-fields').querySelector('.av-preview').style.setProperty('--adventure-color', input.value);
  },
  _doCreateAdventure: () => doCreateAdventure(),
  _advCreateFromBackup: () => createAdventureFromBackup(),
  _advManageTab: button => _manageTab(button.dataset.tab),
  _advSaveMeta: button => saveAdventureMeta(button.dataset.id),
  _advArchive: button => archiveAdventure(button.dataset.id),
  _advDelete: button => deleteAdventureAndRefresh(button.dataset.id),
  _advExport: button => exportAdventureBackup(button.dataset.id, button),
  _advImport: button => importAdventureBackup(button.dataset.id),
  _advInvite: button => inviteAdventurePlayer(button.dataset.id),
  _advLinkCreate: button => changeInviteLink(button.dataset.id, createInviteLink, 'Lien créé. Copie-le et envoie-le à tes joueurs.'),
  _advLinkDisable: button => changeInviteLink(button.dataset.id, disableInviteLink, 'Lien désactivé.'),
  _advLinkCopy: () => copyInviteLink(),
  _advCancelInvite: button => cancelAdventureInvite(button.dataset.advId, button.dataset.email),
  _advToggleFeature: button => toggleAdventureFeature(button),
  _advPromote: button => promoteAdventurePlayer(button.dataset.advId, button.dataset.uid),
  _advRemove: button => removeAdventurePlayer(button.dataset.advId, button.dataset.uid),
  _advRelink: button => relinkAdventurePlayer(button.dataset.advId, button.dataset.oldUid, button.dataset.newUid),
});
