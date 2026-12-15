import test from 'node:test';
import assert from 'node:assert/strict';
import { combatHpDeltas, combatHpHistory, previousCombatHp, reconcileCombatHpWindow, replayCombatHpEstimates } from '../assets/js/features/vtt/vtt-hp-estimates.js';

test('attaque simple : seul le résultat public réduit l estimation de la cible', () => {
  assert.deepEqual(combatHpDeltas({
    type: 'attack', defenderTokenId: 'beast-token', hit: true, dmgTotal: 7,
    dmgApplied: 3, newHp: 99992, hpMax: 99999,
  }), [{ tokenId: 'beast-token', delta: -7 }]);
});

test('poison et régénération : ne rejouer que la variation publique et retirer un effet annulé', () => {
  const tick = { type:'dot-tick', tokenId:'pion', total:3, newHp:35, hpMax:60, rolledTotal:9 };
  assert.deepEqual(combatHpDeltas(tick),[{tokenId:'pion',delta:-3}]);
  assert.deepEqual(combatHpDeltas({...tick, isHeal:true}),[{tokenId:'pion',delta:3}]);
  for (const patch of [{tokenId:null},{total:'?'},{total:-4},{actionUndone:true},{isMana:true}]) {
    assert.deepEqual(combatHpDeltas({...tick,...patch}),[]);
  }
});

test('attaque de zone : chaque cible touchée reçoit son propre delta', () => {
  assert.deepEqual(combatHpDeltas({ type: 'attack-multi', targets: [
    { tokenId: 'a', hit: true, dmgTotal: 5 },
    { tokenId: 'b', hit: false, halfDmg: true, dmgTotal: 2 },
    { tokenId: 'c', hit: false, halfDmg: false, dmgTotal: 0 },
  ] }), [
    { tokenId: 'a', delta: -5 },
    { tokenId: 'b', delta: -2 },
  ]);
});

test('soin en PV : augmente l estimation, la régénération de PM ne la change pas', () => {
  const heal = { type: 'attack', isHeal: true, defenderTokenId: 'a', dmgTotal: 4 };
  assert.deepEqual(combatHpDeltas(heal), [{ tokenId: 'a', delta: 4 }]);
  assert.deepEqual(combatHpDeltas({ ...heal, isMana: true }), []);
});

test('annulation ou bouclier : ne laisse pas de dégâts estimés', () => {
  const attack = { type: 'attack', defenderTokenId: 'a', hit: true, dmgTotal: 8 };
  assert.deepEqual(combatHpDeltas({ ...attack, actionUndone: true }), []);
  assert.deepEqual(combatHpDeltas({ ...attack, shieldCancelled: true }), []);
  assert.deepEqual(combatHpDeltas({ ...attack, shieldCancelled:true, sourceTokenId:'s',
    sourceEffects:{drain:{amount:4,applied:1}} }),[{tokenId:'s',delta:4}]);
});

test('chaque joueur voit évoluer sa propre estimation, jamais les vrais PV', () => {
  const tokens = { a: { data: { type: 'enemy', beastId: 'beast-1', hp: 99987 } } };
  const events = [
    { createdAt: { toMillis: () => 2 }, deltas: [{ tokenId: 'a', delta: 5 }] },
    { createdAt: { toMillis: () => 1 }, deltas: [{ tokenId: 'a', delta: -12 }] },
  ];
  assert.deepEqual(replayCombatHpEstimates(events, tokens, { 'beast-1': { pvActuel: 20 } }).get('a'),
    { current: 13, max: 20 });
  assert.deepEqual(replayCombatHpEstimates(events, tokens, { 'beast-1': { pvActuel: 30 } }).get('a'),
    { current: 23, max: 30 });
  assert.equal(replayCombatHpEstimates(events, tokens, {}).has('a'), false);
});

test('retirer une attaque dans la fenêtre courante ne la rejoue pas, sans perdre les attaques plus anciennes', () => {
  const effects = new Map([
    ['loin',{ createdAt:1 }], ['égal',{ createdAt:3 }],
    ['annulé',{ createdAt:{ toMillis:() => 4 } }], ['visible',{ createdAt:5 }], ['local',{ createdAt:6 }],
  ]);
  const pending = new Map([['local',{}]]);
  const logs = [{ id:'visible', createdAt:5 }, { id:'premier', createdAt:{ toMillis:() => 3 } }];
  assert.equal(reconcileCombatHpWindow(effects, logs, 2, pending), true);
  assert.deepEqual([...effects.keys()], ['loin','égal','visible','local']);
  assert.equal(reconcileCombatHpWindow(effects, logs, 2, pending), false);
  assert.equal(reconcileCombatHpWindow(effects, logs, 60, pending), true);
  assert.deepEqual([...effects.keys()], ['visible','local']);
  assert.equal(reconcileCombatHpWindow(effects, [], 60, pending), true);
  assert.deepEqual([...effects.keys()], ['local']);
});

test('retour après 86 messages : le coup sorti du journal reste compté une seule fois', () => {
  const tokens = { a:{data:{type:'enemy',beastId:'b0',hp:321}} };
  const damage = { createdAt:{toMillis:()=>10}, name:'Privé', newHp:321, deltas:[{tokenId:'a',delta:-10}] };
  const saved = combatHpHistory('joueur/aventure',new Map([['attaque',damage],['en-attente',damage]]),new Map([['en-attente',true]]),1000);
  assert.deepEqual(saved.entries,[['attaque',10,[['a',-10]]]]);
  const events = previousCombatHp('joueur/aventure',JSON.parse(JSON.stringify(saved)),1100);
  const recent = Array.from({length:86},(_,i) => ({id:'t'+i,createdAt:100-i}));
  for (const limit of [16,60]) {
    assert.equal(reconcileCombatHpWindow(events,recent.slice(0,limit),limit),false);
    assert.deepEqual(replayCombatHpEstimates(events.values(),tokens,{b0:{pvActuel:40}}).get('a'),{current:30,max:40});
  }
  assert.equal(reconcileCombatHpWindow(events,[],60),true);
  assert.equal(events.size,0);
  assert.equal(previousCombatHp('autre/aventure',saved,1100).size,0);
  assert.equal(previousCombatHp('joueur/aventure',saved,1000 + 24*3600000).size,0);
  assert.equal(previousCombatHp('joueur/aventure',{...saved,entries:[null,false,[],[1,2],['a',2,[0]]]},1100).size,0);
});

test('ordre des soins et blessures avec des dates numériques ou Firestore', () => {
  const events = [
    { createdAt:20, deltas:[{ tokenId:'a', delta:5 }] },
    { createdAt:{ toMillis:() => 10 }, deltas:[{ tokenId:'a', delta:-8 }] },
  ];
  const tokens = { a:{ data:{ type:'enemy', beastId:'b' } } };
  assert.deepEqual(replayCombatHpEstimates(events, tokens, { b:{ pvActuel:40 } }).get('a'), { current:37, max:40 });
});

test('drain et riposte : le carnet ne lit pas la part réellement appliquée au monstre', () => {
  const atk = { type:'attack-multi', sourceTokenId:'source', targets:[],
    sourceEffects:{ drain:{ amount:6, applied:1 }, riposte:{ amount:7, applied:3 } } };
  assert.deepEqual(combatHpDeltas(atk), [
    { tokenId:'source',delta:6 }, { tokenId:'source',delta:-7 },
  ]);
  assert.deepEqual(combatHpDeltas({ ...atk, actionUndone:true }), []);
});
