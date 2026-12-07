import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { bastionDepositGroups, planBastionDeposit } from '../assets/js/shared/bastion-chest.js';

const potion = { itemId: 'potion', nom: 'Potion', qte: '1' };
const ring = { itemId: 'ring', nom: 'Anneau', template: 'bijou', slotBijou: 'Anneau', qte: 1 };
const improved = { ...ring, upgrades: { statBonus: { fo: 1 } } };
const actor = { id: 'hero', uid: 'player', nom: 'Aria', inventaire: [potion, ring, potion, improved], equipement: { Anneau: { ...ring, sourceInvIndex: 1 } } };
const previous = { id: 'past', nom: 'Lanterne', quantite: 1 };
const bastion = { coffre: [previous], historique: [{ type: 'old', msg: 'Ancien' }], semaine: 2, nom: 'Le Bastion' };
const plan = ({ character = actor, key = bastionDepositGroups(character)[0].key, amount = 2, available = 3 } = {}) =>
  planBastionDeposit({ bastion, character, key, amount, available, actorUid: 'player', id: 'depot', now: 1 });

test('coffre : retire des unités identiques, distingue les améliorations et conserve l’équipement', () => {
  const groups = bastionDepositGroups(actor);
  assert.deepEqual(groups.map(g => g.indices), [[0, 2], [3]], 'l’anneau équipé est exclu');
  const result = plan();
  assert.deepEqual(result.character.inventaire, [ring, improved]);
  assert.equal(result.character.equipement.Anneau.sourceInvIndex, 0);
  assert.equal(result.character.inventoryHistory[0].type, 'send');
  assert.deepEqual(result.bastionPatch.coffre, [previous, {
    id: 'depot', nom: 'Potion', emoji: '📦', quantite: 2, source: '🎒 Aria', weekAdded: 2, originalItem: { ...potion, qte: 1 },
  }]);
  assert.equal(result.bastionPatch.historique[0].transferId, 'depot');
  assert.deepEqual(result.bastionPatch.lastItemDeposit, { id: 'depot', uid: 'player', charId: 'hero', sourceIndex: 0, amount: 2 });
  assert.equal(actor.inventaire.length, 4);
  assert.equal(bastion.coffre.length, 1);
  const sameName = bastionDepositGroups({ ...actor, equipement: {} }).filter(g => g.item.nom === 'Anneau');
  assert.equal(sameName.length, 2);
});

test('coffre : dépôt partiel/total d’une pile, refus si le coffre ou l’inventaire est insuffisant', () => {
  const character = { ...actor, inventaire: [{ ...potion, qte: '5' }], equipement: {} };
  const partial = plan({ character, amount: 2 });
  assert.deepEqual(partial.character.inventaire, [{ ...potion, qte: 3 }]);
  assert.deepEqual(plan({ character, amount: 5, available: 5 }).character.inventaire, []);
  assert.throws(() => plan({ character, amount: 3, available: 2 }), /place/);
  assert.throws(() => plan({ character, amount: 2.5 }), /Quantité/);
  assert.throws(() => plan({ character, amount: 6 }), /Quantité/);
});

test('Bastion : le dépôt joueur lie coffre et inventaire sans ouvrir les retraits', async () => {
  const source = await readFile(new URL('../assets/js/features/bastion.js', import.meta.url), 'utf8');
  const rules = await readFile(new URL('../docs/firestore-rules.md', import.meta.url), 'utf8');
  assert.match(source, /canDepositItems \? `<button[^>]*_bastionOpenDeposit/);
  assert.match(source, /!canControlCharacter\(char\) \|\| \(!deposit && !STATE\.isAdmin\)/);
  assert.match(source, /runDocsTransaction\(\[\s*\{ col: 'bastion', id: bastionId \}, \{ col: 'characters', id: char\.id \}/);
  assert.match(rules, /canUseBastion\(adventureId, id\) && bastionItemDepositAllowed/);
  assert.match(rules, /bastionItemDepositContentAllowed\(get\(charPath\)\.data, getAfter\(charPath\)\.data/);
  assert.match(rules, /nextChest == chest\.concat\(\[entry\]\)/);
});
