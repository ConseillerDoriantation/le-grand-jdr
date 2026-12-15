// Helpers purs de l'atelier : aucune dépendance DOM/Firestore.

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
export function atelierOwnedSlots(effective, inventory, worn = new Map()) {
  const result = new Map(), used = new Set();
  const idOf = item => item?.itemId || item?.shopItemId;
  const slots = Object.entries(effective).filter(([, id]) => id);
  for (const [slot, id] of slots) {
    const index = worn.get(slot);
    if (idOf(inventory[index]) !== id || used.has(index)) continue;
    result.set(slot, inventory[index]);
    used.add(index);
  }
  for (const [slot, id] of slots) {
    if (result.has(slot)) continue;
    const index = inventory.findIndex((entry, i) => !used.has(i) && idOf(entry) === id);
    if (index < 0) continue;
    result.set(slot, inventory[index]);
    used.add(index);
  }
  return result;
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
