import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  creatureScore, creatureSpellStats,
  attackDiceInput,
  attackDamageLabel,
  spellWeapon,
  naturalWeaponCombatContext,
  naturalWeaponDamageFormula,
} from '../assets/js/shared/bestiary-combat.js';
test('créature : un même score pour le bestiaire, le jet, les sorts et la sauvegarde', () => {
  const beast = { force:'18', constitution:0, intelligence:null, stats:{force:12, dexterite:' 16 ', intelligence:14} };
  assert.equal(creatureScore(beast,'force'),18);
  assert.equal(creatureScore(beast,'dexterite'),16);
  assert.equal(creatureScore(beast,'intelligence'),null, 'un champ vidé ne reprend pas une ancienne valeur');
  assert.equal(creatureScore(beast,'none'),null);
  for (const bad of [false,'',null,'14 + 2','9.5',-2,[],{}]) assert.equal(creatureScore({force:bad},'force'),null);
  assert.deepEqual(creatureSpellStats(beast), { force:18,dexterite:16,constitution:0,intelligence:10,sagesse:10,charisme:10 });
});

test('saisie des dégâts : même formule pour le simulateur et pour le VTT', () => {
  for (const [value,result] of [['', ''], [0,'0'], [12,'12'], [' 2D6 + 1 ', '2d6+1'], ['d8', '1d8'], ['3d10-2','3d10-2'], ['30d6','30d6']]) {
    assert.equal(attackDiceInput(value), result);
  }
  for (const bad of ['2d', '2d4+', '2d8+1d4', '2d0', '0d10', '31d6', '-3', '2d6-1+3', '3d1.5', '20d9999999999999999']) {
    assert.equal(attackDiceInput(bad), null, bad);
  }
});

test('le résultat des dégâts regroupe les bonus sans modifier la valeur des dés', () => {
  assert.equal(attackDamageLabel('1d8+1', 2),'1d8+3');
  assert.equal(attackDamageLabel('2d6 + 2', -2),'2d6');
  assert.equal(attackDamageLabel('1d10-3', 1),'1d10-2');
  assert.equal(attackDamageLabel('6', 3),'9');
  assert.equal(attackDamageLabel('', 3),'0');
  assert.equal(attackDamageLabel('d4+1d6', 2),'Formule à corriger');
});

test('l’attaque de référence des sorts ne déplace aucune ligne et retombe sur la première si elle disparaît', () => {
  const list = [{nom:'Griffes'},{nom:'Souffle',referenceSort:true}];
  assert.equal(spellWeapon(list),list[1]);
  assert.equal(list[0].nom,'Griffes');
  list.pop();
  assert.equal(spellWeapon(list),list[0]);
  assert.equal(spellWeapon([]),null);
  assert.equal(spellWeapon(null),null);
});

test('une arme naturelle conserve son bonus fixe de dégâts', () => {
  assert.equal(naturalWeaponDamageFormula({ degats: '2d6', degatsFlat: 4 }), '2d6 +4');
  assert.equal(naturalWeaponDamageFormula({ degats: '2d6+4', degatsFlat: 4 }), '2d6+4');
});

test('le toucher total de l’arme naturelle ne retombe pas sur le +5 du token', () => {
  const ctx = naturalWeaponCombatContext({
    degats: '2d6',
    degatsStat: 'force',
    toucherStat: 'none',
    toucherFlat: 10,
  }, () => 5);

  assert.equal(ctx.touchStatMod, 0);
  assert.equal(ctx.touchFlat, 10);
  assert.equal(ctx.touchTotal, 10);
});
