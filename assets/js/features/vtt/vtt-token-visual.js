// Métadonnées visuelles pures des tokens VTT.
// Ce module ne dépend ni de Konva, ni du DOM, ni de Firestore : il peut donc
// alimenter à la fois le canvas, l'infobulle et les tests sans dupliquer les
// règles de présentation.

import { _cellInShape } from '../../shared/spell-zones.js';
import { summonExpired, effectIsActive, effectTurnsLeft, periodicFormula } from './vtt-effect-clock.js';
import { pendingRecharges, isInnateEffect, creatureRegen } from './vtt-creature-uses.js';
import { sameCamp } from './vtt-attack-rules.js';
import { tokenEffectTone } from '../../shared/token-effects-summary.js';
import { caChange } from './vtt-defense.js';
import { _searchIncludes } from '../../shared/html.js';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export const TOKEN_EFFECT_TONE_RING = Object.freeze({
  negative: '#f87171',
  positive: '#4ade80',
  neutral: '#a5b4fc',
});

const hexRgb = value => {
  let hex = String(value || '').trim().replace(/^#/, '');
  if (hex.length === 3) hex = [...hex].map(char => char + char).join('');
  if (!/^[0-9a-f]{6}$/i.test(hex)) return null;
  return [0, 2, 4].map(index => parseInt(hex.slice(index, index + 2), 16));
};

/** Mélange une couleur d'effet dans le fond presque noir du token. */
export function tokenEffectTint(hex, base = '#070b12', amount = .3) {
  const foreground = hexRgb(hex) || hexRgb('#64748b');
  const background = hexRgb(base) || hexRgb('#070b12');
  const ratio = clamp(Number(amount) || 0, 0, 1);
  return `#${background.map((value, index) => Math.round(value * (1 - ratio) + foreground[index] * ratio)
    .toString(16).padStart(2, '0')).join('')}`;
}

/** Décompose le numéro final utilisé lors de la duplication des créatures. */
export function tokenNameParts(name) {
  const full = String(name || '?').trim() || '?';
  const match = full.match(/^(.*\S)\s(\d{1,3})$/);
  const base = (match?.[1] || full).trim() || full;
  return {
    full,
    base,
    first: base.split(/[ ']/)[0] || base,
    ordinal: match ? Number(match[2]) : null,
  };
}

export function tokenOrdinal(name, peerNames = []) {
  const current = tokenNameParts(name);
  if (current.ordinal != null) return current.ordinal;
  return (peerNames || []).some(peerName => {
    const peer = tokenNameParts(peerName);
    return peer.base === current.base && peer.ordinal != null;
  }) ? 1 : null;
}

// La liste du MJ et les flèches de fiche suivent la même file. Elle ne
// dépend ni des PV ni de la sélection ; « Loup 10 » vient après « Loup 9 ».
const encounterOrder = new Intl.Collator('fr', { numeric:true, sensitivity:'base' });
export function sceneRoster(tokens, pageId, name = t => t.name) {
  if (!pageId) return [];
  const numbered = new Set();
  const rows = [];
  for (const token of tokens) {
    if (!token?.id || token.pageId !== pageId) continue;
    const parts = tokenNameParts(name(token));
    if (parts.ordinal != null) numbered.add(parts.base);
    rows.push({ token, ...parts });
  }
  for (const row of rows) {
    if (row.ordinal == null && numbered.has(row.base)) row.ordinal = 1;
  }
  return rows.sort((a,b) => encounterOrder.compare(a.base,b.base)
    || (a.ordinal ?? 0) - (b.ordinal ?? 0) || String(a.token.id).localeCompare(String(b.token.id)));
}

// « loup 2 » vise le Loup des glaces n° 2, pas les exemplaires 12 ou 20.
// Même règle dans le pupitre et dans la distribution sur la scène.
export function sceneTokenSearch(query) {
  const terms = String(query || '').trim().split(/\s+/).filter(Boolean);
  return (label, ordinal) => terms.every(term => {
    if (/^#?\d{1,3}$/.test(term) && (ordinal != null || term.startsWith('#'))) {
      return ordinal === Number(term.replace('#',''));
    }
    return _searchIncludes(label,term);
  });
}

export function creatureLineup(tokens, current, name) {
  if (!current?.beastId) return [];
  return sceneRoster(tokens.filter(t => t?.beastId === current.beastId),
    current.pageId, name);
}

function fitTokenPlateEllipsis(text, maxWidth, measure) {
  const source = String(text || '');
  if (measure(source, 700) <= maxWidth) return source;
  let candidate = source;
  while (candidate.length > 1 && measure(`${candidate.trimEnd()}…`, 700) > maxWidth) {
    candidate = candidate.slice(0, -1);
  }
  return `${candidate.trimEnd()}…`;
}

// L'infobulle doit dégager le nom entier, y compris lorsque la plaque
// est décalée par les autres pions. Préférer un côté, sinon le haut/bas.
export function tokenTipPosition(bounds, target, width, height) {
  const x = (target.left + target.right - width) / 2;
  const y = (target.top + target.bottom - height) / 2;
  const right = target.right + 10, left = target.left - 10 - width;
  const above = target.top - 10 - height, below = target.bottom + 10;
  const clamp = (n, low, high) => Math.max(low, Math.min(n, high));
  const options = [[right,y], [left,y], [x,above], [x,below]];
  let best, least = Infinity;
  for (const [px,py] of options) {
    const l = clamp(px,bounds.left,bounds.right-width);
    const t = clamp(py,bounds.top,bounds.bottom-height);
    const overlap = Math.max(0, Math.min(target.right,l+width)-Math.max(target.left,l))
      * Math.max(0, Math.min(target.bottom,t+height)-Math.max(target.top,t));
    if (overlap < least) { best = { left:l, top:t }; least = overlap; }
    if (!overlap) break;
  }
  return best;
}

/**
 * Choisit la plaque la plus riche qui tient dans maxWidth. `names` est ordonné
 * du nom préféré au repli (base complète, puis premier mot).
 */
export function tokenPlateFit({
  names = [], value = '', reserve = [], dropValue = false,
  maxWidth = 0, left = 0, right = 0, gap = 0,
  measure = text => String(text || '').length,
} = {}) {
  const candidates = [...new Set((names || []).map(name => String(name || '')).filter(Boolean))];
  if (!candidates.length) candidates.push('?');
  const originalValue = value == null ? '' : String(value);
  const values = dropValue && originalValue ? [originalValue, ''] : [originalValue];
  const reserveWidths = (reserve || []).filter(item => item != null && String(item) !== '')
    .map(item => measure(String(item), 800));
  const valueWidth = candidate => candidate
    ? Math.max(measure(candidate, 800), ...reserveWidths, 0)
    : 0;
  const totalWidth = (name, candidate, width) => left + measure(name, 700)
    + (candidate ? gap + width : 0) + right;

  for (const candidate of values) {
    const width = valueWidth(candidate);
    for (const name of candidates) {
      const total = totalWidth(name, candidate, width);
      if (total <= maxWidth) {
        return { name, value:candidate, valueWidth:width, width:total, dropped:!!originalValue && !candidate };
      }
    }
  }

  const candidate = values[values.length - 1];
  const width = valueWidth(candidate);
  const available = Math.max(0, maxWidth - left - right - (candidate ? gap + width : 0));
  const name = fitTokenPlateEllipsis(candidates[candidates.length - 1], available, measure);
  return {
    name,
    value:candidate,
    valueWidth:width,
    width:Math.min(maxWidth, totalWidth(name, candidate, width)),
    dropped:!!originalValue && !candidate,
  };
}

export const TOKEN_BUFF_VIZ = Object.freeze({
  dot:             { icon: '🩸', color: '#dc2626', label: 'Dégâts par tour' },
  regen:           { icon: '💚', color: '#22c55e', label: 'Régénération' },
  dmg_bonus:       { icon: '⚔️', color: '#f59e0b', label: 'Bonus de dégâts' },
  move_bonus:      { icon: '👢', color: '#22c55e', label: 'Déplacement augmenté' },
  move_debuff:     { icon: '👢', color: '#9a3412', label: 'Déplacement réduit' },
  range_bonus:     { icon: '🏹', color: '#0ea5e9', label: 'Portée augmentée' },
  toucher_bonus:   { icon: '🎯', color: '#e8b84b', label: 'Bonus au toucher' },
  ca:              { icon: '🛡', color: '#06b6d4', label: 'Classe d’armure' },
  shield_reactive: { icon: '🛡', color: '#a78bfa', label: 'Bouclier réactif' },
  enchantment:     { icon: '✨', color: '#e8b84b', label: 'Enchantement' },
  affliction:      { icon: '💀', color: '#8b5cf6', label: 'Affliction' },
  weapon_replace:  { icon: '🔮', color: '#a78bfa', label: 'Arme invoquée' },
  suspended_spell: { icon: '⏸', color: '#818cf8', label: 'Sort suspendu' },
  lucky_reroll:    { icon: '🍀', color: '#84cc16', label: 'Relance chanceuse' },
});

export function tokenHealthMeta(hp, hpMax) {
  const current = Number(hp);
  const maximum = Number(hpMax);
  const known = hp !== null && hp !== undefined && hpMax !== null && hpMax !== undefined
    && Number.isFinite(current) && Number.isFinite(maximum);
  if (!known) {
    return { known: false, current: null, maximum: null, ratio: 0.5, label: 'Inconnu', tone: 'unknown', color: '#64748b', isDown: false };
  }
  const ratio = maximum > 0 ? clamp(current / maximum, 0, 1) : (current > 0 ? 1 : 0);
  if (current <= 0) return { known: true, current, maximum, ratio: 0, label: 'À terre', tone: 'down', color: '#ef4444', isDown: true };
  if (ratio <= 0.25) return { known: true, current, maximum, ratio, label: 'Critique', tone: 'critical', color: '#ef4444', isDown: false };
  if (ratio <= 0.5) return { known: true, current, maximum, ratio, label: 'Blessé', tone: 'wounded', color: '#f59e0b', isDown: false };
  if (ratio <= 0.75) return { known: true, current, maximum, ratio, label: 'Entamé', tone: 'hurt', color: '#a3e635', isDown: false };
  return { known: true, current, maximum, ratio, label: 'En forme', tone: 'healthy', color: '#22c38e', isDown: false };
}

/**
 * Adapte l'état de santé au niveau d'information du spectateur.
 *
 * Une estimation joueur arrivée à 0 ne signifie jamais que la créature est
 * réellement morte. Pour un ennemi masqué, seul `actualDown` peut donc afficher
 * le crâne / le grisage. L'estimation reste bien à 0, mais son libellé demeure
 * « Critique » tant que les vrais PV du token ne sont pas épuisés.
 */
export function tokenVisibleHealthMeta(hp, hpMax, { hidden = false, actualDown = false } = {}) {
  const health = tokenHealthMeta(hp, hpMax);
  const isDown = hidden ? !!actualDown : (health.isDown || !!actualDown);
  if (hidden && health.isDown && !isDown) {
    return { ...health, label:'Critique', tone:'critical', color:'#ef4444', isDown:false };
  }
  return { ...health, isDown };
}

// Une correction de la fiche ou du carnet n’est pas une action de combat.
// On n’anime que deux mesures comparables d’une même jauge.
export function tokenVitalDelta(before, after, beforeMax, afterMax, syncing = false) {
  if (syncing || beforeMax !== afterMax || !Number.isFinite(before) || !Number.isFinite(after)) return 0;
  return after - before;
}

// À gauche de la CA, un rail partagé entre les effets et l'indicateur
// de débordement. Les pions 2×2 ont des icônes agrandies, mais pas 5 cases
// entières de libre : on adapte le pas à la place réelle.
export function tokenEffectRail(width, scale, count, detailed) {
  const maxShield = 21 * scale * (detailed ? .87 / .82 : 1.15);
  const left = -width/2 + 2;
  const room = width - maxShield - 5;
  const step = Math.min((detailed && scale === 1 ? 15 : 18) * scale, room / Math.max(1,count));
  return { start:left + (room - count*step)/2, step, side:step-1.6*scale };
}

export function tokenDetailLevel(scale = 1) {
  const value = Number(scale);
  if (!Number.isFinite(value) || value >= 0.82) return 'detailed';
  if (value >= 0.58) return 'standard';
  return 'compact';
}

const TOKEN_HIDDEN_HEALTH_RATIOS = Object.freeze({
  critical: 0.18,
  wounded: 0.42,
  hurt: 0.66,
  healthy: 1,
  down: 0,
  unknown: 0.5,
});

/** Les joueurs ne voient jamais la valeur exacte des PV ennemis : leur anneau
 * utilise des paliers visuels stables, suffisamment précis pour lire l'état
 * général sans permettre de déduire le total réel. */
export function tokenHiddenHealthRatio(tone = 'unknown') {
  return TOKEN_HIDDEN_HEALTH_RATIOS[tone] ?? TOKEN_HIDDEN_HEALTH_RATIOS.unknown;
}

/** Géométrie pure des arcs du médaillon. Les angles sont exprimés dans le même
 * repère que la maquette (0° en haut, sens horaire) afin de garder le rendu et
 * ses mises à jour temps réel parfaitement synchronisés. */
export function tokenResourceArcs({ hasMana = false, hpRatio = 0, pmRatio = 0, down = false } = {}) {
  const hp = clamp(Number(hpRatio) || 0, 0, 1);
  const pm = clamp(Number(pmRatio) || 0, 0, 1);
  if (!hasMana) {
    const start = 198;
    const span = 324;
    return {
      hpTrack: { start, span },
      hpFill: { start, span: down ? 0 : span * hp },
      pmTrack: null,
      pmFill: null,
    };
  }
  const span = 155;
  return {
    hpTrack: { start: 198, span },
    hpFill: { start: 198, span: down ? 0 : span * hp },
    pmTrack: { start: 7, span },
    // Le mana se remplit depuis le bas de l'arc droit.
    pmFill: { start: 162 - span * pm, span: span * pm },
  };
}

export function tokenRelationTone(source, target, friendlyAction = false) {
  if (friendlyAction) return 'friendly';
  if (!source || !target) return 'selected';
  return sameCamp(source,target) ? 'friendly' : 'hostile';
}

/** Métadonnées d'empreinte tactique, indépendantes du portrait rond. */
// Géométrie en cases. L'espace entre deux pions est partagé à parts égales,
// sans faire dépendre la largeur d'un nom d'un pion invisible pour le joueur.
// Les entrées sont dans l'ordre de peinture, la dernière au-dessus de la pile.
export function tokenCaptionSlots(entries) {
  const occupied = new Map(), stacks = new Map(), slots = new Map();
  for (const { id, col, row, w, h } of entries) {
    const { width, height } = tokenFootprintMeta(w, h);
    const bottom = row + height - 1;
    const key = `${col}:${row}`;
    let pile = stacks.get(key);
    if (!pile) stacks.set(key, pile = []);
    pile.push(id);
    for (let y = row; y <= bottom; y++) {
      for (let x = col; x < col + width; x++) occupied.set(`${x}:${y}`, id);
    }
    slots.set(id, { col, row, bottom, width, left:0, right:0, below:false });
  }
  for (const pile of stacks.values()) {
    for (const id of pile) {
      const slot = slots.get(id);
      slot.count = pile.length;
      // Une petite figurine sous une créature 2×2 peut être entièrement
      // couverte même si leurs coins supérieurs gauches ne coïncident pas.
      slot.top = id === pile.at(-1) && (slot.width !== 1 || slot.row !== slot.bottom || occupied.get(`${slot.col}:${slot.row}`) === id);
      if (!slot.top) continue;
      const { col, bottom, width } = slot;
      const free = (x, y) => !occupied.has(`${x}:${y}`);
      for (let i = 1; i <= 2 && free(col - i, bottom); i++) slot.left += .5;
      for (let i = 0; i < 2 && free(col + width + i, bottom); i++) slot.right += .5;
      slot.below = true;
      for (let x = Math.floor(col-slot.left); x < col+width+slot.right; x++) {
        if (!free(x, bottom+1)) { slot.below = false; break; }
      }
    }
  }
  return slots;
}

export function tokenFootprintMeta(width = 1, height = 1) {
  const w = Math.max(1, Math.min(5, parseInt(width) || 1));
  const h = Math.max(1, Math.min(5, parseInt(height) || 1));
  return {
    width: w,
    height: h,
    isLarge: w > 1 || h > 1,
    label: `${w}×${h}`,
  };
}

export function tokenDeltaMeta(delta, resource = 'hp') {
  const value=Number(delta);
  if (!Number.isFinite(value) || value===0) return null;
  const mana=resource==='pm';
  const positive=value>0;
  return {
    value,
    resource:mana?'pm':'hp',
    label:`${positive?'+':'−'}${Math.abs(Math.round(value))} ${mana?'PM':'PV'}`,
    color:mana?(positive?'#67e8f9':'#a78bfa'):(positive?'#4ade80':'#fb7185'),
  };
}

// Le cartouche se place dans le vide, relié au pion par une pointe.
// S'il n'y a pas de place entre les voisins, il reste sur SON portrait.
// Toutes les coordonnées sont en pixels de l'écran (indépendantes du zoom).
export function tokenDeltaPlacement({x, y, radius, width, height, blocked = [], viewport}) {
  const edge = 4;
  const fits = ({left,top}) => left >= edge && left + width <= viewport.width - edge
    && top >= edge && top + height <= viewport.height - edge;
  if (x + radius < 0 || y + radius < 0 || x - radius > viewport.width || y - radius > viewport.height) return null;
  const gap = radius + 8;
  // Réserver le bas du portrait pour sa plaque de nom.
  const baseline = y - height / 2 - Math.min(7, Math.max(0, height / 2 - radius + 6));
  const sides = [
    {side:'right', left:x + gap, top:baseline},
    {side:'left', left:x - gap - width, top:baseline},
    {side:'top', left:x - width / 2, top:y - gap - height},
    {side:'bottom', left:x - width / 2, top:y + gap + 10},
  ];
  for (const rect of sides) {
    if (!fits(rect)) continue;
    if (blocked.some(b => rect.left < b.right + 2 && rect.left + width > b.left - 2
      && rect.top < b.bottom + 2 && rect.top + height > b.top - 2)) continue;
    return rect;
  }
  return {
    side:'center',
    left:Math.max(edge,Math.min(x - width / 2, viewport.width - width - edge)),
    top:Math.max(edge,Math.min(y - height / 2, viewport.height - height - edge)),
  };
}

/** Une zone touche un token dès qu'une partie de son empreinte occupe une case
 * couverte. Les anciens calculs ne testaient que le centre du portrait, ce qui
 * excluait les grands tokens placés sur le bord d'une AoE. */
export function tokenFootprintIntersectsZone(token = {}, zone = {}) {
  const cellSize = Math.max(1, Number(zone.cellSize) || 1);
  const col = Number(token.col);
  const row = Number(token.row);
  const width = Math.max(1, Math.min(5, Number(token.width) || 1));
  const height = Math.max(1, Math.min(5, Number(token.height) || 1));
  const zoneX = Number(zone.x);
  const zoneY = Number(zone.y);
  const zoneW = Math.max(0, Number(zone.width) || 0);
  const zoneH = Math.max(0, Number(zone.height) || 0);
  if (![col, row, zoneX, zoneY].every(Number.isFinite) || zoneW <= 0 || zoneH <= 0) return false;

  const x1 = zoneX - zoneW / 2;
  const x2 = zoneX + zoneW / 2;
  const y1 = zoneY - zoneH / 2;
  const y2 = zoneY + zoneH / 2;
  const tokenX1 = col * cellSize;
  const tokenX2 = (col + width) * cellSize;
  const tokenY1 = row * cellSize;
  const tokenY2 = (row + height) * cellSize;
  if (tokenX1 >= x2 || tokenX2 <= x1 || tokenY1 >= y2 || tokenY2 <= y1) return false;

  const shape = zone.shape || 'rect';
  if (shape === 'rect') return true;

  // Formes non rectangulaires : couverture EN CASES (même prédicat que le rendu →
  // cohérence parfaite entre ce qu'on voit et ce qui est touché). On teste le centre
  // de chaque case occupée par le token contre la case correspondante de la zone.
  const cols = Math.max(1, Math.round(zoneW / cellSize));
  const rows = Math.max(1, Math.round(zoneH / cellSize));
  const dir = zone.coneDir || 'down';
  for (let dx = 0; dx < width; dx += 1) {
    for (let dy = 0; dy < height; dy += 1) {
      const cx = (col + dx + 0.5) * cellSize;
      const cy = (row + dy + 0.5) * cellSize;
      if (cx < x1 || cx > x2 || cy < y1 || cy > y2) continue;
      const ci = Math.floor((cx - x1) / cellSize);
      const ri = Math.floor((cy - y1) / cellSize);
      if (_cellInShape(shape, ci, ri, cols, rows, dir)) return true;
    }
  }
  return false;
}

export function tokenMovementMeta(baseMovement = 6, bonusMovement = 0, movedCells = 0) {
  const finiteOrZero = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  const maximum = Math.max(0, finiteOrZero(baseMovement) + finiteOrZero(bonusMovement));
  const used = Math.max(0, finiteOrZero(movedCells));
  const remaining = Math.max(0, maximum - used);
  return { maximum, used, remaining, exhausted: maximum > 0 && remaining === 0 };
}

// Largeur de la zone hors commandes. Des emplacements entiers évitent de
// masquer la moitié d'un nom derrière le chrono ou une flèche.
export function ribbonLayout(width, total) {
  const size = Math.max(0, Math.floor(width));
  const compact = size + 4 < total * 116;
  const arrows = compact && size >= 252 && size + 4 < total * 66;
  const available = arrows ? size - 60 : size;
  const visible = compact ? Math.max(1, Math.min(total, Math.floor((available + 4) / 66))) : Math.max(1, total);
  const slot = Math.min(compact ? 112 : 156, Math.floor((available + 4) / visible) - 4);
  return { compact, arrows, visible, slot };
}

// Même liste pour le ruban, son détail et la commande « Suivant ».
// Côté joueur les rangs sont recalculés sans laisser de trous révélateurs.
export function turnParticipants(tokens, pageId, admin) {
  if (!pageId) return [];
  return Object.values(tokens || {})
    .filter(entry => admin || !entry?.data || !('shape' in entry) || entry.shape?.visible?.())
    .map(entry => entry?.data || entry)
    .filter(t => t?.id && t.pageId === pageId && ['player','npc','enemy'].includes(t.type)
      && (admin || (t.visible !== false && t.type !== 'enemy')));
}

export function turnCursor(order, activeId) {
  const pos = order.indexOf(activeId);
  const last = pos >= 0 && pos === order.length - 1;
  return { pos, last, next:order[last ? 0 : pos + 1] ?? null };
}

// Déplacer un rang ne change ni l'ordre relatif des autres participants
// ni le pion dont c'est le tour, y compris pour un ordre mixte PJ/ennemis.
export function moveInTurnOrder(order, id, delta) {
  const from = order.indexOf(id);
  const to = clamp(from + Math.trunc(Number(delta) || 0), 0, order.length - 1);
  if (from < 0 || from === to) return order;
  const next = order.slice();
  next.splice(from,1);
  next.splice(to,0,id);
  return next;
}

export function normalizeTokenTurnOrder(storedOrder = [], tokens = [], getName = token => token?.name || token?.id || '') {
  const usable = tokens.filter(token => token?.id);
  const validIds = new Set(usable.map(token => token.id));
  const seen = new Set();
  const order = [];
  for (const id of storedOrder || []) {
    if (!validIds.has(id) || seen.has(id)) continue;
    seen.add(id);
    order.push(id);
  }
  const typeRank = { player: 0, npc: 1, enemy: 2 };
  const missing = usable.filter(token => !seen.has(token.id)).sort((a, b) => {
    const type = (typeRank[a.type] ?? 9) - (typeRank[b.type] ?? 9);
    if (type) return type;
    const name = encounterOrder.compare(String(getName(a)), String(getName(b)));
    return name || String(a.id).localeCompare(String(b.id));
  });
  return [...order, ...missing.map(token => token.id)];
}

export function tokenBuffLabel(buff) {
  if (buff.type === 'ca' && Number(buff.bonus)) return 'CA ' + caChange(Number(buff.bonus));
  return TOKEN_BUFF_VIZ[buff.type]?.label || buff.sortLabel || 'Effet';
}

export function tokenActiveEffects(token = {}, conditionById = {}, round = 0) {
  const active = effect => effectIsActive(effect, round);
  const conditions = (token.conditions || []).filter(active).map(condition => {
    const meta = conditionById[condition.id] || {};
    return {
      kind: 'condition',
      key: condition.id || 'condition',
      icon: meta.icon || condition.icon || '⛓',
      color: meta.color || condition.color || '#64748b',
      label: meta.label || condition.label || condition.id || 'État',
      tone: meta.beneficial || condition.beneficial ? 'positive' : 'negative',
      turnsLeft: effectTurnsLeft(condition, round),
    };
  });
  const buffs = (token.buffs || []).filter(b => !isInnateEffect(b) && active(b)).map(buff => {
    const meta = TOKEN_BUFF_VIZ[buff.type] || {};
    return {
      kind: 'buff',
      key: buff.type || buff.sortLabel || 'buff',
      icon: meta.icon || buff.icon || '✨',
      color: meta.color || buff.color || '#9ca3af',
      label: tokenBuffLabel(buff),
      source: buff.sortLabel && meta.label ? buff.sortLabel : '',
      tone: tokenEffectTone(buff),
      turnsLeft: effectTurnsLeft(buff, round),
      ...(buff.type === 'dot' || buff.type === 'regen' ? { formula:periodicFormula(buff) } : {}),
    };
  });
  return [...conditions, ...buffs];
}

// Projection sans jet et sans mutation. Une durée de 1 inclut le tour en cours :
// le bonus disparaît AVANT le prochain déclenchement périodique.
export function roundEffects(token, library, round, weapons, traits) {
  if (summonExpired(token,round+1)) {
    return [{ label:token.summonKind === 'sentinelle' ? 'Sentinelle' : 'Invocation',
      turnsLeft:1, next:'Expire', tone:'expiry', due:true }];
  }
  const effects = tokenActiveEffects(token, library, round);
  if (token.summonExpiresAtRound != null && token.summonExpiresAtRound >= round) {
    effects.push({ label:'Invocation', turnsLeft:token.summonExpiresAtRound - round + 1 });
  }
  const lines = effects.map(({ label, key, tone, turnsLeft, source, formula }) => {
    const expires = turnsLeft === 1;
    const tick = !expires && formula;
    let next = turnsLeft == null ? 'Sans durée' : expires ? 'Expire' : `${turnsLeft} tours`;
    if (tick) next = (key === 'regen' ? 'Soin ' : 'Dégâts ') + formula;
    return {
      label:source && formula ? source : source && source !== label ? source + ' · ' + label : label,
      next, tone:expires ? 'expiry' : tick ? tone : 'neutral',
      due:!!(expires || tick), turnsLeft,
    };
  });
  for (const { nom, v, blocked } of creatureRegen(token,traits,round)) {
    if (!(token.hp > 0) || !blocked && token.hp >= (token.maxHp ?? token.hpMax ?? Infinity)) continue;
    lines.push({ label:nom || 'Régénération naturelle', next:blocked ? 'Bloquée' : `Soin +${v} PV`,
      tone:blocked ? 'expiry' : 'positive', due:true });
  }
  for (const { name, threshold } of pendingRecharges(token.beastRecharge, weapons)) {
    lines.push({ label:name, next:`Recharge · d6 ≥ ${threshold}`, tone:'neutral', due:true });
  }
  return lines.sort((a,b) => Number(b.due) - Number(a.due) || (a.turnsLeft ?? Infinity) - (b.turnsLeft ?? Infinity));
}

export function tokenEffectsSignature(effects = []) {
  return effects.map(effect => [effect.kind, effect.key, effect.icon, effect.color, effect.label, effect.tone, effect.turnsLeft ?? '∞'].join(':')).join('|');
}
