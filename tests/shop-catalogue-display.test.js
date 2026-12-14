import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getItemBaseStatBonus } from '../assets/js/shared/char-stats.js';
import { getWeaponDamageStatKeys, normalizeStatKey } from '../assets/js/shared/equipment-utils.js';

const source = name => readFileSync(new URL(`../assets/js/features/${name}.js`, import.meta.url), 'utf8');
const itemStats = source('shop-item-stats');
// Le catalogue des raretés charge Firebase. Ici, seules les fonctions locales
// de présentation et de filtrage sont à exécuter, avec les vrais calculs de fiche.
const { shopDisplayStats, filterKeys } = new Function(
  'getItemBaseStatBonus', '_getDegatsStats', '_normalizeStatKey',
  itemStats.slice(itemStats.indexOf('export const ITEM_STATS')).replaceAll('export ', '') +
    '\nreturn { shopDisplayStats, filterKeys:_getItemStatFilterKeys };',
)(getItemBaseStatBonus, getWeaponDamageStatKeys, normalizeStatKey);

test('les stats de la boutique respectent les formats de la fiche et les bonus négatifs', () => {
  const item = { statBonuses: { force: 2, dex: -1 }, statsBonus: { ch: 4, sa: 1 }, co: 2, for: 6, stats: 'Int +3' };
  assert.deepEqual(shopDisplayStats(item), { for: 2, dex: -1, in: 3, sa: 1, co: 2, ch: 4 });
  assert.equal(shopDisplayStats({ statBonuses: { fo: 1, for: 4 } }).for, 1);
  assert.deepEqual(filterKeys({ template: 'bijou', statsBonus: { for: 3, sagesse: -2 } }), ['force','sagesse']);
});

test('zéro explicite masque une ancienne valeur en texte libre et les bonus artisan ne sont pas revendus', () => {
  const item = { statBonuses: { force: 0 }, stats: 'For +9 · Dex +1', upgrades: { statBonus: { force: 1 } } };
  assert.equal(shopDisplayStats(item).for, 0);
  assert.deepEqual(filterKeys(item), ['dexterite']);
  assert.equal(getItemBaseStatBonus({}, 'force'), 0);
  assert.equal(shopDisplayStats({ stats: 'Force +4' }).for, 4);
});

test('« Tout » passe réellement des rayons à la liste et respecte le tri et les filtres', () => {
  const shop = source('shop');
  const render = new Function('STATE', '_shopView', '_filterSort', '_bulkMode', `
    const _view='home', _cardCtx=()=>({}), _renderHomeShelves=()=>'rayons',
      _renderItemList=items=>items.join('/'), _renderCard=item=>item, _renderPagination=()=>'';
    ${shop.slice(shop.indexOf('function _renderResultsHtml('), shop.indexOf('function _shopPick('))}
    return _renderResultsHtml;
  `);
  const items = { slice: ['b','a'], p: 1, pages: 1 };
  const grid = render({}, 'grille','ordre',false);
  assert.equal(grid(items), 'rayons');
  assert.match(grid({ ...items, hasFilters: true }), /sh-items-grid">ba/);
  assert.equal(render({}, 'liste','ordre',false)(items), 'b/a');
  assert.match(render({}, 'grille','prix',false)(items), /sh-items-grid">ba/);
});
