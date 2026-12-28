import test from 'node:test';
import assert from 'node:assert/strict';
import { levelSummary, levelSummaryHtml, prepareLevelGain } from '../assets/js/features/characters/level-summary.js';
import { getPrimaryWeaponSlotId } from '../assets/js/shared/equipment-slots.js';
import { setCharacterRulesForTests } from '../assets/js/shared/character-rules.js';
import { levelPointBudget } from '../assets/js/shared/char-stats.js';

const character=()=>({id:'hero',niveau:'3',stats:{constitution:16,intelligence:14},statsLevelUps:{constitution:1},
  capacites:[{nom:'Ancien',minLevel:2},{nom:'Riposte <vive>',minLevel:'4'},{nom:'Mémoire',minLevel:7}]});

test('Les gains suivent les formules de la campagne, les maxima ne touchent pas aux réserves actuelles',()=>{
  setCharacterRulesForTests({formulas:{pv:'10 + level * 3',pm:'12',ca:'10 + level',deck:'1 + level',speed:'6'}});
  try {
    const c=Object.freeze({...character(),pvActuel:2});
    const result=levelSummary(c);
    assert.deepEqual(result.changes,[
      {label:'PV max',before:19,after:22},{label:'Deck',before:4,after:5},{label:'CA',before:13,after:14}]);
    assert.deepEqual(result.talents,['Riposte <vive>']);
    assert.equal(result.points,1);
    assert.equal(c.pvActuel,2);
    assert.deepEqual(levelPointBudget(c),{earned:2,spent:1,remaining:1});
  } finally { setCharacterRulesForTests(null); }
});

test('Techniques : uniquement armes portées, sans confondre spécialité ou prérequis de maîtrise',()=>{
  const c=character();
  const formats=[{id:'pike',label:'Lance',techniques:[
    {id:'a',label:'Fente',minLevel:4,attackModifier:1},
    {id:'b',label:'Vrille',minLevel:4,specialty:true,extraDamageFlat:2},
    {id:'c',label:'Balayage',minMastery:5,minLevel:4,specialty:true,extraDamageFlat:2},
  ]}];
  assert.deepEqual(levelSummary(c,formats).techniques,[]);
  c.equipement={[getPrimaryWeaponSlotId()]:{formatId:'pike',nom:'Pique',degats:'1d10'}};
  const summary=levelSummary(c,formats);
  assert.deepEqual(summary.techniques,['Fente']);
  assert.deepEqual(summary.choices,['Vrille']);
});

test('Bilan confirmé seulement après enregistrement, isolé par compte, aventure et fiche',()=>{
  const state={adventure:{id:'camp'},user:{uid:'player'}};
  const c=character(), after={...c,niveau:4};
  const confirm=prepareLevelGain(c,[],state);
  const html=(row=after,who=state)=>levelSummaryHtml(row,[],who);
  assert.match(html(),/Au niveau 5/);
  assert.doesNotMatch(html(),/4 atteint/);
  confirm();
  assert.match(html(),/Niveau 4 atteint/);
  assert.match(html(),/Riposte &lt;vive&gt;/);
  assert.doesNotMatch(html(),/sheetLevelPoints/);
  assert.match(levelSummaryHtml(after,[],state,{allocate:true}),/Répartir 2 points/);
  assert.doesNotMatch(html({...after,id:'other'}),/4 atteint/);
  assert.doesNotMatch(html(after,{...state,user:{uid:'other'}}),/4 atteint/);
  assert.doesNotMatch(html(after,{...state,adventure:{id:'other'}}),/4 atteint/);
});

test('Un saut manuel regroupe les paliers traversés et une baisse efface le précédent bilan',()=>{
  const c=character(), after={...c,niveau:7};
  const state={adventure:{id:'autre'},user:{uid:'player'}};
  const recap=levelSummary(c,[],7);
  assert.equal(recap.points,4);
  assert.deepEqual(recap.talents,['Riposte <vive>','Mémoire']);
  prepareLevelGain(c,[],state,7)();
  assert.match(levelSummaryHtml(after,[],state),/Niveau 7 atteint/);
  prepareLevelGain(after,[],state,3)();
  assert.doesNotMatch(levelSummaryHtml(after,[],state),/Niveau 7 atteint/);
});
