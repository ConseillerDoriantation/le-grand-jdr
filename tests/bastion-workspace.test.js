import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { _esc, _norm, _searchIncludes, plural } from '../assets/js/shared/html.js';
import { goldLabel, formatGold } from '../assets/js/shared/format.js';
import { getInventoryReadableDocument } from '../assets/js/shared/inventory-utils.js';
import { bastionChestDocumentItem, bastionDepositGroups } from '../assets/js/shared/bastion-chest.js';
import { roomFundingPlan } from '../assets/js/shared/bastion-investments.js';
import { normalizeMarketPrice } from '../assets/js/shared/bastion-market.js';

// Comme dans bastion-chest.test : isoler le rendu sans démarrer la session Firebase.
const source = name => readFileSync(new URL('../assets/js/features/' + name + '.js', import.meta.url), 'utf8').replaceAll('\r', '');
const bastion = source('bastion');
const market = source('bastion-market-ui');
const empty = () => '';
function view(src, names, context) {
  const functions = names.map(name => {
    const from = src.indexOf('function ' + name + '(');
    const to = src.indexOf('\n}', from);
    assert.ok(from !== -1 && to > from, name);
    return src.slice(from, to + 2);
  });
  const deps = { _esc, _norm, _searchIncludes, plural, goldLabel, formatGold, _bsIcon: empty, ...context };
  return new Function(...Object.keys(deps), functions.join('\n') + '\nreturn {' + names.join(',') + '};')(...Object.values(deps));
}

test('Salles : un niveau apparaît une seule fois et un chantier suspend le niveau actif', () => {
  const { _roomStep, _roomMatches, _renderRoomDetails } = view(bastion, [
    '_roomStep', '_roomNiveau', '_roomMatches', '_getNiveauData', '_maxLevel', '_roomLevelLabel',
    '_roomApplication', '_renderRoomDetails', '_levelSchedule', '_roomBenefits', '_constructionPanel',
  ], {
    STATE: { isAdmin: false }, NIVEAU_LABEL: [], _roomInvestmentAvailable: () => 200,
    _meter: empty, _renderContribution: empty, _renderRoomPersonnel: empty, _roomSymbol: empty, roomFundingPlan,
  });
  const def = { slug: 'forge', nom: 'Forge', niveaux: [1,2,3].map(n => ({
    cout: 100 * n, semaines: 2, bonus: 'Service ' + n, application: n === 2 ? 'auto' : 'session',
  })) };
  for (const [niveau, weeksLeftToBuild, group] of [[0,0,'todo'], [1,1,'building'], [2,0,'built'], [3,0,'built']]) {
    const b = { salles: { forge: { niveau, weeksLeftToBuild } } };
    const step = _roomStep(b,def);
    const html = _renderRoomDetails(b,step);
    assert.deepEqual(['built','building','todo'].filter(key => _roomMatches(step, key)), [group]);
    assert.deepEqual(html.match(/Service \d/g).sort(), ['Service 1','Service 2','Service 3']);
    assert.equal(html.includes('Services suspendus'), !!weeksLeftToBuild);
    assert.equal(html.includes('Maximum'), niveau === 3);
    assert.match(html, /Automatique/);
    assert.doesNotMatch(html, /_bastion(?:Build|CancelBuild|EditRoom)/);
  }
});

test('Coffre : le filtre suit le personnage actif, même avec deux fiches accessibles', () => {
  const chars = [{ id:'a', nom:'Aelyra' }, { id:'b', nom:'Gunnar' }];
  const STORE = { coffreFilter:'mine' };
  const b = { coffre: [
    { id:'p', nom:'Potion', type:'potion', source:'🎒 Aelyra', quantite:3 },
    { id:'l', nom:'Traité des runes', source:'🎒 Gunnar', originalItem:{ type:'livre', readableContent:'La forge' }, quantite:1 },
  ] };
  let scope = chars[0];
  const { _chestList } = view(bastion, ['_chestList','_coffreItemCategory'], {
    _bastionScopeChar: () => scope, CHEST_TYPES: { scrolls:'Livres', potions:'Potions' },
    _findShopItem: () => null, _itemThumb: empty, STORE, bastionChestDocumentItem, getInventoryReadableDocument,
  });
  assert.doesNotMatch(_chestList(b,chars).list, /Traité/);
  scope = chars[1];
  assert.doesNotMatch(_chestList(b,chars).list, /Potion/);
  STORE.coffreFilter = 'readable';
  STORE.coffreSearch = 'traite';
  const { list, filters } = _chestList(b,chars);
  assert.match(filters, /À lire \(1\)/);
  assert.match(filters, /Tout \(1\)/);
  assert.match(list, /_bastionReadChestItem/);
  STORE.coffreSearch = 'absent';
  assert.match(_chestList(b,chars).list, /Effacer les filtres/);
});

test('Coffre : le plein bloque les deux entrées de dépôt, pas la consultation', () => {
  const char = { id:'a', nom:'Aelyra', inventaire:[{ nom:'Pomme', qte:1 }] };
  const { _renderCoffre } = view(bastion, ['_renderCoffre','_chestList','_coffreItemCategory','_bagRows','_bastionInvCount'], {
    _bastionCapacity: () => 10, _eligibleChars: () => [char], _bastionScopeChar: () => char,
    _getRoomDef: empty, _findShopItem: () => null, CHEST_TYPES:{ scrolls:'Livres' },
    getInventoryReadableDocument, bastionChestDocumentItem,
    _itemThumb: empty, characterAvatarHtml: empty, _meter: empty, _treasuryActions: empty,
    STORE: { coffreFilter:'all' }, bastionDepositGroups,
  });
  for (const quantite of [9,10,11]) {
    const html = _renderCoffre({ coffre:[{id:'doc', nom:'Codex', originalItem:{type:'livre', readableContent:'Notes'}, quantite}] });
    assert.equal(/_bastionOpenDeposit[^>]+disabled/.test(html), quantite >= 10);
    assert.equal(/_bastionDepositFromBag[^>]+disabled/.test(html), quantite >= 10);
    assert.match(html, /_bastionReadChestItem/);
    assert.match(html, /_bastionCoffreOpen/);
  }
});

test('Mur : la recherche inclut les réponses et ne fuit pas dans les archives', () => {
  const _wallUi = { visible:12, filter:'all', query:'reunion demain' };
  const { _wallFeed } = view(bastion, ['_wallFeed'], {
    _wallUi, _feeds:{}, _wallComments:[], _wallIdentity: () => null, _wallHydrateMedia: empty,
    _wallCard: post => post.id, isMarketListing: () => false,
    bastionWallCommentsForPost: () => [{ text:'La réunion est prévue demain.' }],
  });
  const posts = [{id:'A', status:'active'}, {id:'B', status:'resolved'}];
  assert.equal(_wallFeed(posts).trim(), 'A');
  _wallUi.filter = 'archive';
  assert.equal(_wallFeed(posts).trim(), 'B');
});

test('Marché : les compteurs combinent la recherche et la famille, sans limiter les autres modes', () => {
  const ui = { family:'armes', mode:'mine', query:'arc' };
  const { _matches, _marketModes, _resetFilters } = view(market, ['_matches','_marketModes','_resetFilters'], {
    MK:{ui}, _isMyListing: entry => entry.mine, _familyOf: item => item.type, _marketKind: empty,
  });
  const base = { name:'Arc court', item:{type:'armes'}, state:'open' };
  const all = [base, {...base, mine:true, auction:true}, {...base, state:'sold'},
    {...base, name:'Épée'}, {...base, item:{type:'bijoux'}}];
  assert.equal(all.filter(v => _matches(v)).length, 1);
  const modes = _marketModes(all);
  assert.match(modes, /Tout <span>2/);
  assert.match(modes, /Enchères <span>1/);
  assert.match(modes, /Prix fixe <span>1/);
  assert.match(modes, /Mes ventes <span>1/);
  _resetFilters();
  assert.ok(all.every(v => _matches(v)));
});

test('Marché : les traits importés affichent leur effet sans interpréter de HTML', () => {
  const { _traitLine } = view(market, ['_traitLine'], {});
  assert.match(_traitLine('Percée'), /Percée/);
  assert.match(_traitLine({ nom:'Élan', desc:'Vitesse <10' }), /Élan.*Vitesse &lt;10/);
  assert.equal(_traitLine({}), '');
});

test('Marché : prix du lot, surenchère et quantité restent validés lors du changement de format', () => {
  const { _saleReady } = view(market, ['_saleReady'], { normalizeMarketPrice });
  const sale = { mode:'auction', price:'35', qty:2, limit:2, buyNow:'35' };
  assert.equal(_saleReady(sale), false);
  assert.equal(_saleReady({...sale, buyNow:'36'}), true);
  assert.equal(_saleReady({...sale, buyNow:'', qty:3}), false);
  assert.equal(_saleReady({...sale, mode:'fixed'}), true);
});
