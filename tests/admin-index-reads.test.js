import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const readSource = path => readFileSync(new URL(`../assets/js/${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const firestore = readSource('data/firestore.js');
const index = readSource('data/collection-index.js');

test('le MJ lit l’index des collections qu’il est seul à écrire, jamais celui de la boutique', () => {
  const set = firestore.match(/const _ADMIN_INDEX_READS = new Set\(\[([^\]]*)\]\)/)?.[1] || '';
  assert.deepEqual(set.match(/'[^']+'/g).map(s => s.slice(1, -1)).sort(), ['achievements', 'bestiary', 'collection', 'story']);
  assert.doesNotMatch(set, /'shop'/);
  assert.match(firestore, /const readIndex = indexPath && \(!STATE\.isAdmin\n\s*\|\| \(_ADMIN_INDEX_READS\.has\(col\) && !_fullCollectionWanted\.has\(path\)\)\);/);
});

test('une écriture MJ repasse la collection en lecture complète (qui republie l’index)', () => {
  assert.match(firestore, /if \(STATE\.isAdmin && _indexPathOf\(col, path\) && path === _colPath\(col\)\) \{\n\s*useFullCollection\(col\);\n\s*if \(!_liveCollections\.has\(path\)\) void _primeCol\(col\);/);
  // Après bascule, loadCollection attend la réponse serveur de la collection.
  assert.match(firestore, /if \(entry\.onFullData && \(!snap\.metadata\.fromCache \|\| !navigator\.onLine\)\) entry\.onFullData\(\);/);
  assert.match(firestore, /if \(!live\.firstReceived\) await live\.ready;\n\s*if \(live\.fullReady\) await live\.fullReady;/);
  // Bascule sans trou : le nouvel écouteur démarre avant l'arrêt de l'index.
  assert.match(firestore, /const stopIndex = entry\.unsub;\n\s*entry\.unsub = listenCollection\(\);\n\s*stopIndex\?\.\(\);/);
});

test('les pages d’édition demandent la collection complète', () => {
  const pages = {
    'features/achievements.js': "PAGES.achievements = async function() {\n  // Page d'édition : le MJ lit la collection complète, pas l'index.\n  useFullCollection('achievements');",
    'features/story.js': "async function renderStory() {\n  // Page d'édition : le MJ lit la collection complète, pas l'index.\n  useFullCollection('story');",
    'features/histoire.js': "async function renderHistoire() {\n  // Page d'édition : le MJ lit la collection complète, pas l'index.\n  useFullCollection('story');",
    'features/collection/data.js': "  if (admin) useFullCollection('collection');",
  };
  for (const [path, snippet] of Object.entries(pages)) {
    assert.ok(readSource(path).includes(snippet), `${path} : useFullCollection manquant`);
  }
});

// Le choix du recueil précède à présent la bascule. On teste les appels et leur
// ordre, y compris le lien direct, le repli et le retour depuis un autre recueil.
test('Bestiaire : le MJ attend les fiches complètes, sauf pour un autre recueil', async () => {
  const script = readSource('features/bestiary.js');
  const code = script.slice(script.indexOf('function _bstMainData'),script.indexOf('function _bstMountCollection'))
    .replace('export async function renderBestiary','async function renderBestiary')
    + script.slice(script.indexOf('async function _bstSwitchBestiaire'),script.indexOf('function _bstViewAs'));
  let book = 'main';
  const trace = [], noop = () => {};
  const ctx = {
    STATE:{ isAdmin:true, user:{ uid:'u' }, currentPage:'bestiaire' },
    STORE:{ scope:'a:u:true', role:'mj', conditions:[], damageTypes:[] },
    _bstVisit:0, _bstTrackerRequest:0, _bstBulkSelected:new Set(),
    document:{getElementById:() => ({}),querySelector:noop}, consumeTargetEntity:noop,
    _bstFlushTracker:noop, unwatch:noop, _bstWatchTracker:noop, watchPageDoc:noop, _bstSyncRoute:noop,
    _bstRoute:() => ({ book }), getCurrentAdventureId:() => 'a',
    getDocData:async () => ({list:[{id:'sud'}]}),
    useFullCollection:col => trace.push('full:' + col),
    loadCollection:async col => { trace.push('read:' + col); return 'complet'; },
    getCachedCollection:col => { trace.push('cache:' + col); return 'index'; },
    _bstMountCollection:(col,rows) => trace.push('montage:' + col + ':' + rows),
  };
  const api = runInNewContext(code + '\n;({renderBestiary, _bstSwitchBestiaire})', ctx);
  const full = ['full:bestiary','read:bestiary','montage:bestiary:complet'];
  await api.renderBestiary();
  assert.deepEqual(trace.splice(0),full);
  book = 'sud';
  await api.renderBestiary();
  assert.deepEqual(trace.splice(0),['cache:bestiary_sud','montage:bestiary_sud:index']);
  await api._bstSwitchBestiaire('main');
  assert.deepEqual(trace.splice(0),full);
  book = 'introuvable';
  await api.renderBestiary();
  assert.deepEqual(trace.splice(0),full);
});

test('une restauration retire les index restaurés pour qu’ils soient republiés', () => {
  assert.match(firestore, /forgetCollectionIndexPublish\(indexPath\);\n\s*await deleteDoc\(doc\(db, `\$\{indexPath\}\/main`\)\)/);
  assert.match(index, /export function forgetCollectionIndexPublish\(indexPath\) \{[\s\S]*?_publishers\.delete\(indexPath\);/);
});
