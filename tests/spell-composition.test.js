import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RUNE_META, RUNE_GROUPS, spellEmblem, runeStep, exchangeRune, runeCeilingReason, runeTotal, compositionCosts, spellBaseCostLines, recipeKey, impactForecast, zoneDiagram } from '../assets/js/features/characters/spell-composition.js';
import { _zoneDims, _zoneCellCount, ZONE_SHAPES } from '../assets/js/shared/spell-zones.js';
import { ACTION_RUNE, computeSheetLines, renderSheetLines } from '../assets/js/shared/spell-sheet-lines.js';
import { setSpellSystemForTests, runeStackCost, nextRunePrice } from '../assets/js/shared/spell-system.js';

test('Aperçu : détail du coût de base uniquement quand la somme correspond au tarif mémorisé', t => {
  t.after(() => setSpellSystemForTests({}));
  setSpellSystemForTests({costTable:{Puissance:{pm:2}, Dispersion:{pm:2}}});
  const classic = {noyauTypeId:'feu', runes:['Puissance', 'Dispersion']};
  const price = (spell, pmBase) => spellBaseCostLines(spell, {pmBase,resource:'pm',resLabel:'PM'});
  assert.deepEqual(price(classic,6), [['Noyau et 2 runes · 2 PM chacun',6]]);
  assert.deepEqual(price({...classic,designMode:'classic'},6), [['Coût de base',6]]);
  assert.deepEqual(price({...classic,pmOverride:0},0), [['Coût fixé par le MJ',0]]);
  assert.deepEqual(price(classic,9), [['Coût de base',9]]);
  const v2 = {...classic, runeV2:{version:2,effect:'strike',runes:classic.runes}};
  assert.deepEqual(price(v2,8), [['Noyau et 2 runes · 2 PM chacun',6],['Cibles supplémentaires +30 %','+2']]);
  assert.deepEqual(price(v2,6), [['Coût de base',6]]);
  setSpellSystemForTests({tieredRunes:true,costTable:{Puissance:{pm:2}}});
  assert.deepEqual(price({...classic,runes:Array(4).fill('Puissance')},12), [['Noyau',2],['Puissance × 4',10]]);
});

test('Barème progressif facultatif : prochaine rune = variation du coût, les familles ne se cumulent pas', t => {
  t.after(() => setSpellSystemForTests({}));
  const config = { costTable:{ Puissance:{ pm:2, pv:3, or:0 } } };
  setSpellSystemForTests(config);
  assert.equal(compositionCosts(true,{Puissance:4},'pm').total,10);
  setSpellSystemForTests({...config, tieredRunes:true});
  assert.equal(compositionCosts(true,{Puissance:4},'pm').total,12);
  assert.equal(compositionCosts(true,{Puissance:2,Durée:2},'pm').total,10);
  assert.deepEqual([0,1,2,3,4].map(rank => nextRunePrice('Puissance','pm',rank)),[2,2,3,3,4]);
  for (const resource of ['pm','pv','or','garde','none']) {
    let total = 0;
    for (let n=1; n<=15; n++) {
      total += nextRunePrice('Puissance',resource,n-1);
      assert.equal(compositionCosts(false,{Puissance:n},resource).total,total);
    }
  }
  assert.equal(runeStackCost(3,3),11);
  assert.equal(runeStackCost(0,8),0);
});

test('La prévision calcule la loi exacte du jet, y compris les bonus et le maximum MJ', () => {
  const dist = impactForecast('2d6 + 3');
  assert.equal(dist.min,5);
  assert.equal(dist.mean,10);
  assert.equal(dist.max,15);
  assert.ok(Math.abs(dist.probability[10 - dist.min] - 21 / 36) < 1e-8);
  assert.ok(Math.abs(dist.probability.at(-1) - 1 / 36) < 1e-8);
  assert.equal(impactForecast('1d8-1').mean,3.5);
  assert.equal(impactForecast('2d4-1',true).mean,7);
  assert.equal(impactForecast('13').mean,13);
  assert.equal(impactForecast('7d0'),null);
  assert.equal(impactForecast('dégâts libres'),null);
  assert.deepEqual(impactForecast('99999d99999').probability,[]);
});

test('Tarif conservé : changer de ressource, de noyau ou de rune change la recette, pas l’ordre de saisie', () => {
  const key = recipeKey(['feu'],{Puissance:3, Chance:1},'pm');
  assert.equal(key, recipeKey(['feu'],{Chance:1, Puissance:3, Durée:0},'pm'));
  assert.notEqual(key, recipeKey(['feu'],{Puissance:4, Chance:1},'pm'));
  assert.notEqual(key, recipeKey(['feu'],{Puissance:3, Chance:1},'pv'));
  assert.notEqual(key, recipeKey(['feu','froid'],{Puissance:3, Chance:1},'pm'));
});

test('Permutation à quota plein : un seul remplacement, pas de perte en cas de refus', () => {
  const counts = Object.freeze({ Chance:2, [ACTION_RUNE]:1 });
  const result = exchangeRune(counts, [], 'Chance','Puissance',3);
  assert.deepEqual(result, { counts:{ Chance:1, [ACTION_RUNE]:1, Puissance:1 }, types:['offensif'] });
  assert.equal(exchangeRune(counts, [], 'Chance', ACTION_RUNE, 3), null);
  assert.equal(exchangeRune(counts, [], 'Chance','Chance',3), null);
  assert.equal(exchangeRune(counts, [], 'Durée','Protection',3), null);
  assert.equal(counts.Chance, 2);
});

test('Plafonds de rendement : les effets secondaires qui progressent restent disponibles', () => {
  const check = (name, counts, add = {}, matrices) => runeCeilingReason(name, counts, {
    runes:Object.entries(counts).flatMap(([k,n]) => Array(n).fill(k)), types:['offensif'], ...add,
  }, matrices);
  assert.match(check('Chance',{Chance:3}), /17/);
  assert.equal(check('Chance',{Chance:3,Invocation:1}), '');
  assert.equal(check('Chance',{Chance:3,Enchantement:1},{enchantMode:'etat'}), '');
  assert.match(check('Protection',{Protection:3}), /100 %/);
  assert.equal(check('Protection',{Protection:3},{types:['defensif']}), '');
  assert.equal(check('Protection',{Protection:3},{},{combos:{drain:{enabled:false}}}), '');
  assert.match(check('Concentration',{Concentration:4}), /DD 5/);
});

test('Le symbole respecte le choix du joueur et ne remplace jamais une icône personnalisée', () => {
  assert.equal(spellEmblem({ icon:'🦊', runes:['Protection'] }), '🦊');
  assert.equal(spellEmblem({ icon:'<b>X</b>' }), '&lt;b&gt;X&lt;/b&gt;');
});

test('Le symbole par défaut représente la rune dominante, ou l’activation pour un sort classique', () => {
  const runes = Object.freeze(['Puissance', 'Protection', 'Protection']);
  const shield = RUNE_META.find(r => r.nom === 'Protection').path;
  assert.ok(spellEmblem({ runes }).includes(shield));
  assert.equal(spellEmblem({ runes }), spellEmblem({ runes:[...runes].reverse() }));
  const classics = ['action','reaction','action_bonus'].map(action => spellEmblem({}, action));
  assert.equal(new Set(classics).size, 3);
  assert.equal(spellEmblem({ runes:['ancienne rune'] }, 'action'), classics[0]);
});

test('La prévisualisation respecte le quota et ne modifie ni les types ni les runes du sort', () => {
  const counts = Object.freeze({ Protection: 2 });
  const types = Object.freeze(['utilitaire']);
  const add = runeStep(counts, types, 'Puissance', 1, 3);
  assert.deepEqual(add.types, ['offensif']);
  assert.equal(runeTotal(add.counts), 3);
  assert.equal(runeStep(add.counts, add.types, 'Protection', 1, 3), null);
  const remove = runeStep(add.counts, add.types, 'Puissance', -1, 2);
  assert.deepEqual(remove, { counts, types: ['offensif'] });
  assert.equal(runeStep(counts, types, 'Puissance', -1), null);
  assert.deepEqual(runeStep({}, [], 'Protection', 1).types, ['defensif']);
});

test('Chaque rune est classée et Déclenchement reste unique même hors quota', () => {
  for (const { family, nom, path } of RUNE_META) {
    assert.ok(RUNE_GROUPS[family] && path, nom);
    const { counts, types } = runeStep({}, [], nom, 1);
    assert.equal(runeTotal(counts), 1);
    assert.equal(runeStep(counts, types, nom, 1) === null, nom === 'Déclenchement');
  }
  assert.equal(runeStep({}, [], 'Inconnue', 1), null);
});

test('Le détail et la simulation du coût utilisent le barème de la ressource et le noyau une seule fois', () => {
  const tariffs = { or: { __noyau: 5, Puissance: 3 }, pm: { __noyau: 0, Puissance: 2 } };
  const costs = (core, resource) => compositionCosts(core, { Puissance: 3, Chance: 0 }, resource, (key, r) => tariffs[r][key]);
  assert.deepEqual(costs(true, 'or'), { parts: [
    { key: '__noyau', name: 'Noyau', n: 1, unit: 5, cost: 5 },
    { key: 'Puissance', name: 'Puissance', n: 3, unit: 3, cost: 9 },
  ], total: 14 });
  assert.equal(costs(false, 'or').total, 9);
  assert.equal(costs(true, 'pm').total, 6);
  assert.deepEqual(costs(true, 'none'), { parts: [], total: 0 });
});

test('Le diagramme montre le nombre exact de cases couvertes sur la table, par pose', () => {
  for (const shape of ZONE_SHAPES) {
    for (let n = 1; n <= 6; n++) {
      const zone = _zoneDims(shape, n);
      const html = zoneDiagram({ ...zone, count: 3 });
      assert.equal(html.match(/M/g).length, _zoneCellCount(zone.shape, zone.w, zone.h));
      assert.match(html, /aria-label="[^"]+par pose · 3 poses"/);
    }
  }
  assert.equal(zoneDiagram(null), '');
  assert.equal(zoneDiagram({ w: 1e6, h: 1e6 }), '');
});

test('Les combinaisons désactivées par le MJ ne masquent aucun réglage indépendant', () => {
  const ids = (s) => computeSheetLines(s).map(l => l.id);
  const regen = { counts: { Protection: 1, Affliction: 1 }, types: ['defensif'] };
  const arme = { counts: { Invocation: 1, Enchantement: 1 } };
  const off = { activeCombos: new Set() };
  assert.ok(ids(regen).includes('regen'));
  assert.ok(!ids({ ...regen, ...off }).includes('regen'));
  assert.ok(ids({ ...regen, ...off }).includes('prot'));
  assert.ok(ids(arme).includes('summon'));
  assert.ok(ids({ ...arme, ...off }).includes('ench'));
  const [prot] = computeSheetLines({ types: ['offensif', 'defensif'], counts: { Protection: 1 }, ...off }).filter(l => l.id === 'prot');
  assert.ok(prot && !prot.drain);
});

test('Déplacement : résistance en ligne pour les autres cibles ; Dispersion transforme le mouvement en zone', () => {
  const lines = (deplMode, n) => computeSheetLines({ counts: { Amplification: 2, Dispersion: n }, ampMode: 'deplacement', deplMode });
  for (const mode of ['push', 'pull']) {
    assert.match(renderSheetLines(lines(mode, 0)), /data-slot="s-depl-resist-row"/);
    assert.deepEqual(lines(mode, 1).filter(l => l.slot === 'zone').map(l => l.id).slice(0, 2), ['amp', 'shape']);
    assert.ok(!lines(mode, 1).some(l => l.id === 'deplmode'));
  }
  assert.doesNotMatch(renderSheetLines(lines('self', 0)), /s-depl-resist-row/);
});

test('Les états supplémentaires restent accessibles sans tiroir de réglage vide', () => {
  const lines = computeSheetLines({ counts: { Enchantement: 2 } });
  const html = renderSheetLines(lines, { ench: { canTune: false, value: '<test>' } }, new Set(['ench']));
  assert.match(html, /data-slot="s-enchant-extra-slots"/);
  assert.match(html, /&lt;test&gt;/);
  assert.doesNotMatch(html, /_toggleLineTune|s-enchant-state-tuning/);
});
