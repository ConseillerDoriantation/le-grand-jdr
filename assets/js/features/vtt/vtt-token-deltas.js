// Indications temporaires de PV et de PM sur la scène. Un cartouche par
// pion, non interactif et entièrement local, même pour une action de zone.
import { VS } from './vtt-state.js';
import { CELL } from './vtt-constants.js';
import { tokenDeltaMeta, tokenDeltaPlacement } from './vtt-token-visual.js';

const active = new Map();

export function dismissTokenDelta(id) {
  const view = active.get(id);
  if (!view) return;
  active.delete(id);
  clearTimeout(view.timeout);
  view.shape.off('.delta');
  view.group.destroy();
}

export function clearTokenDeltas() {
  for (const id of active.keys()) dismissTokenDelta(id);
}

function obstacles(shape, scale, radius) {
  const boxes = [];
  function add(node) {
    const {x,y,width,height} = node.getClientRect({skipStroke:true,skipShadow:true});
    boxes.push({left:x,top:y,right:x+width,bottom:y+height});
  }
  for (const {shape:near} of Object.values(VS.tokens)) {
    if (!near || near === shape || !near.isVisible()) continue;
    const dx = near.x() - shape.x(), dy = near.y() - shape.y();
    const w = (near.getAttr('tokenW') || 1) * CELL * scale / 2;
    const h = (near.getAttr('tokenH') || 1) * CELL * scale / 2;
    if (Math.abs(dx) * scale > radius + w + 160 || Math.abs(dy) * scale > radius + h + 90) continue;
    const {x,y} = near.getAbsolutePosition();
    boxes.push({left:x-w,top:y-h,right:x+w,bottom:y+h});
    const name = near.findOne('.token-name');
    if (name?.visible()) add(name);
  }
  for (const view of active.values()) add(view.group);
  return boxes;
}

export function showTokenDelta(token, hpChange, pmChange = 0) {
  const shape = VS.tokens[token?.id]?.shape;
  const hp = tokenDeltaMeta(hpChange), pm = tokenDeltaMeta(pmChange,'pm');
  const K = window.Konva, stage = VS.stage;
  if ((!hp && !pm) || token?.pageId !== VS.activePage?.id || !VS.layers.ping || !stage || !K || !shape?.isVisible()) return;
  const previous = active.get(token.id);
  dismissTokenDelta(token.id);
  const at = performance.now();
  const recent = previous && at - previous.at < 200 ? previous.values : null;
  const values = {hp:hp || recent?.hp, pm:pm || recent?.pm};
  const labels = [values.hp,values.pm].filter(Boolean);
  const width = Math.max(46,...labels.map(d => d.label.length * 7 + 7));
  const height = 18 * labels.length + 2;
  const scale = stage.scaleX();
  const {x,y} = shape.getAbsolutePosition();
  const radius = 30 * Math.min(shape.getAttr('tokenW') || 1, shape.getAttr('tokenH') || 1) * scale;
  const placement = tokenDeltaPlacement({
    x, y, radius, width, height, blocked:obstacles(shape,scale,radius), viewport:stage.size(),
  });
  if (!placement) return;

  const left = placement.left - x, top = placement.top - y;
  const color = labels[0].color;
  const group = new K.Group({
    x:shape.x(), y:shape.y(), name:'token-delta', tokenId:token.id,
    scaleX:1/scale, scaleY:1/scale, listening:false,
  });
  const pointer = {
    left:[left+width,-4, -radius,0, left+width,4],
    right:[left,-4, radius,0, left,4],
    top:[-4,top+height, 0,-radius, 4,top+height],
    bottom:[-4,top, 0,radius, 4,top],
  }[placement.side];
  if (pointer) group.add(new K.Line({points:pointer,closed:true,fill:color}));
  group.add(new K.Rect({
    x:left, y:top, width, height, cornerRadius:6, fill:'#101521', stroke:color, strokeWidth:1,
    // Une ombre avec contour fait recopier le canvas entier par cartouche.
    perfectDrawEnabled:false,
  }));
  labels.forEach((label,i) => group.add(new K.Text({
    x:left, y:top+1+i*18, width, height:18, text:label.label, wrap:'none',
    align:'center', verticalAlign:'middle', fontSize:11, fontStyle:'bold',
    fill:label.color, fontFamily:'Inter,sans-serif',
  })));
  VS.layers.ping.add(group);
  const view = {group,shape,values,at};
  active.set(token.id,view);
  shape.on('xChange.delta yChange.delta', () => group.position(shape.position()));
  shape.on('visibleChange.delta', () => { if (!shape.visible()) dismissTokenDelta(token.id); });
  const reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  if (hp && !reduced) {
    const flash = shape.findOne('.token-flash');
    if (flash) {
      flash.fill(hp.value < 0 ? '#ef4444' : '#22c55e');
      flash.opacity(.4);
      flash.to({opacity:0,duration:.45,easing:K.Easings.EaseOut});
    }
  }
  VS.layers.ping.batchDraw();
  // Ne pas faire remonter le nombre sur le pion de la case précédente.
  const finish = () => {
    if (active.get(token.id) === view) dismissTokenDelta(token.id);
  };
  view.timeout = setTimeout(() => {
    if (reduced || group.getStage() === null) finish();
    else group.to({opacity:0,duration:.38,onFinish:finish});
  },1300);
}
