import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pages = readFileSync(new URL('../assets/js/features/statistics.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../assets/css/stats.css', import.meta.url), 'utf8');
const book = readFileSync(new URL('../assets/js/features/stats-fieldbook.js', import.meta.url), 'utf8');
const charts = readFileSync(new URL('../assets/js/features/stats-charts.js', import.meta.url), 'utf8');

test('le résumé relie campagne, indicateurs, évolution et palmarès', () => {
  assert.match(pages, /campaignHeading\(/);
  assert.match(pages, /metricStrip\(/);
  assert.match(pages, /campaignPlot\(/);
  assert.match(pages, /mvpPanel\(_statsMvpModel\)/);
  assert.match(pages, /stats-v2-summary-row--bottom/);
  assert.match(pages, /\$\{mvpSec\}\s*\$\{distinctions\}/);
  assert.match(pages, /'Distinctions'/);
  assert.match(pages, /'Records'/);
  assert.match(pages, /'Coups de cœur'/);
});

test('l’évolution relie les dates aux missions et conserve le mode par participant', () => {
  assert.match(charts, /s\.missionLabel, s\.groupLabel/);
  assert.match(charts, /data-action="_statsEvolutionMode" data-mode="total"/);
  assert.match(charts, /data-action="_statsEvolutionMode" data-mode="participant"/);
  assert.match(charts, /stg-mean/);
  assert.doesNotMatch(pages, /summary: `\$\{summaryIntro\}\$\{rythmeSec\}\$\{recapExtra\}\$\{spotlightHtml\}/);
});

test('le résumé et le journal utilisent la place disponible, y compris avec le menu latéral', () => {
  assert.match(css, /container:stats-book \/ inline-size/);
  assert.match(css, /\.stx-strip \{[^}]*repeat\(6,minmax\(0,1fr\)\)/);
  assert.match(css, /@container stats-book [^{]+\{[^@]*\.stx-strip \{[^}]*repeat\(3,minmax\(0,1fr\)\)/);
});

test('la sélection des indicateurs mène à l’évolution, aux contributeurs et au classement', () => {
  assert.match(book, /data-action="_statsSelectMetric"/);
  assert.match(book, /data-action="_statsKpiDrill"/);
  assert.match(pages, /topContributors\(/);
  assert.match(pages, /_statsMvpDetailPick: btn => changeMvpDetail/);
  assert.match(pages, /_statsMvpMission: btn => changeMvpDetail/);
  assert.match(pages, /_statsMvpSession: el => changeMvpDetail/);
  assert.doesNotMatch(pages, /class="stats-spark"/);
  assert.match(book, /data-action="_statsInspectRolls" data-tab="profile"/);
  assert.match(css, /\.stm-columns\.has-missions \{ grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
});

test('les filtres de personnages et de groupes sont indépendants et le partage conserve le périmètre', () => {
  assert.match(pages, /class="stats-scope stats-breadcrumb"/);
  assert.match(pages, /Tous les actes/);
  assert.match(pages, /Toutes les missions/);
  assert.match(pages, /Toutes les séances/);
  assert.match(pages, /stats-player-shortcuts/);
  assert.match(pages, /data-action="_statsToggleGroup"/);
  assert.match(pages, /groupOf:_statsGroupKeyOf, players:sel/);
  assert.match(pages, /_statsSharedReport = _statsCurrentReport/);
  assert.match(pages, /class="stats-share-btn"[\s\S]*<svg viewBox="0 0 24 24"/);
  assert.match(css, /\.stats-root \.stats-topbar-v2 \.stats-tab\.on \{ border:0 !important;/);
  assert.match(css, /\.stats-root \.stats-topbar-v2 \.stats-tab\.on::after/);
});

test('le palmarès conserve les dates, portraits et vraies images d émotes', () => {
  assert.match(pages, /class="stx-record-who"/);
  assert.match(pages, /_statsAvatar\(row\.id, row\.name, 32\)/);
  assert.match(pages, /createEmoteLookup\(normalizeEmoteCatalog\(emoteDoc\?\.emotes\)\)/);
  assert.match(pages, /sanitizeEmoteName\(name\)/);
  assert.match(pages, /_statsSessionTime\(session\.key\)/);
  assert.match(pages, /statsRecords\(sessionModels, bigHitLeaders\)/);
});

test('le journal propose les deux ordres, six indicateurs et l’accès à une séance', () => {
  assert.match(pages, /class="stx-journal"/);
  assert.match(pages, /class="stx-mission-run"/);
  assert.match(pages, /_statsMissionArtHtml\(mission,44\)/);
  assert.match(pages, /metric\('À 0 PV', total.down\)/);
  assert.match(pages, /data-action="_statsSessionsMode" data-mode="mission"/);
  assert.match(pages, /data-action="_statsSessionsMode" data-mode="chrono"/);
  assert.match(pages, /_statsAvatar\(item\.id,item\.name,32\)/);
  assert.match(pages, /_statsSessionDateParts/);
  assert.match(pages, /stx-session-link" data-action="_statsOpenSessionSummary"/);
  assert.match(pages, /_statsOpenSessionSummary:[\s\S]*_statsTab = 'summary';[\s\S]*setRouteSub\('statistiques', 'summary'\);[\s\S]*_statsRender\(scope\);/);
  assert.match(pages, /_statsSearchSessions/);
  assert.match(css, /\.stx-session-numbers \{[^}]*repeat\(6/);
  assert.match(css, /\.stx-session-numbers \{ grid-column:1\/-1; grid-row:2/);
});

test('l onglet Personnages reprend le tableau dense et la recherche de la maquette', () => {
  assert.match(pages, /stats-v2-section stats-v2-characters/);
  assert.match(pages, /data-input="_statsCharacterSearch"/);
  assert.match(pages, /Par séance jouée/);
  assert.match(pages, /r\.played\.map\(_statsGroupOf\)/);
  assert.match(pages, /_statsAvatar\(r\.id, r\.name, 36\)/);
  assert.match(css, /#classement \.stats-tbl \{ width:100%; min-width:0; table-layout:fixed;/);
  assert.match(css, /@container stats-rank \(width < 545px\)[^}]*:not\(\.on\)/);
  assert.match(pages, /class="stats-rank-choice">Classement par/);
  assert.match(pages, /<select data-change="_statsSortRank"/);
  assert.match(css, /\.stats-root \.stats-v2-character-row \.stats-who-in > span > small/);
});

test('la fiche statistique respecte les résultats visibles et ne remonte pas le classement', () => {
  assert.match(pages, /\.stats-v2-character-row:not\(\[hidden\]\)/);
  assert.match(pages, /_statsDrawerStep: .*_statsStepDrawer/);
  assert.match(pages, /panel\.innerHTML = _statsDrawerId \? _statsDrawerV2Html/);
  assert.match(pages, /_statsInspectRolls: btn => _statsOpenDossier/);
  assert.match(pages, /source\?\.focus\(\{ preventScroll:true \}\)/);
  assert.match(book, /class="stx-play" data-action="_statsOpenSessionSummary"/);
});

test('le graphique aligne les missions et les dates et annonce la valeur au clavier', () => {
  assert.match(css, /\.stg-slices .*repeat\(var\(--steps\)/);
  assert.match(charts, /target\.onfocus = .*mark\(target\)/);
  assert.match(charts, /data-action="_statsOpenSessionSummary".*aria-label=/);
  assert.match(charts, /ArrowRight:i\+1, ArrowLeft:i-1/);
});

test('Jets et Combat publient leurs méthodologies et leurs filtres', () => {
  assert.match(book, /Quels jets comptent/);
  assert.match(book, /data-action="_statsDiceKind"/);
  assert.match(book, /class="stx-face"/);
  assert.match(book, /Sauvegardes réussies/);
  assert.match(book, /Compétences/);
  assert.match(pages, /combatView\(/);
  assert.match(pages, /rollView\(/);
});

test('les contrôles de données sont réservés au MJ et signalent les écarts', () => {
  assert.match(pages, /_STATS_ADMIN_TABS = new Set\(\['data', 'activity'\]\)/);
  assert.match(pages, /stx-audit-index/);
  assert.match(pages, /rollAudit\(/);
  assert.match(pages, /stats-v2-data-card/);
  assert.match(pages, /Mission · groupe/);
  assert.match(pages, /stats-v2-raw-grid/);
  assert.match(pages, /stats-v2-danger/);
  assert.match(pages, /data-action="_statsResetAsk"/);
  assert.match(css, /\.stats-root \.stats-data-table td/);
  assert.match(css, /\.stats-root \.stats-v2-danger/);
});

test('les statistiques affichent le nom actuel de la fiche personnage', () => {
  assert.match(pages, /function _statsCharacterName\(id, fallback = ''\)/);
  assert.match(pages, /live\?\.nom \|\| live\?\.name \|\| fallback/);
  assert.match(pages, /id, name: _statsCharacterName\(id, c\.name\)/);
  assert.match(pages, /const name = _statsCharacterName\(id, statsChar\.name\)/);
  assert.match(pages, /addName\(live\?\.nom \|\| live\?\.name, charId\)/);
});
