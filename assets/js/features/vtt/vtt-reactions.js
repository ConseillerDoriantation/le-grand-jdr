// Une seule réaction par personnage, à taille d'écran constante. L'élément HTML
// garde les GIF animés ; le calque suit la caméra et les jetons sans les capter.
const reactions = new Map();
let overlay, layer, frame = 0;

// Proposer d'abord le dessus du pion, puis les côtés. Les autres réactions ont
// priorité sur les pions voisins ; les deux restent visibles autant que possible.
export function reactionBox(origin, size, width, height, occupied, tokens, captionWidth = 0) {
  const { x, y, rx, ry } = origin;
  const pad = 7;
  const w = Math.min(Math.max(size+18,captionWidth),width-2*pad), h = Math.min(size+16,height-2*pad);
  const dx = rx+w/2+9, dy = ry+h/2+10;
  const choices = [[0,-dy],[-dx,-dy*.48],[dx,-dy*.48],[-dx,0],[dx,0],
    [0,dy+12],[-dx,dy*.68],[dx,dy*.68],[0,-dy-h-5],
    [0,dy+h+18],[dx+w,0],[-dx-w,0],[dx+w,dy],[-dx-w,dy],[dx+w,-dy],[-dx-w,-dy]];
  let best, score = Infinity;
  for (const [ox,oy] of choices) {
    const left = Math.round(Math.max(pad, Math.min(width-w-pad, x+ox-w/2)));
    const top = Math.round(Math.max(pad, Math.min(height-h-pad, y+oy-h/2)));
    const right = left+w, bottom = top+h;
    let cost = Math.hypot(left+w/2-x, top+h/2-y)*.06;
    for (const b of occupied) {
      cost += 6*Math.max(0,Math.min(right,b.right)-Math.max(left,b.left)+4)
              * Math.max(0,Math.min(bottom,b.bottom)-Math.max(top,b.top)+4);
    }
    for (const t of tokens) {
      if (t.x+t.rx<left || t.x-t.rx>right || t.y+t.ry<top || t.y-t.ry>bottom) continue;
      cost += t === origin ? 80000 : 1500;
    }
    if (cost < score) { best = {left,top,right,bottom,w,h}; score = cost; }
    if (cost < 30) break;
  }
  return best;
}

function removeBubble(rec) {
  clearTimeout(rec.timer);
  rec.el.remove();
  rec.links.remove();
  reactions.delete(rec.id);
  if (!reactions.size) clearMapReactions();
}

export function clearMapReactions() {
  for (const rec of reactions.values()) clearTimeout(rec.timer);
  reactions.clear();
  layer?.off('draw.reactions');
  layer = null;
  overlay?.remove();
  overlay = null;
  cancelAnimationFrame(frame);
  frame = 0;
}

const svg = tag => document.createElementNS('http://www.w3.org/2000/svg', tag);

function schedule() {
  if (!frame) frame = requestAnimationFrame(paint);
}

function paint() {
  frame = 0;
  const stage = layer?.getStage();
  if (!stage || !overlay?.isConnected) return clearMapReactions();
  const width = stage.width(), height = stage.height();
  if (!width || !height) return;
  const space = Math.min(width,height);
  const scene = stage.container().getBoundingClientRect();
  const occupied = [];
  for (const node of document.querySelectorAll('#vtt-tool-rail, .vtt-range-legend, #vtt-inspector[data-token-id] .vtt-fiche, #vtt-action-hud.show, #vtt-mini-panel.open')) {
    const rect = node.getBoundingClientRect();
    if (rect.height && rect.width) occupied.push({
      left:rect.left-scene.left, right:rect.right-scene.left,
      top:rect.top-scene.top,bottom:rect.bottom-scene.top,
    });
  }
  const tokens = reactions.values().next().value.readPositions();
  const points = [...tokens.values()];
  for (const rec of reactions.values()) {
    const from = tokens.get(rec.id);
    // Impossible de révéler un token masqué par le brouillard en suivant sa réaction.
    if (!from) { removeBubble(rec); continue; }
    const target = tokens.get(rec.targetId);
    const offscreen = from.x<0 || from.x>width || from.y<0 || from.y>height;
    // Un jeton visible hors champ réagit depuis le bord le plus proche.
    const size = Math.round(Math.min(space*.27, offscreen?56:rec.big?108:76));
    const caption = target ? rec.label+' → '+rec.recipient : rec.label;
    const labelWidth = Math.min(target?188:124,caption.length*7+18);
    const box = reactionBox(from,size,width,height,occupied,points,labelWidth);
    occupied.push(box);
    const { left, top, w, h } = box;
    const stamp = [left,top,size,from.x,from.y,from.rx,from.ry,target?.x,target?.y,target?.rx,caption].join('/');
    if (rec.stamp === stamp) continue;
    rec.stamp = stamp;
    if (rec.caption.textContent !== caption) {
      rec.caption.textContent = rec.label;
      if (target) {
        const a = document.createElement('span'), b = document.createElement('span');
        a.textContent = rec.label;
        b.textContent = rec.recipient;
        rec.caption.replaceChildren(a,' → ',b);
      }
    }
    rec.el.style.cssText = `--reaction-size:${size}px;--reaction-ink:${rec.color};width:${w}px;transform:translate(${left}px,${top}px)`;
    const cx = left+w/2, cy = top+h/2;
    const dx = cx-from.x, dy = cy-from.y;
    const dist = Math.hypot(dx,dy) || 1;
    const gap = Math.min(1, Math.min(from.rx,from.ry)/dist);
    rec.tail.setAttribute('d', offscreen?'':`M${cx},${cy} L${from.x+dx*gap},${from.y+dy*gap}`);
    rec.aim.style.display = target && !offscreen ? '' : 'none';
    if (target && !offscreen) {
      const r = Math.max(12,target.rx+3);
      const tx = target.x-cx, ty = target.y-cy;
      const scale = Math.min(1,r/(Math.hypot(tx,ty) || 1));
      rec.arc.setAttribute('d', `M${cx},${cy} Q${cx+tx*.5},${Math.min(cy,target.y)-28} ${target.x-tx*scale},${target.y-ty*scale}`);
      rec.ring.setAttribute('cx',target.x);
      rec.ring.setAttribute('cy',target.y);
      rec.ring.setAttribute('r',r);
      // Laisser le bas de l'anneau libre : il contient le nom et les PV.
      rec.ring.setAttribute('pathLength','100');
      rec.ring.setAttribute('stroke-dasharray','70 30');
      rec.ring.setAttribute('transform',`rotate(144 ${target.x} ${target.y})`);
    }
  }
}

function createBubble(id,src,text,color) {
  const links = svg('g'), tail = svg('path'), aim = svg('g'), arc = svg('path'), ring = svg('circle');
  links.setAttribute('stroke',color);
  aim.append(arc,ring);
  links.append(tail,aim);
  overlay.firstElementChild.append(links);
  const el = document.createElement('div');
  el.className = 'vtt-map-reaction';
  el.dataset.actor = id;
  const body = document.createElement('div'), label = document.createElement('span');
  const img = new Image(), count = document.createElement('b');
  img.alt = text;
  img.draggable = false;
  img.referrerPolicy = 'no-referrer';
  img.onerror = () => { img.remove(); body.classList.add('missing'); body.append(document.createTextNode(text)); };
  img.src = src;
  body.append(img,count);
  el.append(body,label);
  overlay.append(el);
  return {id,el,caption:label,count,links,tail,aim,arc,ring,color};
}

export function showMapReaction({tokenLayer,id,url,text,color,label,big,targetId,recipient,count,readPositions}) {
  if (!tokenLayer?.getStage() || !url) return;
  let rec = reactions.get(id);
  const combo = rec && rec.text === text && rec.targetId === targetId && !rec.big && !big;
  if (rec && !combo) { removeBubble(rec); rec = null; }
  if (!overlay) {
    layer = tokenLayer;
    overlay = document.createElement('div');
    overlay.id = 'vtt-emote-overlay';
    overlay.className = 'theme-night';
    overlay.setAttribute('role','status');
    overlay.append(svg('svg'));
    layer.getStage().container().append(overlay);
    layer.on('draw.reactions', schedule);
  }
  if (!rec) {
    if (reactions.size >= 8) removeBubble(reactions.values().next().value);
    rec = createBubble(id,url,text,color);
    Object.assign(rec,{label,text,targetId,big,recipient,readPositions});
    reactions.set(id,rec);
  }
  rec.n = Math.max(combo ? rec.n+1 : 1, Number(count)||1);
  rec.count.textContent = rec.n>1 ? '×'+Math.min(999,rec.n) : '';
  rec.el.classList.toggle('is-amplified', !!big);
  if (combo && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    rec.count.animate([{transform:'scale(1.25)'},{transform:'scale(1)'}],{duration:180});
  }
  clearTimeout(rec.timer);
  rec.el.classList.remove('is-leaving');
  rec.timer = setTimeout(() => {
    rec.el.classList.add('is-leaving');
    rec.timer = setTimeout(() => removeBubble(rec),180);
  }, big ? 3900 : 2800);
  schedule();
}
