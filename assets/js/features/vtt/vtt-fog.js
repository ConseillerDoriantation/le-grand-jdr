// ══════════════════════════════════════════════════════════════════════════════
// VTT-FOG.JS — Éclairage dynamique · Murs · Portes · Sources lumineuses
//
// Principe :
//  • Les murs (wall/door/window) sont stockés dans le document page Firestore
//    sous forme de segments en coordonnées grille (coins entiers).
//  • Le fog est un canvas offscreen (noir α=0.9) dont on découpe les zones
//    visibles via globalCompositeOperation = 'destination-out'.
//  • Algorithme de visibilité : Radial Sweep (polygone de visibilité).
//  • Brouillard partagé : chaque client calcule le même masque (union des
//    personnages de la page et des sources lumineuses).
//  • La vision de chaque personnage est bornée en cases, même sans lumière.
//  • Fenêtres : transparentes à la LOS, bloquent le déplacement.
// ══════════════════════════════════════════════════════════════════════════════
import { updateDoc } from '../../config/firebase.js';
import { showNotif }  from '../../shared/notifications.js';
import { VS } from './vtt-state.js';
import { VTT_STRUCTURE_STYLE, VTT_WALL_TYPES, vttWallState } from './vtt-wall-utils.js';
import {
  disposeGmPlan, followGmPlan, drawGmPlan, gmPlanCount, gmPlanHistory, restoreGmPlan,
  startMarker, previewMarker, placeMarker, removeSelectedMarker, monitorPrivateZones,
} from './vtt-gm-plan.js';
import { sceneEdits, restoreSceneEdit, sceneBox, structureGrip, adjustStructure, roomEdges, insertStructure } from './vtt-scene-edits.js';
import { traceMeasure } from './vtt-tracing.js';
import {
  fogGeometrySignature,
  fogHasUnlimitedVision,
  fogRasterCellSize,
  fogSharedVisionTokens,
  fogVisionFeatherCells,
  fogVisionRadiusCells,
} from './vtt-fog-performance.js';

// ── État module ───────────────────────────────────────────────────────────────
let _CELL       = 70;
let _stage      = null;
let _fogLayer   = null;   // Konva.Layer pour le masque de brouillard
let _wallsLayer = null;   // Konva.Layer pour les visuels mur/porte/fenêtre
let _floorLayer = null;
let _planLayer = null;
let _zoomControls = [];
let _zoomTargets = [];
let _tokenLayer = null;   // Konva.Layer des tokens, masqués hors LOS côté joueur
let _onSightChange = null;
let _mapPress = null;

let _editMode   = false;  // éditeur de murs actif ?
let _editTool   = 'wall';
let _sight = null; // aperçu de visibilité local au MJ
let _editPane = 'walls';
let _placeHistory = [], _redoHistory = [];
const _historyByPage = new Map();
let _dragComplete = false;
let _gridMode = 'auto';
let _joinHandles = true;
let _drawStart  = null;   // {col,row} — début du segment en cours de tracé
let _preview    = null;   // Konva.Line de prévisualisation
let _selectedId = null;   // id du segment/lumière sélectionné
let _ctxMenu    = null;   // div du menu contextuel actif
let _stageEvts  = {};     // {event: fn} — listeners de l'éditeur, pour nettoyage
let _page       = null;   // référence TOUJOURS à jour vers la page active (évite closures stales)
let _structureTip = null; // tooltip DOM des structures (hors mode édition)
const _discoveredLocks = new Set(); // découverte locale, valable pour la session VTT
const _shownLockMedallions = new Set(); // animation d'apparition une seule fois

let _fogPending = false;  // debounce requestAnimationFrame
let _fogPendingArgs = null; // le dernier état demandé gagne pendant la frame
let _snapDot    = null;   // indicateur d'aimantation pendant l'édition
let _playerFogCanvas = null; // masque courant pour les interactions et tokens hors LOS
let _playerFogContext = null; // contexte mis en cache (évite getContext par token)
let _fogImageNode = null;    // nœud Konva.Image persistant du fog (réutilisé → pas de clignotement)
let _fogGeometryKey = '';    // évite de recalculer la LOS pour un simple changement de PV/PM

let _pgRefFn = null;      // (pageId) → Firestore DocumentReference

// ── Constantes ────────────────────────────────────────────────────────────────
const FOG_RGB         = '3,8,18'; // bleu-noir, cohérent avec le fond du VTT
const FOG_ALPHA       = 0.985;    // opaque sans produire un aplat noir brutal
let _adminOpacity = .48;
const FOG_TOKEN_VISIBLE_ALPHA = 210; // évite de révéler un token dans l'extrême bord sombre du fondu
const LIGHT_DEF_R = 5;              // rayon par défaut des sources (cases)
let _lightRadius = LIGHT_DEF_R;

// Lumières de sort (fournies par vtt.js) : { x, y, radius } en cases (centre).
// S'ajoutent aux sources posées par le MJ, sans écrire dans la page.
let _spellLightProvider = null;
export function fogSetSpellLightProvider(fn) { _spellLightProvider = typeof fn === 'function' ? fn : null; }
function _spellLightsFor(page, tokens) {
  try { return (_spellLightProvider?.(page, tokens) || []).filter(l => Number(l?.radius) > 0); }
  catch { return []; }
}

const EDIT_COLOR = { wall:'#c5d3e6', room:'#c5d3e6', door:'#ffb866', window:'#67dff9', light:'#fbbf24', hide:'#bfadff', reveal:'#60dec4' };
const _isFogTool = tool => tool === 'hide' || tool === 'reveal';

// ═══════════════════════════════════════════════════════════════════════════════
// MATH
// ═══════════════════════════════════════════════════════════════════════════════

/** Distance t > 0 le long du rayon (ox,oy)+(t*rdx,t*rdy) jusqu'au segment (ax,ay)-(bx,by), ou null. */
function _raySegT(ox, oy, rdx, rdy, ax, ay, bx, by) {
  const sdx = bx - ax, sdy = by - ay;
  const d = rdx * sdy - rdy * sdx;
  if (Math.abs(d) < 1e-10) return null;
  const t = ((ax - ox) * sdy - (ay - oy) * sdx) / d;
  const u = ((ax - ox) * rdy - (ay - oy) * rdx) / d;
  if (t > 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) return t;
  return null;
}

// ═══════════════════════════════════════════════════════════════════════════════
// ALGORITHME DE VISIBILITÉ — Radial Sweep
// ═══════════════════════════════════════════════════════════════════════════════

/**
 * Calcule le polygone de visibilité depuis (ox, oy) dans un espace W×H pixels.
 * @param {number} ox - x de l'observateur (pixels)
 * @param {number} oy - y de l'observateur (pixels)
 * @param {Array}  blockers - [{x1,y1,x2,y2}] en pixels (murs opaques)
 * @param {number} W - largeur de la carte (pixels)
 * @param {number} H - hauteur de la carte (pixels)
 * @returns {Array} [{x,y}] — sommets du polygone, triés par angle
 */
// Soude les extrémités très proches sur un point canonique commun.
// Évite qu'un rayon "passe entre" deux murs censés se toucher (drift float).
function _weldBlockers(blockers, tol) {
  const unique = [];
  const find = (x, y) => {
    for (const u of unique) {
      if (Math.abs(u.x - x) <= tol && Math.abs(u.y - y) <= tol) return u;
    }
    const np = { x, y }; unique.push(np); return np;
  };
  return blockers.map(b => {
    const a = find(b.x1, b.y1);
    const c = find(b.x2, b.y2);
    return { x1: a.x, y1: a.y, x2: c.x, y2: c.y };
  });
}

function _visPoly(ox, oy, blockers, W, H, weldTolerance = _CELL / 20) {
  // EPS angulaire augmenté : 0.0005 rad ≈ 0.029°, latéral ≈ 0.5px à 1000px.
  // Assez grand pour que les rayons "+/-EPS" passent réellement de part et d'autre d'un coin,
  // assez petit pour ne pas fusionner deux coins voisins.
  const EPS = 5e-4;
  // Soude les bouts de murs voisins (tolérance = 1/20 de case) pour éliminer les "fentes" sub-pixel
  blockers = _weldBlockers(blockers, weldTolerance);

  const boundary = [
    { x1:0, y1:0, x2:W, y2:0 },
    { x1:W, y1:0, x2:W, y2:H },
    { x1:W, y1:H, x2:0, y2:H },
    { x1:0, y1:H, x2:0, y2:0 },
  ];
  const all = [...blockers, ...boundary];

  // Angles vers tous les coins de segments.
  // IMPORTANT : tous les angles doivent être dans la plage [-π, π] (= la plage de atan2).
  // Sinon le tri place certains sommets à la mauvaise position et le polygone
  // se referme avec une arête fantôme qui crée un wedge sombre dans la vision.
  const angles = [];
  for (const a of [-Math.PI/2, 0, Math.PI/2, Math.PI]) {
    angles.push(a-EPS, a, a+EPS);
  }
  for (const s of all) {
    for (const p of [{x:s.x1,y:s.y1},{x:s.x2,y:s.y2}]) {
      const a = Math.atan2(p.y - oy, p.x - ox);
      angles.push(a-EPS, a, a+EPS);
    }
  }

  // Pour chaque angle, intersecter avec le segment le plus proche
  const pts = [];
  for (const angle of angles) {
    const dx = Math.cos(angle), dy = Math.sin(angle);
    let minT = Infinity, hit = null;
    for (const s of all) {
      const t = _raySegT(ox, oy, dx, dy, s.x1, s.y1, s.x2, s.y2);
      if (t !== null && t < minT) { minT = t; hit = { x: ox + dx*t, y: oy + dy*t }; }
    }
    if (hit) pts.push({ angle, x: hit.x, y: hit.y });
  }

  pts.sort((a, b) => a.angle - b.angle);
  return pts;
}

// ═══════════════════════════════════════════════════════════════════════════════
// GÉNÉRATION DU CANVAS FOG
// ═══════════════════════════════════════════════════════════════════════════════

function _buildFogCanvas(page, tokens, isAdmin = false, point = null) {
  // Le masque n'a pas besoin de la résolution complète de la battlemap. Konva
  // l'affiche ensuite aux dimensions monde. Sur une scène 200 x 200, on passe
  // d'un canvas 14 000 x 14 000 à ~2 000 x 2 000, sans modifier la grille.
  const C = fogRasterCellSize(page.cols || 24, page.rows || 18, _CELL);
  const W = Math.ceil((page.cols || 24) * C);
  const H = Math.ceil((page.rows || 18) * C);
  const fogEnabled = !!page.fogEnabled;

  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently:!isAdmin });

  // Si l'éclairage dynamique est activé : masque noir partout puis cutout LOS.
  // Sinon : canvas transparent — seul le brouillard manuel s'y dépose.
  if (fogEnabled) {
    ctx.fillStyle = `rgba(${FOG_RGB},${isAdmin ? 1 : FOG_ALPHA})`;
    ctx.fillRect(0, 0, W, H);
  }

  if (fogEnabled) {
    // Segments bloquants LOS : murs + portes fermées.
    // Les fenêtres (ouvertes OU fermées) laissent toujours passer la vision.
    const walls = (page.walls || []).concat(VS.terrain?.pageId === page.id ? VS.terrain.walls : []);
    const blockers = walls
      .filter(w => vttWallState(w).blocksVision)
      .map(w => ({ x1: w.x1*C, y1: w.y1*C, x2: w.x2*C, y2: w.y2*C }));

    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'rgba(0,0,0,1)';

    const fillPoly = poly => {
      if (poly.length < 3) return;
      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let i = 1; i < poly.length; i++) ctx.lineTo(poly[i].x, poly[i].y);
      ctx.closePath();
      ctx.fill();
    };
    const fillPolyClipped = (poly, cx, cy, r, feather = 0) => {
      if (poly.length < 3) return;
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI*2); ctx.clip();
      if (feather > 0) {
        const innerRadius = Math.max(0, r - Math.min(feather, r));
        const gradient = ctx.createRadialGradient(cx, cy, innerRadius, cx, cy, r);
        gradient.addColorStop(0, 'rgba(0,0,0,1)');
        gradient.addColorStop(0.45, 'rgba(0,0,0,.82)');
        gradient.addColorStop(0.78, 'rgba(0,0,0,.34)');
        gradient.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = gradient;
      }
      fillPoly(poly);
      ctx.restore();
    };

    const lights = [...(page.lightSources || []), ..._spellLightsFor(page, tokens)];

    // Les sources posées éclairent réellement leur halo pour tous les joueurs.
    // Leur LOS propre respecte les murs et rejoint la vision partagée du groupe.
    for (const ls of lights) {
      const lx = ls.x * C, ly = ls.y * C;
      const radiusCells = Math.max(1, Number(ls.radius) || LIGHT_DEF_R);
      const r = radiusCells * C;
      fillPolyClipped(
        _visPoly(lx, ly, blockers, W, H, C / 20),
        lx, ly, r, fogVisionFeatherCells(radiusCells) * C,
      );
    }

    const playerToks = point ? [point] : fogSharedVisionTokens(page, tokens);

    for (const tok of playerToks) {
      const tw = tok.tokenW ?? tok.tokenSize ?? 1;
      const th = tok.tokenH ?? tok.tokenSize ?? 1;
      const ox = (tok.col + tw * 0.5) * C;
      const oy = (tok.row + th * 0.5) * C;
      const poly = _visPoly(ox, oy, blockers, W, H, C / 20);
      if (fogHasUnlimitedVision(page, tok)) {
        fillPoly(poly);
      } else {
        const radiusCells = fogVisionRadiusCells(page, tok);
        fillPolyClipped(poly, ox, oy, radiusCells * C, fogVisionFeatherCells(radiusCells) * C);
      }
    }
  }

  // ── Brouillard de guerre manuel ─────────────────────────────────────────
  // Le dernier rectangle l'emporte. Peindre directement dans le masque évite
  // trois canevas de la taille de la carte à chaque déplacement d'un token.
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = `rgba(${FOG_RGB},${isAdmin ? 1 : FOG_ALPHA})`;
  for (const op of page.fogOps || []) {
    const x = op.x * C, y = op.y * C, w = op.w * C, h = op.h * C;
    ctx.clearRect(x,y,w,h);
    if (op.type === 'hide') ctx.fillRect(x,y,w,h);
  }
  return canvas;
}

// ═══════════════════════════════════════════════════════════════════════════════
// API PUBLIQUE — Initialisation + mise à jour du fog
// ═══════════════════════════════════════════════════════════════════════════════

export function fogDispose() {
  _leaveSightTest();
  disposeGmPlan();
  document.removeEventListener('keydown', _fogKeydown);
  fogToggleEditMode(false);
  _stage?.off?.('scaleXChange.vttFogLocks');
  _structureTip?.remove(); _structureTip = null;
  _stage = _page = _fogLayer = _wallsLayer = _tokenLayer = _floorLayer = _planLayer = null;
  _onSightChange = _mapPress = null;
  window.removeEventListener('blur', _cancelStructureGesture);
  window.removeEventListener('mouseup', _finishOutside);
  _zoomControls = []; _zoomTargets = [];
  _playerFogCanvas = _playerFogContext = _fogImageNode = null;
  _fogPendingArgs = null;
  _placeHistory = []; _redoHistory = [];
  _historyByPage.clear();
}

export function fogInit(stage, layers, CELL, onSightChange, mapPress) {
  _onSightChange = onSightChange;
  _mapPress = mapPress;
  window.addEventListener('blur', _cancelStructureGesture);
  window.addEventListener('mouseup', _finishOutside);
  _leaveSightTest();
  _historyByPage.clear();
  _page = null;
  _placeHistory = []; _redoHistory = [];
  _editMode = false;
  _removeCtxMenu();
  _drawStart = _preview = _selectedId = _snapDot = null;
  _discoveredLocks.clear();
  _shownLockMedallions.clear();
  _stage      = stage;
  _CELL       = CELL;
  _fogLayer   = layers.fog;
  _wallsLayer = layers.walls;
  _floorLayer = layers.grid;
  _planLayer = layers.walls.getParent();
  _tokenLayer = layers.token;
  _fogImageNode = null;   // nouveau layer → oublier l'ancien nœud fog
  _fogGeometryKey = '';
  _playerFogCanvas = null;
  _playerFogContext = null;
  // Suppr/Delete supprime l'élément sélectionné (une seule liaison, ré-entrante).
  document.removeEventListener('keydown', _fogKeydown);
  document.addEventListener('keydown', _fogKeydown);
  _stage?.off?.('scaleXChange.vttFogLocks');
  _stage?.on?.('scaleXChange.vttFogLocks', _syncLockMedallions);
}

export function fogSetPgRef(fn) { _pgRefFn = fn; }

/** Mise à jour de la référence page courante (appelée depuis vtt.js à chaque changement). */
export function fogSetPage(page) {
  if (page?.id !== _page?.id) {
    _leaveSightTest();
    _selectedId = _drawStart = null;
    traceMeasure('walls');
    _fogPendingArgs = null;
    _removeCtxMenu();
    _preview?.destroy(); _preview = null;
    _snapDot?.destroy(); _snapDot = null;
    if (!_historyByPage.has(page?.id)) {
      if (_historyByPage.size >= 8) _historyByPage.delete(_historyByPage.keys().next().value);
      _historyByPage.set(page?.id, { undo:[], redo:[] });
    }
    const stack = _historyByPage.get(page?.id);
    _placeHistory = stack.undo;
    _redoHistory = stack.redo;
    _playerFogCanvas = null;
    _playerFogContext = null;
    _fogGeometryKey = '';
  }
  _hideStructureTip();
  _page = page;
}

function _pgRef(id) { return _pgRefFn ? _pgRefFn(id) : null; }

function _playerPointIsVisible(x, y, page = _page) {
  if (!page?.fogEnabled && !(page?.fogOps || []).length) return true;
  if (!_playerFogCanvas) return false;
  const worldW = Math.max(1, (page.cols || 24) * _CELL);
  const worldH = Math.max(1, (page.rows || 18) * _CELL);
  const px = Math.max(0, Math.min(_playerFogCanvas.width - 1, Math.round(x * _playerFogCanvas.width / worldW)));
  const py = Math.max(0, Math.min(_playerFogCanvas.height - 1, Math.round(y * _playerFogCanvas.height / worldH)));
  _playerFogContext ||= _playerFogCanvas.getContext('2d', { willReadFrequently: true });
  return _playerFogContext.getImageData(px, py, 1, 1).data[3] < FOG_TOKEN_VISIBLE_ALPHA;
}

// Simulation locale du masque, jamais un changement de rôle ni un pion temporaire
// dans la scène. Les sources (y compris les sorts) et les zones restent réelles.
export function fogTestingSight() { return !!_sight; }

function _leaveSightTest() {
  if (!_sight) return;
  _sight.pin?.destroy();
  _sight = null;
  document.getElementById('vtt-walls-bar')?.classList.remove('is-testing');
}

function _setSightPoint(col, row) {
  const K = window.Konva;
  if (!_sight || !_page || !K || col < 0 || row < 0 || col >= _page.cols || row >= _page.rows) return;
  _sight.point = { col, row };
  if (!_sight.pin) {
    const pin = new K.Group({ name:'sight-test-pin', listening:false });
    pin.add(new K.Circle({ radius:19, fill:'#081a29', stroke:'#70f4d5', strokeWidth:2 }));
    pin.add(new K.Path({ data:'M-12 0 Q0 -17 12 0 Q0 17 -12 0Z', stroke:'#70f4d5', strokeWidth:2 }));
    pin.add(new K.Circle({ radius:4, fill:'#70f4d5' }));
    _fogLayer.add(pin);
    _sight.pin = pin;
  }
  _sight.pin.position({ x:(col+.5)*_CELL, y:(row+.5)*_CELL });
  _sight.pin.show();
}

function _sightFeedback(page, visibleCount) {
  const bar = document.getElementById('vtt-walls-bar');
  if (!bar || !_sight) return;
  const point = _sight.mode === 'cell' ? _sight.point : null;
  const cell = bar.querySelector('[data-test-view="cell"]');
  cell.disabled = !page.fogEnabled;
  for (const b of bar.querySelectorAll('[data-test-view]')) {
    b.setAttribute('aria-pressed',String(_sight.mode === b.dataset.testView));
  }
  const status = bar.querySelector('[data-test-status]');
  const total = visibleCount + (visibleCount === 1 ? ' pion visible' : ' pions visibles');
  const note = point ? 'Clique sur une case pour y déplacer le regard.'
    : !page.fogEnabled ? 'Éclairage inactif. Seules les zones manuelles masquent la carte.'
    : fogSharedVisionTokens(page, _sight.tokens).length ? 'Vision partagée des personnages et des sources.'
    : 'Aucun personnage en jeu. Choisis une case pour simuler sa vision.';
  const label = point ? `Case ${point.col + 1}, ${point.row + 1} · ${total}` : total;
  if (status.textContent !== label) status.textContent = label;
  bar.querySelector('[data-test-note]').textContent = note;
}

export function fogTestSight(mode, page, tokens) {
  if (!_editMode || !page || _page?.id !== page.id || !_stage || !_fogLayer) return;
  if (mode === 'exit') {
    _leaveSightTest();
  } else {
    _selectedId = _drawStart = null;
    _removeCtxMenu();
    traceMeasure('walls');
    _preview?.destroy(); _preview = null;
    _snapDot?.destroy(); _snapDot = null;
    document.getElementById('vtt-walls-bar')?.classList.add('is-testing');
    _sight ||= { tokens };
    _sight.mode = mode === 'cell' && page.fogEnabled ? 'cell' : 'group';
    if (_sight.mode === 'cell') {
      const col = _sight.point?.col ?? Math.floor((_stage.width()/2 - _stage.x()) / _stage.scaleX() / _CELL);
      const row = _sight.point?.row ?? Math.floor((_stage.height()/2 - _stage.y()) / _stage.scaleY() / _CELL);
      _setSightPoint(Math.max(0, Math.min(page.cols-1, col)), Math.max(0, Math.min(page.rows-1, row)));
    } else _sight.pin?.hide();
  }
  fogRenderWalls(page, true);
  fogUpdate(page, tokens, true);
}

// Aussi appelée à la création et au patch du pion : un changement de PV, de
// portrait ou de tour ne doit pas réafficher un pion derrière le brouillard.
export function fogTokenVisible(page, t, shape, admin) {
  if (!t || !page || t.pageId !== page.id) return false;
  if (admin && !_sight) return true;
  if (!t.visible) return false;
  const tw = shape.getAttr('tokenW') ?? t.tokenW ?? t.tokenSize ?? 1;
  const th = shape.getAttr('tokenH') ?? t.tokenH ?? t.tokenSize ?? 1;
  const x = t.col ?? 0, y = t.row ?? 0;
  if (x < 0 || y < 0 || x + tw > page.cols || y + th > page.rows) return false;
  if (!page.fogEnabled && !page.fogOps?.length) return true;
  return page.id === _page?.id && _playerPointIsVisible((x + tw*.5) * _CELL, (y + th*.5) * _CELL, page);
}

function _applyTokenVisibility(page, tokens, isAdmin) {
  let changed = false;
  let visibleCount = 0;
  for (const entry of Object.values(tokens || {})) {
    const t = entry?.data;
    const shape = entry?.shape;
    if (!t || !shape || t.pageId !== page.id) continue;
    const visible = fogTokenVisible(page, t, shape, isAdmin);
    if (visible) visibleCount++;
    if (shape.visible() !== visible) {
      shape.visible(visible);
      changed = true;
    }
  }
  if (changed) _tokenLayer?.batchDraw();
  if (_sight) _sightFeedback(page, visibleCount);
  else if (changed && !isAdmin) _onSightChange?.();
  return changed;
}

/** Recalcule et affiche le fog immédiatement. */
export function fogUpdate(page, tokens, admin) {
  if (!_fogLayer || !page) return;
  if (admin) monitorPrivateZones(page, tokens);
  if (_sight) {
    _sight.tokens = tokens;
    if (!page.fogEnabled || _sight.point?.col >= page.cols || _sight.point?.row >= page.rows) {
      _sight.mode = 'group';
      _sight.point = null;
      _sight.pin?.hide();
    }
  }
  const isAdmin = admin && !_sight;
  const point = _sight?.mode === 'cell' ? _sight.point : null;
  // Les lumières de sort bougent avec leur porteur ou apparaissent/disparaissent :
  // elles font partie de la géométrie (sinon le masque ne se reconstruit pas).
  const spellLightsKey = _spellLightsFor(page, tokens).map(l => `${l.x},${l.y},${l.radius}`).join(';');
  const terrainKey = VS.terrain?.pageId === page.id ? [...VS.terrain.solid].join(';') : '';
  const geometryKey = `${fogGeometrySignature(page, point ? {} : tokens, !!isAdmin)}|M${terrainKey}|L${spellLightsKey}|P${point ? point.col+','+point.row : ''}`;

  // Rien à dessiner si ni LOS ni ops manuelles → retire le fog persistant.
  const hasFogOps = (page.fogOps || []).length > 0;
  if (!page.fogEnabled && !hasFogOps) {
    const removedFog = !!_fogImageNode;
    if (_fogImageNode) { _fogImageNode.destroy(); _fogImageNode = null; }
    _playerFogCanvas = null;
    _playerFogContext = null;
    _fogGeometryKey = geometryKey;
    _applyTokenVisibility(page, tokens, !!isAdmin);
    if (removedFog) _fogLayer.batchDraw();
    return;
  }

  const K = window.Konva;
  if (!K) return;
  // Une perte de PV, un état ou un jet met bien à jour le token, mais ne change
  // ni les murs ni les positions des personnages. On ne reconstruit donc pas le
  // masque — opération de loin la plus coûteuse côté joueur.
  if (_fogGeometryKey === geometryKey && _fogImageNode) {
    _applyTokenVisibility(page, tokens, !!isAdmin);
    return;
  }
  const canvas = _buildFogCanvas(page, tokens, !!isAdmin, point);
  _playerFogCanvas = isAdmin ? null : canvas;
  _playerFogContext = isAdmin ? null : canvas.getContext('2d', { willReadFrequently: true });
  _fogGeometryKey = geometryKey;
  // La page est généralement rendue avant que ce canvas asynchrone soit prêt.
  // Reconstruire alors les seules cibles d'interaction évite que les portes
  // restent non cliquables côté joueur jusqu'à la prochaine écriture de page.
  if (!admin) fogRenderWalls(page, false);
  const worldWidth = (page.cols || 24) * _CELL;
  const worldHeight = (page.rows || 18) * _CELL;
  // Réutilise un unique nœud image : on remplace juste son canvas au lieu de
  // détruire/recréer (destroyChildren laissait une frame « sans fog » = clignotement).
  if (_fogImageNode && _fogImageNode.getLayer() === _fogLayer) {
    _fogImageNode.image(canvas);
    _fogImageNode.size({ width: worldWidth, height: worldHeight });
  } else {
    if (_fogImageNode) _fogImageNode.destroy();
    _fogImageNode = new K.Image({
      image: canvas, x: 0, y: 0,
      width: worldWidth, height: worldHeight,
      listening: false,
    });
    _fogLayer.add(_fogImageNode);
  }
  _fogImageNode.opacity(isAdmin ? _adminOpacity : 1);
  _fogImageNode.moveToBottom();   // le fog reste sous d'éventuels ajouts futurs
  _applyTokenVisibility(page, tokens, !!isAdmin);
  _fogLayer.batchDraw();
}

/** Version debounced (requestAnimationFrame) — appel sûr depuis n'importe où. */
export function fogUpdateSoon(page, tokens, isAdmin) {
  _fogPendingArgs = { page, tokens, isAdmin };
  if (_fogPending) return;
  _fogPending = true;
  requestAnimationFrame(() => {
    _fogPending = false;
    const latest = _fogPendingArgs;
    _fogPendingArgs = null;
    if (latest) fogUpdate(latest.page, latest.tokens, latest.isAdmin);
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
// RENDU DES MURS (layer walls)
// ═══════════════════════════════════════════════════════════════════════════════

function _structureGeometry(points) {
  const [x1, y1, x2, y2] = points;
  const dx = x2 - x1, dy = y2 - y1;
  const length = Math.max(1, Math.hypot(dx, dy));
  const ux = dx / length, uy = dy / length;
  return { x1, y1, x2, y2, dx, dy, length, ux, uy, nx: -uy, ny: ux, mx: (x1+x2)/2, my: (y1+y2)/2 };
}

function _structurePoint(g, along = 0, normal = 0) {
  return [g.x1 + g.ux*along + g.nx*normal, g.y1 + g.uy*along + g.ny*normal];
}

function _addStructureLine(K, group, points, attrs = {}) {
  const line = new K.Line({ points, lineCap:'round', lineJoin:'round', listening:false, ...attrs });
  group.add(line);
  return line;
}

function _addJambs(K, group, g, k) {
  for (const along of [0, g.length]) {
    const a = _structurePoint(g, along, -9*k);
    const b = _structurePoint(g, along, 9*k);
    _addStructureLine(K, group, [...a, ...b], { stroke:VTT_STRUCTURE_STYLE.casing, strokeWidth:8*k });
    _addStructureLine(K, group, [...a, ...b], { stroke:'#e1e9f2', strokeWidth:3.5*k });
  }
}

function _addWallVisual(K, group, g, k) {
  const pts = [g.x1,g.y1,g.x2,g.y2];
  _addStructureLine(K, group, pts, { stroke:VTT_STRUCTURE_STYLE.casing, strokeWidth:10*k });
  _addStructureLine(K, group, pts, { stroke:VTT_STRUCTURE_STYLE.wall, strokeWidth:5.5*k });
  // Une arête claire, sans ombre ni filtre par segment.
  _addStructureLine(K, group, [..._structurePoint(g,0,-1.7*k), ..._structurePoint(g,g.length,-1.7*k)],
    { stroke:'#edf3f9', strokeWidth:1.6*k, opacity:.8 });
}

function _addDoorLeaf(K, group, leaf, k) {
  const geometry = _structureGeometry(leaf);
  _addStructureLine(K, group, leaf, { stroke:VTT_STRUCTURE_STYLE.casing, strokeWidth:15*k });
  _addStructureLine(K, group, leaf, { stroke:VTT_STRUCTURE_STYLE.wood, strokeWidth:10.5*k });
  if (geometry.length < 20*k) return;
  const handle = _structurePoint(geometry,geometry.length-7*k);
  _addStructureLine(K, group, [..._structurePoint(geometry,1*k), ..._structurePoint(geometry,geometry.length-15*k)],
    { stroke:'#875326', strokeWidth:4*k });
  group.add(new K.Circle({x:handle[0],y:handle[1],radius:3.3*k,stroke:'#543317',strokeWidth:1.5*k,fill:'#fff6ce',listening:false}));
}

function _addClosedDoorVisual(K, group, g, k) {
  const d = Math.min(5*k, g.length*.2);
  _addDoorLeaf(K, group, [..._structurePoint(g,d), ..._structurePoint(g,g.length-d)],k);
  _addJambs(K, group, g, k);
}

function _threshold(K,group,from,to,k) {
  _addStructureLine(K,group,[...from,...to],{stroke:VTT_STRUCTURE_STYLE.casing,strokeWidth:5*k,opacity:.8});
  _addStructureLine(K,group,[...from,...to],{stroke:VTT_STRUCTURE_STYLE.free,strokeWidth:2.5*k,dash:[5*k,5*k]});
}

function _addOpenDoorVisual(K, group, g, k) {
  const inset = Math.min(5*k, g.length*.2);
  const leafLength = Math.max(4*k, g.length - inset*2);
  const hinge = _structurePoint(g, inset);
  const thresholdEnd = _structurePoint(g, g.length-inset);
  _threshold(K, group, hinge, thresholdEnd,k);
  const start = Math.atan2(g.uy, g.ux);
  const arc = [];
  for (let i=0; i<=12; i++) {
    const angle = start + (g.flipped ? -1 : 1)*Math.PI/2*(i/12);
    arc.push(hinge[0]+Math.cos(angle)*leafLength, hinge[1]+Math.sin(angle)*leafLength);
  }
  _addStructureLine(K, group, arc, {
    stroke:VTT_STRUCTURE_STYLE.wood, strokeWidth:1.75*k, dash:[4*k,4*k], opacity:.94,
  });
  _addDoorLeaf(K,group,_openDoorLeafPoints(g,k),k);
  _addJambs(K,group,g,k);
}

function _openDoorLeafPoints(g, k) {
  const inset = Math.min(5*k, g.length*.2);
  const leafLength = Math.max(4*k, g.length - inset*2) * (g.flipped ? -1 : 1);
  const hinge = _structurePoint(g, inset);
  return [...hinge, hinge[0] + g.nx*leafLength, hinge[1] + g.ny*leafLength];
}

function _structureHitStrokeWidth(k) {
  const scale = Math.max(.15, Number(_stage?.scaleX?.()) || 1);
  const coarsePointer = globalThis.matchMedia?.('(pointer: coarse)')?.matches === true;
  // Cible assez tolérante pour rester utilisable en dézoomant, sans déborder
  // largement sur les tokens et les cases voisines. Le tactile conserve une
  // marge légèrement supérieure au pointeur précis d'une souris.
  return Math.max(14*k, (coarsePointer ? 28 : 18) / scale);
}

function _playerStructureIsVisible(g, page = _page) {
  if (!page?.fogEnabled && !(page?.fogOps || []).length) return true;
  // Une porte fermée constitue précisément la frontière de vision : son milieu
  // peut être classé sombre alors que sa face côté joueur est visible. On sonde
  // plusieurs points des deux côtés, sans rendre cliquable une structure distante.
  const offset = Math.max(2, _CELL*.12);
  for (const along of [g.length*.2, g.length*.5, g.length*.8]) {
    for (const normal of [0, -offset, offset]) {
      const [x, y] = _structurePoint(g, along, normal);
      if (_playerPointIsVisible(x, y, page)) return true;
    }
  }
  return false;
}

function _windowPanelPoints(g, from, to, offset, halfThickness) {
  const a = _structurePoint(g, g.length*from, offset-halfThickness);
  const b = _structurePoint(g, g.length*to, offset-halfThickness);
  const c = _structurePoint(g, g.length*to, offset+halfThickness);
  const d = _structurePoint(g, g.length*from, offset+halfThickness);
  return [...a,...b,...c,...d];
}

function _addWindowVisual(K, group, g, state, k) {
  const edge = Math.min(5*k, g.length*.18);
  const a = _structurePoint(g, edge), b = _structurePoint(g, g.length-edge);
  const s = edge/g.length;
  if (state.open) _threshold(K,group,a,b,k);
  const pane = (from,to,offset) => {
    group.add(new K.Line({
      points:_windowPanelPoints(g,from,to,offset,5.25*k), closed:true,
      fill:'#185775', stroke:VTT_STRUCTURE_STYLE.casing, strokeWidth:3.75*k,
      lineJoin:'round', listening:false,
    }));
    group.add(new K.Line({
      points:_windowPanelPoints(g,from,to,offset,4.35*k), closed:true,
      stroke:VTT_STRUCTURE_STYLE.glass, strokeWidth:2.6*k,
      lineJoin:'round', listening:false,
    }));
  };
  if (!state.open) {
    pane(s,1-s,0);
    for (const x of [-3,3]) {
      const centre = g.length/2+x*k;
      if (centre <= edge+3*k || centre >= g.length-edge-3*k) continue;
      _addStructureLine(K,group,[..._structurePoint(g,centre-2*k,3*k), ..._structurePoint(g,centre+2*k,-3*k)],
        { stroke:'#e5faff',strokeWidth:1.75*k });
    }
  } else {
    pane(s,.31,-2*k);
    pane(.69,1-s,2*k);
  }
  _addJambs(K,group,g,k);
}

function _lockKey(wall) { return `${_page?.id || 'page'}:${wall.id}`; }

function _lockIsVisible(wall, isAdmin, page = _page) {
  if (!wall?.locked) return false;
  return !!isAdmin || page?.lockVisibility !== 'discover' || _discoveredLocks.has(_lockKey(wall));
}

function _syncLockMedallions() {
  const inverseScale = 1 / Math.max(.15, Number(_stage?.scaleX?.()) || 1);
  if (!_zoomControls.length && !_zoomTargets.length) return;
  for (const [node, cap] of _zoomControls) {
    const scale = Math.min(cap,inverseScale);
    node.scale({x:scale,y:scale});
  }
  const hitWidth = _structureHitStrokeWidth(_CELL/64);
  for (const node of _zoomTargets) node.strokeWidth(hitWidth);
  _wallsLayer?.batchDraw?.();
}

function _addLockMedallion(K, group, wall, g) {
  const inverseScale = 1 / Math.max(.15, Number(_stage?.scaleX?.()) || 1);
  const medallion = new K.Group({
    x:g.mx, y:g.my, name:'vtt-lock-medallion', listening:false,
    scaleX:inverseScale, scaleY:inverseScale,
  });
  medallion.add(new K.Circle({ radius:12, fill:'#0a0f18', stroke:VTT_STRUCTURE_STYLE.lock, strokeWidth:2.5 }));
  medallion.add(new K.Line({ points:[-3.5,-1,-3.5,-4.2,0,-7,3.5,-4.2,3.5,-1], stroke:'#fff', strokeWidth:1.8, lineCap:'round', lineJoin:'round' }));
  medallion.add(new K.Rect({ x:-5.5,y:-1.5,width:11,height:8,cornerRadius:2,fill:'#fff' }));
  medallion.add(new K.Circle({ y:2.2,radius:1.25,fill:'#0a0f18' }));
  group.add(medallion);
  _zoomControls.push([medallion, Infinity]);
  const key = _lockKey(wall);
  if (!_shownLockMedallions.has(key)) {
    _shownLockMedallions.add(key);
    medallion.opacity(0);
    medallion.scale({ x:inverseScale*.2, y:inverseScale*.2 });
    medallion.to({ opacity:1, scaleX:inverseScale, scaleY:inverseScale, duration:.4, easing:K.Easings?.BackEaseOut });
  }
}

function _ensureStructureTip() {
  if (_structureTip?.isConnected) return _structureTip;
  _structureTip = document.createElement('div');
  _structureTip.className = 'vtt-structure-tip';
  _structureTip.setAttribute('role', 'tooltip');
  document.body.appendChild(_structureTip);
  return _structureTip;
}

function _hideStructureTip() { _structureTip?.classList.remove('open'); }

function _positionStructureTip(event) {
  if (!_structureTip) return;
  const evt = event?.evt || event;
  const x = Number(evt?.clientX), y = Number(evt?.clientY);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const rect = _structureTip.getBoundingClientRect();
  _structureTip.style.left = `${Math.max(8, Math.min(innerWidth-rect.width-8, x+14))}px`;
  _structureTip.style.top = `${Math.max(8, Math.min(innerHeight-rect.height-8, y+14))}px`;
}

function _showStructureTip(wall, state, isAdmin, event) {
  if (_editMode) return;
  const locked = _lockIsVisible(wall, isAdmin);
  const visibleState = locked ? 'Verrouillée' : state.stateLabel;
  const stateClass = locked ? 'locked' : state.open ? 'open-state' : 'closed-state';
  const effect = state.type === 'wall'
    ? 'Bloque la vue et le passage.'
    : state.type === 'window'
      ? (state.open ? 'Laisse voir et passer.' : 'Laisse voir, bloque le passage.')
      : (state.open ? 'Passage et vue libres.' : 'Bloque la vue et le passage.');
  const action = !state.canOpen ? ''
    : isAdmin ? `Clic : ${state.open ? 'fermer' : 'ouvrir'} · Maj+clic : ${state.locked ? 'déverrouiller' : 'verrouiller'}`
      : locked ? `Seul le MJ peut l’ouvrir.` : `Clic pour ${state.open ? 'fermer' : 'ouvrir'}.`;
  const tip = _ensureStructureTip();
  tip.innerHTML = `<div class="vtt-structure-tip-head"><b>${state.label}</b>${state.canOpen ? `<span class="${stateClass}">${visibleState}</span>` : ''}</div><p>${effect}</p>${action ? `<small>${action}</small>` : ''}`;
  tip.classList.add('open');
  _positionStructureTip(event);
}

function _shakeStructure(id) {
  const node = _wallsLayer?.findOne?.(`#vtt-structure-${id}`);
  if (!node) return;
  const origin = node.x();
  const inverseScale = 1 / Math.max(.15, Number(_stage?.scaleX?.()) || 1);
  const offsets = [-3,3,-2,2,0];
  const step = index => {
    if (index >= offsets.length) return;
    node.to({ x:origin+offsets[index]*inverseScale, duration:.076, onFinish:()=>step(index+1) });
  };
  step(0);
}

function _tokenGroupAtPointer() {
  const pointer = _stage?.getPointerPosition?.();
  if (!pointer) return null;
  let node = _tokenLayer?.getIntersection?.(pointer) || null;
  while (node && node !== _tokenLayer) {
    if (String(node.id?.() || '').startsWith('tok-')) return node;
    node = node.getParent?.() || null;
  }
  return null;
}

/** Le calque des structures est visuellement au-dessus des tokens afin que le
 * brouillard reste correct. Son hit-test ne doit toutefois jamais voler une
 * interaction à un token placé au même endroit. */
function _forwardStructureEventToToken(event, type) {
  const token = _tokenGroupAtPointer();
  if (!token) return false;
  event.cancelBubble = true;
  _hideStructureTip();
  token.fire(type, { evt:event.evt }, false);
  return true;
}

function _bindObstacleNode(node, halo, wall, state, isAdmin) {
  if (!node) return;
  node.on('mouseenter', event => {
    const container = _stage?.container?.();
    if (container) container.style.cursor = state.canOpen ? 'pointer' : '';
    halo?.opacity(1);
    _showStructureTip(wall, state, isAdmin, event);
    _wallsLayer?.batchDraw?.();
  });
  node.on('mousemove touchmove', _positionStructureTip);
  node.on('mouseleave', () => {
    const container = _stage?.container?.();
    if (container) container.style.cursor = _editMode ? 'crosshair' : '';
    halo?.opacity(0);
    _hideStructureTip();
    _wallsLayer?.batchDraw?.();
  });
  node.on('click tap', event => {
    const button = event.evt?.button;
    if (button != null && button !== 0) return;
    if (event.type === 'tap' && !_mapPress?.(event)) return;
    if (_forwardStructureEventToToken(event, 'click')) return;
    event.cancelBubble = true;
    _hideStructureTip();
    if (state.canOpen) _toggleDoor(wall, isAdmin, event);
  });
  node.on('contextmenu', event => {
    event.evt?.preventDefault?.();
    if (_forwardStructureEventToToken(event, 'contextmenu')) return;
    event.cancelBubble = true;
    _hideStructureTip();
    if (isAdmin) _selectItem(wall.id);
  });
}

export function fogRenderWalls(page, admin) {
  if (!_wallsLayer || !page) return;
  fogSetPage(page);
  const isAdmin = admin && !_sight;
  // En jeu une porte ne recouvre ni le pion ni sa légende. En édition les
  // poignées doivent en revanche pouvoir passer devant un personnage.
  const layer = _editMode && isAdmin ? _planLayer : _floorLayer;
  if (layer && _wallsLayer.getParent() !== layer) {
    _wallsLayer.moveTo(layer);
    if (layer === _planLayer) _wallsLayer.zIndex(_fogLayer.zIndex()+1);
  }
  _zoomControls = []; _zoomTargets = [];
  followGmPlan(page, admin, () => {
    if (_page?.id === page.id && _stage) fogRenderWalls(_page, true);
  });
  _preview?.remove();
  _snapDot?.remove();
  _wallsLayer.destroyChildren();
  const K = window.Konva;
  if (!K) return;

  const C = _CELL;
  const walls  = page.walls        || [];
  const lights = page.lightSources || [];

  // ── Murs / portes / fenêtres ──────────────────────────────────────────────
  for (const w of walls) {
    const state = vttWallState(w);
    const points = [w.x1*C, w.y1*C, w.x2*C, w.y2*C];
    const g = _structureGeometry(points);
    g.flipped = !!w.flipped;
    const k = C/64;
    const group = new K.Group({ id:`vtt-structure-${w.id}`, name:'vtt-structure' });
    let halo = null;
    const hitStrokeWidth = _structureHitStrokeWidth(k);

    if (state.canOpen && !_editMode) {
      halo = _addStructureLine(K, group, points, {
        stroke:'rgba(126,176,255,.45)', strokeWidth:hitStrokeWidth, opacity:0,
      });
      _zoomTargets.push(halo);
    }

    if (state.type === 'wall') _addWallVisual(K, group, g, k);
    else if (state.type === 'door') {
      if (state.open) _addOpenDoorVisual(K, group, g, k);
      else _addClosedDoorVisual(K, group, g, k);
    } else _addWindowVisual(K, group, g, state, k);

    // L’animation du cadenas doit démarrer sur un groupe déjà rattaché.
    _wallsLayer.add(group);
    if (_lockIsVisible(w, isAdmin, page)) _addLockMedallion(K, group, w, g);

    const canInteract = isAdmin || _playerStructureIsVisible(g, page);
    if (!_editMode && state.canOpen) {
      const hitPaths = [points];
      // Quand la porte est ouverte, son battant visible devient lui aussi une
      // vraie cible ; le joueur n'a plus à deviner l'ancien seuil fermé.
      if (state.type === 'door' && state.open) hitPaths.push(_openDoorLeafPoints(g, k));
      for (const hitPoints of hitPaths) {
        const hitLine = new K.Line({
          points:hitPoints, stroke:'rgba(0,0,0,0.001)', strokeWidth:hitStrokeWidth,
          lineCap:'round', listening:canInteract,
        });
        _zoomTargets.push(hitLine);
        _bindObstacleNode(hitLine, halo, w, state, isAdmin);
        group.add(hitLine);
      }
    } else if (_editMode && isAdmin && _editPane !== 'private') {
      const hitLine = new K.Line({
        points, stroke:'rgba(0,0,0,0.001)', strokeWidth:14*k,
        lineCap:'round', listening:true,
      });
      hitLine.on('click tap', event => {
        const button = event.evt?.button;
        if (button != null && button !== 0) return;
        if (event.type === 'tap' && !_mapPress?.(event)) return;
        if (_dragComplete || _editTool === 'adjust' || _editTool === 'eraser') return;
        event.cancelBubble = true;
        _selectItem(w.id);
      });
      hitLine.on('contextmenu', event => {
        event.evt?.preventDefault?.();
        event.cancelBubble = true;
        _selectItem(w.id);
      });
      group.add(hitLine);
      if (_selectedId === w.id) {
        _addStructureLine(K, group, points, {
          stroke:'#fff', strokeWidth:(state.width+5)*k, opacity:.38,
        });
      }
    }
  }

  // ── Rectangles de brouillard manuel en mode édition ──────────────────────
  // Les zones révélées restent volontairement très lisibles : en mode
  // Structure, leur contour pointillé ne doit pas se confondre avec la carte.
  if (_editMode && isAdmin) {
    // Les zones restent visibles avec les outils de structure, mais ne doivent
    // pas recouvrir leur zone de clic ni empêcher le tracé sur la carte.
    const canSelectFogOp = _isFogTool(_editTool);
    for (const op of (page.fogOps || [])) {
      const sel = _selectedId === op.id;
      const revealed = op.type === 'reveal';
      const stroke = sel ? '#fff' : EDIT_COLOR[op.type];
      const rect = new K.Rect({
        x: op.x * C, y: op.y * C,
        width: op.w * C, height: op.h * C,
        fill:revealed ? 'rgba(58,207,181,.07)' : 'transparent',
        stroke, strokeWidth:sel ? 2.5 : 1.5, strokeScaleEnabled:false,
        dash:revealed ? [10,5] : [4,5],
        opacity:sel || canSelectFogOp ? 1 : .45,
        listening: canSelectFogOp,
      });
      if (canSelectFogOp) {
        rect.on('click tap', e => {
          if ((e.evt?.button ?? 0) !== 0 || _dragComplete || (e.type === 'tap' && !_mapPress?.(e))) return;
          e.cancelBubble = true;
          _selectItem(op.id);
        });
      }
      _wallsLayer.add(rect);
    }
  }

  // ── Diagnostic des extrémités en mode édition ────────────────────────────
  // Vert = sommet partagé avec un autre mur (joint propre)
  // Jaune = sommet isolé (potentielle fuite de lumière → fermer la pièce !)
  if (_editMode && isAdmin && _editPane === 'walls') {
    const TOL = 0.05; // tolérance d'identification (1/20 case)
    const seen = []; // [{col, row, count}]
    const visit = (col, row) => {
      for (const s of seen) {
        if (Math.abs(s.col - col) <= TOL && Math.abs(s.row - row) <= TOL) { s.count++; return; }
      }
      seen.push({ col, row, count: 1 });
    };
    for (const w of walls) { visit(w.x1, w.y1); visit(w.x2, w.y2); }
    for (const s of seen) {
      const isolated = s.count < 2;
      const vertex = new K.Circle({
        x: s.col * C, y: s.row * C,
        name:'vtt-vertex', radius:_editTool === 'adjust' ? 5 : isolated ? 4 : 3.2,
        scaleX:1 / Math.max(.45,_stage.scaleX()), scaleY:1 / Math.max(.45,_stage.scaleX()),
        fill: isolated ? '#ffbc55' : '#63eac4',
        stroke: '#091420', strokeWidth:_editTool === 'adjust' ? 1.8 : 1,
        opacity: _editTool === 'adjust' ? 1 : .86,
        listening: false,
      });
      _zoomControls.push([vertex,1/.45]);
      _wallsLayer.add(vertex);
    }
  }

  // ── Sources lumineuses (MJ seulement) ────────────────────────────────────
  if (isAdmin) {
    for (const ls of lights) {
      const lx = ls.x * C, ly = ls.y * C;
      const r  = (ls.radius ?? LIGHT_DEF_R) * C;
      const sel = _selectedId === ls.id;

      _wallsLayer.add(new K.Circle({
        x: lx, y: ly, radius: r,
        stroke: sel ? '#fff' : '#fbbf24', strokeWidth: 1,
        fill: 'rgba(251,191,36,0.06)', dash: [6, 6],
        listening: false,
      }));

      const dot = new K.Circle({
        x: lx, y: ly, radius: sel ? 9 : 7,
        fill: sel ? '#fff' : '#fbbf24',
        stroke: '#000', strokeWidth: 1,
        listening: _editMode,
      });
      if (_editMode) {
        dot.on('click tap contextmenu', e => {
          if (e.evt?.button === 1 || (e.type !== 'contextmenu' && (_dragComplete || _editTool === 'eraser'))) return;
          if (e.type === 'tap' && !_mapPress?.(e)) return;
          e.evt?.preventDefault?.();
          e.cancelBubble = true;
          _selectItem(ls.id);
        });
      }
      _wallsLayer.add(dot);
    }
  }

  if (isAdmin) drawGmPlan(_wallsLayer, _CELL, _editMode && _editPane === 'private');

  // ── Indicateur outil courant (éditeur) ───────────────────────────────────
  if (_editMode && isAdmin) {
    _refreshWallsBar(page);
  }

  if (_preview) _wallsLayer.add(_preview);
  if (_snapDot) _wallsLayer.add(_snapDot);
  _wallsLayer.batchDraw();
}

// ═══════════════════════════════════════════════════════════════════════════════
// INTERACTION — Portes
// ═══════════════════════════════════════════════════════════════════════════════

// Le journal est local à la scène. Un geste composé (pièce, découpe, vidage)
// reste une seule modification du tableau Firestore, donc une seule annulation.
function _writeField(field, items, { admin = true, record = true, message = '', error = 'Modification impossible' } = {}) {
  const page = _page;
  if (!page) return false;
  const ref = _pgRef(page.id);
  if (!ref) return false;
  const previous = page[field] || [];
  const edit = record && admin && _editMode ? sceneEdits(field, previous, items) : null;
  if (edit && !edit.changes.length) return false;
  if (edit) {
    _placeHistory.push(edit);
    if (_placeHistory.length > 50) _placeHistory.shift();
    _redoHistory.length = 0;
  }
  const history = _placeHistory;
  const redo = _redoHistory;
  _page = { ...page, [field]:items };
  fogRenderWalls(_page, admin);
  updateDoc(ref, { [field]:items }).then(() => {
    if (message && history === _placeHistory) showNotif(message,'success');
  }).catch(err => {
    console.warn('[vtt] sauvegarde de la scène', err);
    // Le snapshot Firestore restaure aussi la version confirmée. Ne jamais
    // remettre un ancien tableau sur une autre scène ou sur une édition suivante.
    history.length = redo.length = 0;
    if (_page?.id !== page.id || history !== _placeHistory) return;
    if (_page[field] === items) _page = { ..._page, [field]:previous };
    fogRenderWalls(_page, admin);
    showNotif(error,'error');
  });
  return true;
}

function _commitWalls(nextWalls, isAdmin, { successMessage = '', errorMessage = 'Modification impossible' } = {}) {
  return _writeField('walls', nextWalls, { admin:isAdmin, message:successMessage, error:errorMessage });
}

function _toggleDoor(wall, _isAdmin, event = null) {
  const state = vttWallState(wall);
  if (!state.canOpen) return;
  if (state.locked && !_isAdmin) {
    _discoveredLocks.add(_lockKey(wall));
    fogRenderWalls(_page, false);
    _shakeStructure(wall.id);
    showNotif(`${state.label} verrouillée`, 'error');
    return;
  }
  if (!_page) return;
  if (_isAdmin && event?.evt?.shiftKey) {
    const nextLocked = !state.locked;
    const nw = (_page.walls || []).map(w => w.id === wall.id
      ? { ...w, locked:nextLocked, ...(nextLocked ? { open:false } : {}) }
      : w);
    _commitWalls(nw, true, {
      successMessage:`${state.label} ${nextLocked ? 'verrouillée' : 'déverrouillée'}`,
      errorMessage:`Impossible de modifier le verrou`,
    });
    return;
  }
  const nextOpen = !state.open;
  const nw = (_page.walls || []).map(w => w.id === wall.id
    ? { ...w, open:nextOpen, ...(nextOpen && state.locked ? { locked:false } : {}) }
    : w);
  _commitWalls(nw, _isAdmin, {
    successMessage: `${state.label} ${nextOpen ? 'ouverte' : 'fermée'}`,
    errorMessage: `Impossible de modifier la ${state.label.toLowerCase()}`,
  });
}

// ═══════════════════════════════════════════════════════════════════════════════
// ÉDITEUR DE MURS
// ═══════════════════════════════════════════════════════════════════════════════

export function fogIsEditMode() { return _editMode; }
export function fogCanUndo() { return _editPane === 'private' ? gmPlanHistory(true) : _placeHistory.length > 0; }
export function fogCanRedo() { return _editPane === 'private' ? gmPlanHistory(false) : _redoHistory.length > 0; }

export function fogEditorSetting(key, value) {
  if (!_editMode || _sight) return;
  if (key === 'step' && ['auto','half','free'].includes(value)) _gridMode = value;
  if (key === 'join') _joinHandles = !_joinHandles;
  if (key === 'radius') _lightRadius = Math.max(1, Math.min(40, Math.round(Number(value)) || LIGHT_DEF_R));
  if (key === 'alpha' && [.24,.48,.9].includes(Number(value))) {
    _adminOpacity = Number(value);
    _fogImageNode?.opacity(_adminOpacity);
    _fogLayer?.batchDraw();
  }
  _refreshWallsBar(_page);
}

export function fogSetEditTool(tool, page) {
  if (_sight) fogTestSight('exit', page, _sight.tokens);
  _drawStart = null;
  traceMeasure('walls');
  _preview?.destroy(); _preview = null;
  _editTool = tool;
  if (tool !== 'eraser') _editPane = _isFogTool(tool) ? 'fog' : tool === 'light' ? 'lights' : tool === 'private' ? 'private' : 'walls';
  _selectedId = null;
  _removeCtxMenu();
  if (page) fogRenderWalls(page, true);
}

export function fogCancelStroke() {
  if (!_drawStart || !_editMode) return false;
  _cancelStructureGesture();
  return true;
}

function _finishOutside(e) {
  // Un relâchement sur le pupitre n’atteint pas le canvas.
  if (_drawStart && e.button === 0) _cancelStructureGesture();
}

function _cancelStructureGesture() {
  if (!_editMode || (!_drawStart && _dragComplete)) return;
  _drawStart = null;
  _dragComplete = true;
  _preview?.destroy(); _preview = null;
  _snapDot?.hide();
  traceMeasure('walls');
  _wallsLayer?.batchDraw();
}

export function fogToggleEditMode(enabled, page) {
  if (_sight) fogTestSight('exit', page, _sight.tokens);
  _editMode   = enabled;
  if (page) fogSetPage(page);
  traceMeasure('walls');
  _selectedId = null;
  _drawStart  = null;
  _removeCtxMenu();
  if (_preview) { _preview.destroy(); _preview = null; }
  if (_snapDot) { _snapDot.destroy(); _snapDot = null; }

  // Retirer les anciens listeners
  if (_stage) {
    Object.entries(_stageEvts).forEach(([ev, fn]) => _stage.off(ev, fn));
    _stageEvts = {};
  }

  if (!enabled || !_stage) return;

  // Convertir position écran → coordonnées monde Konva
  const _worldPos = () => {
    if (!_stage) return null;
    const p  = _stage.getPointerPosition(); if (!p) return null;
    const sc = _stage.scaleX(), sp = _stage.position();
    return { x: (p.x - sp.x) / sc, y: (p.y - sp.y) / sc };
  };

  // Snap dynamique selon les modificateurs clavier (lus sur l'évènement Konva).
  // Outils ligne (murs/portes/fenêtres) : défaut 1 case (grille propre).
  // Outils rect (hide/reveal) : défaut 0.5 case (meilleure précision sur les zones).
  //   Alt   : moitié du pas par défaut (1/2 ou 1/4 case)
  //   Shift : 1/10 case (placement libre — précis au pixel près)
  const _snapStep = ev => {
    const e = ev?.evt || ev || {};
    if (e.shiftKey) return 0.1;
    const rect = _isFogTool(_editTool);
    if (e.altKey) return rect ? 0.25 : 0.5;
    if (_gridMode === 'free') return .1;
    if (_gridMode === 'half') return .5;
    return rect ? 0.5 : 1;
  };
  const _snap = (pos, step) => ({
    col: Math.round(pos.x / _CELL / step) * step,
    row: Math.round(pos.y / _CELL / step) * step,
  });
  // Aimantation aux extrémités de murs existants (rayon = 0.35 case)
  // → assure que deux murs adjacents partagent EXACTEMENT le même point, donc l'éclairage est étanche.
  const _snapVertex = (col, row) => {
    if (!_page) return null;
    const TH = 0.35;
    for (const w of (_page.walls || [])) {
      if (Math.abs(w.x1 - col) <= TH && Math.abs(w.y1 - row) <= TH) return { col: w.x1, row: w.y1 };
      if (Math.abs(w.x2 - col) <= TH && Math.abs(w.y2 - row) <= TH) return { col: w.x2, row: w.y2 };
    }
    return null;
  };
  // Petit cercle indicateur quand on accroche un sommet (state module : _snapDot)
  const _showSnapDot = (col, row) => {
    const K = window.Konva; if (!K) return;
    if (!_snapDot) {
      _snapDot = new K.Circle({
        radius: 6, fill: '#fde047', stroke: '#000', strokeWidth: 1,
        opacity: 0.9, listening: false,
      });
      _wallsLayer?.add(_snapDot);
    }
    _snapDot.position({ x: col*_CELL, y: row*_CELL });
    _snapDot.visible(true);
  };
  const _hideSnapDot = () => { if (_snapDot) _snapDot.visible(false); };

  let _currentStep = 1; // mis à jour à mousedown, conservé pendant le drag
  let _rightDown = null;

  const _isLineTool = t => t === 'wall' || t === 'door' || t === 'window';
  const _isRectTool = tool => _isFogTool(tool) || tool === 'room';

  const _hitGrip = pos => structureGrip(_page?.walls || [],pos.x/_CELL,pos.y/_CELL,Math.min(.3, 10 / (_CELL*_stage.scaleX())));
  const _adjust = (pos, step, commit) => {
    const { grip, start, walls } = _drawStart;
    const dx = Math.round((pos.x-start.x)/_CELL/step)*step;
    const dy = Math.round((pos.y-start.y)/_CELL/step)*step;
    if (commit && sceneEdits('walls', walls, _page.walls || []).changes.length) {
      showNotif('La scène a changé pendant le déplacement. Réessaie.', 'info');
      return;
    }
    const result = adjustStructure(walls, grip, dx, dy, _page, _joinHandles, commit);
    if (commit) {
      if (!dx && !dy) return _selectItem(grip.id);
      if (!result) return showNotif('Ce déplacement superposerait ou écraserait un segment.', 'info');
      _commitWalls(result,true);
      return;
    }
    _preview.destroyChildren();
    const K = window.Konva;
    result.forEach((w,i) => {
      if (walls[i] === w && w.id !== grip.id) return;
      const points = [w.x1*_CELL,w.y1*_CELL,w.x2*_CELL,w.y2*_CELL];
      _addStructureLine(K,_preview,points,{stroke:'#10232a', strokeWidth:8});
      _addStructureLine(K,_preview,points,{stroke:'#72f6de', strokeWidth:4, dash:[8,4]});
      if (w.id === grip.id) traceMeasure('walls',Math.hypot(w.x2-w.x1,w.y2-w.y1));
    });
    _wallsLayer.batchDraw();
  };

  const onDown = e => {
    if (_sight) return;
    if (e.evt?.touches?.length > 1) return _cancelStructureGesture();
    _dragComplete = false;
    if (e.evt?.button === 2) {
      _rightDown = { x:e.evt.clientX, y:e.evt.clientY };
      return; // clic-droit = pan ou menu contextuel, jamais de pose
    }
    if (e.evt?.button === 1) return; // molette = pan, jamais de pose
    const pos = _worldPos(); if (!pos) return;
    const K = window.Konva;

    // Une pose ponctuelle attend la fin du geste. Au premier contact,
    // impossible de savoir si le MJ veut juste zoomer à deux doigts.
    if (_editTool === 'light' || _editTool === 'eraser') {
      _drawStart = { tap:pos };
      return;
    }
    if (_editTool === 'adjust') {
      const grip = _hitGrip(pos);
      if (!grip || !_page) return;
      _drawStart = { grip, start:pos, walls:_page.walls || [] };
      _preview = new K.Group({listening:false});
      _wallsLayer.add(_preview);
      _adjust(pos,_snapStep(e),false);
      return;
    }
    if (_editPane === 'private') {
      const drag = startMarker({x:pos.x/_CELL, y:pos.y/_CELL});
      if (!drag) return;
      _drawStart = { drag };
      const box = previewMarker(drag, drag.point);
      _preview = new K.Rect({
        x:box.x*_CELL, y:box.y*_CELL, width:box.w*_CELL, height:box.h*_CELL,
        stroke:drag.color, strokeWidth:2, fill:drag.color + '33', dash:[7,4], listening:false,
      });
      _wallsLayer.add(_preview);
      return;
    }
    _currentStep = _snapStep(e);

    let { col, row } = _snap(pos, _currentStep);

    if (_isLineTool(_editTool)) {
      const v = _snapVertex(col, row);
      if (v) { col = v.col; row = v.row; }
      _drawStart = { col, row };
      _hideSnapDot();
      _preview = new K.Line({
        points:      [col*_CELL, row*_CELL, col*_CELL, row*_CELL],
        stroke:      EDIT_COLOR[_editTool] || '#ef4444',
        strokeWidth: _editTool === 'window' ? 2 : 3,
        lineCap:     'round',
        dash:        _editTool === 'window' ? [8, 5] : [],
        listening:   false,
      });
    } else if (_isRectTool(_editTool)) {
      _drawStart = { col, row };
      const fill = _editTool === 'hide' ? 'rgba(77,59,132,.3)' : _editTool === 'reveal' ? 'rgba(72,218,191,.16)' : 'rgba(203,225,249,.12)';
      _preview = new K.Rect({
        x: col*_CELL, y: row*_CELL, width: 0, height: 0,
        fill, stroke: EDIT_COLOR[_editTool],
        strokeWidth: _editTool === 'reveal' ? 2.5 : 1.5,
        dash: _editTool === 'reveal' ? [10, 6] : [6, 4], listening: false,
      });
    } else { return; }
    _wallsLayer?.add(_preview);
    _wallsLayer?.batchDraw();
  };

  const onMove = e => {
    if (_sight) return;
    if (e.evt?.touches?.length > 1) return _cancelStructureGesture();
    if (_drawStart && _preview) {
      const pos = _worldPos(); if (!pos) return;
      if (_drawStart.grip) return _adjust(pos, _snapStep(e), false);
      if (_drawStart.drag) {
        const {x,y,w,h} = previewMarker(_drawStart.drag,{x:pos.x/_CELL, y:pos.y/_CELL});
        _preview.setAttrs({x:x*_CELL, y:y*_CELL, width:w*_CELL, height:h*_CELL});
        traceMeasure('walls',w,h);
        return;
      }
      _currentStep = _snapStep(e);
      let { col, row } = _snap(pos, _currentStep);

      if (_isLineTool(_editTool)) {
        const v = _snapVertex(col, row);
        if (v) { col = v.col; row = v.row; _showSnapDot(col, row); } else _hideSnapDot();
        _preview.points([_drawStart.col*_CELL, _drawStart.row*_CELL, col*_CELL, row*_CELL]);
        traceMeasure('walls', Math.hypot(col-_drawStart.col,row-_drawStart.row));
      } else if (_isRectTool(_editTool)) {
        const x = Math.min(_drawStart.col, col);
        const y = Math.min(_drawStart.row, row);
        const w = Math.abs(col - _drawStart.col);
        const h = Math.abs(row - _drawStart.row);
        _preview.x(x*_CELL); _preview.y(y*_CELL);
        _preview.width(w*_CELL); _preview.height(h*_CELL);
        traceMeasure('walls', w, h);
      }
      _wallsLayer?.batchDraw();
      return;
    }
    if (_editTool === 'adjust') {
      const pos = _worldPos();
      const grip = pos && _hitGrip(pos);
      _stage.container().style.cursor = grip ? (grip.end ? 'grab' : 'move') : 'crosshair';
      return;
    }
    // Hors tracé : indicateur d'aimantation uniquement pour outils ligne
    if (_isLineTool(_editTool)) {
      const pos = _worldPos(); if (!pos) { _hideSnapDot(); _wallsLayer?.batchDraw(); return; }
      const step = _snapStep(e);
      const { col, row } = _snap(pos, step);
      const v = _snapVertex(col, row);
      if (v) _showSnapDot(v.col, v.row); else _hideSnapDot();
      _wallsLayer?.batchDraw();
    }
  };

  const onUp = e => {
    if (e.evt?.touches?.length || e.evt?.type === 'touchcancel') return _cancelStructureGesture();
    traceMeasure('walls');
    if (!_drawStart) return;
    const pos = _worldPos();
    if (_preview) { _preview.destroy(); _preview = null; }
    _hideSnapDot();
    if (!pos) { _drawStart = null; return; }
    if (_drawStart.tap) {
      const first = _drawStart.tap;
      _drawStart = null;
      if (Math.hypot(pos.x-first.x, pos.y-first.y)*_stage.scaleX() >= 8) return;
      if (_editTool === 'light') {
        const step = _snapStep(e);
        const s = _snap(pos, step === 1 ? .5 : step);
        if (!_page?.lightSources?.some(l => Math.hypot(s.col-l.x, s.row-l.y) < .24)) _addLightSource(s.col, s.row);
      } else if (_editPane === 'private') startMarker({x:pos.x/_CELL, y:pos.y/_CELL}, true);
      else _deleteAtPos(pos);
      return;
    }
    if (_drawStart.grip) {
      _dragComplete = true;
      _adjust(pos, _snapStep(e), true);
      _drawStart = null;
      return;
    }
    if (_drawStart.drag) {
      const drag = _drawStart.drag;
      _drawStart = null;
      _dragComplete = true;
      placeMarker(drag,{x:pos.x/_CELL, y:pos.y/_CELL});
      return;
    }
    _currentStep = _snapStep(e);
    let { col, row } = _snap(pos, _currentStep);

    if (_isLineTool(_editTool)) {
      const v = _snapVertex(col, row);
      if (v) { col = v.col; row = v.row; }
      const minLen = _currentStep;
      if (Math.abs(col - _drawStart.col) >= minLen * 0.5 || Math.abs(row - _drawStart.row) >= minLen * 0.5) {
        _dragComplete = true;
        _addWall(_drawStart.col, _drawStart.row, col, row, _editTool);
      }
    } else if (_isRectTool(_editTool)) {
      const box = sceneBox(_drawStart, { col,row }, _page);
      _dragComplete = !!box;
      if (box && _editTool === 'room') _addRoom(box);
      else if (box) _addFogRect(_editTool, box);
    }
    _drawStart = null;
    _wallsLayer?.batchDraw();
  };

  const onContextMenu = e => {
    if (_sight) { e.evt.preventDefault(); return; }
    const moved = _rightDown
      ? Math.hypot(e.evt.clientX - _rightDown.x, e.evt.clientY - _rightDown.y) > 6
      : false;
    _rightDown = null;
    if (moved) return;
    if (_editPane === 'private') return;
    const pos = _worldPos();
    const fogOp = pos ? _fogOpAtPos(pos) : null;
    if (!fogOp) return;
    e.evt.preventDefault();
    e.cancelBubble = true;
    _selectItem(fogOp.id);
  };

  const testCell = e => {
    if (_sight?.mode !== 'cell' || !_mapPress?.(e)) return;
    const pos = _worldPos();
    if (!pos) return;
    _setSightPoint(Math.floor(pos.x/_CELL), Math.floor(pos.y/_CELL));
    fogUpdate(_page, _sight.tokens, true);
  };
  _stageEvts = {
    'click tap': testCell,
    mousedown: onDown, mousemove: onMove, mouseup: onUp,
    touchstart: onDown, touchmove: onMove, touchend: onUp, touchcancel:_cancelStructureGesture,
    contextmenu: onContextMenu,
  };
  Object.entries(_stageEvts).forEach(([ev, fn]) => _stage.on(ev, fn));
}

// ── Helpers éditeur ────────────────────────────────────────────────────────────

function _uid() { return Math.random().toString(36).slice(2, 10); }

function _addWall(x1, y1, x2, y2, type) {
  if (!_page) return;
  const segment = { id:_uid(), x1,y1,x2,y2,type,
    ...(type === 'door' || type === 'window' ? { open:false, locked:false } : {}) };
  const walls = insertStructure(_page.walls || [], segment, _uid);
  if (!walls) { showNotif('Ce segment chevauche une structure. Trace sur un seul mur ou modifie-le par clic droit.', 'info'); return; }
  _writeField('walls', walls);
}

function _addRoom(box) {
  let walls = _page.walls || [];
  for (const [x1,y1,x2,y2] of roomEdges(box)) {
    const next = insertStructure(walls, { id:_uid(), x1,y1,x2,y2, type:'wall' }, _uid);
    if (!next) { showNotif('Un côté recouvre une structure existante. Utilise le tracé Mur pour compléter la pièce.', 'info'); return; }
    walls = next;
  }
  _writeField('walls', walls);
}

function _addLightSource(x, y) {
  if (!_page) return;
  const light = { id:_uid(), x, y, radius:_lightRadius };
  _writeField('lightSources', [...(_page.lightSources || []), light]);
}

function _addFogRect(type, box) {
  _writeField('fogOps', [...(_page.fogOps || []), { id:_uid(), type, ...box }]);
}

export function fogCoverScene(pageId, cover) {
  if (!_editMode || !_page || _page.id !== pageId) return;
  const { cols = 24, rows = 18 } = _page;
  const item = { id:_uid(), type:'hide', x:0, y:0, w:cols, h:rows };
  _writeField('fogOps', cover ? [item] : []);
}

function _restoreEdit(undo) {
  if (!_page || !_editMode || _sight) return false;
  if (_editPane === 'private') return restoreGmPlan(undo);
  const stack = undo ? _placeHistory : _redoHistory;
  const next = undo ? _redoHistory : _placeHistory;
  while (stack.length) {
    const entry = stack.pop();
    const items = restoreSceneEdit(_page[entry.field] || [], entry, undo);
    if (!items) {
      _refreshWallsBar(_page);
      showNotif('Cet élément a été modifié entre-temps. Sa version actuelle est conservée.', 'info');
      return true;
    }
    _removeCtxMenu();
    _selectedId = null;
    next.push(entry);
    return _writeField(entry.field, items, { record:false });
  }
  return false;
}

export function fogUndo() { return _restoreEdit(true); }
export function fogRedo() { return _restoreEdit(false); }

function _fogOpAtPos(pos) {
  if (!_page || !pos) return null;
  const fogOps = _page.fogOps || [];
  for (let i = fogOps.length - 1; i >= 0; i--) {
    const r = fogOps[i];
    if (pos.x >= r.x*_CELL && pos.x <= (r.x+r.w)*_CELL && pos.y >= r.y*_CELL && pos.y <= (r.y+r.h)*_CELL) return r;
  }
  return null;
}

function _deleteAtPos(pos) {
  if (!_page) return;
  const C = _CELL, THRESH = C * 0.25;
  const walls  = _page.walls        || [];
  const lights = _page.lightSources || [];

  // Cherche un segment proche
  if (_editPane === 'walls') for (const w of walls) {
    const dx = w.x2-w.x1, dy = w.y2-w.y1, lenSq = (dx*dx+dy*dy)*C*C;
    if (lenSq < 1e-6) continue;
    const t = Math.max(0, Math.min(1, ((pos.x-w.x1*C)*dx*C+(pos.y-w.y1*C)*dy*C)/lenSq));
    const dist = Math.hypot(pos.x-(w.x1+t*dx)*C, pos.y-(w.y1+t*dy)*C);
    if (dist < THRESH) {
      _writeField('walls', walls.filter(x => x.id !== w.id));
      return;
    }
  }
  // Cherche une source lumineuse proche
  if (_editPane === 'lights') for (const ls of lights) {
    if (Math.hypot(pos.x - ls.x*C, pos.y - ls.y*C) < THRESH) {
      _writeField('lightSources', lights.filter(x => x.id !== ls.id));
      return;
    }
  }
  // Cherche un rectangle de brouillard sous le curseur (dernier ajouté en priorité)
  if (_editPane !== 'fog') return;
  const fogOp = _fogOpAtPos(pos);
  if (fogOp) {
    _writeField('fogOps', (_page.fogOps || []).filter(o => o.id !== fogOp.id));
  }
}

function _selectItem(id) {
  _selectedId = id;
  _removeCtxMenu();
  fogRenderWalls(_page, true);
  _showCtxMenu(id);
}

/** Supprime l'élément sélectionné (mur/porte/vitre, lumière ou zone de brouillard). */
function _deleteSelected() {
  const id = _selectedId;
  if (!id || !_page) return false;
  const walls  = _page.walls        || [];
  const lights = _page.lightSources || [];
  const ops    = _page.fogOps       || [];
  let patch = null;
  if      (walls.some(w => w.id === id))  patch = { walls:        walls.filter(w => w.id !== id) };
  else if (lights.some(l => l.id === id)) patch = { lightSources: lights.filter(l => l.id !== id) };
  else if (ops.some(o => o.id === id))    patch = { fogOps:       ops.filter(o => o.id !== id) };
  if (!patch) return false;
  const [field, items] = Object.entries(patch)[0];
  _writeField(field, items);
  _selectedId = null;
  _removeCtxMenu();
  fogRenderWalls(_page, true);
  return true;
}

// Touche Suppr/Delete : supprime l'élément sélectionné en mode édition (admin).
// Ignore la frappe si l'utilisateur tape dans un champ de saisie.
function _fogKeydown(e) {
  if (_sight) return;
  if (e.key !== 'Delete' && e.key !== 'Backspace') return;
  if (_editMode && _editPane === 'private' && !e.defaultPrevented && !document.querySelector('#modal-overlay.show')
      && !e.target.closest?.('input,textarea,select,[contenteditable]') && removeSelectedMarker()) {
    e.preventDefault();
    return;
  }
  if (!_editMode || !_selectedId || !_ctxMenu || e.defaultPrevented || document.querySelector('#modal-overlay.show')) return;
  const t = e.target;
  const tag = t?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t?.isContentEditable) return;
  e.preventDefault();
  _deleteSelected();
}

// ── Menu contextuel ────────────────────────────────────────────────────────────

function _showCtxMenu(id) {
  _removeCtxMenu();
  if (!_stage || !_page) return;

  const wall  = (_page.walls        || []).find(w => w.id === id);
  const light = (_page.lightSources || []).find(l => l.id === id);
  const fogOp = (_page.fogOps       || []).find(o => o.id === id);
  if (!wall && !light && !fogOp) return;

  // Position écran
  const p  = _stage.getPointerPosition() || { x: 0, y: 0 };
  const rect = _stage.container().getBoundingClientRect();
  const sx = p.x + rect.left;
  const sy = p.y + rect.top;

  const menu = document.createElement('div');
  menu.id = 'fog-ctx-menu';
  menu.className = 'vtt-fog-ctx';
  menu.setAttribute('role','dialog');
  const state = wall && vttWallState(wall);
  const title = wall ? state.label : light ? 'Source lumineuse' : fogOp.type === 'hide' ? 'Zone masquée' : 'Zone révélée';
  menu.setAttribute('aria-label', title);
  const size = wall ? Math.hypot(wall.x2-wall.x1, wall.y2-wall.y1) : 0;
  const number = n => Number(n).toLocaleString('fr-FR',{ maximumFractionDigits:2 });
  const detail = wall ? `${number(size)} case${size > 1 ? 's' : ''} · ${state.stateLabel}${state.locked ? ' · Verrouillée' : ''}`
    : light ? 'Éclairage dynamique' : `${number(fogOp.w)} × ${number(fogOp.h)} cases`;
  menu.innerHTML = `<header><div><b>${title}</b><small>${detail}</small></div>
    <button type="button" aria-label="Fermer" class="vtt-fog-close">×</button></header>`;
  const sceneId = _page.id;
  const dismiss = () => {
    _selectedId = null;
    _removeCtxMenu();
    if (_page?.id === sceneId) fogRenderWalls(_page, true);
  };
  menu.querySelector('.vtt-fog-close').onclick = dismiss;
  const btn = (label, fn, className = '', parent = menu) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.className = className;
    b.onclick = () => {
      if (_page?.id === sceneId) fn();
      dismiss();
    };
    parent.appendChild(b);
    return b;
  };
  const transform = (field, callback) => {
    const list = _page?.[field] || [];
    _writeField(field, list.map(v => v.id === id ? callback(v) : v));
  };
  if (wall) {
    if (state.canOpen) {
      btn(state.open ? 'Fermer le passage' : 'Ouvrir le passage', () => {
        const live = _page.walls.find(w => w.id === id);
        if (live) _toggleDoor(live,true);
      }, 'is-primary');
      btn(state.locked ? 'Déverrouiller' : 'Verrouiller', () => transform('walls',
        item => ({ ...item, locked:!item.locked, open:!!item.locked && !!item.open })));
    }
    if (wall.type === 'door') {
      const row = document.createElement('div');
      row.className = 'vtt-door-swing';
      row.setAttribute('role','group');
      row.setAttribute('aria-label','Sens d’ouverture de la porte');
      btn('Inverser le sens', () => transform('walls', item => ({...item, flipped:!item.flipped})), '', row);
      btn('Changer le pivot', () => transform('walls', item => ({
        ...item, x1:item.x2,y1:item.y2,x2:item.x1,y2:item.y1, flipped:!item.flipped,
      })), '', row);
      menu.appendChild(row);
    }
    const group = document.createElement('div');
    group.className = 'vtt-fog-types';
    group.setAttribute('role','group');
    group.setAttribute('aria-label','Type de structure');
    for (const meta of Object.values(VTT_WALL_TYPES)) {
      const current = meta.type === state.type;
      const option = btn(meta.label, () => transform('walls', item => ({
        ...item, type:meta.type, open:meta.canOpen && !!item.open, locked:meta.canOpen && !!item.locked,
      })), current ? 'is-primary' : '', group);
      option.disabled = current;
    }
    menu.appendChild(group);
  } else if (light) {
    const row = document.createElement('label');
    row.innerHTML = 'Rayon <input type="number" min="1" max="40" step="1" aria-label="Rayon de la source"> cases';
    const input = row.querySelector('input');
    input.value = light.radius ?? LIGHT_DEF_R;
    const commit = () => {
      const radius = Math.max(1, Math.min(40, parseInt(input.value) || LIGHT_DEF_R));
      input.value = radius;
      if (_page?.id === sceneId && _page.lightSources.find(l => l.id === id)?.radius !== radius)
        transform('lightSources', l => ({ ...l, radius }));
    };
    input.onchange = commit;
    input.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); commit(); dismiss(); } };
    menu.appendChild(row);
  } else {
    btn(fogOp.type === 'hide' ? 'Révéler la zone' : 'Masquer la zone', () =>
      transform('fogOps', op => ({ ...op, type:op.type === 'hide' ? 'reveal' : 'hide' })), 'is-primary');
  }
  btn('Supprimer', () => {
    const field = wall ? 'walls' : light ? 'lightSources' : 'fogOps';
    _writeField(field, (_page[field] || []).filter(item => item.id !== id));
  }, 'is-danger');

  document.body.appendChild(menu);
  _ctxMenu = menu;
  const left = sx + menu.offsetWidth + 12 > window.innerWidth ? sx - menu.offsetWidth - 8 : sx + 8;
  menu.style.left = Math.max(6, Math.min(left, window.innerWidth - menu.offsetWidth - 6)) + 'px';
  menu.style.top = Math.max(6, Math.min(sy + 6, window.innerHeight - menu.offsetHeight - 6)) + 'px';
  const stop = menu._stop = new AbortController();
  document.addEventListener('pointerdown', e => {
    if (!menu.contains(e.target)) _removeCtxMenu();
  }, { signal:stop.signal, capture:true });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismiss(); }
  }, { signal:stop.signal, capture:true });
}

function _removeCtxMenu() {
  _ctxMenu?._stop.abort();
  _ctxMenu?.remove();
  _ctxMenu = null;
}

// ── Barre d'outils de l'éditeur (dans le DOM) ──────────────────────────────────

export function _refreshWallsBar(page) {
  const bar = document.getElementById('vtt-walls-bar');
  if (!bar) return;
  const fogOn = page?.fogEnabled ?? false;
  const set = (selector, value) => {
    const node = bar.querySelector(selector);
    if (node && node !== document.activeElement) node.value = value;
  };
  bar.querySelector('[data-join-handles]')?.setAttribute('aria-pressed',String(_joinHandles));
  set('[data-fog-step]',_gridMode);
  set('[data-light-radius]',_lightRadius);
  set('[data-vision-radius]',fogVisionRadiusCells(page));
  bar.querySelectorAll('[data-fog-alpha]').forEach(btn =>
    btn.setAttribute('aria-pressed',String(Number(btn.dataset.fogAlpha) === _adminOpacity)));
  const radius = bar.querySelector('[data-vision-radius]');
  if (radius) radius.disabled = !fogOn || fogHasUnlimitedVision(page);
  const counts = { private:gmPlanCount(), walls:page?.walls?.length || 0, lights:page?.lightSources?.length || 0, fog:page?.fogOps?.length || 0 };
  for (const n of bar.querySelectorAll('[data-scene-count]')) n.textContent = counts[n.dataset.sceneCount];
  for (const node of bar.querySelectorAll('[data-lock-visibility]')) {
    node.setAttribute('aria-pressed',String(node.dataset.lockVisibility === (page?.lockVisibility || 'always')));
  }
  bar.querySelectorAll('[data-fog-tool]').forEach(b => {
    b.classList.toggle('active', b.dataset.fogTool === _editTool);
    b.setAttribute('aria-pressed',String(b.dataset.fogTool === _editTool));
  });
  const fogBtn = bar.querySelector('#vtt-fog-toggle');
  if (fogBtn) {
    fogBtn.classList.toggle('active', fogOn);
    fogBtn.setAttribute('aria-checked', String(fogOn));
  }
  const status = bar.querySelector('[data-fog-status]');
  if (status) status.textContent = fogOn
    ? (fogHasUnlimitedVision(page) ? 'Actif · vision illimitée' : `Actif · vision partagée ${fogVisionRadiusCells(page)} cases`)
    : 'Inactif · seules les zones masquées restent cachées';
  const visionBtn = bar.querySelector('#vtt-vision-unlimited-toggle');
  if (visionBtn) {
    visionBtn.classList.toggle('active', fogHasUnlimitedVision(page));
    visionBtn.setAttribute('aria-checked', String(fogHasUnlimitedVision(page)));
    visionBtn.disabled = !fogOn;
  }
  const visionStatus = bar.querySelector('[data-vision-status]');
  if (visionStatus) visionStatus.textContent = fogHasUnlimitedVision(page)
    ? 'Sans limite · murs respectés'
    : `${fogVisionRadiusCells(page)} cases autour du groupe`;
  const undoBtn = bar.querySelector('#vtt-fog-undo-btn');
  const redoBtn = bar.querySelector('#vtt-fog-redo-btn');
  const clearBtn = bar.querySelector('#vtt-fog-clear-btn');
  if (undoBtn) undoBtn.disabled = !fogCanUndo();
  if (redoBtn) redoBtn.disabled = !fogCanRedo();
  if (clearBtn) clearBtn.disabled = !(page?.fogOps || []).length;
}

// ═══════════════════════════════════════════════════════════════════════════════
// BLOCAGE DE DÉPLACEMENT
// ═══════════════════════════════════════════════════════════════════════════════
