// ══════════════════════════════════════════════════════════════════════════════
// SHARED / CHAR-SESSION.JS — Contexte courant de la fiche personnage
//
// Remplace les globals window._currentChar / window._canEditChar /
// window._currentCharTab / window._renderTab / window.renderCharSheet /
// window.refreshOrDisplay utilisés par les sous-modules de characters/.
//
// Usage :
//   characters.js  → charSession.set(c, canEdit, tab)
//                    charSession.bindRender(renderTab, renderSheet, refresh, syncSheet)
//   sous-modules   → import { charSession } from '../../../shared/char-session.js'
// ══════════════════════════════════════════════════════════════════════════════

import { STATE } from '../core/state.js';

let _char    = null;
let _canEdit = false;
let _tab     = 'combat';

let _renderTabFn  = null;
let _renderSheetFn = null;
let _refreshFn    = null;
let _syncSheetFn  = null;

export const isSheetOverview = tab => ['apercu', 'apercu-sorts', 'apercu-sac'].includes(tab);

export const charSession = {
  // Appelé par characters.js à chaque rendu de fiche
  set(char, canEdit, tab) { _char = char; _canEdit = canEdit; _tab = tab; },

  // Appelé une fois par characters.js après définition de ses fonctions de rendu
  bindRender(renderTab, renderSheet, refresh, syncSheet) {
    _renderTabFn   = renderTab;
    _renderSheetFn = renderSheet;
    _refreshFn     = refresh;
    _syncSheetFn   = syncSheet;
  },

  getCurrentChar()    { return _char; },
  getCanEditChar()    { return _canEdit; },
  getCurrentCharTab() { return _tab; },

  renderTab(tab, c, canEdit)  { _renderTabFn?.(tab, c ?? _char, canEdit ?? _canEdit); },
  renderSheet(c, tab)          { _renderSheetFn?.(c ?? _char, tab); },
  refresh(c)                   { _refreshFn?.(c); },
  syncSheet(previous, current) { _syncSheetFn?.(previous, current); },
};

// Garde d'un rendu différé (onglet dont le code se charge à la demande) :
// à appeler AVANT l'import, à tester APRÈS. Faux si l'on a changé de fiche,
// d'onglet, de page, de compte ou d'aventure, ou si l'app est masquée
// (déconnexion, choix d'aventure : le DOM de la fiche reste en place, caché).
export function charTabGuard(tab) {
  const key = () => [STATE.user?.uid, STATE.adventure?.id, STATE.currentPage, _char?.id].join('|');
  const start = key();
  return () => key() === start
    && STATE.currentPage === 'characters'
    && _tab === tab
    && document.getElementById('app')?.style.display !== 'none'
    && !!document.getElementById('char-tab-content')?.isConnected;
}
