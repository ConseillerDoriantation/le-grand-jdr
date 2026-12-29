import { isTemporarySummonToken } from './vtt-summon-utils.js';

// Les mêmes pions peuvent arriver de la scène et de la réserve. Le SDK
// recrée les tableaux et sous-objets, y compris les délégations inchangées.
// Ne jamais sérialiser un portrait ou confondre un changement de contrôle,
// d'état ou de visibilité avec un simple pas.
function sameField(a,b,depth=0) {
  if (Object.is(a,b)) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || depth > 20) return false;
  if (typeof a.isEqual === 'function') return a.isEqual(b);
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length &&
    a.every((v,i) => sameField(v,b[i],depth+1));
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every(k => Object.hasOwn(b,k) && sameField(a[k],b[k],depth+1));
}

export function sameCharacterData(before, after) {
  return sameField(before, after);
}

// Seuls les champs qui influencent le pion et son pupitre comptent. Les
// portraits et les objets équipés peuvent contenir des images de plusieurs
// centaines de Ko : les comparer sans recréer de chaînes JSON par fiche.
const VISUAL_FIELDS = [
  // Le droit de glisser et ses écouteurs sont fixés à la création du pion.
  'uid','controlDelegates','controlRelayUid','activeBuildId',
  'nom','photoURL','photo','avatar','imageUrl','portraitUrl','activePortraitId',
  'hp','pv','pvBase','pm','pmActuel','pmCurrent','pmBase','garde','niveau','stats','statsBonus',
  'equipement','bonusAttaque','attack','ca','vitesse',
];
function selectedPortrait(entity) {
  return Array.isArray(entity.portraits)
    ? entity.portraits.find(p => p?.id === entity.activePortraitId)?.imageUrl : null;
}

// Une édition du nom ou de l'ordre doit aussi mettre à jour le sélecteur,
// sans comparer les équipements ni les photos des builds inactifs.
function buildMenuChanged(before, after) {
  if (before === after) return false;
  const a = Array.isArray(before) ? before : [];
  const b = Array.isArray(after) ? after : [];
  return a.length !== b.length || a.some((v,i) =>
    v?.id !== b[i]?.id || v?.name !== b[i]?.name || v?.nom !== b[i]?.nom);
}

export function tokenVisualChanged(before, after) {
  if (before === after) return false;
  if (!before || !after) return true;
  return VISUAL_FIELDS.some(field => !sameField(before[field],after[field])) ||
    selectedPortrait(before) !== selectedPortrait(after) || buildMenuChanged(before.builds, after.builds);
}

// Le sac, les sorts et la bourse peuvent modifier les choix et leurs coûts
// sans changer l'aspect du pion. Uniquement pour la palette ouverte.
const ACTION_FIELDS = ['inventaire','deck_sorts','sort_cats','compte','or','sorts','attaques','capacites','maitrises','weaponSpecialties'];
export function actionSourceChanged(before, after) {
  return tokenVisualChanged(before, after) ||
    ACTION_FIELDS.some(field => !sameField(before?.[field], after?.[field]));
}

// Une autre flèche ou la souris peut reprendre un pas non envoyé.
// N'envoyer que la destination finale, mais garder le premier point de repli
// et la datation du tour si le premier pas les avait ajoutés.
export function combinedStep(token, next, pending) {
  const follow = pending && pending.pageId === token.pageId &&
    (next.turnEpoch == null || pending.patch.turnEpoch === next.turnEpoch);
  const patch = follow ? { ...pending.patch, ...next } : next;
  const previous = {};
  for (const key of Object.keys(patch)) {
    previous[key] = follow && Object.hasOwn(pending.confirmed,key) ? pending.confirmed[key] : token[key];
  }
  return {patch,previous};
}

const STEPS = new Set(['col','row','moveOrigin','movedThisTurn','movedCells','bonusMvt']);
export function tokenChange(before, after) {
  if (!before || !after) return 'full';
  let result = 'same', changedEpoch = false;
  for (const key of new Set([...Object.keys(before),...Object.keys(after)])) {
    if (sameField(before[key],after[key])) continue;
    // Le premier pas d'un pion hérité date aussi son tour. Tout autre
    // changement de drapeau impose toujours l'actualisation complète.
    if (key === 'turnEpoch') { changedEpoch = true; continue; }
    if (!STEPS.has(key)) return 'full';
    result = 'move';
  }
  return changedEpoch && result === 'same' ? 'full' : result;
}

// Les participants d’un sous-groupe jouent réellement sur leur scène,
// y compris quand le MJ regarde la scène par défaut.
export function sharedScene(session, id) {
  return !!id && (session?.activePageId === id || Object.values(session?.playerPages || {}).includes(id));
}

// Seuls les pions de rencontre appartiennent à la scène. Les personnages,
// figurants et PNJ durables restent disponibles dans la distribution.
export function sceneRemovalPlan(id, pawns, drawings, session) {
  if (Object.hasOwn(session?.combatHolds || {},id)) return {reason:'Reprends ou abandonne le combat suspendu avant de supprimer cette scène.'};
  if (sharedScene(session,id)) {
    return {reason:'Cette scène est encore partagée avec des joueurs.'};
  }
  const reserve = [], erase = [], art = [];
  for (const pawn of pawns) {
    if (pawn.pageId !== id) continue;
    if (session?.combat?.active && session.combat.activeTokenId === pawn.id) {
      return {reason:'Termine le tour du pion actif avant de supprimer cette scène.'};
    }
    if (isTemporarySummonToken(pawn)) {
      return {reason:'Rappelle les invocations de cette scène pour conserver leurs PV et PM.'};
    }
    if (pawn.type === 'enemy' && !pawn.characterId && !pawn.npcId) erase.push(pawn.id);
    else reserve.push(pawn.id);
  }
  for (const row of drawings) if (row.pageId === id) art.push(row.id);
  return {reserve, erase, art};
}

// Les images d'une carte peuvent contenir de longues URL de données. Comparer
// les propriétés plates sans sérialiser tout le fond à chaque porte ouverte.
export function sceneLayerChanged(before, after) {
  if (before === after) return false;
  const prev = before || [], next = after || [];
  return prev.length !== next.length || prev.some((item,index) => {
    const other = next[index];
    if (item === other) return false;
    if (!item || !other) return true;
    const keys = Object.keys(item);
    return keys.length !== Object.keys(other).length ||
      keys.some(key => !Object.hasOwn(other,key) || item[key] !== other[key]);
  });
}

// Firestore ne garantit pas dans quel ordre arrivent la liste des scènes et
// le document de séance. Seul le MJ a le droit de prévisualiser une scène
// arbitraire. On distingue explicitement "pas encore reçu" et "aucun partage".
export function sceneForViewer({ pages, session, uid, admin, current, startingScene, pagesReady, sessionReady }) {
  const available = id => id && Object.hasOwn(pages, id) ? pages[id] : null;
  if (admin) {
    const preview = available(startingScene) || available(current);
    if (preview) return { page:preview };
  }
  if (!sessionReady || !pagesReady) return { status:'loading' };
  const shared = available(session?.activePageId);
  if (!admin) {
    const page = available(session?.playerPages?.[uid]) || shared;
    return page ? { page } : { status:'waiting' };
  }
  const page = shared || Object.values(pages).sort((a,b) => (a.order ?? 0) - (b.order ?? 0))[0];
  return page ? { page } : { status:'empty' };
}

// Le joueur n'a pas besoin de la pellicule du MJ. Une affectation individuelle
// prime ; on ne suit le partage commun que si cette affectation n'existe pas.
// Un document absent reste écouté pour récupérer automatiquement une scène restaurée.
export function playerSceneFeed(listen, publish) {
  const streams = new Map();
  let assigned, shared;
  function follow(id) {
    if (!id) return null;
    if (!streams.has(id)) {
      const current = {};
      streams.set(id, current);
      current.stop = listen(id, page => {
        if (streams.get(id) !== current) return; // callback tardif d'une ancienne scène
        current.page = page;
        reconcile();
      });
    }
    return streams.get(id).page;
  }
  function reconcile() {
    const personal = follow(assigned);
    const fallback = personal === null ? shared : null;
    const visible = fallback ? follow(fallback) : personal;
    for (const [id, stream] of streams) {
      if (id !== assigned && id !== fallback) {
        streams.delete(id);
        stream.stop();
      }
    }
    // undefined : réponse en attente ; null : aucun partage disponible.
    publish(visible);
  }
  const valid = id => typeof id === 'string' && id && !id.includes('/') ? id : null;
  return {
    sync(session, uid) {
      const personal = valid(session?.playerPages?.[uid]);
      const common = valid(session?.activePageId);
      if (assigned === personal && shared === common) return;
      assigned = personal;
      shared = common;
      reconcile();
    },
    pause() {
      assigned = shared = undefined;
      const previous = [...streams.values()];
      streams.clear();
      previous.forEach(stream => stream.stop());
    },
  };
}

// Pellicule repliée : suivre la scène partagée, sans charger tous les plans.
// L'ouverture de la bibliothèque passe le relais au flux de collection. La
// scène reste interactive jusqu'à la confirmation de la liste complète.
export function gmSceneFeed({ listen, catalog, show, showCatalog, error }) {
  let single, full, stopped = false;
  function detachOne() {
    const old = single;
    single = null;
    old?.stop?.();
  }
  function expand() {
    if (stopped) return Promise.resolve(false);
    if (full) return full.ready;
    const source = {};
    full = source;
    source.ready = new Promise(resolve => { source.resolve = resolve; });
    const fail = err => {
      if (stopped || source !== full) return;
      full = null;
      source.resolve(false);
      error(err);
    };
    let first = true;
    try {
      source.stop = catalog((snapshot, replay) => {
        if (stopped || source !== full) return;
        // Un cache de la scène seule ne constitue pas un inventaire : on ne
        // peut pas s'en servir pour réordonner ou déclarer une scène absente.
        if (snapshot.metadata?.fromCache && first && single) return;
        const confirmed = !snapshot.metadata?.fromCache;
        if (confirmed) detachOne();
        showCatalog(snapshot, first || replay);
        first = false;
        if (confirmed) source.resolve(true);
      }, fail);
    } catch (err) { fail(err); }
    return source.ready;
  }
  return {
    expand,
    sync(id) {
      // Un arrêt volontaire du partage laisse la préparation du MJ en place.
      if (single && !id) return;
      if (stopped || full) return;
      if (!id || typeof id !== 'string' || id.includes('/') || (single && single.id !== id)) {
        // Un autre MJ a déplacé le groupe : ne pas quitter notre aperçu.
        return expand();
      }
      if (single) return;
      const current = {id};
      single = current;
      current.stop = listen(id, page => {
        if (current !== single) return;
        if (page) show(page);
        else expand(); // carte supprimée ou référence périmée
      }, err => {
        if (current !== single) return;
        detachOne();
        error(err);
      });
    },
    stop() {
      stopped = true;
      detachOne();
      full?.stop?.();
      full?.resolve(false);
      full = null;
    },
  };
}
