import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  manualConditionDuration,
  manualCondition,
} from '../assets/js/features/vtt/vtt-manual-condition.js';

test('durée par défaut : valeur valide, sinon 2, null si consommé', () => {
  assert.equal(manualConditionDuration({ id: 'a', defaultDuration: 3 }), 3);
  assert.equal(manualConditionDuration({ id: 'a', defaultDuration: 0 }), 2);
  assert.equal(manualConditionDuration({ id: 'a', defaultDuration: NaN }), 2);
  assert.equal(manualConditionDuration({ id: 'a' }), 2);
  assert.equal(
    manualConditionDuration({ id: 'a', defaultDuration: 3, effects: { consumedByAttackAgainst: true } }),
    null,
  );
});

test('objet complet identique à la règle existante', () => {
  const lib = { id: 'ralenti', defaultDuration: 2, defaultSaveStat: 'con', effects: { dmgDealtMalus: 2 } };
  assert.deepEqual(manualCondition(lib, { round: 4, uid: 'mj', appliedAt: 100 }), {
    id: 'ralenti',
    appliedAt: 100,
    appliedBy: 'mj',
    source: '',
    saveDC: 11,
    saveStat: 'con',
    expiresAtRound: 5,
    dmgDealtMalusFormula: '2',
  });
});

test('turns : omis = défaut, valeur explicite, null = manuel', () => {
  const lib = { id: 'ralenti', defaultDuration: 3 };
  assert.equal(manualCondition(lib, { round: 2, appliedAt: 1 }).expiresAtRound, 4);
  assert.equal(manualCondition(lib, { round: 2, turns: 1, appliedAt: 1 }).expiresAtRound, 2);
  assert.equal(manualCondition(lib, { round: 2, turns: null, appliedAt: 1 }).expiresAtRound, null);
});

test('consommé par une attaque : turns ignoré', () => {
  const lib = { id: 'marque', effects: { consumedByAttackAgainst: true } };
  assert.equal(manualCondition(lib, { round: 2, turns: 5, appliedAt: 1 }).expiresAtRound, null);
});

test('sans sauvegarde, sans uid, appliedAt par défaut', () => {
  const before = Date.now();
  const cond = manualCondition({ id: 'x', defaultDC: 15 }, { round: 1 });
  assert.equal(cond.saveDC, null);
  assert.equal(cond.saveStat, null);
  assert.equal(cond.appliedBy, null);
  assert.ok(cond.appliedAt >= before && cond.appliedAt <= Date.now());
  assert.equal('element' in cond || 'aggroTokenId' in cond || 'dmgDealtMalusFormula' in cond, false);
});

test('DD fourni conservé avec sauvegarde', () => {
  assert.equal(manualCondition({ id: 'x', defaultSaveStat: 'sag', defaultDC: 14 }, { round: 1 }).saveDC, 14);
});

test('champs spéciaux : faiblesse et provocation seulement', () => {
  const weak = manualCondition({ id: 'faiblesse' }, { round: 1, element: 'feu', aggroTokenId: 't', appliedAt: 1 });
  assert.equal(weak.element, 'feu');
  assert.equal('aggroTokenId' in weak, false);
  const taunt = manualCondition(
    { id: 'taunted' },
    { round: 1, element: 'feu', aggroTokenId: 't1', aggroName: 'Brute', appliedAt: 1 },
  );
  assert.equal(taunt.aggroTokenId, 't1');
  assert.equal(taunt.aggroName, 'Brute');
  assert.equal('element' in taunt, false);
});

test('entrée non modifiée', () => {
  const lib = { id: 'ralenti', defaultDuration: 2, effects: { dmgDealtMalus: '1d4' } };
  const copy = structuredClone(lib);
  manualCondition(lib, { round: 1, appliedAt: 1 });
  assert.deepEqual(lib, copy);
});
