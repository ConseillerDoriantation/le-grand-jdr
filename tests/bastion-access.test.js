import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  accessibleBastions, bastionAccessMap, bastionDirectoryEntries, bastionInvestmentScope, selectBastion,
} from '../assets/js/shared/bastion-access.js';

const directory = { entries: [
  { id: 'main', name: 'Château', open: true, members: [] },
  { id: 'nord', name: 'Le Fort', open: false, members: ['lea', 'lea'] },
  { id: 'sud', name: 'La Tour', open: false, members: ['milo'] },
] };
const ids = entries => entries.map(entry => entry.id);

test('sans configuration, le Bastion et les cotisations historiques restent inchangés', () => {
  assert.deepEqual(ids(accessibleBastions(null, 'lea')), ['main']);
  assert.deepEqual(bastionInvestmentScope('main'), { col: 'bastionInvestments', prefix: '', fields: {} });
});

test('joueur : priorité au Bastion assigné, sauf choix volontaire toujours accessible', () => {
  const entries = accessibleBastions(directory, 'lea');
  assert.deepEqual(ids(entries), ['main', 'nord']);
  assert.equal(selectBastion(entries, 'lea'), 'nord');
  assert.equal(selectBastion(entries, 'lea', 'main'), 'main');
  assert.equal(selectBastion(entries, 'lea', 'sud'), 'nord');
  assert.deepEqual(ids(accessibleBastions(directory, 'milo')), ['main', 'sud']);
});

test('révoquer un accès ignore une préférence obsolète et peut laisser un joueur sans Bastion', () => {
  const next = { entries: directory.entries.map(entry => entry.id === 'main' ? { ...entry, open: false, members: ['milo'] } : entry) };
  assert.deepEqual(ids(accessibleBastions(next, 'lea')), ['nord']);
  assert.equal(selectBastion(accessibleBastions(next, 'lea'), 'lea', 'main'), 'nord');
  assert.equal(selectBastion(accessibleBastions(next, 'sans-affectation'), 'sans-affectation', 'main'), '');
  assert.deepEqual(ids(accessibleBastions(next, 'mj', true)), ['main', 'nord', 'sud']);
});

test('les UID sont dédupliqués et deux Bastions ne partagent pas le même document de cotisation', () => {
  assert.deepEqual(bastionAccessMap(bastionDirectoryEntries(directory)).nord, { open: false, members: ['lea'] });
  assert.deepEqual(bastionInvestmentScope('nord'), { col: 'bastionScopedInvestments', prefix: 'nord__', fields: { bastionId: 'nord' } });
  assert.notEqual(bastionInvestmentScope('nord').prefix, bastionInvestmentScope('sud').prefix);
});

test('la création lie les accès et le Bastion dans une transaction, les sauvegardes incluent les cotisations', () => {
  const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
  const ui = read('../assets/js/features/bastion.js');
  const data = read('../assets/js/data/firestore.js');
  assert.match(ui, /runDocsTransaction\(\[BASTION_DIRECTORY\]/);
  assert.match(ui, /writes: \[\{ \.\.\.BASTION_DIRECTORY, data, op: 'set' \}, \.\.\.writes\]/);
  assert.match(data, /'bastion', 'bastionDirectory', 'bastionInvestments', 'bastionScopedInvestments'/);
});
