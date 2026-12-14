// Graphiques du carnet : uniquement les données filtrées de la vue, jamais de lecture réseau.
import { _esc, plural } from '../shared/html.js';
import { metricValue, rollLabels } from './stats-fieldbook.js';

const decimal = new Intl.NumberFormat('fr-FR', { maximumFractionDigits:1 });
const fmt = value => Number.isFinite(value) ? decimal.format(value) : '—';
const pct = (value, total) => total > 0 ? 100 * value / total : 0;
const percent = (value, total) => total > 0 ? `${fmt(pct(value, total))} %` : '—';
const rowMetrics = ['dmgDealt','dmgTaken','heal','kosDealt','kosTaken','rolls'];
const families = ['attacks','spells','skills','saves'];
const colors = {
  dmgDealt:'jade', dmgTaken:'rose', heal:'sky', kosDealt:'amber', kosTaken:'rose',
  attacks:'amber', spells:'purple', skills:'jade', saves:'sky', rolls:'jade',
  attacksTaken:'rose', attacksAvoided:'sky', spellsCast:'purple',
};
const palette = {
  jade:'var(--plot-jade)', sky:'var(--plot-sky)', rose:'var(--plot-rose)',
  purple:'var(--plot-purple)', amber:'var(--plot-amber)', faint:'var(--plot-faint)',
};
const ink = key => palette[colors[key] || 'jade'];

// Les séries superposées ont toujours la même unité ET le même dénominateur.
const peerMetrics = [
  ['dmgDealt','dmgTaken','heal'], ['kosDealt','kosTaken'],
  ['attacks','attacksTaken','attacksAvoided'],
];
export function chartMetrics(key) {
  const values = peerMetrics.find(list => list.includes(key)) || [];
  return [key, ...values.filter(name => name !== key)];
}

// Graduations régulières depuis zéro, sans arrondir les observations elles-mêmes.
export function chartScale(max, integral = true) {
  if (!(max > 0)) return { top:1, ticks:[0,1] };
  const magnitude = 10 ** Math.floor(Math.log10(max / 4));
  const step = Math.max(integral ? 1 : 0.1, [1,1.5,2,2.5,3,4,5,6,8,10]
    .map(v => v * magnitude).find(v => v * 4 >= max && (!integral || Number.isInteger(v))) || 10 * magnitude);
  const count = Math.ceil(max / step);
  return { top:step * count, ticks:Array.from({ length:count + 1 }, (_,i) => i * step) };
}

export function sessionTrend(sessions, key, perParticipant = false, alone = false) {
  const scaleKeys = alone ? [key] : chartMetrics(key);
  const points = sessions.map(session => {
    const n = perParticipant ? session.rows.length : 1;
    const values = scaleKeys.map(name => n ? metricValue(session.agg, name) / n : null);
    return { session, values };
  });
  const primary = points.map(point => point.values[0]).filter(Number.isFinite);
  const scale = chartScale(Math.max(0, ...points.flatMap(p => p.values)), !perParticipant);
  return { scaleKeys, points, scale, peak:primary.length ? Math.max(...primary) : null,
    mean:primary.length ? primary.reduce((sum,v) => sum + v, 0) / primary.length : null };
}

// Points de séance à intervalles réguliers. Un trou n'est jamais relié au suivant.
export function seriesPath(values, top) {
  let drawing = false;
  return values.map((value, i) => {
    if (!Number.isFinite(value)) { drawing = false; return ''; }
    const command = drawing ? 'L' : 'M';
    drawing = true;
    return `${command}${((i + .5) * 1000 / values.length).toFixed(2)},${(200 - value / top * 200).toFixed(2)}`;
  }).join('');
}
const svg = content => `<svg viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden="true">${content}</svg>`;
const line = (values, max, key) => `<path vector-effect="non-scaling-stroke" stroke="${ink(key)}" fill="none" d="${seriesPath(values,max)}"/>`;

function metricRail(aggregate, sessions, key, labels) {
  return `<nav class="stg-totals" aria-label="Totaux et tendances par séance">${rowMetrics.map(name => {
    const total = metricValue(aggregate, name);
    const sequence = sessions.map(s => metricValue(s.agg, name));
    const max = Math.max(0, ...sequence);
    const mean = sequence.length > 1 ? sequence.reduce((sum,v) => sum + v, 0) / sequence.length : null;
    return `<button type="button" style="--series:${ink(name)}" aria-pressed="${name === key}" data-action="_statsSelectMetric" data-key="${name}">
      <span>${_esc(labels[name].lbl)}${mean != null ? `<small>${fmt(mean)} / séance</small>` : ''}</span>
      ${sequence.length > 1 ? svg(max ? line(sequence,max,name) : '') : '<i></i>'}<b>${fmt(total)}</b></button>`;
  }).join('')}</nav>`;
}

function plotMark(point, i, model, labels) {
  const { session:s, values } = point;
  const { scale, scaleKeys, points } = model;
  const date = s.dateLabel || s.key;
  const summary = values.map((value,k) => `${labels[scaleKeys[k]].lbl} : ${fmt(value)}`).join(', ');
  const hint = [date, s.missionLabel, s.groupLabel, plural(s.rows.length,'personnage')].filter(Boolean).join(' · ');
  const isCurrent = i === points.length - 1;
  return `<button type="button" class="stg-slice${isCurrent ? ' current' : ''}" tabindex="${isCurrent ? 0 : -1}"
      data-action="_statsOpenSessionSummary" data-scope="${_esc(s.key)}" aria-label="${_esc(hint)}. ${_esc(summary)}. Voir la séance"
      data-detail="${_esc(hint)}" data-numbers="${_esc(JSON.stringify(values.map(fmt)))}">
    ${values.map((v,k) => Number.isFinite(v) ? `<i style="bottom:${pct(v,scale.top)}%;--dot:${ink(scaleKeys[k])}"></i>` : '').join('')}
  </button>`;
}

function sessionScrubber(length) {
  return `<label class="stg-scrub" hidden>
    <input type="range" min="1" max="${length}" value="${length}" step="1" aria-label="Parcourir les séances">
    <span aria-hidden="true">${length} / ${length}</span>
  </label>`;
}

function plotGraphic(model, labels) {
  const { points, scale, scaleKeys, mean } = model;
  const curves = scaleKeys.map((key,i) => line(points.map(p => p.values[i]),scale.top,key)).reverse().join('');
  return `<div class="stg-field" data-count="${points.length}" style="--steps:${points.length}">
    ${scale.ticks.map(v => `<span aria-hidden="true" class="stg-rule" style="bottom:${pct(v,scale.top)}%"><b>${fmt(v)}</b></span>`).join('')}
    ${scaleKeys.length === 1 && mean > 0 ? `<span class="stg-mean" style="bottom:${pct(mean,scale.top)}%"></span>` : ''}
    ${svg(curves)}
    <div class="stg-slices${points.length > 30 ? ' dense' : ''}">${points.map((point,i) => plotMark(point,i,model,labels)).join('')}</div>
    <div class="stg-x" aria-hidden="true">${points.map(({session}) => `<small>${_esc(session.dateLabel.slice(0,5))}</small>`).join('')}</div>
  </div>${sessionScrubber(points.length)}`;
}

export function campaignPlot({ sessions, aggregate, key, labels, perParticipant, alone, select }) {
  const compared = chartMetrics(key).length > 1;
  const model = sessionTrend(sessions,key,perParticipant,alone);
  const { scaleKeys, points, mean, peak } = model;
  const latest = points.at(-1);
  if (!latest) return '';
  const session = latest.session;
  const name = labels[key].lbl;
  return `<div class="stg-overview">
    <section class="stg-history" aria-label="Évolution par séance">
      <header><div><h3>Évolution par séance</h3>
        <p>${_esc(name)} · moyenne <b>${fmt(mean)}</b> · pic <b>${fmt(peak)}</b></p></div>
        <div class="stg-controls"><div class="stats-segm">
          <button type="button" class="${perParticipant ? '' : 'on'}" aria-pressed="${!perParticipant}" data-action="_statsEvolutionMode" data-mode="total">Total</button>
          <button type="button" class="${perParticipant ? 'on' : ''}" aria-pressed="${perParticipant}" data-action="_statsEvolutionMode" data-mode="participant">Par participant</button>
        </div>${select}</div>
      </header>
      <div class="stg-key">
        ${scaleKeys.map((metric,i) => `<span style="--series:${ink(metric)}">${_esc(labels[metric].lbl)} <b>${fmt(latest.values[i])}</b></span>`).join('')}
        ${scaleKeys.length === 1 && mean > 0 ? '<small>Moyenne</small>' : ''}
        ${compared ? `<button type="button" data-action="_statsPlotMode">${alone ? 'Comparer' : 'Isoler'}</button>` : ''}
      </div>
      ${plotGraphic(model, labels)}
      <button class="stg-probe" type="button" data-action="_statsOpenSessionSummary" data-scope="${_esc(session.key)}">
        <span>${_esc([session.dateLabel,session.missionLabel,session.groupLabel,plural(session.rows.length,'personnage')].filter(Boolean).join(' · '))}</span>
        <strong>Ouvrir la séance →</strong>
      </button>
    </section>
    ${metricRail(aggregate,sessions,key,labels)}
  </div>`;
}

// Une seule étape de tabulation ; les flèches permettent d’inspecter les séances
// voisines. Un changement de point ne reconstruit ni l’onglet ni les courbes.
export function bindCampaignPlot(root) {
  const panel = root.querySelector('.stg-history');
  if (!panel) return null;
  const field = panel.querySelector('.stg-field');
  const targets = [...field.querySelectorAll('.stg-slice')];
  const values = panel.querySelectorAll('.stg-key b');
  const detail = panel.querySelector('.stg-probe');
  const probe = detail.querySelector('span');
  const scrub = panel.querySelector('.stg-scrub');
  const range = scrub.querySelector('input');
  const position = scrub.querySelector('span');
  let current = null;
  const ticks = panel.querySelectorAll('.stg-x small');
  const mark = target => {
    if (!target || target === current) return;
    if (current) {
      current.classList.remove('current');
      current.tabIndex = -1;
    }
    target.classList.add('current');
    target.tabIndex = 0;
    current = target;
    const series = JSON.parse(target.dataset.numbers);
    values.forEach((v,i) => { v.textContent = series[i]; });
    detail.dataset.scope = target.dataset.scope;
    root.dataset.plotSession = target.dataset.scope;
    probe.textContent = target.dataset.detail;
    const index = targets.indexOf(target) + 1;
    range.value = String(index);
    range.setAttribute('aria-valuetext', target.getAttribute('aria-label'));
    position.textContent = `${index} / ${targets.length}`;
  };
  range.oninput = () => mark(targets[range.valueAsNumber - 1]);
  // Le repère survit aux changements d’indicateur et de graphique sur la
  // même page. Après filtrage, revenir à la dernière séance si besoin.
  const selectedSession = root.dataset.plotSession;
  mark(field.querySelector('.current') || targets.at(-1));
  if (selectedSession) mark(targets.find(t => t.dataset.scope === selectedSession));
  targets.forEach((target,i) => {
    target.onfocus = () => mark(target);
    target.onpointerenter = event => {
      if (event.pointerType === 'mouse') mark(target);
    };
    target.onkeydown = event => {
      const index = { ArrowRight:i+1, ArrowLeft:i-1, Home:0, End:targets.length-1 }[event.key];
      if (!Number.isInteger(index)) return;
      event.preventDefault();
      event.stopPropagation();
      targets[index]?.focus({ preventScroll:true });
    };
    target.onclick = event => {
      if (event.pointerType === 'touch' && event.detail) {
        mark(target);
        event.stopPropagation();
      }
    };
  });
  const fitTicks = () => {
    const width = field.clientWidth;
    scrub.hidden = targets.length < 2 || width >= targets.length * 22;
    let last = width + 50;
    // Réserver la date la plus récente, puis placer seulement les libellés
    // qui tiennent sous leurs points. Aucun jet ni aucune séance n'est retiré.
    for (let i = ticks.length - 1; i >= 0; i--) {
      const left = Math.max(0, Math.min(width - 42, (i + .5) * width / ticks.length - 21));
      ticks[i].hidden = last - left < 49;
      if (!ticks[i].hidden) {
        ticks[i].style.left = `${left}px`;
        last = left;
      }
    }
  };
  fitTicks();
  return { resize:fitTicks, field };
}

export function rollMix(rows) {
  const data = families.map(key => ({ key, rolls:rows.reduce((sum,row) => sum + (row.families[key]?.rolls || 0),0) }));
  const total = data.reduce((sum,d) => sum + d.rolls,0);
  if (!total) return '';
  const bars = data.filter(d => d.rolls > 0).map(({key,rolls}) =>
    `<i style="background:${ink(key)};flex:${rolls}"></i>`).join('');
  return `<section class="stg-mix">
    <header><h3>Répartition des jets</h3><button type="button" data-action="_statsSetTab" data-tab="dice" data-kind="all">Explorer les jets →</button></header>
    <div class="stg-count"><b>${fmt(total)}</b> ${total > 1 ? 'jets' : 'jet'}</div>
    <div class="stg-split" aria-hidden="true">${bars}</div>
    <div class="stg-list">${data.map(({ key,rolls }) => `<button type="button" data-action="_statsSetTab" data-tab="dice" data-kind="${key}" style="--series:${ink(key)}">
      <span>${rollLabels[key]}</span><b>${fmt(rolls)}</b><small>${percent(rolls,total)}</small></button>`).join('')}</div>
  </section>`;
}

// Une échelle commune aux deux côtés de chaque ligne, jamais un axe commun
// à des valeurs incompatibles (dégâts, pourcentage, nombre de jets).
export function comparisonPair(items, ids = [], preferred = '') {
  if (items.length < 2) return [];
  const find = id => items.find(row => row.id === id);
  const a = find(ids[0]) || find(preferred) || items[0];
  const b = find(ids[1]);
  return [a, b && b !== a ? b : items.find(row => row !== a)];
}

export function sharedSessions(pair) {
  if (pair.length !== 2) return [];
  const other = new Set(pair[1].played);
  return pair[0].played.filter(key => other.has(key));
}

export function pairedPlayers({ items, pair, avatar, owner, perSession, labels, selected, sharedCount = 0, sharedOnly = false }) {
  if (pair.length < 2) return '';
  const options = [...items].sort((a,b) => a.name.localeCompare(b.name,'fr'));
  const player = (row, side) => `<div class="stg-player">
    <button type="button" class="stg-portrait" data-action="_statsInspectRolls" data-tab="profile" data-id="${_esc(row.id)}"
      aria-label="Ouvrir la fiche de ${_esc(row.name)}">${avatar(row.id,row.name,76)}</button>
    <div><select aria-label="${side ? 'Second' : 'Premier'} personnage à comparer" data-change="_statsPair" data-index="${side}">
      ${options.map(r => `<option value="${_esc(r.id)}"${r.id === row.id ? ' selected' : r.id === pair[1-side].id ? ' disabled' : ''}>${_esc(r.name)}</option>`).join('')}
    </select>
    <span>${_esc([owner(row.id),plural(row.played.length,'séance')].filter(Boolean).join(' · '))}</span></div>
  </div>`;
  const names = new Map(labels);
  const keys = [...new Set([selected, 'dmg','heal','taken','hitRate','rolls','d20'])];
  const lineHtml = keys.map(key => {
    const values = pair.map(row => row.values[key]);
    const max = key === 'hitRate' ? 100 : key === 'd20' ? 20 : Math.max(0, ...values);
    if (!max && key !== selected) return '';
    const display = values.map(value => value == null ? '—' : fmt(value) + (key === 'hitRate' ? ' %' : ''));
    const label = names.get(key);
    return `<li class="${key === selected ? 'stg-selected' : ''}">
      <b>${display[0]}</b><span><i style="width:${pct(values[0],max)}%"></i></span>
      <strong>${_esc(label)}</strong>
      <span><i style="width:${pct(values[1],max)}%"></i></span><b>${display[1]}</b>
    </li>`;
  }).join('');
  return `<section class="stg-compare" aria-label="Comparaison des personnages">
    ${player(pair[0],0)}${player(pair[1],1)}
    <div class="stg-mirror"><h3>${perSession ? 'Comparaison par séance jouée' : 'Comparaison directe'}</h3>
      <ul>${lineHtml}</ul>
      <div class="stg-pair-filter">${sharedCount ? `<label>
        <input type="checkbox" data-change="_statsPairShared"${sharedOnly ? ' checked' : ''}>
        Seulement ${sharedCount === 1 ? 'la séance' : `les ${fmt(sharedCount)} séances`} en commun
      </label>` : 'Aucune séance en commun'}</div>
    </div>
  </section>`;
}

const combatPlots = {
  attack: {
    title:'Précision des attaques', labels:['Touches','Sans touche'], rate:'Précision', total:'Attaques', colors:['jade','rose'],
    pair:c => [c.hits, c.attacks - c.hits],
  },
  defense: {
    title:'Résultat des ciblages', labels:['Évités','Non évités'], rate:'Évitement', total:'Ciblages', colors:['sky','rose'],
    pair:c => [c.attacksAvoided, c.attacksTaken - c.attacksAvoided],
  },
  magic: {
    title:'Utilisation des PM', labels:['PM dépensés','PM rendus'], total:'PM dépensés', colors:['purple','sky'],
    pair:c => [c.pmSpent,c.manaHealed],
  },
};

// Les PM rendus à un allié ne sont ni un remboursement ni une fraction
// des PM dépensés. Seules les attaques et les défenses peuvent être empilées.
export function combatSeries(kind, source) {
  const view = combatPlots[kind];
  return source.map(row => {
    const values = view.pair((row.agg || row).combat);
    const total = view.rate ? values[0] + values[1] : Math.max(...values);
    const info = values.map(fmt);
    if (view.rate) info.push(percent(values[0],total));
    return { row, values, total, info };
  });
}

function sessionBars(view, source, scale) {
  const names = [...view.labels,view.rate].filter(Boolean);
  return `<div class="stg-field" style="--steps:${source.length}">
    ${scale.ticks.map(v => `<span aria-hidden="true" class="stg-rule" style="bottom:${pct(v,scale.top)}%"><b>${fmt(v)}</b></span>`).join('')}
    <div class="stg-slices">${source.map(({ row,values,info },i) => {
      const current = i === source.length - 1;
      const hint = [row.dateLabel,row.missionLabel,row.groupLabel].filter(Boolean).join(' · ');
      const describe = info.map((v,k) => `${names[k]} : ${v}`).join(', ');
      return `<button type="button" class="stg-slice${current ? ' current' : ''}" tabindex="${current ? 0 : -1}"
        data-action="_statsOpenSessionSummary" data-scope="${_esc(row.key)}" data-detail="${_esc(hint)}"
        data-numbers="${_esc(JSON.stringify(info))}" aria-label="${_esc(hint)}. ${_esc(describe)}. Voir la séance">
        <span class="stg-stack${view.stacked || view.rate ? '' : ' grouped'}">${values.map((v,k) =>
          `<span style="height:${pct(v,scale.top)}%;background:${palette[view.colors[k]]}"></span>`).join('')}</span>
      </button>`;
    }).join('')}</div>
    <div class="stg-x" aria-hidden="true">${source.map(({ row }) => `<small>${_esc(row.dateLabel.slice(0,5))}</small>`).join('')}</div>
  </div>${sessionScrubber(source.length)}`;
}

export function combatPlot({ rows, sessions, kind, avatar }) {
  const view = combatPlots[kind];
  const series = combatSeries(kind,sessions);
  const scope = combatSeries(kind,rows).filter(p => p.total)
    .sort((a,b) => b.total - a.total || a.row.name.localeCompare(b.row.name,'fr'));
  if (!scope.length) return '';
  const max = Math.max(0,...series.map(p => p.total));
  const graph = series.length > 1 && max > 0;
  const last = series.at(-1);
  const leader = scope[0].total;
  const profile = `<section class="stg-breakdown">
    <h3>${view.rate ? view.total : 'PM par personnage'}</h3>
    <div class="stg-players">${scope.map(({row,values,info,total}) => {
      const description = view.labels.map((label,i) => `${label} : ${info[i]}`).join(', ');
      return `<button type="button" class="stg-skill-row" data-action="_statsInspectRolls" data-tab="profile"
        data-id="${_esc(row.id)}" title="${_esc(description)}">
        ${avatar(row.id,row.name,32)}
        <span><b>${_esc(row.name)}</b>
        <span class="stg-summary-bars${view.rate ? '' : ' grouped'}">${values.map((v,k) =>
          `<i style="width:${pct(v,leader)}%;background:${palette[view.colors[k]]}"></i>`).join('')}</span></span>
        <span><b>${view.rate ? info[2] : `${info[0]} PM`}</b>
          <small>${view.rate ? `${info[0]} / ${fmt(total)}` : `${info[1]} rendus`}</small></span></button>`;
    }).join('')}</div>
  </section>`;
  const key = `<div class="stg-key">${view.labels.map((label,i) =>
    `<span style="--series:${palette[view.colors[i]]}">${label} ${graph ? `<b>${last.info[i]}</b>` : ''}</span>`).join('')}
    ${graph && view.rate ? `<strong>${view.rate} <b>${last.info[2]}</b></strong>` : ''}</div>`;
  return `<div class="stg-combat${graph ? '' : ' single'}">
    ${graph ? `<section class="stg-history">
      <header><h3>${view.title}</h3>${key}</header>
      ${sessionBars(view,series,chartScale(max))}
      <button class="stg-probe" type="button" data-action="_statsOpenSessionSummary" data-scope="${_esc(last.row.key)}">
        <span>${_esc([last.row.dateLabel,last.row.missionLabel,last.row.groupLabel].filter(Boolean).join(' · '))}</span>
        <strong>Ouvrir la séance →</strong>
      </button>
    </section>` : key}
    ${profile}
  </div>`;
}

// Un point indique une compétence non enregistrée chez le personnage, sans
// préjuger de ses capacités ni de sa présence lors des séances.
export function skillMatrix(rows, skills) {
  const columns = rows.filter(row => row.families.skills.rolls > 0)
    .sort((a,b) => b.families.skills.rolls - a.families.skills.rolls || a.name.localeCompare(b.name,'fr'));
  const maps = columns.map(row => new Map(row.skillAverages.perSkill.map(item => [item.sk,item.rolls])));
  const lines = skills.map(item => ({
    name:item.sk, total:item.rolls, cells:maps.map(map => map.get(item.sk) ?? null),
  }));
  const max = lines.reduce((largest,line) => Math.max(largest,...line.cells), 0);
  return { columns, lines, max };
}

export function printMatrix(rows, aggregate, avatar) {
  const { columns,lines,max } = skillMatrix(rows,aggregate.skills.perSkill);
  if (!lines.length || columns.length < 2) return '';
  const player = col => `<th scope="col"><button type="button" title="${_esc(col.name)}" aria-label="Jets de ${_esc(col.name)}"
      data-action="_statsInspectRolls" data-tab="dice" data-id="${_esc(col.id)}">${avatar(col.id,col.name,28)}<b>${_esc(col.name)}</b></button></th>`;
  const line = ({name,total,cells}) => `<tr><th scope="row">${_esc(name)}</th><td>${fmt(total)}</td>
    ${cells.map((amount,i) => amount == null ? '<td class="stg-missing" aria-label="Aucun jet enregistré">·</td>' :
      `<td style="--level:${10 + pct(amount,max)*.41}%" title="${_esc(columns[i].name)} · ${_esc(name)} : ${plural(amount,'jet')}">${fmt(amount)}</td>`).join('')}</tr>`;
  return `<section class="stg-map">
    <header><h3>Utilisation des compétences</h3><span>Nombre de jets · jusqu’à <b>${fmt(max)}</b> par case</span></header>
    <div tabindex="0" role="region" aria-label="Jets par compétence et par personnage">
      <table style="--players:${columns.length}"><thead><tr><th scope="col">Compétence</th><th scope="col">Total</th>
        ${columns.map(player).join('')}</tr></thead><tbody>${lines.map(line).join('')}</tbody></table>
    </div>
    <p>Un point indique qu’aucun jet n’est enregistré. Sélectionne un portrait pour consulter ses jets.</p>
  </section>`;
}

export function rollTimeline(sessions, key) {
  if (sessions.length < 2) return '';
  const global = key === 'all';
  const view = global
    ? { labels:families.map(f => rollLabels[f]), colors:families.map(f => colors[f]), stacked:true }
    : { labels:['d20 connus','d20 non suivis'], colors:[colors[key],'faint'], stacked:true };
  const series = sessions.map(row => {
    const values = global
      ? families.map(f => row.rows.reduce((sum,r) => sum + r.families[f].rolls,0))
      : [0,1].map(i => row.rows.reduce((sum,r) => {
        const sample = r.families[key];
        return sum + (i ? sample.rolls - sample.trackedRolls : sample.trackedRolls);
      },0));
    return { row, values, info:values.map(fmt), total:values.reduce((sum,x) => sum+x,0) };
  });
  const max = Math.max(...series.map(s => s.total));
  if (!max) return '';
  const last = series.at(-1);
  return `<section class="stg-roll-history stg-history">
    <div class="stg-key">${view.labels.map((label,i) =>
      `<span style="--series:${palette[view.colors[i]]}">${label} <b>${last.info[i]}</b></span>`).join('')}</div>
    ${sessionBars(view,series,chartScale(max))}
    <button class="stg-probe" type="button" data-action="_statsOpenSessionSummary" data-scope="${_esc(last.row.key)}">
      <span>${_esc([last.row.dateLabel,last.row.missionLabel,last.row.groupLabel].filter(Boolean).join(' · '))}</span>
      <strong>Ouvrir la séance →</strong>
    </button>
  </section>`;
}

const month = new Intl.DateTimeFormat('fr-FR',{month:'long',year:'numeric'});
const monthLabel = key => {
  if (key === 'unknown') return 'Sans date';
  const date = new Date(`${key}-01T12:00:00`);
  return Number.isNaN(date.getTime()) ? 'Sans date' : month.format(date);
};

export function journalMonths(keys) {
  const values = new Map();
  keys.forEach(key => values.set(key,(values.get(key) || 0) + 1));
  if (values.size < 2) return '';
  const max = Math.max(...values.values());
  const item = (key,n) => `<button type="button" data-action="_statsJournalPeriod" data-period="${_esc(key)}" aria-pressed="${!key}">
    <span>${key ? monthLabel(key) : 'Tous les mois'}</span><b>${fmt(n)}</b>
    ${key ? `<i style="--volume:${pct(n,max)}%"></i>` : ''}</button>`;
  return `<nav class="stg-months" aria-label="Séances par mois">
    <h3>Séances par mois</h3>
    <div>${item('',keys.length)}${[...values].map(([key,n]) => item(key,n)).join('')}</div>
  </nav>`;
}

export function updateJournalMonths(panel, counts, period) {
  const buttons = panel.querySelectorAll('.stg-months [data-period]');
  const total = [...counts.values()].reduce((sum,n) => sum + n,0);
  const max = Math.max(0,...counts.values());
  for (const button of buttons) {
    const key = button.dataset.period;
    const count = key ? counts.get(key) || 0 : total;
    button.setAttribute('aria-pressed',String(key === period));
    button.disabled = !!key && key !== period && !count;
    button.querySelector('b').textContent = fmt(count);
    button.querySelector('i')?.style.setProperty('--volume', `${pct(count,max)}%`);
  }
}
