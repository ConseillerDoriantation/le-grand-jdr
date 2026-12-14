import test from 'node:test';
import assert from 'node:assert/strict';
import { cameraCenter, createTableCamera, frameScene, sceneSize, zoomAt, zoomDelta } from '../assets/js/features/vtt/vtt-camera.js';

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
  const stage={
    position(p) { if (p) pos=p; return pos; },
    scale(s) { scale=s.x; },
    size(s) { if (s) size=s; return size; },
    scaleX:()=>scale,width:()=>size.width,height:()=>size.height,
    container:()=>new EventTarget(), on() {}, off() {},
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
  camera.destroy();
});
