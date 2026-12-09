// ══════════════════════════════════════════════════════════════════════════════
// ADMIN-UI.JS — Chargement à la demande des modales et toasts d'un écran d'admin
// ──────────────────────────────────────────────────────────────────────────────
// Les modules de règles (character-rules, equipment-slots, armor-set-settings)
// restent purs à l'import (testés sous Node, sans DOM) : ils ne chargent modal.js
// et notifications.js qu'à l'ouverture de leur écran MJ.
//
//   ({ openModal, closeModalDirect, setModalCloseGuard, clearModalCloseGuard, showNotif }
//     = await loadAdminUi());
// ══════════════════════════════════════════════════════════════════════════════

let _promise = null;

export function loadAdminUi() {
  _promise ||= Promise.all([import('./modal.js'), import('./notifications.js')])
    .then(([modal, notifications]) => ({
      openModal: modal.openModal,
      closeModalDirect: modal.closeModalDirect,
      setModalCloseGuard: modal.setModalCloseGuard,
      clearModalCloseGuard: modal.clearModalCloseGuard,
      showNotif: notifications.showNotif,
    }));
  return _promise;
}
