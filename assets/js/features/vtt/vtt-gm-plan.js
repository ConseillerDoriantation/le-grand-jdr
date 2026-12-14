// Informations du MJ : elles ne transitent jamais par l'objet page, la
// géométrie des murs, le journal public, ni le répertoire de recherche.
import { STATE } from '../../core/state.js';
import { deleteFieldValue, saveDoc, subscribeDoc } from '../../data/firestore.js';
import { randomId } from '../../shared/ids.js';
import { _esc } from '../../shared/html.js';
import { formatClock } from '../../shared/format.js';
import { showNotif } from '../../shared/notifications.js';
import { hasAdventurePremiumAccess } from '../../shared/premium.js';
import { VS, aid } from './vtt-state.js';
import { MARKER_TYPES, markerAt, markerBox, moveMarker, readMarkers, insideMarker } from './vtt-landmarks.js';
import { sceneEdits, restoreSceneEdit } from './vtt-scene-edits.js';
import { fogSharedVisionTokens } from './vtt-fog-performance.js';

let current = null;
const FORM = 'vtt-gm-plan';
const allowed = () => STATE.isAdmin && hasAdventurePremiumAccess(STATE.adventure);
const sameScope = scope => current === scope && !!scope && allowed() &&
  scope.adventure === aid() && scope.uid === STATE.user?.uid && scope.pageId === VS.activePage?.id;
const privIcon = key => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${MARKER_TYPES[key].path}"/></svg>`;
const newDraft = () => ({type:'trap', label:'', alert:true});

// Mémoire de cette scène seulement : ni stockage navigateur, ni journal partagé.
const MAX_ALERTS = 5;

function _badge(pending) {
  for (const selector of ['#vtt-tool-rail [data-tool="walls"]', '[data-scene-tab="private"]']) {
    const button = document.querySelector(selector);
    if (!button || pending === button.hasAttribute('data-new-entry')) continue;
    button.toggleAttribute('data-new-entry', pending);
    const label = button.dataset.tool ? 'Structures' : 'Repères privés du MJ';
    button.setAttribute('aria-label', label + (pending ? ', nouvelle entrée dans une zone' : ''));
  }
}

function _clearAlertToast(scope) {
  const toast = document.getElementById('notif');
  if (scope?.link && toast?.contains(scope.link)) {
    toast.querySelector('.notif-close')?.click();
    toast.replaceChildren();
  }
  if (scope) scope.link = null;
}

function _locate(scope, entry) {
  if (!sameScope(scope) || !scope.ready || !entry) return;
  document.getElementById(FORM)?.dispatchEvent(new CustomEvent('vtt:locate-entry', {
    bubbles:true, detail:{x:entry.x, y:entry.y},
  }));
}

export function readGmAlerts() {
  if (!current?.pending) return;
  current.pending = false;
  _badge(false);
}

function _showAlerts(scope) {
  const form = document.getElementById(FORM);
  const recent = form?.querySelector('[data-marker-recent]');
  if (!recent) return;
  const list = recent.querySelector('div');
  recent.hidden = !scope.entries.length;
  list.innerHTML = scope.entries.map(entry =>
    `<button type="button" data-marker-revisit="${entry.id}" title="Localiser : ${_esc(entry.text)}">
      <time>${entry.time}</time><span>${_esc(entry.text)}</span>
    </button>`).join('');
  list.scrollTop = 0;
  scope.pending = !!scope.entries.length && !recent.getClientRects().length;
  _badge(scope.pending);
}

export function disposeGmPlan() {
  const prior = current;
  current = null;
  prior?.stop?.();
  prior?.listeners?.abort();
  if (prior) {
    _clearAlertToast(prior);
    _badge(false);
  }
  document.getElementById(FORM)?.replaceChildren();
}

export function followGmPlan(page, admin, redraw) {
  if (!page?.id || !admin || !allowed()) {
    if (current) disposeGmPlan();
    return;
  }
  if (current?.pageId === page.id && sameScope(current)) return;
  disposeGmPlan();
  const scope = current = {
    pageId:page.id, adventure:aid(), uid:STATE.user?.uid, redraw,
    markers:[], selected:null, draft:newDraft(), ready:false,
    inside:null, undo:[], redo:[], listeners:new AbortController(),
    entries:[], pending:false, entryId:0, link:null,
  };
  _updateForm(scope);
  scope.stop = subscribeDoc('vttGmPlans', page.id, doc => {
    if (!sameScope(scope)) return;
    const markers = readMarkers(doc);
    if (scope.ready && !sceneEdits('private', scope.markers, markers).changes.length) return;
    scope.ready = true;
    scope.error = null;
    scope.markers = markers;
    if (scope.selected && !_selected(scope)) scope.selected = null;
    scope.inside = null;
    monitorPrivateZones(page, VS.tokens);
    _updateForm(scope);
    redraw();
  }, {
    serverConfirmed:true, allowOfflineCache:false, silent:true,
    onError:(err, {retrying}) => {
      if (!sameScope(scope) || retrying) return;
      scope.markers = [];
      scope.ready = false;
      scope.entries = [];
      _clearAlertToast(scope);
      readGmAlerts();
      scope.error = err?.code === 'permission-denied'
        ? 'Repères privés indisponibles. Vérifie les règles Firestore du MJ.'
        : 'Repères indisponibles. Rouvre la scène pour réessayer.';
      _updateForm(scope);
      redraw();
    },
  });
}

function _selected(scope) { return scope.markers.find(m => m.id === scope.selected); }

export function gmPlanCount() { return current?.markers.length || 0; }
export function gmPlanHistory(undo) { return !!current?.[undo ? 'undo' : 'redo'].length; }

export function restoreGmPlan(undo) {
  const scope = current;
  if (!sameScope(scope) || !scope.ready) return false;
  const entry = (undo ? scope.undo : scope.redo).pop();
  if (!entry) return false;
  const next = restoreSceneEdit(scope.markers, entry, undo);
  if (!next) {
    showNotif('Ce repère a changé depuis. Sa nouvelle version est conservée.', 'info');
    scope.redraw();
    return true;
  }
  (undo ? scope.redo : scope.undo).push(entry);
  scope.selected = null;
  return _saveMarkers(scope, next, false);
}

function _saveMarkers(scope, markers, record = true) {
  if (!sameScope(scope) || !scope.ready) return false;
  const previous = scope.markers;
  const edit = sceneEdits('private', previous, markers);
  if (!edit.changes.length) return false;
  if (record) {
    scope.undo.push(edit);
    if (scope.undo.length > 50) scope.undo.shift();
    scope.redo.length = 0;
  }
  scope.markers = markers;
  scope.inside = null;
  monitorPrivateZones(VS.activePage, VS.tokens);
  _updateForm(scope);
  scope.redraw();
  // Patch par identifiant : deux MJ sur des zones distinctes ne réécrivent
  // pas toute la liste. Une seule écriture par tracé, jamais au survol.
  const patch = {};
  for (const { id, to } of edit.changes) patch[id] = to ? to.item : deleteFieldValue();
  saveDoc('vttGmPlans', scope.pageId, {markers:patch}, {silent:true}).catch(err => {
    console.warn('[vtt] sauvegarde du repère privé', err);
    if (!sameScope(scope)) return;
    if (scope.markers === markers) scope.markers = previous;
    scope.undo.length = scope.redo.length = 0;
    scope.selected = null;
    _updateForm(scope);
    scope.redraw();
    showNotif('Le repère privé n’a pas pu être enregistré.', 'error');
  });
  return true;
}

function _remove(scope, id) {
  scope.selected = null;
  return _saveMarkers(scope, scope.markers.filter(item => item.id !== id));
}

export function removeSelectedMarker() {
  const scope = current;
  if (!sameScope(scope) || !scope.selected) return false;
  return _remove(scope, scope.selected);
}

function _edit(scope, patch) {
  const item = _selected(scope);
  if (!item) {
    Object.assign(scope.draft, patch);
    _updateForm(scope);
    return;
  }
  _saveMarkers(scope, scope.markers.map(m => m.id === item.id ? {...m,...patch} : m));
}

function _updateForm(scope) {
  const form = document.getElementById(FORM);
  if (!form) return;
  if (!scope.ready) {
    form.innerHTML = `<p>${scope.error || 'Chargement des repères privés…'}</p>`;
    return;
  }
  if (!form.querySelector('input')) {
    form.innerHTML = `
      <div class="vtt-private-title"><span>Visible par les MJ uniquement</span></div>
      <section data-marker-recent hidden>
        <header>Dernières entrées <button type="button" data-marker-clear>Effacer</button></header>
        <div></div>
      </section>
      <div class="vtt-private-kind">${Object.entries(MARKER_TYPES).map(([key, info]) =>
        `<button type="button" class="is-${key}" data-marker-kind="${key}">${privIcon(key)}${info.name}</button>`).join('')}</div>
      <label class="vtt-private-label">Indication privée
        <input type="text" data-marker-label maxlength="100" autocomplete="off" placeholder="Ex. : dalle instable">
      </label>
      <div class="vtt-plan-switch"><span>Alerte à l’arrivée d’un PJ<small>Uniquement sur ton écran</small></span>
        <button type="button" aria-label="Alerte à l’arrivée d’un PJ" role="switch" class="vtt-switch" data-marker-alert><i></i></button>
      </div>
      <div class="vtt-private-selected" hidden>
        <button type="button" data-marker-remove>Supprimer</button>
        <button type="button" data-marker-done>Terminer</button>
      </div>
      <div class="vtt-private-list" role="group" aria-label="Repères de la scène"></div>`;
    const input = form.querySelector('input');
    const opts = {signal:scope.listeners.signal};
    input.addEventListener('input', () => {
      if (!scope.selected) scope.draft.label = input.value;
    }, opts);
    input.addEventListener('change', () => {
      if (scope.selected) _edit(scope, {label:input.value.trim()});
    }, opts);
    input.addEventListener('keydown', e => {
      if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
      e.stopPropagation();
      e.preventDefault();
      if (e.key === 'Escape') {
        input.value = _selected(scope)?.label || '';
        if (!scope.selected) scope.draft.label = '';
      }
      input.blur();
    }, opts);
    form.addEventListener('click', event => {
      if (!sameScope(scope)) return;
      const button = event.target.closest('button');
      if (!button) return;
      const data = button.dataset;
      if ('markerClear' in data) {
        scope.entries = [];
        _clearAlertToast(scope);
        _showAlerts(scope);
      }
      else if (data.markerRevisit) _locate(scope, scope.entries.find(item => item.id === Number(data.markerRevisit)));
      else if (data.markerKind) _edit(scope, {
        type:data.markerKind, ...(!scope.selected ? {alert:data.markerKind === 'trap'} : {}),
      });
      else if ('markerAlert' in data) _edit(scope, {alert:!(_selected(scope) || scope.draft).alert});
      else if ('markerRemove' in data) removeSelectedMarker();
      else if ('markerDone' in data || data.markerSelect) _select(scope,data.markerSelect || null);
      if (data.markerSelect || data.markerKind || 'markerDone' in data) {
        const item = data.markerSelect ? _selected(scope) : null;
        form.dispatchEvent(new CustomEvent('vtt:marker', {bubbles:true,
          detail:item ? {x:item.x+item.w/2,y:item.y+item.h/2} : null}));
      }
    }, opts);
  }
  const selected = _selected(scope);
  const draft = selected || scope.draft;
  form.querySelector('.vtt-private-title span').textContent = selected ? 'Modifier le repère privé' : 'Visible par les MJ uniquement';
  form.querySelectorAll('[data-marker-kind]').forEach(button => button.setAttribute('aria-pressed',String(draft.type === button.dataset.markerKind)));
  const input = form.querySelector('input');
  if (input !== document.activeElement) input.value = draft.label;
  const alert = form.querySelector('[data-marker-alert]');
  alert.classList.toggle('active',draft.alert);
  alert.setAttribute('aria-checked',String(draft.alert));
  form.querySelector('.vtt-private-selected').hidden = !selected;
  const list = form.querySelector('.vtt-private-list');
  // Ne pas remplacer un bouton entre le blur du libellé et le clic du MJ.
  const buttons = new Map(Array.from(list.children, node => [node.dataset.markerSelect,node]));
  for (const [index,m] of scope.markers.entries()) {
    let button = buttons.get(m.id);
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.dataset.markerSelect = m.id;
      button.innerHTML = '<span></span><small></small>';
    }
    const label = m.label || MARKER_TYPES[m.type].name;
    if (button.className !== 'is-'+m.type) {
      button.className = 'is-'+m.type;
      button.querySelector('svg')?.remove();
      button.insertAdjacentHTML('afterbegin',privIcon(m.type));
    }
    button.setAttribute('aria-pressed',String(m.id===selected?.id));
    button.title = label;
    button.querySelector('span').textContent = label;
    button.querySelector('small').textContent = `${m.x+1} · ${m.y+1}`;
    if (list.children[index] !== button) list.insertBefore(button,list.children[index] || null);
    buttons.delete(m.id);
  }
  for (const stale of buttons.values()) stale.remove();
  list.hidden = !scope.markers.length;
}

function _select(scope, id) {
  scope.selected = id;
  _updateForm(scope);
  scope.redraw();
}

export function startMarker(point, erase = false) {
  const scope = current;
  if (!sameScope(scope) || !scope.ready) {
    showNotif(scope?.error || 'Le plan privé n’est pas encore chargé.', 'info');
    return null;
  }
  const marker = markerAt(scope.markers, point);
  if (erase) {
    if (marker) _remove(scope, marker.id);
    return null;
  }
  if (!marker && scope.markers.length >= 500) {
    showNotif('Cette scène contient déjà 500 repères.', 'info');
    return null;
  }
  if (!marker && !markerBox(point, point, VS.activePage)) return null;
  return {point, marker, color:MARKER_TYPES[(marker || scope.draft).type].color, pageId:scope.pageId};
}

export function previewMarker(drag, point) {
  return drag.marker ? moveMarker(drag.marker, drag.point, point, VS.activePage) : markerBox(drag.point, point, VS.activePage);
}

export function placeMarker(drag, point) {
  const scope = current;
  if (!sameScope(scope) || drag.pageId !== scope.pageId) return;
  const box = previewMarker(drag, point);
  if (drag.marker) {
    const marker = scope.markers.find(m => m.id === drag.marker.id);
    if (!marker) return;
    if (marker.x === box.x && marker.y === box.y) return _select(scope,marker.id);
    scope.selected = marker.id;
    _edit(scope, box);
  } else if (box) {
    scope.selected = null;
    const item = {id:randomId(), ...scope.draft, label:scope.draft.label.trim(), ...box};
    scope.draft.label = '';
    _saveMarkers(scope, [...scope.markers,item]);
  }
}

// Les entrées sont déduites des positions déjà reçues. Pas de nouvelle écoute,
// pas de déclenchement lors du premier affichage ni si seul un total de PV change.
export function monitorPrivateZones(page, tokens) {
  const scope = current;
  if (!sameScope(scope) || !scope.ready || page?.id !== scope.pageId) return;
  const watches = scope.markers.filter(m => m.alert);
  if (!watches.length) return;
  const next = new Map(), hits = [];
  for (const token of fogSharedVisionTokens(page, tokens)) {
    const key = token.id || token.characterId;
    const prev = scope.inside?.get(key);
    const occupied = new Set();
    for (const marker of watches) {
      if (!insideMarker(marker, token)) continue;
      occupied.add(marker.id);
      if (prev && !prev.has(marker.id)) {
        const name = VS.characters[token.characterId]?.nom || token.name || 'Personnage';
        hits.push({id:++scope.entryId, time:formatClock(new Date()),
          x:Math.max(marker.x, token.col)+.5, y:Math.max(marker.y, token.row)+.5,
          text:`${name} · ${marker.label || MARKER_TYPES[marker.type].name}`});
      }
    }
    next.set(key, occupied);
  }
  scope.inside = next;
  if (!hits.length) return;
  scope.entries = [...hits, ...scope.entries].slice(0, MAX_ALERTS);
  _showAlerts(scope);
  const first = hits[0];
  const more = hits.length > 1 ? ` (+${hits.length - 1})` : '';
  showNotif('MJ uniquement — ' + first.text + more, 'warning', {
    link:{label:'Localiser', onClick:() => _locate(scope, first)},
  });
  scope.link = document.querySelector('#notif .notif-link');
}

export function drawGmPlan(layer, cell, editing) {
  const scope = current;
  if (!sameScope(scope) || !scope.ready) return;
  const K = window.Konva;
  const zoom = Math.max(.25,layer.getStage()?.scaleX() || 1);
  // Un pictogramme lisible mais non cliquable en jeu : aucune interception
  // du pion, de la porte ou du déplacement placés sur la même case.
  const scale = Math.min(1.7, Math.max(.55, 1 / zoom));
  for (const m of scope.markers) {
    const {color, path, name} = MARKER_TYPES[m.type];
    const active = editing && m.id === scope.selected;
    const group = new K.Group({name:'vtt-mj-mark', id:'private-'+m.id, x:m.x*cell, y:m.y*cell, listening:false});
    group.add(new K.Rect({
      x:3, y:3, width:m.w*cell-6, height:m.h*cell-6, cornerRadius:5,
      stroke:active ? '#ffffff' : color, strokeWidth:(active ? 3 : 1.65) * scale,
      dash:active ? [] : [7*scale,4*scale], fill:color + (editing ? '29' : '12'),
    }));
    const badge = new K.Group({x:4, y:4, scaleX:scale, scaleY:scale});
    const label = m.label || name;
    const show = active || (editing && m.w*cell/scale > 100);
    const width = show ? Math.max(100, Math.min(200, 39+label.length*7, m.w*cell/scale-8)) : 25;
    badge.add(new K.Rect({width, height:25, cornerRadius:6, fill:'#101724', stroke:color, strokeWidth:1}));
    badge.add(new K.Path({x:4.5, y:4, scaleX:.68, scaleY:.68, data:path, stroke:color, strokeWidth:2, lineJoin:'round', lineCap:'round'}));
    if (show) badge.add(new K.Text({x:26, y:6, fontSize:12, fontStyle:'bold', width:width-32, wrap:'none', ellipsis:true, fill:'#ffffff', text:label}));
    group.add(badge);
    layer.add(group);
  }
}
