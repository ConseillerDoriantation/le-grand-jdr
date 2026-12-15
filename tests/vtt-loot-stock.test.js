import test from 'node:test';
import assert from 'node:assert/strict';
import { depositLoot, moveLoot, reviseLoot, changeLootVote } from '../assets/js/features/vtt/vtt-loot-stock.js';

const gem = { id:'stone',itemId:'id1',qty:3 };
const vote = { id:'pending',itemId:'id1',qty:2,vote:{open:true} };
const initial = {
  stash:[gem],loot:[vote],log:[{txt:'Déjà partagé'}],voteClaims:{p:true},
};

test('un panier ne remplace ni les dépôts récents ni les votes en cours', () => {
  const prior = structuredClone(initial);
  const a = depositLoot(initial,'stash',[{itemId:'id1',qty:5},{kind:'gold',amount:20}]);
  assert.equal(a.stash[0].qty,8);
  assert.equal(a.stash[0].id,'stone');
  const b = depositLoot(a,'loot',[{itemId:'id1',qty:1}]);
  assert.deepEqual(b.loot[0],vote);
  assert.equal(b.loot[1].qty,1);
  assert.notEqual(b.loot[1].id,'pending');
  assert.deepEqual(b.voteClaims,prior.voteClaims);
  assert.deepEqual(b.log,prior.log);
  assert.deepEqual(initial,prior);
});

test('« Tout poser » ne révèle ni la ligne ni les quantités ajoutées après le clic', () => {
  const current = depositLoot(initial,'stash',[{itemId:'id2',qty:1}]);
  const next = moveLoot(current,'stash',new Map([['stone',2]]));
  assert.equal(next.stash[0].qty,1);
  assert.equal(next.stash[1].itemId,'id2');
  assert.equal(next.loot[1].qty,2);
  assert.equal(next.loot[1].vote,undefined);
  assert.equal(moveLoot(next,'loot',new Map([['pending',2]])),null);
});

test('un retrait, un vote ou une correction concurrente prime sur la saisie ancienne', () => {
  const full = { ...gem, qty:8 };
  assert.equal(reviseLoot(initial,'stash',full,{qty:5}),null);
  assert.equal(reviseLoot(initial,'loot',vote,null),null);
  assert.equal(reviseLoot(initial,'stash',gem,{qty:5}).stash[0].qty,5);
  assert.equal(reviseLoot(initial,'stash',gem,null).stash.length,0);
  assert.equal(reviseLoot(initial,'stash',{...gem,id:'ancien'},{qty:4}),null);
});

test('l’or reste une seule bourse, les objets pris entre-temps ne sont jamais recréés', () => {
  const coin = {id:'a',kind:'gold',amount:2};
  const moved = moveLoot({stash:[coin],loot:[{id:'b',kind:'gold',amount:10}]},'stash',new Map([['a',10]]));
  assert.deepEqual(moved.loot,[{id:'b',kind:'gold',amount:12}]);
  assert.deepEqual(moved.stash,[]);
  assert.equal(moveLoot(moved,'stash',new Map([['a',2]])),null);
  assert.equal(reviseLoot(moved,'loot',coin,{amount:5}),null);
});

test('un vote conserve les prises et n’efface que ses propres demandes', () => {
  const saved = { loot:[gem,vote],voteClaims:{stone__u1:1,other__u2:2},log:[{}] };
  const poll = changeLootVote(saved,'stone',true);
  assert.deepEqual(poll.loot[0].vote,{open:true});
  assert.deepEqual(poll.voteClaims,{other__u2:2});
  assert.equal(changeLootVote(poll,'stone',true),null);
  assert.equal(changeLootVote(poll,'missing',true),null);
  assert.deepEqual(changeLootVote(poll,'stone',false).loot,saved.loot);
  assert.equal(moveLoot(poll,'loot',new Map([['stone',1]])),null);
});
