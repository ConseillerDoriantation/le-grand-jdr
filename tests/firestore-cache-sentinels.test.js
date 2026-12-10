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
