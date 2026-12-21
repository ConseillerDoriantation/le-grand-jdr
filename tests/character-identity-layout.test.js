import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../assets/js/features/characters.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../assets/css/characters.css', import.meta.url), 'utf8');
const exportSource = readFileSync(new URL('../assets/js/features/characters/export.js', import.meta.url), 'utf8');
const exportCss = readFileSync(new URL('../assets/css/print.css', import.meta.url), 'utf8');
const lightboxSource = readFileSync(new URL('../assets/js/shared/image-lightbox.js', import.meta.url), 'utf8');
const photoSource = readFileSync(new URL('../assets/js/features/character-photo.js', import.meta.url), 'utf8');
const formsSource = readFileSync(new URL('../assets/js/features/characters/forms.js', import.meta.url), 'utf8');
const sidebar = source.slice(source.indexOf('function _buildSidebarHtml'), source.indexOf('function _buildBuildSwitcherHtml'));
const identityCss = css.slice(css.indexOf('/* ── Identité v9'));
const sheetCss = readFileSync(new URL('../assets/css/character-overview.css', import.meta.url), 'utf8');

test('fiche : identité sans dégradé et réglages du personnage distincts des jauges', () => {
  const identity = sheetCss.slice(sheetCss.indexOf('#char-sheet-area .cs-identity {'), sheetCss.indexOf('/* Recherche transversale'));
  assert.match(identity, /\.cs-identity \{[^}]*background:none;/);
  assert.doesNotMatch(identity, /gradient\(/);
  assert.match(sidebar, /ids-context[^]*_buildBuildSwitcherHtml\(c, canEdit\)[^]*cs-relay[^]*ids-vitals/);
  assert.match(source, /class="cs-identity"[^]*id="char-tabs-v3"[^]*class="cs-section-stats"[^]*id="cs-stats-banner"/);
  assert.match(sheetCss, /\.ids-vitals \{[^}]*grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});

test('le bloc identité utilise le portrait rond, l’anneau XP et les surfaces compactes', () => {
  assert.match(sidebar, /class="id-side ids"/);
  assert.match(sidebar, /class="ids-portrait/);
  assert.match(sidebar, /class="ids-ring"/);
  assert.match(sidebar, /class="ids-level\$\{ready/);
  assert.match(sidebar, /class="ids-facts"/);
  assert.match(identityCss, /\.cs-v3 \.ids-portrait \{[^}]*width: 136px;[^}]*height: 136px;/s);
  assert.match(sidebar, /pathLength="100" stroke-dasharray="\$\{xpPct\}/);
  assert.match(identityCss, /\.cs-v3 \.id-side\.ids \{[^}]*max-height: calc\(100vh/s);
  assert.match(identityCss, /\.cs-v3 \.id-side\.ids \{[^}]*border-radius: 14px;/s);
  assert.match(identityCss, /\.cs-v3 input\.ids-name \{[^}]*font: 600 1\.24rem/s);
});

test('le portrait ouvre la galerie de portraits et accepte le glisser-déposer', () => {
  assert.match(sidebar, /data-popover="portraits"/);
  assert.match(sidebar, /data-character-photo-drop="\$\{c\.id\}"/);
  assert.match(sidebar, /class="ids-portrait-hover"/);
  // L'ajout d'un portrait (upload → crop) se fait désormais depuis la galerie.
  assert.match(source, /data-action="open-character-photo"/);
  assert.match(photoSource, /function openDroppedCharacterPhoto/);
  assert.match(photoSource, /data-character-photo-drop/);
  assert.match(photoSource, /reader\.readAsDataURL\(file\)/);
  assert.match(photoSource, /compressDataUrl\(sourceDataUrl \|\| rawCropped/);
  assert.match(photoSource, /maxBytes: ORIGINAL_PHOTO_BUDGET/);
  assert.match(photoSource, /maxBytes: CROPPED_PHOTO_BUDGET/);
  assert.match(photoSource, /saveCharacterOriginalPhoto\(charId, activeBuildId, photoOriginal\)/);
  assert.match(photoSource, /photoOriginal: null/);
});

test('galerie de portraits : clic équipe, poignée réordonne, un seul bouton supprime', () => {
  const gal = source.slice(source.indexOf('function _buildPortraitGalleryHtml'), source.indexOf('let _portraitGallerySortable'));
  assert.match(gal, /class="ids-gal-pick" data-action="setCharacterPortrait"/);
  assert.match(gal, /class="ids-gal-handle"/);
  assert.match(gal, /class="ids-gal-del" data-action="removeCharacterPortrait"/);
  assert.doesNotMatch(gal, /useCharacterPortraitAsAvatar|data-action="useCharacter/);
  // Réordonnancement par glisser-déposer via makeSortable (poignée dédiée).
  assert.match(source, /makeSortable\(host, \{[\s\S]*?handle: '\.ids-gal-handle'/);
  assert.match(source, /reorderCharacterPortraits\(c\.id, ids\)/);
});

test('le pourcentage ouvre la progression ; la couleur et la photo se règlent depuis le portrait', () => {
  assert.match(sidebar, /class="ids-xp-percent" data-action="toggleIdentityPopover" data-popover="xp"/);
  assert.match(sidebar, /class="ids-portrait-in is-clickable"[^>]*data-popover="portraits"/);
  assert.doesNotMatch(sidebar, /data-popover="aura"/);
  assert.doesNotMatch(source, />Choisir une photo<\/button>/);
  assert.match(source, /class="ids-pop ids-pop-portraits"[^]*Couleur de l’anneau d’XP/);
  assert.doesNotMatch(source, /jeton sur la carte, pastille dans le chat/);
  assert.match(source, /Object\.entries\(AURA_PALETTE\)/);
  assert.match(source, /data-action="delete-character-photo"/);
  assert.match(source, /dot\.setAttribute\('aria-pressed', String\(active\)\)/);
  assert.match(identityCss, /\.cs-v3 \.ids-ring \{[^}]*filter: none;/s);
  assert.match(source, /document\.addEventListener\('pointerdown',[\s\S]*?_identityUi\.popover = null;[\s\S]*?_removeIdentityPopover\(\)/);
});

test('le total d XP se modifie directement en cliquant sur sa valeur', () => {
  assert.match(source, /class="ids-xp-current"[^>]*data-action="inlineEditNum"[^>]*data-field="exp"/);
  assert.match(source, /data-enter-click="#xp-add-button-\$\{c\.id\}"/);
  assert.doesNotMatch(source, /class="ids-xp-total"/);
  assert.match(css, /\.cs-v3 \.ids-xp-current:hover/);
});

test('le niveau manuel reste ouvert pendant les clics répétés sur plus ou moins', () => {
  const sync = source.slice(source.indexOf('function _syncIdentityXpPopover'), source.indexOf('async function _adjustIdentityLevel'));
  const adjust = source.slice(source.indexOf('async function _adjustIdentityLevel'), source.indexOf('async function _identityLevelUp'));
  assert.match(sync, /querySelector\('#identity-popover-layer \.ids-pop-xp'\)/);
  assert.match(sync, /\.ids-xp-track i/);
  assert.match(sync, /\.ids-level-value/);
  assert.match(adjust, /_refreshIdentityProgression\(c\)/);
  assert.doesNotMatch(adjust, /renderCharSheet|_paintIdentityPopover|_removeIdentityPopover/);
  assert.match(source, /xp: '\.ids-level'/);
});

test('toutes les modifications de progression conservent le même popover', () => {
  const refresh = source.slice(source.indexOf('function _refreshIdentityProgression'), source.indexOf('function renderCharSheet'));
  assert.match(refresh, /levelUpChar\(btn\.dataset\.id, \{ render: false \}\)/);
  assert.match(refresh, /addXpDelta\(btn\.dataset\.id, \{ render: false \}\)/);
  assert.doesNotMatch(refresh, /_identityUi\.popover = null|_removeIdentityPopover|_paintIdentityPopover/);
  assert.match(source, /btn\.closest\('\.ids-pop-xp'\) \? c => _refreshIdentityProgression\(c\) : null/);
});

test('PV PM et chiffres clés suivent l’ordre visuel de la maquette', () => {
  assert.match(sidebar, /ids-vital-head[^]*ids-vital-value[^]*ids-step/);
  assert.match(sidebar, /Base <b>\$\{key === 'pv'/);
  assert.match(sidebar, /data-calc="ca"[^]*<b>\$\{calcCA\(c\)\}<\/b><span>CA<\/span>/);
  assert.match(sidebar, /data-calc="or"[^]*class="or-card-amount"[^]*<span>Or<\/span>/);
  assert.doesNotMatch(sidebar, /🛡 CA|➤ Vitesse|✦ Deck|● Bourse/);
});

test('la saisie des PV actuels reprend la valeur synchronisée avec le VTT', () => {
  assert.match(formsSource, /stat === 'pvActuel'[\s\S]*?\(c\.hp \?\? c\.pvActuel\)/);
  assert.match(formsSource, /const cur = _currentVitalValue\(c, stat, maxVal\)/);
  assert.match(formsSource, /input\.value = _currentVitalValue\(c, stat, maxVal\)/);
});

test('la hiérarchie d’identité et le calcul compact suivent la maquette', () => {
  assert.match(identityCss, /\.cs-v3 input\.ids-name \{[^}]*font: 600 1\.24rem/s);
  assert.match(identityCss, /\.cs-v3 \.ids-sub \{[^}]*color: var\(--text-muted\)/s);
  assert.match(css, /\.cs-v3 \.ids-titles \{[^}]*font-family: Georgia[^}]*font-style: italic !important/s);
  assert.match(identityCss, /\.cs-v3 \.ids-inline:focus \{[^}]*background: var\(--surface-sunken\)/s);
  assert.match(source, /const d = sheetBreakdown\(c, key\)/);
  assert.match(source, /class="cs-source-list"[^]*class="cs-source-total"/);
  assert.doesNotMatch(sidebar, /ids-breakdown|ids-vital-detail/);
});

test('les six calculs et les scores sont ancrés à leur propre commande, hors du bandeau', () => {
  const fly = readFileSync(new URL('../assets/js/features/characters/flyout.js', import.meta.url), 'utf8');
  assert.match(sheetCss, /\.cs-fly \{[^}]*position:fixed/);
  assert.match(source, /toggleSheetFlyout\(.*#cs-sidebar,#cs-stats-banner.*data-calc=/);
  assert.match(fly, /document\.body\.appendChild\(panel\)/);
  assert.match(fly, /target\.getBoundingClientRect/);
  assert.match(fly, /'resize', schedule/);
  assert.match(fly, /'scroll', schedule/);
  assert.match(fly, /controller\.abort\(\)/);
  assert.match(source, /_syncCalc\(c\)/);
  assert.match(source, /data-action="sheetScoreAdjust"/);
});

test('ouvrir les popovers ne reconstruit ni ne redimensionne la fiche', () => {
  // Le rendu du popover est factorisé dans _paintIdentityPopover (réutilisé pour
  // rafraîchir la galerie après chargement async) ; _toggleIdentityPopover ne fait
  // que basculer l'état puis déléguer. On couvre les deux.
  const toggle = source.slice(source.indexOf('function _paintIdentityPopover'), source.indexOf('async function _openCharacterPortraitViewer'));
  assert.match(toggle, /layer\.id = 'identity-popover-layer'/);
  assert.match(toggle, /document\.body\.appendChild\(layer\)/);
  assert.doesNotMatch(toggle, /side\.insertAdjacentHTML|side\.appendChild/);
  assert.doesNotMatch(sidebar, /_identityPopoverHtml/);
  assert.doesNotMatch(toggle, /_rerenderIdentity|renderCharSheet/);
  assert.match(toggle, /ui\.popover === 'xp' && btn\?\.isConnected \? btn : side\.querySelector\(anchorSel\)/);
  assert.match(toggle, /builds: '\.ids-build'/);
  assert.match(toggle, /portraits: '\.ids-portrait'/);
  assert.doesNotMatch(toggle, /side\.querySelector\('\.ids-hero'\)/);
  assert.match(toggle, /popover\.style\.top = `\$\{Math\.round\(rect\.bottom \+ 8\)\}px`/);
  assert.match(toggle, /focus\(\{ preventScroll: true \}\)/);
  assert.match(css, /\.cs-v3 \.ids-pop \{[^}]*position: fixed;/s);
  assert.doesNotMatch(css, /\.cs-v3 \.ids-pop \{[^}]*position: absolute;/s);
  assert.match(css, /\.ids-pop-layer \{[^}]*position: fixed;[^}]*pointer-events: none;/s);
});

test('le menu export conserve des options lisibles dans les outils compacts', () => {
  assert.match(source, /class="cs-tools-export"[^]*data-action="_exportMenuPDF"[^]*data-action="_exportMenuJSON"/);
  assert.doesNotMatch(sidebar, /ids-tools/);
  assert.match(exportSource, /Exporter la fiche/);
  assert.match(exportSource, />JSON<\/span>/);
  assert.match(exportSource, />PDF<\/span>/);
  assert.match(exportCss, /\.cs-export-opt \{[^}]*min-height: 54px;/s);
  assert.match(exportCss, /\.cs-export-opt-ico \{[^}]*flex: 0 0 38px;/s);
});

test('les contrôles identité réutilisent les actions métier existantes', () => {
  for (const action of [
    'reassignCharOwner', '_setDefaultCharacter', '_exportMenuPDF', '_exportMenuJSON', 'deleteChar',
    'open-character-photo', 'switchCharacterBuild', 'createCharacterBuild', 'deleteCharacterBuild',
    'adjustStat', '_adjVitalBase', 'toggleCharDerivative', 'openIdentityLedger',
  ]) assert.match(source, new RegExp(`data-(?:action|change)="${action}"`));
  assert.match(source, /data-change="setCharAuraColor"/);
  assert.match(source, /data-action="setCharAura"/);
  assert.match(source, /data-action="setCharacterLifeStatus"/);
});

test('le statut de vie reste discret et un personnage mort a son portrait en noir et blanc', () => {
  assert.match(source, /const CHARACTER_LIFE_STATUSES = Object\.freeze/);
  assert.match(sidebar, /class="ids-life is-\$\{lifeStatus\}"/);
  assert.match(source, /class="ids-pop ids-pop-status"/);
  assert.match(source, /role="menuitemradio"/);
  assert.match(sidebar, /lifeStatus === 'dead' \? ' is-dead' : ''/);
  assert.match(source, /updateInCol\('characters', c\.id, \{ lifeStatus: next \}\)/);
  assert.match(css, /\.cs-v3 \.ids-portrait\.is-dead \.ids-portrait-in img \{[^}]*filter: grayscale\(1\)/s);
  assert.match(css, /\.cs-v3 \.ids-life \{[^}]*border-radius: 999px/s);
});

test('l’édition directe persiste seulement à la validation et ne rerend pas les champs simples', () => {
  const save = source.slice(source.indexOf('async function _identityInlineCommit'), source.indexOf('function _identityTitleCommit'));
  assert.match(sidebar, /data-change="identityInlineCommit"[^>]*data-field="nom"/);
  assert.match(sidebar, /data-change="identityInlineCommit"[^>]*data-field="classe"/);
  assert.match(sidebar, /data-change="identityInlineCommit"[^>]*data-field="race"/);
  assert.equal((save.match(/updateInCol\('characters'/g) || []).length, 1);
  assert.doesNotMatch(save, /_rerenderIdentity|renderCharSheet|showNotif/);
  assert.match(source, /data-change="identityTitleCommit"/);
  assert.match(source, /data-change="identityAddTitle"/);
  assert.match(source, /makeSortable\(host/);
  assert.match(source, /onEnd: \(\) => _saveTitles\(host\)/);
  assert.match(source, /async function _saveTitles\(host, added = ''\)[^]*updateInCol\('characters', c\.id, \{ titres \}\)/);
});

test('fiche : nouveau titre au fil de la ligne, y compris sans premier titre', () => {
  const titleLine = source.slice(source.indexOf('function _titleLine('), source.indexOf('function _titleManager('));
  const quick = source.slice(source.indexOf('function _quickTitle('), source.indexOf('async function _saveTitles('));
  assert.match(sidebar, /_titleLine\(c, canEdit\)/);
  assert.match(titleLine, /canEdit \? [^]*data-action="sheetAddTitle"[^]*Ajouter un titre/);
  assert.match(quick, /canControlCharacter\(character\)/);
  assert.match(quick, /e\.key === 'Escape'/);
  assert.match(quick, /_norm\(t\) === _norm\(title\)/);
  assert.match(quick, /_saveTitles\(line, title\)/);
  assert.doesNotMatch(quick, /openModal|promptModal|updateInCol|renderCharSheet/);
  assert.match(source, /const titres = added \? \[\.\.\.before, added\]/);
});

test('fiche : une surface de défilement commune au bandeau, aux objets et aux sorts', () => {
  assert.match(sheetCss, /#char-sheet-area #char-tabs-v3 \{[^}]*position:sticky; top:var\(--cs-tools-height\)/);
  assert.match(sheetCss, /\.iv:not\(\.is-narrow\) \.iv-sheet \{\s*position:sticky/);
  assert.match(sheetCss, /\.cs-grim-sheet \{\s*position:sticky/);
  assert.match(source, /area\?\.closest\('#char-sheet-area'\)\?\.scrollTop/);
  // Une ouverture directe part du haut ; un changement depuis la barre
  // épinglée garde l’identité masquée et respecte la position mémorisée.
  assert.match(source, /const target = scrollTop \?\? 0/);
  assert.match(source, /scroller\.scrollTop = target/);
  assert.match(source, /depth:Math\.max\(0, top - dock\)/);
  assert.match(source, /_restoreTabScroll\(saved\?\.depth \? dock \+ saved\.depth : start, true\)/);
});

test('le bandeau est compact sans masquer les titres ni proposer de changement de taille', () => {
  assert.doesNotMatch(source, /_smallSheet|sheetDensity|data-compact/);
  assert.doesNotMatch(sheetCss, /data-compact|\.cs-density/);
  assert.match(sheetCss, /\.ids-copy \.ids-titles \{[^}]*display:flex/);
});

test('onglets de fiche : huit accès directs, sur deux lignes suivant la largeur réellement disponible', () => {
  const tabs = source.slice(source.indexOf('function _buildTabsHtml'), source.indexOf('const _identityNumber'));
  assert.deepEqual([...tabs.matchAll(/\{ k: '([^']+)'/g)].map(m => m[1]),
    ['apercu','combat','capacites','sorts','inv','compte','journal','profil']);
  assert.match(tabs, /role="tab"[^]*aria-selected=[^]*aria-controls="char-tab-content"[^]*tabindex=/);
  assert.match(sheetCss, /#char-sheet-area #char-tabs-v3 \{[^}]*grid-template-columns:repeat\(8,minmax\(0,\d+px\)\)/);
  assert.match(sheetCss, /@container character-sheet [^{]*\{[^@]*#char-tabs-v3 \{ grid-template-columns:repeat\(4,minmax\(0,1fr\)\)/);
  assert.doesNotMatch(sheetCss, /\.tab-v3 \{ grid-row:1/);
  assert.match(source, /next\.focus\(\{ preventScroll:true \}\); showCharTab/);
});

test('les builds se créent, changent et se suppriment depuis la fiche sans modale', () => {
  assert.match(source, /data-popover="builds"/);
  assert.match(source, /class="ids-pop ids-pop-builds"/);
  assert.match(source, /data-action="renameCharacterBuild"/);
  assert.doesNotMatch(source, /function openCharacterBuildsModal/);
  assert.doesNotMatch(source, /openModal\('Builds du personnage'/);
  assert.match(css, /\.cs-v3 \.ids-build-option\.is-active/);
  assert.match(css, /\.cs-v3 [^{\n]*\.ids-build-create/);
  const deletion = source.slice(source.indexOf('async function deleteCharacterBuild'), source.indexOf('async function setCharAura'));
  assert.match(deletion, /label: '↶ Annuler'/);
  assert.match(deletion, /builds\.splice\(Math\.min\(index, builds\.length\), 0, deleted\)/);
  assert.doesNotMatch(deletion, /cloneState\(before\.builds\)/);
  assert.match(deletion, /await _persistCharacterBuildState\(c\)/);
});

test('les modes lecture et mobile restent sûrs', () => {
  assert.match(source, /canEdit \? .<button type="button" class="ids-expand" data-action="sheetIdentityToggle"/);
  assert.match(source, /function _openSheetTools\(\)[^]*if \(!c \|\| !canControlCharacter\(c\)\) return;/);
  const control = source.slice(source.indexOf('function _sheetController'), source.indexOf('function _buildSidebarHtml'));
  assert.match(control, /if \(!STATE\.isAdmin\) return '';[^]*class="ids-owner" data-action="reassignCharOwner"/);
  assert.match(control, /if \(!c \|\| !canControlCharacter\(c\)\) return;[^]*data-action="passCharacterRelay"/);
  assert.match(sidebar, /id="cs-relay"[^>]*>\$\{_sheetController\(c,\s*canEdit\)\}/);
  assert.match(css, /@media \(max-width: 1080px\)[\s\S]*?\.cs-v3 \.id-side\.ids \{[^}]*position: relative !important;[^}]*top: auto !important;[^}]*max-height: none;[^}]*overflow: visible;[^}]*\}/);
  assert.doesNotMatch(sidebar, /class="xp-block"/);
  assert.doesNotMatch(sidebar, /class="or-card"/);
  assert.doesNotMatch(sidebar, /class="aura-row"/);
});
