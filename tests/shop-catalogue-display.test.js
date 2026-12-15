import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getItemBaseStatBonus } from '../assets/js/shared/char-stats.js';
import { getWeaponDamageStatKeys, normalizeStatKey } from '../assets/js/shared/equipment-utils.js';
import { shopMotif, shopPicture } from '../assets/js/features/shop-visuals.js';
import { damageProfileToRelations } from '../assets/js/shared/shop-item-editor.js';
import { normalizeShopItemForTemplate } from '../assets/js/shared/inventory-utils.js';
import { signedNumber } from '../assets/js/shared/format.js';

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

test('« Tout » affiche la même sélection et le même ordre en liste et en galerie', () => {
  const shop = source('shop');
  const render = new Function('STATE', '_shopView', '_filterSort', '_bulkMode', `
    const _view='home', _cardCtx=()=>({}),
      _renderItemList=items=>items.join('/'), _renderCard=item=>item, _renderPagination=()=>'';
    ${shop.slice(shop.indexOf('function _renderResultsHtml('), shop.indexOf('function _renderPagination('))}
    return _renderResultsHtml;
  `);
  const items = { slice: ['b','a'], p: 1, pages: 1 };
  const grid = render({}, 'grille','ordre',false);
  assert.match(grid(items), /sh-items-grid">ba/);
  assert.match(grid({ ...items, slice:[], hasFilters:true }), /data-sh-action="resetFilters"/);
  assert.doesNotMatch(grid({ ...items, slice:[] }), /data-sh-action="openItemModal"/);
  assert.match(grid({ ...items, hasFilters: true }), /sh-items-grid">ba/);
  assert.equal(render({}, 'liste','ordre',false)(items), 'b/a');
  assert.match(render({}, 'grille','prix',false)(items), /sh-items-grid">ba/);
});

test('un rayon filtré change la fiche visible, jamais la référence sauf si elle devient privée', () => {
  const shop = source('shop');
  const data = [{id:'a'}, {id:'b', categorieId:'secret'}, {id:'c', masque:true}];
  const state = {isAdmin:true};
  const choose = new Function('STATE', '_catalogById', '_cats', `
    let _counterId = 'a', _comparedId = null;
    ${shop.slice(shop.indexOf('function _publicItem('), shop.indexOf('function _pinMessage('))}
    return (slice, pin = _comparedId) => {
      _comparedId = pin;
      _chooseCounterItem({slice});
      return [_counterId, _comparedId];
    };
  `)(state, new Map(data.map(item => [item.id, item])), [{id:'secret', masquee:true}]);
  assert.deepEqual(choose([data[1]], 'a'), ['b', 'a']);
  assert.deepEqual(choose([]), [null,'a']);
  assert.deepEqual(choose(data, 'b'), ['a','b']);
  state.isAdmin = false;
  assert.deepEqual(choose([data[0]]), ['a',null]);
  assert.deepEqual(choose([data[0]],'c'), ['a',null]);
  assert.deepEqual(choose([], 'supprimé'), [null,null]);
});


test('le comparateur distingue prix identiques, écarts, stock épuisé et effet permanent', () => {
  const shop = source('shop');
  const compare = new Function('damageProfileToRelations','signed', `
    const _fmtOr=String, _esc=String, _shopThumbnail=()=>'', _catInfo=()=>null, _cardCtx=()=>({}),
      _itemRarity=()=>({name:'Commun'}), _getItemTraits=i=>i.traits || [],
      _traitPurchaseStatus=()=>({recyclable:false}), _itemFacts=()=>[], _itemTypeChips=()=>[],
      _getStatBonusEntries=()=>[], _buyBtnHtml=i=>i.id+' au panier', _itemBuyState=()=>({});
    ${shop.slice(shop.indexOf('function _itemDispo('),shop.indexOf('function _itemBuyState('))}
    ${shop.slice(shop.indexOf('function _pairRows('),shop.indexOf('function _closeDetailButton('))}
    ${shop.slice(shop.indexOf('function _itemExtraEffects('),shop.indexOf('function _publicArticleDetails('))}
    return _compareTwoItems;
  `)(damageProfileToRelations,signedNumber);
  const a = { id:'a', nom:'Lame', prix:220, dispo:-1, traits:['Ancien'], pvMaxBonus:4, skillBonuses:{ Perception:-1 } };
  const b = { id:'b', nom:'Arc', prix:90, dispo:0 };
  const html = compare(a,b,true);
  for (const value of ['130 or de moins','Épuisé','Illimité','Ancien · Permanent','PV +4','Perception -1','a au panier','b au panier']) {
    assert.ok(html.includes(value), value);
  }
  assert.match(compare(b,a,true), /130 or de plus/);
  assert.match(compare(a, { ...b, prix:220 },true), /Même prix/);
});

test('vue joueur : le type courant détermine les effets visibles sans altérer la saisie ni publier le texte privé', () => {
  const shop = source('shop');
  const render = new Function('normalizeShopItemForTemplate', 'damageProfileToRelations', 'signed', `
    const _shopReadableDraft = {}, _getItemTraits = () => [], _getStatBonusEntries = () => [],
      _itemFacts = () => [], PRIX_VENTE_RATIO = .6, _fmtOr = String, _esc = String, _shopIcon = () => '';
    ${shop.slice(shop.indexOf('function _siDisplayItem('), shop.indexOf('function _siPlayerHtml('))}
    ${shop.slice(shop.indexOf('function _itemExtraEffects('), shop.indexOf('function _renderDetailPanelHtml('))}
    return draft => _publicArticleDetails(_siDisplayItem(draft), { prix:10 }, _siHasReading(draft.readableContent));
  `)(normalizeShopItemForTemplate, damageProfileToRelations, signedNumber);
  const draft = { template:'classique', effet:'Tisane', pvMaxBonus:4, degats:'2d6', readableTitle:'Journal', readableContent:'<p>Secret</p>' };
  const tea = render(draft);
  assert.match(tea,/Tisane/);
  assert.match(tea,/À lire après achat : Journal/);
  assert.doesNotMatch(tea,/Secret|PV \+4/);
  assert.equal(draft.pvMaxBonus,4);
  const weapon = render({ ...draft, template:'arme', readableContent:'<p><br></p>' });
  assert.match(weapon,/PV \+4/);
  assert.doesNotMatch(weapon,/Tisane|À lire après achat/);
});

test('les icônes du catalogue dépendent de la pièce, sans toucher à son contenu', () => {
  for (const [nom, template, expected] of [
    ['Arc de frêne','arme','bow'], ['Lame de l’aurore','arme','sword'],
    ['Cuirasse','armure','armor'], ['Gants du guet','armure','glove'], ['Bouclier','arme','shield'],
    ['Main gauche','bijou','pendant'], ['Potion de mana','classique','mana'], ['Pain','classique','bread'],
    ['Livre','classique','book'], ['Aurore','classique','bag'],
  ]) {
    const item = Object.freeze({nom,template});
    assert.equal(shopMotif(item), expected);
    const icon = shopPicture(item, template);
    assert.match(icon,/^<svg class="shc-symbol".*stroke="currentColor"/);
    assert.match(icon,/<(?:path|circle|rect) /);
    assert.doesNotMatch(icon,/style=|url\(/);
  }
});
