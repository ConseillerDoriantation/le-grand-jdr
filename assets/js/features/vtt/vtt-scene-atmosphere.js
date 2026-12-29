import { db } from '../../config/firebase.js';
import { mutateInCol } from '../../data/firestore.js';
import { STATE } from '../../core/state.js';
import { aid, VS } from './vtt-state.js';
import { sceneAtmosphere } from './vtt-atmosphere.js';
import { sameCharacterData } from './vtt-scene-state.js';
import { showNotif } from '../../shared/notifications.js';

export async function saveAtmosphere(page,change) {
  const adventure = aid(), uid = STATE.user?.uid;
  const valid = () => adventure && uid && aid() === adventure && uid === STATE.user?.uid && STATE.isAdmin &&
    STATE.currentPage === 'vtt' && VS.pages[page?.id] && !db.training;
  if (!valid()) return false;
  const old = sceneAtmosphere(page.atmosphere);
  const next = sceneAtmosphere({...old,...change});
  if (sameCharacterData(old,next)) return true;
  try {
    const saved = await mutateInCol('vttPages',page.id,scene => {
      if (!valid() || !scene || page.sceneVersion?.instance !== scene.sceneVersion?.instance ||
          !sameCharacterData(old,sceneAtmosphere(scene.atmosphere))) return null;
      return {atmosphere:Object.keys(next).length ? next : null};
    },{patch:true});
    if (!saved) showNotif('Cette scène a changé. Rouvre ses réglages pour les actualiser.','info');
    return !!saved;
  } catch (error) {
    console.warn('[vtt] ambiance de scène',error);
    showNotif('La configuration de la scène n’a pas pu être enregistrée.','error');
    return false;
  }
}
