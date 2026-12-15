import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { setCarnetDeduction, mergeCarnetChanges, carnetValueChange } from '../assets/js/shared/bestiary-carnet.js';
import { playerTerms } from '../assets/js/features/bestiary-workspace.js';
import { attackDiceInput } from '../assets/js/shared/bestiary-combat.js';
import { beastAttackRiderWarnings } from '../assets/js/shared/creature-rules.js';
import { changedEstimates, compareObservedRolls, observedRolls, editObservation, markObservations, createCarnetQueue, notebookContent, tableNotebook } from '../assets/js/features/vtt/vtt-carnet.js';

const read = (path) => readFileSync(new URL(`../assets/js/${path}`, import.meta.url), 'utf8');

// Modifier une seule observation ne doit ni écraser les autres clients ni
// rétablir les clés effacées après le prochain instantané.
const deleted = Symbol('deleteField');
const carnet = {
  setCarnetDeduction, mergeCarnetChanges, carnetValueChange,
  deleteFieldValue:() => deleted,
};
const expectedWrite = changes => ['bestiary_tracker','lea',{ data:changes }];

test('le carnet regroupe la saisie et ne réécrit ni les autres fiches ni les notes de la table', async () => {
  const part = bestiary.slice(bestiary.indexOf('function _bstTrackerUid('),bestiary.indexOf('// La liste vient du filtre'));
  const STORE = { trackerWrites:new Map(), tracker:{ garde:{notes:'ancienne'}, b:{notes:'autre fiche'} } };
  const writes = [], noop = () => {};
  const actions = runInNewContext(part + '\n;({ save:_saveTracker, flush:_bstFlushTracker })', {
    ...carnet, STATE:{user:{uid:'lea'}}, STORE, getCurrentAdventureId:() => 'campagne',
    _isAdminView:() => false, _bstRefreshStatus:noop, _bstShowSaveState:noop,
    clearTimeout:noop,setTimeout:() => 5,saveDoc:async (...args) => { writes.push(args); },
  });
  actions.save('garde',{pvActuel:16});
  actions.save('garde',{pvActuel:20,certainties:{'stat:pvActuel':true}});
  actions.save('b',{deductions:{atk_nom_0:'Cri'}});
  actions.save('b',{deductions:{atk_nom_0:null}});
  const remote = {garde:{notes:'nouvelle',deductions:{tr_nom_0:'Furtif'}},b:{notes:'autre fiche'}};
  const patched = mergeCarnetChanges(remote,STORE.trackerWrites.get('lea').changes);
  assert.equal(patched.garde.notes,'nouvelle');
  assert.equal(patched.garde.deductions.tr_nom_0,'Furtif');
  assert.equal(patched.garde.pvActuel,20);
  assert.equal(remote.garde.pvActuel,undefined);
  assert.equal(writes.length,0);
  await actions.flush();
  await actions.flush();
  assert.equal(writes.length,1);
  assert.deepEqual([writes[0][0],writes[0][1],{...writes[0][2]}],expectedWrite({
    garde:{pvActuel:20,certainties:{'stat:pvActuel':true}},b:{deductions:{atk_nom_0:deleted}},
  }));
  assert.equal(STORE.trackerWrites.size,0);
  await actions.save('garde',null,true);
  assert.equal(writes[1][2].data.garde,deleted);
  assert.doesNotMatch(bestiary, /(?:tryDoc|replaceDoc)\('bestiary_tracker'/);
});

test('le VTT efface seulement la déduction et sa certitude, même avant le premier écho', async () => {
  const vtt = read('features/vtt/vtt.js');
  const code = vtt.slice(vtt.indexOf('function _createTableNotebook'),vtt.indexOf('async function _vttOpenCarnet'));
  const VS = {bstTracker:{ garde:{ deductions:{cri:'Cri',vol:'Ailes'}, certainties:{'ded:cri':true,'ded:vol':true} } }};
  const writes = [];
  const book = runInNewContext(code + '\n;_createTableNotebook("lea")',{
    ...carnet, VS, STATE:{user:{uid:'lea'}}, getCurrentAdventureId:() => 'bastion', tableNotebook,
    saveDoc:async (...args) => { writes.push(args); },
  });
  const edit = async (id, scope, key, value) => {
    const patch = editObservation(VS.bstTracker[id] ||= {},scope,key,value);
    if (!patch) return;
    book.record(id,patch);
    await book.flush();
  };
  const ded = (id,key,value) => edit(id,'ded',key,value);
  const notes = (id,value) => edit(id,'notes','notes',value);
  await ded('garde','cri','Cri');
  assert.equal(writes.length,0);
  await ded('garde','cri','');
  assert.deepEqual([writes[0][0],writes[0][1],{...writes[0][2]}],expectedWrite({
    garde:{deductions:{cri:deleted},certainties:{'ded:cri':deleted}},
  }));
  assert.deepEqual(VS.bstTracker.garde,{deductions:{vol:'Ailes'},certainties:{'ded:vol':true}});
  await notes('autre','Piste');
  await notes('autre','Piste');
  await notes('autre','  ');
  assert.equal(writes.length,3);
  assert.deepEqual(writes[1][2].data,{autre:{notes:'Piste'}});
  assert.equal(writes[2][2].data.autre.notes,deleted);
});

test('carnet VTT : une mesure invalide ne détruit pas la précédente, la certitude reste locale au champ', () => {
  const entry = { caEstimee:16, certainties:{'stat:caEstimee':true,'ded:feu':true} };
  for (const v of ['-2','13.5','16','X']) assert.equal(editObservation(entry,'stat','caEstimee',v),null);
  assert.equal(entry.caEstimee,16);
  assert.deepEqual(editObservation(entry,'stat','caEstimee','17'),{ caEstimee:17,certainties:{'stat:caEstimee':null} });
  assert.equal(entry.certainties['ded:feu'],true);
  const fields = [{scope:'stat',key:'caEstimee'}, {scope:'stat',key:'vitEstimee'}];
  assert.deepEqual(markObservations(entry,fields),{certainties:{'stat:caEstimee':true}});
  assert.deepEqual(markObservations(entry,fields),{certainties:{'stat:caEstimee':null}});
  assert.equal(editObservation(entry,'stat','caEstimee','').caEstimee,null);
  assert.equal(editObservation(entry,'relation','glace','resistances').relGuess.resistances[0],'glace');
  assert.deepEqual(editObservation(entry,'relation','glace','immunites').relGuess.resistances,[]);
  assert.deepEqual(editObservation(entry,'relation','glace','').relGuess.immunites,[]);
});

test('un écho reçu pendant une édition et un échec ancien ne rétablissent pas une hypothèse déjà corrigée', async () => {
  const calls = [], failures = [];
  const queue = createCarnetQueue(batch => new Promise((ok,fail) => calls.push({batch,ok,fail})), () => {}, e => failures.push(e));
  queue.add('ours',{caEstimee:10});
  queue.add('ours',{deductions:{cri:'Lourd'}});
  const first = queue.flush();
  assert.equal(calls.length,1);
  assert.deepEqual(queue.reconcile({ours:{notes:'Autre appareil'}}),{ours:{notes:'Autre appareil',caEstimee:10,deductions:{cri:'Lourd'}}});
  queue.add('ours',{caEstimee:16});
  const second = queue.flush();
  calls[1].ok(); await second;
  calls[0].fail('perte de réseau'); await first;
  assert.equal(queue.status(),'error');
  assert.equal(failures.length,1);
  const retry = queue.flush();
  assert.deepEqual(calls[2].batch,{ours:{deductions:{cri:'Lourd'}}});
  calls[2].ok(); await retry;
  assert.equal(queue.status(),'saved');
});

test('un écho du carnet ne rafraîchit que les espèces dont une valeur affichée a changé', () => {
  const base = { a:{pvActuel:40},b:{caEstimee:10},c:{vitEstimee:4} };
  const draft = { ...base,a:{pvActuel:40,notes:'Observe',certainties:{'stat:pvActuel':true}} };
  assert.deepEqual(changedEstimates(base,draft), { ids:new Set(),hp:false });
  assert.deepEqual(changedEstimates(base,{...draft,b:{caEstimee:8}}), { ids:new Set(['b']),hp:false });
  assert.deepEqual(changedEstimates(base,{ b:base.b }), { ids:new Set(['a','c']),hp:true });
});

test('carnet VTT : seuls les trois derniers jets de toucher publics comparables sur le même pion sont présentés', () => {
  const shot = { type:'attack', defenderTokenId:'t1', beastId:'garde', hitD20:8, hitTotal:12, hit:false };
  const secret = { ...shot, targetCA:993, newHp:997, hpMax:998, undo:{secret:true} };
  const skipped = [
    {gmOnly:true},{simulated:true},{_optimistic:true},{blocked:true},
    {hitD20:1},{hitD20:20},{hitD20:null},{actionUndone:true},{shieldBlocked:true},{isHeal:true},
    {autoHit:true},{isFumble:true},{isCrit:true},{techniques:[{}]},{typeArmorPen:20},{techniqueSplash:true},
    {shieldCancelled:true},{beastId:'ogre'},{defenderTokenId:'t2'},{hit:undefined},{caAdjustment:-1},
  ].map(patch => ({...secret,...patch}));
  const group = {type:'attack-multi', hitD20:11, hitTotal:15, targets:[
    {tokenId:'t2',beastId:'garde',hit:false},{tokenId:'t1',beastId:'garde',hit:true}]};
  const logs = [...skipped, group, secret, {...shot,hitTotal:11}, {...shot,hitTotal:5}];
  assert.deepEqual(observedRolls(logs,'t1','garde'),[
    { total:15,hit:true }, { total:12,hit:false }, { total:11,hit:false },
  ]);
  assert.deepEqual(observedRolls(logs,'t1','garde',-1),[{ total:12, hit:false }]);
  assert.deepEqual(observedRolls(logs,'t2','garde',4),[]);
});

test('carnet : comparer sans consulter la CA du MJ ni inscrire de certitude', () => {
  const miss = {hit:false,total:12}, hit = {hit:true,total:15};
  assert.equal(compareObservedRolls([]),'');
  assert.equal(compareObservedRolls([miss]),'CA possible : au moins 13');
  assert.equal(compareObservedRolls([hit]),'CA possible : au plus 15');
  assert.equal(compareObservedRolls([miss,hit],-2),'CA possible : de 13 à 15 · Base : de 15 à 17');
  assert.equal(compareObservedRolls([miss,hit,{hit:true,total:13}],2),'CA possible : 13 · Base : 11');
  assert.match(compareObservedRolls([hit,{hit:false,total:15}]),/contredisent/);
});

test('la table ne révèle ni les noms secrets ni les capacités d’une fiche cachée', () => {
  const c = { pvMax:12345, actions:[{id:'a',nom:'SECRET',effet:'SECRET'}],traits:[{nom:'SECRET'}],butins:[{nom:'SECRET'}] };
  const page = notebookContent(c,[],{});
  assert.match(page,/act_nom_a/);
  assert.match(page,/but_nom_/);
  assert.doesNotMatch(page,/SECRET|12345/);
  assert.doesNotMatch(notebookContent({...c,hidden:true},[],{}),/data-section="(?:powers|loot)"|SECRET|act_nom_a/);
});

const bestiary = read('features/bestiary.js');
function functions(...names) {
  return names.map(name => {
    const start = bestiary.indexOf('function ' + name + '(');
    assert.ok(start >= 0, name);
    return bestiary.slice(start, bestiary.indexOf('\n}', start) + 2);
  }).join('\n');
}

test('la vue joueur ne trouve ni les créatures masquées ni le butin du MJ, mais retrouve ses observations', () => {
  const STATE = { isAdmin:true };
  const STORE = { role:'player', tracker:{ b1:{ deductions:{ act_nom_idx_0:'Souffle',tr_nom_7:'Sort retiré' } } } };
  const context = { STATE, STORE, playerTerms, _norm:s => String(s || '').toLowerCase(),
    _searchIncludes:(text, word) => text.toLowerCase().includes(word.toLowerCase()) };
  const matches = runInNewContext(functions('_isAdminView', '_bstCanShow', '_beastSearchText',
    '_beastMatchesPrep', '_beastMatchesFilters') + '\n_beastMatchesFilters', context);
  const c = { id:'b1', nom:'Gardien', description:'Écailles', butins:[{ nom:'Rubis' }], actions:[{ nom:'Brouillard' }] };
  for (const isAdmin of [true, false]) {
    STATE.isAdmin = isAdmin;
    assert.equal(matches({ ...c, hidden:true }), false);
    assert.equal(matches(c, { search:'Rubis' }), false);
    assert.equal(matches(c, { search:'Brouillard' }), false);
    assert.equal(matches(c, { search:'Souffle' }), true);
    assert.equal(matches(c, { search:'Sort retiré' }), false);
    assert.equal(matches(c, { search:'Écailles' }), true);
  }
  STORE.role = 'mj';
  assert.equal(matches({ ...c, hidden:true }), false);
  STATE.isAdmin = true;
  assert.equal(matches({ ...c, hidden:true }, { search:'Rubis' }), true);
});

test('la préparation accepte une attaque naturelle ou une action, pas une créature sans PV', () => {
  const ready = runInNewContext(functions('_beastAlerts', '_beastHardAlerts', '_beastIsReady') +
    '\n_beastIsReady', { beastAttackRiderWarnings, attackDiceInput });
  const c = { nom:'Gardien', pvMax:10, ca:13 };
  assert.equal(ready(c), false);
  assert.equal(ready({ ...c, armesNaturelles:[{}] }), true);
  assert.equal(ready({ ...c, actions:[{}] }), true);
  assert.equal(ready({ ...c, actions:[{}], pvMax:0 }), false);
  const arme = { degats:'1d6', effets:[{ quand:'double' }] };
  assert.equal(ready({ ...c, armesNaturelles:[arme] }), false);
  assert.equal(ready({ ...c, armesNaturelles:[{ ...arme, degats:'2d6' }] }), true);
  assert.equal(ready({ ...c, armesNaturelles:[{ degats:'2d6 + 2d8' }] }), false);
});

test('le changement de carnet ignore les anciennes réponses et ne réabonne pas le catalogue', () => {
  const STATE = { isAdmin:true, user:{ uid:'mj' } };
  const STORE = { role:'mj', activeId:'secret', creatures:[{ id:'secret', hidden:true }] };
  const calls = [];
  let active;
  const context = {
    STATE, STORE, _bstTrackerRequest:0, _bstTrackerLoaded:false, _bstEditingSlot:null,
    _bstBulkSelected:new Set(), _bstBulkMode:false, _bstDrawer:null,
    _bstInvalidate:() => {}, _render:() => {}, _bstSyncRoute:() => {},
    unwatch(key) { assert.equal(key, 'bst-tracker'); active = null; },
    watchPageDoc(key, col, id, page, callback) {
      assert.deepEqual([key, col, page], ['bst-tracker', 'bestiary_tracker', 'bestiaire']);
      assert.equal(active, null);
      calls.push(id);
      active = callback;
    },
  };
  const ui = runInNewContext(functions('_isAdminView', '_bstCanShow', '_bstWatchTracker', '_bstSetRole', '_bstViewAs') +
    '\n({ role:_bstSetRole, view:_bstViewAs, watch:_bstWatchTracker })', context);
  ui.watch();
  assert.equal(calls.length, 0);
  ui.role('player');
  assert.equal(STORE.activeId, null);
  const own = active;
  ui.view('lea');
  const first = active;
  ui.view('lea');
  assert.equal(active, first);
  own({ data:{ b1:'ancienne vue' } });
  assert.equal(context._bstTrackerLoaded, false);
  first({ data:{ b1:'Léa' } });
  assert.equal(STORE.tracker.b1, 'Léa');
  ui.role('mj');
  assert.equal(active, null);
  ui.role('player');
  first({ data:{ b1:'retard' } });
  assert.equal(STORE.tracker.b1, undefined);
  active({ data:{ b1:'carnet MJ' } });
  assert.equal(STORE.tracker.b1, 'carnet MJ');
  assert.deepEqual(calls, ['mj', 'lea', 'mj']);
});

test('Bestiaire → VTT : attendre le bon pion, une seule fois et sans reprendre la main au MJ', () => {
  const script = read('features/vtt/vtt.js');
  const start = script.indexOf('function _resumeCreatureSheet(');
  const code = script.slice(start, script.indexOf('\n}',start) + 2);
  const seat = {tokenId:'n°5', beastId:'garde', scene:'tour', until:Date.now()+12000};
  const token = {pageId:seat.scene, beastId:seat.beastId};
  const ctx = {
    _tableReturn:seat, _sceneSnapshots:{}, STATE:{isAdmin:true},
    VS:{activePage:{id:'tour'},tokens:{'n°5':{data:token}},bestiary:{}},
    _vttSelectFromTray:(...args) => shown.push(args),
  };
  const shown = [];
  const resume = runInNewContext(code + '\n_resumeCreatureSheet',ctx);
  resume();
  ctx._sceneSnapshots.pawns = {};
  resume();
  assert.equal(shown.length,0);
  ctx.VS.bestiary.garde = {};
  resume(); resume();
  assert.deepEqual(shown,[['n°5','creature',seat]]);
  for (const change of [
    () => { ctx.VS.selected = 'pj'; },
    () => { token.pageId = 'cave'; },
    () => { token.beastId = 'troll'; },
    () => { ctx.STATE.isAdmin = false; },
    () => { ctx._tableReturn.until = Date.now()-1; },
    () => { delete ctx.VS.tokens['n°5']; },
  ]) {
    ctx._tableReturn = {...seat};
    ctx.VS.selected = null;
    ctx.STATE.isAdmin = true;
    Object.assign(token,{pageId:'tour',beastId:'garde'});
    change();
    resume();
    assert.equal(ctx._tableReturn,null);
    assert.equal(shown.length,1);
  }
});
