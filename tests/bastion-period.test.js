import test from 'node:test';
import assert from 'node:assert/strict';
import { bastionNextPeriod } from '../assets/js/shared/bastion-period.js';

const catalog = new Map([
  ['forge', { niveaux: [
    { prod: { or: 8, items: [{ nom: 'Clous', q: 4 }] } },
    { prod: { or: 16, items: [{ shopItemId: 'pelle' }, { nom: 'Clous', q: 6 }] } },
  ] }],
  ['marche', { niveaux: [{ prod: { or: 50 } }] }],
  ['reserve', { unlimited: true, niveaux: [{ prod: { or: 500 } }] }],
]);

test('Bastion : les chantiers ne produisent pas avant livraison, puis utilisent le nouveau niveau', () => {
  const b = { semaine: 12, or: 60, salles: {
    forge: { niveau: 1, targetNiveau: 2, weeksLeftToBuild: 2, notes: 'à conserver' },
    marche: { niveau: 1 },
    reserve: { niveau: 1 },
  }, personnel: [{ salaire: 20 }, { salaire: 15 }] };
  const initial = structuredClone(b);
  const a = bastionNextPeriod(b, catalog);
  assert.deepEqual(b, initial);
  assert.equal(a.semaine, 13);
  assert.equal(a.earned, 50);
  assert.equal(a.wages, 35);
  assert.equal(a.paid, 35);
  assert.equal(a.or, 75);
  assert.equal(a.quantity, 0);
  assert.equal(a.salles.forge.weeksLeftToBuild, 1);
  assert.deepEqual(a.finished, []);

  const next = bastionNextPeriod({ ...b, ...a }, catalog);
  assert.deepEqual(next.finished, ['forge']);
  assert.deepEqual(next.salles.forge, {
    niveau: 2, targetNiveau: null, weeksLeftToBuild: 0, builtAt: 14, notes: 'à conserver',
  });
  assert.equal(next.earned, 66);
  assert.equal(next.or, 106);
  assert.equal(next.quantity, 7);
  assert.deepEqual(next.production, [
    { slug: 'forge', shopItemId: 'pelle', q: 1 },
    { slug: 'forge', nom: 'Clous', q: 6 },
  ]);
  assert.equal(a.salles.forge.weeksLeftToBuild, 1);
  assert.deepEqual(catalog.get('forge').niveaux[1].prod.items[0], { shopItemId: 'pelle' });
});

test('Bastion : les salaires sont payés après production, sans trésor négatif', () => {
  const b = { or: 3, personnel: [{ salaire: 8 }, { salaire: 6 }], salles: { forge: { niveau: 1 } } };
  const { paid, wages, or, unpaid, earned } = bastionNextPeriod(b, catalog);
  assert.deepEqual({ paid, wages, or, unpaid, earned }, { paid: 11, wages: 14, or: 0, unpaid: 3, earned: 8 });
});

test('Bastion : simulation annuelle sans double livraison ni modification des données de départ', () => {
  const b = { or: 10, semaine: 2, salles: {
    marche: { niveau: 0, targetNiveau: 1, weeksLeftToBuild: 3 },
    ancienne: { niveau: 7 }, forge: { niveau: 0 },
  }, personnel: [{ salaire: 2 }] };
  let step = b;
  let deliveries = 0;
  for (let i = 0; i < 52; i++) {
    step = { ...step, ...bastionNextPeriod(step, catalog) };
    deliveries += step.finished.length;
  }
  assert.equal(deliveries, 1);
  assert.equal(step.semaine, 54);
  assert.equal(step.or, 10 + (50 * 50) - (52 * 2));
  assert.equal(step.salles.marche.builtAt, 5);
  assert.equal(b.salles.marche.weeksLeftToBuild, 3);
});

test('Bastion : une salle inconnue et un document ancien sans personnel restent consultables', () => {
  const b = { salles: { ancienne: { niveau: 1 }, vide: null } };
  const dt = bastionNextPeriod(b, catalog);
  assert.equal(dt.semaine, 2);
  assert.equal(dt.paid, 0);
  assert.equal(dt.quantity, 0);
  assert.equal(dt.or, 0);
  assert.deepEqual(dt.salles, b.salles);
});
