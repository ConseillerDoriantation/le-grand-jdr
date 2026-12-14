// Présentation et agrégations locales du carnet. Aucune lecture au changement de vue.
import { _esc, plural } from '../shared/html.js';
import { sumRollSamples } from '../shared/stats-analysis.js';

const integer = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const fmt = value => value == null || !Number.isFinite(value) ? '—' : decimal.format(value);
const n = value => integer.format(value || 0);
const ratio = (value, total) => total > 0 ? `${fmt(100 * value / total)} %` : '—';
const pct = (value, max) => max ? Math.min(100, Math.max(0, 100 * value / max)) : 0;
const icon = name => `<svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-${name}"/></svg>`;
const figure = (label, value, note = '') => `<div class="stx-figure"><dt>${label}</dt><dd>${value}</dd>${note ? `<dd>${note}</dd>` : ''}</div>`;

export const rollLabels = {
  all: 'Tous les jets', attacks: 'Attaques', spells: 'Autres sorts',
  skills: 'Compétences', saves: 'Sauvegardes',
};
const rollHelp = {
  all: 'Un d20 retenu par test. Les dés de dégâts, les jets libres et les simulations ne comptent pas.',
  attacks: 'Armes et sorts offensifs avec jet de touche. Une zone compte une fois, même si plusieurs cibles sont touchées.',
  spells: 'Soins, déplacements et sorts de soutien résolus au d20. Un sort offensif avec jet de touche figure dans Attaques.',
  skills: 'Tests de compétence ou de caractéristique, artisanat et forge. Un échec ordinaire ne peut pas être déduit sans difficulté.',
  saves: 'Jets de résistance et de concentration du personnage testé. Seuls les jets suivis depuis la mise à jour sont comptés.',
};

function rollGuide() {
  return `<details class="stx-guide">
    <summary>${icon('book')} Quels jets comptent ?</summary>
    <div><dl>
      ${Object.keys(rollHelp).slice(1).map(key => `<div><dt>${rollLabels[key]}</dt><dd>${rollHelp[key]}</dd></div>`).join('')}
      <div><dt>Dé naturel</dt><dd>Le d20 conservé après avantage, désavantage ou relance. La moyenne théorique de 10,5 ne vaut que pour un d20 simple.</dd></div>
      <div><dt>Résultat final</dt><dd>Dé et modificateurs, avant les dégâts ou le soin. Les moyennes portent uniquement sur les valeurs connues.</dd></div>
      <div><dt>Critiques</dt><dd>Le jeu applique les seuils du personnage et du sort : un 19 peut être critique. Une sauvegarde est réussie ou ratée et ne compte pas dans les taux critiques.</dd></div>
      <div><dt>Hors décompte</dt><dd>Jets libres, jets privés du MJ, simulations, actions exclues ou annulées et touches automatiques. Une invocation est attribuée à son propriétaire. Les anciennes séances ne permettent pas toujours ce détail.</dd></div>
    </dl></div>
  </details>`;
}

function categoryRolls(rows, key) {
  return sumRollSamples(rows.map(row => key === 'all' ? row.actionAverages : row.families[key]));
}

export function faceDistribution(sample, { compact = false } = {}) {
  const count = sample.hist.reduce((a, b) => a + b, 0);
  if (!count) return `<div class="stx-no-faces"><strong>Faces non conservées</strong>
    <span>${sample.trackedRolls ? 'La somme des dés permet de calculer la moyenne, pas de reconstituer chaque face.' : 'Les anciens compteurs ne détaillent pas toujours les dés.'}</span></div>`;
  const max = Math.max(...sample.hist);
  const bars = sample.hist.map((amount, index) => {
    const face = index + 1;
    const desc = `Face ${face} : ${plural(amount, 'jet')} · ${ratio(amount, count)}`;
    return `<div class="stx-face" ${compact ? '' : 'tabindex="0"'} role="img" aria-label="${_esc(desc)}"
      style="--v:${pct(amount, max)}%" data-face="${face}"><i></i><b>${face}</b>
      <span aria-hidden="true">${n(amount)} · ${ratio(amount, count)}</span></div>`;
  }).join('');
  return `<figure class="stx-faces${compact ? ' is-compact' : ''}">
    <figcaption><strong>Faces obtenues</strong><span>${n(count)} sur ${plural(sample.rolls, 'jet')}</span></figcaption>
    <div class="stx-bars">${bars}</div>
    <footer><span>1 naturel <b>${n(sample.hist[0])}</b></span><span>20 naturel <b>${n(sample.hist[19])}</b></span></footer>
  </figure>`;
}

const sortValue = {
  name: item => item.name, count: item => item.rolls, natural: item => item.naturalAvg,
  result: item => item.resultAvg, crits: item => item.crits, fumbles: item => item.fumbles,
  passed: item => item.passed, failed: item => item.rolls - item.passed,
};
function rollTable(title, entries, table, { sort, avatar, saving = false }) {
  if (!entries.length) return '';
  const key = sort.table === table && Object.hasOwn(sortValue, sort.key)
    && (saving ? !['crits', 'fumbles'].includes(sort.key) : !['passed', 'failed'].includes(sort.key)) ? sort.key : 'count';
  const dir = sort.table === table && sort.key === key ? sort.dir : -1;
  const columns = [['name', table === 'skills' ? 'Compétence' : 'Personnage'], ['count', 'Jets'], ['natural', 'd20 moy.'], ['result', 'Final moy.'],
    ...(saving ? [['passed', 'Réussis'], ['failed', 'Ratés']] : [['crits', 'Critiques'], ['fumbles', 'Échecs crit.']])];
  const sorted = entries.slice().sort((a, b) => {
    const av = sortValue[key](a), bv = sortValue[key](b);
    if (av == null || bv == null) return (av == null) - (bv == null);
    return (typeof av === 'string' ? av.localeCompare(bv, 'fr') : av - bv) * dir || a.name.localeCompare(b.name, 'fr');
  });
  const heads = columns.map(([id, label]) => `<th scope="col"${key === id ? ` aria-sort="${dir > 0 ? 'ascending' : 'descending'}"` : ''}>
    <button type="button" data-action="_statsSortRolls" data-table="${table}" data-key="${id}">${label}${id === key ? (dir > 0 ? ' ↑' : ' ↓') : ''}</button></th>`).join('');
  const max = Math.max(...entries.map(item => item.rolls));
  const body = sorted.map(row => {
    const name = _esc(row.name);
    const first = row.id ? `<button type="button" data-action="_statsInspectRolls" data-id="${_esc(row.id)}">${avatar(row.id, row.name, 32)}<b>${name}</b></button>` : `<b>${name}</b>`;
    const valid = row.trackedRolls;
    return `<tr><th scope="row">${first}</th>
      <td data-label="Jets"><span class="stx-volume"><i style="--v:${pct(row.rolls, max)}%"></i>${n(row.rolls)}</span></td>
      <td data-label="d20 moyen" title="${plural(valid, 'dé')} sur ${n(row.rolls)}">${fmt(row.naturalAvg)}</td>
      <td data-label="Résultat">${fmt(row.resultAvg)}</td>
      <td data-label="${columns[4][1]}">${n(saving ? row.passed : row.crits)}</td>
      <td data-label="${columns[5][1]}">${n(saving ? row.rolls - row.passed : row.fumbles)}</td></tr>`;
  }).join('');
  return `<section class="stx-samples"><header><h3>${title}</h3>
    <label class="stx-roll-sort">Trier par <select data-change="_statsSortRolls" data-table="${table}">${columns.map(([id, label]) =>
      `<option value="${id}" ${id === key ? 'selected' : ''}>${label}</option>`).join('')}</select>
      <button type="button" aria-label="Inverser le tri" data-action="_statsSortRolls" data-table="${table}" data-key="${key}">${dir > 0 ? '↑' : '↓'}</button>
    </label></header>
    <table aria-label="${title}"><thead><tr>${heads}</tr></thead><tbody>${body}</tbody></table>
  </section>`;
}

export function rollView({ rows, aggregate, kind, sort, avatar, matrix = '', timeline = '', chart = '' }) {
  const tabs = Object.entries(rollLabels).map(([key, label]) => {
    const { rolls } = categoryRolls(rows, key);
    return `<button type="button" data-action="_statsDiceKind" data-kind="${key}" aria-pressed="${key === kind}">
      <span>${label}</span><b>${n(rolls)}</b></button>`;
  }).join('');
  const sample = categoryRolls(rows, kind);
  const saving = kind === 'saves';
  const attack = kind === 'attacks';
  const people = rows.map(row => ({ id: row.id, name: row.name, ...categoryRolls([row], kind) })).filter(row => row.rolls > 0);
  const hasFaces = sample.hist.some(value => value > 0);
  const showTimeline = timeline && (chart === 'timeline' || !hasFaces);
  const history = timeline ? `<div class="stg-roll-explorer">
    <div class="stx-segments" aria-label="Graphique des jets">
      <button type="button" aria-pressed="${!!showTimeline}" data-action="_statsRollChart" data-chart="timeline">Par séance</button>
      ${hasFaces ? `<button type="button" aria-pressed="${!showTimeline}" data-action="_statsRollChart" data-chart="faces">Faces du d20</button>` : ''}
    </div>
    ${showTimeline ? timeline : faceDistribution(sample)}
    ${!hasFaces ? '<p class="stx-definition">Le détail des faces n’a pas été conservé pour cette sélection.</p>' : ''}
  </div>` : faceDistribution(sample);
  const skills = aggregate.skills.perSkill.map(skill => ({ ...skill, name: skill.sk }));
  const detail = saving
    ? figure('Sauvegardes réussies', ratio(sample.passed, sample.rolls), `${n(sample.passed)} sur ${n(sample.rolls)}`)
      + figure('Sauvegardes ratées', n(sample.rolls - sample.passed), `Sur ${n(sample.rolls)} jets`)
    : figure('Réussites critiques', n(sample.crits), sample.critRate == null ? '—' : `${sample.critRate} % des tests`)
      + figure('Échecs critiques', n(sample.fumbles), sample.fumbleRate == null ? '—' : `${sample.fumbleRate} % des tests`);
  return `<div class="stx-rolls">
    <header class="stx-heading"><h2>Jets de dés</h2>${rollGuide()}</header>
    <div class="stx-families" role="group" aria-label="Famille de jets">${tabs}</div>
    <p class="stx-definition">${rollHelp[kind]}${!saving && sample.saveRolls ? ' Les taux critiques excluent les sauvegardes.' : ''}</p>
    ${sample.rolls ? `<section class="stx-analysis" aria-label="${rollLabels[kind]}">
      <dl class="stx-means">
        ${figure('d20 naturel moyen', fmt(sample.naturalAvg), `${n(sample.trackedRolls)} dés connus sur ${n(sample.rolls)}`)}
        ${figure('Résultat moyen', fmt(sample.resultAvg), `${n(sample.resultTrackedRolls)} résultats avec bonus`)}
        ${detail}
        ${attack ? figure('Attaques réussies', ratio(aggregate.combat.hits, aggregate.combat.attacks), `${n(aggregate.combat.hits)} attaques avec au moins une touche`) : ''}
      </dl>
      ${history}
    </section>
    ${rollTable('Par personnage', people, 'people', { sort, avatar, saving })}
    ${matrix}
    ${kind === 'all' || kind === 'skills' ? rollTable('Par compétence', skills, 'skills', { sort, avatar }) : ''}`
    : `<div class="stx-no-faces"><strong>Aucun jet de cette famille</strong><span>Choisis un autre type de jet ou élargis la sélection.</span></div>`}
  </div>`;
}


// L'indicateur choisi pilote le graphique ET la liste des contributeurs.
export function metricValue(row, key) {
  return key === 'rolls' ? row.actionAverages.rolls : row.combat[key] || 0;
}

export function metricStrip({ aggregate, sessions, key, labels }) {
  const keys = ['dmgDealt', 'kosDealt', 'heal', 'dmgTaken', 'kosTaken', 'rolls'];
  return `<nav class="stx-strip" aria-label="Indicateur à explorer">${keys.map(id => {
    const total = metricValue(aggregate, id);
    const sum = sessions.reduce((value, s) => value + metricValue(s.agg, id), 0);
    const average = sessions.length > 1 ? `<small>${fmt(sum / sessions.length)} / séance</small>` : '';
    return `<button type="button" aria-pressed="${key === id}" data-action="_statsSelectMetric" data-key="${id}">
      <span>${labels[id].lbl}</span><b>${n(total)}</b>${average}</button>`;
  }).join('')}</nav>`;
}

export function topContributors({ rows, key, label, avatar, max = 5 }) {
  const ranked = rows.map(row => ({ row, value: metricValue(row, key) })).filter(item => item.value > 0)
    .sort((a,b) => b.value - a.value || a.row.name.localeCompare(b.row.name, 'fr'));
  const all = ranked.reduce((total, item) => total + item.value, 0);
  const items = ranked.slice(0, max).map(({ row, value }) =>
    `<button type="button" data-action="_statsInspectRolls" data-tab="profile" data-id="${_esc(row.id)}">
      ${avatar(row.id, row.name, 32)}
      <span><strong>${_esc(row.name)}</strong><i style="--v:${pct(value, ranked[0].value)}%"></i></span>
      <b>${n(value)}</b><small>${ratio(value, all)}</small></button>`).join('');
  return `<section class="stx-leaders"><header><h3>${_esc(label)}</h3>
    <button type="button" data-action="_statsKpiDrill" data-key="${key}" title="Voir le classement complet">Classement →</button></header>
    ${items || '<p>Aucune contribution enregistrée.</p>'}
  </section>`;
}

export function campaignHeading({ title, overline, sessions, characters, period, selection, last, art, actions = '' }) {
  const sub = [period, sessions ? plural(sessions, 'séance') : '', plural(characters, 'personnage'), selection].filter(Boolean).map(_esc);
  return `<header class="stx-cover"><div class="stx-heading-text">
      ${overline ? `<span>${_esc(overline)}</span>` : ''}<h2>${_esc(title)}</h2>
      <p>${sub.join('<i></i>')}</p></div>
    ${actions || (last ? `<button type="button" class="stx-latest" data-action="_statsOpenSessionSummary" data-scope="${_esc(last.key)}">
      ${art}<span><small>Dernière séance · ${_esc(last.dateLabel)}</small>
        <strong>${_esc(last.missionLabel)}${last.groupLabel ? ` · ${_esc(last.groupLabel)}` : ''}</strong></span>
      <span aria-hidden="true">→</span></button>` : '')}
  </header>`;
}

export function sessionSheet({ rows, aggregate, avatar, actionButtons = '' }) {
  return `<section class="stx-session-sheet"><header><h3>Autour de la table</h3>${actionButtons}</header>
    <div>${rows.map(row => {
      const c = row.combat;
      return `<button type="button" data-action="_statsInspectRolls" data-tab="profile" data-id="${_esc(row.id)}">
        ${avatar(row.id, row.name, 40)}
        <strong>${_esc(row.name)}</strong>
        <span><b>${n(row.actionAverages.rolls)}</b> jets</span>
        <span><b>${n(c.dmgDealt)}</b> dégâts</span>
        <span><b>${n(c.heal)}</b> soins</span>
        <span><b>${n(c.kosDealt)}</b> K.O.</span></button>`;
    }).join('')}</div>
    ${aggregate.actionAverages.rolls ? `<footer>${n(aggregate.actionAverages.crits)} réussites critiques · ${n(aggregate.actionAverages.fumbles)} échecs critiques</footer>` : ''}
  </section>`;
}

// Chaque perspective garde ses propres unités. Les impacts sont des cibles,
// les touches des actions et les soins ne sont pas un taux de réussite.
export const combatViews = {
  attack: {
    label:'Attaques',
    intro:'Une attaque réussit dès qu’elle touche au moins une cible. Les dégâts comptent les PV effectivement retirés, y compris les demi-dégâts.',
    columns:[
      ['Dégâts', c => c.dmgDealt], ['K.O.', c => c.kosDealt], ['Attaques', c => c.attacks],
      ['Touches', c => c.hits], ['Taux', c => c.attacks ? 100 * c.hits / c.attacks : null, '%'],
      ['Critiques', c => c.crits], ['Record', c => c.biggestHit || null],
    ],
  },
  defense: {
    label:'Défense',
    intro:'Un ciblage est une attaque dirigée contre le personnage. Une attaque évitée peut tout de même infliger des demi-dégâts. Une chute est un passage de PV positifs à zéro.',
    columns:[
      ['Dégâts subis', c => c.dmgTaken], ['Ciblages', c => c.attacksTaken], ['Évités', c => c.attacksAvoided],
      ['Évitement', c => c.attacksTaken ? 100 * c.attacksAvoided / c.attacksTaken : null, '%'],
      ['Chutes', c => c.kosTaken], ['JS réussis', (_, row) => row.actionAverages.passed ?? null],
    ],
  },
  magic: {
    label:'Sorts et soins',
    intro:'Un sort compte une fois, même sur plusieurs cibles. Les soins indiquent les PV rendus, sans le surplus. Soutien et contrôle peuvent concerner le même sort.',
    columns:[
      ['Soins', c => c.heal], ['Sorts lancés', c => c.spellsCast], ['PM dépensés', c => c.pmSpent],
      ['PM rendus', c => c.manaHealed], ['Soutien', c => c.supportSpells],
      ['Contrôle', c => c.controlSpells], ['Afflictions', c => c.afflictionSpells],
    ],
  },
};

function combatFacts(kind, { combat:c, actionAverages:rolls }) {
  if (kind === 'magic') return [
    ['Sorts lancés', n(c.spellsCast), `${n(c.pmSpent)} PM dépensés`],
    ['PV rendus', n(c.heal), 'Soins effectifs'],
    ['PM rendus', n(c.manaHealed), 'Restauration de mana'],
    ['Sorts tactiques', n(c.tacticalSpells), 'Hors attaques et soins'],
  ];
  if (kind === 'defense') return [
    ['Dégâts subis', n(c.dmgTaken), `${n(c.kosTaken)} passages à 0 PV`],
    ['Attaques évitées', ratio(c.attacksAvoided, c.attacksTaken), `${n(c.attacksAvoided)} sur ${n(c.attacksTaken)} ciblages`],
    ['Sauvegardes réussies', ratio(rolls.passed, rolls.saveRolls), rolls.saveRolls ? `${n(rolls.passed)} sur ${n(rolls.saveRolls)} tentatives` : 'Aucun jet suivi'],
    ['Coup le plus lourd', fmt(c.biggestTaken || null), 'PV perdus en une fois'],
  ];
  return [
    ['Taux de touche', ratio(c.hits, c.attacks), `${n(c.hits)} touches sur ${n(c.attacks)} attaques`],
    ['Dégâts infligés', n(c.dmgDealt), `${n(c.kosDealt)} K.O. infligés`],
    ['Dégâts par impact', c.damageEvents ? fmt(c.damageTotal / c.damageEvents) : '—', `${n(c.damageEvents)} impacts détaillés`],
    ['Meilleur coup', fmt(c.biggestHit || null), 'Sur une seule cible'],
  ];
}

export function combatView({ rows, aggregate, kind, sort, avatar, spells, chart = '' }) {
  const view = combatViews[kind];
  const order = sort.index < view.columns.length ? sort.index : 0;
  const items = rows.map(row => ({ row, values:view.columns.map(([, pick]) => pick(row.combat, row)) }))
    .filter(({ row }) => row.combat.dmgTaken || row.combat.dmgDealt || row.combat.attacks || row.combat.attacksTaken ||
      row.combat.pmSpent || row.combat.manaHealed || row.combat.spellsCast || row.combat.heal || row.actionAverages.saveRolls || row.combat.kosTaken)
    .sort((a,b) => {
      const left = a.values[order], right = b.values[order];
      if (left == null || right == null) return (left == null) - (right == null);
      return (left - right) * sort.dir || a.row.name.localeCompare(b.row.name, 'fr');
    });
  const max = Math.max(0, ...items.map(item => item.values[order] ?? 0));
  const controls = Object.entries(combatViews).map(([id, mode]) =>
    `<button type="button" aria-pressed="${kind === id}" data-action="_statsCombatView" data-kind="${id}">${mode.label}</button>`).join('');
  const headers = view.columns.map(([label], i) =>
    `<th scope="col"${order === i ? ` aria-sort="${sort.dir === 1 ? 'ascending' : 'descending'}"` : ''}><button type="button" data-action="_statsCombatSort" data-index="${i}">${label}${order === i ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}</button></th>`).join('');
  const body = items.map(({ row, values }) => `<tr>
    <th scope="row"><button type="button" data-action="_statsInspectRolls" data-tab="profile" data-id="${_esc(row.id)}">${avatar(row.id, row.name, 34)}<b>${_esc(row.name)}</b></button></th>
    ${values.map((value, i) => `<td class="${i === order ? 'is-selected' : ''}" data-label="${view.columns[i][0]}">
      <b>${fmt(value)}${value != null && view.columns[i][2] ? ' %' : ''}</b>${i === order ? `<i style="--v:${pct(value, max)}%"></i>` : ''}</td>`).join('')}</tr>`).join('');
  const spellList = kind === 'magic' && spells.length ? `<section class="stx-spellbook"><h3>Sorts lancés</h3>
    <div>${spells.map(spell => `<details>
      <summary><span>${_esc(spell.n)}</span><b>${n(spell.c)}</b></summary>
      ${spell.contributors.map(author => `<button type="button" data-action="_statsInspectRolls" data-tab="profile" data-id="${_esc(author.id)}">
        ${avatar(author.id, author.name, 24)}<span>${_esc(author.name)}</span><b>${n(author.count)}</b></button>`).join('')}
    </details>`).join('')}</div>
  </section>` : '';
  return `<section class="stx-combat">
    <header class="stx-heading"><h2>Combat</h2><nav class="stx-segments" aria-label="Lecture du combat">${controls}</nav></header>
    <p class="stx-definition">${view.intro}</p>
    ${items.length ? `<dl class="stx-facts">${combatFacts(kind, aggregate).map(data => figure(...data)).join('')}</dl>
    ${chart}
    <div class="stx-samples stx-combat-table">
      <header><h3>Par personnage</h3><label class="stx-roll-sort">Trier par
        <select data-change="_statsCombatSort">${view.columns.map(([label], i) => `<option value="${i}"${i === order ? ' selected' : ''}>${label}</option>`).join('')}</select>
        <button type="button" data-action="_statsCombatSort" data-index="${order}" aria-label="Inverser le tri">${sort.dir === 1 ? '↑' : '↓'}</button>
      </label></header>
      <table aria-label="${view.label}"><thead><tr><th scope="col">Personnage</th>${headers}</tr></thead><tbody>${body}</tbody></table>
    </div>${spellList}` : '<div class="stx-no-faces"><strong>Pas de combat enregistré</strong><span>Les tests de compétence restent consultables dans Jets.</span></div>'}
    <footer><button type="button" data-action="_statsSetTab" data-tab="dice" data-kind="${!items.length ? 'skills' : kind === 'defense' ? 'saves' : kind === 'attack' ? 'attacks' : 'spells'}">
      ${icon('dice')} ${!items.length ? 'Voir les jets de compétence' : kind === 'defense' ? 'Voir les sauvegardes' : kind === 'attack' ? 'Voir les jets de touche' : 'Voir les jets des sorts sans attaque'} →</button></footer>
  </section>`;
}

// Une moyenne par séance n'a de sens que pour un compteur cumulable. Les
// taux restent pondérés par les jets ; on ne divise jamais le score d'impact.
export function statsRanking({ rows, sessions, labels, sort, perSession }) {
  const attendance = new Map(rows.map(row => [row.id, []]));
  for (const { key, rows:players } of sessions) {
    for (const player of players) attendance.get(player.id)?.push({ key, row:player });
  }
  const metrics = [
    ['sessions', 'Séances', row => attendance.get(row.id).length],
    ['impact', 'Impact', row => row.impact],
    ['dmg', 'Dégâts', row => row.combat.dmgDealt, true],
    ['ko', 'K.O.', row => row.combat.kosDealt, true],
    ['heal', 'Soins', row => row.combat.heal, true],
    ['taken', 'Subis', row => row.combat.dmgTaken, true],
    ['avoided', 'Évitées', row => row.combat.attacksAvoided, true],
    ['hitRate', 'Touche', row => row.combat.attacks ? 100 * row.combat.hits / row.combat.attacks : null],
    ['rolls', 'Jets', row => row.actionAverages.rolls, true],
    ['d20', 'd20 moy.', row => row.actionAverages.naturalAvg],
    ['skills', 'Compétences', row => row.families.skills.rolls, true],
    ['saves', 'Sauvegardes', row => row.families.saves.rolls, true],
    ...Object.entries(labels)
      .filter(([key]) => !['dmgDealt', 'kosDealt', 'heal', 'dmgTaken', 'attacksAvoided', 'rolls'].includes(key))
      .map(([key, { lbl }]) => [key, lbl, row => metricValue(row, key), true]),
  ];
  const selected = metrics.find(([key]) => key === sort.key) || metrics[2];
  const cols = metrics.slice(0, 10);
  if (!cols.includes(selected)) cols.splice(2, 0, selected);
  const items = rows.map(row => {
    const played = attendance.get(row.id);
    const values = {};
    for (const [key, , get, divisible] of cols) {
      const total = get(row);
      const value = perSession && divisible
        ? (played.length ? played.reduce((sum, item) => sum + (get(item.row) || 0), 0) / played.length : null)
        : total;
      values[key] = value == null || !Number.isFinite(value) ? null : Math.round(value * 10) / 10;
    }
    return { ...row, played:played.map(s => s.key), values, value:values[selected[0]] };
  }).sort((a, b) => {
    if ((a.value == null) !== (b.value == null)) return a.value == null ? 1 : -1;
    if (selected[0] === 'impact' && (a.impactEligible === false) !== (b.impactEligible === false)) {
      return a.impactEligible === false ? 1 : -1;
    }
    return (a.value - b.value) * (sort.dir === 1 ? 1 : -1) || a.name.localeCompare(b.name, 'fr');
  });
  items.forEach((item, index) => {
    const provisional = selected[0] === 'impact' && item.impactEligible === false;
    item.rank = item.value == null || provisional ? null
      : index && item.value === items[index - 1].value ? items[index - 1].rank : index + 1;
  });
  return { metrics, cols, key:selected[0], items, max:Math.max(...items.map(r => r.value || 0), 1) };
}

const comparisonMetrics = [
  ['Séances jouées', r => r.played.length],
  ['Impact', r => r.impact],
  ['Jets de dés', r => r.actionAverages.rolls],
  ['Moyenne du d20', r => r.actionAverages.naturalAvg],
  ['Attaques', r => r.combat.attacks],
  ['Taux de touche', r => r.combat.attacks ? 100 * r.combat.hits / r.combat.attacks : null, ' %'],
  ['Dégâts infligés', r => r.combat.dmgDealt],
  ['K.O. infligés', r => r.combat.kosDealt],
  ['Dégâts subis', r => r.combat.dmgTaken],
  ['Chutes à 0 PV', r => r.combat.kosTaken],
  ['Attaques évitées', r => r.combat.attacksAvoided],
  ['Soins effectifs', r => r.combat.heal],
  ['Sorts lancés', r => r.combat.spellsCast],
  ['Compétences', r => r.families.skills.rolls],
  ['Sauvegardes', r => r.families.saves.rolls],
];

function playerComparison(row, rows, compareId, avatar) {
  const others = rows.filter(r => r.id !== row.id).sort((a,b) => a.name.localeCompare(b.name, 'fr'));
  if (!others.length) return '<p class="stx-definition">Sélectionne plusieurs personnages dans le bandeau pour les comparer.</p>';
  const other = others.find(r => r.id === compareId) || others[0];
  const common = row.played.filter(key => other.played.includes(key));
  const person = r => `<div>${avatar(r.id,r.name,36)}<b>${_esc(r.name)}</b></div>`;
  return `<label class="stx-opponent">Comparer avec<select data-change="_statsDrawerCompare">
    ${others.map(r => `<option value="${_esc(r.id)}"${r === other ? ' selected' : ''}>${_esc(r.name)}</option>`).join('')}
  </select></label>
  <div class="stx-opponents">${person(row)}${person(other)}</div>
  <p class="stx-definition">Totaux de la sélection · ${plural(common.length, 'séance')} en commun</p>
  <dl class="stx-compare">${comparisonMetrics.map(([label, get, unit]) => {
    const cell = item => {
      const v = get(item);
      return `<dd>${fmt(v)}${v != null && unit ? unit : ''}</dd>`;
    };
    return `<div><dt>${label}</dt>${cell(row)}${cell(other)}</div>`;
  }).join('')}</dl>`;
}

function playerDice(row) {
  const sample = row.actionAverages;
  if (!sample.rolls) return '<p class="stx-definition">Aucun d20 enregistré pour ce personnage sur la sélection.</p>';
  const breakdown = (label, s) => `<tr><th scope="row">${_esc(label)}</th><td>${n(s.rolls)}</td>
    <td>${fmt(s.naturalAvg)}</td><td>${fmt(s.resultAvg)}</td></tr>`;
  const families = Object.entries(row.families).map(([key, data]) =>
    breakdown(rollLabels[key], sumRollSamples([data]))).join('');
  const head = label => `<thead><tr><th>${label}</th><th>Jets</th><th>d20</th><th>Final</th></tr></thead>`;
  return `<dl class="stx-mini-kpis">
    ${figure('d20 moyen', fmt(sample.naturalAvg), `${n(sample.trackedRolls)} dés connus`)}
    ${figure('Après bonus', fmt(sample.resultAvg), `${n(sample.resultTrackedRolls)} résultats`)}
  </dl>
  <table class="stx-mini-table">${head('Type de jet')}<tbody>${families}</tbody></table>
  <p class="stx-definition">${n(sample.crits)} réussites critiques · ${n(sample.fumbles)} échecs critiques, hors sauvegardes.</p>
  ${sample.saveRolls ? `<p class="stx-definition">Sauvegardes réussies : ${n(sample.passed)} sur ${n(sample.saveRolls)}.</p>` : ''}
  ${faceDistribution(sample, { compact:true })}
  ${row.perSkill.length ? `<table class="stx-mini-table">${head('Compétence')}<tbody>
    ${row.perSkill.map(sk => breakdown(sk.sk, sk)).join('')}</tbody></table>` : ''}`;
}

function playerTotals(row) {
  const c = row.combat;
  const section = (title, items) => `<section><h3>${title}</h3>
    <dl class="stx-kv">${items.map(([label, amount]) => `<div><dt>${_esc(label)}</dt><dd>${amount}</dd></div>`).join('')}</dl></section>`;
  return `<dl class="stx-mini-kpis">
    ${figure(row.impact && row.impactEligible === false ? 'Impact provisoire' : 'Impact', fmt(row.impact))}${figure('Jets', n(row.actionAverages.rolls))}
  </dl>
  ${section('Offensive', [
    ['Dégâts infligés', n(c.dmgDealt)], ['K.O. infligés', n(c.kosDealt)],
    ['Plus gros coup', fmt(c.biggestHit || null)],
    ['Attaques réussies', c.attacks ? `${n(c.hits)} / ${n(c.attacks)} · ${ratio(c.hits,c.attacks)}` : '—'],
  ])}
  ${section('Défense', [
    ['Dégâts subis', n(c.dmgTaken)], ['Chutes à 0 PV', n(c.kosTaken)],
    ['Attaques évitées', c.attacksTaken ? `${n(c.attacksAvoided)} / ${n(c.attacksTaken)}` : '—'],
  ])}
  ${section('Sorts et soins', [
    ['Soins effectifs', `${n(c.heal)} PV`], ['Sorts lancés', n(c.spellsCast)],
    ['PM dépensés', n(c.pmSpent)], ['PM rendus', n(c.manaHealed)],
  ])}
  ${row.spells.length ? section('Sorts les plus lancés', row.spells.slice(0,5).map(s => [s.n,n(s.c)])) : ''}`;
}

export function playerDossier({ row, rows, tab, compareId, session, avatar }) {
  const tabs = [['profile','Profil'],['sessions','Séances'],['dice','Jets'],['compare','Comparer']];
  const pane = tab === 'dice' ? playerDice(row)
    : tab === 'compare' ? playerComparison(row, rows, compareId, avatar)
    : tab === 'sessions' ? row.played.map(key => {
      const item = session(key);
      if (!item) return '';
      return `<button type="button" class="stx-play" data-action="_statsOpenSessionSummary" data-scope="${_esc(key)}">
        <time>${_esc(item.date)}</time><strong>${_esc(item.title)}</strong>
        <span>${plural(item.row.actionAverages.rolls, 'jet')} · ${n(item.row.combat.dmgDealt)} dégâts · ${n(item.row.combat.heal)} PV soignés</span>
      </button>`;
    }).join('') || '<p class="stx-definition">Aucune séance détaillée.</p>' : playerTotals(row);
  return `<aside class="stats-v2-drawer stx-dossier" role="dialog" aria-modal="true" aria-label="Fiche statistique de ${_esc(row.name)}">
    <header>${avatar(row.id, row.name, 52)}<span><h2>${_esc(row.name)}</h2><em>${plural(row.played.length, 'séance')} · ${plural(row.actionAverages.rolls, 'jet')}</em></span>
      <div class="stats-v2-drawer-nav">
        <button type="button" data-action="_statsDrawerStep" data-step="-1" aria-label="Personnage précédent">‹</button>
        <button type="button" data-action="_statsDrawerStep" data-step="1" aria-label="Personnage suivant">›</button>
        <button type="button" data-action="_statsDrawerClose" aria-label="Fermer">×</button>
      </div>
    </header>
    <nav aria-label="Fiche statistique">${tabs.map(([id,label]) => `<button type="button" class="${tab === id ? 'on' : ''}" aria-pressed="${tab === id}" data-action="_statsDrawerTab" data-tab="${id}">${label}</button>`).join('')}</nav>
    <div class="stats-v2-drawer-body">${pane}</div>
  </aside><button type="button" class="stats-v2-drawer-scrim" tabindex="-1" data-action="_statsDrawerClose" aria-label="Fermer la fiche"></button>`;
}

export function rollAudit(rows, sessions) {
  const tests = categoryRolls(rows, 'all');
  const dated = sessions.reduce((amount, s) => amount + s.total.rolls, 0);
  const familyRows = Object.entries(rollLabels).map(([key, label]) => {
    const sample = categoryRolls(rows, key);
    const faces = sample.hist.reduce((sum, value) => sum + value, 0);
    const cell = value => {
      if (!sample.rolls) return '<td>—</td>';
      const label = `${n(value)} sur ${n(sample.rolls)} (${ratio(value, sample.rolls)})`;
      return `<td aria-label="${label}" title="${label}">${n(value)}
        <span class="stx-coverage" aria-hidden="true"><i style="width:${pct(value, sample.rolls)}%"></i></span>
      </td>`;
    };
    return `<tr><th scope="row">${label}</th><td>${n(sample.rolls)}</td>${[sample.trackedRolls, sample.resultTrackedRolls, faces].map(cell).join('')}</tr>`;
  }).join('');
  return `<section class="stx-audit">
    <h3>Quels jets sont documentés ?</h3>
    <p>Les barres indiquent la part des jets renseignés sur chaque ligne. Un résultat final peut être connu sans le dé naturel. Seules les faces conservées alimentent l’histogramme.</p>
    <table><thead><tr><th scope="col">Type</th><th scope="col">Jets</th><th scope="col">d20</th><th scope="col">Final</th><th scope="col">Faces</th></tr></thead>
      <tbody>${familyRows}</tbody></table>
    ${tests.rolls !== dated ? `<p class="stx-discrepancy">${n(tests.rolls)} jets au compteur de campagne, ${n(dated)} dans les séances.
      L’écart de ${plural(Math.abs(tests.rolls - dated), 'jet')} n’est pas réparti artificiellement entre les séances.</p>` : ''}
    ${rollGuide()}
  </section>`;
}
