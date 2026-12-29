// « Amener » : un compte connecté peut avoir plusieurs PJ. Si le propriétaire
// a déjà un pion ici, ses autres PJ ne sont pas sélectionnés implicitement.
// Sinon, on privilégie le PJ qui jouait sur la scène jusqu'alors partagée.
export function suggestParty(candidates, present, sharedPageId) {
  const here = new Set(present.map(token => token.ownerId));
  const counts = new Map(), playing = new Map();
  for (const {ownerId, pageId} of candidates) {
    counts.set(ownerId, (counts.get(ownerId) || 0) + 1);
    if (sharedPageId && pageId === sharedPageId) playing.set(ownerId, (playing.get(ownerId) || 0) + 1);
  }
  return candidates.filter(({ownerId, pageId}) => ownerId && !here.has(ownerId) &&
    (counts.get(ownerId) === 1 || (pageId === sharedPageId && playing.get(ownerId) === 1))
  ).map(token => token.id);
}

// Les entrées modifiées en dernier (ex. retour après Annuler) peuvent arriver
// dans un autre ordre. Regrouper les choix d'un compte à une position stable,
// avec d'abord les comptes pour lesquels il reste un arbitrage.
export function orderParty(candidates, suggested) {
  const selected = new Set(suggested);
  const review = new Set(candidates.filter(t => !selected.has(t.id)).map(t => t.ownerId));
  const names = new Intl.Collator('fr', {sensitivity:'base', numeric:true});
  return [...candidates].sort((a,b) => +review.has(b.ownerId) - +review.has(a.ownerId)
    || names.compare(a.player, b.player)
    || a.ownerId.localeCompare(b.ownerId)
    || names.compare(a.name, b.name)
    || a.id.localeCompare(b.id));
}

export function entryPoint(page, point) {
  const {cols,rows} = page || {};
  if (![cols,rows].every(n => Number.isSafeInteger(n) && n > 0)) return null;
  if (point == null) return {col:Math.floor(cols/2),row:Math.floor(rows/2)};
  const {col,row} = point;
  return Number.isInteger(col) && Number.isInteger(row) && col >= 0 && row >= 0 &&
    col < cols && row < rows ? {col,row} : null;
}

// Une seule règle pour le curseur, le tampon et le dépôt manuel. Une grande
// pièce au bord reste entière et ne glisse pas sur l’autre axe.
export function manualPlacement(page, { w = 1, h = 1 }, { col, row }) {
  const cols = Math.trunc(page?.cols), rows = Math.trunc(page?.rows);
  if (![cols,rows,w,h,col,row].every(Number.isSafeInteger) || w < 1 || h < 1 ||
      w > cols || h > rows || col < 0 || row < 0 || col >= cols || row >= rows) return null;
  return { col:Math.min(col, cols - w), row:Math.min(row, rows - h) };
}

// Placement automatique (réserve, groupe en ligne et figurants). Un glisser
// manuel garde, lui, la possibilité de superposer des pions volontairement.
export function planTablePlacement(page, occupied, pieces, origin) {
  const cols = Math.trunc(page?.cols), rows = Math.trunc(page?.rows);
  if (![cols,rows].every(n => Number.isSafeInteger(n) && n > 0) || !pieces.length) return [];
  const blocked = new Set();
  const cells = (col, row, { w = 1, h = 1 }, reserve) => {
    if (![w,h].every(n => Number.isSafeInteger(n) && n > 0)) return false;
    if (!reserve && (col < 0 || row < 0 || col + w > cols || row + h > rows)) return false;
    for (let r = Math.max(row,0); r < Math.min(row + h, rows); r++) {
      for (let c = Math.max(col,0); c < Math.min(col + w,cols); c++) {
        const key = r * cols + c;
        if (reserve) blocked.add(key);
        else if (blocked.has(key)) return false;
      }
    }
    return true;
  };
  for (const token of occupied) cells(Math.floor(token.col), Math.floor(token.row), token, true);

  const cx = Math.max(0, Math.min(cols - 1, Math.floor(origin?.col ?? cols / 2)));
  const cy = Math.max(0, Math.min(rows - 1, Math.floor(origin?.row ?? rows / 2)));
  if (!Number.isFinite(cx + cy) || blocked.size + pieces.length > cols * rows) return [];
  const result = [];
  // Réserver d'abord les grandes empreintes, tout en retournant une case
  // par pièce dans l'ordre demandé. Jamais de repli sur une case occupée.
  const order = pieces.map(({ w = 1, h = 1 }, i) => ({ i, w, h })).sort((a,b) => b.w*b.h - a.w*a.h);
  for (const piece of order) {
    search: for (let d = 0; d < Math.max(cols, rows); d++) {
      for (let row = Math.max(0,cy-d); row <= Math.min(rows-1,cy+d); row++) {
        // Le milieu de l’anneau a déjà été parcouru : seules les deux
        // colonnes de bord restent à visiter en dehors des lignes extrêmes.
        const edge = Math.abs(row - cy) === d;
        const step = edge ? 1 : 2 * d;
        for (let col = edge ? Math.max(0,cx-d) : cx-d; col <= Math.min(cols-1,cx+d); col += step) {
          if (!cells(col, row, piece, false)) continue;
          cells(col, row, piece, true);
          result[piece.i] = { col, row };
          break search;
        }
      }
    }
    if (!result[piece.i]) return [];
  }
  return result;
}
