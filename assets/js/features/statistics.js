// ══════════════════════════════════════════════════════════════════════════════
// STATISTIQUES — page lazy (chargée à la 1re visite via FEATURE_MAP).
// Extraite de pages.js : ~270 Ko qui ne pèsent plus sur chaque démarrage.
// ══════════════════════════════════════════════════════════════════════════════
import { STATE } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { loadChars, loadCollection, loadCollectionAfter, getCachedCollection, getDocData, getDocDataSilent, replaceDoc, saveDoc, deleteFieldValue, claimDocumentLease, clearDocumentLease, mutateInCol } from '../data/firestore.js';
import { changeRecovery, projectRecoveries, recoveryDetails } from '../shared/stats-recovery.js';
import { openSessionRecovery } from './stats-session-recovery.js';
import { statsSessionGroups, reviseSessionGroups, aggregateSessionBuckets } from '../shared/stats-session-groups.js';
import { openSessionMerge } from './stats-session-merge.js';
import { _esc, _norm, loadingHtml, plural } from '../shared/html.js';
import { localDayKey } from '../shared/format.js';
import { loadStats, peekStats, resetStats, deleteCharStats, deleteCharDateStats, deleteDateStats, deleteMissionStats, correctDateCombatStats, setSessionMission } from '../shared/stats.js';
import { statsPeriod, rollFamilies, sumRollSamples, aggregateSkillAverages, aggregateVttRollDetails, combatAverages, mergeTrackedCombatStats, mergeTrackedSkillStats, mergeVttRollDetails, normalizeSkillStats, topStatTies, statsLogKey, vttLogTimeMs } from '../shared/stats-analysis.js';
import { calibrateReferences, mvpCandidates, scoreMvpView } from '../shared/stats-mvp.js';
import { changeMvpDetail, filterMvpBoard, mvpPanel, mvpSelection, revealMission, toggleMvpTool } from './stats-mvp-panel.js';
import { reconcileHitRecords, statsBalance, statsInsights, statsRecords, statsSessionTotal, statsSpotlight, suggestStatsSessionLink, withIds } from '../shared/stats-insights.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { copyText } from '../shared/clipboard.js';
import { confirmModal, openModal, promptModal, closeModalDirect } from '../shared/modal.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';
import { characterAvatarHtml } from '../shared/portraits.js';
import { canControlCharacter, getControlledCharacters } from '../shared/character-state.js';
import { dedupeQuestParticipants } from '../shared/participants.js';
import { createEmoteLookup, normalizeEmoteCatalog, sanitizeEmoteName } from '../shared/emote-admin.js';
import PAGES, { takeRequestedStatsScope } from './pages.js';
import { randomId } from '../shared/ids.js';
import { rollAudit, playerDossier, statsRanking, combatView, combatViews, rollView, rollLabels, metricValue, metricStrip, topContributors, campaignHeading, sessionSheet } from './stats-fieldbook.js';
import { bindCampaignPlot, campaignPlot, combatPlot, comparisonPair, sharedSessions, pairedPlayers, rollMix, printMatrix, rollTimeline, journalMonths, updateJournalMonths } from './stats-charts.js';
import { reportCsv, reportText, reportPng, downloadReport } from './stats-report.js';

// ── Statistiques : état léger pour la vue « par séance » (évite une relecture) ──
let _statsData = null;                 // dernier doc stats chargé (pour la modale par date)
let _statsVttLogs = [];                // journal complet : détails absents des anciens compteurs
let _statsLegacyRollups = null;        // détails historiques persistés par scope (plus de scan complet répété)
let _statsHistoryAvailable = false;    // Première analyse exhaustive, à la demande du MJ
let _statsVttDetailCache = new Map();  // scope de dates → agrégat du journal
let _statsRowsCache = new Map();       // scope de dates → lignes calculées (réutilisées entre onglets)
let _statsEmoteUrl = new Map();        // name → url (affichage de l'émote réelle)
let _statsScope = null;                // null = toute la campagne ; sinon clé date YYYY-MM-DD
let _statsCurrentReport = null;
let _statsSharedReport = null; // Instantané au clic : l’aperçu et les trois formats restent en phase.
let _statsPlayerSel = null;            // Set d'ids ciblés (null = tous les joueurs)
let _statsGroupSel = null;             // Sélection des séances par identifiants de groupe
let _statsReturn = null;               // Origine d’un récapitulatif : onglet, filtres, séances et défilement.
let _statsViewKeys = [];
const _statsReturnLabels = {summary:'au bilan', sessions:'aux séances', characters:'aux personnages', combat:'au combat', dice:'aux jets'};
let _statsHiddenAwards = new Set();    // distinctions masquées localement par l'utilisateur
let _statsMvpOverrides = {};           // { scopeKey: charId } — MVP désigné à la main par le MJ (settings/mvpOverrides)
let _statsScopeRows = [];              // participants de la vue courante (pour le sélecteur de MVP manuel)
let _statsHiddenChars = new Set();     // charIds masqués des stats par le MJ (settings/statsHidden)
let _statsRaw = {}, _statsRecoveries = [], _statsApplied = [];
let _statsMerges = [];
let _statsIndex = statsSessionGroups(null);

function _statsIndexSessions(data, merges = _statsMerges, recoveries = _statsRecoveries) {
  _statsRaw = data || {};
  _statsRecoveries = Array.isArray(recoveries) ? recoveries : [];
  ({ data:_statsData, applied:_statsApplied } = projectRecoveries(_statsRaw, _statsRecoveries));
  _statsMerges = Array.isArray(merges) ? merges : [];
  _statsIndex = statsSessionGroups(_statsData, _statsMerges);
  _statsRowsCache.clear();
  _statsVttDetailCache.clear();
}

function _statsNormalizeHiddenIds(doc) {
  const raw = doc && typeof doc === 'object' ? doc.ids : null;
  return new Set(Array.isArray(raw) ? raw.filter(id => typeof id === 'string' && id) : []);
}
const _STATS_DEAD_STATUSES = new Set(['dead', 'mort', 'morte', 'decede', 'decedee']);
const _statsIsDeadChar = (id) => _STATS_DEAD_STATUSES.has(_norm((STATE.characters?.find(x => x.id === id)?.lifeStatus) || ''));
// Retire les personnages masqués par le MJ. `includeHidden` sert aux rollups
// (qui doivent toujours agréger TOUT le monde, sinon un perso ré-affiché perdrait
// son historique compact).
const _statsFilterHidden = (rows, includeHidden) =>
  (includeHidden || !_statsHiddenChars.size) ? rows : rows.filter(r => !_statsHiddenChars.has(r.id));

// Clé d'override du MVP = le scope courant (séance/mission/acte) ou '__campaign__'.
const _statsMvpScopeKey = (scope = _statsScope) => scope || '__campaign__';
const _statsWholeScope = () => !_statsPlayerSel?.size && !_statsGroupSel?.size;
function _statsNormalizeMvpOverrides(doc) {
  const raw = doc && typeof doc === 'object' ? doc.overrides : null;
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string' && value) out[key] = value;
  }
  return out;
}

// Le choix du MJ n’altère ni les mesures ni le classement automatique.
async function _statsApplyMvp(btn) {
  const panel = btn.closest('.stm-editor');
  if (!panel || !STATE.isAdmin || !_statsWholeScope() || STATE.adventure?.id !== _statsAdventureId) return;
  const charId = panel.querySelector('select').value;
  if (charId && !_statsScopeRows.some(row => row.id === charId)) return;
  const key = _statsMvpScopeKey();
  const next = { ..._statsMvpOverrides };
  if (charId) next[key] = charId;
  else delete next[key];
  const revision = _statsLoadRevision;
  const controls = panel.closest('.stm').querySelectorAll('header .stm-control,.stm-editor button,.stm-editor select');
  controls.forEach(el => { el.disabled = true; });
  try {
    // saveDoc fusionne les sous-champs. Omettre la clé ne retire pas un choix
    // antérieur, et renvoyer le reste écraserait les choix d’un autre MJ.
    await saveDoc('settings', 'mvpOverrides', {
      overrides:{ [key]:charId || deleteFieldValue() }, updatedAt:Date.now(),
    });
    if (revision !== _statsLoadRevision || _statsAdventureId !== STATE.adventure?.id) return;
    _statsMvpOverrides = next;
    if (_statsMvpModel) _statsMvpModel.active = null;
    _statsRefreshEnrichedView(_statsScope);
  } catch (error) {
    notifySaveError(error);
  } finally {
    controls.forEach(el => { el.disabled = false; });
  }
}

// Personnages masqués des stats (morts, PNJ, abandons…). Filtre toutes les vues,
// sans supprimer de données. Réversible. Stocké dans settings/statsHidden (MJ).
async function _statsSaveHiddenChars(next) {
  const revision = _statsLoadRevision;
  const buttons = document.querySelectorAll('[data-action="_statsToggleHideChar"],[data-action="_statsHideAllDead"],[data-action="_statsShowAllChars"]');
  for (const button of buttons) button.disabled = true;
  try {
    await saveDoc('settings', 'statsHidden', { ids: [...next], updatedAt:Date.now() });
    if (revision !== _statsLoadRevision || _statsAdventureId !== STATE.adventure?.id) return;
    _statsHiddenChars = next;
    if (_statsManageIsOpen()) _statsOpenManageModal();
    _statsRefreshEnrichedView(_statsScope);
  } catch (error) {
    notifySaveError(error);
  } finally {
    for (const button of buttons) button.disabled = false;
  }
}
function _statsToggleHideChar(id) {
  if (!STATE.isAdmin || !id) return;
  const next = new Set(_statsHiddenChars);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return _statsSaveHiddenChars(next);
}
function _statsHideDead() {
  if (!STATE.isAdmin) return;
  const next = new Set(_statsHiddenChars);
  for (const id of Object.keys(_statsData?.chars || {})) if (_statsIsDeadChar(id)) next.add(id);
  return _statsSaveHiddenChars(next);
}
function _statsShowAllChars() {
  if (STATE.isAdmin) return _statsSaveHiddenChars(new Set());
}

let _statsEvoMetric = '';              // indicateur automatique jusqu’au premier choix
let _statsTab = 'summary';
const _STATS_TABS = ['summary', 'sessions', 'characters', 'combat', 'dice', 'data', 'activity'];
// Onglets réservés au MJ (Données : corrections · Activité : connexions et implication).
const _STATS_ADMIN_TABS = new Set(['data', 'activity']);
const _statsTabAllowed = (tab) => _STATS_TABS.includes(tab) && (!_STATS_ADMIN_TABS.has(tab) || STATE.isAdmin);
const _STATS_TAB_ALIASES = { overview: 'summary', ranking: 'characters', players: 'characters', rolls: 'dice', audit: 'data' };
let _statsPopOpen = false;             // popover « joueurs ciblés » ouvert (persisté entre rendus)
let _statsMissionPopOpen = false;      // popover « Mission » (avec images) ouvert
let _statsRankSort = { key: 'dmg', dir: -1 }; // tri du tableau de classement (dir : -1 desc, 1 asc)
let _statsRankMode = 'total';          // total | session
let _statsPairIds = [];
let _statsPairShared = false;
let _statsSessionsMode = 'chrono';     // chrono | mission
let _statsJournalQuery = '';
let _statsJournalPeriod = '';
let _statsSessionsPendingOnly = false; // filtre MJ des séances à relier
let _statsDrawerId = '';
let _statsDrawerTab = 'profile';       // profile | sessions | dice | compare
let _statsRollChart = '';
let _statsDiceKind = 'all';
let _statsCombatKind = 'attack';
let _statsCombatSort = { index:0, dir:-1 };
let _statsDrawerKeyboardBound = false;
let _statsRollSort = { table: 'skills', key: 'count', dir: -1 }; // tri des tableaux Jets & moyennes
let _statsPlotAlone = false;
let _statsEvolutionMode = 'total';     // total | participant (graphique du résumé)
let _statsCompareKind = 'players';     // 'players' | 'groups'
const _statsCompareSelection = { players: [], groups: [] };
let _statsMissionPickerSearch = '';
let _statsQuests    = [];              // groupes de mission (collection quests) pour libellés/portraits
let _statsStory     = [];              // missions de la Trame pour ordre/titres du sélecteur stats
const _statsDrawerState = new Map();     // key → état ouvert/fermé des onglets stats durant la session

let _statsPopCloserBound = false;      // listener global de fermeture du popover joueurs (une fois)
let _statsMvpModel = null;             // détail actif de la vue, sans nouvel accès aux données
let _statsNavSpyCleanup = null;        // nettoyage du suivi de section active
let _statsLoadRevision = 0;            // ignore les compléments async d'une ancienne ouverture
let _statsAdventureId = '';            // évite de réutiliser le journal d'une autre aventure


function _statsUnbindNavSpy() {
  if (!_statsNavSpyCleanup) return;
  _statsNavSpyCleanup();
  _statsNavSpyCleanup = null;
}

function _statsOpenFilter(root, action = '') {
  _statsPopOpen = action === '_statsPlayersPop';
  _statsMissionPopOpen = action === '_statsMissionPop';
  for (const pop of root.querySelectorAll('.stats-pop')) {
    const trigger = pop.querySelector('button[data-action]');
    if (!trigger) continue;
    const open = action === trigger.dataset.action;
    pop.classList.toggle('open', open);
    trigger.setAttribute('aria-expanded', String(open));
  }
}

function _statsFilterList(input) {
  const panel = input.closest('.stats-pop-menu');
  const term = _norm(input.value.trim());
  let matches = 0;
  panel.querySelectorAll('[data-filter-name]').forEach(btn => {
    btn.hidden = !!term && !_norm(btn.dataset.filterName).includes(term);
    if (!btn.hidden) matches++;
  });
  for (const heading of panel.querySelectorAll('.stats-msn-act')) {
    let next = heading.nextElementSibling;
    while (next?.hidden && next.hasAttribute('data-filter-name')) next = next.nextElementSibling;
    heading.hidden = !next?.hasAttribute('data-filter-name');
  }
  panel.querySelector('.stats-filter-empty').hidden = matches > 0;
}
function _statsBindPopCloser() {
  if (_statsPopCloserBound) return;
  _statsPopCloserBound = true;
  document.addEventListener('click', (e) => {
    const root = document.getElementById('stats-root');
    if (!root?.querySelector('.stats-pop.open')) return;
    if (!e.target.closest('.stats-pop')) _statsOpenFilter(root);
  }, true);
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const root = document.getElementById('stats-root');
    const trigger = root?.querySelector('.stats-pop.open > button, .stats-range-toggle[aria-expanded=true]');
    if (!trigger || document.querySelector('.modal-overlay.open')) return;
    const current = root.querySelector('.stats-pop.open > button');
    if (current) _statsOpenFilter(root);
    else trigger.setAttribute('aria-expanded', 'false');
    (current || trigger).focus({ preventScroll:true });
    e.preventDefault();
  }, true);
}

function _statsBindNavSpy(root) {
  _statsUnbindNavSpy();
  const nav = root?.querySelector('.stats-section-nav');
  if (!root || !nav) return;
  const buttons = [...nav.querySelectorAll('[data-target]')];
  const sections = buttons
    .map(btn => ({ btn, section: document.getElementById(btn.dataset.target || '') }))
    .filter(x => x.section && root.contains(x.section));
  if (!sections.length) return;

  const setActive = (id) => {
    buttons.forEach(btn => btn.classList.toggle('active', btn.dataset.target === id));
  };
  setActive(sections[0].section.id);

  if ('IntersectionObserver' in window) {
    const visible = new Map();
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => visible.set(entry.target.id, entry.isIntersecting ? entry.intersectionRatio : 0));
      const best = sections
        .map(x => ({
          id: x.section.id,
          ratio: visible.get(x.section.id) || 0,
          top: Math.abs(x.section.getBoundingClientRect().top),
        }))
        .sort((a, b) => (b.ratio - a.ratio) || (a.top - b.top))[0];
      if (best?.id) setActive(best.id);
    }, { rootMargin: '-18% 0px -62% 0px', threshold: [0, .1, .25, .5, .75, 1] });
    sections.forEach(x => observer.observe(x.section));
    _statsNavSpyCleanup = () => observer.disconnect();
    return;
  }

  const onScroll = () => {
    const best = sections
      .map(x => ({ id: x.section.id, top: Math.abs(x.section.getBoundingClientRect().top - 120) }))
      .sort((a, b) => a.top - b.top)[0];
    if (best?.id) setActive(best.id);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  _statsNavSpyCleanup = () => window.removeEventListener('scroll', onScroll);
  onScroll();
}

const _statsCharacterById = id => (STATE.characters || []).find(char => char?.id === id);

function _statsCharacterName(id, fallback = '') {
  const live = _statsCharacterById(id);
  return String(live?.nom || live?.name || fallback || 'Personnage').trim() || 'Personnage';
}

const _statsAvatar = (id, name, size = 18) => {
  const currentName = _statsCharacterName(id, name);
  return characterAvatarHtml(_statsCharacterById(id) || { nom: currentName }, { size, className: 'stats-av-xs', title: currentName });
};

function _statsCaptureDrawerState(root = document.getElementById('stats-root')) {
  if (!root) return;
  root.querySelectorAll('details[data-drawer-key]').forEach(d => {
    if (d.dataset.drawerKey) _statsDrawerState.set(d.dataset.drawerKey, !!d.open);
  });
}
function _statsSessionEntry(sessionKey) {
  return sessionKey ? (_statsData?.sessions?.[sessionKey] || {}) : {};
}
function _statsDateOf(sessionKey) {
  for (const date of [_statsSessionEntry(sessionKey).date, String(sessionKey || '').slice(0, 10)]) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const parsed = new Date(`${date}T12:00:00`);
    if (Number.isFinite(parsed.getTime()) && localDayKey(parsed) === date) return date;
  }
  return '';
}
function _statsSessionBucket(char, sessionKey) {
  return char?.bySession?.[sessionKey] || char?.byDate?.[sessionKey] || null;
}
function _statsAllSessionKeys() {
  return [..._statsIndex.keys].sort((a, b) => {
    const dateCmp = _statsDateOf(b).localeCompare(_statsDateOf(a));
    if (dateCmp) return dateCmp;
    return Number(_statsSessionEntry(b).startedAt || 0) - Number(_statsSessionEntry(a).startedAt || 0)
      || b.localeCompare(a);
  });
}
const _statsTime = new Intl.DateTimeFormat('fr-FR', { hour:'2-digit', minute:'2-digit' });
const _statsWeekday = new Intl.DateTimeFormat('fr-FR', { weekday:'short' });
const _statsShortDate = new Intl.DateTimeFormat('fr-FR', { day:'numeric', month:'short' });
const _statsLongDate = new Intl.DateTimeFormat('fr-FR', { weekday:'short', day:'numeric', month:'short', year:'numeric' });
function _statsSessionTime(sessionKey) {
  const startedAt = Number(_statsSessionEntry(sessionKey).startedAt) || 0;
  if (!startedAt || !Number.isFinite(new Date(startedAt).getTime())) return '';
  return _statsTime.format(new Date(startedAt));
}
function _statsSessionLabel(sessionKey, { short = false } = {}) {
  const date = _statsFmtDate(sessionKey);
  const time = _statsSessionTime(sessionKey);
  return [short ? date.slice(0, 5) : date, time].filter(Boolean).join(' · ');
}
function _statsSessionDateParts(sessionKey) {
  const raw = _statsDateOf(sessionKey);
  if (!raw) return { weekday: '', date: 'Date inconnue', long: 'Date inconnue' };
  const date = new Date(`${raw}T12:00:00`);
  const weekday = _statsWeekday.format(date).replace('.', '').toUpperCase();
  const short = _statsShortDate.format(date);
  const long = _statsLongDate.format(date);
  return { weekday, date: short, long };
}

// Mission d'une séance (libellé MJ), ou '' si non renseignée.
const _statsMissionOf = sessionKey => {
  const session = _statsSessionEntry(sessionKey);
  if (!session.missionId) return session.mission || '';
  return _statsStory.find(story => story.id === session.missionId)?.titre || session.mission || 'Mission sans titre';
};
const _statsSessionIsLinked = (sessionKey) => !!(sessionKey && _statsData?.sessions?.[sessionKey]?.missionId);
const _statsUnlinkedDates = (sessions = []) => sessions.filter(sessionKey => !_statsSessionIsLinked(sessionKey));
const _statsGroupOf   = (sessionKey) => {
  const session = sessionKey ? _statsData?.sessions?.[sessionKey] : null;
  if (!session) return '';
  const current = session.groupId ? (_statsQuests || []).find(q => q.id === session.groupId) : null;
  if (current) return _statsGroupName(current);
  const group = session.group || '';
  return (group && group !== 'Groupe') ? group : '';
};
// Séances liées à une mission. Les anciennes clés sont des dates ; les nouvelles
// sont des identifiants uniques portant leur date dans `sessions.{id}.date`.
const _statsMissionDates = (mid) => _statsIndex.keys.filter(key => _statsSessionEntry(key).missionId === mid);
const _statsGroupKeyOf = (sessionKey) => {
  const session = sessionKey ? _statsData?.sessions?.[sessionKey] : null;
  if (!session) return '__nogroup';
  if (session.groupId) return `id:${session.groupId}`;
  const group = _statsGroupOf(sessionKey);
  return group ? `name:${_norm(group)}` : '__nogroup';
};
// Missions distinctes ayant ≥1 séance liée (pour la frise).
function _statsStoryOrderCompare(a = {}, b = {}) {
  const ao = Number.isFinite(Number(a.ordre)) ? Number(a.ordre) : Number.MAX_SAFE_INTEGER;
  const bo = Number.isFinite(Number(b.ordre)) ? Number(b.ordre) : Number.MAX_SAFE_INTEGER;
  return (a.acte || '').localeCompare(b.acte || '', 'fr')
    || ao - bo
    || (a.date || '').localeCompare(b.date || '', 'fr')
    || (a.titre || a.name || '').localeCompare(b.titre || b.name || '', 'fr');
}
function _statsActLabel(story = {}) {
  const raw = story?.acte || story?.act || story?.arc || '';
  return String(raw || 'Acte I').trim() || 'Acte I';
}
function _statsActKey(label = '') {
  return _norm(label || 'Acte I').replace(/[^a-z0-9]+/g, '-') || 'acte-i';
}
function _statsMissionList() {
  const sessionNames = new Map();
  for (const key of _statsIndex.keys) {
    const s = _statsSessionEntry(key);
    if (s?.missionId && !sessionNames.has(s.missionId)) sessionNames.set(s.missionId, s.mission || 'Mission');
  }
  const storyById = new Map((_statsStory || []).map(m => [m.id, m]));
  return [...sessionNames.entries()]
    .map(([id, name]) => {
      const story = storyById.get(id);
      return { id, name: story?.titre || name, story };
    })
    .sort((a, b) => {
      if (a.story && b.story) return _statsStoryOrderCompare(a.story, b.story);
      if (a.story) return -1;
      if (b.story) return 1;
      return a.name.localeCompare(b.name, 'fr');
    });
}
function _statsActList(missions = _statsMissionList()) {
  const map = new Map();
  missions.forEach(m => {
    const label = _statsActLabel(m.story);
    const key = _statsActKey(label);
    const entry = map.get(key) || { key, label, missions: [], dates: [] };
    entry.missions.push(m);
    entry.dates.push(..._statsMissionDates(m.id));
    map.set(key, entry);
  });
  const storyOrder = (entry) => Math.min(...entry.missions.map(m => {
    const v = Number(m.story?.ordre);
    return Number.isFinite(v) ? v : Number.MAX_SAFE_INTEGER;
  }));
  return [...map.values()]
    .map(entry => ({ ...entry, dates: [...new Set(entry.dates)].sort().reverse() }))
    .sort((a, b) => storyOrder(a) - storyOrder(b) || a.label.localeCompare(b.label, 'fr'));
}
function _statsMissionIcon(story = {}) {
  return story?.type === 'event' ? '📖' : '🎯';
}
function _statsMissionArtHtml(m = {}, size = 34) {
  const story = m.story || {};
  const img = story.imageUrl || story.image || story.coverUrl || '';
  return img
    ? `<span class="stats-mission-art" style="--s:${size}px"><img src="${_esc(img)}" alt=""></span>`
    : `<span class="stats-mission-art stats-mission-art--ph" style="--s:${size}px">${_statsMissionIcon(story)}</span>`;
}

function _statsGroupName(g = {}, idx = 0) {
  return (g.titre || g.nom || g.name || '').trim() || `Groupe ${idx + 1}`;
}
function _statsGroupsForMission(story = [], quests = [], missionId = '') {
  const linked = (quests || [])
    .filter(q => q?.missionId === missionId)
    .sort((a, b) => (_statsGroupName(a)).localeCompare(_statsGroupName(b), 'fr'));
  if (linked.length) return linked;
  const legacyGroups = (story || []).find(x => x.id === missionId)?.groupes || [];
  return Array.isArray(legacyGroups) ? legacyGroups : [];
}
function _statsGroupMembersHtml(g = {}) {
  const charById = new Map((STATE.characters || []).map(c => [c.id, c]));
  const parts = dedupeQuestParticipants(g.participants || []);
  if (!parts.length) return `<span class="stats-mp-empty-members">Aucun membre</span>`;
  return parts.map(p => {
    const char = p.charId ? charById.get(p.charId) : null;
    const avatarData = char || p;
    return characterAvatarHtml(avatarData, {
      size: 24,
      className: 'stats-mp-avatar',
      title: avatarData.nom || p.nom || '?',
      border: '1px solid rgba(255,255,255,.12)',
      background: 'rgba(79,140,255,.16)',
    });
  }).join('');
}
function _statsGroupOptionsForDates(dates = []) {
  const map = new Map();
  dates.forEach(d => {
    const session = _statsData?.sessions?.[d] || {};
    const key = _statsGroupKeyOf(d);
    const label = _statsGroupOf(d) || 'Sans groupe';
    const current = map.get(key) || { key, label, groupId: session.groupId || '', count: 0, dates: [] };
    current.count += 1;
    current.dates.push(d);
    if (!current.groupId && session.groupId) current.groupId = session.groupId;
    map.set(key, current);
  });
  return [...map.values()].map(g => ({
    ...g,
    quest: g.groupId ? (_statsQuests || []).find(q => q.id === g.groupId) : null,
  })).sort((a, b) => {
    if (a.key === '__nogroup') return 1;
    if (b.key === '__nogroup') return -1;
    return a.label.localeCompare(b.label, 'fr');
  });
}
// Étape 2 du sélecteur : choisir le GROUPE de la mission ayant joué la séance.
function _statsGroupStep(dk, mid, mission, groupes) {
  const curG = _statsData?.sessions?.[dk]?.groupId || '';
  const opt = (g, idx, active) => {
    const gid = g.id || '';
    const name = _statsGroupName(g, idx);
    return (
    `<button type="button" class="stats-mp-opt${active ? ' active' : ''}"
      data-action="_statsPickGroup" data-scope="${dk}" data-mission-id="${_esc(mid)}" data-mission="${_esc(mission)}" data-group-id="${_esc(gid)}" data-group="${_esc(name)}">
      <span class="stats-mp-ico">👥</span>
      <span class="stats-mp-body">
        <span class="stats-mp-tt">${_esc(name)}</span>
        <span class="stats-mp-members">${_statsGroupMembersHtml(g)}</span>
      </span>
      ${active ? '<span class="stats-mp-check">✓</span>' : ''}</button>`
    );
  };
  openModal(`🎯 ${_esc(mission)}`, `
    <div class="stats-mp">
      <div class="stats-mp-hint">Quel groupe a joué cette séance ?</div>
      <div class="stats-mp-list">
        <button type="button" class="stats-mp-opt stats-mp-none${!curG ? ' active' : ''}" data-action="_statsPickGroup" data-scope="${dk}" data-mission-id="${_esc(mid)}" data-mission="${_esc(mission)}" data-group-id="" data-group=""><span class="stats-mp-ico">—</span><span class="stats-mp-tt">Sans groupe précis</span></button>
        ${groupes.map((g, idx) => opt(g, idx, g.id === curG)).join('')}
      </div>
    </div>`, { subtitle: 'Groupe de la mission', accent: '#4f8cff' });
}

// Métriques graphables : clé → { libellé, couleur }. La valeur se lit sur la
// ligne (combat, ou sRolls pour les jets de compétence).
const _STATS_METRICS = {
  dmgDealt: { lbl: 'Dégâts infligés', color:'var(--action)' },
  kosDealt: { lbl: 'K.O. infligés', color:'var(--brass)' },
  heal: { lbl: 'Soins effectifs', color:'var(--action)' },
  dmgTaken: { lbl: 'Dégâts subis', color:'var(--mana)' },
  kosTaken: { lbl: 'Chutes à 0 PV', color:'var(--life)' },
  rolls: { lbl: 'Jets de dés', color:'var(--action)' },
  attacks: { lbl: 'Attaques', color:'var(--action)' },
  attacksTaken: { lbl: 'Ciblages', color:'var(--mana)' },
  attacksAvoided: { lbl: 'Attaques évitées', color:'var(--mana)' },
  spellsCast: { lbl: 'Sorts lancés', color:'var(--brass)' },
  tacticalSpells: { lbl: 'Sorts tactiques', color:'var(--brass)' },
  supportSpells: { lbl: 'Soutien', color:'var(--action)' },
  afflictionSpells: { lbl: 'Afflictions', color:'var(--brass)' },
  controlSpells: { lbl: 'Contrôles', color:'var(--mana)' },
};
const _STATS_AWARD_PREF_KEY = 'lgj.stats.hiddenAwards';
const _STATS_AWARD_CATALOG = [
  ['dmg', 'Dégâts cumulés'],
  ['bigHit', 'Plus gros coup'],
  ['hitRate', 'Meilleur taux'],
  ['ko', 'Bourreau'],
  ['heal', 'Plus grand soigneur'],
  ['mage', 'Lanceur le + actif'],
  ['tank', "L'Increvable"],
  ['parry', 'Le Rempart'],
  ['emotes', 'Le Bavard'],
  ['rolls', 'Le Joueur'],
  ['crit', 'Le plus critique'],
  ['luck', 'Insolente chance'],
  ['fumble', 'Le plus malchanceux'],
];

const _statsNum = (v) => Number(v) || 0;
const _statsEmoteSignature = (name) => sanitizeEmoteName(name).split('_').filter(Boolean).sort().join('_');
function _statsEmoteSources(url = '') {
  const remote = String(url || '');
  try {
    const path = new URL(remote, document.baseURI).pathname;
    const match = path.match(/\/(images\/emotes\/[^?#]+)$/i);
    if (!match) return { src: remote, fallback: '' };
    const local = new URL(match[1], document.baseURI).href;
    return local === remote ? { src: remote, fallback: '' } : { src: local, fallback: remote };
  } catch { return { src: remote, fallback: '' }; }
}
function _statsEmoteHtml(name, cls = 'stats-emote') {
  if (!name) return '—';
  const key = sanitizeEmoteName(name);
  const url = _statsEmoteUrl.get(key) || _statsEmoteUrl.get(`~${_statsEmoteSignature(key)}`);
  if (!url) return _esc(name);
  const source = _statsEmoteSources(url);
  return `<img class="${cls}" src="${_esc(source.src)}"${source.fallback ? ` data-stats-emote-fallback="${_esc(source.fallback)}"` : ''} alt="${_esc(name)}" title="${_esc(name)}">`;
}
function _statsFavoritesHtml(spells = [], emotes = []) {
  const normalize = (items) => (Array.isArray(items)
    ? items
    : Object.entries(items || {}).map(([n, c]) => ({ n, c: _statsNum(c) })))
    .filter(x => x?.n && _statsNum(x.c) > 0)
    .sort((a, b) => _statsNum(b.c) - _statsNum(a.c))
    .slice(0, 3);
  const spellTop = normalize(spells);
  const emoteTop = normalize(emotes);
  const group = (icon, title, items, render) => items.length ? `<section class="stats-favorite-group">
    <h4>${icon} ${title}</h4>
    <div class="stats-favorite-list">${items.map((item, i) => `<div class="stats-favorite-row">
      <span class="stats-favorite-rank">${i + 1}</span>
      <span class="stats-favorite-name">${render(item.n)}</span>
      <b>×${_statsNum(item.c)}</b>
    </div>`).join('')}</div>
  </section>` : '';
  const content = [
    group('⭐', 'Sorts favoris', spellTop, n => _esc(n)),
    group('😄', 'Émotes favorites', emoteTop, n => `<span class="stats-favorite-emote">${_statsEmoteHtml(n, 'stats-emote-sm')}<span>${_esc(n)}</span></span>`),
  ].filter(Boolean).join('');
  return content ? `<div class="stats-favorite-groups">${content}</div>` : '';
}
function _statsLoadAwardPrefs() {
  try {
    const saved = localStorage.getItem(_STATS_AWARD_PREF_KEY);
    const raw = saved == null ? ['mage', 'emotes', 'rolls'] : JSON.parse(saved);
    _statsHiddenAwards = new Set(Array.isArray(raw) ? raw : []);
  } catch { _statsHiddenAwards = new Set(['mage', 'emotes', 'rolls']); }
}
function _statsSaveAwardPrefs() {
  try { localStorage.setItem(_STATS_AWARD_PREF_KEY, JSON.stringify([..._statsHiddenAwards])); } catch { /* stockage indisponible */ }
}

function _statsNormCombat(cm = {}) {
  const n = _statsNum;
  const stats = {
    attacks: n(cm.attacks), hits: n(cm.hits), crits: n(cm.crits), fumbles: n(cm.fumbles),
    attackRolls: n(cm.attackRolls), attackRollTotal: n(cm.attackRollTotal),
    attackResultRolls: n(cm.attackResultRolls), attackResultTotal: n(cm.attackResultTotal),
    dmgDealt: n(cm.dmgDealt), dmgTaken: n(cm.dmgTaken), kosDealt: n(cm.kosDealt), kosTaken: n(cm.kosTaken),
    damageEvents: n(cm.damageEvents), damageTotal: n(cm.damageTotal),
    damageTakenEvents: n(cm.damageTakenEvents), damageTakenTotal: n(cm.damageTakenTotal),
    damageTakenCorrection: n(cm.damageTakenCorrection), damageDealtCorrection: n(cm.damageDealtCorrection),
    attacksTaken: n(cm.attacksTaken), attacksAvoided: n(cm.attacksAvoided),
    spellsCast: n(cm.spellsCast), tacticalSpells: n(cm.tacticalSpells), supportSpells: n(cm.supportSpells), afflictionSpells: n(cm.afflictionSpells), controlSpells: n(cm.controlSpells),
    pmSpent: n(cm.pmSpent), heal: n(cm.heal), manaHealed: n(cm.manaHealed),
    supplementalRolls: n(cm.supplementalRolls), supplementalNaturalTotal: n(cm.supplementalNaturalTotal),
    supplementalResultRolls: n(cm.supplementalResultRolls), supplementalResultTotal: n(cm.supplementalResultTotal),
    supplementalCrits: n(cm.supplementalCrits), supplementalFumbles: n(cm.supplementalFumbles),
    biggestHit: n(cm.biggestHit), biggestTaken: n(cm.biggestTaken),
  };
  for (const [field, value] of Object.entries(stats)) {
    if (!field.endsWith('ResultTotal')) stats[field] = Math.max(0, value);
  }
  stats.hits = Math.min(stats.hits, stats.attacks);
  stats.attacksAvoided = Math.min(stats.attacksAvoided, stats.attacksTaken);
  return stats;
}
const _statsFmtDate = (sessionKey) => {
  const date = _statsDateOf(sessionKey);
  if (!date) return 'Date inconnue';
  const [y, m, d] = date.split('-');
  return `${d}/${m}/${y}`;
};


function _statsMetricSelect(cur, action) {
  return `<select class="stats-chart-sel" aria-label="Indicateur du graphique" data-change="${action}">
    ${Object.entries(_STATS_METRICS).map(([k, m]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${m.lbl}</option>`).join('')}</select>`;
}


// Construit les lignes/cartes de stats pour un scope. `dateKeys` : null = campagne
// (totaux) ; sinon tableau de dates → somme des séances (une ou une mission entière).
function _statsLogDetails(logs, dateKeys) {
  if (!logs.length) return { byCharacter:{}, relevantLogs:0 };
  const names = new Map();
  const addName = (name, charId) => {
    const key = _norm(name || '');
    if (!key) return;
    names.set(key, names.has(key) && names.get(key) !== charId ? '' : charId);
  };
  for (const [charId, char] of Object.entries(_statsRaw?.chars || {})) {
    addName(char?.name, charId);
    const live = _statsCharacterById(charId);
    addName(live?.nom || live?.name, charId);
  }
  const resolveCharacterId = (log, kind) => {
    const direct = kind === 'attack' ? log?.sourceCharacterId || log?.statsOwnerId : log?.characterId;
    if (direct) return _statsRaw?.chars?.[direct] ? direct : '';
    // Une cible dans statsDelta n'est jamais, à elle seule, une preuve d'auteur.
    if (kind === 'attack') {
      const authors = Object.entries(log?.statsDelta?.chars || {}).filter(([id, delta]) =>
        _statsRaw?.chars?.[id] && (delta.combat?.attacks > 0 || delta.combat?.spellsCast > 0 || delta.combat?.dmgDealt > 0));
      if (authors.length === 1) return authors[0][0];
      if (log?.sourceNpcId || log?.sourceBeastId || log?.sourceTokenId) return '';
    } else if (log?.npcId || log?.beastId || log?.tokenId) return '';
    const name = kind === 'attack'
      ? (log?.attackerName || log?.casterName || log?.characterName)
      : (log?.characterName || log?.charName);
    return names.get(_norm(name || '')) || '';
  };
  const hasManualCombatCorrection = (charId, date, kind) => {
    const combat = _statsSessionBucket(_statsRaw?.chars?.[charId], date)?.combat || {};
    return _statsNum(kind === 'taken' ? combat.manualDamageTaken : combat.manualDamageDealt) > 0;
  };
  const isCharacterLogExcluded = (charId, date, log) => {
    if (Object.hasOwn(_statsRaw?.removedCharacters || {}, charId)) return true;
    const charStats = _statsRaw?.chars?.[charId] || {};
    const recordedDates = [...Object.keys(charStats.byDate || {}), ...Object.keys(charStats.bySession || {})];
    // En vue campagne, ne jamais ressusciter depuis le journal des essais VTT,
    // séances supprimées ou anciennes données absentes des stats du personnage.
    // Les personnages vraiment legacy (aucun byDate) gardent le repli complet.
    if (recordedDates.length && !_statsSessionBucket(charStats, date)) return true;
    const cutoff = _statsNum(charStats.vttLogCutoffs?.[date]);
    const logTime = vttLogTimeMs(log?.createdAt);
    return cutoff > 0 && logTime != null && logTime <= cutoff;
  };
  return aggregateVttRollDetails(logs, { dateKeys, resolveCharacterId, hasManualCombatCorrection, isCharacterLogExcluded });
}

function _statsRowsFor(dateKeys, { includeHidden = false, raw = false } = {}) {
  const num = _statsNum;
  if (dateKeys && !raw) dateKeys = _statsIndex.expand(dateKeys);
  const detailKey = dateKeys ? [...dateKeys].sort().join('|') : '*';
  if (_statsRowsCache.has(detailKey)) return _statsFilterHidden(_statsRowsCache.get(detailKey), includeHidden);
  let vttDetails = _statsVttDetailCache.get(detailKey);
  if (!vttDetails && _statsLegacyRollups) {
    const sources = dateKeys
      ? dateKeys.map(key => recoveryDetails(_statsLegacyRollups[key],key,_statsApplied)).filter(Boolean)
      : [_statsLegacyRollups['*']].filter(Boolean);
    vttDetails = sources.length ? mergeVttRollDetails(sources) : { byCharacter: {}, relevantLogs: 0 };
    _statsVttDetailCache.set(detailKey, vttDetails);
  }
  if (!vttDetails) {
    vttDetails = dateKeys && _statsApplied.length
      ? mergeVttRollDetails(dateKeys.map(key => recoveryDetails(_statsLogDetails(_statsVttLogs,[key]),key,_statsApplied)))
      : _statsLogDetails(_statsVttLogs, dateKeys);
    _statsVttDetailCache.set(detailKey, vttDetails);
  }
  // Ne pas reconstruire quatre familles de jets vides pour tout le reste
  // de l’effectif à chaque séance. Un ancien journal seul ne recrée pas une fiche.
  const entries = Object.entries(_statsData?.chars || {}).filter(([,c]) =>
    c && (!dateKeys || dateKeys.some(key => _statsSessionBucket(c,key))));
  const sourceRows = entries.map(([id,c]) => {
    const src = dateKeys ? aggregateSessionBuckets(c, dateKeys) : c;
    const skills = src.skills || {};
    const logDetails = vttDetails.byCharacter[id] || {};
    const skillNames = new Set([...Object.keys(skills), ...Object.keys(logDetails.skills || {})]);
    const perSkill = [...skillNames].map(sk => {
      const v = mergeTrackedSkillStats(skills[sk] || {}, logDetails.skills?.[sk] || {});
      return normalizeSkillStats(sk, v);
    }).filter(skill => skill.rolls > 0).sort((a, b) => b.rolls - a.rolls);
    const actionCombat = mergeTrackedCombatStats(src.combat || {}, logDetails.combat || {});
    const combat = _statsNormCombat(actionCombat);
    const spells = Object.entries(src.spells || {}).map(([n, v]) => ({ n, c: num(v) })).filter(item => item.c > 0).sort((a, b) => b.c - a.c);
    const emotes = Object.entries(src.emotes || {}).map(([n, v]) => ({ n, c: num(v) })).filter(item => item.c > 0).sort((a, b) => b.c - a.c);
    const emoteTotal = emotes.reduce((s, e) => s + e.c, 0);
    const hasDates = Object.keys(c.byDate || {}).length > 0 || Object.keys(c.bySession || {}).length > 0;
    const skillAverages = aggregateSkillAverages([{ perSkill }]);
    // Le journal enrichit les compteurs d'une ligne, sans se substituer à
    // toute la campagne lorsqu'il ne couvre que d'anciennes séances.
    const actionExtras = {
      rolls: combat.supplementalRolls, naturalTotal: combat.supplementalNaturalTotal,
      resultRolls: combat.supplementalResultRolls, resultTotal: combat.supplementalResultTotal,
      crits: combat.supplementalCrits, fumbles: combat.supplementalFumbles, hist: actionCombat.supplementalHist,
    };
    const families = rollFamilies(skillAverages, actionCombat, actionExtras, { ...src.saves, hist: logDetails.saveHist });
    const actionAverages = sumRollSamples(Object.values(families));
    return {
      id, name: _statsCharacterName(id, c.name),
      // Une seule source pour les totaux de compétences : le même agrégat que
      // celui des cartes de moyenne et du calcul MVP.
      sRolls: skillAverages.rolls,
      sCrits: skillAverages.crits,
      sFumbles: skillAverages.fumbles,
      perSkill, skillAverages, actionAverages, families, actionCombat, actionExtras,
      combat, spells, emotes, emoteTotal, hasDates,
    };
  }).filter(r => r.actionAverages.rolls || r.emoteTotal || r.spells.length
    || ['attacksTaken', 'dmgDealt', 'dmgTaken', 'heal', 'manaHealed', 'spellsCast', 'kosDealt', 'kosTaken', 'pmSpent']
      .some(key => r.combat[key] > 0));
  // Réutilise les lignes corrigées du cache, avant tout filtre de visibilité.
  // Une séance est le cas de base : ne jamais relancer l’agrégation pour elle.
  const rows = dateKeys && dateKeys.length < 2 ? sourceRows : reconcileHitRecords(sourceRows,
    (dateKeys || _statsAllSessionKeys()).map(key => _statsRowsFor([key], { includeHidden:true, raw:!!dateKeys })));
  _statsRowsCache.set(detailKey, rows);
  return _statsFilterHidden(rows, includeHidden);
}

const STATS_ROLLUP_VERSION = 3;
const STATS_ROLLUP_LEASE_MS = 5 * 60_000;

function _statsRollupReady(rollup) {
  return rollup?.version === STATS_ROLLUP_VERSION && !!rollup?.scopes;
}

function _statsRollupLeaseOwner() {
  const uid = STATE.user?.uid || 'anonymous';
  return `${uid}:${randomId()}`;
}

async function _statsClaimRollupLease() {
  const owner = _statsRollupLeaseOwner();
  const claim = await claimDocumentLease('statsRollups', 'main', {
    owner,
    leaseMs: STATS_ROLLUP_LEASE_MS,
    prefix: 'historyBuild',
    isReady: _statsRollupReady,
  });
  return { owner, ...claim };
}

function _statsCompactRollupValue(value) {
  if (Array.isArray(value)) return value.some(Boolean) ? value : undefined;
  if (typeof value === 'number') return value === 0 ? undefined : value;
  if (typeof value === 'boolean') return value ? true : undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const compact = {};
  for (const [key, child] of Object.entries(value)) {
    // Le nombre de résultats n'occupe de place que s'il diffère du nombre de dés connus.
    if (key === 'resultRolls' && child === value.trackedRolls) continue;
    // Un résultat de zéro est une mesure, pas une absence de résultat.
    const measuredZero = child === 0 && ((key === 'resultTotal' && (value.resultRolls ?? value.trackedRolls ?? value.rolls) > 0)
      || (key === 'attackResultTotal' && value.attackResultRolls > 0));
    const next = measuredZero ? 0 : _statsCompactRollupValue(child);
    if (next !== undefined && next !== null) compact[key] = next;
  }
  return Object.keys(compact).length ? compact : undefined;
}

function _statsBuildLegacyRollups(logs) {
  // Un seul parcours d'indexation, puis seulement les logs de chaque séance.
  // Les caches visibles restent intacts si la sauvegarde du résumé échoue.
  const scopes = {};
  const buckets = new Map();
  const known = _statsApplied.length ? statsSessionGroups(_statsRaw).raw : _statsIndex.raw;
  const seen = new Set();
  const unique = [];
  for (const log of logs) {
    if (!log || (log.id && seen.has(log.id))) continue;
    if (log.id) seen.add(log.id);
    unique.push(log);
    const key = statsLogKey(log);
    if (!known.has(key)) continue;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(log);
  }
  const add = (key, source) => {
    const compact = _statsCompactRollupValue(_statsLogDetails(source, key === '*' ? null : [key]));
    if (compact) scopes[key] = compact;
  };
  add('*', unique);
  for (const [key, values] of buckets) add(key, values);
  return scopes;
}

function _statsMergeLegacyScopes(baseScopes = {}, nextScopes = {}) {
  const merged = { ...baseScopes };
  for (const [key, detail] of Object.entries(nextScopes || {})) {
    const combined = mergeVttRollDetails([baseScopes?.[key], detail].filter(Boolean));
    const compact = _statsCompactRollupValue(combined);
    if (compact) merged[key] = compact;
  }
  return merged;
}

function _statsLogTime(log) {
  return vttLogTimeMs(log?.createdAt) ?? 0;
}

async function _statsPersistLegacyRollups(logs, {
  baseScopes = {}, sourceThroughMs = 0, sourceBoundaryIds = [], sourceLogCount = 0,
} = {}) {
  const nextScopes = _statsBuildLegacyRollups(logs);
  const scopes = _statsMergeLegacyScopes(baseScopes, nextScopes);
  const maxLogTime = logs.reduce((max, log) => Math.max(max, _statsLogTime(log)), sourceThroughMs);
  const boundaryIds = new Set(maxLogTime === sourceThroughMs ? sourceBoundaryIds : []);
  logs.forEach(log => { if (_statsLogTime(log) === maxLogTime && log?.id) boundaryIds.add(log.id); });
  await replaceDoc('statsRollups', 'main', {
    version: STATS_ROLLUP_VERSION,
    generatedAt: Date.now(),
    sourceLogCount: Math.max(0, Number(sourceLogCount) || 0) + logs.length,
    sourceThroughMs: maxLogTime,
    sourceBoundaryIds: [...boundaryIds],
    scopes,
  });
  // Les corrections sont appliquées à la lecture. Ne pas écraser stats/main
  // depuis une fenêtre de logs qui peut être incomplète ou déjà dépassée.

  return scopes;
}

// Le seul parcours exhaustif du journal est déclenché volontairement par le MJ.
async function _statsBuildHistory() {
  if (!STATE.isAdmin || !_statsHistoryAvailable) return;
  const revision = _statsLoadRevision;
  const adv = _statsAdventureId;
  const same = () => STATE.isAdmin && STATE.adventure?.id === adv && _statsAdventureId === adv;
  const active = () => same() && revision === _statsLoadRevision && document.getElementById('stats-root');
  const ok = await confirmModal('Cette opération lit le journal VTT de la campagne pour retrouver les faces des dés et les anciens impacts. Elle peut coûter plusieurs milliers de lectures Firestore. Le résumé sera ensuite partagé avec tous les membres. Les compteurs actuels ne seront pas modifiés.', {
    title:'Compléter l’historique ?', confirmLabel:'Lire le journal',
  });
  if (!ok || !active()) return;
  let lease;
  try {
    lease = await _statsClaimRollupLease();
    if (!active()) return;
    if (lease.status === 'busy') {
      showNotif('Une mise à jour est déjà en cours.', 'info');
      return;
    }
    let scopes = lease.data?.scopes;
    if (lease.status !== 'ready') {
      const logs = await loadCollection('vttLog', { silent:true, throwOnError:true, allowOfflineCache:false });
      if (!active() || !Array.isArray(logs)) return;
      scopes = await _statsPersistLegacyRollups(logs);
    }
    if (!active()) return;
    _statsLegacyRollups = scopes;
    _statsHistoryAvailable = false;
    _statsVttDetailCache.clear();
    _statsRowsCache.clear();
    _statsRefreshEnrichedView(_statsScope);
    showNotif('Historique mis à jour.', 'success');
  } catch (error) {
    if (active()) {
      console.warn('[stats] historique non actualisé', error?.code || error);
      showNotif('Historique inchangé. Vérifie la connexion et les droits de lecture du journal, puis réessaie.', 'error');
    }
  } finally {
    if (same() && lease?.status === 'acquired' && _statsHistoryAvailable) {
      await clearDocumentLease('statsRollups','main',{ owner:lease.owner, prefix:'historyBuild' });
    }
  }
}

function _statsAggregateRows(rows = []) {
  const combat = _statsNormCombat();
  for (const row of rows) {
    for (const key of Object.keys(combat)) {
      const value = row.combat[key] || 0;
      if (key === 'biggestHit' || key === 'biggestTaken') combat[key] = Math.max(combat[key], value);
      else combat[key] += value;
    }
  }
  const skills = aggregateSkillAverages(rows);
  const actionAverages = sumRollSamples(rows.map(row => row.actionAverages));
  const hitRate = combat.attacks ? 100 * combat.hits / combat.attacks : null;
  return { combat, skills, actionAverages, hitRate };
}

function _statsCharacterSearch(input) {
  const section = input.closest('#classement');
  const query = _norm(input.value.trim());
  let matches = 0;
  section.querySelectorAll('.stats-v2-character-row').forEach(row => {
    row.hidden = !!query && !row.dataset.statsCharacter.includes(query);
    if (!row.hidden) matches++;
  });
  const empty = section.querySelector('.stats-rank-empty');
  if (empty) empty.hidden = matches !== 0;
}

let _statsTabsObserver;
function _statsBindRenderedInteractions(root) {
  _statsUnbindNavSpy();
  revealMission(root);
  _statsBindNavSpy(root);
  _statsBindPopCloser();
  const plot = bindCampaignPlot(root);
  for (const search of root.querySelectorAll('.stats-filter-query')) search.oninput = () => _statsFilterList(search);
  const rankSearch = root.querySelector('[data-input="_statsCharacterSearch"]');
  if (rankSearch) _statsCharacterSearch(rankSearch);
  const journal = root.querySelector('[data-input="_statsSearchSessions"]');
  if (journal && (_statsJournalQuery || _statsJournalPeriod)) _statsSearchSessions(journal);
  const tabs = root.querySelector('.stats-tabs');
  const current = tabs?.querySelector('.stats-tab.on');
  _statsTabsObserver?.disconnect();
  if (current) {
    const reveal = () => {
      if (!tabs.isConnected) { _statsTabsObserver?.disconnect(); return; }
      plot?.resize();
      if (tabs.scrollWidth <= tabs.clientWidth) return;
      const x = current.getBoundingClientRect().left - tabs.getBoundingClientRect().left;
      if (x < 0 || x + current.offsetWidth > tabs.clientWidth) tabs.scrollLeft += x - (tabs.clientWidth - current.offsetWidth) / 2;
    };
    reveal();
    if ('ResizeObserver' in window) {
      _statsTabsObserver = new ResizeObserver(reveal);
      _statsTabsObserver.observe(tabs);
      if (plot) _statsTabsObserver.observe(plot.field);
    }
  }

  root.querySelectorAll('img[data-stats-emote-fallback]').forEach(image => {
    if (image.dataset.statsEmoteBound === 'true') return;
    image.dataset.statsEmoteBound = 'true';
    image.addEventListener('error', () => {
      const fallback = image.dataset.statsEmoteFallback;
      if (!fallback || image.src === fallback) return;
      image.removeAttribute('data-stats-emote-fallback');
      image.src = fallback;
    }, { once: true });
  });

  root.querySelectorAll('.stats-char').forEach(charDetails => {
    if (charDetails.dataset.statsToggleBound === 'true') return;
    charDetails.dataset.statsToggleBound = 'true';
    charDetails.addEventListener('toggle', () => {
      if (charDetails.dataset.drawerKey) _statsDrawerState.set(charDetails.dataset.drawerKey, !!charDetails.open);
    });
  });
  const drawer = root.querySelector('.stats-profile-panel:has(.stats-v2-drawer)');
  if (drawer) _statsFocusDrawer(drawer, 'nav .on');

  if (!_statsDrawerKeyboardBound) {
    _statsDrawerKeyboardBound = true;
    document.addEventListener('keydown', event => {
      const drawer = document.querySelector('#stats-root .stats-v2-drawer');
      if (!_statsDrawerId || !drawer || document.querySelector('.modal-overlay.open')) return;
      if (event.key === 'Tab') {
        const choices = drawer.querySelectorAll('button:not(:disabled), select:not(:disabled), [href]');
        const first = choices[0], last = choices[choices.length - 1];
        if (!drawer.contains(event.target) || event.target === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        _statsCloseDrawer();
        return;
      }
      if (/INPUT|TEXTAREA|SELECT/.test(event.target?.tagName) || event.target?.isContentEditable) return;
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      _statsStepDrawer(event.key === 'ArrowRight' ? 1 : -1);
    });
  }
}

function _statsSessionModels(sessionKeys = [], selectedIds = null, includeHidden = false) {
  return sessionKeys.map(key => {
    const rows = _statsRowsFor([key], { includeHidden }).filter(row => !selectedIds?.size || selectedIds.has(row.id));
    const stored = _statsSessionEntry(key);
    return {
      ...stored, key, rows,
      dateLabel: _statsSessionLabel(key),
      missionLabel: _statsMissionOf(key) || 'Séance non reliée',
      groupLabel: _statsGroupOf(key),
      total: statsSessionTotal(rows),
    };
  }).filter(session => session.rows.length);
}

async function _statsSaveMerge(keys, split = false) {
  const revision = _statsLoadRevision;
  const current = () => revision === _statsLoadRevision && STATE.isAdmin && _statsAdventureId === STATE.adventure?.id;
  if (!current() || !keys.every(key => _statsIndex.raw.has(key))) return false;
  try {
    // Même document MJ que la visibilité, déjà lu par tous à l’ouverture.
    // Les compteurs de stats/main sont incrémentés par les joueurs : ne pas
    // y stocker le choix de regroupement du MJ.
    const obsolete = _statsMerges.map(g => g?.keys).filter(parts => Array.isArray(parts)
      && parts.some(k => !_statsIndex.raw.has(k)));
    const extended = split ? [] : keys.map(k => _statsIndex.parts(k)).filter(parts => parts.length > 1);
    const expanded = split ? keys : _statsIndex.expand(keys);
    const updated = await mutateInCol('settings', 'statsHidden', settings =>
      current() ? reviseSessionGroups(settings, expanded, split, obsolete, extended) : null);
    if (!current()) return false;
    if (!updated) {
      showNotif('Une autre fusion a modifié ces séances. Rouvre les statistiques avant de réessayer.', 'error');
      return false;
    }
    _statsIndexSessions(_statsRaw, updated.sessionMerges, updated.sessionRecoveries || []);
    _statsHiddenChars = _statsNormalizeHiddenIds(updated);
    _statsReturn = null;
    if (!split) {
      _statsJournalPeriod = _statsJournalQuery = '';
      _statsSessionsPendingOnly = false;
      _statsGroupSel = null;
      _statsPlayerSel = null;
      _statsScope = null;
    }
    _statsRefreshEnrichedView(_statsScope);
    showNotif(split ? 'Séances dissociées. Les bilans individuels sont rétablis.' : 'Séances fusionnées. Les totaux de campagne sont conservés.', 'success');
    return true;
  } catch (error) {
    notifySaveError(error);
    return false;
  }
}

function _statsRecoveryLocked(keys, id = '') {
  const found = _statsApplied.some(r => Object.entries(r.days).some(([day,piece]) =>
    (!keys || keys.includes(day) || keys.includes(r.target)) && (!id || Object.hasOwn(piece.chars,id))));
  if (found) showNotif('Annule d’abord le rattrapage dans Séances → Rattraper des jets.', 'info');
  return found;
}

function _statsOpenRecovery() {
  const revision = _statsLoadRevision;
  const current = () => revision === _statsLoadRevision && STATE.isAdmin && _statsAdventureId === STATE.adventure?.id;
  if (!current()) return;
  const existing = statsSessionGroups(_statsRaw).raw;
  const label = key => [_statsSessionLabel(key),_statsGroupOf(key),_statsMissionOf(key)].filter(Boolean).join(' · ');
  const options = _statsAllSessionKeys().filter(key => key.includes('__') && existing.has(key))
    .map(key => ({ key,label:label(key),start:Number(_statsSessionEntry(key).startedAt) || 0 }));
  openSessionRecovery({
    data:_statsRaw, list:_statsRecoveries, applied:_statsApplied, options, initial:_statsScope,
    current, label, name:id => _statsCharacterName(id,_statsRaw.chars?.[id]?.name || id),
    save:async (recovery,remove) => {
      if (!current()) return false;
      if (remove && recovery.create && _statsIndex.parts(recovery.target).length > 1) {
        throw new Error('Dissocie la fusion de cette séance avant d’annuler son rattrapage.');
      }
      if (!remove && Object.keys(recovery.days).some(key => _statsIndex.parts(key).length > 1)) {
        throw new Error('La journée d’origine est déjà fusionnée. Dissocie-la avant de la répartir.');
      }
      const updated = await mutateInCol('settings','statsHidden', settings => {
        if (!current()) return null;
        const next = changeRecovery(settings,recovery,remove);
        if (!next) return null;
        if (!remove && !projectRecoveries(_statsRaw,next.sessionRecoveries).applied.includes(recovery)) return null;
        if (!remove && JSON.stringify(next).length > 350000) throw new Error('Trop de données pour ce rattrapage. Réduis le créneau.');
        return next;
      });
      if (!current()) return false;
      if (!updated) throw new Error('Les séances ont changé. Rouvre les statistiques avant de réessayer.');
      _statsIndexSessions(_statsRaw,updated.sessionMerges || [],updated.sessionRecoveries);
      _statsHiddenChars = _statsNormalizeHiddenIds(updated);
      _statsReturn = _statsGroupSel = _statsPlayerSel = _statsScope = null;
      _statsJournalPeriod = _statsJournalQuery = '';
      _statsSessionsPendingOnly = false;
      _statsRefreshEnrichedView(null);
      showNotif(remove ? 'Rattrapage annulé. Journée rétablie.' : 'Jets rattachés. Le total de campagne reste inchangé.', 'success');
      return true;
    },
  });
}

function _statsOpenMerge() {
  if (!STATE.isAdmin) return;
  const sessions = _statsSessionModels(_statsAllSessionKeys(), null, true)
    .map(session => ({...session, parts:_statsIndex.parts(session.key)}));
  if (sessions.length < 2) {
    showNotif('Il faut deux séances distinctes. Tu peux dissocier une fusion existante.', 'info');
    return;
  }
  const revision = _statsLoadRevision;
  openSessionMerge(sessions, { save:keys => revision === _statsLoadRevision && _statsSaveMerge(keys),
    initial:_statsScope, manualMvp:_statsMvpOverrides });
}

async function _statsSplitSession(btn) {
  if (!STATE.isAdmin) return;
  const keys = _statsIndex.parts(btn.dataset.scope);
  if (keys.length < 2) return;
  const revision = _statsLoadRevision;
  const labels = keys.map(key => [_statsSessionLabel(key), _statsMissionOf(key), _statsGroupOf(key)].filter(Boolean).join(' · '));
  const ok = await confirmModal(`Chaque partie retrouvera son bilan séparé. Aucun jet ne sera supprimé.<br><br>${labels.map(_esc).join('<br>')}`,
    { title:'Dissocier les séances', confirmLabel:'Dissocier', cancelLabel:'Annuler' });
  if (ok && revision === _statsLoadRevision && await _statsSaveMerge(keys, true) && _statsManageIsOpen()) _statsOpenManageModal();
}

function _statsSessionsV2Html(sessions, references) {
  const pending = sessions.filter(session => !session.missionId);
  const canLink = STATE.isAdmin && pending.length > 0;
  const showPending = canLink && _statsSessionsPendingOnly;
  const chrono = _statsSessionsMode === 'chrono';
  const missions = new Map(_statsMissionList().map(item => [item.id, item]));
  const number = value => value.toLocaleString('fr-FR');
  const metric = (label, amount) => `<span class="stx-session-number"><b>${number(amount)}</b><small>${label}</small></span>`;
  const row = session => {
    const chosen = _statsWholeScope() && session.rows.find(row => row.id === _statsMvpOverrides[session.key]);
    const pool = chosen ? [] : mvpCandidates(scoreMvpView({ rows:session.rows, references }));
    const mvp = chosen || pool[0];
    const winners = chosen ? [chosen] : pool.filter(item => item.score === mvp?.score);
    const names = winners.map(item => item.name).join(' & ');
    const titleMvp = chosen ? 'MVP du MJ' : `MVP · ${mvp?.score || 0} pts`;
    const mission = missions.get(session.missionId);
    const date = _statsSessionDateParts(session.key);
    const year = _statsDateOf(session.key).slice(0,4);
    const group = session.groupLabel;
    const title = mission?.name || session.missionLabel;
    const time = _statsSessionTime(session.key);
    const parts = _statsIndex.parts(session.key);
    const origins = parts.map(key => _statsSessionLabel(key) + (!_statsSessionEntry(key).startedAt ? ' (Hors séance)' : ''));
    const search = _norm([title, _statsActLabel(mission?.story), group, date.long, ...origins, ...parts.map(_statsDateOf), ...session.rows.map(item => item.name)].join(' '));
    const extra = Math.max(0, session.rows.length - 5);
    const detail = [time || (parts.length === 1 && !session.startedAt && 'Hors séance'), chrono && group, plural(session.rows.length,'personnage')].filter(Boolean).join(' · ');
    const total = session.total;
    return `<article class="stx-session" data-month="${_statsMonth(session)}" data-sums="${[total.rolls,total.dmg,total.ko,total.down].join(',')}" data-session-search="${_esc(search)}">
      <button type="button" class="stats-v2-session-main stx-session-link" data-action="_statsOpenSessionSummary" data-scope="${_esc(session.key)}">
        <time><small>${_esc(date.weekday)} ${year}</small><b>${_esc(date.date)}</b></time>
        <span class="stx-session-name">
          ${chrono && mission ? _statsMissionArtHtml(mission,44) : ''}
          <span><b>${_esc(chrono ? title : group || (mission ? 'Groupe non renseigné' : title))}</b>
            <small>${_esc(detail)}</small></span>
        </span>
        <span class="stx-crew" title="${_esc(session.rows.map(i => i.name).join(', '))}">
          ${session.rows.slice(0,5).map(item => _statsAvatar(item.id,item.name,32)).join('')}${extra ? `<small>+${extra}</small>` : ''}
        </span>
        <span class="stx-session-numbers">
          ${metric('Jets', total.rolls)}${metric('Dégâts', total.dmg)}${metric('K.O.', total.ko)}
          ${metric('Soins', total.heal)}${metric('Subis', total.taken)}${metric('À 0 PV', total.down)}
        </span>
        <span class="stx-session-mvp">${mvp ? `
          <span class="stm-images">${winners.slice(0,2).map(item => _statsAvatar(item.id,item.name,winners.length > 1 ? 24 : 32)).join('')}</span>
          <span><small>${titleMvp}</small><b title="${_esc(names)}">${winners.length > 1 ? `${winners.length} ex æquo` : _esc(names)}</b></span>` : '<small>Pas de MVP</small>'}</span>
        <span aria-hidden="true" class="stx-open-session">›</span>
      </button>
      ${parts.length > 1 ? `<div class="st-merged"><b>${parts.length} parties réunies</b><span>${_esc(origins.join('  /  '))}</span>
        ${STATE.isAdmin ? `<button type="button" data-action="_statsSplitSession" data-scope="${_esc(session.key)}">Dissocier</button>` : ''}</div>` : ''}
      ${!session.missionId && STATE.isAdmin ? _statsLinkOptions(session, sessions) : ''}
    </article>`;
  };
  const perMission = () => {
    const grouped = new Map();
    for (const session of sessions) {
      const key = session.missionId || '';
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(session);
    }
    return [...grouped].map(([id, list]) => {
      const mission = missions.get(id);
      const total = statsSessionTotal(list.flatMap(s => s.rows));
      const title = mission?.name || list[0].missionLabel;
      return `<section class="stx-mission-run">
        <header>${_statsMissionArtHtml(mission || { name:title }, 48)}
          <div><small>${mission ? _esc(_statsActLabel(mission.story)) : 'À relier'}</small><h3>${_esc(title)}</h3></div>
          <p>${_statsCountLabel(list.length,[total.rolls,total.dmg,total.ko,total.down])}</p>
          ${id ? `<button type="button" data-action="_statsOpenSessionSummary" data-scope="mission:${_esc(id)}">Bilan de mission →</button>` : ''}
        </header>${list.map(row).join('')}
      </section>`;
    }).join('');
  };
  const journal = showPending ? pending.map(row).join('') : chrono ? sessions.map(row).join('') : perMission();
  const months = (showPending ? pending : sessions).map(_statsMonth);
  const monthChart = journalMonths(months);
  if (!monthChart || !months.includes(_statsJournalPeriod)) _statsJournalPeriod = '';
  return `<section class="stx-journal">
    <header class="stx-heading"><h2>Journal des séances</h2>
      <nav class="stx-segments" aria-label="Présentation des séances">
        <button type="button" aria-pressed="${chrono && !showPending}" data-action="_statsSessionsMode" data-mode="chrono">Chronologie</button>
        <button type="button" aria-pressed="${!chrono && !showPending}" data-action="_statsSessionsMode" data-mode="mission">Par mission</button>
        ${canLink ? `<button type="button" aria-pressed="${showPending}" data-action="_statsSessionsPending">À relier · ${pending.length}</button>` : ''}
      </nav>
    </header>
    <div class="stg-journal-body">${monthChart}<div class="stg-log">
    <div class="stx-session-tools">
      <label class="stx-search"><svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-search"/></svg>
        <input type="search" data-input="_statsSearchSessions" placeholder="Mission, groupe, date, personnage…" value="${_esc(_statsJournalQuery)}" aria-label="Chercher une séance">
      </label>
      <span class="stx-session-count" role="status">${plural(showPending ? pending.length : sessions.length, 'séance')}</span>
      ${STATE.isAdmin ? '<button type="button" class="st-merge-trigger" data-action="_statsOpenRecovery">Rattraper des jets</button>' : ''}
      ${STATE.isAdmin && _statsIndex.keys.length > 1 ? '<button type="button" class="st-merge-trigger" data-action="_statsOpenMerge">Fusionner des séances</button>' : ''}
    </div>
    <div class="stx-entries">${journal}</div>
    <p class="stx-definition stx-missing" hidden>Aucune séance ne correspond aux filtres.</p>
    </div></div>
  </section>`;
}

function _statsMonth(session) {
  return _statsDateOf(session.key).slice(0,7) || 'unknown';
}

function _statsCountLabel(count, totals) {
  const values = totals.map((n,i) => `${n.toLocaleString('fr-FR')} ${['jets','dégâts','K.O.','à 0 PV'][i]}`);
  return [plural(count,'séance'), ...values].join(' · ');
}

function _statsSearchSessions(input) {
  _statsJournalQuery = input.value;
  const terms = _norm(input.value).trim().split(/\s+/).filter(Boolean);
  const panel = input.closest('.stx-journal');
  let matches = 0;
  const counts = new Map();
  for (const item of panel.querySelectorAll('[data-session-search]')) {
    const month = item.dataset.month;
    const searchHit = terms.every(term => item.dataset.sessionSearch.includes(term));
    if (searchHit) counts.set(month,(counts.get(month) || 0) + 1);
    item.hidden = !searchHit || (!!_statsJournalPeriod && month !== _statsJournalPeriod);
    if (!item.hidden) matches++;
  }
  updateJournalMonths(panel,counts,_statsJournalPeriod);
  for (const mission of panel.querySelectorAll('.stx-mission-run')) {
    const visible = mission.querySelectorAll('[data-session-search]:not([hidden])');
    mission.hidden = !visible.length;
    if (!visible.length) continue;
    const totals = [0,0,0,0];
    for (const item of visible) item.dataset.sums.split(',').forEach((value,i) => { totals[i] += Number(value); });
    mission.querySelector('header p').textContent = _statsCountLabel(visible.length,totals);
  }
  panel.querySelector('.stx-missing').hidden = matches > 0;
  panel.querySelector('.stx-session-count').textContent = plural(matches, 'séance');
}

// Une proposition ne peut relier un groupe à une autre mission. Le choix
// manuel passe par le sélecteur complet, y compris les missions sans historique.
function _statsLinkOptions(session, sessions) {
  const hint = suggestStatsSessionLink(session, _statsQuests, sessions);
  const group = hint.groupId && _statsQuests.find(g => g.id === hint.groupId);
  const mission = group?.missionId && _statsStory.find(m => m.id === group.missionId);
  return `<div class="stx-link-options">
    ${mission ? `<button type="button" data-action="_statsLinkInline" data-session="${_esc(session.key)}" data-group="${_esc(group.id)}" data-mission="${_esc(mission.id)}">
      Relier à ${_esc(mission.titre || mission.name || 'la mission')} · ${_esc(_statsGroupName(group))}</button>` : ''}
    <button type="button" data-action="_statsEditMission" data-scope="${_esc(session.key)}">${mission ? 'Autre mission…' : 'Relier à une mission…'}</button>
  </div>`;
}

function _statsAuditSearch(input) {
  const panel = input.closest('[data-audit]');
  const terms = _norm(panel.querySelector('input[type="search"]').value).trim().split(/\s+/).filter(Boolean);
  const review = panel.querySelector('input[type="checkbox"]').checked;
  let count = 0;
  panel.querySelectorAll('tbody tr[data-review]').forEach(row => {
    const haystack = _norm(row.textContent);
    row.hidden = (review && row.dataset.review !== 'true') || !terms.every(term => haystack.includes(term));
    if (!row.hidden) count++;
  });
  panel.querySelector('[role="status"]').textContent = plural(count, 'résultat');
}

function _statsDataV2Html(sessionKeys) {
  if (!STATE.isAdmin) return '';
  const audited = _statsRowsFor(null, { includeHidden:true });
  const sessionModels = _statsSessionModels(sessionKeys, null, true);
  const aggregate = _statsAggregateRows(audited);
  const detailed = aggregate.actionAverages.trackedRolls;
  const totalRolls = aggregate.actionAverages.rolls;
  const attendance = new Map();
  for (const session of sessionModels) {
    for (const person of session.rows) {
      if (!attendance.has(person.id)) attendance.set(person.id, []);
      attendance.get(person.id).push(session.key);
    }
  }
  const pending = sessionModels.filter(session => !session.missionId);
  const tracked = Object.entries(_statsData?.chars || {}).filter(([,data]) => data)
    .sort(([a,x],[b,y]) => _statsCharacterName(a,x.name).localeCompare(_statsCharacterName(b,y.name),'fr'));
  const rosterIds = new Set((STATE.characters || []).map(char => char.id));
  const outsideRoster = tracked.filter(([id]) => !rosterIds.has(id));
  // Visibilité : personnages masqués des stats (morts, PNJ, abandons…), réversible.
  const hiddenCount = tracked.filter(([id]) => _statsHiddenChars.has(id)).length;
  const deadVisible = tracked.filter(([id]) => _statsIsDeadChar(id) && !_statsHiddenChars.has(id)).length;
  const hideTools = (deadVisible || hiddenCount)
    ? `<div class="stats-data-hide-tools">${deadVisible ? `<button type="button" data-action="_statsHideAllDead">Masquer les ${plural(deadVisible, 'mort')}</button>` : ''}${hiddenCount ? `<button type="button" data-action="_statsShowAllChars">Tout réafficher (${hiddenCount})</button>` : ''}</div>`
    : '';

  const sessionRow = session => {
    const source = _statsData?.sessions?.[session.key] || {};
    const participants = session.rows.slice(0, 7).map(row => _statsAvatar(row.id, row.name, 28)).join('');
    const extra = Math.max(0, session.rows.length - 7);
    const date = _statsSessionDateParts(session.key);
    return `<tr data-review="${!session.missionId}">
      <td class="stats-data-session"><b>${_esc(date.long)}</b><small>${_esc(_statsSessionTime(session.key)?.replace(':', ' h ') || '')}</small></td>
      <td class="stats-data-mission">${session.missionId ? `<b>${_esc(session.missionLabel || 'Mission')}</b><small>${_esc(session.groupLabel || 'Groupe non renseigné')}</small>` : '<span class="stats-data-state is-warn">Non reliée</span>'}</td>
      <td><span class="stats-data-avatars">${participants}${extra ? `<i>+${extra}</i>` : ''}</span></td>
      <td>${source.manual || source.corrected ? '<span class="stats-data-state">Corrigée</span>' : '<span class="stats-tbl-z">—</span>'}</td>
      <td class="stats-data-actions"><button type="button" class="${session.missionId ? '' : 'is-warn'}" data-action="_statsEditMission" data-scope="${_esc(session.key)}">${session.missionId ? 'Modifier' : 'Relier'}</button>${_statsIndex.parts(session.key).length > 1
        ? `<button type="button" data-action="_statsSplitSession" data-scope="${_esc(session.key)}">Dissocier</button>`
        : `<button type="button" class="is-icon is-danger" data-action="_statsDelDate" data-scope="${_esc(session.key)}" title="Supprimer les statistiques de cette séance" aria-label="Supprimer les statistiques de cette séance">⌫</button>`}</td>
    </tr>`;
  };
  const charRow = ([id, statsChar]) => {
    const name = _statsCharacterName(id, statsChar.name);
    const char = _statsCharacterById(id) || { id, nom: name };
    const played = attendance.get(id) || [];
    const last = played[0];
    const player = char.ownerPseudo || char.joueur || char.player || statsChar.player || '—';
    const hidden = _statsHiddenChars.has(id);
    const dead = _statsIsDeadChar(id);
    return `<tr data-review="${!rosterIds.has(id)}" class="${hidden ? 'is-hidden-char' : ''}">
      <td class="stats-data-character">${characterAvatarHtml(char, { size: 32 })}<b>${dead ? 'Mort · ' : ''}${_esc(name)}</b>${hidden ? '<span class="stats-data-state is-muted">masqué</span>' : ''}</td>
      <td>${_esc(player)}</td><td>${played.length}<span class="stats-data-unit"> séance${played.length > 1 ? 's' : ''}</span></td><td>${last ? _esc(_statsSessionDateParts(last).long) : '—'}</td>
      <td>${rosterIds.has(id) ? '<span class="stats-data-state is-ok">En jeu</span>' : '<span class="stats-data-state is-warn">Hors effectif</span>'}</td>
      <td class="stats-data-actions"><button type="button" data-action="_statsToggleHideChar" data-id="${_esc(id)}" title="${hidden ? 'Réafficher dans les statistiques' : 'Masquer de toutes les vues de stats'}">${hidden ? 'Afficher' : 'Masquer'}</button><button type="button" data-action="_statsCharDates" data-id="${_esc(id)}">Séances</button><button type="button" class="is-icon is-danger" data-action="_statsDelChar" data-id="${_esc(id)}" data-name="${_esc(name)}" title="Supprimer ses statistiques" aria-label="Supprimer ses statistiques">⌫</button></td>
    </tr>`;
  };
  const rawGroup = (title, entries) => `<section><h4>${title}</h4>${entries.map(([label, value]) => `<p><span>${label}</span><b>${Number(value || 0).toLocaleString('fr-FR')}</b></p>`).join('')}</section>`;
  const search = (label, placeholder) => `<div class="stx-session-tools">
    <label class="stx-search"><svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-search"/></svg>
      <input type="search" data-input="_statsAuditSearch" placeholder="${placeholder}" aria-label="${placeholder}">
    </label><label class="stx-check"><input type="checkbox" data-change="_statsAuditSearch">${label}</label>
    <small role="status" class="stx-audit-count"></small>
  </div>`;
  return `<section class="stats-v2-section stats-v2-data">
    <header class="stx-heading"><h2>Données de la campagne</h2><span class="stx-definition">MJ uniquement · personnages masqués inclus</span></header>
    <div class="stx-audit-index">
      <button type="button" data-action="_statsAuditJump" data-block="dates">
        <b>${pending.length}</b><span>${pending.length > 1 ? 'Séances à relier' : 'Séance à relier'}</span><small>Sur ${plural(sessionModels.length,'séance')} →</small>
      </button>
      <button type="button" data-action="_statsAuditJump" data-block="chars">
        <b>${outsideRoster.length}</b><span>Hors effectif</span><small>Sur ${plural(tracked.length,'personnage')} →</small>
      </button>
      <div><b>${totalRolls ? (100 * detailed / totalRolls).toLocaleString('fr-FR',{maximumFractionDigits:1}) + ' %' : '—'}</b>
        <span>d20 naturels connus</span><small>${detailed.toLocaleString('fr-FR')} sur ${plural(totalRolls,'jet')}</small></div>
    </div>
    ${rollAudit(audited, sessionModels)}
    ${_statsHistoryAvailable ? `<section class="stx-history">
      <div><h3>Historique VTT non indexé</h3><p>Les compteurs sont disponibles. Pour retrouver les anciennes faces et vérifier les impacts, le MJ peut analyser le journal une fois. Cette lecture peut être volumineuse.</p></div>
      <button type="button" data-action="_statsBuildHistory">Compléter l’historique…</button>
    </section>` : ''}
    <section class="stats-v2-data-card" data-audit="dates"><header><div><h3>Séances enregistrées</h3></div><small>${plural(sessionModels.length, 'séance')} · par date décroissante</small></header>${search('À relier uniquement', 'Date, mission ou groupe')}<div class="stats-tbl-wrap"><table class="stats-tbl stats-data-table"><thead><tr><th>Séance</th><th>Mission · groupe</th><th>Participants</th><th>Correction</th><th>Actions</th></tr></thead><tbody>${sessionModels.map(sessionRow).join('') || '<tr><td colspan="5" class="stats-tbl-z">Aucune séance enregistrée.</td></tr>'}</tbody></table></div></section>
    <section class="stats-v2-data-card" data-audit="chars"><header><div><h3>Personnages suivis</h3></div><small>Masquer retire un personnage de toutes les vues (liste, MVP, classements) sans effacer ses données — réversible. Supprimer efface ses statistiques, jamais le personnage.${hiddenCount ? ` · <b>${plural(hiddenCount, 'masqué')}</b>` : ''}</small></header>${hideTools}${search('Hors effectif uniquement', 'Personnage ou joueur')}<div class="stats-tbl-wrap"><table class="stats-tbl stats-data-table"><thead><tr><th>Personnage</th><th>Joueur</th><th>Séances</th><th>Dernière séance</th><th>État</th><th></th></tr></thead><tbody>${tracked.map(charRow).join('') || '<tr><td colspan="6" class="stats-tbl-z">Aucun personnage suivi.</td></tr>'}</tbody></table></div></section>
    <details class="stats-v2-raw"><summary><span>⌄</span><b>Totaux de contrôle</b><small>· toute la campagne</small></summary><div class="stats-v2-raw-grid">${rawGroup('Combat', [['Attaques', aggregate.combat.attacks], ['Touches', aggregate.combat.hits], ['Dégâts infligés', aggregate.combat.dmgDealt], ['KO infligés', aggregate.combat.kosDealt], ['Dégâts subis', aggregate.combat.dmgTaken], ['Chutes à 0 PV', aggregate.combat.kosTaken]])}${rawGroup('Magie & soutien', [['Sorts lancés', aggregate.combat.spellsCast], ['Soutiens', aggregate.combat.supportSpells], ['Contrôles', aggregate.combat.controlSpells], ['PM dépensés', aggregate.combat.pmSpent], ['Soin prodigué', aggregate.combat.heal]])}${rawGroup('Compétences & RP', [['Jets de compétence', aggregate.skills.rolls], ['Critiques', aggregate.skills.crits], ['Échecs critiques', aggregate.skills.fumbles], ['Sauvegardes', aggregate.actionAverages.saveRolls || 0], ['d20 connus', detailed], ['Personnages', tracked.length], ['Séances', sessionKeys.length]])}</div></details>
    ${tracked.length || sessionKeys.length ? `<section class="stats-v2-danger"><div><span>Zone de danger</span><h3>Effacer toutes les statistiques</h3><p>Efface les statistiques de <b>${plural(tracked.length, 'personnage')}</b> sur <b>${plural(sessionKeys.length, 'séance')}</b>. Les personnages, missions, groupes et scènes VTT sont conservés.</p></div><button type="button" data-action="_statsResetAsk">Tout effacer…</button></section>` : ''}
  </section>`;
}

// Seul le panneau de lecture change en naviguant entre les personnages.
// Le dossier vit au-dessus de la vue depuis laquelle on l'a ouvert.
// Les flèches suivent les lignes visibles, dans l'ordre de cette liste.
const _statsRankData = new WeakMap();
let _statsDrawerSource = null;

function _statsVisiblePlayerIds() {
  const section = _statsDrawerSource?.closest('.stx-ties,.stats-trophy-who,.stx-session-sheet,.stx-leaders,.stg-compare,.stg-breakdown,.stg-map,.stx-samples,details');
  if (section) return [...new Set([...section.querySelectorAll('[data-action="_statsInspectRolls"]')].map(btn => btn.dataset.id))];
  return [...document.querySelectorAll('#stats-root .stats-v2-character-row:not([hidden]) [data-action="_statsDrawerOpen"]')].map(button => button.dataset.id);
}

function _statsOpenDossier(button, tab) {
  _statsDrawerSource = button;
  _statsDrawerId = button.dataset.id;
  _statsDrawerTab = tab;
  _statsDisplayDrawer();
}

function _statsDisplayDrawer(focus = 'nav .on') {
  const panel = document.querySelector('#stats-root .stats-profile-panel');
  const data = panel && _statsRankData.get(panel);
  if (!data) return;
  panel.innerHTML = _statsDrawerId ? _statsDrawerV2Html(data.rows) : '';
  _statsFocusDrawer(panel, focus);
}

function _statsFocusDrawer(panel, focus) {
  const single = _statsVisiblePlayerIds().length <= 1;
  for (const step of panel.querySelectorAll('[data-step]')) step.disabled = single;
  panel.querySelector(focus)?.focus({ preventScroll:true });
}

function _statsCloseDrawer() {
  const id = _statsDrawerId;
  _statsDrawerId = '';
  _statsDisplayDrawer();
  const source = _statsDrawerSource?.isConnected ? _statsDrawerSource
    : document.querySelector(`#stats-root :is([data-action="_statsDrawerOpen"],[data-action="_statsInspectRolls"])[data-id="${CSS.escape(id)}"]`);
  _statsDrawerSource = null;
  source?.focus({ preventScroll:true });
}

function _statsStepDrawer(step) {
  const ids = _statsVisiblePlayerIds();
  const current = ids.indexOf(_statsDrawerId);
  if (current < 0 || ids.length < 2) return;
  _statsDrawerId = ids[(current + step + ids.length) % ids.length];
  _statsDisplayDrawer(`[data-step="${step}"]`);
}

function _statsDrawerV2Html(rows) {
  const row = rows.find(item => item.id === _statsDrawerId);
  if (!row) return '';
  return playerDossier({
    row, rows, tab:_statsDrawerTab, avatar:_statsAvatar,
    compareId:_statsCompareSelection.players?.find(id => id && id !== row.id),
    session:key => {
      const current = _statsRowsFor([key]).find(item => item.id === row.id);
      if (!current) return null;
      const title = [_statsMissionOf(key) || 'Séance sans mission', _statsGroupOf(key)].filter(Boolean).join(' · ');
      return { title, date:_statsSessionLabel(key), row:current };
    },
  });
}

// Rendu complet de la page pour un scope (réutilisé au changement de séance).
function _statsRender(scope, { root = document.getElementById('stats-root'), bind = true, mvp = mvpSelection(_statsMvpModel) } = {}) {
  scope = _statsIndex.primary(scope);
  _statsScope = scope || null;
  if (!root) return;
  if (bind) _statsCaptureDrawerState(root);
  // Scope : null (campagne) · 'YYYY-MM-DD' (une séance) · 'mission:{id}' (mission entière).
  const isAct = typeof scope === 'string' && scope.startsWith('act:');
  const isMission = typeof scope === 'string' && scope.startsWith('mission:');
  const actKey = isAct ? scope.slice(4) : '';
  const missionId = isMission ? scope.slice(8) : '';
  const dateKey   = (scope && !isMission && !isAct) ? scope : null;
  const missions  = _statsMissionList();
  const acts = _statsActList(missions);
  const allDates = _statsAllSessionKeys();

  // Sélecteur hiérarchique : campagne/mission d'abord, séances ensuite.
  const currentSession = dateKey ? (_statsData?.sessions?.[dateKey] || {}) : null;
  const selectedMissionId = missionId || currentSession?.missionId || '';
  const selectedMission = selectedMissionId ? missions.find(m => m.id === selectedMissionId) : null;
  const selectedAct = acts.find(a => isAct ? a.key === actKey : selectedMissionId && a.missions.some(m => m.id === selectedMissionId));
  const missionName = isMission ? (selectedMission?.name || 'Mission') : '';
  const selectedMissionDates = selectedMissionId
    ? allDates.filter(key => _statsSessionEntry(key).missionId === selectedMissionId) : [];
  const selectedActDates = selectedAct?.dates || [];
  const sel = _statsPlayerSel;
  const { candidates, grouped, sessions:orderedKeys, scope:scopeDates } = statsPeriod({
    keys:allDates, dates:dateKey ? [dateKey] : isMission ? selectedMissionDates : isAct ? selectedActDates : null,
    groups:_statsGroupSel, groupOf:_statsGroupKeyOf, players:sel, rowsFor:key => _statsRowsFor([key]),
  });
  const groupOptions = _statsGroupOptionsForDates(candidates);
  const allRows = _statsRowsFor(scopeDates);
  const rows = sel?.size ? allRows.filter(row => sel.has(row.id)) : allRows;
  _statsScopeRows = rows; // mémorisé pour le sélecteur de MVP manuel (hors rendu)
  _statsViewKeys = orderedKeys;
  const renderOverview = _statsTab === 'summary';
  const renderSessions = _statsTab === 'sessions';
  const renderRanking = _statsTab === 'characters';
  const renderRolls = _statsTab === 'dice';
  const renderAudit = _statsTab === 'data' && STATE.isAdmin;
  const comparableAggregate = (entry) => {
    const trackedDates = entry.dates.filter(d => {
      const dateRows = _statsRowsFor([d]);
      const filteredRows = (sel && sel.size) ? dateRows.filter(r => sel.has(r.id)) : dateRows;
      return filteredRows.length > 0;
    });
    const rawRows = _statsRowsFor(trackedDates);
    const comparedRows = (sel && sel.size) ? rawRows.filter(r => sel.has(r.id)) : rawRows;
    return {
      ...entry,
      count: trackedDates.length,
      totalSessions: entry.dates.length,
      trackedDates,
      rows: comparedRows,
      ..._statsAggregateRows(comparedRows),
      active: trackedDates.length > 0,
    };
  };
  const groupCompareOptions = isMission && groupOptions.length > 1
    ? groupOptions.filter(g => !_statsGroupSel?.size || _statsGroupSel.has(g.key))
    : [];
  const groupCompare = groupCompareOptions.map(comparableAggregate).filter(g => g.active);

  const unlinkedDates = _statsUnlinkedDates(allDates);
  // Deux groupes homonymes peuvent jouer la même mission : ne pas confondre
  // leurs identifiants. Le nom seul n'est utilisé que pour les anciens journaux.
  const availableGroups = _statsGroupOptionsForDates(allDates);
  const scopeGroups = new Map(groupOptions.map(g => [g.key, g]));
  const shortcuts = availableGroups.filter(g => scopeGroups.has(g.key) || _statsGroupSel?.has(g.key));
  const groupName = group => {
    if (!availableGroups.some(other => other.key !== group.key && _norm(other.label) === _norm(group.label))) return group.label;
    const latest = group.dates[0];
    return `${group.label} · ${_statsMissionOf(latest) || 'Sans mission'} · ${_statsSessionLabel(latest, { short:true })}`;
  };
  const groupScopeText = shortcuts.filter(g => _statsGroupSel?.has(g.key)).map(groupName).join(', ');

  const shareBtn = rows.length ? `<button type="button" class="stats-share-btn" data-action="_statsShare" aria-label="Partager les statistiques" title="Préparer un récapitulatif à partager"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v13"/></svg><span>Partager</span></button>` : '';
  const toolsBar = shareBtn ? `<div class="stats-tools" role="group" aria-label="Actions sur les statistiques">${shareBtn}</div>` : '';
  // ── Barre sticky (refonte) : périmètre 3 selects + popover joueurs + onglets ──
  const sessionOpts = (selectedMissionId ? selectedMissionDates : isAct ? candidates : allDates)
    .filter(key => !_statsGroupSel?.size || _statsGroupSel.has(_statsGroupKeyOf(key)));
  const _scOpt = (v, l, cur) => `<option value="${_esc(v)}"${v === cur ? ' selected' : ''}>${_esc(l)}</option>`;
  const rangeLabel = dateKey ? _statsSessionLabel(dateKey, { short:true })
    : selectedMission?.name || selectedAct?.label || 'Campagne';
  const scopeBar = `<button type="button" class="stats-range-toggle" aria-expanded="false" aria-controls="stats-scope" data-action="_statsRange">
    <span>${_esc(rangeLabel)}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9l7 7 7-7"/></svg>
  </button><nav class="stats-scope stats-breadcrumb" id="stats-scope" aria-label="Périmètre statistique">
    <button type="button" class="stats-crumb-home${!scope ? ' on' : ''}" data-action="_statsSetScope" data-scope="" title="Toutes les périodes">Campagne</button>
    <label class="stats-sc${selectedAct ? ' on' : ''}"><small>Acte</small>
      <select aria-label="Acte" data-change="_statsSetScopeSel" data-level="act">
        ${_scOpt('', 'Tous les actes', selectedAct ? selectedAct.key : '')}
        ${acts.map(a => _scOpt(a.key, a.label, selectedAct ? selectedAct.key : '')).join('')}
      </select></label><i>›</i>
    <div class="stats-pop stats-msn${_statsMissionPopOpen ? ' open' : ''}">
      <button type="button" class="stats-sc stats-sc--btn${selectedMissionId ? ' on' : ''}" aria-expanded="${_statsMissionPopOpen}" data-action="_statsMissionPop">
        <small>Mission</small>
        <span class="stats-msn-cur">${selectedMission ? `${_statsMissionArtHtml(selectedMission, 22)}<span>${_esc(selectedMission.name)}</span>` : '<span>Toutes les missions</span>'}<i class="stats-msn-caret">▾</i></span>
      </button>
      <div class="stats-pop-menu stats-msn-menu">
        ${acts.reduce((n, act) => n + act.missions.length, 0) > 6 ? '<input type="search" class="stats-filter-query" aria-label="Chercher une mission" placeholder="Chercher une mission…"><p class="stats-filter-empty" hidden>Aucune mission trouvée.</p>' : ''}
        <button type="button" class="stats-msn-item${!selectedMissionId ? ' on' : ''}" data-action="_statsScopeMission" data-id="" data-act="${_esc(selectedAct?.key || '')}"><span>Toutes les missions</span></button>
        ${acts.map(a => `<div class="stats-msn-act">${_esc(a.label)}</div>${a.missions.map(m => `<button type="button" class="stats-msn-item${m.id === selectedMissionId ? ' on' : ''}" data-action="_statsScopeMission" data-id="${_esc(m.id)}" data-filter-name="${_esc(m.name)}">${_statsMissionArtHtml(m, 30)}<span>${_esc(m.name)}</span></button>`).join('')}`).join('')}
      </div>
    </div><i>›</i>
    <label class="stats-sc${dateKey ? ' on' : ''}"><small>Séance</small>
      <select aria-label="Séance" data-change="_statsSetScopeSel" data-level="session" data-mission="${_esc(selectedMissionId || '')}" data-act="${isAct ? _esc(actKey) : ''}">
        ${_scOpt('', 'Toutes les séances', dateKey || '')}
        ${sessionOpts.map(d => _scOpt(d, `${_statsSessionLabel(d, { short: true })}${_statsGroupOf(d) ? ' · ' + _statsGroupOf(d) : ''}`, dateKey || '')).join('')}
      </select></label>
  </nav>`;
  const groupFiltered = !!_statsGroupSel?.size;
  const popRows = scopeDates && sel?.size ? _statsRowsFor(grouped) : allRows;
  const missing = sel?.size ? _statsRowsFor(null).filter(r => sel.has(r.id) && !popRows.some(p => p.id === r.id)) : [];
  const mineIds = STATE.isAdmin ? [] : getControlledCharacters(STATE.characters || [], STATE.user?.uid).map(char => char.id).filter(id => popRows.some(row => row.id === id));
  const mineShortcutActive = !!sel?.size && mineIds.length === sel.size && mineIds.every(id => sel.has(id));
  const selectedRows = sel?.size ? [...popRows, ...missing].filter(row => sel.has(row.id)) : popRows;
  const playerFilterLabel = !sel?.size ? groupScopeText || 'Personnages' : mineShortcutActive ? 'Mes personnages' : sel.size === 1 ? selectedRows[0]?.name || '1 personnage' : plural(sel.size, 'personnage');
  const groupList = shortcuts.length && (!dateKey || groupFiltered) ? `<div class="stats-pop-section-title"><span>Groupes</span><small>Par séance</small></div>
    <div class="stx-group-list">
      ${shortcuts.map(group => `<button type="button" class="stats-pop-item${_statsGroupSel?.has(group.key) ? ' on' : ''}" data-action="_statsToggleGroup"
        data-group-key="${_esc(group.key)}" aria-pressed="${!!_statsGroupSel?.has(group.key)}">
        <span>${_esc(groupName(group))}</span><small>${plural(scopeGroups.get(group.key)?.count || 0, 'séance')}</small><i class="stats-player-check"></i>
      </button>`).join('')}
    </div>` : '';
  const playersPop = popRows.length || groupFiltered || sel?.size ? `<div class="stats-pop${_statsPopOpen ? ' open' : ''}">
    <button type="button" class="stats-pill${sel?.size || groupFiltered ? ' on' : ''}" aria-expanded="${_statsPopOpen}" aria-label="Personnages et groupes : ${_esc(playerFilterLabel)}" data-action="_statsPlayersPop">
      <span class="stats-avstack">${selectedRows.slice(0, 3).map(r => _statsAvatar(r.id, r.name, 20)).join('')}</span>
      <span>${_esc(playerFilterLabel)}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
    </button>
    <div class="stats-pop-menu stats-players-menu">
      <div class="stats-player-shortcuts">
        <button type="button" class="${!sel?.size && !groupFiltered ? 'on' : ''}" data-action="_statsPlayerShortcut" data-kind="all">Tous</button>
        ${mineIds.length ? `<button type="button" class="${mineShortcutActive ? 'on' : ''}" data-action="_statsPlayerShortcut" data-kind="mine" data-ids="${_esc(mineIds.join(','))}">Mes personnages</button>` : ''}
        ${groupFiltered ? '<button type="button" data-action="_statsToggleGroup" data-group-key="__all">Tous les groupes</button>' : ''}
      </div>
      ${groupList}
      <div class="stats-pop-section-title stats-pop-section-title--list"><span>Personnages</span><b>${popRows.length}</b>${sel?.size ? '<button type="button" data-action="_statsPlayerShortcut" data-kind="players">Réinitialiser</button>' : ''}</div>
      ${popRows.length > 6 ? '<input type="search" class="stats-filter-query" aria-label="Chercher un personnage" placeholder="Chercher un personnage…"><p class="stats-filter-empty" hidden>Aucun personnage trouvé.</p>' : ''}
      <div class="stats-pop-list">${[...missing, ...popRows].map(r => `<button type="button" class="stats-pop-item${sel?.has(r.id) ? ' on' : ''}" data-action="_statsTogglePlayer" data-id="${_esc(r.id)}" data-filter-name="${_esc(r.name)}" aria-pressed="${!!sel?.has(r.id)}">${_statsAvatar(r.id, r.name, 24)}<span>${_esc(r.name)}</span>${missing.includes(r) ? '<small>Hors sélection</small>' : ''}<i class="stats-player-check"></i></button>`).join('')}</div>
    </div>
  </div>` : '';
  const tabDefs = [['summary', 'Résumé'], ['sessions', 'Séances'], ['characters', 'Personnages'], ['combat', 'Combat'], ['dice', 'Jets'], ...(STATE.isAdmin ? [['data', 'Données'], ['activity', 'Activité']] : [])];

  const tabCounts = { sessions: orderedKeys.length, characters: rows.length, data: unlinkedDates.length };
  const tabsBar = `<div class="stats-tabs">${tabDefs.map(([k, l]) => `<button type="button" class="stats-tab${_statsTab === k ? ' on' : ''}" data-action="_statsSetTab" aria-pressed="${_statsTab === k}" data-tab="${k}" data-nav-page="statistiques" data-nav-sub="${k}">${l}${tabCounts[k] ? `<span class="stats-tab-cnt">${tabCounts[k]}</span>` : ''}</button>`).join('')}</div>`;
  const activityTab = _statsTab === 'activity' && STATE.isAdmin;
  const showFilters = !activityTab && !renderAudit;
  const filtered = scope || sel?.size || groupFiltered;
  const reset = filtered ? `<button type="button" class="stx-clear" data-action="_statsResetFilters" title="Effacer tous les filtres" aria-label="Effacer tous les filtres">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 4v6h6M4 10a8 8 0 1 1 1 7"/></svg>
  </button>` : '';
  const controls = `<div class="stats-topbar stats-topbar-v2"><div class="stats-topbar-in">
    <div class="stx-nav">${tabsBar}${showFilters ? toolsBar : ''}</div>
    ${showFilters ? `<div class="stats-topbar-row">${scopeBar}${playersPop}${reset}</div>` : ''}
  </div></div>`;

  if (activityTab) {
    root.innerHTML = `${controls}<div class="stats-wrap"><div class="stats-views"><div class="stats-view on" data-view="activity"><div id="stats-activity-root"></div></div></div></div>`;
    if (bind) {
      _statsBindRenderedInteractions(root);
      import('./stats-activity.js')
        .then(m => { const host = root.querySelector('#stats-activity-root'); if (host) m.mountStatsActivity(host); })
        .catch(e => console.warn('[stats] onglet Activité indisponible', e?.message || e));
    }
    return;
  }

  if (renderAudit) {
    root.innerHTML = `${controls}<div class="stats-wrap"><div class="stats-views"><div class="stats-view on" data-view="data">${_statsDataV2Html(allDates)}</div></div></div>`;
    if (bind) _statsBindRenderedInteractions(root);
    return;
  }
  if (!rows.length) {
    _statsCurrentReport = null;
    const why = (sel && sel.size) ? 'les joueurs ciblés'
      : groupFiltered ? `le groupe ${groupScopeText}`
      : dateKey ? `la séance du ${_statsSessionLabel(dateKey)}`
      : isMission ? `la mission « ${missionName} »` : 'le moment';
    root.innerHTML = `${controls}<div class="stats-empty">Aucune statistique pour ${_esc(why)}.
      ${sel || scope || groupFiltered ? '<button type="button" class="stats-share-btn" data-action="_statsResetFilters">Revenir à la campagne</button>' : '<span>Les premières actions des personnages sur la table apparaîtront ici.</span>'}</div>`;
    if (bind) _statsBindRenderedInteractions(root);
    return;
  }

  // Agrégats du scope
  const aggregate = _statsAggregateRows(rows);
  const tallyWithContributors = (itemsOf) => {
    const map = new Map();
    rows.forEach(r => itemsOf(r).forEach(item => {
      if (!item?.n || !item.c) return;
      const cur = map.get(item.n) || { n: item.n, c: 0, byPlayer: new Map() };
      cur.c += item.c;
      cur.byPlayer.set(r.id, (cur.byPlayer.get(r.id) || 0) + item.c);
      map.set(item.n, cur);
    }));
    return [...map.values()].sort((a, b) => b.c - a.c).map(item => {
      const contributors = [...item.byPlayer.entries()].sort((a, b) => b[1] - a[1]).map(([id, count]) => {
        const row = rows.find(r => r.id === id);
        return row ? { id: row.id, name: row.name, count } : null;
      }).filter(Boolean);
      return { n: item.n, c: item.c, contributors, contributor: contributors[0] || null };
    });
  };
  const spellTally = tallyWithContributors(r => r.spells);
  const emoteTally = tallyWithContributors(r => r.emotes);

  const metricLeaders = key => topStatTies(rows, row => row.combat[key]);
  const dmgLeaders = metricLeaders('dmgDealt');
  const koLeaders = metricLeaders('kosDealt');
  const healLeaders = metricLeaders('heal');
  const bigHitLeaders = metricLeaders('biggestHit');
  const tankLeaders = metricLeaders('dmgTaken');
  const parryLeaders = metricLeaders('attacksAvoided');
  const mageLeaders = metricLeaders('spellsCast');
  const hitLeaders = topStatTies(
    rows.filter(row => row.combat.attacks >= 3).map(row => ({ ...row, hr: 100 * row.combat.hits / row.combat.attacks })),
    row => row.hr,
  );
  const critLeaders = topStatTies(rows, row => row.actionAverages?.crits || 0);
  const fumbleLeaders = topStatTies(rows, row => row.actionAverages?.fumbles || 0);
  const luckLeaders = topStatTies(rows
    .filter(row => (row.actionAverages?.trackedRolls || 0) >= (dateKey ? 6 : 25))
    .map(row => ({ ...row, luckAverage: row.actionAverages?.naturalAvg || 0 })), row => row.luckAverage);
  const emoteLeaders = topStatTies(rows, row => row.emoteTotal);
  const rollLeaders = topStatTies(rows, row => row.actionAverages.rolls);
  // Les références sont calculées une seule fois pour toute la vue et ne
  // changent pas avec les filtres de groupe ou de personnage.
  const calibrationRows = allDates.length ? allDates.flatMap(key => _statsRowsFor([key])) : allRows;
  const references = calibrateReferences(calibrationRows);
  // Le filtre de personnages masque les autres candidats, sans rendre
  // éligibles les débutants en faisant disparaître les missions des autres.
  const mvpSessions = _statsSessionModels(grouped);
  const sessionModels = withIds(mvpSessions, sel);
  const mvpScores = scoreMvpView({
    rows:mvpSessions.length === 1 ? mvpSessions[0].rows : popRows,
    sessionRows:mvpSessions.length > 1 ? mvpSessions : [], visibleIds:sel, references,
  });
  const rowsById = new Map(rows.map(row => [row.id, row]));
  const scoredById = new Map(mvpScores.map(item => [item.id,item]));
  const impactRows = rows.map(row => {
    const result = scoredById.get(row.id);
    return { ...row, impact:result?.score ?? null, impactEligible:!!result?.eligible };
  });
  const mvpPool = mvpCandidates(mvpScores);
  const topImpact = mvpPool[0]?.score || 0;
  const mvps = mvpPool.filter(row => row.score === topImpact);
  // Award : renvoie { html, txt } pour mutualiser affichage et export.
  const awards = [];
  let awardTotal = 0;
  // Carte-trophée : tous les premiers ex æquo partagent la distinction.
  const award = (id, lbl, winnerRows, val, col) => {
    const winners = (Array.isArray(winnerRows) ? winnerRows : [winnerRows]).filter(row => row?.name);
    if (!winners.length) return '';
    awardTotal += 1;
    if (_statsHiddenAwards.has(id)) return '';
    awards.push(`${lbl} : ${winners.map(row => row.name).join(' & ')} (${val})`);
    // Valeur = nombre mis en avant + unité discrète (ex. « 23 dmg »).
    const vm = String(val ?? '').trim().match(/^([\d.,]+\s*%?)\s*(.*)$/);
    const vNum = vm ? vm[1] : String(val ?? '');
    const vUnit = vm ? vm[2] : '';
    const names = winners.map(row => `<button type="button" class="stats-trophy-person" data-action="_statsInspectRolls" data-tab="profile" data-id="${_esc(row.id)}" title="${_esc(row.name)}">
      ${_statsAvatar(row.id,row.name,24)}<span>${_esc(row.name)}</span></button>`).join('');
    const crew = winners.length <= 2 ? `<div class="stats-trophy-who">${names}</div>`
      : `<details class="stx-ties" data-award="${id}">
        <summary><span>${winners.slice(0,3).map(row => _statsAvatar(row.id,row.name,22)).join('')}</span>${winners.length} ex æquo</summary>
        <div class="stats-trophy-who">${names}</div>
      </details>`;
    return `<div class="stats-trophy" style="--tc:${col}">
      <div class="stats-trophy-body">
        <span class="stats-trophy-lbl">${lbl}</span>${crew}
      </div>
      <span class="stats-trophy-val"><b>${_esc(vNum)}</b>${vUnit ? `<small>${_esc(vUnit)}</small>` : ''}</span>
    </div>`;
  };


  const awardCards = [
    award('dmg', 'Dégâts cumulés', dmgLeaders.winners, `${dmgLeaders.value} dégâts`, '#f4c430'),
    award('bigHit', 'Plus gros coup', bigHitLeaders.winners, `${bigHitLeaders.value} dégâts`, '#ff8b6b'),
    award('hitRate', 'Main sûre', hitLeaders.winners, `${hitLeaders.value.toLocaleString('fr-FR',{ maximumFractionDigits:1 })} %`, '#22c38e'),
    award('ko', 'Bourreau', koLeaders.winners, `${koLeaders.value} KO`, '#ef4444'),
    award('heal', 'Ange gardien', healLeaders.winners, `${healLeaders.value} PV`, '#4fd3a6'),
    award('mage', 'Sorts lancés', mageLeaders.winners, `${mageLeaders.value} sorts`, '#bca0ff'),
    award('tank', 'L’Increvable', tankLeaders.winners, `${tankLeaders.value} dégâts`, '#9aa0aa'),
    award('parry', 'Le Rempart', parryLeaders.winners, `${plural(parryLeaders.value, 'évitée')}`, '#76a9ff'),
    award('emotes', 'Émotes envoyées', emoteLeaders.winners, `${emoteLeaders.value} émotes`, '#4f8cff'),
    award('rolls', 'Jets de dés', rollLeaders.winners, `${rollLeaders.value} jets`, '#7fb0ff'),
    award('crit', 'Béni des dés', critLeaders.winners, `${plural(critLeaders.value, 'critique')}`, '#f4c430'),
    award('luck', 'Meilleur d20 moyen', luckLeaders.winners, luckLeaders.value ? `${Number(luckLeaders.value).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} moy. d20` : '', '#31d2a0'),
    award('fumble', 'Échecs critiques', fumbleLeaders.winners, `${plural(fumbleLeaders.value, 'échec')}`, '#ff6b6b'),
  ].filter(Boolean);
  const awardsHtml = awardCards.join('');

  // Récap texte (export) — construit à partir du scope courant.
  const contextLabel = dateKey ? `séance du ${_statsSessionLabel(dateKey)}`
    : isAct && selectedAct ? `acte « ${selectedAct.label} »`
    : isMission ? `mission « ${missionName} »` : 'toute la campagne';
  const scopeLabel = [contextLabel, groupScopeText, sel?.size && rows.map(r => r.name).join(', ')].filter(Boolean).join(' · ');
  const _mvpOverrideRow = _statsWholeScope() ? rowsById.get(_statsMvpOverrides[_statsMvpScopeKey()]) : null;
  const sharedMvp = _mvpOverrideRow ? { ids:[_mvpOverrideRow.id], name:_mvpOverrideRow.name, chosen:true }
    : mvps.length ? { ids:mvps.map(row => row.id), name:mvps.map(row => row.name).join(' & '), score:topImpact } : null;
  _statsCurrentReport = { rows:impactRows, aggregate, scopeLabel, mvp:sharedMvp, awards, groups:groupCompare };


  const awardScope = !_statsWholeScope() ? 'la sélection'
    : dateKey ? 'la séance' : isMission ? 'la mission' : isAct ? 'l’acte' : 'la campagne';
  const scopeIdentity = JSON.stringify([_statsAdventureId,_statsScope,[...(_statsPlayerSel || [])],[...(_statsGroupSel || [])]]);
  const selection = mvp?.identity === scopeIdentity ? mvp : null;
  _statsMvpModel = renderOverview ? {
    rows, avatar:_statsAvatar, scores:mvpScores, references, winners:mvps, chosen:_mvpOverrideRow, scope:awardScope,
    admin:STATE.isAdmin && _statsWholeScope() && rows.length, legacy:!mvpSessions.length, identity:scopeIdentity, selection,
  } : null;
  const mvpSec = renderOverview ? mvpPanel(_statsMvpModel) : '';
  const chronoSessions = sessionModels.slice().reverse().map(session => ({ ...session, agg:_statsAggregateRows(session.rows) }));
  const averagesHtml = renderRolls ? rollView({
    rows, aggregate, kind:_statsDiceKind, sort:_statsRollSort, avatar:_statsAvatar,
    chart:_statsRollChart, timeline:rollTimeline(chronoSessions,_statsDiceKind),
    matrix:['skills','all'].includes(_statsDiceKind) ? printMatrix(rows,aggregate,_statsAvatar) : '',
  }) : '';
  const evoKey = _STATS_METRICS[_statsEvoMetric] ? _statsEvoMetric
    : ['dmgDealt', 'heal', 'rolls', 'dmgTaken', 'kosDealt', 'kosTaken'].find(key => metricValue(aggregate, key) > 0) || 'dmgDealt';
  const evoM = _STATS_METRICS[evoKey];
  const evolution = chronoSessions.length > 1 ? campaignPlot({
    sessions:chronoSessions, aggregate, key:evoKey, labels:_STATS_METRICS,
    perParticipant:_statsEvolutionMode === 'participant', alone:_statsPlotAlone,
    select:_statsMetricSelect(evoKey, '_statsEvoMetric'),
  }) : '';


  // ── Tableau de classement triable (refonte, étape 3) ──
  // Colonnes : accès à la donnée + couleur de métrique. La colonne triée reçoit
  // une barre-dans-cellule proportionnelle au max de la colonne.
  const rankDir = _statsRankSort.dir === 1 ? 1 : -1;
  const ranking = (players, keys) => statsRanking({
    rows:players, labels:_STATS_METRICS, sort:_statsRankSort,
    sessions:keys.map(key => ({ key, rows:_statsRowsFor([key]) })),
    perSession:_statsRankMode === 'session',
  });
  const { metrics:rankChoices, cols:rankCols, key:rankSortKey, items:rankRows, max:rankMax } = ranking(impactRows, orderedKeys);
  const rankCell = (r, key) => {
    const v = r.values[key];
    const label = v == null ? '—' : v.toLocaleString('fr-FR') + (key === 'hitRate' ? ' %' : '');
    const pending = key === 'impact' && v != null && !r.impactEligible ? '<sup title="Impact provisoire"> *</sup>' : '';
    if (key !== rankSortKey) return `<td${!v ? ' class="stats-tbl-z"' : ''}>${label}${pending}</td>`;
    if (v == null) return '<td class="on stats-tbl-z">—</td>';
    return `<td class="on"><span class="stats-cellbar" style="--mc:var(--action)"><i style="width:${100 * v / rankMax}%"></i><b>${label}${pending}</b></span></td>`;
  };
  const rankTh = (key, label) => `<th scope="col" class="stats-th-sort${key === rankSortKey ? ' on' : ''}" aria-sort="${key !== rankSortKey ? 'none' : rankDir === -1 ? 'descending' : 'ascending'}"><button type="button" data-action="_statsSortRank" data-key="${key}">${label}${key === rankSortKey ? `<span class="stats-th-arw" aria-hidden="true">${rankDir === -1 ? '↓' : '↑'}</span>` : ''}</button></th>`;
  const rankQuery = renderRanking ? root.querySelector('[data-input="_statsCharacterSearch"]')?.value || '' : '';
  const rankChoice = `<label class="stats-rank-choice">Classement par
    <select data-change="_statsSortRank">${rankChoices.map(([key, label]) => `<option value="${key}"${key === rankSortKey ? ' selected' : ''}>${label}</option>`).join('')}</select>
    <button type="button" class="stx-reverse" data-action="_statsSortRank" data-key="${rankSortKey}" aria-label="Inverser le tri" title="Inverser le tri">${rankDir === -1 ? '↓' : '↑'}</button>
  </label>`;
  const myId = !STATE.isAdmin && renderRanking ? rankRows.find(row => canControlCharacter(_statsCharacterById(row.id),STATE.user?.uid))?.id : '';
  let pair = renderRanking ? comparisonPair(rankRows,_statsPairIds,myId) : [];
  const sharedKeys = sharedSessions(pair);
  if (renderRanking && pair.length) {
    _statsPairIds = pair.map(row => row.id);
    if (!sharedKeys.length) _statsPairShared = false;
    if (_statsPairShared) {
      // Repartir des compteurs de ces séances, pas d'une moyenne de moyennes.
      const sharedRows = _statsRowsFor(sharedKeys);
      const together = sharedRows.filter(row => _statsPairIds.includes(row.id));
      if (rankSortKey === 'impact') {
        const scores = scoreMvpView({ rows:together, sessionRows:sharedKeys.length > 1
          ? _statsSessionModels(sharedKeys, new Set(_statsPairIds)) : [], references });
        pair = comparisonPair(ranking(together.map(row => ({ ...row,
          impact:scores.find(score => score.id === row.id)?.score ?? null,
        })),sharedKeys).items,_statsPairIds);
      } else {
        pair = comparisonPair(ranking(together,sharedKeys).items,_statsPairIds);
      }
    }
  }
  const rankingSec = renderRanking ? `<section class="stats-v2-section stats-v2-characters" id="classement">
    <header class="stx-heading"><h2>Personnages</h2>
      <nav class="stx-segments" aria-label="Calcul du classement">
        <button type="button" aria-pressed="${_statsRankMode === 'total'}" data-action="_statsRankMode" data-mode="total">Totaux</button>
        <button type="button" aria-pressed="${_statsRankMode === 'session'}" data-action="_statsRankMode" data-mode="session">Par séance jouée</button>
      </nav>
    </header>
    ${pairedPlayers({ items:rankRows, pair, avatar:_statsAvatar, owner:id => _statsCharacterById(id)?.ownerPseudo,
      sharedCount:sharedKeys.length, sharedOnly:_statsPairShared,
      perSession:_statsRankMode === 'session', labels:rankChoices, selected:rankSortKey })}
    <div class="stx-rank-filter">
      <label class="stx-search"><svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-search"/></svg>
        <input type="search" placeholder="Nom, joueur ou groupe" aria-label="Rechercher un personnage" data-input="_statsCharacterSearch" value="${_esc(rankQuery)}">
      </label>
      ${rankChoice}
    </div>
    ${_statsRankMode === 'session' ? '<p class="stx-definition">Moyennes sur les séances où chaque personnage a une activité enregistrée. L’impact, la précision et la moyenne du d20 ne sont pas divisés.</p>' : ''}
    <div class="stats-tbl-wrap"><table class="stats-tbl" aria-label="Classement des personnages">
      <thead><tr><th class="stats-th-rk" scope="col" aria-label="Rang">#</th><th class="stats-th-who" scope="col">Personnage</th>${rankCols.map(([k, l]) => rankTh(k, l)).join('')}</tr></thead>
      <tbody>${rankRows.map(r => {
        const char = _statsCharacterById(r.id);
        const mine = !STATE.isAdmin && canControlCharacter(char, STATE.user?.uid);
        const player = char?.ownerPseudo || char?.joueur || char?.player || '';
        const groups = [...new Set(r.played.map(_statsGroupOf).filter(Boolean))];
        const meta = [player, groups.length ? `${groups[0]}${groups.length > 1 ? ` +${groups.length - 1}` : ''}` : ''].filter(Boolean).join(' · ');
        return `<tr class="stats-v2-character-row${mine ? ' is-me' : ''}" data-stats-character="${_esc(_norm([r.name, player, ...groups].join(' ')))}">
          <td class="stats-td-rk">${r.rank ?? '—'}</td>
          <td class="stats-td-who"><button type="button" class="stats-who-in" data-action="_statsDrawerOpen" data-id="${_esc(r.id)}">
            ${_statsAvatar(r.id, r.name, 36)}<span><b>${_esc(r.name)}</b>${meta ? `<small>${_esc(meta)}</small>` : ''}</span>${mine ? '<em>Vous</em>' : ''}
          </button></td>
          ${rankCols.map(([k]) => rankCell(r, k)).join('')}
        </tr>`;
      }).join('')}</tbody>
    </table></div>
    <p class="stats-rank-empty" hidden>Aucun personnage ne correspond à la recherche.</p>
    <p class="stx-definition">Ouvre un personnage pour consulter ses séances, ses jets ou le comparer à un autre. Un tiret indique une valeur indisponible.</p>
    ${rankRows.some(r => r.impact != null && !r.impactEligible) ? '<p class="stx-definition">* Impact provisoire : une seule mission mesurable. Ce personnage ne participe pas encore au classement MVP.</p>' : ''}
  </section>` : '';

  const insights = statsInsights(sessionModels);
  const records = statsRecords(sessionModels, bigHitLeaders);
  const insightsHtml = insights.length ? `<section class="stx-insights"><h3>Faits marquants</h3>${insights.map(item =>
    item.key ? `<button type="button" data-action="_statsOpenSessionSummary" data-scope="${_esc(item.key)}">${_esc(item.text)}</button>`
    : item.tab ? `<button type="button" data-action="_statsSetTab" data-tab="${item.tab}" data-kind="${item.kind || 'all'}">${_esc(item.text)}</button>`
    : `<p>${_esc(item.text)}</p>`).join('')}</section>` : '';
  const summaryCard = (kick, title, body, { className = '', tool = '' } = {}) => `<section class="stats-v2-summary-card ${className}">
    <header><div><span>${kick}</span><h3>${title}</h3></div>${tool}</header>
    <div class="stats-v2-summary-card-body">${body}</div>
  </section>`;
  const recordHolder = ({ row, session }) => {
    const target = session
      ? `data-action="_statsOpenSessionSummary" data-scope="${_esc(session.key)}"`
      : `data-action="_statsInspectRolls" data-tab="profile" data-id="${_esc(row.id)}"`;
    const time = session && _statsSessionTime(session.key);
    const date = session ? [_statsSessionDateParts(session.key).long, time?.replace(':', ' h ')].filter(Boolean).join(' · ') : 'Séance non renseignée';
    const name = row?.name || session?.groupLabel || session?.missionLabel || 'Groupe';
    return `<button type="button" class="stx-record-who" ${target}>
      ${row ? _statsAvatar(row.id, row.name, 32) : '<svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-users"/></svg>'}
      <b title="${_esc(name)}">${_esc(name)}</b><span>${_esc(date)}</span>
    </button>`;
  };
  const recordsCard = summaryCard('', 'Records', records.length ? `<div class="stx-records">${records.map(record => {
    const { id, label, value, holders } = record;
    const names = holders.map(recordHolder).join('');
    const unit = { 'big-hit':'dégâts', offense:'dégâts', intense:'dégâts', heal:'PV' }[id] || '';
    return `<article class="stx-record" data-record="${id}">
      <header>${_esc(label)}<strong>${value.toLocaleString('fr-FR')}${unit ? ` <small>${unit}</small>` : ''}</strong></header>
      ${holders.length <= 2 ? names : `<details><summary>${holders.length} ${record.table ? 'séances' : 'ex æquo'}</summary>${names}</details>`}
    </article>`;
  }).join('')}</div>` : '<div class="stats-empty-inline">Pas encore de record sur cette période.</div>', { className:'stats-v2-records-card' });
  const favoriteColumn = (title, items, { emote = false, color = '#b985ff' } = {}) => {
    const top = items.slice(0, 5);
    const max = Math.max(1, ...top.map(item => item.c));
    return `<section style="--fc:${color}"><h4>${title}</h4>${top.length ? top.map(item => `<div class="stats-v2-favorite-row">
      <span>${emote ? _statsEmoteHtml(item.n, 'stats-emote-sm') : _esc(item.n)}<small>${item.contributor ? `· ${_esc(item.contributor.name)}${item.contributors.length > 1 ? ` +${item.contributors.length - 1}` : ''}` : ''}</small></span><b>${item.c.toLocaleString('fr-FR')}</b><i><u style="width:${Math.round(item.c / max * 100)}%"></u></i>
    </div>`).join('') : '<p>—</p>'}</section>`;
  };
  const favoritesCard = summaryCard('Habitudes de la table', 'Coups de cœur', `<div class="stats-v2-favorites">
    ${favoriteColumn('Sorts les plus lancés', spellTally, { color: '#b985ff' })}
    ${favoriteColumn('Émotes favorites', emoteTally, { emote: true, color: '#e8b84b' })}
  </div>`, { className: 'stats-v2-favorites-card' });
  const distinctions = summaryCard(dateKey ? 'Palmarès de la séance' : 'Palmarès', 'Distinctions', awardsHtml ? `<div class="stats-trophies stats-trophies--all">${awardsHtml}</div>` : '<div class="stats-empty-inline">Aucune distinction visible pour cette vue.</div>', { className: 'stats-v2-awards-card', tool: awardTotal ? '<button type="button" class="stats-sec-tool" data-action="_statsAwardsConfig" title="Choisir les distinctions affichées">Personnaliser</button>' : '' });
  const campaignBottomRow = `<div class="stats-v2-summary-row stats-v2-summary-row--bottom">${recordsCard}${favoritesCard}</div>`;
  const recapExtra = dateKey && sessionModels[0] ? (() => {
    const balance = statsBalance(sessionModels[0], _statsSessionModels(allDates.filter(key => key !== dateKey), sel));
    const spotlight = statsSpotlight(sessionModels[0].rows);
    const equalShare = spotlight.length ? Math.round(100 / spotlight.length) : 0;
    const actionCard = summaryCard('Participation', 'Répartition des jets', `<div class="stats-v2-action-list">${spotlight.map(item => `<div>${_statsAvatar(item.id, item.name, 22)}<b>${_esc(item.name)}</b><i><u style="width:${Math.round(item.share * 100)}%"></u><em style="left:${equalShare}%"></em></i><strong>${item.actions}<small>${Math.round(item.share * 100)} %</small></strong></div>`).join('')}</div><p>Le trait indique une part égale (${equalShare} %).</p>`, { className: 'stats-v2-action-card' });
    const balanceCard = summaryCard('Lecture du combat', 'Équilibre', `<div class="stats-v2-balance"><span><b>${balance.dealt.toLocaleString('fr-FR')}</b><i>Dégâts infligés</i></span><strong>${balance.ratio == null ? '—' : balance.ratio.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}×</strong><span><b>${balance.taken.toLocaleString('fr-FR')}</b><i>Dégâts encaissés</i></span></div><div class="stats-v2-balance-foot"><span>${balance.ko} K.O. infligés</span><span>${balance.down} chutes à 0 PV</span></div>`, { className: 'stats-v2-balance-card' });
    return `<div class="stats-v2-summary-row stats-v2-summary-row--recap">${actionCard}${balanceCard}</div>`;
  })() : '';
  const sessionsHtml = renderSessions ? _statsSessionsV2Html(sessionModels, references) : '';

  const drawerHtml = _statsDrawerId ? _statsDrawerV2Html(rankRows) : '';
  const summaryDates = sessionModels.map(session => _statsDateOf(session.key)).filter(Boolean).sort();
  const sessionOrder = dateKey ? [...(_statsReturn?.keys || allDates)].reverse().filter(key =>
    (!_statsGroupSel?.size || _statsGroupSel.has(_statsGroupKeyOf(key))) &&
    _statsRowsFor([key]).some(row => !sel?.size || sel.has(row.id))) : [];
  const sessionIndex = dateKey ? sessionOrder.indexOf(dateKey) : -1;
  const previousSession = sessionIndex > 0 ? sessionOrder[sessionIndex - 1] : '';
  const nextSession = sessionIndex >= 0 && sessionIndex < sessionOrder.length - 1 ? sessionOrder[sessionIndex + 1] : '';
  const sessionMission = dateKey ? _statsData?.sessions?.[dateKey]?.missionId : '';
  const summaryNav = dateKey ? `<div class="stats-v2-summary-nav">
    <button type="button" data-action="_statsSetScope" data-scope="${_esc(previousSession)}"${previousSession ? '' : ' disabled'}>← Séance précédente</button>
    <button type="button" data-action="_statsSetScope" data-scope="${_esc(nextSession)}"${nextSession ? '' : ' disabled'}>Séance suivante →</button>
    ${sessionMission ? `<button type="button" data-action="_statsSetScope" data-scope="mission:${_esc(sessionMission)}">Bilan de la mission</button>` : ''}
    ${STATE.isAdmin ? `<button type="button" data-action="_statsEditMission" data-scope="${_esc(dateKey)}">${sessionMission ? 'Modifier le lien' : 'Relier à une mission'}</button>` : ''}
  </div>` : '';
  const last = sessionModels[0];
  const period = dateKey ? _statsGroupOf(dateKey)
    : [...new Set([summaryDates[0], summaryDates.at(-1)].filter(Boolean))].map(_statsFmtDate).join(' – ');
  const heading = renderOverview ? campaignHeading({
    title: dateKey ? (_statsMissionOf(dateKey) || 'Séance sans mission') : selectedMission?.name || selectedAct?.label || STATE.adventure?.nom || STATE.adventure?.name || 'Toute la campagne',
    overline: dateKey ? `Séance du ${_statsSessionLabel(dateKey)}` : isMission ? 'Bilan de mission' : isAct ? 'Bilan d’acte' : 'Bilan de campagne',
    sessions: dateKey ? 0 : sessionModels.length, characters: rows.length, period,
    selection: dateKey ? '' : groupScopeText, last, actions:summaryNav,
    art: last && !dateKey ? _statsMissionArtHtml(missions.find(m => m.id === last.missionId), 46) : '',
  }) : '';
  const summary = renderOverview ? `<div class="stx-bilan">
    ${heading}
    ${evolution || metricStrip({ aggregate, sessions:chronoSessions, key:evoKey, labels:_STATS_METRICS })}
    <div class="stx-spread">
      ${evolution ? rollMix(rows) : sessionSheet({ rows, aggregate, avatar:_statsAvatar })}
      ${topContributors({ rows, key:evoKey, label:evoM.lbl, avatar:_statsAvatar })}
    </div>
    ${evolution ? '' : rollMix(rows)}
    ${insightsHtml}
    ${mvpSec}
    ${distinctions}
    ${dateKey ? recapExtra : campaignBottomRow}
  </div>` : '';
  const activeTabHtml = {
    summary,
    sessions: sessionsHtml,
    characters: rankingSec,
    combat: _statsTab === 'combat' ? combatView({ rows, aggregate, avatar:_statsAvatar, spells:spellTally,
      chart:combatPlot({ rows, sessions:chronoSessions, kind:_statsCombatKind, avatar:_statsAvatar }), kind:_statsCombatKind, sort:_statsCombatSort }) : '',
    dice: averagesHtml,

  }[_statsTab] || summary;

  root.innerHTML = `
    ${controls}
    <div class="stats-wrap">
    ${_statsReturn ? `<button type="button" class="stx-back" data-action="_statsReturnSessions">← Retour ${_statsReturnLabels[_statsReturn.tab]}</button>` : ''}
    <div class="stats-views">
      <div class="stats-view on" data-view="${_esc(_statsTab)}">${activeTabHtml}<div class="stats-profile-panel">${drawerHtml}</div></div>
    </div>
    </div>`;
  const panel = root.querySelector('.stats-profile-panel');
  if (panel) _statsRankData.set(panel, { rows:rankRows });
  if (bind) _statsBindRenderedInteractions(root);
}

// Les journaux VTT et métadonnées arrivent après le premier rendu. On prépare
// leur HTML hors écran puis on ne remplace que les zones susceptibles d'avoir
// changé : le conteneur racine, le scroll et les autres onglets restent intacts.
function _statsRefreshEnrichedView(scope) {
  const root = document.getElementById('stats-root');
  if (!root || _statsTab === 'activity') return;
  const renderedTab = _statsTab;
  const pageScroll = window.scrollY;
  const tabsScroll = root.querySelector('.stats-tabs')?.scrollLeft || 0;
  const focused = root.contains(document.activeElement) ? document.activeElement : null;
  const focusTag = focused?.tagName || '';
  const focusData = focused ? { ...focused.dataset } : null;
  const main = document.getElementById('main-content');
  const contentScroll = main?.scrollTop || 0;
  const audit = [...root.querySelectorAll('[data-audit]')].map(panel => ({
    name:panel.dataset.audit, query:panel.querySelector('[type=search]').value,
    checked:panel.querySelector('[type=checkbox]').checked, x:panel.querySelector('.stats-tbl-wrap').scrollLeft,
  }));
  const focusAudit = focused?.closest('[data-audit]')?.dataset.audit;
  const selection = focused?.type === 'search' ? [focused.selectionStart, focused.selectionEnd] : null;
  const paneKey = d => d.dataset.award || d.dataset.drawerKey || d.className;
  const expanded = new Set([...root.querySelectorAll('details[open]')].map(paneKey).filter(Boolean));
  const nextRoot = document.createElement('div');
  nextRoot.className = root.className;
  const query = root.querySelector('[data-input="_statsCharacterSearch"]')?.value;
  const mvpQuery = root.querySelector('[data-input="_statsMvpFilter"]')?.value;
  _statsRender(scope, { root: nextRoot, bind: false });
  const nextSearch = nextRoot.querySelector('[data-input="_statsCharacterSearch"]');
  if (query && nextSearch) nextSearch.value = query;
  if (!root.isConnected || renderedTab !== _statsTab) return;

  const currentTopbar = root.querySelector(':scope > .stats-topbar');
  const nextTopbar = nextRoot.querySelector(':scope > .stats-topbar');
  if (currentTopbar && nextTopbar && currentTopbar.innerHTML !== nextTopbar.innerHTML) {
    currentTopbar.replaceWith(nextTopbar);
  }

  const currentWrap = root.querySelector(':scope > .stats-wrap');
  const nextWrap = nextRoot.querySelector(':scope > .stats-wrap');
  if (!currentWrap || !nextWrap) {
    root.replaceChildren(...nextRoot.childNodes);
  } else {
    const currentViews = currentWrap.querySelector(':scope > .stats-views');
    const syncOptionalRegion = (selector) => {
      const current = currentWrap.querySelector(`:scope > ${selector}`);
      const next = nextWrap.querySelector(`:scope > ${selector}`);
      if (current && next) {
        if (current.innerHTML !== next.innerHTML) current.replaceWith(next);
      } else if (current) {
        current.remove();
      } else if (next) {
        currentWrap.insertBefore(next, currentViews);
      }
    };
    syncOptionalRegion('.stats-session-banner');
    syncOptionalRegion('.stats-groups');

    const currentView = currentViews?.querySelector(':scope > .stats-view');
    const nextView = nextWrap.querySelector(':scope > .stats-views > .stats-view');
    if (currentView && nextView && currentView.innerHTML !== nextView.innerHTML) {
      currentView.replaceWith(nextView);
    } else {
      const currentPanel = currentView?.querySelector('.stats-profile-panel');
      const nextPanel = nextView?.querySelector('.stats-profile-panel');
      if (currentPanel && nextPanel) _statsRankData.set(currentPanel, _statsRankData.get(nextPanel));
    }
  }

  const tabs = root.querySelector('.stats-tabs');
  if (tabs) tabs.scrollLeft = tabsScroll;
  const mvpSearch = root.querySelector('[data-input="_statsMvpFilter"]');
  if (mvpSearch && mvpQuery) {
    mvpSearch.value = mvpQuery;
    filterMvpBoard(mvpSearch);
  }
  _statsBindRenderedInteractions(root);
  for (const item of audit) {
    const panel = root.querySelector(`[data-audit="${item.name}"]`);
    if (!panel) continue;
    const search = panel.querySelector('[type=search]');
    search.value = item.query;
    panel.querySelector('[type=checkbox]').checked = item.checked;
    panel.querySelector('.stats-tbl-wrap').scrollLeft = item.x;
    if (item.checked || item.query) _statsAuditSearch(search);
  }
  for (const d of root.querySelectorAll('details')) if (expanded.has(paneKey(d))) d.open = true;
  if (focusData) {
    const area = (focusAudit && root.querySelector(`[data-audit="${focusAudit}"]`)) || root;
    const focusTarget = [...area.querySelectorAll(focusTag.toLowerCase())].find(el =>
      el.type === focused.type && Object.entries(focusData).every(([key, value]) => el.dataset[key] === value)
    );
    focusTarget?.focus({ preventScroll:true });
    if (selection) focusTarget?.setSelectionRange(...selection);
  }
  if (main) main.scrollTop = contentScroll;
  if (Math.abs(window.scrollY - pageScroll) > 1) window.scrollTo({ top:pageScroll, behavior:'instant' });
}

// Après une mutation ciblée des stats (suppression, correction) : recharge le
// document (le cache mémoire a pu être invalidé) puis rafraîchit la vue EN PLACE
// via _statsRefreshEnrichedView — sans reconstruire toute la page, ni réinitialiser
// les filtres, le défilement ou les tiroirs ouverts. Les handlers ajustent
// `_statsScope` (séance/mission disparue) AVANT d'appeler cette fonction.
async function _statsReloadAfterMutation() {
  // Chemin rapide : si la mutation a laissé le miroir mémoire à jour (ex.
  // suppression de séance), on l'utilise directement — 0 relecture réseau. Sinon
  // (cache invalidé) on relit le document une fois.
  const revision = _statsLoadRevision;
  const [fresh, rollup] = await Promise.all([
    peekStats() || loadStats(),
    getDocDataSilent('statsRollups', 'main').catch(() => null),
  ]);
  if (revision !== _statsLoadRevision || _statsAdventureId !== STATE.adventure?.id) return;
  _statsIndexSessions(fresh);
  _statsVttLogs = [];
  _statsVttDetailCache = new Map();
  _statsRowsCache = new Map();
  _statsLegacyRollups = _statsRollupReady(rollup) ? rollup.scopes : null;
  // Si le scope courant (séance / mission) a disparu avec la suppression, on
  // retombe sur la campagne entière — sinon la vue resterait figée sur du vide.
  if (_statsScope) {
    const isMission = _statsScope.startsWith('mission:');
    const isAct = _statsScope.startsWith('act:');
    const stillExists = isAct
      ? _statsActList().some(a => `act:${a.key}` === _statsScope)
      : isMission
        ? _statsMissionList().some(m => `mission:${m.id}` === _statsScope)
        : _statsAllSessionKeys().includes(_statsScope);
    if (!stillExists) { _statsScope = null; _statsGroupSel = null; }
  }
  // Rendu direct du contenu dans #stats-root (comme le 1er rendu de la page) :
  // met à jour la vue de façon fiable, SANS reconstruire la page ni refetch.
  _statsRefreshEnrichedView(_statsScope);
}

// Vrai si la modale « Gérer les statistiques » est affichée (au premier plan).
const _statsManageIsOpen = () => !!document.querySelector('#modal-overlay.show #modal-body .stats-mng');

// Marque la ligne en cours de suppression (retour visuel pendant l'écriture).
function _statsManageMarkBusy(action, scope, busy) {
  const btn = [...document.querySelectorAll(`#modal-body [data-action="${action}"]`)]
    .find(b => b.dataset.scope === scope);
  btn?.closest('.stats-mng-row')?.classList.toggle('is-busy', busy);
  if (btn) btn.disabled = busy;
}

// Après une suppression lancée depuis la modale de gestion : la liste se met à
// jour EN PLACE (modale conservée, défilement préservé par openModal) dès que le
// miroir mémoire est à jour, puis la page se rafraîchit derrière. Si le
// rechargement modifie encore les données, la modale est redessinée une 2e fois.
async function _statsAfterManageDelete() {
  _statsIndexSessions(peekStats() || await loadStats());
  if (_statsManageIsOpen()) _statsOpenManageModal();
  await _statsReloadAfterMutation();
  if (_statsManageIsOpen()) _statsOpenManageModal();
}

// Construit / rouvre la modale « Gérer les statistiques ». Extrait de l'action
// `_statsManage` pour pouvoir la ROUVRIR après une suppression (rester dans la
// modale, liste à jour). openModal préserve le défilement interne quand la même
// modale est déjà affichée.
function _statsOpenManageModal() {
  if (!STATE.isAdmin) return;
  const dates = _statsAllSessionKeys();
  const pendingDates = _statsUnlinkedDates(dates);
  const linkedDates = dates.filter(d => _statsSessionIsLinked(d));
  const missions = _statsMissionList();
  const trackedChars = Object.keys(_statsData?.chars || {}).length;
  const linkedGroups = new Set(dates.map(_statsSessionEntry).map(s => s.groupId || s.group).filter(Boolean)).size;
  const adventureName = _esc(STATE.adventure?.nom || 'Aventure courante');
  const missRow = (m) => `<div class="stats-mng-row"><span class="stats-mng-lbl">🎯 ${_esc(m.name)}</span><button type="button" class="stats-mng-del" data-action="_statsDelMission" data-scope="${m.id}" data-name="${_esc(m.name)}">🗑 Supprimer</button></div>`;
  const dateRow = (d) => {
    const mi = _statsMissionOf(d), gr = _statsGroupOf(d), linked = _statsSessionIsLinked(d);
    const label = linked
      ? `🎯 ${_esc(mi || 'Mission liée')}${gr ? ` · 👥 ${_esc(gr)}` : ''}`
      : (mi ? `<span class="stats-mng-incomplete">⚠ Ancien lien incomplet · ${_esc(mi)}</span>` : '<span class="stats-sb-none">Aucune mission associée</span>');
    return `<div class="stats-mng-row${linked ? ' is-linked' : ' is-pending'}">
      <span class="stats-mng-lbl">📅 ${_statsSessionLabel(d)} — ${label}</span>
      <span class="stats-mng-acts">
        <button type="button" class="stats-mng-link" data-action="_statsEditMission" data-scope="${d}">🔗 ${linked ? 'Modifier' : 'Relier'}</button>
        ${_statsIndex.parts(d).length > 1
          ? `<button type="button" class="stats-mng-link" data-action="_statsSplitSession" data-scope="${_esc(d)}">Dissocier</button>`
          : `<button type="button" class="stats-mng-del" data-action="_statsDelDate" data-scope="${_esc(d)}" title="Supprimer uniquement les statistiques de cette séance" aria-label="Supprimer les statistiques de la séance du ${_statsSessionLabel(d)}">🗑 Supprimer</button>`}
      </span>
    </div>`;
  };
  const healthHtml = pendingDates.length
    ? `<div class="stats-mng-health is-pending"><span class="stats-mng-health-icon">🔗</span><span><strong>${plural(pendingDates.length, 'séance')} à relier</strong><small>Ces statistiques existent, mais ne sont rattachées à aucune mission de la Trame.</small></span></div>`
    : dates.length
      ? `<div class="stats-mng-health is-ok"><span class="stats-mng-health-icon">✓</span><span><strong>Associations à jour</strong><small>Toutes les séances contenant des statistiques sont reliées à une mission.</small></span></div>`
      : `<div class="stats-mng-health is-empty"><span class="stats-mng-health-icon">0</span><span><strong>Aucune séance datée</strong><small>Les séances à relier apparaîtront ici dès que des statistiques auront été enregistrées.</small></span></div>`;
  const hideableChars = Object.entries(_statsData?.chars || {})
    .map(([id, c]) => ({ id, name: c?.name || (STATE.characters?.find(x => x.id === id)?.nom) || '?', dead: _statsIsDeadChar(id), hidden: _statsHiddenChars.has(id) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
  const deadVisible = hideableChars.filter(c => c.dead && !c.hidden).length;
  const hideRow = (c) => `<div class="stats-mng-row${c.hidden ? ' is-hidden-char' : ''}">
    <span class="stats-mng-lbl">${c.dead ? '💀' : '👤'} ${_esc(c.name)}${c.hidden ? ' — <em>masqué</em>' : ''}</span>
    <button type="button" class="stats-mng-hide" data-action="_statsToggleHideChar" data-id="${_esc(c.id)}">${c.hidden ? '👁 Afficher' : '🚫 Masquer'}</button>
  </div>`;
  const hideSection = hideableChars.length ? `<div class="stats-mng-sec">
    <div class="stats-mng-hd"><span>Masquer des personnages des stats</span><b>${_statsHiddenChars.size}</b></div>
    <p class="stats-mng-hide-note">Un personnage masqué disparaît de toutes les vues (liste, MVP, classements) sans que ses données soient supprimées. Réversible quand tu veux.</p>
    ${(deadVisible || _statsHiddenChars.size) ? `<div class="stats-mng-hide-tools">
      ${deadVisible ? `<button type="button" class="stats-mng-link" data-action="_statsHideAllDead">💀 Masquer les ${plural(deadVisible, 'mort')}</button>` : ''}
      ${_statsHiddenChars.size ? `<button type="button" class="stats-mng-link" data-action="_statsShowAllChars">👁 Tout réafficher</button>` : ''}
    </div>` : ''}
    ${hideableChars.map(hideRow).join('')}
  </div>` : '';
  openModal('⚙ Gérer les statistiques', `
    <div class="stats-mng">
      ${healthHtml}
      <div class="stats-mng-info">
        <strong>Les filtres de la page ne suppriment jamais de données.</strong>
        <span>Ici, chaque suppression indique précisément son périmètre avant confirmation. Une même date peut contenir plusieurs séances : leur heure permet de les distinguer.</span>
      </div>
      ${pendingDates.length ? `<div class="stats-mng-sec stats-mng-sec--pending"><div class="stats-mng-hd"><span>À relier en priorité</span><b>${pendingDates.length}</b></div>${pendingDates.map(dateRow).join('')}</div>` : ''}
      ${linkedDates.length ? `<details class="stats-mng-linked"${pendingDates.length ? '' : ' open'}>
        <summary><span>Séances déjà reliées</span><b>${linkedDates.length}</b><span class="stats-mng-linked-caret">⌄</span></summary>
        <div class="stats-mng-sec">${linkedDates.map(dateRow).join('')}</div>
      </details>` : ''}
      ${missions.length ? `<div class="stats-mng-sec"><div class="stats-mng-hd">Supprimer toutes les stats d'une mission</div>${missions.map(missRow).join('')}</div>` : ''}
      ${(!missions.length && !dates.length) ? '<div class="stats-mng-sec" style="color:var(--text-dim);font-size:.85rem">Aucune donnée datée pour le moment.</div>' : ''}
      ${hideSection}
      <div class="stats-mng-danger">
        <div class="stats-mng-hd">⚠ Suppression globale</div>
        <strong class="stats-mng-danger-title">${adventureName}</strong>
        <p>Efface les statistiques de <b>${plural(trackedChars, 'personnage')}</b>, <b>${plural(dates.length, 'séance')}</b>${missions.length ? ` et <b>${plural(missions.length, 'mission')}</b>` : ''}${linkedGroups ? `, pour <b>${plural(linkedGroups, 'groupe')}</b>` : ''}. Les personnages, missions, groupes, inventaires et scènes VTT sont conservés.</p>
        <button type="button" class="stats-mng-reset" data-action="_statsResetAsk">🗑 Effacer toutes les statistiques de l'aventure…</button>
      </div>
    </div>`, { subtitle: 'Relier les séances aux missions · supprimer des données ciblées', accent: '#4f8cff' });
}

// ══════════════════════════════════════════════════════════════════════════════
// PAGE
// ══════════════════════════════════════════════════════════════════════════════
Object.assign(PAGES, {
  // ─── STATISTIQUES ─────────────────────────────────────────────────────────────
  async statistiques() {
    const routeTab = getRouteSub('statistiques');
    const resolvedTab = _STATS_TAB_ALIASES[routeTab] || routeTab;
    _statsDrawerId = '';
    _statsDrawerSource = null;
    _statsCurrentReport = _statsSharedReport = null;
    _statsMvpModel = null;
    _statsTab = _statsTabAllowed(resolvedTab) ? resolvedTab : 'summary';
    _statsPopOpen = _statsMissionPopOpen = false;
    _statsJournalQuery = '';
    _statsJournalPeriod = '';
    _statsSessionsPendingOnly = false;
    if (routeTab !== _statsTab) setRouteSub('statistiques', _statsTab, { replace: true });
    const content = document.getElementById('main-content');
    content.innerHTML = `<div id="stats-root" class="stats-root">${loadingHtml('Chargement des statistiques…')}</div>`;
    const revision = ++_statsLoadRevision;
    _statsHistoryAvailable = false;
    const adventureId = STATE.adventure?.id || '';
    if (_statsAdventureId !== adventureId) {
      _statsAdventureId = adventureId;
      _statsPairIds = [];
      _statsPairShared = false;
      _statsEvoMetric = '';
      _statsVttLogs = [];
      _statsLegacyRollups = null;
      _statsVttDetailCache = new Map();
      _statsRowsCache = new Map();
      _statsEmoteUrl = new Map();
    }

    // Les données décoratives démarrent en parallèle mais ne bloquent plus le
    // premier écran. Les collections déjà session-live sont reprises du cache.
    const cachedChars = (Array.isArray(STATE.characters) && STATE.characters.length)
      ? STATE.characters
      : getCachedCollection('characters');
    const cachedQuests = getCachedCollection('quests');
    const cachedStory = getCachedCollection('story');
    const emotePromise = getDocData('world', 'vtt_emotes').catch(() => null);
    const charsPromise = cachedChars ? Promise.resolve(cachedChars) : loadChars().catch(() => []);
    const questsPromise = cachedQuests ? Promise.resolve(cachedQuests) : loadCollection('quests').catch(() => []);
    const storyPromise = cachedStory ? Promise.resolve(cachedStory) : loadCollection('story').catch(() => []);
    const rollupPromise = getDocDataSilent('statsRollups', 'main').catch(() => null);
    // MVP désignés à la main + personnages masqués des stats par le MJ (docs légers,
    // cachés, lecture membre).
    const mvpOverridePromise = getDocData('settings', 'mvpOverrides').catch(() => null);
    const hiddenCharsPromise = getDocData('settings', 'statsHidden').catch(() => null);

    const currentPage = () => revision === _statsLoadRevision && adventureId === STATE.adventure?.id && document.getElementById('stats-root');
    let stats;
    try {
      stats = await Promise.all([loadStats({ throwOnError:true }),mvpOverridePromise,hiddenCharsPromise]);
    } catch (error) {
      const root = currentPage();
      if (!root) return;
      console.warn('[stats] compteurs indisponibles',error);
      const reason = error?.code === 'permission-denied' ? 'Ce compte ne peut pas consulter les données de l’aventure.'
        : 'Vérifie ta connexion puis réessaie. Les statistiques existantes ne sont pas modifiées.';
      root.innerHTML = `<div class="stats-empty" role="alert"><h2>Statistiques indisponibles</h2><p>${reason}</p>
        <button type="button" class="stats-share-btn" data-action="_statsRetry">Réessayer</button></div>`;
      return;
    }
    if (!currentPage()) return;
    const [data,overrides,hidden] = stats;
    _statsIndexSessions(data, hidden?.sessionMerges || [], hidden?.sessionRecoveries || []);
    _statsMvpOverrides = _statsNormalizeMvpOverrides(overrides);
    _statsHiddenChars = _statsNormalizeHiddenIds(hidden);
    _statsQuests = Array.isArray(cachedQuests) ? cachedQuests : [];
    _statsStory = Array.isArray(cachedStory) ? cachedStory : [];
    _statsVttDetailCache = new Map();
    _statsRowsCache = new Map();
    _statsLoadAwardPrefs();
    const requestedScope = _statsIndex.primary(takeRequestedStatsScope());
    const availableDates = new Set(_statsAllSessionKeys());
    _statsScope = requestedScope && availableDates.has(requestedScope) ? requestedScope : null;
    _statsPlayerSel = null;
    _statsGroupSel = null;
    _statsReturn = null;
    // Premier rendu dès que l'unique document de stats est disponible. Le
    // journal historique et les illustrations affinent ensuite cette vue.
    _statsRender(_statsScope);

    const vttDetailsPromise = rollupPromise.then(async rollup => {
      const current = () => revision === _statsLoadRevision && STATE.adventure?.id === adventureId && document.getElementById('stats-root');
      if (!current()) return { rollups:null, logs:[], loaded:false };
      if (_statsRollupReady(rollup)) {
        // Les joueurs consomment le résumé compact déjà disponible. Seul le MJ
        // vérifie et compacte la queue du journal : sinon chaque joueur ouvrant
        // Stats après une séance relirait les mêmes entrées vttLog.
        if (!STATE.isAdmin) return { rollups: rollup.scopes, logs: [], loaded: false };
        const cutoff = Math.max(0, Number(rollup.sourceThroughMs) || 0);
        if (cutoff) {
          const boundaryIds = new Set(rollup.sourceBoundaryIds || []);
          const tail = await loadCollectionAfter('vttLog', {
            field: 'createdAt',
            value: new Date(cutoff),
          });
          const fresh = tail.filter(log => {
            const time = _statsLogTime(log);
            return time > cutoff || (time === cutoff && !boundaryIds.has(log.id));
          });
          if (!fresh.length || !current() || !STATE.isAdmin) return { rollups: rollup.scopes, logs: [], loaded: false };
          try {
            const scopes = await _statsPersistLegacyRollups(fresh, {
              baseScopes: rollup.scopes,
              sourceThroughMs: cutoff,
              sourceBoundaryIds: [...boundaryIds],
              sourceLogCount: rollup.sourceLogCount,
            });
            return { rollups: scopes, logs: [], loaded: false };
          } catch (error) {
            console.warn('[stats] nouveaux journaux non compactés', error);
            return { rollups: rollup.scopes, logs: [], loaded: false };
          }
        }
        return { rollups: rollup.scopes, logs: [], loaded: false };
      }
      if (!STATE.isAdmin) return { rollups: null, logs: [], loaded: false };
      // Jamais de scan intégral à l'ouverture, même sur une ancienne campagne.
      _statsHistoryAvailable = Object.keys(_statsData?.chars || {}).length > 0;
      return { rollups:null, logs:[], loaded:false };
    });
    // Ne pas attendre ces compléments ici : `navigate()` maintient toute la
    // page en `pointer-events:none` tant que cette fonction n'est pas terminée.
    // Le premier rendu est complet et interactif ; l'enrichissement remplace
    // seulement les données secondaires lorsqu'elles arrivent.
    void Promise.all([
      emotePromise,
      charsPromise,
      questsPromise,
      storyPromise,
      vttDetailsPromise,
    ]).then(([emoteDoc, chars, quests, story, vttLogResult]) => {
      if (!currentPage()) return;
      if (Array.isArray(chars) && chars.length) STATE.characters = chars;
      _statsQuests = Array.isArray(quests) ? quests : [];
      _statsStory = Array.isArray(story) ? story : [];
      _statsVttLogs = Array.isArray(vttLogResult?.logs) ? vttLogResult.logs : [];
      _statsLegacyRollups = vttLogResult?.rollups || null;
      _statsVttDetailCache = new Map();
      _statsRowsCache = new Map();
      const emoteLookup = createEmoteLookup(normalizeEmoteCatalog(emoteDoc?.emotes));
      _statsEmoteUrl = new Map();
      emoteLookup.forEach((emote, key) => {
        _statsEmoteUrl.set(key, emote.url);
        const signature = _statsEmoteSignature(key);
        if (signature && !_statsEmoteUrl.has(`~${signature}`)) _statsEmoteUrl.set(`~${signature}`, emote.url);
      });
      _statsRefreshEnrichedView(_statsScope);
    }).catch(err => {
      console.warn('[stats] enrichissement secondaire indisponible', err);
    });
  },
});

function _statsReturnToSessions() {
  const view = _statsReturn;
  if (!view) return;
  _statsReturn = null;
  _statsDrawerId = '';
  _statsTab = view.tab;
  _statsGroupSel = view.groups;
  _statsPlayerSel = view.players;
  setRouteSub('statistiques', view.tab);
  _statsRender(view.scope, { mvp:view.mvp });
  const source = CSS.escape(view.source);
  const target = (view.fromMvp && document.querySelector('#stats-root .stm-open')) || document.querySelector(`#stats-root .stg-slice[data-scope="${source}"]`)
    || document.querySelector(`#stats-root [data-action="_statsOpenSessionSummary"][data-scope="${source}"]`);
  target?.focus({ preventScroll:true });
  document.getElementById('main-content').scrollTop = view.scroll;
  window.scrollTo({ top:view.y, behavior:'instant' });
}

registerActions({
  _statsRetry: () => PAGES.statistiques(),
  _statsBuildHistory,
  _statsReturnSessions: _statsReturnToSessions,
  // Statistiques : modale de gestion des données (MJ) — supprimer ciblé ou tout.
  _statsManage: () => _statsOpenManageModal(),
  _statsOpenMerge, _statsOpenRecovery,
  _statsSplitSession,
  // Supprime les stats d'une séance (date) — ajuste les totaux campagne.
  _statsDelDate: async (btn) => {
    if (!STATE.isAdmin) return;
    const d = btn.dataset.scope; if (!d) return;
    if (_statsRecoveryLocked([d])) return;
    if (_statsIndex.parts(d).length > 1) {
      showNotif('Dissocie les séances avant de supprimer une partie.', 'info');
      return;
    }
    const ok = await confirmModal(`Supprimer toutes les stats de la séance du <b>${_statsSessionLabel(d)}</b> ?<br>Les totaux de campagne seront ajustés en conséquence.`, {
      title: '🗑 Supprimer une séance', confirmLabel: 'Supprimer', cancelLabel: 'Annuler', danger: true,
    }).catch(() => false);
    if (!ok) return;
    _statsManageMarkBusy('_statsDelDate', d, true);
    const done = await deleteDateStats(d);
    if (!done) {
      _statsManageMarkBusy('_statsDelDate', d, false);
      showNotif('La séance n’a pas pu être supprimée. La fenêtre reste ouverte pour éviter toute ambiguïté.', 'error');
      return;
    }
    showNotif('Séance supprimée.', 'success');
    if (_statsScope === d) _statsScope = null;
    _statsGroupSel = null;
    await _statsAfterManageDelete();
  },
  // Supprime les stats liées à une mission (toutes ses séances).
  _statsDelMission: async (btn) => {
    if (!STATE.isAdmin) return;
    const mid = btn.dataset.scope, name = btn.dataset.name || 'cette mission';
    if (_statsRecoveryLocked([..._statsIndex.raw].filter(key => _statsSessionEntry(key).missionId === mid))) return;
    if ([..._statsIndex.raw].some(key => _statsSessionEntry(key).missionId === mid && _statsIndex.parts(key).length > 1)) {
      showNotif('Dissocie d’abord les séances fusionnées de cette mission pour éviter une suppression partielle.', 'info');
      return;
    }
    const ok = await confirmModal(`Supprimer toutes les stats liées à <b>${_esc(name)}</b> (toutes ses séances) ?<br>Les totaux de campagne seront ajustés.`, {
      title: '🗑 Supprimer une mission', confirmLabel: 'Supprimer', cancelLabel: 'Annuler', danger: true,
    }).catch(() => false);
    if (!ok) return;
    _statsManageMarkBusy('_statsDelMission', mid, true);
    const done = await deleteMissionStats(mid);
    showNotif(done ? 'Stats de la mission supprimées.' : 'Échec de la suppression.', done ? 'success' : 'error');
    if (!done) { _statsManageMarkBusy('_statsDelMission', mid, false); return; }
    _statsScope = null; _statsGroupSel = null;
    await _statsAfterManageDelete();
  },
  // Suppression TOTALE — confirmation explicite par saisie (« EFFACER »).
  _statsResetAsk: async () => {
    if (!STATE.isAdmin) return;
    const dates = _statsAllSessionKeys();
    const missions = _statsMissionList();
    const trackedChars = Object.keys(_statsData?.chars || {}).length;
    const adventureName = _esc(STATE.adventure?.nom || 'Aventure courante');
    const val = await promptModal(`
      <span class="stats-reset-warning">Cette action ignore les filtres actuellement affichés.</span>
      Elle effacera définitivement les compteurs de jets, combats, dégâts, soins, sorts, PM, émotes et les liens séance–mission de <strong>${adventureName}</strong>.
      <span class="stats-reset-scope">Périmètre : ${plural(trackedChars, 'personnage')} · ${plural(dates.length, 'séance')} · ${plural(missions.length, 'mission')}</span>
      <span class="stats-reset-kept">Les personnages, missions, groupes, inventaires et scènes VTT ne seront pas supprimés.</span>
      Tape <strong>EFFACER</strong> pour confirmer.`, {
      title: '🗑 Effacer toutes les statistiques', placeholder: 'EFFACER', confirmLabel: 'Effacer définitivement', required: true, danger: true,
    }).catch(() => null);
    if (val === null) return;
    if ((val || '').trim().toUpperCase() !== 'EFFACER') { showNotif('Tape exactement « EFFACER » — aucune donnée n’a été supprimée.', 'info'); return; }
    const adventure = _statsAdventureId;
    if (!STATE.isAdmin || adventure !== STATE.adventure?.id) return;
    const done = await resetStats();
    if (adventure !== STATE.adventure?.id) return;
    if (done && (_statsMerges.length || _statsRecoveries.length)) {
      try {
        await saveDoc('settings','statsHidden',{sessionMerges:[],sessionRecoveries:[]});
        if (adventure !== STATE.adventure?.id) return;
        _statsMerges = _statsRecoveries = [];
      } catch (error) { notifySaveError(error); }
    }
    showNotif(done ? `Toutes les statistiques de ${STATE.adventure?.nom || 'l’aventure'} ont été effacées.` : 'Échec de la suppression des statistiques.', done ? 'success' : 'error');
    closeModalDirect();
    if (done) { _statsScope = null; _statsPlayerSel = null; _statsGroupSel = null; await _statsReloadAfterMutation(); }
  },
  _statsDelChar: async (btn) => {
    if (!STATE.isAdmin) return;
    const id = btn.dataset.id; if (!id) return;
    const date = btn.dataset.date || '';
    const name = btn.dataset.name || btn.closest('.stats-char')?.querySelector('.stats-char-name')?.textContent || _statsCharacterName(id, _statsData?.chars?.[id]?.name || 'ce personnage');
    const singleSession = !!date;
    if (_statsRecoveryLocked(singleSession ? [date] : null,id)) return;
    if (singleSession && _statsIndex.parts(date).length > 1) {
      showNotif('Dissocie les séances avant de supprimer une partie pour ce personnage.', 'warning');
      return;
    }
    const message = singleSession
      ? `<span class="stats-delete-scope">Une seule séance</span>Supprimer uniquement les statistiques de <b>${_esc(name)}</b> pour le <b>${_statsSessionLabel(date)}</b> ?<br><small>Ses autres séances sont conservées. La séance, son lien mission/groupe et les données des autres personnages ne changent pas.</small>`
      : `<span class="stats-delete-scope stats-delete-scope--all">Toute la campagne</span>Supprimer toutes les statistiques de <b>${_esc(name)}</b>, pour toutes ses séances ?<br><small>Cette action ignore les filtres affichés. Les autres personnages ne changent pas.</small>`;
    const ok = await confirmModal(message, {
      title: singleSession ? '🗑 Supprimer cette séance du personnage' : '🗑 Supprimer toutes les stats du personnage',
      confirmLabel: singleSession ? 'Supprimer cette séance' : 'Tout supprimer', cancelLabel: 'Annuler', danger: true,
    }).catch(() => false);
    if (!ok) return;
    const done = singleSession ? await deleteCharDateStats(id, date) : await deleteCharStats(id);
    showNotif(done
      ? (singleSession ? `Séance du ${_statsSessionLabel(date)} supprimée pour ${name}.` : `Toutes les statistiques de ${name} ont été supprimées.`)
      : 'Échec de la suppression.', done ? 'success' : 'error');
    if (!done) return;
    if (btn.dataset.origin === 'dates-modal') closeModalDirect();
    // La séance existe toujours (on n'a retiré que ce personnage) → le scope reste valide.
    await _statsReloadAfterMutation();
  },
  // Stats d'un personnage séance par séance (date) — lit le doc déjà chargé.
  _statsCharDates: (btn) => {
    const id = btn.dataset.id; if (!id) return;
    const c = _statsData?.chars?.[id]; if (!c) return;
    const name = _statsCharacterName(id, c.name);
    const dates = [...new Set([...Object.keys(c.byDate || {}), ...Object.keys(c.bySession || {})])]
      .sort((a, b) => _statsDateOf(b).localeCompare(_statsDateOf(a)) || Number(_statsSessionEntry(b).startedAt || 0) - Number(_statsSessionEntry(a).startedAt || 0));
    const metric = (icon, value, label, color = '') => `<span class="stats-date-kpi">
      <span>${icon}</span><span><b${color ? ` style="color:${color}"` : ''}>${value}</b><small>${label}</small></span>
    </span>`;
    const fact = (label, value, color = '') => `<span class="stats-char-fact">
      <small>${label}</small><b${color ? ` style="color:${color}"` : ''}>${value}</b>
    </span>`;
    const body = dates.length ? dates.map((d) => {
      const e = _statsSessionBucket(c, d) || {};
      const mergedRow = _statsRowsFor([d], { raw:true, includeHidden:true }).find(row => row.id === id);
      const cm = mergedRow?.combat || _statsNormCombat(e.combat);
      const cmAverage = combatAverages(cm);
      const hitRate = cm.attacks ? (100 * cm.hits / cm.attacks).toLocaleString('fr-FR',{ maximumFractionDigits:1 }) : 0;
      const skills = (mergedRow?.perSkill || Object.entries(e.skills || {}).map(([sk, v]) => normalizeSkillStats(sk, v)))
        .filter(s => s.rolls > 0).sort((a, b) => b.rolls - a.rolls);
      const skillTotal = skills.reduce((sum, s) => sum + s.rolls, 0);
      const skillAverage = aggregateSkillAverages([{ perSkill: skills }]);
      const skillHtml = skills.length ? `<div class="stats-skills">${skills.slice(0, 6).map(s => `
        <div class="stats-skill-row">
          <span class="stats-skill-name">${_esc(s.sk)}</span>
          <span class="stats-skill-bar"><span style="width:${skillTotal ? Math.round(s.rolls / skillTotal * 100) : 0}%"></span></span>
          <span class="stats-skill-n">${s.resultAvg != null ? `<b>${s.resultAvg.toLocaleString('fr-FR')} moy.</b> · ` : ''}${s.rolls}${s.crits ? ` · 💥${s.crits}` : ''}${s.fumbles ? ` · 💔${s.fumbles}` : ''}</span>
        </div>`).join('')}</div>` : '<div class="stats-date-empty">Aucun jet de compétence.</div>';
      const favorites = _statsFavoritesHtml(e.spells, e.emotes);
      const context = [_statsIndex.parts(d).length > 1 ? 'Partie d’une fusion' : '', _statsMissionOf(d), _statsGroupOf(d)].filter(Boolean).join(' · ') || 'Séance non reliée';
      return `<details class="stats-date">
        <summary class="stats-date-summary">
          <span class="stats-date-id"><b>📅 ${_statsSessionLabel(d)}</b><small>${_esc(context)}</small></span>
          <span class="stats-date-kpis">
            ${metric('🗡️', cm.dmgDealt, 'Dégâts', '#c9b6ff')}
            ${metric('💚', cm.heal, 'Soin', '#4fd3a6')}
            ${metric('🔮', cm.spellsCast, 'Sorts', '#bca0ff')}
            ${metric('🎲', skillTotal, 'Jets', '#7fb0ff')}
          </span>
          <span class="stats-date-rate"><b>${cm.attacks ? `${hitRate} %` : '—'}</b><small>touche</small></span>
          <span class="stats-date-chevron">⌄</span>
        </summary>
        <div class="stats-date-body">
          ${STATE.isAdmin ? `<div class="stats-date-admin">
            <button type="button" data-action="_statsCorrectDateCombat" data-id="${_esc(id)}" data-date="${_esc(d)}">✎ Corriger les compteurs</button>
            <button type="button" class="stats-date-delete" data-action="_statsDelChar" data-id="${_esc(id)}" data-date="${_esc(d)}" data-name="${_esc(name)}" data-origin="dates-modal" title="Supprimer uniquement cette séance pour ce personnage">🗑 Supprimer cette séance</button>
          </div>` : ''}
          <div class="stats-date-detail-grid">
            <section class="stats-char-detail">
              <h4>⚔️ Combat</h4>
              <div class="stats-char-facts">
                ${fact('Attaques', cm.attacks)}
                ${fact('Réussies', cm.hits, '#22c38e')}
                ${fact(cmAverage.damageAverageEstimated ? 'Dégâts / touche (hist.)' : 'Dégâts moyens', cmAverage.damageAverage == null ? '—' : cmAverage.damageAverage.toLocaleString('fr-FR'), '#c9b6ff')}
                ${fact(cmAverage.damageTakenAverageEstimated ? 'Subis / touche (hist.)' : 'Dégâts moyens subis', cmAverage.damageTakenAverage == null ? '—' : cmAverage.damageTakenAverage.toLocaleString('fr-FR'), '#a7b4c4')}
                ${fact('D20 attaque moyen', cmAverage.attackNaturalAverage == null ? '—' : cmAverage.attackNaturalAverage.toLocaleString('fr-FR'), '#7fb0ff')}
                ${fact('Critiques', cm.crits)}
                ${fact('Échecs critiques', cm.fumbles)}
                ${fact('Plus gros coup', cm.biggestHit)}
                ${fact('Dégâts subis', cm.dmgTaken)}
                ${fact('Surplus reçu ignoré', cm.damageTakenCorrection)}
                ${fact('Surplus infligé ignoré', cm.damageDealtCorrection)}
                ${fact('KO infligés', cm.kosDealt)}
                ${fact('Fois mis KO', cm.kosTaken)}
              </div>
            </section>
            <section class="stats-char-detail">
              <h4>🔮 Magie & soutien</h4>
              <div class="stats-char-facts">
                ${fact('PM dépensés', cm.pmSpent)}
                ${fact('Sorts tactiques', cm.tacticalSpells)}
                ${fact('Soutiens', cm.supportSpells)}
                ${fact('Afflictions', cm.afflictionSpells)}
                ${fact('Contrôles', cm.controlSpells)}
                ${fact('Soin produit', cm.heal, '#4fd3a6')}
              ${fact('PM régénérés', cm.manaHealed, '#8b5cf6')}
                ${fact('Sorts lancés', cm.spellsCast, '#bca0ff')}
              </div>
            </section>
            <section class="stats-char-detail stats-char-detail--skills"><h4>🎲 Compétences · moyenne ${skillAverage.resultAvg == null ? '—' : skillAverage.resultAvg.toLocaleString('fr-FR')}</h4>${skillHtml}</section>
          </div>
          ${favorites}
        </div>
      </details>`;
    }).join('') : '<div class="stats-empty">Aucune séance enregistrée.</div>';
    openModal(`📅 ${_esc(name)}`, `<div class="stats-dates">${body}</div>`, {
      subtitle: `${plural(dates.length, 'séance')} enregistrée${dates.length > 1 ? 's' : ''}`,
      accent: '#7fb0ff',
    });
  },
  _statsCorrectDateCombat: (btn) => {
    if (!STATE.isAdmin) return;
    const id = btn.dataset.id, date = btn.dataset.date;
    if (_statsRecoveryLocked([date],id)) return;
    const c = _statsData?.chars?.[id];
    const combat = _statsSessionBucket(c, date)?.combat;
    if (!id || !date || !combat) { showNotif('Compteurs de séance introuvables.', 'error'); return; }
    const input = (field, label, hint = '') => `<label class="stats-correction-field">
      <span>${label}${hint ? `<small>${hint}</small>` : ''}</span>
      <input type="text" inputmode="numeric" pattern="[0-9]*" data-stats-field="${field}" value="${Math.max(0, Math.trunc(Number(combat[field]) || 0))}">
    </label>`;
    openModal(`🧾 Corriger ${_esc(_statsCharacterName(id, c.name))}`, `
      <div class="stats-correction">
        <div class="stats-correction-note"><b>Séance du ${_statsSessionLabel(date)}</b><span>Modifie les valeurs réellement observées. Les totaux de campagne seront ajustés automatiquement.</span></div>
        <section><h4>⚔️ Actions offensives</h4><div class="stats-correction-grid">
          ${input('attacks', 'Attaques')}${input('hits', 'Réussites')}${input('crits', 'Critiques')}${input('fumbles', 'Échecs critiques')}
          ${input('dmgDealt', 'Dégâts infligés', 'PV réellement retirés')}${input('damageEvents', 'Impacts avec dégâts')}${input('kosDealt', 'KO infligés')}
        </div></section>
        <section><h4>🛡️ Défense</h4><div class="stats-correction-grid">
          ${input('attacksTaken', 'Attaques subies')}${input('attacksAvoided', 'Attaques évitées')}
          ${input('dmgTaken', 'Dégâts subis', 'PV réellement perdus')}${input('damageTakenEvents', 'Impacts reçus')}${input('kosTaken', 'Fois mis KO')}
        </div></section>
        <section><h4>✨ Ressources</h4><div class="stats-correction-grid">
          ${input('heal', 'Soin produit')}${input('spellsCast', 'Sorts lancés')}${input('pmSpent', 'PM dépensés')}
        </div></section>
        <footer class="stats-correction-actions">
          <button type="button" class="btn btn-outline" data-action="close-modal">Annuler</button>
          <button type="button" class="btn btn-primary" data-action="_statsSaveDateCombat" data-id="${_esc(id)}" data-date="${_esc(date)}">Enregistrer les corrections</button>
        </footer>
      </div>`, {
        subtitle: 'Correction manuelle et cohérente de la séance',
        accent: '#f4c430',
      });
  },
  _statsSaveDateCombat: async (btn) => {
    if (!STATE.isAdmin) return;
    const id = btn.dataset.id, date = btn.dataset.date;
    const values = {};
    for (const input of document.querySelectorAll('#modal-body [data-stats-field]')) {
      const raw = String(input.value || '').trim();
      if (!/^\d+$/.test(raw)) {
        input.focus();
        showNotif('Chaque compteur doit être un entier positif ou nul.', 'error');
        return;
      }
      values[input.dataset.statsField] = Number(raw);
    }
    btn.disabled = true;
    const done = await correctDateCombatStats(id, date, values);
    btn.disabled = false;
    if (!done) { showNotif('Échec de la correction des statistiques.', 'error'); return; }
    showNotif('Statistiques de la séance corrigées.', 'success');
    closeModalDirect();
    closeModalDirect();
    await _statsReloadAfterMutation();
  },
  // Changement de scope (campagne entière ↔ une séance) — re-rend sans relecture.
  _statsScope: (el) => { _statsRender(el.value || null); },
  _statsMissionPickerToggle: (btn) => {
    const picker = btn.closest('.stats-mission-picker');
    const menu = picker?.querySelector('.stats-mission-menu');
    if (!picker || !menu) return;
    const nextOpen = menu.hidden;
    document.querySelectorAll('.stats-mission-picker').forEach(p => {
      if (p === picker) return;
      p.classList.remove('is-open');
      p.querySelector('.stats-mission-menu')?.setAttribute('hidden', '');
      p.querySelector('.stats-mission-current')?.setAttribute('aria-expanded', 'false');
    });
    menu.hidden = !nextOpen;
    picker.classList.toggle('is-open', nextOpen);
    btn.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
    if (nextOpen) {
      const input = picker.querySelector('.stats-mission-search');
      if (input) setTimeout(() => input.focus(), 0);
    }
  },
  _statsMissionPickerSearch: (el) => {
    _statsMissionPickerSearch = el.value || '';
    const q = _norm(_statsMissionPickerSearch);
    const picker = el.closest('.stats-mission-picker');
    picker?.querySelectorAll('.stats-mission-option').forEach(opt => {
      if (opt.classList.contains('stats-mission-option--all')) return;
      opt.style.display = (!q || (opt.dataset.search || '').includes(q)) ? '' : 'none';
    });
  },
  _statsMissionPickerPick: (btn) => {
    _statsMissionPickerSearch = '';
    _statsRender(btn.dataset.scope || null);
  },
  _statsJumpSection: (btn) => {
    const id = btn.dataset.target;
    if (!id) return;
    btn.closest('.stats-section-nav')?.querySelectorAll('button')
      .forEach(b => b.classList.toggle('active', b === btn));
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  },
  _statsMvpFilter: filterMvpBoard,
  _statsMvpDetailPick: btn => changeMvpDetail(btn,_statsMvpModel),
  _statsMvpMission: btn => changeMvpDetail(btn,_statsMvpModel),
  _statsMvpSession: el => changeMvpDetail(el,_statsMvpModel),
  _statsMvpExplain: btn => toggleMvpTool(btn,'.stm-guide'),
  _statsMvpOverridePick: btn => toggleMvpTool(btn,'.stm-editor'),
  _statsMvpChoose: el => {
    el.closest('.stm-editor').querySelector('.stm-save').disabled = el.value === (_statsMvpOverrides[_statsMvpScopeKey()] || '');
  },
  _statsMvpApply: btn => _statsApplyMvp(btn),
  _statsToggleHideChar: (btn) => _statsToggleHideChar(btn.dataset.id),
  _statsHideAllDead: () => _statsHideDead(),
  _statsShowAllChars: () => _statsShowAllChars(),
  // Frise de séances : clic sur une chip → change la vue (sans relecture réseau).
  _statsSetScope: (btn) => { _statsRender(btn.dataset.scope || null); },
  // Réutiliser les séances réellement visibles, y compris après une recherche locale.
  _statsOpenSessionSummary: (btn) => {
    const scope = btn.dataset.scope;
    if (!scope) return;
    if (Object.hasOwn(_statsReturnLabels,_statsTab) && (!_statsReturn || _statsTab !== 'summary')) {
      _statsReturn = {
        tab:_statsTab,
        mvp:mvpSelection(_statsMvpModel), fromMvp:btn.classList.contains('stm-open'),
        source:scope, scope:_statsScope, scroll:document.getElementById('main-content').scrollTop, y:window.scrollY,
        groups:_statsGroupSel && new Set(_statsGroupSel), players:_statsPlayerSel && new Set(_statsPlayerSel),
        keys:_statsTab !== 'sessions' ? _statsViewKeys : [...document.querySelectorAll('#stats-root [data-session-search]:not([hidden]) .stats-v2-session-main')].map(b => b.dataset.scope)
          .sort((a,b) => _statsDateOf(b).localeCompare(_statsDateOf(a)) || Number(_statsSessionEntry(b).startedAt || 0) - Number(_statsSessionEntry(a).startedAt || 0)),
      };
    }
    _statsDrawerId = '';
    _statsDrawerSource = null;
    _statsTab = 'summary';
    setRouteSub('statistiques', 'summary');
    _statsRender(scope);
    document.getElementById('stats-root')?.scrollIntoView({ block: 'start' });
  },
  // Barre de périmètre (3 selects) : Acte → Mission → Séance ; chaque niveau
  // réinitialise les niveaux inférieurs (retombe sur le parent quand on vide).
  _statsSetScopeSel: (el) => {
    _statsReturn = null;
    const level = el.dataset.level, val = el.value;
    if (level === 'act') return _statsRender(val ? `act:${val}` : null);
    if (level === 'mission') return _statsRender(val ? `mission:${val}` : (el.dataset.act ? `act:${el.dataset.act}` : null));
    // séance
    if (val) return _statsRender(val);
    return _statsRender(el.dataset.mission ? `mission:${el.dataset.mission}` : (el.dataset.act ? `act:${el.dataset.act}` : null));
  },
  // Onglets : le contenu lourd est monté à la demande. Les données et agrégats
  // restent en mémoire, donc aucun nouvel accès réseau n'est déclenché.
  _statsSetTab: (btn) => {
    const tab = _STATS_TAB_ALIASES[btn.dataset.tab] || btn.dataset.tab;
    if (!_statsTabAllowed(tab) || tab === _statsTab) return;
    if (tab === 'sessions' && _statsReturn?.tab === 'sessions') return _statsReturnToSessions();
    _statsDrawerId = '';
    _statsTab = tab;
    if (tab === 'dice' && Object.hasOwn(rollLabels, btn.dataset.kind)) _statsDiceKind = btn.dataset.kind;
    setRouteSub('statistiques', tab);
    _statsRender(_statsScope);
    document.getElementById('stats-root')?.scrollIntoView({ block: 'start' });
  },
  _statsSessionsMode: (btn) => {
    _statsSessionsMode = btn.dataset.mode === 'chrono' ? 'chrono' : 'mission';
    _statsSessionsPendingOnly = false;
    _statsRender(_statsScope);
  },
  _statsSessionsPending: () => {
    _statsSessionsPendingOnly = !_statsSessionsPendingOnly;
    _statsRender(_statsScope);
  },
  _statsRankMode: (btn) => {
    _statsRankMode = btn.dataset.mode === 'session' ? 'session' : 'total';
    _statsRender(_statsScope);
  },
  _statsPair: el => {
    const index = Number(el.dataset.index);
    if (![0,1].includes(index) || _statsPairIds.includes(el.value)) return;
    _statsPairIds[index] = el.value;
    _statsRender(_statsScope);
    document.querySelector(`[data-change="_statsPair"][data-index="${index}"]`)?.focus({ preventScroll:true });
  },
  _statsPairShared: el => {
    _statsPairShared = el.checked;
    _statsRender(_statsScope);
    document.querySelector('#stats-root [data-change="_statsPairShared"]')?.focus({ preventScroll:true });
  },
  _statsCharacterSearch,
  _statsAuditSearch,
  _statsAuditJump: btn => {
    const panel = btn.closest('.stats-v2-data').querySelector(`[data-audit="${btn.dataset.block}"]`);
    const checkbox = panel?.querySelector('[type="checkbox"]');
    if (!checkbox) return;
    panel.querySelector('[type="search"]').value = '';
    checkbox.checked = !!panel.querySelector('[data-review="true"]');
    _statsAuditSearch(checkbox);
    panel.scrollIntoView({ block:'start' });
    checkbox.focus({ preventScroll:true });
  },
  _statsSearchSessions,
  _statsJournalPeriod: btn => {
    _statsJournalPeriod = _statsJournalPeriod === btn.dataset.period ? '' : btn.dataset.period;
    const input = btn.closest('.stx-journal').querySelector('[data-input="_statsSearchSessions"]');
    _statsSearchSessions(input);
    input.closest('.stx-session-tools').scrollIntoView({ block:'nearest' });
  },
  _statsDrawerOpen: btn => _statsOpenDossier(btn, 'profile'),
  _statsDrawerClose: _statsCloseDrawer,
  _statsDrawerStep: (btn) => _statsStepDrawer(Number(btn.dataset.step) < 0 ? -1 : 1),
  _statsDrawerTab: (btn) => {
    const tab = btn.dataset.tab;
    if (!['profile', 'sessions', 'dice', 'compare'].includes(tab)) return;
    _statsDrawerTab = tab;
    _statsDisplayDrawer();
  },
  _statsDrawerCompare: (el) => {
    _statsCompareSelection.players = [_statsDrawerId, el.value || ''];
    _statsDisplayDrawer('select');
  },
  _statsInspectRolls: btn => _statsOpenDossier(btn, btn.dataset.tab === 'profile' ? 'profile' : 'dice'),
  _statsCombatView: btn => {
    if (!Object.hasOwn(combatViews, btn.dataset.kind)) return;
    _statsCombatKind = btn.dataset.kind;
    _statsCombatSort = { index:0, dir:-1 };
    _statsRender(_statsScope);
    document.querySelector('#stats-root [data-action="_statsCombatView"][aria-pressed="true"]')?.focus({ preventScroll:true });
  },
  _statsCombatSort: btn => {
    const index = Number(btn.dataset.index ?? btn.value);
    if (!combatViews[_statsCombatKind].columns[index]) return;
    _statsCombatSort = { index, dir:_statsCombatSort.index === index ? -_statsCombatSort.dir : -1 };
    _statsRender(_statsScope);
  },
  _statsRollChart: btn => {
    _statsRollChart = btn.dataset.chart === 'timeline' ? 'timeline' : 'faces';
    _statsRender(_statsScope);
    document.querySelector('#stats-root [data-action="_statsRollChart"][aria-pressed="true"]')?.focus({ preventScroll:true });
  },
  _statsDiceKind: (btn) => {
    _statsDiceKind = Object.hasOwn(rollLabels, btn.dataset.kind) ? btn.dataset.kind : 'all';
    _statsRender(_statsScope);
    document.querySelector('#stats-root [data-action="_statsDiceKind"][aria-pressed="true"]')?.focus({ preventScroll: true });
  },
  _statsSelectMetric: btn => {
    if (!Object.hasOwn(_STATS_METRICS, btn.dataset.key)) return;
    _statsEvoMetric = btn.dataset.key;
    _statsRender(_statsScope);
    document.querySelector('#stats-root [data-action="_statsSelectMetric"][aria-pressed="true"]')?.focus({ preventScroll:true });
  },
  _statsKpiDrill: (btn) => {
    const key = ({ dmgDealt:'dmg', kosDealt:'ko', dmgTaken:'taken', attacksAvoided:'avoided' })[btn.dataset.key] || btn.dataset.key || 'impact';
    _statsRankMode = 'total';
    _statsRankSort = { key, dir: -1 };
    _statsTab = 'characters';
    setRouteSub('statistiques', 'characters');
    _statsRender(_statsScope);
    document.getElementById('stats-root')?.scrollIntoView({ block: 'start' });
  },
  _statsLinkInline: async (btn) => {
    if (!STATE.isAdmin) return;
    const sessionKey = btn.dataset.session;
    const missionId = btn.dataset.mission;
    const mission = _statsStory.find(item => item.id === missionId);
    const groupId = btn.dataset.group;
    const group = _statsQuests.find(item => item.id === groupId && item.missionId === missionId);
    if (!mission || !group || !sessionKey || _statsSessionIsLinked(sessionKey)) return;
    btn.disabled = true;
    const done = await setSessionMission(sessionKey, {
      missionId, mission: mission.titre || mission.name || '', groupId, group:_statsGroupName(group),
    });
    btn.disabled = false;
    if (!done) { showNotif('Impossible de relier cette séance.', 'error'); return; }
    _statsIndexSessions(peekStats() || _statsRaw);
    _statsRowsCache = new Map();
    showNotif('Séance reliée.', 'success');
    _statsRender(_statsScope);
  },
  _statsShare: () => {
    if (!_statsCurrentReport) return;
    _statsSharedReport = _statsCurrentReport;
    openModal('Partager les statistiques', `<div class="stx-share">
      <div class="stx-share-actions">
        <button type="button" class="is-primary" data-action="_statsExport">Copier le texte</button>
        <button type="button" data-action="_statsExportImage">Visuel PNG</button>
        <button type="button" data-action="_statsExportCsv">Tableau CSV</button>
      </div>
      <pre tabindex="0" aria-label="Aperçu du texte à copier">${_esc(reportText(_statsSharedReport))}</pre>
    </div>`, { subtitle: 'Le partage tient compte des filtres actifs.' });
  },
  // Tri du tableau de classement : re-clic sur la même colonne inverse le sens.
  _statsSortRank: (btn) => {
    const key = btn.dataset.key || btn.value;
    if (!key) return;
    _statsRankSort = { key, dir: _statsRankSort.key === key ? -_statsRankSort.dir : -1 };
    _statsRender(_statsScope);
  },
  _statsSortRolls: (btn) => {
    const table = btn.dataset.table;
    const key = btn.dataset.key || btn.value;
    if (!table || !key) return;
    const same = _statsRollSort.table === table && _statsRollSort.key === key;
    _statsRollSort = {
      table,
      key,
      dir: same ? -_statsRollSort.dir : (key === 'name' ? 1 : -1),
    };
    _statsRender(_statsScope);
  },
  // Popover « joueurs ciblés » : ouverture/fermeture (état persisté entre rendus).
  _statsRange: btn => {
    const open = btn.getAttribute('aria-expanded') === 'true';
    btn.setAttribute('aria-expanded', String(!open));
  },
  _statsPlayersPop: btn => _statsOpenFilter(btn.closest('.stats-root'), _statsPopOpen ? '' : '_statsPlayersPop'),
  _statsPlayerShortcut: (btn) => {
    const ids = String(btn.dataset.ids || '').split(',').filter(Boolean);
    if (btn.dataset.kind === 'all') _statsGroupSel = null;
    _statsPlayerSel = ids.length ? new Set(ids) : null;
    _statsRender(_statsScope);
  },
  // Popover « Mission » (avec images) : ouverture/fermeture.
  _statsMissionPop: btn => _statsOpenFilter(btn.closest('.stats-root'), _statsMissionPopOpen ? '' : '_statsMissionPop'),
  // Sélection d'une mission depuis le popover imagé (vide = toutes les missions).
  _statsScopeMission: (btn) => {
    _statsMissionPopOpen = false;
    _statsReturn = null;
    _statsRender(btn.dataset.id ? `mission:${btn.dataset.id}` : btn.dataset.act ? `act:${btn.dataset.act}` : null);
  },
  _statsResetFilters: () => {
    _statsScope = null;
    _statsPlayerSel = null;
    _statsGroupSel = null;
    _statsJournalPeriod = _statsJournalQuery = '';
    _statsReturn = null;
    _statsRender(null);
  },
  // Filtre « joueurs ciblés » : bascule un joueur (ou « Tous ») puis recalcule tout.
  _statsTogglePlayer: (btn) => {
    const menu = btn.closest('.stats-players-menu');
    const query = menu?.querySelector('.stats-filter-query')?.value;
    const scroll = menu?.scrollTop || 0;
    const id = btn.dataset.id;
    if (id === '__all') { _statsPlayerSel = null; }
    else {
      if (!_statsPlayerSel) _statsPlayerSel = new Set();
      _statsPlayerSel.has(id) ? _statsPlayerSel.delete(id) : _statsPlayerSel.add(id);
      if (!_statsPlayerSel.size) _statsPlayerSel = null;
    }
    _statsRender(_statsScope);
    const panel = document.querySelector('#stats-root .stats-players-menu');
    if (!panel) return;
    if (query) {
      const field = panel.querySelector('.stats-filter-query');
      if (field) { field.value = query; _statsFilterList(field); }
    }
    panel.scrollTop = scroll;
    panel.querySelector(`[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll:true });
  },
  // Filtre « groupes ciblés » : bascule un ou plusieurs groupes de la mission courante.
  _statsToggleGroup: (btn) => {
    const key = btn.dataset.groupKey;
    if (!key) return;
    if (key === '__all') { _statsGroupSel = null; }
    else {
      if (!_statsGroupSel) _statsGroupSel = new Set();
      _statsGroupSel.has(key) ? _statsGroupSel.delete(key) : _statsGroupSel.add(key);
      if (!_statsGroupSel.size) _statsGroupSel = null;
    }
    const scroll = btn.closest('.stats-players-menu')?.scrollTop || 0;
    _statsRender(_statsScope);
    const menu = document.querySelector('#stats-root .stats-players-menu');
    if (menu) {
      menu.scrollTop = scroll;
      menu.querySelector(`[data-group-key="${CSS.escape(key)}"]`)?.focus({ preventScroll:true });
    }
  },
  _statsPlotMode: () => {
    _statsPlotAlone = !_statsPlotAlone;
    _statsRender(_statsScope);
    document.querySelector('#stats-root [data-action="_statsPlotMode"]')?.focus({ preventScroll:true });
  },
  _statsEvoMetric: (el) => { _statsEvoMetric = el.value; _statsRender(_statsScope); },
  _statsEvolutionMode: (btn) => {
    _statsEvolutionMode = btn.dataset.mode === 'participant' ? 'participant' : 'total';
    _statsRender(_statsScope);
  },
  _statsCompareKind: (btn) => {
    _statsCompareKind = btn.dataset.kind === 'groups' ? 'groups' : 'players';
    _statsRender(_statsScope);
  },
  _statsComparePick: (el) => {
    const slot = Number(el.dataset.slot);
    if (slot !== 0 && slot !== 1) return;
    const pair = [...(_statsCompareSelection[_statsCompareKind] || [])];
    pair[slot] = el.value || el.dataset.value || '';
    _statsCompareSelection[_statsCompareKind] = pair;
    _statsRender(_statsScope);
  },
  // MJ : relie la séance à une mission de la Trame (sélecteur recherchable).
  _statsEditMission: async (btn) => {
    if (!STATE.isAdmin) return;
    const dk = btn.dataset.scope; if (!dk) return;
    let story = getCachedCollection('story');
    if (!story || !story.length) story = await loadCollection('story').catch(() => []);
    _statsStory = Array.isArray(story) ? story : [];
    const missions = (story || [])
      .filter(m => m.type === 'mission' || m.type === 'event')
      .sort(_statsStoryOrderCompare);
    const curId = _statsData?.sessions?.[dk]?.missionId || '';
    const opt = (id, ico, title, active) =>
      `<button type="button" class="stats-mp-opt${active ? ' active' : ''}" data-name="${_esc(_norm(title))}"
        data-action="_statsPickMission" data-scope="${dk}" data-mission-id="${_esc(id)}" data-mission="${_esc(title)}">
        <span class="stats-mp-ico">${ico}</span><span class="stats-mp-tt">${_esc(title)}</span>${active ? '<span class="stats-mp-check">✓</span>' : ''}</button>`;
    openModal(`📅 Séance du ${_statsSessionLabel(dk)}`, `
      <div class="stats-mp">
        <input type="text" class="stats-mp-search" placeholder="🔍 Rechercher une mission / un événement…" data-input="_statsMissionSearch" autocomplete="off">
        <div class="stats-mp-list">
          <button type="button" class="stats-mp-opt stats-mp-none${!curId ? ' active' : ''}" data-action="_statsPickMission" data-scope="${dk}" data-mission-id="" data-mission="">
            <span class="stats-mp-ico">✖</span><span class="stats-mp-tt">Aucune mission</span></button>
          ${missions.map(m => opt(m.id, m.type === 'event' ? '📖' : '🎯', m.titre || 'Mission', m.id === curId)).join('')}
          ${missions.length ? '' : '<div class="stats-mp-empty">Aucune mission dans la Trame.<br><span style="font-size:.9em">Crée d\'abord une mission (et ses groupes) dans la page <b>Trame</b>.</span></div>'}
        </div>
      </div>`, { subtitle: 'Relier la séance à un élément de la Trame', accent: '#22c38e' });
  },
  // Choix d'une mission : passe à l'étape « groupe » si la mission en a, sinon enregistre.
  _statsPickMission: async (btn) => {
    if (!STATE.isAdmin) return;
    const dk = btn.dataset.scope; if (!dk) return;
    const mid = btn.dataset.missionId || '';
    const mission = btn.dataset.mission || '';
    if (!mid) { // « Aucune mission » → efface le lien
      closeModalDirect();
      if (!await setSessionMission(dk, {})) return showNotif('Impossible de retirer le lien.', 'error');
      _statsIndexSessions(peekStats() || _statsRaw);
      _statsRender(_statsScope);
      return;
    }
    const story = getCachedCollection('story') || [];
    let quests = _statsQuests?.length ? _statsQuests : getCachedCollection('quests');
    if (!quests || !quests.length) quests = await loadCollection('quests').catch(() => []);
    _statsQuests = Array.isArray(quests) ? quests : [];
    const groupes = _statsGroupsForMission(story, quests, mid);
    if (Array.isArray(groupes) && groupes.length) { _statsGroupStep(dk, mid, mission, groupes); return; }
    closeModalDirect();
    if (!await setSessionMission(dk, { mission, missionId: mid })) return showNotif('Impossible de relier cette séance.', 'error');
    _statsIndexSessions(peekStats() || _statsRaw);
    _statsRender(_statsScope);
  },
  // Choix du groupe (étape 2).
  _statsPickGroup: async (btn) => {
    if (!STATE.isAdmin) return;
    const dk = btn.dataset.scope; if (!dk) return;
    const mid = btn.dataset.missionId || '', mission = btn.dataset.mission || '';
    const gid = btn.dataset.groupId || '', group = btn.dataset.group || '';
    closeModalDirect();
    if (!await setSessionMission(dk, { mission, missionId: mid, groupId: gid, group })) return showNotif('Impossible de relier cette séance.', 'error');
    _statsIndexSessions(peekStats() || _statsRaw);
    _statsRender(_statsScope);
  },
  // Filtre live du sélecteur de missions (sans re-render).
  _statsMissionSearch: (el) => {
    const q = _norm(el.value || '');
    document.querySelectorAll('.stats-mp-list .stats-mp-opt:not(.stats-mp-none)').forEach(b => {
      b.style.display = (!q || (b.dataset.name || '').includes(q)) ? '' : 'none';
    });
  },
  _statsAwardsConfig: () => {
    const row = ([id, label]) => `<label class="stats-award-opt">
      <input type="checkbox" data-change="_statsToggleAward" data-award-id="${id}"${_statsHiddenAwards.has(id) ? '' : ' checked'}>
      <span>${_esc(label)}</span>
    </label>`;
    openModal('🏆 Distinctions', `
      <div class="stats-award-config">
        <div class="stats-mp-hint">Choisis les distinctions affichées sur la page et dans le récap copié.</div>
        <div class="stats-award-list">${_STATS_AWARD_CATALOG.map(row).join('')}</div>
        <button type="button" class="stats-mng-link stats-award-reset" data-action="_statsShowAllAwards">Tout réafficher</button>
      </div>`, { subtitle: 'Affichage local de cette page', accent: '#f4c430' });
  },
  _statsToggleAward: (el) => {
    const id = el.dataset.awardId;
    if (!id) return;
    el.checked ? _statsHiddenAwards.delete(id) : _statsHiddenAwards.add(id);
    _statsSaveAwardPrefs();
    _statsRender(_statsScope);
  },
  _statsShowAllAwards: () => {
    _statsHiddenAwards = new Set();
    _statsSaveAwardPrefs();
    closeModalDirect();
    _statsRender(_statsScope);
  },
  _statsExport: async () => {
    if (!_statsSharedReport) return;
    const text = reportText(_statsSharedReport);
    try {
      await copyText(text);
      showNotif('Récapitulatif copié.', 'success');
    } catch {
      const area = document.querySelector('.stx-share pre');
      if (area) {
        const selection = window.getSelection();
        selection?.selectAllChildren(area);
      }
      showNotif('Copie automatique indisponible. Copie le texte sélectionné.', 'info');
    }
  },
  _statsExportCsv: () => {
    if (!_statsSharedReport) return;
    downloadReport(new Blob([reportCsv(_statsSharedReport)], { type:'text/csv;charset=utf-8' }), 'csv');
  },
  _statsExportImage: () => {
    if (!_statsSharedReport) return;
    try {
      downloadReport(reportPng(_statsSharedReport), 'png');
    } catch (err) {
      console.warn('[stats] Échec du partage PNG.', err);
      showNotif('Export image impossible.', 'error');
    }
  },
});

// Retour/Avance entre les onglets sans reconstruire la page ni relancer ses
// lectures. Le routeur considère la sous-route comme traitée quand
// preventDefault() est appelé.
document.addEventListener('app:route-sub-changed', (event) => {
  const { page, sub } = event.detail || {};
  const statsSub = _STATS_TAB_ALIASES[sub] || sub;
  if (page === 'statistiques' && document.getElementById('stats-root') && _statsTabAllowed(statsSub)) {
    event.preventDefault();
    _statsDrawerSource = null;
    _statsDrawerId = '';
    _statsTab = statsSub;
    _statsRender(_statsScope);
    document.getElementById('stats-root')?.scrollIntoView({ block: 'start' });
  }
});
