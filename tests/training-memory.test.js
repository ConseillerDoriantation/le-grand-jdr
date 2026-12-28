import test from 'node:test';
import assert from 'node:assert/strict';
import {
  db, collection, doc, onSnapshot, setDoc, getDoc, getDocs, updateDoc, writeBatch,
  increment, deleteField, serverTimestamp, limit, orderBy, query, where, runTransaction, observeWrites,
} from '../assets/js/features/training/memory.js';
import { startingLayout, trainingHero } from '../assets/js/features/training/scenario.js';

test('le terrain accepte la fermeture du relais mais refuse tout transfert de ses écritures', () => {
  assert.equal(db.training,true);
  assert.doesNotThrow(() => observeWrites(null));
  assert.throws(() => observeWrites(() => {}), /indisponible en entraînement/);
});

test('la copie ne partage ni les objets, ni le deck, ni les builds de la fiche', () => {
  const hero = { id:'source', uid:'user', controlDelegates:['friend'], inventaire:[{ qty:2 }],
    deck_sorts:[{ nom:'Feu', mjValidation:'pending', actif:false }], builds:[{ name:'Arc' }] };
  const draft = { nom:'Neige', runes:['Puissance'] };
  const trial = trainingHero(hero,draft,0);
  assert.equal(trial.spellIndex,0);
  assert.equal(trial.hero.uid,'solo');
  assert.equal(trial.hero.deck_sorts[0].mjValidation,'ok');
  assert.equal(trial.hero.deck_sorts[0].actif,true);
  trial.hero.inventaire[0].qty--;
  trial.hero.builds[0].name = 'Bâton';
  trial.hero.deck_sorts[0].runes.push('Dispersion');
  assert.equal(hero.inventaire[0].qty,2);
  assert.equal(hero.builds[0].name,'Arc');
  assert.equal(hero.deck_sorts[0].mjValidation,'pending');
  assert.deepEqual(draft.runes,['Puissance']);
  assert.equal(trainingHero(hero,draft).spellIndex,1);
  assert.equal(trainingHero(hero).spellIndex,-1);
  assert.equal(trainingHero(hero).hero.deck_sorts[0].actif,false);
  assert.notEqual(startingLayout().targets,startingLayout().targets);
});

test('un lot met à jour les ressources ensemble et un échec ne dépense rien', async () => {
  const who = doc(db, 'characters/hero');
  const target = doc(db, 'tokens/target');
  const input = { pm:10, inventory:[{ name:'Potion' }], states:{ marked:true } };
  await setDoc(who,input);
  input.inventory.length = 0;
  await assert.rejects(writeBatch().update(who, { pm:increment(-4) }).update(target, { hp:2 }).commit());
  assert.equal((await getDoc(who)).data().pm,10);
  await setDoc(target,{ hp:6 });
  const consume = () => runTransaction(db, async tx => {
    const data = (await tx.get(who)).data();
    const potion = data.inventory.pop();
    if (!potion) return false;
    tx.update(who,{ inventory:data.inventory, pm:increment(-4), 'states.marked':deleteField() });
    tx.update(target,{ hp:increment(5) });
    return true;
  });
  assert.deepEqual(await Promise.all([consume(),consume()]),[true,false]);
  assert.equal((await getDoc(target)).data().hp,11);
  assert.deepEqual((await getDoc(who)).data(),{ pm:6, inventory:[], states:{} });
});

test('la scène ne reçoit que les changements de ses propres pions', async () => {
  const tokens = collection(db,'adventures/training/vttTokens');
  const watch = query(tokens,where('pageId','==','arena'));
  const updates = [];
  const stop = onSnapshot(watch, rows => updates.push(rows.docChanges().map(c => [c.type,c.doc.id])));
  await setDoc(doc(tokens,'elsewhere'),{ pageId:'other' });
  const actor = doc(tokens,'hero');
  await setDoc(actor,{ pageId:'arena', hp:20 });
  await updateDoc(actor,{ hp:18 });
  await updateDoc(actor,{ pageId:'other' });
  stop();
  await updateDoc(actor,{ pageId:'arena' });
  assert.deepEqual(updates,[[],[['added','hero']],[['modified','hero']],[['removed','hero']]]);
});

test('le journal temporaire respecte la limite et la date du dernier jet', async () => {
  const logs = collection(db,'adventures/training/vttLog');
  const stamp = serverTimestamp();
  await setDoc(doc(logs,'first'),{ at:stamp, value:8 });
  await setDoc(doc(logs,'second'),{ at:stamp, value:19 });
  const entries = await getDocs(query(logs,orderBy('at','desc'),limit(1)));
  assert.equal(entries.size,1);
  assert.equal(entries.docs[0].data().value,19);
  assert.equal(entries.docs[0].data().at.toMillis(),stamp.toMillis());
});
