import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { adventureGroups } from '../assets/js/features/story-reading.js';
import { PRESENTATION_GROUPS, presentationGallerySlots, presentationFlag, presentationIdentity, presentationImageUrl as urlFor } from '../assets/js/shared/presentation.js';

const players = readFileSync(new URL('../assets/js/features/players.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../assets/css/players.css', import.meta.url), 'utf8');
const navigation = readFileSync(new URL('../assets/js/core/navigation.js', import.meta.url), 'utf8');

test('la page Joueurs ouvre la galerie et conserve le registre maître-détail', () => {
  assert.match(players, /viewMode:\s*'gallery'/);
  assert.match(players, /pp-register-layout/);
  assert.match(css, /grid-template-columns:\s*290px minmax\(0,\s*1fr\)/);
  assert.doesNotMatch(players, /viewMode: STORE\.viewMode/);
});

test('sans sous-route Joueurs revient à la galerie, tout en restaurant les liens et le registre explicites', async () => {
  const store = { detailSection: 'presentation' };
  const rendered = [];
  const loads = [];
  let sub = 'register/p1/companions';
  const render = runInNewContext(`
    ${players.slice(players.indexOf('const _PLAYER_VIEWS'), players.indexOf('document.addEventListener(\'app:route-sub-changed\''))}
    ${players.slice(players.indexOf('async function _loadRosterContext('), players.indexOf('let _detailSectionObserver')).replace('export async function renderPlayersPage', 'async function renderPlayersPage')}
    renderPlayersPage;
  `, {
    STORE: store, STATE: { user: { uid: 'user' } }, document: { getElementById: () => ({}) },
    _viewScope: () => 'a:user', _restoreRosterPreferences: () => {},
    getRouteSub: () => sub, setRouteSub: () => {}, _bindRosterKeyboard: () => {}, _initSortable: () => {},
    loadCollection: async name => { loads.push(name); return []; }, _buildDataset: () => [{ id: 'p1', ownerUid: 'user' }],
    _renderView: () => rendered.push([store.viewMode, store.detailSection]),
    _watchRoster: () => {}, adventureGroups,
  });
  await render();
  assert.deepEqual(loads.splice(0), ['players','characters','story','quests','achievements']);
  sub = 'relations/players';
  await render();
  assert.deepEqual(loads.splice(0), ['players','characters','story','quests']);
  sub = '';
  await render();
  assert.deepEqual(loads, ['players','characters'], 'aucune lecture des quêtes, des biographies ou des faits pour la galerie');
  assert.deepEqual(rendered, [['register', 'companions'], ['relations', 'presentation'], ['gallery', 'presentation']]);
});

test('les trois vues et les quatre sections continues partagent la même sélection', () => {
  assert.match(players, /\['gallery', 'Galerie'/);
  assert.match(players, /\['register', 'Registre'/);
  assert.match(players, /\['relations', 'Liens du groupe'/);
  assert.match(players, /data-detail-section="presentation"/);
  assert.match(players, /data-detail-section="gallery"/);
  assert.match(players, /data-detail-section="chronicle"/);
  assert.match(players, /data-detail-section="companions"/);
  assert.match(players, /new IntersectionObserver/);
  assert.match(players, /rootMargin: '-90px 0px -55% 0px'/);
});

test('la navigation clavier et la recherche rapide restent disponibles', () => {
  assert.match(players, /event\.key === '\/'/);
  assert.match(players, /\['ArrowDown', 'j'\]/);
  assert.match(players, /\['ArrowUp', 'k'\]/);
  assert.match(players, /\^\[1-4\]\$/);
  assert.match(players, /event\.key === 'Escape'/);
  assert.match(players, /event\.key === 'Enter' && STORE\.viewMode === 'gallery'/);
});

test('le responsive passe de la liste au détail sous 860 px', () => {
  assert.match(css, /@media \(max-width:860px\)/);
  assert.match(css, /\.pp-register-layout\.is-mobile-detail \.pp-register-rail\s*\{\s*display:\s*none/);
  assert.match(css, /\.pp-mobile-list/);
});

test('le CSS Joueurs est chargé seulement avec la feature', () => {
  assert.match(navigation, /players:\s*\['histoire\.css', 'players\.css'\]/);
  assert.doesNotMatch(players, /subscribeCollection\('presence'/);
});

test('la chronique dépend uniquement des groupes encore existants du personnage', () => {
  assert.match(players, /function _missionGroupsForChar\(missionId, currentCharId\)/);
  assert.match(players, /\.filter\(ev => _missionGroupsForChar\(ev\.id, currentCharId\)\.length > 0\)/);
  assert.match(players, /const ids = _missionGroupMemberIds\(mission\.id, currentCharId\)/);
  assert.doesNotMatch(players, /\(mission\.participants \|\| \[\]\)\.forEach/);
});

test('la présentation et son éditeur utilisent le même texte enrichi, sans diaporama', () => {
  assert.match(players, /get content\(\) \{ return characterBiographyHtml\(char, pres\); \}/);
  assert.match(players, /const content = item\.afficherBio \? item\.content : '';\s*return content\?\.trim\(\)\s*\? richTextContentHtml/);
  assert.match(players, /function _ppBiographyEditorHtml\(char, presentation\) \{\s*const html = characterBiographyHtml\(char, presentation\)/);
  assert.match(players, /linkedChar && bioHtml !== null[\s\S]*?saveCharacterProfileBio\(charId, bioHtml/);
  assert.doesNotMatch(players, /renderFreePageHtml|fullscreenPresentation/);
});

test('Profil et Joueurs : même ordre des champs, formats historiques et valeurs nulles', () => {
  const values = [['Signe', 'Aigle'], { key:'Yeux', value:'Bleus' }, { k:'Âge', v:0 }, { k:'Taille', v:' ' }, null];
  assert.deepEqual(presentationIdentity(values), [{ k:'Âge', v:'0' }, { k:'Yeux', v:'Bleus' }, { k:'Signe', v:'Aigle' }]);
  assert.deepEqual(presentationIdentity(values, { includeEmpty:true }).filter(e => e.v.trim()), presentationIdentity(values));
  assert.deepEqual(presentationIdentity(undefined), []);
});

test('la présentation garde le contenu enrichi et n’affiche pas de colonne vide', () => {
  const bio = '<h2>Origines</h2><p>Une <em>ancienne</em> histoire.<br>En deux lignes.</p><blockquote>Un serment.</blockquote><ul><li>Un indice</li></ul>';
  const reads = [];
  const render = runInNewContext(`
    ${players.slice(players.indexOf('function _biographyMessage('), players.indexOf('function _missionStatus('))}
    _presentationHtml;
  `, {
    presentationIdentity, _ppIcon: () => '', _esc: value => value, _canManageItem: () => false,
    ensureCharacterPage(id) { reads.push(id); return 'ready'; },
    richTextContentHtml: ({ html, className }) => `<div class="rte-content rtc ${className}">${html}</div>`,
  });
  const item = { afficherBio: true, content: bio, identity: [['Lieu', 'Le port']] };
  const alone = render(item);
  assert.ok(alone.includes(bio));
  assert.doesNotMatch(alone, /<aside|has-aside/);
  const withIdentity = render({ ...item, afficherIdentite: true });
  assert.match(withIdentity, /pp-presentation-layout has-aside/);
  assert.match(withIdentity, /<dd>Le port<\/dd>/);
  const hidden = render({ ...item, charId:'c1', afficherBio: false });
  assert.equal(reads.length, 0, 'aucune lecture si le récit est masqué');
  render({ ...item, charId:'c2' });
  assert.deepEqual(reads, ['c2']);
  assert.doesNotMatch(hidden, /<h2>Origines/);
  assert.match(hidden, /Présentation masquée/);
  assert.doesNotMatch(css, /\.pp-detail-bio[^\n]*::first-letter/);
});

test('la lightbox garde les flèches pour sa propre galerie', () => {
  assert.match(players, /if \(document\.getElementById\('pp-lightbox'\)\) return/);
  const viewer = readFileSync(new URL('../assets/js/shared/image-lightbox.js', import.meta.url), 'utf8');
  assert.match(players, /openImageLightbox\(\{ photos:item\.gallery/);
  assert.match(viewer, /document\.addEventListener\('keydown', onKey, true\)/);
  assert.match(viewer, /e\.stopImmediatePropagation\(\)/);
  assert.match(viewer, /document\.removeEventListener\('keydown', onKey, true\)/);
});

test('la galerie utilise une grille adaptative et retrouve son tri manuel', () => {
  assert.match(players, /class="pp-gallery-toolbar"/);
  assert.match(players, /class="pp-gallery-grid"/);
  assert.doesNotMatch(players, /Grouper par joueur|toggleGrouped|STORE\.grouped|_savedView\.grouped|pp-gallery-group/);
  assert.match(css, /\.pp-gallery-screen \{[^}]*width: 100%;[^}]*padding: 0 clamp\(16px,2vw,36px\)/);
  assert.match(css, /\.pp-gallery-grid \{[^}]*repeat\(auto-fill,minmax\(clamp\(188px,18vw,315px\),1fr\)\)/);
  assert.match(players, /pp-gallery-main/);
  assert.match(players, /pp-gallery-copy.*item\.joueur.*item\.classe/);
  assert.match(players, /class="pp-gallery-drag"/);
  assert.match(players, /class="pp-gallery-quick-actions"/);
  assert.match(players, /data-pp-action="editItem"/);
  assert.match(players, /data-pp-action="toggleVisible"/);
  assert.match(players, /data-pp-id=/);
  assert.match(players, /handle: '\.pp-gallery-drag'/);
  assert.match(players, /filter: 'a, input, select, textarea/);
  assert.match(players, /await _persistRosterOrder\(list\)/);
});

test('une présentation liée ou autonome ne se greffe jamais à un homonyme, les traits masqués restent introuvables', () => {
  const store = { viewMode:'gallery', filterSearch:'' };
  const { build, filter } = runInNewContext(`
    ${players.slice(players.indexOf('function _buildDataset('), players.indexOf('function _computeRecentMissions('))}
    ({ build:_buildDataset, filter:_applyFilters })
  `, {
    STORE:store, _getLocalOrdre:() => null, _norm:value => (value || '').trim().toLowerCase(),
    _canManageItem:item => item.char?.uid === 'me',
    _buildRecord:(char, pres) => ({
      id:pres?.id || 'c:' + char.id, char, nom:char?.nom || pres.nom, visible:pres?.visible,
      afficherTags:pres?.afficherTags !== false, tags:char?.tags,
    }),
  });
  const result = build([
    { id:'linked', nom:'Alys', charId:'2', afficherTags:false },
    { id:'solo', nom:'Alys', standalone:true },
    { id:'mine', charId:'3', visible:false },
    { id:'other', charId:'4', visible:false },
  ], [
    { id:'1', nom:'Alys' }, { id:'2', nom:'Alys', tags:['Guetteuse'] },
    { id:'3', nom:'Lise', uid:'me' }, { id:'4', nom:'Elian', uid:'unknown' },
  ]);
  assert.deepEqual(Array.from(result, item => item.id).sort(), ['c:1', 'linked', 'mine', 'solo']);
  assert.equal(result.find(item => item.id === 'linked').char.id, '2');
  store.filterSearch = 'guetteuse';
  assert.equal(filter(result).length, 0);
});

test('masquer puis republier une fiche sans présentation conserve une seule carte et la sélection', async () => {
  const store = { presentations:[], items:[{ id:'c:a', charId:'a', visible:true }], activeId:'c:a' };
  const writes = [], detail = { dataset:{ character:'c:a' } };
  const toggle = runInNewContext(`
    ${players.slice(players.indexOf('function _applyPresentationChange('), players.indexOf('let _ppSortable'))}
    _toggleVisible
  `, {
    STATE:{ currentPage:'players' }, STORE:store, _canManageItem:() => true, document:{ querySelector:() => detail },
    _buildDataset:docs => docs.map(doc => ({ ...doc, presentationId:doc.id })),
    _getLocalOrdre:() => null, _refreshView:() => {}, _syncPlayersRoute:() => {},
    addToCol:async (col, data) => { writes.push([col, 'new', data.visible]); return 'p1'; },
    updateInCol:async (col, id, patch) => writes.push([col, id, patch.visible]),
  });
  await toggle('c:a');
  assert.equal(store.activeId, 'p1');
  assert.equal(detail.dataset.character, 'p1');
  assert.equal(store.items[0].visible, false);
  await toggle('p1');
  assert.deepEqual(writes, [['players', 'new', false], ['players', 'p1', true]]);
  assert.equal(store.items.length, 1);
  assert.equal(store.items[0].visible, true);
});

test('un tri manuel filtré reste visible après recherche sans déplacer les autres cartes', async () => {
  const store = { viewMode: 'gallery', filterSearch: 'mage', items: [
    { id: 'a', nom: 'A', classe: 'Mage', ordre: 1 },
    { id: 'b', nom: 'B', classe: 'Guerrier', ordre: 2 },
    { id: 'c', nom: 'C', classe: 'Mage', ordre: 3 },
  ] };
  let savedOrder;
  const { _applyFilters, _persistRosterOrder } = runInNewContext(`
    ${players.slice(players.indexOf('function _applyFilters'), players.indexOf('function _computeRecentMissions'))}
    ${players.slice(players.indexOf('async function _persistRosterOrder'), players.indexOf('function _initSortable'))}
    ({ _applyFilters, _persistRosterOrder });
  `, { STORE: store, _norm: value => value.toLowerCase(), _setLocalOrdre: ids => { savedOrder = Array.from(ids); } });
  assert.deepEqual(Array.from(_applyFilters(store.items), item => item.id), ['a', 'c']);
  await _persistRosterOrder({ querySelectorAll: () => ['c', 'a'].map(ppId => ({ dataset: { ppId } })) });
  assert.deepEqual(savedOrder, ['c', 'b', 'a']);
  assert.deepEqual(Array.from(_applyFilters(store.items), item => item.id), ['c', 'a']);
  store.filterSearch = '';
  assert.deepEqual(Array.from(_applyFilters(store.items), item => item.id), savedOrder);
});

test('sur un petit écran, la carte sépare les portraits et les flèches suivent le zoom', () => {
  const { spread, line } = runInNewContext(`
    ${players.slice(players.indexOf('function _relationNodeRadius'), players.indexOf('function _relationTable('))}
    ${players.slice(players.indexOf('function _relationShortName'), players.indexOf('function _relationLegend('))}
    ${players.slice(players.indexOf('function _declaredLine'), players.indexOf('function _relationSvg'))}
    ${players.slice(players.indexOf('function _spreadRelationNodes'), players.indexOf('function _relationUnit'))}
    ({ spread:_spreadRelationNodes, line:_declaredLine })
  `);
  const nodes = ['Éléonore de la lande', 'Sorn', 'Willow'].map((label,id) => ({ id, label, deg:3 }));
  const baseLayout = new Map(nodes.map(node => [node.id, { x:500,y:340 }]));
  const layout = spread({ nodes, baseLayout, sx:1, sy:1, unit:2, insetRight:40 }, 360, 452);
  for (const [id, point] of layout) {
    assert.ok(point.x >= 40 && point.x < 850);
    assert.deepEqual(baseLayout.get(id), { x:500,y:340 });
    for (const [otherId, other] of layout) {
      if (id !== otherId) assert.ok(Math.hypot(point.x - other.x, point.y - other.y) > 85);
    }
  }
  const edge = (width, unit) => line(nodes[0], nodes[1], { x:0,y:0 }, { x:width,y:0 }, unit);
  assert.ok(+edge(200, 1).x2 > +edge(200, 2).x2);
  assert.ok(+edge(60, 2).x2 > +edge(60, 2).x1);
});

test('la vue Liens utilise le réseau déterministe et ouvre les compagnons', () => {
  assert.match(players, /export function _relationGraph\(items = \[\], mode = 'characters'/);
  assert.match(players, /export function _detectTables\(graph\)/);
  assert.match(players, /export function _bridgeNodes\(graph/);
  assert.match(players, /iteration < 12/);
  assert.match(players, /iteration < 420/);
  assert.match(players, /_spreadRelationNodes\(graph, stage.clientWidth, stage.clientHeight\)/);
  assert.match(players, /overlapX = a.width \+ b.width/);
  assert.match(players, /data-pp-action="relationMode"/);
  assert.match(players, /data-pp-action="relationSearch"/);
  assert.match(players, /data-pp-action="relationMin"/);
  assert.match(players, /data-pp-action="relationZoom"/);
  assert.match(players, /data-pp-action="relationResetView"/);
  assert.match(players, /addEventListener\('wheel'/);
  assert.match(players, /addEventListener\('pointermove'/);
  assert.match(players, /resolveAvatarUrl\(account\?\.avatarIcon\) \|\| node\.item\?\.char\?\.photo \|\| node\.item\?\.portraitUrl/);
  assert.match(players, /function _relationSummary\(graph\)/);
  assert.doesNotMatch(players, /svg\.outerHTML = _relationSvg/);
  assert.match(players, /class="pp-rel-node-visual"/);
  assert.match(players, /data-pp-action="relationOpen"/);
  assert.match(players, /section: 'companions'/);
  assert.match(players, /relations\/\$\{STORE\.relMode\}/);
  assert.doesNotMatch(players, /function _renderRelationMatrix/);
  assert.doesNotMatch(players, /pp-rel-matrix/);
  assert.match(css, /\.pp-relations-screen\s*\{[^}]*grid-template-columns:\s*minmax\(0,1fr\) 330px/s);
  assert.match(css, /@media \(max-width:980px\)/);
  assert.match(css, /\.pp-relations-stage\s*\{[^}]*cursor:\s*grab[^}]*touch-action:\s*none/s);
  assert.match(css, /\.pp-relations-stage\s*\{[^}]*width:\s*100%[^}]*height:\s*100%[^}]*place-items:\s*stretch/s);
  assert.match(css, /\.pp-relations-svg\s*\{[^}]*width:\s*100%[^}]*max-width:\s*none[^}]*height:\s*100%/s);
  assert.match(css, /\.pp-rel-edge-label-visual,\.pp-rel-node-visual\s*\{[^}]*scale\(var\(--u,1\)\)/s);
});

test('la vue Liens peut basculer sur les liens déclarés (saisis sur les fiches)', () => {
  // Builder dédié, même forme {a,b,n} que le réseau "aventures" → réutilise layout/tablées.
  assert.match(players, /export function _declaredRelationGraph\(items = \[\]\)/);
  assert.match(players, /const target = r\?\.charId;/);
  assert.match(players, /graph\.declared = true;/);
  // Routage par source + bascule UI + handler.
  assert.match(players, /STORE\.relSource === 'declared'\s*\?\s*_declaredRelationGraph\(items\)/s);
  assert.match(players, /data-pp-action="relationSource" data-source="declared"/);
  assert.match(players, /relationSource: \(el\) =>/);
  // Arête colorée par sentiment ; le SENS est porté par des flèches (marqueur SVG),
  // trait plein = réciproque, pointillé = sens unique, détail au survol/panneau.
  assert.match(players, /_REL_SENT_COLOR\[edge\.sent\]/);
  assert.match(players, /const aToB = !!dirs\[`\$\{edge\.a\}>\$\{edge\.b\}`\]/);
  assert.match(players, /reciprocal \? '' : 'stroke-dasharray="5 3"'/);
  assert.match(players, /aToB \? ' marker-end="url\(#pp-rel-arrow\)"' : ''/);
  assert.match(players, /<marker id="pp-rel-arrow"/);
});

test('les groupes du registre se replient et la galerie de fiche reste horizontale', () => {
  assert.match(players, /collapsedGroups:/);
  assert.match(players, /data-pp-action="togglePlayerGroup"/);
  assert.match(players, /Mes personnages/);
  assert.match(css, /grid-auto-columns:\s*132px/);
  assert.match(css, /\.pp-detail-bar\s*\{[^}]*position: sticky/);
  assert.doesNotMatch(css, /\.pp-register-detail\s*\{[^}]*padding:[^;}]*60vh/);
  assert.match(css, /\.pp-register-rail\s*\{[^}]*width:\s*auto[^}]*box-sizing:\s*border-box/s);
  assert.match(css, /\.pp-register-list\s*\{[^}]*overflow-x:\s*hidden[^}]*overflow-y:\s*auto/s);
  assert.match(css, /\.pp-register-group\s*\{[^}]*box-sizing:\s*border-box/s);
});

test('une mission prévue ne relie pas les inscrits, mais une tablée déjà terminée ou échouée compte', () => {
  const STORE = { story:[{id:'p',statut:'En attente'},{id:'a',statut:'Terminée'}],
    quests:['active','terminee','echouee',null,'Prévue'].map((statut,i) => ({
      statut,missionId:i === 4 ? 'a' : 'p', participants:[{charId:'a'},{charId:String(i)}],
    })) };
  const shared = runInNewContext(`
    ${players.slice(players.indexOf('function _allGroupMemberLists('), players.indexOf('function _missionGroupsForChar('))}
    ${players.slice(players.indexOf('function _missionStatus('), players.indexOf('function _chronicleDate('))}
    _allGroupMemberLists
  `, {STORE, _norm:s => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'')});
  assert.equal(shared().map(g => g.join('')).join(','),'a1,a2');
});

test('deux groupes de même titre, noms anciens et personnages supprimés restent distincts', () => {
  const story = [{ id:'m',groupes:[
    {nom:'Nord', membres:['a','b']}, {nom:'Nord', membres:['c','d']}, {nom:'nord', membres:['e','f']},
  ] }];
  const quests = [{missionId:'m',titre:'Nord',participants:[{charId:'d'},{characterId:'c'},'g']},
    {missionId:'s',participants:[
      {uid:'u',nom:'Léa'},{uid:'u',nom:'Double'},{uid:'v',nom:'Léa',charId:'supprime'},{uid:'u'},
    ]}];
  const roster = [{id:'a',uid:'u',nom:'Lea'},{id:'v',uid:'v',nom:'Léa'},
    {id:'x',uid:'u',nom:'Double'},{id:'y',uid:'u',nom:'Double'}];
  const groups = adventureGroups(story,quests,roster);
  assert.deepEqual(groups.map(q => q.participants.map(p => p.charId)),[
    ['d','c','g'],['a','supprime'],['a','b'],['e','f'],
  ]);
  assert.equal(quests[1].participants[0].charId,undefined);
});

test('un cache de groupes partiel est complété en direct, sans mélanger les groupes ni dévoiler une mission secrète', async () => {
  const view = { scope:'visite', visit:{}, viewMode:'relations', items:[], partyId:'' };
  const full = [
    { missionId:'m1', participants:['a','b','a'] },
    { missionId:'m1', participants:[{ id:'c' }, { charId:'d' }] },
    { missionId:'future', participants:['a','c'] },
    { missionId:'secret', participants:['b','d'] },
  ];
  const missions = [{id:'m1'}, {id:'future',statut:'Prévue'}, {id:'secret',visibleJoueurs:false},
    {id:'old', groupes:[{membres:['a','d']}]}, {id:'gone', groupesMigrated:true, groupes:[{membres:['a','c']}]}];
  const events = {}, frames = [];
  let draws = 0;
  const { load, groups } = runInNewContext(`
    ${players.slice(players.indexOf('async function _loadRosterContext('), players.indexOf('function _needsRosterContext('))}
    ${players.slice(players.indexOf('function _missionStatus('), players.indexOf('function _groupStatus('))}
    ${players.slice(players.indexOf('function _allGroupMemberLists('), players.indexOf('function _missionGroupsForChar('))}
    ({load:_loadRosterContext,groups:_allGroupMemberLists})
  `, {
    adventureGroups, STORE:view, STATE:{ currentPage:'players' }, _viewScope:() => view.scope,
    _norm:s => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,''),
    loadCollection:async name => name === 'story' ? missions : full.slice(0,1),
    activeGroupsFromSources:() => [], _refreshRosterData:() => { draws++; },
    watchPageCollection:(key,col,page,fn) => { events[col] = fn; },
    requestAnimationFrame:fn => frames.push(fn),
  });
  const pairs = () => groups().map(g => g.join('')).join(',');
  await load();
  assert.equal(pairs(),'ab,ad');
  events.quests(full);
  events.story(missions.slice());
  frames.shift()();
  assert.equal(draws,1);
  assert.equal(pairs(),'ab,cd,ad');
  events.quests(full.slice(1));
  frames.shift()();
  assert.equal(pairs(),'cd,ad');
  view.visit = {};
  events.quests(full);
  assert.equal(frames.length,0);
});

test('un duo détaille les mêmes tablées que le réseau, même avec plusieurs personnages par compte', () => {
  const story = [{ id:'m', groupes:[
    { nom:'Ouest', membres:['a','c'] }, { nom:'Est', membres:['b','c'] },
  ] }];
  const quests = adventureGroups(story, [
    { missionId:'m', titre:'Ouest', participants:['a','b','d','a'] },
    { missionId:'m', titre:'Sud', participants:['a','b','c','d'] },
  ]);
  assert.equal(quests.length,3);
  const items = ['a','b','c','d'].map(charId => ({charId, nom:charId, ownerUid:charId === 'b' ? 'a' : charId}));
  const { graph, pair } = runInNewContext(`
    ${players.slice(players.indexOf('function _allGroupMemberLists('), players.indexOf('function _missionGroupsForChar('))}
    ${players.slice(players.indexOf('function _playerKey('), players.indexOf('function _playerGroups('))}
    ${players.slice(players.indexOf('function _relationGraph('), players.indexOf('const _REL_SENT_COLOR'))}
    ({graph:_relationGraph,pair:_pairAdventures})
  `, { STORE:{ story, quests }, _missionStatus:() => ['done'], _compareMissionsChronoDesc:() => 0, _accentColor:() => '' });
  for (const mode of ['players','characters']) {
    const { nodeById, edges } = graph(items,mode);
    assert.equal(edges.length,mode === 'players' ? 3 : 6);
    assert.equal(edges.find(e => e.a === 'a' && e.b === 'c').n, mode === 'players' ? 2 : 1);
    for (const { a,b,n } of edges) assert.equal(pair(nodeById.get(a), nodeById.get(b)).length,n);
  }
});

test('la liste des duos filtre par les deux noms et conserve la sélection pendant un tri', () => {
  const nodes = [
    { id:'a',label:'Eryndor',sub:'Mage · Hugo' }, { id:'b',label:'Émir',sub:'Archer · Alice' },
    { id:'c',label:'Ciel',sub:'Clerc · Léa' },
  ];
  const graph = { nodes, nodeById:new Map(nodes.map(n => [n.id,n])),
    edges:[{ a:'a', b:'b', n:1 },{ a:'a', b:'c', n:5 },{ a:'b', b:'c', n:2 }] };
  const STORE = { relMin:1, relQuery:'', relSort:'count', relDuo:{ a:'a',b:'b' }, relDetail:true };
  const { rows, current } = runInNewContext(`
    ${players.slice(players.indexOf('function _duoRows('),players.indexOf('function _duoResults('))}
    ({rows:() => _duoRows(graph, STORE),current:() => _duoCurrent(_duoRows(graph, STORE))})
  `, { graph, STORE, _norm:s => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,''), _chroniqueCollator:new Intl.Collator('fr') });
  assert.deepEqual(Array.from(rows(),r => r.edge.n),[5,2,1]);
  assert.equal(current().edge.n,1);
  STORE.relSort = 'name';
  assert.equal(current().edge.n,1);
  STORE.relQuery = 'EMIR & hugo';
  assert.deepEqual(Array.from(rows(),r => r.edge.n),[1]);
  STORE.relMin = 2;
  assert.equal(current(),undefined);
  assert.equal(STORE.relDetail,false);
  STORE.relQuery = '';
  STORE.relSelectedId = 'c';
  assert.equal(rows().length,2);
  assert.ok(rows().every(r => r.a.id === 'c'));
});

test('la modale de présentation abandonne les anciens onglets et le champ ordre', () => {
  assert.doesNotMatch(players, /id=["']pp-ordre["']/);
  assert.doesNotMatch(players, /data-pp-tab/);
  assert.match(players, /class="pp-mn-layout"/);
  assert.match(players, /class="pp-mn-preview"/);
  assert.match(players, /data-pp-action="setPresentationVisibility"/);
  assert.match(players, /class="pp-mn-crop-main"/);
  assert.match(players, /const stats = char \? STAT_META\.map\(\(\{ key, color \}\)/);
  assert.match(players, /const identity = presentationIdentity\(char\?\.identity\)/);
  assert.match(players, /statShort\(key\)\.toUpperCase\(\)/);
  assert.match(players, /class="pp-mn-vis-pill/);
  assert.match(players, /data-vis-input=/);
  assert.doesNotMatch(players, /icon\.outerHTML = _ppIcon/);
  assert.match(css, /\.pp-mn-shell\s*\{[^}]*--pp-surface:\s*var\(--surface-1\)[^}]*--pp-border-md:/s);
  assert.match(css, /\.pp-mn-shell button,.pp-mn-shell select\s*\{\s*font-family:/);
  assert.doesNotMatch(css, /\.pp-mn-shell button,.pp-mn-shell select\s*\{\s*font:\s*inherit/);
});

test('la galerie propose un formulaire intégré, sans prompt ni écriture pendant l’ajout', () => {
  const binder = players.slice(players.indexOf('function _bindPlayerGalleryAdd'), players.indexOf('function _ppRenderCropEditor'));
  assert.match(players, /<form id="pp-gallery-add"[^>]+hidden>/);
  assert.match(players, /id="pp-gallery-add-toggle"[^>]+aria-controls="pp-gallery-add"/);
  assert.doesNotMatch(binder, /openModal|promptModal|tryUpsert/);
  assert.match(binder, /image\.onload = \(\) => finish\(image\.naturalWidth > 0\)/);
  assert.match(binder, /event\.key !== 'Escape'[\s\S]*event\.stopPropagation\(\);\s*close\(\);/);
  assert.match(players, /if \(firstPhoto\) _ppRenderCropEditor\(\)/);
});

test('la galerie respecte le partage de la fiche sauf si une présentation le redéfinit', () => {
  const c = { afficherIdentite:false, afficherBio:false, visible:false };
  assert.equal(presentationFlag(c, null, 'afficherIdentite'), false);
  assert.equal(presentationFlag(c, { afficherBio:true }, 'afficherBio'), true);
  assert.equal(presentationFlag(c, {}, 'afficherOr', false), false);
  assert.equal(presentationFlag(c, {}, 'visible'), true);
  assert.equal(presentationFlag(c, { visible:false }, 'visible'), false);
});

test('un lien de galerie accepte les images GitHub et rejette les schémas non pérennes', () => {
  assert.equal(urlFor(' https://github.com/Exemple/campagne/blob/main/images/Érin.png '), 'https://exemple.github.io/campagne/images/%C3%89rin.png');
  assert.equal(urlFor('./images/Photo de groupe.png'), './images/Photo%20de%20groupe.png');
  assert.equal(urlFor('https://host.test/photo.png?cle=123'), 'https://host.test/photo.png?cle=123');
  for (const invalid of ['', 'pas-un-lien', 'javascript:alert(1)', 'data:image/png;base64,abc', 'blob:https://host.test/1', 'https://user:pass@host.test/photo.png']) {
    assert.equal(urlFor(invalid), '', invalid);
  }
});

test('une édition simultanée conserve le masquage et la galerie de l’autre compte', () => {
  const patch = runInNewContext(`
    ${players.slice(players.indexOf('function _presentationPatch('), players.indexOf('async function _savePlayerPresent('))}
    _presentationPatch
  `, { presentationGallerySlots, presentationFlag, _PP_VIS_ENTRIES:PRESENTATION_GROUPS.flatMap(g => g.items) });
  const start = { charId:'abc', imageUrl:'portrait', gallery:[{ portrait:true }], visible:true };
  const draft = { ...start, afficherNiveau:false, afficherBio:true, cardCrop:null };
  const other = { ...start, visible:false, gallery:[...start.gallery, { url:'autre' }] };
  const changes = patch(start, {}, draft);
  assert.deepEqual({ ...changes }, { afficherNiveau:false });
  assert.deepEqual({ ...other, ...changes }, { ...other, afficherNiveau:false });
  assert.equal(patch(null, {}, draft), draft);
});

test('le registre suit les changements publiés sans doubler le rendu ni redessiner une galerie pour les PV', () => {
  const events = {}, frames = [];
  let draws = 0;
  const store = {
    scope:'session', visit:{}, viewMode:'gallery', activeId:'1', presentations:[{id:'1'}],
    characters:[{ id:'a', nom:'Ari' }],
  };
  const build = ([p], [c]) => p.visible === false ? [] : [{ ...p, charId:c.id, char:c, nom:c.nom, tags:[] }];
  store.items = build(store.presentations, store.characters);
  const watchRoster = runInNewContext(`
    ${players.slice(players.indexOf('function _sameRosterCard('), players.indexOf('function _refreshRosterData('))}
    _watchRoster
  `, {
    STORE:store, STATE:{ currentPage:'players' }, _canManageItem:() => false, _viewScope:() => store.scope,
    _buildDataset:build, _ppReordering:false, _refreshRosterData:() => { draws++; },
    watchPageCollection:(name,col,page,fn) => { events[col] = fn; },
    requestAnimationFrame:fn => frames.push(fn),
  });
  watchRoster(store.visit);
  events.players(store.presentations);
  events.characters(store.characters);
  assert.equal(frames.length, 0);
  events.characters([{ id:'a', nom:'Ari', pvActuel:4 }]);
  frames.shift()();
  assert.equal(draws, 0);
  assert.equal(store.items[0].char.pvActuel, 4);
  events.characters([{ id:'a', nom:'Aria' }]);
  events.players([{id:'1', visible:false}]);
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.equal(draws, 1);
  assert.equal(store.activeId, '');
  assert.equal(store.items.length, 0);
  events.players([{id:'1', visible:true}]);
  store.visit = {};
  frames.shift()();
  assert.equal(draws, 1, 'l’ancien rendu ne déborde pas sur une autre visite');
});
