import test from 'node:test';
import assert from 'node:assert/strict';

import {
  traitCapAt, statCapAt, unlockRarity, firstGainRarity,
  ringStatTargets, statPointUse, possibleActions, isMaxed, dismantlePreview,
  snapshotCharUpgradeState, restoreCharUpgradeState,
} from '../assets/js/shared/artisan-logic.js';
import { craftCategoryForItem } from '../assets/js/shared/craft-engine.js';

const DEFAULT_UPGRADE_SETTINGS = {
  trait: { deconstructCost: 0, addTraitFromFragment: 100, overwriteTrait: 200 },
  weapon: { '1H': { 1: 150, 2: 300 }, '2H': { 1: 250, 2: 500, 3: 800, 4: 1200 } },
  amulet: { 1: 200, 2: 400, 3: 800 }, ring: { 1: 250 },
  caps: { weapon1H: 2, weapon2H: 4, amulet: 3, ring: 1,
    traitsPerItem: { arme: 2, Tête: 1, Torse: 1, Pieds: 1, Amulette: 1, Anneau: 1, 'Objet magique': 1 } },
  rarityCaps: { traits: { 1: 1, 2: 1, 3: 2, 4: 2, 5: 3 }, stats: { 1: 0, 2: 2, 3: 3, 4: 4, 5: 4 } },
};
const settings = {
  ...DEFAULT_UPGRADE_SETTINGS,
  caps: { ...DEFAULT_UPGRADE_SETTINGS.caps, weapon1H: 2, weapon2H: 4, weaponTraits1H: 2, weaponTraits2H: 3, amulet: 3, ring: 1,
    traitsPerItem: { ...DEFAULT_UPGRADE_SETTINGS.caps.traitsPerItem, arme: 4 } },
  armor: { 1: 150, 2: 300, 3: 500 },
  rarityCaps: {
    traits: { 1: 1, 2: 2, 3: 3, 4: 4, 5: 4 }, stats: { 1: 1, 2: 2, 3: 3, 4: 4, 5: 4 },
    ring: { traits: { 1: 1, 2: 1, 3: 1, 4: 2, 5: 3 }, stats: { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 } },
    armor: { traits: { 1: 1, 2: 1, 3: 2, 4: 2, 5: 3 }, stats: { 1: 1, 2: 2, 3: 3, 4: 4, 5: 5 } },
  },
};
const sword = rarete => ({ template: 'arme', format: 'Arme 1M CaC Phy.', rarete, traits: ['Tranchant'] });

test('plafonds = minimum famille / rareté et rareté de déblocage', () => {
  assert.equal(traitCapAt(sword(2), 2, settings), 2);
  assert.equal(statCapAt(sword(5), 5, settings), 2, 'une arme 1M reste bornée par sa famille');
  // Le 3ᵉ trait n'existe que pour une 2M (1M plafonne à 2) et se débloque en 3★.
  const twoHand = { template: 'arme', mains: '2 mains', rarete: 1, traits: [] };
  assert.equal(unlockRarity(twoHand, 'traits', 3, settings), 3);
  assert.equal(unlockRarity(sword(1), 'traits', 3, settings), null, 'une 1M n’atteint jamais 3 traits');
});

test('arme : plafond de traits selon le maniement (1M = 2, 2M = 3 au sommet)', () => {
  const oneHand = { template: 'arme', format: 'Arme 1M CaC Phy.', rarete: 5, traits: [] };
  const twoHand = { template: 'arme', mains: '2 mains', rarete: 5, traits: [] };
  assert.equal(traitCapAt(oneHand, 5, settings), 2, 'une arme 1 main plafonne à 2 traits');
  assert.equal(traitCapAt(twoHand, 5, settings), 3, 'une arme 2 mains atteint 3 traits');
});

test('firstGainRarity ignore les raretés qui ne donnent aucun budget', () => {
  assert.equal(firstGainRarity(sword(1), settings), 2);
  assert.equal(firstGainRarity(sword(4), settings), null);
});

test('la reforge n’annonce que des places réellement libres, bonus natifs et ajouts compris', () => {
  const full = { ...sword(1), traits: ['Vigilance', 'Allonge'], statBonuses: { dex: 2 } };
  assert.equal(firstGainRarity(full, settings), null, '2/2 : passer à 2★ ne libère rien');
  const twoHand = { ...full, format: '', mains: '2 mains' };
  assert.equal(firstGainRarity(twoHand, settings), 3, 'le premier gain arrive à 3★');
  assert.equal(firstGainRarity({ ...twoHand, upgrades: { addedTraits: ['Chance'], statBonus: { force: 1 } } }, settings), 4);
});

test('anneau : budget de points par rareté, limité à ses stats natives', () => {
  const base = { slotBijou: 'Anneau', rarete: 1, for: 1, dex: 2 };
  // Seules les stats natives sont des cibles (profondeur, pas de nouvelle stat).
  assert.deepEqual(ringStatTargets(base).map(t => t.id), ['force', 'dexterite']);
  assert.deepEqual(ringStatTargets({ slotBijou: 'Anneau', rarete: 1 }), [], 'pas de stat native → aucune cible');
  // Budget de points ET quota de traits PROPRES à l'anneau, croissants par rareté.
  assert.equal(statCapAt(base, 1, settings), 1);
  assert.equal(statCapAt(base, 3, settings), 3);
  assert.equal(statCapAt(base, 5, settings), 5);
  assert.equal(traitCapAt(base, 3, settings), 1, 'l’anneau garde 1 trait à 3★ (table propre)');
  assert.equal(traitCapAt(base, 5, settings), 3);
});

test('armure : une seule table par rareté, détectée par template (pas par slot)', () => {
  const armor = (r, slot = 'Torse') => ({ template: 'armure', slotArmure: slot, rarete: r, traits: [] });
  // Stats ET traits scalent par la table armure (1★ 1/1 → 5★ 3/3).
  assert.equal(statCapAt(armor(1), 1, settings), 1);
  assert.equal(statCapAt(armor(5), 5, settings), 5); // +1 point par niveau de rareté
  assert.equal(traitCapAt(armor(1), 1, settings), 1);
  assert.equal(traitCapAt(armor(5), 5, settings), 3);
  // Même table quel que soit le slot (Tête, Torse, Pieds…).
  assert.equal(statCapAt(armor(3, 'Tête'), 3, settings), statCapAt(armor(3, 'Pieds'), 3, settings));
  // Stat engine actif : une armure peut recevoir des points (comme l'arme).
  const rich = possibleActions({ traitFragments: {} }, armor(5), { upgrade: settings, gold: 9999 });
  assert.equal(rich.stat, true);
});

test('armure/accessoire : forgeable quel que soit le nom du slot (config par défaut, slots perso)', () => {
  // Config par défaut : slot 'Armure' (hors Tête/Torse/Pieds) → stats ET traits.
  const defaultArmor = { template: 'armure', slotArmure: 'Armure', rarete: 5, traits: [] };
  assert.equal(statCapAt(defaultArmor, 5, settings), 5, 'armure par défaut reçoit le budget de stats');
  assert.equal(traitCapAt(defaultArmor, 5, settings), 3, 'armure par défaut reçoit ses traits');
  // Slot d'armure totalement personnalisé → même moteur unifié.
  const customArmor = { template: 'armure', slotArmure: 'Jambières', rarete: 3, traits: [] };
  assert.equal(statCapAt(customArmor, 3, settings), 3);
  assert.equal(traitCapAt(customArmor, 3, settings), 2);
  // Accessoire à slot perso (hors Anneau) : moteur AMULETTE (stats distinctes),
  // plafond caps.amulet ; quota de traits repli sur « Objet magique ».
  const harmon = { slotBijou: 'Objet harmonisé', rarete: 5, traits: [] };
  // Nombre de stats distinctes = rareté (rarityCaps.amulet ; ici table par défaut
  // 1★→1 … 5★→5, aucune table custom dans `settings`) → 5★ = 5 stats.
  assert.equal(statCapAt(harmon, 5, settings), 5, 'accessoire générique : moteur amulette (stats = rareté)');
  assert.equal(possibleActions({ traitFragments: {} }, harmon, { upgrade: settings, gold: 9999 }).stat, true, 'peut recevoir des stats distinctes');
  // min(traitsPerItem['Objet magique']=1, rarityCap traits@5=4) = 1.
  assert.equal(traitCapAt(harmon, 5, settings), 1, 'repli quota « Objet magique »');
});

test('amulette : nb de stats = rareté, réglable par aventure (rarityCaps.amulet)', () => {
  const amulet = r => ({ slotBijou: 'Amulette', rarete: r, traits: [] });
  // Table par défaut (settings n'en définit aucune) : 1★→1 … 5★→5.
  assert.equal(statCapAt(amulet(1), 1, settings), 1);
  assert.equal(statCapAt(amulet(3), 3, settings), 3);
  assert.equal(statCapAt(amulet(5), 5, settings), 5);
  // Table custom par aventure : le MJ peut resserrer l'échelle.
  const tight = { ...settings, rarityCaps: { ...settings.rarityCaps, amulet: { stats: { 1: 0, 2: 1, 3: 2, 4: 2, 5: 3 } } } };
  assert.equal(statCapAt(amulet(1), 1, tight), 0);
  assert.equal(statCapAt(amulet(5), 5, tight), 3);
});

test('armure non améliorable pour l aventure (armorUpgradable: false) → aucun levier', () => {
  const armor = r => ({ template: 'armure', slotArmure: 'Torse', rarete: r, traits: ['Solide'] });
  const off = { ...settings, armorUpgradable: false };
  // Plus aucun budget : stats et traits à 0.
  assert.equal(statCapAt(armor(5), 5, off), 0);
  assert.equal(traitCapAt(armor(5), 5, off), 0);
  // Aucune action d'amélioration ; le démantèlement reste permis.
  const acts = possibleActions({ traitFragments: {} }, armor(5), { upgrade: off, gold: 9999, reforgeEval: { ok: true } });
  assert.equal(acts.addTrait, false);
  assert.equal(acts.replaceTrait, false);
  assert.equal(acts.stat, false);
  assert.equal(acts.reforge, false);
  assert.equal(acts.dismantle, true, 'démantèlement toujours possible');
  // Une amulette dans la même aventure reste améliorable (flag ciblé armure).
  assert.equal(statCapAt({ slotBijou: 'Amulette', rarete: 3 }, 3, off), 3);
});

test('actions possibles respectent fragments, or, mode MJ et gain de reforge', () => {
  const char = { traitFragments: { arme: { Froid: 1 } } };
  const item = sword(1);
  assert.equal(possibleActions(char, item, { upgrade: settings, gold: 0, reforgeEval: { ok: true } }).addTrait, false);
  const rich = possibleActions(char, item, { upgrade: settings, gold: 1000, reforgeEval: { ok: true } });
  assert.equal(rich.addTrait, false, 'le seul slot 1★ est déjà occupé');
  assert.equal(rich.stat, true);
  assert.equal(rich.reforge, true);
  assert.equal(possibleActions(char, item, { upgrade: settings, gold: 0, freeMode: true }).stat, true);
});

test('les statistiques natives consomment déjà le potentiel de l objet', () => {
  const char = { traitFragments: {} };
  const oneNativePoint = { ...sword(3), for: 1 };
  const fullAtAcquisition = { ...sword(3), for: 1, dex: 1 };
  const mixed = { ...sword(3), for: 1, upgrades: { statBonus: { dex: 1 } } };

  assert.equal(statPointUse(oneNativePoint), 1);
  assert.equal(possibleActions(char, oneNativePoint, { upgrade: settings, gold: 9999 }).stat, true);
  assert.equal(statPointUse(fullAtAcquisition), 2);
  assert.equal(possibleActions(char, fullAtAcquisition, { upgrade: settings, gold: 9999, freeMode: true }).stat, false);
  assert.equal(statPointUse(mixed), 2);
  assert.equal(possibleActions(char, mixed, { upgrade: settings, gold: 9999 }).stat, false);
  assert.equal(statPointUse({ slotBijou: 'Anneau', for: 2 }), 2, 'l’anneau compte ses stats natives dans le budget');
});

test('isMaxed tient compte du prochain gain de rareté', () => {
  const item = { ...sword(4), upgrades: { statBonus: { for: 2 }, addedTraits: ['A', 'B', 'C'] } };
  assert.equal(isMaxed({}, item, { upgrade: settings, gold: 0 }), true);
});

test('aperçu démontage sépare récupérable / perdu et borne la recette au palier 3', () => {
  const item = { ...sword(5), traits: ['Tranchant', 'Signature'], nonRecyclableTraits: ['Signature'] };
  const craft = { recycleFraction: 0.5, quantiteParPalier: { 3: 8 }, recipes: { armeCaC: { 3: { itemId: 'fer', quantite: 8 } } } };
  const preview = dismantlePreview(item, settings, craft);
  assert.equal(preview.tier, 3);
  assert.deepEqual(preview.recoveredTraits, ['Tranchant']);
  assert.deepEqual(preview.lostTraits, ['Signature']);
  assert.deepEqual(preview.materials, [{ itemId: 'fer', quantite: 4 }]);
});

test('Objet magique ne réutilise pas la recette des anneaux', () => {
  assert.equal(craftCategoryForItem({ slotBijou: 'Objet magique' }), null);
});

test('rollback Artisan : snapshot/restore annule une mutation optimiste (champs ciblés)', () => {
  const char = {
    id: 'c1',
    inventaire: [{ itemId: 'x', nom: 'Amulette', upgrades: { statBonus: { for: 1 } } }],
    traitFragments: { Amulette: { Froid: 2 } },
    compte: { recettes: [], depenses: [{ label: 'achat', montant: 100 }] },
    activeBuildId: 'b1',
    autreChamp: 'hors périmètre',
  };
  const snap = snapshotCharUpgradeState(char);
  // Mutation optimiste type Artisan : +1 stat distincte, fragment consommé, or débité.
  char.inventaire[0].upgrades.statBonus.dex = 1;
  char.traitFragments.Amulette.Froid = 1;
  char.compte.depenses.push({ label: 'Artisan', montant: 200 });
  char.activeBuildId = 'b2';
  // Échec d'écriture dur → rollback.
  restoreCharUpgradeState(char, snap);
  assert.deepEqual(char.inventaire[0].upgrades.statBonus, { for: 1 }, 'stat ajoutée annulée');
  assert.equal(char.traitFragments.Amulette.Froid, 2, 'fragment restauré');
  assert.equal(char.compte.depenses.length, 1, 'dépense annulée');
  assert.equal(char.activeBuildId, 'b1', 'build actif restauré');
  assert.equal(char.autreChamp, 'hors périmètre', 'champs hors périmètre jamais touchés');
});

test('rollback Artisan : le snapshot est un clone profond indépendant', () => {
  const char = { inventaire: [{ nom: 'A' }] };
  const snap = snapshotCharUpgradeState(char);
  char.inventaire[0].nom = 'B';          // mutation APRÈS le snapshot
  assert.equal(snap.inventaire[0].nom, 'A', 'le snapshot ne partage pas la référence (sinon rollback inutile)');
  restoreCharUpgradeState(char, snap);
  assert.equal(char.inventaire[0].nom, 'A', 'restauré depuis le snapshot');
  char.inventaire[0].nom = 'C';          // le snapshot reste réutilisable (reclone à chaque restore)
  assert.equal(snap.inventaire[0].nom, 'A', 'restore reclone, snapshot intact');
});
