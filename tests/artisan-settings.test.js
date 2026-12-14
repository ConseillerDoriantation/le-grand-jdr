import test from 'node:test';
import assert from 'node:assert/strict';

import { mergeArtisanSettings, splitArtisanSettings, diffArtisanSettings } from '../assets/js/shared/artisan-settings-model.js';
import { applyEconomyPreset } from '../assets/js/shared/artisan-presets.js';
import { simulateArtisan } from '../assets/js/shared/artisan-sim.js';
import { statCapAt, traitCapAt, possibleActions } from '../assets/js/shared/artisan-logic.js';
import fs from 'node:fs';

const source = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');

test('artisanat : fusion puis découpe conservent les deux documents et les conversions', () => {
  const craft = {
    custom: 'préservé', maxTier: 2, refundFractionOnFail: .25, recycleFraction: .75,
    recipes: { armeCaC: { 1: { itemId: 'fer1', quantite: 7 } } },
  };
  const upgrade = {
    custom: 'préservé', refundUpgradeRatio: .4,
    trait: { deconstructCost: 30, extractAllTraits: true },
    caps: { weapon1H: 3, traitsPerItem: { 'Tête': 1, 'Torse': 2, 'Pieds': 3 } },
    weapon: { '1H': { 1: 100, 2: 220, 3: 360 } },
  };
  const merged = mergeArtisanSettings(craft, upgrade);
  assert.equal(merged.craft.fail, 25);
  assert.equal(merged.dis.pct, 75);
  assert.equal(merged.resale.pct, 40);
  const split = splitArtisanSettings(merged, craft, upgrade);
  assert.equal(split.craft.custom, 'préservé');
  assert.equal(split.upgrade.custom, 'préservé');
  assert.equal(split.craft.refundFractionOnFail, .25);
  assert.equal(split.craft.recycleFraction, .75);
  assert.equal(split.upgrade.refundUpgradeRatio, .4);
  assert.deepEqual(split.craft.recipes.armeCaC[1], { itemId: 'fer1', quantite: 7 });
  assert.deepEqual(split.upgrade.caps.traitsPerItem, { 'Tête': 1, 'Torse': 2, 'Pieds': 3, arme: 2, 'Amulette': 1, 'Anneau': 1, 'Objet magique': 1 });
});

test('artisanat : l’activation et les réglages des armures restent propres à chaque aventure', () => {
  const legacy = {
    armorUpgradable: false,
    armor: { 1: 125 },
    amulet: { 1: 180, 2: 360, 3: 600, 4: 950, 5: 1400 },
    ring: { 1: 250, 2: 375, 3: 700, 4: 1000, 5: 1400 }, // grille dense : l'anneau est désormais normalisé (cf. refonte ring main)
    caps: { armorStatMax: 2 },
    rarityCaps: {
      armor: { stats: { 2: 4 }, traits: { 2: 0 } },
      ring: { stats: { 2: 3 }, traits: { 2: 1 } },
      amulet: { stats: { 2: 3 } },
    },
  };
  const draft = mergeArtisanSettings({}, legacy);
  assert.equal(draft.up.armorUpgradable, false);
  assert.equal(draft.up.armorStatMax, 2);
  assert.equal(draft.up.armorPrices[1], 125);
  assert.equal(draft.up.armorPrices[2], 300);
  assert.equal(draft.up.rcap.armor.stats[2], 4);
  assert.equal(draft.up.rcap.armor.traits[2], 0);
  assert.equal(draft.up.rcap.amulet.stats[2], 3, 'amulette : plafond par rareté éditable dans la vue');
  assert.equal(draft.up.rcap.amulet.stats[5], 5, 'amulette : défaut 5★ → 5 complété');
  assert.equal(splitArtisanSettings(draft, {}, legacy).upgrade.armorUpgradable, false);
  assert.equal(mergeArtisanSettings().up.armorUpgradable, true, 'autre aventure, sans option enregistrée');

  draft.up.armorUpgradable = true;
  draft.up.armorStatMax = 1;
  draft.up.armorPrices[2] = 420;
  draft.up.rcap.armor.traits[2] = 2;
  const { upgrade } = splitArtisanSettings(draft, {}, legacy);
  assert.equal(upgrade.caps.armorStatMax, 1);
  assert.deepEqual(upgrade.rarityCaps.ring, legacy.rarityCaps.ring);
  assert.equal(upgrade.rarityCaps.amulet.stats[2], 3, 'amulette : override MJ conservé');
  assert.equal(upgrade.rarityCaps.amulet.stats[5], 5, 'amulette : échelle par défaut 1★→1 … 5★→5 complétée');
  assert.equal(upgrade.ring[2], 375);
  assert.equal(upgrade.amulet[4], 950);
  const reopened = mergeArtisanSettings({}, upgrade).up;
  assert.equal(reopened.armorUpgradable, true);
  assert.deepEqual(reopened.armorPrices, draft.up.armorPrices);
  assert.deepEqual(reopened.rcap.armor, draft.up.rcap.armor);
  assert.equal(legacy.armorUpgradable, false, 'les réglages source ne sont pas mutés');
});

test('artisanat : le simulateur respecte les plafonds d’armure utilisés en jeu et le réglage d’activation', () => {
  const options = { category: 'armureLegere', rarity: 2 };
  const armor = { template: 'armure', typeArmure: 'Légère', slotArmure: 'Torse', rarete: 2 };
  const weapon = { category: 'armeCaC', rarity: 2 };
  const craft = { maxTier: 2, recipes: { armureLegere: { 2: { itemId: 'cuir', quantite: 10 } } } };
  const draft = mergeArtisanSettings(craft, {
    rarityCaps: { stats: { 2: 0 }, traits: { 2: 0 }, armor: { stats: { 2: 3 }, traits: { 2: 2 } } },
    armor: { 1: 120, 2: 180, 3: 220 },
    reforge: { enabled: true },
  });
  const enabled = simulateArtisan(draft, options);
  const { upgrade } = splitArtisanSettings(draft);
  assert.equal(enabled.statCount, statCapAt(armor, 2, upgrade));
  assert.equal(enabled.traitCount, traitCapAt(armor, 2, upgrade));
  assert.equal(enabled.statCost, 520);
  assert.equal(enabled.reforge.applicable, true);
  const beforeWeapon = simulateArtisan(draft, weapon);

  draft.up.armorUpgradable = false;
  const disabled = simulateArtisan(draft, options);
  const actions = possibleActions({}, armor, { upgrade: splitArtisanSettings(draft).upgrade, gold: 9999, reforgeEval: { ok: true } });
  assert.equal(disabled.armorBlocked, true);
  assert.equal(disabled.statCount, 0);
  assert.equal(disabled.traitCount, 0);
  assert.equal(disabled.upgradeTotal, 0);
  assert.equal(disabled.reforge.applicable, actions.reforge);
  assert.equal(disabled.reforge.applicable, false);
  assert.equal(disabled.craftable, true);
  assert.deepEqual(disabled.dismantle, enabled.dismantle);
  assert.deepEqual(simulateArtisan(draft, weapon), beforeWeapon);
});

test('artisanat : l’amulette suit la rareté dans le simulateur ET le moteur (1★→1 … 5★→5)', () => {
  const draft = mergeArtisanSettings({}, {});
  const { upgrade } = splitArtisanSettings(draft);
  const amulet = r => ({ slotBijou: 'Amulette', rarete: r, traits: [] });
  for (const r of [1, 2, 3, 4, 5]) {
    const sim = simulateArtisan(draft, { category: 'amulette', rarity: r });
    assert.equal(sim.statCount, r, `amulette ${r}★ → ${r} stats dans le simulateur`);
    assert.equal(statCapAt(amulet(r), r, upgrade), r, `amulette ${r}★ → ${r} stats dans le moteur`);
  }
  // Échelle resserrée par le MJ : simulateur et moteur suivent.
  draft.up.rcap.amulet.stats = { 1: 0, 2: 1, 3: 2, 4: 2, 5: 3 };
  const { upgrade: tight } = splitArtisanSettings(draft);
  assert.equal(simulateArtisan(draft, { category: 'amulette', rarity: 5 }).statCount, 3);
  assert.equal(statCapAt(amulet(5), 5, tight), 3);
});

test('intégration post-merge : chaque famille garde son modèle de plafond dans une même config', () => {
  // La fusion a combiné 3 modèles de plafond : armure/amulette par rareté (tables
  // dédiées), anneau = budget (stats natives comprises), arme = grille bornée par
  // la rareté. Ils doivent coexister sans interférence dans une même aventure.
  const d = mergeArtisanSettings({}, {});
  const stat = (category, rarity, format = 'w1') => simulateArtisan(d, { category, format, rarity }).statCount;
  // 5★ : chaque famille atteint son propre plafond distinct.
  assert.equal(stat('amulette', 5), 5, 'amulette = rareté (table dédiée)');
  assert.equal(stat('armureLegere', 5), 5, 'armure = rareté (table dédiée)');
  assert.equal(stat('anneau', 5), 4, 'anneau = budget 5 − 1 stat native');
  assert.equal(stat('armeCaC', 5, 'w1'), 2, 'arme 1M bornée par sa grille (2)');
  assert.equal(stat('armeCaC', 5, 'w2'), 4, 'arme 2M bornée par la rareté (4)');
  // 1★ : l'amulette garde 1 (sa table), les autres à leur plancher.
  assert.equal(stat('amulette', 1), 1);
  assert.equal(stat('anneau', 1), 0);
  assert.equal(stat('armeCaC', 1, 'w1'), 0);
});

test('artisanat : la grille de coût amulette offre 5 cases éditables par défaut (4e/5e points tarifés)', () => {
  const draft = mergeArtisanSettings({}, {});
  assert.equal(draft.up.grids.amulette.prices.length, 5, 'cinq cases de coût = un prix par stat jusqu’à 5★');
  const { upgrade } = splitArtisanSettings(draft);
  assert.ok(upgrade.amulet[4] > 0 && upgrade.amulet[5] > 0, 'les 4e et 5e points sont tarifés, pas laissés au repli par défaut');
});

test('artisanat : le plafond charge, complète ou tronque la grille et suit le nombre de cases', () => {
  const expanded = mergeArtisanSettings({}, { caps: { weapon1H: 4 }, weapon: { '1H': { 1: 100, 2: 200 } } });
  assert.deepEqual(expanded.up.grids.w1.prices, [100, 200, 300, 400]);
  expanded.up.grids.w1.prices.splice(2);
  const split = splitArtisanSettings(expanded);
  assert.equal(split.upgrade.caps.weapon1H, 2);
  assert.deepEqual(split.upgrade.weapon['1H'], { 1: 100, 2: 200 });
  const truncated = mergeArtisanSettings({}, { caps: { weapon2H: 2 }, weapon: { '2H': { 1: 10, 2: 20, 3: 30 } } });
  assert.deepEqual(truncated.up.grids.w2.prices, [10, 20]);
});

test('artisanat : un preset ne touche ni recettes, ni disciplines, ni plafonds', () => {
  const merged = mergeArtisanSettings({ recipes: { armeCaC: { 1: { itemId: 'fer' } } } }, {});
  const before = structuredClone(merged);
  const rare = applyEconomyPreset(merged, 'rare');
  assert.deepEqual(rare.recipes, before.recipes);
  assert.deepEqual(rare.disc, before.disc);
  assert.deepEqual(rare.cats, before.cats);
  assert.deepEqual(rare.up.slots, before.up.slots);
  assert.deepEqual(rare.up.rcap, before.up.rcap);
  assert.equal(rare.craft.dd[1], before.craft.dd[1] + 2);
  assert.equal(rare.dis.pct, 25);
  assert.notEqual(rare.up.traitAdd, before.up.traitAdd);
});

test('artisanat : simulateur applique minimum des plafonds et arrondis métier', () => {
  const merged = mergeArtisanSettings({
    maxTier: 2, refundFractionOnFail: .5, recycleFraction: .5,
    recipes: { armeCaC: { 3: { itemId: 'fer3', quantite: 15 } } },
  }, { reforge: { materialPercent: 50 }, caps: { weapon2H: 4 } });
  merged.up.rcap.stats[3] = 2;
  const sim = simulateArtisan(merged, { category: 'armeCaC', format: 'w2', rarity: 3, materialNames: { fer3: 'Minerai ★★★' } });
  assert.equal(sim.craftable, false, 'au-delà de maxTier');
  assert.equal(sim.statCount, 2, 'minimum plafond famille/rareté');
  assert.equal(sim.failRefund, 7, 'échec arrondi inférieur');
  assert.equal(sim.dismantle.quantity, 7, 'démontage arrondi inférieur');
  assert.equal(sim.reforge.quantity, 8, 'reforge arrondie au plus proche');
  const magic = simulateArtisan(merged, { category: 'objmag', rarity: 5 });
  assert.equal(magic.craftable, false);
  assert.equal(magic.dismantle.quantity, 0);
});

test('artisanat : le diff expose chaque chemin modifié', () => {
  const before = mergeArtisanSettings({}, {});
  const after = structuredClone(before);
  after.craft.dd[2] = 19;
  after.up.grids.w1.prices[0] = 175;
  const paths = diffArtisanSettings(before, after).map(entry => entry.path);
  assert.deepEqual(paths.sort(), ['craft.dd.2', 'up.grids.w1.prices.0']);
});

test('artisanat : la Boutique expose une seule entrée et les anciens appels deviennent des alias', () => {
  const shop = source('../assets/js/features/shop.js');
  const craft = source('../assets/js/shared/craft-settings.js');
  const upgrade = source('../assets/js/shared/upgrade-settings.js');
  assert.equal(shop.match(/opt\('openArtisanStg', 'Artisanat'/g)?.length, 1);
  assert.doesNotMatch(shop, /openUpgradeStg:/);
  assert.doesNotMatch(shop, /openCraftStg:/);
  assert.match(craft, /openArtisanSettings\('fabriquer'\)/);
  assert.match(upgrade, /openArtisanSettings\('ameliorer'\)/);
});

test('artisanat : la modale ne sauvegarde que les documents modifiés et protège le brouillon', () => {
  const settings = source('../assets/js/shared/artisan-settings.js');
  assert.match(settings, /same\(previous\.craft, craft\) \? null : saveCraftSettings\(craft\)/);
  assert.match(settings, /same\(previous\.upgrade, upgrade\) \? null : saveUpgradeSettings\(upgrade\)/);
  assert.match(settings, /draftAdventureId !== getCurrentAdventureId\(\)/);
  assert.match(settings, /role="switch" aria-label="Armures améliorables"[^>]+data-path="up\.armorUpgradable"/);
  assert.match(settings, /up\.rcap\.amulet\.stats/); // ligne admin amulette par rareté (1★→1 … 5★→5)
  assert.match(settings, /setModalCloseGuard\(closeGuard\)/);
  assert.match(settings, /artisan\.settings\.\$\{STATE\.adventure\?\.id/);
  for (const tab of ['bases', 'fabriquer', 'ameliorer', 'reforger', 'demonter']) assert.match(settings, new RegExp(`id: '${tab}'`));
});

test('artisanat : le démontage réel partage matériaux, coût et règle des traits', () => {
  const artisan = source('../assets/js/features/artisan.js');
  const vtt = source('../assets/js/features/vtt/vtt-mini-fiche.js');
  assert.match(artisan, /craftRecycleQty\(requirement\.quantite, craftCfg\)/);
  assert.match(artisan, /inv\.concat\(returned\)/);
  assert.match(artisan, /op\.trait \? \[op\.trait\] : \[\]/);
  assert.match(vtt, /upgradeCfg\.trait\?\.deconstructCost/);
  assert.match(vtt, /Quel trait veux-tu récupérer/);
  assert.match(vtt, /traits = \[itemTraits\[selectedIndex\]\]/);
  assert.doesNotMatch(vtt, /const traits = upgradeCfg\.trait\?\.extractAllTraits \? itemTraits : itemTraits\.slice\(0, 1\)/);
  assert.match(vtt, /compte: c\.compte/);
});

test('anneau : les 5 paliers facturés par l’Atelier sont affichés, modifiables et enregistrés', () => {
  // Ce que l'Atelier lit (getUpgradeSettings fusionne les défauts) : 5 paliers.
  const stored = { ring: { 1: 250, 2: 450, 3: 700, 4: 1000, 5: 1400 } };
  const merged = mergeArtisanSettings({}, stored);
  assert.deepEqual(merged.up.grids.anneau.prices, [250, 450, 700, 1000, 1400]);
  merged.up.grids.anneau.prices[2] = 650;
  const split = splitArtisanSettings(merged, {}, stored);
  assert.deepEqual(split.upgrade.ring, { 1: 250, 2: 450, 3: 650, 4: 1000, 5: 1400 }, 'plus de troncature au 1ᵉʳ palier');
  // Réinitialisation : les vrais défauts, pas une progression inventée.
  assert.deepEqual(mergeArtisanSettings({}, {}).up.grids.anneau.prices, [250, 450, 700, 1000, 1400]);
  // Rareté qui autorise plus de points → paliers supplémentaires visibles.
  const wide = mergeArtisanSettings({}, { ...stored, rarityCaps: { ring: { stats: { 5: 7 } } } });
  assert.equal(wide.up.grids.anneau.prices.length, 7);
});

test('simulateur : anneau type (1 stat native) facturé comme l’Atelier', () => {
  const view = mergeArtisanSettings({}, { ring: { 1: 250, 2: 450, 3: 700, 4: 1000, 5: 1400 } });
  // Rareté 3 : budget 3 points dont 1 natif → 2 améliorations aux paliers 2 et 3.
  const r3 = simulateArtisan(view, { category: 'anneau', rarity: 3 });
  assert.equal(r3.family, 'anneau');
  assert.equal(r3.statCount, 2);
  assert.equal(r3.upgradeTotal - r3.traitCount * view.up.traitAdd, 450 + 700);
});

test('anneau : mode Manuel / Progression enregistré comme les autres grilles', () => {
  const stored = { ring: { 1: 200, 2: 400, 3: 800, 4: 1600, 5: 3200 }, pricing: { ring: { mode: 'formule', base: 200, mult: 2 } } };
  const merged = mergeArtisanSettings({}, stored);
  assert.equal(merged.up.grids.anneau.mode, 'formule');
  assert.equal(merged.up.grids.anneau.mult, 2);
  const split = splitArtisanSettings(merged, {}, stored);
  assert.deepEqual(split.upgrade.pricing.ring, { mode: 'formule', base: 200, mult: 2 });
  assert.deepEqual(split.upgrade.ring, stored.ring);
});
