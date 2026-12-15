import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8').then(text => text.replace(/\r\n/g, '\n'));

// listen-retry.js importe le SDK (import map du navigateur) : on évalue sa
// source avec un onSnapshot, un document et des minuteurs simulés.
async function loadListenRetry() {
  const source = await read('assets/js/data/listen-retry.js');
  const body = source.slice(source.indexOf('const TRANSIENT_CODES'))
    .replace(/export function/g, 'function');
  const listeners = [];
  const timers = new Map();
  let timerId = 0;
  const doc = { hidden: false, handlers: new Set(), events: [],
    addEventListener(type, fn) { if (type === 'visibilitychange') this.handlers.add(fn); },
    removeEventListener(type, fn) { if (type === 'visibilitychange') this.handlers.delete(fn); },
    dispatchEvent(event) { this.events.push(event.detail); } };
  const onSnapshot = (ref, options, next, error) => {
    const listener = { ref, options, next, error, stopped: false };
    listeners.push(listener);
    return () => { listener.stopped = true; };
  };
  const clock = { now: 0 };
  const factory = new Function('onSnapshot', 'document', 'setTimeout', 'clearTimeout', 'CustomEvent', 'console', 'Date',
    `${body}\nreturn { listenWithRetry, isTransientFirestoreError, retryDelayMs };`);
  const api = factory(onSnapshot, doc, (fn, ms) => { timers.set(++timerId, { fn, ms }); return timerId; },
    id => timers.delete(id), class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    { warn() {} }, { now: () => clock.now });
  const runTimers = () => { for (const [id, { fn }] of [...timers]) { timers.delete(id); fn(); } };
  return { ...api, listeners, timers, doc, runTimers, clock };
}

test('écoute Firestore : une coupure passagère relance l’écoute, une erreur définitive non', async () => {
  const { listenWithRetry, listeners, timers, doc, runTimers } = await loadListenRetry();
  const snapshots = [], errors = [];
  const stop = listenWithRetry('ref', { includeMetadataChanges: true }, snap => snapshots.push(snap),
    (error, state) => errors.push([error.code, state.retrying]), { label: 'test' });
  assert.equal(listeners.length, 1);
  assert.deepEqual(listeners[0].options, { includeMetadataChanges: true });

  listeners[0].next('a');
  listeners[0].error({ code: 'unavailable' });
  assert.deepEqual(errors, [['unavailable', true]]);
  assert.equal([...timers.values()][0].ms, 2000);
  assert.deepEqual(doc.events.at(-1), { label: 'test', code: 'unavailable', retrying: true });
  runTimers();
  assert.equal(listeners.length, 2, 'l’écoute est relancée');
  listeners[1].next('b');
  assert.deepEqual(snapshots, ['a', 'b']);

  // Onglet masqué : la reprise attend son retour au premier plan.
  listeners[1].error({ code: 'internal' });
  assert.equal([...timers.values()][0].ms, 2000, 'un instantané reçu remet le délai à zéro');
  doc.hidden = true;
  runTimers();
  assert.equal(listeners.length, 2);
  doc.hidden = false;
  doc.handlers.forEach(fn => fn());
  assert.equal(listeners.length, 3);
  assert.equal(doc.handlers.size, 0);

  // Erreur définitive : rendue à l'appelant, aucune reprise.
  listeners[2].error({ code: 'permission-denied' });
  assert.deepEqual(errors.at(-1), ['permission-denied', false]);
  assert.equal(timers.size, 0);

  // Arrêt pendant une attente : rien ne repart.
  const stop2 = listenWithRetry('ref2', null, () => {}, () => {});
  listeners.at(-1).error({ code: 'unavailable' });
  stop2();
  assert.equal(timers.size, 0);
  stop();
  assert.equal(listeners[2].stopped, false, 'déjà terminée par son erreur');
});

test('écoute Firestore : l’instantané du cache ne remet pas le délai à zéro, un rétablissement si', async () => {
  const { listenWithRetry, listeners, timers, runTimers, clock } = await loadListenRetry();
  const cache = { metadata: { fromCache: true } }, server = { metadata: { fromCache: false } };
  const fail = (code, lastedMs) => { clock.now += lastedMs; listeners.at(-1).error({ code }); return [...timers.values()][0]?.ms; };

  // Avec métadonnées : refus répété, le cache répond avant chaque erreur, chaque
  // essai dure 30 s (90 s cumulées) : le délai grandit quand même.
  listenWithRetry('a', { includeMetadataChanges: true }, () => {}, () => {});
  const delays = [];
  for (let i = 0; i < 3; i++) { listeners.at(-1).next(cache); delays.push(fail('internal', 30_000)); runTimers(); }
  assert.deepEqual(delays, [2000, 4000, 8000]);
  // Réponse du serveur : rétabli, la coupure suivante repart à 2 s.
  listeners.at(-1).next(server);
  assert.equal(fail('unavailable', 1000), 2000);
  runTimers();

  // Sans métadonnées (une confirmation sans changement est invisible) : seule
  // une écoute restée 60 s sans erreur remet le délai à zéro.
  listenWithRetry('b', null, () => {}, () => {});
  assert.deepEqual(listeners.at(-1).options, {}, 'écoute sans includeMetadataChanges');
  assert.equal(fail('unavailable', 59_000), 2000);
  runTimers();
  assert.equal(fail('unavailable', 59_000), 4000);
  runTimers();
  assert.equal(fail('unavailable', 60_000), 2000);
});

test('écoute Firestore : délais croissants, plafonnés, et quota épuisé espacé', async () => {
  const { retryDelayMs, isTransientFirestoreError } = await loadListenRetry();
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9].map(n => retryDelayMs(n)), [2000, 4000, 8000, 16000, 32000, 60000, 60000]);
  assert.equal(retryDelayMs(0, { code: 'resource-exhausted' }), 60000);
  assert.equal(isTransientFirestoreError({ code: 'unavailable' }), true);
  assert.equal(isTransientFirestoreError({ code: 'permission-denied' }), false);
  assert.equal(isTransientFirestoreError({ code: 'failed-precondition' }), false);
  assert.equal(isTransientFirestoreError(new Error('x')), false);
});

test('carnet Bestiaire et table : une écoute personnelle et deux brouillons isolés', async () => {
  const source = await read('assets/js/data/firestore.js');
  const body = [
    source.slice(source.indexOf('function _primeDoc('), source.indexOf('// Liste des collections promues')),
    source.slice(source.indexOf('const _LAZY_SESSION_DOCS'), source.indexOf('export function primeSessionData')),
    source.slice(source.indexOf('export function subscribeDoc('), source.indexOf('function _isAuthTeardownPermissionError(')),
  ].join('\n').replace(/export function/g,'function');
  const api = new Function('listenWithRetry','jsonClone', `
    const _adventureId='test', _liveDocs=new Map(), STATE={user:{uid:'lea'}};
    const db={}, doc=(_,col,id)=>col+'/'+id, _colPath=col=>col;
    const setTimeout=()=>0, _liveReadyTimeout=()=>0;
    ${body}
    return { subscribeDoc, _isSessionDoc };
  `);
  const { listenWithRetry,listeners } = await loadListenRetry();
  const { subscribeDoc, _isSessionDoc } = api(listenWithRetry, structuredClone);
  const col = 'bestiary_tracker';
  assert.equal(_isSessionDoc(col,'autre'),false);
  let page, table;
  const close = subscribeDoc(col,'lea', d => { page=d; });
  listeners[0].next({ metadata:{}, exists:()=>true, data:()=>({ data:{ loup:{caEstimee:15} } }) });
  page.data.loup.caEstimee = 12;
  close();
  subscribeDoc(col,'lea', () => assert.fail('page quittée'))();
  subscribeDoc(col,'lea', d => { table=d; });
  await Promise.resolve();
  assert.equal(listeners.length,1);
  assert.equal(table.data.loup.caEstimee,15);
});

test('table : la reconnexion silencieuse précède le prochain vrai changement de PV', async () => {
  const source = await read('assets/js/data/firestore.js');
  const body = source.slice(source.indexOf('export function subscribeCollection('),
    source.indexOf('function _isAuthTeardownPermissionError(')).replace(/export function/g,'function');
  const listeners = [];
  const { subscribeCollection, subscribeDoc } = new Function('listeners', `
    const _adventureId=null, _liveDocs=new Map(), _liveCollections=new Map();
    const db={}, doc=()=>0, collection=()=>0, _colPath=col=>col;
    const navigator={ onLine:true }, _cacheSet=()=>{}, _isAuthTeardownPermissionError=()=>false;
    const listenWithRetry=(_,opt,notify,error)=>listeners.push({notify,error});
    ${body}
    return { subscribeCollection,subscribeDoc };
  `)(listeners);
  const individual = [], group = [];
  subscribeDoc('npcs','n1',(row,quiet)=>individual.push([row.hp,quiet]),{ serverConfirmed:true });
  subscribeCollection('npcs',(rows,confirmed,quiet)=>{
    if (confirmed) group.push([rows[0].hp,quiet]);
  },{ withSyncState:true });
  const send = (hp, fromCache = false) => {
    const row = { id:'n1', data:()=>({hp}), exists:()=>true };
    for (const listener of listeners) listener.notify({ ...row, docs:[row],metadata:{fromCache} });
  };
  send(10);
  send(10,true);
  send(20);
  send(15);
  for (const listener of listeners) listener.error(new Error('interruption'),{ retrying:true });
  send(13);
  send(11);
  assert.deepEqual(individual, [[10,true],[20,true],[15,false],[13,true],[11,false]]);
  assert.deepEqual(group, individual);
});

test('cache session : confirmation serveur attendue, coupure sans vidage, filet allongé', async () => {
  const source = await read('assets/js/data/firestore.js');
  const primeCol = source.slice(source.indexOf('function _primeCol('), source.indexOf('// MJ : lire `col` en entier'));
  const primeDoc = source.slice(source.indexOf('function _primeDoc('), source.indexOf('// Liste des collections promues'));
  for (const block of [primeCol, primeDoc]) {
    assert.match(block, /listenWithRetry\(/);
    assert.match(block, /\{ includeMetadataChanges: true \}/);
    assert.match(block, /if \(retrying\) return;/, 'une coupure passagère ne vide pas les données reçues');
    assert.match(block, /_liveReadyTimeout\(\)\);/);
  }
  assert.match(primeCol, /if \(entry\.firstReceived && !snap\.docChanges\(\)\.length\)/);
  assert.match(primeDoc, /if \(entry\.firstReceived && json === deliveredJson\) return;/);
  assert.match(source, /const _LIVE_READY_TIMEOUT_MS = 20000;/);
  assert.doesNotMatch(source, /\bonSnapshot\(/, 'toutes les écoutes de la couche passent par la reprise');
  assert.match(source, /if \(retrying && delivered\) return;/);
});

test('Bastion : une lecture en échec n’affiche plus un Bastion vide enregistrable', async () => {
  const signal = await read('assets/js/shared/bastion-signal.js');
  const page = await read('assets/js/features/bastion.js');
  assert.match(signal, /subscribeDoc\('bastion', id, data => \{[\s\S]*?onError: \(error, \{ retrying \}\) => \{/);
  assert.match(signal, /_bastionError = error\?\.code \|\| 'unknown';/);
  assert.match(page, /snapshot\.bastionId === LEGACY_BASTION_ID && !snapshot\.error/);
  assert.match(page, /Lecture impossible \(\$\{_esc\(STORE\.bastionError\)\}\)/);
});

test('service worker : les modules JS sont revalidés pour ne jamais mélanger deux versions', async () => {
  const sw = await read('sw.js');
  assert.match(sw, /const _revalidate = \(req, url\) => req\.mode !== 'navigate' && url\.pathname\.endsWith\('\.js'\);/);
  assert.match(sw, /fetch\(_revalidate\(req, url\) \? new Request\(req, \{ cache: 'no-cache' \}\) : req\)/);
});

test('cache local : erreur de cache bloqué reconnue, réparation proposée et accessible par Ctrl+K', async () => {
  const repair = await read('assets/js/shared/local-cache-repair.js');
  const start = repair.indexOf('export function isBrokenCacheError');
  const isBroken = new Function(`${repair.slice(start, repair.indexOf('let _offered', start)).replace('export ', '')}\nreturn isBrokenCacheError;`)();
  assert.equal(isBroken(new Error('FIRESTORE (12.14.0) INTERNAL ASSERTION FAILED: Unexpected state')), true);
  assert.equal(isBroken('Firestore: IndexedDbPersistence failed'), true);
  assert.equal(isBroken(new Error('Cannot read properties of undefined')), false);
  assert.match(repair, /waitForPendingWrites\(db\)/);
  assert.match(repair, /await clearIndexedDbPersistence\(db\);/);
  const palette = await read('assets/js/features/command-palette.js');
  assert.match(palette, /directAction: 'repair-local-cache'/);
  assert.match(palette, /command\?\.directAction === 'repair-local-cache'/);
  const diagnostics = await read('assets/js/shared/diagnostics.js');
  assert.match(diagnostics, /app:firestore-listen-error/);
  assert.match(diagnostics, /import\('\.\/local-cache-repair\.js'\)/);
});
