import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pages = readFileSync(new URL('../assets/js/features/statistics.js', import.meta.url), 'utf8');
import { mvpPanel } from '../assets/js/features/stats-mvp-panel.js';
import { DEFAULT_REFERENCES, scoreMvpView, mvpCandidates } from '../assets/js/shared/stats-mvp.js';

const row = (id, dmgDealt) => ({ id, name:id, combat:{ dmgDealt, attacks:4 } });
function sample(rows, props = {}) {
  const scores = scoreMvpView({ rows, sessionRows:props.sessionRows });
  const pool = mvpCandidates(scores);
  return {
    avatar: () => '', references:DEFAULT_REFERENCES, scope:'la campagne', rows, scores,
    winners:pool.filter(item => item.score === pool[0].score), ...props,
  };
}

test('le MJ peut désigner le MVP à la main (filet hors calcul automatique)', () => {
  // État + clé de scope + normalisation du doc.
  assert.match(pages, /let _statsMvpOverrides = \{\}/);
  assert.match(pages, /const _statsMvpScopeKey = \(scope = _statsScope\) => scope \|\| '__campaign__'/);
  assert.match(pages, /function _statsNormalizeMvpOverrides\(doc\)/);

  // Lecture (membre) + écriture (MJ) sur settings/mvpOverrides — règle déjà existante.
  assert.match(pages, /getDocData\('settings', 'mvpOverrides'\)/);
  assert.match(pages, /saveDoc\('settings', 'mvpOverrides', \{\s*overrides:\{ \[key\]:charId \|\| deleteFieldValue\(\)/);
  assert.doesNotMatch(pages, /overrides:\s*next/);
  assert.match(pages, /admin:STATE\.isAdmin && _statsWholeScope\(\)/);
  assert.match(pages, /!STATE\.isAdmin \|\| !_statsWholeScope\(\)/);
  assert.match(pages, /_statsScopeRows\.some\(row => row.id === charId\)/);
  assert.match(pages, /delete next\[key\]/);
  assert.match(pages, /_statsMvpApply: btn => _statsApplyMvp\(btn\)/);

  const players = [row('Jader',80),row('Eryndor',40)];
  const automatic = mvpPanel(sample(players,{ admin:true }));
  assert.match(automatic, /Désigner le MVP/);
  assert.match(automatic, /<h3>Jader .*80 pts/);
  const manual = mvpPanel(sample(players,{ chosen:players[1], admin:true }));
  assert.match(manual, /Choix du MJ/);
  assert.match(manual, /<h3>Eryndor .*Classement indicatif/);
  assert.match(manual, /<option value="">Classement automatique/);
  assert.match(manual, /<option value="Eryndor" selected/);
  assert.match(manual, /<strong>80<\/strong>/);
  const player = mvpPanel(sample(players,{ chosen:players[1] }));
  assert.match(player, /Choix du MJ/);
  assert.doesNotMatch(player, /_statsMvpOverridePick|_statsMvpApply/);
});

test('mêmes références de campagne pour le résumé, le journal et les comparaisons', () => {
  assert.match(pages, /allDates\.flatMap\(key => _statsRowsFor\(\[key\]\)\)/);
  assert.match(pages, /calibrateReferences\(calibrationRows\)/);
  assert.match(pages, /_statsSessionsV2Html\(sessionModels, references\)/);
  assert.match(pages, /rows:together,[\s\S]*?_statsSessionModels\(sharedKeys, new Set\(_statsPairIds\)\) : \[\], references/);
});

test('les ex æquo restent premiers, sans limiter les participants à quatre ni injecter le nom en HTML', () => {
  const rows = ['A','B','C','D','<F>'].map((name,i) => row(name,i === 1 ? 100 : 100 - 10 * i));
  const html = mvpPanel(sample(rows));
  assert.match(html, /Ex æquo/);
  assert.match(html, /A &amp; B/);
  assert.deepEqual([...html.matchAll(/class="stm-rank">(\d+)/g)].map(m => m[1]),['1','1','3','4','5']);
  assert.doesNotMatch(html,/<F>/);
  assert.match(html,/&lt;F&gt;/);
});

test('un score isolé est détaillé, aucune victoire par défaut', () => {
  const html = mvpPanel(sample([row('A',50)]));
  assert.match(html, /Deux scores comparables/);
  assert.match(html, /50 dégâts infligés/);
  assert.doesNotMatch(html, /<h3>A /);
});

test('une mission de plusieurs séances montre les scores, les poids et la séance active', () => {
  const sessionRows = ['s2','s1'].map((key,i) => ({
    key, dateLabel:key, missionId:'m1', missionLabel:'La forêt', rows:[row('A',80 - 20*i),row('B',40)],
  }));
  const html = mvpPanel(sample(sessionRows[0].rows,{ sessionRows }));
  assert.match(html,/La forêt/);
  assert.match(html,/Moyenne : 70 pts/);
  assert.match(html,/aria-label="s1 : 60 points"[\s\S]*?aria-label="s2 : 80 points"/);
  assert.match(html,/data-action="_statsOpenSessionSummary" data-scope="s2"/);
  assert.match(html,/80 dégâts infligés/);
  assert.match(html,/100 %/);
});
