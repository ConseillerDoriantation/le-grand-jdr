// Les objets dépensés restent sur la fiche (historique borné), jamais dans
// le journal de la table. Le journal ne transporte que les clés du paiement.
import { actionSupplies } from './vtt-action-cost.js';
import { resolveEquippedInventoryIndices, syncInventoryLoadouts } from '../../shared/equipment-utils.js';
import { compactActiveBuildForStorage } from '../../shared/character-build-storage.js';
import { inventoryHistoryPayload, makeInventoryHistoryEntry } from '../../shared/inventory-history.js';
import { buildGoldAccount } from '../../shared/ledger-logic.js';
import { randomId } from '../../shared/ids.js';
import { utf8Length } from '../../shared/html.js';

export function inventoryUse(c, opt, cache = null) {
  const meta = opt._itemAction;
  if (!meta && !opt.consumable?.nom) return actionSupplies(c?.inventaire,opt);
  // Partagé seulement pendant un rendu du menu. Recalcul au moment du jet.
  const found = cache?.get(c) || {};
  const equipped = found.equipped ??= new Set(resolveEquippedInventoryIndices(c || {}).values());
  const inHand = meta && !meta.consommable && equipped;
  const acrossBuilds = meta?.consommable || opt.consumable?.nom;
  if (acrossBuilds && !found.worn) {
    found.worn = new Set(equipped);
    for (const build of Array.isArray(c?.builds) ? c.builds : []) {
      if (!build?.equipement || build.id === c.activeBuildId) continue;
      const view = { inventaire:c.inventaire, equipement:build.equipement };
      for (const index of resolveEquippedInventoryIndices(view, {linkedOnly:true}).values()) found.worn.add(index);
    }
  }
  cache?.set(c,found);
  const plan = actionSupplies(c?.inventaire,opt,acrossBuilds ? found.worn : equipped);
  if (meta && !plan.stock.length) {
    plan.error = `${meta.itemNom || 'Objet'} indisponible dans l’inventaire.`;
  } else if (inHand && !plan.stock.some(i => inHand.has(i))) {
    plan.error = `${meta.itemNom || 'Objet'} n’est plus équipé.`;
  }
  if (!plan.error && c && opt.consumable?.required && plan.have < plan.need) {
    plan.error = `${opt.consumable.nom} : ${plan.have}/${plan.need} disponible(s) hors équipement.`;
  }
  return plan;
}

// Les anciennes traces restent lisibles. Un très gros objet peut toujours
// être annulé : on déplace son entrée du sac, sans la dupliquer dans le doc.
function keepRecentItems(history) {
  let count = 0, bytes = 0;
  return history.map(row => {
    if (!row.vttItems) return row;
    bytes += utf8Length(JSON.stringify(row.vttItems));
    if (++count === 1 || (count <= 8 && bytes <= 64000)) return row;
    const entry = { ...row };
    delete entry.vttItems;
    return entry;
  });
}

export function supplyPayment(c, opt, actor, undo) {
  if (!c?.id) return;
  const { consume, error } = inventoryUse(c,opt);
  if (error) throw new Error(error);
  if (!consume.length) return;
  const used = new Set(consume.flatMap(row => row.indices));
  const history = consume.map(({indices}) => makeInventoryHistoryEntry('consume', c.inventaire[indices[0]], indices.length, {
    ...actor, source:'VTT', note:opt.nom || opt.label || '',
  }));
  const patch = {
    inventaire:c.inventaire.filter((_,i) => !used.has(i)),
    ...inventoryHistoryPayload(c,history),
  };
  if (undo) {
    undo.supplies = { charId:c.id, key:history[0].id };
    patch.inventoryHistory[0].vttItems = c.inventaire.filter((_,i) => used.has(i));
    patch.inventoryHistory = keepRecentItems(patch.inventoryHistory);
  }
  if (Object.keys(c.equipement || {}).length || c.builds?.length) {
    const sync = syncInventoryLoadouts(c,[...used]);
    if (sync.changed) {
      patch.equipement = sync.equipement;
      patch.statsBonus = sync.statsBonus;
      if (sync.builds) patch.builds = compactActiveBuildForStorage(sync.builds,c.activeBuildId);
    }
  }
  return {
    patch, label:history.map(row => row.qty > 1 ? `${row.name} ×${row.qty}` : row.name).join(' · '),
  };
}

export function goldPayment(c, amount, label, undo) {
  const compte = buildGoldAccount(c,[{ delta:-amount, reason:`Sort : ${label || ''}`.trim() }]);
  if (undo) {
    const key = randomId();
    compte.depenses.at(-1).vttCost = key;
    undo.gold = { charId:c.id, key, amount };
  }
  return { compte };
}

// Ne jamais rétablir un ancien tableau entier. Les ventes, le tri et les
// recettes intervenus entre-temps ne sont pas des effets du sort.
export function refundPayment(c, undo, actor) {
  const patch = {};
  if (undo.supplies?.charId === c.id) {
    const { key } = undo.supplies;
    const history = Array.isArray(c.inventoryHistory) ? c.inventoryHistory : [];
    const matches = history.filter(row => key && row?.id === key && row.type === 'consume' && row.source === 'VTT');
    const items = matches[0]?.vttItems;
    if (matches.length !== 1 || !Array.isArray(items) || !items.length ||
        items.some(item => !item || typeof item !== 'object' || Array.isArray(item)) || !Array.isArray(c.inventaire)) return null;
    patch.inventaire = [...c.inventaire, ...items];
    const spent = { ...matches[0] };
    delete spent.vttItems;
    const groups = new Map();
    for (const item of items) {
      const id = item.itemId || item.nom;
      if (!groups.has(id)) groups.set(id,{ item, qty:0 });
      groups.get(id).qty++;
    }
    const restored = Array.from(groups.values(), ({item,qty}) =>
      makeInventoryHistoryEntry('receive', item, qty, { ...actor, source:'VTT · annulation', note:spent.note }));
    const rows = history.map(row => row === matches[0] ? spent : row);
    patch.inventoryHistory = inventoryHistoryPayload({ inventoryHistory:rows },restored).inventoryHistory;
  }
  if (undo.gold?.charId === c.id) {
    const { key, amount } = undo.gold;
    const expenses = c.compte?.depenses;
    if (!key || !(amount > 0) || !Array.isArray(expenses)) return null;
    const matches = expenses.filter(row => row?.vttCost === key);
    if (matches.length !== 1 || matches[0].montant !== amount) return null;
    patch.compte = { ...c.compte, depenses:expenses.filter(row => row !== matches[0]) };
  }
  return patch;
}
