import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDice, pHit, pCrit, pMarge, pFail, pDouble, pMax, odds, fmtP, testAttack,
  fxAllowed, traitTag, pvThreshold, whenDef, hitFx, makeCreatureText,
  combineRel, applyBeastMitigations, etatMatches, formeAttackMods, formeDamageRel,
  riderFires, ridersFired, traitConditionActive, beastTraitMods, beastAttackScopeMatches, beastTurnRegen, beastTurnAuras, beastRipostes,
  beastZeroFx, beastLegendaryResist, beastChargeTrait, beastAttackRiderWarnings,
} from '../assets/js/shared/creature-rules.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≈ ${b}`);

test('parseDice sépare dés et bonus plat', () => {
  assert.deepEqual(parseDice('2d8+3'), { dice: [8, 8], flat: 3 });
  assert.deepEqual(parseDice('1d6'), { dice: [6], flat: 0 });
  assert.deepEqual(parseDice('-2'), { dice: [], flat: -2 });
  assert.deepEqual(parseDice(''), { dice: [], flat: 0 });
  assert.equal(parseDice('99d6').dice.length, 30); // nombre de dés borné à 30
});

test('pHit : auto, normal, avantage, désavantage', () => {
  assert.equal(pHit({ auto: true }), 1);
  near(pHit({ auto: false, ca: 10, bonus: 0 }), 0.55);            // r≥10 (11/20)
  near(pHit({ auto: false, ca: 10, bonus: 0, mode: 'adv' }), 1 - 0.45 ** 2);
  near(pHit({ auto: false, ca: 10, bonus: 0, mode: 'dis' }), 0.55 ** 2);
});

test('pCrit dépend de la plage critique', () => {
  near(pCrit({ ca: 10, bonus: 0 }), 0.05);          // 20 seul
  near(pCrit({ ca: 10, bonus: 0, critMin: 19 }), 0.1); // 19–20
  assert.equal(pCrit({ auto: true }), 0);
});

test('pMarge : toucher qui dépasse la CA de m', () => {
  near(pMarge({ auto: false, ca: 10, bonus: 0 }, 5), 0.3); // r≥15 (6/20)
  assert.equal(pMarge({ auto: true }, 5), 0);
});

test('pFail : probabilité de rater un JS', () => {
  near(pFail(0, 10), 0.45); // réussite si 20 ou r≥10 (11/20) → échec 9/20
  near(pFail(5, 10), 0.2);  // réussite r≥5 (16/20) → échec 4/20
});

test('pDouble : deux dés sur la même face', () => {
  assert.equal(pDouble([6]), 0);          // un seul dé
  near(pDouble([6, 6]), 1 / 6);           // deux d6 égaux
  near(pDouble([6, 8]), 0.125);           // tailles différentes
  assert.equal(pDouble([2, 2, 2]), 1);    // 3 dés, 2 faces → forcément un doublon
});

test('pDouble reste exact pour un grand mélange de dés et ne réordonne pas le profil', () => {
  const dice = [20, 6, 8, 12, 4, 10, 20, 20];
  const distinct = 5/6 * 6/8 * 7/10 * 8/12 * 15/20 * 14/20 * 13/20;
  near(pDouble(dice), 1 - distinct);
  near(pDouble([...dice].reverse()), 1 - distinct);
  assert.deepEqual(dice, [20, 6, 8, 12, 4, 10, 20, 20]);
  assert.equal(pDouble([20, 2, 2, 2]), 1);
});

test('pMax : au moins un dé sur sa face maximale', () => {
  near(pMax([6]), 1 / 6);
  near(pMax([6, 6]), 1 - (5 / 6) ** 2);
  assert.equal(pMax([]), 0);
});

test('odds : chaîne de probabilités d’un effet à l’impact', () => {
  near(odds({ quand: 'touche', k: 'bonus' }, { ca: 10, bonus: 0 }).p, 0.55);
  const r = { quand: 'double', k: 'etat', js: { stat: 'constitution', dd: 10, ok: 'annule' } };
  const o = { ca: 10, bonus: 0, jsMod: 0, sizes: [6, 6] };
  near(odds(r, o).p, 0.55 * (1 / 6) * 0.45);
  // 'moitié si réussi' → pas d'étape « JS raté » (l'effet s'applique toujours).
  const r2 = { quand: 'touche', k: 'bonus', js: { stat: 'force', dd: 10, ok: 'moitie' } };
  near(odds(r2, { ca: 10, bonus: 0 }).p, 0.55);
});

test('fmtP : bornes et arrondis', () => {
  assert.equal(fmtP(1), '100 %');
  assert.equal(fmtP(0), '0 %');
  assert.equal(fmtP(0.004), '< 1 %');
  assert.equal(fmtP(0.5), '50 %');
});

test('testAttack : auto-touche, double et max déterministes', () => {
  const res = testAttack({ auto: true, dice: '2d1', flat: 0 });
  assert.equal(res.hit, true);
  assert.equal(res.dmg, 2);     // 2×d1
  assert.equal(res.double, true);
  assert.equal(res.max, true);
});

test('testAttack : un échec ne produit pas de dégâts', () => {
  const orig = Math.random;
  Math.random = () => 0; // d20 = 1 → échec
  try {
    const res = testAttack({ auto: false, dice: '1d6', flat: 0, ca: 20, bonus: 0 });
    assert.equal(res.hit, false);
    assert.equal(res.dmg, undefined);
  } finally { Math.random = orig; }
});

test('testAttack : sur critique, branche la formule injectée (critTotal)', () => {
  const orig = Math.random;
  Math.random = () => 0.999; // d20 = 20 → critique
  let called = null;
  try {
    const res = testAttack({
      auto: false, dice: '1d1', flat: 0, ca: 20, bonus: 0, critMin: 20,
      critTotal: (ctx) => { called = ctx; return ctx.baseRoll + ctx.critRoll + ctx.fixedBonus; },
    });
    assert.equal(res.crit, true);
    assert.ok(called, 'critTotal doit être appelée sur un critique');
    assert.deepEqual(called, { baseRoll: 1, diceMax: 1, critRoll: 1, fixedBonus: 0 });
    assert.equal(res.dmg, 2); // 1 (base) + 1 (relance) + 0
  } finally { Math.random = orig; }
});

test('fxAllowed : les effets dépendent de la famille du déclencheur', () => {
  // 'zero' (evt) n'autorise que survit/explose.
  assert.deepEqual(fxAllowed('zero').map(f => f.k).sort(), ['explose', 'survit']);
  // 'pv' (mod/self) autorise les effets self ET les offensifs (atk), pas les evt.
  const pv = fxAllowed('pv').map(f => f.k);
  assert.ok(pv.includes('rd') && pv.includes('degats'));
  assert.ok(!pv.includes('regen'));
  // 'allie' (mod/atk) : seulement les effets offensifs, pas les self.
  const allie = fxAllowed('allie').map(f => f.k);
  assert.ok(allie.includes('degats') && !allie.includes('rd'));
});

test('traitTag : texte seul / appliqué / sur demande', () => {
  assert.equal(traitTag({ fx: [] }), 'txt');
  assert.equal(traitTag({ quand: { k: 'toujours' }, fx: [{ k: 'rd' }] }), 'auto');
  assert.equal(traitTag({ quand: { k: 'charge' }, fx: [{ k: 'degats' }] }), 'ask'); // charge = ask
});

test('pvThreshold : arrondi selon le sens de comparaison', () => {
  assert.equal(pvThreshold({ cmp: 'le', v: 50, u: 'pct' }, 21), 10); // ⌊10,5⌋
  assert.equal(pvThreshold({ cmp: 'ge', v: 50, u: 'pct' }, 21), 11); // ⌈10,5⌉
  assert.equal(pvThreshold({ u: 'pv', v: 7 }, 30), 7);
});

test('whenDef / hitFx : repli sûr sur un id inconnu', () => {
  assert.equal(whenDef('???').k, 'toujours');
  assert.equal(hitFx('???').k, 'etat');
});

test('etatMatches : appariement par id puis par libellé (perso ou créature)', () => {
  assert.equal(etatMatches({ t: 'stunned', k: 'imm' }, 'stunned'), true);          // id
  assert.equal(etatMatches({ t: 'etourdi_custom', label: 'Étourdi' }, 'stunned', ['Étourdi']), true); // libellé/alias
  assert.equal(etatMatches({ t: 'stunned' }, 'STUNNED'), true);                    // insensible à la casse
  assert.equal(etatMatches({ t: 'prone', label: 'À terre' }, 'stunned', ['Étourdi']), false);
  assert.equal(etatMatches(null, 'stunned'), false);
  assert.equal(etatMatches({ label: '' }, '', ['']), false);                       // rien à apparier
});

test('formeAttackMods : la forme de l’attaque entrante donne adv/dis au toucher', () => {
  const fa = {
    contact:    { toucher: 'adv' },           // frappée au contact = plus facile
    distance:   { toucher: 'dis' },           // insaisissable à distance
    nonMagique: { toucher: 'dis' },
    sorts:      { toucher: 'adv' },
  };
  // mêlée + non magique : contact(adv) + nonMagique(dis) → les deux sens présents.
  let r = formeAttackMods(fa, { isMelee: true, isSpell: false, isMagicWeapon: false });
  assert.deepEqual([r.adv, r.dis], [true, true]);
  assert.deepEqual(r.formes.map(f => f.key).sort(), ['contact', 'nonMagique']);
  // tir non magique : distance(dis) + nonMagique(dis).
  r = formeAttackMods(fa, { isMelee: false, isSpell: false, isMagicWeapon: false });
  assert.deepEqual([r.adv, r.dis], [false, true]);
  // sort à distance : distance(dis) + sorts(adv) ; pas de nonMagique.
  r = formeAttackMods(fa, { isMelee: false, isSpell: true });
  assert.deepEqual([r.adv, r.dis], [true, true]);
  assert.ok(!r.formes.some(f => f.key === 'nonMagique'));
  // arme magique au contact : seulement contact (pas nonMagique).
  r = formeAttackMods(fa, { isMelee: true, isMagicWeapon: true });
  assert.deepEqual(r.formes.map(f => f.key), ['contact']);
  // pas de formesAttaque → rien.
  assert.deepEqual(formeAttackMods(null, { isMelee: true }), { adv: false, dis: false, formes: [] });
});

test('riderFires : déclencheurs touche/critique/double/max/marge', () => {
  assert.equal(riderFires({ quand: 'touche' }, {}), true);
  assert.equal(riderFires({ quand: 'critique' }, { crit: true }), true);
  assert.equal(riderFires({ quand: 'critique' }, { crit: false }), false);
  assert.equal(riderFires({ quand: 'double' }, { double: true }), true);
  assert.equal(riderFires({ quand: 'max' }, { max: false }), false);
  assert.equal(riderFires({ quand: 'marge', marge: 5 }, { total: 18, ca: 13 }), true);  // 18−13=5 ≥ 5
  assert.equal(riderFires({ quand: 'marge', marge: 5 }, { total: 17, ca: 13 }), false); // 4 < 5
  assert.equal(riderFires({ quand: 'marge', marge: 5 }, { total: 30, ca: 13, auto: true }), false); // auto : jamais
});

test('ridersFired : effets déclenchés sur un jet réel donné', () => {
  const effets = [
    { quand: 'touche', k: 'bonus' },
    { quand: 'double', k: 'etat' },
    { quand: 'max', k: 'dot' },
    { quand: 'marge', marge: 5, k: 'pousse' },
  ];
  // raté → rien.
  assert.deepEqual(ridersFired(effets, { hit: false }), []);
  // deux d8 = 7,7 (double), un d6 = 6 (max), total 20 vs CA 13 (marge 7).
  const faces = [{ s: 8, v: 7 }, { s: 8, v: 7 }, { s: 6, v: 6 }];
  const fired = ridersFired(effets, { hit: true, crit: false, faces, total: 20, ca: 13 });
  assert.deepEqual(fired.map(r => r.k), ['bonus', 'etat', 'dot', 'pousse']);
  // sans double ni max : seuls touche + marge.
  const f2 = ridersFired(effets, { hit: true, faces: [{ s: 8, v: 2 }, { s: 6, v: 1 }], total: 14, ca: 13 });
  assert.deepEqual(f2.map(r => r.k), ['bonus']); // marge 1 < 5
});

test('formeDamageRel : relation nette de forme selon la nature de l’attaque', () => {
  const fa = {
    contact:    { degats: 'res' },
    distance:   { degats: 'vul' },
    nonMagique: { degats: 'res' },
    sorts:      { degats: 'vul' },
    zone:       { degats: 'vul' },
  };
  // mêlée non magique : contact(res) + nonMagique(res) → res (pas de cumul).
  assert.equal(formeDamageRel(fa, { isMelee: true }), 'res');
  // tir non magique : distance(vul) + nonMagique(res) → s'annulent.
  assert.equal(formeDamageRel(fa, { isMelee: false }), '');
  // sort à distance : distance(vul) + sorts(vul) → vul.
  assert.equal(formeDamageRel(fa, { isMelee: false, isSpell: true }), 'vul');
  // zone (AoE) remplace contact/distance : zone(vul) + nonMagique(res) → s'annulent.
  assert.equal(formeDamageRel(fa, { isZone: true }), '');
  // arme magique au contact : contact(res) seul (pas de nonMagique).
  assert.equal(formeDamageRel(fa, { isMelee: true, isMagicWeapon: true }), 'res');
  assert.equal(formeDamageRel(null, {}), '');
});

test('combineRel : immunité gagne, res+vul s’annulent, pas de cumul', () => {
  assert.equal(combineRel('imm', 'vul'), 'imm');
  assert.equal(combineRel('res', 'imm'), 'imm');
  assert.equal(combineRel('res', 'vul'), '');   // s'annulent
  assert.equal(combineRel('vul', 'res'), '');
  assert.equal(combineRel('res', 'res'), 'res'); // pas de cumul
  assert.equal(combineRel('vul', 'vul'), 'vul');
  assert.equal(combineRel('', 'res'), 'res');
  assert.equal(combineRel('vul', ''), 'vul');
  assert.equal(combineRel('', ''), '');
});

test('applyBeastMitigations : immunité/absorption de type ignorent la forme', () => {
  assert.deepEqual(applyBeastMitigations(10, { typeInteraction: 'Immunité', formeRel: 'vul' }), { dmgTotal: 0, interaction: 'Immunité' });
  assert.deepEqual(applyBeastMitigations(10, { typeInteraction: 'Absorption', formeRel: 'vul' }), { dmgTotal: -10, interaction: 'Absorption' });
});

test('applyBeastMitigations : relation nette recalculée sur le brut (pas de double application)', () => {
  // type résiste + forme vulnérable → s'annulent → dégâts pleins.
  assert.equal(applyBeastMitigations(10, { typeInteraction: 'Résistance', formeRel: 'vul' }).dmgTotal, 10);
  // type résiste + forme résiste → une seule fois (½), pas ×0,25.
  assert.equal(applyBeastMitigations(10, { typeInteraction: 'Résistance', formeRel: 'res' }).dmgTotal, 5);
  // forme vulnérable seule → ×2.
  assert.equal(applyBeastMitigations(7, { formeRel: 'vul' }).dmgTotal, 14);
  // forme résiste seule → plancher 1.
  assert.equal(applyBeastMitigations(1, { formeRel: 'res' }).dmgTotal, 1);
  // forme immunisée → 0.
  assert.deepEqual(applyBeastMitigations(9, { formeRel: 'imm' }), { dmgTotal: 0, interaction: 'Immunité' });
});

test('applyBeastMitigations : rd plat (plancher 1) puis seuil (tout ou rien) en dernier', () => {
  assert.equal(applyBeastMitigations(10, { rd: 3 }).dmgTotal, 7);
  assert.equal(applyBeastMitigations(2, { rd: 5 }).dmgTotal, 1);          // la rd ne descend pas sous 1
  assert.equal(applyBeastMitigations(4, { seuil: 4 }).dmgTotal, 0);       // coup ≤ seuil ignoré
  assert.equal(applyBeastMitigations(5, { seuil: 4 }).dmgTotal, 5);
  // ordre : vulnérable ×2 (10→20) puis rd 4 (→16) puis seuil 4 (16>4 → passe).
  assert.equal(applyBeastMitigations(10, { formeRel: 'vul', rd: 4, seuil: 4 }).dmgTotal, 16);
  // seuil appliqué APRÈS rd : 6 − 3 = 3 ≤ seuil 3 → 0.
  assert.equal(applyBeastMitigations(6, { rd: 3, seuil: 3 }).dmgTotal, 0);
  assert.equal(applyBeastMitigations(0, { formeRel: 'vul', rd: 2 }).dmgTotal, 0); // rien n'ajoute des dégâts
});

test('makeCreatureText : libellés résolus contre les sources injectées', () => {
  const T = makeCreatureText({
    damageTypes: [{ id: 'poison', label: 'Poison' }, { id: 'feu', label: 'Feu' }],
    conditions: [{ id: 'stunned', label: 'Étourdi', icon: '💫', save: 'constitution', dur: 1 }],
  });
  assert.equal(T.tl('poison'), 'Poison');
  assert.equal(T.tl('inconnu'), 'inconnu');              // repli = id
  assert.equal(T.condTxt('stunned'), '💫 Étourdi');
  assert.equal(T.condTxt('???'), 'état ?');
  assert.equal(T.tfxTxt({ k: 'rd', v: 3, t: 'physiques' }), '−3 dégâts physiques subis');
  assert.equal(T.tfxTxt({ k: 'riposte', f: '1d4', type: 'feu' }), 'L’attaquant subit 1d4 Feu');
  assert.equal(T.formTxt({ toucher: 'dis', degats: 'res' }), 'désavantage pour la toucher · ½ dégâts');
  assert.equal(T.riderWhat({ k: 'dot', f: '1d6', type: 'poison', duree: 3 }), '1d6 Poison par tour, 3 tours');
});

test('traitConditionActive : déclencheurs « Tant que… »', () => {
  assert.equal(traitConditionActive({ k: 'toujours' }, {}), true);
  assert.equal(traitConditionActive({ k: 'round1' }, { round: 1 }), true);
  assert.equal(traitConditionActive({ k: 'round1' }, { round: 2 }), false);
  // pv ≤ 50 % : seuil arrondi vers le bas (pvMax 21 → 10).
  assert.equal(traitConditionActive({ k: 'pv', cmp: 'le', v: 50, u: 'pct' }, { pv: 10, pvMax: 21 }), true);
  assert.equal(traitConditionActive({ k: 'pv', cmp: 'le', v: 50, u: 'pct' }, { pv: 11, pvMax: 21 }), false);
  // pv ≥ en PV absolus.
  assert.equal(traitConditionActive({ k: 'pv', cmp: 'ge', v: 15, u: 'pv' }, { pv: 15, pvMax: 30 }), true);
  assert.equal(traitConditionActive({ k: 'allie' }, { allyAdjacentToTarget: true }), true);
  assert.equal(traitConditionActive({ k: 'cible', etat: 'prone' }, { targetEtats: ['prone'] }), true);
  assert.equal(traitConditionActive({ k: 'cible', etat: 'prone' }, { targetEtats: ['stunned'] }), false);
  assert.equal(traitConditionActive({ k: 'charge', cases: 4 }, { charge: true }), true);
  assert.equal(traitConditionActive({ k: 'debut' }, {}), false);   // évènementiel : non géré ici
});

test('beastTraitMods : agrège les traits actifs, ignore texte seul et évènementiels', () => {
  const traits = [
    { nom: 'Armure naturelle', quand: { k: 'toujours' }, fx: [{ k: 'rd', v: 3, t: 'physiques' }, { k: 'ca', v: 2 }] },
    { nom: 'Frénésie', quand: { k: 'pv', cmp: 'le', v: 50, u: 'pct' }, fx: [{ k: 'degats', f: '1d6', portee: 'toutes', type: '' }, { k: 'crit', v: 19 }] },
    { nom: 'Lourdeur', quand: { k: 'toujours' }, fx: [{ k: 'seuil', v: 4 }, { k: 'ca', v: 1 }] },
    { nom: 'Texte seul', quand: { k: 'toujours' }, fx: [] },
    { nom: 'Régén', quand: { k: 'debut' }, fx: [{ k: 'regen', v: 5 }] },
  ];
  const blessé = beastTraitMods(traits, { pv: 5, pvMax: 20 });
  assert.equal(blessé.ca, 3);                 // 2 + 1
  assert.equal(blessé.seuil, 4);
  assert.equal(blessé.critMin, 19);
  assert.equal(blessé.degats.length, 1);      // Frénésie active (PV ≤ 50 %)
  assert.deepEqual(blessé.rd, [{ v: 3, t: 'physiques' }]);
  assert.equal(blessé.active.length, 3);      // texte seul + évènementiel exclus
  const sain = beastTraitMods(traits, { pv: 20, pvMax: 20 });
  assert.equal(sain.degats.length, 0);        // Frénésie inactive
  assert.equal(sain.critMin, null);
  assert.equal(sain.ca, 3);
});

test('beastTraitMods : soininv (les soins la blessent) actif selon le déclencheur', () => {
  const traits = [
    { nom: 'Chair morte', quand: { k: 'toujours' }, fx: [{ k: 'soininv' }] },
  ];
  assert.equal(beastTraitMods(traits, { pv: 20, pvMax: 20 }).soininv, true);
  // Conditionné aux PV : inactif tant que la condition n'est pas remplie.
  const cond = [{ nom: 'Corruption', quand: { k: 'pv', cmp: 'le', v: 50, u: 'pct' }, fx: [{ k: 'soininv' }] }];
  assert.equal(beastTraitMods(cond, { pv: 20, pvMax: 20 }).soininv, false);
  assert.equal(beastTraitMods(cond, { pv: 5, pvMax: 20 }).soininv, true);
  // Absent par défaut.
  assert.equal(beastTraitMods([{ quand: { k: 'toujours' }, fx: [{ k: 'ca', v: 2 }] }], {}).soininv, false);
});

test('tfxTxt : libellé lisible de soininv', () => {
  const T = makeCreatureText({ damageTypes: [], conditions: [] });
  assert.ok(T.tfxTxt({ k: 'soininv' }).toLowerCase().includes('soin'));
});

test('beastAttackScopeMatches : portée toutes/contact/distance', () => {
  assert.equal(beastAttackScopeMatches('toutes', { isMelee: true }), true);
  assert.equal(beastAttackScopeMatches('', { isMelee: false }), true);
  assert.equal(beastAttackScopeMatches('contact', { isMelee: true }), true);
  assert.equal(beastAttackScopeMatches('contact', { isMelee: false }), false);
  assert.equal(beastAttackScopeMatches('distance', { isMelee: false }), true);
  assert.equal(beastAttackScopeMatches('distance', { isMelee: true }), false);
});

test('beastTurnRegen : extrait les regen debut/fin avec leurs types sauf', () => {
  const traits = [
    { nom: 'Régénération', quand: { k: 'debut' }, fx: [{ k: 'regen', v: 5, sauf: ['feu', 'acide'] }] },
    { nom: 'Aura', quand: { k: 'fin' }, fx: [{ k: 'aura', rayon: 1, f: '1d6', type: 'feu' }] },
    { nom: 'Souffle', quand: { k: 'debut' }, fx: [{ k: 'regen', v: 0 }] },           // v=0 ignoré
    { nom: 'Armure', quand: { k: 'toujours' }, fx: [{ k: 'rd', v: 3 }] },            // pas evt
    { nom: 'Texte', quand: { k: 'fin' }, fx: [] },
  ];
  const r = beastTurnRegen(traits);
  assert.equal(r.length, 1);
  assert.equal(r[0].v, 5);
  assert.deepEqual(r[0].sauf, ['feu', 'acide']);
  assert.equal(r[0].trigger, 'debut');
  assert.deepEqual(beastTurnRegen(null), []);
});

test('beastTurnAuras : extrait les auras debut/fin avec leurs paramètres', () => {
  const traits = [
    { nom: 'Aura brûlante', quand: { k: 'debut' }, fx: [{ k: 'aura', rayon: 2, f: '1d6', type: 'feu', etat: '', duree: 1, js: null }] },
    { nom: 'Froid mordant', quand: { k: 'fin' }, fx: [{ k: 'aura', rayon: 1, f: '1d4', type: 'froid', etat: 'slowed', duree: 2, js: { stat: 'constitution', dd: 12, ok: 'annule' } }] },
    { nom: 'Regen', quand: { k: 'debut' }, fx: [{ k: 'regen', v: 5 }] },   // pas aura
  ];
  const a = beastTurnAuras(traits);
  assert.equal(a.length, 2);
  assert.equal(a[0].rayon, 2);
  assert.equal(a[1].etat, 'slowed');
  assert.equal(a[1].js.dd, 12);
  assert.deepEqual(beastTurnAuras([]), []);
});

test('beastRipostes : extrait les ripostes des traits touchee avec portée et usages', () => {
  const traits = [
    { nom: 'Peau épineuse', quand: { k: 'touchee', portee: 'contact' }, fx: [{ k: 'riposte', f: '1d4', type: 'perforant' }] },
    { nom: 'Décharge', quand: { k: 'touchee', portee: 'toute' }, fx: [{ k: 'riposte', f: '1d6', type: 'foudre' }], usages: 2 },
    { nom: 'Rien', quand: { k: 'zero' }, fx: [{ k: 'survit' }] },
  ];
  const r = beastRipostes(traits);
  assert.equal(r.length, 2);
  assert.equal(r[0].portee, 'contact');
  assert.equal(r[0].usages, null);
  assert.equal(r[1].portee, 'toute');
  assert.equal(r[1].usages, 2);
  assert.notEqual(r[0].key, r[1].key);   // clés distinctes pour le décompte d'usages
  assert.deepEqual(beastRipostes(null), []);
});

test('beastZeroFx : extrait survit (reste à 1 PV) et explose (AoE) du trait zero', () => {
  const traits = [
    { nom: 'Rage ultime', quand: { k: 'zero' }, fx: [{ k: 'survit' }], usages: 1 },
    { nom: 'Détonation', quand: { k: 'zero' }, fx: [{ k: 'explose', rayon: 2, f: '3d6', type: 'feu', js: { stat: 'DEX', dc: 14 } }] },
    { nom: 'Autre', quand: { k: 'touchee' }, fx: [{ k: 'riposte', f: '1d4' }] },
  ];
  const z = beastZeroFx(traits);
  assert.ok(z.survit);
  assert.equal(z.survit.usages, 1);
  assert.equal(z.survit.key, 'zero_0');
  assert.ok(z.explose);
  assert.equal(z.explose.rayon, 2);
  assert.equal(z.explose.f, '3d6');
  assert.equal(z.explose.type, 'feu');
  assert.deepEqual(z.explose.js, { stat: 'DEX', dc: 14 });
  assert.equal(z.explose.usages, null);           // pas d'usages → illimité
  assert.equal(z.explose.key, 'zero_1');
  assert.deepEqual(beastZeroFx(null), { survit: null, explose: null });
  assert.deepEqual(beastZeroFx([{ quand: { k: 'touchee' }, fx: [] }]), { survit: null, explose: null });
});

test('beastLegendaryResist : extrait la résistance légendaire du trait jsrate/reussit', () => {
  const traits = [
    { nom: 'Volonté de fer', quand: { k: 'jsrate' }, fx: [{ k: 'reussit' }], usages: 3 },
    { nom: 'Autre', quand: { k: 'touchee' }, fx: [{ k: 'riposte', f: '1d4' }] },
  ];
  const lr = beastLegendaryResist(traits);
  assert.ok(lr);
  assert.equal(lr.usages, 3);
  assert.equal(lr.key, 'jsrate_0');
  assert.equal(lr.nom, 'Volonté de fer');
  assert.equal(beastLegendaryResist([{ quand: { k: 'jsrate' }, fx: [{ k: 'autre' }] }]), null);  // jsrate sans reussit
  assert.equal(beastLegendaryResist(null), null);
});

test('beastChargeTrait : premier trait charge actionnable, cases bornées ≥ 1', () => {
  const traits = [
    { nom: 'Charge', quand: { k: 'charge', cases: 3 }, fx: [{ k: 'degats', f: '2d6', portee: 'contact' }] },
    { nom: 'Autre charge', quand: { k: 'charge', cases: 6 }, fx: [{ k: 'impact', etat: 'prone' }] },
  ];
  const c = beastChargeTrait(traits);
  assert.ok(c);
  assert.equal(c.cases, 3);              // le premier
  assert.equal(c.nom, 'Charge');
  assert.deepEqual(c.fx, traits[0].fx);
  assert.equal(beastChargeTrait([{ quand: { k: 'charge', cases: 4 }, fx: [] }]), null);  // fx vide = texte seul
  assert.equal(beastChargeTrait([{ quand: { k: 'charge' }, fx: [{ k: 'degats' }] }]).cases, 4);  // défaut
  assert.equal(beastChargeTrait([{ quand: { k: 'touchee' }, fx: [{ k: 'riposte' }] }]), null);
  assert.equal(beastChargeTrait(null), null);
});

test('beastAttackRiderWarnings : rider double sur un seul dé, crit/marge sur touche auto', () => {
  // `double` sur 1d8 (un seul dé) → ne peut jamais faire de paire.
  const w1 = { nom: 'Morsure', degats: '1d8', effets: [{ quand: 'double', k: 'etat', etat: 'stunned' }] };
  const r1 = beastAttackRiderWarnings(w1);
  assert.equal(r1.length, 1);
  assert.equal(r1[0].key, 'rider_double');
  // `double` sur 2d6 → OK, aucun avertissement.
  assert.deepEqual(beastAttackRiderWarnings({ nom: 'Griffes', degats: '2d6', effets: [{ quand: 'double', k: 'etat' }] }), []);
  // `critique`/`marge` sur une arme à touche auto → jamais de d20.
  const w2 = { nom: 'Toile', degats: '', toucherAuto: true, effets: [{ quand: 'critique', k: 'dot' }, { quand: 'marge', marge: 5, k: 'etat' }] };
  const r2 = beastAttackRiderWarnings(w2);
  assert.equal(r2.length, 2);
  assert.ok(r2.every(w => w.key === 'rider_autohit'));
  // Touche normale : pas d'avertissement auto-hit.
  assert.deepEqual(beastAttackRiderWarnings({ nom: 'Dard', degats: '1d4', effets: [{ quand: 'critique', k: 'dot' }] }), []);
  const fixed = { nom:'Cri', degats:'6', effets:[{ quand:'max' }, { quand:'double' }] };
  assert.deepEqual(beastAttackRiderWarnings(fixed).map(w => w.key), ['rider_max','rider_double']);
  assert.deepEqual(beastAttackRiderWarnings({ ...fixed, degats:'2d8+1' }), []);
  assert.deepEqual(beastAttackRiderWarnings({ effets: [] }), []);
  assert.deepEqual(beastAttackRiderWarnings(null), []);
});
