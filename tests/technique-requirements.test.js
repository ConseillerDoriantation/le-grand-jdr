import test from 'node:test';
import assert from 'node:assert/strict';

import { normalizeWeaponTechnique, techniqueRequirements } from '../assets/js/shared/weapon-techniques.js';
import { makeTechniqueEditor } from '../assets/js/shared/technique-editor.js';

test('normalisation : prérequis inactifs par défaut (techniques existantes inchangées)', () => {
  const technique = normalizeWeaponTechnique({ label: 'Coup', extraDamageFlat: 2 });
  assert.equal(technique.minLevel, 0);
  assert.equal(technique.minMastery, 0);
  assert.equal(technique.extraDamageFlat, 2);
});

test('normalisation : prérequis bornés (niveau 0–100, maîtrise 0–5) et entiers', () => {
  assert.equal(normalizeWeaponTechnique({ minLevel: 7, minMastery: 3 }).minLevel, 7);
  assert.equal(normalizeWeaponTechnique({ minLevel: 250 }).minLevel, 100);
  assert.equal(normalizeWeaponTechnique({ minLevel: -4 }).minLevel, 0);
  assert.equal(normalizeWeaponTechnique({ minLevel: '12' }).minLevel, 12);
  assert.equal(normalizeWeaponTechnique({ minLevel: '' }).minLevel, 0);
  assert.equal(normalizeWeaponTechnique({ minMastery: 9 }).minMastery, 5);
  assert.equal(normalizeWeaponTechnique({ minMastery: 'abc' }).minMastery, 0);
});

test('sans prérequis : toujours disponible, aucun libellé', () => {
  assert.deepEqual(techniqueRequirements({ label: 'Libre' }), { available: true, missing: [], labels: [] });
  assert.deepEqual(techniqueRequirements(null, { level: 1 }), { available: true, missing: [], labels: [] });
});

test('niveau requis : seuil inclusif, niveau 1 par défaut', () => {
  const technique = { minLevel: 5 };
  assert.deepEqual(techniqueRequirements(technique, { level: 5 }), { available: true, missing: [], labels: ['Niveau 5'] });
  assert.deepEqual(techniqueRequirements(technique, { level: 4 }), { available: false, missing: ['Niveau 5'], labels: ['Niveau 5'] });
  assert.equal(techniqueRequirements(technique).available, false);
  assert.equal(techniqueRequirements({ minLevel: 1 }).available, true);
});

test('maîtrise requise : maîtrise 0 par défaut', () => {
  const technique = { minMastery: 2 };
  assert.deepEqual(techniqueRequirements(technique, { mastery: 2 }), { available: true, missing: [], labels: ['Maîtrise 2'] });
  assert.deepEqual(techniqueRequirements(technique), { available: false, missing: ['Maîtrise 2'], labels: ['Maîtrise 2'] });
  assert.equal(techniqueRequirements(technique, { mastery: null }).available, false);
});

test('les deux prérequis : missing ne liste que les manquants, dans l’ordre niveau puis maîtrise', () => {
  const technique = { minLevel: 8, minMastery: 3 };
  assert.deepEqual(techniqueRequirements(technique, { level: 10, mastery: 1 }), { available: false, missing: ['Maîtrise 3'], labels: ['Niveau 8', 'Maîtrise 3'] });
  assert.deepEqual(techniqueRequirements(technique, { level: 2, mastery: 0 }).missing, ['Niveau 8', 'Maîtrise 3']);
  assert.equal(techniqueRequirements(technique, { level: '8', mastery: '3' }).available, true);
});

test('éditeur : sélecteurs de prérequis sans toucher aux modificateurs ni à l’équilibrage', () => {
  const TE = makeTechniqueEditor();
  const t = { trigger: 'hit', label: 'Test', extraDamageFlat: 2 };
  const html = TE.editorHtml(t);
  assert.ok(html.includes('data-wf-fx="minLevel"') && html.includes('data-wf-fx="minMastery"'));
  assert.ok(html.includes('Tout niveau') && html.includes('Toute maîtrise'));
  assert.equal(TE.MODS.length, 20);

  assert.equal(TE.applyField({ wfFx: 'minLevel' }, t, '6'), 'minLevel');
  TE.applyField({ wfFx: 'minMastery' }, t, '2');
  const set = TE.editorHtml(t);
  assert.ok(set.includes('<option value="6" selected>') && set.includes('<option value="2" selected>'));
  assert.deepEqual(TE.balance(t), { cls: 'warn', txt: 'Sans contrepartie' });
  assert.equal(TE.summary(t), '+2 dégâts');

  // Retrait : option vide → normalisé à 0.
  TE.applyField({ wfFx: 'minLevel' }, t, '');
  assert.equal(normalizeWeaponTechnique(t).minLevel, 0);
  assert.equal(normalizeWeaponTechnique(t).minMastery, 2);
});
