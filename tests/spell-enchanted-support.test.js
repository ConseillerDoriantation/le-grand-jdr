import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseRuneEffect, forgeSpell, pathRunes, recipeRunes, runeAddition, runeEffect,
  runePathsFor, runeQuote, runeRestoreLimit, runeTransferOnly, runeWeaveIssue,
} from '../assets/js/shared/rune-forge.js';
import { runeStateIssue, runeStateText } from '../assets/js/shared/rune-states.js';
import { prepareRuneUpgrade } from '../assets/js/shared/rune-upgrade.js';
import { calcSpellDuration, calcSpellTargets, getProtectionModes } from '../assets/js/shared/spell-runes.js';
import { healingParts } from '../assets/js/shared/spell-healing.js';

const swift = {id:'swift',effects:{movementBonus:2}};
const make = (effect, extra = [], fields = {}) => forgeSpell({
  pm:6, enchantMode:'etat', enchantEtatId:swift.id, enchantEtatIds:[swift.id], ...fields,
}, {effect,runes:[...pathRunes(effect),...extra]});

test('Soutien : chaque paire est disponible dans les deux sens et conserve son rôle', () => {
  for (const [effect,base,key,mode] of [
    ['healEnchant','heal','Vitalité','soin'],
    ['guardEnchant','guard','Protection','ca'],
    ['resistEnchant','resist','Protection','reduction'],
  ]) {
    const spell = make(effect);
    const keys = [key,'Enchantement'];
    assert.equal(chooseRuneEffect(keys,base),effect);
    assert.equal(chooseRuneEffect([key],effect),base);
    assert.equal(chooseRuneEffect(['Enchantement'],effect),'enchant');
    assert.ok(runePathsFor([...keys].reverse()).some(p => p.id === effect && !p.missing.length));
    assert.ok(runeAddition(make(base).runeV2,'Enchantement').includes(runeEffect(spell).name));
    assert.ok(runeAddition(make('enchant').runeV2,key).includes(runeEffect(spell).name));
    assert.equal(runeWeaveIssue(spell),'');
    assert.equal(spell.actionMode,'action');
    assert.deepEqual(spell.types,['defensif']);
    assert.deepEqual(getProtectionModes(spell),[mode]);
    assert.equal(runeQuote(spell,()=>5).total,10);
    const again = forgeSpell(spell,spell.runeV2);
    assert.deepEqual(again,spell);
    assert.equal(runeStateText(spell,swift),'+2 déplacement · 2 tours');
    assert.equal(runeStateText(spell,{effects:{attackBy:'adv'}}),'avantage aux attaques · 2 tours');
  }
});

test('Le soin est le même avec ou sans enchantement, même après projection et réouverture', () => {
  for (let rank=1;rank<=4;rank++) {
    const extra = Array(rank-1).fill('Vitalité');
    const mixed = make('healEnchant',extra);
    assert.equal(healingParts(mixed).formula,(rank+1)+'d4');
    assert.deepEqual(healingParts(mixed),healingParts(make('heal',extra)));
    assert.equal(recipeRunes(mixed).filter(r => r === 'Vitalité').length,rank);
    assert.equal(recipeRunes(mixed).includes('Protection'),false);
    assert.equal(runeWeaveIssue(mixed),'');
  }
  assert.equal(healingParts(make('healEnchant',[],{soin:'1d6+3'})).formula,'2d6+3');
});

test('Un soin enchanté en PV respecte le coût réellement payé et ne peut pas cibler le lanceur', () => {
  const fields = {costResource:'pv',targetSelf:true};
  const spell = make('healEnchant',[],fields);
  assert.equal(spell.targetSelf,false);
  assert.ok(runeTransferOnly(spell));
  assert.equal(runeRestoreLimit(spell,3),3);
  assert.equal(runeRestoreLimit(spell,0),0);
  assert.ok(runeWeaveIssue({...spell,pm:0}));
  assert.ok(runeWeaveIssue(make('healEnchant',['Dispersion'],fields)));
  assert.equal(runeRestoreLimit(make('healEnchant')),Infinity);
});

test('Le budget et les autorisations du MJ restent communs à tous les enchantements', () => {
  const other = {id:'autre',effects:{consumedByAttackAgainst:true}};
  const price = state => state === swift ? 2 : 1;
  for (const effect of ['healEnchant','guardEnchant','resistEnchant']) {
    const spell = make(effect,['Enchantement']);
    assert.equal(runeStateIssue(spell,[swift],price),'');
    assert.match(runeStateIssue(spell,[other],price),/inutilisées/);
    assert.match(runeStateIssue(spell,[swift,other],price),/manque/);
    assert.match(runeStateIssue(spell,[other,other],price),/différents/);
    assert.match(runeStateIssue(spell,[{...swift,spellUsage:{enchantment:false}}],price),/autorisé/);
    const issue = runeStateIssue(make(effect,['Durée']),[other],price);
    assert.equal(!!issue,effect === 'healEnchant');
  }
});

test('Conversion volontaire : le mode V1 et sa bénédiction survivent, sans toucher à la fiche', () => {
  for (const [protectionMode,effect] of [['soin','healEnchant'],['ca','guardEnchant'],['reduction','resistEnchant']]) {
    const old = {runes:['Protection','Enchantement'],protectionMode,enchantMode:'deplacement'};
    const copy = structuredClone(old);
    const {draft,warnings} = prepareRuneUpgrade(old);
    assert.deepEqual(old,copy);
    assert.deepEqual(warnings,[]);
    assert.equal(draft.runeV2.effect,effect);
    assert.deepEqual(draft.enchantEtatIds,['swift']);
    assert.deepEqual(getProtectionModes(draft),[protectionMode]);
  }
  assert.equal(prepareRuneUpgrade({runes:['Protection','Enchantement']}).draft.enchantEtatId,'empowered');
});

test('Les deux effets partagent au maximum deux cibles sans zone, concentration ou accélération', () => {
  for (const effect of ['healEnchant','guardEnchant','resistEnchant']) {
    const two = make(effect,['Dispersion','Durée']);
    assert.equal(calcSpellTargets(two),2);
    assert.equal(calcSpellDuration(two),4);
    assert.equal(runeStateText(two,swift),'+2 déplacement · 4 tours');
    assert.equal(runeWeaveIssue(two),'');
    assert.equal(runeQuote(two,()=>5).total,28);
    for (const key of ['Dispersion','Amplification','Concentration','Déclenchement','Puissance']) {
      assert.ok(runeWeaveIssue(make(effect,['Dispersion',key])),key);
    }
  }
});
