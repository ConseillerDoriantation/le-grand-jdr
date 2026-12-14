import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  cleanRelationLabel,
  compactRelation,
  compactRelations,
  pendingRelations,
  relationImage,
  relationsCompactionPatch,
  relationsNeedCompaction,
  relationKind,
  relationNameMatch,
  sortRelations,
} from '../assets/js/features/characters/relations-utils.js';

test('le tri proximité va de Allié à Hostile puis place Pas d’avis en dernier', () => {
  const source = [
    { nom: 'Sans avis', sent: '' },
    { nom: 'Hostile', sent: 'ennemi' },
    { nom: 'Allié', sent: 'lien' },
    { nom: 'Amical', sent: 'allie' },
  ];
  assert.deepEqual(sortRelations(source).map(item => item.nom), ['Allié', 'Amical', 'Hostile', 'Sans avis']);
});

test('un libellé qui répète le palier est masqué', () => {
  assert.equal(cleanRelationLabel('Hostile', 'ennemi'), '');
  assert.equal(cleanRelationLabel('  méfiant ', 'mefiance'), '');
  assert.equal(cleanRelationLabel('Rival juré', 'ennemi'), 'Rival juré');
});

test('un charId obsolète reste dans les Autres liens', () => {
  assert.equal(relationKind({ charId: 'disparu', nom: 'Ancien compagnon' }, () => null), 'free');
  assert.equal(relationKind({ charId: 'présent' }, id => id === 'présent' ? { id } : null), 'pc');
});

test('les liens sans réponse excluent soi-même et les cibles déjà notées', () => {
  const current = { id: 'me', relations: [{ charId: 'known' }] };
  const chars = [
    current,
    { id: 'known', relations: [{ charId: 'me' }] },
    { id: 'pending', relations: [{ charId: 'me', sent: 'allie' }] },
    { id: 'unrelated', relations: [] },
  ];
  assert.deepEqual(pendingRelations(current, chars).map(char => char.id), ['pending']);
});

test('la correspondance de nom ignore les accents mais respecte les mots entiers', () => {
  const candidates = [{ id: '1', nom: 'Maître Voren' }, { id: '2', nom: 'Vorenna' }, { id: '3', nom: 'Jean-Pierre' }];
  assert.equal(relationNameMatch({ nom: 'Maitre Voren' }, candidates)?.id, '1');
  assert.equal(relationNameMatch({ nom: 'Voren' }, candidates)?.id, '1');
  assert.equal(relationNameMatch({ nom: 'Pierre' }, candidates)?.id, '3');
  assert.equal(relationNameMatch({ nom: 'Ore' }, candidates), null);
});

test('le rendu Relations reste inline et ne lit les PNJ qu’à la demande', () => {
  const source = readFileSync(new URL('../assets/js/features/characters/relations.js', import.meta.url), 'utf8');
  const renderStart = source.indexOf('export function renderCharRelations');
  const renderEnd = source.indexOf('export function relationPendingCount', renderStart);
  assert.match(source.slice(renderStart, renderEnd), /class=\"rl\"/);
  assert.doesNotMatch(source.slice(renderStart, renderEnd), /loadCollection\(/);
  assert.match(source, /getCachedCollection\('npcs'\)/);
  assert.match(source, /setTimeout\(\(\) => \{[\s\S]*600/);
  assert.doesNotMatch(source, /onclick=/);
});

test('le répertoire et les deux avis partagent la largeur puis alternent sur mobile', () => {
  const css = readFileSync(new URL('../assets/css/characters.css', import.meta.url), 'utf8');
  assert.match(css, /\.rl\s*\{[^}]*width:100%; max-width:none/);
  assert.match(css, /\.journal-shell\s*\{[^}]*width:100%; min-width:0/);
  assert.match(css, /\.rl-split\s*\{[^}]*grid-template-columns:clamp\(315px,30%,540px\) minmax\(0,1fr\)/);
  assert.match(css, /\.rl-ed\s*\{[^}]*grid-template-columns:minmax\(0,1\.68fr\) minmax\(0,1fr\)/);
  assert.match(css, /@container contacts \(max-width:1160px\)\s*\{\s*\.rl-ed\s*\{\s*grid-template-columns:minmax\(0,1fr\)/);
  assert.match(css, /@container contacts \(max-width:739px\)[\s\S]*\[data-detail=false\] \.rl-detail, \.rl-split\[data-detail=true\] \.rl-index \{ display:none/);
});

test('le lien Réseau ouvre les liens déclarés et garde une route partageable sans sélection', () => {
  const relations = readFileSync(new URL('../assets/js/features/characters/relations.js', import.meta.url), 'utf8');
  const players = readFileSync(new URL('../assets/js/features/players.js', import.meta.url), 'utf8');
  assert.match(relations, /data-nav-sub=\"relations\/characters\/\$\{encodeURIComponent\(c\.id\)\}\/declared\"/);
  assert.match(players, /selected \|\| '\/_'[^\n]*\/declared/);
  assert.match(players, /second !== '_'/);
});

test('une relation PNJ ne garde pas de copie du portrait, sans rien perdre d’autre', () => {
  const heavy = `data:image/jpeg;base64,${'A'.repeat(50_000)}`;
  const relations = [
    { nom: 'Mila', npcId: 'npc-1', img: heavy, sent: 'lien', sentiment: 'Pacte', note: 'Dette de sang', role: 'Sœur' },
    { nom: 'Compagnon', charId: 'pc-1', img: '', sent: 'allie' },
    { nom: 'Inconnu', img: 'https://exemple.test/libre.png', note: 'Sans fiche' },
  ];
  assert.equal(relationsNeedCompaction(relations), true);
  const compacted = compactRelations(relations);
  assert.deepEqual(compacted[0], { nom: 'Mila', npcId: 'npc-1', sent: 'lien', sentiment: 'Pacte', note: 'Dette de sang', role: 'Sœur' });
  assert.equal(compacted[1], relations[1], 'relation PJ inchangée');
  assert.equal(compacted[2], relations[2], 'image d’une relation libre conservée');
  assert.equal(relations[0].img, heavy, 'pas de mutation de la source');
  assert.ok(JSON.stringify(compacted).length < 500);
  assert.equal(relationsNeedCompaction(compacted), false);
  assert.equal(compactRelations(compacted), compacted, 'idempotent : même tableau');
  assert.equal(compactRelation(null), null);
});

test('le portrait d’une relation PNJ est lu sur la fiche PNJ, copie historique en repli', () => {
  const npcs = new Map([['npc-1', { id: 'npc-1', imageUrl: 'data:image/jpeg;base64,PNJ' }]]);
  const getNpc = id => npcs.get(id) || null;
  assert.equal(relationImage({ npcId: 'npc-1' }, getNpc), 'data:image/jpeg;base64,PNJ');
  assert.equal(relationImage({ npcId: 'npc-1', img: 'ancienne' }, getNpc), 'data:image/jpeg;base64,PNJ');
  assert.equal(relationImage({ npcId: 'absent', img: 'ancienne' }, getNpc), 'ancienne');
  assert.equal(relationImage({ npcId: 'absent' }, getNpc), '');
  assert.equal(relationImage({ nom: 'Libre', img: 'libre.png' }, getNpc), 'libre.png');
});

test('les écritures de relations ne recopient plus le portrait PNJ', () => {
  const relations = readFileSync(new URL('../assets/js/features/characters/relations.js', import.meta.url), 'utf8');
  const npcs = readFileSync(new URL('../assets/js/features/npcs.js', import.meta.url), 'utf8');
  const firestore = readFileSync(new URL('../assets/js/data/firestore.js', import.meta.url), 'utf8');
  assert.doesNotMatch(relations, /img:\s*kind === 'npc'/);
  assert.doesNotMatch(npcs, /img:\s*n\.imageUrl/);
  assert.match(relations, /c\.relations = compactRelations\(/);
  assert.match(firestore, /relationsNeedCompaction\(c\.relations\)/);
});

test('l’achat allège la fiche dans la même écriture si elle porte encore des portraits PNJ', () => {
  const heavy = { relations: [{ nom: 'Mila', npcId: 'npc-1', img: 'data:image/jpeg;base64,AAAA', note: 'Pacte' }] };
  assert.deepEqual(relationsCompactionPatch(heavy), { relations: [{ nom: 'Mila', npcId: 'npc-1', note: 'Pacte' }] });
  assert.deepEqual(relationsCompactionPatch({ relations: [{ nom: 'Libre', img: 'libre.png' }] }), {});
  assert.deepEqual(relationsCompactionPatch({ relations: [{ nom: 'Mila', npcId: 'npc-1' }] }), {});
  assert.deepEqual(relationsCompactionPatch(null), {});

  const shop = readFileSync(new URL('../assets/js/features/shop.js', import.meta.url), 'utf8');
  const commit = shop.slice(shop.indexOf('async function _commitPurchaseDraft'), shop.indexOf('function _cartAdd'));
  assert.match(commit, /const payload = \{[\s\S]*\.\.\.relationsCompactionPatch\(char\),[\s\S]*\};\s*const updates = \[\{ col: 'characters'/);

  const firestore = readFileSync(new URL('../assets/js/data/firestore.js', import.meta.url), 'utf8');
  assert.match(firestore, /\.then\(\(\) => \{\s*c\.relations = relations;/, 'mémoire allégée seulement après succès');
  assert.match(firestore, /permission-denied'\) _relationsCompactAttempted\.delete\(relKey\)/);
});
