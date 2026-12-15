import test from 'node:test';
import assert from 'node:assert/strict';
import { carnetProgress, carnetSummary, carnetHasValue, carnetAttackRows, setCarnetDeduction } from '../assets/js/shared/bestiary-carnet.js';

const wolf = {
  id: 'wolf', ca: 12, vitesse: 9, pvMax: 0,
  traits: [{ nom: 'Meute' }],
  faiblesses: ['feu'],
};

test('le carnet ne compte que les trous réellement présents sur la créature', () => {
  // ca + vitesse (pv absent) + trait nom/desc + Particularités + 1 relation = 6
  assert.deepEqual(carnetProgress(wolf, undefined), { pct: 0, filled: 0, confirmed: 0, total: 6 });
});

test('stats, déductions, certitudes et relations estimées remplissent le carnet', () => {
  const entry = {
    caEstimee: 12, vitEstimee: 0,
    deductions: { tr_nom_0: 'Meute', tr_desc_0: '  ' },
    certainties: { 'stat:caEstimee': true },
    relGuess: { faiblesses: ['feu', 'froid'] },
  };
  assert.equal(carnetHasValue(entry, 'vitEstimee', 'stat'), false); // 0 = vide pour une stat
  assert.deepEqual(carnetProgress(wolf, entry), { pct: 50, filled: 3, confirmed: 1, total: 6 });
});

test('le bilan joueur cumule les créatures rencontrées et complètes', () => {
  const bat = { id: 'bat', ca: 10 };
  const summary = carnetSummary([wolf, bat], {
    bat: { caEstimee: 11 },
    wolf: { caEstimee: 12 },
  });
  assert.deepEqual(summary, { filled: 2, total: 8, confirmed: 0, met: 2, complete: 0, pct: 25 });
});

test('armes et actions du carnet conservent les mêmes clés dans le VTT, sans leurs informations privées', () => {
  const beast = { armesNaturelles:[{ id:'w',nom:'Secret' },{id:'w'}], actions:[{effet:'Secret'}] };
  const rows = carnetAttackRows(beast);
  assert.equal(rows.length,3);
  assert.deepEqual(rows[0].keys,['arme_nom_w','arme_toucher_w','arme_degats_w','arme_portee_w','arme_effet_w']);
  assert.equal(rows[1].keys[0],'arme_nom_idx_1');
  assert.equal(rows[2].keys[4],'act_effet_idx_0');
  assert.doesNotMatch(JSON.stringify(rows),/Secret/);
  assert.equal(beast.armesNaturelles[1].id,'w');
  const deductions = { arme_nom_w:'Coup', act_portee_idx_0:'3 cases', arme_effet_idx_1:'Pousse' };
  const progress = carnetProgress(beast,{deductions});
  assert.equal(progress.filled,3);
  assert.equal(progress.total,16);
});

test('la reprise d’une ancienne attaque ne décale pas sa ligne dans les carnets', () => {
  const old = { attaques:[{info:'Rumeur'},{nom:'Morsure', degats:'1d6+3'}] };
  const modern = { armesNaturelles:[{id:'idx_1',nom:'Morsure',degats:'1d6+3'}] };
  assert.deepEqual(carnetAttackRows(old),carnetAttackRows(modern));
  assert.equal(carnetProgress(old, {deductions:{arme_nom_idx_1:'Morsure'}}).filled,1);
});

test('corriger une observation invalide sa seule certitude et ne réécrit pas une valeur inchangée', () => {
  const entry = { deductions:{ arme_nom_w:'Morsure',arme_effet_w:'Pousse' },
    certainties:{'ded:arme_nom_w':true,'ded:arme_effet_w':true} };
  assert.equal(setCarnetDeduction(entry,'arme_nom_w',' Morsure '),false);
  assert.equal(setCarnetDeduction(entry,'arme_effet_w','Étourdit'),true);
  assert.deepEqual(entry.certainties,{'ded:arme_nom_w':true});
  assert.equal(setCarnetDeduction(entry,'arme_effet_w',' '),true);
  assert.deepEqual(entry.deductions,{arme_nom_w:'Morsure'});
});
