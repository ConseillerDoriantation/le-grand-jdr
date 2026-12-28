// Le même calcul alimente le récapitulatif et le contrôle juste avant le jet.
// Deux techniques peuvent demander des points sur la même jauge.
export function actionResourceCosts(option, techniques = []) {
  const sums = new Map();
  function add(key, raw) {
    const cost = Number.parseInt(raw,10);
    if (key && key !== 'none' && cost > 0) sums.set(key,(sums.get(key) || 0) + cost);
  }
  add(option.costRes || 'pm',option.pmCost);
  for (const t of techniques) add(t.resourceType,t.resourceCost);
  return sums;
}

// Jamais un homonyme de la boutique. Le repli par nom couvre le matériel
// libre ou ancien qui ne comporte pas d’identifiant.
function sameItem(item, id, name) {
  if (!item) return false;
  return id && item.itemId ? item.itemId === id : !!name && item.nom === name;
}

// Une entrée d'inventaire = une unité. Réserver la potion elle-même AVANT
// de chercher son éventuel ingrédient, y compris si c’est le même objet.
export function actionSupplies(inventory, option, worn = new Set()) {
  const items = Array.isArray(inventory) ? inventory : [];
  const meta = option._itemAction, material = option.consumable;
  const stock = [], ingredients = [];
  if (meta) {
    items.forEach((item,index) => {
      if ((meta.consommable && worn.has(index)) || !sameItem(item,meta.itemId,meta.itemNom) || !!item.consommable !== !!meta.consommable) return;
      if (Array.isArray(item.actions) && item.actions.some((action,i) => action && (action.id || `a${i}`) === meta.actionId)) stock.push(index);
    });
  }
  const used = meta?.consommable ? stock[0] : undefined;
  const need = material?.nom ? Math.max(1,parseInt(material.qty,10) || 1) : 0;
  if (need) items.forEach((item,index) => {
    if (index !== used && !worn.has(index) && sameItem(item,material.itemId,material.nom)) ingredients.push(index);
  });
  const consume = [];
  if (used != null) consume.push({ indices:[used], name:items[used].nom });
  if (need && ingredients.length >= need) consume.push({ indices:ingredients.slice(0,need), name:material.nom });
  return { stock, need, have:ingredients.length, ingredients, consume };
}
