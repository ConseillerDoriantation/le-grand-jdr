import test from 'node:test';
import assert from 'node:assert/strict';
import {
  linkMatches, onlinePlayerAudit, playerLinkChecks, playerLinkKey, playerReserveGate, sharedPlayerScene, withRosterScene, rosterLinks,
} from '../assets/js/features/vtt/vtt-player-reserve.js';

test('la réserve reste fermée pour les PJ déjà placés et les comptes absents', () => {
  const members = {
    visible:{ id:'visible', uid:'lea' },
    offline:{ id:'offline', uid:'sam' },
    delegate:{ id:'delegate', uid:'sam', controlDelegates:['lea'] },
    gm:{ id:'gm', uid:'mj' },
  };
  const tokens = [{ type:'player', characterId:'visible', ownerId:'lea' }];
  const online = {lea:{lastSeen:Date.now()}, sam:{lastSeen:1}};
  const verified = new Map();
  const scan = () => playerLinkChecks(members, tokens, online, verified, 'mj');
  const ids = () => scan().check.map(([id]) => id);
  assert.deepEqual(ids(), ['delegate','gm']);
  scan().check.forEach(([id,key]) => verified.set(id,key));
  assert.deepEqual(ids(), []);
  members.delegate.hp = 5;
  assert.deepEqual(ids(), []);
  members.delegate.controlDelegates.push('tom');
  assert.deepEqual(ids(), ['delegate']);
  tokens[0].ownerId = 'sam';
  assert.equal(scan().needsRoster,true);
  assert.equal(linkMatches(members.visible,{type:'npc',ownerId:'lea'}),false);
  assert.equal(playerLinkKey({uid:'abc', controlDelegates:['y','x']}),playerLinkKey({uid:'abc',controlDelegates:['x','y']}));
});

test('Placer, combat et repos attendent ensemble la première confirmation, puis réutilisent le flux', async () => {
  let starts = 0;
  const gate = playerReserveGate(() => starts++, () => assert.fail('timeout'));
  const ready = gate.request();
  assert.equal(gate.request(), ready);
  assert.equal(gate.ready, false);
  assert.equal(starts, 1);
  gate.confirm();
  assert.equal(await ready, true);
  assert.equal(gate.request(), null);
  gate.reset();
  const after = gate.request();
  gate.reset();
  assert.equal(await after, false);
  assert.equal(starts, 2);
});

test('un refus ne boucle pas ; une nouvelle écoute exige une relance explicite', async () => {
  let starts = 0, notices = 0;
  const gate = playerReserveGate(() => starts++, () => notices++);
  const first = gate.request();
  gate.fail();
  assert.equal(await first,false);
  assert.equal(gate.unavailable,true);
  for (let i=0;i<5;i++) assert.equal(await gate.request(),false);
  assert.equal(starts,1);
  assert.equal(notices,1);
  const retry = gate.request(true);
  assert.equal(starts,2);
  assert.equal(gate.unavailable,false);
  gate.confirm();
  assert.equal(await retry,true);
});

test('la réserve lente peut se confirmer sans doubler les lectures', async () => {
  let starts = 0;
  const gate = playerReserveGate(() => starts++, () => {}, 1);
  assert.equal(await gate.request(),false);
  assert.equal(gate.unavailable,true);
  assert.equal(gate.open,true);
  const retry = gate.request(true);
  gate.confirm();
  assert.equal(await retry,true);
  assert.equal(starts,1);
  assert.equal(gate.unavailable,false);
});

test('audit des comptes connectés : paquets de 30, pas de réouverture après un départ en cours de lecture', async () => {
  const members = {};
  for (let i=0; i<32; i++) members[i] = {id:String(i),uid:'user'};
  const calls = [];
  let release, resolve;
  const waiting = new Promise(done => { resolve = done; });
  let expanded = false;
  const audit = onlinePlayerAudit({
    context:() => ({characters:members, tokens:[], presence:{}, uid:'user'}),
    queryLinks(ids) {
      calls.push(ids);
      if (calls.length === 2) {
        resolve();
        return new Promise(done => { release = done; });
      }
      return ids.map(characterId => ({type:'player', ownerId:'user', characterId}));
    },
    expand() { expanded = true; },
    delay:0,
  });
  audit.schedule();
  audit.schedule();
  await waiting;
  audit.stop();
  release([]);
  await Promise.resolve();
  assert.deepEqual(calls.map(c => c.length),[30,2]);
  assert.equal(expanded,false);
});

test('une modification locale ne masque pas la confirmation du contrôle ou une suppression', () => {
  const links = rosterLinks(), npcs = rosterLinks(false);
  const c = {id:'a',uid:'lea',hp:30};
  assert.equal(links({}, false), false);
  assert.equal(links({a:c}, true), false);
  assert.equal(npcs({a:c}, true), false);
  c.hp = 5;
  assert.equal(links({a:c}, true), false);
  c.controlDelegates = ['sam'];
  assert.equal(links({a:c}, false), true);
  assert.equal(links({a:c}, true), true);
  assert.equal(links({a:c}, true), false);
  assert.equal(npcs({a:c}, true), false);
  assert.equal(links({}, false), true);
  assert.equal(links({a:c}, true), false);
  assert.equal(links({}, true), true);
  assert.equal(npcs({}, true), true);
});

test('la réserve absente est à vérifier par le catalogue, pas par création depuis le cache partiel', async () => {
  let expanded;
  const request = new Promise(resolve => { expanded = resolve; });
  const audit = onlinePlayerAudit({
    context:() => ({characters:{id:{id:'id',uid:'mj'}}, tokens:[], presence:{}, uid:'mj'}),
    queryLinks:() => [], expand:() => expanded(true), delay:0,
  });
  audit.schedule();
  assert.equal(await request,true);
  audit.stop();
});

test('MJ : la réserve remplace une seule écoute après confirmation, sans contaminer les autres scènes', () => {
  const bridge = sharedPlayerScene();
  let starts = 0, stops = 0;
  const listen = () => { starts++; return () => { stops++; }; };
  const views = [];
  const bind = id => bridge.bind(id, listen, (snap, replay) => views.push([snap, replay]));
  const packet = fromCache => withRosterScene({
    docs:['x','y',null,'x'].map(pageId => ({data:() => ({pageId})})),
    size:4, metadata:{fromCache}, docChanges:() => [],
  }, 'x');
  const stop = bind('x');
  bridge.update(packet(true));
  assert.equal(stops, 0);
  assert.equal(bridge.update(packet(false)), true);
  assert.equal(bridge.update(packet(false)), false);
  assert.deepEqual([starts, stops], [1,1]);
  assert.equal(bridge.includes({pageId:'x'}), true);
  assert.equal(bridge.includes({pageId:'y'}), false);
  assert.equal(views[0][0].size, 2);
  assert.deepEqual(views[0][0].docs.map(d => d.data().pageId), ['x','x']);
  stop();
  const closePreview = bind('y');
  bridge.update(packet(false));
  assert.equal(bridge.includes({pageId:'x'}), false);
  assert.equal(views.length, 2);
  closePreview();
  const close = bind('x');
  assert.equal(views.at(-1)[1], true);
  assert.deepEqual([starts, stops], [2,2]);
  bridge.reset(); // une erreur de réserve ne doit pas figer la scène
  assert.deepEqual([starts, stops], [3,2]);
  close();
  assert.equal(stops, 3);
});
