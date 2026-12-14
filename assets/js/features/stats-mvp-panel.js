// Palmarès : les valeurs affichées proviennent du même calcul que le journal et le partage.
import { _esc, _norm, plural } from '../shared/html.js';
import { MVP_AXIS_GUIDE, MVP_SCORING_GUIDE } from '../shared/stats-mvp.js';

const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits:2 });
const fmt = value => number.format(value);
const icon = name => `<svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-${name}"/></svg>`;
const percent = (value, max) => Math.min(100, 100 * value / Math.max(1, max));
const weights = MVP_SCORING_GUIDE.axisWeights.map(weight => fmt(100 * weight) + ' %');

function editor({ rows, chosen, scope }) {
  const options = rows.slice().sort((a,b) => a.name.localeCompare(b.name, 'fr')).map(row =>
    `<option value="${_esc(row.id)}"${chosen?.id === row.id ? ' selected' : ''}>${_esc(row.name)}</option>`).join('');
  return `<div class="stm-editor" hidden>
    <div><b>Attribution du titre</b>
      <span>Ton choix pour ${scope} sera visible par tout le groupe. Les scores ne changent pas.</span>
    </div>
    <select aria-label="MVP de ${scope}" data-change="_statsMvpChoose">
      <option value="">Classement automatique</option>${options}
    </select>
    <button class="stm-control" type="button" data-action="_statsMvpOverridePick">Annuler</button>
    <button class="stm-control stm-save" type="button" data-action="_statsMvpApply" disabled>Enregistrer</button>
  </div>`;
}

function board({ scores, avatar }, focus) {
  const max = Math.max(100, ...scores.map(r => r.score));
  let rank = 0;
  let previous = null;
  let pending = false;
  const lines = scores.map((item, index) => {
    const provisional = !item.eligible;
    if (!provisional && item.score !== previous) rank = index + 1;
    previous = item.score;
    const divider = provisional && !pending;
    pending = provisional;
    return `${divider ? '<small>Provisoires · une seule mission</small>' : ''}<button type="button" class="stm-entry${provisional ? ' is-pending' : ''}"
      data-action="_statsMvpDetailPick" data-name="${_esc(_norm(item.name))}" data-id="${_esc(item.id)}" aria-pressed="${focus === item.id}">
      <span class="stm-rank">${provisional ? '—' : rank}</span>
      ${avatar(item.id,item.name,30)}<b title="${_esc(item.name)}">${_esc(item.name)}</b>
      <span class="stm-meter" aria-hidden="true"><i style="width:${percent(item.score,max)}%"></i></span>
      <strong>${fmt(item.score)}</strong>
    </button>`;
  }).join('');
  const search = scores.length > 6 ? `<label class="stx-search">${icon('search')}
    <input type="search" data-input="_statsMvpFilter" placeholder="Rechercher parmi ${scores.length} personnages" aria-label="Rechercher dans le classement MVP">
  </label>` : '';
  return `<section class="stm-board"><h4>Classement par impact <small>Points</small></h4>
    ${search}<div class="stm-list">${lines}</div>
    <p class="stm-missing" role="status" hidden>Aucun personnage à ce nom.</p>
  </section>`;
}

export function filterMvpBoard(input) {
  const panel = input.closest('.stm-board');
  const list = panel.querySelector('.stm-list');
  const query = _norm(input.value.trim());
  let matches = 0;
  for (const button of list.querySelectorAll('.stm-entry')) {
    button.hidden = !button.dataset.name.includes(query);
    if (!button.hidden) matches++;
  }
  const divider = list.querySelector('small');
  if (divider) divider.hidden = !list.querySelector('.is-pending:not([hidden])');
  panel.querySelector('.stm-missing').hidden = matches > 0;
  list.scrollTop = 0;
  if (!query) revealSelection(list);
}

function revealSelection(list) {
  const current = list?.querySelector('[aria-pressed=true]:not([hidden])');
  if (!current) return;
  const top = current.getBoundingClientRect().top - list.getBoundingClientRect().top;
  if (top < 0 || top + current.offsetHeight > list.clientHeight) {
    list.scrollTop += top - (list.clientHeight - current.offsetHeight) / 2;
  }
}

export function mvpSelection(model) {
  if (!model?.active) return null;
  const mission = model.active.details.missions?.[model.missionIndex];
  return { identity:model.identity, id:model.active.id, session:mission?.sessions[model.sessionIndex]?.key };
}

function selectScorer(model, item, key) {
  model.active = item;
  const { missions, central } = item.details;
  const restored = key && missions?.find(m => m.sessions.some(s => s.key === key));
  model.missionIndex = missions ? missions.indexOf(restored || central[0]) : 0;
  model.sessionIndex = restored ? restored.sessions.findIndex(s => s.key === key) : 0;
}

function heading({ winners, chosen, scope, avatar, scores, legacy }) {
  const people = chosen ? [chosen] : winners;
  const names = people.length <= 3 ? people.map(row => _esc(row.name)).join(' &amp; ') : `${people.length} personnages ex æquo`;
  const portraits = people.slice(0,3).map(row => avatar(row.id,row.name,people.length > 1 ? 38 : 50)).join('');
  const empty = !scores.length ? 'Pas de contribution mesurable' : 'Deux scores comparables sont nécessaires';
  const label = `MVP de ${scope}${chosen ? ' · Choix du MJ' : winners.length > 1 ? ' · Ex æquo' : ''}`;
  const subtitle = chosen ? 'Classement indicatif' : winners.length ? `${fmt(winners[0].score)} pts` : '';
  return `<div class="stm-winner">
    <span class="stm-images">${portraits}</span>
    <div><small>${label}${legacy ? ' · historique sans date' : ''}</small>
      <h3>${names || empty}${subtitle ? ` <span>${subtitle}</span>` : ''}</h3>
    </div>
  </div>`;
}

function missionsView(item, active) {
  const { missions, central, sessionCount } = item.details;
  const max = Math.max(100, ...missions.map(mission => mission.score));
  const midpoints = central.map(m => fmt(m.score)).join(' + ');
  const caption = missions.length === 1
    ? `Moyenne sur ${plural(sessionCount,'séance')}`
    : central.length === 2 ? `Médiane : (${midpoints}) ÷ 2` : `Médiane sur ${missions.length} missions`;
  return `<section class="stm-missions">
    <h4>Missions de ${_esc(item.name)}<small>${plural(sessionCount,'séance')}</small></h4>
    <div class="stm-arithmetic"><span>${caption}</span><b>${fmt(item.score)} pts</b></div>
    <div class="stm-mission-list">${missions.map((mission, index) => {
      const current = index === active;
      const isCentral = central.includes(mission) && missions.length > 1;
      const label = mission.label || `Mission ${missions.length - index}`;
      return `<button type="button" class="stm-mission" aria-pressed="${current}" data-action="_statsMvpMission" data-index="${index}" title="${_esc(label)} · ${plural(mission.sessions.length,'séance')}">
        <span>${_esc(label)}</span>
        ${isCentral ? '<small>Médiane</small>' : ''}
        <strong>${fmt(mission.score)}</strong>
        <span class="stm-meter" aria-hidden="true"><i style="width:${percent(mission.score,max)}%"></i></span>
      </button>`;
    }).join('')}</div>
  </section>`;
}

// Les séances sont stockées de la plus récente à la plus ancienne.
// Les barres se lisent de gauche à droite dans l’ordre de jeu.
function sessionTrail(mission, selected) {
  if (mission.sessions.length < 2) return '';
  const max = Math.max(1, ...mission.sessions.map(s => s.score));
  return `<div class="stm-trail" role="group" aria-label="Score par séance">
    ${mission.sessions.map(({ label, score }, i) => `<button type="button" data-action="_statsMvpSession"
      data-index="${i}" aria-pressed="${i === selected}" aria-label="${_esc(label)} : ${fmt(score)} points" title="${_esc(label)} · ${fmt(score)} pts">
      <strong>${fmt(score)}</strong>
      <span aria-hidden="true"><i style="height:${percent(score,max)}%"></i></span>
      <small>${_esc(label.slice(0,5))}</small>
    </button>`).reverse().join('')}
  </div>`;
}

function rawPart(part) {
  const title = /^(?:PM|PV)/.test(part.label) ? part.label : part.label[0].toLowerCase() + part.label.slice(1);
  return [fmt(part.count),part.count === 1 ? part.singular : title,part.coef === 1 ? '' : '× ' + fmt(part.coef)].join(' ').trim();
}

function detailedScore(item, mission, sessionIndex, legacy = false) {
  const selected = mission?.sessions[sessionIndex] || item.details;
  const mode = mission?.sessions.length > 1;
  const unit = legacy ? 'de l’historique' : 'de la séance';
  const label = mission ? mission.label : item.name;
  return `<section class="stm-work">
    <h4>${_esc(label)}${mode ? `<small>Moyenne : ${fmt(mission.score)} pts</small>` : ''}</h4>
    ${mission ? sessionTrail(mission,sessionIndex) : ''}
    <div class="stm-calculation" aria-live="polite">
    ${selected.key ? `<button type="button" class="stm-open" data-action="_statsOpenSessionSummary" data-scope="${_esc(selected.key)}">Séance du ${_esc(selected.label)} <span aria-hidden="true">→</span></button>` : ''}
    <table class="stm-math"><thead><tr><th>Contribution</th><th>Indice</th><th>Poids</th><th>Points</th></tr></thead>
      <tbody>${selected.entries.map(entry => {
        const source = entry.parts.map(rawPart).join(' + ');
        const note = entry.limit && entry.baseNormalized > entry.limit ? 'plafonné' : 'après paliers';
        const scale = entry.normalized === entry.baseNormalized ? '' : ` → ${fmt(entry.normalized)} ${note}`;
        return `<tr data-axis="${entry.key}">
          <th scope="row">${entry.raw ? `<details data-drawer-key="score-${entry.key}">
            <summary>${entry.label}<small>${source}</small></summary>
            <small>${fmt(entry.raw)} ÷ ${fmt(entry.reference)} × 100 ≈ ${fmt(entry.baseNormalized)}${scale}</small>
          </details>` : entry.label}</th>
          <td>${fmt(entry.normalized)}</td>
          <td>${weights[entry.axisRank-1]}</td>
          <td>${fmt(entry.points)}</td>
        </tr>`;
      }).join('')}</tbody>
      <tfoot><tr><th scope="row" colspan="3">Score ${unit}${selected.gained !== selected.score ? ` <small>${fmt(selected.gained)} arrondi</small>` : ''}</th>
      <td>${fmt(selected.score)}</td></tr></tfoot>
    </table>
    </div>
  </section>`;
}

function readout(model) {
  const { active, missionIndex, sessionIndex } = model;
  const missions = active.details.missions;
  return `${missions ? missionsView(active,missionIndex) : ''}${detailedScore(active,missions?.[missionIndex],sessionIndex,model.legacy)}`;
}

function guide(references) {
  const { axes, softCaps, minimumCalibrationSamples } = MVP_SCORING_GUIDE;
  const scale = softCaps.map((tier, i) => {
    const start = softCaps[i-1]?.upTo || 0;
    const label = Number.isFinite(tier.upTo) ? `${start} à ${tier.upTo}` : `Au-delà de ${start}`;
    return `<span>${label} <b>${fmt(tier.multiplier * 100)} %</b></span>`;
  }).join('');
  return `<section class="stm-guide" id="stm-method" hidden>
    <div><h4>Du jeu au score</h4>
      <p>Pour chaque séance, le total brut d’un axe est divisé par son repère, puis multiplié par 100. Au-delà du repère, seules les tranches supplémentaires sont atténuées.</p>
      <div class="stm-tiers">${scale}</div>
      <p>Les quatre indices sont triés du plus fort au plus faible. Leurs poids sont ${weights.join(' · ')}. Le score de la séance est la somme des points, arrondie à l’unité.</p>
      <p>On fait la moyenne des séances jouées pour chaque mission, puis la médiane des missions. Une séance sans mission compte séparément. Une séance sans action mesurable n’ajoute pas de zéro.</p>
      <p>Il faut deux candidats pour décerner le titre. Sur plusieurs missions, seuls les personnages notés sur au moins deux missions sont classés, même si tu filtres les personnages. Les ex æquo se partagent le titre.</p>
    </div>
    <div><h4>Repères de la campagne</h4>
      <p>Médiane des contributions positives par séance, avant les filtres. En dessous de ${minimumCalibrationSamples} observations, le repère par défaut s’applique. Les minimums évitent de surévaluer une seule action.</p>
      ${Object.entries(MVP_AXIS_GUIDE).map(([key, axis]) =>
        `<div class="stm-rule"><b>${axes[key].label} · repère ${fmt(references[key])}</b> <span class="stm-ref">(min. ${fmt(axes[key].floor)} · défaut ${fmt(axes[key].reference)})</span>
          <small>${axis.contributions.map(part => `${part.label} × ${fmt(part.coef)}`).join(' + ')}</small>
          <span>${axis.summary} ${axis.note || ''}</span></div>`).join('')}
    </div>
  </section>`;
}

export function mvpPanel(model) {
  const { chosen, admin, scores, references } = model;
  const initial = scores.find(item => item.id === model.selection?.id)
    || scores.find(item => item.id === chosen?.id) || scores[0];
  if (initial) selectScorer(model,initial,model.selection?.session);
  return `<section class="stm" aria-label="MVP">
    <header>
      ${heading(model)}
      <div class="stm-tools">
        <button type="button" class="stm-control" aria-expanded="false" aria-controls="stm-method" data-action="_statsMvpExplain">Calcul du score ${icon('chevron')}</button>
        ${admin ? `<button type="button" class="stm-control" data-action="_statsMvpOverridePick" aria-expanded="false">${icon('star')}${chosen ? 'Changer le MVP' : 'Désigner le MVP'}</button>` : ''}
      </div>
    </header>
    ${admin ? editor(model) : ''}
    ${guide(references)}
    ${initial ? `<div class="stm-columns${initial.details.missions ? ' has-missions' : ''}">
      ${board(model,initial.id)}
      <div class="stm-detail">${readout(model)}</div>
    </div>` : ''}
  </section>`;
}

export function changeMvpDetail(btn, model) {
  const root = btn.closest('.stm');
  if (!model?.active || !root) return;
  const panel = root.querySelector('.stm-detail');
  if (btn.dataset.id) {
    const item = model.scores.find(entry => entry.id === btn.dataset.id);
    if (!item || item === model.active) return;
    selectScorer(model,item);
    root.querySelector('.stm-entry[aria-pressed=true]')?.setAttribute('aria-pressed','false');
    btn.setAttribute('aria-pressed','true');
    panel.innerHTML = readout(model);
  } else {
    const { missions } = model.active.details;
    if (!missions) return;
    const select = btn.dataset.action === '_statsMvpSession';
    if (select) {
      model.sessionIndex = Number(btn.dataset.index);
      panel.querySelector('.stm-trail [aria-pressed=true]')?.setAttribute('aria-pressed','false');
      btn.setAttribute('aria-pressed','true');
    } else {
      model.missionIndex = Number(btn.dataset.index);
      model.sessionIndex = 0;
      panel.querySelector('.stm-mission[aria-pressed=true]')?.setAttribute('aria-pressed','false');
      btn.setAttribute('aria-pressed','true');
    }
    const mission = missions[model.missionIndex];
    if (!mission?.sessions[model.sessionIndex]) return;
    const next = document.createElement('template');
    next.innerHTML = detailedScore(model.active, mission, model.sessionIndex);
    // Changer le détail sans reconstruire le graphique ni déplacer le focus.
    if (select) panel.querySelector('.stm-calculation').replaceWith(next.content.querySelector('.stm-calculation'));
    else panel.querySelector('.stm-work').replaceWith(next.content);
  }
  revealMission(root);
}

export function revealMission(root) {
  revealSelection(root?.querySelector('.stm-list'));
  revealSelection(root?.querySelector('.stm-mission-list'));
  const trail = root.querySelector('.stm-trail');
  const point = trail?.querySelector('[aria-pressed=true]');
  if (!point) return;
  const left = point.getBoundingClientRect().left - trail.getBoundingClientRect().left;
  if (left < 0 || left + point.offsetWidth > trail.clientWidth) {
    trail.scrollLeft += left - (trail.clientWidth - point.offsetWidth) / 2;
  }
}

export function toggleMvpTool(btn, tool) {
  const root = btn.closest('.stm');
  const area = root?.querySelector(tool);
  if (!area) return;
  const show = area.hidden;
  for (const [selector, action] of [['.stm-editor','_statsMvpOverridePick'],['.stm-guide','_statsMvpExplain']]) {
    const pane = root.querySelector(selector);
    if (!pane) continue;
    pane.hidden = selector !== tool || !show;
    const trigger = root.querySelector(`header [data-action="${action}"]`);
    trigger.setAttribute('aria-expanded', String(!pane.hidden));
    if (pane.hidden && pane.contains(btn)) trigger.focus({ preventScroll:true });
    if (pane.hidden && selector === '.stm-editor') {
      const field = pane.querySelector('select');
      field.selectedIndex = Math.max(0,[...field.options].findIndex(option => option.defaultSelected));
      pane.querySelector('.stm-save').disabled = true;
    }
  }
  if (show) area.querySelector('select')?.focus({ preventScroll:true });
}
