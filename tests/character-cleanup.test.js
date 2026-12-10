import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planCharacterCleanup } from '../assets/js/shared/character-cleanup-plan.js';
import { hideRemovedCharacterStats, planQuestCharacterCleanup, removedCharacterRefs, redactRemovedCharacterFromLog } from '../assets/js/shared/character-removal.js';

const name = 'Personnage supprimé';

test('la suppression retire les références structurées du personnage, sans enlever les autres participants', () => {
  const removed = { charId: 'gone', uid: 'shared-account' };
  const kept = { charId: 'stay', uid: 'shared-account' };
  const input = {
    characters: [{ id: 'gone' }, { id: 'stay', relations: [{ charId: 'gone' }, { npcId: 'npc' }] }],
    players: [{ id: 'presentation', charId: 'gone' }],
    characterMedia: [{ id: 'gone--main', charId: 'gone' }, { id: 'gone--alt', charId: 'gone' }],
    bioPage: {}, portraits: {},
    quests: [{ id: 'q1', participants: [removed, kept] }, { id: 'unaffected', participants: [kept] }],
    story: [{ id: 's1', groupes: [{ membres: ['gone', 'stay'], participants: [removed, kept] }] }],
    npc_affinites: [{ id: 'opinion', charId: 'gone' }],
    achievements: [{ id: 'a1', contributeurs: ['gone', 'stay'] }],
    achievements_secret: [{ id: 'a2', by: ['gone', 'stay'] }],
    bastionInvestments: [{ id: 'gold', charId: 'gone', charName: 'Odile', amount: 27 }],
    bastion: [{ id: 'main', or: 391, fondateurs: [removed, kept], historique: [{ distributions: [removed, kept] }] }],
    wall: [{ id: 'post', charId: 'gone', text: 'Récit partagé', reactions: { stay: {} } }],
    tokens: [{ id: 't1' }, { id: 't2' }],
    summons: [{ id: 'summon' }, { id: 't2' }],
    session: { combat: { activeTokenId: 't1', turnOrders: { scene: ['t1', 'other', 'summon'], otherScene: ['other2'] } } },
    loot: { voteClaims: { 'claim:gone': removed, 'claim:stay': kept }, loot: [{ id: 'item' }] },
    stats: { chars: { gone: {}, stay: {} } },
    statsRollups: { scopes: { '*': { byCharacter: { gone: { attacks: 3 }, stay: { attacks: 7 } } } } },
    mvp: { overrides: { 'mission:1': 'gone', 'mission:2': 'stay' } },
  };
  const original = structuredClone(input);
  const deleteValue = Symbol('delete field');
  const changes = planCharacterCleanup('gone', input, { portraitsId: 'gone', deleteValue });
  const op = (col, id) => changes.find(x => x.col === col && x.id === id);
  assert.deepEqual(input, original);
  assert.deepEqual(op('quests', 'q1').data.participants, [kept]);
  assert.deepEqual(op('story', 's1').data.groupes, [{ membres: ['stay'], participants: [kept] }]);
  assert.deepEqual(op('characters', 'stay').data.relations, [{ npcId: 'npc' }]);
  assert.equal(op('quests', 'unaffected'), undefined);
  assert.deepEqual(op('achievements_secret', 'a2').data.by, ['stay']);
  assert.deepEqual(op('achievements', 'a1').data.contributeurs, ['stay']);
  assert.equal(op('characterMedia', 'gone--alt').type, 'delete');
  assert.equal(op('characterPages', 'gone').type, 'delete');
  assert.equal(op('characterPortraits', 'gone').type, 'delete');
  assert.equal(op('players', 'presentation').type, 'delete');
  assert.equal(op('npc_affinites', 'opinion').type, 'delete');
  assert.equal(op('bastion', 'main').data.or, undefined);
  assert.deepEqual(op('bastionInvestments', 'gold').data, { charId: '', charName: name });
  assert.deepEqual(op('bastionAnnonces', 'post').data, { charId: '', charName: name, charImage: '' });
  assert.deepEqual(op('vtt', 'session').data.combat, { turnOrders: { scene: ['other'] }, activeTokenId: null });
  assert.deepEqual(op('vtt', 'loot').data, { voteClaims: { 'claim:gone': null } });
  assert.equal(changes.filter(x => x.col === 'vttTokens').length, 3);
  assert.deepEqual(op('stats', 'main').data, { 'chars.gone': deleteValue, 'removedCharacters.gone': true });
  assert.deepEqual(op('statsRollups', 'main').data.scopes['*'].byCharacter, { stay: { attacks: 7 } });
  assert.deepEqual(op('settings', 'mvpOverrides').data, { overrides: { 'mission:2': 'stay' } });
  assert.deepEqual(changes.at(-1), { col: 'characters', id: 'gone', type: 'delete' });
});

test('une meilleure offre engagée bloque la suppression au lieu de perdre l’or de l’enchère', () => {
  const listing = {
    id: 'sale', type: 'offre', status: 'active', charId: 'stay',
    listing: { items: [{ nom: 'Objet' }], sellerCharId: 'stay', bid: { charId: 'gone', amount: 70 } },
  };
  assert.throws(() => planCharacterCleanup('gone', { bids: [listing] }), /enchère en cours/);
  assert.throws(() => planCharacterCleanup('stay', { legacyWall: { items: [listing] } }), /enchère en cours/);
});

test('réparer les groupes retire la fiche absente, pas le groupe ni un autre personnage du même compte', () => {
  const kept = { charId: 'live', uid: 'shared', nom: 'Même nom' };
  const existing = { uid: 'shared', nom: 'Inscription sans fiche' };
  const group = { nom: 'Équipe', membres: ['gone', 'live'], reussite: 80 };
  assert.deepEqual(planQuestCharacterCleanup(['gone'], {
    quests: [
      { id: 'group', participants: [{ charId: 'gone', uid: 'shared', nom: 'Même nom' }, kept, existing] },
      { id: 'solo', participants: ['gone'], bilan: 'Terminé' },
      { id: 'unaffected', participants: [{ charId: 'still-here', uid: 'gone' }] },
    ],
    story: [{ id: 'mission', participants: [{ id: 'gone' }, { id: 'live' }], groupes: [null, group] }],
  }), [
    { type: 'update', col: 'quests', id: 'group', data: { participants: [kept, existing] } },
    { type: 'update', col: 'quests', id: 'solo', data: { participants: [] } },
    { type: 'update', col: 'story', id: 'mission', data: { participants: [{ id: 'live' }], groupes: [null, { ...group, membres: ['live'] }] } },
  ]);
});

test('le départ nettoie les participations au même commit que les fiches du compte', async () => {
  const source = readFileSync(new URL('../assets/js/data/firestore.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function deleteAdventureCharactersAndQuestLinks(');
  const end = source.indexOf('async function _commitAdventureCleanupBatch(', start);
  const factory = new Function('readAdventureCleanupRecords', 'planQuestCharacterCleanup', '_commitAdventureCleanupBatch',
    `${source.slice(start, end)}\nreturn deleteAdventureCharactersAndQuestLinks;`);
  const reads = [], batches = [];
  const kept = { charId: 'other', uid: 'member' };
  const remove = factory(async (...args) => {
    reads.push(args);
    return [{ id: 'group', participants: [kept, { charId: 'one' }, { charId: 'two' }] }];
  }, planQuestCharacterCleanup, async (...args) => { batches.push(args); });
  await remove('adventure', ['one', 'two']);
  assert.deepEqual(reads, [['adventure', 'quests']]);
  assert.deepEqual(batches[0].slice(0, 2), ['adventure', [
    { type: 'update', col: 'quests', id: 'group', data: { participants: [kept] } },
    { type: 'delete', col: 'characters', id: 'one' },
    { type: 'delete', col: 'characters', id: 'two' },
  ]]);
  assert.equal(batches.length, 1);
  const denied = factory(async () => { throw new Error('Données indisponibles'); }, planQuestCharacterCleanup, () => assert.fail('Aucune fiche ne doit être supprimée'));
  await assert.rejects(denied('adventure', ['one']), /indisponibles/);
});

test('la réparation ciblée de la Console MJ confirme l’absence sur le serveur avant toute écriture', async () => {
  const source = readFileSync(new URL('../assets/js/features/admin-console.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function _adminRepairQuestParticipants(');
  const end = source.indexOf('async function _adminRepairVttData(', start);
  const factory = new Function('STATE', 'getCurrentAdventureId', 'confirmModal', 'readAdventureCleanupRecords', 'planQuestCharacterCleanup',
    'commitAdventureCleanup', 'showNotif', 'notifySaveError', `${source.slice(start, end)}\nreturn _adminRepairQuestParticipants;`);
  const reads = [], batches = [];
  let exists = true;
  const repair = factory({ isAdmin: true, adventure: { id: 'adv' } }, () => 'adv', async () => true,
    async (advId, col, { id } = {}) => {
      reads.push([advId, col, id]);
      if (col === 'characters') return exists ? { id } : null;
      if (col === 'quests') return [{ id: 'q1', participants: [{ charId: 'gone' }, { charId: 'stay' }] }];
      return [{ id: 'm1', participants: [{ id: 'gone' }] }];
    }, planQuestCharacterCleanup, async (_adv, changes) => { batches.push(changes); }, () => {}, error => assert.fail(error.message));
  await repair('gone');
  assert.deepEqual(reads, [['adv', 'characters', 'gone']]);
  assert.equal(batches.length, 0);
  exists = false;
  await repair('gone');
  assert.deepEqual(batches, [[
    { type: 'update', col: 'quests', id: 'q1', data: { participants: [{ charId: 'stay' }] } },
    { type: 'update', col: 'story', id: 'm1', data: { participants: [] } },
  ]]);
});

test('une cible supprimée ne s’affiche plus dans le journal VTT, sans effacer le jet du reste du groupe', () => {
  const refs = removedCharacterRefs({ gone: ['old-token'] });
  const unchanged = { characterId: 'stay', tokenId: 't2', name: 'Isolde', dmgTotal: 7 };
  const log = { type: 'attack-multi', attackerName: 'Ennemi', targets: [
    { tokenId: 'old-token', name: 'Odile', targetImage: 'portrait.png', dmgTotal: 3 }, unchanged,
  ], undo: { chars: {} } };
  const redacted = redactRemovedCharacterFromLog(log, refs);
  assert.equal(redacted.targets[0].name, name);
  assert.equal(redacted.targets[0].targetImage, null);
  assert.equal(redacted.targets[1], unchanged);
  assert.equal(redacted.attackerName, 'Ennemi');
  assert.equal(redacted.undo, null);
  const roll = { type: 'dice-free', characterId: 'gone', characterName: 'Odile', characterImage: 'portrait.png' };
  assert.equal(redactRemovedCharacterFromLog(roll, refs).characterName, name);
  assert.equal(redactRemovedCharacterFromLog(roll, refs).characterImage, null);
  assert.equal(redactRemovedCharacterFromLog(unchanged, refs), unchanged);
});

test('un ancien tampon de statistiques ne rend pas le personnage supprimé visible à nouveau', () => {
  const stats = { chars: { gone: { name: 'Odile' }, stay: { name: 'Isolde' } }, removedCharacters: { gone: true } };
  assert.deepEqual(hideRemovedCharacterStats(stats).chars, { stay: { name: 'Isolde' } });
  assert.ok(stats.chars.gone);
});

test('les suppressions et mises à jour sont envoyées dans un seul commit', () => {
  const firestore = readFileSync(new URL('../assets/js/data/firestore.js', import.meta.url), 'utf8');
  const fn = firestore.slice(firestore.indexOf('export async function commitAdventureCleanup'), firestore.indexOf('export async function updateInAdventureCol'));
  assert.match(fn, /changes\.length > 500/);
  assert.equal(fn.match(/batch\.commit\(\)/g)?.length, 1);
  assert.match(fn, /batch\.delete\(ref\)/);
  assert.match(fn, /await batch\.commit\(\)[\s\S]*?_cachePatchDelete/);
});

test('si une collection liée ne peut pas être vérifiée, la fiche n’est pas supprimée', async () => {
  const source = readFileSync(new URL('../assets/js/shared/character-cleanup.js', import.meta.url), 'utf8');
  const factory = new Function(
    'getCurrentAdventureId', 'STATE', 'hasAdventurePremiumAccess', 'characterPortraitsId', 'readAdventureCleanupRecords',
    'flushStats', 'commitAdventureCleanup', 'planCharacterCleanup', `
      ${source.replace(/^import .+$/gm, '').replace(/^export /gm, '')}
      return purgeAdventureCharacter;
    `,
  );
  const action = factory(
    () => 'campaign', { isAdmin: true, adventure: { id: 'campaign' } }, () => true, id => id,
    async (_adventure, collection) => {
      if (collection === 'characterMedia') throw new Error('Lecture refusée');
      return [];
    },
    async () => true,
    () => assert.fail('Aucune écriture ne doit partir'),
    () => assert.fail('Un plan incomplet ne doit pas être utilisé'),
  );
  await assert.rejects(action('hero'), /Lecture refusée/);
});
