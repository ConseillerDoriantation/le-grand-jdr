import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { _esc, foldText } from '../assets/js/shared/html.js';
import { getMod, levelPointBudget, ITEM_STAT_META, ITEM_STAT_BY_FULL, STAT_META } from '../assets/js/shared/char-stats.js';
import { signedNumber } from '../assets/js/shared/format.js';
import { itemBonuses } from '../assets/js/shared/item-facts.js';
import { journalEntries } from '../assets/js/features/characters/journal-index.js';
import { _shopIcon, itemSymbolName } from '../assets/js/features/shop-visuals.js';

// Exercer le rendu de la vraie fiche sans démarrer la session ni la boutique.
const source = readFileSync(new URL('../assets/js/features/characters/overview.js', import.meta.url), 'utf8');
function overview() {
  return runInNewContext(source.replace(/^import .*$/gm, '').replace(/^export /gm, '')
    + '\n({ render: sheetOverviewHtml, mount: mountOverview, unspentStatPoints, select: key => { focus.key = key; } })', {
    _esc, foldText, journalEntries, _shopIcon, itemSymbolName,
    levelPointBudget, signedNumber, calcPalier: () => 100, calcDeckMax: () => 10,
    sheetInventoryEntries: () => [], getPrimaryWeaponSlotId: () => 'main',
    getEquipmentSlots: () => ['main', 'torse', 'bottes', 'bouclier', 'anneau', 'autre'].map(id => ({ id, label:id })),
    getMainWeapon: () => null, getArmorSetData: () => ({}), itemBonuses,
    itemPassives: item => item.traits || [], getItemEffectText: () => '',
    inventoryArt: item => ({ src:item.image }), sheetItemDetails: () => '',
    getWeaponDegatsParts: (c, item) => item.damage, prepared: s => s?.actif,
    getDeckUsage: (spells = []) => ({ used:spells.length }), spellValidationState: () => 'ok',
    spellCastFacts: () => [], overviewSpell: s => ({
      s, vm:s, cores:[], key:'spell:' + s.id, label:'Action', amount:'2 PM', art:s.image,
    }),
  });
}

// Le bandeau est partagé par l’aperçu et les autres onglets. Charger uniquement
// son rendu, avec les calculs de score et de points utilisés par la fiche.
function scores(isAdmin = false) {
  const sheet = readFileSync(new URL('../assets/js/features/characters.js', import.meta.url), 'utf8');
  const render = sheet.slice(sheet.indexOf('let statsEditorId'), sheet.indexOf('function _buildTabsHtml'));
  return runInNewContext(render + '\n_buildStatTilesHtml', {
    _esc, getMod, ITEM_STAT_BY_FULL, STATS_KEYS: STAT_META.map(s => s.key), signed: signedNumber,
    unspentStatPoints: overview().unspentStatPoints, STATE:{isAdmin},
    lsJson:{get: () => true}, _discoveryKey: () => 'test',
  });
}

test('caractéristiques : le détail distingue base, niveau et équipement sans recompter les points', () => {
  const render = scores(true);
  const c = {id:'garde', niveau:4, stats:{force:12}, statsLevelUps:{force:2}, statsBonus:{force:3}};
  const html = render(c, true);
  assert.equal(html.match(/class="cs-score"/g).length, 6);
  assert.match(html, /Force 15, modificateur \+2/);
  assert.match(html, /1 point à répartir/);
  const row = html.match(/<tr data-stat="force">[^]*?<\/tr>/)[0];
  assert.match(row, /modifier la base de 10[^]*<b>\+2<\/b>[^]*stat-force">\+3<[^]*<strong>15<\/strong>/);
  assert.match(html, /<tfoot>[^]*Base<\/span>50<[^]*Niveau<\/span>\+2<[^]*Équipement<\/span>\+3<[^]*Score<\/span>55</);
  assert.doesNotMatch(render(c, false), /inlineEditStat|allocateStat/);
});

test('caractéristiques : le joueur peut réaffecter ses points mais pas changer la base', () => {
  const render = scores();
  const c = {id:'mage', niveau:2, stats:{sagesse:11}, statsLevelUps:{sagesse:1}};
  const html = render(c, true);
  assert.doesNotMatch(html, /inlineEditStat/);
  assert.match(html, /Tous les points sont attribués/);
  assert.equal(html.match(/data-delta="1" disabled/g).length, 6);
  assert.equal(html.match(/data-delta="-1" disabled/g).length, 5);
  assert.match(html, /data-key="sagesse" data-delta="-1"\s+aria-label=/);
  assert.match(render({...c, niveau:1}, true), /1 point en trop/);
  assert.doesNotMatch(render({...c, niveau:3}, true), /data-delta="1" disabled/);
  assert.doesNotMatch(render(c, false), /inlineEditStat|allocateStat/);
});

test('équipement : chaque bonus non nul conserve la teinte de l’inventaire', () => {
  const { render } = overview();
  const torse = { nom:'Cuirasse', ca:2, fo:1, co:-2, pvMaxBonus:4, vitesseBonus:-1 };
  const html = render({id:'garde', equipement:{torse}}, 'apercu', false);
  assert.match(html, /class="derived-tone derived-ca">CA \+2</);
  assert.match(html, /class="stat-tone stat-force">FOR \+1</);
  assert.match(html, /class="stat-tone stat-constitution">CON -2</);
  assert.match(html, /class="derived-tone derived-pv">PV \+4</);
  assert.match(html, /class="derived-tone derived-speed">Vit\. -1</);
  assert.doesNotMatch(html, /stat-dexterite|derived-pm/);
});

test('aperçu : toutes les pièces portées précèdent les sorts, sans détail imposé', () => {
  const { render } = overview();
  const equipement = Object.fromEntries(['main','torse','bottes','bouclier','anneau','autre']
    .map(slot => [slot, { nom:'Pièce ' + slot }]));
  Object.assign(equipement.main, { image:'arme.png', traits:['Garde'], damage:{roll:'1d8 +3',statLabel:'Dex'} });
  const deck_sorts = Array.from({length:6}, (_, i) => ({ actif:true, id:i, nom:'Magie ' + i }));
  const html = render({id:'archer', equipement, deck_sorts}, 'apercu', true);
  assert.match(html, /class="prep-scores"[^]*Équipement[^]*Pièce main[^]*Pièce autre[^]*Sorts préparés[^]*Magie 0/);
  assert.equal(html.match(/data-key="gear:/g).length, 6);
  assert.match(html, /src="arme.png"[^]*Garde[^]*1d8 \+ 3 \(DEX\)/);
  assert.match(html, /Magie 3[^]*<details[^]*Magie 4/);
  assert.doesNotMatch(html, /aria-expanded="true"|sheetCloseDetail/);
});

test('aperçu : le détail suit les actualisations sans passer à un autre build ou personnage', () => {
  const { render, select, mount } = overview();
  const c = {id:'garde', activeBuildId:'a', equipement:{main:{nom:'Hache'}}};
  render(c, 'apercu', false);
  select('gear:main');
  assert.match(render(c, 'apercu', false), /sheetCloseDetail/);
  assert.doesNotMatch(render({...c, activeBuildId:'b'}, 'apercu', false), /sheetCloseDetail/);
  select('gear:main');
  assert.doesNotMatch(render({...c, id:'autre'}, 'apercu', false), /sheetCloseDetail/);
  select('gear:main');
  mount(null);
  assert.doesNotMatch(render({...c, id:'autre'}, 'apercu', false), /sheetCloseDetail/);
});

test('aperçu : sans équipement ni magie, les liens du carnet visent toujours les indices réels', () => {
  const { render } = overview();
  const c = {id:'guide', quetes:[{nom:'Finie', valide:true}, {nom:'Un pont'}, {nom:'Abri', urgent:true}],
    notesList:[{titre:'A & B', contenu:'<p>Au moulin</p>'}]};
  const html = render(c, 'apercu', false);
  assert.match(html, /Aucune pièce équipée[^]*Aucun sort préparé[^]*Carnet/);
  assert.match(html, /data-idx="2"[^]*Abri[^]*data-idx="1"[^]*Un pont/);
  assert.match(html, /data-idx="0"[^]*A &amp; B[^]*Au moulin/);
  assert.doesNotMatch(html, /Finie|sheetAddNote|sheetCloseDetail|<img/);
  assert.match(render(c, 'apercu', true), /sheetAddNote/);
});
