import test from 'node:test';
import assert from 'node:assert/strict';
import { characterSkillRank, talentStatus } from '../assets/js/shared/character-talents.js';

const talent = (extra) => ({ nom: 'Œil de lynx', kind: 'race', ...extra });

test('talentStatus : capacité ancienne sans champ talent = active, sans effet', () => {
  assert.deepEqual(talentStatus({ niveau: 3 }, { nom: 'Vieux trait', desc: 'Expertise en Perception' }), {
    active: true, minLevel: 0, skillName: '', skillRank: '',
  });
});

test('talentStatus : palier atteint ou non, niveau absent = 1', () => {
  const cap = talent({ minLevel: 5, skillName: 'Perception', skillRank: 'expert' });
  assert.equal(talentStatus({ niveau: 4 }, cap).active, false);
  assert.equal(talentStatus({ niveau: 5 }, cap).active, true);
  assert.equal(talentStatus({}, talent({ minLevel: 1 })).active, true);
  assert.equal(talentStatus({}, talent({ minLevel: 2 })).active, false);
});

test('talentStatus : valeurs invalides normalisées', () => {
  assert.deepEqual(talentStatus({ niveau: 2 }, talent({ minLevel: '-3', skillName: '  Discrétion ', skillRank: 'maitre' })), {
    active: true, minLevel: 0, skillName: 'Discrétion', skillRank: '',
  });
  assert.equal(talentStatus({ niveau: 2 }, talent({ minLevel: '2' })).minLevel, 2);
  assert.equal(talentStatus(null, null).active, true);
});

test('characterSkillRank : rang appris seul, source vide', () => {
  const c = { competences: { Perception: 'forme' } };
  assert.deepEqual(characterSkillRank(c, 'Perception'), { level: 'forme', source: '' });
  assert.deepEqual(characterSkillRank(c, 'Discrétion'), { level: 'aucun', source: '' });
});

test('characterSkillRank : talent actif accorde le rang, sans modifier c.competences', () => {
  const c = { niveau: 3, competences: { Perception: 'forme' }, capacites: [talent({ skillName: 'Perception', skillRank: 'expert' })] };
  const before = JSON.stringify(c.competences);
  assert.deepEqual(characterSkillRank(c, 'Perception'), { level: 'expert', source: 'Œil de lynx' });
  assert.equal(JSON.stringify(c.competences), before);
});

test('characterSkillRank : palier non atteint = aucun effet', () => {
  const c = { niveau: 2, capacites: [talent({ minLevel: 3, skillName: 'Perception', skillRank: 'forme' })] };
  assert.deepEqual(characterSkillRank(c, 'Perception'), { level: 'aucun', source: '' });
  c.niveau = 3;
  assert.deepEqual(characterSkillRank(c, 'Perception'), { level: 'forme', source: 'Œil de lynx' });
});

test('characterSkillRank : jamais cumulable, meilleur rang gagne, le rang appris l emporte à égalité', () => {
  const c = {
    niveau: 10,
    competences: { Perception: 'expert' },
    capacites: [talent({ skillName: 'Perception', skillRank: 'expert' })],
  };
  assert.deepEqual(characterSkillRank(c, 'Perception'), { level: 'expert', source: '' });

  const d = {
    niveau: 10,
    capacites: [
      { nom: 'A', skillName: 'Perception', skillRank: 'forme' },
      { nom: 'B', skillName: 'Perception', skillRank: 'expert' },
      { nom: 'C', skillName: 'Perception', skillRank: 'expert' },
    ],
  };
  assert.deepEqual(characterSkillRank(d, 'Perception'), { level: 'expert', source: 'B' });
});

test('characterSkillRank : nom exact, rang ou compétence manquant, description libre ignorés', () => {
  const c = {
    niveau: 5,
    capacites: [
      { nom: 'Casse', skillName: 'perception', skillRank: 'expert' },
      { nom: 'Sans rang', skillName: 'Perception' },
      { nom: 'Sans compétence', skillRank: 'expert' },
      { nom: 'Texte', desc: 'Donne l’expertise en Perception' },
    ],
  };
  assert.deepEqual(characterSkillRank(c, 'Perception'), { level: 'aucun', source: '' });
});

test('characterSkillRank : données legacy (competences en tableau, capacites absentes) tolérées', () => {
  assert.deepEqual(characterSkillRank({ competences: [{ nom: 'Perception', niv: 'expert' }] }, 'Perception'), { level: 'aucun', source: '' });
  assert.deepEqual(characterSkillRank(null, 'Perception'), { level: 'aucun', source: '' });
  assert.deepEqual(characterSkillRank({ competences: { Perception: 'forme' } }, ''), { level: 'aucun', source: '' });
  assert.deepEqual(characterSkillRank({ niveau: 2, capacites: [{ skillName: 'Perception', skillRank: 'forme' }] }, 'Perception'), { level: 'forme', source: 'Sans nom' });
});
