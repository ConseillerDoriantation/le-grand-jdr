import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraCenter, createTableCamera, creatureViewport, frameScene, tableViewport, sceneSize, zoomAt, zoomDelta } from '../assets/js/features/vtt/vtt-camera.js';

const close = (a,b) => assert.ok(Math.abs(a-b) < 1e-8, `${a} ≠ ${b}`);
test('le zoom suit le curseur et remonter puis descendre ne change pas la taille', () => {
  const view = { x:134, y:-40, scale:.82 };
  const cursor = { x:360.35, y:190.65 };
  let next = view;
  for (let i=0;i<100;i++) {
    const delta = zoomDelta({ deltaMode:0, deltaY:i%2 ? 100 : -100 },660);
    next = zoomAt(next,cursor,next.scale * Math.pow(1.1,delta));
    close((cursor.x-next.x)/next.scale,(cursor.x-view.x)/view.scale);
    close((cursor.y-next.y)/next.scale,(cursor.y-view.y)/view.scale);
  }
  close(next.scale,view.scale);
  close(next.x,view.x);
  close(next.y,view.y);
  assert.equal(zoomDelta({ deltaMode:1,deltaY:-3 }, 600),.96);
  assert.equal(zoomDelta({ deltaMode:2,deltaY:1 }, 600),-3);
});

test('fiche de créature : le pion reste dans la partie jouable, même en bord de carte', () => {
  const stage = { left:517, top:194, width:954, height:671 };
  assert.deepEqual(tableViewport(stage,{top:747,height:108},{left:1419,width:40}),{width:892,height:543});
  assert.deepEqual(tableViewport(stage,null,null),{width:954,height:671});
  const rect = creatureViewport(stage, { left:965, width:448 }, { top:747, height:108 });
  assert.deepEqual(rect, { width:438, height:543 });
  const left = creatureViewport(stage,{left:523,right:971,width:448},{top:747,height:108},{left:1419,width:40});
  assert.deepEqual(left,{offset:464,width:428,height:543});
  const map = { width:1400, height:840 };
  for (const x of [35,315,750,1365]) for (const y of [35,420,805]) {
    const view = frameScene(rect, map, { x,y,scale:.82 });
    const sx = x * view.scale + view.x, sy = y * view.scale + view.y;
    assert.ok(sx > 28 && sx < rect.width - 28);
    assert.ok(sy > 28 && sy < rect.height - 28);
    const right = frameScene(left,map,{x,y,scale:.82});
    const px = x * right.scale + right.x;
    assert.ok(px > left.offset + 28 && px < left.offset + left.width - 28);
  }
  assert.equal(creatureViewport(stage, { left:520,width:320 }), null);
  assert.equal(creatureViewport(stage, null), null);
});

test('la scène complète reste cadrée sans déformer une grille étroite ou très étendue', () => {
  const size={ width:720, height:400 };
  assert.deepEqual(frameScene(size, {width:700,height:1400}),{ x:260,y:0,scale:2/7 });
  const scene=sceneSize({cols:400,rows:100},70);
  const view=frameScene(size,scene);
  close(view.scale * scene.width,size.width);
  assert.equal(sceneSize(null,70),null);
  const focus=cameraCenter({ x:-100,y:-88,scale:2 },size);
  assert.deepEqual(frameScene({ width:800,height:500 },scene,focus),{ x:-60,y:-38,scale:2 });
});

test('l’auto-cadrage suit le pupitre et chaque scène conserve son propre centre', () => {
  let size={width:840,height:500}, pos={x:0,y:0}, scale=1;
  let change;
  const stage={
    position(p) { if (p) pos=p; return pos; },
    scale(s) { scale=s.x; },
    size(s) { if (s) size=s; return size; },
    x:()=>pos.x,y:()=>pos.y,scaleX:()=>scale,width:()=>size.width,height:()=>size.height,
    container:()=>new EventTarget(), on(key,fn) { if (key.includes('xChange.camera')) change=fn; }, off() {},
  };
  const camera=createTableCamera(stage,{cell:70,minScale:.15,maxScale:4,syncHandles:()=>{}});
  const first={id:'a',cols:40,rows:30}, other={id:'b',cols:20,rows:25};
  camera.scene(first);
  close(scale,500/2100);
  camera.resize(1120,630);
  close(scale,.3);
  camera.center(1700,900,1.5);
  camera.scene(other);
  close(scale,630/1750);
  camera.resize(980,670);
  camera.scene(first);
  const target=cameraCenter({...pos,scale},size);
  assert.deepEqual(target,{scale:1.5,x:1700,y:900});
  camera.fit();
  camera.scene(other);
  camera.scene(first);
  close(scale,670/2100);
  // Fiche sur la dernière case : derrière la fiche on peut laisser du
  // vide, mais pas une fois la fiche fermée. Un déplacement volontaire prime.
  const panel = {width:360,height:500};
  const available = {width:930,height:540};
  const before = {...pos,scale};
  const restore = camera.preview(740,505,.82,panel);
  close(scale,.82);
  restore();
  assert.deepEqual({...pos,scale},before);
  // L'aperçu ne désactive pas le cadrage automatique d'une carte entière.
  camera.resize(975,640);
  close(scale,640/2100);
  camera.resize(980,670);
  const peek = camera.preview(740,505,.82,panel);
  pos.x += 8;
  change({type:'xChange'});
  const adjusted = {...pos,scale};
  peek();
  assert.deepEqual({...pos,scale},adjusted);
  camera.center(2765,2065,1,panel);
  close(pos.x,360-2800);
  camera.release(available);
  close(pos.x,930-2800);
  close(pos.y,540-2100);
  camera.center(1300,950,1,panel);
  const mid = {...pos};
  camera.release(available);
  assert.deepEqual(pos,mid);
  camera.center(2765,2065,1,panel);
  pos.x += 8;
  change({type:'xChange'});
  const manual = {...pos};
  camera.release(available);
  assert.deepEqual(pos,manual);
  camera.destroy();
});
