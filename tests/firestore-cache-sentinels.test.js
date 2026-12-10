import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const firestore = readFileSync(new URL('../assets/js/data/firestore.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('une écriture à sentinelles est détectée, y compris dans une map imbriquée', () => {
  const start = firestore.indexOf('function _hasFieldSentinel');
  const end = firestore.indexOf('function _cacheForgetDoc', start);
  class FieldValue {}
  const hasSentinel = new Function('FieldValue', `${firestore.slice(start, end)}\nreturn _hasFieldSentinel;`)(FieldValue);
  const sentinel = new FieldValue();
  assert.equal(hasSentinel({ days: { '2026-12-10': { m: sentinel } } }), true, 'incrément dans days (activity/{uid})');
  assert.equal(hasSentinel({ lastSeen: sentinel }), true);
  assert.equal(hasSentinel({ tags: ['a', sentinel] }), true);
  assert.equal(hasSentinel({ nom: 'Aria', stats: { fo: 2 }, tags: ['a'], at: new Date() }), false);
  assert.equal(hasSentinel(null), false);
});

test('les quatre patchs du cache oublient le doc au lieu d’y recopier des sentinelles', () => {
  for (const [fn, arg, id] of [
    ['_cachePatchAdd(path, docData)', 'docData', 'docData.id'],
    ['_cachePatchUpdate(path, id, partial)', 'partial', 'id'],
    ['_cachePatchSave(path, id, partial)', 'partial', 'id'],
    ['_cachePatchReplace(path, id, data)', 'data', 'id'],
  ]) {
    assert.ok(firestore.includes(`function ${fn} {\n  if (_hasFieldSentinel(${arg})) { _cacheForgetDoc(path, ${id}); return; }`), fn);
  }
  assert.match(firestore, /function _cacheForgetDoc\(path, id\) \{\n\s*_afterWrite\(path\);\n\s*_cache\.delete\(`\$\{path\}:all`\);\n\s*_cache\.delete\(`\$\{path\}:\$\{id\}`\);/);
});

test('une lecture partie avant une écriture ne remplit plus le cache à son retour', () => {
  assert.match(firestore, /function _afterWrite\(path\) \{\n\s*_pathGen\.set\(path, _genOf\(path\) \+ 1\);/);
  // Les quatre lectures avec cache TTL capturent la génération avant d'attendre le serveur.
  assert.equal((firestore.match(/const gen = _genOf\(path\);\n\s*const promise = \(async \(\) => \{/g) || []).length, 4);
  assert.equal((firestore.match(/_genOf\(path\) === gen\) _cacheSet\(/g) || []).length, 4);
  // Après une écriture à sentinelles, une lecture en vol n'est plus partagée.
  assert.match(firestore, /for \(const key of \[\.\.\._inflight\.keys\(\)\]\) if \(key\.startsWith\(`\$\{path\}:`\)\) _inflight\.delete\(key\);/);
});

test('lire un doc réutilise la liste complète encore en cache (entrée présente seulement)', () => {
  const readDoc = firestore.slice(firestore.indexOf('async function _readDoc('), firestore.indexOf('export const getDocData'));
  const fromList = readDoc.indexOf("const fromList = _cacheGet(`${path}:all`)?.find(d => d.id === id);");
  assert.ok(fromList > readDoc.indexOf('const cached = _cacheGet(liveKey);'));
  assert.ok(fromList < readDoc.indexOf('await getDoc('));
  assert.match(readDoc, /if \(fromList\) return \{ \.\.\.fromList \};/);
});

test('les réglages des Statistiques ont un cache court, pas le cumul relu-modifié-écrit', () => {
  assert.match(firestore, /settings: \{[\s\S]*?mvpOverrides:\s+5 \* 60_000,\n\s*statsHidden:\s+5 \* 60_000,/);
  assert.doesNotMatch(firestore, /statsRollups:\s+\{/);
});
