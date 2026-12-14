import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { presentationFlag, presentationImageUrl as urlFor } from '../assets/js/shared/presentation.js';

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
  let sub = 'register/p1/companions';
  const render = runInNewContext(`
    ${players.slice(players.indexOf('const _PLAYER_VIEWS'), players.indexOf('document.addEventListener(\'app:route-sub-changed\''))}
    ${players.slice(players.indexOf('export async function renderPlayersPage()') + 7, players.indexOf('let _detailSectionObserver'))}
    renderPlayersPage;
  `, {
    STORE: store, STATE: { user: { uid: 'user' } }, document: { getElementById: () => ({}) },
    getRouteSub: () => sub, setRouteSub: () => {}, _bindRosterKeyboard: () => {}, _initSortable: () => {},
    loadCollection: async () => [], _buildDataset: () => [{ id: 'p1', ownerUid: 'user' }],
    _renderView: () => rendered.push([store.viewMode, store.detailSection]),
  });
  await render();
  sub = 'relations/players';
  await render();
  sub = '';
  await render();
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
  assert.match(players, /content:\s*characterBiographyHtml\(char, pres\)/);
  assert.match(players, /item\.afficherBio && item\.content\?\.trim\(\)\s*\? richTextContentHtml/);
  assert.match(players, /function _ppBiographyEditorHtml\(char, presentation\) \{\s*const html = characterBiographyHtml\(char, presentation\)/);
  assert.match(players, /linkedChar && bioHtml !== null[\s\S]*?saveCharacterProfileBio\(charId, bioHtml/);
  assert.doesNotMatch(players, /renderFreePageHtml|fullscreenPresentation/);
});

test('la présentation garde le contenu enrichi et n’affiche pas de colonne vide', () => {
  const bio = '<h2>Origines</h2><p>Une <em>ancienne</em> histoire.<br>En deux lignes.</p><blockquote>Un serment.</blockquote><ul><li>Un indice</li></ul>';
  const render = runInNewContext(`
    ${players.slice(players.indexOf('function _identityRows('), players.indexOf('function _missionStatus('))}
    _presentationHtml;
  `, {
    _ppIcon: () => '', _esc: value => value, _canManageItem: () => false,
    richTextContentHtml: ({ html, className }) => `<div class="rte-content rtc ${className}">${html}</div>`,
  });
  const item = { afficherBio: true, content: bio, identity: [['Lieu', 'Le port']] };
  const alone = render(item);
  assert.ok(alone.includes(bio));
  assert.doesNotMatch(alone, /<aside|has-aside/);
  const withIdentity = render({ ...item, afficherIdentite: true });
  assert.match(withIdentity, /pp-presentation-layout has-aside/);
  assert.match(withIdentity, /<dd>Le port<\/dd>/);
  const hidden = render({ ...item, afficherBio: false });
  assert.doesNotMatch(hidden, /<h2>Origines/);
  assert.match(hidden, /Présentation masquée/);
  assert.doesNotMatch(css, /\.pp-detail-bio[^\n]*::first-letter/);
});

test('la lightbox garde les flèches pour sa propre galerie', () => {
  assert.match(players, /if \(document\.getElementById\('pp-lightbox'\)\) return/);
  assert.match(players, /document\.addEventListener\('keydown', onKey, true\)/);
  assert.match(players, /e\.stopImmediatePropagation\(\)/);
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

test('la vue Liens utilise le réseau déterministe et ouvre les compagnons', () => {
  assert.match(players, /export function _relationGraph\(items = \[\], mode = 'characters'/);
  assert.match(players, /export function _detectTables\(graph\)/);
  assert.match(players, /export function _bridgeNodes\(graph/);
  assert.match(players, /iteration < 12/);
  assert.match(players, /iteration < 420/);
  assert.match(players, /iteration < 150/);
  assert.match(players, /const minDx = Math\.max\(92/);
  assert.match(players, /data-pp-action="relationMode"/);
  assert.match(players, /data-pp-action="relationSearch"/);
  assert.match(players, /data-pp-action="relationMin"/);
  assert.match(players, /data-pp-action="relationZoom"/);
  assert.match(players, /data-pp-action="relationResetView"/);
  assert.match(players, /addEventListener\('wheel'/);
  assert.match(players, /addEventListener\('pointermove'/);
  assert.match(players, /node\.item\?\.char\?\.photo \|\| ''/);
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
  assert.match(css, /padding:\s*0 28px 60vh/);
  assert.match(css, /\.pp-register-rail\s*\{[^}]*width:\s*auto[^}]*box-sizing:\s*border-box/s);
  assert.match(css, /\.pp-register-list\s*\{[^}]*overflow-x:\s*hidden[^}]*overflow-y:\s*auto/s);
  assert.match(css, /\.pp-register-group\s*\{[^}]*box-sizing:\s*border-box/s);
});

test('les missions prévues ne créent pas de liens entre personnages', () => {
  assert.match(players, /const plannedMissionIds = new Set/);
  assert.match(players, /\.filter\(q => !plannedMissionIds\.has\(q\.missionId\)\)/);
});

test('la modale de présentation abandonne les anciens onglets et le champ ordre', () => {
  assert.doesNotMatch(players, /id=["']pp-ordre["']/);
  assert.doesNotMatch(players, /data-pp-tab/);
  assert.match(players, /class="pp-mn-layout"/);
  assert.match(players, /class="pp-mn-preview"/);
  assert.match(players, /data-pp-action="setPresentationVisibility"/);
  assert.match(players, /class="pp-mn-crop-main"/);
  assert.match(players, /previewStatOrder = \['force', 'dexterite', 'constitution', 'intelligence', 'sagesse', 'charisme'\]/);
  assert.match(players, /statShort\(key\)\.toUpperCase\(\)/);
  assert.match(players, /class="pp-mn-vis-pill/);
  assert.match(players, /data-vis-input=/);
  assert.doesNotMatch(players, /icon\.outerHTML = _ppIcon/);
  assert.match(css, /\.pp-mn-shell\s*\{[^}]*--pp-surface:\s*#0d1520[^}]*--pp-border-md:/s);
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
