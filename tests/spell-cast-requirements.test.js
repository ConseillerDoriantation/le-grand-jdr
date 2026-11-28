import test from 'node:test';
import assert from 'node:assert/strict';
import { getBestEquippedWeaponRange } from '../assets/js/shared/equipment-utils.js';
import { getPrimaryWeaponSlotId, getSecondaryWeaponSlotId } from '../assets/js/shared/equipment-slots.js';
import { getSpellCastConsumable, resolveSpellCastRange, spellCastRangeLabel } from '../assets/js/shared/spell-cast-requirements.js';

test('la portée personnelle respecte le zéro et le ciblage sur soi, hors bonus du token', () => {
  assert.equal(resolveSpellCastRange({ portee: 0 }, 9), 0);
  assert.equal(spellCastRangeLabel({ portee: '0' }, 9), 'Sur soi');
  assert.equal(spellCastRangeLabel({ designMode: 'classic', classicTarget: 'self' }, 9), 'Sur soi');
  assert.equal(spellCastRangeLabel({ targetSelf: true, portee: 3 }), 'Sur soi');
  assert.equal(spellCastRangeLabel({ portee: '4' }, 9), '4 cases');
  assert.equal(spellCastRangeLabel({ portee: '' }), '1 case');
});

test('sans portée explicite, le grimoire reprend la plus longue portée équipée', () => {
  const c = { equipement: {
    [getPrimaryWeaponSlotId()]: { nom: 'Dague', portee: 1 },
    [getSecondaryWeaponSlotId()]: { nom: 'Arbalète', portee: '8/16' },
  } };
  assert.equal(getBestEquippedWeaponRange(c), 8);
  assert.equal(spellCastRangeLabel({}, getBestEquippedWeaponRange(c)), '8 cases');
  assert.equal(getBestEquippedWeaponRange({}), 1);
});

test('la quantité et le caractère facultatif suivent la configuration du lancement', () => {
  assert.equal(getSpellCastConsumable({}), null);
  assert.equal(getSpellCastConsumable({ consumable: { itemId: 'obj' } }), null);
  assert.deepEqual(getSpellCastConsumable({ consumable: { nom: 'Poudre', itemId: 'obj', qty: '2', required: false } }),
    { nom: 'Poudre', itemId: 'obj', qty: 2, required: false });
  assert.deepEqual(getSpellCastConsumable({ consumable: { nom: 'Poudre', qty: 0 } }),
    { nom: 'Poudre', itemId: '', qty: 1, required: true });
});
