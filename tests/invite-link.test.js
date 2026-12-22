import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { activeInviteLink, inviteLinkUrl, newInviteToken, parseInviteHash } from '../assets/js/core/invite-link.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const rules = read('docs/firestore-rules.md');
const joinRule = rules.slice(rules.indexOf('function isInviteLinkJoin'), rules.indexOf('// Self-heal du profil dénormalisé'));

test('un lien créé par le MJ se relit tel quel, sous-dossier GitHub Pages compris', () => {
  const token = newInviteToken();
  const url = new URL(inviteLinkUrl('adv_123', token, 'https://exemple.test/le-grand-jdr/?x=1#vtt'));
  assert.equal(url.origin + url.pathname + url.search, 'https://exemple.test/le-grand-jdr/');
  assert.deepEqual(parseInviteHash(url.hash), { adventureId: 'adv_123', token });
  assert.notEqual(newInviteToken(), token);
});

test('un hash de page ou un lien abîmé n est pas pris pour une invitation', () => {
  for (const hash of ['', '#dashboard', '#vtt', '#rejoindre/adv_1', '#rejoindre/adv_1/court', `#rejoindre/a/b/${'a'.repeat(32)}`, `#rejoindre/adv/${'z'.repeat(32)}`]) {
    assert.equal(parseInviteHash(hash), null, hash);
  }
});

test('un lien dépassé ou absent n est plus présenté au MJ', () => {
  const link = until => ({ inviteLink: { token: 't', expiresAt: { toMillis: () => until } } });
  assert.deepEqual(activeInviteLink(link(2000), 1000), { token: 't', until: 2000 });
  assert.equal(activeInviteLink(link(1000), 1000), null);
  assert.equal(activeInviteLink({}, 1000), null);
  assert.equal(activeInviteLink({ inviteLink: null }, 1000), null);
});

test('la règle exige le jeton, la date, et borne l écriture au joueur lui-même', () => {
  assert.match(joinRule, new RegExp(`size\\(\\) == ${newInviteToken().length} `));
  assert.match(joinRule, /link\.expiresAt > request\.time/);
  assert.match(joinRule, /me\.get\("invite", ""\) == link\.token/);
  assert.match(joinRule, /affectedKeys\(\)\.hasOnly\(\["accessList", "players", "memberProfiles"\]\)/);
  assert.match(joinRule, /after\.accessList\.size\(\) == before\.accessList\.size\(\) \+ 1/);
  assert.match(joinRule, /difference\(before\.players\.toSet\(\)\)\.hasOnly\(\[request\.auth\.uid\]\)/);
  assert.match(rules, /isInviteLinkJoin\(resource\.data, request\.resource\.data\) \|\|/);
});

test('rejoindre n écrit que les champs admis, et retirer un joueur coupe le lien', () => {
  const adventure = read('assets/js/core/adventure.js');
  const join = adventure.slice(adventure.indexOf('export async function joinByInviteLink'), adventure.indexOf('export async function declineInvitation'));
  const written = [...join.slice(join.indexOf('updateDoc(ref, {'), join.indexOf('});')).matchAll(/^\s{4}\[?`?(\w+)/gm)].map(m => m[1]);
  assert.deepEqual(written, ['accessList', 'players', 'memberProfiles']);
  const remove = adventure.slice(adventure.indexOf('export async function removePlayerFromAdventure'), adventure.indexOf('export async function loadMyCharacters'));
  assert.match(remove, /inviteLink: deleteField\(\)/);
});
