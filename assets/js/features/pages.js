// ══════════════════════════════════════════════
// PAGES
// ══════════════════════════════════════════════
import { isTypingTarget } from '../shared/typing-target.js';
import { STATE } from '../core/state.js';
import { PRESENCE_TTL_MS } from '../shared/presence-ttl.js';
import { registerActions } from '../core/actions.js';
import { loadChars, loadCollection, getCachedCollection, saveDoc, subscribeRecentCollection } from '../data/firestore.js';
import { subscribeRecentWhere } from '../data/firestore-queries.js';
import { _esc, _norm, appSplashHtml, pageHeaderHtml } from '../shared/html.js';
import { emptyStateHtml } from '../shared/list-renderer.js';
import { isFeatureEnabled } from '../shared/features.js';
import { activeGroupsFromSources, compactDashboardSessions, isUsableSummary } from '../shared/dashboard-summary.js';
import { agendaSessionTime, isAgendaSessionUpcoming } from '../shared/agenda-sessions.js';
import { calcPalier, calcPVMax, calcPMMax, calcCA, calcOr, getDefaultCharForUser, sortCharactersForDisplay } from '../shared/char-stats.js';
import { showNotif } from '../shared/notifications.js';
import { watch, watchDoc } from '../shared/realtime.js';
import { setDashboardPartyChars } from '../shared/dashboard-session.js';
import { setTargetCharacter, consumeTargetCharacter } from '../shared/character-navigation.js';
import { getRouteSub } from '../shared/route.js';
import { characterAvatarHtml, characterColor, characterPortraitContent } from '../shared/portraits.js';
import { getControlledCharacters } from '../shared/character-state.js';
import { questParticipantFromChar } from '../shared/participants.js';
import { BASTION_WALL_TYPES, bastionWallReactionCounts, bastionWallSeenKey } from '../shared/bastion-wall.js';
import { createDashboardWallFeed, dashboardWallView } from '../shared/dashboard-wall-feed.js';
import { bastionRoomProjects, roomInvestmentContributors } from '../shared/bastion-investments.js';
import { bastionSignalSnapshot } from '../shared/bastion-signal.js';
import { timeAgo } from '../shared/relative-time.js';
import { charSession } from '../shared/char-session.js';
import { openAdventureSwitcher } from '../core/layout.js';
import { localDayKey } from '../shared/format.js';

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

const PAGES = {

  // ─── DASHBOARD V4 ───────────────────────────────────────────────────────────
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
    let { bastion, bastionId, investments: bastionInvestments } = bastionSignalSnapshot();
    let pickGroupId = '';
    let paintQueued = false;
    let dashboardMounted = false;
    let dashboardAnimTimer = null;
    let rosterFilter = 'all';
    let rosterQuery = '';
    let rosterSort = { key: 'nom', dir: 1 };
    let rosterView = 'groups';
    let rosterFreeExpanded = false;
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
    };
    const icon = (id, size = 13) => `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPaths[id] || ''}</svg>`;
    const wallSeenAt = () => {
      let local = 0;
      try { local = Number(localStorage.getItem(bastionWallSeenKey(STATE.adventure?.id, STATE.user?.uid))) || 0; } catch { /* stockage privé */ }
      return Math.max(local, Number(wallRead?.seenAt) || 0);
    };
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
    const slotMeta = slot => ({
      m: { label: 'Matin', hours: '9 h – 13 h' },
      a: { label: 'Après-midi', hours: '14 h – 18 h' },
      s: { label: 'Soir', hours: '19 h – 23 h' },
    }[slot] || { label: 'Créneau', hours: 'à préciser' });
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
    const charForParticipant = participant => allChars.find(char => char.id === participant?.charId)
      || allChars.find(char => char.uid === participant?.uid)
      || { nom: participant?.nom || 'Personnage', uid: participant?.uid || '' };
    const avatar = (entity, className = '', live = false) => {
      const sizes = { sm: 24, md: 34, lg: 46, xl: 56 };
      const sizeClass = className.split(/\s+/).find(value => sizes[value]);
      return characterAvatarHtml(entity, {
        size: sizes[sizeClass] || 32,
        className: `db-av ${className}${live ? ' live' : ''}`.trim(),
        border: 'none',
        background: 'var(--surface-2)',
      });
    };
    const groupJoined = group => (group?.participants || []).some(participant =>
      aliasSet.has(participant?.uid)
      || controlledChars().some(char => char.id && char.id === participant?.charId));
    const groupForChar = (char, list = groups()) => list.find(group =>
      (group.participants || []).some(participant => participant?.charId === char.id
        || (!participant?.charId && participant?.uid === char.uid)));
    const freeChars = list => {
      const busy = new Set(list.flatMap(group => (group.participants || []).map(participant => participant?.charId).filter(Boolean)));
      return controlledChars().filter(char => !busy.has(char.id));
    };
    const bars = char => {
      const pvMax = calcPVMax(char) || char.pvBase || 10;
      const pmMax = calcPMMax(char) || char.pmBase || 10;
      const pv = char.hp ?? char.pvActuel ?? pvMax;
      const pm = char.pmActuel ?? pmMax;
      const pvPct = pvMax > 0 ? Math.max(0, Math.min(100, Math.round(pv / pvMax * 100))) : 0;
      const pmPct = pmMax > 0 ? Math.max(0, Math.min(100, Math.round(pm / pmMax * 100))) : 0;
      return `<span class="db-bars">
        <span class="db-bar${pvPct < 30 ? ' low' : ''}">PV<i><u style="width:${pvPct}%;--c:${pvPct < 30 ? 'var(--crimson)' : pvPct < 55 ? 'var(--amber)' : 'var(--emerald)'}"></u></i><b>${pv}/${pvMax}</b></span>
        <span class="db-bar">PM<i><u style="width:${pmPct}%;--c:var(--gold)"></u></i><b>${pm}/${pmMax}</b></span>
      </span>`;
    };

    const groupColor = id => {
      const palette = ['#ff9544', '#9d6fff', '#7dd3fc', '#f4c430', '#bca0ff', '#4f8cff'];
      let hash = 0;
      for (const ch of String(id || 'groupe')) hash = ((hash << 5) - hash + ch.charCodeAt(0)) | 0;
      return palette[Math.abs(hash) % palette.length];
    };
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
    const hpColor = pct => pct < 30 ? 'var(--crimson)' : pct < 55 ? 'var(--amber)' : 'var(--emerald)';
    const missionImage = group => {
      const cachedStory = STATE.isAdmin ? story : (getCachedCollection('story') || []);
      const mission = cachedStory.find(item => String(item?.id || '') === String(group?.missionId || ''));
      if (mission?.imageUrl) return { url: mission.imageUrl, soft: false };
      return group?.missionThumb ? { url: group.missionThumb, soft: true } : { url: '', soft: false };
    };
    const cssUrl = value => String(value || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    const portraitCard = (char, index, total, { mine = false, gm = false, overflow = 0 } = {}) => {
      const middle = (total - 1) / 2;
      const delta = index - middle;
      const rotation = (delta * 3.2).toFixed(2);
      const drop = (Math.abs(delta) ** 2 * 2.4).toFixed(1);
      if (overflow) return `<span class="db-cast-card more" style="--k:${index};--r:${rotation}deg;--y:${drop}px">+${overflow}</span>`;
      const vitals = charVitals(char);
      const color = /^#[0-9a-f]{6}$/i.test(char.auraColor || '') ? char.auraColor : characterColor(char);
      const title = `${char.nom || 'Personnage'}${char.classe ? ` · ${char.classe}` : ''} · niv. ${char.niveau || 1}`;
      return `<button type="button" class="db-cast-card${mine ? ' me' : ''}" style="--k:${index};--r:${rotation}deg;--y:${drop}px;--ac:${color}" data-action="_dashQuickChar" data-id="${_esc(char.id)}" title="${_esc(title)}" aria-label="Ouvrir l’aperçu de ${_esc(char.nom || 'ce personnage')}">
        ${characterPortraitContent(char, { fallbackClass: 'ini' })}${mine ? '<span class="tag">Toi</span>' : ''}${gm && liveUids().has(char.uid) ? '<span class="live"></span>' : ''}
        ${gm && vitals.pvPct < 30 ? `<span class="hurt"><u style="width:${vitals.pvPct}%"></u></span>` : ''}<b>${_esc(char.nom || 'Personnage')}</b>
      </button>`;
    };
    const cast = (chars, { ownOnly = false } = {}) => {
      const mineIds = new Set(controlledChars().map(char => char.id));
      const visible = chars.length > 6 ? chars.slice(0, 5) : chars.slice(0, 6);
      const overflow = Math.max(0, chars.length - visible.length);
      const cards = [...visible.map((char, index) => portraitCard(char, index, visible.length + (overflow ? 1 : 0), {
        mine: !ownOnly && !STATE.isAdmin && mineIds.has(char.id) && chars.some(item => !mineIds.has(item.id)),
        gm: STATE.isAdmin,
      }))];
      if (overflow) cards.push(portraitCard({}, cards.length, cards.length + 1, { overflow }));
      const onlineCount = STATE.isAdmin ? chars.filter(char => liveUids().has(char.uid)).length : 0;
      return `<div class="db-cast"><div class="db-cast-k">${ownOnly ? (chars.length > 1 ? 'Tes personnages attendent' : 'Ton personnage attend') : `La compagnie · ${chars.length}`}${STATE.isAdmin && onlineCount ? `<em>${onlineCount} en ligne</em>` : ''}</div><div class="db-cast-row">${cards.join('')}</div></div>`;
    };

    const sessionSection = (list, groupList) => {
      const first = list[0];
      if (!first) {
        const own = controlledChars();
        const hasGroup = groupList.some(groupJoined);
        const copy = STATE.isAdmin
          ? 'Planifie une date pour un groupe de la Trame : elle apparaîtra ici pour toute la compagnie.'
          : hasGroup
            ? "Le MJ n'a pas encore fixé de date. Indique tes disponibilités pour l'aider à choisir."
            : 'Rejoins un groupe ci-dessous pour être convoqué à la prochaine séance.';
        return `<section class="db-hero empty noart${own.length ? '' : ' solo'} rise" style="--i:1;--gc:${groupColor(groupList[0]?.id)}"><div class="db-hero-art dots"></div><div class="db-hero-main"><div class="db-hero-info"><div class="db-hero-k">${STATE.isAdmin ? 'Agenda' : 'Prochaine séance'}</div><h1>Aucune séance prévue</h1><p class="db-hero-p">${_esc(copy)}</p><div class="db-hero-act">${STATE.isAdmin ? `<button type="button" class="db-go" data-navigate="agenda">${icon('calendar')}Planifier une séance</button>` : `<button type="button" class="db-go" data-navigate="vtt">${icon('play', 15)}Entrer dans la table</button>`}<button type="button" class="db-glass" data-navigate="${STATE.isAdmin ? 'vtt' : 'agenda'}">${STATE.isAdmin ? `${icon('play', 15)}Entrer dans la table` : `${icon('calendar')}Mes disponibilités`}</button></div></div>${own.length ? cast(own, { ownOnly: true }) : ''}</div></section>`;
      }
      const group = groupList.find(item => item.id === first.questId) || {};
      const color = groupColor(group.id);
      const date = dateInfo(first.date);
      const slot = slotMeta(first.slot);
      const participants = (group.participants || []).map(charForParticipant);
      const image = missionImage(group);
      const [hourNumber, minutes] = agendaSessionTime(first).split(':');
      const hour = hourNumber ? `${+hourNumber} h${minutes === '00' ? '' : ` ${minutes}`}` : slot.hours;
      const when = date.days === 0 ? `${slot.label === 'Soir' ? 'Ce soir' : slot.label === 'Après-midi' ? 'Cet après-midi' : 'Ce matin'} · ${hour}` : date.days === 1 ? 'Demain' : date.days > 1 ? `Dans ${date.days} jours` : date.short;
      const hurt = STATE.isAdmin ? participants.filter(char => charVitals(char).pvPct < 30) : [];
      const facts = [
        [icon('calendar', 15), 'Date', date.days === 0 ? "Aujourd'hui" : new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }).format(date.date)],
        [icon('clock', 15), 'Créneau', `${slot.label} · ${hour}`],
        ...(group.location ? [[icon('map-pin', 15), 'Lieu', group.location]] : []),
      ];
      const next = list.slice(1, 4);
      return `<section class="db-hero${image.url ? '' : ' noart'}${date.days === 0 ? ' today' : ''} rise" style="--i:1;--gc:${color}">
        ${image.url ? `<div class="db-hero-art${image.soft ? ' soft' : ''}" style="background-image:url('${_esc(cssUrl(image.url))}')"></div>` : '<div class="db-hero-art dots"></div>'}
        <div class="db-hero-main"><div class="db-hero-info"><div class="db-hero-k"><span class="db-hero-when"><i></i>${_esc(when)}</span><span>${date.days === 0 ? 'Séance du jour' : 'Prochaine séance'}</span></div>
          <h1>${_esc(group.missionTitle || 'Séance de l’aventure')}</h1><div class="db-hero-sub">${icon('flag', 14)}<b>${_esc(group.title || 'Groupe')}</b>${group.act ? `<span>· ${_esc(group.act)}</span>` : ''}</div>
          <div class="db-facts">${facts.map(([pic, label, value]) => `<div class="db-fact">${pic}<span><small>${label}</small><b>${_esc(value)}</b></span></div>`).join('')}${hurt.length ? `<div class="db-fact alert">${icon('alert', 15)}<span><small>À soigner avant</small><b>${hurt.map(char => { const v = charVitals(char); return `${_esc(char.nom || '?')} ${v.pv}/${v.pvMax}`; }).join(' · ')}</b></span></div>` : ''}</div>
          <div class="db-hero-act"><button type="button" class="db-go" data-navigate="vtt">${icon('play', 15)}Entrer dans la table</button><button type="button" class="db-glass" data-navigate="story">Voir la mission ${icon('arrow-right')}</button></div></div>${cast(participants)}</div>
        ${next.length ? `<div class="db-hero-next"><span class="db-next-k">Ensuite</span>${next.map(item => { const itemGroup = groupList.find(g => g.id === item.questId) || {}; const itemDate = dateInfo(item.date); const itemChars = (itemGroup.participants || []).map(charForParticipant); return `<button type="button" class="db-next" style="--gc:${groupColor(itemGroup.id)}" data-navigate="agenda"><span class="db-next-date"><small>${_esc(new Intl.DateTimeFormat('fr-FR', { weekday: 'short' }).format(itemDate.date))}</small><b>${itemDate.date?.getDate() || '--'}</b><small>${_esc(itemDate.month)}</small></span><span class="db-next-title"><b>${_esc(itemGroup.title || 'Groupe')}</b><span>${_esc(itemGroup.missionTitle || 'Mission')} · ${_esc(slotMeta(item.slot).label.toLowerCase())}</span></span>${itemChars.length ? `<span class="db-stack">${itemChars.slice(0, 4).map(char => avatar(char, 'sm')).join('')}</span>` : ''}</button>`; }).join('')}</div>` : ''}
      </section>`;
    };

    const playerCharactersSection = groupList => {
      const chars = controlledChars();
      const card = char => {
        const vitals = charVitals(char);
        const group = groupForChar(char, groupList);
        const level = Number(char.niveau) || 1;
        const xp = Number(char.exp ?? char.xp) || 0;
        const threshold = calcPalier(level) || 1;
        const xpPct = Math.max(0, Math.min(100, Math.round(xp / threshold * 100)));
        const color = /^#[0-9a-f]{6}$/i.test(char.auraColor || '') ? char.auraColor : characterColor(char);
        return `<button type="button" class="db-hero-char rise" style="--ac:${color}" data-action="_dashQuickChar" data-id="${_esc(char.id)}"><span class="db-hero-char-in"><span class="db-hero-char-portrait">${characterPortraitContent(char, { fallbackClass: 'ini' })}<span class="db-hero-char-level">Niv. ${level}</span></span><span class="db-hero-char-body"><span class="db-hero-char-name"><b>${_esc(char.nom || '?')}</b><small>${_esc([char.classe, char.race].filter(Boolean).join(' · '))}</small></span>${bars(char)}<span class="db-xp"><span>Niveau ${level + 1} dans <b>${Math.max(0, threshold - xp).toLocaleString('fr-FR')} XP</b></span><i><u style="width:${xpPct}%"></u></i></span><span class="db-chips"><span class="db-chip">${icon('shield')}CA <b>${calcCA(char) || 10}</b></span><span class="db-chip">${icon('coin')}<b>${calcOr(char) || 0}</b> or</span>${group ? `<span class="db-chip grp" style="--gc:${groupColor(group.id)}">${icon('flag')}${_esc(group.title)}</span>` : '<span class="db-chip">Sans groupe</span>'}${vitals.pvPct < 30 ? '<span class="db-chip warn">PV bas</span>' : ''}</span></span></span></button>`;
      };
      return `<section class="db-sec rise" style="--i:2"><div class="db-sh"><h2>${chars.length > 1 ? 'Mes personnages' : 'Mon personnage'}</h2>${chars.length > 1 ? `<span class="n">${chars.length}</span>` : ''}<span class="rule"></span>${chars.length ? `<button type="button" class="db-link" data-navigate="characters">Fiches ${icon('arrow-right')}</button>` : ''}</div><div class="db-hero-chars">${chars.length ? chars.map(card).join('') : `<button type="button" class="db-hero-char-new" data-navigate="characters"><i>${icon('plus', 18)}</i><b>Ton héros t’attend</b><span>Crée ta fiche pour rejoindre un groupe et être convoqué aux séances.</span></button>`}</div></section>`;
    };

    const groupsSection = groupList => {
      const available = freeChars(groupList);
      const sorted = STATE.isAdmin ? groupList : [...groupList].sort((a, b) => Number(groupJoined(a)) - Number(groupJoined(b)));
      const openCount = groupList.filter(group => !groupJoined(group)).length;
      const card = group => {
        const joined = !STATE.isAdmin && groupJoined(group);
        const members = (group.participants || []).map(charForParticipant);
        const session = sessions().find(item => item.questId === group.id);
        const picker = pickGroupId === group.id ? `<div class="db-pick"><small>Avec quel personnage ?</small><div>${available.length ? available.map(char => `<button type="button" class="c" data-action="_dashPickQuestChar" data-id="${_esc(group.id)}" data-char="${_esc(char.id)}">${avatar(char, 'sm')}${_esc(char.nom || '?')}</button>`).join('') : '<small>Tous tes personnages sont déjà dans un groupe.</small>'}</div></div>` : '';
        const action = STATE.isAdmin
          ? `<button type="button" class="db-link" data-navigate="story">Gérer ${icon('arrow-right')}</button>`
          : joined
            ? `<button type="button" class="db-btn ghost" data-action="_dashToggleQuest" data-id="${_esc(group.id)}">Quitter</button>`
            : available.length
              ? `<button type="button" class="db-btn pri" data-action="_dashToggleQuest" data-id="${_esc(group.id)}">Rejoindre</button>`
              : controlledChars().length
                ? `<button type="button" class="db-btn" disabled>Aucun personnage libre</button>`
                : `<button type="button" class="db-btn" disabled>Crée d’abord une fiche</button>`;
        return `<article class="db-g${joined ? ' in' : ''}" style="--gc:${groupColor(group.id)}"><div class="db-g-k"><span>${_esc([group.act, group.missionTitle].filter(Boolean).join(' · ') || 'Mission')}</span><em>${joined ? 'Rejoint' : 'Ouvert'}</em></div><h3>${_esc(group.title || 'Groupe')}</h3><p>${icon('calendar')}${session ? `Séance ${_esc(dateInfo(session.date).short.toLowerCase())}` : 'Pas encore de date'}</p>${picker}<div class="db-g-f">${members.length ? `<span class="db-stack">${members.slice(0, 4).map(char => avatar(char, 'sm', liveUids().has(char.uid))).join('')}</span>` : ''}<small>${members.length ? `${members.length} membre${members.length > 1 ? 's' : ''}` : 'Aucun membre'}</small>${action}</div></article>`;
      };
      return `<section class="db-sec rise" style="--i:3"><div class="db-sh"><h2>Groupes ouverts</h2><span class="n">${openCount}</span><span class="rule"></span><button type="button" class="db-link" data-navigate="story">Trame ${icon('arrow-right')}</button></div><div class="db-groups">${sorted.length ? sorted.map(card).join('') : '<div class="db-card db-empty"><b>Aucun groupe actif</b>Les groupes ouverts de la Trame apparaîtront ici.</div>'}</div></section>`;
    };

    const rosterMatches = (char, groupList) => {
      const vitals = charVitals(char);
      if (rosterFilter === 'online' && !liveUids().has(char.uid)) return false;
      if (rosterFilter === 'low' && vitals.pvPct >= 30) return false;
      if (rosterFilter === 'free' && groupForChar(char, groupList)) return false;
      if (rosterQuery.trim()) {
        const query = _norm(rosterQuery.trim());
        const haystack = [char.nom, char.ownerPseudo, char.joueur, char.playerName, char.classe, char.race].map(_norm);
        if (!haystack.some(value => value.includes(query))) return false;
      }
      return true;
    };
    const rosterMember = char => {
      const vitals = charVitals(char);
      const owner = char.ownerPseudo || char.joueur || char.playerName || 'Joueur';
      const ko = vitals.pv <= 0;
      const title = `${char.nom || '?'} · ${[char.classe, char.race].filter(Boolean).join(' ')} · niv. ${char.niveau || 1} · PV ${vitals.pv}/${vitals.pvMax} · PM ${vitals.pm}/${vitals.pmMax} · CA ${calcCA(char) || 10} · ${calcOr(char) || 0} or`;
      return `<button type="button" class="db-roster-member${vitals.pvPct < 30 ? ' low' : ''}${ko ? ' ko' : ''}" data-action="_dashQuickChar" data-id="${_esc(char.id)}" title="${_esc(title)}">${avatar(char, 'md', liveUids().has(char.uid))}<span class="db-roster-member-name"><b>${_esc(char.nom || '?')}</b><small>${liveUids().has(char.uid) ? '<em>En ligne</em> · ' : ''}${_esc(owner)} · niv. ${char.niveau || 1}</small></span><span class="db-roster-vitals"><b>${ko ? 'K.O.' : `${vitals.pv}<span>/${vitals.pvMax}</span>`}</b><small>PM ${vitals.pm}/${vitals.pmMax}</small></span><span class="db-roster-hp"><u style="width:${vitals.pvPct}%;--c:${hpColor(vitals.pvPct)}"></u></span></button>`;
    };
    const rosterTable = (list, groupList) => {
      const getters = {
        nom: char => char.nom || '', owner: char => char.ownerPseudo || char.joueur || char.playerName || '', level: char => Number(char.niveau) || 1,
        pv: char => charVitals(char).pvPct, pm: char => charVitals(char).pmPct, ca: char => calcCA(char) || 10, gold: char => calcOr(char) || 0,
        group: char => groupForChar(char, groupList)?.title || '~',
      };
      const rows = [...list].sort((a, b) => { const av = getters[rosterSort.key](a); const bv = getters[rosterSort.key](b); const value = (typeof av === 'number' ? av - bv : String(av).localeCompare(String(bv), 'fr')) * rosterSort.dir; return value || String(a.nom || '').localeCompare(String(b.nom || ''), 'fr'); });
      const heads = [['nom', 'Personnage', ''], ['owner', 'Joueur', 'hide-760'], ['level', 'Niv.', 'num'], ['pv', 'PV', ''], ['pm', 'PM', 'hide-560'], ['ca', 'CA', 'num hide-560'], ['gold', 'Or', 'num hide-760'], ['group', 'Groupe', 'hide-560']];
      return `<div class="db-roster-table-wrap db-card"><table class="db-roster-table"><thead><tr>${heads.map(([key, label, cls]) => `<th class="${cls}${rosterSort.key === key ? ' active' : ''}" data-action="_dashRosterSort" data-sort="${key}" aria-sort="${rosterSort.key === key ? (rosterSort.dir > 0 ? 'ascending' : 'descending') : 'none'}">${label}${rosterSort.key === key ? (rosterSort.dir > 0 ? ' ↑' : ' ↓') : ''}</th>`).join('')}</tr></thead><tbody>${rows.map(char => { const v = charVitals(char); const group = groupForChar(char, groupList); const owner = char.ownerPseudo || char.joueur || char.playerName || 'Joueur'; return `<tr class="${v.pvPct < 30 ? 'low' : ''}" data-action="_dashQuickChar" data-id="${_esc(char.id)}"><td><span class="db-table-who">${avatar(char, 'md')}<span><b>${_esc(char.nom || '?')}</b><small>${_esc([char.classe, char.race].filter(Boolean).join(' · '))}</small></span></span></td><td class="hide-760">${liveUids().has(char.uid) ? '<i class="db-online-dot"></i>' : ''}${_esc(owner)}</td><td class="num">${char.niveau || 1}</td><td><span class="db-table-pv"><i><u style="width:${v.pvPct}%;--c:${hpColor(v.pvPct)}"></u></i><b>${v.pv <= 0 ? 'K.O.' : `${v.pv}/${v.pvMax}`}</b></span></td><td class="hide-560 mono">${v.pm}/${v.pmMax}</td><td class="num hide-560">${calcCA(char) || 10}</td><td class="num hide-760">${calcOr(char) || 0}</td><td class="hide-560">${group ? `<span class="db-group-label" style="--gc:${groupColor(group.id)}"><i></i>${_esc(group.title)}</span>` : '<span class="db-dim">Sans groupe</span>'}</td></tr>`; }).join('')}</tbody></table></div>`;
    };
    const rosterBody = groupList => {
      const filtering = rosterFilter !== 'all' || rosterQuery.trim();
      const list = allChars.filter(char => rosterMatches(char, groupList));
      if (!list.length) return `<div class="db-roster-empty">Aucun personnage ne correspond.<button type="button" class="db-btn" data-action="_dashRosterClear">Tout afficher</button></div>`;
      if (rosterView === 'table') return rosterTable(list, groupList);
      const sessionList = sessions();
      const dateOf = group => sessionList.find(item => item.questId === group.id)?.date || '9999-99-99';
      const columns = [...groupList].sort((a, b) => dateOf(a).localeCompare(dateOf(b)) || String(a.title).localeCompare(String(b.title), 'fr')).map(group => ({ group, members: list.filter(char => groupForChar(char, groupList)?.id === group.id).sort((a, b) => String(a.nom).localeCompare(String(b.nom), 'fr')) })).filter(column => !filtering || column.members.length);
      const free = list.filter(char => !groupForChar(char, groupList));
      if (free.length) columns.push({ group: null, members: free });
      return `<div class="db-roster-grid">${columns.map(({ group, members }) => {
        const session = group ? sessionList.find(item => item.questId === group.id) : null;
        const sessionDate = session ? dateInfo(session.date) : null;
        const dateLabel = sessionDate?.days === 0 ? `Aujourd’hui · ${slotMeta(session.slot).label.toLowerCase()}` : sessionDate?.short;
        const live = members.filter(char => liveUids().has(char.uid)).length;
        const total = group ? (group.participants || []).length : members.length;
        const compactFree = !group && members.length > 6;
        const shownMembers = compactFree && !rosterFreeExpanded ? members.slice(0, 6) : members;
        const remaining = Math.max(0, members.length - shownMembers.length);
        const more = compactFree
          ? `<button type="button" class="db-roster-more" data-action="_dashRosterFreeToggle" aria-expanded="${rosterFreeExpanded}">${rosterFreeExpanded ? 'Réduire la liste' : `Afficher les ${remaining} autres`}${icon(rosterFreeExpanded ? 'arrow-right' : 'plus', 12)}</button>`
          : '';
        return `<article class="db-roster-column${group ? '' : ' free'}" style="--gc:${group ? groupColor(group.id) : 'var(--text-dim)'}"><header><div class="db-roster-title"><b>${_esc(group?.title || 'Sans groupe')}</b><span>${total}</span>${group ? `<button type="button" data-navigate="story" title="Gérer dans la Trame" aria-label="Gérer ${_esc(group.title)} dans la Trame">${icon('external')}</button>` : ''}</div><p>${_esc(group ? [group.act, group.missionTitle].filter(Boolean).join(' · ') : 'Pas encore dans un groupe de la Trame')}</p>${group ? `<div class="db-roster-meta"><span class="${session ? '' : 'none'}">${icon('calendar')}${session ? _esc(dateLabel) : 'Sans date'}</span>${live ? `<em><i></i>${live} en ligne</em>` : ''}</div>` : ''}</header><div>${shownMembers.length ? shownMembers.map(rosterMember).join('') : '<div class="db-roster-column-empty">Aucun membre · ouvert aux joueurs</div>'}${more}</div></article>`;
      }).join('')}</div>`;
    };
    const gmRosterSection = groupList => {
      const counts = { all: allChars.length, online: allChars.filter(char => liveUids().has(char.uid)).length, low: allChars.filter(char => charVitals(char).pvPct < 30).length, free: allChars.filter(char => !groupForChar(char, groupList)).length };
      const filters = [['all', 'Tous', ''], ['online', 'En ligne', 'var(--emerald)'], ['low', 'PV bas', 'var(--crimson)'], ['free', 'Sans groupe', '']];
      return `<section class="db-sec rise" style="--i:2"><div class="db-sh"><h2>La compagnie</h2><span class="n">${allChars.length}</span><span class="rule"></span><button type="button" class="db-link" data-navigate="characters">Toutes les fiches ${icon('arrow-right')}</button></div><div class="db-roster-tools"><div class="db-roster-filters" role="group" aria-label="Filtrer la compagnie">${filters.map(([key, label, color]) => `<button type="button" class="${rosterFilter === key ? 'on' : ''}" data-action="_dashRosterFilter" data-filter="${key}" aria-pressed="${rosterFilter === key}">${color ? `<i style="--c:${color}"></i>` : ''}${label}<em>${counts[key]}</em></button>`).join('')}</div><label class="db-roster-search">${icon('search', 14)}<input id="db-roster-query" type="search" placeholder="Personnage, joueur, classe…" value="${_esc(rosterQuery)}" autocomplete="off" data-input="_dashRosterSearch" aria-label="Chercher dans la compagnie"></label><span class="sp"></span><div class="db-roster-view" role="group" aria-label="Affichage"><button type="button" class="${rosterView === 'groups' ? 'on' : ''}" data-action="_dashRosterView" data-view="groups" aria-pressed="${rosterView === 'groups'}">${icon('columns', 14)}Groupes</button><button type="button" class="${rosterView === 'table' ? 'on' : ''}" data-action="_dashRosterView" data-view="table" aria-pressed="${rosterView === 'table'}">${icon('rows', 14)}Tableau</button></div></div><div id="db-roster-body">${rosterBody(groupList)}</div></section>`;
    };

    const wallSection = () => {
      const seenAt = wallSeenAt();
      const { unread, shown } = dashboardWallView({ docs: wallDocs, seenAt, uid: STATE.user?.uid });
      const card = post => {
        const char = allChars.find(item => item.id === post.charId) || { nom: post.charName || post.author || 'Personnage', photo: post.charImage || '' };
        const type = BASTION_WALL_TYPES[post.type] || BASTION_WALL_TYPES.message;
        const reactions = Object.values(bastionWallReactionCounts(post)).reduce((sum, value) => sum + value, 0);
        const replies = Number(post.commentCount) || (post.comments || []).length;
        const isUnread = post.ts > seenAt && post.uid !== STATE.user?.uid;
        // Vente du Marché : l'objet et son prix, même sans message.
        const sale = post.type === 'offre' && Array.isArray(post.listing?.items) && post.listing.items.length
          ? { name: post.listing.name || 'Objet', price: Number(post.listing.bid?.amount || post.listing.price || 0) } : null;
        return `<button type="button" class="db-w${isUnread ? ' unread' : ''}" data-navigate="bastion" data-nav-sub="post:${_esc(post.id)}">${avatar(char, 'md')}<span class="db-w-b"><span class="db-w-h"><b>${_esc(post.charName || post.author || char.nom || 'Personnage')}</b><span class="db-ty" style="--t:${_esc(type.color)}">${_esc(type.label)}</span>${post.pinned ? '<span class="db-pin">Épinglé</span>' : ''}<span>· ${timeAgo(post.ts)}</span></span>${sale ? `<span class="db-wall-listing">${icon('coin')}<b>${_esc(sale.name)}</b><em>${sale.price.toLocaleString('fr-FR')} or</em></span>` : ''}<p>${_esc(post.text || (sale ? '' : 'Nouvelle publication'))}</p><span class="db-w-s"><span>${icon('heart', 12)}${reactions}</span><span>${icon('message', 12)}${replies}</span></span></span></button>`;
      };
      return `<section class="db-sec db-wall"><div class="db-sh"><h2>Mur du Bastion</h2>${unread ? `<span class="new">${unread} nouveau${unread > 1 ? 'x' : ''}</span>` : ''}<span class="sp"></span><button type="button" class="db-link" data-navigate="bastion">Ouvrir ${icon('arrow-right')}</button></div><div class="db-card">${shown.length ? shown.map(card).join('') : '<div class="db-empty"><b>Le mur est prêt</b>Publiez la première nouvelle du Bastion.</div>'}<div class="db-wf"><button type="button" class="db-btn" data-navigate="bastion">${icon('edit')} Publier</button>${unread ? '<button type="button" class="db-btn ghost" data-action="_dashMarkWallRead">Tout marquer lu</button>' : ''}</div></div></section>`;
    };

    const bastionSection = () => {
      if (!bastionId) return '';
      const projects = bastionRoomProjects(bastion || {}, bastionInvestments);
      const catalog = Array.isArray(bastion?.roomCatalog) ? bastion.roomCatalog : [];
      const buildings = catalog.filter(room => Number(bastion?.salles?.[room.slug]?.weeksLeftToBuild) > 0);
      const contributorRows = slug => {
        return roomInvestmentContributors(bastion || {}, bastionInvestments, slug)
          .map(row => ({ ...row, name: row.charName }));
      };
      const projectRow = project => {
        const rows = contributorRows(project.slug);
        const segments = rows.map(row => {
          const char = allChars.find(item => item.id === row.charId) || { nom: row.name };
          const color = /^#[0-9a-f]{6}$/i.test(char.auraColor || '') ? char.auraColor : characterColor(char);
          return `<i style="--segment:${color};width:${project.cost ? Math.min(100, row.amount / project.cost * 100) : 0}%"></i>`;
        }).join('');
        const funded = Math.max(0, Number(project.cost || 0) - Number(project.remaining || 0));
        return `<div class="db-bs-project" style="--room:${_esc(project.def.color || '#7eb0ff')}"><span class="db-bs-icon">${_esc(project.def.emoji || '🏠')}</span><span><span class="db-bs-head"><b>${_esc(project.name)} ${project.def.unlimited ? project.target : ['','I','II','III'][project.target] || project.target}</b><small>${funded.toLocaleString('fr-FR')} / ${Number(project.cost || 0).toLocaleString('fr-FR')} or</small></span><span class="db-bs-bar">${segments}</span><span class="db-bs-meta"><span>Il manque <b>${Number(project.remaining || 0).toLocaleString('fr-FR')} or</b></span>${rows.length ? `<span class="db-stack">${rows.slice(0, 5).map(row => avatar(allChars.find(item => item.id === row.charId) || { nom: row.name }, 'sm')).join('')}</span>` : ''}</span></span></div>`;
      };
      const closest = projects[0];
      const note = closest?.next?.bonus ? String(closest.next.bonus) : '';
      return `<section class="db-sec db-bastion"><div class="db-sh"><h2>${_esc(bastion?.nom || 'Bastion')}</h2><span class="rule"></span><button type="button" class="db-link" data-navigate="bastion" data-nav-sub="salles">Salles ${icon('arrow-right')}</button></div><div class="db-card db-bs-card">${projects.length ? projects.slice(0, 2).map(projectRow).join('') : '<div class="db-empty"><b>Aucun chantier ouvert</b>Une cotisation depuis les salles fera apparaître l’objectif commun ici.</div>'}${closest ? `<div class="db-bs-footer"><span>${_esc(note.length > 76 ? `${note.slice(0, 74)}…` : note)}</span>${closest.remaining > 0 ? `<button type="button" class="db-btn pri" data-navigate="bastion" data-nav-sub="room:${_esc(closest.slug)}">Cotiser ${Math.min(50, closest.remaining)} or</button>` : `<button type="button" class="db-btn pri" data-navigate="bastion" data-nav-sub="room:${_esc(closest.slug)}">Financé</button>`}</div>` : ''}${buildings.length ? `<div class="db-bs-building">${buildings.map(room => `<b>${_esc(room.emoji || '🏗')} ${_esc(room.nom)}</b> ouvre dans ${Number(bastion.salles[room.slug].weeksLeftToBuild)} période${Number(bastion.salles[room.slug].weeksLeftToBuild) > 1 ? 's' : ''}`).join(' · ')}</div>` : ''}</div></section>`;
    };

    function paint() {
      paintQueued = false;
      _ctrlMemo = null; _liveMemo = null; _groupsMemo = null; _sessionsMemo = null; // données fraîches pour ce paint
      const root = document.getElementById('dash-root');
      if (!root || STATE.currentPage !== 'dashboard') return;
      const activeSearch = document.activeElement?.id === 'db-roster-query';
      const searchCaret = activeSearch ? document.activeElement.selectionStart : null;
      STATE.characters = allChars;
      setDashboardPartyChars(allChars);
      const groupList = groups();
      const sessionList = sessions();
      const hasJoinedGroup = groupList.some(groupJoined);
      const sessionBanner = sessionSection(sessionList, groupList);
      const pseudo = STATE.profile?.pseudo || STATE.profile?.displayName || STATE.user?.displayName || String(STATE.user?.email || '').split('@')[0] || 'aventurier';
      const adventure = STATE.adventure?.nom || 'Aventure';
      const initials = adventure.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase() || 'A';
      const live = liveUids();
      const onlineChars = [...live].map(uid => allChars.find(char => char.uid === uid)).filter(Boolean);
      const wall = isFeatureEnabled('bastion') ? wallSection() : '';
      const bastionCard = isFeatureEnabled('bastion') ? bastionSection() : '';
      const hour = new Date().getHours();
      const greeting = hour >= 5 && hour < 18 ? 'Bonjour' : 'Bonsoir';
      const top = `<div class="db-top rise" style="--i:0"><button type="button" class="db-adv" data-action="openAdventureSwitcher"><span class="sig">${_esc(initials)}</span><span><b>${_esc(adventure)}</b><small>${icon('refresh-cw')}Changer</small></span></button><span class="db-me">${STATE.isAdmin ? `<span class="db-online-stack">${onlineChars.slice(0, 5).map(char => avatar(char, 'sm', true)).join('')}</span><span class="db-online"><i></i>${live.size} en ligne</span>` : ''}<span>${greeting}, <b>${_esc(pseudo)}</b></span>${STATE.isAdmin ? '<span class="db-role">Maître de jeu</span>' : ''}</span></div>`;
      let body = '';
      if (STATE.isAdmin) {
        body = `${top}${sessionBanner}${gmRosterSection(groupList)}${wall || bastionCard ? `<div class="db-grid two">${wall}${bastionCard}</div>` : ''}`;
      } else {
        const characterSection = playerCharactersSection(groupList);
        const groupSection = groupsSection(groupList);
        const main = hasJoinedGroup ? [characterSection, groupSection] : [groupSection, characterSection];
        body = `${top}${sessionBanner}<div class="db-grid${wall || bastionCard ? '' : ' solo'}"><div class="db-col">${main.join('')}</div>${wall || bastionCard ? `<div class="db-col">${wall}${bastionCard}</div>` : ''}</div>`;
      }
      root.innerHTML = body;
      if (!dashboardMounted) {
        dashboardMounted = true;
        root.classList.add('anim');
        clearTimeout(dashboardAnimTimer);
        dashboardAnimTimer = setTimeout(() => root.classList.remove('anim'), 1800);
      }
      if (activeSearch) {
        const search = root.querySelector('#db-roster-query');
        search?.focus({ preventScroll: true });
        if (search && searchCaret !== null) search.setSelectionRange(searchCaret, searchCaret);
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
        rosterFilter = ['all', 'online', 'low', 'free'].includes(value) ? value : 'all';
        rosterFreeExpanded = false;
        schedulePaint();
      },
      setRosterView(value) {
        rosterView = value === 'table' ? 'table' : 'groups';
        try { localStorage.setItem('dash-roster-view', rosterView); } catch { /* stockage privé */ }
        schedulePaint();
      },
      searchRoster(input) {
        rosterQuery = input?.value || '';
        const body = document.getElementById('db-roster-body');
        if (body) body.innerHTML = rosterBody(groups());
      },
      sortRoster(key) {
        const allowed = ['nom', 'owner', 'level', 'pv', 'pm', 'ca', 'gold', 'group'];
        if (!allowed.includes(key)) return;
        rosterSort = rosterSort.key === key
          ? { key, dir: -rosterSort.dir }
          : { key, dir: ['level', 'ca', 'gold'].includes(key) ? -1 : 1 };
        const body = document.getElementById('db-roster-body');
        if (body) body.innerHTML = rosterBody(groups());
      },
      clearRoster() {
        rosterFilter = 'all';
        rosterQuery = '';
        rosterFreeExpanded = false;
        schedulePaint();
      },
      toggleFreeRoster() {
        rosterFreeExpanded = !rosterFreeExpanded;
        const body = document.getElementById('db-roster-body');
        if (body) body.innerHTML = rosterBody(groups());
      },
      async toggleQuest(groupId) {
        const groupList = groups();
        const group = groupList.find(item => item.id === groupId);
        if (!group) { showNotif('Groupe introuvable.', 'error'); return; }
        if (groupJoined(group)) {
          const next = (group.participants || []).filter(participant => !aliasSet.has(participant?.uid));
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
        const next = [
          ...(group.participants || []).filter(participant => !aliasSet.has(participant?.uid)),
          questParticipantFromChar(char, STATE.user?.uid || char.uid),
        ];
        pickGroupId = '';
        await persistParticipants(group, next, false);
      },
      async markWallRead() {
        const seenAt = Date.now();
        wallRead = { ...(wallRead || {}), seenAt, updatedAt: seenAt };
        try { localStorage.setItem(bastionWallSeenKey(STATE.adventure?.id, STATE.user?.uid), String(seenAt)); } catch { /* stockage privé */ }
        _dashWallFeed?.setSeenAt(seenAt);
        schedulePaint();
        if (STATE.user?.uid) await saveDoc('bastionWallReads', STATE.user.uid, { seenAt, updatedAt: seenAt }, { silent: true }).catch(() => {});
      },
    };
    const uiRef = _dashUi;

    const dashboardKeydown = event => {
      if (STATE.currentPage !== 'dashboard' || !STATE.isAdmin) return;
      const search = document.getElementById('db-roster-query');
      if (event.key === '/' && !isTypingTarget(document.activeElement)) {
        event.preventDefault();
        search?.focus();
      } else if (event.key === 'Escape' && document.activeElement === search && rosterQuery) {
        rosterQuery = '';
        search.value = '';
        const body = document.getElementById('db-roster-body');
        if (body) body.innerHTML = rosterBody(groups());
      }
    };
    document.addEventListener('keydown', dashboardKeydown);
    document.addEventListener('app:page-changed', () => {
      document.removeEventListener('keydown', dashboardKeydown);
      clearTimeout(dashboardAnimTimer);
    }, { once: true });

    paint();
    watch('dash-characters', 'characters', data => { allChars = sortCharactersForDisplay(data || []); schedulePaint(); });
    if (STATE.isAdmin) {
      watch('dash-story', 'story', data => { story = data || []; schedulePaint(); });
      watch('dash-quests', 'quests', data => { quests = data || []; schedulePaint(); });
      watchDoc('dash-agenda', 'agenda_session', 'next', data => { agenda = data; schedulePaint(); });
      watch('dash-presence', 'presence', data => { presence = data || []; schedulePaint(); });
    } else {
      watchDoc('dash-summary', 'settings', 'dashboardSummary', data => { summary = isUsableSummary(data) ? data : null; schedulePaint(); }, { silent: true });
    }
    if (isFeatureEnabled('bastion')) {
      _dashWallFeed?.stop();
      const syncBastionCard = () => {
        ({ bastion, bastionId, investments: bastionInvestments } = bastionSignalSnapshot());
        schedulePaint();
      };
      document.addEventListener('app:bastion-signal-changed', syncBastionCard);
      const wallFeed = createDashboardWallFeed(
        { subscribeRecent: subscribeRecentCollection, subscribeWhere: subscribeRecentWhere },
        docs => { wallDocs = docs || []; schedulePaint(); },
      );
      _dashWallFeed = wallFeed;
      wallFeed.start(wallSeenAt());
      if (STATE.user?.uid) watchDoc('dash-bastion-wall-read', 'bastionWallReads', STATE.user.uid, data => {
        wallRead = data;
        wallFeed.setSeenAt(wallSeenAt());
        schedulePaint();
      }, { silent: true });
      document.addEventListener('app:page-changed', () => {
        wallFeed.stop();
        document.removeEventListener('app:bastion-signal-changed', syncBastionCard);
        if (_dashWallFeed === wallFeed) _dashWallFeed = null;
        if (_dashUi === uiRef) _dashUi = null;
      }, { once: true });
    } else {
      document.addEventListener('app:page-changed', () => {
        if (_dashUi === uiRef) _dashUi = null;
      }, { once: true });
    }
  },

  // ─── CHARACTERS ─────────────────────────────────────────────────────────────
  async characters() {
    const uid      = STATE.user.uid;
    const allChars = sortCharactersForDisplay(await loadChars());
    STATE.characters = allChars;
    const chars = getControlledCharacters(allChars, uid);
    const content = document.getElementById('main-content');
    // V3 : le bandeau collant de la fiche (characters.js → .cs-top) porte le
    // titre, le sélecteur de personnage et le filtre par compte. Ici, quand des
    // persos existent, on ne pose que le conteneur ; l'en-tête plein n'apparaît
    // que sur l'état vide.
    let html = '';
    if (chars.length === 0) {
      html = `${pageHeaderHtml(STATE.isAdmin ? '📜 Tous les Personnages' : '📜 Mes Personnages', 'Gérez vos fiches de personnage')}`
        + emptyStateHtml('📜', 'Aucun personnage. Crée ton premier héros !')
        + `<div style="margin-bottom:1.5rem"><button type="button" class="char-pill-new" data-action="createNewChar">+ Nouveau personnage</button></div>`;
    } else {
      html = `<div id="char-sheet-area"></div>`;
    }
    content.innerHTML = html;
    if (chars.length > 0) {
      const target = consumeTargetCharacter();
      // Deep-link : #characters/<idPerso>/<onglet> (onglet ouvert au clic molette,
      // lien partagé). Formes tolérées : ".../<onglet>" seul, ou id seul.
      const [routeA, routeB] = getRouteSub('characters').split('/');
      const routeId  = routeB ? routeA : '';
      const routeTab = routeB || routeA || '';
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
      if (STATE.currentPage !== "characters") return;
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
        if (fallback) {
          STATE.activeChar = fallback;
          renderCharSheet(fallback);
        } else {
          void PAGES.characters();
        }
        return;
      }
      STATE.activeChar = nextActive;
      // La fiche ouverte doit relire le même objet que le reste de l'app : chaque
      // snapshot fournit de nouveaux objets, et une édition (relations, notes…)
      // écrite sur la copie fraîche restait invisible jusqu'au rechargement.
      if (charSession.getCurrentChar()?.id === nextActive.id) {
        charSession.set(nextActive, charSession.getCanEditChar(), charSession.getCurrentCharTab());
      }
      const inventoryChanged = JSON.stringify(previousActive?.inventaire || []) !== JSON.stringify(nextActive.inventaire || []);
      if (inventoryChanged && charSession.getCurrentCharTab() === "inv") {
        renderCharSheet(nextActive, "inv");
      }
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
    const dated = items.map(item => Date.parse(item.date || '')).filter(Number.isFinite).sort((a, b) => a - b);
    const monthSpan = dated.length ? Math.max(1, (new Date(dated.at(-1)).getFullYear() - new Date(dated[0]).getFullYear()) * 12 + new Date(dated.at(-1)).getMonth() - new Date(dated[0]).getMonth() + 1) : 0;

    content.innerHTML = `<div class="hall-root">
    <section class="hall-command" aria-label="Navigation des hauts-faits">
      <div class="hall-command-in">
        <div class="hall-command-head">
          <div class="hall-command-title">
            <h1>Hauts-Faits</h1>
            <small data-gallery-text="Galerie de campagne · ${total} ${total > 1 ? 'souvenirs' : 'souvenir'}${monthSpan ? ` · ${monthSpan} mois d'aventure` : ''}">Galerie de campagne · ${total} ${total > 1 ? 'souvenirs' : 'souvenir'}${monthSpan ? ` · ${monthSpan} mois d'aventure` : ''}</small>
          </div>
          <span class="hall-command-spacer"></span>
          ${STATE.isAdmin ? `<div class="hall-command-tools">
            <button type="button" class="hall-tool-btn" data-action="_achToggleBulkMode" title="Classer plusieurs hauts-faits" aria-label="Sélectionner plusieurs hauts-faits" aria-pressed="false">
              <span aria-hidden="true">☑</span>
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
          <span class="hall-filter-icon">🏆</span>
          <span class="hall-filter-copy">
            <strong>Tous</strong>
            <small class="hall-filter-num">${total}</small>
          </span>
        </button>
        ${CATS.map(c => {
          const count = byCat[c.id] || 0;
          return `
        <button type="button" class="hall-filter-card${activeFilter === c.id ? ' active' : ''}" style="--c:${c.color}" data-filter="${c.id}" data-action="_achSetFilter" data-val="${c.id}" aria-pressed="${activeFilter === c.id}">
          <span class="hall-filter-icon">${c.emoji}</span>
          <span class="hall-filter-copy">
            <strong>${_esc(c.label)}</strong>
            <small class="hall-filter-num">${count}</small>
          </span>
        </button>`;
        }).join('')}
          </div>
          <div id="ach-controls-extra" class="ach-controls-extra" aria-label="Filtres avancés"></div>
          <span class="hall-command-controls-spacer" aria-hidden="true"></span>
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
        <div class="hall-command-foot">
          <div class="view-toggle" role="tablist" aria-label="Mode d'affichage des hauts-faits">
            <button type="button" class="view-tab${activeView === 'galerie' ? ' active' : ''}" data-action="_achSetView" data-val="galerie" data-nav-page="achievements" data-nav-sub="galerie" role="tab" aria-selected="${activeView === 'galerie'}">▦ Galerie</button>
            <button type="button" class="view-tab${activeView === 'timeline' ? ' active' : ''}" data-action="_achSetView" data-val="timeline" data-nav-page="achievements" data-nav-sub="timeline" role="tab" aria-selected="${activeView === 'timeline'}">⋮ Chronologie</button>
            <button type="button" class="view-tab${activeView === 'missions' ? ' active' : ''}" data-action="_achSetView" data-val="missions" data-nav-page="achievements" data-nav-sub="missions" role="tab" aria-selected="${activeView === 'missions'}">◎ Missions</button>
          </div>
          <div class="ach-view-options ach-gallery-options" aria-label="Options de la fresque">
            <div class="ach-option-group" role="group" aria-label="Chapitres">
              <span>Chapitres</span>
              <button type="button" class="${activeGroup === 'mission' ? 'active' : ''}" data-action="_achSetGroup" data-ach-group="mission">Missions</button>
              <button type="button" class="${activeGroup === 'month' ? 'active' : ''}" data-action="_achSetGroup" data-ach-group="month">Mois</button>
              <button type="button" class="${activeGroup === 'none' ? 'active' : ''}" data-action="_achSetGroup" data-ach-group="none">Aucun</button>
            </div>
            <div class="ach-option-group ach-density" role="group" aria-label="Taille des vignettes">
              <span>Taille</span>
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
        ${STATE.isAdmin ? '<button type="button" class="ach-mini-new" data-action="openAchievementModal"><span>+</span> Nouveau</button>' : ''}
        <button type="button" class="ach-mini-top" data-action="_achScrollTop" title="Revenir en haut" aria-label="Revenir en haut">↑</button>
      </div>
      <div class="ach-chronicle-compact"></div>
    </div>
    <div class="hall-content">
      <div id="ach-content">${appSplashHtml('')}</div>
    </div>
    <div id="ach-chronicle-drop" hidden></div>
    ${STATE.isAdmin ? '<button type="button" class="ach-mobile-fab" data-action="openAchievementModal" aria-label="Créer un haut-fait"><span>+</span></button>' : ''}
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

async function _dashQuickChar(id) {
  if (!id) return;
  const { quickViewChar } = await import('./characters/quick-view.js');
  quickViewChar(id, { list: _dashUi?.characterIds?.() || [] });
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
  // Dashboard
  _goToChar:             (btn) => goToChar(btn.dataset.id, btn.dataset.tab),
  _dashQuickChar:        (btn) => _dashQuickChar(btn.dataset.id),
  _dashToggleQuest:      (btn) => _dashToggleQuest(btn),
  _dashPickQuestChar:    (btn) => _dashPickQuestChar(btn),
  _dashMarkWallRead:     ()    => _dashUi?.markWallRead?.(),
  _dashRosterFilter:     (btn) => _dashUi?.setRosterFilter?.(btn.dataset.filter),
  _dashRosterView:       (btn) => _dashUi?.setRosterView?.(btn.dataset.view),
  _dashRosterSearch:     (input) => _dashUi?.searchRoster?.(input),
  _dashRosterSort:       (btn) => _dashUi?.sortRoster?.(btn.dataset.sort),
  _dashRosterClear:      () => _dashUi?.clearRoster?.(),
  _dashRosterFreeToggle: () => _dashUi?.toggleFreeRoster?.(),
  openAdventureSwitcher: ()    => openAdventureSwitcher(),


});


export default PAGES;
