// ══════════════════════════════════════════════
// PAGES
// ══════════════════════════════════════════════
import { isTypingTarget } from '../shared/typing-target.js';
import { STATE } from '../core/state.js';
import { PRESENCE_TTL_MS } from '../shared/presence-ttl.js';
import { registerActions } from '../core/actions.js';
import { loadChars, subscribeActiveQuests, loadCollection, getCachedCollection, saveDoc, subscribeRecentCollection, updateInCol } from '../data/firestore.js';
import { subscribeRecentWhere } from '../data/firestore-queries.js';
import { _esc, appSplashHtml, plural } from '../shared/html.js';
import { isFeatureEnabled } from '../shared/features.js';
import { activeGroupsFromSources, compactDashboardSessions, isUsableSummary } from '../shared/dashboard-summary.js';
import { agendaSessionTime, isAgendaSessionUpcoming } from '../shared/agenda-sessions.js';
import { sessionRoute } from '../shared/campaign-session.js';
import { createCampaignDesk } from './campaign-desk.js';
import { companyIndex, companyMatches } from './dashboard-roster.js';
import { calcPalier, calcPVMax, calcPMMax, calcCA, calcOr, getDefaultCharForUser, sortCharactersForDisplay } from '../shared/char-stats.js';
import { showNotif } from '../shared/notifications.js';
import { watch, watchDoc } from '../shared/realtime.js';
import { setDashboardPartyChars } from '../shared/dashboard-session.js';
import { setTargetCharacter, consumeTargetCharacter } from '../shared/character-navigation.js';
import { getRouteSub } from '../shared/route.js';
import { characterAvatarHtml, characterColor, characterPortraitContent, characterPortraitSrc } from '../shared/portraits.js';
import { canControlCharacter, getControlledCharacters } from '../shared/character-state.js';
import { controlRelay } from '../shared/control-relay.js';
import { questParticipantFromChar } from '../shared/participants.js';
import { reactionNames, wallReactionGroups } from '../shared/reaction-people.js';
import { priorityBastionQuests } from '../shared/bastion-quests.js';
import { BASTION_WALL_TYPES, bastionWallLastActivity } from '../shared/bastion-wall.js';
import { createDashboardWallFeed, dashboardWallView } from '../shared/dashboard-wall-feed.js';
import { bastionRoomProjects, roomInvestmentContributors } from '../shared/bastion-investments.js';
import { bastionQuestState, rememberBastionNews, bastionSignalSnapshot, bastionWallHasUnread, bastionWallSeenAt,
  bastionWallReadThrough, rememberBastionWallRead, refreshBastionWallDot } from '../shared/bastion-signal.js';
import { bastionActivity } from '../shared/bastion-activity.js';
import { timeAgo } from '../shared/relative-time.js';
import { charSession } from '../shared/char-session.js';
import { openAdventureSwitcher } from '../core/layout.js';
import { formatGold, goldLabel, localDayKey } from '../shared/format.js';

const renderCharSheet   = (...args) => charSession.renderSheet(...args);


// Navigation ciblée depuis le Centre de session / la Trame vers une séance des
// statistiques (consommée par statistics.js, chargé à la demande).
let _requestedStatsScope = null;
export function requestStatsScope(scope = null) {
  _requestedStatsScope = scope || null;
}
export function takeRequestedStatsScope() {
  const scope = _requestedStatsScope;
  _requestedStatsScope = null;
  return scope;
}



// Flux du mur du tableau de bord en cours (un seul à la fois, cf. dashboard()).
let _dashWallFeed = null;
let _dashUi = null;
let _lastRoster = null;

const PAGES = {

  // ─── TABLEAU DE BORD ──────────────────────────────────────────────────────
  async dashboard() {
    const content = document.getElementById('main-content');
    content.innerHTML = `<div class="db" id="dash-root">${appSplashHtml()}</div>`;

    let allChars = sortCharactersForDisplay(getCachedCollection('characters') || []);
    let story = STATE.isAdmin ? (getCachedCollection('story') || []) : [];
    let quests = STATE.isAdmin ? (getCachedCollection('quests') || []) : [];
    let agenda = null;
    let summary = null;
    let presence = [];
    let wallDocs = [];
    let wallRead = null;
    let wallReadReady = !STATE.user?.uid;
    let wallRequested = false, wallStarted = false, previewRequested = false;
    let stopPreview = null;
    const loadWall = () => {
      wallRequested = true;
      if (!wallReadReady || wallStarted || !_dashWallFeed) return;
      wallStarted = true;
      stopPreview?.();
      _dashWallFeed.start(wallSeenAt());
    };
    const loadPreview = () => {
      if (previewRequested || wallRequested) return;
      previewRequested = true;
      stopPreview = subscribeRecentCollection('bastionAnnonces', docs => {
        if (wallStarted) return;
        wallDocs = docs || [];
        schedulePaint();
      }, { field: 'ts', max: 1, silent: true });
    };
    let { bastion, bastionId, investments: bastionInvestments } = bastionSignalSnapshot();
    let movements = bastionActivity(bastion, bastionInvestments, STATE.user?.uid);
    let pickGroupId = '';
    let paintQueued = false;
    let dashboardMounted = false;
    let dashboardAnimTimer = null;
    // Comme la sélection de table, la vue du registre ne vit que dans cet onglet.
    const rosterKey = STATE.isAdmin ? `${STATE.adventure?.id}:${STATE.user?.uid}` : '';
    const restore = rosterKey && getRouteSub('dashboard') === 'compagnie' && _lastRoster?.key === rosterKey
      ? _lastRoster : null;
    let rosterFilter = restore?.filter || 'all';
    let rosterQuery = restore?.query || '';
    let rosterSort = restore?.sort || { key: 'nom', dir: 1 };
    let rosterView = 'groups';
    let rosterScope = restore?.scope || '', roster = null;
    try { rosterView = localStorage.getItem('dash-roster-view') === 'table' ? 'table' : 'groups'; } catch { /* stockage privé */ }
    const groupOverrides = new Map();
    const uidAliases = _uidAliasesForCurrentUser();
    const aliasSet = new Set(uidAliases);

    const iconPaths = {
      calendar: '<rect x="2.5" y="3.5" width="11" height="10" rx="1.5"/><path d="M2.5 6.5h11M5.5 2v3M10.5 2v3"/>',
      clock: '<circle cx="8" cy="8" r="5.8"/><path d="M8 5v3.2l2 1.3"/>',
      'map-pin': '<path d="M8 14s4.5-4.2 4.5-7.5a4.5 4.5 0 00-9 0C3.5 9.8 8 14 8 14z"/><circle cx="8" cy="6.5" r="1.6"/>',
      flag: '<path d="M3.5 14V2.5M3.5 3h8.5l-2 3 2 3H3.5"/>',
      play: '<path d="M5 3.2v9.6c0 .5.5.8 1 .5l7.3-4.8a.6.6 0 000-1L6 2.7c-.5-.3-1 0-1 .5z" fill="currentColor" stroke="none"/>',
      shield: '<path d="M8 1.8l5 2v4c0 3.2-2.2 5.3-5 6.4-2.8-1.1-5-3.2-5-6.4v-4z"/>',
      coin: '<circle cx="8" cy="8" r="5.5"/><path d="M8 5.5v5"/>',
      plus: '<path d="M8 3v10M3 8h10"/>',
      edit: '<path d="M11 2.5l2.5 2.5L6 12.5H3.5V10z"/>',
      'arrow-right': '<path d="M3 8h10M9 4l4 4-4 4"/>',
      'refresh-cw': '<path d="M13 5V2l-2 2a5.5 5.5 0 10.8 7.3M3 11v3l2-2"/>',
      search: '<circle cx="7" cy="7" r="4.3"/><path d="M10.2 10.2L14 14"/>',
      columns: '<rect x="2" y="3" width="5" height="10" rx="1"/><rect x="9" y="3" width="5" height="10" rx="1"/>',
      rows: '<path d="M3 4h10M3 8h10M3 12h10"/>',
      external: '<path d="M8.5 3H13v4.5M13 3L7 9"/><path d="M11 9.5V13H3V5h3.5"/>',
      heart: '<path d="M8 13S2.5 10 2.5 5.8A2.8 2.8 0 018 4a2.8 2.8 0 015.5 1.8C13.5 10 8 13 8 13z"/>',
      message: '<path d="M2.5 3.5h11v8h-6L4 14v-2.5H2.5z"/>',
      alert: '<path d="M8 2l6 11H2z"/><path d="M8 6v3M8 11.3h.01"/>',
      check: '<path d="M2.5 8.5L6 12l7.5-8"/>',
    };
    const icon = (id, size = 14) => `<svg width="${size}" height="${size}" viewBox="0 0 ${iconPaths[id] ? '16 16' : '24 24'}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${iconPaths[id] || `<use href="./assets/img/icons.svg#icon-${id}"/>`}</svg>`;
    const wallSeenAt = () => Math.max(bastionWallSeenAt(), Number(wallRead?.seenAt) || 0);
    const schedulePaint = () => {
      // Toute donnée a pu changer : on invalide les mémos par paint pour que les
      // handlers lus entre deux paints (toggleQuest…) recalculent sur l'état frais.
      _ctrlMemo = _liveMemo = _groupsMemo = _sessionsMemo = null;
      if (paintQueued) return;
      paintQueued = true;
      requestAnimationFrame(paint);
    };
    const todayIso = () => localDayKey();
    const parseIso = value => {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
      return match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : null;
    };
    const dateInfo = value => {
      const date = parseIso(value);
      if (!date) return { day: '--', month: '', weekday: '', short: 'Date à définir', when: '' };
      const base = parseIso(todayIso());
      const days = Math.round((date - base) / 86_400_000);
      return {
        date,
        days,
        day: String(date.getDate()).padStart(2, '0'),
        month: new Intl.DateTimeFormat('fr-FR', { month: 'short' }).format(date).replace('.', ''),
        weekday: new Intl.DateTimeFormat('fr-FR', { weekday: 'long' }).format(date),
        short: new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }).format(date).replace('.', ''),
        when: days === 0 ? "aujourd’hui" : days === 1 ? 'demain' : days > 1 ? `dans ${days} jours` : '',
      };
    };
    // Mémos par paint : controlledChars() et liveUids() sont appelés plusieurs
    // fois par rendu (par groupe, par avatar) alors que leur résultat est
    // constant pendant un paint. On calcule une fois et on réinitialise au début
    // de chaque paint → données fraîches à chaque rendu, aucune péremption, moins
    // d'allocations répétées dans le rendu le plus fréquent de l'app.
    let _ctrlMemo = null, _liveMemo = null, _groupsMemo = null, _sessionsMemo = null;
    const controlledChars = () => {
      if (_ctrlMemo) return _ctrlMemo;
      _ctrlMemo = STATE.isAdmin ? allChars : getControlledCharacters(allChars, STATE.user?.uid);
      return _ctrlMemo;
    };
    const liveUids = () => {
      if (_liveMemo) return _liveMemo;
      const now = Date.now();
      _liveMemo = new Set((presence || [])
        .filter(item => item?.uid && item.uid !== STATE.user?.uid)
        .filter(item => {
          const ts = item.lastSeen?.toMillis?.() ?? 0;
          return ts > 0 && now - ts < PRESENCE_TTL_MS;
        })
        .map(item => item.uid));
      return _liveMemo;
    };
    const groups = () => {
      if (!isFeatureEnabled('story')) return [];
      if (_groupsMemo) return _groupsMemo;
      const base = STATE.isAdmin
        ? activeGroupsFromSources(story, quests)
        : (isUsableSummary(summary) ? summary.groups : []);
      _groupsMemo = base.map(group => ({
        ...group,
        participants: groupOverrides.get(group.id) || group.participants || [],
      }));
      return _groupsMemo;
    };
    const sessions = () => {
      if (!isFeatureEnabled('agenda')) return [];
      if (_sessionsMemo) return _sessionsMemo;
      const base = STATE.isAdmin
        ? compactDashboardSessions(agenda, quests)
        : (isUsableSummary(summary) ? summary.sessions : []);
      const order = { m: 0, a: 1, s: 2 };
      _sessionsMemo = base
        .filter(session => isAgendaSessionUpcoming(session, todayIso()))
        .filter(session => {
          if (STATE.isAdmin) return true;
          if (session.participantUids?.some(uid => aliasSet.has(uid))) return true;
          // Les anciens résumés peuvent ne pas contenir participantUids. Dans
          // ce cas, on se rabat sur les participants du groupe au lieu de
          // montrer au joueur les séances de toute l'aventure.
          const group = groups().find(item => item.id === session.questId);
          return !!group && groupJoined(group);
        })
        .sort((a, b) => String(a.date).localeCompare(String(b.date))
          || (order[a.slot] ?? 9) - (order[b.slot] ?? 9));
      return _sessionsMemo;
    };
    // Utilisée par la séance, les séances suivantes et les cartes de groupe : la
    // retirer fait planter chaque paint dès qu'un groupe existe (tableau de bord
    // figé sur son premier rendu, mur du Bastion compris).
    const charForParticipant = participant => (participant?.charId
      ? allChars.find(char => char.id === participant.charId)
      : participant?.uid && allChars.find(char => char.uid === participant.uid))
      || { nom: participant?.nom || 'Personnage', uid: participant?.uid || '' };
    const failedArt = new Set();
    const availableImage = url => url && !failedArt.has(url) ? url : '';
    const portraitEntity = char => failedArt.size && failedArt.has(characterPortraitSrc(char))
      ? { nom: char.nom || char.name || char.pseudo } : char;
    const avatar = (entity, className = '', live = false) => {
      const sizes = { sm: 24, md: 34, lg: 46, xl: 56 };
      const sizeClass = className.split(/\s+/).find(value => sizes[value]);
      return characterAvatarHtml(portraitEntity(entity), {
        size: sizes[sizeClass] || 32, tag: 'span',
        className: `db-av ${className}${live ? ' live' : ''}`.trim(),
        border: 'none',
        background: 'var(--surface-2)',
      });
    };
    const groupJoined = group => (group?.participants || []).some(participant =>
      aliasSet.has(participant?.uid)
      || controlledChars().some(char => char.id && char.id === participant?.charId));
    const charInGroup = (char, group) => (group.participants || []).some(participant =>
      participant?.charId ? participant.charId === char.id : participant?.uid && charForParticipant(participant).id === char.id);
    const freeChars = list => controlledChars().filter(char => !list.some(group => charInGroup(char, group)));
    const charVitals = char => {
      const pvMax = calcPVMax(char) || Number(char.pvBase) || 10;
      const pmMax = calcPMMax(char) || Number(char.pmBase) || 10;
      const pv = Number(char.hp ?? char.pvActuel ?? pvMax);
      const pm = Number(char.pmActuel ?? pmMax);
      return {
        pv, pvMax, pm, pmMax,
        pvPct: pvMax > 0 ? Math.max(0, Math.min(100, Math.round(pv / pvMax * 100))) : 0,
        pmPct: pmMax > 0 ? Math.max(0, Math.min(100, Math.round(pm / pmMax * 100))) : 0,
      };
    };
    const missionImage = group => {
      const cachedStory = STATE.isAdmin ? story : (getCachedCollection('story') || []);
      const mission = cachedStory.find(item => String(item?.id || '') === String(group?.missionId || ''));
      if (availableImage(mission?.imageUrl)) return { url: mission.imageUrl, soft: false };
      return { url: availableImage(group?.missionThumb), soft: true };
    };
    // Le lien complet évite que la fiche ajoute une seconde entrée à l'historique.
    const sheetRoute = party => {
      const own = controlledChars();
      const here = party?.filter(char => char.id && own.some(item => item.id === char.id));
      const pool = here?.length ? here : own;
      const sheet = getDefaultCharForUser(pool, STATE.user?.uid) || pool[0];
      return sheet?.id ? sheet.id + '/apercu' : '';
    };
    const desk = createCampaignDesk(document.getElementById('dash-root'), {
      schedulePaint, failedArt, portraitEntity, charForParticipant, charVitals, dateInfo, missionImage, avatar, liveUids, sheetRoute,
    });

    const playerCharactersSection = groupList => {
      const chars = controlledChars();
      const sheet = char => {
        const vitals = charVitals(char);
        const teams = groupList.filter(group => charInGroup(char, group));
        const level = Number(char.niveau) || 1;
        const xp = Number(char.exp ?? char.xp) || 0;
        const threshold = calcPalier(level) || 1;
        const xpPct = Math.max(0, Math.min(100, Math.round(xp / threshold * 100)));
        const color = /^#[0-9a-f]{6}$/i.test(char.auraColor || '') ? char.auraColor : characterColor(char);
        return `<button type="button" class="db-my-sheet${vitals.pvPct < 30 ? ' low' : ''}" style="--ac:${color}" data-action="_dashQuickChar" data-id="${_esc(char.id)}">
          <span class="db-hero-char-portrait">${characterPortraitContent(portraitEntity(char), { imgStyle: '', fallbackClass: 'ini' })}</span>
          <span class="db-my-name">
            <b>${_esc(char.nom || 'Personnage')}</b>
            <span>${_esc([char.classe, char.race, 'Niv. ' + level].filter(Boolean).join(' · '))}</span>
            <span class="db-xp"><i><u style="width:${xpPct}%"></u></i>${xp >= threshold ? 'Seuil de niveau atteint' : `${(threshold - xp).toLocaleString('fr-FR')} XP avant le niveau ${level + 1}`}</span>
          </span>
          <span class="db-my-vitals"><span>PV ${rosterGauge(vitals)}</span><span>PM ${rosterGauge(vitals, true)}</span></span>
          <span class="db-my-values"><span>CA <b>${calcCA(char) || 10}</b></span><span>Or <b>${formatGold(calcOr(char))}</b></span></span>
          ${isFeatureEnabled('story') ? `<span class="db-my-teams">${teams.length ? teams.map(group =>
            `<span><b>${_esc(group.title || 'Groupe')}</b><small>${_esc([group.act, group.missionTitle].filter(Boolean).join(' · '))}</small></span>`
          ).join('') : 'Sans groupe'}</span>` : ''}
          ${icon('arrow-right', 17)}
        </button>`;
      };
      return `<section class="db-sec">
        <header class="db-board-title"><h2>${chars.length === 1 ? 'Mon personnage' : 'Mes personnages'}</h2>
          ${chars.length ? `<button type="button" class="cp-link" data-navigate="characters" data-nav-sub="${_esc(sheetRoute())}">${chars.length === 1 ? 'Ouvrir la fiche' : 'Toutes les fiches'} ${icon('external',16)}</button>` : ''}
        </header>
        <div class="db-stream">${chars.length ? chars.map(sheet).join('') : `<button type="button" class="db-empty db-create-sheet" data-navigate="characters">
          ${icon('plus', 22)}<b>Créer ma fiche</b></button>`}
        </div>
      </section>`;
    };

    const groupsSection = groupList => {
      const available = freeChars(groupList);
      const mine = [], open = [];
      for (const team of companyIndex(allChars, groupList, sessions(), charInGroup).teams) {
        (groupJoined(team.group) ? mine : open).push(team);
      }
      const groupRow = ({ group, label, session, mission }, joined) => {
        const members = (group.participants || []).map(charForParticipant);
        const id = _esc(group.id);
        const cover = missionImage(group)?.url;
        const ownSeat = joined && group.participants?.some(participant => aliasSet.has(participant?.uid));
        const pick = !joined && available.length > 1;
        const choosing = pick && pickGroupId === group.id;
        const when = session ? `${dateInfo(session.date).short} · ${agendaSessionTime(session).replace(':', ' h ')}` : '';
        const names = members.map(m => m.nom).filter(Boolean).join(', ');
        return `<article class="db-party-row">
          <span class="db-mission-art">${icon('compass', 20)}${cover ? `<img src="${_esc(cover)}" alt="" loading="lazy" decoding="async">` : ''}</span>
          <div class="db-party-name">
            <h3>${joined ? `<button type="button" class="db-select-group" data-cp="group" data-group="${id}" title="À la table">${_esc(label)} ${icon('arrow-right', 15)}</button>` : _esc(label)}</h3>
            ${mission ? `<p>${_esc(mission)}</p>` : ''}
          </div>
          <div class="db-party-members" title="${_esc(names)}">
            ${members.length ? `<span class="db-stack" aria-hidden="true">${members.slice(0, 5).map(char => avatar(char, 'md', liveUids().has(char.uid))).join('')}</span>` : ''}
            <span>${members.length ? plural(members.length, 'membre') : 'Aucun membre'}${names ? `<small>${_esc(names)}</small>` : ''}</span>
          </div>
          ${joined && isFeatureEnabled('agenda') ? `<span class="db-party-date">${icon('calendar', 15)} ${_esc(when || 'Date à fixer')}</span>` : ''}
          ${ownSeat || (!joined && available.length) ? `<button type="button" class="db-party-action" data-action="_dashToggleQuest" data-id="${id}"${pick ? ` aria-expanded="${choosing}"` : ''}>
            ${joined ? 'Quitter' : choosing ? 'Annuler' : 'Rejoindre'}
          </button>` : ''}
          ${choosing ? `<div class="db-pick">
            <span>Avec quel personnage ?</span>
            ${available.map(char => `<button type="button" data-action="_dashPickQuestChar" data-id="${id}" data-char="${_esc(char.id)}">${avatar(char, 'sm')}${_esc(char.nom || '?')}</button>`).join('')}
          </div>` : ''}
        </article>`;
      };
      const section = (teams, joined, first) => `<section class="db-sec db-party${joined ? ' is-joined' : ''}">
        <header class="db-board-title">
          <div><h2>${joined ? (teams.length === 1 ? 'Mon groupe' : 'Mes groupes') : 'Groupes ouverts'}</h2><small>${teams.length}</small></div>
          ${first ? `<button type="button" class="cp-link" data-navigate="story">Trame ${icon('external',16)}</button>` : ''}
        </header>
        ${!joined && !available.length && teams.length ? `<p class="db-party-info">${controlledChars().length
          ? 'Tous tes personnages sont déjà dans un groupe.' : 'Crée un personnage pour rejoindre un groupe.'}</p>` : ''}
        <div class="db-stream">${teams.map(team => groupRow(team, joined)).join('') || '<p class="db-empty">Aucun groupe actif.</p>'}</div>
      </section>`;
      return `<div class="db-parties">
        ${mine.length ? section(mine, true, true) : ''}
        ${open.length || !mine.length ? section(open, false, !mine.length) : ''}
      </div>`;
    };

    const rosterOwner = char => {
      const account = STATE.adventure?.memberProfiles?.[char.uid];
      return account?.pseudo || account?.displayName || char.ownerPseudo || char.joueur || char.playerName || 'Joueur';
    };
    // Un seul index pour la navigation, la recherche et le tableau. La saisie
    // et le tri ne recalculent pas les statistiques et ne touchent pas aux données.
    const rosterData = groupList => {
      const company = companyIndex(allChars, groupList, sessions(), charInGroup);
      const selected = company.teams.find(team => 'g:' + team.group.id === rosterScope);
      if (!selected && rosterScope !== 'free') rosterScope = '';
      const chars = selected ? selected.chars : rosterScope === 'free' ? company.free : allChars;
      const rows = chars.map(char => ({
        char, owner: rosterOwner(char), v: charVitals(char), teams: company.members.get(char.id),
        online: liveUids().has(char.uid), ca: calcCA(char) || 10, gold: calcOr(char) || 0,
      }));
      return { ...company, rows, selected };
    };
    const rosterGauge = (v, mana = false) => {
      const pct = mana ? v.pmPct : v.pvPct;
      const n = mana ? v.pm : v.pv;
      const max = mana ? v.pmMax : v.pvMax;
      const label = !mana && n <= 0 ? '<b>K.O.</b>' : `<b>${n}</b><span>/${max}</span>`;
      return `<span class="db-meter${mana ? ' mana' : ''}"><i><u style="width:${pct}%"></u></i><span>${label}</span></span>`;
    };
    const rosterBody = ({ rows, selected }) => {
      const showGroup = !rosterScope;
      const list = rows.filter(row => {
        if (rosterFilter === 'online' && !row.online) return false;
        if (rosterFilter === 'low' && row.v.pvPct >= 30) return false;
        return !rosterQuery.trim() || companyMatches(row, rosterQuery);
      });
      if (!allChars.length && !selected) return `<div class="db-roster-empty">Aucune fiche dans cette aventure.${isFeatureEnabled('characters') ? '<button type="button" class="db-btn" data-navigate="characters">Créer un personnage</button>' : ''}</div>`;
      if (!rows.length) return `<div class="db-roster-empty">${selected ? 'Ce groupe ne contient aucun personnage.' : 'Tous les personnages ont un groupe.'}</div>`;
      if (!list.length) return '<div class="db-roster-empty">Aucun personnage ne correspond.<button type="button" class="db-btn" data-action="_dashRosterClear">Effacer les filtres</button></div>';
      const getters = {
        nom: row => row.char.nom || '', owner: row => row.owner, level: row => Number(row.char.niveau) || 1,
        pv: row => row.v.pvPct, pm: row => row.v.pmPct, ca: row => row.ca, gold: row => row.gold,
        group: row => row.teams[0]?.label || '~',
      };
      list.sort((a, b) => {
        const get = getters[rosterSort.key];
        const av = get(a), bv = get(b);
        const value = typeof av === 'number' ? av - bv : String(av).localeCompare(String(bv), 'fr');
        return value * rosterSort.dir || String(a.char.nom || '').localeCompare(String(b.char.nom || ''), 'fr');
      });
      const heads = [['nom', 'Personnage'], ['owner', 'Joueur'], ['level', 'Niv.'], ['pv', 'PV'], ['pm', 'PM'], ['ca', 'CA'], ['gold', 'Or']];
      if (showGroup) heads.push(['group', 'Groupe']);
      const header = heads.map(([key, label]) => {
        const sorted = rosterSort.key === key;
        return `<th scope="col" class="col-${key}"${sorted ? ` aria-sort="${rosterSort.dir > 0 ? 'ascending' : 'descending'}"` : ''}>
          <button type="button" data-action="_dashRosterSort" data-sort="${key}">${label}${sorted ? (rosterSort.dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`;
      }).join('');
      return `<table class="db-roster-table${showGroup ? ' with-teams' : ''}" aria-label="Personnages de la compagnie"><thead><tr>${header}</tr></thead>
        <tbody>${list.map(({ char, owner, v, teams, online, ca, gold }) => {
          const info = [char.classe, char.race].filter(Boolean).join(' · ');
          const title = [char.nom, owner, info, online && 'En ligne'].filter(Boolean).join(' · ');
          const links = showGroup && teams.map(({ group, label, mission }) =>
            `<button type="button" data-action="_dashRosterScope" data-scope="g:${_esc(group.id)}" title="${_esc(label + ' · ' + mission)}">${_esc(label)}<small>${_esc(mission)}</small></button>`).join('');
          return `<tr class="${v.pvPct < 30 ? 'low' : ''}" data-action="_dashQuickChar" data-id="${_esc(char.id)}">
            <td class="col-nom"><button type="button" data-action="_dashQuickChar" data-id="${_esc(char.id)}" class="db-table-who" title="${_esc(title)}">
              ${avatar(char, 'md', online)}<span class="db-who"><b>${_esc(char.nom || 'Personnage')}</b><small>${_esc(info)}</small><small class="for-narrow">${_esc(owner)}</small></span>
            </button></td>
            <td class="col-owner" title="${_esc(owner)}">${_esc(owner)}</td>
            <td class="col-level">${_esc(char.niveau || 1)}</td>
            <td class="col-pv">${rosterGauge(v)}</td>
            <td class="col-pm">${rosterGauge(v, true)}</td>
            <td class="col-ca">${_esc(ca)}</td>
            <td class="col-gold">${_esc(formatGold(gold))}</td>
            ${showGroup ? `<td class="col-group">${links || '<span>Sans groupe</span>'}</td>` : ''}
          </tr>`;
        }).join('')}</tbody></table>`;
    };
    const rosterContext = ({ selected }) => {
      if (!selected) return '';
      const { group, session, mission } = selected;
      const date = session && dateInfo(session.date);
      const when = date ? `${date.days === 0 ? 'Aujourd’hui' : date.short} · ${agendaSessionTime(session).replace(':', ' h ')}` : 'Planifier';
      const url = missionImage(group)?.url;
      return `<header class="db-current-team">
        ${url ? `<img src="${_esc(url)}" alt="" decoding="async">` : ''}
        <div><h2>${_esc(selected.label)}</h2>
          <button type="button" data-navigate="story" data-nav-sub="apercu/${_esc(group.missionId)}" title="Gérer dans la Trame">${_esc(mission || 'Trame')} ${icon('external', 13)}</button></div>
        <div class="db-team-actions">
          ${isFeatureEnabled('agenda') ? `<button type="button" data-navigate="agenda" data-nav-sub="${session ? _esc(sessionRoute(session)) : 'planning'}">${icon('calendar', 15)}${_esc(when)}</button>` : ''}
          <button type="button" data-cp="group" data-group="${_esc(group.id)}">À la table ${icon('arrow-right', 15)}</button>
        </div>
      </header>`;
    };
    const rosterDirectory = ({ teams, free }) => {
      const row = (scope, label, count, detail = '', cover = '', date = '') => `<button type="button" class="db-scope" data-action="_dashRosterScope" data-scope="${_esc(scope)}" aria-pressed="${scope === rosterScope}" title="${_esc([label, detail, date].filter(Boolean).join(' · '))}">
        ${detail ? `<span class="db-directory-art">${icon('compass', 18)}${cover ? `<img src="${_esc(cover)}" alt="" loading="lazy" decoding="async">` : ''}</span>` : icon('users', 17)}
        <span class="db-scope-name"><b>${_esc(label)}</b>${date ? `<time>${_esc(date)}</time>` : ''}${detail ? `<small>${_esc(detail)}</small>` : ''}</span><span>${count}</span>
      </button>`;
      return `<nav class="db-directory" id="db-directory" aria-label="Par groupe">
        ${row('', 'Toute la compagnie', allChars.length)}
        ${row('free', 'Sans groupe', free.length)}
        <h3>Groupes de mission</h3>
        ${teams.map(({ group, label, mission, chars, session }) =>
          row('g:' + group.id, label, chars.length, group.missionTitle || mission, missionImage(group)?.url, session ? dateInfo(session.date).short : '')
        ).join('') || '<p>Aucun groupe actif</p>'}
      </nav>`;
    };
    const rosterPicker = ({ teams, free }) => {
      const option = (scope, label) => `<option value="${_esc(scope)}"${rosterScope === scope ? ' selected' : ''}>${_esc(label)}</option>`;
      return `<label class="db-roster-picker">${icon('users', 16)}
        <select data-change="_dashRosterPick" aria-label="Groupe de mission">
          ${option('', 'Toute la compagnie (' + allChars.length + ')')}
          ${option('free', 'Sans groupe (' + free.length + ')')}
          ${teams.map(({ group, label, mission }) => option('g:' + group.id, label + ' — ' + mission)).join('')}
        </select>
      </label>`;
    };
    const gmRosterSection = groupList => {
      roster = rosterData(groupList);
      const { rows } = roster;
      const filters = [['all', 'Tous', rows.length], ['online', 'En ligne', rows.filter(r => r.online).length], ['low', 'PV bas', rows.filter(r => r.v.pvPct < 30).length]];
      const show = rosterView === 'groups';
      return `<section class="db-company${show ? ' with-directory' : ''}" aria-label="La compagnie">
        <div class="db-company-bar">
          <button type="button" class="db-directory-toggle" data-action="_dashRosterView" data-view="${show ? 'table' : 'groups'}" aria-controls="db-directory" aria-expanded="${show}" title="${show ? 'Masquer' : 'Afficher'} les groupes">${icon('columns', 16)} Groupes</button>
          ${rosterPicker(roster)}
          <label class="db-roster-search">${icon('search', 16)}<input id="db-roster-query" type="search" placeholder="Nom, joueur, classe ou groupe" value="${_esc(rosterQuery)}" autocomplete="off" data-input="_dashRosterSearch" aria-label="Chercher dans la compagnie"><kbd>/</kbd></label>
          <div class="db-roster-filters" role="group" aria-label="Filtrer la compagnie">${filters.map(([key, label, count]) =>
            `<button type="button" data-action="_dashRosterFilter" data-filter="${key}" aria-pressed="${rosterFilter === key}">${label} <span>${count}</span></button>`
          ).join('')}</div>
          ${isFeatureEnabled('characters') ? `<button type="button" class="db-all-sheets" data-navigate="characters" data-nav-sub="${_esc(sheetRoute())}">Fiches ${icon('external',14)}</button>` : ''}
        </div>
        ${rosterDirectory(roster)}
        <div class="db-directory-main">${rosterContext(roster)}
          <div id="db-roster-body">${rosterBody(roster)}</div>
        </div>
      </section>`;
    };
    const updateRosterTable = () => {
      const body = document.getElementById('db-roster-body');
      if (body && roster) body.innerHTML = rosterBody(roster);
    };

    const wallSection = ({ unread, shown, activity }) => {
      rememberBastionNews(shown);
      const seenAt = wallSeenAt();
      const card = post => {
        const char = allChars.find(item => item.id === post.charId) || { nom: post.charName || post.author || 'Personnage', photo: post.charImage || '' };
        const type = BASTION_WALL_TYPES[post.type] || BASTION_WALL_TYPES.message;
        const names = [...wallReactionGroups(post, allChars).values()].flat();
        const reactions = names.length;
        const replies = Number(post.commentCount) || (post.comments || []).length;
        const isUnread = post.ts > seenAt && post.uid !== STATE.user?.uid;
        // Vente du Marché : l'objet et son prix, même sans message.
        const sale = post.type === 'offre' && Array.isArray(post.listing?.items) && post.listing.items.length
          ? { name: post.listing.name || 'Objet', price: Number(post.listing.bid?.amount || post.listing.price || 0) } : null;
        const preview = availableImage(post.imagePreview) || (typeof post.images?.[0] === 'string' ? availableImage(post.images[0]) : '');
        const message = post.text || (!sale && !post.imageCount ? 'Nouvelle publication' : '');
        return `<button type="button" class="db-post${isUnread ? ' unread' : ''}" data-navigate="bastion" data-nav-sub="post:${_esc(post.id)}">
          <span class="db-post-face">${avatar(char, 'lg')}</span>
          <span class="db-post-body">
            <span class="db-post-head"><b>${_esc(post.charName || post.author || char.nom || 'Personnage')}</b>
              <span class="db-post-type" style="--post-color:${_esc(type.color)}">${_esc(type.label)}</span>
              ${post.pinned ? `<span class="db-post-pin">${icon('flag', 13)}Épinglé</span>` : ''}
              <span class="db-post-date">${timeAgo(post.ts)}</span>
            </span>
            ${message ? `<span class="db-post-copy">${_esc(message)}</span>` : ''}
            ${sale ? `<span class="db-wall-listing">${icon('bag', 16)}<b>${_esc(sale.name)}</b><strong>${goldLabel(sale.price)}</strong></span>` : ''}
            ${preview ? `<span class="db-post-image"><img src="${_esc(preview)}" loading="lazy" decoding="async" alt=""></span>` : ''}
            <span class="db-post-foot">
              <span title="${_esc(names.join(', '))}" aria-label="${plural(reactions, 'réaction')}">${icon('heart', 15)}${reactions}</span>
              ${reactions ? `<span class="db-post-names" title="${_esc(names.join(', '))}">${_esc(reactionNames(names))}</span>` : ''}
              <span aria-label="${plural(replies, 'réponse')}">${icon('message', 15)}${replies}</span>
              ${post.imageCount > (preview ? 1 : 0) ? `<span>${plural(post.imageCount, 'image')}</span>` : ''}
              ${isUnread ? '<strong>Non lu</strong>' : ''}
              ${icon('arrow-right', 16)}
            </span>
          </span>
        </button>`;
      };
      const news = unread ? plural(unread, 'publication non lue', 'publications non lues') : activity ? 'Nouvelle activité sur le mur' : '';
      return `<section class="db-sec db-wall">
        <div class="db-board-title"><div><h2>Mur du Bastion</h2>
          <small${news ? ' class="db-news"' : ''}>${news || 'Publications de l’aventure'}</small></div>
          <button type="button" class="db-btn pri" data-navigate="bastion" data-nav-sub="mur">${icon('edit', 16)} Publier</button>
        </div>
        <div class="db-stream">
          ${shown.length ? shown.map(card).join('') : `<div class="db-empty">${icon('message', 24)}<b>Le mur est prêt</b>Publiez la première nouvelle du Bastion.</div>`}
          <div class="db-wall-actions">
            ${news ? `<button type="button" class="db-link" data-action="_dashMarkWallRead">${icon('check', 16)}Marquer le mur comme lu</button>` : ''}
            <button type="button" class="db-link" data-navigate="bastion" data-nav-sub="mur">Voir tout le mur ${icon('arrow-right', 16)}</button>
          </div>
        </div>
      </section>`;
    };

    const bastionSection = wall => {
      const feed = wallSection(wall);
      if (!bastionId) return feed;
      if (!bastion) {
        const { ready, error } = bastionSignalSnapshot();
        if (!ready) return feed;
        return `${feed}<div class="db-empty">${icon('castle', 27)}<b>${error ? 'Bastion indisponible' : 'Pas encore de Bastion'}</b>
          <button type="button" class="db-link" data-navigate="bastion" data-nav-sub="apercu">Ouvrir le Bastion ${icon('arrow-right')}</button></div>`;
      }
      const projects = bastionRoomProjects(bastion, bastionInvestments);
      const catalog = Array.isArray(bastion.roomCatalog) ? bastion.roomCatalog : [];
      const rooms = bastion.salles || {};
      const buildings = catalog.filter(room => Number(rooms[room.slug]?.weeksLeftToBuild) > 0);
      const built = Object.values(rooms).filter(room => Number(room?.niveau) > 0).length;
      const items = (Array.isArray(bastion.coffre) ? bastion.coffre : []).reduce((n, it) => n + (Number(it?.quantite) || 0), 0);
      const metric = (sub, glyph, label, value) => `<button type="button" data-navigate="bastion" data-nav-sub="${sub}">
        <span>${icon(glyph, 15)}${label}</span><b>${value}</b></button>`;
      const projectRow = project => {
        const rows = roomInvestmentContributors(bastion, bastionInvestments, project.slug).map(row => ({
          ...row, char: allChars.find(item => item.id === row.charId) || { nom: row.charName },
        }));
        const total = Math.max(project.cost, rows.reduce((sum, row) => sum + row.amount, 0), 1);
        const segments = rows.map(({ char, amount }) => {
          const color = /^#[0-9a-f]{6}$/i.test(char.auraColor || '') ? char.auraColor : characterColor(char);
          return `<i style="background:${color};width:${amount / total * 100}%" title="${_esc(char.nom)} · ${goldLabel(amount)}"></i>`;
        }).join('');
        const level = project.def.unlimited ? project.target : ['','I','II','III'][project.target] || project.target;
        return `<button type="button" class="db-project" data-navigate="bastion" data-nav-sub="room:${_esc(project.slug)}">
          <span class="db-project-title"><b>${_esc(project.name)} ${level}</b>
            <span>${formatGold(project.invested)} / ${goldLabel(project.cost)}</span></span>
          ${project.next.bonus ? `<span class="db-project-desc">${_esc(project.next.bonus)}</span>` : ''}
          <span class="db-project-bar">${segments}</span>
          <span class="db-project-foot">
            <span class="db-stack">${rows.slice(0, 4).map(row => avatar(row.char, 'sm')).join('')}${rows.length > 4 ? `<small>+${rows.length - 4}</small>` : ''}</span>
            <span>${project.remaining > 0 ? `Il manque ${goldLabel(project.remaining)}` : 'Financé'}</span>
            <strong>${project.remaining > 0 ? 'Cotiser' : 'Voir'} ${icon('arrow-right')}</strong>
          </span>
        </button>`;
      };
      const cover = availableImage(bastion.imageUrl);
      return `<section class="db-keep">
        <button type="button" class="db-keep-art${cover ? ' has-art' : ''}" data-navigate="bastion" data-nav-sub="apercu">
          ${cover ? `<img src="${_esc(cover)}" alt="" decoding="async">` : ''}
          <span class="db-keep-mark">${icon('castle', 27)}</span>
          <span class="db-keep-name">
            <small>Période ${Number(bastion.semaine) || 1}</small>
            <b>${_esc(bastion.nom || 'Le Bastion')}</b>
            ${bastion.lieu ? `<span>${icon('map-pin', 15)}${_esc(bastion.lieu)}</span>` : ''}
          </span>
          ${icon('external', 17)}
        </button>
        <div class="db-keep-data">
          ${metric('coffre', 'coin', 'Trésor', goldLabel(bastion.or))}
          ${metric('coffre', 'bag', 'Coffre', plural(items, 'objet'))}
          ${metric('salles', 'layers', 'Salles', built)}
        </div>
      </section>
      ${feed}
      <aside class="db-bastion">
        ${wall.quests.active.length ? `<section class="db-sec db-keep-quests">
          <div class="db-board-title"><h2>Quêtes du Bastion</h2>
            <button type="button" class="db-link" data-navigate="bastion" data-nav-sub="quetes">Tout voir (${wall.quests.active.length}) ${icon('arrow-right', 16)}</button>
          </div>
          <div class="db-stream">
            ${priorityBastionQuests(wall.quests).slice(0, 3).map(quest => `<button type="button" class="db-building" data-navigate="bastion" data-nav-sub="quest:${_esc(quest.id)}">
              ${icon('flag', 16)}<b>${_esc(quest.titre || 'Quête sans titre')}</b>
              ${wall.quests.unread.has(quest.id) ? '<span class="db-unread-quest">À lire</span>' : `<span>${quest.statut === 'en_cours' ? 'En cours' : 'Ouverte'}</span>`}
            </button>`).join('')}
          </div>
        </section>` : ''}
        <section class="db-sec db-chantiers">
          <div class="db-board-title"><h2>Chantiers</h2>
            <button type="button" class="db-link" data-navigate="bastion" data-nav-sub="salles">Voir les salles ${icon('arrow-right', 16)}</button>
          </div>
          <div class="db-stream">
            ${!projects.length && !buildings.length ? `<div class="db-empty">${icon('layers', 24)}<b>Aucun chantier en cours</b>Les projets apparaissent ici dès la première cotisation.</div>` : ''}
            ${projects.slice(0, 3).map(projectRow).join('')}
            ${projects.length > 3 ? `<button type="button" class="db-link db-more-projects" data-navigate="bastion" data-nav-sub="salles">Voir les ${projects.length} projets ${icon('arrow-right')}</button>` : ''}
            ${buildings.map(room => `<button type="button" class="db-building" data-navigate="bastion" data-nav-sub="room:${_esc(room.slug)}">
              ${icon('clock', 17)}<b>${_esc(room.nom || room.slug)}</b>
              <span>Ouverture dans ${plural(Number(rooms[room.slug].weeksLeftToBuild), 'période')}</span>${icon('arrow-right')}</button>`).join('')}
          </div>
        </section>
        ${movements.recent.length ? `<section class="db-sec db-movements">
          <div class="db-board-title"><h2>Derniers mouvements</h2></div>
          <div class="db-stream">${movements.recent.map(event => `<button type="button" class="db-movement"
              data-navigate="bastion" data-nav-sub="${_esc(event.route)}" title="${_esc(event.label)}">
              ${icon(event.route === 'coffre' ? 'bag' : event.route === 'apercu' ? 'castle' : 'layers', 17)}
              <span>${_esc(event.label)}</span><small>${timeAgo(event.ts)}</small>
            </button>`).join('')}</div>
        </section>` : ''}
      </aside>`;
    };

    function paint() {
      paintQueued = false;
      _ctrlMemo = null; _liveMemo = null; _groupsMemo = null; _sessionsMemo = null; // données fraîches pour ce paint
      const root = document.getElementById('dash-root');
      if (!root || STATE.currentPage !== 'dashboard') return;
      const directoryTop = root.querySelector('.db-directory')?.scrollTop;
      STATE.characters = allChars;
      setDashboardPartyChars(allChars);
      const groupList = groups();
      const sessionList = sessions();
      const seenAt = wallSeenAt();
      const wall = isFeatureEnabled('bastion') ? {
        ...dashboardWallView({ docs: wallDocs, seenAt, uid: STATE.user?.uid }),
        // Le signal du mur inclut aussi les réponses, absentes du flux des publications.
        activity: bastionWallHasUnread(seenAt),
        quests: bastionQuestState(),
        bastionId, latestMovement: movements.latest, loadPreview,
      } : null;
      // Un seul panneau de travail à la fois, sans recréer toute la compagnie
      // (portraits compris) à chaque changement de séance ou de présence.
      const body = desk.render({
        chars: allChars, groups: groupList, sessions: sessionList, agenda,
        own: controlledChars(), joined: groupList.filter(groupJoined),
        wall, bastionName: bastion?.nom,
        panels: {
          compagnie: () => gmRosterSection(groupList),
          personnages: () => playerCharactersSection(groupList),
          groupes: () => groupsSection(groupList),
          bastion: () => {
            loadWall();
            return `<div class="db-community">${bastionSection(wall)}</div>`;
          },
        },
      });
      // Préserver le nœud en cours de saisie (caret, composition et annulation)
      // quand un instantané de présence ou de personnage arrive pendant l'édition.
      const editing = root.contains(document.activeElement) && document.activeElement.matches('[data-cp-input], #cp-add-task input, #db-roster-query')
        ? document.activeElement : null;
      const next = document.createElement('template');
      next.innerHTML = body;
      const sameContext = editing && editing.closest('[data-campaign]')?.dataset.campaign
        === next.content.querySelector('[data-campaign]')?.dataset.campaign;
      const target = editing?.id === 'db-roster-query' ? next.content.querySelector('#db-roster-query')
        : sameContext && next.content.querySelector(editing.dataset.cpInput
          ? `[data-cp-input="${editing.dataset.cpInput}"]` : '#cp-add-task input');
      if (target) target.replaceWith(editing);
      root.replaceChildren(next.content);
      const directory = root.querySelector('.db-directory');
      if (directoryTop && directory) directory.scrollTop = directoryTop;
      if (target) editing.focus({ preventScroll: true });
      if (!dashboardMounted) {
        dashboardMounted = true;
        root.classList.add('anim');
        clearTimeout(dashboardAnimTimer);
        dashboardAnimTimer = setTimeout(() => root.classList.remove('anim'), 1800);
      }
    }

    const replaceParticipants = (groupId, participants) => {
      groupOverrides.set(groupId, participants);
      if (STATE.isAdmin) quests = quests.map(quest => quest.id === groupId ? { ...quest, participants } : quest);
      schedulePaint();
    };
    const persistParticipants = async (group, participants, leaving) => {
      const previous = group.participants || [];
      replaceParticipants(group.id, participants);
      const enriched = participants.map(participant => {
        const char = allChars.find(item => item.id === participant?.charId);
        return char ? questParticipantFromChar(char, participant.uid || char.uid) : participant;
      });
      const saved = await _dashSaveQuestParticipants(group.id, enriched, { leaving });
      if (!saved) replaceParticipants(group.id, previous);
      return saved;
    };
    _dashUi = {
      characterIds: () => (STATE.isAdmin ? allChars : controlledChars()).map(char => char.id),
      setRosterFilter(value) {
        rosterFilter = ['all', 'online', 'low'].includes(value) ? value : 'all';
        schedulePaint();
      },
      setRosterView(value) {
        rosterView = value === 'table' ? 'table' : 'groups';
        try { localStorage.setItem('dash-roster-view', rosterView); } catch { /* stockage privé */ }
        schedulePaint();
      },
      searchRoster(input) {
        rosterQuery = input?.value || '';
        updateRosterTable();
      },
      sortRoster(key) {
        const allowed = ['nom', 'owner', 'level', 'pv', 'pm', 'ca', 'gold', 'group'];
        if (!allowed.includes(key)) return;
        rosterSort = rosterSort.key === key
          ? { key, dir: -rosterSort.dir }
          : { key, dir: ['level', 'ca', 'gold'].includes(key) ? -1 : 1 };
        updateRosterTable();
        document.querySelector(`.db-roster-table [data-sort="${key}"]`)?.focus({ preventScroll: true });
      },
      clearRoster() {
        rosterFilter = 'all';
        rosterQuery = '';
        schedulePaint();
      },
      setRosterScope(scope) {
        rosterScope = scope || '';
        rosterQuery = '';
        rosterFilter = 'all';
        if (rosterScope && rosterSort.key === 'group') rosterSort = { key: 'nom', dir: 1 };
        schedulePaint();
      },
      async toggleQuest(groupId) {
        const groupList = groups();
        const group = groupList.find(item => item.id === groupId);
        if (!group) { showNotif('Groupe introuvable.', 'error'); return; }
        if (groupJoined(group)) {
          const next = (group.participants || []).filter(participant => !aliasSet.has(participant?.uid));
          if (next.length === group.participants?.length) return;
          await persistParticipants(group, next, true);
          pickGroupId = '';
          return;
        }
        const available = freeChars(groupList);
        if (!available.length) {
          if (!controlledChars().length) {
            showNotif('Crée d’abord un personnage pour rejoindre un groupe.', 'info');
            goToChar('');
          } else showNotif('Tous tes personnages sont déjà dans un groupe.', 'info');
          return;
        }
        if (available.length > 1) {
          pickGroupId = pickGroupId === groupId ? '' : groupId;
          schedulePaint();
          return;
        }
        await this.pickQuestChar(groupId, available[0].id);
      },
      async pickQuestChar(groupId, charId) {
        const group = groups().find(item => item.id === groupId);
        const char = controlledChars().find(item => item.id === charId);
        if (!group || !char) { showNotif('Groupe ou personnage introuvable.', 'error'); return; }
        if (groupJoined(group) || !freeChars(groups()).includes(char)) {
          pickGroupId = '';
          schedulePaint();
          showNotif('Cette inscription a changé. Vérifie le groupe et le personnage.', 'info');
          return;
        }
        const next = [
          ...(group.participants || []).filter(participant => !aliasSet.has(participant?.uid)),
          questParticipantFromChar(char, STATE.user?.uid || char.uid),
        ];
        pickGroupId = '';
        await persistParticipants(group, next, false);
      },
      async markWallRead() {
        const uid = STATE.user?.uid;
        if (!uid) return;
        const seenAt = bastionWallReadThrough(bastionWallLastActivity(wallDocs));
        wallRead = { uid, seenAt, updatedAt: Date.now() };
        rememberBastionWallRead(seenAt);
        if (wallStarted) _dashWallFeed?.setSeenAt(seenAt);
        refreshBastionWallDot();
        try {
          await saveDoc('bastionWallReads', uid, wallRead, { silent: true });
        } catch (error) {
          console.warn('[dashboard] lecture du mur non synchronisée', error);
          showNotif('Lecture enregistrée sur cet appareil, mais non synchronisée.', 'warning');
        }
      },
    };
    const uiRef = _dashUi;

    const dashboardKeydown = event => {
      if (STATE.currentPage !== 'dashboard' || !STATE.isAdmin) return;
      const search = document.getElementById('db-roster-query');
      if (event.key === '/' && !event.defaultPrevented && !event.ctrlKey && !event.altKey && !event.metaKey
          && !isTypingTarget(document.activeElement) && !document.querySelector('#modal-overlay.show, [aria-modal="true"]:not(#modal-overlay, [hidden], [aria-hidden="true"])')) {
        event.preventDefault();
        if (search) search.focus();
        else desk.openSearch();
      } else if (event.key === 'Escape' && document.activeElement === search && rosterQuery) {
        rosterQuery = '';
        search.value = '';
        updateRosterTable();
      }
    };
    document.addEventListener('keydown', dashboardKeydown);
    document.addEventListener('app:page-changed', () => {
      document.removeEventListener('keydown', dashboardKeydown);
      if (rosterKey && content.querySelector('.db-company')) {
        _lastRoster = { key:rosterKey, scope:rosterScope, filter:rosterFilter, query:rosterQuery, sort:rosterSort };
      }
      clearTimeout(dashboardAnimTimer);
    }, { once: true });

    watch('dash-characters', 'characters', data => { allChars = sortCharactersForDisplay(data || []); schedulePaint(); });
    if (STATE.isAdmin) {
      watch('dash-story', 'story', data => { story = data || []; schedulePaint(); });
      const stopGroups = subscribeActiveQuests(data => { quests = data; schedulePaint(); });
      document.addEventListener('app:page-changed', stopGroups, { once: true });
      watchDoc('dash-agenda', 'agenda_session', 'next', data => { agenda = data; schedulePaint(); });
      watch('dash-presence', 'presence', data => { presence = data || []; schedulePaint(); });
    } else {
      watchDoc('dash-summary', 'settings', 'dashboardSummary', data => { summary = isUsableSummary(data) ? data : null; schedulePaint(); }, { silent: true });
      // Même document compact déjà suivi par la cloche ; pas de listener de groupe.
      watchDoc('dash-brief-index', 'agenda_session', 'next', data => { agenda = data; schedulePaint(); }, { silent: true });
    }
    if (isFeatureEnabled('bastion')) {
      _dashWallFeed?.stop();
      const syncBastionCard = () => {
        ({ bastion, bastionId, investments: bastionInvestments } = bastionSignalSnapshot());
        movements = bastionActivity(bastion, bastionInvestments, STATE.user?.uid);
        schedulePaint();
      };
      document.addEventListener('app:bastion-signal-changed', syncBastionCard);
      const wallFeed = createDashboardWallFeed(
        { subscribeRecent: subscribeRecentCollection, subscribeWhere: subscribeRecentWhere },
        docs => { wallDocs = docs || []; schedulePaint(); },
      );
      _dashWallFeed = wallFeed;
      if (STATE.user?.uid) watchDoc('dash-bastion-wall-read', 'bastionWallReads', STATE.user.uid, data => {
        const previous = wallSeenAt();
        wallRead = data;
        const seenAt = wallSeenAt();
        wallReadReady = true;
        if (wallStarted) wallFeed.setSeenAt(wallSeenAt());
        else if (wallRequested) loadWall();
        if (seenAt > previous) {
          rememberBastionWallRead(seenAt);
          refreshBastionWallDot();
        }
        schedulePaint();
      }, { silent: true });
      document.addEventListener('app:page-changed', () => {
        wallFeed.stop();
        stopPreview?.();
        document.removeEventListener('app:bastion-signal-changed', syncBastionCard);
        if (_dashWallFeed === wallFeed) _dashWallFeed = null;
        if (_dashUi === uiRef) _dashUi = null;
      }, { once: true });
    } else {
      document.addEventListener('app:page-changed', () => {
        if (_dashUi === uiRef) _dashUi = null;
      }, { once: true });
    }
    paint();
  },

  // ─── CHARACTERS ─────────────────────────────────────────────────────────────
  async characters() {
    const uid      = STATE.user.uid;
    const allChars = sortCharactersForDisplay(await loadChars());
    STATE.characters = allChars;
    const chars = getControlledCharacters(allChars, uid);
    const content = document.getElementById('main-content');
    // Conserver le même hôte quand une première fiche est attribuée en direct.
    content.innerHTML = '<div id="char-sheet-area"></div>';
    const area = content.firstElementChild;
    const showEmpty = () => {
      STATE.activeChar = null;
      charSession.set(null, false, 'apercu');
      if (area.querySelector('.cs-empty-sheet')) return;
      document.getElementById('identity-popover-layer')?.remove();
      area.innerHTML = `<section class="cs-empty-sheet">
        <h2>${STATE.isAdmin ? 'Aucun personnage dans cette aventure' : 'Aucune fiche pour le moment'}</h2>
        <p>${STATE.isAdmin ? 'Choisis le joueur à qui attribuer la première fiche.' : 'Crée ton personnage ou demande au MJ de te confier une fiche existante.'}</p>
        <button type="button" class="char-pill-new" data-action="createNewChar">Nouveau personnage</button>
      </section>`;
    };
    if (!chars.length) showEmpty();
    if (chars.length > 0) {
      const target = consumeTargetCharacter();
      // Deep-link : #characters/<idPerso>/<onglet> (onglet ouvert au clic molette,
      // lien partagé). Formes tolérées : ".../<onglet>" seul, ou id seul.
      const [routeA, routeB] = getRouteSub('characters').split('/');
      const routeId  = routeB || chars.some(c => c.id === routeA) ? routeA : '';
      const routeTab = routeB || (!routeId && routeA) || 'apercu';
      const targetId = (typeof target === 'string' ? target : target?.id) || routeId;
      const targetTab = (typeof target === 'object' ? target?.tab : null) || routeTab || null;
      // Sélection par défaut : la cible explicite (VTT…), sinon le perso favori
      // (★ par défaut) du joueur, sinon le premier.
      const charToShow = (targetId ? chars.find(c => c.id === targetId) : null)
        || getDefaultCharForUser(chars, STATE.user?.uid)
        || chars[0];
      STATE.activeChar = charToShow;
      renderCharSheet(charToShow, targetTab);
    }

    // La collection personnages est déjà session-live : cet abonnement ne
    // crée pas de lecture supplémentaire. Il permet notamment d’afficher sans
    // rechargement un objet envoyé depuis le VTT.
    let previousChars = chars;
    watch("characters-live", "characters", data => {
      if (STATE.currentPage !== "characters" || !area.isConnected) return;
      const allNextChars = sortCharactersForDisplay(data || []);
      const nextChars = getControlledCharacters(allNextChars, STATE.user.uid);
      const activeId = charSession.getCurrentChar()?.id || STATE.activeChar?.id;
      const previousActive = previousChars.find(c => c.id === activeId);
      const nextActive = nextChars.find(c => c.id === activeId);
      STATE.characters = allNextChars;
      for (const c of nextChars) {
        const previousInv = previousChars.find(old => old.id === c.id)?.inventaire || [];
        const currentInv = c.inventaire || [];
        if (currentInv.length <= previousInv.length) continue;
        const labels = currentInv.slice(previousInv.length).map(item => item?.nom || "Objet").join(", ");
        showNotif("📦 Inventaire de " + (c.nom || "votre personnage") + " mis à jour : " + labels, "success");
      }
      previousChars = nextChars;
      if (!nextActive) {
        const fallback = getDefaultCharForUser(nextChars, STATE.user?.uid) || nextChars[0];
        if (fallback) renderCharSheet(fallback, charSession.getCurrentCharTab());
        else showEmpty();
        return;
      }
      STATE.activeChar = nextActive;
      // La fiche ouverte doit relire le même objet que le reste de l'app : chaque
      // snapshot fournit de nouveaux objets, et une édition (relations, notes…)
      // écrite sur la copie fraîche restait invisible jusqu'au rechargement.
      const tab = charSession.getCurrentCharTab();
      if (charSession.getCurrentChar()?.id !== nextActive.id) return;
      charSession.set(nextActive, canControlCharacter(nextActive), tab);
      charSession.syncSheet(previousActive, nextActive);
    });
  },

  // ─── SHOP ───────────────────────────────────────────────────────────────────
  async shop() {
    const { renderShop } = await import('./shop.js');
    await renderShop();
  },

  // ─── MAP ────────────────────────────────────────────────────────────────────
  async map() {
    const content = document.getElementById('main-content');

    // La page map prend toute la hauteur dispo ; navigation.js nettoie ces styles inline en quittant la page.
    content.style.padding = '0';
    content.style.height  = 'calc(100vh - var(--header-height))';

    content.innerHTML = `
    <div class="map-page-shell">
      <div id="map-container" class="map-page-container"></div>
    </div>`;

    // Import et init carte interactive
    const { initMap } = await import('./map.js');
    await initMap(document.getElementById('map-container'));
  },

// ─── BASTION ────────────────────────────────────────────────────────────────
  async bastion() {
    const { default: renderBastionPage } = await import('./bastion.js');
    await renderBastionPage();
  },

  // ─── ACHIEVEMENTS ───────────────────────────────────────────────────────────
  async achievements() {
    // Shell uniquement — le contenu est délégué à achievements.js (_achRenderContent)
    const achState = PAGES._achievementsShellState || { items: [], filter: 'all', view: 'galerie', search: '' };
    const allItems = achState.items.length ? achState.items : await loadCollection('achievements');
    // Les joueurs ne doivent rien voir des HF secrets, y compris dans les compteurs
    const items = STATE.isAdmin ? allItems : allItems.filter(a => !a.secret);
    const content = document.getElementById('main-content');

    const CATS = Array.isArray(achState.categories) && achState.categories.length
      ? achState.categories
      : [
        { id: 'epique',   label: 'Épique',   emoji: '⚔️',  color: '#4f8cff' },
        { id: 'comique',  label: 'Comique',  emoji: '🎭',  color: '#e8b84b' },
        { id: 'histoire', label: 'Histoire', emoji: '📖',  color: '#22c38e' },
      ];
    const defaultCat = CATS[0]?.id || 'epique';
    const byCat = Object.fromEntries(CATS.map(c => [c.id, 0]));
    items.forEach(a => { const c = a.categorie || defaultCat; if (c in byCat) byCat[c]++; });
    const total        = items.length;
    const activeFilter = achState.filter ?? 'all';
    const activeView   = achState.view   ?? 'galerie';
    const activeGroup  = ['mission', 'month'].includes(achState.group) ? achState.group : 'none';
    const activeDensity = ['s', 'l'].includes(achState.density) ? achState.density : 'm';
    const activeOrder = achState.galleryOrder === 'desc' ? 'desc' : 'asc';
    const animations = `<button type="button" class="hall-tool-btn" data-ach-motion hidden>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path class="ach-motion-pause" d="M8 5v14m8-14v14"/><path class="ach-motion-play" d="m7 4 12 8-12 8z"/></svg>
      <span>Pause</span>
    </button>`;

    content.innerHTML = `<div class="hall-root">
    <section class="hall-command" aria-label="Navigation des hauts-faits">
      <div class="hall-command-in">
        <div class="hall-command-head">
          <div class="view-toggle" role="tablist" aria-label="Mode d'affichage des hauts-faits">
            <button type="button" class="view-tab${activeView === 'galerie' ? ' active' : ''}" data-action="_achSetView" data-val="galerie" data-nav-page="achievements" data-nav-sub="galerie" role="tab" aria-selected="${activeView === 'galerie'}">Galerie</button>
            <button type="button" class="view-tab${activeView === 'timeline' ? ' active' : ''}" data-action="_achSetView" data-val="timeline" data-nav-page="achievements" data-nav-sub="timeline" role="tab" aria-selected="${activeView === 'timeline'}">Chronologie</button>
            <button type="button" class="view-tab${activeView === 'missions' ? ' active' : ''}" data-action="_achSetView" data-val="missions" data-nav-page="achievements" data-nav-sub="missions" role="tab" aria-selected="${activeView === 'missions'}">Missions</button>
          </div>
          <div class="hall-command-title">
            <h1>Hauts-Faits</h1>
            <small>${total} ${total > 1 ? 'souvenirs' : 'souvenir'}</small>
          </div>
          <span class="hall-command-spacer"></span>
          ${STATE.isAdmin ? `<div class="hall-command-tools">
            <button type="button" class="hall-tool-btn" data-action="_achToggleBulkMode" title="Classer plusieurs hauts-faits" aria-label="Sélectionner plusieurs hauts-faits" aria-pressed="false">
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="m7 12 3.2 3.2L17 8.5"/></svg>
              <span data-ach-bulk-label>Sélectionner</span>
            </button>
            <button type="button" class="hall-tool-btn" data-action="openAchievementCategoriesAdmin" title="Gérer les catégories" aria-label="Gérer les catégories de hauts-faits">
              <svg aria-hidden="true"><use href="./assets/img/icons.svg#icon-cog"/></svg>
            </button>
            <button type="button" class="hall-tool-btn hall-tool-btn--primary" data-action="openAchievementModal" title="Ajouter un haut-fait" aria-label="Ajouter un haut-fait">
              <span class="hall-tool-plus" aria-hidden="true">+</span>
              <span>Nouveau</span>
              <kbd>N</kbd>
            </button>
          </div>` : ''}
        </div>
        <div class="hall-command-controls">
          <div class="hall-filter-board" role="group" aria-label="Catégorie de hauts-faits">
        <button type="button" class="hall-filter-card${activeFilter === 'all' ? ' active' : ''}" style="--c:#7eb0ff" data-filter="all" data-action="_achSetFilter" data-val="all" aria-pressed="${activeFilter === 'all'}">
          <span class="hall-filter-copy">
            <strong>Tous</strong>
            <small class="hall-filter-num">${total}</small>
          </span>
        </button>
        ${CATS.map(c => {
          const count = byCat[c.id] || 0;
          return `
        <button type="button" class="hall-filter-card${activeFilter === c.id ? ' active' : ''}" style="--c:${_esc(c.color)}" data-filter="${_esc(c.id)}" data-action="_achSetFilter" data-val="${_esc(c.id)}" aria-pressed="${activeFilter === c.id}">
          <i class="hall-cat-dot" aria-hidden="true"></i>
          <span class="hall-filter-copy">
            <strong>${_esc(c.label)}</strong>
            <small class="hall-filter-num">${count}</small>
          </span>
        </button>`;
        }).join('')}
          </div>
          ${animations}
          <details class="hall-pop hall-filter-pop" name="hall-menu">
            <summary aria-label="Filtrer par personnage et mission" title="Filtrer par personnage et mission">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h18l-7 8v6l-4 2v-8z"/></svg>
              <span>Filtres</span><b data-hall-active hidden></b>
            </summary>
            <div id="ach-controls-extra" class="hall-menu ach-controls-extra" aria-label="Filtres avancés"></div>
          </details>
          <details class="hall-pop hall-display-pop" name="hall-menu"${activeView === 'missions' ? ' hidden' : ''}>
            <summary aria-label="Réglages d’affichage" title="Taille, ordre et regroupement">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h3m4 0h9M4 17h9m4 0h3"/><circle cx="9" cy="7" r="2"/><circle cx="15" cy="17" r="2"/></svg>
              <span>Affichage</span>
            </summary>
            <div class="hall-menu">
              <div class="ach-view-options ach-gallery-options" aria-label="Options de la fresque">
                <div class="ach-option-group" role="group" aria-label="Chapitres">
                  <span>Regrouper par</span>
                  <button type="button" class="${activeGroup === 'mission' ? 'active' : ''}" data-action="_achSetGroup" data-ach-group="mission">Missions</button>
                  <button type="button" class="${activeGroup === 'month' ? 'active' : ''}" data-action="_achSetGroup" data-ach-group="month">Mois</button>
                  <button type="button" class="${activeGroup === 'none' ? 'active' : ''}" data-action="_achSetGroup" data-ach-group="none">Aucun</button>
                </div>
                <div class="ach-option-group ach-density" role="group" aria-label="Taille des vignettes">
                  <span>Taille des images</span>
                  <button type="button" class="${activeDensity === 's' ? 'active' : ''}" data-action="_achSetDensity" data-ach-density="s" title="Vignettes compactes" aria-label="Vignettes compactes"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2h3v3H2zM6.5 2h3v3h-3zM11 2h3v3h-3zM2 6.5h3v3H2zM6.5 6.5h3v3h-3zM11 6.5h3v3h-3zM2 11h3v3H2zM6.5 11h3v3h-3zM11 11h3v3h-3z"/></svg></button>
                  <button type="button" class="${activeDensity === 'm' ? 'active' : ''}" data-action="_achSetDensity" data-ach-density="m" title="Vignettes confort" aria-label="Vignettes confort"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2h5v5H2zM9 2h5v5H9zM2 9h5v5H2zM9 9h5v5H9z"/></svg></button>
                  <button type="button" class="${activeDensity === 'l' ? 'active' : ''}" data-action="_achSetDensity" data-ach-density="l" title="Grandes vignettes" aria-label="Grandes vignettes"><svg viewBox="0 0 16 16" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="1.5"/></svg></button>
                </div>
                <button type="button" class="ach-order-btn${activeOrder === 'desc' ? ' active' : ''}" data-action="_achSetGalleryOrder" data-ach-order="${activeOrder === 'desc' ? 'asc' : 'desc'}" aria-pressed="${activeOrder === 'desc'}" title="Inverser l'ordre">${activeOrder === 'desc' ? '↓ Plus récents d’abord' : '↑ Plus anciens d’abord'}</button>
              </div>
              <div class="ach-view-options ach-chronicle-options" aria-label="Options de la chronologie">
                <div class="ach-option-group" role="group" aria-label="Affichage">
                  <span>Affichage</span>
                  <button type="button" data-action="_achSetChronicleMode" data-ach-chronicle-mode="recit">Récit</button>
                  <button type="button" data-action="_achSetChronicleMode" data-ach-chronicle-mode="sommaire">Sommaire</button>
                </div>
                <button type="button" class="ach-order-btn" data-action="_achToggleTimelineDir" title="Inverser l’ordre du récit">↑ Plus anciens d’abord</button>
              </div>
              <p class="hall-sort-help" hidden></p>
            </div>
          </details>
          <div class="hall-command-search">
            <label class="search-wrap" for="ach-search-input">
              <svg aria-hidden="true"><use href="./assets/img/icons.svg#icon-search"/></svg>
              <input type="search" placeholder="Rechercher un souvenir…" id="ach-search-input" aria-label="Rechercher dans les hauts-faits"
                value="${_esc(achState.search || '')}"
                data-input="_achSetSearch">
              <kbd>/</kbd>
            </label>
          </div>
        </div>
      </div>
    </section>
    <div class="ach-mini" aria-hidden="true">
      <div class="ach-mini-in">
        <strong class="ach-mini-title">Hauts-Faits</strong>
        <button type="button" class="ach-mini-crumb" data-action="_achMiniCrumb" title="Revenir au début de cette section">
          <span class="ach-mini-art">✦</span>
          <span class="ach-mini-copy"><small class="ach-mini-kicker">Fresque</small><b class="ach-mini-label">Fresque de campagne</b></span>
          <span class="ach-mini-pos"></span>
        </button>
        <div class="ach-mini-filters" id="ach-mini-filters"></div>
        <label class="ach-mini-search" aria-label="Rechercher dans les hauts-faits">
          <svg aria-hidden="true"><use href="./assets/img/icons.svg#icon-search"/></svg>
          <input type="search" id="ach-mini-search-input" value="${_esc(achState.search || '')}" placeholder="Rechercher…" data-input="_achSetSearch">
          <kbd>/</kbd>
        </label>
        ${animations}
        ${STATE.isAdmin ? '<button type="button" class="ach-mini-new" aria-label="Créer un haut-fait" data-action="openAchievementModal"><span>+</span> Nouveau</button>' : ''}
        <button type="button" class="ach-mini-top" data-action="_achScrollTop" title="Revenir en haut" aria-label="Revenir en haut">↑</button>
      </div>
      <div class="ach-chronicle-compact"></div>
    </div>
    <div class="hall-content">
      <div id="ach-content">${appSplashHtml('')}</div>
    </div>
    <div id="ach-chronicle-drop" hidden></div>
    </div>`;
  },

  // ─── COLLECTION ─────────────────────────────────────────────────────────────
  async collection() {
    const { renderCollectionPage } = await import('./collection.js');
    await renderCollectionPage();
  },

  // ─── ADMIN ──────────────────────────────────────────────────────────────────


};

async function goToChar(id, tab = null) {
  setTargetCharacter(id, tab);
  const { navigate } = await import('../core/navigation.js');
  navigate('characters');
}

async function _dashQuickChar(btn) {
  const id = btn.dataset.id;
  const root = btn.closest('#dash-root');
  if (!id || !root) return;
  // Seul le panneau actif est monté. Les boutons suivent exactement son ordre
  // (tri et filtres inclus), même lorsque le clic vient d’une cellule de la ligne.
  const allowed = new Set(_dashUi?.characterIds?.() || []);
  const list = Array.from(root.querySelectorAll('button[data-action="_dashQuickChar"]'), button => button.dataset.id)
    .filter(charId => allowed.has(charId));
  const { quickViewChar } = await import('./characters/quick-view.js');
  if (root.isConnected && STATE.currentPage === 'dashboard') quickViewChar(id, { list });
}

function _uidAliasesForCurrentUser() {
  return [
    STATE.user?.uid,
    ...(Array.isArray(STATE.profile?.previousUids) ? STATE.profile.previousUids : []),
    ...(Array.isArray(STATE.profile?.uidAliases) ? STATE.profile.uidAliases : []),
  ].filter(Boolean);
}

async function _dashSaveQuestParticipants(questId, participants, { leaving = false } = {}) {
  try {
    await saveDoc('quests', questId, { participants });
    showNotif(leaving ? 'Tu as quitté ce groupe.' : 'Tu as rejoint ce groupe !', leaving ? 'info' : 'success');
    return true;
  } catch (e) {
    console.error('[dashboard] quest participants save failed', e);
    showNotif(e?.code === 'permission-denied' ? 'Action non autorisée sur ce groupe.' : 'Erreur de sauvegarde du groupe.', 'error');
    return false;
  }
}

async function _dashToggleQuest(btn) {
  const questId = btn?.dataset?.id;
  if (!questId || !_dashUi?.toggleQuest) return;
  if (btn) btn.disabled = true;
  try { await _dashUi.toggleQuest(questId); }
  finally { if (btn?.isConnected) btn.disabled = false; }
}

async function _dashPickQuestChar(btn) {
  const questId = btn?.dataset?.id;
  const charId = btn?.dataset?.char;
  if (!questId || !charId || !_dashUi?.pickQuestChar) return;
  if (btn) btn.disabled = true;
  try { await _dashUi.pickQuestChar(questId, charId); }
  finally { if (btn?.isConnected) btn.disabled = false; }
}

registerActions({
  async passCharacterRelay(select) {
    const character = (getCachedCollection('characters') || STATE.characters)
      .find(char => char.id === select.dataset.id);
    if (!character || !canControlCharacter(character)) return;
    const relay = controlRelay(character, STATE.adventure, STATE.user.uid);
    const target = relay?.options.find(person => person.uid === select.value);
    if (!target || target.uid === relay.active.uid) return;
    select.disabled = true;
    try {
      await updateInCol('characters', character.id, { controlRelayUid: target.uid });
      if (select.isConnected) select.closest('.control-relay')?.classList.toggle('mine', target.mine);
      showNotif(`${character.nom || 'Personnage'} · ${target.mine ? 'Tu as la main' : target.label + ' a la main'}`, 'success');
    } catch (error) {
      console.warn('[personnage] relais', error);
      select.value = relay.active.uid;
      showNotif('Le relais n’a pas pu être transmis.', 'error');
    } finally { select.disabled = false; }
  },
  // Dashboard
  _goToChar:             (btn) => goToChar(btn.dataset.id, btn.dataset.tab),
  _dashQuickChar,
  _dashToggleQuest:      (btn) => _dashToggleQuest(btn),
  _dashPickQuestChar:    (btn) => _dashPickQuestChar(btn),
  _dashMarkWallRead:     ()    => _dashUi?.markWallRead?.(),
  _dashRosterFilter:     (btn) => _dashUi?.setRosterFilter?.(btn.dataset.filter),
  _dashRosterView:       (btn) => _dashUi?.setRosterView?.(btn.dataset.view),
  _dashRosterSearch:     (input) => _dashUi?.searchRoster?.(input),
  _dashRosterSort:       (btn) => _dashUi?.sortRoster?.(btn.dataset.sort),
  _dashRosterClear:      () => _dashUi?.clearRoster?.(),
  _dashRosterScope:      (btn) => _dashUi?.setRosterScope?.(btn.dataset.scope),
  _dashRosterPick:       (input) => _dashUi?.setRosterScope?.(input.value),
  openAdventureSwitcher: ()    => openAdventureSwitcher(),


});


export default PAGES;
