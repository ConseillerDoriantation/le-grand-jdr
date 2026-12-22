import test from 'node:test';
import assert from 'node:assert/strict';
import { getMaitriseBonus, masteryMatches } from '../assets/js/shared/char-stats.js';
import { attackParts } from '../assets/js/shared/spell-attack.js';
import { healingParts } from '../assets/js/shared/spell-healing.js';

const char = (maitrises, extra = {}) => ({ maitrises, ...extra });

test('masteryMatches : casse et accents ignorés, pluriel simple toléré', () => {
  const c = char([]);
  assert.equal(masteryMatches(c, { sousType: 'Épée Longue' }, { typeArme: 'epee longue' }), true);
  assert.equal(masteryMatches(c, { typeArme: 'EPÉE  LONGUE ' }, { typeArme: 'Épée longue' }), true);
  assert.equal(masteryMatches(c, { sousType: 'Épée longue' }, { typeArme: 'Épées longues' }), true);
  assert.equal(masteryMatches(c, { sousType: "Hache d’armes" }, { typeArme: "Hache d'arme" }), true);
});

test('masteryMatches : égalité stricte, pas de simple inclusion', () => {
  const c = char([]);
  assert.equal(masteryMatches(c, { sousType: 'Lance-pierre' }, { typeArme: 'Lance' }), false);
  assert.equal(masteryMatches(c, { sousType: 'Lance' }, { typeArme: 'Lance-pierre' }), false);
  assert.equal(masteryMatches(c, { sousType: 'Lance-pierre' }, { typeArme: 'Lances' }), false);
  assert.equal(masteryMatches(c, { sousType: 'Épée longue' }, { typeArme: 'Épée' }), false);
  assert.equal(masteryMatches(c, { sousType: 'Épée' }, { typeArme: 'Épée longue' }), false);
  assert.equal(masteryMatches(c, { sousType: 'Arc' }, { typeArme: 'Arbalète' }), false);
});

test('masteryMatches : libellés historiques (nom/name) et maniement générique', () => {
  const c = char([]);
  assert.equal(masteryMatches(c, { sousType: 'Dague' }, { nom: 'Dague' }), true);
  assert.equal(masteryMatches(c, { sousType: 'Dague' }, { name: 'Dagues' }), true);
  // Un ancien libellé de maniement ne désigne aucun type, d'un côté comme de l'autre.
  const legacy = { format: 'Arme 1M CaC Phy.' };
  assert.equal(masteryMatches(c, legacy, { typeArme: 'Arme 1M CaC Phy.' }), false);
  assert.equal(masteryMatches(c, { sousType: 'Maniement 2M' }, { typeArme: 'Maniement 2M' }), false);
  assert.equal(masteryMatches(c, { ...legacy, sousType: 'Dague' }, { typeArme: 'Dague' }), true);
  assert.equal(masteryMatches(c, { sousType: 'Dague' }, { typeArme: 'Arme 1M CaC Phy.', nom: 'Dague' }), false);
});

test('masteryMatches : type canonique via la liste des formats', () => {
  const c = char([]);
  const formats = [{ id: 'f-epee', label: 'Épée' }, { id: 'f-arc', label: 'Arc' }];
  assert.equal(masteryMatches(c, { formatId: 'f-epee' }, { typeArme: 'epee' }, formats), true);
  assert.equal(masteryMatches(c, { format: 'f-arc' }, { typeArme: 'Arcs' }, formats), true);
  // Sans formats, un identifiant n'est pas un type.
  assert.equal(masteryMatches(c, { formatId: 'f-epee' }, { typeArme: 'Épée' }), false);
  assert.equal(masteryMatches(c, { format: 'f-epee' }, { typeArme: 'Épée' }), false);
  // Sans formats, le format saisi comme type reste lu (compat).
  assert.equal(masteryMatches(c, { format: 'Épée' }, { typeArme: 'Épée' }), true);
  // Le sous-type saisi reste un candidat à côté du type canonique.
  assert.equal(masteryMatches(c, { formatId: 'f-epee', sousType: 'Rapière' }, { typeArme: 'Rapière' }, formats), true);
  assert.equal(masteryMatches(c, { formatId: 'f-epee', sousType: 'Arc' }, { typeArme: 'Arc' }, formats), false);
  // Formats mal formés : ignorés sans planter.
  assert.equal(masteryMatches(c, { format: 'Épée' }, { typeArme: 'Épée' }, null), true);
  assert.equal(masteryMatches(c, { format: 'Épée' }, { typeArme: 'Épée' }, [null, 42, 'x']), true);
});

test('masteryMatches : repli inventaire seulement pour le même objet', () => {
  const inventaire = [{ id: 'i1', nom: 'Arc court', sousType: 'Arc' }, { nom: 'Arc court', sousType: 'Arc' }];
  const c = char([], { inventaire });
  const arc = { typeArme: 'Arc' };
  assert.equal(masteryMatches(c, { id: 'i1', nom: 'Autre nom', sourceInvIndex: 0 }, arc), true, 'même id');
  assert.equal(masteryMatches(c, { id: 'i2', nom: 'Arc court', sourceInvIndex: 0 }, arc), false, 'id différent');
  assert.equal(masteryMatches(c, { nom: 'arc  COURT', sourceInvIndex: 1 }, arc), true, 'même nom');
  assert.equal(masteryMatches(c, { nom: 'Dague', sourceInvIndex: 1 }, arc), false, 'autre objet');
  assert.equal(masteryMatches(c, { sourceInvIndex: 1 }, arc), false, 'rien pour identifier');
  assert.equal(masteryMatches(c, { nom: 'Arc court', sourceInvIndex: 5 }, arc), false, 'index hors bornes');
  assert.equal(masteryMatches(c, { nom: 'Arc court', sourceInvIndex: -1 }, arc), false);
  assert.equal(masteryMatches(c, { nom: 'Arc court', sourceInvIndex: '1' }, arc), false, 'index non entier');
  // L'objet porte déjà un type : l'inventaire n'est pas consulté.
  assert.equal(masteryMatches(c, { nom: 'Arc court', sousType: 'Dague', sourceInvIndex: 1 }, arc), false);
  assert.equal(masteryMatches({ inventaire: null }, { nom: 'Arc court', sourceInvIndex: 1 }, arc), false);
});

test('masteryMatches : valeurs nulles ou mal formées', () => {
  const item = { sousType: 'Dague' };
  for (const m of [null, undefined, 'Dague', 3, {}, { typeArme: '' }, { typeArme: '   ' }, { typeArme: {} }, { typeArme: ['Dague'] }]) {
    assert.equal(masteryMatches({}, item, m), false, JSON.stringify(m));
  }
  for (const it of [null, undefined, 'Dague', {}, { sousType: null }, { sousType: {} }]) {
    assert.equal(masteryMatches({}, it, { typeArme: 'Dague' }), false, JSON.stringify(it));
  }
  assert.equal(masteryMatches(null, item, { typeArme: 'Dague' }), true, 'personnage absent toléré');
  assert.equal(masteryMatches({}, { sousType: 42 }, { typeArme: 42 }), true, 'nombre comparé comme texte');
});

test('getMaitriseBonus : meilleure maîtrise, sans cumul', () => {
  const c = char([{ typeArme: 'Arc', niveau: 2 }, { typeArme: 'Arcs', niveau: 4 }, { typeArme: 'Dague', niveau: 5 }]);
  assert.equal(getMaitriseBonus(c, { sousType: 'Arc' }), 4);
  assert.equal(getMaitriseBonus(c, { sousType: 'Arc', typeArme: 'Dague' }), 5, 'objet à deux types');
  assert.equal(getMaitriseBonus(c, { sousType: 'Arbalète' }), 0);
});

test('getMaitriseBonus : rang borné 0–5 et niveaux mal formés', () => {
  const lvl = niveau => getMaitriseBonus(char([{ typeArme: 'Dague', niveau }]), { sousType: 'Dague' });
  assert.equal(lvl(0), 0);
  assert.equal(lvl(1), 1);
  assert.equal(lvl(5), 5);
  assert.equal(lvl(6), 5);
  assert.equal(lvl(99), 5);
  assert.equal(lvl(-3), 0);
  assert.equal(lvl('3'), 3);
  assert.equal(lvl('2.9'), 2);
  assert.equal(lvl('abc'), 0);
  assert.equal(lvl(null), 0);
  assert.equal(lvl(undefined), 0);
  assert.equal(lvl(NaN), 0);
  // Un niveau invalide ne masque pas une autre maîtrise valide.
  const c = char([{ typeArme: 'Dague', niveau: 'x' }, { typeArme: 'Dagues', niveau: 3 }]);
  assert.equal(getMaitriseBonus(c, { sousType: 'Dague' }), 3);
});

test('getMaitriseBonus : personnage ou maîtrises mal formés', () => {
  const item = { sousType: 'Dague' };
  assert.equal(getMaitriseBonus(null, item), 0);
  assert.equal(getMaitriseBonus(undefined, item), 0);
  assert.equal(getMaitriseBonus({}, item), 0);
  assert.equal(getMaitriseBonus({ maitrises: null }, item), 0);
  assert.equal(getMaitriseBonus({ maitrises: {} }, item), 0, 'ancien format objet');
  assert.equal(getMaitriseBonus({ maitrises: 'Dague' }, item), 0);
  assert.equal(getMaitriseBonus({ maitrises: [null, 3, { typeArme: 'Dague', niveau: 2 }] }, item), 2);
  assert.equal(getMaitriseBonus(char([{ typeArme: 'Dague', niveau: 2 }]), null), 0);
  assert.equal(getMaitriseBonus(char([{ typeArme: 'Dague', niveau: 2 }])), 0);
});

test('getMaitriseBonus et masteryMatches partagent la même décision', () => {
  const formats = [{ id: 'f-lance', label: 'Lance' }];
  const maitrises = [
    { typeArme: 'Lance', niveau: 3 }, { typeArme: 'Lance-pierre', niveau: 1 },
    { nom: 'Lances', niveau: 4 }, { typeArme: 'Arme 2M CaC Phy.', niveau: 5 },
  ];
  const c = char(maitrises);
  for (const item of [{ formatId: 'f-lance' }, { sousType: 'Lance-pierre' }, { format: 'Arme 2M CaC Phy.' }, {}]) {
    const expected = Math.max(0, ...maitrises
      .filter(m => masteryMatches(c, item, m, formats))
      .map(m => Math.min(5, parseInt(m.niveau, 10) || 0)));
    assert.equal(getMaitriseBonus(c, item, formats), expected, JSON.stringify(item));
  }
  assert.equal(getMaitriseBonus(c, { formatId: 'f-lance' }, formats), 4);
  assert.equal(getMaitriseBonus(c, { sousType: 'Lance-pierre' }, formats), 1);
  assert.equal(getMaitriseBonus(c, { format: 'Arme 2M CaC Phy.' }, formats), 0);
});

test('Sorts : la maîtrise de l’arme en main s’ajoute toujours aux dégâts', () => {
  const c = {
    stats: { force: 10, dexterite: 10, intelligence: 10, sagesse: 10 },
    equipement: { 'Main principale': { nom: 'Arc long', sousType: 'Arc', degats: '1d8' } },
    maitrises: [{ typeArme: 'Arcs', niveau: 3 }],
  };
  const s = { degats: '1d8', degatsStat: 'none', toucherStat: 'none' };
  assert.equal(attackParts(s, c).mastery, 3);
  assert.equal(attackParts(s, c).formula, '1d8+3');
  assert.equal(attackParts({ ...s, maitriseActive: false }, c).mastery, 0);
});

test('Sorts : une famille liée par son identifiant prime sur un ancien libellé de la boutique', () => {
  const c = {
    stats: { intelligence: 10 },
    equipement: { 'Main principale': { nom: 'Flamme', formatId: 'w1', sousType: 'Arc', degats: '1d8' } },
    maitrises: [{ typeArme: 'Arcs', niveau: 5 }, { typeArme: 'Bâtons', niveau: 2 }],
  };
  const formats = [{ id: 'w1', label: 'Bâton' }, { id: 'w2', label: 'Arc' }];
  const s = { degatsStat: 'intelligence' };
  assert.equal(attackParts(s,c,{formats}).formula, '1d8+2');
  assert.equal(healingParts(s,c,{formats,magic:true}).formula, '1d4+2');
  assert.equal(healingParts(s,c,{formats,magic:false}).mastery, 0);
  assert.equal(healingParts({...s,maitriseActive:false},c,{formats,magic:true}).mastery, 0);
});
