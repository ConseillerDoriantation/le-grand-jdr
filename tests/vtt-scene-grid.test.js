import test from 'node:test';
import assert from 'node:assert/strict';

import { moveSceneImage, withSceneImageRoles, sceneGridSizeForImages, sceneImagePlacement, sizeSceneImage, sceneBackdrop, replaceSceneBackdrop } from '../assets/js/features/vtt/vtt-scene-utils.js';

test('la grille reprend exactement la taille d’une image placée à l’origine', () => {
  assert.deepEqual(
    sceneGridSizeForImages([{ x:0, y:0, w:48, h:36 }]),
    {
      cols:48, rows:36, imageCount:1,
      minX:0, minY:0, maxRight:48, maxBottom:36,
      hasNegativeOrigin:false, clippedByLimit:false,
    },
  );
});

test('la grille englobe les limites extrêmes de plusieurs images', () => {
  const result = sceneGridSizeForImages([
    { x:0, y:0, w:20, h:15 },
    { x:20, y:5, w:12, h:18 },
    { x:4, y:23, w:8, h:7 },
  ]);
  assert.equal(result.cols, 32);
  assert.equal(result.rows, 30);
  assert.equal(result.imageCount, 3);
});

test('la position et la taille des images ne sont jamais modifiées par le calcul', () => {
  const images = [{ x:5, y:3, w:10.2, h:7.1 }];
  const before = structuredClone(images);
  const result = sceneGridSizeForImages(images);
  assert.equal(result.cols, 16);
  assert.equal(result.rows, 11);
  assert.deepEqual(images, before);
});

test('les limites de dimensions de scène restent respectées', () => {
  const tiny = sceneGridSizeForImages([{ w:2, h:3 }]);
  assert.deepEqual({ cols:tiny.cols, rows:tiny.rows }, { cols:8, rows:8 });
  const oversized = sceneGridSizeForImages([{ x:190, y:50, w:30, h:180 }]);
  assert.equal(oversized.cols, 200);
  assert.equal(oversized.rows, 200);
  assert.equal(oversized.clippedByLimit, true);
});

test('une scène sans image ne produit aucune dimension automatique', () => {
  assert.equal(sceneGridSizeForImages([]), null);
});

test('redimensionner par le coin garde le rapport de l’image dans les limites de la scène', () => {
  const page = {cols:30,rows:18};
  const item = Object.freeze({x:4,y:10,w:6,h:3});
  assert.deepEqual(sizeSceneImage(page,item,4,0,2), {w:10,h:5});
  assert.deepEqual(sizeSceneImage(page,item,2,12,2), {w:16,h:8});
  assert.deepEqual(sizeSceneImage(page,item,-22,0,2), {w:1,h:1});
  assert.deepEqual(sizeSceneImage(page,{x:28,y:3,w:1,h:3},0,7,1/3), {w:2,h:6});
});

test('la taille libre du décor se règle par case et ne dépasse jamais les deux bords', () => {
  const page = {cols:10,rows:20}, item = {x:4,y:10,w:3,h:3};
  assert.deepEqual(sizeSceneImage(page,item,2.1,1.9), {w:5,h:5});
  assert.deepEqual(sizeSceneImage(page,item,8,-3), {w:6,h:1});
  assert.deepEqual(sizeSceneImage(page,item,-3,20,NaN), {w:1,h:10});
});

test('remplacer un fond ancien conserve ses décors, leurs calques et les identifiants', () => {
  const page = {cols:34, rows:26};
  const images = Object.freeze([
    Object.freeze({id:'ancien',url:'a',x:0,y:0,w:34,h:26}),
    Object.freeze({id:'copie',url:'a',x:2,y:4,w:8,h:4,layer:'bg'}),
    Object.freeze({id:'toit',url:'b',x:0,y:4,w:6,h:4,layer:'fg'}),
  ]);
  const result = replaceSceneBackdrop(images,{id:'autre',url:'c'},page);
  assert.deepEqual(result, [{id:'ancien',url:'c',x:0,y:0,w:34,h:26,role:'background',layer:'bg'}, images[1],images[2]]);
  assert.equal(sceneBackdrop(result), result[0]);
  assert.equal(images[0].url, 'a');
});

test('après retrait du fond, remplacer le fond ne supprime pas le premier décor', () => {
  const decor = [{id:'pont',role:'overlay',layer:'bg'}, {id:'toit',layer:'fg'}];
  assert.equal(sceneBackdrop(decor),null);
  const added = replaceSceneBackdrop(decor,{id:'fond'}, {cols:12,rows:18});
  assert.equal(added[0].id,'fond');
  assert.deepEqual(added.slice(1),decor);
  assert.deepEqual(replaceSceneBackdrop(added,null,{}),decor);
});

test('la pose préserve le format, reste dans la grille et décale les images successives', () => {
  const page = {cols:20,rows:15};
  assert.deepEqual(sceneImagePlacement(page,2), {x:6,y:6,w:8,h:4});
  assert.deepEqual(sceneImagePlacement(page,.5,0,true), {x:6,y:0,w:8,h:15});
  assert.notDeepEqual(sceneImagePlacement(page,2),sceneImagePlacement(page,2,1));
  for (const cols of [8,31,200]) for (const rows of [8,23,200]) {
    for (const ratio of [.005,.8,1,1.8,200,NaN,0]) for (let i=0;i<8;i++) {
      const {x,y,w,h} = sceneImagePlacement({cols,rows},ratio,i);
      assert.ok([x,y,w,h].every(Number.isInteger));
      assert.ok(w>0 && h>0 && x>=0 && y>=0 && x+w<=cols && y+h<=rows);
    }
  }
});

test('calques : réordonner parmi plusieurs plans préserve le fond historique, les copies et les positions', () => {
  const images = ['fond','a','sur','b','toit'].map((id,i)=>Object.freeze({
    id, url:'même-url', x:i, w:7, layer:i===2||i===4 ? 'fg' : 'bg',
  }));
  const moved = moveSceneImage(images,'fond',-2);
  assert.deepEqual(moved.map(img=>img.id),['a','b','sur','fond','toit']);
  assert.deepEqual(moved.map(img=>img.x),[1,3,2,0,4]);
  assert.equal(sceneBackdrop(moved).id,'fond');
  assert.equal(sceneBackdrop(moved.filter(img=>img.id!=='fond')),null);
  assert.equal(sceneBackdrop(withSceneImageRoles(images)).id,'fond');
  assert.deepEqual(moveSceneImage(moved,'toit',1).map(img=>img.id),['a','b','toit','fond','sur']);
  assert.equal(moveSceneImage(images,'b',-1),images);
  assert.equal(moveSceneImage(images,'absent',1),images);
  const locked = [{id:'f',placementLocked:true},{id:'a'}];
  assert.equal(moveSceneImage(locked,'f',-1),locked);
  assert.equal(sceneBackdrop(images).id,'fond');
});
