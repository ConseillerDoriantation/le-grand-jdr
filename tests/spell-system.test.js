import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applySpellCostPlan,
  getEnabledSpellResources,
  getSpellSystemConfig,
  getSpellSystemMode,
  invalidateSpellSystemCache,
  setSpellSystemForTests,
  spellRuneCost,
} from '../assets/js/shared/spell-system.js';

test('le système de sorts est à runes par défaut', () => {
  invalidateSpellSystemCache();
  assert.equal(getSpellSystemMode(), 'runes');
});

test('le système classique est isolé dans la configuration courante', () => {
  setSpellSystemForTests('classic');
  assert.equal(getSpellSystemMode(), 'classic');
  setSpellSystemForTests('valeur-inconnue');
  assert.equal(getSpellSystemMode(), 'runes');
});

test('une ancienne configuration reçoit toutes les ressources et le barème lié', () => {
  setSpellSystemForTests({ mode: 'runes' });
  const config = getSpellSystemConfig();
  assert.deepEqual(config.enabledResources, ['pm', 'pv', 'or', 'garde', 'none']);
  assert.equal(config.costLinked, true);
  assert.deepEqual(config.costRates, { pv: 1, or: 5, garde: 1 });
});

test('la forge ne propose que les ressources actives mais conserve celle d’un ancien sort', () => {
  setSpellSystemForTests({ enabledResources: ['pm', 'or'] });
  assert.deepEqual(getEnabledSpellResources(), ['pm', 'or']);
  assert.deepEqual(getEnabledSpellResources('pv'), ['pm', 'pv', 'or']);
  assert.deepEqual(getEnabledSpellResources('inconnue'), ['pm', 'or']);
});

test('une sélection vide est réparée pour ne pas bloquer les forges', () => {
  setSpellSystemForTests({ enabledResources: [] });
  assert.deepEqual(getEnabledSpellResources(), ['pm', 'pv', 'or', 'garde', 'none']);
});

test('les taux sont ramenés aux pas autorisés et un barème libre reste délié', () => {
  setSpellSystemForTests({
    costRates: { pv: 1.4, or: 9, garde: 4.8 },
    costTable: { Puissance: { pv: 9 } },
  });
  const config = getSpellSystemConfig();
  assert.deepEqual(config.costRates, { pv: 1.5, or: 8, garde: 5 });
  assert.equal(config.costLinked, false);
  assert.equal(spellRuneCost('Puissance', 'pv'), 9);
});

test('Recalcul MJ : suit le sort après un déplacement, ne rétablit pas les anciennes valeurs', () => {
  const spell = { id:'s', nom:'Braise', runes:['Puissance'], noyau:'Feu', pm:5, pmOverride:2 };
  const plan = [{ spell, index:0, nextCost:4 }];
  const other = { id:'x', nom:'Autre' };
  const table = [other, { ...spell, nom:'Braise vive', notes:'changé par le joueur' }];
  const result = applySpellCostPlan(table, plan);
  assert.deepEqual(result, { spells:[other,{ ...table[1], pm:4 }], applied:1 });
  assert.equal(table[1].pm,5);
  for (const edit of [{ pm:3 }, { costResource:'pv' }, { runes:[] }, { pmOverride:7 }, { designMode:'classic' }]) {
    const current = [{ ...spell, ...edit }];
    assert.deepEqual(applySpellCostPlan(current, plan), { spells:current, applied:0 });
  }
  assert.deepEqual(applySpellCostPlan(null, plan), { spells:[], applied:0 });
  assert.deepEqual(applySpellCostPlan([other],plan), { spells:[other], applied:0 });
});

test('Les anciennes actions sans id ne sont réévaluées que si leur place et leur nom concordent', () => {
  const spell = { nom:'Soin', runes:['Protection'], pm:4 };
  const plan = [{spell,index:1,nextCost:5}];
  assert.equal(applySpellCostPlan([null,spell],plan).applied,1);
  assert.equal(applySpellCostPlan([spell],plan).applied,0);
  assert.equal(applySpellCostPlan([null,{ ...spell,nom:'Autre' }],plan).applied,0);
});
