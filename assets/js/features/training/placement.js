export function trainingCell({ x, y }, stage, cellSize) {
  return {
    col: Math.floor((x - stage.x()) / stage.scaleX() / cellSize),
    row: Math.floor((y - stage.y()) / stage.scaleY() / cellSize),
  };
}

export function canPlace(pos, { cols, rows }, tokens = [], blocks = []) {
  const { col, row, size = 1 } = pos;
  if (![col, row, size].every(Number.isInteger) || size < 1) return false;
  if (col < 0 || row < 0 || col + size > cols || row + size > rows) return false;
  const overlaps = t => {
    const span = Math.max(1, Number(t.size) || 1);
    return col < t.col + span && col + size > t.col && row < t.row + span && row + size > t.row;
  };
  return !blocks.some(overlaps) && !tokens.some(overlaps);
}

export function obstacleWalls(blocks = []) {
  const set = new Set(blocks.map(({ col, row }) => `${col},${row}`));
  const has = (c, r) => set.has(`${c},${r}`);
  const walls = [];
  const add = (kind, x, y) => {
    const id = `${kind}:${x},${y}`;
    const [x2, y2] = kind === 'h' ? [x + 1, y] : [x, y + 1];
    walls.push({ id, type: 'wall', x1: x, y1: y, x2, y2 });
  };
  for (const key of set) {
    const [c, r] = key.split(',').map(Number);
    if (!has(c, r - 1)) add('h', c, r);
    if (!has(c, r + 1)) add('h', c, r + 1);
    if (!has(c - 1, r)) add('v', c, r);
    if (!has(c + 1, r)) add('v', c + 1, r);
  }
  return walls.sort((a, b) => a.id.localeCompare(b.id));
}
