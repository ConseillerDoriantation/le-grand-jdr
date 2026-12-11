import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NOTIF_CATEGORIES,
  NOTIF_CHANNELS,
  categoryDef,
  roleAllows,
  categoriesForRole,
  channelFlags,
} from '../assets/js/shared/notification-prefs.js';

test('roleAllows : mj réservé au MJ, player au joueur, all pour tous', () => {
  assert.equal(roleAllows('mj', true), true);
  assert.equal(roleAllows('mj', false), false);
  assert.equal(roleAllows('player', true), false);
  assert.equal(roleAllows('player', false), true);
  assert.equal(roleAllows('all', true), true);
  assert.equal(roleAllows('all', false), true);
});

test('categoriesForRole : le joueur ne voit pas les catégories MJ', () => {
  const player = categoriesForRole(false).map(c => c.id);
  assert.ok(player.includes('chat'));
  assert.ok(player.includes('bastion'));
  assert.ok(!player.includes('spellReview'), 'pas de sorts à valider pour un joueur');
  assert.ok(!player.includes('availability'));

  const mj = categoriesForRole(true).map(c => c.id);
  assert.ok(mj.includes('spellReview'));
  assert.ok(mj.includes('availability'));
  assert.ok(mj.includes('chat'));
});

test('categoriesForRole wiredOnly : seulement les catégories reliées', () => {
  // Joueur : chat + Bastion + Séances + Quêtes + Or reçu + Hauts-faits.
  // MJ : + Sorts à valider + Dispos. (Toutes les catégories sont câblées.)
  const wiredPlayer = categoriesForRole(false, { wiredOnly: true }).map(c => c.id);
  assert.deepEqual(wiredPlayer.sort(), ['achievement', 'bastion', 'chat', 'loot', 'quest', 'session']);
  const wiredMj = categoriesForRole(true, { wiredOnly: true }).map(c => c.id);
  assert.deepEqual(wiredMj.sort(), ['achievement', 'availability', 'bastion', 'chat', 'loot', 'quest', 'session', 'spellReview']);
});

test('channelFlags : off/inapp/os, os implique inApp', () => {
  assert.deepEqual(channelFlags('off'),   { value: 'off',   inApp: false, os: false });
  assert.deepEqual(channelFlags('inapp'), { value: 'inapp', inApp: true,  os: false });
  assert.deepEqual(channelFlags('os'),    { value: 'os',    inApp: true,  os: true });
});

test('channelFlags : valeur inconnue → repli', () => {
  assert.equal(channelFlags('n’importe quoi').value, 'inapp');
  assert.equal(channelFlags(undefined, 'off').value, 'off');
});

test('registre : ids uniques, canaux par défaut valides', () => {
  const ids = NOTIF_CATEGORIES.map(c => c.id);
  assert.equal(new Set(ids).size, ids.length, 'ids uniques');
  for (const c of NOTIF_CATEGORIES) {
    assert.ok(NOTIF_CHANNELS.includes(c.default), `${c.id} : défaut valide`);
    assert.equal(categoryDef(c.id), c);
  }
  assert.equal(categoryDef('inconnue'), null);
});

test('registre : une icône distincte par catégorie (les filtres du panneau 🔔 sont des icônes)', () => {
  const icons = NOTIF_CATEGORIES.map(c => c.icon);
  assert.equal(new Set(icons).size, icons.length);
  for (const c of NOTIF_CATEGORIES) {
    assert.ok(c.label && c.desc, `${c.id} : libellé et description`);
  }
});
