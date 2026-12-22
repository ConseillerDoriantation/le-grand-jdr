import test from 'node:test';
import assert from 'node:assert/strict';

import {
  bestConditionBonus,
  conditionConsumedByAttack,
  conditionDamageTakenBonus,
  conditionDamageBonusApplies,
  conditionDamageFormula,
  conditionDamageReductionApplies,
  resolveDamagePiece,
  conditionStatRollMode,
  savingThrowRollMode,
} from '../assets/js/features/vtt/vtt-condition-rules.js';
import { getArmorSetData } from '../assets/js/shared/equipment-utils.js';
import { LEGACY_EQUIPMENT_SLOTS, setEquipmentSlotsForTests } from '../assets/js/shared/equipment-slots.js';
import { setArmorSetSettingsForTests } from '../assets/js/shared/armor-set-settings.js';
import { mergeConditionLibrary } from '../assets/js/shared/conditions.js';

// Ne pas recopier une fausse Rage : c'est celle distribuée aux aventures qu'on joue.
const rage = {lib:mergeConditionLibrary().find(c => c.id === 'rage')};
const rageEffects = rage.lib.effects;

test('Rage fait progresser son bonus selon le niveau', () => {
  assert.equal(conditionDamageFormula(rageEffects, 1), '2');
  assert.equal(conditionDamageFormula(rageEffects, 8), '2');
  assert.equal(conditionDamageFormula(rageEffects, 9), '3');
  assert.equal(conditionDamageFormula(rageEffects, 15), '3');
  assert.equal(conditionDamageFormula(rageEffects, 16), '4');
  assert.equal(conditionDamageFormula(rageEffects, 20, '7'), '7');
});

test('Rage et Renforcé : un seul bonus admissible, indépendant de l’ordre de pose', () => {
  const melee = {id:'weapon_secondary',isMeleeAttack:true,dmgStatKeys:['force']};
  const first = {...rage,cond:{id:'rage'}};
  const second = {lib:mergeConditionLibrary().find(c => c.id === 'empowered'),
    cond:{id:'empowered',dmgDealtBonusFormula:'1d4 +2'}};
  for (const active of [[first,second],[second,first]]) {
    assert.equal(bestConditionBonus(active,16,melee).formula,'1d4 +2');
    assert.equal(bestConditionBonus(active,16,{...melee,isMeleeAttack:false}).formula,'1d4 +2');
    assert.equal(bestConditionBonus([first],16,melee).formula,'4');
    assert.equal(bestConditionBonus([first],16,{...melee,id:'beast_act_0',sortIdx:0}),null);
  }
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

test('Rage résiste aux dégâts physiques mais pas aux dégâts élémentaires', () => {
  for (const type of ['physique', 'contondant', 'perforant', 'tranchant']) {
    assert.equal(conditionDamageReductionApplies(rageEffects, type), true);
  }
  assert.equal(conditionDamageReductionApplies(rageEffects, 'feu'), false);
  assert.equal(conditionDamageReductionApplies(rageEffects, 'psychique'), false);
});

test('Rage donne l’avantage aux tests et JS de Force sans ignorer un désavantage', () => {
  assert.equal(rageEffects.attackBy, undefined);
  assert.equal(savingThrowRollMode([rage], 'force'), 'advantage');
  assert.equal(conditionStatRollMode([rage], 'force', 'check'), 'advantage');
  assert.equal(conditionStatRollMode([rage], 'force', 'save'), 'advantage');
  assert.equal(conditionStatRollMode([rage], 'dexterite', 'check'), '');
  assert.equal(conditionStatRollMode([
    rage,
    { lib: { effects: { checkDisadvantageStats: ['force'] } } },
  ], 'force', 'check'), 'normal');
});

test('Rage : une lame et son effet élémentaire sont résolus séparément, dans les deux sens', () => {
  const hit = (n,type) => resolveDamagePiece(n,type,null,[rage]);
  assert.equal(hit(10,'tranchant').dmgTotal + hit(6,'feu').dmgTotal,11);
  assert.equal(hit(10,'lumiere').dmgTotal + hit(6,'contondant').dmgTotal,13);
  assert.equal(hit(10,'feu').detail,null);
  assert.deepEqual(hit(11,'perforant').detail, {
    type:'reduction_pct', damageTypeId:'perforant', label:'Rage', icon:rage.lib.icon,
    pct:50, before:11, after:5, total:6,
  });
  assert.equal(hit(1,'physique').dmgTotal,1);
  assert.equal(hit(0,'physique').dmgTotal,0);
});

test('Rage : une seule résistance, priorité des immunités et absorptions, puis réduction plate', () => {
  const hit = (profile,formeRel,rd) => resolveDamagePiece(11,'physique',profile,[rage,rage],formeRel,rd);
  assert.equal(hit({resistances:['physique']}).dmgTotal,5);
  assert.equal(hit({resistances:['physique']}).detail,null);
  assert.equal(hit(null,'res').dmgTotal,5);
  assert.equal(hit(null,'',2).dmgTotal,3);
  assert.equal(hit({faiblesses:['physique']}).dmgTotal,11);
  assert.equal(hit({immunites:['physique']}).dmgTotal,0);
  assert.equal(hit({absorptions:['physique']}).dmgTotal,-11);
  const other = {lib:{label:'Rempart',effects:{dmgReductionPct:70}}};
  for (const active of [[other,rage],[rage,other]]) {
    assert.equal(resolveDamagePiece(10,'tranchant',null,active).dmgTotal,3);
    assert.equal(resolveDamagePiece(10,'tranchant',null,active).detail.label,'Rempart');
  }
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
