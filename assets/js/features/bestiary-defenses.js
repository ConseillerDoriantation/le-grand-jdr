// Réglages du MJ et hypothèses du carnet partagent les mêmes choix, jamais les mêmes données.
import { icon } from './bestiary-workspace.js';
import { _esc, plural } from '../shared/html.js';
import { jsonClone } from '../shared/clone.js';
import { DAMAGE_RELATIONS, previewDamageInteraction } from '../shared/damage-profile.js';
import { FORMS, HIT_REL, DMG_REL, ETAT_REL, PROFILS } from '../shared/creature-rules.js';

const keys = DAMAGE_RELATIONS.map(r => r.key);

export { changeInteraction } from '../shared/damage-profile.js';

export function prepareDefenses(profile, types, conditions) {
  const available = new Set(types.map(t => t.id));
  const result = { formesAttaque:jsonClone(profile.formes || {}), resistEtats:[] };
  for (const key of keys) result[key] = (profile.types?.[key] || []).filter(t => available.has(t));
  for (const [t,k] of Object.entries(profile.etats || {})) {
    const state = conditions.find(s => s.id === t);
    if (state) result.resistEtats.push({ t,k,label:state.label || t });
  }
  return result;
}

export function defenseCount(c) {
  return keys.reduce((n,k) => n + (c[k]?.length || 0), 0)
    + (c.resistEtats?.length || 0)
    + Object.values(c.formesAttaque || {}).filter(r => r?.toucher || r?.degats).length;
}

function listedItems(catalogue, ids) {
  const items = new Map(catalogue.map(x => [x.id,x]));
  for (const id of ids) if (id && !items.has(id)) items.set(id,{ id, label:id, archived:true });
  return [...items.values()];
}

export function previewProfile(index, types, conditions) {
  const profile = PROFILS[index];
  if (!profile) return '';
  const next = prepareDefenses(profile,types,conditions);
  const items = [];
  for (const {key,name} of DAMAGE_RELATIONS) {
    if (next[key].length) items.push([name,next[key].map(id => types.find(t => t.id === id)?.label || id).join(', ')]);
  }
  for (const {k,lbl} of FORMS) {
    const form = next.formesAttaque[k];
    if (!form) continue;
    const hint = [HIT_REL.find(r => r.v === form.toucher)?.txt,DMG_REL.find(r => r.v === form.degats)?.txt].filter(Boolean);
    if (hint.length) items.push([lbl,hint.join(' · ')]);
  }
  for (const relation of ETAT_REL) {
    const states = next.resistEtats.filter(r => r.k === relation.v);
    if (states.length) items.push([relation.lbl,states.map(x => x.label).join(', ')]);
  }
  const reset = !profile.types && !profile.formes && !profile.etats;
  if (!items.length && !reset) return '<span>Aucune règle de ce profil ne correspond au catalogue de l’aventure.</span>';
  return `<div>${reset ? 'Tous les types, les formes d’attaque et les états reviendront à la normale.' :
    items.map(([name,value]) => `<div><b>${_esc(name)}</b> · ${_esc(value)}</div>`).join('')}</div>
    <button type="button" class="bst-control" data-bst-action="applyProfil" data-i="${index}">${reset ? 'Tout réinitialiser':'Appliquer le profil'}</button>`;
}

function setting(label, attrs, value, options, enabled = true) {
  return `<select aria-label="${_esc(label)}" data-bst-on="change" style="--choice:${_esc(value && options.find(o => o[0] === value)?.[2] || 'var(--text-soft)')}" ${attrs} ${enabled ? '' : 'disabled'}>
    ${options.map(([id,text,color]) => `<option value="${_esc(id)}" data-accent="${_esc(color || '')}"${(value || '') === id ? ' selected' : ''}>${_esc(text)}</option>`).join('')}
  </select>`;
}

export function damageRows(cid, data, types, player = false, enabled = true) {
  const items = listedItems(types, keys.flatMap(k => Array.isArray(data[k]) ? data[k] : []));
  const options = [['',player ? 'Inconnu' : 'Normal'], ...DAMAGE_RELATIONS.map(r => [r.key,`${r.name} · ${r.shortLabel}`,r.color])];
  if (!items.length) return '<p class="bst-hint">Aucun type de dégâts dans cette aventure.</p>';
  return items.map(t => {
    const value = previewDamageInteraction(t.id,data);
    const key = DAMAGE_RELATIONS.find(r => r.name === value)?.key || '';
    const action = player ? 'setRelGuess' : 'setRel';
    return `<label class="bst-rule-pair">
      <span>${t.icon ? `<i>${_esc(t.icon)}</i>` : ''}${_esc(t.label || t.id)}${t.archived ? ' (hors catalogue)' : ''}</span>
      ${setting(t.label || t.id,`data-bst-action="${action}" data-id="${_esc(cid)}" data-t="${_esc(t.id)}"`,key,options,enabled)}
    </label>`;
  }).join('');
}

// Une seule liste par famille : les règles actives restent éditables une fois repliée.
function ruleGroup(id, title, hint, rows) {
  return `<section class="bst-rule-group">
    <button type="button" class="bst-rule-toggle" data-bst-action="toggleRules" aria-expanded="false" aria-controls="bst-rules-${id}">
      <strong>${title}</strong><span>Tout afficher</span>${icon('next')}
    </button>
    <div id="bst-rules-${id}" class="bst-rules">
      <p class="bst-rule-help">${hint}</p>
      ${rows}
    </div>
  </section>`;
}

export function renderDefenses(c, types, conditions) {
  const effects = Array.isArray(c.resistEtats) ? c.resistEtats : [];
  const states = listedItems(conditions,effects.map(x => x.t));
  const options = ETAT_REL.map(r => [r.v,r.v ? r.short : 'Normal',r.c]);
  const formSelect = (form,axis,labels,choices) => setting(
    `${form.lbl} · ${axis === 'toucher' ? 'Toucher' : 'Dégâts'}`,
    `data-bst-action="formSet" data-id="${_esc(c.id)}" data-f="${form.k}" data-ax="${axis}"`,
    c.formesAttaque?.[form.k]?.[axis],
    choices.map(r => [r.v,labels[r.v],r.c]),
  );
  return `<div class="bst-block-title"><h3>${icon('guard')}Défenses</h3>
    <em data-bst-defense-total>${plural(defenseCount(c),'règle active', 'règles actives')}</em>
    <select class="bst-profile-select" aria-label="Choisir un profil de défense" data-bst-action="previewProfil" data-bst-on="change">
      <option value="">Profil…</option>
      ${PROFILS.map((p,i) => `<option value="${i}">${_esc(p.types || p.formes || p.etats ? p.lbl : 'Réinitialiser…')}</option>`).join('')}
    </select></div>
    <div class="bst-preset-preview" aria-live="polite"></div>
    <div class="bst-defense-grid">
      ${ruleGroup('damage','Types de dégâts','Choisis comment chaque élément affecte la créature.', damageRows(c.id,c,types))}
      ${ruleGroup('forms','Formes d’attaque','Le modificateur au toucher s’applique à l’attaquant.',`
          <div class="bst-form-rule bst-form-legend"><span>Attaque reçue</span><span>Toucher</span><span>Dégâts</span></div>
          ${FORMS.map(f => `<div class="bst-form-rule"><span>${_esc(f.lbl)}</span>
            ${f.hit ? formSelect(f,'toucher',{ '':'Normal', dis:'Désavantage', adv:'Avantage' }, HIT_REL) : '<small>Sauvegarde</small>'}
            ${formSelect(f,'degats',{ '':'Normaux', imm:'Aucun', res:'Moitié', vul:'Doubles' }, DMG_REL)}
          </div>`).join('')}
      `)}
      ${ruleGroup('states','États','Résister donne l’avantage à la sauvegarde. Une vulnérabilité donne le désavantage.',`
          ${states.length > 6 ? '<input type="search" class="bst-state-search" placeholder="Rechercher un état…" aria-label="Rechercher un état" data-bst-action="filterStates" data-bst-on="input">' : ''}
          <div class="bst-state-rules">${states.map(state => {
            const rule = effects.find(r => r.t === state.id);
            const label = (state.archived && rule?.label) || state.label || state.id;
            return `<label class="bst-rule-pair">
              <span>${_esc(label)}${state.archived ? ' (hors catalogue)' : ''}</span>
              ${setting(label,`data-bst-action="setEtatRel" data-id="${_esc(c.id)}" data-t="${_esc(state.id)}"`,rule?.k,options)}
            </label>`;
          }).join('') || '<p>Aucun état défini.</p>'}
          <p data-bst-no-state hidden>Aucun état correspondant.</p></div>
      `)}
    </div>`;
}
