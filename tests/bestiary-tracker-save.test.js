import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (path) => readFileSync(new URL(`../assets/js/${path}`, import.meta.url), 'utf8');

// saveDoc = setDoc(..., { merge: true }) : une clé supprimée localement (estimation
// effacée, « Effacer mes notes ») restait dans Firestore et revenait à l'écho.
test('le carnet du bestiaire remplace son doc une fois lu, et fusionne avant', () => {
  const bestiary = read('features/bestiary.js');
  assert.match(bestiary, /const write = _bstTrackerLoaded \? replaceDoc : saveDoc;\s*try \{ await write\('bestiary_tracker', uid, \{ data: STORE\.tracker \}\); \}/);
  assert.match(bestiary, /STORE\.tracker = doc\?\.data \|\| \{\};\s*_bstTrackerLoaded = true;/);
  assert.match(bestiary, /STORE\.tracker = \{\};\s*_bstTrackerLoaded = false;/);
  assert.doesNotMatch(bestiary, /tryDoc\('bestiary_tracker'/);
});

test('le VTT écrit le même carnet avec la même règle', () => {
  const vtt = read('features/vtt/vtt.js');
  assert.match(vtt, /const write = _bstTrackerLoaded \? replaceDoc : saveDoc;\s*try \{ await write\('bestiary_tracker', uid, \{ data: VS\.bstTracker \}\); \}/);
  assert.match(vtt, /VS\.bstTracker = snap\.exists\(\) \? \(snap\.data\(\)\.data \|\| \{\}\) : \{\};\s*_bstTrackerLoaded = true;/);
  assert.match(vtt, /VS\.bstTracker = \{\};\s*_bstTrackerLoaded = false;/);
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
  const STORE = { role:'player', tracker:{ b1:{ deductions:{ atk_nom_0:'Souffle' } } } };
  const context = { STATE, STORE, _norm:s => String(s || '').toLowerCase(),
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
    assert.equal(matches(c, { search:'Écailles' }), true);
  }
  STORE.role = 'mj';
  assert.equal(matches({ ...c, hidden:true }), false);
  STATE.isAdmin = true;
  assert.equal(matches({ ...c, hidden:true }, { search:'Rubis' }), true);
});

test('la préparation accepte une attaque naturelle ou une action, pas une créature sans PV', () => {
  const ready = runInNewContext(functions('_beastAlerts', '_beastHardAlerts', '_beastIsReady') +
    '\n_beastIsReady', { beastAttackRiderWarnings:() => [] });
  const c = { nom:'Gardien', pvMax:10, ca:13 };
  assert.equal(ready(c), false);
  assert.equal(ready({ ...c, armesNaturelles:[{}] }), true);
  assert.equal(ready({ ...c, actions:[{}] }), true);
  assert.equal(ready({ ...c, actions:[{}], pvMax:0 }), false);
});

test('le changement de carnet ignore les anciennes réponses et ne réabonne pas le catalogue', () => {
  const STATE = { isAdmin:true, user:{ uid:'mj' } };
  const STORE = { role:'mj', activeId:'secret', creatures:[{ id:'secret', hidden:true }] };
  const calls = [];
  let active;
  const context = {
    STATE, STORE, _bstTrackerRequest:0, _bstTrackerLoaded:false, _bstEditingSlot:null,
    _bstBulkSelected:new Set(), _bstBulkMode:false, _bstDrawer:null,
    _render:() => {}, _bstSyncRoute:() => {},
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
