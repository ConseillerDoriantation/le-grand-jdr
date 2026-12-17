// ══════════════════════════════════════════════════════════════════════════════
// VTT-STATE.JS — État mutable partagé de la Table de Jeu Virtuelle
// ══════════════════════════════════════════════════════════════════════════════
// Objectif : permettre le découpage de vtt.js (≈15k lignes) en modules.
// Problème : un module ES ne peut pas réassigner une variable `import`ée
// (binding en lecture seule). On regroupe donc l'état mutable de vtt.js dans
// CET objet unique `VS` (mutable par propriété), importé par vtt.js et ses
// futurs sous-modules — même patron que `features/map/map.state.js`.
//
// Migration incrémentale : les domaines sont déplacés ici un lot à la fois
// (rename `_x` → `VS.x`, sans changer le comportement). Voir
// docs/vtt-decomposition.md pour l'ordre des lots et le protocole de vérif.
// ══════════════════════════════════════════════════════════════════════════════

import { getCurrentAdventureId } from '../../data/firestore.js';

// Id de l'aventure courante — contexte de scène partagé (utilisé par tous les
// helpers de refs Firestore de la VTT). Exporté pour que les sous-modules le
// résolvent sans dépendre de vtt.js (évite un import circulaire).
export const aid = () => getCurrentAdventureId();

export const VS = {
  unsubs: [],        // listeners Firestore actifs (détachés au teardown)
  // ── Cœur de scène (état partagé par la plupart des modules) ──
  session:    {},    // doc Firestore de la session VTT courante
  pages:      {},    // pageId → doc page (scènes de la table)
  tokens:     {},    // tokenId → doc token de la page active
  terrain:    null,  // empreintes actives des sorts, dérivées des annotations de cette scène
  activePage: null,  // id de la page (scène) actuellement affichée
  stage:      null,  // Konva.Stage
  layers:     {},    // { bg, tokens, fx, ui… } → Konva.Layer
  characters: {},    // characterId → doc personnage (entités liées)
  npcs:       {},    // npcId → doc PNJ
  bestiary:   {},    // beastId → doc créature (bestiaire)
  selected:   null,  // id du token sélectionné
  tool:       'select', // outil d'interaction courant

  // ── Images de fond/avant-plan + édition de carte (futur vtt/map-images) ──
  imgTr:       null,   // Konva.Transformer pour les images BG (sous les tokens)
  imgTrFg:     null,   // Konva.Transformer pour les images FG (au-dessus des tokens)
  selImg:      null,   // id de l'image sélectionnée
  mapFocus:    null,   // calque isolé par le MJ, local uniquement
  mapMode:     false,  // true = édition carte activée (images déplaçables)
  mapLib:      { folders: [], images: [] }, // bibliothèque de cartes (world/mapLibrary)
  mapLibUnsub: null,   // unsubscribe du listener de la bibliothèque

  // ── État partagé entre modules couplés (inspector, tray, mini-fiche, combat) ──
  presence:     {},       // uid → { uid, pseudo } (joueurs actifs sur le VTT)
  miniUid:      null,     // uid du joueur dont la mini-fiche est ouverte
  miniCharId:   null,     // characterId sélectionné dans la mini-fiche
  bstTracker:   {},       // creatureId → tracker joueur (pvActuel, pmActuel, caEstimee…)
  combatHpEstimates: new Map(), // tokenId → { current, max } connu localement par ce joueur
  creatureDrops: new Map(), // pion → dépôts déjà effectués dans la réserve pendant la visite MJ
  roundReport: null, // dernier passage de round traité sur cette table (MJ uniquement)
  awaitingCombatLog: false, // premier lot public nécessaire au calcul des PV estimés
  selectedMulti: new Set(), // ids des tokens en multi-sélection
  rollMode:     'normal', // 'advantage' | 'normal' | 'disadvantage' — PARTAGÉ compétences + dés libres (lanceur)
  rollBonus:    0,        // bonus contextuel temporaire (anneau, sort, etc.) — PARTAGÉ compétences + dés libres
  rollHidden:   false,    // MJ only — jet caché des joueurs (init via lsJson dans vtt.js)
  rollSimulated: false,   // MJ only — valeurs naturelles choisies, jet toujours public et signalé
  rollSimValues: [],      // une valeur par dé physique (donc 2 d20 en avantage/désavantage)
  diceSkills:   [],       // [{name, stat}] chargées depuis world/dice_skills
  // Historique UNIFIÉ du lanceur (compétences + dés libres), le plus récent en tête.
  // Alimenté par vtt-dice.js (_vttDiceRoll) ET vtt-emotes.js (_vttRollSkill) — état
  // partagé pour éviter un import croisé (dépendance circulaire) entre ces modules.
  rollHistory:  [],       // [{ kind:'free'|'skill', label, formulaStr, total, ... }]

  // ── Caches de règles (chargés une fois, lus par le combat ET l'affichage de sorts) ──
  damageTypes:   null,    // cache types de dégâts (world/damage_types)
  weaponFormats: null,    // cache formats d'armes (world/weapon_formats)
  combatStyles:  null,    // styles et règles de combat (world/combat_styles)
};
