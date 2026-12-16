import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isRuneV2, recipeRunes, NEW_RUNES, RUNE_FAMILIES, RUNE_PATHS, pathRunes, runeRanks, runePathsFor,
  chooseRuneEffect, runeEffect, runeWeaveIssue, forgeSpell, runeManaLimit, weaveText, runeQuote,
} from '../assets/js/shared/rune-forge.js';
import { activeRuneCombos, spellActionMode } from '../assets/js/shared/spell-combos.js';
import { spellPlayChanges, spellPlayDiff, spellPlaySnapshot } from '../assets/js/shared/spell-validation.js';
import { setSpellSystemForTests, spellRuneQuote } from '../assets/js/shared/spell-system.js';
import { attackParts } from '../assets/js/shared/spell-attack.js';
import { healingParts } from '../assets/js/shared/spell-healing.js';
import { getProtectionRestoreMode, calcSpellTargets, calcSpellDuration, lightCarrierBonus, lightSpellRadius, sentinelProfile, invokedArmProfile } from '../assets/js/shared/spell-runes.js';
import { computeSheetLines } from '../assets/js/shared/spell-sheet-lines.js';

const make = (effect, extra = [], values = {}, options = {}) => forgeSpell(
  {nom:'Sort',noyauTypeId:'feu',...values},
  {effect,runes:[...pathRunes(effect),...extra],...options}
);
const quote = s => runeQuote(s,() => 2);

test('Toutes les voies possèdent une recette valide, un accès par chaque préfixe et un coût', () => {
  const keys = RUNE_FAMILIES.flatMap(([,ks]) => ks);
  assert.equal(new Set(keys).size,16);
  assert.equal(NEW_RUNES.length,5);
  for (const [id, path] of Object.entries(RUNE_PATHS)) {
    const s = make(id, [], {pm:4}, {condition:'poisoned',state:'poisoned'});
    assert.equal(isRuneV2(s),true);
    assert.equal(runeEffect(s),path);
    assert.ok(weaveText(s).includes(path.name));
    assert.equal(runeWeaveIssue(s),'',id);
    assert.ok(quote(s).total > 0);
    for (const r of Object.keys(path.ranks)) {
      assert.ok(keys.includes(r),r);
      assert.ok(runePathsFor([r]).some(p => p.id === id),id + ' / ' + r);
    }
    const reverse = [...recipeRunes(s)].reverse();
    assert.ok(runePathsFor(reverse).some(p => p.id === id && !p.missing.length),id);
    assert.deepEqual(forgeSpell(s,s.runeV2),s,id);
    if (path.native) {
      const off = {combos:{[path.native]:{enabled:false}}};
      assert.ok(activeRuneCombos(s).has(path.native),id);
      assert.ok(!activeRuneCombos(s,off).has(path.native),id);
      assert.ok(runeWeaveIssue(s,{matrices:off}),id);
    }
  }
  for (const key of keys) assert.ok(runePathsFor([key]).length,key);
});

test('Le choix de combinaison ne dépend ni de l’ordre des runes ni d’une étiquette offensive', () => {
  const ranks = ['Protection','Puissance','Affliction'];
  assert.equal(chooseRuneEffect(ranks),'');
  assert.equal(chooseRuneEffect(ranks,'drain'),'drain');
  assert.equal(chooseRuneEffect(ranks,'strike'),'');
  assert.deepEqual(runePathsFor(ranks).filter(p => !p.missing.length).map(p => p.id), ['drain','transfer','double']);
  for (const effect of ['drain','transfer','double']) {
    const s = make(effect,['Affliction'],{types:['defensif'],degats:'1d8+1'});
    assert.equal(s.afflictionMode,'laceration');
    assert.equal(attackParts(s,null).formula,'2d8+1');
    assert.deepEqual([...activeRuneCombos(s)],effect === 'double' ? [] : ['drain']);
  }
  const old = {runes:ranks,types:['offensif']};
  assert.deepEqual([...activeRuneCombos(old)],['regeneration']);
  assert.equal(isRuneV2(old),false);
  assert.equal(recipeRunes(old),ranks);
  assert.equal(runeWeaveIssue(old),'');
  assert.equal(isRuneV2({...old,runes:['Vitalité']}),false);
});

test('Les runes payées et celles projetées sur les formules ne se contaminent pas', () => {
  const heal = make('heal',['Vitalité','Écho']);
  assert.deepEqual(heal.runes,['Protection','Protection']);
  assert.equal(healingParts(heal,null).formula,'3d4');
  assert.deepEqual(runeRanks(recipeRunes(heal)),{Vitalité:2,Écho:1});
  assert.equal(make('move').ampMode,'deplacement');
  assert.equal(make('move').targetSelf,true);
  assert.equal(make('move',[],{deplacement:{mode:'push'}}).targetSelf,false);
  assert.equal(make('guard').protectionMode,'ca');
  assert.equal(make('resist').protectionMode,'reduction');
  assert.equal(calcSpellTargets(make('strike',['Dispersion','Dispersion'])),3);
  assert.equal(calcSpellDuration(make('regen')),4);
  assert.equal(spellActionMode(make('shield')),'reaction');
  assert.equal(spellActionMode(make('strike',['Déclenchement'])),'action_bonus');
  assert.equal(spellActionMode(make('rescue')),'action');
  assert.ok(!activeRuneCombos(make('strike',['Chance','Déclenchement'],{actionMode:'reaction'})).has('coup_chance'));
});

test('Le ciblage, le critique et le moment du lancer fonctionnent sans Puissance ni Vitalité', () => {
  for (let d=0; d<=3; d++) for (let a=0; a<=4; a++) for (let c=0; c<=3; c++) for (let b=0; b<=1; b++) {
    const runes = [...Array(d).fill('Dispersion'),...Array(a).fill('Amplification'),
      ...Array(c).fill('Chance'),...Array(b).fill('Déclenchement')];
    if (!runes.length || runes.length > 8) continue;
    const ready = runePathsFor(runes,null,runes.length).filter(p => !p.missing.length);
    for (const effect of [a ? 'area' : 'strike','heal']) {
      assert.ok(ready.some(p => p.id === effect),effect+' : '+runes);
      assert.equal(chooseRuneEffect(runes,effect),effect);
      const s = forgeSpell({noyauTypeId:'feu',degats:'1d8'}, {effect,runes});
      assert.equal(runeWeaveIssue(s,{limit:runes.length}),'');
      assert.deepEqual(s.runes,runes);
      assert.deepEqual(forgeSpell(s,s.runeV2),s);
      assert.equal(quote(s).base,2+2*runes.length);
      assert.equal(calcSpellTargets(s),1+d);
      assert.equal(spellActionMode(s),b ? 'action_bonus' : 'action');
      assert.equal(getProtectionRestoreMode(s),effect === 'heal' ? 'soin' : null);
      if (effect === 'heal') {
        assert.equal(healingParts(s,null).formula,'1d4');
        const lines = computeSheetLines({types:s.types,counts:runeRanks(runes),runeEffect:effect});
        assert.equal(lines.filter(l => l.id === 'soin').length,1);
      } else assert.equal(attackParts(s,null).formula,'1d8');
    }
  }
});

test('Les renforts sont facultatifs, mais un sort doit toujours comporter une rune utile', () => {
  for (const effect of ['strike','heal']) {
    for (const runes of [[],['Durée'],['Concentration']]) {
      assert.ok(runeWeaveIssue(forgeSpell({},{effect,runes})));
    }
  }
  assert.equal(chooseRuneEffect(['Dispersion']),'strike');
  assert.equal(chooseRuneEffect(['Amplification','Dispersion']),'area');
  assert.equal(chooseRuneEffect(['Amplification']),'area');
  assert.equal(chooseRuneEffect(['Dispersion','Amplification'],'strike'),'area');
  assert.equal(chooseRuneEffect(['Dispersion'],'area'),'strike');
  assert.equal(chooseRuneEffect(['Dispersion','Amplification'],'heal'),'heal');
  assert.equal(healingParts(make('heal',['Dispersion']),null).formula,'2d4');
  assert.equal(attackParts(make('strike',['Dispersion'],{degats:'1d8'}),null).formula,'2d8');
  for (const id of ['lacerate','reserve']) {
    const s = make(id,[],{degats:'1d8'});
    assert.ok(!s.runes.includes('Puissance'));
    assert.equal(attackParts(s,null).formula,'1d8');
  }
});

test('La validation MJ distingue deux effets de même coût et ignore le seul ordre des runes', () => {
  const s = make('drain');
  const snapshot = spellPlaySnapshot(s);
  assert.deepEqual(spellPlayChanges(snapshot,s),[]);
  assert.deepEqual(spellPlayChanges(s,make('transfer')),['Voie runique']);
  assert.deepEqual(spellPlayChanges(s,forgeSpell(s,{...s.runeV2,runes:[...recipeRunes(s)].reverse()})),[]);
  assert.match(spellPlayDiff(s,make('transfer'))[0].after,/Transfusion/);
  assert.deepEqual(spellPlayChanges(make('rescue'),make('rescue',[],{},{trigger:'critical'})),['Voie runique']);
});

test('Majoration : une pose supplémentaire ne double pas gratuitement les dégâts, les remises restent bornées', t => {
  t.after(() => setSpellSystemForTests({}));
  const single = make('strike'), double = make('strike',['Dispersion']);
  assert.equal(quote(single).total,4);
  assert.equal(quote(double).total,8);
  assert.equal(quote(make('strike',['Puissance'])).total,6);
  assert.equal(quote(make('area',['Puissance','Dispersion'])).total,14);
  assert.equal(quote(make('strike',['Dispersion'],{cooldownTurns:100})).total,7);
  // Lecture des recettes d’essai, jamais proposées à la création.
  assert.ok(!NEW_RUNES.some(r => r.key === 'Sacrifice'));
  assert.equal(quote(make('strike',['Sacrifice'])).resource,'pv');
  assert.equal(quote(make('strike',['Sacrifice'],{costResource:'none'})).total,5);
  assert.equal(quote(make('strike',['Dispersion'],{costResource:'none'})).total,0);
  assert.equal(quote(make('strike',['Dispersion'],{portee:100})).percent,80);
  const heal = make('heal',['Vitalité','Vitalité']);
  setSpellSystemForTests({tieredRunes:true,costTable:{Vitalité:{pm:3},Protection:{pm:40}}});
  assert.equal(spellRuneQuote(heal).total,13);
  assert.equal(spellRuneQuote(make('guard')).total,42);
});

test('Les états et paramètres impossibles sont refusés avant paiement', () => {
  assert.ok(runeWeaveIssue(make('strike',['Chance','Chance','Chance','Chance'])));
  assert.ok(runeWeaveIssue(make('strike',['Sacrifice','Sacrifice'])));
  assert.ok(runeWeaveIssue(make('strike',['Écho','Écho'])));
  assert.ok(runeWeaveIssue(make('light'),{light:false}));
  assert.ok(runeWeaveIssue(make('cleanse')));
  assert.ok(runeWeaveIssue(make('cleanse',[],{},{condition:'petrified'}),{stateCost:() => 2}));
  assert.ok(runeWeaveIssue(make('double'),{limit:1}));
  assert.ok(runeWeaveIssue(make('rescue',[],{},{trigger:'lost'})));
  assert.equal(runeWeaveIssue(make('rescue',[],{},{trigger:'lost',state:'poisoned'})),'');
  const mana = make('mana',[],{pm:4});
  assert.equal(mana.cooldownTurns,2);
  assert.equal(runeManaLimit(mana),3);
  assert.equal(runeManaLimit(mana,1),0);
  assert.ok(runeWeaveIssue({...mana,costResource:'none'}));
  assert.equal(runeManaLimit({runes:['Protection'],pm:3}),Infinity);
});

test('Invocation seule, double et renforcée : coûts du profil et de la sélection', () => {
  const simple = make('summon');
  const dual = make('summon',['Invocation']);
  assert.deepEqual(simple.invocation,{mode:'spirit',ids:[]});
  assert.equal(quote(simple).total,4);
  assert.equal(quote(dual).total,6);
  assert.equal(quote(make('summon',['Invocation','Chance'])).total,10);
  assert.equal(quote(make('summon',['Invocation','Invocation','Chance','Protection'])).total,20);
  assert.equal(quote(make('summon',['Chance'])).total,6);
  assert.ok(spellPlayChanges(simple,make('summon',[],{invocation:{mode:'all'}})).length);
  assert.deepEqual(spellPlayChanges(spellPlaySnapshot(simple),simple),[]);
  assert.equal(make('sentinel',[],{invocation:simple.invocation}).invocation,undefined);
});

test('Les bonus de portée changent une sentinelle ou une source lumineuse, jamais leur zone de pose', () => {
  const s = make('sentinel',['Protection','Puissance','Amplification','Amplification']);
  const st = sentinelProfile(s,1.5);
  assert.deepEqual([st.hp,st.ca,st.dmg,st.portee],[15,12,'2d4',4]);
  const light = make('light',['Amplification','Amplification']);
  assert.deepEqual([lightSpellRadius(light),lightCarrierBonus(light)],[7,4]);
  assert.equal(lightCarrierBonus({runes:light.runes}),2);
});

test('Arme invoquée : le sort équipe le lanceur et conserve la formule du MJ', () => {
  const s = make('conjure',['Puissance'],{portee:12});
  assert.equal(s.targetSelf,true);
  assert.equal(s.portee,0);
  assert.equal(invokedArmProfile(null,1).weaponDice,'2d8');
  const matrix = {weapon:'Flamme',degats:'2d6 +4',statToucher:'sagesse',statDegats:'intelligence',portee:3};
  const arm = invokedArmProfile(matrix,2);
  assert.deepEqual([arm.weaponDice,arm.weaponRange,arm.statToucher,arm.statDegats],['4d6 +4',3,'sagesse','intelligence']);
  assert.equal(matrix.degats,'2d6 +4');
});

test('Durée + Concentration exige un maintien après rupture, sauf sur un sort en réserve', () => {
  const matrices = {combos:{canalise_persistant:{enabled:false}}};
  const s = make('guard',['Durée','Concentration']);
  assert.ok(runeWeaveIssue(s,{matrices}));
  assert.deepEqual(runePathsFor(recipeRunes(s),matrices),[]);
  assert.equal(runeWeaveIssue(make('reserve',['Durée']),{matrices}),'');
  assert.equal(runeWeaveIssue(make('guard',['Concentration']),{matrices}),'');
  assert.equal(runeWeaveIssue(make('guard',['Durée']),{matrices}),'');
});

test('Catalogue V2 : chaque rang autorisé reste composable et augmente le coût à barème constant', () => {
  // Ordre canonique : une seule visite par combinaison, même en mélangeant les
  // modificateurs. Les états et la résolution du VTT sont testés séparément.
  for (const [effect,path] of Object.entries(RUNE_PATHS)) {
    const keys = Object.keys(path.ranks);
    const visit = (runes,first = 0,parentPrice = 0) => {
      const spell = forgeSpell({noyauTypeId:'feu',pm:8,portee:6,enchantMode:'etat'},
        {effect,runes,condition:'poisoned',state:'poisoned'});
      const price = quote(spell).total;
      const msg = effect+' · '+runes.join(' + ');
      assert.equal(runeWeaveIssue(spell,{limit:8}),'',msg);
      assert.ok(price > parentPrice,msg);
      assert.ok(runePathsFor(runes,null,8).some(r => r.id === effect && !r.missing.length),msg);
      if (runes.length === 8) return;
      const counts = runeRanks(runes);
      for (let i=first;i<keys.length;i++) {
        const name = keys[i];
        if ((counts[name] || 0) < path.ranks[name]) visit([...runes,name],i,price);
      }
    };
    visit(pathRunes(effect));
  }
});
