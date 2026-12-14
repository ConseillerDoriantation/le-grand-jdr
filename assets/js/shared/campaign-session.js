// Données du centre de campagne. Aucune écriture ni dépendance au rôle global.
import { confirmedAgendaSessions, isAgendaSessionUpcoming } from './agenda-sessions.js';
import { localDayKey } from './format.js';

export const ATTENDANCE = { ok: 'Présent', no: 'Absent', maybe: 'Incertain' };
export const sessionKey = session => [session?.questId || '', session?.date || '', session?.slot || ''].join('|');

export function sessionRoute(session) {
  return session?.questId ? ['seances', session.questId, session.date, session.slot].join('/') : 'seances';
}
export function sessionSelection(sub) {
  const [mode, group, date, slot] = String(sub || '').split('/');
  return mode === 'seances' && group && date && slot ? [group, date, slot].join('|') : '';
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

export function attendanceList(group, session, members, chars, docs = []) {
  const aliases = new Map();
  for (const member of members.values()) {
    for (const alias of member.aliases) if (!members.has(alias)) aliases.set(alias, member);
    aliases.set(member.uid, member);
  }
  const people = new Map();
  const add = uid => {
    const member = aliases.get(uid);
    if (!member || people.has(member.uid)) return;
    // Une semaine type n'est pas une confirmation explicite pour cette séance.
    const answers = docs.filter(doc => member.aliases.includes(doc.uid || doc.id))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const value = answers[0]?.slots?.[session?.date]?.[session?.slot];
    people.set(member.uid, { ...member, answer: Object.hasOwn(ATTENDANCE, value) ? value : '' });
  };
  if (group) {
    for (const p of group.participants) add(p.uid || chars.find(c => c.id === p.charId)?.uid);
  } else {
    for (const uid of session?.participantUids || []) add(uid);
  }
  return [...people.values()];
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

// Une seule relance par créneau, purgée dès que celui-ci est passé ou déplacé.
export function withReminder(doc, session, recipients, today, now) {
  const current = new Set(confirmedAgendaSessions(doc).filter(s => isAgendaSessionUpcoming(s, today)).map(sessionKey));
  const key = sessionKey(session);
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
