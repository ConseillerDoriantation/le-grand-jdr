import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  groupVisibilityChanges,
  groupConditionPlan,
  groupConditionUndo,
  groupVisibilityUndo,
} from '../assets/js/features/vtt/vtt-group-plan.js';

const tokens = () => [
  { id: 'orc1', pageId: 'p1', visible: false },
  { id: 'orc2', pageId: 'p1', visible: false },
  { id: 'garde', pageId: 'p1', visible: true },
  { id: 'sans', pageId: 'p1' },
  { id: 'orc1', pageId: 'p1', visible: true },
  { id: 'ailleurs', pageId: 'p2', visible: false },
  { pageId: 'p1', visible: false },
  { id: '', pageId: 'p1', visible: false },
];

test('révéler : seuls les masqués de la scène, sans doublon ni pion anonyme', () => {
  assert.deepEqual(groupVisibilityChanges(tokens(), 'p1', true), [
    { id: 'orc1', before: false, after: true },
    { id: 'orc2', before: false, after: true },
  ]);
});

test('masquer : visible absent compte comme visible', () => {
  assert.deepEqual(groupVisibilityChanges(tokens(), 'p1', false), [
    { id: 'garde', before: true, after: false },
    { id: 'sans', before: true, after: false },
  ]);
});

test('direction obligatoire et entrées non modifiées', () => {
  const source = tokens();
  const copy = structuredClone(source);
  assert.throws(() => groupVisibilityChanges(source, 'p1', 'true'), TypeError);
  assert.throws(() => groupVisibilityChanges(source, 'p1'), TypeError);
  groupVisibilityChanges(source, 'p1', true);
  assert.deepEqual(source, copy);
  assert.deepEqual(groupVisibilityChanges(null, 'p1', true), []);
});

test('annulation : ignore disparus, déplacés, modifiés et nouveaux venus', () => {
  const changes = groupVisibilityChanges(
    [
      { id: 'a', pageId: 'p1', visible: false },
      { id: 'b', pageId: 'p1', visible: false },
      { id: 'c', pageId: 'p1', visible: false },
      { id: 'd', pageId: 'p1', visible: false },
    ],
    'p1',
    true,
  );
  const now = [
    { id: 'a', pageId: 'p1', visible: true },
    { id: 'c', pageId: 'p2', visible: true },
    { id: 'd', pageId: 'p1', visible: false },
    { id: 'nouveau', pageId: 'p1', visible: true },
  ];
  assert.deepEqual(groupVisibilityUndo(changes, now, 'p1'), [
    { id: 'a', before: true, after: false },
  ]);
  assert.deepEqual(groupVisibilityUndo([...changes, changes[0]], now, 'p1').length, 1);
});

const ralenti = { id: 'ralenti', effects: {} };
const noRes = () => null;

test('état : immunité, état actif, expiration inclusive et pions hors scène', () => {
  const list = [
    { id: 'imm', pageId: 'p1', conditions: [] },
    { id: 'actif', pageId: 'p1', conditions: [{ id: 'ralenti', expiresAtRound: 3 }] },
    { id: 'expire', pageId: 'p1', conditions: [{ id: 'ralenti', expiresAtRound: 2 }] },
    { id: 'libre', pageId: 'p1' },
    { id: 'res', pageId: 'p1', conditions: [] },
    { id: 'libre', pageId: 'p1', conditions: [{ id: 'ralenti', expiresAtRound: 9 }] },
    { id: 'loin', pageId: 'p2', conditions: [] },
  ];
  const copy = structuredClone(list);
  const resistance = (t, libId) => {
    assert.equal(libId, 'ralenti');
    if (t.id === 'imm') return { k: 'imm' };
    return t.id === 'res' ? { k: 'res' } : null;
  };
  assert.deepEqual(groupConditionPlan(list, 'p1', ralenti, { round: 3, resistance }), {
    eligible: ['expire', 'libre', 'res'],
    immune: ['imm'],
    existing: ['actif'],
    concentrating: [],
  });
  assert.deepEqual(list, copy);
});

test('faiblesse : seul le même élément actif bloque', () => {
  const lib = { id: 'faiblesse', effects: {} };
  const list = [
    { id: 'feu', pageId: 'p1', conditions: [{ id: 'faiblesse', element: 'feu', expiresAtRound: 5 }] },
    { id: 'froid', pageId: 'p1', conditions: [{ id: 'faiblesse', element: 'froid', expiresAtRound: 5 }] },
  ];
  const plan = groupConditionPlan(list, 'p1', lib, { round: 1, element: 'feu', resistance: noRes });
  assert.deepEqual(plan.existing, ['feu']);
  assert.deepEqual(plan.eligible, ['froid']);
});

test('provocation active jamais remplacée en masse', () => {
  const lib = { id: 'taunted', effects: {} };
  const list = [
    { id: 'pris', pageId: 'p1', conditions: [{ id: 'taunted', source: 'x', expiresAtRound: 4 }] },
    { id: 'libre', pageId: 'p1', conditions: [{ id: 'taunted', source: 'x', expiresAtRound: 1 }] },
  ];
  const plan = groupConditionPlan(list, 'p1', lib, { round: 2, resistance: noRes });
  assert.deepEqual(plan.existing, ['pris']);
  assert.deepEqual(plan.eligible, ['libre']);
});

test('annuler un état respecte les corrections, les réapplications et les changements de scène', () => {
  const state = { id:'ralenti', appliedAt:1, appliedBy:'mj', expiresAtRound:3 };
  const list = [
    { id:'ok', pageId:'p1', conditions:[{id:'aveugle'}, { appliedBy:'mj', expiresAtRound:3, id:'ralenti', appliedAt:1 }] },
    { id:'modifie', pageId:'p1', conditions:[{...state, expiresAtRound:4}] },
    { id:'enrichi', pageId:'p1', conditions:[{...state, saveDC:16}] },
    { id:'repose', pageId:'p1', conditions:[{...state, appliedAt:2}] },
    { id:'autre', pageId:'p1', conditions:[{...state, appliedBy:'autre'}] },
    { id:'deplace', pageId:'p2', conditions:[state] },
    { id:'expire', pageId:'p1' },
    { id:'nonCible', pageId:'p1', conditions:[state] },
  ];
  const ids = list.slice(0,-1).map(t => t.id);
  assert.deepEqual(groupConditionUndo(ids, list, 'p1', state), ['ok']);
  assert.deepEqual(groupConditionUndo(ids, list, null, state), []);
  assert.equal(list[0].conditions.length, 2);
});

test('concentration active : traitement individuel si l’état la brise', () => {
  const list = [
    { id: 'mage', pageId: 'p1', conditions: [{ id: 'concentre', concentrationSpell: 's1', expiresAtRound: 5 }] },
    { id: 'fini', pageId: 'p1', conditions: [{ id: 'concentre', concentrationSpell: 's2', expiresAtRound: 1 }] },
  ];
  const brise = { id: 'etourdi', effects: { breakConcentration: true } };
  assert.deepEqual(groupConditionPlan(list, 'p1', brise, { round: 3, resistance: noRes }), {
    eligible: ['fini'],
    immune: [],
    existing: [],
    concentrating: ['mage'],
  });
  assert.deepEqual(
    groupConditionPlan(list, 'p1', ralenti, { round: 3, resistance: noRes }).eligible,
    ['mage', 'fini'],
  );
});
