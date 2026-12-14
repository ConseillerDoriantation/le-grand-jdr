import test from 'node:test';
import assert from 'node:assert/strict';
import { STATE } from '../assets/js/core/state.js';
import {
  RECENT_CHARACTERS_MAX,
  getRecentCharacterIds,
  pickRecentCharacters,
  pushRecentId,
  rememberRecentCharacter,
} from '../assets/js/shared/recent-characters.js';

const chars = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(id => ({ id, nom: id.toUpperCase() }));

test('la pile met la fiche ouverte en tête, sans doublon ni valeur vide', () => {
  assert.deepEqual(pushRecentId(['b', 'a'], 'a'), ['a', 'b']);
  assert.deepEqual(pushRecentId(['b', '', null, 'b', 'c'], 'd'), ['d', 'b', 'c']);
  assert.deepEqual(pushRecentId(null, 'x'), ['x']);
  const long = Array.from({ length: 20 }, (_, i) => `c${i}`);
  assert.equal(pushRecentId(long, 'new').length, RECENT_CHARACTERS_MAX);
  assert.equal(pushRecentId(long, 'new')[0], 'new');
});

test('les raccourcis excluent la fiche affichée et les persos disparus, dans l’ordre de la pile', () => {
  const ids = ['c', 'zz', 'a', 'c', 'e', 'b', 'f', 'g'];
  assert.deepEqual(pickRecentCharacters(ids, chars, { excludeId: 'a', max: 3 }).map(c => c.id), ['c', 'e', 'b']);
  assert.deepEqual(pickRecentCharacters(ids, chars, { max: 10 }).map(c => c.id), ['c', 'a', 'e', 'b', 'f', 'g']);
  assert.deepEqual(pickRecentCharacters([], chars), []);
  assert.deepEqual(pickRecentCharacters(['a'], null), []);
});

test('la pile est propre au compte et à l’aventure, et n’est réécrite que si l’ordre change', () => {
  const store = new Map();
  let writes = 0;
  globalThis.localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => { writes += 1; store.set(key, String(value)); },
    removeItem: key => store.delete(key),
  };
  try {
    STATE.user = { uid: 'mj' };
    STATE.adventure = { id: 'aventure-1' };
    rememberRecentCharacter('a');
    rememberRecentCharacter('b');
    rememberRecentCharacter('b');   // re-rendu de la même fiche : aucune écriture
    assert.deepEqual(getRecentCharacterIds(), ['b', 'a']);
    assert.equal(writes, 2);

    STATE.adventure = { id: 'aventure-2' };
    assert.deepEqual(getRecentCharacterIds(), []);
  } finally {
    delete globalThis.localStorage;
    STATE.user = null;
    STATE.adventure = null;
  }
});
