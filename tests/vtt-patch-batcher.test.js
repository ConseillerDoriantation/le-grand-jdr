import test from 'node:test';
import assert from 'node:assert/strict';

import { createPatchBatcher, createImpactWriter } from '../assets/js/features/vtt/vtt-patch-batcher.js';

test('les patchs émis dans le même tour partent en une seule écriture', async () => {
  const writes = [];
  const update = createPatchBatcher(patch => { writes.push(patch); return Promise.resolve('ok'); });
  const a = update({ pm: 3, pmCombat: 3 });
  const b = update({ attackedThisTurn: true });
  assert.equal(a, b);
  assert.equal(await a, 'ok');
  assert.deepEqual(writes, [{ pm: 3, pmCombat: 3, attackedThisTurn: true }]);

  await update({ pm: 1 });
  assert.equal(writes.length, 2, 'un patch émis après l’envoi repart seul');
  assert.deepEqual(writes[1], { pm: 1 });
});

test('un échec est remonté à chaque appelant du lot', async () => {
  const update = createPatchBatcher(() => Promise.reject(new Error('refus')));
  const a = update({ pm: 0 });
  const b = update({ attackedThisTurn: true });
  await assert.rejects(a, /refus/);
  await assert.rejects(b, /refus/);
});

test('l’attaque fusionne les coûts d’un même pion et rejette tout le lot si une cible refuse', async () => {
  const calls = [];
  let batches = 0;
  const update = createImpactWriter(() => ({
    update:({path}, data)=>calls.push([path,data]),
    commit:async()=>{ if (++batches === 1) throw Error('refus'); },
  }));
  const hp = update({path:'pnj/a'}, {hp:21});
  const pm = update({path:'pions/b'}, {pm:8});
  const uses = update({path:'pions/b'}, {attaques:2});
  assert.equal(uses,pm);
  assert.equal(uses,hp);
  await assert.rejects(uses, /refus/);
  assert.equal(batches,1);
  assert.deepEqual(calls, [['pnj/a',{hp:21}], ['pions/b',{pm:8,attaques:2}]]);
  await update({path:'pions/b'}, {hp:40});
  assert.equal(batches,2);
  assert.deepEqual(calls.at(-1),['pions/b',{hp:40}]);
});

test('Soutien sur soi : le coût et les deux effets sont confirmés avant le suivi du tour du joueur', async () => {
  const src = {path:'vttTokens/c'};
  const ally = {path:'vttTokens/autre'};
  const turns = {attackedThisTurn:true,turnEpoch:17};
  const benefits = {conditions:[{id:'guided'}],buffs:[{type:'ca',bonus:2}]};
  const calls = [];
  let refused = false;
  const write = createImpactWriter(() => ({
    update:(ref,data) => calls.push([ref.path,data]),
    commit:async () => { calls.push('commit'); if (refused) throw Error('refus'); },
  }),{
    playerTokenPath:src.path,
    afterImpact:async (ref,data) => calls.push(['après',ref.path,data]),
  });
  const cast = () => Promise.all([
    write({path:'characters/c'},{pm:47}),
    write(src,turns),
    write(src,{conditions:benefits.conditions}),
    write(ally,benefits),
    write(src,{buffs:benefits.buffs}),
  ]);
  await cast();
  const primary = [['characters/c',{pm:47}],[src.path,benefits],[ally.path,benefits],'commit'];
  assert.deepEqual(calls,[...primary,['après',src.path,turns]]);
  calls.length = 0;
  refused = true;
  await assert.rejects(cast(),/refus/);
  assert.deepEqual(calls,primary);
});

test('Pas d’écriture de suivi supplémentaire en MJ ou pour un soin sur un allié', async () => {
  const src = {path:'vttTokens/c'};
  const ally = {path:'vttTokens/autre'};
  for (const self of [true,false]) {
    const calls = [];
    const write = createImpactWriter(() => ({
      update:(ref,data) => calls.push([ref.path,data]),
      commit:async () => {},
    }),{playerTokenPath:self ? null : src.path,afterImpact:() => assert.fail('Écriture en trop')});
    const action = {attackedThisTurn:true};
    const state = {conditions:[{id:'swift'}]};
    await Promise.all([write(src,action), write(self ? src : ally,state)]);
    assert.deepEqual(calls,self ? [[src.path,{...action,...state}]] : [[src.path,action],[ally.path,state]]);
  }
});
