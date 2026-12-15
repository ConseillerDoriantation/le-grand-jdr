// Carnet personnel sur la table. Le panneau ne dépend pas du cycle de rendu
// du pupitre : ni un déplacement ni une mise à jour des PV ne recrée la saisie.
import { _esc } from '../../shared/html.js';
import { defenseCaption } from './vtt-defense.js';
import {
  BST_STAT_CARNET, BST_STAT_FIELD, carnetAttackRows, carnetCertaintyKey, carnetFieldRows,
  carnetHasValue, carnetIsCertain, carnetProgress, carnetRelGuess, carnetSlotValue,
  carnetValueChange, mergeCarnetChanges, setCarnetDeduction,
} from '../../shared/bestiary-carnet.js';
import { changeInteraction, DAMAGE_RELATIONS, previewDamageInteraction } from '../../shared/damage-profile.js';

export function editObservation(entry, scope, key, value) {
  if (scope === 'stat' && BST_STAT_CARNET.includes(key)) {
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < 0 || n === Number(entry[key] || 0)) return null;
    if (n) entry[key] = n;
    else delete entry[key];
    if (entry.certainties) delete entry.certainties[carnetCertaintyKey(scope,key)];
    return carnetValueChange(entry,key,scope);
  }
  if (scope === 'notes') {
    const text = String(value ?? '');
    const notes = text.trim() ? text : null;
    if ((entry.notes || null) === notes) return null;
    if (notes) entry.notes = notes;
    else delete entry.notes;
    return { notes };
  }
  if (scope === 'relation') {
    const previous = carnetRelGuess(entry);
    const relation = DAMAGE_RELATIONS.find(r => r.name === previewDamageInteraction(key,previous))?.key || '';
    if (relation === value || (value && !DAMAGE_RELATIONS.some(r => r.key === value))) return null;
    entry.relGuess = changeInteraction(previous,key,value);
    return { relGuess:entry.relGuess };
  }
  if (scope === 'ded' && setCarnetDeduction(entry,key,value)) return carnetValueChange(entry,key);
  return null;
}

// Une seule opération quand on confirme plusieurs champs d’une attaque.
export function markObservations(entry, fields) {
  const filled = fields.filter(f => carnetHasValue(entry,f.key,f.scope));
  if (!filled.length) return null;
  const certain = !filled.every(f => carnetIsCertain(entry,f.key,f.scope));
  const certainties = {};
  entry.certainties ||= {};
  for (const {key,scope} of filled) {
    const id = carnetCertaintyKey(scope,key);
    if (certain) entry.certainties[id] = true;
    else delete entry.certainties[id];
    certainties[id] = certain || null;
  }
  return { certainties };
}

// Regrouper les champs saisis de suite. Les échos d’un autre onglet peuvent
// arriver entre deux éditions : n’y superposer que les cellules en attente.
export function createCarnetQueue(save, onChange, onFailure) {
  let timer = null, pending = null, failed = false;
  const inflight = new Set();
  function supersede(older, newer) {
    for (const [k,v] of Object.entries(newer)) {
      if (!Object.hasOwn(older,k)) continue;
      if (v && typeof v === 'object' && !Array.isArray(v) && older[k] && typeof older[k] === 'object') {
        supersede(older[k],v);
        if (!Object.keys(older[k]).length) delete older[k];
      } else delete older[k];
    }
  }
  const status = () => failed ? 'error' : pending || inflight.size ? 'pending' : 'saved';
  const reconcile = data => {
    let result = data;
    for (const patch of inflight) result = mergeCarnetChanges(result,patch);
    if (pending) result = mergeCarnetChanges(result,pending);
    return result;
  };
  function add(id, patch) {
    if (!patch) return;
    pending = mergeCarnetChanges(pending,{ [id]:patch },null);
    failed = false;
    clearTimeout(timer);
    timer = setTimeout(flush,650);
    onChange(status());
  }
  async function flush() {
    clearTimeout(timer);
    timer = null;
    if (!pending) return;
    const batch = pending;
    pending = null;
    failed = false;
    // Une ancienne requête en erreur ne doit jamais réintroduire une
    // hypothèse remplacée depuis, même si sa réponse est la dernière.
    for (const older of inflight) supersede(older,batch);
    const remaining = mergeCarnetChanges({},batch,null);
    inflight.add(remaining);
    onChange(status());
    try {
      await save(batch);
    } catch (error) {
      // Réessayer uniquement les champs dont la sauvegarde a échoué.
      if (!Object.keys(remaining).length) return;
      pending = mergeCarnetChanges(remaining,pending || {},null);
      failed = true;
      onFailure(error);
    } finally {
      inflight.delete(remaining);
      onChange(status());
    }
  }
  return { add, flush, reconcile, status };
}

const symbols = {
  close:'<path d="M6 6l12 12M6 18 18 6"/>',
  check:'<path d="m5 12 4 4L19 6"/>',
  minimize:'<path d="M5 12h14"/>',
  expand:'<path d="m5 15 7-7 7 7"/>',
  book:'<path d="M5 6a3 3 0 0 1 3-3h11v15H8a3 3 0 0 0 0 6M5 6v15M10 8h5M10 12h4"/>',
};
const icon = name => `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${symbols[name]}</svg>`;
export const notebookIcon = icon('book');

// Une correction de notes ou de butin ne change pas les jauges du plateau.
export function changedEstimates(before, after) {
  const ids = new Set();
  let hp = false;
  for (const id of new Set([...Object.keys(before),...Object.keys(after)])) {
    const a = before[id] || {}, b = after[id] || {};
    if (a.pvActuel !== b.pvActuel) hp = true;
    if (a.pvActuel !== b.pvActuel || a.pmActuel !== b.pmActuel
        || a.caEstimee !== b.caEstimee || a.vitEstimee !== b.vitEstimee) ids.add(id);
  }
  return { ids,hp };
}

const statLabels = {
  pvActuel:'PV max.', pmActuel:'PM max.', caEstimee:'CA de base', vitEstimee:'Vitesse', xpEstimee:'XP',
};

function confirmButton(label) {
  return `<button type="button" class="vtn-cert" data-note="certain" aria-label="Confirmer : ${_esc(label)}" aria-pressed="false" disabled>${icon('check')}</button>`;
}

function readValue(entry,scope,key) {
  if (scope === 'notes') return entry.notes ?? '';
  if (scope === 'relation') return DAMAGE_RELATIONS.find(r => r.name === previewDamageInteraction(key,carnetRelGuess(entry)))?.key || '';
  return carnetSlotValue(entry,key,scope);
}

function observation(key, label, scope = 'ded', multiline = false, hint = '') {
  const attrs = `data-key="${_esc(key)}" data-scope="${scope}" autocomplete="off" placeholder="${_esc(hint || '—')}"`;
  return `<label class="vtn-field"><span>${_esc(label)}</span>${multiline
    ? `<textarea ${attrs} rows="${scope === 'notes' ? 5 : 2}" maxlength="${scope === 'notes' ? 12000 : 1500}"></textarea>`
    : scope === 'stat' ? `<input ${attrs} type="text" inputmode="numeric" pattern="[0-9]*" maxlength="7">`
      : `<input ${attrs} type="text" maxlength="160">`}</label>`;
}

function recordRow(label, body, open = false) {
  return `<details class="vtn-record" ${open ? 'open' : ''}>
    <summary><b data-prefix="${_esc(label)}">${_esc(label)}</b><small></small>${icon('expand')}</summary>
    <div class="vtn-record-body" data-group>
      ${body}
      <div class="vtn-confirm-row">${confirmButton(label)}</div>
    </div>
  </details>`;
}

// Indices lisibles dans le journal public, sans jamais consulter la CA du
// modèle, la défense effective, les PV réels ou le journal privé du MJ.
export function observedRolls(messages, tokenId, beastId, adjustment = 0) {
  if (!tokenId || !beastId) return [];
  const rolls = [];
  for (const m of messages) {
    if (!m || m.gmOnly || m.simulated || m._optimistic || (m.type !== 'attack' && m.type !== 'attack-multi') || m.actionUndone || m.shieldCancelled
        || m.isHeal || m.isMana || m.autoHit || m.isCrit || m.isFumble || m.typeArmorPen
        || m.technique || m.techniques?.length || m.techniqueDefenseBonus || !Number.isInteger(m.hitTotal)
        || !(m.hitD20 > 1 && m.hitD20 < 20)) continue;
    const target = m.type === 'attack-multi'
      ? (Array.isArray(m.targets) && m.targets.find(t => t?.tokenId === tokenId))
      : m.defenderTokenId === tokenId && m;
    if (!target || target.beastId !== beastId || typeof target.hit !== 'boolean'
        || target.blocked || target.isCrit || target.isFumble || target.techniqueSplash || target.shieldBlocked || target.shieldCancelled || target.actionUndone
        || target.typeArmorPen || target.techniqueDefenseBonus || Number(target.caAdjustment ?? 0) !== adjustment) continue;
    rolls.push({ total:m.hitTotal, hit:target.hit });
    if (rolls.length === 3) break;
  }
  return rolls;
}

// Seuls le total et l'issue de jets publics comparables entrent dans le calcul.
// Le bouton ne doit ni lever un secret MJ ni écrire une estimation à la place du joueur.
export function compareObservedRolls(rolls, adjustment = 0) {
  if (!rolls.length) return '';
  const min = Math.max(...rolls.filter(r => !r.hit).map(r => r.total + 1));
  const max = Math.min(...rolls.filter(r => r.hit).map(r => r.total));
  if (min > max) return 'Les résultats se contredisent. Vérifie les effets actifs au moment des jets.';
  const caption = offset => {
    if (!Number.isFinite(max)) return 'au moins ' + (min - offset);
    if (!Number.isFinite(min)) return 'au plus ' + (max - offset);
    return min === max ? String(min - offset) : `de ${min - offset} à ${max - offset}`;
  };
  return 'CA possible : ' + caption(0) + (adjustment ? ' · Base : ' + caption(adjustment) : '');
}

export function paintObservedRolls(messages) {
  const panel = document.querySelector('#vtt-root .vtt-notebook');
  const box = panel?.querySelector('.vtn-rolls');
  if (!box || !box.hasAttribute('data-adjustment')) return;
  const rolls = observedRolls(messages,panel.dataset.token,panel.dataset.creature,Number(box.dataset.adjustment));
  const signature = box.dataset.adjustment + ':' + JSON.stringify(rolls);
  if (box.dataset.rolls === signature) return;
  box.dataset.rolls = signature;
  box.hidden = !rolls.length;
  box.querySelector('[data-vtn-recent]').innerHTML = rolls.map(r => `<span data-hit="${r.hit}"><b>${r.total}</b> ${r.hit ? 'Touché' : 'Raté'}</span>`).join('');
  box.querySelector('output').textContent = compareObservedRolls(rolls, Number(box.dataset.adjustment));
}

// Jamais de texte issu des pouvoirs, statistiques ou tables de butin du MJ.
// Une créature non publiée laisse un espace de notes sans révéler sa structure.
export function notebookContent(beast, types, entry) {
  const c = beast && !beast.hidden ? beast : null;
  const stats = BST_STAT_CARNET.filter(key => c ? parseInt(c[BST_STAT_FIELD[key]]) > 0
    : ['pvActuel','caEstimee','vitEstimee'].includes(key) || carnetHasValue(entry,key,'stat'));
  const attacks = c ? carnetAttackRows(c) : [];
  const traits = c ? carnetFieldRows(c,'traits') : [];
  const loot = c ? carnetFieldRows(c,'butins') : [];
  if (c && String(c.or || '').trim()) loot.push(['but_nom_or','but_qte_or']);
  const sections = [
    ['main','Repères',true], ['powers','Capacités',attacks.length + traits.length],
    ['damage','Défenses',true], ['loot','Butin',loot.length],
  ].filter(([, ,show]) => show);

  const rows = new Map((types || []).filter(t => t?.id).map(t => [t.id,t.label || t.id]));
  for (const {key} of DAMAGE_RELATIONS) {
    const ids = carnetRelGuess(entry)[key];
    if (Array.isArray(ids)) for (const id of ids) if (!rows.has(id)) rows.set(id,id);
  }
  return `<div class="vtn-tabs" role="group" aria-label="Rubriques du carnet">
      ${sections.map(([key,label]) => `<button type="button" data-note="tab" data-section="${key}" aria-pressed="${key === 'main'}">${label}</button>`).join('')}
    </div>
    <div class="vtn-fields">
      <section data-note-pane="main">
        ${stats.length ? `<div class="vtn-stats">${stats.map(key => `<div data-group>${observation(key,statLabels[key],'stat')}${confirmButton(statLabels[key])}</div>`).join('')}</div>
        <p>${icon('check')} Valide les estimations dont tu es sûr.</p>` : ''}
        <div class="vtn-ca" hidden><span>Sur ce pion</span><b></b></div>
        <div class="vtn-rolls" hidden title="Jets simples du journal, du plus récent au plus ancien, avec le même ajustement de CA.">
          <small>Derniers jets contre ce pion</small><div data-vtn-recent></div>
          <details><summary>Comparer les jets</summary><output></output>
            <p>Un total égal à la CA touche. Seuls les jets ordinaires avec le même ajustement sont comparés.</p>
          </details>
        </div>
        ${observation('notes','Mes notes','notes',true,'Comportement, indices, tactiques…')}
      </section>
      <section data-note-pane="powers" hidden>
        ${attacks.map(({label,keys},i) => recordRow(label,
          observation(keys[0],'Nom observé')
          + `<div class="vtn-dice">${observation(keys[1],'Toucher')}${observation(keys[2],'Dégâts')}${observation(keys[3],'Portée')}</div>`
          + observation(keys[4],'Effet','ded',true),i === 0)).join('')}
        ${traits.map(([name,desc],i) => recordRow('Trait '+(i+1), observation(name,'Nom du trait')
          + observation(desc,'Description','ded',true),!attacks.length && i === 0)).join('')}
      </section>
      <section data-note-pane="damage" hidden>
        ${Array.from(rows, ([id,label]) => `<label class="vtn-type">
          <span>${_esc(label)}</span>
          <select data-scope="relation" data-key="${_esc(id)}">
            <option value="">Inconnu</option>${DAMAGE_RELATIONS.map(r => `<option value="${r.key}">${_esc(r.name)} · ${_esc(r.shortLabel)}</option>`).join('')}
          </select>
        </label>`).join('')}
        <div class="vtn-special" data-group>${observation('dmg_particularites','Particularités','ded',true,'États et attaques observés…')}${confirmButton('Particularités')}</div>
      </section>
      <section data-note-pane="loot" hidden>
        ${loot.map(([name,qty],i) => recordRow('Butin '+(i+1),`<div class="vtn-loot">${observation(name,'Objet ou or')}${observation(qty,'Quantité')}</div>`,true)).join('')}
      </section>
    </div>`;
}

function paintFields(panel, beast, entry) {
  for (const field of panel.querySelectorAll('[data-scope]')) {
    if (field === document.activeElement) continue;
    const {scope,key} = field.dataset;
    const value = readValue(entry,scope,key);
    if (field.value !== String(value)) field.value = value;
    if (scope === 'relation') field.dataset.state = value;
  }
  for (const group of panel.querySelectorAll('[data-group]')) {
    const fields = [...group.querySelectorAll('[data-scope]')];
    const filled = fields.filter(f => carnetHasValue(entry,f.dataset.key,f.dataset.scope));
    const sure = !!filled.length && filled.every(f => carnetIsCertain(entry,f.dataset.key,f.dataset.scope));
    const button = group.querySelector('.vtn-cert');
    button.setAttribute('aria-pressed',String(sure));
    button.disabled = !filled.length;
    const action = sure ? 'Marquer comme incertain' : 'Confirmer';
    button.title = filled.length ? action : 'Renseigne une valeur avant de la confirmer';
    const summary = group.parentElement.querySelector(':scope > summary');
    if (summary) {
      const title = summary.querySelector('b');
      title.textContent = fields[0].value.trim() || title.dataset.prefix;
      button.setAttribute('aria-label',action + ' : ' + title.textContent);
      button.innerHTML = icon('check') + (sure ? 'Confirmé' : 'Confirmer la ligne');
      summary.querySelector('small').textContent = `${filled.length}/${fields.length}`;
      summary.classList.toggle('is-certain',sure);
    } else button.setAttribute('aria-label',action + ' : ' + fields[0].labels[0].querySelector('span').textContent);
  }
  const progress = panel.querySelector('.vtn-progress');
  if (beast && !beast.hidden) {
    const {filled,total} = carnetProgress(beast,entry);
    progress.textContent = `${filled}/${total} indices`;
  } else progress.textContent = 'Notes personnelles';
}

function paintStatus(panel, state) {
  if (!panel) return;
  const labels = { saved:'Enregistré', pending:'Enregistrement…', error:'Échec de l’enregistrement' };
  const msg = panel.querySelector('[role=status]');
  msg.dataset.status = state;
  msg.textContent = labels[state];
  panel.querySelector('[data-note="retry"]').hidden = state !== 'error';
}

function syncLaunchers(panel) {
  for (const button of document.querySelectorAll('[data-carnet]')) {
    const active = panel && button.dataset.token === panel.dataset.token && !panel.classList.contains('is-mini');
    button.setAttribute('aria-expanded',String(!!active));
  }
}

export function tableNotebook(state, save, report, onChange, onArmorChange) {
  let panel, current;
  const queue = createCarnetQueue(save, status => paintStatus(panel,status), report);
  const fields = () => {
    if (panel) paintFields(panel,current.beast,state.bstTracker[current.id] || {});
  };
  function updateArmor(tokenId, defense) {
    if (!panel || current.tokenId !== tokenId) return;
    const hint = panel.querySelector('.vtn-ca');
    const box = panel.querySelector('.vtn-rolls');
    if (defense?.beastId !== current.id) {
      box.hidden = true;
      box.removeAttribute('data-adjustment');
      delete box.dataset.rolls;
      box.querySelector('[data-vtn-recent]').replaceChildren();
      box.querySelector('output').textContent = '';
    } else if (box.dataset.adjustment !== String(defense.caAdjustment || 0)) {
      box.dataset.adjustment = String(defense.caAdjustment || 0);
      onArmorChange?.();
    }
    hint.hidden = defense?.beastId !== current.id || !defense?.caAdjustment;
    if (hint.hidden) {
      if (hint.lastElementChild.textContent) hint.lastElementChild.textContent = '';
      return;
    }
    hint.classList.toggle('negative', defense.caAdjustment < 0);
    hint.classList.toggle('positive', defense.caAdjustment > 0);
    const text = 'CA : ' + defenseCaption(defense);
    if (hint.lastElementChild.textContent !== text) hint.lastElementChild.textContent = text;
  }

  function update(data) {
    state.bstTracker = queue.reconcile(data);
    fields();
  }

  function close() {
    if (!panel) return;
    if (queue.status() !== 'error') void queue.flush();
    panel.remove();
    panel = current = null;
    syncLaunchers(null);
  }

  function toggle(mini) {
    if (!panel) return;
    panel.classList.toggle('is-mini',mini);
    const button = panel.querySelector('[data-note="mini"]');
    button.setAttribute('aria-expanded',String(!mini));
    button.setAttribute('aria-label',mini ? 'Développer le carnet' : 'Réduire le carnet');
    button.title = button.getAttribute('aria-label');
    button.innerHTML = icon(mini ? 'expand' : 'minimize');
    if (mini) {
      void queue.flush();
      button.focus({preventScroll:true});
    }
    syncLaunchers(panel);
  }

  function record(id,patch) {
    if (!patch) return;
    queue.add(id,patch);
    if (current?.id === id) fields();
    if ('caEstimee' in patch || 'vitEstimee' in patch || 'pvActuel' in patch || 'pmActuel' in patch) onChange?.(id,patch);
  }

  function change(event) {
    const field = event.target.closest('[data-scope]');
    if (!field || event.isComposing) return;
    const {scope,key} = field.dataset;
    if (scope === 'stat' && !/^[0-9]*$/.test(field.value)) {
      field.value = readValue(state.bstTracker[current.id] || {},scope,key);
      return;
    }
    const entry = state.bstTracker[current.id] ||= {};
    const patch = editObservation(entry,scope,key,field.value);
    if (!patch) return;
    if (scope === 'relation') field.dataset.state = field.value;
    record(current.id,patch);
  }

  function click(event) {
    const btn = event.target.closest('[data-note]');
    if (!btn) return;
    switch (btn.dataset.note) {
      case 'close': return close();
      case 'retry': return queue.flush();
      case 'mini': return toggle(!panel.classList.contains('is-mini'));
      case 'expand': return toggle(false);
      case 'tab': {
        for (const tab of panel.querySelectorAll('[data-note="tab"]')) tab.setAttribute('aria-pressed',String(tab === btn));
        for (const page of panel.querySelectorAll('[data-note-pane]')) page.hidden = page.dataset.notePane !== btn.dataset.section;
        panel.querySelector('.vtn-fields').scrollTop = 0;
        return;
      }
      case 'certain': {
        const group = btn.closest('[data-group]');
        const cells = [...group.querySelectorAll('[data-scope]')].map(f => f.dataset);
        record(current.id,markObservations(state.bstTracker[current.id],cells));
        return;
      }
    }
  }

  function open({ id, tokenId, defense, name, image, beast, anchor }) {
    const parent = document.querySelector('#vtt-root .vtt-stage-column');
    if (!parent || !id) return;
    if (panel?.isConnected && current.id === id && current.tokenId === tokenId) {
      toggle(!panel.classList.contains('is-mini'));
      return;
    }
    close();
    const entry = state.bstTracker[id] || {};
    const placeRight = anchor && anchor.getBoundingClientRect().left < parent.getBoundingClientRect().left + parent.clientWidth * .4;
    current = { id,beast,tokenId };
    panel = document.createElement('aside');
    panel.className = 'vtt-notebook' + (placeRight ? ' is-right' : '');
    panel.dataset.creature = id;
    panel.dataset.token = tokenId;
    panel.setAttribute('aria-label','Carnet personnel · ' + name);
    panel.innerHTML = `<header class="vtn-head">
      <button type="button" class="vtn-title" data-note="expand" title="${_esc(name)}">
        <span>${image ? `<img src="${_esc(image)}" alt="">` : notebookIcon}</span>
        <span><small>Carnet personnel</small><b>${_esc(name)}</b></span>
      </button>
      <button type="button" data-note="mini" aria-expanded="true" aria-label="Réduire le carnet" title="Réduire le carnet">${icon('minimize')}</button>
      <button type="button" data-note="close" aria-label="Fermer le carnet" title="Fermer le carnet">${icon('close')}</button>
    </header>
    ${notebookContent(beast,state.damageTypes,entry)}
    <footer><span class="vtn-progress"></span><span role="status"></span><button type="button" data-note="retry" hidden>Réessayer</button></footer>`;
    panel.addEventListener('input',change);
    panel.addEventListener('change',change);
    panel.addEventListener('compositionend',change);
    panel.addEventListener('click',click);
    panel.addEventListener('keydown',e => {
      if (e.key === 'Enter' && e.target.matches('input') && !e.isComposing) {
        e.preventDefault();
        e.target.blur();
        void queue.flush();
      }
    });
    parent.append(panel);
    fields();
    updateArmor(tokenId,defense);
    paintStatus(panel,queue.status());
    syncLaunchers(panel);
    panel.querySelector('[aria-pressed="true"][data-section]')?.focus({preventScroll:true});
  }
  return { open, close, update, updateArmor, record, flush:queue.flush, get tokenId() { return current?.tokenId; } };
}
