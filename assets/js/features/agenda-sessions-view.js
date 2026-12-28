// Séances et vue mensuelle : même sélection, mêmes droits, mêmes présences.
import { _esc as esc, plural } from '../shared/html.js';
import { ATTENDANCE, campaignCalendar, pendingRespondents, invitationNote } from '../shared/campaign-session.js';
import { isAgendaSessionUpcoming } from '../shared/agenda-sessions.js';
import { localDayKey } from '../shared/format.js';
import { icon, cover, face, fullDay, monthLabel, clockTime, statusIcon } from './agenda-ui.js';
import { agendaInvitees } from './agenda-plan.js';

export function sessionGuests(plan, session) {
  const roster = plan.members(plan.group(session.questId));
  return agendaInvitees(roster, [session], plan.sameUid, plan.pseudo).map(player => {
    const uid = player.uid;
    const account = plan.pseudo(uid);
    // Comme sur l’accueil : une semaine type n'est pas une confirmation.
    const answer = plan.slotSource(uid, session.date, session.slot) === 'exp' ? plan.slotState(uid, session.date, session.slot) : '';
    return { uid, player, name: account && account !== '?' ? account : player.nom || 'Joueur', answer };
  });
}

export function sessionOverview(plan, state, { uid, isAdmin, selected, filter = '', calendar = false }) {
  const today = localDayKey(plan.TODAY);
  const allowed = x => isAdmin || plan.visibleTo(x, uid);
  const sessions = plan.ST.sessions.filter(x => isAgendaSessionUpcoming(x, today) && allowed(x)).sort(plan.byDate);
  const polls = plan.ST.sessions.filter(x => !plan.isConf(x) && x.date >= today && allowed(x)).length;
  const matches = x => !filter || filter === x.questId;
  const picked = calendar && selected && plan.byKey(selected);
  const session = picked && allowed(picked) ? picked
    : sessions.find(x => matches(x) && plan.keyOf(x) === selected) || sessions.find(matches);
  if (!session) return { polls };
  const group = plan.group(session.questId);
  const people = sessionGuests(plan, session);
  const ref = state.nextSession?.briefRefs?.[session.questId];
  return { polls, session, group, sessions, people,
    pending: pendingRespondents(people.filter(p => !plan.sameUid(uid, p.uid)), uid),
    mine: people.find(p => plan.sameUid(uid, p.uid)), shared: ref?.at && (isAdmin || ref.readers?.includes(uid)) };
}

const day = x => new Date(x.date + 'T12:00:00');
const confirmed = people => people.filter(p => p.answer === 'ok').length;
const groupTitle = (plan, x) => plan.group(x.questId)?.titre || x.questTitle || 'Séance';

function guest({ name, player, answer }, ready) {
  const character = player?.nom && player.nom !== name ? player.nom : '';
  return `<li title="${esc([name, character].filter(Boolean).join(' · '))}">
    ${face(player, name)}<div><b>${esc(name)}</b>${character ? `<small>${esc(character)}</small>` : ''}</div>
    <span class="guest-state" data-state="${answer}">${statusIcon(answer)}${ready ? ATTENDANCE[answer] || 'En attente' : 'Chargement…'}</span>
  </li>`;
}

function attendance({ mine, people, pending, session, shared }, plan, view, ready, vertical) {
  const key = esc(plan.keyOf(session)), mj = view.isMJ();
  const current = isAgendaSessionUpcoming(session, localDayKey(plan.TODAY));
  const reply = current && mine && !mj ? `<div class="response"><b>Ta présence</b>
    <div class="meeting-options">${Object.keys(ATTENDANCE).map(v => `<button type="button" data-a="attendance" data-key="${key}" data-v="${v}" aria-pressed="${mine.answer === v}" ${ready ? '' : 'disabled'}>${statusIcon(v)}${ATTENDANCE[v]}</button>`).join('')}</div></div>` : '';
  const total = confirmed(people);
  const group = plan.group(session.questId);
  const note = invitationNote(group?.roster || plan.members(group), people, plan.sameUid);
  const count = ready ? `${vertical ? total : plural(total, 'présence')} sur ${plural(people.length, 'invité')}` : 'Chargement des présences…';
  const link = plan.group(session.questId)?.missionId ? `<button type="button" class="text-link" data-a="mission" data-key="${key}">Voir la mission ${icon('arrow-up-right')}</button>` : '';
  const exportBtn = mj || mine ? `<button type="button" class="cal-link" data-a="ics" data-key="${key}">${icon('calendar')}${vertical ? 'Exporter dans le calendrier' : 'Exporter (.ics)'}</button>` : '';
  const prepare = mj && current ? `<button type="button" class="meeting-primary" data-a="prepare" data-key="${key}">${icon('book')}Préparer la séance</button>` : '';
  const remind = mj && ready && current && pending.length
    ? `<button type="button" class="cal-link" data-a="reminder" data-key="${key}" title="${esc(view.names(pending.map(p => p.name)))}">${icon('bell')}Relancer ${pending.length === 1 ? esc(pending[0].name) : `les ${pending.length} joueurs`}</button>` : '';
  const move = mj && current ? `<button type="button" class="cal-link" data-a="move-start" data-key="${key}">${icon('arrows-exchange')}${vertical ? 'Déplacer la séance' : 'Déplacer'}</button>` : '';
  const manage = mj ? `<button type="button" class="ib" data-a="jump" data-key="${key}" title="Gérer la séance" aria-label="Gérer la séance">${icon('dots')}</button>` : '';
  const brief = shared ? `<button type="button" class="text-link" data-a="brief" data-key="${key}">${icon('book')}Point de reprise</button>` : '';
  return `${vertical ? `<div class="detail-links">${link}${exportBtn}</div>` : ''}
    ${reply}<div class="attendance-heading">${vertical ? `<b>Présences</b><span>${esc(count)}</span>` : `<span>${esc(count)}</span>${link}`}</div>
    ${note ? `<p class="roster-note">${esc(note)}</p>` : ''}
    ${people.length ? `<ul class="roster">${people.map(p => guest(p, ready)).join('')}</ul>` : '<p>Aucun participant associé.</p>'}
    <div class="session-buttons">${prepare}${remind}${move}${vertical ? '' : exportBtn}${brief}${manage}</div>`;
}

function dateMarker(date) {
  return `<time class="marker" datetime="${date}"><span>${day({ date }).toLocaleDateString('fr-FR', { weekday: 'short' })}</span>
    <b>${+date.slice(-2)}</b><span>${day({ date }).toLocaleDateString('fr-FR', { month: 'short' })}</span></time>`;
}

function timelineEntry(x, model, plan, view, ready) {
  const g = plan.group(x.questId), key = esc(plan.keyOf(x));
  const title = esc(g?.mission || groupTitle(plan, x));
  const name = g?.mission ? `<span class="group-name">${esc(groupTitle(plan, x))}</span>` : '';
  const selected = model.session === x;
  const dd = plan.dayDiff?.(x.date);
  const when = dd === 0 ? 'Aujourd’hui' : dd === 1 ? 'Demain' : view.cap(view.fI(x.date));
  const head = `${cover(g)}<span class="caption">${name}<b>${title}</b>`;
  const people = selected ? model.people : sessionGuests(plan, x);
  const ok = confirmed(people);
  const full = people.length && ok === people.length;
  return `<article class="entry" tabindex="-1" data-selected="${selected}" data-event="${key}">
    ${dateMarker(x.date)}<div class="entry-content">${selected
    ? `<div class="billboard${g?.cover || g?.coverId ? ' theme-night' : ''}">${head}<time datetime="${x.date}">${when} · <strong>${clockTime(x)}</strong></time></span></div>
        ${attendance(model, plan, view, ready, false)}`
    : `<button type="button" class="next" data-a="session-pick" data-key="${key}" aria-label="${esc(view.fI(x.date))} · ${clockTime(x)} · ${name ? esc(groupTitle(plan, x)) + ' · ' : ''}${title}">
        ${head}${ready && people.length ? `<small data-full="${Boolean(full)}">${icon(full ? 'circle-check' : 'users', 16)}${ok} / ${people.length}</small>` : ''}</span>
        <time>${clockTime(x)}</time>${icon('chevron-right')}</button>`}
    </div></article>`;
}

export function sessionsHtml(model, plan, view, ready, side = '') {
  const { sessions = [], session } = model;
  const filter = view.U?.filter;
  const choices = new Map(sessions.map(x => [x.questId, groupTitle(plan, x)]));
  const select = choices.size > 1 ? `<select class="group-filter" data-filter-group aria-label="Filtrer les séances par groupe">
    <option value="">Tous les groupes</option>${Array.from(choices, ([id, name]) =>
      `<option value="${esc(id)}" ${id === filter ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select>` : '';
  const content = session ? sessions.filter(x => !filter || filter === x.questId).map(x => timelineEntry(x, model, plan, view, ready)).join('')
    : `<div class="blank">${icon('calendar', 32)}<h3>Aucune séance confirmée</h3>
      <p>${view.isMJ() ? 'Compare les disponibilités de ton groupe pour choisir une date.' : 'Indique tes disponibilités pour la prochaine partie.'}</p>
      <button type="button" class="text-link" data-a="mode" data-m="${view.isMJ() ? 'plan' : 'mine'}">${view.isMJ() ? 'Planifier une séance' : 'Mes disponibilités'} ${icon('arrow-right')}</button></div>`;
  return `<div class="sessions-layout"><section class="feed">
    <div class="feed-head"><h2>Prochaines séances</h2>${select}</div>${content}</section>${side}</div>`;
}

// Une proposition n’est jamais cliquable depuis le compte d’un autre groupe.
export function calendarEvents(plan, view, month) {
  const today = plan.toIso(plan.TODAY);
  const items = plan.ST.sessions.filter(x => (view.isMJ() || plan.visibleTo(x, view.me()))
    && (plan.isConf(x) || x.date >= today)).sort(plan.byDate);
  const grid = campaignCalendar(items, month);
  const visible = grid.days.flatMap(d => d.sessions);
  const chosen = visible.find(x => plan.keyOf(x) === view.U.monthKey)
    || visible.find(x => isAgendaSessionUpcoming(x, today))
    || visible.find(x => x.date >= today) || visible.at(-1);
  return { ...grid, chosen };
}

function eventHtml(x, plan, selected) {
  const name = groupTitle(plan, x);
  const state = !plan.isConf(x) ? 'poll' : isAgendaSessionUpcoming(x, plan.toIso(plan.TODAY)) ? 'fixed' : 'past';
  const label = { poll:'Sondage', fixed:'Séance confirmée', past:'Séance passée' }[state];
  const info = esc(`${label} · ${fullDay(day(x))} · ${clockTime(x)} · ${name}`);
  return `<button type="button" class="event" data-kind="${state}" data-a="month-event" data-key="${esc(plan.keyOf(x))}"
    aria-pressed="${selected}" aria-label="${info}" title="${info}"><time datetime="${clockTime(x).replace(' h ', ':')}">${clockTime(x)}</time><span>${esc(name)}</span></button>`;
}

function calendarDetail(model, plan, view, ready) {
  if (!model.session) return `<div class="blank">${icon('calendar', 32)}<p>Aucune séance ce mois-ci.</p></div>`;
  const { session: x, group: g } = model;
  const proposal = !plan.isConf(x);
  return `<section class="month-detail" tabindex="-1">${cover(g)}
    <div class="detail-date"><b>${view.cap(fullDay(day(x)))}</b><time>${clockTime(x)}</time></div>
    ${g?.mission ? `<p>${esc(g.titre)}</p>` : ''}<h3>${esc(g?.mission || groupTitle(plan, x))}</h3>
    ${proposal ? `<p>Sondage en cours</p><button type="button" class="text-link" data-a="poll-open" data-g="${esc(x.questId)}" data-key="${esc(plan.keyOf(x))}">${view.isMJ() ? 'Voir le sondage' : 'Répondre au sondage'} ${icon('arrow-right')}</button>`
    : attendance(model, plan, view, ready, true)}
  </section>`;
}

export function monthHtml(grid, model, plan, view, ready) {
  const { first, skip, days, chosen } = grid;
  const today = plan.toIso(plan.TODAY);
  const cells = Array.from({ length: Math.ceil((skip + days.length) / 7) * 7 }, (_, i) => {
    const d = days[i - skip];
    if (!d) return `<div class="outside" aria-hidden="true">${new Date(first.getFullYear(), first.getMonth(), i - skip + 1).getDate()}</div>`;
    return `<div class="month-day" data-current="${chosen?.date === d.key}">
      <time datetime="${d.key}"${d.key === today ? ' aria-current="date"' : ''}>${d.day}</time>
      ${d.sessions.map(x => eventHtml(x, plan, x === chosen)).join('')}</div>`;
  });
  const title = view.cap(monthLabel(first));
  return `<div class="month-layout"><section class="month-main">
    <div class="feed-head"><h2 aria-live="polite">${title}</h2><div class="month-nav">
      <button type="button" class="ib" data-a="month-nav" data-d="-1" aria-label="Mois précédent">${icon('chevron-left')}</button>
      <button type="button" class="ib" data-a="month-nav" data-d="1" aria-label="Mois suivant">${icon('chevron-right')}</button>
      <button type="button" class="cal-link" data-a="month-nav" data-d="0">Aujourd’hui</button>
    </div></div>
    <div class="month-grid">${['Lun','Mar','Mer','Jeu','Ven','Sam','Dim'].map(name => `<b>${name}</b>`).join('')}${cells.join('')}</div>
    <div class="month-key"><span data-kind="fixed">Séance confirmée</span><span data-kind="poll">Sondage</span><span data-kind="past">Séance passée</span></div>
  </section><aside class="month-side">${calendarDetail(chosen ? model : {}, plan, view, ready)}</aside></div>`;
}
