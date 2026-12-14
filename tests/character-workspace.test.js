import test from 'node:test';
import assert from 'node:assert/strict';

import { sheetChoices, sheetMatches } from '../assets/js/features/characters/finder.js';
import { sameJsonData } from '../assets/js/shared/clone.js';

test('bourse : tolère un retour Firestore réordonné, pas un montant ou un ordre de mouvements différent', () => {
  const first = { montant:3.25, libelle:'Transfert' };
  const second = { montant:7, libelle:'Achat' };
  const before = { depenses:[first, second], recettes:[] };
  assert.ok(sameJsonData(before, { recettes:[], depenses:[{ libelle:'Transfert', montant:3.25 }, second] }));
  assert.ok(!sameJsonData(before, { ...before, depenses:[second, first] }));
  assert.ok(!sameJsonData(before, { ...before, depenses:[{ ...first, montant:4 }, second] }));
  assert.ok(!sameJsonData(before, { ...before, recettes:[first] }));
});

test('quête : une clé réordonnée ne bloque pas une édition mais une suppression ou une validation oui', () => {
  const original = { nom:'Découverte', valide:false, urgent:true };
  assert.ok(sameJsonData(original, { urgent:true, valide:false, nom:'Découverte' }));
  assert.ok(!sameJsonData(original, { ...original, valide:true }));
  assert.ok(!sameJsonData(original, { nom:'Découverte', valide:false }));
  assert.ok(!sameJsonData(original, undefined));
});

test('fiche : la recherche garde la bonne section, le bon indice et les titres en tête', () => {
  const char = {
    deck_sorts: [null, { nom: 'Flamme', description: '<b>Lumière</b> rouge' }],
    capacites: [{ nom: 'Lumière' }],
    notesList: [{ titre: 'Forêt', contenu: 'Ne pas oublier la lumière.' }],
    quetes: [{ nom: 'La lumière du phare' }],
  };
  const choices = sheetChoices(char, []);
  assert.deepEqual(sheetMatches(choices, 'lumiere').map(c => [c.tab, c.idx, c.sub]), [
    ['capacites', 0, undefined], ['journal', 0, 'quetes'],
    ['sorts', 1, undefined], ['journal', 0, 'notes'],
  ]);
  assert.equal(sheetMatches(choices, 'lumiere rouge')[0].title, 'Flamme');
  assert.equal(sheetMatches(sheetChoices({}, []), 'lumiere').length, 0);
  assert.ok(sheetMatches(choices, '  ').every(c => c.idx == null));
});

test('fiche : une quête accepte « titre » sans écraser un nom modifié', () => {
  const quetes = [{ titre:'Messages du roi' }, { nom:'Un autre chemin', titre:'Ancien titre' }];
  const choices = sheetChoices({ quetes }, []);
  assert.equal(sheetMatches(choices, 'roi')[0].idx, 0);
  assert.equal(sheetMatches(choices, 'chemin')[0].idx, 1);
  assert.equal(sheetMatches(choices, 'ancien titre').length, 0);
});

test('fiche : deux objets homonymes gardent leur propre pile et leur emplacement', () => {
  const items = ['Ceinture', 'Sac'].map((label, i) => ({
    group: { item: { nom: 'Élixir' }, qte: i + 1 }, key: 'id' + i, label,
  }));
  const choices = sheetChoices({}, items);
  assert.deepEqual(sheetMatches(choices, 'elixir').map(c => c.key), ['id0', 'id1']);
  assert.equal(sheetMatches(choices, 'sac elixir')[0].key, 'id1');
  assert.ok(sheetMatches(choices, '').every(c => !c.key));
});
