// Une entrée contient seulement les objets touchés. On ne restaure jamais une
// ancienne copie du tableau entier : entre-temps d'autres portes ont pu changer.
function same(a, b) {
  if (a === b) return true;
  if (!a || !b || Object.keys(a).length !== Object.keys(b).length) return false;
  return Object.keys(a).every(k => a[k] === b[k]);
}

export function sceneEdits(field, before, after) {
  const previous = new Map(before.map((item, index) => [item.id, { item, index }]));
  const next = new Map(after.map((item, index) => [item.id, { item, index }]));
  const ids = new Set([...previous.keys(), ...next.keys()]);
  const changes = [];
  for (const id of ids) {
    const from = previous.get(id);
    const to = next.get(id);
    if (!same(from?.item, to?.item)) changes.push({ id, from, to });
  }
  return { field, changes };
}

export function restoreSceneEdit(items, entry, undo) {
  const change = new Map();
  const add = [];
  const live = new Map(items.map(item => [item.id, item]));
  for (const { id, from, to } of entry.changes) {
    const [expected, wanted] = undo ? [to, from] : [from, to];
    if (!same(live.get(id), expected?.item)) return null;
    if (expected) change.set(id, wanted?.item);
    else if (wanted) add.push(wanted);
  }
  const result = items.map(item => change.has(item.id) ? change.get(item.id) : item).filter(Boolean);
  for (const { item, index } of add.sort((a,b) => a.index - b.index)) result.splice(index, 0, item);
  return result;
}

// Le rectangle est borné au plateau même quand le pointeur a fini dans la marge.
export function sceneBox(start, end, page) {
  const box = (a,b,limit) => [Math.max(0, Math.min(a,b)), Math.min(limit, Math.max(a,b))];
  const [x,x2] = box(start.col, end.col, page.cols || 24);
  const [y,y2] = box(start.row, end.row, page.rows || 18);
  const w = +(x2-x).toFixed(3);
  const h = +(y2-y).toFixed(3);
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

export function roomEdges({ x,y,w,h }) {
  const a = +(x+w).toFixed(3);
  const b = +(y+h).toFixed(3);
  return [[x,y,a,y], [a,y,a,b], [a,b,x,b], [x,b,x,y]];
}

// Percer une ouverture sur un mur droit conserve les deux jambages. Un mur
// derrière une porte ouverte continuerait sinon à bloquer les déplacements.
export function insertStructure(walls, segment, id) {
  const { x1, y1, x2, y2, type } = segment;
  const length = Math.hypot(x2-x1, y2-y1);
  if (!length) return null;
  let index = -1;
  let start, end;
  const epsilon = 0.001;
  for (const [i, w] of walls.entries()) {
    const dx = w.x2 - w.x1, dy = w.y2 - w.y1;
    const size = Math.hypot(dx, dy);
    if (!size) continue;
    const distance = (x,y) => Math.abs((x-w.x1)*dy-(y-w.y1)*dx)/size;
    if (distance(x1,y1) > epsilon || distance(x2,y2) > epsilon) continue;
    const projection = (x,y) => ((x-w.x1)*dx+(y-w.y1)*dy)/size;
    const points = [{x:x1,y:y1,t:projection(x1,y1)}, {x:x2,y:y2,t:projection(x2,y2)}].sort((a,b) => a.t-b.t);
    const [a,b] = points;
    if (b.t < epsilon || a.t > size-epsilon) continue;
    if (type === 'wall' || w.type !== 'wall' || index >= 0 || a.t < -epsilon || b.t > size+epsilon) return null;
    index = i;
    if (a.t > epsilon) start = { ...w, x2:a.x, y2:a.y };
    if (b.t < size-epsilon) end = { ...w, id:id(), x1:b.x, y1:b.y };
  }
  if (index < 0) return [...walls, segment];
  return [...walls.slice(0,index), ...[start,segment,end].filter(Boolean), ...walls.slice(index+1)];
}

// L'outil d'ajustement distingue les poignées (sommet) du corps du segment.
// Chercher dans l'espace du plateau rend la même poignée utilisable à tout zoom.
export function structureGrip(walls, x, y, radius) {
  let nearest = null, best = radius;
  for (const w of walls) {
    for (const end of [1,2]) {
      const distance = Math.hypot(w[`x${end}`] - x, w[`y${end}`] - y);
      if (distance > best) continue;
      nearest = {id:w.id, end};
      best = distance;
    }
  }
  if (nearest) return nearest;
  for (const w of walls) {
    const dx = w.x2-w.x1, dy = w.y2-w.y1;
    const t = ((x-w.x1)*dx+(y-w.y1)*dy)/(dx*dx+dy*dy || 1);
    if (t <= 0 || t >= 1) continue;
    const distance = Math.hypot(x - w.x1 - dx*t, y - w.y1 - dy*t);
    if (distance > best) continue;
    nearest = {id:w.id, end:0};
    best = distance;
  }
  return nearest;
}

export function adjustStructure(walls, grip, dx, dy, page, joined = true, check = true) {
  const picked = walls.find(w => w.id === grip.id);
  if (!picked || !Number.isFinite(dx+dy)) return null;
  const vertices = (grip.end ? [grip.end] : [1,2]).map(i => [picked[`x${i}`],picked[`y${i}`]]);
  for (const [x,y] of vertices) {
    dx = Math.max(-x, Math.min(dx,(page.cols || 24)-x));
    dy = Math.max(-y, Math.min(dy,(page.rows || 18)-y));
  }
  if (!dx && !dy) return walls;
  const changed = [];
  const result = walls.map(w => {
    if (w !== picked && !joined) return w;
    let next = w;
    for (const i of [1,2]) {
      const x = w[`x${i}`], y = w[`y${i}`];
      if (!vertices.some(([u,v]) => Math.abs(x-u) < .001 && Math.abs(y-v) < .001)) continue;
      if (next === w) { next = {...w}; changed.push(next); }
      next[`x${i}`] = +(x+dx).toFixed(3);
      next[`y${i}`] = +(y+dy).toFixed(3);
    }
    return next;
  });
  // Un coin peut bouger, jamais faire disparaître son voisin ou refermer
  // par superposition une ouverture existante. Vérification au lâcher seulement.
  if (check) for (const w of changed) {
    if (!insertStructure(result.filter(other => other !== w), {...w, type:'wall'})) return null;
  }
  return result;
}
