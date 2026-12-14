import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileHitRecords, statsBalance, statsInsights, statsRecords, statsSessionTotal, statsSpotlight, suggestStatsSessionLink, withIds } from '../assets/js/shared/stats-insights.js';
import { topStatTies } from '../assets/js/shared/stats-analysis.js';

const row = (id, combat = {}, extra = {}) => ({ id, name: id, combat, sRolls: extra.sRolls || 0, sCrits: extra.sCrits || 0, actionAverages: extra.actionAverages || {} });

test('les calculs v2 travaillent uniquement sur les lignes déjà chargées', () => {
  const sessions = [
    { key: 's1', rows: [row('a', { dmgDealt: 20, dmgTaken: 10, kosDealt: 1, biggestHit: 12 }, { sRolls: 2 })] },
    { key: 's2', rows: [row('a', { dmgDealt: 30, dmgTaken: 15, heal: 8 }, { sRolls: 3 }), row('b', { dmgDealt: 10, kosTaken: 1 })] },
  ];
  assert.equal(statsSessionTotal(sessions[1].rows).dmg, 40);
  assert.equal(statsBalance(sessions[1], sessions).ratio, 40 / 15);
  assert.equal(statsRecords(sessions).find(item => item.id === 'big-hit').value, 12);
  assert.equal(statsSpotlight(sessions[1].rows)[0].id, 'a');
  const filtered = withIds(sessions, new Set(['b']));
  assert.equal(filtered.length,1);
  assert.equal(filtered[0].key,'s2');
  assert.equal(filtered[0].total.dmg,10);
  assert.equal(sessions[1].rows.length,2);
  assert.ok(Array.isArray(statsInsights(sessions)));
});

test('la suggestion de lien privilégie le groupe des participants puis sa dernière mission', () => {
  const current = { key: 's3', rows: [row('a'), row('b')] };
  const groups = [{ id: 'g1', participants: [{ charId: 'a' }, { charId: 'b' }] }, { id: 'g2', participants: [{ charId: 'c' }] }];
  const suggestion = suggestStatsSessionLink(current, groups, [{ key: 's1', groupId: 'g1', missionId: 'm1' }, { key: 's2', groupId: 'g1', missionId: 'm2' }, current]);
  assert.deepEqual(suggestion, { groupId: 'g1', missionId: 'm2' });
});

const strike = (name, biggestHit, dmgDealt = 50) => row(name, { biggestHit, dmgDealt });
const firstHit = (sessions, summary) => {
  const rows = reconcileHitRecords(summary, sessions.map(session => session.rows));
  const award = topStatTies(rows, r => r.combat.biggestHit);
  const record = statsRecords(sessions, award).find(r => r.id === 'big-hit');
  assert.deepEqual(record?.holders.map(h => h.row.id) || [], award.winners.map(r => r.id));
  assert.equal(record?.value || 0, award.value);
  return record;
};

test('Plus gros coup : la séance prévaut sur un ancien maximum global trop petit ou trop grand', () => {
  const sessions = [
    { key:'b', rows:[strike('Jader',23), strike('Eryndor',34)] },
    { key:'a', rows:[strike('Jader',29), strike('Eryndor',22)] },
  ];
  for (const oldMax of [29, 48]) {
    const record = firstHit(sessions, [strike('Jader',oldMax,100), strike('Eryndor',22,100)]);
    assert.equal(record.value,34);
    assert.equal(record.row.id,'Eryndor');
    assert.equal(record.session.key,'b');
  }
  assert.equal(firstHit([sessions[1]],sessions[1].rows).row.id,'Jader');
  assert.equal(firstHit([],[]),undefined);
});

test('Plus gros coup : ex æquo avec une date par personnage, sans inventer de séance pour un ancien record', () => {
  const sessions = [
    { key:'b', rows:[strike('Eryndor',29), strike('Jader',12)] },
    { key:'a', rows:[strike('Jader',29), strike('Eryndor',29)] },
  ];
  const record = firstHit(sessions, [strike('Jader',29,100), strike('Eryndor',29,100), strike('Willow',29)]);
  assert.deepEqual(record.holders.map(h => h.session?.key), ['a','b',undefined]);
  const missing = firstHit(sessions, [strike('Eryndor',42,155)]);
  assert.equal(missing.value,42);
  assert.equal(missing.session,null);
  assert.equal(firstHit(sessions, [strike('Eryndor',42,111)]).value,29);
});

test('on ne cumule pas les séances non détaillées pour justifier un record impossible', () => {
  const sessions = [
    { key:'s1', rows:[strike('A',16,20)] },
    { key:'s2', rows:[strike('A',0,20)] },
    { key:'s3', rows:[strike('A',0,20)] },
  ];
  assert.equal(firstHit(sessions,[strike('A',35,60)]).value,16);
  const old = firstHit(sessions,[strike('A',18,60)]);
  assert.equal(old.value,18);
  assert.equal(old.session,null);
});
