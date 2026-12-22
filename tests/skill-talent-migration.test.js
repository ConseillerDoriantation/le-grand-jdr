// Contrat sur lequel s'appuie la migration des talents de la console MJ
// (features/histoire.js : _desMigrateTalents / _desUsageFor). La page n'est pas
// importée (DOM + Firestore) : on vérifie les helpers partagés qu'elle combine.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDiceSkillMigrations, diceSkillKey } from '../assets/js/shared/dice-skills-admin.js';
import { characterSkillRank, talentStatus } from '../assets/js/shared/character-talents.js';

test('une suppression produit une migration sans cible (le talent garde son lien)', () => {
  const saved = [
    { id: 'a', name: 'Crochetage', stat: 'DEX' },
    { id: 'b', name: 'Religion', stat: 'INT' },
  ];
  const migrations = buildDiceSkillMigrations(saved, [{ id: 'a', name: 'Serrurerie', stat: 'DEX' }]);
  assert.deepEqual(migrations, [
    { from: 'Crochetage', to: 'Serrurerie' },
    { from: 'Religion', to: '' },
  ]);
  // histoire.js ne retient que les migrations avec cible pour les talents.
  assert.deepEqual(migrations.filter(change => change.to).map(change => change.from), ['Crochetage']);
});

test('le skillName d un talent est rapproché du catalogue sans casse, accents ni espaces', () => {
  const cap = { nom: 'Doigts agiles', skillName: '  crochetage ', skillRank: 'expert' };
  assert.equal(diceSkillKey(talentStatus({}, cap).skillName), diceSkillKey('Crochetage'));
  assert.equal(diceSkillKey('Équitation'), diceSkillKey('equitation'));
});

test('un talent renommé accorde son rang sous le nouveau nom et garde ses autres champs', () => {
  const cap = { id: 't1', nom: 'Doigts agiles', minLevel: 3, skillName: 'Crochetage', skillRank: 'expert', desc: 'Texte' };
  const renamed = { ...cap, skillName: 'Serrurerie' };
  const c = { niveau: 5, competences: { Serrurerie: 'forme' }, capacites: [renamed] };

  assert.deepEqual(characterSkillRank(c, 'Serrurerie'), { level: 'expert', source: 'Doigts agiles' });
  assert.equal(characterSkillRank(c, 'Crochetage').level, 'aucun');
  assert.deepEqual({ ...renamed, skillName: cap.skillName }, cap);
});

test('un talent lié à une compétence disparue n accorde rien ailleurs et ne plante pas', () => {
  const c = { niveau: 5, capacites: [{ nom: 'Foi', skillName: 'Religion', skillRank: 'forme' }] };
  assert.equal(characterSkillRank(c, 'Survie').level, 'aucun');
  // Le lien conservé reprend effet si la compétence revient sous le même nom.
  assert.equal(characterSkillRank(c, 'Religion').level, 'forme');
});

test('une ancienne capacité sans lien n est ni un talent de compétence ni comptée', () => {
  const legacy = { nom: 'Vision nocturne', desc: 'Voit dans le noir' };
  assert.equal(talentStatus({ niveau: 1 }, legacy).skillName, '');
  assert.equal(characterSkillRank({ niveau: 10, capacites: [legacy] }, 'Perception').level, 'aucun');
});
