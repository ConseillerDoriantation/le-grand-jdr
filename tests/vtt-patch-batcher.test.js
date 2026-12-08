import test from 'node:test';
import assert from 'node:assert/strict';

import { createPatchBatcher } from '../assets/js/features/vtt/vtt-patch-batcher.js';

test('les patchs émis dans le même tour partent en une seule écriture', async () => {
  const writes = [];
  const update = createPatchBatcher(patch => { writes.push(patch); return Promise.resolve('ok'); });
  const a = update({ pm: 3, pmCombat: 3 });
  const b = update({ attackedThisTurn: true });
  assert.equal(a, b);
  assert.equal(await a, 'ok');
  assert.deepEqual(writes, [{ pm: 3, pmCombat: 3, attackedThisTurn: true }]);

  await update({ pm: 1 });
  assert.equal(writes.length, 2, 'un patch émis après l’envoi repart seul');
  assert.deepEqual(writes[1], { pm: 1 });
});

test('un échec est remonté à chaque appelant du lot', async () => {
  const update = createPatchBatcher(() => Promise.reject(new Error('refus')));
  const a = update({ pm: 0 });
  const b = update({ attackedThisTurn: true });
  await assert.rejects(a, /refus/);
  await assert.rejects(b, /refus/);
});
