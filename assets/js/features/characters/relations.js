import { STATE } from '../../core/state.js';
import { getCachedCollection, getCurrentAdventureId, loadCollection, loadCollectionWhere, getDocData, batchSaveInCol, updateInCol } from '../../data/firestore.js';
import {
  DEFAULT_AFFINITE_TYPE, _defaultAffiniteTypes, _sortAffiniteTypes, visibleNpcOpinion, npcFeeling, journalFeelingChanges,
} from '../../shared/npc-affinities.js';
import { charSession } from '../../shared/char-session.js';
import { getCharacterById } from '../../shared/character-state.js';
import { _esc, plural } from '../../shared/html.js';
import { showNotif } from '../../shared/notifications.js';
import { characterPortraitSrc } from '../../shared/portraits.js';
import {
  RELATION_LEVELS, cleanRelationLabel, compactRelation, compactRelations, normalizeRelationText,
  pendingRelations, reciprocalRelation, relationImage, relationKind, relationLevel, relationNameMatch,
  sortRelations,
} from './relations-utils.js';

const SUGGESTIONS = ['Ami fidèle', 'Famille', 'Mentor', 'Rival', 'Dette', 'Pacte'];
const COLORS = ['#9d6fff', '#4f8cff', '#ff9544', '#22c38e', '#ff5a7e', '#7dd3fc', '#f4c430', '#bca0ff'];
const UI = new Map();
const SAVE_TIMERS = new Map();
let _npcCandidates = null;
let _npcCandidatesPromise = null;

const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  chev: '<path d="m9 6 6 6-6 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  link: '<path d="M10 13.5a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1.2 1.2"/><path d="M14 10.5a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1.2-1.2"/>',
  net: '<circle cx="6" cy="7" r="3"/><circle cx="18" cy="7" r="3"/><circle cx="12" cy="18" r="3"/><path d="m8.5 9.5 2 5"/><path d="m15.5 9.5-2 5"/><path d="M9 7h6"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16.5 14a5 5 0 0 1 5 5"/>',
  book: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/>',
  feather: '<path d="M20 4a7 7 0 0 0-10 0L5 9v10h10l5-5a7 7 0 0 0 0-10z"/><path d="M15 9 3 21"/>',
  reply: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 5 5v6"/>',
};

function _icon(name, cls = '') {
  return `<svg class="rl-ic${cls ? ` ${cls}` : ''}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

function _state(c, canEdit) {
  _resetScope();
  let ui = UI.get(c.id);
  if (!ui) {
    ui = { q: '', level: 'all', sort: 'proximity', open: null, order: null, add: false, addQ: '', linkQ: '', detail: false };
    UI.set(c.id, ui);
  }
  ui.canEdit = canEdit;
  return ui;
}

function _char() {
  return charSession.getCurrentChar();
}

function _syncCharacter(c) {
  const active = charSession.getCurrentChar();
  if (active?.id === c.id && active !== c) active.relations = c.relations;
  const cached = (STATE.characters || []).find(item => item.id === c.id);
  if (cached && cached !== c) cached.relations = c.relations;
}

function _playerName(c) {
  return STATE.adventure?.memberProfiles?.[c?.uid]?.pseudo || c?.playerName || c?.joueur || c?.ownerPseudo || c?.pseudo || 'Joueur';
}

function _color(name) {
  let hash = 0;
  for (const char of normalizeRelationText(name)) hash = ((hash * 31) + char.charCodeAt(0)) >>> 0;
  return COLORS[hash % COLORS.length];
}

function _initial(name) {
  const clean = String(name || '?').replace(/^(?:(?:maître|maitre|dame|capitaine|mère|sœur|sire|le|la)\s+|l’)/i, '').trim();
  return (clean[0] || '?').toUpperCase();
}

function _view(c, rel, index) {
  const getChar = id => getCharacterById(id, null);
  const kind = relationKind(rel, getChar);
  const target = kind === 'pc' ? getChar(rel.charId) : null;
  const npc = kind === 'npc' ? _npcById(rel.npcId) : null;
  const name = target?.nom || npc?.nom || rel.nom || 'Sans nom';
  const sub = kind === 'pc'
    ? [rel.role || target?.classe, _playerName(target)].filter(Boolean).join(' · ')
    : (rel.role || npc?.role || (kind === 'npc' ? 'PNJ' : 'Sans fiche'));
  return {
    c, rel, index, kind, target, name, sub,
    level: relationLevel(rel.sent),
    label: cleanRelationLabel(rel.sentiment, rel.sent),
  };
}

function _reciprocal(c, view) {
  if (view.kind !== 'pc') return null;
  const rel = reciprocalRelation(view.target, c);
  if (!rel) return null;
  return { rel, level: relationLevel(rel.sent), label: cleanRelationLabel(rel.sentiment, rel.sent) };
}

function _highlight(value, query) {
  const text = String(value || '');
  const normalized = normalizeRelationText(text);
  const q = normalizeRelationText(query);
  if (!q) return _esc(text);
  const at = normalized.indexOf(q);
  if (at < 0) return _esc(text);
  return `${_esc(text.slice(0, at))}<mark class="rl-mk">${_esc(text.slice(at, at + q.length))}</mark>${_esc(text.slice(at + q.length))}`;
}

function _chip(level) {
  if (level == null) return '<span class="rl-lv none">Pas d’avis</span>';
  const item = RELATION_LEVELS[level];
  return `<span class="rl-lv" style="--lc:${item.color}"><i></i>${item.label}</span>`;
}

// Portrait PNJ lu sur sa fiche (non recopié dans la relation, cf. compactRelation).
function _npcById(id) {
  return _npcList().find(npc => npc?.id === id && (STATE.isAdmin || npc.embauchable !== false)) || null;
}

function _avatar(view) {
  const image = view.kind === 'pc' ? characterPortraitSrc(view.target) : relationImage(view.rel, _npcById);
  const color = view.kind === 'pc' ? (view.target?.auraColor || _color(view.name)) : _color(view.name);
  const classes = ['rl-av', view.kind === 'npc' ? 'npc' : '', view.kind === 'free' ? 'free' : '', image ? 'img' : ''].filter(Boolean).join(' ');
  return `<span class="${classes}" style="--c:${_esc(color)}" aria-hidden="true">${image ? `<img loading="lazy" src="${_esc(image)}" alt="">` : _esc(_initial(view.name))}</span>`;
}

function _rowButton(c, view, ui) {
  const who = view.target?.ownerPseudo || view.sub;
  const detail = view.kind === 'pc' ? who : view.sub;
  return `<button type="button" class="rl-row" data-action="csRelToggle" data-idx="${view.index}"
    aria-pressed="${ui.open === view.index}" aria-controls="rl-detail">
    ${_avatar(view)}
    <span class="rl-title"><b>${_highlight(view.name, ui.q)}</b><small>${_highlight(detail, ui.q)}</small></span>
    ${_chip(view.level)}
  </button>`;
}

function _source(c, view) {
  if (view.kind === 'pc') return `<button type="button" class="rl-src-link" data-nav-page="characters" data-nav-sub="${_esc(`${view.target.id}/journal`)}">Fiche personnage ${_icon('chev')}</button>`;
  if (view.kind === 'npc' && _npcById(view.rel.npcId)) return `<button type="button" class="rl-src-link" data-nav-page="npcs" data-nav-sub="${_esc(`${view.rel.npcId}/fiche`)}">Fiche PNJ ${_icon('chev')}</button>`;
  return '';
}

function _readOpinion(value) {
  if (!value) return '<p class="rl-dim">Pas encore d’avis.</p>';
  return `<div class="rl-l1">${_chip(value.level)}${value.inherited ? '<span class="rl-hint">Attitude du groupe</span>' : ''}
    ${value.label ? `<strong>${_esc(value.label)}</strong>` : ''}</div>
    ${value.rel?.role ? `<p class="rl-kv">${_esc(value.rel.role)}</p>` : ''}
    ${value.note || value.rel?.note ? `<p class="rl-quote">${_esc(value.note || value.rel.note)}</p>` : ''}`;
}

function _mineEditor(c, view, ui) {
  const title = `<div class="rl-eh"><h4>${_esc(c.nom)} envers ${_esc(view.name)}</h4>
    ${ui.canEdit ? `<span class="rl-ok" data-rel-saved aria-live="polite">${_icon('check')} Enregistré</span>` : ''}</div>`;
  if (!ui.canEdit) return title + _readOpinion(view);
  const target = `data-idx="${view.index}"`;
  const field = (key, name, placeholder, value) => `<label class="rl-fld"><span>${name}</span>
    <input class="rl-in" value="${_esc(value)}" data-input="csRelFieldInput" data-blur="csRelFieldBlur" ${target}
      data-field="${key}" placeholder="${placeholder}" autocomplete="off"></label>`;
  const types = view.kind === 'npc' ? _types(ui) : SUGGESTIONS.map(label => ({ label }));
  const suggestions = types.map(item => {
    const color = /^#[\da-f]{6}$/i.test(item.couleur) ? item.couleur : 'var(--action-text)';
    return `<button type="button" class="rl-sug" style="--rl-label:${color}" data-action="csRelSuggestion"
      ${target} data-value="${_esc(item.label)}" aria-pressed="${view.label === item.label}">${item.emoji ? `<span aria-hidden="true">${_esc(item.emoji)}</span>` : ''}${_esc(item.label)}</button>`;
  }).join('');
  return `${title}
    <div class="rl-scale" role="group" aria-label="Avis de ${_esc(c.nom)}">
      <button type="button" class="rl-sc none" data-action="csRelSetLevel" ${target} data-level="" aria-pressed="${view.level == null}">Pas d’avis</button>
      ${RELATION_LEVELS.map((level, index) => `<button type="button" class="rl-sc" style="--lc:${level.color}" data-action="csRelSetLevel" ${target} data-level="${level.key}" aria-pressed="${view.level === index}" title="${_esc(level.description)}"><i></i>${level.label}</button>`).join('')}
    </div>
    <div class="rl-ff">
      ${view.kind === 'free' ? field('nom', 'Nom', 'Nom du contact', view.name) : ''}
      ${field('role', 'Rôle', 'Sœur, marchand, ancien maître…', view.rel.role || '')}
      <div class="rl-label-field">
        ${field('sentiment', 'Étiquette', 'Choisir ou écrire…', view.label)}
        <button type="button" class="rl-pick-label" data-action="csRelLabels" aria-expanded="false" aria-controls="rl-labels" aria-label="Choisir une étiquette">${_icon('chev')}</button>
      </div>
    </div>
    <div class="rl-presets" id="rl-labels" hidden>
      <div class="rl-labels-title"><span>${view.kind === 'npc' ? 'Étiquettes du MJ' : 'Suggestions'}</span>
        <button class="rl-btn" type="button" ${target} data-value="" data-action="csRelSuggestion">Sans étiquette</button>
      </div>
      <div class="rl-sugs">${suggestions}</div>
    </div>
    <label class="rl-fld"><span>Note <em>Visible par le groupe et le MJ</em></span>
      <textarea class="rl-ta" rows="3" data-input="csRelFieldInput" data-blur="csRelFieldBlur" ${target} data-field="note" placeholder="Ce qui les lie, une promesse, un souvenir…">${_esc(view.rel.note || '')}</textarea>
    </label>`;
}

function _theirsEditor(c, view, ui) {
  const npc = view.kind === 'npc';
  const value = npc
    ? visibleNpcOpinion(_npcById(view.rel.npcId), _entry(c, view.rel.npcId), ui.thresholds, _types(ui))
    : _reciprocal(c, view);
  return `<div class="rl-eh"><h4>${_esc(view.name)} envers ${_esc(c.nom)}</h4></div>
    ${_readOpinion(value)}
    ${!npc && value ? `<small class="rl-hint">Renseigné par ${_esc(_playerName(view.target))}</small>` : ''}`;
}

function _candidateView(kind, item) {
  return _view(_char(), kind === 'pc' ? { charId: item.id } : { npcId: item.id, nom: item.nom, img: item.imageUrl || '', role: item.role || '' }, -1);
}

function _candidateButton(c, ui, kind, item, action, done = false) {
  const view = _candidateView(kind, item);
  const query = action === 'csRelPick' ? ui.addQ : ui.linkQ;
  const sub = kind === 'pc' ? [item.classe, _playerName(item)].filter(Boolean).join(' · ') : [item.role, item.lieu].filter(Boolean).join(' · ');
  return `<button type="button" class="rl-to${done ? ' done' : ''}" data-action="${action}" data-kind="${kind}" data-target-id="${_esc(item.id)}">${_avatar(view)}<span><b>${_highlight(view.name, query)}</b><small>${done ? 'Déjà dans la liste · ouvrir' : _esc(sub || (kind === 'npc' ? 'PNJ' : 'Personnage'))}</small></span>${action === 'csRelLink' ? `<span class="go">${_icon('link')} Lier</span>` : ''}</button>`;
}

function _allCandidates(c) {
  const pcs = (STATE.characters || []).filter(item => item?.id && item.id !== c.id);
  const npcs = _npcList().filter(item => STATE.isAdmin || item.embauchable !== false);
  return { pcs, npcs };
}

function _linkEditor(c, view, ui) {
  const candidates = _allCandidates(c);
  const all = [
    ...candidates.pcs.map(item => ({ kind: 'pc', item })),
    ...candidates.npcs.map(item => ({ kind: 'npc', item })),
  ];
  const linkedIds = new Set((c.relations || []).flatMap(rel => [rel.charId, rel.npcId]).filter(Boolean));
  const match = relationNameMatch(view.rel, all.filter(candidate => !linkedIds.has(candidate.item.id)).map(candidate => candidate.item));
  const matched = match ? all.find(candidate => candidate.item.id === match.id) : null;
  const q = normalizeRelationText(ui.linkQ);
  const results = q ? all.filter(candidate => !linkedIds.has(candidate.item.id)
    && normalizeRelationText(`${candidate.item.nom} ${candidate.item.role || ''} ${candidate.item.classe || ''} ${_playerName(candidate.item)}`).includes(q)).slice(0, 5) : [];
  return `<div class="rl-eh"><h4>Lier à une fiche</h4></div>
    ${matched ? `<p class="rl-dim">Une fiche porte ce nom :</p><div class="rl-tos col">${_candidateButton(c, ui, matched.kind, matched.item, 'csRelLink')}</div>` : `<p class="rl-dim">Lie cette relation à une fiche pour suivre son portrait et, pour un personnage, afficher son avis en retour.</p>`}
    <label class="rl-q sm">${_icon('search')}<input type="search" value="${_esc(ui.linkQ)}" placeholder="Chercher un PNJ ou un compagnon…" data-input="csRelLinkSearch" autocomplete="off"></label>
    <div class="rl-link-results">${results.length ? `<div class="rl-tos col">${results.map(candidate => _candidateButton(c, ui, candidate.kind, candidate.item, 'csRelLink')).join('')}</div>` : q ? '<p class="rl-dim">Aucune fiche ne correspond.</p>' : ''}</div>`;
}

function _editor(c, view, ui) {
  const who = `<div class="rl-head">${_avatar(view)}
    <div><h3>${_esc(view.name)}</h3><span>${_esc(view.sub)}</span></div>
    ${_source(c, view)}
    ${ui.canEdit ? `<button type="button" class="rl-btn dng" data-action="csRelDelete" data-idx="${view.index}" aria-label="Supprimer la relation" title="Supprimer la relation">${_icon('trash')}</button>` : ''}</div>`;
  if (view.kind === 'npc' && ui.failed) return `${who}<p class="rl-dim">Les avis du PNJ sont indisponibles.</p><button type="button" class="rl-btn" data-action="csRelRetry">Réessayer</button>`;
  if (view.kind === 'npc' && !ui.affinities) return `${who}<p class="rl-dim" role="status">Chargement des avis…</p>`;
  const free = view.kind === 'free';
  return `<div class="rl-intro">${who}
    ${free ? '' : `<aside class="rl-reciprocal">${_theirsEditor(c, view, ui)}</aside>`}
  </div>
  <div class="rl-ed">
    <div class="rl-ec">${_mineEditor(c, view, ui)}</div>
    ${free && ui.canEdit ? `<aside class="rl-ec">${_linkEditor(c, view, ui)}</aside>` : ''}
  </div>`;
}


function _relationRows(c, ui) {
  const query = normalizeRelationText(ui.q);
  const seenTargets = new Set();
  const views = (c.relations || []).map((rel, index) => rel && _view(c, rel, index)).filter(view => {
    if (!view) return false;
    const targetKey = view.kind === 'pc' ? `pc:${view.rel.charId}` : view.kind === 'npc' ? `npc:${view.rel.npcId}` : '';
    if (!targetKey) return true;
    if (seenTargets.has(targetKey)) return false;
    seenTargets.add(targetKey);
    return true;
  });
  const filtered = views.filter(view => {
    const matchesQuery = !query || [view.name, view.sub, view.rel.sentiment, view.rel.note].some(value => normalizeRelationText(value).includes(query));
    const matchesLevel = ui.level === 'all' || (ui.level === 'none' ? view.level == null : view.level === Number(ui.level));
    return matchesQuery && matchesLevel;
  });
  const orderIndex = index => ui.order ? ui.order.indexOf(index) : -1;
  const sort = list => ui.order
    ? [...list].sort((a, b) => (orderIndex(a.index) - orderIndex(b.index)) || 0)
    : sortRelations(list.map(view => ({ ...view, nom: view.name, sent: view.rel.sent })), ui.sort === 'az' ? 'az' : 'proximity');
  return {
    all: views,
    pc: sort(filtered.filter(view => view.kind === 'pc')),
    npc: sort(filtered.filter(view => view.kind === 'npc')),
    free: sort(filtered.filter(view => view.kind === 'free')),
  };
}

function _patchCandidates(c, ui) {
  const box = document.querySelector('#rl-detail .rl-add-results');
  if (box) box.innerHTML = _addResults(c, ui);
}

function _addPanel(c, ui) {
  return `<section class="rl-add">
    <div class="rl-eh"><h3>Nouvelle relation</h3><button type="button" class="rl-btn" data-action="csRelCloseAdd" aria-label="Fermer">${_icon('x')}</button></div>
    <label class="rl-q">${_icon('search')}<input type="search" value="${_esc(ui.addQ)}" placeholder="Nom, joueur, lieu, métier…" data-input="csRelAddSearch" autocomplete="off" aria-label="Avec qui ?"></label>
    <div class="rl-add-results">${_addResults(c, ui)}</div>
  </section>`;
}

function _addResults(c, ui) {
  const q = normalizeRelationText(ui.addQ);
  const { pcs, npcs } = _allCandidates(c);
  const has = (kind, id) => (c.relations || []).some(rel => kind === 'pc' ? rel.charId === id : rel.npcId === id);
  const match = item => !q || normalizeRelationText(`${item.nom} ${item.role || ''} ${item.classe || ''} ${item.lieu || ''} ${_playerName(item)}`).includes(q);
  let visiblePcs = pcs.filter(match);
  let visibleNpcs = npcs.filter(match);
  if (!q) {
    visiblePcs = visiblePcs.filter(item => !has('pc', item.id));
    visibleNpcs = visibleNpcs.filter(item => !has('npc', item.id));
  }
  visibleNpcs = sortRelations(visibleNpcs, 'az');
  const max = q ? 8 : 6;
  return `
    ${visiblePcs.length ? `<div class="rl-ag"><span class="rl-k">Le groupe</span><div class="rl-tos">${visiblePcs.map(item => _candidateButton(c, ui, 'pc', item, 'csRelPick', has('pc', item.id))).join('')}</div></div>` : ''}
    ${ui.failed ? '<p class="rl-dim">Les PNJ sont indisponibles. <button type="button" class="rl-btn" data-action="csRelRetry">Réessayer</button></p>' : ''}
    ${visibleNpcs.length ? `<div class="rl-ag"><span class="rl-k">PNJ</span><div class="rl-tos">${visibleNpcs.slice(0, max).map(item => _candidateButton(c, ui, 'npc', item, 'csRelPick', has('npc', item.id))).join('')}</div>${visibleNpcs.length > max ? `<p class="rl-dim">+ ${visibleNpcs.length - max} autres — affine la recherche.</p>` : ''}</div>` : ''}
    ${q ? `${!visiblePcs.length && !visibleNpcs.length ? '<p class="rl-dim">Aucune fiche ne porte ce nom.</p>' : ''}<button type="button" class="rl-freeb" data-action="csRelPickFree">${_icon('plus')} Ajouter « ${_esc(ui.addQ.trim())} » sans fiche</button>` : '<p class="rl-dim">Quelqu’un sans fiche — une sœur, un ancien maître ? Tape son nom.</p>'}`;
}
function _levelOptions(c, ui) {
  const count = key => (c.relations || []).filter(r => relationLevel(r?.sent) === key).length;
  const option = (v, label, n) => `<option value="${v}"${String(ui.level) === String(v) ? ' selected' : ''}>${label}${n != null ? ` (${n})` : ''}</option>`;
  return option('all', 'Tous les avis') + RELATION_LEVELS.map((l,i) => option(i,l.label,count(i))).join('') + option('none','Pas d’avis',count(null));
}

function _patchCounts(c, ui) {
  const filter = document.querySelector('#char-relations [data-change=csRelFilter]');
  if (filter) filter.innerHTML = _levelOptions(c, ui);
}

function _toolbar(c, ui) {
  return `<div class="rl-bar">
    <label class="rl-q">${_icon('search')}<input type="search" value="${_esc(ui.q)}" placeholder="Nom, rôle, note…" data-input="csRelSearch" autocomplete="off" aria-label="Chercher dans les relations"></label>
    <select aria-label="Filtrer par avis" data-change="csRelFilter">
      ${_levelOptions(c, ui)}
    </select>
    <select aria-label="Trier les relations" data-change="csRelSort">
      <option value="proximity"${ui.sort === 'proximity' ? ' selected' : ''}>Proximité</option>
      <option value="az"${ui.sort === 'az' ? ' selected' : ''}>Nom A–Z</option>
    </select>
    <button type="button" class="rl-btn rl-network" data-nav-page="players" data-nav-sub="relations/characters/${encodeURIComponent(c.id)}/declared">${_icon('net')} Réseau du groupe</button>
  </div>`;
}

function _directory(c, ui, rows, pending) {
  const section = (name, html, n) => n ? `<section class="rl-sec">
    <h3>${name} <span>${n}</span></h3><ul>${html}</ul></section>` : '';
  const group = (name, list) => section(name, list.map(view => `<li class="rl-li" data-rel-idx="${view.index}">${_rowButton(c, view, ui)}</li>`).join(''), list.length);
  const waiting = pending.map(target => {
    const view = _view(c, { charId:target.id }, -1);
    return `<li><button type="button" class="rl-row" data-action="csRelRespond" data-target-id="${_esc(target.id)}">
      ${_avatar(view)}<span class="rl-title"><b>${_esc(target.nom)}</b><small>${_esc(_reciprocal(c,view)?.label || view.sub)}</small></span>
      <span class="rl-answer">${_icon('reply')} Répondre</span></button></li>`;
  }).join('');
  return group('Compagnons', rows.pc) + group('PNJ', rows.npc) + group('Autres liens', rows.free)
    + section('Sans réponse', waiting, pending.length);
}

function _workspace(c, ui) {
  const rows = _relationRows(c, ui);
  const pending = ui.canEdit && ui.level === 'all' ? pendingRelations(c, STATE.characters || [])
    .filter(target => normalizeRelationText(target.nom).includes(normalizeRelationText(ui.q))) : [];
  const visible = [...rows.pc, ...rows.npc, ...rows.free];
  const selected = visible.find(item => item.index === ui.open) || visible[0];
  ui.open = selected?.index ?? null;
  const directory = _directory(c, ui, rows, pending);
  const empty = rows.all.length || ui.q || ui.level !== 'all'
    ? '<div class="jr-empty"><h3>Aucun résultat</h3><button type="button" class="jr-btn" data-action="csRelReset">Effacer les filtres</button></div>'
    : `<div class="jr-empty">${_icon('users')}<h3>Aucune relation</h3><p>${ui.canEdit ? 'Ajoute un compagnon, un PNJ ou un contact sans fiche.' : 'Ce personnage n’a pas encore de relation.'}</p></div>`;
  const right = ui.add ? _addPanel(c, ui)
    : selected ? _editor(c, selected, ui)
    : directory ? '<p class="rl-dim">Choisis « Répondre » pour ajouter ton avis.</p>' : '';
  if (!right) return empty;
  return `<div class="rl-split" data-detail="${ui.detail || ui.add}" data-adding="${ui.add}">
    <div class="rl-index">${directory || empty}</div>
    <div class="rl-detail" id="rl-detail" tabindex="-1">
      ${ui.add ? '' : '<button type="button" class="rl-btn rl-back" data-action="csRelBack">‹ Relations</button>'}
      <div class="rl-content">${right}</div>
    </div>
  </div>`;
}

function _inner(c, canEdit) {
  const ui = _state(c, canEdit);
  return `${_toolbar(c, ui)}<div class="rl-work">${_workspace(c, ui)}</div>`;
}

function _hydrate(c, ui) {
  return _ensureOpinions(c, ui).then(() => {
    if (UI.get(c.id) !== ui || _char()?.id !== c.id || !document.getElementById('char-relations')) return;
    if (ui.add) _patchCandidates(c, ui);
    else if (c.relations?.[ui.open]?.npcId) _rerender({ keepScroll:true });
    else _patchDirectory(c, ui);
  });
}

export function renderCharRelations(c, canEdit) {
  _resetScope();
  const ui = _state(c, canEdit);
  const linked = (c.relations || []).some(rel => rel?.npcId);
  if (linked || ui.add) _hydrate(c, ui);
  return `<div class="rl" id="char-relations" data-char-id="${_esc(c.id)}">${_inner(c, canEdit)}</div>`;
}

export function relationPendingCount(c, canEdit) {
  return canEdit ? pendingRelations(c, STATE.characters || []).length : 0;
}

function _syncJournalTab(c, canEdit) {
  const tab = document.querySelector('.journal-tab[data-sub="relations"]');
  if (!tab) return;
  const count = tab.querySelector('.journal-tab-count');
  if (count) count.textContent = String((c.relations || []).length);
  const pending = relationPendingCount(c, canEdit);
  let badge = tab.querySelector('.journal-tab-pending');
  if (!pending) { badge?.remove(); return; }
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'journal-tab-pending';
    tab.appendChild(badge);
  }
  badge.textContent = String(pending);
  badge.title = `${plural(pending, 'lien')} sans réponse`;
}

function _rerender({ focus = '', keepScroll = false, scrollIndex = null } = {}) {
  const c = _char(), root = document.getElementById('char-relations');
  if (!c || root?.dataset.charId !== c.id) return;
  const ui = _state(c, charSession.getCanEditChar());
  const directoryTop = root.querySelector('.rl-index')?.scrollTop || 0;
  const detailTop = root.querySelector('.rl-detail')?.scrollTop || 0;
  root.querySelector('.rl-work').innerHTML = _workspace(c, ui);
  const index = root.querySelector('.rl-index');
  const detail = root.querySelector('.rl-detail');
  if (index && !ui.q) index.scrollTop = directoryTop;
  if (detail && keepScroll) detail.scrollTop = detailTop;
  _syncJournalTab(c, ui.canEdit);
  const search = root.querySelector('.rl-bar input');
  if (search && search.value !== ui.q) search.value = ui.q;
  _patchCounts(c, ui);
  if (focus) root.querySelector(focus)?.focus({ preventScroll:true });
  if (detail && !index?.getClientRects().length && (ui.detail || ui.add)) {
    if (!keepScroll) detail.scrollIntoView({ block:'start' });
  } else if (scrollIndex != null) {
    root.querySelector(`[data-rel-idx="${scrollIndex}"]`)?.scrollIntoView({ block:'nearest' });
  }
}

function _patchDirectory(c, ui) {
  const root = document.getElementById('char-relations');
  if (!root || root.dataset.charId !== c.id) return;
  _patchCounts(c, ui);
  for (const row of root.querySelectorAll('.rl-li[data-rel-idx]')) {
    const index = Number(row.dataset.relIdx);
    const rel = c.relations[index];
    if (rel) row.innerHTML = _rowButton(c, _view(c, rel, index), ui);
  }
  const linkField = root.querySelector('[data-input=csRelLinkSearch]');
  if (linkField) _csRelLinkSearch(linkField);
}

function _patchOpenRow(c, index) {
  const ui = _state(c, charSession.getCanEditChar());
  const row = document.querySelector(`#char-relations .rl-li[data-rel-idx="${index}"]`);
  if (!c.relations?.[index]) return;
  const view = _view(c, c.relations[index], index);
  if (row) row.innerHTML = _rowButton(c, view, ui);
  const name = document.querySelector('#rl-detail .rl-head h3');
  if (name) { name.textContent = view.name; name.nextElementSibling.textContent = view.sub; }
  const heading = document.querySelector('#rl-detail .rl-ed .rl-eh h4');
  if (heading) heading.textContent = `${c.nom} envers ${view.name}`;
  document.querySelectorAll('#rl-detail .rl-sug').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.value === view.label)));
}

function _pin(c, ui) {
  ui.order = sortRelations(
    _relationRows(c, { ...ui, order: null }).all.map(view => ({ ...view, nom: view.name, sent: view.rel.sent })),
    ui.sort === 'az' ? 'az' : 'proximity',
  )
    .map(view => view.index);
}

// Le carnet n'a besoin que des avis du personnage courant. Le cache de la
// page PNJ fait foi s'il existe ; à froid, pas d'abonnement à toute l'aventure.
let _scope = '';
function _resetScope() {
  const scope = getCurrentAdventureId() + ':' + STATE.user?.uid;
  if (scope === _scope) return;
  _scope = scope;
  UI.clear();
  _npcCandidates = null;
  _npcCandidatesPromise = null;
  for (const { timer } of SAVE_TIMERS.values()) clearTimeout(timer);
  SAVE_TIMERS.clear();
}

function _npcList() {
  return getCachedCollection('npcs') || _npcCandidates || [];
}

function _ensureCandidates() {
  const current = getCachedCollection('npcs');
  if (current) { _npcCandidates = current; return Promise.resolve(current); }
  if (_npcCandidatesPromise) return _npcCandidatesPromise;
  const scope = _scope;
  _npcCandidatesPromise = loadCollection('npcs').then(items => {
    if (scope === _scope) _npcCandidates = items;
    return items;
  }).finally(() => { if (scope === _scope) _npcCandidatesPromise = null; });
  return _npcCandidatesPromise;
}

function _entry(c, id) {
  return _state(c, charSession.getCanEditChar()).affinities?.find(item => item.npcId === id && item.charId === c.id);
}
function _types(ui) {
  return [DEFAULT_AFFINITE_TYPE, ...(ui.types || [])].filter(type => type?.label);
}

function _adoptFeelings(c, entries) {
  // Les anciennes fiches ne portent qu'une copie du ressenti. Ne jamais
  // recopier un document d'exception entier dans une fiche personnage.
  let changed = false;
  const relations = (c.relations || []).map((rel, i) => {
    if (!rel?.npcId || SAVE_TIMERS.has(`${c.id}:${i}`)) return rel;
    const value = npcFeeling(entries.find(a => a.npcId === rel.npcId && a.charId === c.id));
    if (!value || Object.keys(value).every(key => value[key] === (rel[key] || ''))) return rel;
    changed = true;
    return { ...rel, ...value };
  });
  if (changed) { c.relations = relations; _syncCharacter(c); }
}

async function _loadOpinions(c, ui) {
  const full = getCachedCollection('npc_affinites');
  const settings = name => full
    ? full.find(item => item.id === name)
    : getDocData('npc_affinites', name);
  const items = await _ensureCandidates();
  if (UI.get(c.id) !== ui) return;
  const [data, types, thresholds] = await Promise.all([
    full || loadCollectionWhere('npc_affinites', 'charId', '==', c.id, { throwOnError:true }),
    settings('npc_affinite_types'),
    items.some(n => n.affinite?.mode === 'valeur') ? settings('npc_affinite_seuils') : null,
  ]);
  if (UI.get(c.id) !== ui) return;
  ui.affinities = data.filter(item => item.charId === c.id && item.npcId);
  ui.thresholds = thresholds || undefined;
  ui.types = _sortAffiniteTypes(Array.isArray(types?.types) ? types.types : _defaultAffiniteTypes());
  if (_char()?.id === c.id) _adoptFeelings(_char(), ui.affinities);
  ui.failed = false;
}

function _ensureOpinions(c, ui) {
  if (ui.loading) return ui.loading;
  ui.failed = false;
  ui.loading = _loadOpinions(c, ui)
    .catch(error => {
      console.warn('[relations] avis PNJ indisponibles', error);
      ui.failed = true;
    })
    .finally(() => { ui.loading = null; });
  return ui.loading;
}

function _showSaved(c) {
  if (_char()?.id !== c.id) return;
  const saved = document.querySelector('#char-relations [data-rel-saved]');
  if (!saved) return;
  saved.classList.add('on');
  setTimeout(() => saved.classList.remove('on'), 1600);
}

async function _write(c, before, restoreOpinion) {
  const ui = UI.get(c.id);
  if (!ui || !ui.canEdit || _scope !== getCurrentAdventureId() + ':' + STATE.user?.uid) throw new Error('Fiche inactive');
  c.relations = compactRelations(c.relations || []);
  const payload = c.relations.map(rel => ({ ...rel }));
  const changes = journalFeelingChanges(c, before, ui.affinities || [], STATE.user?.uid, restoreOpinion);
  if (!changes.length) {
    await updateInCol('characters', c.id, { relations:payload });
  } else {
    if (!ui.affinities || ui.failed) throw new Error('Affinités indisponibles');
    await batchSaveInCol([{ col:'characters', id:c.id, data:{ relations:payload } }, ...changes]);
    for (const { id, data } of changes) {
      const current = ui.affinities.find(item => item.id === id);
      if (current) Object.assign(current, data);
      else ui.affinities.push({ id, ...data });
    }
  }
  _showSaved(c);
}

async function _readyToLink(c, ui) {
  if (!ui.affinities || ui.failed) await _ensureOpinions(c, ui);
  if (ui.failed) showNotif('Impossible de vérifier les avis du PNJ.', 'error');
  return !ui.failed && _char()?.id === c.id && UI.get(c.id) === ui && ui.canEdit;
}

async function _persist(c, before, { quiet = false, restoreOpinion } = {}) {
  _syncCharacter(c);
  try {
    await _write(c, before, restoreOpinion);
    return true;
  } catch (error) {
    console.error('[relations]', error);
    c.relations = before;
    _syncCharacter(c);
    _rerender();
    if (!quiet) showNotif('Impossible d’enregistrer la relation.', 'error');
    return false;
  }
}

async function _persistTextFields(c, index, originals) {
  const relation = c.relations?.[index];
  if (!relation) return;
  const attempted = Object.fromEntries(Object.keys(originals).map(field => [field, relation[field] ?? '']));
  const before = c.relations.slice();
  before[index] = { ...relation, ...originals };
  try {
    await _write(c, before);
  } catch (error) {
    console.error('[relations text]', error);
    const current = c.relations?.[index];
    if (current) {
      const rollback = {};
      Object.entries(originals).forEach(([field, value]) => {
        if ((current[field] ?? '') === attempted[field]) rollback[field] = value;
      });
      if (Object.keys(rollback).length) c.relations[index] = { ...current, ...rollback };
    }
    _syncCharacter(c);
    _rerender();
    showNotif('Impossible d’enregistrer la relation.', 'error');
  }
}

function _mutate(index, patch) {
  const c = _char();
  if (!charSession.getCanEditChar() || !c?.relations?.[index]) return null;
  if (Object.entries(patch).every(([key, value]) => (c.relations[index][key] || '') === value)) return null;
  const before = c.relations.map(rel => ({ ...rel }));
  c.relations = c.relations.map((rel, i) => i === index ? { ...rel, ...patch } : rel);
  _syncCharacter(c);
  return { c, before };
}

function _scheduleFieldSave(index, before, field) {
  const c = _char();
  if (!c) return;
  const key = `${c.id}:${index}`;
  const previous = SAVE_TIMERS.get(key);
  if (previous) clearTimeout(previous.timer);
  const originals = { ...(previous?.originals || {}) };
  if (!Object.hasOwn(originals, field)) originals[field] = before[index]?.[field] ?? '';
  SAVE_TIMERS.set(key, { originals, timer: setTimeout(() => {
    SAVE_TIMERS.delete(key);
    _persistTextFields(c, index, originals);
  }, 600) });
}

function _flushFieldSave(index) {
  const c = _char();
  if (!c) return;
  const key = `${c.id}:${index}`;
  const pending = SAVE_TIMERS.get(key);
  if (!pending) return;
  clearTimeout(pending.timer);
  SAVE_TIMERS.delete(key);
  return _persistTextFields(c, index, pending.originals);
}

function _cancelCharacterFieldSaves(c) {
  [...SAVE_TIMERS.entries()].filter(([key]) => key.startsWith(`${c.id}:`)).forEach(([key, value]) => {
    clearTimeout(value.timer);
    SAVE_TIMERS.delete(key);
  });
}

export async function _csV3AddRelation() {
  const c = _char(); if (!c || !charSession.getCanEditChar()) return;
  const ui = _state(c, true);
  ui.add = true; ui.addQ = ''; ui.order = null;
  _rerender({ focus:'.rl-add input[type="search"]' });
  if (!ui.affinities || ui.failed) await _hydrate(c, ui);
}

export function _csRelCloseAdd() {
  const c = _char(); if (!c) return;
  const ui = _state(c, charSession.getCanEditChar());
  ui.add = false; ui.addQ = ''; ui.detail = false;
  _rerender({ focus:'.rl-row[aria-pressed=true]', scrollIndex:ui.open });
}

export function _csRelRetry() {
  const c = _char();
  if (c) return _hydrate(c, _state(c, charSession.getCanEditChar()));
}

export function _csRelSearch(el) {
  const c = _char(); if (!c) return;
  const ui = _state(c, charSession.getCanEditChar());
  ui.q = el.value; ui.detail = false; ui.add = false; ui.order = null;
  _rerender();
}

export function _csRelAddSearch(el) {
  const c = _char(); if (!c) return;
  const ui = _state(c, charSession.getCanEditChar()); ui.addQ = el.value;
  _patchCandidates(c, ui);
}

export function _csRelLinkSearch(el) {
  const c = _char(); if (!c) return;
  const ui = _state(c, charSession.getCanEditChar()); ui.linkQ = el.value;
  if (!ui.affinities && !ui.loading && !ui.failed) _hydrate(c, ui);
  const rel = c.relations?.[ui.open];
  const host = el.closest('.rl-ec');
  if (!rel || !host) return;
  const template = document.createElement('template');
  template.innerHTML = _linkEditor(c, _view(c, rel, ui.open), ui);
  host.querySelector('.rl-link-results')?.replaceWith(template.content.querySelector('.rl-link-results'));
}

export function _csRelReset() {
  const c = _char(); if (!c) return;
  const ui = _state(c, charSession.getCanEditChar());
  ui.q = ''; ui.level = 'all'; ui.order = null; ui.detail = false;
  _rerender({ focus:'.rl-bar input' });
}

export function _csRelFilter(el) {
  const c = _char(); if (!c) return;
  const ui = _state(c, charSession.getCanEditChar());
  ui.level = el.value; ui.detail = false; ui.order = null; ui.add = false;
  _rerender();
}

export function _csRelSort(el) {
  const c = _char(); if (!c) return;
  const ui = _state(c, charSession.getCanEditChar());
  ui.sort = el.value === 'az' ? 'az' : 'proximity'; ui.order = null;
  _rerender();
}

export async function _csRelToggle(el) {
  const c = _char(); if (!c) return;
  const ui = _state(c, charSession.getCanEditChar());
  const index = Number(el.dataset.idx);
  if (!c.relations?.[index]) return;
  ui.open = index; ui.detail = true; ui.add = false; ui.linkQ = ''; _pin(c, ui);
  _rerender({ focus:'#rl-detail' });
  if (c.relations[index].npcId || (!c.relations[index].charId && ui.canEdit)) {
    if (!ui.affinities && !ui.loading) await _hydrate(c, ui);
  }
}

export async function _csRelSetLevel(el) {
  const index = Number(el.dataset.idx);
  const c = _char(); const rel = c?.relations?.[index]; if (!rel) return;
  const oldLevel = RELATION_LEVELS[relationLevel(rel.sent)];
  const patch = { sent: el.dataset.level || '' };
  if ((rel.sent || '') === patch.sent) return;
  if (oldLevel && normalizeRelationText(rel.sentiment) === normalizeRelationText(oldLevel.label)) patch.sentiment = '';
  const changed = _mutate(index, patch); if (!changed) return;
  document.querySelectorAll('#char-relations .rl-scale [data-action="csRelSetLevel"]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.level === patch.sent)));
  if (Object.hasOwn(patch, 'sentiment')) {
    const input = document.querySelector(`#char-relations [data-input="csRelFieldInput"][data-idx="${index}"][data-field="sentiment"]`);
    if (input) input.value = '';
  }
  _patchOpenRow(changed.c, index);
  _patchCounts(changed.c, _state(c, true));
  await _persist(changed.c, changed.before);
}

export function _csRelLabels(open) {
  const panel = document.querySelector('#rl-labels');
  if (!panel) return;
  panel.hidden = !(open ?? panel.hidden);
  const trigger = document.querySelector('.rl-pick-label');
  trigger.setAttribute('aria-expanded', String(!panel.hidden));
  if (!panel.hidden) {
    panel.scrollIntoView({ block:'nearest' });
  } else if (panel.contains(document.activeElement)) {
    trigger.focus({ preventScroll:true });
  }
}

export async function _csRelSuggestion(el) {
  const index = Number(el.dataset.idx);
  const value = el.getAttribute('aria-pressed') === 'true' ? '' : el.dataset.value || '';
  _csRelLabels(false);
  const changed = _mutate(index, { sentiment:value });
  if (!changed) return;
  const input = document.querySelector(`#char-relations [data-input="csRelFieldInput"][data-idx="${index}"][data-field="sentiment"]`);
  if (input) input.value = value;
  _patchOpenRow(changed.c, index);
  await _persist(changed.c, changed.before);
}

export function _csRelFieldInput(el) {
  const index = Number(el.dataset.idx); const changed = _mutate(index, { [el.dataset.field]: el.value }); if (!changed) return;
  _patchOpenRow(changed.c, index);
  _scheduleFieldSave(index, changed.before, el.dataset.field);
}

export function _csRelFieldBlur(el) { _flushFieldSave(Number(el.dataset.idx)); }

export async function _csRelDelete(el) {
  if (!charSession.getCanEditChar()) return;
  const c = _char(); const index = Number(el.dataset.idx); const original = c?.relations?.[index]; if (!original) return;
  _cancelCharacterFieldSaves(c);
  const before = c.relations.map(rel => ({ ...rel }));
  const name = _view(c, original, index).name;
  c.relations = c.relations.filter((_, i) => i !== index); _syncCharacter(c);
  const ui = _state(c, charSession.getCanEditChar()); ui.open = null; ui.order = null; _rerender();
  if (!await _persist(c, before)) return;
  showNotif(`Relation avec ${name} supprimée.`, 'success', { duration: 6500, action: { label: 'Annuler', onClick: async () => {
    const current = _char();
    if (current?.id !== c.id || UI.get(c.id) !== ui || !charSession.getCanEditChar()) return;
    if (current.relations.some(rel => (original.npcId && rel.npcId === original.npcId) || (original.charId && rel.charId === original.charId))) return;
    const undoBefore = current.relations.map(rel => ({ ...rel }));
    ui.open = Math.min(index, current.relations.length);
    current.relations.splice(ui.open, 0, original);
    ui.order = null;
    _syncCharacter(current); _rerender({ scrollIndex: ui.open });
    await _persist(current, undoBefore);
  } } });
}

async function _addTarget(kind, id) {
  const c = _char(); if (!c || !charSession.getCanEditChar()) return;
  const ui = _state(c, true);
  if (kind === 'npc' && !await _readyToLink(c, ui)) return;
  ui.detail = true;
  const existing = (c.relations || []).findIndex(rel => kind === 'pc' ? rel.charId === id : rel.npcId === id);
  ui.add = false; ui.addQ = ''; ui.q = ''; ui.level = 'all';
  if (existing >= 0) {
    ui.open = existing; _pin(c, ui);
    _rerender({ focus:'#rl-detail', scrollIndex:existing });
    return;
  }
  const item = kind === 'pc' ? (STATE.characters || []).find(char => char.id === id) : _npcById(id);
  if (!item) return;
  const before = (c.relations || []).map(rel => ({ ...rel }));
  const known = kind === 'npc' ? npcFeeling(_entry(c, id)) : null;
  const relation = compactRelation({ nom: item.nom || '', role: kind === 'npc' ? (item.role || '') : '', sent: '', sentiment: '', note: '', npcId: kind === 'npc' ? id : '', charId: kind === 'pc' ? id : '', img: '', ...known });
  c.relations = [...(c.relations || []), relation]; _syncCharacter(c); ui.open = c.relations.length - 1; _pin(c, ui);
  _rerender({ focus:'#rl-detail', scrollIndex: ui.open });
  await _persist(c, before);
}

export function _csRelPick(el) { return _addTarget(el.dataset.kind, el.dataset.targetId); }
export function _csRelRespond(el) { return _addTarget('pc', el.dataset.targetId); }

export async function _csRelPickFree() {
  const c = _char(); if (!c || !charSession.getCanEditChar()) return;
  const ui = _state(c, charSession.getCanEditChar()); const name = ui.addQ.trim(); if (!name) return;
  const before = (c.relations || []).map(rel => ({ ...rel }));
  c.relations = [...(c.relations || []), { nom: name, role: '', sent: '', sentiment: '', note: '', npcId: '', charId: '', img: '' }];
  _syncCharacter(c); ui.detail = true; ui.add = false; ui.addQ = ''; ui.q = ''; ui.level = 'all'; ui.open = c.relations.length - 1; _pin(c, ui);
  _rerender({ focus:'[data-field=role]', scrollIndex: ui.open });
  await _persist(c, before);
}

export async function _csRelLink(el) {
  const c = _char(); if (!c || !charSession.getCanEditChar()) return;
  const ui = _state(c, charSession.getCanEditChar()); const index = ui.open; const rel = c.relations?.[index]; if (!rel) return;
  const kind = el.dataset.kind; const id = el.dataset.targetId;
  if (kind === 'npc' && !await _readyToLink(c, ui)) return;
  const item = kind === 'pc' ? (STATE.characters || []).find(char => char.id === id) : _npcById(id);
  if (!item || c.relations?.[index] !== rel || c.relations.some(entry => kind === 'pc' ? entry?.charId === id : entry?.npcId === id)) return;
  const before = c.relations.map(entry => ({ ...entry })); const old = { ...rel };
  const known = kind === 'npc' ? npcFeeling(_entry(c, id)) : null;
  c.relations[index] = compactRelation({
    ...rel, sent:known?.sent || rel.sent || '', sentiment:known?.sentiment || rel.sentiment || '',
    note:[...new Set([known?.note, rel.note].filter(Boolean))].join('\n\n'),
    nom: item.nom || rel.nom, img: '', role: rel.role || (kind === 'npc' ? item.role || '' : ''), charId: kind === 'pc' ? id : '', npcId: kind === 'npc' ? id : '' });
  _syncCharacter(c); ui.linkQ = ''; ui.order = null; ui.open = index; _rerender();
  if (!await _persist(c, before)) return;
  showNotif(`Relation liée à la fiche de ${item.nom}.`, 'success', { duration: 6500, action: { label: 'Annuler', onClick: async () => {
    const current = _char();
    if (current?.id !== c.id || UI.get(c.id) !== ui || !charSession.getCanEditChar()) return;
    const pos = current.relations.findIndex(entry => (kind === 'pc' ? entry?.charId : entry?.npcId) === id);
    if (pos < 0) return;
    const undoBefore = current.relations.map(entry => ({ ...entry }));
    current.relations[pos] = old;
    _syncCharacter(current); ui.open = pos; _pin(current, ui);
    _rerender({ scrollIndex:pos });
    await _persist(current, undoBefore, { restoreOpinion:known ? { npcId:id, ...known } : null });
  } } });
}

let _escapeBound = false;
export function bindRelationKeyboard() {
  if (_escapeBound) return;
  _escapeBound = true;
  document.addEventListener('click', event => {
    if (!document.getElementById('rl-labels')) return;
    if (event.target.closest('.rl-label-field input')) _csRelLabels(true);
    else if (!event.target.closest('.rl-presets,.rl-label-field')) _csRelLabels(false);
  });
  document.addEventListener('keydown', event => {
    const root = document.getElementById('char-relations'); if (!root) return;
    const c = _char(); if (!c) return; const ui = _state(c, charSession.getCanEditChar());
    if (event.key === 'Escape' && root.querySelector('#rl-labels:not([hidden])')) {
      event.preventDefault(); event.stopImmediatePropagation(); _csRelLabels(false); return;
    }
    if (event.key === 'Escape' && (ui.add || ui.detail) && root.contains(document.activeElement)) {
      event.preventDefault(); event.stopImmediatePropagation(); _csRelCloseAdd(); return;
    }
    if (event.key === 'Enter' && event.target?.matches('[data-input="csRelAddSearch"]')) { event.preventDefault(); root.querySelector('.rl-add [data-action="csRelPick"], .rl-add [data-action="csRelPickFree"]')?.click(); }
  }, true);
}
