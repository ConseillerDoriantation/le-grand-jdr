import test from 'node:test';
import assert from 'node:assert/strict';

import { buildMvpRawProfile, calibrateReferences, DEFAULT_REFERENCES, MVP_AXIS_GUIDE, MVP_SCORING_GUIDE, mvpCalibrationRows, mvpCandidates, scoreMvpAxis, scoreMvpCampaign, scoreMvpSession, scoreMvpView } from '../assets/js/shared/stats-mvp.js';

const row = (id, combat = {}, sRolls = 0) => ({ id, name: id, combat, sRolls });

test('le guide MVP public reflète les coefficients et pondérations du calcul', () => {
  assert.deepEqual(MVP_AXIS_GUIDE.offense.contributions.map(item => item.coef), [1]);
  assert.deepEqual(MVP_AXIS_GUIDE.support.contributions.map(item => item.coef), [1, 1, 12]);
  assert.deepEqual(MVP_AXIS_GUIDE.protection.contributions.map(item => item.coef), [12, 3]);
  assert.deepEqual(MVP_AXIS_GUIDE.skill.contributions.map(item => item.coef), [5]);
  assert.deepEqual(MVP_SCORING_GUIDE.axisWeights, [1, 0.20, 0.05, 0]);
});

test('le MVP V2 ne recompte ni critiques, ni KO, ni plus gros coup', () => {
  const plain = buildMvpRawProfile(row('dps', { dmgDealt: 40, attacks: 3 }));
  const decorated = buildMvpRawProfile(row('dps', {
    dmgDealt: 40, attacks: 3, crits: 4, kosDealt: 3, biggestHit: 40,
  }));

  assert.equal(plain.axes.offense.raw, 40);
  assert.equal(decorated.axes.offense.raw, 40);
});

test('un tank et un DPS atteignant leur repère fixe obtiennent le même axe normalisé', () => {
  const scores = scoreMvpSession([
    row('dps', { dmgDealt: 100, attacks: 4 }),
    row('tank', { attacksTaken: 4, attacksAvoided: 4, dmgTaken: 0 }),
  ]);
  const dps = scores.find(result => result.id === 'dps');
  const tank = scores.find(result => result.id === 'tank');

  assert.equal(dps.details.entries[0].normalized, 100);
  assert.equal(tank.details.entries[0].normalized, 100);
  assert.equal(dps.score, tank.score);
});

test('un soigneur ou contrôleur dominant n’est pas mécaniquement derrière le DPS', () => {
  const healerScores = scoreMvpSession([
    row('dps', { dmgDealt: 100, attacks: 4 }),
    row('healer', { heal: 36, supportSpells: 2 }),
  ]);
  const controlScores = scoreMvpSession([
    row('dps', { dmgDealt: 100, attacks: 4 }),
    row('controller', { controlSpells: 5 }),
  ]);

  assert.equal(healerScores.find(result => result.id === 'dps').score, 100);
  assert.equal(healerScores.find(result => result.id === 'healer').score, 100);
  assert.equal(controlScores.find(result => result.id === 'dps').score, 100);
  assert.equal(controlScores.find(result => result.id === 'controller').score, 100);
});

test('le second axe ne vaut plus que 20 pour cent et le troisième 5 pour cent', () => {
  const [hybrid] = scoreMvpSession([
    row('hybrid', {
      dmgDealt: 100, attacks: 4, heal: 36, supportSpells: 2,
      attacksTaken: 4, attacksAvoided: 4, dmgTaken: 0,
    }),
  ]);

  assert.equal(hybrid.details.entries[0].points, 100);
  assert.equal(hybrid.details.entries[1].points, 20);
  assert.equal(hybrid.details.entries[2].points, 5);
  assert.equal(hybrid.score, 125);
});

test('les axes ont des rendements décroissants successifs sans plafond dur', () => {
  assert.equal(scoreMvpAxis(100), 100);
  assert.equal(scoreMvpAxis(150), 125);
  assert.equal(scoreMvpAxis(250), 150);
  assert.equal(scoreMvpAxis(500), 175);
  assert.equal(scoreMvpAxis(750), 187.5);
});

test('un spécialiste exceptionnel peut égaler puis dépasser un hybride standard', () => {
  const scores = scoreMvpSession([
    row('specialiste-125', { dmgDealt: 150, attacks: 4 }),
    row('specialiste-250', { dmgDealt: 250, attacks: 5 }),
    row('hybride', {
      dmgDealt: 100, attacks: 4, heal: 36, supportSpells: 2,
      attacksTaken: 4, attacksAvoided: 4, dmgTaken: 0,
    }),
  ]);

  assert.equal(scores.find(result => result.id === 'specialiste-125').score, 125);
  assert.equal(scores.find(result => result.id === 'hybride').score, 125);
  assert.equal(scores.find(result => result.id === 'specialiste-250').score, 150);
});

test('les KO subis et les échecs critiques ne retirent plus de points au tank', () => {
  const base = scoreMvpSession([row('tank', { attacksTaken: 5, attacksAvoided: 2, dmgTaken: 60 })])[0];
  const unlucky = scoreMvpSession([row('tank', {
    attacksTaken: 5, attacksAvoided: 2, dmgTaken: 60, kosTaken: 3, fumbles: 5,
  })])[0];

  assert.equal(unlucky.score, base.score);
  assert.equal(unlucky.details.lost, 0);
});

test('une zone offensive ne devient pas du soutien via le compteur tactique historique', () => {
  const profile = buildMvpRawProfile(row('mage', {
    dmgDealt: 50,
    attacks: 3,
    tacticalSpells: 4,
    supportSpells: 0,
    afflictionSpells: 0,
    controlSpells: 0,
  }));

  assert.equal(profile.axes.support.raw, 0);
});

test('la campagne compare les médianes et non les volumes cumulés', () => {
  const campaign = scoreMvpCampaign([
    { date: 's1', rows: [row('regular', { dmgDealt: 40, attacks: 3 }), row('veteran', { dmgDealt: 40, attacks: 3 })] },
    { date: 's2', rows: [row('regular', { dmgDealt: 40, attacks: 3 }), row('veteran', { dmgDealt: 40, attacks: 3 })] },
    { date: 's3', rows: [row('veteran', { dmgDealt: 40, attacks: 3 })] },
    { date: 's4', rows: [row('veteran', { dmgDealt: 40, attacks: 3 })] },
  ]);

  assert.equal(campaign.find(result => result.id === 'regular').score, 40);
  assert.equal(campaign.find(result => result.id === 'veteran').score, 40);
});

test('un personnage vu sur une seule séance reste provisoire en vue campagne', () => {
  const campaign = scoreMvpCampaign([
    { date: 's1', rows: [row('regular', { heal: 30, supportSpells: 2 }), row('new', { dmgDealt: 100, attacks: 4 })] },
    { date: 's2', rows: [row('regular', { heal: 25, supportSpells: 2 })] },
  ]);

  assert.equal(campaign.find(result => result.id === 'regular').eligible, true);
  assert.equal(campaign.find(result => result.id === 'new').eligible, false);
  assert.equal(campaign[0].id, 'regular');
});

test('masquer des personnages ne modifie pas les scores MVP de la mission', () => {
  const sessionRows = [
    { date: 's1', rows: [
      row('kadoc', { dmgDealt: 100, attacks: 4 }),
      row('vik', { heal: 100, supportSpells: 2 }),
      row('liselotte', { dmgDealt: 80, attacks: 4, heal: 50, supportSpells: 1 }),
    ] },
    { date: 's2', rows: [
      row('kadoc', { dmgDealt: 100, attacks: 4 }),
      row('vik', { heal: 100, supportSpells: 2 }),
      row('liselotte', { dmgDealt: 80, attacks: 4, heal: 50, supportSpells: 1 }),
    ] },
  ];
  const allScores = scoreMvpView({ sessionRows });
  const filteredScores = scoreMvpView({
    sessionRows,
    visibleIds: new Set(['vik', 'liselotte']),
  });
  const scoreOf = (scores, id) => scores.find(result => result.id === id)?.score;

  assert.equal(scoreOf(filteredScores, 'vik'), scoreOf(allScores, 'vik'));
  assert.equal(scoreOf(filteredScores, 'liselotte'), scoreOf(allScores, 'liselotte'));
  assert.equal(filteredScores.some(result => result.id === 'kadoc'), false);

  // Même un recalcul séparé avec une autre composition produit désormais le
  // même score : aucun personnage ne sert plus de référence aux autres.
  const otherTeamComposition = scoreMvpCampaign(sessionRows.map(session => ({
    ...session,
    rows: session.rows.filter(character => character.id !== 'kadoc'),
  })));
  assert.equal(scoreOf(otherTeamComposition, 'liselotte'), scoreOf(allScores, 'liselotte'));
});

test('calibrateReferences prend la médiane des contributions réelles, repli défaut si trop peu', () => {
  const refs = calibrateReferences([
    row('a', { dmgDealt: 40 }),
    row('b', { dmgDealt: 60 }),
    row('c', { dmgDealt: 80 }),
  ]);
  assert.equal(refs.offense, 60); // médiane de 40 / 60 / 80
  assert.equal(refs.skill, DEFAULT_REFERENCES.skill); // aucun jet → repère par défaut
});

test('le calibrage rend l’axe signature au meilleur DPS malgré ses jets de compétence', () => {
  // Groupe bas niveau : dégâts modestes, mais plusieurs jets de compétence chacun.
  const rows = [
    row('skeak', { dmgDealt: 60, attacks: 5 }, 8), // meilleur DPS de la mission
    row('a', { dmgDealt: 40, attacks: 4 }, 6),
    row('b', { dmgDealt: 30, attacks: 3 }, 5),
    row('c', { dmgDealt: 25, attacks: 3 }, 7),
    row('d', { dmgDealt: 20, attacks: 2 }, 6),
  ];
  const withoutCalib = scoreMvpView({ rows }).find(result => result.id === 'skeak');
  const withCalib = scoreMvpView({ rows, autoCalibrate: true }).find(result => result.id === 'skeak');

  // Repères fixes : le repère compétence (30) est si bas que quelques jets
  // coiffent l’offense → l’axe signature du DPS est relégué.
  assert.equal(withoutCalib.details.entries[0].key, 'skill');
  // Calibré sur les contributions réelles : l’offense redevient l’axe #1.
  assert.equal(withCalib.details.entries[0].key, 'offense');
});

test('les échecs critiques de compétence ne rapportent pas de points (anti volume de jets)', () => {
  const clean = buildMvpRawProfile({ id: 'a', name: 'A', combat: {}, sRolls: 5, sFumbles: 0 });
  const fumbled = buildMvpRawProfile({ id: 'b', name: 'B', combat: {}, sRolls: 5, sFumbles: 2 });
  assert.equal(clean.axes.skill.raw, 25);   // 5 jets × 5
  assert.equal(fumbled.axes.skill.raw, 15); // (5 − 2 fumbles) × 5 : les ratés critiques ignorés
  // Évidence (confiance) basée sur les jets nets, pas le volume brut.
  assert.equal(fumbled.axes.skill.evidence, 3);
});

test('scoreMvpView : un périmètre de calibrage stable rend le score indépendant du filtre de groupe', () => {
  const jader = row('jader', { dmgDealt: 40, attacks: 4 });
  const groupA = [jader, row('x', { dmgDealt: 10, attacks: 1 })];
  const everyone = [...groupA, row('y', { dmgDealt: 200, attacks: 10 }), row('z', { dmgDealt: 180, attacks: 9 })];
  // Même calibrationRows (toute la mission) → score de Jader identique en vue
  // globale et en vue « son groupe seul ».
  const global = scoreMvpView({ rows: everyone, autoCalibrate: true, calibrationRows: everyone }).find(r => r.id === 'jader');
  const grouped = scoreMvpView({ rows: groupA, autoCalibrate: true, calibrationRows: everyone }).find(r => r.id === 'jader');
  assert.ok(global && grouped);
  assert.equal(global.score, grouped.score);
  // Ancien comportement (sans calibrationRows) : le score dérivait avec le périmètre.
  const driftGlobal = scoreMvpView({ rows: everyone, autoCalibrate: true }).find(r => r.id === 'jader');
  const driftGroup = scoreMvpView({ rows: groupA, autoCalibrate: true }).find(r => r.id === 'jader');
  assert.notEqual(driftGlobal.score, driftGroup.score);
});

test('le calibrage de campagne utilise les lignes par mission et non leurs totaux cumulés', () => {
  const damages = [80, 40, 60, 100, 20, 50];
  const mission = damages.map((dmgDealt, index) => row(`a${index}`, { dmgDealt, attacks: 4 }));
  const cloneMission = prefix => damages.map((dmgDealt, index) => row(`${prefix}${index}`, { dmgDealt, attacks: 4 }));
  const baseUnits = [{ key: 'mission-1', rows: mission, totals: row('total-1', { dmgDealt: 350 }) }];
  const extendedUnits = [...baseUnits, { key: 'mission-2', rows: cloneMission('b') }, { key: 'mission-3', rows: cloneMission('c') }];
  const baseScore = scoreMvpView({ rows: mission, autoCalibrate: true, calibrationRows: mvpCalibrationRows(baseUnits) }).find(result => result.id === 'a0');
  const extendedScore = scoreMvpView({ rows: mission, autoCalibrate: true, calibrationRows: mvpCalibrationRows(extendedUnits) }).find(result => result.id === 'a0');

  assert.equal(baseScore.score, extendedScore.score);
  assert.equal(mvpCalibrationRows(baseUnits).some(entry => entry.id === 'total-1'), false);
});

test('un personnage garde son score face à des coéquipiers beaucoup plus performants', () => {
  const liselotte = row('liselotte', { dmgDealt: 80, attacks: 4, heal: 30, supportSpells: 1 }, 4);
  const alone = scoreMvpSession([liselotte]).find(result => result.id === 'liselotte');
  const withExtremes = scoreMvpSession([
    row('skweak', { dmgDealt: 5000, attacks: 30 }),
    row('ecaildor', { heal: 3000, supportSpells: 20, controlSpells: 20 }),
    liselotte,
  ]).find(result => result.id === 'liselotte');

  assert.equal(withExtremes.score, alone.score);
  assert.deepEqual(
    withExtremes.details.entries.map(entry => entry.normalized),
    alone.details.entries.map(entry => entry.normalized),
  );
});


test('un score isolé reste consultable mais ne décerne pas un MVP automatique', () => {
  const rows = [row('mage', {}, 2), row('voleur', {}, 2), row('témoin')];
  const solo = scoreMvpView({ rows, visibleIds:new Set(['mage']) });
  assert.ok(solo[0].score > 0);
  assert.deepEqual(mvpCandidates(solo), []);
  assert.deepEqual(mvpCandidates(scoreMvpView({ rows:rows.slice(1) })), []);
  assert.deepEqual(mvpCandidates(scoreMvpView({ rows })).map(item => item.id).sort(), ['mage', 'voleur']);
});

test('changer de rôle ne gomme plus le score médian entre trois missions', () => {
  const turns = [{ dmgDealt:100, attacks:4 }, { heal:60 }, { attacksTaken:4, attacksAvoided:4 }];
  const [hero] = scoreMvpCampaign(turns.map((combat,k) => ({ missionId:'m'+k, rows:[row('multi',combat)] })));
  assert.equal(hero.score,100);
  assert.deepEqual(hero.details.missions.map(entry => entry.score), [100,100,100]);
  assert.equal(hero.details.central.length,1);
});

test('la durée de chaque mission est neutralisée ; un raté compte, une émote seule non', () => {
  const session = (missionId, combat) => ({ missionId, rows:[row('A',combat)] });
  const [hero] = scoreMvpCampaign([
    session('courte',{ attacks:4, dmgDealt:80 }),
    session('longue',{ attacks:4, dmgDealt:100 }),
    session('longue',{ attacks:4, dmgDealt:0 }),
    session('longue',{ attacks:4, dmgDealt:20 }),
    session('sans-jet',{}),
  ]);
  assert.equal(hero.score,60);
  assert.deepEqual(hero.details.central.map(m => m.score),[40,80]);
  assert.equal(hero.details.sessionCount,4);
  assert.equal(hero.details.missions.length,2);
});

test('davantage de PV perdus ne donne aucun bonus et les tests sans DD ont une limite', () => {
  const score = dmgTaken => scoreMvpSession([row('a',{ attacksTaken:3, attacksAvoided:1, dmgTaken })])[0].score;
  assert.equal(score(2), score(300));
  assert.equal(scoreMvpSession([row('a',{},1000)])[0].score,100);
  const refs = calibrateReferences(['a','b','c'].map(id => row(id, { attacksTaken:1 },1)));
  assert.equal(refs.protection,12);
  assert.equal(refs.skill,15);
});

test('une sélection de débutants ne transforme pas leur score provisoire en titre de campagne', () => {
  const recruits = [row('A',{ dmgDealt:80 }), row('B',{ heal:30 })];
  const sessionRows = [
    { key:'s2', missionId:'m2', rows:[row('C',{ attacks:5, dmgDealt:30 })] },
    { key:'s1', missionId:'m1', rows:recruits },
  ];
  const visibleIds = new Set(['A','B']);
  const campaign = scoreMvpView({ sessionRows, visibleIds });
  assert.deepEqual(campaign.map(item => [item.id,item.score,item.eligible]), [['A',80,false],['B',50,false]]);
  assert.deepEqual(mvpCandidates(campaign),[]);
  const session = scoreMvpView({ rows:recruits, visibleIds });
  assert.deepEqual(mvpCandidates(session).map(item => item.id),['A','B']);
});
