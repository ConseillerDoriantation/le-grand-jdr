// ══════════════════════════════════════════════════════════════════════════════
// TRAME — parcours illustré, index et fiche de mission.
// ══════════════════════════════════════════════════════════════════════════════
import { loadCollection, addToCol, updateInCol, saveDoc, deleteFromCol, getDocData, getCachedCollection, useFullCollection } from '../data/firestore.js';
import { confirmDelete, tryDoc } from '../shared/crud.js';
import { navigate, _ensureFeatureCss } from '../core/navigation.js';
import { openModal, pushModal, popModal, closeModal, closeModalDirect, confirmModal } from '../shared/modal.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { STATE } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { _esc, foldText, plural } from '../shared/html.js';
import { icon } from './story-icons.js';
import { storyView, storyChapters, storyBoard, storyLinks } from './story-board.js';
import { boardHtml, bindBoard, storyStatus, storyVisibility } from './story-board-ui.js';
import { filterStory, storyDay, storyReading, visibleMission } from './story-reading.js';
import { isFeatureEnabled } from '../shared/features.js';
import { pad2 as _pad2 } from '../shared/format.js';
import PAGES, { requestStatsScope } from './pages.js';
import { sortCharactersForDisplay, getMyCharacters } from '../shared/char-stats.js';
import { setHistoireCtx } from '../shared/histoire-ctx.js';
import { characterAvatarHtml } from '../shared/portraits.js';
import { storyParticipantsFromGroups, toggleQuestParticipant, dedupeQuestParticipants, questParticipantFromChar } from '../shared/participants.js';
import { makeSortable } from '../shared/sortable-helper.js';
import { removeQuestAgendaSessions } from '../shared/agenda-sessions.js';
import { openMissionSheet } from './story-mission-sheet.js';
import { watchPageCollection } from '../shared/realtime.js';
import { getRouteSub, setRouteSub } from '../shared/route.js';

// ── Palettes ──────────────────────────────────────────────────────────────────
// Palette d'axes distincte des couleurs de statut (En cours / Terminée / Échouée)
// pour ne pas confondre la teinte d'une ligne d'axe et celle d'un nœud. Handoff §4.2.
const AXE_COLORS = [
  '#9d6fff','#f4c430','#ff9544','#38bdf8','#ff6b9d','#a3e635',
];
const AXE_COLOR_NAMES = ['Violet', 'Or', 'Orange', 'Bleu', 'Rose', 'Vert'];

const STATUT_CFG = {
  'Terminée': { color:'var(--green)' },
  'En cours': { color:'var(--blue)' },
  'Échouée': { color:'var(--crimson-tx)' },
  'En attente': { color:'var(--text-muted)' },
};

// Issue d'un groupe, dérivée de sa réussite (%). Permet d'afficher clairement
// quand des groupes divergent (l'un réussit, l'autre échoue) là où le statut
// global de la mission ne le montre pas.
function groupOutcome(g){
  const raw = g?.reussite;
  if (raw == null || raw === '' || isNaN(parseInt(raw)))
    return { key:'attente',   label:'En attente', icon:'◷', color:'#8a93a3' };
  const v = parseInt(raw);
  if (v >= 70) return { key:'reussie',   label:'Réussie',   icon:'✓', color:'#22c38e' };
  if (v >= 30) return { key:'partielle', label:'Partielle', icon:'◑', color:'#e8b84b' };
  return        { key:'echec',     label:'Échouée',   icon:'✗', color:'#ff6b6b' };
}


const STORE = {
  axeMap:         {},   // couleurs réellement utilisées dans l'acte affiché
  axeColors:      {},   // couleurs personnalisées persistées par nom d'axe
  modalGroupes:   [],   // groupes du modal ouvert (mission courante)
  modalStoryId:   '',   // id de la mission en édition ('' = nouvelle)
  editingGroupId: null, // id du groupe en cours de modification (null = création)
  storyActe:      '',   // acte filtré dans la sidebar
  storyActes:     [],   // actes du dernier rendu (résolution de la sous-route)
  mapItemsCache:  [],   // cache items de la carte (PNJ, lieux…)
  acteItems: [],
  chapters: new Map(),
};

let _stCropper   = null;

// ── Préférences persistées (handoff STORY.md §11) ─────────────────────────────
const STORY_PREFS_KEY = 'story-prefs-v2';
const STORY_PREFS_DEFAULT = { view: 'carte', search: '', statut: '', playerScope: 'all', cardSize: 190, listSort: { k: 'ch', d: 1 }, listGroup: 'none' };
function getStoryPrefs() {
  let p;
  try { p = { ...STORY_PREFS_DEFAULT, ...(JSON.parse(localStorage.getItem(STORY_PREFS_KEY)) || {}) }; }
  catch { p = { ...STORY_PREFS_DEFAULT }; }
  p.view = storyView(p.view);
  if (!['none','ch','axe','statut'].includes(p.listGroup)) p.listGroup = 'none';
  if (!_LS_COLS.some(([k]) => k === p.listSort?.k) || ![1,-1].includes(p.listSort.d)) p.listSort = { k:'ch',d:1 };
  p.cardSize = Math.min(290, Math.max(120, Number(p.cardSize) || 190));
  return p;
}
function setStoryPrefs(patch) {
  try { localStorage.setItem(STORY_PREFS_KEY, JSON.stringify({ ...getStoryPrefs(), ...patch, chapterLayout: true })); }
  catch { /* stockage indisponible */ }
}

const STORY_VIEWS = ['apercu', 'carte', 'saga', 'list'];
function _storyActRouteKey(name = '') {
  let hash = 2166136261;
  const value = String(name);
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}
function _storyRouteState(sub = getRouteSub('story'), actes = STORE.storyActes) {
  const [first = '', second = ''] = String(sub || '').split('/');
  if (STORY_VIEWS.includes(first)) return { view: first, acte: '' }; // ancien lien
  if (!first.startsWith('act:') || !STORY_VIEWS.includes(second)) return { view: '', acte: '' };
  const key = first.slice(4);
  return { view: second, acte: (actes || []).find(acte => _storyActRouteKey(acte) === key) || '' };
}
function _storyRouteSub(view = getStoryPrefs().view, acte = STORE.storyActe) {
  const safeView = storyView(view);
  return acte ? `act:${_storyActRouteKey(acte)}/${safeView}` : safeView;
}

document.addEventListener('app:route-sub-changed', event => {
  if (event.detail?.page !== 'story') return;
  const route = _storyRouteState(event.detail.sub);
  if (!route.view) return;
  event.preventDefault();
  if (route.acte) STORE.storyActe = route.acte;
  setStoryPrefs({ view: route.view });
  PAGES.story?.();
});

// Abonnement live de la Trame : re-render quand une mission change (statut,
// ordre, récit, participants…) sans attendre une actualisation manuelle.
// Garde par signature : l'émission initiale (asynchrone) de subscribeCollection
// renvoie les données déjà affichées → signature identique → aucun re-render,
// donc pas de boucle. Collection session-live : zéro lecture facturée en plus.
let _storySig = null, _storyRender = 0;
function _storySignature(items = []) {
  return (items || []).map(m =>
    `${m.id}:${m.statut || ''}:${m.ordre ?? ''}:${m.acte || ''}:${m.axe || ''}:${m.date || ''}:${m.lieu || ''}:${m.type || ''}` +
    `:${m.titre || ''}:${m.visibleJoueurs === false ? 0 : 1}:${(m.imageUrl || '').length}:${String(m.imageUrl || '').slice(-100)}:${m.description || ''}:${JSON.stringify(m.liens || [])}` +
    `:${(Array.isArray(m.participants) ? m.participants.length : 0)}` +
    `:${(Array.isArray(m.groupes) ? m.groupes.map(g => `${g?.nom || ''}=${g?.reussite ?? ''}`).join('~') : '')}`
  ).join('|');
}

function _storyGroupSignature(groups) {
  return groups.filter(q => q.missionId).map(q =>
    `${q.id}:${q.missionId}:${q.titre}:${q.reussite}:${(Array.isArray(q.participants) ? q.participants : []).map(p => [p?.charId, p?.uid, p?.nom].join('/')).join(',')}`
  ).join('|');
}

function _storyMissionIdsForPlayer(items = [], groups = []) {
  const uid = STATE.user?.uid || '';
  const chars = getMyCharacters(getCachedCollection('characters') || STATE.characters || [], uid);
  const charIds = new Set(chars.map(char => char.id).filter(Boolean));
  const missionIds = new Set();

  (groups || []).forEach(group => {
    const belongsToPlayer = dedupeQuestParticipants(group?.participants || []).some(participant =>
      (uid && participant?.uid === uid) || (participant?.charId && charIds.has(participant.charId))
    );
    if (belongsToPlayer && group?.missionId) missionIds.add(group.missionId);
  });

  (items || []).forEach(item => {
    const belongsToPlayer = (Array.isArray(item?.participants) ? item.participants : []).some(participant => {
      const charId = typeof participant === 'string' ? participant : participant?.id || participant?.charId;
      return (uid && participant?.uid === uid) || (charId && charIds.has(charId));
    });
    const belongsToLegacyGroup = (Array.isArray(item?.groupes) ? item.groupes : []).some(group => {
      const memberIds = Array.isArray(group?.membres) ? group.membres : [];
      const participants = Array.isArray(group?.participants) ? group.participants : [];
      return memberIds.some(charId => charIds.has(charId)) || participants.some(participant =>
        (uid && participant?.uid === uid) || (participant?.charId && charIds.has(participant.charId))
      );
    });
    if ((belongsToPlayer || belongsToLegacyGroup) && item?.id) missionIds.add(item.id);
  });

  return missionIds;
}

// Pas de pourcentage fictif : on ne moyenne que les groupes évalués.
function itemProgress(item) {
  const values = (item.groupes || []).map(g => g?.reussite)
    .filter(x => x != null && x !== '' && Number.isFinite(+x)).map(Number);
  return values.length ? Math.round(values.reduce((sum,n) => sum + n, 0) / values.length) : null;
}

// Cache des items pour les handlers (tooltips, etc.)

// Normalisation pour recherche : minuscules + sans accents
// "Étoile" → "etoile", "Mystères" → "mysteres", "œuf" → "œuf" (non transformé mais OK)
function _normalize(s) {
  return foldText(s || '');
}

function _storyOpenMissionStats(missionId) {
  requestStatsScope(missionId ? `mission:${missionId}` : null);
  navigate('statistiques');
}

function _normalizeAxeColor(value) {
  const color = String(value || '').trim();
  return /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : '';
}
function _previewAxeColor(row, color) {
  const safeColor = _normalizeAxeColor(color);
  if (!row || !safeColor) return;
  row.style.setProperty('--axe-color', safeColor);
  const customInput = row.querySelector('[data-axe-color]');
  if (customInput && customInput.value.toLowerCase() !== safeColor) customInput.value = safeColor;
  let presetSelected = false;
  row.querySelectorAll('[data-axe-preset]').forEach(button => {
    const selected = _normalizeAxeColor(button.dataset.color) === safeColor;
    button.classList.toggle('is-active', selected);
    button.setAttribute('aria-pressed', String(selected));
    presetSelected ||= selected;
  });
  row.querySelector('.axe-order-custom-wrap')?.classList.toggle('is-active', !presetSelected);
}
function axeColor(axe){
  if(!axe) return '#555';
  if(!Object.prototype.hasOwnProperty.call(STORE.axeMap, axe)){
    STORE.axeMap[axe] = _normalizeAxeColor(STORE.axeColors?.[axe])
      || AXE_COLORS[Object.keys(STORE.axeMap).length % AXE_COLORS.length];
  }
  return STORE.axeMap[axe];
}
// Rang d'un axe pour l'ordre d'affichage (défini par le MJ via story_meta/axes).
// Axes non listés → juste avant « Hors axe » (qui est toujours en dernier).
function _axeRank(axe){
  if (!axe || axe === '__none__') return Number.MAX_SAFE_INTEGER;
  const i = (STORE.axeOrder || []).indexOf(axe);
  return i >= 0 ? i : Number.MAX_SAFE_INTEGER - 1;
}

// ── Gestion des actes (Firestore) ─────────────────────────────────────────────
async function loadActes() {
  const doc = await getDocData('story_meta','actes');
  return Array.isArray(doc?.list) ? doc.list : [];
}
const saveActes = (list) => tryDoc('story_meta', 'actes', { list });

// ── Groupes de mission (modèle unique) ────────────────────────────────────────
// Un groupe = une quête liée à la mission (`quests.missionId`). La modale
// d'édition et la fiche mission affichent EXACTEMENT les mêmes cartes
// (`_storyGroupCardHtml`) : statut, réussite, récompense, membres, notes.
// L'ancien modèle `story.groupes` (nom + membres seulement) n'est plus édité ;
// il reste lisible pour la migration one-click (`_stMigrateGroups`).
function _missionQuestGroups(missionId) {
  if (!missionId) return [];
  return (getCachedCollection('quests') || [])
    .filter(q => q.missionId === missionId)
    .sort((a, b) => (a.titre || '').localeCompare(b.titre || '', 'fr'));
}

// Corps du panneau « Groupes » — identique à la section Groupes de la fiche.
function _renderGroupsPanel(missionId) {
  if (!missionId) {
    return `<div class="st-groups-empty">
      <span class="st-groups-empty-icon">👥</span>
      <strong>Enregistre d'abord la mission</strong>
      <span>Les groupes se rattachent à une mission existante. Enregistre, puis rouvre « Modifier » pour les gérer.</span>
    </div>`;
  }
  const groups = _missionQuestGroups(missionId);
  if (!groups.length) {
    return `<div class="st-groups-empty">
      <span class="st-groups-empty-icon">👥</span>
      <strong>Aucun groupe pour cette mission</strong>
      <span>Crée un groupe pour rattacher les personnages et suivre leur réussite séparément.</span>
    </div>`;
  }
  return `<div class="mv-groups">${groups.map(g => _storyGroupCardHtml(g, missionId)).join('')}</div>`;
}

// Après une écriture sur un groupe : rafraîchir le panneau de la modale
// d'édition s'il est ouvert, sinon rouvrir la fiche mission (comportement
// d'origine quand l'action vient de la fiche).
function _stRefreshGroups(missionId) {
  const list = document.getElementById('st-groups-list');
  if (!list) { openStoryDetail(missionId); return; }
  const groups = _missionQuestGroups(missionId);
  list.innerHTML = _renderGroupsPanel(missionId);
  const summary = document.getElementById('st-groups-summary');
  if (summary) summary.innerHTML = _renderMissionGroupSummary(groups);
  const count = document.getElementById('mn-tab-count-groupes');
  if (count) count.textContent = groups.length || '';
}

// ── Groupes de mission = quêtes liées (missionId) ─────────────────────────────
// Les joueurs rejoignent (champ participants, autorisé par les règles Firestore) ;
// le MJ crée / assigne des joueurs / édite en inline / supprime.
const _grpQuest = (id) => (getCachedCollection('quests') || []).find(q => q.id === id) || null;

// Carte d'un groupe (MJ = édition inline · joueur = lecture + rejoindre).
function _storyGroupCardHtml(g, missionId) {
  const isAdmin = STATE.isAdmin;
  const uid     = STATE.user?.uid;
  const parts   = dedupeQuestParticipants(g.participants || []);
  const o       = groupOutcome(g);
  const gr      = parseInt(g.reussite) || 0;
  const statut  = g.statut || 'active';
  const allChars = getCachedCollection('characters') || [];
  const av = (p) => characterAvatarHtml(p, { size: 28, className: 'mv-avatar', border: 'none', background: 'rgba(79,140,255,.18)', color: 'var(--gold)' });
  const notes = (g.notesReussite || '').split('\n').map(l => l.trim()).filter(Boolean);
  const notesHtml = notes.length
    ? `<ul class="mv-group-notes">${notes.map(n => `<li>${_esc(n)}</li>`).join('')}</ul>`
    : '';

  const membersHtml = parts.length
    ? parts.map(p => `<div class="mv-group-member">
        ${av(p)}
        <span class="mv-group-member-name">${_esc(p.nom || '')}</span>
        ${isAdmin ? `<button type="button" class="mv-group-memx" data-action="_stGroupRemoveMember" data-id="${g.id}" data-mission="${missionId}" data-char="${_esc(p.charId || '')}" data-uid="${_esc(p.uid || '')}" title="Retirer">×</button>` : ''}
      </div>`).join('')
    : `<div class="mv-empty-small">Aucun membre.</div>`;

  if (isAdmin) {
    const presentIds = new Set(parts.map(p => p.charId).filter(Boolean));
    const availableCount = allChars.filter(c => !presentIds.has(c.id)).length;
    const dc = (field, extra = '') => `data-change="_stGroupFieldSave" data-id="${g.id}" data-mission="${missionId}" data-field="${field}" ${extra}`;
    return `<article class="mv-group mv-group--edit" data-gid="${g.id}" style="--gr-color:${o.color}">
      <header class="mv-group-head">
        <input class="mv-group-name-inp" value="${_esc(g.titre || '')}" placeholder="Nom du groupe" ${dc('titre')}>
        <span class="mv-group-outcome" style="--oc:${o.color}">${o.icon} ${o.label}</span>
        <button type="button" class="mv-group-iconbtn mv-group-iconbtn--del" data-action="_stGroupDelete" data-id="${g.id}" data-mission="${missionId}" title="Supprimer le groupe">🗑️</button>
      </header>
      <div class="mv-group-editrow">
        <label>Statut<select class="mv-group-sel" ${dc('statut')}>
          ${[['active', 'En cours'], ['terminee', 'Terminée'], ['echouee', 'Échouée']].map(([v, l]) => `<option value="${v}"${statut === v ? ' selected' : ''}>${l}</option>`).join('')}
        </select></label>
        <label>Réussite %<input class="mv-group-num" type="number" min="0" max="100" step="1" value="${g.reussite != null && g.reussite !== '' ? gr : ''}" placeholder="—" ${dc('reussite')}></label>
        <label>Récompense<input class="mv-group-inp" value="${_esc(g.recompense || '')}" placeholder="ex: 300 XP + 50 or" ${dc('recompense')}></label>
      </div>
      <div class="mv-group-bar"><div class="mv-group-bar-fill" style="width:${gr}%"></div></div>
      <div class="mv-group-members">${membersHtml}</div>
      <button type="button" class="mv-group-addbtn" data-action="_stGroupOpenMemberPicker" data-id="${g.id}" data-mission="${missionId}" ${availableCount ? '' : 'disabled'}>
        <span>＋ Ajouter un personnage</span>
        <small>${availableCount ? `${plural(availableCount, 'disponible')}` : 'Groupe complet'}</small>
      </button>
      <textarea class="mv-group-notesinp" rows="${Math.max(2, Math.min(6, notes.length || 2))}" placeholder="Notes de réussite (une par ligne)..." ${dc('notesReussite')}>${_esc(g.notesReussite || '')}</textarea>
      ${notesHtml ? `<div class="mv-group-notes-preview">${notesHtml}</div>` : ''}
    </article>`;
  }

  // Carte joueur — lecture seule + rejoindre
  const joined  = !!uid && parts.some(p => p?.uid === uid);
  const myChars = getMyCharacters(allChars, uid);
  const canJoin = myChars.length > 0 && statut === 'active';
  const requis  = parseInt(g.participantsRequis) || 0;
  return `<article class="mv-group" data-gid="${g.id}" style="--gr-color:${o.color}">
    <header class="mv-group-head">
      <h4 class="mv-group-name">${_esc(g.titre || 'Groupe')}</h4>
      <span class="mv-group-outcome" style="--oc:${o.color}">${o.icon} ${o.label}</span>
      ${gr > 0 ? `<div class="mv-group-pct">${gr}<small>%</small></div>` : ''}
    </header>
    ${parts.length ? `<div class="mv-group-members">${membersHtml}</div>` : `<div class="mv-empty-small">Aucun membre${requis ? ` · ${requis} requis` : ''}.</div>`}
    ${gr > 0 ? `<div class="mv-group-bar"><div class="mv-group-bar-fill" style="width:${gr}%"></div></div>` : ''}
    ${notesHtml}
    ${g.recompense ? `<div class="mv-group-reward"><span class="mv-group-reward-icon">🏆</span><span>${_esc(g.recompense)}</span></div>` : ''}
    ${canJoin ? `<button type="button" class="btn btn-sm ${joined ? 'btn-outline' : 'btn-gold'} mv-group-join" data-action="_stGroupJoin" data-id="${g.id}" data-mission="${missionId}">${joined ? '✓ Quitter' : '＋ Rejoindre'}</button>` : ''}
  </article>`;
}

// Remplace une carte groupe in-place (sans re-render complet) — membres.
function _stReplaceGroupCard(questId, missionId) {
  const q = _grpQuest(questId);
  const el = document.querySelector(`.mv-group[data-gid="${questId}"]`);
  if (!q || !el) return;
  const tmp = document.createElement('div');
  tmp.innerHTML = _storyGroupCardHtml(q, missionId).trim();
  if (tmp.firstElementChild) el.replaceWith(tmp.firstElementChild);
}

// Patch léger de l'issue (badge + barre) sans toucher aux champs en édition.
function _stPatchGroupOutcome(questId) {
  const q = _grpQuest(questId);
  const card = document.querySelector(`.mv-group[data-gid="${questId}"]`);
  if (!q || !card) return;
  const o = groupOutcome(q);
  const gr = parseInt(q.reussite) || 0;
  card.style.setProperty('--gr-color', o.color);
  const badge = card.querySelector('.mv-group-outcome');
  if (badge) { badge.style.setProperty('--oc', o.color); badge.textContent = `${o.icon} ${o.label}`; }
  const fill = card.querySelector('.mv-group-bar-fill');
  if (fill) fill.style.width = `${gr}%`;
}

async function _stGroupNew(missionId) {
  if (!STATE.isAdmin || !missionId) return;
  try {
    await addToCol('quests', {
      missionId, titre: 'Nouveau groupe', statut: 'active',
      participants: [], participantsRequis: 0, difficulte: 'moyen',
    });
    showNotif('Groupe créé. Les joueurs peuvent le rejoindre.', 'success');
    _stRefreshGroups(missionId);
  } catch (e) { notifySaveError(e); }
}

async function _stGroupDelete(questId, missionId) {
  if (!STATE.isAdmin) return;
  const q = _grpQuest(questId);
  if (!await confirmModal(`Supprimer le groupe « ${q?.titre || 'Groupe'} » ?`)) return;
  try {
    await deleteFromCol('quests', questId);
    let removedSessions=0;
    let cleanupFailed=false;
    try {
      const agendaDoc=await getDocData('agenda_session','next').catch(()=>null);
      const cleaned=removeQuestAgendaSessions(agendaDoc,questId);
      removedSessions=cleaned.removed;
      if (removedSessions) {
        await saveDoc('agenda_session','next',{ sessions:cleaned.sessions });
      }
    } catch (cleanupError) {
      cleanupFailed=true;
      console.warn('[story] nettoyage séances du groupe',questId,cleanupError);
      showNotif('Groupe supprimé, mais une date planifiée devra être retirée depuis le tableau de bord.', 'error');
    }
    if (!cleanupFailed) showNotif(removedSessions
      ? `Groupe supprimé · ${removedSessions} séance${removedSessions>1?'s':''} planifiée${removedSessions>1?'s':''} retirée${removedSessions>1?'s':''}.`
      : 'Groupe supprimé.', 'info');
    _stRefreshGroups(missionId);
  } catch (e) { notifySaveError(e); }
}

async function _stGroupJoin(questId, missionId) {
  const q = _grpQuest(questId); if (!q) return;
  const uid = STATE.user?.uid;
  const cur = toggleQuestParticipant(q.participants, { uid });
  if (cur.leaving) {
    await _stGroupSaveParts(questId, cur.participants, missionId, true);
    return;
  }
  const myChars = getMyCharacters(getCachedCollection('characters') || [], uid);
  if (!myChars.length) { showNotif('Aucun personnage à inscrire.', 'error'); return; }
  if (myChars.length > 1) { _stGroupPickCharModal(questId, missionId, myChars); return; }
  const { participants } = toggleQuestParticipant(q.participants, { uid, char: myChars[0] });
  await _stGroupSaveParts(questId, participants, missionId, false);
}

function _stGroupPickCharModal(questId, missionId, charList) {
  const rows = charList.map(c => {
    const av = characterAvatarHtml(c, { size: 38, border: 'none', background: 'rgba(79,140,255,.18)', color: 'var(--gold)' });
    const sub = [c.classe, c.race].filter(Boolean).join(' · ');
    return `<button type="button" class="btn btn-outline" style="display:flex;align-items:center;gap:.75rem;padding:.6rem .9rem;text-align:left;width:100%"
        data-action="_stGroupPickChar" data-id="${_esc(questId)}" data-mission="${_esc(missionId)}" data-char="${_esc(c.id)}">
        ${av}
        <div style="min-width:0">
          <div style="font-weight:700;font-size:.88rem;color:var(--text)">${_esc(c.nom || '?')}</div>
          ${sub ? `<div style="font-size:.72rem;color:var(--text-dim)">${_esc(sub)}</div>` : ''}
        </div>
      </button>`;
  }).join('');
  openModal('Quel personnage rejoint ce groupe ?', `
    <div style="display:flex;flex-direction:column;gap:.45rem">${rows}</div>
    <div style="margin-top:.75rem;text-align:right">
      <button type="button" class="btn btn-outline btn-sm" data-action="_stOpenAfterClose" data-id="${_esc(missionId)}">Annuler</button>
    </div>`);
}

async function _stGroupPickChar(questId, missionId, charId) {
  const q = _grpQuest(questId); if (!q) return;
  const char = (getCachedCollection('characters') || []).find(c => c.id === charId);
  if (!char) return;
  const { participants } = toggleQuestParticipant(q.participants, { uid: STATE.user?.uid, char });
  await _stGroupSaveParts(questId, participants, missionId, false);
}

async function _stGroupSaveParts(questId, parts, missionId, leaving) {
  try {
    await saveDoc('quests', questId, { participants: parts });
    showNotif(leaving ? 'Tu as quitté ce groupe.' : 'Tu as rejoint ce groupe !', leaving ? 'info' : 'success');
    _stRefreshGroups(missionId);
  } catch (e) {
    if (e?.code === 'permission-denied') showNotif('Action non autorisée.', 'error');
    else notifySaveError(e);
  }
}

// Édition inline d'un champ de groupe (MJ) — sauvegarde silencieuse, sans modal.
async function _stGroupFieldSave(el) {
  if (!STATE.isAdmin) return;
  const id = el.dataset.id, field = el.dataset.field;
  if (!id || !field) return;
  let value = el.value;
  if (field === 'reussite') {
    value = String(value).trim() === '' ? null : Math.max(0, Math.min(100, parseInt(value) || 0));
  } else if (field === 'titre' || field === 'recompense') {
    value = String(value).trim();
  }
  try {
    await saveDoc('quests', id, { [field]: value });
    const q = _grpQuest(id);
    if (q) q[field] = value;
    if (field === 'reussite' || field === 'statut') _stPatchGroupOutcome(id);
    if (field === 'notesReussite') _stReplaceGroupCard(id, el.dataset.mission);
  } catch (e) { notifySaveError(e); }
}

function _stGroupOpenMemberPicker(btn) {
  if (!STATE.isAdmin) return;
  const id = btn.dataset.id;
  const missionId = btn.dataset.mission;
  const q = _grpQuest(id);
  if (!q) return;
  const presentIds = new Set(dedupeQuestParticipants(q.participants || []).map(p => p.charId).filter(Boolean));
  const chars = sortCharactersForDisplay(getCachedCollection('characters') || [])
    .filter(c => !presentIds.has(c.id));
  const rows = chars.map(c => {
    const sub = [c.ownerPseudo || c.ownerEmail, c.classe, c.race].filter(Boolean).join(' · ');
    const search = [c.nom, c.ownerPseudo, c.ownerEmail, c.classe, c.race].filter(Boolean).join(' ').toLowerCase();
    return `<button type="button" class="mv-picker-member" data-action="_stGroupAddMember" data-layer="picker"
        data-id="${_esc(id)}" data-mission="${_esc(missionId)}" data-char="${_esc(c.id)}" data-search="${_esc(search)}">
        ${characterAvatarHtml(c, { size: 42, className: 'mv-avatar', border: 'none', background: 'rgba(34,195,142,.16)', color: '#22c38e' })}
        <span class="mv-picker-member-main">
          <b>${_esc(c.nom || '?')}</b>
          ${sub ? `<small>${_esc(sub)}</small>` : ''}
        </span>
        <span class="mv-picker-member-add">Ajouter</span>
      </button>`;
  }).join('');
  pushModal('Ajouter au groupe', `
    <div class="mv-picker">
      <div class="mv-picker-head">
        <div>
          <strong>${_esc(q.titre || 'Groupe')}</strong>
          <span>${plural(chars.length, 'personnage')} disponible${chars.length > 1 ? 's' : ''}</span>
        </div>
        <input class="mv-picker-search" type="search" placeholder="Rechercher un personnage ou un joueur..."
          dir="ltr" autocomplete="off" spellcheck="false" data-modal-initial-focus>
      </div>
      <div class="mv-picker-list">
        ${rows || `<div class="mv-picker-empty">Tous les personnages sont déjà dans ce groupe.</div>`}
      </div>
      <div class="mv-picker-empty mv-picker-empty--filtered" hidden>Aucun personnage ne correspond à cette recherche.</div>
      <div class="mv-picker-actions">
        <button type="button" class="btn btn-outline btn-sm" data-action="closeModalDirect">Retour</button>
      </div>
    </div>`, () => {}, {
      icon: '👥',
      subtitle: 'Choisir un participant sans encombrer la carte du groupe',
      accent: '#22c38e',
    });
  // Filtrage strictement local : ne pas passer par la délégation globale, qui
  // peut être réarmée quand la modale empilée restaure son parent. Le même
  // nœud reste monté et la sélection est conservée, donc la saisie ne repart
  // jamais au début du champ entre deux caractères.
  const searchInput = document.querySelector('#modal-body .mv-picker-search');
  searchInput?.addEventListener('input', event => _stGroupMemberFilter(event.currentTarget));
}

function _stGroupMemberFilter(input) {
  const root = input.closest('.mv-picker');
  if (!root) return;
  const selectionStart = input.selectionStart;
  const selectionEnd = input.selectionEnd;
  const needle = String(input.value || '').trim().toLowerCase();
  let visible = 0;
  root.querySelectorAll('.mv-picker-member').forEach(btn => {
    const ok = !needle || String(btn.dataset.search || '').includes(needle);
    btn.hidden = !ok;
    if (ok) visible += 1;
  });
  const empty = root.querySelector('.mv-picker-empty--filtered');
  if (empty) empty.hidden = visible > 0;
  if (document.activeElement === input && selectionStart != null && selectionEnd != null) {
    try { input.setSelectionRange(selectionStart, selectionEnd); } catch { /* search non compatible */ }
  }
}

// MJ : assigner un personnage d'office au groupe (clic sur un portrait).
async function _stGroupAddMember(el) {
  if (!STATE.isAdmin) return;
  const id = el.dataset.id, missionId = el.dataset.mission, charId = el.dataset.char || el.value;
  if (!charId) return;
  const q = _grpQuest(id); if (!q) return;
  const char = (getCachedCollection('characters') || []).find(c => c.id === charId);
  if (!char) return;
  const parts = dedupeQuestParticipants([...(q.participants || []), questParticipantFromChar(char, char.uid || '')]);
  try {
    await saveDoc('quests', id, { participants: parts });
    q.participants = parts;
    if (el.dataset.layer === 'picker') popModal();
    _stReplaceGroupCard(id, missionId);
    showNotif(`${char.nom || 'Personnage'} ajouté au groupe.`, 'success');
  } catch (e) { notifySaveError(e); }
}

// MJ : retirer un membre du groupe.
async function _stGroupRemoveMember(btn) {
  if (!STATE.isAdmin) return;
  const id = btn.dataset.id, missionId = btn.dataset.mission;
  const charId = btn.dataset.char, uid = btn.dataset.uid;
  const q = _grpQuest(id); if (!q) return;
  const parts = (q.participants || []).filter(p => charId ? p.charId !== charId : p.uid !== uid);
  try {
    await saveDoc('quests', id, { participants: parts });
    q.participants = parts;
    _stReplaceGroupCard(id, missionId);
  } catch (e) { notifySaveError(e); }
}

// MJ : migration one-click des anciens groupes (story.groupes) → quêtes-groupes.
// Idempotente : marque chaque mission migrée (groupesMigrated) + saute les doublons.
async function _stMigrateGroups() {
  if (!STATE.isAdmin) return;
  if (!await confirmModal('Convertir tous tes anciens groupes (et leurs joueurs) en groupes rejoignables ? Les joueurs déjà associés resteront membres.', { title: '⟳ Migrer les anciens groupes', okLabel: 'Migrer', cancelLabel: 'Annuler' })) return;
  try {
    const stories = getCachedCollection('story') || await loadCollection('story');
    const chars   = getCachedCollection('characters') || await loadCollection('characters') || [];
    const byId    = new Map(chars.map(c => [c.id, c]));
    const existing = getCachedCollection('quests') || await loadCollection('quests') || [];
    let created = 0, missions = 0;
    for (const m of stories) {
      const groupes = Array.isArray(m.groupes) ? m.groupes : [];
      if (!groupes.length || m.groupesMigrated) continue;
      for (const g of groupes) {
        const titre = g.nom || 'Groupe';
        if (existing.some(q => q.missionId === m.id && (q.titre || '') === titre)) continue; // doublon
        const participants = (g.membres || [])
          .map(cid => { const c = byId.get(cid); return c ? questParticipantFromChar(c, c.uid || '') : null; })
          .filter(Boolean);
        const reussite = (g.reussite != null && g.reussite !== '')
          ? Math.max(0, Math.min(100, parseInt(g.reussite) || 0)) : null;
        const statut = reussite == null ? 'active' : (reussite >= 50 ? 'terminee' : 'echouee');
        await addToCol('quests', {
          missionId: m.id, titre, statut, participants, reussite,
          recompense: g.recompense || '', notesReussite: g.notesReussite || '',
          participantsRequis: 0, difficulte: 'moyen',
        });
        created++;
      }
      await updateInCol('story', m.id, { groupesMigrated: true });
      missions++;
    }
    showNotif(created
      ? `✓ ${created} groupe(s) migré(s) sur ${missions} mission(s).`
      : 'Rien à migrer (déjà fait).', 'success');
    renderStory();
  } catch (e) { notifySaveError(e); }
}

function _renderMissionGroupSummary(groups) {
  const chars = getCachedCollection('characters') || [];
  const selected = new Set();
  groups.forEach(g => dedupeQuestParticipants(g.participants || [])
    .forEach(p => { const k = p.charId || p.uid || p.nom; if (k) selected.add(k); }));
  const reussites = groups
    .map(g => parseInt(g.reussite))
    .filter(Number.isFinite);
  const avg = reussites.length ? Math.round(reussites.reduce((a, b) => a + b, 0) / reussites.length) : 0;
  const rewards = groups.filter(g => (g.recompense || '').trim()).length;
  const unassigned = Math.max(0, chars.length - selected.size);
  return `<div class="st-groups-summary">
    <div class="st-groups-summary-card">
      <span class="st-groups-summary-k">Groupes</span>
      <strong>${groups.length}</strong>
    </div>
    <div class="st-groups-summary-card">
      <span class="st-groups-summary-k">Personnages</span>
      <strong>${selected.size}</strong>
      ${unassigned ? `<em>${unassigned} non assigné${unassigned > 1 ? 's' : ''}</em>` : ''}
    </div>
    <div class="st-groups-summary-card">
      <span class="st-groups-summary-k">Réussite moy.</span>
      <strong>${avg}<small>%</small></strong>
    </div>
    <div class="st-groups-summary-card">
      <span class="st-groups-summary-k">Récompenses</span>
      <strong>${rewards}</strong>
    </div>
  </div>`;
}

// Carte illustrée + index. Un seul volet pour le récit et les liens.
let _selectedStoryId = '', _storyBoard = null, _storySpace = '', _readerClosed = false, _storyAxis = '';
let _openReader = false;

// Signets de la session seulement : pas de lecture ou écriture à chaque
// défilement. Les actes, les filtres et les deux vues ont chacun leur place.
let _viewKey = '';
const _positions = new Map();
function _rememberStoryPosition() {
  const list = document.querySelector('.trame-root .ls-t');
  const pos = _storyBoard?.position() || (list && { left:list.scrollLeft, top:list.scrollTop });
  if (_viewKey && pos) {
    _positions.delete(_viewKey);
    _positions.set(_viewKey,pos);
    if (_positions.size > 24) _positions.delete(_positions.keys().next().value);
  }
  _storyBoard?.stop();
  _storyBoard = null;
  _viewKey = '';
}
document.addEventListener('app:page-changed', _rememberStoryPosition);

function _followStory(id) {
  const item = STORE.reading.find(m => m.id === id);
  if (!item) return;
  _selectedStoryId = id;
  _storyAxis = '';
  _openReader = true;
  setStoryPrefs({ view:'carte', statut:'', search:'' });
  _stSwitchActe(item.acte || 'Acte I');
}

async function renderStory() {
  // Page d'édition : le MJ lit la collection complète, pas l'index.
  useFullCollection('story');
  const content = document.getElementById('main-content');
  const currentRender = ++_storyRender;

  const [items, savedActes, axesDoc, questGroups] = await Promise.all([
    loadCollection('story'),
    loadActes(),
    getDocData('story_meta', 'axes'),
    loadCollection('quests').catch(err => {
      console.warn('[story] Groupes indisponibles', err);
      return null;
    }),
  ]);
  if (STATE.currentPage !== 'story' || currentRender !== _storyRender) return;
  STORE.axeMap = {};
  // Ordre des axes défini par le MJ (story_meta/axes.order). Les axes absents de
  // la liste sont placés après, dans leur ordre d'apparition.
  STORE.axeOrder = Array.isArray(axesDoc?.order) ? axesDoc.order : [];
  STORE.axeColors = Object.fromEntries(Object.entries(axesDoc?.colors || {})
    .map(([axe, color]) => [axe, _normalizeAxeColor(color)])
    .filter(([, color]) => color));

  // Live : re-render dès qu'une mission change (unwatchAll() nettoie à la
  // navigation, donc on ré-arme l'abonnement à chaque rendu). Voir _storySignature.
  _storySig = _storySignature(items);
  watchPageCollection('story-live', 'story', 'story', data => {
    if (_storySignature(data) === _storySig) return;   // émission initiale ou faux positif
    renderStory();
  });
  const groupSig = _storyGroupSignature(questGroups || []);
  watchPageCollection('story-groups-live', 'quests', 'story', groups => {
    if (_storyGroupSignature(groups) !== groupSig) renderStory();
  });

  let prefs = getStoryPrefs();
  const visibleItems = items.filter(i => visibleMission(i, STATE.isAdmin));
  const reading = questGroups ? storyReading(visibleItems, questGroups) : visibleItems;
  const playerMissionIds = STATE.isAdmin ? new Set() : _storyMissionIdsForPlayer(reading, questGroups);
  const personalScope = !STATE.isAdmin && prefs.playerScope === 'mine';
  const scopedItems = personalScope
    ? reading.filter(item => playerMissionIds.has(item.id))
    : reading;

  const fromItems = [...new Set(scopedItems.map(i => i.acte || 'Acte I'))];
  const allActes = [...new Set([...(STATE.isAdmin ? savedActes : []), ...fromItems])].sort();
  if (!allActes.length) allActes.push('Acte I');
  STORE.storyActes = allActes;

  const route = _storyRouteState(getRouteSub('story'), allActes);
  const [mode, requestedId] = getRouteSub('story').split('/');
  const requested = mode === 'apercu' && requestedId && reading.find(item => item.id === requestedId);
  if (requested) {
    _selectedStoryId = requested.id;
    route.acte = requested.acte || 'Acte I';
    _openReader = true;
    _storyAxis = '';
    setStoryPrefs({ view: 'carte', search: '', statut: '' });
    if (personalScope && !playerMissionIds.has(requested.id)) {
      setStoryPrefs({ playerScope: 'all' });
      return renderStory();
    }
    prefs = getStoryPrefs();
  } else if (route.view) {
    setStoryPrefs({ view: storyView(route.view) });
    prefs = getStoryPrefs();
  }

  const activeActe = route.acte || (STORE.storyActe && allActes.includes(STORE.storyActe)
    ? STORE.storyActe
    : allActes[0]);
  STORE.storyActe = activeActe;
  const canonicalRoute = _storyRouteSub(prefs.view, activeActe);
  if (getRouteSub('story') !== canonicalRoute) setRouteSub('story', canonicalRoute, { replace: true });

  // Items de l'acte courant, visibles selon rôle
  const acteItems = scopedItems.filter(i => (i.acte || 'Acte I') === activeActe);

  const space = [STATE.adventure?.id,STATE.user?.uid,STATE.isAdmin,activeActe,personalScope].join('/');
  _rememberStoryPosition();
  if (_storySpace !== space) _storyAxis = '';
  _storySpace = space;
  STORE.acteItems = acteItems;
  STORE.reading = scopedItems;
  STORE.mine = playerMissionIds;
  STORE.links = storyLinks(scopedItems);
  STORE.chapters = storyChapters(reading.filter(i => (i.acte || 'Acte I') === activeActe));
  acteItems.forEach(i => { if (i.axe) axeColor(i.axe); });
  const axes = Object.keys(STORE.axeMap).sort((a,b) => _axeRank(a) - _axeRank(b));
  if (!axes.includes(_storyAxis)) _storyAxis = '';

  // Reste-t-il d'anciens groupes (story.groupes) non migrés vers les quêtes ?
  const _legacyGroups = STATE.isAdmin && items.some(i => Array.isArray(i.groupes) && i.groupes.length && !i.groupesMigrated);

  const focused = document.activeElement;
  const selection = focused?.id === 'st-search' ? [focused.selectionStart, focused.selectionEnd] : null;
  const counts = new Map();
  for (const item of scopedItems) {
    const acte = item.acte || 'Acte I';
    counts.set(acte,(counts.get(acte) || 0) + 1);
  }
  const acts = allActes.map(acte => ({ acte, count:counts.get(acte) || 0 }));
  const manyActs = acts.length > 6 || allActes.join('').length > 64;
  const modeButton = (key, label, glyph) => `<button type="button" aria-pressed="${prefs.view === key}"
    data-action="_stSetView" data-view="${key}" data-nav-page="story" data-nav-sub="${_storyRouteSub(key, activeActe)}" title="${label}">${icon(glyph)}${label}</button>`;
  content.innerHTML = `
    <div class="trame-root" data-story-view="${prefs.view}">
      <header class="st-head${manyActs ? ' st-many' : ''}">
        <nav class="st-acts" aria-label="Actes">
          ${acts.map(({acte,count}) => `<button type="button" aria-pressed="${acte === activeActe}" data-acte="${_esc(acte)}" data-action="_stSwitchActe"
            data-nav-page="story" data-nav-sub="${_storyRouteSub(prefs.view,acte)}">${_esc(acte)}<small>${count}</small></button>`).join('')}
          ${STATE.isAdmin ? `<button type="button" class="st-act-add" data-action="openNewActeModal" title="Nouvel acte">${icon('plus',15)}Acte</button>` : ''}
        </nav>
        <select class="st-act-picker" aria-label="Acte affiché" data-change="_stChooseAct">
          ${acts.map(({acte,count}) => `<option value="${_esc(acte)}" ${acte === activeActe ? 'selected' : ''}>${_esc(acte)} · ${count}</option>`).join('')}
          ${STATE.isAdmin ? '<option value="">＋ Nouvel acte</option>' : ''}
        </select>
        ${STATE.isAdmin ? `<div class="st-admin">
          ${_legacyGroups ? `<button type="button" class="st-btn" data-action="_stMigrateGroups" title="Migrer les groupes" aria-label="Migrer les groupes">${icon('users')}<span>Migrer les groupes</span></button>` : ''}
          ${axes.length ? `<button type="button" class="st-btn" data-action="openAxeOrder" aria-label="Gérer les axes" title="Gérer les axes">${icon('branch')}<span>Axes</span></button>` : ''}
          <button type="button" class="st-btn primary" data-action="openStoryModal" aria-label="Nouvelle mission">${icon('plus')}<span>Nouvelle mission</span></button>
        </div>` : `<div class="st-switch st-scope" role="group" aria-label="Missions affichées">
          <button type="button" data-action="_stSetPlayerScope" data-scope="all" aria-label="Toute la trame" aria-pressed="${!personalScope}"><span>Toute la trame</span><span>Tout</span></button>
          <button type="button" data-action="_stSetPlayerScope" data-scope="mine" aria-pressed="${personalScope}">Mes missions</button>
        </div>`}
      </header>
      <div class="st-tools">
        <div class="st-find">
          ${icon('search',17)}
          <input type="text" id="st-search" placeholder="Mission, lieu, groupe, personnage…" value="${_esc(prefs.search)}" data-input="_stOnSearch" aria-label="Rechercher dans cet acte">
          <button type="button" class="search-clear sb-icon" data-action="_stSetFilter" data-key="search" data-val="" title="Effacer" aria-label="Effacer la recherche" hidden>${icon('x')}</button>
        </div>
        <select class="statut-select" data-change="_stSetStatut" aria-label="Filtrer par statut">
          <option value="">Tous les statuts</option>
          ${Object.keys(STATUT_CFG).map(s => `<option value="${s}">${s}</option>`).join('')}
        </select>
        ${axes.length ? `<select data-change="_stSetAxis" aria-label="Filtrer par axe"><option value="">Tous les axes</option>
          ${axes.map(a => `<option value="${_esc(a)}">${_esc(a)}</option>`).join('')}</select>` : ''}
        <div class="st-switch st-modes" role="group" aria-label="Présentation de l’acte">
          ${modeButton('carte','Parcours','board')}${modeButton('list','Index','list')}
        </div>
      </div>
      <div id="st-body"></div>
    </div>`;
  _paintStoryResults();
  const active = content.querySelector('.st-acts [aria-pressed="true"]');
  _revealActTab(active);
  if (selection) {
    const field = content.querySelector('#st-search');
    field.focus({ preventScroll:true });
    field.setSelectionRange(...selection);
  } else if (focused?.matches('[data-action="_stSwitchActe"]')) {
    active?.focus({ preventScroll:true });
  } else if (focused?.matches('.st-act-picker')) {
    content.querySelector('.st-act-picker')?.focus({ preventScroll:true });
  } else if (focused?.matches('.sb-card, .sb-panel, [data-sb]')) {
    const target = focused.matches('.sb-card')
      ? [...content.querySelectorAll('.sb-card')].find(card => card.dataset.card === focused.dataset.card)
      : focused.dataset.sb ? content.querySelector(`[data-sb="${focused.dataset.sb}"]`) : content.querySelector('.sb-panel');
    target?.focus({ preventScroll:true });
  }
}

function _revealActTab(tab) {
  const tabs = tab?.parentElement;
  if (!tabs || tabs.scrollWidth <= tabs.clientWidth) return;
  const x = tab.getBoundingClientRect().left - tabs.getBoundingClientRect().left;
  if (x < 0 || x + tab.offsetWidth > tabs.clientWidth) tabs.scrollLeft += x - 6;
}

// Seul le résultat des filtres change pendant une recherche : le champ et
// le sélecteur restent montés, y compris pendant une composition au clavier.
function _paintStoryResults() {
  const target = document.getElementById('st-body');
  if (!target) return;
  _rememberStoryPosition();
  const { acteItems, storyActe:act } = STORE;
  const prefs = getStoryPrefs();
  const personalScope = !STATE.isAdmin && prefs.playerScope === 'mine';
  _viewKey = JSON.stringify([_storySpace,prefs.view,prefs.search.trim(),prefs.statut,_storyAxis]);
  const pos = !_openReader && _positions.get(_viewKey);
  STORE.people = new Map((getCachedCollection('characters') || STATE.characters || []).map(c => [c.id,c]));
  const filtered = filterStory(acteItems, prefs, STORE.people).filter(m => !_storyAxis || m.axe === _storyAxis);
  const root = target.closest('.trame-root');
  const input = root.querySelector('#st-search');
  if (input.value !== prefs.search) input.value = prefs.search;
  root.querySelector('.search-clear').hidden = !prefs.search;
  root.querySelector('.statut-select').value = prefs.statut;
  const axis = root.querySelector('[data-change="_stSetAxis"]');
  if (axis) axis.value = _storyAxis;
  if (!filtered.length) {
    const search = prefs.search.trim() || prefs.statut || _storyAxis;
    target.innerHTML = `<div class="st-empty">${icon(search ? 'search' : 'book',30)}
      <h3>${search ? 'Aucune mission ne correspond aux filtres'
        : personalScope ? 'Tu ne participes à aucune mission de cet acte.' : `Aucune mission pour ${_esc(act)}`}</h3>
      ${search ? '<button type="button" class="st-btn" data-action="_stResetFilters">Effacer les filtres</button>'
        : STATE.isAdmin ? '<button type="button" class="st-btn primary" data-action="openStoryModal">Créer la première mission</button>'
        : personalScope ? '<button type="button" class="st-btn" data-action="_stSetPlayerScope" data-scope="all">Voir toute la trame</button>' : ''}
    </div>`;
    return;
  }
  if (prefs.view === 'list') {
    target.innerHTML = _renderListView(filtered);
    _initList();
    const list = target.querySelector('.ls-t');
    if (pos) { list.scrollLeft = pos.left; list.scrollTop = pos.top; }
    return;
  }
  const board = storyBoard(filtered,STORE.chapters,STORE.axeOrder,pos?.id || _selectedStoryId);
  const scroll = pos?.id === board.current.id ? pos : null;
  if (scroll) _readerClosed = scroll.closed;
  const ctx = {
    ...board, act, size:prefs.cardSize, gridSize:prefs.gridSize, scroll, total:filtered.length,
    chapters:STORE.chapters, links:STORE.links, mine:STORE.mine,
    admin:STATE.isAdmin, table:isFeatureEnabled('vtt'),
    closed:_readerClosed && !_openReader, peek:_openReader || scroll?.peek,
    color:name => name ? (STORE.axeMap[name] || _normalizeAxeColor(STORE.axeColors?.[name]) || 'var(--text-muted)') : 'var(--text-muted)',
    portraits:m => _tvAvatars(m.participants,5),
    choose:(id, closed) => { _selectedStoryId = id; _readerClosed = closed; },
    resize:cardSize => setStoryPrefs({ cardSize }),
    resizeGrid:gridSize => setStoryPrefs({ gridSize }),
    open:openStoryDetail, follow:_followStory,
  };
  if (_openReader) _readerClosed = false;
  _openReader = false;
  _selectedStoryId = ctx.current.id;
  target.innerHTML = boardHtml(ctx);
  _storyBoard = bindBoard(target.firstElementChild,ctx);
}

function _stSetFilter(key, val) {
  setStoryPrefs({ [key]: val });
  _paintStoryResults();
  if (key === 'search') document.getElementById('st-search')?.focus({ preventScroll:true });
}
function _stSetView(view) {
  if (!STORY_VIEWS.includes(view)) return;
  setStoryPrefs({ view });
  setRouteSub('story', _storyRouteSub(view));
  PAGES.story?.();
}
function _stResetFilters() { _storyAxis = ''; setStoryPrefs({ search:'', statut:'' }); _paintStoryResults(); }
function _stSetPlayerScope(scope) {
  setStoryPrefs({ playerScope: scope === 'mine' ? 'mine' : 'all' });
  PAGES.story?.();
}
// Bascule entre actes — passe par data-attribute pour être immunisé aux
// caractères spéciaux (apostrophes, guillemets) dans les noms d'acte.
function _stSwitchActe(acte) {
  if (!acte) return;
  STORE.storyActe = String(acte);
  setRouteSub('story', _storyRouteSub(getStoryPrefs().view, STORE.storyActe));
  PAGES.story?.();
}

function _stOnSearch(el) {
  setStoryPrefs({ search: el.value });
  _paintStoryResults();
}

function _tvAvatars(parts, max) {
  const list = Array.isArray(parts) ? parts : [];
  const shown = list.slice(0,max).map(p => {
    const id = typeof p === 'string' ? p : p?.charId || p?.id;
    const c = STORE.people?.get(id) || (typeof p === 'object' && p) || {nom:'?'};
    return characterAvatarHtml(c,{tag:'span', className:'av', border:'none', background:'transparent'});
  }).join('');
  return shown + (list.length > max ? `<span class="av more">+${list.length-max}</span>` : '');
}
// ─── LISTE ─────────────────────────────────────────────────────────────────
const _LS_COLS = [['ch', 'Ch.'], ['titre', 'Mission'], ['axe', 'Axe'], ['statut', 'Statut'], ['grp', 'Groupes'], ['parts', 'Personnages'], ['prog', 'Réussite'], ['date', 'Date']];
const _LS_ST = ['En cours', 'Terminée', 'Échouée', 'En attente'];
const _LS_GROUPS = [['none', 'Aucun'], ['axe', 'Axe'], ['ch', 'Chapitre'], ['statut', 'Statut']];
let _LIST_LAST = [];

function _renderListView(missions) {
  _LIST_LAST = missions;
  const ch = STORE.chapters;
  const prefs = getStoryPrefs();
  const sort = prefs.listSort || { k: 'ch', d: 1 }, grp = prefs.listGroup || 'none';
  const val = {
    ch: m => ch.get(+m.ordre || 0),
    titre: m => _normalize(m.titre),
    axe: m => _axeRank(m.axe),
    statut: m => _LS_ST.indexOf(m.statut || 'En attente'),
    grp: m => (m.groupes || []).length,
    parts: m => (m.participants || []).length,
    prog: m => itemProgress(m) ?? -1,
    date: m => String(m.date || ''),
  }[sort.k] || (() => 0);
  const rows = [...missions].sort((a, b) => {
    const A = val(a), B = val(b);
    if (sort.k === 'date' || sort.k === 'prog') {
      const blank = sort.k === 'date' ? '' : -1;
      if ((A === blank) !== (B === blank)) return A === blank ? 1 : -1;
    }
    return (A < B ? -1 : A > B ? 1 : 0) * sort.d || (a.ordre || 0) - (b.ordre || 0);
  });

  let blocks;
  if (grp === 'none') blocks = [{ rows }];
  else {
    const keyOf = { axe: m => m.axe || '__none__', ch: m => ch.get(+m.ordre || 0), statut: m => m.statut || 'En attente' }[grp];
    const map = new Map();
    rows.forEach(m => { const k = keyOf(m); if (!map.has(k)) map.set(k, []); map.get(k).push(m); });
    const keys = [...map.keys()].sort((a, b) => grp === 'axe' ? _axeRank(a) - _axeRank(b)
      : grp === 'ch' ? a - b : _LS_ST.indexOf(a) - _LS_ST.indexOf(b));
    blocks = keys.map(k => ({ rows: map.get(k),
      label: grp === 'axe' ? (k === '__none__' ? 'Hors axe' : k) : grp === 'ch' ? `Chapitre ${_pad2(k)}` : k,
      sw: grp === 'axe' ? (k === '__none__' ? 'var(--text-muted)' : axeColor(k)) : grp === 'statut' ? (STATUT_CFG[k]?.color) : null }));
  }

  const head = _LS_COLS.map(([k, l]) => {
    const on = sort.k === k;
    const hint = on ? (sort.d > 0 ? 'croissant' : 'décroissant') : '';
    return `<button type="button" class="c-${k}${on ? ' on' : ''}" data-lsort="${k}"
      title="Trier par ${l}" aria-label="${l}${on ? ', tri '+hint : ''}">${l}${on ? icon('down',14) : ''}</button>`;
  }).join('');

  const row = m => {
    const prog = itemProgress(m), gs = (m.groupes || []).filter(Boolean), n = ch.get(+m.ordre || 0);
    const names = gs.map(g => g.nom || g.titre || 'Groupe');
    const scores = gs.map((g,i) => names[i]+(g.reussite != null && g.reussite !== '' ? ' : '+g.reussite+' %' : ''));
    const title = m.titre || 'Sans titre';
    const meta = [m.type === 'event' ? 'Événement' : '',m.lieu].filter(Boolean).join(' · ');
    const date = storyDay(m.date);
    const missing = '<span class="dim">—</span>';
    return `<button type="button" class="ls-r" data-lsopen="${_esc(m.id)}">
      <span class="c-ch">${_pad2(n)}</span>
      <span class="c-titre" title="${_esc(title)}">
        <span class="ls-image">${m.imageUrl ? `<img src="${_esc(m.imageUrl)}" loading="lazy" decoding="async" alt="">` : icon('book')}</span>
        <span class="ls-title"><b>${_esc(title)}</b>${meta ? `<small>${_esc(meta)}</small>` : ''}</span>${storyVisibility(m)}
      </span>
      <span class="c-axe">${m.axe ? `<i style="background:${axeColor(m.axe)}"></i><span title="${_esc(m.axe)}">${_esc(m.axe)}</span>` : missing}</span>
      <span class="c-statut">${storyStatus(m)}</span>
      <span class="c-grp" title="${_esc(scores.join(' · '))}">${gs.length ? `<span>${_esc(names.join(', '))}</span>` : missing}</span>
      <span class="c-parts">${(m.participants || []).length ? `<span class="ls-av">${_tvAvatars(m.participants, 3)}</span>` : missing}</span>
      <span class="c-prog">${prog == null ? missing : `<span class="ls-bar"><i style="width:${prog}%"></i></span><b>${prog} %</b>`}</span>
      <span class="c-date" title="${_esc(date)}">${date ? _esc(date) : missing}</span>
    </button>`;
  };
  const selects = (list,key) => list.map(([k,l]) =>
    `<option value="${k}"${k === key ? ' selected' : ''}>${k === 'ch' ? 'Chapitre' : l}</option>`).join('');
  return `<div class="ls" data-direction="${sort.d}">
    <div class="ls-tools">
      <label>Regrouper par <select data-lgroup>${selects(_LS_GROUPS,grp)}</select></label>
      <label class="ls-sort">Tri <select data-lkey>${selects(_LS_COLS,sort.k)}</select>
        <button type="button" data-lsort="${sort.k}" aria-label="Inverser le tri" title="Inverser le tri">${icon('down',16)}</button>
      </label>
      <span>${plural(missions.length,'mission')}</span>
    </div>
    <div class="ls-t"><div class="ls-in">
      <div class="ls-r ls-hd">${head}</div>
      ${blocks.map(b => `${b.label ? `<div class="ls-gh">${b.sw ? `<i style="background:${b.sw}"></i>` : ''}${_esc(b.label)}<span>${b.rows.length}</span></div>` : ''}${b.rows.map(row).join('')}`).join('')}
    </div></div>
  </div>`;
}

function _initList() {
  const root = document.querySelector('.ls'); if (!root) return;
  const redraw = selector => {
    root.outerHTML = _renderListView(_LIST_LAST);
    _initList();
    if (selector) document.querySelector(`.trame-root .ls ${selector}`)?.focus({preventScroll:true});
  };
  root.onchange = event => {
    const key = event.target.value;
    if (event.target.matches('[data-lgroup]')) {
      setStoryPrefs({ listGroup:key });
      redraw('[data-lgroup]');
    } else if (event.target.matches('[data-lkey]')) {
      setStoryPrefs({ listSort:{k:key,d:['prog','parts','grp'].includes(key) ? -1 : 1} });
      redraw('[data-lkey]');
    }
  };
  root.onclick = e => {
    const so = e.target.closest('[data-lsort]');
    if (so) {
      const cur = getStoryPrefs().listSort || { k: 'ch', d: 1 }, k = so.dataset.lsort;
      setStoryPrefs({ listSort: { k, d: cur.k === k ? -cur.d : (k === 'prog' || k === 'parts' || k === 'grp' ? -1 : 1) } });
      redraw(so.closest('.ls-sort') ? '.ls-sort button' : `.ls-hd [data-lsort="${k}"]`); return;
    }
    const r = e.target.closest('[data-lsopen]');
    if (r) openStoryDetail(r.dataset.lsopen);
  };
  root.onkeydown = e => {
    const r = e.target.closest('[data-lsopen]'); if (!r) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const all = [...root.querySelectorAll('[data-lsopen]')], i = all.indexOf(r);
      all[i + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
    }
  };
}

// La fiche mission est désormais l'unique point d'entrée en lecture comme en
// édition. Les deux anciennes implémentations restent temporairement dans ce
// fichier pour faciliter la comparaison/régression, mais ne sont plus appelées.
async function openStoryDetail(id) {
  await _ensureFeatureCss('story');
  const fromStory = STATE.currentPage === 'story';
  return openMissionSheet(id || null, {
    onDeleted: () => { if (STATE.currentPage === 'story') PAGES.story?.(); },
    act: fromStory ? STORE.storyActe : null,
    axisColors: fromStory ? new Map(Object.entries(STORE.axeMap)) : null,
  });
}
async function openStoryModal(item = null) {
  return openStoryDetail(typeof item === 'string' ? item : item?.id || null);
}

// Toggle visuel d'une card lien (mission → mission). Au niveau module pour être
// accessible depuis le registre d'actions (sinon ReferenceError au clic).
function _toggleLien(id) {
  const cb   = document.getElementById(`lien-${id}`);
  const card = document.getElementById(`lien-card-${id}`);
  const tick = document.getElementById(`lien-tick-${id}`);
  if (!cb || !card || !tick) return;
  cb.checked = !cb.checked;
  const on = cb.checked;
  card.style.borderColor = on ? 'var(--gold)' : 'var(--border)';
  card.style.background  = on ? 'rgba(232,184,75,.08)' : 'var(--bg-elevated)';
  tick.style.background  = on ? 'var(--gold)' : 'rgba(11,17,24,.75)';
  tick.style.borderColor = on ? 'var(--gold)' : 'rgba(255,255,255,.2)';
  tick.textContent       = on ? '✓' : '';
}

// ── PERSONNALISATION DES AXES (MJ) ────────────────────────────────────────────
let _axeOrderSortable = null;
function openAxeOrder() {
  if (!STATE.isAdmin) return;
  const axes = Object.keys(STORE.axeMap).sort((a, b) => _axeRank(a) - _axeRank(b));
  if (!axes.length) { showNotif('Aucun axe à personnaliser.', 'info'); return; }
  openModal('Axes narratifs', `
    <div class="st-config">
    <p>L’ordre des lignes et leur couleur s’appliquent à toute l’aventure.</p>
    <div id="axe-order-list" class="axe-order-list">
      ${axes.map(a => `
        <div class="axe-order-row" data-axe="${_esc(a)}" style="--axe-color:${axeColor(a)}">
          <div class="axe-order-label">
            <span class="axe-order-grip" title="Glisser pour réordonner">${icon('grip',18)}</span>
            <span class="axe-order-dot"></span>
            <div class="axe-order-name">${_esc(a)}<small>${plural(STORE.acteItems.filter(m => m.axe === a).length,'mission')} dans cet acte</small></div>
            <button type="button" class="axis-step" data-action="_stMoveAxis" data-step="-1" aria-label="Monter ${_esc(a)}">${icon('down',17)}</button>
            <button type="button" class="axis-step" data-action="_stMoveAxis" data-step="1" aria-label="Descendre ${_esc(a)}">${icon('down',17)}</button>
          </div>
          <div class="axe-order-colors" role="group" aria-label="Couleur de l'axe ${_esc(a)}">
            <div class="axe-order-palette">
              ${AXE_COLORS.map((color, index) => `<button type="button" class="axe-order-swatch${axeColor(a) === color ? ' is-active' : ''}" style="--swatch:${color}" data-action="_stPickAxeColor" data-color="${color}" data-axe-preset title="${AXE_COLOR_NAMES[index]}" aria-label="${AXE_COLOR_NAMES[index]}" aria-pressed="${axeColor(a) === color}"></button>`).join('')}
            </div>
            <label class="axe-order-custom-wrap${AXE_COLORS.includes(axeColor(a)) ? '' : ' is-active'}" title="Choisir une couleur personnalisée">
              <input class="axe-order-color" type="color" value="${axeColor(a)}" data-axe-color data-axe="${_esc(a)}" aria-label="Couleur personnalisée de l'axe ${_esc(a)}">
              <span>Personnalisée</span>
            </label>
          </div>
        </div>`).join('')}
    </div>
    <div class="axe-order-actions">
      <button type="button" data-action="closeModalDirect">Annuler</button>
      <button type="button" class="primary" data-action="saveAxeOrder">Enregistrer</button>
    </div></div>
  `);
  const list = document.getElementById('axe-order-list');
  if (list) {
    try { _axeOrderSortable?.destroy(); } catch { /* déjà détruit */ }
    _axeOrderSortable = makeSortable(list, {
      prefix: 'cs', draggable: '.axe-order-row', handle: '.axe-order-grip', delay: 60,
    });
    list.querySelectorAll('[data-axe-color]').forEach(input => {
      input.addEventListener('input', () => {
        _previewAxeColor(input.closest('.axe-order-row'), input.value);
      });
    });
  }
}
function _stMoveAxis(btn) {
  const row = btn.closest('.axe-order-row');
  if (!row) return;
  if (btn.dataset.step === '-1') row.previousElementSibling?.before(row);
  else row.nextElementSibling?.after(row);
  btn.focus({ preventScroll:true });
  row.scrollIntoView({block:'nearest'});
}
async function saveAxeOrder() {
  if (!STATE.isAdmin) return;
  const shownOrder = [...document.querySelectorAll('#axe-order-list .axe-order-row')]
    .map(r => r.dataset.axe).filter(Boolean);
  const shownAxes = new Set(shownOrder);
  const order = [...shownOrder, ...(STORE.axeOrder || []).filter(axe => !shownAxes.has(axe))];
  const colors = { ...STORE.axeColors };
  document.querySelectorAll('#axe-order-list [data-axe-color]').forEach(input => {
    const axe = input.dataset.axe;
    const color = _normalizeAxeColor(input.value);
    if (axe && color) colors[axe] = color;
  });
  if (await tryDoc('story_meta', 'axes', { order, colors })) {
    STORE.axeOrder = order;
    STORE.axeColors = colors;
    shownOrder.forEach(axe => { STORE.axeMap[axe] = colors[axe] || STORE.axeMap[axe]; });
    closeModalDirect();
    showNotif('Axes mis à jour.', 'success');
    renderStory();
  }
}

// ── SAUVEGARDER ───────────────────────────────────────────────────────────────
async function saveStory(id = '') {
  try {
    const titre=document.getElementById('st-titre')?.value?.trim();
    if(!titre){showNotif('Le titre est requis.','error');return;}

    // Image : nouveau crop > existante (pas de bouton "retirer")
    const cropResult = _stCropper?.getResult();
    let imageUrl = '';
    if (typeof cropResult === 'string') {
      imageUrl = cropResult;
    } else if (id) {
      const existing = (await loadCollection('story')).find(i => i.id === id);
      imageUrl = existing?.imageUrl || '';
    }

    // Participants = union des membres de TOUS les groupes (déduplication par id).
    // On les matérialise depuis STATE.characters pour conserver photo / photoX,Y.
    // C'est le seul moyen de rattacher des personnages à une mission désormais :
    // pas de participants individuels possibles.
    const questGroups = _missionQuestGroups(id);
    const participants = questGroups.length
      ? storyParticipantsFromGroups(
          questGroups.map(g => ({
            membres: dedupeQuestParticipants(g.participants || []).map(p => p.charId).filter(Boolean),
          })),
          STATE.characters)
      : storyParticipantsFromGroups(STORE.modalGroupes, STATE.characters);

    const allCb=document.querySelectorAll('[id^="lien-"]');
    const liens=[...allCb].filter(cb=>cb.checked).map(cb=>cb.id.replace('lien-',''));

    const data={
      type:          document.getElementById('st-type')?.value       ||'mission',
      titre,
      acte:          document.getElementById('st-acte')?.value?.trim() ||'Acte I',
      axe:           document.getElementById('st-axe')?.value?.trim()  ||'',
      date:          document.getElementById('st-date')?.value?.trim() ||'',
      lieu:          document.getElementById('st-lieu')?.value?.trim() ||'',
      description:   document.getElementById('st-desc')?.value         ||'',
      imageUrl,
      participants,
      statut:        document.getElementById('st-statut')?.value       ||'En cours',
      visibleJoueurs: document.getElementById('st-visible')?.checked !== false,
      liens,
      ordre:         parseInt(document.getElementById('st-ordre')?.value)||0,
      groupes:       STORE.modalGroupes,
    };

    // Persister l'acte si nouveau
    const savedActes=await loadActes();
    if(!savedActes.includes(data.acte)){ savedActes.push(data.acte); savedActes.sort(); await saveActes(savedActes); }

    if(id) await updateInCol('story',id,data);
    else   await addToCol('story',data);

    STORE.storyActe = data.acte;
    _stCropper?.destroy(); _stCropper = null;
    closeModal();
    showNotif(id?'Mission mise à jour.':`"${titre}" ajoutée !`,'success');
    await PAGES.story();
  } catch (e) { notifySaveError(e); }
}

// ── ÉDITER / SUPPRIMER ────────────────────────────────────────────────────────
function editStory(id){
  const items = getCachedCollection('story') || [];
  const item = items.find(i=>i.id===id);
  if(item) openStoryModal(item);
}
async function deleteStory(id){
  const snapshot = (getCachedCollection('story') || []).find(item => item.id === id);
  if (!await confirmDelete('story', id, 'Supprimer cet élément de la trame ?', {
    snapshot,
    successMessage: 'Élément supprimé.',
    onRestore: () => PAGES.story(),
  })) return;
  await PAGES.story();
}

// ── NOUVEL ACTE ───────────────────────────────────────────────────────────────
function openNewActeModal() {
  if (!STATE.isAdmin) return;
  openModal('Nouvel acte', `<div class="st-config">
    <label for="new-acte-name">Nom de l’acte</label>
    <input id="new-acte-name" placeholder="Ex. Acte III · La mer des brumes" autocomplete="off" data-modal-initial-focus>
    <p id="new-acte-info" role="status">L’acte restera masqué aux joueurs jusqu’à la première mission visible.</p>
    <div class="axe-order-actions">
      <button type="button" data-action="closeModalDirect">Annuler</button>
      <button type="button" class="primary" data-action="_createNewActe" disabled>Créer l’acte</button>
    </div>
  </div>`);
  const input = document.getElementById('new-acte-name');
  const submit = document.querySelector('[data-action="_createNewActe"]');
  const info = document.getElementById('new-acte-info');
  const hint = info.textContent;
  input.addEventListener('input', () => {
    const existing = STORE.storyActes.some(a => foldText(a) === foldText(input.value.trim()));
    submit.disabled = !input.value.trim();
    submit.textContent = existing ? 'Ouvrir l’acte' : 'Créer l’acte';
    info.textContent = existing ? 'Cet acte existe déjà.' : hint;
  });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); submit.click(); }
  });
}
async function _createNewActe() {
  if (!STATE.isAdmin) return;
  const input = document.getElementById('new-acte-name');
  const name = input?.value.trim();
  if (!name) return;
  const list = await loadActes();
  const existing = [...STORE.storyActes,...list].find(a => foldText(a) === foldText(name));
  if (!existing && !await saveActes([...list,name].sort())) return;
  if (!input.isConnected || STATE.currentPage !== 'story') return;
  setStoryPrefs({ search:'',statut:'' });
  _storyAxis = '';
  closeModalDirect();
  _stSwitchActe(existing || name);
}

// ── OUVRIR L'ÉDITEUR D'HISTOIRE ───────────────────────────────────────────────
function _ouvrirHistoire(id, titre, acte) {
  if (!id || !STATE.isAdmin) return;
  if (document.querySelector('#modal-overlay.show .mm')) {
    closeModalDirect();
    if (document.querySelector('#modal-overlay.show .mm')) return;
  }
  _selectedStoryId = id;
  setHistoireCtx(id, titre, acte);
  return navigate('histoire', { sub:id });
}

// ── OVERRIDE + EXPORTS ────────────────────────────────────────────────────────
PAGES.story = renderStory;

export { renderStory, openStoryModal, openStoryDetail, openNewActeModal, saveStory, editStory, deleteStory };

registerActions({
  openStoryDetail:         (btn) => openStoryDetail(btn.dataset.id),
  openStoryModal:          ()    => openStoryModal(),
  openNewActeModal:        ()    => openNewActeModal(),
  editStory:               (btn) => editStory(btn.dataset.id),
  deleteStory:             (btn) => deleteStory(btn.dataset.id),
  saveStory:               (btn) => saveStory(btn.dataset.id || ''),
  closeModalDirect:        ()    => closeModalDirect(),
  _stOpenLien:             (btn) => { closeModalDirect(); openStoryDetail(btn.dataset.id); },
  _stOpenAch:              async (btn) => { const { openAchievementLightbox } = await import('./achievements.js'); openAchievementLightbox(btn.dataset.id); },
  // Groupes de mission (quêtes liées)
  _stGroupNew:             (btn) => _stGroupNew(btn.dataset.mission),
  _stGroupJoin:            (btn) => _stGroupJoin(btn.dataset.id, btn.dataset.mission),
  _stGroupPickChar:        (btn) => _stGroupPickChar(btn.dataset.id, btn.dataset.mission, btn.dataset.char),
  _stGroupFieldSave:       (el)  => _stGroupFieldSave(el),
  _stGroupOpenMemberPicker:(btn) => _stGroupOpenMemberPicker(btn),
  _stGroupAddMember:       (el)  => _stGroupAddMember(el),
  _stGroupRemoveMember:    (btn) => _stGroupRemoveMember(btn),
  _stGroupDelete:          (btn) => _stGroupDelete(btn.dataset.id, btn.dataset.mission),
  _stMigrateGroups:        ()    => _stMigrateGroups(),
  _stOpenAfterClose:       (btn) => openStoryDetail(btn.dataset.id),
  _stDeleteAfterClose:     (btn) => { closeModalDirect(); deleteStory(btn.dataset.id); },
  _stEditAfterClose:       (btn) => { closeModalDirect(); editStory(btn.dataset.id); },
  _stCreateMissionAchievement: async (btn) => {
    const missionId = btn.dataset.id;
    closeModalDirect();
    const { createAchievementForMission } = await import('./achievements.js');
    createAchievementForMission(missionId);
  },
  _stMissionAchievements:  async (btn) => {
    const missionId = btn.dataset.id;
    closeModalDirect();
    const { openAchievementsForMission } = await import('./achievements.js');
    openAchievementsForMission(missionId, 'galerie');
  },
  _stGoAgenda:             ()    => { closeModalDirect(); navigate('agenda'); },
  _stGoAchievements:       ()    => { closeModalDirect(); navigate('achievements'); },
  _stMissionStats:         (btn) => { closeModalDirect(); _storyOpenMissionStats(btn.dataset.id); },
  _stDeleteAfterCloseModal:(btn) => { closeModal(); deleteStory(btn.dataset.id); },
  _stSetView:              (btn) => _stSetView(btn.dataset.view),
  _stSetFilter:            (btn) => _stSetFilter(btn.dataset.key, btn.dataset.val),
  _stOnSearch:             (el)  => _stOnSearch(el),
  _stSetStatut:            (el)  => _stSetFilter('statut', el.value),
  _stSetAxis:              (el)  => { _storyAxis = el.value; _paintStoryResults(); },
  _stSetPlayerScope:       (btn) => _stSetPlayerScope(btn.dataset.scope),
  _stResetFilters:         ()    => _stResetFilters(),
  _stSwitchActe:           (btn) => _stSwitchActe(btn.dataset.acte),
  _stChooseAct:            (el) => {
    if (el.value) return _stSwitchActe(el.value);
    el.value = STORE.storyActe;
    if (STATE.isAdmin) openNewActeModal();
  },
  _toggleLien:             (btn) => _toggleLien(btn.dataset.id),
  _stPickAxeColor:         (btn) => _previewAxeColor(btn.closest('.axe-order-row'), btn.dataset.color),
  openAxeOrder:            () => openAxeOrder(),
  saveAxeOrder:            () => saveAxeOrder(),
  _stMoveAxis:             (btn) => _stMoveAxis(btn),
  _ouvrirHistoire:         (btn) => _ouvrirHistoire(btn.dataset.id, btn.dataset.titre, btn.dataset.acte),
  _createNewActe:          ()    => _createNewActe(),
  _stPickAxe:              (btn) => {
    const el = document.getElementById('st-axe');
    if (el) { el.value = btn.dataset.axe; el.dispatchEvent(new Event('input')); }
  },
});
