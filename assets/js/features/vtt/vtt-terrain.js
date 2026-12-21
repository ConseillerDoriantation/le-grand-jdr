// Terrains de sort : index local des annotations déjà reçues pour la scène.
// Le même masque discret sert au placement, aux collisions, au rendu et aux états.
import { _cellInShape } from '../../shared/spell-zones.js';
import { effectIsActive } from './vtt-effect-clock.js';

export function terrainCells(zone, cell) {
  const cols = Math.round(zone.w / cell), rows = Math.round(zone.h / cell);
  if (!(cols > 0 && rows > 0 && cols <= 9 && rows <= 9)
    || !Number.isFinite(zone.x) || !Number.isFinite(zone.y)) return [];
  const left = Math.round((zone.x - zone.w/2) / cell);
  const top = Math.round((zone.y - zone.h/2) / cell);
  const cells = [];
  for (let x=0;x<cols;x++) for (let y=0;y<rows;y++) {
    if (_cellInShape(zone.shape,x,y,cols,rows,zone.coneDir || 'down')) cells.push([left+x,top+y]);
  }
  return cells;
}

const key = (x,y) => x+':'+y;
export function terrainScene(zones, pageId, turn, cell) {
  const solid = new Set(), ground = new Map(), walls = [];
  for (const zone of zones) {
    if (zone?.type !== 'spellzone' || !zone.terrain || zone.pageId !== pageId
      || !(zone.startRound <= turn && turn <= zone.expiresAtRound)) continue;
    for (const [x,y] of terrainCells(zone,cell)) {
      const k = key(x,y);
      if (zone.terrain === 'wall') solid.add(k);
      if ((zone.terrain === 'ground' || zone.terrain === 'dome') && zone.condition) {
        if (!ground.has(k)) ground.set(k,[]);
        ground.get(k).push(zone);
      }
    }
  }
  // Seulement le pourtour des cases pleines, sans segments intérieurs.
  for (const k of solid) {
    const [x,y] = k.split(':').map(Number);
    const edge = (x1,y1,x2,y2) => walls.push({x1,y1,x2,y2,type:'wall',blocksMovement:true});
    if (!solid.has(key(x-1,y))) edge(x,y,x,y+1);
    if (!solid.has(key(x+1,y))) edge(x+1,y,x+1,y+1);
    if (!solid.has(key(x,y-1))) edge(x,y,x+1,y);
    if (!solid.has(key(x,y+1))) edge(x,y+1,x+1,y+1);
  }
  return {pageId,turn,solid,ground,walls};
}

export function terrainBlocked(scene, col, row, {w=1,h=1} = {}) {
  if (!scene?.solid.size) return false;
  for (let dx=0;dx<w;dx++) for (let dy=0;dy<h;dy++) {
    if (scene.solid.has(key(Number(col)+dx,Number(row)+dy))) return true;
  }
  return false;
}

// Priorité à la bénédiction la plus longue ou au sol le plus difficile.
const priority = z => z.terrain === 'dome' ? z.expiresAtRound : z.dc;

export function groundsAt(scene, token, {w=1,h=1} = {}) {
  if (!scene?.ground.size || !token?.id || token.pageId !== scene.pageId) return [];
  const found = new Map();
  for (let i=0;i<w;i++) for (let j=0;j<h;j++) {
    const zones = scene.ground.get(key(Number(token.col)+i,Number(token.row)+j));
    if (!zones) continue;
    for (const zone of zones) {
      const current = found.get(zone.condition);
      if (!current || priority(zone) > priority(current) || (priority(zone) === priority(current) && zone.id < current.id)) {
        found.set(zone.condition,zone);
      }
    }
  }
  return [...found.values()];
}

// Projection en lecture : les états de la fiche ont priorité et gardent leur
// propre durée. Ne jamais copier les bonus du terrain dans les données du pion.
export function withTerrainConditions(token, exposures, round) {
  const conditions = Array.isArray(token?.conditions) ? token.conditions : [];
  const extra = [];
  for (const {zone,lib,affected} of exposures) {
    if (!affected || conditions.some(c => c.id === lib.id && effectIsActive(c,round))) continue;
    extra.push({ id:lib.id, terrain:true, dome:zone.terrain === 'dome', source:zone.label, expiresAtRound:zone.expiresAtRound });
  }
  return extra.length ? {...token,conditions:[...conditions,...extra]} : token;
}

// Un seul jet de sauvegarde par pion, tour et état, partagé par tous les clients.
// Ni clic, ni sortie/retour, ni reconnexion ne redonnent un dé. Le numéro de
// scène et le tour des effets sont communs, sans écriture au déplacement.
export function terrainDice(scene,tokenId,condition) {
  const seed = JSON.stringify([scene.pageId,scene.turn,tokenId,condition]);
  let h = 2166136261;
  for (let i=0;i<seed.length;i++) h = Math.imul(h ^ seed.charCodeAt(i),16777619);
  const die = n => {
    n = Math.imul(n ^ (n >>> 16),0x7feb352d);
    n = Math.imul(n ^ (n >>> 15),0x846ca68b);
    return 1 + (((n ^ (n >>> 16)) >>> 0) % 20);
  };
  return [die(h),die(h ^ 0x9e3779b9)];
}

// Vérification commune à l’aperçu et à la validation, y compris les poses
// multiples. Un mur ne peut ni engloutir un pion, ni être posé sur un autre.
export function terrainPlacementIssue(kind, zones, page, scene, tokens, cell) {
  const covered = new Set();
  for (const zone of zones) {
    const cells = terrainCells(zone,cell);
    if (!cells.length) return 'Forme de terrain invalide.';
    for (const [x,y] of cells) {
      if (x < 0 || y < 0 || x >= page.cols || y >= page.rows) return 'Place toute la zone sur la carte.';
      const k = key(x,y);
      if (covered.has(k)) return 'Sépare les zones de ce sort.';
      if (scene?.solid.has(k)) return 'Un mur occupe déjà cette case.';
      if (kind === 'wall' && tokens.some(t => x >= t.col && x < Number(t.col)+(t.w || 1) && y >= t.row && y < Number(t.row)+(t.h || 1))) {
        return 'Le mur doit être posé sur des cases libres.';
      }
      covered.add(k);
    }
  }
  return '';
}
