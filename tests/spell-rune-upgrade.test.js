import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareRuneUpgrade } from '../assets/js/shared/rune-upgrade.js';
import { spellPlayChanges } from '../assets/js/shared/spell-validation.js';

const old = (runes,overrides = {}) => ({id:'s',nom:'Souffle',noyauTypeId:'feu',runes,pm:5,
  types:['defensif'],effet:'Récit',consumable:{id:'3',qty:1},...overrides});

test('Passage V2 : la version originale reste intacte, le changement est soumis au MJ', () => {
  const source = old(['Protection','Protection'],{protectionMode:'soin',degatsStat:'sagesse'});
  const copy = structuredClone(source);
  const {draft} = prepareRuneUpgrade(source);
  assert.deepEqual(source,copy);
  assert.equal(draft.id,source.id);
  assert.equal(draft.degatsStat,'sagesse');
  assert.equal(draft.runeV2.effect,'heal');
  assert.deepEqual(draft.runeV2.runes,['Vitalité','Vitalité']);
  assert.deepEqual(draft.consumable,source.consumable);
  assert.ok(spellPlayChanges(source,draft).includes('Voie runique'));
  assert.equal(prepareRuneUpgrade(draft),null);
  assert.equal(prepareRuneUpgrade({...source,designMode:'classic'}),null);
});

test('La conversion reprend la fonction des runes, y compris les anciens noms', () => {
  for (const [effect,runes,fields] of [
    ['move',['Amplification'],{ampMode:'deplacement',deplacement:{mode:'push'}}],
    ['regen',['Protection','Affliction'],{}],
    ['shield',['Protection','Réaction'],{}],
    ['drain',['Protection','Puissance'],{types:['offensif']}],
    ['resist',['Protection'],{protectionMode:'reduction'}],
    ['lacerate',['Puissance','Lacération'],{types:['offensif']}],
    ['weaken',['Affliction'],{afflictionMode:'etat',afflictionEtatId:'marked'}],
    ['enchant',['Enchantement'],{enchantMode:'dmg'}],
    ['strike',['Puissance','Action Bonus'],{types:['offensif']}],
  ]) {
    const {draft} = prepareRuneUpgrade(old(runes,fields));
    assert.equal(draft.runeV2.effect,effect);
    if (effect === 'weaken') assert.equal(draft.afflictionEtatId,'marked');
    if (effect === 'enchant') assert.equal(draft.enchantEtatId,'empowered');
    if (effect === 'move') assert.equal(draft.deplacement.mode,'push');
    if (effect === 'strike') assert.equal(draft.actionMode,'action_bonus');
  }
});

test('Passage V2 : les anciens ciblages ne changent ni de fonction ni de nombre de runes', () => {
  for (const runes of [['Dispersion'],['Amplification'],['Dispersion','Amplification'],['Chance'],['Déclenchement']]) {
    for (const type of ['defensif','offensif']) {
      const {draft,warnings} = prepareRuneUpgrade(old(runes,{types:[type]}));
      assert.deepEqual(warnings,[]);
      assert.equal(draft.runeV2.effect,type === 'defensif' ? 'heal' : runes.includes('Amplification') ? 'area' : 'strike');
      assert.deepEqual(draft.runeV2.runes,runes);
    }
  }
});

test('Une composition mixte ne perd pas silencieusement une partie de ses effets', () => {
  const {draft,warnings} = prepareRuneUpgrade(old(['Protection','Protection'],{protectionModes:['ca','soin']}));
  assert.equal(draft.runeV2.effect,'');
  assert.ok(warnings.length);
});
