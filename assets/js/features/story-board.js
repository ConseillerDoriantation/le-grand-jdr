// Un chapitre par ordre de jeu, même quand deux axes progressent en parallèle.
// La numérotation se fait AVANT les filtres et APRÈS les droits de lecture.
export function storyChapters(items) {
  const values = [...new Set(items.map(item => +item.ordre || 0))].sort((a, b) => a - b);
  return new Map(values.map((value, i) => [value, i + 1]));
}

export function storyView(key) {
  return key === 'list' ? 'list' : 'carte';
}

// Les liens explicites sont orientés, indépendamment de l'ordre de jeu.
// Ne pas déduire une relation de deux cartes voisines ni dévoiler un id caché.
export function storyLinks(visible) {
  const byId = new Map(visible.map(m => [m.id, m]));
  const links = new Map(visible.map(m => [m.id, { before: [], after: [] }]));
  for (const m of visible) {
    for (const id of new Set(Array.isArray(m.liens) ? m.liens : [])) {
      if (id === m.id || !byId.has(id)) continue;
      links.get(m.id).after.push(byId.get(id));
      links.get(id).before.push(m);
    }
  }
  return links;
}

export function storyBoard(missions, chapters, axisOrder, selectedId) {
  const axes = new Map(), columns = new Map();
  for (const m of missions) {
    const name = m.axe || '';
    const n = chapters.get(+m.ordre || 0);
    if (!columns.has(n)) columns.set(n, { n, cards: [] });
    columns.get(n).cards.push(m);
    if (!axes.has(name)) axes.set(name, { name, cards: [], cells: new Map() });
    const row = axes.get(name);
    row.cards.push(m);
    if (!row.cells.has(n)) row.cells.set(n, []);
    row.cells.get(n).push(m);
  }
  const rank = new Map(axisOrder.map((name, i) => [name, i]));
  const weight = name => name ? (rank.get(name) ?? rank.size) : rank.size + 1;
  const rows = [...axes.values()].sort((a, b) => weight(a.name) - weight(b.name));
  const sorted = [...columns.values()].sort((a,b) => a.n - b.n);
  for (const column of sorted) column.cards = rows.flatMap(row => row.cells.get(column.n) || []);
  const ordered = sorted.flatMap(c => c.cards);
  const live = ordered.filter(item => item.statut === 'En cours');
  const current = ordered.find(m => m.id === selectedId) || live[0]
    || ordered.find(m => !m.statut || m.statut === 'En attente') || ordered.at(-1);
  return { rows, columns: sorted, live, current };
}

// Un chapitre sans axes tient sur un seul plan. Garder la plus grande
// illustration lisible, en réservant la place de deux lignes de titre.
// Si aucun cadrage n'entre en hauteur, préférer le défilement aux timbres.
export function chapterGrid(count, width, height, gap, preferred = null) {
  const capacity = min => Math.max(1, Math.min(count, Math.floor((width + gap) / (min + gap))));
  const max = capacity(128);
  const slot = cols => Math.min(540, Math.floor((width + gap) / cols - gap));
  const result = cols => {
    const size = slot(cols);
    return { cols, size, compact:size < 170, max };
  };
  if (preferred > 0) return result(capacity(Math.max(128,preferred)));
  for (let cols = 1; cols <= max; cols++) {
    const layout = result(cols);
    const rows = Math.ceil(count / cols);
    const room = Math.floor((height - gap * (rows-1)) / rows);
    const art = room - (layout.compact ? 68 : 111);
    if (art >= Math.max(60, Math.min(240, layout.size * .39))) {
      return { ...layout, art:Math.min(290,art) };
    }
  }
  return result(capacity(width < 400 ? 128 : 158));
}
