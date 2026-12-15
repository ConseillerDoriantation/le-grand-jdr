import test from 'node:test';
import assert from 'node:assert/strict';
import {
  journalFeelingChanges, visibleNpcOpinion, npcFeeling, npcFeelingId, npcRecruitable, _defaultAffiniteTypes,
} from '../assets/js/shared/npc-affinities.js';

test('Bastion : recrutement selon la posture collective et les seuils de l’aventure', () => {
  const candidat = { recrutable:true, disposition:'Allié', affinite:{ mode:'valeur', valeur:41, niveau:4 } };
  assert.equal(npcRecruitable(candidat), false);
  assert.equal(npcRecruitable(candidat, { allie:41 }), true);
  assert.equal(npcRecruitable({ ...candidat, recrutable:false }, { allie:41 }), false);
  assert.equal(npcRecruitable({ disposition:'Allié', affinite:{ niveau:3 } }), false);
  assert.equal(npcRecruitable({ affinite:{ niveau:'4' } }), true);
  assert.equal(npcRecruitable({ disposition:'Allié' }), true);
  assert.equal(npcRecruitable(null), false);
});

const npc = { id:'lise', affinite:{ mode:'valeur', valeur:41 } };
const entry = { id:'exception', npcId:'lise', charId:'hero', niveau:0, typeId:'aft_rancune', secret:true,
  note:'Révélation du MJ', notePublique:'Raison cachée', feelingSent:'lien', feelingSentiment:'Amie', feelingNote:'Souvenir' };
const relation = { npcId:'lise', nom:'Lise', sent:'lien', sentiment:'Amie', note:'Souvenir' };

test('avis publiable : une exception secrète ne révèle ni la note, ni le type ni le palier', () => {
  const opinion = visibleNpcOpinion(npc, entry, { amical:70 }, _defaultAffiniteTypes());
  assert.deepEqual(opinion, { level:2, inherited:true, label:'', note:'' });
  assert.equal(visibleNpcOpinion(npc, null).level, 3);
  assert.deepEqual(visibleNpcOpinion(npc, { ...entry, secret:false }, {}, _defaultAffiniteTypes()),
    { level:0, inherited:false, label:'Rancune', note:'Raison cachée' });
  assert.equal(visibleNpcOpinion(npc, { ...entry, secret:false, niveau:null }).inherited, true);
  assert.deepEqual(npcFeeling(entry), { sent:'lien', sentiment:'Amie', note:'Souvenir' });
});

test('la note du joueur modifie le bon document sans écraser un autre avis ni les données MJ', () => {
  const hero = { id:'hero', relations:[{ ...relation, note:'Après le voyage' }] };
  const ops = journalFeelingChanges(hero, [relation], [{ ...entry, charId:'other', id:'bad' }, entry], 'lea');
  assert.deepEqual(ops, [{ col:'npc_affinites', id:'exception', data:{ npcId:'lise', charId:'hero', feelingNote:'Après le voyage', feelingUid:'lea' } }]);
});

test('retirer une relation efface le ressenti sans supprimer l’exception, ni recréer une entrée absente', () => {
  const hero = { id:'hero', relations:[] };
  assert.deepEqual(journalFeelingChanges(hero, [relation], [], 'lea'), []);
  const [op] = journalFeelingChanges(hero, [relation], [entry], 'lea');
  assert.equal(op.id, 'exception');
  assert.deepEqual(npcFeeling({ ...entry, ...op.data }), { sent:'', sentiment:'', note:'' });
  for (const key of ['note', 'secret', 'typeId', 'niveau', 'notePublique']) assert.ok(!Object.hasOwn(op.data, key));
});

test('la création suit le même identifiant que la page PNJ et ne duplique pas de portrait', () => {
  const hero = { id:'hero', relations:[relation] };
  const [op] = journalFeelingChanges(hero, [], [], 'lea');
  assert.equal(op.id, npcFeelingId('lise', 'hero'));
  assert.ok(!Object.hasOwn(op.data,'charPhoto'));
  assert.deepEqual(journalFeelingChanges(hero, [relation], [], 'lea'), []);
  assert.deepEqual(journalFeelingChanges(hero, [{ ...relation, role:'Ancien' }], [], 'lea'), []);
});

test('rattacher un PNJ avec un avis existant ne le réécrit pas et annuler conserve le précédent', () => {
  const hero = { id:'hero', relations:[relation] };
  assert.deepEqual(journalFeelingChanges(hero, [], [entry], 'lea'), []);
  const [op] = journalFeelingChanges({ ...hero, relations:[] }, [{ ...relation, note:'Les deux notes' }], [entry], 'lea', relation);
  assert.equal(op.data.feelingNote, 'Souvenir');
  assert.ok(!Object.hasOwn(op.data, 'note'));
  assert.ok(!Object.hasOwn(op.data, 'secret'));
});
