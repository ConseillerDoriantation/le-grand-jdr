// Planification MJ : le comparateur et le rail des séances s'appuient sur
// les mêmes groupes, les mêmes réponses et la même sélection de créneau.
import { _esc as esc, plural, foldText } from '../shared/html.js';
import { AGENDA_SLOTS } from './agenda-plan.js';
import { icon, cover, face, fullDay, clockTime } from './agenda-ui.js';

const label = (v, x) => `${v.cap(v.fI(x.date))} · ${clockTime(x)}`;
const pseudo = (l, m) => l.pseudo(m.uid) === '?' ? m.nom : l.pseudo(m.uid);
const replyCount = p => `${plural(p.answered.length, 'réponse')} sur ${p.ms.length}`;
const open = g => `data-a="poll-open" data-g="${esc(g.id)}"`;

export function planningGroups(l) {
  return l.groups().map(g => {
    const status = l.status(g);
    const poll = status.props.length ? l.poll(g) : null;
    const rank = poll ? 0 : status.up.length ? 2 : 1;
    return { g, status, poll, rank };
  }).sort((a, b) => a.rank - b.rank || (a.rank === 2 ? l.byDate(a.status.up[0], b.status.up[0]) : 0));
}

export function planningRail(groups, v, ready) {
  const polls = groups.filter(o => o.poll);
  const unscheduled = groups.filter(o => o.rank === 1);
  if (!polls.length && !unscheduled.length) return '';
  const row = ({ g, poll }) => `<section class="summary-poll">
    <div class="poll-title">${icon('chart', 22)}Sondage en cours</div>
    <h3>${esc(g.titre)}</h3>${g.mission ? `<p>${esc(g.mission)}</p>` : ''}
    <p>${ready ? replyCount(poll) + (poll.opts.length > 3 ? ' · ' + poll.opts.length + ' dates' : '') : 'Chargement des réponses…'}</p>
    ${poll.opts.slice(0, 3).map(o => `<div class="poll-track"><span>${label(v, o.p)}</span><b>${ready ? o.yes : '–'} / ${o.n}</b>
      <meter min="0" max="${o.n || 1}" value="${ready ? o.yes : 0}" aria-label="Disponibles le ${label(v, o.p)}"></meter></div>`).join('')}
    <button type="button" class="text-link" ${open(g)}>Voir le sondage ${icon('arrow-right')}</button>
  </section>`;
  return `<aside class="planning-rail">${polls.length ? `<h2>À planifier</h2>${polls.map(row).join('')}` : ''}
    ${unscheduled.length ? `<h2>Sans date</h2>${unscheduled.map(({ g }) =>
      `<button type="button" class="waiting" ${open(g)}><span>${esc(g.titre)}</span>${icon('chevron-right')}</button>`).join('')}` : ''}</aside>`;
}

function groupList(groups, v, selected, ready) {
  const search = v.U.query || '';
  const row = ({ g, poll, status }) => {
    const detail = poll ? ready ? replyCount(poll) : 'Chargement…' : status.up.length ? label(v, status.up[0]) : '';
    return `<button type="button" class="plan-row" data-a="group" data-g="${esc(g.id)}"
      title="${esc([g.titre,g.mission].filter(Boolean).join(' · '))}" data-match="${esc(foldText([g.titre, g.mission].join(' ')))}" aria-pressed="${g.id === selected}">
      ${cover(g)}<span><b>${esc(g.titre)}</b>${detail ? `<small>${detail}</small>` : ''}</span></button>`;
  };
  return `<aside class="plan-rail">
    <div class="rail-hd"><h2>Groupes</h2><span>${groups.length}</span></div>
    <label class="rail-search">${icon('search')}<input type="search" autocomplete="off" data-search-groups aria-label="Rechercher un groupe" placeholder="Rechercher un groupe" value="${esc(search)}"></label>
    <div class="plan-index">${['Sondages en cours', 'Sans date', 'Séances fixées'].map((title, i) => {
      const items = groups.filter(o => o.rank === i);
      return items.length ? `<section><h3>${title}</h3>${items.map(row).join('')}</section>` : '';
    }).join('')}<p data-empty-search hidden>Aucun groupe trouvé.</p></div>
  </aside>`;
}

const choices = { ok:'Disponible', maybe:'Incertain', no:'Indisponible', '':'Sans réponse' };
const symbol = s => `<span class="vote" data-state="${s}">${icon(({ ok:'check', maybe:'help-small', no:'x' })[s] || 'minus', 24)}</span>`;
function warning(c, v) {
  const details = [];
  if (c.busy) details.push('Tu as déjà une séance.');
  if (c.mjNo) details.push('Tu as indiqué être indisponible.');
  if (c.cf.length) details.push('Déjà en séance : ' + v.names(c.cf.map(m => m.nom)) + '.');
  if (c.no) details.push('Indisponibles : ' + v.names(c.det.filter(m => m.st === 'no').map(m => m.nom)) + '.');
  return details.length ? `<p class="conflict" role="status">${esc(details.join(' '))}</p>` : '';
}

function comparison(l, v, g, p, ready) {
  const { opts, best, ms } = p;
  const selected = opts.find(o => l.keyOf(o.p) === v.U.option) || best || opts[0];
  const pending = p.pending.filter(m => !l.sameUid(m.uid, v.me()));
  const key = esc(l.keyOf(selected.p));
  const attr = o => `data-picked="${o === selected}" data-a="pick-date" data-key="${esc(l.keyOf(o.p))}"`;
  const head = o => `<th scope="col" ${attr(o)}>
    <button type="button" aria-pressed="${o === selected}"><i></i><span>${v.cap(v.fI(o.p.date))}<time>${clockTime(o.p)}</time></span></button></th>`;
  const vote = (o, m) => {
    if (!l.visibleTo(o.p, m.uid)) return `<td ${attr(o)} title="Non invité">·</td>`;
    const source = l.slotSource(m.uid, o.p.date, o.p.slot);
    const value = l.slotState(m.uid, o.p.date, o.p.slot);
    const answer = ready && source === 'exp' ? value : '';
    const info = ready ? choices[answer] + (source === 'rec' ? ` · Semaine type : ${choices[value]}` : '') : 'Chargement…';
    return `<td ${attr(o)} aria-label="${info}" title="${info}">${symbol(answer)}</td>`;
  };
  const names = pending.length < 3 ? v.names(pending.map(m => pseudo(l,m))) : `${pending.length} joueurs`;
  const partial = pending.some(m => opts.some(o => l.slotSource(m.uid, o.p.date, o.p.slot) === 'exp'));
  return `<div class="date-scroll" tabindex="0" role="region" aria-label="Comparaison des dates">
    <table class="comparison"><thead><tr><th scope="col">Joueurs</th>${opts.map(head).join('')}</tr></thead>
      <tbody>${ms.map(m => `<tr><th scope="row"><span title="${esc([pseudo(l,m), m.nom].join(' · '))}">${face(m, pseudo(l,m))}<b>${esc(pseudo(l,m))}</b></span></th>
        ${opts.map(o => vote(o,m)).join('')}</tr>`).join('')}</tbody>
      <tfoot><tr><th scope="row">Disponibles</th>${opts.map(o => `<td ${attr(o)}>${ready ? o.yes : '–'}/${o.n}</td>`).join('')}</tr></tfoot>
    </table></div>
    <div class="vote-key">${Object.entries(choices).map(([answer, text]) => `<span>${symbol(answer)}${text}</span>`).join('')}</div>
    ${ready && pending.length ? `<div class="pending">${icon('clock')}<span>${esc(names)} ${pending.length === 1 ? 'n’a' : 'n’ont'} pas encore répondu${partial ? ' à toutes les dates' : ''}.</span>
      <button type="button" class="text-link" data-a="poll-reminder" data-g="${esc(g.id)}">Relancer</button></div>` : ''}
    ${warning(selected.c, v)}
    <div class="decision"><div>Date retenue<b>${v.cap(fullDay(l.fromIso(selected.p.date)))} · ${clockTime(selected.p)}</b></div>
      ${selected.c.out ? `<button type="button" class="cal-link" data-a="jump" data-key="${key}">Examiner le conflit ${icon('arrow-right')}</button>`
        : `<button type="button" class="meeting-primary" data-a="confirm" data-key="${key}" ${ready ? '' : 'disabled'}>${icon('check')}Confirmer la séance</button>`}
    </div>
    <div class="option-links"><button type="button" class="cal-link" data-a="jump" data-key="${key}">Modifier la date</button>
    <button type="button" class="cal-link" data-a="unpropose" data-key="${key}">Retirer cette date</button>
    ${opts.length > 1 ? `<button type="button" class="cal-link" data-a="poll-close" data-g="${esc(g.id)}">Clore le sondage</button>` : ''}</div>`;
}

export function draftActions(l, v, g, ready) {
  const { date, slot, time, repeat, propose } = v.U.draft;
  if (!date || date < l.toIso(l.TODAY)) return '<p class="conflict">Choisis une date à partir d’aujourd’hui.</p>';
  const existing = l.slotSess(g.id, date, slot);
  if (existing) return `<p class="conflict">Ce créneau est déjà ${l.isConf(existing) ? 'fixé' : 'proposé'}.
    <button type="button" class="text-link" data-a="jump" data-key="${esc(l.keyOf(existing))}">Voir le créneau</button></p>`;
  const c = l.conv(g, date, slot);
  const info = ready ? `${c.ok}/${c.n} disponibles${c.maybe ? ' · ' + plural(c.maybe, 'incertain') : ''}${c.miss ? ' · ' + c.miss + ' sans réponse' : ''}` : 'Chargement des disponibilités…';
  const survey = `<button type="button" class="${propose ? 'meeting-primary' : 'cal-link'}" data-a="draft-poll" ${!ready || !time || repeat ? 'disabled' : ''}>Ajouter au sondage</button>`;
  const fix = c.out ? `<button type="button" class="cal-link" data-a="draft-review">Examiner le conflit ${icon('arrow-right')}</button>`
    : `<button type="button" class="${propose ? 'cal-link' : 'meeting-primary'}" data-a="draft-fix" ${!ready || !time ? 'disabled' : ''}>${icon('check')}${repeat ? 'Programmer la série' : 'Fixer la séance'}</button>`;
  return `${warning(c, v)}<div class="draft-actions"><span>${info}</span>${propose ? survey : fix}${repeat ? '' : propose ? fix : survey}</div>`;
}

function draftHtml(l, v, g, groups, ready) {
  const draft = v.U.draft;
  const option = (value, title, active) => `<option value="${esc(value)}" ${active === value ? 'selected' : ''}>${esc(title)}</option>`;
  return `<div class="date-form"><div class="rail-hd"><h3>${draft.propose ? 'Proposer une date' : 'Nouvelle séance'}</h3>
    <button type="button" class="ib" data-a="draft-close" aria-label="Annuler">${icon('x')}</button></div>
    <div class="draft-fields">
    ${draft.propose ? '' : `<label>Groupe<select data-draft="group">${groups.map(o => option(o.g.id, [o.g.titre, o.g.mission].filter(Boolean).join(' · '), g.id)).join('')}</select></label>`}
    <label>Date<input type="date" data-draft="date" required min="${l.toIso(l.TODAY)}" value="${esc(draft.date)}"></label>
    <label>Créneau<select data-draft="slot">${AGENDA_SLOTS.map(s => option(s.id, s.label, draft.slot)).join('')}</select></label>
    <label>Heure<input type="time" required data-draft="time" value="${esc(draft.time)}"></label>
    ${draft.propose ? '' : `<label>Répétition<select data-draft="repeat">${[[0,'Aucune'],[7,'4 fois · chaque semaine'],[14,'4 fois · une semaine sur deux']].map(([n,t]) => option(n,t,draft.repeat)).join('')}</select></label>`}
    </div><div data-draft-actions>${draftActions(l,v,g,ready)}</div></div>`;
}

function suggestions(l, v, g) {
  const options = l.suggest(g);
  return options.length ? `<p class="hint">D’après les disponibilités et les semaines types des cinq prochaines semaines.</p>
    ${options.map(o => `<div class="suggestion"><div><b>${v.cap(v.fS(o.d))} · ${clockTime({ slot:o.sl.id, time:o.sl.def })}</b>
      <small>${o.c.ok}/${o.c.n} disponibles${o.c.maybe ? ' · ' + plural(o.c.maybe, 'incertain') : ''}</small></div>
      <button type="button" class="cal-link" data-a="draft" data-iso="${o.iso}" data-slot="${o.sl.id}">Choisir ${icon('chevron-right')}</button></div>`).join('')}
    ${options.length > 1 ? `<button type="button" class="text-link" data-a="poll-top" data-g="${esc(g.id)}">Proposer les ${options.length} dates au groupe ${icon('arrow-right')}</button>` : ''}`
    : '<p class="hint">Pas de créneau commun pour le moment. Propose une date ou consulte les disponibilités du groupe.</p>';
}

export function planningHtml(groups, l, v, ready) {
  const { focus, draft } = v.U;
  const current = groups.find(o => o.g.id === focus);
  if (!current) return `<section class="blank">${icon('users', 32)}<h2>Aucun groupe actif</h2>
    <p>Les groupes liés à une mission de la Trame apparaîtront ici.</p>
    <button type="button" class="text-link" data-a="slots" data-g="">Voir le planning détaillé ${icon('calendar')}</button></section>`;
  const { g, status, poll } = current;
  const gid = esc(g.id);
  const title = [g.act && (/^acte /i.test(g.act) ? g.act : 'Acte ' + g.act), g.mission].filter(Boolean).join(' · ');
  return `<div class="plan-layout">${groupList(groups, v, g.id, ready)}
    <section class="plan-main" tabindex="-1">
      <header class="plan-header">${cover(g)}<div><h2>${esc(g.titre)}</h2><p>${esc(title)}</p></div>
        ${g.missionId ? `<button type="button" class="text-link" data-a="mission" data-g="${gid}">Voir la mission ${icon('arrow-up-right')}</button>` : ''}</header>
      ${draft ? draftHtml(l, v, g, groups, ready) : ''}
      ${status.up.length ? `<section class="booked"><h3>Séances fixées</h3>${status.up.map(x =>
        `<button type="button" class="waiting" data-a="jump" data-key="${esc(l.keyOf(x))}">${icon('calendar')}${label(v,x)}
          ${status.warns.some(w => w.x === x) ? '<span class="conflict">Conflit</span>' : ''}${icon('chevron-right')}</button>`).join('')}</section>` : ''}
      <div class="plan-title"><h3>${poll ? 'Comparer les dates' : 'Créneaux suggérés'}</h3>
        ${draft ? '' : `<button type="button" class="cal-link" data-a="draft">${icon('plus')}Proposer une date</button>`}</div>
      ${poll ? comparison(l, v, g, poll, ready) : ready ? suggestions(l, v, g) : '<p>Chargement des disponibilités…</p>'}
      <footer class="more-tools"><button type="button" class="cal-link" data-a="slots" data-g="${gid}">${icon('calendar')}Planning détaillé</button>
        <button type="button" class="cal-link" data-a="drawer" data-g="${gid}">${icon('users')}Détails du groupe ${icon('chevron-right')}</button>
      </footer>
    </section>
  </div>`;
}
