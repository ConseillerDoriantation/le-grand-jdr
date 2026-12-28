// Tableau de bord : une séance sélectionnée, un seul espace de travail.
// Le mode joueur est une projection en lecture seule. Jamais de mutation de STATE.user/isAdmin.
import { STATE } from '../core/state.js';
import { saveDoc, mutateInCol, loadCollection, subscribeDoc, batchSaveInCol } from '../data/firestore.js';
import { _esc as esc, plural } from '../shared/html.js';
import { lsJson } from '../shared/local-storage.js';
import { chooseTablePrep, prepChoice, prepScope, previousPrep, readPrep, rememberPrep, updatePrep, prepFile, parsePrepFile } from '../shared/campaign-prep.js';
import { confirmModal } from '../shared/modal.js';
import { expectedParty } from '../shared/table-session.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { dashboardAvailability } from '../shared/global-qol.js';
import { localDayKey } from '../shared/format.js';
import { agendaSessionTime } from '../shared/agenda-sessions.js';
import { isFeatureEnabled } from '../shared/features.js';
import { calcCA } from '../shared/char-stats.js';
import { characterInitial, characterPortraitContent } from '../shared/portraits.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';
import { resolveMapImageUrl } from './vtt/vtt-map-library-utils.js';
import {
  ATTENDANCE, sessionRoute, sessionKey, campaignMembers, playerScope, attendanceList, invitationNote,
  agendaAccounts, pendingRespondents, withReminder, publishedBrief, briefAudience, briefGroupMembers,
  campaignCalendar, campaignChoices, preparationSelection, preparationRoute,
} from '../shared/campaign-session.js';

const symbols = {
  down: '<path d="m6 9 6 6 6-6"/>',
  external: '<path d="M5 19 19 5M6 5h13v13"/>',
  cards: '<rect x="3" y="3" width="7" height="8" rx="1"/><rect x="14" y="3" width="7" height="8" rx="1"/><path d="M3 15h7m-7 4h5m6-4h7m-7 4h5"/>',
  rows: '<path d="M8 5h13M8 12h13M8 19h13M3 5h.2M3 12h.2M3 19h.2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  empty: '<circle cx="12" cy="12" r="9"/>',
  play: '<path d="M6 4q0-2 2-1l12 8q2 1 0 2L8 21q-2 1-2-1Z"/>',
  back: '<path d="M5 12h14M11 6l-6 6 6 6"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  bookmark: '<path d="M5 3h14v18l-7-5-7 5Z"/>',
  list: '<path d="m2 6 2 2 4-5M11 6h10M2 16l2 2 4-5M11 16h10"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="3"/><path d="M7 10V7a5 5 0 0 1 10 0v3"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  moon: '<path d="M20 14A9 9 0 0 1 10 3a9 9 0 1 0 10 11Z"/>',
};
const icon = (id, size = 16) => `<svg class="cp-ic cp-${id}" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${symbols[id] || `<use href="./assets/img/icons.svg#icon-${id}"/>`}</svg>`;
const button = (action, label, cls = '', opts = '') => `<button type="button" class="${cls}" data-cp="${action}" ${opts}>${label}</button>`;
const nav = (page, label, cls = '', sub = '') => isFeatureEnabled(page)
  ? `<button type="button" class="${cls}" data-navigate="${page}"${sub ? ` data-nav-sub="${esc(sub)}"` : ''}>${label}</button>` : '';
const image = url => url ? `<img alt="" src="${esc(url)}" decoding="async">` : '';
const timeLabel = session => agendaSessionTime(session).replace(':', ' h ');
const userProfile = () => STATE.profile?.pseudo || STATE.user?.displayName || 'Joueur';

// Retour depuis la fiche ou la table : conserver le choix explicite de cet onglet
// seulement. Un rechargement repart sur la prochaine séance, jamais sur une simulation.
let lastSelection;

export function createCampaignDesk(root, { schedulePaint, failedArt, portraitEntity, charForParticipant, charVitals, dateInfo, missionImage, avatar, liveUids, sheetRoute }) {
  const { adventure, user, isAdmin } = STATE;
  const active = () => root.isConnected && STATE.currentPage === 'dashboard'
    && STATE.user?.uid === user.uid && STATE.adventure?.id === adventure.id && STATE.isAdmin === isAdmin;
  const prefix = prepScope(adventure.id, user.uid);
  const restoreSelection = () => lastSelection?.scope === prefix ? lastSelection.value : '';
  let c, previewUid = '', selected = restoreSelection(), scenes, loadingScenes = false;
  let brief = null, briefKey = '', cancelBrief, myDoc = null, cancelMine, saving = false;
  let editKey = '';
  let monthOffset = 0, calendarOpen = false;
  let compact = lsJson.get(prefix + 'compact', false) === true;
  function routeView(sub = '') {
    const target = isAdmin && preparationSelection(sub);
    if (target) {
      selected = target;
      return 'preparation';
    }
    if (!sub.startsWith('reprise/')) return sub;
    const [, id, mode] = sub.split('/');
    selected = 'g:' + id;
    editKey = isAdmin && mode === 'editer' ? 'draft:' + id : '';
    return 'reprise';
  }
  let view = routeView(getRouteSub('dashboard'));
  const self = () => isAdmin && !previewUid;
  const stop = new AbortController();
  const { signal } = stop;
  const repaint = () => { if (active()) schedulePaint(); };

  document.addEventListener('app:page-changed', () => {
    if (self() && c && STATE.isAdmin && STATE.adventure?.id === adventure.id && STATE.user?.uid === user.uid) {
      rememberPrep(prefix, c.choice, c.choices.map(prepChoice));
    }
    stop.abort();
    cancelBrief?.();
    cancelMine?.();
  }, { once: true });
  window.addEventListener('storage', event => {
    if (!active() || !self() || !c || event.key !== prefix + c.key) return;
    const updated = readPrep(prefix, c.key);
    const field = root.querySelector('[data-cp-input="note"]');
    if (field && field.value === c.prep.note && field.value !== updated.note) field.value = updated.note;
    const changed = root.querySelector('[data-cp=copyPrep]') || c.prep.scene?.id !== updated.scene?.id
      || JSON.stringify(c.prep.tasks) !== JSON.stringify(updated.tasks);
    c.prep = updated;
    if (changed) repaint();
  }, { signal });
  document.addEventListener('app:availability-changed', repaint, { signal });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && c?.panel === 'bastion') repaint();
  }, { signal });
  document.addEventListener('app:route-sub-changed', event => {
    if (event.detail.page !== 'dashboard') return;
    event.preventDefault();
    if (event.detail.sub !== 'apercu' && event.detail.sub !== 'apercu/reprise') {
      if (previewUid) selected = restoreSelection();
      previewUid = '';
    }
    view = routeView(event.detail.sub);
    repaint();
  }, { signal });

  function navigate(next) {
    editKey = '';
    view = previewUid ? (next === 'reprise' ? 'apercu/reprise' : 'apercu') : next;
    setRouteSub('dashboard', view === 'preparation' ? preparationRoute(c.session) : view);
    window.scrollTo({ top: 0, behavior: 'instant' });
    repaint();
  }

  function watchContext(group, agenda, session) {
    // L'index de partage ne comporte pas le texte. Aucun nouvel abonnement
    // pour les groupes qui n'ont jamais partagé de point de reprise.
    const ref = group && agenda?.briefRefs?.[group.id];
    const canRead = ref?.at && (isAdmin || ref.readers?.includes(user.uid));
    const key = canRead ? group.id : '';
    if (key !== briefKey) {
      cancelBrief?.();
      briefKey = key;
      brief = null;
      if (key) cancelBrief = subscribeDoc('sessionBriefs', key, data => {
        if (key !== briefKey || !active()) return;
        brief = data;
        repaint();
      }, { silent: true, serverConfirmed: true, allowOfflineCache: false });
    }
    if (!isAdmin && session && isFeatureEnabled('agenda') && !cancelMine) {
      cancelMine = subscribeDoc('availabilities', user.uid, data => {
        myDoc = data;
        repaint();
      });
    }
  }

  function changePrep(change) {
    if (!self() || !active()) return false;
    const result = updatePrep(prefix, c.choice, change);
    c.prep = result.item;
    if (result.stale) showNotif('La préparation a changé entre-temps. Aucune donnée remplacée.', 'info');
    else if (!result.ok) showNotif('Stockage local indisponible : modification non enregistrée.', 'error');
    else root.querySelector('.cp-copy-prep')?.remove();
    return result.ok;
  }

  function saveLocal(key, value) {
    if (!self() || !active()) return;
    if (!lsJson.set(prefix + key, value)) {
      showNotif('Stockage local indisponible : les changements ne seront pas conservés.', 'error');
    }
  }

  function render({ chars, groups, sessions, agenda, own, joined, panels, wall, bastionName }) {
    const members = campaignMembers(adventure, chars);
    const players = isAdmin ? [...members.values()].filter(m => m.uid !== user.uid)
      .map(m => ({ ...m, character: chars.find(char => m.aliases.includes(char.uid))?.nom }))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr')) : [];
    if (['apercu', 'apercu/reprise'].includes(view) && !previewUid && players.length) {
      previewUid = players[0].uid;
      selected = '';
    }
    if (previewUid && !members.has(previewUid)) {
      previewUid = '';
      selected = restoreSelection();
    }
    if (previewUid) {
      const projection = playerScope(members.get(previewUid), chars, groups, sessions);
      own = projection.controlled;
      sessions = projection.sessions;
      joined = projection.joined;
    }
    const available = self() ? groups : joined;
    if (view === 'preparation' && self() && selected.includes('|') && !sessions.some(s => sessionKey(s) === selected)) {
      // Un report ou une annulation ne doit jamais ouvrir le carnet d'un autre groupe.
      c = null;
      return `<div class="cp"><section class="cp-card cp-pad"><h2>Séance introuvable</h2>
        <p>Cette séance n’est plus au programme. Sa préparation reste disponible à la date d’origine.</p>
        ${nav('agenda', 'Voir les séances', 'cp-btn cp-primary', 'seances')}</section></div>`;
    }
    const chosenGroup = available.find(g => 'g:' + g.id === selected);
    if (view === 'reprise' && selected.startsWith('g:') && !chosenGroup) {
      c = null;
      return `<div class="cp"><section class="cp-card cp-pad"><h2>Groupe indisponible</h2>
        <p>Ce groupe n’est plus actif. Les autres points de reprise restent inchangés.</p>
        ${nav('dashboard', 'Revenir à l’accueil', 'cp-btn cp-primary')}</section></div>`;
    }
    const session = sessions.find(s => chosenGroup ? s.questId === chosenGroup.id : sessionKey(s) === selected)
      || (!chosenGroup && sessions[0]) || null;
    const group = (session ? available.find(g => g.id === session.questId) : chosenGroup || available[0]) || null;
    const choice = prepChoice({group, session});
    const key = choice.key;
    const draftKey = 'draft:' + group?.id;
    const docs = isAdmin ? dashboardAvailability() : (myDoc ? [myDoc] : []);
    const accounts = agendaAccounts(adventure, user.uid, STATE.profile);
    const people = attendanceList(group, session, members, chars, docs || [], accounts);
    const recipients = self() && group ? briefGroupMembers(group, members, chars) : [];
    const me = previewUid || user.uid;
    const currentPerson = people.find(p => p.uid === me);
    const party = group ? group.participants.map(charForParticipant)
      : session ? chars.filter(char => session.participantUids?.includes(char.uid))
        : self() ? [] : own;
    watchContext(group, agenda, currentPerson && session);
    const visible = brief?.at && (self() || brief.readers?.includes(me)) ? brief : null;
    const draft = self() && group ? lsJson.get(prefix + draftKey, null) : null;
    c = {
      choices: campaignChoices(available, sessions),
      key, draftKey, choice, prep: self() ? readPrep(prefix, key) : null,
      group, session, party, people, players, currentPerson, own, available, members, characters:chars,
      accounts, recipients, audience: self() ? briefAudience(visible, recipients, members) : null,
      ready: docs != null, visible, draft: draft || visible || {}, sessions, wall, bastionName, pending: pendingRespondents(people, user.uid),
      title: group?.missionTitle || (session ? 'Séance de l’aventure' : adventure.nom || 'Nouvelle aventure'),
      date: session ? `${dateInfo(session.date).short} · ${timeLabel(session)}` : '',
      image: group ? missionImage(group) : null,
      scene: null,
    };
    c.scene = c.prep?.scene;
    const preparing = view === 'preparation' && self();
    const reviewing = (view === 'reprise' || (previewUid && view === 'apercu/reprise')) && group && (self() || visible);
    const details = preparing || reviewing;
    return `<div class="cp" data-campaign="${esc(reviewing ? draftKey : key)}">
      ${header()}${details ? picker() : ''}
      ${details ? `<div class="cp-section"><h2>${esc(c.title)}</h2>${button('home', icon('back') + 'Accueil', 'cp-link')}</div>` : ''}
      ${preparing ? preparation() : reviewing ? review() : home({ panels, unread: wall?.unread, total: chars.length, groups })}
    </div>`;
  }

  function header() {
    const toggle = document.getElementById('frame-preview');
    toggle.hidden = !(c.players.length && isAdmin);
    toggle.querySelector('span').textContent = previewUid ? 'Retour MJ' : 'Vue joueur';
    toggle.setAttribute('aria-pressed', String(!!previewUid));
    toggle.title = previewUid ? 'Quitter l’aperçu en lecture seule' : 'Aperçu de l’accueil d’un joueur';
    document.getElementById('workspace-title').textContent = !previewUid && view === 'preparation'
      ? 'Préparation' : view.endsWith('reprise') ? 'Point de reprise' : 'Tableau de bord';
    if (!previewUid) return '';
    return `<div class="cp-as">${icon('eye')}<label for="cp-player">Aperçu de</label>
      <select id="cp-player" data-cp-select="player">${c.players.map(p =>
        `<option value="${esc(p.uid)}" ${p.uid === previewUid ? 'selected' : ''}>${esc(p.name)}${p.character && p.character !== p.name ? ' · ' + esc(p.character) : ''}</option>`
      ).join('')}</select><small>Lecture seule · Accueil du joueur</small></div>`;
  }

  function choiceLabel({ group, session }) {
    const name = group?.title || 'Séance sans groupe';
    return name + ' · ' + (session ? dateInfo(session.date).short + ' à ' + timeLabel(session) : 'À planifier');
  }

  function picker() {
    if (c.choices.length < 2) return '';
    return `<label class="cp-switch" title="${esc(choiceLabel(c))}">${icon('users')}<b>${esc(c.group?.title || 'Changer de séance')}</b>${icon('down')}
      <select data-cp-select="session" aria-label="Groupe et séance">
        ${c.choices.map(choice => `<option value="${esc(choice.value)}" ${(choice.session ? choice.session === c.session : !c.session && choice.group === c.group) ? 'selected' : ''}>${esc(choiceLabel(choice))}</option>`).join('')}
      </select></label>`;
  }

  function chooseSession(value) {
    if (!c.choices.some(item => item.value === value)) return;
    selected = value;
    monthOffset = 0;
    calendarOpen = false;
    editKey = '';
    if (!previewUid) lastSelection = { scope: prefix, value };
    if (c.panel) navigate('');
    else {
      if (self() && view === 'preparation') {
        const choice = c.choices.find(item => item.value === value);
        setRouteSub('dashboard', preparationRoute(choice.session));
      }
      repaint();
    }
  }

  function calendar() {
    if (!isFeatureEnabled('agenda')) return '';
    const today = localDayKey();
    const { first, days, skip } = campaignCalendar(c.sessions, dateInfo(c.session?.date).date || new Date(), monthOffset);
    const title = first.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
    const dates = days.map(({ day, key, sessions }) => {
      const current = key === c.session?.date;
      const attrs = `class="cp-day${current ? ' is-selected' : ''}" ${key === today ? 'aria-current="date"' : ''}`;
      if (!sessions.length) return `<span ${attrs}>${day}</span>`;
      const label = sessions.map(session => choiceLabel({ group:c.available.find(g => g.id === session.questId), session })).join(' / ');
      const index = sessions.indexOf(c.session);
      const next = sessions[(index + 1) % sessions.length];
      return `<button type="button" ${attrs} data-cp="pickDate" data-key="${esc(sessionKey(next))}"
        aria-pressed="${current}" aria-label="${esc(label)}" title="${esc(label)}">${day}<i></i>${sessions.length > 1 ? '<i></i>' : ''}</button>`;
    });
    const count = days.reduce((n, d) => n + d.sessions.length, 0);
    return `<section class="cp-card cp-planner" id="cp-month" data-mobile-open="${calendarOpen}" aria-label="Calendrier des séances">
      <div class="cp-label"><h3 aria-live="polite">${title}</h3>
        <div>${button('previous', icon('next'), '', 'aria-label="Mois précédent"')}${button('next', icon('next'), '', 'aria-label="Mois suivant"')}</div>
      </div>
      <div class="cp-month">
        ${['L','M','M','J','V','S','D'].map(d => `<small>${d}</small>`).join('')}
        ${skip ? `<span style="grid-column:span ${skip}"></span>` : ''}${dates.join('')}
      </div>
      <footer>${monthOffset ? button('current', 'Recentrer', 'cp-link') : `<span>${count ? plural(count, 'séance') : 'Aucune séance'}</span>`}
        ${previewUid ? '' : nav('agenda', 'Agenda' + icon('external', 14), 'cp-link', c.session ? sessionRoute(c.session) : self() ? 'planning' : 'mes-dispos')}</footer>
    </section>`;
  }

  function tableLink(label) {
    return nav('vtt', icon('play') + label, 'cp-btn cp-primary', c.scene?.id ? 'scene/' + c.scene.id : '');
  }

  function banner() {
    const { session, sessions, group, people } = c;
    const planned = !!session;
    const info = dateInfo(session?.date);
    const date = planned ? info.date.toLocaleDateString('fr-FR', { weekday:'long', day:'numeric', month:'long' }) : '';
    const count = people.filter(p => p.answer === 'ok').length;
    const kind = !planned ? group ? 'Groupe actif' : 'Campagne' : session === sessions[0] ? 'Prochaine séance' : 'Séance à venir';
    const where = group?.location;
    const label = planned ? date + ' · ' + timeLabel(session) : self() ? 'Planifier une séance' : 'Mes disponibilités';
    const agenda = icon('calendar') + esc(label);
    const mission = !previewUid && group?.missionId ? nav('story', icon('book') + '<span>Mission</span>', 'cp-mission', 'apercu/' + group.missionId) : '';
    const art = c.image?.url && !c.image.soft ? c.image.url : '';
    const groupLabel = group?.title || (session ? 'Séance sans groupe' : self() ? 'Maître du jeu' : 'Joueur');
    const character = self() || previewUid ? '' : c.own.length
      ? nav('characters', icon('user-circle') + 'Ma fiche', 'cp-btn cp-glass', sheetRoute(c.party))
      : nav('characters', icon('plus') + 'Créer ma fiche', 'cp-btn cp-glass');
    return `<section class="cp-hero theme-night${art ? ' has-art' : ''}">
      ${image(art)}
      <div class="cp-hero-top">${picker() || `<span class="cp-group">${icon('users')}${esc(groupLabel)}</span>`}${mission}
        ${isFeatureEnabled('agenda') ? button('calendarToggle', icon('calendar', 18), 'cp-calendar-toggle',
          `aria-label="Calendrier des séances" title="Calendrier des séances" aria-controls="cp-month" aria-expanded="${calendarOpen}"`) : ''}</div>
      <div class="cp-hero-main">
        <small>${esc([kind, group?.act].filter(Boolean).join('  ·  '))}</small>
        <h2>${esc(c.title)}</h2>
        <div class="cp-meta">
          ${previewUid ? `<span>${agenda}</span>` : nav('agenda', agenda, '', session ? sessionRoute(session) : self() ? 'planning' : 'mes-dispos')}
          ${self() && planned && people.length && c.ready ? button('prepare', icon('check') + `${count} ${count > 1 ? 'confirmés' : 'confirmé'} sur ${plural(people.length, 'invité')}`) : ''}
          ${where ? `<span>${icon('map')}${esc(where)}</span>` : ''}
        </div>
        ${previewUid ? '' : `<div class="cp-actions">
          ${tableLink(self() ? 'Ouvrir la table' : 'Rejoindre la table')}
          ${self() ? button('prepare', icon('list') + 'Préparer', 'cp-btn cp-glass') : character}
        </div>`}
      </div>
    </section>`;
  }

  // Le mur suit le compte (lecture distante). Les mouvements ont un repère
  // local par Bastion, sans document ni abonnement supplémentaire.
  const openedAt = Date.now();
  const movementSeen = new Map();
  function hasNewMovement(section) {
    const { bastionId, latestMovement } = c.wall || {};
    if (previewUid || !bastionId) return false;
    const key = prefix + 'bastion:' + bastionId;
    if (!movementSeen.has(key)) {
      const known = Number(lsJson.get(key));
      movementSeen.set(key, known || openedAt);
      if (!known) lsJson.set(key, openedAt);
    }
    if (!(latestMovement > movementSeen.get(key))) return false;
    if (section !== 'bastion' || document.hidden) return true;
    movementSeen.set(key, latestMovement);
    lsJson.set(key, latestMovement);
    return false;
  }

  function home({ panels, unread, total, groups }) {
    const { party, session, group, own, scene } = c;
    const starting = self() && !group && !session;
    const showParty = !!(group || session);
    const tabs = [['', 'users', !showParty && !self() ? 'Accueil' : 'À la table', party.length || null]];
    if (self()) tabs.push(['compagnie', 'layers', 'Compagnie', total]);
    else if (!previewUid) {
      const mine = ['personnages', 'user-circle', 'Mes fiches', own.length];
      const available = ['groupes', 'compass', 'Groupes', groups.length];
      const order = !showParty && own.length && groups.length ? [available, mine] : [mine, available];
      for (const tab of order) {
        if (isFeatureEnabled(tab === mine ? 'characters' : 'story')) tabs.push(tab);
      }
    }
    if (!previewUid && isFeatureEnabled('bastion')) tabs.push(['bastion', 'castle', 'Bastion', unread || null]);
    const current = tabs.find(([name]) => name === view) || tabs[0];
    const section = current[0];
    c.panel = section;
    const movement = hasNewMovement(section);
    const menu = `<nav class="cp-tabs" aria-label="Tableau de bord">${tabs.map(([name, glyph, label, n]) => {
      const hint = name === 'bastion' ? [
        n ? plural(n, 'publication non lue', 'publications non lues') : c.wall?.activity ? 'Nouvelle activité sur le mur' : '',
        c.wall?.quests?.unread.size ? plural(c.wall.quests.unread.size, 'quête à lire', 'quêtes à lire') : '',
        movement ? 'Nouveaux mouvements au Bastion' : '',
      ].filter(Boolean).join(' · ') : '';
      const badge = hint
        ? `<span class="cp-alert${n ? ' has-count' : ''}" aria-hidden="true">${n || ''}</span>`
        : n != null ? `<small>${n}</small>` : '';
      return button('panel', icon(glyph, 17) + label + badge, '',
        `data-panel="${name}" aria-pressed="${section === name}"${hint ? ` title="${hint}" aria-label="Bastion · ${hint}"` : ''}`);
    }).join('')}</nav>`;
    const gallery = !previewUid && party.length
      ? nav('players', 'Galerie' + icon('external', 14), 'cp-link', group ? 'gallery/' + group.id : 'gallery') : '';
    const display = !section && party.length ? `<div class="cp-layout" role="group" aria-label="Vue des personnages">
      ${button('cards', icon('cards', 17), '', `title="Portraits" aria-label="Portraits" aria-pressed="${!compact}"`)}
      ${button('rows', icon('rows', 17), '', `title="Liste compacte" aria-label="Liste compacte" aria-pressed="${compact}"`)}
    </div>` : '';
    const team = () => starting ? startCard() : party.length
      ? `<div class="cp-party${compact ? ' is-list' : ''}" data-size="${Math.min(6, party.length)}">${party.map(member).join('')}</div>`
      : !self() && !isFeatureEnabled('story')
        ? '<div class="cp-card cp-pad cp-placeholder"><h3>Aventure en attente</h3><p>Le MJ peut ouvrir les rubriques de la campagne dans les réglages de l’aventure.</p></div>'
        : `<div class="cp-card cp-pad cp-placeholder"><h3>${group ? 'Ce groupe est ouvert' : 'Aucun personnage'}</h3>
          <p>${self() ? 'Ajoute les participants à cette mission dans la Trame.' : 'Rejoins un groupe pour retrouver tes compagnons ici.'}</p>
          ${previewUid ? '' : self() ? nav('story', 'Voir la trame' + icon('next'), 'cp-link') : button('panel', 'Voir les groupes' + icon('next'), 'cp-link', 'data-panel="groupes"')}</div>`;
    const side = section ? '' : `<aside class="cp-notebook">
      ${self() ? checklist() : availability()}
      ${starting ? '' : resumeCard()}
      ${self() && scene ? nav('vtt', `<span class="cp-scenery">${scene.image && !failedArt.has(scene.image) ? image(scene.image) : icon('map')}</span>
        <span><small>Scène de départ</small><b>${esc(scene.name)}</b></span>${icon('external')}`,
        'cp-scene', 'scene/' + scene.id) : ''}
    </aside>`;
    return `<div class="cp-home${!section && !self() ? ' has-reply' : ''}${section ? ' is-panel' : ''}${isFeatureEnabled('agenda') ? '' : ' no-calendar'}">
      <div class="cp-hub">${menu}${!section ? gallery + display : ''}</div>
      ${section ? '' : banner() + calendar()}
      <section class="cp-work" aria-label="${current[2]}">${section ? panels[section]() : team()}</section>
      ${side}
    </div>`;
  }

  function startCard() {
    const link = (page, glyph, title, sub = '') => nav(page, icon(glyph) + title + icon('next'), '', sub);
    const shortcuts = [
      link('characters', 'users', c.own.length ? 'Voir les fiches des personnages' : 'Créer un personnage', sheetRoute()),
      link('story', 'book', 'Former un groupe dans la Trame'),
      link('agenda', 'calendar', 'Trouver un créneau dans l’agenda'),
    ].join('');
    return `<section class="cp-card cp-pad cp-start"><h3>Préparer le groupe</h3>
      ${shortcuts || link('aventures', 'layers', 'Gérer les rubriques de l’aventure')}
    </section>`;
  }

  function gauge(label, n, max, pct) {
    return `<span class="cp-gauge ${label === 'PM' ? 'mana' : pct < 45 ? 'hurt' : ''}">
      <small>${label}</small><span><b>${n}</b> / ${max}</span><i><u style="width:${pct}%"></u></i></span>`;
  }

  function member(char, index) {
    const { pv, pm, pvMax, pmMax, pvPct, pmPct } = charVitals(char);
    const name = char.nom || 'Personnage';
    const participant = c.group?.participants[index];
    const uid = participant?.uid || char.uid;
    const person = c.people.find(p => p.aliases.includes(uid));
    const owner = person?.name || c.members.get(uid)?.name || char.ownerPseudo || char.joueur || char.playerName || '';
    const live = self() && liveUids().has(uid);
    const reply = self() && c.ready && c.session && uid ? (person ? person.answer || 'pending' : 'outside') : '';
    const state = reply === 'outside' ? 'Non invité' : reply ? ATTENDANCE[reply] || 'Réponse en attente' : '';
    const vitals = char.id ? `<span class="cp-vitals">${gauge('PV', pv, pvMax, pvPct)}${gauge('PM', pm, pmMax, pmPct)}</span>` : '';
    const detail = [char.classe, char.niveau ? 'Niv. ' + char.niveau : ''].filter(Boolean).join(' · ');
    const title = [name, detail, owner, state, live && 'En ligne'].filter(Boolean).join(' · ');
    const face = characterPortraitContent(portraitEntity(char), {
      imgStyle:'', imgClass:char.photoX || char.photoY ? '' : 'cp-centered', fallbackClass:'cp-initial',
    });
    const display = `<span class="cp-member-inner"><span class="cp-portrait theme-night">${face}</span>
        ${char.id ? `<span class="cp-ca" title="Classe d’armure">${icon('shield', 15)}${esc(calcCA(char) ?? 10)}</span>` : ''}
        <span class="cp-id"><b>${esc(name)}</b><small>${esc(detail)}</small></span>
      <span class="cp-account${live ? ' is-online' : ''}"><b>${esc(owner || 'Sans joueur')}</b>
        ${reply ? `<small data-reply="${reply}">${reply === 'outside' ? '' : icon(reply === 'ok' ? 'check' : reply === 'no' ? 'close' : 'clock', 14)}${reply === 'pending' ? 'En attente' : state}</small>` : ''}
      </span>${vitals}</span>`;
    return previewUid || !char.id ? `<article class="cp-member" title="${esc(title)}">${display}</article>`
      : `<button type="button" class="cp-member" data-action="_dashQuickChar" data-id="${esc(char.id)}" title="${esc(title)}">${display}</button>`;
  }

  function checklist(full = false) {
    const tasks = c.prep.tasks;
    return `<section class="cp-card cp-pad cp-tasks"><div class="cp-label">
      ${full ? '<h3>À vérifier</h3>' : button('prepare', 'Préparation' + icon('next'), 'cp-title')}
      <span class="cp-count">${tasks.filter(t => t.done).length}/${tasks.length}</span></div>
      ${tasks.slice(0, full ? tasks.length : 3).map((t, i) => `<div class="cp-task">
        ${button('task', icon(t.done ? 'check' : 'empty') + esc(t.text), '', `data-index="${i}" aria-pressed="${!!t.done}"`)}
        ${full ? button('remove', icon('close'), 'cp-remove', `data-index="${i}" aria-label="Supprimer : ${esc(t.text)}"`) : ''}
      </div>`).join('')}
      ${full ? `<form id="cp-add-task"><input aria-label="Nouvelle tâche" name="task" maxlength="100" placeholder="Ajouter une tâche…" required><button type="submit" class="cp-btn">Ajouter</button></form>`
        : !tasks.length ? button('prepare', 'Ajouter une tâche', 'cp-link') : ''}
    </section>`;
  }

  function resumeCard() {
    if (!c.group || (!self() && !c.visible)) {
      if (!previewUid && c.wall && isFeatureEnabled('bastion')) {
        const quests = c.wall.quests;
        const quest = quests?.active.find(q => quests.unread.has(q.id));
        if (quest) return `<section class="cp-card cp-pad cp-return"><h3>${icon('castle')}${plural(quests.unread.size, 'quête à lire', 'quêtes à lire')}</h3>
          <p>${esc(quest.titre || 'Quête du Bastion')}</p>
          <button type="button" class="cp-link" data-navigate="bastion" data-nav-sub="quest:${esc(quest.id)}">Lire la quête ${icon('next')}</button></section>`;
        c.wall.loadPreview?.();
        const last = c.wall.shown[0];
        const text = last
          ? [last.charName || last.author, last.text || last.listing?.name || 'Nouvelle publication'].filter(Boolean).join(' · ')
          : 'Retrouve les annonces du groupe et les chantiers en cours.';
        return `<section class="cp-card cp-pad cp-return"><h3>${icon('castle')}${esc(c.bastionName || 'Bastion')}</h3>
          <p>${esc(text)}</p>${button('panel', 'Voir le Bastion' + icon('next'), 'cp-link', 'data-panel="bastion"')}</section>`;
      }
      return '';
    }
    const source = self() ? c.draft : c.visible;
    const label = self() ? (c.visible ? 'Voir et modifier' : 'Brouillon MJ') : 'Lire le résumé';
    return `<section class="cp-card cp-pad cp-return"><h3>${icon('bookmark')}Point de reprise</h3>
      <p>${esc(source.objective || 'Où le groupe reprendra-t-il la partie ?')}</p>
      ${button('review', label + icon('next'), 'cp-link')}</section>`;
  }

  function availability() {
    if (!isFeatureEnabled('agenda')) return '';
    if (!c.session || !c.currentPerson) {
      return `<section class="cp-card cp-pad cp-reply"><h3>${icon('calendar')} Prochaine séance</h3>
        <p>${esc(c.date || 'Aucune date confirmée.')}</p>${previewUid ? '' : nav('agenda', 'Mes disponibilités' + icon('next'), 'cp-link', 'mes-dispos')}</section>`;
    }
    const when = dateInfo(c.session.date).when;
    return `<section class="cp-card cp-pad cp-reply"><h3>Ma présence</h3><p>${esc(when ? when[0].toUpperCase() + when.slice(1) + ' · ' + timeLabel(c.session) : c.date)}</p>
      <div class="cp-answers">${Object.entries(ATTENDANCE).map(([v, label]) => button('answer', label, '',
        `data-value="${v}" aria-pressed="${c.currentPerson.answer === v}" ${previewUid || saving ? 'disabled' : ''}`)).join('')}</div></section>`;
  }

  function preparation() {
    const { session, people, pending, scene, prep } = c;
    const present = people.filter(p => p.answer === 'ok').length;
    const crew = expectedParty(c.group, session, people, c.characters, c.accounts);
    const note = session && invitationNote(c.group?.participants?.map(p => ({
      ...p, uid:p?.uid || c.characters.find(char => char.id === (p?.charId || p?.characterId))?.uid,
    })), people, (a,b) => c.accounts.owner(a) === c.accounts.owner(b));
    const prior = previousPrep(prefix, c.group, session, c.sessions);
    return `<div class="cp-grid cp-detail"><div class="cp-card cp-pad">
      ${isFeatureEnabled('vtt') ? `<div class="cp-label"><h3>Scène de départ</h3>${tableLink('Ouvrir la table')}</div>
        ${scene ? `<div class="cp-shot">${!scene.image || failedArt.has(scene.image) ? icon('map') : image(scene.image)}<b>${esc(scene.name)}</b></div>` : ''}
        ${scenes ? scenePicker() : button('scenes', loadingScenes ? 'Chargement…' : (scene ? 'Changer de scène' : 'Choisir une scène'), 'cp-btn', loadingScenes ? 'disabled' : '')}
        <p>L’ouverture de cette scène ne déplace pas les joueurs.</p>` : ''}
      <label class="cp-field">Note privée du MJ<textarea data-cp-input="note" rows="6" maxlength="4000" placeholder="Rappels, secrets, pistes à explorer…">${esc(prep.note)}</textarea></label>
      <small>${icon('lock')} Note, scène et tâches restent sur cet appareil. Pour changer d’appareil, transfère le fichier privé.</small>
      <div class="cp-transfer">
        ${button('exportPrep', 'Exporter la préparation', 'cp-link')}
        ${button('importPrep', 'Importer', 'cp-link')}
        <input hidden type="file" accept=".json,application/json" data-cp-file aria-label="Importer une préparation">
      </div>
      ${prior ? `<div class="cp-copy-prep cp-label"><span>${prior.when ? 'Préparation du ' + esc(prior.when) : 'Préparation du groupe sans date'}</span>
        ${button('copyPrep', 'Copier pour cette séance', 'cp-btn', `data-source="${esc(prior.key)}" title="Copier la note, les tâches et la scène sans toucher à l’original"`)}</div>` : ''}
    </div><div class="cp-stack">${checklist(true)}
      ${isFeatureEnabled('agenda') ? `<section class="cp-card cp-pad cp-presence"><div class="cp-label">
        <h3>Présences${session && c.ready ? ` · ${present}/${people.length}` : ''}</h3>${nav('agenda', 'Agenda' + icon('next'), 'cp-link', session ? sessionRoute(session) : 'planning')}</div>
        <p>${esc(c.date || 'Planifie une séance pour demander les présences.')}</p>
        ${note ? `<p>${esc(note)}</p>` : ''}
        ${session && c.ready ? people.map(p => {
          const names = crew.filter(r => r.uid === p.uid).map(r => r.reason || r.name);
          return `<div class="cp-response"><b>${esc(p.name)}<small>${esc(names.join(', '))}</small></b><span data-reply="${p.answer}">${ATTENDANCE[p.answer] || 'Sans réponse'}</span></div>`;
        }).join('') : ''}
        ${session && c.ready && pending.length ? button('remind', `Relancer · ${plural(pending.length, 'sans réponse', 'sans réponse')}`, 'cp-btn', saving ? 'disabled' : '') : ''}
      </section>` : ''}${resumeCard()}</div></div>`;
  }

  function scenePicker() {
    return `<select data-cp-select="scene" aria-label="Scène de départ"><option value="">Scène actuelle de la table</option>
      ${scenes.map(scene => `<option value="${esc(scene.id)}" ${scene.id === c.scene?.id ? 'selected' : ''}>${esc(scene.name)}</option>`).join('')}</select>
      ${scenes.length ? '' : '<p>Aucune scène. Crée-la depuis la table virtuelle.</p>'}`;
  }

  function review() {
    const { visible, draft, recipients } = c;
    const updated = visible && (draft.summary !== visible.summary || draft.objective !== visible.objective);
    const editing = self() && (!visible || editKey === c.draftKey);
    const date = visible && Number.isFinite(visible.at) ? new Date(visible.at).toLocaleDateString('fr-FR', { day:'numeric', month:'long' }) : '';
    const printed = visible ? `<article class="cp-card cp-pad cp-reading">
      <div class="cp-label"><h3>${icon('bookmark')} ${editing ? 'Version partagée' : 'Résumé de la séance'}</h3><small>${esc(date)}</small></div>
      <p>${esc(visible.summary)}</p>
      <h3>Prochain objectif</h3><p>${esc(visible.objective)}</p>
      ${self() && !editing ? button('editBrief', updated ? 'Reprendre le brouillon' : 'Modifier', 'cp-btn') : ''}</article>` : '';
    if (!self()) return printed;
    const { added, removed } = c.audience;
    const readers = recipients.map(person => {
      const character = c.party.find(char => person.aliases.includes(char.uid));
      return `<span>${character ? avatar(character, 'sm') : icon('user-circle')}${esc(person.name)}</span>`;
    }).join('');
    const editor = editing ? `<section class="cp-card cp-pad">
      <h3>${icon('lock')} Brouillon privé · ${esc(c.group.title)}</h3>
      <label class="cp-field">Résumé<textarea rows="7" maxlength="4000" data-cp-input="summary">${esc(draft.summary)}</textarea></label>
      <label class="cp-field">Prochain objectif<textarea rows="2" maxlength="240" data-cp-input="objective">${esc(draft.objective)}</textarea></label>
      <p data-cp-status>${updated ? 'Modifications non publiées.' : 'Le brouillon reste sur cet appareil jusqu’au partage.'}</p>
      ${visible ? button('readBrief', 'Voir la version publiée', 'cp-link') : ''}
    </section>` : printed;
    const mayPublish = editing || (!updated && (added.length || removed.length));
    return `<div class="cp-grid cp-detail">${editor}
      <div class="cp-stack"><div class="cp-card cp-pad"><h3>${icon('users')} ${esc(c.group.title)}</h3>
      <div class="cp-recipients">${readers || 'Aucun compte associé à ce groupe.'}</div>
      <small>${visible && !added.length && !removed.length ? 'Visible par le groupe et les MJ.' : 'Le prochain partage sera visible par ces comptes et les MJ.'}</small>
      ${added.length ? `<p class="cp-change">Nouveaux destinataires à la mise à jour : ${esc(added.join(', '))}.</p>` : ''}
      ${removed.length ? `<p class="cp-change">Encore dans le partage précédent : ${esc(removed.join(', '))}. Mets à jour ou masque le résumé pour retirer leur accès.</p>` : ''}
      <div class="cp-actions">${mayPublish ? button('publish', visible ? 'Mettre à jour' : 'Partager au groupe', 'cp-btn cp-primary', !recipients.length || saving ? 'disabled' : '') : ''}
        ${visible ? button('hide', 'Masquer', 'cp-btn', saving ? 'disabled' : '') : ''}</div>
      </div>${editing ? printed : ''}
      <aside class="cp-card cp-pad cp-reading"><h3>${icon('lock')} Note privée du MJ</h3>
        <p>${esc(c.prep.note || 'Aucune note pour cette séance.')}</p>
        ${button('prepare', 'Préparer la suite' + icon('next'), 'cp-link')}</aside></div></div>`;
  }

  async function commit(action, btn) {
    if (saving || previewUid || !active()) return;
    const context = c;
    const { session, recipients, group, draft, pending } = context;
    saving = true;
    btn.disabled = true;
    try {
      if (action === 'answer' && !isAdmin && session && context.currentPerson) {
        const answer = btn.dataset.value;
        if (!Object.hasOwn(ATTENDANCE, answer) || context.currentPerson.answer === answer) return;
        // setDoc(merge:true) ne change QUE le créneau choisi. Les autres réponses
        // et la semaine type restent intactes, même si deux onglets sont ouverts.
        await saveDoc('availabilities', user.uid, {
          uid: user.uid, pseudo: userProfile(), updatedAt: Date.now(),
          slots: { [session.date]: { [session.slot]: answer } },
        });
        if (active()) showNotif('Présence mise à jour dans l’agenda.', 'success');
      } else if (action === 'remind' && self() && session && context.ready && pending.length) {
        const sent = await mutateInCol('agenda_session', 'next', doc => {
          if (!active() || c.key !== context.key || !self()) return null;
          const fresh = new Set(c.pending.map(p => p.uid));
          const ids = pending.map(p => p.uid).filter(uid => fresh.has(uid));
          return withReminder(doc, session, ids, localDayKey(), Date.now(), c.accounts.owner);
        });
        if (active()) showNotif(sent ? 'Rappel envoyé aux personnes sans réponse.' : 'Séance modifiée ou rappel déjà envoyé.', sent ? 'success' : 'info');
      } else if (self() && group && (action === 'publish' || action === 'hide')) {
        const hiding = action === 'hide';
        const data = hiding ? { readers: [], summary: '', objective: '', at: 0 }
          : publishedBrief(draft, recipients.map(p => p.uid), Date.now());
        if (!data) return showNotif('Renseigne le résumé et le prochain objectif.', 'warning');
        saveLocal(context.draftKey, { summary: draft.summary, objective: draft.objective });
        await batchSaveInCol([
          { col: 'sessionBriefs', id: group.id, data },
          { col: 'agenda_session', id: 'next', data: { briefRefs: { [group.id]: { at: data.at, readers: data.readers } } } },
        ]);
        if (active() && context.draftKey === c.draftKey) editKey = '';
        if (active()) showNotif(hiding ? 'Point de reprise masqué.' : 'Point de reprise partagé.', 'success');
      }
    } catch (error) {
      if (active()) {
        if (error?.code === 'permission-denied' && ['hide', 'publish'].includes(action)) {
          showNotif('Partage non autorisé. Vérifie la règle sessionBriefs ; le brouillon reste local.', 'error');
        } else notifySaveError(error);
      }
    } finally {
      saving = false;
      btn.disabled = false;
      repaint();
    }
  }

  async function fetchScenes() {
    if (!self() || loadingScenes) return;
    loadingScenes = true;
    repaint();
    try {
      const pages = await loadCollection('vttPages');
      if (!active()) return;
      scenes = pages.map(page => ({
        id: page.id, name: [page.folder, page.name || 'Scène'].filter(Boolean).join(' · '),
        image: (Array.isArray(page.backgroundImages) ? page.backgroundImages : []).map(img => resolveMapImageUrl(img)).find(Boolean) || '',
      })).sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true }));
    } catch (error) {
      console.warn('[campagne] scènes indisponibles', error);
      if (active()) showNotif('Impossible de charger les scènes.', 'error');
    } finally {
      loadingScenes = false;
      repaint();
    }
  }

  document.getElementById('frame-preview')?.addEventListener('click', () => {
    if (!active() || !isAdmin || !c) return;
    previewUid = previewUid ? '' : c.players[0]?.uid || '';
    selected = previewUid ? '' : restoreSelection();
    monthOffset = 0;
    navigate(previewUid ? 'apercu' : '');
  }, { signal });

  // Les dimensions sont celles du fichier déjà chargé. Aucun préchargement,
  // aucune mesure du DOM au redimensionnement, aucun recadrage de la source.
  root.addEventListener('load', event => {
    const img = event.target;
    if (!img.matches?.('.cp-hero > img, .cp-shot > img, .cp-portrait > img, .db-hero-char-portrait > img')) return;
    const ratio = img.naturalWidth / img.naturalHeight;
    if (!Number.isFinite(ratio) || ratio <= 0) return;
    const frame = img.parentElement;
    if (frame.matches('.cp-portrait, .db-hero-char-portrait')) {
      frame.style.setProperty('--photo-ratio', String(ratio));
      if (ratio < .74 || ratio > 1.18) frame.classList.add('is-uncropped');
    } else {
      frame.classList.toggle('is-poster', ratio < 2.1);
      if (ratio < 2.1 && frame.matches('.cp-hero')) {
        // Réutiliser la ressource décodée, sans importer une autre illustration.
        frame.style.setProperty('--mission-art', 'url(' + JSON.stringify(img.currentSrc) + ')');
      }
    }
  }, { capture: true, signal });

  // Ne pas retenter les mêmes URL à chaque arrivée d'un instantané de présence.
  root.addEventListener('error', event => {
    const img = event.target;
    if (!img.matches?.('.cp-hero > img, .cp-portrait > img, .db-hero-char-portrait > img, .cp-shot > img, .db-keep-art > img, .db-mission-art > img, .db-directory-art > img, .db-current-team > img, .db-av > img, .db-post-image > img, .cp-scenery > img')) return;
    const parent = img.parentElement;
    failedArt.add(img.getAttribute('src'));
    if (parent.matches('.db-post-image')) {
      parent.remove();
    } else if (parent.matches('.cp-scenery')) {
      parent.innerHTML = icon('map');
    } else if (!parent.matches('.cp-portrait, .db-hero-char-portrait, .db-av')) {
      parent.classList.remove('has-art', 'is-poster');
      img.remove();
    } else {
      const initial = document.createElement('span');
      initial.className = parent.matches('.cp-portrait') ? 'cp-initial' : 'ini';
      initial.textContent = characterInitial({ nom: img.alt });
      img.replaceWith(initial);
    }
  }, { capture: true, signal });

  root.addEventListener('click', event => {
    if (self() && active() && c && event.target.closest('[data-navigate="vtt"]')) chooseTablePrep(prefix, c.choice);
    const btn = event.target.closest('[data-cp]');
    if (!btn || !active()) return;
    const action = btn.dataset.cp;
    if (action === 'group') {
      const choice = c.choices.find(item => item.group?.id === btn.dataset.group);
      if (choice) chooseSession(choice.value);
      return;
    }
    if (action === 'calendarToggle') {
      calendarOpen = !calendarOpen;
      btn.setAttribute('aria-expanded', String(calendarOpen));
      root.querySelector('#cp-month').dataset.mobileOpen = String(calendarOpen);
      return;
    }
    if (action === 'pickDate') return chooseSession(btn.dataset.key);
    if (['next', 'previous', 'current'].includes(action)) {
      monthOffset = action === 'current' ? 0 : monthOffset + (action === 'next' ? 1 : -1);
      const month = btn.closest('#cp-month');
      const next = document.createElement('template');
      next.innerHTML = calendar();
      // Les flèches restent en place, y compris au clavier. Ni la bannière
      // ni les portraits ne sont remplacés lorsqu'on feuillette les mois.
      month.querySelector('h3').textContent = next.content.querySelector('h3').textContent;
      for (const selector of ['.cp-month', 'footer']) {
        month.querySelector(selector).replaceWith(next.content.querySelector(selector));
      }
      if (action === 'current') month.querySelector('[data-cp=next]').focus({ preventScroll: true });
      return;
    }
    if (action === 'panel') {
      if (!previewUid && btn.dataset.panel !== c.panel) {
        view = btn.dataset.panel;
        setRouteSub('dashboard', view);
        repaint();
      }
      return;
    }
    if (action === 'cards' || action === 'rows') {
      compact = action === 'rows';
      if (!previewUid) lsJson.set(prefix + 'compact', compact);
      return repaint();
    }
    if (action === 'home') return navigate('');
    if (action === 'review') return navigate('reprise');
    if (previewUid) return;
    if (self() && (action === 'editBrief' || action === 'readBrief')) {
      editKey = action === 'editBrief' ? c.draftKey : '';
      return repaint();
    }
    if (action === 'prepare' && self()) return navigate('preparation');
    if (action === 'exportPrep' && self() && c && view === 'preparation') {
      const file = prepFile(adventure.id, c.key, c.prep);
      const url = URL.createObjectURL(new Blob([file], {type:'application/json'}));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'preparation-' + c.key.slice(5).replace(/[^a-z0-9_-]+/gi, '-') + '.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      return;
    }
    if (action === 'importPrep' && self() && c && view === 'preparation') return root.querySelector('[data-cp-file]')?.click();
    if (action === 'copyPrep' && self() && view === 'preparation') {
      if (changePrep({ type:'copy', source:btn.dataset.source })) {
        showNotif('Préparation copiée. L’original reste disponible.', 'success');
      }
      return repaint();
    }
    if (action === 'scenes') return fetchScenes();
    if (['remove', 'task'].includes(action) && self()) {
      const i = Number(btn.dataset.index);
      const task = c.prep.tasks[i];
      if (!task) return;
      changePrep({ type:action, index:i, text:task.text, done:!task.done });
      return repaint();
    }
    return commit(action, btn);
  }, { signal });

  async function importPrep(input) {
    const file = input.files?.[0];
    input.value = '';
    if (!file || !active() || !self() || !c || view !== 'preparation') return;
    const { key, choice } = c;
    const before = JSON.stringify(c.prep);
    const here = () => active() && self() && c?.key === key && view === 'preparation';
    if (file.size > 1024 * 1024) return showNotif('Fichier de préparation trop volumineux.', 'error');
    let prep;
    try { prep = parsePrepFile(await file.text(), adventure.id, key); }
    catch (error) {
      if (here()) showNotif(error instanceof SyntaxError ? 'Fichier de préparation illisible.' : error.message, 'error');
      return;
    }
    if (!here()) return;
    if (before === JSON.stringify(prep)) return showNotif('Cette préparation est déjà à jour.', 'info');
    const detail = [choice.name, choice.when, plural(prep.tasks.length, 'tâche'), prep.scene?.name].filter(Boolean).join(' · ');
    if (!await confirmModal(esc(detail) + '<br>Remplacer la note, les tâches et le choix de scène sur cet appareil ?', {
      title:'Importer la préparation', confirmLabel:'Importer', danger:false, compact:true,
    }) || !here()) return;
    if (changePrep({ type:'import', prep, before })) {
      const field = root.querySelector('[data-cp-input="note"]');
      if (field) field.value = prep.note;
      showNotif('Préparation importée sur cet appareil.', 'success');
    }
    repaint();
  }

  root.addEventListener('change', event => {
    const { dataset, value } = event.target;
    if (event.target.matches('[data-cp-file]')) return importPrep(event.target);
    if (dataset.cpSelect === 'player' && previewUid) {
      previewUid = value;
      selected = '';
      monthOffset = 0;
    } else if (dataset.cpSelect === 'session') {
      return chooseSession(value);
    } else if (dataset.cpSelect === 'scene' && self()) {
      changePrep({ type:'scene', scene:scenes.find(s => s.id === value) || null });
    } else return;
    repaint();
  }, { signal });

  root.addEventListener('input', event => {
    const field = event.target.dataset.cpInput;
    if (!field || !self()) return;
    if (field === 'note') {
      changePrep({ type:'note', text:event.target.value });
    } else if (['summary', 'objective'].includes(field)) {
      c.draft = { summary: c.draft.summary || '', objective: c.draft.objective || '', [field]: event.target.value };
      saveLocal(c.draftKey, c.draft);
      const status = root.querySelector('[data-cp-status]');
      if (status) status.textContent = 'Modifications non publiées.';
    }
  }, { signal });

  root.addEventListener('submit', event => {
    if (event.target.id !== 'cp-add-task' || !self()) return;
    event.preventDefault();
    const text = event.target.elements.task.value.trim();
    if (!text) return;
    if (!changePrep({ type:'add', text })) return;
    repaint();
    requestAnimationFrame(() => root.querySelector('#cp-add-task input')?.focus({ preventScroll: true }));
  }, { signal });

  function openSearch() {
    if (!active() || !self() || view === 'preparation' || view === 'reprise') return;
    navigate('compagnie');
    requestAnimationFrame(() => root.querySelector('#db-roster-query')?.focus());
  }

  return { render, openSearch };
}
