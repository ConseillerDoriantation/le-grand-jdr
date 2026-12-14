import test from 'node:test';
import assert from 'node:assert/strict';
import { reportCsv, reportText } from '../assets/js/features/stats-report.js';
import { rollFamilies, sumRollSamples } from '../assets/js/shared/stats-analysis.js';

function example() {
  const combat = { attacks:0, kosDealt:0, dmgDealt:0, heal:0, spellsCast:0 };
  const families = rollFamilies({ rolls:4, trackedRolls:2, resultRolls:1, naturalTotal:23, resultTotal:0 }, combat);
  const actionAverages = sumRollSamples(Object.values(families));
  return {
    awards:[], mvp:{ chosen:true, name:'Hermine' }, scopeLabel:'Séance du 12 octobre',
    rows:[{ name:'Hermine', combat, families, actionAverages }], aggregate:{ combat, actionAverages, hitRate:null },
  };
}

test('partage sans attaque : pas de taux ni de résultat inventés, décision du MJ respectée', () => {
  const text = reportText(example());
  assert.match(text, /MVP du MJ : Hermine/);
  assert.match(text, /4 jets au d20/);
  assert.match(text, /11,5 de moyenne sur 2 jets/);
  assert.match(text, /0 de moyenne sur 1 jet/);
  assert.doesNotMatch(text, /null|NaN|undefined|% de touche/);
});

test('export tableur : une ligne par personnage, zéros distincts des vides et cellules protégées', () => {
  const report = example();
  report.rows[0].name = ' =1;"Nom"\nSUITE';
  const csv = reportCsv(report);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.equal(csv.split('\r\n').length,2);
  assert.ok(csv.includes(`"' =1;""Nom"" SUITE"`));
  assert.ok(csv.includes(';4;0;0;4;0;0;2;11,5;1;0;'));
  assert.doesNotMatch(csv,/null|NaN|undefined/);
});

test('tableur : le plus gros coup est distinct du cumul, le titre manuel ne change pas les scores', () => {
  const report = example();
  report.mvp.ids = ['a'];
  const a = report.rows[0];
  Object.assign(a,{ id:'a', impact:90, impactEligible:false });
  Object.assign(a.combat,{ dmgDealt:130, biggestHit:29 });
  report.rows.push({ ...a, id:'b', name:'Eryndor', impact:103, impactEligible:true });
  const lines = reportCsv(report).split('\r\n');
  assert.match(lines[0],/"Plus gros coup";"Impact";"Score provisoire";"MVP"/);
  assert.match(lines[1],/;29;90;"Oui";"Choix du MJ"$/);
  assert.match(lines[2],/;29;103;"Non";$/);
  assert.match(reportText(report), /90 pts d’impact \(provisoire\)/);
});
