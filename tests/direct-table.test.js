import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  createTableFollower, createTableHost, directPatch, packToken, unpackToken,
} from '../assets/js/data/direct-table.js';

const source = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const turn = () => new Promise(resolve => setImmediate(resolve));
const copy = value => (value === undefined ? null : JSON.parse(JSON.stringify(value)));

// Realtime Database en mémoire : règles de docs/realtime-database.md portées en
// JS, null et listes vides effacés comme le vrai service. Un « appareil » par
// personne, avec coupure et onDisconnect.
function realtimeServer() {
  const root = {}, watchers = new Set();
  const read = path => path.split('/').reduce((node, key) => node?.[key], root);
  const clean = value => {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'object') return value;
    const entries = Object.entries(value).map(([k, v]) => [k, clean(v)]).filter(([, v]) => v !== null);
    return entries.length ? Object.fromEntries(entries) : null;
  };
  const write = (path, value) => {
    const keys = path.split('/'), last = keys.pop();
    let node = root;
    for (const key of keys) node = node[key] ??= {};
    if (clean(value) === null) delete node[last]; else node[last] = clean(value);
    const [top, key] = path.split('/');
    if (root[top]?.[key] && !Object.keys(root[top][key]).length) delete root[top][key];
  };
  const server = {
    root, open: true, downloads: 0,
    tables: () => Object.keys(root.tables || {}),
    device(uid) {
      let online = false;
      const cleanups = new Set(), mine = new Set();
      const allowed = (path, patch) => {
        if (!server.open) return false;
        const key = path.split('/')[1], before = root.tables?.[key];
        if (before) return before.gm === uid && (!('gm' in patch) || patch.gm === uid);
        return patch === null || patch.gm === uid;
      };
      const notify = () => { for (const watcher of watchers) watcher(); };
      const commit = (path, patch, apply) => (online
        ? Promise.resolve().then(() => {
          if (!allowed(path, patch ?? {}) && !(patch === null && !read(path))) throw new Error('PERMISSION_DENIED');
          apply();
          notify();
        }) : new Promise(() => {}));
      const device = {
        connect(value) {
          if (online === value) return;
          online = value;
          if (!value) { for (const path of cleanups) write(path, null); cleanups.clear(); }
          notify();
        },
        rt: {
          hold: () => () => {},
          watch(path, next, fail) {
            let last, stopped = false;
            const run = () => queueMicrotask(() => {
              if (stopped) return;
              if (path === '.info/connected') { if (last !== online) { last = online; next(online); } return; }
              if (!online) return;
              if (!server.open) { stopped = true; fail(new Error('PERMISSION_DENIED')); return; }
              const value = copy(read(path)), text = JSON.stringify(value);
              if (text === last) return;
              last = text;
              server.downloads++;
              next(value);
            });
            watchers.add(run);
            mine.add(run);
            run();
            return () => { stopped = true; watchers.delete(run); };
          },
          set: (path, value) => commit(path, value, () => write(path, value)),
          update: (path, patch) => commit(path, patch, () => { for (const [k, v] of Object.entries(patch)) write(`${path}/${k}`, v); }),
          remove: path => commit(path, null, () => write(path, null)),
          removeOnDisconnect: async path => { cleanups.add(path); },
        },
      };
      device.connect(true);
      return device;
    },
  };
  return server;
}

const doc = (id, data) => ({ id, exists: () => true, data: () => structuredClone(data) });
function snap(rows, { pageId, fromCache = false, hasPendingWrites = false } = {}) {
  const docs = Object.entries(rows).map(([id, data]) => doc(id, data));
  return { pageId, docs, size: docs.length, metadata: { fromCache, hasPendingWrites }, docChanges: () => docs.map(d => ({ type: 'added', doc: d })) };
}

const hero = { type: 'player', characterId: 'c1', ownerId: 'ana', pageId: 's1', col: 1, row: 1, hp: null, conditions: [], buffs: [{ id: 'b', rounds: 2 }] };
const wolf = { type: 'enemy', beastId: 'loup', pageId: 's1', col: 5, row: 5, hp: 12, visible: true };
const reserve = { type: 'player', characterId: 'c2', ownerId: 'ben', pageId: null, col: 0, row: 0, hp: null };

let keys = 0;
function host(server, uid = 'mj', { members = () => ['mj', 'ana', 'ben'], device = server.device(uid) } = {}) {
  const scenes = {}, announced = [];
  const table = createTableHost({
    rt: device.rt, uid, members, newKey: () => `cle${++keys}`, jitter: () => 0,
    announce: link => announced.push(link),
    listenScene: (id, next) => { scenes[id] = next; return () => { delete scenes[id]; }; },
  });
  return { table, scenes, announced, device };
}
function follower(server, uid = 'ana', pageId = 's1', link = null) {
  const device = server.device(uid), received = [], firestore = [], tokens = {}, sources = [];
  const table = createTableFollower({ rt: device.rt, uid, sentinel: v => (v?.op ? (v.op === 'del' ? 'delete' : 'other') : null), onSource: s => sources.push(s) });
  table.link(link);
  const follow = id => table.follow({
    pageId: id,
    listen: next => { const entry = { next, stopped: false }; firestore.push(entry); return () => { entry.stopped = true; }; },
    receive: s => {
      received.push(s);
      for (const change of s.docChanges()) {
        if (change.type === 'removed') delete tokens[change.doc.id]; else tokens[change.doc.id] = change.doc.data();
      }
    },
  });
  const stop = follow(pageId);
  return { table, device, received, firestore, tokens, sources, stop, follow };
}

test('un pion traverse le relais sans perdre ses null, listes vides et dates', () => {
  const stamp = { seconds: 12, nanoseconds: 5, toMillis: () => 12000 };
  const data = { ...hero, moveOrigin: undefined, createdAt: stamp, map: { b: 1, a: { x: [] } }, 'champ.x': 'é"\n' };
  const raw = packToken(data);
  assert.ok(!('moveOrigin' in raw));
  assert.ok(Object.keys(raw).every(key => !/[.#$[\]/]/.test(key)));
  const back = unpackToken(raw, (s, n) => ({ date: [s, n] }));
  assert.deepEqual(back, { ...hero, createdAt: { date: [12, 5] }, map: { b: 1, a: { x: [] } }, 'champ.x': 'é"\n' });
  assert.equal(packToken({ m: { b: 1, a: 2 } }).m, packToken({ m: { a: 2, b: 1 } }).m, 'ordre des clés indifférent');
  assert.notEqual(unpackToken(raw).buffs, unpackToken(raw).buffs, 'toujours une copie neuve');
});

test('seuls les champs modifiés repartent', () => {
  const before = new Map([['a', packToken(hero)], ['b', packToken(wolf)]]);
  const { row: _, ...moved } = { ...hero, col: 2 };
  assert.deepEqual(directPatch(before, new Map([['a', packToken(moved)]])), { 'pawns/a/col': '2', 'pawns/a/row': null, 'pawns/b': null });
  assert.deepEqual(directPatch(before, before), {});
});

test('le MJ publie la scène partagée et tous les PJ, puis annonce la clé', async () => {
  const server = realtimeServer(), mj = host(server);
  mj.table.link(null);
  mj.table.scene('s1');
  mj.table.roster(snap({ hero, wolf, reserve, ailleurs: { ...wolf, pageId: 's9' } }, { pageId: 's1' }));
  await turn();
  const [key] = server.tables();
  assert.deepEqual(mj.announced, [{ key, gm: 'mj' }]);
  assert.deepEqual(Object.keys(server.root.tables[key].pawns).sort(), ['hero', 'reserve', 'wolf']);
  assert.deepEqual(Object.keys(mj.scenes), [], 'aucune requête de plus quand la réserve couvre la scène');
});

test('changer de scène garde la même clé et complète avec la nouvelle scène', async () => {
  const server = realtimeServer(), mj = host(server);
  mj.table.scene('s1');
  mj.table.roster(snap({ hero, wolf }, { pageId: 's1' }));
  await turn();
  const [key] = server.tables();
  mj.table.scene('s2');
  await turn();
  assert.equal(server.root.tables[key].scene, 's1', 'attend la nouvelle scène avant de basculer');
  mj.scenes.s2(snap({ hero: { ...hero, pageId: 's2' }, ours: { ...wolf, pageId: 's2' } }));
  await turn();
  assert.equal(server.root.tables[key].scene, 's2');
  assert.deepEqual(Object.keys(server.root.tables[key].pawns).sort(), ['hero', 'ours']);
  assert.equal(mj.announced.length, 1);
});

test('un MJ coupé retire sa table ; il la republie au retour', async () => {
  const server = realtimeServer(), mj = host(server);
  mj.table.scene('s1');
  mj.table.roster(snap({ hero }, { pageId: 's1' }));
  await turn();
  mj.device.connect(false);
  await turn();
  assert.deepEqual(server.tables(), []);
  mj.device.connect(true);
  await turn();
  assert.equal(server.tables().length, 1);
  mj.table.stop();
  await turn();
  assert.deepEqual(server.tables(), []);
});

test('une ancienne connexion qui expire ne laisse pas la table vide', async () => {
  const server = realtimeServer(), mj = host(server);
  mj.table.scene('s1');
  mj.table.roster(snap({ hero }, { pageId: 's1' }));
  await turn();
  const [key] = server.tables();
  await mj.device.rt.remove(`tables/${key}`);
  await turn();
  assert.deepEqual(server.tables(), [key]);
});

test('un MJ privé de Firestore cesse de relayer des pions figés', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = realtimeServer(), mj = host(server);
  mj.table.scene('s1');
  mj.table.roster(snap({ hero }, { pageId: 's1' }));
  await turn();
  mj.table.roster(snap({ hero: { ...hero, col: 9 } }, { pageId: 's1', fromCache: true }));
  t.mock.timers.tick(7000);
  await turn();
  assert.equal(server.tables().length, 1, 'une micro-coupure ne change rien');
  t.mock.timers.tick(2000);
  await turn();
  assert.deepEqual(server.tables(), []);
  mj.table.roster(snap({ hero }, { pageId: 's1' }));
  await turn();
  assert.equal(server.tables().length, 1);
});

test('retirer un membre change la clé aussitôt', async () => {
  let list = ['mj', 'ana', 'ben'];
  const server = realtimeServer(), mj = host(server, 'mj', { members: () => list });
  mj.table.scene('s1');
  mj.table.roster(snap({ hero }, { pageId: 's1' }));
  await turn();
  const [before] = server.tables();
  mj.table.link({ key: before, gm: 'mj' });
  list = ['mj', 'ana'];
  mj.table.roster(snap({ hero: { ...hero, col: 2 } }, { pageId: 's1' }));
  await turn();
  const [after] = server.tables();
  assert.equal(server.tables().length, 1);
  assert.notEqual(after, before);
  assert.deepEqual(mj.announced.at(-1), { key: after, gm: 'mj' });
});

test('sans règles publiées, le MJ renonce sans rien annoncer', async () => {
  const server = realtimeServer(), mj = host(server);
  server.open = false;
  mj.table.scene('s1');
  mj.table.roster(snap({ hero }, { pageId: 's1' }));
  for (let i = 0; i < 6; i++) await turn();
  assert.equal(mj.table.stopped, true);
  assert.deepEqual(mj.announced, []);
});

test('un second MJ attend, puis prend le relais quand le premier part', async () => {
  const server = realtimeServer(), one = host(server, 'mj'), two = host(server, 'mj2');
  one.table.scene('s1');
  one.table.roster(snap({ hero }, { pageId: 's1' }));
  await turn();
  two.table.link(one.announced[0]);
  two.table.scene('s1');
  two.table.roster(snap({ hero }, { pageId: 's1' }));
  await turn();
  assert.equal(two.table.open, false);
  assert.equal(server.tables().length, 1);
  one.device.connect(false);
  await turn();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(two.table.open, true);
  assert.equal(two.announced.length, 1);
});

async function seance(options = {}) {
  const server = realtimeServer(), mj = host(server);
  const rows = { hero: { ...hero }, wolf: { ...wolf }, reserve: { ...reserve }, ...options.rows };
  mj.table.scene('s1');
  const relay = () => mj.table.roster(snap(rows, { pageId: 's1' }));
  relay();
  await turn();
  const player = follower(server, 'ana', 's1', options.late ? null : mj.announced[0]);
  await turn();
  return { server, mj, rows, relay, player };
}

test('le joueur reçoit la scène et ses pions sans ouvrir Firestore', async () => {
  const { rows, relay, player } = await seance();
  assert.equal(player.firestore.length, 0);
  assert.deepEqual(player.sources, ['direct']);
  assert.deepEqual(Object.keys(player.tokens).sort(), ['hero', 'wolf'], 'la réserve des autres reste au MJ');
  assert.deepEqual(player.tokens.hero, hero);
  rows.wolf = { ...wolf, hp: 7 };
  relay();
  await turn();
  assert.equal(player.tokens.wolf.hp, 7);
  assert.deepEqual(player.received.at(-1).docChanges().map(c => [c.type, c.doc.id]), [['modified', 'wolf']]);
  delete rows.wolf;
  rows.hero = { ...hero, pageId: null };
  relay();
  await turn();
  assert.deepEqual(Object.keys(player.tokens), ['hero'], 'son pion rangé en réserve reste connu');
});

test('sans relais annoncé, Firestore est écouté tout de suite et tel quel', async () => {
  const player = follower(realtimeServer());
  assert.equal(player.firestore.length, 1);
  const original = snap({ hero }, { fromCache: true });
  player.firestore[0].next(original);
  assert.equal(player.received[0], original);
});

test('une clé périmée ne retarde pas la table', async () => {
  const player = follower(realtimeServer(), 'ana', 's1', { key: 'partie', gm: 'mj' });
  assert.equal(player.firestore.length, 0);
  await turn();
  assert.equal(player.firestore.length, 1);
});

test('un relais injoignable laisse place à Firestore après un court délai', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const server = realtimeServer(), player = follower(server);
  player.stop();
  player.device.connect(false);
  player.table.link({ key: 'x', gm: 'mj' });
  player.follow('s1');
  await turn();
  assert.equal(player.firestore.length, 1, 'seulement la première écoute');
  t.mock.timers.tick(1300);
  assert.equal(player.firestore.length, 2);
});

test('le relais arrive en cours de partie : Firestore est fermé, rien ne clignote', async () => {
  const { mj, player } = await seance({ late: true });
  const summon = { type: 'npc', npcId: 'n', ownerId: 'ana', pageId: null, hp: 3 };
  player.firestore[0].next(snap({ hero, wolf, summon, vieux: wolf }));
  player.table.link(mj.announced[0]);
  await turn();
  assert.equal(player.firestore[0].stopped, true);
  assert.deepEqual(player.received.at(-1).docChanges().map(c => [c.type, c.doc.id]), [['removed', 'vieux']]);
  assert.ok(player.tokens.summon, 'créature confiée hors scène conservée');
});

test('le MJ parti, le joueur repasse sur Firestore sans revenir en arrière', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { mj, player, rows, relay } = await seance();
  mj.device.connect(false);
  await turn();
  assert.equal(player.firestore.length, 0, 'délai de grâce');
  t.mock.timers.tick(2100);
  assert.equal(player.firestore.length, 1);
  const count = player.received.length;
  player.firestore[0].next(snap({ hero: { ...hero, col: 99 } }, { fromCache: true }));
  assert.equal(player.received.length, count, 'cache ancien ignoré');
  player.firestore[0].next(snap({ hero: { ...hero, col: 3 } }));
  assert.equal(player.tokens.hero.col, 3);
  assert.ok(!player.tokens.wolf, 'pion supprimé pendant la bascule');
  mj.device.connect(true);
  await turn();
  assert.equal(player.table.source, 'firestore', 'le relais du MJ a encore une vieille copie');
  assert.equal(player.tokens.hero.col, 3);
  assert.ok(!player.tokens.wolf, 'la reconnexion ne ressuscite pas le pion');
  rows.hero.col = 3;
  delete rows.wolf;
  relay();
  await turn();
  assert.equal(player.firestore[0].stopped, true);
  assert.equal(player.table.source, 'direct');
});

test('un joueur sur sa propre scène écoute Firestore', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { player } = await seance();
  player.stop();
  player.follow('perso');
  t.mock.timers.tick(1300);
  assert.equal(player.firestore.length, 1);
  assert.equal(player.table.source, 'firestore');
});

test('une table ouverte par quelqu’un d’autre que le MJ annoncé est ignorée', async () => {
  const server = realtimeServer(), fake = server.device('intrus');
  await fake.rt.set('tables/k', { gm: 'intrus', scene: 's1', pawns: { hero: packToken({ ...hero, hp: 0 }) } });
  const player = follower(server, 'ana', 's1', { key: 'k', gm: 'mj' });
  await turn();
  assert.equal(player.firestore.length, 1);
  assert.equal(player.received.length, 0);
});

test('le joueur voit ses propres coups tout de suite, et le relais les confirme', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { rows, relay, player } = await seance();
  let ack;
  player.table.wrote([{ id: 'wolf', kind: 'update', args: [{ hp: 8 }] }], new Promise(resolve => { ack = resolve; }));
  t.mock.timers.tick(0);
  assert.equal(player.tokens.wolf.hp, 8);
  // Un second coup part des PV à jour ; l'écho du premier ne le fait pas reculer.
  player.table.wrote([{ id: 'wolf', kind: 'update', args: ['hp', 6, 'moveOrigin', { op: 'del' }] }], Promise.resolve());
  ack();
  await turn();
  t.mock.timers.tick(0);
  rows.wolf = { ...wolf, hp: 8 };
  relay();
  await turn();
  assert.equal(player.tokens.wolf.hp, 6);
  rows.wolf = { ...wolf, hp: 6 };
  relay();
  await turn();
  rows.wolf = { ...wolf, hp: 1 };
  relay();
  await turn();
  assert.equal(player.tokens.wolf.hp, 1, 'la suite vient du relais');
  t.mock.timers.tick(10_000);
  assert.equal(player.table.source, 'direct');
});

test('un coup refusé est annulé à l’écran', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { player } = await seance();
  player.table.wrote([{ id: 'wolf', kind: 'update', args: [{ hp: 0 }] }], Promise.reject(new Error('refus')));
  t.mock.timers.tick(0);
  assert.equal(player.tokens.wolf.hp, 0);
  await turn();
  assert.equal(player.tokens.wolf.hp, 12);
});

test('une invocation du joueur apparaît avant l’écho', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { rows, relay, player } = await seance();
  const summon = { type: 'summon', ownerId: 'ana', pageId: 's1', hp: 4 };
  player.table.wrote([{ id: 'esprit', kind: 'set', args: [{ ...summon, createdAt: { op: 'ts' } }] }], Promise.resolve());
  t.mock.timers.tick(0);
  assert.deepEqual(player.tokens.esprit, summon);
  await turn();
  rows.esprit = summon;
  relay();
  await turn();
  t.mock.timers.tick(10_000);
  assert.equal(player.table.source, 'direct');
  assert.deepEqual(player.tokens.esprit, summon);
});

test('un relais muet est quitté pour Firestore, puis réessayé', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { player, rows, relay } = await seance();
  player.table.wrote([{ id: 'hero', kind: 'update', args: [{ col: 4 }] }], Promise.resolve());
  await turn();
  t.mock.timers.tick(6100);
  assert.equal(player.table.source, 'firestore');
  player.firestore[0].next(snap({ hero: { ...hero, col: 4 }, wolf }));
  assert.equal(player.tokens.hero.col, 4);
  t.mock.timers.tick(120_000);
  assert.equal(player.tokens.hero.col, 4, 'pas de retour à la case de départ');
  assert.equal(player.table.source, 'firestore');
  rows.hero.col = 4;
  relay();
  await turn();
  assert.equal(player.table.source, 'direct');
});

test('le relais revenant en avance attend une écriture en attente et la confirmation de la position', async t => {
  t.mock.timers.enable({ apis:['setTimeout'] });
  const { player, mj, rows, relay } = await seance();
  mj.device.connect(false);
  await turn();
  t.mock.timers.tick(2100);
  const stream=player.firestore[0];
  stream.next(snap({hero:{...hero,col:2},wolf}));
  mj.device.connect(true);
  rows.hero.col=6;
  relay();
  await turn();
  assert.equal(player.table.source,'firestore');
  stream.next(snap({hero:rows.hero,wolf},{hasPendingWrites:true}));
  assert.equal(player.table.source,'firestore');
  stream.next(snap({hero:rows.hero,wolf}));
  assert.equal(player.table.source,'direct');
  assert.equal(stream.stopped,true);
});

test('la page autorise Realtime Database et l’import map correspond à son empreinte', () => {
  const html = source('index.html');
  const map = html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1];
  assert.ok(html.includes(`'sha256-${createHash('sha256').update(map).digest('base64')}'`));
  assert.match(map, /"firebase\/database":\s+"https:\/\/www\.gstatic\.com\/firebasejs\/([\d.]+)\/firebase-database\.js"/);
  assert.equal(new Set([...map.matchAll(/firebasejs\/([\d.]+)\//g)].map(m => m[1])).size, 1, 'une seule version du SDK');
  assert.match(html, /connect-src[^;]*wss:\/\/\*\.firebasedatabase\.app/);
});

test('le relais reste inactif à l’entraînement et tant qu’aucun joueur n’est à la table', () => {
  const direct = source('assets/js/features/vtt/vtt-direct.js');
  assert.match(direct, /const usable = \(\) => realtime\.enabled && !db\.training;/);
  assert.match(direct, /Object\.keys\(VS\.presence \|\| \{\}\)\.some\(id => id !== uid\)/);
  assert.match(direct, /onTableCatalogsReleased\(\(\) => \{\s*stopHost\(\);/);
  const vtt = source('assets/js/features/vtt/vtt.js');
  assert.match(vtt, /directSession\(VS\.session\);[\s\S]*?_hostDirectTable\(\);\s*if \(playerPages\) playerPages\.sync/);
  assert.match(vtt, /: directPawns\(pageId, listen, deliver\)\);/);
});
