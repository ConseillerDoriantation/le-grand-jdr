// Lecture ponctuelle pour les sélecteurs qui ne touchent pas aux stocks.
// La page garde le résultat le temps de sa visite. En cas d’index absent,
// incomplet ou trop cher, l’appelant décide du repli (collection ou références).
import { getDocDataSilent } from '../data/firestore.js';
import { assembleCollectionIndex } from '../data/collection-index-model.js';

export async function readShopIndex(feeds, isCurrent, limit = Infinity) {
  feeds.index ||= getDocDataSilent('shopIndex', 'main');
  const main = await feeds.index;
  if (!isCurrent() || !main?.complete || !Array.isArray(main.parts) || main.parts.length + 1 >= limit) return null;
  if (main.parts.some(p => !p?.id || !p.rev)) return null;
  feeds.catalog ||= Promise.all(main.parts.map(async ({ id }) =>
    [id, await getDocDataSilent('shopIndex', id)]
  )).then(parts => assembleCollectionIndex(main, Object.fromEntries(parts)));
  const items = await feeds.catalog;
  if (!isCurrent() || !items || (Number.isInteger(main.count) && items.length !== main.count)) return null;
  return items;
}
