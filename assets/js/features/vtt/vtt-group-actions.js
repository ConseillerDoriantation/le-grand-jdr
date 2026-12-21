import { STATE } from '../../core/state.js';
import { batchTokenCondition, batchUpdateInCol } from '../../data/firestore.js';
import { _esc, _norm, _searchIncludes, plural } from '../../shared/html.js';
import { closeModalDirect, openModal } from '../../shared/modal.js';
import { showNotif } from '../../shared/notifications.js';
import { VS } from './vtt-state.js';
import { effectRound } from './vtt-effect-clock.js';
import { groupConditionPlan, groupConditionUndo, groupVisibilityChanges, groupVisibilityUndo } from './vtt-group-plan.js';
import { manualCondition, manualConditionDuration } from './vtt-manual-condition.js';
import { etatResistanceEntry } from './vtt-conditions.js';
import { tokenDisplayName } from './vtt-effective.js';
import { sceneRoster } from './vtt-token-visual.js';
import { CONDITION_BY_ID, CONDITION_LIBRARY, terrainToken } from './vtt.js';

const currentTokens = ids => ids.map(id => VS.tokens[id]?.data).filter(Boolean);

// Figer les destinataires, jamais les fiches. Le joueur peut encore agir
// pendant que le MJ choisit l'état ou avant que le MJ clique sur Annuler.
function groupScope(ids) {
  const pageId = VS.activePage?.id;
  const stage = VS.stage;
  const uid = STATE.user?.uid;
  const adventureId = STATE.adventure?.id;
  const here = () => STATE.isAdmin && uid && uid === STATE.user?.uid && adventureId && adventureId === STATE.adventure?.id
    && stage && stage === VS.stage && pageId && pageId === VS.activePage?.id;
  const tokens = () => currentTokens(ids).filter(t => t.pageId === pageId);
  return { pageId, uid, here, tokens, ids };
}

const pending = new WeakSet();

async function commitGroup(scope, count, write, message, undo) {
  if (!scope.here() || pending.has(VS.stage) || !count) return;
  if (count > 500) return showNotif('Sélectionne au maximum 500 pions à modifier.', 'warning');
  const stage = VS.stage;
  pending.add(stage);
  try {
    await write();
    if (!scope.here()) return;
    showNotif(message, 'success', {
      duration: 9000,
      action: {
        label: 'Annuler',
        async onClick() {
          if (!scope.here()) return showNotif('La scène a changé. Annulation ignorée.', 'info');
          const restored = await undo();
          if (!scope.here()) return;
          showNotif(restored ? `Annulé pour ${plural(restored, 'pion')}.` : 'Plus aucun pion à rétablir.', 'info');
        },
      },
    });
  } catch (error) {
    console.warn('[vtt] Commande de groupe refusée', error);
    if (scope.here()) showNotif('Impossible de modifier la sélection. Aucun changement enregistré.', 'error');
  } finally {
    pending.delete(stage);
  }
}

function writeVisibility(changes) {
  return batchUpdateInCol(changes.map(({ id, after }) => ({ col:'vttTokens', id, data:{ visible:after } })));
}

export function setGroupVisibility(ids, visible) {
  const scope = groupScope(ids);
  if (!scope.here()) return;
  const changes = groupVisibilityChanges(scope.tokens(), scope.pageId, visible);
  const label = visible ? 'révélé' : 'masqué';
  const message = `${plural(changes.length, 'pion')} ${label}${changes.length > 1 ? 's' : ''}.`;
  return commitGroup(scope, changes.length, () => writeVisibility(changes), message, async () => {
    const inverse = groupVisibilityUndo(changes, scope.tokens(), scope.pageId);
    if (inverse.length) await writeVisibility(inverse);
    return inverse.length;
  });
}

export function _vttGroupAction(button) {
  const cmd = button?.dataset?.groupCmd;
  if (!STATE.isAdmin || !VS.activePage || !VS.stage || !button?.isConnected || button.disabled) return;
  const scope = groupScope([...VS.selectedMulti]);
  if (!scope.here() || scope.tokens().length < 2) return;
  if (pending.has(VS.stage)) return showNotif('Une commande est déjà en cours.', 'info');
  if (cmd === 'condition') return openGroupCondition(scope);
  if (cmd === 'reveal' || cmd === 'hide') return setGroupVisibility(scope.ids, cmd === 'reveal');
}

function conditionSummary(plan, done = false) {
  return [
    `${plan.eligible.length} ${done ? 'application' + (plan.eligible.length > 1 ? 's' : '') : 'à appliquer'}`,
    plan.immune.length && `${plan.immune.length} immunisé${plan.immune.length > 1 ? 's' : ''}`,
    plan.existing.length && `${plan.existing.length} déjà affecté${plan.existing.length > 1 ? 's' : ''}`,
    plan.concentrating.length && `${plan.concentrating.length} en concentration`,
  ].filter(Boolean).join(' · ');
}

function applyState(scope, lib, options, plan) {
  const condition = manualCondition(lib, { ...options, uid:scope.uid, round:effectRound(VS.session?.combat) });
  return commitGroup(scope, plan.eligible.length,
    () => batchTokenCondition(plan.eligible, condition),
    `${lib.label} · ${conditionSummary(plan, true)}`,
    async () => {
      const ids = groupConditionUndo(plan.eligible, scope.tokens(), scope.pageId, condition);
      if (ids.length) await batchTokenCondition(ids, condition, true);
      return ids.length;
    });
}

function openGroupCondition(scope) {
  const members = new Set(scope.ids);
  const library = [...CONDITION_LIBRARY].sort((a,b) => a.label.localeCompare(b.label, 'fr'));
  const allPawns = sceneRoster(Object.values(VS.tokens).map(entry => entry.data), scope.pageId, tokenDisplayName);
  const names = new Map(allPawns.map(({token, full}) => [token.id, full]));
  const targets = allPawns.filter(({token}) => members.has(token.id));
  const options = choices => '<option value="">Choisir…</option>' +
    choices.map(([id,label]) => `<option value="${_esc(id)}">${_esc(label)}</option>`).join('');
  openModal('Appliquer un état', `
    <div id="vtt-group-state">
      <div class="vgs-library">
        <input type="search" placeholder="Rechercher un état…" aria-label="Rechercher un état" autocomplete="off">
        <div class="vgs-list">
          ${library.map((item, i) => `<button type="button" aria-pressed="false" data-index="${i}">
            <span aria-hidden="true">${_esc(item.icon || '·')}</span>${_esc(item.label)}
          </button>`).join('')}
          <p hidden>Aucun état trouvé.</p>
        </div>
      </div>
      <div class="vgs-detail">
        <div class="vgs-options" hidden>
          <strong></strong><p></p>
          <label hidden>Élément<select name="element">${options((VS.damageTypes || []).map(d => [d.id,d.label]))}</select></label>
          <label hidden>Attire les attaques<select name="aggro">${options([...names].filter(([id]) => !members.has(id)))}</select></label>
          <label>Durée en tours<input type="number" min="1" max="100" step="1" name="turns" placeholder="Sans limite"></label>
          <small></small>
        </div>
        <div class="vgs-heading">${plural(targets.length, 'pion')} dans la sélection</div>
        <ul>${targets.map(({token, full}) => `<li><span>${_esc(full)}</span><small></small></li>`).join('')}</ul>
      </div>
      <footer>
        <span role="status">Choisis un état.</span>
        <button type="button" class="vgs-apply" disabled>Appliquer</button>
      </footer>
    </div>`, { subtitle:'Sélection du MJ · Bilan privé' });
  const root = document.getElementById('vtt-group-state');
  const get = selector => root.querySelector(selector);
  const search = get('[type="search"]');
  const rows = [...root.querySelectorAll('li')];
  const choices = [...root.querySelectorAll('[data-index]')];
  const element = get('[name="element"]');
  const aggro = get('[name="aggro"]');
  const turns = get('[name="turns"]');
  const submit = get('.vgs-apply');
  const status = get('[role="status"]');
  let lib, preview;

  function choose(button) {
    if (lib === library[button.dataset.index]) return;
    lib = library[button.dataset.index];
    get('.vgs-detail').scrollTop = 0;
    for (const candidate of choices) candidate.setAttribute('aria-pressed', String(candidate === button));
    get('.vgs-options').hidden = false;
    get('.vgs-options strong').textContent = lib.label;
    get('.vgs-options p').textContent = lib.desc || '';
    element.parentElement.hidden = lib.id !== 'faiblesse';
    aggro.parentElement.hidden = lib.id !== 'taunted';
    const duration = manualConditionDuration(lib);
    turns.parentElement.hidden = duration === null;
    turns.value = duration ?? '';
    get('.vgs-options small').textContent = duration === null
      ? 'Consommé au premier coup.' : 'Laisse vide pour une durée illimitée.';
    update();
  }

  function update(confirm = false) {
    if (!lib) return;
    const tokens = scope.tokens();
    const selected = tokens.length === scope.ids.length && VS.selectedMulti.size === tokens.length
      && tokens.every(t => VS.selectedMulti.has(t.id));
    const elementId = lib.id === 'faiblesse' ? element.value : '';
    const holder = lib.id === 'taunted' ? aggro.value : '';
    let reason = '';
    if (!scope.here() || !selected || lib !== CONDITION_BY_ID[lib.id]) reason = 'La sélection ou les règles ont changé. Rouvre la commande.';
    else if (lib.id === 'faiblesse' && !VS.damageTypes?.some(t => t.id === elementId)) reason = 'Choisis un élément.';
    else if (lib.id === 'taunted' && (!holder || members.has(holder) || VS.tokens[holder]?.data?.pageId !== scope.pageId))
      reason = aggro.options.length > 1 ? 'Choisis qui attire les attaques.' : 'Il faut un autre pion sur la scène.';
    else if (!turns.parentElement.hidden && !turns.validity.valid) reason = 'Durée : de 1 à 100 tours, ou vide.';

    const plan = groupConditionPlan(tokens.map(terrainToken), scope.pageId, lib, {
      round:effectRound(VS.session?.combat), element:elementId, resistance:etatResistanceEntry,
    });
    const tags = new Map([
      ...plan.eligible.map(id => [id, 'À appliquer']),
      ...plan.immune.map(id => [id, 'Immunisé']),
      ...plan.existing.map(id => [id, 'Déjà actif']),
      ...plan.concentrating.map(id => [id, 'À traiter seul']),
    ]);
    const eligible = new Set(plan.eligible);
    rows.forEach((row,i) => {
      const id = targets[i].token.id;
      row.querySelector('small').textContent = tags.get(id) || 'Absent';
      row.classList.toggle('is-ready', eligible.has(id));
      row.title = plan.concentrating.includes(id) ? 'Applique cet état individuellement pour rompre la concentration.' : '';
    });
    const changed = confirm && preview !== JSON.stringify(plan);
    preview = JSON.stringify(plan);
    submit.disabled = !!reason || !plan.eligible.length;
    submit.textContent = submit.disabled ? 'Appliquer' : `Appliquer (${plan.eligible.length})`;
    status.textContent = reason || (changed ? 'Cibles modifiées. Vérifie le bilan.' : conditionSummary(plan));
    if (!confirm || changed || submit.disabled) return;
    if (pending.has(VS.stage)) return showNotif('Une commande est déjà en cours.', 'info');
    closeModalDirect();
    return applyState(scope, lib, {
      turns:turns.value === '' ? null : Number(turns.value),
      element:elementId, aggroTokenId:holder, aggroName:names.get(holder),
    }, plan);
  }

  search.addEventListener('input', () => {
    const query = _norm(search.value);
    const rank = button => Number(!_norm(library[button.dataset.index].label).startsWith(query));
    for (const button of choices) button.hidden = !_searchIncludes(library[button.dataset.index].label, query);
    // « faibl » propose Faiblesse avant Affaibli, y compris au clavier.
    choices.sort((a,b) => rank(a) - rank(b) || a.dataset.index - b.dataset.index);
    get('.vgs-list').append(...choices);
    get('.vgs-list p').hidden = choices.some(button => !button.hidden);
    get('.vgs-list').scrollTop = 0;
    const hiddenChoice = get('.vgs-list [aria-pressed=true][hidden]');
    if (!hiddenChoice) return;
    hiddenChoice.setAttribute('aria-pressed', 'false');
    lib = preview = null;
    get('.vgs-options').hidden = true;
    for (const row of rows) {
      row.querySelector('small').textContent = '';
      row.classList.remove('is-ready');
      row.removeAttribute('title');
    }
    status.textContent = 'Choisis un état.';
    submit.disabled = true;
    submit.textContent = 'Appliquer';
  });
  search.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    const first = choices.find(button => !button.hidden);
    if (first) { choose(first); first.focus(); }
  });
  for (const button of choices) button.addEventListener('click', () => choose(button));
  get('.vgs-options').addEventListener('input', () => update());
  submit.addEventListener('click', () => update(true));
}
