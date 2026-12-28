import test from 'node:test';
import assert from 'node:assert/strict';
import { createLinkHealth, LINK_GRACE, managedLink, tableStream, restoredScene } from '../assets/js/features/vtt/vtt-link-health.js';
import { playerReserveGate } from '../assets/js/features/vtt/vtt-player-reserve.js';

function setup() {
  let now=0,timer=null,display;
  const health=createLinkHealth({paint:issue=>{ display=issue; },now:()=>now,
    later:(f,ms)=>{ timer={f,at:now+ms};return timer; },
    cancel:()=>{ timer=null; }});
  return {health, issue:()=>display, timed:()=>!!timer, tick:ms=>{
    now+=ms;
    if (timer && timer.at<=now) timer.f();
  }};
}

test('Aucun signal au chargement rapide, à la microcoupure ou en laissant une table inactive',()=>{
  const {health,issue,tick,timed}=setup();
  const status=health.add('pawns');
  status('starting');
  tick(900);
  status('cache');
  tick(LINK_GRACE.cache-1);
  assert.ok(!issue().label);
  status('live');
  health.online(false);
  tick(LINK_GRACE.offline-1);
  assert.ok(!issue().label);
  health.online(true);
  tick(8*60*60_000);
  assert.ok(!issue().label);
  assert.equal(timed(),false);
});

test('Les attentes de confirmation ont un délai et la suspension ne déclenche ni alerte ni reconnexion',()=>{
  const {health,issue,tick,timed}=setup();
  const status=health.add('pawns');
  status('pending');
  tick(1000);
  status('pending');
  tick(LINK_GRACE.pending-1000);
  assert.match(issue().label,/en attente/);
  assert.ok(!issue().retry);
  status('live');
  assert.ok(!issue().label);
  health.hide(true);
  status('cache');
  tick(50000);
  assert.equal(timed(),false);
  health.hide(false);
  assert.ok(!issue().label);
  tick(LINK_GRACE.cache);
  assert.match(issue().label,/locales/);
  health.online(false);
  tick(LINK_GRACE.offline);
  assert.equal(issue().label,'Hors ligne');
  status('live');
  health.online(true);
  assert.ok(!issue().label);
  health.stop();
  assert.ok(!timed());
});

test('Réessayer ne double pas les écoutes et ignore la livraison tardive de l’ancienne scène',()=>{
  const {health,issue,tick}=setup();
  const starts=[], seen=[];
  let errors=0,stops=0;
  const stop=tableStream('journal',(next,fail)=>{
    starts.push({next,fail});
    return ()=>{stops++;};
  },s=>seen.push(s.id),()=>{errors++;},{health});
  starts[0].next({id:1});
  starts[0].fail(new Error('interrompu'));
  starts[0].next({id:2});
  tick(80000);
  assert.equal(starts.length,1);
  const retry=issue().retry;
  retry();
  retry();
  assert.equal(stops,1);
  starts[0].fail(new Error('en retard'));
  starts[1].next({id:3});
  assert.equal(errors,1);
  assert.ok(!issue().label);
  stop();
  starts[1].next({id:4});
  retry();
  assert.equal(stops,2);
  assert.equal(starts.length,2);
  assert.deepEqual(seen,[1,3]);
});

test('La réserve du MJ reprend uniquement sur demande, sans rouvrir ni la scène ni une seconde écoute',async()=>{
  const {health,issue,tick}=setup();
  let report, attempts=0;
  const gate=playerReserveGate(()=>{
    attempts++;
    report?.('end');
    report=managedLink('reserve',()=>gate.request(true),health);
  },()=>{ /* indicateur uniquement */ });
  const ready=gate.request();
  report({metadata:{fromCache:true}});
  tick(LINK_GRACE.cache);
  assert.match(issue().label,/Personnages · données locales/);
  assert.ok(!issue().retry);
  gate.fail();
  report('failed');
  assert.equal(await ready,false);
  tick(LINK_GRACE.failed);
  const retry=issue().retry;
  health.online(false);
  retry();
  assert.equal(attempts,1);
  health.online(true);
  retry();
  retry();
  assert.equal(attempts,2);
  report({metadata:{}});
  gate.confirm();
  assert.ok(!issue().label);
  report('end');
  retry();
  assert.equal(attempts,2);
  assert.equal(managedLink('board',()=>{},null),null);
});

test('Après la reprise, seul le serveur confirme une suppression sur la scène, sans toucher à la réserve',()=>{
  const entries={a:{data:{pageId:'ici'}},b:{data:{pageId:'ici'}},c:{data:{pageId:'ailleurs'}},d:{data:{pageId:'ici'}}};
  const inside=d=>d.pageId==='ici';
  const base={docs:[{id:'a'}],docChanges:()=>[{type:'removed',doc:{id:'d'}}]};
  for (const metadata of [{fromCache:true},{hasPendingWrites:true}]) {
    const partial={...base,metadata};
    assert.equal(restoredScene(partial,entries,inside),partial);
  }
  const whole=restoredScene(base,entries,inside);
  assert.deepEqual(whole.docChanges().map(c=>c.doc.id),['d','b']);
  assert.equal(whole.docChanges()[1].doc.data().pageId,'ici');
});
