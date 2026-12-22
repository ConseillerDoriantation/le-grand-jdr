import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { plural } from '../assets/js/shared/html.js';
import * as access from '../assets/js/shared/bastion-access.js';
import * as quests from '../assets/js/shared/bastion-quests.js';
import { bastionWallSeenKey } from '../assets/js/shared/bastion-wall.js';
import { bastionActivity } from '../assets/js/shared/bastion-activity.js';
import { reactionName, reactionPeopleHtml, wallReactionGroups } from '../assets/js/shared/reaction-people.js';

// Monte un abonnement de session avec les mêmes callbacks que la page.
// Aucune connexion au projet Firebase et aucun délai réel.
const src = readFileSync(new URL('../assets/js/shared/bastion-signal.js', import.meta.url), 'utf8')
  .replace(/^import\s+[\s\S]*?from '.*?';\r?\n/gm, '').replace(/^export /gm, '');

function session({ privateMode = false, enabled = true } = {}) {
  const STATE = { user: { uid: 'joueur' }, adventure: { id: 'ouest' }, isAdmin: false };
  const writes = [], keys = new Map(), subs = new Map();
  const dot = () => ({ setAttribute(key, value) { this[key] = value; } });
  const dots = [dot(), dot()];
  const subscribeDoc = (col, id, callback) => {
    const path = col + '/' + id;
    subs.set(path, callback);
    return () => subs.delete(path);
  };
  const api = runInNewContext(src + '\n({ initBastionWallSignal, markBastionRead, chooseBastion, bastionQuestState, bastionWallReadThrough, touchBastionWallActivity, bastionWallHasUnread, rememberBastionNews, recentBastionNews })', {
    STATE, ...access, ...quests, plural, bastionWallSeenKey,
    document: Object.assign(new EventTarget(), { querySelectorAll: selector => selector === '.bastion-nav-dot' ? dots : [] }),
    CustomEvent, Date: { now: () => 100 },
    localStorage: { getItem: key => keys.get(key), setItem: (key, value) => keys.set(key, value) },
    lsJson: { get: (key, fallback) => keys.get(key) ?? fallback, set: (key, value) => !privateMode && keys.set(key, value) },
    isFeatureEnabled: () => enabled,
    subscribeDoc, subscribeCollection: () => () => {}, subscribeWhereEquals: () => () => {},
    saveDoc: async (col, id, data) => writes.push([col, id, JSON.parse(JSON.stringify(data))]),
    bastionRoomProjects: () => [{ roomSlug: 'forge' }],
  });
  const receive = (key, data) => subs.get(key)(data);
  const load = (bastionQuests = [], id = 'main') => receive('bastion/' + id, { nom: id, bastionQuests });
  api.initBastionWallSignal();
  if (enabled) receive('bastionDirectory/main', null);
  return { ...api, STATE, dots, writes, load, receive, subs };
}

test('Bastion : les chantiers permanents, les archives et sa propre publication ne sont pas des alertes', async () => {
  const s = session();
  s.load([{ id: 'a', statut: 'terminee' }, { id: 'b', statut: 'echouee' }, { id: 'c', updatedBy: 'joueur' }, null]);
  assert.ok(s.dots.every(d => d.hidden));
  s.touchBastionWallActivity();
  s.receive('bastionWall/meta', { lastActivityAt: 100 });
  assert.equal(s.bastionWallHasUnread(), false);
  assert.ok(s.dots.every(d => d.hidden));
  await s.markBastionRead({ all: true });
  assert.deepEqual(s.writes, [['bastionWall', 'meta', { lastActivityAt: 100 }]]);
  const row = { type: 'quest', msg: 'Nouvelle quête', ts: 12 };
  assert.deepEqual(bastionActivity({ historique: [row] }), { latest: 0, recent: [{ ts: 12, label: 'Nouvelle quête', route: 'quetes' }] });
  assert.equal(session({ enabled: false }).subs.size, 0);
});

test('mur : un signal reçu après la publication déjà vue ne doit pas la faire repasser en non-lu', async () => {
  const author = session(), reader = session();
  author.touchBastionWallActivity(75); // envoi confirmé à t = 100
  assert.deepEqual(author.writes[0], ['bastionWall', 'meta', { lastActivityAt: 75 }]);
  await reader.markBastionRead({ all: true, wallAt: 75 });
  reader.receive('bastionWall/meta', author.writes[0][2]);
  assert.ok(reader.dots.every(d => d.hidden));
  reader.receive('bastionWall/meta', { lastActivityAt: 76 });
  assert.equal(reader.dots[0].title, 'Nouveautés sur le mur');
});

test('lecture ciblée, puis tout marquer en une écriture ; seule une version plus récente rallume la pastille', async () => {
  const s = session({ privateMode: true });
  const a = { id: 'a', createdAt: 20, statut: 'en_cours' }, b = { id: 'b' };
  s.load([a, b]);
  s.receive('bastionWall/meta', { lastActivityAt: 900 });
  assert.ok(s.dots.every(d => d['data-quests'] === '2 quêtes' && d['data-wall'] === 'true'));
  assert.ok(s.dots.every(d => !d.hidden && d.title === '2 quêtes à lire · Nouveautés sur le mur'));
  assert.equal(s.bastionWallReadThrough(800), 900);
  await s.markBastionRead({ questId: 'b' });
  assert.deepEqual([...s.bastionQuestState().unread], ['a']);
  assert.ok(s.dots.every(d => !d.hidden && d.title.startsWith('1 quête à lire')));
  assert.equal(s.bastionWallHasUnread(), true);
  assert.deepEqual(s.writes[0][2], { uid: 'joueur', questReads: { main: { b: 1 } }, updatedAt: 100 });
  await s.markBastionRead({ all: true, wallAt: 850 });
  assert.ok(s.dots.every(d => d.hidden));
  assert.deepEqual(s.writes[1], ['bastionWallReads', 'joueur', {
    uid: 'joueur', questReads: { main: { a: 20 } }, seenAt: 900, updatedAt: 100,
  }]);
  await s.markBastionRead({ all: true });
  s.receive('bastionWall/meta', { lastActivityAt: 899 });
  s.load([a, b]);
  assert.ok(s.dots.every(d => d.hidden));
  assert.equal(s.writes.length, 2);
  s.load([{ ...a, updatedAt: { toMillis: () => 40 } }, b]);
  assert.equal(s.dots[0].title, '1 quête à lire');
  assert.equal(s.dots[0]['data-quests'], '1 quête');
  assert.equal(s.dots[0]['data-wall'], 'false');
  assert.equal(quests.priorityBastionQuests(s.bastionQuestState())[0].id, 'a');
  s.receive('bastionWallReads/joueur', { seenAt: 900, questReads: { main: { a: 40 } } });
  assert.ok(s.dots.every(d => d.hidden));
  s.receive('bastionWall/meta', { lastActivityAt: 901 });
  assert.equal(s.dots[0].title, 'Nouveautés sur le mur');
  assert.equal(s.dots[0]['data-quests'], '');
  s.touchBastionWallActivity();
  assert.equal(s.writes.at(-1)[2].lastActivityAt, 902);
  assert.equal(s.bastionWallHasUnread(), true);
});

test('un même identifiant de quête ne partage pas sa lecture entre Bastions, aventures ou joueurs', async () => {
  const s = session();
  const common = [{ id: 'meme' }];
  const firstUserSnapshot = s.subs.get('bastionWallReads/joueur');
  s.receive('bastionDirectory/main', { entries: [{ id: 'nord', open: true }] });
  s.load(common);
  await s.markBastionRead({ all: true });
  assert.equal(s.chooseBastion('prive'), false);
  assert.equal(s.chooseBastion('nord'), true);
  s.load(common, 'nord');
  assert.equal(s.dots[0].title, '1 quête à lire · nord');
  s.chooseBastion('main');
  s.load(common);
  assert.equal(s.dots[0].hidden, true);
  for (const [uid, id] of [['joueur', 'est'], ['autre', 'ouest']]) {
    s.STATE.user.uid = uid;
    s.STATE.adventure.id = id;
    s.initBastionWallSignal();
    s.receive('bastionDirectory/main', null);
    s.load(common);
    firstUserSnapshot({ questReads: { main: { meme: 1 } } });
    assert.equal(s.dots[0].hidden, false);
    await s.markBastionRead({ all: true });
    assert.equal(s.writes.at(-1)[1], uid);
  }
  assert.deepEqual([...s.subs.keys()].sort(), ['bastion/main', 'bastionDirectory/main', 'bastionWall/meta', 'bastionWallReads/autre']);
});

test('un lien vers la quête réutilise le dernier aperçu uniquement pour cette aventure', () => {
  const s = session();
  s.rememberBastionNews([{ id: 'm' }]);
  assert.equal(s.recentBastionNews()[0].id, 'm');
  s.receive('bastionWall/meta', { lastActivityAt: 25 });
  assert.equal(s.recentBastionNews().length, 0);
  s.rememberBastionNews([{ id: 'n' }]);
  s.STATE.adventure.id = 'autre';
  s.initBastionWallSignal();
  assert.equal(s.recentBastionNews().length, 0);
  assert.equal(s.writes.length, 0);
});

test('les citations de quête incluent les accents et les guillemets, jamais un fragment de mot', () => {
  const posts = ['« Épreuve d’été » — On part ?', 'Un test', 'EPREUVE D’ETE.', 'épreuve d’étendue', 'épreuve d’été', 'épreuve d’été']
    .map((text, idx) => ({ id: 'm' + idx, text, ts: idx, status: idx === 5 ? 'cancelled' : 'active' }));
  assert.deepEqual(quests.recentQuestMentions({ titre: "Épreuve d'été" }, posts).map(p => p.id), ['m4', 'm2']);
  assert.deepEqual(quests.recentQuestMentions({ titre: 'test' }, posts).map(p => p.id), ['m1']);
  assert.deepEqual(quests.recentQuestMentions({}, posts), []);
});

test('mur : afficher les personnages du vote, même délégués ou renommés, sans révéler les adresses', () => {
  const groups = wallReactionGroups({ reactions: {
    a: { emoji: '🔥', charId: 'a', uid: 'joueur', charName: 'Passé' },
    b: { emoji: '🔥', charId: 'b', uid: 'joueur', charName: 'Théo & fils' },
    c: { emoji: '❤️', charId: 'user:identifiant', uid: 'mj', charName: 'a@test.fr' },
    d: null,
  } }, [{ id: 'a', nom: 'Aria' }]);
  assert.deepEqual(groups.get('🔥'), ['Aria', 'Théo & fils']);
  assert.equal(reactionName(['jo@example.com', 'Moïra'], 'Anonyme'), 'Moïra');
  const html = reactionPeopleHtml(groups, t => t, 'm', true);
  assert.match(html, /"rx-m" open/);
  assert.match(html, /Aria, Théo &amp; fils et Personnage ont réagi/);
  assert.doesNotMatch(html, /identifiant|@|Passé|<button/);
  assert.equal(reactionPeopleHtml(new Map()), '');
});
