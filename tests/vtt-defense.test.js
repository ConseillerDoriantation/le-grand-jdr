import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogArmorShift, defenseCaption, estimatedAttackDefense, tokenDefense } from '../assets/js/features/vtt/vtt-defense.js';
import { tokenActiveEffects } from '../assets/js/features/vtt/vtt-token-visual.js';
import { summarizeTokenEffects } from '../assets/js/shared/token-effects-summary.js';

test('CA : moins deux sur un pion, pas sur les autres exemplaires ni le carnet', () => {
  const pion = { buffs: [{ type:'ca', bonus:'-2', manual:true }] };
  const tracked = tokenDefense(pion, 16, 0, 3, true, '15');
  assert.equal(tracked.caBadge, '13');
  assert.equal(tracked.realDefense, 14);
  assert.equal(defenseCaption(tracked), '15 − 2 = 13');
  assert.equal(tokenDefense(pion, 16, 0, 3, false).caBadge, '14');
  assert.equal(tokenDefense({}, 16, 0, 3, true, '15').caBadge, '15');
  assert.equal(tokenDefense({defense:'14'}, 16, 0, 3, true, '15').caBadge, '13');
  const [effect] = tokenActiveEffects(pion);
  assert.equal(effect.label, 'CA −2');
  assert.equal(effect.tone, 'negative');
  assert.deepEqual(summarizeTokenEffects([],pion.buffs), [{label:'CA −2', tone:'negative'}]);
});

test('CA : une base inconnue ne donne jamais la vraie CA, zéro reste une valeur valable', () => {
  for (const estimate of [undefined,null,'','?','invalide','15?','12.5',false]) {
    const view = tokenDefense({defense:15},17,0,1,true,estimate);
    assert.equal(view.caReference, null);
    assert.equal(view.caBadge, '?');
    assert.equal(view.displayDefense, null);
    assert.equal(defenseCaption(view),'? − 2');
    assert.equal(estimatedAttackDefense(estimate,view,[],20),'?');
  }
  assert.equal(tokenDefense({defense:15},17,0,1,true,2).caBadge,'0');
  assert.equal(estimatedAttackDefense('0',{},[],0),0);
});

test('CA : une modification de base, un trait et deux effets ne comptent chacun qu’une fois', () => {
  const pion = { defense:'14', buffs:[{type:'ca',bonus:'4',expiresAtRound:5},{type:'ca',bonus:-2},{type:'move_bonus',bonus:3}] };
  const tracked = tokenDefense(pion,16,1,5,true,15);
  assert.equal(tracked.caBadge,'16');
  assert.equal(tracked.realDefense,17);
  assert.equal(defenseCaption(tracked),'15 + 1 = 16');
  const next = tokenDefense(pion,16,1,6,true,15);
  assert.equal(next.caBadge,'12');
  assert.equal(next.realDefense,13);
  assert.deepEqual(summarizeTokenEffects([], [{type:'ca',bonus:2},{type:'ca',bonus:-2}]), []);
});

test('fiche corrigée pendant la rencontre : écart signé et défense forcée stable', () => {
  const beast = {caOrigin:16, ca:13};
  const resolve = (token, hide = true) => tokenDefense(token, beast.ca, 0, 3, hide, 15, catalogArmorShift(beast,token));
  assert.equal(resolve({}).caBadge,'12');
  assert.equal(resolve({}).realDefense,13);
  assert.equal(resolve({buffs:[{type:'ca', bonus:-2}]}).caBadge,'10');
  assert.equal(resolve({defense:14}).caBadge,'13');
  assert.equal(resolve({defense:14}).caAdjustment,-2);
  assert.equal(resolve({defense:14},false).caBadge,'14');
  const nextEncounter = {caShiftAtPlacement:catalogArmorShift(beast)};
  assert.equal(resolve(nextEncounter).caBadge,'15');
  beast.ca = 12;
  assert.equal(resolve(nextEncounter).caBadge,'14');
  assert.equal(resolve({defense:14}).caBadge,'13');
  assert.equal(resolve({defense:14}).caModelBase,12);
});

test('journal : variation au jet, pénétration, puis technique ; pas de reprise des bonus actuels', () => {
  const attack = {caAdjustment:-2, techniqueDefenseBonus:3};
  const techniques = [{armorIgnorePct:20, defenseBonus:3}];
  assert.equal(estimatedAttackDefense(15,attack,techniques,15),12); // 13 → 11 → 9 + 3
  assert.equal(estimatedAttackDefense(15,{caAdjustment:-2},techniques,15),12);
  assert.equal(estimatedAttackDefense(15,{},[],0),15);
  assert.equal(estimatedAttackDefense(15,{caAdjustment:-2},[],0),13);
  assert.equal(estimatedAttackDefense(15,{...attack,techniqueDefenseBonus:0},techniques,15),9);
});
