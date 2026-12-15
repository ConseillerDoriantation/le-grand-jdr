// Helpers purs de l'atelier : aucune dépendance DOM/Firestore.
import { computeEquipStatsBonus } from './char-stats.js';
import { buildInventoryEquipPatch, resolveEquippedInventoryIndices } from './equipment-utils.js';
import { getEquipmentSlot, getPrimaryWeaponSlotId, getSecondaryWeaponSlotId } from './equipment-slots.js';
import { weaponHands } from './weapon-family.js';

// Une même référence peut occuper plusieurs emplacements. On compte chaque
// exemplaire une seule fois, y compris les équipements hérités sans inventaire.
export function atelierMissingItems(effective = {}, owned = new Map(), equipped = {}) {
  const count = slots => {
    const counts = new Map();
    for (const id of Object.values(slots)) {
      if (!id || String(id).startsWith('@equip:')) continue;
      counts.set(id, (counts.get(id) || 0) + 1);
    }
    return counts;
  };
  const worn = count(equipped), missing = new Map();
  for (const [id, qty] of count(effective)) {
    const need = qty - Math.max(owned.get(id) || 0, worn.get(id) || 0);
    if (need > 0) missing.set(id, need);
  }
  return missing;
}

// Une simulation conserve d’abord les exemplaires portés à leur emplacement.
// Seules les pièces restantes peuvent être essayées ailleurs ; un second achat
// de la même référence ne récupère donc pas les améliorations du premier.
function ownedIndices(effective, inventory, worn) {
  const result = new Map(), used = new Set();
  const idOf = item => item?.itemId || item?.shopItemId;
  const slots = Object.entries(effective).filter(([, id]) => id);
  for (const [slot, id] of slots) {
    const index = worn.get(slot);
    if (idOf(inventory[index]) !== id || used.has(index)) continue;
    result.set(slot, index);
    used.add(index);
  }
  for (const [slot, id] of slots) {
    if (result.has(slot)) continue;
    const index = inventory.findIndex((entry, i) => !used.has(i) && idOf(entry) === id);
    if (index < 0) continue;
    result.set(slot, index);
    used.add(index);
  }
  return result;
}

export function atelierOwnedSlots(effective, inventory, worn = new Map()) {
  const sources = ownedIndices(effective, inventory, worn);
  return new Map([...sources].map(([slot, i]) => [slot, inventory[i]]));
}

// L’essai peut proposer du matériel en vente. Seuls des exemplaires réellement
// présents dans le sac peuvent être transférés à la fiche, sans achat implicite.
export function atelierEquipPlan(character, equipped, effective) {
  const inventory = character.inventaire || [];
  const worn = resolveEquippedInventoryIndices(character, { linkedOnly:true });
  const sources = ownedIndices(effective, inventory, worn);
  const primary = getPrimaryWeaponSlotId(), secondary = getSecondaryWeaponSlotId();
  const equipement = { ...character.equipement };
  const changes = [];
  const invalid = reason => ({ error:reason, changes:[] });
  for (const [slot, id] of Object.entries(effective)) {
    if ((equipped[slot] ?? null) === (id ?? null)) continue;
    const def = getEquipmentSlot(slot);
    if (!def) return invalid('Un emplacement de cet essai n’existe plus.');
    const before = equipement[slot];
    const index = sources.get(slot);
    const after = inventory[index];
    if (before?.nom && !worn.has(slot)) {
      return invalid(`${def.label} : la pièce actuelle n’est pas dans le sac. Vérifie la fiche avant de la remplacer.`);
    }
    if (id && !after) return invalid(`${def.label} : pièce absente du sac.`);
    if (slot === secondary && weaponHands(after || {}) === 2) {
      return invalid('Une pièce à deux mains nécessite la main principale.');
    }
    changes.push({ slot, label:def.label, before, after, index });
    delete equipement[slot];
  }
  // Libérer tous les emplacements modifiés avant les affectations permet les
  // permutations. Une indexation ancienne ne doit pas déloger la pièce voisine.
  const reserved = new Set();
  for (const [slot, index] of worn) {
    if (!equipement[slot]) continue;
    reserved.add(index);
    if (equipement[slot].sourceInvIndex !== index) equipement[slot] = { ...equipement[slot], sourceInvIndex:index };
  }
  const draft = { ...character, equipement };
  for (const { slot, label, after, index } of changes) {
    if (!after) continue;
    if (reserved.has(index)) return invalid(`${label} : cet exemplaire est déjà porté.`);
    const patch = buildInventoryEquipPatch(draft, index, slot);
    if (!patch || patch.displacedItems.length) return invalid(`${label} : pièce incompatible avec la tenue.`);
    equipement[slot] = patch.equipement[slot];
  }
  if (draft.equipement[secondary]?.nom && weaponHands(draft.equipement[primary] || {}) === 2) {
    return invalid('La main secondaire est occupée.');
  }
  return { changes, equipement:draft.equipement, statsBonus:computeEquipStatsBonus(draft.equipement) };
}

const _sameValue = (a, b) => (a ?? null) === (b ?? null);

export function atelierCompactSlots(equipped = {}, slots = {}) {
  const compact = {};
  Object.entries(slots || {}).forEach(([slot, itemId]) => {
    if (!_sameValue(itemId, equipped?.[slot])) compact[slot] = itemId ?? null;
  });
  return compact;
}

export function atelierApplyBuild(equipped = {}, slots = {}, {
  primarySlot = 'Main principale',
  secondarySlot = 'Main secondaire',
  isTwoHanded = () => false,
} = {}) {
  const loadout = { ...(equipped || {}) };
  Object.entries(slots || {}).forEach(([slot, itemId]) => {
    loadout[slot] = itemId ?? null;
  });
  if (isTwoHanded(loadout[primarySlot])) loadout[secondarySlot] = null;
  return loadout;
}

export function atelierGainScore(diffs = []) {
  const weights = {
    ca: 2,
    pv: .35,
    pm: .3,
    vitesse: 1.5,
    degats: 1,
    stat: .6,
  };
  const score = (diffs || []).reduce((total, diff) => {
    const key = String(diff?.key || '').toLowerCase();
    const weight = weights[key] ?? (key.startsWith('stat:') ? weights.stat : 0);
    return total + (Number(diff?.delta) || 0) * weight;
  }, 0);
  return Math.round(score * 1000) / 1000;
}

export function atelierNetCost({ purchase = 0, resaleCredit = 0, resale = true } = {}) {
  const gross = Math.max(0, Number(purchase) || 0);
  const credit = resale ? Math.max(0, Number(resaleCredit) || 0) : 0;
  return { gross, credit, net: gross - credit };
}
