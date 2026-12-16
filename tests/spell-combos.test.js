import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeRuneCombos, COMBO_IDS, getComboConfig, runeCounts, spellTypes } from '../assets/js/shared/spell-combos.js';
import { _calcDrainPct, drainAmount, drainHealing } from '../assets/js/shared/spell-math.js';

const recipes = {
  drain: { runes: ['Protection'], types: ['offensif'] },
  arme_invoquee: { runes: ['Invocation', 'Enchantement'] },
  sentinelle: { runes: ['Affliction', 'Invocation'] },
  canalise_persistant: { runes: ['Durée', 'Concentration'] },
  bouclier_reactif: { runes: ['Déclenchement', 'Protection'], actionMode: 'reaction' },
  regeneration: { runes: ['Affliction', 'Protection'] },
  sort_suspendu: { runes: ['Réaction', 'Concentration'] },
  coup_chance: { runes: ['Chance', 'Réaction'] },
};
test('Toutes les combinaisons respectent leur réglage MJ, même pour les sorts déjà créés', () => {
  assert.deepEqual(Object.keys(recipes).sort(), COMBO_IDS.slice().sort());
  for (const [id, spell] of Object.entries(recipes)) {
    const matrices = { combos: { [id]: { enabled: false, name: 'Écho' } } };
    assert.deepEqual([...activeRuneCombos(spell)], [id]);
    assert.deepEqual(getComboConfig(matrices, id), { name: 'Écho', enabled: false });
    assert.equal(activeRuneCombos(spell, matrices).size, 0);
    assert.equal(activeRuneCombos({ ...spell, designMode: 'classic' }).size, 0);
  }
});
test('Les anciennes runes et le mode de Déclenchement gardent le même sens', () => {
  const spell = { runes: ['Déclenchement', 'Chance'], actionMode: 'reaction' };
  assert.deepEqual([...activeRuneCombos(spell)], ['coup_chance']);
  assert.equal(activeRuneCombos({ ...spell, actionMode: 'action_bonus' }).size, 0);
  assert.equal(runeCounts({ runes: ['Réaction', 'Déclenchement'], actionMode: 'reaction' }).Réaction, 1);
  assert.deepEqual(spellTypes({ noyau:'Eau', typeSoin:true }), ['defensif']);
  assert.deepEqual(spellTypes({ noyau:'Feu' }), ['offensif']);
  assert.equal(activeRuneCombos({ ...recipes.regeneration, afflictionMode:'laceration' }).size, 0);
  assert.deepEqual([...activeRuneCombos({ runes:['Concentration', 'Durée', 'Réaction'] })], ['sort_suspendu']);
});
test('Drain : pas de PV créés par immunité, absorption, dégâts excédentaires, cibles ou rangs', () => {
  const ranks = n => _calcDrainPct({ runes: Array(n).fill('Protection') });
  assert.deepEqual([0,1,2,3,4,50].map(ranks), [0,0.5,0.75,1,1,1]);
  const hit = dmgApplied => ({ hit:true, dmgPre:12, dmgTotal:10, dmgApplied });
  assert.equal(drainHealing([hit(0), hit(-6), { hit:false, dmgTotal:9 }], 1, 8), 0);
  assert.equal(drainHealing([hit(3)], 0.75, 8), 2);
  assert.equal(drainHealing([hit(1)], 0.5, 8), 1);
  assert.equal(drainHealing([hit(7), hit(7)], 0.75, 8), 6);
  assert.equal(drainHealing([{hit:false, halfDmg:true, dmgApplied:4}], 0.5, null), 2);
  for (const [rank,max] of [[1,4],[2,6],[3,8]]) {
    assert.equal(drainAmount(8,ranks(rank),8), max);
    assert.equal(drainHealing([hit(28)],ranks(rank),8),max);
  }
});

test('Pas de vol de vie annoncé hors frappe, même avec le type offensif conservé', () => {
  const withProtection = (...runes) => ({ types:['offensif'], runes:['Protection',...runes] });
  const dot = withProtection('Affliction');
  assert.deepEqual([...activeRuneCombos(dot)], ['regeneration']);
  assert.ok(activeRuneCombos({ ...dot, afflictionMode:'laceration' }).has('drain'));
  assert.ok(!activeRuneCombos(withProtection('Invocation')).has('drain'));
  assert.ok(!activeRuneCombos(withProtection('Chance', 'Réaction')).has('drain'));
  assert.ok(!activeRuneCombos({ ...withProtection('Amplification'), ampMode:'deplacement' }).has('drain'));
});
