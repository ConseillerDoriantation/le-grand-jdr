import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseRuneEffect, forgeSpell, LEGACY_RUNES, pathRunes, RUNE_FAMILIES, RUNE_PATHS, runePathsFor, runeWeaveIssue, validRuneStep,
  runeRestoreLimit, runeTransferOnly, runeAddition, runeResourceIssue,
} from '../assets/js/shared/rune-forge.js';
import {
  runeStateIssue, enchantRanks, enchantCritical, runeConditionDuration, runeStateText, runeStateNote, runeConditionRank,
  canManipulateCondition, canWatchCondition, transferredTurns,
} from '../assets/js/shared/rune-states.js';
import { runeStep, RUNE_META } from '../assets/js/features/characters/spell-composition.js';

const make = (effect, extra = [], fields = {}) => forgeSpell({pm:6, ...fields}, { effect, runes:[...pathRunes(effect),...extra] });

test('Modifier la magie ne la remplace pas par un soin ; la transformation en piège est annoncée', () => {
  const magic = make('mana').runeV2;
  for (const key of ['Dispersion','Amplification','Chance']) assert.deepEqual(runeAddition(magic,key),[]);
  assert.equal(runeAddition(magic,'Vitalité'),null);
  assert.deepEqual(runeAddition(make('strike').runeV2,'Ancrage'),['Piège runique']);
  assert.deepEqual(runeAddition(make('mana',Array(4).fill('Vitalité')).runeV2,'Vitalité'),[]);
});

test('Les rangs de Vitalité restent calculés même après réouverture d’une régénération', () => {
  const first = make('regen');
  assert.equal(first.regenerationFormula,'1d4+1');
  const w = first.runeV2;
  const improved = forgeSpell(first,{...w,runes:[...w.runes,'Vitalité']});
  assert.equal(improved.regenerationFormula,'1d4+2');
  const old = forgeSpell({...first,regenerationFormula:'3d6'},{...w,balance:undefined});
  assert.equal(old.regenerationFormula,'3d6');
});

test('Le déclenchement d’une ancre est compris ; une condition restrictive ne coûte aucune rune', () => {
  for (const [effect,trigger] of [['trap','leave'],['sanctuary','leave'],['recall','start'],['portal','critical']]) {
    const runes = pathRunes(effect);
    const spell = forgeSpell({pm:6},{effect,runes,trigger,gate:'quarter'});
    assert.equal(spell.runeV2.gate,'quarter');
    assert.equal(spell.runeV2.trigger,trigger);
    assert.ok(!runes.includes('Déclenchement'));
    assert.equal(runeWeaveIssue(spell),'');
    assert.ok(!runePathsFor([...runes,'Déclenchement']).some(p => p.id===effect));
    const legacy = forgeSpell({pm:8},{version:2,effect,runes:[...runes,'Déclenchement'],trigger,gate:'quarter'});
    assert.equal(legacy.runeV2.trigger,trigger);
    assert.equal(runeWeaveIssue(legacy),'');
  }
  assert.equal(chooseRuneEffect([...pathRunes('sanctuary'),'Déclenchement']),'bloom');
});

test('Chaque rune de départ a une voie complète et tout prérequis est payé', () => {
  const keys = RUNE_FAMILIES.flatMap(([,family]) => family);
  const primary = keys.filter(key => !['Durée','Concentration'].includes(key));
  for (const key of keys) {
    assert.equal(validRuneStep([key],{light:false}),primary.includes(key),key);
    if (primary.includes(key)) assert.ok(chooseRuneEffect([key]));
  }
  assert.ok(validRuneStep(['Concentration'],{light:true}));
  assert.ok(!validRuneStep(['Durée','Durée']));
  for (const [id,path] of Object.entries(RUNE_PATHS)) {
    const runes = pathRunes(id);
    assert.ok(validRuneStep(runes));
    for (const key of Object.keys(path.needs)) {
      const fewer = [...runes];
      fewer.splice(fewer.indexOf(key),1);
      assert.ok(!runePathsFor(fewer).some(p => p.id===id && !p.missing.length),id);
    }
  }
});

test('Sacrifice et Écho sont absents des nouvelles recettes, pas des anciennes fiches', () => {
  for (const key of LEGACY_RUNES) {
    assert.ok(!RUNE_META.some(r => r.nom === key));
    assert.deepEqual(runePathsFor(['Puissance',key]),[]);
    assert.equal(runeStep({},[],key,1),null);
    assert.match(runeWeaveIssue(make('strike',[key])),/ancienne combinaison/);
    const old = forgeSpell({pm:6},{version:2,effect:'strike',runes:['Puissance',key]});
    assert.equal(runeWeaveIssue(old),'');
    assert.equal(chooseRuneEffect(old.runeV2.runes,'strike'),'strike');
    assert.deepEqual(runeStep({[key]:1},[],key,-1).counts,{});
    assert.ok(runeWeaveIssue(forgeSpell(old,{...old.runeV2,runes:['Puissance',key,key]})));
  }
});

test('Le don utilise le coût réel et ne génère pas de ressources en boucle', () => {
  const gift = make('heal',[],{targetSelf:true,costResource:'pv'});
  assert.equal(gift.targetSelf,false);
  assert.equal(runeTransferOnly(gift),true);
  assert.equal(runeRestoreLimit(gift,3),3);
  assert.match(runeWeaveIssue({...gift,pm:0}),/1 PV/);
  const mana = make('mana',[],{targetSelf:true});
  assert.equal(mana.targetSelf,false);
  assert.equal(runeTransferOnly(mana),true);
  assert.equal(runeRestoreLimit(mana,3),2);
  assert.match(runeWeaveIssue({...mana,pm:1}),/coût réel/);
  for (const effect of ['drain','transfer']) {
    assert.equal(runeRestoreLimit(make(effect,[],{costResource:'pv'}),3),3);
  }
  for (const s of [make('mana'),make('heal',['Dispersion']),make('heal',['Amplification']),
    make('regen'),make('rescue'),make('sanctuary'),make('bloom')]) {
    assert.ok(runeResourceIssue(s.runeV2,'pv'),s.runeV2.effect);
    assert.equal(runeResourceIssue(s.runeV2,'pm'),'');
  }
  assert.equal(runeRestoreLimit(make('heal')),Infinity);
  assert.equal(runeTransferOnly(make('heal')),false);
  delete gift.runeV2.balance;
  assert.equal(runeRestoreLimit(gift),Infinity);
  assert.equal(runeTransferOnly(gift),false);
});

test('Dissipation suit exactement le rang de l’état ; le DD du renvoi peut augmenter', () => {
  const clean = make('cleanse').runeV2;
  const high = runeConditionRank(clean,2);
  assert.deepEqual(high,['Altération','Altération']);
  assert.deepEqual(runeConditionRank({...clean,runes:high},1),clean.runes);
  const back = make('returnState',['Altération','Altération']).runeV2;
  assert.deepEqual(runeConditionRank(back,1),back.runes);
  assert.deepEqual(runeConditionRank(make('spread').runeV2,2),['Altération','Déclenchement','Affliction','Affliction']);
  assert.ok(runeStateIssue(make('cleanse',['Altération']),[{}],()=>1));
});

test('Un état consommé au premier coup et le contrôle total ne se prolongent pas', () => {
  const s = make('weaken',['Durée','Durée']);
  for (const [effects,turns] of [[{cantAct:true},1],[{consumedByAttackAgainst:true},null]]) {
    assert.equal(runeConditionDuration(s.runeV2,{effects}),turns);
    assert.ok(runeStateIssue(s,[{effects}],()=>1));
  }
  assert.equal(runeConditionDuration(s.runeV2,{defaultDuration:3}),7);
  assert.equal(runeStateIssue(s,[{effects:{}}],()=>1),'');
});

test('Enchantement : effets des états de l’aventure et budget de chaque rang', () => {
  const lucky = {id:'pas-un-id-standard',effects:{critRangeBonus:1}};
  const fast = {id:'vif',effects:{movementBonus:2}};
  const strong = {id:'redoutable',effects:{dmgDealtBonus:'1d4'}};
  const fixed = {id:'rage',effects:{dmgDealtBonus:'2',dmgDealtBonusScalesWithPower:false}};
  const s = make('enchant',['Enchantement','Chance','Amplification']);
  assert.equal(runeStateIssue(s,[lucky,fast],()=>1),'');
  assert.match(runeStateText(s,lucky),/−2/);
  assert.match(runeStateText(s,fast),/\+3 déplacement/);
  assert.equal(runeStateNote(s,{...lucky,desc:'−1 par rune'}),runeStateText(s,lucky));
  assert.match(runeStateNote(s,{...fixed,desc:'Mêlée uniquement'}),/Mêlée uniquement/);
  assert.match(runeStateText(s,{effects:{rangeBonus:-3}}),/^-2 portée/);
  assert.equal(enchantCritical(lucky.effects,0),1);
  assert.equal(enchantCritical(lucky.effects,3),3);
  assert.deepEqual(enchantRanks([fast,strong,lucky]),{Puissance:4,Amplification:3,Chance:2});
  assert.equal(enchantRanks([fixed]).Puissance,0);
  assert.equal(enchantRanks([strong],{enchantStateDmgFormula:'1d6'}).Puissance,0);
  assert.match(runeStateIssue(s,[lucky,lucky],()=>1),/différents/);
  assert.match(runeStateIssue(s,[lucky],()=>1),/inutilisées/);
  assert.match(runeStateIssue(s,[strong,fast],()=>1),/Chance/);
  assert.match(runeStateIssue(s,[lucky,strong],()=>1),/Amplification/);
});

test('Pas de renvoi sous silence ni d’allongement du contrôle par contagion', () => {
  for (const effects of [{cantAct:true},{cantCastSpells:true}]) {
    const state = {id:'custom',effects,defaultDuration:1};
    assert.equal(canManipulateCondition(state,'returnState'),false);
    assert.equal(canManipulateCondition(state,'cleanse'),true);
    assert.equal(transferredTurns(state,9),1);
  }
  assert.equal(transferredTurns({defaultDuration:3},5),2);
  assert.equal(transferredTurns({defaultDuration:3},1),1);
});

test('Le déclencheur doit laisser la réaction possible pour son acteur, pas forcément pour le porteur', () => {
  const mute = {id:'custom', effects:{cantCastSpells:true}};
  assert.equal(canWatchCondition({effect:'recall',trigger:'gained'},mute),false);
  assert.equal(canWatchCondition({effect:'recall',trigger:'lost'},mute),true);
  assert.equal(canWatchCondition({effect:'portal',trigger:'allyHurt',gate:'state'},mute),false);
  assert.equal(canWatchCondition({effect:'rescue',trigger:'gained'},mute),true);
  assert.equal(canWatchCondition({effect:'rescue',trigger:'gained'},mute,true),false);
  assert.equal(canWatchCondition({effect:'rescue',trigger:'lost'},mute,true),true);
});
