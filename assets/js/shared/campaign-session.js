// Données du centre de campagne. Aucune écriture ni dépendance au rôle global.
import { agendaSessionsFromDoc, confirmedAgendaSessions, isAgendaSessionConfirmed, isAgendaSessionUpcoming } from './agenda-sessions.js';
import { localDayKey } from './format.js';
import { plural } from './html.js';

export const ATTENDANCE = { ok: 'Présent', maybe: 'Incertain', no: 'Absent' };
export const sessionKey = session => [session?.questId || '', session?.date || '', session?.slot || ''].join('|');

// Une présence est une réponse de compte, pas un décompte de pions.
// Les alias et les joueurs qui ont deux fiches ne doivent pas gonfler le total.
export function invitationNote(roster, people, sameUid = (a,b) => a === b) {
  const cast = new Map();
  for (const p of roster || []) {
    if (!p) continue;
    const id = p.charId || p.characterId;
    if (!id && p.uid && [...cast.values()].some(other => sameUid(other.uid,p.uid))) continue;
    cast.set(id ? 'c:' + id : 'p:' + cast.size, p);
  }
  if (!cast.size) return '';
  const seen = new Set();
  let outside = 0, unlinked = 0;
  for (const p of cast.values()) {
    if (!p.uid) { unlinked++; continue; }
    const guest = people.find(g => sameUid(g.uid, p.uid));
    if (guest) seen.add(guest.uid);
    else outside++;
  }
  const shared = cast.size - outside - unlinked > seen.size;
  if (!outside && !unlinked && !shared && people.length === seen.size) return '';
  return [
    plural(cast.size,'personnage') + ' dans le groupe',
    outside && plural(outside,'non invité'),
    unlinked && plural(unlinked,'sans compte lié','sans compte lié'),
    shared && 'Une réponse par joueur, même avec plusieurs personnages',
    people.length > seen.size && plural(people.length - seen.size,'invité hors groupe','invités hors groupe'),
  ].filter(Boolean).join(' · ');
}

export function sessionRoute(session) {
  return session?.questId ? ['seances', session.questId, session.date, session.slot].join('/') : 'seances';
}
export function sessionSelection(sub) {
  const [mode, group, date, slot] = String(sub || '').split('/');
  return mode === 'seances' && group && date && slot ? [group, date, slot].join('|') : '';
}
export const planningRoute = groupId => groupId ? 'planning/' + groupId : 'planning';
export const planningSelection = sub => /^planning\/([\w.:-]+)$/.exec(String(sub || ''))?.[1] || '';
export function preparationRoute(session) {
  return session?.date && session.slot
    ? ['preparation', session.questId || '-', session.date, session.slot].join('/')
    : 'preparation';
}
export function preparationSelection(sub) {
  const [mode, group, date, slot] = String(sub || '').split('/');
  return mode === 'preparation' && group && date && slot
    ? sessionKey({ questId:group === '-' ? '' : group, date, slot }) : '';
}

// Les séances sont déjà triées et limitées au périmètre du compte par l'accueil.
// Une journée peut porter plusieurs groupes ou plusieurs créneaux d'un même groupe.
export function campaignCalendar(sessions, date, offset = 0) {
  const first = new Date(date.getFullYear(), date.getMonth() + offset, 1);
  const end = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const skip = (first.getDay() + 6) % 7;
  const byDay = new Map();
  for (const session of sessions) {
    if (!byDay.has(session.date)) byDay.set(session.date, []);
    byDay.get(session.date).push(session);
  }
  const days = Array.from({ length: end }, (_, i) => {
    const value = new Date(first.getFullYear(), first.getMonth(), i + 1);
    const key = localDayKey(value);
    return { day: i + 1, key, sessions: byDay.get(key) || [] };
  });
  return { first, skip, days };
}

export function campaignChoices(groups, sessions) {
  const scheduled = new Set(sessions.map(s => s.questId));
  return [
    ...sessions.map(session => ({
      value: sessionKey(session), session,
      group: groups.find(g => g.id === session.questId),
    })),
    ...groups.filter(g => !scheduled.has(g.id)).map(group => ({ value: 'g:' + group.id, group })),
  ];
}

export function campaignMembers(adventure = {}, chars = []) {
  const members = new Map();
  const profiles = adventure.memberProfiles || {};
  const ids = [...new Set([...(adventure.players || []), ...(adventure.admins || []), ...(adventure.accessList || [])])];
  for (const uid of ids) {
    if (!uid) continue;
    const profile = profiles[uid] || {};
    const aliases = [uid, ...(Array.isArray(profile.previousUids) ? profile.previousUids : []),
      ...(Array.isArray(profile.uidAliases) ? profile.uidAliases : [])].filter(Boolean);
    const owned = chars.find(c => aliases.includes(c.uid));
    const name = profile.pseudo || profile.displayName || owned?.nom || 'Joueur';
    members.set(uid, { uid, name, aliases });
  }
  return members;
}

// Les invitations et les réponses peuvent dater d'avant un rattachement de
// compte. Seuls des liens explicites et non ambigus permettent de les réunir.
// Cet index ne donne aucun droit de lecture ou de publication.
export function agendaAccounts(adventure = {}, uid = '', profile = {}) {
  const members = campaignMembers(adventure);
  if (uid && !members.has(uid)) members.set(uid, { uid, aliases:[uid] });
  return accountIndex(members, adventure.accountRelinks, uid, profile);
}

function accountIndex(members, relinks, uid, profile) {
  const owners = new Map(), aliases = new Map();
  function claim(old, current) {
    if (typeof old !== 'string' || !old || members.has(old) || !members.has(current)) return;
    owners.set(old, owners.has(old) && owners.get(old) !== current ? null : current);
  }
  for (const member of members.values()) {
    aliases.set(member.uid, [member.uid]);
    for (const id of member.aliases) claim(id, member.uid);
  }
  for (const [old, current] of Object.entries(relinks || {})) claim(old, current);
  for (const list of [profile?.previousUids, profile?.uidAliases]) {
    if (Array.isArray(list)) for (const old of list) claim(old, uid);
  }
  for (const [old, current] of owners) if (current) aliases.get(current).push(old);
  const owner = id => owners.get(id) || id;
  return { owner, aliases: id => aliases.get(owner(id)) || [id] };
}

// Un document représente la grille complète : ne jamais ressusciter une
// réponse effacée en fusionnant les anciennes cases une par une.
export function agendaAvailabilityByAccount(docs, accounts) {
  const result = new Map();
  const stamp = doc => Number(doc.updatedAt?.toMillis?.() ?? doc.updatedAt) || 0;
  for (const doc of docs) {
    const uid = doc?.uid || doc?.id;
    if (!uid) continue;
    const current = accounts.owner(uid);
    const prev = result.get(current);
    if (!prev || stamp(doc) > stamp(prev) || (stamp(doc) === stamp(prev) && uid === current)) result.set(current, doc);
  }
  return result;
}

// Ne jamais emprunter les droits étendus du MJ dans la simulation.
export function playerScope(member, chars, groups, sessions) {
  const aliases = new Set(member?.aliases || []);
  const controlled = chars.filter(c => aliases.has(c.uid) || c.controlDelegates?.some?.(uid => aliases.has(uid)));
  const ids = new Set(controlled.map(c => c.id).filter(Boolean));
  const joined = groups.filter(g => g.participants.some(p => aliases.has(p.uid) || ids.has(p.charId)));
  return {
    controlled, joined,
    sessions: sessions.filter(s => s.participantUids?.some(uid => aliases.has(uid)) || joined.some(g => g.id === s.questId)),
  };
}

function groupUids(group, chars) {
  return (group?.participants || []).filter(Boolean).map(p => p.uid || chars.find(c => c.id === (p.charId || p.characterId))?.uid);
}

// Le partage du résumé reste lié au groupe actuel, jamais aux invitations
// d'une séance ni aux alias supplémentaires de l'agenda.
export function briefGroupMembers(group, members, chars) {
  const aliases = new Map();
  for (const member of members.values()) {
    for (const alias of member.aliases) if (!members.has(alias)) aliases.set(alias, member);
    aliases.set(member.uid, member);
  }
  return [...new Set(groupUids(group, chars).map(uid => aliases.get(uid)).filter(Boolean))];
}

export function attendanceList(group, session, members, chars, docs = [], accounts = accountIndex(members)) {
  const invited = session?.participantUids;
  const ids = Array.isArray(invited) && invited.length ? invited : groupUids(group, chars);
  const answers = agendaAvailabilityByAccount(docs, accounts);
  const people = [];
  for (const uid of new Set(ids.map(accounts.owner))) {
    const member = members.get(uid);
    if (!member) continue;
    // Une semaine type n'est pas une confirmation explicite pour cette séance.
    const value = answers.get(uid)?.slots?.[session?.date]?.[session?.slot];
    people.push({ ...member, aliases: accounts.aliases(uid), answer: Object.hasOwn(ATTENDANCE, value) ? value : '' });
  }
  return people;
}

export function pendingRespondents(people, self) {
  return people.filter(person => !person.answer && person.uid !== self);
}

// Un changement de groupe ne republiant jamais de texte à lui seul, distinguer
// l'audience effectivement enregistrée de celle du prochain partage explicite.
export function briefAudience(brief, people, members) {
  const saved = new Set(Array.isArray(brief?.readers) ? brief.readers : []);
  const next = new Set(people.map(person => person.uid));
  return {
    added: brief ? people.filter(person => !saved.has(person.uid)).map(person => person.name) : [],
    removed: [...saved].filter(uid => !next.has(uid)).map(uid => members.get(uid)?.name || 'Ancien membre'),
  };
}

// Une seule relance pour toutes les dates d'un sondage. La signature
// change si les dates sont modifiées ou si ce sondage est clos.
export function pollReminders(doc, today) {
  const polls = new Map();
  for (const x of agendaSessionsFromDoc(doc)) {
    if (isAgendaSessionConfirmed(x) || !x.questId || !x.date || x.date < today) continue;
    if (!polls.has(x.questId)) polls.set(x.questId, []);
    polls.get(x.questId).push(x);
  }
  return new Map(Array.from(polls, ([id, dates]) => [
    'poll:' + JSON.stringify([id, dates.map(x => x.date + ':' + x.slot).sort()]), dates,
  ]));
}
export function withReminder(doc, session, recipients, today, now, owner = id => id) {
  return appendReminder(doc, { session, owner }, recipients, today, now);
}

export function withPollReminder(doc, groupId, recipients, today, now) {
  return appendReminder(doc, { groupId }, recipients, today, now);
}

function appendReminder(doc, { session, owner, groupId }, recipients, today, now) {
  const polls = pollReminders(doc, today);
  const sessions = confirmedAgendaSessions(doc).filter(s => isAgendaSessionUpcoming(s, today));
  const current = new Set(sessions.map(sessionKey));
  for (const id of polls.keys()) current.add(id);
  const key = session ? sessionKey(session) : [...polls].find(([, dates]) => dates[0].questId === groupId)?.[0];
  // La liste peut avoir changé depuis le clic sans changer la date ni la clé.
  const invited = session && sessions.find(s => sessionKey(s) === key)?.participantUids;
  if (Array.isArray(invited) && invited.length) {
    const allowed = new Set(invited.map(owner));
    recipients = recipients.filter(id => allowed.has(id));
  }
  if (!current.has(key) || !recipients.length) return null;
  const reminders = (Array.isArray(doc.reminders) ? doc.reminders : []).filter(r => current.has(r?.key));
  if (reminders.some(r => r.key === key && now - r.at < 60_000)) return null;
  return { ...doc, reminders: [...reminders.filter(r => r.key !== key),
    { key, at: now, recipients: [...new Set(recipients)] }] };
}

export function publishedBrief(draft, readers, at) {
  const summary = String(draft?.summary || '').trim().slice(0, 4000);
  const objective = String(draft?.objective || '').trim().slice(0, 240);
  if (!summary || !objective || !readers.length) return null;
  // Liste blanche : ni scène de départ, ni notes privées, ni tâches.
  return { summary, objective, readers: [...new Set(readers)], at };
}
