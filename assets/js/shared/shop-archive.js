// Un catalogue est transportable entre aventures, sans identifiants Firestore,
// historique ni accès des comptes. Les recettes ont leur propre import/export.
import { SHOP_TEMPLATE_MANAGED_FIELDS, normalizeShopItemForTemplate } from './inventory-utils.js';
import { foldText, utf8Length } from './html.js';

const ITEM_FIELDS = [
  'nom', 'template', 'image', 'rarete', 'prix', 'prixVente', 'dispo', 'masque', 'newUntil',
  'actions', 'statBonuses', 'statsBonus', 'consommable', 'readableTitle', 'readableContent', ...SHOP_TEMPLATE_MANAGED_FIELDS,
];
const CAT_FIELDS = ['nom', 'template', 'emoji', 'couleur', 'image', 'imageFocus', 'masquee'];
const pick = (obj, keys) => Object.fromEntries(keys.filter(k => obj[k] !== undefined).map(k => [k, obj[k]]));
const named = data => typeof data?.nom === 'string' && data.nom.trim().length > 0;
const templates = ['arme', 'armure', 'bijou', 'classique', 'libre'];

function article(raw) {
  const item = pick(raw, ITEM_FIELDS);
  if (raw.recipeMeta?.hidden) item.recipeMeta = { hidden: true };
  return item;
}

// Un objet peut exister avant la création du premier rayon ou lui survivre.
export function shopArchiveGroups(categories, items) {
  const groups = new Map(categories.map(cat => [cat.id, { ...cat, items: [] }]));
  const loose = { id: '__uncategorized__', nom: 'Non classé', template: 'classique', items: [] };
  for (const raw of items) (groups.get(raw.categorieId) || loose).items.push(raw);
  if (loose.items.length) groups.set(loose.id, loose);
  return [...groups.values()];
}

export async function exportShopArchive(groups, loadText) {
  const categories = [];
  for (const group of groups) {
    const category = { ...pick(group, CAT_FIELDS), items: [] };
    for (const raw of group.items) {
      const item = article(raw);
      if (loadText && raw.hasReadableContent && !raw.readableContent) {
        const content = await loadText(raw.id);
        if (!content?.html) throw new Error(`Document indisponible : ${raw.nom}.`);
        item.readableTitle = content.title || raw.readableTitle || raw.nom;
        item.readableContent = content.html;
      }
      category.items.push(item);
    }
    categories.push(category);
  }
  return { version: 2, exportedAt: new Date().toISOString(), categories };
}

export function readShopArchive(file, existing, sanitize) {
  if (!Array.isArray(file?.categories) || !file.categories.length ||
      (file.version != null && ![1, 2].includes(file.version))) throw new Error('Choisis un fichier JSON exporté depuis la boutique.');
  const used = new Set(existing.map(cat => foldText(cat.nom)));
  return file.categories.map(source => {
    if (!named(source) || !Array.isArray(source.items)) throw new Error('Catégorie ou liste d’articles manquante.');
    const cat = pick(source, CAT_FIELDS);
    const name = cat.nom.trim();
    cat.nom = name;
    let suffix = 1;
    while (used.has(foldText(cat.nom))) {
      cat.nom = suffix === 1 ? `${name} (copie)` : `${name} (copie ${suffix})`;
      suffix++;
    }
    used.add(foldText(cat.nom));
    if (!templates.includes(cat.template) || cat.template === 'libre') cat.template = 'classique';
    if (!/^#[a-f0-9]{6}$/i.test(cat.couleur)) delete cat.couleur;
    cat.items = source.items.map(raw => {
      if (!named(raw) || (raw.actions != null && (!Array.isArray(raw.actions) || raw.actions.some(a => !a || typeof a !== 'object')))) {
        throw new Error(`Un article de « ${name} » est incomplet.`);
      }
      const item = article(raw);
      if (!templates.includes(item.template)) item.template = cat.template;
      if (item.readableContent) item.readableContent = sanitize(String(item.readableContent));
      return normalizeShopItemForTemplate(item);
    });
    return cat;
  });
}

// Préparer TOUS les lots avant la première écriture. Un texte et son article
// ne sont jamais séparés. En cas d’interruption le lot peut reprendre ses ID.
export function shopArchiveBatches(categories, firstOrder, makeId) {
  const batches = [];
  let batch = [], size = 0;
  const append = (name, writes) => {
    let bytes = 0;
    for (const op of writes) {
      const length = utf8Length(JSON.stringify(op.data));
      if (length > 1000000) throw new Error(`« ${name} » est trop volumineux. Réduis son image ou son texte.`);
      bytes += length;
    }
    if (batch.length + writes.length > 400 || size + bytes > 7000000) {
      batches.push(batch);
      batch = [];
      size = 0;
    }
    batch.push(...writes);
    size += bytes;
  };
  categories.forEach(({ items, ...category }, index) => {
    const categorieId = makeId();
    append(category.nom, [{ col: 'shopCategories', id: categorieId, data: { ...category, ordre: firstOrder + index, sousCats: [] } }]);
    items.forEach(({ readableContent, ...item }, ordre) => {
      const id = makeId();
      const data = { ...item, categorieId, ordre, hasReadableContent: !!readableContent };
      const writes = [{ col:'shop', id, data }];
      if (readableContent) writes.push({ col:'shopContent', id, data: {
        title: item.readableTitle || item.nom, html: readableContent, updatedAt: new Date().toISOString(),
      } });
      append(item.nom, writes);
    });
  });
  if (batch.length) batches.push(batch);
  return batches;
}
