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
import { _esc, loadingHtml } from '../shared/html.js';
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
  if (!force && _activity.adv === adv && _activity.docs) return;
  if (_activity.loading) return;
  _activity = { ..._activity, adv, loading: true };
  _render();
  try {
    const docs = await loadCollection(ACTIVITY_COL, { silent: true });
    if (_advId() !== adv) return;
    _activity = { adv, docs: docs || [], loadedAt: Date.now(), loading: false };
  } catch {
    _activity = { ..._activity, loading: false };
  }
  _render();
}

async function _loadCarnets() {
  const adv = _advId();
  if (_carnets.loading) return;
  _carnets = { ..._carnets, adv, loading: true };
  _render();
  try {
    const meta = await getDocData('bestiary_meta', 'list').catch(() => null);
    const ids = new Set(['main', ...(Array.isArray(meta?.list) ? meta.list : []).map(entry => entry?.id).filter(Boolean)]);
    const [trackers, ...lists] = await Promise.all([
      loadCollection('bestiary_tracker'),
      ...[...ids].map(id => loadCollection(id === 'main' ? 'bestiary' : `bestiary_${id}`).catch(() => [])),
    ]);
    if (_advId() !== adv) return;
    const creatures = lists.flat().filter(c => c && !c.hidden);
    const admins = _admins();
    const rows = (trackers || [])
      .filter(t => t?.id && !admins.has(t.id))
      .map(t => ({ uid: t.id, ...carnetSummary(creatures, t.data || {}) }))
      .filter(row => row.filled > 0)
      .sort((a, b) => b.pct - a.pct || b.met - a.met || b.confirmed - a.confirmed);
    const reads = 1 + (trackers || []).length + creatures.length;
    _carnets = { adv, rows, creatures: creatures.length, reads, loadedAt: Date.now(), loading: false };
  } catch {
    _carnets = { ..._carnets, loading: false };
  }
  _render();
}

// ── Rendus partiels ────────────────────────────────────────────────────────────
function _kpis(summary) {
  const t = summary.totals;
  const avg = t.activePlayers ? t.minutes / t.activePlayers : 0;
  const tiles = [
    ['Joueurs actifs', `${t.activePlayers}`, `sur ${_range} jours`],
    ['Connexions', `${t.sessions}`, t.activePlayers ? `≈ ${Math.round(t.sessions / t.activePlayers)} par joueur` : '—'],
    ['Temps actif', _fmtMinutes(t.minutes), t.activePlayers ? `≈ ${_fmtMinutes(avg)} par joueur` : '—'],
    ['Jour le plus actif', t.busiestDay ? _dayLabel(t.busiestDay) : '—', t.busiestDay ? _fmtMinutes(summary.days.find(d => d.day === t.busiestDay)?.minutes) : ''],
  ];
  return `<div class="stats-act-kpis">${tiles.map(([label, value, sub]) => `<div class="stats-act-kpi"><span>${label}</span><b>${_esc(value)}</b><small>${_esc(sub)}</small></div>`).join('')}</div>`;
}

const _heatLevel = (min) => (min > 180 ? 4 : min > 60 ? 3 : min > 15 ? 2 : 1);

function _heatmap(summary, names, admins) {
  const days = summary.days;
  const maxPlayers = Math.max(1, ...days.map(d => d.players));
  const cols = `grid-template-columns:minmax(96px,150px) repeat(${days.length}, minmax(0,1fr))`;
  const showDay = (key, i) => days.length <= 31 || _dayDate(key).getDate() === 1 || i === days.length - 1;
  const weekend = (key) => [0, 6].includes(_dayDate(key).getDay());
  const bars = days.map(d => `<i class="stats-act-bar${weekend(d.day) ? ' is-we' : ''}" style="--h:${Math.round(d.players / maxPlayers * 100)}%" title="${_esc(`${_dayLabel(d.day)} · ${d.players} joueur${d.players > 1 ? 's' : ''} · ${_fmtMinutes(d.minutes)}`)}">${d.players ? `<b>${d.players}</b>` : ''}</i>`).join('');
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
    <header><div><span>Présence</span><h3>Connexions par jour</h3></div><small>Barre = joueurs connectés · case = temps actif du joueur</small></header>
    <div class="stats-act-heat" style="${cols}">
      <span class="stats-act-who is-head">Joueurs / jour</span>${bars}
      ${playersRows || `<span class="stats-act-empty" style="grid-column:1/-1">Aucune connexion mesurée sur la période.</span>`}
      <span></span>${labels}
    </div>
    <footer class="stats-act-legend"><span>Moins</span><i class="stats-act-cell l1"></i><i class="stats-act-cell l2"></i><i class="stats-act-cell l3"></i><i class="stats-act-cell l4"></i><span>Plus</span><small>≤ 15 min · ≤ 1 h · ≤ 3 h · &gt; 3 h</small></footer>
  </article>`;
}

function _pages(summary) {
  const rows = summary.pages.filter(p => p.minutes || p.views).slice(0, 12);
  const max = Math.max(1, ...rows.map(p => p.minutes));
  const total = Math.max(1, summary.pages.reduce((s, p) => s + p.minutes, 0));
  return `<article class="stats-v2-data-card">
    <header><div><span>Navigation</span><h3>Pages les plus fréquentées</h3></div><small>temps passé · ouvertures</small></header>
    <div class="stats-act-pages">${rows.map(p => `<div class="stats-act-page" title="${_esc(`${p.players} joueur${p.players > 1 ? 's' : ''} · ${p.views} ouverture${p.views > 1 ? 's' : ''}`)}">
      <span>${_esc(_pageLabel(p.page))}</span>
      <i><b style="width:${Math.max(2, Math.round(p.minutes / max * 100))}%"></b></i>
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
      <thead><tr><th>Joueur</th><th>Dernière activité</th><th>Jours actifs</th><th>Connexions</th><th>Temps actif</th><th>Moy. / jour</th><th>Pages favorites</th></tr></thead>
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
    <header><div><span>Détail</span><h3>Joueurs</h3></div><small>${rows.length} joueur${rows.length > 1 ? 's' : ''} mesuré${rows.length > 1 ? 's' : ''}</small></header>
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
    body = `<div class="stats-act-ondemand"><p>Compare la complétion du carnet de chaque joueur sur les créatures visibles. Calcul à la demande : lit les carnets et le bestiaire.</p>
      <button type="button" class="stats-act-btn" data-action="_statsActCarnets">Calculer le classement</button></div>`;
  } else if (!state.rows.length) body = '<p class="stats-act-empty">Aucun joueur n’a encore rempli son carnet.</p>';
  else {
    body = _rankList(state.rows, row => `<span class="stats-act-rk-name">${_esc(names.get(row.uid) || row.uid.slice(0, 6))}</span>
      <i class="stats-act-rk-bar"><b style="width:${row.pct}%"></b></i>
      <strong>${row.pct} %</strong>
      <small>${row.met}/${state.creatures} rencontrées · ${row.complete} complet${row.complete > 1 ? 's' : ''} · ${row.confirmed} sûr${row.confirmed > 1 ? 's' : ''}</small>`);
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
      <small>${r.notes} note${r.notes > 1 ? 's' : ''} · ${r.quests} quête${r.quests > 1 ? 's' : ''} · ${r.relations} relation${r.relations > 1 ? 's' : ''} · bio ${r.words} mots</small>`)
    : '<p class="stats-act-empty">Aucun journal de personnage rempli pour l’instant.</p>';
  return `<article class="stats-v2-data-card">
    <header><div><span>Implication</span><h3>Journal des personnages</h3></div><small title="1 point par note, quête ou relation, +1 par tranche de 100 mots de biographie">Score ⓘ</small></header>
    <div class="stats-act-card-body">${body}</div>
  </article>`;
}

function _render() {
  if (!_host?.isConnected) return;
  if (!STATE.isAdmin) { _host.innerHTML = ''; return; }
  const fresh = _activity.adv === _advId() && _activity.docs;
  const admins = _admins();
  const head = `<header class="stats-v2-page-head">
    <div><h2>Activité</h2><span>MJ</span></div>
    <nav class="stats-act-tools">
      <span class="stats-segm">${RANGES.map(n => `<button type="button" class="${_range === n ? 'on' : ''}" data-action="_statsActRange" data-range="${n}">${n} j</button>`).join('')}</span>
      <button type="button" class="stats-act-btn" data-action="_statsActRefresh"${_activity.loading ? ' disabled' : ''}>↻ Actualiser</button>
      ${fresh ? `<small title="${_activity.docs.length} lecture${_activity.docs.length > 1 ? 's' : ''} par actualisation">màj ${_esc(timeAgo(_activity.loadedAt, { prefix: 'il y a ' }))}</small>` : ''}
    </nav>
  </header>`;
  if (!fresh) {
    _host.innerHTML = `<section class="stats-act">${head}${loadingHtml('Chargement de l’activité…')}</section>`;
    return;
  }
  const summary = summarizeActivity(_activity.docs, { days: _range });
  const names = _nameMap(_activity.docs);
  const noData = !_activity.docs.length
    ? `<p class="stats-act-hint">Aucune activité reçue pour l’instant. Chaque joueur envoie la sienne au plus toutes les 15 min : si cela reste vide, vérifier que les règles Firestore de la collection <code>activity</code> sont déployées.</p>`
    : '';
  _host.innerHTML = `<section class="stats-act">
    ${head}
    ${noData}
    ${_kpis(summary)}
    <div class="stats-act-grid">
      ${_heatmap(summary, names, admins)}
      ${_pages(summary)}
      ${_hours(summary)}
      ${_playersTable(summary, names, admins)}
      ${_carnetsCard(names)}
      ${_journalCard(admins)}
    </div>
    <p class="stats-act-note">Une minute compte quand l’onglet est visible et que le joueur a bougé la souris ou tapé dans les 10 dernières minutes. Chaque joueur envoie ses compteurs au plus toutes les 15 min (et à sa prochaine visite s’il ferme avant) : les chiffres du jour peuvent avoir un peu de retard.</p>
  </section>`;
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
  _statsActRefresh: () => { void _loadActivity({ force: true }); },
  _statsActCarnets: () => { void _loadCarnets(); },
});
