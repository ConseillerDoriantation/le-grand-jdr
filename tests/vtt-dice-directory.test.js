import test from 'node:test';
import assert from 'node:assert/strict';
import { STAT_META, statShort } from '../assets/js/shared/char-stats.js';
import { DICE_SKILLS_DEFAULT } from '../assets/js/shared/dice-skills.js';
import { diceDirectory } from '../assets/js/features/vtt/vtt-dice-directory.js';

const abilities = STAT_META.map(({ key, label }) => ({ stat:statShort(key).toUpperCase(), name:label, totalModifier:0 }));
const rowsOf = result => result.matches || result.columns.flat().flatMap(g => [g.direct, ...g.rows].filter(Boolean));
const names = rows => rows.map(s => s.name);

test('les tests de la maquette restent rangés par famille, même sans compétence associée', () => {
  const tests = DICE_SKILLS_DEFAULT.filter(s =>
    ['Discrétion','Acrobaties','Athlétisme','Arcanes','Histoire','Investigation','Perception'].includes(s.name));
  const result = diceDirectory(abilities, tests.reverse());
  assert.deepEqual(result.columns.map(col => col.map(g => g.stat)), [['FOR','DEX','CON'], ['INT','SAG','CHA']]);
  assert.deepEqual(names(result.columns[0][1].rows), ['Acrobaties','Discrétion']);
  assert.equal(result.columns[0][2].direct.ability, true);
  assert.equal(rowsOf(result).length, abilities.length + tests.length);
});

test('aucun test du catalogue complet perdu ou dédoublé dans les trois tris', () => {
  const tests = DICE_SKILLS_DEFAULT.map(s => Object.freeze({ ...s, totalModifier:2 }));
  Object.freeze(tests);
  const expected = names(tests).sort();
  for (const order of ['stat','name','bonus']) {
    const rows = rowsOf(diceDirectory(abilities, tests, order));
    assert.deepEqual(names(rows).sort(), expected);
    assert.ok(rows.every(row => tests.includes(row)));
  }
  const { columns } = diceDirectory(abilities, tests);
  assert.equal(columns.length, 2);
  assert.equal(columns.flat().find(g => !g.stat).rows[0].name, 'Combat');
});

test('une compétence personnalisée garde son calcul et son association, même si son nom évoque une autre caractéristique', () => {
  const skill = { name:'DextéRité', stat:'CON', totalModifier:7, level:'expert' };
  const rows = rowsOf(diceDirectory(abilities, [skill]));
  assert.deepEqual(rows.filter(s => s.stat === 'DEX'), []);
  assert.ok(rows.includes(skill));
  assert.equal(rows.length, 6);
});

test('sans fiche, les titres de famille ne créent pas de jets artificiels', () => {
  const tests = [{ name:'Survie',stat:'SAG' }, { name:'Force',stat:'FOR' }, { name:'Manœuvre | 2',stat:'SPECIAL' }];
  const dir = diceDirectory([], tests);
  const groups = dir.columns.flat();
  assert.equal(groups.find(g => g.stat === 'SAG').direct, null);
  assert.equal(groups.find(g => g.stat === 'FOR').direct, tests[1]);
  assert.deepEqual(names(rowsOf(dir)).sort(), names(tests).sort());
  assert.deepEqual(diceDirectory().columns, []);
});

test('la recherche priorise le nom du test et accepte accents, mots séparés et abréviations', () => {
  const search = q => names(diceDirectory(abilities, DICE_SKILLS_DEFAULT, 'stat', q).matches);
  assert.deepEqual(search('  discreTion '), ['Discrétion']);
  assert.deepEqual(search('dex'), ['Dextérité','Acrobaties','Discrétion']);
  assert.deepEqual(search('dexte  acro'), ['Acrobaties']);
  assert.deepEqual(search('inexistant'), []);
});

test('les bonus sont triés numériquement avec départage alphabétique français, sans séparer les malus', () => {
  const skills = [
    { name:'Test 10', stat:'INT', totalModifier:-1 }, { name:'Test 2', stat:'DEX', totalModifier:-1 },
    { name:'Vol', stat:'DEX', totalModifier:2 }, { name:'Élan', stat:'CON', totalModifier:12 },
  ];
  assert.deepEqual(names(diceDirectory([], skills, 'name').matches), ['Élan','Test 2','Test 10','Vol']);
  assert.deepEqual(names(diceDirectory([], skills, 'bonus').matches), ['Élan','Vol','Test 2','Test 10']);
});
