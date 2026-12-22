import test from 'node:test';
import assert from 'node:assert/strict';
import { weaponStrike } from '../assets/js/shared/weapon-strike.js';
import { defaultCombatStyles, normalizeCombatStyle } from '../assets/js/shared/combat-styles.js';
import { setArmorSetSettingsForTests, invalidateArmorSetSettingsCache } from '../assets/js/shared/armor-set-settings.js';
import { LEGACY_EQUIPMENT_SLOTS, setEquipmentSlotsForTests, invalidateEquipmentSlotsCache } from '../assets/js/shared/equipment-slots.js';

// Modificateurs (règle par défaut floor((score - 10) / 2)) :
// force +3 · dexterite +2 · constitution +1 · intelligence 0 · sagesse -1 · charisme +4
const hero = (extra = {}) => ({
  niveau: 3,
  stats: { force: 16, dexterite: 14, constitution: 12, intelligence: 10, sagesse: 8, charisme: 18 },
  ...extra,
});
const OFFHAND = { label: 'Deux armes', rules: { secondaryAction: 'bonus', secondaryDamageMod: false } };

test('ancienne arme : statAttaque seul sert au toucher et aux dégâts', () => {
  const s = weaponStrike(hero(), { nom: 'Épée', statAttaque: 'dexterite' });
  assert.deepEqual(s.keys, ['dexterite']);
  assert.equal(s.hitKey, 'dexterite');
  assert.equal(s.hitMod, 2);
  assert.deepEqual(s.damageParts, [{ key: 'dexterite', mod: 2 }]);
  assert.equal(s.damageMod, 2);
  assert.equal(s.mastery, 0);
  assert.equal(s.hitTotal, 2);
  assert.equal(s.damageTotal, 2);
  assert.equal(s.actionType, 'action');
  assert.equal(s.suppressed, false);
});

test('compat : alias degatStat et ordre de priorité des stats de dégâts', () => {
  const c = hero();
  assert.deepEqual(weaponStrike(c, { degatStat: 'charisme' }).keys, ['charisme'], 'ancien alias');
  assert.deepEqual(weaponStrike(c, { degatsStat: 'force', degatStat: 'charisme', statAttaque: 'dexterite' }).keys, ['force']);
  assert.deepEqual(weaponStrike(c, { degatStat: 'charisme', statAttaque: 'dexterite' }).keys, ['charisme']);
  // Liste multi-stats prioritaire, entrées vides ignorées.
  const multi = weaponStrike(c, { degatsStats: ['force', '', null, 'dexterite'], degatsStat: 'charisme' });
  assert.deepEqual(multi.keys, ['force', 'dexterite']);
  assert.deepEqual(multi.damageParts, [{ key: 'force', mod: 3 }, { key: 'dexterite', mod: 2 }]);
  assert.equal(multi.damageMod, 5);
  // Liste vide ou non-tableau : repli sur le champ simple.
  assert.deepEqual(weaponStrike(c, { degatsStats: [], degatsStat: 'charisme' }).keys, ['charisme']);
  assert.deepEqual(weaponStrike(c, { degatsStats: [null, ''], degatsStat: 'charisme' }).keys, ['charisme']);
  assert.deepEqual(weaponStrike(c, { degatsStats: 'force', degatsStat: 'charisme' }).keys, ['charisme']);
});

test('toucher : toucherStats > toucherStat > statAttaque > 1re stat de dégâts', () => {
  const c = hero();
  const w = { degatsStats: ['force', 'constitution'] };
  assert.equal(weaponStrike(c, w).hitKey, 'force', 'sans stat de toucher : 1re stat de dégâts');
  assert.equal(weaponStrike(c, { ...w, statAttaque: 'intelligence' }).hitKey, 'intelligence');
  assert.equal(weaponStrike(c, { ...w, statAttaque: 'intelligence', toucherStat: 'charisme' }).hitKey, 'charisme');
  assert.equal(weaponStrike(c, { ...w, toucherStat: 'charisme', toucherStats: ['dexterite', 'force'] }).hitKey, 'dexterite');
  assert.equal(weaponStrike(c, { ...w, toucherStat: 'charisme', toucherStats: [] }).hitKey, 'charisme');
  // statAttaque pilote le toucher même quand des stats de dégâts explicites existent.
  const s = weaponStrike(c, { degatsStat: 'force', statAttaque: 'dexterite' });
  assert.equal(s.hitMod, 2);
  assert.equal(s.damageMod, 3);
});

test('toucher et dégâts calculés indépendamment, bonus de stat compris', () => {
  const c = hero({ statsBonus: { dexterite: 2 } }); // 14 + 2 = 16 → +3
  const s = weaponStrike(c, { degatsStat: 'sagesse', toucherStat: 'dexterite' });
  assert.equal(s.hitMod, 3);
  assert.equal(s.damageMod, -1, 'un modificateur négatif est conservé en main principale');
  assert.equal(s.hitTotal, 3);
  assert.equal(s.damageTotal, -1);
});

test('repli : arme absente ou sans stat → fallbackKey, puis force', () => {
  const c = hero();
  assert.deepEqual(weaponStrike(c, null).keys, ['force']);
  assert.deepEqual(weaponStrike(c, undefined).keys, ['force']);
  assert.deepEqual(weaponStrike(c, {}).keys, ['force']);
  const dex = weaponStrike(c, {}, { fallbackKey: 'dexterite' });
  assert.deepEqual(dex.keys, ['dexterite']);
  assert.equal(dex.hitKey, 'dexterite');
  assert.deepEqual(weaponStrike(c, {}, { fallbackKey: '' }).keys, ['force']);
  assert.deepEqual(weaponStrike(c, {}, { fallbackKey: null }).keys, ['force']);
  assert.deepEqual(weaponStrike(c, { degatsStat: 'charisme' }, { fallbackKey: 'dexterite' }).keys, ['charisme'], 'le repli ne prime jamais');
});

test('personnage absent : stats résolues, tous les bonus à 0', () => {
  const s = weaponStrike(null, { degatsStats: ['force', 'dexterite'], toucherStat: 'charisme', sousType: 'Épée' });
  assert.deepEqual(s.keys, ['force', 'dexterite']);
  assert.equal(s.hitKey, 'charisme');
  assert.deepEqual(s.damageParts, [{ key: 'force', mod: 0 }, { key: 'dexterite', mod: 0 }]);
  assert.equal(s.hitTotal, 0);
  assert.equal(s.damageTotal, 0);
  assert.equal(s.mastery, 0);
  assert.equal(s.hitSet, 0);
  assert.equal(s.damageSet, 0);
});

test('maîtrise : ajoutée aux dégâts, jamais au toucher', () => {
  const c = hero({ maitrises: [{ typeArme: 'Épées', niveau: 2 }] });
  const s = weaponStrike(c, { nom: 'Lame', sousType: 'Épée', degatsStat: 'force' });
  assert.equal(s.mastery, 2);
  assert.equal(s.hitMod, 3);
  assert.equal(s.hitTotal, 3, 'toucher = mod + set, sans maîtrise');
  assert.equal(s.damageTotal, 5, 'dégâts = mod + maîtrise + set');
  assert.equal(weaponStrike(c, { sousType: 'Dague', degatsStat: 'force' }).mastery, 0, 'autre type');
});

test('maîtrise : arme par défaut exclue, formats transmis à la résolution du type', () => {
  const c = hero({ maitrises: [{ typeArme: 'Épée', niveau: 3 }, { typeArme: 'Poings', niveau: 4 }] });
  assert.equal(weaponStrike(c, { isDefault: true, nom: 'Poings', sousType: 'Poings' }).mastery, 0);
  assert.equal(weaponStrike(c, { isDefault: true, sousType: 'Épée' }).mastery, 0);
  const formats = [{ id: 'f-epee', label: 'Épée' }];
  assert.equal(weaponStrike(c, { formatId: 'f-epee' }, { formats }).mastery, 3);
  assert.equal(weaponStrike(c, { formatId: 'f-epee' }).mastery, 0, 'sans formats, un id n’est pas un type');
});

test('main secondaire : action bonus + dégâts sans mod, toucher/maîtrise intacts', () => {
  const c = hero({ maitrises: [{ typeArme: 'Dague', niveau: 1 }] });
  const dague = { nom: 'Dague', sousType: 'Dague', degatsStat: 'dexterite' };
  const main = weaponStrike(c, dague);
  const off = weaponStrike(c, dague, { secondary: true, style: OFFHAND });
  assert.equal(off.actionType, 'bonus');
  assert.equal(off.suppressed, true);
  assert.deepEqual(off.keys, ['dexterite'], 'la stat reste connue pour l’affichage');
  assert.deepEqual(off.damageParts, []);
  assert.equal(off.damageMod, 0);
  assert.equal(off.mastery, main.mastery);
  assert.equal(off.hitKey, main.hitKey);
  assert.equal(off.hitTotal, main.hitTotal);
  assert.equal(off.damageTotal, main.damageTotal - main.damageMod);
  assert.equal(off.damageTotal, 1);
});

test('main secondaire : les règles du style ne touchent que la vraie 2ᵉ main', () => {
  const c = hero();
  const w = { degatsStat: 'force' };
  const primary = weaponStrike(c, w, { style: OFFHAND });
  assert.equal(primary.actionType, 'action');
  assert.equal(primary.suppressed, false);
  assert.equal(primary.damageMod, 3);
  for (const style of [undefined, null, { label: 'X' }, { label: 'X', rules: null }, { label: 'X', rules: {} }]) {
    const s = weaponStrike(c, w, { secondary: true, style });
    assert.equal(s.actionType, 'action', JSON.stringify(style));
    assert.equal(s.suppressed, false, JSON.stringify(style));
    assert.equal(s.damageMod, 3);
  }
});

test('main secondaire : coût et suppression du mod sont indépendants', () => {
  const c = hero();
  const w = { degatsStat: 'force' };
  const bonusOnly = weaponStrike(c, w, { secondary: true, style: { rules: { secondaryAction: 'bonus' } } });
  assert.equal(bonusOnly.actionType, 'bonus');
  assert.equal(bonusOnly.suppressed, false);
  assert.equal(bonusOnly.damageMod, 3);
  const noMod = weaponStrike(c, w, { secondary: true, style: { rules: { secondaryDamageMod: false } } });
  assert.equal(noMod.actionType, 'action');
  assert.equal(noMod.suppressed, true);
  assert.equal(noMod.damageMod, 0);
});

test('main secondaire : seules les valeurs exactes comptent (même lecture que normalizeCombatStyle)', () => {
  const c = hero();
  const w = { degatsStat: 'force' };
  for (const rules of [
    { secondaryAction: 'Bonus', secondaryDamageMod: 'false' },
    { secondaryAction: 'reaction', secondaryDamageMod: 0 },
    { secondaryAction: null, secondaryDamageMod: null },
  ]) {
    const raw = weaponStrike(c, w, { secondary: true, style: { label: 'X', rules } });
    const normalized = weaponStrike(c, w, { secondary: true, style: normalizeCombatStyle({ label: 'X', rules }) });
    assert.equal(raw.actionType, 'action', JSON.stringify(rules));
    assert.equal(raw.suppressed, false, JSON.stringify(rules));
    assert.deepEqual(raw, normalized);
  }
});

test('main secondaire : style stock « Deux armes » appliqué tel quel', () => {
  const deuxArmes = defaultCombatStyles().find(s => s.id === 'deux_mains');
  const s = weaponStrike(hero(), { degatsStat: 'force' }, { secondary: true, style: deuxArmes });
  assert.equal(s.actionType, 'bonus');
  assert.equal(s.suppressed, true);
  assert.equal(s.damageMod, 0);
});

test('main secondaire : la suppression retire aussi un modificateur négatif et toutes les stats', () => {
  const c = hero();
  const neg = weaponStrike(c, { degatsStat: 'sagesse' }, { secondary: true, style: OFFHAND });
  assert.equal(neg.damageMod, 0, 'le malus -1 disparaît aussi (voir rapport)');
  const multi = weaponStrike(c, { degatsStats: ['force', 'dexterite'] }, { secondary: true, style: OFFHAND });
  assert.deepEqual(multi.damageParts, []);
  assert.equal(multi.damageMod, 0);
});

test('set d’armure : bonus de toucher et de dégâts d’arme, sorts exclus', () => {
  setEquipmentSlotsForTests(LEGACY_EQUIPMENT_SLOTS); // 3 emplacements d'armure
  setArmorSetSettingsForTests([
    { id: 'plaque', type: 'Plaque', enabled: true, cumulative: true, tiers: [
      { pieces: 2, effects: [{ kind: 'toucher', value: 2 }, { kind: 'dmg', value: 1, scope: 'weapon' }] },
      { pieces: 3, effects: [{ kind: 'dmg', value: 2, scope: 'spells' }] },
    ] },
  ]);
  try {
    const lame = { nom: 'Lame', sousType: 'Épée', degatsStat: 'force' };
    const two = hero({
      maitrises: [{ typeArme: 'Épée', niveau: 2 }],
      equipement: {
        'Main principale': lame,
        'Tête': { nom: 'Heaume', typeArmure: 'Plaque' },
        Torse: { nom: 'Cuirasse', typeArmure: 'Plaque' },
      },
    });
    const s = weaponStrike(two, lame);
    assert.equal(s.hitSet, 2);
    assert.equal(s.damageSet, 1);
    assert.equal(s.hitTotal, 3 + 2);
    assert.equal(s.damageTotal, 3 + 2 + 1, 'mod + maîtrise + set');

    const three = { ...two, equipement: { ...two.equipement, Bottes: { nom: 'Solerets', typeArmure: 'Plaque' } } };
    assert.equal(weaponStrike(three, lame).damageSet, 1, 'le bonus « sorts » ne touche pas l’arme');

    // 2ᵉ main sans mod : set et maîtrise restent.
    const off = weaponStrike(two, lame, { secondary: true, style: OFFHAND });
    assert.equal(off.hitTotal, 5);
    assert.equal(off.damageTotal, 2 + 1);

    const one = { ...two, equipement: { 'Tête': { nom: 'Heaume', typeArmure: 'Plaque' } } };
    assert.equal(weaponStrike(one, lame).hitSet, 0, 'palier non atteint');
    assert.equal(weaponStrike(null, lame).hitSet, 0);
  } finally {
    invalidateArmorSetSettingsCache();
    invalidateEquipmentSlotsCache();
  }
});

test('l’arme, le style et le personnage ne sont jamais modifiés', () => {
  const c = hero({ maitrises: [{ typeArme: 'Dague', niveau: 1 }] });
  const w = { nom: 'Dague', sousType: 'Dague', degatsStats: ['dexterite', ''], toucherStats: ['dexterite'] };
  const style = { label: 'Deux armes', rules: { secondaryAction: 'bonus', secondaryDamageMod: false } };
  const snap = JSON.stringify([c, w, style]);
  const s = weaponStrike(c, w, { secondary: true, style });
  s.keys.push('force');
  assert.equal(JSON.stringify([c, w, style]), snap);
  assert.deepEqual(weaponStrike(c, {}).keys, ['force']);
  assert.deepEqual(weaponStrike(c, {}).keys, ['force'], 'pas de tableau partagé entre deux appels');
});
