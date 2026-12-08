import test from 'node:test';
import assert from 'node:assert/strict';
import { carnetProgress, carnetSummary, carnetHasValue } from '../assets/js/shared/bestiary-carnet.js';

const wolf = {
  id: 'wolf', ca: 12, vitesse: 9, pvMax: 0,
  traits: [{ nom: 'Meute' }],
  faiblesses: ['feu'],
};

test('le carnet ne compte que les trous réellement présents sur la créature', () => {
  // ca + vitesse (pv absent) + trait nom/desc + Particularités + 1 relation = 6
  assert.deepEqual(carnetProgress(wolf, undefined), { pct: 0, filled: 0, confirmed: 0, total: 6 });
});

test('stats, déductions, certitudes et relations estimées remplissent le carnet', () => {
  const entry = {
    caEstimee: 12, vitEstimee: 0,
    deductions: { tr_nom_0: 'Meute', tr_desc_0: '  ' },
    certainties: { 'stat:caEstimee': true },
    relGuess: { faiblesses: ['feu', 'froid'] },
  };
  assert.equal(carnetHasValue(entry, 'vitEstimee', 'stat'), false); // 0 = vide pour une stat
  assert.deepEqual(carnetProgress(wolf, entry), { pct: 50, filled: 3, confirmed: 1, total: 6 });
});

test('le bilan joueur cumule les créatures rencontrées et complètes', () => {
  const bat = { id: 'bat', ca: 10 };
  const summary = carnetSummary([wolf, bat], {
    bat: { caEstimee: 11 },
    wolf: { caEstimee: 12 },
  });
  assert.deepEqual(summary, { filled: 2, total: 8, confirmed: 0, met: 2, complete: 0, pct: 25 });
});
