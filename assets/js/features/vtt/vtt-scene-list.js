// Une seule chronologie pour la pellicule, les flèches du clavier et la bibliothèque.
export function sceneFolders(pages, preferred = []) {
  const groups = new Map();
  for (const page of pages) {
    const name = (page.folder || '').trim();
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(page);
  }
  const names = [...groups.keys()].filter(Boolean).sort((a,b) => a.localeCompare(b, 'fr', { sensitivity:'base' }));
  const ordered = [...new Set([...preferred.filter(Boolean), ...names, ''])];
  return ordered.filter(name => groups.has(name)).map(folder => ({
    folder, pages:groups.get(folder).sort((a,b) => (a.order ?? 0) - (b.order ?? 0)),
  }));
}

// Les anciens numéros peuvent comporter des trous après un déplacement ou une
// suppression. Le nombre de scènes n'est donc pas le prochain rang disponible.
export function nextSceneOrder(pages, folder) {
  let last = -1;
  for (const page of Object.values(pages)) {
    if ((page.folder || '').trim() === folder) last = Math.max(last, Number(page.order) || 0);
  }
  return last + 1;
}

// Une insertion entre deux rangs ne nécessite qu'une écriture : celle de la
// scène déplacée. Reclasser ce seul dossier si ses rangs sont déjà identiques
// ou que deux nombres ne laissent plus d'intervalle représentable.
export function sceneOrderChanges(pages, sections, draggedId) {
  if (draggedId) {
    const target = sections.find(s => s.ids.includes(draggedId));
    if (!target || !pages[draggedId]) return [];
    const {folder, ids} = target;
    const i = ids.indexOf(draggedId);
    const prev = i > 0 ? Number(pages[ids[i-1]]?.order ?? 0) : null;
    const next = i < ids.length - 1 ? Number(pages[ids[i+1]]?.order ?? 0) : null;
    const order = prev == null ? (next ?? 1) - 1 : next == null ? prev + 1 : (prev + next) / 2;
    if (Number.isFinite(order) && (prev == null || order > prev) && (next == null || order < next)) {
      return [{id:draggedId, folder, order}];
    }
    sections = [target];
  }
  const changes = [];
  for (const {folder, ids} of sections) {
    ids.forEach((id, order) => {
      const current = pages[id];
      if (!current || (current.folder || '').trim() === folder && (current.order ?? 0) === order) return;
      changes.push({id, folder, order});
    });
  }
  return changes;
}

// Ne jamais dupliquer les images (parfois en base64) dans le DOM ou une clé JSON.
export function sameSceneList(a,b) {
  return !!a && a.length === b.length && a.every((s,i) =>
    s.id === b[i].id && s.folder === b[i].folder && s.name === b[i].name && s.thumb === b[i].thumb);
}
