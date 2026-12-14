/**
 * Calcule les dimensions de grille nécessaires pour conserver toutes les
 * images de scène à leur position et à leur taille actuelles. L'origine de la
 * scène reste (0, 0) : la grille s'étend jusqu'aux bords les plus éloignés.
 */
export function sceneGridSizeForImages(images, { min = 8, max = 200 } = {}) {
  const placed = (Array.isArray(images) ? images : []).filter(image => image && typeof image === 'object');
  if (!placed.length) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxRight = 0;
  let maxBottom = 0;
  for (const image of placed) {
    const x = Number.isFinite(Number(image.x)) ? Number(image.x) : 0;
    const y = Number.isFinite(Number(image.y)) ? Number(image.y) : 0;
    const w = Math.max(1, Number.isFinite(Number(image.w)) ? Number(image.w) : 1);
    const h = Math.max(1, Number.isFinite(Number(image.h)) ? Number(image.h) : 1);
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxRight = Math.max(maxRight, x + w);
    maxBottom = Math.max(maxBottom, y + h);
  }

  const clamp = value => Math.max(min, Math.min(max, Math.ceil(value)));
  return {
    cols: clamp(maxRight),
    rows: clamp(maxBottom),
    imageCount: placed.length,
    minX,
    minY,
    maxRight,
    maxBottom,
    hasNegativeOrigin: minX < 0 || minY < 0,
    clippedByLimit: maxRight > max || maxBottom > max,
  };
}

// Les anciennes scènes prenaient la première image pour fond. Une image ajoutée
// explicitement comme décor ne doit pas devenir le fond après son retrait.
export function sceneBackdrop(images = []) {
  return images.find(image => image?.role === 'background')
    || images.find(image => image && image.role !== 'overlay' && image.layer !== 'fg')
    || null;
}

// L’ancien format ne distinguait le fond que par sa place dans le tableau.
// Le mémoriser avant le premier déplacement évite de changer aussi la vignette.
export function withSceneImageRoles(images) {
  const base = sceneBackdrop(images);
  return images.map(img => img.role ? img : { ...img, role:img === base ? 'background' : 'overlay' });
}

// La pile affiche le dessus en premier. Conserver les emplacements du plan
// opposé : une image d'avant-plan ne coupe jamais l'ordre des décors de fond.
export function moveSceneImage(images, id, offset) {
  const target = images.find(img => img.id === id);
  if (!target || target.placementLocked || !Number.isInteger(offset)) return images;
  const front = target.layer === 'fg';
  const work = withSceneImageRoles(images);
  const stack = work.filter(img => (img.layer === 'fg') === front);
  const from = stack.findIndex(img => img.id === id);
  const to = Math.max(0, Math.min(stack.length - 1,from - offset));
  if (from === to) return images;
  stack.splice(to,0,stack.splice(from,1)[0]);
  let cursor = 0;
  return work.map(img => (img.layer === 'fg') === front ? stack[cursor++] : img);
}

export function replaceSceneBackdrop(images, image, { cols, rows }) {
  const current = sceneBackdrop(images);
  const rest = images.filter(entry => entry !== current);
  if (!image) return rest;
  return [{ ...image, id:current?.id || image.id, role:'background', layer:'bg', x:0, y:0, w:cols, h:rows }, ...rest];
}

// Cases entières, sans déborder ni masquer tout le fond. Le décalage évite de
// poser les ajouts successifs exactement les uns sur les autres.
export function sceneImagePlacement({cols, rows}, ratio = 1, index = 0, fit = false) {
  const aspect = Number.isFinite(ratio) && ratio > 0 ? ratio : 1;
  const scale = Math.min(cols / aspect, rows) * (fit ? 1 : .4);
  const w = Math.max(1, Math.round(scale * aspect));
  const h = Math.max(1, Math.round(scale));
  const dx = (cols - w) / 2, dy = (rows - h) / 2;
  const offset = fit ? 0 : [0, -1, 1, -1, 1][index % 5];
  return { x:Math.round(dx * (1 + offset * .65)), y:Math.round(dy * (1 + (index % 5 < 3 ? offset : -offset) * .65)), w, h };
}

// Poignée inférieure droite de l'aperçu. La largeur et la hauteur
// s'expriment en cases entières ; ne pas déplacer le coin déjà calé.
export function sizeSceneImage({cols,rows}, rect, dx, dy, ratio = null) {
  const maxW = Math.max(1,cols-rect.x), maxH = Math.max(1,rows-rect.y);
  const bounded = (value,max) => Math.min(max,Math.max(1,Math.round(value)));
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return {w:bounded(rect.w + dx,maxW), h:bounded(rect.h + dy,maxH)};
  }
  const byWidth = Math.abs(dx) >= Math.abs(dy);
  const requested = byWidth ? (rect.w + dx) / ratio : rect.h + dy;
  const scale = Math.min(requested,maxH,maxW / ratio);
  return {w:bounded(scale * ratio,maxW), h:bounded(scale,maxH)};
}
