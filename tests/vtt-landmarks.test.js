import test from 'node:test';
import assert from 'node:assert/strict';
import { markerBox, markerAt, moveMarker, readMarkers, insideMarker } from '../assets/js/features/vtt/vtt-landmarks.js';

const page = { cols:20, rows:14 };
const point = { x:3.3, y:6.4 };
const trap = { id:'A', x:3, y:6, w:2, h:2, type:'trap', label:'Pierre', alert:true };

test('un clic pose une case privée et le tracé fonctionne dans les deux sens sans déborder', () => {
  assert.deepEqual(markerBox(point, point, page), {x:3, y:6, w:1, h:1});
  assert.deepEqual(markerBox(point,{x:1.8,y:4},page), {x:1, y:4, w:3, h:3});
  assert.deepEqual(markerBox(point,{x:-5,y:56},page), {x:0, y:6, w:4, h:8});
  assert.equal(markerBox({x:-2,y:4},point,page), null);
});

test('la position de départ dans la zone est conservée pendant le déplacement', () => {
  assert.deepEqual(moveMarker(trap,{x:4.7,y:7.6},{x:8.4,y:7.1},page), {x:7,y:6,w:2,h:2});
  assert.deepEqual(moveMarker(trap,point,{x:25,y:-9},page), {x:18,y:0,w:2,h:2});
  assert.equal(markerAt([trap],point),trap);
  assert.equal(markerAt([trap], {x:5,y:7}),undefined);
});

test('seules les cases occupées déclenchent un repère, y compris pour les grands personnages', () => {
  assert.equal(insideMarker(trap,{col:2,row:5}),false);
  assert.equal(insideMarker(trap,{col:2,row:5,tokenSize:2}),true);
  assert.equal(insideMarker(trap,{col:2,row:5,tokenW:2,tokenH:1}),false);
  assert.equal(insideMarker(trap,{col:4,row:7}),true);
  assert.equal(insideMarker(trap,{col:5,row:8}),false);
});

test('la lecture privée vérifie les identifiants, les types, les dimensions et ignore les champs libres', () => {
  assert.deepEqual(readMarkers({markers:{
    A:{...trap,id:'B',other:123}, 'a/b':trap, B:{...trap,w:-3}, C:{...trap,type:'constructor'}, D:{...trap,x:NaN}
  }}),[trap]);
  assert.deepEqual(readMarkers(null),[]);
});
