const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];

const keyOf = (c, r) => `${c},${r}`;
const readCell = value => {
  if (Array.isArray(value)) return { c: Number(value[0]), r: Number(value[1]) };
  if (typeof value === 'string') {
    const split = value.indexOf(',');
    return { c: Number(value.slice(0, split)), r: Number(value.slice(split + 1)) };
  }
  return { c: Number(value?.c), r: Number(value?.r) };
};

function segmentIntersection(ax, ay, bx, by, cx, cy, dx, dy) {
  const rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy;
  const cross = rx * sy - ry * sx;
  if (Math.abs(cross) < 1e-9) return null;
  const qx = cx - ax, qy = cy - ay;
  const t = (qx * sy - qy * sx) / cross;
  const u = (qx * ry - qy * rx) / cross;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return { x: ax + t * rx, y: ay + t * ry, t };
}
/** Premier mur bloquant rencontré sur un segment exprimé en unités de grille. */
export function rangeWallHit(ax, ay, bx, by, walls = []) {
  if (!walls?.length) return null;
  let nearest = null;
  const left = Math.min(ax,bx)-1e-7, right = Math.max(ax,bx)+1e-7;
  const top = Math.min(ay,by)-1e-7, bottom = Math.max(ay,by)+1e-7;
  for (const wall of walls) {
    if (!wall || wall.blocksMovement === false) continue;
    // Un mur entièrement hors du rectangle du pas ne peut pas le couper.
    // Les extrémités (y compris les murs inversés) restent incluses.
    const x1 = Number(wall.x1), x2 = Number(wall.x2);
    if ((x1 < left && x2 < left) || (x1 > right && x2 > right)) continue;
    const y1 = Number(wall.y1), y2 = Number(wall.y2);
    if ((y1 < top && y2 < top) || (y1 > bottom && y2 > bottom)) continue;
    const hit = segmentIntersection(ax,ay,bx,by,x1,y1,x2,y2);
    if (hit && (!nearest || hit.t < nearest.t)) nearest = { ...hit, wall };
  }
  return nearest;
}

/** Escalier discret qui suit au plus près la droite entre deux cases. */
export function rangeStairs(c0, r0, c1, r1) {
  const points = [[c0, r0]];
  const nx = Math.abs(c1 - c0), ny = Math.abs(r1 - r0);
  const sx = Math.sign(c1 - c0), sy = Math.sign(r1 - r0);
  let ix = 0, iy = 0, c = c0, r = r0;
  while (ix < nx || iy < ny) {
    const horizontal = iy >= ny || (ix < nx && (0.5 + ix) / Math.max(1, nx) < (0.5 + iy) / Math.max(1, ny));
    if (horizontal) { c += sx; ix++; } else { r += sy; iy++; }
    points.push([c, r]);
  }
  return points;
}

/** Les deux chemins en L possibles entre deux cases. */
export function rangeLPaths(c0, r0, c1, r1) {
  const build = (firstHorizontal) => {
    const out = [[c0, r0]];
    let c = c0, r = r0;
    const addH = () => { while (c !== c1) { c += Math.sign(c1 - c); out.push([c, r]); } };
    const addV = () => { while (r !== r1) { r += Math.sign(r1 - r); out.push([c, r]); } };
    if (firstHorizontal) { addH(); addV(); } else { addV(); addH(); }
    return out;
  };
  return [build(true), build(false)];
}

function tokenDims(token = {}) {
  return {
    w: Math.max(1, Number(token.w ?? token.tokenW ?? token.displayTokenW) || 1),
    h: Math.max(1, Number(token.h ?? token.tokenH ?? token.displayTokenH) || 1),
  };
}

function footprintStepBlocked(c, r, nc, nr, dims, walls) {
  for (let x = 0; x < dims.w; x++) for (let y = 0; y < dims.h; y++) {
    if (rangeWallHit(c + x + .5, r + y + .5, nc + x + .5, nr + y + .5, walls)) return true;
  }
  return false;
}

// Une poussée n’emprunte pas les détours de la marche. Son axe part des
// centres des pions ; pour les grands pions, tout le gabarit doit passer.
export function forcedMoveDestination({ source, target, distance, mode, cols, rows, walls = [], occupied }) {
  const a = tokenDims(source), b = tokenDims(target);
  const x = target.col - source.col + (b.w - a.w) / 2;
  const y = target.row - source.row + (b.h - a.h) / 2;
  const len = Math.hypot(x,y);
  const result = { col:target.col, row:target.row, moved:0 };
  if (!len || !(distance > 0) || !(cols > 0 && rows > 0)) return result;
  const sign = mode === 'pull' ? -1 : 1;
  const dx = Math.sign(Math.round(x / len * sign)), dy = Math.sign(Math.round(y / len * sign));
  // Une diagonale consomme deux cases ; garder la dernière en cas de coût impair.
  const steps = dx && dy ? Math.ceil(distance / 2) : Math.floor(distance);
  for (let i=0; i<steps; i++) {
    const col = result.col + dx, row = result.row + dy;
    if (col < 0 || row < 0 || col+b.w > cols || row+b.h > rows) break;
    if (mode === 'pull' && col < source.col+a.w && col+b.w > source.col
        && row < source.row+a.h && row+b.h > source.row) break;
    if (walls.length && footprintStepBlocked(result.col,result.row,col,row,b,walls)) break;
    if (occupied?.(col,row,b)) break;
    result.col = col;
    result.row = row;
    result.moved++;
  }
  return result;
}

function directFootprintBlocked(token, c, r, dims, walls) {
  for (let x = 0; x < dims.w; x++) for (let y = 0; y < dims.h; y++) {
    if (rangeWallHit(token.col + x + .5, token.row + y + .5, c + x + .5, r + y + .5, walls)) return true;
  }
  return false;
}

function reconstruct(parent, endKey) {
  const path = [];
  let key = endKey;
  while (key != null) {
    const { c, r } = readCell(key);
    path.push([c, r]);
    key = parent.get(key);
  }
  return path.reverse();
}

function bfsMove(token, cols, rows, walls, budget, destination) {
  const dims = tokenDims(token);
  const start = keyOf(token.col, token.row);
  const distance = new Map([[start, 0]]);
  const parent = new Map();
  const queue = [[token.col, token.row]];
  for (let i = 0; i < queue.length; i++) {
    const [c, r] = queue[i];
    const cost = distance.get(keyOf(c, r));
    if (cost >= budget) break;
    for (const [dc, dr] of DIRS) {
      const nc = c + dc, nr = r + dr;
      if (nc < 0 || nr < 0 || nc + dims.w > cols || nr + dims.h > rows) continue;
      const key = keyOf(nc, nr);
      if (distance.has(key) || footprintStepBlocked(c, r, nc, nr, dims, walls)) continue;
      distance.set(key, cost + 1);
      parent.set(key, keyOf(c, r));
      if (key === destination) return { distance, parent };
      queue.push([nc, nr]);
    }
  }
  return { distance, parent };
}

/**
 * Destinations de déplacement d'un token. Les clés représentent le coin haut-gauche
 * de l'empreinte, jamais les cellules internes d'un grand token.
 */
export function rangeMoveCells({ token, cols, rows, remaining, courseExtra = 0, walls = [], mode = 'line', only = null }) {
  const result = new Map();
  const dims = tokenDims(token);
  const normal = Math.max(0, Number(remaining) || 0);
  const far = normal + Math.max(0, Number(courseExtra) || 0);
  // Le clavier et le drag demandent UNE case. Ne pas énumérer tous les
  // itinéraires d'une scène sans limite de déplacement hors combat.
  if (only && (!Number.isInteger(only.c) || !Number.isInteger(only.r) ||
      only.c < 0 || only.r < 0 || only.c + dims.w > cols || only.r + dims.h > rows ||
      Math.abs(only.c-token.col) + Math.abs(only.r-token.row) > far)) return result;
  const destination = only ? keyOf(only.c, only.r) : null;
  const search = mode === 'path' && walls.length
    ? bfsMove(token, cols, rows, walls, far, destination) : null;
  const radius = Math.floor(far);
  const c0 = only?.c ?? Math.max(0, token.col - radius);
  const r0 = only?.r ?? Math.max(0, token.row - radius);
  const c1 = only?.c ?? Math.min(cols-dims.w, token.col + radius);
  const r1 = only?.r ?? Math.min(rows-dims.h, token.row + radius);
  for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) {
    if (c === token.col && r === token.row) continue;
    const manhattan = Math.abs(c - token.col) + Math.abs(r - token.row);
    if (manhattan > far) continue;
    const key = keyOf(c, r);
    if (search) {
      const cost = search.distance.get(key);
      if (cost != null && cost <= far) {
        result.set(key, { c, r, cost, d: cost, kind: cost <= normal ? 'move' : 'course', path: reconstruct(search.parent, key) });
      } else if (manhattan <= normal) {
        result.set(key, { c, r, cost: cost ?? null, d: cost ?? null, kind: 'blocked', path: cost == null ? null : reconstruct(search.parent, key) });
      }
      continue;
    }
    const blocked = walls.length > 0 && directFootprintBlocked(token, c, r, dims, walls);
    if (blocked) {
      if (manhattan <= normal) result.set(key, { c, r, cost: manhattan, d: manhattan, kind: 'blocked', path: rangeStairs(token.col, token.row, c, r) });
      continue;
    }
    result.set(key, { c, r, cost: manhattan, d: manhattan, kind: manhattan <= normal ? 'move' : 'course', path: rangeStairs(token.col, token.row, c, r) });
  }
  return result;
}

export function rangeDestination(options, c, r) {
  return rangeMoveCells({ ...options, only:{c, r} }).get(keyOf(c, r)) ?? null;
}

// Les portées sans obstacle sont connexes en colonne. L'aplat et le
// contour de survol utilisent les mêmes bornes, même au bord de la carte.
function attackColumns({ from, dims = {}, range, cols, rows }, visit) {
  const width = Math.max(1, Number(dims.w) || 1), height = Math.max(1, Number(dims.h) || 1);
  const reach = Math.max(0, Number(range) || 0);
  const left = Math.max(0, Math.ceil(from.col - reach));
  const right = Math.min(cols, from.col + width + reach);
  for (let c = left; c < right; c++) {
    const dx = Math.max(0, from.col - c, c - (from.col + width - 1));
    const radius = reach === 1 ? 1 : reach - dx;
    if (radius < 0) continue;
    const top = Math.max(0, Math.ceil(from.row - radius));
    const end = Math.min(rows, Math.floor(from.row + height - 1 + radius) + 1);
    if (end > top) visit(c, top, end, dx, height);
  }
}

/** Ensemble des cases à portée, hors empreinte source. */
export function rangeAttackCells(options) {
  const out = new Set(), row = options.from.row;
  attackColumns(options, (c, top, end, dx, height) => {
    for (let r = top; r < end; r++) {
      if (dx || r < row || r >= row + height) out.add(keyOf(c, r));
    }
  });
  return out;
}

/** Contour projeté, empreinte incluse, sans matérialiser toutes les cases. */
export function rangeAttackOutline(options) {
  const upper = [], lower = [];
  let right;
  const edge = (points,x,y) => {
    const last = points.at(-1);
    if (last?.[1] === y) return;
    if (last) points.push([x,last[1]]);
    points.push([x,y]);
  };
  attackColumns(options, (c,top,end) => {
    edge(upper,c,top);
    edge(lower,c,end);
    right = c+1;
  });
  if (!upper.length) return [];
  upper.push([right,upper.at(-1)[1]]);
  lower.push([right,lower.at(-1)[1]]);
  return [upper.concat(lower.reverse())];
}

function distanceToTarget(c, r, dims, target, range) {
  const td = tokenDims(target);
  const dx = Math.max(0, Math.max(c, target.col) - Math.min(c + dims.w - 1, target.col + td.w - 1));
  const dy = Math.max(0, Math.max(r, target.row) - Math.min(r + dims.h - 1, target.row + td.h - 1));
  return range === 1 ? Math.max(dx, dy) : dx + dy;
}

/** Cases depuis lesquelles la cible peut être frappée, plus la moins coûteuse. */
export function rangeApproach({ token, target, cells, range, occupied = new Set() }) {
  const dims = tokenDims(token);
  if (distanceToTarget(token.col, token.row, dims, target, range) <= range) return { now: true, cells: new Map(), best: null };
  const candidates = new Map();
  let best = null;
  for (const [key, cell] of cells || []) {
    let collides = false;
    for (let x=0;x<dims.w&&!collides;x++) for (let y=0;y<dims.h;y++) {
      if (occupied.has(keyOf(cell.c+x,cell.r+y))) { collides=true; break; }
    }
    if (cell.kind === 'blocked' || collides) continue;
    if (distanceToTarget(cell.c, cell.r, dims, target, range) > range) continue;
    candidates.set(key, cell);
    if (!best || Number(cell.cost ?? Infinity) < Number(best.cost ?? Infinity)) best = cell;
  }
  return best ? { now: false, cells: candidates, best } : null;
}

/**
 * Transforme un ensemble de cellules en boucles de bord. Les points sont en unités
 * de grille et la dernière coordonnée n'est pas répétée.
 */
export function rangeContour(cellKeys) {
  const cells = new Set([...cellKeys || []].map(value => {
    const { c, r } = readCell(value);
    return keyOf(c, r);
  }));
  const outgoing = new Map();
  const add = (x1, y1, x2, y2) => {
    const key = keyOf(x1, y1);
    if (!outgoing.has(key)) outgoing.set(key, []);
    outgoing.get(key).push([x2, y2]);
  };
  for (const value of cells) {
    const { c, r } = readCell(value);
    if (!cells.has(keyOf(c, r - 1))) add(c, r, c + 1, r);
    if (!cells.has(keyOf(c + 1, r))) add(c + 1, r, c + 1, r + 1);
    if (!cells.has(keyOf(c, r + 1))) add(c + 1, r + 1, c, r + 1);
    if (!cells.has(keyOf(c - 1, r))) add(c, r + 1, c, r);
  }
  const used = new Set(), loops = [];
  const edgeKey = (a, b) => `${a[0]},${a[1]}>${b[0]},${b[1]}`;
  for (const [startKey, ends] of outgoing) for (const end of ends) {
    const start = readCell(startKey), first = [start.c, start.r];
    if (used.has(edgeKey(first, end))) continue;
    const raw = [first];
    let from = first, to = end;
    while (true) {
      used.add(edgeKey(from, to));
      if (to[0] === first[0] && to[1] === first[1]) break;
      raw.push(to);
      const choices = outgoing.get(keyOf(to[0], to[1])) || [];
      const next = choices.find(candidate => !used.has(edgeKey(to, candidate)));
      if (!next) break;
      from = to; to = next;
    }
    if (raw.length < 3) continue;
    const merged = raw.filter((point, index) => {
      const prev = raw[(index - 1 + raw.length) % raw.length];
      const next = raw[(index + 1) % raw.length];
      return !((prev[0] === point[0] && point[0] === next[0]) || (prev[1] === point[1] && point[1] === next[1]));
    });
    loops.push(merged);
  }
  return loops;
}

// Le choix d'une cible et celui d'une action sont interchangeables. Ces règles
// concernent les cibles directes : une zone se vérifie sur son point de pose.
export function directTargetIssue(option, target, self, distance) {
  if (option.targetSelf) return '';
  if (option.friendlyOnly && target.type === 'enemy') return 'Cette action nécessite une cible alliée.';
  if (option.hostileOnly && target.type !== 'enemy') return 'Cette action nécessite une cible ennemie.';
  if (self && !(option.friendlyOnly || option.isHeal || option.isRegen || option.isEnchant
    || option.isCaSort || option.isUtil || option._itemAction)) {
    return 'Choisis une autre cible que le lanceur.';
  }
  const range = option.portee ?? 1;
  return distance > range ? `Hors de portée (${distance} cases, portée : ${range}).` : '';
}

// Préférer le dessus de la case, puis le dessous ou les côtés, sans recouvrir
// la destination elle-même, le pupitre, la légende ou les autres pions.
export function rangeHintPosition({x,y,cell,w,h,width,height,avoid = []}) {
  const offset = 8, side = cell/2 + offset, middle = y+cell/2;
  const options = [[x,y-offset],[x,y+cell+offset+h],[x+side+w/2,middle+h/2],[x-side-w/2,middle+h/2],
    [x,y-offset-h-4],[x,y+cell+offset+2*h+4]];
  let best, score = Infinity;
  for (const [px,py] of options) {
    const cx = Math.max(w/2+5,Math.min(width-w/2-5,px));
    const bottom = Math.max(h+5,Math.min(height-5,py));
    const left = cx-w/2, right = cx+w/2, top = bottom-h;
    let cost = Math.abs(cx-px) + Math.abs(bottom-py);
    if (left<x+cell/2 && right>x-cell/2 && top<y+cell && bottom>y) cost+=1e6;
    for (const b of avoid) {
      cost += Math.max(0, Math.min(right,b.right)-Math.max(left,b.left)+3)
        * Math.max(0, Math.min(bottom,b.bottom)-Math.max(top,b.top)+3);
    }
    if (cost < score) { best = {x:Math.round(cx), y:Math.round(bottom)}; score=cost; }
    if (!cost) break;
  }
  return best;
}
