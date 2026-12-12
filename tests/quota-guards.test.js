// Gardes de quota Firestore hors VTT (audit docs/audit-firestore-2026-12.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const readSource = url => readFileSync(url, 'utf8').replace(/\r\n/g, '\n');
const npcs = readSource(new URL('../assets/js/features/npcs.js', import.meta.url));
const recipes = readSource(new URL('../assets/js/features/recipes.js', import.meta.url));
const music = readSource(new URL('../assets/js/features/vtt/vtt-music.js', import.meta.url));

test('page PNJ : lieux et boutique ne sont lus que pour l’édition MJ', () => {
  const load = npcs.slice(npcs.indexOf('async function _load() {'), npcs.indexOf('// ── Helpers types'));
  assert.match(load, /const editor = STATE\.isAdmin;/);
  assert.match(load, /editor \? listPlaces\(\)\.catch\(\(\) => \[\]\) : \[\],/);
  assert.match(load, /editor \? loadCollection\('shop'\)\.catch\(\(\) => \[\]\) : \[\],/);
});

test('recettes : la file cumule les champs en attente et fige l’aventure', () => {
  const queue = recipes.slice(recipes.indexOf('function _rcQueue('), recipes.indexOf('function _rcSetSaved('));
  assert.match(queue, /patch: \{ \.\.\.\(pending\?\.patch \|\| \{\}\), \.\.\.patch \}/);
  // Aventure figée ET dans la clé : deux aventures ne partagent jamais une attente.
  assert.match(queue, /const adventureId = getCurrentAdventureId\(\);\n\s*const key = `\$\{adventureId\}\/\$\{col\}\/\$\{id\}`;/);
  assert.match(queue, /updateInAdventureCol\(entry\.adventureId, col, id, entry\.patch\)/);
  assert.doesNotMatch(recipes, /\bupdateInCol\(/);
});

test('nettoyage des sons manquants : une écriture par playlist touchée', () => {
  const clean = music.slice(music.indexOf('async function _vttCleanMissingSounds()'), music.indexOf('// ── Playlists'));
  assert.match(clean, /for \(const pl of _playlists\.filter\(p => \(p\.soundIds\|\|\[\]\)\.some\(id => deadIds\.has\(id\)\)\)\) \{/);
  // Retrait ciblé : un son ajouté entre-temps à la playlist n'est pas écrasé.
  assert.match(clean, /updateDoc\(_playlistRef\(pl\.id\), \{ soundIds: arrayRemove\(\.\.\.ids\) \}\)/);
  // Plus de mise à jour de playlist dans la boucle par son.
  const perSound = clean.slice(clean.indexOf('for (const s of dead)'));
  assert.doesNotMatch(perSound, /_playlistRef/);
});
