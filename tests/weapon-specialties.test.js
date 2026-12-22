import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CONTROL_STRIKE, POWER_STRIKE, familyWithSpecialties, disciplineForWeapon, strikeTechniques,
} from '../assets/js/shared/weapon-specialties.js';
import { chooseWeaponSpecialty, normalizeWeaponTechnique } from '../assets/js/shared/weapon-techniques.js';
import { weaponDisciplines, weaponProgressHtml } from '../assets/js/features/characters/weapon-progress.js';

// ── Fixtures ──────────────────────────────────────────────────────────────────
const T = (technique) => normalizeWeaponTechnique(technique);
const ids = list => list.map(t => t.id);
const DEFAULT_IDS = ['basic_control', 'basic_power'];

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

// Catalogue type : formats normalisés comme ceux de loadWeaponFormats().
const POINT_FAIBLE = T({ id: 'point_faible', label: 'Point faible', defenseBonus: 4, extraWeaponDice: 1 });
const FORMATS = deepFreeze([
  { id: 'f-epee', label: 'Épée', techniques: [POINT_FAIBLE] },
  { id: 'f-arc', label: 'Arc', techniques: [T({ id: 'tir_precis', label: 'Tir précis', attackModifier: 1 })] },
  { id: 'f-dague', label: 'Dague', techniques: [] },
  // Spécialités choisies par le MJ : les suggestions de départ ne s'ajoutent pas.
  { id: 'f-lance', label: 'Lance', techniques: [
    T({ id: 'charge', label: 'Charge', specialty: true, minMastery: 3, extraDamageFlat: 3 }),
    T({ id: 'balayage', label: 'Balayage', specialty: true, attackModifier: -1, extraDamageFlat: 2 }),
  ] },
]);

const epee = (extra = {}) => ({ nom: 'Épée longue', formatId: 'f-epee', degats: '1d8', ...extra });
const lance = { nom: 'Pique', formatId: 'f-lance', degats: '1d10' };
const OPTIONS = { canEdit: true, damageTypes: [], conditions: {} };

// Une ligne de technique du rendu (le détail et le bouton restent dans la ligne).
const rowOf = (html, label) => html.split(/<div class="fs-tech(?=[ "])/).find(part => part.includes(`<b>${label}</b>`)) || '';
const stateOf = row => row.match(/<span class="fs-tech-state">([^<]*)<\/span>/)?.[1];

// ── familyWithSpecialties : suggestions de départ ─────────────────────────────

test('familyWithSpecialties : famille absente ou sans id → null', () => {
  assert.equal(familyWithSpecialties(null), null);
  assert.equal(familyWithSpecialties(undefined), null);
  assert.equal(familyWithSpecialties({ label: 'Épée', techniques: [] }), null);
});

test('familyWithSpecialties : type vide → deux spécialités de départ, sans prérequis ni cumul', () => {
  const family = familyWithSpecialties({ id: 'f-dague', label: 'Dague', techniques: [] });
  assert.deepEqual(ids(family.techniques), DEFAULT_IDS);
  const [control, power] = family.techniques;
  for (const t of family.techniques) {
    assert.equal(t.specialty, true);
    assert.equal(t.minLevel, 0);
    assert.equal(t.minMastery, 0);
    assert.equal(t.allowWithAbilities, false, 'ne se cumule pas avec un sort/une compétence');
    assert.equal(t.resourceType, 'none', 'gratuite à l’usage');
  }
  assert.equal(control.label, CONTROL_STRIKE.label);
  assert.equal(control.attackModifier, 2);
  assert.equal(control.damageMalusFlat, 2);
  assert.equal(power.label, POWER_STRIKE.label);
  assert.equal(power.defenseBonus, 2);
  assert.equal(power.extraDamageFlat, 2);
});

test('familyWithSpecialties : le catalogue n’est jamais modifié (suggestions non écrites)', () => {
  const family = deepFreeze({ id: 'f-epee', label: 'Épée', techniques: [POINT_FAIBLE] });
  const result = familyWithSpecialties(family); // lèverait sur un objet gelé en cas de mutation
  assert.notEqual(result, family);
  assert.equal(family.techniques.length, 1);
  assert.equal(FORMATS[0].techniques.length, 1);
  // Les modèles exportés restent des modèles : ni id ni marque de spécialité.
  assert.equal(CONTROL_STRIKE.id, undefined);
  assert.equal(CONTROL_STRIKE.specialty, undefined);
  assert.equal(POWER_STRIKE.id, undefined);
});

test('familyWithSpecialties : techniques existantes conservées telles quelles, en tête', () => {
  const tir = T({ id: 'tir_precis', label: 'Tir précis', attackModifier: 1 });
  const result = familyWithSpecialties({ id: 'f-arc', label: 'Arc', techniques: [tir, POINT_FAIBLE] });
  assert.deepEqual(ids(result.techniques), ['tir_precis', 'point_faible', ...DEFAULT_IDS]);
  assert.equal(result.techniques[0], tir, 'même objet, non recopié');
  assert.equal(result.techniques[1], POINT_FAIBLE);
  // Point faible (CA +4, +1 dé) n'a pas de bonus plat : Coup puissant reste proposé.
  assert.ok(ids(result.techniques).includes('basic_power'));
});

test('familyWithSpecialties : pas de copie gratuite d’une technique payante ou verrouillée', () => {
  // Même libellé (casse/accents ignorés), payante en PM → pas de Frappe maîtrisée offerte.
  const paid = T({ id: 'mj_frappe', label: 'frappe MAITRISEE', resourceType: 'pm', resourceCost: 2 });
  assert.deepEqual(ids(familyWithSpecialties({ id: 'a', label: 'A', techniques: [paid] }).techniques), ['mj_frappe', 'basic_power']);
  // Même libellé, verrouillée par la maîtrise → pas de Coup puissant offert.
  const locked = T({ id: 'mj_coup', label: 'Coup puissant', minMastery: 3 });
  assert.deepEqual(ids(familyWithSpecialties({ id: 'b', label: 'B', techniques: [locked] }).techniques), ['mj_coup', 'basic_control']);
  // Même identifiant sous un autre nom.
  const renamed = T({ id: 'basic_control', label: 'Garde haute' });
  assert.deepEqual(ids(familyWithSpecialties({ id: 'c', label: 'C', techniques: [renamed] }).techniques), ['basic_control', 'basic_power']);
});

test('familyWithSpecialties : pas de copie gratuite d’un effet équivalent sous un autre nom', () => {
  // +toucher / −dégâts ≈ Frappe maîtrisée.
  const visee = T({ id: 'visee', label: 'Visée', attackModifier: 3, damageMalusFlat: 1 });
  assert.deepEqual(ids(familyWithSpecialties({ id: 'a', label: 'A', techniques: [visee] }).techniques), ['visee', 'basic_power']);
  // −toucher / +dégâts ≈ Coup puissant.
  const brutal = T({ id: 'brutal', label: 'Brutal', attackModifier: -2, extraDamageFlat: 3 });
  assert.deepEqual(ids(familyWithSpecialties({ id: 'b', label: 'B', techniques: [brutal] }).techniques), ['brutal', 'basic_control']);
  // CA cible + / +dégâts ≈ Coup puissant.
  const lourd = T({ id: 'lourd', label: 'Coup lourd', defenseBonus: 3, extraDamageFlat: 2 });
  assert.deepEqual(ids(familyWithSpecialties({ id: 'c', label: 'C', techniques: [lourd] }).techniques), ['lourd', 'basic_control']);
  // Les deux équivalents présents → aucune suggestion.
  assert.deepEqual(ids(familyWithSpecialties({ id: 'd', label: 'D', techniques: [visee, brutal] }).techniques), ['visee', 'brutal']);
});

test('familyWithSpecialties : un choix du MJ remplace les suggestions', () => {
  const mj = FORMATS.find(f => f.id === 'f-lance');
  assert.equal(familyWithSpecialties(mj), mj, 'renvoyée telle quelle');
  const disabled = { id: 'f-x', label: 'X', specialtiesDisabled: true, techniques: [POINT_FAIBLE] };
  assert.equal(familyWithSpecialties(disabled), disabled);
  assert.deepEqual(ids(familyWithSpecialties(disabled).techniques), ['point_faible']);
});

test('familyWithSpecialties : idempotente et tolérante aux entrées sans libellé', () => {
  const once = familyWithSpecialties({ id: 'f', label: 'F', techniques: [null, { id: 'vide' }, POINT_FAIBLE] });
  assert.deepEqual(ids(once.techniques), ['point_faible', ...DEFAULT_IDS]);
  const twice = familyWithSpecialties(once);
  assert.deepEqual(ids(twice.techniques), ids(once.techniques), 'pas de doublon au second passage');
  // Une « spécialité » sans libellé n'est pas un choix du MJ.
  const ghost = familyWithSpecialties({ id: 'g', label: 'G', techniques: [{ id: 'x', specialty: true }] });
  assert.deepEqual(ids(ghost.techniques), DEFAULT_IDS);
});

// ── disciplineForWeapon : type résolu ou ancienne arme ────────────────────────

test('disciplineForWeapon : pas de discipline sans vraie arme', () => {
  assert.equal(disciplineForWeapon(FORMATS, null), null);
  assert.equal(disciplineForWeapon(FORMATS, { formatId: 'f-epee', degats: '1d8' }), null, 'sans nom');
  assert.equal(disciplineForWeapon(FORMATS, epee({ degats: '' })), null, 'sans dégâts');
  assert.equal(disciplineForWeapon(FORMATS, epee({ isDefault: true })), null, 'mains nues');
});

test('disciplineForWeapon : type du catalogue enrichi des suggestions', () => {
  const family = disciplineForWeapon(FORMATS, epee());
  assert.equal(family.id, 'f-epee');
  assert.equal(family.legacy, undefined);
  assert.deepEqual(ids(family.techniques), ['point_faible', ...DEFAULT_IDS]);
  // Type choisi par le MJ : ses spécialités uniquement.
  assert.deepEqual(ids(disciplineForWeapon(FORMATS, lance).techniques), ['charge', 'balayage']);
});

test('disciplineForWeapon : anciennes armes regroupées par libellé (casse/accents ignorés)', () => {
  const a = disciplineForWeapon(FORMATS, { nom: 'Hache rouillée', sousType: 'Hache', degats: '1d8' });
  const b = disciplineForWeapon(FORMATS, { nom: 'Hachette', sousType: '  HÂCHE ', degats: '1d6' });
  assert.equal(a.id, 'legacy:hache');
  assert.equal(a.legacy, true);
  assert.equal(a.label, 'Hache');
  assert.equal(b.id, a.id, 'même choix partagé');
  assert.deepEqual(ids(a.techniques), DEFAULT_IDS);
  // Priorité sousType > typeArme > format, repli « Autres armes ».
  assert.equal(disciplineForWeapon([], { nom: 'M', typeArme: 'Masse', format: 'Arme 1M CaC Phy.', degats: '1d6' }).id, 'legacy:masse');
  assert.equal(disciplineForWeapon([], { nom: 'V', format: 'Arme 1M CaC Phy.', degats: '1d6' }).label, 'Arme 1M CaC Phy.');
  assert.equal(disciplineForWeapon(undefined, { nom: 'Bâton', degats: '1d4' }).id, 'legacy:autres armes');
});

test('disciplineForWeapon : une ancienne arme dont le type existe rejoint le catalogue', () => {
  const old = { nom: 'Vieille lame', sousType: 'epee', degats: '1d6' };
  assert.equal(disciplineForWeapon(FORMATS, old).id, 'f-epee');
  assert.equal(disciplineForWeapon(FORMATS, old).id, disciplineForWeapon(FORMATS, epee()).id);
});

test('Un choix libre suit un type unique du catalogue. Retirer le choix ne doit pas le réactiver.', () => {
  const c = { weaponSpecialties:[{familyId:'legacy:epee', techniqueId:'basic_control'}] };
  const [discipline] = weaponDisciplines(c,FORMATS,[epee()]);
  const {family,rows} = discipline;
  assert.equal(rows.find(r => r.access.selected).t.id, 'basic_control');
  assert.deepEqual(ids(strikeTechniques(c,family)), ['point_faible','basic_control']);
  const swapped = chooseWeaponSpecialty(c,family,'basic_power',0);
  assert.deepEqual(swapped, [{familyId:'f-epee', techniqueId:'basic_power'}]);
  assert.deepEqual(chooseWeaponSpecialty(c,family,'',0), []);
  const both = { weaponSpecialties:[...c.weaponSpecialties, ...swapped] };
  assert.deepEqual(ids(strikeTechniques(both,family)), ['point_faible','basic_power']);
  assert.deepEqual(chooseWeaponSpecialty(both,family,'',0), []);
});

test('Une famille ambiguë ne récupère pas le choix ; le MJ peut aussi désactiver les suggestions sans technique', () => {
  const c = { weaponSpecialties:[{familyId:'legacy:epee', techniqueId:'basic_power'}] };
  const formats = [...FORMATS, { id:'f-epee2', label:'epee' }];
  const family = disciplineForWeapon(formats, epee());
  assert.deepEqual(ids(strikeTechniques(c,family)), ['point_faible']);
  assert.deepEqual(weaponDisciplines(c,[{id:'f-epee',label:'Épée',specialtiesDisabled:true}],[epee()]), []);
});

// ── strikeTechniques : ce que la table propose à l'attaque ───────────────────

test('strikeTechniques : techniques existantes jamais masquées, spécialités seulement choisies', () => {
  const family = disciplineForWeapon(FORMATS, epee());
  assert.deepEqual(strikeTechniques(null, null), []);
  assert.deepEqual(ids(strikeTechniques({}, family)), ['point_faible'], 'aucun choix : aucune spécialité');
  const c = { weaponSpecialties: [{ familyId: 'f-epee', techniqueId: 'basic_power' }] };
  assert.deepEqual(ids(strikeTechniques(c, family)), ['point_faible', 'basic_power']);
  // Type MJ : idem, une seule spécialité active.
  const mj = disciplineForWeapon(FORMATS, lance);
  assert.deepEqual(ids(strikeTechniques({ weaponSpecialties: [{ familyId: 'f-lance', techniqueId: 'balayage' }] }, mj)), ['balayage']);
});

test('strikeTechniques : choix d’un autre type, ancien format ou orphelin sans effet', () => {
  const family = disciplineForWeapon(FORMATS, epee());
  assert.deepEqual(ids(strikeTechniques({ weaponSpecialties: [{ familyId: 'f-dague', techniqueId: 'basic_power' }] }, family)), ['point_faible']);
  assert.deepEqual(ids(strikeTechniques({ weaponSpecialties: { 'f-epee': 'basic_power' } }, family)), ['point_faible'], 'objet hérité ignoré');
  assert.deepEqual(ids(strikeTechniques({ weaponSpecialties: [null, { familyId: 'f-epee' }] }, family)), ['point_faible']);
  // Le MJ a depuis retiré la technique choisie : rien d'autre n'est débloqué.
  assert.deepEqual(ids(strikeTechniques({ weaponSpecialties: [{ familyId: 'f-epee', techniqueId: 'supprimee' }] }, family)), ['point_faible']);
});

test('strikeTechniques : le choix de départ devient caduc quand le MJ configure ses spécialités', () => {
  const c = { weaponSpecialties: [{ familyId: 'f-lance', techniqueId: 'basic_control' }] };
  assert.deepEqual(ids(strikeTechniques(c, disciplineForWeapon(FORMATS, lance))), []);
});

test('strikeTechniques : contrat — ne filtre pas les prérequis (vérifiés par techniqueAccess à la table)', () => {
  const c = { niveau: 1, weaponSpecialties: [{ familyId: 'f-lance', techniqueId: 'charge' }] };
  assert.deepEqual(ids(strikeTechniques(c, disciplineForWeapon(FORMATS, lance))), ['charge']);
});

// ── chooseWeaponSpecialty : choix, réversibilité, conflits ────────────────────

test('choix : deux joueurs de la même arme choisissent indépendamment', () => {
  const family = disciplineForWeapon(FORMATS, epee());
  const alice = deepFreeze({ id: 'a', niveau: 3, weaponSpecialties: [] });
  const bob = deepFreeze({ id: 'b', niveau: 3 });
  const aChoices = chooseWeaponSpecialty(alice, family, 'basic_control', 0);
  const bChoices = chooseWeaponSpecialty(bob, family, 'basic_power', 0);
  assert.deepEqual(aChoices, [{ familyId: 'f-epee', techniqueId: 'basic_control' }]);
  assert.deepEqual(bChoices, [{ familyId: 'f-epee', techniqueId: 'basic_power' }]);
  assert.deepEqual(ids(strikeTechniques({ ...alice, weaponSpecialties: aChoices }, family)), ['point_faible', 'basic_control']);
  assert.deepEqual(ids(strikeTechniques({ ...bob, weaponSpecialties: bChoices }, family)), ['point_faible', 'basic_power']);
  assert.deepEqual(alice.weaponSpecialties, [], 'fiche d’origine intacte');
});

test('choix : un joueur et deux armes du même type partagent une seule spécialité', () => {
  const longue = disciplineForWeapon(FORMATS, epee());
  const courte = disciplineForWeapon(FORMATS, { nom: 'Épée courte', sousType: 'Épée', degats: '1d6' });
  assert.equal(longue.id, courte.id);
  const c = { weaponSpecialties: chooseWeaponSpecialty({}, longue, 'basic_control', 0) };
  assert.deepEqual(ids(strikeTechniques(c, courte)), ['point_faible', 'basic_control']);
});

test('choix : mêmes identifiants de départ, choix distincts par type', () => {
  let c = { niveau: 1 };
  c = { ...c, weaponSpecialties: chooseWeaponSpecialty(c, disciplineForWeapon(FORMATS, epee()), 'basic_control', 0) };
  const dague = disciplineForWeapon(FORMATS, { nom: 'Dague', formatId: 'f-dague', degats: '1d4' });
  c = { ...c, weaponSpecialties: chooseWeaponSpecialty(c, dague, 'basic_power', 0) };
  assert.equal(c.weaponSpecialties.length, 2);
  assert.deepEqual(ids(strikeTechniques(c, dague)), ['basic_power']);
  assert.deepEqual(ids(strikeTechniques(c, disciplineForWeapon(FORMATS, epee()))), ['point_faible', 'basic_control']);
});

test('réversibilité : choisir, changer, retirer, rechoisir sans toucher aux autres types', () => {
  const family = disciplineForWeapon(FORMATS, epee());
  const other = { familyId: 'f-arc', techniqueId: 'basic_power' };
  const start = deepFreeze({ niveau: 2, weaponSpecialties: [other] });

  const chosen = chooseWeaponSpecialty(start, family, 'basic_control', 0);
  assert.deepEqual(chosen, [other, { familyId: 'f-epee', techniqueId: 'basic_control' }]);

  const switched = chooseWeaponSpecialty({ ...start, weaponSpecialties: chosen }, family, 'basic_power', 0);
  assert.deepEqual(switched, [other, { familyId: 'f-epee', techniqueId: 'basic_power' }], 'une seule par type');

  for (const empty of ['', null, undefined]) {
    const removed = chooseWeaponSpecialty({ ...start, weaponSpecialties: switched }, family, empty, 0);
    assert.deepEqual(removed, [other]);
    assert.deepEqual(ids(strikeTechniques({ weaponSpecialties: removed }, family)), ['point_faible'], 'techniques existantes restent');
  }

  const again = chooseWeaponSpecialty({ ...start, weaponSpecialties: [other] }, family, 'basic_control', 0);
  assert.deepEqual(again, chosen, 'retour à l’état choisi');
  assert.deepEqual(start.weaponSpecialties, [other]);
});

test('réversibilité : doublons hérités nettoyés, retrait sans choix préalable sans effet', () => {
  const family = disciplineForWeapon(FORMATS, epee());
  const messy = { weaponSpecialties: [
    { familyId: 'f-epee', techniqueId: 'basic_control' }, null, { familyId: 'f-epee', techniqueId: 'basic_power' },
  ] };
  assert.deepEqual(chooseWeaponSpecialty(messy, family, 'basic_power', 0), [null, { familyId: 'f-epee', techniqueId: 'basic_power' }]);
  assert.deepEqual(chooseWeaponSpecialty({}, family, '', 0), []);
  assert.deepEqual(chooseWeaponSpecialty({ weaponSpecialties: 'corrompu' }, family, '', 0), []);
});

test('choix : pas de copie gratuite par la sélection', () => {
  const family = disciplineForWeapon(FORMATS, epee());
  const c = { niveau: 20 };
  assert.equal(chooseWeaponSpecialty(c, family, 'point_faible', 5), null, 'technique commune : pas une spécialité');
  assert.equal(chooseWeaponSpecialty(c, family, 'charge', 5), null, 'spécialité d’un autre type');
  assert.equal(chooseWeaponSpecialty(c, family, 'inconnue', 5), null);
  // Une technique payante de même nom empêche la suggestion : elle n'est pas sélectionnable.
  const paidFamily = familyWithSpecialties({ id: 'f-p', label: 'P', techniques: [
    T({ id: 'mj_frappe', label: 'Frappe maîtrisée', resourceType: 'pm', resourceCost: 2 }),
  ] });
  assert.equal(chooseWeaponSpecialty(c, paidFamily, 'basic_control', 5), null);
  assert.equal(chooseWeaponSpecialty(c, paidFamily, 'mj_frappe', 5), null);
  // Le catalogue brut ne porte pas les suggestions : l'appelant passe la famille enrichie.
  assert.equal(chooseWeaponSpecialty(c, FORMATS.find(f => f.id === 'f-dague'), 'basic_control', 0), null);
  assert.equal(chooseWeaponSpecialty(null, family, 'basic_control', 0), null);
  assert.equal(chooseWeaponSpecialty(c, null, 'basic_control', 0), null);
  assert.equal(chooseWeaponSpecialty(c, { label: 'sans id' }, 'basic_control', 0), null);
});

test('conflit de prérequis : choix refusé tant que maîtrise ou niveau manquent, retrait toujours permis', () => {
  const family = disciplineForWeapon(FORMATS, lance);
  assert.equal(chooseWeaponSpecialty({ niveau: 10 }, family, 'charge', 2), null);
  assert.deepEqual(chooseWeaponSpecialty({ niveau: 10 }, family, 'charge', 3), [{ familyId: 'f-lance', techniqueId: 'charge' }]);
  assert.equal(chooseWeaponSpecialty({ niveau: 10 }, family, 'charge'), null, 'maîtrise absente = 0');

  const leveled = familyWithSpecialties({ id: 'f-n', label: 'N', techniques: [T({ id: 'tard', label: 'Tard', specialty: true, minLevel: 5 })] });
  assert.equal(chooseWeaponSpecialty({ niveau: 4 }, leveled, 'tard', 5), null);
  assert.ok(chooseWeaponSpecialty({ niveau: 5 }, leveled, 'tard', 0));

  // Maîtrise redescendue après le choix : on peut toujours le retirer ou en changer.
  const stuck = { niveau: 10, weaponSpecialties: [{ familyId: 'f-lance', techniqueId: 'charge' }] };
  assert.deepEqual(chooseWeaponSpecialty(stuck, family, '', 1), []);
  assert.deepEqual(chooseWeaponSpecialty(stuck, family, 'balayage', 1), [{ familyId: 'f-lance', techniqueId: 'balayage' }]);
});

// ── weaponDisciplines : liste de la fiche ─────────────────────────────────────

const fighter = (extra = {}) => ({
  niveau: 3, maitrises: [{ typeArme: 'Arc', niveau: 4 }, { typeArme: 'Épée', niveau: 1 }, { typeArme: 'Lance', niveau: 2 }], ...extra,
});

test('weaponDisciplines : armes en main d’abord (une ligne par type), puis types consultables', () => {
  const list = weaponDisciplines(fighter(), FORMATS, [epee(), epee({ nom: 'Épée courte' }), null, { nom: 'Poings', isDefault: true, degats: '1' }]);
  assert.deepEqual(list.map(d => [d.family.id, d.inHand, d.mastery]), [
    ['f-epee', true, 1], ['f-arc', false, 4], ['f-lance', false, 2],
  ], 'en main avant maîtrise ; Dague sans technique ni arme non listée');
  const sword = list[0];
  assert.deepEqual(sword.rows.map(r => r.t.id), ['point_faible', ...DEFAULT_IDS]);
  const access = Object.fromEntries(sword.rows.map(r => [r.t.id, r.access]));
  assert.equal(access.point_faible.exclusive, false);
  assert.equal(access.point_faible.available, true);
  assert.equal(access.basic_control.exclusive, true);
  assert.equal(access.basic_control.eligible, true);
  assert.equal(access.basic_control.available, false);
  assert.equal(access.basic_control.reason, 'Spécialité à choisir');
  // Types consultables : suggestions incluses aussi.
  assert.deepEqual(list[1].rows.map(r => r.t.id), ['tir_precis', ...DEFAULT_IDS]);
});

test('weaponDisciplines : sans arme en main, tri par maîtrise ; type vide visible s’il est en main', () => {
  assert.deepEqual(weaponDisciplines(fighter(), FORMATS, []).map(d => d.family.id), ['f-arc', 'f-lance', 'f-epee']);
  const dagger = weaponDisciplines(fighter(), FORMATS, [{ nom: 'Dague', formatId: 'f-dague', degats: '1d4' }]);
  assert.equal(dagger[0].family.id, 'f-dague');
  assert.deepEqual(dagger[0].rows.map(r => r.t.id), DEFAULT_IDS);
});

test('weaponDisciplines : ancienne arme en main avec sa maîtrise et son choix', () => {
  const c = fighter({
    maitrises: [{ typeArme: 'Hache', niveau: 2 }],
    weaponSpecialties: [{ familyId: 'legacy:hache', techniqueId: 'basic_power' }],
  });
  const [legacy] = weaponDisciplines(c, FORMATS, [{ nom: 'Hache rouillée', sousType: 'Hache', degats: '1d8' }]);
  assert.equal(legacy.family.id, 'legacy:hache');
  assert.equal(legacy.inHand, true);
  assert.equal(legacy.mastery, 2);
  const power = legacy.rows.find(r => r.t.id === 'basic_power').access;
  assert.equal(power.selected, true);
  assert.equal(power.available, true);
});

test('weaponDisciplines : spécialité MJ verrouillée par la maîtrise', () => {
  const [spear] = weaponDisciplines(fighter(), FORMATS, [lance]);
  const access = Object.fromEntries(spear.rows.map(r => [r.t.id, r.access]));
  assert.equal(spear.mastery, 2);
  assert.equal(access.charge.eligible, false);
  assert.deepEqual(access.charge.missing, ['Maîtrise 3']);
  assert.equal(access.balayage.eligible, true);
});

// ── weaponProgressHtml : rendu de la fiche ────────────────────────────────────

test('rendu : aucune discipline → rien', () => {
  assert.equal(weaponProgressHtml([], null, OPTIONS), '');
});

test('rendu : spécialité à choisir, technique existante déjà acquise', () => {
  const html = weaponProgressHtml(weaponDisciplines(fighter(), FORMATS, [epee()]), 'f-epee', OPTIONS);
  assert.ok(html.includes('Une spécialité à choisir'));
  assert.ok(html.includes('fs-tech-hint'));
  assert.ok(html.includes('Maîtrise <b>1/5</b>'));
  assert.equal(html.match(/data-action="pickWeaponSpecialty"/g)?.length, 2);
  assert.ok(html.includes('data-family="f-epee"'));

  const pf = rowOf(html, 'Point faible');
  assert.equal(stateOf(pf), 'Acquise');
  assert.ok(!pf.includes('pickWeaponSpecialty'), 'technique commune : pas de bouton');
  assert.ok(pf.startsWith(' ready"'));

  const control = rowOf(html, 'Frappe maîtrisée');
  assert.ok(control.includes('data-technique="basic_control"'));
  assert.ok(control.includes('>Choisir</button>'));
  assert.equal(stateOf(control), '', 'le bouton porte l’action');
});

test('rendu : spécialité choisie → Retirer, l’autre reste échangeable', () => {
  const c = fighter({ weaponSpecialties: [{ familyId: 'f-epee', techniqueId: 'basic_power' }] });
  const html = weaponProgressHtml(weaponDisciplines(c, FORMATS, [epee()]), 'f-epee', OPTIONS);
  assert.ok(!html.includes('Une spécialité à choisir'));
  assert.ok(html.includes('2 techniques disponibles sur 3'));

  const power = rowOf(html, 'Coup puissant');
  assert.ok(power.startsWith(' ready chosen"'));
  assert.equal(stateOf(power), 'Choisie');
  assert.ok(power.includes('data-technique=""'), 'retrait = technique vide');
  assert.ok(power.includes('aria-label="Retirer la spécialité Coup puissant"'));
  assert.ok(power.includes('>Retirer</button>'));

  const control = rowOf(html, 'Frappe maîtrisée');
  assert.ok(control.includes('data-technique="basic_control"'));
  assert.ok(control.includes('>Choisir</button>'));
});

test('rendu : lecture seule → aucun bouton, « Au choix »', () => {
  const html = weaponProgressHtml(weaponDisciplines(fighter(), FORMATS, [epee()]), 'f-epee', { ...OPTIONS, canEdit: false });
  assert.ok(!html.includes('pickWeaponSpecialty'));
  assert.equal(stateOf(rowOf(html, 'Frappe maîtrisée')), 'Au choix');
});

test('rendu : prérequis manquant → Verrouillée sans bouton ; choix devenu invalide reste retirable', () => {
  const html = weaponProgressHtml(weaponDisciplines(fighter(), FORMATS, [lance]), 'f-lance', OPTIONS);
  const charge = rowOf(html, 'Charge');
  assert.equal(stateOf(charge), 'Verrouillée');
  assert.match(charge, /Requis\s:\sMaîtrise 3\./);
  assert.ok(!charge.includes('pickWeaponSpecialty'));
  assert.ok(rowOf(html, 'Balayage').includes('>Choisir</button>'));

  const stuck = fighter({ weaponSpecialties: [{ familyId: 'f-lance', techniqueId: 'charge' }] });
  const after = weaponProgressHtml(weaponDisciplines(stuck, FORMATS, [lance]), 'f-lance', OPTIONS);
  const chosen = rowOf(after, 'Charge');
  assert.equal(stateOf(chosen), 'Verrouillée');
  assert.ok(chosen.includes('>Retirer</button>'));
  assert.ok(!after.includes('Une spécialité à choisir'));
  assert.ok(after.includes('0 technique disponible sur 2'));
});

test('rendu : sélecteur de type, repli sur le premier si inconnu', () => {
  const list = weaponDisciplines(fighter(), FORMATS, [epee()]);
  const html = weaponProgressHtml(list, 'f-arc', OPTIONS);
  assert.ok(html.includes('data-change="combatDiscipline"'));
  assert.ok(html.includes('<option value="f-arc" selected>Arc</option>'));
  assert.ok(html.includes('<option value="f-epee">Épée · en main</option>'));
  assert.ok(html.includes('<b>Tir précis</b>') && !html.includes('<b>Point faible</b>'));

  const fallback = weaponProgressHtml(list, 'inconnu', OPTIONS);
  assert.ok(fallback.includes('<option value="f-epee" selected>Épée · en main</option>'));
  const single = weaponProgressHtml(list.slice(0, 1), 'f-epee', OPTIONS);
  assert.ok(!single.includes('<select') && single.includes('<span>Épée · en main</span>'));
});

test('rendu : libellés et identifiants du catalogue échappés', () => {
  const formats = [{ id: 'f"x', label: '<b>Hache</b>', techniques: [
    T({ id: 't1', label: '<img src=x onerror=1>', specialty: true, description: '"><script>' }),
  ] }];
  const html = weaponProgressHtml(weaponDisciplines({}, formats, [{ nom: 'X', formatId: 'f"x', degats: '1d6' }]), 'f"x', OPTIONS);
  assert.ok(!html.includes('<img') && !html.includes('<script') && !html.includes('<b>Hache</b>'));
  assert.ok(html.includes('&lt;img src=x onerror=1&gt;'));
  assert.ok(html.includes('&lt;b&gt;Hache&lt;/b&gt;'));
  assert.ok(html.includes('data-family="f&quot;x"'));
});
