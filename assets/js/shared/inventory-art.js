// Les anciennes entrées d'inventaire ne portent pas toujours leur illustration.
// La fiche et la table partagent les mêmes vignettes, sans amorcer la boutique.
import { STATE } from '../core/state.js';
import { getCachedCollection, getCurrentAdventureId, getDocDataSilent } from '../data/firestore.js';
import { _esc } from './html.js';
import { getInventoryItemImage } from './inventory-utils.js';

const cache = new Map(), observers = new WeakMap();
let scope, snapshot, index;
function sync() {
  const account = getCurrentAdventureId() + ':' + STATE.user?.uid;
  const items = getCachedCollection('shop');
  if (account !== scope || items !== snapshot) {
    scope = account;
    cache.clear();
    snapshot = items;
    index = items && new Map(items.map(item => [item.id,item]));
  }
}

export function inventoryArt(item, worn) {
  sync();
  const id = item?.itemId || item?.shopItemId || worn?.itemId || worn?.shopItemId;
  if (cache.get(id)?.retryAt <= Date.now()) cache.delete(id);
  const src = getInventoryItemImage(item, worn) || getInventoryItemImage(index?.get(id)) || cache.get(id)?.src;
  const deferred = !src && id && !cache.has(id) && !index ? ` data-sheet-art="${_esc(id)}"` : '';
  return { src, deferred };
}

export function hydrateSheetArt(root) {
  observers.get(root)?.disconnect();
  const nodes = root.querySelectorAll('[data-sheet-art]');
  if (!nodes.length) return;
  sync();
  const scopeAtRender = scope;
  async function resolve(node) {
    const id = node.dataset.sheetArt;
    sync();
    if (!id || id.includes('/') || !node.isConnected || scope !== scopeAtRender) return;
    if (!index && !cache.has(id)) {
      const item = await getDocDataSilent('shop', id);
      sync();
      if (scopeAtRender !== scope) return;
      if (!index) cache.set(id, { src:getInventoryItemImage(item), retryAt:item ? Infinity : Date.now() + 90_000 });
    }
    const src = getInventoryItemImage(index?.get(id)) || cache.get(id)?.src;
    if (!src || !node.isConnected) return;
    const img = new Image();
    img.className = node.className;
    img.classList.remove('item-outline');
    img.alt = '';
    img.onload = () => node.replaceWith(img);
    img.src = src;
  }
  if (!window.IntersectionObserver) return nodes.forEach(resolve);
  const observer = new IntersectionObserver(entries => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      observer.unobserve(target);
      void resolve(target);
    }
  }, { rootMargin:'72px' });
  observers.set(root, observer);
  nodes.forEach(node => observer.observe(node));
}
