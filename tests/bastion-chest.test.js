import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { bastionChestDocumentItem, bastionDepositGroups, planBastionDeposit } from '../assets/js/shared/bastion-chest.js';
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
  // Le catalogue fait foi : contenu retiré depuis l'achat → pas de lecture.
  assert.equal(await load({ itemId: 'livre', nom: 'Livre', hasReadableContent: true }, { id: 'livre', hasReadableContent: false }), null);
  assert.deepEqual(reads, [['shopContent', 'livre']]);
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

test('Ma besace dépose la ligne exacte sans modale, clics rapprochés en une transaction', async () => {
  const source = await readFile(new URL('../assets/js/features/bastion.js', import.meta.url), 'utf8');
  const start = source.indexOf('const BAG_DEPOSIT_BURST_MS');
  const end = source.indexOf('async function _bastionDoWithdraw', start);
  const timers = new Map();
  let timerId = 0;
  const runTimers = () => { for (const [id, fn] of [...timers]) { timers.delete(id); fn(); } };
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const factory = new Function('STORE', 'STATE', '_bastionScopeChar', '_bastionDepositItem', '_bsGetTab', '_renderPage',
    '_bastionCapacity', '_bastionInvCount', 'setTimeout', 'clearTimeout',
    `${source.slice(start, end)}\nreturn _bastionDepositFromBag;`);
  const groups = bastionDepositGroups({ ...actor, equipement: {} });
  const potionKey = groups.find(group => group.item === potion).key;
  const store = { bastionId: 'chest', bastion: {}, bagDeposit: { bastionId: 'chest', charId: actor.id, groups } };
  const calls = [];
  const click = factory(store, { adventure: { id: 'adv' }, currentPage: 'bastion' }, () => actor,
    async (char, key, amount, success) => { calls.push([char.id, key, amount]); success(); }, () => 'coffre', () => {},
    () => 10, () => 0, fn => { timers.set(++timerId, fn); return timerId; }, id => { timers.delete(id); });
  const button = index => ({ isConnected: true, textContent: 'Déposer', dataset: { index: String(groups.findIndex(group => group.item === index)) } });

  // Ligne d'une seule unité : envoi immédiat.
  const single = button(improved);
  click(single);
  await settle();
  assert.deepEqual(calls, [[actor.id, groups.find(group => group.item === improved).key, 1]]);
  assert.equal(single.disabled, false);
  assert.equal(single.textContent, 'Déposer');

  // Deux clics rapprochés sur ×2 : une seule transaction de 2 unités.
  const pair = button(potion);
  click(pair);
  assert.equal(pair.textContent, 'Déposer ×1');
  assert.equal(calls.length, 1);
  click(pair);
  await settle();
  assert.deepEqual(calls.at(-1), [actor.id, potionKey, 2]);

  // Un clic puis l'attente : 1 unité.
  click(pair);
  runTimers();
  await settle();
  assert.deepEqual(calls.at(-1), [actor.id, potionKey, 1]);
  assert.equal(calls.length, 3);

  // Bastion changé pendant l'attente : rien n'est déposé.
  click(pair);
  store.bastionId = 'different';
  runTimers();
  await settle();
  assert.equal(calls.length, 3);
  click(pair);
  assert.equal(timers.size, 0);
  assert.match(source, /data-action="_bastionDepositFromBag" data-index=/);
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
