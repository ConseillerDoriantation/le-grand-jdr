// ══════════════════════════════════════════════════════════════════════════════
// STATS-ACTIVITY.JS — Onglet « Activité » des statistiques (MJ uniquement)
// Chargé à la demande par statistics.js à l'ouverture de l'onglet.
//
// Quota :
//   · Activité : 1 lecture par joueur (collection `activity`, 1 doc/joueur),
//     une fois par session puis uniquement sur « Actualiser ».
//   · Carnets du bestiaire : calculés seulement au clic (carnets + créatures).
//   · Journal des personnages : 0 lecture (personnages déjà en session-live).
// ══════════════════════════════════════════════════════════════════════════════
import { STATE } from '../core/state.js';
import { registerActions } from '../core/actions.js';
import { loadCollection, getDocData } from '../data/firestore.js';
import { _esc, loadingHtml, plural } from '../shared/html.js';
import { timeAgo } from '../shared/relative-time.js';
import { characterAvatarHtml } from '../shared/portraits.js';
import { ACTIVITY_COL, summarizeActivity } from '../shared/activity-log.js';
import { carnetSummary } from '../shared/bestiary-carnet.js';

const RANGES = [7, 30, 90];
let _range = 30;
let _host = null;
let _activity = { adv: '', docs: null, loadedAt: 0, loading: false };
let _carnets = { adv: '', rows: null, creatures: 0, reads: 0, loadedAt: 0, loading: false };

const _advId = () => STATE.adventure?.id || '';
const _admins = () => new Set(Array.isArray(STATE.adventure?.admins) ? STATE.adventure.admins : []);

function _fmtMinutes(min) {
  const m = Math.round(Number(min) || 0);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), rest = m % 60;
  return rest ? `${h} h ${String(rest).padStart(2, '0')}` : `${h} h`;
}

const _dayDate = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
const _dayLabel = (key, opts = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  _dayDate(key).toLocaleDateString('fr-FR', opts);

// Libellés de pages = ceux de la navigation réelle (source unique : le markup).
let _pageLabels = null;
function _pageLabel(page) {
  if (!_pageLabels) {
    _pageLabels = { dashboard: 'Accueil', vtt: 'Table virtuelle', autre: 'Autre' };
    document.querySelectorAll('#sidebar .nav-item[data-navigate]').forEach(item => {
      const label = item.querySelector('.nav-label')?.textContent.trim();
      if (label && !_pageLabels[item.dataset.navigate]) _pageLabels[item.dataset.navigate] = label;
    });
  }
  return _pageLabels[page] || page;
}

// Pseudo par uid : docs d'activité, puis propriétaires des personnages (0 lecture).
function _nameMap(docs = []) {
  const names = new Map();
  (docs || []).forEach(doc => { if (doc.pseudo) names.set(doc.uid || doc.id, doc.pseudo); });
  (STATE.characters || []).forEach(c => {
    if (c?.uid && !names.has(c.uid) && c.ownerPseudo) names.set(c.uid, c.ownerPseudo);
  });
  return names;
}

// ── Chargements ────────────────────────────────────────────────────────────────
async function _loadActivity({ force = false } = {}) {
  const adv = _advId();
  if (!adv || !STATE.isAdmin) return;
  if (_activity.adv === adv && (_activity.loading || (!force && _activity.docs))) return;
  const request = { adv, loading:true, docs:_activity.adv === adv ? _activity.docs : null, loadedAt:_activity.loadedAt };
  _activity = request;
  _render();
  try {
    request.docs = await loadCollection(ACTIVITY_COL, { silent:true, throwOnError:true });
    request.loadedAt = Date.now();
  } catch (error) {
    request.failed = true;
    console.warn('[stats] activité indisponible', error?.code || error);
  }
  request.loading = false;
  if (_advId() !== adv || _activity !== request) return;
  _render();
}

async function _loadCarnets() {
  const adv = _advId();
  if (!adv || !STATE.isAdmin || (_carnets.adv === adv && _carnets.loading)) return;
  const request = { adv, loading:true, rows:null };
  _carnets = request;
  _render();
  try {
    const meta = await getDocData('bestiary_meta', 'list');
    if (_advId() !== adv || _carnets !== request || !STATE.isAdmin) return;
    const ids = new Set(['main', ...(Array.isArray(meta?.list) ? meta.list : []).map(entry => entry?.id).filter(Boolean)]);
    const [trackers, ...lists] = await Promise.all([
      loadCollection('bestiary_tracker', { throwOnError:true }),
      ...[...ids].map(id => loadCollection(id === 'main' ? 'bestiary' : `bestiary_${id}`, { throwOnError:true })),
    ]);
    if (_advId() !== adv || _carnets !== request) return;

    const creatures = lists.flat().filter(c => c && !c.hidden);
    const admins = _admins();
    const rows = (trackers || [])
      .filter(t => t?.id && !admins.has(t.id))
      .map(t => ({ uid: t.id, ...carnetSummary(creatures, t.data || {}) }))
      .filter(row => row.filled > 0)
      .sort((a, b) => b.pct - a.pct || b.met - a.met || b.confirmed - a.confirmed);
    const reads = 1 + (trackers || []).length + lists.flat().length;
    _carnets = { adv, rows, creatures: creatures.length, reads, loadedAt: Date.now(), loading: false };
  } catch (error) {
    if (_advId() !== adv || _carnets !== request) return;
    console.warn('[stats] lecture des carnets', error);
    _carnets = { adv, failed:true, loading:false };
  }
  _render();
}

// ── Rendus partiels ────────────────────────────────────────────────────────────
function _kpis(summary) {
  const t = summary.totals;
  const avg = t.activePlayers ? t.minutes / t.activePlayers : 0;
  const tiles = [
    ['Membres actifs', `${t.activePlayers}`, `sur ${_range} jours`],
    ['Connexions', `${t.sessions}`, t.activePlayers ? `≈ ${Math.round(t.sessions / t.activePlayers)} par membre` : '—'],
    ['Temps actif', _fmtMinutes(t.minutes), t.activePlayers ? `≈ ${_fmtMinutes(avg)} par membre` : '—'],
    ['Jour le plus actif', t.busiestDay ? _dayLabel(t.busiestDay) : '—', t.busiestDay ? _fmtMinutes(summary.days.find(d => d.day === t.busiestDay)?.minutes) : ''],
  ];
  return `<div class="stats-act-kpis">${tiles.map(([label, value, sub]) => `<div class="stats-act-kpi"><span>${label}</span><b>${_esc(value)}</b><small>${_esc(sub)}</small></div>`).join('')}</div>`;
}

const _heatLevel = (min) => (min > 180 ? 4 : min > 60 ? 3 : min > 15 ? 2 : 1);

function _heatmap(summary, names, admins) {
  const days = summary.days;
  const maxPlayers = Math.max(1, ...days.map(d => d.players));
  const cols = `grid-template-columns:minmax(96px,150px) repeat(${days.length}, minmax(17px,1fr))`;
  const showDay = (key, i) => days.length <= 31 || _dayDate(key).getDate() === 1 || i === days.length - 1;
  const weekend = (key) => [0, 6].includes(_dayDate(key).getDay());
  const bars = days.map(d => {
    const label = `${_dayLabel(d.day)} · ${plural(d.players, 'membre')} · ${_fmtMinutes(d.minutes)}`;
    return `<button type="button" class="stats-act-bar" style="--h:${Math.round(d.players / maxPlayers * 100)}%" data-action="_statsActDay" data-day="${d.day}" aria-pressed="false" aria-label="${_esc(label)}" title="${_esc(label)}">${d.players ? `<b>${d.players}</b>` : ''}</button>`;
  }).join('');
  const playersRows = summary.players.filter(p => p.activeDays > 0).map(p => {
    const name = names.get(p.uid) || p.pseudo || p.uid.slice(0, 6);
    const cells = days.map(d => {
      const has = Object.prototype.hasOwnProperty.call(p.perDay, d.day);
      const min = p.perDay[d.day] || 0;
      return `<i class="stats-act-cell${has ? ` l${_heatLevel(min)}` : ''}${weekend(d.day) ? ' is-we' : ''}"${has ? ` title="${_esc(`${name} · ${_dayLabel(d.day)} · ${_fmtMinutes(min)}`)}"` : ''}></i>`;
    }).join('');
    return `<span class="stats-act-who">${_esc(name)}${admins.has(p.uid) ? ' <em>MJ</em>' : ''}</span>${cells}`;
  }).join('');
  const labels = days.map((d, i) => `<small>${showDay(d.day, i) ? _dayDate(d.day).getDate() : ''}</small>`).join('');
  return `<article class="stats-v2-data-card stats-act-wide">
    <header><div><span>Présence</span><h3>Membres actifs par jour</h3></div><small>Sélectionne une barre pour consulter la journée.</small></header>
    ${playersRows ? '<div class="stats-act-inspect" aria-live="polite"></div>' : ''}
    ${playersRows ? `<div class="stats-act-heat" style="${cols}" tabindex="0" role="region" aria-label="Activité des joueurs par jour">
      <span class="stats-act-who is-head">Membres</span>${bars}
      ${playersRows}
      <span class="stats-act-who"></span>${labels}
    </div>` : '<p class="stats-act-empty">Aucune connexion mesurée sur la période.</p>'}
    <footer class="stats-act-legend"><span>Moins</span><i class="stats-act-cell l1"></i><i class="stats-act-cell l2"></i><i class="stats-act-cell l3"></i><i class="stats-act-cell l4"></i><span>Plus</span><small>≤ 15 min · ≤ 1 h · ≤ 3 h · &gt; 3 h</small></footer>
  </article>`;
}

function _pages(summary) {
  const rows = summary.pages.filter(p => p.minutes || p.views).slice(0, 12);
  const max = Math.max(1, ...rows.map(p => p.minutes));
  const total = Math.max(1, summary.pages.reduce((s, p) => s + p.minutes, 0));
  return `<article class="stats-v2-data-card">
    <header><div><span>Navigation</span><h3>Pages les plus fréquentées</h3></div><small>temps passé · ouvertures</small></header>
    <div class="stats-act-pages">${rows.map(p => `<div class="stats-act-page" title="${_esc(`${plural(p.players, 'joueur')} · ${plural(p.views, 'ouverture')}`)}">
      <span>${_esc(_pageLabel(p.page))}</span>
      <i><b style="width:${Math.round(p.minutes / max * 100)}%"></b></i>
      <strong>${_fmtMinutes(p.minutes)}</strong><small>${Math.round(p.minutes / total * 100)} % · ${p.views}×</small>
    </div>`).join('') || '<p class="stats-act-empty">Pas encore de navigation mesurée.</p>'}</div>
  </article>`;
}

function _hours(summary) {
  const max = Math.max(1, ...summary.hours);
  const peak = summary.hours.indexOf(Math.max(...summary.hours));
  const hasData = summary.hours.some(Boolean);
  return `<article class="stats-v2-data-card">
    <header><div><span>Rythme</span><h3>Heures d'activité</h3></div><small>${hasData ? `pic vers ${peak} h` : ''}</small></header>
    <div class="stats-act-hours">${summary.hours.map((min, h) => `<i style="--h:${Math.round(min / max * 100)}%" class="${h === peak && hasData ? 'is-peak' : ''}" title="${h} h – ${h + 1} h · ${_fmtMinutes(min)}"></i>`).join('')}</div>
    <div class="stats-act-hours-axis"><small>0 h</small><small>6 h</small><small>12 h</small><small>18 h</small><small>24 h</small></div>
  </article>`;
}

function _playersTable(summary, names, admins) {
  const rows = summary.players.filter(p => p.activeDays > 0 || p.lastSeen);
  const seen = new Set(summary.players.map(p => p.uid));
  // Propriétaires de personnages jamais mesurés : une ligne de synthèse (0 lecture).
  const never = [...new Set((STATE.characters || [])
    .filter(c => c?.uid && !seen.has(c.uid) && !admins.has(c.uid))
    .map(c => names.get(c.uid) || c.ownerPseudo || ''))]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b, 'fr'));
  const table = rows.length ? `<div class="stats-act-table-wrap"><table class="stats-act-table">
      <thead><tr><th>Membre</th><th>Dernière activité</th><th>Jours actifs</th><th>Connexions</th><th>Temps actif</th><th>Moy. / jour actif</th><th>Pages favorites</th></tr></thead>
      <tbody>${rows.map(p => {
        const name = names.get(p.uid) || p.pseudo || p.uid.slice(0, 6);
        const fav = (p.topPages || []).slice(0, 3).map(([page]) => `<em>${_esc(_pageLabel(page))}</em>`).join('');
        return `<tr class="${p.activeDays ? '' : 'is-idle'}">
          <td><b>${_esc(name)}</b>${admins.has(p.uid) ? ' <em class="stats-act-tag">MJ</em>' : ''}</td>
          <td>${p.lastSeen ? _esc(timeAgo(p.lastSeen, { prefix: 'il y a ' })) : '—'}</td>
          <td>${p.activeDays} <small>/ ${_range}</small></td>
          <td>${p.sessions}</td>
          <td>${_fmtMinutes(p.minutes)}</td>
          <td>${p.activeDays ? _fmtMinutes(p.minutes / p.activeDays) : '—'}</td>
          <td class="stats-act-favs">${fav || '<span class="stats-act-dim">—</span>'}</td>
        </tr>`;
      }).join('')}</tbody>
    </table></div>` : '<p class="stats-act-empty">Aucun joueur mesuré pour l’instant.</p>';
  const neverHtml = never.length
    ? `<p class="stats-act-never"><b>Jamais vus depuis la mise en place (${never.length})</b> ${never.map(name => _esc(name)).join(' · ')}</p>`
    : '';
  return `<article class="stats-v2-data-card stats-act-wide">
    <header><div><span>Détail</span><h3>Membres</h3></div><small>${plural(rows.length, 'membre')} mesuré${rows.length > 1 ? 's' : ''}</small></header>
    ${table}${neverHtml}
  </article>`;
}

function _rankList(rows, render) {
  return `<ol class="stats-act-rank">${rows.map((row, i) => `<li><span class="stats-act-pos">${i + 1}</span>${render(row)}</li>`).join('')}</ol>`;
}

function _carnetsCard(names) {
  const state = _carnets.adv === _advId() ? _carnets : { rows: null, loading: false };
  let body;
  if (state.loading) body = loadingHtml('Lecture des carnets…', { compact: true });
  else if (!state.rows) {
    body = `<div class="stats-act-ondemand"><p>${state.failed ? 'Lecture incomplète. Tu peux réessayer.' : 'Compare les carnets des joueurs sur les créatures visibles. Le calcul lit les carnets et le bestiaire.'}</p>
      <button type="button" class="stats-act-btn" data-action="_statsActCarnets">Calculer le classement</button></div>`;
  } else if (!state.rows.length) body = '<p class="stats-act-empty">Aucun joueur n’a encore rempli son carnet.</p>';
  else {
    body = _rankList(state.rows, row => `<span class="stats-act-rk-name">${_esc(names.get(row.uid) || row.uid.slice(0, 6))}</span>
      <i class="stats-act-rk-bar"><b style="width:${row.pct}%"></b></i>
      <strong>${row.pct} %</strong>
      <small>${row.met}/${state.creatures} rencontrées · ${plural(row.complete, 'complet')} · ${plural(row.confirmed, 'sûr')}</small>`);
  }
  const tool = state.rows && !state.loading
    ? `<button type="button" class="stats-act-link" data-action="_statsActCarnets" title="Relire les carnets (≈ ${state.reads} lectures)">↻ ${_esc(timeAgo(state.loadedAt, { prefix: 'il y a ' }))}</button>` : '';
  return `<article class="stats-v2-data-card">
    <header><div><span>Implication</span><h3>Carnets du bestiaire</h3></div>${tool}</header>
    <div class="stats-act-card-body">${body}</div>
  </article>`;
}

const _wordCount = (html) => String(html || '').replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').split(/\s+/).filter(Boolean).length;

function _journalCard(admins) {
  const rows = (STATE.characters || [])
    .filter(c => c?.uid && !admins.has(c.uid))
    .map(c => {
      const notes = (c.notesList || []).length;
      const quests = (c.quetes || []).length;
      const relations = (c.relations || []).length;
      const words = _wordCount(c.bio);
      return { c, notes, quests, relations, words, score: notes + quests + relations + Math.floor(words / 100) };
    })
    .filter(row => row.score > 0 || row.words > 0)
    .sort((a, b) => b.score - a.score || b.words - a.words)
    .slice(0, 10);
  const max = Math.max(1, ...rows.map(r => r.score));
  const body = rows.length
    ? _rankList(rows, r => `${characterAvatarHtml(r.c, { size: 22, title: false })}<span class="stats-act-rk-name">${_esc(r.c.nom || '?')}<small>${_esc(r.c.ownerPseudo || '')}</small></span>
      <i class="stats-act-rk-bar"><b style="width:${Math.round(r.score / max * 100)}%"></b></i>
      <strong>${r.score}</strong>
      <small>${plural(r.notes, 'note')} · ${plural(r.quests, 'quête')} · ${plural(r.relations, 'relation')} · bio ${r.words} mots</small>`)
    : '<p class="stats-act-empty">Aucun journal de personnage rempli pour l’instant.</p>';
  return `<article class="stats-v2-data-card">
    <header><div><span>Implication</span><h3>Journal des personnages</h3></div><small title="1 point par note, quête ou relation, +1 par tranche de 100 mots de biographie">Score ⓘ</small></header>
    <div class="stats-act-card-body">${body}</div>
  </article>`;
}

// La ligne d’inspection lit la synthèse locale : aucun accès réseau au clic.
function _selectDay(day) {
  const panel = _host?.querySelector('.stats-act-inspect');
  const current = _activity.summary?.days.find(row => row.day === day);
  if (!panel || !current || _advId() !== _activity.adv || !STATE.isAdmin) return;
  _host.querySelectorAll('.stats-act-bar').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.day === day)));
  const names = _nameMap(_activity.docs);
  panel.innerHTML = `<strong>${_esc(_dayLabel(day))}</strong><span>${plural(current.players, 'membre')} · ${plural(current.sessions, 'connexion')} · ${_fmtMinutes(current.minutes)}</span>
    <div>${_activity.summary.players.filter(p => day in p.perDay).map(p => `<span>${_esc(names.get(p.uid) || p.pseudo || 'Compte sans nom')} <b>${_fmtMinutes(p.perDay[day])}</b></span>`).join('')}</div>`;
}

function _render() {
  if (!_host?.isConnected) return;
  if (!STATE.isAdmin) { _host.innerHTML = ''; return; }
  const fresh = _activity.adv === _advId() && _activity.docs;
  const admins = _admins();
  const unavailable = _activity.adv === _advId() && _activity.failed;
  const head = `<header class="stx-heading">
    <div><h2>Activité dans l’application</h2>
      <p>Fréquentation de l’aventure, MJ compris. Ces durées ne mesurent pas le temps de jeu.</p>
    </div>
    <div class="stats-act-tools">
      <div class="stx-segments" role="group" aria-label="Période d’activité">${RANGES.map(n => `<button type="button" aria-pressed="${_range === n}" data-action="_statsActRange" data-range="${n}">${n} jours</button>`).join('')}</div>
      <button type="button" class="stats-act-btn" data-action="_statsActRefresh"${_activity.loading ? ' disabled' : ''} title="${fresh ? `Relire l’activité (environ ${plural(_activity.docs.length, 'lecture')})` : 'Relire l’activité'}">${_activity.loading ? 'Chargement…' : unavailable ? 'Réessayer' : 'Actualiser'}</button>
    </div>
  </header>`;
  const error = unavailable ? `<p class="stats-act-hint" role="alert">Activité indisponible. ${fresh ? 'Les derniers chiffres reçus restent affichés.' : 'Vérifie ta connexion et les droits de lecture.'}</p>` : '';
  if (!fresh) {
    _host.innerHTML = `<section class="stats-act">${head}${error || loadingHtml('Chargement de l’activité…')}</section>`;
    return;
  }
  const summary = summarizeActivity(_activity.docs, { days: _range });
  const names = _nameMap(_activity.docs);
  const noData = !_activity.docs.length
    ? '<p class="stats-act-hint">Aucun relevé reçu. Les premières minutes peuvent mettre un quart d’heure à apparaître.</p>'
    : '';
  _activity.summary = summary;
  _host.innerHTML = `<section class="stats-act">
    ${head}${error}${noData}
    ${_kpis(summary)}
    <div class="stats-act-grid">
      ${_heatmap(summary, names, admins)}
      ${_pages(summary)}
      ${_hours(summary)}
      ${_playersTable(summary, names, admins)}
    </div>
    <p class="stats-act-note">Mise à jour ${_esc(timeAgo(_activity.loadedAt, { prefix:'il y a ' }))}. Une minute est comptée si l’onglet est visible et qu’il y a eu une interaction dans les dix dernières minutes. Les relevés sont envoyés toutes les quinze minutes au plus, ou à la prochaine visite.</p>
    <header class="stx-heading"><div><h2>Carnets et journaux</h2><p>État actuel des fiches de joueurs, indépendamment de la période choisie.</p></div></header>
    <div class="stats-act-grid">
      ${_carnetsCard(names)}
      ${_journalCard(admins)}
    </div>
  </section>`;
  const grid = _host.querySelector('.stats-act-heat');
  if (grid) {
    grid.scrollLeft = grid.scrollWidth;
    _selectDay(summary.days.filter(d => d.players).at(-1)?.day);
  }
}

// Monté par statistics.js dans l'onglet « Activité ».
export function mountStatsActivity(host) {
  _host = host;
  _render();
  void _loadActivity();
}

registerActions({
  _statsActRange: (btn) => {
    const n = Number(btn.dataset.range);
    if (!RANGES.includes(n) || n === _range) return;
    _range = n;
    _render();
  },
  _statsActDay: btn => _selectDay(btn.dataset.day),
  _statsActRefresh: () => { void _loadActivity({ force: true }); },
  _statsActCarnets: () => { void _loadCarnets(); },
});
