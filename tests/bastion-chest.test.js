import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { bastionChestDocumentItem, bastionChestTemplate, bastionTransferApplied, bastionDepositGroups, planBastionDeposit, planBastionWithdraw } from '../assets/js/shared/bastion-chest.js';
import { getInventoryReadableDocument } from '../assets/js/shared/inventory-utils.js';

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

test('coffre : le lecteur retrouve le document du catalogue ou le texte déposé avec l’objet', async () => {
  const source = await readFile(new URL('../assets/js/shared/item-document-reader.js', import.meta.url), 'utf8');
  const start = source.indexOf('async function loadItemDocument');
  const end = source.indexOf('export function openItemDocumentReader', start);
  const factory = new Function('getInventoryReadableDocument', 'getDocDataSilent', `${source.slice(start, end)}\nreturn loadItemDocument;`);
  const reads = [];
  const load = factory(getInventoryReadableDocument, async (...path) => {
    reads.push(path);
    return { title: 'Traité', html: '<p>Version du catalogue</p>' };
  });
  const chest = { id: 'ligne-du-coffre', nom: 'Livre', originalItem: { itemId: 'livre', hasReadableContent: true } };
  assert.deepEqual(await load(bastionChestDocumentItem(chest)), { title: 'Traité', html: '<p>Version du catalogue</p>' });
  const legacy = { id: 'ancien', originalItem: { nom: 'Lettre', readableContent: '<p>Texte local</p>' } };
  assert.deepEqual(await load(bastionChestDocumentItem(legacy)), { title: 'Lettre', html: '<p>Texte local</p>' });
  assert.equal(await load(bastionChestDocumentItem({ id: 'non-lisible', nom: 'Lanterne' })), null);
  assert.deepEqual(reads, [['shopContent', 'livre']]);
  // Sans drapeau : texte dans l'objet ou le catalogue, aucune lecture facturée.
  const inline = { itemId: 'lettre', nom: 'Lettre', readableContent: '<p>Texte local</p>' };
  assert.deepEqual(await load(inline, { id: 'lettre', readableContent: '<p>Catalogue</p>' }), { title: 'Lettre', html: '<p>Catalogue</p>' });
  assert.deepEqual(await load(inline), { title: 'Lettre', html: '<p>Texte local</p>' });
  assert.deepEqual(reads, [['shopContent', 'livre']]);
  // Repli : l'objet annonce un texte que le catalogue ne fournit pas → lecture.
  assert.deepEqual(await load({ itemId: 'livre', nom: 'Livre', hasReadableContent: true }, { id: 'livre', hasReadableContent: false }),
    { title: 'Traité', html: '<p>Version du catalogue</p>' });
  assert.deepEqual(reads, [['shopContent', 'livre'], ['shopContent', 'livre']]);
  assert.equal(bastionChestDocumentItem({ id: 'ligne', shopItemId: 'ancien-livre' }).itemId, 'ancien-livre');
});

test('coffre : la lecture s’ouvre pour un joueur et ne s’ouvre pas si l’objet a quitté le coffre', async () => {
  const source = await readFile(new URL('../assets/js/features/bastion.js', import.meta.url), 'utf8');
  const start = source.indexOf('let _chestReaderRequest');
  const end = source.indexOf('function _renderCoffre(', start);
  const factory = new Function('STORE', 'STATE', '_bsGetTab', 'bastionChestDocumentItem', '_findShopItem', 'loadItemDocument',
    'openItemDocumentReader', 'showNotif', `${source.slice(start, end)}\nreturn _bastionReadChestItem;`);
  const entry = { id: 'deposited', nom: 'Lettre', originalItem: { readableContent: '<p>Bonjour</p>' } };
  const store = { bastionId: 'chest', bastion: { nom: 'Tour', coffre: [entry] } };
  const open = [], notes = [];
  const read = factory(store, { isAdmin: false, currentPage: 'bastion', adventure: { id: 'adv' } }, () => 'coffre',
    bastionChestDocumentItem, () => null, async item => ({ title: item.nom, html: item.readableContent }),
    opts => open.push(opts), message => notes.push(message));
  await read('deposited');
  assert.equal(open[0].content.html, '<p>Bonjour</p>');
  assert.equal(open[0].returnLabel, 'Retour au coffre');
  const pending = read('deposited');
  store.bastion.coffre = [];
  await pending;
  assert.equal(open.length, 1);
  assert.match(notes[0], /plus dans le coffre/);
});

test('Ma besace : « Déposer » demande confirmation, puis dépose la quantité choisie vers le Bastion d’origine', async () => {
  const source = await readFile(new URL('../assets/js/features/bastion.js', import.meta.url), 'utf8');
  const start = source.indexOf('function _bastionDepositFromBag');
  const end = source.indexOf('async function _bastionDoWithdraw', start);
  const factory = new Function('STORE', 'STATE', '_bastionScopeChar', '_bastionDepositItem', '_bsGetTab', '_renderPage',
    '_bastionCapacity', '_bastionInvCount', 'showNotif', 'openModal', 'closeModal', '_esc', 'document', '_itemThumb', '_findShopItem',
    `${source.slice(start, end)}\nreturn { click: _bastionDepositFromBag, confirm: _bastionConfirmBagDeposit, max: _bastionBagDepositMax };`);
  const groups = bastionDepositGroups({ ...actor, equipement: {} });
  const potionIndex = groups.findIndex(group => group.item === potion);
  const store = { bastionId: 'chest', bastion: { nom: 'Tour' }, bagDeposit: { bastionId: 'chest', charId: actor.id, groups } };
  const state = { adventure: { id: 'adv' }, currentPage: 'bastion' };
  const calls = [], notes = [], modals = [];
  let closed = 0, status, room = 10;
  const input = { value: '1' };
  const { click, confirm, max } = factory(store, state, () => actor,
    async (char, key, amount, success, options) => { calls.push([char.id, key, amount, options]); success(); return status; },
    () => 'coffre', () => {}, () => room, () => 0, message => notes.push(message),
    (title, body) => modals.push(body), () => { closed++; }, value => String(value),
    { getElementById: id => id === 'bas-bag-qte' && modals.at(-1)?.includes('bas-bag-qte') ? input : null }, () => '', () => null);
  const button = index => ({ isConnected: true, disabled: false, dataset: { index: String(index) } });

  // Le clic n'envoie rien : il ouvre la confirmation avec le choix de quantité.
  click(button(potionIndex));
  assert.equal(calls.length, 0);
  assert.match(modals[0], /bas-bag-qte/);
  assert.match(modals[0], /_bastionConfirmBagDeposit/);
  max();
  assert.equal(input.value, 2);

  // Bastion changé pendant que la modale est ouverte : le dépôt vise celui d'origine.
  store.bastionId = 'different';
  await confirm(button(0));
  assert.deepEqual(calls, [[actor.id, groups[potionIndex].key, 2, { upTo: true, bastionId: 'chest' }]]);
  assert.equal(closed, 1);
  assert.equal(store.bagConfirm, null);

  // Une seule unité : pas de champ quantité, confirmation directe d'une unité.
  store.bastionId = 'chest';
  const single = groups.findIndex(group => group.item === improved);
  click(button(single));
  assert.doesNotMatch(modals.at(-1), /bas-bag-qte/);
  await confirm(button(0));
  assert.deepEqual(calls.at(-1).slice(0, 3), [actor.id, groups[single].key, 1]);

  // Quantité hors bornes : refus, rien n'est envoyé.
  click(button(potionIndex));
  input.value = '3';
  await confirm(button(0));
  assert.equal(calls.length, 2);
  assert.match(notes.at(-1), /entre 1 et 2/);

  // Un autre transfert occupe le coffre : le joueur est prévenu.
  input.value = '1';
  status = 'busy';
  await confirm(button(0));
  assert.match(notes.at(-1), /autre transfert/);

  // Coffre plein : pas de modale.
  room = 0;
  click(button(potionIndex));
  assert.equal(modals.length, 3);
  assert.match(notes.at(-1), /Coffre plein/);
  assert.match(source, /data-action="_bastionDepositFromBag" data-index=/);
});

test('Ma besace : la quantité groupée est ramenée dans la transaction à ce qui tient encore', async () => {
  const source = await readFile(new URL('../assets/js/features/bastion.js', import.meta.url), 'utf8').then(text => text.replace(/\r\n/g, '\n'));
  assert.match(source, /if \(upTo\) \{\n\s*const group = bastionDepositGroups\(freshChar\)\.find\(entry => entry\.key === groupKey\);\n\s*if \(group\) qty = Math\.min\(qty, group\.totalQte\);\n\s*if \(available >= 1\) qty = Math\.min\(qty, available\);/);
  const key = bastionDepositGroups(actor)[0].key;
  const result = planBastionDeposit({ bastion, character: actor, key, amount: Math.min(2, 1), available: 1, actorUid: 'player', id: 'd', now: 1 });
  assert.match(result.message, /^1 × Potion/);
});

test('coffre : retrait partiel ou total d’une ligne vers la fiche, avec marqueur pour les règles', () => {
  const potionLine = { id: 'p', nom: 'Potion', emoji: '🧪', quantite: 3, source: '🎒 Aria', weekAdded: 1, originalItem: { ...potion, qte: 1 } };
  const legacy = { id: 'l', nom: 'Lanterne', quantite: 1 };
  const chestBastion = { ...bastion, coffre: [previous, potionLine, legacy] };
  const withdraw = (entryId, amount) => planBastionWithdraw({ bastion: chestBastion, character: actor, entryId, amount, actorUid: 'player', id: 'retrait', now: 1 });

  const partial = withdraw('p', 2);
  assert.deepEqual(partial.bastionPatch.coffre, [previous, { ...potionLine, quantite: 1 }, legacy]);
  assert.deepEqual(partial.character.inventaire, [...actor.inventaire, { ...potion, qte: 1 }, { ...potion, qte: 1 }]);
  assert.deepEqual(partial.bastionPatch.lastItemWithdraw, { id: 'retrait', uid: 'player', charId: 'hero', entryId: 'p', chestIndex: 1, amount: 2 });
  assert.equal(partial.bastionPatch.historique[0].type, 'retrait_item');
  assert.equal(partial.bastionPatch.historique[0].transferId, 'retrait');
  assert.equal(partial.character.inventoryHistory[0].type, 'receive');
  assert.match(partial.message, /^2 × Potion/);

  const total = withdraw('l', 1);
  assert.deepEqual(total.bastionPatch.coffre, [previous, potionLine]);
  assert.deepEqual(total.character.inventaire.at(-1), { nom: 'Lanterne', icone: '📦', qte: 1 });
  assert.deepEqual(bastionChestTemplate(legacy), { nom: 'Lanterne', icone: '📦', qte: 1 });
  assert.equal(chestBastion.coffre.length, 3, 'le coffre lu n’est pas muté');

  assert.throws(() => withdraw('p', 4), /Quantité/);
  assert.throws(() => withdraw('p', 0), /Quantité/);
  assert.throws(() => withdraw('absent', 1), /Quantité/);
});

test('Bastion : dépôt et retrait joueurs lient coffre et inventaire dans une transaction', async () => {
  const source = await readFile(new URL('../assets/js/features/bastion.js', import.meta.url), 'utf8');
  const rules = await readFile(new URL('../docs/firestore-rules.md', import.meta.url), 'utf8');
  assert.match(source, /canDepositItems \? `<button[^>]*_bastionOpenDeposit/);
  assert.match(source, /const canMoveItems = hasEligibleChar;/);
  assert.match(source, /if \(!bastionId \|\| !canControlCharacter\(char\)\) return;/);
  assert.match(source, /runDocsTransaction\(\[\s*\{ col: 'bastion', id: bastionId \}, \{ col: 'characters', id: char\.id \}/);
  assert.match(rules, /canUseBastion\(adventureId, id\) && bastionItemDepositAllowed/);
  assert.match(rules, /canUseBastion\(adventureId, id\) && bastionItemWithdrawAllowed/);
  assert.match(rules, /bastionItemDepositContentAllowed\(get\(charPath\)\.data, getAfter\(charPath\)\.data/);
  assert.match(rules, /bastionItemWithdrawCreditAllowed\(get\(charPath\)\.data, getAfter\(charPath\)\.data/);
  assert.match(rules, /nextChest == chest\.concat\(\[entry\]\)/);
});

test('transfert déjà appliqué : reconnu par son marqueur ou son historique, jamais sans id', () => {
  const plan = planBastionWithdraw({ bastion: { ...bastion, coffre: [{ id: 'line', nom: 'Potion', quantite: 3 }] }, character: actor, entryId: 'line', amount: 1, actorUid: 'player', id: 'tx1', now: 5 });
  const after = { ...bastion, ...plan.bastionPatch };
  assert.equal(bastionTransferApplied(after, 'tx1'), true, 'rejeu du même retrait');
  assert.equal(bastionTransferApplied(after, 'tx2'), false, 'nouveau transfert');
  assert.equal(bastionTransferApplied({ historique: [{ transferId: 'tx3' }], lastItemDeposit: { id: 'tx4' } }, 'tx3'), true, 'marqueur remplacé, historique encore là');
  assert.equal(bastionTransferApplied({ lastItemDeposit: { id: 'tx4' } }, 'tx4'), true);
  assert.equal(bastionTransferApplied(bastion, ''), false);
  assert.equal(bastionTransferApplied(null, 'tx1'), false);
  assert.equal(bastionTransferApplied({ historique: { 0: { transferId: 'tx1' } } }, 'tx1'), false, 'historique non tableau ignoré');
});
