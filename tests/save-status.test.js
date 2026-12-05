import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createSaveAlertState } from '../assets/js/shared/save-status.js';

test('save-status : un échec lève le bandeau, les échecs se cumulent, dismiss remet à zéro', () => {
  const s = createSaveAlertState();
  assert.deepEqual(s.get(), { count: 0, lastCode: '', recovered: false, open: false }, 'fermé au départ');

  s.fail('resource-exhausted');
  assert.deepEqual(s.get(), { count: 1, lastCode: 'resource-exhausted', recovered: false, open: true }, 'ouvert après 1 échec (quota)');

  s.fail('permission-denied');
  assert.deepEqual(s.get(), { count: 2, lastCode: 'permission-denied', recovered: false, open: true }, 'cumule + garde le dernier code');

  s.fail(); // sans code → conserve le dernier code connu
  assert.equal(s.get().count, 3);
  assert.equal(s.get().lastCode, 'permission-denied', 'un échec sans code ne vide pas le dernier code');

  s.dismiss();
  assert.deepEqual(s.get(), { count: 0, lastCode: '', recovered: false, open: false }, 'dismiss referme et réinitialise');
});

test('save-status : reprise après échec adoucit sans fermer, un nouvel échec ré-alarme', () => {
  const s = createSaveAlertState();
  // recover sans échec préalable = no-op (rien à signaler).
  s.recover();
  assert.equal(s.get().open, false, 'pas de bandeau sans échec');
  assert.equal(s.get().recovered, false);

  s.fail('unavailable');
  s.recover();
  assert.deepEqual(s.get(), { count: 1, lastCode: 'unavailable', recovered: true, open: true }, 'reprise : reste ouvert, adouci');

  s.fail('resource-exhausted');
  assert.equal(s.get().recovered, false, 'un nouvel échec ré-alarme (sort du mode reprise)');
  assert.equal(s.get().lastCode, 'resource-exhausted');
});

test('save-status : notifySaveError émet bien l’événement découplé écouté par le bandeau', () => {
  // Contrat de câblage : la source d'échec (notifications) et le bandeau
  // (save-status) ne se connaissent que via l'événement `app:data-write-failed`.
  const notif = readFileSync(new URL('../assets/js/shared/notifications.js', import.meta.url), 'utf8');
  const status = readFileSync(new URL('../assets/js/shared/save-status.js', import.meta.url), 'utf8');
  assert.match(notif, /dispatchEvent\(new CustomEvent\('app:data-write-failed'/);
  assert.match(status, /addEventListener\('app:data-write-failed'/);
});
