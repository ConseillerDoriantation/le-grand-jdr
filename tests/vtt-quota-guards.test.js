import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const readSource = url => readFileSync(url, 'utf8').replace(/\r\n/g, '\n');
const firestore = readSource(new URL('../assets/js/data/firestore.js', import.meta.url));
const sharedPresence = readSource(new URL('../assets/js/shared/presence.js', import.meta.url));
const layout = readSource(new URL('../assets/js/core/layout.js', import.meta.url));
const presence = readSource(new URL('../assets/js/features/vtt/vtt-presence.js', import.meta.url));
const chat = readSource(new URL('../assets/js/features/chat.js', import.meta.url));
// pages.js + modules extraits (statistiques, console MJ) chargés à la demande.
const pages = ['pages', 'statistics', 'admin-console']
  .map(name => readSource(new URL(`../assets/js/features/${name}.js`, import.meta.url)))
  .join('\n');
const vtt = readSource(new URL('../assets/js/features/vtt/vtt.js', import.meta.url));
const tray = readSource(new URL('../assets/js/features/vtt/vtt-tray.js', import.meta.url));
const vttChat = readSource(new URL('../assets/js/features/vtt/vtt-chat.js', import.meta.url));
const adventure = readSource(new URL('../assets/js/core/adventure.js', import.meta.url));
const navigation = readSource(new URL('../assets/js/core/navigation.js', import.meta.url));
const ruler = readSource(new URL('../assets/js/features/vtt/vtt-ruler.js', import.meta.url));
const rules = readSource(new URL('../docs/firestore-rules.md', import.meta.url));

test('la présence est limitée au VTT et ses lecteurs ne restent pas actifs globalement', () => {
  const lazyCollections = firestore.match(/_LAZY_SESSION_COLLECTIONS = new Set\(\[([\s\S]*?)\]\);/)?.[1] || '';
  assert.doesNotMatch(lazyCollections, /['"]presence['"]/);
  assert.match(sharedPresence, /STATE\.currentPage !== 'vtt'/);
  assert.match(sharedPresence, /app:page-changed/);
  assert.doesNotMatch(layout, /subscribeCollection\('presence'/);
  assert.match(presence, /subscribeCollection\('presence'/);
  assert.match(firestore, /where\('lastSeen', '>', recent\), orderBy\('lastSeen', 'desc'\), limit\(200\)/);
  assert.match(firestore, /if \(col === 'presence' [^\n]*\) return _subscribePresence\(path, callback\)/);
  assert.match(firestore, /if \(feed === _presenceFeed && !feed.observers.size\) _stopPresenceFeed\(\);/);
  assert.match(chat, /subscribeCollection\('presence'/);
  assert.doesNotMatch(presence, /setInterval\(_presWrite|_pingRef\(_presUid\)/);
  assert.doesNotMatch(vtt, /d\.data\(\)\.pres/);
  assert.match(rules, /match \/presence\/\{uid\}[\s\S]*?allow create, update:[\s\S]*?allow delete:[\s\S]*?isAdvAdmin\(adventureId\)/);
});

test('préparation, aperçu des fusions et laboratoire : aucun accès réseau sur les interactions locales', () => {
  const cached = firestore.match(/export function getCachedDocData\([^]*?\n\}/)?.[0];
  assert.ok(cached);
  assert.match(cached, /_liveDocs\.get\(/);
  assert.match(cached, /_cacheGet\(/);
  const localOnly = [
    'features/vtt/vtt-session-context', 'features/vtt/vtt-preparation', 'shared/table-session',
    'features/characters/build-lab', 'shared/build-lab',
    'features/stats-session-merge', 'shared/stats-session-groups',
  ].map(name => readSource(new URL(`../assets/js/${name}.js`, import.meta.url)));
  for (const src of [cached, ...localOnly]) {
    assert.doesNotMatch(src, /\b(?:getDocs?|getDocData(?:Silent)?|loadStats|loadCollection(?:Where)?|onSnapshot|subscribe(?:Doc|Collection)|watch(?:Page)?(?:Doc|Collection)?|saveDoc|mutateInCol|updateInCol)\s*\(/);
  }
});

test('bilan MJ : reprend le butin en mémoire et ne parcourt pas le journal du VTT', () => {
  const review = readSource(new URL('../assets/js/features/vtt/vtt-session-review.js', import.meta.url));
  assert.match(review, /peekTableLoot\(\)\s*\|\|\s*getDocData\('vtt',\s*'loot'/);
  assert.doesNotMatch(review, /['"]vttLog(?:Gm)?['"]|\b(?:loadCollection|subscribeDoc|subscribeCollection|onSnapshot|setInterval)\s*\(/);
});

test('les interactions continues limitent les écritures tout en forçant leur état final', () => {
  assert.match(vtt, /const KEYBOARD_REMOTE_SYNC_MS = 600/);
  assert.match(ruler, /const MJ_RULER_THROTTLE = 600/);
  assert.match(ruler, /export function _endRuler\(\) \{[\s\S]*?_flushMjRulerBroadcast\(\{ final: true \}\)/);
});

test('un quota épuisé produit un message explicite et non une avalanche de notifications', () => {
  assert.match(firestore, /code === 'resource-exhausted'/);
  assert.match(firestore, /now - _lastQuotaNoticeAt > 60_000/);
});

test('le journal historique des stats est compacté une seule fois et seulement par le MJ', () => {
  assert.match(pages, /if \(!STATE\.isAdmin\) return \{ rollups: rollup\.scopes/);
  assert.match(pages, /if \(!STATE\.isAdmin\) return \{ rollups: null, logs: \[\], loaded: false \}/);
  assert.match(pages, /_statsClaimRollupLease\(\)/);
  assert.match(firestore, /export async function claimDocumentLease/);
});

test('entrer dans une aventure ne précharge plus les collections éditoriales lourdes', () => {
  const eagerCollections = firestore.match(/_SESSION_COLLECTIONS = \[([\s\S]*?)\];/)?.[1] || '';
  const eagerDocs = firestore.match(/_SESSION_DOCS = \[([\s\S]*?)\];/)?.[1] || '';
  assert.doesNotMatch(eagerCollections, /['"]quests['"]/);
  assert.doesNotMatch(eagerCollections, /characterPages|worldPages|bestiary/);
  assert.equal(eagerDocs.trim(), '');
  assert.doesNotMatch(adventure, /\binitCharacterPages\(\)|\binitWorldPages\(\)/);
  assert.doesNotMatch(navigation, /initCharacterPages\(/);
  assert.match(navigation, /page === 'world'[\s\S]*initWorldPages\(\)/);
});

test('parcours courant : profils, messages et catalogue des émotes restent ciblés', () => {
  const profile = readSource(new URL('../assets/js/features/characters/profil.js', import.meta.url));
  const repo = readSource(new URL('../assets/js/data/chat-repo.js', import.meta.url));
  const store = readSource(new URL('../assets/js/shared/live-page-store.js', import.meta.url));
  const roster = readSource(new URL('../assets/js/features/players.js', import.meta.url));
  const tabs = readSource(new URL('../assets/js/features/characters/tabs.js', import.meta.url));
  assert.doesNotMatch(roster, /initCharacterPages\(/);
  assert.match(roster, /if \(item\.afficherBio && item\.charId\) \{\s+const status = ensureCharacterPage\(item\.charId\)/);
  assert.match(tabs, /loadCollectionWhere\('players', 'charId', '==', c\.id, \{ preferQuery:true, throwOnError:true \}\)/);
  assert.match(profile, /ensureCharacterPage\(c.id\)/);
  assert.match(store, /subscribeDoc\(collection, id,/);
  assert.match(store, /subscribeCollection\(collection, \(docs\) => \{\s+stopSingles\(\);/);
  assert.match(chat, /_subscribeAdv\(_open \? 0 : _reads\[ADV\]\)/);
  assert.match(chat, /if \(_advPreview\) _subscribeAdv\(\)/);
  assert.match(repo, /where\('at', '>', new Date\(since\)\)/);
  assert.match(firestore, /_LAZY_SESSION_DOCS = new Set\(\[[^\]]*'world\/vtt_emotes'/);
});

test('le VTT ne charge le catalogue complet du bestiaire que si son onglet est ouvert', () => {
  assert.doesNotMatch(vtt, /if \(STATE\.isAdmin\) void _loadBestiaryCatalog\(\)/);
  assert.match(vtt, /data\?\.beastId && data\.pageId === VS\.activePage\?\.id/);
  assert.match(tray, /tab === 'bestiary'[\s\S]*_loadBestiaryCatalog\(\)/);
});

test('consulter ou distribuer le butin ne charge pas la boutique du MJ', () => {
  const loot = readSource(new URL('../assets/js/features/vtt/vtt-loot.js', import.meta.url));
  const open = loot.slice(loot.indexOf('function _vttToggleLoot('), loot.indexOf('function _lootQtyEntry('));
  assert.match(open, /_ensureLootListener/);
  assert.doesNotMatch(open, /_ensureShopCache|loadShopData|loadCollection/);
  assert.match(loot, /getCachedCollection\('shop'\) \|\| await readShopIndex/);
  assert.match(loot, /if \(!items\) items = await loadCollection\('shop'/);
  assert.match(loot, /await getShopItemById\(b.itemId\)/);
  assert.match(loot, /_quickDeposits.has\(itemId\)/);
});

test('le journal MJ ne lit pas deux fois quatre-vingts messages pour en afficher quatre-vingts', () => {
  assert.match(vttChat, /_PUBLIC_LOG_LIMIT = 60/);
  assert.match(vttChat, /_GM_LOG_LIMIT = 20/);
  assert.doesNotMatch(vttChat, /_logGmCol\(\)[\s\S]{0,80}limit\(80\)/);
});

test('un seul flux de pions par joueur et pas de réserve intégrale au simple retour en combat', () => {
  const scene = vtt.slice(vtt.indexOf('_rebindSceneSubscriptions = () => {'), vtt.indexOf('_cancelInkGesture();', vtt.indexOf('_rebindSceneSubscriptions = () => {')));
  assert.match(scene, /filters\.push\(where\('ownerId', '==', uid\), where\('controlDelegates', 'array-contains', uid\)\)/);
  assert.match(scene, /or\(\.\.\.filters\)/);
  assert.equal((scene.match(/onSnapshot\(/g) || []).length, 1);
  assert.doesNotMatch(vtt, /VS\.session\.live \|\| VS\.session\.combat\?\.active \|\| VS\.session\.shortRest\?\.vote/);
  assert.match(vttChat, /watchTableCatalog\(_journalKey\(channel\)/);
  assert.match(vttChat, /STATE\.adventure\?\.id, STATE\.user\?\.uid, 'journal', !!STATE\.isAdmin, channel/);
});

test('le passage de round et le démarrage du combat ne réécrivent pas les tokens inchangés', () => {
  const turns = readSource(new URL('../assets/js/features/vtt/vtt-combat-turns.js', import.meta.url));
  // Un drapeau n'est réinitialisé que s'il était posé ; les deux boucles passent par le même helper.
  const flags = readSource(new URL('../assets/js/features/vtt/vtt-turn-flags.js', import.meta.url));
  assert.match(flags, /if \(token\.movedThisTurn\)\s+updates\.movedThisTurn = false;/);
  assert.equal((turns.match(/const updates = _turnResetPatch\(tokData, epoch\);/g) || []).length, 2);
  assert.match(turns, /if \(Object\.keys\(updates\)\.length\) ops\.push/);
  assert.match(turns, /offset \+= 400/);
  // Plus de b.update inconditionnel dans les boucles sur VS.tokens.
  assert.doesNotMatch(turns, /\n\s+b\.update\(_tokRef\(id\), updates\);/);
});

test('les boutons ±1 PV/PM n’écrivent qu’une fois par rafale de clics', () => {
  const body = vtt.slice(vtt.indexOf('function _vttAdjustVital('), vtt.indexOf('async function _vttSetPm('));
  assert.match(vtt, /const _VITAL_BURST_MS = 700/);
  assert.match(body, /setTimeout\(\(\) => \{ void _flushVitalBurst\(key\); \}, _VITAL_BURST_MS\)/);
  // Chaque clic ne fait plus d'appel direct au setter PV (écriture + stats + concentration).
  assert.doesNotMatch(body, /_vttSetHp\(tokenId, next\)/);
  assert.match(vtt, /function _cleanup\(\) \{[\s\S]{0,200}_flushVitalBursts\(\)/);
  // Une autre écriture pendant la rafale (attaque, coût, Max, autre client) n'est jamais écrasée.
  assert.match(vtt, /if \(!t \|\| _liveVital\(t, kind\) !== entry\.value\) return null;/);
  assert.match(vtt, /async function _vttSetHp\(tokenId,hp\) \{\n[^\n]*\n  _takeVitalBurst\(tokenId, 'PV'\);/);
});

test('la présence bat toutes les 15 min et tous les lecteurs partagent la même expiration', () => {
  assert.match(sharedPresence, /const HEARTBEAT_MS = 900_000;/);
  const ttl = readSource(new URL('../assets/js/shared/presence-ttl.js', import.meta.url));
  assert.match(ttl, /export const PRESENCE_TTL_MS = 1_200_000;/);
  assert.match(tray, /onlineTokenPlayerId\(token, VS\.characters, VS\.presence, onlineTs\)/);
  const readers = {
    chat, presence, pages,
    playerPresence:readSource(new URL('../assets/js/features/vtt/vtt-token-control.js', import.meta.url)),
    rest: readSource(new URL('../assets/js/features/vtt/vtt-rest.js', import.meta.url)),
  };
  for (const [name, src] of Object.entries(readers)) {
    assert.match(src, /PRESENCE_TTL_MS/, `${name} doit utiliser PRESENCE_TTL_MS`);
    assert.doesNotMatch(src, /lastSeen[^\n]*< ?120_?000|ms < 120000|p\.ts\) < 120_000/, `${name} : expiration codée en dur`);
  }
});

test('Ctrl+K et la page Admin ne relisent plus des catalogues entiers sans besoin', () => {
  const palette = readSource(new URL('../assets/js/features/command-palette.js', import.meta.url));
  assert.match(palette, /const shallow = await _loadEntries\(\{ deep: false \}\)/);
  assert.match(palette, /_ensureDeepEntriesForQuery\(requestedQuery\)/);
  assert.match(palette, /getCachedCollection\(col\)/);
  assert.match(pages, /loadCollectionWhere\('vttTokens', 'type', 'in', \['player', 'npc'\](?:, \{ throwOnError: true \})?\)/);
  // Les règles évaluent isAdmin() (lecture de users/{uid}) en dernier.
  assert.match(rules, /hasEmailAccess\(adv\) \|\|\s*isAdmin\(\)/);
});

test('2e passe : présence, notes, accusés de lecture et KO ennemi sans écriture superflue', () => {
  // Présence : retour au VTT après suppression → ré-annonce immédiate ; retour
  // sur l'onglet avec une présence fraîche → pas d'écriture.
  assert.match(sharedPresence, /_announced = false;[\s\S]{0,260}_lastWriteAt = 0;/);
  assert.match(sharedPresence, /if \(_announced && since < HEARTBEAT_MS\) _timer = setTimeout\(beat, HEARTBEAT_MS - since\);/);
  // Notes mini-fiche : brouillon capturé à la frappe, écrit au blur / à 1,5 s.
  const mini = readSource(new URL('../assets/js/features/vtt/vtt-mini-fiche.js', import.meta.url));
  assert.match(mini, /const _MS_NOTE_SAVE_MS = 1500;/);
  assert.match(mini, /t\.onblur = onBlur/);
  assert.match(mini, /notes\[idx\] = \{ \.\.\.notes\[idx\], titre: draft\.titre\.trim\(\) \|\| 'Sans titre', contenu: draft\.contenu \}/);
  assert.match(vtt, /void _msFlushNoteDrafts\(\);/);
  // Chat : accusé de lecture seulement s'il y a un message plus récent.
  assert.match(chat, /if \(latest <= saved\) return;/);
  // Ennemi à 0 PV : PV, inconscience, blocage de régénération et riposte dans le même impact.
  assert.match(vtt, /const reactionPatch = reactions\.patch\(\);/);
  assert.match(vtt, /\{ hp:newHp, \.\.\.\(downedConds \? \{ conditions: downedConds \} : \{\}\), \.\.\.reactionPatch \}/);
  assert.match(vtt, /targetWrite = writeImpact\(_tokRef\(curTgtData\.id\), patch\)/);
  assert.match(vtt, /\.\.\.\(downed \? \{ conditions: downed \} : \{\}\) \}\);/);
});

test('3e passe : un token relâché sur sa case et un nombre inchangé ne réécrivent rien', () => {
  const dragEnd = vtt.slice(vtt.indexOf("g.on('dragend'"), vtt.indexOf('const _isAttackTargetInRange'));
  assert.match(dragEnd, /if \(_cancelledDrag\(event\)[\s\S]+entry\.shape\.position\(_tokenCenter\(entry\.data\)\)[\s\S]+return;/);
  // Token seul : sortie avant tout updateDoc quand la case n'a pas changé.
  const sameCell = dragEnd.indexOf('Number(current.col) === c && Number(current.row) === r');
  assert.ok(sameCell > 0, 'garde « même case » absente du dragend');
  assert.ok(sameCell < dragEnd.indexOf('await _moveTo(t.id,c,r,true)'));
  const moveTo = vtt.slice(vtt.indexOf('async function _moveTo('), vtt.indexOf('export function _getCombatMoveOrigin'));
  assert.match(moveTo, /Number\(cur\.col\) === col && Number\(cur\.row\) === row\) return true;[\s\S]+await updateDoc\(_tokRef\(id\), patch\)/);
  // Groupe : les tokens immobiles sont ignorés et un groupe immobile ne commit pas.
  assert.match(dragEnd, /if \(!distance\) continue;\s+const movePatch=\{col:nc,row:nr\};/);
  assert.match(dragEnd, /if \(!moves\.length\) \{[\s\S]{0,400}_multiDragOrigin=null; return;\s+\}\s+const batch=writeBatch\(db\);/);
  // Fiche : édition inline d'un nombre sans changement de valeur.
  const inline = readSource(new URL('../assets/js/features/characters/inline-edit.js', import.meta.url));
  assert.match(inline, /if \(!c \|\| String\(val\) === cur\) \{ input\.replaceWith\(el\); return; \}/);
});

test('3e passe : les catalogues secrets du MJ ne sont relus qu’une fois par session', () => {
  const lazyCollections = firestore.match(/_LAZY_SESSION_COLLECTIONS = new Set\(\[([\s\S]*?)\]\);/)?.[1] || '';
  const eagerCollections = firestore.match(/_SESSION_COLLECTIONS = \[([\s\S]*?)\];/)?.[1] || '';
  for (const col of ['achievements_secret', 'collection_secret']) {
    assert.match(lazyCollections, new RegExp(`['"]${col}['"]`), `${col} doit être session-live (lazy)`);
    assert.doesNotMatch(eagerCollections, new RegExp(`['"]${col}['"]`), `${col} ne doit pas être amorcé à l'entrée`);
  }
});

test('3e passe : la cloche ne lit que les événements du joueur, avec repli sans index', () => {
  const qol = readSource(new URL('../assets/js/shared/global-qol.js', import.meta.url));
  const queries = readSource(new URL('../assets/js/data/firestore-queries.js', import.meta.url));
  const block = qol.slice(qol.indexOf('function _mountBastionWallNotifications'), qol.indexOf('function _pendingSpells'));
  assert.match(block, /subscribeRecentWhere\('bastionWallNotifications',\s*\{ field: 'targetUid', value: uid \},\s*\{ orderField: 'ts', max: 30 \}/);
  // Repli historique UNIQUEMENT dans onUnavailable (index absent / refus).
  assert.match(block, /onUnavailable: \(\) => \{\s*_wallNotificationUnsubs\.push\(subscribeRecentCollection\('bastionWallNotifications', onEvents,\s*\{ field: 'ts', max: 100, silent: true \}\)\);/);
  assert.equal((block.match(/subscribeRecentCollection\(/g) || []).length, 1);
  // Un désabonnement avant l'erreur ne doit jamais armer le repli.
  assert.match(queries, /if \(!active\) return;\s+active = false;/);
  assert.match(queries, /err\?\.code === 'failed-precondition'/);
});

test('3e passe : les modules feuilles n’importent que des exports existants (déploiement sûr)', () => {
  const exportsOf = (src) => {
    const names = new Set();
    for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
    for (const m of src.matchAll(/export\s*\{([\s\S]*?)\}/g)) {
      m[1].split(',').map(s => s.trim().split(/\s+as\s+/).pop().trim()).filter(Boolean).forEach(n => names.add(n));
    }
    return names;
  };
  const read = rel => readSource(new URL(`../assets/js/${rel}`, import.meta.url));
  const leaves = { 'data/firestore-queries.js': read('data/firestore-queries.js') };
  for (const [file, src] of Object.entries(leaves)) {
    for (const m of src.matchAll(/import\s*\{([\s\S]*?)\}\s*from\s*'([^']+)'/g)) {
      const target = new URL(m[2], new URL(`../assets/js/${file}`, import.meta.url));
      const available = exportsOf(readSource(target));
      m[1].split(',').map(s => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean).forEach(name => {
        assert.ok(available.has(name), `${file} importe « ${name} » absent de ${m[2]}`);
      });
    }
  }
});

test('la pastille du Mur du Bastion reste à l’écoute après une navigation', () => {
  const signal = readSource(new URL('../assets/js/shared/bastion-signal.js', import.meta.url));
  const lazyDocs = firestore.match(/_LAZY_SESSION_DOCS = new Set\(\[([\s\S]*?)\]\);/)?.[1] || '';
  // watchDoc (realtime.js) est coupé par unwatchAll() à chaque navigate().
  assert.doesNotMatch(signal, /watchDoc\(|from '\.\/realtime\.js'/);
  assert.match(signal, /_unsubActivity = subscribeDoc\('bastionWall', 'meta',/);
  // Doc session-live : un seul listener partagé, libéré au changement d'aventure.
  assert.match(lazyDocs, /'bastionWall\/meta'/);
  // Bastion désactivé : aucune lecture (refusée mais facturée).
  assert.match(signal, /if \(!isFeatureEnabled\('bastion'\)\) return;\s+_unsubActivity = subscribeDoc/);
});

test('un onglet VTT masqué coupe aussi ses flux visuels, sans rejouer l\'absence au retour', () => {
  // Registre commun avec tokens/dessins : coupure après 1 min, reprise au retour.
  assert.match(vtt, /const VTT_HIDDEN_PAUSE_MS = 60_000;/);
  assert.match(vtt, /_pauseVttStreams\(\);\n\s*\}, VTT_HIDDEN_PAUSE_MS\);/);
  assert.match(vtt, /_clearSceneSubscriptions\(\);\n\s*_pauseVttStreams\(\);/);
  assert.match(vtt, /_rebindSceneSubscriptions\?\.\(\);\n\s*_resumeVttStreams\(\);/);
  assert.match(vtt, /function _initListeners\(\) \{\n  _clearVttStreams\(\);\n  VS\.unsubs\.push\(_clearVttStreams\);/);
  // Joueur : session, scènes et présence pausables ; le MJ les garde (logique de repos court, auto-synchro).
  assert.match(vtt, /const stop = tableStream\('session',\(next,fail\) => \{\s*if \(!STATE\.isAdmin\) _rearmMjRulerRemote\(\);\s*return onSnapshot\(_sesRef\(\)[^\n]*\s*\}, onSessionSnapshot, onSceneError\);\s*return \(\) => \{ stop\(\); playerPages\?\.pause\(\); \};\n\s*\}, \{ pausable: !STATE\.isAdmin \}\);/);
  assert.match(vtt, /const key = catalogKey\('pages'\)[\s\S]*?gmSceneFeed\([\s\S]*?watchTableCatalog\(key/);
  assert.match(vtt, /if \(isSceneReelOpen\(\) \|\| hasTableCatalog\(key\)\) feed\.expand\(\);\s*else if \(startingScene\) feed\.sync\(startingScene\);/);
  assert.match(vtt, /const requestedScene = _tableReturn\?\.scene \|\| sceneRoute\?\.\[1\]/);
  assert.match(vtt, /_gmScenes\?\.sync\(requestedScene \|\| VS\.session\.activePageId \|\| startingScene\)/);
  assert.match(vtt, /!sessionReady && !startingScene && !VS\.session\.activePageId && !VS\.activePage\) \{\s*startingScene = Object\.entries\(VS\.session\.combatHolds/);
  assert.match(vtt, /_baseTokenUnsubs\.push\(watchTableCatalog\(catalogKey\(type\)/);
  assert.match(vtt, /STATE\.isAdmin \? null : playerSceneFeed\(\(id, publish\) => \{\s*return tableStream\('board',\(next,fail\) => onSnapshot\(_pgRef\(id\)/);
  assert.match(vtt, /_watchVttStream\(\(\) => \{ _startPresence\(\(\) => \{ _onlinePlayers\?\.schedule\(\); _hostDirectTable\(\); \}\); return _resetPresence; \}, \{ pausable: !STATE\.isAdmin \}\)/);
  // Visuels purs, pour tous : visée, pings, émotes.
  assert.match(vtt, /_watchVttStream\(\(\) => onSnapshot\(query\(_pingsCol\(\), where\('createdAt', '>'/);
  assert.match(vtt, /_watchVttStream\(\(\) => onSnapshot\(query\(_reactionsCol\(\), where\('createdAt', '>'/);
  // Visée : amorcée jusqu'à la confirmation serveur (montage comme retour) → aucun sceau rejoué.
  assert.match(vtt, /query\(_castingCol\(\), where\('updatedAt', '>'[\s\S]*?onSnapshot\(recent, \{ includeMetadataChanges: true \}, snap => \{\n\s*_renderRemoteCastings\(snap\.docs, !primed\);\n\s*if \(!snap\.metadata\.fromCache\) primed = true;/);
  // Jamais en pause : musique (audio en arrière-plan) et journal (aucun gain).
  assert.doesNotMatch(vtt, /_watchVttStream\(\(\) => onSnapshot\(_musicStateRef/);
  // La sidebar (statut, et son repli sur le doc de session) suit la même pause.
  assert.match(layout, /if \(!document\.hidden \|\| !_sessionUnsub\) return;\n\s*_unsubSessionWatch\(\);/);
  assert.match(layout, /function _unsubSessionWatch\(\) \{\n\s*try \{ _sessionUnsub\?\.\(\); \} catch \{[^}]*\}\n\s*_sessionUnsub = null;\n\s*try \{ _sessionFallbackUnsub\?\.\(\); \} catch \{[^}]*\}/);
  assert.match(layout, /else if \(_sessionAdventureId && !_sessionUnsub\) \{\n\s*_startSessionWatch\(\);/);
});

test('la pastille « Jouer » lit vtt/status, pas le doc chaud vtt/session', () => {
  const presence = readSource(new URL('../assets/js/features/vtt/vtt-presence.js', import.meta.url));
  // Toutes les pages : le statut seul (écrit au début et à la fin de séance).
  assert.match(layout, /_sessionUnsub = subscribeDoc\('vtt', 'status', \(d\) => \{/);
  // Session écoutée par le joueur seulement sans statut ; par le MJ, qui recale le statut.
  assert.match(layout, /if \(!d \|\| STATE\.isAdmin\) _watchSessionDoc\(adventureId\);/);
  // Recalage : MJ, en ligne, deux réponses serveur, après délai, seulement s'ils divergent.
  const outOfSync = layout.slice(layout.indexOf('function _statusOutOfSync('), layout.indexOf('function _scheduleStatusSync('));
  assert.match(outOfSync, /STATE\.isAdmin && navigator\.onLine/);
  assert.match(outOfSync, /_statusDoc !== undefined && typeof _sessionDocLive === 'boolean'/);
  assert.match(outOfSync, /\(_statusDoc \? !!_statusDoc\.live !== _sessionDocLive : _sessionDocLive\)/);
  assert.match(layout, /saveDoc\('vtt', 'status', \{ live: _sessionDocLive \}, \{ silent: true \}\)/);
  // Le flux de la règle du MJ ne repousse pas indéfiniment le recalage.
  assert.match(layout, /if \(_statusSyncTimer\) return;\n\s*_statusSyncTimer = setTimeout\(/);
  // Le MJ écrit session et statut dans le même lot (jamais l'un sans l'autre).
  assert.doesNotMatch(presence, /setDoc\(_sesRef\(\)/);
  assert.match(presence, /batch\.set\(_statusRef\(\), \{ live: true, liveSince: serverTimestamp\(\) \}, \{ merge: true \}\);\n\s*await batch\.commit\(\);/);
  assert.match(presence, /batch\.set\(_sesRef\(\), \{ live: false \}, \{ merge: true \}\);\n\s*batch\.set\(_statusRef\(\), \{ live: false \}, \{ merge: true \}\);\n\s*await batch\.commit\(\);/);
});

test('l’indicateur « écrit… » n’écoute que la conversation ouverte', () => {
  const repo = readSource(new URL('../assets/js/data/chat-repo.js', import.meta.url));
  assert.match(repo, /export function watchTyping\(convoId, onList, onError\) \{\n\s*return onSnapshot\(query\(_col\('chatTyping'\), where\('convoId', '==', convoId\)\),/);
  assert.match(chat, /_unsubTyping = watchTyping\(convoId, list => \{/);
});

test('rouvrir la scène déjà écoutée ne relance ni la requête des tokens ni celle des dessins', () => {
  const rebind = vtt.slice(vtt.indexOf('_rebindSceneSubscriptions = () => {'), vtt.indexOf('VS.unsubs.push(() => {', vtt.indexOf('_rebindSceneSubscriptions = () => {')));
  const guard = rebind.indexOf('pageId === _sceneBoundPageId && _sceneTokenUnsubs.length && _sceneAnnotUnsub && (!STATE.isAdmin || _baseTokenUnsubs.length)');
  assert.ok(guard > 0 && guard < rebind.indexOf('_sceneTokenUnsubs.splice(0)'), 'garde avant le désabonnement');
  assert.match(rebind, /_sceneBoundPageId = pageId;\n\s*\}\n\s*\};\s*$/);
  // Erreur terminale : reprise du seul flux interrompu à la demande (testée
  // dans vtt-link-health), jamais de relance implicite de l'autre flux.
  for (const key of ['pawns','art']) {
    assert.equal(rebind.split(`tableStream('${key}'`).length-1,1);
    assert.ok(rebind.includes(`restoring.add('${key}')`));
    assert.ok(rebind.includes(`snapshots.${key} = null;`));
  }
  assert.equal((rebind.match(/onSnapshot\(/g) || []).length,2);
  assert.match(vtt, /function _clearSceneSubscriptions\(\) \{[\s\S]*?_sceneSnapshots = null;\n  _sceneBoundPageId = null;\n\}/);
});

test('une rupture de concentration écrit buffs et conditions de la cible en une seule fois', () => {
  const fn = vtt.slice(vtt.indexOf('export async function _vttTriggerConcentrationSave'), vtt.indexOf('notes.concentrationLogs = deferredLogs;'));
  assert.equal((fn.match(/updateDoc\(_tokRef\(liveTd\.id\)/g) || []).length, 1);
  const write = fn.indexOf('await updateDoc(_tokRef(liveTd.id), concentrationPatch)');
  assert.ok(write > fn.indexOf('concentrationPatch.conditions ='), 'patch complet avant l’écriture');
  assert.ok(write < fn.indexOf('await _vttBreakConcentrationEffects'), 'cascade après l’écriture');
});

test('index des sons : en ligne, un index absent ou incomplet du cache attend le serveur', () => {
  const music = readSource(new URL('../assets/js/features/vtt/vtt-music.js', import.meta.url));
  assert.match(music, /onSnapshot\(_soundsIndexRef\(\), \{ includeMetadataChanges: true \}, snap => \{/);
  assert.match(music, /if \(!usable && snap\.metadata\.fromCache && navigator\.onLine\) \{ armWaiting\(\); return; \}/);
  assert.match(music, /VS\.unsubs\.push\(stopWaiting\);\n\s*armWaiting\(\);/);
  assert.match(music, /VS\.unsubs\.push\(stopWaiting\);/);
  assert.match(music, /onSnapshot\(_sonsCol\(\), \{ includeMetadataChanges: true \}/);
  assert.match(music, /if \(json === indexJson\) return;/);
  assert.match(music, /if \(!usable\) \{ useCollection\(\); return; \}/);
});

test('messagerie : un accusé de lecture en route n’est pas renvoyé', () => {
  assert.match(chat, /if \(latest <= \(Number\(_readsPending\[convoId\]\) \|\| 0\)\) \{ _readsRetry\.add\(convoId\); return; \}/);
  assert.match(chat, /_readsPending\[convoId\] = value;/);
  assert.match(chat, /&& !\(\(Number\(_readsPending\[convoId\]\) \|\| 0\) > value\)\) await _sendRead\(convoId, value, gen\);/);
  assert.match(chat, /if \(gen === _chatGen && _readsPending\[convoId\] === value\) delete _readsPending\[convoId\];/);
  assert.match(chat, /_readsSaved = \{\}; _readsPending = \{\}; _readsRetry = new Set\(\);/);
});

test('messagerie : profils des membres ni relus ni republiés pendant une réparation en cours', () => {
  assert.match(chat, /if \(_ghosts\.has\(u\) \|\| _healing\.has\(key\(u\)\)\) return false;/);
  assert.match(chat, /const key = u => `\$\{gen\}\|\$\{adv\.id\}\|\$\{u\}`;/);
  assert.match(chat, /if \(gen !== _chatGen\) return;           \/\/ session de chat remplacée/);
  assert.match(chat, /toCheck\.forEach\(u => _healing\.delete\(key\(u\)\)\);/);
});

test('présence : annonce et retrait visent l’aventure capturée au démarrage', () => {
  assert.match(sharedPresence, /_advId = advId;/);
  assert.match(sharedPresence, /const uid = _uid, advId = _advId;/);
  assert.match(sharedPresence, /deleteFromAdventureCol\(advId, 'presence', uid\)/);
  assert.match(sharedPresence, /getCurrentAdventureId\(\) !== advId \? undefined : saveDoc\('presence'/);
  assert.doesNotMatch(sharedPresence, /deleteFromCol\('presence'/);
});

test('messagerie : aperçu et image visent le fil et la génération capturés à l’envoi', () => {
  assert.doesNotMatch(chat, /_bumpConvoPreview\(/);
  assert.match(chat, /const _sendTarget = \(\) => \(\{ adv: _adv\(\), uid: _uid \}\);/);
  assert.match(chat, /bumpConvoPreview\(target\.adv, convoId, preview, senderName, target\.uid\)/);
  assert.match(chat, /_bumpConvoPreviewFor\(msg\.convoId, preview \|\| text, senderName, target\);/);
  assert.match(chat, /_bumpConvoPreviewFor\(msg\.convoId, fallback, senderName, target\);/);
  assert.match(chat, /const convoId = _openId, gen = _chatGen, reply = _replyTo, target = _sendTarget\(\);/);
  assert.match(chat, /imageId = sent\.imageId;\n\s*_imgCache\.set\(imageId, image\);/);
  assert.match(chat, /if \(imageId\) _imgCache\.delete\(imageId\);/);
  const repo = readSource(new URL('../assets/js/data/chat-repo.js', import.meta.url));
  assert.match(repo, /batch\.set\(imageRef, \{ \.\.\.image, at: serverTimestamp\(\) \}\);\n\s*batch\.set\(doc\(_col\('chatMessages'\)\), \{ \.\.\.msg, imageId: imageRef\.id, at: serverTimestamp\(\) \}\);/);
});

test('VTT : un seul choix du survivant pour les doublons de réserve', () => {
  const autosync = readSource(new URL('../assets/js/features/vtt/vtt-autosync.js', import.meta.url));
  assert.match(autosync, /const duplicateIds = _reserveDuplicateIds\(\);/);
  assert.match(autosync, /const reserveDupes    = new Set\(_reserveDuplicateIds\(\)\);/);
  assert.match(autosync, /if \(reserveDupes\.has\(data\.id\)\) \{ hasAnyToken\.add\(key\); continue; \}/);
  assert.doesNotMatch(autosync, /reserveSeen/);
  // Changement d'aventure pendant la vérification serveur : lot abandonné.
  assert.match(autosync, /const gen = _autoSyncGen;\n\s*const toksCol = _toksCol\(\);/);
  assert.match(autosync, /if \(gen !== _autoSyncGen \|\| _toksCol\(\)\.path !== toksCol\.path\) return;/);
  assert.match(autosync, /export function _resetAutoSync\(\)  \{ _autoSyncGen\+\+;/);
});
