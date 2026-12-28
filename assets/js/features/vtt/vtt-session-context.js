// Le repère du MJ s'appuie sur le carnet et les données de l'accueil.
// Pas d'écoute supplémentaire des quêtes, des missions ou des présences.
import { STATE } from '../../core/state.js';
import { getCachedCollection, getCachedDocData } from '../../data/firestore.js';
import { localDayKey } from '../../shared/format.js';
import { isAgendaSessionUpcoming } from '../../shared/agenda-sessions.js';
import { activeGroupsFromSources, compactDashboardSessions, isUsableSummary } from '../../shared/dashboard-summary.js';
import { prepChoice, prepScope, tablePrepKey } from '../../shared/campaign-prep.js';
import { agendaAccounts, attendanceList, campaignChoices, campaignMembers, sessionKey } from '../../shared/campaign-session.js';
import { dashboardAvailability } from '../../shared/global-qol.js';
import { expectedParty, preparationForStart, sessionLink, tableAttendance } from '../../shared/table-session.js';
import { VS } from './vtt-state.js';

export function tableSessionOptions() {
  const quests = getCachedCollection('quests');
  const story = getCachedCollection('story');
  const agenda = getCachedDocData('agenda_session','next');
  const cached = getCachedDocData('settings','dashboardSummary');
  const summary = isUsableSummary(cached) ? cached : null;
  const groups = quests ? activeGroupsFromSources(story, quests) : summary?.groups || [];
  const sessions = agenda ? compactDashboardSessions(agenda, quests) : summary?.sessions || [];
  const today = localDayKey();
  // Après minuit, conserver le créneau du direct avec ses propres invités,
  // même si le groupe a déjà une prochaine date.
  const activeKey = VS.session?.live && VS.session.sessionContext?.agendaKey;
  return campaignChoices(groups, sessions.filter(s => isAgendaSessionUpcoming(s, today) || sessionKey(s) === activeKey))
    .map(choice => ({ ...choice, ...prepChoice(choice) }));
}

export function selectedTableSession(choices = tableSessionOptions(), key = tablePrepKey(prepScope(STATE.adventure?.id, STATE.user?.uid))) {
  const live = VS.session?.live;
  const fixed = live && sessionLink(VS.session.sessionContext);
  if (live) {
    if (!fixed) return null;
    const option = choices.find(c => c.key === 'prep:' + (fixed.agendaKey || fixed.groupId));
    return { ...option, key:fixed.agendaKey ? 'prep:' + fixed.agendaKey : 'prep:' + fixed.groupId, link:fixed };
  }
  const current = preparationForStart(choices, key, localDayKey());
  if (!current) return null;
  const { group, session } = current;
  return { ...current, link:sessionLink({
    missionId:group?.missionId, mission:group?.missionTitle,
    groupId:group?.id, group:group?.title, agendaKey:session ? sessionKey(session) : '',
  }) };
}

export function currentTableParty(choice) {
  const chars = Object.values(VS.characters || {});
  const accounts = agendaAccounts(STATE.adventure, STATE.user?.uid, STATE.profile);
  const people = attendanceList(choice.group, choice.session, campaignMembers(STATE.adventure, chars),
    chars, dashboardAvailability() || [], accounts);
  const crew = expectedParty(choice.group, choice.session, people, chars, accounts);
  return tableAttendance(crew, Object.values(VS.tokens).map(t => t.data).filter(Boolean), VS.activePage?.id);
}

export function refreshTableSessionBadge() {
  const button = document.getElementById('vtt-session-group');
  if (!button || !STATE.isAdmin) return;
  const selected = selectedTableSession();
  const link = selected?.link;
  const label = link?.group || (VS.session?.live ? 'Sans groupe' : 'Groupe');
  const title = link ? [link.group, link.mission, selected.when].filter(Boolean).join(' · ')
    : 'Séance libre · Choisir une préparation';
  if (button.textContent !== label) button.textContent = label;
  if (button.title !== title) {
    button.title = title;
    button.setAttribute('aria-label', 'Préparation : ' + title);
  }
  button.classList.toggle('has-group', !!link);
}
