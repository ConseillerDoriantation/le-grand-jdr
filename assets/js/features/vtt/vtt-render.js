// ══════════════════════════════════════════════════════════════════════════════
// VTT — Rendu Konva (moteur de scène)
// ──────────────────────────────────────────────────────────────────────────────
// Extraction progressive du cœur de rendu hors de vtt.js (cf.
// docs/vtt-decomposition.md). Chaque renderer dessine sur les calques Konva
// partagés (VS.layers) à partir de l'état (VS) + constantes (CELL).
// Konva est chargé sur window.Konva par _loadKonva (reste dans vtt.js).
//
// Tranche 1 : la grille (renderer leaf — rien ne le rappelle).
// ══════════════════════════════════════════════════════════════════════════════
import { VS } from './vtt-state.js';
import { effectRound } from './vtt-effect-clock.js';
import { terrainCells } from './vtt-terrain.js';
import { caChange, defenseLabelSize } from './vtt-defense.js';
import { CELL, TYPE_COLOR } from './vtt-constants.js';
import { isTurnFinished } from './vtt-turn-flags.js';
import { DB, STATE } from '../../core/state.js';
import { updateDoc } from '../../config/firebase.js';
import { resolveMapImageUrl } from './vtt-map-library-utils.js';
import { syncMapFocus, renderMapStack } from './vtt-map-stack.js';
import { moveSceneImage, withSceneImageRoles } from './vtt-scene-utils.js';
import { _pgRef } from './vtt-refs.js';
import { _showCtxMenu } from './vtt-utils.js';
import { showNotif } from '../../shared/notifications.js';
import { annotationNodePosition } from './vtt-annotation-utils.js';
import { inkStyle } from './vtt-tracing.js';
import {
  tokenActiveEffects,
  tokenEffectRail,
  TOKEN_EFFECT_TONE_RING,
  tokenEffectTint,
  tokenEffectsSignature,
  tokenFootprintMeta,
  tokenHiddenHealthRatio,
  tokenNameParts,
  tokenOrdinal,
  tokenPlateFit,
  tokenResourceArcs,
  tokenVisibleHealthMeta,
} from './vtt-token-visual.js';
import { _cellInShape } from '../../shared/spell-zones.js';

/**
 * Surligne EN CASES une zone de forme (cône/anneau/losange/croix). Retourne un
 * tableau de K.Rect (1 par case couverte), centré sur (0,0). zw/zh = taille px de
 * la bounding-box. Même prédicat _cellInShape que le ciblage → parfaite cohérence.
 */
export function _zoneCellRects(K, zw, zh, shape, dir = 'down', style = {}) {
  const cols = Math.max(1, Math.round(zw / CELL));
  const rows = Math.max(1, Math.round(zh / CELL));
  const ox = -cols * CELL / 2, oy = -rows * CELL / 2;
  const out = [];
  for (let ri = 0; ri < rows; ri += 1) {
    for (let ci = 0; ci < cols; ci += 1) {
      if (!_cellInShape(shape, ci, ri, cols, rows, dir)) continue;
      out.push(new K.Rect({ x: ox + ci * CELL, y: oy + ri * CELL, width: CELL, height: CELL, ...style }));
    }
  }
  return out;
}
import { vttCanvasPixelRatio } from './vtt-fog-performance.js';

const _tokenImageCache = new Map();
const _tokenTextMeasureCache = new Map();
let _tokenTextMeasureCtx = null;

function _measureTokenText(text, weight, fontSize) {
  const value = String(text || '');
  const key = `${weight}|${fontSize}|${value}`;
  if (_tokenTextMeasureCache.has(key)) return _tokenTextMeasureCache.get(key);
  if (!_tokenTextMeasureCtx && typeof document !== 'undefined') {
    _tokenTextMeasureCtx = document.createElement('canvas').getContext('2d');
  }
  let width;
  if (_tokenTextMeasureCtx) {
    _tokenTextMeasureCtx.font = `${weight} ${fontSize}px Inter, sans-serif`;
    // Konva arrondit sa boîte de texte légèrement différemment du canvas 2D :
    // une petite garde évite de couper la dernière lettre à largeur exacte.
    width = _tokenTextMeasureCtx.measureText(value).width + .75;
  } else {
    width = value.length * fontSize * .56 + .75;
  }
  _tokenTextMeasureCache.set(key, width);
  return width;
}

// ── Mode Performance (fluidité) ─────────────────────────────────────────────
// TOUJOURS actif (décision produit) : ce mode ne coupe que du COSMÉTIQUE — ombres
// Konva (shadowBlur), DPR bridé à 1, backdrop-filter des panneaux — recalculé à
// chaque redraw et coûteux sur les machines modestes. Aucun impact fonctionnel,
// donc on garantit le meilleur FPS pour tout le monde et on supprime le bouton.
export function vttLowFx() { return true; }
// Conservé pour compat d'import (plus de bouton) : sans effet tant que vttLowFx
// est forcé à true.
export function setVttLowFx(on) {
  try { localStorage.setItem('vtt.lowFx', on ? '1' : '0'); } catch { /* stockage indisponible */ }
}

function _addTokenPortrait(portrait, fallback, src, radius) {
  const attach = image => {
    // Le token a pu être reconstruit/supprimé pendant le chargement.
    if (!portrait.getParent()) return;
    const iw=Math.max(1,image.naturalWidth||image.width||1);
    const ih=Math.max(1,image.naturalHeight||image.height||1);
    const side=Math.min(iw,ih);
    const node=new window.Konva.Image({
      image, x:-radius, y:-radius, width:radius*2, height:radius*2,
      crop:{x:(iw-side)/2,y:(ih-side)/2,width:side,height:side}, listening:false,name:'portrait-image',
    });
    portrait.add(node);
    if (portrait.getAttr('isDownPortrait') && window.Konva.Filters?.Grayscale) {
      node.cache({pixelRatio:1});
      node.filters([window.Konva.Filters.Grayscale]);
      node.setAttr('vttGrayscale',true);
    }
    fallback.visible(false);
    VS.layers.token?.batchDraw();
  };
  const cached = _tokenImageCache.get(src);
  if (cached?.complete && cached.naturalWidth) {
    attach(cached);
    return;
  }
  const image = cached || new Image();
  image.addEventListener('load', () => attach(image), { once:true });
  if (!cached) {
    image.crossOrigin = 'anonymous';
    image.addEventListener('error', () => _tokenImageCache.delete(src), { once:true });
    _tokenImageCache.set(src, image);
    image.src = src;
  }
}

/** Charge Konva (vendored) sur window.Konva si pas déjà présent. */
export async function _loadKonva() {
  if (!window.Konva) {
    await new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = './assets/js/vendor/konva-10.3.0.min.js';
      s.onload = res; s.onerror = () => rej(new Error('Konva.js introuvable'));
      document.head.appendChild(s);
    });
  }
  // Konva multiplie sinon chaque canvas par le DPR natif (jusqu'à 3× sur
  // certains portables). Le coût GPU/mémoire est quadratique et n'apporte rien
  // de perceptible sur une battlemap. Les machines modestes restent à 1×.
  window.Konva.pixelRatio = vttLowFx() ? 1 : vttCanvasPixelRatio(
    window.devicePixelRatio,
    navigator.deviceMemory,
    navigator.hardwareConcurrency,
  );
}

/** Convertit une position écran (pointeur) en coordonnées monde (avant grille). */
export function _stageToWorld(ptr) {
  const sc = VS.stage.scaleX(), sp = VS.stage.position();
  return { x: (ptr.x - sp.x) / sc, y: (ptr.y - sp.y) / sc };
}

// ── Construction visuelle d'un token (Konva) ─────────────────────────────────
// Partie PURE-RENDU de _buildShape : forme, anneaux sél/atk, barres HP/PM, badges
// CA/états/buffs, nom, portrait clippé. AUCUN handler d'interaction (ceux-ci
// restent dans vtt.js, attachés au groupe retourné). `ld` = données effectives
// (calculées par _live côté vtt.js), `condById` = index des conditions.
function _tokenArc(K, { x=0, y=0, radius, width, start, span, fill, name='', visible=true }) {
  return new K.Arc({
    x, y, innerRadius:Math.max(0,radius-width/2), outerRadius:radius+width/2,
    rotation:start-90, angle:Math.max(.001,span), fill, visible:visible&&span>.001,
    listening:false, name,
  });
}

function _tokenBrackets(K, width, height, color, dashed=false, name='') {
  const inset=2.5, length=Math.min(14,width*.22);
  const left=-width/2+inset, right=width/2-inset;
  const top=-height/2+inset, bottom=height/2-inset;
  return [
    [left+length,top,left,top,left,top+length],
    [right-length,top,right,top,right,top+length],
    [left,bottom-length,left,bottom,left+length,bottom],
    [right-length,bottom,right,bottom,right,bottom-length],
  ].map(points=>new K.Line({
    points,stroke:color,strokeWidth:2.5,dash:dashed?[4,3]:[],lineCap:'round',lineJoin:'round',
    listening:false,name,
  }));
}

function _tokenShieldPath(width, height) {
  return `M${width/2} 0L${width} ${height*.16}V${height*.52}`
    + `C${width} ${height*.8} ${width*.72} ${height*.93} ${width/2} ${height}`
    + `C${width*.28} ${height*.93} 0 ${height*.8} 0 ${height*.52}V${height*.16}Z`;
}

export function _buildTokenVisual(t, ld, condById, peerNames = [], canMoveInCombat = false) {
  const K  = window.Konva;
  const sw = ld.displayTokenW || 1, sh = ld.displayTokenH || 1;
  const footprint = tokenFootprintMeta(sw, sh);
  const footprintW = CELL * footprint.width;
  const footprintH = CELL * footprint.height;
  const size=Math.min(sw,sh), scale=Math.min(size,1.6);
  const ringRadius=28*size, portraitRadius=22.5*size, ringWidth=4.6*scale;
  const typeColor = TYPE_COLOR[t.type] ?? '#94a3b8';
  const hiddenHealth=!STATE.isAdmin && !DB?.training && t.type==='enemy';
  const health = tokenVisibleHealthMeta(ld.displayHp, ld.displayHpMax, {
    hidden:hiddenHealth,
    actualDown:!!ld.isDown,
  });
  const isDown = health.isDown;
  // Une valeur connue ici est l'estimation propre au joueur : afficher sa
  // progression exacte ne révèle aucun PV MJ et rend chaque dégât visible.
  const healthRatio=isDown?0:(hiddenHealth&&!health.known?tokenHiddenHealthRatio(health.tone):health.ratio);
  const hasMana=!hiddenHealth && (ld.displayPm!=null || ld.hasMana);
  const movementMaximum=canMoveInCombat && Number.isFinite(Number(ld.displayMovement))
    ? Math.max(0,(Number(ld.displayMovement)||0)+(Number(t.bonusMvt)||0)) : null;
  const pmMax=Number(ld.displayPmMax);
  const pmRatio=ld.displayPm!=null && Number.isFinite(pmMax) && pmMax>0
    ? Math.min(1,Math.max(0,Number(ld.displayPm)/pmMax)) : 0;
  const arcs=tokenResourceArcs({hasMana,hpRatio:healthRatio,pmRatio,down:isDown});
  const round = effectRound(VS.session?.combat);
  const effects = tokenActiveEffects(t, condById, round);
  const displayName = String(ld.displayName ?? t.name ?? '?');
  const nameParts = tokenNameParts(displayName);
  const ordinal = tokenOrdinal(displayName, peerNames);
  const g = new K.Group({ x:t.col*CELL+sw*CELL/2, y:t.row*CELL+sh*CELL/2, id:`tok-${t.id}` });
  g.setAttr('tokenW', sw);
  g.setAttr('tokenH', sh);
  g.setAttr('displayImage', ld.displayImage || null);
  g.setAttr('effectSignature', tokenEffectsSignature(effects));
  g.setAttr('activeEffectsSnapshot', effects.map(({kind,key,icon,label})=>({kind,key,icon,label})));
  g.setAttr('healthTone', health.tone);
  g.setAttr('healthLabel', isDown ? (size>1?'À terre':'KO') : health.label);
  g.setAttr('healthColor', health.color);
  g.setAttr('isDownSnapshot', isDown);
  g.setAttr('displayHpSnapshot', health.known ? health.current : null);
  g.setAttr('displayHpMaxSnapshot', health.known ? health.maximum : null);
  g.setAttr('displayPmSnapshot', ld.displayPm == null ? null : Number(ld.displayPm));
  g.setAttr('displayPmMaxSnapshot', Number.isFinite(Number(ld.displayPmMax)) ? Number(ld.displayPmMax) : null);
  g.setAttr('movementMaximumSnapshot', movementMaximum);
  g.setAttr('hiddenHealth', hiddenHealth);
  g.setAttr('hasManaRing', hasMana);
  g.setAttr('stackCount', 1);
  g.setAttr('displayNameSnapshot', displayName);
  g.setAttr('tokenOrdinal', ordinal);

  const footprintX=-footprintW/2+2, footprintY=-footprintH/2+2;
  const footprintInnerW=footprintW-4, footprintInnerH=footprintH-4;
  if (footprint.isLarge) {
    g.add(new K.Rect({
      x:footprintX, y:footprintY, width:footprintInnerW, height:footprintInnerH,
      cornerRadius:6, fill:'rgba(15,23,42,.14)', stroke:'rgba(226,232,240,.35)',
      strokeWidth:1.2, dash:[6,4], listening:true, name:'token-hit token-footprint',
    }));
  }

  // États tactiques sur toute l'emprise, sans modifier la hitbox.
  g.add(new K.Rect({x:-footprintW/2+1.5,y:-footprintH/2+1.5,width:footprintW-3,height:footprintH-3,
    cornerRadius:7,fill:'rgba(79,140,255,.10)',visible:false,listening:false,name:'sel-footprint'}));
  const selection=new K.Group({visible:false,listening:false,name:'sel'});
  _tokenBrackets(K,footprintW,footprintH,'#60a5fa',false,'sel-bracket').forEach(node=>selection.add(node));
  g.add(selection);
  // Alias historique conservé pour la couche d'état, sans second anneau.
  g.add(new K.Group({visible:false,listening:false,name:'sel-spin'}));
  g.add(new K.Rect({x:-footprintW/2+1.5,y:-footprintH/2+1.5,width:footprintW-3,height:footprintH-3,
    cornerRadius:7,fill:'rgba(245,158,11,.07)',visible:false,listening:false,name:'atk-footprint'}));
  const attack=new K.Group({visible:false,listening:false,name:'atk'});
  _tokenBrackets(K,footprintW,footprintH,'#fbbf24',true,'atk-bracket').forEach(node=>attack.add(node));
  g.add(attack);
  g.add(new K.Rect({x:-footprintW/2+1.5,y:-footprintH/2+1.5,width:footprintW-3,height:footprintH-3,
    cornerRadius:7,fill:'rgba(239,68,68,.10)',stroke:'#ef4444',strokeWidth:1.5,dash:[5,4],
    visible:false,listening:false,name:'target-footprint'}));
  const target=new K.Group({visible:false,listening:false,name:'target'});
  [45,135,225,315].forEach(angle=>{
    const rad=(angle-90)*Math.PI/180;
    const r0=ringRadius+ringWidth/2+1.2;
    const r1=Math.min(ringRadius+ringWidth/2+5,Math.min(footprintW,footprintH)/2-1.8);
    target.add(new K.Line({points:[Math.cos(rad)*r0,Math.sin(rad)*r0,Math.cos(rad)*r1,Math.sin(rad)*r1],
      stroke:'#ef4444',strokeWidth:2.4,lineCap:'round',listening:false,name:'target-mark'}));
  });
  g.add(target);
  g.add(new K.Group({visible:false,listening:false,name:'target-inner'}));
  g.add(new K.Rect({x:footprintX,y:footprintY,width:footprintInnerW,height:footprintInnerH,
    cornerRadius:5,stroke:'#fb7185',strokeWidth:2.5,fill:'rgba(239,68,68,.08)',
    visible:false,listening:false,name:'reachable-footprint'}));

  g.add(new K.Circle({x:0,y:0,radius:ringRadius+ringWidth/2+2.2,stroke:'#facc15',strokeWidth:2.2*scale,
    shadowColor:'#f59e0b',shadowBlur:8,shadowOpacity:.8,fill:'transparent',
    visible:!!VS.session?.combat?.active&&VS.session?.combat?.activeTokenId===t.id,
    listening:false,name:'turn-active'}));

  // Ombre et anneau de ressources du médaillon.
  g.add(new K.Ellipse({x:0,y:3*size,radiusX:ringRadius+1,radiusY:ringRadius-1,fill:'rgba(0,0,0,.42)',
    shadowColor:'#000',shadowBlur:3*scale,shadowOpacity:.72,listening:false}));
  g.add(new K.Circle({x:0,y:0,radius:ringRadius,stroke:'rgba(4,7,12,.78)',strokeWidth:ringWidth+2.4,
    fill:'transparent',listening:false,name:'token-ring-underlay'}));
  g.add(_tokenArc(K,{radius:ringRadius,width:ringWidth,...arcs.hpTrack,fill:'rgba(255,255,255,.10)',name:'hp-track'}));
  g.add(_tokenArc(K,{radius:ringRadius,width:ringWidth,...arcs.hpFill,fill:health.color,name:'hp-fill'}));
  if (hasMana) {
    g.add(_tokenArc(K,{radius:ringRadius,width:ringWidth,...arcs.pmTrack,fill:'rgba(255,255,255,.10)',name:'pm-track'}));
    g.add(_tokenArc(K,{radius:ringRadius,width:ringWidth,...arcs.pmFill,fill:'#a78bfa',name:'pm-fill'}));
  }
  if (hiddenHealth&&!isDown) {
    [.25,.5,.75].forEach(part=>{
      const angle=arcs.hpTrack.start+arcs.hpTrack.span*part;
      const rad=(angle-90)*Math.PI/180;
      const inner=ringRadius-ringWidth/2-.5, outer=ringRadius+ringWidth/2+.5;
      g.add(new K.Line({points:[Math.cos(rad)*inner,Math.sin(rad)*inner,Math.cos(rad)*outer,Math.sin(rad)*outer],
        stroke:'rgba(4,7,12,.9)',strokeWidth:1.4,listening:false,name:'hp-hidden-tick'}));
    });
  }

  // Zone interactive : le disque du portrait, plus le rectangle de l'emprise
  // déjà écoutable pour les grands tokens. Tous les badges restent transparents.
  g.add(new K.Circle({x:0,y:0,radius:portraitRadius+1,fill:typeColor,opacity:.35,listening:true,name:'token-hit'}));

  const portrait = new K.Group({
    clipFunc: ctx => { ctx.arc(0,0,portraitRadius,0,Math.PI*2,false); },
    x:0,y:0,listening:false,name:'portrait',opacity:isDown ? .42 : 1,
  });
  portrait.setAttr('isDownPortrait',isDown);
  const summonIcon = t.summonKind === 'invocation' ? '🐾'
    : t.summonKind === 'sentinelle' ? '🪤'
      : t.summonKind === 'weapon' ? '⚔️' : '';
  const initials=String(ld.displayName||t.name||'?').trim().replace(/[^A-Za-zÀ-ÿ0-9 ]/g,'')
    .split(/\s+/).filter(Boolean).map(part=>part[0]).slice(0,2).join('').toUpperCase()||'?';
  const fallback = new K.Text({
    x:-portraitRadius, y:-portraitRadius, width:portraitRadius*2, height:portraitRadius*2,
    text:summonIcon || initials,
    fontSize:Math.max(16,18*scale), fontStyle:'bold', fill:'#fff',
    align:'center', verticalAlign:'middle', fontFamily:'Inter,sans-serif',
    shadowColor:'#000', shadowBlur:4, shadowOpacity:.72, listening:false,
    name:'portrait-fallback',
  });
  portrait.add(fallback);
  g.add(portrait);
  const imgSrc = ld.displayImage;
  if (imgSrc) _addTokenPortrait(portrait,fallback,imgSrc,portraitRadius);
  g.add(new K.Circle({x:0,y:0,radius:portraitRadius,fill:'#ef4444',opacity:0,listening:false,name:'token-flash'}));
  g.add(new K.Circle({x:0,y:0,radius:portraitRadius+1,fill:'transparent',stroke:isDown?'#ef4444':typeColor,
    strokeWidth:2*scale,listening:false,name:'token-ring'}));

  g.add(new K.Circle({x:0,y:0,radius:portraitRadius,fill:'rgba(5,8,14,.58)',visible:isDown,listening:false,name:'down-overlay'}));
  g.add(new K.Text({x:-portraitRadius,y:-11*scale,width:portraitRadius*2,height:24*scale,text:'☠',fontSize:22*scale,
    align:'center', fill:'#fecaca', shadowColor:'#000', shadowBlur:6, shadowOpacity:1,
    visible:isDown, listening:false, name:'down-icon' }));

  // Le bouclier porte la CA actuelle ; la languette est TOUJOURS une variation
  // signée. Les durées restent dans le détail : jamais un second nombre nu.
  const w = 21*scale, h = 22*scale;
  const shield = new K.Group({ x:footprintW/2-1, y:-footprintH/2+1, listening:false, name:'ca-panel' });
  const loss = ld.caAdjustment < 0;
  const ink = loss ? '#ff9caa' : ld.caAdjustment ? '#67e4c4' : '#c9d6e8';
  shield.add(new K.Path({x:-w,y:0,data:_tokenShieldPath(w,h),
    fill:loss?'#441e29':ld.caAdjustment?'#0c3534':'#0c1523',stroke:ink,
    strokeWidth:1.45,listening:false,name:'ca-bg'}));
  shield.add(new K.Text({ x:-w,y:h*.03,width:w,height:h*.92,
    text:ld.caBadge,fontSize:defenseLabelSize(ld.caBadge)*scale,fontStyle:'bold',
    fill:'#fff',fontFamily:'Inter,sans-serif',align:'center',verticalAlign:'middle',wrap:'none',
    listening:false,name:'ca-lbl' }));
  if (ld.caAdjustment) {
    shield.add(new K.Rect({ x:-w,y:h-3*scale,width:w,height:12*scale,cornerRadius:4*scale,
      fill:ink,stroke:'#070e19',strokeWidth:1,listening:false }));
    shield.add(new K.Text({ x:-w,y:h-3*scale,width:w,height:12*scale,text:caChange(ld.caAdjustment),
      fill:'#0a1220',fontFamily:'Inter,sans-serif',fontSize:(Math.abs(ld.caAdjustment) < 10 ? 10 : 8.5)*scale,
      fontStyle:'bold',align:'center',verticalAlign:'middle',wrap:'none',listening:false,name:'ca-change' }));
    if (effects.some(fx => fx.kind === 'buff' && fx.key === 'ca' && fx.turnsLeft === 1)) {
      const end = h + 9*scale;
      shield.add(new K.Line({ points:[-w*.73,end,-w*.27,end], stroke:'#ffc054',
        strokeWidth:2.6*scale, lineCap:'round', listening:false, name:'ca-ending' }));
    }
  }
  // Les marqueurs des pions du dessous ne traversent pas le portrait actif.
  const markers = new K.Group({ listening:false, name:'token-markers' });
  g.add(markers);
  markers.add(shield);
  g.setAttr('caAdjustment', ld.caAdjustment);

  // Quand un bonus et un malus s'annulent, aucune variation n'est
  // inscrite sous le bouclier : leurs icônes restent alors dans les effets.
  const indicators = effects.filter(effect => effect.kind !== 'buff' || effect.key !== 'ca' || !ld.caAdjustment);
  if (indicators.length) {
    const addEffectRail=(level,slots)=>{
      const rail=new K.Group({visible:level==='detailed',listening:false,name:`effect-${level}`});
      const overflow = indicators.length > slots ? indicators.length - (slots - 1) : 0;
      const shown = indicators.slice(0,overflow ? slots-1 : slots);
      const count = shown.length + (overflow ? 1 : 0);
      const { start, step, side } = tokenEffectRail(footprintW, scale, count, level === 'detailed');
      const y = -footprintH/2 + 1;
      rail.add(new K.Rect({x:start-1,y:y-1,width:count*step+.4,height:side+2,cornerRadius:5*scale,
        fill:'#080f1c',listening:false}));
      for (let i=0; i<count; i++) {
        const fx=shown[i], x=start+i*step;
        const stroke=TOKEN_EFFECT_TONE_RING[fx?.tone] || '#94a3b8';
        rail.add(new K.Rect({x,y,width:side,height:side,cornerRadius:4*scale,
          fill:fx?tokenEffectTint(fx.color):'#25344c',stroke,strokeWidth:1,listening:false}));
        // Les glyphes colorés ont une chasse plus large que le corps du texte
        // sur Windows. Une boîte serrée avec wrap:none masque l'icône entière.
        rail.add(new K.Text({x:x-side*.5,y,width:side*2,height:side,text:fx?.icon || `+${overflow}`,
          fontSize:side*(fx?.icon ? .76 : .55),fontStyle:fx?.icon?'normal':'bold',
          align:'center',verticalAlign:'middle',fill:'#fff',fontFamily:'"Segoe UI Emoji","Apple Color Emoji",sans-serif',listening:false,wrap:'none'}));
        if (fx?.turnsLeft === 1) {
          rail.add(new K.Line({points:[x+3*scale,y+side,x+side-3*scale,y+side],stroke:'#ffc054',
            strokeWidth:2.6*scale,lineCap:'round',listening:false}));
        }
      }
      markers.add(rail);
    };
    addEffectRail('detailed',size>=2?5:3);
    addEffectRail('standard',2);
  }
  if (effects.length) {
    const negative=effects.some(effect=>effect.tone==='negative');
    markers.add(new K.Circle({x:0,y:-ringRadius,radius:5*scale,fill:negative?'#fb7185':'#5fe7bc',
      stroke:'#070e19',strokeWidth:1.75,visible:false,listening:false,name:'effect-compact'}));
  }

  // Un seul cartouche, réutilisé à tous les zooms. Il reste sur le calque
  // des pions, sous le brouillard, et n'intercepte jamais les gestes.
  const plate = new K.Group({ visible:false, listening:false, name:'token-name' });
  const bg = new K.Rect({ fill:'rgba(6,10,18,.95)', name:'name-bg' });
  const label = new K.Text({ fontStyle:'bold', wrap:'none', verticalAlign:'middle',
    fill:isDown?'#aab5c5':'#f8fafc', fontFamily:'Inter,sans-serif', name:'lbl' });
  const value = new K.Text({ fontStyle:'800', wrap:'none', align:'right', verticalAlign:'middle',
    fontFamily:'Inter,sans-serif', name:'name-value' });
  plate.add(bg, label, value);
  let chip, number;
  if (ordinal != null) {
    chip = new K.Rect({ fill:typeColor, name:'token-ordinal' });
    number = new K.Text({ text:String(ordinal), fontStyle:'800', fill:'#06090f', align:'center',
      verticalAlign:'middle', fontFamily:'Inter,sans-serif', name:'token-ordinal-label' });
    plate.add(chip, number);
  }
  g.add(plate);

  // La coche garde une taille lisible en vue d’ensemble. Elle appartient au
  // pion : le brouillard, les masquages et l’empilement s’appliquent aussi.
  const done = new K.Group({ x:-ringRadius*.78, y:0,
    visible:isTurnFinished(t, VS.session?.combat), listening:false, name:'turn-complete' });
  done.add(new K.Circle({ radius:9, fill:'#5fe7bc', stroke:'#081c22', strokeWidth:1.75 }),
    new K.Line({ points:[-4,0,-1.2,3,4.4,-3.1], stroke:'#072c25', strokeWidth:2.5, lineCap:'round', lineJoin:'round' }));
  markers.add(done);
  const stackX=-footprintW/2+1.5, stackY=indicators.length ? -footprintH/2+20*scale : -6.5*scale;
  _captions.set(g, {plate,bg,label,value,chip,number,ordinal,nameParts,typeColor,footprintW,footprintH,ringRadius,scale,
    done,shield,markers,stackY,hasRail:indicators.length > 0});
  markers.add(new K.Rect({ x:stackX, y:stackY, width:19*scale, height:13*scale, cornerRadius:6.5*scale,
    fill:'rgba(15,23,42,.95)', stroke:'#cbd5e1', strokeWidth:1,
    visible:false, listening:false, name:'stack-badge token-noncompact' }));
  markers.add(new K.Text({ x:stackX, y:stackY+2*scale, width:19*scale, height:9*scale, text:'×2',
    align:'center', fontSize:8*scale, fontStyle:'bold', fill:'#f8fafc',
    fontFamily:'Inter,sans-serif', visible:false, listening:false, name:'stack-count' }));
  if (vttLowFx()) _stripShadows(g);
  return g;
}

const _captions = new WeakMap();

// À l’échelle de toute la scène, le prénom et le numéro passent avant les
// chiffres. Les valeurs d'un adversaire n'utilisent que l'estimation autorisée.
export function layoutTokenCaption(shape, slot, zoom, selected, movement) {
  const ui = _captions.get(shape);
  if (!ui) return;
  const {plate,bg,label,value,chip,number,ordinal,nameParts,typeColor,footprintW,footprintH,ringRadius,scale} = ui;
  const front = !slot || slot.top;
  if (ui.markers.visible() !== front) ui.markers.visible(front);
  if (!front) { plate.hide(); return; }
  const compact = zoom < .58;
  const stacked = !compact && slot?.count > 1;
  const height = 16;
  const unit = Math.min(1.6, Math.max(scale*.88, Math.min(slot?.below ? 1.6 : 1.26, Math.round(20/zoom)/20)));
  const y = Math.min(footprintH/2-(slot?.below ? height*.46 : height+1)*unit,ringRadius-height*unit*.37);
  // Coche dans l'espace libre entre la rangée d'effets, la pile et le nom.
  const bottom = (ui.hasRail && !compact ? y : stacked ? ui.stackY : 0) - 1;
  const top = ui.hasRail && !compact ? (stacked ? ui.stackY + 13*scale + 1 : ui.stackY) : -footprintH/2 + 1;
  const badgeScale = Math.min((bottom-top)/20, Math.max(.94, Math.min(1.38, .92 / zoom)));
  const badgeY = Math.max(top+10*badgeScale, Math.min(bottom-10*badgeScale, ringRadius*(ui.hasRail && !compact ? .42 : -.55)));
  if (ui.done.scaleX() !== badgeScale) ui.done.scale({ x:badgeScale, y:badgeScale });
  if (ui.done.y() !== badgeY) ui.done.y(badgeY);
  const shieldScale = Math.min(1.15, Math.max(1, .87 / zoom));
  if (ui.shield.scaleX() !== shieldScale) ui.shield.scale({ x:shieldScale, y:shieldScale });
  const showShield = zoom >= (selected ? .43 : .58);
  if (ui.shield.visible() !== showShield) ui.shield.visible(showShield);
  if (!slot?.top || zoom < (selected ? .29 : .45)) {
    plate.hide();
    return;
  }
  const down = shape.getAttr('isDownSnapshot'), hidden = shape.getAttr('hiddenHealth');
  const hp = shape.getAttr('displayHpSnapshot');
  const health = hp == null ? '' : hidden ? shape.getAttr('healthLabel') : String(hp);
  const detail = zoom >= .82 || selected;
  const stat = down ? 'KO' : movement ? `${movement.remaining}/${movement.maximum}` : detail ? health : '';
  const tint = !down && movement ? movement.exhausted ? '#fdba74' : '#7dd3fc' : shape.getAttr('healthColor');
  const maxWidth = Math.min(154*unit, footprintW+(slot.left+slot.right)*CELL-4*unit);
  const key = [slot.left,slot.right,slot.below,selected,unit,detail,stat,tint].join('|');
  plate.show();
  if (ui.key === key) return;
  ui.key = key;

  const fontSize = 11.5, gap = 4;
  const measure = (str,weight) => _measureTokenText(str,weight,fontSize);
  const chipW = number ? Math.max(12,_measureTokenText(String(ordinal),800,10)+4) : 0;
  const left = chip ? chipW+5 : 4, right = 4;
  const names = detail ? [nameParts.base,nameParts.first] : [nameParts.first];
  // Au milieu d'une rangée serrée « 3 Écl. » est plus utile que « 3 É… ».
  if (chip && nameParts.first.length > 4) {
    const letters = Array.from(nameParts.first);
    names.push(letters.slice(0,3).join('')+'.',letters.slice(0,2).join('')+'.',letters[0]);
  }
  const fit = tokenPlateFit({
    names,
    value:stat, dropValue:!down, maxWidth:maxWidth/unit, left, right, gap, measure,
  });
  const w = fit.width, h = height;
  // Centrer sous le portrait si possible, sinon décaler dans l'espace libre.
  const x = Math.max(-footprintW/2-slot.left*CELL+2*unit,
    Math.min(-w*unit/2,footprintW/2+slot.right*CELL-(w+2)*unit));
  plate.setAttrs({ x, y, scaleX:unit, scaleY:unit });
  bg.setAttrs({ width:w, height:h, cornerRadius:4, stroke:selected?'#facc58':typeColor+'aa', strokeWidth:1 });
  if (number) {
    chip.setAttrs({ x:2, y:2, width:chipW, height:12, cornerRadius:3 });
    number.setAttrs({ x:2, width:chipW, height:h, fontSize:10 });
  }
  label.setAttrs({ x:left, width:Math.max(1,w-left-right-(fit.value?fit.valueWidth+gap:0)),
    height:h, fontSize, text:fit.name });
  value.setAttrs({ visible:!!fit.value, x:w-right-fit.valueWidth, width:fit.valueWidth, height:h,
    text:fit.value, fontSize, fill:tint });
}

// ── Images BG/FG de la carte ─────────────────────────────────────────────────
// Patch de placement enregistré une fois, à la fin du geste.
export async function _patchImg(pageId, imgId, patch, deps) {
  if (!STATE.isAdmin || VS.activePage?.id !== pageId || !VS.mapMode) return;
  const images = VS.activePage.backgroundImages || [];
  const current = images.find(image => image.id === imgId);
  if (!current || (current.placementLocked && patch.placementLocked !== false)) return;
  let next;
  if (patch.orderOffset != null) {
    next = moveSceneImage(images,imgId,patch.orderOffset);
    if (next === images) return;
  } else {
    if (Object.keys(patch).every(k => current[k] === patch[k])) return;
    // Une translation ou un verrou ne change jamais le fond d'une ancienne scène.
    const source = patch.layer ? withSceneImageRoles(images) : images;
    next = source.map(i => i.id === imgId ? {...i,...patch} : i);
  }
  try {
    await updateDoc(_pgRef(pageId), { backgroundImages:next });
  } catch (error) {
    console.error('[vtt] placement image', error);
    if (VS.activePage?.id !== pageId) return;
    _lastMapImgSig = null;
    _renderMapImages(deps);
    showNotif('La modification de l’image n’a pas été enregistrée.', 'error');
  }
}

/**
 * Rend les images de fond/avant-plan de la page active sur VS.layers.map/mapFg.
 * Les effets cross-domaine du clic de sélection (désélection token + inspecteur
 * + barre d'action) sont injectés en callbacks → le renderer reste découplé du
 * combat/inspecteur (vtt.js câble les callbacks).
 * @param {{hideActBar?:Function, clearHL?:Function, renderInspector?:Function, removeImage?:Function}} deps
 */
let _lastMapImgSig = null;   // signature des images de fond réellement rendues
let _mapRenderRevision = 0;  // invalide les callbacks async d'une ancienne scène
const _mapImgElCache = new Map(); // src résolue → HTMLImageElement déjà chargé (rebuild synchrone)
const _failedMapImageUrls = new Set(); // empêche une URL en échec d'être retentée à chaque redraw

export function _renderMapImages(deps = {}) {
  const { hideActBar = () => {}, clearHL = () => {}, renderInspector = () => {} } = deps;
  if (!VS.activePage) return;
  const K = window.Konva;
  // Idempotent : si les images de fond sont inchangées ET déjà rendues, ne rien
  // détruire. Le destroy + rechargement asynchrone (new Image().onload) laissait
  // une frame « carte absente » → clignotement à chaque écriture de page (portes…).
  const bgImgs = (VS.activePage.backgroundImages || [])
    .map(img => ({ img, src:resolveMapImageUrl(img) }))
    .filter(entry => entry.src && !_failedMapImageUrls.has(entry.src));
  const pageId = VS.activePage.id;
  const sig = `${pageId}|${JSON.stringify(bgImgs)}`;
  const renderedCount = VS.layers.map.find('Image').length + (VS.layers.mapFg?.find('Image').length || 0);
  if (sig === _lastMapImgSig && renderedCount === bgImgs.length) return;
  const selection = VS.mapMode && _lastMapImgSig?.startsWith(`${pageId}|`) ? VS.selImg : null;
  if (sig !== _lastMapImgSig) _mapRenderRevision++;
  _lastMapImgSig = sig;
  const renderRevision = _mapRenderRevision;
  // Nettoyer les images des deux couches (sans détruire les transformers)
  VS.layers.map.find('Image').forEach(n=>n.destroy());
  VS.layers.mapFg?.find('Image').forEach(n=>n.destroy());
  if (VS.imgTr)   { VS.imgTr.nodes([]);   }
  if (VS.imgTrFg) { VS.imgTrFg.nodes([]); }
  VS.selImg = selection && bgImgs.some(({img}) => img.id === selection && !img.placementLocked) ? selection : null;
  if (VS.mapMode) { syncMapFocus(); renderMapStack(); }

  for (const [order, {img,src}] of bgImgs.entries()) {
    const isFg   = img.layer === 'fg';
    const tgtLyr = isFg ? VS.layers.mapFg : VS.layers.map;
    const tr     = isFg ? VS.imgTrFg      : VS.imgTr;

    const build = (el) => {
      // Une image lente d'une scène précédente ne doit jamais être injectée
      // dans les calques réutilisés par la scène désormais active.
      if (VS.activePage?.id !== pageId || renderRevision !== _mapRenderRevision || _lastMapImgSig !== sig) return;
      if (tgtLyr.findOne?.(`.img-${img.id}`)) return;
      const ki = new K.Image({
        image:el, x:img.x*CELL, y:img.y*CELL,
        width:img.w*CELL, height:img.h*CELL,
        name:`map-image img-${img.id}`, mapOrder:order, mapImageId:img.id,
        placementLocked:!!img.placementLocked,
      });

      if (STATE.isAdmin) {
        // Drag activé uniquement en mode édition carte
        ki.draggable(VS.mapMode && !img.placementLocked);
        ki.listening(!img.placementLocked);
        ki.on('dragmove', () => {
          ki.x(Math.round(ki.x()/CELL)*CELL);
          ki.y(Math.round(ki.y()/CELL)*CELL);
        });
        ki.on('dragend', event => {
          if (deps.cancelledDrag?.(event)) {
            const source = VS.activePage?.backgroundImages?.find(item => item.id === img.id) || img;
            ki.position({x:source.x*CELL, y:source.y*CELL});
            tgtLyr.batchDraw();
            return;
          }
          _patchImg(pageId, img.id, { x:Math.round(ki.x()/CELL), y:Math.round(ki.y()/CELL) }, deps);
        });

        // Clic → sélectionner l'image (seulement en mode édition carte)
        ki.on('click tap', e => {
          if (e.evt.button != null && e.evt.button !== 0) return;
          if (e.type === 'tap' && !deps.mapPress?.(e)) return;
          if (!VS.mapMode) return;
          e.cancelBubble = true;
          const selectedShape=VS.tokens[VS.selected]?.shape;
          selectedShape?.findOne('.sel')?.visible(false);
          selectedShape?.findOne('.sel-spin')?.visible(false);
          selectedShape?.findOne('.sel-footprint')?.visible(false);
          hideActBar();
          VS.selected=null; clearHL(); renderInspector(null); VS.layers.token.batchDraw();
          VS.selImg = img.id;
          // Vider l'autre transformer
          const otherTr = isFg ? VS.imgTr : VS.imgTrFg;
          otherTr?.nodes([]);
          if (tr?.getParent()) { tr.nodes([ki]); tr.moveToTop(); }
          tgtLyr.batchDraw();
        });

        // Fin de redimensionnement → snap + sauvegarde
        ki.on('transformend', () => {
          const w=Math.max(1,Math.round(ki.width()*ki.scaleX()/CELL));
          const h=Math.max(1,Math.round(ki.height()*ki.scaleY()/CELL));
          const x=Math.round(ki.x()/CELL), y=Math.round(ki.y()/CELL);
          ki.width(w*CELL); ki.height(h*CELL);
          ki.scaleX(1); ki.scaleY(1);
          ki.x(x*CELL); ki.y(y*CELL);
          tgtLyr.batchDraw();
          _patchImg(pageId, img.id, { x, y, w, h }, deps);
        });

        // Clic-droit → menu contextuel
        ki.on('contextmenu', e => {
          e.evt.preventDefault();
          if (!VS.mapMode) return;
          e.cancelBubble = true;
          _showCtxMenu(e.evt.clientX, e.evt.clientY, [
            {
              label: isFg ? 'Passer sous les pions' : 'Passer au-dessus des pions',
              fn: () => _patchImg(pageId, img.id, { layer:isFg ? 'bg' : 'fg' }, deps),
            },
            { label:'Avancer d’un rang', fn:() => _patchImg(pageId,img.id,{orderOffset:-1},deps) },
            { label:'Reculer d’un rang', fn:() => _patchImg(pageId,img.id,{orderOffset:1},deps) },
            { label:'Verrouiller ce décor', fn:() => _patchImg(pageId,img.id,{placementLocked:true},deps) },
            '---',
            {
              label: 'Retirer de la carte',
              fn: () => { if (VS.activePage?.id === pageId) deps.removeImage?.(img.id); },
            },
          ]);
        });
      }

      // Les téléchargements (et le cache) ne respectent pas forcément l’ordre des calques.
      const above = tgtLyr.find('Image').find(node => node.getAttr('mapOrder') > order);
      tgtLyr.add(ki);
      if (above) ki.zIndex(above.zIndex());
      if (tr?.getParent()) {
        if (VS.mapMode && !img.placementLocked && VS.selImg === img.id) tr.nodes([ki]);
        tr.moveToTop();
      }
      if (VS.mapFocus) syncMapFocus();
      tgtLyr.batchDraw();
    };
    // Élément déjà chargé (cache) → reconstruction SYNCHRONE : aucune frame
    // « carte absente », donc plus de clignotement quand la page est réécrite
    // (ouvrir/fermer une porte, etc.). Sinon chargement asynchrone, mis en cache.
    // (URL auto-réparée pour les anciennes entrées GitHub/`images/maps/...`.)
    const cached = _mapImgElCache.get(src);
    if (cached && cached.complete && cached.naturalWidth) {
      build(cached);
    } else if (cached) {
      // Plusieurs placements peuvent partager le même fichier. Chaque placement
      // garde son callback, tout en réutilisant une seule requête réseau.
      cached.addEventListener('load', () => build(cached), { once:true });
    } else {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => { _mapImgElCache.set(src, el); build(el); };
      el.onerror = () => { _failedMapImageUrls.add(src); _mapImgElCache.delete(src); };
      _mapImgElCache.set(src, el);
      el.src = src;
    }
  }
}

/** Redessine le fond + la grille de la page active sur les calques bg/grid. */
export function _drawGrid() {
  if (!VS.stage || !VS.activePage) return;
  const K = window.Konva;
  VS.layers.bg.destroyChildren();
  VS.layers.grid.findOne('.vtt-base-grid')?.destroy();
  const { cols, rows } = VS.activePage;
  const W = cols * CELL, H = rows * CELL;
  // Fond sur la couche bg (sous les images)
  VS.layers.bg.add(new K.Rect({ x:0, y:0, width:W, height:H, fill:'#12121f', listening:false }));
  VS.layers.bg.batchDraw();
  // Un tracé au lieu d’un nœud par ligne. Le calque comporte également
  // les portées et la règle : ne jamais les masquer ou les détruire ici.
  const grid = new K.Shape({
    name:'vtt-base-grid', listening:false, stroke:'rgba(255,255,255,0.22)', strokeWidth:1,
    visible:document.querySelector('#vtt-root [data-camera="grid"]')?.getAttribute('aria-pressed') !== 'false',
    sceneFunc(ctx,shape) {
      ctx.beginPath();
      for (let c=0; c<=cols; c++) { ctx.moveTo(c*CELL,0); ctx.lineTo(c*CELL,H); }
      for (let r=0; r<=rows; r++) { ctx.moveTo(0,r*CELL); ctx.lineTo(W,r*CELL); }
      ctx.strokeShape(shape);
    },
  });
  VS.layers.grid.add(grid);
  grid.moveToBottom();
  VS.layers.grid.batchDraw();
}

// Ces marqueurs sont des effets de jeu, pas des dessins : aucun hit-test.
function _terrainVisual(K, data) {
  const turn = effectRound(VS.session?.combat);
  const left = data.expiresAtRound - turn + 1;
  if (left < 1 || turn < data.startRound) return null;
  const wall = data.terrain === 'wall', hazard = data.terrain === 'ground';
  const dome = data.terrain === 'dome';
  const color = wall ? '#9ecaff' : hazard ? '#f5bc68' : dome ? '#69f1b3' : '#8be5d6';
  const g = new K.Group({name:'annot',listening:false});
  const cells = terrainCells(data,CELL);
  if (!cells.length) return null;
  for (const [col,row] of cells) {
    const x = col*CELL, y = row*CELL;
    g.add(new K.Rect({x:x+1,y:y+1,width:CELL-2,height:CELL-2,cornerRadius:3,
      stroke:color,strokeWidth:wall ? 2.5 : 1.5, fill:wall ? '#172e4bef' : color+(hazard ? '43' : '24'),
      dash:wall || dome ? [] : [7,3],listening:false}));
    if (dome) {
      const mid = CELL/2;
      g.add(new K.Line({ points:[mid,mid-8,mid+2,mid-2,mid+8,mid,mid+2,mid+2,mid,mid+8,mid-2,mid+2,mid-8,mid,mid-2,mid-2],
        x,y,closed:true,fill:color,opacity:.75,listening:false }));
    }
    if (wall) {
      // Joints de pierre : les cases pleines se lisent même sans couleur.
      const mid = CELL/2, step = CELL/3;
      for (const [x1,y1,x2,y2] of [[4,step,CELL-4,step],[4,2*step,CELL-4,2*step],
        [mid,4,mid,step],[mid,2*step,mid,CELL-4],[mid/2,step,mid/2,2*step],[mid*1.5,step,mid*1.5,2*step]]) {
        g.add(new K.Line({ points:[x+x1,y+y1,x+x2,y+y2],stroke:color,strokeWidth:1.6,opacity:.65,listening:false }));
      }
    }
  }
  const name = wall ? 'Mur' : dome ? 'Dôme · '+(data.stateLabel || 'Béni') : hazard ? data.stateLabel || 'Sol' : data.label || 'Zone';
  const label = name.length > 16 ? name.slice(0,15)+'…' : name;
  const caption = new K.Text({text:`${label}  ·  ${left} t`,fill:'#fff',fontFamily:'sans-serif',
    fontSize:13,fontStyle:'bold',align:'center',wrap:'none',ellipsis:true,listening:false});
  const pageWidth = (VS.activePage?.cols || 1) * CELL;
  const width = Math.min(pageWidth,caption.width()+20);
  const x = Math.max(0,Math.min(pageWidth-width,data.x-width/2));
  const above = data.y-data.h/2;
  const y = above >= 21 ? above-21 : above+1;
  g.add(new K.Rect({x,y,width,height:21,fill:'#101d30',cornerRadius:5,stroke:color,strokeWidth:1,listening:false}));
  caption.setAttrs({x:x+5,y:y+4,width:width-10});
  g.add(caption);
  return g;
}

// ── Construction visuelle d'une annotation (dessin libre / ligne / rect / cercle) ──
// Partie PURE-RENDU : shape Konva à partir des données (K + data). Les handlers
// d'édition (sélection/drag/transform) restent dans vtt.js (cluster annotations).
export function _buildAnnotVisual(K, data) {
  if (data.type === 'spellzone' && data.terrain) return _terrainVisual(K,data);
  const col  = data.color || '#ef4444';
  const fill = data.fill ? col + '30' : 'transparent';
  // listening sera ajusté par _updateAnnotDraggable selon l'outil et la propriété
  const base = { stroke: col, strokeWidth: data.strokeWidth || 2,
    lineCap:'round', lineJoin:'round', name:'annot', listening: false,
    ...inkStyle(data.strokeWidth, data.dashed, data.arrow),
    // Zone de clic/gomme élargie : un trait fin (2px) reste facile à sélectionner/effacer.
    hitStrokeWidth: Math.max(16, (data.strokeWidth || 2) + 12) };
  let shape;
  if (data.type === 'freehand' || data.type === 'line') {
    const position = annotationNodePosition(data);
    const arrow = data.type === 'line' && data.arrow;
    const Shape = arrow ? K.Arrow : K.Line;
    shape = new Shape({ ...base, points:data.points || [],
      x:position.x, y:position.y,
      tension:data.type === 'freehand' ? 0.3 : 0, fill:arrow ? col : 'transparent' });
  } else if (data.type === 'polygon') {
    const position = annotationNodePosition(data);
    // Forme tracée sommet par sommet (triangle, etc.) → ligne fermée + remplissage opt.
    shape = new K.Line({ ...base, points: data.points || [],
      x: position.x, y: position.y, closed: true, fill });
  } else if (data.type === 'spellzone') {
    // Zone de sort persistante (utilitaire) : rectangle pointillé teinté + label,
    // visible de tous, posé au centre (x,y). Auto-supprimé à expiration (par round).
    const zw = data.w || CELL, zh = data.h || CELL;
    const g = new K.Group({ name: 'annot', listening: false });
    const _zsw = data.strokeWidth || 2;
    if (data.shape === 'diamond') {
      g.add(new K.Line({
        points: [0, -zh / 2, zw / 2, 0, 0, zh / 2, -zw / 2, 0],
        closed: true, fill: col + '24', stroke: col, strokeWidth: _zsw,
        dash: [10, 6], hitStrokeWidth: 0, listening: true,
      }));
    } else if (data.shape === 'cone' || data.shape === 'ring' || data.shape === 'cross' || data.shape === 'line') {
      // Formes en CASES (cône stepped 1/3/5…, anneau en losange évidé, croix diagonale ✕, ligne 1×L) :
      // on surligne exactement les cases couvertes → cohérent avec le ciblage.
      for (const cell of _zoneCellRects(K, zw, zh, data.shape, data.coneDir || 'down', {
        fill: col + '5a', stroke: col, strokeWidth: 2, shadowColor: col, shadowBlur: 8, shadowOpacity: 0.6, hitStrokeWidth: 0, listening: true,
      })) g.add(cell);
    } else {
      g.add(new K.Rect({ x: 0, y: 0, width: zw, height: zh, offsetX: zw / 2, offsetY: zh / 2,
        fill: col + '24', stroke: col, strokeWidth: _zsw, dash: [10, 6], cornerRadius: 4,
        hitStrokeWidth: 0, listening: true }));
    }
    if (data.label) {
      g.add(new K.Text({ text: `${data.icon ? data.icon + ' ' : ''}${data.label}`,
        fontSize: 13, fontStyle: 'bold', fill: '#fff', align: 'center',
        width: zw, offsetX: zw / 2, offsetY: zh / 2 + 18,
        shadowColor: '#000', shadowBlur: 4, shadowOpacity: 0.9, listening: false }));
    }
    g.position({ x: data.x || 0, y: data.y || 0 });
    shape = g;
  } else if (data.type === 'rect') {
    const rw = data.w||10, rh = data.h||10;
    shape = new K.Rect({ ...base, x:data.x||0, y:data.y||0,
      width:rw, height:rh, fill, cornerRadius:3,
      // centered:true = x,y est le centre → offsetX/Y pour pivoter sur place
      ...(data.centered ? { offsetX: rw/2, offsetY: rh/2 } : {}) });
  } else if (data.type === 'circle') {
    shape = new K.Circle({ ...base, x:data.x||0, y:data.y||0, radius:data.r||10, fill });
  }
  if (!shape) return null;
  shape._annotId = data.id;
  // Restaurer rotation / scale sauvegardés
  if (data.rotation) shape.rotation(data.rotation);
  if (data.scaleX)   shape.scaleX(data.scaleX);
  if (data.scaleY)   shape.scaleY(data.scaleY);
  // Mode performance : les ombres Konva (shadowBlur) sont TRÈS coûteuses sous
  // Firefox (bien plus que sur Chromium) → on les coupe aussi sur les annotations,
  // zones de sort et dessins, pas seulement sur les tokens.
  if (vttLowFx()) _stripShadows(shape);
  return shape;
}

/** Désactive toutes les ombres d'un nœud Konva (Shape ou Group) — mode perf. */
export function _stripShadows(node) {
  if (!node) return;
  try {
    const nodes = typeof node.find === 'function' ? node.find('Shape') : [node];
    nodes.forEach(n => n.shadowEnabled && n.shadowEnabled(false));
    if (node.shadowEnabled && typeof node.find !== 'function') node.shadowEnabled(false);
  } catch (err) { console.warn('[vtt-render] retrait des ombres', err); }
}
