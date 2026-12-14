// Vue compacte d’une séance. La planification et les sondages conservent le même modèle.
import { _esc as esc } from '../shared/html.js';
import { characterPortraitContent } from '../shared/portraits.js';
import { ATTENDANCE, pendingRespondents } from '../shared/campaign-session.js';
import { agendaSessionTime, isAgendaSessionUpcoming } from '../shared/agenda-sessions.js';
import { localDayKey } from '../shared/format.js';

export function sessionOverview(plan, state, { uid, isAdmin, selected }) {
  const today = localDayKey();
  const allowed = x => isAdmin || plan.visibleTo(x, uid);
  const sessions = plan.ST.sessions.filter(x => isAgendaSessionUpcoming(x, today) && allowed(x)).sort(plan.byDate);
  const polls = plan.ST.sessions.filter(x => !plan.isConf(x) && x.date >= today && allowed(x)).length;
  const session = sessions.find(x => plan.keyOf(x) === selected) || sessions[0];
  if (!session) return { polls };
  const group = plan.group(session.questId);
  // Même règle que sur l’accueil : une semaine type n'est pas une confirmation.
  const roster = plan.members(group);
  const invited = session.participantUids?.length ? session.participantUids : roster.map(p => p.uid);
  const people = [];
  for (const id of invited) {
    if (!id || people.some(p => plan.sameUid(id, p.uid))) continue;
    const player = roster.find(p => plan.sameUid(id, p.uid));
    const account = plan.pseudo(id);
    const answer = plan.slotSource(id, session.date, session.slot) === 'exp' ? plan.slotState(id, session.date, session.slot) : '';
    people.push({ uid: id, player, name: account && account !== '?' ? account : player?.nom || 'Joueur', answer });
  }
  const ref = state.nextSession?.briefRefs?.[session.questId];
  return { polls, session, group, sessions, people, pending: pendingRespondents(people, uid),
    mine: people.find(p => plan.sameUid(uid, p.uid)), shared: ref?.at && (isAdmin || ref.readers?.includes(uid)) };
}

function guest({ name, player, answer }) {
  const face = characterPortraitContent(player || {}, { fallbackText: name.slice(0, 1), fallbackTag: 'b' });
  return `<li><span class="guest-face">${face}</span><div><b>${esc(name)}</b>${player?.nom && player.nom !== name ? `<small>${esc(player.nom)}</small>` : ''}</div>
    <span class="guest-state" data-state="${esc(answer)}">${ATTENDANCE[answer] || 'En attente'}</span></li>`;
}

export function sessionsHtml(model, plan, view, ready) {
  const { session, sessions, people, pending, mine, group, polls, shared } = model;
  const mj = view.isMJ();
  const modeButton = (mode, label) => `<button type="button" class="meeting-link" data-a="mode" data-m="${mode}">${label} →</button>`;
  const survey = polls ? modeButton(mj ? 'plan' : 'mine', mj ? 'Voir les sondages' : 'Répondre aux sondages') : '';
  const home = '<button type="button" data-navigate="dashboard" class="meeting-link">Accueil</button>';
  if (!session) return `<div class="meeting-title"><h2>Prochaines séances</h2>${home}</div>
    <div class="meeting-card"><h3>Aucune séance confirmée</h3>
      <p>${mj ? 'Compare les disponibilités du groupe pour choisir une date.' : 'Indique tes disponibilités pour la prochaine partie.'}</p>
      ${survey || modeButton(mj ? 'plan' : 'mine', mj ? 'Planifier une séance' : 'Mes disponibilités')}</div>`;
  const date = x => view.cap(view.fI(x.date)) + ' · ' + agendaSessionTime(x).replace(':', ' h ');
  const key = esc(plan.keyOf(session));
  const ok = people.filter(p => p.answer === 'ok').length;
  const waiting = pending.length ? 'En attente de ' + view.names(pending.map(p => p.name)) + '.'
    : people.length ? 'Tout le monde a répondu.' : 'Aucun participant associé.';
  const reply = mj ? `<p>${ready ? esc(waiting) : 'Chargement des présences…'}</p>
    ${ready && pending.length ? `<button type="button" data-a="reminder" class="meeting-primary" data-key="${key}">Relancer</button>` : ''}`
    : mine ? `<p>Ta réponse pour cette séance</p><div class="meeting-options">${Object.entries(ATTENDANCE).map(([answer, label]) =>
      `<button type="button" data-a="attendance" data-key="${key}" data-v="${answer}" aria-pressed="${mine.answer === answer}" ${ready ? '' : 'disabled'}>${label}</button>`).join('')}</div>`
    : modeButton('mine', 'Mes disponibilités');
  const title = x => plan.group(x.questId)?.titre || x.questTitle || 'Séance';
  const picker = sessions.length > 1 ? `<nav class="meeting-index" aria-label="Séances confirmées">
    <strong>À venir <span>${sessions.length}</span></strong>
    ${sessions.map(x => `<button type="button" data-a="session-pick" data-key="${esc(plan.keyOf(x))}" aria-current="${x === session}">
      <time datetime="${esc(x.date)}">${esc(date(x))}</time>
      <b>${esc(title(x))}</b>
      ${plan.group(x.questId)?.mission ? `<small>${esc(plan.group(x.questId).mission)}</small>` : ''}
    </button>`).join('')}
    <select data-change="session" aria-label="Séance à afficher">${sessions.map(x =>
      `<option value="${esc(plan.keyOf(x))}" ${x === session ? 'selected' : ''}>${esc(date(x))} · ${esc(title(x))}</option>`).join('')}</select>
  </nav>` : '';
  return `<div class="meeting-layout">${picker}
    <article class="meeting-detail">
      <header class="meeting-head">
        ${group?.cover ? `<img src="${esc(group.cover)}" alt="">` : ''}
        <div>
          <time datetime="${esc(session.date)}">${esc(date(session))}</time>
          <h2>${esc(title(session))}</h2>
          ${group?.mission ? `<p>${esc([group.act, group.mission, group.lieu].filter(Boolean).join(' · '))}</p>` : ''}
        </div>
        <div class="meeting-actions">
          ${group?.missionId ? '<button type="button" class="meeting-link" data-a="mission" data-key="' + key + '">Voir la mission →</button>' : ''}
          ${mj || mine ? `<button type="button" data-a="ics" data-key="${key}">Calendrier (.ics)</button>` : ''}
        </div>
      </header>
      <div class="meeting-grid">
        <section class="meeting-card"><header><h3>Participants</h3>
          ${ready && people.length ? `<span>${ok} présence${ok > 1 ? 's' : ''} sur ${people.length}</span>` : ''}</header>
          ${people.length ? `<ul>${people.map(guest).join('')}</ul>` : '<p>Aucun participant associé à cette séance.</p>'}</section>
          <aside><div class="meeting-card"><h3>${mj ? 'Présences' : 'Disponibilité'}</h3>${reply}</div>
          ${shared ? `<div class="meeting-card"><h3>Point de reprise</h3><p>${esc(group?.mission || group?.titre || 'Séance précédente')}</p>
            <button type="button" class="meeting-link" data-a="brief" data-key="${key}">Résumé de la séance →</button></div>` : ''}
          ${survey}</aside>
      </div>
    </article>
  </div>`;
}
