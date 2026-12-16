import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { forecastHtml, forecastSource, forecastVersion, comparisonHtml } from '../assets/js/features/characters/spell-forecast.js';
import { afflictionSaveStat, getAfflictionEtatId } from '../assets/js/shared/spell-runes.js';

test('Forge : conserver les seuils choisis, sans inventer des chances hors plage', () => {
  const view = goal => forecastHtml({ title:'Dégâts', formula:'2d8+1', context:'', goal });
  assert.match(view(21), /21<\/b>[\s\S]+>0 %<\/output>/);
  assert.match(view(2), /2<\/b>[\s\S]+>100 %<\/output>/);
  assert.match(view(10), /56,3 %/);
  assert.match(view(17), /1,6 %/);
  assert.doesNotMatch(view(10), /undefined|NaN/);
  assert.equal(forecastHtml({ formula:'effet libre' }), '');
});

test('Écho arrondit chaque résultat du dé, le transfert de PM respecte le coût après réduction', () => {
  const view = impact => forecastVersion({impact:{title:'Effet',formula:'1d4',...impact},facts:[],details:{}}).stat;
  const echo = view({echo:true});
  // 1 → 1, 2 → 3, 3 → 4, 4 → 6 : les seuils 2 et 3 sont identiques.
  assert.deepEqual(echo,{min:1,max:6,mean:3.5,probability:[1,.75,.75,.5,.25,.25]});
  assert.deepEqual(view({cap:2}),{min:1,max:2,mean:1.75,probability:[1,.75]});
  assert.deepEqual(view({cap:0}),{min:0,max:0,mean:0,probability:[]});
});

test('Comparaison : même jet de référence, pas de fausse équivalence entre soin et attaque', () => {
  const version = (title,formula,price) => forecastVersion({
    impact:{ title,formula }, price, facts:[{ k:'Portée',v:'3 cases' }], details:{ Noyau:'Feu' },
  });
  const a = version('Dégâts','1d6','4 PM');
  const b = version('Dégâts','2d6','6 PM');
  const c = version('Soins','2d4','6 PM');
  const changes = comparisonHtml(a,b,7);
  assert.match(changes, /≥ 7<\/th><td>0 %<\/td><td>58,3 %/);
  assert.match(changes, /Moyenne<\/th><td>3,5<\/td><td>7</);
  assert.doesNotMatch(changes, /Noyau|Portée/);
  assert.doesNotMatch(comparisonHtml(b,c,7), /Moyenne|≥/);
  assert.match(comparisonHtml(a,c,7), /Soins/);
  assert.doesNotMatch(comparisonHtml(a,a,7), /<table/);
});

test('La prévision ne transforme pas un Drain en soin fixe et distingue les PM', () => {
  const drain = { id:'prot', slot:'prot', drain:true, mode:'soin' };
  const ctx = { prot:{ value:'2d4+3' } };
  assert.equal(forecastSource([drain],ctx),null);
  const mana = forecastSource([{ ...drain, drain:false, mode:'mana' }],ctx);
  assert.equal(mana.unit,'PM');
  assert.equal(mana.formula,'2d4+3');
  assert.equal(forecastSource([{id:'affl'}],ctx,'1d4+2').formula,'1d4+2');
});

test('Résistance : l’état l’emporte, sans perdre les anciennes statistiques de sauvegarde', () => {
  const spell = { afflictionMode:'etat', afflictionSaveStat:'force', afflictionStateId:'incapacitated' };
  assert.equal(getAfflictionEtatId(spell),'stunned');
  assert.equal(afflictionSaveStat(spell, { defaultSaveStat:'sagesse' }),'sagesse');
  assert.equal(afflictionSaveStat(spell, null),'force');
  assert.equal(afflictionSaveStat({ ...spell, afflictionMode:'dot' }, { defaultSaveStat:'sagesse' }),'force');
  assert.equal(afflictionSaveStat({}),'constitution');
});

test('Pas de lecture du catalogue à l’ouverture ni à la frappe pour le consommable', () => {
  const src = readFileSync(new URL('../assets/js/features/characters/spells.js',import.meta.url),'utf8');
  const picker = src.slice(src.indexOf('function _bindConsumablePicker('),src.indexOf('function _consumableSectionHtml('));
  assert.match(picker, /addEventListener\('focus'[\s\S]*readShopIndex\([\s\S]*once:true/);
  const manual = picker.indexOf("more.addEventListener('click'");
  assert.ok(manual > 0);
  assert.doesNotMatch(picker.slice(0,manual), /loadCollection\(/);
  assert.doesNotMatch(src.replace(picker,''), /loadCollection\('shop'\)/);
});

test('Les malus sur une touche ou un soin ne peuvent pas rendre le résultat négatif', () => {
  for (const id of ['dmg','soin']) {
    const impact = forecastSource([{id}],{ [id]:{value:'1d4-2'} });
    const read = effect => forecastVersion({impact:effect, facts:[], details:{}}).stat;
    assert.deepEqual(read(impact), {min:1, max:2, mean:1.25, probability:[1,.25]});
    assert.match(forecastHtml({...impact,goal:2,context:''}), /25 %/);
    assert.deepEqual(read({...impact,formula:'1d4-6'}), {min:1,max:1,mean:1,probability:[]});
  }
});
