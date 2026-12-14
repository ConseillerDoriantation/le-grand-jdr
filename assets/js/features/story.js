// ══════════════════════════════════════════════════════════════════════════════
// STORY.JS — La Trame v2
// ✓ Actes persistés en Firestore (visibles même vides)
// ✓ Upload + recadrage d'image canvas 4:3 (identique aux hauts-faits)
// ✓ Liens inter-missions (flèches SVG entre axes différents)
// ══════════════════════════════════════════════════════════════════════════════
import { loadCollection, addToCol, updateInCol, saveDoc, deleteFromCol, getDocData, getCachedCollection, useFullCollection } from '../data/firestore.js';
import { confirmDelete, tryDoc } from '../shared/crud.js';
import { navigate, _ensureFeatureCss } from '../core/navigation.js';
import { openModal, pushModal, popModal, closeModal, closeModalDirect, confirmModal } from '../shared/modal.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { STATE } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { _esc, _nl2br, foldText, plural } from '../shared/html.js';
import { chapterMarkup, bindChapter } from '../shared/chapter.js';
import { filterStory, storyDay, storyReading } from './story-reading.js';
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
  'Terminée':   { color:'#22c38e', border:'rgba(34,195,142,0.35)',  icon:'✓' },
  'En cours':   { color:'#4f8cff', border:'rgba(79,140,255,0.35)',  icon:'▶' },
  'Échouée':    { color:'#ff6b6b', border:'rgba(255,107,107,0.35)', icon:'✗' },
  'En attente': { color:'#666',    border:'rgba(128,128,128,0.25)', icon:'◷' },
};

// ── Helpers ───────────────────────────────────────────────────────────────────
function stCfg(item){ return STATUT_CFG[item.statut] || STATUT_CFG['En attente']; }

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
const STORY_PREFS_DEFAULT = { view: 'apercu', search: '', statut: '', playerScope: 'all', mapDensity: 1, mapX: null, listSort: { k: 'ch', d: 1 }, listGroup: 'none' };
function getStoryPrefs() {
  let p;
  try { p = { ...STORY_PREFS_DEFAULT, ...(JSON.parse(localStorage.getItem(STORY_PREFS_KEY)) || {}) }; }
  catch { p = { ...STORY_PREFS_DEFAULT }; }
  if (p.view === 'chronique') p.view = 'saga';   // vue Chronique retirée (handoff v2)
  if (!p.chapterLayout || !STORY_VIEWS.includes(p.view)) p.view = 'apercu';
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
  const safeView = STORY_VIEWS.includes(view) ? view : 'carte';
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
    `:${m.titre || ''}:${m.visibleJoueurs === false ? 0 : 1}:${(m.imageUrl || '').length}:${String(m.imageUrl || '').slice(-100)}:${m.description || ''}` +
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

// Avancement d'une mission : 100 si Terminée, 0 si Échouée, sinon moyenne des
// réussites des groupes, sinon 50 si En cours, sinon 0.
function itemProgress(item) {
  if (item.statut === 'Terminée') return 100;
  if (item.statut === 'Échouée')  return 0;
  const groupes = item.groupes || [];
  if (groupes.length) {
    const vals = groupes.map(g => parseInt(g.reussite)).filter(Number.isFinite);
    if (vals.length) return Math.round(vals.reduce((a,b)=>a+b,0) / vals.length);
  }
  return item.statut === 'En cours' ? 50 : 0;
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
  if (axe === '__none__') return Number.MAX_SAFE_INTEGER;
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

// ══════════════════════════════════════════════════════════════════════════════
// RENDU PRINCIPAL — orchestrateur conforme handoff STORY.md
// Bannière cinéma · Cockpit (anneau + minis + prochaine) · Acts · Controls · View
// ══════════════════════════════════════════════════════════════════════════════
let _selectedStoryId = '';
function _storyOverview(items, act) {
  const chapters = STORE.chapters;
  const entries = items.map(m => {
    const title = m.titre || 'Mission sans titre';
    const number = chapters.get(m.ordre || 0);
    return {
      id:m.id, title, number:_pad2(number),
      cover:{ title, caption:`${act} · Chapitre ${number}`, image:m.imageUrl },
      subtitle:[m.axe, m.statut || 'En attente', storyDay(m.date)].filter(Boolean).join(' · '),
      context:[m.lieu, storyDay(m.date)].filter(Boolean).join(' · '),
      groups:(m.groupes || []).map(group => group.nom).filter(Boolean),
      body:m.description || 'Le récit de cette mission n’est pas encore renseigné.',
      actions:`<button type="button" class="chapter-primary" data-action="openStoryDetail" data-id="${_esc(m.id)}">Voir la mission</button>
        ${isFeatureEnabled('vtt') ? '<button type="button" class="chapter-link" data-navigate="vtt">Ouvrir la table</button>' : ''}`,
    };
  });
  const selected = items.find(m => m.id === _selectedStoryId)
    || items.find(m => m.statut === 'En cours') || items.find(m => m.statut === 'En attente')
    || items[items.length - 1];
  return { entries, index:items.indexOf(selected) };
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
  const visibleItems = items.filter(i => STATE.isAdmin || i.visibleJoueurs !== false);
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
  const requested = mode === 'apercu' && requestedId && scopedItems.find(item => item.id === requestedId);
  if (requested) {
    _selectedStoryId = requested.id;
    route.acte = requested.acte || 'Acte I';
    setStoryPrefs({ view: 'apercu', search: '', statut: '' });
    prefs = getStoryPrefs();
  } else if (route.view) {
    setStoryPrefs({ view: route.view });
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

  STORE.acteItems = acteItems;
  STORE.chapters = _chMap(reading.filter(i => (i.acte || 'Acte I') === activeActe));

  // Palette d'axes : à partir de TOUS les items de l'acte (pas seulement filtrés)
  acteItems.forEach(i => { if (i.axe) axeColor(i.axe); });
  const axes = Object.keys(STORE.axeMap);

  // Reste-t-il d'anciens groupes (story.groupes) non migrés vers les quêtes ?
  const _legacyGroups = STATE.isAdmin && items.some(i => Array.isArray(i.groupes) && i.groupes.length && !i.groupesMigrated);

  // Statistiques de cockpit
  const counts = { total: acteItems.length, term: 0, cours: 0, attente: 0, echec: 0 };
  acteItems.forEach(i => {
    const s = i.statut || 'En attente';
    if (s === 'Terminée') counts.term++;
    else if (s === 'En cours') counts.cours++;
    else if (s === 'Échouée') counts.echec++;
    else counts.attente++;
  });
  const focused = document.activeElement;
  const selection = focused?.id === 'st-search' ? [focused.selectionStart, focused.selectionEnd] : null;
  content.innerHTML = `
  <div class="trame-root" data-story-view="${prefs.view}">

    <!-- ── EN-TÊTE COLLANT : marque · scope · actions · actes en onglets ── -->
    <div class="top"><div class="top-in">
      <div class="top-row">

        ${!STATE.isAdmin ? `<div class="scope" role="group" aria-label="Missions affichées">
          <button type="button" class="${!personalScope ? 'on' : ''}" data-action="_stSetPlayerScope" data-scope="all" aria-pressed="${!personalScope}">Toute la trame</button>
          <button type="button" class="${personalScope ? 'on' : ''}" data-action="_stSetPlayerScope" data-scope="mine" aria-pressed="${personalScope}">Mes missions <em>${playerMissionIds.size}</em></button>
        </div>` : ''}
        ${STATE.isAdmin && axes.length ? `<button type="button" class="pill" data-action="openAxeOrder" title="Personnaliser les couleurs et l'ordre des axes narratifs">Axes</button>` : ''}
        ${_legacyGroups ? `<button type="button" class="pill" data-action="_stMigrateGroups" title="Convertir les anciens groupes (membres) en groupes rejoignables">⟳ Migrer</button>` : ''}
        ${STATE.isAdmin ? `<button type="button" class="pill primary" data-action="openStoryModal">＋ Nouvelle mission</button>` : ''}
      </div>
      <div class="tabs" role="tablist" aria-label="Actes">
        ${allActes.map(acte => {
          const active = acte === activeActe;
          const n = scopedItems.filter(i => (i.acte || 'Acte I') === acte).length;
          // data-acte + délégation : robuste aux apostrophes / guillemets dans le nom
          return `<button type="button" class="tab ${active ? 'active' : ''}" role="tab" aria-selected="${active}"
            data-acte="${_esc(acte)}" data-action="_stSwitchActe" data-nav-page="story" data-nav-sub="${_storyRouteSub(prefs.view, acte)}">${_esc(acte)}<span class="tab-badge">${n}</span></button>`;
        }).join('')}
        ${STATE.isAdmin ? `<button type="button" class="tab-new" data-action="openNewActeModal">＋ Acte</button>` : ''}
      </div>
    </div></div>

    <div class="wrap">

      <!-- ── CONTRÔLES : recherche · statut · vues ── -->
      <div class="controls">
        <div class="search">
          <svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-search"/></svg>
          <input type="text" id="st-search" placeholder="Mission, axe, lieu, groupe…"
            value="${_esc(prefs.search)}" data-input="_stOnSearch" aria-label="Rechercher une mission">
          <button type="button" class="search-clear" data-action="_stSetFilter" data-key="search" data-val="" title="Effacer" aria-label="Effacer la recherche" hidden>×</button>
        </div>
        <select class="statut-select" data-change="_stSetStatut" aria-label="Filtrer par statut">
          <option value="">Tous les statuts</option>
          ${Object.keys(STATUT_CFG).map(s => `<option value="${s}" ${prefs.statut===s?'selected':''}>${STATUT_CFG[s].icon} ${s}</option>`).join('')}
        </select>
        <span class="count" role="status"></span>
        <div class="views" role="group" aria-label="Mode d'affichage de la trame">
          <button type="button" aria-pressed="${prefs.view==='apercu'}" class="${prefs.view==='apercu'?'on':''}" data-action="_stSetView" data-view="apercu" data-nav-page="story" data-nav-sub="${_storyRouteSub('apercu', activeActe)}" role="tab" aria-selected="${prefs.view === 'apercu'}">Aperçu</button>
          <button type="button" aria-pressed="${prefs.view==='carte'}" class="${prefs.view==='carte'?'on':''}" data-action="_stSetView" data-view="carte" data-nav-page="story" data-nav-sub="${_storyRouteSub('carte', activeActe)}" role="tab" aria-selected="${prefs.view === 'carte'}">Carte</button>
          <button type="button" aria-pressed="${prefs.view==='saga'}" class="${prefs.view==='saga'?'on':''}" data-action="_stSetView" data-view="saga" data-nav-page="story" data-nav-sub="${_storyRouteSub('saga', activeActe)}" role="tab" aria-selected="${prefs.view === 'saga'}">Saga</button>
          <button type="button" aria-pressed="${prefs.view==='list'}" class="${prefs.view==='list'?'on':''}" data-action="_stSetView" data-view="list" data-nav-page="story" data-nav-sub="${_storyRouteSub('list', activeActe)}" role="tab" aria-selected="${prefs.view === 'list'}">Liste</button>
        </div>
      </div>

      <!-- ── CONTENU ── -->
      ${prefs.view === 'apercu' ? '' : _actSummary(acteItems, counts)}
      <div id="st-body"></div>
    </div>
  </div>
  `;

  _paintStoryResults();
  const active = content.querySelector('.trame-root .tab.active');
  _revealActTab(active);
  if (selection) {
    const field = content.querySelector('#st-search');
    field.focus({ preventScroll:true });
    field.setSelectionRange(...selection);
  } else if (focused?.matches('[data-action="_stSwitchActe"]')) {
    active?.focus({ preventScroll:true });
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
  const { acteItems, storyActe:activeActe } = STORE;
  const prefs = getStoryPrefs();
  const personalScope = !STATE.isAdmin && prefs.playerScope === 'mine';
  const filteredItems = filterStory(acteItems, prefs);
  const preview = prefs.view === 'apercu' ? _storyOverview(filteredItems, activeActe) : null;
  const root = target.closest('.trame-root');
  const input = root.querySelector('#st-search');
  if (input.value !== prefs.search) input.value = prefs.search;
  root.querySelector('.search-clear').hidden = !prefs.search;
  root.querySelector('.statut-select').value = prefs.statut;
  root.querySelector('.count').textContent = plural(filteredItems.length, 'mission');
  target.innerHTML = `${filteredItems.length === 0 ? `
  <div class="empty">
    <b>${prefs.search.trim() || prefs.statut
      ? 'Aucune mission ne correspond aux filtres.'
      : personalScope
        ? "Tu n'as participé à aucune mission de cet acte."
        : `Aucune mission pour ${_esc(activeActe)}.`}</b>
    ${prefs.search.trim() || prefs.statut
      ? `<button type="button" class="pill" data-action="_stResetFilters">↺ Réinitialiser</button>`
      : (STATE.isAdmin ? `<button type="button" class="pill primary" data-action="openStoryModal">＋ Ajouter la première</button>` : '')}
  </div>` :
  (() => {
    // Wrap chaque vue : si UNE mission corrompue plante le renderer, on
    // affiche un message clair plutôt qu'une "Erreur de chargement" globale.
    if (preview) return chapterMarkup(preview.entries, preview.index);
    const view = prefs.view || 'carte';
    const fn = view === 'saga' ? _renderSagaView
             : view === 'list' ? _renderListView
             : _renderMapView;
    try {
      return fn(filteredItems);
    } catch (err) {
      console.error('[story] vue', view, 'a planté :', err, filteredItems);
      return `<div class="empty">
        <div class="empty-ico">!</div>
        <b>Impossible d'afficher cette vue</b>
        <p style="font-size:.82rem;color:var(--text-dim);max-width:380px;margin:0 auto;line-height:1.5">
          Une mission de <b>${_esc(activeActe)}</b> contient des données invalides.
          Essaie une autre vue ou contacte le MJ.
        </p>
        <p style="font-size:.7rem;color:var(--text-dim);opacity:.6;margin-top:.25rem;font-family:monospace">${_esc(err?.message || String(err))}</p>
        <div style="display:flex;gap:.4rem;justify-content:center;margin-top:.5rem;flex-wrap:wrap">
          <button type="button" class="pill" data-action="_stSetView" data-view="list">Vue Liste</button>
          <button type="button" class="pill" data-action="_stResetFilters">↺ Réinitialiser filtres</button>
        </div>
      </div>`;
    }
  })()
  }`;
  if (!filteredItems.length || !target.firstElementChild) return;
  const view = target.firstElementChild;
  if (preview) {
    bindChapter(target.querySelector('.campaign-chapter'), preview.entries, id => { _selectedStoryId = id; });
    return;
  }
  const _initView = prefs.view === 'saga' ? _initSaga : prefs.view === 'list' ? _initList : _initMapInteractions;
  requestAnimationFrame(() => { if (view.isConnected) _initView(); });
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
function _stResetFilters() { setStoryPrefs({ search:'', statut:'' }); _paintStoryResults(); }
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

// Une seule mission de référence, sans répéter la même destination à droite.
function _actSummary(items, counts) {
  if (!items.length) return '';
  const ordered = [...items].sort((a,b) => (a.ordre||0)-(b.ordre||0));
  const lead = ordered.find(m => m.statut === 'En cours')
    || ordered.find(m => !m.statut || m.statut === 'En attente')
    || ordered.at(-1);
  const meta = [lead.statut || 'En attente', lead.lieu, storyDay(lead.date)].filter(Boolean);
  return `<section class="story-current" aria-label="Progression de l’acte">
    <button type="button" class="story-lead" data-action="openStoryDetail" data-id="${_esc(lead.id)}">
      ${lead.imageUrl ? `<img src="${_esc(lead.imageUrl)}" alt="">` : ''}
      <span><strong>${_esc(lead.titre || 'Mission sans titre')}</strong><small>${_esc(meta.join(' · '))}</small></span>
      <svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-chevron"/></svg>
    </button>
    <div class="story-progress">
      <b>${counts.term} / ${counts.total} réussies</b>
      <span>${counts.cours} en cours · ${counts.attente} à venir${counts.echec ? ` · ${counts.echec} en échec` : ''}</span>
      <progress value="${counts.term}" max="${counts.total}" aria-label="Missions réussies"></progress>
    </div>
  </section>`;
}

// ══════════════════════════════════════════════════════════════════════════════
// VUE CARTE v2 — Plan de métro lisible (handoff TrameCarte)
// • Rendu 1:1 : le conteneur défile nativement ; le zoom change l'espacement des
//   colonnes (densité), jamais la taille du texte.
// • HTML + SVG : le SVG ne trace que les lignes d'axe et les correspondances ;
//   stations, étiquettes, règle des chapitres et noms d'axes sont en HTML.
// • En-têtes collants (chapitres en haut + axes à gauche), colonne « En jeu ».
// ══════════════════════════════════════════════════════════════════════════════
const TM = { TOP: 44, BOT: 74, ROW: 100, R: 14, BASE_COL: 184 };
const TM_DENS = [0.7, 0.85, 1, 1.2, 1.45];
let TM_POS = {}, TM_LINKS = [], TM_KEEP = null;

// Statut → clé courte de rendu.
const _tmKey = m => ({ 'Terminée':'done', 'En cours':'live', 'Échouée':'fail' })[m.statut] || 'todo';

// Ids des personnages POSSÉDÉS par le joueur connecté (pastille « Toi »).
// On n'utilise pas getMyCharacters : il inclut les `controlDelegates` (le MJ qui
// peut piloter les jetons des joueurs), ce qui marquerait à tort « Toi » sur les
// missions des autres. La propriété « Toi » = possession réelle (c.uid === uid).
function _tmMyCharIds() {
  const uid = STATE.user?.uid || '';
  if (!uid) return new Set();
  const chars = getCachedCollection('characters') || STATE.characters || [];
  return new Set(chars.filter(c => c?.uid === uid).map(c => c.id).filter(Boolean));
}
// Participants d'une mission → [{ id, nom, me }] (chaînes = charId, ou objets).
function _tmParticipants(m, myIds, charById) {
  const uid = STATE.user?.uid || '';
  return (Array.isArray(m.participants) ? m.participants : []).map(p => {
    const id = typeof p === 'string' ? p : (p?.charId || p?.id || '');
    const pUid = typeof p === 'object' ? p?.uid : '';
    const nom = (typeof p === 'object' && (p?.nom || p?.name)) || charById.get(id)?.nom || id;
    return { id, nom, me: (id && myIds.has(id)) || (uid && pUid === uid) };
  }).filter(p => p.id || p.nom);
}
// La mission concerne-t-elle un personnage du joueur connecté ?
const _tmMine = (m, myIds) => {
  const uid = STATE.user?.uid || '';
  return (Array.isArray(m.participants) ? m.participants : []).some(p => {
    const id = typeof p === 'string' ? p : (p?.charId || p?.id || '');
    const pUid = typeof p === 'object' ? p?.uid : '';
    return (id && myIds.has(id)) || (uid && pUid === uid);
  });
};

function _renderMapView(missions) {
  STORE.mapItemsCache = missions;
  const prefs = getStoryPrefs();
  const d = prefs.mapDensity || 1, COL = Math.round(TM.BASE_COL * d);
  const myIds = _tmMyCharIds();

  // 1) Grouper par axe, trier par ordre puis date.
  const byAxe = new Map();
  missions.forEach(m => { const k = m.axe || '__none__'; if (!byAxe.has(k)) byAxe.set(k, []); byAxe.get(k).push(m); });
  byAxe.forEach(l => l.sort((a, b) => (a.ordre||0) - (b.ordre||0) || (a.date||'').localeCompare(b.date||'')));

  // 2) Colonnes = valeurs distinctes d'ordre, tous axes confondus.
  const ordres = [...new Set(missions.map(m => m.ordre||0))].sort((a,b) => a-b);
  if (!ordres.length) ordres.push(0);
  const o2c = new Map(ordres.map((o,i) => [o,i]));

  // 3) Une rangée par axe ; empilement si plusieurs missions au même chapitre.
  let y = 0;
  const lanes = [...byAxe.entries()].sort((A,B) => _axeRank(A[0]) - _axeRank(B[0])).map(([axe, list], i) => {
    const byCol = new Map();
    list.forEach(m => { const c = o2c.get(m.ordre||0) ?? 0; if (!byCol.has(c)) byCol.set(c, []); byCol.get(c).push(m); });
    const maxSubs = Math.max(1, ...[...byCol.values()].map(a => a.length));
    const h = TM.TOP + (maxSubs-1)*TM.ROW + TM.BOT;
    const l = { i, axe, list, byCol, cols:[...byCol.keys()].sort((a,b)=>a-b), top:y, y0:y+TM.TOP, h,
      color: axe === '__none__' ? 'var(--text-muted)' : axeColor(axe),
      label: axe === '__none__' ? 'Hors axe' : axe,
      done: list.filter(m => m.statut === 'Terminée').length };
    y += h;
    return l;
  });
  const H = y, W = ordres.length*COL + 24;

  // 4) Position de chaque station.
  TM_POS = {};
  lanes.forEach(l => l.byCol.forEach((subs, c) => subs.forEach((m, s) => {
    TM_POS[m.id] = { x: c*COL + COL/2, y: l.y0 + s*TM.ROW, lane: l.i, col: c, sub: s };
  })));

  // Colonne « En jeu » = la plus à droite contenant une mission En cours.
  let nowCol = -1;
  missions.forEach(m => { if (m.statut === 'En cours' && TM_POS[m.id]) nowCol = Math.max(nowCol, TM_POS[m.id].col); });

  // 5) Lignes d'axe : plein jusqu'aux stations jouées, pointillé vers les à-venir.
  const seg = (dPath, m, lane) => `<path class="tm-ln ${_tmKey(m)==='todo'?'fut':'run'}" data-lane="${lane}" style="--axe:${lanes[lane].color}" d="${dPath}"/>`;
  const linesSvg = lanes.map(l => {
    const out = [];
    l.cols.forEach((c, idx) => {
      const subs = l.byCol.get(c), x = c*COL + COL/2;
      if (idx > 0) {
        const xp = l.cols[idx-1]*COL + COL/2;
        out.push(seg(`M${xp} ${l.y0}L${x} ${l.y0}`, subs[0], l.i));
      }
      subs.slice(1).forEach((m, k) => {
        const yk = l.y0 + (k+1)*TM.ROW;
        const prev = idx > 0 ? l.cols[idx-1]*COL + COL/2 : null;
        const next = idx < l.cols.length-1 ? l.cols[idx+1]*COL + COL/2 : null;
        if (prev === null) out.push(seg(`M${x} ${l.y0}L${x} ${yk}`, m, l.i));
        else out.push(seg(`M${prev} ${l.y0}C${prev+(x-prev)*.55} ${l.y0} ${x-(x-prev)*.55} ${yk} ${x} ${yk}`, m, l.i));
        if (next !== null) out.push(seg(`M${x} ${yk}C${x+(next-x)*.45} ${yk} ${next-(next-x)*.55} ${l.y0} ${next} ${l.y0}`, l.byCol.get(l.cols[idx+1])[0], l.i));
      });
    });
    return out.join('');
  }).join('');

  // 6) Correspondances (liens) — hors enchaînement direct sur la même ligne.
  TM_LINKS = [];
  const R = TM.R;
  const linksSvg = missions.flatMap(m => (m.liens||[]).map(tid => {
    const a = TM_POS[m.id], b = TM_POS[tid];
    if (!a || !b) return '';
    const lane = lanes[a.lane];
    if (a.lane === b.lane && a.sub === 0 && b.sub === 0 && Math.abs(lane.cols.indexOf(a.col) - lane.cols.indexOf(b.col)) === 1) return '';
    TM_LINKS.push([m.id, tid]);
    let dPath;
    if (Math.abs(a.x-b.x) < 4) {
      const s = Math.sign(b.y-a.y) || 1, fy = a.y + s*(R+4), ty = b.y - s*(R+9), bow = COL*.3;
      dPath = `M${a.x+R*.7} ${fy}C${a.x+bow} ${fy+s*20} ${b.x+bow} ${ty-s*20} ${b.x+R*.7} ${ty}`;
    } else {
      const s = Math.sign(b.x-a.x), fx = a.x + s*(R+4), tx = b.x - s*(R+9), mid = (fx+tx)/2;
      dPath = `M${fx} ${a.y}C${mid} ${a.y} ${mid} ${b.y} ${tx} ${b.y}`;
    }
    return `<path class="tm-lk" data-a="${_esc(m.id)}" data-b="${_esc(tid)}" d="${dPath}" marker-end="url(#tmArrow)"/>`;
  })).join('');

  // 7) Règle des chapitres (sticky top).
  const ruler = ordres.map((o, c) => {
    const date = missions.find(m => TM_POS[m.id]?.col === c && m.date)?.date || '';
    return `<div class="tm-rc${c===nowCol?' now':''}" style="left:${c*COL}px;width:${COL}px">
      <b>Ch. ${_pad2(STORE.chapters.get(ordres[c]))}</b>${c===nowCol ? '<em>En jeu</em>' : date ? `<span>${_esc(storyDay(date))}</span>` : ''}</div>`;
  }).join('');

  // 8) Colonne des axes (sticky left).
  const laneLabels = lanes.map(l => `<div class="tm-lane" data-lane="${l.i}" style="height:${l.h}px;--axe:${l.color}">
      <div class="tm-lane-h"><i></i><b title="${_esc(l.label)}">${_esc(l.label)}</b></div>
      <div class="tm-pips">${l.list.map(m => `<span class="p-${_tmKey(m)}" title="${_esc(m.titre||'')}"></span>`).join('')}</div>
      <small>${l.done} / ${l.list.length} terminée${l.done>1?'s':''}</small>
    </div>`).join('');

  const bands = lanes.map(l => `<div class="tm-band" style="top:${l.top}px;height:${l.h}px"></div>`).join('');

  // 9) Stations (bouton HTML centré sur la position).
  const stations = missions.map(m => {
    const p = TM_POS[m.id]; if (!p) return '';
    const k = _tmKey(m), l = lanes[p.lane];
    const mine = _tmMine(m, myIds);
    const arc = k === 'live' ? `<svg class="tm-arc" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="21"/><circle cx="24" cy="24" r="21" pathLength="100" stroke-dasharray="${itemProgress(m)} 100"/></svg>` : '';
    return `<button type="button" class="tm-st k-${k}${m.type==='event'?' ev':''}${mine?' me':''}" data-id="${_esc(m.id)}" data-lane="${p.lane}" style="left:${p.x}px;top:${p.y}px;--axe:${l.color}" aria-label="${_esc(m.titre||'Sans titre')} — ${_esc(m.statut||'En attente')}">
      <span class="tm-dot">${arc}<i>${k==='done'?'✓':k==='fail'?'✕':''}</i></span>
      <span class="tm-lab" style="width:${COL-22}px"><b>${_esc(m.titre||'Sans titre')}</b>${m.date?`<small>${_esc(storyDay(m.date))}</small>`:''}</span>
    </button>`;
  }).join('');

  const zi = TM_DENS.indexOf(d);
  return `<div class="tm" style="--col:${COL}px">
    <div class="tm-bar">
      <div class="tm-zoom">
        <button type="button" data-tmz="-1" title="Resserrer" ${zi===0?'disabled':''}>−</button>
        <span>${Math.round(d*100)}%</span>
        <button type="button" data-tmz="1" title="Espacer" ${zi===TM_DENS.length-1?'disabled':''}>+</button>
      </div>
      <button type="button" class="tm-btn" data-tmfit>Ajuster</button>
      ${nowCol >= 0 ? `<button type="button" class="tm-btn" data-tmnow>Aller à l'en-jeu</button>` : ''}
      <span class="tm-sp"></span>
      <div class="tm-legend">
        <span><i class="lg k-done"></i>Terminée</span>
        <span><i class="lg k-live"></i>En cours</span>
        <span><i class="lg k-fail"></i>Échouée</span>
        <span><i class="lg k-todo"></i>À venir</span>
        <span><i class="lg ev"></i>Événement</span>
        <span><i class="lg me"></i>Toi</span>
        <span><i class="lg lk"></i>Correspondance</span>
      </div>
    </div>
    <div class="tm-vp" tabindex="-1">
      <div class="tm-grid" style="grid-template-columns:var(--lw) minmax(${W}px,1fr)">
        <div class="tm-corner">Axes <span>→ Chapitres</span></div>
        <div class="tm-ruler">${ruler}</div>
        <div class="tm-lanes">${laneLabels}</div>
        <div class="tm-track" style="height:${H}px">
          ${bands}
          ${nowCol >= 0 ? `<div class="tm-now" style="left:${nowCol*COL}px;width:${COL}px"></div>` : ''}
          <svg class="tm-svg" width="${W}" height="${H}" aria-hidden="true">
            <defs><marker id="tmArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M1 1L9 5L1 9" fill="none" stroke="context-stroke" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></marker></defs>
            ${linesSvg}${linksSvg}
          </svg>
          ${stations}
        </div>
      </div>
    </div>
    <div class="tm-card" hidden></div>
  </div>`;
}

// Interactions carte : densité (boutons / Ctrl+molette), glisser-déplacer,
// survol/focus (met en évidence la ligne + ses liens, affiche la fiche), clavier
// (flèches entre stations), clic → openStoryDetail. Densité et position de
// défilement persistées dans les prefs (mapDensity / mapX).
function _initMapInteractions() {
  const root = document.querySelector('.tm'); if (!root) return;
  const vp = root.querySelector('.tm-vp'), card = root.querySelector('.tm-card');
  const missions = STORE.mapItemsCache || [];
  const myIds = _tmMyCharIds();
  const charById = new Map((getCachedCollection('characters') || STATE.characters || []).map(c => [c.id, c]));
  const lw = () => root.querySelector('.tm-lanes').offsetWidth;
  const COL = Math.round(TM.BASE_COL * (getStoryPrefs().mapDensity || 1));
  const nowEl = root.querySelector('.tm-now');
  const centerNow = smooth => { if (nowEl) vp.scrollTo({ left: nowEl.offsetLeft + COL/2 - (vp.clientWidth - lw())/2, behavior: smooth ? 'smooth' : 'auto' }); };

  // Position initiale : conservée après un changement de densité, sinon mapX,
  // sinon centrée sur la colonne « En jeu ».
  if (TM_KEEP) { vp.scrollLeft = TM_KEEP.ratio * (vp.scrollWidth - vp.clientWidth); vp.scrollTop = TM_KEEP.top; TM_KEEP = null; }
  else if (getStoryPrefs().mapX != null) vp.scrollLeft = getStoryPrefs().mapX;
  else centerNow(false);
  let st; vp.addEventListener('scroll', () => { clearTimeout(st); st = setTimeout(() => setStoryPrefs({ mapX: vp.scrollLeft }), 200); hideCard(); });

  const rerender = dens => {
    const max = vp.scrollWidth - vp.clientWidth;
    TM_KEEP = { ratio: max > 0 ? vp.scrollLeft/max : 0, top: vp.scrollTop };
    setStoryPrefs({ mapDensity: dens });
    root.outerHTML = _renderMapView(missions);
    _initMapInteractions();
  };
  const step = dir => {
    const cur = getStoryPrefs().mapDensity || 1;
    const i = TM_DENS.indexOf(cur);
    const n = Math.max(0, Math.min(TM_DENS.length-1, (i < 0 ? 2 : i) + dir));
    if (TM_DENS[n] !== cur) rerender(TM_DENS[n]);
  };
  root.querySelectorAll('[data-tmz]').forEach(b => b.onclick = () => step(+b.dataset.tmz));
  const fit = root.querySelector('[data-tmfit]');
  if (fit) fit.onclick = () => {
    const cols = root.querySelectorAll('.tm-rc').length || 1;
    const ideal = (vp.clientWidth - lw() - 24) / (cols*TM.BASE_COL);
    const best = TM_DENS.reduce((a,b) => (b <= ideal && b > a) ? b : a, TM_DENS[0]);
    rerender(best);
  };
  const nowBtn = root.querySelector('[data-tmnow]');
  if (nowBtn) nowBtn.onclick = () => centerNow(true);

  vp.addEventListener('wheel', e => { if (!e.ctrlKey) return; e.preventDefault(); step(e.deltaY < 0 ? 1 : -1); }, { passive:false });

  // Glisser pour se déplacer (souris) ; le tactile garde le défilement natif.
  let drag = null;
  vp.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || e.target.closest('.tm-st,.tm-lane,.tm-ruler,.tm-corner')) return;
    drag = { x:e.clientX, y:e.clientY, l:vp.scrollLeft, t:vp.scrollTop };
    vp.classList.add('grab'); vp.setPointerCapture(e.pointerId);
  });
  vp.addEventListener('pointermove', e => { if (!drag) return; vp.scrollLeft = drag.l-(e.clientX-drag.x); vp.scrollTop = drag.t-(e.clientY-drag.y); });
  const end = () => { drag = null; vp.classList.remove('grab'); };
  vp.addEventListener('pointerup', end); vp.addEventListener('pointercancel', end);

  // Mise en évidence : la ligne survolée + ses correspondances.
  const clear = () => { root.classList.remove('hl'); root.querySelectorAll('.on').forEach(el => el.classList.remove('on')); };
  const hlLane = lane => {
    root.classList.add('hl');
    root.querySelectorAll('[data-lane]').forEach(el => el.classList.toggle('on', +el.dataset.lane === lane));
    root.querySelectorAll('.tm-lk').forEach(el => el.classList.toggle('on', TM_POS[el.dataset.a]?.lane === lane || TM_POS[el.dataset.b]?.lane === lane));
  };
  const hlStation = id => {
    const p = TM_POS[id]; if (!p) return;
    const linked = new Set([id]);
    TM_LINKS.forEach(([a,b]) => { if (a === id) linked.add(b); if (b === id) linked.add(a); });
    root.classList.add('hl');
    root.querySelectorAll('[data-lane]').forEach(el => el.classList.toggle('on', +el.dataset.lane === p.lane || linked.has(el.dataset.id)));
    root.querySelectorAll('.tm-lk').forEach(el => el.classList.toggle('on', el.dataset.a === id || el.dataset.b === id));
  };

  function hideCard(){ card.hidden = true; }
  function showCard(el){
    const m = missions.find(x => x.id === el.dataset.id); if (!m) return;
    const s = stCfg(m), prog = itemProgress(m), gs = m.groupes || [];
    const parts = _tmParticipants(m, myIds, charById);
    const axeCol = m.axe ? axeColor(m.axe) : 'var(--text-muted)';
    card.innerHTML = `
      <div class="tc-axe" style="--axe:${axeCol}"><i></i>${_esc(m.axe||'Hors axe')}${m.type==='event'?' · Événement':''}</div>
      <div class="tc-t">${_esc(m.titre||'Sans titre')}</div>
      <div class="tc-m"><span style="color:${s.color}">${s.icon} ${_esc(m.statut||'En attente')}${m.statut==='En cours'?` · ${prog}%`:''}</span>${m.date?`<span>${_esc(storyDay(m.date))}</span>`:''}${m.lieu?`<span>${_esc(m.lieu)}</span>`:''}</div>
      ${gs.length ? `<div class="tc-g">${gs.map(g => { const v = parseInt(g.reussite); return `<div><span>${_esc(g.nom||'Groupe')}</span><em><i style="width:${isNaN(v)?0:Math.max(0,Math.min(100,v))}%"></i></em><b>${isNaN(v)?'—':v+'%'}</b></div>`; }).join('')}</div>` : ''}
      ${parts.length ? `<div class="tc-p">${parts.map(p => `<span class="${p.me?'me':''}">${_esc(p.nom)}</span>`).join('')}</div>` : ''}
      <div class="tc-h">Clique pour ouvrir la mission</div>`;
    card.hidden = false;
    const rr = root.getBoundingClientRect(), dr = el.querySelector('.tm-dot').getBoundingClientRect();
    const cw = card.offsetWidth, ch = card.offsetHeight;
    let left = dr.right - rr.left + 14;
    if (left + cw > rr.width - 8) left = dr.left - rr.left - cw - 14;
    let top = dr.top - rr.top - 12;
    top = Math.max(8, Math.min(top, rr.height - ch - 8));
    card.style.left = Math.max(8, left) + 'px'; card.style.top = top + 'px';
  }

  const stations = [...root.querySelectorAll('.tm-st')];
  const ensureVisible = el => {
    const p = TM_POS[el.dataset.id]; if (!p) return;
    const left = vp.scrollLeft, w = vp.clientWidth - lw();
    if (p.x - COL/2 < left) vp.scrollLeft = p.x - COL/2;
    else if (p.x + COL/2 > left + w) vp.scrollLeft = p.x + COL/2 - w;
  };
  stations.forEach(el => {
    el.onclick = () => { hideCard(); openStoryDetail(el.dataset.id); };
    el.addEventListener('pointerenter', () => { hlStation(el.dataset.id); showCard(el); });
    el.addEventListener('pointerleave', () => { clear(); hideCard(); });
    el.addEventListener('focus', () => { ensureVisible(el); hlStation(el.dataset.id); requestAnimationFrame(() => showCard(el)); });
    el.addEventListener('blur', () => { clear(); hideCard(); });
    el.addEventListener('keydown', e => {
      const dir = { ArrowRight:[1,0], ArrowLeft:[-1,0], ArrowDown:[0,1], ArrowUp:[0,-1] }[e.key];
      if (!dir) return;
      e.preventDefault();
      const c = TM_POS[el.dataset.id];
      const cand = stations.map(s => ({ s, p:TM_POS[s.dataset.id] })).filter(({p}) =>
        dir[0] ? (p.lane === c.lane && Math.sign(p.x-c.x) === dir[0]) : Math.sign(p.y-c.y) === dir[1]);
      const best = cand.sort((A,B) => {
        const da = dir[0] ? Math.abs(A.p.x-c.x)*2 + Math.abs(A.p.y-c.y) : Math.abs(A.p.y-c.y) + Math.abs(A.p.x-c.x)*1.5;
        const db = dir[0] ? Math.abs(B.p.x-c.x)*2 + Math.abs(B.p.y-c.y) : Math.abs(B.p.y-c.y) + Math.abs(B.p.x-c.x)*1.5;
        return da - db;
      })[0];
      if (best) best.s.focus();
    });
  });
  root.querySelectorAll('.tm-lane').forEach(el => {
    el.addEventListener('pointerenter', () => hlLane(+el.dataset.lane));
    el.addEventListener('pointerleave', clear);
  });
}

// ══════════════════════════════════════════════════════════════════════════════
// VUES SAGA & LISTE v2 (handoff Trame v2 — Chronique retirée)
// Mêmes données filtrées que la Carte, numérotation de chapitres commune (_chMap).
// ══════════════════════════════════════════════════════════════════════════════

// Numérotation commune aux 3 vues : une valeur d'`ordre` = un chapitre.
function _chMap(missions) {
  const o = [...new Set(missions.map(m => m.ordre || 0))].sort((a, b) => a - b);
  return new Map(o.map((x, i) => [x, i + 1]));
}
// Regroupe par axe (triés par rang), missions triées par ordre puis date.
function _axeLanes(missions) {
  const by = new Map();
  missions.forEach(m => { const k = m.axe || '__none__'; if (!by.has(k)) by.set(k, []); by.get(k).push(m); });
  return [...by.entries()].sort((A, B) => _axeRank(A[0]) - _axeRank(B[0])).map(([key, list]) => {
    list.sort((a, b) => (a.ordre || 0) - (b.ordre || 0) || (a.date || '').localeCompare(b.date || ''));
    return { key, list,
      color: key === '__none__' ? 'var(--text-muted)' : axeColor(key),
      label: key === '__none__' ? 'Hors axe' : key,
      done: list.filter(m => m.statut === 'Terminée').length };
  });
}
const _cover = (m, n) => m.imageUrl ? `<img src="${_esc(m.imageUrl)}" alt="" loading="lazy">` : `<span class="sg-cov-n">${_pad2(n)}</span>`;
function _charByIdMap() {
  return new Map((getCachedCollection('characters') || STATE.characters || []).map(c => [c.id, c]));
}
// Avatars empilés (max N) + « +n ».
function _tvAvatars(parts, max) {
  const list = Array.isArray(parts) ? parts : [];
  const shown = list.slice(0, max).map(p => characterAvatarHtml(p, { tag: 'span', className: 'av', border: 'none', background: 'transparent' })).join('');
  return shown + (list.length > max ? `<span class="av more">+${list.length - max}</span>` : '');
}
// Participants → [{ entry, nom, me }] (chaînes = charId, ou objets).
function _tvParts(m, myIds, charById) {
  const uid = STATE.user?.uid || '';
  return (Array.isArray(m.participants) ? m.participants : []).filter(p => p != null).map(p => {
    const id = typeof p === 'string' ? p : (p?.charId || p?.id || '');
    const pUid = typeof p === 'object' ? p?.uid : '';
    const nom = (typeof p === 'object' && (p?.nom || p?.name)) || charById.get(id)?.nom || id;
    return { entry: p, nom, me: (id && myIds.has(id)) || (uid && pUid === uid) };
  });
}

// ─── SAGA ──────────────────────────────────────────────────────────────────
const _SAGA_OPEN = {};
let _SAGA_LAST = [], _sgEscBound = false;

function _renderSagaView(missions) {
  _SAGA_LAST = missions;
  const ch = STORE.chapters;
  return `<div class="sg">${_axeLanes(missions).map(l => _sgSection(l, ch)).join('')}</div>`;
}

function _sgSection(l, ch) {
  const open = l.list.find(m => m.id === _SAGA_OPEN[l.key]);
  const pct = l.list.length ? Math.round(l.done / l.list.length * 100) : 0;
  const myIds = _tmMyCharIds(), charById = _charByIdMap();
  // Missions à venir sans illustration : compactes et empilées par 3 dans une
  // même colonne. Une mission illustrée garde une vraie carte, même si elle
  // n'a pas encore été jouée, afin que sa couverture reste visible en Saga.
  const items = []; let stack = null;
  l.list.forEach(m => {
    if (_tmKey(m) === 'todo' && !m.imageUrl) {
      if (!stack || stack.length === 3) { stack = []; items.push(stack); }
      stack.push(m);
    } else { stack = null; items.push(m); }
  });
  return `<section class="sg-axe" data-axe="${_esc(l.key)}" style="--axe:${l.color}">
    <header class="sg-h">
      <i class="sg-sw"></i>
      <h2>${_esc(l.label)}</h2>
      <span class="sg-n">${l.done} / ${l.list.length} terminée${l.done > 1 ? 's' : ''}</span>
      <span class="sg-bar"><i style="width:${pct}%"></i></span>
      <div class="sg-nav"><button type="button" data-sgs="-1" aria-label="Défiler vers la gauche">‹</button><button type="button" data-sgs="1" aria-label="Défiler vers la droite">›</button></div>
    </header>
    <div class="sg-rail">${items.map(it => Array.isArray(it)
      ? `<div class="sg-later">${it.map(m => _sgCard(m, ch, open, myIds, charById)).join('')}</div>`
      : _sgCard(it, ch, open, myIds, charById)).join('')}</div>
    ${open ? _sgReader(open, l, ch, myIds, charById) : ''}
  </section>`;
}

function _sgCard(m, ch, open, myIds, charById) {
  const k = _tmKey(m), n = ch.get(m.ordre || 0), s = stCfg(m), on = open && open.id === m.id ? ' open' : '';
  const ev = m.type === 'event' ? ' · Événement' : '';
  if (k === 'todo' && !m.imageUrl) return `<button type="button" class="sg-c todo${on}" data-sg="${_esc(m.id)}" aria-expanded="${!!on}">
      <span class="sg-ch">Ch. ${_pad2(n)}${ev}</span><b>${_esc(m.titre || 'Sans titre')}</b>
    </button>`;
  const prog = itemProgress(m), mine = _tmMine(m, myIds);
  return `<button type="button" class="sg-c k-${k}${on}" data-sg="${_esc(m.id)}" style="--st:${s.color}" aria-expanded="${!!on}">
    <span class="sg-cov">${_cover(m, n)}
      <span class="sg-tag">${s.icon} ${_esc(m.statut || 'En attente')}${k === 'live' ? ` · ${prog}%` : ''}</span>
      ${mine ? '<span class="sg-me">Toi</span>' : ''}
      ${k === 'live' ? `<span class="sg-pr"><i style="width:${prog}%"></i></span>` : ''}
    </span>
    <span class="sg-body">
      <span class="sg-ch">Ch. ${_pad2(n)}${ev}</span>
      <b>${_esc(m.titre || 'Sans titre')}</b>
      <small>${[storyDay(m.date), m.lieu].filter(Boolean).map(_esc).join(' · ') || '&nbsp;'}</small>
      ${(m.participants || []).length ? `<span class="sg-av">${_tvAvatars(m.participants, 4)}</span>` : ''}
    </span>
  </button>`;
}

function _sgReader(m, l, ch, myIds, charById) {
  const i = l.list.indexOf(m), prev = l.list[i - 1], next = l.list[i + 1];
  const n = ch.get(m.ordre || 0), s = stCfg(m), gs = m.groupes || [], parts = _tvParts(m, myIds, charById);
  const meta = [storyDay(m.date), m.lieu].filter(Boolean).map(_esc);
  return `<article class="sg-rd" aria-label="${_esc(m.titre || 'Sans titre')}">
    <div class="sg-rd-cov">${_cover(m, n)}</div>
    <div class="sg-rd-main">
      <div class="sg-rd-eye"><span>Ch. ${_pad2(n)}${m.type === 'event' ? ' · Événement' : ''}</span><span style="color:${s.color}">${s.icon} ${_esc(m.statut || 'En attente')}${m.statut === 'En cours' ? ` · ${itemProgress(m)}%` : ''}</span>${meta.map(x => `<span>${x}</span>`).join('')}</div>
      <h3>${_esc(m.titre || 'Sans titre')}</h3>
      ${m.description ? `<p class="sg-rd-txt">${_nl2br(m.description)}</p>` : `<p class="sg-rd-txt empty">${_tmKey(m) === 'todo' ? 'Cette mission n’a pas encore été jouée.' : 'Pas encore de récit pour cette mission.'}</p>`}
      ${gs.length || parts.length ? `<div class="sg-rd-cols">
        ${gs.length ? `<div class="sg-rd-g"><h4>Groupes</h4>${gs.map(g => {
          const o = groupOutcome(g), v = parseInt(g.reussite);
          return `<div><span>${_esc(g.nom || 'Groupe')}</span><em><i style="width:${isNaN(v) ? 0 : Math.max(0, Math.min(100, v))}%;background:${o.color}"></i></em><b style="color:${o.color}">${isNaN(v) ? '—' : v + '%'}</b></div>`;
        }).join('')}</div>` : ''}
        ${parts.length ? `<div class="sg-rd-p"><h4>Ont participé</h4><div>${parts.map(p =>
          `<span class="sg-pp${p.me ? ' me' : ''}">${characterAvatarHtml(p.entry, { tag: 'span', className: 'av', border: 'none', background: 'transparent' })}${_esc(p.nom)}${p.me ? ' <em>toi</em>' : ''}</span>`).join('')}</div></div>` : ''}
      </div>` : ''}
    </div>
    <div class="sg-rd-act">
      <button type="button" class="sg-rd-x" data-sgclose aria-label="Replier">×</button>
      <span class="sg-sp"></span>
      <div class="sg-rd-step">
        <button type="button" data-sg="${prev ? _esc(prev.id) : ''}" ${prev ? '' : 'disabled'} title="${prev ? _esc(prev.titre || '') : ''}">‹ Précédente</button>
        <button type="button" data-sg="${next ? _esc(next.id) : ''}" ${next ? '' : 'disabled'} title="${next ? _esc(next.titre || '') : ''}">Suivante ›</button>
      </div>
      <button type="button" class="sg-rd-open" data-sgopen="${_esc(m.id)}">Ouvrir la fiche</button>
    </div>
  </article>`;
}

function _initSaga() {
  const root = document.querySelector('.sg'); if (!root) return;
  const ch = () => STORE.chapters;
  const placeRail = (sec, smooth) => {
    const rail = sec.querySelector('.sg-rail');
    const target = sec.querySelector('.sg-c.open') || sec.querySelector('.sg-c.k-live') || [...sec.querySelectorAll('.sg-c:not(.todo)')].pop();
    if (!target) return;
    const el = target.closest('.sg-later') || target;
    const left = el.offsetLeft, right = left + el.offsetWidth;
    if (smooth) {
      if (left < rail.scrollLeft) rail.scrollTo({ left: left - 24, behavior: 'smooth' });
      else if (right > rail.scrollLeft + rail.clientWidth) rail.scrollTo({ left: right - rail.clientWidth + 24, behavior: 'smooth' });
    } else rail.scrollLeft = Math.max(0, left - 232);
  };
  root.querySelectorAll('.sg-axe').forEach(sec => placeRail(sec, false));

  const redraw = (sec, focusId) => {
    const lane = _axeLanes(_SAGA_LAST).find(l => l.key === sec.dataset.axe); if (!lane) return;
    const sl = sec.querySelector('.sg-rail').scrollLeft;
    const tmp = document.createElement('div'); tmp.innerHTML = _sgSection(lane, ch());
    const fresh = tmp.firstElementChild; sec.replaceWith(fresh);
    fresh.querySelector('.sg-rail').scrollLeft = sl;
    placeRail(fresh, true);
    if (focusId) fresh.querySelector(`.sg-rail [data-sg="${focusId}"]`)?.focus({ preventScroll: true });
  };

  root.onclick = e => {
    const sec = e.target.closest('.sg-axe'); if (!sec) return;
    const nav = e.target.closest('[data-sgs]');
    if (nav) { const r = sec.querySelector('.sg-rail'); r.scrollBy({ left: +nav.dataset.sgs * r.clientWidth * .8, behavior: 'smooth' }); return; }
    const op = e.target.closest('[data-sgopen]');
    if (op) { openStoryDetail(op.dataset.sgopen); return; }
    if (e.target.closest('[data-sgclose]')) { const id = _SAGA_OPEN[sec.dataset.axe]; delete _SAGA_OPEN[sec.dataset.axe]; redraw(sec, id); return; }
    const c = e.target.closest('[data-sg]');
    if (!c || !c.dataset.sg) return;
    const id = c.dataset.sg;
    if (c.classList.contains('sg-c') && _SAGA_OPEN[sec.dataset.axe] === id) { openStoryDetail(id); return; }
    _SAGA_OPEN[sec.dataset.axe] = id;
    redraw(sec, c.classList.contains('sg-c') ? id : null);
  };

  if (!_sgEscBound) {
    _sgEscBound = true;
    document.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      // Ne pas replier si une fiche mission (modale) est ouverte.
      if (document.getElementById('modal-overlay')?.classList.contains('show')) return;
      const root2 = document.querySelector('.sg'); if (!root2) return;
      const sec = document.activeElement?.closest?.('.sg-axe') || [...root2.querySelectorAll('.sg-axe')].find(s => s.querySelector('.sg-rd'));
      if (!sec || !_SAGA_OPEN[sec.dataset.axe]) return;
      const id = _SAGA_OPEN[sec.dataset.axe]; delete _SAGA_OPEN[sec.dataset.axe];
      const lane = _axeLanes(_SAGA_LAST).find(l => l.key === sec.dataset.axe); if (!lane) return;
      const sl = sec.querySelector('.sg-rail').scrollLeft;
      const tmp = document.createElement('div'); tmp.innerHTML = _sgSection(lane, STORE.chapters);
      const fresh = tmp.firstElementChild; sec.replaceWith(fresh);
      fresh.querySelector('.sg-rail').scrollLeft = sl;
      fresh.querySelector(`[data-sg="${id}"]`)?.focus({ preventScroll: true });
    });
  }
}

// ─── LISTE ─────────────────────────────────────────────────────────────────
const _LS_COLS = [['ch', 'Ch.'], ['titre', 'Mission'], ['axe', 'Axe'], ['statut', 'Statut'], ['grp', 'Groupes'], ['parts', 'Joueurs'], ['prog', 'Avancement'], ['date', 'Date']];
const _LS_ST = ['En cours', 'Terminée', 'Échouée', 'En attente'];
const _LS_GROUPS = [['none', 'Aucun'], ['axe', 'Axe'], ['ch', 'Chapitre'], ['statut', 'Statut']];
let _LIST_LAST = [];

function _renderListView(missions) {
  _LIST_LAST = missions;
  const ch = STORE.chapters;
  const prefs = getStoryPrefs();
  const sort = prefs.listSort || { k: 'ch', d: 1 }, grp = prefs.listGroup || 'none';
  const val = {
    ch: m => ch.get(m.ordre || 0),
    titre: m => _normalize(m.titre),
    axe: m => m.axe ? _axeRank(m.axe) : 999,
    statut: m => _LS_ST.indexOf(m.statut || 'En attente'),
    grp: m => (m.groupes || []).length,
    parts: m => (m.participants || []).length,
    prog: m => itemProgress(m),
    date: m => String(m.date || '9999'),
  }[sort.k] || (() => 0);
  const rows = [...missions].sort((a, b) => {
    const A = val(a), B = val(b);
    return (A < B ? -1 : A > B ? 1 : 0) * sort.d || (a.ordre || 0) - (b.ordre || 0);
  });

  let blocks;
  if (grp === 'none') blocks = [{ rows }];
  else {
    const keyOf = { axe: m => m.axe || '__none__', ch: m => ch.get(m.ordre || 0), statut: m => m.statut || 'En attente' }[grp];
    const map = new Map();
    rows.forEach(m => { const k = keyOf(m); if (!map.has(k)) map.set(k, []); map.get(k).push(m); });
    const keys = [...map.keys()].sort((a, b) => grp === 'axe' ? ((a === '__none__' ? 999 : _axeRank(a)) - (b === '__none__' ? 999 : _axeRank(b)))
      : grp === 'ch' ? a - b : _LS_ST.indexOf(a) - _LS_ST.indexOf(b));
    blocks = keys.map(k => ({ rows: map.get(k),
      label: grp === 'axe' ? (k === '__none__' ? 'Hors axe' : k) : grp === 'ch' ? `Chapitre ${_pad2(k)}` : k,
      sw: grp === 'axe' ? (k === '__none__' ? 'var(--text-muted)' : axeColor(k)) : grp === 'statut' ? (STATUT_CFG[k]?.color) : null }));
  }

  const head = _LS_COLS.map(([k, l]) => {
    const on = sort.k === k;
    return `<button type="button" class="c-${k}${on ? ' on' : ''}" data-lsort="${k}" aria-sort="${on ? (sort.d > 0 ? 'ascending' : 'descending') : 'none'}">${l}<i>${on ? (sort.d > 0 ? '↑' : '↓') : ''}</i></button>`;
  }).join('');

  const row = m => {
    const s = stCfg(m), prog = itemProgress(m), gs = m.groupes || [], n = ch.get(m.ordre || 0);
    const outs = gs.map(groupOutcome), mixed = new Set(outs.map(o => o.label)).size > 1;
    return `<div class="ls-r" role="row" tabindex="0" data-lsopen="${_esc(m.id)}" style="--st:${s.color}">
      <span class="c-ch">${_pad2(n)}</span>
      <span class="c-titre"><b>${_esc(m.titre || 'Sans titre')}</b>${m.type === 'event' || m.lieu ? `<small>${[m.type === 'event' ? 'Événement' : '', _esc(m.lieu || '')].filter(Boolean).join(' · ')}</small>` : ''}</span>
      <span class="c-axe">${m.axe ? `<i style="background:${axeColor(m.axe)}"></i><span>${_esc(m.axe)}</span>` : '<span class="dim">—</span>'}</span>
      <span class="c-statut"><em>${s.icon} ${_esc(m.statut || 'En attente')}</em></span>
      <span class="c-grp">${gs.length ? `<span class="ls-dots${mixed ? ' mixed' : ''}" title="${gs.map((g, i) => `${_esc(g.nom || 'Groupe')} : ${outs[i].label}`).join(' · ')}${mixed ? ' (issues différentes)' : ''}">${outs.map(o => `<i style="background:${o.color}"></i>`).join('')}</span>` : '<span class="dim">—</span>'}</span>
      <span class="c-parts">${(m.participants || []).length ? `<span class="ls-av">${_tvAvatars(m.participants, 3)}</span>` : '<span class="dim">—</span>'}</span>
      <span class="c-prog"><span class="ls-bar"><i style="width:${prog}%"></i></span><b>${prog}%</b></span>
      <span class="c-date">${m.date ? _esc(storyDay(m.date)) : '<span class="dim">—</span>'}</span>
    </div>`;
  };

  return `<div class="ls">
    <div class="ls-tools"><span>Regrouper par</span><div class="ls-seg">${_LS_GROUPS.map(([k, l]) => `<button type="button" class="${grp === k ? 'on' : ''}" data-lgrp="${k}">${l}</button>`).join('')}</div></div>
    <div class="ls-t" role="table"><div class="ls-in">
      <div class="ls-r ls-hd" role="row">${head}</div>
      ${blocks.map(b => `${b.label ? `<div class="ls-gh">${b.sw ? `<i style="background:${b.sw}"></i>` : ''}${_esc(b.label)}<span>${b.rows.length}</span></div>` : ''}${b.rows.map(row).join('')}`).join('')}
    </div></div>
  </div>`;
}

function _initList() {
  const root = document.querySelector('.ls'); if (!root) return;
  const redraw = () => { const x = root.querySelector('.ls-t').scrollLeft; root.outerHTML = _renderListView(_LIST_LAST); _initList(); const t = document.querySelector('.ls .ls-t'); if (t) t.scrollLeft = x; };
  root.onclick = e => {
    const so = e.target.closest('[data-lsort]');
    if (so) {
      const cur = getStoryPrefs().listSort || { k: 'ch', d: 1 }, k = so.dataset.lsort;
      setStoryPrefs({ listSort: { k, d: cur.k === k ? -cur.d : (k === 'prog' || k === 'parts' || k === 'grp' ? -1 : 1) } });
      redraw(); return;
    }
    const g = e.target.closest('[data-lgrp]');
    if (g) { setStoryPrefs({ listGroup: g.dataset.lgrp }); redraw(); return; }
    const r = e.target.closest('[data-lsopen]');
    if (r) openStoryDetail(r.dataset.lsopen);
  };
  root.onkeydown = e => {
    const r = e.target.closest('[data-lsopen]'); if (!r) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openStoryDetail(r.dataset.lsopen); }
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
  openModal('◉ Gérer les axes', `
    <p class="axe-order-help">
      Choisis leur couleur. Glisse-les pour définir leur ordre dans les vues Carte et Saga.
    </p>
    <div id="axe-order-list" class="axe-order-list">
      ${axes.map(a => `
        <div class="axe-order-row" data-axe="${_esc(a)}" style="--axe-color:${axeColor(a)}">
          <span class="axe-order-grip" title="Glisser pour réordonner">⠿</span>
          <span class="axe-order-dot"></span>
          <span class="axe-order-name">${_esc(a)}</span>
          <div class="axe-order-colors" role="group" aria-label="Couleur de l'axe ${_esc(a)}">
            <div class="axe-order-palette">
              ${AXE_COLORS.map((color, index) => `<button type="button" class="axe-order-swatch${axeColor(a) === color ? ' is-active' : ''}" style="--swatch:${color}" data-action="_stPickAxeColor" data-color="${color}" data-axe-preset title="${AXE_COLOR_NAMES[index]}" aria-label="${AXE_COLOR_NAMES[index]}" aria-pressed="${axeColor(a) === color}"></button>`).join('')}
            </div>
            <label class="axe-order-custom-wrap${AXE_COLORS.includes(axeColor(a)) ? '' : ' is-active'}" title="Choisir une couleur personnalisée">
              <input class="axe-order-color" type="color" value="${axeColor(a)}" data-axe-color data-axe="${_esc(a)}" aria-label="Couleur personnalisée de l'axe ${_esc(a)}">
              <span>Libre</span>
            </label>
          </div>
        </div>`).join('')}
    </div>
    <div class="axe-order-actions">
      <button type="button" class="btn btn-outline btn-sm" data-action="close-modal">Annuler</button>
      <button type="button" class="btn btn-gold btn-sm" data-action="saveAxeOrder">💾 Enregistrer les axes</button>
    </div>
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
  STORE.axeOrder = order;
  if (await tryDoc('story_meta', 'axes', { order, colors })) {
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
function openNewActeModal(){
  openModal('+ Nouvel Acte',`
    <div class="form-group">
      <label>Nom de l'acte</label>
      <input class="input-field" id="new-acte-name" placeholder="Acte II">
    </div>
    <button type="button" class="btn btn-gold" style="width:100%;margin-top:.5rem"
      data-action="_createNewActe">Créer</button>
  `);
}
async function _createNewActe() {
  const name=document.getElementById('new-acte-name')?.value?.trim();if(!name)return;
  const list=await loadActes();
  if(!list.includes(name)){list.push(name);list.sort();await saveActes(list);}
  STORE.storyActe = name;
  closeModal();
  await PAGES.story();
}

// ── OUVRIR L'ÉDITEUR D'HISTOIRE ───────────────────────────────────────────────
function _ouvrirHistoire(id, titre, acte) {
  setHistoireCtx(id, titre, acte);
  navigate('histoire');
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
  _stSetPlayerScope:       (btn) => _stSetPlayerScope(btn.dataset.scope),
  _stResetFilters:         ()    => _stResetFilters(),
  _stSwitchActe:           (btn) => _stSwitchActe(btn.dataset.acte),
  _toggleLien:             (btn) => _toggleLien(btn.dataset.id),
  _stPickAxeColor:         (btn) => _previewAxeColor(btn.closest('.axe-order-row'), btn.dataset.color),
  openAxeOrder:            () => openAxeOrder(),
  saveAxeOrder:            () => saveAxeOrder(),
  _ouvrirHistoire:         (btn) => _ouvrirHistoire(btn.dataset.id, btn.dataset.titre, btn.dataset.acte),
  _createNewActe:          ()    => _createNewActe(),
  _stPickAxe:              (btn) => {
    const el = document.getElementById('st-axe');
    if (el) { el.value = btn.dataset.axe; el.dispatchEvent(new Event('input')); }
  },
});
