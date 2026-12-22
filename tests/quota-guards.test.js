// Gardes de quota Firestore hors VTT (audit docs/audit-firestore-2026-12.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const readSource = url => readFileSync(url, 'utf8').replace(/\r\n/g, '\n');
const npcs = readSource(new URL('../assets/js/features/npcs.js', import.meta.url));
const recipes = readSource(new URL('../assets/js/features/recipes.js', import.meta.url));
const music = readSource(new URL('../assets/js/features/vtt/vtt-music.js', import.meta.url));
const bastion = readSource(new URL('../assets/js/features/bastion.js', import.meta.url));
const bestiary = readSource(new URL('../assets/js/features/bestiary.js', import.meta.url));
const places = readSource(new URL('../assets/js/features/map/data/places.repo.js', import.meta.url));

test('la cloche reçoit les révélations sans amorcer la galerie complète', () => {
  const alerts = readSource(new URL('../assets/js/shared/global-qol.js', import.meta.url));
  const gallery = readSource(new URL('../assets/js/features/achievements.js', import.meta.url));
  assert.doesNotMatch(alerts, /subscribeCollection\('achievements'/);
  assert.match(alerts, /subscribeRecentCollection\('achievements'[\s\S]*?field: 'revealedAt', since: new Date\(.+?\), max: 16/);
  assert.match(gallery, /!payload\.secret && \(!id \|\| ex\?\.secret\)/);
  assert.match(gallery, /revealedAt: serverTimestampValue\(\)/);
});

test('page PNJ : aucun article chargé à la consultation, même pour le MJ', () => {
  const load = npcs.slice(npcs.indexOf('async function _load() {'), npcs.indexOf('// ── Helpers types'));
  assert.match(load, /const editor = STATE\.isAdmin;/);
  assert.match(load, /editor \? listPlaces\(\)\.catch\(\(\) => \[\]\) : \[\],/);
  assert.doesNotMatch(load, /loadCollection\('shop'|loadWeaponFormats\(|loadDamageTypes\(/);
  const picker = npcs.slice(npcs.indexOf('async function _loadNpcCatalogue('), npcs.indexOf('function _npcRerenderEquipPicker('));
  assert.equal((npcs.match(/loadCollection\('shop'/g) || []).length, 1);
  assert.match(picker, /if \(_npcIsPlayerView\(\) \|\| !control\) return false;[\s\S]*loadCollection\('shop'/);
  assert.match(picker, /STATE\.currentPage !== 'npcs' \|\| STATE\.adventure\?\.id !== adventure/);
  assert.match(picker, /async function _npcOpenEquipPicker[\s\S]*await _loadNpcCatalogue\(btn\)/);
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

test('Mur du Bastion : un accusé par visite, puis seulement sur activité nouvelle, relancé après un refus', () => {
  const seen = bastion.slice(bastion.indexOf('function _wallMarkSeen() {'), bastion.indexOf('function _wallMentionSuggestions('));
  assert.match(seen, /if \(STATE\.currentPage !== 'bastion' \|\| STORE\.tab !== 'mur'\) return;/);
  // La pastille et le seuil local suivent chaque rendu, avant le test d'activité.
  assert.match(seen, /const seenAt = bastionWallReadThrough\(bastionWallLastActivity\(posts, _wallComments\)\);/);
  assert.match(seen, /rememberBastionWallRead\(seenAt\);[\s\S]*const sig =/);
  assert.match(seen, /const elapsed = now - _wallSeenWriteAt;/);
  // Activité par id et version (une publication à l'horloge en retard compte).
  assert.match(seen, /const sig = _wallActivitySig\(posts, _wallComments\);\n\s*if \(sig === _wallSeenSig\) return;/);
  assert.match(bastion, /posts\.map\(post => `\$\{post\.id\}:\$\{post\.ts \|\| 0\}:\$\{post\.updatedAt \|\| 0\}`\)/);
  // Un refus ne relâche la garde que s'il vient du dernier envoi.
  assert.match(seen, /const send = \+\+_wallSeenSend;/);
  assert.match(seen, /if \(send === _wallSeenSend && _wallSeenSig === sig\) _wallSeenSig = null;/);
  assert.match(seen, /lastActivityAt: bastionWallLastActivity\(posts, _wallComments\),/);
  // Visite détectée au rendu (tous les chemins d'onglet), minuteur annulé en la quittant.
  const track = bastion.slice(bastion.indexOf('function _wallTrackVisit(tab) {'), bastion.indexOf('function _wallActivitySig('));
  assert.match(track, /if \(tab !== 'mur' \|\| _wallRenderedTab !== 'mur'\) \{\n\s*clearTimeout\(_wallSeenTimer\);\n\s*_wallSeenTimer = null;\n\s*_wallSeenSig = null;/);
  assert.match(bastion, /const tab = _bsGetTab\(\);\n\s*_wallTrackVisit\(tab\);/);
  assert.match(bastion, /_wallTrackVisit\(null\); \/\/ nouvelle visite du Bastion/);
  assert.match(bastion, /document\.addEventListener\('app:page-changed', \(\) => _wallTrackVisit\(null\)\);/);
});

test('bestiaire : la file d’édition vise l’aventure et le bestiaire de la modification', () => {
  const queue = bestiary.slice(bestiary.indexOf('const _bstPending = new Map();'), bestiary.indexOf('// Auto-save generique'));
  assert.match(queue, /const _bstPendingKey = id => `\$\{getCurrentAdventureId\(\)\}\/\$\{_bstCol\(\)\}\/\$\{id\}`;/);
  assert.match(queue, /adventureId: getCurrentAdventureId\(\), col: _bstCol\(\), id,/);
  assert.match(queue, /patch: \{ \.\.\.\(_bstPending\.get\(key\)\?\.patch \|\| \{\}\), \.\.\.patch \}/);
  assert.match(queue, /updateInAdventureCol\(adventureId, col, id, patch\)/);
  // Patch optimiste rejoué seulement si le même bestiaire est encore affiché.
  assert.match(queue, /if \(adventureId !== getCurrentAdventureId\(\) \|\| col !== _bstCol\(\)\) return;/);
  assert.doesNotMatch(bestiary, /Object\.keys\(_bstPending\)|_bstPending\[|_bstPending\.size/);
  // Rendu en direct suspendu seulement par une attente du bestiaire affiché.
  assert.match(bestiary, /entry\.adventureId === getCurrentAdventureId\(\) && entry\.col === _bstCol\(\)/);
  assert.match(bestiary, /if \(_bstHasPendingHere\(\)\) return true;/);
});

test('carte : le nettoyage d’un lieu legacy vise l’aventure de la sauvegarde et n’est plus refait après succès', () => {
  const save = places.slice(places.indexOf('export async function savePlace('), places.indexOf('export async function removePlace('));
  assert.ok(save.indexOf('const adventureId = getCurrentAdventureId();') < save.indexOf('await saveDoc('));
  assert.match(save, /await deleteFromAdventureCol\(adventureId, LEGACY_COL, place\.id\);\n\s*place\._legacy = false;/);
  assert.doesNotMatch(save, /deleteFromCol\(/);
});

test('coffre du Bastion : un transfert rejoué après un commit réussi n’écrit rien', () => {
  const transfer = bastion.slice(bastion.indexOf('async function _bastionChestTransfer('), bastion.indexOf('async function _bastionDoDeposit('));
  assert.match(transfer, /if \(bastionTransferApplied\(raw, transferId\)\) \{[\s\S]*?const character = Object\.fromEntries\(\['inventaire', 'equipement', 'statsBonus', 'inventoryHistory'\][\s\S]*?return \{ result: \{ character, message: [^}]+\}, writes: \[\] \};/);
  // Les trois chemins (dépôt modale, Ma besace, retrait) passent leur id.
  assert.match(bastion, /\{ deposit: true, onSuccess, transferId: id,/);
  assert.match(bastion, /entryId: coffreId, amount: qte, actorUid, id, now,\n\s*\}\), \{ transferId: id \}\);/);
});
