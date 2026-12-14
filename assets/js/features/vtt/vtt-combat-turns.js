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
import { db, updateDoc, setDoc, serverTimestamp, writeBatch, deleteField } from '../../config/firebase.js';
import { showNotif } from '../../shared/notifications.js';
import { _sesRef, _tokRef } from './vtt-refs.js';
import { _live } from './vtt-effective.js';
import { normalizeTokenTurnOrder, turnParticipants, turnCursor, moveInTurnOrder } from './vtt-token-visual.js';
import { canSignalTurn, finishTurnKey, isTurnFinished, TURN_EPOCH_ENABLED, nextTurnEpoch, roundTurnReset, stampTurnPatch, TURN_FLAG_RESET } from './vtt-turn-flags.js';
import { bumpHeal } from '../../shared/stats.js';
import { _vttPublishOptimisticLog } from './vtt-chat.js';
import { _renderCombatTrackerSoon, _turnTimerStartMs } from './vtt-combat-tracker.js';
import { newTurnClock, changeTurnClock } from './vtt-clock.js';
import { _renderInspectorSoon } from './vtt-inspector.js';
import { _requestPlayerReserve, _canControlToken, CONDITION_BY_ID, _rollDiceDetailed, _setHp, _persistInvocationState, _vttTriggerConcentrationSave, _vttBreakConcentrationEffects, _vttExpireSpellZones, _turnEpoch, _applyTurnEpoch, _vttLogTargetFields, _vttApplyBeastAuras } from './vtt.js';
import { beastTurnRegen } from '../../shared/creature-rules.js';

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
async function _commitTokenOps(ops) {
  for (let offset = 0; offset < ops.length; offset += 400) {
    const b = writeBatch(db);
    ops.slice(offset, offset + 400).forEach(op => op.del ? b.delete(_tokRef(op.id)) : b.update(_tokRef(op.id), op.data));
    await b.commit().catch(() => {});
  }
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
  _finishPending.add(id);
  token.turnDoneEpoch = turnDoneEpoch;
  _renderCombatTrackerSoon();
  try {
    await updateDoc(_tokRef(id), { turnDoneEpoch });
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
async function _changeCombat(apply) {
  if (!STATE.isAdmin || _resolvingRound) return;
  _resolvingRound = true;
  try {
    const session = VS.session?.combat;
    const pending = _requestPlayerReserve();
    if (pending && !await pending) return;
    if (session?.active !== VS.session?.combat?.active || session?.round !== VS.session?.combat?.round) return;
    await apply();
  } finally { _resolvingRound = false; }
}

export function _vttToggleCombat() { return _changeCombat(_toggleCombat); }
export function _vttNextRound() { return _changeCombat(_nextRound); }

async function _toggleCombat() {
  if (!STATE.isAdmin) return;
  VS.session ||= {};
  const active=!VS.session?.combat?.active;
  const previous = VS.session?.combat || {};
  // Nouveau combat = nouvelle époque de tour : les drapeaux d'avant sont périmés.
  const epoch = active && TURN_EPOCH_ENABLED ? nextTurnEpoch(previous) : null;
  const next = {
    active,
    round: active ? 1 : 0,
    activeTokenId: null,
    ...newTurnClock(active ? serverTimestamp() : null),
    ...(active ? { techniqueCombatKey: Date.now() } : {}),
    ...(epoch != null ? { turnEpoch: epoch } : {}),
  };
  try {
    await setDoc(_sesRef(),{combat:next},{merge:true});
  } catch (error) {
    console.warn('[vtt] changement de combat', error);
    showNotif('Impossible de modifier le combat.', 'error');
    return;
  }
  if (epoch != null) _applyTurnEpoch(epoch);
  if (active) {
    const ops=[];
    // Au démarrage du combat (round 1), on convertit les conditions à durée
    // différée (pendingDuration, posées hors combat) en expiresAtRound réel.
    // Sinon ces états resteraient indéfiniment.
    const startRound = 1;
    Object.keys(VS.tokens).forEach(id => {
      const tokData = VS.tokens[id]?.data;
      if (!tokData) return;
      const updates = _turnResetPatch(tokData, epoch);
      if (Array.isArray(tokData.conditions) && tokData.conditions.length) {
        let changed = false;
        const newConds = tokData.conditions.map(c => {
          if (c.pendingDuration != null && c.expiresAtRound == null) {
            changed = true;
            const dur = parseInt(c.pendingDuration) || 0;
            const { pendingDuration, ...rest } = c;
            return { ...rest, expiresAtRound: dur > 0 ? startRound + dur - 1 : null };
          }
          return c;
        });
        if (changed) updates.conditions = newConds;
      }
      // Nouveau combat : toutes les armes naturelles « recharge » redeviennent prêtes.
      if (tokData.beastRecharge && Object.keys(tokData.beastRecharge).length) {
        updates.beastRecharge = deleteField();
      }
      if (Object.keys(updates).length) ops.push({ id, data: updates });
    });
    await _commitTokenOps(ops);
    showNotif('⚔️ Combat démarré !','success');
  } else showNotif('Combat terminé.','success');
}
async function _nextRound() {
  if (!STATE.isAdmin) return;
  VS.session ||= {};
  // Fonctionne AUSSI hors combat : « passer un tour » égrène les durées (états,
  // buffs, invocations à durée) et applique les ticks DoT/Régén, SANS forcer
  // l'entrée en combat (on préserve l'état actif courant). En combat : inchangé.
  const wasActive = !!VS.session?.combat?.active;
  const round=(VS.session?.combat?.round ?? 0)+1;
  const previousCombat = VS.session?.combat || {};
  const epoch = TURN_EPOCH_ENABLED ? nextTurnEpoch(previousCombat) : null;
  const nextCombat = {
    active:wasActive, round, activeTokenId:null,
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
  if (epoch != null) _applyTurnEpoch(epoch);

  // ── Application des effets périodiques en début de round (avant cleanup) ──
  // DoT : dégâts/tour · Regen : soin/tour
  const dotNotifs = [];
  await Promise.all(Object.keys(VS.tokens).map(async id => {
    const td = VS.tokens[id]?.data;
    const dots = (td?.buffs || []).filter(b => (b.type === 'dot' || b.type === 'regen')
      && (b.expiresAtRound == null || round <= b.expiresAtRound));
    if (!dots.length) return;
    let totalDmg = 0;
    let totalHeal = 0;
    const dmgRolls = [];
    const healRolls = [];
    for (const dot of dots) {
      const det = _rollDiceDetailed(dot.formula || '1d4 +2');
      const entry = {
        formula: dot.formula || '1d4 +2',
        rolled: det.total, rolledDice: det.rolls, mod: det.mod, sides: det.sides,
        sortLabel: dot.sortLabel || (dot.type === 'regen' ? 'Régénération' : 'DoT'),
      };
      if (dot.type === 'regen') {
        totalHeal += det.total;
        healRolls.push(entry);
      } else {
        totalDmg += det.total;
        dmgRolls.push(entry);
      }
    }
    const lT = _live(td);
    const tgtName = lT.displayName ?? td.name;
    const curHp = lT.displayHp ?? td.hp ?? 20;
    const hpMax = lT.displayHpMax ?? 20;
    if (totalDmg > 0) {
      const newHp = Math.max(0, curHp - totalDmg);
      await _setHp(td, newHp).catch(() => {});
      dotNotifs.push(`🩸 ${totalDmg} dégâts DoT → ${tgtName}`);
      await _vttPublishOptimisticLog({
        type: 'dot-tick',
        authorId: STATE.user?.uid || null,
        authorName: STATE.profile?.pseudo || STATE.profile?.prenom || 'MJ',
        tokenName: tgtName,
        characterImage: lT.displayImage || null,
        ..._vttLogTargetFields(td),
        rolls: dmgRolls, total: totalDmg, newHp, hpMax,
        createdAt: serverTimestamp(),
      }).catch(() => {});
      const concNotes = await _vttTriggerConcentrationSave(td, totalDmg, newHp);
      dotNotifs.push(...concNotes);
    }
    if (totalHeal > 0) {
      const afterDmg = Math.max(0, curHp - totalDmg);
      const newHp = Math.min(hpMax, afterDmg + totalHeal);
      const effectiveHeal = Math.max(0, newHp - afterDmg);
      if (effectiveHeal <= 0) return;
      await _setHp(td, newHp).catch(() => {});
      // Statistiques : soin effectif attribué aux soigneurs (au prorata du tick).
      const _regenBuffs = dots.filter(d => d.type === 'regen');
      _regenBuffs.forEach((d, i) => {
        const share = totalHeal > 0 ? Math.round(effectiveHeal * ((healRolls[i]?.rolled || 0) / totalHeal)) : 0;
        const hc = VS.tokens[d.casterId]?.data;
        const _hcId = hc?.characterId || hc?.summonOwnerCharId || null;
        if (_hcId && share > 0 && d.countInStats !== false) bumpHeal(_hcId, hc.name, share);
      });
      dotNotifs.push(`💚 ${effectiveHeal} PV Régénération → ${tgtName}`);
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
        rolls: healRolls, total: effectiveHeal, rolledTotal: totalHeal, newHp, hpMax,
        createdAt: serverTimestamp(),
      }).catch(() => {});
    }
  }));

  // ── Régénération des traits de créature (debut/fin) : soin 1×/round, bloqué si un
  // dégât d'un type `sauf` a été subi depuis le dernier tour (dmgTypesSinceTurn). Le
  // suivi est réinitialisé chaque round, qu'il y ait eu soin ou non. ──
  const regenNotifs = [];
  await Promise.all(Object.keys(VS.tokens).map(async id => {
    const td = VS.tokens[id]?.data;
    if (!td?.beastId) return;
    const regens = beastTurnRegen(VS.bestiary?.[td.beastId]?.traits);
    if (!regens.length) return;
    const took = Array.isArray(td.dmgTypesSinceTurn) ? td.dmgTypesSinceTurn : [];
    const lT = _live(td);
    const hpMax = lT.displayHpMax ?? 20;
    const curHp = lT.displayHp ?? td.hp ?? 20;
    let heal = 0, blockedName = null;
    for (const rg of regens) {
      if (rg.sauf.length && took.some(t => rg.sauf.includes(t))) { blockedName = rg.nom || blockedName; continue; }
      heal += rg.v;
    }
    const resetPatch = took.length ? { dmgTypesSinceTurn: deleteField() } : null;
    // Régénère seulement une créature vivante et non au max.
    if (heal > 0 && curHp > 0 && curHp < hpMax) {
      const newHp = Math.min(hpMax, curHp + heal);
      const eff = newHp - curHp;
      if (eff > 0) {
        await _setHp(td, newHp, resetPatch).catch(() => {});
        regenNotifs.push(`💚 ${eff} PV régénérés → ${lT.displayName ?? td.name}`);
        return;
      }
    } else if (blockedName && curHp > 0 && curHp < hpMax) {
      regenNotifs.push(`🚫 Régénération bloquée (${blockedName}) → ${lT.displayName ?? td.name}`);
    }
    if (resetPatch) await updateDoc(_tokRef(id), resetPatch).catch(() => {});
  }));

  // ── Auras de créature (debut/fin) : dégâts/état en rayon autour de chaque créature. ──
  const auraNotifs = await _vttApplyBeastAuras(round);

  const ops=[];
  const expiredNotifs = [];
  const rechargeNotifs = [];
  const expiredConcentrations = [];
  Object.keys(VS.tokens).forEach(id => {
    const tokData = VS.tokens[id]?.data;
    if (!tokData) return;
    // ── Cleanup auto des tokens summons expirés (invocation, sentinelle, arme) ──
    // Tout summon dont la durée est atteinte se dissipe (round > summonExpiresAtRound),
    // y compris les canalisés : summonExpiresAtRound porte le plafond de durée de la
    // concentration (10 rounds). Une rupture de concentration anticipée est gérée à
    // part (grace) en repassant summonCanalise à false → couvert par ce même test.
    if (tokData.summonExpiresAtRound != null && round > tokData.summonExpiresAtRound) {
      expiredNotifs.push(`${tokData.summonKind === 'invocation' ? '🐾' : tokData.summonKind === 'sentinelle' ? '🪤' : '⚔️'} ${tokData.name} dissipé`);
      _persistInvocationState(tokData);   // PV/PM persistants avant dissipation (invocations)
      ops.push({ id, del: true });
      return; // skip buff cleanup pour token supprimé
    }
    const updates = _turnResetPatch(tokData, epoch);
    if (tokData.buffs?.length) {
      const remaining = tokData.buffs.filter(bf => {
        const isExpired =
          // cas normal : expiresAtRound calculé
          (bf.expiresAtRound != null && round > bf.expiresAtRound) ||
          // fallback : anciens buffs (expiresAtRound null) avec totalDuration+startRound
          (bf.expiresAtRound == null && bf.totalDuration != null && bf.startRound != null &&
           round - Math.max(1, bf.startRound) >= bf.totalDuration);
        if (isExpired) {
          expiredNotifs.push(`${bf.icon ?? '✨'} ${bf.sortLabel ?? 'Buff'} expiré sur ${_live(tokData).displayName ?? tokData.name}`);
          return false;
        }
        return true;
      });
      if (remaining.length !== tokData.buffs.length) updates.buffs = remaining;
    }
    // ── Cleanup des états (conditions) expirés ────────────────────────
    // Les conditions ont aussi un expiresAtRound (posé au cast d'affliction
    // ou via l'édition manuelle). Mêmes règles d'expiration que les buffs.
    if (tokData.conditions?.length) {
      const remainingConds = tokData.conditions.filter(c => {
        if (c.expiresAtRound != null && round > c.expiresAtRound) {
          const lib = CONDITION_BY_ID[c.id];
          const icon = lib?.icon || '⛓';
          const label = lib?.label || c.id;
          expiredNotifs.push(`${icon} ${label} expiré sur ${_live(tokData).displayName ?? tokData.name}`);
          if (c.concentrationSpell) expiredConcentrations.push({ casterId: tokData.id, cond: c });
          return false;
        }
        return true;
      });
      if (remainingConds.length !== tokData.conditions.length) updates.conditions = remainingConds;
    }
    // ── Recharge des armes naturelles de créature (usage « recharge v–6 ») ──
    // Jet d6 au début de chaque round pour chaque arme épuisée ; rechargée sur ≥ v.
    if (tokData.beastId && tokData.beastRecharge && Object.keys(tokData.beastRecharge).length) {
      const armes = Array.isArray(VS.bestiary?.[tokData.beastId]?.armesNaturelles)
        ? VS.bestiary[tokData.beastId].armesNaturelles : [];
      const next = { ...tokData.beastRecharge };
      let changed = false;
      for (const key of Object.keys(tokData.beastRecharge)) {
        const m = /^beast_arme_(\d+)$/.exec(key);
        const usage = m ? armes[+m[1]]?.usage : null;
        const seuil = Math.max(2, Math.min(6, parseInt(usage?.v, 10) || 5));
        const d6 = Math.floor(Math.random() * 6) + 1;
        if (d6 >= seuil) {
          delete next[key];
          changed = true;
          rechargeNotifs.push(`↻ ${_live(tokData).displayName ?? tokData.name} : ${(m && armes[+m[1]]?.nom) || 'Arme'} rechargée (d6 = ${d6})`);
        }
      }
      if (changed) updates.beastRecharge = Object.keys(next).length ? next : deleteField();
    }
    if (Object.keys(updates).length) ops.push({ id, data: updates });
  });
  await _commitTokenOps(ops);
  for (const item of expiredConcentrations) {
    await _vttBreakConcentrationEffects(item.casterId, item.cond);
  }
  _vttExpireSpellZones(round);   // zones de sort persistantes arrivées à expiration
  dotNotifs.forEach(msg => showNotif(msg, 'error'));
  (auraNotifs || []).forEach(msg => showNotif(msg, 'error'));
  regenNotifs.forEach(msg => showNotif(msg, 'success'));
  expiredNotifs.forEach(msg => showNotif(msg, 'info'));
  rechargeNotifs.forEach(msg => showNotif(msg, 'success'));
  showNotif(`Round ${round} !`, 'success');
}
