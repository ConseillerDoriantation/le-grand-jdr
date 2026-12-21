// Forge II : grammaire des sorts commune à la fiche, au barème MJ et à la table.
// Ne jamais deviner la version d'un sort d'après le nom de ses runes.
// Les runes de la recette sont payées ; le champ historique runes reste la
// projection compatible avec les calculateurs de dés et les anciennes fiches.
import { statAbbr } from './creature-rules.js';

export const isRuneV2 = s => s?.runeV2?.version === 2;
export const recipeRunes = s => (isRuneV2(s) ? s.runeV2.runes : s?.runes) || [];

export const NEW_RUNES = [
  ['Vitalité', 'Soins, magie et régénération', 'power'],
  ['Mobilité', 'Se déplacer, pousser ou attirer', 'range'],
  ['Lien', 'Entraide sur une sauvegarde', 'support'],
  ['Altération', 'Dissiper ou transférer un état', 'support'],
  ['Ancrage', 'Résister aux déplacements forcés', 'range'],
].map(([key,effect,family]) => ({key,label:key,icon:'✦',effect,family,v2:true}));

export const RUNE_FAMILIES = [
  ['Effets autonomes', ['Puissance','Vitalité','Protection','Affliction','Enchantement','Invocation','Altération']],
  ['Position et liens', ['Mobilité','Ancrage','Lien']],
  ['Ciblage et lancer', ['Dispersion','Amplification','Chance','Déclenchement']],
  ['Maintien', ['Durée','Concentration']],
];
const allRunes = new Set(RUNE_FAMILIES.flatMap(([,keys]) => keys));
// Compatibilité des premières recettes V2, jamais proposées à la création.
export const LEGACY_RUNES = ['Sacrifice','Écho'];
for (const key of LEGACY_RUNES) allRunes.add(key);
export const runeRanks = runes => {
  const ranks = {};
  for (const r of Array.isArray(runes) ? runes : []) {
    if (allRunes.has(r)) ranks[r] = (ranks[r] || 0) + 1;
  }
  return ranks;
};

export const RUNE_TRIGGERS = Object.freeze({
  hit:'Quand le porteur touche', hurt:'Quand le porteur subit des dégâts',
  allyHurt:'Quand l’allié lié subit des dégâts', threshold:'Quand les PV passent sous le seuil',
  defeat:'Quand le porteur tombe à 0 PV', enter:'À l’entrée dans le périmètre', leave:'À la sortie du périmètre',
  gained:'À l’apparition d’un état', lost:'À la disparition d’un état',
  start:'Au début du prochain tour', end:'À la fin du tour',
  critical:'Sur une réussite critique', fumble:'Sur un échec critique',
});
export const RUNE_GATES = Object.freeze({
  always:'Sans condition', hurt:'PV manquants', half:'PV à 50 % ou moins',
  quarter:'PV à 25 % ou moins', state:'Porte un état précis', near:'À 3 cases ou moins du lanceur',
});
export const RUNE_TIMING = { action:'Action', action_bonus:'Action bonus', reaction:'Réaction' };
const instant = { Chance:3, Déclenchement:1 };
const targets = { Amplification:4, Dispersion:3 };
const persist = { Durée:4, Concentration:4 };
const cast = { ...instant, ...targets };
const boon = { ...persist, ...targets, Déclenchement:1 };
// Deux effets en une seule action : les deux familles sont payées, mais
// ni zone, ni réaction, ni maintien indéfini pour ce soutien combiné.
const infused = { Enchantement:3, Durée:2, Dispersion:1 };
const watch = { Durée:3 };
const p = (name, help, needs, allowed, opts = {}) => ({name, help, needs, ranks:{ ...needs, ...allowed }, ...opts});

// Une voie consomme explicitement chaque rune et définit le comportement du
// geste. Les champs native désignent des combinaisons configurables par le MJ.
export const RUNE_PATHS = Object.freeze({
  // Le modèle propose un renfort, mais une rune de ciblage ou de lancer
  // suffit pour utiliser l’attaque ou le soin de base, jamais une recette vide.
  strike:p('Frapper','Une attaque sur la cible.',{},{...instant,Dispersion:3,Puissance:8},{kind:'damage',starter:{Puissance:1}}),
  area:p('Frapper en zone','Frappe les occupants d’une zone.',{Amplification:1},{...cast,Puissance:8},{kind:'damage',zone:true}),
  heal:p('Soigner','Rend des PV aux cibles.',{},{...cast,Vitalité:8},{kind:'heal',starter:{Vitalité:1}}),
  terrain:p('Zone libre','Délimite le terrain sans dégâts ni soin. Le MJ arbitre son effet.',{Amplification:1},{...targets,Durée:2},{kind:'terrain'}),
  wall:p('Mur','Bloque le passage et la vue. Pose uniquement sur des cases libres.',{Amplification:1,Protection:1},{Amplification:2,Dispersion:1,Durée:2},{kind:'terrain'}),
  ground:p('Sol à état','Alliés et adversaires font une sauvegarde par tour. L’état cesse en quittant le sol.',{Amplification:1,Affliction:1},{Amplification:3,Affliction:3,Dispersion:1,Durée:2},{kind:'terrain',chooseState:true}),
  dome:p('Dôme béni','Un état bénéfique pour tous les occupants, adversaires compris. Sortir du dôme retire son effet.',{Amplification:1,Enchantement:1},{Amplification:3,Enchantement:3,Dispersion:1,Durée:2},{kind:'terrain',chooseState:true}),
  guard:p('Protéger','Augmente la CA d’un allié.',{Protection:1},{...boon,Protection:4},{kind:'ward'}),
  weaken:p('Affaiblir','Un état ou des dégâts par tour, avec sauvegarde.',{Affliction:1},{...targets,Durée:4,Affliction:4,Puissance:5,Déclenchement:1},{kind:'bane'}),
  move:p('Déplacer','Avance, repousse ou attire une cible.',{Mobilité:1},{Mobilité:5,Déclenchement:1},{kind:'move'}),
  enchant:p('Enchanter','Transmet un élément, une amélioration ou un état.',{Enchantement:1},{...persist,Enchantement:5,Puissance:4,Amplification:3,Chance:2,Dispersion:3,Déclenchement:1},{kind:'enchant',enchants:true}),
  healEnchant:p('Soin enchanté','Soigne et enchante les mêmes cibles. En cas d’échec critique, aucun des deux effets ne s’applique.',{Vitalité:1,Enchantement:1},{...infused,Vitalité:4},{kind:'heal',enchants:true}),
  guardEnchant:p('Armure enchantée','Augmente la CA et transmet l’enchantement aux mêmes cibles.',{Protection:1,Enchantement:1},{...infused,Protection:3},{kind:'ward',enchants:true}),
  resistEnchant:p('Égide enchantée','Réduit les dégâts reçus et transmet l’enchantement aux mêmes cibles.',{Protection:1,Enchantement:1},{...infused,Protection:3},{kind:'ward',enchants:true}),
  summon:p('Invoquer','Une créature liée au lanceur.',{Invocation:1},{Invocation:3,Puissance:4,Protection:4,Durée:4,Concentration:1,Chance:3,Amplification:3},{kind:'summon'}),
  mana:p('Restaurer la magie','Rend des PM, sans répétition.',{Vitalité:1},{Vitalité:5,Déclenchement:1},{kind:'mana'}),
  resist:p('Réduire les dégâts','Absorbe une partie de chaque coup.',{Protection:1},{...boon,Protection:4},{kind:'ward'}),

  drain:p('Drain personnel','Récupère une part des dégâts réellement infligés.',{Puissance:1,Protection:1},{...instant,Puissance:6,Protection:3,Affliction:2},{kind:'damage',native:'drain'}),
  transfer:p('Transfusion','Soigne l’autre allié le plus blessé à 3 cases ou moins de toi.',{Puissance:1,Protection:1},{...instant,Puissance:6,Protection:3,Affliction:2},{kind:'damage',native:'drain'}),
  double:p('Frappe défensive','Si tu touches, gagne de la CA pendant 2 tours. Ne cumule pas les bonus de ce sort.',{Puissance:1,Protection:1},{...instant,Puissance:6,Protection:3,Affliction:2},{kind:'damage'}),
  lacerate:p('Lacération','Un coup qui réduit aussi la CA.',{Affliction:1},{...instant,Puissance:6,Affliction:2,Dispersion:2},{kind:'damage'}),
  regen:p('Régénération','Restaure des PV en début de tour.',{Vitalité:1,Durée:1},{Vitalité:4,Durée:3,Dispersion:2,Concentration:4},{kind:'heal',native:'regeneration'}),
  shield:p('Bouclier réactif','Bloque une attaque selon le rang de la créature.',{Protection:1,Déclenchement:1},{Protection:3},{kind:'ward',native:'bouclier_reactif',reaction:true}),
  luck:p('Coup de chance','Accorde une relance au prochain échec.',{Chance:1,Déclenchement:1},{Durée:3},{kind:'ward',native:'coup_chance',reaction:true}),
  reserve:p('Sort suspendu','Prépare ta frappe maintenant et libère-la sans la payer à nouveau.',{Concentration:1,Déclenchement:1},{Puissance:6,Durée:3},{kind:'damage',native:'sort_suspendu',reaction:true}),
  sentinel:p('Sentinelle','Pose une sentinelle sur le terrain.',{Invocation:1,Affliction:1},{Invocation:3,Puissance:4,Protection:3,Amplification:3,Durée:3},{kind:'summon',native:'sentinelle'}),
  conjure:p('Arme invoquée','Matérialise une arme temporaire.',{Invocation:1,Enchantement:1},{Puissance:4,Durée:3,Concentration:3},{kind:'summon',native:'arme_invoquee'}),
  light:p('Éclairer','Exige un élément lumineux. Éclaire une position ou un personnage.',{Concentration:1},{Amplification:4,Durée:3},{kind:'utility'}),
  cleanse:p('Dissipation','Retire un état choisi à un allié. Le rang suit la difficulté de l’état.',{Altération:1},{Altération:3,Déclenchement:1},{kind:'utility',special:true,chooseState:true}),
  returnState:p('Renvoi','Dissipe un état que tu subis. L’ennemi le reçoit s’il rate sa sauvegarde, sans rallonger sa durée.',{Altération:1,Lien:1},{Altération:5},{kind:'bane',special:true,chooseState:true}),
  bond:p('Entraide','Choisis une sauvegarde. Ton allié et toi la lancez avec avantage tant que vous êtes à 3 cases ou moins.',{Lien:1},{Durée:2},{kind:'ward',special:true}),
  anchor:p('Stabilité','Empêche les poussées et les attractions. Les déplacements volontaires restent possibles.',{Ancrage:1},{Durée:2},{kind:'ward',special:true}),
  pact:p('Pacte du gardien','Prends 30 % des dégâts subis par un allié à ta charge. Lien rompu au-delà de 6 cases.',{Protection:1,Lien:1},{Durée:2},{kind:'ward',special:true}),
  recall:p('Retour temporel','Marque ta position. Reviens-y en réaction, sans restaurer tes PV ni tes actions.',{Mobilité:1,Ancrage:1},watch,{kind:'move',seal:'self',triggers:['threshold','hurt','gained','lost','fumble','start','end']}),
  portal:p('Portail','Laisse un passage à tes pieds. Un allié lié peut t’y rejoindre une fois.',{Mobilité:1,Ancrage:1,Lien:1},watch,{kind:'move',seal:'ally',triggers:['allyHurt','threshold','hit','critical','start','end']}),
  bloom:p('Floraison funèbre','À la chute du porteur, soigne les alliés proches. Ne ranime pas le porteur.',{Vitalité:1,Ancrage:1,Déclenchement:1},{Vitalité:3,Durée:3,Amplification:1},{kind:'heal',seal:'any',triggers:['defeat']}),
  spread:p('Contagion','Propage l’état du porteur à son voisin ennemi le plus proche, après sauvegarde.',{Affliction:1,Altération:1,Déclenchement:1},{Affliction:5,Durée:3},{kind:'bane',seal:'enemy',chooseState:true,triggers:['defeat','gained','lost']}),
  sanctuary:p('Sanctuaire','Ancre un soin à ta position pour le premier allié qui franchit la limite.',{Vitalité:1,Ancrage:1},{Vitalité:4,Amplification:1,...watch},{kind:'heal',seal:'zone',triggers:['enter','leave']}),
  trap:p('Piège runique','Ancre des dégâts à ta position pour le premier ennemi qui franchit la limite.',{Puissance:1,Ancrage:1},{Puissance:4,Amplification:1,...watch},{kind:'damage',seal:'zone',triggers:['enter','leave']}),
  reprisal:p('Riposte liée','Rends une partie du coup subi par un allié à son agresseur.',{Puissance:1,Lien:1,Déclenchement:1},{Durée:3,Puissance:4},{kind:'damage',seal:'ally',triggers:['allyHurt']}),
  rescue:p('Sursaut','Arme un soin à libérer en réaction sur un allié.',{Vitalité:1,Déclenchement:1},{Vitalité:4,Durée:3},{kind:'heal',seal:'friend',triggers:['threshold','hurt','hit','critical','fumble','gained','lost','start','end']}),
});

// Compatibilité des premières recettes de test. Non proposées dans la Forge.
const retired = { absorb:p('Prendre sur soi','Retire un état à un allié et te le transfère pour la durée restante.',{Altération:1,Lien:1},{Altération:5,Déclenchement:1},{kind:'utility',special:true,chooseState:true}) };
const entries = Object.entries(RUNE_PATHS);
export const runePath = key => Object.hasOwn(RUNE_PATHS,key) ? RUNE_PATHS[key] : Object.hasOwn(retired,key) ? retired[key] : null;
const starterRunes = path => path?.starter || path?.needs || {};
export const pathRunes = key => Object.entries(starterRunes(runePath(key))).flatMap(([r,n]) => Array(n).fill(r));
export const runeEffect = s => isRuneV2(s) ? runePath(s.runeV2.effect) : null;
export const stateRune = effect => effect === 'dome' ? 'Enchantement'
  : ['spread','ground'].includes(effect) ? 'Affliction' : 'Altération';
const instantHeal = effect => effect === 'heal' || effect === 'healEnchant';

const previousRanks = {
  strike:{Écho:1,Sacrifice:1}, area:{Écho:1,Sacrifice:1}, heal:{Écho:1}, summon:{Sacrifice:1},
  recall:{Déclenchement:1}, portal:{Déclenchement:1}, sanctuary:{Déclenchement:1}, trap:{Déclenchement:1},
};
// Avec Concentration la durée atteint déjà 10 tours. Le seul bénéfice
// supplémentaire de Durée est le répit après rupture, sauf en réserve.
function needsPersistence(ranks, id, matrices) {
  return ranks.Concentration && ranks.Durée && id !== 'reserve'
    && matrices?.combos?.canalise_persistant?.enabled === false;
}

function compatibleRecipe(runes, effect, matrices, limit) {
  const path = runePath(effect);
  if (!path || !runes.length || runes.length > limit || (path.native && matrices?.combos?.[path.native]?.enabled === false)) return false;
  if (!runes.some(r => Object.hasOwn(path.ranks,r))) return false;
  const max = { ...path.ranks,...previousRanks[effect] };
  const ranks = runeRanks(runes);
  return runes.every(r => Object.hasOwn(max,r) && ranks[r] <= max[r])
    && Object.entries(path.needs).every(([r,n]) => ranks[r] >= n);
}

export function runePathsFor(runes, matrices = null, limit = Infinity, light = true) {
  const ranks = runeRanks(runes);
  if (!runes.length || Object.values(ranks).reduce((a,b) => a+b,0) !== runes.length) return [];
  return entries.flatMap(([id, path]) => {
    if (id === 'light' && !light) return [];
    if (path.native && matrices?.combos?.[path.native]?.enabled === false) return [];
    if (needsPersistence(ranks,id,matrices)) return [];
    for (const [k,n] of Object.entries(ranks)) if (n > (path.ranks[k] || 0)) return [];
    const missing = Object.entries(path.needs).flatMap(([k,n]) => Array(Math.max(0,n - (ranks[k] || 0))).fill(k));
    return runes.length + missing.length <= limit ? [{id,path,missing}] : [];
  }).sort((a,b) => a.missing.length - b.missing.length);
}

// Conserver la voie choisie. Quand une seule interprétation existe, la
// sélectionner ; sinon le joueur choisit entre les effets compatibles.
export function chooseRuneEffect(runes, previous = '', matrices) {
  if ((Object.hasOwn(retired,previous) || runes.some(r => LEGACY_RUNES.includes(r)))
    && compatibleRecipe(runes,previous,matrices)) return previous;
  const ready = runePathsFor(runes,matrices).filter(p => !p.missing.length);
  if (ready.some(p => p.id === previous)) return previous;
  if (!ready.length) return '';
  if (ready.some(p => p.id === 'dome')) return 'dome';
  if (ready.some(p => p.id === 'guardEnchant')) return previous === 'resist' ? 'resistEnchant' : 'guardEnchant';
  if (previous === 'resistEnchant' && ready.some(p => p.id === 'resist')) return 'resist';
  if (previous === 'guardEnchant' && ready.some(p => p.id === 'guard')) return 'guard';
  if (previous === 'healEnchant' && ready.some(p => p.id === 'heal')) return 'heal';
  if (previous === 'terrain') {
    const next = ready.find(p => p.path.kind === 'terrain');
    if (next) return next.id;
  }
  if (['wall','ground','dome'].includes(previous) && ready.some(p => p.id === 'terrain')) return 'terrain';
  // Conserver l’attaque en changeant de surface. Sans choix préalable,
  // proposer les dégâts de base plutôt que d’imposer un terrain.
  const attack = ready.find(p => p.id === 'strike' || p.id === 'area');
  if (attack && (previous === 'strike' || previous === 'area'
    || ready.every(p => p === attack || p.id === 'heal' || p.id === 'terrain'))) return attack.id;
  return ready.length === 1 || runes.length === 1 ? ready[0].id : '';
}

// Les recettes de la bibliothèque peuvent ajouter plusieurs runes à la fois.
// Un clic unitaire, lui, ne doit jamais laisser une recette inexploitable.
export function validRuneStep(runes, {matrices,light,previous} = {}) {
  if (!runes.length) return true;
  if (runes.some(r => LEGACY_RUNES.includes(r)) || Object.hasOwn(retired,previous)) {
    if (compatibleRecipe(runes,previous,matrices)) return true;
  }
  return runePathsFor(runes,matrices,Infinity,light).some(p => !p.missing.length);
}
export function periodicHealingFormula(w) {
  const rank = runeRanks(w.runes).Vitalité || 1;
  return w.balance ? `1d4+${rank}` : `${rank}d4`;
}

// Une rune change de voie seulement si elle fait partie de la nouvelle
// recette. Atteindre la limite de « Magie » ne transforme pas le sort en soin.
export function runeAddition(w, name, matrices, light) {
  if (!w?.effect || LEGACY_RUNES.some(r => w.runes.includes(r)) || Object.hasOwn(retired,w.effect)) return null;
  const n = (runeRanks(w.runes)[name] || 0) + 1;
  const ready = runePathsFor([...w.runes,name],matrices,Infinity,light).filter(x => !x.missing.length);
  if (ready.some(x => x.id === w.effect)) return null;
  return ready.filter(x => (starterRunes(x.path)[name] || 0) >= n).map(x => x.path.name);
}

// Restreindre une alerte ne renforce pas le sort. Une ancre surveille
// déjà sa position : entrée, sortie et filtres ne coûtent rien de plus.
export function allowedGates(w) {
  if (!runePath(w.effect)?.seal) return ['always'];
  const keys = ['always'];
  const healing = ['sanctuary','rescue'].includes(w.effect);
  if (!healing && !['defeat','threshold','hurt','allyHurt'].includes(w.trigger)) keys.push('hurt');
  if (w.trigger !== 'defeat') {
    for (const [k,pct] of [['half',50],['quarter',25]]) {
      if (w.trigger !== 'threshold' || pct < w.threshold) keys.push(k);
    }
  }
  if (!['lost','gained'].includes(w.trigger) && w.effect !== 'spread') keys.push('state');
  if (w.effect !== 'recall') keys.push('near');
  return keys;
}

export function allowedTriggers(path) {
  return path?.seal ? path.triggers : [];
}

export const sealDuration = ranks => 3 + 2 * (ranks.Durée || 0);
export const terrainDuration = w => 2 + Math.min(2,runeRanks(w?.runes).Durée || 0);
export const runeRadius = ranks => 2 + 2 * (ranks.Amplification || 0);
export function groundSave(w, condition) {
  // Un sol réessaie chaque tour : +1 DD par rang, contre +2 pour l’affliction directe.
  const rank = Math.min(3,runeRanks(w?.runes).Affliction || 1);
  return { stat:condition?.defaultSaveStat || 'constitution', dc:11 + rank - 1 };
}

export const isRuneSpecial = s => !!(runeEffect(s)?.special || runeEffect(s)?.seal);

export function runeWeave(input) {
  const runes = Array.isArray(input?.runes) ? input.runes.slice() : [];
  const effect = runePath(input?.effect) ? input.effect : '';
  const path = runePath(effect);
  const weave = { version:2, runes, effect };
  // Un sort déjà enregistré garde les dés de sa version, même à la réouverture.
  if (input?.version !== 2 || input?.balance === 1) weave.balance = 1;
  if (path?.seal) {
    const allowed = allowedTriggers(path);
    weave.trigger = allowed.includes(input.trigger) ? input.trigger : allowed[0];
    if (weave.trigger === 'threshold') weave.threshold = [25,50,75].includes(input.threshold) ? input.threshold : 50;
    weave.gate = allowedGates(weave).includes(input.gate) ? input.gate : 'always';
    if (['gained','lost'].includes(weave.trigger) || weave.gate === 'state') {
      weave.state = String((effect === 'spread' ? input.condition : input.state) || '');
    }
  }
  if (path?.chooseState) weave.condition = String(input.condition || '');
  if (effect === 'bond') weave.save = String(input.save || 'dexterite');
  return weave;
}

// Projeter plutôt que dupliquer les calculs historiques (dés, armure,
// maîtrises, formes, résistances). Aucune transformation sur les V1.
export function forgeSpell(base, input) {
  const runeV2 = runeWeave(input);
  const { runes, effect } = runeV2;
  const path = runePath(effect);
  const ranks = runeRanks(runes);
  const custom = !!(path?.special || path?.seal);
  const out = { ...base, designMode:'runes', runeV2, runes:[] };
  if (runeV2.balance && effect === 'summon') out.invocation = base.invocation || {mode:'spirit',ids:[]};
  if (runeV2.balance && effect !== 'summon') delete out.invocation;
  const attack = path?.kind === 'damage';
  const friendly = ['heal','ward','mana','enchant'].includes(path?.kind);
  out.types = [attack || path?.kind === 'bane' ? 'offensif' : friendly ? 'defensif' : 'utilitaire'];
  out.actionMode = path?.reaction ? 'reaction'
    : ranks.Déclenchement && !path?.seal ? (base.actionMode === 'reaction' ? 'reaction' : 'action_bonus') : 'action';
  if (ranks.Sacrifice) out.costResource = 'pv';
  out.targetSelf = effect === 'conjure' || path?.seal === 'self' || path?.seal === 'zone'
    || (effect === 'move' && (base.deplacement?.mode || 'self') === 'self')
    || (!custom && effect !== 'move' && !!base.targetSelf);
  if (path?.kind === 'terrain' || runeTransferOnly(out)) out.targetSelf = false;
  if (out.targetSelf && (custom || effect === 'conjure')) out.portee = 0;
  if (path?.kind === 'terrain') {
    // Ces runes structurent le terrain : ni CA, ni affliction ou enchantement direct.
    out.runes = runes.filter(r => ['Amplification','Dispersion','Durée'].includes(r));
    delete out.dureeBase;
    delete out.zoneW;
    delete out.zoneH;
    delete out.nbCibles;
    delete out.enchantEtatId;
    delete out.enchantEtatIds;
  } else if (custom) {
    out.runes = ranks.Déclenchement && !path.seal ? ['Déclenchement'] : [];
  } else {
    out.runes = runes.flatMap(name => {
      if (name === 'Vitalité') return ['Protection'];
      if (name === 'Mobilité') return ['Amplification'];
      if (name === 'Sacrifice') return ['Puissance'];
      if (name === 'Écho') return [];
      return [name];
    });
  }
  out.ampMode = effect === 'move' ? 'deplacement' : 'zone';
  if (effect === 'move') out.deplacement = { mode:'self', ...base.deplacement };
  else delete out.deplacement;
  if (custom || !ranks.Amplification || path?.kind === 'summon') {
    delete out.zoneW;
    delete out.zoneH;
    delete out.zoneShape;
  }
  delete out.protectionModes;
  out.protectionMode = instantHeal(effect) ? 'soin' : effect === 'mana' ? 'mana'
    : effect === 'resist' || effect === 'resistEnchant' ? 'reduction' : 'ca';
  if (effect === 'regen') {
    // Le moteur de régénération ne requiert qu'une source de dés.
    out.protectionMode = 'soin';
    out.regenerationFormula = runeV2.balance ? periodicHealingFormula(runeV2)
      : String(base.regenerationFormula || '').trim() || periodicHealingFormula(runeV2);
  } else delete out.regenerationFormula;
  if (attack && ranks.Affliction) out.afflictionMode = 'laceration';
  else if (effect === 'weaken') out.afflictionMode = base.afflictionMode === 'etat' ? 'etat' : 'dot';
  else delete out.afflictionMode;
  if (custom || !attack) delete out.degats;
  if (!instantHeal(effect) && effect !== 'mana') delete out.soin;
  if (effect === 'mana') {
    out.degatsStat = 'none';
    out.cooldownTurns = Math.max(2,Number(base.cooldownTurns) || 0);
  }
  return out;
}

// Majoration marginale : une zone n'est pas facturée comme si toutes les
// cases étaient occupées. En revanche le nombre de poses multiplie la zone.
// Calcul entier : appliquer l'arrondi une seule fois sur les majorations.
export function runeQuote(s, costOf, stack = (price,n) => price * n) {
  const ranks = runeRanks(recipeRunes(s));
  const effect = runeEffect(s);
  const charges = [];
  const res = ranks.Sacrifice ? 'pv' : (s.costResource || 'pm');
  const unit = key => res === 'none' ? 0 : Math.max(0,Number(costOf(key,res)) || 0);
  const core = s.noyau || s.noyauTypeId || s.noyauTypeIds?.length ? unit('__noyau') : 0;
  let base = core;
  for (const [k,n] of Object.entries(ranks)) base += stack(unit(k),n);
  const add = (label,percent) => { if (percent) charges.push({label,percent}); };
  const amp = ranks.Amplification || 0;
  const disp = ranks.Dispersion || 0;
  if (!effect?.seal && effect?.kind !== 'summon' && s.runeV2.effect !== 'light') {
    add('Cibles supplémentaires', 30 * disp);
    if (amp && effect?.kind !== 'enchant') add('Surface couverte', (20 + 15 * (amp-1)) * (1+disp));
  }
  // Répéter uniquement l'invocation paie déjà sa rune. Le surcoût ne porte
  // que sur la mutualisation des améliorations entre plusieurs créatures.
  if (s.runeV2.balance && ranks.Invocation > 1) {
    const upgrades = ['Puissance','Protection','Chance','Amplification','Durée','Concentration']
      .reduce((n,k) => n + (ranks[k] ? stack(unit(k),ranks[k]) : 0),0);
    if (base && upgrades) add('Améliorations partagées',Math.round(100*upgrades*(ranks.Invocation-1)/base));
  }
  if (ranks.Durée && !effect?.seal && s.runeV2.effect !== 'reserve') add('Maintien',10*ranks.Durée);
  if (ranks.Écho) add('Répétition',10);
  if (s.actionMode === 'action_bonus') add('Action bonus',10);
  if (s.actionMode === 'reaction' && !effect?.reaction) add('Réaction',15);
  if (ranks.Sacrifice) add('Risque vital',-20);
  if (!s.targetSelf && s.portee > 6) add('Longue portée',Math.min(50,5*Math.ceil((s.portee-6)/3)));
  if (s.cooldownTurns > 0 && s.runeV2.effect !== 'mana') {
    add('Recharge',-Math.min(20,5*Math.trunc(s.cooldownTurns)));
  }
  const percent = charges.reduce((n,c) => n+c.percent,0);
  const total = Math.max(ranks.Sacrifice || 0, Math.round(base*(100+percent)/100));
  return { resource:res, core, base, charges, percent, total, delta:total-base };
}

// Aucun sort d'énergie financé en PM ne peut créer des PM. La limite
// porte sur ce que le porteur a effectivement dépensé après les réductions.
export function runeManaLimit(spell, paid = spell?.pm) {
  if (spell?.runeV2?.effect !== 'mana' || !isRuneV2(spell)) return Infinity;
  const res = spell.costResource || 'pm';
  return res === 'pm' ? Math.max(0,(Number(paid) || 0)-1) : res === 'none' ? 0 : Infinity;
}

// Les transferts ne créent pas de ressources, même en alternant les
// lanceurs. Le calcul du plafond est refait après les réductions en jeu.
export function runeTransferOnly(s) {
  const w = isRuneV2(s) && s.runeV2;
  return !!w?.balance && (w.effect === 'mana' && (s.costResource || 'pm') === 'pm'
    || instantHeal(w.effect) && s.costResource === 'pv');
}

export function runeRestoreLimit(s, paid = s?.pm) {
  if (!isRuneV2(s)) return Infinity;
  if (s.runeV2.balance && s.costResource === 'pv' && (instantHeal(s.runeV2.effect) || ['drain','transfer'].includes(s.runeV2.effect))) {
    return Math.max(0,Number(paid) || 0);
  }
  return runeManaLimit(s,paid);
}

export function runeResourceIssue(w, resource) {
  if (!w?.balance) return '';
  if (w.effect === 'mana' && resource === 'none') return 'La magie ne peut pas être restaurée gratuitement.';
  if (resource !== 'pv') return '';
  if (w.effect === 'mana') return 'Choisis une autre ressource : les PV ne financent pas de PM.';
  if (instantHeal(w.effect) && !w.runes.includes('Amplification') && !w.runes.includes('Dispersion')) return '';
  if (runePath(w.effect)?.kind === 'heal') return 'Un don de PV exige un soin immédiat sur un seul allié.';
  return '';
}

export function runeWeaveIssue(spell, {matrices, limit, stateCost, light} = {}) {
  if (!isRuneV2(spell)) return '';
  const w = spell.runeV2;
  const raw = w.runes;
  if (!Array.isArray(raw) || !raw.length) return 'Choisis au moins une rune.';
  if (raw.length > limit) return 'Le nombre de runes dépasse la limite.';
  const selected = runePath(w.effect);
  if (!selected) return 'Choisis comment tes runes agissent ensemble.';
  if (w.balance && (Object.hasOwn(retired,w.effect) || raw.some(r => LEGACY_RUNES.includes(r)))) {
    return 'Cette ancienne combinaison n’est plus disponible à la création.';
  }
  if (!compatibleRecipe(raw,w.effect,matrices,limit)) {
    return 'Cette combinaison est indisponible. Choisis une autre voie ou ajuste tes runes.';
  }
  const ranks = runeRanks(raw);
  if (w.balance && needsPersistence(ranks,w.effect,matrices)) return 'Le MJ a désactivé la prolongation après rupture. Retire Durée ou Concentration.';
  if (w.effect === 'bond' && statAbbr(w.save) === '—') return 'Choisis une sauvegarde à partager.';
  if (selected.seal) {
    if (!allowedTriggers(selected).includes(w.trigger) || !Object.hasOwn(RUNE_GATES,w.gate)) return 'Choisis le déclencheur du sceau.';
    if ((w.gate === 'state' || ['gained','lost'].includes(w.trigger)) && !w.state) return 'Choisis l’état qui déclenche le sceau.';
    if (w.balance && !allowedGates(w).includes(w.gate)) return 'La condition ne correspond pas au déclencheur choisi.';
    if (w.gate === 'state' && w.trigger === 'lost') return 'Un état disparu ne peut pas être exigé simultanément.';
  }
  if (selected.chooseState) {
    if (!w.condition) return w.effect === 'dome' ? 'Choisis la bénédiction du dôme.'
      : w.effect === 'ground' ? 'Choisis l’état du sol.' : 'Choisis l’état à manipuler.';
    const rank = ranks[stateRune(w.effect)] || 0;
    const cost = stateCost?.(w.condition);
    if (rank < (cost || 1)) return 'Rang insuffisant pour cet état.';
    if (w.effect === 'dome' && cost && rank > cost) return 'Le dôme ne transmet qu’un état. Ajuste son rang en choisissant la bénédiction.';
  }
  if (w.effect === 'light' && light === false) return 'Ce noyau n’émet pas de lumière.';
  const costIssue = runeResourceIssue(w,spell.costResource);
  if (costIssue) return costIssue;
  if (runeTransferOnly(spell) && spell.costResource === 'pv' && runeRestoreLimit(spell) < 1) return 'Il faut dépenser au moins 1 PV pour en donner.';
  if (w.effect === 'mana' && runeManaLimit(spell) < 1) return 'La restauration de PM nécessite un coût réel (au moins 2 PM ou une autre ressource).';
  if (w.effect === 'weaken' && spell.afflictionMode === 'etat' && ranks.Puissance) return 'Puissance renforce les dégâts par tour, pas cet état.';
  if (selected.enchants && spell.enchantMode !== 'etat' && ranks.Enchantement > 1) return 'Pour cumuler plusieurs Enchantements, choisis le mode État.';
  return '';
}

export function weaveText(s, label = id => id) {
  const path = runeEffect(s);
  if (!path) return '';
  const w = s.runeV2;
  const ranks = runeRanks(w.runes);
  const parts = [path.name];
  if (path.seal) {
    const trigger = w.trigger === 'threshold' ? `À ${w.threshold} % des PV ou moins` : RUNE_TRIGGERS[w.trigger];
    parts.push(trigger);
    if (w.gate !== 'always') parts.push(RUNE_GATES[w.gate]);
    if (w.state && w.state !== w.condition) parts.push(label(w.state));
    parts.push(`1 charge · ${sealDuration(ranks)} tours`);
  }
  if (w.condition) parts.push(label(w.condition));
  if (path.kind === 'terrain') parts.push(terrainDuration(w)+' tours');
  if (w.effect === 'bond') parts.push('Sauvegarde de '+statAbbr(w.save));
  if (ranks.Écho) parts.push('Écho à 50 % sur la première cible');
  if (ranks.Sacrifice) parts.push('Sacrifice · 1 PV minimum restant');
  return parts.filter(Boolean).join(' · ');
}

export function forgeCombos(s) {
  const effect = runeEffect(s);
  const ranks = runeRanks(recipeRunes(s));
  const result = effect?.native ? [effect.native] : [];
  if (ranks.Durée && ranks.Concentration && s.runeV2.effect !== 'reserve') result.push('canalise_persistant');
  return result;
}
