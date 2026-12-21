import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../assets/js/features/characters.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../assets/css/characters-switcher.css', import.meta.url), 'utf8');
const sheetCss = readFileSync(new URL('../assets/css/character-overview.css', import.meta.url), 'utf8');
const slice = (from, to) => source.slice(source.indexOf(from), source.indexOf(to));
const switcher = slice('function _buildCharSwitchHtml', '// ── Sélecteur de personnage : trombinoscope');
const roster = slice('function _charRosterHtml', 'function _buildCharSwitchHtml');
const tile = slice('function _charSwitchTileHtml', 'const _rosterCountLabel');

test('le bandeau propose les fiches récentes en un clic, sans la liste cachée de tous les portraits', () => {
  assert.match(switcher, /pickRecentCharacters\(getRecentCharacterIds\(\), switchable, \{ excludeId: cur\?\.id, max: RECENT_SWITCH_MAX \}\)/);
  assert.match(switcher, /class="cs-charpick-recents" role="group"/);
  assert.match(source, /id="cs-sheet-actions">\s*<button [^>]*class="cs-open-roster" data-action="toggleCharPicker"[^>]*aria-controls="cs-roster"/);
  assert.match(switcher, /class="cs-charpick-btn"[^>]*data-action="toggleCharPicker"/);
  assert.doesNotMatch(switcher, /_charRosterHtml|cs-roster-tile/);
  assert.match(source, /rememberRecentCharacter\(c\.id\)/);
});

test('un changement de fiche revérifie les droits et reste sur la section active', () => {
  const select = slice('function selectChar(', 'function _adminOwnerKey');
  assert.match(select, /getCharacterById\(id, null\)/);
  assert.match(select, /if \(!c \|\| !canControlCharacter\(c\)\)[^]*return;[^]*renderCharSheet\(c, charSession\.getCurrentCharTab\(\)/);
});

test('le trombinoscope est construit à l’ouverture et groupé par compte en vue MJ', () => {
  const open = slice('function toggleCharPicker', 'function _charPickFilter');
  assert.match(open, /toggleSheetFlyout\(trigger,[^]*id:'cs-roster'[^]*_charRosterHtml\(charSession\.getCurrentChar\(\)\?\.id, charSession\.getCanEditChar\(\)\)/);
  assert.match(source, /currentFlyout\(\)\?\.id === 'cs-roster'\) closeFlyout\(focusButton\)/);
  assert.match(roster, /const chars = getVisibleCharacters\(\)/);
  assert.doesNotMatch(roster, /RECENT_SWITCH_MAX|pickRecentCharacters/);
  assert.match(roster, /const owners = STATE\.isAdmin \? _charOwners\(chars\) : \[\];/);
  assert.match(roster, /class="cs-roster-owner"/);
  assert.match(source, /chars: _aliveFirst\(sorted\)/);
  assert.match(source, /Number\(!a\.uid\) - Number\(!b\.uid\)/);
  // Plus de filtre par compte en deux étapes : le regroupement le remplace.
  assert.doesNotMatch(source, /charPickAccount|cs-charpick-account|cs-charpick-row/);
});

test('un portrait garde l’onglet courant et s’ouvre dans un nouvel onglet au clic molette', () => {
  assert.match(tile, /data-action="selectChar"/);
  assert.match(tile, /data-nav-page="characters" data-nav-sub="\$\{_esc\(`\$\{ch\.id\}\/\$\{tab\}`\)\}"/);
  assert.match(tile, /' is-dead'/);
  assert.match(tile, /aria-current="true"/);
  const tabSwitch = slice('function showCharTab', '// Le panneau pointe');
  assert.match(tabSwitch, /tile\.dataset\.navSub = `\$\{tile\.dataset\.id\}\/\$\{v3\}`/);
});

test('le filtre reste optionnel : Entrée ouvre le premier portrait, Échap referme', () => {
  assert.match(source, /tile\.hidden = !_searchIncludes\(tile\.dataset\.search \|\| '', q\)/);
  assert.match(source, /if \(e\.key === 'Enter'\) \{ e\.preventDefault\(\); tiles\[0\]\?\.click\(\); \}/);
  assert.match(source, /_closeCharPicker\(\{ focusButton: true \}\)/);
  // Pas de clavier virtuel imposé sur écran tactile.
  assert.match(source, /matchMedia\?\.\('\(pointer: fine\)'\)\.matches/);
});

test('le sélecteur précède les fiches récentes et reste utilisable quand la fiche se resserre', () => {
  assert.match(source, /querySelector\('\.cs-open-roster'\)\?\.after\(recent\)/);
  assert.match(sheetCss, /#cs-sheet-actions \.cs-open-roster \{[^}]*flex:none;/);
  assert.match(sheetCss, /#cs-sheet-actions \.cs-charpick-recents \{[^}]*container:recents/);
  assert.match(sheetCss, /@container recents [^{]*\{[^}]*\.cs-charpick-recent:nth-child[^}]*display:none/);
  assert.match(switcher, /class="cs-charpick-btn"[\s\S]*?<\/button>\s*\$\{recentsHtml\}/);
  assert.doesNotMatch(source, /class="cs-top-spacer"/);
});

test('un nom de personnage long ne peut pas élargir sa tuile', () => {
  assert.match(css, /\.cs-v3 \.cs-roster-tile \{[^}]*inline-size: var\(--cs-roster-tile-width\);[^}]*min-inline-size: 0;/);
  assert.match(css, /\.cs-v3 \.cs-roster-name \{[^}]*inline-size: 100%;[^}]*text-overflow: ellipsis;[^}]*white-space: nowrap;/);
  assert.match(tile, /title="\$\{_esc\(`\$\{name\} — \$\{meta\}`\)\}"/);
});

test('le trombinoscope s’ajuste au contenu ; les groupes se dimensionnent par nombre de portraits visibles', () => {
  assert.match(sheetCss, /#cs-roster \.cs-charpick-menu\.cs-roster \{[^}]*width:100%;/);
  assert.match(css, /\.cs-v3 \.cs-roster-group \{[^}]*flex: 0 0 auto;[^}]*min\(var\(--portrait-count\), 6\)/);
  assert.match(roster, /style="--portrait-count:\$\{g\.chars\.length\}"/);
  assert.match(roster, /<b title="\$\{_esc\(g\.label\)\}">/);
  assert.match(source, /group\.style\.setProperty\('--portrait-count', inGroup\)/);
});
