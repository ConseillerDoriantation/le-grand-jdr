// ══════════════════════════════════════════════════════════════════════════════
// SHARED / CRUD.JS — Helpers pour les opérations CRUD récurrentes
// ══════════════════════════════════════════════════════════════════════════════
import { confirmModal } from './modal.js';
import { updateInCol, addToCol, deleteFromCol, saveDoc, getCurrentAdventureId } from '../data/firestore.js';
import { notifySaveError, showNotif } from './notifications.js';
import { jsonClone } from './clone.js';

/**
 * Affiche une confirmation puis supprime le document si confirmé.
 * Retourne true si supprimé, false si annulé ou erreur Firestore.
 * L'appelant gère showNotif et le re-render.
 */
export async function confirmDelete(col, id, message, opts = {}) {
  const { snapshot = null, onRestore = null, successMessage = 'Élément supprimé.', confirmed = false, ...modalOpts } = opts;
  // `confirmed` sert aux interfaces qui portent déjà une confirmation explicite
  // dans leur propre pied de page (sans perdre pour autant l'undo commun).
  const recover = col === 'story' || col === 'shop';
  const adventure = recover && getCurrentAdventureId();
  if (recover) message += (col === 'story'
    ? ' Les groupes liés seront conservés.'
    : ' Les exemplaires des joueurs resteront dans leurs inventaires.') +
    ' Récupérable 7 jours dans la corbeille de ce navigateur.';
  if (!confirmed && !await confirmModal(message, modalOpts)) return false;
  try {
    if (recover) {
      const { trashRecord, recoverEntry } = await import('./recovery.js');
      if (!adventure || getCurrentAdventureId() !== adventure) {
        showNotif('L’aventure a changé. Suppression annulée.', 'info');
        return false;
      }
      const entry = await trashRecord(col,id);
      showNotif(successMessage, 'success', {
        duration:7000,
        action:{ label:'↶ Annuler', onClick:async () => {
          const {data} = await recoverEntry(entry);
          await onRestore?.({ ...data,id });
          showNotif('Suppression annulée.', 'success');
        }},
      });
      return true;
    }
    await deleteFromCol(col, id);
    if (snapshot) {
      const restoreData = typeof structuredClone === 'function'
        ? structuredClone(snapshot)
        : jsonClone(snapshot);
      delete restoreData.id;
      showNotif(successMessage, 'success', {
        duration: 7000,
        action: {
          label: '↶ Annuler',
          onClick: async () => {
            await saveDoc(col, id, restoreData);
            await onRestore?.({ ...restoreData, id });
            showNotif('Suppression annulée.', 'success');
          },
        },
      });
    }
    return true;
  } catch (e) {
    notifySaveError(e);
    return false;
  }
}

/**
 * Persiste un patch Firestore silencieusement.
 * Affiche un toast d'erreur si la sauvegarde échoue, rien si succès.
 * À utiliser pour les sauvegardes inline (toggle, champ unique…).
 * Retourne true si sauvegardé, false si erreur.
 */
export async function trySave(col, id, patch) {
  try {
    await updateInCol(col, id, patch);
    return true;
  } catch (e) {
    notifySaveError(e);
    return false;
  }
}

/**
 * Crée ou met à jour un document Firestore.
 * Si id est fourni → updateInCol (merge). Sinon → addToCol (création auto-id).
 * Retourne true si succès, false si erreur.
 */
export async function tryUpsert(col, id, data) {
  try {
    if (id) await updateInCol(col, id, data);
    else await addToCol(col, data);
    return true;
  } catch (e) {
    notifySaveError(e);
    return false;
  }
}

/**
 * Écrit (set/replace) un document Firestore via saveDoc.
 * Affiche un toast d'erreur si l'écriture échoue.
 * Retourne true si sauvegardé, false si erreur.
 */
export async function tryDoc(col, id, data) {
  try {
    await saveDoc(col, id, data);
    return true;
  } catch (e) {
    notifySaveError(e);
    return false;
  }
}
