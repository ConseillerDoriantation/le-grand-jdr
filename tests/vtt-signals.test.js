import test from 'node:test';
import assert from 'node:assert/strict';
import { currentSignal, projectSignal, signalLabels } from '../assets/js/features/vtt/vtt-signals.js';
import { locatePawn } from '../assets/js/features/vtt/vtt-token-locator.js';

test('un signal vise sa scène et ne rejoue ni un ancien document ni une écriture en attente', () => {
  const now=100000;
  const ping={ id:'u', x:30, y:70, pageId:'p', createdAt:{toMillis:()=>now-200} };
  assert.equal(currentSignal(ping,'p',now).kind,'here');
  assert.equal(currentSignal({...ping,kind:'constructor'},'p',now).kind,'here');
  assert.equal(currentSignal({...ping,kind:'help'},'p',now).kind,'help');
  assert.equal(currentSignal(ping,'p',now).lifetime,4600);
  assert.equal(currentSignal(ping,'q',now),null);
  assert.equal(currentSignal(ping,'p',now+4800),null);
  assert.equal(currentSignal(ping,'p',now-8000),null);
  assert.equal(currentSignal({...ping,x:NaN},'p',now),null);
  assert.equal(currentSignal({...ping,createdAt:null},'p',now),null);
});

test('la projection suit le zoom et laisse la barre des outils libre', () => {
  const view={x:40,y:20,scale:2,width:560,height:400,right:60};
  const p=projectSignal({x:100,y:50},view);
  assert.deepEqual([p.x,p.y,p.edge],[240,120,false]);
  const right=projectSignal({x:300,y:90},view);
  assert.ok(right.edge && right.x < 500 && right.x > 450);
  assert.equal(right.y,200);
  assert.equal(right.angle,0);
  const corner=projectSignal({x:-300,y:-600},view);
  assert.ok(corner.edge && corner.x > 0 && corner.y > 0 && corner.angle < -Math.PI/2);
});

test('les étiquettes de signaux voisins restent distinctes sans déplacer la cible', () => {
  const p={ x:35, y:140 };
  const labels=signalLabels([p,p,p,p],260,330);
  for (const [i,label] of labels.entries()) {
    assert.ok(label.top>=0 && label.top<=300);
    assert.ok(label.left>=0 && label.left+label.w<=260);
    assert.ok(labels.slice(0,i).every(other=>Math.abs(label.top-other.top)>=32));
  }
  assert.deepEqual(p,{x:35,y:140});
});

test('Le survol repère le centre et la taille du pion sans sortir de la carte visible', () => {
  const view = { x:10,y:15,width:900,height:600,scale:2,left:210,right:290,bottom:175 };
  const pawn = { x:200,y:90,width:70,height:35 };
  const p = locatePawn(pawn,view);
  assert.deepEqual([p.x,p.y,p.w,p.h,p.edge],[410,195,150,80,false]);
  for (const [x,y] of [[0,0],[150,250],[510,12],[720,750]]) {
    const tip = locatePawn({...pawn,x,y},view);
    assert.ok(tip.edge);
    assert.ok(tip.x + tip.labelX >= 210 && tip.x + tip.labelX + tip.labelWidth <= 610);
    assert.ok(tip.y + tip.labelY >= 0 && tip.y + tip.labelY + 24 <= 425);
  }
  assert.equal(locatePawn(pawn,{...view,width:535}),null);
});

test('le pupitre en coin ne masque pas les pions à côté ou au-dessus', () => {
  const view = { x:0, y:0, width:950, height:680, scale:1, right:50,
    dock:{ left:10, top:320, right:335 } };
  const at = (x,y) => locatePawn({x,y,width:60,height:60},view);
  assert.equal(at(620,560).edge,false);
  assert.equal(at(80,140).edge,false);
  const covered = at(120,450);
  assert.equal(covered.edge,true);
  assert.ok(covered.x > view.dock.right);
  assert.ok(covered.x + covered.labelX >= view.dock.right);
  view.dock = {left:280, top:495, right:625};
  assert.equal(at(830,570).edge,false);
  assert.equal(at(130,570).edge,false);
  assert.equal(at(380,570).edge,true);
  view.dock = {left:0, top:500, right:950};
  assert.equal(at(430,550).edge,true);
  assert.ok(at(430,550).y < 500);
});
