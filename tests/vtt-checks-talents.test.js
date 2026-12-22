import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareChecks } from '../assets/js/features/vtt/vtt-checks.js';

// Talent passif = entrée de c.capacites portant skillName/skillRank (+ minLevel).
const talent = (skillName, skillRank, minLevel = 0, nom = 'Talent') => ({ nom, minLevel, skillName, skillRank });
const roll = (character, opts = {}) => prepareChecks(character, { statMod: () => 2, bonus: 1, ...opts });

test('talent « formé » sans compétence apprise : +2, sans avantage, source affichée', () => {
  const c = { niveau: 3, capacites: [talent('Discrétion', 'forme', 2, 'Pas de loup')] };
  const r = roll(c)('dexterite', 'Discrétion');
  assert.equal(r.level, 'forme');
  assert.equal(r.skillProfBonus, 2);
  assert.equal(r.base, 4);
  assert.equal(r.totalModifier, 5);
  assert.equal(r.effectiveRollMode, 'normal');
  assert.equal(r.skillSource, 'Pas de loup');
});

test('talent « expert » : +2 (pas +4) et avantage', () => {
  const c = { niveau: 5, capacites: [talent('Perception', 'expert', 5, 'Œil de lynx')] };
  const r = roll(c)('sagesse', 'Perception');
  assert.equal(r.level, 'expert');
  assert.equal(r.skillProfBonus, 2);
  assert.equal(r.totalModifier, 5);
  assert.equal(r.effectiveRollMode, 'advantage');
  assert.equal(r.skillSource, 'Œil de lynx');
});

test('niveau insuffisant : talent inerte, palier exact suffisant', () => {
  const cap = talent('Discrétion', 'expert', 3, 'Ombre');
  const low = roll({ niveau: 2, capacites: [cap] })('dexterite', 'Discrétion');
  assert.equal(low.level, null);
  assert.equal(low.skillProfBonus, 0);
  assert.equal(low.totalModifier, 3);
  assert.equal(low.effectiveRollMode, 'normal');
  assert.equal(low.skillSource, '');
  const exact = roll({ niveau: 3, capacites: [cap] })('dexterite', 'Discrétion');
  assert.equal(exact.level, 'expert');
  // Valeurs texte relues comme nombres ; niveau absent = 1.
  assert.equal(roll({ niveau: '4', capacites: [{ ...cap, minLevel: '4' }] })('dexterite', 'Discrétion').level, 'expert');
  assert.equal(roll({ capacites: [{ ...cap, minLevel: 1 }] })('dexterite', 'Discrétion').level, 'expert');
  assert.equal(roll({ capacites: [{ ...cap, minLevel: 2 }] })('dexterite', 'Discrétion').level, null);
  assert.equal(roll({ niveau: 1, capacites: [{ ...cap, minLevel: undefined }] })('dexterite', 'Discrétion').level, 'expert', 'sans palier : actif');
});

test('talent contre compétence apprise : meilleur rang, jamais cumulé', () => {
  const learnedExpert = roll({ niveau: 5, competences: { Discrétion: 'expert' }, capacites: [talent('Discrétion', 'forme', 1, 'Pas de loup')] })('dexterite', 'Discrétion');
  assert.equal(learnedExpert.level, 'expert');
  assert.equal(learnedExpert.skillSource, '', 'le rang appris l’emporte');
  assert.equal(learnedExpert.skillProfBonus, 2);

  const talentExpert = roll({ niveau: 5, competences: { Discrétion: 'forme' }, capacites: [talent('Discrétion', 'expert', 1, 'Ombre')] })('dexterite', 'Discrétion');
  assert.equal(talentExpert.level, 'expert');
  assert.equal(talentExpert.skillSource, 'Ombre');
  assert.equal(talentExpert.skillProfBonus, 2, 'formé + expert ne donnent pas +4');
  assert.equal(talentExpert.effectiveRollMode, 'advantage');

  const tie = roll({ niveau: 5, competences: { Discrétion: 'forme' }, capacites: [talent('Discrétion', 'forme', 1, 'Ombre')] })('dexterite', 'Discrétion');
  assert.equal(tie.level, 'forme');
  assert.equal(tie.skillSource, '', 'à égalité, le rang appris l’emporte');
  assert.equal(tie.totalModifier, 5);

  const aucun = roll({ niveau: 5, competences: { Discrétion: 'aucun' }, capacites: [talent('Discrétion', 'forme', 1, 'Ombre')] })('dexterite', 'Discrétion');
  assert.equal(aucun.level, 'forme');
  assert.equal(aucun.skillSource, 'Ombre');
});

test('plusieurs talents : le meilleur l’emporte, le premier à égalité', () => {
  const c = { niveau: 5, capacites: [
    talent('Discrétion', 'forme', 1, 'A'), talent('Discrétion', 'expert', 1, 'B'),
    talent('Discrétion', 'expert', 1, 'C'), talent('Discrétion', 'expert', 9, 'Trop haut'),
  ] };
  const r = roll(c)('dexterite', 'Discrétion');
  assert.equal(r.level, 'expert');
  assert.equal(r.skillSource, 'B');
  assert.equal(r.skillProfBonus, 2);
  assert.equal(roll({ niveau: 5, capacites: [{ minLevel: 1, skillName: 'Discrétion', skillRank: 'forme' }] })('dexterite', 'Discrétion').skillSource, 'Sans nom');
});

test('test de caractéristique homonyme : le talent ne s’applique pas au jet de stat', () => {
  const c = { niveau: 5, capacites: [talent('Force', 'expert', 1, 'Colosse'), talent('Discrétion', 'expert', 1, 'Ombre')] };
  const prepare = roll(c);
  const stat = prepare('force', 'Force', true);
  assert.equal(stat.level, null);
  assert.equal(stat.skillProfBonus, 0);
  assert.equal(stat.skillSource, '');
  assert.equal(stat.effectiveRollMode, 'normal');
  assert.equal(stat.totalModifier, 3);
  // La compétence MJ du même nom garde le talent.
  const skill = prepare('force', 'Force');
  assert.equal(skill.level, 'expert');
  assert.equal(skill.skillSource, 'Colosse');
  assert.equal(skill.totalModifier, 5);
  // Jet rapide de Dextérité lancé depuis la ligne Discrétion : rien non plus.
  assert.equal(prepare('dexterite', 'Discrétion', true).skillProfBonus, 0);
});

test('nom de compétence : correspondance exacte, espaces de bord ignorés', () => {
  const at = (skillName) => roll({ niveau: 5, capacites: [talent(skillName, 'forme', 1)] })('dexterite', 'Discrétion').level;
  assert.equal(at('Discrétion'), 'forme');
  assert.equal(at('  Discrétion '), 'forme');
  assert.equal(at('discrétion'), null, 'casse différente : ignoré (voir rapport)');
  assert.equal(at('Discretion'), null, 'accent manquant : ignoré');
  assert.equal(at('Discrétion avancée'), null);
  assert.equal(roll({ niveau: 5, capacites: [talent('Discrétion', 'forme', 1)] })('dexterite', ' Discrétion ').level, 'forme');
});

test('rang de talent invalide ou absent : aucun effet', () => {
  for (const skillRank of ['Expert', 'FORME', 'maitre', 'aucun', '', null, undefined, 2]) {
    const r = roll({ niveau: 5, capacites: [talent('Discrétion', skillRank, 1)] })('dexterite', 'Discrétion');
    assert.equal(r.level, null, String(skillRank));
    assert.equal(r.skillProfBonus, 0, String(skillRank));
  }
});

test('rétrocompatibilité : capacités historiques et formats anciens tolérés', () => {
  // Capacité sans champ de talent : aucun effet.
  assert.equal(roll({ niveau: 5, capacites: [{ nom: 'Rage', description: '+2 Discrétion' }] })('dexterite', 'Discrétion').level, null);
  // capacites non-tableau ou entrées nulles : ignorées sans planter.
  assert.equal(roll({ niveau: 5, capacites: { a: talent('Discrétion', 'forme') } })('dexterite', 'Discrétion').level, null);
  assert.equal(roll({ niveau: 5, capacites: [null, 3, talent('Discrétion', 'forme', 1, 'Ombre')] })('dexterite', 'Discrétion').skillSource, 'Ombre');
  // competences en tableau (ancien format) : ignoré, le talent s'applique quand même.
  assert.equal(roll({ niveau: 5, competences: ['Discrétion'], capacites: [talent('Discrétion', 'forme', 1)] })('dexterite', 'Discrétion').level, 'forme');
  // Sans talent, la compétence apprise fonctionne comme avant.
  const learned = roll({ competences: { Discrétion: 'expert' } })('dexterite', 'Discrétion');
  assert.equal(learned.level, 'expert');
  assert.equal(learned.skillSource, '');
  assert.equal(roll(null)('dexterite', 'Discrétion').skillSource, '');
});

test('talent combiné à l’équipement et aux états', () => {
  const c = {
    niveau: 5,
    equipement: { bottes: { skillBonuses: { Discrétion: 1 } } },
    capacites: [talent('Discrétion', 'forme', 1, 'Ombre'), talent('Athlétisme', 'expert', 1, 'Colosse')],
  };
  const r = roll(c)('dexterite', 'Discrétion');
  assert.equal(r.equipSkillBonus, 1);
  assert.equal(r.base, 2 + 1 + 2);
  assert.equal(r.totalModifier, 6);
  const dis = roll(c, { conditionMode: () => 'disadvantage' });
  assert.equal(dis('dexterite', 'Discrétion').effectiveRollMode, 'disadvantage', 'formé ne neutralise pas');
  assert.equal(dis('force', 'Athlétisme').effectiveRollMode, 'normal', 'l’expertise du talent neutralise');
  const lowLevel = { ...c, niveau: 0, capacites: [talent('Athlétisme', 'expert', 3, 'Colosse')] };
  assert.equal(roll(lowLevel, { conditionMode: () => 'disadvantage' })('force', 'Athlétisme').effectiveRollMode, 'disadvantage');
});

test('le personnage n’est jamais modifié et chaque jet relit la fiche', () => {
  const c = { niveau: 2, competences: { Discrétion: 'forme' }, capacites: [talent('Discrétion', 'expert', 3, 'Ombre')] };
  const snap = JSON.stringify(c);
  const prepare = roll(c);
  assert.equal(prepare('dexterite', 'Discrétion').level, 'forme');
  assert.equal(JSON.stringify(c), snap, 'competences non réécrit');
  c.niveau = 3; // montée de niveau entre deux jets d'une même préparation
  assert.equal(prepare('dexterite', 'Discrétion').level, 'expert');
});
