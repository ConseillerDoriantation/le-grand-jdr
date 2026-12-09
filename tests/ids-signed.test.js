import test from 'node:test';
import assert from 'node:assert/strict';
import { randomId } from '../assets/js/shared/ids.js';
import { signedNumber } from '../assets/js/shared/format.js';
import { isPlainObject } from '../assets/js/shared/clone.js';

test('randomId : unique, UUID quand le moteur le fournit', () => {
  const ids = new Set(Array.from({ length: 200 }, randomId));
  assert.equal(ids.size, 200);
  assert.match(randomId(), /^[0-9a-f-]{36}$/);
});

test('randomId : repli horodaté sans crypto.randomUUID', () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
  try { assert.match(randomId(), /^[0-9a-z]+-[0-9a-z]+$/); }
  finally { Object.defineProperty(globalThis, 'crypto', desc); }
});

test('signedNumber : signe explicite du positif, 0 sans signe, illisible → 0', () => {
  assert.equal(signedNumber(3), '+3');
  assert.equal(signedNumber(-2), '-2');
  assert.equal(signedNumber(0), '0');
  assert.equal(signedNumber('4'), '+4');
  assert.equal(signedNumber(null), '0');
  assert.equal(signedNumber('abc'), '0');
});

test('isPlainObject : objets littéraux seulement', () => {
  assert.equal(isPlainObject({ a: 1 }), true);
  assert.equal(isPlainObject([]), false);
  assert.equal(isPlainObject(new Date()), false);
  assert.equal(isPlainObject(null), false);
  assert.equal(isPlainObject(Object.create(null)), false);
});
