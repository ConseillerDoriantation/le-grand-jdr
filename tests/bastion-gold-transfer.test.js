import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const readBastion = () => readFile(new URL('../assets/js/features/bastion.js', import.meta.url), 'utf8');
const readRules = () => readFile(new URL('../docs/firestore-rules.md', import.meta.url), 'utf8');

test('le transfert d or du Bastion modifie le trésor et le personnage dans une transaction unique', async () => {
  const source = await readBastion();
  const transfer = source.match(/async function _bastionDoTransfer[\s\S]*?\n\}/)?.[0] || '';
  assert.match(source, /import \{[^}]*\brunDocsTransaction\b[^}]*\} from '\.\.\/data\/firestore-transactions\.js'/);
  assert.match(transfer, /runDocsTransaction\(\[/);
  assert.match(transfer, /\{ col: 'bastion', id: bastionId \}/);
  assert.match(transfer, /\{ col: 'characters', id: char\.id \}/);
  assert.match(transfer, /data: \{ or: nextBastionGold, historique, lastGoldTransfer: transfer \}/);
  assert.match(transfer, /data: \{ compte: nextCompte, bastionGoldTransfer: transfer \}/);
  assert.doesNotMatch(transfer, /await useGold\(/);
  assert.doesNotMatch(transfer, /await _save\(/);
});

test('les doubles validations sont bloquées pendant le transfert', async () => {
  const source = await readBastion();
  assert.match(source, /transferInProgress: false/);
  assert.match(source, /if \(STORE\.transferInProgress\) return/);
  assert.match(source, /finally \{[\s\S]*STORE\.transferInProgress = false/);
});

test('rejeu : un transfert d or déjà appliqué (ACK perdu) ne re-débite pas', async () => {
  const source = await readBastion();
  const transfer = source.match(/async function _bastionDoTransfer[\s\S]*?\n\}/)?.[0] || '';
  // Même garde que le coffre d'objets : le marqueur/historique porte le transferId
  // après le 1er commit, donc un rejeu SDK n'applique pas le delta une 2e fois.
  assert.match(source, /import \{[^}]*\bbastionTransferApplied\b[^}]*\} from '\.\.\/shared\/bastion-chest\.js'/);
  assert.match(transfer, /if \(bastionTransferApplied\(freshBastion, transferId\)\)/);
  assert.match(transfer, /writes: \[\]/); // rejeu détecté = aucune écriture d'or
});

test('les règles n autorisent un transfert joueur que si les deux documents concordent', async () => {
  const rules = await readRules();
  assert.match(rules, /function bastionGoldTransferAllowed\(adventureId, bastionId, before, after\)/);
  assert.match(rules, /getAfter\(charPath\)\.data\.get\('bastionGoldTransfer'/);
  assert.match(rules, /affectedKeys\(\)\.hasOnly\(\['or', 'historique', 'lastGoldTransfer'\]\)/);
  assert.match(rules, /allow update:[\s\S]*canUseBastion\(adventureId, id\) && bastionGoldTransferAllowed\(adventureId, id, resource\.data, request\.resource\.data\)/);
});
