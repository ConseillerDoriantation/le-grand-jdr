// ══════════════════════════════════════════════════════════════════════════════
// VTT-COMBAT-TURNS.JS — Cycle de combat : démarrer/terminer, tours, round suivant
// ══════════════════════════════════════════════════════════════════════════════
// Extrait de vtt.js (découpage, voir docs/vtt-decomposition.md).
// Gère l'état de combat (VS.session.combat) : démarrer/terminer (reset des flags
// de tour + conversion des durées différées), réinitialiser le tour d'un token,
// basculer action bonus/réaction, et _vttNextRound (effets périodiques DoT/regen,
// expiration buffs/états/summons, sauvegardes de concentration).
// Couplage runtime vers vtt.js (helpers combat, hoisted) : _rollDiceDetailed,
// _setHp, _persistInvocationState, _vttTriggerConcentrationSave,
// _vttBreakConcentrationEffects. L'overlay d'ordre de combat = vtt-combat-tracker.js.
// ══════════════════════════════════════════════════════════════════════════════
import { STATE } from '../../core/state.js';
import { VS } from './vtt-state.js';
import { summonExpired, effectRound, periodicFormula, periodicHealShares, effectIsActive, resolvePendingDuration } from './vtt-effect-clock.js';
import { db, updateDoc, setDoc, serverTimestamp, writeBatch, deleteField } from '../../config/firebase.js';
import { showNotif } from '../../shared/notifications.js';
import { confirmModal } from '../../shared/modal.js';
import { sameCharacterData } from './vtt-scene-state.js';
import { _sesRef, _tokRef } from './vtt-refs.js';
import { _live } from './vtt-effective.js';
import { normalizeTokenTurnOrder, turnParticipants, turnCursor, tokenBuffLabel, moveInTurnOrder } from './vtt-token-visual.js';
import { canSignalTurn, finishTurnKey, isTurnFinished, TURN_EPOCH_ENABLED, nextTurnEpoch, roundTurnReset, stampTurnPatch, TURN_FLAG_RESET } from './vtt-turn-flags.js';
import { bumpHeal } from '../../shared/stats.js';
import { _vttPublishOptimisticLog } from './vtt-chat.js';
import { _renderCombatTrackerSoon, openRoundReport, _turnTimerStartMs } from './vtt-combat-tracker.js';
import { newTurnClock, changeTurnClock } from './vtt-clock.js';
import { frozenPawn, combatHold } from './vtt-combat-hold.js';
import { _renderInspectorSoon } from './vtt-inspector.js';
import { rememberTurn } from './vtt-turn-brief.js';
import { _requestPlayerReserve, _canControlToken, CONDITION_BY_ID, _rollDiceDetailed, _setHp, _persistInvocationState, _vttTriggerConcentrationSave, _vttBreakConcentrationEffects, _vttExpireSpellZones, _turnEpoch, _applyTurnEpoch, _vttLogTargetFields, _vttApplyBeastAuras } from './vtt.js';
import { rechargeCreature, creatureRegen, isInnateEffect, keepInnateEffect } from './vtt-creature-uses.js';

function _turnOrderForActivePage() {
  const pageId=VS.activePage?.id;
  if (!pageId) return [];
  const tokens = turnParticipants(VS.tokens, pageId, true);
  return normalizeTokenTurnOrder(
    VS.session?.combat?.turnOrders?.[pageId] || [],
    tokens,
    token=>_live(token).displayName||token.name||token.id,
  );
}

// Remise à zéro des drapeaux de tour (début de combat, round suivant). Quota :
// un token daté par l'époque de tour n'a RIEN à écrire (ses drapeaux sont périmés
// d'eux-mêmes) ; un token hérité ne réinitialise que les drapeaux posés, et il est
// daté au passage. `epoch` = nouvelle époque, null si le mécanisme est désactivé.
function _turnResetPatch(tokData, epoch) {
  return roundTurnReset(tokData, epoch, deleteField);
}

// Commit par lots de 400 opérations (limite Firestore : 500 par batch). Un seul
// batch géant échouait en bloc — silencieusement — au-delà de 500 tokens.
async function _commitTokenOps(ops, onTable) {
  const failed = new Set();
  for (let offset = 0; offset < ops.length; offset += 400) {
    if (!onTable()) break;
    const batch = ops.slice(offset, offset + 400);
    try {
      const b = writeBatch(db);
      batch.forEach(op => op.del ? b.delete(_tokRef(op.id)) : b.update(_tokRef(op.id), op.data));
      await b.commit();
    } catch (error) {
      console.warn('[vtt] Mise à jour des pions du round', error);
      for (const op of batch) failed.add(op.id);
    }
  }
  return failed;
}

// Le snapshot local met à jour simultanément le ruban, le pion et le pupitre.
// Pré-écrire dans VS.session empêchait ce dernier de détecter le changement.
async function _saveTurnOrder(order, activeTokenId) {
  const pageId = VS.activePage?.id;
  const combat = VS.session?.combat;
  if (!pageId || !combat?.active) return;
  const saved = combat.turnOrders?.[pageId];
  const change = {};
  if (!saved || order.length !== saved.length || order.some((id,i) => saved[i] !== id)) {
    change.turnOrders = { [pageId]:order };
  }
  if (activeTokenId !== undefined && activeTokenId !== combat.activeTokenId) {
    change.activeTokenId = activeTokenId;
    Object.assign(change, newTurnClock(serverTimestamp()));
  }
  if (!Object.keys(change).length) return;
  try {
    await setDoc(_sesRef(),{combat:change},{merge:true});
  } catch (error) {
    _renderCombatTrackerSoon();
    console.warn('[vtt] ordre de passage', error);
    showNotif("Impossible d’enregistrer l’ordre de passage",'error');
  }
}

// Marqueur de disponibilité : aucune dépense, aucun journal et surtout
// aucun changement d'ordre. Une seule écriture sur le pion déjà écouté.
const _finishPending = new Set();
export function finishTurnActor() {
  const combat = VS.session?.combat;
  const id = combat?.activeTokenId || VS.selected || document.getElementById('vtt-inspector')?.dataset.tokenId;
  const token = VS.tokens[id]?.data;
  if (!token || (!STATE.isAdmin && token.visible === false)) return null;
  if (!canSignalTurn(token, combat, VS.activePage?.id, _canControlToken(token))) return null;
  return token;
}

export async function _vttFinishTurn(id, roundKey, expected) {
  const token = finishTurnActor();
  const combat = VS.session?.combat;
  const epoch = finishTurnKey(combat);
  if (!token || token.id !== id || epoch !== Number(roundKey) || _finishPending.has(id)) return;
  const done = isTurnFinished(token, combat);
  if (String(expected) !== String(done)) return;
  const previous = token.turnDoneEpoch;
  const turnDoneEpoch = done ? null : epoch;
  const at = Date.now(), scope = STATE.adventure?.id + ':' + STATE.user?.uid;
  _finishPending.add(id);
  token.turnDoneEpoch = turnDoneEpoch;
  _renderCombatTrackerSoon();
  try {
    await updateDoc(_tokRef(id), { turnDoneEpoch });
    if (STATE.adventure?.id + ':' + STATE.user?.uid === scope) rememberTurn(scope,id,combat,!done,at);
  } catch (error) {
    if (VS.tokens[id]?.data === token && token.turnDoneEpoch === turnDoneEpoch) token.turnDoneEpoch = previous;
    console.warn('[vtt] fin de tour non transmise', error);
    showNotif('Fin de tour non transmise. Vérifie les droits de ce pion.', 'error');
  } finally {
    _finishPending.delete(id);
    _renderCombatTrackerSoon();
    _renderInspectorSoon();
  }
}

export async function _vttResetTurn(id) {
  if (!STATE.isAdmin) return;
  const token = VS.tokens[id]?.data;
  if (!token) return;
  const patch = stampTurnPatch(token, { ...TURN_FLAG_RESET }, _turnEpoch());
  if (isTurnFinished(token, VS.session?.combat)) patch.turnDoneEpoch = null;
  const previous = Object.fromEntries(Object.keys(patch).map(key => [key, token[key]]));
  Object.assign(token, patch);
  _renderCombatTrackerSoon();
  try {
    await updateDoc(_tokRef(id), patch);
    showNotif('Tour réinitialisé', 'success');
  } catch {
    Object.assign(token, previous);
    _renderCombatTrackerSoon();
    showNotif('Erreur reset tour', 'error');
  }
}

export async function _vttToggleTurnFlag(id, field) {
  if (!STATE.isAdmin || !["attackedThisTurn", "bonusActionThisTurn", "reactionThisTurn"].includes(field)) return;
  const token = VS.tokens[id]?.data;
  if (!token) return;
  const patch = stampTurnPatch(token, { [field]: !token[field] }, _turnEpoch());
  const previous = Object.fromEntries(Object.keys(patch).map(key => [key, token[key]]));
  Object.assign(token, patch);
  _renderCombatTrackerSoon();
  await updateDoc(_tokRef(id), patch).catch(() => {
    Object.assign(token, previous);
    _renderCombatTrackerSoon();
    showNotif("Erreur de suivi du tour", "error");
  });
}

export async function _vttSetActiveTurn(id) {
  if (!STATE.isAdmin || !VS.session?.combat?.active) return;
  const order = _turnOrderForActivePage();
  if (!order.includes(id)) return;
  await _saveTurnOrder(order,VS.session.combat.activeTokenId === id ? null : id);
}

export async function _vttMoveTurnOrder(id, delta) {
  if (!STATE.isAdmin || !VS.session?.combat?.active) return;
  const order = _turnOrderForActivePage();
  const next = moveInTurnOrder(order,id,delta);
  if (next !== order) await _saveTurnOrder(next);
}

export async function _vttNextActiveTurn() {
  if (!STATE.isAdmin || !VS.session?.combat?.active) return;
  const order=_turnOrderForActivePage();
  if (!order.length) return showNotif('Aucun token sur cette scène','info');
  const { next } = turnCursor(order, VS.session.combat.activeTokenId);
  await _saveTurnOrder(order, next);
}

// Le nouveau temps indicatif conserve le début réel du tour.
// Pour une ancienne session sans repère, le changement de durée l'initialise.
export async function _vttSetTurnTimer(command) {
  const combat = VS.session?.combat;
  if (!STATE.isAdmin || !combat?.active) return;
  const clock = changeTurnClock(combat, command, _turnTimerStartMs, serverTimestamp());
  if (!clock) return;
  await setDoc(_sesRef(),{combat:clock},{merge:true}).catch(error => {
    _renderCombatTrackerSoon();
    console.error('[vtt] durée de tour', error);
    showNotif('Erreur : durée du tour non enregistrée','error');
  });
}

let _resolvingRound = false;
export async function withCombatLock(task) {
  if (!STATE.isAdmin || _resolvingRound) return showNotif('Une mise à jour du combat est déjà en cours.', 'info');
  _resolvingRound = true;
  try { return await task(); } finally { _resolvingRound = false; }
}

async function _changeCombat(apply, startSession) {
  // Seul le stockage éphémère du terrain peut avancer un tour en solo.
  const allowed = () => STATE.isAdmin || (db.training === true && apply === _nextRound);
  if (!allowed() || _resolvingRound) return;
  if (combatHold(VS.session, VS.activePage?.id)) {
    showNotif('Combat suspendu sur cette scène. Reprends-le ou ouvre une autre scène.', 'info');
    return;
  }
  _resolvingRound = true;
  try {
    // Un retour sur la table remplace le registre de pions, même pour la
    // même aventure. Ne jamais poursuivre le traitement sur le nouveau registre.
    const roster = VS.tokens;
    const adventure = STATE.adventure?.id, user = STATE.user?.uid;
    const onTable = () => allowed() && roster === VS.tokens &&
      adventure === STATE.adventure?.id && user === STATE.user?.uid;
    const session = VS.session?.combat;
    const live = !!VS.session?.live, sessionKey = VS.session?.statsSessionKey;
    if (startSession && (session?.active || live)) return;
    // Un arrêt ne touche qu'à la session. Si les PV d’un pion déjà présent
    // manquent, ne pas charger la réserve pour un changement refusé d’avance.
    const stopping = apply === _toggleCombat && session?.active;
    const starting = apply === _toggleCombat && !stopping;
    const audience = VS.session?.playerPages, primary = VS.session?.activePageId;
    if (starting && Object.values(audience || {}).some(id => id && id !== primary)) {
      const ok = await confirmModal('Les joueurs resteront sur leurs scènes. Le compteur de tours et la durée des effets sont communs. Pour les rassembler avant de jouer, utilise « Réunir le groupe ici » dans le menu de la scène.', {
        title:'Le groupe est séparé', confirmLabel:startSession ? 'Démarrer la séance et le combat' : 'Lancer le combat',
        compact:true,danger:false,
      });
      if (!ok || !onTable()) return;
    }
    if (apply === _nextRound && !_roundReady(effectRound(session)+1)) return;
    const pending = !stopping && !db.training && _requestPlayerReserve();
    if (pending && !await pending) return;
    const current = VS.session?.combat;
    if (!onTable() || session?.active !== current?.active || session?.round !== current?.round
      || session?.turnEpoch !== current?.turnEpoch || session?.effectRound !== current?.effectRound) return;
    // Un autre MJ a pu ouvrir / clore la séance pendant le chargement des pions.
    if (starting && (live !== !!VS.session?.live || sessionKey !== VS.session?.statsSessionKey ||
        primary !== VS.session?.activePageId || !sameCharacterData(audience,VS.session?.playerPages))) {
      showNotif('La séance a changé. Vérifie son état avant de lancer le combat.', 'info');
      return;
    }
    if (pending && apply === _nextRound && !_roundReady(effectRound(current)+1)) return;
    await apply(onTable, startSession);
  } finally { _resolvingRound = false; }
}

export function _vttToggleCombat(startSession) { return _changeCombat(_toggleCombat, startSession); }
export function _vttNextRound() { return _changeCombat(_nextRound); }

async function _toggleCombat(onTable, startSession) {
  if (!STATE.isAdmin) return;
  VS.session ||= {};
  const active=!VS.session?.combat?.active;
  const previous = VS.session?.combat || {};
  // Nouveau combat = nouvelle époque de tour : les drapeaux d'avant sont périmés.
  const epoch = active && TURN_EPOCH_ENABLED ? nextTurnEpoch(previous) : null;
  const next = {
    active,
    round: active ? 1 : 0,
    effectRound: effectRound(previous),
    activeTokenId: null,
    ...newTurnClock(active ? serverTimestamp() : null),
    ...(active ? { techniqueCombatKey: Date.now() } : {}),
    ...(epoch != null ? { turnEpoch: epoch } : {}),
  };
  try {
    // En démarrage commun, le premier round fait partie du même lot que
    // la séance et sa pastille. Aucun reset si le lot n'a pas été validé.
    if (startSession) {
      if (!active || !await startSession(next)) return;
    } else await setDoc(_sesRef(),{combat:next},{merge:true});
  } catch (error) {
    console.warn('[vtt] changement de combat', error);
    showNotif('Impossible de modifier le combat.', 'error');
    return;
  }
  if (!onTable()) return;
  VS.roundReport = null;
  if (epoch != null) _applyTurnEpoch(epoch);
  if (active) {
    const ops=[];
    // Seuls les anciens états différés nécessitent encore une conversion.
    Object.keys(VS.tokens).forEach(id => {
      const tokData = VS.tokens[id]?.data;
      if (!tokData || frozenPawn(VS.session,tokData)) return;
      const updates = _turnResetPatch(tokData, epoch);
      if (Array.isArray(tokData.conditions) && tokData.conditions.some(c => c?.pendingDuration != null && c.expiresAtRound == null)) {
        updates.conditions = tokData.conditions.map(c => resolvePendingDuration(c, next.effectRound));
      }
      // Nouveau combat : toutes les armes naturelles « recharge » redeviennent prêtes.
      if (tokData.beastRecharge && Object.keys(tokData.beastRecharge).length) {
        updates.beastRecharge = deleteField();
      }
      if (Object.keys(updates).length) ops.push({ id, data: updates });
    });
    const failed = await _commitTokenOps(ops, onTable);
    if (!onTable()) return;
    if (failed.size) showNotif(`Combat démarré, mais réinitialisation incomplète sur ${failed.size} pion(s).`,'error');
    else showNotif(startSession ? 'Séance et combat démarrés.' : 'Combat démarré.', 'success');
  } else showNotif('Combat terminé.','success');
}
function _periodicEffects(t, turn) {
  if (summonExpired(t,turn)) return [];
  return (t?.buffs || []).filter(b => (b?.type === 'dot' || b?.type === 'regen') && effectIsActive(b, turn));
}

// Ne jamais déduire les PV d’un PNJ de son ancien pion pendant la synchronisation.
function _roundVitals(live) {
  const hp = live?.displayHp, max = live?.displayHpMax;
  return hp != null && max != null && Number.isFinite(+hp) && Number.isFinite(+max) && +max > 0
    ? { hp:Math.max(0,+hp), max:+max } : null;
}

function _roundReady(round) {
  for (const { data } of Object.values(VS.tokens)) {
    if (frozenPawn(VS.session,data)) continue;
    if (!_periodicEffects(data, round).length) continue;
    const live = _live(data);
    if (!_roundVitals(live)) {
      showNotif(`Tour inchangé : les PV de ${live?.displayName || data.name || 'ce pion'} sont indisponibles. Vérifie sa fiche puis réessaie.`, 'warning');
      return false;
    }
  }
  return true;
}

async function _nextRound(onTable) {
  if (!STATE.isAdmin && !db.training) return;
  VS.session ||= {};
  // Fonctionne AUSSI hors combat : « passer un tour » égrène les durées (états,
  // buffs, invocations à durée) et applique les ticks DoT/Régén, SANS forcer
  // l'entrée en combat (on préserve l'état actif courant). En combat : inchangé.
  const wasActive = !!VS.session?.combat?.active;
  const previousCombat = VS.session?.combat || {};
  const round = effectRound(previousCombat) + 1;
  const epoch = TURN_EPOCH_ENABLED ? nextTurnEpoch(previousCombat) : null;
  const nextCombat = {
    active:wasActive, round:(previousCombat.round ?? 0) + 1, effectRound:round, activeTokenId:null,
    ...newTurnClock(wasActive ? serverTimestamp() : null),
    ...(epoch != null ? { turnEpoch: epoch } : {}),
  };
  try {
    await setDoc(_sesRef(),{combat:nextCombat},{merge:true});
  } catch (error) {
    console.warn('[vtt] round suivant', error);
    showNotif('Impossible de passer au round suivant.', 'error');
    return;
  }
  if (!onTable()) return;
  if (epoch != null) _applyTurnEpoch(epoch);

  // Un seul bilan local au MJ, jamais de PV ou d'états secrets dans un nouveau
  // document. Les expirations et recharges attendent la validation de leur lot.
  const entries = [];
  const failures = new Set();
  const note = (token, label, value, tone = 'neutral', pending = false) => {
    const name = _live(token)?.displayName || token.name || 'Pion sans nom';
    entries.push({ id:token.id, page:token.pageId, name, label, value, tone, pending });
  };
  async function applyVitals(token, hp, patch) {
    if (!onTable()) return false;
    try {
      await _setHp(token, hp, patch);
      return onTable();
    } catch (error) {
      console.warn('[vtt] Effet du round non enregistré', token.id, error);
      failures.add(_live(token)?.displayName || token.name || 'Pion sans nom');
      return false;
    }
  }
  await Promise.all(Object.keys(VS.tokens).map(async id => {
    const td = VS.tokens[id]?.data;
    if (frozenPawn(VS.session,td)) return;
    const dots = _periodicEffects(td, round);
    if (!dots.length) return;
    let totalDmg = 0;
    let totalHeal = 0;
    const dmgRolls = [];
    const healRolls = [];
    for (const dot of dots) {
      const det = _rollDiceDetailed(periodicFormula(dot));
      const entry = {
        formula: periodicFormula(dot),
        rolled: det.total, rolledDice: det.rolls, mod: det.mod, sides: det.sides,
        sortLabel: dot.sortLabel || (dot.type === 'regen' ? 'Régénération' : 'DoT'),
      };
      if (dot.type === 'regen') {
        totalHeal += Math.max(0, det.total);
        healRolls.push(entry);
      } else {
        totalDmg += Math.max(0, det.total);
        dmgRolls.push(entry);
      }
    }
    const lT = _live(td);
    const tgtName = lT.displayName ?? td.name;
    const vitals = _roundVitals(lT);
    if (!vitals) { failures.add(tgtName); return; }
    const { hp:curHp, max:hpMax } = vitals;
    if (totalDmg > 0) {
      const newHp = Math.max(0, curHp - totalDmg);
      if (!await applyVitals(td, newHp)) return;
      note(td, dmgRolls.map(item=>item.sortLabel).join(' · '), `−${curHp-newHp} PV`, 'negative');
      await _vttPublishOptimisticLog({
        type: 'dot-tick',
        authorId: STATE.user?.uid || null,
        authorName: STATE.profile?.pseudo || STATE.profile?.prenom || 'MJ',
        tokenName: tgtName,
        characterImage: lT.displayImage || null,
        ..._vttLogTargetFields(td),
        rolls: dmgRolls, total: totalDmg, applied: curHp - newHp, newHp, hpMax,
        createdAt: serverTimestamp(),
      });
      if (!onTable()) return;
      const concNotes = await _vttTriggerConcentrationSave(td, curHp - newHp, newHp, { round, note, failures, onTable });
      if (!onTable()) return;
      for (const msg of concNotes) note(td, msg, 'Concentration');
    }
    if (totalHeal > 0) {
      // Les autres joueurs peuvent avoir soigné ou blessé le pion pendant
      // le jet de concentration. Repartir de la valeur confirmée la plus récente.
      const current = VS.tokens[id]?.data;
      const after = current && _roundVitals(_live(current));
      if (!after) { failures.add(tgtName); return; }
      const { hp:afterDmg, max:currentMax } = after;
      const newHp = Math.min(currentMax, afterDmg + totalHeal);
      const effectiveHeal = Math.max(0, newHp - afterDmg);
      if (effectiveHeal <= 0) return;
      if (!await applyVitals(current, newHp)) return;
      // Statistiques : soin effectif attribué aux soigneurs (au prorata du tick).
      const _regenBuffs = dots.filter(d => d.type === 'regen');
      const shares = periodicHealShares(healRolls,effectiveHeal);
      _regenBuffs.forEach((d, i) => {
        const share = shares[i];
        const hc = VS.tokens[d.casterId]?.data;
        const _hcId = hc?.characterId || hc?.summonOwnerCharId || null;
        if (_hcId && share > 0 && d.countInStats !== false) bumpHeal(_hcId, hc.name, share);
      });
      note(current, healRolls.map(item=>item.sortLabel).join(' · '), `+${effectiveHeal} PV`, 'positive');
      await _vttPublishOptimisticLog({
        type: 'dot-tick',
        isHeal: true,
        statsExcluded: _regenBuffs.every(buff => buff.countInStats === false),
        statsSource: _regenBuffs.some(buff => buff.statsSource === 'item') ? 'item' : 'spell',
        authorId: STATE.user?.uid || null,
        authorName: STATE.profile?.pseudo || STATE.profile?.prenom || 'MJ',
        tokenName: tgtName,
        characterImage: lT.displayImage || null,
        ..._vttLogTargetFields(td),
        rolls: healRolls, total: effectiveHeal, rolledTotal: totalHeal, newHp, hpMax:currentMax,
        createdAt: serverTimestamp(),
      });
    }
  }));

  // Le blocage acquis au tour précédent agit une seule fois, avant sa levée.
  if (!onTable()) return;
  await Promise.all(Object.keys(VS.tokens).map(async id => {
    const td = VS.tokens[id]?.data;
    if (!td?.beastId || frozenPawn(VS.session,td) || summonExpired(td,round)) return;
    const regens = creatureRegen(td, VS.bestiary?.[td.beastId]?.traits, round - 1);
    if (!regens.length && !td.dmgTypesSinceTurn?.length) return;
    const lT = _live(td);
    const vitals = _roundVitals(lT);
    if (!vitals) { failures.add(lT.displayName || td.name); return; }
    const { hp:curHp, max:hpMax } = vitals;
    let heal = 0, blockedName = null;
    for (const rg of regens) {
      if (rg.blocked) { blockedName = rg.nom || blockedName || 'Régénération'; continue; }
      heal += rg.v;
    }
    const resetPatch = td.dmgTypesSinceTurn?.length ? { dmgTypesSinceTurn: deleteField() } : null;
    // Régénère seulement une créature vivante et non au max.
    if (heal > 0 && curHp > 0 && curHp < hpMax) {
      const newHp = Math.min(hpMax, curHp + heal);
      const eff = newHp - curHp;
      if (eff > 0) {
        if (!await applyVitals(td, newHp, resetPatch)) return;
        note(td, 'Régénération naturelle', `+${eff} PV`, 'positive');
        return;
      }
    } else if (blockedName && curHp > 0 && curHp < hpMax) {
      note(td, blockedName, 'Régénération bloquée', 'expiry');
    }
    if (resetPatch) await updateDoc(_tokRef(id), resetPatch).catch(error => {
      console.warn('[vtt] Suivi de la régénération', error);
      failures.add(lT.displayName || td.name);
    });
  }));

  // ── Auras de créature (debut/fin) : dégâts/état en rayon autour de chaque créature. ──
  if (!onTable()) return;
  await _vttApplyBeastAuras(round, failures, note, onTable);
  if (!onTable()) return;

  const ops=[];
  const expiredConcentrations = [];
  Object.keys(VS.tokens).forEach(id => {
    const tokData = VS.tokens[id]?.data;
    if (!tokData || frozenPawn(VS.session,tokData)) return;
    // ── Cleanup auto des tokens summons expirés (invocation, sentinelle, arme) ──
    // Tout summon dont la durée est atteinte se dissipe (round > summonExpiresAtRound),
    // y compris les canalisés : summonExpiresAtRound porte le plafond de durée de la
    // concentration (10 rounds). Une rupture de concentration anticipée est gérée à
    // part (grace) en repassant summonCanalise à false → couvert par ce même test.
    if (summonExpired(tokData,round)) {
      note(tokData, tokData.summonKind === 'sentinelle' ? 'Sentinelle' : 'Invocation', 'Dissipée', 'expiry', true);
      _persistInvocationState(tokData);   // PV/PM persistants avant dissipation (invocations)
      ops.push({ id, del: true });
      return; // skip buff cleanup pour token supprimé
    }
    const updates = _turnResetPatch(tokData, epoch);
    if (tokData.buffs?.length) {
      const remaining = tokData.buffs.filter(bf => {
        if (!bf) return false;
        if (isInnateEffect(bf)) return keepInnateEffect(bf,previousCombat,round);
        if (!effectIsActive(bf, round)) {
          note(tokData, bf.sortLabel || tokenBuffLabel(bf), 'Expiré', 'expiry', true);
          return false;
        }
        return true;
      });
      if (remaining.length !== tokData.buffs.length) updates.buffs = remaining;
    }
    // ── Cleanup des états (conditions) expirés ────────────────────────
    // Les conditions ont aussi un expiresAtRound (posé au cast d'affliction
    // ou via l'édition manuelle). Mêmes règles d'expiration que les buffs.
    if (Array.isArray(tokData.conditions) && tokData.conditions.length) {
      const remainingConds = tokData.conditions.map(c => resolvePendingDuration(c, round - 1)).filter(c => {
        if (!c) return false;
        if (!effectIsActive(c, round)) {
          const lib = CONDITION_BY_ID[c.id];
          note(tokData, lib?.label || c.id || 'État', 'Expiré', 'expiry', true);
          if (c.concentrationSpell) expiredConcentrations.push({ casterId: tokData.id, cond: c });
          return false;
        }
        return true;
      });
      if (remainingConds.length !== tokData.conditions.length || remainingConds.some((c, i) => c !== tokData.conditions[i])) {
        updates.conditions = remainingConds;
      }
    }
    // ── Recharge des armes naturelles de créature (usage « recharge v–6 ») ──
    // Jet d6 au début de chaque round pour chaque arme épuisée ; rechargée sur ≥ v.
    if (tokData.beastId && tokData.beastRecharge && Object.keys(tokData.beastRecharge).length) {
      const result = rechargeCreature(tokData.beastRecharge,VS.bestiary?.[tokData.beastId]?.armesNaturelles);
      if (result) {
        updates.beastRecharge = Object.keys(result.next).length ? result.next : deleteField();
        for (const { name, d6 } of result.ready) {
          note(tokData, name, `Prêt · d6 = ${d6}`, 'positive', true);
        }
      }
    }
    if (Object.keys(updates).length) ops.push({ id, data: updates });
  });
  const failed = await _commitTokenOps(ops, onTable);
  if (!onTable()) return;
  for (const id of failed) {
    const t = VS.tokens[id]?.data;
    failures.add(t && (_live(t)?.displayName || t.name) || 'Pion sans nom');
  }
  for (const item of expiredConcentrations) {
    if (!onTable()) return;
    if (!failed.has(item.casterId)) await _vttBreakConcentrationEffects(item.casterId, item.cond);
  }
  if (!onTable()) return;
  _vttExpireSpellZones(round);
  const applied = entries.filter(row => !row.pending || !failed.has(row.id));
  const report = { turn:round, round:nextCombat.round, active:wasActive, entries:applied, failures:[...failures] };
  VS.roundReport = applied.length || failures.size ? report : null;
  _renderCombatTrackerSoon();
  const heading = wasActive ? `Round ${nextCombat.round}` : 'Tour passé';
  if (!VS.roundReport) return showNotif(heading, 'success');
  const count = new Set(applied.map(row=>row.id)).size;
  const summary = failures.size
    ? `${heading} · Effets non appliqués sur ${report.failures.slice(0,2).join(', ')}${failures.size > 2 ? '…' : ''}.`
    : `${heading} · ${applied.length} effet${applied.length>1?'s':''} sur ${count} pion${count>1?'s':''}`;
  showNotif(summary, failures.size ? 'error' : 'success', {
    duration:6000, link:{label:'Voir le bilan', onClick:()=>openRoundReport(report)},
  });
}
