// ══════════════════════════════════════════════════════════════════════════════
// DÉMO — « Le pont de Valserre » : une rencontre prête à jouer pour un nouveau MJ.
//
//   buildDemoCampaign({ uid, pseudo }) → même format qu'un backup de campagne
//   (importAdventure, data/firestore.js), créé via « Essayer la démo ».
//
// Module pur (testé). Collections du socle GRATUIT uniquement, et jamais les champs
// VTT avancés : les règles Firestore refuseraient tout le lot. Textes, créatures et
// carte (assets/demo/) sont originaux.
// ══════════════════════════════════════════════════════════════════════════════

export const DEMO_NAME = 'Démo — Le pont de Valserre';
export const DEMO_DESCRIPTION = 'Une rencontre prête à jouer pour découvrir Grimorium. Modifie tout, ou supprime-la quand tu veux.';
export const DEMO_MAP = './assets/demo/pont-de-valserre.webp';

const SCENE = 'demo_scene_pont';
const MISSION = 'demo_mission_pont';

const weapon = (nom, degats, stat, portee, extra = {}) => ({
  nom, template: 'arme', degats, degatsStat: stat, degatsStats: [stat], toucherStat: stat, portee, quantite: 1, ...extra,
});

const spell = (id, nom, icon, effet, values) => ({
  id, nom, icon, effet, designMode: 'classic', classicFormulaFinal: true, runes: [], actif: true,
  mjValidation: 'ok', actionMode: 'action', costResource: 'pm', zoneW: null, zoneH: null, zoneShape: 'rect',
  dureeBase: 0, classicDuration: 0, cooldownTurns: 0, invocation: null, noyau: '', noyauTypeId: null, noyauTypeIds: [],
  ...values,
});

const HEROES = [
  {
    id: 'demo_brena', nom: 'Bréna Corvelame', race: 'Humaine', classe: 'Garde de caravane', pvBase: 12, pmBase: 4,
    stats: { force: 16, dexterite: 12, constitution: 15, intelligence: 8, sagesse: 11, charisme: 13 },
    arme: weapon('Épée de garde', '1d8', 'force', '1'),
    notes: 'Elle a promis de ramener le chargement avant la foire.',
    cell: { col: 7, row: 10 },
  },
  {
    id: 'demo_ysolt', nom: 'Ysolt des Roseaux', race: 'Humaine', classe: 'Mage herboriste', pvBase: 8, pmBase: 12,
    stats: { force: 8, dexterite: 13, constitution: 12, intelligence: 16, sagesse: 14, charisme: 11 },
    arme: weapon('Bâton noueux', '1d6', 'force', '1'),
    sorts: [
      spell('demo_sort_braise', 'Trait de braise', '🔥', 'Une braise file vers la cible.', {
        types: ['offensif'], classicEffect: 'damage', classicTarget: 'enemy', degats: '2d6',
        toucherStat: 'intelligence', degatsStat: 'intelligence', pm: 2, portee: 8,
      }),
      spell('demo_sort_seve', 'Sève apaisante', '🌿', 'La sève referme une blessure.', {
        types: ['defensif'], classicEffect: 'heal', classicTarget: 'ally', typeSoin: true, soin: '1d8', degats: '',
        protectionMode: 'soin', toucherStat: 'none', degatsStat: 'sagesse', pm: 3, portee: 4,
      }),
    ],
    notes: 'La brume du pont n’a rien de naturel, elle en est sûre.',
    cell: { col: 5, row: 11 },
  },
  {
    id: 'demo_tam', nom: 'Tam Belle-Flèche', race: 'Halfelin', classe: 'Pisteur', pvBase: 10, pmBase: 6,
    stats: { force: 11, dexterite: 16, constitution: 13, intelligence: 10, sagesse: 15, charisme: 9 },
    arme: weapon('Arc court', '1d6', 'dexterite', '10'),
    notes: 'Il connaît le nom du chef des pillards. Il ne l’a pas encore dit.',
    cell: { col: 8, row: 9 },
  },
];

const attack = (id, nom, degats, stat, extra = {}) => ({
  id, nom, degats, degatsStat: stat, degatsFlat: 0, toucherStat: stat, toucherFlat: 2, toucherAuto: false,
  portee: 1, format: 'physique', damageTypeId: 'physique', info: '', ...extra,
});

const CREATURES = [
  {
    id: 'demo_loup', nom: 'Loup des brumes', type: 'Bête', rang: 'classique', niveau: 1, dangerositeXp: 50,
    pvMax: 11, ca: 12, vitesse: 8, initiative: 2,
    force: 12, dexterite: 15, constitution: 12, intelligence: 3, sagesse: 12, charisme: 6,
    description: 'Il suit la brume et chasse en meute. Seul, il recule.',
    armesNaturelles: [attack('demo_loup_morsure', 'Morsure', '1d6', 'dexterite')],
    traits: [{ nom: 'Chasse en meute', description: 'Il préfère attaquer une cible déjà engagée par un autre loup.' }],
    cells: [{ col: 17, row: 9 }, { col: 18, row: 11 }],
  },
  {
    id: 'demo_pillard', nom: 'Pillard du pont', type: 'Humanoïde', rang: 'classique', niveau: 1, dangerositeXp: 50,
    pvMax: 13, ca: 13, vitesse: 6, initiative: 1,
    force: 13, dexterite: 13, constitution: 12, intelligence: 10, sagesse: 9, charisme: 9,
    description: 'Il rançonne les voyageurs, mais fuit dès que son chef tombe.',
    armesNaturelles: [
      attack('demo_pillard_hachette', 'Hachette', '1d6', 'force'),
      attack('demo_pillard_fronde', 'Fronde', '1d4', 'dexterite', { portee: 8 }),
    ],
    traits: [],
    cells: [{ col: 21, row: 7 }],
  },
  {
    id: 'demo_orsk', nom: 'Orsk le Passeur', type: 'Humanoïde', rang: 'elite', niveau: 2, dangerositeXp: 200,
    pvMax: 27, ca: 14, vitesse: 6, initiative: 1,
    force: 16, dexterite: 12, constitution: 15, intelligence: 11, sagesse: 10, charisme: 14,
    description: 'Ancien gardien du pont. Il négocie avant de frapper, et tient parole.',
    armesNaturelles: [attack('demo_orsk_gaffe', 'Gaffe ferrée', '1d10', 'force', { portee: 2 })],
    traits: [{ nom: 'Tout se paie', description: 'Contre 20 pièces d’or ou un vrai service, il laisse passer le groupe.' }],
    cells: [{ col: 22, row: 5 }],
  },
];

const NPCS = [
  {
    id: 'demo_maelis', nom: 'Maëlis Torval', role: 'Marchande', lieu: 'Valserre',
    description: 'Elle offre 50 pièces d’or à qui retrouve sa charrette. Elle ne dit pas ce que contient le coffre.',
  },
  {
    id: 'demo_edwin', nom: 'Vieil Edwin', role: 'Pêcheur', lieu: 'Rive ouest',
    description: 'Il a vu passer les pillards à l’aube et connaît un gué, au sud du pont.',
  },
];

const token = (base, cell) => ({
  characterId: null, npcId: null, beastId: null, ownerId: null, pageId: SCENE, ...cell,
  visible: true, imageUrl: null, movement: null, range: 1, attack: null, defense: null, hp: null, hpMax: null,
  movedThisTurn: false, attackedThisTurn: false, bonusActionThisTurn: false, reactionThisTurn: false, ...base,
});

// `mapUrl` : adresse complète. Un chemin relatif serait renvoyé vers le dépôt GitHub
// par défaut (resolveMapImageUrl), donc introuvable si le site est servi d'ailleurs.
export function buildDemoCampaign({ uid, pseudo = '', mapUrl = DEMO_MAP }) {
  const characters = HEROES.map(({ arme, sorts = [], cell: _cell, ...hero }) => ({
    ...hero, uid, ownerPseudo: pseudo, titres: [], niveau: 1, or: 15, exp: 0, statsBonus: {},
    inventaire: [{ ...arme }, { nom: 'Potion de soin', type: 'Consommable', description: 'Rend 1d8 + 2 PV.', quantite: 1 }],
    equipement: { 'Main principale': { ...arme, sourceInvIndex: 0 } },
    deck_sorts: sorts, quetes: [],
  }));
  const participants = characters.map(c => ({ charId: c.id, uid, nom: c.nom }));

  const vttTokens = [
    // `auto_c_<id>` : l'identifiant que la synchronisation du VTT attend pour un personnage.
    ...HEROES.map(h => ({ id: `auto_c_${h.id}`, ...token({ name: h.nom, type: 'player', characterId: h.id, ownerId: uid }, h.cell) })),
    ...CREATURES.flatMap(c => c.cells.map((cell, i) => ({
      id: `${c.id}_${i + 1}`, ...token({ name: i ? `${c.nom} ${i + 1}` : c.nom, type: 'enemy', beastId: c.id }, cell),
    }))),
  ];

  return {
    type: 'le-grand-jdr.campaign',
    version: 1,
    collections: {
      characters,
      npcs: NPCS.map(npc => ({ ...npc })),
      bestiary: CREATURES.map(({ cells: _cells, ...creature }, ordre) => ({
        emoji: '', environnement: 'Rives de la Valserre', pmMax: 0, tokenW: 1, tokenH: 1, imageUrl: '', hidden: true, ordre,
        resistances: [], immunites: [], absorptions: [], faiblesses: [], actions: [], butins: [], ...creature,
      })),
      story: [{
        id: MISSION, type: 'mission', titre: 'Le pont de Valserre', acte: 'Acte I', axe: '', date: '', lieu: 'Pont de Valserre',
        description: 'La charrette de Maëlis Torval n’est jamais arrivée. Elle gît au bout du pont, vide, dans une brume qui ne se lève plus. Retrouvez le coffre volé et rouvrez la route.',
        imageUrl: '', participants, statut: 'En cours', visibleJoueurs: true, liens: [], ordre: 0, groupes: [],
      }],
      story_meta: [{ id: 'actes', list: ['Acte I'] }],
      quests: [{
        id: 'demo_groupe_pont', missionId: MISSION, titre: 'Les convoyeurs', statut: 'active',
        participants, participantsRequis: 0, difficulte: 'moyen',
      }],
      vttPages: [{
        id: SCENE, name: 'Le pont de Valserre', folder: '', cols: 30, rows: 20, order: 0,
        backgroundImages: [{ id: 'demo_fond', url: mapUrl, sourcePath: '', x: 0, y: 0, w: 30, h: 20, role: 'background' }],
      }],
      vttTokens,
      vtt: [{ id: 'session', activePageId: SCENE }],
    },
  };
}
