import test from 'node:test';
import assert from 'node:assert/strict';
import { reactionBox } from '../assets/js/features/vtt/vtt-reactions.js';

test('la réaction tient dans le cadre même au bord ou après dézoom', () => {
  for (const [x,y] of [[15,18],[390,590],[-400,100],[500,20]]) {
    const source={x,y,rx:14,ry:14};
    const b = reactionBox(source,76,390,600,[],[source],164);
    assert.ok(b.left>=0 && b.right<=390 && b.top>=0 && b.bottom<=600);
    assert.equal(b.w,164);
  }
});

test('deux réactions voisines évitent les pions et la légende sans se recouvrir', () => {
  const a={x:148,y:240,rx:15,ry:15}, b={...a,x:200};
  const legend={left:0,right:240,top:0,bottom:132};
  const first=reactionBox(a,76,650,550,[legend],[a,b]);
  const next=reactionBox(b,76,650,550,[legend,first],[a,b]);
  const overlaps=(x,y)=>x.left<y.right && y.left<x.right && x.top<y.bottom && y.top<x.bottom;
  assert.equal(overlaps(first,next),false);
  assert.equal(overlaps(first,legend),false);
  assert.equal(overlaps(next,legend),false);
  for (const p of [a,b]) for (const r of [first,next]) {
    assert.equal(overlaps(r,{left:p.x-15,right:p.x+15,top:p.y-15,bottom:p.y+15}),false);
  }
});
