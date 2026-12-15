import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolveEquippedInventoryIndices } from '../assets/js/shared/equipment-utils.js';

const artisan = readFileSync(new URL('../assets/js/features/artisan.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../assets/css/shop.css', import.meta.url), 'utf8');

test('la page Artisan utilise les trois colonnes du handoff sans ancien bandeau dupliqué', () => {
  assert.match(artisan, /class="art-shell"[\s\S]*art-equipment-pane[\s\S]*art-workbench-pane[\s\S]*art-resources-pane/);
  const inlineRender = artisan.slice(artisan.indexOf('function _renderInlineArtisan'), artisan.indexOf('function _wornIndices'));
  assert.doesNotMatch(inlineRender, /sh-tool-heading--artisan|\$\{toolbar\}|modalBody/);
  assert.match(inlineRender, /class="art-shell"/);
  assert.match(css, /\.sh-artisan-page \.art-shell \{[^}]*grid-template-columns:clamp\([^)]+\) minmax\(0,1fr\) clamp\([^)]+\)/);
});

test('les objets affichent leur image inventaire avec repli sur le catalogue Boutique', () => {
  assert.match(artisan, /import \{ getInventoryItemImage, shopItemToInvEntry \}/);
  assert.match(artisan, /return getInventoryItemImage\(item, _catalogItem\(item\)\)/);
  assert.match(artisan, /_artisanItemVisual\(it, cat\)/);
  assert.match(artisan, /_artisanItemVisual\(item, cat, 'art-hero-image'\)/);
  assert.match(css, /\.sh-artisan-page \.art-item-visual img \{[^}]*object-fit:cover/);
});

test('l établi garde l ordre Traits Stats Reforge Démonter et les confirmations intégrées', () => {
  const workbench = artisan.slice(artisan.indexOf('function _renderWorkbench'), artisan.indexOf('function _renderOperationPanel'));
  const traits = workbench.indexOf('_renderTraitsSection');
  const stats = workbench.indexOf('_renderStatsSection');
  const reforge = workbench.indexOf('_renderReforgeSection');
  const dismantle = workbench.indexOf('_renderRecycleSection');
  assert.ok(traits < stats && stats < reforge && reforge < dismantle);
  assert.match(artisan, /_renderOperationPanel\(item, invIndex, c, cat, 'trait'\)/);
  assert.match(artisan, /_renderOperationPanel\(item, invIndex, c, 'Anneau', 'stat'\)/);
  assert.match(artisan, /_renderOperationPanel\(item, invIndex, c, cat, 'dismantle'\)/);
});

test('les capacités montrent les emplacements verrouillés et leur rareté de déblocage', () => {
  assert.match(artisan, /unlockRarity\(item, 'traits', index \+ 1, s\)/);
  assert.match(artisan, /class="art-trait-slot is-locked"/);
  assert.match(artisan, /class="art-mini-meter is-\$\{tone\}"/);
  assert.match(css, /\.sh-artisan-page \.art-mini-meter i\.is-locked/);
});

test('l’établi met les informations de la pièce et les opérations au même endroit', () => {
  assert.match(css, /\.sh-artisan-page \.art-wb-hero \{[^}]*display:flex;[^}]*flex-direction:column;/);
  assert.match(css, /\.sh-artisan-page \.art-hero-image \{[^}]*aspect-ratio:4\/3/);
  assert.match(css, /\.sh-artisan-page \.art-trait-slots \{[^}]*grid-template-columns:repeat\(auto-fit,minmax\(min\(224px,100%\),1fr\)\)/);
  assert.match(artisan, /formatWeaponDamageText\(item, \{ statLabel: statShort \}\)/);
  assert.match(artisan, /_artisanBalance\(c, op\.cost\)/);
  assert.match(artisan, /weaponHandsLabel\(item\)/);
  assert.match(artisan, /\$\{plural\(freeSlots, 'libre'\)\}/);
  assert.match(artisan, /\$\{plural\(available, 'disponible'\)\}/);
});

test('la liste des pièces n’impose pas au catalogue le défilement limité de l’ancienne fenêtre', () => {
  assert.match(css, /\.sh-artisan-page \.art-item-category \{[^}]*height:31px;/);
  assert.match(css, /\.sh-artisan-page \.art-item-card \{[^}]*grid-template-columns:46px minmax\(0,1fr\) auto/);
  assert.match(css, /\.sh-artisan-page \.art-item-visual \{[^}]*width:46px;[^}]*aspect-ratio:1/);
  assert.doesNotMatch(css, /^\.art-item-list\s*\{[^}]*max-height/m);
  assert.match(css, /\.sh-artisan-page #art-inline-item-list \{[^}]*overflow-y:auto/);
});

test('le responsive Artisan passe à deux puis une colonne et utilise les container queries', () => {
  assert.match(css, /@container shc \(822px < width <= 1120px\)[\s\S]*?grid-template-areas:'equipment workbench'/);
  assert.match(css, /\.art-resources-pane \{ grid-area:equipment/);
  assert.match(artisan, /art-swap-pane" data-action="_artisanPane" data-pane="resources"/);
  assert.match(artisan, /art-swap-pane" data-action="_artisanPane" data-pane="equipment"/);
  assert.match(css, /@container shc \(width <= 822px\)[\s\S]*?\.art-shell \{ display:flex; flex-direction:column;/);
  assert.match(css, /@container workbench \(max-width:640px\)[\s\S]*?\.art-stat-choices \{ grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(artisan, /top\.scrollIntoView\(/);
  assert.match(css, /\.sh-artisan-page #art-inline-item-list \{ overflow:visible/);
  assert.match(artisan, /list\.scrollTop = scroll/);
});

test('la pièce par défaut est portée, y compris si son index est 0, sans assimiler null à 0', () => {
  const utils = artisan.slice(artisan.indexOf('function _linkedEquipment'), artisan.indexOf('function _getEligibleItems'));
  const worn = Function('resolveEquippedInventoryIndices', utils + '\nreturn _wornIndices;')(resolveEquippedInventoryIndices);
  const inventaire = [{ nom:'Casque' }, { nom:'Arc' }, { nom:'Cape' }];
  assert.deepEqual([...worn({ inventaire, equipement: {
    Tête: { nom: 'Casque', sourceInvIndex: null }, Torse: { nom: 'Cape', sourceInvIndex: '' },
  } })], []);
  assert.deepEqual([...worn({ inventaire, equipement: {
    Tête: { nom: 'Casque', sourceInvIndex: 0 }, Torse: { nom: 'Cape', sourceInvIndex: '1' },
  } })], [0, 2]);
  assert.match(artisan, /items\.find\(\(\{ idx \}\) => worn\.has\(idx\)\) \?\? items\[0\]/);
});
