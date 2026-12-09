import test from 'node:test';
import assert from 'node:assert/strict';
import { foldText, slugify, _norm, plural, utf8Length } from '../assets/js/shared/html.js';

test('foldText : minuscules sans accents, espaces et ponctuation intacts', () => {
  assert.equal(foldText('Épée Longue'), 'epee longue');
  assert.equal(foldText('ÀÉÎÕÜ ç'), 'aeiou c');
  assert.equal(foldText('  déjà-vu! '), '  deja-vu! ');
  assert.equal(foldText(null), '');
  assert.equal(foldText(undefined), '');
});

test('slugify : identifiant ASCII, séparateur au choix, vide si rien d’utilisable', () => {
  assert.equal(slugify('Épée longue'), 'epee-longue');
  assert.equal(slugify("  Œuvre d'Art — Éclat! "), 'uvre-d-art-eclat');
  assert.equal(slugify('Rang Élite 2', '_'), 'rang_elite_2');
  assert.equal(slugify('---'), '');
  assert.equal(slugify(''), '');
});

test('_norm : recherche, ligatures dépliées et bords rognés', () => {
  assert.equal(_norm('  Œuvre Ægis '), 'oeuvre aegis');
  assert.equal(_norm('Mystères'), 'mysteres');
});

test('plural : règle française (0 et 1 au singulier), pluriel irrégulier possible', () => {
  assert.equal(plural(0, 'sort'), '0 sort');
  assert.equal(plural(1, 'sort'), '1 sort');
  assert.equal(plural(3, 'sort'), '3 sorts');
  assert.equal(plural(2, 'émote ajoutée', 'émotes ajoutées'), '2 émotes ajoutées');
});

test('utf8Length : octets UTF-8 (ce que compte Firestore), pas la longueur JS', () => {
  assert.equal(utf8Length('abc'), 3);
  assert.equal(utf8Length('é'), 2);
  assert.equal(utf8Length('🐉'), 4);
  assert.equal(utf8Length(null), 0);
});
