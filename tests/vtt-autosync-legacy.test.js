import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const autosync = readFileSync(new URL('../assets/js/features/vtt/vtt-autosync.js', import.meta.url), 'utf8');
const vtt = readFileSync(new URL('../assets/js/features/vtt/vtt.js', import.meta.url), 'utf8');

test('un token historique sans type est réparé au lieu de faire disparaître son personnage', () => {
  assert.match(autosync, /const existing = byEntity\.get\(entry\[field\]\);/);
  assert.match(autosync, /const expectedType = entry\.characterId \? 'player' : 'npc';/);
  assert.match(autosync, /if \(data\.type !== expectedType\) patch\.type = expectedType;/);
  assert.match(autosync, /toRepair\.push\(\{ id: existing\.id, patch \}\)/);
  assert.match(autosync, /for \(const \{ id, patch \} of toRepair\) batch\.update\(doc\(toksCol, id\), patch\);/);
});

test('la réparation conserve le listener borné de la Distribution', () => {
  assert.match(vtt, /const byType = where\('type', '==', type\);/);
  assert.match(vtt, /const filter = !players \? or\(byType, where\('improvised', '==', true\)\)\s+: shared \? or\(byType, where\('pageId', '==', shared\)\) : byType;/);
  assert.match(vtt, /onSnapshot\(query\(_toksCol\(\), filter\), \{includeMetadataChanges:true\}/);
  assert.match(vtt, /playerReserveGate\(\(\) => watchRoster\('player'\)/);
  assert.match(vtt, /bindPlayers\(\);\s+if \(npcReserveWanted\) watchRoster\('npc'\);/);
  assert.match(vtt, /getDocsFromServer\(query\(_toksCol\(\), where\('characterId','in',ids\)\)\)/);
  assert.doesNotMatch(vtt, /onSnapshot\(_toksCol\(\)/);
  assert.match(autosync, /where\(field, 'in', ids\)/);
  assert.match(autosync, /toCreate\.slice\(i, i \+ 30\)/);
  assert.match(autosync, /snap\.metadata\?\.fromCache \|\| snap\.metadata\?\.hasPendingWrites/);
  assert.doesNotMatch(autosync, /limit\(1\)/);
});
