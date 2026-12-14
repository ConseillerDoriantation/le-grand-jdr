import test from 'node:test';
import assert from 'node:assert/strict';
import { journalEntries, journalMatches, reorderedJournal } from '../assets/js/features/characters/journal-index.js';

test('carnet : le filtre combine tous les mots du contenu et la catégorie sans perdre les indices', () => {
  const notes = journalEntries([
    { titre:'Rumeur', contenu:'Le marché' }, null,
    { titre:'La grotte', contenu:'<a href="secret">L’épée</a> du marchand', categorie:'lieu' },
  ], 'notes');
  assert.deepEqual(journalMatches(notes, 'epee grotte', 'lieu').map(row => row.index), [2]);
  assert.deepEqual(journalMatches(notes, 'marche', 'none').map(row => row.index), [0]);
  assert.deepEqual(journalMatches(notes, 'secret'), []);
  assert.deepEqual(journalMatches(notes, '', 'pnj'), []);
});

test('quêtes : les priorités excluent les objectifs accomplis et recherchent aussi la récompense', () => {
  const quests = journalEntries([
    { titre:'La porte', contexte:'Archipel', urgent:true, recompense:'Deux épées' },
    { nom:'Les portes', urgent:true, valide:true },
    { nom:'Le marché' },
  ], 'quetes');
  assert.deepEqual(journalMatches(quests, 'epees archipel').map(row => row.index), [0]);
  assert.deepEqual(journalMatches(quests, '', 'urgent').map(row => row.title), ['La porte']);
  assert.deepEqual(journalMatches(quests, 'porte').map(row => row.index), [0, 1]);
});

test('tri : ne valide que les permutations complètes, y compris entre deux états', () => {
  const entries = [{ nom:'Un', valide:true, data:42 }, { nom:'Deux', urgent:true }];
  for (const order of [[0], [1,1], [1,-1], [0,2]]) {
    assert.equal(reorderedJournal(entries, order.map(index => ({ index }))), null);
  }
  assert.deepEqual(reorderedJournal(entries, [{ index:1 }, { index:0 }]), [entries[1], entries[0]]);
  assert.deepEqual(reorderedJournal(entries, [{ index:1, done:false }, { index:0, done:false }]), [
    { ...entries[1], valide:false }, { ...entries[0], valide:false },
  ]);
  assert.equal(entries[0].valide, true);
});
