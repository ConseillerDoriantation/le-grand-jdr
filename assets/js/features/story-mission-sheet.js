// Fiche mission unifiée : lecture et édition inline dans une seule modale.
// Les collections sont lues depuis le cache live de la session. Les seuls
// accès réseau explicites sont le repli à froid et les écritures utilisateur.
import { isTypingTarget } from '../shared/typing-target.js';
import {
  loadCollection, getCachedCollection, getDocData,
  addToCol, updateInCol, updateQuestMembership, saveDoc, deleteFromCol,
} from '../data/firestore.js';
import {
  openModal, pushModal, popModal, closeModalDirect,
  setModalCloseGuard, clearModalCloseGuard,
} from '../shared/modal.js';
import { bindScopedActions } from '../shared/scoped-actions.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { STATE } from '../core/state.js';
import { _esc, foldText } from '../shared/html.js';
import { pad2 } from '../shared/format.js';
import { icon } from './story-icons.js';
import { storyChapters, storyLinks } from './story-board.js';
import { storyDay, isStoryParticipant } from './story-reading.js';
import { attachDropAndCrop } from '../shared/image-crop.js';
import { characterAvatarHtml } from '../shared/portraits.js';
import { getMyCharacters } from '../shared/char-stats.js';
import {
  dedupeQuestParticipants, questParticipantFromChar, storyParticipantsFromGroups,
} from '../shared/participants.js';
import { agendaSessionTime, confirmedAgendaSessions, removeQuestAgendaSessions } from '../shared/agenda-sessions.js';

const COLORS = ['#9d6fff', '#f4c430', '#ff9544', '#38bdf8', '#ff6b9d', '#a3e635'];
const STATUS = {
  'En cours':   { color: '#4f8cff', icon: '▶' },
  'Terminée':   { color: '#22c38e', icon: '✓' },
  'En attente': { color: '#7a8fa8', icon: '◷' },
  'Échouée':    { color: '#ff5a7e', icon: '✕' },
};
const GROUP_STATUS = {
  active:   { label: 'En cours', color: '#4f8cff' },
  terminee: { label: 'Terminée', color: '#22c38e' },
  echouee:  { label: 'Échouée', color: '#ff5a7e' },
};
const initials = (value = '') => value.trim().charAt(0).toUpperCase() || 'M';
const norm = foldText;
const plural = (n, one, many = `${one}s`) => n > 1 ? many : one;

const MM = {
  id: null, item: null, draft: false, stack: [], menu: null, query: '',
  confirm: '', save: 'idle', pending: 0, failed: new Set(), creating: false,
  edits: new Map(), deferred: null,
  agenda: null, axisColors: null, acts: [], openToken: 0, onDeleted: null,
};

const handlers = {};
bindScopedActions('mm', handlers);
document.addEventListener('click', event => {
  if (!MM.menu || !document.querySelector('.mm')) return;
  // La liste peut être remplacée avant la fin de la propagation du clic.
  if (!event.composedPath().some(el => el.matches?.('.mm-pop,[data-mm-action="menu"]'))) closeMenu();
}, true);

const stories = () => getCachedCollection('story') || [];
const quests = () => getCachedCollection('quests') || [];
const characters = () => getCachedCollection('characters') || STATE.characters || [];
const achievements = () => getCachedCollection('achievements') || [];
const groupsOf = (id) => quests().filter(q => q.missionId === id)
  .map(q => {
    if (!MM.edits.size) return q;
    const copy = { ...q };
    for (const edit of MM.edits.values()) if (edit.group === q.id) copy[edit.field] = edit.value;
    return copy;
  })
  .sort((a, b) => (a.titre || '').localeCompare(b.titre || '', 'fr'));
const current = () => MM.item;
const storyById = id => visibleStories().find(item => item.id === id) || null;
const groupById = id => quests().find(item => item.id === id) || null;

function knownAxes() {
  return [...new Set(visibleStories().map(item => item.axe).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
}
function axisColor(axis) {
  if (!axis) return '#7a8fa8';
  if (MM.axisColors?.has(axis)) return MM.axisColors.get(axis);
  const axes = knownAxes();
  return COLORS[Math.max(0, axes.indexOf(axis)) % COLORS.length];
}
function statusConfig(item) { return STATUS[item?.statut] || STATUS['En attente']; }
function progressOf(item) {
  const values = groupsOf(item?.id).filter(g => g.reussite != null && g.reussite !== '').map(g => Number(g.reussite)).filter(Number.isFinite);
  return { value: values.length ? Math.round(values.reduce((sum,n) => sum + n,0)/values.length) : null, count:values.length };
}
function visibleStories() {
  return stories().filter(item => STATE.isAdmin || item.visibleJoueurs !== false);
}
function navList(item) {
  const axes = MM.axisColors?.size ? [...MM.axisColors.keys()] : knownAxes();
  const rank = m => !m.axe ? axes.length + 1 : axes.includes(m.axe) ? axes.indexOf(m.axe) : axes.length;
  return visibleStories().filter(other => (other.acte || 'Acte I') === (item.acte || 'Acte I'))
    .sort((a,b) => (+a.ordre||0) - (+b.ordre||0) || rank(a) - rank(b) || String(a.date || '').localeCompare(String(b.date || '')));
}
function saveState(next) {
  MM.save = next;
  const el = document.getElementById('mm-save');
  if (!el) return;
  el.dataset.state = next;
  el.innerHTML = next === 'saved' ? `${icon('check',14)} Enregistré`
    : next === 'saving' ? 'Enregistrement…'
    : next === 'error' ? `${icon('warning',14)} Non enregistré` : 'Enregistrement automatique';
  const notice = document.getElementById('mm-save-issue');
  if (!notice) return;
  const failed = [...MM.edits].filter(([key]) => MM.failed.has(key));
  notice.hidden = !failed.length;
  if (!failed.length) return;
  const labels = { titre:'titre', date:'date', lieu:'lieu', description:'récit', recompense:'récompense', notesReussite:'notes', reussite:'réussite' };
  const names = failed.map(([,edit]) => [edit.group && (groupById(edit.group)?.titre || 'Groupe'), labels[edit.field]].filter(Boolean).join(' : '));
  notice.querySelector('span').textContent = 'Non enregistré : ' + names.join(', ') + '.';
  notice.querySelector('[data-mm-action="retry"]').disabled = MM.pending > 0;
  notice.querySelector('[data-mm-action="discard"]').hidden = !MM.deferred;
}

// Un changement de fiche ne doit pas recevoir l'acquittement de la précédente.
async function persist(key, operation, edit) {
  const item = current();
  if (edit) MM.edits.set(key,edit);
  MM.pending++;
  saveState('saving');
  try {
    await operation();
    if (item === current() && (!edit || MM.edits.get(key) === edit)) {
      MM.failed.delete(key);
      MM.edits.delete(key);
    }
    return true;
  } catch (error) {
    if (item === current() && (!edit || MM.edits.get(key) === edit)) MM.failed.add(key);
    // Les champs récupérables ont déjà leur alerte et le bouton de reprise.
    if (!edit) notifySaveError(error);
    return false;
  } finally {
    if (item === current()) {
      MM.pending--;
      saveState(MM.pending > 0 ? 'saving' : MM.failed.size ? 'error' : 'saved');
      if (!MM.pending && !MM.edits.size) continueLeaving();
    }
  }
}

// Le clic pour quitter est souvent celui qui vient de valider le dernier
// champ. On attend son accusé sans fermer la fiche en cas de refus.
function continueLeaving() {
  const next = MM.deferred;
  MM.deferred = null;
  if (next && document.querySelector('#modal-overlay.show .mm')) next();
}
function delayLeaving(next) {
  if (document.activeElement?.matches('.mm [data-mm-on="change"]')) document.activeElement.blur();
  if (!MM.pending && !MM.edits.size) return false;
  MM.deferred = next;
  paintSave();
  return true;
}
function guardClose() {
  if (!MM.draft) return delayLeaving(closeModalDirect);
  if (!MM.creating) {
    if (document.activeElement?.closest('.mm')) document.activeElement.blur();
    MM.confirm = 'draft';
    render();
  }
  return true;
}
function saveEdit(edit) {
  const { field,value,group } = edit;
  const item = current();
  const key = group ? `${group}:${field}` : field;
  return persist(key, () => {
    if (!STATE.isAdmin || (group && groupById(group)?.missionId !== item.id)) throw new Error('Fiche indisponible');
    return updateInCol(group ? 'quests' : 'story',group || item.id,{ [field]:value });
  },edit);
}

async function ensureData() {
  const names = ['story', 'quests', 'characters', 'achievements'];
  await Promise.all(names.map(name => getCachedCollection(name) ? null : loadCollection(name)));
  const actsDoc = STATE.isAdmin ? await getDocData('story_meta','actes').catch(() => null) : null;
  MM.acts = [...new Set([
    ...(Array.isArray(actsDoc?.list) ? actsDoc.list : []),
    ...visibleStories().map(item => item.acte).filter(Boolean),
    'Acte I',
  ])].sort((a, b) => a.localeCompare(b, 'fr'));
  MM.agenda = await getDocData('agenda_session', 'next').catch(() => null);
}

function preserveView() {
  const root = document.querySelector('.mm');
  return {
    main: root?.querySelector('.mm-main')?.scrollTop || 0,
    side: root?.querySelector('.mm-side')?.scrollTop || 0,
    body: root?.querySelector('.mm-body')?.scrollTop || 0,
  };
}
function render({ resetScroll = false, focus = '' } = {}) {
  const host = document.getElementById('mission-modal-host');
  if (!host || !current()) return;
  const scroll = resetScroll ? { main: 0, side: 0, body: 0 } : preserveView();
  host.innerHTML = sheetHtml(current());
  const root = host.querySelector('.mm');
  const main = root?.querySelector('.mm-main');
  const side = root?.querySelector('.mm-side');
  const body = root?.querySelector('.mm-body');
  if (main) main.scrollTop = scroll.main;
  if (side) side.scrollTop = scroll.side;
  if (body) body.scrollTop = scroll.body;
  if (focus) requestAnimationFrame(() => {
    const field = host.querySelector(focus);
    field?.focus();
    if (field?.matches('.mm-group-name')) field.select();
  });
  paintMenu();
  paintSave();
  installKeyboard();
}
function paintSave() { saveState(MM.save); }

function chapterOf(item) {
  const chapters = storyChapters([...navList(item).filter(m => m.id !== item.id),item]);
  return pad2(chapters.get(+item.ordre || 0));
}

function headerHtml(item) {
  const list = MM.draft ? [] : navList(item);
  const index = list.findIndex(entry => entry.id === item.id);
  const previous = MM.stack.length ? storyById(MM.stack.at(-1)) : null;
  const draft = item.type === 'event' ? 'Nouvel événement' : 'Nouvelle mission';
  return `<header class="mm-head">
    ${previous ? `<button type="button" class="mm-back" data-mm-action="back" title="Retour à ${_esc(previous.titre)}">${icon('back')}<span>${_esc(previous.titre || 'Retour')}</span></button>` : ''}
    <div class="mm-crumb">${icon('book',17)}<span>${_esc(item.acte || 'Acte I')}</span><span> / </span>
      <b>${MM.draft ? draft : `Chapitre ${chapterOf(item)}`}</b>
    </div>
    <div class="mm-spacer"></div>
    ${MM.draft ? `<button type="button" class="mm-btn primary" data-mm-action="create" ${item.titre?.trim() ? '' : 'disabled'}>Créer<span>${item.type === 'event' ? ' l’événement' : ' la mission'}</span></button>`
      : STATE.isAdmin ? `<span id="mm-save" class="mm-save" role="status"></span>` : ''}
    ${list.length > 1 ? `<div class="mm-nav">
      <button type="button" class="mm-icon" data-mm-action="nav" data-delta="-1" aria-label="Mission précédente">${icon('left')}</button>
      <span>${index + 1} / ${list.length}</span>
      <button type="button" class="mm-icon" data-mm-action="nav" data-delta="1" aria-label="Mission suivante">${icon('right')}</button>
    </div>` : ''}
    <button type="button" class="mm-icon" data-mm-action="close" aria-label="Fermer">${icon('x',19)}</button>
  </header>${MM.confirm === 'draft' ? `<div class="mm-warning-bar" role="alert">${icon('warning',16)}<span>Ce brouillon n’est pas enregistré.</span>
    <button type="button" class="mm-btn danger" data-mm-action="discard">Abandonner</button>
    <button type="button" class="mm-btn" data-mm-action="confirm-cancel">Continuer</button></div>` : STATE.isAdmin && !MM.draft ? `<div class="mm-warning-bar" role="alert" id="mm-save-issue" hidden>
      ${icon('warning',16)}<span></span>
      <button type="button" class="mm-btn danger" data-mm-action="discard" hidden>Quitter sans enregistrer</button>
      <button type="button" class="mm-btn" data-mm-action="retry">Réessayer</button></div>` : ''}`;
}

function identityHtml(item) {
  const admin = STATE.isAdmin;
  const status = statusConfig(item);
  const imageLabel = item.imageUrl ? 'Modifier l’image' : 'Ajouter une image';
  const info = (field, glyph, label) => admin
    ? `<label>${icon(glyph,15)}<input class="ed-in" aria-label="${label}" value="${_esc(item[field] || '')}" placeholder="${label}" data-mm-action="commit" data-mm-on="change" data-field="${field}"></label>`
    : item[field] ? `<span>${icon(glyph,15)}${_esc(field === 'date' ? storyDay(item.date) : item[field])}</span>` : '';
  return `<section class="mm-lead">
    <div class="mm-cover">
      ${item.imageUrl ? `<img src="${_esc(item.imageUrl)}" alt="">` : admin ? '' : `<span>${_esc(initials(item.titre))}</span>`}
      ${admin ? `<button type="button" class="mm-cover-edit" data-mm-action="image" aria-label="${imageLabel}">${icon('image',18)}<span>${imageLabel}</span></button>` : ''}
    </div>
    <div class="mm-id">
      <div class="mm-eyebrow">
        <span class="mm-badge" style="--c:${status.color}">${_esc(item.statut || 'En attente')}</span>
        ${item.type === 'event' ? '<span>Événement</span>' : ''}
        ${item.axe ? `<span><i class="mm-dot" style="background:var(--axis)"></i>${_esc(item.axe)}</span>` : ''}
        ${item.visibleJoueurs === false ? `<span class="mm-secret">${icon('eyeOff',14)}MJ seulement</span>` : ''}
      </div>
      ${admin ? `<textarea class="mm-title ed-in" rows="1" data-mm-action="commit" data-mm-on="change" data-field="titre" aria-label="Titre de la mission" placeholder="Nom de la mission…">${_esc(item.titre || '')}</textarea>`
        : `<h2 class="mm-title">${_esc(item.titre || 'Sans titre')}</h2>`}
      <div class="mm-meta">${info('date','calendar','Date ou jour du récit')}${info('lieu','pin','Lieu')}</div>
    </div>
  </section>`;
}

function descriptionHtml(item) {
  return `<section class="mm-section"><div class="mm-section-head"><h3>Récit</h3><span class="mm-spacer"></span>
    ${!MM.draft && STATE.isAdmin ? `<button type="button" class="mm-link" data-action="_ouvrirHistoire" data-id="${_esc(item.id)}" data-titre="${_esc(item.titre || '')}" data-acte="${_esc(item.acte || '')}">Scénario MJ ${icon('open',14)}</button>` : ''}</div>
    ${STATE.isAdmin ? `<textarea class="ed-in mm-recit-input" rows="3" data-mm-action="description" data-mm-on="change" data-field="description" aria-label="Récit partagé" placeholder="Décris les enjeux, les lieux, les événements…">${_esc(item.description || '')}</textarea>`
      : item.description ? `<div class="mm-recit">${_esc(item.description)}</div>` : '<p class="mm-none">Le récit n’a pas encore été écrit.</p>'}
  </section>`;
}

function participantChip(participant, groupId) {
  const uid = STATE.user?.uid || '';
  const mine = !STATE.isAdmin && isStoryParticipant(participant,uid,characters());
  const source = characters().find(c => c.id === participant.charId) || participant;
  return `<span class="mm-member${mine ? ' mine' : ''}">${characterAvatarHtml(source, { size: 24, className: 'mm-avatar', border: 'none' })}<span>${_esc(source.nom || participant.nom || 'Personnage')}</span>${mine ? '<em>toi</em>' : ''}${STATE.isAdmin ? `<button type="button" data-mm-action="member-remove" data-group="${groupId}" data-char="${_esc(participant.charId || '')}" data-uid="${_esc(participant.uid || '')}" aria-label="Retirer ${_esc(source.nom || 'ce personnage')}">${icon('x',13)}</button>` : ''}</span>`;
}
function groupHtml(group, missionId) {
  const parts = dedupeQuestParticipants(group.participants || []);
  const status = GROUP_STATUS[group.statut] || ({finished:GROUP_STATUS.terminee, failed:GROUP_STATUS.echouee})[group.statut] || GROUP_STATUS.active;
  const success = group.reussite === '' || group.reussite == null ? null : Math.max(0, Math.min(100, Number(group.reussite) || 0));
  if (STATE.isAdmin && MM.confirm === `group:${group.id}`) return `<div class="mm-group-confirm"><span>Supprimer le groupe <b>« ${_esc(group.titre || 'Groupe')} »</b> ?</span><small>Ses séances planifiées seront retirées de l'agenda.</small><div><button type="button" class="mm-btn small" data-mm-action="confirm-cancel">Annuler</button><button type="button" class="mm-btn small danger" data-mm-action="group-delete-confirm" data-group="${group.id}">Supprimer</button></div></div>`;
  if (STATE.isAdmin) {
    const id = _esc(group.id);
    return `<article class="mm-group" style="--outcome:${status.color}">
      <div class="mm-group-top">
        <input class="mm-group-name ed-in" value="${_esc(group.titre || '')}" placeholder="Nom du groupe" data-mm-action="group-commit" data-mm-on="change" data-group="${id}" data-field="titre" aria-label="Nom du groupe">
        <div class="mm-segment" role="group" aria-label="Statut du groupe">
          ${Object.entries(GROUP_STATUS).map(([key,cfg]) => `<button type="button" class="${status === cfg ? 'on' : ''}" aria-pressed="${status === cfg}" data-mm-action="group-status" data-group="${id}" data-value="${key}">${cfg.label}</button>`).join('')}
        </div>
        <button type="button" class="mm-icon danger" data-mm-action="group-delete" data-group="${id}" aria-label="Supprimer le groupe">${icon('trash',15)}</button>
      </div>
      <div class="mm-members">${parts.map(p => participantChip(p,id)).join('')}<button type="button" class="mm-member-add" data-mm-action="menu" data-menu="member" data-group="${id}" data-anchor="members-${id}">${icon('plus',14)} Ajouter</button></div>
      <div class="mm-group-range">
        <span>Réussite</span><input type="range" min="0" max="100" step="1" value="${success ?? 0}" class="mm-range" data-mm-action="group-range" aria-label="Réussite de ${_esc(group.titre || 'ce groupe')}" data-group="${id}">
        <label><input type="number" min="0" max="100" placeholder="—" value="${success ?? ''}" aria-label="Réussite en pourcentage" title="Effacer pour retirer le résultat" data-mm-action="group-score" data-mm-on="change" data-group="${id}"> %</label>
      </div>
      <div class="mm-group-fields">
        <label>Récompense<input class="ed-in" value="${_esc(group.recompense || '')}" placeholder="Ex. 300 XP + 50 or" data-mm-action="group-commit" data-mm-on="change" data-group="${id}" data-field="recompense"></label>
        <label>Notes<textarea class="ed-in" rows="1" placeholder="Une ligne par fait accompli" data-mm-action="group-commit" data-mm-on="change" data-group="${id}" data-field="notesReussite">${_esc(group.notesReussite || '')}</textarea></label>
      </div>
    </article>`;
  }

  const notes = (group.notesReussite || '').split('\n').map(v => v.trim()).filter(Boolean);
  const uid = STATE.user?.uid || '';
  const mine = parts.some(p => isStoryParticipant(p,uid,characters()));
  const myChars = getMyCharacters(characters(),uid).filter(c => !parts.some(p => p.charId === c.id));
  const canJoin = group.statut === 'active' && myChars.length;
  let action = '';
  if (group.statut === 'active' && mine) action = `<button type="button" class="mm-btn small" data-mm-action="leave" data-group="${_esc(group.id)}">Quitter le groupe</button>`;
  else if (canJoin && myChars.length === 1) action = `<button type="button" class="mm-btn small primary" data-mm-action="join" data-group="${_esc(group.id)}" data-char="${_esc(myChars[0].id)}">Rejoindre avec ${_esc(myChars[0].nom)}</button>`;
  else if (canJoin) action = `<button type="button" class="mm-btn small primary" data-mm-action="menu" data-menu="join" data-group="${_esc(group.id)}" data-anchor="join-${group.id}">Rejoindre ${icon('down', 13)}</button>`;
  return `<article class="mm-group" style="--outcome:${status.color}"><div class="mm-group-top"><h4>${_esc(group.titre || 'Groupe')}</h4><span class="mm-badge" style="--c:${status.color}">${status.label}</span>${success != null ? `<b class="mm-group-percent">${success}<small>%</small></b>` : ''}</div>${success != null ? `<div class="mm-group-bar"><i style="width:${success}%"></i></div>` : ''}<div class="mm-members">${parts.length ? parts.map(p => participantChip(p, group.id)).join('') : '<span class="mm-none">Aucun membre.</span>'}</div>${notes.length ? `<ul class="mm-group-notes">${notes.map(note => `<li>${_esc(note)}</li>`).join('')}</ul>` : ''}${group.recompense ? `<div class="mm-group-reward"><span>Récompense</span><b>${_esc(group.recompense)}</b></div>` : ''}${action ? `<div class="mm-group-footer">${action}</div>` : ''}</article>`;
}
function groupsHtml(item) {
  if (MM.draft) return '';
  const groups = groupsOf(item.id);
  const mixed = groups.length > 1 && new Set(groups.map(g => g.statut)).size > 1;
  return `<section class="mm-section"><div class="mm-section-head"><h3>Groupes</h3><span class="mm-count">${groups.length}</span>${mixed ? '<span class="mm-warn">Statuts différents</span>' : ''}<span class="mm-spacer"></span>${STATE.isAdmin && groups.length ? `<button type="button" class="mm-btn small" data-mm-action="group-new">${icon('plus', 13)} Nouveau groupe</button>` : ''}</div>${groups.length ? `<div class="mm-groups">${groups.map(group => groupHtml(group, item.id)).join('')}</div>` : STATE.isAdmin ? `<button type="button" class="mm-empty-action" data-mm-action="group-new">${icon('plus', 15)} Créer un premier groupe</button>` : '<p class="mm-none">Aucun groupe ouvert pour cette mission.</p>'}</section>`;
}
function achievementsHtml(item) {
  if (MM.draft) return '';
  const list = achievements().filter(entry => entry.missionId === item.id);
  if (!list.length && !STATE.isAdmin) return '';
  return `<section class="mm-section"><div class="mm-section-head"><h3>Hauts-faits</h3><span class="mm-count">${list.length}</span><span class="mm-spacer"></span>${list.length ? `<button type="button" class="mm-link" data-action="_stMissionAchievements" data-id="${item.id}">Galerie →</button>` : ''}${STATE.isAdmin ? `<button type="button" class="mm-btn small" data-action="_stCreateMissionAchievement" data-id="${item.id}">${icon('plus', 13)} Haut-fait</button>` : ''}</div>${list.length ? `<div class="mm-achievements">${list.map(entry => `<button type="button" class="mm-achievement" data-action="_stOpenAch" data-id="${entry.id}"><span>${entry.imageUrl ? `<img src="${_esc(entry.imageUrl)}" alt="">` : _esc(entry.emoji || '🏆')}</span><span><b>${_esc(entry.titre || 'Haut-fait')}</b><small>${_esc(entry.description || '')}</small></span></button>`).join('')}</div>` : '<p class="mm-none">Aucun haut-fait lié à cette mission.</p>'}</section>`;
}

function progressHtml(item) {
  const progress = progressOf(item);
  const groups = groupsOf(item.id);
  const people = new Set(groups.flatMap(g => dedupeQuestParticipants(g.participants || []).map(p => p.charId || p.uid))).size;
  if (MM.draft || (!STATE.isAdmin && !groups.length)) return '';
  return `<section class="mm-side-card">
    <div class="mm-side-title">Participation <span class="mm-spacer"></span><button type="button" class="mm-link" data-action="_stMissionStats" data-id="${_esc(item.id)}">Statistiques ${icon('open',13)}</button></div>
    <div class="mm-summary">${groups.length} ${plural(groups.length,'groupe')} · ${people} ${plural(people,'personnage')}</div>
    ${progress.count ? `<div class="mm-score"><span>Réussite moyenne<br><small>${progress.count} sur ${groups.length} ${plural(groups.length,'groupe')}</small></span><b>${progress.value} %</b></div>` : ''}
  </section>`;
}
function propertyRow(label, content) { return `<div class="mm-property"><span>${label}</span>${content}</div>`; }
function propertiesHtml(item) {
  if (!STATE.isAdmin) return '';
  const pick = (menu, value) => `<button type="button" class="mm-property-value" data-mm-action="menu" data-menu="${menu}" data-anchor="prop-${menu}"><span>${value}</span>${icon('down',15)}</button>`;
  const visible = item.visibleJoueurs !== false;
  return `<section class="mm-side-card">
    <div class="mm-side-title">Publication</div>
    <button type="button" class="mm-switch-wrap" data-mm-action="visibility" role="switch" aria-checked="${visible}" aria-label="Visible par les joueurs">
      ${visible ? 'Visible par les joueurs' : 'MJ seulement'}<span class="mm-switch${visible ? ' on' : ''}"><i></i></span>
    </button>
    <div class="mm-status-grid" role="group" aria-label="Statut de la mission">
      ${Object.entries(STATUS).map(([name,cfg]) => `<button type="button" aria-pressed="${statusConfig(item) === cfg}" style="--c:${cfg.color}" data-mm-action="status" data-value="${name}"><i></i>${name}</button>`).join('')}
    </div>
  </section>
  <section class="mm-side-card"><div class="mm-side-title">Dans la trame</div><div class="mm-properties">
    ${propertyRow('Type', `<div class="mm-segment"><button type="button" class="${item.type !== 'event' ? 'on' : ''}" data-mm-action="type" data-value="mission">Mission</button><button type="button" class="${item.type === 'event' ? 'on' : ''}" data-mm-action="type" data-value="event">Événement</button></div>`)}
    ${propertyRow('Acte',pick('act',_esc(item.acte || 'Acte I')))}
    ${propertyRow('Axe',pick('axis',item.axe ? `<i class="mm-dot" style="background:var(--axis)"></i>${_esc(item.axe)}` : '<em>Sans axe</em>'))}
    ${propertyRow('Ordre',`<div class="mm-step">
      <button type="button" aria-label="Diminuer l’ordre" data-mm-action="order" data-delta="-1">${icon('minus',15)}</button>
      <input type="number" min="0" step="1" data-mm-action="order-value" data-mm-on="change" aria-label="Ordre de jeu" value="${Number(item.ordre)||0}">
      <button type="button" aria-label="Augmenter l’ordre" data-mm-action="order" data-delta="1">${icon('plus',15)}</button>
    </div>`)}
    <small>Un même ordre place les missions dans le même chapitre.</small>
  </div></section>`;
}
function linkRow(link, removable = false) {
  const cfg = statusConfig(link);
  return `<div class="mm-link-row"><button type="button" data-mm-action="open-link" data-id="${_esc(link.id)}" ${MM.draft ? 'disabled title="Enregistre la mission pour ouvrir cette suite"' : ''}><span class="mm-link-thumb" style="--axis:${axisColor(link.axe)}">${link.imageUrl ? `<img src="${_esc(link.imageUrl)}" alt="">` : _esc(initials(link.titre))}</span><span><b>${_esc(link.titre || 'Mission')}</b><small><i class="mm-dot" style="background:${cfg.color}"></i>${_esc(link.acte || 'Acte I')} · ${_esc(link.statut || 'En attente')}${link.axe ? ` · ${_esc(link.axe)}` : ''}</small></span></button>${removable ? `<button type="button" class="remove" data-mm-action="unlink" data-id="${link.id}" aria-label="Retirer ce lien">${icon('x',14)}</button>` : ''}</div>`;
}
function linksHtml(item) {
  const {before:from,after:to} = storyLinks([...visibleStories().filter(m => m.id !== item.id),item]).get(item.id);
  if (!STATE.isAdmin && !from.length && !to.length) return '';
  return `<section class="mm-side-card" data-links><div class="mm-side-title">Enchaînements</div>
    ${from.length ? `<div class="mm-link-label">Découle de</div>${from.map(link => linkRow(link)).join('')}` : ''}
    ${to.length ? `<div class="mm-link-label">Mène à</div>${to.map(link => linkRow(link,STATE.isAdmin)).join('')}` : ''}
    ${STATE.isAdmin ? `<button type="button" class="mm-member-add" data-mm-action="menu" data-menu="link" data-anchor="link">${icon('plus',14)} Lier une suite</button>` : ''}
  </section>`;
}
function sessionsHtml(item) {
  if (MM.draft) return '';
  const ids = new Set(groupsOf(item.id).map(g => g.id));
  const sessions = confirmedAgendaSessions(MM.agenda)
    .filter(session => ids.has(session.questId)).sort((a, b) => String(a.date).localeCompare(String(b.date)));
  if (!sessions.length && !STATE.isAdmin) return '';
  return `<section class="mm-side-card"><div class="mm-side-title">Séances <span class="mm-spacer"></span><button type="button" class="mm-link" data-action="_stGoAgenda">Agenda →</button></div>${sessions.length ? sessions.slice(0, 3).map(session => { const date = new Date(`${session.date}T12:00:00`); return `<div class="mm-session"><span><b>${String(date.getDate()).padStart(2, '0')}</b><small>${date.toLocaleDateString('fr-FR', { month: 'short' })}</small></span><span><b>${_esc(groupById(session.questId)?.titre || 'Groupe')}</b><small>${_esc(agendaSessionTime(session) || 'Créneau planifié')}</small></span></div>`; }).join('') : '<span class="mm-none">Aucune séance planifiée.</span>'}</section>`;
}
function dangerHtml(item) {
  if (!STATE.isAdmin || MM.draft) return '';
  if (MM.confirm === 'mission') return `<section class="mm-side-card mm-delete-confirm"><b>Supprimer cette mission ?</b><small>Les groupes liés sont conservés. Mission récupérable 7 jours dans la corbeille de ce navigateur.</small><div><button type="button" class="mm-btn small" data-mm-action="confirm-cancel">Annuler</button><button type="button" class="mm-btn small danger" data-mm-action="mission-delete-confirm">Supprimer</button></div></section>`;
  return `<div class="mm-danger"><button type="button" data-mm-action="mission-delete">${icon('trash', 13)} Supprimer la mission</button></div>`;
}
function sheetHtml(item) {
  return `<div class="mm" data-draft="${MM.draft}" style="--axis:${axisColor(item.axe)}">${headerHtml(item)}<div class="mm-body"><main class="mm-main">${identityHtml(item)}${descriptionHtml(item)}${groupsHtml(item)}${achievementsHtml(item)}</main><aside class="mm-side">${progressHtml(item)}${propertiesHtml(item)}${linksHtml(item)}${sessionsHtml(item)}${dangerHtml(item)}</aside></div><div class="mm-pop-layer" aria-live="polite"></div></div>`;
}

function menuOptionsHtml() {
  const item = current();
  const query = norm(MM.query);
  if (!MM.menu) return '';
  const placeholder = ['axis','act'].includes(MM.menu.type) ? 'Rechercher ou créer…'
    : MM.menu.type === 'link' ? 'Mission, acte, axe ou lieu…' : 'Nom ou classe…';
  const search = `<label class="mm-pop-search">${icon('search',16)}<input value="${_esc(MM.query)}" placeholder="${placeholder}" aria-label="Rechercher" data-mm-action="menu-search" data-mm-on="input"></label>`;
  if (MM.menu.type === 'axis') {
    const axes = knownAxes().filter(axis => norm(axis).includes(query));
    return `<div class="mm-pop"><div class="mm-pop-title">Choisir un axe</div>${search}<div class="mm-pop-list"><button type="button" data-mm-action="axis-select" data-value="" class="mm-pop-option"><span>Aucun axe</span></button>${axes.map(axis => `<button type="button" data-mm-action="axis-select" data-value="${_esc(axis)}" class="mm-pop-option"><i class="mm-dot" style="background:${axisColor(axis)}"></i><span>${_esc(axis)}</span>${item.axe === axis ? icon('check', 14) : ''}</button>`).join('')}${MM.query.trim() && !knownAxes().some(axis => norm(axis) === query) ? `<button type="button" data-mm-action="axis-select" data-value="${_esc(MM.query.trim())}" class="mm-pop-option new">${icon('plus', 13)}<span>Créer « ${_esc(MM.query.trim())} »</span></button>` : ''}</div></div>`;
  }
  if (MM.menu.type === 'act') {
    const acts = MM.acts.filter(act => norm(act).includes(query));
    return `<div class="mm-pop"><div class="mm-pop-title">Choisir un acte</div>${search}<div class="mm-pop-list">${acts.map(act => `<button type="button" data-mm-action="act-select" data-value="${_esc(act)}" class="mm-pop-option"><span>${_esc(act)}</span>${item.acte === act ? icon('check', 14) : ''}</button>`).join('')}${MM.query.trim() && !MM.acts.some(act => norm(act) === query) ? `<button type="button" data-mm-action="act-select" data-value="${_esc(MM.query.trim())}" class="mm-pop-option new">${icon('plus', 13)}<span>Créer « ${_esc(MM.query.trim())} »</span></button>` : ''}</div></div>`;
  }
  if (MM.menu.type === 'link') {
    const linked = new Set(item.liens || []);
    const list = visibleStories().filter(entry => entry.id !== item.id && norm([entry.titre,entry.acte,entry.axe,entry.lieu].join(' ')).includes(query));
    return `<div class="mm-pop"><div class="mm-pop-title">Lier une mission</div>${search}<div class="mm-pop-list">${list.map(entry => `<button type="button" data-mm-action="link-toggle" data-id="${entry.id}" class="mm-pop-option"><span class="mm-check${linked.has(entry.id) ? ' on' : ''}">${linked.has(entry.id) ? icon('check', 12) : ''}</span><span><b>${_esc(entry.titre)}</b><small>${_esc(entry.acte || '')}${entry.axe ? ` · ${_esc(entry.axe)}` : ''}</small></span></button>`).join('') || '<div class="mm-pop-empty">Aucune mission trouvée.</div>'}</div></div>`;
  }
  const group = groupById(MM.menu.groupId);
  const participants = dedupeQuestParticipants(group?.participants || []);
  const present = new Set(participants.map(p => p.charId).filter(Boolean));
  const list = (MM.menu.type === 'join' ? getMyCharacters(characters(), STATE.user?.uid || '') : characters())
    .filter(char => !present.has(char.id) && norm(`${char.nom || ''} ${char.classe || ''}`).includes(query));
  return `<div class="mm-pop"><div class="mm-pop-title">${MM.menu.type === 'join' ? 'Rejoindre avec…' : 'Ajouter un personnage'}</div>${search}<div class="mm-pop-list">${list.map(char => `<button type="button" data-mm-action="${MM.menu.type === 'join' ? 'join' : 'member-add'}" data-group="${group?.id || ''}" data-char="${char.id}" class="mm-pop-option">${characterAvatarHtml(char, { size: 28, className: 'mm-avatar', border: 'none' })}<span><b>${_esc(char.nom || 'Personnage')}</b><small>${_esc([char.classe, char.race].filter(Boolean).join(' · '))}</small></span></button>`).join('') || '<div class="mm-pop-empty">Aucun personnage disponible.</div>'}</div></div>`;
}
function paintMenu({ preserveSearch = false } = {}) {
  const layer = document.querySelector('.mm-pop-layer');
  if (!layer) return;
  const oldList = layer.querySelector('.mm-pop-list');
  layer.classList.toggle('open',!!MM.menu);
  if (!MM.menu) { layer.replaceChildren(); return; }
  const content = document.createElement('template');
  content.innerHTML = menuOptionsHtml();
  if (preserveSearch && oldList) {
    // Conserver le champ (focus, sélection et composition IME) pendant la frappe.
    const list = content.content.querySelector('.mm-pop-list');
    oldList.replaceChildren(...list.childNodes);
    if (document.activeElement?.matches('.mm-pop-search input')) oldList.scrollTop = 0;
    return;
  }
  layer.replaceChildren(content.content);
  const title = layer.querySelector('.mm-pop-title');
  title.insertAdjacentHTML('beforeend',`<button type="button" class="mm-icon" data-mm-action="pop-close" aria-label="Fermer le sélecteur">${icon('x',18)}</button>`);
  requestAnimationFrame(() => layer.querySelector('.mm-pop-search input')?.focus({preventScroll:true}));
}

// Les champs texte restent montés pendant la sauvegarde : un clic sur le
// champ voisin ne doit pas être mangé par le changement de focus.
async function saveField(field, value, { rerender = true } = {}) {
  const item = current();
  if (!item || !STATE.isAdmin) return false;
  const previous = item[field];
  if (previous === value && !MM.failed.has(field)) return true;
  item[field] = value;
  if (field === 'titre') {
    const script = document.querySelector('.mm [data-action="_ouvrirHistoire"]');
    if (script) script.dataset.titre = value;
  }
  if (rerender) render();
  if (MM.draft) return true;
  if (['titre','date','lieu','description'].includes(field)) return saveEdit({ field,value });
  const ok = await persist(field, () => updateInCol('story', item.id, { [field]: value }));
  if (!ok && current() === item && item[field] === value) {
    item[field] = previous;
    if (rerender) render();
  }
  return ok;
}
async function syncParticipants(missionId) {
  const participants = storyParticipantsFromGroups(groupsOf(missionId).map(group => ({
    membres: dedupeQuestParticipants(group.participants || []).map(p => p.charId).filter(Boolean),
  })), characters());
  await updateInCol('story', missionId, { participants });
  if (current()?.id === missionId) current().participants = participants;
}
async function saveGroup(groupId, patch, { redraw = true } = {}) {
  const item = current();
  if (!STATE.isAdmin || MM.draft || groupById(groupId)?.missionId !== item?.id) return false;
  if (!redraw) {
    const [field,value] = Object.entries(patch)[0];
    return saveEdit({ field,value,group:groupId });
  }
  const ok = await persist(`${groupId}:${Object.keys(patch).join()}`, () => updateInCol('quests',groupId,patch));
  if (current() === item && redraw) render();
  return ok;
}

// L'inscription est portée par le groupe. Seul le MJ a le droit de réécrire
// la copie de compatibilité sur la mission (la Trame relit déjà les groupes).
async function changeParticipants(el, remove) {
  const item = current();
  const group = groupById(el.dataset.group);
  const admin = STATE.isAdmin;
  const uid = STATE.user?.uid;
  if (!uid || MM.draft || !group || group.missionId !== item.id || (!admin && group.statut !== 'active')) return;
  const { char:charId, uid:memberId } = el.dataset;
  const pool = admin ? characters() : getMyCharacters(characters(),uid);
  const parts = Array.isArray(group.participants) ? group.participants.filter(Boolean) : [];
  const own = p => isStoryParticipant(p,uid,pool);
  let changed;
  if (remove) {
    changed = parts.filter(p => admin ? (charId ? p.charId === charId : memberId && p.uid === memberId) : own(p));
  } else {
    const char = pool.find(c => c.id === charId);
    if (!char || parts.some(p => p.charId === char.id) || (!admin && parts.some(own))) return;
    changed = [questParticipantFromChar(char,admin ? char.uid || '' : uid)];
  }
  if (!changed.length) return;
  if (!admin) closeMenu();
  const ok = await persist(`${group.id}:participants`, async () => {
    await updateQuestMembership(group.id,changed,{ remove });
    if (admin) await syncParticipants(item.id);
  });
  if (current() === item) render();
  if (ok && !admin) showNotif(remove ? 'Tu as quitté le groupe.' : 'Tu as rejoint le groupe.', 'success');
  return ok;
}
function closeMenu() {
  const anchor = MM.menu?.anchor;
  MM.menu = null; MM.query = ''; paintMenu();
  if (anchor) document.querySelector(`.mm [data-anchor="${CSS.escape(anchor)}"]`)?.focus({ preventScroll:true });
}

Object.assign(handlers, {
  close: () => closeModalDirect(),
  'pop-close': () => closeMenu(),
  nav: el => navigateMission(Number(el.dataset.delta) || 1),
  back: () => {
    const go = () => { const id = MM.stack.pop(); if (id) selectMission(id); };
    if (!delayLeaving(go)) go();
  },
  commit: el => {
    const value = el.value.trim();
    if (el.dataset.field === 'titre' && !value && !MM.draft) {
      el.value = current().titre || '';
      showNotif('Le titre est requis.', 'error');
      return;
    }
    return saveField(el.dataset.field,value,{rerender:false});
  },
  description: el => saveField('description',el.value,{rerender:false}),
  status: el => saveField('statut', el.dataset.value),
  type: el => saveField('type', el.dataset.value),
  visibility: () => saveField('visibleJoueurs', current().visibleJoueurs === false),
  order: el => saveField('ordre', Math.max(0, (Number(current().ordre) || 0) + (Number(el.dataset.delta) || 0))),
  'order-value': el => {
    if (!el.value || !el.validity.valid) { el.value = +current().ordre || 0; return; }
    return saveField('ordre',+el.value);
  },
  menu: el => { MM.menu = { type: el.dataset.menu, groupId: el.dataset.group || '', anchor: el.dataset.anchor || '' }; MM.query = ''; paintMenu(); },
  'menu-search': el => { MM.query = el.value; paintMenu({ preserveSearch: true }); },
  'axis-select': el => { closeMenu(); return saveField('axe', el.dataset.value || ''); },
  'act-select': async el => {
    const value = el.dataset.value || 'Acte I'; closeMenu();
    if (!MM.acts.includes(value)) { MM.acts.push(value); MM.acts.sort((a, b) => a.localeCompare(b, 'fr')); await saveDoc('story_meta', 'actes', { list: MM.acts }); }
    return saveField('acte', value);
  },
  'link-toggle': async el => {
    const set = new Set(current().liens || []);
    set.has(el.dataset.id) ? set.delete(el.dataset.id) : set.add(el.dataset.id);
    const item = current();
    await saveField('liens',[...set],{rerender:false});
    if (item !== current()) return;
    const block = document.querySelector('.mm [data-links]');
    if (block) block.outerHTML = linksHtml(item);
    if (MM.menu?.type === 'link') paintMenu({ preserveSearch:true });
  },
  unlink: el => saveField('liens', (current().liens || []).filter(id => id !== el.dataset.id)),
  'open-link': el => {
    const go = () => { MM.stack.push(current().id); selectMission(el.dataset.id); };
    if (!MM.draft && !delayLeaving(go)) go();
  },
  'group-new': async () => {
    const item = current();
    if (!STATE.isAdmin || MM.draft) return;
    const id = await addToCol('quests', { missionId: current().id, titre: 'Nouveau groupe', statut: 'active', reussite: null, participants: [], participantsRequis: 0, difficulte: 'moyen', recompense: '', notesReussite: '' });
    if (item !== current()) return;
    showNotif('Groupe créé.', 'success'); render({ focus: `.mm-group [data-group="${id}"][data-field="titre"]` });
  },
  'group-status': el => saveGroup(el.dataset.group, { statut: el.dataset.value }),
  'group-commit': el => saveGroup(el.dataset.group, { [el.dataset.field]:el.value },{ redraw:false }),
  'group-range': (el,event) => {
    const output = el.parentElement?.querySelector('input[type="number"]');
    if (event.type === 'input' && output) output.value = el.value;
    if (event.type === 'change') return handlers['group-score'](output);
  },
  'group-score': el => {
    const reussite = el.value === '' ? null : Math.max(0, Math.min(100, Math.round(+el.value)));
    el.value = reussite ?? '';
    el.closest('.mm-group-range').querySelector('.mm-range').value = reussite ?? 0;
    return saveGroup(el.dataset.group, {reussite}, {redraw:false}).then(() => {
      const area = document.querySelector('.mm-summary')?.closest('.mm-side-card');
      if (area && el.isConnected) area.outerHTML = progressHtml(current());
    });
  },
  'member-add': el => changeParticipants(el,false),
  'member-remove': el => changeParticipants(el,true),
  join: el => changeParticipants(el,false),
  leave: el => changeParticipants(el,true),
  'group-delete': el => { MM.confirm = `group:${el.dataset.group}`; render(); },
  'confirm-cancel': () => { MM.confirm = ''; render(); },
  'group-delete-confirm': async el => {
    const item = current();
    const id = el.dataset.group;
    if (!STATE.isAdmin || groupById(id)?.missionId !== item.id) return;
    await deleteFromCol('quests', id);
    if (item === current()) {
      for (const [key,edit] of MM.edits) if (edit.group === id) MM.edits.delete(key);
      for (const key of MM.failed) if (key.startsWith(id+':')) MM.failed.delete(key);
      if (!MM.pending && !MM.failed.size) saveState('saved');
    }
    const cleaned = removeQuestAgendaSessions(MM.agenda, id);
    if (cleaned.removed) { MM.agenda = { ...(MM.agenda || {}), sessions: cleaned.sessions }; await saveDoc('agenda_session', 'next', { sessions: cleaned.sessions }); }
    await syncParticipants(item.id);
    if (item !== current()) return;
    MM.confirm = ''; showNotif('Groupe supprimé.', 'success'); render();
  },
  'mission-delete': () => { MM.confirm = 'mission'; render(); },
  'mission-delete-confirm': async () => {
    if (!STATE.isAdmin || MM.draft) return;
    const item = current();
    if (MM.pending || MM.failed.size || MM.edits.size) return showNotif('Termine les modifications avant de supprimer la mission.','info');
    const { trashRecord } = await import('../shared/recovery.js');
    if (item !== current()) return;
    await trashRecord('story',item.id);
    if (item !== current()) return;
    clearModalCloseGuard(); closeModalDirect(); showNotif('Mission supprimée.','success'); MM.onDeleted?.();
  },
  image: () => openImageEditor(),
  create: () => createDraft(),
  retry: async () => {
    if (!STATE.isAdmin || MM.pending || MM.draft) return;
    const failed = [...MM.edits].filter(([key]) => MM.failed.has(key));
    await Promise.all(failed.map(([,edit]) => saveEdit({ ...edit })));
  },
  discard: () => {
    if (!MM.draft) {
      if (MM.pending || !MM.deferred) return;
      MM.edits.clear(); MM.failed.clear();
      continueLeaving(); return;
    }
    clearModalCloseGuard(); closeModalDirect();
  },
});

function selectMission(id) {
  const item = storyById(id); if (!item) return;
  MM.id = id; MM.item = { ...item, liens: [...(Array.isArray(item.liens) ? item.liens : [])] }; MM.draft = false; MM.menu = null; MM.pending = 0; MM.failed.clear(); MM.confirm = ''; MM.save = 'idle'; render({ resetScroll: true });
}
function navigateMission(delta) {
  if (delayLeaving(() => navigateMission(delta))) return;
  const list = navList(current()); if (list.length < 2) return;
  const index = list.findIndex(item => item.id === current().id);
  selectMission(list[(index + delta + list.length) % list.length].id);
}
async function createDraft() {
  const item = current();
  if (!MM.draft || !STATE.isAdmin || MM.creating) return;
  if (!item.titre?.trim()) { showNotif('Le titre est requis.', 'error'); return; }
  const button = document.querySelector('.mm [data-mm-action="create"]');
  MM.creating = true;
  const root = button?.closest('.mm');
  if (root) { root.inert = true; root.setAttribute('aria-busy','true'); }
  try {
    const { id: _draftId, ...payload } = item;
    const id = await addToCol('story', { ...payload,titre:item.titre.trim() });
    if (item !== current()) return;
    MM.id = id;
    MM.item = { ...payload,id,titre:item.titre.trim() };
    MM.draft = false; MM.confirm = ''; MM.save = 'saved';
    setModalCloseGuard(guardClose);
    showNotif(`« ${item.titre.trim()} » ajoutée.`,'success');
    render({resetScroll:true});
  } catch (error) {
    notifySaveError(error);
  } finally {
    MM.creating = false;
    if (root?.isConnected) { root.inert = false; root.removeAttribute('aria-busy'); }
    if (button?.isConnected) button.disabled = !item.titre?.trim();
  }
}

function openImageEditor() {
  if (!STATE.isAdmin) return;
  const item = current();
  pushModal('Image de la mission', `<div class="mm-crop">
    <button type="button" class="mm-crop-drop" id="mm-crop-drop">
      <span id="mm-crop-preview"></span>
      <span class="mm-crop-label">${icon('image',18)}Choisir une image ou la glisser ici</span>
    </button>
    <div id="mm-crop-wrap" style="display:none">
      <canvas id="mm-crop-canvas"></canvas>
      <p>Déplace le cadre ou tire ses angles pour ajuster la couverture au format 4:3.</p>
    </div>
    <p id="mm-crop-status" role="status"></p>
    <div class="mm-crop-actions">
      <button type="button" class="mm-btn" id="mm-crop-clear">${icon('trash',15)}Retirer</button>
      <span></span><button type="button" class="mm-btn" id="mm-crop-cancel">Annuler</button>
      <button type="button" class="mm-btn primary" id="mm-crop-confirm">${MM.draft ? 'Utiliser' : 'Enregistrer'}</button>
    </div>
  </div>`, () => render());
  const confirm = document.getElementById('mm-crop-confirm');
  const cropper = attachDropAndCrop({
    dropEl: document.getElementById('mm-crop-drop'), previewEl: document.getElementById('mm-crop-preview'), cropWrapEl: document.getElementById('mm-crop-wrap'), canvasId: 'mm-crop-canvas', statusEl: document.getElementById('mm-crop-status'), clearBtnEl: document.getElementById('mm-crop-clear'), initialUrl: _esc(item.imageUrl || ''),
    maxDisplayW:560, maxDisplayH:Math.max(164,window.innerHeight * .48), previewMaxH:310, ratio: { w: 4, h: 3 }, output: { maxW: 1200, target: 700_000 },
  });
  document.getElementById('mm-crop-cancel').addEventListener('click', () => popModal());
  confirm.addEventListener('click', async () => {
    const wrap = document.getElementById('mm-crop-wrap');
    if (wrap.style.display !== 'none' && !cropper.confirm()) return;
    const result = cropper.getResult();
    if (result === undefined) { popModal(); return; }
    confirm.disabled = true;
    const ok = await saveField('imageUrl',result || '',{ rerender:false });
    if (ok && item === current() && confirm.isConnected) popModal();
    else confirm.disabled = false;
  });
}

function installKeyboard() {
  const root = document.querySelector('.mm');
  if (!root || root.dataset.keysBound) return;
  root.dataset.keysBound = 'true';
  // La largeur change quand la colonne de paramètres passe sous le récit.
  if (globalThis.CSS?.supports('field-sizing','content')) {
    root.querySelectorAll('textarea.ed-in').forEach(area => { area.dataset.noAutoGrow = ''; });
  }
  root.addEventListener('click', event => {
    const out = event.target.closest('[data-action]');
    if (!out || MM.draft || !delayLeaving(() => {
      const currentButton = root.isConnected ? out : document.querySelector(`.mm [data-action="${CSS.escape(out.dataset.action)}"]`);
      currentButton?.click();
    })) return;
    event.preventDefault();
    event.stopPropagation();
  },true);
  root.addEventListener('input',event => {
    if (MM.deferred) { MM.deferred = null; paintSave(); }
    const field = event.target.dataset.field;
    if (!MM.draft || !field || !event.target.matches('.ed-in')) return;
    current()[field] = event.target.value;
    if (field === 'titre') root.querySelector('[data-mm-action="create"]').disabled = !event.target.value.trim();
  });
  root.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && MM.menu) { event.preventDefault(); event.stopPropagation(); closeMenu(); return; }
    if (!MM.menu && event.key === 'Enter' && (event.target.matches('.mm-title') || (MM.draft && event.ctrlKey))) {
      event.preventDefault();
      event.target.blur();
      if (event.ctrlKey && MM.draft) createDraft();
      return;
    }
    if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && !MM.menu && !isTypingTarget(event.target)) navigateMission(event.key === 'ArrowLeft' ? -1 : 1);
  }, true);
}

export async function openMissionSheet(id = null, { onDeleted = null, act = null, axisColors = null } = {}) {
  if (!id && !STATE.isAdmin) return;
  const token = ++MM.openToken;
  await ensureData();
  if (token !== MM.openToken) return;
  MM.onDeleted = onDeleted;
  MM.axisColors = axisColors;
  MM.stack = []; MM.menu = null; MM.query = ''; MM.pending = 0; MM.failed.clear(); MM.confirm = ''; MM.save = 'idle';
  MM.edits.clear(); MM.deferred = null;
  if (id) {
    const item = storyById(id); if (!item) { showNotif('Mission introuvable.', 'error'); return; }
    MM.id = id; MM.item = { ...item, liens: [...(Array.isArray(item.liens) ? item.liens : [])] }; MM.draft = false;
  } else {
    const activeAct = act && MM.acts.includes(act) ? act : 'Acte I';
    const maxOrder = Math.max(0, ...stories().filter(item => (item.acte || 'Acte I') === activeAct).map(item => Number(item.ordre) || 0));
    MM.id = null; MM.draft = true; MM.item = { id: '', type: 'mission', titre: '', acte: activeAct, axe: '', date: '', lieu: '', description: '', imageUrl: '', statut: 'En cours', visibleJoueurs: true, liens: [], ordre: maxOrder + 1, participants: [] };
  }
  openModal('', '<div id="mission-modal-host"></div>');
  setModalCloseGuard(guardClose);
  render({ resetScroll: true, focus: MM.draft ? '.mm-title' : '' });
}
