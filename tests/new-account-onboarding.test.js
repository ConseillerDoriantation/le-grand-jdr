import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DEFAULT_ENABLED, FREE_FEATURES } from '../assets/js/shared/features.js';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const layout = read('assets/js/core/layout.js');
const hub = read('assets/js/features/aventures.js');
const auth = read('assets/js/core/auth.js');
const firebase = read('assets/js/config/firebase.js');
const rules = read('docs/firestore-rules.md');

test('un compte sans aventure ni invitation peut créer la sienne', () => {
  const screen = layout.slice(layout.indexOf('function _renderFirstSteps')).split('\n}')[0];
  assert.match(screen, /data-action="openCreateAdventureModal">Créer une aventure</);
  assert.match(screen, /data-action="createDemoAdventure">Essayer la démo</);
  assert.match(screen, /data-action="logout"/);
  assert.match(layout, /: _renderFirstSteps\(pseudo\);/);
  assert.doesNotMatch(layout, /_renderWaiting/);
});

test('l aventure créée depuis le sélecteur s ouvre au lieu de rester derrière lui', () => {
  const shown = hub.slice(hub.indexOf('async function _showCreatedAdventure'), hub.indexOf('async function doCreateAdventure'));
  assert.match(shown, /if \(isAdventurePickerOpen\(\)\)[\s\S]*pickAdventure\(adv\.id\)[\s\S]*return;/);
  assert.equal(hub.split('await _showCreatedAdventure(adv);').length - 1, 3, 'création simple, depuis un backup, démo');
});

test('les modules activés à la création sont tous acceptés par les règles Firestore', () => {
  const list = rules.match(/function freeFeatureKeys\(\) \{\s*(?:\/\/.*\s*)*return (\[[^\]]*\])/)?.[1];
  const allowed = new Set(JSON.parse(list));
  assert.deepEqual([...FREE_FEATURES].filter(key => !allowed.has(key)), []);
  assert.deepEqual(DEFAULT_ENABLED.filter(key => !allowed.has(key)), []);
});

test('la connexion Google ne se replie pas sur une redirection vouée à l échec', () => {
  assert.match(auth, /await signInWithPopup\(auth, provider\)/);
  assert.doesNotMatch(auth, /await signInWithRedirect|getRedirectResult\(/);
  assert.doesNotMatch(firebase, /Redirect/);
  assert.doesNotMatch(auth, /réessaie par redirection/);
});
