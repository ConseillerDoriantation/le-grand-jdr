// ══════════════════════════════════════════════════════════════════════════════
// CHARACTERS / JOURNAL.JS — Onglet « Journal » (Notes / Quêtes / Relations)
//
// Extrait de characters.js. Trois sous-onglets partageant le même conteneur.
// Re-render via le seam charSession.renderTab('journal', …) (équivalent à
// _renderTabV3('journal', …) — 'journal' ∈ V3_TABS ; le routeur lit le sous-onglet
// courant via getCurrentJournalSub()).
//
// Rendu dans la fiche et édition des notes via le même éditeur que le profil.
// ══════════════════════════════════════════════════════════════════════════════
import { STATE } from '../../core/state.js';
import { charSession } from '../../shared/char-session.js';
import { sameJsonData } from '../../shared/clone.js';
import { getCachedCollection, loadCollection, updateInCol } from '../../data/firestore.js';
import { characterMilestones } from '../../shared/character-history.js';
import { localDayKey } from '../../shared/format.js';
import { _esc, plural } from '../../shared/html.js';
import { noteCategories, journalEntries, journalMatches, reorderedJournal } from './journal-index.js';
import { showNotif } from '../../shared/notifications.js';
import { trySave } from '../../shared/crud.js';
import { makeSortable } from '../../shared/sortable-helper.js';
import { quillEditorHtml, bindQuillEditors } from '../../shared/rich-text-quill.js';
import { saveNote, scheduleNoteAutosave, syncCharNotes } from './tabs.js';
import { richTextContentHtml } from '../../shared/rich-text.js';
// Échelle partagée Relations / PNJ (clés historiques conservées) :
// {k:'ennemi',lbl:'Hostile'}, {k:'mefiance',lbl:'Méfiant'}, {k:'neutre',lbl:'Neutre'},
// {k:'allie',lbl:'Amical'}, {k:'lien',lbl:'Allié'}.
import {
  renderCharRelations, relationPendingCount, bindRelationKeyboard,
  _csV3AddRelation, _csRelCloseAdd, _csRelSearch, _csRelAddSearch, _csRelLinkSearch,
  _csRelRetry, _csRelReset, _csRelFilter, _csRelSort, _csRelToggle,
  _csRelSetLevel, _csRelLabels, _csRelSuggestion, _csRelFieldInput, _csRelFieldBlur,
  _csRelDelete, _csRelPick, _csRelRespond, _csRelPickFree, _csRelLink,
} from './relations.js';

// État module-local (préservé au re-render, comme dans characters.js)
let _currentJournalSub = 'notes';
let _openNote = null;
bindRelationKeyboard();

// Sous-onglet Journal courant — lu par le routeur d'onglets de characters.js.
export function getCurrentJournalSub() { return _currentJournalSub; }

// Naviguer dans le sélecteur ne doit pas abandonner une quête en cours.
// Pas de persistance sur l'appareil : les brouillons restent propres à la session.
const _journals = new Map();
let _journalSession;
const _journalScope = c => [STATE.user?.uid, STATE.adventure?.id, c?.id].join('|');
function _state(c) {
  const session = [STATE.user?.uid, STATE.adventure?.id].join('|');
  if (session !== _journalSession) {
    _journals.clear();
    _journalSession = session;
  }
  const scope = _journalScope(c);
  if (!_journals.has(scope)) {
    _journals.set(scope, { scope, selected:null, reading:false,
      notes:{ query:'', filter:'' }, quetes:{ query:'', filter:'' } });
  }
  const ui = _journals.get(scope);
  if (ui.quest?.saved) ui.quest = null;
  return ui;
}

const journalIcon = name => `<svg aria-hidden="true" class="nav-icon"><use href="./assets/img/icons.svg#icon-${name}"/></svg>`;
const grip = '<span class="jr-grip" title="Glisser pour réordonner" aria-hidden="true">⠿</span>';
const pencil = '<svg aria-hidden="true" class="nav-icon" viewBox="0 0 24 24"><path d="m15 5 4 4M4 20l5-1L21 7l-4-4L5 15z"/></svg>';

function _options(items, selected) {
  return Object.entries(items).map(([v, label]) => `<option value="${_esc(v)}"${v === selected ? ' selected' : ''}>${_esc(label)}</option>`).join('');
}
function _journalTools(c, sub) {
  const notes = sub === 'notes';
  if (!(notes ? c.notesList : c.quetes)?.length) return '';
  const { query, filter } = _state(c)[sub];
  const options = notes
    ? { '':'Toutes les catégories', ...noteCategories, none:'Sans catégorie' }
    : { '':'Toutes les quêtes', urgent:'Prioritaires' };
  const placeholder = notes ? 'Rechercher dans les notes' : 'Rechercher une quête';
  return `<div class="jr-tools">
    <label class="jr-search">${journalIcon('search')}<input type="search" autocomplete="off" data-input="csJournalFilter" aria-label="${placeholder}" placeholder="${placeholder}" value="${_esc(query)}"></label>
    <select aria-label="${notes ? 'Catégorie de note' : 'Priorité des quêtes'}" data-change="csJournalFilter">${_options(options, filter)}</select>
  </div>`;
}

function _journalContent(c, canEdit, sub) {
  const notes = sub === 'notes';
  const all = journalEntries(notes ? c.notesList : c.quetes, sub);
  const draft = !notes && canEdit && _state(c).quest;
  if (!all.length && !draft) return `<div class="jr-empty">${journalIcon(notes ? 'book' : 'compass')}
    <h3>${notes ? 'Aucune note' : 'Aucune quête'}</h3>
    <p>${canEdit ? (notes ? 'Garde une trace des rencontres et des indices de la partie.' : 'Ajoute un objectif pour en suivre la progression.') : 'Ce journal est vide pour le moment.'}</p>
  </div>`;
  const { query, filter } = _state(c)[sub];
  const rows = journalMatches(all, query, filter);
  if (!rows.length && !draft) return `<div class="jr-empty" role="status"><h3>Aucun résultat</h3>
    <button type="button" class="jr-btn" data-action="csJournalReset">Effacer les filtres</button></div>`;
  const canSort = canEdit && !draft && rows.length === all.length;
  return notes ? renderCharNotesV3(c, rows, canEdit, canSort) : renderJournalQuetes(c, rows, canEdit, canSort);
}

export async function _csJournalFilter(reset = false) {
  const c = charSession.getCurrentChar();
  const sub = _currentJournalSub;
  const root = document.querySelector('#char-tab-content .journal-shell');
  if (!root || !c || sub === 'relations' || sub === 'parcours') return;
  if (_openNote != null) {
    if (!await _flushOpenNote() || !root.isConnected) return;
    _openNote = null;
  }
  const search = root.querySelector('.jr-search input');
  const kinds = root.querySelector('.jr-tools select');
  if (!search || !kinds) return;
  if (reset) { search.value = ''; kinds.value = ''; }
  const ui = _state(c);
  ui[sub] = { query:search.value, filter:kinds.value };
  ui.reading = false;
  const canEdit = charSession.getCanEditChar();
  root.querySelector('#journal-body').innerHTML = _journalContent(c, canEdit, sub);
  bindJournal(c, canEdit);
}

function renderMilestones(c) {
  const categories = {progress:'Progression', gear:'Équipement', magic:'Sorts', bonds:'Relations', missions:'Missions'};
  const groups = getCachedCollection('quests');
  const story = getCachedCollection('story');
  // La fiche en cours peut encore être celle d'avant la confirmation de
  // sauvegarde, notamment après un changement d'onglet sans rechargement.
  const live = getCachedCollection('characters')?.find(row => row.id === c.id);
  const events = characterMilestones(live || c,groups,story);
  const days = new Map();
  for (const event of events) {
    const time = new Date(Number(event.at));
    const day = +time > 0 ? localDayKey(time) : '';
    if (!days.has(day)) days.set(day,{ time, list:[] });
    days.get(day).list.push(event);
  }
  const choices = Object.entries(categories).filter(([id]) => events.some(e => e.kind === id));
  const filters = choices.map(([id,label]) => `<option value="${id}">${label}</option>`).join('');
  const timelines = [...days].map(([day, {time,list}]) => `<section>
    <h3>${day ? time.toLocaleDateString('fr-FR',{year:'numeric', month:'long',day:'numeric'}) : 'Date non précisée'}</h3>
    ${list.map(e => `<div data-event="${_esc(e.kind)}"><small>${_esc(categories[e.kind] || 'Fiche')}</small>
      <b>${_esc(e.title)}</b><span>${_esc(e.detail)}</span></div>`).join('')}</section>`).join('');
  return `<div class="jr-timeline">
    <header><div><h3>Parcours · ${_esc(c.nom)}</h3>
      <p>Les 40 derniers changements de fiche, les acquisitions${groups && story ? ' et les missions terminées.' : '.'}</p>
    </div>${filters ? `<select aria-label="Filtrer le parcours"><option value="">Tous les événements</option>${filters}</select>` : ''}
      ${groups && story ? '' : '<button type="button" class="btn btn-sm" data-load-missions>Inclure les missions</button>'}
      <button type="button" class="btn btn-sm" data-journal-recovery aria-haspopup="dialog">Corbeille</button></header>
    ${timelines || '<p>Les prochains changements apparaîtront ici automatiquement.</p>'}
  </div>`;
}

function renderCharJournal(c, canEdit, sub = 'notes') {
  const subTab = canEdit && sub === 'parcours' ? sub : ['notes','quetes','relations'].includes(sub) ? sub : 'notes';
  const pendingCount = relationPendingCount(c, canEdit);
  const counts = {
    notes:     (c.notesList || []).length,
    quetes:    (c.quetes || []).length,
    relations: (c.relations || []).length,
  };
  const bodyHtml = subTab === 'parcours' ? renderMilestones(c)
    : subTab === 'relations' ? renderCharRelations(c, canEdit) : _journalContent(c, canEdit, subTab);
  const actionHtml = !canEdit || subTab === 'parcours' ? ''
    : subTab === 'notes'
      ? `<button type="button" class="section-action journal-add" data-action="csV3AddNote"><span>＋</span> Nouvelle note</button>`
      : subTab === 'quetes'
        ? `<button type="button" class="section-action journal-add" data-action="addQuete"><span>＋</span> Nouvelle quête</button>`
        : `<button type="button" class="section-action journal-add" data-action="csV3AddRelation" data-id="${c.id}"><span>＋</span> Nouvelle relation</button>`;

  return `<section class="journal-shell" data-section="${subTab}">
    <header class="journal-toolbar">
      <nav class="journal-tabs" aria-label="Sections du journal">
        <button type="button" class="journal-tab ${subTab==='notes'?'on':''}" ${subTab==='notes'?'aria-current="page"':''} data-action="csV3JournalSub" data-sub="notes">
          <span class="journal-tab-icon"><svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-book"/></svg></span><span>Notes</span><span class="journal-tab-count">${counts.notes}</span>
        </button>
        <button type="button" class="journal-tab ${subTab==='quetes'?'on':''}" ${subTab==='quetes'?'aria-current="page"':''} data-action="csV3JournalSub" data-sub="quetes">
          <span class="journal-tab-icon"><svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-compass"/></svg></span><span>Quêtes</span><span class="journal-tab-count">${counts.quetes}</span>
        </button>
        <button type="button" class="journal-tab ${subTab==='relations'?'on':''}" ${subTab==='relations'?'aria-current="page"':''} data-action="csV3JournalSub" data-sub="relations">
          <span class="journal-tab-icon"><svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-users"/></svg></span><span>Relations</span><span class="journal-tab-count">${counts.relations}</span>${pendingCount ? `<span class="journal-tab-pending" title="${plural(pendingCount, 'lien')} sans réponse">${pendingCount}</span>` : ''}
        </button>
        ${canEdit ? `<button type="button" class="journal-tab ${subTab==='parcours'?'on':''}" ${subTab==='parcours'?'aria-current="page"':''} data-action="csV3JournalSub" data-sub="parcours">
          <span class="journal-tab-icon"><svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-clock"/></svg></span><span>Parcours</span>
        </button>` : ''}
      </nav>
      ${subTab === 'relations' || subTab === 'parcours' ? '' : _journalTools(c, subTab)}
      ${actionHtml}
    </header>
    <div id="journal-body" class="journal-body">${bodyHtml}</div>
  </section>`;
}

async function _csV3JournalSub(sub) {
  if (_currentJournalSub === sub) return;
  if (_currentJournalSub === 'notes' && !await _flushOpenNote()) return;
  _openNote = null;
  _currentJournalSub = sub;
  const c = charSession.getCurrentChar(); const canEdit = charSession.getCanEditChar();
  if (!c) return;
  // Rebuild juste l'onglet Journal sans recharger toute la fiche
  const area = document.getElementById('char-tab-content');
  if (area) {
    area.innerHTML = renderCharJournal(c, canEdit, sub);
    bindJournal(c, canEdit);
    area.scrollTop = 0;
    area.querySelector(`.journal-tab[data-sub="${sub}"]`)?.focus({ preventScroll: true });
  }
}

const journalTrash = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M9 6V3h6v3m3 0-1 15H7L6 6m4 5v6m4-6v6"/></svg>';

// Deux listes restent visibles même si l'une est vide (cible de dépôt).
function _questFields(c, { index, data:q }) {
  return `
    <div class="jr-editor jr-quest-editor" data-char-id="${_esc(c.id)}" data-index="${index ?? ''}">
      <header class="jr-wide jr-edit-head">
        <strong>${index == null ? 'Nouvelle quête' : 'Modifier la quête'}</strong>
        <div class="jr-actions">
          <button type="button" class="jr-btn" data-action="cancelQuete">Annuler</button>
          <button type="button" class="jr-btn primary" data-action="saveQuete" data-idx="${index ?? ''}">${index == null ? 'Créer la quête' : 'Enregistrer'}</button>
        </div>
      </header>
      <label class="jr-wide">Nom de la quête
        <input id="q-nom" required value="${_esc(q.nom ?? q.titre ?? '')}" placeholder="Ex. Les disparus du port">
      </label>
      <label class="jr-wide">Objectif
        <textarea id="q-desc" rows="3" placeholder="Que reste-t-il à accomplir ?">${_esc(q?.description || '')}</textarea>
      </label>
      <label>Type
        <input id="q-type" value="${_esc(q?.type || '')}" placeholder="Principale, secondaire…">
      </label>
      <label>Récompense
        <input id="q-reward" value="${_esc(q?.recompense || '')}" placeholder="Ex. 250 XP et 80 or">
      </label>
      <label class="jr-wide">Contexte
        <input id="q-meta" value="${_esc(q?.contexte || '')}" placeholder="Qui, où, quand…">
      </label>
      <label class="jr-wide jr-urgent"><input type="checkbox" id="q-urgent" ${q.urgent ? 'checked' : ''}> Prioritaire</label>
    </div>`;
}

function renderJournalQuetes(c, rows, canEdit, canSort) {
  const draft = canEdit && _state(c).quest;
  function card({ data:q, title, index:idx }) {
    if (draft && draft.index === idx) return _questFields(c, draft);
    const urgent = q.urgent && !q.valide;
    const label = (q.valide ? 'Rouvrir' : 'Accomplir') + ' : ' + title;
    const meta = [q.type, q.contexte].filter(Boolean).map(_esc).join(' · ');
    return `<article class="jr-quest" data-quest-idx="${idx}">
      ${canSort ? grip : ''}
      ${canEdit
        ? `<button type="button" class="jr-tick" data-action="toggleQuete" data-idx="${idx}" aria-label="${_esc(label)}" title="${_esc(label)}">${q.valide ? '✓' : ''}</button>`
        : `<span class="jr-tick">${q.valide ? '✓' : ''}</span>`}
      <div class="jr-quest-copy">
        <h4>${_esc(title)}${urgent ? '<span class="jr-priority">Prioritaire</span>' : ''}</h4>
        ${meta ? `<small>${meta}</small>` : ''}
        ${q.description ? `<p>${_esc(q.description)}</p>` : ''}
        ${q.recompense ? `<div class="jr-reward"><span>Récompense</span> ${_esc(q.recompense)}</div>` : ''}
      </div>
      ${canEdit ? `<div class="jr-actions">
        <button type="button" class="jr-btn" data-action="editQuete" data-idx="${idx}" title="Modifier" aria-label="Modifier la quête ${_esc(title)}">${pencil}</button>
        <button type="button" class="jr-btn jr-remove" data-action="deleteQuete" data-idx="${idx}" title="Supprimer" aria-label="Supprimer la quête ${_esc(title)}">${journalTrash}</button>
      </div>` : ''}
    </article>`;
  }
  function column(done) {
    const group = rows.filter(r => !!r.data.valide === done);
    return `<section class="jr-column">
      <h3>${done ? 'Accomplies' : 'En cours'} <span>${group.length}</span></h3>
      <div class="jr-quests" data-quest-list="${done ? 'done' : 'open'}">
        ${!done && draft && !rows.some(row => row.index === draft.index) ? _questFields(c, draft) : ''}
        ${group.map(card).join('')}
        ${group.length || (!done && draft) ? '' : `<p class="jr-placeholder">${done ? 'Aucune quête accomplie.' : 'Aucune quête en cours.'}</p>`}
      </div>
    </section>`;
  }
  return `<div class="jr-board" data-sortable="${canSort}">${column(false)}${column(true)}</div>`;
}

export function editJournalQuest(index = null) {
  const c = charSession.getCurrentChar();
  const ui = c && _state(c);
  if (!ui || !charSession.getCanEditChar() || _currentJournalSub !== 'quetes') return;
  if (ui.quest && ui.quest.index !== index && ui.quest.changed) {
    showNotif('Enregistre ou annule la quête en cours de modification.', 'info');
  } else if (ui.quest?.index !== index) {
    const current = index == null ? {} : c.quetes?.[index];
    if (!current) return;
    ui.quest = { index, data:{ ...current }, original:{ ...current } };
  }
  _refreshJournal(c);
  const title = document.getElementById('q-nom');
  title?.closest('.jr-quest-editor')?.scrollIntoView({ block:'nearest' });
  title?.focus({ preventScroll:true });
}

export function cancelJournalQuest() {
  const c = charSession.getCurrentChar();
  if (!c || !_state(c).quest) return;
  const { index } = _state(c).quest;
  _state(c).quest = null;
  _refreshJournal(c);
  const sel = index == null ? '[data-action=addQuete]' : `[data-action=editQuete][data-idx="${index}"]`;
  document.querySelector(sel)?.focus({ preventScroll:true });
}

export function getJournalQuestDraft(c) {
  return c && _state(c).quest;
}

function _bindQuestEditor(c, root) {
  const form = root.querySelector('.jr-quest-editor');
  const draft = _state(c).quest;
  const shell = root.closest('.journal-shell');
  for (const control of shell.querySelectorAll('.jr-tools input,.jr-tools select,[data-action=addQuete]')) {
    control.disabled = !!form;
  }
  if (!form || !draft) return;
  form.addEventListener('input', () => {
    const value = id => form.querySelector('#q-' + id).value;
    Object.assign(draft.data, {
      nom:value('nom'), description:value('desc'), type:value('type'),
      recompense:value('reward'), contexte:value('meta'), urgent:form.querySelector('#q-urgent').checked,
    });
    draft.changed = true;
    form.dataset.quillDirty = 'true';
  });
  form.addEventListener('keydown', e => {
    if (e.isComposing || e.defaultPrevented) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      cancelJournalQuest();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      form.querySelector('[data-action=saveQuete]')?.click();
    }
  });
  if (draft.changed) form.dataset.quillDirty = 'true';
  for (const btn of root.querySelectorAll('.jr-quest button')) btn.disabled = true;
}

// Le tri est suspendu tant que des lignes sont masquées. Les listes sont
// réindexées dès la fin du geste, avant d'autoriser une nouvelle interaction.
let _sortables = [];
export function releaseJournal() {
  if (_openNote != null) {
    const ui = _state(charSession.getCurrentChar());
    saveNote(_openNote, { silent:true, onFailure:draft => {
      ui.failedNote = draft;
      recoverNote(charSession.getCurrentChar(), ui, document.getElementById('journal-body'));
    } });
    _openNote = null;
  }
  _destroySortables();
}
function _destroySortables() {
  _sortables.forEach(s => s?.destroy());
  _sortables = [];
}
export function bindJournal(c, canEdit) {
  _destroySortables();
  const root = document.getElementById('journal-body');
  if (!root || !canEdit) return;
  const picker = root.querySelector('.jr-timeline select');
  const timeline = root.querySelector('.jr-timeline');
  if (timeline) {
    const refresh = () => {
      if (!root.isConnected || !root.querySelector('.jr-timeline') || _journalScope(c) !== _journalScope(charSession.getCurrentChar())) return;
      const filter = root.querySelector('.jr-timeline select')?.value;
      root.innerHTML = renderMilestones(c);
      bindJournal(c,canEdit);
      const next = root.querySelector('.jr-timeline select');
      if (filter && next && [...next.options].some(o => o.value === filter)) {
        next.value = filter;
        next.onchange();
      }
    };
    timeline.querySelector('[data-journal-recovery]').onclick = async () => {
      const { openRecovery } = await import('../../shared/recovery.js');
      if (timeline.isConnected) await openRecovery(refresh);
    };
    const load = timeline.querySelector('[data-load-missions]');
    if (load) load.onclick = async () => {
      load.disabled = true;
      try {
        await Promise.all(['quests','story'].map(col => loadCollection(col,{throwOnError:true})));
        refresh();
      } catch { showNotif('Impossible de charger les missions.','error'); }
      finally { load.disabled = false; }
    };
    if (!picker) return;
  }
  if (picker) {
    picker.onchange = () => {
      for (const entry of root.querySelectorAll('[data-event]')) entry.hidden = !!picker.value && entry.dataset.event !== picker.value;
      for (const day of root.querySelectorAll('.jr-timeline section')) day.hidden = !day.querySelector('[data-event]:not([hidden])');
    };
    return;
  }
  const notes = _currentJournalSub === 'notes';
  if (notes && recoverNote(c, _state(c), root)) return;
  if (_currentJournalSub === 'quetes') _bindQuestEditor(c, root);
  const key = notes ? 'notesList' : 'quetes';
  const entries = c[key];
  for (const list of root.querySelectorAll('.jr-directory[data-sortable=true], .jr-board[data-sortable=true] .jr-quests')) {
    _sortables.push(makeSortable(list, {
      ...(notes ? {} : { group:'cs-quetes' }),
      ghostClass:'jr-ghost', chosenClass:'jr-chosen', dragClass:'jr-drag',
      draggable:notes ? '.jr-note' : '.jr-quest', handle:'.jr-grip',
      animation:160, fallbackOnBody:false,
      onEnd:evt => {
        if (evt.from !== evt.to || evt.oldIndex !== evt.newIndex) _saveOrder(root, c, key, entries);
      },
    }));
  }
}

async function _saveOrder(root, c, key, previous) {
  const notes = key === 'notesList';
  const current = charSession.getCurrentChar();
  if (!root.isConnected || c.id !== current?.id || !charSession.getCanEditChar()) return;
  const order = notes
    ? [...root.querySelectorAll('.jr-note')].map(el => ({ index:Number(el.dataset.noteIdx) }))
    : [...root.querySelectorAll('.jr-quest')].map(el => ({
      index:Number(el.dataset.questIdx), done:el.closest('[data-quest-list]').dataset.questList === 'done',
    }));
  const next = reorderedJournal(previous, order);
  if (!next || !sameJsonData(current[key], previous)) {
    charSession.renderTab('journal', current, true);
    return;
  }
  const ui = _state(c);
  const oldIndex = ui.selected ?? 0;
  if (notes) ui.selected = order.findIndex(row => row.index === oldIndex);
  current[key] = next;
  if (notes) syncCharNotes(current);
  _refreshJournal(current);
  try { await updateInCol('characters', c.id, { [key]:next }); }
  catch (e) {
    console.error('[journal] tri', e);
    if (current[key] === next) {
      current[key] = previous;
      if (notes) { syncCharNotes(current); ui.selected = oldIndex; }
      _refreshJournal(current);
    }
    showNotif('Le nouvel ordre n’a pas pu être enregistré.', 'error');
  }
}

function _refreshJournal(c) {
  if (charSession.getCurrentChar()?.id !== c.id || charSession.getCurrentCharTab() !== 'journal') return;
  const root = document.getElementById('journal-body');
  if (!root || ['relations','parcours'].includes(_currentJournalSub)) return;
  const canEdit = charSession.getCanEditChar();
  const before = [...root.querySelectorAll('.jr-directory,.jr-reader,.jr-quests')].map(node => node.scrollTop);
  root.innerHTML = _journalContent(c, canEdit, _currentJournalSub);
  bindJournal(c, canEdit);
  root.querySelectorAll('.jr-directory,.jr-reader,.jr-quests').forEach((el, i) => { el.scrollTop = before[i] || 0; });
}

export function refreshQuests(c, reveal = null) {
  if (charSession.getCurrentChar()?.id !== c.id || _currentJournalSub !== 'quetes') return;
  const count = document.querySelector('.journal-tab[data-sub=quetes] .journal-tab-count');
  if (!count) return;
  count.textContent = String(c.quetes?.length || 0);
  const withSearch = !!document.querySelector('.jr-tools');
  if (withSearch !== !!c.quetes.length) {
    _state(c).quetes = { query:'', filter:'' };
    charSession.renderTab('journal', c, charSession.getCanEditChar());
  } else if (reveal != null) _csJournalFilter(true);
  else _refreshJournal(c);
  if (reveal != null) document.querySelector(`[data-quest-idx="${reveal}"]`)?.scrollIntoView({ block:'nearest' });
}

function _noteReader(note, index, canEdit) {
  const title = note.titre || 'Note sans titre';
  const category = noteCategories[note.categorie] || note.categorie;
  const meta = [category && `<b>${_esc(category)}</b>`, note.date && _esc(note.date)].filter(Boolean).join(' · ');
  return `<header>
    <button class="jr-btn jr-back" type="button" data-action="csJournalList">‹ Notes</button>
    <span>${meta}</span>
    ${canEdit ? `<div class="jr-actions">
      <button class="jr-btn" type="button" data-action="csV3ToggleNote" data-idx="${index}">${pencil} Modifier</button>
      <button class="jr-btn jr-remove" type="button" aria-label="Supprimer la note" title="Supprimer" data-action="csV3DeleteNote" data-idx="${index}">${journalTrash}</button>
    </div>` : ''}
  </header>
  <h2>${_esc(title)}</h2>
  ${richTextContentHtml({ html:note.contenu, className:'jr-prose', fallback:'<em>Cette note est vide.</em>' })}`;
}

function renderCharNotesV3(c, rows, canEdit, canSort) {
  const ui = _state(c);
  const selected = rows.find(row => row.index === ui.selected) || rows[0];
  const listing = rows.map(({ title, category, index, body, data }) => `<div class="jr-note" data-note-idx="${index}">
    ${canSort ? grip : ''}
    <button type="button" class="jr-preview" data-action="csReadNote" data-idx="${index}" aria-pressed="${index === selected.index}">
      <strong>${_esc(title)}</strong>
      <span>${_esc(body.slice(0,200) || 'Aucun texte')}</span>
      ${category || data.date ? `<small>${[category,data.date].filter(Boolean).map(_esc).join(' · ')}</small>` : ''}
    </button>
  </div>`).join('');
  return `<div class="jr-notebook" data-reading="${ui.reading}">
    <div class="jr-directory" data-sortable="${canSort}">${listing}</div>
    <article class="jr-reader" tabindex="-1">${_noteReader(selected.data, selected.index, canEdit)}</article>
  </div>`;
}

export async function _csJournalRead(idx) {
  const c = charSession.getCurrentChar();
  const book = document.querySelector('#journal-body .jr-notebook');
  if (!book || !c) return;
  if (_openNote != null) {
    const previous = _openNote;
    if (!await _flushOpenNote() || !book.isConnected) return;
    _refreshNoteOverview(previous, charSession.getCurrentChar()?.notesList?.[previous]);
    _openNote = null;
    bindJournal(c, charSession.getCanEditChar());
  }
  const ui = _state(c);
  const reader = book.querySelector('.jr-reader');
  ui.reading = idx != null;
  book.dataset.reading = String(ui.reading);
  if (!ui.reading) {
    const row = book.querySelector('.jr-preview[aria-pressed=true]');
    row?.focus({ preventScroll:true });
    row?.scrollIntoView({ block:'nearest' });
    return;
  }
  if (!c.notesList[idx]) return;
  ui.selected = idx;
  delete book.dataset.editing;
  for (const b of book.querySelectorAll('.jr-preview')) b.setAttribute('aria-pressed', Number(b.dataset.idx) === idx ? 'true' : 'false');
  reader.innerHTML = _noteReader(c.notesList[idx], idx, charSession.getCanEditChar());
  reader.scrollTop = 0;
  if (!book.querySelector('.jr-directory').getClientRects().length) {
    reader.focus({ preventScroll:true });
    book.scrollIntoView({ block:'start' });
  }
}

function _noteEditorHtml(c, note, index) {
  const options = { '':'Sans catégorie', ...noteCategories };
  if (note.categorie && !Object.hasOwn(options, note.categorie)) options[note.categorie] = note.categorie;
  return `<div class="jr-editor jr-note-editor" data-char-id="${_esc(c.id)}">
    <header>
      <select id="note-category-${index}" aria-label="Catégorie de note">${_options(options, note.categorie || '')}</select>
      <span>${_esc(note.date || '')}</span>
      <div class="jr-actions">
        <button type="button" class="jr-btn" data-action="csV3CloseNote">Lecture</button>
        <button type="button" class="jr-btn primary" data-action="csV3SaveOpenNote">Enregistrer</button>
      </div>
    </header>
    <input id="note-title-${index}" type="text" value="${_esc(note.titre || '')}" aria-label="Titre de la note"
      placeholder="Titre de la note" autocomplete="off">
    ${quillEditorHtml({ id:`note-area-${index}`, html:note.contenu || '', placeholder:'Écris ta note ici…', minHeight:220 })}
  </div>`;
}

// Le journal peut être démonté avant la réponse de sauvegarde.
// Restaurer sur la même note seulement, jamais sur sa remplaçante après un tri.
function recoverNote(c, ui, root) {
  const draft = ui.failedNote;
  if (!draft || _openNote != null || !root?.isConnected || !charSession.getCanEditChar()
    || _currentJournalSub !== 'notes' || _journalScope(charSession.getCurrentChar()) !== ui.scope) return false;
  const list = c.notesList || [];
  const idx = sameJsonData(list[draft.idx], draft.original) ? draft.idx
    : list.findIndex(note => sameJsonData(note, draft.original));
  if (idx === -1) {
    showNotif('Cette note a changé. Ton brouillon peut être enregistré séparément.', 'warning', {
      duration:12000, action:{ label:'Sauver une copie', onClick:async () => {
        const current = charSession.getCurrentChar();
        if (_journalScope(current) !== ui.scope || !charSession.getCanEditChar()
          || draft !== ui.failedNote || !await _flushOpenNote()) return;
        const notesList = [...(current.notesList || []), draft.note];
        if (!await trySave('characters', current.id, { notesList })) return;
        current.notesList = notesList;
        syncCharNotes(current);
        delete ui.failedNote;
        ui.selected = notesList.length - 1;
        if (root.isConnected) _refreshJournal(current);
        showNotif('Copie enregistrée.', 'success');
      } },
    });
    return false;
  }
  if (!root.querySelector('.jr-notebook')) return false;
  delete ui.failedNote;
  _editInlineNote(c, idx, draft.note);
  showNotif('Brouillon récupéré. Enregistre la note pour réessayer.', 'info');
  return true;
}

async function _flushOpenNote() {
  if (!Number.isInteger(_openNote) || !document.getElementById(`note-title-${_openNote}`)) return true;
  return saveNote(_openNote, { silent:true });
}

function _editInlineNote(c, idx, recovered) {
  const note = recovered || c.notesList?.[idx];
  const book = document.querySelector('#journal-body .jr-notebook');
  if (!note || !book || !charSession.getCanEditChar()) return;
  const ui = _state(c);
  ui.selected = _openNote = idx;
  ui.reading = true;
  book.dataset.reading = 'true';
  book.dataset.editing = 'true';
  _destroySortables();
  const reader = book.querySelector('.jr-reader');
  reader.innerHTML = _noteEditorHtml(c, note, idx);
  reader.scrollTop = 0;
  const editor = reader.querySelector('.jr-editor');
  const title = editor.querySelector('input');
  // La catégorie et les actions peuvent passer à la ligne. Garder les
  // outils de rédaction juste sous le bandeau fixe, même après redimensionnement.
  const heading = editor.querySelector('header');
  if (heading && typeof ResizeObserver !== 'undefined') {
    const resize = new ResizeObserver(() => {
      if (!editor.isConnected) { resize.disconnect(); return; }
      editor.style.setProperty('--jr-note-heading',`${heading.offsetHeight}px`);
    });
    resize.observe(heading);
  }
  const changed = () => {
    editor.dataset.quillDirty = 'true';
    scheduleNoteAutosave(`note-area-${idx}`, saved => {
      if (saved && editor.isConnected) _refreshNoteOverview(idx, charSession.getCurrentChar()?.notesList?.[idx]);
    });
  };
  title.addEventListener('input', changed);
  editor.querySelector('select').addEventListener('change', changed);
  editor.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      editor.querySelector('[data-action=csV3SaveOpenNote]')?.click();
    }
  });
  bindQuillEditors(editor, { onUserEdit:changed }).then(() => {
    if (!recovered || !editor.isConnected) return;
    editor.dataset.quillDirty = 'true';
    const wrap = editor.querySelector('.rtq-wrap');
    if (wrap) wrap.dataset.quillDirty = 'true';
    const status = wrap?.querySelector('[data-rtq-status]');
    if (status) status.textContent = 'Brouillon récupéré';
  }).catch(error => {
    console.error('[journal] éditeur indisponible', error);
    if (editor.isConnected) showNotif('Impossible de charger l’éditeur. Le contenu de ta note est conservé.', 'error');
  });
  title.focus({ preventScroll:true });
  if (!book.querySelector('.jr-directory').getClientRects().length) book.scrollIntoView({ block:'start' });
}

async function _csV3ToggleNote(idx) {
  if (!await _flushOpenNote()) return;
  const c = charSession.getCurrentChar();
  if (c) _editInlineNote(c, idx);
}

async function _csV3SaveOpenNote() {
  const idx = _openNote;
  if (!Number.isInteger(idx) || !await _flushOpenNote()) return;
  _refreshNoteOverview(idx, charSession.getCurrentChar()?.notesList?.[idx]);
  showNotif('Note enregistrée.', 'success');
}

function _refreshNoteOverview(idx, note) {
  if (!note || _currentJournalSub !== 'notes') return;
  const row = document.querySelector(`.jr-preview[data-idx="${idx}"]`);
  if (!row) return;
  const [{ title, body, category }] = journalEntries([note], 'notes');
  row.querySelector('strong').textContent = title;
  row.querySelector('span').textContent = body.slice(0,200) || 'Aucun texte';
  const meta = row.querySelector('small') || row.appendChild(document.createElement('small'));
  meta.textContent = [category,note.date].filter(Boolean).join(' · ');
}

async function _csV3CloseNote() {
  const idx = _openNote;
  if (idx == null || !await _flushOpenNote() || idx !== _openNote) return;
  _openNote = null;
  const c = charSession.getCurrentChar();
  if (!c || _currentJournalSub !== 'notes') return;
  _refreshJournal(c);
  document.querySelector('.jr-reader [data-action=csV3ToggleNote]')?.focus({ preventScroll:true });
}

async function _csV3AddNote() {
  if (!charSession.getCanEditChar() || !await _flushOpenNote()) return;
  const c = charSession.getCurrentChar(); if (!c) return;
  const notes = Array.isArray(c.notesList) ? [...c.notesList] : [];
  notes.push({ titre: 'Nouvelle note', contenu: '', date: new Date().toLocaleDateString('fr-FR') });
  if (!await trySave('characters', c.id, { notesList:notes })) return;
  c.notesList = notes;
  syncCharNotes(c);
  if (charSession.getCurrentChar()?.id !== c.id || _currentJournalSub !== 'notes' || !document.querySelector('.journal-shell')) return;
  _openNote = null;
  const ui = _state(c);
  ui.selected = notes.length - 1;
  ui.notes = { query:'', filter:'' };
  charSession.renderTab('journal', c, charSession.getCanEditChar());
  _editInlineNote(c, ui.selected);
  document.getElementById(`note-title-${ui.selected}`)?.select();
  document.querySelector('.jr-preview[aria-pressed=true]')?.scrollIntoView({ block:'nearest' });
}

async function _csV3DeleteNote(idx) {
  const c = charSession.getCurrentChar();
  if (!charSession.getCanEditChar() || !c?.notesList?.[idx]) return;
  if (!await _flushOpenNote()) return;
  const notes = [...c.notesList];
  const scope = _state(c).scope;
  const [removed] = notes.splice(idx, 1);
  if (!await trySave('characters', c.id, { notesList:notes })) return;
  c.notesList = notes;
  syncCharNotes(c);
  if (charSession.getCurrentChar()?.id === c.id && _currentJournalSub === 'notes' && document.querySelector('.jr-reader')) {
    _state(c).selected = Math.max(0, Math.min(idx, notes.length - 1));
    charSession.renderTab('journal', c, charSession.getCanEditChar());
  }
  showNotif(`Note supprimée — ${removed.titre || 'Sans titre'}`, 'info', {
    duration:8000, action:{ label:'Annuler', onClick:async () => {
      if (_journalScope(charSession.getCurrentChar()) !== scope) {
        showNotif('Restauration impossible après un changement de fiche.', 'error');
        return;
      }
      const current = charSession.getCurrentChar();
      if (!await _flushOpenNote()) return;
      const target = current;
      const restored = [...target.notesList];
      restored.splice(Math.min(idx, restored.length), 0, removed);
      if (!await trySave('characters', c.id, { notesList:restored })) return;
      target.notesList = restored;
      syncCharNotes(target);
      if (_journalScope(charSession.getCurrentChar()) === scope && _currentJournalSub === 'notes' && document.querySelector('.journal-shell')) {
        _openNote = null;
        _state(target).selected = idx;
        charSession.renderTab('journal', target, charSession.getCanEditChar());
      }
    }},
  });
}
export {
  renderCharJournal,
  _csV3JournalSub, _csV3ToggleNote, _csV3AddNote, _csV3DeleteNote,
  _csV3SaveOpenNote, _csV3CloseNote,
};

export {
  _csV3AddRelation, _csRelCloseAdd, _csRelSearch, _csRelAddSearch, _csRelLinkSearch,
  _csRelRetry, _csRelReset, _csRelFilter, _csRelSort, _csRelToggle,
  _csRelSetLevel, _csRelLabels, _csRelSuggestion, _csRelFieldInput, _csRelFieldBlur,
  _csRelDelete, _csRelPick, _csRelRespond, _csRelPickFree, _csRelLink,
};
