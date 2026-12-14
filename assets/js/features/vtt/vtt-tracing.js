// Coordonnées monde (pas les pixels écran). Un changement de zoom ne doit
// jamais décaler le dessin enregistré ni les anciens tracés de la scène.
export function adjustedEnd(shape, start, end, constrain) {
  if (!constrain || !start) return end;
  const dx = end.x - start.x, dy = end.y - start.y;
  if (shape === 'rect') {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    return { x:start.x + (dx < 0 ? -side : side), y:start.y + (dy < 0 ? -side : side) };
  }
  if (shape === 'line' || shape === 'arrow' || shape === 'poly') {
    const angle = Math.round(Math.atan2(dy, dx) / (Math.PI/4)) * (Math.PI/4);
    const length = Math.hypot(dx, dy);
    return { x:start.x + length * Math.cos(angle), y:start.y + length * Math.sin(angle) };
  }
  return end;
}

export function inkStyle(width, dashed, arrow) {
  const size = Math.max(2, Number(width) || 2);
  return {
    ...(dashed ? { dash:[Math.max(9, size * 3), Math.max(7, size * 2.5)] } : {}),
    ...(arrow ? { pointerLength:11+size, pointerWidth:10+size } : {}),
  };
}

// Une simple étiquette pendant le geste, retirée en fin de tracé.
const cells = n => String(+Math.abs(n).toFixed(1)).replace('.', ',');
export function traceMeasure(panel, width, height, prefix = '') {
  const info = document.getElementById('vtt-measure-' + panel);
  if (!info) return;
  const size = width == null ? '' : (height == null ? cells(width) : cells(width) + ' × ' + cells(height));
  const value = size ? prefix + size + ' c.' : '';
  if (info.textContent !== value) info.textContent = value;
}

// Mémoire locale uniquement : les données proviennent du flux de la scène,
// jamais d'une nouvelle lecture pour l'historique ou le rétablissement.
export function inkHistory() {
  const pages = new Map();
  function get(id) {
    if (!pages.has(id)) {
      if (pages.size >= 8) pages.delete(pages.keys().next().value);
      pages.set(id, { undo:[], redo:[], busy:false });
    }
    return pages.get(id);
  }
  function record(pageId, inserted, entries) {
    if (!pageId || !entries.length) return;
    const history = get(pageId);
    const action = { pageId, inserted, entries };
    history.undo.push(action);
    if (history.undo.length > 50) history.undo.shift();
    history.redo.length = 0;
    return action;
  }
  return { get, record, clear:() => pages.clear() };
}

// Vérifie l'ensemble du geste avant de l'inverser. Si un autre participant a
// supprimé ou recréé un dessin entre-temps, ne pas écraser sa nouvelle version.
export function inkReplay(action, undo, drawings, canEdit) {
  const remove = undo === action.inserted;
  const entries = [];
  for (const { id, data } of action.entries) {
    const live = drawings[id]?.data;
    if (remove) {
      if (!live || !canEdit(live) || live.pageId !== action.pageId ||
        (data && (live.createdBy !== data.createdBy || live.type !== data.type))) return null;
      entries.push({ id, data:{ ...live } });
    } else {
      if (live || !data || !canEdit(data) || data.pageId !== action.pageId) return null;
      entries.push({ id, data });
    }
  }
  return { remove, entries };
}
