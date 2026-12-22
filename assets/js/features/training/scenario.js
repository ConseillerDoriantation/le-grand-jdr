import { jsonClone } from '../../shared/clone.js';

export const BOARD = { cols: 16, rows: 10 };
export const START = { col: 5, row: 5 };

export function startingLayout() {
  return {
    blocks: [{ col: 7, row: 2 }, { col: 7, row: 3 }, { col: 11, row: 7 }],
    targets: [
      { col: 6, row: 5, kind: 'enemy' },
      { col: 10, row: 4, kind: 'enemy' },
      { col: 4, row: 3, kind: 'ally' },
    ],
  };
}

// Une copie autonome, jamais de référence partagée avec l'éditeur de la fiche.
export function trainingHero(character, draft = null, index = -1) {
  const hero = jsonClone(character);
  Object.assign(hero, { id: 'hero', uid: 'solo', controlDelegates: [] });
  if (!Array.isArray(hero.deck_sorts)) hero.deck_sorts = [];
  let spellIndex = -1;
  if (draft) {
    spellIndex = index >= 0 && index < hero.deck_sorts.length ? index : hero.deck_sorts.length;
    hero.deck_sorts[spellIndex] = {
      ...jsonClone(draft), id: 'trial', actif: true, mjValidation: 'ok', mjValidated: true,
    };
  }
  return { hero, spellIndex };
}
