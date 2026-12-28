// ══════════════════════════════════════════════════════════════════════════════
// VTT-SPELL-EFFECTS.JS — Application des effets de sorts sur les cibles
// ══════════════════════════════════════════════════════════════════════════════
// Extrait de vtt.js (découpage, voir docs/vtt-decomposition.md).
// Appliqués en fin de résolution d'attaque/sort (_vttRollAttack) :
//   • _vttApplyEnchantBuffs  — buffs d'enchantement (dégâts arme ou état sur allié)
//   • _vttApplyAfflictions   — affliction (jet de sauvegarde de la cible, buff si échec)
//   • _vttApplyRegeneration  — régénération (soin sur la durée)
// Couplage runtime vers vtt.js (helpers combat hoisted) : _buffShared,
// _consumeLuckyReroll, _rollDiceDetailed, _setHp, _tokenStatMod, _STAT_SHORT,
// CONDITION_BY_ID. Le déclenchement vit dans _vttRollAttack (reste vtt.js).
// ══════════════════════════════════════════════════════════════════════════════
import { STATE } from '../../core/state.js';
import { VS } from './vtt-state.js';
import { effectRound } from './vtt-effect-clock.js';
import { enchantmentType } from './vtt-attack-rules.js';
import { canExtendCondition, enchantCritical, enchantmentDuration, runeConditionDuration } from '../../shared/rune-states.js';
import { updateDoc, serverTimestamp } from '../../config/firebase.js';
import { showNotif } from '../../shared/notifications.js';
import { _tokRef } from './vtt-refs.js';
import { _live, _scaledEnchantConditionFields } from './vtt-effective.js';
import { createSpellJournal, _vttPublishOptimisticLog } from './vtt-chat.js';
import { _vttPickAggroHolder, etatResistanceEntry } from './vtt-conditions.js';
import { applyStatsDelta, healStatsDelta } from '../../shared/stats.js';
import { CONDITION_BY_ID, _STAT_SHORT, _buffShared, _consumeLuckyReroll, _savingThrowRollMode, _rollDiceDetailed, _setHp, _resolvedTokenHp, _tokenStatMod, _vttPatchTokenOptimistically, _vttConditionsBeforeStateApplication, _vttBreakConcentrationEffects, _vttLogSourceFields, _vttLogTargetFields, _vttLogSingleTargetFields, _beastLegendaryResistSave } from './vtt.js';

/** Applique les buffs d'enchantement (mode Dégâts arme OU mode État sur allié). */
export async function _vttApplyEnchantBuffs(srcId, targetIds, opt, write = updateDoc) {
  const element = enchantmentType(VS.damageTypes, opt.enchantElement || opt.mods?.enchantArmeDmg?.element);
  // Même support que l'effet : aucun minuteur, document ou nettoyage supplémentaire.
  const infusion = element ? { enchantElement:element.id, appliedAt:Date.now() } : {};
  const shared = { ..._buffShared(opt, srcId), ...infusion };

  // Lacération PORTÉE : l'enchantement confère aux ATTAQUES de l'allié la réduction
  // de CA (Lacération), au lieu de frapper l'allié lui-même. On pose un buff
  // `laceration_grant` lu lors des attaques de l'allié (cf. _vttRollAttack).
  const lacGrant = opt.mods?.enchantLaceration || opt.enchantLaceration || null;
  const grantBuff = lacGrant ? {
    // L'élément est porté par l'état, pas par l'effet secondaire de Lacération.
    ..._buffShared(opt, srcId), type: 'laceration_grant', icon: '🩸',
    reduction: lacGrant.reduction, max: lacGrant.max, maxElite: lacGrant.maxElite,
  } : null;
  let saved = 0;
  const persist = async (tid, td, patch) => {
    const previous = Object.fromEntries(Object.keys(patch).map(key => [key, td[key] || []]));
    _vttPatchTokenOptimistically(tid, patch);
    try {
      await write(_tokRef(tid), patch);
      saved++;
      return true;
    } catch (error) {
      _vttPatchTokenOptimistically(tid, previous);
      if (write !== updateDoc) throw error;
      console.error('[VTT] Enchantement non appliqué :', error);
      showNotif("L’enchantement n’a pas pu être appliqué.", 'error');
      return false;
    }
  };

  // Mode "État" : applique 1..N états choisis (1 par rune Enchantement) à chaque
  // allié ciblé. Pas de JS (effet bénéfique consenti). Le 1er état garde ses
  // réglages fins ; tous sont modulés par Puissance/Amplification (global).
  const etatIds = (opt.mods?.enchantEtatIds?.length
    ? opt.mods.enchantEtatIds
    : (opt.mods?.enchantEtatId ? [opt.mods.enchantEtatId] : []))
    .filter(id => id && CONDITION_BY_ID[id]);
  if (etatIds.length) {
    const round = effectRound(VS.session?.combat);
    // Construit la condition pour un état donné (idx 0 = réglages fins manuels).
    const buildCond = (etatId, idx) => {
      const lib = CONDITION_BY_ID[etatId];
      const isConsumed = !!lib.effects?.consumedByAttackAgainst;
      const dur = enchantmentDuration(opt,lib);
      const expiresAtRound = !isConsumed && dur > 0 ? round + dur - 1 : null;
      const scaledFields = _scaledEnchantConditionFields(
        lib,
        opt.mods?.enchantStatePower || 0,
        opt.mods?.enchantStateAmplification || 0,
        idx === 0 ? {
          movementBonus: opt.mods?.enchantStateMoveBonus,
          dmgFormula: opt.mods?.enchantStateDmgFormula,
        } : {},
        opt.weave && lib.effects?.critRangeBonus != null
          ? enchantCritical(lib.effects,opt.mods?.enchantStateChance) : opt.mods?.enchantStateChance || 0
      );
      return {
        id: etatId, appliedAt: Date.now(), appliedBy: srcId || null,
        source: opt.label || '',
        saveDC: lib.defaultSaveStat ? (lib.defaultDC || 11) : null,
        saveStat: lib.defaultSaveStat || null,
        expiresAtRound,
        ...(opt.weave && opt.mods?.canalisePersistant && canExtendCondition(lib) ? {canalisePersistant:true} : {}),
        ...infusion,
        ...scaledFields,
      };
    };
    await Promise.all(targetIds.map(async tid => {
      const td = VS.tokens[tid]?.data; if (!td) return;
      // Deux personnages peuvent avoir un sort du même nom. Ne remplacer
      // ni l'état d'un autre lanceur, ni la concentration de la cible.
      let conds = (td.conditions || []).filter(c => c.concentrationSpell || c.appliedBy !== srcId || c.source !== opt.label);
      const applied = [];
      const released = [];
      for (const [idx, etatId] of etatIds.entries()) {
        const lib = CONDITION_BY_ID[etatId];
        // Comme une pose manuelle : une immunité empêche aussi les effets
        // secondaires de l'état, en particulier la rupture de concentration.
        if (etatResistanceEntry(td,etatId,lib)?.k === 'imm') {
          showNotif(`Cible immunisée à ${lib.label}.`, 'info');
          continue;
        }
        const prior = conds.find(c => c.id === etatId);
        if (prior) {
          if (!element || !prior.enchantElement) continue;
          // Une nouvelle couleur remplace le même enchantement, sans cumuler les dés.
          conds = conds.filter(c => c !== prior);
        }
        // Ne libérer les effets liés qu’une fois l'état enregistré, y compris
        // sur le porteur lui-même (sinon l'écriture rétablit ses anciens effets).
        if (lib.effects?.breakConcentration) {
          released.push(...conds.filter(c => c.concentrationSpell));
          conds = conds.filter(c => !c.concentrationSpell);
        }
        conds = [...conds, buildCond(etatId, idx)];
        applied.push(CONDITION_BY_ID[etatId]);
      }
      if (!applied.length && !grantBuff) return;
      // L'état et la lacération portée partagent un seul enregistrement et
      // le même retour arrière, sans écraser les autres effets du pion.
      const patch = applied.length ? { conditions: conds } : {};
      // Si le dernier état d'une source est remplacé, son ancien bonus ne
      // doit plus prendre la priorité sur celui du nouvel enchantement.
      const buffs = td.buffs || [];
      const keep = buffs.filter(b => {
        if (b.type !== 'laceration_grant') return true;
        if (b.sortLabel === opt.label) return false;
        const linked = c => c.source === b.sortLabel && c.appliedBy === b.casterId;
        return !(td.conditions || []).some(linked) || conds.some(linked);
      });
      if (grantBuff) keep.push(grantBuff);
      if (grantBuff || keep.length !== buffs.length) patch.buffs = keep;
      if (!await persist(tid, td, patch) || !applied.length) return;
      for (const cond of released) {
        try {
          await _vttBreakConcentrationEffects(tid,cond);
        } catch (error) {
          console.warn('[vtt] fin de concentration après enchantement',error);
          showNotif('Sort appliqué. Vérifie les effets de la concentration interrompue.', 'warning');
        }
      }
      const name = _live(td).displayName ?? td.name;
      showNotif(`${applied.map(l => l.icon).join('')} ${name} : ${applied.map(l => l.label).join(', ')}`, 'success');
    }));
    return saved > 0;
  }

  // Mode "Dégâts" (par défaut) : buffs slot-based legacy
  const buffs = grantBuff ? [grantBuff] : [];
  if (opt.mods?.enchantArmeDmg) {
    buffs.push({ ...shared, type: 'dmg_bonus', slot: 'arme', icon: '⚔️',
      formula: opt.mods.enchantArmeDmg.formula, element: opt.mods.enchantArmeDmg.element || null });
  }
  if (opt.mods?.enchantPieds) {
    buffs.push({ ...shared, type: 'move_bonus', slot: 'pieds', icon: '👢',
      bonus: opt.mods.enchantPieds.bonusCells });
  }
  if (opt.mods?.enchantGeneric) {
    buffs.push({ ...shared, type: 'enchantment',
      slot: opt.mods.enchantGeneric.slot, effect: opt.mods.enchantGeneric.effect,
      icon: opt.mods.enchantGeneric.slot === 'tete' ? '👁️' : '👕' });
  }
  // Nouveaux enchantements chiffrés (mode-based) sur l'allié
  if (opt.mods?.enchantToucher) {
    buffs.push({ ...shared, type: 'toucher_bonus', icon: '🎯', bonus: opt.mods.enchantToucher.bonus });
  }
  if (opt.mods?.enchantMove) {
    buffs.push({ ...shared, type: 'move_bonus', slot: 'pieds', icon: '👢', bonus: opt.mods.enchantMove.bonusCells });
  }
  if (!buffs.length) return;
  // ── Anti-stack global : un buff dmg_bonus arme remplace TOUS les anciens dmg_bonus arme.
  // Les autres types (move_bonus, range_bonus, enchantment) se filtrent par sort label
  // pour permettre des effets différents de sources différentes.
  const replacesWeapon = buffs.some(b => b.type === 'dmg_bonus' && b.slot === 'arme');
  await Promise.all(targetIds.map(async tid => {
    const td = VS.tokens[tid]?.data; if (!td) return;
    const existing = (td.buffs || []).filter(b => {
      // Retire tout buff dmg_bonus arme : non cumulable, le dernier en vigueur l'emporte
      if (replacesWeapon && b.type === 'dmg_bonus' && b.slot === 'arme') return false;
      // Autres types : retire seulement les buffs du même sort (par label)
      return !(b.type !== 'dmg_bonus' && b.sortLabel === opt.label);
    });
    await persist(tid, td, { buffs: [...existing, ...buffs] });
  }));
  return saved > 0;
}

/** Applique une affliction : JS Sa de la cible, buff selon slot si échec. */
// Libellé d'une faiblesse d'élément (« Faiblesse Lumière »).
const _weakLbl = (elementId) => `Faiblesse ${(VS.damageTypes || []).find(t => t.id === elementId)?.label || 'élément'}`;

export async function _vttApplyAfflictions(srcId, targetIds, opt, { undo = null, statsDelta = null, journal = null } = {}) {
  const effects = journal || createSpellJournal();
  try {
    await applyAfflictions(srcId, targetIds, opt, undo, statsDelta, effects);
  } finally {
    if (!journal) await effects.commit();
  }
}

async function applyAfflictions(srcId, targetIds, opt, undo, statsDelta, journal) {
  const aff = opt.mods?.affliction; if (!aff) return;
  const shared = _buffShared(opt, srcId);
  const statShortStr = _STAT_SHORT[aff.saveStat] || aff.saveStat;
  const dotFormula = aff.dotFormula || '1d4';
  const mode = aff.mode || 'dot';
  const srcTok = VS.tokens[srcId]?.data;
  const srcName = srcTok ? (_live(srcTok).displayName ?? srcTok.name) : '?';
  // Provoqué : porteur de l'aggro choisi une fois pour tout le sort (lanceur par défaut).
  const isTauntCast = mode === 'etat' && aff.etatId === 'taunted';
  const aggroTokenId = isTauntCast ? (await _vttPickAggroHolder(srcId, targetIds)) || srcId : null;
  const aggroTok = aggroTokenId ? VS.tokens[aggroTokenId]?.data : null;
  const aggroName = aggroTok ? (_live(aggroTok).displayName ?? aggroTok.name) : '';

  // ── Log d'annonce du cast (1 message global) ────────────────────────
  // « A lance Silence sur B » avant les JS individuels
  const tgtNames = targetIds.map(tid => {
    const td = VS.tokens[tid]?.data;
    return td ? (_live(td).displayName ?? td.name) : '?';
  }).join(', ');
  journal.add({
    type: 'affliction-cast',
    ...(opt?._statsActionId ? { statsActionId: opt._statsActionId } : {}),
    statsExcluded: opt?.countInStats === false || opt?._simulatedAction === true,
    statsSource: opt?._itemAction ? 'item' : 'spell',
    ...(undo ? { undo } : {}),
    ...(statsDelta ? { statsDelta } : {}),
    authorId: STATE.user?.uid || null,
    authorName: STATE.profile?.pseudo || STATE.profile?.prenom || '?',
    casterName: srcName, characterImage: srcTok ? (_live(srcTok)?.displayImage || null) : null,
    ..._vttLogSourceFields(srcTok),
    ..._vttLogSingleTargetFields(targetIds),
    targetName: tgtNames,
    optLabel: opt.label || 'Affliction',
    mode, dd: aff.dd, statLabel: statShortStr,
    effectLbl: mode === 'etat' && aff.etatId === 'faiblesse'
               ? `💢 ${_weakLbl(aff.element)}`
               : mode === 'etat' && aff.etatId && CONDITION_BY_ID[aff.etatId]
               ? `${CONDITION_BY_ID[aff.etatId].icon} ${CONDITION_BY_ID[aff.etatId].label}${aggroName ? ` → ${aggroName}` : ''}`
               : `${dotFormula} dégâts par tour`,
    createdAt: serverTimestamp(),
  });

  await Promise.all(targetIds.map(async tid => {
    const td = VS.tokens[tid]?.data; if (!td) return;
    const saveMod = _tokenStatMod(td, aff.saveStat);
    // Maîtrise d'état de la CIBLE (fiche → onglet Capacités) : immunité = résiste
    // d'office, résistance = avantage, vulnérabilité = désavantage au JS.
    const _etatLib = (mode === 'etat' && aff.etatId) ? CONDITION_BY_ID[aff.etatId] : null;
    // Maîtrise d'état de la CIBLE, perso (resistances cat 'etat') ou créature
    // (resistEtats), via le helper factoré. imm = résiste d'office, res = avantage,
    // vul = désavantage au JS.
    const _etatRes = mode === 'etat' ? etatResistanceEntry(td, aff.etatId, _etatLib) : null;
    const _immune = _etatRes?.k === 'imm';
    const effMode = _savingThrowRollMode(td, aff.saveStat, _etatRes);
    const firstRoll = Math.floor(Math.random() * 20) + 1;
    const secondRoll = effMode === 'advantage' || effMode === 'disadvantage'
      ? Math.floor(Math.random() * 20) + 1 : null;
    const initialRoll = effMode === 'advantage' ? Math.max(firstRoll, secondRoll)
      : effMode === 'disadvantage' ? Math.min(firstRoll, secondRoll)
      : firstRoll;
    const conditionRolls = secondRoll == null ? [firstRoll] : [firstRoll, secondRoll];
    let roll = initialRoll;
    let tot = roll + saveMod;
    const luck = await _consumeLuckyReroll(tid, td, roll, roll === 1 || tot < aff.dd);
    if (luck) {
      roll = luck.d20;
      tot = roll + saveMod;
    }
    let success = _immune || roll === 20 || (roll !== 1 && tot >= aff.dd);
    // Résistance légendaire : la créature cible transforme un JS raté en réussite.
    if (!success) {
      const _lr = _beastLegendaryResistSave(td);
      if (_lr.flipped) {
        if (_lr.patch) {
          try {
            await updateDoc(_tokRef(tid), _lr.patch);
          } catch (error) {
            console.warn('[vtt] Résistance légendaire', error);
            showNotif('Résistance non enregistrée. Vérifie la cible avant de reprendre.', 'error');
            return;
          }
        }
        success = true;
        showNotif(`${_lr.note} — ${_live(td).displayName ?? td.name} résiste`, 'info');
      }
    }
    const tgtName = _live(td).displayName ?? td.name;
    const modeTxt = _immune ? ' (immunisé)'
      : effMode === 'advantage' ? ' (avantage)'
      : effMode === 'disadvantage' ? ' (désavantage)' : '';
    const rollStr = `JS ${statShortStr}${modeTxt} ${roll}${saveMod>=0?'+':''}${saveMod}=${tot} vs DD${aff.dd}`;

    // ── Log du JS dans le chat ──────────────────────────────────────────
    // Permet au MJ et aux joueurs de voir le résultat du jet, le mod utilisé
    // et la résolution (résistance vs application de l'effet).
    const _effectLbl = (() => {
      if (mode === 'etat' && aff.etatId === 'faiblesse') return `💢 ${_weakLbl(aff.element)}`;
      if (mode === 'etat' && aff.etatId && CONDITION_BY_ID[aff.etatId]) {
        const l = CONDITION_BY_ID[aff.etatId];
        return `${l.icon} ${l.label}${aggroName ? ` → ${aggroName}` : ''}`;
      }
      return `${dotFormula} dégâts par tour`;
    })();
    journal.add({
      type: 'save',
      ...(opt._statsActionId ? { effectOf:opt._statsActionId } : {}),
      statsExcluded: opt?.countInStats === false || opt?._simulatedAction === true,
      statsSource: opt?._itemAction ? 'item' : 'spell',
      authorId: STATE.user?.uid || null,
      authorName: STATE.profile?.pseudo || STATE.profile?.prenom || '?',
      tokenName: tgtName,
      characterImage: _live(td).displayImage || null,
      ..._vttLogTargetFields(td),
      conditionLabel: _effectLbl,
      sortLabel: opt.label || '',
      statLabel: statShortStr, mod: saveMod, d20: roll,
      d20rolls: luck ? [...conditionRolls, luck.reroll] : (conditionRolls.length > 1 ? conditionRolls : null),
      rollMode: effMode || 'normal', total: tot, dd: aff.dd,
      passed: success, immune: _immune,
      createdAt: serverTimestamp(),
    });

    if (success) {
      showNotif(_immune
        ? `🛡 ${tgtName} est immunisé à ${_effectLbl} — aucun effet`
        : `🛡️ ${tgtName} résiste${luck ? ` · 🍀 relance ${luck.reroll}` : ''} · ${rollStr}`, 'info');
      return;
    }

    // ── Mode "État" : applique l'état choisi avec sa durée par défaut ──
    if (mode === 'etat') {
      // Diagnostic clair si l'état est mal configuré
      if (!aff.etatId) {
        showNotif(`⚠️ Sort "${opt.label}" en mode État sans état choisi — rien n'est appliqué`, 'warning');
        return;
      }
      const lib = CONDITION_BY_ID[aff.etatId];
      if (!lib) {
        showNotif(`⚠️ État "${aff.etatId}" introuvable en BDD — vérifier les réglages`, 'error');
        return;
      }
      // Faiblesse : porte l'élément du sort (dégâts ×2 de cet élément), une par élément.
      const isWeak = aff.etatId === 'faiblesse';
      if (isWeak && !aff.element) {
        showNotif(`⚠️ Sort "${opt.label}" : Faiblesse sans élément (noyau) — rien n'est appliqué`, 'warning');
        return;
      }
      // Provoqué : une nouvelle provocation remplace l'ancienne (nouveau porteur d'aggro).
      const sameCond = c => !isTauntCast && c.id === aff.etatId && (!isWeak || c.element === aff.element);
      const condLbl = isWeak ? _weakLbl(aff.element) : aggroName ? `${lib.label} → ${aggroName}` : lib.label;
      const round = effectRound(VS.session?.combat);
      const isConsumed = !!lib.effects?.consumedByAttackAgainst;
      // Contrôle total (cantAct : Étourdi, Paralysé…) : durée de l'état, jamais
      // prolongée par Concentration ni Durée (sinon une cible perd 10 tours).
      const dur = opt.weave ? runeConditionDuration(opt.weave,lib,opt.stateBaseTurns)
        : lib.effects?.cantAct
        ? (Number.isFinite(lib.defaultDuration) && lib.defaultDuration > 0 ? lib.defaultDuration : 1)
        : opt.mods?.concentration ? 10 : (opt.classicDuration > 0
        ? opt.classicDuration : (
        Number.isFinite(lib.defaultDuration) && lib.defaultDuration > 0
          ? lib.defaultDuration : 2
      ));
      const expiresAtRound = !isConsumed && dur > 0 ? round + dur - 1 : null;
      const existingConds = (await _vttConditionsBeforeStateApplication({ ...td, id: tid }, lib))
        .filter(c => !(isTauntCast && c.id === aff.etatId));
      if (existingConds.some(sameCond)) {
        showNotif(`${lib.icon} ${tgtName} portait déjà ${condLbl}`, 'info');
        return;
      }
      const newCond = {
        id: aff.etatId,
        appliedAt: Date.now(),
        appliedBy: srcId || null,
        source: opt.label || '',
        saveDC: lib.defaultSaveStat ? (lib.defaultDC || 11) : null,
        saveStat: lib.defaultSaveStat || aff.saveStat || null,
        expiresAtRound,

        ...(isWeak ? { element: aff.element } : {}),
        ...(isTauntCast ? { aggroTokenId, aggroName } : {}),
        // Affaibli : malus scalé par les runes Puissance du sort (miroir de Renforcé).
        ...(lib.effects?.dmgDealtMalus ? { dmgDealtMalusFormula: `${1 + (aff.nbP || 0)}d4` } : {}),
      };
      // Surface l'erreur si l'update Firestore échoue (permissions, etc.)
      const previous = td.conditions || [];
      try {
        const newConds = [...existingConds, newCond];
        _vttPatchTokenOptimistically(tid, { conditions: newConds });
        await updateDoc(_tokRef(tid), { conditions: newConds });
        showNotif(`${lib.icon} ${tgtName} subit ${condLbl} · ${rollStr} (échec)`, 'success');
      } catch (err) {
        _vttPatchTokenOptimistically(tid, { conditions: previous });
        console.error('[VTT] État non appliqué :', err);
        showNotif(`⚠️ ${tgtName} : échec d'application de ${lib.label} (${err?.message || err})`, 'error');
      }
      return;
    }

    // ── Mode "DoT" (par défaut) : applique un buff de type 'dot' avec la formule ──
    // ⚠️ Non cumulable : un seul DoT actif à la fois sur une cible. Le dernier
    // appliqué remplace TOUS les DoT existants (peu importe la source).
    // ✦ Proc immédiat : le DoT inflige son tick au moment du cast aussi (pas
    //   seulement aux rounds suivants).
    const newBuff = {
      ...shared, type: 'dot', slot: aff.slot, icon: '🩸',
      formula: dotFormula, element: aff.element, effect: aff.effect,
    };
    const existing = (td.buffs || []).filter(b => b.type !== 'dot');
    const previousBuffs = td.buffs || [];
    const nextBuffs = [...existing, newBuff];
    _vttPatchTokenOptimistically(tid, { buffs: nextBuffs });
    try {
      await updateDoc(_tokRef(tid), { buffs: nextBuffs });
    } catch (err) {
      _vttPatchTokenOptimistically(tid, { buffs: previousBuffs });
      console.error('[VTT] DoT non appliqué :', err);
      showNotif(`${tgtName} : les dégâts périodiques n’ont pas été enregistrés.`, 'error');
      return;
    }

    // Roll du tick immédiat avec détail des dés
    const det = _rollDiceDetailed(dotFormula);
    if (det.total > 0) {
      const lT = _live(td);
      const vitals = _resolvedTokenHp(td);
      if (!vitals) return showNotif(`${tgtName} : PV indisponibles, dégâts immédiats non appliqués.`, 'error');
      const newHp = Math.max(0, vitals.current - det.total);
      let hpApplied = true;
      await _setHp(vitals.token, newHp).catch(err => {
        hpApplied = false;
        console.error('[VTT] DoT tick immédiat : HP non appliqués', err);
        showNotif(`${tgtName} : les dégâts immédiats n’ont pas été enregistrés.`, 'error');
      });
      if (!hpApplied) return;
      // Log du tick immédiat (cohérent avec le tick de round suivant)
      journal.add({
        type: 'dot-tick',
        ...(opt._statsActionId ? { effectOf:opt._statsActionId } : {}),
        statsExcluded: opt?.countInStats === false || opt?._simulatedAction === true,
        statsSource: opt?._itemAction ? 'item' : 'spell',
        authorId: STATE.user?.uid || null,
        authorName: STATE.profile?.pseudo || STATE.profile?.prenom || '?',
        tokenName: tgtName,
        characterImage: lT.displayImage || null,
        ..._vttLogTargetFields(td),
        rolls: [{ formula: dotFormula, rolled: det.total, rolledDice: det.rolls, mod: det.mod, sides: det.sides, sortLabel: opt.label || 'Dégâts périodiques' }],
        total: det.total, applied: vitals.current - newHp, newHp, hpMax: vitals.max,
        immediate: true,
        createdAt: serverTimestamp(),
      });
      showNotif(`${tgtName} : −${det.total} PV maintenant, puis ${dotFormula} dégâts par tour.`, 'success');
    } else {
      showNotif(`${tgtName} : ${dotFormula} dégâts par tour · ${rollStr} (échec)`, 'success');
    }
  }));
}

export async function _vttApplyRegeneration(srcId, targetIds, opt, publish = _vttPublishOptimisticLog) {
  const regen = opt.mods?.regeneration;
  if (!regen) return;
  const _caster = VS.tokens[srcId]?.data;   // soigneur (pour les stats de soin)
  const shared = _buffShared(opt, srcId);
  const newBuff = {
    ...shared,
    type: 'regen',
    icon: '💚',
    formula: regen.formula || '2d4',
    effect: 'Régénération',
  };
  await Promise.all(targetIds.map(async tid => {
    const td = VS.tokens[tid]?.data; if (!td) return;
    const existing = (td.buffs || []).filter(b => !(b.type === 'regen' && b.sortLabel === opt.label));
    const previousBuffs = td.buffs || [];
    const nextBuffs = [...existing, newBuff];
    _vttPatchTokenOptimistically(tid, { buffs: nextBuffs });
    try {
      await updateDoc(_tokRef(tid), { buffs: nextBuffs });
    } catch (error) {
      _vttPatchTokenOptimistically(tid, { buffs: previousBuffs });
      console.warn('[VTT] Régénération non appliquée', error);
      showNotif(`${_live(td).displayName || td.name} : régénération non enregistrée.`, 'error');
      return;
    }
    const lT = _live(td);
    const name = lT.displayName ?? td.name;
    showNotif(`💚 ${name} : Régénération ${newBuff.formula}/tour`, 'success');

    const det = _rollDiceDetailed(newBuff.formula);
    if (det.total <= 0) return;
    const vitals = _resolvedTokenHp(td);
    if (!vitals) return showNotif(`${name} : PV indisponibles, soin immédiat non appliqué.`, 'error');
    const { current:curHp, max:hpMax } = vitals;
    const newHp = Math.min(hpMax, curHp + det.total);
    const effectiveHeal = Math.max(0, newHp - curHp);
    if (effectiveHeal <= 0) return;
    let hpApplied = true;
    await _setHp(vitals.token, newHp).catch(err => {
      hpApplied = false;
      console.error('[VTT] Régénération tick immédiat : HP non appliqués', err);
      showNotif(`${name} : le soin immédiat n’a pas été enregistré.`, 'error');
    });
    if (!hpApplied) return;
    // Statistiques : soin réel attribué au soigneur (proc immédiat de Régénération).
    const _healCharId = _caster?.characterId || _caster?.summonOwnerCharId || null;
    const statsDelta = opt?.countInStats === false || opt?._simulatedAction
      ? null : healStatsDelta(_healCharId, _caster?.name, effectiveHeal);
    if (statsDelta) applyStatsDelta(statsDelta, +1);
    await publish({
      type: 'dot-tick',
      ...(opt._statsActionId ? { effectOf:opt._statsActionId } : {}),
      isHeal: true,
      ...(statsDelta && opt._statsActionId ? { statsDelta } : {}),
      statsExcluded: opt?.countInStats === false || opt?._simulatedAction === true,
      statsSource: opt?._itemAction ? 'item' : 'spell',
      authorId: STATE.user?.uid || null,
      authorName: STATE.profile?.pseudo || STATE.profile?.prenom || '?',
      tokenName: name,
      characterImage: lT.displayImage || null,
      ..._vttLogTargetFields(td),
      rolls: [{ formula: newBuff.formula, rolled: det.total, rolledDice: det.rolls, mod: det.mod, sides: det.sides, sortLabel: opt.label || 'Régénération' }],
      total: effectiveHeal, rolledTotal: det.total, newHp, hpMax,
      immediate: true,
      createdAt: serverTimestamp(),
    });
    showNotif(`${name} : +${effectiveHeal} PV par régénération.`, 'success');
  }));
}
