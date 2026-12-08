// ══════════════════════════════════════════════════════════════════════════════
// STATISTIQUES — page lazy (chargée à la 1re visite via FEATURE_MAP).
// Extraite de pages.js : ~270 Ko qui ne pèsent plus sur chaque démarrage.
// ══════════════════════════════════════════════════════════════════════════════
import { STATE } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { loadChars, loadCollection, loadCollectionAfter, getCachedCollection, getDocData, getDocDataSilent, replaceDoc, saveDoc, claimDocumentLease, clearDocumentLease } from '../data/firestore.js';
import { _esc, _norm, loadingHtml } from '../shared/html.js';
import { loadStats, peekStats, applyStatsLegacyRollup, resetStats, deleteCharStats, deleteCharDateStats, deleteDateStats, deleteMissionStats, correctDateCombatStats, setSessionMission } from '../shared/stats.js';
import { aggregateActionAverages, aggregateSkillAverages, aggregateVttRollDetails, combatAverages, mergeTrackedCombatStats, mergeTrackedSkillStats, mergeVttRollDetails, normalizeSkillStats, topStatTies, vttLogTimeMs } from '../shared/stats-analysis.js';
import { MVP_AXIS_GUIDE, MVP_SCORING_GUIDE, mvpCalibrationRows, scoreMvpView } from '../shared/stats-mvp.js';
import { statsBalance, statsInsights, statsRecords, statsSessionTotal, statsSpotlight, suggestStatsSessionLink } from '../shared/stats-insights.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { copyText } from '../shared/clipboard.js';
import { confirmModal, openModal, promptModal, closeModalDirect } from '../shared/modal.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';
import { characterAvatarHtml } from '../shared/portraits.js';
import { canControlCharacter, getControlledCharacters } from '../shared/character-state.js';
import { dedupeQuestParticipants } from '../shared/participants.js';
import { createEmoteLookup, normalizeEmoteCatalog, sanitizeEmoteName } from '../shared/emote-admin.js';
import PAGES, { takeRequestedStatsScope } from './pages.js';

// ── Statistiques : état léger pour la vue « par séance » (évite une relecture) ──
let _statsData = null;                 // dernier doc stats chargé (pour la modale par date)
let _statsVttLogs = [];                // journal complet : détails absents des anciens compteurs
let _statsVttLogsLoaded = false;       // évite de présenter un ancien compteur gonflé comme canonique
let _statsLegacyRollups = null;        // détails historiques persistés par scope (plus de scan complet répété)
let _statsVttDetailCache = new Map();  // scope de dates → agrégat du journal
let _statsRowsCache = new Map();       // scope de dates → lignes calculées (réutilisées entre onglets)
let _statsEmoteUrl = new Map();        // name → url (affichage de l'émote réelle)
let _statsScope = null;                // null = toute la campagne ; sinon clé date YYYY-MM-DD
let _statsLastSummary = '';            // récap texte du scope courant (export Discord)
let _statsPlayerSel = null;            // Set d'ids ciblés (null = tous les joueurs)
let _statsGroupSel = null;             // Set de groupes ciblés pour une mission (null = tous)
let _statsGroupMissionId = '';         // mission associée au filtre groupes
let _statsHiddenAwards = new Set();    // distinctions masquées localement par l'utilisateur
let _statsMvpOverrides = {};           // { scopeKey: charId } — MVP désigné à la main par le MJ (settings/mvpOverrides)
let _statsScopeRows = [];              // participants de la vue courante (pour le sélecteur de MVP manuel)
let _statsHiddenChars = new Set();     // charIds masqués des stats par le MJ (settings/statsHidden)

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
function _statsNormalizeMvpOverrides(doc) {
  const raw = doc && typeof doc === 'object' ? doc.overrides : null;
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string' && value) out[key] = value;
  }
  return out;
}

function _statsOpenMvpOverrideModal() {
  if (!STATE.isAdmin) return;
  const rows = _statsScopeRows || [];
  const current = _statsMvpOverrides[_statsMvpScopeKey()] || '';
  const list = rows.length
    ? rows.map(r => `<button type="button" class="stats-mvp-pick${r.id === current ? ' is-current' : ''}" data-action="_statsMvpSetOverride" data-id="${_esc(r.id)}">${_statsAvatar(r.id, r.name, 28)}<span>${_esc(r.name)}</span>${r.id === current ? '<em>Actuel</em>' : ''}</button>`).join('')
    : '<p class="stats-empty-inline">Aucun personnage dans cette vue.</p>';
  openModal('🏆 Désigner le MVP', `<div class="stats-mvp-pick-list">${list}</div>${current ? '<button type="button" class="stats-mvp-pick-clear" data-action="_statsMvpClearOverride">↩ Rétablir le calcul automatique</button>' : ''}`,
    { subtitle: 'Ton choix remplace le calcul pour cette vue. Les joueurs le voient.' });
}

async function _statsSaveMvpOverrides(next) {
  try {
    await saveDoc('settings', 'mvpOverrides', { overrides: next, updatedAt: Date.now() });
    _statsMvpOverrides = next;
    closeModalDirect();
    _statsRender(_statsScope);
    return true;
  } catch (error) {
    notifySaveError(error);
    return false;
  }
}

function _statsSetMvpOverride(charId) {
  if (!STATE.isAdmin || !charId) return;
  _statsSaveMvpOverrides({ ..._statsMvpOverrides, [_statsMvpScopeKey()]: charId });
}

function _statsClearMvpOverride() {
  if (!STATE.isAdmin) return;
  const key = _statsMvpScopeKey();
  if (!(key in _statsMvpOverrides)) { closeModalDirect(); return; }
  const next = { ..._statsMvpOverrides };
  delete next[key];
  _statsSaveMvpOverrides(next);
}

// Personnages masqués des stats (morts, PNJ, abandons…). Filtre toutes les vues,
// sans supprimer de données. Réversible. Stocké dans settings/statsHidden (MJ).
async function _statsSaveHiddenChars() {
  try {
    await saveDoc('settings', 'statsHidden', { ids: [..._statsHiddenChars], updatedAt: Date.now() });
    if (_statsManageIsOpen()) _statsOpenManageModal();
    const y = window.scrollY;
    _statsRender(_statsScope);
    if (Math.abs(window.scrollY - y) > 1) window.scrollTo({ top: y, behavior: 'auto' });
  } catch (error) { notifySaveError(error); }
}
function _statsToggleHideChar(id) {
  if (!STATE.isAdmin || !id) return;
  _statsHiddenChars.has(id) ? _statsHiddenChars.delete(id) : _statsHiddenChars.add(id);
  _statsSaveHiddenChars();
}
function _statsHideDead() {
  if (!STATE.isAdmin) return;
  for (const id of Object.keys(_statsData?.chars || {})) if (_statsIsDeadChar(id)) _statsHiddenChars.add(id);
  _statsSaveHiddenChars();
}
function _statsShowAllChars() {
  if (!STATE.isAdmin) return;
  _statsHiddenChars = new Set();
  _statsSaveHiddenChars();
}
let _statsVisualSummary = null;        // données du dernier rendu pour export image
let _statsVisualSummaryEnricher = null;// compléments lourds calculés uniquement lors de l'export
let _statsCmpMetric = 'dmgDealt';      // métrique du graphique comparatif (par perso)
let _statsCmpType   = 'bars';          // type du comparatif : 'bars' | 'pie'
let _statsEvoMetric = 'dmgDealt';      // métrique du comparatif missions/groupes
let _statsAnalysisMode = 'overview';   // 'overview' | 'compare'
let _statsTab = 'summary';             // summary|sessions|characters|dice|data|activity
const _STATS_TABS = ['summary', 'sessions', 'characters', 'dice', 'data', 'activity'];
// Onglets réservés au MJ (Données : corrections · Activité : connexions et implication).
const _STATS_ADMIN_TABS = new Set(['data', 'activity']);
const _statsTabAllowed = (tab) => _STATS_TABS.includes(tab) && (!_STATS_ADMIN_TABS.has(tab) || STATE.isAdmin);
const _STATS_TAB_ALIASES = { overview: 'summary', ranking: 'characters', players: 'characters', rolls: 'dice', audit: 'data' };
let _statsPopOpen = false;             // popover « joueurs ciblés » ouvert (persisté entre rendus)
let _statsMissionPopOpen = false;      // popover « Mission » (avec images) ouvert
let _statsRankSort = { key: 'dmg', dir: -1 }; // tri du tableau de classement (dir : -1 desc, 1 asc)
let _statsRankMode = 'total';          // total | session
let _statsSessionsMode = 'mission';    // mission | chrono
let _statsSessionsPendingOnly = false; // filtre MJ des séances à relier
let _statsDrawerId = '';
let _statsDrawerTab = 'profile';       // profile | sessions | dice | compare
let _statsDiceKind = 'all';            // all | skills | attacks
let _statsDrawerKeyboardBound = false;
let _statsRollSort = { table: 'skills', key: 'count', dir: -1 }; // tri des tableaux Jets & moyennes
let _statsRythmeView = 'timeline';     // vue du rythme : 'timeline' (barres) | 'pie' (camembert répartition)
let _statsEvolutionMode = 'total';     // total | participant (graphique du résumé)
let _statsCompareKind = 'players';     // 'players' | 'groups'
const _statsCompareSelection = { players: [], groups: [] };
let _statsMissionPickerSearch = '';
let _statsQuests    = [];              // groupes de mission (collection quests) pour libellés/portraits
let _statsStory     = [];              // missions de la Trame pour ordre/titres du sélecteur stats
let _statsDrawerState = new Map();     // key → état ouvert/fermé des onglets stats durant la session

let _statsPopCloserBound = false;      // listener global de fermeture du popover joueurs (une fois)
let _statsMvpDetailId = '';            // candidat actuellement affiche dans le detail MVP
let _statsMvpOutsideClose = null;      // listeners temporaires du panneau detail MVP
let _statsNavSpyCleanup = null;        // nettoyage du suivi de section active
let _statsLoadRevision = 0;            // ignore les compléments async d'une ancienne ouverture
let _statsAdventureId = '';            // évite de réutiliser le journal d'une autre aventure


// Avatar (rond) d'un perso par id — devant son nom dans les chips/graphiques.
function _statsUnbindMvpOutsideClose() {
  if (!_statsMvpOutsideClose) return;
  document.removeEventListener('pointerdown', _statsMvpOutsideClose.pointer, true);
  document.removeEventListener('keydown', _statsMvpOutsideClose.key, true);
  _statsMvpOutsideClose = null;
}
function _statsCloseMvpDetail(root) {
  const drawer = root?.querySelector('.stats-mvp-stack > .stats-drawer[open]');
  if (!drawer) return false;
  drawer.open = false;
  _statsDrawerState.set(drawer.dataset.drawerKey || 'mvp-detail', false);
  return true;
}
function _statsBindMvpOutsideClose(root) {
  _statsUnbindMvpOutsideClose();
  if (!root) return;
  const cleanupIfDetached = () => {
    if (root.isConnected) return false;
    _statsUnbindMvpOutsideClose();
    return true;
  };
  const pointer = (event) => {
    if (cleanupIfDetached()) return;
    const drawer = root.querySelector('.stats-mvp-stack > .stats-drawer[open]');
    if (!drawer || drawer.contains(event.target)) return;
    _statsCloseMvpDetail(root);
  };
  const key = (event) => {
    if (cleanupIfDetached() || event.key !== 'Escape') return;
    if (_statsCloseMvpDetail(root)) event.preventDefault();
  };
  document.addEventListener('pointerdown', pointer, true);
  document.addEventListener('keydown', key, true);
  _statsMvpOutsideClose = { pointer, key };
}

function _statsUnbindNavSpy() {
  if (!_statsNavSpyCleanup) return;
  _statsNavSpyCleanup();
  _statsNavSpyCleanup = null;
}

// Ferme le popover « joueurs ciblés » sur un clic hors du popover (installé une fois).
function _statsBindPopCloser() {
  if (_statsPopCloserBound) return;
  _statsPopCloserBound = true;
  document.addEventListener('click', (e) => {
    const root = document.getElementById('stats-root');
    if (!root?.querySelector('.stats-pop.open')) return;
    if (!e.target.closest('.stats-pop')) {
      root.querySelectorAll('.stats-pop.open').forEach(p => p.classList.remove('open'));
      _statsPopOpen = false; _statsMissionPopOpen = false;
    }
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
  const stored = _statsSessionEntry(sessionKey).date;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(stored || ''))) return stored;
  const prefix = String(sessionKey || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(prefix) ? prefix : '';
}
function _statsSessionBucket(char, sessionKey) {
  return char?.bySession?.[sessionKey] || char?.byDate?.[sessionKey] || null;
}
function _statsAllSessionKeys() {
  const keys = new Set();
  Object.values(_statsData?.chars || {}).forEach(char => {
    Object.keys(char?.byDate || {}).forEach(key => keys.add(key));
    Object.keys(char?.bySession || {}).forEach(key => keys.add(key));
  });
  return [...keys].sort((a, b) => {
    const dateCmp = _statsDateOf(b).localeCompare(_statsDateOf(a));
    if (dateCmp) return dateCmp;
    return Number(_statsSessionEntry(b).startedAt || 0) - Number(_statsSessionEntry(a).startedAt || 0)
      || b.localeCompare(a);
  });
}
function _statsSessionTime(sessionKey) {
  const startedAt = Number(_statsSessionEntry(sessionKey).startedAt) || 0;
  if (!startedAt) return '';
  return new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' }).format(new Date(startedAt));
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
  const weekday = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' }).format(date).replace('.', '').toUpperCase();
  const short = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' }).format(date);
  const long = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(date);
  return { weekday, date: short, long };
}

// Mission d'une séance (libellé MJ), ou '' si non renseignée.
const _statsMissionOf = (sessionKey) => (sessionKey && _statsData?.sessions?.[sessionKey]?.mission) || '';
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
const _statsMissionDates = (mid) => Object.entries(_statsData?.sessions || {}).filter(([, s]) => s?.missionId === mid).map(([dk]) => dk);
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
  for (const s of Object.values(_statsData?.sessions || {})) {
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
function _statsGroupMembersMiniHtml(g = {}) {
  const charById = new Map((STATE.characters || []).map(c => [c.id, c]));
  const parts = dedupeQuestParticipants(g.participants || []);
  return parts.slice(0, 5).map(p => {
    const char = p.charId ? charById.get(p.charId) : null;
    const avatarData = char || p;
    return characterAvatarHtml(avatarData, {
      size: 18,
      className: 'stats-chip-group-avatar',
      title: avatarData.nom || p.nom || '?',
      border: '1px solid rgba(255,255,255,.16)',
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
  dmgDealt:   { lbl: 'Dégâts infligés',     color: '#c9b6ff' },
  attacks:    { lbl: 'Attaques',            color: '#ff9d7a' },
  heal:       { lbl: 'Soin prodigué',       color: '#4fd3a6' },
  spellsCast: { lbl: 'Sorts lancés',        color: '#bca0ff' },
  tacticalSpells: { lbl: 'Sorts tactiques', color: '#d8c7ff' },
  supportSpells: { lbl: 'Soutien',          color: '#4fd3a6' },
  afflictionSpells: { lbl: 'Afflictions',   color: '#c084fc' },
  controlSpells: { lbl: 'Contrôles',        color: '#7fb0ff' },
  kosDealt:   { lbl: 'KO infligés',         color: '#ef4444' },
  dmgTaken:   { lbl: 'Dégâts subis',        color: '#9aa0aa' },
  attacksTaken: { lbl: 'Attaques subies',   color: '#a7b4c4' },
  attacksAvoided: { lbl: 'Attaques évitées', color: '#7fb0ff' },
  rolls:      { lbl: 'Jets de compétence',  color: '#7fb0ff' },
};
const _statsMetricVal = (r, key) => key === 'rolls' ? r.sRolls : (r.combat[key] || 0);
const _STATS_AWARD_PREF_KEY = 'lgj.stats.hiddenAwards';
const _STATS_AWARD_CATALOG = [
  ['dmg', 'Plus gros frappeur'],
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
  try { localStorage.setItem(_STATS_AWARD_PREF_KEY, JSON.stringify([..._statsHiddenAwards])); } catch {}
}

function _statsNormCombat(cm = {}) {
  const n = _statsNum;
  return {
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
}
const _statsFmtDate = (sessionKey) => {
  const date = _statsDateOf(sessionKey);
  if (!date) return 'Date inconnue';
  const [y, m, d] = date.split('-');
  return `${d}/${m}/${y}`;
};

// Jauge circulaire (donut) — pct 0-100 + couleur d'accent. Optionnellement un
// sous-label. Utilisée pour le taux de réussite (héro + carte perso).
function _statsGauge(pct, color = '#22c38e', size = 92, stroke = 9, sub = '') {
  const r = size / 2 - stroke, cx = size / 2;
  const circ = 2 * Math.PI * r;
  const off = circ * (1 - Math.max(0, Math.min(100, _statsNum(pct))) / 100);
  const big = Math.round(size * 0.24);
  return `<svg class="stats-gauge" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="var(--border)" stroke-width="${stroke}"/>
    <circle cx="${cx}" cy="${cx}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"
      stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}" transform="rotate(-90 ${cx} ${cx})"/>
    <text x="${cx}" y="${sub ? cx - big * 0.28 : cx}" text-anchor="middle" dominant-baseline="central"
      class="stats-gauge-val" style="font-size:${big}px">${_statsNum(pct)}%</text>
    ${sub ? `<text x="${cx}" y="${cx + big * 0.62}" text-anchor="middle" dominant-baseline="central" class="stats-gauge-sub" style="font-size:${Math.round(size * 0.1)}px">${sub}</text>` : ''}
  </svg>`;
}

// Mini-histogramme du handoff : une barre par séance, sans dépendance graphique.
function _statsMiniBars(vals) {
  if (!Array.isArray(vals) || vals.length < 2) return '<span class="stats-kpi-mini" aria-hidden="true"></span>';
  const max = Math.max(...vals, 1);
  return `<span class="stats-kpi-mini" aria-hidden="true">${vals.map(value => `<i style="height:${Math.max(6, Number(value || 0) / max * 100)}%"></i>`).join('')}</span>`;
}

// Sélecteur de métrique (comparatif / évolution) — data-change → re-render.
function _statsMetricSelect(cur, action) {
  return `<select class="stats-chart-sel" data-change="${action}">
    ${Object.entries(_STATS_METRICS).map(([k, m]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${m.lbl}</option>`).join('')}</select>`;
}


// Somme les miroirs byDate d'un perso sur un ensemble de dates → même forme
// que le total campagne (combat/skills/spells/emotes).
function _statsSumByDates(c, dates) {
  const acc = {};
  for (const dk of dates) {
    const bd = _statsSessionBucket(c, dk); if (!bd) continue;
    for (const [grp, obj] of Object.entries(bd)) {
      if (!obj || typeof obj !== 'object') continue;
      const a = (acc[grp] ??= {});
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === 'number') {
          a[k] = grp === 'combat' && (k === 'biggestHit' || k === 'biggestTaken')
            ? Math.max(a[k] || 0, v)
            : (a[k] || 0) + v;
        }
        else if (v && typeof v === 'object') {
          const a2 = (a[k] ??= {});
          for (const [k2, v2] of Object.entries(v)) if (typeof v2 === 'number') {
            a2[k2] = grp === 'combat' && (k2 === 'biggestHit' || k2 === 'biggestTaken')
              ? Math.max(a2[k2] || 0, v2)
              : (a2[k2] || 0) + v2;
          }
        }
      }
    }
  }
  return acc;
}

// Construit les lignes/cartes de stats pour un scope. `dateKeys` : null = campagne
// (totaux) ; sinon tableau de dates → somme des séances (une ou une mission entière).
function _statsRowsFor(dateKeys, { includeHidden = false } = {}) {
  const num = _statsNum;
  const detailKey = dateKeys ? [...dateKeys].sort().join('|') : '*';
  if (_statsRowsCache.has(detailKey)) return _statsFilterHidden(_statsRowsCache.get(detailKey), includeHidden);
  let vttDetails = _statsVttDetailCache.get(detailKey);
  if (!vttDetails && _statsLegacyRollups) {
    const sources = dateKeys
      ? dateKeys.map(key => _statsLegacyRollups[key]).filter(Boolean)
      : [_statsLegacyRollups['*']].filter(Boolean);
    vttDetails = sources.length ? mergeVttRollDetails(sources) : { byCharacter: {}, relevantLogs: 0 };
    _statsVttDetailCache.set(detailKey, vttDetails);
  }
  if (!vttDetails) {
    const names = new Map();
    const addName = (name, charId) => {
      const key = _norm(name || '');
      if (!key) return;
      names.set(key, names.has(key) ? '' : charId);
    };
    for (const [charId, char] of Object.entries(_statsData?.chars || {})) {
      addName(char?.name, charId);
      const live = _statsCharacterById(charId);
      addName(live?.nom || live?.name, charId);
    }
    const resolveCharacterId = (log, kind) => {
      const direct = kind === 'attack' ? log?.sourceCharacterId : log?.characterId;
      if (direct && _statsData?.chars?.[direct]) return direct;
      const deltaIds = Object.keys(log?.statsDelta?.chars || {}).filter(charId => _statsData?.chars?.[charId]);
      if (deltaIds.length === 1) return deltaIds[0];
      // Un PNJ ou une créature homonyme ne doit jamais donner ses actions à un
      // personnage. Les invocations restent attribuables via statsDelta ci-dessus.
      if (kind === 'attack' && (log?.sourceNpcId || log?.sourceBeastId)) return '';
      const name = kind === 'attack'
        ? (log?.attackerName || log?.casterName || log?.characterName)
        : (log?.characterName || log?.charName);
      return names.get(_norm(name || '')) || '';
    };
    const hasManualCombatCorrection = (charId, date, kind) => {
      const combat = _statsSessionBucket(_statsData?.chars?.[charId], date)?.combat || {};
      return _statsNum(kind === 'taken' ? combat.manualDamageTaken : combat.manualDamageDealt) > 0;
    };
    const isCharacterLogExcluded = (charId, date, log) => {
      const charStats = _statsData?.chars?.[charId] || {};
      const recordedDates = [...Object.keys(charStats.byDate || {}), ...Object.keys(charStats.bySession || {})];
      // En vue campagne, ne jamais ressusciter depuis le journal des essais VTT,
      // séances supprimées ou anciennes données absentes des stats du personnage.
      // Les personnages vraiment legacy (aucun byDate) gardent le repli complet.
      if (!dateKeys && recordedDates.length && !_statsSessionBucket(charStats, date)) return true;
      const cutoff = _statsNum(charStats.vttLogCutoffs?.[date]);
      const logTime = vttLogTimeMs(log?.createdAt);
      return cutoff > 0 && logTime != null && logTime <= cutoff;
    };
    vttDetails = aggregateVttRollDetails(_statsVttLogs, {
      dateKeys,
      resolveCharacterId,
      hasManualCombatCorrection,
      isCharacterLogExcluded,
    });
    _statsVttDetailCache.set(detailKey, vttDetails);
  }
  const rows = Object.entries(_statsData?.chars || {}).map(([id, c]) => {
    const src = dateKeys ? _statsSumByDates(c, dateKeys) : c;   // même forme : combat/skills/spells/emotes
    const skills = src.skills || {};
    const logDetails = vttDetails.byCharacter[id] || {};
    const skillNames = new Set([...Object.keys(skills), ...Object.keys(logDetails.skills || {})]);
    const perSkill = [...skillNames].map(sk => {
      const v = mergeTrackedSkillStats(skills[sk] || {}, logDetails.skills?.[sk] || {});
      return normalizeSkillStats(sk, v);
    }).sort((a, b) => b.rolls - a.rolls);
    const combat = _statsNormCombat(mergeTrackedCombatStats(src.combat || {}, logDetails.combat || {}));
    const loggedCombat = logDetails.combat || {};
    const spells = Object.entries(src.spells || {}).map(([n, v]) => ({ n, c: num(v) })).sort((a, b) => b.c - a.c);
    const emotes = Object.entries(src.emotes || {}).map(([n, v]) => ({ n, c: num(v) })).sort((a, b) => b.c - a.c);
    const emoteTotal = emotes.reduce((s, e) => s + e.c, 0);
    const hasDates = Object.keys(c.byDate || {}).length > 0 || Object.keys(c.bySession || {}).length > 0;
    const skillAverages = aggregateSkillAverages([{ perSkill }]);
    // Pour « Jets & moyennes », le journal complet est la source canonique des
    // actions : une attaque ou un sort lancé vaut exactement 1, même en zone.
    // Les compteurs persistés restent utilisés ailleurs pour leurs totaux métier.
    const hasCompleteVttDetails = _statsVttLogsLoaded || !!_statsLegacyRollups;
    const actionCombat = hasCompleteVttDetails ? {
      attacks: num(loggedCombat.attackActions),
      attackRolls: num(loggedCombat.attackRolls),
      attackRollTotal: num(loggedCombat.attackRollTotal),
      attackResultRolls: num(loggedCombat.attackResultRolls),
      attackResultTotal: num(loggedCombat.attackResultTotal),
      crits: num(loggedCombat.crits),
      fumbles: num(loggedCombat.fumbles),
      attackHist: Array.isArray(loggedCombat.attackHist) ? loggedCombat.attackHist : [],
    } : combat;
    const actionExtrasSource = hasCompleteVttDetails ? loggedCombat : combat;
    const actionExtras = {
      rolls: num(actionExtrasSource.supplementalRolls),
      trackedRolls: num(actionExtrasSource.supplementalRolls),
      naturalTotal: num(actionExtrasSource.supplementalNaturalTotal),
      resultRolls: num(actionExtrasSource.supplementalResultRolls),
      resultTotal: num(actionExtrasSource.supplementalResultTotal),
      crits: num(actionExtrasSource.supplementalCrits),
      fumbles: num(actionExtrasSource.supplementalFumbles),
      hist: Array.isArray(actionExtrasSource.supplementalHist) ? actionExtrasSource.supplementalHist : [],
    };
    const combatActionCount = hasCompleteVttDetails ? num(loggedCombat.canonicalActions) : null;
    const actionAverages = aggregateActionAverages(skillAverages, actionCombat, actionExtras);
    return {
      id, name: _statsCharacterName(id, c.name),
      // Une seule source pour les totaux de compétences : le même agrégat que
      // celui des cartes de moyenne et du calcul MVP.
      sRolls: skillAverages.rolls,
      sCrits: skillAverages.crits,
      sFumbles: skillAverages.fumbles,
      perSkill, skillAverages, actionAverages, actionCombat, actionExtras, combatActionCount,
      combat, spells, emotes, emoteTotal, hasDates,
    };
  }).filter(r => r.sRolls > 0 || r.combat.attacks > 0 || r.combat.attacksTaken > 0 || r.combat.dmgTaken > 0 || r.combat.heal > 0 || r.combat.spellsCast > 0 || r.emotes.length);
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
  try { return `${uid}:${crypto.randomUUID()}`; }
  catch { return `${uid}:${Date.now()}:${Math.random().toString(36).slice(2)}`; }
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
  if (typeof value === 'number') return value === 0 ? undefined : value;
  if (typeof value === 'boolean') return value ? true : undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const compact = {};
  for (const [key, child] of Object.entries(value)) {
    const next = _statsCompactRollupValue(child);
    if (next !== undefined && (typeof next !== 'object' || Object.keys(next).length)) compact[key] = next;
  }
  return Object.keys(compact).length ? compact : undefined;
}

function _statsBuildLegacyRollups(logs) {
  _statsLegacyRollups = null;
  _statsVttLogs = Array.isArray(logs) ? logs : [];
  _statsVttLogsLoaded = true;
  _statsVttDetailCache = new Map();
  _statsRowsCache = new Map();

  _statsRowsFor(null, { includeHidden: true });
  for (const key of _statsAllSessionKeys()) _statsRowsFor([key], { includeHidden: true });

  const scopes = {};
  for (const [key, detail] of _statsVttDetailCache) {
    // Les combinaisons mission sont recalculables par fusion des séances ; on ne
    // persiste que campagne (*) et scopes unitaires.
    if (key === '*' || !key.includes('|')) {
      const compact = _statsCompactRollupValue(detail);
      if (compact) scopes[key] = compact;
    }
  }
  return scopes;
}

function _statsMergeLegacyScopes(baseScopes = {}, nextScopes = {}) {
  const merged = { ...baseScopes };
  for (const [key, detail] of Object.entries(nextScopes || {})) {
    merged[key] = mergeVttRollDetails([baseScopes?.[key], detail].filter(Boolean));
  }
  return merged;
}

function _statsLogTime(log) {
  return vttLogTimeMs(log?.createdAt) ?? 0;
}

async function _statsPersistLegacyRollups(logs, {
  baseScopes = {}, sourceThroughMs = 0, sourceBoundaryIds = [], sourceLogCount = 0,
  applyCorrections = true,
} = {}) {
  const nextScopes = _statsBuildLegacyRollups(logs);
  const scopes = _statsMergeLegacyScopes(baseScopes, nextScopes);
  const maxLogTime = Math.max(sourceThroughMs, ...logs.map(_statsLogTime));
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
  if (applyCorrections) {
    const corrected = await applyStatsLegacyRollup(scopes, STATS_ROLLUP_VERSION);
    if (!corrected) throw new Error('Correction du rollup refusée');
  }
  _statsLegacyRollups = scopes;
  _statsVttLogs = [];
  _statsVttLogsLoaded = false;
  _statsVttDetailCache = new Map();
  _statsRowsCache = new Map();
  return scopes;
}

function _statsNeedsVttBackfill(data) {
  return Object.values(data?.chars || {}).some(char => {
    const missingSkillDetail = Object.values(char?.skills || {})
      .some(skill => _statsNum(skill?.trackedRolls) < _statsNum(skill?.rolls));
    const combat = char?.combat || {};
    // Le journal est nécessaire même si les compteurs détaillés semblent complets :
    // les anciennes actions multicibles pouvaient remplir ces compteurs par cible.
    const needsCanonicalCombatActions = _statsNum(combat.attacks) > 0;
    const missingAttackDetail = _statsNum(combat.attackRolls) < _statsNum(combat.attacks)
      || _statsNum(combat.attackResultRolls) < _statsNum(combat.attacks);
    const damageEvents = _statsNum(combat.damageEvents);
    const missingDamageDetail = damageEvents < _statsNum(combat.hits)
      || (!damageEvents && _statsNum(combat.dmgDealt) > 0);
    // Le journal permet également de retirer l'overkill des anciens compteurs
    // de dégâts subis (valeur du jet au lieu des PV réellement perdus).
    const needsDamageTakenReconciliation = _statsNum(combat.dmgTaken) > 0;
    // Les anciens soins et sorts de soutien n'enregistraient leur d20 que dans
    // le journal VTT. On le recharge donc dès qu'un personnage en a lancé afin
    // que leurs réussites/échecs critiques rejoignent les temps forts.
    const needsSupplementalActionDetail = _statsNum(combat.spellsCast) > 0
      || _statsNum(combat.heal) > 0
      || _statsNum(combat.supportSpells) > 0
      || _statsNum(combat.tacticalSpells) > 0;
    return missingSkillDetail
      || needsCanonicalCombatActions
      || missingAttackDetail
      || missingDamageDetail
      || needsDamageTakenReconciliation
      || needsSupplementalActionDetail;
  });
}

function _statsAggregateRows(rows = []) {
  const combat = rows.reduce((g, r) => {
    for (const k in g) g[k] += (r.combat[k] || 0);
    return g;
  }, {
    attacks: 0, hits: 0, crits: 0, fumbles: 0,
    attackRolls: 0, attackRollTotal: 0, attackResultRolls: 0, attackResultTotal: 0,
    dmgDealt: 0, dmgTaken: 0, kosDealt: 0, kosTaken: 0,
    damageEvents: 0, damageTotal: 0, damageTakenEvents: 0, damageTakenTotal: 0,
    damageTakenCorrection: 0, damageDealtCorrection: 0,
    attacksTaken: 0, attacksAvoided: 0,
    spellsCast: 0, tacticalSpells: 0, supportSpells: 0, afflictionSpells: 0, controlSpells: 0,
    pmSpent: 0, heal: 0, biggestHit: 0, biggestTaken: 0
  });
  combat.biggestHit = Math.max(0, ...rows.map(r => r.combat.biggestHit || 0));
  combat.biggestTaken = Math.max(0, ...rows.map(r => r.combat.biggestTaken || 0));
  const actionCombat = rows.reduce((total, row) => {
    for (const key of ['attacks', 'crits', 'fumbles', 'attackRolls', 'attackRollTotal', 'attackResultRolls', 'attackResultTotal']) {
      total[key] += _statsNum(row.actionCombat?.[key]);
    }
    return total;
  }, { attacks: 0, crits: 0, fumbles: 0, attackRolls: 0, attackRollTotal: 0, attackResultRolls: 0, attackResultTotal: 0 });
  const combatActionCount = (_statsVttLogsLoaded || !!_statsLegacyRollups)
    ? rows.reduce((total, row) => total + _statsNum(row.combatActionCount), 0)
    : null;
  const skills = aggregateSkillAverages(rows);
  const actionExtras = rows.reduce((total, row) => {
    for (const key of ['rolls', 'trackedRolls', 'naturalTotal', 'resultRolls', 'resultTotal', 'crits', 'fumbles']) {
      total[key] += _statsNum(row.actionExtras?.[key]);
    }
    return total;
  }, { rolls: 0, trackedRolls: 0, naturalTotal: 0, resultRolls: 0, resultTotal: 0, crits: 0, fumbles: 0 });
  const hitRate = combat.attacks ? Math.round(combat.hits / combat.attacks * 100) : 0;
  return { combat, skills, actionCombat, actionExtras, combatActionCount, hitRate };
}

// Classement top 5 homogène (sorts / compétences / émotes).
function _statsPodium(title, entries, render, opts = {}) {
  const rdr = render || ((l) => _esc(l));
  const labelOf = (e) => Array.isArray(e) ? e[0] : e?.n;
  const countOf = (e) => Array.isArray(e) ? e[1] : e?.c;
  const body = entries.length
    ? entries.slice(0, 5).map((e, i) => {
      const label = labelOf(e);
      const meta = opts.meta ? opts.meta(e, i) : '';
      return `<div class="stats-pod-row${i === 0 ? ' is-first' : ''}">
        <span class="stats-pod-rank">${i + 1}</span>
        <span class="stats-pod-main"><span class="stats-pod-name">${rdr(label)}</span>${meta}</span>
        <span class="stats-pod-n"><b>${countOf(e) || 0}</b><small>fois</small></span>
      </div>`;
    }).join('')
    : '<div class="stats-pod-empty">Aucune donnée</div>';
  return `<section class="stats-pod" style="--pod-accent:${opts.accent || '#7fb0ff'}">
    <div class="stats-pod-head">
      <span class="stats-pod-icon">${opts.icon || '🏅'}</span>
      <span class="stats-pod-title">${title}<small>Top 5</small></span>
    </div>
    <div class="stats-pod-list">${body}</div>
  </section>`;
}

function _statsBindRenderedInteractions(root) {
  _statsUnbindMvpOutsideClose();
  _statsUnbindNavSpy();
  _statsBindMvpOutsideClose(root);
  _statsBindNavSpy(root);
  _statsBindPopCloser();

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

  if (!_statsDrawerKeyboardBound) {
    _statsDrawerKeyboardBound = true;
    document.addEventListener('keydown', event => {
      if (!_statsDrawerId || !document.querySelector('#stats-root .stats-v2-drawer')) return;
      if (/INPUT|TEXTAREA|SELECT/.test(event.target?.tagName) || event.target?.isContentEditable) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        _statsDrawerId = '';
        _statsRender(_statsScope);
        return;
      }
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const ids = [...document.querySelectorAll('#stats-root [data-action="_statsDrawerOpen"]')].map(button => button.dataset.id).filter(Boolean);
      const current = ids.indexOf(_statsDrawerId);
      if (current < 0 || ids.length < 2) return;
      _statsDrawerId = ids[(current + (event.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length];
      _statsRender(_statsScope);
    });
  }
}

function _statsSessionModels(sessionKeys = [], selectedIds = null) {
  return sessionKeys.map(key => {
    const rows = _statsRowsFor([key]).filter(row => !selectedIds?.size || selectedIds.has(row.id));
    const stored = _statsSessionEntry(key);
    return {
      key, rows, ...stored,
      dateLabel: _statsSessionLabel(key),
      missionLabel: _statsMissionOf(key) || 'Séance non reliée',
      groupLabel: _statsGroupOf(key),
      total: statsSessionTotal(rows),
    };
  }).filter(session => session.rows.length);
}

function _statsHistogramHtml(hist = [], { tone = 'all' } = {}) {
  const values = Array.from({ length: 20 }, (_, index) => Number(hist?.[index]) || 0);
  const max = Math.max(1, ...values);
  const total = values.reduce((sum, value) => sum + value, 0);
  return `<div class="stats-v2-hist is-${tone}" aria-label="Histogramme des faces du d20">
    ${values.map((value, index) => `<div class="stats-v2-face${index === 0 ? ' is-fumble' : index === 19 ? ' is-crit' : ''}" title="Face ${index + 1} : ${value}"><span>${value || ''}</span><i style="height:${Math.max(value ? 5 : 0, Math.round(value / max * 100))}%"></i><b>${index + 1}</b></div>`).join('')}
  </div><p class="stats-v2-coverage">${total.toLocaleString('fr-FR')} résultat${total > 1 ? 's' : ''} naturel${total > 1 ? 's' : ''} détaillé${total > 1 ? 's' : ''}</p>`;
}

function _statsSessionsV2Html(sessionKeys, selectedIds = null) {
  const sessions = _statsSessionModels(sessionKeys, selectedIds)
    .sort((a, b) => _statsDateOf(b.key).localeCompare(_statsDateOf(a.key)) || b.key.localeCompare(a.key));
  const pending = sessions.filter(session => !session.missionId);
  const linked = sessions.filter(session => session.missionId);
  const missionOptions = _statsMissionList();
  const row = session => {
    const mvp = scoreMvpView({ rows: session.rows, autoCalibrate: true })
      .find(result => result.eligible !== false && result.details?.confidence?.level !== 'low');
    const visibleParticipants = session.rows.slice(0, 6);
    const participants = visibleParticipants.map(item => _statsAvatar(item.id, item.name, 28)).join('');
    const extraParticipants = Math.max(0, session.rows.length - visibleParticipants.length);
    const date = _statsSessionDateParts(session.key);
    const time = _statsSessionTime(session.key);
    const suggestion = suggestStatsSessionLink(session, _statsQuests, sessions);
    const inlineLink = STATE.isAdmin ? `<div class="stats-v2-linker">
      <select data-stats-link-mission aria-label="Mission">${missionOptions.map(mission => `<option value="${_esc(mission.id)}"${(session.missionId || suggestion.missionId) === mission.id ? ' selected' : ''}>${_esc(mission.name)}</option>`).join('')}</select>
      <button type="button" data-action="_statsLinkInline" data-session="${_esc(session.key)}" data-group="${_esc(session.groupId || suggestion.groupId)}">${session.missionId ? 'Modifier' : 'Relier'}</button>
    </div>` : '';
    return `<article class="stats-v2-session${session.missionId ? '' : ' is-pending'}">
      <button type="button" class="stats-v2-session-main" data-action="_statsOpenSessionSummary" data-scope="${_esc(session.key)}">
        <time><small>${_esc(date.weekday)}.</small><b>${_esc(date.date)}</b></time>
        <span class="stats-v2-session-copy"><b>${_esc(session.missionId ? (session.groupLabel || 'Groupe non renseigné') : 'Groupe à préciser')}</b><small>${time ? `${_esc(time.replace(':', ' h '))} · ` : ''}${session.rows.length} joueur${session.rows.length > 1 ? 's' : ''}${!session.missionId ? ' · À relier' : ''}</small></span>
        <span class="stats-v2-participants">${participants}${extraParticipants ? `<i>+${extraParticipants}</i>` : ''}</span>
        <span class="stats-v2-session-metric is-dmg"><b>${session.total.dmg || '—'}</b><small>Dégâts</small></span>
        <span class="stats-v2-session-metric is-ko"><b>${session.total.ko || '—'}</b><small>KO</small></span>
        <span class="stats-v2-session-metric is-heal"><b>${session.total.heal || '—'}</b><small>Soin</small></span>
        <span class="stats-v2-session-metric is-taken"><b>${session.total.taken || '—'}</b><small>Encaissé</small></span>
        <span class="stats-v2-session-mvp">${mvp ? `${_statsAvatar(mvp.id, mvp.name, 28)}<span><small>MVP</small><b>${_esc(mvp.name)}</b></span>` : '<span><small>MVP</small><b>—</b></span>'}</span>
        <span class="stats-v2-session-chevron">›</span>
      </button>${!session.missionId ? inlineLink : ''}
    </article>`;
  };
  const grouped = new Map();
  linked.forEach(session => {
    const mission = missionOptions.find(item => item.id === session.missionId);
    const actLabel = _statsActLabel(mission?.story);
    const act = grouped.get(actLabel) || new Map();
    const entry = act.get(session.missionId) || { mission, name: session.missionLabel, sessions: [] };
    entry.sessions.push(session);
    act.set(session.missionId, entry);
    grouped.set(actLabel, act);
  });
  const missionSection = ({ mission, name, sessions: list }) => {
    const total = statsSessionTotal(list.flatMap(item => item.rows));
    const groups = [...new Set(list.map(item => item.groupLabel).filter(Boolean))];
    return `<section class="stats-v2-mission-session">
      <header class="stats-v2-mission-session-head">
        ${_statsMissionArtHtml(mission || { name }, 38)}
        <span class="stats-v2-mission-session-copy"><b>${_esc(name)}</b><small>${list.length} séance${list.length > 1 ? 's' : ''} · ${total.dmg.toLocaleString('fr-FR')} dégâts · ${total.ko.toLocaleString('fr-FR')} KO · ${total.down.toLocaleString('fr-FR')} PJ à terre</small></span>
        <span class="stats-v2-mission-groups">${groups.map((group, index) => `<i style="--gc:${['#5795ff','#ff9544','#b985ff'][index % 3]}">${_esc(group)}</i>`).join('')}</span>
        <button type="button" data-action="_statsSetScope" data-scope="mission:${_esc(mission?.id || list[0]?.missionId || '')}">Bilan <span>›</span></button>
      </header>${list.map(row).join('')}
    </section>`;
  };
  const missionBody = [...grouped.entries()].map(([act, missions]) => `<div class="stats-v2-act-group"><h3>${_esc(act)}</h3>${[...missions.values()].map(missionSection).join('')}</div>`).join('');
  const chronoBody = sessions.length ? `<section class="stats-v2-mission-session stats-v2-session-chrono">${sessions.map(row).join('')}</section>` : '';
  const showPending = STATE.isAdmin && pending.length && _statsSessionsMode === 'mission';
  const body = _statsSessionsPendingOnly
    ? (pending.length ? `<div class="stats-v2-pending stats-v2-pending--only">${pending.map(row).join('')}</div>` : '<p class="stats-empty-inline">Toutes les séances sont reliées.</p>')
    : (_statsSessionsMode === 'chrono' ? chronoBody : missionBody);
  return `<section class="stats-v2-section">
    <header class="stats-v2-title"><div><h2>Journal des séances</h2><small>${sessions.length} séance${sessions.length > 1 ? 's' : ''}</small></div><nav>
      ${STATE.isAdmin && pending.length ? `<button type="button" class="stats-v2-pending-filter${_statsSessionsPendingOnly ? ' on' : ''}" data-action="_statsSessionsPending">△ À relier · ${pending.length}</button>` : ''}
      <span class="stats-v2-session-modes"><button type="button" class="${_statsSessionsMode === 'mission' ? 'on' : ''}" data-action="_statsSessionsMode" data-mode="mission">Par mission</button><button type="button" class="${_statsSessionsMode === 'chrono' ? 'on' : ''}" data-action="_statsSessionsMode" data-mode="chrono">Chronologique</button></span>
    </nav></header>
    ${showPending && !_statsSessionsPendingOnly ? `<div class="stats-v2-pending"><header><span class="stats-v2-pending-icon">△</span><span><b>Séances à relier</b><small>Elles comptent dans la campagne mais dans aucune mission, aucun acte ni aucun MVP de mission.</small></span><em>${pending.length} séance${pending.length > 1 ? 's' : ''}</em></header>${pending.map(row).join('')}</div>` : ''}
    <div class="stats-v2-session-groups">${body || '<p class="stats-empty-inline">Aucune séance sur ce périmètre.</p>'}</div>
  </section>`;
}

function _statsDataV2Html(sessionKeys) {
  if (!STATE.isAdmin) return '';
  const pending = _statsUnlinkedDates(sessionKeys);
  const tracked = Object.entries(_statsData?.chars || {});
  const rosterIds = new Set((STATE.characters || []).map(char => char.id));
  const outsideRoster = tracked.filter(([id]) => !rosterIds.has(id));
  // Visibilité : personnages masqués des stats (morts, PNJ, abandons…), réversible.
  const hiddenCount = tracked.filter(([id]) => _statsHiddenChars.has(id)).length;
  const deadVisible = tracked.filter(([id]) => _statsIsDeadChar(id) && !_statsHiddenChars.has(id)).length;
  const hideTools = (deadVisible || hiddenCount)
    ? `<div class="stats-data-hide-tools">${deadVisible ? `<button type="button" data-action="_statsHideAllDead">💀 Masquer les ${deadVisible} mort${deadVisible > 1 ? 's' : ''}</button>` : ''}${hiddenCount ? `<button type="button" data-action="_statsShowAllChars">👁 Tout réafficher (${hiddenCount})</button>` : ''}</div>`
    : '';
  const detailed = _statsLegacyRollups?.['*']?.relevantLogs || 0;
  const totalRolls = _statsRowsFor(null).reduce((sum, row) => sum + Number(row.actionAverages?.rolls || 0), 0);
  const coverage = totalRolls ? Math.min(100, Math.round(detailed / totalRolls * 100)) : 0;
  const sessionModels = _statsSessionModels(sessionKeys).sort((a, b) => b.key.localeCompare(a.key));
  const aggregate = _statsAggregateRows(_statsRowsFor(sessionKeys));
  const sessionRow = session => {
    const source = _statsData?.sessions?.[session.key] || {};
    const participants = session.rows.slice(0, 7).map(row => _statsAvatar(row.id, row.name, 22)).join('');
    const extra = Math.max(0, session.rows.length - 7);
    const date = _statsSessionDateParts(session.key);
    return `<tr>
      <td class="stats-data-session"><b>${_esc(date.long)}</b><small>${_esc(_statsSessionTime(session.key)?.replace(':', ' h ') || '')}</small></td>
      <td class="stats-data-mission">${session.missionId ? `<b>${_esc(session.missionLabel || 'Mission')}</b><small>${_esc(session.groupLabel || 'Groupe non renseigné')}</small>` : '<span class="stats-data-state is-warn">Non reliée</span>'}</td>
      <td><span class="stats-data-avatars">${participants}${extra ? `<i>+${extra}</i>` : ''}</span></td>
      <td>${source.manual || source.corrected ? '<span class="stats-data-state">Corrigée</span>' : '<span class="stats-tbl-z">—</span>'}</td>
      <td class="stats-data-actions"><button type="button" class="${session.missionId ? '' : 'is-warn'}" data-action="_statsEditMission" data-scope="${_esc(session.key)}">⌁ ${session.missionId ? 'Modifier' : 'Relier'}</button><button type="button" class="is-icon is-danger" data-action="_statsDelDate" data-scope="${_esc(session.key)}" title="Supprimer les statistiques de cette séance" aria-label="Supprimer les statistiques de cette séance">⌫</button></td>
    </tr>`;
  };
  const charRow = ([id, statsChar]) => {
    const name = _statsCharacterName(id, statsChar.name);
    const char = _statsCharacterById(id) || { id, nom: name };
    const played = sessionKeys.filter(key => _statsSessionBucket(statsChar, key));
    const last = [...played].sort().at(-1);
    const player = char.ownerPseudo || char.joueur || char.player || statsChar.player || '—';
    const hidden = _statsHiddenChars.has(id);
    const dead = _statsIsDeadChar(id);
    return `<tr class="${hidden ? 'is-hidden-char' : ''}">
      <td class="stats-data-character">${characterAvatarHtml(char, { size: 24 })}<b>${dead ? '💀 ' : ''}${_esc(name)}</b>${hidden ? '<span class="stats-data-state is-muted">masqué</span>' : ''}</td>
      <td>${_esc(player)}</td><td>${played.length}</td><td>${last ? _esc(_statsSessionDateParts(last).long) : '—'}</td>
      <td>${rosterIds.has(id) ? '<span class="stats-data-state is-ok">Actif</span>' : '<span class="stats-data-state is-warn">Hors roster</span>'}</td>
      <td class="stats-data-actions"><button type="button" data-action="_statsToggleHideChar" data-id="${_esc(id)}" title="${hidden ? 'Réafficher dans les statistiques' : 'Masquer de toutes les vues de stats'}">${hidden ? '👁 Afficher' : '🚫 Masquer'}</button><button type="button" data-action="_statsCharDates" data-id="${_esc(id)}">Séances</button><button type="button" class="is-icon is-danger" data-action="_statsDelChar" data-id="${_esc(id)}" data-name="${_esc(name)}" title="Supprimer ses statistiques" aria-label="Supprimer ses statistiques">⌫</button></td>
    </tr>`;
  };
  const rawGroup = (title, entries) => `<section><h4>${title}</h4>${entries.map(([label, value]) => `<p><span>${label}</span><b>${Number(value || 0).toLocaleString('fr-FR')}</b></p>`).join('')}</section>`;
  return `<section class="stats-v2-section stats-v2-data">
    <header class="stats-v2-page-head"><div><h2>Données</h2><span>MJ uniquement</span></div><p>Les filtres de la page ne suppriment jamais rien. Chaque suppression annonce son périmètre avant confirmation.</p></header>
    <div class="stats-v2-health">
      <button type="button" data-action="_statsSetTab" data-tab="sessions" class="${pending.length ? 'is-warn' : 'is-ok'}"><i>⌁</i><span><b>${pending.length ? `${pending.length} séance${pending.length > 1 ? 's' : ''} à relier` : 'Associations à jour'}</b><small>${pending.length ? 'Sans mission, elles ne comptent dans aucun bilan d’acte ou de mission.' : 'Toutes les séances sont reliées à une mission.'}</small></span></button>
      <div class="${coverage < 70 ? 'is-warn' : 'is-ok'}"><i>▦</i><span><b>${coverage}% des jets détaillés</b><small>${Number(detailed).toLocaleString('fr-FR')} jets ont leur d20 enregistré. Les moyennes ignorent les autres, sans rien inventer.</small></span></div>
      <div class="${outsideRoster.length ? 'is-warn' : 'is-ok'}"><i>${outsideRoster.length ? '!' : '✓'}</i><span><b>${outsideRoster.length ? `${outsideRoster.length} personnage${outsideRoster.length > 1 ? 's' : ''} hors roster` : 'Roster cohérent'}</b><small>${outsideRoster.length ? outsideRoster.map(([, char]) => char.name).filter(Boolean).join(', ') : 'Aucun personnage inconnu dans les statistiques.'}</small></span></div>
    </div>
    <section class="stats-v2-data-card"><header><div><span>Séances</span><h3>Séances enregistrées</h3></div><small>${sessionKeys.length} séance${sessionKeys.length > 1 ? 's' : ''} · même date = heure affichée</small></header><div class="stats-tbl-wrap"><table class="stats-tbl stats-data-table"><thead><tr><th>Séance</th><th>Mission · groupe</th><th>Participants</th><th>Correction</th><th>Actions</th></tr></thead><tbody>${sessionModels.map(sessionRow).join('') || '<tr><td colspan="5" class="stats-tbl-z">Aucune séance enregistrée.</td></tr>'}</tbody></table></div></section>
    <section class="stats-v2-data-card"><header><div><span>Personnages</span><h3>Personnages suivis</h3></div><small>Masquer retire un personnage de toutes les vues (liste, MVP, classements) sans effacer ses données — réversible. Supprimer efface ses statistiques, jamais le personnage.${hiddenCount ? ` · <b>${hiddenCount} masqué${hiddenCount > 1 ? 's' : ''}</b>` : ''}</small></header>${hideTools}<div class="stats-tbl-wrap"><table class="stats-tbl stats-data-table"><thead><tr><th>Personnage</th><th>Joueur·se</th><th>Séances</th><th>Dernière séance</th><th>État</th><th></th></tr></thead><tbody>${tracked.map(charRow).join('') || '<tr><td colspan="6" class="stats-tbl-z">Aucun personnage suivi.</td></tr>'}</tbody></table></div></section>
    <details class="stats-v2-raw"><summary><span>⌄</span><b>Compteurs bruts</b><small>· toute la campagne — ancien onglet « Audit »</small></summary><div class="stats-v2-raw-grid">${rawGroup('Combat', [['Attaques', aggregate.combat.attacks], ['Touches', aggregate.combat.hits], ['Dégâts infligés', aggregate.combat.dmgDealt], ['KO infligés', aggregate.combat.kosDealt], ['Dégâts subis', aggregate.combat.dmgTaken], ['Fois mis KO', aggregate.combat.kosTaken]])}${rawGroup('Magie & soutien', [['Sorts lancés', aggregate.combat.spellsCast], ['Soutiens', aggregate.combat.supportSpells], ['Contrôles', aggregate.combat.controlSpells], ['PM dépensés', aggregate.combat.pmSpent], ['Soin prodigué', aggregate.combat.heal]])}${rawGroup('Compétences & RP', [['Jets de compétence', aggregate.skills.rolls], ['Critiques', aggregate.skills.crits], ['Échecs critiques', aggregate.skills.fumbles], ['Journal détaillé', detailed], ['Personnages', tracked.length], ['Séances', sessionKeys.length]])}</div></details>
    <section class="stats-v2-danger"><div><span>Zone de danger</span><h3>Effacer toutes les statistiques</h3><p>Efface les statistiques de <b>${tracked.length} personnage${tracked.length > 1 ? 's' : ''}</b> sur <b>${sessionKeys.length} séance${sessionKeys.length > 1 ? 's' : ''}</b>. Les personnages, missions, groupes et scènes VTT sont conservés.</p></div><button type="button" data-action="_statsResetAsk">⌫ Tout effacer…</button></section>
  </section>`;
}

function _statsDrawerV2Html(rows, sessionKeys) {
  const row = rows.find(item => item.id === _statsDrawerId);
  if (!row) return '';
  const char = STATE.characters?.find(item => item.id === row.id) || { id: row.id, nom: row.name };
  const playedKeys = sessionKeys.filter(key => _statsSessionBucket(_statsData?.chars?.[row.id], key));
  const total = row.combat;
  const profile = `<div class="stats-v2-drawer-kpis"><span><b>${row.impact || 0}</b>Impact</span><span><b>${total.dmgDealt || 0}</b>Dégâts</span><span><b>${total.kosDealt || 0}</b>KO</span><span><b>${total.heal || 0}</b>Soin</span><span><b>${total.dmgTaken || 0}</b>Encaissé</span><span><b>${total.attacksAvoided || 0}</b>Évitées</span></div>`;
  const sessions = `<div class="stats-v2-drawer-list">${playedKeys.map(key => { const one = _statsRowsFor([key]).find(item => item.id === row.id); return `<button type="button" data-action="_statsSetScope" data-scope="${_esc(key)}"><time>${_esc(_statsSessionLabel(key))}</time><span>${_esc(_statsMissionOf(key) || 'Séance non reliée')}</span><b>${one?.combat?.dmgDealt || 0} dmg</b></button>`; }).join('') || '<p>Aucune séance détaillée.</p>'}</div>`;
  const dice = `${_statsHistogramHtml(row.actionAverages?.hist || [])}<div class="stats-v2-drawer-kpis"><span><b>${row.actionAverages?.naturalAvg ?? '—'}</b>d20 moyen</span><span><b>${row.actionAverages?.crits || 0}</b>Critiques</span><span><b>${row.actionAverages?.fumbles || 0}</b>Échecs</span></div>`;
  const compareRows = rows.filter(item => item.id !== row.id);
  const compareId = _statsCompareSelection.players?.find(id => id && id !== row.id) || compareRows[0]?.id;
  const other = compareRows.find(item => item.id === compareId) || compareRows[0];
  const compare = other ? `<label class="stats-v2-compare-pick">Comparer avec<select data-change="_statsDrawerCompare">${compareRows.map(item => `<option value="${_esc(item.id)}"${item.id === other.id ? ' selected' : ''}>${_esc(item.name)}</option>`).join('')}</select></label><div class="stats-v2-compare">${[['Dégâts','dmgDealt'],['KO','kosDealt'],['Soin','heal'],['Encaissé','dmgTaken'],['Évitées','attacksAvoided']].map(([label,key]) => `<div><b>${row.combat[key] || 0}</b><span>${label}</span><b>${other.combat[key] || 0}</b></div>`).join('')}</div>` : '<p>Aucun autre personnage à comparer.</p>';
  const panes = { profile, sessions, dice, compare };
  return `<aside class="stats-v2-drawer" aria-label="Fiche statistique de ${_esc(row.name)}"><header>${characterAvatarHtml(char, { size: 48, className: 'stats-v2-drawer-avatar' })}<span><small>Fiche statistique</small><h2>${_esc(row.name)}</h2><em>${playedKeys.length} séance${playedKeys.length > 1 ? 's' : ''} jouée${playedKeys.length > 1 ? 's' : ''}</em></span><div class="stats-v2-drawer-nav"><button type="button" data-action="_statsDrawerStep" data-step="-1" aria-label="Personnage précédent">‹</button><button type="button" data-action="_statsDrawerStep" data-step="1" aria-label="Personnage suivant">›</button><button type="button" data-action="_statsDrawerClose" aria-label="Fermer">×</button></div></header><nav>${[['profile','Profil'],['sessions','Séances'],['dice','Dés'],['compare','Comparer']].map(([id,label]) => `<button type="button" class="${_statsDrawerTab === id ? 'on' : ''}" data-action="_statsDrawerTab" data-tab="${id}">${label}</button>`).join('')}</nav><div class="stats-v2-drawer-body">${panes[_statsDrawerTab] || profile}</div></aside><button type="button" class="stats-v2-drawer-scrim" data-action="_statsDrawerClose" aria-label="Fermer la fiche"></button>`;
}

// Rendu complet de la page pour un scope (réutilisé au changement de séance).
function _statsRender(scope, { root = document.getElementById('stats-root'), bind = true } = {}) {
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
  const selectedAct = isAct ? acts.find(a => a.key === actKey) : null;
  const selectedMissionId = isMission ? missionId : (currentSession?.missionId || '');
  const selectedMission = selectedMissionId ? missions.find(m => m.id === selectedMissionId) : null;
  const missionName = isMission ? (selectedMission?.name || 'Mission') : '';
  const selectedMissionDates = selectedMissionId ? _statsMissionDates(selectedMissionId).sort().reverse() : [];
  const selectedActDates = selectedAct ? selectedAct.dates : [];
  const groupOptions = selectedMissionId ? _statsGroupOptionsForDates(dateKey ? [dateKey] : selectedMissionDates) : [];
  if (_statsGroupMissionId !== selectedMissionId) {
    _statsGroupMissionId = selectedMissionId;
    _statsGroupSel = null;
  }
  if (_statsGroupSel && groupOptions.length) {
    const validGroups = new Set(groupOptions.map(g => g.key));
    _statsGroupSel = new Set([..._statsGroupSel].filter(k => validGroups.has(k)));
    if (!_statsGroupSel.size) _statsGroupSel = null;
  }
  if (!selectedMissionId || !groupOptions.length) _statsGroupSel = null;
  const filteredMissionDates = (_statsGroupSel && _statsGroupSel.size)
    ? selectedMissionDates.filter(d => _statsGroupSel.has(_statsGroupKeyOf(d)))
    : selectedMissionDates;
  const sel = _statsPlayerSel;
  const baseScopeDates = isAct ? selectedActDates : (isMission ? filteredMissionDates : (dateKey ? [dateKey] : null));
  const baseAllRows = _statsRowsFor(baseScopeDates);
  // Un filtre personnage retire aussi les séances auxquelles aucun des
  // personnages choisis n'a participé : les moyennes « par séance » ne sont
  // ainsi jamais diluées par les autres groupes.
  const scopeDates = sel?.size ? (baseScopeDates || allDates).filter(key =>
    [...sel].some(id => !!_statsSessionBucket(_statsData?.chars?.[id], key))) : baseScopeDates;
  const allRows = _statsRowsFor(scopeDates);   // participants du scope courant
  // Filtre « joueurs ciblés » : recalcule toute la page sur le sous-ensemble choisi.
  const rows = (sel && sel.size) ? allRows.filter(r => sel.has(r.id)) : allRows;
  _statsScopeRows = rows; // mémorisé pour le sélecteur de MVP manuel (hors rendu)
  const renderOverview = _statsTab === 'summary';
  const renderSessions = _statsTab === 'sessions';
  const renderRanking = _statsTab === 'characters';
  const renderPlayers = false;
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
  const missionGroupOptions = isMission && selectedMissionId ? _statsGroupOptionsForDates(selectedMissionDates) : [];
  const groupCompareOptions = isMission && missionGroupOptions.length > 1
    ? missionGroupOptions.filter(g => !_statsGroupSel || !_statsGroupSel.size || _statsGroupSel.has(g.key))
    : [];
  const groupCompare = (renderOverview || renderRanking)
    ? groupCompareOptions.map(comparableAggregate).filter(g => g.active)
    : [];
  const missionCompareSource = isAct && selectedAct ? selectedAct.missions : missions;
  const missionCompare = renderOverview && !selectedMissionId && !dateKey
    ? missionCompareSource.map(m => comparableAggregate({
        key: m.id,
        label: m.name,
        dates: _statsMissionDates(m.id),
      })).filter(m => m.active)
    : [];

  const unlinkedDates = _statsUnlinkedDates(allDates);
  const groupsBar = selectedMissionId && groupOptions.length && (dateKey || groupOptions.length > 1) ? `<div class="stats-chips stats-groups">
    <span class="stats-chips-lbl">Groupes</span>
    ${!dateKey && groupOptions.length > 1 ? `<button class="stats-chip${!_statsGroupSel || !_statsGroupSel.size ? ' active' : ''}" data-action="_statsToggleGroup" data-group-key="__all">Tous</button>` : ''}
    ${groupOptions.map(g => `<button class="stats-chip stats-chip-group${dateKey || _statsGroupSel?.has(g.key) ? ' active' : ''}" data-action="_statsToggleGroup" data-group-key="${_esc(g.key)}" title="${_esc(g.label)} · ${g.count} séance${g.count > 1 ? 's' : ''}">
      <span class="stats-chip-group-main"><span>${_esc(g.label)}</span><small>${g.count}</small></span>
      ${g.quest ? `<span class="stats-chip-group-members">${_statsGroupMembersMiniHtml(g.quest)}</span>` : ''}
    </button>`).join('')}
  </div>` : '';
  const activeGroupNames = (_statsGroupSel && _statsGroupSel.size)
    ? groupOptions.filter(g => _statsGroupSel.has(g.key)).map(g => g.label)
    : [];
  const groupScopeText = activeGroupNames.length ? activeGroupNames.join(', ') : '';

  const shareBtn = rows.length ? `<button class="stats-share-btn" data-action="_statsShare" title="Préparer un récapitulatif à partager"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7M16 6l-4-4-4 4M12 2v13"/></svg><span>Partager</span></button>` : '';
  const manageStatus = unlinkedDates.length
    ? `<span class="stats-tool-state is-pending" aria-hidden="true">${unlinkedDates.length}</span>`
    : allDates.length
      ? '<span class="stats-tool-state is-ok" aria-hidden="true">✓</span>'
      : '<span class="stats-tool-state is-empty" aria-hidden="true">0</span>';
  const manageTitle = unlinkedDates.length
    ? `${unlinkedDates.length} séance${unlinkedDates.length > 1 ? 's' : ''} à relier à une mission`
    : allDates.length
      ? 'Toutes les séances datées sont reliées à une mission'
      : 'Aucune séance datée à relier pour le moment';
  const manageStateClass = unlinkedDates.length ? ' has-pending' : (allDates.length ? ' is-complete' : ' is-empty');
  const toolsBar = shareBtn ? `<div class="stats-tools" role="group" aria-label="Actions sur les statistiques">${shareBtn}</div>` : '';
  // ── Barre sticky (refonte) : périmètre 3 selects + popover joueurs + onglets ──
  const scopeKicker = dateKey ? `Séance du ${_statsSessionLabel(dateKey)}`
    : isMission ? (selectedMission?.name || 'Mission')
    : isAct ? (selectedAct?.label || 'Acte')
    : 'Toute la campagne';
  const _scOpt = (v, l, cur) => `<option value="${_esc(v)}"${v === cur ? ' selected' : ''}>${_esc(l)}</option>`;
  const missionOpts = (isAct && selectedAct ? selectedAct.missions : missions);
  const sessionOpts = selectedMissionId ? selectedMissionDates
    : (isAct && selectedAct ? selectedActDates : allDates);
  const scopeBar = `<nav class="stats-scope stats-breadcrumb" aria-label="Périmètre statistique">
    <button type="button" class="stats-crumb-home${!scope ? ' on' : ''}" data-action="_statsSetScope" data-scope="">⌂ <span>Campagne</span></button><i>›</i>
    <label class="stats-sc${isAct ? ' on' : ''}"><small>Acte</small>
      <select data-change="_statsSetScopeSel" data-level="act">
        ${_scOpt('', 'Tous les actes', isAct ? actKey : '')}
        ${acts.map(a => _scOpt(a.key, a.label, isAct ? actKey : '')).join('')}
      </select></label><i>›</i>
    <div class="stats-pop stats-msn${_statsMissionPopOpen ? ' open' : ''}">
      <button type="button" class="stats-sc stats-sc--btn${selectedMissionId ? ' on' : ''}" data-action="_statsMissionPop">
        <small>Mission</small>
        <span class="stats-msn-cur">${selectedMission ? `${_statsMissionArtHtml(selectedMission, 22)}<span>${_esc(selectedMission.name)}</span>` : '<span>Toutes les missions</span>'}<i class="stats-msn-caret">▾</i></span>
      </button>
      <div class="stats-pop-menu stats-msn-menu">
        <button type="button" class="stats-msn-item${!selectedMissionId ? ' on' : ''}" data-action="_statsScopeMission" data-id=""><span class="stats-msn-item-ic">🌍</span><span>Toutes les missions</span></button>
        ${acts.map(a => `<div class="stats-msn-act">${_esc(a.label)}</div>${a.missions.map(m => `<button type="button" class="stats-msn-item${m.id === selectedMissionId ? ' on' : ''}" data-action="_statsScopeMission" data-id="${_esc(m.id)}">${_statsMissionArtHtml(m, 30)}<span>${_esc(m.name)}</span></button>`).join('')}`).join('')}
      </div>
    </div><i>›</i>
    <label class="stats-sc${dateKey ? ' on' : ''}"><small>Séance</small>
      <select data-change="_statsSetScopeSel" data-level="session" data-mission="${_esc(selectedMissionId || '')}" data-act="${isAct ? _esc(actKey) : ''}">
        ${_scOpt('', 'Toutes les séances', dateKey || '')}
        ${sessionOpts.map(d => _scOpt(d, `${_statsSessionLabel(d, { short: true })}${_statsGroupOf(d) ? ' · ' + _statsGroupOf(d) : ''}`, dateKey || '')).join('')}
      </select></label>
  </nav>`;
  const popRows = baseAllRows;
  const shortcutDates = Array.isArray(scopeDates) ? scopeDates : allDates;
  const shortcutGroupMap = new Map();
  _statsGroupOptionsForDates(shortcutDates).filter(group => group.key !== '__nogroup').forEach(group => {
    const labelKey = String(group.label || '').trim().toLocaleLowerCase('fr');
    const current = shortcutGroupMap.get(labelKey);
    if (current) current.dates = [...new Set([...current.dates, ...group.dates])];
    else shortcutGroupMap.set(labelKey, { ...group, dates: [...group.dates] });
  });
  const shortcutGroups = [...shortcutGroupMap.values()].map((group, index) => {
    const ids = new Set(group.dates.flatMap(date => _statsRowsFor([date]).map(row => row.id)));
    return { ...group, ids: [...ids].filter(id => popRows.some(row => row.id === id)), color: group.quest?.couleur || group.quest?.color || ['#5795ff','#31d2a0','#b985ff','#ff9544','#e8b84b'][index % 5] };
  }).filter(group => group.ids.length);
  const mineIds = STATE.isAdmin ? [] : getControlledCharacters(STATE.characters || [], STATE.user?.uid).map(char => char.id).filter(id => popRows.some(row => row.id === id));
  const selectionMatches = ids => !!sel?.size && ids.length === sel.size && ids.every(id => sel.has(id));
  const activeShortcut = shortcutGroups.find(group => selectionMatches(group.ids));
  const mineShortcutActive = selectionMatches(mineIds);
  const selectedRows = sel?.size ? popRows.filter(row => sel.has(row.id)) : popRows;
  const playerFilterLabel = !sel?.size ? 'Tous' : mineShortcutActive ? 'Mes personnages' : activeShortcut?.label || `${sel.size} personnage${sel.size > 1 ? 's' : ''}`;
  const playersPop = popRows.length ? `<div class="stats-pop${_statsPopOpen ? ' open' : ''}">
    <button class="stats-pill${sel && sel.size ? ' on' : ''}" data-action="_statsPlayersPop">
      <span class="stats-avstack">${selectedRows.slice(0, 3).map(r => _statsAvatar(r.id, r.name, 20)).join('')}</span>
      <span>${_esc(playerFilterLabel)}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
    </button>
    <div class="stats-pop-menu stats-players-menu">
      <div class="stats-pop-section-title">Raccourcis</div>
      <div class="stats-player-shortcuts">
        <button class="${!sel?.size ? 'on' : ''}" data-action="_statsPlayerShortcut" data-kind="all">Tous</button>
        ${mineIds.length ? `<button class="${mineShortcutActive ? 'on' : ''}" data-action="_statsPlayerShortcut" data-kind="mine" data-ids="${_esc(mineIds.join(','))}">Mes personnages</button>` : ''}
        ${shortcutGroups.map(group => `<button class="${selectionMatches(group.ids) ? 'on' : ''}" data-action="_statsPlayerShortcut" data-kind="group" data-ids="${_esc(group.ids.join(','))}"><i style="--gc:${group.color}"></i>${_esc(group.label)}</button>`).join('')}
      </div>
      <div class="stats-pop-section-title stats-pop-section-title--list"><span>Personnages du périmètre</span><b>${popRows.length}</b></div>
      <div class="stats-pop-list">${popRows.map(r => `<button class="stats-pop-item${sel && sel.has(r.id) ? ' on' : ''}" data-action="_statsTogglePlayer" data-id="${r.id}">${_statsAvatar(r.id, r.name, 20)}<span>${_esc(r.name)}</span><i class="stats-player-check"></i></button>`).join('')}</div>
    </div>
  </div>` : '';
  const tabDefs = [['summary', 'Résumé'], ['sessions', 'Séances'], ['characters', 'Personnages'], ['dice', 'Dés'], ...(STATE.isAdmin ? [['data', 'Données'], ['activity', 'Activité']] : [])];
  const tabCounts = { sessions: allDates.length, characters: rows.length, data: unlinkedDates.length };
  const tabsBar = `<div class="stats-tabs">${tabDefs.map(([k, l]) => `<button class="stats-tab${_statsTab === k ? ' on' : ''}" data-action="_statsSetTab" data-tab="${k}" data-nav-page="statistiques" data-nav-sub="${k}">${l}${tabCounts[k] ? `<span class="stats-tab-cnt">${tabCounts[k]}</span>` : ''}</button>`).join('')}</div>`;
  // L'onglet Activité ne dépend ni du périmètre ni des joueurs ciblés : barre réduite.
  const activityTab = _statsTab === 'activity' && STATE.isAdmin;
  const controls = `<div class="stats-topbar stats-topbar-v2"><div class="stats-topbar-in">
    <div class="stats-topbar-row">
      <div class="stats-brand"><h1>Statistiques</h1></div>
      ${activityTab ? '' : scopeBar}
      <div class="stats-spacer"></div>
      ${activityTab ? '' : playersPop}
      ${activityTab ? '' : toolsBar}
    </div>
    ${tabsBar}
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

  // Bannière : séance (mission + groupe, éditable MJ) OU mission (agrégée).
  const partsHtml = allRows.map(r => `<span class="stats-sb-part" title="${_esc(r.name)}">${_statsAvatar(r.id, r.name, 30)}</span>`).join('');
  const sessionBanner = dateKey ? (() => {
    const mission = _statsMissionOf(dateKey), group = _statsGroupOf(dateKey);
    // Lien mission/groupe : bouton EXPLICITE (le ✎ discret n'était pas trouvé).
    const linkBtn = STATE.isAdmin
      ? (mission
          ? `<button class="stats-sb-edit" data-action="_statsEditMission" data-scope="${dateKey}" title="Modifier le lien mission / groupe">✎ Modifier</button>`
          : `<button class="stats-sb-link" data-action="_statsEditMission" data-scope="${dateKey}">🔗 Relier à une mission / un groupe</button>`)
      : '';
    const missLine = mission
      ? `🎯 ${_esc(mission)}${group ? ` <span class="stats-sb-group">· 👥 ${_esc(group)}</span>` : ''} ${linkBtn}`
      : (linkBtn || '<span class="stats-sb-none">Mission non renseignée</span>');
    return `<div class="stats-session-banner">
      <div class="stats-sb-info">
        <div class="stats-sb-date">📅 Séance du ${_statsSessionLabel(dateKey)}</div>
        <div class="stats-sb-mission">${missLine}</div>
      </div>
      ${partsHtml ? `<div class="stats-sb-parts" title="Participants">${partsHtml}</div>` : ''}
    </div>`;
  })() : isAct && selectedAct ? `<div class="stats-session-banner">
      <div class="stats-sb-info">
        <div class="stats-sb-date">📖 Acte — ${scopeDates.length} séance${scopeDates.length > 1 ? 's' : ''} agrégée${scopeDates.length > 1 ? 's' : ''}</div>
        <div class="stats-sb-mission">${_esc(selectedAct.label)} <span class="stats-sb-group">· ${selectedAct.missions.length} mission${selectedAct.missions.length > 1 ? 's' : ''}</span></div>
      </div>
      ${partsHtml ? `<div class="stats-sb-parts" title="Participants">${partsHtml}</div>` : ''}
    </div>` : isMission ? `<div class="stats-session-banner">
      <div class="stats-sb-info">
        <div class="stats-sb-date">🎯 Mission — ${scopeDates.length} séance${scopeDates.length > 1 ? 's' : ''} agrégée${scopeDates.length > 1 ? 's' : ''}</div>
        <div class="stats-sb-mission">${_esc(missionName)}${groupScopeText ? ` <span class="stats-sb-group">· 👥 ${_esc(groupScopeText)}</span>` : ''}</div>
      </div>
      ${partsHtml ? `<div class="stats-sb-parts" title="Participants">${partsHtml}</div>` : ''}
    </div>` : '';

  if (!rows.length) {
    _statsLastSummary = '';
    _statsVisualSummary = null;
    _statsVisualSummaryEnricher = null;
    const why = (sel && sel.size) ? 'les joueurs ciblés'
      : dateKey ? `la séance du ${_statsSessionLabel(dateKey)}`
      : isMission ? `la mission « ${missionName} »` : 'le moment';
    root.innerHTML = `${controls}<div class="stats-empty">Aucune statistique pour ${why}.<br>
      <span>Ajuste la vue ou les joueurs ciblés ci-dessus.</span></div>`;
    if (bind) _statsBindRenderedInteractions(root);
    return;
  }

  // Agrégats du scope
  const aggregate = _statsAggregateRows(rows);
  const GC = aggregate.combat;
  const GS = aggregate.skills;
  const hitRate = aggregate.hitRate;
  const combatMean = combatAverages(GC);
  const actionMean = aggregateActionAverages(GS, aggregate.actionCombat, aggregate.actionExtras);
  const statsAvg = (value) => value == null
    ? '—'
    : Number(value).toLocaleString('fr-FR', { minimumFractionDigits: Number.isInteger(value) ? 0 : 1, maximumFractionDigits: 1 });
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
  const skillTally = tallyWithContributors(r => r.perSkill.map(s => ({ n: s.sk, c: s.rolls })));
  const emoteTally = tallyWithContributors(r => r.emotes);
  const topSkill = skillTally[0];

  const metricLeaders = key => topStatTies(rows, row => row.combat[key]);
  const dmgLeaders = metricLeaders('dmgDealt');
  const koLeaders = metricLeaders('kosDealt');
  const healLeaders = metricLeaders('heal');
  const bigHitLeaders = metricLeaders('biggestHit');
  const tankLeaders = metricLeaders('dmgTaken');
  const parryLeaders = metricLeaders('attacksAvoided');
  const mageLeaders = metricLeaders('spellsCast');
  const hitLeaders = topStatTies(
    rows.filter(row => row.combat.attacks >= 3).map(row => ({ ...row, hr: Math.round(row.combat.hits / row.combat.attacks * 100) })),
    row => row.hr,
  );
  const critLeaders = topStatTies(rows, row => row.actionAverages?.crits || 0);
  const fumbleLeaders = topStatTies(rows, row => row.actionAverages?.fumbles || 0);
  const luckLeaders = topStatTies(rows
    .filter(row => (row.actionAverages?.trackedRolls || 0) >= (dateKey ? 6 : 25))
    .map(row => ({ ...row, luckAverage: row.actionAverages?.naturalAvg || 0 })), row => row.luckAverage);
  const emoteLeaders = topStatTies(rows, row => row.emoteTotal);
  const rollLeaders = topStatTies(rows, row => row.sRolls);
  // Le panneau d'audit historique attend encore un personnage unique ; la carte
  // Temps forts, elle, affiche bien tous les ex æquo.
  const topMage = mageLeaders.winners[0];
  // MVP V2 : chaque personnage est mesuré sur des repères absolus. Le filtre
  // « joueurs » intervient seulement après le calcul et la composition des
  // groupes n'a aucune influence sur les scores individuels.
  const needsImpact = renderOverview || renderRanking;
  const mvpDates = needsImpact && !dateKey ? [...new Set(scopeDates || allDates)] : [];
  // Séries par DATE : servent au chronogramme des temps forts (ordre temporel).
  const mvpSessionRows = mvpDates.map(date => {
    const dateRows = _statsRowsFor([date]);
    return {
      date,
      rows: dateRows,
    };
  }).filter(session => session.rows.length > 0);
  // Unité comparable du MVP = une MISSION (pas une date) : une mission jouée en
  // 1 ou plusieurs séances compte pour UNE seule unité, donc son nombre de
  // séances ne gonfle ni ne pénalise le classement (les dates non liées à une
  // mission forment chacune leur propre unité). Avec une seule unité (mission ou
  // date isolée), on reste en mode « séance » — aucune barrière de nb de séances.
  const mvpUnitsMap = new Map();
  for (const { date } of mvpSessionRows) {
    const unitKey = _statsData?.sessions?.[date]?.missionId || `date:${date}`;
    const bucket = mvpUnitsMap.get(unitKey);
    if (bucket) bucket.push(date); else mvpUnitsMap.set(unitKey, [date]);
  }
  const mvpUnitRows = [...mvpUnitsMap.values()]
    .map(dates => ({ date: dates.slice().sort()[0] || '', rows: _statsRowsFor(dates) }))
    .filter(unit => unit.rows.length > 0);
  // Périmètre de calibrage STABLE et GLOBAL : TOUTE la campagne, quelle que soit la
  // vue (séance / mission / acte / groupe). On agrège par unité-mission sur l'ensemble
  // des dates (allDates), pas sur le scope courant → le repère devient une constante
  // et le score d'un même perso ne change plus selon la vue (fini « 105 en séance vs
  // 135 en mission »). `mvpCalibrationRows` reste la fonction d'agrégation importée.
  const calibrationUnitsMap = new Map();
  for (const date of (allDates || [])) {
    const unitKey = _statsData?.sessions?.[date]?.missionId || `date:${date}`;
    const bucket = calibrationUnitsMap.get(unitKey);
    if (bucket) bucket.push(date); else calibrationUnitsMap.set(unitKey, [date]);
  }
  const calibrationUnits = [...calibrationUnitsMap.values()].map(dates => ({ rows: _statsRowsFor(dates) }));
  const calibrationRowsForMvp = needsImpact
    ? (calibrationUnits.length ? mvpCalibrationRows(calibrationUnits) : allRows)
    : [];
  const mvpScores = needsImpact ? scoreMvpView({
    rows: allRows,
    sessionRows: mvpUnitRows.length > 1 ? mvpUnitRows : [],
    visibleIds: sel,
    autoCalibrate: true,
    calibrationRows: calibrationRowsForMvp,
  }) : [];
  const rowsById = new Map(rows.map(row => [row.id, row]));
  const impactRows = mvpScores.map(result => {
    const source = rowsById.get(result.id);
    return source ? {
      ...source,
      impact: result.score,
      impactEligible: result.eligible,
      impactDetails: result.details,
    } : null;
  }).filter(Boolean);
  // Un MVP n'est décerné que si les données le justifient : on exclut les profils
  // en confiance « Fragile » (activité insuffisante) et on ne retombe PLUS sur
  // l'ensemble des profils quand aucun n'est solide → pas de MVP couronné sur du
  // bruit (ex. une séance sans combat, quelques jets).
  const eligibleImpactRows = impactRows.filter(row =>
    row.impactEligible !== false && (row.impactDetails?.confidence?.level || 'low') !== 'low');
  const mvpPool = eligibleImpactRows;
  const topImpact = mvpPool[0]?.impact || 0;
  const mvps = topImpact > 0 ? mvpPool.filter(row => row.impact === topImpact) : [];
  // Award : renvoie { html, txt } pour mutualiser affichage et export.
  const awards = [];
  let awardTotal = 0;
  // Carte-trophée : tous les premiers ex æquo partagent la distinction.
  const award = (id, ic, lbl, winnerRows, val, col) => {
    const winners = (Array.isArray(winnerRows) ? winnerRows : [winnerRows]).filter(row => row?.name);
    if (!winners.length) return '';
    awardTotal += 1;
    if (_statsHiddenAwards.has(id)) return '';
    awards.push(`${ic} ${lbl} : ${winners.map(row => row.name).join(' & ')} (${val})`);
    // Valeur = nombre mis en avant + unité discrète (ex. « 23 dmg »).
    const vm = String(val ?? '').trim().match(/^([\d.,]+\s*%?)\s*(.*)$/);
    const vNum = vm ? vm[1] : String(val ?? '');
    const vUnit = vm ? vm[2] : '';
    return `<div class="stats-trophy" style="--tc:${col}">
      <span class="stats-trophy-medal">${ic}</span>
      <div class="stats-trophy-body">
        <span class="stats-trophy-lbl">${lbl}</span>
        <span class="stats-trophy-who${winners.length > 1 ? ' is-tie' : ''}">${winners.map(row => {
          const char = STATE.characters?.find(x => x.id === row.id) || { nom: row.name };
          return `<span class="stats-trophy-person">${characterAvatarHtml(char, { size: 22, className: 'stats-trophy-av', title: row.name, border: '1px solid rgba(255,255,255,.14)', background: `${col}22`, color: col })}<span>${_esc(row.name)}</span></span>`;
        }).join('')}</span>
      </div>
      <span class="stats-trophy-val"><b>${_esc(vNum)}</b>${vUnit ? `<small>${_esc(vUnit)}</small>` : ''}</span>
    </div>`;
  };

  const charBlock = (r) => {
    const cm = r.combat;
    const combatMean = combatAverages(cm);
    const skillMean = r.skillAverages || aggregateSkillAverages([r]);
    const combatActions = aggregateActionAverages({}, r.actionCombat, r.actionExtras);
    const allActions = r.actionAverages || aggregateActionAverages(skillMean, r.actionCombat, r.actionExtras);
    const rhr = cm.attacks ? Math.round(cm.hits / cm.attacks * 100) : null;
    const avoidRate = cm.attacksTaken ? Math.round(cm.attacksAvoided / cm.attacksTaken * 100) : null;
    const quickMetric = (icon, value, label, color) => `<span class="stats-char-kpi">
      <b${color ? ` style="color:${color}"` : ''}>${Number(value || 0).toLocaleString('fr-FR')}</b><small>${icon} ${label}</small>
    </span>`;
    const fact = (label, value, color = '') => `<span class="stats-char-fact">
      <small>${label}</small><b${color ? ` style="color:${color}"` : ''}>${value}</b>
    </span>`;
    const skillHtml = r.perSkill.length ? `
      <div class="stats-skills">
        ${r.perSkill.slice(0, 6).map(s => `
          <div class="stats-skill-row">
            <span class="stats-skill-name">${_esc(s.sk)}</span>
            <span class="stats-skill-bar"><span style="width:${r.sRolls ? Math.round((s.rolls / r.sRolls) * 100) : 0}%"></span></span>
            <span class="stats-skill-n" title="${s.trackedRolls ? `${s.trackedRolls} jet(s) détaillé(s) sur ${s.rolls}` : 'Moyenne disponible à partir des prochains jets'}">
              ${s.resultAvg != null ? `<b>${statsAvg(s.resultAvg)}</b> moy.` : '— moy.'} · ${s.rolls} jet${s.rolls > 1 ? 's' : ''}${s.crits ? ` · 💥${s.crits}` : ''}${s.fumbles ? ` · 💔${s.fumbles}` : ''}
            </span>
          </div>`).join('')}
      </div>` : '';
    const favsHtml = _statsFavoritesHtml(r.spells, r.emotes);
    const dateBtn = r.hasDates
      ? `<button class="stats-char-btn" data-action="_statsCharDates" data-id="${r.id}" title="Voir les statistiques séance par séance">📅 Séances</button>`
      : '';
    const delBtn = STATE.isAdmin
      ? (dateKey
          ? `<button class="stats-char-btn stats-char-del" data-action="_statsDelChar" data-id="${r.id}" data-date="${_esc(dateKey)}" data-name="${_esc(r.name)}" title="Supprimer uniquement les statistiques de ce personnage pour la séance du ${_statsSessionLabel(dateKey)}">🗑 Cette séance</button>`
          : `<button class="stats-char-btn stats-char-del" data-action="_statsDelChar" data-id="${r.id}" data-name="${_esc(r.name)}" title="Supprimer toutes les statistiques de ce personnage, sur toute la campagne">🗑 Toutes ses stats</button>`)
      : '';
    const char = STATE.characters?.find(x => x.id === r.id) || { nom: r.name };
    const avatar = characterAvatarHtml(char, { size: 38, className: 'stats-char-av', title: r.name });
    const ring = rhr != null
      ? `<span class="stats-char-ring" title="${cm.hits} attaque${cm.hits > 1 ? 's' : ''} réussie${cm.hits > 1 ? 's' : ''} sur ${cm.attacks}">${_statsGauge(rhr, '#22c38e', 42, 5)}<span class="stats-char-rate-txt">${cm.hits}/${cm.attacks}<br>touches</span></span>`
      : `<span class="stats-char-ring stats-char-no-rate">—<small>aucune<br>attaque</small></span>`;
    const charKey = `character:${r.id}`;
    const isOpen = _statsDrawerState.get(charKey) || false;
    return `<details class="stats-char" data-drawer-key="${_esc(charKey)}"${isOpen ? ' open' : ''}>
      <summary class="stats-char-summary">
        <span class="stats-char-id">${avatar}<span><b class="stats-char-name">${_esc(r.name)}</b><small>${cm.attacks} attaque${cm.attacks > 1 ? 's' : ''} · ${r.sRolls} jet${r.sRolls > 1 ? 's' : ''}</small></span></span>
        <span class="stats-char-kpis">
          ${quickMetric('🗡️', cm.dmgDealt, 'Dégâts', '#c9b6ff')}
          ${quickMetric('💚', cm.heal, 'Soin', '#4fd3a6')}
          ${quickMetric('🔮', cm.spellsCast, 'Sorts', '#bca0ff')}
          ${quickMetric('🎲', r.sRolls, 'Jets', '#7fb0ff')}
          ${quickMetric('🛡️', cm.dmgTaken, 'Subis', '#a7b4c4')}
        </span>
        ${ring}
        <span class="stats-char-chevron" aria-hidden="true">⌄</span>
      </summary>
      <div class="stats-char-body">
        <div class="stats-char-detail-grid">
          <section class="stats-char-detail">
            <h4>⚔️ Combat</h4>
            <div class="stats-char-facts">
              ${fact('Attaques tentées', cm.attacks)}
              ${fact('Attaques réussies', `${cm.hits}/${cm.attacks}`, '#22c38e')}
              ${fact('Taux de touche', rhr == null ? '—' : `${rhr}%`, '#22c38e')}
              ${fact('Dégâts infligés', cm.dmgDealt, '#c9b6ff')}
              ${fact(combatMean.damageAverageEstimated ? 'Dégâts / touche' : 'Dégâts moyens', statsAvg(combatMean.damageAverage), '#c9b6ff')}
              ${fact('Plus gros coup', cm.biggestHit, '#ff8b6b')}
              ${fact('KO infligés', cm.kosDealt, '#ef4444')}
            </div>
          </section>
          <section class="stats-char-detail">
            <h4>🛡️ Protection</h4>
            <div class="stats-char-facts">
              ${fact('Attaques subies', cm.attacksTaken)}
              ${fact('Coups parés / esquivés', cm.attacksAvoided, '#76a9ff')}
              ${fact('Taux d’évitement', avoidRate == null ? '—' : `${avoidRate}%`, '#76a9ff')}
              ${fact('Dégâts encaissés', cm.dmgTaken)}
              ${fact('Plus gros coup subi', cm.biggestTaken)}
              ${fact('Fois mis KO', cm.kosTaken)}
            </div>
          </section>
          <section class="stats-char-detail">
            <h4>🔮 Magie &amp; soutien</h4>
            <div class="stats-char-facts">
              ${fact('Sorts lancés', cm.spellsCast, '#bca0ff')}
              ${fact('Sorts tactiques', cm.tacticalSpells)}
              ${fact('Soutien', cm.supportSpells, '#4fd3a6')}
              ${fact('Contrôle', cm.controlSpells)}
              ${fact('PM dépensés', cm.pmSpent)}
              ${fact('Soin produit', cm.heal, '#4fd3a6')}
              ${fact('Mana rendu', cm.manaHealed, '#76a9ff')}
              ${fact('Émotes', r.emoteTotal)}
            </div>
          </section>
          <section class="stats-char-detail">
            <h4>🎲 Jets &amp; critiques</h4>
            <div class="stats-char-facts">
              ${fact('Jets de compétence', skillMean.rolls, '#7fb0ff')}
              ${fact('Actions de combat', r.combatActionCount ?? '…', '#ff9d7a')}
              ${fact('Tous les jets', allActions.rolls)}
              ${fact('Chance au dé', allActions.naturalAvg == null ? '—' : `${statsAvg(allActions.naturalAvg)}/20`, '#4fd3a6')}
              ${fact('Résultat moyen', statsAvg(allActions.resultAvg), '#7fb0ff')}
              ${fact('Réussites critiques', allActions.crits, '#f4c430')}
              ${fact('Échecs critiques', allActions.fumbles, '#ff6b6b')}
            </div>
          </section>
          ${skillHtml ? `<section class="stats-char-detail stats-char-detail--skills"><h4>🎲 Compétences</h4>${skillHtml}</section>` : ''}
        </div>
        ${(dateBtn || delBtn) ? `<div class="stats-char-actions">${dateBtn}${delBtn}</div>` : ''}
      </div>
    </details>`;
  };

  const combatTitle = dateKey ? `⚔️ Combat — séance du ${_statsSessionLabel(dateKey)}`
    : isMission ? `⚔️ Combat — ${_esc(missionName)}` : '⚔️ Combat (table)';
  const awardCards = [
    award('dmg', '🗡️', 'Plus gros frappeur', dmgLeaders.winners, `${dmgLeaders.value} dmg`, '#f4c430'),
    award('bigHit', '💥', 'Plus gros coup', bigHitLeaders.winners, `${bigHitLeaders.value} dmg`, '#ff8b6b'),
    award('hitRate', '🎯', 'Main sûre', hitLeaders.winners, `${hitLeaders.value} %`, '#22c38e'),
    award('ko', '☠️', 'Bourreau', koLeaders.winners, `${koLeaders.value} KO`, '#ef4444'),
    award('heal', '💚', 'Ange gardien', healLeaders.winners, `${healLeaders.value} PV`, '#4fd3a6'),
    award('mage', '🧙', 'Sorts lancés', mageLeaders.winners, `${mageLeaders.value} sorts`, '#bca0ff'),
    award('tank', '🪨', 'L’Increvable', tankLeaders.winners, `${tankLeaders.value} dmg`, '#9aa0aa'),
    award('parry', '🛡️', 'Le Rempart', parryLeaders.winners, `${parryLeaders.value} évitée${parryLeaders.value > 1 ? 's' : ''}`, '#76a9ff'),
    award('emotes', '💬', 'Émotes envoyées', emoteLeaders.winners, `${emoteLeaders.value} émotes`, '#4f8cff'),
    award('rolls', '🎲', 'Jets de dés', rollLeaders.winners, `${rollLeaders.value} jets`, '#7fb0ff'),
    award('crit', '🌟', 'Béni des dés', critLeaders.winners, `${critLeaders.value} critique${critLeaders.value > 1 ? 's' : ''}`, '#f4c430'),
    award('luck', '🍀', 'Insolente chance', luckLeaders.winners, luckLeaders.value ? `${Number(luckLeaders.value).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} moy. d20` : '', '#31d2a0'),
    award('fumble', '🤡', 'Maudit', fumbleLeaders.winners, `${fumbleLeaders.value} échec${fumbleLeaders.value > 1 ? 's' : ''}`, '#ff6b6b'),
  ].filter(Boolean);
  const awardsHtml = awardCards.join('');

  // Récap texte (export) — construit à partir du scope courant.
  const scopeLabel = dateKey ? `séance du ${_statsSessionLabel(dateKey)}`
    : isAct && selectedAct ? `acte « ${selectedAct.label} »`
    : isMission ? `mission « ${missionName} »${groupScopeText ? ` · groupes ${groupScopeText}` : ''}` : 'toute la campagne';
  const sumLines = [
    `📊 Stats — ${scopeLabel}`,
    `⚔️ ${GC.attacks} attaques (${hitRate}%) · 🗡️ ${GC.dmgDealt} dmg · ☠️ ${GC.kosDealt} KO · 💚 ${GC.heal} PV soignés · 🔮 ${GC.spellsCast} sorts`,
    `📐 Moyennes · 🗡️ ${statsAvg(combatMean.damageAverage)} dégâts/${combatMean.damageAverageEstimated ? 'touche' : 'impact'} · 🎲 action finale ${statsAvg(actionMean.resultAvg)} (d20 ${statsAvg(actionMean.naturalAvg)})`,
    `🎲 ${actionMean.rolls} jets au d20 (${GS.rolls} compétences + ${aggregate.actionCombat.attacks} attaques${actionMean.supplementalRolls ? ` + ${actionMean.supplementalRolls} soins/soutiens` : ''} · 💥 ${actionMean.crits} · 💔 ${actionMean.fumbles})`,
  ];
  if (awards.length) { sumLines.push('', '— Récompenses —', ...awards); }
  sumLines.push('', '— Par personnage —');
  rows.forEach(r => {
    const p = [];
    const rhr = r.combat.attacks ? Math.round(r.combat.hits / r.combat.attacks * 100) : 0;
    if (r.combat.attacks) p.push(`⚔️${r.combat.attacks}·${rhr}%`);
    if (r.combat.dmgDealt) p.push(`🗡️${r.combat.dmgDealt}`);
    if (r.combat.biggestHit) p.push(`💢${r.combat.biggestHit}`);
    if (r.combat.spellsCast) p.push(`🔮${r.combat.spellsCast}`);
    if (r.combat.heal) p.push(`💚${r.combat.heal}`);
    const rCombatMean = combatAverages(r.combat);
    if (rCombatMean.damageAverage != null) p.push(`📐dmg ${statsAvg(rCombatMean.damageAverage)}`);
    if (r.sRolls) p.push(`🎲${r.sRolls}${r.skillAverages?.resultAvg != null ? ` · moy.${statsAvg(r.skillAverages.resultAvg)}` : ''}`);
    sumLines.push(`• ${r.name} : ${p.join(' · ') || '—'}`);
  });
  _statsLastSummary = sumLines.join('\n');

  const heroMetric = (v, l, c) => `<div class="stats-hm"><span class="stats-hm-v" style="color:${c}">${v}</span><span class="stats-hm-l">${l}</span></div>`;
  const drawer = (title, body, { open = false, count = '', key = title, className = '' } = {}) => {
    if (!body) return '';
    const drawerKey = String(key || title);
    const shouldOpen = _statsDrawerState.has(drawerKey) ? _statsDrawerState.get(drawerKey) : open;
    const extraClass = className ? ` ${_esc(className)}` : '';
    return `
    <details class="stats-drawer${extraClass}" data-drawer-key="${_esc(drawerKey)}"${shouldOpen ? ' open' : ''}>
      <summary><span>${title}</span>${count ? `<small>${count}</small>` : ''}</summary>
      <div class="stats-drawer-body">${body}</div>
    </details>`;
  };
  const contextItems = [];
  if (mvpUnitRows.length > 1) contextItems.push(`MVP V2 : médiane de ${mvpUnitRows.length} mission${mvpUnitRows.length > 1 ? 's' : ''} (le nombre de séances d'une mission n'influe pas), repères calibrés et rendements décroissants sans plafond dur.`);
  else contextItems.push('MVP V2 : mission scorée comme une unité (indépendante du nombre de séances), repères calibrés et rendements décroissants sans plafond dur.');
  if (groupCompare.length > 1) contextItems.push('Comparaison des groupes normalisée par séance.');
  if (isAct && selectedAct) contextItems.push(`${selectedAct.missions.length} mission${selectedAct.missions.length > 1 ? 's' : ''} agrégée${selectedAct.missions.length > 1 ? 's' : ''} dans cet acte.`);
  if (!selectedMissionId && !isAct && unlinkedDates.length) contextItems.push(`${unlinkedDates.length} séance${unlinkedDates.length > 1 ? 's' : ''} non reliée${unlinkedDates.length > 1 ? 's' : ''} à une mission.`);
  if (selectedMissionId && selectedMissionDates.length) contextItems.push(`${selectedMissionDates.length} séance${selectedMissionDates.length > 1 ? 's' : ''} liée${selectedMissionDates.length > 1 ? 's' : ''} à cette mission.`);
  if ((GC.attacksTaken || 0) === 0 && (GC.attacksAvoided || 0) === 0) contextItems.push('Attaques subies/évitées : nouvelles stats, non rétroactives.');
  if (actionMean.rolls && (actionMean.coverage < 100 || actionMean.resultCoverage < 100)) {
    contextItems.push(`Moyennes : ${actionMean.resultTrackedRolls}/${actionMean.rolls} jets disposent de leur résultat final détaillé.`);
  }
  const contextSec = renderOverview && contextItems.length ? `
    <section class="stats-context">
      ${contextItems.slice(0, 4).map(x => `<span>${_esc(x)}</span>`).join('')}
    </section>` : '';
  // MVP désigné à la main par le MJ pour la vue courante (override du calcul).
  const _mvpOverrideId = _statsMvpOverrides[_statsMvpScopeKey(_statsScope)] || '';
  const _mvpOverrideRow = _mvpOverrideId
    ? (rowsById.get(_mvpOverrideId) || rows.find(r => r.id === _mvpOverrideId) || null)
    : null;
  const _mvpScopeNoun = _statsScope
    ? (_statsScope.startsWith('mission:') ? 'la mission' : _statsScope.startsWith('act:') ? "l'acte" : 'la séance')
    : 'la campagne';
  // Bouton MJ dans l'EN-TÊTE de la section (pas de carte dans la carte), et bandeau
  // sobre (sans bordure) quand un MVP est choisi à la main.
  const mvpMjBtn = (renderOverview && STATE.isAdmin && rows.length)
    ? `<button class="stats-sec-tool" data-action="_statsMvpOverridePick" title="Désigner le MVP de ${_mvpScopeNoun} à la main">🏆 MVP</button>`
    : '';
  const mvpChosenSec = (renderOverview && _mvpOverrideRow)
    ? `<div class="stats-mvp-chosen">
        <span class="stats-mvp-chosen-tag">🏆 MVP de ${_mvpScopeNoun} · choisi par le MJ</span>
        <span class="stats-mvp-chosen-who">${_statsAvatar(_mvpOverrideRow.id, _mvpOverrideRow.name, 34)}<b>${_esc(_mvpOverrideRow.name)}</b></span>
        ${STATE.isAdmin ? '<button class="stats-mvp-chosen-reset" data-action="_statsMvpClearOverride">↩ Calcul auto</button>' : ''}
      </div>`
    : '';
  let mvpDetailSec = '';
  const mvpSec = renderOverview && mvps.length ? (() => {
    const mvpParts = (leader) => {
      const details = leader.impactDetails || {};
      const parts = [`📊 ${details.confidence?.label || 'Calcul provisoire'}`];
      if (leader.combat.dmgDealt) parts.push(`🗡️ ${leader.combat.dmgDealt} dégâts`);
      if (leader.combat.heal) parts.push(`💚 ${leader.combat.heal} soin`);
      if (leader.combat.spellsCast) parts.push(`🔮 ${leader.combat.spellsCast} sorts`);
      if (leader.combat.tacticalSpells) parts.push(`✨ ${leader.combat.tacticalSpells} tactique`);
      if (leader.combat.supportSpells) parts.push(`🛡️ ${leader.combat.supportSpells} soutien`);
      if (leader.combat.afflictionSpells) parts.push(`💀 ${leader.combat.afflictionSpells} affliction`);
      if (leader.combat.controlSpells) parts.push(`🌀 ${leader.combat.controlSpells} contrôle`);
      if (leader.combat.attacksTaken) parts.push(`🧱 ${leader.combat.attacksTaken} ciblages`);
      if (leader.combat.attacksAvoided) parts.push(`🛡️ ${leader.combat.attacksAvoided} évitées`);
      if (leader.combat.dmgTaken) parts.push(`🩸 ${leader.combat.dmgTaken} subis`);
      if (leader.sRolls) parts.push(`🎲 ${leader.sRolls} jets`);
      if (leader.combat.kosDealt) parts.push(`☠️ ${leader.combat.kosDealt} KO`);
      if (leader.combat.kosTaken) parts.push(`💀 ${leader.combat.kosTaken} à terre`);
      return parts;
    };
    const parts = [];
    if (mvps.length === 1) parts.push(...mvpParts(mvps[0]));
    else mvps.forEach(leader => parts.push(`${_esc(leader.name)} · ${mvpParts(leader).slice(0, 3).join(' · ') || 'impact équilibré'}`));
    const title = mvps.length > 1 ? "MVP d'impact V2 ex æquo" : "MVP d'impact V2";
    const leadersHtml = mvps.map(leader => `<div class="stats-mvp-leader">
      ${_statsAvatar(leader.id, leader.name, 42)}
      <div><span class="stats-mvp-eyebrow">${title}</span><b>${_esc(leader.name)}</b></div>
    </div>`).join('');
    const fmtPts = (v) => {
      const abs = Math.abs(v);
      const txt = Number.isInteger(abs) ? String(abs) : abs.toFixed(1).replace(/\.0$/, '');
      return `${v >= 0 ? '+' : '-'}${txt}`;
    };
    const detailLeaders = impactRows.slice(0, Math.max(4, mvps.length));
    if (!_statsMvpDetailId || !detailLeaders.some(leader => leader.id === _statsMvpDetailId)) {
      _statsMvpDetailId = detailLeaders[0]?.id || '';
    }
    const activeDetailLeader = detailLeaders.find(leader => leader.id === _statsMvpDetailId) || detailLeaders[0];
    const detailTabsHtml = detailLeaders.length > 1 ? `<div class="stats-mvp-tabs">
      ${detailLeaders.map((leader, index) => {
        const details = leader.impactDetails || { score: leader.impact || 0 };
        return `<button type="button" class="${leader.id === activeDetailLeader?.id ? 'active' : ''}" data-action="_statsMvpDetailPick" data-id="${_esc(leader.id)}">
          ${_statsAvatar(leader.id, leader.name, 22)}
          <span>${_esc(leader.name)}<small>${leader.impactEligible === false ? 'Provisoire' : index === 0 ? 'MVP' : `#${index + 1}`}</small></span>
          <b>${details.score}</b>
        </button>`;
      }).join('')}
    </div>` : '';
    const calcHtml = activeDetailLeader ? (() => {
      const leader = activeDetailLeader;
      const index = Math.max(0, detailLeaders.findIndex(x => x.id === leader.id));
      const details = leader.impactDetails || { entries: [], gained: 0, lost: 0, score: leader.impact || 0 };
      const fmtNum = (v) => Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
      const calcRow = (e) => {
        const unit = Math.abs(e.points / Math.max(1, e.count));
        const formula = e.count === 1 ? fmtPts(e.points) : `${e.points < 0 ? '-' : '+'}${e.count} × ${fmtNum(unit)}`;
        const axisMeta = Number.isFinite(Number(e.normalized))
          ? `<span class="stats-mvp-axis-meta">
              <small>${details.mode === 'campaign' ? 'Indice médian' : 'Indice après rendements'} <b>${fmtNum(e.normalized)}</b></small>
              ${details.mode === 'campaign'
                ? `<small>Niveau médian <b>${fmtNum(e.baseNormalized)}%</b></small><small>Historique <b>${details.sessionCount || 1} séance${(details.sessionCount || 1) > 1 ? 's' : ''}</b></small>`
                : `<small>Niveau du repère <b>${fmtNum(e.baseNormalized)}%</b></small><small>Repère fixe <b>${fmtNum(e.reference)}</b></small>`}
              <small>Axe #${e.axisRank || 1} <b>${Math.round((e.dampener ?? 1) * 100)}%</b></small>
            </span>`
          : `<span class="stats-mvp-calc-formula">${e.formula || formula}</span>`;
        const subRows = Array.isArray(e.children) && e.children.length
          ? `<div class="stats-mvp-calc-subrows">${e.children.map(part => {
              const sign = part.points >= 0 ? '+' : '-';
              return `<span><i>${part.icon || ''}</i><b>${_esc(part.label)}</b><em>${fmtNum(part.count)} × ${fmtNum(Math.abs(part.coef || 0))}</em><strong>${sign}${fmtNum(Math.abs(part.points || 0))}</strong></span>`;
            }).join('')}</div>`
          : '';
        return `<div class="stats-mvp-calc-row">
          <span class="stats-mvp-calc-main"><b>${e.icon}</b><span>${_esc(e.label)}</span></span>
          ${axisMeta}
          <strong>${fmtPts(e.points)}</strong>
          ${subRows}
        </div>`;
      };
      const calcGroup = (title, entries, cls) => `<div class="stats-mvp-calc-group ${cls}">
        <div class="stats-mvp-calc-group-title">${title}</div>
        <div class="stats-mvp-calc-rows">${entries.length ? entries.map(calcRow).join('') : '<div class="stats-mvp-calc-empty">Aucun</div>'}</div>
      </div>`;
      const gainedEntries = details.entries.filter(e => e.points > 0);
      const confidence = details.confidence || { label: 'Provisoire', reason: 'couverture inconnue' };
      return `<div class="stats-mvp-calc">
        <div class="stats-mvp-calc-head">
          <div class="stats-mvp-calc-name">${_esc(leader.name)}${index === 0 ? ' · MVP' : ` · candidat #${index + 1}`}</div>
          <div class="stats-mvp-calc-net">${details.score}<span>impact</span></div>
        </div>
        <div class="stats-mvp-calc-total">
          <span>Confiance <b>${_esc(confidence.label)}</b> · ${_esc(confidence.reason || '')}</span>
        </div>
        ${calcGroup('Axes d\'impact', gainedEntries, 'is-gain')}
      </div>`;
    })() : '';
    // Refonte (étape 5) : le drawer verbeux est remplacé par les axes affichés
    // directement dans la carte + le bandeau des candidats (bascule la fiche).
    mvpDetailSec = '';
    const lead = activeDetailLeader || mvps[0];
    const leadDetails = lead?.impactDetails || { entries: [], score: lead?.impact || 0 };
    const isTopLead = detailLeaders[0]?.id === lead?.id;
    const fmtMvpNum = (value) => {
      const number = Number(value) || 0;
      return Number.isInteger(number)
        ? number.toLocaleString('fr-FR')
        : number.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
    };
    const axisFormula = (key) => (MVP_AXIS_GUIDE[key]?.contributions || [])
      .map(item => `${item.label} × ${fmtMvpNum(item.coef)}`)
      .join(' + ');
    // On affiche l'INDICE de performance par axe (repère = 100), pas les points
    // pondérés par le rang : sinon l'axe signature d'un perso (l'offense d'un DPS
    // classé 2e/3e) apparaît écrasé à ~5 % de sa valeur et devient illisible.
    const axisPerf = e => Number.isFinite(Number(e.normalized)) ? Number(e.normalized) : (e.points || 0);
    // Les quatre axes restent visibles, même à zéro : leur absence était une
    // des raisons pour lesquelles les joueurs ne comprenaient pas le calcul.
    const axes = [...(leadDetails.entries || [])].sort((a, b) => (a.axisRank || 9) - (b.axisRank || 9));
    const axesMax = Math.max(...axes.map(axisPerf), 1);
    const axesHtml = axes.map(a => {
      const perf = axisPerf(a);
      const guide = MVP_AXIS_GUIDE[a.key] || {};
      const formula = axisFormula(a.key);
      const contrib = `${guide.summary || a.label} ${formula ? `Calcul brut : ${formula}. ` : ''}Indice ${fmtMvpNum(perf)} (repère 100), puis ${Math.round((a.dampener ?? 1) * 100)} % au rang #${a.axisRank || 1}.`;
      const scaleWidth = Math.round(Math.min(250, Math.max(0, perf)) / 250 * 100);
      return `<div class="stats-axe stats-axe--${_esc(a.key)}" title="${_esc(contrib)}">
      <span class="stats-axe-label"><i></i><b>${_esc(a.label)}</b></span>
      <span class="stats-axe-bar"><i style="width:${scaleWidth}%"></i></span>
      <span class="stats-axe-pts"><b>${fmtMvpNum(perf)}</b><small>%</small></span>
      <span class="stats-axe-weight">${Number(a.points || 0) >= .5 ? `+${fmtMvpNum(a.points)}` : '—'}</span>
    </div>`;
    }).join('');
    const detailedAxesHtml = axes.map(axis => {
      const guide = MVP_AXIS_GUIDE[axis.key] || {};
      const currentParts = leadDetails.mode === 'campaign'
        ? ''
        : (axis.children || []).map(part => `<span>
            <i>${part.icon || '•'}</i>
            <b>${_esc(part.label)}</b>
            <em>${fmtMvpNum(part.count)} × ${fmtMvpNum(part.coef)}</em>
            <strong>${fmtMvpNum(part.points)} pts bruts</strong>
          </span>`).join('');
      const weightPct = Math.round((axis.dampener ?? 0) * 100);
      return `<article class="stats-mvp-rule-axis stats-mvp-rule-axis--${_esc(axis.key)}">
        <header><span>${axis.icon || '•'}</span><div><b>${_esc(axis.label)}</b><small>${_esc(guide.summary || '')}</small></div></header>
        <div class="stats-mvp-rule-formula">${_esc(axisFormula(axis.key))}</div>
        ${guide.note ? `<p>${_esc(guide.note)}</p>` : ''}
        ${currentParts ? `<div class="stats-mvp-rule-parts">${currentParts}</div>` : ''}
        <div class="stats-mvp-rule-chain">
          <span><small>${leadDetails.mode === 'campaign' ? 'Contribution médiane' : 'Contribution brute'}</small><b>${fmtMvpNum(axis.raw)}</b></span>
          <i>→</i><span><small>Repère de la vue</small><b>${fmtMvpNum(axis.reference)}</b></span>
          <i>→</i><span><small>Niveau du repère</small><b>${fmtMvpNum(axis.baseNormalized)}%</b></span>
          <i>→</i><span><small>Après rendements</small><b>${fmtMvpNum(axis.normalized)}</b></span>
          <i>→</i><span><small>Axe #${axis.axisRank || 1} · poids ${weightPct}%</small><b>${fmtPts(axis.points)}</b></span>
        </div>
      </article>`;
    }).join('');
    const weightsLabel = MVP_SCORING_GUIDE.axisWeights.map((weight, index) => `axe #${index + 1} : ${Math.round(weight * 100)} %`).join(' · ');
    const capsLabel = MVP_SCORING_GUIDE.softCaps.map((tier, index, tiers) => {
      const start = index ? tiers[index - 1].upTo : 0;
      return Number.isFinite(tier.upTo)
        ? `${start}–${tier.upTo} à ${Math.round(tier.multiplier * 100)} %`
        : `au-delà de ${start} à ${Math.round(tier.multiplier * 100)} %`;
    }).join(' · ');
    const mvpExplanationHtml = `<details class="stats-mvp-rules">
      <summary><span><b>Comment ce score est-il calculé ?</b><small>Formules, repères et poids des quatre axes</small></span><i>⌄</i></summary>
      <div class="stats-mvp-rules-body">
        <div class="stats-mvp-rule-intro">
          <p><b>1.</b> Les actions produisent des points bruts dans un seul axe. <b>2.</b> Ce total est comparé au repère de la vue : atteindre le repère donne un indice 100. <b>3.</b> Les rendements deviennent progressivement plus faibles au-dessus de 100. <b>4.</b> Les axes du personnage sont classés, puis pondérés avant addition.</p>
          <span><b>Poids :</b> ${_esc(weightsLabel)}</span>
          <span><b>Rendements :</b> ${_esc(capsLabel)}</span>
          <span><b>Repères :</b> médiane des contributions positives quand au moins ${MVP_SCORING_GUIDE.minimumCalibrationSamples} profils sont disponibles ; sinon valeurs stables par défaut.</span>
          ${leadDetails.mode === 'campaign' ? `<span><b>Vue actuelle :</b> chaque mission compte comme une unité ; le score affiché utilise la médiane de ${leadDetails.sessionCount || 1} mission${(leadDetails.sessionCount || 1) > 1 ? 's' : ''}, pas leur cumul.</span>` : '<span><b>Vue actuelle :</b> les valeurs ci-dessous correspondent directement à la mission ou séance affichée.</span>'}
        </div>
        <div class="stats-mvp-rule-grid">${detailedAxesHtml}</div>
      </div>
    </details>`;
    const runnersHtml = detailLeaders.length > 1 ? `<div class="stats-mvp-runners">
      ${detailLeaders.slice(0, 4).map((p, i) => `<button type="button" class="stats-runner${p.id === lead?.id ? ' on' : ''}" data-action="_statsMvpDetailPick" data-id="${_esc(p.id)}">
        ${_statsAvatar(p.id, p.name, 24)}<span>${_esc(p.name)}<em>${i === 0 ? 'MVP' : '#' + (i + 1)}</em></span><b>${p.impactDetails?.score ?? p.impact}</b>
      </button>`).join('')}</div>` : '';
    const mvpMode = leadDetails.mode === 'campaign'
      ? `médiane de ${leadDetails.sessionCount || mvpUnitRows.length || 1} mission${(leadDetails.sessionCount || mvpUnitRows.length || 1) > 1 ? 's' : ''}`
      : 'sur cette séance';
    const confidence = leadDetails.confidence || { level: 'low', label: 'Provisoire' };
    return `<div class="stats-mvp">
      <div class="stats-mvp-top">
        ${_statsAvatar(lead.id, lead.name, 58)}
        <div class="stats-mvp-name"><span class="stats-mvp-k">${isTopLead ? 'Meilleur impact' : 'Candidat au MVP'}</span><b>${_esc(lead.name)}</b><small>${_esc(mvpMode)} · <span class="stats-mvp-confidence is-${_esc(confidence.level || 'low')}">${_esc(confidence.label || 'Provisoire')}</span></small></div>
        <div class="stats-mvp-sc"><b>${leadDetails.score ?? lead.impact}</b><small>points</small></div>
      </div>
      <div class="stats-axes">${axesHtml || '<div class="stats-empty-inline">Aucun axe positif sur ce périmètre.</div>'}</div>
      <p class="stats-v2-mvp-note">Barre = performance par rapport au <b>repère</b> du périmètre (trait = 100 %, la performance médiane). L’axe dominant compte en entier, le 2ᵉ à 20 %, le 3ᵉ à 5 %.</p>
      <div class="stats-mvp-footer">${runnersHtml}<button type="button" data-action="_statsMvpExplain"><span aria-hidden="true">ⓘ</span> Comment c’est calculé ?</button></div>
    </div>`;
  })() : '';
  const groupMax = {
    dmg: Math.max(1, ...groupCompare.map(g => (g.combat.dmgDealt || 0) / Math.max(1, g.count))),
    heal: Math.max(1, ...groupCompare.map(g => (g.combat.heal || 0) / Math.max(1, g.count))),
    spells: Math.max(1, ...groupCompare.map(g => (g.combat.spellsCast || 0) / Math.max(1, g.count))),
    rolls: Math.max(1, ...groupCompare.map(g => (g.skills.rolls || 0) / Math.max(1, g.count))),
    hit: Math.max(1, ...groupCompare.map(g => g.hitRate || 0)),
  };
  const groupMetricLine = (ic, lbl, val, max, col, suffix = '', sessions = 1, normalize = true) => {
    const base = normalize ? (_statsNum(val) / Math.max(1, sessions)) : _statsNum(val);
    const avg = normalize && sessions > 1 ? `<small>${Number.isInteger(base) ? base : base.toFixed(1)}/séance</small>` : '';
    return `<div class="stats-group-metric" style="--gm:${col}">
    <span class="stats-group-metric-lbl"><span>${ic}</span>${lbl}</span>
    <span class="stats-group-metric-bar"><span style="width:${Math.max(3, Math.round((base / max) * 100))}%"></span></span>
    <b>${val}${suffix}${avg}</b>
  </div>`;
  };
  const groupSessionItem = (x) => `<div class="stats-group-session">
    <div class="stats-group-session-main">
      <span class="stats-time-date">📅 ${_statsSessionLabel(x.d)}</span>
      <span class="stats-time-avatars">${x.rows.slice(0, 6).map(r => _statsAvatar(r.id, r.name, 18)).join('')}</span>
    </div>
    <div class="stats-time-metrics">
      <span>🗡️ ${x.combat.dmgDealt}</span>
      <span>💚 ${x.combat.heal}</span>
      <span>🔮 ${x.combat.spellsCast}</span>
      <span>🎲 ${x.skills.rolls}</span>
    </div>
  </div>`;
  const missionGroupsSec = renderRanking && groupCompare.length ? `
    <section class="stats-sec">
      <div class="stats-sec-hd">👥 Groupes & séances</div>
      <div class="stats-mission-groups">
        ${groupCompare.map(g => {
          const sessions = [...g.dates].sort().map(d => {
            const dateRowsRaw = _statsRowsFor([d]);
            const dateRows = (sel && sel.size) ? dateRowsRaw.filter(r => sel.has(r.id)) : dateRowsRaw;
            const agg = _statsAggregateRows(dateRows);
            return { d, rows: dateRows, ...agg };
          }).filter(x => x.rows.length || x.combat.attacks || x.skills.rolls);
          return `<div class="stats-group-card stats-group-card--merged">
            <div class="stats-group-hd">
              <div class="stats-group-title" title="${_esc(g.label)}">👥 ${_esc(g.label)}</div>
              <span class="stats-group-count">📅 ${g.count}</span>
            </div>
            <div class="stats-group-roster">
              <span class="stats-group-roster-lbl">Participants</span>
              <span class="stats-group-members">${g.quest ? _statsGroupMembersMiniHtml(g.quest) : g.rows.slice(0, 5).map(r => _statsAvatar(r.id, r.name, 18)).join('')}</span>
            </div>
            <div class="stats-group-metrics">
              ${groupMetricLine('🗡️', 'Dégâts', g.combat.dmgDealt, groupMax.dmg, '#c9b6ff', '', g.count)}
              ${groupMetricLine('💚', 'Soin', g.combat.heal, groupMax.heal, '#4fd3a6', '', g.count)}
              ${groupMetricLine('🔮', 'Sorts', g.combat.spellsCast, groupMax.spells, '#bca0ff', '', g.count)}
              ${groupMetricLine('🎲', 'Jets', g.skills.rolls, groupMax.rolls, '#7fb0ff', '', g.count)}
              ${groupMetricLine('🎯', 'Touche', g.hitRate, groupMax.hit, '#22c38e', '%', 1, false)}
            </div>
            ${sessions.length ? drawer('Séances jouées', `<div class="stats-group-sessions">${sessions.map(groupSessionItem).join('')}</div>`, { key: `group-sessions:${g.key}`, count: `${sessions.length}` }) : ''}
          </div>`;
        }).join('')}
      </div>
    </section>` : '';
  _statsVisualSummary = {
    scopeLabel,
    hitRate,
    metrics: [
      ['Attaques', GC.attacks, '#ff9d7a'],
      ['Dégâts', GC.dmgDealt, '#c9b6ff'],
      ['Sorts', GC.spellsCast, '#bca0ff'],
      ['Soin', GC.heal, '#4fd3a6'],
      ['Jets', GS.rolls, '#7fb0ff'],
    ],
    awards: awards.slice(0, 6),
    mvp: mvps.length ? { name: mvps.map(x => x.name).join(' & '), score: topImpact } : null,
    groups: groupCompare.slice(0, 4).map(g => ({
      label: g.label,
      dmg: g.combat.dmgDealt,
      heal: g.combat.heal,
      rolls: g.skills.rolls,
      sessions: g.count,
      dmgAvg: Math.round((g.combat.dmgDealt || 0) / Math.max(1, g.count)),
    })),
  };
  _statsVisualSummaryEnricher = needsImpact ? null : () => {
    const exportDates = dateKey ? [] : [...new Set(scopeDates || allDates)];
    const exportSessions = exportDates
      .map(date => ({ date, rows: _statsRowsFor([date]) }))
      .filter(session => session.rows.length > 0);
    const exportScores = scoreMvpView({ rows: allRows, sessionRows: exportSessions, visibleIds: sel, autoCalibrate: true });
    const exportRowsById = new Map(rows.map(row => [row.id, row]));
    const exportImpactRows = exportScores.map(result => {
      const source = exportRowsById.get(result.id);
      return source ? { ...source, impact: result.score, impactEligible: result.eligible } : null;
    }).filter(Boolean);
    const eligibleRows = exportImpactRows.filter(row => row.impactEligible !== false);
    const exportPool = eligibleRows.length ? eligibleRows : exportImpactRows;
    const exportTop = exportPool[0]?.impact || 0;
    const exportMvps = exportTop > 0 ? exportPool.filter(row => row.impact === exportTop) : [];
    const exportGroups = groupCompareOptions.map(comparableAggregate).filter(g => g.active);
    return {
      mvp: exportMvps.length ? { name: exportMvps.map(x => x.name).join(' & '), score: exportTop } : null,
      groups: exportGroups.slice(0, 4).map(g => ({
        label: g.label,
        dmg: g.combat.dmgDealt,
        heal: g.combat.heal,
        rolls: g.skills.rolls,
        sessions: g.count,
        dmgAvg: Math.round((g.combat.dmgDealt || 0) / Math.max(1, g.count)),
      })),
    };
  };

  // ── Sections (recomposées en colonnes plus bas) ──
  const emoteTotal = rows.reduce((s, r) => s + r.emoteTotal, 0);
  const detailRow = (ic, lbl, val, hint = '') => `<div class="stats-detail-row">
    <span>${ic} ${lbl}${hint ? `<small>${hint}</small>` : ''}</span><b>${val}</b>
  </div>`;
  const detailPanel = (title, rowsHtml) => `<section class="stats-detail-panel">
    <div class="stats-detail-title">${title}</div>
    <div class="stats-detail-rows">${rowsHtml}</div>
  </section>`;
  const combatSec = renderAudit ? detailPanel(combatTitle, [
    detailRow('⚔️', 'Attaques', GC.attacks),
    detailRow('🎯', 'Taux de réussite', `${hitRate}%`),
    detailRow('D20', 'Jet naturel moyen', statsAvg(combatMean.attackNaturalAverage)),
    detailRow('∑', 'Jet final moyen', statsAvg(combatMean.attackResultAverage)),
    detailRow('🗡️', 'Dégâts infligés', GC.dmgDealt),
    detailRow('💥', 'Réussites critiques', GC.crits),
    detailRow('💔', 'Échecs critiques', GC.fumbles),
    detailRow('🛡️', 'Dégâts subis', GC.dmgTaken),
    detailRow('🧾', 'Surplus ignoré', GC.damageTakenCorrection, 'dégâts théoriques au-delà des PV réellement perdus'),
    detailRow('🧱', 'Attaques subies', GC.attacksTaken, 'nouvelles stats'),
    detailRow('🛡️', 'Attaques évitées', GC.attacksAvoided, 'nouvelles stats'),
    detailRow('☠️', 'KO infligés', GC.kosDealt),
    detailRow('💀', 'Fois mis KO', GC.kosTaken),
  ].join('')) : '';
  const magicSec = renderAudit ? detailPanel('🔮 Magie & soutien', [
    detailRow('🔮', 'Sorts lancés', GC.spellsCast),
    detailRow('✨', 'Sorts tactiques', GC.tacticalSpells),
    detailRow('🛡️', 'Soutien appliqué', GC.supportSpells),
    detailRow('💀', 'Afflictions appliquées', GC.afflictionSpells),
    detailRow('🌀', 'Contrôles appliqués', GC.controlSpells, 'nouvelle statistique'),
    detailRow('🔋', 'PM dépensés', GC.pmSpent),
    detailRow('💚', 'Soin prodigué', GC.heal),
    detailRow('🧙', 'Lanceur le + actif', topMage ? _esc(topMage.name) : '—'),
  ].join('')) : '';
  const competencesSec = renderAudit ? detailPanel('🎲 Compétences & RP', [
    detailRow('🎲', 'Jets de compétence', GS.rolls),
    detailRow('💥', 'Réussites critiques', GS.crits),
    detailRow('💔', 'Échecs critiques', GS.fumbles),
    detailRow('💬', 'Émotes utilisées', emoteTotal),
    detailRow('🏅', 'Compétence la + jouée', topSkill ? _esc(topSkill.n) : '—'),
  ].join('')) : '';
  const podiumMeta = (e) => e.contributor ? `<span class="stats-pod-caster" title="${_esc((e.contributors || []).map(c => `${c.name} ×${c.count}`).join(' · '))}">
    <span class="stats-pod-caster-avatars">${(e.contributors || []).slice(0, 4).map(c => _statsAvatar(c.id, c.name, 18)).join('')}${(e.contributors || []).length > 4 ? `<span class="stats-pod-more">+${(e.contributors || []).length - 4}</span>` : ''}</span>
    <span>${_esc(e.contributor.name)}${(e.contributors || []).length > 1 ? ` +${(e.contributors || []).length - 1}` : ''}</span>${e.contributor.count !== e.c ? `<small>×${e.contributor.count}</small>` : ''}
  </span>` : '';
  const palmaresSec = _statsTab === 'ranking' && (spellTally.length || emoteTally.length || skillTally.length) ? `
    <section class="stats-sec">
      <div class="stats-podiums">
        ${_statsPodium('Sorts lancés', spellTally, null, { icon: '🔮', accent: '#bca0ff', meta: podiumMeta })}
        ${_statsPodium('Compétences jouées', skillTally, null, { icon: '🎲', accent: '#7fb0ff', meta: podiumMeta })}
        ${_statsPodium('Émotes utilisées', emoteTally, (l) => _statsEmoteHtml(l, 'stats-emote-sm'), { icon: '😄', accent: '#4fd3a6', meta: podiumMeta })}
      </div>
    </section>` : '';

  const detailedKpisHtml = renderAudit
    ? `<div class="stats-detail-grid">${combatSec}${magicSec}${competencesSec}</div>`
    : '';
  const sortedRows = renderPlayers
    ? [...rows].sort((a, b) => (b.combat.attacks + b.sRolls) - (a.combat.attacks + a.sRolls))
    : [];
  const charsHtml = renderPlayers ? `<section class="stats-sec stats-roster-sec">
    <div class="stats-chars">${sortedRows.map(charBlock).join('')}</div>
  </section>` : '';
  const statChip = (ic, value, label, color) => `<div class="stats-score-chip" style="--sc:${color}">
    <span>${ic}</span><b>${value}</b><small>${label}</small>
  </div>`;
  const scopeDateCount = Array.isArray(scopeDates) ? scopeDates.length : allDates.length;
  const averageCard = (icon, value, label, sample, color, suffix = '') => `<article class="stats-average-card" style="--avg:${color}">
    <span class="stats-average-icon">${icon}</span>
    <span class="stats-average-copy"><small>${label}</small><b>${statsAvg(value)}${value == null ? '' : suffix}</b><em>${sample}</em></span>
  </article>`;
  const actionBreakdown = [
    GS.rolls ? `${GS.rolls} compétence${GS.rolls > 1 ? 's' : ''}` : '',
    aggregate.actionCombat.attacks ? `${aggregate.actionCombat.attacks} attaque${aggregate.actionCombat.attacks > 1 ? 's' : ''}` : '',
    actionMean.supplementalRolls ? `${actionMean.supplementalRolls} soin${actionMean.supplementalRolls > 1 ? 's' : ''}/soutien` : '',
  ].filter(Boolean).join(' + ') || 'Aucune action au d20';
  // ── Jets & moyennes : compétences, combat, puis vue réellement globale. ──
  const _luckInline = (v) => { const n = Number(v); if (!Number.isFinite(n)) return '<span class="stats-tbl-z">—</span>'; const cls = n > 10.5 ? 'is-lucky' : n < 10.5 ? 'is-unlucky' : 'is-even'; return `<span class="stats-luck ${cls}">${statsAvg(n)}<small>/20</small></span>`; };
  const combatActionMean = aggregateActionAverages({}, aggregate.actionCombat, aggregate.actionExtras);
  const _rollMetric = (label, value, hint, color) => `<span class="stats-roll-metric" style="--rm:${color}"><small>${label}</small><b>${value}</b><em>${hint}</em></span>`;
  const _rollGroup = (icon, title, subtitle, values, color) => `<article class="stats-roll-group" style="--rg:${color}">
    <header><span>${icon}</span><div><b>${title}</b><small>${subtitle}</small></div></header>
    <div>${values.join('')}</div>
  </article>`;
  const _sortRollRows = (items, table, getters) => {
    const active = _statsRollSort.table === table;
    const key = active && getters[_statsRollSort.key] ? _statsRollSort.key : 'count';
    const dir = active ? _statsRollSort.dir : -1;
    return [...items].sort((a, b) => {
      const av = getters[key](a), bv = getters[key](b);
      if (typeof av === 'string' || typeof bv === 'string') return String(av).localeCompare(String(bv), 'fr') * dir;
      return ((_statsNum(av) - _statsNum(bv)) || String(a.name || a.sk || '').localeCompare(String(b.name || b.sk || ''), 'fr')) * dir;
    });
  };
  const _rollTh = (table, key, label, className = '') => {
    const active = _statsRollSort.table === table && _statsRollSort.key === key;
    return `<th class="${className}${className ? ' ' : ''}stats-th-sort${active ? ' on' : ''}" data-action="_statsSortRolls" data-table="${table}" data-key="${key}">${label}${active ? `<span class="stats-th-arw">${_statsRollSort.dir === -1 ? '▼' : '▲'}</span>` : ''}</th>`;
  };
  const skillGetters = {
    name: s => s.sk, count: s => s.rolls, natural: s => s.naturalAvg ?? -1,
    result: s => s.resultAvg ?? -1, crits: s => s.crits + s.fumbles,
  };
  const _skillsSorted = _sortRollRows(GS.perSkill || [], 'skills', skillGetters);
  const _skMax = Math.max(..._skillsSorted.map(s => s.rolls), 1);
  const averageSkillRows = renderRolls ? _skillsSorted.map(s => `<tr>
    <td class="stats-td-who"><span class="stats-who-in"><b>${_esc(s.sk)}</b></span></td>
    <td><span class="stats-cellbar" style="--mc:#7fb0ff"><i style="width:${Math.round(s.rolls / _skMax * 100)}%"></i><b>${s.rolls}</b></span></td>
    <td>${_luckInline(s.naturalAvg)}</td>
    <td class="on">${statsAvg(s.resultAvg)}</td>
    <td><span style="color:var(--amber)">💥 ${s.crits}</span> <span class="stats-dim">${s.critRate || 0}%</span> &nbsp; <span style="color:var(--crimson)">💔 ${s.fumbles}</span> <span class="stats-dim">${s.fumbleRate || 0}%</span></td>
  </tr>`).join('') : '';
  const combatRowsRaw = rows.map(row => ({
    ...row,
    combatActions: aggregateActionAverages({}, row.actionCombat, row.actionExtras),
    actionCount: row.combatActionCount,
  })).filter(row => (row.actionCount ?? row.combatActions.rolls) > 0);
  const combatGetters = {
    name: r => r.name, count: r => r.actionCount ?? r.combatActions.rolls, natural: r => r.combatActions.naturalAvg ?? -1,
    result: r => r.combatActions.resultAvg ?? -1, crits: r => r.combatActions.crits + r.combatActions.fumbles,
  };
  const combatRows = _sortRollRows(combatRowsRaw, 'combat', combatGetters);
  const _combatMax = Math.max(...combatRows.map(r => r.actionCount ?? r.combatActions.rolls), 1);
  const averageCombatRows = renderRolls ? combatRows.map(r => {
    const a = r.combatActions;
    const actionCount = r.actionCount ?? a.rolls;
    return `<tr>
      <td class="stats-td-who"><span class="stats-who-in">${_statsAvatar(r.id, r.name, 22)}<b>${_esc(r.name)}</b></span></td>
      <td><span class="stats-cellbar" style="--mc:#ff9d7a"><i style="width:${Math.round(actionCount / _combatMax * 100)}%"></i><b>${actionCount}</b></span></td>
      <td>${_luckInline(a.naturalAvg)}</td>
      <td class="on">${statsAvg(a.resultAvg)}</td>
      <td><span style="color:var(--amber)">💥 ${a.crits}</span> <span class="stats-dim">${a.critRate || 0}%</span> &nbsp; <span style="color:var(--crimson)">💔 ${a.fumbles}</span> <span class="stats-dim">${a.fumbleRate || 0}%</span></td>
    </tr>`;
  }).join('') : '';
  const skillHist = Array.isArray(GS.hist) ? GS.hist : Array(20).fill(0);
  const attackHist = Array.from({ length: 20 }, (_, index) => rows.reduce((sum, row) =>
    sum + Number(row.actionCombat?.attackHist?.[index] || 0) + Number(row.actionExtras?.hist?.[index] || 0), 0));
  const diceHist = _statsDiceKind === 'skills' ? skillHist : _statsDiceKind === 'attacks' ? attackHist
    : skillHist.map((value, index) => value + attackHist[index]);
  const diceTracked = diceHist.reduce((sum, value) => sum + value, 0);
  const diceAverage = diceTracked ? diceHist.reduce((sum, value, index) => sum + value * (index + 1), 0) / diceTracked : null;
  const dicePeople = rows.map(row => {
    const skill = Array.isArray(row.skillAverages?.hist) ? row.skillAverages.hist : Array(20).fill(0);
    const attacks = Array.from({ length: 20 }, (_, index) => Number(row.actionCombat?.attackHist?.[index] || 0) + Number(row.actionExtras?.hist?.[index] || 0));
    const hist = _statsDiceKind === 'skills' ? skill : _statsDiceKind === 'attacks' ? attacks : skill.map((value, index) => value + attacks[index]);
    const count = hist.reduce((sum, value) => sum + value, 0);
    const average = count ? hist.reduce((sum, value, index) => sum + value * (index + 1), 0) / count : null;
    return { id: row.id, name: row.name, count, average, crits: hist[19] || 0, fumbles: hist[0] || 0 };
  }).filter(row => row.count).sort((a, b) => b.average - a.average);
  const dicePeopleHtml = dicePeople.length ? `<section class="stats-v2-dice-people stats-v2-dice-card"><header><div><span>Qui a la main chaude ?</span><h3>Chance par personnage</h3></div></header><div>${dicePeople.map(person => {
    const offset = Math.max(-1, Math.min(1, (person.average - 10.5) / 3));
    return `<article class="${person.count < 20 ? 'is-provisional' : ''}" title="${person.count < 20 ? 'Échantillon faible : moins de 20 jets détaillés' : ''}">${_statsAvatar(person.id, person.name, 24)}<b>${_esc(person.name)}</b><span class="stats-v2-luck-track"><i style="--luck:${offset}"></i></span><strong class="${person.average >= 10.8 ? 'is-lucky' : person.average <= 10.2 ? 'is-unlucky' : ''}">${person.average.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</strong><small>${person.count} jets · ${person.crits}★ ${person.fumbles}✕</small></article>`;
  }).join('')}</div><p>Barre centrée sur 10,5 (vert = au-dessus, rouge = en dessous, pleine à ±3). Grisé = moins de 20 jets : trop peu pour conclure.</p></section>` : '';
  const _avgNote = (!actionMean.trackedRolls || actionMean.coverage < 100 || actionMean.resultCoverage < 100 || combatMean.damageAverageEstimated)
    ? `<div class="stats-note"><span>ℹ️</span><span>Le journal VTT complet de l’aventure est pris en compte, sans limite de 500 entrées. Un tiret signifie que certaines actions très anciennes ne contenaient pas encore la valeur détaillée du d20 ou de ses bonus ; leur nombre et leurs critiques restent comptés.</span></div>` : '';
  const averagesHtml = renderRolls ? `<section class="stats-v2-section stats-v2-dice" id="moyennes">
    <header class="stats-v2-page-head"><div><h2>Dés & chance</h2></div><nav class="stats-segm"><button type="button" class="${_statsDiceKind === 'all' ? 'on' : ''}" data-action="_statsDiceKind" data-kind="all">Tous les jets</button><button type="button" class="${_statsDiceKind === 'skills' ? 'on' : ''}" data-action="_statsDiceKind" data-kind="skills">Compétences</button><button type="button" class="${_statsDiceKind === 'attacks' ? 'on' : ''}" data-action="_statsDiceKind" data-kind="attacks">Attaques</button></nav></header>
    <div class="stats-v2-dice-overview">
      <section class="stats-v2-dice-card stats-v2-dice-summary"><header><div><span>Synthèse</span><h3>Chance au dé</h3></div></header><div class="stats-v2-dice-average"><small>Moyenne naturelle</small><b>${diceAverage == null ? '—' : diceAverage.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</b><span>/ 20 · théorie 10,5</span><i style="--avg:${diceAverage == null ? 50 : Math.max(0, Math.min(100, diceAverage / 20 * 100))}%"><u></u></i><em><span>1</span><span>10,5</span><span>20</span></em></div><div class="stats-v2-luck"><div><small>Jets détaillés</small><b>${diceTracked.toLocaleString('fr-FR')}</b></div><div><small>Réussites critiques</small><b>${diceHist[19] || 0} <i>${diceTracked ? ((diceHist[19] || 0) / diceTracked * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) : 0}%</i></b><span>attendu 5 %</span></div><div><small>Échecs critiques</small><b>${diceHist[0] || 0} <i>${diceTracked ? ((diceHist[0] || 0) / diceTracked * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) : 0}%</i></b><span>attendu 5 %</span></div></div><p>${diceTracked.toLocaleString('fr-FR')} jets au d20 détaillés. Les plus anciens peuvent n’enregistrer que leur nombre et leurs critiques.</p></section>
      <section class="stats-v2-dice-card stats-v2-dice-hist"><header><div><span>Distribution</span><h3>Faces obtenues <em>Nouveau</em></h3></div></header>${_statsHistogramHtml(diceHist, { tone: _statsDiceKind })}<p>Chaque face devrait sortir environ 5 %. Un écart isolé est normal : regarde la tendance, pas une barre.</p></section>
    </div>
    ${dicePeopleHtml}
    ${_avgNote}
    <section class="stats-v2-dice-card stats-v2-skills"><header><div><span>Compétences</span><h3>Par compétence</h3></div><small>${_skillsSorted.length} compétence${_skillsSorted.length > 1 ? 's' : ''} jouée${_skillsSorted.length > 1 ? 's' : ''}</small></header><div class="stats-tbl-wrap"><table class="stats-tbl">
      <thead><tr>${_rollTh('skills', 'name', 'Compétence', 'stats-th-who')}${_rollTh('skills', 'count', 'Nombre')}${_rollTh('skills', 'natural', 'Chance au dé')}${_rollTh('skills', 'result', 'Résultat moyen')}${_rollTh('skills', 'crits', 'Crit. / échecs')}</tr></thead>
      <tbody>${averageSkillRows || '<tr><td colspan="5" class="stats-tbl-z" style="text-align:center;padding:16px">Aucun jet de compétence sur ce périmètre.</td></tr>'}</tbody>
    </table></div></section>
  </section>` : '';
  // Scoreboard (refonte) : jauge + périmètre, puis 5 KPI avec delta vs séance
  // précédente + sparkline. Les séries réutilisent les rows par séance déjà
  // calculées pour le MVP (aucune lecture Firestore supplémentaire) ; on les
  // remet en ordre chronologique et on applique le filtre « joueurs ».
  const chronoSessions = renderOverview ? [...mvpSessionRows]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(s => ({
      date: s.date,
      agg: _statsAggregateRows((sel && sel.size) ? s.rows.filter(r => sel.has(r.id)) : s.rows),
      mission: _statsMissionOf(s.date),
      group: _statsGroupOf(s.date),
      participants: ((sel && sel.size) ? s.rows.filter(r => sel.has(r.id)) : s.rows).length,
    })) : [];
  const kpiSeries = chronoSessions.map(s => s.agg);
  const _statsSessMetric = (agg, key) => key === 'rolls' ? (agg?.skills?.rolls || 0) : (agg?.combat?.[key] || 0);
  const _kpiNum = (v) => Number(v || 0).toLocaleString('fr-FR');
  const KPI_DEFS = [
    ['DMG', GC.dmgDealt, 'D&eacute;g&acirc;ts inflig&eacute;s', '#ff8b6b', a => a.combat.dmgDealt, 'dmgDealt'],
    ['KO', GC.kosDealt, 'Ennemis mis KO', '#ff7a59', a => a.combat.kosDealt, 'kosDealt'],
    ['PV', GC.heal, 'Soin prodigu&eacute;', '#31d2a0', a => a.combat.heal, 'heal'],
    ['SUB', GC.dmgTaken, 'D&eacute;g&acirc;ts encaiss&eacute;s', '#8fb7e8', a => a.combat.dmgTaken, 'dmgTaken'],
    ['DOWN', GC.kosTaken, 'PJ mis &agrave; terre', '#ff5a7e', a => a.combat.kosTaken, 'kosTaken'],
  ];
  const _statsKpi = (short, value, label, color, pick, metricKey) => {
    const vals = kpiSeries.map(pick);
    const n = vals.length;
    const referenceValues = dateKey ? allDates.filter(key => key !== dateKey).map(key => {
      const dateRows = _statsRowsFor([key]);
      return pick(_statsAggregateRows((sel && sel.size) ? dateRows.filter(row => sel.has(row.id)) : dateRows));
    }) : [];
    const reference = referenceValues.length ? referenceValues.reduce((sum, item) => sum + item, 0) / referenceValues.length : null;
    const d = dateKey && reference != null ? value - reference : null;
    const prev = dateKey ? reference : 0;
    const pct = (d != null && prev) ? Math.round(d / prev * 100) : null;
    const hasDelta = d != null && Math.abs(pct || 0) >= 8;
    const drillKey = ({ DMG: 'dmg', KO: 'ko', PV: 'heal', SUB: 'taken', DOWN: 'taken' })[short] || 'impact';
    return `<button type="button" class="stats-kpi${_statsEvoMetric === metricKey ? ' on' : ''}" style="--mc:${color}" data-action="_statsKpiDrill" data-key="${drillKey}">
      <div class="stats-kpi-t"><span class="stats-kpi-label"><i></i><span>${label}</span></span>${hasDelta ? `<span class="stats-kpi-d ${d >= 0 ? 'up' : 'down'}${(short === 'SUB' || short === 'DOWN') ? ' is-inverse' : ''}">${d >= 0 ? '▲' : '▼'} ${pct != null ? Math.abs(pct) + '%' : Math.abs(d)}</span>` : (dateKey && reference != null ? '<span class="stats-kpi-d is-even">≈</span>' : '')}</div>
      <div class="stats-kpi-v">${_kpiNum(value)}</div>
      <div class="stats-kpi-sub">${scopeDateCount > 1 ? `≈ ${statsAvg(value / Math.max(1, scopeDateCount))} par séance` : hasDelta ? 'vs moyenne des séances' : 'séance sélectionnée'}</div>
      ${_statsMiniBars(vals)}
    </button>`;
  };
  const heroSec = renderOverview ? `<section class="stats-board">
    <div class="stats-bd-id">
      <div class="stats-bd-copy">
        <span class="stats-bd-k">${dateKey ? 'Récap de séance' : 'Bilan'}</span>
        <h2>${_esc(scopeLabel)}</h2>
        <p>${scopeDateCount} s&eacute;ance${scopeDateCount > 1 ? 's' : ''} &middot; ${rows.length} personnage${rows.length > 1 ? 's' : ''}${dateKey ? ` · ${_esc(_statsMissionOf(dateKey) || 'Mission non renseignée')}` : ''}</p>
      </div>
    </div>
    <div class="stats-kpis">${KPI_DEFS.map(d => _statsKpi(...d)).join('')}</div>
  </section>` : '';

  // ── Rythme de campagne (refonte, étape 6) : évolution par séance + missions ──
  const evoKey = _STATS_METRICS[_statsEvoMetric] ? _statsEvoMetric : 'dmgDealt';
  const evoM = _STATS_METRICS[evoKey];
  const evoVals = chronoSessions.map(s => {
    const total = _statsSessMetric(s.agg, evoKey);
    return _statsEvolutionMode === 'participant' ? total / Math.max(1, s.participants) : total;
  });
  const evoMax = Math.max(...evoVals, 1);
  const evoAvg = evoVals.length ? Math.round(evoVals.reduce((a, b) => a + b, 0) / evoVals.length) : 0;
  const evoStep = chronoSessions.length > 12 ? 2 : 1;
  const _canTimeline = chronoSessions.length > 1;
  const rythmeToggle = `<div class="stats-segm">
    <button class="${_statsEvolutionMode === 'total' ? 'on' : ''}" data-action="_statsEvolutionMode" data-mode="total">Total</button>
    <button class="${_statsEvolutionMode === 'participant' ? 'on' : ''}" data-action="_statsEvolutionMode" data-mode="participant">Par participant</button>
  </div>`;
  const missionBands = [];
  chronoSessions.forEach((session, index) => {
    const key = `${session.mission || 'Sans mission'}\u0000${session.group || ''}`;
    const previous = missionBands.at(-1);
    if (previous?.key === key) previous.count += 1;
    else missionBands.push({ key, label: session.mission || 'Sans mission', group: session.group, start: index, count: 1 });
  });
  const groupColors = new Map();
  const missionBandHtml = missionBands.length ? `<div class="stats-v2-mission-bands" style="grid-template-columns:repeat(${Math.max(1, chronoSessions.length)},minmax(0,1fr))">${missionBands.map(band => {
    if (!groupColors.has(band.group || band.label)) groupColors.set(band.group || band.label, ['#5795ff','#31d2a0','#b985ff','#ff9544','#e8b84b'][groupColors.size % 5]);
    const color = band.label === 'Sans mission' ? 'var(--border-md)' : groupColors.get(band.group || band.label);
    return `<button type="button" data-action="_statsSetScope" data-scope="${_esc(chronoSessions[band.start]?.date || '')}" style="--bc:${color};grid-column:${band.start + 1}/span ${band.count}" title="${_esc([band.label, band.group].filter(Boolean).join(' · '))}"><i></i><span>${_esc(band.label)}</span></button>`;
  }).join('')}</div>` : '';
  const rythmeBody = `<div class="stats-tl"><span class="stats-v2-evo-average" style="bottom:${Math.max(0, Math.min(100, evoAvg / evoMax * 100))}%"><small>moy. ${_kpiNum(evoAvg)}</small></span>${chronoSessions.map((s, i) => `<button type="button" class="stats-tl-col${s.date === dateKey ? ' on' : ''}" data-action="_statsSetScope" data-scope="${s.date === dateKey ? '' : s.date}" style="--mc:${evoM.color}">
        <span class="stats-tl-tip">${_statsSessionLabel(s.date)} · <b>${_kpiNum(evoVals[i])}</b> ${evoM.lbl.toLowerCase()}${s.mission ? `<br><span class="stats-dim">${_esc(s.mission)}</span>` : ''}</span>
        <span class="stats-tl-v">${_kpiNum(evoVals[i])}</span>
        <span class="stats-tl-bar" style="height:${Math.max(3, Math.round(evoVals[i] / evoMax * 100))}%"></span>
        <span class="stats-tl-x">${i % evoStep === 0 ? (_statsSessionTime(s.date) || _statsFmtDate(s.date).slice(0, 5)) : ''}</span></button>`).join('')}</div>
      ${missionBandHtml}
      <div class="stats-tl-legend"><span>Pic : ${_kpiNum(evoMax)} · moyenne : ${_kpiNum(evoAvg)} ${_statsEvolutionMode === 'participant' ? 'par participant' : 'par séance'} · clic sur une barre = récap</span><span>${evoM.lbl}</span></div>`;
  const timelineSec = renderOverview && (_canTimeline || rows.length) ? `<div class="stats-surface stats-chart">
    <div class="stats-chart-hd"><div><b>Évolution par séance</b><small>${chronoSessions.length} séances · cliquer pour ouvrir le récap</small></div><div class="stats-chart-ctrl">${rythmeToggle}${_statsMetricSelect(evoKey, '_statsEvoMetric')}</div></div>
    ${rythmeBody}
  </div>` : '';
  const missionRythme = renderOverview ? missionCompare
    .map(m => ({ label: m.label, key: m.key, n: m.count, avg: m.count ? Math.round(_statsSessMetric(m, evoKey) / m.count) : 0 }))
    .filter(m => m.n).sort((a, b) => b.avg - a.avg) : [];
  const mRythmeMax = Math.max(...missionRythme.map(m => m.avg), 1);
  const missionsSec = missionRythme.length ? `<div class="stats-surface stats-chart">
    <div class="stats-chart-hd"><div><b>Rendement par mission</b><small>Moyenne par séance suivie</small></div></div>
    <div class="stats-mbars">${missionRythme.map(m => `<button type="button" class="stats-mbar" data-action="_statsSetScope" data-scope="mission:${_esc(m.key)}" style="--mc:${evoM.color}">
      <div class="stats-mb-l"><b>${_esc(m.label)}</b><small>${m.n} séance${m.n > 1 ? 's' : ''}</small><span class="stats-mb-track"><i style="width:${Math.round(m.avg / mRythmeMax * 100)}%"></i></span></div>
      <div class="stats-mb-v"><b>${_kpiNum(m.avg)}</b><small>/ séance</small></div></button>`).join('')}</div>
  </div>` : '';
  const rythmeSec = renderOverview && timelineSec ? `<section class="stats-v2-evolution">
    <div class="stats-v2-block-title"><div><span>Tendance</span><h3>Évolution par séance · ${_esc(evoM.lbl)}</h3></div></div>
    ${timelineSec}
  </section>` : '';

  const spotlightHtml = renderOverview ? `<section class="stats-surface" id="temps-forts">
    <div class="stats-surface-head">
      <div><span>R&eacute;sum&eacute; de performance</span><h3>Temps forts</h3></div>
      <div class="stats-sec-tools">${mvpMjBtn}${awardTotal ? `<button class="stats-sec-tool" data-action="_statsAwardsConfig" title="Choisir les distinctions affich&eacute;es">&#9881;</button>` : ''}</div>
    </div>
    <div class="stats-spotlight-grid">
      <div class="stats-mvp-stack">
        ${mvpChosenSec}
        ${_mvpOverrideRow ? '<p class="stats-mvp-auto-note">Classement automatique (indicatif) :</p>' : ''}
        ${mvpSec || '<div class="stats-empty-inline">Pas de MVP marquant pour cette vue — activité trop faible pour départager équitablement.</div>'}
        ${mvpDetailSec || ''}
      </div>
      <div class="stats-spotlight-awards">
        ${awardsHtml ? `<div class="stats-trophies stats-trophies--all">${awardsHtml}</div>` : '<div class="stats-empty-inline">Aucune distinction visible pour cette vue.</div>'}
      </div>
    </div>
  </section>` : '';
  const palmaresHtml = palmaresSec ? `<section class="stats-surface stats-surface--compact">
    <div class="stats-surface-head"><div><span>Classements</span><h3>Palmar&egrave;s</h3></div></div>
    ${palmaresSec}
  </section>` : '';
  const rosterHtml = renderPlayers ? `<section class="stats-surface" id="personnages">
    <div class="stats-surface-head"><div><span>D&eacute;tail des contributions</span><h3>Joueurs</h3></div><small>${rows.length} fiche${rows.length > 1 ? 's' : ''}</small></div>
    ${charsHtml}
  </section>` : '';
  const detailsHtml = renderAudit ? `<section class="stats-sec" id="donnees">
    <div class="stats-surface-head"><div><span>Donn&eacute;es source</span><h3>Audit des compteurs</h3></div><small>${_esc(scopeLabel)}</small></div>
    ${detailedKpisHtml}
  </section>` : '';
  const groupsHtml = missionGroupsSec ? `<div id="groupes">${missionGroupsSec}</div>` : '';

  // ── Tableau de classement triable (refonte, étape 3) ──
  // Colonnes : accès à la donnée + couleur de métrique. La colonne triée reçoit
  // une barre-dans-cellule proportionnelle au max de la colonne.
  const rankDates = Array.isArray(scopeDates) ? scopeDates : allDates;
  const sessionsPlayed = r => rankDates.filter(key => _statsSessionBucket(_statsData?.chars?.[r.id], key)).length;
  const RANK_COLS = [
    ['sessions', 'Séances', '#8294ad', r => sessionsPlayed(r), false],
    ['impact', 'Impact', '#f4c430', r => r.impact, true],
    ['dmg', 'Dégâts', '#ff8b6b', r => r.combat.dmgDealt, true],
    ['ko', 'KO', '#ff7a59', r => r.combat.kosDealt, true],
    ['heal', 'Soin', '#31d2a0', r => r.combat.heal, true],
    ['taken', 'Encaissé', '#8fb7e8', r => r.combat.dmgTaken, true],
    ['avoided', 'Évitées', '#8fb7e8', r => r.combat.attacksAvoided, true],
    ['hitRate', 'Touche', '#22c38e', r => (r.combat.attacks ? Math.round(r.combat.hits / r.combat.attacks * 100) : null), false],
    ['rolls', 'Jets', '#e8b84b', r => r.actionAverages?.rolls || r.sRolls, true],
    ['d20', 'd20 moy.', '#bca0ff', r => r.actionAverages?.naturalAvg, false],
  ];
  const rankGet = Object.fromEntries(RANK_COLS.map(([k, , , get, normalize]) => [k, r => {
    const value = get(r);
    return _statsRankMode === 'session' && normalize ? (sessionsPlayed(r) ? value / sessionsPlayed(r) : 0) : value;
  }]));
  const rankColor = Object.fromEntries(RANK_COLS.map(([k, , col]) => [k, col]));
  const rankSortKey = rankGet[_statsRankSort.key] ? _statsRankSort.key : 'dmg';
  const rankDir = _statsRankSort.dir === 1 ? 1 : -1;
  const rankRows = renderRanking
    ? [...impactRows].sort((a, b) => (((rankGet[rankSortKey](b) || 0) - (rankGet[rankSortKey](a) || 0)) * (rankDir === -1 ? 1 : -1)))
    : [];
  const rankMax = renderRanking ? Math.max(...impactRows.map(r => rankGet[rankSortKey](r) || 0), 1) : 1;
  const rankNum = (v) => Number(v || 0).toLocaleString('fr-FR', { maximumFractionDigits: _statsRankMode === 'session' ? 1 : 0 });
  const rankCell = (r, key) => {
    const v = rankGet[key](r);
    if (key === 'hitRate') return v == null
      ? '<td><span class="stats-tbl-z">—</span></td>'
      : `<td><span class="stats-hr-pill" style="color:${v >= 65 ? 'var(--emerald)' : v >= 45 ? 'var(--text)' : 'var(--crimson)'}">${v}%</span></td>`;
    if (key === 'd20') return v == null ? '<td class="stats-tbl-z">—</td>' : `<td>${Number(v).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</td>`;
    if (key === rankSortKey) return `<td class="on"><span class="stats-cellbar" style="--mc:${rankColor[key]}"><i style="width:${Math.max(2, (v || 0) / rankMax * 100)}%"></i><b>${rankNum(v)}</b></span></td>`;
    return v ? `<td>${rankNum(v)}</td>` : '<td class="stats-tbl-z">—</td>';
  };
  const rankTh = (key, label) => `<th class="stats-th-sort${key === rankSortKey ? ' on' : ''}" data-action="_statsSortRank" data-key="${key}">${label}${key === rankSortKey ? `<span class="stats-th-arw">${rankDir === -1 ? '▼' : '▲'}</span>` : ''}</th>`;
  const rankingSec = renderRanking ? `<section class="stats-v2-section stats-v2-characters" id="classement">
    <header class="stats-v2-page-head"><div><h2>Personnages</h2><span>${rankRows.length}</span></div><nav class="stats-v2-rank-tools"><label><i>⌕</i><input type="search" placeholder="Rechercher un personnage…" aria-label="Rechercher un personnage" data-input="_statsCharacterSearch"></label><span class="stats-segm"><button type="button" class="${_statsRankMode === 'total' ? 'on' : ''}" data-action="_statsRankMode" data-mode="total">Totaux</button><button type="button" class="${_statsRankMode === 'session' ? 'on' : ''}" data-action="_statsRankMode" data-mode="session">Par séance jouée</button></span></nav></header>
    <div class="stats-tbl-wrap"><table class="stats-tbl">
      <thead><tr><th class="stats-th-rk"></th><th class="stats-th-who">Personnage</th>${RANK_COLS.map(([k, l]) => rankTh(k, l)).join('')}</tr></thead>
      <tbody>${rankRows.map((r, i) => { const char = STATE.characters?.find(item => item.id === r.id); const mine = !STATE.isAdmin && canControlCharacter(char, STATE.user?.uid); const player = char?.ownerPseudo || char?.joueur || char?.player || ''; const charGroups = [...new Set(rankDates.filter(key => _statsSessionBucket(_statsData?.chars?.[r.id], key)).map(key => _statsGroupOf(key)).filter(Boolean))]; const meta = [player, charGroups.length ? `${charGroups[0]}${charGroups.length > 1 ? ` +${charGroups.length - 1}` : ''}` : ''].filter(Boolean).join(' · '); return `<tr class="stats-v2-character-row${mine ? ' is-me' : ''}" data-stats-character="${_esc(_norm(`${r.name} ${player}`))}">
        <td class="stats-td-rk${i === 0 ? ' stats-rk1' : ''}">${i + 1}</td>
        <td class="stats-td-who"><button type="button" class="stats-who-in" data-action="_statsDrawerOpen" data-id="${_esc(r.id)}">${_statsAvatar(r.id, r.name, 30)}<span><b>${_esc(r.name)}</b>${meta ? `<small>${_esc(meta)}</small>` : ''}</span>${mine ? '<em>Vous</em>' : ''}</button></td>
        ${RANK_COLS.map(([k]) => rankCell(r, k)).join('')}
      </tr>`; }).join('')}</tbody>
    </table></div>
  </section>` : '';

  // ── Face-à-face : 2 personnages, 9 métriques en barres miroir (étape 8) ──
  const DUEL_ICONS = { attacks: '⚔️', hitRate: '🎯', dmg: '🗡️', heal: '💚', spells: '🔮', rolls: '🎲', taken: '🛡️', ko: '☠️', impact: '⭐' };
  let duelSec = '';
  if (renderRanking && impactRows.length >= 2) {
    let pair = (_statsCompareSelection.players || []).filter(id => impactRows.some(r => r.id === id));
    if (pair.length < 2 || pair[0] === pair[1]) pair = rankRows.slice(0, 2).map(r => r.id);
    const A = impactRows.find(r => r.id === pair[0]) || rankRows[0];
    const B = impactRows.find(r => r.id === pair[1] && r.id !== A.id) || rankRows.find(r => r.id !== A.id) || rankRows[1];
    const duelOpts = (cur, other) => impactRows.map(r => `<option value="${_esc(r.id)}"${r.id === cur ? ' selected' : ''}${r.id === other ? ' disabled' : ''}>${_esc(r.name)}</option>`).join('');
    const duelRows = RANK_COLS.map(([k, l, col]) => {
      const a = rankGet[k](A) || 0, b = rankGet[k](B) || 0, mx = Math.max(a, b, 1), sfx = k === 'hitRate' ? '%' : '';
      return `<div class="stats-duel-row" style="--dc:${col}">
        <span class="stats-duel-v stats-duel-v--l${a > b ? ' win' : ''}"><b>${rankNum(a)}${sfx}</b><span class="stats-duel-tk"><i style="width:${Math.round(a / mx * 100)}%"></i></span></span>
        <span class="stats-duel-m">${DUEL_ICONS[k] || '•'} ${l}</span>
        <span class="stats-duel-v${b > a ? ' win' : ''}"><span class="stats-duel-tk"><i style="width:${Math.round(b / mx * 100)}%"></i></span><b>${rankNum(b)}${sfx}</b></span>
      </div>`;
    }).join('');
    duelSec = `<section class="stats-surface stats-duel-sec">
      <div class="stats-surface-head"><div><span>Face-à-face</span><h3>Comparer deux personnages</h3></div></div>
      <div class="stats-duel">
        <div class="stats-duel-hd">
          <div class="stats-duel-p">${_statsAvatar(A.id, A.name, 36)}<select class="stats-duel-sel" data-change="_statsDuelPick" data-slot="0">${duelOpts(A.id, B.id)}</select></div>
          <span class="stats-duel-vs">VS</span>
          <div class="stats-duel-p stats-duel-p--r"><select class="stats-duel-sel" data-change="_statsDuelPick" data-slot="1">${duelOpts(B.id, A.id)}</select>${_statsAvatar(B.id, B.name, 36)}</div>
        </div>
        ${duelRows}
      </div>
    </section>`;
  }

  const sessionModels = _statsSessionModels(Array.isArray(scopeDates) ? scopeDates : allDates, sel);
  const insights = statsInsights(sessionModels);
  const records = statsRecords(sessionModels);
  const insightsHtml = insights.length ? `<section class="stats-v2-insights"><span>Faits marquants</span>${insights.map(item => `<p class="is-${item.tone}"><i></i>${_esc(item.text)}</p>`).join('')}</section>` : '';
  const summaryCard = (kick, title, body, { className = '', tool = '' } = {}) => `<section class="stats-v2-summary-card ${className}">
    <header><div><span>${kick}</span><h3>${title}</h3></div>${tool}</header>
    <div class="stats-v2-summary-card-body">${body}</div>
  </section>`;
  const recordsCard = summaryCard('Hall of fame', 'Records', records.length ? `<div class="stats-v2-record-list">${records.map(record => `<button type="button" data-action="_statsSetScope" data-scope="${_esc(record.session.key)}" style="--rc:#e8b84b">
    <i>${record.icon}</i><span><small>${_esc(record.label)}</small><span class="stats-v2-record-meta"><b>${record.row ? `${_statsAvatar(record.row.id, record.row.name, 24)}${_esc(record.row.name)}` : _esc(record.session.groupLabel || record.session.missionLabel)}</b><i>·</i><em>${_esc(_statsSessionDateParts(record.session.key).long)}${_statsSessionTime(record.session.key) ? ` · ${_esc(_statsSessionTime(record.session.key).replace(':', ' h '))}` : ''}</em></span></span><strong>${record.value.toLocaleString('fr-FR')}</strong>
  </button>`).join('')}</div>` : '<div class="stats-empty-inline">Les records apparaîtront après les premières séances.</div>', { className: 'stats-v2-records-card' });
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
  const highlightsRow = `<div class="stats-v2-summary-row stats-v2-summary-row--highlights">
    ${summaryCard(dateKey ? 'Temps fort de la séance' : 'Temps fort', 'MVP d’impact',
      `${mvpChosenSec}${_mvpOverrideRow ? '<p class="stats-mvp-auto-note">Classement automatique (indicatif) :</p>' : ''}${mvpSec || '<div class="stats-empty-inline">Pas de MVP pour cette vue : l’activité est trop faible pour départager équitablement.</div>'}`,
      { className: 'stats-v2-mvp-card', tool: mvpMjBtn })}
    ${summaryCard(dateKey ? 'Palmarès de la séance' : 'Palmarès', 'Distinctions', awardsHtml ? `<div class="stats-trophies stats-trophies--all">${awardsHtml}</div>` : '<div class="stats-empty-inline">Aucune distinction visible pour cette vue.</div>', { className: 'stats-v2-awards-card', tool: awardTotal ? '<button class="stats-sec-tool" data-action="_statsAwardsConfig" title="Choisir les distinctions affichées">⚙</button>' : '' })}
  </div>`;
  const campaignBottomRow = `<div class="stats-v2-summary-row stats-v2-summary-row--bottom">${recordsCard}${favoritesCard}</div>`;
  const recapExtra = dateKey && sessionModels[0] ? (() => {
    const balance = statsBalance(sessionModels[0], _statsSessionModels(allDates));
    const spotlight = statsSpotlight(sessionModels[0].rows);
    const equalShare = spotlight.length ? Math.round(100 / spotlight.length) : 0;
    const actionCard = summaryCard('Participation', 'Répartition de l’action', `<div class="stats-v2-action-list">${spotlight.map(item => `<div>${_statsAvatar(item.id, item.name, 22)}<b>${_esc(item.name)}</b><i><u style="width:${Math.round(item.share * 100)}%"></u><em style="left:${equalShare}%"></em></i><strong>${item.actions}<small>${Math.round(item.share * 100)} %</small></strong></div>`).join('')}</div><p>Le trait indique une part égale (${equalShare} %).</p>`, { className: 'stats-v2-action-card' });
    const balanceCard = summaryCard('Lecture du combat', 'Équilibre', `<div class="stats-v2-balance"><span><b>${balance.dealt.toLocaleString('fr-FR')}</b><i>Dégâts infligés</i></span><strong>${balance.ratio == null ? '—' : balance.ratio.toLocaleString('fr-FR', { maximumFractionDigits: 1 })}×</strong><span><b>${balance.taken.toLocaleString('fr-FR')}</b><i>Dégâts encaissés</i></span></div><div class="stats-v2-balance-foot"><span>☠️ ${balance.ko} ennemis KO</span><span>⚰️ ${balance.down} PJ à terre</span></div>`, { className: 'stats-v2-balance-card' });
    return `<div class="stats-v2-summary-row stats-v2-summary-row--recap">${actionCard}${balanceCard}</div>`;
  })() : '';
  const sessionsHtml = renderSessions ? _statsSessionsV2Html(Array.isArray(scopeDates) ? scopeDates : allDates, sel) : '';
  const dataV2Html = renderAudit ? _statsDataV2Html(allDates) : '';
  const drawerHtml = renderRanking ? _statsDrawerV2Html(impactRows, rankDates) : '';
  const summaryGroups = [...new Set(sessionModels.map(session => session.groupLabel).filter(Boolean))];
  const summaryDates = sessionModels.map(session => _statsDateOf(session.key)).filter(Boolean).sort();
  const sessionOrder = [...allDates].sort();
  const sessionIndex = dateKey ? sessionOrder.indexOf(dateKey) : -1;
  const previousSession = sessionIndex > 0 ? sessionOrder[sessionIndex - 1] : '';
  const nextSession = sessionIndex >= 0 && sessionIndex < sessionOrder.length - 1 ? sessionOrder[sessionIndex + 1] : '';
  const sessionMission = dateKey ? _statsData?.sessions?.[dateKey]?.missionId : '';
  const summaryNav = dateKey ? `<div class="stats-v2-summary-nav">
    <button type="button" data-action="_statsSetScope" data-scope="${_esc(previousSession)}"${previousSession ? '' : ' disabled'}>← Séance précédente</button>
    <button type="button" data-action="_statsSetScope" data-scope="${_esc(nextSession)}"${nextSession ? '' : ' disabled'}>Séance suivante →</button>
    ${sessionMission ? `<button type="button" data-action="_statsSetScope" data-scope="mission:${_esc(sessionMission)}">Bilan de la mission</button>` : ''}
    ${STATE.isAdmin ? `<button type="button" data-action="_statsEditMission" data-scope="${_esc(dateKey)}">${sessionMission ? '✎ Modifier le lien' : '⌁ Relier à une mission'}</button>` : ''}
  </div>` : '';
  const summaryIntro = renderOverview ? `<section class="stats-v2-summary-intro">
    <div class="stats-v2-summary-copy">
      <span>${dateKey ? `Récap de séance · ${_esc(_statsSessionLabel(dateKey))}` : isMission ? 'Bilan de mission' : isAct ? 'Bilan d’acte' : 'Bilan de campagne'}</span>
      <h2>${_esc(dateKey ? (_statsMissionOf(dateKey) || 'Séance non reliée') : scopeLabel.replace(/^./, letter => letter.toUpperCase()))}</h2>
      <div class="stats-v2-summary-meta">${dateKey ? `${summaryGroups.map((group, index) => `<em style="--gc:${['#5795ff','#ff9544','#b985ff'][index % 3]}">${_esc(group)}</em>`).join('')}<i></i><span class="stats-v2-participants">${rows.slice(0, 7).map(row => _statsAvatar(row.id, row.name, 22)).join('')}</span><b>${rows.length} participant${rows.length > 1 ? 's' : ''}</b>` : `<b>${scopeDateCount} séance${scopeDateCount > 1 ? 's' : ''}</b><i></i><b>${rows.length} personnage${rows.length > 1 ? 's' : ''}</b>${summaryGroups.map((group, index) => `<em style="--gc:${['#5795ff','#ff9544','#b985ff'][index % 3]}">${_esc(group)}</em>`).join('')}${summaryDates.length ? `<i></i><small>${_esc(_statsFmtDate(summaryDates[0]))} → ${_esc(_statsFmtDate(summaryDates.at(-1)))}</small>` : ''}`}</div>
      ${summaryNav}
    </div>
    ${insightsHtml || '<section class="stats-v2-insights"><span>Faits marquants</span><p><i></i>Les faits marquants apparaîtront après les premières séances.</p></section>'}
  </section>
  <section class="stats-v2-kpi-strip">${KPI_DEFS.map(definition => _statsKpi(...definition)).join('')}</section>` : '';
  const activeTabHtml = {
    summary: `${summaryIntro}${dateKey ? '' : rythmeSec}${highlightsRow}${dateKey ? recapExtra : campaignBottomRow}`,
    sessions: sessionsHtml,
    characters: `${rankingSec}${drawerHtml}`,
    dice: averagesHtml,
    data: dataV2Html,
  }[_statsTab] || `${summaryIntro}${dateKey ? '' : rythmeSec}${highlightsRow}${dateKey ? recapExtra : campaignBottomRow}`;

  root.innerHTML = `
    ${controls}
    <div class="stats-wrap">
    ${sessionBanner}
    ${groupsBar}
    <div class="stats-views">
      <div class="stats-view on" data-view="${_esc(_statsTab)}">${activeTabHtml}</div>
    </div>
    </div>`;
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

  const nextRoot = document.createElement('div');
  nextRoot.className = root.className;
  _statsRender(scope, { root: nextRoot, bind: false });
  if (!root.isConnected || renderedTab !== _statsTab) return;

  const currentTopbar = root.querySelector(':scope > .stats-topbar');
  const nextTopbar = nextRoot.querySelector(':scope > .stats-topbar');
  if (currentTopbar && nextTopbar && currentTopbar.innerHTML !== nextTopbar.innerHTML) {
    currentTopbar.replaceWith(nextTopbar);
  }

  const currentWrap = root.querySelector(':scope > .stats-wrap');
  const nextWrap = nextRoot.querySelector(':scope > .stats-wrap');
  if (!currentWrap || !nextWrap) {
    root.innerHTML = nextRoot.innerHTML;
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
    }
  }

  _statsBindRenderedInteractions(root);
  const tabs = root.querySelector('.stats-tabs');
  if (tabs) tabs.scrollLeft = tabsScroll;
  if (focusData) {
    const focusTarget = [...root.querySelectorAll(focusTag.toLowerCase())].find(el =>
      Object.entries(focusData).every(([key, value]) => el.dataset[key] === value)
    );
    focusTarget?.focus({ preventScroll: true });
  }
  if (Math.abs(window.scrollY - pageScroll) > 1) window.scrollTo({ top: pageScroll, behavior: 'auto' });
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
  const cached = peekStats();
  _statsData = cached || (await loadStats()) || {};
  _statsVttLogs = [];
  _statsVttLogsLoaded = false;
  _statsVttDetailCache = new Map();
  _statsRowsCache = new Map();
  // Le résumé historique est corrigé sur place par la mutation (shared/stats.js) :
  // on le relit simplement (1 lecture) au lieu de relire tout le journal VTT,
  // qui coûtait des milliers de lectures à chaque suppression ou correction.
  const rollup = await getDocDataSilent('statsRollups', 'main').catch(() => null);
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
    if (!stillExists) { _statsScope = null; _statsGroupSel = null; _statsGroupMissionId = ''; }
  }
  // Rendu direct du contenu dans #stats-root (comme le 1er rendu de la page) :
  // met à jour la vue de façon fiable, SANS reconstruire la page ni refetch.
  // On préserve le défilement pour ne pas « sauter » en haut.
  const y = window.scrollY;
  _statsRender(_statsScope);
  if (Math.abs(window.scrollY - y) > 1) window.scrollTo({ top: y, behavior: 'auto' });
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
  _statsData = peekStats() || (await loadStats()) || {};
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
  const linkedGroups = new Set(Object.values(_statsData?.sessions || {}).map(s => s?.groupId || s?.group).filter(Boolean)).size;
  const adventureName = _esc(STATE.adventure?.nom || 'Aventure courante');
  const missRow = (m) => `<div class="stats-mng-row"><span class="stats-mng-lbl">🎯 ${_esc(m.name)}</span><button class="stats-mng-del" data-action="_statsDelMission" data-scope="${m.id}" data-name="${_esc(m.name)}">🗑 Supprimer</button></div>`;
  const dateRow = (d) => {
    const mi = _statsMissionOf(d), gr = _statsGroupOf(d), linked = _statsSessionIsLinked(d);
    const label = linked
      ? `🎯 ${_esc(mi || 'Mission liée')}${gr ? ` · 👥 ${_esc(gr)}` : ''}`
      : (mi ? `<span class="stats-mng-incomplete">⚠ Ancien lien incomplet · ${_esc(mi)}</span>` : '<span class="stats-sb-none">Aucune mission associée</span>');
    return `<div class="stats-mng-row${linked ? ' is-linked' : ' is-pending'}">
      <span class="stats-mng-lbl">📅 ${_statsSessionLabel(d)} — ${label}</span>
      <span class="stats-mng-acts">
        <button class="stats-mng-link" data-action="_statsEditMission" data-scope="${d}">🔗 ${linked ? 'Modifier' : 'Relier'}</button>
        <button class="stats-mng-del" data-action="_statsDelDate" data-scope="${d}" title="Supprimer uniquement les statistiques de cette séance" aria-label="Supprimer les statistiques de la séance du ${_statsSessionLabel(d)}">🗑 Supprimer</button>
      </span>
    </div>`;
  };
  const healthHtml = pendingDates.length
    ? `<div class="stats-mng-health is-pending"><span class="stats-mng-health-icon">🔗</span><span><strong>${pendingDates.length} séance${pendingDates.length > 1 ? 's' : ''} à relier</strong><small>Ces statistiques existent, mais ne sont rattachées à aucune mission de la Trame.</small></span></div>`
    : dates.length
      ? `<div class="stats-mng-health is-ok"><span class="stats-mng-health-icon">✓</span><span><strong>Associations à jour</strong><small>Toutes les séances contenant des statistiques sont reliées à une mission.</small></span></div>`
      : `<div class="stats-mng-health is-empty"><span class="stats-mng-health-icon">0</span><span><strong>Aucune séance datée</strong><small>Les séances à relier apparaîtront ici dès que des statistiques auront été enregistrées.</small></span></div>`;
  const hideableChars = Object.entries(_statsData?.chars || {})
    .map(([id, c]) => ({ id, name: c?.name || (STATE.characters?.find(x => x.id === id)?.nom) || '?', dead: _statsIsDeadChar(id), hidden: _statsHiddenChars.has(id) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
  const deadVisible = hideableChars.filter(c => c.dead && !c.hidden).length;
  const hideRow = (c) => `<div class="stats-mng-row${c.hidden ? ' is-hidden-char' : ''}">
    <span class="stats-mng-lbl">${c.dead ? '💀' : '👤'} ${_esc(c.name)}${c.hidden ? ' — <em>masqué</em>' : ''}</span>
    <button class="stats-mng-hide" data-action="_statsToggleHideChar" data-id="${_esc(c.id)}">${c.hidden ? '👁 Afficher' : '🚫 Masquer'}</button>
  </div>`;
  const hideSection = hideableChars.length ? `<div class="stats-mng-sec">
    <div class="stats-mng-hd"><span>Masquer des personnages des stats</span><b>${_statsHiddenChars.size}</b></div>
    <p class="stats-mng-hide-note">Un personnage masqué disparaît de toutes les vues (liste, MVP, classements) sans que ses données soient supprimées. Réversible quand tu veux.</p>
    ${(deadVisible || _statsHiddenChars.size) ? `<div class="stats-mng-hide-tools">
      ${deadVisible ? `<button class="stats-mng-link" data-action="_statsHideAllDead">💀 Masquer les ${deadVisible} mort${deadVisible > 1 ? 's' : ''}</button>` : ''}
      ${_statsHiddenChars.size ? `<button class="stats-mng-link" data-action="_statsShowAllChars">👁 Tout réafficher</button>` : ''}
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
        <p>Efface les statistiques de <b>${trackedChars} personnage${trackedChars > 1 ? 's' : ''}</b>, <b>${dates.length} séance${dates.length > 1 ? 's' : ''}</b>${missions.length ? ` et <b>${missions.length} mission${missions.length > 1 ? 's' : ''}</b>` : ''}${linkedGroups ? `, pour <b>${linkedGroups} groupe${linkedGroups > 1 ? 's' : ''}</b>` : ''}. Les personnages, missions, groupes, inventaires et scènes VTT sont conservés.</p>
        <button class="stats-mng-reset" data-action="_statsResetAsk">🗑 Effacer toutes les statistiques de l'aventure…</button>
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
    _statsTab = _statsTabAllowed(resolvedTab) ? resolvedTab : 'summary';
    if (routeTab !== _statsTab) setRouteSub('statistiques', _statsTab, { replace: true });
    const content = document.getElementById('main-content');
    content.innerHTML = `<div id="stats-root" class="stats-root">${loadingHtml('Chargement des statistiques…')}</div>`;
    const revision = ++_statsLoadRevision;
    const adventureId = STATE.adventure?.id || '';
    if (_statsAdventureId !== adventureId) {
      _statsAdventureId = adventureId;
      _statsVttLogs = [];
      _statsVttLogsLoaded = false;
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

    const data = await loadStats();
    if (revision !== _statsLoadRevision || !document.getElementById('stats-root')) return;
    _statsData = data || {};
    _statsMvpOverrides = _statsNormalizeMvpOverrides(await mvpOverridePromise);
    _statsHiddenChars = _statsNormalizeHiddenIds(await hiddenCharsPromise);
    _statsQuests = Array.isArray(cachedQuests) ? cachedQuests : [];
    _statsStory = Array.isArray(cachedStory) ? cachedStory : [];
    _statsVttDetailCache = new Map();
    _statsRowsCache = new Map();
    _statsLoadAwardPrefs();
    const requestedScope = takeRequestedStatsScope();
    const availableDates = new Set(_statsAllSessionKeys());
    _statsScope = requestedScope && availableDates.has(requestedScope) ? requestedScope : null;
    _statsPlayerSel = null;
    _statsGroupSel = null;
    _statsGroupMissionId = '';
    // Premier rendu dès que l'unique document de stats est disponible. Le
    // journal historique et les illustrations affinent ensuite cette vue.
    _statsRender(_statsScope);

    const vttDetailsPromise = rollupPromise.then(async rollup => {
      if (rollup?.version === STATS_ROLLUP_VERSION && rollup?.scopes) {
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
          if (!fresh.length) return { rollups: rollup.scopes, logs: [], loaded: false };
          try {
            const scopes = await _statsPersistLegacyRollups(fresh, {
              baseScopes: rollup.scopes,
              sourceThroughMs: cutoff,
              sourceBoundaryIds: [...boundaryIds],
              sourceLogCount: rollup.sourceLogCount,
              applyCorrections: false,
            });
            return { rollups: scopes, logs: [], loaded: false };
          } catch (error) {
            console.warn('[stats] nouveaux journaux non compactés', error);
            return { rollups: rollup.scopes, logs: [], loaded: false };
          }
        }
        if (!_statsNeedsVttBackfill(_statsData)) {
          return { rollups: rollup.scopes, logs: [], loaded: false };
        }
      }
      if (!_statsNeedsVttBackfill(_statsData)) return { rollups: null, logs: [], loaded: false };
      // La toute première migration peut représenter des dizaines de milliers
      // de lectures. Elle est réservée au MJ ; les joueurs continuent d'utiliser
      // les statistiques incrémentales sans déclencher ce coût historique.
      if (!STATE.isAdmin) return { rollups: null, logs: [], loaded: false };

      // Migration historique potentiellement très lourde (plusieurs dizaines de
      // milliers de logs). Un verrou Firestore garantit qu'un seul navigateur la
      // lance : les autres utilisent le résumé dès qu'il existe au lieu de payer
      // exactement la même lecture intégrale en parallèle.
      let lease;
      try {
        lease = await _statsClaimRollupLease();
      } catch {
        return { rollups: null, logs: [], loaded: false };
      }
      if (lease.status === 'ready') {
        return { rollups: lease.data.scopes, logs: [], loaded: false };
      }
      if (lease.status === 'busy') {
        return { rollups: lease.data?.scopes || null, logs: [], loaded: false };
      }

      const logs = await loadCollection('vttLog').catch(() => null);
      if (!Array.isArray(logs)) {
        await clearDocumentLease('statsRollups', 'main', {
          owner: lease.owner,
          prefix: 'historyBuild',
        });
        return { rollups: null, logs: [], loaded: false };
      }

      // Une seule lecture historique : elle produit un résumé compact par séance,
      // réutilisé ensuite par tous les écrans et tous les appareils.
      try {
        const scopes = await _statsPersistLegacyRollups(logs);
        return { rollups: scopes, logs: [], loaded: false };
      } catch (error) {
        console.warn('[stats] rollup historique non enregistré, repli sur le journal courant', error);
        await clearDocumentLease('statsRollups', 'main', {
          owner: lease.owner,
          prefix: 'historyBuild',
        });
        return { rollups: null, logs, loaded: true };
      }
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
      if (revision !== _statsLoadRevision || !document.getElementById('stats-root')) return;
      if (Array.isArray(chars) && chars.length) STATE.characters = chars;
      _statsQuests = Array.isArray(quests) ? quests : [];
      _statsStory = Array.isArray(story) ? story : [];
      _statsVttLogs = Array.isArray(vttLogResult?.logs) ? vttLogResult.logs : [];
      _statsVttLogsLoaded = vttLogResult?.loaded === true;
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

registerActions({
  // Statistiques : modale de gestion des données (MJ) — supprimer ciblé ou tout.
  _statsManage: () => _statsOpenManageModal(),
  // Supprime les stats d'une séance (date) — ajuste les totaux campagne.
  _statsDelDate: async (btn) => {
    if (!STATE.isAdmin) return;
    const d = btn.dataset.scope; if (!d) return;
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
    const ok = await confirmModal(`Supprimer toutes les stats liées à <b>${_esc(name)}</b> (toutes ses séances) ?<br>Les totaux de campagne seront ajustés.`, {
      title: '🗑 Supprimer une mission', confirmLabel: 'Supprimer', cancelLabel: 'Annuler', danger: true,
    }).catch(() => false);
    if (!ok) return;
    _statsManageMarkBusy('_statsDelMission', mid, true);
    const done = await deleteMissionStats(mid);
    showNotif(done ? 'Stats de la mission supprimées.' : 'Échec de la suppression.', done ? 'success' : 'error');
    if (!done) { _statsManageMarkBusy('_statsDelMission', mid, false); return; }
    _statsScope = null; _statsGroupSel = null; _statsGroupMissionId = '';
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
      <span class="stats-reset-scope">Périmètre : ${trackedChars} personnage${trackedChars > 1 ? 's' : ''} · ${dates.length} séance${dates.length > 1 ? 's' : ''} · ${missions.length} mission${missions.length > 1 ? 's' : ''}</span>
      <span class="stats-reset-kept">Les personnages, missions, groupes, inventaires et scènes VTT ne seront pas supprimés.</span>
      Tape <strong>EFFACER</strong> pour confirmer.`, {
      title: '🗑 Effacer toutes les statistiques', placeholder: 'EFFACER', confirmLabel: 'Effacer définitivement', required: true, danger: true,
    }).catch(() => null);
    if (val === null) return;
    if ((val || '').trim().toUpperCase() !== 'EFFACER') { showNotif('Tape exactement « EFFACER » — aucune donnée n’a été supprimée.', 'info'); return; }
    const done = await resetStats();
    showNotif(done ? `Toutes les statistiques de ${STATE.adventure?.nom || 'l’aventure'} ont été effacées.` : 'Échec de la suppression des statistiques.', done ? 'success' : 'error');
    closeModalDirect();
    if (done) { _statsScope = null; _statsPlayerSel = null; _statsGroupSel = null; _statsGroupMissionId = ''; await _statsReloadAfterMutation(); }
  },
  _statsDelChar: async (btn) => {
    if (!STATE.isAdmin) return;
    const id = btn.dataset.id; if (!id) return;
    const date = btn.dataset.date || '';
    const name = btn.dataset.name || btn.closest('.stats-char')?.querySelector('.stats-char-name')?.textContent || _statsCharacterName(id, _statsData?.chars?.[id]?.name || 'ce personnage');
    const singleSession = !!date;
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
      const mergedRow = _statsRowsFor([d]).find(row => row.id === id);
      const cm = mergedRow?.combat || _statsNormCombat(e.combat);
      const cmAverage = combatAverages(cm);
      const hitRate = cm.attacks ? Math.round(cm.hits / cm.attacks * 100) : 0;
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
      const context = [_statsMissionOf(d), _statsGroupOf(d)].filter(Boolean).join(' · ') || 'Séance non reliée';
      return `<details class="stats-date">
        <summary class="stats-date-summary">
          <span class="stats-date-id"><b>📅 ${_statsSessionLabel(d)}</b><small>${_esc(context)}</small></span>
          <span class="stats-date-kpis">
            ${metric('🗡️', cm.dmgDealt, 'Dégâts', '#c9b6ff')}
            ${metric('💚', cm.heal, 'Soin', '#4fd3a6')}
            ${metric('🔮', cm.spellsCast, 'Sorts', '#bca0ff')}
            ${metric('🎲', skillTotal, 'Jets', '#7fb0ff')}
          </span>
          <span class="stats-date-rate"><b>${cm.attacks ? `${hitRate}%` : '—'}</b><small>réussite</small></span>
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
      subtitle: `${dates.length} séance${dates.length > 1 ? 's' : ''} enregistrée${dates.length > 1 ? 's' : ''}`,
      accent: '#7fb0ff',
    });
  },
  _statsCorrectDateCombat: (btn) => {
    if (!STATE.isAdmin) return;
    const id = btn.dataset.id, date = btn.dataset.date;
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
  _statsMvpDetailPick: (btn) => {
    _statsMvpDetailId = btn.dataset.id || '';
    _statsRender(_statsScope);
  },
  // MVP désigné à la main par le MJ (filet pour les séances que l'algo juge mal).
  _statsMvpOverridePick: () => _statsOpenMvpOverrideModal(),
  _statsMvpSetOverride: (btn) => _statsSetMvpOverride(btn.dataset.id),
  _statsMvpClearOverride: () => _statsClearMvpOverride(),
  _statsToggleHideChar: (btn) => _statsToggleHideChar(btn.dataset.id),
  _statsHideAllDead: () => _statsHideDead(),
  _statsShowAllChars: () => _statsShowAllChars(),
  // Frise de séances : clic sur une chip → change la vue (sans relecture réseau).
  _statsSetScope: (btn) => { _statsRender(btn.dataset.scope || null); },
  // Journal des séances : ouvre directement le récapitulatif de la séance.
  _statsOpenSessionSummary: (btn) => {
    const scope = btn.dataset.scope;
    if (!scope) return;
    _statsTab = 'summary';
    setRouteSub('statistiques', 'summary');
    _statsRender(scope);
    document.getElementById('stats-root')?.scrollIntoView({ block: 'start' });
  },
  // Barre de périmètre (3 selects) : Acte → Mission → Séance ; chaque niveau
  // réinitialise les niveaux inférieurs (retombe sur le parent quand on vide).
  _statsSetScopeSel: (el) => {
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
    _statsTab = tab;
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
  _statsCharacterSearch: (el) => {
    const query = _norm(el.value || '');
    document.querySelectorAll('.stats-v2-character-row').forEach(row => {
      row.hidden = !!query && !String(row.dataset.statsCharacter || '').includes(query);
    });
  },
  _statsDrawerOpen: (btn) => {
    _statsDrawerId = btn.dataset.id || '';
    _statsDrawerTab = 'profile';
    _statsRender(_statsScope);
  },
  _statsDrawerClose: () => {
    _statsDrawerId = '';
    _statsRender(_statsScope);
  },
  _statsDrawerStep: (btn) => {
    const ids = [...document.querySelectorAll('#stats-root [data-action="_statsDrawerOpen"]')].map(button => button.dataset.id).filter(Boolean);
    const current = ids.indexOf(_statsDrawerId);
    if (current < 0 || ids.length < 2) return;
    const step = Number(btn.dataset.step) < 0 ? -1 : 1;
    _statsDrawerId = ids[(current + step + ids.length) % ids.length];
    _statsRender(_statsScope);
  },
  _statsDrawerTab: (btn) => {
    const tab = btn.dataset.tab;
    if (!['profile', 'sessions', 'dice', 'compare'].includes(tab)) return;
    _statsDrawerTab = tab;
    _statsRender(_statsScope);
  },
  _statsDrawerCompare: (el) => {
    _statsCompareSelection.players = [_statsDrawerId, el.value || ''];
    _statsRender(_statsScope);
  },
  _statsDiceKind: (btn) => {
    _statsDiceKind = ['skills', 'attacks'].includes(btn.dataset.kind) ? btn.dataset.kind : 'all';
    _statsRender(_statsScope);
  },
  _statsKpiDrill: (btn) => {
    const key = btn.dataset.key || 'impact';
    _statsRankSort = { key, dir: -1 };
    _statsTab = 'characters';
    setRouteSub('statistiques', 'characters');
    _statsRender(_statsScope);
  },
  _statsMvpExplain: () => openModal('MVP d’impact', `
    <div class="stats-v2-mvp-help">
      <p>Le MVP mesure l’impact utile, pas seulement le volume d’actions.</p>
      <ol>
        <li><b>Quatre axes</b><span>Offense, soutien, protection et compétences.</span></li>
        <li><b>Un repère commun</b><span>100 % correspond à la performance de référence du périmètre.</span></li>
        <li><b>Des rendements décroissants</b><span>Dépasser le repère reste valorisé sans écraser les autres contributions.</span></li>
        <li><b>Des axes pondérés</b><span>L’axe dominant compte davantage que les axes secondaires.</span></li>
        <li><b>Une confiance minimale</b><span>Aucun MVP n’est décerné si les données sont trop faibles.</span></li>
      </ol>
    </div>`, { subtitle: 'Comprendre le score', accent: '#e8b84b' }),
  _statsLinkInline: async (btn) => {
    if (!STATE.isAdmin) return;
    const sessionKey = btn.dataset.session;
    const missionId = btn.closest('.stats-v2-linker')?.querySelector('[data-stats-link-mission]')?.value || '';
    const mission = _statsMissionList().find(item => item.id === missionId);
    const groupId = btn.dataset.group || '';
    const group = (_statsQuests || []).find(item => item.id === groupId);
    btn.disabled = true;
    const done = await setSessionMission(sessionKey, {
      missionId, mission: mission?.name || '', groupId, group: group ? _statsGroupName(group) : '',
    });
    btn.disabled = false;
    if (!done) { showNotif('Impossible de relier cette séance.', 'error'); return; }
    _statsData = peekStats() || _statsData;
    _statsRowsCache = new Map();
    showNotif('Séance reliée.', 'success');
    _statsRender(_statsScope);
  },
  _statsShare: () => {
    if (!_statsLastSummary) return;
    openModal('Partager les statistiques', `<div class="stats-v2-share"><span class="stats-v2-share-kicker">Aperçu Discord</span><pre>${_esc(_statsLastSummary)}</pre><div><button type="button" data-action="_statsExport">Copier le texte</button><button type="button" class="is-primary" data-action="_statsExportImage">Télécharger le visuel</button></div></div>`, { subtitle: 'Un seul récapitulatif, deux formats', accent: '#4f8cff' });
  },
  // Rythme : bascule barres d'évolution ↔ camembert de répartition.
  _statsRythmeView: (btn) => { _statsRythmeView = btn.dataset.view === 'pie' ? 'pie' : 'timeline'; _statsRender(_statsScope); },
  // Tri du tableau de classement : re-clic sur la même colonne inverse le sens.
  _statsSortRank: (btn) => {
    const key = btn.dataset.key;
    if (!key) return;
    _statsRankSort = { key, dir: _statsRankSort.key === key ? -_statsRankSort.dir : -1 };
    _statsRender(_statsScope);
  },
  _statsSortRolls: (btn) => {
    const table = btn.dataset.table;
    const key = btn.dataset.key;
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
  _statsPlayersPop: (btn) => {
    _statsPopOpen = !_statsPopOpen;
    _statsMissionPopOpen = false;
    const root = btn.closest('.stats-root') || document.getElementById('stats-root');
    root?.querySelectorAll('.stats-pop.open').forEach(p => p.classList.remove('open'));
    if (_statsPopOpen) btn.closest('.stats-pop')?.classList.add('open');
  },
  _statsPlayerShortcut: (btn) => {
    const ids = String(btn.dataset.ids || '').split(',').filter(Boolean);
    _statsPlayerSel = btn.dataset.kind === 'all' || !ids.length ? null : new Set(ids);
    _statsRender(_statsScope);
  },
  // Popover « Mission » (avec images) : ouverture/fermeture.
  _statsMissionPop: (btn) => {
    _statsMissionPopOpen = !_statsMissionPopOpen;
    _statsPopOpen = false;
    const root = btn.closest('.stats-root') || document.getElementById('stats-root');
    root?.querySelectorAll('.stats-pop.open').forEach(p => p.classList.remove('open'));
    if (_statsMissionPopOpen) btn.closest('.stats-pop')?.classList.add('open');
  },
  // Sélection d'une mission depuis le popover imagé (vide = toutes les missions).
  _statsScopeMission: (btn) => {
    _statsMissionPopOpen = false;
    _statsRender(btn.dataset.id ? `mission:${btn.dataset.id}` : null);
  },
  _statsResetFilters: () => {
    _statsScope = null;
    _statsPlayerSel = null;
    _statsGroupSel = null;
    _statsGroupMissionId = '';
    _statsRender(null);
  },
  // Filtre « joueurs ciblés » : bascule un joueur (ou « Tous ») puis recalcule tout.
  _statsTogglePlayer: (btn) => {
    const id = btn.dataset.id;
    if (id === '__all') { _statsPlayerSel = null; }
    else {
      if (!_statsPlayerSel) _statsPlayerSel = new Set();
      _statsPlayerSel.has(id) ? _statsPlayerSel.delete(id) : _statsPlayerSel.add(id);
      if (!_statsPlayerSel.size) _statsPlayerSel = null;
    }
    _statsRender(_statsScope);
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
    const missionScope = _statsGroupMissionId ? `mission:${_statsGroupMissionId}` : _statsScope;
    _statsRender(missionScope);
  },
  // Métriques des graphiques (comparatif / évolution).
  _statsCmpMetric: (el) => { _statsCmpMetric = el.value; _statsRender(_statsScope); },
  _statsEvoMetric: (el) => { _statsEvoMetric = el.value; _statsRender(_statsScope); },
  _statsEvolutionMode: (btn) => {
    _statsEvolutionMode = btn.dataset.mode === 'participant' ? 'participant' : 'total';
    _statsRender(_statsScope);
  },
  // Type du graphique comparatif : barres ↔ camembert.
  _statsCmpType: (btn) => { _statsCmpType = btn.dataset.type === 'pie' ? 'pie' : 'bars'; _statsRender(_statsScope); },
  _statsAnalysisMode: (btn) => {
    _statsAnalysisMode = btn.dataset.mode === 'compare' ? 'compare' : 'overview';
    _statsRender(_statsScope);
  },
  _statsCompareKind: (btn) => {
    _statsCompareKind = btn.dataset.kind === 'groups' ? 'groups' : 'players';
    _statsRender(_statsScope);
  },
  // Face-à-face (refonte) : choix d'un des deux personnages comparés.
  _statsDuelPick: (el) => {
    const slot = Number(el.dataset.slot);
    if (slot !== 0 && slot !== 1) return;
    const pair = [...(_statsCompareSelection.players || [])];
    pair[slot] = el.value || '';
    _statsCompareSelection.players = pair;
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
      await setSessionMission(dk, {});
      (_statsData.sessions ??= {})[dk] = { mission: '', missionId: '', groupId: '', group: '' };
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
    await setSessionMission(dk, { mission, missionId: mid });
    (_statsData.sessions ??= {})[dk] = { mission: mission.trim(), missionId: mid, groupId: '', group: '' };
    _statsRender(_statsScope);
  },
  // Choix du groupe (étape 2).
  _statsPickGroup: async (btn) => {
    if (!STATE.isAdmin) return;
    const dk = btn.dataset.scope; if (!dk) return;
    const mid = btn.dataset.missionId || '', mission = btn.dataset.mission || '';
    const gid = btn.dataset.groupId || '', group = btn.dataset.group || '';
    closeModalDirect();
    await setSessionMission(dk, { mission, missionId: mid, groupId: gid, group });
    (_statsData.sessions ??= {})[dk] = { mission: mission.trim(), missionId: mid, groupId: gid, group: group.trim() };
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
        <button class="stats-mng-link stats-award-reset" data-action="_statsShowAllAwards">Tout réafficher</button>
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
  // Export : copie le récap texte du scope courant (collable dans Discord…).
  _statsExport: async () => {
    if (!_statsLastSummary) return;
    try {
      await copyText(_statsLastSummary);
      showNotif('Récap copié dans le presse-papier.', 'success');
    } catch {
      // Fallback si clipboard indisponible (contexte non sécurisé) → affiche dans une modale.
      openModal('📋 Récap des statistiques', `<textarea class="stats-export-ta" readonly>${_esc(_statsLastSummary)}</textarea>`);
    }
  },
  _statsExportImage: () => {
    const s = _statsVisualSummary;
    if (!s) { showNotif('Aucun récap visuel à exporter.', 'info'); return; }
    if (_statsVisualSummaryEnricher) {
      Object.assign(s, _statsVisualSummaryEnricher());
      _statsVisualSummaryEnricher = null;
    }
    const W = 1200, H = 760, dpr = Math.max(1, Math.min(2, window.devicePixelRatio || 1));
    const canvas = document.createElement('canvas');
    canvas.width = W * dpr; canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    const round = (x, y, w, h, r = 18) => {
      ctx.beginPath();
      ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
    };
    const text = (t, x, y, size = 24, color = '#e6edf7', weight = '700') => {
      ctx.fillStyle = color; ctx.font = `${weight} ${size}px Inter, Arial, sans-serif`; ctx.fillText(String(t), x, y);
    };
    const wrap = (t, x, y, max, lh = 28) => {
      ctx.font = '700 22px Inter, Arial, sans-serif';
      const words = String(t).split(/\s+/); let line = '';
      for (const word of words) {
        const next = line ? `${line} ${word}` : word;
        if (ctx.measureText(next).width > max && line) { text(line, x, y, 22, '#d8e3f6', '700'); y += lh; line = word; }
        else line = next;
      }
      if (line) text(line, x, y, 22, '#d8e3f6', '700');
      return y + lh;
    };
    ctx.fillStyle = '#07101d'; ctx.fillRect(0, 0, W, H);
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, 'rgba(79,140,255,.22)'); grad.addColorStop(.55, 'rgba(188,160,255,.12)'); grad.addColorStop(1, 'rgba(34,195,142,.16)');
    ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
    text('GRIMORIUM', 56, 64, 24, '#9cc3ff', '800');
    wrap(`Statistiques — ${s.scopeLabel}`, 56, 112, 760, 34);
    round(930, 46, 180, 180, 90); ctx.fillStyle = 'rgba(34,195,142,.18)'; ctx.fill();
    text(`${s.hitRate}%`, 974, 135, 44, '#22c38e', '900'); text('réussite', 978, 166, 19, '#9fb0c7', '700');
    let x = 56, y = 210;
    s.metrics.forEach(([label, value, color], i) => {
      const cx = x + (i % 5) * 214;
      round(cx, y, 190, 105, 16); ctx.fillStyle = 'rgba(9,18,32,.78)'; ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.08)'; ctx.stroke();
      text(value, cx + 20, y + 44, 34, color, '900');
      text(label, cx + 20, y + 76, 18, '#9fb0c7', '700');
    });
    y = 360;
    if (s.mvp) {
      round(56, y, 500, 78, 18); ctx.fillStyle = 'rgba(244,196,48,.12)'; ctx.fill(); ctx.strokeStyle = 'rgba(244,196,48,.35)'; ctx.stroke();
      text('MVP d’impact', 78, y + 30, 18, '#f4c430', '900');
      text(`${s.mvp.name} · ${s.mvp.score} pts`, 78, y + 58, 24, '#e6edf7', '900');
      y += 112;
    }
    text('Distinctions', 56, y, 26, '#f4c430', '900'); y += 44;
    (s.awards.length ? s.awards : ['Aucune distinction affichée']).slice(0, 6).forEach(a => { y = wrap(a, 72, y, 500, 30); });
    if (s.groups.length) {
      let gy = 360;
      text('Groupes', 650, gy, 26, '#c9b6ff', '900'); gy += 34;
      s.groups.forEach(g => {
        round(650, gy, 410, 72, 14); ctx.fillStyle = 'rgba(9,18,32,.7)'; ctx.fill();
        text(g.label, 670, gy + 28, 21, '#e6edf7', '800');
        text(`${g.sessions} séances · ${g.dmgAvg}/séance · ${g.heal} soin · ${g.rolls} jets`, 670, gy + 54, 17, '#9fb0c7', '700');
        gy += 86;
      });
    }
    text(new Date().toLocaleDateString('fr-FR'), 56, H - 42, 18, '#708097', '700');
    canvas.toBlob(blob => {
      if (!blob) { showNotif('Export image impossible.', 'error'); return; }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `grimorium-stats-${Date.now()}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1500);
      showNotif('Récap visuel téléchargé.', 'success');
    }, 'image/png');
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
    _statsTab = statsSub;
    _statsRender(_statsScope);
    document.getElementById('stats-root')?.scrollIntoView({ block: 'start' });
  }
});
