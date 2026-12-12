import { resolveEquippedInventoryIndices, syncEquipmentAfterInventoryMutation } from './equipment-utils.js';
import { inventoryHistoryPayload, makeInventoryHistoryEntry } from './inventory-history.js';

const quantity = item => item.qte == null || item.qte === '' ? 1 : Number(item.qte);
const signature = item => JSON.stringify(item, (_, value) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]])) : value);

// `id` identifie la ligne du coffre, pas l'article du catalogue. Les anciens
// dépôts ou productions peuvent porter la référence hors du snapshot original.
export function bastionChestDocumentItem(entry) {
  const original = entry.originalItem || entry;
  return {
    itemId: original.itemId || entry.itemId || entry.shopItemId || '',
    nom: original.nom || entry.nom,
    readableTitle: original.readableTitle || entry.readableTitle,
    readableContent: original.readableContent || entry.readableContent,
    hasReadableContent: original.hasReadableContent === true || entry.hasReadableContent === true,
  };
}

// Ne groupe que des copies exactes, pour ne pas troquer un exemplaire amélioré
// contre son homonyme. Les anciennes piles multi-unités restent individuelles.
export function bastionDepositGroups(character) {
  const worn = new Set(resolveEquippedInventoryIndices(character).values());
  const groups = new Map();
  (character.inventaire || []).forEach((item, index) => {
    if (!item || worn.has(index)) return;
    const qty = quantity(item);
    if (!item.nom || !Number.isSafeInteger(qty) || qty < 1) return;
    const key = `${qty > 1 ? index : ''}|${signature(item)}`;
    const group = groups.get(key) || { key, item, totalQte: 0, indices: [] };
    group.totalQte += qty;
    group.indices.push(index);
    groups.set(key, group);
  });
  return [...groups.values()];
}

export class BastionChestError extends Error {}

// Transfert déjà appliqué : si la réponse d'un commit réussi se perd (réseau),
// le SDK rejoue la transaction sur les valeurs fraîches, et le plan retirerait
// ou déposerait une 2e fois. Son marqueur ou son historique porte alors déjà
// l'id du transfert (unique par confirmation) : aucune écriture à refaire.
export function bastionTransferApplied(bastion, id) {
  if (!id || !bastion) return false;
  return bastion.lastItemDeposit?.id === id || bastion.lastItemWithdraw?.id === id
    || (Array.isArray(bastion.historique) && bastion.historique.some(entry => entry?.transferId === id));
}

export function planBastionDeposit({ bastion, character, key, amount, available, actorUid, id, now = Date.now() }) {
  const group = bastionDepositGroups(character).find(entry => entry.key === key);
  if (!group || !Number.isSafeInteger(amount) || amount < 1 || amount > group.totalQte) {
    throw new BastionChestError('Quantité indisponible. Vérifie que l’objet est toujours rangé dans ton inventaire.');
  }
  if (amount > available) throw new BastionChestError('Pas assez de place dans le coffre. Réduis la quantité.');

  const item = group.item;
  const unitQty = quantity(item);
  const sourceIndex = group.indices[0];
  const removed = unitQty === 1 ? group.indices.slice(0, amount) : (unitQty === amount ? [sourceIndex] : []);
  const dropIndices = new Set(removed);
  const inventaire = character.inventaire.flatMap((entry, index) => dropIndices.has(index) ? [] : [
    index === sourceIndex && unitQty > 1 ? { ...entry, qte: unitQty - amount } : entry,
  ]);
  const equipment = removed.length ? syncEquipmentAfterInventoryMutation(character, removed) : null;
  const deposit = { id, uid: actorUid, charId: character.id, sourceIndex, amount };
  const week = bastion.semaine ?? 1;
  const entry = {
    id, nom: item.nom, emoji: String(item.icone || '📦').slice(0, 32), quantite: amount,
    source: `🎒 ${character.nom || '?'}`.slice(0, 100), weekAdded: week,
    originalItem: { ...item, qte: 1 },
  };
  const historique = [{ week, type: 'depot_item', msg: `📥 ${character.nom || 'Un héros'} dépose ${amount}× ${item.nom}`.slice(0, 280), ts: now, transferId: id },
    ...(bastion.historique || []).slice(0, 29)];
  return {
    bastionPatch: { coffre: [...(bastion.coffre || []), entry], historique, lastItemDeposit: deposit },
    character: {
      inventaire,
      ...(equipment?.changed ? { equipement: equipment.equipement, statsBonus: equipment.statsBonus } : {}),
      ...inventoryHistoryPayload(character, makeInventoryHistoryEntry('send', item, amount, {
        id, at: now, actorUid, source: 'Bastion', targetName: bastion.nom,
      })),
    },
    message: `${amount} × ${item.nom} déposé au coffre.`,
  };
}

// Copie unitaire rendue à la fiche : l'objet d'origine (dépôt, production liée
// au catalogue), sinon un objet minimal. Les règles Firestore refont ce calcul.
export function bastionChestTemplate(entry) {
  return entry.originalItem ? { ...entry.originalItem, qte: 1 } : { nom: entry.nom, icone: entry.emoji || '📦', qte: 1 };
}

// Retrait : la ligne perd `amount` unités (disparaît à zéro) et la fiche reçoit
// autant de copies unitaires. `lastItemWithdraw` (ligne + index) lie les deux
// écritures pour les règles, comme `lastItemDeposit` pour un dépôt.
export function planBastionWithdraw({ bastion, character, entryId, amount, actorUid, id, now = Date.now() }) {
  const chest = bastion.coffre || [];
  const index = chest.findIndex(entry => entry.id === entryId);
  const entry = chest[index];
  const qty = entry?.quantite;
  if (!entry || !Number.isSafeInteger(amount) || amount < 1 || !Number.isSafeInteger(qty) || amount > qty) {
    throw new BastionChestError('Quantité indisponible : le coffre a changé. Réessaie.');
  }
  const coffre = amount === qty
    ? chest.filter((_, i) => i !== index)
    : chest.map((line, i) => i === index ? { ...line, quantite: qty - amount } : line);
  const item = bastionChestTemplate(entry);
  const week = bastion.semaine ?? 1;
  const historique = [{ week, type: 'retrait_item', msg: `📤 ${character.nom || 'Un héros'} retire ${amount}× ${entry.nom || '?'}`.slice(0, 280), ts: now, transferId: id },
    ...(bastion.historique || []).slice(0, 29)];
  return {
    bastionPatch: { coffre, historique, lastItemWithdraw: { id, uid: actorUid, charId: character.id, entryId, chestIndex: index, amount } },
    character: {
      inventaire: [...(character.inventaire || []), ...Array.from({ length: amount }, () => ({ ...item }))],
      ...inventoryHistoryPayload(character, makeInventoryHistoryEntry('receive', item, amount, {
        id, at: now, actorUid, source: bastion.nom,
      })),
    },
    message: `${amount} × ${entry.nom} récupéré.`,
  };
}
