import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  DASHBOARD_SUMMARY_VERSION,
  activeGroupsFromSources,
  buildDashboardSummary,
  compactDashboardSessions,
  isUsableSummary,
  sameSummary,
} from '../assets/js/shared/dashboard-summary.js';
import { companyIndex, companyMatches } from '../assets/js/features/dashboard-roster.js';

const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

const STORY = [
  { id: 'm1', type: 'mission', titre: 'La Forge', statut: 'En cours', acte: 'Acte II', lieu: 'Kharn', imageUrl: `data:image/png;base64,${'A'.repeat(10_000)}` },
  { id: 'm2', type: 'mission', titre: 'Le Pont', statut: 'Terminée' },
];
const QUESTS = [
  { id: 'g1', missionId: 'm1', titre: 'Les Braises', statut: 'active', participants: [{ uid: 'u1', charId: 'c1', nom: 'Ysolde', photo: 'data:image/png;base64,xxx' }] },
  { id: 'g2', missionId: 'm2', titre: 'Les Anciens', statut: 'active', participants: [] },
  { id: 'g3', missionId: 'm1', titre: 'Fermé', statut: 'done', participants: [] },
];
const AGENDA = { sessions: [
  { questId: 'g1', date: '2026-10-09', slot: 's', participantUids: ['u1'] },
  { questId: 'g1', date: '2026-10-17', slot: 'a' },
] };

test('résumé v2 : le statut du groupe prime sur celui de la mission', () => {
  const groups = activeGroupsFromSources(STORY, QUESTS);
  assert.deepEqual(groups.find(group => group.id === 'g1'), {
    id: 'g1', title: 'Les Braises', missionId: 'm1', missionTitle: 'La Forge',
    act: 'Acte II', location: 'Kharn', participants: [{ uid: 'u1', charId: 'c1', nom: 'Ysolde' }],
  });
  assert.deepEqual(groups.find(group => group.id === 'g2'), {
    id: 'g2', title: 'Les Anciens', missionId: 'm2', missionTitle: 'Le Pont',
    act: '', location: '', participants: [],
  });
  assert.equal(groups.some(group => group.id === 'g3'), false);
  assert.doesNotMatch(JSON.stringify(groups), /data:image/);
});

test('résumé v2 : la vignette de mission est optionnelle et jamais remplacée par imageUrl', () => {
  const thumb = 'data:image/jpeg;base64,dGVzdA==';
  const groups = activeGroupsFromSources(STORY, QUESTS, new Map([['m1', thumb]]));
  const group = groups.find(item => item.id === 'g1');
  assert.equal(group.missionThumb, thumb);
  assert.equal(group.imageUrl, undefined);
  const withoutThumb = buildDashboardSummary({ story: STORY, quests: QUESTS, agenda: AGENDA });
  assert.equal(isUsableSummary(withoutThumb), true);
  assert.equal(withoutThumb.groups.find(item => item.id === 'g1').missionThumb, undefined);
});

test('résumé v2 : les séances sont compactes et récupèrent les participants du groupe', () => {
  assert.deepEqual(compactDashboardSessions(AGENDA, QUESTS), [
    { key: 'g1|2026-10-09|s|0', date: '2026-10-09', slot: 's', questId: 'g1', participantUids: ['u1'] },
    { key: 'g1|2026-10-17|a|1', date: '2026-10-17', slot: 'a', questId: 'g1', participantUids: ['u1'] },
  ]);
});

test('résumé v2 : document complet, compact et Firestore-compatible', () => {
  const summary = buildDashboardSummary({ story: STORY, quests: QUESTS, agenda: AGENDA });
  assert.equal(summary.v, DASHBOARD_SUMMARY_VERSION);
  assert.equal(isUsableSummary(summary), true);
  assert.equal(isUsableSummary({ ...summary, v: 1 }), false);
  assert.equal(isUsableSummary({ v: 2, groups: [] }), false);
  assert.doesNotMatch(JSON.stringify(summary), /data:image|achievements|collection/);
  assert.ok(JSON.stringify(summary).length < 2000);
});

test('résumé v2 : une source arrivée plus tard conserve la partie déjà stockée', () => {
  const stored = buildDashboardSummary({ story: STORY, quests: QUESTS, agenda: AGENDA });
  const agendaOnly = buildDashboardSummary({ agenda: { sessions: [] } }, stored);
  assert.deepEqual(agendaOnly.groups, stored.groups);
  assert.deepEqual(agendaOnly.sessions, []);
  const groupsOnly = buildDashboardSummary({ story: STORY, quests: QUESTS }, stored);
  assert.deepEqual(groupsOnly.sessions, stored.sessions);
});

test('résumé v2 : comparaison stable sans réécriture pour le timestamp', () => {
  const summary = buildDashboardSummary({ story: STORY, quests: QUESTS, agenda: AGENDA });
  assert.equal(sameSummary(summary, { id: 'dashboardSummary', updatedAt: 42, ...summary }), true);
  assert.equal(sameSummary(summary, { ...summary, groups: [] }), false);
});

test('compagnie : une fiche unique, même si deux groupes homonymes partagent un personnage', () => {
  const chars = ['Éléonore', 'Khadoc', 'Gunnar', 'Alya'].map((nom, i) => ({ id: 'c' + i, nom }));
  const team = (id, participants, title = 'Les Loups') => ({ id, title, missionTitle: 'L’Île', participants });
  const groups = [team('a', ['c0', 'c1']), team('b', ['c0', 'c2'], 'les loups'), team('c', [])];
  const sessions = [{ questId: 'b', date: '2026-06-02' }, { questId: 'b', date: '2026-08-03' }];
  const index = companyIndex(chars, groups, sessions, (char, group) => group.participants.includes(char.id));
  assert.equal(index.members.size, 4);
  assert.deepEqual(index.free, [chars[3]]);
  assert.deepEqual(index.members.get('c0').map(t => t.group.id), ['b', 'a']);
  assert.equal(index.teams[0].session, sessions[0]);
  assert.match(index.teams[0].label, /Gunnar/);
  assert.match(index.teams[1].label, /Khadoc/);
  assert.deepEqual(index.teams[2].chars, []);
  assert.equal(groups[0].title, 'Les Loups');
  const row = { char: chars[0], owner: 'Léa', teams: index.members.get('c0') };
  assert.ok(companyMatches(row, 'ELEO lea ile'));
  assert.ok(!companyMatches(row, 'Gunnar'));
  assert.ok(!companyMatches({ ...row, teams: [] }, 'Loups'));
});

test('compagnie : les libellés de groupes identiques restent distincts et stables après une replanification', () => {
  const chars = [{ id:'c1', nom:'Katara' }];
  const groups = ['b', 'a', 'c', 'd'].map(id => ({ id, title:'Brume', missionTitle:'Le pont' }));
  const labels = questId => {
    const index = companyIndex(chars, groups, [{ questId, date:'2026-09-11' }], (_, group) => ['b', 'c'].includes(group.id));
    return Object.fromEntries(index.teams.map(t => [t.group.id, t.label]));
  };
  assert.deepEqual(labels('a'), labels('c'));
  assert.equal(new Set(Object.values(labels('d'))).size, groups.length);
  assert.ok(groups.every(group => group.title === 'Brume'));
});

test('accueil de campagne : séance, calendrier et panneaux dédiés à chaque rôle', () => {
  const pages = read('assets/js/features/pages.js');
  const css = read('assets/css/dashboard.css');
  const desk = read('assets/js/features/campaign-desk.js');
  const dashboard = pages.match(/async dashboard\(\) \{([\s\S]*?)\n  \},\n\n  \/\/ ─── CHARACTERS/)?.[1] || '';
  for (const label of ['La compagnie', 'Groupes de mission', 'Mur du Bastion']) assert.match(dashboard, new RegExp(label));
  for (const label of ['Prochaine séance', 'Préparation', 'Vue joueur', 'Point de reprise']) assert.match(desk, new RegExp(label));
  assert.match(dashboard, /desk\.render\(/);
  assert.doesNotMatch(dashboard, /body\s*\+=/);
  assert.match(dashboard, /compagnie: \(\) => gmRosterSection\(groupList\)/);
  assert.match(desk, /if \(self\(\)\) tabs\.push\(\['compagnie'/);
  assert.match(desk, /section \? panels\[section\]\(\) : team\(\)/);
  assert.match(desk, /campaignCalendar\(c\.sessions/);
  assert.match(dashboard, /dash-roster-view/);
  assert.match(dashboard, /id="db-roster-body"/);
  assert.match(dashboard, /companyIndex\(allChars, groupList, sessions\(\), charInGroup\)/);
  assert.match(dashboard, /_dashRosterScope/);
  assert.match(dashboard, /characterPortraitContent\(portraitEntity\(char\)/);
  assert.match(dashboard, /calcPalier\(level\)/);
  assert.match(dashboard, /groupJoined\(group\)/);
  assert.match(dashboard, /anciens résumés peuvent ne pas contenir participantUids/);
  assert.match(css, /grid-template-areas:"hub hub" "hero calendar" "work notebook"/);
  assert.match(css, /\.db-company\.with-directory\s*\{[^}]*var\(--directory\) minmax\(0,1fr\)/);
  assert.match(css, /\.db-roster-table th\s*\{[^}]*position:sticky/);
  assert.match(css, /\.cp-hero\s*\{[^}]*background:\s*linear-gradient/);
  assert.match(css, /@container \(max-width:900px\)/);
  assert.match(css, /\.db :where\(button\)\{[^}]*background:none;border:0[^}]*text-align:left/);
  assert.match(css, /prefers-reduced-motion:reduce/);
});

test('dashboard v4 : aucune lecture lourde ni repli complet côté joueur', () => {
  const pages = read('assets/js/features/pages.js');
  const dashboard = pages.match(/async dashboard\(\) \{([\s\S]*?)\n  \},\n\n  \/\/ ─── CHARACTERS/)?.[1] || '';
  assert.doesNotMatch(dashboard, /loadStats|availabilities|bastion['"],\s*['"]main|achievements|collection|dash-bastion-wall-legacy|session-center/);
  assert.match(dashboard, /watchDoc\('dash-summary', 'settings', 'dashboardSummary'/);
  assert.match(dashboard, /if \(STATE\.isAdmin\) \{[\s\S]*watch\('dash-story'[\s\S]*subscribeActiveQuests\([\s\S]*watchDoc\('dash-agenda'/);
  assert.doesNotMatch(dashboard, /watch\('dash-quests'/);
});

test('mainteneur v2 : story et quests restent passifs, agenda est un document compact', () => {
  const maintainer = read('assets/js/features/dashboard-summary-maintainer.js');
  assert.match(maintainer, /const SOURCES = \['story', 'quests'\]/);
  assert.match(maintainer, /getCachedCollection\(col\) !== null\) _observe\(col\)/);
  assert.doesNotMatch(maintainer, /loadCollection\(/);
  assert.match(maintainer, /subscribeDoc\('agenda_session', 'next'/);
  assert.match(maintainer, /Array\.isArray\(next\.groups\)[\s\S]*Array\.isArray\(next\.sessions\)/);
  assert.match(maintainer, /canvas\.width = 48[\s\S]*canvas\.height = 36/);
  assert.match(maintainer, /toDataURL\('image\/jpeg', \.6\)/);
  assert.match(maintainer, /_imageFingerprint/);
  assert.match(maintainer, /quest\.statut \|\| 'active'/);
  assert.match(maintainer, /generation !== _thumbGeneration/);
  assert.match(maintainer, /setTimeout\(\(\) => finish\(''\), 5000\)/);
});
