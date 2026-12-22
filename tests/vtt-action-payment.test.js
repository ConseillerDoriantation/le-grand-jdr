import test from 'node:test';
import assert from 'node:assert/strict';

import { goldPayment, inventoryUse, refundPayment, supplyPayment } from '../assets/js/features/vtt/vtt-action-payment.js';
import { actionResourceCosts } from '../assets/js/features/vtt/vtt-action-cost.js';
import { checkedBatch } from '../assets/js/features/vtt/vtt-patch-batcher.js';
import { ledgerRawBalance } from '../assets/js/shared/ledger-logic.js';

// Toute mutation de l'état local (cache live) lève une TypeError en module strict.
const frozen = list => Object.freeze(list.map(item => Object.freeze(item)));
const potion = (extra = {}) => ({ itemId:'pot', nom:'Potion', consommable:true, actions:[{ id:'soin' }], ...extra });
const drink = { nom:'Boire', _itemAction:{ itemId:'pot', itemNom:'Potion', consommable:true, actionId:'soin' } };
const actor = { actorUid:'u1', actorName:'Table' };

// ── Consommation ─────────────────────────────────────────────────────────────

test('deux potions identiques, dont une en ingrédient : les deux partent, puis reviennent une seule fois', () => {
  const c = { id:'c1', inventaire:frozen([potion(), { nom:'Herbe' }, potion()]), inventoryHistory:frozen([]) };
  const opt = { ...drink, consumable:{ nom:'Potion', itemId:'pot', qty:1, required:true } };
  const undo = {};
  const { patch, label } = supplyPayment(c, opt, actor, undo);

  assert.deepEqual(patch.inventaire, [{ nom:'Herbe' }]);
  assert.equal(label, 'Potion · Potion');
  const [used, ingredient] = patch.inventoryHistory;
  for (const row of [used, ingredient]) {
    assert.equal(row.type, 'consume');
    assert.equal(row.source, 'VTT');
    assert.equal(row.name, 'Potion');
    assert.equal(row.qty, 1);
    assert.equal(row.note, 'Boire');
    assert.equal(row.actorName, 'Table');
  }
  assert.deepEqual(undo.supplies, { charId:'c1', key:used.id });
  assert.deepEqual(used.vttItems, [potion(), potion()], 'les deux exemplaires sont gardés pour l’annulation');
  assert.equal(ingredient.vttItems, undefined);

  const after = { ...c, ...patch };
  const refund = refundPayment(after, undo, actor);
  assert.deepEqual(refund.inventaire, [{ nom:'Herbe' }, potion(), potion()]);
  const [received] = refund.inventoryHistory;
  assert.equal(received.type, 'receive');
  assert.equal(received.qty, 2);
  assert.equal(received.source, 'VTT · annulation');
  assert.equal(received.note, 'Boire');
  const consumed = refund.inventoryHistory.filter(row => row.type === 'consume');
  assert.equal(consumed.length, 2, 'la trace de dépense reste lisible');
  assert.ok(consumed.every(row => !('vttItems' in row)), 'les objets ne sont plus joints : pas de second remboursement');

  assert.equal(refundPayment({ ...after, ...refund }, undo, actor), null, 'rejouer l’annulation ne duplique rien');
});

test('une potion équipée ne sert ni de potion bue ni d’ingrédient', () => {
  const c = {
    id:'c1', inventaire:frozen([potion(), potion()]),
    equipement:{ 'Objet magique':{ ...potion(), sourceInvIndex:0 } },
  };
  const opt = { ...drink, consumable:{ nom:'Potion', itemId:'pot', qty:1, required:true } };
  const plan = inventoryUse(c, opt);
  assert.deepEqual(plan.stock, [1]);
  assert.match(plan.error, /Potion : 0\/1 disponible\(s\) hors équipement/);
  assert.throws(() => supplyPayment(c, opt, actor, {}), /hors équipement/);
});

test('un exemplaire équipé dans un autre build est réservé et suit son nouvel indice', () => {
  const builds = [{ id:'b1' }, { id:'b2', equipement:{ 'Objet magique':{ ...potion({ lot:2 }), sourceInvIndex:0 } } }];
  const only = { id:'c1', activeBuildId:'b1', equipement:{}, inventaire:frozen([potion({ lot:2 })]), builds };
  assert.match(inventoryUse(only, drink).error, /Potion indisponible/);
  assert.throws(() => supplyPayment(only, drink, actor, {}), /indisponible/);

  const c = {
    id:'c1', activeBuildId:'b1', equipement:{}, inventaire:frozen([potion({ lot:1 }), potion({ lot:2 })]),
    builds:[{ id:'b1' }, { id:'b2', equipement:{ 'Objet magique':{ ...potion({ lot:2 }), sourceInvIndex:1 } } }],
  };
  const { patch } = supplyPayment(c, drink, actor, {});
  assert.deepEqual(patch.inventaire, [potion({ lot:2 })], 'la potion bue est celle hors build');
  assert.equal(patch.builds[1].equipement['Objet magique'].sourceInvIndex, 0);
  assert.equal('equipement' in patch.builds[0], false, 'le build actif reste compacté (vit à la racine)');
  assert.equal(c.builds[1].equipement['Objet magique'].sourceInvIndex, 1, 'pas de mutation de la fiche locale');
});

test('un ingrédient porté dans un autre build ne compte pas', () => {
  const c = {
    id:'c1', activeBuildId:'b1', equipement:{}, inventaire:frozen([{ itemId:'pl', nom:'Plume' }]),
    builds:[{ id:'b1' }, { id:'b2', equipement:{ 'Objet magique':{ itemId:'pl', nom:'Plume' } } }],
  };
  const spell = { nom:'Vol', consumable:{ nom:'Plume', itemId:'pl', qty:1, required:true } };
  assert.match(inventoryUse(c, spell).error, /Plume : 0\/1/);
  const optional = { nom:'Vol', consumable:{ nom:'Plume', itemId:'pl', qty:1 } };
  assert.equal(inventoryUse(c, optional).error, undefined);
  assert.equal(supplyPayment(c, optional, actor, {}), undefined, 'facultatif et indisponible : rien n’est retiré');
});

test('un objet non consommable doit être en main dans le build actif et n’est jamais retiré', () => {
  const sword = { itemId:'ep', nom:'Épée', actions:[{ id:'frappe' }] };
  const strike = { _itemAction:{ itemId:'ep', itemNom:'Épée', consommable:false, actionId:'frappe' } };
  const loose = { id:'c1', inventaire:[sword], equipement:{} };
  assert.match(inventoryUse(loose, strike).error, /plus équipé/);
  const elsewhere = { ...loose, activeBuildId:'b1', builds:[{ id:'b1' }, { id:'b2', equipement:{ 'Main principale':{ ...sword, sourceInvIndex:0 } } }] };
  assert.match(inventoryUse(elsewhere, strike).error, /plus équipé/);
  const held = { ...loose, equipement:{ 'Main principale':{ ...sword, sourceInvIndex:0 } } };
  assert.equal(inventoryUse(held, strike).error, undefined);
  assert.equal(supplyPayment(held, strike, actor, {}), undefined);
});

test('seuls le sac et son historique sont écrits pour une fiche sans équipement', () => {
  const c = { id:'c1', hp:12, compte:{ recettes:[], depenses:[] }, inventaire:frozen([potion()]) };
  const { patch } = supplyPayment(c, drink, actor, {});
  assert.deepEqual(Object.keys(patch).sort(), ['inventaire', 'inventoryHistory']);
  assert.equal(supplyPayment({ inventaire:[potion()] }, drink, actor, {}), undefined, 'pas de fiche = pas d’écriture');
});

// ── Tri et annulation ────────────────────────────────────────────────────────

test('l’annulation ajoute les objets au sac actuel sans défaire tri, ventes ni achats', () => {
  const c = { id:'c1', inventaire:frozen([{ nom:'Herbe' }, potion({ lot:'a' }), potion({ lot:'b' })]), inventoryHistory:[] };
  const undo = {};
  const { patch } = supplyPayment(c, drink, actor, undo);
  assert.deepEqual(patch.inventaire, [{ nom:'Herbe' }, potion({ lot:'b' })], 'le premier exemplaire disponible est bu');

  const sold = { id:'s1', type:'sell', name:'Herbe', qty:1 };
  const current = {
    ...c, ...patch,
    inventaire:frozen([potion({ lot:'b' }), { nom:'Corde' }]),
    inventoryHistory:frozen([sold, ...patch.inventoryHistory]),
  };
  const refund = refundPayment(current, undo, actor);
  assert.deepEqual(refund.inventaire, [potion({ lot:'b' }), { nom:'Corde' }, potion({ lot:'a' })]);
  assert.equal(refund.inventoryHistory[0].type, 'receive');
  assert.deepEqual(refund.inventoryHistory[1], sold);
  assert.deepEqual(Object.keys(refund).sort(), ['inventaire', 'inventoryHistory']);
});

// ── Historique borné ─────────────────────────────────────────────────────────

test('l’historique reste plafonné à 100 lignes, les nouvelles en tête', () => {
  const old = frozen(Array.from({ length:100 }, (_, i) => ({ id:`h${i}`, type:'add', name:'X', qty:1, at:i })));
  const c = { id:'c1', inventaire:[potion(), { nom:'Plume' }], inventoryHistory:old };
  const { patch } = supplyPayment(c, { ...drink, consumable:{ nom:'Plume', qty:1 } }, actor);
  assert.equal(patch.inventoryHistory.length, 100);
  assert.deepEqual(patch.inventoryHistory.slice(0, 2).map(row => row.name), ['Potion', 'Plume']);
  assert.equal(patch.inventoryHistory.at(-1).id, 'h97');
  assert.ok(patch.inventoryHistory.every(row => !('vttItems' in row)), 'sans annulation, aucun objet n’est joint');
});

test('au plus 8 dépenses récentes gardent leurs objets ; les plus anciennes restent lisibles mais non annulables', () => {
  const prior = frozen(Array.from({ length:9 }, (_, i) => ({ id:`v${i}`, type:'consume', source:'VTT', name:'Potion', qty:1, vttItems:[potion()] })));
  const c = { id:'c1', inventaire:frozen([potion()]), inventoryHistory:prior };
  const undo = {};
  const { patch } = supplyPayment(c, drink, actor, undo);
  const rows = patch.inventoryHistory;
  assert.deepEqual(rows.filter(row => row.vttItems).map(row => row.id), [undo.supplies.key, 'v0', 'v1', 'v2', 'v3', 'v4', 'v5', 'v6']);
  assert.deepEqual(rows.slice(1).map(row => row.id), prior.map(row => row.id));
  assert.equal(rows.at(-1).type, 'consume');
  assert.ok(prior.every(row => row.vttItems), 'l’historique local n’est pas modifié');

  const after = { ...c, ...patch };
  assert.equal(refundPayment(after, { supplies:{ charId:'c1', key:'v7' } }, actor), null);
  assert.deepEqual(refundPayment(after, { supplies:{ charId:'c1', key:'v6' } }, actor).inventaire, [potion()]);
});

test('un très gros objet reste annulable ; il évince les objets plus anciens', () => {
  const big = potion({ description:'x'.repeat(70000) });
  const prior = frozen([{ id:'v0', type:'consume', source:'VTT', name:'Potion', qty:1, vttItems:[potion()] }]);
  const c = { id:'c1', inventaire:frozen([big]), inventoryHistory:prior };
  const undo = {};
  const { patch } = supplyPayment(c, drink, actor, undo);
  assert.equal(patch.inventoryHistory[0].vttItems.length, 1);
  assert.equal('vttItems' in patch.inventoryHistory[1], false);
  const refund = refundPayment({ ...c, ...patch }, undo, actor);
  assert.equal(refund.inventaire[0].description.length, 70000);
});

// ── Or ──────────────────────────────────────────────────────────────────────

test('l’or de plusieurs coûts est débité en une ligne ; le reste du compte est conservé', () => {
  const costs = actionResourceCosts({ pmCost:3, costRes:'or' }, [
    { resourceType:'or', resourceCost:2 }, { resourceType:'pm', resourceCost:1 },
  ]);
  assert.equal(costs.get('or'), 5);

  const compte = Object.freeze({
    note:'bourse', recettes:frozen([{ date:'01/01/2026', libelle:'Butin', montant:20, ts:1 }]),
    depenses:frozen([{ date:'02/01/2026', libelle:'Auberge', montant:2, ts:2 }]),
  });
  const c = { id:'c1', or:999, compte };
  const undo = {};
  const result = goldPayment(c, costs.get('or'), 'Boule de feu', undo);
  assert.deepEqual(Object.keys(result), ['compte'], 'aucun autre champ de la fiche n’est écrit');
  const next = result.compte;
  assert.equal(next.note, 'bourse');
  assert.deepEqual(next.recettes, compte.recettes);
  assert.deepEqual(next.depenses.slice(0, 1), compte.depenses);
  assert.equal(next.depenses.length, 2);
  const spent = next.depenses[1];
  assert.equal(spent.libelle, 'Sort : Boule de feu');
  assert.equal(spent.montant, 5);
  assert.equal(typeof undo.gold.key, 'string');
  assert.ok(undo.gold.key);
  assert.deepEqual(undo.gold, { charId:'c1', key:spent.vttCost, amount:5 });
  assert.equal(ledgerRawBalance(next), 13);

  assert.equal('vttCost' in goldPayment(c, 5, 'Boule de feu').compte.depenses[1], false, 'sans annulation, pas de clé');
});

test('le remboursement d’or retire seulement la ligne du coup, même entourée d’écritures identiques', () => {
  const c = { id:'c1', compte:{ note:'bourse', recettes:[{ libelle:'Butin', montant:20 }], depenses:[] } };
  const first = {}, second = {};
  let current = { ...c, ...goldPayment(c, 5, 'Boule de feu', first) };
  current = { ...current, compte:{ ...current.compte, depenses:[...current.compte.depenses, { libelle:'Achat : Corde', montant:5 }] } };
  current = { ...current, ...goldPayment(current, 5, 'Boule de feu', second) };
  current.compte = Object.freeze({ ...current.compte, depenses:frozen(current.compte.depenses) });

  const refund = refundPayment(current, first, actor);
  assert.deepEqual(Object.keys(refund), ['compte']);
  assert.deepEqual(refund.compte.depenses.map(row => row.libelle), ['Achat : Corde', 'Sort : Boule de feu']);
  assert.equal(refund.compte.depenses[1].vttCost, second.gold.key);
  assert.equal(refund.compte.note, 'bourse');
  assert.deepEqual(refund.compte.recettes, c.compte.recettes);

  const restored = { ...current, ...refund };
  assert.equal(refundPayment(restored, first, actor), null, 'pas de second remboursement');
  assert.deepEqual(refundPayment(restored, second, actor).compte.depenses.map(row => row.libelle), ['Achat : Corde']);
});

test('une ancienne fiche avec seulement `or` retrouve son solde après annulation', () => {
  const c = { id:'c1', or:12 };
  const undo = {};
  const paid = { ...c, ...goldPayment(c, 5, 'Soin', undo) };
  assert.equal(ledgerRawBalance(paid.compte), 7);
  const refund = refundPayment(paid, undo, actor);
  assert.equal(ledgerRawBalance(refund.compte), 12);
  assert.deepEqual(refund.compte.recettes.map(row => row.libelle), ['Solde initial']);
});

// ── Refus ────────────────────────────────────────────────────────────────────

function paidCharacter() {
  const c = { id:'c1', inventaire:[potion(), { nom:'Herbe' }], inventoryHistory:[], compte:{ recettes:[{ libelle:'Butin', montant:20 }], depenses:[] } };
  const undo = {};
  const { patch } = supplyPayment(c, drink, actor, undo);
  const after = { ...c, ...patch };
  return { c:{ ...after, ...goldPayment(after, 5, 'Boire', undo) }, undo };
}

test('or et objets sont remboursés ensemble', () => {
  const { c, undo } = paidCharacter();
  const refund = refundPayment(c, undo, actor);
  assert.deepEqual(Object.keys(refund).sort(), ['compte', 'inventaire', 'inventoryHistory']);
  assert.deepEqual(refund.inventaire, [{ nom:'Herbe' }, potion()]);
  assert.deepEqual(refund.compte.depenses, []);
});

test('un remboursement douteux est refusé en entier, jamais partiellement', () => {
  const { c, undo } = paidCharacter();
  const [row, ...rest] = c.inventoryHistory;
  const expense = c.compte.depenses[0];
  const withRow = changes => ({ ...c, inventoryHistory:[{ ...row, ...changes }, ...rest] });
  const withExpense = changes => ({ ...c, compte:{ ...c.compte, depenses:[{ ...expense, ...changes }] } });
  const cases = {
    'clé d’objets en double': { ...c, inventoryHistory:[row, { ...row }, ...rest] },
    'objets joints vides': withRow({ vttItems:[] }),
    'objet nul': withRow({ vttItems:[null] }),
    'objet texte': withRow({ vttItems:['Potion'] }),
    'objet tableau': withRow({ vttItems:[[]] }),
    'ligne qui n’est plus une dépense VTT': withRow({ source:'Boutique' }),
    'sac illisible': { ...c, inventaire:undefined },
    'montant modifié depuis': withExpense({ montant:4 }),
    'clé d’or en double': { ...c, compte:{ ...c.compte, depenses:[expense, { ...expense }] } },
    'compte absent': { ...c, compte:undefined },
  };
  for (const [name, state] of Object.entries(cases)) {
    assert.equal(refundPayment(state, undo, actor), null, name);
  }
  assert.equal(refundPayment(c, { ...undo, supplies:{ charId:'c1', key:'' } }, actor), null, 'clé vide');
  assert.equal(refundPayment(c, { ...undo, gold:{ ...undo.gold, amount:0 } }, actor), null, 'montant invalide');
});

test('une annulation visant une autre fiche ne touche rien', () => {
  const { c, undo } = paidCharacter();
  assert.deepEqual(refundPayment({ ...c, id:'c2' }, undo, actor), {});
});

// ── Transaction contrôlée ───────────────────────────────────────────────────

function fakeTx(log) {
  return {
    set:(...args) => log.push(['set', ...args]),
    update:(...args) => log.push(['update', ...args]),
    delete:(...args) => log.push(['delete', ...args]),
  };
}

test('les écritures attendent le contrôle et partent dans l’ordre, dans la transaction', async () => {
  const log = [];
  const tx = fakeTx(log);
  const refs = { a:{ path:'characters/a' }, b:{ path:'vttTokens/b' }, c:{ path:'vttLog/c' } };
  const batch = checkedBatch(async work => { log.push('début'); await work(tx); log.push('fin'); return 'ok'; },
    async got => { assert.equal(got, tx); log.push('contrôle'); });
  assert.equal(batch.update(refs.a, { pm:1 }).set(refs.b, { x:1 }, { merge:true }).delete(refs.c), batch);
  assert.deepEqual(log, [], 'rien n’est écrit avant commit');
  assert.equal(await batch.commit(), 'ok');
  assert.deepEqual(log, ['début', 'contrôle', ['update', refs.a, { pm:1 }], ['set', refs.b, { x:1 }, { merge:true }], ['delete', refs.c], 'fin']);
});

test('un contrôle refusé rejette le commit sans aucune écriture', async () => {
  const log = [];
  const batch = checkedBatch(work => work(fakeTx(log)), async () => { throw new Error('Le sac ou la bourse a changé.'); });
  batch.update({ path:'characters/a' }, { inventaire:[] });
  await assert.rejects(batch.commit(), /a changé/);
  assert.deepEqual(log, []);
});

test('un nouvel essai rejoue le contrôle et les mêmes écritures, sans les recalculer', async () => {
  const firstLog = [], secondLog = [];
  const data = { hp:7 };
  const checks = [];
  const retry = async work => {
    await work(fakeTx(firstLog));
    return work(fakeTx(secondLog));
  };
  const batch = checkedBatch(retry, async () => { checks.push(checks.length); });
  batch.update({ path:'characters/a' }, data);
  await batch.commit();
  assert.deepEqual(checks, [0, 1]);
  assert.equal(secondLog.length, 1);
  assert.equal(secondLog[0][2], data, 'même charge utile (les dés ne sont pas relancés)');

  const lateLog = [];
  let attempt = 0;
  const refused = checkedBatch(async work => { await work(fakeTx([])); return work(fakeTx(lateLog)); },
    async () => { if (attempt++) throw new Error('changé entre-temps'); });
  refused.update({ path:'characters/a' }, data);
  await assert.rejects(refused.commit(), /entre-temps/);
  assert.deepEqual(lateLog, [], 'l’essai refusé n’écrit rien');
});
