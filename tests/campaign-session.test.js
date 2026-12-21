import test from 'node:test';
import assert from 'node:assert/strict';
import {
  agendaAccounts, briefGroupMembers,
  attendanceList, briefAudience, campaignMembers, pendingRespondents, playerScope, publishedBrief, sessionKey, withReminder,
} from '../assets/js/shared/campaign-session.js';
import { controlRelay, relaySelector } from '../assets/js/shared/control-relay.js';

const adventure = {
  players: ['a', 'b', 'c', 'd'], admins: ['gm'], accessList: ['a', 'b', 'gm'],
  memberProfiles: { a: { pseudo: 'Alice', previousUids: ['former'] }, b: { pseudo: 'Bob' } },
};
const chars = [
  { id: 'hero', uid: 'a', nom: 'Premier', controlDelegates: ['b'] },
  { id: 'second', uid: 'a' }, { id: 'third', uid: 'c' }, { id: 'fourth', uid: 'd' },
];
const group = { id: 'q', participants: [{ uid: 'former', charId: 'hero' }, { uid: 'a', charId: 'second' },
  { uid: 'b' }, { charId: 'third' }, { uid: 'd' }, { uid: 'deleted' }] };
const session = { questId: 'q', date: '2027-01-21', slot: 's', participantUids: ['a', 'b', 'c', 'd'] };
const members = campaignMembers(adventure, chars);

test('partage : les entrées et sorties restent distinctes de la liste déjà publiée', () => {
  const saved = { readers: ['a', 'unknown'] };
  const people = [members.get('b')];
  assert.deepEqual(briefAudience(saved, people, members), {
    added: ['Bob'], removed: ['Alice', 'Ancien membre'],
  });
  assert.deepEqual(saved.readers, ['a', 'unknown']);
  assert.deepEqual(briefAudience(null, people, members), { added: [], removed: [] });
});

test('campagne : une seule réponse par compte, même avec deux personnages et un ancien UID', () => {
  const docs = ['ok', 'maybe', 'no'].map((value, i) => ({
    id: ['former', 'b', 'c'][i], slots: { [session.date]: { s: value } },
  }));
  docs.push({ id: 'd', recurring: { thu: { s: 'ok' } } });
  const result = attendanceList(group, session, members, chars, docs);
  assert.deepEqual(result.map(p => p.answer), ['ok', 'maybe', 'no', '']);
  assert.deepEqual(pendingRespondents(result, 'gm').map(p => p.uid), ['d']);
  assert.deepEqual(pendingRespondents(result, 'd'), []);
});

test('accueil : invités de la séance pour les rappels, groupe actuel pour le partage du résumé', () => {
  const changed = { participants: [{ uid: 'former' }, { uid: 'a' }, { charId: 'fourth' }] };
  const plan = { ...session, participantUids: ['former', 'a', 'old-b', 'old-c', 'deleted'] };
  const accounts = agendaAccounts({ ...adventure, accountRelinks: { 'old-b': 'b', 'old-c': 'c' } });
  const docs = [
    { uid: 'old-b', updatedAt: 10, slots: { [session.date]: { s: 'ok' } } },
    { uid: 'b', updatedAt: 20, slots: { [session.date]: { s: 'no' } } },
    { uid: 'former', slots: { [session.date]: { s: 'ok' } } },
  ];
  const people = attendanceList(changed, plan, members, chars, docs, accounts);
  assert.deepEqual(people.map(p => [p.uid, p.answer]), [['a', 'ok'], ['b', 'no'], ['c', '']]);
  assert.deepEqual(pendingRespondents(people, 'gm').map(p => p.uid), ['c']);
  const readers = briefGroupMembers(changed, members, chars).map(p => p.uid);
  assert.deepEqual(readers, ['a', 'd']);
  assert.deepEqual(publishedBrief({ summary: 'Résumé', objective: 'Suite' }, readers, 1).readers, ['a', 'd']);
});

test('accueil : les anciennes séances sans liste d’invités se basent sur le groupe', () => {
  for (const participantUids of [undefined, []]) {
    const list = attendanceList(group, { ...session, participantUids }, members, chars);
    assert.deepEqual(list.map(m => m.uid), ['a', 'b', 'c', 'd']);
  }
});

test('relances : une invitation retirée juste avant l’envoi est exclue même si la date ne change pas', () => {
  const updated = { sessions: [{ ...session, participantUids: ['former', 'b'] }] };
  const owner = agendaAccounts(adventure).owner;
  const send = ids => withReminder(updated, session, ids, '2027-01-19', 100000, owner);
  assert.deepEqual(send(['a', 'd']).reminders[0].recipients, ['a']);
  assert.equal(send(['d']), null);
});

test('relances : cibler, dédupliquer et empêcher les renvois sur une séance déplacée', () => {
  const today = '2027-01-19';
  const agenda = { sessions: [session], cadence: { q: 7 }, reminders: [{ key: 'ancienne', at: 1 }] };
  const sent = withReminder(agenda, session, ['d', 'd'], today, 100000);
  assert.deepEqual(sent.reminders, [{ key: sessionKey(session), at: 100000, recipients: ['d'] }]);
  assert.deepEqual(sent.cadence, agenda.cadence);
  assert.equal(withReminder(sent, session, ['d'], today, 100100), null);
  assert.equal(withReminder(sent, session, ['d'], '2027-02-01', 200000), null);
  assert.equal(withReminder(sent, { ...session, slot: 'a' }, ['d'], today, 200000), null);
  assert.equal(withReminder(sent, session, [], today, 200000), null);
});

test('la projection pour un délégué ne reprend pas les accès MJ ni les séances étrangères', () => {
  const other = { id: 'outside', participants: [{ uid: 'c' }] };
  const scope = playerScope(members.get('b'), chars, [group, other], [
    session, { ...session, questId: other.id, participantUids: ['c'] },
  ]);
  assert.deepEqual(scope.controlled.map(c => c.nom), ['Premier']);
  assert.deepEqual(scope.joined, [group]);
  assert.deepEqual(scope.sessions, [session]);
});

test('point de reprise : seule la version explicitement partagée sort du poste MJ', () => {
  const draft = { summary: 'Résumé', objective: 'Suite', note: 'Privé', tasks: [{ text: 'Piège' }] };
  const shared = publishedBrief(draft, ['a', 'c', 'a'], 300);
  draft.summary = 'Correction confidentielle';
  assert.deepEqual(shared, { summary: 'Résumé', objective: 'Suite', readers: ['a', 'c'], at: 300 });
  assert.equal(publishedBrief(draft, [], 300), null);
  assert.equal(publishedBrief({ ...draft, summary: '   ' }, ['a'], 300), null);
});

test('contrôle : le relais n’accorde aucun droit et revient au propriétaire sans délégation valide', () => {
  const character = { ...chars[0], controlRelayUid: 'b' };
  const active = controlRelay(character, adventure, 'b');
  assert.equal(active.active.mine, true);
  assert.equal(active.active.label, 'Bob');
  assert.deepEqual(character.controlDelegates, ['b']);
  assert.equal(controlRelay({ ...character, controlDelegates: ['d'] }, adventure, 'b').active.uid, 'a');
  assert.equal(controlRelay({ ...character, controlDelegates: [] }, adventure, 'b'), null);
  const html = relaySelector(character, { memberProfiles: { b: { pseudo: '<img>' } } }, 'b');
  assert.doesNotMatch(html, /<img>/);
  assert.match(html, /&lt;img&gt;/);
});
