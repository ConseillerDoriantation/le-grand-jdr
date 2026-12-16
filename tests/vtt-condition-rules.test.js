import test from 'node:test';
import assert from 'node:assert/strict';

import {
  conditionConsumedByAttack,
  conditionDamageTakenBonus,
  conditionDamageBonusApplies,
  conditionDamageFormula,
  conditionDamageReductionApplies,
  conditionStatRollMode,
  savingThrowRollMode,
} from '../assets/js/features/vtt/vtt-condition-rules.js';
import { getArmorSetData } from '../assets/js/shared/equipment-utils.js';
import { LEGACY_EQUIPMENT_SLOTS, setEquipmentSlotsForTests } from '../assets/js/shared/equipment-slots.js';
import { setArmorSetSettingsForTests } from '../assets/js/shared/armor-set-settings.js';

const rageEffects = {
  dmgDealtBonus: '2',
  dmgDealtBonusByLevel: [
    { minLevel: 9, formula: '3' },
    { minLevel: 16, formula: '4' },
  ],
  dmgDealtWeaponOnly: true,
  dmgDealtMeleeOnly: true,
  dmgDealtRequiredStat: 'force',
  dmgReductionPct: 50,
  dmgReductionTypes: ['physique', 'contondant', 'perforant', 'tranchant'],
};

test('Rage fait progresser son bonus selon le niveau', () => {
  assert.equal(conditionDamageFormula(rageEffects, 1), '2');
  assert.equal(conditionDamageFormula(rageEffects, 8), '2');
  assert.equal(conditionDamageFormula(rageEffects, 9), '3');
  assert.equal(conditionDamageFormula(rageEffects, 15), '3');
  assert.equal(conditionDamageFormula(rageEffects, 16), '4');
  assert.equal(conditionDamageFormula(rageEffects, 20, '7'), '7');
});

test('Rage ne renforce que les attaques directes de mêlée utilisant la Force', () => {
  assert.equal(conditionDamageBonusApplies(rageEffects, {
    id: 'weapon', isMeleeAttack: true, portee: 3, dmgStatKeys: ['force'],
  }), true, 'une arme à allonge reste une attaque de mêlée');
  assert.equal(conditionDamageBonusApplies(rageEffects, {
    id: 'weapon', isMeleeAttack: true, dmgStatKeys: ['dexterite'],
  }), false);
  assert.equal(conditionDamageBonusApplies(rageEffects, {
    id: 'weapon', isMeleeAttack: false, dmgStatKeys: ['force'],
  }), false);
  assert.equal(conditionDamageBonusApplies(rageEffects, {
    id: 'spell_0', sortIdx: 0, isMeleeAttack: true, dmgStatKeys: ['force'],
  }), false);
});

test('Rage résiste aux dégâts physiques D&D mais pas aux dégâts élémentaires', () => {
  for (const type of ['physique', 'contondant', 'perforant', 'tranchant']) {
    assert.equal(conditionDamageReductionApplies(rageEffects, type), true);
  }
  assert.equal(conditionDamageReductionApplies(rageEffects, 'feu'), false);
  assert.equal(conditionDamageReductionApplies(rageEffects, 'psychique'), false);
});

test('Rage donne l’avantage aux tests et JS de Force sans ignorer un désavantage', () => {
  const rage = { lib: { effects: {
    checkAdvantageStats: ['force'],
    saveAdvantageStats: ['force'],
  } } };
  assert.equal(conditionStatRollMode([rage], 'force', 'check'), 'advantage');
  assert.equal(conditionStatRollMode([rage], 'force', 'save'), 'advantage');
  assert.equal(conditionStatRollMode([rage], 'dexterite', 'check'), '');
  assert.equal(conditionStatRollMode([
    rage,
    { lib: { effects: { checkDisadvantageStats: ['force'] } } },
  ], 'force', 'check'), 'normal');
});

test('les sauvegardes lisent le palier d’armure configuré, pas le nom de l’armure', () => {
  setEquipmentSlotsForTests(LEGACY_EQUIPMENT_SLOTS);
  setArmorSetSettingsForTests([{
    id: 'acier', type: 'Acier', enabled: true, tiers: [
      { pieces: 1, effects: [{ kind: 'roll', target: 'skill:Discrétion', mode: 'disadvantage' }] },
      { pieces: 2, effects: [{ kind: 'roll', target: 'stat:dexterite', mode: 'disadvantage' }] },
    ],
  }]);
  const first = { Torse: { nom: 'Plastron', typeArmure: 'Acier' } };
  const partial = getArmorSetData({ equipement: first });
  const active = getArmorSetData({ equipement: { ...first, Bottes: { nom: 'Grèves', typeArmure: 'Acier' } } });
  assert.equal(savingThrowRollMode([], 'dexterite', { armorSet: partial }), 'normal');
  assert.equal(savingThrowRollMode([], 'dexterite', { armorSet: active }), 'disadvantage');
  assert.equal(savingThrowRollMode([], 'force', { armorSet: active }), 'normal');
});

test('la maîtrise et les états compensent le désavantage d’armure sans empiler les modes', () => {
  const armorSet = { rollImpact: { statModes: { dexterite: 'disadvantage' } } };
  const advantage = { effects: { saveAdvantageStats: ['dexterite'] } };
  const disadvantage = { effects: { saveDisadvantageStats: ['dexterite'] } };
  assert.equal(savingThrowRollMode([], 'dexterite', { armorSet, resistance: { k: 'res' } }), 'normal');
  assert.equal(savingThrowRollMode([advantage], 'dexterite', { armorSet }), 'normal');
  assert.equal(savingThrowRollMode([advantage, disadvantage], 'dexterite', { armorSet }), 'normal');
  assert.equal(savingThrowRollMode([advantage], 'dexterite', { armorSet, resistance: { k: 'vul' } }), 'normal');
  assert.equal(savingThrowRollMode([disadvantage], 'dexterite', { armorSet }), 'disadvantage');
});

test('Invisible se dissipe après une attaque portée ou un coup reçu', () => {
  const invisible = { breakOnAttack: true, breakOnHit: true };
  assert.equal(conditionConsumedByAttack(invisible, { attacker: true }), true);
  assert.equal(conditionConsumedByAttack(invisible, { hit: true }), true);
  assert.equal(conditionConsumedByAttack(invisible, { hit: false }), false);
  assert.equal(conditionConsumedByAttack({ consumedByAttackAgainst: true }, { hit: true }), true,
    'les anciens états consommés au premier coup restent compatibles');
});

test('Marqué : le bonus est réservé au coup qui consomme la marque', () => {
  const effects = {consumedByAttackAgainst:true, dmgTakenBonus:'2d6'};
  assert.equal(conditionDamageTakenBonus(effects,{hit:true}),'2d6');
  assert.equal(conditionDamageTakenBonus(effects,{hit:false}),null);
  assert.equal(conditionDamageTakenBonus(effects,{hit:false,halfDmg:true}),null);
  assert.equal(conditionDamageTakenBonus(effects,{hit:true,isTechniqueSplash:true}),null);
  assert.equal(conditionDamageTakenBonus({dmgTakenBonus:'1d4'},{halfDmg:true}),'1d4');
});
