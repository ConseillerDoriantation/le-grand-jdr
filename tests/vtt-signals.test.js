import test from 'node:test';
import assert from 'node:assert/strict';
import { currentSignal, projectSignal, signalLabels } from '../assets/js/features/vtt/vtt-signals.js';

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
