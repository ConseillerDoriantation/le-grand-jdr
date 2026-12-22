import test from 'node:test';
import assert from 'node:assert/strict';
import {
  combatStyleRuleLabels,
  defaultCombatStyles,
  normalizeCombatStyle,
  normalizeCombatStyles,
} from '../assets/js/shared/combat-styles.js';

const offhandLabel = style => combatStyleRuleLabels(style).find(l => l.label.startsWith('2ᵉ main'));

test('main secondaire : défauts neutres sans règles enregistrées', () => {
  for (const style of [{ label: 'Duelliste' }, { label: 'Duelliste', rules: {} }, { label: 'Duelliste', rules: null }]) {
    const { rules } = normalizeCombatStyle(style);
    assert.equal(rules.secondaryAction, 'action');
    assert.equal(rules.secondaryDamageMod, true);
  }
});

test('main secondaire : rien n’est déduit d’une description libre', () => {
  const { rules } = normalizeCombatStyle({
    label: 'Deux armes',
    description: "Attaque bonus avec l'arme secondaire (dégâts seulement, pas de mod).",
  });
  assert.equal(rules.secondaryAction, 'action');
  assert.equal(rules.secondaryDamageMod, true);
});

test('main secondaire : réglages explicites conservés', () => {
  const { rules } = normalizeCombatStyle({ label: 'Deux armes', rules: { secondaryAction: 'bonus', secondaryDamageMod: false } });
  assert.equal(rules.secondaryAction, 'bonus');
  assert.equal(rules.secondaryDamageMod, false);
});

test('main secondaire : valeurs invalides ramenées aux défauts', () => {
  for (const [secondaryAction, secondaryDamageMod] of [['Bonus', 'false'], ['reaction', 0], [null, null], [1, 'non']]) {
    const { rules } = normalizeCombatStyle({ label: 'X', rules: { secondaryAction, secondaryDamageMod } });
    assert.equal(rules.secondaryAction, 'action');
    assert.equal(rules.secondaryDamageMod, true);
  }
});

test('compatibilité : autres règles et champs inconnus intacts, entrée non mutée', () => {
  const raw = {
    id: 'archer',
    label: 'Archer',
    condRange: 'distance',
    rules: { opportunityAttack: 'forbid', contactAttackMode: 'disadvantage', contactAttackScope: 'all', contactDistance: 2, custom: 'x' },
  };
  const snapshot = JSON.stringify(raw);
  const style = normalizeCombatStyle(raw);
  assert.equal(JSON.stringify(raw), snapshot);
  assert.equal(style.condRange, 'distance');
  assert.equal(style.rules.opportunityAttack, 'forbid');
  assert.equal(style.rules.contactAttackMode, 'disadvantage');
  assert.equal(style.rules.contactAttackScope, 'all');
  assert.equal(style.rules.contactDistance, 2);
  assert.equal(style.rules.custom, 'x');
});

test('normalisation idempotente (pas de faux « modifié » dans l’éditeur)', () => {
  const once = normalizeCombatStyles([{ label: 'A' }, { label: 'B', rules: { secondaryAction: 'bonus', secondaryDamageMod: false } }]);
  assert.deepEqual(normalizeCombatStyles(JSON.parse(JSON.stringify(once))), once);
});

test('libellés : rien d’affiché pour une main secondaire neutre', () => {
  assert.equal(offhandLabel({ label: 'A' }), undefined);
  assert.equal(offhandLabel({ label: 'A', rules: { secondaryAction: 'action', secondaryDamageMod: true } }), undefined);
});

test('libellés : action bonus et/ou dégâts sans modificateur lisibles', () => {
  const bonus = offhandLabel({ label: 'A', rules: { secondaryAction: 'bonus' } });
  assert.equal(bonus.label, '2ᵉ main : action bonus');
  assert.match(bonus.detail, /toucher et maîtrise inchangés/);

  const noMod = offhandLabel({ label: 'A', rules: { secondaryDamageMod: false } });
  assert.equal(noMod.label, '2ᵉ main : dégâts sans mod.');
  assert.match(noMod.detail, /en action ·/);

  const both = offhandLabel({ label: 'A', rules: { secondaryAction: 'bonus', secondaryDamageMod: false } });
  assert.equal(both.label, '2ᵉ main : action bonus · dégâts sans mod.');
  for (const l of [bonus, noMod, both]) assert.ok(l.tone && l.icon && l.detail);
});

test('styles stock : plus d’automatismes fictifs annoncés', () => {
  const styles = defaultCombatStyles();
  const text = styles.map(s => s.description).join(' | ');
  assert.doesNotMatch(text, /1d10|1d6|1d4|\+\s?[12] CA|maximis|relancer|parer|lourdes|attaque bonus possible/i);
  const byId = Object.fromEntries(styles.map(s => [s.id, s]));
  assert.match(byId.mains_nues.description, /2d4 \+ Force/);
});

test('styles stock : main secondaire explicite, seul « Deux armes » s’écarte du neutre', () => {
  for (const style of defaultCombatStyles()) {
    const { rules } = normalizeCombatStyle(style);
    assert.equal(style.rules.secondaryAction, rules.secondaryAction, style.id);
    assert.equal(style.rules.secondaryDamageMod, rules.secondaryDamageMod, style.id);
    if (style.id === 'deux_mains') {
      assert.equal(rules.secondaryAction, 'bonus');
      assert.equal(rules.secondaryDamageMod, false);
    } else {
      assert.equal(rules.secondaryAction, 'action', style.id);
      assert.equal(rules.secondaryDamageMod, true, style.id);
    }
  }
});
