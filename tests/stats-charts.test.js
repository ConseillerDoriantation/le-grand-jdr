import test from 'node:test';
import assert from 'node:assert/strict';
import { chartMetrics, chartScale, sessionTrend, seriesPath, comparisonPair, sharedSessions, combatSeries, skillMatrix } from '../assets/js/features/stats-charts.js';

test('axes de séance : unités homogènes, origine zéro, valeurs brutes contenues et manquants non interpolés', () => {
  assert.deepEqual(chartMetrics('heal'), ['heal','dmgDealt','dmgTaken']);
  assert.deepEqual(chartMetrics('kosDealt'), ['kosDealt','kosTaken']);
  assert.deepEqual(chartMetrics('rolls'), ['rolls']);
  for (const n of [0,.03,.5,1,2,4,19,30,100,999,1e6]) {
    const { top, ticks } = chartScale(n,Number.isInteger(n));
    assert.ok(top >= n && top > 0);
    assert.ok(ticks.length >= 2 && ticks.length <= 6);
    assert.equal(ticks[0],0);
    assert.equal(ticks.at(-1),top);
  }
  assert.equal((seriesPath([1,0,null,4,3],4).match(/M/g) || []).length,2);
  assert.equal(seriesPath([null],1),'');
});

test('la moyenne par participant utilise le nombre de fiches de chaque séance', () => {
  const sessions = [2,3].map(n => ({ rows:Array(n),agg:{combat:{dmgDealt:12,dmgTaken:21,heal:7}} }));
  const trend = sessionTrend(sessions,'dmgDealt',true);
  assert.deepEqual(trend.points[0].values,[6,10.5,3.5]);
  assert.deepEqual(trend.points[1].values,[4,7,7/3]);
  assert.equal(trend.mean,5);
  assert.equal(trend.peak,6);
  assert.deepEqual(sessionTrend(sessions,'dmgDealt',false,true).points[0].values,[12]);
});

test('attaque et défense forment des partitions, les PM ne sont pas cumulés', () => {
  const sources = [{ combat:{ hits:3,attacks:4,attacksTaken:8,attacksAvoided:1,pmSpent:5,manaHealed:12 } }];
  assert.deepEqual(combatSeries('attack',sources)[0].values,[3,1]);
  assert.deepEqual(combatSeries('defense',sources)[0].values,[1,7]);
  assert.equal(combatSeries('magic',sources)[0].total,12);
});

test('la comparaison privilégie sa fiche et ne montre jamais deux fois le même personnage', () => {
  const items = ['a','b','c'].map(id => ({ id }));
  assert.deepEqual(comparisonPair(items,[],'c'), [items[2],items[0]]);
  assert.deepEqual(comparisonPair(items,['b','b']),[items[1],items[0]]);
  assert.deepEqual(comparisonPair(items.slice(1),['a','b']),[items[1],items[2]]);
  assert.deepEqual(comparisonPair(items.slice(1,2)),[]);
});

test('la comparaison commune exige la même séance, pas seulement la même date ou mission', () => {
  const x = { played:['2026-03-19__a', '2026-03-19__b', '2026-04-04'] };
  const y = { played:['2026-03-19__b', '2026-04-04', '2026-05-01'] };
  assert.deepEqual(sharedSessions([x, y]), ['2026-03-19__b','2026-04-04']);
  assert.deepEqual(sharedSessions([x, { played:['2026-03-19__c'] }]), []);
  assert.deepEqual(sharedSessions([]), []);
  assert.equal(x.played.length, 3);
});

test('un test absent reste sans donnée et la matrice correspond aux volumes par compétence', () => {
  const skill = (sk,rolls) => ({sk,rolls});
  const rows = [[skill('Survie',3)],[skill('Perception',2),skill('Survie',1)]]
    .map((perSkill,index) => ({ name:String(index), families:{ skills:{rolls:3} },skillAverages:{ perSkill } }));
  const result = skillMatrix(rows,[skill('Perception',2),skill('Survie',4)]);
  assert.deepEqual(result.lines.map(x=>x.cells),[[null,2],[3,1]]);
  assert.equal(result.max,3);
  assert.ok(result.lines.every(l=>l.total===l.cells.reduce((sum,c)=>sum+(c??0),0)));
});
