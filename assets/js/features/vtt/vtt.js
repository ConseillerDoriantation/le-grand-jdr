// ═══════════════════════════════════════════════════════════════════
// VTT — Table de Jeu Virtuelle
//
// PRINCIPE : chaque personnage ET chaque PNJ possède déjà son token.
// Pas de création manuelle — les tokens sont auto-générés et resten
// en sync bidirectionnel avec les fiches (HP, nom, photo).
// ═══════════════════════════════════════════════════════════════════

import { isTypingTarget } from '../../shared/typing-target.js';
import { setActionPending, clearActionPending } from '../../shared/action-pending.js';
import { STATE } from '../../core/state.js';
import { PRESENCE_TTL_MS } from '../../shared/presence-ttl.js';
import { registerActions } from '../../core/actions.js';
import { getDocData, getDocDataSilent, saveDoc, replaceDoc, loadCollection, subscribeCollection, subscribeDoc, addToCol } from '../../data/firestore.js';
import { watchTableCatalog, hasTableCatalog, catalogChanges } from '../../data/table-catalog-streams.js';
import {
  db,
  doc,
  getDoc, getDocsFromServer, limit,
  addDoc,
  updateDoc,
  arrayUnion,
  deleteDoc,
  setDoc,
  onSnapshot,
  serverTimestamp,
  writeBatch, runTransaction,
  deleteField,
  query,
  where, or,
} from '../../config/firebase.js';
import { getMod, getModFromScore, calcPVMax, calcPMMax, calcGardeMax, getMaitriseBonus, statShort, computeEquipStatsBonus, calcOr } from '../../shared/char-stats.js';
import { buildGoldAccount, useGold } from '../../shared/economy.js';
import { calcCriticalEffectTotal, criticalEffectFormulaLabel } from '../../shared/character-rules.js';
import { inventoryHistoryPayload, makeInventoryHistoryEntry } from '../../shared/inventory-history.js';
import { getArmorSetData, getMainWeapon, getItemTraits, getEquippedSourceItem, resolveEquippedInventoryIndices, getCharFullDamageProfile } from '../../shared/equipment-utils.js';
import { getSecondaryWeaponSlotId } from '../../shared/equipment-slots.js';
import { buildProjectionPatch, switchBuild } from '../../shared/character-builds.js';
import { loadWeaponFormats } from '../../shared/weapon-formats.js';
import { ZONE_SHAPES, _zoneDims } from '../../shared/spell-zones.js';
import { _zoneCellRects } from './vtt-render.js';
import { resolveWeaponDamageContext } from '../../shared/weapon-damage-context.js';
import {
  combinedTechniqueTargetCA, techniqueAllowedForAction, techniqueAreaIntersects, techniqueOutcomeMultiplier, techniqueTriggerApplies,
  techniqueActiveForMode, techniqueCritRangeBonus, techniqueDamageMalus, techniqueEligibilityMode,
  weaponTechniqueDamageTerms,
} from '../../shared/weapon-techniques.js';
import { loadDamageTypes, getDamageTypeRules, getDamageTypeById, damageTypeEmitsLight } from '../../shared/damage-types.js';
import { getAttackMissEffect } from '../../shared/damage-type-rules.js';
import { combatStyleAttackModifiers, defaultCombatStyles, detectCombatStyle, nearestHostileDistance, normalizeCombatStyle, normalizeCombatStyles } from '../../shared/combat-styles.js';
import { playSigil, playImpact, playProjectile, playSlash, playTechniqueArea } from './vtt-rune-sigil.js';
import { DAMAGE_INTERACTIONS, applyDamageTypeInteraction, previewDamageInteraction } from '../../shared/damage-profile.js';
import { getSpellCastConsumable, resolveSpellCastRange, spellTargetsCaster } from '../../shared/spell-cast-requirements.js';
import { calcSpellDuration, calcSpellTargets, isLightSpell, lightSpellRadius, getAfflictionMode, getAfflictionEtatId, spellConditionId, affordableSpellConditionId, enchantStatesWithinRunes, getProtectionRestoreMode, protectionHasMode, withElementWeaknesses, protectionRunesFor, resolveSpellModifierStat, usesArmorSetBonuses, usesHealingMastery, usesSpellMastery } from '../../shared/spell-runes.js';
import { calculateSummonStats, getPreparedInvocationActions, INVOCATION_ABILITIES, invocationStatModifier, invocationStatShort, invocationsAllowedForSpell, normalizeInvocationSelection, normalizeInvocationStats, toggleInvocationChoice } from '../../shared/invocation-stats.js';
import { loadSpellMatrices, getInvokedArm, getProtectionCAOverride, getProtectionReductionStep } from '../../shared/spell-matrices.js';
import { CONDITION_DEFAULT_LIBRARY, loadConditionLibrary, conditionSpellRunes } from '../../shared/conditions.js';
import { showNotif } from '../../shared/notifications.js';
import { toggleTheme } from '../../shared/theme.js';
import { toggleChatDrawer, syncChatTab } from '../chat.js';
import { accAttackDelta, accCastDelta, applyStatsDelta, bumpBiggestHit, bumpBiggestTaken, bumpDamageTaken, setActiveStatsSession } from '../../shared/stats.js';
import { appliedDamageAmount } from '../../shared/stats-analysis.js';
import { classifySpellStatKinds, shouldTrackSpellStats } from '../../shared/spell-stats-policy.js';
import { uploadCloudinary, hasCloudinaryConfig, openCloudinaryConfigModal, CLOUDINARY_ENABLED } from '../../shared/upload-cloudinary.js';
import {
  fogInit,
  fogSetPgRef,
  fogSetSpellLightProvider,
  fogUpdateSoon,
  fogRenderWalls, fogTokenVisible,
  fogIsEditMode, fogTestingSight, fogTestSight, fogCancelStroke,
  fogToggleEditMode,
  fogSetEditTool,
  fogUndo,
  fogRedo,
  fogEditorSetting, fogCoverScene, fogDispose, _refreshWallsBar,
} from './vtt-fog.js';
import { openModal, closeModalDirect, confirmModal, promptModal, setModalCloseGuard, clearModalCloseGuard } from '../../shared/modal.js';
import { _esc, _norm, _searchIncludes, appSplashHtml, normalizeImageUrl, plural } from '../../shared/html.js';
import { lsJson } from '../../shared/local-storage.js';
import { actionKey, assignSlot, assignedSpell, spellKey } from './vtt-command-keys.js';
import { _spellKeysPath, _spellKeys, _slotOptions, sheetSpellOptions } from './vtt-spell-bindings.js';
import { isAlwaysPreparedSpell, spellValidationState } from '../../shared/spell-deck.js';
import { endBastionSessionGoldReminder, refreshBastionSessionGoldReminder } from '../../shared/bastion-session-reminder.js';
import { hasAdventurePremiumAccess } from '../../shared/premium.js';
import { disposeGmPlan, readGmAlerts } from './vtt-gm-plan.js';
import PAGES from '../pages.js';
import { VS, aid } from './vtt-state.js';
import { effectRound, effectIsActive, effectTurnsLeft } from './vtt-effect-clock.js';
import {
  _sesRef,
  _pgsCol,
  _toksCol,
  _pgRef,
  _gmPlanRef,
  _tokRef,
  _chrRef,
  _npcRef,
  _bstTrackerRef,
  _logCol,
  _castingCol,
  _castingRef,
  _pingsCol,
  _pingRef,
  _reactionsCol,
  _annotCol,
  _annotRef,
} from './vtt-refs.js';
import { CELL, CELL_M, TYPE_COLOR, _VTT_RUNE_META, _MS_BONUS_BUFF } from './vtt-constants.js';
import { _drawGrid, _loadKonva, _stageToWorld, _renderMapImages, _patchImg, _buildTokenVisual, layoutTokenCaption, _buildAnnotVisual, vttLowFx, setVttLowFx, _stripShadows } from './vtt-render.js';
import { adjustedEnd, inkHistory, inkReplay, inkStyle, traceMeasure } from './vtt-tracing.js';
import { fogHasUnlimitedVision, fogVisionRadiusCells, vttCanvasPixelRatio, vttPinchCameraTransform } from './vtt-fog-performance.js';
import { bindTablePan, createTableCamera } from './vtt-camera.js';
import { SIGNALS, openSignalWheel, signalChoices, createSignalLayer, createSignalTarget, currentSignal } from './vtt-signals.js';
import { cancelTableWheel } from './vtt-radial.js';
import { clearMapReactions, showMapReaction } from './vtt-reactions.js';
import { playerSceneFeed, gmSceneFeed, sceneForViewer, sceneLayerChanged, tokenChange, tokenVisualChanged, sameCharacterData, combinedStep, sceneRemovalPlan } from './vtt-scene-state.js';
import { nextSceneOrder } from './vtt-scene-list.js';
import { openTableFinder } from './vtt-finder.js';
import { npcWindow, NPC_BLOCK } from './vtt-npc-window.js';
import { vttStructureLegendSvg, vttWallState } from './vtt-wall-utils.js';
import { tokenActiveEffects, tokenDeltaMeta, tokenCaptionSlots, tokenDetailLevel, tokenEffectsSignature, tokenFootprintIntersectsZone, tokenFootprintMeta, tokenHiddenHealthRatio, tokenMovementMeta, tokenNameParts, tokenOrdinal, tokenRelationTone, tokenResourceArcs, tokenVisibleHealthMeta } from './vtt-token-visual.js';
import { finishTurnKey, isTurnFinished, actionKind, actionTurnField, captureTurnUse, restoreTurnUse, TURN_EPOCH_ENABLED, TURN_FLAG_RESET, sessionTurnEpoch, normalizeTurnFlags, stampTurnPatch, turnFlagsStale, hasTurnFlags } from './vtt-turn-flags.js';
import { createPatchBatcher } from './vtt-patch-batcher.js';
import { isTemporarySummonToken, reserveSummonTokens, resolveInvocationManaChange, summonCastStats } from './vtt-summon-utils.js';
import { activeEnchantment, attackEnchantment, attackPieceType, enchantmentType, attackRollHitsTarget, canTargetZoneToken, gridDistanceForRange, receivesOffensiveDamageBonus } from './vtt-attack-rules.js';
import { planTokenEffect, directTokenUndo, changedFields, reversibleFields, captureCounters, restoreCounters } from './vtt-action-effects.js';
import { actionResourceCosts, actionSupplies } from './vtt-action-cost.js';
import { conditionConsumedByAttack, conditionDamageReductionApplies, conditionStatRollMode, savingThrowRollMode } from './vtt-condition-rules.js';
import { planGroupGridStep, groupDragOffset } from './vtt-group-movement.js';
import { manualPlacement, orderParty, planTablePlacement, suggestParty } from './vtt-placement.js';
import { wireTrayDrop, previewStamp } from './vtt-tray-drop.js';
import { actionRange, actionReach, actionFilters, actionPosition, bindActionFilters, readActionFilters } from './vtt-action-picker.js';
import { castNeedsRoll, accuracyRoll, keptNatural, techniqueAccuracy, effectEstimate, hitExpression, adjustment, resolutionMode, resolutionPosition } from './vtt-resolution.js';
import { directTargetIssue, forcedMoveDestination, rangeApproach, rangeAttackCells, rangeAttackOutline, rangeContour, rangeHintPosition, rangeMoveCells, rangeDestination, rangeStairs, rangeWallHit, rangeLPaths } from './vtt-range-utils.js';
import { hasTokenControl, invocableCharacterTokens, resolveCharacterControlToken, rollActorKey, onlineTokenPlayerId, tokenPlayerNames } from './vtt-token-control.js';
import { naturalWeaponCombatContext } from '../../shared/bestiary-combat.js';
import { formeAttackMods, formeDamageRel, applyBeastMitigations, ridersFired, beastTraitMods, beastAttackScopeMatches, beastTurnRegen, beastTurnAuras, beastRipostes, beastZeroFx, beastLegendaryResist, beastChargeTrait, makeCreatureText } from '../../shared/creature-rules.js';
import { canControlCharacter, getCharacterDelegates } from '../../shared/character-state.js';
import { _calcAfflictionDD, rollCriticalDiceDetailed, splitSpellDiceFormula } from '../../shared/spell-math.js';
import { MAX_SIMULATED_DICE, normalizeSimulatedNatural } from './vtt-dice-simulation.js';
import {
  _startRuler, _updateRuler, _endRuler, _clearRuler, _showRulerHover, _hideRulerHover,
  _renderMjRulerRemote, _rearmMjRulerRemote, _resetRuler, rulerActive, rulerBusy, rulerCells,
} from './vtt-ruler.js';
import {
  _initChatLogSubs, _vttToggleLogDetail, _vttSendChat, _vttChatReply, _vttChatReplyCancel, _chatMsgs,
  _vttPublishOptimisticLog, _vttRefreshCombatHpEstimates, _vttResetCombatHpLog,
  _vttChatFilter, _vttChatEarlier, _vttChatSearch, _vttChatShowNew, _vttRefreshChatPortraits, _rebuildChatLog,
} from './vtt-chat.js';
import { isMyTableRoll } from './vtt-chat-visibility.js';
import { tableRollPreview } from './vtt-chat-result.js';
import {
  _loadEmotes,
  _loadDiceSkills,
  _vttSetRollMode,
  _vttAdjBonus,
  _vttSetBonus,
  _vttToggleRollHidden,
  _vttRollSkill,
  _vttToggleFav,
  _closeEmotePicker,
  resetSceneEmotes,
  _vttToggleEmotePicker,
  _vttPickEmote,
  _ouvrirGestionEmotes,
  prepareEmoteWheel,
  _vttSendEmote,
  _vttEmoteTab,
  _vttEmoteMenu,
  _vttEmotePickEmitter,
  _vttSetEmoteEmitter,
  _emoteTokenColor,
  _initEmoteGestures,
} from './vtt-emotes.js';
import {
  _live, tokenDisplayName,
  _characterForToken,
  _touchBuffOf,
  _conditionDmgBonusOf,
  _vttBestWeaponRange,
  _conditionCritRangeBonusOf,
  _armorSetCritRangeBonusOf,
} from './vtt-effective.js';
import {
  _renderInspector, _renderInspectorSoon, patchMovementReadout, _syncInspectorPopoverGeometry, _vttInsTab, _vttInsFilterConditionPicker,
  _vttInsTogglePicker, _vttInsToggleManage, _vttInsPurge,
  _vttBuildJetsBody, _vttSkillFilter, _vttSkillFilterClear,
} from './vtt-inspector.js';
import {
  _renderLibSection, _resetMapLib, _libFolder, _vttLibToggle, _vttLibOpenFolder, _vttLibNewFolder,
  _vttLibDelFolder, _vttLibDelImg, _vttLibMoveRoot, _vttLibMoveMenu, _vttLibMoveTo, _vttLibPlace,
  _vttLibMoveToAndClose, _mapLibRef, _saveMapLib, _vttLibImportGithub, _vttLibCleanDuplicates, _vttLibSearch, _vttLibSearchClear,
} from './vtt-maplib.js';
import { dedupeMapLibraryImages, mapLibraryImageKey, resolveMapImageUrl } from './vtt-map-library-utils.js';
import { getRouteSub } from '../../shared/route.js';
import { _markCharsReady, _pausePlayerTokens, _pauseRoster, _hasLinkedRoster, _markNpcsReady, _markToksReady, _resetAutoSync, _charsReady, _cleanupReserveDuplicates } from './vtt-autosync.js';
import { playerReserveGate, sharedPlayerScene, withRosterScene, onlinePlayerAudit, rosterLinks } from './vtt-player-reserve.js';
import { _vttPanelError, _showCtxMenu, _hideCtxMenu, _tokenEntityKey } from './vtt-utils.js';
import { sceneGridSizeForImages, sceneBackdrop, replaceSceneBackdrop, withSceneImageRoles } from './vtt-scene-utils.js';
import { activeComposer, composerBody, mountComposer } from './vtt-map-composer.js';
import { bindMapStack, clearMapFocus, renderMapStack } from './vtt-map-stack.js';
import { annotationPositionPatch, VTT_POINT_ANNOTATION_TYPES } from './vtt-annotation-utils.js';
import {
  _vttConditionConfig, _vttConditionConfigDo, _vttConditionConfigInput,
} from './vtt-conditions-config.js';
import {
  _vttConditionAdd, _vttConditionApply, _vttConditionRemove, _vttConditionSave,
  _vttConditionEdit, _vttConditionEditSave, _vttEnsureConditionsLoaded, _vttConditionGlossary,
  etatResistanceEntry,
} from './vtt-conditions.js';
import {
  _vttMoveTurnOrder, _vttNextActiveTurn, _vttResetTurn, _vttSetActiveTurn,
  finishTurnActor, _vttFinishTurn, _vttToggleTurnFlag, _vttToggleCombat, _vttNextRound, _vttSetTurnTimer,
} from './vtt-combat-turns.js';
import {
  _vttApplyEnchantBuffs, _vttApplyAfflictions, _vttApplyRegeneration,
} from './vtt-spell-effects.js';
import {
  _renderTraySoon, holdTray,
  _renderPageTabs, isSceneReelOpen, _vttMyTeam,
  _switchPage,
  _resetTraySearch,
  _vttTraySearch,
  _vttTrayClearSearch,
  _vttBstSearch,
  _vttBstClearSearch,
  _vttTrayTab,
  _vttToggleOn,
  _vttToggleOff,
  _vttToggleNpc,
  _vttReserveFilter,
  _vttPageSearch,
  _vttPageSearchClear,
  _vttPageFolderToggle,
  _vttPageFolderFilter,
  _vttPageMenu,
  _vttPageMoveMenu,
  _vttMovePageToFolder,
  _vttPageFoldersMenu,
  _vttPageFolderRename,
  _vttReserveLayout,
  _vttReservePick,
  _vttReserveCard,
  _vttReserveClearPicked,
  _vttReservePlacePicked,
  _vttPlaceOnlineReserve,
  _vttDistributionSearch,
  _vttDistributionFilter,
  sceneReserve,
  _vttPlacementView,
  _vttRevealPageTokens,
  disposeSceneNav,
  _vttReelFolder,
  _vttReelFolderMenu,
  _vttReelToggle,
  _vttReelAll,
  _vttSceneStep,
  _vttScenePopoverSearch,
  _vttOpenSceneFromPopover,
  _vttRegieMenu,
  _pageThumbUrl,
} from './vtt-tray.js';
import {
  VTT_ACTION_RUNE, _parseDice, _maxDice, _effectDisplay,
  _vttSortDmgFormula, _vttSortSoinFormula, _vttSpellActionMode,
  _vttDisplayRunes,
} from './vtt-spell-display.js';
import { spellCostRes, _calcSortMana } from '../characters/spells-calc.js';
import { spellSetCostDelta } from '../../shared/spell-system.js';
import {
  _musicStateRef, _syncMusicPlayback, _resetMusicState, _closeMusicPanel,
  _refreshMusicDockTrigger,
  _vttToggleMusic, _vttPlaySound,
  _vttPlayPlaylist, _vttMusicNext, _vttMusicPrev, _vttToggleLoop, _vttToggleMusicPause, _vttStopMusic,
  _vttSoundCtxMenu, _vttDeleteSound, _vttCreatePlaylist, _vttCreatePlaylistConfirm,
  _vttDeletePlaylist, _vttAddSoundToPlaylist, _vttRemoveSoundFromPlaylist, _vttCleanMissingSounds,
  _vttPlayAmbience, _vttPlayOneShot, _vttStopAmbience, _vttPlaylistCtxMenu, _vttMusicAddMenu, _vttMusicToolsMenu,
  _vttPlColorSelect, _vttPreview, _vttSeek, _vttAddSonUrl, _vttImportGithubRelease,
  _vttMusicToggleHideTitle, _vttMusicToggleSoundTitle, _vttRenamePlaylistConfirm,
  _vttMusicSelectRail,
} from './vtt-music.js';
import {
  _vttShortRestVote, _vttShortRestUnvote, _vttShortRestCancel, _vttShortRestForce,
  _vttShortRestSetMax, _vttShortRestResetCount, _vttToggleShortRest, _closeShortRest,
  _renderShortRest, _checkShortRestAutoApply,
} from './vtt-rest.js';
import {
  _vttToggleLoot, _vttLootRemoveStash, _vttLootRemoveLoot, _vttLootClear,
  _vttLootAddItemToStash, _vttLootOpenShop, _vttLootToggleTake, _vttLootTakeSetChar,
  _vttLootTakeStep, _vttLootConfirmTake, _vttCreatSendLootToStash, _vttCreatSendGoldToStash,
  _resetLootState,
  _ensureLootListener, _refreshLootDockTrigger,
  _closeLootPanel,
  _vttLootOpenVote, _vttLootCloseVote, _vttLootForceDistribute,
  _vttLootClaimSetChar, _vttLootClaimStep, _vttLootClaimEdit,
  _vttLootClaimSubmit, _vttLootClaimWithdraw,
  _vttLootMove, _vttLootMove1, _vttLootQtyEdit, _vttLootQtyStep, _vttLootRevealAll,
  _vttLootGoldEdit, _vttLootGoldCancel, _vttLootGoldOk, _vttLootGoldRemove, _vttLootGoldMove, _vttLootGoldSplit,
  _vttLootStashMenu, _vttLootTableMenu, _vttLootQaPick,
  _vttLootCataBack, _vttLootCataSel, _vttLootCataRar, _vttLootCataAdd,
  _vttLootBasketStep, _vttLootBasketRemove, _vttLootBasketClear, _vttLootBasketSend,
  _vttLootCreatureAll, _vttLootCreatureDraw, _vttLootSetMe,
} from './vtt-loot.js';
import {
  _vttToggleDice, _vttDiceAddDie, _vttDiceRemoveDie, _vttDiceClear, _vttDiceBonusStep,
  _vttDiceBonusSet, _vttDiceChooseActor, _vttDiceMode, _vttDiceRoll, _closeDicePanel, enterDiceContext,
  _vttDiceUseHistory, _vttDicePane, setJetsBuilder, syncDiceActor,
  _vttDiceCmdInput, _vttDiceSelectSkill, _vttDiceRerollHistory, _vttDiceRollTyped,
  _vttDiceSimSet, _vttDiceSimToggle,
} from './vtt-dice.js';
import { initVttSessionDock, vttSessionDockButton, vttSessionDockIcon } from './vtt-session-dock.js';
import {
  _renderTimer, _timerStartTick, _timerStopTick, _vttTimerToggle, _vttTimerReset, _vttTimerLabel,
} from './vtt-timer.js';
import { _renderWeatherBtn, _applyWeather, _vttWeatherToggle, _vttSetWeather } from './vtt-weather.js';
import { closeBandPanel } from './vtt-band-panel.js';
import {
  disposeTurnClock, _syncRollTurnHints, _renderCombatTracker, _renderCombatTrackerSoon, _vttTrackerFocus, _vttToggleOrderPanel, _vttTurnClockMenu,
} from './vtt-combat-tracker.js';
import {
  _startPresence, _resetPresence, _renderSessionBtn, _renderPresenceCol, _vttToggleSessionLive,
  _vttKickPresence, _vttPresenceMenu,
} from './vtt-presence.js';
import {
  _renderMiniSheet, refreshMiniFromSnapshot, _refreshMiniSpells, _vttToggleMiniSheet, _vttSelectMiniChar, _msCanEdit, _msCanEditVitals, _msFlushNoteDrafts,
  _vttMsTab, _vttMsStyleToggle, _vttMsToggleCap, _vttMsToggleHistory, _vttMsAddNote, _vttMsToggleNote,
  _vttMsDeleteNote, _vttMsEquip, _vttMsUnequip, _vttMsUnequipAll, _vttMsEquipPicker,
  _vttMsSlotChange, _vttMsDeleteItem, _vttMsConsumeItem, _vttMsRecycle, _vttMsSendPicker, _vttMsConfirmSend,
  _vttMsInvSearch, _vttMsInvCat, _vttMsInvClear, _vttMsSortSearch, _vttMsSortCat,
  _vttMsSortClear, _vttToggleMsSort, _vttMsCompteAdd, _vttMsCompteDel, _vttMsCraft, _vttMsCraftAsk, _vttMsCraftCancel, _vttForgeOpen,
  _vttMsCraftSearch, _vttMsCraftClear,
  _vttMsSendGoldPicker, _vttMsConfirmSendGold,
  _vttMsSac, _vttMsPop, _vttMsToggleSpell, _vttMsKeyToggle, _vttMsEscape, _vttMsFocusSearch,
  _vttMsEditProgress, _vttMsAddXp, _vttMsLevelUp,
} from './vtt-mini-fiche.js';
import { jsonClone } from '../../shared/clone.js';
import { signedNumber } from '../../shared/format.js';
import { randomId } from '../../shared/ids.js';

let _vttDelegSearch = '';

// ── Constantes ──────────────────────────────────────────────────────
// [CELL → vtt-constants.js (importé en haut, partagé avec vtt-render.js)]
const MIN_SCALE   = 0.15;
const MAX_SCALE   = 4;

// [TYPE_COLOR / hpColor → vtt-constants.js (importés en haut)]

// ══════════════════════════════════════════════════════════════════════════════
// DÉLÉGATION D'ÉVÉNEMENTS — dispatcher générique pour vtt.js
// Pattern : <button type="button" data-vtt-fn="_vttFoo" data-vtt-args="arg1|arg2">…</button>
//   - data-vtt-fn   : nom de la fonction (sur `window`)
//   - data-vtt-args : args séparés par "|" (vide pour appel sans args)
//   - data-vtt-on   : type d'event ('click' par défaut, sinon 'input'/'change')
//   - Tokens dans args : $value, $checked, $this, $id → résolus depuis l'élément
//   - Auto-conversion : "true"/"false"/"null", entiers, floats
// ══════════════════════════════════════════════════════════════════════════════
function _vttResolveArg(token, el) {
  if (token === '$value')   {
    // Coercion auto en nombre si l'input est type="number" — les handlers attendent souvent un Number
    if (el.type === 'number' || el.type === 'range') {
      const n = parseFloat(el.value);
      return Number.isFinite(n) ? n : 0;
    }
    return el.value;
  }
  if (token === '$checked') return el.checked;
  if (token === '$this')    return el;
  if (token === '$id')      return el.id;
  if (token === 'true')     return true;
  if (token === 'false')    return false;
  if (token === 'null')     return null;
  if (token === '')         return '';
  if (/^-?\d+$/.test(token))      return parseInt(token, 10);
  if (/^-?\d*\.\d+$/.test(token)) return parseFloat(token);
  return token;
}

// [_vttToggleLogDetail → vtt-chat.js (importé en haut)]

// Helpers ciblés pour les cas inline restants (raccourcis / manipulation DOM directe)
function _vttCourirAndClose(srcId) {
  _vttCourir(srcId);
  _closeActionModal();
}

// ── Actions de base : Esquiver / Se désengager (état sur soi) ──
async function _vttSelfAction(srcId, condId) {
  const t = VS.tokens[srcId]?.data; if (!t) return;
  if (!_canControlToken(t)) return;
  // L'action libre de furtivité est volontairement désactivée. Cette liste
  // blanche bloque aussi un ancien onglet resté ouvert ou un appel direct.
  if (!['dodge', 'disengaged'].includes(condId)) return;
  const lib = CONDITION_BY_ID[condId]; if (!lib) return;
  const round = effectRound(VS.session?.combat);
  const dur = (Number.isFinite(lib.defaultDuration) && lib.defaultDuration > 0) ? lib.defaultDuration : 1;
  const expiresAtRound = round + dur - 1;
  const existing = (t.conditions || []).filter(c => c.id !== condId); // remplace si déjà posé
  const newCond = {
    id: condId, appliedAt: Date.now(), appliedBy: srcId,
    source: lib.label, saveDC: null, saveStat: null, expiresAtRound,
  };
  const previous = t.conditions || [];
  const conditions = [...existing, newCond];
  _vttPatchTokenOptimistically(srcId, { conditions });
  await updateDoc(_tokRef(srcId), { conditions }).catch(error => {
    _vttPatchTokenOptimistically(srcId, { conditions: previous });
    console.error('[vtt] action défensive non appliquée', error);
  });
  const name = _live(t).displayName ?? t.name;
  showNotif(`${lib.icon} ${name} : ${lib.label}`, 'success');
}
function _vttSelfActionClose(srcId, condId) {
  _vttSelfAction(srcId, condId);
  _closeActionModal();
}

// ── Aider : relève un allié à 0 PV à 1 PV et retire tous ses états ──
async function _vttAider(srcId, tgtId) {
  const s = VS.tokens[srcId]?.data; if (!s) return;
  if (!_canControlToken(s)) return;
  const t = VS.tokens[tgtId]?.data; if (!t) return;
  const previousConditions = t.conditions || [];
  _vttPatchTokenOptimistically(tgtId, { conditions: [] });
  const hpWrite = _setHp(t, 1).catch(error => {
    console.error('[vtt] PV non restaurés après Aider', error);
  });
  const conditionsWrite = updateDoc(_tokRef(tgtId), { conditions: [] }).catch(error => {
    _vttPatchTokenOptimistically(tgtId, { conditions: previousConditions });
    console.error('[vtt] états non retirés après Aider', error);
  });
  await Promise.all([hpWrite, conditionsWrite]);
  const name = _live(t).displayName ?? t.name;
  showNotif(`🤝 ${name} relevé à 1 PV — états retirés`, 'success');
}
function _vttAiderClose(srcId, tgtId) {
  _vttAider(srcId, tgtId);
  _closeActionModal();
}
function _vttMoveTokenAndReset(sel, tid) {
  const input = sel?.matches?.('select')
    ? sel
    : document.getElementById(sel?.dataset?.pageSelect || '');
  if (!input?.value) return;
  _vttMoveTokenToPage(tid, input.value);
  input.value = '';
}
// [_vttLibMoveToAndClose → vtt-maplib.js]
// [plcolor musique → vtt-music.js]
// No-op pour les wrappers qui servaient juste à event.stopPropagation() (closest() suffit)
function _vttNoop() {}
function _vttIsTypingTarget(target) {
  const el = target?.nodeType === 1 ? target : target?.parentElement;
  if (!el?.closest) return false;
  const editable = el.closest('[contenteditable]');
  return !!(
    el.closest('input, textarea, select, [role="textbox"]') ||
    (editable && editable.getAttribute('contenteditable') !== 'false') ||
    el.isContentEditable
  );
}

function _vttHasCopyableTextSelection() {
  const selection = window.getSelection?.();
  return !!selection && !selection.isCollapsed && selection.toString().length > 0;
}

function _vttReportActionFailure(action, error) {
  console.error(`[vtt] action ${action}`, error);
  showNotif('Action impossible — réessaie dans un instant.', 'error');
}

function _vttBindDispatch() {
  if (_vttBindDispatch._bound) return;
  _vttBindDispatch._bound = true;
  const dispatch = (e) => {
    const el = e.target.closest('[data-vtt-fn]');
    if (!el) return;
    if (el.dataset.actionPending === 'true') {
      if (e.type === 'click' || e.type === 'keydown') e.preventDefault();
      return;
    }
    const expectedOn = el.dataset.vttOn || 'click';
    if (expectedOn === 'keydown-enter') {
      if (e.type !== 'keydown' || e.key !== 'Enter') return;
      e.preventDefault();
    } else if (expectedOn === 'contextmenu') {
      if (e.type !== 'contextmenu') return;
      e.preventDefault();
    } else if (expectedOn !== e.type) {
      return;
    }
    const fn = VTT_ACTIONS[el.dataset.vttFn];
    if (typeof fn !== 'function') return;
    const argsStr = el.dataset.vttArgs;
    const args = (argsStr === undefined || argsStr === '')
      ? []
      : argsStr.split('|').map(a => a === '$event' ? e : _vttResolveArg(a, el));
    try {
      const output = fn(...args);
      if (output && typeof output.then === 'function') {
        const showPending = expectedOn === 'click' || expectedOn === 'keydown-enter';
        if (showPending) setActionPending(el);
        Promise.resolve(output)
          .catch(error => _vttReportActionFailure(el.dataset.vttFn, error))
          .finally(() => {
            if (showPending) clearActionPending(el);
          });
      }
    } catch (error) {
      _vttReportActionFailure(el.dataset.vttFn, error);
    }
    if (el.dataset.vttBlur !== undefined) el.blur();
  };
  document.addEventListener('click',       dispatch, true);
  document.addEventListener('input',       dispatch, true);
  document.addEventListener('change',      dispatch, true);
  document.addEventListener('keydown',     dispatch, true);
  document.addEventListener('contextmenu', dispatch, true);
}
_vttBindDispatch();

// ── État module ─────────────────────────────────────────────────────
let _resizeObs = null;
let _camera = null;
const _bestiaryLoads = new Map(); // beastId → Promise lecture doc ciblée
let _bestiaryCatalogLoaded = false;
let _bestiaryCatalogPromise = null;
let _bstTrackerLoaded = false;  // tracker joueur lu au moins une fois (cf. _saveBstTracker)
// [VS.bstTracker → VS.bstTracker] (défaut dans vtt-state.js)
let _attackSrc = null, _moveHL = [];   // VS.selected, VS.tool → VS ; VS.characters/VS.npcs/VS.bestiary → VS
let _rangeState = null;
let _rangeHoverKey = null;
let _rangeHoverFrame = 0;
let _rangeTouchPreviewKey = null;
// (état de scène : session, pages, tokens, activePage, stage, layers, characters,
//  npcs, bestiary, selected, tool → VS / vtt-state.js)
// Mode "action d'abord" (action-first) : l'action est choisie AVANT la cible.
// Quand _aimOpt est posée, un clic sur un token résout l'action sur cette cible.
export let _aimOpt     = null;   // option pré-choisie en attente de cible
let _aimSrcId   = null;   // token source de la visée
let _mtCtx      = null; // contexte multi-cibles actif { srcId, opt, optIdx, targets[], maxTargets, lines Map }
let _mtBroadcasting = false; // évite un write active:false si rien n'a été diffusé
let _mtPending  = null; // cibles validées en attente du roll : string[]
let _zoneCtx    = null; // contexte zone AoE { srcId, tgtId, opt, optIdx, wPx, hPx, x, y, placed }
let _zonePreview= null; // Konva.Group prévisualisation zone
let _selfCtx    = null; // contexte déplacement "soi" { srcId, cells, opt }
let _selfCells  = [];   // cases Konva cliquables (losange Manhattan)
// [état chat (_chatMsgs/_chatReplyTo/_logMain/_logGm) → vtt-chat.js ; _chatMsgs importé pour bouclier/undo]
// [VS.selectedMulti → VS.selectedMulti] (défaut dans vtt-state.js)
let _multiDragOrigin = null;      // Map id → position et emprise au début du drag groupé
let _middlePanActive = false;  // déplacement de caméra (molette ou Espace)
let _pinching = false; // jusqu’au prochain geste : le relâchement d’un zoom ne valide aucun drag
const _cancelledDrag = e => _pinching || e?.evt?.type === 'touchcancel' || e?.evt?.touches?.length > 1;
// [_autoSyncDone → vtt-autosync.js]
// [VS.weaponFormats / VS.damageTypes → VS.weaponFormats / VS.damageTypes (vtt-state.js)]
let _spellMatrices = null;   // cache matrices MJ (armes invoquées, combos config)
// [_emotes → vtt-emotes.js (importé en haut)]
// ── Bibliothèque de cartes ─────────────────────────────────────────
// (images BG/FG, mapMode, mapLib, mapLibUnsub → migrés dans VS / vtt-state.js)
// [_libFolder/_libOpen/_mapLibRef → vtt-maplib.js]
let _mapLibCleanupWrite = null;

// ── Butin ─────────────────────────────────────────────────────────
// [état butin → vtt-loot.js]
// ── Lanceur de dés libre ───────────────────────────────────────────
// [état dés libre → vtt-dice.js]
// [VS.diceSkills → VS.diceSkills] (défaut dans vtt-state.js)
// [state musique → vtt-music.js]
// [VS.rollMode → VS.rollMode] (défaut dans vtt-state.js)
// [VS.rollBonus → VS.rollBonus] (défaut dans vtt-state.js)
// [_insTab → vtt-inspector.js]
VS.rollHidden = lsJson.get('vtt-roll-hidden', false); // MJ only — jet caché des joueurs
VS.rollSimulated = false; // un test simulé ne survit jamais à un remontage du VTT
VS.rollSimValues = [];
let _signalLayer = null, _signalTarget = null, _signalKind = 'here', _signalLast = 0;
const _renderedReactions = new Set();

// ── Outils de dessin & règle ────────────────────────────────────────
// [CELL_M → vtt-constants.js ; état/fonctions règle → vtt-ruler.js]
let _annotations      = {};   // id → { data, shape }
let _selectedAnnotId  = null; // id de l'annotation sélectionnée (sélection simple)
const _selectedAnnotIds = new Set(); // multi-sélection annotations
let _vttClipboard = { tokens: [], annots: [] }; // presse-papier Ctrl+C/V (mémoire de session)
let _annotTransformer = null; // Konva Transformer pour resize/rotation
let _annotMovePassthrough = false; // les cases de mouvement priment temporairement sur les dessins
let _annotGroupDragOrigins = null; // { [id]: {x,y} } pour déplacement groupé annotations
let _regiePlacement = null; // placement ponctuel depuis la Distribution (groupe / figurants)
const _skipAnnotRebuild = new Set(); // ids dont le onSnapshot doit sauter le rebuild (transform local)

// Marquee (lasso rectangle)
let _marqueeActive  = false;
let _marqueeOrigin  = null;   // world coords du départ
let _marqueeLastWp  = null;   // dernière position pendant le drag
let _marqueeShape   = null;   // Konva Rect visuel
let _suppressNextClick = false; // empêche le click de désélectionner après un marquee
let _tapStart = null; // un glissement ou un pincement ne valide pas de cible
function _mapPress(event) {
  const native = event.evt;
  if (event.type !== 'tap') return native.button === 0;
  const point = native.changedTouches?.[0];
  return !!point && !!_tapStart && !native.touches?.length &&
    Math.hypot(point.clientX - _tapStart.x, point.clientY - _tapStart.y) < 8;
}
function _mapWorldPoint(event) {
  const point = event.evt.changedTouches?.[0] || event.evt;
  const rect = VS.stage.container().getBoundingClientRect();
  return _stageToWorld({ x:point.clientX - rect.left, y:point.clientY - rect.top });
}
function _measurePoint(point) {
  if (rulerActive()) { _updateRuler(point); _endRuler(); }
  else _startRuler(point);
  _vttRefreshRulerMeasure();
}

// Ping (remonté au niveau module pour accès depuis les fonctions externes)
let _pingTimer  = null;
let _pingOrigin = null;
const _drawHistory = inkHistory();
const _erasedIds = new Set();
let _drawing      = false;   // tracé en cours
let _erasing      = false;   // gomme : effacement pressé en cours
let _drawPts      = [];      // points crayon libre (world coords)
let _drawOrigin   = null;    // point de départ pour formes
let _drawLive     = null;    // forme Konva live (avant sauvegarde)
let _drawColor    = '#ef4444';
let _drawWidth    = 2;
let _drawShape    = 'pencil';
let _drawFill     = false;
let _drawDash     = false;
const _VTT_TOOL_PANEL_STORAGE = 'vtt-tool-panels-v1';
let _vttToolPanel = null;
const _vttToolPanelCollapsed = lsJson.get(_VTT_TOOL_PANEL_STORAGE, {});
let _vttStructureHelp = false;
let _vttFogActiveTool = 'wall';
let _vttFogTabName = 'walls';

const _VTT_TOOL_ICON_PATHS = {
  select:'<path d="M5 3l13 7.5-5.6 1.6L10 18z"/><path d="M12.6 12.2l4.4 5.3"/>',
  signal:`<path d="${SIGNALS.here.path}"/>`,
  expand:'<path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6"/>',
  contract:'<path d="M10 4v6H4m16 0h-6V4M4 14h6v6m4 0v-6h6"/>',
  fight:'<path d="M4 3l4 1 11 11-3 3L5 7zM14 20l7-7m-2 5 2 2M4 21l5-5m1 4-6-6m10-7 3-3 4-1-1 4-3 3m-7 3-3 3"/>',
  step:'<path d="M5 5l10 7-10 7zm14 0v14"/>',
  more:'<path d="M5 12h.2M12 12h.2M19 12h.2" stroke-width="3.5"/>',
  ruler:'<path d="M3.5 16.5L16.5 3.5l4 4-13 13z"/><path d="M7.5 12.5l2 2M10.5 9.5l1.5 1.5M13.5 6.5l2 2"/>',
  draw:'<path d="M4 20h4L19.5 8.5a2.1 2.1 0 00-4-4L4 16z"/><path d="M14 6l4 4"/>',
  walls:'<rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="M3 12h18M9 5v7M15 12v7"/>',
  center:'<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/>',
  keys:'<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M7.5 14h9"/>',
  perf:'<path d="M13 2.5L4.5 13.5h6.5l-1 8 8.5-11h-6.5z"/>',
  pencil:'<path d="M4 20l1-4L16 5l3 3L8 19z"/>',
  route:'<circle cx="5" cy="18" r="2"/><path d="M7 18h3a3 3 0 0 0 3-3v-6a3 3 0 0 1 3-3h5m-4-4 4 4-4 4M5 5v7"/>',
  arrow:'<path d="M4 20 19 5M7 5h12v12"/>',
  line:'<path d="M5 19L19 5"/>', rect:'<rect x="4" y="6" width="16" height="12" rx="1"/>',
  circle:'<circle cx="12" cy="12" r="8"/>', poly:'<path d="M12 4l9 15H3z"/>',
  eraser:'<path d="M7.5 20H20M4.6 14.6l8.8-8.8a2 2 0 012.8 0l2.9 2.9a2 2 0 010 2.8L12 18.6 8.6 20 4.6 16a1 1 0 010-1.4z"/><path d="M9 10l5 5"/>',
  fill:'<rect x="4" y="4" width="16" height="16" rx="2" fill="currentColor" fill-opacity=".35"/>',
  undo:'<path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 010 11H11"/>',
  redo:'<path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 000 11H13"/>',
  trash:'<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  light:'<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 00-3.6 10.8c.7.6 1.1 1.4 1.1 2.2h5c0-.8.4-1.6 1.1-2.2A6 6 0 0012 3z"/>',
  hide:'<path d="M20 14.5A8 8 0 119.5 4a6.5 6.5 0 0010.5 10.5z"/>',
  reveal:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  min:'<path d="M6 12h12"/>', max:'<path d="M6 9l6 6 6-6"/>',
  addImage:'<rect x="3" y="4" width="17" height="16" rx="2"/><path d="M3 16l5-5 5 5 3-3 4 4M16 7v5m-2.5-2.5h5"/><circle cx="8" cy="8" r="1"/>',
  done:'<path d="M5 12l4 4L19 6"/>',
  x:'<path d="M6 6l12 12M18 6L6 18"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 114 2c-.9.6-1.5 1.1-1.5 2.2M12 17h.01"/>',
};
const _vttToolIcon = name => `<svg class="vtt-tool-icon" viewBox="0 0 24 24" aria-hidden="true">${_VTT_TOOL_ICON_PATHS[name] || ''}</svg>`;
// Polygone (tracé sommet par sommet) : clic = pose un sommet, double-clic / clic sur
// le 1er point = ferme. État séparé du drag (pas de _drawing : multi-clics).
let _polyPts      = [];      // sommets posés [x,y,…] (world coords)
let _polyLive     = null;    // ligne Konva fermée (aperçu)
let _polyActive   = false;   // tracé polygone en cours
let _lastVertexTime = 0;
// Types d'annotation « à points » (position via offsetX/Y, pas x/y centre).
const _ANNOT_PTS_TYPES = VTT_POINT_ANNOTATION_TYPES;
// [état règle (_rulerActive/_rulerOrigin/_rulerHideTimer/…) → vtt-ruler.js]

// ══════════════════════════════════════════════════════════════════════════════
// LIBRAIRIE DES ÉTATS (CONDITIONS) — inspirée des conditions D&D 5e
// ──────────────────────────────────────────────────────────────────────────────
// Stocké sur le token : t.conditions = [{
//   id, source, saveDC, saveStat, expiresAtRound, appliedAt
// }]
// `effects` est consommé par le moteur de combat pour appliquer
// automatiquement avantage/désavantage et restrictions de déplacement.
// ══════════════════════════════════════════════════════════════════════════════
// Librairie en mémoire — peut être surchargée par les overrides MJ chargés depuis Firestore
export let CONDITION_LIBRARY = CONDITION_DEFAULT_LIBRARY.map(c => ({ ...c, effects: { ...c.effects } }));
export let CONDITION_BY_ID   = Object.fromEntries(CONDITION_LIBRARY.map(c => [c.id, c]));
export function _rebuildConditionIndex() {
  CONDITION_BY_ID = Object.fromEntries(CONDITION_LIBRARY.map(c => [c.id, c]));
}
// Setter de CONDITION_LIBRARY pour les modules externes (le binding live ne peut
// être réassigné que par son module propriétaire). Cf. vtt-conditions-config.js.
export function _setConditionLibrary(lib) { CONDITION_LIBRARY = lib; }

// [_STAT_KEY / _STAT_COLOR / _STAT_RGB → vtt-constants.js (importés en haut)]
// [_MS_STATS → vtt-mini-fiche.js]

export const _numOr = (value, fallback = null) => {
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}
export { signedNumber as _signed };
const _npcStatScore = (npc, key) => {
  const base = _numOr(npc?.stats?.[key], 10);
  const equipBonus = computeEquipStatsBonus(npc?.equipement || {})[key] || 0;
  return base + equipBonus;
};
export const _npcStatMod = (npc, key) => getModFromScore(_npcStatScore(npc, key));
export const _npcCombat = (npc = {}) => npc?.combat || {};
export const _tokenStatMod = (t, statKey) => {
  if (!t || !statKey) return 0;
  if (t.characterId) {
    const c = VS.characters[t.characterId];
    return c ? getMod(c, statKey) : 0;
  }
  if (t.npcId) return _npcStatMod(VS.npcs[t.npcId] || {}, statKey);
  if (t.beastId) {
    const b = VS.bestiary[t.beastId];
    // Le bestiaire stocke les stats DIRECTEMENT sur l'objet (b.force, b.constitution…)
    // et non dans b.stats. Fallback sur b.stats si jamais des données legacy utilisent
    // cette structure. Score par défaut 10 si non saisi (mod 0).
    let score = b?.[statKey];
    if (!Number.isFinite(score) || score <= 0) score = b?.stats?.[statKey];
    if (!Number.isFinite(score) || score <= 0) score = 10;
    return getModFromScore(score);
  }
  return 0;
}

// ── État présence & mini-fiche ──────────────────────────────────────
// [VS.presence → VS.presence] (défaut dans vtt-state.js)
// [VTT_PRESENCE_HEARTBEAT_MS → vtt-presence.js]
// [état présence → vtt-presence.js]
// [_emoteCloseOutside → vtt-emotes.js ; teardown via _closeEmotePicker()]
// [état tray (_trayFilter/_traySearch/_trayTab/_pageFold…) → vtt-tray.js]
// [VS.miniUid → VS.miniUid] (défaut dans vtt-state.js)
// [VS.miniCharId → VS.miniCharId] (défaut dans vtt-state.js)
// [_miniTab → vtt-mini-fiche.js]
// [état mini-fiche → vtt-mini-fiche.js]
// Filtres locaux des onglets Sac / Sorts (recherche texte + catégorie active).
// Filtrage DOM in-place (pas de re-render) → le focus de la recherche est conservé.
// [état mini-fiche → vtt-mini-fiche.js]
// [état mini-fiche → vtt-mini-fiche.js]

// ── Timer de session ────────────────────────────────────────────────
// Stocké dans VS.session.timer = { startedAt:ms, accumulated:ms, running:bool, label:string }
// [_timerTick → vtt-timer.js]

// ── Combat tracker (overlay haut-gauche sur le canvas) ──────────────
// [_combatTab → vtt-combat-tracker.js]

// ── Refs Firestore ──────────────────────────────────────────────────
// Déplacées dans le module leaf ./vtt-refs.js (importées en haut de fichier) ;
// les sous-modules les importent de là plutôt que circulairement d'ici.
// [refs musique → vtt-music.js]

// ═══════════════════════════════════════════════════════════════════
// DONNÉES EFFECTIVES — fusion token + entité liée
// C'est ici que la sync temps réel prend tout son sens :
// HP/nom/image viennent toujours de la fiche source.
// ═══════════════════════════════════════════════════════════════════

// [Données effectives (_live + helpers token/entité) → vtt-effective.js (importées en haut)]

/**
 * Peut-on contrôler ce token ?
 *   - admin (MJ) → toujours
 *   - propriétaire du token (ownerId) → toujours
 *   - délégué de contrôle (controlDelegates: [uid…]) → permission accordée par le propriétaire
 *
 * Sert à toutes les actions « contrôler le token » : drag, lancement d'attaque/sort,
 * déclenchement de buff en attente, ouverture du menu d'actions, etc.
 */
export function _canControlToken(t, uid = STATE.user?.uid) {
  if (!t || !uid) return false;
  if (STATE.isAdmin) return true;
  return hasTokenControl(t, uid, t.characterId && VS.characters[t.characterId]);
}

/**
 * Résout un UID en nom affichable : ownerPseudo / nom du perso lié → fallback UID court.
 * Centralise la logique pour afficher les délégués, log-author, etc.
 */
export function _resolveUidName(uid) {
  if (!uid) return '?';
  // Cherche le perso lié à cet UID
  const ch = Object.values(VS.characters || {}).find(c => c?.uid === uid);
  if (ch?.ownerPseudo) return ch.ownerPseudo;
  if (ch?.nom)         return ch.nom;
  // Fallback : UID court
  return uid.slice(0, 6) + '…';
}

// ── Ressource PM CANONIQUE d'un perso ────────────────────────────────────────
// La fiche écrit `pmActuel` ; le VTT écrivait `pm` → deux vérités qui divergent
// (PM pleins affichés sur la fiche après plusieurs lancements). Lecture :
// pmActuel (fiche) > pm (legacy VTT) > max. Écriture : LES DEUX champs, pour
// rester cohérent avec les anciennes sessions et tous les consommateurs.
export function _charPmCur(c) { return c?.pmActuel ?? c?.pm ?? calcPMMax(c); }
export function _charPmPatch(v) { return { pm: v, pmActuel: v }; }
/** Réserve de Garde courante (ressource défensive), bornée à ≥ 0. */
export function _charGardeCur(c) { const n = parseInt(c?.garde, 10); return Number.isFinite(n) && n > 0 ? n : 0; }

// ── Ressource de coût d'un sort (PM par défaut, sinon PV / Or / aucune) ──────────
// Un sort peut se payer en PM, PV ou Or (choisi sur la fiche). On route la
// lecture du solde et la dépense vers la bonne ressource du LANCEUR. NPC/monstres
// n'ont pas de costResource → 'pm', comportement inchangé.
function _optCostRes(opt) { return opt?.costRes || 'pm'; }
/** Solde courant d'un perso pour une ressource de coût. */
function _charResCur(c, res) {
  if (res === 'pv') return c?.hp ?? calcPVMax(c);
  if (res === 'or') return calcOr(c);
  if (res === 'garde') return _charGardeCur(c);
  return _charPmCur(c);
}
const _RES_LABEL = { pm: 'PM', pv: 'PV', or: 'Or', garde: 'Garde', none: '' };
/** Dépense `cost` de la ressource `res` sur le perso `cid`. */
async function _spendCharSpellCost(cid, res, cost, tokenId, label) {
  const c = VS.characters[cid];
  if (!c || !(cost > 0) || res === 'none') return;
  if (res === 'or') {
    await useGold(cid, -cost, `Sort : ${label || ''}`.trim(), { charObj: c, allowOverdraft: true, refreshUI: false }).catch(() => {});
    return;
  }
  if (res === 'pv') {
    const cur = c.hp ?? calcPVMax(c);
    const next = Math.max(0, cur - cost);
    c.hp = next;
    _patchEntityTokenShapes('characterId', cid);
    await updateDoc(_chrRef(cid), { hp: next, vttControlTokenId: tokenId }).catch(error => {
      c.hp = cur;
      _patchEntityTokenShapes('characterId', cid);
      throw error;
    });
    return;
  }
  if (res === 'garde') {
    const cur = _charGardeCur(c);
    const next = Math.max(0, cur - cost);
    c.garde = next;
    _patchEntityTokenShapes('characterId', cid);
    await updateDoc(_chrRef(cid), { garde: next, vttControlTokenId: tokenId }).catch(error => {
      c.garde = cur;
      _patchEntityTokenShapes('characterId', cid);
      throw error;
    });
    return;
  }
  const cur = _charPmCur(c);
  const next = Math.max(0, cur - cost);
  Object.assign(c, _charPmPatch(next));
  _patchEntityTokenShapes('characterId', cid);
  await updateDoc(_chrRef(cid), { ..._charPmPatch(next), vttControlTokenId: tokenId }).catch(error => {
    Object.assign(c, _charPmPatch(cur));
    _patchEntityTokenShapes('characterId', cid);
    throw error;
  });
}

// ── Objet consommable requis par un sort (indépendant du coût en ressource) ──
// Un sort édité sur la fiche peut exiger un objet de l'inventaire du lanceur.
// « Obligatoire » bloque le lancement s'il manque ; sinon l'objet est retiré au
// lancement seulement s'il est présent en quantité suffisante. Convention
// inventaire « 1 entrée = 1 unité » → on retire N entrées correspondantes.
function _inventoryUse(c, opt) {
  const plan = actionSupplies(c?.inventaire,opt);
  const meta = opt._itemAction;
  if (meta && !plan.stock.length) {
    plan.error = `${meta.itemNom || 'Objet'} indisponible dans l’inventaire.`;
  } else if (meta && !meta.consommable) {
    const equipped = new Set(resolveEquippedInventoryIndices(c).values());
    if (!plan.stock.some(i => equipped.has(i))) plan.error = `${meta.itemNom || 'Objet'} n’est plus équipé.`;
  }
  if (!plan.error && c && opt.consumable?.required && plan.have < plan.need) {
    plan.error = `${opt.consumable.nom} manquant · ${plan.have}/${plan.need}`;
  }
  return plan;
}

function _spellConsumableCheck(charId, opt) {
  const { error } = _inventoryUse(VS.characters[charId],opt);
  if (!error) return true;
  showNotif(error,'warning');
  return false;
}

// L'objet utilisé et ses ingrédients sont retirés ensemble. Un changement
// d'ordre du sac entre l'ouverture et le jet ne doit pas changer l'objet.
function _spellConsumablePatch(c, opt) {
  if (!c?.id) return;
  const { consume, error } = _inventoryUse(c,opt);
  if (error || !consume.length) return;
  const used = new Set(consume.flatMap(row => row.indices));
  const history = consume.map(({indices}) => makeInventoryHistoryEntry('consume', c.inventaire[indices[0]], indices.length, {
    actorUid: STATE.user?.uid || '',
    actorName: STATE.user?.pseudo || STATE.user?.displayName || STATE.user?.email || '',
    source: 'VTT',
    note: opt.nom || opt.label || '',
  }));
  return {
    patch:{ inventaire:c.inventaire.filter((_,i) => !used.has(i)), ...inventoryHistoryPayload(c,history) },
    label:history.map(row => row.qty > 1 ? `${row.name} ×${row.qty}` : row.name).join(' · '),
  };
}

async function _spellConsumableConsume(charId, opt) {
  const c = charId ? VS.characters[charId] : null;
  const item = _spellConsumablePatch(c, opt);
  if (!item) return;
  const { patch, label } = item;
  const prevInv = c.inventaire, prevHist = c.inventoryHistory;
  Object.assign(c, patch);
  await updateDoc(_chrRef(c.id), patch).catch(error => {
    c.inventaire = prevInv;
    c.inventoryHistory = prevHist;
    throw error;
  });
  showNotif(`Consommé : ${label}`, 'info');
}

function _attackPayer(src) {
  const character = _characterForToken(src);
  const owner = src.summonOwnerId && VS.tokens[src.summonOwnerId]?.data;
  const token = src.summonKind === 'invocation' && src.summonUsesOwnMana ? src : null;
  const charId = token ? null : src.summonOwnerCharId || character?.id || (owner && _characterForToken(owner)?.id);
  const npcId = !charId && src.npcId ? src.npcId : null;
  return { character, charId, npcId, token };
}

function _resolutionCost(src, opt, techniques) {
  const { character, charId, npcId, token } = _attackPayer(src);
  const c = VS.characters[charId] || character;
  const { error, stock, have, need } = _inventoryUse(c,opt);
  if (error) return { error };
  const labels = [];
  for (const [resource,cost] of actionResourceCosts(opt, techniques)) {
    const title = _RES_LABEL[resource] || resource;
    const available = charId && c ? _charResCur(c,resource)
      : resource === 'pv' ? _effectiveTokenHp(src)
      : resource !== 'pm' ? 0
      : token ? _numOr(token.pm,token.pmMax)
      : npcId || src.beastId ? _effectiveTokenPm(src) : 0;
    if (!(available >= cost)) return { error:`${title} : ${available || 0} / ${cost} requis` };
    labels.push(`${title} ${available} → ${available - cost}`);
  }
  if (opt._itemAction?.consommable) labels.push(`Stock ${stock.length} → ${stock.length - 1}`);
  if (need && c) {
    labels.push(have >= need ? `${opt.consumable.nom} ${have} → ${have - need}`
      : `Sans ${opt.consumable.nom} (facultatif)`);
  }
  return { label:labels.join(' · ') };
}

// « Garde » : un coup DIRECT reçu et bloqué par la CA (jet d'attaque < CA, ni
// critique, ni maladresse, ni auto-touche) charge de +1 la réserve défensive du
// PERSONNAGE ciblé, s'il possède la mécanique (gardeMax > 0). Réservé aux persos
// joueurs (t.characterId) — pas les PNJ/créatures. Écriture bornée (1 par blocage).
function _awardGardeOnBlock(td) {
  const cid = td?.characterId; if (!cid) return;
  const c = VS.characters[cid]; if (!c) return;
  const max = calcGardeMax(c); if (max <= 0) return;
  const cur = _charGardeCur(c);
  if (cur >= max) return;
  const next = Math.min(max, cur + 1);
  c.garde = next;
  _patchEntityTokenShapes('characterId', cid);
  updateDoc(_chrRef(cid), { garde: next }).catch(error => {
    c.garde = cur;
    _patchEntityTokenShapes('characterId', cid);
    console.error('[vtt] Garde non enregistrée', error);
  });
  const who = _live(td).displayName ?? c.nom ?? 'Personnage';
  showNotif(`🛡️ ${who} pare le coup : +1 Garde (${next}/${max})`, 'info');
}

// HP écrit sur la fiche source (bidirectionnel)
export async function _setHp(t, newHp, tokenPatch = null) {
  const v = Math.max(0, newHp);
  const live = _live(t);
  const previous = (t.characterId ? VS.characters[t.characterId]?.hp
    : t.npcId ? VS.npcs[t.npcId]?.hp
    : t.hp) ?? live.displayHp;
  const previousTokenPatch = {};
  if (!t.characterId && !t.npcId && tokenPatch) {
    for (const key of Object.keys(tokenPatch)) previousTokenPatch[key] = t[key];
    Object.assign(t, tokenPatch);
  }
  // Token simple (ennemi) : PV et « Inconscient » auto partent dans la MÊME
  // écriture (quota). PNJ / perso : PV sur leur fiche, état synchronisé après.
  const downed = !t.characterId && !t.npcId ? _downedConditionsFor(t, v) : null;
  const conditionsBefore = t.conditions;
  if (downed) t.conditions = downed;
  _showAppliedHpDelta(t, live.displayHp ?? previous, v);
  _patchHpOptimistically(t, v);
  try {
    if (t.characterId) await updateDoc(_chrRef(t.characterId), { hp: v });
    else if (t.npcId)  await updateDoc(_npcRef(t.npcId),       { hp: v });
    else               await updateDoc(_tokRef(t.id),          { hp: v, ...(tokenPatch || {}), ...(downed ? { conditions: downed } : {}) });
  } catch (error) {
    for (const [key, value] of Object.entries(previousTokenPatch)) {
      if (value === undefined) delete t[key];
      else t[key] = value;
    }
    if (downed) t.conditions = conditionsBefore;
    if (previous != null) _patchHpOptimistically(t, previous);
    throw error;
  }
  if (downed) _notifyDowned(t, v);
  else await _syncDownedCondition(t, v);
}

/**
 * Créature du MJ (ennemi / PNJ, pas un perso joueur) tombée à 0 PV → applique
 * automatiquement l'état « Inconscient ». Retiré dès qu'elle remonte au-dessus
 * de 0. L'état auto est marqué (`auto0hp`) pour ne jamais effacer un Inconscient
 * posé manuellement (sort de sommeil, etc.). Écriture séparée et bornée au
 * franchissement du seuil → coût Firestore négligeable, et n'impacte pas la MAJ
 * des PV si les règles la refusent (.catch).
 */
/** Écrit les PM propres d'une invocation sur son token, puis mémorise la valeur
 * dans sa fiche de bibliothèque afin qu'une réinvocation conserve cet état. */
async function _setInvocationPm(td, requestedPm) {
  const next = resolveInvocationManaChange(td, requestedPm);
  if (!next) return null;
  const patch = { pm: next.value, pmCombat: next.value };
  const live = VS.tokens?.[td.id]?.data;
  const target = live || td;
  const previous = { pm: target.pm, pmCombat: target.pmCombat };
  Object.assign(target, patch);
  _patchShape(td.id);
  _refreshDisplayedIdentitySoon(td.id);
  try {
    await updateDoc(_tokRef(td.id), patch);
    void _persistInvocationState(target);
  } catch (error) {
    Object.assign(target, previous);
    _patchShape(td.id);
    _refreshDisplayedIdentitySoon(td.id);
    throw error;
  }
  return next;
}

/** Restaure `amount` PM sur un token (perso / PNJ / créature bestiaire / invocation), capé au
 *  max. Retourne { applied, cur, max } (PM réellement rendus + nouvel état). */
async function _restoreTokenPm(td, amount, { deferWrite = false } = {}) {
  const add = Math.max(0, parseInt(amount) || 0);
  if (td?.summonKind === 'invocation') {
    const state = resolveInvocationManaChange(td, td.pm ?? td.pmMax);
    if (!state) return { applied: 0, cur: 0, max: 0 };
    const cur = state.value;
    const nv = Math.min(state.max, cur + add);
    if (nv !== cur) {
      const write = _setInvocationPm(td, nv);
      if (deferWrite) return { applied: Math.max(0, nv - cur), cur: nv, max: state.max, write };
      try {
        await write;
      } catch (err) {
        console.error('[vtt] régénération des PM de l’invocation refusée', err);
        return { applied: 0, cur, max: state.max };
      }
    }
    return { applied: Math.max(0, nv - cur), cur: nv, max: state.max };
  }
  if (td?.characterId) {
    const c = VS.characters[td.characterId];
    if (!c) return { applied: 0, cur: 0, max: 0 };
    const max = calcPMMax(c), cur = Math.max(0, _charPmCur(c));
    const nv = Math.min(max, cur + add);
    if (nv !== cur) {
      Object.assign(c, _charPmPatch(nv));
      _patchEntityTokenShapes('characterId', td.characterId);
      // La fiche n'appartient pas nécessairement au joueur qui agit : un token
      // peut lui avoir été délégué. Le token cible sert de preuve bornée aux
      // règles Firestore, comme lors d'une dépense ou d'une saisie manuelle.
      const write = updateDoc(_chrRef(td.characterId), {
        ..._charPmPatch(nv),
        vttControlTokenId: td.id,
      }).catch(error => {
        Object.assign(c, _charPmPatch(cur));
        _patchEntityTokenShapes('characterId', td.characterId);
        console.error('[vtt] régénération PM personnage', error);
        throw error;
      });
      if (deferWrite) return { applied: Math.max(0, nv - cur), cur: nv, max, write };
      await write;
    }
    return { applied: Math.max(0, nv - cur), cur: nv, max };
  }
  if (td?.npcId) {
    const n = VS.npcs[td.npcId];
    const max = _numOr(n?.pmMax, _numOr(n?.pm, 0));
    const cur = Math.max(0, _numOr(n?.pmCurrent, max));
    const nv = Math.min(max, cur + add);
    if (nv !== cur) {
      n.pmCurrent = nv;
      _patchEntityTokenShapes('npcId', td.npcId);
      const write = updateDoc(_npcRef(td.npcId), { pmCurrent: nv }).catch(error => {
        n.pmCurrent = cur;
        _patchEntityTokenShapes('npcId', td.npcId);
        console.error('[vtt] régénération PM PNJ', error);
      });
      if (deferWrite) return { applied: Math.max(0, nv - cur), cur: nv, max, write };
      await write;
    }
    return { applied: Math.max(0, nv - cur), cur: nv, max };
  }
  const max = _numOr(VS.bestiary[td?.beastId]?.pmMax, 0);
  if (max <= 0) return { applied: 0, cur: 0, max: 0 };
  const cur = Math.max(0, td?.pm != null ? td.pm : max);
  const nv = Math.min(max, cur + add);
  if (nv !== cur) {
    const previousCombat = td.pmCombat;
    Object.assign(td, { pm: nv, pmCombat: nv });
    _patchShape(td.id);
    const write = updateDoc(_tokRef(td.id), { pm: nv, pmCombat: nv }).catch(error => {
      Object.assign(td, { pm: cur, pmCombat: previousCombat });
      _patchShape(td.id);
      console.error('[vtt] régénération PM créature', error);
    });
    if (deferWrite) return { applied: Math.max(0, nv - cur), cur: nv, max, write };
    await write;
  }
  return { applied: Math.max(0, nv - cur), cur: nv, max };
}

// États après un changement de PV d'une créature (pas un perso joueur) :
// « Inconscient » auto à 0 PV, retiré au-dessus. null = rien à changer.
// Calcul séparé de l'écriture : un token simple écrit PV + état en une fois.
function _downedConditionsFor(t, hp) {
  if (!t || t.type === 'player') return null;
  const conds = t.conditions || [];
  if (hp <= 0) {
    if (conds.some(c => c.id === 'unconscious')) return null; // déjà inconscient (manuel ou auto)
    return [...conds, {
      id: 'unconscious', appliedAt: Date.now(), appliedBy: 'auto', auto0hp: true,
      source: 'PV à 0', saveDC: null, saveStat: null, expiresAtRound: null,
    }];
  }
  if (conds.some(c => c.id === 'unconscious' && c.auto0hp)) {
    return conds.filter(c => !(c.id === 'unconscious' && c.auto0hp));
  }
  return null;
}

function _notifyDowned(t, hp) {
  if (hp > 0) return;
  const name = _live(t).displayName ?? t.name;
  showNotif(`😵 ${name} tombe inconscient (0 PV)`, 'info');
}

async function _syncDownedCondition(t, hp) {
  const newConds = _downedConditionsFor(t, hp);
  if (!newConds) return;
  t.conditions = newConds;
  await updateDoc(_tokRef(t.id), { conditions: newConds }).catch(() => {});
  _notifyDowned(t, hp);
}

/**
 * Déclenche un JS Sa de concentration auto sur tous les buffs canalisés du token
 * qui vient de subir des dégâts. À appeler depuis tout point qui inflige des dégâts
 * hors `_vttRollAttack` (édition manuelle, DoT, environnement…).
 * Retourne un tableau de notes pour log/notif.
 */
function _hasActiveConcentration(td, round = effectRound(VS.session?.combat)) {
  if (!td) return false;
  if ((td.buffs || []).some(b => b?.canalisePersistant && b?.concentrationDD != null)) return true;
  return (td.conditions || []).some(c => {
    if (!effectIsActive(c, round)) return false;
    return !!c.concentrationSpell || !!CONDITION_BY_ID[c.id]?.effects?.concentrationCheck;
  });
}

export async function _vttTriggerConcentrationSave(td, damageAmount, nextHp = null, opts = {}) {
  if (!td || damageAmount <= 0) return [];
  let liveTd = VS.tokens?.[td.id]?.data || td;
  const round = effectRound(VS.session?.combat);
  const isActiveConcentrationCondition = c => {
    if (!effectIsActive(c, round)) return false;
    return !!c.concentrationSpell || !!CONDITION_BY_ID[c.id]?.effects?.concentrationCheck;
  };
  // Cas ultra-majoritaire : aucune concentration. Éviter une lecture Firestore
  // par cible, particulièrement coûteuse et visible sur les AoE 3×3.
  if (!_hasActiveConcentration(liveTd, round)) return [];
  const freshSnap = td.id ? await getDoc(_tokRef(td.id)).catch(() => null) : null;
  if (freshSnap?.exists?.()) {
    liveTd = { ...liveTd, ...freshSnap.data(), id: td.id };
  }
  const buffs = (liveTd.buffs || []).filter(b => b?.canalisePersistant && b?.concentrationDD != null);
  const activeConditions = (liveTd.conditions || []).filter(isActiveConcentrationCondition);
  if (!buffs.length && !activeConditions.length) return [];
  const sagMod = _tokenStatMod(liveTd, 'sagesse');
  const tgtName = _live(liveTd).displayName ?? liveTd.name;
  const notes = [];
  const deferredLogs = [];
  const graceBuffs = [];
  const baseRound = Math.max(1, round);
  const graceExpiresAtRound = baseRound + 2 - 1;
  const forcedBreak = nextHp != null && nextHp <= 0;
  const logConcentration = async ({ cond, lib, roll = null, total = null, dd = null, passed = false, forced = false }) => {
    const label = cond?.sortLabel || cond?.source || lib?.label || 'Concentration';
    const payload = {
      type: 'concentration-save',
      statsExcluded: !!opts.statsExcluded,
      authorId: STATE.user?.uid || null,
      authorName: STATE.profile?.pseudo || STATE.profile?.prenom || 'MJ',
      tokenName: tgtName,
      characterImage: _live(liveTd).displayImage || null,
      ..._vttLogTargetFields(liveTd),
      sortLabel: label,
      conditionLabel: lib?.label || 'Concentré',
      statLabel: 'Sa',
      mod: sagMod,
      d20: roll,
      total,
      dd,
      passed,
      forcedBreak: forced,
      newHp: nextHp,
      createdAt: serverTimestamp(),
    };
    if (opts.deferLog) deferredLogs.push(payload);
    else await _publishCombatLog(payload);
  };
  for (const cb of buffs) {
    const dd = cb.concentrationDD;
    const roll = Math.floor(Math.random() * 20) + 1;
    const tot = roll + sagMod;
    const success = roll === 20 || (roll !== 1 && tot >= dd);
    const rollStr = `JS Sa ${roll}${sagMod>=0?'+':''}${sagMod}=${tot} vs DD${dd}`;
    if (success) {
      notes.push(`🧠 ${rollStr} · ${cb.sortLabel} tenu (${tgtName})`);
    } else {
      notes.push(`💢 ${rollStr} ÉCHEC · ${cb.sortLabel} rompu sur ${tgtName} · persiste encore 2 tours`);
      graceBuffs.push(cb);
      // Les summons canalisés liés perdent la concentration, mais restent 2 tours.
      const summonsToExpire = Object.values(VS.tokens).filter(e =>
        e?.data?.summonOwnerId === (cb.casterId || td.id) && e?.data?.summonCanalise
      );
      for (const s of summonsToExpire) {
        await updateDoc(_tokRef(s.data.id), {
          summonCanalise: false,
          summonExpiresAtRound: graceExpiresAtRound,
        }).catch(() => {});
      }
    }
  }

  const removedConditions = [];
  for (const cond of activeConditions) {
    const lib = CONDITION_BY_ID[cond.id];
    if (forcedBreak && cond?.concentrationSpell) {
      await logConcentration({ cond, lib, passed: false, forced: true });
      removedConditions.push(cond);
      continue;
    }
    const dd = cond.saveDC || lib?.defaultDC || 11;
    const roll = Math.floor(Math.random() * 20) + 1;
    const tot = roll + sagMod;
    const success = roll === 20 || (roll !== 1 && tot >= dd);
    if (success) {
      await logConcentration({ cond, lib, roll, total: tot, dd, passed: true });
    } else {
      await logConcentration({ cond, lib, roll, total: tot, dd, passed: false });
      removedConditions.push(cond);
    }
  }

  // Buffs en sursis et conditions rompues : UNE écriture sur la cible (elle
  // est relue par chaque client), puis la cascade des effets liés.
  const concentrationPatch = {};
  if (graceBuffs.length) {
    concentrationPatch.buffs = (liveTd.buffs || []).map(b => {
      if (!graceBuffs.includes(b)) return b;
      const { canalisePersistant, concentrationDD, ...rest } = b;
      return {
        ...rest,
        totalDuration: 2,
        startRound: baseRound,
        expiresAtRound: graceExpiresAtRound,
        concentrationGrace: true,
      };
    });
  }
  if (removedConditions.length) {
    concentrationPatch.conditions = (liveTd.conditions || []).filter(c => !removedConditions.includes(c));
  }
  if (Object.keys(concentrationPatch).length) {
    await updateDoc(_tokRef(liveTd.id), concentrationPatch).catch(() => {});
  }
  if (removedConditions.length) {
    for (const cond of removedConditions) {
      if (cond?.concentrationSpell) {
        await _vttBreakConcentrationEffects(liveTd.id, cond);
      }
    }
  }
  notes.concentrationLogs = deferredLogs;
  return notes;
}

// ═══════════════════════════════════════════════════════════════════
// AUTO-SYNC TOKENS — crée les tokens manquants pour persos et PNJ
// ═══════════════════════════════════════════════════════════════════
// [_charsReady/_npcsReady/_toksReady → vtt-autosync.js]

// [Auto-sync des tokens (création/réserve) → vtt-autosync.js (importé en haut)]
// ═══════════════════════════════════════════════════════════════════
// KONVA — chargement dynamique CDN
// ═══════════════════════════════════════════════════════════════════
// [_loadKonva → vtt-render.js (importé en haut)]

// ═══════════════════════════════════════════════════════════════════
// NETTOYAGE
// ═══════════════════════════════════════════════════════════════════
// ── Abonnements Firestore différés (économie de quota, sans écran bloquant) ──
// Les listeners temps réel ne démarrent qu'à la 1re interaction (souris, clic,
// clavier, molette, tactile) OU après un repli de 2,5 s. Un joueur qui ouvre la
// table et repart sans rien toucher ne déclenche AUCUN read. La table est déjà
// affichée pendant ce temps : les données (tokens, map…) apparaissent dès
// l'armement. Annulé par _cleanup si on quitte avant.
let _vttListenersArmed = false;
let _vttArmTimer = null;
let _vttArmDetach = null;
let _vttPageActive = false;
let _tableRevision = 0;
function _vttArmListeners() {
  if (_vttListenersArmed) return;
  _vttListenersArmed = true;
  if (_vttArmTimer) { clearTimeout(_vttArmTimer); _vttArmTimer = null; }
  if (_vttArmDetach) { _vttArmDetach(); _vttArmDetach = null; }
  _initListeners();
  // Colonne de présence : purement visuelle chez le joueur (pausable) ; le MJ la
  // garde pour le repos court automatique.
  _watchVttStream(() => { _startPresence(() => _onlinePlayers?.schedule()); return _resetPresence; }, { pausable: !STATE.isAdmin });
}
function _vttScheduleListeners(host) {
  _vttListenersArmed = false;
  if (_vttArmTimer) clearTimeout(_vttArmTimer);
  if (_vttArmDetach) _vttArmDetach();
  const arm = () => _vttArmListeners();
  const evts = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'];
  evts.forEach(e => host.addEventListener(e, arm, { once: true, passive: true }));
  _vttArmDetach = () => evts.forEach(e => host.removeEventListener(e, arm));
  _vttArmTimer = setTimeout(_vttArmListeners, 2500);
}
function _vttCancelListenerSchedule() {
  if (_vttArmTimer) { clearTimeout(_vttArmTimer); _vttArmTimer = null; }
  if (_vttArmDetach) { _vttArmDetach(); _vttArmDetach = null; }
  _vttListenersArmed = false;
}

function _cleanup() {
  _resetKeyboardMovement({ persist:true });
  void _flushVitalBursts();   // rafale ±PV/PM en attente : l'écrire avant de quitter
  disposeSceneNav();
  _vttFinderClose(false);
  clearMapReactions();
  resetSceneEmotes();
  _vttPageActive = false;
  disposeTurnClock();
  ++_tableRevision;
  _closeDicePanel();
  _vttCancelListenerSchedule();
  void _msFlushNoteDrafts();  // note de la mini-fiche en cours de saisie, idem
  _clearHL();                 // retire aussi légende/pastille DOM avant destruction du stage
  VS.unsubs.forEach(u => u?.());
  VS.unsubs = []; VS.stage?.destroy(); VS.stage = null; VS.layers = {};
  _clearDragRoute();
  cancelAnimationFrame(_captionFrame); _captionFrame = 0;
  _hideTokenTooltip();
  _tokenTooltip?.remove(); _tokenTooltip=null;
  _resizeObs?.disconnect(); _resizeObs = null;
  _resetPresence();
  _timerStopTick();
  fogDispose();
  closeBandPanel();
  _vttRemoveChatPeek();
  _slideUnread = 0;
  _slideOpen = false;
  if (VS.mapLibUnsub) { VS.mapLibUnsub(); VS.mapLibUnsub = null; }
  VS.mapLib = { folders: [], images: [] }; _resetMapLib();
  _mapLibCleanupWrite = null;
  _resetLootState();
  // Remontage de la table (retour d'onglet) : on garde la lecture musicale en
  // cours pour éviter la coupure — _syncMusicPlayback la reconnaît sans restart.
  _resetMusicState(true);
  _mtClear(true);
  _selfClear();
  _atkCtx = null;
  _invPickState = null;
  _actModalReturn = null;
  _mtBroadcasting = false;
  VS.presence = {}; VS.miniUid = null; VS.miniCharId = null;
  VS.tokens = {}; VS.pages = {}; VS.characters = {}; VS.npcs = {}; VS.bestiary = {}; VS.bstTracker = {};
  _bstTrackerLoaded = false;
  VS.combatHpEstimates.clear();
  _vttResetCombatHpLog();
  setActiveStatsSession(null);
  _bestiaryLoads.clear();
  _bestiaryCatalogLoaded = false;
  _bestiaryCatalogPromise = null;
  _spellMatrices = null;
  CONDITION_LIBRARY = CONDITION_DEFAULT_LIBRARY.map(c => ({ ...c, effects: { ...c.effects } }));
  _rebuildConditionIndex();
  VS.session = {}; VS.activePage = null; VS.selected = null; _attackSrc = null;
  _turnEpochApplied = null;
  _clearAim(); _hideActBar();
  _moveHL = []; _renderedReactions.clear(); _signalLast = 0;
  VS.selectedMulti.clear(); _multiDragOrigin = null; _pinching = false;
  _cancelInkGesture(); _drawHistory.clear();
  _annotations = {}; _skipAnnotRebuild.clear();
  _polyPts = []; _polyLive = null; _polyActive = false;
  _selectedAnnotId = null; _selectedAnnotIds.clear(); _annotTransformer = null;
  _annotMovePassthrough = false;
  _annotGroupDragOrigins = null;
  _marqueeActive = false; _marqueeOrigin = null; _marqueeLastWp = null;
  _marqueeShape = null; _suppressNextClick = false; _tapStart = null;
  _cancelPingHold();
  _resetRuler();  // réinitialise aussi l'état de diffusion MJ (cf. vtt-ruler.js)
  _resetAutoSync();
  clearTimeout(_delegationTimer); _delegationTimer = null;
  _delegationSyncAttempts.clear();
  _resetTraySearch();
  _regiePlacement = null;
  VS.imgTr = null; VS.imgTrFg = null; VS.selImg = null; VS.mapMode = false; VS.mapFocus = null;
  _hideCtxMenu();
  document.removeEventListener('keydown', _keyHandler, true);
  const mc = document.getElementById('main-content');
  if (mc) { mc.style.overflow = ''; mc.style.height = ''; mc.style.paddingBottom = ''; }
}

// Le module VTT reste en cache après la première visite. Ses listeners propres
// doivent cependant vivre uniquement tant que la table est affichée, et être
// coupés avant que l'authentification ne disparaisse lors d'une déconnexion.
document.addEventListener('app:page-changed', event => {
  if (_vttPageActive && event.detail?.page !== 'vtt') _cleanup();
});
document.addEventListener('app:session-releasing', () => {
  if (_vttPageActive) _cleanup();
});

// ═══════════════════════════════════════════════════════════════════
// CANVAS
function _mountCameraBar(container) {
  const bar = document.createElement('div');
  bar.className = 'vtt-camera';
  bar.setAttribute('role','group');
  bar.setAttribute('aria-label','Caméra locale');
  const button = (cmd,label,content,attrs='') => `<button type="button" data-camera="${cmd}" title="${label}" aria-label="${label}" ${attrs}>${content}</button>`;
  bar.innerHTML = button('out','Dézoomer',vttSessionDockIcon('minus'))
    + button('actual','Taille réelle (100 %)', '100 %')
    + button('in','Zoomer',vttSessionDockIcon('plus'))
    + button('fit','Voir toute la scène (0)','<svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-map"/></svg><span>Tout voir</span>')
    + button('center','Recentrer sur mon personnage (X)',_vttToolIcon('center'))
    + button('grid','Afficher la grille (G)','<svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-layers"/></svg>','aria-pressed="true"');
  bar.addEventListener('click',event => {
    const cmd = event.target.closest('button')?.dataset.camera;
    if (cmd === 'fit') _camera?.fit();
    if (cmd === 'actual') _camera?.step(0,1);
    if (cmd === 'center') _vttCenterOnMyToken();
    if (cmd === 'grid') _toggleLocalGrid();
    if (cmd === 'in' || cmd === 'out') _camera?.step(cmd === 'in' ? 2 : -2);
  });
  const dock = document.getElementById('vtt-play-dock');
  if (dock) dock.prepend(bar);
  else container.appendChild(bar);
  return bar;
}
function _toggleLocalGrid() {
  const bar = document.querySelector('#vtt-root [data-camera="grid"]');
  if (!bar) return;
  const show = bar.getAttribute('aria-pressed') !== 'true';
  bar.setAttribute('aria-pressed',String(show));
  VS.layers.grid?.findOne('.vtt-base-grid')?.visible(show);
  VS.layers.grid?.batchDraw();
}

function _initCanvas(container) {
  const K = window.Konva;
  K.dragButtons = [0, 2]; // Drag autorisé au clic gauche et droit (tokens/images/annotations).
  VS.stage = new K.Stage({ container, width: container.clientWidth, height: container.clientHeight });
  // Le calque d'effets DOM (sceaux/impacts) suit pan + zoom du stage.
  VS.stage.on('xChange yChange scaleXChange scaleYChange', _syncSigilLayer);
  VS.stage.on('scaleXChange', _applyTokenDetailLevel);
  VS.stage.on('xChange widthChange heightChange', _rangeLegendLayout);
  VS.stage.on('xChange yChange scaleXChange scaleYChange', () => {
    if (_tipPending || _tokenTooltip?.dataset.tokenId) _hideTokenTooltip();
    _syncPartyPreview();
    if (!_rangeState?.pill) return;
    _rangeState.overOrigin = false;
    _rangeHoverKey = null; _rangeTouchPreviewKey = null;
    _rangeRemovePreview();
  });
  // Drag & drop : poser une créature du bestiaire / un token de la réserve à la case voulue.
  wireTrayDrop(container, {
    dimensions:_tokenDims, placeToken:_vttPlace, placeBeast:_vttPlaceFromBestiary, placeImage:_vttLibPlace, holdTray,
  });
  // Konva recommande max 3-5 layers. On consolide bg+map dans `backLayer` et
  // fog+walls+mapFg+ping dans `frontLayer` via des Konva.Group. L'ordre interne
  // préserve le z-order, et chaque "VS.layers.X" garde son API usuelle.
  // batchDraw() est forwardé vers le layer parent.
  // MJ : ordre historique inchangé. Joueur : le fog recouvre aussi les
  // structures et le premier plan pour ne révéler aucun élément hors LOS.
  // Le Stage ne contient ainsi que 5 vrais layers Konva.
  const backLayer  = new K.Layer();
  const frontLayer = new K.Layer();
  const _asLayer = (group, parentLayer) => {
    group.batchDraw = () => (group.getLayer() || parentLayer).batchDraw();
    return group;
  };
  VS.layers.bg    = _asLayer(new K.Group({ listening: false }), backLayer);
  VS.layers.map   = _asLayer(new K.Group({ listening: false }), backLayer);
  VS.layers.grid  = new K.Layer({ listening: true });
  VS.layers.draw  = new K.Layer();                     // annotations (entre grille et tokens)
  VS.layers.walls = _asLayer(new K.Group({ listening: true }), frontLayer);  // murs/portes/fenêtres/lumières
  VS.layers.token = new K.Layer();
  VS.layers.fog   = _asLayer(new K.Group({ listening: false }), frontLayer); // masque de brouillard
  VS.layers.mapFg = _asLayer(new K.Group({ listening: false }), frontLayer);
  VS.layers.ping  = _asLayer(new K.Group({ listening: false }), frontLayer);
  // Aides de placement (lumière posée…) : au-dessus du brouillard et des décors,
  // sinon les cases à choisir disparaissent justement dans les zones sombres.
  VS.layers.overlay = _asLayer(new K.Group({ listening: true }), frontLayer);
  backLayer.add(VS.layers.bg, VS.layers.map);
  if (STATE.isAdmin) {
    frontLayer.add(VS.layers.fog, VS.layers.walls, VS.layers.mapFg, VS.layers.ping, VS.layers.overlay);
  } else {
    frontLayer.add(VS.layers.walls, VS.layers.mapFg, VS.layers.fog, VS.layers.ping, VS.layers.overlay);
  }
  VS.stage.add(backLayer, VS.layers.grid, VS.layers.draw, VS.layers.token, frontLayer);
  fogInit(VS.stage, VS.layers, CELL, _syncPlayerSight, _mapPress);
  fogSetPgRef(id => _pgRef(id));
  fogSetSpellLightProvider(_vttSpellLights);

  // Transformers pour redimensionner les images (MJ uniquement)
  if (STATE.isAdmin) {
    const trCfg = {
      rotateEnabled: false, keepRatio: false,
      borderStroke: '#4f8cff', borderStrokeWidth: 2,
      anchorStroke: '#4f8cff', anchorFill: '#fff',
      anchorSize: 10, anchorCornerRadius: 3,
    };
    VS.imgTr   = new K.Transformer(trCfg); VS.layers.map.add(VS.imgTr);
    VS.imgTrFg = new K.Transformer(trCfg); VS.layers.mapFg.add(VS.imgTrFg);
  }

  // Transformer annotations — disponible pour tous (chaque joueur interagit avec ses propres dessins)
  _annotTransformer = new K.Transformer({
    rotateEnabled: true, keepRatio: false,
    borderStroke: '#ffe600', borderStrokeWidth: 2, borderDash: [4, 3],
    anchorStroke: '#ffe600', anchorStrokeWidth: 2,
    anchorFill: '#101827', anchorSize: 20, anchorCornerRadius: 6,
    rotateAnchorOffset: 34, padding: 7,
    rotationSnaps: [0, 45, 90, 135, 180, 225, 270, 315], rotationSnapTolerance: 8,
  });
  VS.layers.draw.add(_annotTransformer);
  _syncAnnotTransformerHandles();

  // Listener natif window : règle + marquee (bypass Konva, garanti même hors drag)
  const _nativeMoveHandler = e => {
    if (!VS.stage || (VS.tool !== 'ruler' && !_marqueeOrigin)) return;
    const rect = container.getBoundingClientRect();
    const inCanvas = e.clientX >= rect.left && e.clientX <= rect.right &&
                     e.clientY >= rect.top  && e.clientY <= rect.bottom;
    const wp = inCanvas
      ? _stageToWorld({ x: e.clientX - rect.left, y: e.clientY - rect.top })
      : null;

    // Règle (free-hover, reste dans le canvas)
    if (wp && VS.tool === 'ruler' && rulerActive()) { _updateRuler(wp); _vttRefreshRulerMeasure(); }
    else if (!wp) _hideRulerHover();

    // Marquee : suivi pendant le drag (peut sortir légèrement du canvas)
    if (VS.tool === 'select' && _marqueeOrigin) {
      const trackWp = wp ?? _marqueeLastWp; // utiliser la dernière pos connue si hors canvas
      if (!trackWp) return;
      if (!_marqueeActive) {
        const dx = trackWp.x - _marqueeOrigin.x, dy = trackWp.y - _marqueeOrigin.y;
        if (Math.hypot(dx, dy) > 8) {
          _marqueeActive = true;
          _cancelPingHold();
          _clearMultiSelect();
          _deselectAnnot();
          const K = window.Konva;
          _marqueeShape = new K.Rect({
            x: _marqueeOrigin.x, y: _marqueeOrigin.y, width: 0, height: 0,
            stroke: '#4f8cff', strokeWidth: 1.5, fill: 'rgba(79,140,255,0.1)',
            dash: [6, 3], listening: false, name: 'marquee',
          });
          VS.layers.ping.add(_marqueeShape);
        }
      }
      if (_marqueeActive && wp) {
        _marqueeLastWp = wp;
        const x = Math.min(_marqueeOrigin.x, wp.x), y = Math.min(_marqueeOrigin.y, wp.y);
        _marqueeShape?.setAttrs({ x, y,
          width:  Math.abs(wp.x - _marqueeOrigin.x),
          height: Math.abs(wp.y - _marqueeOrigin.y) });
        VS.layers.ping?.batchDraw();
      }
    }
  };
  window.addEventListener('mousemove', _nativeMoveHandler);
  VS.unsubs.push(() => window.removeEventListener('mousemove', _nativeMoveHandler));

  const controls = _mountCameraBar(container);
  _camera = createTableCamera(VS.stage, {
    cell:CELL, minScale:MIN_SCALE, maxScale:MAX_SCALE, syncHandles:_syncAnnotTransformerHandles,
    scaleLabel:controls.querySelector('[data-camera="actual"]'),
  });
  VS.unsubs.push(() => { _camera?.destroy(); _camera = null; });
  _signalLayer = createSignalLayer(VS.stage, (x, y) => _camera?.center(x, y, VS.stage.scaleX()));
  _signalTarget = createSignalTarget(container, p => {
    if (VS.tool !== 'signal') return;
    _emitPing(_stageToWorld(p), _signalKind);
    _closeTableTools();
  }, _closeTableTools);
  const endOutside = () => {
    if (_erasing) _finishErase();
    if (_drawing) _endDraw();
  };
  window.addEventListener('mouseup', endOutside);
  window.addEventListener('blur', _cancelInkGesture);
  window.addEventListener('blur', _cancelPingHold);
  container.addEventListener('pointerleave', _cancelPingHold);
  container.addEventListener('pointerleave', _hidePlacementPreview);
  VS.unsubs.push(() => {
    window.removeEventListener('mouseup', endOutside);
    window.removeEventListener('blur', _cancelInkGesture);
    window.removeEventListener('blur', _cancelPingHold);
    container.removeEventListener('pointerleave', _cancelPingHold);
    container.removeEventListener('pointerleave', _hidePlacementPreview);
    cancelTableWheel();
    _signalLayer?.destroy();
    _signalLayer = null;
    _signalTarget?.remove();
    _signalTarget = null;
  });

  let _pan = false, _po = null, _rightStageDown = null;

  VS.unsubs.push(bindTablePan(VS.stage, {
    canHoldSpace:(target, mouseButton) => !_vttIsTypingTarget(target) &&
      (mouseButton || !target?.closest?.('button,a,[role=button],summary')) &&
      !document.querySelector('#modal-overlay.show,#vtt-finder,#vtt-band-panel'),
    spaceAction: _prepareFinishTurn,
    onChange:active => {
      _middlePanActive = active;
      if (active) {
        _cancelPingHold();
        _pan = false;
        _po = null;
        _cancelRangeHover();
        _rangeRemovePreview();
        _rangeHoverKey = null;
      }
    },
  }));

  VS.stage.on('mousedown', e => {
    _pinching = false;
    if (fogIsEditMode()) return; // éditeur de murs gère ses propres events
    _cancelPingHold();
    _suppressNextClick = false;
    if (e.evt.button===2) {
      e.evt.preventDefault();
      // Règle : clic droit = annulation immédiate (en cours ou figée), sans changer d'outil.
      if (VS.tool === 'ruler' && rulerBusy()) {
        _clearRuler();
        _vttRefreshRulerMeasure();
        _rightStageDown = null;
        return;
      }
      // Pan caméra au clic droit UNIQUEMENT sur stage vide.
      // Sur un token/image/annotation, on laisse Konva gérer le drag (K.dragButtons=[0,2]).
      if (e.target === VS.stage) {
        _pan = true; _po = { x:e.evt.clientX-VS.stage.x(), y:e.evt.clientY-VS.stage.y() };
        _rightStageDown = { x:e.evt.clientX, y:e.evt.clientY };
      }
    }
    if (e.evt.button===0) {
      const rect0 = VS.stage.container().getBoundingClientRect();
      const np = { x: e.evt.clientX - rect0.left, y: e.evt.clientY - rect0.top };
      // Règle : 1er clic = départ, 2e clic = fin (pas besoin de maintenir)
      if (_regiePlacement) return;
      if (VS.tool === 'ruler') {
        _measurePoint(_stageToWorld(np));
        return;
      }
      // Dessin : cliquer-glisser. Gomme : supprime au survol pressé.
      if (VS.tool === 'draw') {
        if (_drawShape === 'eraser') { _erasing = true; _eraseAtPointer(); return; }
        if (_drawShape === 'poly') { _polyClick(_stageToWorld(np), e.evt.shiftKey); return; }
        _startDraw(_stageToWorld(np));
        return;
      }
      // Clic normal → ping (+ départ marquee en mode select)
      if (e.target === VS.stage || e.target.hasName?.('vtt-range-hit')) {
        if (VS.tool === 'select' && e.target === VS.stage) _marqueeOrigin = _stageToWorld(np);
        _holdPing(np);
      }
    }
  });
  VS.stage.on('mousemove', e => {
    if (_pan && _po) {
      if (!(e.evt.buttons & 2)) { _pan = false; _po = null; }
      else { VS.stage.position({ x:e.evt.clientX-_po.x, y:e.evt.clientY-_po.y }); return; }
    }
    if (!_regiePlacement && !_pingTimer && !_zoneCtx && VS.tool !== 'ruler' && VS.tool !== 'draw') return;
    // Coordonnées canvas-relatives à partir de l'événement natif (plus fiable que getPointerPosition)
    const rect = VS.stage.container().getBoundingClientRect();
    const stagePtr = { x: e.evt.clientX - rect.left, y: e.evt.clientY - rect.top };
    if (_regiePlacement) _vttMoveRegiePlacementGhost(stagePtr);
    if (_pingTimer && _pingOrigin) {
      const dx = stagePtr.x - _pingOrigin.x, dy = stagePtr.y - _pingOrigin.y;
      if (dx*dx + dy*dy > 64) _cancelPingHold();
    }
    const wp = _stageToWorld(stagePtr);
    // La règle active est déjà suivie par _nativeMoveHandler, y compris au
    // bord de la carte. Ne pas recalculer la même mesure une seconde fois.
    if (VS.tool === 'ruler' && !rulerActive()) _showRulerHover(wp);
    if (VS.tool === 'draw'  && _drawShape === 'eraser' && _erasing && !_pan) _eraseAtPointer();
    else if (VS.tool === 'draw' && _drawShape === 'poly' && _polyActive && !_pan) _polyHover(wp, e.evt.shiftKey);
    else if (VS.tool === 'draw' && _drawing && !_pan) _updateDraw(wp, e.evt.shiftKey);
    if (_zoneCtx) _zoneUpdatePreview(wp);
  });
  VS.stage.on('mouseup', () => {
    _pan = false;
    _po = null;
    if (_erasing) _finishErase();
    _cancelPingHold();
    if (_marqueeActive) { _endMarquee(); _suppressNextClick = true; }
    _marqueeOrigin = null;
    if (VS.tool === 'draw' && _drawing) _endDraw();
  });
  VS.stage.on('contextmenu', e => {
    e.evt.preventDefault();
    if (_regiePlacement) { _vttCancelRegiePlacement(); return; }
    if (e.target !== VS.stage) return;
    if (VS.tool === 'ruler') return; // clic droit en mode règle = annulation, pas de désélection
    const moved = _rightStageDown
      ? Math.hypot(e.evt.clientX - _rightStageDown.x, e.evt.clientY - _rightStageDown.y) > 6
      : false;
    _rightStageDown = null;
    if (moved) return;                 // clic droit glissé = pan caméra
    if (_polyActive) { _polyUndoPoint(); return; } // polygone en cours → retirer le dernier sommet
    _deselect(); _deselectAnnot();
  });
  VS.stage.on('click tap', e => {
    if (!_mapPress(e)) return;
    if (VS.tool === 'draw' && e.type === 'tap' && _drawShape === 'poly') {
      _polyClick(_mapWorldPoint(e));
      return;
    }
    if (VS.tool === 'ruler') {
      if (e.type === 'tap') _measurePoint(_mapWorldPoint(e));
      return;
    }
    if (e.target !== VS.stage) return;
    if (_suppressNextClick) { _suppressNextClick = false; return; }
    if (_regiePlacement) {
      const world = _mapWorldPoint(e);
      void _vttCommitRegiePlacement({ col:Math.floor(world.x / CELL), row:Math.floor(world.y / CELL) });
      return;
    }
    if (_selfCtx) return;
    if (_zoneCtx) { _zoneClickAction(_mapWorldPoint(e)); return; }
    _deselect(); _deselectAnnot();
  });

  // ── Pan tactile : un doigt glissé sur le stage VIDE déplace la caméra ──
  //    Sur desktop le pan se fait au clic droit / molette ; le tactile n'a
  //    aucun de ces boutons → sans ça, impossible de se déplacer sur mobile.
  //    Toucher un token/image laisse Konva gérer le drag (e.target ≠ stage).
  let _touchPanOff = null, _touchPinch = null;
  const _touchPair = touches => {
    if (!touches || touches.length < 2) return null;
    const rect = VS.stage.container().getBoundingClientRect();
    const a = touches[0], b = touches[1];
    return {
      center: {
        x: (a.clientX + b.clientX) / 2 - rect.left,
        y: (a.clientY + b.clientY) / 2 - rect.top,
      },
      distance: Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY),
    };
  };
  const _stopTouchDrag = target => {
    window.Konva?.DD?.node?.stopDrag?.();
    let node = target;
    while (node && node !== VS.stage) {
      if (node.isDragging?.()) { node.stopDrag(); break; }
      node = node.getParent?.();
    }
  };
  VS.stage.on('touchstart', e => {
    _cancelPingHold();
    const touches = e.evt.touches;
    _tapStart = touches?.length === 1 ? { x:touches[0].clientX, y:touches[0].clientY } : null;
    _pinching = touches?.length >= 2;
    if (_pinching) {
      if (_drawing || _erasing) _cancelInkGesture();
      e.evt.preventDefault();
      _stopTouchDrag(e.target);
      const pair = _touchPair(touches);
      _touchPanOff = null;
      _touchPinch = pair ? {
        startScale: VS.stage.scaleX(),
        startPosition: { ...VS.stage.position() },
        startCenter: pair.center,
        startDistance: pair.distance,
      } : null;
      return;
    }
    _touchPinch = null;
    if (VS.tool === 'draw') {
      _touchPanOff = null;
      e.evt.preventDefault();
      const pointer = VS.stage.getPointerPosition();
      if (!pointer || !_tapStart) return;
      if (_drawShape === 'eraser') { _erasing = true; _eraseAtPointer(); }
      else if (_drawShape !== 'poly') _startDraw(_stageToWorld(pointer));
      return;
    }
    if (fogIsEditMode() || VS.tool === 'ruler') { _touchPanOff = null; return; }
    const ts = touches;
    const rect = VS.stage.container().getBoundingClientRect();
    if (_tapStart && (e.target === VS.stage || e.target.hasName?.('vtt-range-hit'))) {
      _holdPing({ x:_tapStart.x - rect.left, y:_tapStart.y - rect.top }, true);
    }
    _touchPanOff = (ts && ts.length === 1 && e.target === VS.stage)
      ? { x: ts[0].clientX - rect.left - VS.stage.x(), y: ts[0].clientY - rect.top - VS.stage.y() }
      : null;
  });
  VS.stage.on('touchmove', e => {
    const t0 = e.evt.touches?.[0];
    if (_tapStart && (!t0 || Math.hypot(t0.clientX-_tapStart.x,t0.clientY-_tapStart.y) >= 8)) _tapStart = null;
    if (!_tapStart || e.evt.touches?.length !== 1) _cancelPingHold();
    if (VS.tool === 'draw' && e.evt.touches?.length === 1) {
      e.evt.preventDefault();
      const p = VS.stage.getPointerPosition();
      if (_erasing) _eraseAtPointer();
      else if (_drawing && p) _updateDraw(_stageToWorld(p));
      return;
    }
    const ts = e.evt.touches;
    if (ts?.length >= 2) {
      e.evt.preventDefault();
      _pinching = true;
      if (_drawing || _erasing) _cancelInkGesture();
      _stopTouchDrag(e.target);
      const pair = _touchPair(ts);
      if (!_touchPinch && pair) {
        _touchPinch = {
          startScale: VS.stage.scaleX(),
          startPosition: { ...VS.stage.position() },
          startCenter: pair.center,
          startDistance: pair.distance,
        };
      }
      if (_touchPinch && pair) {
        const view = vttPinchCameraTransform({ ..._touchPinch, currentCenter:pair.center, currentDistance:pair.distance, minScale:_camera?.minimum() ?? MIN_SCALE, maxScale:MAX_SCALE });
        VS.stage.scale({ x:view.scale, y:view.scale });
        VS.stage.position({ x:view.x, y:view.y });
        _syncAnnotTransformerHandles();
        VS.stage.batchDraw();
      }
      _touchPanOff = null;
      return;
    }
    if (!_touchPanOff) return;
    if (!ts || ts.length !== 1) { _touchPanOff = null; _touchPinch = null; return; }
    e.evt.preventDefault();   // empêche le scroll/zoom de page natif
    const rect = VS.stage.container().getBoundingClientRect();
    VS.stage.position({ x: ts[0].clientX - rect.left - _touchPanOff.x, y: ts[0].clientY - rect.top - _touchPanOff.y });
  });
  VS.stage.on('touchend touchcancel', e => {
    if (e.type === 'touchcancel' || e.evt.type === 'touchcancel') {
      _pinching = true;
      _tapStart = null;
      if (_drawing || _erasing) _cancelInkGesture();
    }
    else if (VS.tool === 'draw') endOutside();
    _cancelPingHold();
    _touchPanOff = null;
    if (!e.evt.touches || e.evt.touches.length < 2) _touchPinch = null;
  });

  _resizeObs = new ResizeObserver(() => {
    _camera?.resize(container.clientWidth,container.clientHeight);
    _syncInspectorPopoverGeometry();
    const hud = container.querySelector('#vtt-action-hud');
    if (hud) _placeActionHud(hud, VS.tokens[_actModalReturn?.srcId]?.data, VS.tokens[_actModalReturn?.tgtId]?.data);
    if (_atkCtx || _invPickState) _placeResolutionPanel();
    container.querySelectorAll('.vtt-target-guide').forEach(_reserveInspectorSpace);
    if (hud || _aimOpt || _zoneCtx || _mtCtx || _selfCtx || _regiePlacement || _atkCtx || _invPickState) _uncoverPlayfield();
  });
  _resizeObs.observe(container);
}

// [_drawGrid → vtt-render.js (importé en haut) — 1re tranche du moteur de rendu]

// [_renderMapImages + _patchImg → vtt-render.js (importés en haut). Les effets
//  cross-domaine du clic de sélection sont injectés via _MAP_IMG_DEPS.]
export const _MAP_IMG_DEPS = { hideActBar: _hideActBar, clearHL: _clearHL, renderInspector: _renderInspector, removeImage:_vttConfirmDeleteMapImage, cancelledDrag:_cancelledDrag, mapPress:_mapPress };

// ═══════════════════════════════════════════════════════════════════
// TOKENS — shapes Konva
// ═══════════════════════════════════════════════════════════════════
const _TOKEN_RING_TONES = {
  selected: { stroke:'#60a5fa', shadow:'#2563eb' },
  friendly: { stroke:'#4ade80', shadow:'#16a34a' },
  hostile:  { stroke:'#fb7185', shadow:'#dc2626' },
};

let _tokenTooltip = null;
let _tipTimer = 0, _tipPending = null;

function _ensureTokenTooltip() {
  if (_tokenTooltip?.isConnected) return _tokenTooltip;
  _tokenTooltip=document.createElement('div');
  _tokenTooltip.className='vtt-token-tooltip';
  _tokenTooltip.setAttribute('role','tooltip');
  if (vttLowFx()) _tokenTooltip.dataset.lowfx='1';
  _tokenTooltip.hidden=true;
  document.body.appendChild(_tokenTooltip);
  return _tokenTooltip;
}

function _tokenTooltipDuration(effect) {
  if (effect.turnsLeft == null) return '∞';
  if (effect.turnsLeft === 1) return '1 tour';
  return `${effect.turnsLeft} tours`;
}

function _renderTokenTooltip(token) {
  if (!token) return;
  const tip=_ensureTokenTooltip();
  const ld=_live(token);
  const hiddenHealth=!STATE.isAdmin&&token.type==='enemy';
  const health=tokenVisibleHealthMeta(ld.displayHp,ld.displayHpMax,{
    hidden:hiddenHealth,
    actualDown:!!ld.isDown,
  });
  const down=health.isDown;
  const hpRatio=down?0:(hiddenHealth&&!health.known?tokenHiddenHealthRatio(health.tone):health.ratio);
  const hpValue=down?'KO':hiddenHealth
    ? (health.known?`${health.current} / ${health.maximum} estimés`:'Inconnu')
    : (health.known?`${health.current} / ${health.maximum}`:'Inconnu');
  const pm=Number(ld.displayPm), pmMax=Number(ld.displayPmMax);
  const hasMana=!hiddenHealth&&ld.displayPm!=null&&Number.isFinite(pmMax)&&pmMax>0;
  const movement=tokenMovementMeta(ld.displayMovement??6,token.bonusMvt,token.movedCells);
  const turn = effectRound(VS.session?.combat);
  const effects=tokenActiveEffects(token,CONDITION_BY_ID,turn);
  const campColor=TYPE_COLOR[token.type]??'#94a3b8';
  const campLabel=token.type==='player'?'Joueur':token.type==='npc'?'PNJ':'Ennemi';
  const size=tokenFootprintMeta(ld.displayTokenW||1,ld.displayTokenH||1);
  const ca=ld.caBadge??ld.displayDefense??0;
  const caBuff=ld._activeCaBuff;
  const caTurns=caBuff ? (effectTurnsLeft(caBuff, turn) ?? '∞') : null;
  const owner=token.type==='player'
    ? tokenPlayerNames(token, VS.characters, STATE.adventure, VS.presence).active : '';
  const subtitle=[
    owner||campLabel,
    token.summonKind?'Invocation':'',
    size.isLarge?size.label:'',
    !token.visible && STATE.isAdmin?'Masqué':'',
  ].filter(Boolean).join(' · ');
  const src=ld.displayImage||token.imageUrl;
  const name=ld.displayName||token.name||'Sans nom';
  const stack=_stackPeers(token).filter(p=>p.id!==token.id);
  const meter=(label,ratio,color,value)=>`<div class="vtt-token-tip-meter">
    <b>${label}</b><span>${ratio==null?'':`<i style="width:${Math.round(Math.max(0,Math.min(1,ratio))*100)}%;background:${color}"></i>`}</span><strong>${_esc(value)}</strong>
  </div>`;
  tip.dataset.tokenId=token.id;
  tip.innerHTML=`<div class="vtt-token-tip-head">
      <div class="vtt-token-tip-portrait" style="border-color:${campColor}">${src?`<img src="${_esc(src)}" alt="">`:_esc(name.slice(0,1))}</div>
      <div><strong>${_esc(name)}</strong><small>${_esc(subtitle)}</small></div>
      <span class="vtt-token-tip-ca">CA <b>${_esc(ca)}</b>${caBuff?`<small>${_esc(caTurns)} t.</small>`:''}</span>
    </div>
    <div class="vtt-token-tip-meters">
      ${meter('PV',health.known||down?hpRatio:null,health.color,hpValue)}
      ${hasMana?meter('PM',pm/pmMax,'#9284f6',`${pm} / ${pmMax}`):''}
      ${meter('Dép.',movement.maximum>0?movement.remaining/movement.maximum:0,'#50a9ed',`${movement.remaining} / ${movement.maximum} cases`)}
    </div>
    ${effects.length?`<div class="vtt-token-tip-effects">${effects.slice(0,6).map(effect=>`<div><span>${_esc(effect.icon)}</span><b>${_esc(effect.label)}</b><em class="${effect.turnsLeft===1?'exp':''}">${_esc(_tokenTooltipDuration(effect))}</em></div>`).join('')}${effects.length>6?`<small>+ ${effects.length-6} autres effets</small>`:''}</div>`:''}
    ${stack.length?`<div class="vtt-token-tip-neighbours">Même case : ${_esc(stack.map(p=>_live(p).displayName||p.name).join(', '))}</div>`:''}`;
}

function _positionTokenTooltip(entry) {
  const stage=VS.stage, tip=_tokenTooltip;
  if (!stage || !tip || tip.hidden || !entry?.shape?.visible()) return;
  const rect=stage.container().getBoundingClientRect();
  const {w,h}=_tokenDims(entry.data);
  const x=rect.left+stage.x()+entry.shape.x()*stage.scaleX();
  const y=rect.top+stage.y()+entry.shape.y()*stage.scaleY();
  const dx=w*CELL*stage.scaleX()/2+12, dy=h*CELL*stage.scaleY()/2+10;
  const width=tip.offsetWidth, height=tip.offsetHeight;
  const l=Math.max(8,rect.left+6), r=Math.min(window.innerWidth-8,rect.right-6);
  let left=x+dx, top=y-height/2;
  if (left+width>r) {
    if (x-dx-width>=l) left=x-dx-width;
    else {
      left=x-width/2;
      top=y-dy-height>=rect.top+6 ? y-dy-height : y+dy;
    }
  }
  tip.style.left=`${Math.max(l,Math.min(left,r-width))}px`;
  tip.style.top=`${Math.max(rect.top+6,Math.min(top,rect.bottom-height-6))}px`;
}

function _showTokenTooltip(token,event) {
  if (!token||!event||event.pointerType==='touch'||event.buttons||_middlePanActive||VS.tool!=='select') return;
  if (_aimOpt) return _previewAimTarget(token);
  if (_tipPending===token.id || _tokenTooltip?.dataset.tokenId===token.id) return;
  _hideTokenTooltip();
  _tipPending=token.id;
  _tipTimer=setTimeout(()=>{
    _tipPending=null;
    const entry=VS.tokens[token.id];
    if (!VS.stage || !entry?.shape?.visible() || entry.shape.isDragging()
        || entry.data.pageId!==VS.activePage?.id || _middlePanActive || VS.tool!=='select') return;
    _renderTokenTooltip(entry.data);
    _tokenTooltip.hidden=false;
    _positionTokenTooltip(entry);
  },180);
}

function _hideTokenTooltip() {
  _resetAimPreview();
  clearTimeout(_tipTimer);
  _tipPending=null;
  if (!_tokenTooltip) return;
  _tokenTooltip.hidden=true;
  delete _tokenTooltip.dataset.tokenId;
}

function _refreshTokenTooltipIfOpen(tokenId) {
  if (!_tokenTooltip||_tokenTooltip.hidden||_tokenTooltip.dataset.tokenId!==tokenId) return;
  const entry=VS.tokens[tokenId];
  if (!entry?.shape?.visible() || entry.data.pageId!==VS.activePage?.id) return _hideTokenTooltip();
  _renderTokenTooltip(entry.data);
  _positionTokenTooltip(entry);
}

function _setRingTone(ring, tone='selected') {
  if (!ring) return;
  const colors=_TOKEN_RING_TONES[tone] || _TOKEN_RING_TONES.selected;
  const children=typeof ring.getChildren==='function' ? ring.getChildren() : null;
  const nodes=children?.length?[...children]:[ring];
  nodes.forEach(node=>{
    if (typeof node.stroke==='function') node.stroke(colors.stroke);
    if (typeof node.shadowColor==='function') node.shadowColor(colors.shadow);
  });
}

function _setSelectionRing(id, visible=true) {
  const shape=VS.tokens[id]?.shape;
  const ring=shape?.findOne('.sel');
  if (!ring) return;
  _setRingTone(ring, 'selected');
  ring.visible(visible);
  const footprint=shape.findOne('.sel-footprint');
  footprint?.visible(visible);
  const spin=shape.findOne('.sel-spin');
  if (spin) { spin.visible(visible); if (!visible) spin.rotation(0); }
  _syncFxAnim();
}

// Effets animés des tokens : RETIRÉS pour cause de perf. Une Konva.Animation
// redessinait TOUT le calque des tokens (ombres comprises) à 60 fps EN CONTINU
// dès qu'un token était sélectionné ou actif → FPS effondré sur les machines
// modestes des joueurs (la machine du MJ absorbait le coût, d'où l'asymétrie).
// Les anneaux de sélection / de tour restent STATIQUES (aucun redraw permanent).
// no-op conservé pour ne pas toucher aux points d'appel existants.
function _syncFxAnim() { /* volontairement vide : plus d'animation continue (perf joueurs) */ }

function _targetTone(srcId, tgtId, friendlyAction=false) {
  return tokenRelationTone(VS.tokens[srcId]?.data, VS.tokens[tgtId]?.data, friendlyAction);
}

function _configureTargetRings(shape, tone='hostile', visible=true) {
  const ring=shape?.findOne('.target');
  const inner=shape?.findOne('.target-inner');
  const footprint=shape?.findOne('.target-footprint');
  if (!ring) return;
  _setRingTone(ring, tone);
  ring.find?.('Line').forEach(node=>node.dash(tone==='hostile'?[6,3]:[]));
  ring.visible(visible);
  if (inner) {
    _setRingTone(inner, tone);
    inner.visible(visible && tone==='friendly');
  }
  if (footprint) {
    _setRingTone(footprint, tone);
    footprint.dash(tone==='hostile'?[8,4]:[]);
    footprint.fill(tone==='friendly'?'rgba(34,197,94,.08)':'rgba(239,68,68,.08)');
    footprint.visible(visible);
  }
}

function _setAttackRing(id, visible=true) {
  const shape=VS.tokens[id]?.shape;
  shape?.findOne('.atk')?.visible(visible);
  shape?.findOne('.atk-footprint')?.visible(visible);
}

function _setReachableFootprint(id, mode='weapon', visible=true) {
  const footprint=VS.tokens[id]?.shape?.findOne('.reachable-footprint');
  if (!footprint) return;
  const extended=mode==='extended';
  const friendly=mode==='friendly';
  const outside=mode==='outside';
  const stroke=outside?'#94a3b8':friendly?'#4ade80':extended?'#a78bfa':'#fb7185';
  footprint.stroke(stroke);
  footprint.shadowColor(stroke);
  footprint.fill(outside?'rgba(148,163,184,.035)':friendly?'rgba(34,197,94,.08)':extended?'rgba(167,139,250,.08)':'rgba(239,68,68,.08)');
  footprint.dash(outside?[4,4]:extended?[7,4]:[]);
  footprint.visible(visible);
}

function _clearReachableFootprints() {
  Object.values(VS.tokens || {}).forEach(entry => entry?.shape?.findOne('.reachable-footprint')?.visible(false));
}

function _setTargetRing(id, tone='hostile', visible=true) {
  _configureTargetRings(VS.tokens[id]?.shape, tone, visible);
}

function _clearTargetRings() {
  Object.values(VS.tokens || {}).forEach(entry => _configureTargetRings(entry?.shape, 'hostile', false));
}

function _applyTokenDetailToShape(shape, scale=VS.stage?.scaleX?.() ?? 1) {
  if (!shape) return;
  const level=tokenDetailLevel(scale);
  shape.find('.token-noncompact').forEach(node=>node.visible(level!=='compact'));
  shape.find('.effect-detailed').forEach(node=>node.visible(level==='detailed'));
  shape.find('.effect-standard').forEach(node=>node.visible(level==='standard'));
  shape.find('.effect-compact').forEach(node=>node.visible(level==='compact'));
  if (level==='compact') {
    shape.findOne('.stack-badge')?.visible(false);
    shape.findOne('.stack-count')?.visible(false);
  } else {
    const count=Number(shape.getAttr('stackCount'))||1;
    if (count>1) {
      shape.findOne('.stack-badge')?.visible(true);
      shape.findOne('.stack-count')?.visible(true);
    } else {
      shape.findOne('.stack-badge')?.visible(false);
      shape.findOne('.stack-count')?.visible(false);
    }
  }
  shape.setAttr('detailLevel', level);
}

function _applyTokenDetailLevel() {
  const scale = VS.stage?.scaleX?.() ?? 1;
  const level = tokenDetailLevel(scale);
  _syncTokenStackVisuals();
  if (VS.stage?.getAttr('tokenDetail') === level) return;
  VS.stage?.setAttr('tokenDetail',level);
  for (const {shape} of Object.values(VS.tokens || {})) {
    if (shape && shape.getAttr('detailLevel') !== level) _applyTokenDetailToShape(shape,scale);
  }
  VS.layers.token?.batchDraw();
}

function _stackPeers(token) {
  if (!token) return [];
  const typeRank={player:0,npc:1,enemy:2};
  return Object.values(VS.tokens || {})
    .filter(entry=>{
      const other=entry?.data;
      return other && entry.shape?.visible() && other.pageId===token.pageId
        && other.col===token.col && other.row===token.row;
    })
    .map(entry=>entry.data)
    .sort((a,b)=>{
      const controlled=Number(_canControlToken(b))-Number(_canControlToken(a));
      if (controlled) return controlled;
      const type=(typeRank[a.type]??9)-(typeRank[b.type]??9);
      if (type) return type;
      return String(_live(a).displayName||a.name||a.id).localeCompare(String(_live(b).displayName||b.name||b.id));
    });
}

let _captionFrame = 0;

// Snapshots, zoom et sélection peuvent se superposer pendant une animation :
// une passe par image au plus, sans trier/relire chaque pile pour chaque pion.
function _syncTokenStackVisuals() {
  if (!_captionFrame && VS.stage) _captionFrame = requestAnimationFrame(_layoutStacks);
}

function _layoutStacks() {
  _captionFrame = 0;
  if (!VS.stage) return;
  if (_zoneCtx) _updateZoneReadout();
  const visible = [];
  for (const {shape,data} of Object.values(VS.tokens)) {
    if (!shape?.visible() || data.pageId !== VS.activePage?.id) continue;
    visible.push({ id:data.id, col:data.col, row:data.row, w:shape.getAttr('tokenW'),
      h:shape.getAttr('tokenH'), z:shape.zIndex(), data, shape });
  }
  const slots = tokenCaptionSlots(visible.sort((a,b)=>a.z-b.z));
  const zoom = VS.stage.scaleX();
  for (const {id,shape,data} of visible) {
    const slot = slots.get(id), selected = VS.selected===id;
    const count = slot.count;
    if (shape.getAttr('stackCount')!==count) {
      shape.setAttr('stackCount',count);
      const show = count>1 && shape.getAttr('detailLevel')!=='compact';
      shape.findOne('.stack-badge')?.visible(show);
      const label = shape.findOne('.stack-count');
      if (label) { label.text(`×${count}`); label.visible(show); }
    }
    const movement = selected && VS.session?.combat?.active && _canControlToken(data)
      ? tokenMovementMeta(_live(data).displayMovement??6,data.bonusMvt,data.movedCells) : null;
    layoutTokenCaption(shape,shape.isDragging() ? null : slot,zoom,selected,movement);
  }
  VS.layers.token?.batchDraw();
}

function _nextStackToken(token) {
  const peers=_stackPeers(token);
  if (peers.length<2) return token?.id || null;
  const current=peers.findIndex(peer=>peer.id===VS.selected);
  return peers[(current>=0?current+1:peers.findIndex(peer=>peer.id===token.id))%peers.length]?.id || token.id;
}

function _tokenPeerNames(t) {
  return Object.values(VS.tokens || {})
    .map(entry=>entry?.data)
    .filter(peer=>peer?.pageId===t?.pageId && (STATE.isAdmin || peer.visible))
    .map(_tokenOrdinalName);
}

function _tokenOrdinalName(t) {
  return String(tokenDisplayName(t) ?? '?');
}

function _tokenOrdinalKey(t) {
  if (!t || (!STATE.isAdmin && !t.visible)) return '';
  const name=_tokenOrdinalName(t);
  return `${t.pageId||''}\u0000${tokenNameParts(name).base}`;
}

function _buildShape(t) {
  // Visuel pur (forme, barres, badges, nom, portrait) → vtt-render.js.
  // `ld` = données effectives (via _live) ; les handlers d'interaction ci-dessous
  // restent ici, attachés au groupe retourné.
  const ld = _live(t);
  const sw = ld.displayTokenW || 1, sh = ld.displayTokenH || 1;
  const g = _buildTokenVisual(t, ld, CONDITION_BY_ID, _tokenPeerNames(t), _canControlToken(t));
  g.visible(fogTokenVisible(VS.activePage, t, g, STATE.isAdmin));
  _applyTokenDetailToShape(g);
  g.on('mouseenter pointerenter',e=>_showTokenTooltip(VS.tokens[t.id]?.data||t,e.evt));
  g.on('mousemove pointermove',e=>_showTokenTooltip(VS.tokens[t.id]?.data||t,e.evt));
  g.on('mousedown touchstart',_hideTokenTooltip);
  g.on('mouseleave pointerleave',_hideTokenTooltip);

  const canDrag = _canControlToken(t);
  g.setAttr('vttCanDragToken', canDrag);
  let rightDown = null;
  if (canDrag) {
    g.draggable(VS.tool === 'select' && !_regiePlacement);
    // Konva compare les coordonnées AVANT dragmove. Donner la position
    // aimantée dès cette étape évite deux translations et un rendu complet
    // pour chaque pixel de la souris à l'intérieur d'une même case.
    let snap, painted;
    g.dragBoundFunc(point => {
      const stage = VS.stage, page = VS.activePage;
      if (!stage || !page) return point;
      const k = stage.scaleX()*CELL;
      let col = Math.round((point.x-stage.x())/k - sw/2);
      let row = Math.round((point.y-stage.y())/k - sh/2);
      const lead = _multiDragOrigin?.get(t.id);
      if (lead) {
        const {dc,dr} = groupDragOffset(_multiDragOrigin.values(),
          col-lead.col,row-lead.row,page,STATE.isAdmin ? OFF_GRID_BAND : 0);
        col = lead.col + dc;
        row = lead.row + dr;
      } else {
        col = _clampTokenCell(col,sw,page.cols);
        row = _clampTokenCell(row,sh,page.rows);
      }
      snap = {col,row};
      return {x:stage.x()+(col+sw/2)*k,y:stage.y()+(row+sh/2)*k};
    });
    g.on('mousedown', e => {
      if (e.evt.button === 2) rightDown = { x:e.evt.clientX, y:e.evt.clientY, dragged:false };
    });
    // ─ Début du drag : mémoriser les positions du groupe ─
    g.on('dragstart', () => {
      _hideTokenTooltip();
      _stopSlide(g);
      snap = painted = null;
      // La delegation peut changer apres la creation du shape : revalider au
      // moment exact du geste, pas uniquement lors du rendu initial.
      if (!_canControlToken(VS.tokens[t.id]?.data || t)) {
        g.stopDrag();
        g.position(_tokenCenter(VS.tokens[t.id]?.data || t));
        VS.layers.token?.batchDraw();
        return;
      }
      if (rightDown) rightDown.dragged = true;
      // En mode Règle (mesure) ou Dessin : le token ne doit pas se déplacer — la
      // mesure/le tracé (pilotés par le stage) restent prioritaires.
      if (VS.tool === 'ruler' || VS.tool === 'draw') {
        g.stopDrag();
        g.position(_tokenCenter(VS.tokens[t.id]?.data || t));
        VS.layers.token?.batchDraw();
        return;
      }
      // En mode placement de zone ou de ciblage multi-cibles : pas de déplacement de token
      // (le sort doit rester prioritaire — un drag accidentel ne déplace pas le PJ)
      if (_zoneCtx || _mtCtx) {
        g.stopDrag();
        g.position(_tokenCenter(VS.tokens[t.id]?.data || t));
        VS.layers.token?.batchDraw();
        return;
      }
      if (_middlePanActive) {
        g.stopDrag();
        g.position(_tokenCenter(VS.tokens[t.id]?.data || t));
        VS.layers.token?.batchDraw();
        return;
      }
      // Une portée ancrée sur l'ancienne case pendant le drag donne l'impression
      // que le token n'a pas bougé, surtout lorsqu'il est relâché sur une pile.
      // On la retire pendant le geste puis on la reconstruit depuis les données
      // effectivement validées au dragend.
      _clearHL();
      _syncTokenStackVisuals();
      if (VS.selectedMulti.has(t.id) && VS.selectedMulti.size>1) {
        _multiDragOrigin=new Map();
        for (const id of VS.selectedMulti) {
          const data=VS.tokens[id]?.data;
          if (!data || data.pageId!==VS.activePage?.id || !_canControlToken(data)) continue;
          _stopSlide(VS.tokens[id]?.shape);
          const {w,h}=_tokenDims(data);
          _multiDragOrigin.set(id,{col:Number(data.col),row:Number(data.row),w,h});
        }
      } else { _multiDragOrigin=null; }
    });
    // ─ Pendant le drag : snap + déplacer le groupe ─
    g.on('dragmove', () => {
      if (!_canControlToken(VS.tokens[t.id]?.data || t)) {
        g.stopDrag();
        g.position(_tokenCenter(VS.tokens[t.id]?.data || t));
        VS.layers.token?.batchDraw();
        return;
      }
      if (rightDown) rightDown.dragged = true;
      if (!snap || (snap.col === painted?.col && snap.row === painted?.row)) return;
      painted = snap;
      const {col,row} = snap;
      const lead = _multiDragOrigin?.get(t.id);
      if (lead) {
        for (const [id,orig] of _multiDragOrigin) {
          VS.tokens[id]?.shape?.position({
            x:(orig.col+col-lead.col+orig.w/2)*CELL, y:(orig.row+row-lead.row+orig.h/2)*CELL,
          });
        }
      } else {
        // Forcer la coordonnée entière, y compris si un glisser précédent
        // a été annulé sur cette même case (dernière position de Konva).
        g.position({x:(col+sw/2)*CELL, y:(row+sh/2)*CELL});
        _previewDragRoute(VS.tokens[t.id]?.data || t, col, row);
      }
    });
    // ─ Fin du drag : commit Firestore ─
    g.on('dragend', async event => {
      _clearDragRoute();
      _syncTokenStackVisuals();
      if (_cancelledDrag(event) || !_canControlToken(VS.tokens[t.id]?.data || t) ||
          VS.tool !== 'select' || _zoneCtx || _mtCtx || _middlePanActive) {
        for (const id of _multiDragOrigin?.keys() || [t.id]) {
          const entry = VS.tokens[id];
          if (entry?.shape && entry.data.pageId === VS.activePage?.id) entry.shape.position(_tokenCenter(entry.data));
        }
        VS.layers.token?.batchDraw();
        _multiDragOrigin = null;
        if (VS.selected) _refreshRanges(VS.selected);
        return;
      }
      const pg=VS.activePage; if (!pg) return;
      if (_multiDragOrigin?.has(t.id)) {
        const origins=_multiDragOrigin;
        // Batch : valider tout le groupe avant d'écrire. Un déplacement groupé
        // est atomique : si un token dépasse son mouvement ou traverse un mur,
        // aucun token ne bouge et les shapes reviennent à leur point de départ.
        const restoreGroup = () => {
          for (const id of origins.keys()) {
            const entry=VS.tokens[id];
            if (!entry?.shape || entry.shape.isDragging() || entry.data.pageId!==pg.id) continue;
            const {w,h}=_tokenDims(entry.data);
            entry.shape.position({ x:(Number(entry.data.col)+w/2)*CELL, y:(Number(entry.data.row)+h/2)*CELL });
          }
          VS.layers.token?.batchDraw();
          fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
          if (VS.selected && origins.has(VS.selected)) _refreshRanges(VS.selected, VS.tokens[VS.selected]?.data);
        };
        const moves=[];
        for (const id of VS.selectedMulti) {
          const entry=VS.tokens[id], start=origins.get(id);
          if (!start || !entry?.shape || !_canControlToken(entry.data) || entry.data.pageId!==pg.id
              || Number(entry.data.col)!==start.col || Number(entry.data.row)!==start.row) {
            restoreGroup();
            showNotif('Le groupe a changé. Reprends le déplacement.', 'info');
            _multiDragOrigin=null; return;
          }
          const {shape:s,data:tokenData}=entry;
          const d2=_tokenDims(tokenData);
          const nc=_clampTokenCell(Math.round((s.x()-d2.w*CELL/2)/CELL), d2.w, pg.cols);
          const nr=_clampTokenCell(Math.round((s.y()-d2.h*CELL/2)/CELL), d2.h, pg.rows);
          s.position({x:nc*CELL+d2.w*CELL/2,y:nr*CELL+d2.h*CELL/2});
          const distance=Math.abs(nc-tokenData.col)+Math.abs(nr-tokenData.row);
          const destination=_movementDestination(tokenData,nc,nr);
          if (!destination || destination.kind==='blocked') {
            restoreGroup();
            showNotif(destination?.kind==='blocked'
              ? 'Un pion du groupe est bloqué par un obstacle.'
              : 'Déplacement groupé trop loin pour un pion.', 'error');
            _multiDragOrigin=null; return;
          }
          // Quota : un token relâché sur sa propre case n'a rien à écrire.
          if (!distance) continue;
          const movePatch={col:nc,row:nr};
          if (VS.session?.combat?.active && distance) {
            movePatch.moveOrigin = _combatMoveOrigin(tokenData);
            if (!STATE.isAdmin) {
              movePatch.movedCells=_numOr(tokenData.movedCells,0)+destination.cost;
              movePatch.movedThisTurn=true;
            }
          }
          moves.push({id, tokenData, patch:_stampTurn(tokenData, movePatch)});
        }
        if (!moves.length) {
          // Groupe relâché sur ses cases (clic « tremblé » > 3 px) : aucune écriture.
          VS.layers.token.batchDraw();
          if (VS.selected && VS.selectedMulti.has(VS.selected)) _refreshRanges(VS.selected, VS.tokens[VS.selected]?.data);
          fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
          _multiDragOrigin=null; return;
        }
        const batch=writeBatch(db);
        moves.forEach(move=>{
          Object.assign(move, _preparePointerStep(move.tokenData, move.patch));
          Object.assign(move.tokenData,move.patch);
          batch.update(_tokRef(move.id),move.patch);
        });
        VS.layers.token.batchDraw();
        const selectedMove=moves.find(move=>move.id===VS.selected);
        if (selectedMove) _refreshRanges(selectedMove.id, selectedMove.tokenData);
        fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
        try {
          await batch.commit();
        } catch (error) {
          console.error('[vtt] déplacement groupé', error);
          moves.forEach(move => _restoreRejectedStep(move.tokenData,move.patch,move.previous));
          restoreGroup();
          showNotif('Erreur déplacement groupe', 'error');
        }
        if (_multiDragOrigin===origins) _multiDragOrigin=null;
        return;
      }
      // Token seul
      const c=_clampTokenCell(Math.round((g.x()-sw*CELL/2)/CELL), sw, pg.cols);
      const r=_clampTokenCell(Math.round((g.y()-sh*CELL/2)/CELL), sh, pg.rows);
      const current = VS.tokens[t.id]?.data;
      if (!current || current.pageId !== pg.id) return;
      if ((Number(current.col) === c && Number(current.row) === r) || !await _moveTo(t.id,c,r,true)) {
        if (VS.tokens[t.id]?.shape !== g || g.isDragging() || pg.id !== VS.activePage?.id) return;
        const latest = VS.tokens[t.id].data;
        g.position({x:(Number(latest.col)+sw/2)*CELL,y:(Number(latest.row)+sh/2)*CELL});
        VS.layers.token?.batchDraw();
        if (t.id === VS.selected) _refreshRanges(t.id, latest, true);
        fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
      }
    });
  }

  const _isAttackTargetInRange = (srcId, tgtId) => {
    const src = VS.tokens[srcId]?.data;
    const tgt = VS.tokens[tgtId]?.data;
    if (!src || !tgt) return false;
    const options = _buildAttackOptions(src);
    if (options.some(o => _tokenAttackDistance(src, tgt, o.portee) <= o.portee)) return true;
    const dist = _tokenAttackDistance(src, tgt);
    const maxRange = options.length ? Math.max(...options.map(o => o.portee)) : 0;
    showNotif(`Hors de portée (${dist} case${dist>1?'s':''}, portée max ${maxRange})`, 'error');
    return false;
  };

  const handleTokenAction = (e, opts = {}) => {
    e.cancelBubble = true;
    _hideTokenTooltip();
    if (VS.tool === 'ruler' || VS.tool === 'draw') return; // outils de dessin ignorent les tokens
    // Le calque des dessins est sous celui des tokens : si le clic atteint bien un
    // token, l'intention est d'interagir avec lui. Retirer alors le Transformer évite
    // qu'une forme englobante reprenne visuellement le focus au clic suivant.
    if (_selectedAnnotIds.size > 0) _deselectAnnot();
    // Si le token du joueur est masqué sous un autre token, prioriser son propre token
    // lors d'une sélection simple (sauf attaque/zone/cible multi/shift).
    const stack=_stackPeers(t);
    if (!STATE.isAdmin && !_attackSrc && !_zoneCtx && !_mtCtx
        && !e.evt.shiftKey && !e.evt.ctrlKey && !e.evt.metaKey
        && !_canControlToken(t)) {
      const ownId = _findOwnTokenAtPointer();
      const alreadyBrowsing=stack.some(peer=>peer.id===VS.selected);
      if (ownId && ownId !== t.id && !alreadyBrowsing) {
        _clearMultiSelect();
        _select(ownId);
        return;
      }
    }
    if ((e.evt.ctrlKey || e.evt.metaKey || e.evt.shiftKey) && _canControlToken(t)) {
      // Ctrl/Cmd/Maj+clic : ajouter / retirer du groupe multi-sélection (un par un)
      _toggleMultiSelect(t.id); return;
    }
    _clearMultiSelect();

    // Plusieurs tokens exactement sur la même case : le premier clic sélectionne
    // le token visible, les suivants parcourent la pile et amènent le choix au-dessus.
    if (!opts.deselectOutOfRange && !_attackSrc && !_zoneCtx && !_mtCtx && !_aimOpt
        && stack.length>1 && stack.some(peer=>peer.id===VS.selected)) {
      const nextId=_nextStackToken(t);
      if (nextId) { _select(nextId); return; }
    }

    // Mode zone AoE actif → le clic verrouille / déverrouille le placement.
    // Aucun token n'est sélectionnable ici, lanceur compris : sinon cliquer sur
    // le lanceur tombait dans le `else` final et rouvrait le HUD d'action.
    if (_zoneCtx) {
      _zoneClickAction(_mapWorldPoint(e));
      return;
    }

    // Mode ciblage multi-cibles actif → basculer toute cible, lanceur compris.
    // Le clic sur son propre token ne doit jamais retomber sur l'ouverture des
    // actions : un soin/buff multicible peut tout à fait inclure le lanceur.
    if (_mtCtx) {
      _mtToggleTarget(t.id);
      return;
    }

    // Sort Lumière en placement : clic sur un token doré = lumière portée par ce token.
    if (_selfCtx?.lightIds?.has(t.id)) {
      _vttLightOnToken(t.id);
      return;
    }

    // Déplacement "Soi" avec échange autorisé : clic sur un token doré = échange.
    if (_selfCtx?.swapIds?.has(t.id)) {
      _selfSwapWith(t.id);
      return;
    }

    // Mode visée "action d'abord" : l'action est déjà choisie, ce clic désigne la cible.
    if (_aimOpt && _aimSrcId) {
      if (!_isAimTargetInRange(_aimSrcId, t.id, _aimOpt)) return;
      _resolveAim(_aimSrcId, t.id, _aimOpt);
      return;
    }

    if (_attackSrc) {
      const srcId = _attackSrc;
      if (srcId === t.id) {
        _renderInspector(t);
        _execAttack(srcId, t.id, { selfTarget: true });
        return;
      }
      if (!_isAttackTargetInRange(srcId, t.id)) {
        _select(t.id);
        return;
      }
      _clearTargetRings();
      _setTargetRing(t.id, _targetTone(srcId, t.id));
      VS.layers.token?.batchDraw();
      _execAttack(srcId, t.id);
    } else {
      _select(t.id);
    }

  };

  g.on('click tap', e => {
    if (!_mapPress(e) || VS.tool === 'ruler' || VS.tool === 'walls' || _regiePlacement) return;
    handleTokenAction(e);
  });

  g.on('contextmenu', e => {
    e.evt.preventDefault();
    if (_regiePlacement || VS.tool === 'walls') { rightDown = null; return; }
    e.cancelBubble = true;
    const moved = rightDown
      ? rightDown.dragged || Math.hypot(e.evt.clientX - rightDown.x, e.evt.clientY - rightDown.y) > 6
      : false;
    rightDown = null;
    if (moved) return;
    handleTokenAction(e, { deselectOutOfRange: true });
  });

  return g;
}

function _showTokenDelta(token, delta, resource='hp') {
  const meta=tokenDeltaMeta(delta, resource);
  if (!token || !meta || token.pageId!==VS.activePage?.id
      || !VS.layers.ping || !window.Konva) return;
  const shape=VS.tokens[token.id]?.shape;
  if (!shape?.visible()) return;
  const K=window.Konva;
  const scale=Math.max(.2, VS.stage?.scaleX?.() || 1);
  const { color, label }=meta;
  const width=Math.max(44, label.length*6.2);
  const group=new K.Group({
    x:shape.x(), y:shape.y()-CELL*.42+(meta.resource==='pm'?9/scale:0),
    scaleX:1/scale, scaleY:1/scale, listening:false, opacity:1,
  });
  group.add(new K.Rect({ x:-width/2, y:-9, width, height:18, cornerRadius:9,
    fill:'rgba(5,8,14,.9)', stroke:color, strokeWidth:1.5,
    shadowColor:'#000', shadowBlur:7, shadowOpacity:.65, listening:false }));
  group.add(new K.Text({ x:-width/2, y:-5.5, width, height:12, text:label,
    align:'center', fontSize:10, fontStyle:'bold', fill:color,
    fontFamily:'Inter,sans-serif', listening:false }));
  VS.layers.ping.add(group);
  if (meta.resource==='hp') {
    const flash=shape.findOne('.token-flash');
    if (flash) {
      // Konva.Shape ne possède pas de méthode stop() : l'ancien appel levait une
      // exception avant l'application des dégâts. Repartir simplement de
      // l'opacité courante remplace proprement le tween précédent.
      flash.fill(meta.value<0?'#ef4444':'#22c55e');
      flash.opacity(.4);
      flash.to({opacity:0,duration:.45,easing:K.Easings.EaseOut});
    }
  }
  VS.layers.ping.batchDraw();
  const reduced=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  // Temps de lecture fixe, puis montée/fondu. Auparavant le texte disparaissait
  // dès son apparition, ce qui le rendait facile à manquer en plein combat.
  group._holdTimer=setTimeout(()=>{
    if (group.getStage()===null) return;
    group.to({
      y:group.y()-(reduced?8:30)/scale, opacity:0, duration:reduced ? .35 : 1.2,
      easing:K.Easings.EaseOut,
      onFinish:()=>{group.destroy();VS.layers.ping?.batchDraw();},
    });
  }, reduced ? 1000 : 900);
}

/** Affiche immédiatement la variation calculée avant que Firestore ne renvoie
 * son snapshot local. Le snapshot mémorisé est avancé à la nouvelle valeur :
 * le patch temps réel mettra les jauges à jour sans rejouer une seconde bulle. */
function _showAppliedHpDelta(token, beforeHp, afterHp, nextDisplayedHp = afterHp) {
  const before = Number(beforeHp);
  const after = Number(afterHp);
  if (!token || !Number.isFinite(before) || !Number.isFinite(after) || before === after) return;
  const displayed = Number(nextDisplayedHp);
  if (Number.isFinite(displayed)) VS.tokens[token.id]?.shape?.setAttr('displayHpSnapshot', displayed);
  _showTokenDelta(token, after - before, 'hp');
}

/** Rafraîchit sans attendre Firestore uniquement si le carré d'identité montre
 * ce token. Couvre aussi le personnage affiché par défaut côté joueur, même
 * lorsqu'aucun token n'a été sélectionné explicitement. */
function _refreshDisplayedIdentitySoon(tokenId) {
  if (!tokenId) return;
  const inspector = document.getElementById('vtt-inspector');
  if (VS.selected === tokenId || inspector?.dataset.tokenId === tokenId) {
    _renderInspectorSoon();
  }
}

function _patchEntityTokenShapes(linkField, entityId) {
  if (!entityId) return;
  Object.values(VS.tokens || {}).forEach(entry => {
    if (entry?.data?.[linkField] !== entityId) return;
    _patchShape(entry.data.id);
    _refreshDisplayedIdentitySoon(entry.data.id);
  });
}

export function _vttPatchTokenOptimistically(id, patch) {
  const token = VS.tokens?.[id]?.data;
  if (!token || !patch) return;
  Object.assign(token, patch);
  _patchShape(id);
  _refreshDisplayedIdentitySoon(id);
}

// Répercute immédiatement les PV dans le cache vivant et sur la jauge Konva.
// Le snapshot Firestore confirmera ensuite la même valeur sans saut visuel.
function _patchHpOptimistically(token, hp, pvCombatHp = undefined) {
  if (!token) return;
  if (token.characterId && VS.characters[token.characterId]) {
    VS.characters[token.characterId].hp = hp;
  } else if (token.npcId && VS.npcs[token.npcId]) {
    VS.npcs[token.npcId].hp = hp;
  } else {
    token.hp = hp;
  }
  if (pvCombatHp !== undefined) token.pvCombatHp = pvCombatHp;
  _patchShape(token.id);
  _refreshDisplayedIdentitySoon(token.id);
  // L'anneau de PV du panneau « En scène » est du DOM (pas du Konva) : il
  // doit suivre la valeur optimiste sans attendre le retour Firestore.
  _renderTraySoon();
}

// L'estimation de PV est une vue locale au joueur. Lorsqu'il porte lui-même
// l'attaque, on l'avance au même instant que les vrais PV du token, sans attendre
// que le message de combat fasse l'aller-retour par Firestore.
function _patchEnemyHpEstimateOptimistically(token, current, maximum) {
  if (STATE.isAdmin || token?.type !== 'enemy') return null;
  const cur=Number(current), max=Number(maximum);
  if (!Number.isFinite(cur) || !Number.isFinite(max) || max<=0) return null;
  const previous=VS.combatHpEstimates.has(token.id)
    ? { ...VS.combatHpEstimates.get(token.id) }
    : null;
  VS.combatHpEstimates.set(token.id,{current:Math.max(0,Math.min(max,cur)),max});
  return previous;
}

function _restoreEnemyHpEstimate(token, previous) {
  if (STATE.isAdmin || token?.type !== 'enemy') return;
  if (previous) VS.combatHpEstimates.set(token.id,previous);
  else VS.combatHpEstimates.delete(token.id);
  _patchShape(token.id);
  _refreshDisplayedIdentitySoon(token.id);
}

function _showTokenNotice(token, label, color='#fbbf24') {
  if (!token || !label || token.pageId!==VS.activePage?.id || !VS.layers.ping || !window.Konva) return;
  const shape=VS.tokens[token.id]?.shape;
  if (!shape?.visible()) return;
  const K=window.Konva, scale=Math.max(.2,VS.stage?.scaleX?.()||1);
  const width=Math.max(58,Math.min(132,label.length*5.8));
  const group=new K.Group({x:shape.x(),y:shape.y()-CELL*.56,scaleX:1/scale,scaleY:1/scale,listening:false});
  group.add(new K.Rect({x:-width/2,y:-9,width,height:18,cornerRadius:9,
    fill:'rgba(5,8,14,.92)',stroke:color,strokeWidth:1.3,shadowColor:'#000',shadowBlur:7,shadowOpacity:.65,listening:false}));
  group.add(new K.Text({x:-width/2+4,y:-5.5,width:width-8,height:12,text:label,
    align:'center',fontSize:9,fontStyle:'bold',fill:color,ellipsis:true,wrap:'none',fontFamily:'Inter,sans-serif',listening:false}));
  VS.layers.ping.add(group);VS.layers.ping.batchDraw();
  group._holdTimer=setTimeout(()=>{
    if(group.getStage()===null)return;
    group.to({y:group.y()-24/scale,opacity:0,duration:1.1,easing:K.Easings.EaseOut,
      onFinish:()=>{group.destroy();VS.layers.ping?.batchDraw();}});
  },900);
}

// Un accusé de réception, un changement de PV ou une nouvelle vue de la
// réserve ne sont pas un déplacement. Ne jamais relancer un tween immobile.
const _pieceSlides = new WeakMap();
function _stopSlide(shape) {
  const slide = _pieceSlides.get(shape);
  if (!slide) return;
  _pieceSlides.delete(shape);
  slide.tween.destroy();
}

function _positionPiece(shape, token, duration = 0) {
  if (!shape || shape.isDragging()) return;
  const {x,y} = _tokenCenter(token);
  const slide = _pieceSlides.get(shape);
  if (duration && slide?.x === x && slide.y === y) return;
  _stopSlide(shape);
  if (shape.x() === x && shape.y() === y) return;
  if (!duration || !shape.visible() || document.hidden || vttLowFx() ||
      globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
    shape.position({x,y});
    return;
  }
  const tween = new window.Konva.Tween({
    node:shape, x, y, duration, easing:window.Konva.Easings.EaseOut,
    onFinish() { if (_pieceSlides.get(shape)?.tween === tween) _stopSlide(shape); },
  });
  _pieceSlides.set(shape,{x,y,tween});
  tween.play();
}

function _patchShape(id) {
  // Frontière d'erreur par token : un token corrompu ne casse pas le rendu des
  // autres (la boucle onSnapshot continue). Le token garde son état précédent.
  try { return _patchShapeImpl(id); }
  catch (e) { _vttPanelError('Token', e, null); }
}
function _patchShapeImpl(id) {
  const e=VS.tokens[id]; if (!e?.data) return;
  // Garde-fou : un token d'une autre page (ou en réserve) n'a rien à dessiner
  // sur le calque courant. Sans ça, un patch (ex. édition PV/PM d'un perso ayant
  // un token sur une autre page) ré-ajoute son shape — détruit mais encore
  // référencé — au calque actif → des tokens d'une autre page « apparaissent ».
  if (!VS.activePage || e.data.pageId !== VS.activePage.id) return;
  // Un pion arrivé caché n'a pas encore de forme. Le MJ peut ensuite le
  // révéler sur la même scène sans changer ni son id ni sa position.
  if (!e.shape) {
    if (e.data.visible && VS.layers.token) {
      e.shape = _buildShape(e.data);
      VS.layers.token.add(e.shape);
      VS.layers.token.batchDraw();
    }
    return;
  }
  const ld=_live(e.data); const g=e.shape;
  const nextDisplayName=String(ld.displayName??e.data.name??'?');
  const nextOrdinal=tokenOrdinal(nextDisplayName,_tokenPeerNames(e.data));
  const nameMismatch=(g.getAttr('displayNameSnapshot')||'')!==nextDisplayName;
  const ordinalMismatch=(g.getAttr('tokenOrdinal')??null)!==nextOrdinal;
  const previousHp=g.getAttr('displayHpSnapshot');
  const previousPm=g.getAttr('displayPmSnapshot');
  const currentHp=ld.displayHp==null?null:Number(ld.displayHp);
  const currentPm=ld.displayPm==null?null:Number(ld.displayPm);
  const hiddenHealth=!STATE.isAdmin && e.data.type==='enemy';
  const nextHealth=tokenVisibleHealthMeta(ld.displayHp, ld.displayHpMax, {
    hidden:hiddenHealth,
    actualDown:!!ld.isDown,
  });
  const nextHpMaxSnapshot=nextHealth.known ? nextHealth.maximum : null;
  const nextMovementMaximum=_canControlToken(e.data) && Number.isFinite(Number(ld.displayMovement))
    ? Math.max(0,(Number(ld.displayMovement)||0)+(Number(e.data.bonusMvt)||0)) : null;
  const downMismatch=!!g.getAttr('isDownSnapshot')!==nextHealth.isDown;
  const hpMaxMismatch=(g.getAttr('displayHpMaxSnapshot')??null)!==nextHpMaxSnapshot;
  const movementMaximumMismatch=(g.getAttr('movementMaximumSnapshot')??null)!==nextMovementMaximum;
  const hpDelta=Number.isFinite(previousHp)&&Number.isFinite(currentHp)?currentHp-previousHp:0;
  const pmDelta=Number.isFinite(previousPm)&&Number.isFinite(currentPm)?currentPm-previousPm:0;
  const hasPmBar   = !!g.findOne('.pm-fill');
  const hasCaBuff  = !!g.findOne('.ca-buff-turns');
  const needsCaBuff = !!ld._activeCaBuff;
  const sw = ld.displayTokenW || 1, sh = ld.displayTokenH || 1;
  // Si la taille a changé (modif bestiaire ou override), reconstruire
  const sizeMismatch = (g.getAttr('tokenW') || 1) !== sw || (g.getAttr('tokenH') || 1) !== sh;
  // Un token peut être construit avant le chargement de sa fiche liée (bestiaire,
  // PNJ, personnage). Quand son image effective arrive ensuite, il faut rebâtir
  // la forme Konva ; un simple patch des textes/barres laisse le cercle coloré.
  const imageMismatch = (g.getAttr('displayImage') || null) !== (ld.displayImage || null);
  // Les icônes, leur ordre et leur durée comptent aussi : remplacer Paralysé par
  // Brûlé sans changer le nombre d'états doit bien reconstruire le rail.
  const _condRoundP = effectRound(VS.session?.combat);
  const currentEffects=tokenActiveEffects(e.data, CONDITION_BY_ID, _condRoundP);
  const effectSignature = tokenEffectsSignature(currentEffects);
  const effectsMismatch = effectSignature !== (g.getAttr('effectSignature') || '');
  const currentEffectKeys=new Set(currentEffects.map(effect=>`${effect.kind}:${effect.key}`));
  const expiredEffects=(g.getAttr('activeEffectsSnapshot')||[])
    .filter(effect=>!currentEffectKeys.has(`${effect.kind}:${effect.key}`));
  const needsManaRing=!hiddenHealth && (ld.displayPm != null || ld.hasMana);
  if (needsManaRing !== hasPmBar || hasCaBuff !== needsCaBuff
      || sizeMismatch || imageMismatch || effectsMismatch || nameMismatch || ordinalMismatch
      || downMismatch || hpMaxMismatch || movementMaximumMismatch) {
    const shape = _buildShape(e.data);
    g.destroy();
    VS.tokens[id] = { ...e, shape };
    VS.layers.token?.add(shape);
    if (VS.selected === id && _attackSrc!==id) {
      if (_attackSrc) {
        _configureTargetRings(shape, _targetTone(_attackSrc, id), true);
      } else {
        _setSelectionRing(id, true);
      }
    }
    if (_attackSrc === id) _setAttackRing(id, true);
    if (hpDelta) _showTokenDelta(e.data, hpDelta, 'hp');
    if (pmDelta) _showTokenDelta(e.data, pmDelta, 'pm');
    if (expiredEffects.length) {
      const labels=expiredEffects.slice(0,2).map(effect=>`${effect.icon||'✨'} ${effect.label||'Effet'}`);
      _showTokenNotice(e.data, `${labels.join(', ')} terminé${expiredEffects.length>1?'s':''}`);
    }
    _syncTokenStackVisuals();
    _syncFxAnim();
    VS.layers.token?.batchDraw();
    _refreshTokenTooltipIfOpen(id);
    return;
  }
  _positionPiece(g, e.data, .12);
  const health = nextHealth;
  // Pour un ennemi masqué, seul l'état réel peut afficher le marqueur de mort.
  const isDown = health.isDown;
  const hasMana=needsManaRing;
  const pmMax=Number(ld.displayPmMax);
  const pmRatio=ld.displayPm!=null&&Number.isFinite(pmMax)&&pmMax>0
    ? Math.min(1,Math.max(0,Number(ld.displayPm)/pmMax)) : 0;
  const healthRatio=isDown?0:(hiddenHealth&&!health.known?tokenHiddenHealthRatio(health.tone):health.ratio);
  const arcs=tokenResourceArcs({hasMana,hpRatio:healthRatio,pmRatio,down:isDown});
  const fill=g.findOne('.hp-fill');
  if (fill) {
    fill.rotation(arcs.hpFill.start-90);
    fill.angle(Math.max(.001,arcs.hpFill.span));
    fill.visible(arcs.hpFill.span>.001);
    fill.fill(health.color);
  }
  const portraitGroup=g.findOne('.portrait');
  portraitGroup?.opacity(isDown ? .42 : 1);
  portraitGroup?.setAttr('isDownPortrait',isDown);
  const portraitImage=g.findOne('.portrait-image');
  if (portraitImage && window.Konva?.Filters?.Grayscale) {
    const grayscale=!!portraitImage.getAttr('vttGrayscale');
    if (isDown&&!grayscale) {
      portraitImage.cache({pixelRatio:1});
      portraitImage.filters([window.Konva.Filters.Grayscale]);
      portraitImage.setAttr('vttGrayscale',true);
    } else if (!isDown&&grayscale) {
      portraitImage.filters([]);
      portraitImage.clearCache();
      portraitImage.setAttr('vttGrayscale',false);
    }
  }
  g.findOne('.down-overlay')?.visible(isDown);
  g.findOne('.down-icon')?.visible(isDown);
  g.find('.hp-hidden-tick').forEach(node=>node.visible(!isDown));
  const tokenRing=g.findOne('.token-ring');
  if (tokenRing) {
    tokenRing.stroke(isDown ? '#ef4444' : (TYPE_COLOR[e.data.type] ?? '#94a3b8'));
  }
  g.setAttr('healthTone', health.tone);
  g.setAttr('healthLabel', isDown ? (Math.min(sw,sh)>1?'À terre':'KO') : health.label);
  g.setAttr('healthColor', health.color);
  g.setAttr('isDownSnapshot', isDown);
  g.setAttr('hiddenHealth', hiddenHealth);
  g.setAttr('displayHpSnapshot', health.known ? health.current : null);
  g.setAttr('displayHpMaxSnapshot', health.known ? health.maximum : null);
  // PM (créatures avec mana ; "✨?" si pas d'estimation côté joueur)
  const _pm=ld.displayPm;
  if (_pm!=null || ld.hasMana) {
    const _pmK=_pm!=null;
    const pmMaxKnown=Number.isFinite(pmMax)&&pmMax>0;
    const pmFill=g.findOne('.pm-fill');
    if (pmFill) {
      pmFill.rotation(arcs.pmFill.start-90);
      pmFill.angle(Math.max(.001,arcs.pmFill.span));
      pmFill.visible(arcs.pmFill.span>.001);
      pmFill.fill(_pmK&&pmMaxKnown?'#a78bfa':'#475569');
    }
  }
  g.setAttr('displayPmSnapshot', _pm == null ? null : Number(_pm));
  g.setAttr('displayPmMaxSnapshot', Number.isFinite(Number(ld.displayPmMax)) ? Number(ld.displayPmMax) : null);
  // CA + buff
  const _buff   = ld._activeCaBuff;
  const _buffed = !!_buff;
  const _round  = effectRound(VS.session?.combat);
  g.findOne('.ca-lbl')?.text(String(ld.caBadge ?? (ld.displayDefense??0)));
  g.findOne('.ca-lbl')?.fill(_buffed ? '#c4b5fd' : '#e2e8f0');
  g.findOne('.ca-bg')?.stroke(_buffed ? '#a5b4fc' : 'rgba(203,213,225,.55)');
  g.findOne('.ca-bg')?.strokeWidth(1.1);
  g.findOne('.ca-bg')?.fill(_buffed ? '#1e1b50' : 'rgba(8,12,20,.94)');
  if (_buff) {
    const tl = effectTurnsLeft(_buff, _round) ?? '∞';
    g.findOne('.ca-buff-turns')?.text(String(tl));
  }
  // Le nom, l’ordinal et l’état à terre sont mesurés dans _buildShape.
  // Une variation de PV ne doit pas écraser le texte ajusté à l’empreinte.
  g.findOne('.turn-active')?.visible(!!VS.session?.combat?.active && VS.session?.combat?.activeTokenId===id);
  g.findOne('.turn-complete')?.visible(isTurnFinished(e.data, VS.session?.combat));
  _syncFxAnim();
  if (hpDelta) _showTokenDelta(e.data, hpDelta, 'hp');
  if (pmDelta) _showTokenDelta(e.data, pmDelta, 'pm');
  g.visible(fogTokenVisible(VS.activePage, e.data, g, STATE.isAdmin));
  _syncTokenStackVisuals();
  _refreshTokenTooltipIfOpen(id);
  VS.layers.token?.batchDraw();
}

// Une porte, une lumière ou une zone changent ce qui est visible sans
// nécessairement produire de nouvel événement sur la collection des pions.
function _syncPlayerSight() {
  _checkPlayerSelection();
  _syncTokenStackVisuals();
  _rangePositionsChanged();
  _syncLiveResolution();
  if (VS.session?.combat?.active) _renderCombatTrackerSoon();
}

function _checkPlayerSelection() {
  if (STATE.isAdmin) return;
  const hidden = id => id && !VS.tokens[id]?.shape?.visible();
  if (hidden(VS.selected) || [...VS.selectedMulti].some(hidden)) _deselect();
  if (hidden(_tipPending) || hidden(_tokenTooltip?.dataset.tokenId)) _hideTokenTooltip();
  if (hidden(_actModalReturn?.tgtId) && document.getElementById('vtt-action-hud')) {
    _hideActBar();
    _clearTargetRings();
    _vttReturnToActions();
  }
  for (const line of VS.layers.token?.find('.remote-mt-line') || []) {
    if (hidden(line.getAttr('fromId')) || hidden(line.getAttr('toId'))) line.destroy();
  }
}

// ── Sélection ───────────────────────────────────────────────────────
export function _select(id, { quiet = false } = {}) {
  if (!STATE.isAdmin && !VS.tokens[id]?.shape?.visible()) return;
  if (VS.selectedMulti.size) _clearMultiSelect();
  if (!quiet && _regiePlacement) _vttCancelRegiePlacement();
  if (!quiet && (VS.mapMode || document.getElementById('vtt-map-tools')?.hidden === false)) _closeTableTools();
  _cancelTargeting();
  _hideActBar();
  if (_selectedAnnotIds.size > 0) _deselectAnnot();
  if (VS.imgTr&&VS.selImg) { VS.imgTr.nodes([]); VS.selImg=null; VS.layers.map?.batchDraw(); }
  _setSelectionRing(VS.selected, false);
  _clearTargetRings();
  _setAttackRing(_attackSrc, false);
  _attackSrc=null; _clearHL();
  VS.selected=id;
  _refreshMiniSpells();
  if (VS.session?.combat?.active) _renderCombatTrackerSoon();
  _setSelectionRing(id, true);
  if (_stackPeers(VS.tokens[id]?.data).length>1) VS.tokens[id]?.shape?.moveToTop();
  _syncTokenStackVisuals();
  VS.layers.token.batchDraw();
  const data=VS.tokens[id]?.data;
  _renderInspector(data??null);
  // Clic sur un token allié/propre : portée de déplacement (bleu) + portée d'attaque (rouge).
  // `quiet` (auto-sélection à l'arrivée sur la carte) : on N'ARME PAS les portées ni
  // la visée — juste la fiche + l'anneau — pour ne pas noyer la carte de surbrillances
  // que le joueur n'a pas demandées. Un vrai clic (non quiet) les activera.
  if (!quiet && data && _canControlToken(data)) {
    _showMoveRange(data);    // cases bleues cliquables (déplacement)
    _attackSrc = id;
    _setAttackRing(id, true);
    VS.layers.token.batchDraw();
    _showAttackRange(data);
    _hideActBar();
    _vttSetEmoteEmitter(id);  // ce token devient l'émetteur d'émotes
  } else {
    _hideActBar();
  }
}

// Joueur : affiche sa fiche par défaut dans le pupitre sans sélectionner le token
// sur le canvas. Sélection tactique et identité persistante restent indépendantes.
function _vttAutoSelectOwnToken() {
  if (STATE.isAdmin || VS.selected) return;
  _renderInspectorSoon();
}

function _updateTokenDraggable() {
  const active = VS.tool === 'select' && !_regiePlacement;
  Object.values(VS.tokens || {}).forEach(entry => {
    const shape = entry?.shape;
    if (!shape) return;
    const canDrag = _canControlToken(entry.data);
    shape.setAttr('vttCanDragToken', canDrag);
    shape.draggable(active && canDrag);
  });
  VS.layers.token?.batchDraw();
}

function _cancelTargeting() {
  if (_mtCtx || _zoneCtx) _mtClear();
  if (_selfCtx) _selfClear();
  _clearAim();
  _mtPending = null;
  _actModalReturn = null;
}

export function _deselect() {
  _setSelectionRing(VS.selected, false);
  _clearTargetRings();
  _setAttackRing(_attackSrc, false);
  _cancelTargeting(); _hideActBar();
  VS.selected=null; _attackSrc=null; _clearHL(); _clearMultiSelect(); _renderInspector(null);
  _refreshMiniSpells();
  if (VS.session?.combat?.active) _renderCombatTrackerSoon();
  _syncTokenStackVisuals();
  if (VS.imgTr)   { VS.imgTr.nodes([]); VS.layers.map?.batchDraw(); }
  if (VS.imgTrFg) { VS.imgTrFg.nodes([]); VS.layers.mapFg?.batchDraw(); }
  clearMapFocus();
  VS.selImg=null;
  VS.layers.token?.batchDraw();
}

// ════════════════════════════════════════════════════════════════════
// COMBAT « ACTION D'ABORD » : barre d'action ancrée + mode visée
//  Flux : clic sur son token → barre de catégories ancrée (Armes/Sorts/
//  Objets/Actions) → on choisit l'action → portée affichée → clic cible → jet.
//  Le flux historique « clic sur l'ennemi = attaque » reste actif en parallèle.
// ════════════════════════════════════════════════════════════════════

// ── HUD d'action fixe en bas du canvas (remplace la barre ancrée) ────
// Le picker d'actions (construit par _execAttack en mode noTgt) est désormais
// DOCKÉ en bas du canvas plutôt qu'ancré au token : il ne flotte plus sur le
// jeu et ne bloque plus les clics là où on veut viser. Il persiste pendant la
// visée (le canvas au-dessus reste cliquable).
export function _showActBar(srcId) {
  const t = VS.tokens[srcId]?.data;
  if (!t || !_canControlToken(t)) { _hideActBar(); return; }
  _clearTargetRings();
  _setAttackRing(_attackSrc, false);
  _attackSrc = srcId;
  _setAttackRing(srcId, true);
  VS.layers.token?.batchDraw();
  _execAttack(srcId, null).catch(e => console.error('[vtt] HUD action:', e));   // rend le picker dans le HUD (cf. fin de _execAttack)
}

function _hideActBar() { _hideActionHud(); }

// Palette flottante, enfant de la carte (les scènes et l’initiative restent libres).
function _vttToggleHudCollapse() {
  const hud = document.getElementById('vtt-action-hud');
  if (!hud) return;
  const collapsed = hud.classList.toggle('is-collapsed');
  const toggle = hud.querySelector('.vtt-aopt-hud-toggle');
  toggle.title = collapsed ? 'Déplier les actions' : 'Replier les actions';
  toggle.setAttribute('aria-label', toggle.title);
  toggle.setAttribute('aria-expanded', String(!collapsed));
  if (!collapsed) _placeActionHud(hud, VS.tokens[_actModalReturn?.srcId]?.data, VS.tokens[_actModalReturn?.tgtId]?.data);
}

// Le pupitre reste à sa place. Réserver sa hauteur réelle, y compris au
// redimensionnement de la carte par le journal ou la distribution.
function _reserveInspectorSpace(panel) {
  if (!panel) return 0;
  const dock = document.getElementById('vtt-fiche-dock');
  const canvas = document.getElementById('vtt-canvas-wrap');
  const overlap = dock && canvas && getComputedStyle(dock).visibility !== 'hidden' && dock.offsetHeight
    ? Math.max(0, canvas.getBoundingClientRect().bottom - dock.getBoundingClientRect().top) : 0;
  panel.style.setProperty('--actor-space', `${Math.ceil(overlap)}px`);
  return overlap;
}


function _placeActionHud(hud, src, tgt) {
  const stage = VS.stage;
  if (!stage) return;
  const reserved = _reserveInspectorSpace(hud);
  const scale = stage.scaleX();
  const tokens = [src, tgt].map(t => {
    if (!t) return null;
    const { x, y, cellPx } = _tokenLogicalCenter(t);
    return { x:stage.x() + scale * x, y:stage.y() + scale * y, radius:cellPx * scale / 2 };
  });
  const source = Array.from(document.querySelectorAll('.vtt-play-actions button'))
    .find(el => el.dataset.vttArgs === `${src?.id}|${_actModalReturn?.only}` && el.offsetWidth);
  const rect = source?.getBoundingClientRect();
  const anchor = rect ? rect.left + rect.width / 2 - stage.container().getBoundingClientRect().left : undefined;
  const {x,y} = actionPosition(stage.width(), stage.height() - reserved, hud.offsetWidth, hud.offsetHeight, tokens, anchor);
  hud.style.setProperty('--picker-x', x + 'px');
  hud.style.setProperty('--picker-y', y + 'px');
  const legend = hud.parentElement.querySelector('.vtt-range-legend');
  hud.toggleAttribute('data-near-top', y < Math.max(90, (legend?.offsetHeight || 0) + 18));
}

function _showActionHud(html) {
  const wrap = document.getElementById('vtt-canvas-wrap');
  if (!wrap) return null;
  let hud = wrap.querySelector('#vtt-action-hud');
  if (!hud) {
    hud = document.createElement('div');
    hud.id = 'vtt-action-hud';
    hud.setAttribute('role','region');
    hud.setAttribute('aria-label','Choisir une action');
    wrap.appendChild(hud);
  }
  hud.className = 'vtt-action-hud show';
  hud.innerHTML = html;
  return hud;
}

function _hideActionHud() {
  const hud = document.getElementById('vtt-action-hud');
  if (!hud?.classList.contains('show')) return;
  if (_actModalReturn && hud.firstElementChild) _actModalReturn.filters = readActionFilters(hud.firstElementChild);
  hud.remove();
}

// Clic sur une catégorie de la barre → ouvre le picker filtré, SANS cible (action d'abord).

function _vttSetSpellSlot(select) {
  const charId = select.dataset.char;
  const character = charId && VS.characters[charId];
  const src = character ? { characterId:charId } : VS.tokens[select.dataset.src]?.data;
  if (character) {
    if (VS.miniCharId !== charId || !_msCanEdit(VS.miniUid, charId)) return;
  } else if (!src || !_canControlToken(src) || src.pageId !== VS.activePage?.id) return;
  const path = _spellKeysPath(src);
  const options = character ? sheetSpellOptions(character) : _buildAttackOptions(src);
  const key = select.dataset.spell;
  if (!path || !assignedSpell(options,key)) {
    showNotif('Cette fiche a changé. Rouvre les sorts.', 'warning');
    return;
  }
  const slots = assignSlot(_spellKeys(src), key, Number(select.value));
  if (!lsJson.set(path, slots)) {
    showNotif('Impossible de mémoriser le raccourci sur cet appareil.', 'warning');
    return;
  }
  if (src.characterId && VS.miniUid && VS.miniCharId === src.characterId) _renderMiniSheet(VS.miniUid);
  for (const field of document.querySelectorAll('#vtt-action-hud select[data-spell]')) {
    if (_spellKeysPath(VS.tokens[field.dataset.src]?.data || {}) !== path) continue;
    const n = slots.indexOf(field.dataset.spell) + 1;
    field.innerHTML = _slotOptions(options, slots, n);
    const badge = field.closest('.vtt-pick').querySelector('.vtt-spell-key');
    badge.textContent = n ? '⇧' + n : '';
    badge.hidden = !n;
  }
}
// La mini-fiche et les touches rapides passent par le même choix que le pupitre.
// Jamais de repli sur le pion d’un autre personnage, même en contrôle délégué.
export function _miniCaster(char) {
  const page = VS.activePage?.id;
  const actors = page ? Object.values(VS.tokens).map(entry => entry.data)
    .filter(t => t?.characterId === char && t.pageId === page &&
      _canControlToken(t) && (STATE.isAdmin || t.visible !== false)) : [];
  const token = actors.find(t => t.id === VS.selected) || (actors.length === 1 ? actors[0] : null);
  return { token, ambiguous: !token && actors.length > 1 };
}

function _vttUseSheetSpell(button) {
  const { char, spell } = button.dataset;
  if (!spell || VS.miniCharId !== char || !_msCanEdit(VS.miniUid, char)) return;
  const { token: actor, ambiguous } = _miniCaster(char);
  if (!actor) {
    showNotif(ambiguous ? 'Sélectionne le pion qui doit lancer ce sort.' : 'Aucun pion disponible sur cette scène.', 'info');
    return;
  }
  return _vttActBarCat(actor.id, 'spells', 0, spell);
}

function _vttActBarCat(srcId, cat, quickSlot = 0, sheetSpell = null) {
  if (VS.mapMode || document.getElementById('vtt-map-tools')?.hidden === false) _closeTableTools();
  const t = VS.tokens[srcId]?.data;
  if (!t || !VS.activePage?.id || t.pageId !== VS.activePage.id || !_canControlToken(t) || (!STATE.isAdmin && t.visible === false)) {
    showNotif('Sélectionne un personnage disponible sur cette scène.', 'info');
    _hideActBar();
    return;
  }
  if (VS.selected !== srcId || _aimOpt || _attackSrc !== srcId || _mtCtx || _zoneCtx || _selfCtx) _select(srcId);
  document.getElementById('vtt-pocket')?.setAttribute('aria-expanded','false');
  const quickAttack = cat === 'weapons';
  const open = document.getElementById('vtt-action-hud');
  const target = open && _actModalReturn?.srcId === srcId ? VS.tokens[_actModalReturn.tgtId]?.data : null;
  const keep = !sheetSpell && cat !== 'basic' && target && target.pageId === t.pageId && (STATE.isAdmin || VS.tokens[target.id]?.shape?.visible());
  if (!keep) _clearTargetRings();
  _attackSrc = srcId;
  return _execAttack(srcId, keep ? target.id : null, { only:cat === 'all' ? null : cat, quickAttack, quickSlot, sheetSpell });
}

// ── Mode visée : action choisie, en attente d'un clic sur la cible ───
function _vttAimOpt(srcId, idx) {
  const actor = VS.tokens[srcId]?.data;
  if (!actor || VS.selected !== srcId || actor.pageId !== VS.activePage?.id || !_canControlToken(actor)) {
    _hideActBar();
    showNotif('Le lanceur a changé. Choisis à nouveau ton action.', 'info');
    return;
  }
  const opt = _atkOptsCache[`${srcId}__`]?.[+idx];
  if (!opt) return;
  if ((opt.cooldownRemaining || 0) > 0) {
    showNotif(`Sort en recharge (${plural(opt.cooldownRemaining, 'tour')}).`, 'warning');
    return;
  }
  _hideActBar();
  if (opt.targetSelf) { _resolveAim(srcId, srcId, opt); return; }  // potions/buffs perso : direct
  // Sort de zone (ou invocation, zone min 1×1) : pas besoin de viser une cible →
  // on entre directement en placement de zone (clic token → clic sort → place).
  if (opt.zoneW > 0 || opt.zoneH > 0) { _hideActBar(); _startZonePlacement(srcId, srcId, opt, +idx); return; }
  _startAim(srcId, opt);
}

function _startAim(srcId, opt) {
  _mtClear(false); _zoneClear(); _selfClear();
  _hideTokenTooltip();
  _aimSrcId = srcId; _aimOpt = opt;
  _attackSrc = srcId;   // garde l'anneau d'attaque + court-circuite la redirection vers son propre token
  _setAttackRing(srcId, true);
  VS.layers.token?.batchDraw();
  _showAimRange(srcId, opt);
  _showAimHud(opt);
}

// Surligne uniquement les cases atteignables par CETTE action (sa portée propre).
function _showAimRange(srcId, opt) {
  _clearHL();
  const t = VS.tokens[srcId]?.data; if (!t || !VS.activePage || !VS.layers.grid) return;
  const portee = Math.max(1, parseInt(opt.portee) || 1);
  const sd = _tokenDims(t);
  const { cols, rows } = VS.activePage;
  const friendly = opt.isHeal || opt.isEnchant || opt.isRegen;
  const cells = rangeAttackCells({ from:t, dims:sd, range:portee, cols, rows });
  const contourCells=_rangeWithFootprint(cells,t,sd);
  _rangeDrawCells(cells, friendly ? 'rgba(34,197,94,.07)' : 'rgba(239,68,68,.08)');
  _rangeDrawContour(contourCells, 'rgba(5,8,14,.55)', 4.2);
  _rangeDrawContour(contourCells, friendly ? '#4ade80' : '#f87171', 1.9);
  Object.values(VS.tokens || {}).forEach(entry => {
    const target=entry?.data;
    if (!target || target.id===srcId || target.pageId!==VS.activePage?.id || (!STATE.isAdmin && (target.visible === false || !entry.shape?.isVisible()))) return;
    if (!friendly && tokenRelationTone(t,target) === 'friendly') return;
    if (!_targetIssue(t, target, opt)) {
      _setReachableFootprint(target.id, friendly?'friendly':'weapon', true);
    }
  });
  VS.layers.grid.batchDraw();
  VS.layers.token?.batchDraw();
}

// Un guide lié à la table, sans écouteur par cible ni bouton superposé à la carte.
function _targetGuide({ id, srcId, label, step, info, hint, cancel, actions = '', targets = '' }) {
  document.getElementById(id)?.remove();
  const host = document.getElementById('vtt-canvas-wrap');
  if (!host) return;
  const source = VS.tokens[srcId]?.data;
  const actor = source && _live(source);
  const el = document.createElement('section');
  el.id = id;
  el.className = 'vtt-target-guide';
  el.setAttribute('aria-label',step);
  el.innerHTML = `<div class="vtt-target-source">
      ${actor?.displayImage ? `<img src="${_esc(actor.displayImage)}" alt="">` : ''}
      <span>${_esc(actor?.displayName || source?.name || 'Lanceur')} · ${_esc(step)}</span>
    </div>
    <div class="vtt-target-heading"><strong>${_esc(label)}</strong><span>${_esc(info)}</span></div>
    ${targets}<p>${hint}</p>
    <div class="vtt-target-controls">
      <button type="button" class="vtt-target-cancel" data-vtt-fn="${cancel}" title="Annuler (Échap)">Annuler</button>
      ${actions}
    </div>`;
  document.getElementById('vtt-pocket')?.setAttribute('aria-expanded','false');
  host.prepend(el);
  _reserveInspectorSpace(el);
}

function _showAimHud(opt) {
  const range = Math.max(1, parseInt(opt.portee) || 1);
  _targetGuide({
    id:'vtt-aim-hud', srcId:_aimSrcId, label:opt.label, step:'Ciblage',
    info:plural(range,'case'), cancel:'_aimCancel',
    hint:'Choisis ' + (opt.friendlyOnly ? 'un allié' : opt.hostileOnly ? 'un ennemi' : 'une cible') + ' à portée sur la carte.',
  });
}

// Le guide donne la distance avant le clic, sans masquer le pion sous
// l'infobulle. Le trajet d'une poussée n'est qu'une prévision avant sauvegarde.
let _aimHover = null;
function _resetAimPreview() {
  if (!_aimHover) return;
  _aimHover.mark?.destroy();
  _aimHover = null;
  VS.layers.overlay?.batchDraw();
  const hud = document.getElementById('vtt-aim-hud');
  if (!hud) return;
  hud.classList.remove('is-invalid');
  const label = hud.querySelector('p');
  label.textContent = label.dataset.hint;
  label.removeAttribute('title');
}

function _previewAimTarget(token) {
  const src = VS.tokens[_aimSrcId]?.data;
  if (!src || !_aimOpt || !token || src.pageId !== token.pageId
      || (!STATE.isAdmin && (token.visible === false || !_tokenFxIsVisible(token.id)))) return _resetAimPreview();
  if (_aimHover?.id === token.id) return;
  const hud = document.getElementById('vtt-aim-hud'), label = hud?.querySelector('p');
  if (!label) return;
  _resetAimPreview();
  label.dataset.hint ??= label.textContent;
  _aimHover = {id:token.id};
  const dist = _tokenAttackDistance(src,token,_aimOpt.portee ?? 1);
  const issue = _targetIssue(src,token,_aimOpt);
  const movement = _aimOpt.mods?.deplacement;
  const name = _live(token).displayName || token.name || 'Cible';
  const parts = [name];
  hud.classList.toggle('is-invalid', !!issue);
  if (issue) parts.push(issue);
  else if (movement && movement.mode !== 'self') {
    const {mode, cells} = movement;
    const dest = _forcedDestination(src,token,mode,cells,true);
    const verb = mode === 'pull' ? 'Attraction' : 'Poussée';
    const dd = _vttMovementStatLabel(movement.saveStat);
    parts.push(dest.moved ? `${verb} : ${plural(dest.moved,'case')}` : 'Trajet bloqué', `JS ${dd} ${movement.saveDC}`);
    hud.classList.toggle('is-invalid',!dest.moved);
    if (dest.moved && VS.layers.overlay) {
      const K = window.Konva, dims = _tokenDims(token);
      const mark = new K.Group({name:'aim-destination', listening:false});
      const style = {stroke:'#fde047', strokeWidth:3, shadowColor:'#000', shadowBlur:4, shadowOpacity:.8};
      mark.add(new K.Rect({...style, x:dest.col*CELL+2, y:dest.row*CELL+2, dash:[8,5],
        width:dims.w*CELL-4, height:dims.h*CELL-4, fill:'rgba(250,204,21,.14)', cornerRadius:6}));
      mark.add(new K.Arrow({...style, points:[
        (token.col+dims.w/2)*CELL,(token.row+dims.h/2)*CELL,(dest.col+dims.w/2)*CELL,(dest.row+dims.h/2)*CELL,
      ], fill:style.stroke, pointerLength:13, pointerWidth:14}));
      _aimHover.mark = mark;
      VS.layers.overlay.add(mark);
      VS.layers.overlay.batchDraw();
    }
  } else {
    parts.push(plural(dist,'case'));
    if (!_aimOpt.friendlyOnly && !_aimOpt.isHeal && !_aimOpt.isEnchant && !_aimOpt.isRegen
        && tokenRelationTone(src,token) === 'friendly') parts.push('Même camp');
  }
  label.textContent = parts.join(' · ');
  label.title = label.textContent;
}

function _targetIssue(src, tgt, opt) {
  if (src.id === tgt.id && ['push','pull'].includes(opt.mods?.deplacement?.mode)) return 'Choisis un autre pion.';
  return directTargetIssue(opt, tgt, src.id === tgt.id, _tokenAttackDistance(src, tgt, opt.portee ?? 1));
}

function _isAimTargetInRange(srcId, tgtId, opt) {
  const src = VS.tokens[srcId]?.data, tgt = VS.tokens[tgtId]?.data;
  if (!src || !tgt || src.pageId !== VS.activePage?.id || tgt.pageId !== src.pageId
      || !_canControlToken(src) || (!STATE.isAdmin && (src.visible === false || tgt.visible === false || !VS.tokens[tgtId].shape?.isVisible()))) {
    showNotif('Le lanceur ou la cible n’est plus disponible sur cette scène.', 'warning');
    return false;
  }
  const problem = _targetIssue(src, tgt, opt);
  if (problem) showNotif(problem, 'warning');
  return !problem;
}

// Cible choisie → on injecte l'option dans le cache et on rejoint le flux de lancer existant
// (jet simple, ou ciblage zone/multi qui gèrent ensuite leur propre HUD).
function _resolveAim(srcId, tgtId, opt) {
  _atkOptsCache[`${srcId}__${tgtId}`] = [opt];
  _clearAim();
  _clearTargetRings();
  _setTargetRing(tgtId, _targetTone(srcId, tgtId, !!(opt.isHeal || opt.isEnchant || opt.isRegen)));
  _vttPickOpt(srcId, tgtId, 0);
}

function _clearAim() {
  if (!_aimOpt && !_aimSrcId) return;
  _resetAimPreview();
  _aimOpt = null; _aimSrcId = null;
  const hud = document.getElementById('vtt-aim-hud');
  hud?.remove();
  _clearHL();
}

function _aimCancel() {
  const sid = _aimSrcId;
  _clearAim();
  const d = VS.tokens[sid]?.data;   // restaure les portées de sélection normales
  if (d && _canControlToken(d)) {
    _showMoveRange(d);
    _showAttackRange(d);
    _setAttackRing(sid, true);
    VS.layers.token?.batchDraw();
    if (_vttReturnToActions()) return;
  }
  showNotif('Visée annulée', 'info');
}

// ── Portée de mouvement ─────────────────────────────────────────────
const RANGE_PATH_MODE_KEY = 'vtt-range-contourner';
let _preferDetour = lsJson.get(RANGE_PATH_MODE_KEY, 0) === 1;
const _rangePathMode = () => _preferDetour ? 'path' : 'line';

function _setRangeDetour(id, active) {
  _preferDetour = active;
  lsJson.set(RANGE_PATH_MODE_KEY, active ? 1 : 0);
  _refreshRanges(id, VS.tokens[id]?.data);
}

function _rangeWalls() {
  return (VS.activePage?.walls || []).filter(wall => wall && vttWallState(wall).blocksMovement);
}

function _rangeCellAtPointer() {
  const pos = VS.stage?.getPointerPosition?.();
  if (!pos) return null;
  const world = _stageToWorld(pos);
  return { c: Math.floor(world.x / CELL), r: Math.floor(world.y / CELL) };
}

// Les mêmes sommets servent à l'aplat, au liseré et au contraste. Un seul tracé
// par zone, y compris si un mur y découpe une enclave ou plusieurs îlots.
const _contourCache = new WeakMap();
function _rangeLoops(cells) {
  let loops = _contourCache.get(cells);
  if (!loops) {
    loops = rangeContour(cells);
    _contourCache.set(cells,loops);
  }
  return loops;
}

function _traceRange(ctx, loops, unit) {
  const corner = Math.min(CELL*.15, 5*unit);
  ctx.beginPath();
  for (const loop of loops) {
    if (loop.length < 3) continue;
    const last = loop[loop.length-1];
    ctx.moveTo((last[0]+loop[0][0])*CELL*.5, (last[1]+loop[0][1])*CELL*.5);
    for (let i=0; i<loop.length; i++) {
      const [x,y] = loop[i], prev = loop[i-1] || last, next = loop[i+1] || loop[0];
      ctx.lineTo(x*CELL+Math.sign(prev[0]-x)*corner, y*CELL+Math.sign(prev[1]-y)*corner);
      ctx.quadraticCurveTo(x*CELL, y*CELL,
        x*CELL+Math.sign(next[0]-x)*corner, y*CELL+Math.sign(next[1]-y)*corner);
    }
    ctx.closePath();
  }
}

function _rangeInkUnit() {
  return Math.min(3, 1/Math.max(.1, VS.stage.scaleX()));
}

function _rangeDrawCells(cells, fill, { hatch = false, track = _moveHL } = {}) {
  const loops = _rangeLoops(cells);
  if (!loops.length) return null;
  let left=Infinity, right=-Infinity, top=Infinity, bottom=-Infinity;
  if (hatch) for (const loop of loops) for (const [x,y] of loop) {
    left=Math.min(left,x*CELL); right=Math.max(right,x*CELL);
    top=Math.min(top,y*CELL); bottom=Math.max(bottom,y*CELL);
  }
  const shape = new window.Konva.Shape({
    name:hatch ? 'range-obstacle' : 'range-surface', listening:false,
    sceneFunc(ctx) {
      const unit = _rangeInkUnit();
      ctx.save();
      _traceRange(ctx,loops,unit);
      ctx.setAttr('fillStyle', fill);
      ctx.fill();
      if (hatch) {
        ctx.clip();
        ctx.beginPath();
        const rise=bottom-top;
        for (let x=left-rise; x<right; x+=8*unit) {
          ctx.moveTo(x,bottom); ctx.lineTo(x+rise,top);
        }
        ctx.setAttr('strokeStyle','rgba(216,226,240,.3)');
        ctx.setAttr('lineWidth',1.25*unit); ctx.stroke();
      }
      ctx.restore();
    },
  });
  VS.layers.grid.add(shape); track.push(shape);
  return shape;
}

function _rangeDrawContour(cells, stroke, width, dash = [], opacity = 1) {
  return _rangeStroke(_rangeLoops(cells), stroke, width, _moveHL, dash, opacity);
}

function _rangeStroke(loops, stroke, width, track, dash = [], opacity = 1) {
  if (!loops.length) return null;
  const shape = new window.Konva.Shape({
    name:'range-edge', listening:false,
    sceneFunc(ctx) {
      const unit = _rangeInkUnit();
      ctx.save();
      ctx.setAttr('strokeStyle', stroke);
      ctx.setAttr('lineWidth', width*unit);
      ctx.setAttr('globalAlpha', opacity);
      ctx.setAttr('lineJoin', 'round');
      ctx.setAttr('lineCap', 'round');
      ctx.setLineDash(dash.map(d=>d*unit));
      _traceRange(ctx,loops,unit);
      ctx.stroke();
      ctx.restore();
    },
  });
  VS.layers.grid.add(shape); track.push(shape);
  return shape;
}

function _rangeWithFootprint(cells, from, dims) {
  const union=new Set(cells);
  for(let x=0;x<dims.w;x++) for(let y=0;y<dims.h;y++) union.add(`${from.col+x},${from.row+y}`);
  return union;
}

function _rangeDisplayMap(cells, dims, kinds) {
  const display = new Map();
  for (const cell of cells.values()) {
    if (!kinds.has(cell.kind)) continue;
    for (let x = 0; x < dims.w; x++) for (let y = 0; y < dims.h; y++) {
      const c = cell.c + x, r = cell.r + y, key = `${c},${r}`;
      const score = Math.abs(x - (dims.w - 1) / 2) + Math.abs(y - (dims.h - 1) / 2);
      const previous = display.get(key);
      if (!previous || score < previous.score || (score === previous.score && cell.cost < previous.cell.cost)) {
        display.set(key, { cell, score });
      }
    }
  }
  return display;
}

function _rangeHitNode(displayMap, onPick) {
  const K = window.Konva;
  if (!displayMap.size) return null;
  const squares = Array.from(displayMap.keys(),key=>key.split(',').map(Number));
  const node = new K.Shape({
    sceneFunc() {},
    hitFunc(ctx, shape) {
      ctx.beginPath();
      for (const [c, r] of squares) {
        ctx.rect(c * CELL, r * CELL, CELL, CELL);
      }
      ctx.closePath(); ctx.fillStrokeShape(shape);
    },
    name:'vtt-range-hit', fill:'#000', listening:true,
  });
  node.on('click tap', async event => {
    if (!_mapPress(event) || _suppressNextClick) { _suppressNextClick = false; return; }
    const point = _rangeCellAtPointer(); if (!point) return;
    const record = displayMap.get(`${point.c},${point.r}`); if (!record) return;
    event.cancelBubble = true;
    await onPick(record.cell, event);
  });
  VS.layers.grid.add(node); _moveHL.push(node);
  return node;
}

function _rangePathClear(path, walls, token = null) {
  const dims=token?_tokenDims(token):{w:1,h:1};
  for (let i = 1; i < path.length; i++) {
    const [aC, aR] = path[i - 1], [bC, bR] = path[i];
    for(let x=0;x<dims.w;x++) for(let y=0;y<dims.h;y++) {
      if (rangeWallHit(aC+x+.5,aR+y+.5,bC+x+.5,bR+y+.5,walls)) return false;
    }
  }
  return true;
}

function _rangeFootprintWallHit(token,cell,walls) {
  const dims=_tokenDims(token); let nearest=null;
  for(let x=0;x<dims.w;x++) for(let y=0;y<dims.h;y++) {
    const hit=rangeWallHit(token.col+x+.5,token.row+y+.5,cell.c+x+.5,cell.r+y+.5,walls);
    if(hit&&(!nearest||hit.t<nearest.t)) nearest=hit;
  }
  return nearest;
}

function _rangeRoute(token, cell, walls) {
  const candidates = [
    rangeStairs(token.col, token.row, cell.c, cell.r),
    ...rangeLPaths(token.col, token.row, cell.c, cell.r),
  ];
  const direct=candidates.find(path => _rangePathClear(path, walls, token));
  if (direct) return direct;
  if (cell.path && _rangePathClear(cell.path,walls,token)) return cell.path;
  if (_rangeState) {
    const fallback = rangeDestination({ token:{...token,..._tokenDims(token)}, cols:VS.activePage.cols, rows:VS.activePage.rows,
      remaining:cell.cost, walls, mode:'path' }, cell.c, cell.r);
    if (fallback?.path) return fallback.path;
  }
  return candidates[0];
}

function _rangeRemovePreview({ replacing = false, projected = false } = {}) {
  const state = _rangeState;
  if (!state) return;
  _rangeTouchPreviewKey = null;
  for (const node of state.previewNodes) node.destroy();
  state.previewNodes.length = 0;
  if (!replacing || state.pill?.classList.contains('with-choice')) {
    state.pill?.remove();
    state.pill = null;
  }
  if (!!state.projected !== projected) {
    for (const node of state.attackNodes || []) node.visible(!projected);
    state.projected = projected;
  }
}

function _rangePlacePill(c, r, html, tone = '', state = _rangeState, action = null) {
  const stage = VS.stage, wrap = stage?.container();
  if (!wrap || !state) return;
  const pill = state.pill || document.createElement('div');
  pill.className = `vtt-range-pill theme-night ${tone}`;
  if (action) {
    pill.classList.add('with-choice');
    pill.innerHTML = `<span>${html}</span>
      <button type="button" class="vtt-range-go">${_esc(action.label)}</button>
      <button type="button" class="vtt-range-cancel" aria-label="Annuler le trajet">${_vttToolIcon('x')}</button>`;
    pill.addEventListener('click', event => {
      event.stopPropagation();
      if (_rangeState !== state || state.pill !== pill) return;
      if (event.target.closest('.vtt-range-cancel')) _rangeRemovePreview();
      else if (event.target.closest('.vtt-range-go')) void action.run();
    });
  } else if (pill.dataset.hint !== html) {
    pill.innerHTML = html;
    pill.dataset.hint = html;
  }
  if (!pill.isConnected) wrap.appendChild(pill);
  const cell = CELL*stage.scaleX();
  const x = stage.x()+(c+.5)*cell, y = stage.y()+r*cell;
  const w = pill.offsetWidth, h = pill.offsetHeight;
  const scene = wrap.getBoundingClientRect();
  const avoid = [];
  for (const el of document.querySelectorAll('#vtt-tool-rail, .vtt-range-legend:not(.see-through), .vtt-camera, #vtt-actor-tray, #vtt-slide-edge, #vtt-inspector[data-token-id] .vtt-fiche, #vtt-action-hud.show, #vtt-mini-panel.open')) {
    const rect = el.getBoundingClientRect();
    if (rect.height && rect.width) avoid.push({
      left:rect.left-scene.left, right:rect.right-scene.left, top:rect.top-scene.top,bottom:rect.bottom-scene.top,
    });
  }
  for (const {shape} of Object.values(VS.tokens)) {
    if (!shape?.isVisible()) continue;
    const px = stage.x()+shape.x()*stage.scaleX(), py = stage.y()+shape.y()*stage.scaleY();
    const radius = cell*.54;
    avoid.push({left:px-radius,right:px+radius,top:py-radius,bottom:py+radius+7});
  }
  const pos = rangeHintPosition({x,y,cell,w,h,width:stage.width(),height:stage.height(),avoid});
  pill.style.left = `${pos.x}px`;
  pill.style.top = `${pos.y}px`;
  state.pill = pill;
}

function _rangeTokenAt(c, r, sourceId) {
  const entries=Object.values(VS.tokens || {}).filter(candidate => {
    const target=candidate?.data;
    if (!target || target.id === sourceId || target.pageId !== VS.activePage?.id) return false;
    if (!candidate.shape?.isVisible?.()) return false;
    const dims = _tokenDims(target);
    return c >= target.col && c < target.col + dims.w && r >= target.row && r < target.row + dims.h;
  });
  // Le camp opposé dépend aussi du pion du MJ (ennemi ou allié).
  const source = VS.tokens[sourceId]?.data;
  const entry=entries.find(candidate => tokenRelationTone(source,candidate.data)==='hostile') || entries[0];
  return entry?.data || null;
}

function _rangeOccupiedCells(exceptIds = []) {
  const occupied = new Set();
  Object.values(VS.tokens || {}).forEach(entry => {
    const token = entry?.data; if (!token || exceptIds.includes(token.id) || token.pageId !== VS.activePage?.id) return;
    if (!entry.shape?.isVisible?.()) return;
    const dims = _tokenDims(token);
    for (let x = 0; x < dims.w; x++) for (let y = 0; y < dims.h; y++) occupied.add(`${token.col + x},${token.row + y}`);
  });
  return occupied;
}

// Une seule forme pour l'itinéraire, quelle que soit sa longueur. Les points
// avant et après le passage en course restent distincts en vue d'ensemble.
function _rangePreviewPath(token, cell, path, tone = '', state = _rangeState) {
  const K = window.Konva, nodes = state.previewNodes;
  const dims = _tokenDims(token), ox = dims.w/2, oy = dims.h/2;
  const points = path.map(([c,r]) => [(c+ox)*CELL,(r+oy)*CELL]);
  const color = tone === 'blocked' ? '#ff8178' : tone ? '#bac5d2' : '#9dd2ff';
  const route = new K.Shape({ name:'move-path', listening:false, sceneFunc(ctx) {
    const unit = _rangeInkUnit(), sprint = !tone && cell.kind === 'course';
    ctx.save();
    ctx.setAttr('lineCap','round');
    ctx.setAttr('lineJoin','round');
    ctx.beginPath();
    points.forEach(([x,y],i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
    ctx.setAttr('strokeStyle','rgba(5,8,14,.72)');
    ctx.setAttr('lineWidth',5*unit); ctx.stroke();
    if (tone) ctx.setLineDash([5*unit,4*unit]);
    ctx.setAttr('strokeStyle',color); ctx.setAttr('lineWidth',2*unit); ctx.stroke();
    ctx.setLineDash([]);
    if (sprint) {
      // La portion qui consomme la Course commence après le dernier pas normal.
      ctx.beginPath();
      const last = Math.max(0, Math.min(points.length-1, Math.floor(state.remaining)));
      ctx.moveTo(...points[last]);
      for (let i=last+1; i<points.length; i++) ctx.lineTo(...points[i]);
      ctx.setAttr('strokeStyle','#ffd180'); ctx.setAttr('lineWidth',2.4*unit); ctx.stroke();
    }
    if (!tone) for (let i=0; i<points.length-1; i++) {
      const [x,y] = points[i];
      const join = sprint && i === state.remaining;
      ctx.beginPath();
      if (join) {
        const d=5*unit;
        ctx.moveTo(x,y-d); ctx.lineTo(x+d,y); ctx.lineTo(x,y+d); ctx.lineTo(x-d,y); ctx.closePath();
      } else ctx.arc(x,y,(i ? 2.8 : 4.5)*unit,0,Math.PI*2);
      ctx.setAttr('fillStyle',sprint && i >= state.remaining ? '#ffd180' : '#deefff'); ctx.fill();
      ctx.setAttr('strokeStyle','#162239'); ctx.setAttr('lineWidth',1.4*unit); ctx.stroke();
    }
    ctx.restore();
  }});
  VS.layers.grid.add(route); nodes.push(route);
  if (tone || state.drag) return;
  // Ne pas cloner la fiche Konva complète, ses effets et ses écouteurs à
  // chaque case traversée : seule l'image est utile au point d'arrivée.
  const ghost = new K.Group({ name:'move-destination', x:(cell.c+ox)*CELL, y:(cell.r+oy)*CELL, listening:false, opacity:.86 });
  const radius = 26*Math.min(dims.w,dims.h);
  ghost.add(new K.Circle({ radius, fill:'#102034', stroke:'#101a28', strokeWidth:6*_rangeInkUnit() }));
  const portrait = VS.tokens[token.id]?.shape?.findOne('.portrait');
  if (portrait) ghost.add(portrait.clone({listening:false}));
  ghost.add(new K.Circle({ radius, stroke:cell.kind === 'course' ? '#ffd180' : color, strokeWidth:2*_rangeInkUnit() }));
  VS.layers.grid.add(ghost); nodes.push(ghost);
}

let _dragRoute = null;
function _clearDragRoute() {
  if (!_dragRoute) return;
  _dragRoute.pill?.remove();
  _dragRoute.previewNodes.forEach(node => node.destroy());
  VS.layers.grid?.batchDraw();
  _dragRoute = null;
}

function _describeMove(cost, budget, course, extra = '') {
  const remaining = Math.max(0, budget.remaining + (course ? budget.courseExtra : 0) - cost);
  const title = course ? '<strong>Course</strong> · ' : '';
  const meters = (cost * CELL_M).toLocaleString('fr-FR');
  return `${title}<b>${plural(cost, 'case')}</b> · ${meters} m${budget.limited ? ` · reste <b>${remaining}</b>` : ''}${extra}`;
}

function _previewDragRoute(token, c, r) {
  const key = `${token.id}|${c}|${r}`;
  if (_dragRoute?.key === key) return;
  _clearDragRoute();
  if (token.col === c && token.row === r) return;
  const budget = _moveBudget(token);
  const cell = _movementDestination(token,c,r,{includeCourse:true});
  const blocked = !cell || cell.kind === 'blocked';
  const course = cell?.kind === 'course';
  const route = blocked ? [[token.col,token.row],[c,r]] : cell.path;
  _dragRoute = { key, ...budget, previewNodes:[], drag:true };
  _rangePreviewPath(token,cell || {c,r},route,blocked ? 'blocked' : '',_dragRoute);
  const text = blocked ? (cell ? 'Passage bloqué' : 'Hors de portée') : _describeMove(cell.cost,budget,course);
  _rangePlacePill(c+(_tokenDims(token).w-1)/2, r, text, blocked ? 'warn' : course ? 'course' : '', _dragRoute);
  VS.layers.grid.batchDraw();
}

function _rangeWeaponMeta(token) {
  return actionReach(_buildAttackOptions(token));
}

// Les repères de portée appartiennent à la grille, pas aux groupes des
// pions. Ils restent sous le brouillard, sans invalider tous les portraits
// et leur surface de détection quand on change de case.
function _rangeReachableFrom(source, weaponRange, extendedRange = 0, track = _moveHL, focus = null) {
  if (!weaponRange && !extendedRange && !focus) return 0;
  let inRange = 0;
  const targets = [];
  function updateTargets() {
    inRange = targets.length = 0;
    for (const {data:target, shape} of Object.values(VS.tokens)) {
      if (!target || (focus && focus.id !== target.id) || target.id === source.id || target.pageId !== VS.activePage?.id
          || !shape?.isVisible() || tokenRelationTone(source,target) !== 'hostile') continue;
      const direct = weaponRange > 0 && _tokenAttackDistance(source, target, weaponRange) <= weaponRange;
      if (direct) inRange++;
      if (focus?.id === target.id) targets.push([target.id,focus.tone]);
      else if (direct) targets.push([target.id,'weapon']);
      else if (extendedRange > weaponRange && _tokenAttackDistance(source, target, extendedRange) <= extendedRange)
        targets.push([target.id,'extended']);
    }
  }
  updateTargets();
  if (track === _moveHL && _rangeState) _rangeState.updateTargets = updateTargets;
  else if (!targets.length) return inRange;
  const marks = new window.Konva.Shape({
    name:'range-targets', listening:false,
    sceneFunc(ctx) {
      ctx.save();
      ctx.setAttr('lineWidth',2.5);
      ctx.setAttr('lineJoin','round');
      for (const [id,tone] of targets) {
        const entry = VS.tokens[id];
        if (!entry?.shape?.isVisible() || entry.data.pageId !== VS.activePage?.id) continue;
        const {col,row} = entry.data, {w,h} = _tokenDims(entry.data);
        const outside = tone === 'outside', extra = tone === 'extended';
        ctx.setAttr('strokeStyle',outside?'#94a3b8':extra?'#a78bfa':'#fb7185');
        ctx.setAttr('fillStyle',outside?'rgba(148,163,184,.035)':extra?'rgba(167,139,250,.08)':'rgba(239,68,68,.08)');
        ctx.setLineDash(outside?[4,4]:extra?[7,4]:[]);
        ctx.beginPath();
        ctx.rect(col*CELL+2,row*CELL+2,w*CELL-4,h*CELL-4);
        ctx.fill(); ctx.stroke();
      }
      ctx.restore();
    },
  });
  VS.layers.grid.add(marks); track.push(marks);
  return inRange;
}

function _rangeHoverMove(cell, action = null) {
  const state = _rangeState; if (!state) return;
  _rangeRemovePreview({replacing:true, projected:cell.kind !== 'blocked'});
  const { token, walls, weaponRange } = state;
  if (cell.kind === 'blocked') {
    const path = _rangePathMode()==='line'
      ? [[token.col,token.row],[cell.c,cell.r]]
      : (cell.path || rangeStairs(token.col, token.row, cell.c, cell.r));
    _rangePreviewPath(token, cell, path, _rangePathMode()==='path' ? 'too-far' : 'blocked');
    if (_rangePathMode() === 'line') {
      const hit = _rangeFootprintWallHit(token,cell,walls);
      if (hit) {
        const K = window.Konva;
        const ring = new K.Circle({ x: hit.x * CELL, y: hit.y * CELL, radius: 8, fill: '#1b0b0e', stroke: '#f87171', strokeWidth: 1.5, listening: false });
        const crossA = new K.Line({ points: [(hit.x * CELL)-4,(hit.y * CELL)-4,(hit.x * CELL)+4,(hit.y * CELL)+4], stroke:'#fecaca', strokeWidth:2, listening:false });
        const crossB = new K.Line({ points: [(hit.x * CELL)+4,(hit.y * CELL)-4,(hit.x * CELL)-4,(hit.y * CELL)+4], stroke:'#fecaca', strokeWidth:2, listening:false });
        VS.layers.grid.add(ring, crossA, crossB); state.previewNodes.push(ring, crossA, crossB);
      }
    }
    _rangePlacePill(cell.c+(_tokenDims(token).w-1)/2,cell.r,state.mode === 'path'
      ? `Aucun passage en ${plural(state.remaining + state.courseExtra, 'case')}`
      : action ? 'Trajet bloqué' : 'Trajet bloqué · Essaie « Contourner »', 'warn', state, action);
    VS.stage.container().style.cursor = 'not-allowed';
    return;
  }
  const path = _rangeRoute(token, cell, walls);
  _rangePreviewPath(token, cell, path);
  const from = {...token,col:cell.c,row:cell.r};
  if (weaponRange > 0) {
    const dims=_tokenDims(token);
    const loops = rangeAttackOutline({ from, dims, range:weaponRange,
      cols:VS.activePage.cols, rows:VS.activePage.rows });
    _rangeStroke(loops,'rgba(5,8,14,.55)',4.2,state.previewNodes);
    _rangeStroke(loops,'#f87171',1.9,state.previewNodes);
  }
  const weaponTargets = _rangeReachableFrom(from,weaponRange,0,state.previewNodes);
  const cost = Number(cell.cost) || path.length - 1;
  const targets = weaponTargets ? `<small>${plural(weaponTargets, 'cible')} à portée · ${_esc(state.weaponLabel || 'Arme')}</small>` : '';
  _rangePlacePill(cell.c+(_tokenDims(token).w-1)/2,cell.r,_describeMove(cost,state,cell.kind === 'course',targets),cell.kind === 'course' ? 'course' : '', state, action);
  VS.stage.container().style.cursor = 'pointer';
}

function _rangeHoverEnemy(target) {
  const state = _rangeState; if (!state) return;
  // Revenir systématiquement aux portées du token sélectionné. Le survol d'une
  // cible renseigne son accessibilité mais ne déplace ni les contours, ni un
  // fantôme, ni la zone de mouvement vers une case d'approche.
  _rangeRemovePreview();
  if (!state.weaponRange) return;
  const approach = rangeApproach({ token:{...state.token,..._tokenDims(state.token)}, target:{...target,..._tokenDims(target)}, cells:state.moveCells,
    range:state.weaponRange, occupied:_rangeOccupiedCells([state.token.id]) });
  const distance = _tokenAttackDistance(state.token,target,state.weaponRange);
  const reach = `<small>${_esc(state.weaponLabel)} · ${state.weaponRange} c${state.extendedRange>state.weaponRange
    ? ` · ${_esc(state.extendedLabel)} · ${state.extendedRange} c` : ''}</small>`;
  if (approach?.now) {
    _rangePlacePill(target.col+(_tokenDims(target).w-1)/2, target.row, `À portée · <b>${plural(distance,'case')}</b>${reach}`, 'hostile');
    return;
  }
  if (!approach?.best) {
    _rangeReachableFrom(state.token,0,0,state.previewNodes,{id:target.id,tone:'outside'});
    _rangePlacePill(target.col+(_tokenDims(target).w-1)/2, target.row, `Hors de portée · <b>${plural(distance,'case')}</b>${reach}`, 'hostile');
    return;
  }
  const best = approach.best;
  _rangeReachableFrom(state.token,0,0,state.previewNodes,{id:target.id,tone:'weapon'});
  _rangePlacePill(target.col+(_tokenDims(target).w-1)/2, target.row, best.kind === 'course'
    ? `En courant · <b>${plural(best.cost,'case')}</b>${reach}`
    : `Approche · <b>${plural(best.cost,'case')}</b>${reach}`, best.kind === 'course' ? 'course' : 'hostile');
}

function _rangePositionsChanged() {
  const state = _rangeState;
  if (!state || !VS.stage) return;
  state.updateTargets?.();
  VS.layers.grid.batchDraw();
  if (state.pill?.classList.contains('with-choice')) {
    if (_rangeTouchPreviewKey) {
      const [c,r] = _rangeTouchPreviewKey.split(',').map(Number);
      if (_rangeTokenAt(c,r,state.token.id)) _rangeRemovePreview();
    }
    return;
  }
  if (!_rangeHoverKey || state.overOrigin) return;
  _rangeHoverKey = null;
  if (!_rangeHoverFrame) _rangeHoverFrame = requestAnimationFrame(state.paintHover);
}

function _cancelRangeHover() {
  if (_rangeHoverFrame) cancelAnimationFrame(_rangeHoverFrame);
  _rangeHoverFrame = 0;
}

function _rangeBindHover() {
  if (!VS.stage) return;
  _cancelRangeHover();
  VS.stage.off('mousemove.vttRange touchmove.vttRange mouseleave.vttRange');
  function paintHover() {
    _rangeHoverFrame = 0;
    if (!VS.stage || _middlePanActive || window.Konva?.isDragging?.()) return;
    const point = _rangeCellAtPointer(); if (!point || !_rangeState || _rangeState.overOrigin) return;
    const key = `${point.c},${point.r}`;
    const legend = _rangeState.legend;
    if (legend) {
      const cursor = VS.stage.getPointerPosition();
      const near = cursor && cursor.x>=legend.offsetLeft-3 && cursor.x<=legend.offsetLeft+legend.offsetWidth+3
        && cursor.y>=legend.offsetTop-3 && cursor.y<=legend.offsetTop+legend.offsetHeight+3;
      legend.classList.toggle('see-through', !!near);
    }
    if (_rangeHoverKey === key) return;
    const hoveredToken = _rangeTokenAt(point.c, point.r, _rangeState.token.id);
    _rangeHoverKey = key;
    if (hoveredToken) {
      if (tokenRelationTone(_rangeState.token,hoveredToken)==='hostile') _rangeHoverEnemy(hoveredToken);
      else {
        _rangeRemovePreview();
        if (VS.stage) VS.stage.container().style.cursor = '';
      }
      return;
    }
    const blocked = _rangeState.blockedDisplay.get(key)?.cell;
    const move = _rangeState.moveDisplay.get(key)?.cell || _rangeState.courseDisplay.get(key)?.cell;
    if (blocked) _rangeHoverMove(blocked);
    else if (move) _rangeHoverMove(move);
    else { _rangeRemovePreview(); VS.stage.container().style.cursor = ''; }
  }
  _rangeState.paintHover = paintHover;
  VS.stage.on('mousemove.vttRange touchmove.vttRange', event => {
    if (_rangeHoverFrame || _middlePanActive || event.evt?.buttons || event.evt?.touches?.length > 1) return;
    _rangeHoverFrame = requestAnimationFrame(paintHover);
  });
  VS.stage.on('mouseleave.vttRange', () => {
    _cancelRangeHover();
    _rangeHoverKey = null;
    _rangeState?.legend?.classList.remove('see-through');
    _rangeRemovePreview();
    if (VS.stage) VS.stage.container().style.cursor = '';
  });
}

// S'il y a une marge à côté du plan, y ranger la légende. Sur la carte,
// seule la commande de trajet intercepte le clic et jamais le texte.
function _rangeLegendLayout() {
  const box = _rangeState?.legend;
  if (!box || !VS.stage) return;
  const aside = VS.stage.x() >= 195 && VS.stage.height() >= 380 && VS.stage.width() >= 820;
  if (box.classList.contains('aside') !== aside) box.classList.toggle('aside',aside);
}

function _rangeLegend() {
  const state = _rangeState, wrap = VS.stage?.container();
  if (!state || !wrap) return;
  const item = (tone,label,value) => `<span class="vtt-range-key vtt-range-${tone}">
    <i aria-hidden="true" class="vtt-range-swatch ${tone}"></i><span>${_esc(label)}</span>${tone === 'move' ? '<span class="vtt-move-short" aria-label="Déplacement">Dépl.</span>' : ''}<b>${value}</b></span>`;
  const parts = [item('move','Déplacement',`${state.remaining}/${state.movementMaximum} c`)];
  if (state.courseDisplay.size) parts.push(item('course','Course',`+${state.courseExtra} c`));
  if (state.weaponRange) parts.push(item('weapon',state.weaponLabel || 'Arme',`${state.weaponRange} c`));
  if (state.extendedRange > state.weaponRange) parts.push(item('extended',state.extendedLabel,`${state.extendedRange} c`));
  if (state.blockedDisplay.size) parts.push(item('blocked','Bloqué',''));
  const routeActive = state.mode==='path';
  const route = state.walls.length ?
    `<button type="button" class="vtt-range-route ${routeActive ? 'active' : ''}" aria-pressed="${routeActive}"
        aria-label="Contourner les obstacles" title="${routeActive ? 'Reprendre le trajet direct' : 'Contourner les obstacles et décompter le trajet réel'}">
      ${_vttToolIcon('route')}<span>Contourner</span><i aria-hidden="true"></i>
    </button>` : '';
  const legend = document.createElement('div'); legend.className = 'vtt-range-legend theme-night';
  legend.innerHTML = parts.join('') + route;
  legend.querySelector('button')?.addEventListener('click', event => {
    event.stopPropagation();
    _setRangeDetour(state.token.id, !routeActive);
    if (!event.detail) _rangeState?.legend?.querySelector('button')?.focus({preventScroll:true});
  });
  wrap.appendChild(legend); state.legend = legend;
  _rangeLegendLayout();
}

function _rangeOriginMarker(token) {
  const origin = _getCombatMoveOrigin(token), round = VS.session?.combat?.round ?? 0;
  if (!origin || origin.round !== round || origin.pageId !== (token.pageId || VS.activePage?.id)) return;
  const K = window.Konva, dims = _tokenDims(token);
  const x = (origin.col + dims.w / 2) * CELL, y = (origin.row + dims.h / 2) * CELL;
  const trail = new K.Line({ points:[x,y,(token.col+dims.w/2)*CELL,(token.row+dims.h/2)*CELL], stroke:'rgba(203,213,225,.35)', strokeWidth:1.6, dash:[2,5], listening:false });
  // Le repère reste SOUS les pions : un occupant de l'ancienne case doit
  // pouvoir être visé. L'annulation reste aussi disponible au pupitre.
  const marker = new K.Group({ x, y, listening:true });
  const occupied = () => _rangeTokenAt(origin.col,origin.row,token.id);
  marker.add(new K.Circle({ radius:23, fill:'rgba(5,8,14,.4)', stroke:'rgba(203,213,225,.7)', strokeWidth:1.5, dash:[4,3] }));
  marker.add(new K.Path({ data:'M-10 0L-3 -7M-10 0L-3 7M-9 0H2Q10 0 10 8',
    stroke:'#e2e8f0', strokeWidth:2.6, lineCap:'round', lineJoin:'round', listening:false }));
  marker.on('mouseenter', () => {
    if (!_rangeState || occupied()) return;
    _rangeState.overOrigin = true;
    _rangeRemovePreview();
    _rangePreviewPath(token,{c:origin.col,r:origin.row},[[token.col,token.row],[origin.col,origin.row]]);
    _rangePlacePill(origin.col+(dims.w-1)/2, origin.row, `↶ Revenir au départ · rend <b>${Math.max(0,(token.movedCells||0)-(origin.movedCells||0))}</b> c${token.bonusMvt > 0 ? ' · annule la Course' : ''}`);
    VS.stage.container().style.cursor='pointer';
  });
  marker.on('mouseleave', () => {
    if (!_rangeState?.overOrigin) return;
    _rangeState.overOrigin = false;
    _rangeHoverKey = null;
    _rangeRemovePreview();
    if (VS.stage) VS.stage.container().style.cursor='';
  });
  marker.on('click tap', event => {
    event.cancelBubble=true;
    if (!_mapPress(event) || _suppressNextClick) { _suppressNextClick=false; return; }
    if (occupied() || VS.tool!=='select' || _zoneCtx || _mtCtx) return;
    void _vttUndoMove(token.id);
  });
  VS.layers.grid.add(trail,marker);
  _moveHL.push(trail, marker);
}

function _showMoveRange(t) {
  _clearHL({ replacingMove:!!VS.activePage });
  if (!VS.activePage) return;
  const moveTokenId = t.id;
  const { baseMovement, remaining, courseExtra, maximum:maxMvt } = _moveBudget(t);
  const dims = _tokenDims(t);
  const {cols,rows}=VS.activePage;
  const walls = STATE.isAdmin ? [] : _rangeWalls();
  const mode = _rangePathMode();
  const moveCells = rangeMoveCells({ token:{...t,...dims}, cols, rows, remaining, courseExtra, walls, mode });
  const moveDisplay = _rangeDisplayMap(moveCells, dims, new Set(['move']));
  const courseDisplay = new Map([..._rangeDisplayMap(moveCells, dims, new Set(['course']))]
    .filter(([key]) => !moveDisplay.has(key)));
  const blockedDisplay = new Map([..._rangeDisplayMap(moveCells, dims, new Set(['blocked']))]
    .filter(([key]) => !moveDisplay.has(key) && !courseDisplay.has(key)));
  const moveKeys = new Set(moveDisplay.keys());
  for (let x=0;x<dims.w;x++) for (let y=0;y<dims.h;y++) moveKeys.add(`${t.col+x},${t.row+y}`);
  moveKeys.forEach(key => { courseDisplay.delete(key); blockedDisplay.delete(key); });
  const courseKeys = new Set(courseDisplay.keys());
  const blockedKeys = new Set(blockedDisplay.keys());
  const weaponMeta = _rangeWeaponMeta(t);
  _rangeState = { token:t, walls, mode, moveCells, moveDisplay, courseDisplay, blockedDisplay,
    remaining, baseMovement, limited:!STATE.isAdmin && !!VS.session?.combat?.active, movementMaximum:maxMvt, courseExtra, ...weaponMeta,
    weaponLabel:weaponMeta.weapon?.label || weaponMeta.weapon?.name || 'Arme', previewNodes:[] };
  if (courseKeys.size) {
    // Une limite discontinue, pas de pastille sur chaque case du décor.
    const allMoves = new Set([...moveKeys,...courseKeys]);
    _rangeDrawCells(courseKeys,'rgba(239,169,63,.095)');
    _rangeDrawContour(allMoves, 'rgba(20,14,9,.68)', 3.8, [5,6]);
    _rangeDrawContour(allMoves, '#ffd180', 1.6, [5,6]);
  }
  if (blockedKeys.size) _rangeDrawCells(blockedKeys, 'rgba(22,29,43,.52)', { hatch:true });
  _rangeDrawCells(moveKeys, 'rgba(44,135,255,.19)');
  _rangeDrawContour(moveKeys, 'rgba(6,16,34,.78)', 4);
  _rangeDrawContour(moveKeys, '#7eb0ff', 1.6, [], .98);
  const confirmMove = async cell => {
    const moveToken = VS.tokens[moveTokenId]?.data;
    if (!moveToken || !_canControlToken(moveToken)) { _clearHL(); showNotif('Tu ne peux pas déplacer ce token.','info'); return; }
    if (VS.selected !== moveTokenId || moveToken.pageId !== VS.activePage?.id || VS.tool !== 'select' || _zoneCtx || _mtCtx || _aimOpt) return;
    await _moveTo(moveTokenId, cell.c, cell.r, cell.kind === 'course');
  };
  const previewTouch = cell => {
    _rangeHoverMove(cell, { label:cell.kind === 'course' ? 'Courir' : 'Déplacer', run:() => confirmMove(cell) });
    _rangeTouchPreviewKey = `${cell.c},${cell.r}`;
  };
  const chooseMove = async (cell, event) => {
    if (_zoneCtx) { event.cancelBubble=true; _zoneClickAction(_mapWorldPoint(event)); return; }
    if (_mtCtx) { event.cancelBubble=true; return; }
    const touch = event.type === 'tap' || event.evt?.pointerType === 'touch';
    const key = `${cell.c},${cell.r}`;
    if (cell.kind === 'blocked') {
      // Un appui sur une case hachurée ne doit pas abandonner le pion.
      const detour = touch && mode === 'line' ? { label:'Contourner', run:() => {
        _setRangeDetour(moveTokenId, true);
        const next = _rangeState?.moveCells.get(key);
        if (!next) return;
        // Afficher le coût recalculé, y compris si le détour impose la Course.
        if (next.kind === 'blocked') _rangeHoverMove(next);
        else previewTouch(next);
      } } : null;
      _rangeHoverMove(cell, detour);
      return;
    }
    if (touch && _rangeTouchPreviewKey !== key) return previewTouch(cell);
    await confirmMove(cell);
  };
  _rangeHitNode(new Map([...moveDisplay, ...courseDisplay, ...blockedDisplay]), chooseMove);
  _rangeOriginMarker(t);
  // La grille de déplacement ne doit pas intercepter une poignée de porte.
  if (VS.layers.walls?.getParent() === VS.layers.grid) VS.layers.walls.moveToTop();
  _rangeBindHover();
  _rangeLegend();
  // Les dessins restent visibles, mais ne capturent plus les clics destinés aux
  // cases bleues. Le token et les autres tokens restent au-dessus et interactifs.
  _setAnnotMovePassthrough(_moveHL.length > 0);
  VS.layers.grid.batchDraw();
}
export function _clearHL({ replacingMove = false } = {}) {
  _cancelRangeHover();
  VS.stage?.off('mousemove.vttRange touchmove.vttRange mouseleave.vttRange');
  _rangeRemovePreview();
  _rangeState?.legend?.remove();
  _rangeState = null; _rangeHoverKey = null; _rangeTouchPreviewKey = null;
  _moveHL.forEach(r=>r.destroy());
  _moveHL=[];
  if (!replacingMove) _setAnnotMovePassthrough(false);
  _clearReachableFootprints();
  if (VS.stage) VS.stage.container().style.cursor='';   // le survol des cases de déplacement le passait à 'pointer'
  VS.layers.grid?.batchDraw();
  VS.layers.token?.batchDraw();
}

/**
 * Refresh immédiat des zones de déplacement + attaque du token sélectionné.
 * Appeler après chaque commit de mouvement pour garder l'interface active.
 * @param {string} id - token id
 * @param {object} [overrideData] - données à jour si l'objet Firestore n'est pas encore mis à jour
 */
function _refreshRanges(id, overrideData, movementOnly = false) {
  if (!id || id !== VS.selected) { _clearHL(); return; }
  const data = overrideData ?? VS.tokens[id]?.data;
  if (!data) { _clearHL(); return; }
  // Un snapshot ne doit jamais réarmer une case cliquable en plein
  // placement/mesure, après une sélection silencieuse ou une perte de contrôle.
  if (_regiePlacement || VS.mapMode || VS.tool !== 'select' || _vttToolPanel || !_canControlToken(data)) {
    _clearHL();
  } else if (_aimOpt && _aimSrcId === id) {
    _showAimRange(id, _aimOpt);
  } else if (!_zoneCtx && !_mtCtx && !_selfCtx && _attackSrc === id) {
    _showMoveRange(data);
    _showAttackRange(data);
  }
  if (!movementOnly || !patchMovementReadout(data)) _renderInspector(data);
  if (movementOnly) {
    // Une seule peinture : les valeurs et les noms changent sur la même
    // image que la position, sans réafficher le calque au frame suivant.
    if (_captionFrame) cancelAnimationFrame(_captionFrame);
    _layoutStacks();
  } else _syncTokenStackVisuals();
}

// ── Signaux de table : un seul document par émetteur, même pour les types nommés.
function _cancelPingHold() {
  clearTimeout(_pingTimer);
  _pingOrigin = null;
  _pingTimer = null;
}
function _holdPing(point, touch = false) {
  _cancelPingHold();
  if (VS.tool !== 'select' || VS.mapMode || _zoneCtx || _mtCtx || _aimOpt || _selfCtx ||
      _regiePlacement || _middlePanActive || _vttToolPanel || !VS.activePage) return;
  const pageId = VS.activePage.id;
  _pingOrigin = point;
  _pingTimer = setTimeout(() => {
    _cancelPingHold();
    if (_marqueeActive || _middlePanActive || VS.tool !== 'select' || VS.activePage?.id !== pageId || document.hidden) return;
    _marqueeOrigin = null;
    if (touch) _tapStart = null;
    else _suppressNextClick = true;
    _emitPing(_stageToWorld(point), 'here');
  }, touch ? 530 : 390);
}

function _vttChooseSignal(kind) {
  if (VS.tool !== 'signal' || !Object.hasOwn(SIGNALS, kind)) return;
  _signalKind = kind;
  _showTableTools(false);
  _signalTarget.innerHTML = `<div><strong>${_esc(SIGNALS[kind].label)}</strong> · Indique un point
    <button type="button" aria-label="Annuler le signal" title="Annuler (Échap)">×</button></div>`;
}

async function _emitPing(point, kind) {
  const uid = STATE.user?.uid;
  if (!uid || !VS.activePage || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
  if (point.x<0 || point.y<0 || point.x>=VS.activePage.cols*CELL || point.y>=VS.activePage.rows*CELL) {
    showNotif('Choisis un point à l’intérieur de la grille.', 'info');
    return;
  }
  const now = Date.now();
  if (now - _signalLast < 450) return;
  _signalLast = now;
  const data = {
    x:point.x, y:point.y, pageId:VS.activePage.id,
    kind, color:SIGNALS[kind].color, signalId:randomId(),
    authorName:STATE.profile?.pseudo || STATE.profile?.prenom || (STATE.isAdmin ? 'MJ' : 'Joueur'),
  };
  _renderPings([{ ...data, id:uid, createdAt:{toMillis:() => now} }]);
  try {
    await setDoc(_pingRef(uid), { ...data, createdAt:serverTimestamp() }, { merge:true });
  } catch (e) {
    _signalLayer?.retract(uid,data.signalId);
    console.warn('[vtt] ping:', e);
    showNotif('Signal non transmis à la table.', 'error');
  }
}
function _renderPings(pings) {
  const now = Date.now();
  for (const ping of pings) {
    const signal = currentSignal(ping, VS.activePage?.id, now);
    if (signal) _signalLayer?.present(signal);
  }
}

// Ne jamais utiliser un jeton masqué (brouillard, coulisses ou autre scène)
// comme source, cible ou obstacle de placement d'une réaction.
function _reactionToken(id) {
  const entry = VS.tokens[id];
  const t = entry?.data;
  return t && t.pageId === VS.activePage?.id && entry.shape?.isVisible()
    && (STATE.isAdmin || t.visible !== false) ? t : null;
}

function _reactionPoints() {
  const points = new Map(), stage = VS.stage;
  if (!stage) return points;
  const scale = stage.scaleX();
  for (const [id,entry] of Object.entries(VS.tokens)) {
    const t = _reactionToken(id);
    if (!t) continue;
    const dim = _tokenDims(t);
    points.set(id,{
      x:Math.round(stage.x()+entry.shape.x()*scale),
      y:Math.round(stage.y()+entry.shape.y()*scale),
      rx:Math.max(9,dim.w*CELL*scale/2), ry:Math.max(9,dim.h*CELL*scale/2),
    });
  }
  return points;
}

export function _showEmoteBubble(tokenId, emoteUrl, emoteName, key, opts = {}) {
  if (_renderedReactions.has(key)) return;
  _renderedReactions.add(key);
  if (_renderedReactions.size > 400) _renderedReactions.delete(_renderedReactions.values().next().value);
  const t = _reactionToken(tokenId);
  if (!t || document.hidden) return;
  const target = _reactionToken(opts.targetTokenId);
  showMapReaction({
    tokenLayer:VS.layers.token, id:tokenId, url:normalizeImageUrl(emoteUrl),
    text:String(emoteName || 'Réaction'), label:_live(t)?.displayName || t.name || 'Réaction',
    color:_emoteTokenColor(t), big:opts.big, count:opts.count,
    targetId:target ? opts.targetTokenId : null, recipient:target ? _live(target)?.displayName || target.name || 'Cible' : '',
    readPositions:_reactionPoints,
  });
}

// Halo de cible pendant le glisser d'une émote (Konva, coords monde).
let _emoteDropHalo = null;
export function _vttEmoteDropHalo(tokenId) {
  const K = window.Konva;
  if (_emoteDropHalo) { _emoteDropHalo.destroy(); _emoteDropHalo = null; }
  const t = _reactionToken(tokenId);
  if (!t || !K || !VS.layers.ping || t.pageId !== VS.activePage?.id) { VS.layers.ping?.batchDraw(); return; }
  const dim = _tokenDims(t);
  const cx = t.col * CELL + dim.w * CELL / 2, cy = t.row * CELL + dim.h * CELL / 2;
  _emoteDropHalo = new K.Circle({ x: cx, y: cy, radius: Math.max(dim.w, dim.h) * CELL * 0.62, stroke: '#ff5a7e', strokeWidth: 3, dash: [7, 6], opacity: 0.9, listening: false });
  VS.layers.ping.add(_emoteDropHalo);
  VS.layers.ping.batchDraw();
}

// Hit-test « écran → token » (glisser d'émote). Position en grille (robuste au
// pan/zoom) plutôt que le DOM : le panneau ne masque pas les tokens.
export function _vttTokenIdAtClient(clientX, clientY) {
  if (!VS.stage) return null;
  const rect = VS.stage.container().getBoundingClientRect();
  if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
  const wp = _stageToWorld({ x: clientX - rect.left, y: clientY - rect.top });
  const col = Math.floor(wp.x / CELL), row = Math.floor(wp.y / CELL);
  const pid = VS.activePage?.id || null;
  for (const id of Object.keys(VS.tokens || {})) {
    const t = _reactionToken(id); if (!t || t.pageId !== pid) continue;
    const dim = _tokenDims(t);
    if (col >= t.col && col < t.col + dim.w && row >= t.row && row < t.row + dim.h) return id;
  }
  return null;
}

// ── Multi-sélection ─────────────────────────────────────────────
function _clearMultiSelect() {
  for (const id of VS.selectedMulti) {
    if (id!==VS.selected) _setSelectionRing(id, false);
  }
  VS.selectedMulti.clear();
  VS.layers.token?.batchDraw();
}

function _showGroupSelection() {
  // Un groupe est une sélection de déplacement, pas un lanceur. Ne pas
  // laisser les anciennes cases bleues lancer une action pour le premier PJ.
  if (VS.selectedMulti.size===1 && !_selectedAnnotIds.size) {
    _select(VS.selectedMulti.values().next().value);
    return;
  }
  if (VS.selected && !VS.selectedMulti.has(VS.selected)) _setSelectionRing(VS.selected, false);
  _cancelTargeting(); _hideActBar();
  _clearTargetRings();
  _setAttackRing(_attackSrc, false);
  _attackSrc=null; VS.selected=null;
  _clearHL();
  _renderInspector(null);
  _syncTokenStackVisuals();
  VS.layers.token?.batchDraw();
}

function _toggleMultiSelect(id) {
  const target = VS.tokens[id]?.data;
  if (!_canControlToken(target)) return;
  if (VS.selected && _canControlToken(VS.tokens[VS.selected]?.data)) VS.selectedMulti.add(VS.selected);
  if (VS.selectedMulti.has(id)) VS.selectedMulti.delete(id);
  else VS.selectedMulti.add(id);
  _setSelectionRing(id, VS.selectedMulti.has(id));
  _showGroupSelection();
}

/** Surbrillance rouge des cases à portée d'attaque de t (sans clear — le caller nettoie). */
function _showAttackRange(t) {
  if (!VS.activePage) return;
  const attackNodeStart=_moveHL.length;
  const meta=_rangeState?.token?.id===t.id?_rangeState:_rangeWeaponMeta(t);
  const { options, weapon, weaponRange, extendedRange } = meta;
  if (!options.length) return;
  const { cols, rows } = VS.activePage;
  const sd = _tokenDims(t);
  const weaponCells = weaponRange ? rangeAttackCells({ from:t, dims:sd, range:weaponRange, cols, rows }) : new Set();
  const extendedAll = extendedRange > weaponRange
    ? rangeAttackCells({ from:t, dims:sd, range:extendedRange, cols, rows }) : new Set();
  const weaponContour=_rangeWithFootprint(weaponCells,t,sd);
  const extendedContour=_rangeWithFootprint(extendedAll,t,sd);
  const extendedCells = new Set([...extendedAll].filter(key => !weaponCells.has(key)));
  const blueCells = new Set([
    ...(_rangeState?.moveDisplay?.keys?.() || []),
    ...(_rangeState?.courseDisplay?.keys?.() || []),
  ]);
  const weaponVeil = new Set([...weaponCells].filter(key => !blueCells.has(key)));
  const extendedVeil = new Set([...extendedCells].filter(key => !blueCells.has(key)));
  _rangeDrawCells(weaponVeil, 'rgba(239,68,68,.08)');
  _rangeDrawContour(weaponContour, 'rgba(5,8,14,.55)', 4.2);
  _rangeDrawContour(weaponContour, '#f87171', 1.9);
  if (extendedCells.size) {
    _rangeDrawCells(extendedVeil, 'rgba(167,139,250,.05)');
    _rangeDrawContour(extendedContour, 'rgba(5,8,14,.55)', 4.2);
    _rangeDrawContour(extendedContour, '#a78bfa', 1.6, [7,5]);
  }
  _rangeReachableFrom(t,weaponRange,extendedRange);
  if (_rangeState) {
    Object.assign(_rangeState, { weaponRange, extendedRange, weaponLabel:weapon?.label || weapon?.name || 'Arme' });
    _rangeState.attackNodes=_moveHL.slice(attackNodeStart);
  }
  if (VS.layers.walls?.getParent() === VS.layers.grid) VS.layers.walls.moveToTop();
  VS.layers.grid.batchDraw();
}

function _moveBudget(token) {
  const baseMovement = Math.max(0, _numOr(_live(token).displayMovement, 6));
  const limited = !STATE.isAdmin && !!VS.session?.combat?.active;
  const bonus = limited ? _numOr(token.bonusMvt, 0) : 0;
  const values = tokenMovementMeta(baseMovement, bonus, limited ? token.movedCells : 0);
  return { ...values, limited, baseMovement, courseExtra:limited && !bonus ? baseMovement : 0 };
}

function _movementDestination(token, col, row, { includeCourse = false } = {}) {
  if (!VS.activePage) return null;
  if (col === token.col && row === token.row) return { c:col, r:row, cost:0, d:0, kind:'move', path:[[col,row]] };
  if (STATE.isAdmin) {
    const cost=Math.abs(col-token.col)+Math.abs(row-token.row);
    return { c:col, r:row, cost, d:cost, kind:'move', path:rangeStairs(token.col,token.row,col,row) };
  }
  const budget = _moveBudget(token);
  const remaining = budget.limited ? budget.remaining : VS.activePage.cols * VS.activePage.rows;
  const courseExtra = includeCourse ? budget.courseExtra : 0;
  return rangeDestination({ token:{...token,..._tokenDims(token)}, cols:VS.activePage.cols, rows:VS.activePage.rows,
    remaining, courseExtra, walls:_rangeWalls(), mode:_rangePathMode() }, col, row);
}

function _preparePointerStep(token, next) {
  const pending = _keyboardOptimisticMoves.get(token.id);
  if (pending) _keyboardOptimisticMoves.delete(token.id);
  return combinedStep(token,next,pending);
}

// Un refus peut arriver après un autre clic, un nouveau tour, une
// réaffectation ou un retour du serveur. Ne pas revenir sur une autre action.
function _restoreRejectedStep(token, patch, previous) {
  if (VS.tokens[token.id]?.data !== token || !_keyboardPatchMatches(token,patch) ||
      (Object.hasOwn(patch,'turnEpoch') && token.turnEpoch !== patch.turnEpoch)) return false;
  Object.assign(token,previous);
  _positionPiece(VS.tokens[token.id].shape,token);
  return true;
}

function _restoreRejectedMove(token, patch, previous) {
  if (!_restoreRejectedStep(token,patch,previous) || token.pageId !== VS.activePage?.id) return;
  VS.layers.token?.batchDraw();
  if (VS.selected === token.id) _refreshRanges(token.id,token,true);
  else _rangePositionsChanged();
  fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
}

async function _moveTo(id, col, row, includeCourse = false) {
  const cur = VS.tokens[id]?.data;
  if (!cur || !_canControlToken(cur)) {
    showNotif('Tu ne peux pas déplacer ce token.', 'info');
    return false;
  }
  const destination = _movementDestination(cur, col, row, { includeCourse });
  if (!destination || destination.kind === 'blocked') {
    const { remaining } = _moveBudget(cur);
    if (destination?.kind === 'blocked') showNotif(_rangePathMode()==='path' ? 'Aucun passage accessible.' : 'Un obstacle bloque le trajet.', 'error');
    else showNotif(remaining <= 0 ? 'Plus de mouvement ce tour !' : `Trop loin · ${plural(remaining, 'case')} disponible${remaining > 1 ? 's' : ''}.`, 'error');
    return false;
  }
  if (Number(cur.col) === col && Number(cur.row) === row) return true;
  let patch = {col, row};
  if (VS.session?.combat?.active) patch.moveOrigin = _combatMoveOrigin(cur);
  if (!STATE.isAdmin && VS.session?.combat?.active) {
    // Une seule écriture pour la Course et le mouvement. Une destination
    // devenue invalide ne doit jamais consommer le bonus à elle seule.
    if (destination.kind === 'course') patch.bonusMvt = _moveBudget(cur).courseExtra;
    patch.movedCells = _numOr(cur.movedCells,0) + destination.cost;
    patch.movedThisTurn = true;
  }
  const step = _preparePointerStep(cur, _stampTurn(cur, patch));
  patch = step.patch;
  Object.assign(cur, patch);
  _positionPiece(VS.tokens[id]?.shape, cur);
  VS.layers.token?.batchDraw();
  _refreshRanges(id, cur, true);
  fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
  try {
    await updateDoc(_tokRef(id), patch);
  } catch (e) {
    _restoreRejectedMove(cur, patch, step.previous);
    showNotif('Déplacement refusé', 'error');
    return false;
  }
  if (patch.bonusMvt > 0) showNotif(`Course · +${plural(patch.bonusMvt, 'case')} ce tour`, 'success');
  return true;
}

export function _getCombatMoveOrigin(token = {}) {
  return token.moveOrigin || null;
}

function _combatMoveOrigin(token = {}) {
  const round = VS.session?.combat?.round ?? 0;
  const pageId = token.pageId || VS.activePage?.id || null;
  const existing = _getCombatMoveOrigin(token);
  if (existing && existing.round === round && existing.pageId === pageId) return existing;
  const origin = {
    col: Number(token.col) || 0,
    row: Number(token.row) || 0,
    movedCells: Number(token.movedCells) || 0,
    movedThisTurn: !!token.movedThisTurn,
    round,
    pageId,
  };
  return origin;
}

async function _vttUndoMove(id) {
  const entry = VS.tokens[id];
  const token = entry?.data;
  const origin = _getCombatMoveOrigin(token);
  const round = VS.session?.combat?.round ?? 0;
  const pageId = token?.pageId || VS.activePage?.id || null;
  if (!token || !_canControlToken(token) || !VS.session?.combat?.active) return;
  if (!origin || origin.round !== round || origin.pageId !== pageId) {
    showNotif('Aucun déplacement à annuler pour ce tour.', 'info');
    return;
  }
  const {patch,previous} = _preparePointerStep(token, _stampTurn(token, {
    col: Number(origin.col) || 0,
    row: Number(origin.row) || 0,
    movedCells: Number(origin.movedCells) || 0,
    movedThisTurn: !!origin.movedThisTurn,
    bonusMvt: 0,
    moveOrigin: deleteField(),
  }));
  Object.assign(token, patch);
  delete token.moveOrigin;
  _positionPiece(entry.shape, token, .08);
  VS.layers.token?.batchDraw();
  _refreshRanges(id, token, true);
  fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
  try {
    await updateDoc(_tokRef(id), patch);
    showNotif(previous.bonusMvt > 0
      ? 'Déplacement et Course annulés : position et mouvement restaurés.'
      : 'Déplacement annulé : position et mouvement restaurés.', 'success');
  } catch (error) {
    _restoreRejectedMove(token, patch, previous);
    console.error('[vtt] undo move', error);
    showNotif('Impossible d’annuler le déplacement.', 'error');
  }
}

// ═══════════════════════════════════════════════════════════════════
// ATTAQUE — sélection arme/sort puis confirmation
// ═══════════════════════════════════════════════════════════════════

/** Parse "2d6+3", "1d8", "1d4-1" → lance et retourne le total. */
// [_parseDice → vtt-spell-display.js (importé en haut)]

/** Variante détaillée : retourne aussi les rolls individuels et le mod.
 *  Utile pour afficher "1d4(3) +2 = 5" dans les logs. */
export function _rollDiceDetailed(formula) {
  const p = _parseDice(formula);
  if (!p) {
    const flat = Math.max(0, parseInt(formula)||0);
    return { rolls: [], mod: flat, total: flat, n: 0, sides: 0, formula: String(formula) };
  }
  const rolls = [];
  for (let i=0; i<p.n; i++) rolls.push(Math.floor(Math.random()*p.sides)+1);
  const total = rolls.reduce((a,b)=>a+b, 0) + p.mod;
  return { rolls, mod: p.mod, total, n: p.n, sides: p.sides, formula: String(formula) };
}

/** Variante déterministe utilisée uniquement par le mode MJ « dé simulé ». */
function _rollDiceDetailedWithValues(formula, values, { includeMod = true } = {}) {
  const p = _parseDice(formula);
  if (!p) {
    const flat = Math.max(0, parseInt(formula) || 0);
    return { rolls: [], mod: includeMod ? flat : 0, total: includeMod ? flat : 0, n: 0, sides: 0, formula: String(formula) };
  }
  const rolls = Array.from({ length: p.n }, (_, index) => normalizeSimulatedNatural(values?.[index], p.sides));
  if (rolls.some(value => value == null)) throw new RangeError('Chaque dé simulé doit avoir une valeur naturelle valide.');
  const mod = includeMod ? p.mod : 0;
  return {
    rolls,
    mod,
    total: rolls.reduce((sum, value) => sum + value, 0) + mod,
    n: p.n,
    sides: p.sides,
    formula: includeMod ? String(formula) : `${p.n}d${p.sides}`,
  };
}

function _diceLogFields(prefix, det) {
  if (!det || !Array.isArray(det.rolls) || !det.rolls.length) return {};
  return {
    [`${prefix}Rolls`]: det.rolls,
    [`${prefix}Sides`]: det.sides || 0,
    [`${prefix}Mod`]: det.mod || 0,
    [`${prefix}Count`]: det.n || det.rolls.length,
    [`${prefix}FormulaDetail`]: det.formula || '',
  };
}

// Ne jamais recopier une image encodée (data:/blob:) dans un journal de combat.
// En AoE, elle serait dupliquée une fois par cible et peut faire dépasser la
// limite Firestore de 1 Mio, ce qui annule entièrement le message du chat.
function _combatLogImage(value) {
  const src = String(value || '').trim();
  if (!src || src.startsWith('data:') || src.startsWith('blob:')) return null;
  return src.length <= 8192 ? src : null;
}

async function _publishCombatLog(payload) {
  return _vttPublishOptimisticLog(payload);
}

// [_maxDice / _maxEffectDisplay / _effectDisplay → vtt-spell-display.js (importés en haut)]

function _optionFixedBonus(opt) {
  return (opt?.rawDice !== undefined)
    ? ((opt.formulaFixedBonus || 0) + (opt.dmgStatMod || 0) + (opt.maitriseBonus || 0) + (opt.dmgSetBonus || 0))
    : 0;
}

function _effectFormulaWithFixedBonus(opt, formula, fixed = 0) {
  const displayed = _effectDisplay(opt, formula, fixed);
  if (opt?.mjAlwaysMax || !fixed) return displayed;
  const text = String(displayed || '').trim();
  if (/^-?\d+$/.test(text)) return String(Math.max(1, Number(text) + fixed));
  if (!text || !/\d+\s*d\s*\d+/i.test(text)) return text;
  const suffixMatch = text.match(/(\s*\/\s*(?:tour|t)\b.*)$/i);
  const suffix = suffixMatch ? suffixMatch[1] : '';
  const core = suffix ? text.slice(0, -suffix.length).trim() : text;
  return `${core}${fixed > 0 ? `+${fixed}` : fixed}${suffix}`;
}

// [_vttSortDmgFormula / _vttSortSoinFormula → vtt-spell-display.js (importés en haut)]

/** Parse le bonus CA numérique depuis la chaîne libre (ex: "CA +2 (2 tours)" → 2). */
function _parseCaBonus(caStr) {
  const m = (caStr || '+2').match(/([+-]?\d+)/);
  return m ? (parseInt(m[1]) || 2) : 2;
}

// Protection : valeurs des buffs posés par le sort (CA et/ou Réduction de dégâts),
// calculées avec les seules runes attribuées à chaque mode (multi-modes). La CA
// suit la forge : runes × mod de l'élément (console MJ), sauf formule manuelle.
function _vttProtectionBuffValues(s) {
  const ca = protectionHasMode(s, 'ca')
    ? (String(s.ca || '').trim()
      ? _parseCaBonus(s.ca)
      : protectionRunesFor(s, 'ca') * (getProtectionCAOverride(_spellMatrices, s.noyauTypeId)?.mod ?? 2))
    : 0;
  const reduction = protectionHasMode(s, 'reduction')
    ? protectionRunesFor(s, 'reduction') * getProtectionReductionStep(_spellMatrices, s.noyauTypeId)
    : 0;
  return { ca, reduction };
}

// Réduction de dégâts active sur un token (buff de Protection) : la plus forte
// s'applique, sans cumul entre sorts.
function _tokenDamageReduction(tokenData) {
  const round = effectRound(VS.session?.combat);
  let best = 0, label = '';
  for (const b of (tokenData?.buffs || [])) {
    if (b?.type !== 'dmg_reduction') continue;
    if (!effectIsActive(b, round)) continue;
    const v = Math.max(0, Number(b.value) || 0);
    if (v > best) { best = v; label = b.sortLabel || 'Réduction'; }
  }
  return { value: best, label };
}

// Buffs de Protection (CA et/ou Réduction) posés sur les cibles d'un sort.
// Anti-stack : un même sort remplace son buff précédent du même type.
function _vttApplyProtectionBuffs(srcId, targetIds, opt) {
  const round = effectRound(VS.session?.combat);
  const dur = opt.mods?.concentration ? 10 : (opt.sortDuree ?? null);
  const baseRound = Math.max(1, round);
  // Canalisé persistant : pas d'expiration automatique (jusqu'à rupture concentration)
  const isCanalise = !!opt.mods?.canalisePersistant;
  const common = {
    totalDuration: isCanalise ? null : dur,
    startRound: round,
    expiresAtRound: isCanalise ? null : (dur != null ? baseRound + dur - 1 : null),
    casterId: srcId,
    sortLabel: opt.label,
    // Firestore : pas de `undefined` → spread conditionnel pour les champs facultatifs
    ...(isCanalise ? { canalisePersistant: true } : {}),
  };
  const newBuffs = [];
  const ca = opt.protBuffs ? opt.protBuffs.ca : (opt.isCaSort ? (opt.caBonus ?? 2) : 0);
  if (ca) newBuffs.push({ type: 'ca', bonus: ca, ...common, icon: isCanalise ? '🧠' : '🛡' });
  const red = opt.protBuffs?.reduction || 0;
  if (red > 0) newBuffs.push({ type: 'dmg_reduction', value: red, ...common, icon: isCanalise ? '🧠' : '🪨' });
  const writes = [], names = [];
  if (!newBuffs.length) return { writes, names };
  const types = new Set(newBuffs.map(b => b.type));
  for (const curTgtId of targetIds) {
    const curTgtData = VS.tokens[curTgtId]?.data; if (!curTgtData) continue;
    const previous = curTgtData.buffs || [];
    const buffs = [...previous.filter(b => !(types.has(b.type) && b.sortLabel === opt.label)), ...newBuffs];
    curTgtData.buffs = buffs;
    _patchShape(curTgtId);
    writes.push(updateDoc(_tokRef(curTgtId), { buffs }).catch(error => {
      curTgtData.buffs = previous;
      _patchShape(curTgtId);
      console.error('[vtt] buff de Protection non appliqué', error);
    }));
    names.push(_live(curTgtData).displayName ?? curTgtData.name);
  }
  return { writes, names };
}

// Faiblesse d'Affliction : libellé (« Faiblesse Lumière ») et éléments actifs sur un token.
function _weaknessLabel(elementId) {
  return `Faiblesse ${getDamageTypeById(VS.damageTypes, elementId)?.label || 'élément'}`;
}
// Sources : état « faiblesse » (porte l'élément du sort) + anciens buffs dmg_weakness.
function _tokenWeaknessTypes(tokenData) {
  const round = effectRound(VS.session?.combat);
  const alive = x => x?.element && effectIsActive(x, round);
  return [
    ...(tokenData?.conditions || []).filter(c => c?.id === 'faiblesse' && alive(c)),
    ...(tokenData?.buffs || []).filter(b => b?.type === 'dmg_weakness' && alive(b)),
  ].map(x => x.element);
}
// Libellé d'un état d'Affliction (« 💢 Faiblesse Feu » pour la faiblesse, sinon icône + nom).
function _afflEtatLabel(etatId, elementId) {
  if (etatId === 'faiblesse') return `💢 ${_weaknessLabel(elementId)}`;
  const lib = CONDITION_BY_ID[etatId];
  return lib ? `${lib.icon} ${lib.label}` : '⛓ État';
}

// Libellé court des buffs de Protection d'une option (« +4 CA · −2 dégâts »).
function _protBuffsLabel(pb) {
  return [pb?.ca ? `${pb.ca > 0 ? '+' : ''}${pb.ca} CA` : '', pb?.reduction ? `−${pb.reduction} dégâts/coup` : '']
    .filter(Boolean).join(' · ');
}

const _sortDureeVtt = calcSpellDuration;
const _vttSortCibles = calcSpellTargets;

// Métadonnées d'affichage des interactions de dégâts (icône, couleur, label).
// Palette neutre côté attaquant : aucune couleur ne sous-entend "bon / mauvais"
// pour ne pas tromper le joueur (la valeur ½ / ×2 / 0 / +N reste la source
// de lecture).
// Dimensions du token en cases (W × H). Compat : si seul tokenSize est défini, on l'applique aux deux.
const _tokenDims = t => {
  const b = t?.beastId ? VS.bestiary[t.beastId] : null;
  const w = t?.tokenW ?? t?.tokenSize ?? b?.tokenW ?? b?.tokenSize ?? 1;
  const h = t?.tokenH ?? t?.tokenSize ?? b?.tokenH ?? b?.tokenSize ?? 1;
  return { w: Math.max(1, Math.min(5, w)), h: Math.max(1, Math.min(5, h)) };
}

// MJ uniquement : marge "backstage" hors de la grille de jeu. Le MJ peut y glisser
// des tokens pour les préparer / les cacher aux joueurs (un token hors grille n'est
// pas rendu côté joueur — cf. _tokenOffGrid + _applyTokenVisibility dans vtt-fog.js).
const OFF_GRID_BAND = 20;
// Clampe une case : joueurs = strictement dans la grille ; MJ = grille + marge backstage.
const _clampTokenCell = (raw, span, max) => {
  const band = STATE.isAdmin ? OFF_GRID_BAND : 0;
  return Math.max(-band, Math.min(max - span + band, raw)) || 0;
};
// Vrai si le token (par sa taille) sort de la grille de jeu → caché aux joueurs.
const _tokenOffGrid = (d, pg = VS.activePage) => {
  if (!pg || !d) return false;
  const { w:sw, h:sh } = _tokenDims(d);
  return (d.col ?? 0) < 0 || (d.row ?? 0) < 0
      || (d.col ?? 0) + sw > pg.cols || (d.row ?? 0) + sh > pg.rows;
};

// Cherche un token possédé par le joueur courant couvrant la position du pointeur.
// Sert à débloquer la sélection quand le token du joueur est masqué sous un autre.
function _findOwnTokenAtPointer() {
  const uid = STATE.user?.uid; if (!uid || !VS.stage) return null;
  const pos = VS.stage.getPointerPosition(); if (!pos) return null;
  const w = _stageToWorld(pos);
  const cx = Math.floor(w.x / CELL), cy = Math.floor(w.y / CELL);
  for (const [id, entry] of Object.entries(VS.tokens)) {
    const d = entry?.data; if (!d || !_canControlToken(d, uid)) continue;
    const dim = _tokenDims(d);
    if (cx >= d.col && cx < d.col + dim.w && cy >= d.row && cy < d.row + dim.h) return id;
  }
  return null;
}

function _vttCenterOnMyToken() {
  const uid = STATE.user?.uid;
  if (!uid || !VS.stage || !VS.activePage) return;

  const owned = Object.entries(VS.tokens)
    .filter(([, entry]) => {
      const t = entry?.data;
      return _canControlToken(t, uid)
        && t.pageId === VS.activePage.id
        && t.visible !== false;
    });

  const selectedEntry = VS.tokens[VS.selected];
  const selectedData = selectedEntry?.data;
  const selected = selectedData
    && selectedData.pageId === VS.activePage.id
    && selectedData.visible !== false
    && _canControlToken(selectedData, uid)
      ? [VS.selected, selectedEntry]
      : null;

  if (!owned.length && !selected) {
    showNotif(
      STATE.isAdmin
        ? 'Sélectionne un token ou place ton personnage sur cette carte.'
        : 'Ton personnage n’est pas présent sur cette carte.',
      'info',
    );
    return;
  }

  const defaultChar = owned.find(([, entry]) =>
    entry.data?.characterId && VS.characters[entry.data.characterId]?.isDefault);
  const [, entry] = selected || defaultChar || owned[0];
  const t = entry.data;
  const dims = _tokenDims(t);
  _camera?.center((t.col + dims.w / 2) * CELL,(t.row + dims.h / 2) * CELL,Math.max(1,VS.stage.scaleX()));
}
// Distance d'attaque entre bounding boxes WxH (0 = adjacent / chevauchement de côté).
// portee === 1 (mêlée) → Chebyshev (8 directions, inclut diagonales).
// portee > 1 ou non précisé → Manhattan (losange, 4 directions).
const _tokenAttackDistance = (src, tgt, portee = null) => {
  const s = _tokenDims(src), g = _tokenDims(tgt);
  const dx = Math.max(0, Math.max(src.col, tgt.col) - Math.min(src.col + s.w - 1, tgt.col + g.w - 1));
  const dy = Math.max(0, Math.max(src.row, tgt.row) - Math.min(src.row + s.h - 1, tgt.row + g.h - 1));
  return gridDistanceForRange(dx, dy, portee);
}

// Écart en cases (Chebyshev) entre les empreintes de deux tokens (0 = adjacent/au
// contact). Infinity si pages différentes. Utilisé par l'adjacence et le rayon d'aura.
export function _tokenCellGap(a, b) {
  if (!a || !b || a.pageId !== b.pageId) return Infinity;
  const s = _tokenDims(a), g = _tokenDims(b);
  const dx = Math.max(0, Math.max(a.col, b.col) - Math.min(a.col + s.w - 1, b.col + g.w - 1));
  const dy = Math.max(0, Math.max(a.row, b.row) - Math.min(a.row + s.h - 1, b.row + g.h - 1));
  return Math.max(dx, dy);
}
// Deux tokens sont-ils adjacents (empreintes se touchant, diagonale comprise) ?
// Utilisé par les traits de créature « si un allié est adjacent à sa cible ».
function _tokensAdjacent(a, b) {
  return !!a && !!b && a.id !== b.id && _tokenCellGap(a, b) <= 1;
}

// [VTT_ACTION_RUNE / _vttAmpDispCircleSize / _vttSpellActionMode / _vttDisplayRunes
//  → vtt-spell-display.js (importés en haut)]

/**
 * Détecte les modificateurs spéciaux d'un sort (combos, lacération, chance, déplacement…).
 * Miroir local des helpers de spells.js — évite cross-import features/characters.
 * Renvoie null si aucun mod actif, sinon un objet avec les flags pertinents.
 */
function _vttSpellMods(s) {
  if (!s) return null;
  if (s.designMode === 'classic') {
    if (s.classicEffect === 'summon') {
      const inv = (s.invocation && typeof s.invocation === 'object') ? s.invocation : {};
      const maxInvocations = Math.max(1, parseInt(inv.max ?? s.classicInvocationCount) || 1);
      const selection = normalizeInvocationSelection(inv);
      const hasInlineLegacy = !!(inv.stats || inv.image || (Array.isArray(inv.actions) && inv.actions.length));
      const legacyStats = inv.stats || {};
      const legacy = {
        attaque: legacyStats.attaque || '1d4 +2',
        toucher: Number.isFinite(parseInt(legacyStats.toucher)) ? parseInt(legacyStats.toucher) : 2,
        pv: Number.isFinite(parseInt(legacyStats.pv)) ? parseInt(legacyStats.pv) : 10,
        ca: Number.isFinite(parseInt(legacyStats.ca)) ? parseInt(legacyStats.ca) : 10,
        deplacement: Number.isFinite(parseInt(legacyStats.deplacement)) ? parseInt(legacyStats.deplacement) : 3,
        image: inv.image || null,
        actions: Array.isArray(inv.actions) ? inv.actions : [],
        name: s.nom || 'Invocation',
      };
      return {
        concentration: null,
        invocation: {
          maxInvocations,
          selection,
          allowLegacy: !Object.hasOwn(inv, 'mode') || hasInlineLegacy,
          elementId: s.noyauTypeId || null,
          legacy,
          bonuses: { nbP: 0, nbCh: 0, nbProt: 0, nbAmp: 0 },
          concentration: false,
          duree: Math.max(1, parseInt(s.classicDuration ?? s.dureeBase) || 2),
          nbInvocations: maxInvocations,
        },
      };
    }
    const stateId = spellConditionId(s.classicStateId || s.enchantEtatId || s.afflictionEtatId || '') || null;
    if (!stateId) return null;
    const friendly = s.classicTarget === 'ally' || s.classicTarget === 'self';
    return {
      concentration: null,
      enchantEtatId: friendly ? stateId : null,
      enchantEtatIds: friendly ? [stateId] : [],
      enchantStatePower: 0,
      enchantStateAmplification: 0,
      enchantStateChance: 0,
      affliction: friendly ? null : {
        slot: 'torse',
        mode: 'etat',
        effect: s.effet || '',
        element: s.noyauTypeId || null,
        dd: Math.max(1, parseInt(s.classicStateDC) || 11),
        nbAff: 1,
        nbP: 0,
        dotFormula: '',
        etatId: stateId,
        saveStat: s.classicStateSaveStat || s.afflictionSaveStat || 'sagesse',
      },
    };
  }
  const runes = s.runes || [];
  const counts = {};
  runes.forEach(r => { counts[r] = (counts[r] || 0) + 1; });
  if ((counts[VTT_ACTION_RUNE] || 0) > 0) {
    if (_vttSpellActionMode(s) === 'reaction') counts.Réaction = Math.max(counts.Réaction || 0, counts[VTT_ACTION_RUNE]);
    if (_vttSpellActionMode(s) === 'action_bonus') counts['Action Bonus'] = Math.max(counts['Action Bonus'] || 0, counts[VTT_ACTION_RUNE]);
  }
  const nbP    = counts.Puissance     || 0;
  const nbProt = counts.Protection    || 0;
  const nbLac  = counts.Lacération    || 0;
  const nbCh   = counts.Chance        || 0;
  const nbReac = counts.Réaction      || 0;
  const nbEnch = counts.Enchantement  || 0;
  const nbInv  = counts.Invocation    || 0;
  const nbAff  = counts.Affliction    || 0;
  const nbAmp  = counts.Amplification || 0;
  const nbDur  = counts.Durée         || 0;
  const nbConc = counts.Concentration || 0;
  const nbDisp = counts.Dispersion    || 0;
  const protMode = s.protectionMode || 'ca';
  // Lacération = branche d'Affliction (afflictionMode='laceration') · legacy = ancienne rune
  const isLacMode = s.afflictionMode === 'laceration' && nbAff > 0;
  const lacCount  = nbLac + (isLacMode ? nbAff : 0);
  // Sentinelle = Affliction (toute branche) + Invocation → la branche est absorbée,
  // pas de Lacération directe du lanceur (l'affliction est portée par la sentinelle).
  const isSentinelle = nbAff > 0 && nbInv > 0;
  // Amplification + Dispersion = zones répétées (modèle v2), jamais un déplacement.
  const isAmpDisp = nbAmp > 0 && nbDisp > 0;
  const isArmeInvoquee = nbEnch > 0 && nbInv > 0;
  // Enchantement mode État sur un allié : une Lacération éventuelle n'est PAS une
  // frappe directe (qui baisserait la CA de l'allié) — elle est PORTÉE par l'allié
  // et s'applique aux ennemis qu'il touche (cf. mods.enchantLaceration).
  const isEnchantEtat = nbEnch > 0 && nbInv === 0 && s.enchantMode === 'etat';
  const isRegeneration = nbProt > 0 && nbAff > 0 && nbInv === 0 && !isLacMode;
  const isCoupChance = nbCh > 0 && nbReac > 0;
  // Bonus chiffré d'un enchantement non-dégâts (toucher/déplacement/CA) :
  // valeur saisie sinon auto = 2 + Puissance.
  const _enchBonus = Number.isFinite(parseInt(s.enchantBonus)) ? parseInt(s.enchantBonus) : (2 + nbP);

  // Stats propres de la Sentinelle (combo Affliction + Invocation)
  const sentinelDice  = 1 + nbP;
  const sentinelDmg   = `${sentinelDice}d4`;
  const sentinelHp    = 10 + 5 * nbProt;
  const sentinelCa    = 10 + 2 * nbProt;
  const sentinelRangeM = nbAmp === 0 ? 1 : (3 * nbAmp);

  const mods = {
    // Drain : sort OFFENSIF (attaque de base) + Protection → soigne le lanceur
    // d'un % des dégâts, plafonné à l'exécution par la frappe de base hors Puissance.
    // Puissance non requise ; mode CA/Soin hors-sujet.
    // Formule : 25% + 25% × nbProt → Prot×1=50% · ×2=75% · ×3=100%
    drain: (nbProt > 0 && (s.types || []).includes('offensif'))
      ? { pct: 0.25 + 0.25 * nbProt, nbProt } : null,
    // Lacération (branche d'Affliction) : -CA brut sur la cible, -1 par rune
    // Affliction (plafonné en jeu : 2 joueur · 4 élite/boss).
    // Neutralisée si combo Sentinelle (Affliction + Invocation) : portée par la sentinelle.
    laceration: (lacCount > 0 && !isSentinelle && !isEnchantEtat)
      ? { runes: lacCount, reduction: lacCount, max: 2, maxElite: 4 } : null,
    // Lacération PORTÉE par un Enchantement d'État : conférée à l'allié enchanté,
    // appliquée à la CA des ennemis qu'il touche — jamais à l'allié lui-même.
    enchantLaceration: (lacCount > 0 && isEnchantEtat)
      ? { reduction: lacCount, max: 2, maxElite: 4 } : null,
    // Chance : étend la plage critique (RC = 20 - nb runes Chance), sans plafond.
    // Plancher à 2 pour garder le 1 naturel en échec critique.
    chance: nbCh > 0 && !isCoupChance
      ? { rc: Math.max(2, 20 - nbCh) } : null,
    // Concentration : chaque rune supplémentaire facilite le JS de maintien.
    concentration: nbConc > 0
      ? { dd: Math.max(5, 11 - 2 * (nbConc - 1)), runes: nbConc } : null,
    // Déplacement (rune Amplification en mode déplacement) : soi / pousse / attire.
    // Portée = 3N cases. Sous-mode dans s.deplacement.mode.
    // Avec Enchantement, l'Amplification BOOSTE l'effet (pas de déplacement) → désactivé.
    deplacement: (!isAmpDisp && nbEnch === 0 && s.ampMode === 'deplacement' && nbAmp > 0)
      ? { mode: s.deplacement?.mode || 'self', cells: Math.max(1, 3 * nbAmp),
          // Échange de place (mode Soi uniquement, opt-in sur le sort).
          swap: (s.deplacement?.mode || 'self') === 'self' && !!s.deplacement?.swap,
          // Compatibilité des sorts existants : tout déplacement imposé demande
          // par défaut un JS Dextérité DD 11, désormais modifiable dans la forge.
          saveStat: s.deplacement?.saveStat || 'dexterite',
          saveDC: Math.max(1, Math.min(40, parseInt(s.deplacement?.saveDC, 10) || 11)) }
      : null,
    // Enchantement mode Dégâts : bonus dégâts sur les attaques d'arme de l'allié
    // Formule auto : (1+Puiss)d4 +2 — appliquée pendant la durée du sort
    // ⚠️ Absorbé par le combo Arme invoquée (Ench + Inv) → on ne le déclenche pas alors
    enchantArmeDmg: (nbEnch > 0 && nbInv === 0
                     && (s.enchantMode || 'dmg') === 'dmg'
                     && (s.enchantSlot || 'arme') === 'arme')
      ? {
          formula: (s.enchantDegats || '').trim() || `${1 + nbP}d4 +2`,
          element: s.noyauTypeId || null,
          nbCibles: _vttSortCibles(s),
        } : null,
    // Enchantement mode État : applique l'état choisi directement à l'allié
    enchantEtatId: (nbEnch > 0 && nbInv === 0 && s.enchantMode === 'etat')
      ? (enchantStatesWithinRunes([spellConditionId(s.enchantEtatId)], nbEnch, id => conditionSpellRunes(CONDITION_BY_ID[id]))[0] || null) : null,
    // Multi-états : 1 par rune Enchantement (le 1er garde ses réglages fins, les
    // suivants sont auto-modulés par Puissance/Amplification). Limité à nbEnch.
    enchantEtatIds: (nbEnch > 0 && nbInv === 0 && s.enchantMode === 'etat')
      // Chaque état coûte ses runes (Invisible, Rage : 2) : le total ne dépasse pas nbEnch.
      ? enchantStatesWithinRunes((Array.isArray(s.enchantEtatIds) && s.enchantEtatIds.length
          ? s.enchantEtatIds : [s.enchantEtatId]).map(spellConditionId).filter(Boolean),
          nbEnch, id => conditionSpellRunes(CONDITION_BY_ID[id]))
      : [],
    enchantStatePower: (nbEnch > 0 && nbInv === 0 && s.enchantMode === 'etat')
      ? nbP : 0,
    enchantStateAmplification: (nbEnch > 0 && nbInv === 0 && s.enchantMode === 'etat')
      ? nbAmp : 0,
    // Runes Chance : pilotent la réduction de RC de l'état « Chanceux ».
    enchantStateChance: (nbEnch > 0 && nbInv === 0 && s.enchantMode === 'etat')
      ? nbCh : 0,
    enchantStateMoveBonus: (nbEnch > 0 && nbInv === 0 && s.enchantMode === 'etat' && Number.isFinite(parseInt(s.enchantStateMoveBonus)))
      ? parseInt(s.enchantStateMoveBonus) : null,
    enchantStateDmgFormula: (nbEnch > 0 && nbInv === 0 && s.enchantMode === 'etat')
      ? ((s.enchantStateDmgFormula || '').trim()) : '',
    // Enchantement mode Toucher : bonus au toucher de l'allié (auto = 2 + Puissance)
    enchantToucher: (nbEnch > 0 && nbInv === 0 && s.enchantMode === 'toucher')
      ? { bonus: _enchBonus, nbCibles: _vttSortCibles(s) } : null,
    // Enchantement mode Déplacement : cases de mouvement en plus (auto = 2 + Puissance)
    enchantMove: (nbEnch > 0 && nbInv === 0 && s.enchantMode === 'deplacement')
      ? { bonusCells: _enchBonus, nbCibles: _vttSortCibles(s) } : null,
    // Enchantement slot=pieds : bonus mouvement (cases supplémentaires)
    // Auto : +2 cases / rune Puissance, ou +1 par défaut
    enchantPieds: (nbEnch > 0 && nbInv === 0 && s.enchantSlot === 'pieds')
      ? { bonusCells: Math.max(1, nbP * 2 || 1), nbCibles: _vttSortCibles(s) } : null,
    // Enchantement slot=tete / torse : effet libre (matrice), buff générique
    enchantGeneric: (nbEnch > 0 && nbInv === 0 && (s.enchantSlot === 'tete' || s.enchantSlot === 'torse'))
      ? { slot: s.enchantSlot, effect: s.enchantEffect || '', nbCibles: _vttSortCibles(s) } : null,
    // Affliction : JS Sa DD scalable selon nb runes Affliction.
    // Base 11, +2 par rune supplémentaire.
    // Slot détermine la nature : torse=DoT · pieds=mouvement · tete=sensoriel · arme=combat
    // ⚠️ Absorbé par le combo Sentinelle (Aff + Inv) → l'affliction est portée par la sentinelle
    // ⚠️ Absorbé par le combo Régénération (Prot + Aff) → l'affliction devient un HoT allié
    affliction: (nbAff > 0 && nbInv === 0 && !isRegeneration && !isLacMode)
      ? (() => {
          // Mode DoT : formule scalable par défaut, override possible via afflictionDotFormula
          // Base 1d4+2, +1 dé par Puissance
          // → nbP=0:1d4+2 · nbP=1:2d4+2 · nbP=2:3d4+2
          const dotDice = 1 + nbP;
          const dotAutoFormula = `${dotDice}d4 +2`;
          const dotFormula = (s.afflictionDotFormula || '').trim() || dotAutoFormula;
          // Stat de sauvegarde dérivée :
          //  - mode "État" : prend la defaultSaveStat de l'état choisi (si lib chargée)
          //  - mode "DoT"  : Constitution (poison/brûlure D&D standard)
          //  - fallback final : Constitution
          const mode = getAfflictionMode(s);
          let saveStat = 'constitution';
          let conditionLib = null;
          // État à 2 runes (Paralysé, Pétrifié) avec une seule rune : version 1 rune.
          const rawEtatId = mode === 'etat' ? getAfflictionEtatId(s) : '';
          const etatId = affordableSpellConditionId(rawEtatId, nbAff, conditionSpellRunes(CONDITION_BY_ID[rawEtatId]));
          if (etatId) {
            conditionLib = CONDITION_BY_ID[etatId] || null;
            if (conditionLib?.defaultSaveStat) saveStat = conditionLib.defaultSaveStat;
          }
          // Legacy : si un ancien sort a explicitement afflictionSaveStat, on respecte
          if (s.afflictionSaveStat && !(mode === 'etat' && conditionLib?.defaultSaveStat)) saveStat = s.afflictionSaveStat;
          // Le DD appartient à la composition du sort, pas à l'état choisi.
          // Les modes DoT et État progressent donc pareil avec les runes.
          const dd = _calcAfflictionDD(s) ?? 11;
          return {
            slot:     s.afflictionSlot || 'torse',
            mode,
            effect:   s.afflictionEffect || '',
            element:  s.noyauTypeId || null,
            dd,
            nbAff,
            nbP,
            dotFormula,
            etatId:   etatId || null,
            saveStat,
          };
        })() : null,
    // Régénération : Protection + Affliction → soin sur la durée, pas de soin flat
    // ni d'affliction ennemie. Chaque rune Protection/Affliction ajoute un d4 au tick.
    regeneration: isRegeneration
      ? {
          formula: (s.regenerationFormula || '').trim() || `${nbProt + nbAff}d4`,
          nbProt,
          nbAff,
        } : null,
    // Sort suspendu : Concentration + Réaction. Stocke un sort onHit INSTANTANÉ
    // pour déclenchement hors-tour ; la rune Durée prolonge le stockage (+2 tours
    // chacune). Restreint aux sorts sans effet sur la durée (pas d'Affliction/DoT,
    // Régénération, Enchantement, Invocation/Sentinelle ni Lacération).
    sortSuspendu: (nbConc > 0 && nbReac > 0
        && nbAff === 0 && nbEnch === 0 && nbInv === 0 && lacCount === 0)
      ? { graceTurns: 2 + 2 * nbDur } : null,
    // Coup de chance : Chance + Réaction. Les runes sont absorbées en 1 relance auto.
    coupChance: isCoupChance
      ? { charges: 1 } : null,
    // Bouclier réactif : Réaction + Protection (CA) → annule 1 attaque (sans bonus CA)
    bouclierReactif: (nbReac > 0 && nbProt > 0 && protMode === 'ca')
      ? { nbProt, tier: nbProt >= 3 ? 'boss' : nbProt === 2 ? 'elite' : 'mob' } : null,
    // Arme invoquée : Ench + Invocation → token allié temporaire (2 tours)
    armeInvoquee: isArmeInvoquee
      ? { elementId: s.noyauTypeId || null, nbPuissance: nbP } : null,
    // Sentinelle : Affliction + Invocation → token stationnaire (stats propres, 2 tours)
    // Le nombre de sentinelles est piloté par la rune Invocation (1 par rune).
    sentinelle: (nbAff > 0 && nbInv > 0)
      ? {
          slot: s.afflictionSlot || 'arme',
          elementId: s.noyauTypeId || null,
          effect: s.afflictionEffect || '',
          dmgDice: sentinelDmg,
          hp: sentinelHp, ca: sentinelCa,
          rangeCells: Math.max(1, Math.ceil(sentinelRangeM / CELL_M)),
          rangeMeters: sentinelRangeM,
          nbInvocations: nbInv,
          nbP, nbProt, nbAmp,
        } : null,
    // Canalisé persistant : Durée + Concentration (SANS Réaction → sinon c'est un
    // Sort suspendu) → durée liée à la concentration.
    canalisePersistant: (nbDur > 0 && nbConc > 0 && nbReac === 0)
      ? { graceTurns: nbDur + 1, dd: Math.max(5, 11 - 2 * (nbConc - 1)) } : null,
    // Invocation (hors combos Sentinelle/Arme invoquée). La portée enregistrée sur
    // le sort autorise toute la bibliothèque ou une sélection. Une rune permet
    // toujours d'en placer une. Stats finales = base (lib) + bonus de runes,
    // résolues au SPAWN (_summonData, qui a le perso lanceur). Le nombre n'est
    // plus piloté par Dispersion. Rétro-compat : s.invocation.stats sans ids =
    // ancienne invocation "inline" (ou défaut dérivé si rien).
    invocation: (nbInv > 0 && nbAff === 0 && nbEnch === 0)
      ? (() => {
          // Les créatures autorisées sont choisies au lancement dans le VTT.
          const selection = normalizeInvocationSelection(s.invocation);
          const ov  = s.invocation?.stats || {};
          const hasInlineLegacy = !!(s.invocation?.stats || s.invocation?.image
            || (Array.isArray(s.invocation?.actions) && s.invocation.actions.length));
          const normalizedOv = normalizeInvocationStats(ov);
          const has = v => v !== undefined && v !== null && v !== '';
          // Legacy : ancien sort sans bibliothèque (stats inline ou défaut dérivé).
          const legacy = {
            niveau:      normalizedOv.niveau,
            attaque:     has(ov.attaque)     ? String(ov.attaque)     : `${1 + nbP}d4 +2`,
            toucher:     has(ov.toucher)     ? parseInt(ov.toucher)     : (2 + 2 * nbCh),
            pv:          has(ov.pv)          ? parseInt(ov.pv)          : (10 + 5 * nbProt),
            ca:          has(ov.ca)          ? parseInt(ov.ca)          : (10 + 2 * nbProt),
            deplacement: has(ov.deplacement) ? parseInt(ov.deplacement) : (3 + 3 * nbAmp),
            pmMax:       normalizedOv.pmMax,
            usesOwnMana: normalizedOv.usesOwnMana,
            portee:      normalizedOv.portee,
            toucherStat: normalizedOv.toucherStat,
            degatsStat:  normalizedOv.degatsStat,
            ...Object.fromEntries(INVOCATION_ABILITIES.map(({ key }) => [key, normalizedOv[key]])),
            image:       s.invocation?.image || null,
            actions:     Array.isArray(s.invocation?.actions) ? s.invocation.actions : [],
            name:        s.nom || 'Invocation',
          };
          return {
            maxInvocations: nbInv,                          // 1 par rune Invocation
            selection,
            allowLegacy: !Object.hasOwn(s.invocation || {}, 'mode') || hasInlineLegacy,
            elementId: s.noyauTypeId || null,               // élément du noyau → attaque de base de l'invocation
            legacy,
            bonuses:      { nbP, nbCh, nbProt, nbAmp },     // base + bonus appliqué au spawn (stats de base UNIQUEMENT, pas les actions)
            concentration: nbConc > 0,
            duree:        2 + 2 * nbDur,
            nbInvocations: 1,                               // fallback (placement legacy 1×) — écrasé par la sélection au lancement
          };
        })() : null,
  };

  // Renvoie null si aucun mod actif (évite de polluer opt.mods inutilement)
  const any = Object.values(mods).some(v => v !== null);
  return any ? mods : null;
}

/** Rang d'un attaquant pour comparaisons de tier (PJ = 'classique' par défaut). */
function _attackerRank(src) {
  if (!src) return 'classique';
  if (src.beastId) return String(VS.bestiary[src.beastId]?.rang || 'classique').toLowerCase();
  if (src.npcId)   return String(VS.npcs[src.npcId]?.rang || 'classique').toLowerCase();
  if (src.characterId) return 'classique'; // PJ : tier classique par défaut
  return 'classique';
}

/** Le bouclier réactif (tier) bloque-t-il une attaque venant d'un rang donné ?
 *  tier=mob  → bloque rang ≤ classique/mob
 *  tier=elite→ bloque rang ≤ élite
 *  tier=boss → bloque tous les rangs
 */
function _shieldBlocks(shieldTier, attackerRank) {
  const RANK = { 'classique': 1, 'mob': 1, 'élite': 2, 'elite': 2, 'boss': 3 };
  const r = RANK[String(attackerRank).toLowerCase()] || 1;
  const t = RANK[String(shieldTier).toLowerCase()] || 1;
  return r <= t;
}
// Poussée/attraction : même trajet pour un sort direct et une technique à l'impact.
function _forcedDestination(src, tgt, mode, distance, preview = false) {
  return forcedMoveDestination({
    source:{ col:src.col, row:src.row, ..._tokenDims(src) },
    target:{ col:tgt.col, row:tgt.row, ..._tokenDims(tgt) },
    mode, distance, cols:VS.activePage?.cols, rows:VS.activePage?.rows, walls:_rangeWalls(),
    occupied:(col,row,dims) => _selfCellOccupied(col,row,dims,tgt,preview),
  });
}

async function _vttApplyDeplacement(src, tgt, mode, distance) {
  if (!src || !tgt || !distance || src.pageId !== VS.activePage?.id || tgt.pageId !== src.pageId) return 0;
  const { col, row, moved } = _forcedDestination(src,tgt,mode,distance);
  if (!moved) return 0;
  try {
    await updateDoc(_tokRef(tgt.id),{col,row});
    if (tgt.pageId === VS.activePage?.id) _vttSetTokenGridPosition(tgt,col,row);
    return moved;
  } catch (error) {
    console.error('[vtt] déplacement imposé',error);
    showNotif('Le déplacement n’a pas pu être enregistré.', 'error');
    return 0;
  }
}

// ══ Sorts de déplacement (rune Amplification mode Déplacement) ════════════════

// Prépare une action sans résolution manuelle. Aucun débit avant commit.
// La ressource, la recharge, l'objet requis et les effets placés partent ensemble.
function _prepareDirectCast(src, opt, undo) {
  const page = VS.activePage;
  if (!src || !page || src.pageId !== page.id || !_canControlToken(src) || (!STATE.isAdmin && src.visible === false)) {
    showNotif('Le lanceur n’est plus disponible.', 'warning');
    return null;
  }
  if (_vttCooldownRemaining(src,opt) || _hasConditionEffect(src, 'cantCastSpells')) {
    showNotif('Le lanceur ne peut plus utiliser ce sort.', 'warning');
    return null;
  }
  const owner = src.summonOwnerCharId ? VS.characters[src.summonOwnerCharId] : _characterForToken(src);
  if (!_spellConsumableCheck(owner?.id, opt)) return null;
  const item = _spellConsumablePatch(owner, opt);
  const character = item?.patch || {};
  const token = _actionUsagePatch(src, opt);
  const npc = src.npcId ? VS.npcs[src.npcId] : null;
  const res = _optCostRes(opt);
  const cost = Math.max(0, parseInt(opt.pmCost) || 0);
  let npcPatch;
  if (res !== 'none' && cost) {
    const ownMana = res === 'pm' && src.summonKind === 'invocation' && src.summonUsesOwnMana;
    const available = ownMana ? _numOr(src.pm,src.pmMax) : owner ? _charResCur(owner,res)
      : res === 'pv' ? _effectiveTokenHp(src) : res === 'pm' ? _effectiveTokenPm(src) : 0;
    if (!(available >= cost)) {
      showNotif(`Coût : ${cost} ${_RES_LABEL[res]}. Disponible : ${available || 0}.`, 'warning');
      return null;
    }
    const next = available - cost;
    if (!ownMana && owner) {
      if (res === 'or') character.compte = buildGoldAccount(owner,
        [{ delta:-cost, reason:`Sort : ${opt.label}` }], { date:new Date().toLocaleDateString('fr-FR') });
      else if (res === 'pv') character.hp = next;
      else if (res === 'garde') character.garde = next;
      else Object.assign(character,_charPmPatch(next));
    } else if (npc && !ownMana) npcPatch = res === 'pv' ? { hp:next } : { pmCurrent:next };
    else if (res === 'pv') token.hp = next;
    else Object.assign(token, { pm:next, pmCombat:Math.max(0, _numOr(src.pmCombat,available) - cost) });
  }
  undo.turnUse = captureTurnUse(src,opt,VS.session);
  const batch = writeBatch(db);
  const staged = new Map([[src.id,token]]);
  function patchToken(id, patch) {
    if (!staged.has(id)) staged.set(id,{});
    return Object.assign(staged.get(id),patch);
  }
  async function commit() {
    if (VS.activePage?.id !== page.id || !VS.tokens[src.id]) return false;
    if (owner?.id && Object.keys(character).length) batch.update(_chrRef(owner.id), { ...character, vttControlTokenId:src.id });
    if (npcPatch) batch.update(_npcRef(src.npcId), npcPatch);
    const extras = [];
    for (const [id, patch] of staged) {
      const current = VS.tokens[id]?.data;
      if (!current || current.pageId !== page.id) {
        showNotif('Un pion a quitté la scène. Aucun coût enregistré.', 'warning');
        return false;
      }
      const { primary, extra } = planTokenEffect(_stampTurn(current,patch),STATE.isAdmin);
      const ref = _tokRef(id);
      if (Object.keys(primary).length) batch.update(ref,primary);
      if (extra) extras.push({id,ref,extra});
    }
    if (VS.selected === src.id) _select(src.id, {quiet:true});
    try {
      await batch.commit();
    } catch (error) {
      console.error('[vtt] validation du sort', error);
      showNotif('Sort refusé. Le placement et son coût n’ont pas été enregistrés.', 'error');
      return false;
    }
    for (const {id,ref,extra} of extras) {
      try {
        await updateDoc(ref,extra);
      } catch (error) {
        console.error('[vtt] suivi du sort', error);
        const patch = staged.get(id);
        for (const key of Object.keys(extra)) delete patch[key];
        if (extra.buffs == null && extra.conditions == null) undo.turnUse = null;
        showNotif('Sort appliqué, mais le suivi du pion est incomplet. Vérifie ses effets et son tour.', 'warning');
      }
    }
    const before = undo.chars[owner?.id];
    undo.chars = before && character.pm != null ? { [owner.id]:changedFields(before,{pm:character.pm}) } : {};
    for (const [id, previous] of Object.entries(undo.tokens)) {
      const changes = { ...staged.get(id) };
      if (id === src.id) {
        if (character.hp != null || npcPatch?.hp != null) changes.hp = character.hp ?? npcPatch.hp;
        if (npcPatch?.pmCurrent != null) changes.pm = npcPatch.pmCurrent;
      }
      undo.tokens[id] = changedFields(directTokenUndo(previous,changes), {
        hp:changes.hp, pm:changes.pm, pmCombat:changes.pmCombat,
      });
      if (id !== src.id && !Object.keys(undo.tokens[id]).length) delete undo.tokens[id];
    }
    if (VS.activePage?.id !== page.id) return false;
    if (owner) Object.assign(owner,character);
    if (npcPatch) Object.assign(npc,npcPatch);
    for (const [id, patch] of staged) {
      const data = VS.tokens[id]?.data;
      if (!data) continue;
      Object.assign(data,patch);
      _patchShape(id);
    }
    _renderInspectorSoon();
    return true;
  }
  return { batch, token, patchToken, commit };
}

function _vttCooldownRemaining(token, opt) {
  if (!VS.session?.combat?.active || !opt?.cooldownTurns || !opt?.cooldownKey) return 0;
  const round = effectRound(VS.session?.combat);
  const readyRound = parseInt(token?.spellCooldowns?.[opt.cooldownKey]) || 0;
  return Math.max(0, readyRound - round);
}

function _withSpellCooldown(token, opt) {
  if (opt) opt.cooldownRemaining = _vttCooldownRemaining(token, opt);
  return opt;
}

// Mods des traits « Tant que… » d'une créature cible (self ctx : pv/pvMax/round).
// Renvoie l'agrégat `beastTraitMods` ou null (pas de créature / pas de trait).
function _beastSelfTraitMods(token) {
  const b = token?.beastId ? VS.bestiary?.[token.beastId] : null;
  if (!b || !Array.isArray(b.traits) || !b.traits.length) return null;
  const l = _live(token);
  const pvMax = _numOr(b.pvMax, l.displayHpMax ?? 20);
  const pv = token.hp != null ? _numOr(token.hp, pvMax) : pvMax;
  const round = Math.max(0, parseInt(VS.session?.combat?.round, 10) || 0);
  return beastTraitMods(b.traits, { pv, pvMax, round });
}

// Mods des traits « Tant que… » OFFENSIFS d'une créature attaquante, pour une cible
// donnée (ctx atk : pv/pvMax/round + états de la cible + allié adjacent à la cible).
// Renvoie l'agrégat `beastTraitMods` ou null. Sert à adv/dis, degats, impact, crit.
function _beastAtkTraitMods(srcToken, tgtToken, opt) {
  const b = srcToken?.beastId ? VS.bestiary?.[srcToken.beastId] : null;
  if (!b || !Array.isArray(b.traits) || !b.traits.length) return null;
  const round = Math.max(0, parseInt(VS.session?.combat?.round, 10) || 0);
  const turn = effectRound(VS.session?.combat);
  const isActive = c => effectIsActive(c, turn);
  const l = _live(srcToken);
  const pvMax = _numOr(b.pvMax, l.displayHpMax ?? 20);
  const pv = srcToken.hp != null ? _numOr(srcToken.hp, pvMax) : pvMax;
  const targetEtats = (tgtToken?.conditions || []).filter(isActive).map(c => c.id);
  const allyAdjacentToTarget = !!tgtToken && Object.values(VS.tokens || {}).some(e => {
    const d = e?.data;
    return d && d.id !== srcToken.id && d.id !== tgtToken.id && d.type === srcToken.type && _tokensAdjacent(d, tgtToken);
  });
  return beastTraitMods(b.traits, { pv, pvMax, round, targetEtats, allyAdjacentToTarget, charge: !!opt?.charge });
}

// Réduction plate la plus forte applicable à un type de dégâts, parmi une liste
// de traits `rd` {v,t}. t = 'physiques' | 'magiques' | autre (= toute source).
function _beastRdForType(rdList, typeId) {
  if (!Array.isArray(rdList) || !rdList.length) return 0;
  const isMagic = !!getDamageTypeById(VS.damageTypes, typeId)?.isMagic;
  let best = 0;
  for (const r of rdList) {
    const t = r?.t || '';
    const applies = t === 'physiques' ? !isMagic : t === 'magiques' ? isMagic : true;
    if (applies) best = Math.max(best, +r.v || 0);
  }
  return best;
}

// État d'usage d'une arme naturelle de créature (`usage` du bestiaire) :
//  · volonte : toujours disponible
//  · combat v : v emplois par combat (compteur `beastCombatUses`, clé = combat courant)
//  · recharge v : épuisée après emploi, re-tirée au d6 en début de round (≥ v)
// `blocked` n'est vrai qu'en combat actif (hors combat, usage libre).
function _beastUsageState(token, optId, usage) {
  if (!usage || !usage.k || usage.k === 'volonte' || !optId) return { blocked: false, label: '' };
  const combat = VS.session?.combat;
  if (usage.k === 'combat') {
    const max = Math.max(1, parseInt(usage.v, 10) || 1);
    const combatKey = combat?.techniqueCombatKey || null;
    const spent = (combat?.active && token?.beastCombatKey === combatKey)
      ? (parseInt(token?.beastCombatUses?.[optId], 10) || 0) : 0;
    const remaining = Math.max(0, max - spent);
    return { blocked: !!combat?.active && remaining <= 0, remaining, max, label: `∅ Épuisé ce combat (0/${max})` };
  }
  if (usage.k === 'recharge') {
    const spent = !!combat?.active && token?.beastRecharge?.[optId] === true;
    return { blocked: spent, label: `↻ Recharge ${usage.v || 5}–6` };
  }
  return { blocked: false, label: '' };
}

function _actionUsagePatch(src, opt) {
  if (!VS.session?.combat?.active) return {};
  const field = actionTurnField(actionKind(opt));
  const spellCooldowns = _vttCooldownPatch(src, opt);
  return { [field]:true, ...(spellCooldowns ? {spellCooldowns} : {}) };
}

function _vttCooldownPatch(token, opt) {
  if (!VS.session?.combat?.active || !opt?.cooldownTurns || !opt?.cooldownKey) return null;
  const round = effectRound(VS.session?.combat);
  return {
    ...(token?.spellCooldowns || {}),
    [opt.cooldownKey]: round + Math.max(1, parseInt(opt.cooldownTurns) || 1),
  };
}

// Vrai si la case (col,row) pour un token de dimensions dim recouvre un autre token.
function _selfCellOccupied(col, row, dim, src, preview = false) {
  return Object.values(VS.tokens).some(e => {
    const dd = e?.data;
    if (!dd || dd.id === src.id || dd.pageId !== src.pageId) return false;
    if (preview && !STATE.isAdmin && (dd.visible === false || !e.shape?.isVisible())) return false;
    const od = _tokenDims(dd);
    return col < dd.col + od.w && col + dim.w > dd.col && row < dd.row + od.h && row + dim.h > dd.row;
  });
}

function _vttMovementAuthorName() {
  return STATE.profile?.pseudo || STATE.profile?.prenom || STATE.user?.displayName || 'MJ';
}

function _vttMovementStatLabel(statKey) {
  return _STAT_SHORT[statKey] || statShort(statKey) || statKey || 'Dex';
}

function _vttSetTokenGridPosition(token, col, row) {
  if (!token) return;
  Object.assign(token, { col, row });
  const dims = _tokenDims(token);
  VS.tokens[token.id]?.shape?.to?.({
    x: col * CELL + dims.w * CELL / 2,
    y: row * CELL + dims.h * CELL / 2,
    duration: .08,
  });
  VS.layers.token?.batchDraw();
  fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
}

async function _vttPublishMovementCast(src, targetIds, opt, undo, castEffect, roll = {}, statsDelta = null) {
  const names = (targetIds || []).map(id => {
    const token = VS.tokens[id]?.data;
    return token ? (_live(token).displayName ?? token.name) : null;
  }).filter(Boolean);
  const live = _live(src);
  return _vttPublishOptimisticLog({
    ..._statsLogMeta(opt),
    type: 'cast', undo,
    ...(statsDelta && _hasStatsDelta(statsDelta) ? { statsDelta } : {}),
    ..._vttLogSourceFields(src),
    ..._vttLogSingleTargetFields(targetIds),
    authorId: STATE.user?.uid || null,
    authorName: _vttMovementAuthorName(),
    casterName: live.displayName ?? src.name,
    characterImage: _combatLogImage(live.displayImage),
    targetName: names.join(', '),
    optLabel: opt.label,
    pmCost: opt.pmCost,
    ...(roll.d20 != null ? {
      castD20: roll.d20,
      castIsCrit: !!roll.crit,
      castIsFumble: !!roll.fumble,
      ...(roll.fumble ? { castEC: true } : {}),
    } : {}),
    castEffect,
    createdAt: serverTimestamp(),
  });
}

async function _vttRollSelfMovement(src, opt, cast) {
  if (opt.autoHit) return { d20: null, crit: false, fumble: false };
  const conditionMode = _conditionStatRollMode(src, 'dexterite', 'check');
  const d1 = Math.floor(Math.random() * 20) + 1;
  const d2 = conditionMode === 'advantage' || conditionMode === 'disadvantage'
    ? Math.floor(Math.random() * 20) + 1 : null;
  let d20 = conditionMode === 'advantage' ? Math.max(d1, d2)
    : conditionMode === 'disadvantage' ? Math.min(d1, d2) : d1;
  const luck = await _consumeLuckyReroll(src.id, src, d20, d20 === 1, cast);
  if (luck) d20 = luck.d20;
  const critThreshold = Math.max(2, Math.min(20,
    (opt.mods?.chance?.rc ?? 20) - _conditionCritRangeBonusOf(src) - _armorSetCritRangeBonusOf(src)));
  return { d20, crit: d20 >= critThreshold, fumble: d20 === 1 };
}

async function _vttRollMovementSave(target, opt, movement, cast) {
  const saveStat = movement.saveStat || 'dexterite';
  const saveDC = Math.max(1, Math.min(40, parseInt(movement.saveDC, 10) || 11));
  const rollMode = _savingThrowRollMode(target, saveStat);
  const d1 = Math.floor(Math.random() * 20) + 1;
  const d2 = rollMode === 'advantage' || rollMode === 'disadvantage'
    ? Math.floor(Math.random() * 20) + 1 : null;
  let d20 = rollMode === 'advantage' ? Math.max(d1, d2)
    : rollMode === 'disadvantage' ? Math.min(d1, d2) : d1;
  const character = _characterForToken(target);
  const setSaveBonus = character ? (getArmorSetData(character).modifiers.saveBonus?.[saveStat] || 0) : 0;
  const mod = _tokenStatMod(target, saveStat) + setSaveBonus;
  let total = d20 + mod;
  const luck = await _consumeLuckyReroll(target.id, target, d20, d20 === 1 || total < saveDC, cast);
  if (luck) { d20 = luck.d20; total = d20 + mod; }
  return {
    saveStat, saveDC, mod, d20, total,
    d20rolls: luck ? [d1, ...(d2 == null ? [] : [d2]), luck.reroll] : (d2 == null ? null : [d1, d2]),
    rollMode,
    passed: d20 === 20 || (d20 !== 1 && total >= saveDC),
  };
}

// Jet de sauvegarde synchrone pour un effet d'arme de créature à l'impact
// (bonus avec JS, hors pipeline technique). Honore les états et les effets
// d'armure ; pas de relance de chance (effet secondaire).
// Réussite = nat 20, ou total ≥ DD hors nat 1.
function _beastImpactSave(target, stat, dc) {
  const saveStat = stat || 'constitution';
  const saveDC = Math.max(1, Math.min(40, parseInt(dc, 10) || 12));
  const mode = _savingThrowRollMode(target, saveStat);
  const d1 = Math.floor(Math.random() * 20) + 1;
  const d2 = (mode === 'advantage' || mode === 'disadvantage') ? Math.floor(Math.random() * 20) + 1 : null;
  const d20 = mode === 'advantage' ? Math.max(d1, d2) : mode === 'disadvantage' ? Math.min(d1, d2) : d1;
  const character = _characterForToken(target);
  const setSaveBonus = character ? (getArmorSetData(character).modifiers.saveBonus?.[saveStat] || 0) : 0;
  const total = d20 + _tokenStatMod(target, saveStat) + setSaveBonus;
  return { passed: d20 === 20 || (d20 !== 1 && total >= saveDC), d20, total, saveStat, saveDC };
}

// Résistance légendaire (trait `jsrate/reussit`) : si la créature `token` RATE un jet
// de sauvegarde et qu'il lui reste des usages ce combat, le jet devient une réussite
// (un usage consommé). Déterministe (automatique) : les attaques sont résolues sur le
// client de l'attaquant, souvent un joueur → pas de modale MJ fiable mi-résolution.
// Décompté via le même cadre que riposte/zero (`beastTraitUses` + `beastTraitCombatKey`,
// reset auto au combat). Combat requis (comme tout usage). Renvoie `{ flipped, patch, note }` :
// `patch` = écriture token à fusionner/chaîner, `note` = ligne de log. `token` patché localement.
export function _beastLegendaryResistSave(token) {
  if (!token?.beastId) return { flipped: false };
  const lr = beastLegendaryResist(VS.bestiary?.[token.beastId]?.traits);
  if (!lr) return { flipped: false };
  const combat = VS.session?.combat;
  if (!combat?.active) return { flipped: false };   // hors combat : pas de décompte → on n'y touche pas
  const key = combat.techniqueCombatKey || null;
  const uses = { ...(token.beastTraitCombatKey === key ? (token.beastTraitUses || {}) : {}) };
  if (lr.usages != null) {
    const spent = parseInt(uses[lr.key], 10) || 0;
    if (spent >= lr.usages) return { flipped: false };   // épuisé ce combat
    uses[lr.key] = spent + 1;
  }
  token.beastTraitCombatKey = key; token.beastTraitUses = uses;   // patch local immédiat
  const left = lr.usages != null ? ` · ${Math.max(0, lr.usages - (parseInt(uses[lr.key], 10) || 0))} restantes` : '';
  return {
    flipped: true,
    patch: { beastTraitCombatKey: key, beastTraitUses: uses },
    note: `🛡️ Résistance légendaire${lr.nom ? ` (${lr.nom})` : ''}${left}`,
  };
}

// Effet en rayon d'une créature (aura ou explosion) sur les tokens HOSTILES (type
// différent) vivants à portée. `effect` = {rayon, f, type, etat?, duree?, js?, nom}.
// `damageSave` : si vrai, `js` est un JS sur les DÉGÂTS (ok 'moitie' = moitié, sinon
// 0 en cas de réussite) — cas de l'explosion ; sinon `js` conditionne l'`etat` (aura).
// Dégâts bruts (pas de résistance de type, comme un tick DoT). Renvoie des notifs.
async function _vttBeastAoe(owner, effect, round = 0, { damageSave = false, label = 'aura', icon = '🔥' } = {}) {
  const notifs = [];
  const det = effect.f ? _rollDiceDetailed(String(effect.f)) : null;
  const victims = Object.values(VS.tokens).map(e => e?.data).filter(d =>
    d && d.id !== owner.id && d.pageId === owner.pageId && d.type !== owner.type
    && (_live(d).displayHp ?? d.hp ?? 1) > 0 && _tokenCellGap(owner, d) <= effect.rayon);
  for (const v of victims) {
    if (det && det.total > 0) {
      let dmg = det.total;
      if (damageSave && effect.js?.stat) {
        const sv = _beastImpactSave(v, effect.js.stat, effect.js.dd);
        if (sv.passed) dmg = effect.js.ok === 'moitie' ? Math.floor(det.total / 2) : 0;
      }
      if (dmg > 0) {
        const lV = _live(v);
        const curHp = lV.displayHp ?? v.hp ?? 20;
        const newHp = Math.max(0, curHp - dmg);
        if (newHp !== curHp) {
          await _setHp(v, newHp).catch(() => {});
          notifs.push(`${icon} ${dmg} (${label} ${effect.nom || ''}) → ${lV.displayName ?? v.name}`);
        }
      }
    }
    // État optionnel (aura) — save « annule » conditionne l'application (pas en explosion).
    if (!damageSave && effect.etat) {
      const lib = CONDITION_BY_ID[effect.etat];
      if (lib) {
        const res = etatResistanceEntry(v, effect.etat, lib);
        let apply = res?.k !== 'imm';
        if (apply && effect.js?.stat) apply = !_beastImpactSave(v, effect.js.stat, effect.js.dd).passed;
        const before = v.conditions || [];
        if (apply && !before.some(c => c.id === effect.etat)) {
          const dur = Math.max(1, effect.duree || 1);
          const cond = {
            id: effect.etat, appliedAt: Date.now(), appliedBy: owner.id, source: effect.nom || 'Aura',
            saveDC: effect.js?.dd || lib.defaultDC || null, saveStat: effect.js?.stat || lib.defaultSaveStat || null,
            expiresAtRound: round > 0 ? round + dur - 1 : null,
            ...(round === 0 ? { pendingDuration: dur } : {}),
          };
          const prepared = await _vttConditionsBeforeStateApplication({ ...v, conditions: before }, lib);
          const conditions = [...prepared.filter(c => c.id !== effect.etat), cond];
          _vttPatchTokenOptimistically(v.id, { conditions });
          await updateDoc(_tokRef(v.id), { conditions }).catch(() => _vttPatchTokenOptimistically(v.id, { conditions: before }));
          notifs.push(`${lib.icon || '✨'} ${lib.label} (${label}) → ${_live(v).displayName ?? v.name}`);
        }
      }
    }
  }
  return notifs;
}

// Auras de créature (traits debut/fin) : à chaque round, chaque créature applique son
// effet en rayon (dégâts bruts + état éventuel). Appelé par `_vttNextRound`.
export async function _vttApplyBeastAuras(round = 0) {
  const notifs = [];
  for (const id of Object.keys(VS.tokens)) {
    const owner = VS.tokens[id]?.data;
    if (!owner?.beastId) continue;
    for (const au of beastTurnAuras(VS.bestiary?.[owner.beastId]?.traits)) {
      notifs.push(...await _vttBeastAoe(owner, au, round, { damageSave: false, label: 'aura', icon: '🔥' }));
    }
  }
  return notifs;
}

async function _vttPublishMovementSave(target, opt, result, conditionLabel) {
  const live = _live(target);
  return _vttPublishOptimisticLog({
    type: 'save',
    statsExcluded: opt?.countInStats === false || opt?._simulatedAction === true,
    statsSource: opt?._itemAction ? 'item' : 'spell',
    authorId: STATE.user?.uid || null,
    authorName: _vttMovementAuthorName(),
    tokenName: live.displayName ?? target.name,
    characterImage: _combatLogImage(live.displayImage),
    ..._vttLogTargetFields(target),
    conditionLabel,
    sortLabel: opt.label || 'Déplacement',
    statLabel: _vttMovementStatLabel(result.saveStat),
    mod: result.mod, d20: result.d20,
    d20rolls: result.d20rolls, rollMode: result.rollMode,
    total: result.total, dd: result.saveDC,
    passed: result.passed,
    createdAt: serverTimestamp(),
  });
}

// Push/Pull : déplace la cible cliquée le long de l'axe lanceur↔cible (sans dégât).
async function _vttCastPushPull(srcId, tgtId, opt, d) {
  const src = VS.tokens[srcId]?.data, tgt = VS.tokens[tgtId]?.data;
  if (!src || !tgt) return;
  if (src.id === tgt.id) { showNotif('Choisis une cible (pas toi-même)', 'error'); return; }
  if (!_isAimTargetInRange(srcId,tgtId,opt)) return;
  const undo = _captureUndoSnapshot(srcId, [tgtId], {
    positionIds: [tgtId], cooldownIds: [srcId],
  });
  const cast = _prepareDirectCast(src, opt, undo);
  if (!cast) return;
  const save = await _vttRollMovementSave(tgt, opt, d, cast);
  const destination = save.passed ? null : _forcedDestination(src,tgt,d.mode,d.cells);
  const moved = destination?.moved || 0;
  if (moved) cast.patchToken(tgtId, {col:destination.col,row:destination.row});
  if (!(await cast.commit())) return;
  if (moved) _vttSetTokenGridPosition(tgt,destination.col,destination.row);
  const verb = d.mode === 'pull' ? 'Attraction' : 'Poussée';
  const tgtName = _live(tgt).displayName ?? tgt.name;
  const statLabel = _vttMovementStatLabel(d.saveStat || 'dexterite').toUpperCase();
  const statsDelta = _applyCastStatsDelta(src, opt);
  await _vttPublishMovementCast(src, [tgtId], opt, undo,
    `${verb} sur ${tgtName} · JS ${statLabel} DD ${save.saveDC}`,
    {}, statsDelta).catch(error => console.warn('[vtt] journal du déplacement',error));
  const effect = moved > 0 ? `${verb} de ${plural(moved, 'case')}` : 'Déplacement bloqué';
  await _vttPublishMovementSave(tgt, opt, save, save.passed ? 'Déplacement forcé' : effect)
    .catch(error => console.warn('[vtt] journal de sauvegarde',error));
  showNotif(save.passed ? `${tgtName} résiste à ${opt.label}` : `${effect} · ${tgtName}`,
    moved > 0 ? 'success' : 'info');
}
// Déplacement "Soi" : losange de cases atteignables (distance Manhattan, comme le
// déplacement classique), clic sur une case libre → le lanceur s'y déplace.
function _selfClear() {
  const hud = document.getElementById('vtt-self-hud');
  hud?.remove();
  _selfCells.forEach(r => r.destroy());
  _selfCells = [];
  _selfCtx = null;
  VS.layers.grid?.batchDraw();
  VS.layers.overlay?.batchDraw();
  const container = VS.stage?.container?.();
  if (container) container.style.cursor = '';
}

// Échange lanceur↔cible : chacun doit tenir dans la grille à la place de l'autre
// sans recouvrir un 3e token (ni l'autre, pour des tailles différentes).
function _selfSwapFits(src, tgt) {
  const { cols, rows } = VS.activePage;
  const ds = _tokenDims(src), dt = _tokenDims(tgt);
  const A = { c: tgt.col, r: tgt.row, ...ds };   // lanceur après échange
  const B = { c: src.col, r: src.row, ...dt };   // cible après échange
  const inGrid = b => b.c >= 0 && b.r >= 0 && b.c + b.w <= cols && b.r + b.h <= rows;
  const ov = (a, b) => a.c < b.c + b.w && a.c + a.w > b.c && a.r < b.r + b.h && a.r + a.h > b.r;
  if (!inGrid(A) || !inGrid(B) || ov(A, B)) return false;
  return !Object.values(VS.tokens).some(e => {
    const d = e?.data;
    if (!d || d.id === src.id || d.id === tgt.id || d.pageId !== src.pageId) return false;
    const O = { c: d.col, r: d.row, ..._tokenDims(d) };
    return ov(A, O) || ov(B, O);
  });
}

function _startSelfMove(srcId, opt, cells, swap = false) {
  _zoneClear(); _selfClear();
  _clearHL(); // retire les cases de déplacement classique pour éviter la confusion
  const src = VS.tokens[srcId]?.data; if (!src || !VS.layers.grid || !VS.activePage) return;
  const mv  = Math.max(1, cells || 1);
  _selfCtx = { srcId, cells: mv, opt, swapIds: new Set() };
  const K = window.Konva;
  const dim = _tokenDims(src);
  const { cols, rows } = VS.activePage;
  for (let dc = -mv; dc <= mv; dc++) for (let dr = -mv; dr <= mv; dr++) {
    if (Math.abs(dc) + Math.abs(dr) > mv || (!dc && !dr)) continue; // losange Manhattan
    const c = src.col + dc, r = src.row + dr;
    if (c < 0 || r < 0 || c + dim.w > cols || r + dim.h > rows) continue;
    if (_selfCellOccupied(c, r, dim, src)) continue;
    const rect = new K.Rect({
      x: c * CELL, y: r * CELL, width: dim.w * CELL, height: dim.h * CELL,
      fill: 'rgba(180,127,255,0.30)', stroke: 'rgba(180,127,255,0.8)', strokeWidth: 1.5, listening: true,
    });
    const tc = c, tr = r;
    rect.on('click tap', async e => { if (e.evt.button > 0) return; e.cancelBubble = true; await _selfMoveTo(tc, tr); });
    rect.on('contextmenu', e => { e.evt.preventDefault(); });
    VS.layers.grid.add(rect);
    _selfCells.push(rect);
  }
  // Échange de place : tokens dont la case d'origine est à portée → surlignés en or,
  // le clic sur le token (calque au-dessus) est capté par handleTokenAction.
  if (swap) Object.values(VS.tokens).forEach(e => {
    const d = e?.data;
    if (!d || d.id === src.id || d.pageId !== src.pageId) return;
    if (!STATE.isAdmin && (d.visible === false || !e.shape?.visible())) return;
    const dist = Math.abs(d.col - src.col) + Math.abs(d.row - src.row);
    if (dist < 1 || dist > mv || !_selfSwapFits(src, d)) return;
    const od = _tokenDims(d);
    const rect = new K.Rect({
      x: d.col * CELL, y: d.row * CELL, width: od.w * CELL, height: od.h * CELL,
      fill: 'rgba(232,184,75,0.30)', stroke: 'rgba(232,184,75,0.9)', strokeWidth: 2, listening: false,
    });
    VS.layers.grid.add(rect);
    _selfCells.push(rect);
    _selfCtx.swapIds.add(d.id);
  });
  VS.layers.grid.batchDraw();
  _showSelfHud();
}

// Échange de place lanceur ↔ token cliqué (sort de déplacement Soi autorisé à échanger).
async function _selfSwapWith(tgtId) {
  if (!_selfCtx?.swapIds?.has(tgtId)) return;
  const { srcId, opt, cells } = _selfCtx;
  const src = VS.tokens[srcId]?.data, tgt = VS.tokens[tgtId]?.data;
  if (!src || !tgt || !VS.activePage || tgt.pageId !== src.pageId
      || (!STATE.isAdmin && (tgt.visible === false || !VS.tokens[tgtId].shape?.visible()))
      || Math.abs(src.col-tgt.col) + Math.abs(src.row-tgt.row) > cells || !_selfSwapFits(src, tgt)) {
    showNotif('Échange impossible : vérifie la portée et les cases libres.', 'warning');
    return;
  }
  _selfClear();
  const undo = _captureUndoSnapshot(srcId, [tgtId], {
    positionIds: [srcId, tgtId], cooldownIds: [srcId],
  });
  const cast = _prepareDirectCast(src, opt, undo);
  if (!cast) return;
  const from = { col:src.col, row:src.row }, to = { col:tgt.col, row:tgt.row };
  const castRoll = await _vttRollSelfMovement(src, opt, cast);
  if (!castRoll.fumble) {
    Object.assign(cast.token,to);
    cast.patchToken(tgtId,from);
  }
  if (!(await cast.commit())) return;
  const statsDelta = _applyCastStatsDelta(src, opt, {
    natural: castRoll.d20, result: castRoll.d20, crit: castRoll.crit, fumble: castRoll.fumble,
  });
  const name = _live(src).displayName ?? src.name;
  const tgtName = _live(tgt).displayName ?? tgt.name;
  if (castRoll.fumble) {
    await _vttPublishMovementCast(src, [tgtId], opt, undo,
      '💔 Échec critique (d20 = 1) — échange de place raté', castRoll, statsDelta).catch(() => {});
    showNotif(`💔 Échec critique ! ${opt.label} raté`, 'error');
    return;
  }
  _vttSetTokenGridPosition(src, to.col, to.row);
  _vttSetTokenGridPosition(tgt, from.col, from.row);
  await _vttPublishMovementCast(src, [tgtId], opt, undo,
    `${castRoll.d20 == null ? '✅ Réussite automatique' : `🎲 ${castRoll.d20}${castRoll.crit ? ' 💥 RC' : ''}`} · 🔄 échange sa place avec ${tgtName}`,
    castRoll, statsDelta).catch(() => {});
  showNotif(`🔄 ${name} échange sa place avec ${tgtName} (${opt.label})`, 'success');
}

async function _selfMoveTo(col, row) {
  if (!_selfCtx) return;
  const { srcId, opt } = _selfCtx;
  const src = VS.tokens[srcId]?.data; if (!src) { _selfClear(); return; }
  const dist = Math.abs(col - src.col) + Math.abs(row - src.row);
  if (!dist || dist > _selfCtx.cells || _selfCellOccupied(col, row, _tokenDims(src), src)) {
    showNotif('Cette case n’est plus disponible. Choisis une autre destination.', 'warning');
    return;
  }
  const name = _live(src).displayName ?? src.name;
  _selfClear();
  const undo = _captureUndoSnapshot(srcId, [], {
    positionIds: [srcId], cooldownIds: [srcId],
  });
  const cast = _prepareDirectCast(src, opt, undo);
  if (!cast) return;
  const castRoll = await _vttRollSelfMovement(src, opt, cast);
  if (!castRoll.fumble) Object.assign(cast.token, { col, row });
  if (!(await cast.commit())) return;
  const statsDelta = _applyCastStatsDelta(src, opt, {
    natural: castRoll.d20, result: castRoll.d20, crit: castRoll.crit, fumble: castRoll.fumble,
  });
  if (castRoll.fumble) {
    await _vttPublishMovementCast(src, [srcId], opt, undo,
      '💔 Échec critique (d20 = 1) — déplacement personnel raté', castRoll, statsDelta).catch(() => {});
    showNotif(`💔 Échec critique ! ${opt.label} raté`, 'error');
    return;
  }
  _vttSetTokenGridPosition(src, col, row);
  await _vttPublishMovementCast(src, [srcId], opt, undo,
    `${castRoll.d20 == null ? '✅ Réussite automatique' : `🎲 ${castRoll.d20}${castRoll.crit ? ' 💥 RC' : ''}`} · 🏃 déplacement réussi de ${plural(dist, 'case')}`,
    castRoll, statsDelta).catch(() => {});
  showNotif(`🏃 ${name} se déplace de ${plural(dist, 'case')} (${opt.label})`, 'success');
}

// ══ Sorts Lumière ═══════════════════════════════════════════════════════════
// Lumières actives fournies au brouillard : buffs « spell_light » portés par un
// token (suivent ses déplacements) + zones de sort posées avec `lightRadius`.
// Sur un token, la lumière AJOUTE `bonus` cases à son éclairage actuel : sa vision
// partagée pour un personnage joueur, 0 pour une créature / un PNJ.
function _vttSpellLights(page, tokens) {
  if (!page) return [];
  const round = effectRound(VS.session?.combat);
  const alive = b => effectIsActive(b, round);
  const out = [];
  for (const entry of Object.values(tokens || {})) {
    const t = entry?.data;
    if (!t || t.pageId !== page.id) continue;
    const lights = (t.buffs || []).filter(b => b?.type === 'spell_light' && alive(b));
    if (!lights.length) continue;
    const bonus = lights.reduce((sum, b) => sum + (Number(b.bonus) || 0), 0);
    const legacy = lights.reduce((m, b) => Math.max(m, Number(b.radius) || 0), 0);   // anciens buffs « sur soi »
    const sharesVision = t.visible !== false && (t.type === 'player' || (!t.type && !!t.characterId));
    const base = sharesVision && !fogHasUnlimitedVision(page, t) ? fogVisionRadiusCells(page, t) : 0;
    const radius = Math.max(legacy, bonus > 0 ? base + bonus : 0);
    if (radius > 0) {
      const d = _tokenDims(t);
      out.push({ x: t.col + d.w / 2, y: t.row + d.h / 2, radius });
    }
  }
  for (const entry of Object.values(_annotations)) {
    const d = entry?.data;
    if (d?.type !== 'spellzone' || !(Number(d.lightRadius) > 0) || d.pageId !== page.id) continue;
    out.push({ x: d.x / CELL, y: d.y / CELL, radius: Number(d.lightRadius) });
  }
  return out;
}

// Jet de cast d'un sort Lumière (réussite dès 2) : un 1 naturel = échec critique,
// sort raté mais coût payé. Publie le log « cast » (réussite ou échec) dans le chat.
async function _vttLightCast(src, opt, targetName, effectLbl, tgtId, stageLight) {
  const undo = _captureUndoSnapshot(src.id, tgtId ? [tgtId] : []);
  const cast = _prepareDirectCast(src, opt, undo);
  if (!cast) return false;
  let d20 = Math.floor(Math.random() * 20) + 1;
  const luck = await _consumeLuckyReroll(src.id, src, d20, d20 === 1, cast);
  if (luck) d20 = luck.d20;
  const fumble = d20 === 1;
  const crit = !fumble && d20 >= Math.max(2, Math.min(20, (opt.mods?.chance?.rc ?? 20) - _conditionCritRangeBonusOf(src) - _armorSetCritRangeBonusOf(src)));
  if (!fumble) {
    stageLight(cast,undo);
    const conditions = _casterConcentration(src, opt);
    if (conditions) cast.token.conditions = conditions;
  }
  if (!(await cast.commit())) return false;
  const statsDelta = _applyCastStatsDelta(src, opt, { natural: d20, result: d20, crit, fumble });
  const lS = _live(src);
  const costLbl = opt.pmCost > 0 ? `, ${opt.pmCost} ${_RES_LABEL[opt.costRes || 'pm'] || 'PM'} perdus` : '';
  void _publishCombatLog({
    ..._statsLogMeta(opt),
    type:'cast', undo,
    ...(_hasStatsDelta(statsDelta) ? { statsDelta } : {}),
    ..._vttLogSourceFields(src),
    authorId: STATE.user?.uid || null,
    authorName: STATE.profile?.pseudo || STATE.profile?.prenom || '?',
    casterName: lS.displayName ?? src.name,
    characterImage: _combatLogImage(lS.displayImage),
    targetName,
    optLabel: opt.label, pmCost: opt.pmCost,
    castD20: d20, castIsCrit: crit, castIsFumble: fumble, ...(fumble ? { castEC: true } : {}),
    castEffect: fumble
      ? `💔 Échec critique (d20 = 1) — sort raté${costLbl}`
      : `🎲 ${d20}${crit ? ' 💥 RC' : ''} · ${effectLbl}`,
    createdAt: serverTimestamp(),
  }).catch(() => {});
  if (fumble) showNotif(`💔 Échec critique ! ${opt.label} raté${costLbl ? ` — ${costLbl.slice(2)}` : ''}`, 'error');
  return !fumble;
}

// Lumière : choix d'une case au sol (source posée) ou d'un token (éclairage +3 m)
// à portée. Réutilise le HUD/les cases du déplacement « soi ».
function _startLightPlacement(srcId, opt) {
  _zoneClear(); _selfClear();
  _clearHL();
  const layer = VS.layers.overlay || VS.layers.grid;
  const src = VS.tokens[srcId]?.data; if (!src || !layer || !VS.activePage) return;
  const range = _zoneReach(opt);
  const radius = opt.lightRadius || 3;
  _selfCtx = { srcId, cells: range, opt, swapIds: new Set(), lightIds: new Set() };
  const K = window.Konva;
  const { cols, rows } = VS.activePage;
  // Tokens à portée (lanceur compris) : surlignés en or, le clic est capté par
  // handleTokenAction (calque des tokens). Leurs cases ne captent donc pas le clic.
  const tokenCells = new Set();
  Object.values(VS.tokens).forEach(e => {
    const d = e?.data;
    if (!d || d.pageId !== src.pageId || (!STATE.isAdmin && (d.visible === false || !e.shape?.isVisible()))) return;
    if (Math.abs(d.col - src.col) + Math.abs(d.row - src.row) > range) return;
    const od = _tokenDims(d);
    for (let x = 0; x < od.w; x++) for (let y = 0; y < od.h; y++) tokenCells.add(`${d.col + x},${d.row + y}`);
    const rect = new K.Rect({
      x: d.col * CELL, y: d.row * CELL, width: od.w * CELL, height: od.h * CELL,
      fill: 'rgba(232,184,75,0.28)', stroke: '#e8b84b', strokeWidth: 3, cornerRadius: 6, listening: false,
    });
    layer.add(rect);
    _selfCells.push(rect);
    _selfCtx.lightIds.add(d.id);
  });
  // Aperçu au survol : case ciblée + rayon de la lumière qui sera posée.
  const preview = new K.Group({ listening: false, visible: false });
  const previewHalo = new K.Circle({ radius: radius * CELL, fill: 'rgba(249,215,28,0.10)', stroke: 'rgba(249,215,28,0.9)', strokeWidth: 2, dash: [10, 6] });
  const previewCell = new K.Rect({ width: CELL, height: CELL, fill: 'rgba(249,215,28,0.55)', stroke: '#fde047', strokeWidth: 3 });
  const previewIcon = new K.Text({ text: '💡', fontSize: CELL * 0.55, width: CELL, height: CELL, align: 'center', verticalAlign: 'middle' });
  preview.add(previewHalo, previewCell, previewIcon);
  _selfCells.push(preview);
  for (let dc = -range; dc <= range; dc++) for (let dr = -range; dr <= range; dr++) {
    if (Math.abs(dc) + Math.abs(dr) > range) continue;
    const c = src.col + dc, r = src.row + dr;
    if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
    const onToken = tokenCells.has(`${c},${r}`);
    const rect = new K.Rect({
      x: c * CELL, y: r * CELL, width: CELL, height: CELL,
      fill: 'rgba(249,215,28,0.30)', stroke: 'rgba(253,224,71,0.95)', strokeWidth: 1.5,
      listening: !onToken,
    });
    if (!onToken) {
      const tc = c, tr = r;
      rect.on('mouseenter', () => {
        previewHalo.position({ x: (tc + 0.5) * CELL, y: (tr + 0.5) * CELL });
        previewCell.position({ x: tc * CELL, y: tr * CELL });
        previewIcon.position({ x: tc * CELL, y: tr * CELL });
        preview.visible(true); layer.batchDraw();
        VS.stage?.container() && (VS.stage.container().style.cursor = 'pointer');
      });
      rect.on('mouseleave', () => {
        preview.visible(false); layer.batchDraw();
        VS.stage?.container() && (VS.stage.container().style.cursor = '');
      });
      rect.on('click tap', async e => { if (e.evt.button > 0) return; e.cancelBubble = true; await _vttPlaceLight(tc, tr); });
      rect.on('contextmenu', e => { e.evt.preventDefault(); });
    }
    layer.add(rect);
    _selfCells.push(rect);
  }
  layer.add(preview);
  layer.batchDraw();
  _showSelfHud();
}

// Bonus d'éclairage d'une lumière posée sur un token : 3 m (en cases, arrondi haut).
const _VTT_LIGHT_TOKEN_BONUS_M = 3;
const _vttLightTokenBonusCells = () => Math.max(1, Math.ceil(_VTT_LIGHT_TOKEN_BONUS_M / CELL_M));

async function _vttPlaceLight(col, row) {
  if (!_selfCtx) return;
  const { srcId, opt } = _selfCtx;
  const src = VS.tokens[srcId]?.data;
  _selfClear();
  if (!src) return;
  const radius = opt.lightRadius || 3;
  if (Math.abs(col-src.col) + Math.abs(row-src.row) > _zoneReach(opt)) {
    showNotif('Cette case n’est plus à portée.', 'warning');
    return;
  }
  if (!(await _vttLightCast(src, opt, 'Case au sol', `Lumière posée · rayon ${radius} cases`, null, (cast,undo) => {
    const ref = doc(_annotCol());
    cast.batch.set(ref, _spellZoneData(srcId, opt,
      { x:(col+0.5)*CELL, y:(row+0.5)*CELL, w:CELL, h:CELL },
      { lightRadius:radius, casterId:srcId, sortLabel:opt.label || '' }));
    undo.createdAnnots = [ref.id];
  }))) return;
  fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
  showNotif(`💡 ${opt.label} : lumière de ${radius} cases posée`, 'success');
}

// Lumière sur un token : buff « spell_light » (+3 m d'éclairage, suit le token,
// durée du sort, rompu avec la concentration du lanceur). Un même sort du même
// lanceur remplace sa lumière précédente sur ce token.
async function _vttLightOnToken(tgtId) {
  if (!_selfCtx?.lightIds?.has(tgtId)) return;
  const { srcId, opt } = _selfCtx;
  const src = VS.tokens[srcId]?.data, tgt = VS.tokens[tgtId]?.data;
  _selfClear();
  if (!src || !tgt) return;
  const tgtName = _live(tgt).displayName ?? tgt.name;
  const bonus = _vttLightTokenBonusCells();
  if (tgt.pageId !== src.pageId || (!STATE.isAdmin && (tgt.visible === false || !VS.tokens[tgtId].shape?.visible()))
    || Math.abs(src.col-tgt.col) + Math.abs(src.row-tgt.row) > _zoneReach(opt)) {
    showNotif('Cette cible n’est plus disponible.', 'warning');
    return;
  }
  if (!(await _vttLightCast(src, opt, tgtName, `+${_VTT_LIGHT_TOKEN_BONUS_M} m d’éclairage`, tgtId, cast => {
    const light = { ..._buffShared(opt, srcId), type:'spell_light', bonus, icon:'💡' };
    const previous = tgtId === srcId ? cast.token.buffs ?? tgt.buffs : tgt.buffs;
    const buffs = (previous || []).filter(b => !(b.type === 'spell_light' && b.sortLabel === opt.label && b.casterId === srcId));
    cast.patchToken(tgtId, {buffs:[...buffs, light]});
  }))) return;
  fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
  showNotif(`💡 ${opt.label} : +${_VTT_LIGHT_TOKEN_BONUS_M} m d'éclairage pour ${tgtName}`, 'success');
}

function _selfMoveCancel() { _selfClear(); _vttReturnToActions(); }

function _showSelfHud() {
  const { srcId, opt, cells, lightIds, swapIds } = _selfCtx;
  const hint = lightIds
    ? `Au sol : rayon de ${plural(opt.lightRadius || 3,'case')}. Sur un pion doré : +${_VTT_LIGHT_TOKEN_BONUS_M} m de lumière.`
    : swapIds?.size ? 'Choisis une case ou un pion doré pour échanger vos positions.' : 'Choisis une case libre.';
  _targetGuide({
    id:'vtt-self-hud', srcId, label:opt.label || 'Déplacement', step:'Placement',
    info:plural(cells,'case'), cancel:'_selfMoveCancel',
    hint,
  });
}

// ── Sélecteur d'invocations AU LANCEMENT (versatilité : on choisit dans le VTT) ──
let _invPickState = null;
function _vttPickInvocations(srcId, tgtId, opt, optIdx) {
  const src = VS.tokens[srcId]?.data;
  const ownerId = src?.characterId || src?.summonOwnerCharId;
  const c = ownerId ? VS.characters[ownerId] : null;
  const fullLibrary = Array.isArray(c?.invocations) ? c.invocations : [];
  const max = opt?.mods?.invocation?.maxInvocations || 1;
  const selection = normalizeInvocationSelection(opt?.mods?.invocation?.selection);
  if (!fullLibrary.length) {
    if (selection.mode === 'selected' || opt?.mods?.invocation?.allowLegacy === false) {
      showNotif('Aucune invocation n’est disponible dans la bibliothèque de ce personnage.', 'warning');
      return;
    }
    // Ancien sort sans bibliothèque → invocation générique, sans sélecteur.
    _startZonePlacement(srcId, tgtId, { ...opt, _invSelDone:true }, optIdx);
    return;
  }
  const lib = invocationsAllowedForSpell(fullLibrary, selection).filter(iv => iv?.id);
  if (!lib.length) {
    showNotif('Ce sort ne possède aucune invocation autorisée disponible.', 'warning');
    return;
  }
  // Les ids du sort définissent la liste AUTORISÉE, pas une pré-sélection.
  // Le joueur choisit donc explicitement à chaque lancement.
  _invPickState = { srcId, tgtId, opt, optIdx, lib, max:Math.min(lib.length,max), ids:[] };
  openModal('Choisir les invocations', _renderInvPickBody(_invPickState, _live(src).displayName || src.name));
  const root = document.querySelector('#modal-body .vtt-inv-picker');
  if (root) {
    _bindResolutionGrip(root);
    _placeResolutionPanel();
    const search = root.querySelector('input');
    search?.addEventListener('input', () => {
      const term = _norm(search.value.trim());
      let found = false;
      for (const card of root.querySelectorAll('.vtt-inv-option')) {
        card.hidden = !card.dataset.name.includes(term);
        if (!card.hidden) found = true;
      }
      root.querySelector('.vtt-inv-empty').hidden = found;
      root.querySelector('.vtt-inv-options').scrollTop = 0;
    });
  }
  setModalCloseGuard(() => {
    _invPickState = null;
    _restoreAttackSourceSelection();
    return false;
  });
}

function _renderInvPickBody({opt, lib, max}, actor) {
  const cards = lib.map(iv => {
    const stats = summonCastStats(iv, opt.mods.invocation.bonuses);
    const name = iv.nom || 'Invocation';
    const portrait = iv.image ? `<img src="${_esc(iv.image)}" alt="" loading="lazy">` : _esc(name[0].toUpperCase());
    return `<button type="button" class="vtt-inv-option" data-name="${_esc(_norm(name))}"
        data-vtt-fn="_invPickToggle" data-vtt-args="${_esc(iv.id)}" aria-pressed="false">
      <span class="vtt-inv-portrait">${portrait}</span>
      <span class="vtt-inv-name"><strong>${_esc(name)}</strong><small>Niv. ${stats.niveau} · ${_esc(stats.attaque)} · ${plural(stats.portee,'case')}</small></span>
      <span class="vtt-inv-stat">${stats.hp}<small> / ${stats.pv} PV</small></span>
      <span class="vtt-inv-stat">${stats.ca}<small> CA</small></span>
      <span class="vtt-inv-order" aria-hidden="true">+</span>
    </button>`;
  }).join('');
  const cost = opt.pmCost > 0 ? `${opt.pmCost} ${_RES_LABEL[_optCostRes(opt)] || 'PM'}` : 'Gratuit';
  return `<section class="vtt-inv-picker" tabindex="-1" data-modal-initial-focus>
    <div class="vtt-inv-lead"><strong>${_esc(actor)}</strong> · ${_esc(opt.label)} · ${_esc(cost)}</div>
    <div class="vtt-inv-hint">${max > 1 ? 'Sélectionne les créatures dans l’ordre de placement.' : 'Sélectionne une créature à placer sur la carte.'}
      <output>0 / ${max}</output>
    </div>
    ${lib.length >= 6 ? '<input type="search" aria-label="Filtrer les invocations" placeholder="Rechercher une invocation…" autocomplete="off">' : ''}
    <div class="vtt-inv-options">${cards}<p class="vtt-inv-empty" hidden>Aucune invocation trouvée.</p></div>
    <footer class="vtt-atk-footer">
      <button type="button" data-vtt-fn="_invPickCancel">${_actModalReturn ? 'Retour' : 'Annuler'}</button>
      <button type="button" class="vtt-atk-launch" data-vtt-fn="_invPickConfirm" disabled>Placer sur la carte</button>
    </footer>
  </section>`;
}
function _invPickToggle(id) {
  const st = _invPickState;
  const root = document.querySelector('#modal-body .vtt-inv-picker');
  if (!st || !root || !st.lib.some(iv => String(iv.id) === String(id))) return;
  st.ids = toggleInvocationChoice(st.ids, id, st.max);
  root.querySelector('output').textContent = `${st.ids.length} / ${st.max}`;
  root.querySelector('[data-vtt-fn="_invPickConfirm"]').disabled = !st.ids.length;
  for (const card of root.querySelectorAll('.vtt-inv-option')) {
    const index = st.ids.indexOf(card.dataset.vttArgs);
    card.disabled = st.max > 1 && index < 0 && st.ids.length >= st.max;
    card.setAttribute('aria-pressed', String(index >= 0));
    card.querySelector('.vtt-inv-order').textContent = index >= 0 ? index + 1 : card.disabled ? '' : '+';
  }
}

function _invPickConfirm() {
  const st = _invPickState; if (!st?.ids.length) return;
  const { srcId, tgtId, opt, optIdx } = st;
  const src = VS.tokens[srcId]?.data;
  if (!src || src.pageId !== VS.activePage?.id || !_canControlToken(src)) {
    closeModalDirect();
    showNotif('Le lanceur n’est plus disponible.', 'warning');
    return;
  }
  clearModalCloseGuard();
  _invPickState = null;
  closeModalDirect();
  _startZonePlacement(srcId, tgtId, { ...opt, _invSelIds:st.ids, _invSelDone:true }, optIdx);
}

function _invPickCancel() {
  _invPickState = null;
  clearModalCloseGuard();
  closeModalDirect();
  if (!_vttReturnToActions()) _restoreAttackSourceSelection();
}

// Sauvegarde les PV/PM courants d'un token d'invocation sur l'entrée de
// bibliothèque du lanceur (pendant une restauration ou avant la désinvocation).
// L'instance unique réapparaît ainsi avec son dernier état connu.
// Best-effort (écriture autorisée surtout pour le propriétaire / le MJ).
export async function _persistInvocationState(tokData) {
  try {
    const t = (tokData?.id && VS.tokens[tokData.id]?.data) ? VS.tokens[tokData.id].data : tokData;
    if (!t || t.summonKind !== 'invocation' || !t.summonInvId) return;
    const charId = t.summonOwnerCharId; if (!charId) return;
    const c = VS.characters[charId]; if (!c || !Array.isArray(c.invocations)) return;
    const inv = c.invocations.find(iv => iv.id === t.summonInvId); if (!inv) return;
    inv.currentHp = Math.max(0, parseInt(t.hp ?? inv.currentHp ?? inv.stats?.pv) || 0);
    inv.currentPm = Math.max(0, parseInt(t.pm ?? inv.currentPm ?? inv.stats?.pmMax) || 0);
    await updateDoc(_chrRef(charId), { invocations: c.invocations });
  } catch (_) { /* non bloquant */ }
}

// Personnage crédité par les statistiques pour un token donné : le perso lié, ou
// — pour une INVOCATION (characterId null) — le personnage du LANCEUR
// (summonOwnerCharId). Ainsi les dégâts/soins/actions d'une invocation comptent
// pour son propriétaire. Le nom est résolu sur le perso propriétaire (pas le nom
// « 🐾 … de X » de l'invocation).
function _statsActor(t) {
  if (t?.characterId) {
    const character = VS.characters[t.characterId];
    return { id: t.characterId, name: character?.nom || _live(t)?.displayName || t.name || '' };
  }
  if (t?.summonOwnerCharId) {
    const oc = VS.characters[t.summonOwnerCharId];
    return { id: t.summonOwnerCharId, name: oc?.nom || t.name || '' };
  }
  return { id: null, name: t?.name || '' };
}

function _hasStatsDelta(delta) {
  return !!(delta?.chars && Object.keys(delta.chars).length);
}

function _ensureStatsActionId(opt = {}) {
  if (!opt._statsActionId) {
    opt._statsActionId = randomId();
  }
  return opt._statsActionId;
}

function _statsLogMeta(opt = {}) {
  const item = opt?._itemAction;
  const statsKinds = classifySpellStatKinds(opt);
  const simulated = opt?._simulatedAction === true;
  return {
    statsActionId: _ensureStatsActionId(opt),
    statsExcluded: opt?.countInStats === false || simulated,
    ...(simulated ? { simulated: true } : {}),
    statsSource: item ? 'item' : (opt?.sortIdx !== undefined ? 'spell' : 'weapon'),
    statsKinds,
    ...(opt?.pmCost > 0 ? { pmCost: opt.pmCost, costRes: _optCostRes(opt) } : {}),
    ...(item ? {
      statsItemId: item.itemId || null,
      statsItemName: item.itemNom || null,
      statsItemActionId: item.actionId || null,
    } : {}),
  };
}

function _castStatKinds(opt = {}) {
  return classifySpellStatKinds(opt);
}

function _buildCastStatsDelta(src, opt, roll = {}) {
  const actor = _statsActor(src);
  const delta = { chars: {} };
  if (opt?.countInStats === false || opt?._simulatedAction === true) return delta;
  const isSpellLike = opt?.sortIdx !== undefined || !!opt?.spellId || !!opt?.isUtil || !!opt?.isCaSort || !!opt?.isHeal || !!opt?.isInvocation;
  if (!actor.id || (!isSpellLike && !(opt?.pmCost > 0))) return delta;
  const kinds = _castStatKinds(opt);
  accCastDelta(delta, {
    casterId: actor.id,
    casterName: actor.name,
    spellName: isSpellLike ? (opt.label || 'Sort') : null,
    pm: ((opt.costRes||'pm')==='pm' ? (opt.pmCost||0) : 0),
    tactical: kinds.tactical ? 1 : 0,
    support: kinds.support ? 1 : 0,
    affliction: kinds.affliction ? 1 : 0,
    control: kinds.control ? 1 : 0,
    natural: roll.natural ?? null,
    result: roll.result ?? null,
    crit: roll.crit === true,
    fumble: roll.fumble === true,
  });
  return delta;
}

function _applyCastStatsDelta(src, opt, roll = {}) {
  const delta = _buildCastStatsDelta(src, opt, roll);
  if (_hasStatsDelta(delta)) applyStatsDelta(delta, +1);
  return delta;
}

// Construire les pions avant de valider le sort. Une sélection ne crée
// jamais un pion dans la partie avant confirmation de tous les placements.
function _summonData({kind, srcId, col, row, opt, idx, durationTurns = 2}) {
  if (!VS.activePage) return null;
  const src = VS.tokens[srcId]?.data; if (!src) return null;
  const round = effectRound(VS.session?.combat);
  const baseRound = Math.max(1, round);
  const ownerName = _live(src).displayName ?? src.name;

  // Snap dans les bornes de la page (commun à tous les kinds)
  const targetCol = Math.max(0, Math.min(VS.activePage.cols - 1, col));
  const targetRow = Math.max(0, Math.min(VS.activePage.rows - 1, row));

  // ── Invocation : résout la N-ième invocation choisie sur la bibliothèque du
  //    lanceur, applique base + bonus de runes, et RESTAURE les PV/PM persistants. ──
  if (kind === 'invocation') {
    const ownerCharId = src.characterId || src.summonOwnerCharId || null;
    const mod = opt?.mods?.invocation || {};
    const selIds = opt._invSelIds || null;        // créatures choisies au lancement
    let name = 'Invocation', image = null, actions = [], summonInvId = null;
    let attaque = '1d4', toucher = 0, toucherFlat = 0, pvMax = 10, ca = 10, deplacement = 0, portee = 1, pmMax = 0;
    let toucherStat = 'force', degatsStat = 'force', usesOwnMana = false, summonLevel = 1, summonDeckMax = 0;
    let summonAbilities = Object.fromEntries(INVOCATION_ABILITIES.map(({ key }) => [key, 10]));
    let baseAttackUnscaled = '1d4';   // attaque de base NON scalée → sert aux ACTIONS (runes du sort n'y touchent pas)
    let restoreHp = null, restorePm = null;

    if (selIds && selIds.length) {
      const c = ownerCharId ? VS.characters[ownerCharId] : null;
      const invDef = (c?.invocations || []).find(iv => String(iv?.id) === selIds[idx]);
      if (!invDef) return null;   // invocation supprimée de la bibliothèque
      const base = normalizeInvocationStats(invDef.stats);
      const finalStats = summonCastStats(invDef,mod.bonuses);
      // Base + bonus de runes — uniquement sur les valeurs de base, jamais sur
      // les caractéristiques ou la portée définies dans la fiche.
      baseAttackUnscaled = String(base.attaque || '1d4 +2');   // les ACTIONS calculent à partir de ÇA (non scalé)
      attaque = finalStats.attaque;
      toucherFlat = finalStats.toucher;
      toucherStat = base.toucherStat;
      degatsStat  = base.degatsStat;
      summonAbilities = Object.fromEntries(INVOCATION_ABILITIES.map(({ key }) => [key, base[key]]));
      toucher     = toucherFlat + invocationStatModifier(base, toucherStat);
      pvMax       = finalStats.pv;
      ca          = finalStats.ca;
      deplacement = finalStats.deplacement;
      portee      = finalStats.portee;
      pmMax       = finalStats.pmMax;
      usesOwnMana = finalStats.usesOwnMana;
      summonLevel = finalStats.niveau;
      summonDeckMax = finalStats.deckMax;
      name        = invDef.nom || 'Invocation';
      image       = invDef.image || null;
      actions     = getPreparedInvocationActions(invDef);
      summonInvId = invDef.id;
      restoreHp   = finalStats.hp;
      restorePm   = finalStats.pm;
    } else {
      const legacy = mod.legacy || {};
      const iv = normalizeInvocationStats(legacy);
      attaque = iv.attaque; baseAttackUnscaled = attaque;
      toucherFlat = iv.toucher; toucherStat = iv.toucherStat; degatsStat = iv.degatsStat;
      summonAbilities = Object.fromEntries(INVOCATION_ABILITIES.map(({ key }) => [key, iv[key]]));
      toucher = toucherFlat + invocationStatModifier(iv, toucherStat);
      const legacyFinal = calculateSummonStats({ stats: iv, actions: legacy.actions }, []);
      pvMax = legacyFinal.pv; ca = legacyFinal.ca;
      deplacement = legacyFinal.deplacement; portee = legacyFinal.portee; pmMax = legacyFinal.pmMax;
      usesOwnMana = legacyFinal.usesOwnMana;
      summonLevel = legacyFinal.niveau;
      summonDeckMax = legacyFinal.deckMax;
      name = legacy.name || 'Invocation'; image = legacy.image || null;
      actions = getPreparedInvocationActions({ stats: iv, actions: legacy.actions });
    }

    const hp = (restoreHp != null) ? Math.max(0, Math.min(restoreHp, pvMax)) : pvMax;
    const pm = (restorePm != null) ? Math.max(0, Math.min(restorePm, pmMax)) : pmMax;
    const tokenData = {
      name: `🐾 ${name} de ${ownerName}`,
      type: 'npc',
      characterId: null, npcId: null, beastId: null,
      ownerId: src.ownerId ?? (ownerCharId ? VS.characters[ownerCharId]?.uid : null) ?? null,
      summonOwnerId: srcId,
      summonOwnerCharId: ownerCharId,
      summonKind: 'invocation',
      summonInvId,
      summonSortLabel: opt?.label || '',
      summonExpiresAtRound: mod.concentration ? baseRound + 10 - 1 : baseRound + durationTurns - 1,
      summonCanalise: !!mod.concentration,
      summonCanalisePersistant: !!opt?.mods?.canalisePersistant,
      summonConcentrationDD: opt?.mods?.concentration?.dd || null,
      summonChanceRc: opt?.mods?.chance?.rc ?? 20,
      summonActions: actions,
      summonLevel,
      summonDeckMax,
      summonAbilities,
      summonToucherStat: toucherStat,
      summonDegatsStat: degatsStat,
      summonToucherFlat: toucherFlat,
      summonUsesOwnMana: usesOwnMana,
      summonElementId: mod.elementId || null,   // attaque de base = élément du sort d'invocation
      pageId: VS.activePage.id,
      col: targetCol, row: targetRow,
      visible: true,
      hp, hpMax: pvMax, pm, pmMax,
      defense: ca,
      movement: deplacement,
      range: portee,
      attackDice: attaque,
      summonBaseAttack: baseAttackUnscaled,   // base NON scalée pour le calcul des actions
      attack: toucher,
      imageUrl: image,
      movedThisTurn: false, attackedThisTurn: false, bonusActionThisTurn: false, reactionThisTurn: false,
      createdAt: serverTimestamp(),
    };
    return tokenData;
  }

  if (kind !== 'sentinelle') return null; // autres kinds non supportés

  const baseName  = `🪤 Sentinelle de ${ownerName}`;

  // Stats propres de la sentinelle (calculées en amont dans _vttSpellMods)
  const st = opt?.mods?.sentinelle || {};
  const attackDice = st.dmgDice || '1d4';
  const hp = st.hp || 10;
  const ca = st.ca || 10;
  const rangeCells = st.rangeCells || 1;

  // Bonus au toucher = stat de spell du lanceur (mod) + 5 baseline
  // Permet à la sentinelle de toucher à peu près comme une attaque de sort du lanceur
  let attackBonus = 5;
  if (src.characterId) {
    const c = VS.characters[src.characterId];
    if (c) {
      const mainP   = getMainWeapon(c);
      const statKey = mainP?.toucherStat || mainP?.statAttaque || 'force';
      attackBonus = (getMod(c, statKey) || 0) + 5;
    }
  } else if (src.npcId) {
    attackBonus = (_npcStatMod(VS.npcs[src.npcId] || {}, 'force') || 0) + 5;
  }

  // Seuil critique hérité du sort (combo Chance)
  const chanceRc = opt?.mods?.chance?.rc ?? 20;

  const tokenData = {
    name: baseName,
    type: 'npc',                       // allié contrôlable
    characterId: null, npcId: null, beastId: null,
    ownerId: src.ownerId ?? (src.characterId ? VS.characters[src.characterId]?.uid : null) ?? null,
    summonOwnerId: srcId,              // lien vers le lanceur (contrôle + cleanup)
    summonKind: kind,
    summonSortLabel: opt?.label || '',
    summonExpiresAtRound: opt?.mods?.concentration ? baseRound + 10 - 1 : baseRound + durationTurns - 1,
    summonCanalise: !!opt?.mods?.concentration,
    summonCanalisePersistant: !!opt?.mods?.canalisePersistant,
    summonConcentrationDD: opt?.mods?.canalisePersistant?.dd || opt?.mods?.concentration?.dd || null,
    // Stats héritées du sort qui l'a invoquée — utilisées par _buildAttackOptions
    summonChanceRc: chanceRc,
    // Élément : priorité au noyau du sort (st.elementId), sinon damageTypeId de l'option offensive, sinon null
    summonElementId: st.elementId || opt?.damageTypeId || null,
    summonNbPuissance: st.nbP || 0,
    summonNbProtection: st.nbProt || 0,
    summonNbAmplification: st.nbAmp || 0,
    pageId: VS.activePage.id,
    col: targetCol, row: targetRow,
    visible: true,
    hp, hpMax: hp,
    defense: ca,
    movement: 0,                       // sentinelle stationnaire
    range: rangeCells,
    attackDice,
    attack: attackBonus,
    imageUrl: null,
    movedThisTurn: false, attackedThisTurn: false, bonusActionThisTurn: false, reactionThisTurn: false,
    createdAt: serverTimestamp(),
  };
  return tokenData;
}

/**
 * Helper commun : champs de buff partagés (durée, canalisation, source).
 * Évite la duplication entre les différents types d'enchantements/afflictions.
 */
export function _buffShared(opt, srcId) {
  const round = effectRound(VS.session?.combat);
  const baseRound = Math.max(1, round);
  const isCanalise = !!opt.mods?.canalisePersistant;
  const dur = isCanalise ? null : (opt.mods?.concentration ? 10 : (opt.sortDuree ?? 2));
  // Firestore rejette `undefined` — on omet les champs au lieu de les mettre à undefined
  return {
    startRound: round,
    totalDuration: isCanalise ? null : dur,
    expiresAtRound: isCanalise ? null : (dur != null ? baseRound + dur - 1 : null),
    casterId: srcId || null,
    sortLabel: opt.label || '',
    countInStats: opt?.countInStats !== false,
    statsSource: opt?._itemAction ? 'item' : 'spell',
    ...(isCanalise ? { canalisePersistant: true } : {}),
  };
}

function _vttConcentrationDurationFields(opt) {
  const dur = 10;
  return { expiresAtRound: effectRound(VS.session?.combat) + dur - 1 };
}

function _casterConcentration(src, opt) {
  if (!src || !opt?.mods?.concentration) return null;
  const srcId = src.id;
  // Rage et états équivalents interdisent de démarrer ou maintenir une
  // concentration, y compris si l'état vient d'être appliqué par ce sort.
  if (_hasConditionEffect(src, 'cantCastSpells')) return;
  const label = opt.label || 'Sort concentré';
  const dd = opt.mods.concentration.dd ?? 11;
  const existing = (src.conditions || []).filter(c =>
    !(c.id === 'focused' && c.concentrationSpell && (c.source || '') === label)
  );
  const cond = {
    id: 'focused',
    appliedAt: Date.now(),
    appliedBy: srcId,
    source: label,
    sortLabel: label,
    saveDC: dd,
    saveStat: 'sagesse',
    concentrationSpell: true,
    ..._vttConcentrationDurationFields(opt),
  };
  return [...existing, cond];
}

async function _vttApplyCasterConcentration(srcId, opt) {
  const src = VS.tokens[srcId]?.data;
  const conditions = _casterConcentration(src, opt);
  if (!conditions) return;
  const previous = src.conditions || [];
  _vttPatchTokenOptimistically(srcId, { conditions });
  // L'effet est déjà visible localement ; la confirmation Firestore ne doit pas
  // retarder le résultat principal du sort ni son message dans le journal.
  void updateDoc(_tokRef(srcId), { conditions }).catch(error => {
    _vttPatchTokenOptimistically(srcId, { conditions: previous });
    console.error('[vtt] concentration non appliquée', error);
  });
}

export async function _vttBreakConcentrationEffects(casterId, cond) {
  const label = cond?.sortLabel || cond?.source || '';
  if (!casterId || !label) return;
  const round = effectRound(VS.session?.combat);
  const baseRound = Math.max(1, round);
  const graceExpiresAtRound = baseRound + 2 - 1;

  for (const entry of Object.values(VS.tokens || {})) {
    const tok = entry?.data;
    if (!tok?.id) continue;
    const updates = {};

    if (tok.summonOwnerId === casterId && tok.summonCanalise && (tok.summonSortLabel || '') === label) {
      if (tok.summonCanalisePersistant) {
        updates.summonCanalise = false;
        updates.summonExpiresAtRound = graceExpiresAtRound;
      } else {
        await _persistInvocationState(tok);
        await deleteDoc(_tokRef(tok.id)).catch(() => {});
        continue;
      }
    }

    if (Array.isArray(tok.buffs) && tok.buffs.length) {
      let changed = false;
      const nextBuffs = [];
      for (const buff of tok.buffs) {
        const linked = buff?.casterId === casterId && (buff.sortLabel || '') === label;
        if (!linked) {
          nextBuffs.push(buff);
          continue;
        }
        changed = true;
        if (buff.canalisePersistant) {
          const { canalisePersistant, concentrationDD, ...rest } = buff;
          nextBuffs.push({
            ...rest,
            totalDuration: 2,
            startRound: baseRound,
            expiresAtRound: graceExpiresAtRound,
            concentrationGrace: true,
          });
        }
      }
      if (changed) updates.buffs = nextBuffs;
    }

    if (Array.isArray(tok.conditions) && tok.conditions.length) {
      const nextConditions = tok.conditions.filter(c =>
        !(c?.appliedBy === casterId && (c.source || '') === label && c.id !== 'focused')
      );
      if (nextConditions.length !== tok.conditions.length) updates.conditions = nextConditions;
    }

    if (Object.keys(updates).length) {
      await updateDoc(_tokRef(tok.id), updates).catch(() => {});
    }
  }

  // Lumières posées par ce sort : s'éteignent avec la concentration.
  for (const [annotId, entry] of Object.entries(_annotations)) {
    const d = entry?.data;
    if (d?.type !== 'spellzone' || !(Number(d.lightRadius) > 0)) continue;
    if (d.casterId !== casterId || (d.sortLabel || '') !== label) continue;
    await deleteDoc(_annotRef(annotId)).catch(() => {});
  }
}

export async function _consumeLuckyReroll(tokenId, tokenData, currentD20, shouldUse = true, cast = null) {
  if (!tokenId || !tokenData || !shouldUse) return null;
  const round = effectRound(VS.session?.combat);
  const lucky = (tokenData.buffs || []).find(b =>
    b?.type === 'lucky_reroll' && (b.charges || 0) > 0
    && effectIsActive(b, round)
  );
  if (!lucky) return null;

  const reroll = Math.floor(Math.random() * 20) + 1;
  const finalD20 = Math.max(currentD20, reroll);
  const remaining = (lucky.charges || 0) - 1;
  const newBuffs = remaining > 0
    ? (tokenData.buffs || []).map(b => b === lucky ? { ...b, charges: remaining } : b)
    : (tokenData.buffs || []).filter(b => b !== lucky);
  if (cast) {
    cast.patchToken(tokenId, {buffs:newBuffs});
    return { d20:finalD20, reroll, label:lucky.sortLabel || 'Coup de chance' };
  }
  const previous = tokenData.buffs || [];
  _vttPatchTokenOptimistically(tokenId, { buffs: newBuffs });
  void updateDoc(_tokRef(tokenId), { buffs: newBuffs }).catch(error => {
    _vttPatchTokenOptimistically(tokenId, { buffs: previous });
    console.error('[vtt] relance chanceuse non consommée', error);
  });
  return { d20: finalD20, reroll, label: lucky.sortLabel || 'Coup de chance' };
}

// [_vttApplyEnchantBuffs → vtt-spell-effects.js]

export const _STAT_SHORT = { force:'For', dexterite:'Dex', constitution:'Con', sagesse:'Sag', intelligence:'Int', charisme:'Cha' };

// [_vttApplyAfflictions / _vttApplyRegeneration → vtt-spell-effects.js]

/** Construit une option d'attaque à partir d'un sort `s` (schéma deck_sorts).
 *
 *  Pipeline unifié utilisé par TROIS branches :
 *    1. Sorts de personnage (`c.deck_sorts`)
 *    2. Actions d'objet (`c.inventaire[i].actions`)
 *    3. Actions de créature (`b.actions`)
 *
 *  Chaque branche fournit son `ctx` (identité, char pour calculs, fallbacks
 *  pour stats par défaut, extras à fusionner type `_itemAction` / `_catMeta`).
 *
 *  Retourne l'option (caller pushe dans `options`).
 */
function _buildSpellOption(s, ctx) {
  // L'icône choisie sur la fiche prime ; l'icône déduite de la mécanique
  // (✨/🩸/↗…) ne sert que de repli pour les sorts sans icône.
  const opt = _buildSpellOptionCore(s, ctx);
  const ownIcon = String(s?.icon || s?.icone || '').trim();
  if (opt && ownIcon) opt.icon = ownIcon;
  return opt;
}

function _buildSpellOptionCore(s, ctx) {
  const {
    id, sortIdx, spellId = null, label,
    c,                              // char ou char synthétique (utilisé par getMod / formules)
    portee,
    pmCost, basePm, pmRaw, pmSetDelta = 0,
    fallbackTouchStat,              // stat toucher par défaut si s.toucherStat absent
    fallbackDmgStat,                // stat dégâts par défaut si s.degatsStat absent
    fallbackTouchMod = null,        // mod toucher pré-calculé si fourni
    fallbackDmgMod   = null,        // mod dégâts pré-calculé si fourni
    touchSetBonus    = 0,           // bonus set armure (perso uniquement)
    enchantOnlyAlsoEtat = true,     // false = item branch (que enchantArmeDmg compte)
    extras = {},                    // _itemAction / _catMeta / etc.
  } = ctx;

  // ── Pré-calculs communs aux 3 branches ─────────────────────────────────
  const mods = _vttSpellMods(s);
  const runes = Array.isArray(s.runes) ? s.runes : [];
  const types = Array.isArray(s.types) && s.types.length ? s.types
              : (s.typeSoin ? ['defensif'] : (s.noyau ? ['offensif'] : ['utilitaire']));
  // En mode Déplacement, l'Amplification produit un déplacement, pas une zone.
  const _isDepl = s.ampMode === 'deplacement';
  // Avec Enchantement, l'Amplification BOOSTE l'effet (portée/déplacement de l'état) :
  // elle ne crée ni zone ni déplacement.
  const _enchActive = runes.filter(r => r === 'Enchantement').length > 0
                   && runes.filter(r => r === 'Invocation').length === 0;
  let zoneW = (_isDepl || _enchActive) ? 0 : (s.zoneW || 0);
  let zoneH = (_isDepl || _enchActive) ? 0 : (s.zoneH || 0);
  let zoneShape = [...ZONE_SHAPES, 'diamond'].includes(s.zoneShape) ? s.zoneShape : 'rect';
  // Modèle « zones » v2 (source unique : shared/spell-zones.js) — Amplification pilote
  // la TAILLE d'UNE zone (forme au choix), Dispersion la RÉPÈTE (cf. nbCibles ci-dessous).
  if (!_isDepl && !_enchActive && zoneW <= 0 && zoneH <= 0) {
    const _nbAmp = (s.runes || []).filter(r => r === 'Amplification').length;
    if (_nbAmp >= 1) {
      const _shape = ZONE_SHAPES.includes(s.zoneShape) ? s.zoneShape : 'rect';
      const _d = _zoneDims(_shape, _nbAmp);
      zoneW = _d.w; zoneH = _d.h; zoneShape = _d.shape;   // à 1 Amp → ligne 3×1 (forme forcée rect)
    }
  }
  // Sentinelle / Invocation : force une zone min 1×1 (utile pour le placement)
  if ((mods?.sentinelle || mods?.invocation) && (zoneW <= 0 || zoneH <= 0)) {
    zoneW = Math.max(1, zoneW || 1);
    zoneH = Math.max(1, zoneH || 1);
  }
  const nbCibles = _vttSortCibles(s) || 1;

  const actionMode = _vttSpellActionMode(s);
  const actionType = actionMode === 'reaction'
    ? 'reaction'
    : actionMode === 'action_bonus'
      ? 'bonus'
      : 'action';
  const sortIcon = actionType === 'reaction' ? '⚡' : actionType === 'bonus' ? '💫' : '✨';
  // Les capacités peuvent autoriser les techniques du format de l'arme tenue.
  // La technique elle-même garde le dernier mot via `allowWithAbilities`.
  const abilityWeapon = c ? getMainWeapon(c) : null;
  const abilityWeaponContext = abilityWeapon && !abilityWeapon.isDefault
    ? resolveWeaponDamageContext(VS.weaponFormats, VS.damageTypes, abilityWeapon, c?.elements || [])
    : null;
  const abilityWeaponTechniques = Array.isArray(abilityWeaponContext?.format?.techniques)
    ? abilityWeaponContext.format.techniques : [];
  const actionSource = extras?._itemAction ? 'item' : 'spell';
  const applyArmorSetBonuses = usesArmorSetBonuses(s, { source: actionSource });

  // Bloc de champs communs réutilisé dans chaque variante d'option
  const common = {
    id, sortIdx, spellId, portee,
    pmCost, basePm, pmRaw, pmSetDelta,
    costRes: s.costResource || 'pm',   // ressource dépensée : 'pm' | 'pv' | 'or' | 'none'
    consumable: getSpellCastConsumable(s), // objet de l'inventaire retiré au lancement
    nbCibles, zoneW, zoneH, zoneShape, mods, actionType,
    sortDuree: _sortDureeVtt(s),
    classicDuration: s.designMode === 'classic' ? _sortDureeVtt(s) : null,
    cooldownTurns: Math.max(0, parseInt(s.cooldownTurns) || 0),
    cooldownKey: spellId || id || null,
    friendlyOnly: s.designMode === 'classic' && s.classicTarget === 'ally',
    hostileOnly: s.designMode === 'classic' && s.classicTarget === 'enemy',
    targetSelf: spellTargetsCaster(s),
    actionDescription: s.designMode === 'classic' ? (s.effet || '') : '',
    mjAlwaysMax: !!s.mjAlwaysMax, autoHit: !!s.mjAutoHit,
    weaponTechniques: abilityWeaponTechniques,
    applyArmorSetBonuses,
    ...extras,
    // Les actions d'objet legacy sont hors statistiques par défaut. Le choix
    // explicite du MJ sur l'action reste prioritaire.
    countInStats: shouldTrackSpellStats(s, { source: extras?._itemAction ? 'item' : 'spell' }),
  };

  // Combo Coup de chance : effet unique, les effets normaux de Chance/Réaction
  // sont absorbés en une relance automatique.
  if (mods?.coupChance) {
    return { ...common, label,
      icon: '🍀',
      dice: 'prochain jet échoué',
      isUtil: true,
      isLuckyReroll: true,
      friendlyOnly: true,
      halfOnMiss: false };
  }

  // Sort Lumière (élément lumineux + Concentration, sans rune d'effet) : source de
  // lumière portée par le lanceur ou posée à portée. L'Amplification règle le rayon
  // (jamais une zone ni un déplacement).
  if (isLightSpell(s, damageTypeEmitsLight(getDamageTypeById(VS.damageTypes, s.noyauTypeId)))) {
    const lightRadius = lightSpellRadius(s);
    return { ...common, label, icon: '💡',
      dice: `Lumière · rayon ${lightRadius}c · posée ou sur un token`,
      zoneW: 0, zoneH: 0, zoneShape: null, nbCibles: 1,
      targetSelf: true,   // pas de cible à viser : lancé depuis le lanceur
      isUtil: true, isLight: true, lightRadius, halfOnMiss: false };
  }

  // Sort de déplacement (rune Amplification mode Déplacement) : aucun dégât, pas d'attaque.
  if (mods?.deplacement) {
    const dm = mods.deplacement.mode;
    return { ...common, label, dice: '',
      icon: dm === 'self' ? '🏃' : dm === 'pull' ? '↙' : '↗',
      isUtil: true, isDeplacement: true, targetSelf: dm === 'self', halfOnMiss: false };
  }

  // Invocation générique : place une créature (aucun dégât du lanceur — la créature frappe).
  if (mods?.invocation) {
    return { ...common, label, dice: '', icon: '🐾',
      isUtil: true, isInvocation: true, halfOnMiss: false };
  }

  const _enchBuffNoImpact = !!mods?.enchantToucher || !!mods?.enchantMove;
  const _classicHasPrimary = s.designMode === 'classic'
    && ((s.classicEffect === 'damage' && !!String(s.degats || '').trim())
      || (s.classicEffect === 'heal' && !!String(s.soin || '').trim()));
  const isEnchantOnly = !_classicHasPrimary && (_enchBuffNoImpact || (enchantOnlyAlsoEtat
    ? (!!mods?.enchantArmeDmg || !!mods?.enchantEtatId) && !((s.degats || '').trim())
    : ( !!mods?.enchantArmeDmg && !((s.degats || '').trim()))));
  const isAfflictionOnly = !!mods?.affliction && !_classicHasPrimary;

  if (isEnchantOnly) {
    const enchMode  = s.enchantMode || 'dmg';
    const isEtat    = enchMode === 'etat' && !!mods?.enchantEtatId;
    const elementId = mods?.enchantArmeDmg?.element || s.noyauTypeId || s.noyauTypeIds?.[0] || null;
    const enchTypeObj = elementId ? getDamageTypeById(VS.damageTypes, elementId) : null;
    return { ...common,
      icon: isEtat ? '✨' : '🪄', label, dice: '',
      isEnchant: true, enchantMode: enchMode,
      enchantFormula: mods.enchantArmeDmg?.formula || '',
      enchantEtatId: mods.enchantEtatId || null,
      enchantElement: elementId,
      enchantElementIcon: enchTypeObj?.icon || '',
      enchantElementColor: enchTypeObj?.color || '',
      isUtil: true, halfOnMiss: false,
    };
  }
  if (mods?.regeneration) {
    return { ...common,
      icon: '💚', label,
      dice: `${mods.regeneration.formula}/tour`,
      isRegen: true,
      isUtil: true,
      halfOnMiss: false,
    };
  }
  if (isAfflictionOnly) {
    const aff = mods.affliction;
    const aTypeObj = aff.element ? getDamageTypeById(VS.damageTypes, aff.element) : null;
    return { ...common,
      icon: aff.etatId === 'faiblesse' ? '💢' : aff.mode === 'etat' ? '⛓' : '🩸', label,
      dice: aff.mode === 'dot'
            ? `${aff.dotFormula}/tour`
            : aff.etatId === 'faiblesse'
              ? _weaknessLabel(aff.element)
              : (aff.etatId && CONDITION_BY_ID[aff.etatId]?.label || 'État'),
      isAffliction: true,
      afflictionMode: aff.mode,
      afflictionDotFormula: aff.dotFormula,
      afflictionEtatId: aff.etatId || null,
      afflictionDD: aff.dd, afflictionSaveStat: aff.saveStat,
      afflictionElement: aff.element || null,
      afflictionElementIcon: aTypeObj?.icon || '',
      afflictionElementColor: aTypeObj?.color || '',
      isUtil: true, halfOnMiss: false,
    };
  }
  // Lacération frappe toujours l'attaque de base, même si « offensif » n'est pas coché.
  // (branche Lacération d'Affliction → mods.laceration ; ou ancienne rune legacy)
  if (types.includes('offensif') || runes.includes('Lacération') || !!mods?.laceration) {
    const fullFormula    = _vttSortDmgFormula(s, c);
    const { rawDice: sRawDice, fixed: sFixed } = splitSpellDiceFormula(fullFormula);
    const spellTypeId    = s.noyauTypeId || null;
    const spellTypeRules = spellTypeId
      ? getDamageTypeRules(VS.damageTypes, spellTypeId)
      : { missEffect: 'half', armorPen: 0, dmgBonus: 0 };
    const spellTypeObj   = spellTypeId ? getDamageTypeById(VS.damageTypes, spellTypeId) : null;
    const ovrTouchStat   = resolveSpellModifierStat(s, 'toucherStat', fallbackTouchStat);
    const ovrDmgStat     = resolveSpellModifierStat(s, 'degatsStat', fallbackDmgStat);
    const ovrTouchNoMod  = !ovrTouchStat;
    const ovrDmgNoMod    = !ovrDmgStat;
    const touchAutoMod   = !s.toucherStat && Number.isFinite(fallbackTouchMod) ? fallbackTouchMod : null;
    const dmgAutoMod     = !s.degatsStat && Number.isFinite(fallbackDmgMod) ? fallbackDmgMod : null;
    const ovrTouchMod    = ovrTouchNoMod ? 0 : (touchAutoMod ?? (c ? getMod(c, ovrTouchStat) : 0));
    const ovrDmgMod      = ovrDmgNoMod   ? 0 : (dmgAutoMod ?? (c ? getMod(c, ovrDmgStat) : 0));
    const mainP          = c ? getMainWeapon(c) : null;
    const spellMaitrise  = s.designMode !== 'classic' && usesSpellMastery(s)
      ? getMaitriseBonus(c, mainP || {})
      : 0;
    const spellSetDmgBonus = applyArmorSetBonuses && c
      ? (getArmorSetData(c).modifiers.damageSpellBonus || 0)
      : 0;
    const formulaFixedBonus = sFixed - spellMaitrise;
    // Multi-noyau : si le sort a plusieurs éléments, on laisse le joueur choisir
    // au lancement (cf. _vttPickOpt → _showSpellElementPicker). L'élément primaire
    // (spellTypeId) sert d'affichage par défaut.
    const spellElementChoices = (Array.isArray(s.noyauTypeIds) && s.noyauTypeIds.length > 1)
      ? s.noyauTypeIds.filter(Boolean)
      : null;
    return { ...common,
      icon: sortIcon, label,
      rawDice: sRawDice, dice: fullFormula,
      typeRules: spellTypeRules,
      damageTypeId: spellTypeId,
      damageTypeIcon: spellTypeObj?.icon || '',
      damageTypeColor: spellTypeObj?.color || '',
      spellElementChoices,
      // Valeur réellement utilisée par le jet. Sans cette copie, le VTT
      // retombait sur displayAttack (souvent +5), malgré un toucher auto à +10.
      toucher: ovrTouchMod + (parseInt(touchSetBonus) || 0),
      toucherMod: ovrTouchMod, toucherSetBonus: touchSetBonus,
      toucherStatLabel: ovrTouchNoMod ? '' : (statShort(ovrTouchStat) || ovrTouchStat),
      dmgStatMod: ovrDmgMod,
      dmgStatLabel: ovrDmgNoMod ? '' : (statShort(ovrDmgStat) || ovrDmgStat),
      formulaFixedBonus,
      maitriseBonus: spellMaitrise,
      dmgSetBonus: spellSetDmgBonus,
      dmgSetBonusLabel: 'Set',
      drainBaseFormula: mods?.drain ? _vttSortDmgFormula(s, c, { includePower: false }) : null,
      mjAlwaysMax: !!s.mjAlwaysMax, autoHit: !!s.mjAutoHit,
    };
  }
  const isAmpSupportHeal = types.includes('defensif')
    && (s.runes || []).includes('Amplification')
    && s.ampMode !== 'deplacement'
    && !(s.runes || []).includes('Protection');
  const isClassicHeal = s.designMode === 'classic' && s.classicEffect === 'heal' && !!String(s.soin || '').trim();
  // Protection en mode Soin/Mana suffit à définir l'effet. Certains sorts
  // existants n'ont pas (ou plus) le type éditorial « defensif » : les exiger
  // transformait leur AoE en simple zone persistante sans restauration.
  const protectionRestoreMode = getProtectionRestoreMode(s);
  // Mode Mana : même mécanique que le Soin mais restaure des PM (drapeau isMana).
  const isManaRegen = protectionRestoreMode === 'mana';
  // Protection multi-modes : CA / Réduction posés en plus (ou seuls). Jamais pour
  // le Bouclier réactif, qui annule une attaque au lieu de donner de la CA.
  const _pbVals = mods?.bouclierReactif ? { ca: 0, reduction: 0 } : _vttProtectionBuffValues(s);
  const protBuffs = (_pbVals.ca || _pbVals.reduction) ? _pbVals : null;
  if (isClassicHeal || protectionRestoreMode === 'soin' || isManaRegen || isAmpSupportHeal) {
    // Régén PM : formule littérale (pas de scaling Protection ni de stat auto) ;
    // la stat explicite éventuelle est déjà intégrée dans la formule.
    const soinFormula = isManaRegen
      ? _calcSortMana(s, c)
      : _vttSortSoinFormula(s, c, { source: actionSource });
    const { rawDice: sRawDice, fixed: soinFormulaFixed } = splitSpellDiceFormula(soinFormula);
    const mainP = c ? getMainWeapon(c) : null;
    const soinIsMagic = !!(VS.damageTypes && s?.noyauTypeId
      && VS.damageTypes.find(x => x.id === s.noyauTypeId)?.isMagic);
    // Stat de soin : override > auto (magique → stat arme ou Int ; physique → Con)
    let soinStatKey;
    if (isManaRegen) {
      soinStatKey = 'none';          // régén PM : aucun modificateur auto
    } else if (s.degatsStat) {
      soinStatKey = s.degatsStat;
    } else {
      if (soinIsMagic) {
        soinStatKey = mainP?.isDefault
          ? 'intelligence'
          : (mainP?.statAttaque || 'intelligence');
      } else {
        soinStatKey = 'constitution';
      }
    }
    const soinNoMod   = soinStatKey === 'none';
    const soinStatMod = soinNoMod ? 0 : (c ? getMod(c, soinStatKey) : 0);
    const soinMaitrise = !isClassicHeal && !isManaRegen && usesHealingMastery(s, soinIsMagic, soinStatKey)
      ? getMaitriseBonus(c, mainP || {})
      : 0;
    // La formule calculée contient déjà stat + maîtrise. On conserve séparément
    // un éventuel bonus écrit dans la formule afin de ne rien compter deux fois.
    const soinBaseFixed = (isClassicHeal || isManaRegen)
      ? soinFormulaFixed
      : soinFormulaFixed - soinStatMod - soinMaitrise;
    const soinTouchStat = s.toucherStat || fallbackTouchStat;
    const soinTouchNoMod = soinTouchStat === 'none';
    const soinTouchMod   = soinTouchNoMod ? 0 : (c ? getMod(c, soinTouchStat) : fallbackTouchMod);
    return { ...common,
      icon: isManaRegen ? '💙' : '💚', label, rawDice: sRawDice, dice: soinFormula,
      isHeal: true, isMana: isManaRegen, halfOnMiss: false,
      // Multi-modes : Soin/PM + CA et/ou Réduction appliqués aux mêmes cibles.
      ...(protBuffs && !isClassicHeal ? { protBuffs, sortDuree: _sortDureeVtt(s) } : {}),
      formulaFixedBonus: soinBaseFixed,
      maitriseBonus: soinMaitrise,
      mjAlwaysMax: !!s.mjAlwaysMax, autoHit: !!s.mjAutoHit,
      dmgStatMod: soinStatMod,
      dmgStatLabel: soinNoMod ? '' : (statShort(soinStatKey) || soinStatKey),
      toucherMod: soinTouchMod, toucherSetBonus: touchSetBonus,
      toucherStatLabel: soinTouchNoMod ? '' : (statShort(soinTouchStat) || soinTouchStat),
    };
  }
  if (types.includes('defensif') && (protectionHasMode(s, 'ca') || protectionHasMode(s, 'reduction'))) {
    const pb = protBuffs || { ca: 0, reduction: 0 };
    return { ...common,
      icon: protectionHasMode(s, 'ca') ? '🛡️' : '🪨', label,
      dice: _protBuffsLabel(pb) || s.ca || 'CA +2 (2 tours)',
      isCaSort: true, halfOnMiss: false,
      caBonus: pb.ca, protBuffs: pb, sortDuree: _sortDureeVtt(s),
    };
  }
  // Utilitaire libre
  return { ...common,
    icon: sortIcon, label,
    dice: s.effet ? s.effet.slice(0, 40) : '—',
    isUtil: true, halfOnMiss: false,
  };
}

function _castEquipment(t, c) {
  // ── Arme invoquée active (buff weapon_replace) : remplace l'arme principale ──
  const _r0 = effectRound(VS.session?.combat);
  const wReplace = (t?.buffs || []).find(b => b?.type === 'weapon_replace'
    && effectIsActive(b, _r0));

  // ── Arme principale du personnage (ou attaque générique) ──
  const weapon       = c ? getMainWeapon(c) : null;
  const isUnarmed    = !wReplace && !weapon?.nom;
  // Stats actives : buff weapon_replace > équipement > poings
  const wDmgStats    = wReplace ? [wReplace.statDegats || 'force']
                                : isUnarmed ? ['force']
                                  : (weapon?.degatsStats?.length ? weapon.degatsStats : [weapon?.degatsStat || 'force']);
  const wTchStat     = wReplace ? (wReplace.statToucher || 'force')
                                : isUnarmed ? 'force'
                                  : (weapon?.toucherStats?.[0] || weapon?.toucherStat || wDmgStats[0]);
  const wDmgMod      = c ? wDmgStats.reduce((sum, s) => sum + getMod(c, s), 0) : 0;
  const wDmgStatLabel= wDmgStats.map(s => statShort(s) || s).join('+');
  const wTchMod      = c ? getMod(c, wTchStat)  : 0;
  const wSetBonus    = c ? (getArmorSetData(c).modifiers.toucherBonus || 0) : 0;
  return { weapon, wReplace, isUnarmed, wDmgStats, wTchStat, wDmgMod, wDmgStatLabel, wTchMod, wSetBonus };
}

// Un seul calcul pour la liste de sorts, les touches et la mini-fiche.
// La prévisualisation hors scène n'exige pas de pion, ni de parcourir le sac.
function _characterSpells(t, c, range, { wTchStat, wTchMod, wSetBonus }, preview = false) {
  const options = [];
  // Aligne sur le sheet : Poings (statAttaque=force) si rien équipé
  const mainP2      = getMainWeapon(c);
  const sStatKey    = mainP2?.statAttaque || mainP2?.toucherStat || 'force';
  const sStatMod    = getMod(c, sStatKey);
  // Réduction PM du set léger (spellPmDelta est négatif pour le set léger → coût réduit)
  const spellPmDelta = c ? (getArmorSetData(c).modifiers.spellPmDelta || 0) : 0;

  c.deck_sorts.forEach((s, idx) => {
    if (!s || (!preview && spellValidationState(s) !== 'ok' && (!STATE.isAdmin || !s.actif))) return;
    // Portée du sort : préserve EXPLICITEMENT 0 (sur soi uniquement).
    const baseRange = resolveSpellCastRange(s, range);
    // Coût PM : pmOverride MJ > calc auto, puis delta set léger (clampé à 0 min),
    // puis vérification du sort suspendu. Un lancement multicible traite
    // déjà toutes ses cibles ensemble : aucun crédit pour un second lancer.
    const pmRaw     = (Number.isFinite(s.pmOverride) && s.pmOverride >= 0)
                      ? s.pmOverride : (parseInt(s.pm) || 0);
    // Le delta du set d'armure ne réduit que les coûts en PM.
    const setDelta  = spellSetCostDelta(spellPmDelta, s.costResource || 'pm');
    const basePm    = Math.max(0, pmRaw + setDelta);
    // Sort suspendu actif pour CE sort (buff non expiré) → une version GRATUITE
    // du sort est dispo dans la liste (cast une fois → consomme le buff).
    // Match par ID STABLE (s.id) d'abord — un réordonnancement du Grimoire ne
    // doit pas faire pointer le buff vers un autre sort ; sortIdx = legacy.
    const _rNow = effectRound(VS.session?.combat);
    const hasSuspendedBuff = (t?.buffs || []).some(b =>
      b.type === 'suspended_spell'
      && ((b.spellId && s.id) ? b.spellId === s.id : b.sortIdx === idx)
      && effectIsActive(b, _rNow));
    const cout = hasSuspendedBuff ? 0 : basePm;
    // Catégorie pour le tri dans le modal VTT
    const sortCats = c.sort_cats || [];
    const sortCat  = s.catId ? sortCats.find(ct => ct.id === s.catId) : null;
    const catMeta  = { catId: s.catId || null, catLabel: sortCat?.nom || null, catColor: sortCat?.couleur || null };

    options.push(_withSpellCooldown(t, _buildSpellOption(s, {
      id: `sort_${idx}`, sortIdx: idx, spellId: s.id || null, label: s.nom || `Sort ${idx+1}`,
      c,
      portee: baseRange,
      pmCost: cout, basePm, pmRaw, pmSetDelta: setDelta,
      fallbackTouchStat: wTchStat,    fallbackDmgStat: sStatKey,
      fallbackTouchMod:  wTchMod,     fallbackDmgMod:  sStatMod,
      touchSetBonus: wSetBonus,
      enchantOnlyAlsoEtat: true,
      extras: { ...catMeta, _isDeckSpell: !!s.actif || isAlwaysPreparedSpell(s) },
    })));
  });
  return options;
}

export function _sheetSpellValues(t, c, range) {
  const spells = _characterSpells(t, c, range, _castEquipment(t, c), true);
  return new Map(spells.filter(Boolean).map(option => {
    const formula = option.rawDice || option.dice;
    const value = option.rawDice != null && !option.isMana
      ? _effectFormulaWithFixedBonus(option, formula, _optionFixedBonus(option)) : '';
    return [option.sortIdx, { value, heal:!!option.isHeal, stat:option.dmgStatLabel,
      cost:option.pmCost, suspended:option.basePm > option.pmCost, cooldown:option.cooldownRemaining }];
  }));
}

/** Construit la liste des options d'attaque pour un token (arme / attaques bestiaire / sorts). */
function _buildAttackOptions(t) {
  const ld = _live(t);
  const c  = _characterForToken(t);
  const b  = ld._beast || null;
  const options = [];

  // ── Token convoqué (sentinelle / invocation) : utilise ses stats propres
  //    stockées au spawn (attackDice/toucher), pas le fallback "poings" (2d4).
  //    Les combos Chance/Puissance hérités du sort sont propagés via summon*.
  if (t.summonKind === 'sentinelle' || t.summonKind === 'invocation') {
    const _isInvoc = t.summonKind === 'invocation';
    const summonAbilities = t.summonAbilities || Object.fromEntries(INVOCATION_ABILITIES.map(({ key }) => [key, 10]));
    const summonTouchStat = t.summonToucherStat || 'force';
    const summonDmgStat = t.summonDegatsStat || 'force';
    const hasSummonStatProfile = !!t.summonAbilities || !!t.summonToucherStat || !!t.summonDegatsStat;
    const summonTouchStatMod = _isInvoc && summonTouchStat !== 'none'
      ? getModFromScore(summonAbilities[summonTouchStat] ?? 10)
      : 0;
    const summonDmgStatMod = _isInvoc && summonDmgStat !== 'none'
      ? getModFromScore(summonAbilities[summonDmgStat] ?? 10)
      : 0;
    const summonTouchFlat = Number.isFinite(parseInt(t.summonToucherFlat)) ? parseInt(t.summonToucherFlat) : 0;
    const summonTouchTotal = hasSummonStatProfile ? summonTouchFlat + summonTouchStatMod : (t.attack ?? 5);
    const sentinelMods = {
      // Réinjecte le combo Chance hérité pour que _vttRollAttack utilise le bon RC
      chance: (t.summonChanceRc && t.summonChanceRc < 20) ? { rc: t.summonChanceRc } : null,
    };
    options.push({
      id: 'summon_attack',
      icon: _isInvoc ? '🐾' : '🪤',
      label: _isInvoc ? "Attaque de l'invocation" : 'Attaque sentinelle',
      rawDice: t.attackDice || '1d4',
      dice:    t.attackDice || '1d4',
      // Portée effective du token : inclut notamment l'état « Allonge ».
      portee:  ld.displayRange ?? t.range ?? 1,
      isMeleeAttack: (parseInt(t.range) || 1) <= 1,
      pmCost:  0,
      toucher: summonTouchTotal,
      toucherMod: _isInvoc ? summonTouchStatMod : undefined,
      toucherSetBonus: _isInvoc ? summonTouchFlat : undefined,
      toucherSetBonusLabel: 'Base',
      toucherStatLabel: invocationStatShort(summonTouchStat),
      dmgStatKey: summonDmgStat,
      dmgStatMod: summonDmgStatMod,
      dmgStatLabel: invocationStatShort(summonDmgStat),
      maitriseBonus: 0,
      halfOnMiss: false,
      // Invocation : attaque de base de l'élément du sort, mais AUCUN dégât sur un
      // échec (on neutralise le missEffect 'half'/'full' du type). La sentinelle
      // garde le comportement du type.
      typeRules: _isInvoc
        ? { ...getDamageTypeRules(VS.damageTypes, t.summonElementId || 'physique'), missEffect: 'none' }
        : getDamageTypeRules(VS.damageTypes, t.summonElementId || 'physique'),
      damageTypeId:    t.summonElementId || 'physique',
      damageTypeIcon:  getDamageTypeById(VS.damageTypes, t.summonElementId || 'physique')?.icon || '',
      damageTypeColor: getDamageTypeById(VS.damageTypes, t.summonElementId || 'physique')?.color || '',
      mods: sentinelMods,
    });

    // ── Invocation : ses actions (sorts connus) deviennent des attaques ──
    if (_isInvoc && !_hasConditionEffect(t, 'cantCastSpells') && Array.isArray(t.summonActions) && t.summonActions.length) {
      const _cChar = {
        id: `__summon_${t.id || 'token'}`,
        nom: t.name || 'Invocation',
        niveau: Math.max(1, parseInt(t.summonLevel) || 1),
        pvBase: t.hpMax || 10,
        pmBase: t.pmMax || 0,
        stats: summonAbilities,
        statsBonus: {}, maitrises: {},
        equipement: { 'Main principale': {
          nom: 'Attaque',
          degats: t.summonBaseAttack || t.attackDice || '1d4',
          statAttaque: summonTouchStat,
          toucherStat: summonTouchStat,
          degatsStat: summonDmgStat,
          portee: t.range || 1,
          isDefault: true,
        } },
        sort_cats: [],
        elements: [],
      };
      let _ownerSetPmDelta = 0;
      if (!t.summonUsesOwnMana && t.summonOwnerId) {
        const _ownerData = VS.tokens[t.summonOwnerId]?.data;
        const _ownerChar = _ownerData?.characterId ? VS.characters[_ownerData.characterId] : null;
        if (_ownerChar) _ownerSetPmDelta = getArmorSetData(_ownerChar).modifiers?.spellPmDelta || 0;
      }
      const summonTouchBonus = summonTouchTotal;
      t.summonActions.forEach((a, ai) => {
        const baseRange = (a.portee != null && Number.isFinite(parseInt(a.portee)))
          ? parseInt(a.portee)
          : (t.range || 1);
        const pmRaw = (Number.isFinite(a.pmOverride) && a.pmOverride >= 0)
          ? a.pmOverride
          : (parseInt(a.pm) || 0);
        const pmCost = Math.max(0, pmRaw + _ownerSetPmDelta);
        const opt = _buildSpellOption(a, {
          id: `summon_action_${ai}`,
          sortIdx: `summon_${t.id || 'token'}_${ai}`,
          spellId: a.id || null,
          label: a.nom || `Action ${ai + 1}`,
          c: _cChar,
          portee: baseRange,
          pmCost,
          basePm: Math.max(0, pmRaw),
          pmRaw,
          pmSetDelta: _ownerSetPmDelta,
          fallbackTouchStat: summonTouchStat,
          fallbackDmgStat: summonDmgStat,
          fallbackTouchMod: summonTouchBonus,
          fallbackDmgMod: summonDmgStatMod,
          touchSetBonus: summonTouchFlat,
          enchantOnlyAlsoEtat: true,
          extras: {
            _summonAction: true,
            toucherSetBonusLabel: 'Base',
            summonManaSource: t.summonUsesOwnMana ? 'invocation' : 'invocateur',
          },
        });
        if (!opt) return;
        if (!opt.autoHit && opt.toucher === undefined && opt.toucherMod !== undefined) {
          opt.toucher = (opt.toucherMod || 0) + (opt.toucherSetBonus || 0);
        }
        options.push(_withSpellCooldown(t, opt));
      });
    }
    return options;
  }

  // ── Créature du bestiaire : armes naturelles + actions (sorts) ───────────
  // Helper : modificateur d'une stat sur la créature (sans char)
  const _bMod = (statKey) => {
    if (!b || statKey === 'none' || !statKey) return 0;
    const v = parseInt(b[statKey]);
    if (!Number.isFinite(v)) return 0;
    return getModFromScore(v);
  };

  // 1) Armes naturelles : une option par arme, avec stat dégâts/toucher + bonus fixes
  if (Array.isArray(b?.armesNaturelles) && b.armesNaturelles.length) {
    b.armesNaturelles.forEach((w, idx) => {
      if (!w.degats && !w.nom) return;
      const dStat   = w.degatsStat  || 'force';
      const tStat   = w.toucherStat || dStat;
      const dMod    = _bMod(dStat);
      const tMod    = _bMod(tStat);
      const flatD   = parseInt(w.degatsFlat)  || 0;
      const flatT   = parseInt(w.toucherFlat) || 0;
      const toucherTotal = (tStat === 'none' ? 0 : tMod) + flatT;
      // Type de dégâts défini par le MJ (feu/eau/…) → règles associées (dont
      // missEffect:'half' des types magiques = ½ dégâts), icône et couleur.
      const dtypeId = w.damageTypeId || 'physique';
      const dtype   = (VS.damageTypes || []).find(t => t.id === dtypeId) || null;
      // Arme naturelle utilitaire (ex. « Jet de toile ») : `degats` vide = la frappe
      // TOUCHE et applique ses effets d'impact, mais n'inflige aucun dégât de base
      // (pas de repli 1d4). `noDamage` force les totaux à 0 à la résolution.
      const _noDmg  = !String(w.degats || '').trim();
      options.push({
        id:      `beast_arme_${idx}`,
        icon:    '🦷',
        label:   w.nom || `Arme ${idx+1}`,
        beastEffets: Array.isArray(w.effets) ? w.effets : [],  // effets à l'impact (bonus/drain/état/dot…)
        beastUsage:  w.usage || null,
        noDamage: _noDmg,
        rawDice: _noDmg ? '0' : w.degats,
        dice:    _noDmg ? '0' : w.degats,
        portee:  parseInt(w.portee) || 1,
        isMeleeAttack: (parseInt(w.portee) || 1) <= 1,
        actionDescription: w.info || '',   // effet complémentaire (ex : « Si touche, applique Poison »)
        pmCost:  0,
        autoHit: !!w.toucherAuto,          // touche auto : pas de jet de toucher
        toucher: toucherTotal,            // total numérique utilisé par les jets
        toucherMod: tMod,
        toucherStatLabel: tStat === 'none' ? '' : statShort(tStat) || tStat,
        dmgStatKey: dStat,
        dmgStatMod: dMod,
        dmgStatLabel: dStat === 'none' ? '' : statShort(dStat) || dStat,
        formulaFixedBonus: flatD,
        maitriseBonus: 0,
        halfOnMiss: false,
        weaponFormat: w.format || 'physique',   // Physique / Magique (descriptif)
        typeRules: getDamageTypeRules(VS.damageTypes, dtypeId),
        damageTypeId: dtypeId,
        damageTypeIcon: dtype?.icon || '',
        damageTypeColor: dtype?.color || '',
      });
    });
  }

  // 2) Legacy `attaques` : conservé en fallback si une vieille créature n'a pas
  //    encore été migrée vers armesNaturelles. N'apparaît que si aucune arme
  //    naturelle n'a été définie (pour éviter doublons pendant la transition).
  if (b && !options.length && Array.isArray(b.attaques) && b.attaques.length) {
    b.attaques.forEach((atk, idx) => {
      if (!atk.degats) return;
      const atkTypeId = atk.damageTypeId || null;
      const atkTypeObj = atkTypeId ? getDamageTypeById(VS.damageTypes, atkTypeId) : null;
      const atkTypeRules = atkTypeId ? getDamageTypeRules(VS.damageTypes, atkTypeId) : getDamageTypeRules(VS.damageTypes, 'physique');
      options.push({
        id:      `beast_${idx}`,
        icon:    '👹',
        label:   atk.nom || `Attaque ${idx+1}`,
        dice:    atk.degats,
        toucher: atk.toucher !== undefined && atk.toucher !== '' ? parseInt(atk.toucher)||0 : null,
        portee:  parseInt(atk.portee)||1,
        isMeleeAttack: (parseInt(atk.portee) || 1) <= 1,
        dmgStatKey: atk.degatsStat || 'force',
        pmCost:  0,
        typeRules: atkTypeRules,
        damageTypeId: atkTypeId,
        damageTypeIcon: atkTypeObj?.icon || '',
        damageTypeColor: atkTypeObj?.color || '',
      });
    });
  }

  // ── Créature : actions/sorts unifiés (sorts du bestiaire) ───────────────
  // Construit un char synthétique depuis la créature et utilise les helpers
  // existants pour les formules de dégâts/soin/affliction/enchant.
  if (b && !_hasConditionEffect(t, 'cantCastSpells') && Array.isArray(b.actions) && b.actions.length) {
    const armesN = Array.isArray(b.armesNaturelles) ? b.armesNaturelles : [];
    const arme0  = armesN[0] || null;
    const bWeapon = naturalWeaponCombatContext(arme0 || {}, _bMod);
    const bChar = {
      id:   b.id || `beast_${t.beastId}`,
      nom:  b.nom || 'Créature',
      stats: {
        force:        parseInt(b.force)        || 10,
        dexterite:    parseInt(b.dexterite)    || 10,
        intelligence: parseInt(b.intelligence) || 10,
        sagesse:      parseInt(b.sagesse)      || 10,
        constitution: parseInt(b.constitution) || 10,
        charisme:     parseInt(b.charisme)     || 10,
      },
      statsBonus: {},
      equipement: arme0 ? {
        'Main principale': {
          nom:         arme0.nom || 'Arme naturelle',
          degats:      bWeapon.damageFormula,
          degatsStat:  bWeapon.damageStat,
          degatsStats: [bWeapon.damageStat],
          toucherStat: bWeapon.touchStat,
          statAttaque: bWeapon.touchStat,
          toucherFlat: bWeapon.touchFlat,
          portee:      arme0.portee || '',
          typeArme:    'CaC',
          format:      'Arme naturelle',
          sousType:    arme0.nom || '',
          traits:      [],
        },
      } : {},
      deck_sorts: b.actions, sort_cats: [], elements: [],
    };

    b.actions.forEach((s, actIdx) => {
      const baseRange = (s.portee != null && Number.isFinite(parseInt(s.portee)))
        ? parseInt(s.portee) : (parseInt(arme0?.portee) || 1);
      const pmRaw = (Number.isFinite(s.pmOverride) && s.pmOverride >= 0)
                    ? s.pmOverride : (parseInt(s.pm) || 0);
      const cout  = Math.max(0, pmRaw);

      options.push(_withSpellCooldown(t, _buildSpellOption(s, {
        id:    `beast_act_${actIdx}`,
        sortIdx: `b${actIdx}`,
        label: s.nom || `Action ${actIdx+1}`,
        c:     bChar,
        portee: baseRange,
        pmCost: cout, basePm: cout, pmRaw, pmSetDelta: 0,
        fallbackTouchStat: bWeapon.touchStat,
        fallbackDmgStat: bWeapon.damageStat,
        fallbackTouchMod: bWeapon.touchStatMod,
        fallbackDmgMod: bWeapon.damageStatMod,
        touchSetBonus: bWeapon.touchFlat,
        enchantOnlyAlsoEtat: true,
        extras: { toucherSetBonusLabel: 'Arme naturelle' },
      })));
    });
  }

  // Beast token : on n'enchaîne PAS sur les branches PNJ / personnage —
  // une créature n'a ni inventaire de PJ ni "poings" génériques.
  if (t.beastId) return options;

  // ── PNJ : stats saisies dans la fiche PNJ ──
  if (!c && t.npcId) {
    const n = VS.npcs[t.npcId] || {};
    const weapon = getMainWeapon({ equipement: n.equipement || {} });
    const weaponDamage = resolveWeaponDamageContext(
      VS.weaponFormats,
      VS.damageTypes,
      weapon,
      Array.isArray(n.elements) ? n.elements : [],
    );
    const damageType = weaponDamage.damageTypeId
      ? getDamageTypeById(VS.damageTypes, weaponDamage.damageTypeId)
      : null;
    const setData = getArmorSetData({ equipement: n.equipement || {} });
    const dmgStat = (Array.isArray(weapon.degatsStats) && weapon.degatsStats.length
      ? weapon.degatsStats[0]
      : (weapon.degatsStat || weapon.statAttaque || 'force'));
    const touchStat = weapon.toucherStats?.[0] || weapon.toucherStat || weapon.statAttaque || dmgStat;
    const dmgMod = _npcStatMod(n, dmgStat);
    const touchMod = _npcStatMod(n, touchStat);
    const setTouch = setData.modifiers?.toucherBonus || 0;
    // La fiche et l'arme équipée priment sur les anciennes valeurs copiées dans
    // le token à sa création. Changer l'arme du PNJ prend donc effet sans recréer
    // le token ni la scène.
    const rawDice = weapon.degats || t.attackDice || '2d4';
    const dice = `${rawDice}${dmgMod ? (dmgMod > 0 ? '+' : '') + dmgMod : ''}`;
    options.push({
      id: 'npc_attack',
      icon: weapon.isDefault ? '👊' : '⚔️',
      label: weapon.isDefault ? 'Coup de poing' : (weapon.nom || 'Attaque'),
      rawDice,
      dice,
      portee: ld.displayRange ?? 1,
      isMeleeAttack: (parseInt(weapon.portee) || 1) <= 1,
      pmCost: 0,
      toucher: ld.displayAttack ?? (touchMod + setTouch),
      toucherMod: touchMod,
      toucherSetBonus: setTouch,
      toucherStatLabel: statShort(touchStat) || touchStat,
      dmgStatKey: dmgStat,
      dmgStatMod: dmgMod,
      dmgStatLabel: statShort(dmgStat) || dmgStat,
      maitriseBonus: 0,
      traits: getItemTraits(weapon),
      typeRules: getDamageTypeRules(VS.damageTypes, weaponDamage.damageTypeId || 'physique'),
      damageTypeId: weaponDamage.damageTypeId,
      damageTypeIcon: damageType?.icon || (weaponDamage.isMagic ? '✨' : '💪'),
      damageTypeColor: damageType?.color || (weaponDamage.isMagic ? '#c084fc' : '#9ca3af'),
      isMagicWeapon: weaponDamage.isMagic,
      charElements: weaponDamage.elementIds,
      weaponTechniques: Array.isArray(weaponDamage.format?.techniques) ? weaponDamage.format.techniques : [],
    });
    const npcSpells = Array.isArray(n.deck_sorts)
      ? n.deck_sorts
      : (Array.isArray(n.actions) ? n.actions : []);
    if (!_hasConditionEffect(t, 'cantCastSpells') && npcSpells.length) {
      const nChar = {
        id: n.id || `npc_${t.npcId}`,
        nom: n.nom || 'PNJ',
        stats: {
          force: _numOr(n.stats?.force, 10),
          dexterite: _numOr(n.stats?.dexterite, 10),
          intelligence: _numOr(n.stats?.intelligence, 10),
          sagesse: _numOr(n.stats?.sagesse, 10),
          constitution: _numOr(n.stats?.constitution, 10),
          charisme: _numOr(n.stats?.charisme, 10),
        },
        statsBonus: computeEquipStatsBonus(n.equipement || {}),
        equipement: n.equipement || {},
        deck_sorts: npcSpells,
        sort_cats: [],
        elements: [],
      };
      const pmSetDelta = setData.modifiers?.spellPmDelta || 0;
      npcSpells.forEach((s, actIdx) => {
        if (s.actif === false) return;
        const baseRange = (s.portee != null && Number.isFinite(parseInt(s.portee)))
          ? parseInt(s.portee)
          : (ld.displayRange || 1);
        const pmRaw = Number.isFinite(parseInt(s.pmOverride)) ? parseInt(s.pmOverride) : (parseInt(s.pm) || 0);
        const pmCost = Math.max(0, pmRaw + pmSetDelta);
        const opt = _buildSpellOption(s, {
          id: `npc_action_${actIdx}`,
          sortIdx: `npc_${t.npcId}_${actIdx}`,
          spellId: s.id || null,
          label: s.nom || `Action ${actIdx + 1}`,
          c: nChar,
          portee: baseRange,
          pmCost,
          basePm: pmCost,
          pmRaw,
          pmSetDelta,
          fallbackTouchStat: touchStat,
          fallbackDmgStat: dmgStat,
          fallbackTouchMod: touchMod,
          fallbackDmgMod: dmgMod,
          touchSetBonus: setTouch,
          enchantOnlyAlsoEtat: true,
          extras: { _npcAction: true },
        });
        if (opt) options.push(_withSpellCooldown(t, opt));
      });
    }
    return options;
  }

  const equipment = _castEquipment(t, c);
  const { weapon, wReplace, isUnarmed, wDmgStats, wTchStat, wDmgMod, wDmgStatLabel, wTchMod, wSetBonus } = equipment;
  const weaponSlot   = c ? Object.entries(c.equipement || {}).find(([, item]) => item === weapon)?.[0] : '';
  const weaponSource = weaponSlot ? getEquippedSourceItem(c, weaponSlot, weapon) : weapon;
  const wSetDmgBonus = c ? (getArmorSetData(c).modifiers.damageBonus || 0) : 0;
  const wMaitrise    = c && !wReplace && weapon ? getMaitriseBonus(c, weapon) : 0;
  // Règles de type de dégâts (missEffect, armorPen, dmgBonus)
  const wReplaceTypeId = wReplace?.element || 'physique';
  // La nature portée par l'objet prime sur celle de sa famille : une dague peut
  // donc être magique, et une famille historiquement magique être forcée en
  // physique. Le même résolveur est utilisé par la fiche et les PNJ.
  const playerWeaponDamage = !wReplace && !isUnarmed
    ? resolveWeaponDamageContext(VS.weaponFormats, VS.damageTypes, weapon, c?.elements || [])
    : null;
  const fmt       = playerWeaponDamage?.format || null;
  const isMagicW  = wReplace ? true : playerWeaponDamage?.isMagic === true;
  const resolvedWeaponTypeId = wReplace
    ? wReplaceTypeId
    : (isUnarmed ? 'physique' : (playerWeaponDamage?.damageTypeId || 'physique'));
  const typeRules = getDamageTypeRules(VS.damageTypes, resolvedWeaponTypeId);

  // Formule dés finale : arme invoquée → buff.weaponDice + mod stat ; sinon comportement actuel
  const wDmgDiceRaw = wReplace ? wReplace.weaponDice
                                : (isUnarmed ? '2d4' : (weapon?.degats || '1d6'));
  const wDmgDiceFinal = wReplace
    ? `${wReplace.weaponDice}${wDmgMod!==0?(wDmgMod>0?'+':'')+wDmgMod:''}`
    : (isUnarmed ? `2d4${wDmgMod!==0?(wDmgMod>0?'+':'')+wDmgMod:''}` : (ld.displayAttackDice || '1d6'));
  const wLabel = wReplace ? `⚔️ ${wReplace.weaponName} (invoquée)`
                          : (isUnarmed ? 'Coup de poing' : (weapon.nom || 'Attaque de base'));
  // La portée globale sert à la surbrillance et aux sorts, pas à choisir la main.
  // Seul le modificateur de portée du pion est commun aux deux attaques.
  const primaryBaseRange = Math.max(1, parseInt(weapon?.portee) || 1);
  const reachBonus = c ? (ld.displayRange ?? 1) - _vttBestWeaponRange(c) : 0;
  const wPortee = wReplace ? Math.max(1, wReplace.weaponRange || 1)
    : c ? Math.max(1, primaryBaseRange + reachBonus) : (ld.displayRange ?? 1);

  // ── Détecte un buff d'enchantement actif (purement visuel/marquage ici).
  // Le dé supplémentaire et la conversion élémentaire sont deux règles distinctes.
  const _round_eff = effectRound(VS.session?.combat);
  const _enchantBuff = (t.buffs || []).find(b =>
    b.type === 'dmg_bonus' && b.slot === 'arme'
    && effectIsActive(b, _round_eff)
  );
  const _weaponIsMelee = wReplace
    ? Math.max(1, parseInt(wReplace.weaponRange) || 1) <= 1
    : (isUnarmed || primaryBaseRange <= 1);
  const _enchantDmgCondition = _conditionDmgBonusOf(t, {
    id: 'weapon', portee: wPortee, isMeleeAttack: _weaponIsMelee, dmgStatKeys: wDmgStats,
  });
  // NB : le bonus toucher d'enchantement (toucher_bonus) n'est PAS baked ici —
  // il est ajouté frais au jet (_vttRollAttack) et au HUD pour rester à jour si
  // le buff est posé après la construction du panneau.
  const _wDefaultTypeId = resolvedWeaponTypeId;
  const _wFinalTypeObj  = _wDefaultTypeId ? getDamageTypeById(VS.damageTypes, _wDefaultTypeId) : null;

  options.push({
    id:               'weapon',
    icon:             wReplace ? '🔮' : ((_enchantBuff || _enchantDmgCondition) ? '🪄' : (isUnarmed ? '👊' : '⚔️')),
    label:            wLabel,
    rawDice:          wDmgDiceRaw,
    dice:             wDmgDiceFinal,
    portee:           wPortee,
    isMeleeAttack:    _weaponIsMelee,
    pmCost:           0,
    toucherMod:       wTchMod,
    toucherSetBonus:  wSetBonus,
    toucherStatLabel: statShort(wTchStat) || wTchStat,
    dmgStatKeys:       wDmgStats,
    dmgStatMod:       wDmgMod,
    dmgStatLabel:     wDmgStatLabel,
    maitriseBonus:    wMaitrise,
    dmgSetBonus:      wSetDmgBonus,
    dmgSetBonusLabel: 'Set',
    typeRules,
    damageTypeId:     _wDefaultTypeId,
    damageTypeIcon:   _wFinalTypeObj?.icon || (wReplace ? '✨' : ''),
    damageTypeColor: _wFinalTypeObj?.color || '',
    isMagicWeapon:    !!wReplace || (isMagicW && !isUnarmed),
    charElements:     wReplace ? [wReplaceTypeId] : (playerWeaponDamage?.elementIds || []),
    isInvokedWeapon:  !!wReplace,
    traits:           !wReplace && !isUnarmed ? getItemTraits(weaponSource) : [],
    weaponTechniques: !wReplace && !isUnarmed && Array.isArray(fmt?.techniques) ? fmt.techniques : [],
  });

  // ── Arme secondaire équipée ─────────────────────────────────────────────
  // Contrairement à la main principale, un slot vide ne génère jamais de
  // poings de secours. Une vraie arme secondaire reste une Action normale et
  // conserve ses propres stats, sa portée, sa maîtrise et son type de dégâts.
  const secondaryWeapon = c?.equipement?.[getSecondaryWeaponSlotId()] || null;
  if (secondaryWeapon?.nom && secondaryWeapon?.degats) {
    const secondaryDmgStats = Array.isArray(secondaryWeapon.degatsStats) && secondaryWeapon.degatsStats.length
      ? secondaryWeapon.degatsStats
      : [secondaryWeapon.degatsStat || secondaryWeapon.statAttaque || 'force'];
    const secondaryTouchStat = secondaryWeapon.toucherStats?.[0]
      || secondaryWeapon.toucherStat
      || secondaryWeapon.statAttaque
      || secondaryDmgStats[0];
    const secondaryDmgMod = secondaryDmgStats.reduce((sum, stat) => sum + getMod(c, stat), 0);
    const secondaryTouchMod = getMod(c, secondaryTouchStat);
    const secondaryMastery = getMaitriseBonus(c, secondaryWeapon);
    const secondaryDamage = resolveWeaponDamageContext(
      VS.weaponFormats,
      VS.damageTypes,
      secondaryWeapon,
      c?.elements || [],
    );
    const secondaryFormat = secondaryDamage.format;
    const secondaryMagic = secondaryDamage.isMagic;
    const secondaryTypeId = secondaryDamage.damageTypeId || 'physique';
    const secondaryType = getDamageTypeById(VS.damageTypes, secondaryTypeId);
    const secondaryBaseRange = Math.max(1, parseInt(secondaryWeapon.portee) || 1);

    options.push({
      id: 'weapon_secondary',
      icon: '🗡️',
      label: `${secondaryWeapon.nom} · main secondaire`,
      rawDice: secondaryWeapon.degats,
      dice: secondaryWeapon.degats,
      portee: Math.max(1, secondaryBaseRange + reachBonus),
      isMeleeAttack: secondaryBaseRange <= 1,
      pmCost: 0,
      actionType: 'action',
      toucherMod: secondaryTouchMod,
      toucherSetBonus: wSetBonus,
      toucherStatLabel: statShort(secondaryTouchStat) || secondaryTouchStat,
      dmgStatKeys: secondaryDmgStats,
      dmgStatMod: secondaryDmgMod,
      dmgStatLabel: secondaryDmgStats.map(stat => statShort(stat) || stat).join('+'),
      maitriseBonus: secondaryMastery,
      dmgSetBonus: wSetDmgBonus,
      dmgSetBonusLabel: 'Set',
      typeRules: getDamageTypeRules(VS.damageTypes, secondaryTypeId),
      damageTypeId: secondaryTypeId,
      damageTypeIcon: secondaryType?.icon || '',
      damageTypeColor: secondaryType?.color || '',
      isMagicWeapon: secondaryMagic,
      charElements: secondaryDamage.elementIds,
      traits: getItemTraits(getEquippedSourceItem(c, getSecondaryWeaponSlotId(), secondaryWeapon)),
      weaponSlot: 'secondary',
      weaponTechniques: Array.isArray(secondaryFormat?.techniques) ? secondaryFormat.techniques : [],
    });
  }

  // ── Sorts connus du personnage ──
  // Le picker affiche le Deck par défaut, mais conserve aussi les sorts validés
  // hors Deck afin que le joueur puisse exceptionnellement les lancer depuis
  // l'onglet « Tous les sorts ». Un sort en attente/refusé reste inutilisable.
  // Silence : si le porteur a un état avec cantCastSpells, on saute toute la
  // génération des options de sort. Les attaques d'arme restent disponibles.
  const _silenced = _hasConditionEffect(t, 'cantCastSpells');
  if (!_silenced && c?.deck_sorts?.length) {
    options.push(..._characterSpells(t, c, ld.displayRange || 1, equipment));
  }

  // ── Actions d'objets : traitées EXACTEMENT comme des sorts du deck ─────
  // Chaque item.actions[i] est un sort complet (mêmes champs que deck_sorts) :
  // noyau, runes, types, modes (Affliction DoT/État, Enchantement Dégâts/État…).
  // On réutilise donc tout le pipeline sort (_vttSpellMods, isAfflictionOnly, etc.)
  // en ajoutant juste les méta de consommation et d'identification objet.
  if (c && Array.isArray(c.inventaire)) {
    // Aligne sur le sheet : Poings (statAttaque=force) si rien équipé
    const mainP2I    = getMainWeapon(c);
    const sStatKeyI  = mainP2I?.statAttaque || mainP2I?.toucherStat || 'force';
    const spellPmDeltaI = getArmorSetData(c).modifiers.spellPmDelta || 0;

    // Indices d'inventaire actuellement équipés. Les actions d'armes/armures ne
    // sont accessibles que si l'objet est équipé ; les consommables restent
    // utilisables depuis l'inventaire.
    // IMPORTANT : on résout par IDENTITÉ (itemId/nom) et non via le sourceInvIndex
    // stocké — celui-ci devient périmé dès que l'inventaire est réordonné en séance
    // (ajout d'objet, normalisation « 1 entrée = 1 unité »…). Sinon l'action d'un
    // objet équipé (ex. « Lancer de dagues ») disparaît brutalement en cours de partie.
    const equippedInvIdx = new Set(resolveEquippedInventoryIndices(c).values());

    c.inventaire.forEach((item, invIdx) => {
      const acts = Array.isArray(item?.actions) ? item.actions : [];
      if (!acts.length) return;
      // Silence bloque les actions d'objet non consommables, mais les potions,
      // parchemins et autres consommables restent utilisables depuis l'inventaire.
      if (_silenced && !item.consommable) return;
      // Arme / armure / bijou : utilisable seulement si équipé.
      // Consommable : utilisable depuis l'inventaire.
      if (!item.consommable && !equippedInvIdx.has(invIdx)) return;
      acts.forEach((s, actIdx) => {
        // Portée du sort : préserve EXPLICITEMENT 0 (sur soi uniquement).
        const baseRange = (s.portee != null && Number.isFinite(parseInt(s.portee)))
          ? parseInt(s.portee) : (ld.displayRange || 1);
        const pmRaw  = (Number.isFinite(s.pmOverride) && s.pmOverride >= 0)
                       ? s.pmOverride : (parseInt(s.pm) || 0);
        const setDeltaI = spellSetCostDelta(spellPmDeltaI, s.costResource || 'pm');
        const basePm = Math.max(0, pmRaw + setDeltaI);
        const cout   = basePm;

        // Méta objet (consommation à l'usage, identification)
        const itemMeta = {
          invIndex:    invIdx,
          itemId:      item.itemId || '',
          itemNom:     item.nom    || '',
          actionId:    s.id        || `a${actIdx}`,
          consommable: !!item.consommable,
        };

        const labelBase = s.nom || `Action ${actIdx+1}`;
        const fullLabel = `${item.nom || 'Objet'} — ${labelBase}`;

        options.push(_withSpellCooldown(t, _buildSpellOption(s, {
          id: `itemact_${invIdx}_${actIdx}`,
          sortIdx: `i${invIdx}_${actIdx}`,
          label: fullLabel,
          c,
          portee: baseRange,
          pmCost: cout, basePm, pmRaw, pmSetDelta: setDeltaI,
          fallbackTouchStat: sStatKeyI, fallbackDmgStat: sStatKeyI,
          touchSetBonus: 0,
          // Différence historique : items ne déclenchent isEnchantOnly que pour enchantArmeDmg
          // (pas enchantEtatId). Préservé pour rétrocompat.
          enchantOnlyAlsoEtat: false,
          extras: { _itemAction: itemMeta },
        })));
      });
    });
  }

  // ── Stacking : si un objet est présent en N exemplaires (3 potions), on ne
  // veut PAS N×K lignes dans le picker — on déduplique par (item, action).
  // Le stock est affiché séparément de l'effet : « ×2 » ne multiplie pas le soin.
  {
    const seen = new Map();
    const stacked = [];
    for (const o of options) {
      if (!o._itemAction) { stacked.push(o); continue; }
      const m = o._itemAction;
      const key = `${m.itemId || m.itemNom || ''}__${m.actionId || ''}`;
      const existing = seen.get(key);
      if (existing) {
        existing._itemAction.stackCount = (existing._itemAction.stackCount || 1) + 1;
        continue; // doublon écarté
      }
      o._itemAction.stackCount = 1;
      seen.set(key, o);
      stacked.push(o);
    }
    options.length = 0;
    options.push(...stacked);
  }

  // ── Portée 0 = sur le lanceur uniquement (clic strict sur soi) ─────────
  // On garde portee=0 strict. Le filtre `inRange` ne sera satisfait que si
  // src === tgt (distance 0). targetSelf n'est PAS forcé : sinon l'option
  // apparaîtrait peu importe le clic. L'utilisateur doit cliquer sur son
  // propre token pour accéder à ces sorts.
  // Pour les actions explicitement "sur soi" via flag targetSelf (potions),
  // le comportement existant est préservé (l'option apparaît toujours).

  return options;
}

// Cache des options d'attaque — évite tout JSON/HTML dans les onclick
const _atkOptsCache = {};
// Contexte de l'attaque en cours (multi-étapes)
let _atkCtx = null;
// Origine du parcours à restaurer après Retour ou annulation du ciblage.
let _actModalReturn = null;

/** Affiche le modal de sélection d'attaque. */
// _execAttack ouvre le sélecteur d'action.
//  - Mode "cible d'abord" (tgtId fourni)   : flux historique, options filtrées par portée.
//  - Mode "action d'abord" (tgtId == null) : ouvert depuis la barre d'action, AUCUNE cible
//    encore ; toutes les options de la catégorie `only` sont listées, et chaque carte entre
//    en mode visée (_vttAimOpt) au lieu de lancer directement.
// `only` ∈ 'weapons' | 'items' | 'spells' | 'basic' | null restreint les sections affichées.
// Méta des runes (icône/couleur) — utilisée par _optBtn pour les pastilles de
// rune sur les cartes d'action. (Miroir de la copie de vtt-mini-fiche.js.)
// [_VTT_RUNE_META → vtt-constants.js (importé en haut, partagé avec mini-fiche)]

// Snapshot pré-action des entités impliquées (lanceur + cibles) : PV/PM/buffs/
// états. Stocké sur le log de l'action → l'annulation MJ restaure cet état exact
// (dégâts/soins rendus, PM rendus, buffs et états posés retirés). Voir
// _vttUndoAction.
// PV courants RÉELS d'un token (indépendant du filtre d'estimation joueur) —
// au bon endroit selon le type (perso → fiche, PNJ → doc PNJ, ennemi → token).
function _effectiveTokenHp(t) {
  if (t.characterId) { const c = VS.characters[t.characterId]; return c ? (c.hp ?? calcPVMax(c)) : (t.hp ?? null); }
  if (t.npcId)       { const n = VS.npcs[t.npcId];            return n ? _numOr(n.hp, _live(t)?.displayHpMax ?? t.hp ?? null) : (t.hp ?? null); }
  if (t.beastId)     { const b = VS.bestiary[t.beastId];      return t.hp != null ? t.hp : (b ? _numOr(b.pvMax, null) : null); }
  return t.hp ?? null;
}

// Maximum RÉEL correspondant. Ne jamais utiliser displayHpMax pour résoudre un
// soin : côté joueur, cette valeur est volontairement remplacée par son estimation.
function _effectiveTokenHpMax(t) {
  if (t.characterId) {
    const c = VS.characters[t.characterId];
    return c ? calcPVMax(c) : _numOr(t.hpMax, _numOr(t.pvMax, null));
  }
  if (t.npcId) {
    const n = VS.npcs[t.npcId];
    if (!n) return _numOr(t.hpMax, _numOr(t.pvMax, null));
    return calcPVMax({
      ...n,
      niveau: Math.max(1, parseInt(n.niveau, 10) || 1),
      pvBase: _numOr(n.pvBase, _numOr(n.pv, 20)),
      statsBonus: computeEquipStatsBonus(n.equipement || {}),
      equipement: n.equipement || {},
    });
  }
  if (t.beastId) return _numOr(VS.bestiary[t.beastId]?.pvMax, _numOr(t.hpMax, null));
  return _numOr(t.hpMax, _numOr(t.pvMax, _numOr(t.pv, null)));
}

// PM courant RÉEL stocké SUR LE TOKEN (créatures bestiaire / invocations qui
// paient leurs compétences sur leur propre mana). null si le token ne porte pas
// de PM (perso/PNJ → le PM est sur la fiche, capturé via `chars`).
function _effectiveTokenPm(t) {
  if (t.npcId) {
    const n = VS.npcs[t.npcId];
    if (!n) return t.pm ?? null;
    return _numOr(n.pmCurrent, _live(t)?.displayPmMax ?? t.pm ?? null);
  }
  if (t.beastId) { const b = VS.bestiary[t.beastId]; return t.pm != null ? t.pm : (b ? _numOr(b.pmMax, null) : null); }
  return t.pm ?? null;
}

function _captureUndoSnapshot(srcId, targetIds, { positionIds = [], cooldownIds = [] } = {}) {
  const ids = [...new Set([srcId, ...(targetIds || [])].filter(Boolean))];
  const positions = new Set(positionIds);
  const cooldowns = new Set(cooldownIds);
  const tokens = {}, chars = {};
  const addChar = (cid) => { if (cid && chars[cid] === undefined) { const c = VS.characters[cid]; chars[cid] = { pm: c ? _charPmCur(c) : null }; } };
  for (const id of ids) {
    const t = VS.tokens[id]?.data; if (!t) continue;
    tokens[id] = {
      ...(positions.has(id) ? {
        col: t.col,
        row: t.row,
      } : {}),
      ...(cooldowns.has(id) ? { spellCooldowns: t.spellCooldowns ? { ...t.spellCooldowns } : {} } : {}),
      hp: _effectiveTokenHp(t),
      pvCombatHp: t.pvCombatHp ?? null,
      combatHpEstimate: VS.combatHpEstimates.has(t.id)
        ? { ...VS.combatHpEstimates.get(t.id) }
        : null,
      pm: _effectiveTokenPm(t),
      pmCombat: t.pmCombat ?? _effectiveTokenPm(t),
      buffs: Array.isArray(t.buffs) ? jsonClone(t.buffs) : [],
      conditions: Array.isArray(t.conditions) ? jsonClone(t.conditions) : [],
    };
    if (t.characterId) addChar(t.characterId);
  }
  const srcT = VS.tokens[srcId]?.data;
  addChar(_characterForToken(srcT)?.id);
  if (srcT?.summonOwnerCharId) addChar(srcT.summonOwnerCharId);
  if (srcT?.summonOwnerId) addChar(_characterForToken(VS.tokens[srcT.summonOwnerId]?.data)?.id);
  return { tokens, chars, pageId:VS.activePage?.id || null, sourceId:srcId };
}
// Les écritures d'une attaque ou d'un soin ont déjà alimenté l'état local.
// Ne pas restaurer des jauges qui n'ont pas bougé pendant cette action.
function _settledUndo(snap) {
  const tokens = {}, chars = {};
  for (const [id,before] of Object.entries(snap.chars)) {
    const c = VS.characters[id];
    if (!c) continue;
    const change = changedFields(before,{pm:_charPmCur(c)});
    if (Object.keys(change).length) chars[id] = change;
  }
  for (const [id,before] of Object.entries(snap.tokens)) {
    const t = VS.tokens[id]?.data;
    if (!t) continue;
    const pm = _effectiveTokenPm(t);
    const change = changedFields(before,{
      hp:_effectiveTokenHp(t), pm, pmCombat:t.pmCombat ?? pm, pvCombatHp:t.pvCombatHp ?? null,
      buffs:t.buffs || [], conditions:t.conditions || [],
    });
    if (id === snap.sourceId || Object.hasOwn(chars,t.characterId) || Object.keys(change).length) tokens[id] = change;
  }
  return { ...snap, tokens, chars };
}


// ── Pills d'une action/sort (SOURCE UNIQUE) ──────────────────────────────────
// Partagé par les cartes du picker (_optBtn) ET la modale de confirmation, pour
// que les deux affichent EXACTEMENT la même info (portée, zone/cibles, effet, JS…).
const _vttAoptPill = (cls, html) => `<span class="vtt-aopt-pill ${cls}">${html}</span>`;
function _vttSpellPills(o, { includeTraits = true, resolving = false } = {}) {
  const pills = [];
  const targetSelf = !!o.targetSelf;
  const isHeal = !!o.isHeal;
  const isUtil = !!(o.isCaSort || o.isUtil);
  const isEnchant = !!o.isEnchant;
  if (o.cooldownRemaining > 0) pills.push(_vttAoptPill('cooldown', `⏳ Recharge ${plural(o.cooldownRemaining, 'tour')}`));
  else if (o.cooldownTurns > 0) pills.push(_vttAoptPill('cooldown ready', `↻ Recharge ${plural(o.cooldownTurns, 'tour')}`));
  const isFriendly = isEnchant || isHeal || o.isRegen || o.friendlyOnly;
  const isHostile  = !!o.isAffliction || !!o.hostileOnly;
  if (!resolving) {
    if (targetSelf) {
      pills.push(_vttAoptPill('targets self', `🧍 Sur soi`));
    } else if (o.zoneW > 0 || o.zoneH > 0) {
      const zoneIcon = o.zoneShape === 'cross' ? '✕' : o.zoneShape === 'cone' ? '🔺' : o.zoneShape === 'ring' ? '◯' : o.zoneShape === 'line' ? '▬' : o.zoneShape === 'diamond' ? '◇' : '📐';
      pills.push(_vttAoptPill('zone', `${zoneIcon} ${o.zoneW||o.zoneH}×${o.zoneH||o.zoneW}c · ${o.portee}c`));
    } else if ((o.nbCibles || 1) > 1) {
      const lbl = isFriendly ? 'alliés' : isHostile ? 'ennemis' : 'cibles';
      pills.push(_vttAoptPill('targets', `🎯 ${o.nbCibles} ${lbl} · ${o.portee}c`));
    } else if (isFriendly) {
      pills.push(_vttAoptPill('targets single', `🎯 1 allié · ${o.portee}c`));
    } else if (isHostile) {
      pills.push(_vttAoptPill('targets single', `🎯 1 ennemi · ${o.portee}c`));
    } else {
      pills.push(_vttAoptPill('targets single', `🎯 1 cible · ${o.portee}c`));
    }
  }
  // Effet principal (dégâts / soin / enchant / affliction / utilitaire)
  if (resolving && (isEnchant || o.isAffliction)) {
    // Ces effets ont déjà leur propre ligne de sauvegarde ou d’activation.
  } else if (isEnchant) {
    const elemIcon = o.enchantElementIcon || '🪄';
    const elemCol  = o.enchantElementColor || '#a78bfa';
    if (o.enchantMode === 'etat' && o.enchantEtatId) {
      const lib = CONDITION_BY_ID[o.enchantEtatId];
      const lbl = lib ? `${lib.icon} ${lib.label} sur allié` : '✨ État sur allié';
      pills.push(`<span class="vtt-aopt-pill enchant" style="color:${elemCol};border-color:${elemCol}66;background:${elemCol}1a">${lbl}</span>`);
    } else if (o.enchantMode === 'toucher') {
      const b = o.mods?.enchantToucher?.bonus;
      pills.push(`<span class="vtt-aopt-pill enchant" style="color:#e8b84b;border-color:#e8b84b66;background:#e8b84b1a">🎯 +${b ?? '?'} au toucher / allié</span>`);
    } else if (o.enchantMode === 'deplacement') {
      const b = o.mods?.enchantMove?.bonusCells;
      pills.push(`<span class="vtt-aopt-pill enchant" style="color:#22c55e;border-color:#22c55e66;background:#22c55e1a">👢 +${b ?? '?'} case${b > 1 ? 's' : ''} de déplacement / allié</span>`);
    } else {
      const enchFormula = _effectDisplay(o, o.enchantFormula || '1d4+2');
      pills.push(`<span class="vtt-aopt-pill enchant" style="color:${elemCol};border-color:${elemCol}66;background:${elemCol}1a">${elemIcon} +${_esc(enchFormula)} / arme alliée</span>`);
    }
  } else if (o.isRegen) {
    pills.push(`<span class="vtt-aopt-pill heal" style="color:#22c38e;border-color:#22c38e66;background:#22c38e1a">💚 ${_esc(_effectDisplay(o, o.dice || '2d4/tour'))}</span>`);
  } else if (o.isInvocation) {
    const maxInv = o.mods?.invocation?.maxInvocations || o.mods?.invocation?.nbInvocations || 1;
    pills.push(`<span class="vtt-aopt-pill" style="color:#f3d27d;border-color:#a1620766;background:#a162071a">🐾 ${plural(maxInv, 'invocation')}</span>`);
  } else if (o.isAffliction) {
    const elemIcon = o.afflictionElementIcon || '💀';
    const elemCol  = o.afflictionElementColor || '#ef4444';
    if (o.afflictionMode === 'etat' && o.afflictionEtatId) {
      const lbl = _esc(_afflEtatLabel(o.afflictionEtatId, o.afflictionElement));
      pills.push(`<span class="vtt-aopt-pill" style="color:${elemCol};border-color:${elemCol}66;background:${elemCol}1a">${lbl}</span>`);
    } else {
      pills.push(`<span class="vtt-aopt-pill" style="color:${elemCol};border-color:${elemCol}66;background:${elemCol}1a">${elemIcon} ${_esc(_effectDisplay(o, o.afflictionDotFormula || '1d4'))} / tour</span>`);
    }
    const statLbl = (_STAT_SHORT[o.afflictionSaveStat] || o.afflictionSaveStat || '').toUpperCase();
    pills.push(_vttAoptPill('save', `🛡 JS ${statLbl} DD ${o.afflictionDD}`));
  } else if (o.isDeplacement) {
    const movement = o.mods?.deplacement || {};
    const modeLabel = movement.mode === 'self' ? 'Déplacement du lanceur'
      : movement.mode === 'pull' ? 'Attire la cible' : 'Repousse la cible';
    pills.push(_vttAoptPill('util', `${o.icon || '↔'} ${modeLabel} · ${movement.cells || 1}c`));
    if (movement.mode !== 'self') {
      const statLbl = (_STAT_SHORT[movement.saveStat] || movement.saveStat || 'Dex').toUpperCase();
      pills.push(_vttAoptPill('save', `🛡 JS ${statLbl} DD ${movement.saveDC || 11}`));
    }
  } else if (isUtil) {
    const effetTxt = _effectDisplay(o, o.dice || '').trim();
    pills.push(_vttAoptPill('util', `🔧 ${effetTxt ? _esc(effetTxt) : 'Utilitaire'}`));
  } else if (!resolving && (o.rawDice || o.dice)) {
    const formula = o.rawDice || o.dice;
    const fixedBonus = _optionFixedBonus(o);
    const displayFormula = _effectFormulaWithFixedBonus(o, formula, fixedBonus);
    const statNote = o.dmgStatLabel && (o.dmgStatMod !== undefined && o.dmgStatMod !== null)
      ? ` (${_esc(o.dmgStatLabel)})`
      : '';
    const _healIco = o.isMana ? '💙' : '🩹';
    const _healUnit = o.isMana ? ' PM' : ' PV';
    pills.push(_vttAoptPill(isHeal ? 'heal' : 'dmg', `${isHeal ? _healIco : '🎲'} ${isHeal ? '+' : ''}${_esc(displayFormula)}${statNote}${isHeal ? _healUnit : ''}`));
  }
  if (o.activeDmgCondition?.formula) {
    const cond = o.activeDmgCondition;
    pills.push(_vttAoptPill('enchant', `${_esc(cond.icon || '✨')} ${_esc(cond.label || 'État')} : +${_esc(cond.formula)}`));
  }
  if (includeTraits) {
    _vttActionTraits(o).forEach(trait => pills.push(_vttAoptPill('traits', `🔖 ${_esc(trait)}`)));
  }
  return pills;
}

function _vttActionTraits(o) {
  return [...new Set((Array.isArray(o?.traits) ? o.traits : (o?.traits ? [o.traits] : []))
    .map(trait => typeof trait === 'string' ? trait.trim() : String(trait?.nom || trait?.label || '').trim())
    .filter(value => value && !/^[-–—]+$/.test(value)))];
}

function _vttWeaponTraitsHtml(o, srcToken) {
  const traits = _vttActionTraits(o);
  // Indicateur d'usage (recharge/combat) — statique ; l'état « épuisé » passe par le
  // pied de carte (block reason). `volonte` et absence d'usage = rien.
  const u = o.beastUsage;
  const usageTxt = u && u.k === 'recharge' ? `↻ Recharge ${u.v || 5}–6`
    : u && u.k === 'combat' ? `${u.v || 1}×/combat` : '';
  const usageChip = usageTxt ? _vttAoptPill('cooldown ready', _esc(usageTxt)) : '';
  // Traits « Tant que… » actuellement actifs de la créature (ctx self : pv/round1).
  // Donne au MJ un repère « Frénésie actif » d'un coup d'œil.
  const _tm = srcToken?.beastId ? _beastSelfTraitMods(srcToken) : null;
  const _activeNames = (_tm?.active || []).map(t => t.nom).filter(Boolean);
  const traitChip = _activeNames.length ? _vttAoptPill('cooldown ready', `✦ ${_esc(_activeNames.join(', '))}`) : '';
  if (!traits.length && !usageChip && !traitChip) return '';
  return `<span class="vtt-action-weapon-traits">
    ${traits.length ? `<span class="vtt-action-weapon-traits-label">🔖 Traits de l’arme</span>
    <span class="vtt-action-weapon-traits-list">${traits.map(trait => `<span>${_esc(trait)}</span>`).join('')}</span>` : ''}
    ${usageChip}${traitChip}
  </span>`;
}
// Chips de runes du sort (lecture seule), comme sur la carte de la fiche perso.
function _vttSpellRuneChips(o, srcChar) {
  if (o.sortIdx === undefined || !srcChar?.deck_sorts) return '';
  const _s = srcChar.deck_sorts[o.sortIdx];
  const _runes = _vttDisplayRunes(_s?.runes || []);
  if (!_runes.length) return '';
  const _counts = {}; _runes.forEach(r => { _counts[r] = (_counts[r]||0)+1; });
  return `<div class="vtt-atk-runes" aria-label="Composition du sort">
    <span class="vtt-atk-runes-label">Runes du sort</span>
    <span class="vtt-atk-runes-list">${Object.entries(_counts).map(([nom, n]) => {
    const m = _VTT_RUNE_META[nom] || { icon:'•', color:'#888' };
    return `<span class="vtt-atk-rune" style="--rune-color:${m.color}" title="${_esc(nom)}">
      <span class="vtt-atk-rune-icon">${m.icon}</span>
      <span>${_esc(nom)}</span>${n > 1 ? `<b>×${n}</b>` : ''}
    </span>`;
  }).join('')}</span>
  </div>`;
}

// Résumé affiché avant le clic. Formule et bonus communs avec la confirmation.
function _actionImpact(o) {
  const move = o.mods?.deplacement;
  if (o.isDeplacement) {
    const verb = move?.mode === 'pull' ? 'Attire' : move?.mode === 'push' ? 'Repousse' : 'Déplacement';
    return `<b>${verb} · ${move?.cells || 1} c.</b>`;
  }
  if (o.isInvocation) return '<b>Invocation</b>';
  if (o.isEnchant) return '<b>Enchantement</b>';
  if (o.isAffliction) return `<b>JS ${_esc(_STAT_SHORT[o.afflictionSaveStat] || o.afflictionSaveStat || '')} DD ${o.afflictionDD}</b>`;
  const formula = o.rawDice || o.dice;
  if (!formula) return '';
  const shown = _esc(_effectFormulaWithFixedBonus(o, formula, _optionFixedBonus(o)));
  if (o.isHeal || o.isRegen) return `<b class="is-heal">+${shown} ${o.isMana ? 'PM' : 'PV'}</b>`;
  if (o.isUtil || o.isCaSort) return `<b>${shown}</b>`;
  return `<b class="is-damage">${shown}${o.dmgStatLabel && o.dmgStatMod != null ? ` (${_esc(o.dmgStatLabel)})` : ''}</b>`;
}

async function _execAttack(srcId, tgtId, exOpts = {}) {
  const only  = exOpts.only || null;
  const noTgt = tgtId == null;
  const src=VS.tokens[srcId]?.data;
  if (!src) return;
  const tgt = noTgt ? null : VS.tokens[tgtId]?.data;
  if (!noTgt && !tgt) return;
  const lS=_live(src), lT = tgt ? _live(tgt) : null;
  const dist = noTgt ? null : _tokenAttackDistance(src, tgt);
  const selfTarget = !!exOpts.selfTarget || (!noTgt && srcId === tgtId);

  const options = _buildAttackOptions(src);
  const activeElement = _attackElementOf(src);
  // Les bonus d'état sont lus sur le TOKEN, y compris pour une invocation qui
  // n'a volontairement aucune fiche personnage liée. On les rend visibles dès
  // le sélecteur d'action ; le jet les relira ensuite à frais avant application.
  options.forEach(option => {
    if (!receivesOffensiveDamageBonus(option)) return;
    const activeDmgCondition = _conditionDmgBonusOf(src, option);
    if (activeDmgCondition) {
      option.activeDmgCondition = {
        formula: activeDmgCondition.formula,
        icon: activeDmgCondition.lib?.icon || '✨',
        label: activeDmgCondition.lib?.label || 'État offensif',
      };
    }
  });
  // Cible d'abord : filtre par portee, en gardant les actions "sur soi".
  // Action d'abord : pas de cible, on garde tout et la portee sera verifiee a la visee.
  const inRange = noTgt
    ? options
    : options.filter(o => (selfTarget || !o.targetSelf || only) && !_targetIssue(src, tgt, o));
  if (!noTgt) {
    // Aucune attaque a portee : on bloque sauf si on controle le token source.
    // Dans ce cas la modale reste disponible pour les actions de base.
    if (!inRange.length && !_canControlToken(src)) {
      showNotif(`Hors de portee (${dist} case${dist>1?'s':''}, portee max ${Math.max(...options.map(o=>o.portee))})`, 'error');
      return;
    }
  }

  // Stocke les options dans un cache indexé — pas de JSON dans les onclick.
  // En mode action d'abord, la clé sans cible (`${srcId}__`) est lue par _vttAimOpt.
  const cacheKey = noTgt ? `${srcId}__` : `${srcId}__${tgtId}`;

  const pm = lS.displayPm, pmMax = lS.displayPmMax;

  // Séparer armes, sorts et actions d'objet
  const itemActOpts = inRange.filter(o => o._itemAction);
  const weaponOpts  = inRange.filter(o => !o._itemAction && o.sortIdx === undefined);
  const spellOpts   = inRange.filter(o => !o._itemAction && o.sortIdx !== undefined);
  const characterSpellOpts = spellOpts.filter(o => typeof o._isDeckSpell === 'boolean');
  const deckSpellCount = characterSpellOpts.filter(o => o._isDeckSpell).length;
  const allSpellCount = characterSpellOpts.length;
  const hasOutOfDeckSpells = allSpellCount > deckSpellCount;
  const showSpellScope = hasOutOfDeckSpells && (!only || only === 'spells');

  // Grouper les sorts par catégorie (ordre des sort_cats du personnage)
  const srcChar   = _characterForToken(src);
  const sortCats  = srcChar?.sort_cats || [];
  const hasCats   = sortCats.length > 0 && spellOpts.some(o => o.catId);

  // N’afficher que les réserves utilisées dans la catégorie ouverte (objets inclus).
  const costs = only === 'basic' ? [] : only === 'weapons' ? weaponOpts
    : only === 'items' ? itemActOpts : only === 'spells' ? spellOpts : inRange;
  const _spellReses = new Set(costs.filter(o => !o.summonManaSource && (o.pmCost || o.basePm) > 0).map(o => o.costRes || 'pm'));
  const _resRows = [];
  if (srcChar) {
    if (_spellReses.has('pv'))    _resRows.push({ resId: 'pv',    icon: '❤️', label: 'PV',    color: '#e0556f', cur: Math.max(0, lS.displayHp ?? 0), max: lS.displayHpMax ?? 0 });
    if (_spellReses.has('garde')) _resRows.push({ resId: 'garde', icon: '🛡️', label: 'Garde', color: '#5fb0c8', cur: _charGardeCur(srcChar),        max: calcGardeMax(srcChar) });
    if (_spellReses.has('or'))    _resRows.push({ resId: 'or',    icon: '🪙', label: 'Or',    color: '#d9a441', cur: calcOr(srcChar),               max: 0 });
  }
  const _resPct = (r) => r.max > 0 ? Math.round(Math.min(r.cur, r.max) / r.max * 100) : 0;
  // Réserve courante par ressource → contrôle « coût > réserve » sur les cartes.
  const _resCurMap = { pm };
  _resRows.forEach(r => { _resCurMap[r.resId] = r.cur; });
  // Le raccourci et la liste doivent refuser exactement les mêmes actions.
  const unavailable = (o, res = spellCostRes({ costResource:o.costRes || 'pm' })) => {
    const current = _resCurMap[res.id];
    if (o.pmCost > 0 && !o.summonManaSource && current != null && o.pmCost > current) {
      return `${res.label} insuffisant${['PM', 'PV'].includes(res.label) ? 's' : ''} · ${current}/${o.pmCost}`;
    }
    if (o.consumable?.nom && o.consumable.required && srcChar) {
      const need = Math.max(1, parseInt(o.consumable.qty) || 1);
      const have = actionSupplies(srcChar.inventaire,o).have;
      if (have < need) return `${o.consumable.nom} manquant · ${have}/${need}`;
    }
    if (o.beastUsage) {
      const usage = _beastUsageState(src, o.id, o.beastUsage);
      if (usage.blocked) return usage.label;
    }
    return '';
  };
  const spellKeys = _spellKeys(src);
  const quick = exOpts.quickSlot;
  const fromSheet = exOpts.sheetSpell;
  if (quick || fromSheet || (exOpts.quickAttack && weaponOpts.length === 1)) {
    const choice = quick || fromSheet ? assignedSpell(options, fromSheet || spellKeys[quick - 1]) : weaponOpts[0];
    if (!choice) {
      const reason = quick && !spellKeys[quick - 1] ? `Maj + ${quick} : choisis un raccourci dans le détail d’un sort.`
        : _hasConditionEffect(src, 'cantCastSpells') ? 'Un état empêche ce personnage de lancer des sorts.'
          : 'Sort indisponible. Vérifie le sort et sa validation sur la fiche.';
      showNotif(reason, 'info');
      return;
    }
    if (choice._isDeckSpell === false && VS.session?.combat?.active && !STATE.isAdmin) {
      showNotif(`${choice.label} · Ce sort n’est pas préparé.`, 'info');
      return;
    }
    if (!inRange.includes(choice)) {
      showNotif(_targetIssue(src, tgt, choice) || 'Cible hors de portée.', 'info');
      return;
    }
    const reason = unavailable(choice);
    if (reason) { showNotif(reason, 'info'); return; }
    const idx = inRange.indexOf(choice);
    _atkOptsCache[cacheKey] = inRange;
    if (!noTgt) return _vttPickOpt(srcId, tgtId, idx);
    _actModalReturn = null;
    _closeDicePanel();
    _uncoverPlayfield();
    return _vttAimOpt(srcId, idx);
  }
  // Jauge unifiée (Mana + PV / Garde / Or) : label + valeur + coût « −X » + barre avec
  // FANTÔME, tous pilotés au survol par _vttAoptBindControls. Chaque jauge porte sa
  // ressource (data-aopt-res) et sa réserve (data-cur / data-max) → l'aperçu retrouve
  // la bonne barre à réduire selon la ressource du sort survolé.
  const _resGauge = (r) => `
    <div class="vtt-aopt-mana" data-aopt-res="${r.resId}" data-cur="${r.cur}" data-max="${r.max}" style="--rc:${r.color}">
      <div class="vtt-aopt-mana-top">
        <span style="color:${r.color}">${r.label}</span>
        <b style="color:${r.color}"><u class="vtt-aopt-mana-now">${r.cur}</u>${r.max > 0 ? `<i>/${r.max}</i>` : ''}<em class="vtt-aopt-mana-cost" hidden></em></b>
      </div>
      ${r.max > 0 ? `<div class="vtt-aopt-mana-track">
        <i class="vtt-aopt-mana-fill" style="width:${_resPct(r)}%${r.resId === 'pm' ? '' : `;background:${r.color}`}"></i>
        <u class="vtt-aopt-mana-ghost"></u>
      </div>` : ''}
    </div>`;
  const _allResRows = [
    ...(_spellReses.has('pm') && pm != null && pmMax != null && pmMax > 0 ? [{ resId: 'pm', icon: '✨', label: 'Mana', color: '#b47fff', cur: pm, max: pmMax }] : []),
    ..._resRows,
  ];
  const resGaugesHtml = _allResRows.map(_resGauge).join('');

  // Construire une map catId → opts (préserve l'ordre des sort_cats)
  const catMap = new Map();
  spellOpts.forEach(o => {
    const cId = o.catId && sortCats.some(cat => cat.id === o.catId) ? o.catId : '__none';
    if (!catMap.has(cId)) catMap.set(cId, []);
    catMap.get(cId).push(o);
  });
  // Ordre : catégories connues d'abord (dans l'ordre du joueur), puis __none
  const catOrder = [
    ...sortCats.filter(c => catMap.has(c.id)),
    ...(catMap.has('__none') ? [{ id: '__none', nom: null, couleur: '#6b7280' }] : []),
  ];

  const _optBtn = (o, i) => {
    const dist     = noTgt ? null : _tokenAttackDistance(src, tgt, o.portee);
    const canHit   = noTgt ? true : dist <= o.portee;
    const onCooldown = (o.cooldownRemaining || 0) > 0;
    const stack    = o._itemAction?.stackCount > 1 && o._itemAction?.consommable
                       ? `<span class="vtt-aopt-stack">×${o._itemAction.stackCount}</span>` : '';
    const desc     = (o.actionDescription || '').trim();
    const deckChip = o._isDeckSpell === false
      ? '<span class="vtt-aopt-source vtt-aopt-source--outdeck" title="Ce sort est connu mais n’est pas préparé">Hors Deck</span>'
      : '';

    // ── Coût : badge dédié à DROITE du titre (PM par défaut, sinon PV / Or) ──
    let pmBadge = '';
    const _res = spellCostRes({ costResource: o.costRes || 'pm' });
    const _setDelta = o.pmSetDelta || 0;
    const _setReduc = _setDelta < 0;
    const _setExtra = _setDelta
      ? `<span class="vtt-aopt-pm-set" title="Set d'armure : ${_setDelta > 0 ? '+' : '−'}${Math.abs(_setDelta)} ${_res.label} (coût brut ${o.pmRaw})">${_setDelta > 0 ? '⬆' : '🍃'} ${_setDelta > 0 ? '+' : '−'}${Math.abs(_setDelta)}</span>`
      : '';
    const _manaSource = o.summonManaSource ? ` · ${_esc(o.summonManaSource)}` : '';
    if (o.pmCost > 0) {
      pmBadge = `<span class="vtt-aopt-pm ${_setReduc?'vtt-aopt-pm--reduced':''}"${_manaSource ? ` title="Réserve utilisée : ${_esc(o.summonManaSource)}"` : ''}>${o.pmCost} ${_res.label}${_manaSource}${_setExtra}</span>`;
    } else if (o.pmCost === 0 && o.basePm > 0) {
      pmBadge = `<span class="vtt-aopt-pm vtt-aopt-pm--free" title="Sort suspendu déjà payé">Gratuit</span>`;
    } else if (o.basePm > 0) {
      pmBadge = `<span class="vtt-aopt-pm ${_setReduc?'vtt-aopt-pm--reduced':''}">${o.basePm} ${_res.label}${_setExtra}</span>`;
    }

    const cardKind = o._itemAction ? 'is-item'
      : o.sortIdx !== undefined ? 'is-spell'
      : o.isDeplacement ? 'is-move'
      : 'is-weapon';

    // Arme principale (1re) et secondaire (2e) : mises en avant en JAUNE pour rester
    // repérables d'un coup d'œil, comme dans l'ancienne modale.
    const isPrimaryWeapon   = cardKind === 'is-weapon' && weaponOpts[0] === o;
    const isSecondaryWeapon = cardKind === 'is-weapon' && weaponOpts[1] === o;
    const isMainWeapon      = isPrimaryWeapon || isSecondaryWeapon;

    const pills = _vttSpellPills(o, { includeTraits: cardKind !== 'is-weapon' });

    // ── Couleur d'accent + pastille d'élément (langage visuel des cartes de sort) ──
    // Armes principale/secondaire → accent AMBRE (jaune) pour les distinguer.
    const accentCol = isMainWeapon ? 'var(--amber)'
      : o.isHeal ? '#22c55e'
      : o.isEnchant ? (o.enchantElementColor || '#a78bfa')
      : o.isAffliction ? (o.afflictionElementColor || '#ef4444')
      : (o.isCaSort || o.isUtil) ? '#b47fff'
      : o.isMagicWeapon ? '#c084fc'
      : o.damageTypeColor ? o.damageTypeColor
      : (o.sortIdx !== undefined ? '#818cf8' : '#94a3b8');
    // Pastille d'élément (≈ noyau des cartes de sort) : seulement pour un VRAI
    // élément magique, pas le physique (sinon redondant avec l'icône de l'arme).
    const infusion = attackEnchantment(o, activeElement);
    const _favT = _optDisplayElement(o, src);
    const elemPastille = infusion
      ? `<span class="vtt-pick-infusion" title="Enchantement actif">${_esc(infusion.label)}</span>`
      : _favT
      ? `<span class="cs-spellcard-noyau" style="--c:${_favT.color||'#9ca3af'}" title="Élément favori : ${_esc(_favT.label)} (modifiable au lancement)">${_favT.icon||'★'}</span>`
      : o.isMagicWeapon
      ? `<span class="cs-spellcard-noyau" style="--c:#c084fc" title="Élément choisi au lancement">🔮</span>`
      : (o.damageTypeIcon && o.damageTypeId && o.damageTypeId !== 'physique'
          ? `<span class="cs-spellcard-noyau" style="--c:${o.damageTypeColor||'#9ca3af'}" title="Élément">${o.damageTypeIcon}</span>` : '');
    // Chip de type d'action (même style que la carte de sort de la fiche).
    const kind = actionKind(o);
    const actLabel = kind === 'bonus' ? 'Action bonus' : kind === 'reaction' ? 'Réaction' : 'Action';
    const actChip = `<span class="vtt-act-kind" data-kind="${kind}">${actLabel}</span>`;

    // Runes du sort (chips lecture seule) — comme sur la carte de la fiche perso.
    const runeChipsHtml = _vttSpellRuneChips(o, srcChar);

    const weaponTraitsHtml = cardKind === 'is-weapon' ? _vttWeaponTraitsHtml(o, src) : '';

    const _blockReason = unavailable(o, _res);
    const cardState = onCooldown ? 'is-cooldown' : _blockReason ? 'is-blocked' : noTgt ? 'is-aim' : canHit ? 'is-ready' : 'is-oor';
    const cardHint = onCooldown ? `Recharge : ${plural(o.cooldownRemaining, 'tour')}`
      : _blockReason || (!canHit && !o.targetSelf ? 'Hors portée' : '');

    const launchFn = noTgt ? '_vttAimOpt' : '_vttPickOpt';
    const launchArgs = noTgt ? `${srcId}|${i}` : `${srcId}|${tgtId}|${i}`;
    const buttonAttrs = `type="button" style="--type-col:${accentCol}" data-vtt-fn="${launchFn}" data-vtt-args="${launchArgs}" ${(onCooldown || _blockReason) ? 'disabled aria-disabled="true"' : ''}`;

    // La ligne décide de l’action, le chevron lit sa fiche sans jamais la lancer.
    const previewCost = o.pmCost > 0 && !o.summonManaSource ? o.pmCost : 0;
    const slot = isPrimaryWeapon ? 'Principale' : isSecondaryWeapon ? 'Secondaire' : '';
    const name = _esc(_norm(o.label || ''));
    const title = _esc(o.label || '');
    const item = o._itemAction;
    const label = item?.itemNom || o.label || 'Action';
    const effect = _actionImpact(o);
    const binding = o.sortIdx != null && !item && _spellKeysPath(src) && assignedSpell(options, spellKey(o)) === o ? spellKey(o) : '';
    const assigned = binding ? spellKeys.indexOf(binding) + 1 : 0;
    const deck = o._isDeckSpell === false ? ' data-deck-state="out" hidden' : '';
    const needs = o.consumable?.nom && o.consumable.required
      ? `<span class="vtt-pick-needs">${_esc(o.consumable.nom)} ×${Math.max(1, parseInt(o.consumable.qty) || 1)}</span>` : '';
    return `<div class="vtt-pick">
      <button ${buttonAttrs} class="vtt-aopt vtt-pick-action ${cardKind} ${cardState}" data-name="${name}"${deck} data-cost="${previewCost}" data-cost-res="${_res.id}" title="${title}">
        <span class="vtt-pick-head">
          ${binding ? `<kbd class="vtt-spell-key"${assigned ? '' : ' hidden'}>${assigned ? '⇧' + assigned : ''}</kbd>` : ''}
          <strong>${_esc(label)}</strong>${stack}${elemPastille}${deckChip}${pmBadge}
        </span>
        <span class="vtt-pick-line">
          ${actChip}<span>${_esc(actionRange(o))}</span>${effect}${needs}
        </span>
        ${cardHint ? `<span class="vtt-card-unavailable">${_esc(cardHint)}</span>` : ''}
      </button>
      <details>
        <summary aria-label="Détails : ${title}" title="Détails : ${title}">${_vttToolIcon('max')}</summary>
        <div class="vtt-pick-more">
          <b>${title}</b>${slot ? `<span>${slot}</span>` : ''}
          ${binding ? `<label class="vtt-assign-key"><span>Raccourci</span>
            <select data-src="${_esc(srcId)}" data-spell="${_esc(binding)}" aria-label="Raccourci de ${title}" data-vtt-fn="_vttSetSpellSlot" data-vtt-on="change" data-vtt-args="$this">
              ${_slotOptions(options, spellKeys, assigned)}
            </select></label>` : ''}
          ${pills.length ? `<div class="vtt-pick-tags">${pills.join('')}</div>` : ''}
          ${weaponTraitsHtml}${runeChipsHtml}
          ${desc ? `<p>${_esc(desc)}</p>` : ''}
        </div>
      </details>
    </div>`;
  };

  // Une section par catégorie. La recherche et les filtres ne recréent pas ses actions.
  let optsHtml = '';
  const tabs = []; // { id, icon, title, color, count }
  const _section = (tabId, icon, title, color, count, body) => `
    <div class="vtt-aopt-section" data-tab-id="${_esc(tabId)}">
      <div class="vtt-aopt-section-hd" style="--cat-col:${color}">
        <span class="vtt-aopt-section-icon">${icon}</span>
        <span class="vtt-aopt-section-title">${_esc(title)}</span>
        <span class="vtt-aopt-section-count">${count}</span>
      </div>
      <div class="vtt-aopt-section-body">${body}</div>
    </div>`;

  // Cible d'abord : conserver toutes les familles mais séparer les objets des
  // attaques. Les indices restent ceux du cache de résolution, même après filtre.
  const family = (id, title, opts) => {
    if (!opts.length || (only && only !== id)) return;
    const body = opts.map(o => _optBtn(o, inRange.indexOf(o))).join('');
    optsHtml += _section(id, '', title, 'var(--text-muted)', opts.length, body);
    tabs.push({ id, title, count:opts.length });
  };
  family('weapons', 'Attaques', weaponOpts);
  const spellTitle = src.beastId || src.summonKind ? 'Pouvoirs' : 'Sorts';

  // ── Sorts (groupés par catégorie ou non) ──
  if (spellOpts.length && (!only || only === 'spells')) {
    if (hasCats) {
      catOrder.forEach(cat => {
        const catOpts = catMap.get(cat.id) || [];
        if (!catOpts.length) return;
        const title = cat.nom || 'Autres sorts';
        const color = cat.couleur || '#818cf8';
        const tabId = `cat_${cat.id}`;
        const body  = catOpts.map(o => _optBtn(o, inRange.indexOf(o))).join('');
        const deckCount = catOpts.filter(o => o._isDeckSpell !== false).length;
        optsHtml += _section(tabId, '✨', title, color, deckCount, body);
        tabs.push({ id:tabId, icon:'✨', title, color, count:deckCount, allCount:catOpts.length });
      });
    } else {
      const body = spellOpts.map(o => _optBtn(o, inRange.indexOf(o))).join('');
      const deckCount = spellOpts.filter(o => o._isDeckSpell !== false).length;
      optsHtml += _section('spells', '✨', spellTitle, '#818cf8', deckCount, body);
      tabs.push({ id:'spells', icon:'✨', title:spellTitle, color:'#818cf8', count:deckCount, allCount:spellOpts.length });
    }
  }

  family('items', 'Objets', itemActOpts);

  // ── Section Actions de base (Courir / Esquiver / Se désengager / Aider) ──
  // Disponibles dès que tu contrôles le token source (pas seulement en combat
  // formel : un allié peut tomber à 0 PV hors tracker d'initiative).
  const inCombat = !!VS.session?.combat?.active;
  const couru    = (src.bonusMvt || 0) > 0;
  const canEditSrc = _canControlToken(src);
  let basicHtml = '';
  if (canEditSrc && (!only || only === 'basic')) {
    const basicCard = (name, description, fn, args) => `
      <button type="button" class="vtt-aopt is-basic" data-name="${_esc(_norm(name))}" data-vtt-fn="${fn}" data-vtt-args="${_esc(args)}">
        <span class="vtt-pick-head"><strong>${_esc(name)}</strong><span class="vtt-act-kind" data-kind="action">Action</span></span>
        <span class="vtt-pick-line">${_esc(description)}</span>
      </button>`;
    const basic = [];
    if (!tgt || selfTarget) {
      if (inCombat && !couru) basic.push(basicCard('Courir', `+${lS.displayMovement??6} cases ce tour`, '_vttCourirAndClose', srcId));
      basic.push(basicCard('Esquiver', 'Désavantage aux attaques contre toi', '_vttSelfActionClose', `${srcId}|dodge`));
      basic.push(basicCard('Se désengager', 'Pas d’attaque d’opportunité ce tour', '_vttSelfActionClose', `${srcId}|disengaged`));
    }
    if (tgt && tgt.id !== srcId && (lT?.displayHp ?? null) === 0) {
      basic.push(basicCard(`Aider — relever ${lT.displayName??tgt.name}`, 'Relève à 1 PV · retire ses états', '_vttAiderClose', `${srcId}|${tgt.id}`));
    }
    if (basic.length) {
      basicHtml = _section('basic', '', 'Manœuvres', '#fbbf24', basic.length, basic.join(''));
      tabs.push({ id:'basic', title:'Manœuvres', count:basic.length });
    }
  }


  if (!only && !tabs.length) {
    _hideActBar();
    _clearTargetRings();
    showNotif('Aucune action disponible sur cette cible. Choisis une autre cible ou une manœuvre.', 'info');
    return;
  }
  if (only && !tabs.length && !noTgt) {
    showNotif(only === 'weapons' ? 'Cette cible est hors de portée de ton attaque.' : 'Aucune action de cette catégorie pour cette cible.', 'info');
    return;
  }
  if (noTgt && only && !tabs.length) {
    _hideActBar();
    showNotif(only === 'items' ? 'Aucun objet utilisable sur cette scène.' : 'Aucune action disponible dans cette catégorie.', 'info');
    return;
  }
  const filters = actionFilters(tabs, {
    deckCount:deckSpellCount, spellCount:showSpellScope ? allSpellCount : 0, locked:inCombat && !STATE.isAdmin,
  });

  const _tokenFace = (token, live, role, tone = '') => {
    const name = live?.displayName ?? token?.name ?? 'Token';
    const img = live?.displayImage || token?.imageUrl || '';
    const initial = String(name || '?').trim().slice(0, 1).toUpperCase() || '?';
    return `<span class="vtt-aopt-actor ${tone}">
      <span class="vtt-aopt-actor-avatar theme-night">
        ${img ? `<img src="${_esc(img)}" alt="">` : `<b>${_esc(initial)}</b>`}
      </span>
      <span class="vtt-aopt-actor-copy">
        <small class="vtt-hud-title">${_esc(role)}</small>
        <strong title="${_esc(name)}">${_esc(name)}</strong>
      </span>
    </span>`;
  };
  const familyLabel = { items:'Objets', spells:spellTitle, weapons:'Attaques', basic:'Manœuvres' };
  const sourceFace = _tokenFace(src, lS, tgt ? 'Lanceur' : familyLabel[only] || 'Actions');
  const targetFace = tgt ? _tokenFace(tgt, lT, selfTarget ? 'Sur soi' : `Cible · ${plural(dist,'case')}`, 'vtt-aopt-actor--target') : '';
  const budget = inCombat ? [
    ['Action',src.attackedThisTurn], ['Bonus',src.bonusActionThisTurn], ['Réaction',src.reactionThisTurn],
  ].map(([label, used]) => `<span class="${used ? 'is-used' : ''}" title="${used ? 'Utilisée' : 'Disponible'}">${label}</span>`).join('') : '';

  document.getElementById('vtt-pocket')?.setAttribute('aria-expanded','false');
  if (_slideOpen && !_slidePinned) _vttSlideClose();
  _uncoverPlayfield();
  // Un changement de catégorie vide laisse la palette en place. Ne remplacer
  // ses indices qu’au moment où les boutons correspondants sont eux aussi remplacés.
  _atkOptsCache[cacheKey] = inRange;
  _actModalReturn = { srcId, tgtId, only };
  _closeDicePanel();
  const hud = _showActionHud(`<div class="vtt-aopt-modal vtt-aopt-hud" tabindex="-1">
    <header class="vtt-aopt-modal-hd">
      ${sourceFace}
      ${targetFace ? `<span aria-hidden="true" class="vtt-cast-arrow">→</span>${targetFace}` : ''}
      <button type="button" class="vtt-aopt-hud-toggle" title="Replier les actions" aria-label="Replier les actions" aria-expanded="true" data-vtt-fn="_vttToggleHudCollapse">${_vttToolIcon('max')}</button>
      <button type="button" class="vtt-aopt-hud-close" title="Fermer" aria-label="Fermer les actions" data-vtt-fn="_closeActionModal">✕</button>
    </header>
    ${budget || resGaugesHtml ? `<div class="vtt-cast-status">
      ${budget ? `<div class="vtt-action-budget" role="group" aria-label="Actions du tour">${budget}</div>` : ''}
      ${resGaugesHtml ? `<div class="vtt-cast-budget">${resGaugesHtml}</div>` : ''}
    </div>` : ''}
    ${filters}
    <div class="vtt-aopt-list cs-v3">${optsHtml}${basicHtml}
      <div class="vtt-aopt-empty" hidden>Aucune action ne correspond.</div>
    </div>
  </div>`);
  if (!hud) return;
  const root = hud.firstElementChild;
  const search = bindActionFilters(root, exOpts.filters);
  _vttAoptBindControls(root, search);
  _placeActionHud(hud, src, tgt);
  root.focus({preventScroll:true});
}

function _vttAoptBindControls(root, searchInput) {
  const gauges = Array.from(root.querySelectorAll('[data-aopt-res]'));

  const cards = () => Array.from(root.querySelectorAll('.vtt-aopt:not([hidden]):enabled'))
    .filter(card => !card.closest('.vtt-aopt-section[hidden]'));

  // Aperçu du coût sur la jauge de la ressource concernée : fantôme (segment rouge
  // ancré à droite) + lecture « −X » + reliquat sur la valeur. Toutes les autres
  // jauges sont remises à neutre. `resId` = ressource débitée (pm/pv/garde/or).
  const setGhost = (cost, resId) => {
    gauges.forEach(g => {
      const cur = +g.dataset.cur || 0;
      const max = +g.dataset.max || 0;
      const on = !!resId && g.dataset.aoptRes === resId && cost > 0;
      const ghost = g.querySelector('.vtt-aopt-mana-ghost');
      const costOut = g.querySelector('.vtt-aopt-mana-cost');
      const now = g.querySelector('.vtt-aopt-mana-now');
      if (ghost) {
        if (on && max > 0) {
          // Segment collé au bord DROIT du remplissage courant (valeur actuelle),
          // s'étendant vers la gauche de la quantité débitée. Ainsi il « ronge » la
          // barre depuis le niveau réel, pas depuis l'extrémité de la piste.
          const spend = Math.min(cur, cost);
          ghost.style.left = `${((cur - spend) / max) * 100}%`;
          ghost.style.width = `${(spend / max) * 100}%`;
        } else {
          ghost.style.width = '0';
        }
        ghost.classList.toggle('is-over', on && cost > cur);
      }
      if (costOut) {
        costOut.textContent = on ? `−${cost}` : '';
        costOut.hidden = !on;
        costOut.classList.toggle('is-over', on && cost > cur);
      }
      if (now) {
        now.textContent = on ? String(Math.max(0, cur - cost)) : g.dataset.cur;
        now.classList.toggle('is-preview', on);
      }
    });
  };

  const preview = card => setGhost(Number(card?.dataset.cost) || 0, card?.dataset.costRes);
  const cardOf = el => el instanceof Element && root.contains(el) ? el.closest('.vtt-aopt') : null;
  // Survol, tabulation et flèches partagent le même aperçu. Aucun écouteur global.
  root.addEventListener('mouseover', e => {
    const card = cardOf(e.target);
    if (card && !card.contains(e.relatedTarget)) preview(card);
  });
  root.addEventListener('mouseout', e => {
    const card = cardOf(e.target);
    if (card && !card.contains(e.relatedTarget)) preview(cardOf(document.activeElement));
  });
  root.addEventListener('focusin', e => preview(cardOf(e.target)));
  root.addEventListener('focusout', e => preview(cardOf(e.relatedTarget)));
  root.addEventListener('keydown', e => {
    if (e.target.matches('select')) return;
    if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    const typing = isTypingTarget(e.target);
    if (e.key === '/' && !typing && searchInput) {
      e.preventDefault(); e.stopPropagation(); searchInput.focus(); return;
    }
    const down = e.key === 'ArrowDown', up = e.key === 'ArrowUp';
    if (typing && !(down || up || e.key === 'Enter')) return;
    const index = !typing && /^[1-9]$/.test(e.key) ? Number(e.key) - 1 : -1;
    // Entrée native sur le bouton choisi : ne jamais relancer son clic.
    if (!down && !up && index < 0 && !(typing && e.key === 'Enter')) return;
    e.preventDefault(); e.stopPropagation();
    const list = cards();
    const current = list.indexOf(e.target);
    const next = index >= 0 ? index : up ? Math.max(0,current - 1) : Math.min(list.length - 1, current + 1);
    list[next]?.focus({ preventScroll:true });
    list[next]?.scrollIntoView({ block:'nearest' });
  });
}

// Les mêmes modes que dans le lanceur. Le résultat tient aussi compte des états.
function _vttAttackModeControlsHtml() {
  const button = (mode, label) =>
    `<button type="button" id="atk-mode-${mode}" class="vtt-atk-mode-btn${mode === 'normal' ? ' is-active' : ''}" data-m="${mode}" data-vtt-fn="_vttSetMode" data-vtt-args="${mode}" aria-pressed="${mode === 'normal'}">${label}</button>`;
  return `<span class="vtt-atk-mode" role="group" aria-label="Mode de lancer">${button('dis', 'Désavantage')}${button('normal', 'Normal')}${button('adv', 'Avantage')}</span>`;
}

function _syncAttackModePreview() {
  const preview = document.querySelector('.vtt-atk-confirm [data-effective-mode]');
  if (!preview || !_atkCtx) return false;
  const asked = document.getElementById('atk-mode').value;
  const { mode, hasAdv, hasDis, contact, cancelled } = _vttActionMode(_atkCtx, asked);
  const automatic = document.getElementById('atk-mode-normal');
  const label = hasAdv || hasDis ? 'Auto' : 'Normal';
  if (automatic.textContent !== label) automatic.textContent = label;
  const title = { normal: 'Jet normal · 1d20', adv: 'Avantage · meilleur de 2d20', dis: 'Désavantage · plus bas de 2d20' };
  const charge = _atkCtx.opt.charge && document.querySelector('.vtt-atk-charge strong')?.textContent;
  const reason = cancelled ? 'Avantage et désavantage s’annulent'
    : asked === mode ? '' : contact ? 'Ennemi au contact' : charge || 'Effet actif';
  const value = reason ? `${title[mode]} · ${reason}` : title[mode];
  const changed = preview.dataset.effectiveMode !== mode;
  if (preview.textContent !== value) preview.textContent = value;
  if (changed) preview.dataset.effectiveMode = mode;
  return changed;
}

function _syncLiveResolution() {
  syncDiceActor(_canControlToken);
  if (!_atkCtx) return;
  if (_resolutionIssue(_atkCtx)) { _syncResolutionCost(); return; }
  // Ne pas reconstruire les champs du MJ pendant la saisie si le nombre
  // de dés n'a pas changé (par exemple quand un allié se déplace).
  if (_syncAttackModePreview() && _atkCtx.simulation.enabled) _vttRenderActionSimulationFields();
  else _refreshResolution();
}
// Aperçu d'interaction élémentaire (immunité/résistance/faiblesse) — recalculable
// quand on change l'élément directement dans la modale d'attaque.
function _atkInteractionHtml(opt) {
  if (!opt || opt.isCaSort || opt.isUtil || opt.isHeal || !opt.damageTypeId) return '';
  const tids = (_atkCtx?.allTargets?.length ? _atkCtx.allTargets : (_atkCtx?.tgtId ? [_atkCtx.tgtId] : []));
  const buckets = {};
  for (const tid of tids) {
    const td = VS.tokens[tid]?.data;
    if (!td) continue;
    // Profil de la cible : créature (bestiaire) OU personnage (via son équipement).
    let prof = null;
    if (td.type === 'enemy' && td.beastId) prof = VS.bestiary[td.beastId];
    else if (td.characterId) prof = getCharFullDamageProfile(STATE.characters.find(x => x.id === td.characterId));
    if (!prof) continue;
    const inter = previewDamageInteraction(opt.damageTypeId, prof);
    if (inter) buckets[inter] = (buckets[inter] || 0) + 1;
  }
  const entries = Object.entries(buckets);
  if (!entries.length) return '';
  const isMulti = tids.length > 1;
  // Puces d'interaction (couleur = type d'interaction, pilotée par les données —
  // pas une couleur inventée) intégrées à la bande de notes.
  return entries.map(([label, n]) => {
    const meta = DAMAGE_INTERACTIONS[label] || { icon: 'ℹ️', color: 'var(--text-muted)', short: '' };
    return `<span class="vtt-atk-note" style="color:${meta.color};border-color:color-mix(in srgb,${meta.color} 45%,transparent);background:color-mix(in srgb,${meta.color} 12%,transparent)">🎯 ${meta.icon} ${_esc(label)}${isMulti ? ` ×${n}` : ''}${meta.short ? ` · ${meta.short}` : ''}</span>`;
  }).join('');
}

// « Dégâts sur un raté » (½ / complets) : la résolution commune tient compte de
// l'arme, du sort ET du type élémentaire. Les attaques du bestiaire suivent donc
// les mêmes règles que celles des personnages.
function _effectiveMissEffect(opt) {
  return getAttackMissEffect(opt, VS.damageTypes);
}

// Note « ½ / dégâts complets même en cas d'échec » selon la règle configurée.
function _atkMissNoteHtml(opt) {
  const me = _effectiveMissEffect(opt);
  if (me === 'full') {
    return `<span class="vtt-atk-note weak">✦ Échec : dégâts complets · échec critique : 0</span>`;
  }
  if (me === 'half' || opt?.pmCost > 0) {
    return `<span class="vtt-atk-note free">◐ Échec : ½ dégâts · échec critique : 0${me !== 'half' && opt?.pmCost > 0 ? ' · mana consommé' : ''}</span>`;
  }
  return '';
}

// Élément favori (fiche perso `favoriteElement`) : mis par défaut au lancement.
// Invocation → favori de l'invocateur.
function _favCharOf(token) {
  return token?.summonOwnerCharId ? VS.characters[token.summonOwnerCharId] : _characterForToken(token);
}
function _favoriteElementOf(token) { return _favCharOf(token)?.favoriteElement || null; }

function _attackElementOf(token) {
  return activeEnchantment(token, effectRound(VS.session?.combat), VS.damageTypes, CONDITION_BY_ID);
}

// Élément affiché sur la carte d'action : le favori s'il fait partie des choix.
function _optDisplayElement(o, token) {
  const fav = _favoriteElementOf(token);
  const choices = (Array.isArray(o.spellElementChoices) && o.spellElementChoices.length > 1)
    ? o.spellElementChoices : (o.isMagicWeapon ? (o.charElements || []) : []);
  return fav && choices.includes(fav) ? getDamageTypeById(VS.damageTypes, fav) : null;
}

function _setOptElement(opt, elemId) {
  const t = getDamageTypeById(VS.damageTypes, elemId);
  opt.damageTypeId    = elemId;
  opt.typeRules       = getDamageTypeRules(VS.damageTypes, elemId);
  opt.damageTypeIcon  = t?.icon || '';
  opt.damageTypeColor = t?.color || '';
  return t;
}

// Badge « élément utilisé » de l'en-tête + bouton favori : état courant.
function _atkElemBadgeHtml(opt) {
  const t = opt.damageTypeId ? getDamageTypeById(VS.damageTypes, opt.damageTypeId) : null;
  if (!t || t.id === 'physique') return '';
  const source = opt.enchantedElement ? 'Enchantement · ' : '';
  return `<span class="vtt-atk-elembadge" style="--ec:${_esc(t.color || '#9ca3af')}" title="Élément utilisé">${_esc(t.icon || '')} ${source}${_esc(t.label)}</span>`;
}
function _atkRefreshElemUi(opt, favId) {
  document.querySelectorAll('.vtt-atk-elem').forEach(b => {
    const on = b.dataset.vttArgs === opt.damageTypeId;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', String(on));
    b.classList.toggle('is-fav', b.dataset.vttArgs === favId);
  });
  const badge = document.getElementById('atk-elem-badge');
  if (badge) badge.innerHTML = _atkElemBadgeHtml(opt);
  const favBtn = document.getElementById('atk-elem-fav');
  if (favBtn) {
    const isFav = !!favId && favId === opt.damageTypeId;
    favBtn.classList.toggle('is-on', isFav);
    favBtn.textContent = isFav ? '★ Favori' : '☆ Favori';
    favBtn.title = isFav ? 'Retirer cet élément des favoris' : 'Mettre cet élément par défaut pour mes actions';
  }
}

// Définit (ou retire) l'élément actif comme favori du perso lanceur.
async function _vttAtkToggleFavElement() {
  const ctx = _atkCtx; if (!ctx?.opt || ctx.opt.enchantedElement) return;
  const c = _favCharOf(VS.tokens[ctx.srcId]?.data);
  if (!c?.id) { showNotif('Aucune fiche liée à ce token', 'error'); return; }
  const cur = ctx.opt.damageTypeId;
  const prev = c.favoriteElement || null;
  const next = prev === cur ? null : cur;
  c.favoriteElement = next;
  _atkRefreshElemUi(ctx.opt, next);
  try {
    await updateDoc(_chrRef(c.id), { favoriteElement: next });
    const t = next ? getDamageTypeById(VS.damageTypes, next) : null;
    showNotif(t ? `★ ${t.icon || ''} ${t.label} : élément par défaut` : 'Élément favori retiré', 'success');
  } catch (err) {
    c.favoriteElement = prev;
    _atkRefreshElemUi(ctx.opt, prev);
    console.error('[VTT] Élément favori refusé', err);
    showNotif('Impossible d’enregistrer le favori', 'error');
  }
}

// Change l'élément d'un sort multi-noyau DIRECTEMENT dans la modale d'attaque
// (plus de modale séparée). Met à jour le contexte du jet + l'affichage en place.
function _vttAtkSetElement(elemId) {
  const ctx = _atkCtx; if (!ctx?.opt || ctx.opt.enchantedElement) return;
  const t = _setOptElement(ctx.opt, elemId);
  _atkRefreshElemUi(ctx.opt, _favoriteElementOf(VS.tokens[ctx.srcId]?.data));
  const ic = document.getElementById('atk-dmgtype-ic');
  if (ic) { ic.textContent = t?.icon || ''; ic.style.color = t?.color || '#9ca3af'; }
  const inter = document.getElementById('atk-interaction');
  if (inter) inter.innerHTML = _atkInteractionHtml(ctx.opt);
  const miss = document.getElementById('atk-miss-note');
  if (miss) miss.innerHTML = _atkMissNoteHtml(ctx.opt);
  // Une technique élémentaire dépend du type actuellement choisi. On conserve
  // une technique d'arme, mais on retire proprement celle de l'ancien élément.
  const choices = _vttAttackTechniques(ctx.opt);
  if (ctx.damageTechnique && !choices.some(choice => choice._choiceId === ctx.damageTechnique._choiceId)) {
    ctx.damageTechnique = null;
  }
  const techniqueSlot = document.getElementById('atk-techniques-slot');
  if (techniqueSlot) techniqueSlot.innerHTML = _vttWeaponTechniquesHtml(ctx.opt);
  _vttRenderActionSimulationFields();
}

function _weaponTechniqueEffectParts(technique) {
  if (!technique) return [];
  const parts = [];
  const triggers = { hit: 'sur touche', miss: 'sur échec', crit: 'sur critique', always: 'toujours' };
  parts.push(triggers[technique.trigger] || 'sur touche');
  if (technique.allowWithAbilities !== false) parts.push('sorts/compétences autorisés');
  if (technique.trigger === 'hit') {
    const missLabels = {
      none: 'aucun effet sur échec',
      half: 'effets + ½ dégâts sur échec',
      full: 'effets complets sur échec',
    };
    parts.push(missLabels[technique.missEffectMode] || missLabels.none);
  }
  if (technique.defenseBonus > 0) parts.push(`CA cible +${technique.defenseBonus}`);
  if (technique.attackModifier) parts.push(`${technique.attackModifier > 0 ? '+' : ''}${technique.attackModifier} au toucher`);
  if (technique.extraWeaponDice > 0) parts.push(`+${plural(technique.extraWeaponDice, 'dé')} d'arme`);
  if (technique.extraDamageFormula) parts.push(`+${technique.extraDamageFormula}`);
  if (technique.addWeaponModifier) parts.push('+ mod. de l’arme');
  if (technique.extraDamageFlat > 0) parts.push(`+${technique.extraDamageFlat} dégâts`);
  if (technique.damageTypeId) parts.push(`type ${getDamageTypeById(VS.damageTypes, technique.damageTypeId)?.label || technique.damageTypeId}`);
  if (technique.criticalMode === 'double') parts.push('bonus ×2 sur critique');
  if (technique.scalingMode !== 'none' && technique.scalingFormula) parts.push(`progression ${technique.scalingFormula} / ${technique.scalingEvery}`);
  if (technique.blastRadius > 0) {
    const shapes = { square: 'carré', circle: 'cercle', line: 'ligne', cone: 'cône' };
    parts.push(`${shapes[technique.areaShape] || 'zone'} · rayon ${technique.blastRadius}`);
  }
  if (technique.conditionId) parts.push(`état ${CONDITION_BY_ID[technique.conditionId]?.label || technique.conditionId}`);
  if (technique.forcedMovement !== 'none' && technique.forcedMovementDistance > 0) parts.push(`${technique.forcedMovement === 'pull' ? 'attire' : 'pousse'} ${technique.forcedMovementDistance}c`);
  if (technique.resourceType !== 'none' && technique.resourceCost > 0) parts.push(`${technique.resourceCost} ${_RES_LABEL[technique.resourceType] || technique.resourceType}`);
  if (technique.maxUses > 0 && technique.usageScope !== 'none') parts.push(`${technique.maxUses}/${technique.usageScope === 'combat' ? 'combat' : 'session'}`);
  if (technique.cooldownRounds > 0) parts.push(`recharge ${technique.cooldownRounds}t`);
  if (technique.requiresAdvantage) parts.push('avec l’avantage seulement');
  if (technique.critRangeBonus > 0) parts.push(`critique sur ${20 - technique.critRangeBonus}–20`);
  if (technique.armorIgnorePct > 0) parts.push(`ignore ${technique.armorIgnorePct}% de la CA`);
  if (technique.damageMalusFlat > 0) parts.push(`−${technique.damageMalusFlat} dégâts`);
  if (technique.missSelfCaMalus > 0) parts.push(`raté : CA −${technique.missSelfCaMalus} (1 round)`);
  if (technique.missSelfConditionId) parts.push(`raté : ${CONDITION_BY_ID[technique.missSelfConditionId]?.label || technique.missSelfConditionId} (1 round)`);
  if (technique.onHitEffect) parts.push(technique.onHitEffect);
  return parts;
}

function _vttTechniqueKey(technique) {
  return String(technique?._choiceId || `${technique?._source || 'weapon'}:${technique?.id || 'technique'}`)
    .replace(/[^a-z0-9:_-]/gi, '_');
}

function _vttTechniqueEligibilityMode(src, tgt, opt, requestedMode = 'normal') {
  if (!src) return 'normal';
  const cond = _conditionsAttackMods(src, tgt, opt);
  const style = _combatStyleContext(src, tgt, opt).modifiers;
  // Le bouton « Avantage » ne suffit pas à rendre Coup sournois disponible :
  // l'ouverture doit venir du lanceur, de la cible ou d'un style automatique.
  // Un désavantage réel ou explicitement choisi annule cette ouverture.
  return techniqueEligibilityMode({
    hasAdvantage: cond.hasAdv || style.hasAdv,
    hasDisadvantage: cond.hasDis || style.hasDis,
    requestedMode,
  });
}

function _vttTechniqueAvailability(technique, src, tgt = null, opt = {}, requestedMode = null) {
  if (!technique || !src) return { available: true, remaining: null, cooldown: 0 };
  const key = _vttTechniqueKey(technique);
  const round = effectRound(VS.session?.combat);
  const readyRound = parseInt(src.techniqueCooldowns?.[key], 10) || 0;
  const cooldown = VS.session?.combat?.active ? Math.max(0, readyRound - round) : 0;
  let remaining = null;
  if (technique.maxUses > 0 && technique.usageScope === 'combat' && VS.session?.combat?.active) {
    const sameCombat = src.techniqueCombatKey === VS.session?.combat?.techniqueCombatKey;
    const used = sameCombat ? (parseInt(src.techniqueCombatUses?.[key], 10) || 0) : 0;
    remaining = Math.max(0, technique.maxUses - used);
  } else if (technique.maxUses > 0 && technique.usageScope === 'session') {
    const sessionKey = VS.session?.techniqueSessionKey || 'legacy';
    const sameSession = src.techniqueSessionKey === sessionKey;
    const used = sameSession ? (parseInt(src.techniqueSessionUses?.[key], 10) || 0) : 0;
    remaining = Math.max(0, technique.maxUses - used);
  }
  const resolvedRequestedMode = requestedMode || document.getElementById('atk-mode')?.value || 'normal';
  const advantageMissing = !techniqueActiveForMode(
    technique,
    _vttTechniqueEligibilityMode(src, tgt, opt, resolvedRequestedMode),
  );
  return {
    available: !advantageMissing && cooldown <= 0 && (remaining == null || remaining > 0),
    remaining,
    cooldown,
    advantageMissing,
  };
}

function _vttAttackTechniques(opt) {
  const ability = opt?.sortIdx !== undefined || !!opt?._itemAction || !!opt?._npcAction || !!opt?._summonAction;
  const weapon = (Array.isArray(opt?.weaponTechniques) ? opt.weaponTechniques : [])
    .filter(technique => technique?.label && techniqueAllowedForAction(technique, { ability }))
    .map(technique => ({ ...technique, _source: 'weapon', _choiceId: `weapon:${technique.id}` }));
  const damageType = getDamageTypeById(VS.damageTypes, opt?.damageTypeId);
  const elemental = (Array.isArray(damageType?.techniques) ? damageType.techniques : [])
    .filter(technique => technique?.label && techniqueAllowedForAction(technique, { ability }))
    .map(technique => ({
      ...technique,
      _source: 'damage-type',
      _sourceLabel: damageType.label || opt?.damageTypeId || 'Élément',
      _choiceId: `damage:${damageType.id}:${technique.id}`,
    }));
  const choices = [...weapon, ...elemental];
  return opt?.enchantedElement
    ? choices.map(t => ({ ...t, damageTypeId: opt.enchantedElement })) : choices;
}

function _vttWeaponTechniquesHtml(opt) {
  const techniques = _vttAttackTechniques(opt);
  if (!techniques.length) return '';
  const renderGroup = (sourceKey, label) => {
    const group = techniques.filter(technique => technique._source === sourceKey);
    if (!group.length) return '';
    const selected = sourceKey === 'weapon' ? _atkCtx?.weaponTechnique : _atkCtx?.damageTechnique;
    const descriptions = [];
    const choices = group.map(t => {
      const detail = [t.description, ..._weaponTechniqueEffectParts(t)].filter(Boolean).join(' · ');
      descriptions.push(`<dt>${_esc(t.label)}</dt><dd>${_esc(detail)}</dd>`);
      const active = selected?._choiceId === t._choiceId;
      const availability = _vttTechniqueAvailability(
        t, VS.tokens[_atkCtx?.srcId]?.data, VS.tokens[_atkCtx?.tgtId]?.data, opt,
      );
      const remaining = availability.remaining;
      const cost = t.resourceType && t.resourceType !== 'none' && t.resourceCost > 0
        ? `${t.resourceCost} ${_RES_LABEL[t.resourceType] || t.resourceType}` : '';
      const state = availability.cooldown > 0 ? `Recharge · ${plural(availability.cooldown,'tour')}`
        : remaining === 0 ? 'Épuisée' : availability.advantageMissing ? 'Avantage requis'
        : [cost,remaining == null ? '' : `${remaining}/${t.maxUses}`].filter(Boolean).join(' · ');
      return `<button type="button" class="vtt-atk-technique-choice" data-technique-id="${_esc(t._choiceId)}"
        data-vtt-fn="_vttSetWeaponTechnique" data-vtt-args="${sourceKey}|${_esc(t._choiceId)}" aria-pressed="${active}"
        ${availability.available ? '' : 'disabled'} title="${_esc(detail)}">
        <span>${_esc(t.label)}</span>${state ? `<small>${_esc(state)}</small>` : ''}
      </button>`;
    });
    return `<section class="vtt-atk-techniques" data-technique-source="${sourceKey}" role="group" aria-label="${_esc(label)}">
      <strong>${_esc(label)}</strong>
      <div>${choices.join('')}</div>
      <details><summary>Effets</summary><dl>${descriptions.join('')}</dl></details>
    </section>`;
  };
  return renderGroup('weapon','Technique d’arme') + renderGroup('damage-type','Technique élémentaire');
}

function _vttSetWeaponTechnique(sourceKey, techniqueId) {
  const ctx = _atkCtx;
  if (!ctx?.opt) return;
  const source = sourceKey === 'damage-type' ? 'damage-type' : 'weapon';
  const stateKey = source === 'damage-type' ? 'damageTechnique' : 'weaponTechnique';
  const id = String(techniqueId || '');
  const clicked = _vttAttackTechniques(ctx.opt)
    .find(technique => technique._source === source && technique._choiceId === id) || null;
  const availability = clicked ? _vttTechniqueAvailability(
    clicked,
    VS.tokens[ctx.srcId]?.data,
    VS.tokens[ctx.tgtId]?.data,
    ctx.opt,
  ) : null;
  if (clicked && !availability.available) {
    showNotif(availability.advantageMissing
      ? 'Coup sournois nécessite un avantage réel du lanceur ou contre la cible.'
      : 'Cette technique n’est pas encore disponible.', 'warning');
    return;
  }
  ctx[stateKey] = clicked && ctx[stateKey]?._choiceId !== clicked._choiceId ? clicked : null;
  const section = document.querySelector(`.vtt-atk-techniques[data-technique-source="${source}"]`);
  section?.querySelectorAll('.vtt-atk-technique-choice').forEach(btn => {
    const active = btn.dataset.techniqueId === ctx[stateKey]?._choiceId;
    btn.setAttribute('aria-pressed', String(active));
  });
  _vttRenderActionSimulationFields();
}

function _vttTechniqueSplashTargets(technique, originIds, srcId) {
  if (!technique || (parseInt(technique.blastRadius, 10) || 0) <= 0) return [];
  const src = VS.tokens[srcId]?.data;
  const origins = (originIds || []).map(id => VS.tokens[id]?.data).filter(Boolean);
  if (!src || !origins.length) return [];
  const excluded = new Set(originIds || []);
  if (!technique.includeCaster) excluded.add(srcId);
  const srcDims = _tokenDims(src);
  const sourceRect = { col: src.col, row: src.row, width: srcDims.w, height: srcDims.h };
  const srcEnemy = src.type === 'enemy';
  return Object.entries(VS.tokens)
    .filter(([id, entry]) => {
      const candidate = entry?.data;
      if (!candidate || excluded.has(id) || candidate.pageId !== VS.activePage?.id) return false;
      if (!candidate.visible && !STATE.isAdmin) return false;
      const candidateEnemy = candidate.type === 'enemy';
      if (technique.areaTargets === 'enemies' && candidateEnemy === srcEnemy) return false;
      if (technique.areaTargets === 'allies' && candidateEnemy !== srcEnemy) return false;
      const candidateDims = _tokenDims(candidate);
      const candidateRect = { col: candidate.col, row: candidate.row, width: candidateDims.w, height: candidateDims.h };
      return origins.some(aim => {
        const aimDims = _tokenDims(aim);
        const aimRect = { col: aim.col, row: aim.row, width: aimDims.w, height: aimDims.h };
        const originRect = technique.areaOrigin === 'caster' ? sourceRect : aimRect;
        return techniqueAreaIntersects({ origin: originRect, candidate: candidateRect, source: sourceRect, aim: aimRect }, technique);
      });
    })
    .map(([id]) => id);
}

function _vttPickOpt(srcId, tgtId, idx, zone = null) {
  let opt = _atkOptsCache[`${srcId}__${tgtId}`]?.[+idx];
  if (!opt) return;
  if ((opt.cooldownRemaining || 0) > 0) {
    showNotif(`Sort en recharge (${plural(opt.cooldownRemaining, 'tour')}).`, 'warning');
    return;
  }
  _hideActBar();
  if (document.getElementById('modal-overlay')?.classList.contains('show')) closeModalDirect();

  // Auto-cible le lanceur si l'action est marquée "sur soi" (potions, buffs perso, etc.)
  // → la cible cliquée à l'origine est ignorée, l'effet s'applique au lanceur.
  if (opt.targetSelf && !zone) tgtId = srcId;

  // NB : le choix de l'élément (sort multi-noyau OU arme magique) est désormais
  // INTÉGRÉ à la modale d'attaque (sélecteur en haut), plus de modale séparée.
  // On laisse donc tomber jusqu'à la modale finale (élément par défaut résolu là).

  // Sort Lumière : posé sur une case ou sur un token à portée.
  if (opt.isLight && !_mtPending) {
    _startLightPlacement(srcId, opt);
    return;
  }

  // Sort de déplacement (rune Amplification mode Déplacement) : soi / pousse / attire.
  if (opt.mods?.deplacement && opt.sortIdx !== undefined && !_mtPending) {
    const d = opt.mods.deplacement;
    if (d.mode === 'self') _startSelfMove(srcId, opt, d.cells, !!d.swap);
    else return _vttCastPushPull(srcId, tgtId, opt, d);
    return;
  }

  // Sort à zone AoE : entrer en mode placement (sauf si on revient d'une validation)
  if ((opt.zoneW > 0 || opt.zoneH > 0) && !_mtPending) {
    _startZonePlacement(srcId, tgtId, opt, +idx);
    return;
  }

  // Sort multi-cibles : entrer en mode de sélection (sauf si on revient d'une validation)
  if ((opt.nbCibles || 1) > 1 && !_mtPending) {
    _startMultiTarget(srcId, tgtId, opt);
    return;
  }

  const src=VS.tokens[srcId]?.data, tgt=VS.tokens[tgtId]?.data;
  if (!src||!tgt) return;
  const lS=_live(src), lT=_live(tgt);
  const srcChar = _characterForToken(src);   // pour les chips de runes (cohérence carte ↔ modale)
  // Si on arrive d'une validation multi-cibles, stocker les cibles dans le contexte
  const allTargets = _mtPending && _mtPending.length > 0 ? [..._mtPending] : null;
  _mtPending = null;

  // Élément par défaut (choisi DANS cette modale) : l'élément FAVORI du perso s'il
  // est proposé ; sinon arme magique → 1er élément accessible (ou physique), sort
  // multi-noyau → noyau primaire. Une seule fois (Retour conserve le choix).
  const infusion = attackEnchantment(opt, _attackElementOf(src));
  if (infusion) {
    // Une copie pour cette résolution uniquement : on conserve le type natif
    // et les choix du joueur dans les raccourcis et les options de ciblage.
    opt = { ...opt, enchantedElement:infusion.id, isMagicWeapon:true };
    _setOptElement(opt, infusion.id);
  } else if (!opt._elemDefaultReady) {
    const fav = _favoriteElementOf(src);
    if (Array.isArray(opt.spellElementChoices) && opt.spellElementChoices.length > 1) {
      if (fav && opt.spellElementChoices.includes(fav)) _setOptElement(opt, fav);
    } else if (opt.isMagicWeapon) {
      const avail = (opt.charElements || []).map(id => getDamageTypeById(VS.damageTypes, id)).filter(Boolean);
      const def = avail.find(t => t.id === fav) || avail[0] || getDamageTypeById(VS.damageTypes, 'physique');
      if (def) _setOptElement(opt, def.id);
    }
    opt._elemDefaultReady = true;
  }

  // Sceau runique signature : capturé ici (le sort est en main) pour être joué à
  // la résolution. Couleur = élément, géométrie = runes, forme = catégorie.
  const _sigil = _buildCastSigil(src, opt);

  const dist    = _tokenAttackDistance(src, tgt);
  // L'état du dé simulé appartient à cette ouverture de modale uniquement. Il ne
  // doit jamais rester accroché à l'option mise en cache pour une action suivante.
  delete opt._simulatedAction;
  _atkCtx = {
    srcId, tgtId, opt, lS, lT, allTargets, zone, sigil: _sigil,
    actorKeys: new Map([srcId, ...(allTargets || [tgtId])].map(id =>
      [id, rollActorKey(VS.tokens[id]?.data, VS.characters)])),
    weaponTechnique: null, damageTechnique: null,
    simulation: { enabled: false, values: {} },
  };
  const isCastOnly = opt.isCaSort || opt.isUtil;
  const needsNatural = !opt.autoHit && (!isCastOnly || castNeedsRoll(opt));
  const effectDice = _parseDice(opt.rawDice || opt.dice);
  const sn = n => n > 0 ? `+${n}` : String(n);
  const _mkCell = (value, parts = []) => `<div class="vtt-resolution-value">${value}</div>
    ${parts.length ? `<small>${parts.map(_esc).join(' · ')}</small>` : ''}`;
  const expression = (kind, parts) => `<div class="vtt-resolution-readout">
    <output data-expression="${kind}" aria-live="polite"></output>
    <small data-outcome="${kind}"></small>
  </div>${parts.length ? `<small class="vtt-resolution-source">${parts.map(_esc).join(' · ')}</small>` : ''}`;
  const parts = [];
  if (opt.toucherMod) parts.push(`${opt.toucherStatLabel || 'Base'} ${sn(opt.toucherMod)}`);
  if (opt.toucherSetBonus) parts.push(`${opt.toucherSetBonusLabel || 'Set'} ${sn(opt.toucherSetBonus)}`);
  const baseTouch = opt.toucher == null || opt.isHeal ? 0
    : opt.toucher - (opt.toucherMod || 0) - (opt.toucherSetBonus || 0);
  if (baseTouch) parts.push(`Base ${sn(baseTouch)}`);
  if (!opt.isHeal && _touchBuffOf(src)) parts.push(`Enchantement ${sn(_touchBuffOf(src))}`);
  const toucherFormula = expression('hit', parts);
  const effectParts = [];
  if (opt.formulaFixedBonus) effectParts.push(`Formule ${sn(opt.formulaFixedBonus)}`);
  if (opt.dmgStatMod) effectParts.push(`${opt.dmgStatLabel || 'Base'} ${sn(opt.dmgStatMod)}`);
  if (opt.maitriseBonus) effectParts.push(`Maîtrise ${sn(opt.maitriseBonus)}`);
  if (opt.dmgSetBonus) effectParts.push(`${opt.dmgSetBonusLabel || 'Set'} ${sn(opt.dmgSetBonus)}`);
  const degatsFormula = opt.noDamage ? _mkCell('Sans dégâts', ['Effets à l’impact seulement'])
    : isCastOnly ? _mkCell(_esc(_effectDisplay(opt, opt.dice) || 'Activation'))
    : expression('effect', effectParts);
  const btnLabel = opt.isMana ? 'Régénérer' : opt.isHeal ? 'Soigner' : isCastOnly ? 'Activer' : 'Lancer le jet';
  // Réglages immédiatement accessibles ; les valeurs sont relues à la validation.
  const _bonusInput = (id, label, title, min = -99, max = 99) => `
    <div class="vtt-atk-fld" title="${_esc(title)}">
      <label for="${id}">${_esc(label)}</label>
      <span class="vtt-atk-step">
        <button type="button" data-vtt-fn="_vttAtkBonusStep" data-vtt-args="${id}|-1" aria-label="Retirer 1 · ${_esc(label)}">−</button>
        <input type="number" id="${id}" inputmode="numeric" value="0" min="${min}" max="${max}" step="1" autocomplete="off">
        <button type="button" data-vtt-fn="_vttAtkBonusStep" data-vtt-args="${id}|1" aria-label="Ajouter 1 · ${_esc(label)}">+</button>
      </span>
    </div>`;
  const _atkRow = ({ label, formulaHtml, hint = '', kind = 'other', fields = '' }) => `
    <section class="vtt-resolution-column" data-atk-row="${kind}">
      <header><span>${_esc(label)}</span>
        ${fields ? `<button type="button" class="vtt-atk-reset" data-vtt-fn="_vttAtkBonusReset" data-vtt-args="$this" disabled aria-label="Réinitialiser · ${_esc(label)}" title="Réinitialiser · ${_esc(label)}">${_vttToolIcon('undo')}</button>` : ''}
      </header>
      ${formulaHtml}
      ${hint ? `<div class="vtt-resolution-hint">${hint}</div>` : ''}
      ${fields ? `<div class="vtt-resolution-control">${fields}</div>` : ''}
    </section>`;

  // ── Preview d'interaction (immunité / résistance / faiblesse / absorption) ──
  // Aperçu donné pour l'attaque offensive uniquement, et seulement si la cible
  // est une créature liée au bestiaire (les joueurs n'ont pas de profil).
  // Sélecteur d'élément intégré (sorts multi-noyau) — remplace l'ancienne modale.
  // Choix d'élément intégré : sort multi-noyau OU arme magique (≥ 2 éléments dispo).
  let _elemChoices = [];
  if (Array.isArray(opt.spellElementChoices) && opt.spellElementChoices.length > 1) {
    _elemChoices = opt.spellElementChoices.map(id => getDamageTypeById(VS.damageTypes, id)).filter(Boolean);
  } else if (opt.isMagicWeapon) {
    _elemChoices = (opt.charElements || []).map(id => getDamageTypeById(VS.damageTypes, id)).filter(Boolean);
  }
  const _favElem = _favoriteElementOf(src);
  const _favIsActive = !!_favElem && _favElem === opt.damageTypeId;
  const elemSelectorHtml = !opt.enchantedElement && _elemChoices.length > 1 ? `
    <div class="vtt-atk-optrow vtt-atk-elemrow" role="group" aria-label="Élément">
      <b>Élément</b>
      ${_elemChoices.map(t => `<button type="button" class="vtt-atk-pick vtt-atk-elem ${t.id===opt.damageTypeId?'is-active':''} ${t.id===_favElem?'is-fav':''}" style="--ec:${t.color||'#9ca3af'}" data-vtt-fn="_vttAtkSetElement" data-vtt-args="${t.id}" aria-pressed="${t.id===opt.damageTypeId}" title="${_esc(t.label)}">${t.icon||''} ${_esc(t.label)}</button>`).join('')}
      ${_favCharOf(src)?.id ? `<button type="button" id="atk-elem-fav" class="vtt-atk-elemfav ${_favIsActive?'is-on':''}" data-vtt-fn="_vttAtkToggleFavElement" title="${_favIsActive ? 'Retirer cet élément des favoris' : 'Mettre cet élément par défaut pour mes actions'}">${_favIsActive ? '★' : '☆'} Favori</button>` : ''}
    </div>` : '';

  // ── Branches sans jet (Affliction / Enchantement) : une ligne d'effet + puces ──
  const _STAT_SH = { force:'For', dexterite:'Dex', constitution:'Con', intelligence:'Int', sagesse:'Sag', charisme:'Cha' };
  const isAffCast = !!opt.isAffliction;
  const isEnchCast = !!opt.isEnchant;
  let utilBlock = '';
  const utilNotes = [];   // puces fusionnées dans la bande de notes (JS, effet…)
  if (isAffCast) {
    const statLbl = (_STAT_SH[opt.afflictionSaveStat] || opt.afflictionSaveStat || 'Con').toUpperCase();
    const dd = opt.afflictionDD;
    const isEtat = opt.afflictionMode === 'etat' && opt.afflictionEtatId;
    const isWeak = isEtat && opt.afflictionEtatId === 'faiblesse';
    const lead = isEtat
      ? `<code>${_esc(_afflEtatLabel(opt.afflictionEtatId, opt.afflictionElement))}</code>`
      : `<code>🩸 ${_esc(opt.afflictionDotFormula || '')}</code>`;
    utilBlock = _atkRow({ kind:'damage', label:'Sur échec de la sauvegarde',
      formulaHtml:_mkCell(lead, isEtat ? [] : ['par tour']) });
    utilNotes.push(['save', `🛡 JS ${statLbl} DD ${dd}`]);
    if (isWeak) utilNotes.push(['weak', `💢 dégâts ×2 de cet élément`]);
    else if (!isEtat) utilNotes.push(['weak', `🩸 DoT ${_esc(opt.afflictionDotFormula || '')}/tour`]);
  } else if (isEnchCast) {
    const isEtat = opt.enchantMode === 'etat' && opt.enchantEtatId;
    const etat = isEtat ? CONDITION_BY_ID[opt.enchantEtatId] : null;
    const effectLbl = isEtat ? (etat ? `${etat.icon} ${_esc(etat.label)}` : 'État')
      : opt.enchantMode === 'toucher'     ? `🎯 +${_esc(String(opt.mods?.enchantToucher?.bonus ?? '?'))} au toucher`
      : opt.enchantMode === 'deplacement' ? `👢 +${_esc(String(opt.mods?.enchantMove?.bonusCells ?? '?'))} déplacement`
      : `⚔️ +${_esc(opt.enchantFormula || '1d4+2')} / arme alliée`;
    utilBlock = _atkRow({ label:"Effet sur l’allié",
      formulaHtml:_mkCell(`<code>${effectLbl}</code>`) });
    const element = enchantmentType(VS.damageTypes, opt.enchantElement);
    if (element) utilNotes.push(['enchantment', `Attaques de la cible : ${_esc(element.label)}`]);
  }

  const hitFields = _bonusInput('atk-bonus-hit', 'Bonus fixe', 'Bonus ou malus au jet de toucher')
    + _bonusInput('atk-bonus-hit-dice', 'D20 ajoutés', 'Additionnés ou soustraits au d20 retenu, sans changer le dé naturel', -9, 20);
  const effectFields = _bonusInput('atk-bonus-dmg', opt.isHeal ? 'Bonus au soin' : 'Bonus fixe', 'Bonus ou malus appliqué à l’effet')
    + (effectDice ? _bonusInput('atk-bonus-dmg-dice', `D${effectDice.sides} ajoutés`, 'Ajuster le nombre de dés de l’effet', Math.max(-9, 1 - effectDice.n), 20) : '');
  const effect = (isAffCast || isEnchCast) ? utilBlock : _atkRow({
    kind:opt.isHeal ? 'heal' : 'damage',
    label:isCastOnly || opt.noDamage ? 'Effet' : opt.isMana ? 'Mana restauré' : opt.isHeal ? 'Soin' : 'Dégâts',
    formulaHtml:degatsFormula,
    fields:isCastOnly || opt.noDamage ? '' : effectFields,
  });
  const accuracy = !needsNatural ? '' : isCastOnly ? _atkRow({
    label:'Activation', formulaHtml:_mkCell('1d20', ['Échec sur un 1 naturel']),
  }) : _atkRow({
    kind:'hit', label:opt.isHeal ? 'Jet de soin' : 'Toucher', formulaHtml:toucherFormula, fields:hitFields,
  });
  const modeBar = needsNatural ? `<div class="vtt-resolution-mode">${_vttAttackModeControlsHtml()}
    <small data-effective-mode aria-live="polite"></small></div>`
    : opt.autoHit ? '<div class="vtt-resolution-auto">Réussite automatique · aucun jet de toucher</div>' : '';
  const centerBlock = accuracy + effect;


  const _selfCast = tgtId === srcId;
  const _srcName = _esc(lS?.displayName ?? src?.name ?? 'Lanceur');
  const _tgtName = _esc((allTargets && allTargets.length > 1) ? `${allTargets.length} cibles` : (lT?.displayName ?? tgt?.name ?? 'Cible'));
  const _distTxt = _selfCast ? 'sur soi' : `${plural(dist, 'case')}`;
  const kind = actionKind(opt);
  const _typeTag = kind === 'bonus' ? 'Action bonus' : kind === 'reaction' ? 'Réaction' : 'Action';

  // Cible(s) supplémentaires en multi-cibles (liste sous la ligne de contexte).
  const targetChips = allTargets && allTargets.length > 1 ? `
    <div class="vtt-atk-targets">
      ${allTargets.map(id => {
        const td = VS.tokens[id]?.data;
        const tl = td ? _live(td) : null;
        const nm = tl?.displayName ?? td?.name ?? id;
        const img = tl?.displayImage || td?.imageUrl || '';
        return `<span class="vtt-atk-target-chip">${img ? `<img src="${_esc(img)}" alt="">` : ''}${_esc(nm)}</span>`;
      }).join('')}
    </div>` : '';

  // Chips de la ligne de contexte : coût + portée + (zone / multi-cibles éventuels).
  let _costChip = '';
  if (opt.pmCost > 0) _costChip = `<span class="vtt-atk-chip pm">${opt.pmCost} ${_esc(_RES_LABEL[_optCostRes(opt)] || 'PM')}</span>`;
  else if (opt.pmCost === 0 && opt.basePm > 0) _costChip = `<span class="vtt-atk-chip pm">Gratuit</span>`;
  let _extraChip = '';
  if (opt.zoneW > 0 || opt.zoneH > 0) {
    const zoneIcon = opt.zoneShape === 'cross' ? '✕' : opt.zoneShape === 'cone' ? '🔺' : opt.zoneShape === 'ring' ? '◯' : opt.zoneShape === 'line' ? '▬' : opt.zoneShape === 'diamond' ? '◇' : '📐';
    _extraChip = `<span class="vtt-atk-chip">${zoneIcon} ${opt.zoneW}×${opt.zoneH}</span>`;
  } else if ((opt.nbCibles || 1) > 1) {
    _extraChip = `<span class="vtt-atk-chip">🎯 ${opt.nbCibles} cibles</span>`;
  }

  // Bande de notes : pills + runes + effet(s) Affliction/Enchantement + note de raté +
  // interaction élémentaire + description (dépliable). Les conteneurs à id restent
  // présents (mis à jour par _vttAtkSetElement au changement d'élément).
  const _pills = _vttSpellPills(opt, { resolving:true });
  const _runes = _vttSpellRuneChips(opt, srcChar);
  const _utilNotesHtml = utilNotes.map(([cls, txt]) => `<span class="vtt-atk-note ${cls}">${txt}</span>`).join('');
  const _notesHtml = `
    ${_pills.length ? `<span class="cs-spellcard-tags">${_pills.join('')}</span>` : ''}
    ${_runes}
    ${_utilNotesHtml}
    <span id="atk-miss-note">${_atkMissNoteHtml(opt)}</span>
    <span id="atk-interaction">${_atkInteractionHtml(opt)}</span>
    ${opt.actionDescription ? `<details class="vtt-atk-desc"><summary>Description</summary><p>${_esc(opt.actionDescription)}</p></details>` : ''}`;

  // Le MJ peut fixer les valeurs naturelles pour tester une vraie action de
  // personnage. Les bonus, la CA, les coûts et les effets restent résolus par le
  // flux normal ; le résultat est public, marqué « simulé » et exclu des stats.
  const _hasSimulatableDice = needsNatural || (!isCastOnly && !opt.noDamage && !opt.mjAlwaysMax && effectDice);
  // L'élan est un choix avant le lancer, au même titre que les techniques.
  // Ne jamais réutiliser la décision d'un jet précédent sur une option en cache.
  opt.charge = false;
  const charge = src.beastId && (opt.portee || 1) <= 1 && !_selfCast && !opt.isHeal && !isCastOnly
    ? beastChargeTrait(VS.bestiary[src.beastId]?.traits) : null;
  let chargeChoice = '';
  if (charge) {
    const { tfxShort } = makeCreatureText({ damageTypes: VS.damageTypes, conditions: CONDITION_LIBRARY });
    const effects = charge.fx.filter(f => beastAttackScopeMatches(f.portee, { isMelee:true }))
      .map(tfxShort).filter(Boolean).join(' · ');
    if (effects) chargeChoice = `<label class="vtt-atk-charge">
      <input type="checkbox" data-atk-charge>
      <span><strong>${_esc(charge.nom || 'Charge')}</strong>
        <small>Élan d’au moins ${plural(charge.cases, 'case')} vers la cible</small></span>
      <b>${_esc(effects)}</b></label>`;
  }
  const _simulationHtml = STATE.isAdmin && _hasSimulatableDice ? `
    <section class="vtt-atk-simulation" data-atk-simulation>
      <button type="button" class="vtt-atk-sim-toggle" data-vtt-fn="_vttAtkSimToggle" aria-pressed="false">
        <span>Fixer les dés · MJ</span><small>Choisir les résultats</small>
      </button>
      <div class="vtt-atk-sim-body" data-atk-sim-body hidden>
        <p data-sim-status role="status"></p>
        <div class="vtt-atk-sim-fields" data-atk-sim-fields></div>
      </div>
    </section>` : '';

  const participant = (name, image, role) => `<span class="vtt-atk-person">
    ${image ? `<img src="${_esc(image)}" alt="">` : ''}
    <span><small>${role}</small><strong title="${name}">${name}</strong></span></span>`;
  const multi = allTargets?.length > 1;
  const path = _selfCast && !multi ? participant(_srcName, lS?.displayImage, 'Sur soi')
    : `${participant(_srcName, lS?.displayImage, 'Lanceur')}
       <span class="vtt-atk-direction" aria-hidden="true">→</span>
       ${participant(_tgtName, multi ? '' : lT?.displayImage, multi ? 'Cibles' : 'Cible')}`;
  const techniqueChoices = _vttWeaponTechniquesHtml(opt);
  openModal(opt.label || 'Résoudre l’action', `
    <div class="vtt-atk-confirm" tabindex="-1" data-modal-initial-focus>
      <header class="vtt-resolution-intro">
        <div class="vtt-resolution-cost">
          <span class="vtt-resolution-tag">${_typeTag}</span>
          ${!multi && !_selfCast ? `<span class="vtt-atk-distance">${_distTxt}</span>` : ''}
          <small id="vtt-atk-turn" data-actor="${_esc(srcId)}" data-usage="${actionTurnField(kind)}" role="status" hidden></small>
          <span id="atk-elem-badge">${_atkElemBadgeHtml(opt)}</span>${_costChip}${_extraChip}
        </div>
        <div class="vtt-atk-path">${path}</div>
      </header>
      ${targetChips}

      ${elemSelectorHtml ? `<div class="vtt-atk-opts vtt-atk-opts--elem">${elemSelectorHtml}</div>` : ''}

      ${modeBar}
      ${chargeChoice}
      <div class="vtt-resolution-rows" data-atk-rows>${centerBlock}</div>

      ${(elemSelectorHtml || techniqueChoices) ? `<div class="vtt-atk-opts"><div id="atk-techniques-slot">${techniqueChoices}</div></div>` : ''}

      <div class="vtt-resolution-notes">${_notesHtml}</div>
      ${_simulationHtml}

      <input type="hidden" id="atk-mode" value="normal">
      <footer class="vtt-atk-footer">
        <span id="vtt-atk-budget" role="status" hidden></span>
        <button type="button" class="btn-secondary" data-vtt-fn="_vttBackToAtk">${zone ? 'Replacer' : _actModalReturn ? 'Retour' : 'Annuler'}</button>
        <button type="button" class="vtt-atk-launch" data-shortcut="${/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ ↵' : 'Ctrl ↵'}" title="Valider · Ctrl + Entrée" aria-keyshortcuts="Control+Enter Meta+Enter" data-label="${btnLabel}" data-vtt-fn="_vttRollAttack">${btnLabel}</button>
      </footer>
    </div>`);
  _syncRollTurnHints();
  _vttAtkBindResolve(document.querySelector('#modal-box .vtt-atk-confirm'));
  _vttRenderActionSimulationFields();
  _placeResolutionPanel();
  // Toute fermeture du sélecteur (bouton, croix, Échap ou clic sur l'overlay)
  // rend la sélection au lanceur. La cible n'est qu'un contexte temporaire.
  setModalCloseGuard(() => {
    if (_atkCtx) { _atkCtx = null; _restoreAttackSourceSelection(); }
    return false;
  });

}

function _restoreAttackSourceSelection() {
  const srcId = _attackSrc;
  const src = VS.tokens[srcId]?.data;
  _clearTargetRings();
  if (srcId && src && _canControlToken(src) && src.pageId === VS.activePage?.id) _select(srcId);
}
// Retourne au bon acteur et au bon onglet, même si la cible est partie.
function _vttReturnToActions() {
  const ret = _actModalReturn;
  _actModalReturn = null;
  if (!ret) return false;
  const src = VS.tokens[ret.srcId]?.data, tgt = VS.tokens[ret.tgtId]?.data;
  if (!src || src.pageId !== VS.activePage?.id || !_canControlToken(src) || VS.selected !== ret.srcId) return false;
  const visible = tgt && tgt.pageId === src.pageId && (STATE.isAdmin || VS.tokens[ret.tgtId]?.shape?.visible());
  _execAttack(ret.srcId, visible ? ret.tgtId : null, { only:ret.only, filters:ret.filters });
  return true;
}

function _vttCancelAtk() { _atkCtx=null; _restoreAttackSourceSelection(); closeModalDirect(); }
function _closeActionModal() {
  _hideActBar();
  _restoreAttackSourceSelection();
}

/** Affiche le sélecteur d'élément pour une arme magique. */
function _vttPickElement(srcId, tgtId, optIdx, elementId) {
  const cacheKey = `${srcId}__${tgtId}`;
  const opt = _atkOptsCache[cacheKey]?.[+optIdx];
  if (!opt) return;
  const typeRules  = getDamageTypeRules(VS.damageTypes, elementId);
  const elemType   = getDamageTypeById(VS.damageTypes, elementId);
  _atkOptsCache[cacheKey][+optIdx] = {
    ...opt,
    isMagicWeapon:    false,
    spellElementChoices: null,   // élément choisi → ne plus redemander
    typeRules,
    damageTypeId:     elementId,
    damageTypeIcon:   elemType?.icon  || '',
    damageTypeColor:  elemType?.color || '',
  };
  closeModalDirect();
  _vttPickOpt(srcId, tgtId, +optIdx);
}

/** Sélecteur d'élément pour un sort multi-noyau (réutilise _vttPickElement). */
/** Retourne à la liste de sélection d'attaque sans annuler le combat. */
function _vttBackToAtk() {
  const ctx = _atkCtx;
  // Ce n’est pas une fermeture : le garde annulerait le parcours à restaurer.
  clearModalCloseGuard();
  _atkCtx = null;
  closeModalDirect();
  if (ctx?.zone && VS.tokens[ctx.srcId]?.data.pageId === VS.activePage?.id) {
    _resumeZone(ctx.zone.placement);
    return;
  }
  if (ctx && !_vttReturnToActions()) _restoreAttackSourceSelection();
}

/** Met à jour le toggle Désavantage / Normal / Avantage. */
function _vttSetMode(mode) {
  ['dis','normal','adv'].forEach(m => {
    const el = document.getElementById(`atk-mode-${m}`);
    if (!el) return;
    const active = m === mode;
    el.classList.toggle('is-active', active);
    el.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  const inp = document.getElementById('atk-mode');
  if (inp) inp.value = mode;
  if (_atkCtx?.opt) {
    const src = VS.tokens[_atkCtx.srcId]?.data;
    const tgt = VS.tokens[_atkCtx.tgtId]?.data;
    const eligibilityMode = _vttTechniqueEligibilityMode(src, tgt, _atkCtx.opt, mode);
    for (const key of ['weaponTechnique', 'damageTechnique']) {
      if (_atkCtx[key] && !techniqueActiveForMode(_atkCtx[key], eligibilityMode)) _atkCtx[key] = null;
    }
    const slot = document.getElementById('atk-techniques-slot');
    if (slot) slot.innerHTML = _vttWeaponTechniquesHtml(_atkCtx.opt);
  }
  _syncAttackModePreview();
  _vttRenderActionSimulationFields();
}

function _vttActionMode(ctx, requestedMode = 'normal') {
  const src = VS.tokens[ctx.srcId]?.data;
  const tgt = VS.tokens[ctx.tgtId]?.data;
  const opt = ctx.opt;
  if (!src) return { mode:requestedMode };
  const activation = castNeedsRoll(opt);
  const conditions = _conditionsAttackMods(src, (opt.isHeal || activation) ? null : tgt, opt);
  const style = activation ? {} : _combatStyleContext(src, tgt, opt).modifiers;
  return { ...resolutionMode(opt, requestedMode, conditions, style),
    contact:style.hasAdv || style.hasDis };
}

// Une seule plage critique pour le résumé, les dés imposés et le vrai jet.
// Techniques et traits offensifs n’élargissent pas les soins ni les activations.
function _actionCritThreshold(src, opt, techniques = []) {
  const attack = !opt.isHeal && !opt.isCaSort && !opt.isUtil;
  const bonus = _conditionCritRangeBonusOf(src) + _armorSetCritRangeBonusOf(src)
    + (attack ? techniqueCritRangeBonus(techniques) : 0);
  const ceiling = attack ? _beastSelfTraitMods(src)?.critMin ?? 20 : 20;
  return Math.max(2, Math.min(20, (opt.mods?.chance?.rc ?? 20) - bonus, ceiling));
}

function _vttActionSimulationSpec(ctx = _atkCtx) {
  if (!ctx?.opt) return null;
  const opt = ctx.opt;
  const requestedMode = document.getElementById('atk-mode')?.value || 'normal';
  const { mode } = _vttActionMode(ctx, requestedMode);
  const isCastOnly = opt.isCaSort || opt.isUtil;
  const hasHitRoll = !opt.autoHit && (!isCastOnly || castNeedsRoll(opt));
  const hitCount = hasHitRoll ? (mode === 'normal' ? 1 : 2) : 0;
  const bonusHitDice = Math.abs(adjustment(document.getElementById('atk-bonus-hit-dice')));
  const bonusDmgDice = adjustment(document.getElementById('atk-bonus-dmg-dice'));
  let effect = null;
  if (!isCastOnly && !opt.noDamage && !opt.mjAlwaysMax) {
    const baseFormula = opt.rawDice || opt.dice;
    const parsed = _parseDice(baseFormula);
    if (parsed) effect = {
      n: Math.max(1, parsed.n + bonusDmgDice),
      sides: parsed.sides,
      formula: `${Math.max(1, parsed.n + bonusDmgDice)}d${parsed.sides}` + (parsed.mod ? `${parsed.mod > 0 ? '+' : ''}${parsed.mod}` : ''),
    };
  }
  return {
    mode,
    hitCount,
    extraHitCount: bonusHitDice,
    effect,
    critThreshold: _actionCritThreshold(VS.tokens[ctx.srcId]?.data,opt,[ctx.weaponTechnique,ctx.damageTechnique].filter(Boolean)),
    maximizeCritical: !!opt.mods?.chance,
  };
}

function _vttAtkSimToggle() {
  if (!STATE.isAdmin || !_atkCtx?.simulation) return;
  _atkCtx.simulation.enabled = !_atkCtx.simulation.enabled;
  _vttRenderActionSimulationFields();
  // Recaler une seule fois à l'ouverture du volet, jamais à chaque +/−.
  const box = document.getElementById('modal-box');
  if (!box?.querySelector('.vtt-resolution-grip[data-moved]')) _placeResolutionPanel();
  if (_atkCtx.simulation.enabled) {
    const field = box?.querySelector('[data-atk-sim-fields] input');
    const body = box?.querySelector('#modal-body');
    if (field && body) {
      const foot = box.querySelector('.vtt-atk-footer');
      const overflow = field.getBoundingClientRect().bottom + 10 - foot.getBoundingClientRect().top;
      if (overflow > 0) body.scrollTop += overflow;
    }
  }
}

function _vttAtkSimSet(key, input) {
  if (!STATE.isAdmin || !_atkCtx?.simulation || !input) return;
  // Conserver la chaîne telle qu'elle est saisie empêche le classique « 20 »
  // transformé en « 02 » par un rerender entre les deux frappes.
  _atkCtx.simulation.values[String(key)] = input.value;
  _syncSimulationStatus(input.closest('[data-atk-simulation]'));
}

// Conserver les champs pendant la frappe, notamment devant « 10 » et
// « 20 ». Les dés ignorés ne bloquent jamais la validation.
function _syncSimulationStatus(box, spec = _vttActionSimulationSpec()) {
  const status=box?.querySelector('[data-sim-status]');
  if (!status || !spec) return;
  const inputs=[...box.querySelectorAll('[data-atk-sim-fields] input')];
  const hit=inputs.filter(el=>el.dataset.vttArgs.startsWith('hit.')).map(el=>normalizeSimulatedNatural(el.value,20));
  const kept=keptNatural(hit,spec.mode);
  const crit=kept!=null && kept>=spec.critThreshold;
  let missing=0;
  for (const el of inputs) {
    const key=el.dataset.vttArgs;
    const required=key.startsWith('crit.') ? crit : !(kept===1 && key.startsWith('effect.'));
    el.required=required;
    el.tabIndex=required ? 0 : -1;
    const bad=normalizeSimulatedNatural(el.value,Number(el.max))==null;
    el.classList.toggle('is-invalid',required && bad && el.value!=='');
    if (required && bad) missing++;
    el.closest('.vtt-atk-sim-group').classList.toggle('is-optional',!required);
  }
  const state=missing ? `${missing} dé${missing>1?'s':''} à renseigner` : 'Prêt à appliquer';
  const label=kept===1?'Échec critique':crit?'Critique':'Dé retenu';
  status.textContent=inputs.length ? (kept==null ? state : `${label} : ${kept} · ${state}`) : '';
  status.dataset.tone=kept===1?'fail':crit?'crit':missing?'pending':'ready';
}

function _vttRenderActionSimulationFields() {
  const root = document.querySelector('#modal-box .vtt-atk-confirm');
  _refreshResolution(root);
  const box = root?.querySelector('[data-atk-simulation]');
  if (!box || !_atkCtx?.simulation) return;
  const { enabled, values } = _atkCtx.simulation;
  const toggle = box.querySelector('.vtt-atk-sim-toggle');
  const body = box.querySelector('[data-atk-sim-body]');
  toggle?.classList.toggle('is-active', enabled);
  toggle?.setAttribute('aria-pressed', enabled ? 'true' : 'false');
  if (toggle) toggle.querySelector('small').textContent = enabled ? 'Effets appliqués, hors statistiques' : 'Choisir les résultats';
  if (body) body.hidden = !enabled;
  const launch = root.querySelector('.vtt-atk-launch');
  launch.textContent = enabled ? 'Appliquer le jet simulé' : launch.dataset.label;
  if (!enabled) return;

  const spec = _vttActionSimulationSpec();
  const groups = [];
  const addGroup = (title, key, count, sides, optional = false) => {
    if (!count || !sides) return;
    groups.push({ title, key, count, sides, optional });
  };
  addGroup(spec.mode === 'adv' ? 'Jet avec avantage' : spec.mode === 'dis' ? 'Jet avec désavantage' : 'Jet naturel', 'hit', spec.hitCount, 20);
  addGroup('d20 supplémentaires', 'extra', spec.extraHitCount, 20);
  addGroup('Dés de l’effet', 'effect', spec.effect?.n, spec.effect?.sides);
  if (spec.hitCount && !spec.maximizeCritical) addGroup('Relance critique', 'crit', spec.effect?.n, spec.effect?.sides, true);

  const total = groups.reduce((sum, group) => sum + group.count, 0);
  const fields = box.querySelector('[data-atk-sim-fields]');
  if (!fields) return;
  box.querySelector('[data-sim-status]').textContent = '';
  if (!groups.length) {
    fields.innerHTML = '<span class="vtt-atk-sim-empty">Cette action ne lance aucun dé naturel.</span>';
    return;
  }
  if (total > MAX_SIMULATED_DICE) {
    fields.innerHTML = `<span class="vtt-atk-sim-empty">Trop de dés à simuler (${total}, maximum ${MAX_SIMULATED_DICE}). Réduis les dés ajoutés.</span>`;
    return;
  }
  fields.innerHTML = groups.map(group => `
    <div class="vtt-atk-sim-group${group.optional ? ' is-optional' : ''}">
      <span>${group.title}${group.optional ? '<small>si réussite critique</small>' : ''}</span>
      <div>${Array.from({ length: group.count }, (_, index) => {
        const key = `${group.key}.${index}`;
        const value = values[key] ?? '';
        return `<label><small>d${group.sides}${group.count > 1 ? ` · ${index + 1}` : ''}</small><input type="number" inputmode="numeric" dir="ltr" min="1" max="${group.sides}" value="${_esc(String(value))}" data-vtt-fn="_vttAtkSimSet" data-vtt-on="input" data-vtt-args="${key}|$this" aria-label="${group.title} d${group.sides} ${index + 1}"></label>`;
      }).join('')}</div>
    </div>`).join('');
  _syncSimulationStatus(box,spec);
}

function _vttResolveActionSimulation(ctx = _atkCtx) {
  if (!ctx?.simulation?.enabled) return null;
  if (!STATE.isAdmin) return null;
  const spec = _vttActionSimulationSpec(ctx);
  const values = ctx.simulation.values || {};
  const read = (key, count, sides, required = true) => {
    const result = Array.from({ length: count || 0 }, (_, index) => normalizeSimulatedNatural(values[`${key}.${index}`], sides));
    if (required && result.some(value => value == null)) throw new RangeError(`Renseigne chaque d${sides} simulé (${key === 'hit' ? 'jet naturel' : key === 'extra' ? 'd20 supplémentaire' : key === 'effect' ? 'effet' : 'critique'}).`);
    return result;
  };
  const potentialCritDice = spec?.hitCount && spec.effect && !spec.maximizeCritical ? spec.effect.n : 0;
  if (!spec || spec.hitCount + spec.extraHitCount + (spec.effect?.n || 0) + potentialCritDice > MAX_SIMULATED_DICE) {
    throw new RangeError(`Le dé simulé accepte au maximum ${MAX_SIMULATED_DICE} dés.`);
  }
  const hit = read('hit', spec.hitCount, 20);
  const extra = read('extra', spec.extraHitCount, 20);
  const kept = keptNatural(hit,spec.mode);
  const fumble = kept === 1;
  const critical = kept != null && kept >= spec.critThreshold;
  const effect = spec.effect && !fumble ? read('effect', spec.effect.n, spec.effect.sides) : [];
  const crit = spec.effect && critical && !spec.maximizeCritical
    ? read('crit', spec.effect.n, spec.effect.sides)
    : [];
  return { ...spec, hit, extra, effect, crit, kept, fumble, critical };
}

function _vttAtkBonusStep(id, delta = 0) {
  const input = document.getElementById(String(id || ''));
  if (!input) return;
  const min = input.min !== '' ? Number(input.min) : -99;
  const max = input.max !== '' ? Number(input.max) : 99;
  const next = Math.max(min, Math.min(max, (parseInt(input.value, 10) || 0) + Number(delta || 0)));
  input.value = String(next);
  input.classList.toggle('has-value', next !== 0);
  _vttRenderActionSimulationFields();
}

// Un seul calcul pour l’aperçu à l’ouverture, les touches +/− et les techniques.
function _resolutionIssue(ctx) {
  for (const [id, key] of ctx.actorKeys) {
    const token = VS.tokens[id]?.data;
    const source = id === ctx.srcId;
    if (!token || token.pageId !== VS.activePage?.id || (!STATE.isAdmin && (token.visible === false || !VS.tokens[id].shape?.visible()))
        || (source && !_canControlToken(token))) {
      return source ? 'Lanceur indisponible.' : 'Cible indisponible.';
    }
    if (!key || key !== rollActorKey(token, VS.characters)) {
      return source ? 'Lanceur modifié. Reprends l’action.' : 'Cible modifiée. Vise à nouveau.';
    }
  }
  return '';
}

function _syncResolutionCost() {
  const ctx = _atkCtx;
  if (!ctx) return;
  const src = VS.tokens[ctx.srcId]?.data;
  const issue = _resolutionIssue(ctx);
  const { error, label } = issue ? { error:issue }
    : _resolutionCost(src,ctx.opt,[ctx.weaponTechnique,ctx.damageTechnique].filter(Boolean));
  const summary = document.getElementById('vtt-atk-budget');
  if (!summary) return error;
  const message = error || label || '';
  if (summary.textContent !== message) summary.textContent = message;
  summary.hidden = !message;
  summary.classList.toggle('is-error',!!error);
  summary.closest('footer').querySelector('.vtt-atk-launch').disabled = !!error;
  return error;
}

function _refreshResolution(root = document.querySelector('.vtt-atk-confirm')) {
  const ctx = _atkCtx;
  if (!root || !ctx) return;
  const { opt, lS } = ctx;
  const src = VS.tokens[ctx.srcId]?.data;
  if (!src) return;
  const techniques = [ctx.weaponTechnique,ctx.damageTechnique].filter(Boolean);
  _syncResolutionCost();
  for (const row of root.querySelectorAll('[data-atk-row]')) {
    const reset = row.querySelector('.vtt-atk-reset');
    const inputs = [...row.querySelectorAll('.vtt-resolution-control input')];
    if (reset) reset.disabled = !inputs.some(el => adjustment(el));
    for (const input of inputs) {
      const n = adjustment(input);
      input.classList.toggle('has-value', n !== 0);
      input.previousElementSibling.disabled = n <= Number(input.min);
      input.nextElementSibling.disabled = n >= Number(input.max);
    }
    const output = row.querySelector('[data-expression]');
    if (!output) continue;
    const hint = row.querySelector('[data-outcome]');
    const fixed = adjustment(inputs[0]), extra = adjustment(inputs[1]);
    if (output.dataset.expression === 'hit') {
      const base = opt.isHeal ? (opt.toucherMod || 0) + (opt.toucherSetBonus || 0)
        : (opt.toucher ?? lS.displayAttack ?? 5) + _touchBuffOf(src) + techniqueAccuracy(techniques);
      output.value = hitExpression(base + fixed, extra);
      const critical = _actionCritThreshold(src,opt,techniques);
      hint.textContent = opt.isHeal ? `Échec : 1 · Critique : ${critical}${critical < 20 ? '+' : ''}` : `Critique dès ${critical} naturel`;
    } else {
      const base = _optionFixedBonus(opt) + (opt.isHeal ? 0 : (opt.typeRules?.dmgBonus || 0) - techniqueDamageMalus(techniques));
      const value = opt.rawDice || opt.dice;
      const preview = effectEstimate(_parseDice(value), value, base + fixed, extra, opt.mjAlwaysMax);
      output.value = preview.formula;
      hint.textContent = preview.range ? preview.range + (/^\d/.test(preview.range) ? (opt.isHeal ? ' avant plafond' : ' avant effets') : '') : '';
    }
  }
}

// Une seule mesure à l’ouverture puis au redimensionnement de la carte.
// Les ajustements et les détails du MJ grandissent sous le titre sans le déplacer.
function _placeResolutionPanel(offset = null) {
  const box = document.querySelector('#modal-box:has(.vtt-atk-confirm,.vtt-inv-picker)');
  if (!box || !VS.stage) return;
  if (!offset) box.style.removeProperty('--roll-top');
  const view = VS.stage.container().getBoundingClientRect();
  const dock = document.getElementById('vtt-fiche-dock');
  const bottom = dock?.offsetHeight && getComputedStyle(dock).visibility !== 'hidden'
    ? Math.min(view.bottom, dock.getBoundingClientRect().top) : view.bottom;
  box.querySelector('.vtt-resolution-grip')?.toggleAttribute('data-moved', !!offset);
  if (!offset && bottom >= 400 && box.querySelector('.vtt-atk-confirm')) {
    box.style.setProperty('--roll-bottom', Math.floor(bottom) + 'px');
  } else box.style.removeProperty('--roll-bottom');
  const {left,top} = resolutionPosition(
    {left:view.left, width:view.width, top:view.top, bottom}, box.getBoundingClientRect(),
    {width:window.innerWidth, height:window.innerHeight}, offset,
  );
  box.style.setProperty('--roll-left', left + 'px');
  box.style.setProperty('--roll-top', top + 'px');
}

// La poignée appartient à ce jet : le prochain openModal remplace le titre
// et emporte les écouteurs, sans toucher à la croix ni aux autres modales.
function _bindResolutionGrip(root) {
  const box = root.closest('#modal-box');
  const title = box?.querySelector('#modal-title-text');
  if (!title) return;
  const grip = document.createElement('span');
  grip.className = 'vtt-resolution-grip';
  grip.title = 'Glisser pour déplacer · Double-clic pour recentrer';
  grip.append(...title.childNodes);
  title.append(grip);
  let drag;
  grip.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary || window.innerWidth <= 640) return;
    const rect = box.getBoundingClientRect();
    grip.setPointerCapture(e.pointerId);
    drag = { id:e.pointerId, x:e.clientX - rect.left, y:e.clientY - rect.top };
  });
  grip.addEventListener('pointermove', e => {
    if (drag?.id === e.pointerId && grip.hasPointerCapture(e.pointerId)) {
      _placeResolutionPanel({left:e.clientX - drag.x, top:e.clientY - drag.y});
    }
  });
  grip.addEventListener('lostpointercapture', () => { drag = null; });
  grip.addEventListener('dblclick', () => _placeResolutionPanel());
}

function _vttAtkBindResolve(root) {
  if (!root) return;
  _bindResolutionGrip(root);
  _syncAttackModePreview();
  root.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.isComposing || e.repeat) return;
    e.preventDefault();
    root.querySelector('.vtt-atk-launch')?.click();
  });
  const field = '.vtt-resolution-control input';
  root.addEventListener('input', e => {
    if (e.target.matches(field)) _vttRenderActionSimulationFields();
  });
  root.addEventListener('change', e => {
    if (e.target.matches('[data-atk-charge]') && _atkCtx) {
      _atkCtx.opt.charge = e.target.checked;
      _vttSetMode(root.querySelector('#atk-mode').value);
    }
    if (e.target.matches(field)) e.target.value = adjustment(e.target);
  });
}

function _vttAtkBonusReset(button) {
  const row = button?.closest('[data-atk-row]');
  if (!row) return;
  row.querySelectorAll('input').forEach(input => { input.value = '0'; });
  _vttRenderActionSimulationFields();
}

// ═══════════════════════════════════════════════════════════════════
// MULTI-CIBLAGE — sélection visuelle pour les sorts multi-cibles
// ═══════════════════════════════════════════════════════════════════

/** Centre pixel d'un token dans le repère Konva (tient compte de la taille W×H). */
function _tokenCenter(t) {
  const d = _tokenDims(t);
  return { x: t.col * CELL + d.w * CELL / 2, y: t.row * CELL + d.h * CELL / 2 };
}

/** Distance entre le lanceur et la case centrale d'une zone. La portée 1 suit
 *  la règle de mêlée (8 cases adjacentes) ; les portées supérieures restent en
 *  Manhattan comme la règle de mesure historique. */
function _zoneCenterDistCells(casterCenter, zx, zy, range = null) {
  const cCol = Math.floor(casterCenter.x / CELL), cRow = Math.floor(casterCenter.y / CELL);
  const zCol = Math.floor(zx / CELL), zRow = Math.floor(zy / CELL);
  return gridDistanceForRange(zCol - cCol, zRow - cRow, range);
}

/** Dessine une ligne pointillée src→tgt sur le layer token. */
function _mtDrawLine(srcData, tgtData, color) {
  const K = window.Konva; if (!K || !VS.layers.token) return null;
  const s = _tokenCenter(srcData), t = _tokenCenter(tgtData);
  const line = new K.Line({
    points: [s.x, s.y, t.x, t.y],
    stroke: color || '#c084fc',
    strokeWidth: 2.5,
    dash: [10, 6],
    lineCap: 'round',
    opacity: 0.9,
    listening: false,
    name: 'mt-line',
  });
  VS.layers.token.add(line);
  VS.layers.token.batchDraw();
  return line;
}

/** Supprime toutes les lignes du contexte local. */
function _mtClearLines() {
  if (!_mtCtx?.lines) return;
  _mtCtx.lines.forEach(l => l.destroy());
  _mtCtx.lines.clear();
  VS.layers.token?.batchDraw();
}

/** Supprime les lignes distantes (broadcast). */
function _clearRemoteLines() {
  VS.layers.token?.find('.remote-mt-line').forEach(l => l.destroy());
  VS.layers.token?.batchDraw();
}

function _mtRefreshHud() {
  if (!_mtCtx) return;
  const { srcId, opt, targets, maxTargets } = _mtCtx;
  const chips = targets.map(id => {
    const target = VS.tokens[id]?.data;
    const label = _esc(target && _live(target).displayName || 'Cible');
    return `<button type="button" class="vtt-chosen" data-vtt-fn="_mtToggleTarget" data-vtt-args="${_esc(id)}" aria-label="Retirer ${label}">${label} ×</button>`;
  }).join('');
  _targetGuide({
    id:'vtt-mt-hud', srcId, label:opt.label, step:'Cibles',
    info:`${targets.length} / ${maxTargets}`, cancel:'_mtCancel',
    targets:chips ? `<div class="vtt-selected-targets">${chips}</div>` : '',
    hint:'Sélectionne les cibles sur la carte.',
    actions:`<button type="button" class="vtt-target-accept" data-vtt-fn="_mtValidate" ${!targets.length ? 'disabled' : ''}>Valider (${targets.length})</button>`,
  });
}

/** Broadcast l'état du ciblage à tous les clients via Firestore. */
async function _mtBroadcast() {
  const uid = STATE.user?.uid || 'anon';
  if (!_mtCtx) {
    if (_mtBroadcasting) {
      _mtBroadcasting = false;
      await setDoc(_castingRef(uid), { active: false }, { merge: true }).catch(() => {});
    }
    return;
  }
  const { srcId, targets, opt } = _mtCtx;
  _mtBroadcasting = true;
  await setDoc(_castingRef(uid), {
    active: true, srcId, targets,
    spellName: opt.label, spellIcon: opt.icon,
    pageId: VS.activePage?.id || null,
    updatedAt: Date.now(),
  }).catch(() => {});
}

/** Supprime lignes, HUD, contexte et broadcast. */
function _mtClear(broadcast = true) {
  _zoneClear();
  _clearTargetRings();
  const hud = document.getElementById('vtt-mt-hud');
  hud?.remove();
  _mtClearLines();
  _mtCtx = null;
  if (broadcast && _mtBroadcasting) {
    const uid = STATE.user?.uid || 'anon';
    _mtBroadcasting = false;
    setDoc(_castingRef(uid), { active: false }, { merge: true }).catch(() => {});
  }
}

/** Entre en mode ciblage pour un sort multi-cibles. */
function _startMultiTarget(srcId, firstTgtId, opt) {
  _mtClear(false);
  _mtCtx = { srcId, opt, targets: [firstTgtId], maxTargets: opt.nbCibles, lines: new Map() };

  const srcData = VS.tokens[srcId]?.data, tgtData = VS.tokens[firstTgtId]?.data;
  if (srcData && tgtData) {
    _setTargetRing(firstTgtId, _targetTone(srcId, firstTgtId, !!(opt.isHeal || opt.isEnchant || opt.isRegen)));
    const line = _mtDrawLine(srcData, tgtData);
    if (line) _mtCtx.lines.set(firstTgtId, line);
  }

  _mtRefreshHud();
  _mtBroadcast();
}

/** Bascule une cible dans/hors de la sélection. */
function _mtToggleTarget(tgtId) {
  if (!_mtCtx) return;
  const { srcId, targets, maxTargets, lines } = _mtCtx;
  const idx = targets.indexOf(tgtId);

  if (idx !== -1) {
    targets.splice(idx, 1);
    _setTargetRing(tgtId, 'hostile', false);
    lines.get(tgtId)?.destroy();
    lines.delete(tgtId);
    VS.layers.token?.batchDraw();
  } else {
    if (targets.length >= maxTargets) {
      showNotif(`Maximum ${maxTargets} cibles pour ce sort`, 'error');
      return;
    }
    const srcData = VS.tokens[srcId]?.data, tgtData = VS.tokens[tgtId]?.data;
    if (!_isAimTargetInRange(srcId, tgtId, _mtCtx.opt)) return;
    targets.push(tgtId);
    _setTargetRing(tgtId, _targetTone(srcId, tgtId, !!(_mtCtx.opt.isHeal || _mtCtx.opt.isEnchant || _mtCtx.opt.isRegen)));
    if (srcData && tgtData) {
      const line = _mtDrawLine(srcData, tgtData);
      if (line) lines.set(tgtId, line);
    }
  }

  _mtRefreshHud();
  _mtBroadcast();
}

function _mtCancel() { _mtClear(); _vttReturnToActions(); }

function _mtValidate() {
  if (!_mtCtx || _mtCtx.targets.length === 0) return;
  const { srcId, opt, targets } = _mtCtx;
  const invalid = targets.find(id => !_isAimTargetInRange(srcId, id, opt));
  if (invalid) {
    _mtToggleTarget(invalid);
    return;
  }
  // La première cible peut avoir changé. Comme pour une zone, réutiliser l’action
  // choisie (élément compris) sans reconstruire le catalogue du personnage.
  _mtPending = [...targets];
  _mtClear();
  _atkOptsCache[`${srcId}__${targets[0]}`] = [opt];
  _vttPickOpt(srcId, targets[0], 0);
}

// ── Zone AoE ──────────────────────────────────────────────────────────

// Une seule empreinte pour l'aperçu, la validation et le contrôle avant le jet.
// Pour une dispersion, on parcourt chaque pion une seule fois (zones superposées).
function _zoneFootprint({srcId, opt, x, y, wPx, hPx, coneDirManual, coneDirEff}) {
  const shape = opt.zoneShape || 'rect';
  const layout = shape === 'cone' ? _coneLayout(srcId, x, y, wPx, hPx, coneDirManual || coneDirEff)
    : { w:wPx, h:hPx, dir:null };
  return { x, y, w:layout.w, h:layout.h, shape, coneDir:layout.dir, cellSize:CELL };
}

function _zoneTargets(srcId, opt, zones) {
  const hits = zones.map(({x,y,w,h,shape,coneDir,cellSize}) => ({x, y, width:w, height:h, shape, coneDir, cellSize}));
  const targets = [];
  for (const [id, entry] of Object.entries(VS.tokens)) {
    const data = entry.data;
    const inSight = STATE.isAdmin || !!entry.shape?.visible();
    if (!canTargetZoneToken(data, opt, { isCaster:id === srcId, pageId:VS.activePage?.id, isAdmin:STATE.isAdmin, inSight })) continue;
    const {w,h} = _tokenDims(data);
    const token = { col:data.col, row:data.row, width:w, height:h };
    if (hits.some(hit => tokenFootprintIntersectsZone(token, hit))) targets.push(id);
  }
  return targets;
}

function _zoneMarkerOnly(opt) {
  const appliesAffliction = opt.isAffliction && (
    (opt.afflictionMode === 'dot' && String(opt.afflictionDotFormula || '').trim())
    || (opt.afflictionMode === 'etat' && opt.afflictionEtatId)
  );
  return opt.isUtil && !opt.isHeal && !opt.isRegen && !opt.isEnchant && !opt.isCaSort
    && !appliesAffliction && !opt.mods?.invocation && !opt.mods?.sentinelle;
}

function _zoneReach(opt) {
  const cells = parseInt(opt?.portee, 10);
  return Number.isFinite(cells) ? Math.max(0,cells) : 1;
}

function _zoneRange(src, opt, zones) {
  const center = _tokenCenter(src);
  const reach = _zoneReach(opt);
  const distance = Math.max(...zones.map(z => _zoneCenterDistCells(center,z.x,z.y,reach)));
  return { distance, reach, tooFar:distance > reach };
}

// La pose a déjà été montrée, pas encore jouée. Rendre la main sans relancer
// le sort, consommer de PM, ni envoyer d'animation aux autres participants.
function _resumeZone(placement) {
  _zoneCtx = placement;
  _zoneCtx.placed = placement.limit === 1 || placement.placements.length === placement.limit;
  _zoneCtx.waiting = !_zoneCtx.placed && !!placement.placements.length;
  _buildZonePreview();
  _showZoneHud();
}

function _zoneHasChanged(ctx, src) {
  const { zones } = ctx.zone;
  if (_zoneRange(src, ctx.opt, zones).tooFar) return 'Le lanceur s’est éloigné. Replace la zone.';
  const current = _zoneTargets(ctx.srcId, ctx.opt, zones);
  const before = new Set(ctx.allTargets);
  return current.length !== before.size || current.some(id => !before.has(id))
    ? 'Les cibles ont changé. Vérifie la zone avant de lancer.' : '';
}

/** Supprime la prévisualisation zone et son HUD. */
function _zoneClear() {
  const hud = document.getElementById('vtt-zone-hud');
  hud?.remove();
  _zonePreview?.destroy();
  _zonePreview = null;
  _zoneCtx?._dropGroup?.destroy();   // zones posées en attente (aperçu Dispersion)
  _zoneCtx = null;
  VS.layers.token?.batchDraw();
}

/** Dessine une zone posée (déjà validée en attente de résolution) — plus discrète
 *  que le fantôme actif, pour qu'on voie ce qui est déjà placé. Renvoie un groupe
 *  Konva positionné en absolu. */
function _zoneDroppedGroup(K, v, index) {
  const g = new K.Group({ x: v.x, y: v.y, listening: false, name: 'zone-dropped' });
  const wPx = v.w, hPx = v.h;
  const shp = v.shape || 'rect';
  const col = '#60a5fa';
  const style = { fill: col + '3a', stroke: col, strokeWidth: 2, shadowColor: col, shadowBlur: 5, shadowOpacity: 0.5, listening: false };
  if (shp === 'rect') {
    g.add(new K.Rect({ x: -wPx / 2, y: -hPx / 2, width: wPx, height: hPx, ...style, cornerRadius: 3 }));
  } else {
    for (const cell of _zoneCellRects(K, wPx, hPx, shp, v.coneDir || 'down', style)) g.add(cell);
  }
  // Repère numéroté : celui annoncé par le sélecteur d'invocations.
  const x = -wPx / 2 + 11, y = -hPx / 2 + 11;
  g.add(new K.Circle({ x, y, radius:14, fill:'#14283f', stroke:col, strokeWidth:1.75, listening:false }));
  g.add(new K.Text({ x:x-14, y:y-14, width:28, height:28, text:String(index + 1), align:'center',
    verticalAlign:'middle', fill:'#fff', fontSize:18, fontStyle:'bold', listening:false }));
  return g;
}

/** (Re)Construit le rectangle Konva de prévisualisation. */
function _buildZonePreview() {
  if (!_zoneCtx || !VS.layers.token) return;
  _zonePreview?.destroy();
  _zoneCtx._dropGroup?.destroy();
  _zoneCtx._dropGroup = null;
  const K = window.Konva;
  // Zones à effet déjà posées (Dispersion) : rendues en clair pour rester visibles
  // pendant qu'on place les suivantes.
  if (_zoneCtx.placements.length) {
    const dg = new K.Group({ listening: false, name: 'zone-dropped-layer' });
    _zoneCtx.placements.forEach((v,i) => dg.add(_zoneDroppedGroup(K,v,i)));
    VS.layers.token.add(dg);
    _zoneCtx._dropGroup = dg;
    if (_zoneCtx.waiting || _zoneCtx.placements.length >= _zoneCtx.limit) {
      _zonePreview = null;
      VS.layers.token.batchDraw();
      return;
    }
  }
  const { wPx, hPx, x, y } = _zoneCtx;
  const group = new K.Group({ x, y, listening: false, name: 'zone-preview' });
  // Hors de portée (centre de la zone > portée) → aperçu ROUGE (feedback direct :
  // le placement sera refusé à la validation).
  const _srcC = VS.tokens[_zoneCtx.srcId]?.data ? _tokenCenter(VS.tokens[_zoneCtx.srcId].data) : null;
  const _range = _zoneReach(_zoneCtx.opt);
  const _oor = !!(_srcC && _zoneCenterDistCells(_srcC, x, y, _range) > _range);
  _zoneCtx._oor = _oor;   // mémorise l'état (détection du basculement dans _zoneUpdatePreview)
  const _fill = _oor ? 'rgba(255,90,110,0.30)' : 'rgba(253,224,71,0.42)';
  const _stroke = _oor ? '#ff5a6e' : '#ffe86b';
  const _shp = _zoneCtx.opt?.zoneShape;
  // Cases bien visibles : remplissage opaque + bordure pleine + halo par case.
  const _cellStyle = { fill: _oor ? 'rgba(255,90,110,0.42)' : 'rgba(253,224,71,0.52)', stroke: _stroke, strokeWidth: 2.5, shadowColor: _stroke, shadowBlur: 9, shadowOpacity: 0.7, listening: false };
  if (_shp === 'cone') {
    // Cône EN CASES (1, 3, 5…). Direction : manuelle (R) sinon celle calculée au
    // snapping (coneDirEff) pour que le dessin colle exactement aux cases snappées.
    const cl = _coneLayout(_zoneCtx.srcId, x, y, wPx, hPx, _zoneCtx.coneDirManual || _zoneCtx.coneDirEff);
    for (const cell of _zoneCellRects(K, cl.w, cl.h, 'cone', cl.dir, _cellStyle)) group.add(cell);
  } else if (_shp === 'cross' || _shp === 'ring' || _shp === 'diamond' || _shp === 'line') {
    // Formes EN CASES (croix, anneau en losange évidé, losange plein, ligne 1×L) → cohérent avec le ciblage.
    for (const cell of _zoneCellRects(K, wPx, hPx, _shp, 'down', _cellStyle)) group.add(cell);
  } else {
    group.add(new K.Rect({
      x: -wPx / 2, y: -hPx / 2,
      width: wPx, height: hPx,
      fill: _fill, stroke: _stroke,
      strokeWidth: 3, dash: [10, 5],
      cornerRadius: 3, listening: false,
    }));
    // Halo intérieur pour la lisibilité sur fond clair ou sombre (rouge hors portée)
    group.add(new K.Rect({
      x: -wPx / 2 + 2, y: -hPx / 2 + 2,
      width: wPx - 4, height: hPx - 4,
      fill: 'transparent',
      stroke: _oor ? 'rgba(255,90,110,0.5)' : 'rgba(253,224,71,0.45)',
      strokeWidth: 1, listening: false,
    }));
  }
  group.add(new K.Text({
    x: -wPx / 2 + 5, y: -hPx / 2 + 4,
    text: `${wPx / CELL}×${hPx / CELL}c`,
    fill: '#fde047', fontSize: 11, fontStyle: 'bold', listening: false,
  }));
  VS.layers.token.add(group);
  _zonePreview = group;
  VS.layers.token.batchDraw();
}

/** Déplace la prévisualisation si la zone n'est pas posée. */
function _zoneUpdatePreview(wp) {
  if (!_zoneCtx || _zoneCtx.placed || !wp) return;
  const lastDirection = _zoneCtx.coneDirEff;
  let wPx = _zoneCtx.wPx, hPx = _zoneCtx.hPx;
  // Cône : la box est pivotée pour les sens horizontaux → on snappe avec la box
  // RÉELLEMENT dessinée (sinon les cases sont à cheval sur la grille). On mémorise
  // la direction effective pour que l'aperçu se dessine à l'identique.
  if (_zoneCtx.opt?.zoneShape === 'cone') {
    const cl = _coneLayout(_zoneCtx.srcId, wp.x, wp.y, _zoneCtx.wPx, _zoneCtx.hPx, _zoneCtx.coneDirManual);
    wPx = cl.w; hPx = cl.h; _zoneCtx.coneDirEff = cl.dir;
  }
  // Snapper le coin haut-gauche sur la grille → cases alignées quelles que soient
  // les dimensions (paires ou impaires).
  const snapX = Math.round((wp.x - wPx / 2) / CELL) * CELL + wPx / 2;
  const snapY = Math.round((wp.y - hPx / 2) / CELL) * CELL + hPx / 2;
  if ((_zonePreview || _zoneCtx.waiting) && snapX === _zoneCtx.x && snapY === _zoneCtx.y && lastDirection === _zoneCtx.coneDirEff) return;
  _zoneCtx.waiting = false;
  _zoneCtx.x = snapX; _zoneCtx.y = snapY;
  // Recoloration LIVE (toutes les formes) : rouge si le centre sort de la portée,
  // jaune si la zone est posable. On reconstruit quand l'état hors-portée bascule
  // (ou pour le cône auto, dont l'orientation dépend aussi de la position).
  const _srcC = VS.tokens[_zoneCtx.srcId]?.data ? _tokenCenter(VS.tokens[_zoneCtx.srcId].data) : null;
  const _range = _zoneReach(_zoneCtx.opt);
  const _oorNow = !!(_srcC && _zoneCenterDistCells(_srcC, snapX, snapY, _range) > _range);
  if (!_zonePreview || lastDirection !== _zoneCtx.coneDirEff || _oorNow !== _zoneCtx._oor) {
    _buildZonePreview();   // recouleur (rouge/jaune) + orientation du cône
  } else {
    _zonePreview.position({ x: snapX, y: snapY });
  }
  _updateZoneReadout();
  VS.layers.token.batchDraw();
}

// Une zone déjà fixée reste la référence pour "Valider". Le curseur
// annonce la prochaine pose séparément, sans gonfler le nombre de cibles.
function _updateZoneReadout() {
  const panel = document.getElementById('vtt-zone-hud');
  const status = panel?.querySelector('[data-zone-readout]');
  if (!status || !_zoneCtx) return;
  const {srcId, opt, placements, limit} = _zoneCtx;
  const src = VS.tokens[srcId]?.data;
  if (!src) return;
  const n = placements.length;
  const current = _zoneFootprint(_zoneCtx);
  const pending = n < limit && !_zoneCtx.waiting;
  const {distance, reach, tooFar} = _zoneRange(src, opt, pending ? [current] : placements);
  const names = opt._invSelIds?.map(id => {
    const owner = VS.characters[src.characterId || src.summonOwnerCharId];
    return owner?.invocations?.find(iv => String(iv?.id) === id)?.nom || 'Invocation';
  });
  const targets = zones => {
    const ids = _zoneTargets(srcId, opt, zones);
    return ids.length ? plural(ids.length, 'cible') + ' · ' + ids.map(id => _tokenOrdinalName(VS.tokens[id].data)).join(', ') : 'Aucune cible';
  };
  const marker = _zoneMarkerOnly(opt) || opt.mods?.invocation;
  const selection = panel.querySelector('[data-zone-selection]');
  const fixed = !n ? '' : names ? names.slice(0,n).map((name,i) => `${i+1}. ${name}`).join(' · ')
    : marker ? plural(n, 'zone') + (n === 1 ? ' placée' : ' placées') : 'Sélection : ' + targets(placements);
  if (selection.textContent !== fixed) selection.textContent = selection.title = fixed;
  const info = tooFar ? 'Hors de portée' : names?.[n] ? `${n+1}/${limit} · ${names[n]}`
    : !pending ? '' : marker ? 'Position possible' : (n ? 'Aperçu : ' : '') + targets([current]);
  const label = info ? `${distance}/${reach} c. · ${info}` : '';
  if (status.textContent !== label) {
    status.textContent = status.title = label;
    status.classList.toggle('is-far',tooFar);
  }
}

function _showZoneHud() {
  if (!_zoneCtx) return;
  const { srcId, opt, placed, limit, placements } = _zoneCtx;
  const {w,h} = _zoneFootprint(_zoneCtx);
  const done = placements.length;
  const full = done >= limit;
  const summon = !!opt._invSelIds?.length;
  const needsMore = limit > 1 && (!done || (summon && !full));
  const hint = limit > 1
    ? full ? 'Vérifie les positions avant de valider.' : summon ? 'Clique pour placer la créature suivante.' : `${done} / ${limit} · Clique pour ajouter une zone.`
    : placed ? 'Clique ailleurs pour déplacer la zone.' : 'Clique sur la carte pour fixer la zone.';
  const rotate = !full && (opt.zoneShape === 'cone' || w !== h);
  _targetGuide({
    id:'vtt-zone-hud', srcId, label:opt.label, step:summon ? 'Invocation' : 'Zone',
    info:summon ? `${done || (placed ? 1 : 0)} / ${limit}` : `${w / CELL} × ${h / CELL} cases`, hint, cancel:'_zoneCancel',
    targets:'<div data-zone-selection></div><div data-zone-readout role="status"></div>',
    actions:`${rotate ? '<button type="button" data-vtt-fn="_zoneRotate" title="Tourner (R)">Tourner</button>' : ''}
      ${done ? '<button type="button" data-vtt-fn="_zoneUndoLast" title="Retirer le dernier emplacement (Retour arrière)">Retirer</button>' : ''}
      <button type="button" class="vtt-target-accept" title="Valider (Entrée)" data-vtt-fn="_zoneValidate" ${needsMore ? 'disabled' : ''}>Valider${done ? ' (' + done + ')' : ''}</button>`,
  });
  _updateZoneReadout();
}

/** Entre en mode placement de zone pour un sort AoE. */
function _startZonePlacement(srcId, tgtId, opt, optIdx) {
  // Invocation : on choisit d'abord les créatures (sélecteur au lancement), puis on
  // place. La sélection (opt._invSelIds) pilote le nombre de placements.
  if (opt?.mods?.invocation && !opt._invSelDone) {
    _vttPickInvocations(srcId, tgtId, opt, optIdx);
    return;
  }
  _zoneClear();
  _mtCtx = null; // annuler multi-cibles sans broadcast (zone prend la main)
  const wPx = opt.zoneW * CELL;  // zoneW/H = nombre de cases
  const hPx = opt.zoneH * CELL;
  // Nombre de placements : invocations choisies, sinon sentinelle, sinon — modèle
  // zones v2 — Dispersion répète la zone (1 + nDisp poses via nbCibles), sinon 1.
  const nbInvoc = (opt._invSelIds && opt._invSelIds.length)
    ? opt._invSelIds.length
    : (opt?.mods?.sentinelle?.nbInvocations || opt?.mods?.invocation?.nbInvocations
       || Math.max(1, opt.nbCibles || 1));
  _zoneCtx = {
    srcId, opt, wPx, hPx, x:0, y:0, placed:false,
    limit:Math.max(1, Number(nbInvoc) || 1), placements:[],
  };
  const initial = VS.tokens[tgtId]?.data || VS.tokens[srcId]?.data;
  if (initial) _zoneUpdatePreview(_tokenCenter(initial));
  _showZoneHud();
}

// Orientation d'un cône : direction cardinale lanceur→zone (l'apex est du côté du
// lanceur, la base au loin). Pour les sens horizontaux, la bounding-box est pivotée
// (profondeur = largeur px). wPx/hPx = base×profondeur (issus de _zoneDims).
function _coneLayout(srcId, x, y, wPx, hPx, forcedDir) {
  let dir = forcedDir || null;
  if (!dir) {
    const cc = _tokenCenter(VS.tokens[srcId]?.data);
    dir = 'down';
    if (cc && Number.isFinite(cc.x) && Number.isFinite(cc.y)) {
      const dx = x - cc.x, dy = y - cc.y;
      dir = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'right' : 'left') : (dy >= 0 ? 'down' : 'up');
    }
  }
  const horiz = dir === 'left' || dir === 'right';
  return { dir, w: horiz ? hPx : wPx, h: horiz ? wPx : hPx };
}

// Pose une zone de sort PERSISTANTE (sort utilitaire) : un dessin partagé par
// tous, qui disparaît après la durée du sort (défaut 2 tours). Réutilise la
// collection d'annotations (rendu + sync gratuits). Renvoie l'id (pour l'undo).
function _spellZoneData(srcId, opt, { x, y, w, h, coneDir }, extra = {}) {
  if (!VS.activePage) return null;
  const round = effectRound(VS.session?.combat);
  const dur = opt.mods?.concentration ? 10 : (opt.sortDuree ?? 2);
  const expiresAtRound = round + dur - 1;
  const sigil = _buildCastSigil(VS.tokens[srcId]?.data, opt);
  const color = sigil?.color || opt.enchantElementColor || opt.afflictionElementColor || '#b47fff';
  const _shape = [...ZONE_SHAPES, 'diamond'].includes(opt.zoneShape) ? opt.zoneShape : 'rect';
  return {
    type:'spellzone', x, y, w, h, ...(coneDir ? { coneDir } : {}),
    shape: _shape,
    color, fill: true, strokeWidth: 2,
    label: opt.label || 'Zone', icon: opt.icon || '✨',
    totalDuration: dur, startRound: round, expiresAtRound,
    pageId: VS.activePage.id,
    createdBy: STATE.user?.uid || null, createdAt: serverTimestamp(),
    ...extra,
  };
}

// Supprime les zones de sort dont la durée est écoulée (appelé au passage de round
// par le MJ). Les zones sans expiration (posées hors combat) restent.
export function _vttExpireSpellZones(round) {
  if (!STATE.isAdmin) return;
  for (const [id, e] of Object.entries(_annotations)) {
    const d = e?.data;
    if (d?.type === 'spellzone' && d.expiresAtRound != null && round > d.expiresAtRound) {
      _annotations[id]?.shape?.destroy?.();
      delete _annotations[id];
      deleteDoc(_annotRef(id)).catch(() => {});
    }
  }
  VS.layers.draw?.batchDraw();
}

function _zoneCancel() { _zoneClear(); _vttReturnToActions(); }

const _CONE_DIRS = ['down', 'right', 'up', 'left'];
function _zoneRotate() {
  if (!_zoneCtx || _zoneCtx.placements.length >= _zoneCtx.limit) return;
  _zoneCtx.waiting = false;
  if (_zoneCtx.opt?.zoneShape === 'cone') {
    // Cône : on ne permute PAS la bounding-box (ça cassait la forme). On fait
    // tourner sa DIRECTION dans les 4 sens (l'apex reste du côté visé). Le 1er R
    // part du sens auto (lanceur→curseur), puis cycle.
    const cur = _zoneCtx.coneDirManual || _coneLayout(_zoneCtx.srcId, _zoneCtx.x, _zoneCtx.y, _zoneCtx.wPx, _zoneCtx.hPx).dir;
    _zoneCtx.coneDirManual = _CONE_DIRS[(_CONE_DIRS.indexOf(cur) + 1) % 4];
  } else {
    [_zoneCtx.wPx, _zoneCtx.hPx] = [_zoneCtx.hPx, _zoneCtx.wPx];
  }
  const zone = _zoneFootprint(_zoneCtx);
  _zoneCtx.x = Math.round((zone.x - zone.w / 2) / CELL) * CELL + zone.w / 2;
  _zoneCtx.y = Math.round((zone.y - zone.h / 2) / CELL) * CELL + zone.h / 2;
  _buildZonePreview();
  _showZoneHud();
}

// Le clic fige le placement. Un autre clic le remplace directement, y
// compris au toucher, sans exiger au préalable un mouvement de souris.
function _zoneClickAction(wp) {
  if (!_zoneCtx || _zoneCtx.placements.length >= _zoneCtx.limit) return;
  _zoneCtx.placed = false;
  _zoneUpdatePreview(wp);
  const { srcId, opt, placements, limit } = _zoneCtx;
  const src = VS.tokens[srcId]?.data;
  if (!src) return;
  const zone = _zoneFootprint(_zoneCtx);
  if (_zoneRange(src, opt, [zone]).tooFar) {
    showNotif('Cette case est hors de portée.', 'warning');
    return;
  }
  if (limit > 1) {
    placements.push(zone);
    _zoneCtx.placed = placements.length >= limit;
    _zoneCtx.waiting = !_zoneCtx.placed;
    _buildZonePreview();
  } else _zoneCtx.placed = true;
  _showZoneHud();
}

function _zoneUndoLast() {
  if (!_zoneCtx?.placements.length) return;
  const last = _zoneCtx.placements.pop();
  Object.assign(_zoneCtx, { x:last.x, y:last.y, waiting:false });
  _zoneCtx.placed = false;
  _buildZonePreview();
  _showZoneHud();
}
function _stageZonePieces(batch, srcId, opt, zones, undo) {
  const marker = _zoneMarkerOnly(opt);
  const kind = opt.mods?.invocation ? 'invocation' : 'sentinelle';
  const ids = [];
  for (const [idx, zone] of zones.entries()) {
    const ref = doc(marker ? _annotCol() : _toksCol());
    const data = marker ? _spellZoneData(srcId, opt, zone)
      : _summonData({ kind, srcId, opt, idx, col:Math.floor(zone.x / CELL), row:Math.floor(zone.y / CELL),
          durationTurns:opt.mods?.invocation?.duree || 2 });
    if (!data) throw new Error('Cet emplacement n’est plus disponible.');
    batch.set(ref, data);
    ids.push(ref.id);
  }
  if (marker) undo.createdAnnots = ids;
  else undo.createdTokens = ids;
}

async function _commitPlacement(src, opt, zones) {
  const srcId = src.id;
  const undo = _captureUndoSnapshot(srcId, []);
  const cast = _prepareDirectCast(src, opt, undo);
  if (!cast) return;
  try {
    _stageZonePieces(cast.batch, srcId, opt, zones, undo);
    const conditions = _casterConcentration(src,opt);
    if (conditions) cast.token.conditions = conditions;
    _zoneClear();
    if (!(await cast.commit())) return;
  } catch (error) {
    console.error('[vtt] placement du sort', error);
    showNotif('Placement refusé. Aucun emplacement ni coût enregistré.', 'error');
    return;
  }
  const live = _live(src);
  const label = plural(zones.length, opt.mods?.invocation ? 'invocation' : opt.mods?.sentinelle ? 'sentinelle' : 'zone');
  const message = `${label} placée${zones.length > 1 ? 's' : ''}`;
  showNotif(message, 'success');
  _emitCastFx(srcId, opt, _buildCastSigil(src, opt), [], zones);
  const statsDelta = _applyCastStatsDelta(src, opt);
  try {
    await _publishCombatLog({
      ..._statsLogMeta(opt), type:'cast', undo,
      ...(_hasStatsDelta(statsDelta) ? { statsDelta } : {}),
      ..._vttLogSourceFields(src),
      authorId:STATE.user?.uid || null,
      authorName:STATE.profile?.pseudo || STATE.profile?.prenom || STATE.user?.displayName || 'MJ',
      casterName:live.displayName ?? src.name, characterImage:_combatLogImage(live.displayImage),
      targetName:label, optLabel:opt.label, castEffect:message, createdAt:serverTimestamp(),
    });
  } catch (error) {
    console.warn('[vtt] journal du placement', error);
    showNotif('Placement effectué, mais non inscrit au journal.', 'warning');
  }
}

// Les clics, les rotations et le retrait ne changent que l'aperçu local.
// « Valider » ne complète jamais une série avec la zone sous la souris.
async function _zoneValidate() {
  if (!_zoneCtx) return;
  const {srcId, opt, placements} = _zoneCtx;
  const src = VS.tokens[srcId]?.data;
  if (!src || src.pageId !== VS.activePage?.id || !_canControlToken(src)) {
    _zoneClear();
    showNotif('Le lanceur n’est plus disponible.', 'warning');
    return;
  }
  if (_vttCooldownRemaining(src,opt) || _hasConditionEffect(src, 'cantCastSpells')) {
    showNotif('Le lanceur ne peut plus utiliser ce sort.', 'warning');
    return;
  }
  if (_zoneCtx.limit > 1 && (!placements.length || (opt._invSelIds && placements.length < _zoneCtx.limit))) {
    showNotif(placements.length ? 'Place les créatures restantes avant de valider.' : 'Clique sur la carte pour commencer.', 'info');
    return;
  }
  const zones = placements.length ? [...placements] : [_zoneFootprint(_zoneCtx)];
  const {distance,reach,tooFar} = _zoneRange(src, opt, zones);
  if (tooFar) {
    showNotif(`Zone hors de portée (${distance} cases · portée : ${reach})`, 'warning');
    return;
  }
  const targets = _zoneTargets(srcId, opt, zones);
  const marker = !!(_zoneMarkerOnly(opt) || opt.mods?.invocation || (opt.mods?.sentinelle && !targets.length));
  if (!marker && !targets.length) {
    showNotif('Aucune cible dans la zone. Modifie le placement.', 'info');
    _showZoneHud();
    return;
  }
  if (marker) return _commitPlacement(src, opt, zones);
  const zone = { placement:_zoneCtx, zones };
  _zoneClear();
  _mtPending = targets;
  _atkOptsCache[`${srcId}__${targets[0]}`] = [opt];
  _vttPickOpt(srcId, targets[0], 0, zone);
}

/** Construit la donnée du sceau {color,runes,category,melee,physical} depuis un
 *  sort du deck (sortIdx numérique), ou null si ce n'est pas un sort. Partagé
 *  entre le cast ciblé (_vttPickOpt) et le cast à zone (_zoneValidate). */
function _buildCastSigil(src, opt) {
  try {
    const char  = _characterForToken(src);
    const spell = (typeof opt.sortIdx === 'number') ? char?.deck_sorts?.[opt.sortIdx] : null;
    if (!spell) return null;
    const elem  = opt.enchantedElement || opt.element || spell.noyauTypeId || opt.damageTypeId || null;
    const color = (elem && getDamageTypeById(VS.damageTypes, elem)?.color) || opt.damageTypeColor || null;
    if (!color) return null;
    let cat = 'attack';
    if (opt.isHeal) cat = 'heal';
    else if (opt.mods?.invocation) cat = 'summon';
    else if (opt.mods?.affliction) cat = 'affliction';
    else if (opt.mods && (opt.mods.enchantArmeDmg || opt.mods.enchantToucher || opt.mods.enchantMove || opt.mods.enchantPieds || opt.mods.enchantGeneric)) cat = 'buff';
    return { color, runes: spell.runes || [], category: cat,
             melee: (parseInt(opt.portee) || 1) <= 1, physical: (elem === 'physique') };
  } catch { return null; }
}

/** Effet de cast À ZONE : projectile lanceur→centre, onde au centre, impacts sur
 *  les cibles touchées (sauf invocation). center/zonePx en coords Konva. */
// ── Effets de sort (sceau/impact/projectile) ────────────────────────────────
// Overlays DOM placés en coords LOGIQUES (comme les tokens) dans .vtt-sigil-layer ;
// ce calque suit en continu le transform du layer Konva (rAF tant qu'un effet est
// actif) → les effets restent ancrés sous les tokens au pan ET au zoom.
// Synchronise le transform du calque d'effets DOM sur celui du layer Konva, pour
// que les effets (sceau/impact/projectile) suivent pan ET zoom. Appelé à chaque
// effet (pose initiale) + abonné aux évènements de transform du stage (au montage,
// cf. l'abonnement après VS.stage = new K.Stage…).
function _syncSigilLayer() {
  const layer = VS.stage?.container()?.querySelector('.vtt-sigil-layer');
  if (!layer || !VS.stage) return;
  // Les effets sont exprimés dans les mêmes coordonnées monde que les tokens.
  // Copier directement le transform du stage évite les matrices intermédiaires
  // du layer, qui pouvaient dériver pendant un zoom centré sur le pointeur.
  const position = VS.stage.position();
  const scaleX = VS.stage.scaleX() || 1;
  const scaleY = VS.stage.scaleY() || scaleX;
  layer.style.transform = `translate(${position.x}px, ${position.y}px) scale(${scaleX}, ${scaleY})`;
}
function _ensureSigilSync() { _syncSigilLayer(); }

/** Données token depuis un id (clé directe ou recherche par data.id). */
function _tokenDataById(tokenId) {
  return (VS.tokens[tokenId]?.data) ? VS.tokens[tokenId].data
       : Object.values(VS.tokens).find(e => e?.data?.id === tokenId)?.data || null;
}
function _tokenFxIsVisible(tokenId) {
  if (STATE.isAdmin) return true;
  const entry = VS.tokens[tokenId]
    || Object.values(VS.tokens).find(e => e?.data?.id === tokenId);
  return !!entry?.shape?.isVisible();
}
/** Centre LOGIQUE d'un token (coords Konva) + taille de cellule logique. */
function _tokenLogicalCenter(data) {
  const c = _tokenCenter(data);
  const dims = _tokenDims(data);
  return { x: c.x, y: c.y, cellPx: Math.max(dims.w, dims.h) * CELL };
}

/** Effet de cast à ZONE : projectile lanceur→centre, onde, impacts (coords logiques). */
function _playZoneFx(srcId, center, zonePx, targetIds, color, physical, isSummon) {
  try {
    const cont = VS.stage?.container();
    const src = _tokenDataById(srcId);
    const srcVisible = src && _tokenFxIsVisible(srcId);
    const visibleTargets = (targetIds || []).filter(_tokenFxIsVisible);
    if (!srcVisible && !visibleTargets.length) return;
    if (srcVisible) {
      const sp = _tokenLogicalCenter(src);
      playProjectile(cont, sp.x, sp.y, center.x, center.y, { color, physical });
    }
    // Onde de zone (animation) : réservée au RECTANGLE. Les autres formes rendent
    // un contour lissé peu fidèle à la grille → on laisse l'empreinte EN CASES
    // (_playZoneCellImpact) porter le visuel exact.
    if ((zonePx?.shape || 'rect') === 'rect') {
      playTechniqueArea(cont, {
        x: center.x, y: center.y,
        width: Math.max(CELL, zonePx?.w || CELL),
        height: Math.max(CELL, zonePx?.h || CELL),
        shape: 'rect', color,
        label: zonePx?.label || 'Zone d’effet',
        cellSize: zonePx?.cellSize || CELL,
      });
    }
    playImpact(cont, center.x, center.y, Math.max(zonePx?.w || 0, zonePx?.h || 0, CELL) * 1.15, color);
    // Empreinte EN CASES qui s'estompe : montre à TOUS (le cast est diffusé) les
    // cases exactes touchées — même pour les sorts instantanés qui ne laissent pas
    // de marqueur persistant. Utilise le même prédicat que le ciblage.
    _playZoneCellImpact(zonePx, color);
    _ensureSigilSync();
    if (!isSummon) visibleTargets.forEach(tid => _playImpactForToken(tid, color));
  } catch (e) { console.warn('[zonefx]', e); }
}

// Une seule diffusion par lancement, même en Dispersion. "zone" reste
// lisible par les tables déjà ouvertes ; les suivantes voyagent dans le même
// événement. Les cases touchées et les impacts ne rejouent jamais le sceau.
function _playCastFx(fire) {
  const {tokenId, sigil, impColor, melee, physical, isSummon, selfAura, zone, cellsOnly} = fire;
  const targets = Array.isArray(fire.targets) ? fire.targets : [];
  _playSigilForToken(tokenId, sigil);
  if (zone) {
    const zones = Array.isArray(fire.additionalZones) ? [zone, ...fire.additionalZones] : [zone];
    for (const z of zones) {
      if (!z || ![z.x,z.y,z.w,z.h].every(Number.isFinite)) continue;
      if (cellsOnly) {
        if (_tokenFxIsVisible(tokenId)) _playZoneCellImpact(z, impColor);
      } else {
        _playZoneFx(tokenId, { x:z.x, y:z.y }, z, targets, impColor, !!physical, !!isSummon);
      }
    }
    if (!cellsOnly) return;
  }
  for (const id of targets) _playCastTargetFx(tokenId, id, impColor, !!melee, !!physical);
  if (selfAura) _playImpactForToken(tokenId, impColor);
}

function _emitCastFx(srcId, opt, sigil, targets = [], zones = null) {
  if (!sigil && !zones?.length) return;
  try {
    const heal = sigil?.category === 'heal' || opt.isHeal || opt.isRegen;
    const color = heal ? '#22c38e' : sigil?.color || getDamageTypeById(VS.damageTypes, opt.damageTypeId)?.color
      || opt.damageTypeColor || (opt.isCaSort ? '#4f8cff' : '#b47fff');
    const visual = zones?.map(z => ({...z, label:opt.label || 'Zone'})) || [];
    const uid = STATE.user?.uid;
    const fire = {
      tokenId:srcId, sigil:sigil || null, pageId:VS.activePage?.id || null,
      n:Math.max(Date.now(), (_seenSigilFire[uid] || 0) + 1),
      targets:targets.filter(id => id !== srcId), selfAura:targets.includes(srcId),
      impColor:color, melee:!heal && !!sigil?.melee, physical:!!sigil?.physical,
      ...(visual.length ? {
        zone:visual[0], additionalZones:visual.slice(1), cellsOnly:!!targets.length,
        isSummon:!!(opt.mods?.invocation || opt.mods?.sentinelle),
      } : {}),
    };
    _playCastFx(fire);
    if (!uid) return;
    _seenSigilFire[uid] = fire.n;
    // Un merge récursif conserverait la zone du sort précédent sur un jet ciblé.
    setDoc(_castingRef(uid), { sigilFire:fire, updatedAt:Date.now() }, { mergeFields:['sigilFire', 'updatedAt'] })
      .catch(error => console.warn('[vtt] diffusion de l’effet', error));
  } catch (error) { console.warn('[vtt] effet visuel de sort', error); }
}

/** Overlay Konva des cases d'une zone, qui apparaît puis s'estompe (~1,7 s). */
function _playZoneCellImpact(zonePx, color) {
  const K = window.Konva;
  if (!K || !VS.layers?.token || !zonePx) return;
  const w = zonePx.w || 0, h = zonePx.h || 0;
  if (w <= 0 || h <= 0) return;
  const g = new K.Group({ x: zonePx.x, y: zonePx.y, listening: false });
  for (const cell of _zoneCellRects(K, w, h, zonePx.shape || 'rect', zonePx.coneDir || 'down', {
    fill: (color || '#b47fff') + '5a', stroke: color || '#b47fff', strokeWidth: 2,
    shadowColor: color || '#b47fff', shadowBlur: 8, shadowOpacity: 0.6, listening: false,
  })) g.add(cell);
  VS.layers.token.add(g);
  VS.layers.token.batchDraw();
  g.to({ opacity: 0, duration: 1.7, easing: K.Easings.EaseIn, onFinish: () => g.destroy() });
}

// Sceaux déjà rejoués (par uid → dernier n) pour ne pas rejouer un même cast.
const _seenSigilFire = {};
const _seenTechniqueFire = {};

/** Joue le sceau runique sur un token (coords logiques → suit pan/zoom). */
function _playSigilForToken(tokenId, sigil) {
  if (!sigil || !_tokenFxIsVisible(tokenId)) return;
  const data = _tokenDataById(tokenId); if (!data) return;
  try {
    const lc = _tokenLogicalCenter(data);
    playSigil(VS.stage?.container(), lc.x, lc.y, lc.cellPx * 3, sigil);
    _ensureSigilSync();
  } catch (e) { console.warn('[sigil]', e); }
}
/** Effet de cast sur une cible : projectile (distance) ou frappe (CaC) + impact. */
function _playCastTargetFx(srcId, tid, color, melee, physical) {
  const tgt = _tokenDataById(tid); if (!tgt || !_tokenFxIsVisible(tid)) return;
  try {
    const cont = VS.stage?.container();
    const tp = _tokenLogicalCenter(tgt);
    const src = _tokenDataById(srcId);
    const srcVisible = src && _tokenFxIsVisible(srcId);
    if (!srcVisible) {
      _playImpactForToken(tid, color);
      return;
    }
    if (melee) {
      playSlash(cont, tp.x, tp.y, Math.max(60, tp.cellPx * 1.5), color);
    } else {
      const sp = _tokenLogicalCenter(src);
      playProjectile(cont, sp.x, sp.y, tp.x, tp.y, { color, physical });
    }
    _ensureSigilSync();
  } catch (e) { console.warn('[castfx]', e); }
  _playImpactForToken(tid, color);
}
/** Éclat d'impact coloré sur un token (coords logiques → suit pan/zoom). */
function _playImpactForToken(tokenId, color) {
  if (!color || !_tokenFxIsVisible(tokenId)) return;
  const data = _tokenDataById(tokenId); if (!data) return;
  try {
    const lc = _tokenLogicalCenter(data);
    playImpact(VS.stage?.container(), lc.x, lc.y, lc.cellPx * 1.6, color);
    _ensureSigilSync();
  } catch (e) { console.warn('[impact]', e); }
}

/** Géométrie logique de la zone d'une technique, alignée sur ses tests de cible. */
function _techniqueAreaFxData(technique, originId, srcId, opt) {
  const radius = Math.max(0, parseInt(technique?.blastRadius, 10) || 0);
  const source = _tokenDataById(srcId);
  const aim = _tokenDataById(originId);
  if (!radius || !source || !aim) return null;
  const shape = ['square', 'circle', 'line', 'cone'].includes(technique.areaShape)
    ? technique.areaShape : 'square';
  const type = getDamageTypeById(VS.damageTypes, technique.damageTypeId || opt?.damageTypeId);
  const common = {
    shape,
    color: type?.color || opt?.damageTypeColor || '#f97316',
    label: `${technique.icon || '💥'} ${technique.label || 'Zone d’effet'}`,
    sourceId: srcId,
    originId,
  };

  if (shape === 'square' || shape === 'circle') {
    const centerData = technique.areaOrigin === 'caster' ? source : aim;
    const dims = _tokenDims(centerData);
    const center = _tokenCenter(centerData);
    return {
      ...common,
      x: center.x,
      y: center.y,
      width: (dims.w + radius * 2) * CELL,
      height: (dims.h + radius * 2) * CELL,
      rotation: 0,
    };
  }

  const from = _tokenCenter(source), toward = _tokenCenter(aim);
  const dx = toward.x - from.x, dy = toward.y - from.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 0.001) return null;
  const ux = dx / distance, uy = dy / distance;
  const length = Math.max(CELL, radius * CELL);
  return {
    ...common,
    x: from.x + ux * length / 2,
    y: from.y + uy * length / 2,
    width: length,
    height: shape === 'cone' ? Math.max(CELL, length * 2) : CELL,
    rotation: Math.atan2(dy, dx) * 180 / Math.PI,
  };
}

function _playTechniqueAreaFx(areas = []) {
  if (!areas.length) return;
  const container = VS.stage?.container();
  if (!container) return;
  for (const area of areas) {
    if (!STATE.isAdmin && !_tokenFxIsVisible(area.originId) && !_tokenFxIsVisible(area.sourceId)) continue;
    playTechniqueArea(container, area);
  }
  _ensureSigilSync();
}

/** Rendu des lignes de ciblage distantes (broadcast Firestore). */
function _renderRemoteCastings(docs, prime = false) {
  if (!VS.layers.token) return;
  _clearRemoteLines();
  const myUid = STATE.user?.uid;
  docs.forEach(d => {
    const c = d.data();
    // Sceau runique diffusé : rejoué chez les autres au déclenchement (indépendant
    // des lignes de visée ; clé = n unique pour ne jouer qu'une fois par cast).
    const sf = c.sigilFire;
    if (sf && sf.n && sf.pageId === VS.activePage?.id && _seenSigilFire[d.id] !== sf.n) {
      _seenSigilFire[d.id] = sf.n;   // dédup par n : l'onglet du lanceur l'a déjà → ignoré
      // Amorce (1er snapshot) : on marque vu mais on NE rejoue PAS les anciens casts.
      if (!prime && Date.now() - sf.n < 30_000) _playCastFx(sf);
    }
    const tf = c.techniqueFire;
    if (tf && tf.n && tf.pageId === VS.activePage?.id && _seenTechniqueFire[d.id] !== tf.n) {
      _seenTechniqueFire[d.id] = tf.n;
      if (!prime && Date.now() - tf.n < 30_000) _playTechniqueAreaFx(Array.isArray(tf.areas) ? tf.areas : []);
    }
    if (!c.active || c.pageId !== VS.activePage?.id || d.id === myUid) return;
    const srcEntry = VS.tokens[c.srcId];
    if (!srcEntry || (!STATE.isAdmin && !srcEntry.shape?.visible())) return;
    (c.targets || []).forEach(tgtId => {
      const tgtEntry = VS.tokens[tgtId];
      if (!tgtEntry || (!STATE.isAdmin && !tgtEntry.shape?.visible())) return;
      const K = window.Konva;
      const s = _tokenCenter(srcEntry.data), t = _tokenCenter(tgtEntry.data);
      const line = new K.Line({
        points: [s.x, s.y, t.x, t.y],
        stroke: '#4f8cff', strokeWidth: 2,
        dash: [10, 6], lineCap: 'round',
        opacity: 0.55, listening: false, name: 'remote-mt-line', fromId:c.srcId, toId:tgtId,
      });
      VS.layers.token.add(line);
    });
  });
  VS.layers.token.batchDraw();
}

async function _vttRollAttack() {
  const ctx = _atkCtx; if (!ctx) return;
  const { srcId, tgtId, opt, lS, lT, allTargets } = ctx;
  const src = VS.tokens[srcId]?.data, tgt = VS.tokens[tgtId]?.data;
  const unavailable = id => {
    const data = VS.tokens[id]?.data;
    return !data || data.pageId !== VS.activePage?.id
      || (!STATE.isAdmin && (data.visible === false || !VS.tokens[id].shape?.visible()));
  };
  if (ctx.zone && src && !unavailable(srcId) && _canControlToken(src)) {
    const changed = _zoneHasChanged(ctx, src);
    if (changed) {
      _vttBackToAtk();
      showNotif(changed, 'warning');
      return;
    }
  }
  if (!src || !tgt || unavailable(srcId) || !_canControlToken(src) || unavailable(tgtId) || allTargets?.some(unavailable)) {
    showNotif('Le lanceur ou une cible n’est plus disponible sur cette scène.', 'warning');
    _vttCancelAtk();
    return;
  }
  const liveElement = attackEnchantment(opt, _attackElementOf(src));
  if ((liveElement?.id || null) !== (opt.enchantedElement || null)) {
    // L'élément change aussi les techniques disponibles et les résistances.
    _vttBackToAtk();
    showNotif("L’enchantement a changé. Vérifie le nouvel élément avant de lancer.", 'warning');
    return;
  }
  // Un joueur peut avoir déplacé un pion pendant l'ajustement des bonus.
  // Une zone est autorisée par son point de pose, pas par ses bords.
  if (!(opt.zoneW > 0 || opt.zoneH > 0) && !opt.targetSelf
      && (allTargets || [tgtId]).some(id => !_isAimTargetInRange(srcId, id, opt))) {
    _vttBackToAtk();
    return;
  }
  const remaining = _vttCooldownRemaining(src,opt);
  if (remaining > 0) {
    showNotif(`Sort en recharge (${plural(remaining,'tour')}).`, 'warning');
    _vttBackToAtk();
    return;
  }
  _ensureStatsActionId(opt);
  // Le panneau peut être resté ouvert pendant qu'un état a été appliqué :
  // revérifier l'interdiction au clic empêche de contourner Rage via une UI obsolète.
  if (opt?.sortIdx !== undefined && _hasConditionEffect(src, 'cantCastSpells')) {
    showNotif('🔥 Rage : impossible de lancer un sort.', 'error');
    _atkCtx = null;
    closeModalDirect();
    return;
  }
  // Provoqué : l'attaque doit inclure le porteur de l'aggro. Modale laissée
  // ouverte : le joueur/MJ peut annuler et viser la bonne cible.
  const _tauntMsg = _vttTauntBlockMessage(srcId, allTargets && allTargets.length ? allTargets : [tgtId], opt);
  if (_tauntMsg) { showNotif(_tauntMsg, 'error'); return; }
  const mode     = document.getElementById('atk-mode')?.value || 'normal';
  const bonusHit     = adjustment(document.getElementById('atk-bonus-hit'));
  const bonusDmg     = adjustment(document.getElementById('atk-bonus-dmg'));
  const bonusHitDice = adjustment(document.getElementById('atk-bonus-hit-dice'));
  const bonusDmgDice = adjustment(document.getElementById('atk-bonus-dmg-dice'));
  if (_syncResolutionCost()) return;
  let actionSimulation = null;
  try {
    actionSimulation = _vttResolveActionSimulation(ctx);
  } catch (error) {
    const message = error?.message || 'Valeurs du dé simulé invalides.';
    const status = document.querySelector('#modal-box [data-sim-status]');
    if (status) { status.textContent=message; status.dataset.tone='fail'; }
    else showNotif(message,'warning');
    document.querySelector('[data-atk-sim-fields] input:required:invalid')?.focus();
    return;
  }
  if (actionSimulation) opt._simulatedAction = true;
  else delete opt._simulatedAction;
  _atkCtx = null;
  _actModalReturn = null;
  closeModalDirect();
  // Couper la visée dès l’envoi, garder le bon pupitre. Une réponse réseau
  // tardive ne doit pas refermer l’action suivante ni changer le pion choisi.
  if (!VS.selected || VS.selected === srcId) _select(srcId, { quiet:true });

  // `let` : une technique « avec l'avantage seulement » est retirée au moment du
  // jet si le mode final n'est pas l'avantage (voir plus bas).
  let selectedTechniques = [ctx.weaponTechnique, ctx.damageTechnique].filter(Boolean);
  const _techniqueDefense = list => list.reduce(
    (total, technique) => total + Math.max(0, parseInt(technique?.defenseBonus, 10) || 0),
    0,
  );
  let techniqueDefenseBonus = _techniqueDefense(selectedTechniques);
  let techniqueAttackModifier = techniqueAccuracy(selectedTechniques);

  // Liste des cibles : multi si allTargets, sinon cible unique
  const targetIds = allTargets && allTargets.length > 0 ? allTargets : [tgtId];
  const primaryTargetSet = new Set(targetIds);
  // Capture aussi les victimes potentielles avant le jet : si l'explosion se
  // déclenche, l'annulation MJ pourra restaurer toutes leurs jauges.
  const potentialSplashTargetIds = [...new Set(selectedTechniques.flatMap(technique =>
    _vttTechniqueSplashTargets(technique, targetIds, srcId)
  ))].filter(id => !primaryTargetSet.has(id));

  // Snapshot pré-action pour l'annulation MJ (attaché aux logs de l'action).
  const _undoSnap = _captureUndoSnapshot(srcId, [...targetIds, ...potentialSplashTargetIds]);
  _undoSnap.turnUse = captureTurnUse(src,opt,VS.session);

  const authorName = STATE.profile?.pseudo||STATE.profile?.prenom||STATE.user?.displayName||'MJ';
  let _preAppliedCastStatsDelta = null;
  // Payeur du mana : selon la configuration de l'invocation, ses actions débitent
  // soit le token lui-même, soit le personnage qui l'a invoquée.
  const { character:_srcChar, token:_pmPayerToken, charId:_pmPayerCharId, npcId:_pmPayerNpcId } = _attackPayer(src);
  const _costRes = _optCostRes(opt);
  // Coût en PM porté par le token (invocation, créature à mana) et marquage de
  // l'action partent ensemble (Promise.all) : une seule écriture du lanceur.
  const _srcTokenUpdate = createPatchBatcher(patch => updateDoc(_tokRef(srcId), patch));
  const _deductCost = async (resource, amount, label = opt.label) => {
    const cost = Math.max(0, parseInt(amount, 10) || 0);
    if (cost <= 0 || resource === 'none') return;
    if (resource !== 'pm') {
      if (_pmPayerCharId) {
        await _spendCharSpellCost(_pmPayerCharId, resource, cost, src.id, label);
        return;
      }
      if (resource === 'pv') {
        const live = _live(src);
        await _setHp(src, Math.max(0, (live.displayHp ?? 0) - cost));
        return;
      }
      throw new Error(`La ressource ${_RES_LABEL[resource] || resource} n’est pas disponible pour ce lanceur.`);
    }
    if (_pmPayerToken) {
      const curPm = Math.max(0, _numOr(_pmPayerToken.pm, _numOr(_pmPayerToken.pmMax, 0)));
      const curCmb = Math.max(0, _numOr(_pmPayerToken.pmCombat, curPm));
      const patch = {
        pm: Math.max(0, curPm - cost),
        pmCombat: Math.max(0, curCmb - cost),
      };
      Object.assign(_pmPayerToken, patch);
      _patchShape(srcId);
      await _srcTokenUpdate(patch).catch(error => {
        Object.assign(_pmPayerToken, { pm: curPm, pmCombat: curCmb });
        _patchShape(srcId);
        throw error;
      });
      return;
    }
    if (_pmPayerCharId) {
      await _spendCharSpellCost(_pmPayerCharId, 'pm', cost, src.id, label);
      return;
    }
    if (_pmPayerNpcId) {
      const n = VS.npcs[_pmPayerNpcId];
      if (n) {
        const maxPm = _numOr(n.pmMax, _numOr(n.pm, 0));
        const curPm = _numOr(n.pmCurrent, maxPm);
        const nextPm = Math.max(0, curPm - cost);
        n.pmCurrent = nextPm;
        _patchEntityTokenShapes('npcId', _pmPayerNpcId);
        await updateDoc(_npcRef(_pmPayerNpcId), { pmCurrent: nextPm }).catch(error => {
          n.pmCurrent = curPm;
          _patchEntityTokenShapes('npcId', _pmPayerNpcId);
          throw error;
        });
      }
      return;
    }
    // Créature du bestiaire avec mana : déduit du token. `pm` = PM réels (vus du
    // MJ), `pmCombat` = suivi public pour l'estimation joueur (la jauge baisse).
    const _beastPmMax = _numOr(VS.bestiary[src.beastId]?.pmMax, 0);
    if (src.beastId && _beastPmMax > 0) {
      const curPm  = src.pm != null ? src.pm : _beastPmMax;
      const curCmb = src.pmCombat != null ? src.pmCombat : _beastPmMax;
      const patch = {
        pm: Math.max(0, curPm - cost),
        pmCombat: Math.max(0, curCmb - cost),
      };
      Object.assign(src, patch);
      _patchShape(srcId);
      await _srcTokenUpdate(patch).catch(error => {
        Object.assign(src, { pm: curPm, pmCombat: curCmb });
        _patchShape(srcId);
        throw error;
      });
    }
  };
  const _deductPm = () => _deductCost(_costRes, opt.pmCost, opt.label);
  const _techniqueCosts = () => selectedTechniques
    .filter(technique => technique.resourceType !== 'none' && technique.resourceCost > 0)
    .map(technique => ({
      resource: technique.resourceType,
      amount: Math.max(0, parseInt(technique.resourceCost, 10) || 0),
      label: technique.label,
    }));
  const _deductTechniqueCosts = async () => {
    // Séquentiel par intention : deux techniques peuvent débiter la même jauge.
    // Chaque dépense relit alors la valeur optimiste de la précédente.
    for (const cost of _techniqueCosts()) await _deductCost(cost.resource, cost.amount, cost.label);
  };
  const _deductAllCosts = async () => {
    await _deductPm();
    await _deductTechniqueCosts();
  };
  const _consumeItem = () => _spellConsumableConsume(_pmPayerCharId || _srcChar?.id, opt);
  const _markActionUsed = async () => {
    const combat = VS.session?.combat;
    const patch = _actionUsagePatch(src, opt);
    const round = effectRound(combat);
    const cooldowns = { ...(src.techniqueCooldowns || {}) };
    const combatKey = combat?.techniqueCombatKey || null;
    const combatUses = src.techniqueCombatKey === combatKey ? { ...(src.techniqueCombatUses || {}) } : {};
    const sessionKey = VS.session?.techniqueSessionKey || 'legacy';
    const sessionUses = src.techniqueSessionKey === sessionKey ? { ...(src.techniqueSessionUses || {}) } : {};
    let hasCooldown = false, hasCombatUses = false, hasSessionUses = false;
    for (const technique of selectedTechniques) {
      const key = _vttTechniqueKey(technique);
      if (combat?.active && technique.cooldownRounds > 0) {
        cooldowns[key] = round + technique.cooldownRounds;
        hasCooldown = true;
      }
      if (combat?.active && technique.usageScope === 'combat' && technique.maxUses > 0) {
        combatUses[key] = (parseInt(combatUses[key], 10) || 0) + 1;
        hasCombatUses = true;
      }
      if (technique.usageScope === 'session' && technique.maxUses > 0) {
        sessionUses[key] = (parseInt(sessionUses[key], 10) || 0) + 1;
        hasSessionUses = true;
      }
    }
    if (hasCooldown) patch.techniqueCooldowns = cooldowns;
    if (hasCombatUses) Object.assign(patch, { techniqueCombatKey: combatKey, techniqueCombatUses: combatUses });
    if (hasSessionUses) Object.assign(patch, { techniqueSessionKey: sessionKey, techniqueSessionUses: sessionUses });
    // ── Usage d'arme naturelle de créature (combat / recharge) ──
    // combat : incrémente le compteur par combat ; recharge : marque l'arme épuisée
    // (re-tirée au d6 en début de round, cf. vtt-combat-turns.js). Combat actif seul.
    if (combat?.active && opt.beastUsage && opt.beastUsage.k && opt.beastUsage.k !== 'volonte' && opt.id) {
      if (opt.beastUsage.k === 'combat') {
        const sameKey = src.beastCombatKey === combatKey;
        const uses = { ...(sameKey ? (src.beastCombatUses || {}) : {}) };
        uses[opt.id] = (parseInt(uses[opt.id], 10) || 0) + 1;
        Object.assign(patch, { beastCombatKey: combatKey, beastCombatUses: uses });
      } else if (opt.beastUsage.k === 'recharge') {
        patch.beastRecharge = { ...(src.beastRecharge || {}), [opt.id]: true };
      }
    }
    if (!Object.keys(patch).length) return;
    const counters = captureCounters(src,patch,VS.session);
    if (counters.length) _undoSnap.counters = counters;
    const stamped = _stampTurn(src, patch);
    const previous = Object.fromEntries(Object.keys(stamped).map(key => [key, src[key]]));
    Object.assign(src, stamped);
    if (VS.selected === src.id) _renderInspectorSoon();
    await _srcTokenUpdate(stamped).catch(error => {
      Object.assign(src, previous);
      if (VS.selected === src.id) _renderInspectorSoon();
      throw error;
    });
  };
  try {

    for (const technique of selectedTechniques) {
      // La modale est déjà fermée ici : transmettre explicitement la cible,
      // l'action et le mode évite de perdre l'avantage fourni par son debuff.
      if (!_vttTechniqueAvailability(technique, src, tgt, opt, mode).available) {
        showNotif(`⚠ ${technique.label} n’est plus disponible.`, 'error');
        return;
      }
    }

    // ── Combo Sort suspendu ──────────────────────────────────────────────
    // 1er cast : on STOCKE le sort (PM payé) sans exécuter l'effet. Une version
    // GRATUITE du sort apparaît alors directement dans la liste d'actions
    // (cf. hasSuspendedBuff dans _buildAttackOptions).
    // Cast de la version gratuite (le buff existe) : on consomme le buff puis on
    // laisse l'exécution onHit normale suivre — pas de re-suspension.
    if (opt.mods?.sortSuspendu) {
      const _suspMatch = (b) => b.type === 'suspended_spell'
        && ((b.spellId && opt.spellId) ? b.spellId === opt.spellId : b.sortIdx === opt.sortIdx);
      const alreadySuspended = (src.buffs || []).some(_suspMatch);
      if (!alreadySuspended) {
        await _deductPm();
        // Durée de stockage pilotée par le combo (2 tours + 2 par rune Durée),
        // indépendante de la durée d'effet du sort (qui est instantané : onHit).
        const graceTurns = opt.mods.sortSuspendu.graceTurns || 2;
        const round = effectRound(VS.session?.combat);
        const baseRound = Math.max(1, round);
        const sharedSusp = _buffShared(opt, srcId);
        const suspBuff = {
          ...sharedSusp,
          type: 'suspended_spell',
          sortIdx: opt.sortIdx ?? null,
          spellId: opt.spellId ?? null,   // id STABLE : survit au réordonnancement du Grimoire
          icon: '🔮',
          totalDuration: graceTurns,
          expiresAtRound: baseRound + graceTurns - 1,
        };
        const existing = (src.buffs || []).filter(b => !(b.type === 'suspended_spell' && b.sortLabel === opt.label));
        const previous = src.buffs || [];
        const buffs = [...existing, suspBuff];
        _vttPatchTokenOptimistically(srcId, { buffs });
        void updateDoc(_tokRef(srcId), { buffs }).catch(error => {
          _vttPatchTokenOptimistically(srcId, { buffs: previous });
          console.error('[vtt] sort suspendu non appliqué', error);
        });
        showNotif(`🔮 ${opt.label} suspendu — version gratuite dispo dans tes sorts (${graceTurns} tours)`, 'success');
        return;
      }
      // Version gratuite : retire le buff (consommé), puis l'effet onHit s'exécute
      // normalement (coût déjà 0). Pas de return → on continue le flux d'attaque.
      const remaining = (src.buffs || []).filter(b => !_suspMatch(b));
      const previous = src.buffs || [];
      _vttPatchTokenOptimistically(srcId, { buffs: remaining });
      void updateDoc(_tokRef(srcId), { buffs: remaining }).catch(error => {
        _vttPatchTokenOptimistically(srcId, { buffs: previous });
        console.error('[vtt] sort suspendu non consommé', error);
      });
    }

    // Une sentinelle qui touche un pion fait partie de ce jet et de son annulation.
    if (ctx.zone && opt.mods?.sentinelle) {
      const batch = writeBatch(db);
      _stageZonePieces(batch, srcId, opt, ctx.zone.zones, _undoSnap);
      await batch.commit();
    }

    // Aucun effet réseau avant contrôle des coûts, des cibles et du sort suspendu.
    if (!opt.mods?.bouclierReactif) _emitCastFx(srcId, opt, ctx.sigil, targetIds, ctx.zone?.zones);

    // ── Combo Coup de chance : applique le buff lucky_reroll à l'allié ciblé ──
    if (opt.mods?.coupChance) {
      const sourceWrites = Promise.all([_deductPm(), _consumeItem(), _markActionUsed()]);
      const sharedLuck = _buffShared(opt, srcId);
      const luckBuff = {
        ...sharedLuck,
        type: 'lucky_reroll',
        charges: opt.mods.coupChance.charges,
        icon: '🍀',
        totalDuration: null,
        expiresAtRound: null,
      };
      const appliedTargets = [];
      const buffWrites = [];
      for (const tid of targetIds) {
        const td = VS.tokens[tid]?.data;
        if (!td || td.type === 'enemy') continue;
        const existing = (td.buffs || []).filter(b => !(b.type === 'lucky_reroll' && b.sortLabel === opt.label));
        const previous = td.buffs || [];
        const buffs = [...existing, luckBuff];
        td.buffs = buffs;
        _patchShape(tid);
        buffWrites.push(updateDoc(_tokRef(tid), { buffs }).catch(error => {
          td.buffs = previous;
          _patchShape(tid);
          console.error('[vtt] Coup de chance non appliqué', error);
        }));
        appliedTargets.push(_live(td).displayName ?? td.name);
      }
      if (!appliedTargets.length) {
        await sourceWrites;
        showNotif('Choisis un allié pour Coup de chance.', 'error');
        return;
      }
      await _vttApplyCasterConcentration(srcId, opt);
      const targetsLabel = appliedTargets.join(', ');
      const logWrite = _publishCombatLog({
        ..._statsLogMeta(opt),
        type: 'cast',
        undo: _settledUndo(_undoSnap),
        ..._vttLogSourceFields(src),
        ..._vttLogSingleTargetFields(targetIds),
        authorId: STATE.user?.uid||null, authorName,
        casterName: lS.displayName??src.name,
        characterImage: _combatLogImage(lS.displayImage),
        targetName: targetsLabel,
        optLabel: opt.label, pmCost: opt.pmCost,
        castEffect: '🍀 1 relance automatique sur le prochain jet échoué',
        createdAt: serverTimestamp(),
      }).catch(()=>{});
      await Promise.all([sourceWrites, ...buffWrites, logWrite]);
      showNotif(`🍀 ${opt.label} → ${targetsLabel} — prochaine relance automatique prête`, 'success');
      return;
    }

    // ── Combo Arme invoquée : remplace temporairement l'arme principale ───
    // Le lanceur "manifeste" une arme magique (selon la matrice MJ de l'élément)
    // pour la durée du sort (2 tours par défaut). Pas de token séparé : le PJ utilise
    // simplement cette arme à la place de son équipement habituel pendant l'effet.
    if (opt.mods?.armeInvoquee) {
      const shared = _buffShared(opt, srcId);
      const arm    = getInvokedArm(_spellMatrices, opt.mods.armeInvoquee.elementId);
      const baseDmg = arm?.degats || '1d8';
      const nbP     = opt.mods.armeInvoquee.nbPuissance || 0;
      let armDice = baseDmg;
      if (nbP > 0) {
        const m = baseDmg.match(/^(\d+)(d\d+)(.*)$/i);
        armDice = m ? `${parseInt(m[1]) + nbP}${m[2]}${m[3]}` : `${baseDmg} +${nbP}d6`;
      }
      const wrBuff = {
        ...shared,
        type: 'weapon_replace',
        icon: '⚔️',
        weaponName:  arm?.weapon || 'Arme invoquée',
        weaponDice:  armDice,
        weaponRange: arm?.portee || 1,
        statToucher: arm?.statToucher || 'force',
        statDegats:  arm?.statDegats  || 'force',
        element:     opt.mods.armeInvoquee.elementId || null,
        note:        arm?.note || '',
      };
      const existing = (src.buffs || []).filter(b => !(b.type === 'weapon_replace' && b.sortLabel === opt.label));
      const previous = src.buffs || [];
      const buffs = [...existing, wrBuff];
      _vttPatchTokenOptimistically(srcId, { buffs });
      void updateDoc(_tokRef(srcId), { buffs }).catch(error => {
        _vttPatchTokenOptimistically(srcId, { buffs: previous });
        console.error('[vtt] arme invoquée non appliquée', error);
      });
      await _vttApplyCasterConcentration(srcId, opt);
      showNotif(`⚔️ ${wrBuff.weaponName} équipée (${armDice})`, 'success');
    }

    // ── Sorts sans jet d'attaque : d20 pour Réussite / Échec critique ────────
    // Enchantement, Protection (CA / réduction), utilitaires, régénération : pas
    // de CA visée (réussite dès 2), mais on lance quand même un d20 visible :
    //  • Échec critique (1 naturel) → le sort ÉCHOUE, le mana est tout de même perdu.
    //  • Réussite critique (20 nat, ou seuil abaissé par la rune Chance) → signalée.
    // (avantage/désavantage du lanceur pris en compte, relance chanceuse sur un 1.)
    let _enchD20 = null, _enchRC = false;
    // Réussite automatique (mjAutoHit) : pas de d20 → ni échec critique (buff raté,
    // objet consommé pour rien) ni réussite critique. L'enchantement s'applique.
    // Exclus : afflictions (la cible fait déjà son JS), bouclier réactif (lancé
    // depuis le chat) et actions d'objet hors enchantement (une potion ne rate pas).
    if (castNeedsRoll(opt) && !opt.autoHit) {
      const { mode:eMode } = resolutionMode(opt, mode, _conditionsAttackMods(src, null, opt));
      const eR1 = actionSimulation?.hit?.[0] ?? Math.floor(Math.random()*20)+1;
      const eR2 = eMode !== 'normal' ? (actionSimulation?.hit?.[1] ?? Math.floor(Math.random()*20)+1) : null;
      _enchD20 = eMode === 'adv' ? Math.max(eR1, eR2) : eMode === 'dis' ? Math.min(eR1, eR2) : eR1;
      const eLuck = actionSimulation ? null : await _consumeLuckyReroll(srcId, src, _enchD20, _enchD20 === 1);
      if (eLuck) _enchD20 = eLuck.d20;
      const eCritThreshold = _actionCritThreshold(src,opt);
      _enchRC = _enchD20 >= eCritThreshold;

      if (_enchD20 === 1) {
        // Échec critique : le sort ne se lance pas, mais le mana est perdu.
        const sourceWrites = Promise.all([_deductPm(), _consumeItem(), _markActionUsed()]);
        const failedStatsDelta = _applyCastStatsDelta(src, opt, {
          natural: _enchD20, result: _enchD20, fumble: true,
        });
        const ecTgt = targetIds.map(id => { const td = VS.tokens[id]?.data; return td ? (_live(td).displayName ?? td.name) : null; })
          .filter(Boolean).join(', ') || (lT?.displayName ?? tgt?.name ?? '');
        const logWrite = _publishCombatLog({
          ..._statsLogMeta(opt),
          type: 'cast', undo: _settledUndo(_undoSnap),
          ...(_hasStatsDelta(failedStatsDelta) ? { statsDelta: failedStatsDelta } : {}),
          ..._vttLogSourceFields(src),
          ..._vttLogSingleTargetFields(targetIds),
          authorId: STATE.user?.uid||null, authorName,
          casterName: lS.displayName??src.name,
          characterImage: _combatLogImage(lS.displayImage),
          targetName: ecTgt,
          optLabel: opt.label, pmCost: opt.pmCost,
          castD20: _enchD20, castIsCrit: false, castIsFumble: true, castEC: true,
          castEffect: `💔 Échec critique (d20 = 1) — sort raté${opt.pmCost>0?`, ${opt.pmCost} ${_RES_LABEL[_costRes]||'PM'} perdus`:''}`,
          createdAt: serverTimestamp(),
        }).catch(()=>{});
        await Promise.all([sourceWrites, logWrite]);
        showNotif(`💔 Échec critique ! ${opt.label} raté${opt.pmCost>0?` — ${opt.pmCost} ${_RES_LABEL[_costRes]||'PM'} perdus`:''}`, 'error');
        return;
      }
    }

    // ── Enchantements (Dégâts, État, Toucher, Déplacement, slots) : buffs / états sur alliés ──
    if (opt.mods?.enchantArmeDmg || opt.mods?.enchantPieds || opt.mods?.enchantGeneric
        || opt.mods?.enchantEtatId || opt.mods?.enchantToucher || opt.mods?.enchantMove) {
      const applied = await _vttApplyEnchantBuffs(srcId, allTargets && allTargets.length ? allTargets : [tgtId], opt);
      if (applied === false && opt.isEnchant) {
        showNotif("Aucun enchantement appliqué. Aucune ressource dépensée.", 'warning');
        return;
      }
      await _vttApplyCasterConcentration(srcId, opt);
    }

    // ── Afflictions : JS Sa de la cible, buff (DoT, débuff mouvement, etc.) sur échec ──
    if (opt.mods?.affliction) {
      if (opt.isCaSort || opt.isUtil) _preAppliedCastStatsDelta = _applyCastStatsDelta(src, opt, {
        natural: _enchD20, result: _enchD20, crit: _enchRC,
      });
      await _vttApplyAfflictions(srcId, allTargets && allTargets.length ? allTargets : [tgtId], opt, {
        undo: _undoSnap,
        statsDelta: _hasStatsDelta(_preAppliedCastStatsDelta) ? _preAppliedCastStatsDelta : null,
      });
      await _vttApplyCasterConcentration(srcId, opt);
    }

    // ── CA / Utilitaire : consommer PM, appliquer buff, loguer ─────────
    if (opt.isCaSort || opt.isUtil) {
      // Bouclier réactif (Réaction + Protection) : PAS de cast direct ni de buff
      // de CA. Il s'utilise en RÉACTION depuis le chat, sur le coup reçu à
      // annuler (bouton « 🛡 Annuler »). Les PM sont consommés à ce moment-là.
      if (opt.mods?.bouclierReactif) {
        showNotif('🛡 Bouclier réactif : clique « Annuler » sur le coup reçu dans le chat', 'info');
        return;
      }
      const sourceWrites = Promise.all([_deductPm(), _consumeItem(), _markActionUsed()]);
      const _utilStatsDelta = _preAppliedCastStatsDelta || _applyCastStatsDelta(src, opt, {
        natural: _enchD20,
        result: _enchD20,
        crit: _enchRC,
      });


      // Appliquer les buffs de Protection (CA et/ou Réduction) sur chaque cible
      const buffResults = [];
      const effectWrites = [];
      if (opt.isCaSort) {
        const applied = _vttApplyProtectionBuffs(srcId, targetIds, opt);
        effectWrites.push(...applied.writes);
        buffResults.push(...applied.names);
        if (buffResults.length) await _vttApplyCasterConcentration(srcId, opt);
      }

      const targetsLabel = targetIds
        .map(id => {
          const td = VS.tokens[id]?.data;
          return td ? (_live(td).displayName ?? td.name) : null;
        })
        .filter(Boolean)
        .join(', ') || (buffResults.length ? buffResults.join(', ') : (lT.displayName ?? tgt.name));

      // ── Construit un castEffect détaillé selon le type de sort ──
      let castEffect = opt.dice || '';
      const _STAT_LBL = { force:'For', dexterite:'Dex', constitution:'Con', intelligence:'Int', sagesse:'Sag', charisme:'Cha' };
      if (opt.isAffliction) {
        const statLbl = (_STAT_LBL[opt.afflictionSaveStat] || opt.afflictionSaveStat || 'Con').toUpperCase();
        if (opt.afflictionMode === 'etat' && opt.afflictionEtatId) {
          castEffect = `${_afflEtatLabel(opt.afflictionEtatId, opt.afflictionElement)} · JS ${statLbl} DD ${opt.afflictionDD}`;
        } else {
          castEffect = `🩸 DoT ${opt.afflictionDotFormula}/tour · JS ${statLbl} DD ${opt.afflictionDD}`;
        }
      } else if (opt.isRegen) {
        castEffect = `💚 Régénération ${opt.mods?.regeneration?.formula || opt.dice || '2d4/tour'}`;
      } else if (opt.isEnchant) {
        if (opt.enchantMode === 'etat' && opt.enchantEtatId) {
          const lib = CONDITION_BY_ID[opt.enchantEtatId];
          castEffect = `${lib ? `${lib.icon} ${lib.label}` : 'État'} (sans JS)`;
        } else if (opt.enchantMode === 'toucher') {
          castEffect = `🎯 +${opt.mods?.enchantToucher?.bonus ?? '?'} au toucher sur allié`;
        } else if (opt.enchantMode === 'deplacement') {
          castEffect = `👢 +${opt.mods?.enchantMove?.bonusCells ?? '?'} déplacement sur allié`;
        } else if (opt.enchantFormula) {
          castEffect = `⚔️ +${opt.enchantFormula} / arme alliée`;
        }
      }
      // Résultat du jet de cast (RC/EC) devant l'effet.
      if (_enchD20 != null) castEffect = `🎲 ${_enchD20}${_enchRC ? ' 💥 RC' : ''} · ${castEffect}`;

      // Log "cast" générique : sauté pour les afflictions (déjà loggées via
      // 'affliction-cast' AVANT, suivi du save log et de l'application).
      // Évite le doublon trompeur "Brulure activé!" qui suggère un succès
      // alors que le JS pourrait avoir réussi.
      if (!opt.isAffliction) {
        await Promise.all([sourceWrites, ...effectWrites, _publishCombatLog({
          ..._statsLogMeta(opt),
          type: 'cast',
          undo: _undoSnap,
          ...(_hasStatsDelta(_utilStatsDelta) ? { statsDelta: _utilStatsDelta } : {}),
          ..._vttLogSourceFields(src),
          ..._vttLogSingleTargetFields(targetIds),
          authorId: STATE.user?.uid||null, authorName,
          casterName: lS.displayName??src.name,
          characterImage: _combatLogImage(lS.displayImage),
          targetName: targetsLabel,
          optLabel: opt.label, pmCost: opt.pmCost,
          ...(_enchD20 != null ? { castD20: _enchD20, castIsCrit: _enchRC, castIsFumble: false } : {}),
          castEffect,
          ...(opt.isEnchant && opt.enchantElement ? { enchantElement:opt.enchantElement } : {}),
          createdAt: serverTimestamp(),
        }).catch(()=>{})]);
      } else {
        await Promise.all([sourceWrites, ...effectWrites]);
      }

      // Le proc immédiat de Régénération doit apparaître après l'annonce du sort
      // dans le chat, comme le DoT d'affliction.
      if (opt.mods?.regeneration) {
        await _vttApplyRegeneration(srcId, allTargets && allTargets.length ? allTargets : [tgtId], opt);
        await _vttApplyCasterConcentration(srcId, opt);
      }

      // Notif post-cast : neutre pour les afflictions (les notifs JS et effet
      // arrivent juste après dans _vttApplyAfflictions et indiquent le résultat)
      if (opt.isAffliction) {
        showNotif(`🪄 ${opt.label} lancé · résultat des JS ci-dessous`, 'info');
      } else {
        const buffInfo = opt.isCaSort ? ` (${_protBuffsLabel(opt.protBuffs || { ca: opt.caBonus ?? 2 })}${opt.sortDuree ? `, ${opt.sortDuree}t` : ''})`
                       : opt.isEnchant    ? ` · ${castEffect}`
                       : '';
        showNotif(`✨ ${opt.label} activé !${buffInfo}`, 'success');
      }
      return;
    }

    // ── Helper : formule de dés effective (bonus dés dégâts) ────────
    const _effectiveDmgDice = formula => {
      if (!bonusDmgDice) return formula;
      const p = _parseDice(formula);
      if (!p) return formula;
      const newN = Math.max(1, p.n + bonusDmgDice);
      return `${newN}d${p.sides}` + (p.mod !== 0 ? (p.mod > 0 ? `+${p.mod}` : `${p.mod}`) : '');
    };

    // ── Soin : d20 partagé (crit / fumble), puis roll appliqué à toutes les cibles ──
    // Le jet de toucher utilise la stat du sort (toucherStat override, sinon arme)
    // et se compare à un DD fixe de 2 — donc tout sauf un nat 1 passe.
    // L'intérêt : voir les crits (20 nat) qui maximisent le soin, et les fumbles (1 nat) qui ratent.
    const HEAL_DD = 2;
    if (opt.isHeal) {
      // Mode effectif : choix utilisateur + états du lanceur uniquement
      // (les états de la cible ne devraient pas affecter un soin)
      const hCondMods = _conditionsAttackMods(src, null, opt);
      // Recalculé au clic : un ennemi peut avoir bougé depuis l'ouverture de la modale.
      const hStyleMods = _combatStyleContext(src, tgt, opt).modifiers;
      const { mode:hMode } = resolutionMode(opt, mode, hCondMods, hStyleMods);
      const hAutomaticReasons = [...hCondMods.reasons, ...hStyleMods.reasons];
      const { first:hRoll1, second:hRoll2, natural:hNatural, extras:hExtraHitRolls, delta:hExtraHitSum } =
        accuracyRoll({ autoHit:opt.autoHit, mode:hMode, extra:bonusHitDice, simulation:actionSimulation });
      // Total : d20 + mod toucher + bonus set + bonus contextuel
      const hTouchMod = opt.toucherMod || 0;
      const hSetBon   = opt.toucherSetBonus || 0;
      let hD20 = hNatural;
      let hHitTotal = opt.autoHit ? null : hD20 + hTouchMod + hSetBon + bonusHit + hExtraHitSum;
      const hLuck = actionSimulation || opt.autoHit ? null : await _consumeLuckyReroll(srcId, src, hD20, hD20 === 1);
      if (hLuck) {
        hD20 = hLuck.d20;
        hHitTotal = hD20 + hTouchMod + hSetBon + bonusHit + hExtraHitSum;
      }
      // Combo Chance : élargit la plage critique (RC abaissé sur le sort)
      const hCritThreshold = _actionCritThreshold(src,opt);
      // Réussite automatique (mjAutoHit) : le soin réussit toujours — ni échec
      // critique (potion consommée pour rien) ni réussite critique.
      const hIsCrit   = !opt.autoHit && hD20 >= hCritThreshold;
      const hIsFumble = !opt.autoHit && hD20 === 1;

      const diceToRoll   = opt.rawDice || opt.dice;
      const effectiveDice = _effectiveDmgDice(diceToRoll);
      const healFixed    = _optionFixedBonus(opt) + bonusDmg;

      // PM toujours consommé (même sur échec critique) — le mana brûle quand on tente le sort
      const healSourceWrites = Promise.all([_deductPm(), _consumeItem(), _markActionUsed()]);

      // ── Échec critique : sort raté, aucun soin appliqué ─────────────
      if (hIsFumble) {
        const tgtNames = targetIds.map(tid => _live(VS.tokens[tid]?.data || {}).displayName).filter(Boolean).join(', ');
        // Stats : soin raté → compte quand même 1 sort lancé + PM (soin 0), réversible.
        const _healDelta = { chars: {} };
        const _healActor = _statsActor(src);
        if (_healActor.id && opt.countInStats !== false && opt._simulatedAction !== true) {
          accCastDelta(_healDelta, {
            casterId: _healActor.id, casterName: _healActor.name,
            spellName: opt.label || 'Soin', pm: ((opt.costRes||'pm')==='pm' ? (opt.pmCost||0) : 0), heal: 0,
            natural: hD20, result: hHitTotal, fumble: true,
          });
          applyStatsDelta(_healDelta, +1);
        }
        const logWrite = _publishCombatLog({
          ..._statsLogMeta(opt),
          type: 'attack', isHeal: true, isFumble: true, advMode: hMode, advAuto: hMode !== mode,
          advReasons: hMode !== mode ? hAutomaticReasons : null,
          undo: _settledUndo(_undoSnap),
          ...(_hasStatsDelta(_healDelta) ? { statsDelta: _healDelta } : {}),
          ..._vttLogSourceFields(src),
          authorId: STATE.user?.uid||null, authorName,
          attackerName: lS.displayName??src.name,
          characterImage: _combatLogImage(lS.displayImage),
          defenderName: tgtNames || (lT.displayName??tgt.name),
          optLabel: opt.label,
          hitD20: hD20, hitRoll1: hRoll1, hitRoll2: hRoll2,
          hitD20rolls: hLuck ? [hRoll1, ...(hRoll2 != null ? [hRoll2] : []), hLuck.reroll] : (hRoll2 != null ? [hRoll1, hRoll2] : null),
          hitToucherMod: hTouchMod, hitToucherSetBonus: hSetBon,
          hitToucherStatLabel: opt.toucherStatLabel || '',
          hitBonus: bonusHit, bonusHitDice: bonusHitDice || null,
          extraHitRolls: hExtraHitRolls.length ? hExtraHitRolls : null,
          hitTotal: hHitTotal, healDD: HEAL_DD,
          dmgTotal: 0, newHp: null, hpMax: null,
          dmgFormula: opt.dice, pmCost: opt.pmCost || 0,
          createdAt: serverTimestamp(),
        }).catch(()=>{});
        await Promise.all([healSourceWrites, logWrite]);
        showNotif(`💔 Échec critique (${hD20}) — sort raté, ${opt.pmCost||0} ${_RES_LABEL[_costRes]||'PM'} consommés`, 'error');
        return;
      }

      // ── Soin normal ou critique ────────────────────────────────────
      // Crit : relance tous les dés de l'action ; les bonus fixes ne sont pas relancés.
      // Si opt.mjAlwaysMax (flag MJ) : remplace le jet par la valeur max systématique
      let healRaw, healTotal;
      let healRollsDetail = null;
      let healCritRollsDetail = null;
      let healCritNormalMax = 0;
      if (opt.mjAlwaysMax) {
        // Valeur max garantie (potion 1d6+4 → toujours 10, etc.)
        const maxDice = _maxDice(effectiveDice);
        healRaw   = maxDice;
        healTotal = Math.max(1, maxDice + healFixed);
      } else if (hIsCrit) {
        const maxDice = _maxDice(effectiveDice);
        healCritNormalMax = maxDice + healFixed;
        const baseDet = actionSimulation
          ? _rollDiceDetailedWithValues(effectiveDice, actionSimulation.effect)
          : _rollDiceDetailed(effectiveDice);
        healRaw = baseDet.total;
        healRollsDetail = {
          rolls: baseDet.rolls, sides: baseDet.sides, mod: baseDet.mod,
          n: baseDet.n, formula: baseDet.formula,
        };
        const critDet = actionSimulation && !opt.mods?.chance
          ? _rollDiceDetailedWithValues(effectiveDice, actionSimulation.crit, { includeMod: false })
          : rollCriticalDiceDetailed(effectiveDice, { maximize: !!opt.mods?.chance });
        const critRoll = critDet.total;
        healCritRollsDetail = critDet?.rolls?.length ? {
          rolls: critDet.rolls, sides: critDet.sides, mod: critDet.mod,
          n: critDet.n, formula: critDet.formula,
        } : null;
        healTotal = Math.max(1, calcCriticalEffectTotal({
          baseRoll: healRaw,
          diceMax: maxDice,
          critRoll,
          fixedBonus: healFixed,
        }));
      } else {
        const det = actionSimulation
          ? _rollDiceDetailedWithValues(effectiveDice, actionSimulation.effect)
          : _rollDiceDetailed(effectiveDice);
        healRaw   = det.total;
        healRollsDetail = {
          rolls: det.rolls, sides: det.sides, mod: det.mod,
          n: det.n, formula: det.formula,
        };
        healTotal = Math.max(1, healRaw + healFixed);
      }

      // Appliquer à chaque cible
      const healResults = (await Promise.all(targetIds.map(async curTgtId => {
        const curTgtData = VS.tokens[curTgtId]?.data; if (!curTgtData) return null;
        const lCur = _live(curTgtData);
        if (opt.isMana) {
          // Régénération de PM : même montant, appliqué sur la réserve de PM.
          const { applied, cur, max, write: _write } = await _restoreTokenPm(curTgtData, healTotal, { deferWrite: true });
          return {
            name: lCur.displayName ?? curTgtData.name,
            applied,
            _write,
            isMana: true, newPm: cur, pmMax: max,
            characterId: curTgtData.characterId || null,
            npcId: curTgtData.npcId || null,
            beastId: curTgtData.beastId || null,
            summonOwnerCharId: curTgtData.summonOwnerCharId || null,
            summonInvId: curTgtData.summonInvId || null,
            tokenId: curTgtData.id || curTgtId,
            targetImage: _combatLogImage(lCur.displayImage),
          };
        }
        // Résolution autoritative : les estimations joueur ne doivent jamais
        // modifier la quantité réellement rendue à une créature.
        const hpMax = _effectiveTokenHpMax(curTgtData) ?? 20;
        const curHp = Math.max(0, Math.min(hpMax, _effectiveTokenHp(curTgtData) ?? hpMax));
        const newHp = Math.min(hpMax, curHp + healTotal);
        // Le journal public fera évoluer l'estimation propre à chaque joueur.
        // Ne pas enregistrer l'estimation d'un joueur sur le token partagé.
        const _write = _setHp(curTgtData, newHp);
        return {
          name: lCur.displayName ?? curTgtData.name,
          applied: Math.max(0, newHp - curHp),
          _write,
          newHp, hpMax,
          characterId: curTgtData.characterId || null,
          npcId: curTgtData.npcId || null,
          beastId: curTgtData.beastId || null,
          summonOwnerCharId: curTgtData.summonOwnerCharId || null,
          summonInvId: curTgtData.summonInvId || null,
          tokenId: curTgtData.id || curTgtId,
          targetImage: _combatLogImage(lCur.displayImage),
        };
      }))).filter(Boolean);
      const healTargetWrites = healResults.map(result => result._write).filter(Boolean);
      const cleanHealResults = healResults.map(({ _write, ...result }) => result);
      // soin RÉEL cumulé (hors surplus au-delà du max) pour les stats
      const _healActual = cleanHealResults.reduce((total, result) => total + (result.applied || 0), 0);
      // Statistiques (soin) : 1 sort lancé + PM + soin réel, réversible à l'annulation.
      const _healDelta = { chars: {} };
      const _healActor = _statsActor(src);
      if (_healActor.id && opt.countInStats !== false && opt._simulatedAction !== true) {
        accCastDelta(_healDelta, {
          casterId: _healActor.id, casterName: _healActor.name,
          spellName: opt.label || 'Soin', pm: ((opt.costRes||'pm')==='pm' ? (opt.pmCost||0) : 0),
          heal: opt.isMana ? 0 : _healActual, mana: opt.isMana ? _healActual : 0,
          natural: hD20, result: hHitTotal, crit: hIsCrit,
        });
        applyStatsDelta(_healDelta, +1);
      }

      const isMultiHeal = cleanHealResults.length > 1;
      // Payload commun pour le log (jet de toucher détaillé)
      const hitPayload = {
        autoHit: !!opt.autoHit, isCrit: hIsCrit, isFumble: false, advMode: hMode, advAuto: hMode !== mode,
        advReasons: hMode !== mode ? hAutomaticReasons : null,
        hitD20: hD20, hitRoll1: hRoll1, hitRoll2: hRoll2,
        hitD20rolls: hLuck ? [hRoll1, ...(hRoll2 != null ? [hRoll2] : []), hLuck.reroll] : (hRoll2 != null ? [hRoll1, hRoll2] : null),
        hitToucherMod: hTouchMod, hitToucherSetBonus: hSetBon,
        hitToucherStatLabel: opt.toucherStatLabel || '',
        hitBonus: bonusHit, bonusHitDice: bonusHitDice || null,
        extraHitRolls: hExtraHitRolls.length ? hExtraHitRolls : null,
        hitTotal: hHitTotal, healDD: HEAL_DD,
      };
      // Protection multi-modes : CA / Réduction posés sur les cibles soignées.
      const _healProt = opt.protBuffs ? _vttApplyProtectionBuffs(srcId, targetIds, opt) : null;
      if (_healProt?.names.length) {
        showNotif(`🛡 ${_protBuffsLabel(opt.protBuffs)} → ${_healProt.names.join(', ')}`, 'success');
        await _vttApplyCasterConcentration(srcId, opt);
      }

      let healLogWrite = Promise.resolve();

      if (isMultiHeal) {
        healLogWrite = _publishCombatLog({
          ..._statsLogMeta(opt),
          type: 'attack-multi', isHeal: true, isMana: !!opt.isMana,
          undo: _settledUndo(_undoSnap),
          ...(_hasStatsDelta(_healDelta) ? { statsDelta: _healDelta } : {}),
          ..._vttLogSourceFields(src),
          authorId: STATE.user?.uid||null, authorName,
          attackerName: lS.displayName??src.name,
          characterImage: _combatLogImage(lS.displayImage),
          optLabel: opt.label,
          ...hitPayload,
          dmgFormula: opt.dice, dmgRawDice: opt.rawDice||null,
          dmgEffectiveDice: bonusDmgDice ? effectiveDice : null,
          dmgFormulaBonus: opt.formulaFixedBonus??0,
          dmgStatMod: opt.dmgStatMod??null, dmgStatLabel: opt.dmgStatLabel??null,
          dmgMaitriseBonus: opt.maitriseBonus??0,
          dmgRaw: healRaw, dmgBonus: bonusDmg, dmgBonusDice: bonusDmgDice||null,
          dmgRollsDetail: healRollsDetail || null,
          critRollsDetail: healCritRollsDetail || null,
          critFormula: criticalEffectFormulaLabel(),
          ..._diceLogFields('dmg', healRollsDetail),
          ..._diceLogFields('crit', healCritRollsDetail),
          critNormalMax: healCritNormalMax || 0,
          healTotal,
          targets: cleanHealResults.map(r => ({ ...r, hit: true, halfDmg: false, dmgTotal: healTotal, targetCA: HEAL_DD })),
          createdAt: serverTimestamp(),
        }).catch(()=>{});
      } else {
        const r = cleanHealResults[0];
        if (r) {
          healLogWrite = _publishCombatLog({
            ..._statsLogMeta(opt),
            type:'attack', isHeal:true, isMana: !!opt.isMana,
            undo: _settledUndo(_undoSnap),
            ...(_hasStatsDelta(_healDelta) ? { statsDelta: _healDelta } : {}),
            ..._vttLogSourceFields(src),
            authorId: STATE.user?.uid||null, authorName,
            attackerName: lS.displayName??src.name,
            characterImage: _combatLogImage(lS.displayImage),
            defenderName: r.name,
            // Le portrait complet reste résolu depuis le token/la fiche au rendu.
            // Ne jamais embarquer une image data:/blob: dans le document de log.
            defenderImage: _combatLogImage(_live(tgt)?.displayImage || r.targetImage),
            defenderTokenId: r.tokenId || null,
            tokenId: r.tokenId || null,
            characterId: tgt?.characterId || null,
            npcId: tgt?.npcId || null,
            beastId: tgt?.beastId || null,
            summonOwnerCharId: r.summonOwnerCharId || tgt?.summonOwnerCharId || null,
            summonInvId: r.summonInvId || tgt?.summonInvId || null,
            optLabel: opt.label,
            ...hitPayload,
            dmgFormula: opt.dice, dmgRawDice: opt.rawDice||null,
            dmgEffectiveDice: bonusDmgDice ? effectiveDice : null,
            dmgFormulaBonus: opt.formulaFixedBonus??0,
            dmgStatMod: opt.dmgStatMod??null, dmgStatLabel: opt.dmgStatLabel??null,
            dmgMaitriseBonus: opt.maitriseBonus??0,
            dmgRaw: healRaw, dmgBonus: bonusDmg, dmgBonusDice: bonusDmgDice||null,
            dmgRollsDetail: healRollsDetail || null,
            critRollsDetail: healCritRollsDetail || null,
            critFormula: criticalEffectFormulaLabel(),
            ..._diceLogFields('dmg', healRollsDetail),
            ..._diceLogFields('crit', healCritRollsDetail),
            critNormalMax: healCritNormalMax || 0,
            dmgTotal: healTotal, newHp: r.newHp ?? null, hpMax: r.hpMax ?? null,
            newPm: r.newPm ?? null, pmMax: r.pmMax ?? null,
            createdAt: serverTimestamp(),
          }).catch(()=>{});
        }
      }
      await Promise.all([healSourceWrites, ...healTargetWrites, healLogWrite, ...(_healProt?.writes || [])]);
      if (hLuck) showNotif(`Coup de chance utilisé · relance ${hLuck.reroll} → ${hD20}`, 'success');
      return;
    }

    // ── Bouclier réactif : plus d'auto-blocage. L'attaque TOUCHE normalement ;
    // le porteur d'un bouclier adapté pourra ANNULER l'attaque depuis le chat
    // (rend les PV, consomme 1 charge, PM non remboursés) — cf.
    // _vttShieldCancelAttack. On ne garde que le rang de l'attaquant pour le log.
    const attackerRank = _attackerRank(src);
    const blockedTargets = new Set(); // conservé vide (isBlocked toujours false)

    // ── Mode effectif : combine choix utilisateur + états sur attaquant/cible ──
    // Règle D&D : avantage + désavantage = annulés (mode 'normal').
    // Le mode explicite du joueur est respecté mais peut être renforcé.
    const condMods = _conditionsAttackMods(src, tgt, opt);
    // Recalculé au clic : un ennemi peut avoir bougé depuis l'ouverture de la modale.
    const styleMods = _combatStyleContext(src, tgt, opt).modifiers;
    const { mode:effectiveMode } = resolutionMode(opt, mode, condMods, styleMods);
    const automaticReasons = [...condMods.reasons, ...styleMods.reasons];
    // Coup sournois exige une ouverture réellement fournie par le lanceur, la
    // cible ou le style. Choisir manuellement « Avantage » ne suffit pas ; choisir
    // « Désavantage » annule en revanche une ouverture existante.
    const techniqueMode = techniqueEligibilityMode({
      hasAdvantage: condMods.hasAdv || styleMods.hasAdv,
      hasDisadvantage: condMods.hasDis || styleMods.hasDis,
      requestedMode: mode,
    });
    const _inactiveTechniques = selectedTechniques.filter(
      technique => !techniqueActiveForMode(technique, techniqueMode),
    );
    if (_inactiveTechniques.length) {
      selectedTechniques = selectedTechniques.filter(technique => !_inactiveTechniques.includes(technique));
      techniqueDefenseBonus = _techniqueDefense(selectedTechniques);
      techniqueAttackModifier = techniqueAccuracy(selectedTechniques);
      showNotif(`${_inactiveTechniques.map(t => `${t.icon || '🎯'} ${t.label}`).join(', ')} : il faut l'avantage, attaque normale.`, 'warning');
    }
    // ── Attaque offensive — un seul roll d20, appliqué à chaque cible ──
    const { first:roll1, second:roll2, natural, extras:extraHitRolls, delta:extraHitSum } =
      accuracyRoll({ autoHit:opt.autoHit, mode:effectiveMode, extra:bonusHitDice, simulation:actionSimulation });
    let d20 = natural;
    const critThreshold = _actionCritThreshold(src,opt,selectedTechniques);
    let isCrit   = d20 >= critThreshold;
    let isFumble = d20 === 1;

    let luckUsed = false;
    let luckRerollValue = null;
    const atkBase  = opt.toucher !== null && opt.toucher !== undefined ? opt.toucher : (lS.displayAttack ?? 5);
    // Bonus de toucher d'enchantement (mode Toucher) — lu FRAIS sur le lanceur,
    // pas figé dans l'option (le buff peut avoir été posé après l'ouverture du panneau).
    const _touchBuff = _touchBuffOf(src);
    let hitTotal = opt.autoHit ? null : d20 + atkBase + bonusHit + extraHitSum + _touchBuff + techniqueAttackModifier;
    const rules      = opt.typeRules || {};
    const armorPen   = Number(rules.armorPen) || 0;
    const typeDmgBon = Number(rules.dmgBonus) || 0;
    // missEffect est résolu depuis la règle du type pour tous les attaquants :
    // personnage, PNJ ou créature du bestiaire. Un type marqué magique suffit à
    // qualifier une attaque élémentaire, même sans arme de PJ ni coût en mana.
    let   missEffect = _effectiveMissEffect(opt);
    // Règle générale : tout sort / compétence qui consomme du mana fait au moins
    // ½ dégâts (arrondi inf.) en cas d'échec. Si le type de dégâts définit déjà
    // 'half' ou 'full', on respecte (pas de cumul, on ne dégrade pas non plus).
    if (missEffect === 'none' && opt.pmCost > 0) missEffect = 'half';

    const targetCas = targetIds.map(curTgtId => {
      const curTgtData = VS.tokens[curTgtId]?.data;
      const lCurTgt = _live(curTgtData || {});
      const rawCA = lCurTgt.realDefense ?? lCurTgt.displayDefense ?? 10;
      const effectiveCA = armorPen > 0 ? Math.round(rawCA * (1 - armorPen / 100)) : rawCA;
      return combinedTechniqueTargetCA(effectiveCA, selectedTechniques);
    });
    const missesEveryTarget = targetCas.length
      ? targetCas.every(targetCA => hitTotal < targetCA)
      : false;
    const luckyReroll = actionSimulation || opt.autoHit ? null : await _consumeLuckyReroll(srcId, src, d20, !isCrit && (isFumble || missesEveryTarget));
    if (luckyReroll) {
      d20 = luckyReroll.d20;
      luckRerollValue = luckyReroll.reroll;
      isCrit   = d20 >= critThreshold;
      isFumble = d20 === 1;
      hitTotal = d20 + atkBase + bonusHit + extraHitSum + _touchBuff + techniqueAttackModifier;
      luckUsed = true;
    }

    const diceToRoll    = opt.rawDice || opt.dice;
    const effectiveDice = _effectiveDmgDice(diceToRoll);
    const dmgFixed      = _optionFixedBonus(opt);
    // Malus plat des techniques (Frappe maîtrisée, Broyeur) : le coup garde 1 dégât minimum.
    const techniqueDmgMalus = techniqueDamageMalus(selectedTechniques);
    const totalFixed  = dmgFixed + bonusDmg + typeDmgBon - techniqueDmgMalus;

    // ── Dés tirés UNE SEULE fois, partagés entre toutes les cibles ──────
    // On stocke aussi les rolls individuels pour affichage détaillé dans le log
    let sharedDmgRaw = 0, sharedDmgTotalHit = 0, sharedDmgTotalHalf = 0;
    let sharedCritNormalMax = 0, sharedCritRaw2 = 0, sharedCritFixed2 = 0;
    let sharedDmgRollsDetail = null; // { rolls:[3,5,2], sides:6, mod:0 } - rolls individuels
    let sharedCritRollsDetail = null;
    if (!isFumble && !opt.noDamage) {
      if (opt.mjAlwaysMax) {
        // Flag MJ : la formule de base tire toujours sa valeur max (potions, objets fixes).
        // Le crit ne s'applique pas — la valeur est déjà maximale.
        const maxDice = _maxDice(effectiveDice);
        sharedDmgRaw         = maxDice;
        sharedDmgRollsDetail = null;  // pas de rolls individuels en mode max
        sharedDmgTotalHit    = Math.max(1, maxDice + totalFixed);
      } else if (isCrit) {
        sharedCritNormalMax = _maxDice(effectiveDice) + totalFixed;
        const baseDet = actionSimulation
          ? _rollDiceDetailedWithValues(effectiveDice, actionSimulation.effect)
          : _rollDiceDetailed(effectiveDice);
        sharedDmgRaw = baseDet.total;
        sharedDmgRollsDetail = {
          rolls: baseDet.rolls, sides: baseDet.sides, mod: baseDet.mod,
          n: baseDet.n, formula: baseDet.formula,
        };
        const critDet = actionSimulation && !opt.mods?.chance
          ? _rollDiceDetailedWithValues(effectiveDice, actionSimulation.crit, { includeMod: false })
          : rollCriticalDiceDetailed(effectiveDice, { maximize: !!opt.mods?.chance });
        sharedCritRaw2 = critDet.total;
        sharedCritRollsDetail = critDet?.rolls?.length ? {
          rolls: critDet.rolls, sides: critDet.sides, mod: critDet.mod,
          n: critDet.n, formula: critDet.formula,
        } : null;
        sharedCritFixed2    = totalFixed;
        sharedDmgTotalHit   = calcCriticalEffectTotal({
          baseRoll: sharedDmgRaw,
          diceMax: _maxDice(effectiveDice),
          critRoll: sharedCritRaw2,
          fixedBonus: totalFixed,
        });
      } else {
        const det = actionSimulation
          ? _rollDiceDetailedWithValues(effectiveDice, actionSimulation.effect)
          : _rollDiceDetailed(effectiveDice);
        sharedDmgRaw      = det.total;
        sharedDmgRollsDetail = {
          rolls: det.rolls, sides: det.sides, mod: det.mod,
          n: det.n, formula: det.formula,
        };
        sharedDmgTotalHit = Math.max(1, sharedDmgRaw + totalFixed);
      }
      if (missEffect === 'half')  sharedDmgTotalHalf = Math.max(1, Math.floor(sharedDmgTotalHit / 2));
      else if (missEffect === 'full') sharedDmgTotalHalf = sharedDmgTotalHit;
    }
    // Arme naturelle utilitaire (`degats` vide) : aucun dégât de base (ni demi), même
    // après le plancher à 1. La frappe touche et ses effets d'impact s'appliquent quand
    // même (bloc riders séparé) ; seuls les dégâts de l'arme sont annulés.
    if (opt.noDamage) {
      sharedDmgRaw = 0; sharedDmgTotalHit = 0; sharedDmgTotalHalf = 0;
      sharedCritNormalMax = 0; sharedCritRaw2 = 0; sharedCritFixed2 = 0;
      sharedDmgRollsDetail = null; sharedCritRollsDetail = null;
    }

    // Chaque famille peut fournir une technique : une technique d'arme ET une
    // technique élémentaire peuvent donc être actives sur la même attaque.
    // Leurs dégâts sont tirés séparément afin que seule la technique portant
    // réellement une explosion propage sa propre part autour de la cible.
    const primaryOutcomes = new Map(targetIds.map(curTgtId => {
      const curTgtData = VS.tokens[curTgtId]?.data;
      if (!curTgtData || blockedTargets.has(curTgtId)) return [curTgtId, {
        hit: false, isCrit, isFumble, blocked: blockedTargets.has(curTgtId),
      }];
      const lCurTgt = _live(curTgtData);
      const rawCA = lCurTgt.realDefense ?? lCurTgt.displayDefense ?? 10;
      const effectiveCA = armorPen > 0 ? Math.round(rawCA * (1 - armorPen / 100)) : rawCA;
      const targetCA = combinedTechniqueTargetCA(effectiveCA, selectedTechniques);
      const hit = attackRollHitsTarget({ hitTotal, targetCA, autoHit: opt.autoHit, isCrit, isFumble });
      return [curTgtId, { hit, isCrit, isFumble, targetCA }];
    }));
    // Garde : chaque cible directe qui pare le coup par sa CA (jet < CA, hors
    // critique/maladresse/auto-touche) gagne +1 Garde si elle a la mécanique.
    if (!opt.autoHit && !isCrit && !isFumble) {
      for (const [curTgtId, oc] of primaryOutcomes) {
        if (oc.hit || oc.blocked || oc.targetCA == null) continue;
        if (hitTotal >= oc.targetCA) continue; // vrai blocage par la CA uniquement
        _awardGardeOnBlock(VS.tokens[curTgtId]?.data);
      }
    }
    const techniqueRolls = [];
    for (const technique of selectedTechniques) {
      const triggerOriginIds = targetIds.filter(id => techniqueTriggerApplies(technique, primaryOutcomes.get(id)));
      if (triggerOriginIds.length) {
        const damageDetails = [];
        let damageBonus = 0;
        const scalingStatModifier = _tokenStatMod(src, technique.scalingStat || 'force');
        const sourceLevel = Math.max(1, parseInt(
          _srcChar?.niveau ?? VS.npcs[src.npcId]?.niveau ?? VS.bestiary[src.beastId]?.niveau ?? src.summonLevel ?? 1,
          10,
        ) || 1);
        for (const term of weaponTechniqueDamageTerms(technique, effectiveDice, opt.dmgStatMod, {
          level: sourceLevel,
          masteryBonus: opt.maitriseBonus || 0,
          statModifier: scalingStatModifier,
        })) {
          if (Object.hasOwn(term, 'flat')) {
            damageBonus += term.flat;
            damageDetails.push({ rolls: [], mod: term.flat, total: term.flat, n: 0, sides: 0, kind: term.kind, formula: String(term.flat) });
            continue;
          }
          const det = _rollDiceDetailed(term.formula);
          damageBonus += Math.max(0, det.total);
          damageDetails.push({ ...det, kind: term.kind, formula: term.formula });
        }
        damageBonus = Math.max(0, damageBonus);
        if (isCrit && technique.criticalMode === 'double') damageBonus *= 2;
        techniqueRolls.push({ technique, damageBonus, damageDetails, triggerOriginIds });
      }
    }

    // L'explosion part uniquement des cibles principales pour lesquelles la
    // technique s'applique (touche, ou échec explicitement autorisé).
    // Les victimes secondaires partagent le jet de toucher initial, mais celui-ci
    // sera comparé séparément à leur propre CA lors de la résolution.
    const splashDamageByTarget = new Map();
    const splashTechniquesByTarget = new Map();
    for (const roll of techniqueRolls) {
      if ((parseInt(roll.technique?.blastRadius, 10) || 0) <= 0) continue;
      for (const originId of roll.triggerOriginIds) {
        const multiplier = techniqueOutcomeMultiplier(roll.technique, primaryOutcomes.get(originId));
        const damageBonus = Math.max(0, Math.floor(roll.damageBonus * multiplier));
        const splashIds = _vttTechniqueSplashTargets(roll.technique, [originId], srcId)
            .filter(id => !primaryTargetSet.has(id));
        for (const id of splashIds) {
          const previous = splashTechniquesByTarget.get(id) || [];
          const existing = previous.find(item => item.id === roll.technique.id && item.source === roll.technique._source);
          if (existing) {
            // Plusieurs zones identiques peuvent se recouvrir : une technique ne
            // frappe qu'une fois, avec le meilleur multiplicateur disponible.
            existing.damageBonus = Math.max(existing.damageBonus, damageBonus);
          } else {
            previous.push({
              id: roll.technique.id,
              source: roll.technique._source || 'weapon',
              icon: roll.technique.icon || '💥',
              label: roll.technique.label,
              damageBonus,
            });
          }
          splashTechniquesByTarget.set(id, previous);
          splashDamageByTarget.set(id, previous.reduce((total, item) => total + item.damageBonus, 0));
        }
      }
    }
    const splashTargetIds = [...splashDamageByTarget.keys()];
    const splashOutcomes = new Map(splashTargetIds.map(curTgtId => {
      const curTgtData = VS.tokens[curTgtId]?.data;
      if (!curTgtData) return [curTgtId, { hit: false, isCrit, isFumble, targetCA: null }];
      const lCurTgt = _live(curTgtData);
      const rawCA = lCurTgt.realDefense ?? lCurTgt.displayDefense ?? 10;
      const effectiveCA = armorPen > 0 ? Math.round(rawCA * (1 - armorPen / 100)) : rawCA;
      const targetCA = combinedTechniqueTargetCA(effectiveCA, selectedTechniques);
      const hit = attackRollHitsTarget({ hitTotal, targetCA, autoHit: opt.autoHit, isCrit, isFumble });
      return [curTgtId, { hit, isCrit, isFumble, targetCA }];
    }));
    const resolutionTargetIds = [...targetIds, ...new Set(splashTargetIds)];
    if (splashTargetIds.length) {
      const color = opt.damageTypeColor || '#f97316';
      splashTargetIds.filter(id => splashOutcomes.get(id)?.hit).forEach(id => _playImpactForToken(id, color));
    }

    // Montrer la zone réelle de chaque technique qui vient de se déclencher.
    // Les zones identiques (ex. origine « lanceur » en multicible) sont dédupliquées.
    const techniqueAreas = [];
    const techniqueAreaKeys = new Set();
    for (const roll of techniqueRolls) {
      if ((parseInt(roll.technique?.blastRadius, 10) || 0) <= 0) continue;
      for (const originId of roll.triggerOriginIds) {
        const area = _techniqueAreaFxData(roll.technique, originId, srcId, opt);
        if (!area) continue;
        const key = [area.shape, area.x, area.y, area.width, area.height, area.rotation, area.label].join('|');
        if (techniqueAreaKeys.has(key)) continue;
        techniqueAreaKeys.add(key);
        techniqueAreas.push(area);
      }
    }
    if (techniqueAreas.length) {
      _playTechniqueAreaFx(techniqueAreas);
      try {
        const uid = STATE.user?.uid;
        if (uid) {
          const n = Date.now();
          _seenTechniqueFire[uid] = n;
          setDoc(_castingRef(uid), {
            updatedAt: n,
            techniqueFire: { n, pageId: VS.activePage?.id || null, areas: techniqueAreas },
          }, { merge: true }).catch(() => {});
        }
      } catch (err) { console.warn('[vtt] effet visuel de technique', err); }
    }

    // ── Bonus dégâts depuis buff d'enchantement arme actif sur le lanceur ──
    // Règles :
    //  • S'applique aux Actions uniquement (attaques d'arme + sorts type 'action').
    //    Exclu : Actions Bonus, Réactions (actionType === 'bonus' / 'reaction')
    //  • Bonus appliqué UNIQUEMENT sur un coup réussi (pas sur les demi-dégâts).
    //  • Non cumulable : un seul buff dmg_bonus actif (le dernier appliqué wins,
    //    déjà garanti par _vttApplyEnchantBuffs qui retire les anciens).
    const _eligibleForEnchant = receivesOffensiveDamageBonus(opt);
    let buffDmgBonus = 0;
    const buffDmgNotes = [];
    let buffDmgDetail = null; // { formula, rolls, mod, total, sortLabel, element }
    if (_eligibleForEnchant && !isFumble) {
      const round_eff = effectRound(VS.session?.combat);
      const srcDmgCondition = _conditionDmgBonusOf(src, opt);
      const srcDmgBuff = (src.buffs || []).find(b =>
        b.type === 'dmg_bonus' && b.slot === 'arme'
        && effectIsActive(b, round_eff)
      );
      const srcDmgFormula = srcDmgCondition?.formula || srcDmgBuff?.formula;
      if (srcDmgFormula) {
        const det = _rollDiceDetailed(srcDmgFormula);
        if (det.total > 0) {
          buffDmgBonus = det.total;
          buffDmgDetail = {
            formula: srcDmgFormula,
            rolls: det.rolls, mod: det.mod, sides: det.sides,
            total: det.total,
            sortLabel: srcDmgCondition?.cond?.source || srcDmgBuff?.sortLabel || 'Enchantement',
            element: opt.enchantedElement || null,
          };
          // Affichage détaillé dans la notif : "+1d4(3) +2 = 5 (Boule de Feu)"
          const rollsStr = det.rolls.length ? `(${det.rolls.join(',')})` : '';
          const modStr = det.mod > 0 ? ` +${det.mod}` : det.mod < 0 ? ` ${det.mod}` : '';
          const icon = srcDmgCondition?.lib?.icon || srcDmgBuff?.icon || '⚔️';
          buffDmgNotes.push(`${icon} +${det.n}d${det.sides}${rollsStr}${modStr} = ${det.total} (${buffDmgDetail.sortLabel})`);
          sharedDmgTotalHit += det.total;
        }
      }
    }

    // ── Affaibli : malus de dégâts sur les coups réussis de l'attaquant ──
    // Un seul malus (le plus fort état actif), 1 dégât minimum. Soins exclus.
    let weakenDetail = null;
    if (!opt.isHeal && !isFumble && sharedDmgTotalHit > 0) {
      const weak = _activeConditionsOf(src).find(({ lib }) => lib?.effects?.dmgDealtMalus);
      if (weak) {
        const formula = weak.cond.dmgDealtMalusFormula || String(weak.lib.effects.dmgDealtMalus);
        const det = _rollDiceDetailed(formula);
        const cut = Math.min(Math.max(0, det.total), sharedDmgTotalHit - 1);
        if (cut > 0) {
          sharedDmgTotalHit -= cut;
          weakenDetail = { formula, rolls: det.rolls, mod: det.mod, sides: det.sides, total: cut, label: weak.lib.label, icon: weak.lib.icon };
          buffDmgNotes.push(`${weak.lib.icon || '🥀'} −${cut} (${weak.lib.label})`);
        }
      }
    }

    const sourceWritesDone = Promise.all([_deductAllCosts(), _consumeItem(), _markActionUsed()])
      .then(() => null, error => error);

    // ── Appliquer les HP + collecter résultats par cible ──────────────
    const targetResults = [];
    let deferredEffects = false;
    const targetWritePromises = [];
    const techniqueSaveLogs = [];
    const _statsDelta = { chars: {} };   // delta de stats accumulé (réversible à l'annulation)
    const _statsEnabled = opt.countInStats !== false && opt._simulatedAction !== true;
    const _atkActor = _statsActor(src);
    let _maxHit = 0;                      // plus gros coup de cette attaque (record, non réversible)
    let _beastDrainHeal = 0;              // soin cumulé par les effets d'arme « drain » de la créature (appliqué après la boucle)
    let _beastRiposteDmg = 0;             // dégâts de riposte (trait touchee) cumulés contre l'attaquant, appliqués après la boucle
    const _beastFxNotes = [];            // notes d'effets d'arme (ex. déplacement esquivé), versées dans modNotes après la boucle
    const _beastExplosions = [];         // créatures tombées à 0 avec trait `explose` → AoE jouée après la boucle
    for (const curTgtId of resolutionTargetIds) {
      const curTgtData = VS.tokens[curTgtId]?.data;
      if (!curTgtData) continue;
      const lCurTgt = _live(curTgtData);
      const isTechniqueSplash = !primaryTargetSet.has(curTgtId);

      // ⚠️ TOUJOURS la VRAIE CA (realDefense), JAMAIS l'estimation du joueur.
      // Si un joueur attaque, lCurTgt.displayDefense renverrait son estimation
      // (track.caEstimee) — ce qui fausserait le hit/miss. On utilise realDefense
      // qui contourne ce filtre d'affichage.
      const rawCA    = lCurTgt.realDefense ?? lCurTgt.displayDefense ?? 10;
      const effectiveCA = armorPen > 0 ? Math.round(rawCA * (1 - armorPen / 100)) : rawCA;
      const targetCA = isTechniqueSplash
        ? (splashOutcomes.get(curTgtId)?.targetCA ?? combinedTechniqueTargetCA(effectiveCA, selectedTechniques))
        : combinedTechniqueTargetCA(effectiveCA, selectedTechniques);
      // Bouclier réactif : annule complètement l'attaque (pas de touche, pas de demi-dégâts, pas de fumble visuel)
      const isBlocked = blockedTargets.has(curTgtId);
      const hit      = isBlocked
        ? false
        : isTechniqueSplash
          ? (splashOutcomes.get(curTgtId)?.hit ?? false)
          : (primaryOutcomes.get(curTgtId)?.hit ?? false);
      const halfDmg  = !isTechniqueSplash && !isBlocked && !hit && missEffect !== 'none' && !isFumble;
      const applicableTechniqueRolls = isTechniqueSplash
        ? techniqueRolls.map(roll => {
          if (!hit) return null;
          const detail = splashTechniquesByTarget.get(curTgtId)?.find(item => item.id === roll.technique.id && item.source === (roll.technique._source || 'weapon'));
          return detail ? { ...roll, damageBonus: detail.damageBonus } : null;
        }).filter(Boolean)
        : techniqueRolls.map(roll => {
          const multiplier = techniqueOutcomeMultiplier(roll.technique, primaryOutcomes.get(curTgtId));
          return multiplier > 0 ? { ...roll, damageBonus: Math.max(0, Math.floor(roll.damageBonus * multiplier)) } : null;
        }).filter(Boolean);
      const techniqueDamageForTarget = applicableTechniqueRolls.reduce((total, roll) => total + roll.damageBonus, 0);
      let dmgTotal   = isTechniqueSplash
        ? techniqueDamageForTarget
        : (hit ? sharedDmgTotalHit : halfDmg ? sharedDmgTotalHalf : 0) + techniqueDamageForTarget;
      const damageBeforeTargetConditions = dmgTotal;
      let interaction = null;

      // ── Bonus de dégâts subis depuis les états actifs de la cible (Marqué, etc.) ──
      // Roule la formule (ex: "1d6") par état. Appliqué sur hit ET demi-dégâts.
      const _condDmgNotes = [];
      const _condDmgDetails = [];
      if ((hit || halfDmg) && dmgTotal > 0) {
        for (const { lib } of _activeConditionsOf(curTgtData)) {
          const f = lib?.effects?.dmgTakenBonus;
          if (!f) continue;
          const det = _rollDiceDetailed(String(f));
          if (det.total > 0) {
            dmgTotal += det.total;
            _condDmgNotes.push(`+${det.total} ${lib.icon || ''} ${lib.label}`);
            _condDmgDetails.push({
              type: 'taken_bonus',
              formula: String(f),
              icon: lib.icon || '💢',
              label: lib.label || 'État',
              rolls: det.rolls || [],
              sides: det.sides || null,
              mod: det.mod || 0,
              total: det.total,
            });
          }
        }
      }

      // ── Réduction des dégâts subis depuis les états actifs (Pétrifié, etc.) ──
      // On prend la plus forte réduction parmi tous les états actifs (ne stack pas).
      if ((hit || halfDmg) && dmgTotal > 0) {
        let bestPct = 0; let bestLib = null;
        for (const { lib } of _activeConditionsOf(curTgtData)) {
          if (!conditionDamageReductionApplies(lib?.effects, opt.damageTypeId || 'physique')) continue;
          const p = lib?.effects?.dmgReductionPct || 0;
          if (p > bestPct) { bestPct = p; bestLib = lib; }
        }
        if (bestPct > 0) {
          const before = dmgTotal;
          dmgTotal = bestPct >= 100 ? 0 : Math.max(0, Math.floor(dmgTotal * (1 - bestPct / 100)));
          if (bestLib) {
            _condDmgNotes.push(`−${before - dmgTotal} ${bestLib.icon || '🛡'} ${bestLib.label} (${bestPct}%)`);
            _condDmgDetails.push({
              type: 'reduction_pct',
              icon: bestLib.icon || '🛡',
              label: bestLib.label || 'Réduction',
              pct: bestPct,
              before,
              total: before - dmgTotal,
              after: dmgTotal,
            });
          }
        }
      }

      const curHp = lCurTgt.displayHp ?? 20, hpMax = lCurTgt.displayHpMax ?? 20;
      let newHp = curHp;
      let hpBeforeApplied = curHp;
      let targetWrite = Promise.resolve();
      // Écriture des PV d'une créature du bestiaire, différée jusqu'au calcul des
      // états consommés par le coup : PV + états partent en UNE écriture du token
      // au lieu de deux (quota : chaque écriture est relue par chaque client).
      let deferredTokenHpWrite = null;
      // Valeur AVANT interaction du profil de la créature (pour log "10 → 5").
      const dmgPre = dmgTotal;
      let dmgReduction = 0;
      let dmgReductionLabel = null;
      let damageBreakdown = [];
      const techniqueReductionRatio = damageBeforeTargetConditions > 0
        ? Math.min(1, Math.max(0, dmgTotal / damageBeforeTargetConditions)) : 0;
      const techniquePieces = applicableTechniqueRolls.filter(roll => roll.damageBonus > 0).map(roll => ({
        roll,
        amount: Math.max(0, Math.floor(roll.damageBonus * techniqueReductionRatio)),
      }));
      const techniqueRawTotal = techniquePieces.reduce((total, piece) => total + piece.amount, 0);
      const rawDamagePieces = [
        ...(dmgTotal - techniqueRawTotal > 0 ? [{
          label: opt.label || 'Attaque',
          icon: opt.damageTypeIcon || '⚔️',
          damageTypeId: opt.damageTypeId || 'physique',
          amount: dmgTotal - techniqueRawTotal,
          source: 'attack',
        }] : []),
        ...techniquePieces.map(({ roll, amount }) => {
          const typeId = attackPieceType(opt, roll.technique.damageTypeId);
          const type = getDamageTypeById(VS.damageTypes, typeId);
          return {
            label: roll.technique.label,
            icon: type?.icon || roll.technique.icon || '🎯',
            damageTypeId: typeId,
            amount,
            source: 'technique',
          };
        }),
      ];
      // `formeRel` (créature uniquement) : relation de forme (Défenses) appliquée
      // APRÈS la relation de type, par pièce, sans toucher au chemin partagé perso.
      // `beastRd` (liste {v,t} des traits « rd » actifs de la créature cible) : réduction
      // plate par pièce, la plus forte applicable au type de la pièce (physique/magique).
      // Passée seulement pour une cible créature ; le chemin perso reste inchangé.
      const resolveDamagePieces = (profile, formeRel = '', extraPieces = [], beastRd = null) => {
        const pieces = extraPieces.length ? [...rawDamagePieces, ...extraPieces] : rawDamagePieces;
        if (!pieces.length) return dmgTotal;
        const isBeast = !!formeRel || Array.isArray(beastRd);
        damageBreakdown = pieces.map(piece => {
          const base = applyDamageTypeInteraction(piece.amount, piece.damageTypeId, profile);
          if (isBeast) {
            const rd = Array.isArray(beastRd) ? _beastRdForType(beastRd, piece.damageTypeId) : 0;
            const m = applyBeastMitigations(piece.amount, { typeInteraction: base.interaction, formeRel, rd });
            return { ...piece, resolved: m.dmgTotal, interaction: m.interaction || null };
          }
          return { ...piece, resolved: base.dmgTotal, interaction: base.interaction || null };
        });
        const meaningful = damageBreakdown.find(piece => piece.interaction && piece.interaction !== 'Normal');
        interaction = meaningful?.interaction || null;
        return damageBreakdown.reduce((total, piece) => total + piece.resolved, 0);
      };
      // ── Effets d'arme naturelle de créature à l'impact (bonus / drain) ──
      // Déclenchés uniquement sur un coup réussi (pas en demi-dégâts). double/max
      // lus des dés partagés ; marge = jet − CA (impossible en toucher auto).
      // `bonus` = pièce de dégâts supplémentaire (routée par type/forme) ; `drain`
      // = soin différé de l'attaquant, cumulé et appliqué après la boucle.
      const _bonusPieces = [];
      let _beastFired = [];
      if (hit && src?.beastId && Array.isArray(opt.beastEffets) && opt.beastEffets.length) {
        const _faces = sharedDmgRollsDetail?.rolls
          ? sharedDmgRollsDetail.rolls.map(v => ({ s: sharedDmgRollsDetail.sides, v }))
          : [];
        _beastFired = ridersFired(opt.beastEffets, {
          hit: true, crit: isCrit, faces: _faces,
          total: hitTotal, ca: targetCA, auto: !!opt.autoHit,
        });
        for (const r of _beastFired) {
          if (r.k !== 'bonus') continue;
          const det = _rollDiceDetailed(String(r.f || '1d6'));
          let amt = det.total;
          if (r.js?.stat) {
            const sv = _beastImpactSave(curTgtData, r.js.stat, r.js.dd);
            amt = sv.passed ? (r.js.ok === 'moitie' ? Math.floor(det.total / 2) : 0) : det.total;
          }
          if (amt > 0) {
            const tId = attackPieceType(opt, r.type);
            const dt  = getDamageTypeById(VS.damageTypes, tId);
            _bonusPieces.push({
              label: 'Effet d\'arme', icon: dt?.icon || '✨',
              damageTypeId: tId, amount: amt, source: 'beast_bonus',
            });
          }
        }
      }
      // ── Traits offensifs « Tant que… » de l'attaquant-créature (sur coup réussi) ──
      // `degats` → pièce bonus (portée+type) routée par les résistances de la cible.
      // `impact` → état appliqué à l'impact (converti en technique synthétique plus bas).
      let _beastAtkMods = null;
      if (hit && src?.beastId) {
        _beastAtkMods = _beastAtkTraitMods(src, curTgtData, opt);
        const _isMeleeAtk = (opt?.portee || 1) <= 1;
        for (const dg of (_beastAtkMods?.degats || [])) {
          if (!beastAttackScopeMatches(dg.portee, { isMelee: _isMeleeAtk })) continue;
          const det = _rollDiceDetailed(String(dg.f));
          if (det.total <= 0) continue;
          const tId = attackPieceType(opt, dg.type);
          const dt  = getDamageTypeById(VS.damageTypes, tId);
          _bonusPieces.push({
            label: 'Trait', icon: dt?.icon || '✨',
            damageTypeId: tId, amount: det.total, source: 'beast_trait_degats',
          });
        }
      }
      if (hit || halfDmg) {
        if (curTgtData.type === 'enemy' && curTgtData.beastId) {
          const bEnt    = VS.bestiary[curTgtData.beastId];
          // Relation de forme d'attaque de la créature (contact/distance/sort/zone/non magique).
          const _formeRel = formeDamageRel(bEnt?.formesAttaque, {
            isMelee: (opt?.portee || 1) <= 1,
            isSpell: opt?.sortIdx !== undefined,
            isMagicWeapon: !!opt?.isMagicWeapon,
            isZone: (opt?.zoneW > 0 || opt?.zoneH > 0),
          });
          // Traits « Tant que… » actifs de la créature (rd plate + seuil tout-ou-rien).
          const _traitMods = _beastSelfTraitMods(curTgtData);
          // Faiblesse d'Affliction : ×2 sur l'élément marqué (annule une résistance).
          dmgTotal      = resolveDamagePieces(withElementWeaknesses(bEnt, _tokenWeaknessTypes(curTgtData)), _formeRel, _bonusPieces, _traitMods?.rd || null);
          // Réduction de dégâts (buff de Protection) : 1 dégât minimum.
          const _buffRed = _tokenDamageReduction(curTgtData);
          if (dmgTotal > 0 && _buffRed.value > 0) {
            const beforeRed = dmgTotal;
            dmgTotal = Math.max(1, dmgTotal - _buffRed.value);
            dmgReduction = beforeRed - dmgTotal;
            dmgReductionLabel = _buffRed.label;
          }
          // Seuil d'encaissement (trait) : tout-ou-rien, appliqué EN DERNIER sur le total.
          if (dmgTotal > 0 && (_traitMods?.seuil || 0) > 0 && dmgTotal <= _traitMods.seuil) {
            dmgReduction += dmgTotal;
            dmgReductionLabel = [dmgReductionLabel, `Seuil ${_traitMods.seuil}`].filter(Boolean).join(' + ');
            dmgTotal = 0;
          }

          const realMax = _numOr(bEnt?.pvMax, 20);
          const realCur = curTgtData.hp !== null ? _numOr(curTgtData.hp, realMax) : realMax;
          hpBeforeApplied = realCur;
          // Plafonner par realMax pour éviter qu'une absorption (dmgTotal négatif)
          // ne soigne au-dessus du PV max de la créature.
          newHp = Math.max(0, Math.min(realMax, realCur - dmgTotal));
          // Compteur d'usages par combat de la créature (partagé riposte / zero / …).
          const _combatKey = VS.session?.combat?.techniqueCombatKey || null;
          const _combatActive = !!VS.session?.combat?.active;
          const _uses = { ...(curTgtData.beastTraitCombatKey === _combatKey ? (curTgtData.beastTraitUses || {}) : {}) };
          let _usesTouched = false;
          const _consumeUse = (u) => {           // true si l'usage est disponible (et le décompte)
            if (!_combatActive || u.usages == null) return true;
            const spent = parseInt(_uses[u.key], 10) || 0;
            if (spent >= u.usages) return false;
            _uses[u.key] = spent + 1; _usesTouched = true; return true;
          };
          // ── Déclencheur `zero` : survit (reste à 1 PV) / explose (AoE) ──
          // survit prioritaire (si dispo) : elle ne meurt pas → pas d'explosion.
          let _explodeAfter = null;
          if (newHp <= 0 && realCur > 0) {
            const _zero = beastZeroFx(bEnt?.traits);
            let _survived = false;
            if (_zero.survit && _consumeUse(_zero.survit)) {
              newHp = 1; _survived = true;
              _beastFxNotes.push(`✊ ${lCurTgt.displayName ?? curTgtData.name ?? 'Créature'} survit à 1 PV (${_zero.survit.nom || ''})`);
            }
            if (!_survived && _zero.explose && _consumeUse(_zero.explose)) _explodeAfter = _zero.explose;
          }
          if (_explodeAfter) _beastExplosions.push({ owner: curTgtData, explose: _explodeAfter });
          const playerEstimateMax = !STATE.isAdmin && lCurTgt.displayHpMax != null
            ? Math.max(0, Number(lCurTgt.displayHpMax) || 0)
            : null;
          const knownEstimate = VS.combatHpEstimates.get(curTgtData.id);
          const prevEst = knownEstimate?.current ?? playerEstimateMax;
          const estimateMax = knownEstimate?.max ?? playerEstimateMax ?? prevEst;
          const newEst = prevEst == null
            ? null
            : Math.max(0, Math.min(estimateMax, prevEst - dmgTotal));
          const previousEstimate=_patchEnemyHpEstimateOptimistically(curTgtData,newEst,estimateMax);
          _showAppliedHpDelta(curTgtData, realCur, newHp, STATE.isAdmin ? newHp : newEst);
          _patchHpOptimistically(curTgtData, newHp);
          // PV + « Inconscient » auto dans la même écriture du token (quota).
          const downedConds = _downedConditionsFor(curTgtData, newHp);
          const condsBeforeDowned = curTgtData.conditions;
          if (downedConds) curTgtData.conditions = downedConds;
          // Suivi des types de dégâts subis depuis le dernier tour : sert à bloquer la
          // régénération d'un trait `regen {sauf:[…]}`. Écrit seulement si la créature
          // a un tel trait (sinon aucun coût quota ajouté).
          let _dmgTypesPatch = null;
          if (dmgTotal > 0 && beastTurnRegen(bEnt?.traits).some(rg => rg.sauf.length)) {
            const _applied = (damageBreakdown || []).filter(p => p.resolved > 0).map(p => p.damageTypeId).filter(Boolean);
            if (_applied.length) {
              const _prev = Array.isArray(curTgtData.dmgTypesSinceTurn) ? curTgtData.dmgTypesSinceTurn : [];
              const _merged = Array.from(new Set([..._prev, ..._applied]));
              _dmgTypesPatch = { dmgTypesSinceTurn: _merged };
              curTgtData.dmgTypesSinceTurn = _merged;
            }
          }
          // Riposte (trait `touchee`) : sur un coup RÉUSSI, la créature blesse son
          // attaquant. Portée 'contact' = attaquant au corps à corps seulement. Usages
          // (par combat) décomptés sur le token (clé = combat courant), même écriture.
          if (hit && src?.id) {
            const _ripostes = beastRipostes(bEnt?.traits);
            if (_ripostes.length) {
              const _atkMelee = (opt?.portee || 1) <= 1;
              for (const rp of _ripostes) {
                if (rp.portee === 'contact' && !_atkMelee) continue;
                if (!_consumeUse(rp)) continue;           // épuisé ce combat
                const _det = _rollDiceDetailed(String(rp.f));
                if (_det.total > 0) {
                  _beastRiposteDmg += _det.total;
                  _beastFxNotes.push(`⚔️ Riposte ${_det.total} (${rp.nom || bEnt?.nom || 'créature'})`);
                }
              }
            }
          }
          // Patch d'usages unique (riposte + zero), même écriture que les PV.
          let _usePatch = null;
          if (_usesTouched) {
            _usePatch = { beastTraitCombatKey: _combatKey, beastTraitUses: _uses };
            curTgtData.beastTraitCombatKey = _combatKey;
            curTgtData.beastTraitUses = _uses;
          }
          deferredTokenHpWrite = {
            patch: { hp:newHp, ...(downedConds ? { conditions: downedConds } : {}), ...(_dmgTypesPatch || {}), ...(_usePatch || {}) },
            done: () => { if (downedConds) _notifyDowned(curTgtData, newHp); },
            fail: error => {
              curTgtData.hp=realCur;
              if (downedConds) curTgtData.conditions = condsBeforeDowned;
              _restoreEnemyHpEstimate(curTgtData,previousEstimate);
              _patchHpOptimistically(curTgtData,realCur);
              throw error;
            },
          };
        } else {
          // Le registre VTT contient aussi les personnages des autres joueurs.
          // STATE.characters peut être volontairement limité au compte courant :
          // il ne suffit donc pas pour défendre une cible secondaire d'AoE.
          const tgtChar = curTgtData.characterId
            ? (VS.characters?.[curTgtData.characterId]
              || STATE.characters?.find?.(x => x.id === curTgtData.characterId))
            : null;
          // Résistances / immunités / absorptions / faiblesses accordées par
          // l'équipement du personnage (non cumulable — cf. getCharDamageProfile).
          {
            // Profil d'équipement + faiblesses d'Affliction posées sur le token.
            const prof = withElementWeaknesses(tgtChar ? getCharFullDamageProfile(tgtChar) : null, _tokenWeaknessTypes(curTgtData));
            if (prof || _bonusPieces.length) {
              dmgTotal = resolveDamagePieces(prof, '', _bonusPieces);
            }
          }
          // Set Lourd : réduction plate par coup (sur des dégâts positifs uniquement —
          // une absorption rend des PV et ne doit pas être rognée).
          // Réduction : set Lourd + sort de Protection (cumulés), 1 dégât minimum.
          // Entre plusieurs sorts de réduction, seul le plus fort compte.
          if (dmgTotal > 0) {
            const setReduction = tgtChar ? (getArmorSetData(tgtChar).modifiers.damageReduction || 0) : 0;
            const _buffRed = _tokenDamageReduction(curTgtData);
            const reduction = setReduction + _buffRed.value;
            if (reduction > 0) {
              const beforeSet = dmgTotal;
              dmgTotal = Math.max(1, dmgTotal - reduction);
              dmgReduction = beforeSet - dmgTotal;
              dmgReductionLabel = [setReduction > 0 ? 'Set Lourd' : '', _buffRed.value > 0 ? _buffRed.label : ''].filter(Boolean).join(' + ');
            }
          }
          // Borne haute = hpMax pour qu'une absorption ne soigne pas au-delà du max.
          newHp = Math.max(0, Math.min(hpMax, curHp - dmgTotal));
          targetWrite = _setHp(curTgtData, newHp);
        }
      }

      // Les statistiques mesurent les PV réellement retirés, pas la valeur
      // théorique du jet au-delà de 0 PV (overkill). Le détail du jet reste
      // conservé séparément dans `dmgTotal` pour le journal de combat.
      const dmgApplied = appliedDamageAmount({ beforeHp: hpBeforeApplied, afterHp: newHp, rolledDamage: dmgTotal });

      // Drain d'arme naturelle : % des dégâts réellement infligés, cumulé sur les cibles.
      if (dmgApplied > 0 && _beastFired.length) {
        for (const r of _beastFired) {
          if (r.k === 'drain') _beastDrainHeal += Math.floor(dmgApplied * (r.pct || 50) / 100);
        }
      }

      // ── Statistiques de combat : accumule (écrit une fois après la boucle,
      //    stocké dans le log pour pouvoir l'annuler avec l'action) ──
      if (_statsEnabled) {
        accAttackDelta(_statsDelta, {
          attackerId:   _atkActor.id,
          attackerName: _atkActor.name,
          targetId:     curTgtData.characterId || null,
          targetName:   curTgtData.name || '',
          hit, crit: false, fumble: false,
          dmg: (hit || halfDmg) ? dmgApplied : 0,
          ko: (hpBeforeApplied > 0 && newHp <= 0),
          countAction: false,
        });
        if ((hit || halfDmg) && dmgApplied > _maxHit) _maxHit = dmgApplied;
      }
      // Record du plus gros coup REÇU par la cible (PJ).
      if (_statsEnabled && (hit || halfDmg) && dmgApplied > 0 && curTgtData.characterId)
        bumpBiggestTaken(curTgtData.characterId, curTgtData.name || '', dmgApplied);

      // ── États consommés au 1er coup (Marqué, etc.) : retire ceux dont
      //    l'effet `consumedByAttackAgainst` est activé après que les bonus
      //    de dégâts aient été appliqués. Faiblesse (`consumedByElementHit`) :
      //    consommée par le 1er coup (même demi-dégâts) portant son élément.
      //    Persistance immédiate.
      const _consumedNotes = [];
      if ((hit || halfDmg) && !isTechniqueSplash) {
        const hitTypes = new Set(rawDamagePieces.filter(p => p.amount > 0).map(p => p.damageTypeId));
        const isConsumedNow = c => {
          const eff = CONDITION_BY_ID[c.id]?.effects;
          return conditionConsumedByAttack(eff, { hit })
            || (!!eff?.consumedByElementHit && !!c.element && hitTypes.has(c.element));
        };
        const curConds = curTgtData.conditions || [];
        const remaining = [];
        for (const c of curConds) {
          const lib = CONDITION_BY_ID[c.id];
          if (isConsumedNow(c)) {
            _consumedNotes.push(`${lib?.icon || '🎯'} ${c.element ? _weaknessLabel(c.element) : lib?.label} consommé${c.element ? 'e' : ''}`);
          } else {
            remaining.push(c);
          }
        }
        if (remaining.length !== curConds.length) {
          // Le retrait (notamment Invisible après un coup reçu) doit être visible
          // immédiatement ; le snapshot Firestore ne fait ensuite que confirmer.
          _vttPatchTokenOptimistically(curTgtData.id, { conditions: remaining });
          if (deferredTokenHpWrite) {
            // Créature : `remaining` part avec les PV (Inconscient auto inclus, déjà
            // posé dans curTgtData.conditions avant le filtrage).
            deferredTokenHpWrite.patch.conditions = remaining;
          } else {
            targetWrite = targetWrite.then(async () => {
              // _syncDownedCondition peut avoir ajouté Inconscient entre-temps :
              // repartir de l'état le plus récent et ne retirer que les effets consommés.
              const currentConditions = curTgtData.conditions || [];
              const nextConditions = currentConditions.filter(c => !isConsumedNow(c));
              await updateDoc(_tokRef(curTgtData.id), { conditions: nextConditions }).catch(() => {});
            });
          }
        }
      }
      if (deferredTokenHpWrite) {
        const { patch, done, fail } = deferredTokenHpWrite;
        deferredTokenHpWrite = null;
        targetWrite = updateDoc(_tokRef(curTgtData.id), patch).then(done).catch(fail);
      }

      // Effets tactiques structurés : état (avec JS éventuel) et déplacement.
      // Le résultat est déterminé immédiatement pour que le journal ne dépende
      // pas de la latence Firestore ; la mutation reste chaînée après les PV.
      // ── Effets d'arme de créature à l'impact : état / poussée / attraction ──
      // Convertis en « techniques » synthétiques pour réutiliser le MÊME pipeline
      // (save, resistEtats avec avantage/désavantage, durée, déplacement, logs).
      // `bonus`/`drain` ont déjà été traités plus haut. Le save « annule » d'un
      // déplacement est pré-roulé ici (le pipeline applique le déplacement sans JS).
      const _beastSynthRolls = [];
      for (let i = 0; i < _beastFired.length; i++) {
        const r = _beastFired[i];
        if (r.k === 'etat' && r.etat) {
          _beastSynthRolls.push({ technique: {
            id: `beastfx_etat_${i}`, label: opt.label || 'Effet d\'arme',
            icon: CONDITION_BY_ID[r.etat]?.icon || '',
            conditionId: r.etat,
            conditionSaveStat: r.js?.stat || '', conditionSaveDC: r.js?.dd || 0,
            conditionDuration: r.duree || 1,
            forcedMovement: 'none', forcedMovementDistance: 0,
          } });
        } else if (r.k === 'pousse' || r.k === 'attire') {
          const mode = r.k === 'attire' ? 'pull' : 'push';
          const cases = Math.max(0, parseInt(r.cases, 10) || 0);
          if (!cases) continue;
          let moved = true;
          if (r.js?.stat) moved = !_beastImpactSave(curTgtData, r.js.stat, r.js.dd).passed;
          if (moved) {
            _beastSynthRolls.push({ technique: {
              id: `beastfx_mv_${i}`, label: opt.label || 'Effet d\'arme',
              icon: mode === 'pull' ? '🧲' : '💨',
              conditionId: '', forcedMovement: mode, forcedMovementDistance: cases,
            } });
          } else {
            _beastFxNotes.push(`${mode === 'pull' ? '🧲' : '💨'} ${lCurTgt.displayName ?? curTgtData.name ?? 'Cible'} résiste (${r.k === 'attire' ? 'attraction' : 'poussée'})`);
          }
        }
      }
      // Trait offensif `impact` : état appliqué par les coups, même pipeline que les
      // riders d'arme `etat` (save/resistEtats/durée/log). Portée respectée.
      if (_beastAtkMods?.impact?.length) {
        const _isMeleeAtk = (opt?.portee || 1) <= 1;
        _beastAtkMods.impact.forEach((im, i) => {
          if (!im.etat || !beastAttackScopeMatches(im.portee, { isMelee: _isMeleeAtk })) return;
          _beastSynthRolls.push({ technique: {
            id: `beasttr_impact_${i}`, label: opt.label || 'Trait',
            icon: CONDITION_BY_ID[im.etat]?.icon || '',
            conditionId: im.etat,
            conditionSaveStat: im.js?.stat || '', conditionSaveDC: im.js?.dd || 0,
            conditionDuration: im.duree || 1,
            forcedMovement: 'none', forcedMovementDistance: 0,
          } });
        });
      }
      const techniqueEffects = [];
      for (const roll of [...applicableTechniqueRolls, ..._beastSynthRolls]) {
        const technique = roll.technique;
        const lib = technique.conditionId ? CONDITION_BY_ID[technique.conditionId] : null;
        let applyCondition = false;
        if (lib) {
          const char = curTgtData.characterId
            ? (VS.characters?.[curTgtData.characterId] || STATE.characters?.find?.(item => item.id === curTgtData.characterId))
            : null;
          // Maîtrise d'état de la cible, perso ou créature (resistEtats), factorée.
          const resistance = etatResistanceEntry(curTgtData, lib.id, lib);
          const saveStat = technique.conditionSaveStat || lib.defaultSaveStat || '';
          const saveDC = Math.max(0, parseInt(technique.conditionSaveDC, 10) || parseInt(lib.defaultDC, 10) || 0);
          const immune = resistance?.k === 'imm';
          let passed = immune;
          let saveResult = null;
          if (!immune && saveStat && saveDC > 0) {
            const rollMode = _savingThrowRollMode(curTgtData, saveStat, resistance);
            const d1 = Math.floor(Math.random() * 20) + 1;
            const d2 = rollMode === 'advantage' || rollMode === 'disadvantage' ? Math.floor(Math.random() * 20) + 1 : null;
            const d20 = rollMode === 'advantage' ? Math.max(d1, d2) : rollMode === 'disadvantage' ? Math.min(d1, d2) : d1;
            // Bonus de sauvegarde accordé par un set d'armure actif (effet « save »).
            const setSaveBonus = char ? (getArmorSetData(char).modifiers.saveBonus?.[saveStat] || 0) : 0;
            const mod = _tokenStatMod(curTgtData, saveStat) + setSaveBonus;
            const total = d20 + mod;
            passed = d20 === 20 || (d20 !== 1 && total >= saveDC);
            saveResult = { saveStat, saveDC, d20, d20rolls: d2 == null ? null : [d1, d2], mod, total, rollMode };
            // Résistance légendaire : la créature cible transforme un JS raté en réussite.
            if (!passed) {
              const _lr = _beastLegendaryResistSave(curTgtData);
              if (_lr.flipped) {
                passed = true; saveResult.legendary = true;
                _beastFxNotes.push(_lr.note);
                targetWrite = targetWrite.then(() => updateDoc(_tokRef(curTgtData.id), _lr.patch));
              }
            }
          }
          applyCondition = !passed;
          techniqueEffects.push({
            type: 'condition', techniqueId: technique.id, icon: lib.icon || technique.icon || '✨',
            label: lib.label, applied: applyCondition, immune, ...(saveResult || {}),
          });
          if (saveResult || immune) {
            const tgtName = lCurTgt.displayName ?? curTgtData.name ?? 'Cible';
            techniqueSaveLogs.push({
              type: 'save', authorId: STATE.user?.uid || null, authorName,
              statsExcluded: !_statsEnabled,
              tokenName: tgtName, characterImage: lCurTgt.displayImage || null,
              ..._vttLogTargetFields(curTgtData),
              conditionLabel: `${lib.icon || '✨'} ${lib.label}`,
              sortLabel: technique.label, statLabel: statShort(saveResult?.saveStat || lib.defaultSaveStat || ''),
              mod: saveResult?.mod || 0, d20: saveResult?.d20 || null,
              d20rolls: saveResult?.d20rolls || null, rollMode: saveResult?.rollMode || 'normal',
              total: saveResult?.total || 0, dd: saveResult?.saveDC || technique.conditionSaveDC || lib.defaultDC || 0,
              passed, immune, createdAt: serverTimestamp(),
            });
          }
        }
        const moveDistance = technique.forcedMovement !== 'none'
          ? Math.max(0, parseInt(technique.forcedMovementDistance, 10) || 0) : 0;
        const movement = moveDistance > 0 ? {
          type:'movement', techniqueId:technique.id, icon:technique.forcedMovement === 'pull' ? '🧲' : '💨',
          label:technique.forcedMovement === 'pull' ? 'Attraction' : 'Repoussement',
          mode:technique.forcedMovement, distance:0, requested:moveDistance,
        } : null;
        if (movement) techniqueEffects.push(movement);
        if (applyCondition || moveDistance > 0) {
          deferredEffects = true;
          targetWrite = targetWrite.then(async () => {
            if (applyCondition) {
              const round = effectRound(VS.session?.combat);
              const consumed = !!lib.effects?.consumedByAttackAgainst;
              const duration = Math.max(1, parseInt(technique.conditionDuration, 10) || parseInt(lib.defaultDuration, 10) || 2);
              const before = curTgtData.conditions || [];
              const prepared = await _vttConditionsBeforeStateApplication({ ...curTgtData, conditions: before }, lib);
              const conditions = [...prepared.filter(condition => condition.id !== lib.id), {
                id: lib.id, appliedAt: Date.now(), appliedBy: srcId, source: technique.label,
                saveDC: technique.conditionSaveDC || lib.defaultDC || null,
                saveStat: technique.conditionSaveStat || lib.defaultSaveStat || null,
                expiresAtRound: consumed ? null : round + duration - 1,
                // Provoqué par une technique : l'attaquant porte l'aggro.
                ...(lib.effects?.tauntLock ? { aggroTokenId: srcId, aggroName: lS.displayName ?? src.name } : {}),
                ...(lib.effects?.dmgDealtMalus ? { dmgDealtMalusFormula: String(lib.effects.dmgDealtMalus) } : {}),
              }];
              _vttPatchTokenOptimistically(curTgtData.id, { conditions });
              await updateDoc(_tokRef(curTgtData.id), { conditions }).catch(error => {
                _vttPatchTokenOptimistically(curTgtData.id, { conditions: before });
                throw error;
              });
            }
            if (movement) {
              const { id, col, row } = curTgtData;
              const moved = await _vttApplyDeplacement(src, curTgtData, technique.forcedMovement, moveDistance);
              movement.distance = moved;
              // Deux techniques peuvent agir sur le même pion : conserver
              // son point de départ et la dernière case réellement atteinte.
              const st = _undoSnap.tokens[id];
              if (moved && st) {
                if (st.col == null) Object.assign(st,{col,row});
                st.landed = { col:curTgtData.col, row:curTgtData.row };
              }
            }
          });
        }
      }
      // ── DoT d'arme naturelle (venin, saignement) : un seul par cible (Q2) ──
      // Buff `type:'dot'` qui tick en début de round (vtt-combat-turns.js) et
      // remplace tout DoT existant. Save « annule » éventuel pré-roulé. Durée
      // bornée à round 1 min (comme _buffShared) pour éviter un tick perpétuel.
      const _beastDot = _beastFired.find(r => r.k === 'dot' && r.f);
      if (_beastDot) {
        let applyDot = true;
        if (_beastDot.js?.stat) applyDot = !_beastImpactSave(curTgtData, _beastDot.js.stat, _beastDot.js.dd).passed;
        if (applyDot) {
          const _dotRound = effectRound(VS.session?.combat);
          const _dotBase  = Math.max(1, _dotRound);
          const _dotDur   = Math.max(1, parseInt(_beastDot.duree, 10) || 3);
          const dotBuff = {
            type: 'dot', icon: '🩸', formula: String(_beastDot.f),
            sortLabel: opt.label || 'Venin',
            startRound: _dotRound, totalDuration: _dotDur,
            expiresAtRound: _dotBase + _dotDur - 1,
            casterId: srcId || null, countInStats: opt?.countInStats !== false,
            ...(_beastDot.type ? { element: _beastDot.type } : {}),
          };
          deferredEffects = true;
          targetWrite = targetWrite.then(async () => {
            const before = curTgtData.buffs || [];
            const next = [...before.filter(b => b.type !== 'dot'), dotBuff];
            _vttPatchTokenOptimistically(curTgtData.id, { buffs: next });
            await updateDoc(_tokRef(curTgtData.id), { buffs: next }).catch(error => {
              _vttPatchTokenOptimistically(curTgtData.id, { buffs: before });
              throw error;
            });
          });
          _beastFxNotes.push(`🩸 ${lCurTgt.displayName ?? curTgtData.name ?? 'Cible'} : DoT ${_beastDot.f}/tour`);
        } else {
          _beastFxNotes.push(`🩸 ${lCurTgt.displayName ?? curTgtData.name ?? 'Cible'} résiste (dégâts persistants)`);
        }
      }

      targetWritePromises.push(targetWrite);

      targetResults.push({
        name: lCurTgt.displayName ?? curTgtData.name ?? 'Cible', targetCA, hit, halfDmg,
        dmgTotal, dmgApplied, dmgPre, dmgReduction, dmgReductionLabel, newHp, hpMax, interaction,
        tokenId: curTgtData.id,   // pour l'annulation manuelle (bouclier réactif)
        shieldBlocked: isBlocked,
        techniqueDefenseBonus: isTechniqueSplash ? 0 : techniqueDefenseBonus,
        techniqueSplash: isTechniqueSplash,
        techniqueSplashDetails: isTechniqueSplash ? (splashTechniquesByTarget.get(curTgtId) || []) : null,
        techniqueEffects: techniqueEffects.length ? techniqueEffects : null,
        damageBreakdown: damageBreakdown.length ? damageBreakdown : null,
        condDmgNotes: _condDmgNotes, condDmgDetails: _condDmgDetails, consumedNotes: _consumedNotes,
        // Métadonnées pour le rendu côté joueur (estimation CA, portrait)
        beastId: curTgtData.beastId || null,
        npcId:   curTgtData.npcId   || null,
        characterId: curTgtData.characterId || null,
        summonOwnerCharId: curTgtData.summonOwnerCharId || null,
        summonInvId: curTgtData.summonInvId || null,
        targetImage: _combatLogImage(lCurTgt.displayImage),
        _data: curTgtData,
      });
    }

    // Les cibles sont indépendantes : leurs mises à jour partent ensemble. On
    // garde immédiatement un gestionnaire d'erreur, puis le journal peut être
    // créé pendant que Firestore termine les jauges.
    const targetWritesDone = Promise.all(targetWritePromises)
      .then(() => null, error => error);

    // Un seul d20 a été lancé pour toute l'action, même si elle touche plusieurs
    // cibles. Les impacts ont été comptés séparément dans la boucle ci-dessus.
    // La touche automatique n'utilise pas le d20 technique : seuls les impacts comptent.
    if (_statsEnabled && !opt.autoHit && targetResults.length) {
      accAttackDelta(_statsDelta, {
        attackerId: _atkActor.id,
        attackerName: _atkActor.name,
        hit: targetResults.some(r => r.hit),
        crit: isCrit,
        fumble: isFumble,
        roll: d20,
        result: hitTotal,
      });
    }


    // ── Combos post-attaque (Lacération, Déplacement, Drain, Concentration) ──
    const _mods = opt.mods || null;
    const modNotes = []; // notes textuelles pour la notif/log
    if (_beastFxNotes.length) modNotes.push(..._beastFxNotes);
    // Explosions (trait `explose`) des créatures tombées à 0 : AoE autour d'elles.
    if (_beastExplosions.length) {
      const _expRound = effectRound(VS.session?.combat);
      for (const { owner, explose } of _beastExplosions) {
        const _n = await _vttBeastAoe(owner, explose, _expRound, { damageSave: true, label: 'explosion', icon: '💥' });
        if (_n && _n.length) modNotes.push(..._n);
      }
    }
    const concentrationLogs = [];

    // ── États post-attaque : invisibilité consommée + contrecoup de technique ──
    // Une attaque portée dissipe les états qui le demandent (Invisible). Sur un
    // raté de Coup sournois, À découvert reste posé jusqu’au prochain tour.
    let techniqueBacklashNote = null;
    const _baseRoundBk = effectRound(VS.session?.combat);
    const _missedAll = !opt.autoHit && [...primaryOutcomes.values()].every(outcome => !outcome.hit);
    const sourcePatch = {};
    let sourceConditions = [...(src.conditions || [])];
    let sourceConditionsChanged = false;
    const attackConsumedConditions = sourceConditions.filter(
      condition => conditionConsumedByAttack(CONDITION_BY_ID[condition.id]?.effects, { attacker: true }),
    );
    if (attackConsumedConditions.length) {
      const consumedIds = new Set(attackConsumedConditions.map(condition => condition.id));
      sourceConditions = sourceConditions.filter(condition => !consumedIds.has(condition.id));
      sourceConditionsChanged = true;
      modNotes.push(...attackConsumedConditions.map(condition => {
        const lib = CONDITION_BY_ID[condition.id];
        return `${lib?.icon || '✨'} ${lib?.label || condition.id} dissipé`;
      }));
    }
    if (_missedAll) {
      const caMalus = selectedTechniques.reduce((max, t) => Math.max(max, parseInt(t.missSelfCaMalus, 10) || 0), 0);
      const condIds = [...new Set(selectedTechniques.map(t => t.missSelfConditionId).filter(id => id && CONDITION_BY_ID[id]))];
      const label = selectedTechniques.find(t => t.missSelfCaMalus || t.missSelfConditionId)?.label || 'Technique';
      const notes = [];
      if (caMalus > 0) {
        const sortLabel = `Contrecoup · ${label}`;
        sourcePatch.buffs = [...(src.buffs || []).filter(b => !(b.type === 'ca' && b.sortLabel === sortLabel)), {
          type: 'ca', bonus: -caMalus, startRound: _baseRoundBk, totalDuration: 1, expiresAtRound: _baseRoundBk,
          sortLabel, icon: '💢',
        }];
        notes.push(`CA −${caMalus}`);
      }
      if (condIds.length) {
        sourceConditions = [...sourceConditions.filter(c => !condIds.includes(c.id)), ...condIds.map(id => ({
          id, appliedAt: Date.now(), appliedBy: srcId, source: label, saveDC: null, saveStat: null,
          expiresAtRound: _baseRoundBk,
        }))];
        sourceConditionsChanged = true;
        notes.push(...condIds.map(id => `${CONDITION_BY_ID[id].icon} ${CONDITION_BY_ID[id].label}`));
      }
      if (notes.length) {
        techniqueBacklashNote = `${label} raté : ${notes.join(' · ')} jusqu'à la fin du round`;
        modNotes.push(`💢 ${techniqueBacklashNote}`);
      }
    }
    if (sourceConditionsChanged) sourcePatch.conditions = sourceConditions;
    if (Object.keys(sourcePatch).length) {
      _vttPatchTokenOptimistically(srcId, sourcePatch);
      updateDoc(_tokRef(srcId), sourcePatch).catch(error => console.error('[vtt] états post-attaque', error));
    }
    // Une technique peut changer une condition ou la case après l'impact.
    // Les attaques sans effet différé gardent leur publication immédiate.
    if (deferredEffects) await targetWritesDone;
    if (_techniqueCosts().length) await sourceWritesDone;

    // Remonte dans modNotes les effets liés aux états (dégâts bonus + consommations)
    for (const r of targetResults) {
      if (r.condDmgNotes?.length) {
        for (const n of r.condDmgNotes) modNotes.push(`💢 ${n} → ${r.name}`);
      }
      if (r.consumedNotes?.length) {
        for (const n of r.consumedNotes) modNotes.push(n + ` (${r.name})`);
      }
      for (const effect of r.techniqueEffects || []) {
        if (effect.type === 'condition') {
          modNotes.push(effect.immune
            ? `🛡 ${r.name} immunisé à ${effect.label}`
            : effect.applied ? `${effect.icon} ${effect.label} appliqué à ${r.name}` : `🛡 ${r.name} résiste à ${effect.label}`);
        } else if (effect.type === 'movement') {
          const detail = effect.distance ? plural(effect.distance, 'case') : 'mouvement bloqué';
          modNotes.push(`${effect.icon} ${r.name} : ${effect.label.toLowerCase()} · ${detail}`);
        }
      }
    }

    // ── JS Concentration auto : buffs canalisés + états de type Concentré.
    const concentrationResults = await Promise.all(targetResults.map(async (r, index) => {
      if (!(r.hit || r.halfDmg) || r.dmgTotal <= 0 || !r._data) return [];
      if (!_hasActiveConcentration(r._data)) return [];
      await targetWritePromises[index];
      return _vttTriggerConcentrationSave(r._data, r.dmgTotal, r.newHp, { deferLog: true, statsExcluded: !_statsEnabled });
    }));
    for (const concNotes of concentrationResults) {
      modNotes.push(...concNotes);
      if (concNotes.concentrationLogs?.length) concentrationLogs.push(...concNotes.concentrationLogs);
    }

    // ── Lacération PORTÉE : si l'attaquant a un buff `laceration_grant` (posé par
    //    un Enchantement d'État), chaque coup réussi réduit aussi la CA de la cible
    //    ennemie — l'allié enchanté, lui, n'a JAMAIS perdu de CA. Sauté si l'attaque
    //    courante applique déjà une Lacération directe (pas de double −CA). ──
    {
      const roundLg = effectRound(VS.session?.combat);
      const grant = (src.buffs || []).find(b => b.type === 'laceration_grant'
        && effectIsActive(b, roundLg));
      if (grant && !_mods?.laceration) {
        const baseRoundLg = Math.max(1, roundLg);
        for (const r of targetResults) {
          if (r.techniqueSplash || !(r.hit || r.halfDmg) || !r._data) continue;
          const curTgtData = r._data;
          const beast = curTgtData.beastId ? VS.bestiary[curTgtData.beastId] : null;
          const rang = (beast?.rang || 'classique').toLowerCase();
          const cap = (rang === 'elite' || rang === 'élite' || rang === 'boss') ? grant.maxElite : grant.max;
          const reduction = Math.min(grant.reduction, cap);
          const sortLabel = `Lacération · ${grant.sortLabel || 'Enchantement'}`;
          const newBuff = {
            type: 'ca', bonus: -reduction, totalDuration: 2, startRound: roundLg,
            expiresAtRound: baseRoundLg + 2 - 1, sortLabel, icon: '🩸',
          };
          const existingBuffs = (curTgtData.buffs || []).filter(b => !(b.type === 'ca' && b.sortLabel === sortLabel));
          await updateDoc(_tokRef(curTgtData.id), { buffs: [...existingBuffs, newBuff] }).catch(() => {});
          modNotes.push(`🩸 CA −${reduction} → ${r.name}`);
        }
      }
    }

    if (_mods) {
      const round = effectRound(VS.session?.combat);
      const baseRound = Math.max(1, round);

      for (const r of targetResults) {
        const wasHit = r.hit || r.halfDmg;
        if (r.techniqueSplash || !wasHit || !r._data) continue;
        const curTgtData = r._data;

        // ── Lacération : -CA brut sur la cible (plafonné selon rang) ────
        if (_mods.laceration) {
          const lac = _mods.laceration;
          const beast = curTgtData.beastId ? VS.bestiary[curTgtData.beastId] : null;
          const rang = (beast?.rang || 'classique').toLowerCase();
          const cap = (rang === 'elite' || rang === 'élite' || rang === 'boss') ? lac.maxElite : lac.max;
          const reduction = Math.min(lac.reduction, cap);
          const sortLabel = `Lacération · ${opt.label}`;
          const newBuff = {
            type: 'ca', bonus: -reduction,
            totalDuration: 2, startRound: round,
            expiresAtRound: baseRound + 2 - 1,
            sortLabel, icon: '🩸',
          };
          const existingBuffs = (curTgtData.buffs || []).filter(b => !(b.type === 'ca' && b.sortLabel === sortLabel));
          await updateDoc(_tokRef(curTgtData.id), { buffs: [...existingBuffs, newBuff] }).catch(() => {});
          modNotes.push(`🩸 CA −${reduction} → ${r.name}`);
        }

        // (Le déplacement n'est plus géré ici : c'est un sort dédié sans dégâts,
        //  exécuté via la branche de cast déplacement, pas via l'attaque.)
      }

      // ── Drain : soigne le lanceur d'un % des dégâts infligés ──
      // Équilibrage : le soin est plafonné par la frappe de base hors Puissance.
      // Puissance augmente donc les dégâts, mais Protection reste la rune qui améliore
      // réellement la régénération.
      if (_mods.drain && targetResults.some(r => r.hit || r.halfDmg)) {
        const totalDealt = targetResults.reduce((acc, r) => {
          if (!(r.hit || r.halfDmg)) return acc;
          // Utilise dmgPre (avant interaction immunité/absorption) pour le drain
          const base = (r.dmgPre != null && r.dmgPre > 0) ? r.dmgPre : Math.max(0, r.dmgTotal);
          return acc + base;
        }, 0);
        const rawHeal = Math.max(1, Math.floor(totalDealt * _mods.drain.pct));
        const baseCap = opt.drainBaseFormula ? Math.max(1, Math.floor(_maxDice(opt.drainBaseFormula) * _mods.drain.pct)) : rawHeal;
        const healAmt = Math.min(rawHeal, baseCap);
        const srcLive = _live(src);
        const srcHp = srcLive.displayHp ?? 20;
        const srcHpMax = srcLive.displayHpMax ?? 20;
        const newSrcHp = Math.min(srcHpMax, srcHp + healAmt);
        if (newSrcHp > srcHp) {
          await _setHp(src, newSrcHp);
          const pctLabel = Math.round(_mods.drain.pct * 100);
          const capLabel = baseCap < rawHeal ? ` · cap ${baseCap}` : '';
          modNotes.push(`🩸 Drain ${pctLabel}%${capLabel} → +${healAmt} PV (${srcLive.displayName ?? src.name})`);
        }
      }
    }

    // ── Drain d'arme naturelle de créature : soin de l'attaquant (hors mods joueur) ──
    if (_beastDrainHeal > 0) {
      const srcLive = _live(src);
      const srcHp = srcLive.displayHp ?? 20;
      const srcHpMax = srcLive.displayHpMax ?? 20;
      const newSrcHp = Math.min(srcHpMax, srcHp + _beastDrainHeal);
      if (newSrcHp > srcHp) {
        await _setHp(src, newSrcHp);
        modNotes.push(`🩸 Drain → +${newSrcHp - srcHp} PV (${srcLive.displayName ?? src.name})`);
      }
    }

    // ── Riposte (trait touchee d'une cible créature touchée) : blesse l'attaquant. ──
    // Dégâts bruts (comme une aura). Lu après le drain pour un PV à jour.
    if (_beastRiposteDmg > 0 && src) {
      const srcLive = _live(src);
      const srcHp = srcLive.displayHp ?? 20;
      const newSrcHp = Math.max(0, srcHp - _beastRiposteDmg);
      if (newSrcHp !== srcHp) {
        await _setHp(src, newSrcHp);
        modNotes.push(`⚔️ Riposte → −${srcHp - newSrcHp} PV (${srcLive.displayName ?? src.name})`);
      }
    }

    const _castKinds = _castStatKinds(opt);

    // ── Statistiques : cast (sort lancé + PM) puis écriture du delta ──
    const _castActor = _statsActor(src);
    if (_statsEnabled && _castActor.id && (opt.sortIdx !== undefined || (opt.pmCost || 0) > 0)) {
      accCastDelta(_statsDelta, {
        casterId: _castActor.id, casterName: _castActor.name,
        spellName: opt.sortIdx !== undefined ? (opt.label || 'Sort') : null,
        pm: ((opt.costRes||'pm')==='pm' ? (opt.pmCost||0) : 0),
        tactical: _castKinds.tactical ? 1 : 0,
        support: _castKinds.support ? 1 : 0,
        affliction: _castKinds.affliction ? 1 : 0,
        control: _castKinds.control ? 1 : 0,
      });
    }
    if (_hasStatsDelta(_statsDelta)) applyStatsDelta(_statsDelta, +1);
    if (_statsEnabled && _castActor.id && _maxHit > 0) bumpBiggestHit(_castActor.id, _castActor.name, _maxHit);

    // ── Un seul message dans le log ────────────────────────────────────
    // Strip _data (référence token interne, non sérialisable Firestore)
    const cleanResults = targetResults.map(({ _data, ...rest }) => rest);
    const techniqueLogs = selectedTechniques.map(technique => {
      const rolled = techniqueRolls.find(entry => entry.technique._choiceId === technique._choiceId);
      return {
        id: technique.id,
        icon: technique.icon || '🎯',
        label: technique.label,
        description: technique.description || '',
        source: technique._source || 'weapon',
        triggered: !!rolled,
        allowWithAbilities: technique.allowWithAbilities !== false,
        trigger: technique.trigger || 'hit',
        missEffectMode: technique.missEffectMode || 'none',
        attackModifier: parseInt(technique.attackModifier, 10) || 0,
        defenseBonus: Math.max(0, parseInt(technique.defenseBonus, 10) || 0),
        armorIgnorePct: Math.max(0, parseInt(technique.armorIgnorePct, 10) || 0),
        critRangeBonus: Math.max(0, parseInt(technique.critRangeBonus, 10) || 0),
        damageBonus: rolled?.damageBonus || 0,
        damageDetails: rolled?.damageDetails || [],
        damageTypeId: technique.damageTypeId || opt.damageTypeId || null,
        addWeaponModifier: !!technique.addWeaponModifier,
        criticalMode: technique.criticalMode || 'normal',
        scalingMode: technique.scalingMode || 'none',
        scalingEvery: technique.scalingEvery || 1,
        scalingFormula: technique.scalingFormula || '',
        scalingStat: technique.scalingStat || '',
        blastRadius: Math.max(0, parseInt(technique.blastRadius, 10) || 0),
        areaShape: technique.areaShape || 'square',
        areaOrigin: technique.areaOrigin || 'target',
        areaTargets: technique.areaTargets || 'all',
        includeCaster: !!technique.includeCaster,
        conditionId: technique.conditionId || '',
        conditionDuration: technique.conditionDuration || 0,
        conditionSaveStat: technique.conditionSaveStat || '',
        conditionSaveDC: technique.conditionSaveDC || 0,
        forcedMovement: technique.forcedMovement || 'none',
        forcedMovementDistance: technique.forcedMovementDistance || 0,
        resourceType: technique.resourceType || 'none',
        resourceCost: technique.resourceCost || 0,
        usageScope: technique.usageScope || 'none',
        maxUses: technique.maxUses || 0,
        cooldownRounds: technique.cooldownRounds || 0,
        onHitEffect: technique.onHitEffect || '',
      };
    });
    // `technique` reste renseigné pour les anciens clients ; les nouveaux
    // lisent `techniques`, qui conserve indépendamment les deux familles.
    const elementMeta = {
      damageTypeId: opt.damageTypeId || null, damageTypeIcon: opt.damageTypeIcon || null,
      damageTypeColor: opt.damageTypeColor || null,
      ...(opt.enchantedElement ? { enchantedElement: opt.enchantedElement } : {}),
      ...(typeDmgBon ? { typeDmgBonus: typeDmgBon } : {}),
      ...(armorPen ? { typeArmorPen: armorPen } : {}),
      ...(missEffect !== 'none' ? { missEffect } : {}),
    };
    const legacyTechnique = techniqueLogs[0] || null;
    const isMulti = cleanResults.length > 1;
    if (isMulti) {
      await _publishCombatLog({
        ..._statsLogMeta(opt),
        type: 'attack-multi',
        undo: _settledUndo(_undoSnap),
        ...(_hasStatsDelta(_statsDelta) ? { statsDelta: _statsDelta } : {}),
        ..._vttLogSourceFields(src),
        authorId: STATE.user?.uid||null, authorName,
        attackerName: lS.displayName??src.name,
        characterImage: _combatLogImage(lS.displayImage),
        attackerRank,
        optLabel: opt.label,
        technique: legacyTechnique,
        techniques: techniqueLogs,
        techniqueDefenseBonus,
        techniqueAttackModifier,
        techniqueDmgMalus: techniqueDmgMalus || 0,
        techniqueBacklash: techniqueBacklashNote,
        autoHit: !!opt.autoHit,
        isCrit, isFumble, advMode: effectiveMode, advAuto: effectiveMode !== mode,
        advReasons: effectiveMode !== mode ? automaticReasons : null,
        hitD20: d20, hitD20rolls: opt.autoHit ? null : luckUsed ? [roll1, ...(roll2 !== null ? [roll2] : []), luckRerollValue] : (roll2 !== null ? [roll1, roll2] : [roll1]),
        hitBase: atkBase, hitBonus: bonusHit, hitTotal,
        hitToucherMod: opt.toucherMod??null, hitToucherSetBonus: opt.toucherSetBonus??0,
        hitToucherStatLabel: opt.toucherStatLabel??null, hitTouchBuff: _touchBuff || 0,
        dmgFormula: opt.dice, dmgRawDice: opt.rawDice||null,
        dmgEffectiveDice: bonusDmgDice ? effectiveDice : null,
        dmgFormulaBonus: opt.formulaFixedBonus??0,
        dmgStatMod: opt.dmgStatMod??null, dmgStatLabel: opt.dmgStatLabel??null,
        dmgMaitriseBonus: opt.maitriseBonus??0,
        dmgSetBonus: opt.dmgSetBonus??0,
        dmgRaw: sharedDmgRaw, dmgBonus: bonusDmg, dmgBonusDice: bonusDmgDice||null,
        dmgFull: cleanResults.find(result => !result.techniqueSplash)?.dmgPre ?? sharedDmgTotalHit,
        dmgFullHalf: sharedDmgTotalHalf,
        bonusHitDice: bonusHitDice||null, extraHitRolls: extraHitRolls.length ? extraHitRolls : null,
        critNormalMax: sharedCritNormalMax, critRaw2: sharedCritRaw2, critFixed2: sharedCritFixed2,
        critFormula: criticalEffectFormulaLabel(),
        ...elementMeta,
        buffDmgBonus: buffDmgBonus || 0,
        buffDmgNotes: buffDmgNotes.length ? buffDmgNotes : null,
        buffDmgDetail: buffDmgDetail || null,
        weakenDetail: weakenDetail || null,
        dmgRollsDetail: sharedDmgRollsDetail || null,
        critRollsDetail: sharedCritRollsDetail || null,
        ..._diceLogFields('dmg', sharedDmgRollsDetail),
        ..._diceLogFields('crit', sharedCritRollsDetail),
        targets: cleanResults,
        createdAt: serverTimestamp(),
      });
    } else {
      const r = cleanResults[0];
      // Image de la cible pour affichage dans le chat (single target)
      const _defImg = _combatLogImage(_live(tgt)?.displayImage || r?.targetImage);
      if (r) await _publishCombatLog({
        ..._statsLogMeta(opt),
        type: 'attack',
        undo: _settledUndo(_undoSnap),
        ...(_hasStatsDelta(_statsDelta) ? { statsDelta: _statsDelta } : {}),
        ..._vttLogSourceFields(src),
        authorId: STATE.user?.uid||null, authorName,
        attackerName: lS.displayName??src.name,
        characterImage: _combatLogImage(lS.displayImage),
        defenderName: r.name,
        defenderImage: _defImg,
        // Bouclier réactif manuel : token cible + rang attaquant (vérif du palier).
        defenderTokenId: r.tokenId || null,
        attackerRank,
        technique: legacyTechnique,
        techniques: techniqueLogs,
        techniqueDefenseBonus,
        techniqueAttackModifier,
        techniqueDmgMalus: techniqueDmgMalus || 0,
        techniqueBacklash: techniqueBacklashNote,
        // Identifiants cible pour rendu côté joueur (estimation CA)
        beastId: r.beastId || null,
        npcId: r.npcId || null,
        characterId: r.characterId || null,
        summonOwnerCharId: r.summonOwnerCharId || null,
        summonInvId: r.summonInvId || null,
        optLabel: opt.label,
        autoHit: !!opt.autoHit,
        isCrit, isFumble, advMode: effectiveMode, advAuto: effectiveMode !== mode,
        advReasons: effectiveMode !== mode ? automaticReasons : null,
        hitD20: d20, hitD20rolls: luckUsed ? [roll1, ...(roll2 !== null ? [roll2] : []), luckRerollValue] : (roll2 !== null ? [roll1, roll2] : [roll1]),
        hitBase: atkBase, hitBonus: bonusHit, hitTotal,
        hitToucherMod: opt.toucherMod??null, hitToucherSetBonus: opt.toucherSetBonus??0,
        hitToucherStatLabel: opt.toucherStatLabel??null, hitTouchBuff: _touchBuff || 0,
        targetCA: r.targetCA, hit: r.hit,
        dmgFormula: opt.dice, dmgRawDice: opt.rawDice||null,
        dmgEffectiveDice: bonusDmgDice ? effectiveDice : null,
        dmgFormulaBonus: opt.formulaFixedBonus??0,
        dmgStatMod: opt.dmgStatMod??null, dmgStatLabel: opt.dmgStatLabel??null,
        dmgMaitriseBonus: opt.maitriseBonus??0,
        dmgSetBonus: opt.dmgSetBonus??0,
        dmgRaw: sharedDmgRaw, dmgBonus: bonusDmg, dmgBonusDice: bonusDmgDice||null,
        dmgTotal: r.dmgTotal, dmgApplied: r.dmgApplied, dmgFull: r.dmgPre ?? sharedDmgTotalHit, dmgPre: r.dmgPre ?? r.dmgTotal, dmgReduction: r.dmgReduction || 0, dmgReductionLabel: r.dmgReductionLabel || null,
        bonusHitDice: bonusHitDice||null, extraHitRolls: extraHitRolls.length ? extraHitRolls : null,
        critNormalMax: sharedCritNormalMax, critRaw2: sharedCritRaw2, critFixed2: sharedCritFixed2,
        critFormula: criticalEffectFormulaLabel(),
        halfDmg: r.halfDmg, newHp: r.newHp, hpMax: r.hpMax,
        ...elementMeta,
        buffDmgBonus: buffDmgBonus || 0,
        buffDmgNotes: buffDmgNotes.length ? buffDmgNotes : null,
        buffDmgDetail: buffDmgDetail || null,
        weakenDetail: weakenDetail || null,
        condDmgNotes: r.condDmgNotes?.length ? r.condDmgNotes : null,
        condDmgDetails: r.condDmgDetails?.length ? r.condDmgDetails : null,
        consumedNotes: r.consumedNotes?.length ? r.consumedNotes : null,
        dmgRollsDetail: sharedDmgRollsDetail || null,
        critRollsDetail: sharedCritRollsDetail || null,
        ..._diceLogFields('dmg', sharedDmgRollsDetail),
        ..._diceLogFields('crit', sharedCritRollsDetail),
        interaction: r.interaction || null,
        damageBreakdown: r.damageBreakdown || null,
        techniqueEffects: r.techniqueEffects || null,
        createdAt: serverTimestamp(),
      });
    }

    await Promise.all([
      ...techniqueSaveLogs.map(payload => _vttPublishOptimisticLog(payload).catch(() => {})),
      ...concentrationLogs.map(payload => _publishCombatLog(payload)),
    ]);

    const [sourceWriteError, targetWriteError] = await Promise.all([sourceWritesDone, targetWritesDone]);
    if (sourceWriteError) throw sourceWriteError;
    if (targetWriteError) throw targetWriteError;

    // Le journal (ou son rappel) donne déjà le verdict et les dégâts, y
    // compris en cas d'échec. Ne notifier que les conséquences annexes.
    const notifParts = [...modNotes];
    if (techniqueLogs.length) {
      for (const technique of [...techniqueLogs].reverse()) {
        const splashCount = cleanResults.filter(r =>
          r.techniqueSplashDetails?.some(item => item.id === technique.id && item.source === technique.source)
        ).length;
        const techResult = !technique.triggered
          ? `${technique.icon} ${technique.label} · déclencheur non rempli`
          : `${technique.icon} ${technique.label}${technique.damageBonus > 0 ? ` +${technique.damageBonus}` : ''}${splashCount ? ` · zone sur ${plural(splashCount, 'cible')}` : ''}`;
        notifParts.unshift(techResult);
        if (technique.triggered && technique.onHitEffect) notifParts.push(`Effet : ${technique.onHitEffect}`);
      }
    }
    if (luckUsed) notifParts.unshift(`🍀 Coup de chance utilisé (d20 → ${d20})`);
    if (notifParts.length) showNotif(notifParts.join(' · '), 'info');

  } catch (err) {
    console.error('[VTT] Erreur attaque', err);
    showNotif(`Erreur attaque : ${err?.message || err}`, 'error');
  }
}

// ═══════════════════════════════════════════════════════════════════
// INSPECTOR
// ═══════════════════════════════════════════════════════════════════
// Coalesce les rafales de snapshots (chrs/npcs/bsts/toks) → 1 render par tick
// [_inspectorDirty → vtt-inspector.js]
// [Inspecteur de token (_renderInspector + onglets) → vtt-inspector.js (importé en haut)]

// [Tray MJ + pages (_renderTray*/_renderPageList/_switchPage…) → vtt-tray.js]

export function _renderAllTokens() {
  if (!VS.activePage) return;
  _hideTokenTooltip();
  VS.layers.token?.destroyChildren();
  for (const e of Object.values(VS.tokens)) {
    const t=e.data;
    // destroyChildren() a détruit tous les shapes : on remet la référence à null
    // pour les tokens non rendus ici (autre page / réserve / invisibles).
    if (t.pageId!==VS.activePage.id || (!t.visible&&!STATE.isAdmin)) {
      if (e.shape) VS.tokens[t.id]={...e,shape:null};
      continue;
    }
    const shape=_buildShape(t);
    VS.tokens[t.id]={...e,shape}; VS.layers.token.add(shape);
  }
  _syncTokenStackVisuals();
  VS.layers.token?.batchDraw();
  // La fiche reflète le token sélectionné (MJ) ou, à défaut, le personnage du
  // joueur — tenue à jour à chaque re-rendu large des tokens.
  try { _renderInspectorSoon(); } catch (err) { console.warn('[vtt] rendu de l’inspecteur', err); }
}

// ═══════════════════════════════════════════════════════════════════
// ═══════════════════════════════════════════════════════════════════
// OUTILS — RÈGLE & ANNOTATIONS
// ═══════════════════════════════════════════════════════════════════

// Conversion coords écran → monde
// [_stageToWorld → vtt-render.js (importé en haut)]

// [Règle de mesure (état + fonctions + diffusion MJ) → vtt-ruler.js (importé en haut)]

// ── Annotations ────────────────────────────────────────────────────
function _buildAnnotShape(K, data) {
  const shape = _buildAnnotVisual(K, data);  // construction pure → vtt-render.js
  if (!shape) return null;

  // MJ peut tout modifier, joueur seulement ses propres dessins
  const canEdit = STATE.isAdmin || data.createdBy === STATE.user?.uid;

  if (canEdit) {
    // Clic gauche → sélectionner (mode select uniquement). Cliquer un membre d'un
    // groupe sélectionne TOUT le groupe.
    shape.on('click tap', e => {
      if (!_mapPress(e)) return; // ignore pan, zoom et clic droit
      if (VS.tool !== 'select') return;
      e.cancelBubble = true;
      const grp = _annotIdsInGroup(data);
      if (e.evt.ctrlKey || e.evt.metaKey || e.evt.shiftKey) {
        // Ctrl/Cmd/Maj+clic : toggle dans la multi-sélection (un par un / groupe entier)
        const anySel = grp.some(id => _selectedAnnotIds.has(id));
        grp.forEach(id => anySel ? _selectedAnnotIds.delete(id) : _selectedAnnotIds.add(id));
      } else {
        _selectedAnnotIds.clear();
        grp.forEach(id => _selectedAnnotIds.add(id));
        _selectedAnnotId = data.id;
      }
      _applyAnnotTransformer();
    });
    // Clic-droit → MENU (Grouper / Dégrouper / Supprimer) — NE supprime plus d'un clic.
    shape.on('contextmenu', e => {
      if (VS.tool !== 'select') return;
      e.evt.preventDefault(); e.cancelBubble = true;
      // La forme cliquée (et son groupe) entre dans la sélection si elle n'y est pas.
      if (!_selectedAnnotIds.has(data.id)) {
        _selectedAnnotIds.clear();
        _annotIdsInGroup(data).forEach(id => _selectedAnnotIds.add(id));
        _selectedAnnotId = data.id;
        _applyAnnotTransformer();
      }
      const selCount = _selectedAnnotIds.size;
      const items = [];
      if (selCount >= 2) items.push({ label: `🔗 Grouper (${selCount})`, fn: _groupSelectedAnnots });
      if (data.groupId)  items.push({ label: '✂️ Dégrouper', fn: () => _ungroupAnnot(data.id) });
      if (items.length)  items.push('---');
      items.push({ label: `🗑️ Supprimer${selCount > 1 ? ` (${selCount})` : ''}`, fn: () => _deleteSelectedAnnots(data.id) });
      _showCtxMenu(e.evt.clientX, e.evt.clientY, items);
    });
    // Début de drag groupé
    let originalPosition = null;
    shape.on('dragstart', () => {
      originalPosition = shape.position();
      // Un dessin GROUPÉ entraîne tout son groupe (une seule entité), même sans
      // sélection préalable ; sinon on retombe sur la multi-sélection courante (>1).
      const grp = _annotIdsInGroup(data);
      const movers = grp.length > 1 ? grp
        : (_selectedAnnotIds.has(data.id) && _selectedAnnotIds.size > 1 ? [..._selectedAnnotIds] : null);
      if (movers) {
        _annotGroupDragOrigins = {};
        for (const id of movers) {
          const s = _annotations[id]?.shape;
          if (s) _annotGroupDragOrigins[id] = { x: s.x(), y: s.y() };
        }
      } else { _annotGroupDragOrigins = null; }
    });
    // Déplacement groupé (piloté par les origines capturées, indépendant de la sélection)
    shape.on('dragmove', () => {
      const orig = _annotGroupDragOrigins?.[data.id];
      if (!orig) return;
      const dx = shape.x() - orig.x, dy = shape.y() - orig.y;
      for (const [id, o] of Object.entries(_annotGroupDragOrigins)) {
        if (id === data.id) continue;
        _annotations[id]?.shape?.position({ x: o.x + dx, y: o.y + dy });
      }
      VS.layers.draw.batchDraw();
    });
    // Fin de drag → sauvegarder position(s)
    shape.on('dragend', event => {
      if (_cancelledDrag(event)) {
        for (const [id, point] of Object.entries(_annotGroupDragOrigins || { [data.id]:originalPosition })) {
          if (point) _annotations[id]?.shape?.position(point);
        }
        _annotGroupDragOrigins = null;
        VS.layers.draw?.batchDraw();
        return;
      }
      const idsToSave = _annotGroupDragOrigins ? Object.keys(_annotGroupDragOrigins) : [data.id];
      for (const id of idsToSave) {
        const s = _annotations[id]?.shape, ann = _annotations[id]?.data;
        if (!s || !ann) continue;
        // Marquer skip rebuild pour éviter le saut visuel au retour onSnapshot
        _skipAnnotRebuild.add(id);
        const update = annotationPositionPatch(ann, s.x(), s.y());
        Object.assign(ann, update);
        updateDoc(_annotRef(id), update).catch(() => {});
      }
      _annotGroupDragOrigins = null;
    });
    // Fin de transformation (rotate/resize) → sauvegarder
    shape.on('transformend', () => {
      // Marquer cet id pour éviter le destroy/rebuild local dans onSnapshot
      _skipAnnotRebuild.add(data.id);

      if (data.centered) {
        // Normaliser scale dans les dimensions pour que le rebuild distant soit correct
        const newW = Math.max(1, shape.width()  * shape.scaleX());
        const newH = Math.max(1, shape.height() * shape.scaleY());
        shape.width(newW); shape.height(newH);
        shape.scaleX(1);   shape.scaleY(1);
        shape.offsetX(newW / 2); shape.offsetY(newH / 2);
        // Mettre à jour data en place (la closure reste valide)
        data.w = newW; data.h = newH; data.scaleX = 1; data.scaleY = 1;
      }
      data.rotation = shape.rotation();
      data.x = shape.x();
      data.y = shape.y();

      const patch = {
        rotation: shape.rotation(),
        scaleX: shape.scaleX(), scaleY: shape.scaleY(),
        ...annotationPositionPatch(data, shape.x(), shape.y()),
        ...(data.centered ? { centered: true, w: data.w, h: data.h } : {}),
      };
      updateDoc(_annotRef(data.id), patch).catch(() => {});
    });
  }
  return shape;
}

// ── Sélection groupée annotations ──────────────────────────────────
// Les poignées d'un Transformer Konva vivent dans les coordonnées de la scène :
// sans compensation, un dézoom les rend presque impossibles à saisir. On garde
// ici une taille VISUELLE stable, avec une cible un peu plus large sur écran tactile.
function _syncAnnotTransformerHandles() {
  if (!_annotTransformer || !VS.stage) return;
  const scale = Math.max(MIN_SCALE, Number(VS.stage.scaleX()) || 1);
  const coarsePointer = !!window.matchMedia?.('(pointer: coarse)')?.matches;
  const screenAnchor = coarsePointer ? 26 : 20;
  const anchorSize = Math.min(160, Math.max(5, screenAnchor / scale));
  _annotTransformer.setAttrs({
    anchorSize,
    anchorCornerRadius: Math.min(anchorSize / 2, Math.max(2, 6 / scale)),
    anchorStrokeWidth: Math.max(0.75, 2 / scale),
    borderStrokeWidth: Math.max(0.75, 2 / scale),
    padding: Math.min(48, Math.max(1.5, 7 / scale)),
    rotateAnchorOffset: Math.min(180, Math.max(8, 34 / scale)),
  });
  _annotTransformer.forceUpdate?.();
  VS.layers.draw?.batchDraw();
}

function _applyAnnotTransformer() {
  if (!_annotTransformer) return;
  const shapes = [..._selectedAnnotIds].map(id => _annotations[id]?.shape).filter(Boolean);
  _annotTransformer.nodes(shapes);
  // Les annotations sont reconstruites après le Transformer et peuvent donc passer
  // devant ses poignées. Le remonter garantit que saisir une poignée conserve la
  // forme courante ; un clic ailleurs atteint toujours normalement l'autre forme.
  _annotTransformer.moveToTop();
  _syncAnnotTransformerHandles();
  VS.layers.draw?.batchDraw();
}

function _inRect(cx, cy, r) {
  return cx >= r.x && cx <= r.x + r.w && cy >= r.y && cy <= r.y + r.h;
}

function _selectByRect(r) {
  _clearMultiSelect();
  _deselectAnnot();
  const uid = STATE.user?.uid;

  // Tokens sur la page active
  for (const [id, {data:t,shape}] of Object.entries(VS.tokens)) {
    if (!t || !shape?.isVisible() || t.pageId!==VS.activePage?.id) continue;
    // Une cible reste inspectable par clic, mais ne rejoint jamais un groupe
    // de déplacement si le joueur n'en a pas le contrôle.
    if (!STATE.isAdmin && !_canControlToken(t)) continue;
    const { x: cx, y: cy } = _tokenCenter(t);
    if (_inRect(cx, cy, r)) {
      VS.selectedMulti.add(id);
      _setSelectionRing(id, true);
    }
  }

  // Annotations interactives sur la page active
  for (const [id, e] of Object.entries(_annotations)) {
    if (!e.data || e.data.pageId !== VS.activePage?.id || !e.shape) continue;
    if (!STATE.isAdmin && e.data.createdBy !== uid) continue;
    const bb = e.shape.getClientRect({ relativeTo: VS.stage });
    const cx = bb.x + bb.width / 2, cy = bb.y + bb.height / 2;
    if (_inRect(cx, cy, r)) _selectedAnnotIds.add(id);
  }

  _applyAnnotTransformer();
  _showGroupSelection();
}

function _endMarquee() {
  _marqueeActive = false;
  _marqueeShape?.destroy(); _marqueeShape = null;
  VS.layers.ping?.batchDraw();
  if (!_marqueeLastWp || !_marqueeOrigin) { _marqueeLastWp = null; return; }
  const r = {
    x: Math.min(_marqueeOrigin.x, _marqueeLastWp.x),
    y: Math.min(_marqueeOrigin.y, _marqueeLastWp.y),
    w: Math.abs(_marqueeLastWp.x - _marqueeOrigin.x),
    h: Math.abs(_marqueeLastWp.y - _marqueeOrigin.y),
  };
  _marqueeLastWp = null;
  if (r.w < 5 && r.h < 5) return;
  _selectByRect(r);
}

function _deselectAnnot() {
  _selectedAnnotId = null;
  _selectedAnnotIds.clear();
  if (_annotTransformer) { _annotTransformer.nodes([]); VS.layers.draw?.batchDraw(); }
}

// ── Groupes de dessins (groupId persistant sur l'annotation) ────────
// Ids de toutes les annotations du groupe de `data` (sur la page active), ou juste
// [data.id] si le dessin n'est pas groupé.
function _annotIdsInGroup(data) {
  if (!data?.groupId) return [data.id];
  const gid = data.groupId, pid = VS.activePage?.id;
  return Object.entries(_annotations)
    .filter(([, e]) => e.data?.groupId === gid && e.data?.pageId === pid)
    .map(([id]) => id);
}
// Grouper les annotations actuellement sélectionnées sous un même groupId.
function _groupSelectedAnnots() {
  const ids = [..._selectedAnnotIds];
  if (ids.length < 2) return;
  const gid = 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  ids.forEach(id => {
    const ann = _annotations[id]?.data; if (ann) ann.groupId = gid;
    _skipAnnotRebuild.add(id);
    updateDoc(_annotRef(id), { groupId: gid }).catch(() => {});
  });
  showNotif(`🔗 ${ids.length} dessins groupés`, 'success');
}
// Dégrouper : retire le groupId de tous les membres du groupe de `id`.
function _ungroupAnnot(id) {
  const gid = _annotations[id]?.data?.groupId; if (!gid) return;
  const ids = Object.entries(_annotations).filter(([, e]) => e.data?.groupId === gid).map(([i]) => i);
  ids.forEach(i => {
    const a = _annotations[i]?.data; if (a) a.groupId = null;
    _skipAnnotRebuild.add(i);
    updateDoc(_annotRef(i), { groupId: null }).catch(() => {});
  });
  showNotif('✂️ Dessins dégroupés', 'success');
}
// Supprimer la sélection (ou juste `fallbackId` si non sélectionné).
function _deleteSelectedAnnots(fallbackId) {
  const toDelete = _selectedAnnotIds.has(fallbackId) ? [..._selectedAnnotIds] : [fallbackId];
  void _deleteAnnotsWithUndo(toDelete);
}

function _canEditInk(data) {
  return !!data && (STATE.isAdmin || (!!STATE.user?.uid && data.createdBy === STATE.user.uid));
}

async function _writeInk(entries, remove) {
  const batch = writeBatch(db);
  for (const { id, data } of entries) {
    const ref = _annotRef(id);
    if (remove) batch.delete(ref);
    else {
      const payload = { ...data };
      delete payload.id;
      batch.set(ref, payload);
    }
  }
  await batch.commit();
}

async function _deleteAnnotsWithUndo(ids) {
  const pageId = VS.activePage?.id;
  if (!pageId) return false;
  const snapshots = [...new Set(ids)]
    .map(id => ({ id, data:_annotations[id]?.data }))
    .filter(({ data }) => data?.pageId === pageId && _canEditInk(data))
    .map(({ id, data }) => ({ id, data:{ ...data } }));
  if (!snapshots.length) return false;
  const history = _drawHistory.get(pageId);
  let removed = 0, last;
  try {
    for (let i=0; i<snapshots.length; i+=400) {
      if (_drawHistory.get(pageId) !== history || VS.activePage?.id !== pageId) return false;
      const entries = snapshots.slice(i,i+400);
      await _writeInk(entries, true);
      if (_drawHistory.get(pageId) !== history) return false;
      last = _drawHistory.record(pageId, false, entries);
      removed += entries.length;
    }
  } catch (error) {
    console.warn('[vtt] suppression des dessins', error);
    if (_drawHistory.get(pageId) !== history || VS.activePage?.id !== pageId) return false;
    _renderAnnotLayer();
    showNotif(removed ? 'Certains dessins n’ont pas pu être effacés.' : 'Impossible d’effacer les dessins.', 'error');
    return false;
  } finally {
    if (VS.activePage?.id === pageId) _syncInkActions();
  }
  if (VS.activePage?.id !== pageId) return true;
  _deselectAnnot();
  showNotif(`${plural(removed, 'dessin')} effacé${removed > 1 ? 's' : ''}.`, 'success', {
    duration:5000,
    action:{
      label:'Annuler',
      onClick:() => _replayInk(true, last),
    },
  });
  return true;
}

export function _renderAnnotLayer() {
  try { return _renderAnnotLayerImpl(); }
  catch (e) { _vttPanelError('Dessins', e, null); }
}
function _syncPlayerAnnotClip() {
  if (STATE.isAdmin || !VS.layers.draw || !VS.activePage) return;
  VS.layers.draw.clip({
    x: 0,
    y: 0,
    width: VS.activePage.cols * CELL,
    height: VS.activePage.rows * CELL,
  });
}
function _renderAnnotLayerImpl() {
  if (!VS.layers.draw || !VS.activePage) return;
  const K = window.Konva;
  // Le canvas de brouillard s'arrête aux limites de la grille. Sans découpe,
  // les annotations placées dans l'espace de travail autour de la carte restent
  // donc visibles des joueurs. Le MJ conserve tout son espace de préparation.
  _syncPlayerAnnotClip();
  Object.values(_annotations).forEach(e => { e.shape?.destroy(); e.shape = null; });
  for (const [id, e] of Object.entries(_annotations)) {
    if (e.data.pageId !== VS.activePage.id) continue;
    const shape = _buildAnnotShape(K, e.data);
    if (shape) { _annotations[id].shape = shape; VS.layers.draw.add(shape); }
  }
  _updateAnnotDraggable();
  VS.layers.draw.batchDraw();
}

function _updateAnnotDraggable() {
  if (!VS.layers.draw) return;
  const inSelect = VS.tool === 'select' && !_regiePlacement;
  const inErase  = VS.tool === 'draw' && _drawShape === 'eraser';
  const uid = STATE.user?.uid;
  Object.values(_annotations).forEach(e => {
    if (!e.shape) return;
    const canEdit = STATE.isAdmin || e.data.createdBy === uid;
    const active  = inSelect && canEdit && !_annotMovePassthrough;
    e.shape.draggable(active);
    // Écoute en sélection (clic/drag) ET en gomme (hit-test), sinon non listening.
    e.shape.listening(!_annotMovePassthrough && (inSelect || (inErase && e.data.type !== 'spellzone')) && canEdit);
  });
  _annotTransformer?.listening(!_annotMovePassthrough);
  if (inSelect) _applyAnnotTransformer(); // maintenir le transformer sur la sélection courante
  VS.layers.draw.batchDraw();
}

function _setAnnotMovePassthrough(enabled) {
  const next = !!enabled;
  if (_annotMovePassthrough === next) return;
  _annotMovePassthrough = next;
  _updateAnnotDraggable();
}

// ── Draw live (crayon + formes) ────────────────────────────────────
function _startDraw(wp) {
  const K = window.Konva;
  if (_drawLive) _cancelInkGesture();
  _drawOrigin = wp;
  const base = { stroke:_drawColor, strokeWidth:_drawWidth, lineCap:'round', lineJoin:'round', listening:false, name:'draw-live' };
  const fill  = _drawFill ? _drawColor+'30' : 'transparent';
  if (_drawShape === 'pencil') {
    _drawPts = [wp.x, wp.y];
    _drawLive = new K.Line({ ...base, points:_drawPts, tension:0.3 });
  } else if (_drawShape === 'line' || _drawShape === 'arrow') {
    const arrow = _drawShape === 'arrow';
    const Shape = arrow ? K.Arrow : K.Line;
    _drawLive = new Shape({ ...base, points:[wp.x,wp.y,wp.x,wp.y], fill:arrow ? _drawColor : 'transparent' });
  } else if (_drawShape === 'rect') {
    _drawLive = new K.Rect({ ...base, x:wp.x, y:wp.y, width:0, height:0, fill, cornerRadius:3 });
  } else if (_drawShape === 'circle') {
    _drawLive = new K.Circle({ ...base, x:wp.x, y:wp.y, radius:0, fill });
  }
  if (_drawLive) {
    _drawLive.setAttrs(inkStyle(_drawWidth, _drawDash, _drawShape === 'arrow'));
    VS.layers.draw.add(_drawLive);
  }
  _drawing = true;
}
function _updateDraw(wp, constrain = false) {
  if (!_drawLive || !_drawOrigin) return;
  wp = adjustedEnd(_drawShape, _drawOrigin, wp, constrain);
  if (_drawShape === 'pencil') {
    // Amincissement : on n'ajoute un point que s'il s'éloigne assez du précédent.
    // → trait plus lisse (moins de zigzags du tremblement de souris) et bien moins
    //   de données stockées. Le lissage Konva (tension) fait le reste.
    const lx = _drawPts[_drawPts.length - 2], ly = _drawPts[_drawPts.length - 1];
    const minDist = Math.max(2.5, _drawWidth * 0.8);
    if (Math.hypot(wp.x - lx, wp.y - ly) < minDist) return;
    _drawPts.push(wp.x, wp.y);
    _drawLive.points([..._drawPts]);
  } else if (_drawShape === 'line' || _drawShape === 'arrow') {
    _drawLive.points([_drawOrigin.x, _drawOrigin.y, wp.x, wp.y]);
    traceMeasure('draw', Math.hypot(wp.x-_drawOrigin.x,wp.y-_drawOrigin.y) / CELL);
  } else if (_drawShape === 'rect') {
    const x = Math.min(_drawOrigin.x, wp.x), y = Math.min(_drawOrigin.y, wp.y);
    _drawLive.setAttrs({ x, y, width:Math.abs(wp.x-_drawOrigin.x), height:Math.abs(wp.y-_drawOrigin.y) });
    traceMeasure('draw', _drawLive.width()/CELL, _drawLive.height()/CELL);
  } else if (_drawShape === 'circle') {
    _drawLive.radius(Math.hypot(wp.x-_drawOrigin.x, wp.y-_drawOrigin.y));
    traceMeasure('draw', _drawLive.radius()/CELL, null, 'R ');
  }
  VS.layers.draw.batchDraw();
}
function _endDraw() {
  _drawing = false;
  traceMeasure('draw');
  if (!_drawLive || !VS.activePage) { _drawLive?.destroy(); _drawLive=null; return; }
  let data;
  if (_drawShape === 'pencil' && _drawPts.length >= 4) {
    data = { type:'freehand', points:_drawPts, offsetX:0, offsetY:0 };
  } else if (_drawShape === 'line' || _drawShape === 'arrow') {
    const pts = _drawLive.points();
    if (Math.hypot(pts[2]-pts[0], pts[3]-pts[1]) < 3) { _drawLive.destroy(); _drawLive=null; return; }
    data = { type:'line', points:pts, offsetX:0, offsetY:0, ...(_drawShape === 'arrow' ? { arrow:true } : {}) };
  } else if (_drawShape === 'rect') {
    if (_drawLive.width() < 3 && _drawLive.height() < 3) { _drawLive.destroy(); _drawLive=null; return; }
    const rw = _drawLive.width(), rh = _drawLive.height();
    // x, y = centre du rect — l'ancrage est le centre pour que la rotation pivote sur place
    data = { type:'rect', x: _drawLive.x() + rw/2, y: _drawLive.y() + rh/2, w: rw, h: rh, fill:_drawFill, centered:true };
  } else if (_drawShape === 'circle') {
    if (_drawLive.radius() < 3) { _drawLive.destroy(); _drawLive=null; return; }
    data = { type:'circle', x:_drawLive.x(), y:_drawLive.y(), r:_drawLive.radius(), fill:_drawFill };
  }
  const liveCopy = _drawLive;
  _drawLive = null;
  if (!data) { liveCopy.destroy(); VS.layers.draw.batchDraw(); return; }
  return _saveInk(data, liveCopy);
}

async function _saveInk(data, preview) {
  const pageId = VS.activePage?.id;
  if (!pageId) { preview?.destroy(); return; }
  const history = _drawHistory.get(pageId);
  const ref = doc(_annotCol());
  const payload = {
    ...data, pageId, color:_drawColor, strokeWidth:_drawWidth,
    ...(_drawDash ? { dashed:true } : {}),
    createdBy:STATE.user?.uid || null, createdAt:serverTimestamp(),
  };
  try {
    await setDoc(ref, payload);
    if (_drawHistory.get(pageId) === history) _drawHistory.record(pageId, true, [{ id:ref.id, data:payload }]);
  } catch (error) {
    console.warn('[vtt] sauvegarde du dessin', error);
    if (_drawHistory.get(pageId) === history) showNotif('Dessin non enregistré. Vérifie la connexion et les droits de la scène.', 'error');
  } finally {
    preview?.destroy();
    VS.layers.draw?.batchDraw();
    _syncInkActions();
  }
}

// ── Polygone (sommet par sommet : triangles & formes libres) ───────────────
function _polyEnsureLive() {
  if (_polyLive) return;
  const K = window.Konva;
  _polyLive = new K.Line({ stroke:_drawColor, strokeWidth:_drawWidth, lineCap:'round', lineJoin:'round',
    ...inkStyle(_drawWidth, _drawDash), listening:false, name:'draw-live', points:[], closed:true,
    fill: _drawFill ? _drawColor+'30' : 'transparent' });
  VS.layers.draw.add(_polyLive);
}
// Clic : pose un sommet (ou ferme si on clique près du premier).
function _polyEnd(wp, constrain) {
  if (_polyPts.length < 2) return wp;
  return adjustedEnd('poly', { x:_polyPts.at(-2), y:_polyPts.at(-1) }, wp, constrain);
}
function _polyClick(wp, constrain) {
  wp = _polyEnd(wp, constrain);
  _polyEnsureLive();
  const scale = VS.stage.scaleX() || 1;
  // Fermeture : clic à proximité du 1er sommet (et au moins un triangle posé).
  if (_polyPts.length >= 6) {
    if (Math.hypot(wp.x - _polyPts[0], wp.y - _polyPts[1]) < 12 / scale) { _polyFinish(); return; }
  }
  // Konva signale aussi un double-tap pour deux sommets éloignés.
  // Seul un second appui sur le dernier point termine le tracé.
  const now = performance.now();
  if (_polyPts.length >= 2) {
    const distance = Math.hypot(wp.x - _polyPts.at(-2), wp.y - _polyPts.at(-1)) * scale;
    if (distance < 9 && now - _lastVertexTime < 400) {
      if (_polyPts.length >= 6) _polyFinish();
      return;
    }
    if (distance < 3) return;
  }
  _lastVertexTime = now;
  _polyPts.push(wp.x, wp.y);
  _polyActive = true;
  _syncInkActions();
  _polyLive.points([..._polyPts]);
  VS.layers.draw.batchDraw();
}
// Survol : aperçu du segment courant vers le curseur.
function _polyHover(wp, constrain) {
  if (!_polyActive || !_polyLive) return;
  wp = _polyEnd(wp, constrain);
  traceMeasure('draw', Math.hypot(wp.x-_polyPts.at(-2), wp.y-_polyPts.at(-1)) / CELL);
  _polyLive.points([..._polyPts, wp.x, wp.y]);
  VS.layers.draw.batchDraw();
}
// Annule le tracé en cours (Échap, changement d'outil…).
function _polyCancel() {
  _polyLive?.destroy();
  _polyLive = null; _polyPts = []; _polyActive = false;
  traceMeasure('draw');
  _syncInkActions();
  VS.layers.draw?.batchDraw();
}
// Retire le dernier sommet posé (clic droit).
function _polyUndoPoint() {
  if (!_polyActive) return;
  _polyPts.splice(-2, 2);
  if (!_polyPts.length) { _polyCancel(); return; }
  _lastVertexTime = 0;
  _syncInkActions();
  _polyLive.points([..._polyPts]);
  VS.layers.draw.batchDraw();
}
// Termine et persiste le polygone (double-clic, Entrée, clic sur 1er sommet).
async function _polyFinish() {
  if (_polyPts.length < 6 || !VS.activePage) return;
  const pts = [..._polyPts];
  _polyCancel();
  return _saveInk({ type:'polygon', points:pts, offsetX:0, offsetY:0, fill:_drawFill });
}

// ── Bestiaire VTT : catalogue MJ, lecture ciblée joueurs ─────────────────────
function _patchBestiaryTokenShapes(changedIds) {
  if (!changedIds?.size) return;
  for (const [id, e] of Object.entries(VS.tokens)) {
    if (e.data?.beastId && changedIds.has(e.data.beastId)) {
      _patchShape(id);
      if (VS.selected === id) _renderInspectorSoon();
    }
  }
  _renderCombatTrackerSoon();
}

function _applyBestiaryCatalog(list) {
  const before = new Set(Object.keys(VS.bestiary));
  const next = {};
  for (const b of list || []) {
    if (!b?.id) continue;
    next[b.id] = b;
  }
  VS.bestiary = next;
  const changed = new Set([...before, ...Object.keys(next)]);
  _patchBestiaryTokenShapes(changed);
  _renderTraySoon();
}

// Les actions du Bestiaire sont éditées dans une autre feature de la SPA. Leur
// écriture explicite publie ce signal afin que le VTT déjà ouvert ne conserve
// jamais une ancienne formule (sans listener Firestore supplémentaire).
document.addEventListener('bestiary:creature-updated', event => {
  const id = event?.detail?.id;
  const patch = event?.detail?.patch;
  if (!id || !patch || !VS.bestiary[id]) return;
  VS.bestiary[id] = { ...VS.bestiary[id], ...patch };
  _patchBestiaryTokenShapes(new Set([id]));
});

export async function _loadBestiaryCatalog() {
  if (_bestiaryCatalogLoaded) return VS.bestiary;
  if (_bestiaryCatalogPromise) return _bestiaryCatalogPromise;
  const revision = _tableRevision;
  _bestiaryCatalogPromise = loadCollection('bestiary')
    .then(list => {
      if (revision !== _tableRevision) return VS.bestiary;
      _applyBestiaryCatalog(list);
      _bestiaryCatalogLoaded = true;
      return VS.bestiary;
    })
    .catch(e => {
      console.warn('[vtt] bestiaire catalogue:', e?.code || e);
      return VS.bestiary;
    })
    .finally(() => { if (revision === _tableRevision) _bestiaryCatalogPromise = null; });
  return _bestiaryCatalogPromise;
}

function _ensureBestiaryDoc(beastId) {
  if (!beastId) return Promise.resolve(null);
  if (VS.bestiary[beastId]) return Promise.resolve(VS.bestiary[beastId]);
  if (_bestiaryLoads.has(beastId)) return _bestiaryLoads.get(beastId);
  const revision = _tableRevision;
  const promise = getDocDataSilent('bestiary', beastId)
    .then(data => {
      if (!data || revision !== _tableRevision) return null;
      const docData = { ...data, id: data.id || beastId };
      VS.bestiary[beastId] = docData;
      _patchBestiaryTokenShapes(new Set([beastId]));
      return docData;
    })
    .catch(e => {
      console.debug('[vtt] bestiaire doc:', beastId, e?.code || e);
      return null;
    })
    .finally(() => { if (_bestiaryLoads.get(beastId) === promise) _bestiaryLoads.delete(beastId); });
  _bestiaryLoads.set(beastId, promise);
  return promise;
}

function _ensureBestiaryForTokens() {
  const ids = new Set();
  for (const { data } of Object.values(VS.tokens)) {
    if (data?.beastId && data.pageId === VS.activePage?.id) ids.add(data.beastId);
  }
  ids.forEach(id => { void _ensureBestiaryDoc(id); });
}

// SYNC FIRESTORE — listeners temps réel
// ═══════════════════════════════════════════════════════════════════
function _changedEntityIds(previous, next) {
  const ids = new Set([...Object.keys(previous || {}), ...Object.keys(next || {})]);
  for (const id of ids) if (!tokenVisualChanged(previous?.[id],next?.[id])) ids.delete(id);
  return ids;
}

let _gmScenes = null;
let _sceneRequest = null;
export function _requestSceneCatalog() {
  const feed = _gmScenes;
  if (!feed) return Promise.resolve(false);
  if (_sceneRequest?.feed === feed) return _sceneRequest.ready;
  // Une action de navigation demandée hors ligne ne doit pas se déclencher
  // toute seule, bien plus tard, quand le MJ a changé de tâche.
  let timer;
  const timeout = new Promise(resolve => {
    timer = setTimeout(() => {
      if (_gmScenes === feed) showNotif('Scènes indisponibles. Vérifie la connexion puis réessaie.', 'warning');
      resolve(false);
    }, navigator.onLine === false ? 0 : 8000);
  });
  const ready = Promise.race([feed.expand(), timeout]).finally(() => {
    clearTimeout(timer);
    if (_sceneRequest?.ready === ready) _sceneRequest = null;
  });
  _sceneRequest = {feed, ready};
  return ready;
}

// Tant que le MJ prépare seulement la scène, on n'écoute pas la réserve PJ.
// Renvoie null si le catalogue est déjà disponible, sinon une attente partagée.
let _playerReserve = null;
export function _requestPlayerReserve() {
  if (!STATE.isAdmin) return null;
  return _playerReserve ? _playerReserve.request(true) : Promise.resolve(false);
}
export function _playerReserveStatus() {
  if (!STATE.isAdmin) return 'ready';
  if (_playerReserve?.unavailable) return 'unavailable';
  return _requestPlayerReserve() ? 'loading' : 'ready';
}
function _vttRetryPlayers() {
  _requestPlayerReserve();
  _renderTraySoon();
  _refreshFinderIfOpen();
}
export function _hasPlayerReserve() {
  return !!_playerReserve?.ready && _charsReady;
}
let _onlinePlayers = null;

// Les PNJ visibles sur la scène sont suivis par fiche avant d'ouvrir la réserve.
let _openNpcReserve = null;
export function _requestNpcReserve(filter = 'all', queryText = '', count) {
  return _openNpcReserve?.(filter, queryText, count);
}
const _playerNpcSubs = new Map();   // npcId → unsubscribe
const _playerNpcDocs = new Map();   // npcId → fiche
let _playerNpcApply = null;
function _syncPlayerNpcWatch() {
  if (!_playerNpcApply) return;
  const needed = new Set(Object.values(VS.tokens)
    .filter(e => e?.data?.pageId === VS.activePage?.id)
    .map(e => e.data.npcId).filter(Boolean));
  let removed = false;
  for (const [id, unsub] of _playerNpcSubs) {
    if (needed.has(id)) continue;
    try { unsub(); } catch { /* déjà désabonné */ }
    _playerNpcSubs.delete(id);
    if (_playerNpcDocs.delete(id)) removed = true;
  }
  for (const id of needed) {
    if (_playerNpcSubs.has(id)) continue;
    _playerNpcSubs.set(id, subscribeDoc('npcs', id, data => {
      if (!_playerNpcSubs.has(id) || !_playerNpcApply) return;
      if (data) _playerNpcDocs.set(id, data); else _playerNpcDocs.delete(id);
      _playerNpcApply([..._playerNpcDocs.values()]);
    }, { silent: true }));
  }
  if (removed) _playerNpcApply([..._playerNpcDocs.values()]);
}
function _stopPlayerNpcWatch() {
  for (const unsub of _playerNpcSubs.values()) { try { unsub(); } catch { /* déjà désabonné */ } }
  _playerNpcSubs.clear();
  _playerNpcDocs.clear();
  _playerNpcApply = null;
}

// Époque de tour (cf. vtt-turn-flags.js) : n'est appliquée qu'une fois CONFIRMÉE
// (snapshot de session sans écriture locale en attente, ou écriture du MJ
// réussie) et ne fait que monter. Une écriture refusée ne fait donc rien perdre.
let _turnEpochApplied = null;
export function _turnEpoch() {
  return TURN_EPOCH_ENABLED ? _turnEpochApplied : null;
}
// Patch daté de l'époque courante (identité si le mécanisme est désactivé).
export function _stampTurn(token, patch) {
  return stampTurnPatch(token, patch, _turnEpoch());
}
// Nouvelle époque : les drapeaux périmés sont remis à zéro EN MÉMOIRE (aucune
// écriture), formes et tracker suivent.
export function _applyTurnEpoch(epoch) {
  if (!TURN_EPOCH_ENABLED || !Number.isFinite(epoch)) return;
  if (_turnEpochApplied != null && epoch <= _turnEpochApplied) return;
  _turnEpochApplied = epoch;
  let changed = false;
  for (const [id, entry] of Object.entries(VS.tokens || {})) {
    const data = entry?.data;
    if (!turnFlagsStale(data, epoch) || !hasTurnFlags(data)) continue;
    // Un dernier pas au clavier peut encore attendre son envoi. Sa case
    // reste valide, mais ni son coût ni son ancienne origine au nouveau tour.
    const queued = _keyboardOptimisticMoves.get(id);
    if (queued) {
      queued.patch = {col:data.col, row:data.row};
      queued.confirmed = {col:queued.confirmed.col, row:queued.confirmed.row};
    }
    Object.assign(data, TURN_FLAG_RESET);
    _patchShape(id);
    changed = true;
  }
  if (!changed) return;
  _renderCombatTrackerSoon();
  if (VS.selected) _refreshRanges(VS.selected);
}

// Flux visuels coupés après 1 min d'onglet masqué (VTT_HIDDEN_PAUSE_MS) puis rebranchés au retour
// (comme tokens et dessins). Quota : un onglet masqué payait chaque écriture des
// docs chauds (tour, règle MJ, visée, pings, émotes, brouillard) ; au retour, le
// jeton de reprise (< 30 min) ne facture qu'une fois chaque doc modifié.
const VTT_HIDDEN_PAUSE_MS = 60_000;
let _pausableStreams = [];   // { start: () => unsubscribe, unsub }
function _watchVttStream(start, { pausable = true } = {}) {
  if (!pausable) { VS.unsubs.push(start()); return; }
  _pausableStreams.push({ start, unsub: start() });
}
function _pauseVttStreams() {
  for (const stream of _pausableStreams) {
    try { stream.unsub?.(); } catch { /* déjà désabonné */ }
    stream.unsub = null;
  }
}
function _resumeVttStreams() {
  for (const stream of _pausableStreams) if (!stream.unsub) stream.unsub = stream.start();
}
function _clearVttStreams() {
  _pauseVttStreams();
  _pausableStreams = [];
}

const _sceneTokenUnsubs = [];   // tokens de la scène active (réabonné à chaque changement de scène)
const _baseTokenUnsubs = [];    // réserve (+ joueurs/PNJ de toutes les scènes côté MJ) : indépendants de la scène
let _sceneAnnotUnsub = null;
let _sceneSnapshots = null; // derniers résultats confirmés, libérés avec la scène
let _sceneBoundPageId = null;   // scène servie par les flux ci-dessus (null : aucun flux actif)
let _rebindSceneSubscriptions = null;
let _sceneHiddenTimer = null;

function _clearSceneSubscriptions() {
  _sceneTokenUnsubs.splice(0).forEach(unsub => { try { unsub?.(); } catch { /* déjà désabonné */ } });
  _baseTokenUnsubs.splice(0).forEach(unsub => { try { unsub?.(); } catch { /* déjà désabonné */ } });
  if (_sceneAnnotUnsub) { try { _sceneAnnotUnsub(); } catch { /* déjà désabonné */ } _sceneAnnotUnsub = null; }
  _sceneSnapshots = null;
  _sceneBoundPageId = null;
}

function _showSceneState(status) {
  const panel = document.getElementById('vtt-scene-state');
  if (!panel || panel.dataset.state === status) return;
  panel.dataset.state = status;
  panel.hidden = !status;
  const root = document.getElementById('vtt-root');
  root?.toggleAttribute('data-awaiting-scene',!!status);
  if (!status) { panel.replaceChildren(); return; }
  const [title,detail] = {
    loading:['Ouverture de la table','Synchronisation avec la séance…'],
    empty:['Ta première scène','Choisis une carte ou prépare une grille vide. Tu décideras quand la partager.'],
    waiting:['En attente du MJ','La scène apparaîtra ici dès que le MJ la partagera.'],
    unavailable:['Scène indisponible','La connexion à la table a échoué. Vérifie ton accès à l’aventure et réessaie.'],
  }[status];
  panel.innerHTML = `<div>${_vttToolIcon('center')}<strong>${title}</strong><p>${detail}</p>
    ${status === 'empty' && STATE.isAdmin ? '<button type="button" data-vtt-fn="_vttAddPage">Créer une scène</button>' : ''}
  </div>`;
}

function _leaveSceneActions() {
  clearMapReactions();
  resetSceneEmotes();
  _clearDragRoute();
  _cancelPingHold();
  cancelTableWheel();
  _signalLayer?.clear();
  _cancelTargeting();
  if (_regiePlacement) _vttCancelRegiePlacement();
  _hideActBar();
  _closeDicePanel();
  if (_atkCtx && document.querySelector('#modal-box .vtt-atk-confirm')) closeModalDirect();
  _atkCtx = null;
}

// Réabonnement limité à la scène visible et à la réserve.
export function _vttPageChanged() {
  _leaveSceneActions();
  _closeTableTools();
  _showSceneState('');
  _camera?.scene(VS.activePage);
  _rebindSceneSubscriptions?.();
  _ensureBestiaryForTokens();
}

function _initListeners() {
  _clearVttStreams();
  VS.unsubs.push(_clearVttStreams);
  if (!aid()) return;

  // Scène préparée sur l'accueil : aperçu local du MJ, sans déplacer les joueurs.
  const sceneRoute = STATE.isAdmin && /^scene\/([^/]+)$/.exec(getRouteSub('vtt') || '');
  let startingScene = sceneRoute?.[1];
  let pagesReady = false, sessionReady = false;
  function syncScene() {
    const next = sceneForViewer({
      pages:VS.pages, session:VS.session, uid:STATE.user?.uid, admin:STATE.isAdmin,
      current:VS.activePage?.id, startingScene, pagesReady, sessionReady,
    });
    if (next.page) {
      if (next.page.id !== VS.activePage?.id) {
        _switchPage(next.page.id);
        _vttAutoSelectOwnToken();
      }
      _showSceneState('');
    } else {
      _showSceneState(next.status);
      if (VS.activePage) {
        _leaveSceneActions();
        VS.activePage = null;
        disposeGmPlan();
        VS.layers.walls?.destroyChildren();
        _deselect();
        VS.layers.token?.destroyChildren();
        _rebindSceneSubscriptions?.();
        _renderCombatTracker();
      }
    }
    _renderPageTabs();
  }
  function onSceneError(error) {
    console.warn('[vtt] Accès à la scène', error);
    if (!VS.activePage) _showSceneState('unavailable');
    if (!sessionReady) _initChatLogSubs();
  }

  const playerPages = STATE.isAdmin ? null : playerSceneFeed((id, publish) => {
    return onSnapshot(_pgRef(id), { includeMetadataChanges:true }, snap => {
      // Ne pas se rabattre sur la scène publique sur la seule foi d'un cache vide.
      if (!snap.exists() && snap.metadata.fromCache) return;
      publish(snap.exists() ? { ...snap.data(), id } : null);
    }, onSceneError);
  }, page => {
    // À la reprise, conserver le cadrage d’une scène toujours attribuée.
    const expected = VS.session?.playerPages?.[STATE.user?.uid] || VS.session?.activePageId;
    if (page === undefined && expected && VS.activePage?.id === expected) return;
    pagesReady = page !== undefined;
    VS.pages = {};
    if (page) updateScene(page);
    syncScene();
    if (page && VS.activePage?.id === page.id && !_sceneBoundPageId) _rebindSceneSubscriptions?.();
    if (page === null && !VS.activePage && !_sceneTokenUnsubs.length) _rebindSceneSubscriptions?.();
  });

  // 1. Session — le MJ la garde en arrière-plan (repos court auto, auto-synchro).
  // Joueur : `includeMetadataChanges` livre la confirmation serveur qui amorce la
  // règle distante du MJ, même si rien n'a changé (aucune lecture facturée).
  _watchVttStream(() => {
    if (!STATE.isAdmin) _rearmMjRulerRemote();
    const stop = onSnapshot(_sesRef(), { includeMetadataChanges: true }, onSessionSnapshot, onSceneError);
    return () => { stop(); playerPages?.pause(); };
  }, { pausable: !STATE.isAdmin });
  function onSessionSnapshot(snap) {
    const previousSession = VS.session;
    const previousCombatActive = !!VS.session?.combat?.active;
    const previousRound = VS.session?.combat?.round ?? 0;
    const previousActiveTokenId = VS.session?.combat?.activeTokenId ?? null;
    if (STATE.isAdmin && snap.metadata.fromCache && !snap.exists()) return;
    VS.session=snap.exists()?snap.data():{};
    if (snap.metadata.hasPendingWrites && VS.session.combat?.active && !VS.session.combat.turnStartedAt) {
      // Ne pas ressauter à l'ancien temps pendant la confirmation de Reprendre.
      VS.session.combat.turnStartedAt = snap.data({serverTimestamps:'estimate'}).combat?.turnStartedAt ?? null;
    }
    if (!sessionReady) _initChatLogSubs();
    else if (!previousCombatActive && VS.session?.combat?.active) _vttChatEarlier();
    refreshBastionSessionGoldReminder(VS.session, Object.values(VS.characters || {}));
    if (previousSession?.live && !VS.session.live) {
      endBastionSessionGoldReminder(previousSession, Object.values(VS.characters || {}));
    }
    if (!snap.metadata.hasPendingWrites) _applyTurnEpoch(sessionTurnEpoch(VS.session));
    setActiveStatsSession(VS.session.live && VS.session.statsSessionKey
      ? { key: VS.session.statsSessionKey, date: VS.session.statsSessionDate }
      : null);
    const combatVisualChanged = previousCombatActive !== !!VS.session?.combat?.active
      || previousRound !== (VS.session?.combat?.round ?? 0)
      || previousActiveTokenId !== (VS.session?.combat?.activeTokenId ?? null);
    if (combatVisualChanged) {
      if (previousCombatActive !== !!VS.session?.combat?.active || previousRound !== (VS.session?.combat?.round ?? 0)) {
        Object.keys(VS.tokens || {}).forEach(_patchShape);
        _refreshMiniSpells();
      } else {
        for (const id of [previousActiveTokenId,VS.session?.combat?.activeTokenId]) if (id) _patchShape(id);
      }
      _renderInspectorSoon();
    }
    _renderSessionBtn();
    if (!!previousSession?.live !== !!VS.session.live) _renderPageTabs();
    sessionReady = true;
    if (STATE.isAdmin && !snap.metadata.fromCache && VS.session.shortRest?.vote) {
      _playerReserve?.request();
    }
    if (playerPages) playerPages.sync(VS.session, STATE.user?.uid);
    else {
      _gmScenes?.sync(VS.session.activePageId);
      syncScene();
    }
    _renderTimer();
    _renderWeatherBtn();
    _applyWeather();
    _renderCombatTracker();
    // Changement de round → re-render du chat : les boutons « Bouclier réactif »
    // sont bornés au round courant, ceux du round précédent doivent disparaître.
    if (previousRound !== (VS.session?.combat?.round ?? 0)) _rebuildChatLog();
    else if (JSON.stringify(previousSession?.removedCharacters) !== JSON.stringify(VS.session.removedCharacters)) _rebuildChatLog();
    _renderMjRulerRemote(VS.session.mjRuler, { fromSession: true, confirmed: !snap.metadata.fromCache });
    _renderShortRest();
    _checkShortRestAutoApply();
  }

  // 2. Scènes : seul le MJ parcourt la pellicule entière.
  function updateScene(page) {
    VS.pages[page.id] = page;
    if (VS.activePage?.id !== page.id || VS.activePage === page) return;
    const backdropChanged = sceneLayerChanged(VS.activePage.backgroundImages, page.backgroundImages);
    const wallsChanged = sceneLayerChanged(VS.activePage.walls, page.walls);
    const dimensionsChanged = VS.activePage.cols !== page.cols || VS.activePage.rows !== page.rows;
    VS.activePage = page;
    if (dimensionsChanged) { _camera?.scene(VS.activePage); _drawGrid(); }
    _syncPlayerAnnotClip();
    if (backdropChanged) _renderMapImages(_MAP_IMG_DEPS);
    fogRenderWalls(VS.activePage, STATE.isAdmin);
    fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
    // Une porte déverrouillée par un autre joueur modifie le chemin possible,
    // sans attendre un clic sur le pion ni rouvrir le pupitre de l'utilisateur.
    if (_rangeState && _rangeState.token.id === VS.selected && (dimensionsChanged || (wallsChanged && !STATE.isAdmin))) {
      const current = VS.tokens[VS.selected]?.data;
      if (current && _canControlToken(current) && current.pageId === page.id && VS.tool === 'select') {
        _showMoveRange(current);
        _showAttackRange(current);
      } else _clearHL();
    }
  }
  const catalogKey = kind => JSON.stringify([STATE.adventure?.id, STATE.user?.uid, kind]);
  if (STATE.isAdmin) {
    const key = catalogKey('pages');
    const feed = gmSceneFeed({
      listen:(id, next, error) => onSnapshot(_pgRef(id), { includeMetadataChanges:true }, snap => {
        if (snap.exists()) next({ ...snap.data(), id });
        else if (!snap.metadata.fromCache) next(null);
      }, error),
      catalog:(publish, error) => watchTableCatalog(key,
        (next, fail) => onSnapshot(_pgsCol(), { includeMetadataChanges:true }, next, fail),
        publish, error),
      show(page) {
        pagesReady = true;
        updateScene(page);
        syncScene();
      },
      showCatalog(snap, replay) {
        if (replay) VS.pages = {};
        catalogChanges(snap, replay).forEach(ch => {
          if (ch.type === 'removed') delete VS.pages[ch.doc.id];
          else updateScene({ ...ch.doc.data(), id:ch.doc.id });
        });
        pagesReady = true;
        syncScene();
        if (!snap.metadata.fromCache || VS.pages[startingScene]) startingScene = null;
        if (replay) {
          _renderTraySoon();
          _renderInspectorSoon();
          _refreshFinderIfOpen();
        }
      },
      error:onSceneError,
    });
    _gmScenes = feed;
    VS.unsubs.push(() => {
      feed.stop();
      if (_gmScenes === feed) _gmScenes = null;
    });
    if (startingScene || isSceneReelOpen() || hasTableCatalog(key)) feed.expand();
  }

  // 3. Personnages — source de vérité des HP joueurs
  const trackCharacters = rosterLinks(), trackNpcs = rosterLinks(false);
  VS.unsubs.push(subscribeCollection("characters", (data, confirmed) => {
    const prev = VS.characters;
    const next = {};
    for (const c of data || []) next[c.id] = c;
    const wasReady = _charsReady;

    const changed = _changedEntityIds(prev, next);
    const linksChanged = trackCharacters(next, confirmed);
    if (!confirmed && linksChanged) _pauseRoster('player');

    VS.characters = next;
    _vttRefreshChatPortraits();
    _syncLiveResolution();
    refreshBastionSessionGoldReminder(VS.session, Object.values(next));
    for (const [id, e] of Object.entries(VS.tokens)) {
      const key = e.data.characterId;
      if (!key || !changed.has(key)) continue;
      // Une délégation peut changer avant la mise à jour du document du pion.
      // Annuler les gestes locaux encore en attente, sans renvoyer de position.
      const lost = !STATE.isAdmin && hasTokenControl(e.data,STATE.user?.uid,prev[key]) && !_canControlToken(e.data);
      if (lost) {
        const queued = _keyboardOptimisticMoves.get(id);
        if (queued && !queued.sending) {
          _keyboardOptimisticMoves.delete(id);
          _restoreRejectedMove(e.data, queued.patch, queued.confirmed);
        }
        if (e.shape?.isDragging()) e.shape.stopDrag();
        if (VS.selected === id || VS.selectedMulti.has(id)) _deselect();
      }
      _patchShape(id);
      if (VS.selected === id) _renderInspectorSoon();
    }
    if (changed.size) {
      // Tous les visuels VTT suivent le portrait actif de la fiche au même
      // snapshot, sans recopier l'image dans chaque document token.
      _renderTraySoon();
      _renderCombatTrackerSoon();
      _renderPresenceCol();
      _renderShortRest();
    }
    if (confirmed) {
      _markCharsReady(linksChanged);
      if (linksChanged || (!wasReady && _hasPlayerReserve())) _checkShortRestAutoApply();
      if (STATE.isAdmin && linksChanged) _playerReserve?.request();
      else if (!wasReady) _onlinePlayers?.schedule();
    }
    if (!STATE.isAdmin && !VS.selected) _renderInspectorSoon();
    if (confirmed) _scheduleDelegationSync();
    void _cleanupReserveSummons();
    // Signale immédiatement au destinataire les objets reçus pendant qu’il est
    // sur le VTT. Le premier snapshot est ignoré pour ne pas annoncer tout
    // l’inventaire existant à l’ouverture de la table.
    if (wasReady) {
      for (const c of Object.values(next)) {
        if (!canControlCharacter(c)) continue;
        const previousInv = prev[c.id]?.inventaire || [];
        const currentInv = c.inventaire || [];
        if (currentInv.length <= previousInv.length) continue;
        const labels = currentInv.slice(previousInv.length).map(item => item?.nom || "Objet").join(", ");
        showNotif("📦 Inventaire de " + (c.nom || "votre personnage") + " mis à jour : " + labels, "success");
      }
    }
    // Ne re-rend la mini-fiche que si le perso AFFICHÉ a changé : évite d'écraser
    // une saisie en cours (note, XP) quand un autre personnage est mis à jour.
    if (VS.miniUid && VS.miniCharId &&
        !sameCharacterData(prev[VS.miniCharId],next[VS.miniCharId])) {
      if (!_msCanEdit(VS.miniUid,VS.miniCharId) || !next[VS.miniCharId]) {
        // Ne pas substituer silencieusement le premier PJ du compte à la
        // fiche que le joueur était en train de corriger.
        _vttToggleMiniSheet(VS.miniUid,VS.miniCharId);
        showNotif('Cette fiche n’est plus disponible.', 'info');
      } else refreshMiniFromSnapshot();
    }
  }, { withSyncState: true }));

  // 4. Fiches actives, puis catalogue complet seulement à la demande du MJ.
  let npcReserveWanted = false, extrasWanted = false;
  const applyNpcs = (data, confirmed = false) => {
    const prev = VS.npcs;
    const next = {};
    for (const n of data || []) next[n.id] = n;

    const changed = _changedEntityIds(prev, next);
    VS.npcs = next;
    _vttRefreshChatPortraits();
    _syncLiveResolution();
    for (const [id, e] of Object.entries(VS.tokens)) {
      if (e.data.npcId && changed.has(e.data.npcId)) {
        _patchShape(id); if (VS.selected === id) _renderInspectorSoon();
      }
    }
    if (changed.size) {
      _renderTraySoon();
      _refreshFinderIfOpen();
    }
    if (confirmed) _markNpcsReady(trackNpcs(next, true));
  };
  _playerNpcApply = applyNpcs;
  VS.unsubs.push(_stopPlayerNpcWatch);

  // 5. Bestiaire — uniquement les créatures de la scène active au montage.
  // Le catalogue complet du MJ n'est chargé que s'il ouvre l'onglet Bestiaire.

  // 5b. Tracker bestiaire joueur (estimations personnelles)
  if (!STATE.isAdmin) {
    const uid = STATE.user?.uid;
    if (uid) {
      VS.unsubs.push(onSnapshot(_bstTrackerRef(uid), snap => {
        VS.bstTracker = snap.exists() ? (snap.data().data || {}) : {};
        _bstTrackerLoaded = true;
        _vttRefreshCombatHpEstimates();
        // Mettre à jour la barre HP de tous les tokens ennemis sur le canvas
        for (const [id, e] of Object.entries(VS.tokens)) {
          if (e.data?.type === 'enemy' && e.data?.beastId) _patchShape(id);
        }
        // Rafraîchit l'inspector si un token ennemi est sélectionné
        if (VS.selected) {
          const td = VS.tokens[VS.selected]?.data;
          if (td?.type === 'enemy') _renderInspectorSoon();
        }
      }, () => {}));
    }
  }

  // 6. Le flux de scène suffit pour les PNJ avant d'ouvrir la réserve.
  // Une réparation ne s'appuie que sur le flux serveur du type concerné.
  // Les flux « scène » et « réserve » se recouvrent. Garder la version
  // reçue à part du pion que l'interface déplace immédiatement. Une nouvelle
  // vue du même document ne doit pas reconstruire la distribution sous la souris.
  const received = new WeakMap();
  const makeTokensHandler = (inScope, { marksReady = null } = {}) => {
    let needsCleanup = false;
    const pendingTypes = new Set();
    return function syncTokens(snap, replay = false) {
      const confirmed = !snap.metadata?.fromCache && !snap.metadata?.hasPendingWrites;
      const changes = catalogChanges(snap,replay);
      let movesOnly = true;
      let movedHere = false;
      let boardChanged = false;
      let estimateTargetsChanged = false;
      let selectedTokenChanged = false;
      const ordinalPeerKeys = new Set();
      changes.forEach(ch => {
       try {
        const id=ch.doc.id;
        let data=normalizeTurnFlags({id,...ch.doc.data()}, _turnEpoch());
        const prev = VS.tokens[id], previousData = prev?.data;
        const remove = ch.type === 'removed' || !inScope(data);
        if (remove && (!previousData || !inScope(previousData))) return;
        // Les données peuvent d'abord arriver du cache puis être confirmées
        // sans modification. Ne réparer un type qu'après cette confirmation.
        if (STATE.isAdmin) {
          if (!remove && !data.type && (data.characterId || data.npcId)) pendingTypes.add(id);
          else pendingTypes.delete(id);
        }
        const change = remove ? 'full' : tokenChange(received.get(previousData),data);
        if (change === 'same' && tokenChange(previousData,data) === 'same') return;
        const incoming = remove ? null : {...data};
        if (change !== 'move') movesOnly = false;
        const here = data.pageId === VS.activePage?.id || previousData?.pageId === VS.activePage?.id;
        if (here && (remove || !previousData || data.col !== previousData.col || data.row !== previousData.row ||
            data.pageId !== previousData.pageId || data.visible !== previousData.visible)) boardChanged = true;
        if (change !== 'move' && (ch.type==='added' || ch.type==='removed'
            || (previousData && (_tokenOrdinalKey(previousData)!==_tokenOrdinalKey(data)
              || _tokenOrdinalName(previousData)!==_tokenOrdinalName(data))))) {
          const previousKey=_tokenOrdinalKey(previousData);
          const nextKey=_tokenOrdinalKey(data);
          if (previousKey) ordinalPeerKeys.add(previousKey);
          if (ch.type!=='removed' && nextKey) ordinalPeerKeys.add(nextKey);
        }
        // Hors périmètre (supprimé, ou sorti du flux : changement de scène…) :
        // on ne retire le token local que s'il relève encore de CE flux. S'il a
        // déjà été mis à jour par un autre flux, celui-ci fait foi.
        if (remove) {
          if (VS.tokens[id]?.data?.type === 'enemy') estimateTargetsChanged = true;
          _keyboardOptimisticMoves.delete(id);
          if (id===_tipPending || id===_tokenTooltip?.dataset.tokenId) _hideTokenTooltip();
          VS.tokens[id]?.shape?.destroy(); delete VS.tokens[id];
          if (VS.selected===id) _deselect();
          VS.layers.token?.batchDraw(); return;
        }
        // Une écriture Firestore plus ancienne peut revenir pendant que le joueur
        // maintient une flèche. On conserve alors la dernière position affichée
        // localement, jusqu'à ce que le batch confirme cette position.
        const optimistic=_keyboardOptimisticMoves.get(id);
        if (optimistic && (data.pageId !== optimistic.pageId || !_canControlToken(data))) {
          _keyboardOptimisticMoves.delete(id);
        } else if (optimistic && !_keyboardPatchMatches(data, optimistic.patch)) {
          data={...data,...optimistic.patch};
        }
        received.set(data,incoming);
        if (change === 'move') {
          // Un retour local sur une case déjà affichée ne relance ni l'animation,
          // ni les calculs de portée. Conserver la référence pendant un glisser.
          if (tokenChange(previousData,data) === 'same' && previousData.bonusMvt === received.get(previousData)?.bonusMvt) {
            received.set(previousData,received.get(data));
            return;
          }
          prev.data = data;
          if (!here) return;
          movedHere = true;
          if (!prev.shape || data.bonusMvt !== received.get(previousData)?.bonusMvt) _patchShape(id);
          else _positionPiece(prev.shape, data, .12);
          if (VS.selected === id) selectedTokenChanged = true;
          else if (!VS.selected && document.getElementById('vtt-inspector')?.dataset.tokenId === id) _renderInspectorSoon();
          return;
        }
        if (data.type === 'enemy' && (!prev || prev.data.type !== data.type || prev.data.beastId !== data.beastId)) {
          estimateTargetsChanged = true;
        }
        if (prev) {
          const changedPage=prev.data.pageId!==data.pageId;
          prev.data=data;
          if (changedPage) {
            prev.shape?.destroy(); prev.shape=null;
            if (VS.selected === id && data.pageId !== VS.activePage?.id) _deselect();
            if (VS.activePage&&data.pageId===VS.activePage.id&&(data.visible||STATE.isAdmin)) {
              const shape=_buildShape(data);
              VS.tokens[id]={data,shape}; VS.layers.token?.add(shape); VS.layers.token?.batchDraw();
            } else {
              VS.tokens[id]={data,shape:null};
            }
          } else {
            _patchShape(id);
          }
          if (VS.selected===id) selectedTokenChanged = true;
          else if (!VS.selected && document.getElementById('vtt-inspector')?.dataset.tokenId === id) _renderInspectorSoon();
        } else {
          VS.tokens[id]={data,shape:null};
          if (VS.activePage&&data.pageId===VS.activePage.id&&(data.visible||STATE.isAdmin)) {
            const shape=_buildShape(data);
            VS.tokens[id].shape=shape;
            VS.layers.token?.add(shape); VS.layers.token?.batchDraw();
          }
        }
       } catch (e) { _vttPanelError('Token', e, null); }
      });
      if (ordinalPeerKeys.size) {
        Object.entries(VS.tokens).forEach(([id, entry])=>{
          if (entry?.shape && ordinalPeerKeys.has(_tokenOrdinalKey(entry.data))) _patchShape(id);
        });
      }
      if (!movesOnly || movedHere) {
        _checkPlayerSelection();
        _syncTokenStackVisuals();
        if (!movesOnly) {
          _vttRefreshChatPortraits();
          _refreshMiniSpells();
        }
        _syncLiveResolution();
        _syncPartyPreview();
        // Une pile doit être complète avant le recalcul. Si seul un voisin
        // se déplace, conserver le trajet préparé et mettre à jour ses cibles.
        if (selectedTokenChanged && VS.selected) {
          VS.tokens[VS.selected]?.shape?.moveToTop();
          _refreshRanges(VS.selected, VS.tokens[VS.selected]?.data, movesOnly);
        } else if (boardChanged) _rangePositionsChanged();
        _renderCombatTrackerSoon();
      }
      if (confirmed && pendingTypes.size) {
        for (const id of pendingTypes) {
          const data = VS.tokens[id]?.data;
          if (!data || data.type || !inScope(data) || !(data.characterId || data.npcId)) continue;
          void updateDoc(_tokRef(id), { type: data.characterId ? 'player' : 'npc' })
            .catch(error => console.warn('[vtt] Réparation du type de pion', error));
        }
        pendingTypes.clear();
      }
      if (marksReady && confirmed) {
        _markToksReady(marksReady);
        if (marksReady === 'player' && !_playerReserve?.ready) {
          _playerReserve?.confirm();
          // Tous les PJ peuvent déjà être présents sur la scène. Dans ce cas
          // aucun pion ne change, mais « Placer » doit quitter son état d'attente.
          _renderTraySoon();
          _refreshFinderIfOpen();
          _renderShortRest();
          _checkShortRestAutoApply();
        }
      }
      if (!movesOnly) needsCleanup = true;
      if (confirmed && needsCleanup) {
        needsCleanup = false;
        void _cleanupReserveDuplicates();
        _scheduleDelegationSync();
      }
      if (movesOnly) {
        if (movedHere) fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
        return;
      }
      if (estimateTargetsChanged) _vttRefreshCombatHpEstimates();
      // Joueur : dès que son token apparaît/arrive sur la carte active, on affiche sa
      // fiche sans clic (gardé : seulement si rien n'est sélectionné).
      if (!STATE.isAdmin) _vttAutoSelectOwnToken();
      _renderTraySoon();
      void _cleanupReserveSummons();
      _syncPlayerNpcWatch();
      _refreshFinderIfOpen();
      _ensureBestiaryForTokens();
      // Joueur : le bouton « Invoquer mon token » dépend de l'état de SON token
      // (créé / assigné / déplacé par le MJ). Sans ce refresh, le bouton n'apparaît
      // pas tant qu'un autre événement (changement de page) ne relance pas le rendu.
      if (!STATE.isAdmin) {
        const _myUid = STATE.user?.uid;
        if (changes.some(ch => ch.doc.data()?.ownerId === _myUid)) _renderPageTabs();
      }
      // Le fog pilote aussi la visibilité/interactivité de tous les tokens.
      if (changes.length)
        fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
      // Si la composition des joueurs présents change, le panneau "Court repos" doit suivre
      if (changes.some(ch => ch.doc.data()?.type === 'player')) {
        _renderShortRest(); _checkShortRestAutoApply();
      }
    };
  };

  // 7. Annotations (dessins + formes)
  const onAnnotationsSnapshot = snap => {
    snap.docChanges().forEach(ch => {
      const id = ch.doc.id;
      if (ch.type === 'removed') {
        // Retirer du transformer avant destroy
        if (_selectedAnnotIds.has(id)) {
          _selectedAnnotIds.delete(id);
          _annotTransformer?.nodes([]);
        }
        _annotations[id]?.shape?.destroy();
        delete _annotations[id];
        if (_selectedAnnotId === id) { _selectedAnnotId = null; }
      } else {
        const newData = { id, ...ch.doc.data() };
        if (_skipAnnotRebuild.has(id)) {
          // Transform local : le shape visuel est déjà correct — juste mettre à jour les données
          _skipAnnotRebuild.delete(id);
          if (_annotations[id]) Object.assign(_annotations[id].data, newData);
        } else {
          if (_annotations[id]) {
            // Vider le transformer avant de détruire l'ancien shape
            if (_selectedAnnotIds.has(id)) _annotTransformer?.nodes([]);
            _annotations[id].shape?.destroy();
          }
          _annotations[id] = { data: newData, shape: null };
          // Rendre sur la page active seulement
          if (VS.activePage && newData.pageId === VS.activePage.id) {
            const K = window.Konva;
            const shape = _buildAnnotShape(K, newData);
            if (shape) { _annotations[id].shape = shape; VS.layers.draw?.add(shape); }
          }
        }
      }
    });
    _updateAnnotDraggable();
    // Réappliquer le transformer sur les shapes reconstruits
    if (_selectedAnnotIds.size > 0) _applyAnnotTransformer();
    VS.layers.draw?.batchDraw();
    // Lumières de sort posées (zones avec lightRadius) → le brouillard les éclaire.
    if (VS.activePage?.fogEnabled) fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
  };

  // Réserves MJ : à la demande, indépendamment de la scène affichée.
  // Côté joueur, ses propres pions et délégations restent toujours suivis.
  const uid = STATE.user?.uid || '';
  let profilesRequested = false, profilesReady = false, partial = null, stopExtras = null;
  const isCastToken = d => (d?.type === 'player' && _playerReserve?.ready) || (d?.type === 'npc' &&
    (npcReserveWanted || partial?.includes(d.npcId) || (extrasWanted && d.improvised)));
  const watchExtras = () => {
    stopExtras = onSnapshot(query(_toksCol(), where('improvised', '==', true)),
      makeTokensHandler(d => d.improvised && d.type === 'npc'),
      error => console.warn('[vtt] Figurants indisponibles', error));
    _baseTokenUnsubs.push(() => { stopExtras?.(); stopExtras = null; });
  };
  const sharedPawns = sharedPlayerScene();
  const watchRoster = type => {
    const players = type === 'player';
    const shared = players && (VS.session?.live || VS.session?.combat?.active) && VS.session.activePageId;
    const byType = where('type', '==', type);
    const filter = shared ? or(byType, where('pageId', '==', shared)) : byType;
    const render = makeTokensHandler(d => d.type === type || (players && sharedPawns.includes(d)), { marksReady:type });
    _baseTokenUnsubs.push(watchTableCatalog(catalogKey(type),
      (next, error) => onSnapshot(query(_toksCol(), filter), {includeMetadataChanges:true},
        shared ? snap => next(withRosterScene(snap, shared)) : next, error),
      (snap, replay) => {
        const takeover = players && sharedPawns.update(snap);
        render(snap, replay || takeover);
      },
      error => {
        if (players) { sharedPawns.reset(); _pausePlayerTokens(); _playerReserve?.fail(); }
        console.warn('[vtt] Réserve indisponible', type, error);
      },
    ));
  };
  const bindPlayers = () => {
    const gate = _playerReserve = playerReserveGate(() => watchRoster('player'), () => {
      _renderTraySoon();
      _refreshFinderIfOpen();
      showNotif('Personnages indisponibles. Vérifie la connexion puis réessaie.', 'warning');
    });
    const audit = _onlinePlayers = onlinePlayerAudit({
      context:() => {
        if (gate.open || !STATE.isAdmin || !sessionReady || !_charsReady || !pagesReady || document.hidden) return;
        if (VS.activePage?.id && !_sceneSnapshots?.pawns) return;
        return {characters:VS.characters, tokens:Object.values(VS.tokens).map(e => e.data), presence:VS.presence, uid};
      },
      queryLinks:async ids => {
        const snap = await getDocsFromServer(query(_toksCol(), where('characterId','in',ids)));
        if (!snap.metadata?.fromCache && !snap.metadata?.hasPendingWrites) return snap.docs.map(d => d.data());
      },
      expand:() => gate.request(),
    });
    _baseTokenUnsubs.push(() => {
      audit.stop();
      sharedPawns.reset();
      _pausePlayerTokens();
      gate.reset();
      _playerReserve = _onlinePlayers = null;
    });
    // Une séance ouverte ne requiert pas à elle seule tous les PJ. Placer,
    // repos et changement de round attendent déjà la réserve complète.
    if (hasTableCatalog(catalogKey('player')) || _distributionOpen || VS.session?.shortRest?.vote) gate.request();
    else audit.schedule();
  };
  const allNpcTokens = () => {
    if (npcReserveWanted) return;
    npcReserveWanted = true;
    partial?.stop();
    stopExtras?.();
    stopExtras = partial = null;
    if (_baseTokenUnsubs.length) watchRoster('npc');
    _renderTraySoon();
    _refreshFinderIfOpen();
  };
  const tokenGroups = () => {
    const group = npcWindow({
      listen(ids, ready, fail) {
        const receive = makeTokensHandler(d => ids.includes(d.npcId));
        return onSnapshot(query(_toksCol(), where('npcId', 'in', ids)), { includeMetadataChanges:true }, snap => {
          if (group !== partial) return;
          if (!snap.metadata.fromCache && !snap.metadata.hasPendingWrites) {
            // Les anciens pions sans type ne sont pas classables dans la réserve.
            // Seul le contrôle exhaustif peut les réparer sans en créer un second.
            ready(new Set(snap.docs.map(d => d.data()).filter(t => t.type === 'npc').map(t => t.npcId)));
          }
          if (group === partial) receive(snap);
        }, fail);
      },
      fallback:allNpcTokens,
    });
    _baseTokenUnsubs.push(() => {
      group.stop();
      if (group === partial) partial = null;
    });
    return group;
  };
  _openNpcReserve = (filter, queryText, count) => {
    if (!STATE.isAdmin || npcReserveWanted) return;
    if (filter === 'improvised') {
      if (!extrasWanted && _baseTokenUnsubs.length) watchExtras();
      extrasWanted = true;
      return;
    }
    if (!profilesRequested) {
      profilesRequested = true;
      VS.unsubs.push(subscribeCollection('npcs', (data, confirmed) => {
        if (!confirmed) return;
        _stopPlayerNpcWatch();
        profilesReady = true;
        applyNpcs(data, true);
        _renderTraySoon();
        _refreshFinderIfOpen();
      }, { withSyncState: true }));
    }
    // « Tout » inclut aussi les anciens pions sans fiche. La synchronisation
    // initiale d'une petite réserve est plus simple en un seul abonnement.
    if (filter === 'all' || hasTableCatalog(catalogKey('npc'))) return allNpcTokens();
    if (!profilesReady || !_baseTokenUnsubs.length) return {pending:true};
    const npcs = Object.values(VS.npcs);
    if (npcs.length <= NPC_BLOCK) return allNpcTokens();
    partial ??= tokenGroups();
    return partial.show(npcs, queryText, count);
  };
  const isMine = d => !!uid && (d?.ownerId === uid
    || (Array.isArray(d?.controlDelegates) && d.controlDelegates.includes(uid)));
  const inBaseScope = d => STATE.isAdmin ? isCastToken(d) : (!d?.pageId && isMine(d));
  _rebindSceneSubscriptions = () => {
    const pageId = VS.activePage?.id;
    // Quota : « changer » vers la scène déjà écoutée (re-clic, pellicule d'une
    // seule scène, scène créée puis ouverte) garde les flux en place au lieu de
    // relancer les deux requêtes. Seule la sélection de dessin est remise à zéro.
    if (pageId && pageId === _sceneBoundPageId && _sceneTokenUnsubs.length && _sceneAnnotUnsub && (!STATE.isAdmin || _baseTokenUnsubs.length)) {
      _selectedAnnotId = null;
      _selectedAnnotIds.clear();
      _annotTransformer?.nodes([]);
      return;
    }
    _sceneBoundPageId = null;
    const snapshots = _sceneSnapshots = pageId ? {} : null;
    const scoped = (key, render) => snap => {
      if (!snapshots || snapshots !== _sceneSnapshots) return;
      const firstPawns = key === 'pawns' && !snapshots.pawns;
      if (STATE.isAdmin) snapshots[key] = snap.metadata?.fromCache || snap.metadata?.hasPendingWrites ? null : snap;
      render(snap);
      if (firstPawns && snapshots.pawns && !_playerReserve?.open) _onlinePlayers?.schedule();
    };
    _sceneTokenUnsubs.splice(0).forEach(unsub => { try { unsub?.(); } catch { /* déjà désabonné */ } });
    if (_sceneAnnotUnsub) { try { _sceneAnnotUnsub(); } catch { /* déjà désabonné */ } _sceneAnnotUnsub = null; }

    // Retire du cache local les tokens qui ne relèvent plus d'aucun flux (scène quittée).
    for (const [id, entry] of Object.entries(VS.tokens)) {
      const d = entry?.data;
      if (!d || (pageId && d.pageId === pageId) || inBaseScope(d)) continue;
      entry.shape?.destroy?.();
      delete VS.tokens[id];
    }
    // Un seul résultat par pion : un joueur peut voir le même pion sur la
    // carte, en tant que propriétaire et au titre d’une délégation. Conserver
    // les liens hors scène (y compris les anciens pions sans pageId).
    const player = !STATE.isAdmin && uid && (pageId || pagesReady);
    const filters = [];
    if (pageId) filters.push(where('pageId', '==', pageId));
    if (player) filters.push(where('ownerId', '==', uid), where('controlDelegates', 'array-contains', uid));
    if (filters.length) {
      const receive = makeTokensHandler(d => (pageId && d.pageId === pageId) || (player && inBaseScope(d)));
      const listen = () => onSnapshot(
        query(_toksCol(), filters.length === 1 ? filters[0] : or(...filters)), {includeMetadataChanges:true},
        pageId ? scoped('pawns', receive) : receive,
        () => { _sceneBoundPageId = null; },
      );
      _sceneTokenUnsubs.push(STATE.isAdmin
        ? sharedPawns.bind(pageId, listen, (snap, replay) => {
          if (snapshots !== _sceneSnapshots) return;
          snapshots.pawns = snap.metadata?.fromCache || snap.metadata?.hasPendingWrites ? null : snap;
          if (replay) receive(snap, true);
        })
        : listen());
    }
    if (STATE.isAdmin && !_baseTokenUnsubs.length) {
      bindPlayers();
      if (npcReserveWanted) watchRoster('npc');
      else if (extrasWanted) watchExtras();
    }

    _cancelInkGesture();
    _skipAnnotRebuild.clear();
    for (const entry of Object.values(_annotations)) entry?.shape?.destroy?.();
    _annotations = {};
    _selectedAnnotId = null;
    _selectedAnnotIds.clear();
    _annotTransformer?.nodes([]);
    _syncInkActions();
    if (pageId) {
      _sceneAnnotUnsub = onSnapshot(
        query(_annotCol(), where('pageId', '==', pageId)),
        scoped('art',onAnnotationsSnapshot),
        () => { _sceneBoundPageId = null; },
      );
      _sceneBoundPageId = pageId;
    }
  };
  VS.unsubs.push(() => {
    if (_sceneHiddenTimer) clearTimeout(_sceneHiddenTimer);
    _sceneHiddenTimer = null;
    _clearSceneSubscriptions();
    _rebindSceneSubscriptions = null;
    _openNpcReserve = null;
  });
  if (_distributionOpen) _renderTraySoon();
  _rebindSceneSubscriptions();

  // Une table laissée dans un onglet masqué ne doit pas consommer indéfiniment
  // les flux les plus volumineux. Après 1 minute, tokens et dessins sont mis en
  // pause puis resynchronisés automatiquement au retour sur l'onglet.
  // Les flux visuels pausables (_watchVttStream) suivent le même cycle.
  const onSceneVisibilityChange = () => {
    if (_sceneHiddenTimer) clearTimeout(_sceneHiddenTimer);
    _sceneHiddenTimer = null;
    if (document.hidden) {
      _flushKeyboardMovesNow();
      _sceneHiddenTimer = setTimeout(() => {
        _sceneHiddenTimer = null;
        if (!document.hidden) return;
        _clearSceneSubscriptions();
        _pauseVttStreams();
      }, VTT_HIDDEN_PAUSE_MS);
      return;
    }
    if (STATE.isAdmin && !_sceneTokenUnsubs.length && !_sceneAnnotUnsub) _rebindSceneSubscriptions?.();
    _resumeVttStreams();
  };
  document.addEventListener('visibilitychange', onSceneVisibilityChange);
  VS.unsubs.push(() => document.removeEventListener('visibilitychange', onSceneVisibilityChange));
  onSceneVisibilityChange();

  // 8. Ciblage multi-sorts temps réel (lignes pointillées broadcast)
  // Les snapshots livrés jusqu'à la 1ʳᵉ confirmation serveur (cache, puis casts
  // lancés pendant l'absence — montage ou retour sur l'onglet) « amorcent » :
  // leurs sigils sont marqués vus SANS être rejoués, sinon les runes des casts
  // précédents se redessineraient. `includeMetadataChanges` garantit cette
  // confirmation même si rien n'a changé (sans lecture facturée).
  _watchVttStream(() => {
    let primed = false;
    const recent = query(_castingCol(), where('updatedAt', '>', Date.now() - 300_000));
    return onSnapshot(recent, { includeMetadataChanges: true }, snap => {
      _renderRemoteCastings(snap.docs, !primed);
      if (!snap.metadata.fromCache) primed = true;
    }, () => {});
  });

  // 9. Pings visuels temps réel. La présence utilise désormais la collection
  // app-wide partagée via vtt-presence.js (un seul listener dans toute l'app).
  // Le seuil est recalculé seulement au montage / retour d'onglet. Garder
  // une marge pour le décalage d'horloge ; le rendu filtre la durée exacte.
  _watchVttStream(() => onSnapshot(query(_pingsCol(), where('createdAt', '>', new Date(Date.now() - 120_000))), snap => {
    _renderPings(snap.docs.map(d => ({ ...d.data(), id:d.id })));
  }, err => console.warn('[vtt] Signaux indisponibles', err)));

  // 10. Réactions émotes temps réel (> 12 s ignorées, donc rien de rejoué au retour)
  _watchVttStream(() => onSnapshot(query(_reactionsCol(), where('createdAt', '>', Date.now() - 120_000)), snap => {
    const now = Date.now();
    snap.docChanges().forEach(change => {
      if (change.type === 'removed') return;
      const r = { ...change.doc.data(), id:change.doc.id };
      if (!r.emoteUrl || (r.pageId && r.pageId !== VS.activePage?.id)) return;
      // createdAt stocké comme nombre (ms) — pas de serverTimestamp
      const ts = typeof r.createdAt === 'number' ? r.createdAt : r.createdAt?.toMillis?.() ?? now;
      if (now - ts > 12000) return; // ignorer les réactions de plus de 12s
      const key = `${r.id}_${ts}`;
      // _renderedReactions.has(key) bloque le double affichage pour l'émetteur
      _showEmoteBubble(r.tokenId, r.emoteUrl, r.emoteName, key, {
        big: !!r.big,
        targetTokenId: r.targetTokenId || null,
        count: r.count || 1,
        remote: r.id !== STATE.user?.uid,
      });
    });
  }, err => {
    console.error('[vtt] réactions émotes — erreur listener:', err);
  }));

  // Bibliothèque de cartes (MJ only)
  if (STATE.isAdmin) {
    VS.mapLibUnsub = onSnapshot(_mapLibRef(), snap => {
      VS.mapLib = snap.exists() ? snap.data() : {};
      if (!Array.isArray(VS.mapLib.folders)) VS.mapLib.folders = [];
      if (!Array.isArray(VS.mapLib.images))  VS.mapLib.images  = [];
      const cleaned = dedupeMapLibraryImages(VS.mapLib.images);
      VS.mapLib.images = cleaned.images;
      _renderLibSection();
      // Le premier snapshot peut provenir du cache local et être ancien. On ne
      // réécrit qu'après confirmation serveur afin de ne jamais écraser un ajout
      // récent fait depuis un autre onglet.
      if (cleaned.removed && !snap.metadata.fromCache && !_mapLibCleanupWrite) {
        _mapLibCleanupWrite = _saveMapLib()
          .then(() => showNotif(`🧹 Bibliothèque nettoyée : ${plural(cleaned.removed, 'doublon')} supprimé${cleaned.removed > 1 ? 's' : ''}.`, 'success'))
          .catch(error => console.error('[vtt] nettoyage automatique bibliothèque', error))
          .finally(() => { _mapLibCleanupWrite = null; });
      }
    }, () => {});
  }

  // Butin d'aventure : le listener du document est démarré au montage du dock
  // pour maintenir son badge « nouveaux objets » sans lecture supplémentaire.

  // 12. Sons/playlists VTT : listeners lazy, démarrés seulement par le panneau MJ
  // ou par une lecture musicale qui a besoin de résoudre l'URL du son courant.

  // 13. État musique — sync pour tous les clients
  VS.unsubs.push(onSnapshot(_musicStateRef(), snap => {
    _syncMusicPlayback(snap.exists() ? snap.data() : {});
  }, ()=>{}));
}

// ═══════════════════════════════════════════════════════════════════
// MENU CONTEXTUEL (clic-droit images)
// ═══════════════════════════════════════════════════════════════════
// [menu contextuel _showCtxMenu / _hideCtxMenu → vtt-utils.js (importés en haut)]

// ── Mode édition carte ───────────────────────────────────────────
function _setMapMode(on) {
  if (!STATE.isAdmin) return;
  if (on && !VS.mapMode) { _deselectAnnot(); _deselect(); }
  if (!on) clearMapFocus();
  VS.mapMode = !!on;
  const stack = document.getElementById('vtt-map-stack');
  if (stack) stack.hidden = true;
  if (on) renderMapStack();
  // En édition, attraper une image sous un pion ou une porte ne doit pas les activer.
  for (const layer of [VS.layers.token,VS.layers.walls,VS.layers.draw,VS.layers.grid]) {
    if (!layer) continue;
    if (on && layer.listening()) {
      layer.setAttr('mapEditingPaused',true);
      layer.listening(false);
      layer.batchDraw();
    } else if (!on && layer.getAttr('mapEditingPaused')) {
      layer.setAttr('mapEditingPaused',false);
      layer.listening(true);
      layer.batchDraw();
    }
  }
  document.getElementById('vtt-root')?.toggleAttribute('data-map-editing', !!on);
  VS.layers.map?.listening(on);
  VS.layers.mapFg?.listening(on);
  // Mettre à jour le draggable de toutes les images existantes
  const toggle = lyr => lyr?.find('Image').forEach(ki=>ki.draggable(on && !ki.getAttr('placementLocked')));
  toggle(VS.layers.map); toggle(VS.layers.mapFg);
  if (!on) {
    VS.imgTr?.nodes([]); VS.imgTrFg?.nodes([]); VS.selImg=null;
    VS.layers.map?.batchDraw(); VS.layers.mapFg?.batchDraw();
    _hideCtxMenu();
  }
  const btn=document.getElementById('vtt-map-mode-btn');
  if (btn) {
    btn.classList.toggle('active', on);
    btn.classList.toggle('is-unlocked', on);
    btn.setAttribute('aria-pressed', String(on));
    btn.setAttribute('aria-label', on ? 'Verrouiller les images' : 'Déverrouiller les images');
    btn.dataset.locked = String(!on);
    btn.innerHTML = `<svg class="vtt-tool-icon" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0${on ? '' : 'v3'}M12 14v3"/></svg>
      <kbd aria-hidden="true" class="vtt-rail-key">L</kbd>
      <span class="vtt-map-copy"><span><strong>${on ? 'Verrouiller les images' : 'Modifier les images'}</strong><kbd>L</kbd></span>
        <small>${on ? 'Terminer le placement des images.' : 'Déverrouiller pour déplacer ou redimensionner.'}</small></span>`;
    const select = document.querySelector('#vtt-tool-rail [data-tool="select"]');
    select?.classList.toggle('active', !on && VS.tool === 'select');
    select?.setAttribute('aria-pressed', String(!on && VS.tool === 'select'));
  }
}
function _vttToggleMapMode() {
  if (!STATE.isAdmin) return;
  const unlock = !VS.mapMode;
  if (unlock) {
    _closeTableTools();
    _clearTableInteraction();
  }
  _setMapMode(unlock);
}

// ═══════════════════════════════════════════════════════════════════
// CHAT & LOG DE DÉS
// ═══════════════════════════════════════════════════════════════════
// ── Émotes ──────────────────────────────────────────────────────────
// [Émotes + dés libres (picker/favoris/gestion/mode de jet/compétences) → vtt-emotes.js]

// Fusionne le log public et (pour le MJ) les jets cachés, trie chronologiquement
// et garde les 80 plus récents — quelle que soit la collection qui vient de changer.
// [Chat & log de dés (rendu/envoi/réponses) → vtt-chat.js (importé en haut)]

// ═══════════════════════════════════════════════════════════════════
// ACTIONS GLOBALES
// ═══════════════════════════════════════════════════════════════════
function _vttAdvancedPremium() { return hasAdventurePremiumAccess(STATE.adventure); }
function _vttPremiumInfo() {
  showNotif('VTT avancé Premium : brouillard de guerre, murs et éclairage dynamique.', 'info');
}
function _vttTool(t) {
  if (t === 'signal') {
    if (VS.tool === 'signal') return _closeTableTools();
    if (_regiePlacement || _zoneCtx || _mtCtx || _aimOpt || _selfCtx || document.getElementById('vtt-action-hud')?.classList.contains('show')) {
      showNotif('Termine le ciblage ou le placement avant de signaler un point.', 'info');
      return;
    }
  }
  if (t === 'select') {
    if (_regiePlacement) _vttCancelRegiePlacement();
    return _closeTableTools();
  }
  if (t === 'walls' && !_vttAdvancedPremium()) {
    _vttPremiumInfo();
    return _setTool('select');
  }
  if (VS.tool === t && t !== 'select') {
    if (_vttToolPanel !== t) _vttToolPanel = t;
    else {
      _vttToolPanelCollapsed[t] = !_vttToolPanelCollapsed[t];
      lsJson.set(_VTT_TOOL_PANEL_STORAGE, _vttToolPanelCollapsed);
    }
    return _vttRefreshToolPanels();
  }
  return _setTool(t);
}

function _vttOpenKeyboardHelp() {
  if (VS.tool === 'signal') _closeTableTools();
  if (_vttToolPanel === 'keys') {
    _vttToolPanel = ['ruler','draw','walls'].includes(VS.tool) ? VS.tool : null;
    if (!_vttToolPanel) _showTableTools(false);
  } else _vttToolPanel = 'keys';
  _vttRefreshToolPanels();
}

function _vttToolPanelToggle(panel) {
  if (!panel || panel === 'keys') return;
  _vttToolPanelCollapsed[panel] = !_vttToolPanelCollapsed[panel];
  lsJson.set(_VTT_TOOL_PANEL_STORAGE, _vttToolPanelCollapsed);
  _vttRefreshToolPanels();
}

function _vttToolPanelClose(panel) {
  if (panel === 'keys') return _vttOpenKeyboardHelp();
  _closeTableTools();
}

function _vttStructureHelpToggle() {
  _vttStructureHelp = !_vttStructureHelp;
  _vttRefreshToolPanels();
}

function _vttToolHint() {
  if (_vttToolPanel === 'draw') return {
    pencil:'Glisse pour tracer à main levée.', line:'Maj : aligner le trait tous les 45°.',
    arrow:'Glisse vers la cible. Maj : aligner tous les 45°.',
    rect:'Maj : tracer un carré.', circle:'Glisse depuis le centre pour régler le rayon.',
    poly:'Un appui par sommet. Reviens au départ ou appuie sur Entrée pour fermer.',
    eraser:'Glisse sur les dessins à effacer. Échap pour annuler avant de relâcher.',
  }[_drawShape];
  if (_vttToolPanel === 'walls') return {
    wall:'Trace un mur pour bloquer la vue et le passage.', room:'Trace un rectangle pour créer quatre murs.',
    door:'Trace sur un mur pour y insérer une porte, ou pose-la seule.',
    window:'Trace sur un mur pour y insérer une vitre. La vue reste libre.',
    adjust:'Glisse une poignée pour déplacer un sommet, ou le milieu pour déplacer le segment. Maj pour affiner.',
    light:'Clique pour placer une source. Clic droit pour ajuster son rayon.',
    hide:'Glisse un rectangle à masquer aux joueurs.', reveal:'Glisse un rectangle à révéler.',
    private:'Un clic marque une case. Glisse pour tracer une zone ou déplacer un repère. Clique dessus pour le modifier.',
    eraser:{ private:'Clique uniquement les repères privés à retirer.', walls:'Clique une structure à effacer.', lights:'Clique une source à effacer.', fog:'Clique une zone à effacer. La plus récente passe en premier.' }[_vttFogTabName],
  }[_vttFogActiveTool];
  return '';
}

function _clearTableInteraction() {
  if (_regiePlacement) _vttCancelRegiePlacement();
  _cancelTargeting();
  _hideActBar();
  _closeDicePanel();
  if (_slideOpen && !_slidePinned) _vttSlideClose();
  document.getElementById('vtt-pocket')?.setAttribute('aria-expanded','false');
  _clearHL();
  _setAttackRing(_attackSrc, false);
  _attackSrc = null;
}

function _showTableTools(open) {
  const panel = document.getElementById('vtt-map-tools');
  if (!panel) return;
  if (open && panel.hidden) {
    if (_vttToolPanel !== 'signal') _clearTableInteraction();
    else _clearHL();
    _uncoverPlayfield();
  }
  panel.hidden = !open;
  panel.dataset.panel = _vttToolPanel || '';
  panel.classList.toggle('is-folded', !!_vttToolPanel && !!_vttToolPanelCollapsed[_vttToolPanel]);
  if (open && panel.dataset.lastPanel !== panel.dataset.panel) {
    panel.scrollTop = 0;
    panel.dataset.lastPanel = panel.dataset.panel;
  }
}

function _closeTableTools() {
  _showTableTools(false);
  if (VS.mapMode) _setMapMode(false);
  if (VS.tool !== 'select' || _vttToolPanel) _setTool('select');
}

function _vttRefreshRulerMeasure() {
  const rulerValue = document.getElementById('vtt-ruler-value');
  if (!rulerValue) return;
  const cells = rulerCells();
  const signature = cells == null ? 'none' : String(cells);
  if (rulerValue.dataset.value === signature) return;
  rulerValue.dataset.value = signature;
  rulerValue.innerHTML = cells == null
    ? '<b>—</b><span>Choisis le point de départ</span>'
    : `<b>${cells}</b><span>case${cells > 1 ? 's' : ''} · ${(cells * CELL_M).toLocaleString('fr-FR')} m</span>`;
}

function _vttRefreshToolPanels() {
  if (_vttToolPanel) _showTableTools(true);
  document.querySelectorAll('.vtt-tool-panel').forEach(panel => {
    const open = panel.dataset.panel === _vttToolPanel;
    panel.hidden = !open;
    panel.classList.toggle('is-collapsed', open && !!_vttToolPanelCollapsed[panel.dataset.panel]);
  });
  document.querySelectorAll('.vtt-tool[data-tool-panel]').forEach(btn => {
    btn.classList.toggle('has-panel-dot', !!_vttToolPanelCollapsed[btn.dataset.toolPanel]);
    btn.classList.toggle('panel-open', btn.dataset.toolPanel === _vttToolPanel);
  });
  const ink = document.getElementById('vtt-draw-bar');
  if (ink) {
    const canFill = ['rect','circle','poly'].includes(_drawShape);
    const erasing = _drawShape === 'eraser';
    const custom = ink.querySelector('input[type=color]');
    if (custom) custom.value = _drawColor;
    const mark = (btn, on, disabled = false) => {
      if (!btn) return;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-pressed', String(on));
      btn.disabled = disabled;
    };
    ink.querySelectorAll('.vtt-draw-btn').forEach(btn => mark(btn, btn.dataset.vttArgs === _drawShape));
    ink.querySelectorAll('.vtt-draw-color').forEach(btn => mark(btn, btn.dataset.color === _drawColor, erasing));
    ink.querySelectorAll('.vtt-draw-wbtn').forEach(btn => mark(btn, Number(btn.dataset.w) === _drawWidth, erasing));
    mark(ink.querySelector('#vtt-draw-fill-btn'), canFill && _drawFill, !canFill);
    mark(ink.querySelector('#vtt-draw-dash-btn'), !erasing && _drawDash, erasing);
    if (custom) custom.disabled = erasing;
    const preview = ink.querySelector('.vtt-ink-sample path');
    if (preview) {
      preview.setAttribute('stroke', _drawColor);
      preview.setAttribute('stroke-width', _drawWidth);
      preview.setAttribute('stroke-dasharray', inkStyle(_drawWidth, _drawDash).dash?.join(' ') || 'none');
    }
    const width = ink.querySelector('[data-ink-width]');
    if (width) width.textContent = _drawWidth + ' px';
    _polyLive?.setAttrs({ stroke:_drawColor, strokeWidth:_drawWidth,
      fill:_drawFill ? _drawColor+'30' : 'transparent', dash:inkStyle(_drawWidth, _drawDash).dash || [] });
    _syncInkActions();
  }
  _refreshWallsBar(VS.activePage);
  document.querySelectorAll('[data-scene-tab]').forEach(btn =>
    btn.setAttribute('aria-pressed',String(btn.dataset.sceneTab === _vttFogTabName)));
  document.querySelectorAll('[data-scene-pane]').forEach(pane => { pane.hidden = pane.dataset.scenePane !== _vttFogTabName; });
  if (_vttToolPanel === 'walls' && !_vttToolPanelCollapsed.walls && _vttFogTabName === 'private') readGmAlerts();
  document.getElementById('vtt-structure-help')?.classList.toggle('open', _vttStructureHelp);
  document.getElementById('vtt-structure-help-btn')?.classList.toggle('active', _vttStructureHelp);
  document.querySelectorAll('[data-vtt-panel-collapse]').forEach(btn => {
    const panel = btn.dataset.vttPanelCollapse;
    const section = btn.closest('.vtt-tool-panel');
    if (section && (panel === 'draw' || panel === 'walls')) {
      const current = section.querySelector(panel === 'draw' ? '.vtt-draw-btn.active' : '[data-fog-tool].active');
      const heading = section.querySelector('h3');
      heading.textContent = _vttToolPanelCollapsed[panel] && current ? current.textContent.trim() :
        (panel === 'draw' ? 'Dessin' : 'Structures');
    }
    btn.innerHTML = _vttToolPanelCollapsed[panel] ? _vttToolIcon('max') :
      `${_vttToolIcon('min')}<span class="vtt-tool-fold-label">Replier</span>`;
    btn.title = _vttToolPanelCollapsed[panel] ? 'Déplier' : 'Replier';
    btn.setAttribute('aria-label', btn.title);
    btn.setAttribute('aria-expanded', String(!_vttToolPanelCollapsed[panel]));
  });
  _vttRefreshRulerMeasure();
  const hint = document.querySelector('.vtt-tool-panel:not([hidden]) [data-vtt-tool-hint]');
  if (hint) hint.textContent = _vttToolHint();

}
// ── Courir : double le mouvement de base pour ce tour ───────────────
async function _vttCourir(id) {
  const tok = VS.tokens[id]?.data;
  if (!tok || !_canControlToken(tok) || !VS.session?.combat?.active || tok.pageId !== VS.activePage?.id) return false;
  if (tok.bonusMvt > 0) { showNotif('Course déjà utilisée ce tour', 'error'); return false; }
  const bonus = _moveBudget(tok).baseMovement;
  if (!bonus) { showNotif('Aucun déplacement disponible pour courir.', 'info'); return false; }
  const patch = _stampTurn(tok, { bonusMvt: bonus, moveOrigin:_combatMoveOrigin(tok) });
  const previous = Object.fromEntries(Object.keys(patch).map(key => [key, tok[key]]));
  _vttPatchTokenOptimistically(id, patch);
  try {
    await updateDoc(_tokRef(id), patch);
  } catch (error) {
    _vttPatchTokenOptimistically(id, previous);
    console.error('[vtt] course non appliquée', error);
    showNotif('Erreur', 'error');
    return false;
  }
  if (VS.selected===id) _refreshRanges(id, tok);
  showNotif(`🏃 Course ! +${bonus} cases de mouvement`, 'success');
  return true;
}

// ── Déplacement clavier (flèches + pavé numérique) ──────────────────
// Le canvas bouge immédiatement. Les répétitions clavier sont ensuite regroupées
// dans une seule écriture Firestore (avec un envoi intermédiaire lors d'un appui
// prolongé), ce qui évite que la latence réseau ralentisse les déplacements.
// Quota : chaque écriture est relue par chaque client connecté. 300 ms d'arrêt
// (au lieu de 85) regroupent un déplacement case par case (appuis espacés de
// ~150-250 ms) en une seule écriture ; seul l'affichage chez les AUTRES joueurs
// arrive ~0,2 s plus tard. Le mouvement local et ses règles sont inchangés.
const _keyboardOptimisticMoves = new Map();
const KEYBOARD_REMOTE_SYNC_MS = 600;
const KEYBOARD_IDLE_COMMIT_MS = 300;
let _keyboardFlushTimer = null;
let _keyboardRangeTimer = null;
let _keyboardFogTimer = null;
let _keyboardBurstStartedAt = 0;
let _keyboardFlushRunning = null;
let _keyboardRevision = 0;

function _keyboardPatchMatches(data, patch) {
  if ((Number(data?.col)||0)!==(Number(patch?.col)||0)) return false;
  if ((Number(data?.row)||0)!==(Number(patch?.row)||0)) return false;
  if (Object.hasOwn(patch||{}, 'movedCells')
      && (Number(data?.movedCells)||0)!==(Number(patch.movedCells)||0)) return false;
  return true;
}

function _resetKeyboardMovement({ persist=false } = {}) {
  if (_keyboardFlushTimer) clearTimeout(_keyboardFlushTimer);
  if (_keyboardRangeTimer) clearTimeout(_keyboardRangeTimer);
  if (_keyboardFogTimer) clearTimeout(_keyboardFogTimer);
  // Une navigation dans les KEYBOARD_IDLE_COMMIT_MS suivant un appui ne doit
  // pas perdre le dernier pas. Les écritures Firestore du client restent ordonnées, y compris
  // si un précédent batch est encore en transit.
  const unsent = persist ? [..._keyboardOptimisticMoves].filter(([,entry]) => !entry.sending) : [];
  if (unsent.length) {
    const batch=writeBatch(db);
    unsent.forEach(([id,entry])=>batch.update(_tokRef(id), entry.patch));
    void batch.commit().catch(error=>console.error('[vtt] sauvegarde finale déplacement clavier', error));
  }
  _keyboardFlushTimer=null;
  _keyboardRangeTimer=null;
  _keyboardFogTimer=null;
  _keyboardBurstStartedAt=0;
  _keyboardFlushRunning=null;
  _keyboardOptimisticMoves.clear();
}

function _scheduleKeyboardRangeRefresh(ids) {
  if (_keyboardRangeTimer) clearTimeout(_keyboardRangeTimer);
  _keyboardRangeTimer=setTimeout(()=>{
    _keyboardRangeTimer=null;
    const id=VS.selected && ids.includes(VS.selected) ? VS.selected : null;
    if (id) _refreshRanges(id, VS.tokens[id]?.data, true);
  }, 70);
}

function _scheduleKeyboardFogRefresh() {
  if (_keyboardFogTimer) return;
  // Le recalcul du masque de vision est bien plus coûteux que le mouvement du
  // token. 20 images/s suffisent pour le brouillard sans ralentir le canvas.
  _keyboardFogTimer=setTimeout(()=>{
    _keyboardFogTimer=null;
    if (VS.activePage) fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
  }, 50);
}

// Envoi immédiat de ce qui attend (onglet masqué, fermeture) : la fenêtre de
// regroupement ne doit jamais laisser un pas non synchronisé.
function _flushKeyboardMovesNow() {
  if (!_keyboardOptimisticMoves.size) return;
  if (_keyboardFlushTimer) clearTimeout(_keyboardFlushTimer);
  _keyboardFlushTimer=null;
  void _flushKeyboardMoves();
}

function _scheduleKeyboardFlush() {
  const now=Date.now();
  if (!_keyboardBurstStartedAt) _keyboardBurstStartedAt=now;
  const heldFor=now-_keyboardBurstStartedAt;
  if (_keyboardFlushTimer) clearTimeout(_keyboardFlushTimer);
  // Commit rapide à l'arrêt, mais seulement ~1,7 fois/s lors d'un appui long.
  // Le canvas local reste fluide ; les écritures et lectures diffusées à tous
  // les participants sont fortement réduites.
  _keyboardFlushTimer=setTimeout(
    _flushKeyboardMoves,
    heldFor>=KEYBOARD_REMOTE_SYNC_MS ? 0 : KEYBOARD_IDLE_COMMIT_MS,
  );
}

async function _flushKeyboardMoves() {
  _keyboardFlushTimer=null;
  if (_keyboardFlushRunning) {
    _keyboardFlushTimer=setTimeout(_flushKeyboardMoves, 45);
    return;
  }
  const pending=[..._keyboardOptimisticMoves.entries()];
  if (!pending.length) { _keyboardBurstStartedAt=0; return; }

  _keyboardFlushRunning=pending;
  _keyboardBurstStartedAt=0;
  const batch=writeBatch(db);
  pending.forEach(([id, entry])=>{
    entry.sending = true;
    batch.update(_tokRef(id), entry.patch);
  });
  try {
    await batch.commit();
    if (_keyboardFlushRunning !== pending) return;
    pending.forEach(([id,entry])=>{
      const current=_keyboardOptimisticMoves.get(id);
      if (!current) return;
      if (current.revision===entry.revision) {
        _keyboardOptimisticMoves.delete(id);
      } else if (current.revision>entry.revision) {
        // Si le joueur a continué à bouger pendant l'écriture, cette position
        // devient le nouveau point de repli confirmé.
        current.confirmed={...current.confirmed,...entry.patch};
      }
    });
  } catch (error) {
    if (_keyboardFlushRunning !== pending) return;
    console.error('[vtt] synchronisation déplacement clavier', error);
    // Seuls les pions de ce lot sont concernés, pas une autre sélection
    // ni un clic qui a repris la main entre-temps.
    let restored = false;
    for (const [id] of pending) {
      const current = _keyboardOptimisticMoves.get(id);
      if (!current) continue;
      _keyboardOptimisticMoves.delete(id);
      const token = VS.tokens[id]?.data;
      if (!token || token.pageId !== current.pageId) continue;
      Object.assign(token,current.confirmed);
      _positionPiece(VS.tokens[id]?.shape,token);
      restored = true;
    }
    if (restored) {
      VS.layers.token?.batchDraw();
      if (VS.selected) _refreshRanges(VS.selected, null, true);
      fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
      showNotif('Déplacement non synchronisé : position rétablie.', 'error');
    }
  } finally {
    if (_keyboardFlushRunning === pending) {
      _keyboardFlushRunning = null;
      if (_keyboardOptimisticMoves.size && !_keyboardFlushTimer) _scheduleKeyboardFlush();
    }
  }
}

function _queueSelectedMove(dc, dr) {
  const ids = VS.selectedMulti.size > 0
    ? [...VS.selectedMulti]
    : (VS.selected ? [VS.selected] : []);
  if (!ids.length) return;
  _moveSelectedBy(dc, dr, ids);
}

function _moveSelectedBy(dc, dr, selectionIds = null) {
  if (!VS.activePage || VS.tool !== 'select') return;
  const ids = [...new Set((selectionIds || []).filter(Boolean))];
  if (!ids.length) return;
  const page=VS.activePage;
  const tokens=ids.map(id=>VS.tokens[id]?.data).filter(Boolean);
  if (tokens.length!==ids.length || tokens.some(token=>token.pageId!==page.id || !_canControlToken(token))) {
    if (ids.length>1) showNotif('Un token du groupe ne peut pas être déplacé.', 'info');
    return;
  }

  const plan=planGroupGridStep(tokens, {
    dc, dr, cols:page.cols, rows:page.rows, getDimensions:_tokenDims,
  });
  if (!plan.ok) {
    if (plan.reason==='bounds' && ids.length>1) showNotif('Le groupe a atteint le bord de la carte.', 'info');
    return;
  }

  for (const move of plan.moves) {
    move.rangeDestination=_movementDestination(move.token,move.col,move.row);
    if (!move.rangeDestination || move.rangeDestination.kind==='blocked') {
      showNotif(move.rangeDestination?.kind==='blocked'
        ? (ids.length>1 ? '🧱 Un token du groupe est bloqué par un obstacle.' : '🧱 Passage bloqué par un obstacle.')
        : (ids.length>1 ? 'Déplacement groupé impossible pour un token.' : 'Plus de mouvement ce tour !'), 'error');
      return;
    }
  }

  const revision=++_keyboardRevision;
  const prepared=plan.moves.map(move=>{
    const patch={ col:move.col, row:move.row };
    if (VS.session?.combat?.active) patch.moveOrigin=_combatMoveOrigin(move.token);
    if (!STATE.isAdmin && VS.session?.combat?.active) {
      patch.movedCells=(move.token.movedCells||0)+move.rangeDestination.cost;
      patch.movedThisTurn=true;
    }
    return { ...move, patch:_stampTurn(move.token, patch) };
  });

  prepared.forEach(({token,patch:next})=>{
    const {patch,previous:confirmed} = combinedStep(token,next,_keyboardOptimisticMoves.get(token.id));
    Object.assign(token, patch);
    _keyboardOptimisticMoves.set(token.id,{patch,confirmed,revision,pageId:token.pageId});
    _positionPiece(VS.tokens[token.id]?.shape, token, .065);
  });
  VS.layers.token?.batchDraw();
  _scheduleKeyboardRangeRefresh(ids);
  _scheduleKeyboardFogRefresh();
  _scheduleKeyboardFlush();
}

function _vttTestSight(mode) {
  if (!STATE.isAdmin || !_vttAdvancedPremium() || VS.tool !== 'walls') return;
  fogTestSight(mode, VS.activePage, VS.tokens);
  const panel = document.getElementById('vtt-map-tools');
  if (panel) panel.scrollTop = 0;
  panel?.querySelector(mode === 'exit' ? '[data-start-test]' : '[data-test-view][aria-pressed=true]')?.focus({ preventScroll:true });
}

function _vttFogTool(t) {
  if (!STATE.isAdmin) return;
  if (!_vttAdvancedPremium()) return _vttPremiumInfo();
  _vttFogActiveTool = t;
  fogSetEditTool(t, VS.activePage);
  _vttRefreshToolPanels();
}
function _vttFogUndo() { if (!_vttAdvancedPremium()) return _vttPremiumInfo(); if (!fogUndo()) showNotif('Rien à annuler', 'info'); _vttRefreshToolPanels(); }
function _vttFogRedo() { if (!_vttAdvancedPremium()) return _vttPremiumInfo(); if (!fogRedo()) showNotif('Rien à rétablir', 'info'); _vttRefreshToolPanels(); }
function _vttFogTab(tab) {
  const tool = { walls:'wall', lights:'light', fog:'hide', private:'private' }[tab];
  if (!tool || !STATE.isAdmin) return;
  _vttFogTabName = tab;
  _vttFogTool(tool);
}

function _vttFogSetting(key, value) {
  if (!STATE.isAdmin || !_vttAdvancedPremium() || !VS.activePage) return;
  if (key !== 'vision') return fogEditorSetting(key, value);
  const vision = Math.min(40, Math.max(1, Number(value) || fogVisionRadiusCells(VS.activePage)));
  if (vision === fogVisionRadiusCells(VS.activePage)) return _refreshWallsBar(VS.activePage);
  return _saveVisionSetting('visionRadius', vision);
}

async function _saveVisionSetting(field, next) {
  if (!_vttAdvancedPremium()) return _vttPremiumInfo();
  const page = VS.activePage;
  if (!STATE.isAdmin || !page || page[field] === next) return;
  const previous = page[field];
  const refresh = () => {
    _refreshWallsBar(page);
    if (field === 'lockVisibility') fogRenderWalls(page, true);
    else fogUpdateSoon(page, VS.tokens, true);
  };
  page[field] = next;
  refresh();
  try {
    await updateDoc(_pgRef(page.id), { [field]:next });
  } catch (error) {
    console.warn('[vtt] réglage de la scène', error);
    if (page === VS.activePage && page[field] === next) {
      if (previous === undefined) delete page[field];
      else page[field] = previous;
      refresh();
    }
    showNotif('Impossible de modifier ce réglage sur la scène.', 'error');
  }
}
function _vttToggleFog() { return _saveVisionSetting('fogEnabled', !VS.activePage?.fogEnabled); }
function _vttToggleVisionUnlimited() {
  if (VS.activePage?.fogEnabled) return _saveVisionSetting('visionUnlimited', !fogHasUnlimitedVision(VS.activePage));
}
function _vttSetLockVisibility(mode) {
  if (mode === (VS.activePage?.lockVisibility || 'always')) return;
  return _saveVisionSetting('lockVisibility', mode === 'discover' ? 'discover' : 'always');
}
async function _vttFogClearOps(mode) {
  if (!STATE.isAdmin || !_vttAdvancedPremium() || !VS.activePage) return;
  const { id, fogOps = [] } = VS.activePage;
  const cover = mode === 'cover';
  if (!cover && !fogOps.length) return;
  const warning = cover
    ? 'Masquer toute la scène aux joueurs ? Ce masque remplacera les zones manuelles existantes.'
    : 'Retirer toutes les zones manuelles ? L’éclairage dynamique ne sera pas modifié.';
  if (!await confirmModal(warning, { title:'Brouillard', confirmLabel:cover ? 'Tout masquer' : 'Retirer les zones' })) return;
  if (VS.activePage?.id === id && VS.tool === 'walls') fogCoverScene(id, cover);
}
function _vttSwitchPage(id) { return _switchPage(id); }

// [COURT REPOS → vtt-rest.js]

// ── Suivi joueur du bestiaire (déductions, notes) depuis l'inspecteur VTT ──
// Écrit dans le même document Firestore que la fiche bestiaire → cohérent partout.
// Remplacement (pas merge:true) : sinon une déduction effacée revient à l'écho.
// Avant le 1er snapshot, VS.bstTracker est vide → fusion, pour ne rien écraser.
const _saveBstTracker = async () => {
  const uid = STATE.user?.uid; if (!uid) return;
  const write = _bstTrackerLoaded ? replaceDoc : saveDoc;
  try { await write('bestiary_tracker', uid, { data: VS.bstTracker }); }
  catch (e) { console.error('[vtt] tracker save', e); }
}
function _vttBstDed(beastId, key, val) {
  if (!VS.bstTracker[beastId]) VS.bstTracker[beastId] = {};
  if (!VS.bstTracker[beastId].deductions) VS.bstTracker[beastId].deductions = {};
  const v = (val ?? '').toString();
  if (!v.trim()) delete VS.bstTracker[beastId].deductions[key];
  else           VS.bstTracker[beastId].deductions[key] = v;
  _saveBstTracker();
}
function _vttBstNotes(beastId, val) {
  if (!VS.bstTracker[beastId]) VS.bstTracker[beastId] = {};
  VS.bstTracker[beastId].notes = (val ?? '').toString();
  _saveBstTracker();
}

// ── Outils de dessin ────────────────────────────────────────────────
function _vttDrawShape(shape) {
  if (shape !== _drawShape) _cancelInkGesture();
  _drawShape = shape;
  // La gomme a besoin que les annotations soient « écoutables » pour le hit-test ;
  // les formes de dessin non. On (dé)sélectionne et on met à jour l'écoute.
  if (shape === 'eraser') _deselectAnnot?.();
  _updateAnnotDraggable();
  const wrap = document.getElementById('vtt-canvas-wrap');
  if (wrap) wrap.style.cursor = shape === 'eraser' ? 'cell' : 'crosshair';
  _vttRefreshToolPanels();
}

function _syncInkActions() {
  const pageId = VS.activePage?.id;
  const history = pageId && _drawHistory.get(pageId);
  const undo = document.getElementById('vtt-draw-undo-btn');
  const redo = document.getElementById('vtt-draw-redo-btn');
  const close = document.getElementById('vtt-draw-close');
  if (close) {
    close.hidden = _drawShape !== 'poly';
    close.disabled = _polyPts.length < 6;
    if (!close.hidden) {
      const n = _polyPts.length / 2;
      close.textContent = n < 3 ? `${n} / 3 sommets minimum` : `Fermer le polygone · ${n} sommets`;
    }
  }
  if (undo) undo.disabled = !_polyActive && (!history?.undo.length || history.busy);
  if (redo) redo.disabled = !history || history.busy || !history.redo.length || _polyActive;
}

async function _replayInk(undo, expected) {
  const pageId = VS.activePage?.id;
  if (!pageId || _drawing || _erasing) return;
  const history = _drawHistory.get(pageId);
  if (history.busy) return;
  const stack = undo ? history.undo : history.redo;
  const next = undo ? history.redo : history.undo;
  if (expected && expected !== stack.at(-1)) {
    showNotif('Cette action n’est plus la dernière de la scène.', 'info');
    return;
  }
  const action = stack.pop();
  if (!action) return;
  const replay = inkReplay(action, undo, _annotations, _canEditInk);
  if (!replay) {
    _syncInkActions();
    showNotif('Le dessin a changé entre-temps. Sa version actuelle est conservée.', 'info');
    return;
  }
  history.busy = true;
  _syncInkActions();
  const previous = history.undo.at(-1);
  try {
    await _writeInk(replay.entries, replay.remove);
    if (history.undo.at(-1) === previous) next.push({ ...action, entries:replay.entries });
  } catch (error) {
    console.warn('[vtt] historique des dessins', error);
    if (history.undo.at(-1) === previous) stack.push(action);
    if (VS.activePage?.id === pageId) showNotif('La modification du dessin a été refusée.', 'error');
  } finally {
    history.busy = false;
    _syncInkActions();
  }
}

function _vttUndoDraw() {
  if (_polyActive) return _polyUndoPoint();
  return _replayInk(true);
}
function _vttRedoDraw() {
  if (!_polyActive) return _replayInk(false);
}

// La gomme masque le tracé localement pendant le geste. Au relâchement,
// une seule opération réversible, sans écritures intermédiaires.
function _eraseAtPointer() {
  if (!VS.layers?.draw || !VS.stage) return;
  const pos = VS.stage.getPointerPosition(); if (!pos) return;
  let node = VS.layers.draw.getIntersection(pos);
  while (node && !node._annotId) node = node.getParent?.();
  const id = node?._annotId;
  const item = id && _annotations[id];
  if (!item || _erasedIds.has(id) || !_canEditInk(item.data) || item.data.type === 'spellzone') return;
  _erasedIds.add(id);
  item.shape?.hide();
  VS.layers.draw.batchDraw();
}

function _finishErase(cancel = false) {
  _erasing = false;
  const ids = [..._erasedIds];
  _erasedIds.clear();
  if (!ids.length) return;
  if (cancel) {
    for (const id of ids) _annotations[id]?.shape?.show();
    VS.layers.draw?.batchDraw();
  } else void _deleteAnnotsWithUndo(ids);
}

function _cancelInkGesture() {
  if (_erasing) _finishErase(true);
  if (_polyActive) _polyCancel();
  _drawing = false;
  _drawLive?.destroy();
  _drawLive = _drawOrigin = null;
  _drawPts = [];
  traceMeasure('draw');
}

function _vttDrawColor(color) {
  if (!/^#[a-f0-9]{6}$/i.test(color)) return;
  _drawColor = color.toLowerCase();
  _vttRefreshToolPanels();
}
function _vttDrawWidth(w) {
  _drawWidth = Number(w);
  _vttRefreshToolPanels();
}
function _vttToggleDrawFill() {
  _drawFill = !_drawFill;
  _vttRefreshToolPanels();
}
function _vttToggleDrawDash() {
  _drawDash = !_drawDash;
  _vttRefreshToolPanels();
}
async function _vttClearAnnots() {
  const pageId = VS.activePage?.id;
  if (!pageId) return;
  const ids = Object.values(_annotations)
    .filter(({ data }) => data.pageId === pageId && data.type !== 'spellzone' && _canEditInk(data))
    .map(entry => entry.data.id);
  if (!ids.length) { showNotif('Aucun dessin à effacer sur cette scène.', 'info'); return; }
  if (!await confirmModal(`Effacer ${plural(ids.length, 'dessin')} ${STATE.isAdmin ? 'de cette scène' : 'à toi'} ? Les zones de sort seront conservées.`, { title:'Effacer les dessins', confirmLabel:'Effacer' })) return;
  if (VS.activePage?.id === pageId) await _deleteAnnotsWithUndo(ids);
}

// Formats pensés pour des battlemaps. Les valeurs restent des cases de grille :
// l'image est ajustée séparément et n'impose jamais ses dimensions en pixels.
const _PG_PRESETS = [
  { icon:'⚔️', lb:'Escarmouche', c:20, r:15, desc:'Combat rapide' },
  { icon:'🗺️', lb:'Rencontre',   c:30, r:20, desc:'Format standard', recommended:true },
  { icon:'🏰', lb:'Donjon',       c:40, r:30, desc:'Plusieurs salles' },
  { icon:'🌍', lb:'Grande carte', c:60, r:40, desc:'Exploration vaste' },
];
function _pgPreviewImageUrl(image) {
  return resolveMapImageUrl(image);
}
function _pgModalBody(pfx, { name='', folder='', cols=30, rows=20, fog=null, visionUnlimited=false, mapImages=[] } = {}) {
  const canUseAdvancedVtt = _vttAdvancedPremium();
  const placedImages = (Array.isArray(mapImages) ? mapImages : []).filter(image => _pgPreviewImageUrl(image));
  const previewLayers = placedImages.map(image => {
    const x = Number(image.x) || 0, y = Number(image.y) || 0;
    const w = Math.max(1, Number(image.w) || cols), h = Math.max(1, Number(image.h) || rows);
    return `<img class="vtt-pgm-map-layer${image.layer==='fg'?' is-foreground':''}" src="${_esc(_pgPreviewImageUrl(image))}" alt="" data-pg-map-layer data-x="${x}" data-y="${y}" data-w="${w}" data-h="${h}">`;
  }).join('');
  const presets = _PG_PRESETS.map(p =>
    `<button type="button" class="vtt-pgm-preset${p.c===cols&&p.r===rows?' active':''}" data-vtt-fn="_vttPgPreset" data-vtt-args="${pfx}|${p.c}|${p.r}" aria-pressed="${p.c===cols&&p.r===rows}">
      ${p.recommended ? '<span class="vtt-pgm-recommended">Conseillé</span>' : ''}
      <span class="vtt-pgm-preset-icon" aria-hidden="true">${p.icon}</span>
      <span class="vtt-pgm-preset-copy"><strong>${p.lb}</strong><small>${p.c} × ${p.r} cases</small><em>${p.desc}</em></span>
    </button>`
  ).join('');
  return `
    <div class="vtt-pgm-shell">
      <div class="vtt-pgm">
        <section class="vtt-pgm-section vtt-pgm-identity">
          <div class="vtt-pgm-section-head">
            <span class="vtt-pgm-step">1</span>
            <div><strong>Identifier la scène</strong><small>Retrouve-la rapidement pendant la partie.</small></div>
          </div>
          <div class="vtt-pgm-identity-grid">
            <label class="vtt-pgm-field">
              <span class="vtt-pgm-lbl">Nom de la scène</span>
              <input id="${pfx}name" type="text" value="${_esc(name)}" placeholder="ex : Embuscade dans la forêt" autofocus>
            </label>
            <label class="vtt-pgm-field">
              <span class="vtt-pgm-lbl">Dossier <em>(optionnel)</em></span>
              <input id="${pfx}folder" type="text" value="${_esc(folder)}" placeholder="ex : Chapitre 1" list="${pfx}folders" autocomplete="off">
              ${_pageFolderDatalist(pfx+'folders')}
            </label>
          </div>
        </section>

        <section class="vtt-pgm-section">
          <div class="vtt-pgm-section-head">
            <span class="vtt-pgm-step">2</span>
            <div><strong>Choisir le format de battlemap</strong><small>Les dimensions représentent les cases jouables, pas les pixels de l’image.</small></div>
          </div>
          <div class="vtt-pgm-presets">${presets}</div>
          <div class="vtt-pgm-size-editor">
            <div class="vtt-pgm-custom">
              <span class="vtt-pgm-lbl">Dimensions personnalisées</span>
              <div class="vtt-pgm-dims">
                <label><span>Largeur</span><input id="${pfx}cols" type="number" value="${cols}" min="8" max="200" inputmode="numeric" data-vtt-fn="_vttPgDimensions" data-vtt-on="input" data-vtt-args="${pfx}|cols"><small>cases</small></label>
                <button type="button" class="vtt-pgm-swap" data-vtt-fn="_vttPgSwap" data-vtt-args="${pfx}" title="Permuter largeur et hauteur" aria-label="Permuter largeur et hauteur">⇄</button>
                <label><span>Hauteur</span><input id="${pfx}rows" type="number" value="${rows}" min="8" max="200" inputmode="numeric" data-vtt-fn="_vttPgDimensions" data-vtt-on="input" data-vtt-args="${pfx}|rows"><small>cases</small></label>
              </div>
              <span class="vtt-pgm-hint">De 8 à 200 cases par côté. Utilise ⇄ pour passer en portrait.</span>
              ${placedImages.length ? `<button type="button" class="vtt-pgm-fit-map" id="${pfx}fit-map" data-vtt-fn="_vttPgToggleFit" data-vtt-args="${pfx}" aria-pressed="false">
                <span class="vtt-pgm-fit-icon" aria-hidden="true">⌗</span>
                <span><strong>Adapter la grille aux images</strong><small>Ajuste la scène à leur emprise, sans les déplacer ni les redimensionner.</small></span>
                <span class="vtt-pgm-fit-state">Calculer</span>
              </button>` : ''}
            </div>
            <div class="vtt-pgm-preview" aria-live="polite">
              <div class="vtt-pgm-preview-stage"><div class="vtt-pgm-preview-map ${previewLayers?'has-map':'is-empty'}" id="${pfx}preview-map">${previewLayers || '<span class="vtt-pgm-map-empty"><b>🗺️</b>Aucune carte placée</span>'}</div></div>
              <div class="vtt-pgm-preview-meta" id="${pfx}preview-meta"></div>
            </div>
          </div>
        </section>

        ${fog !== null ? `<section class="vtt-pgm-section vtt-pgm-options">
          <div class="vtt-pgm-section-head">
            <span class="vtt-pgm-step">3</span>
            <div><strong>Options de jeu</strong><small>Tu pourras encore les modifier plus tard.</small></div>
          </div>
          ${canUseAdvancedVtt ? `
          <label class="vtt-pgm-switch-row">
            <input type="checkbox" id="${pfx}fog" ${fog?'checked':''} data-vtt-fn="_vttPgFogMode" data-vtt-on="change" data-vtt-args="${pfx}">
            <span class="vtt-pgm-switch" aria-hidden="true"><span></span></span>
            <span class="vtt-pgm-switch-copy"><strong>Éclairage dynamique</strong><small>Brouillard de guerre, murs et lignes de vue.</small></span>
            <span class="vtt-pgm-switch-status"><span class="is-off">Désactivé</span><span class="is-on">Activé</span></span>
          </label>
          <label class="vtt-pgm-switch-row" id="${pfx}vision-row">
            <input type="checkbox" id="${pfx}vision-unlimited" ${visionUnlimited?'checked':''}>
            <span class="vtt-pgm-switch" aria-hidden="true"><span></span></span>
            <span class="vtt-pgm-switch-copy"><strong>Vision illimitée</strong><small>Les murs bloquent toujours la vue, mais aucun rayon ne limite les personnages.</small></span>
            <span class="vtt-pgm-switch-status"><span class="is-off">3 cases</span><span class="is-on">Illimitée</span></span>
          </label>` : `
          <div class="vtt-pgm-switch-row is-locked">
            <span class="vtt-pgm-switch" aria-hidden="true"><span></span></span>
            <span class="vtt-pgm-switch-copy"><strong>Éclairage dynamique</strong><small>Brouillard de guerre, murs et lignes de vue.</small></span>
            <em>Premium</em>
          </div>`}
        </section>` : ''}
      </div>
    </div>`;
}
function _vttPgPreset(pfx, c, r) {
  const cEl = document.getElementById(pfx+'cols'), rEl = document.getElementById(pfx+'rows');
  if (cEl) cEl.value = c;
  if (rEl) rEl.value = r;
  _vttPgSetFit(pfx, false);
  _vttPgDimensions(pfx, 'cols');
}
function _vttPgSwap(pfx) {
  const cEl = document.getElementById(pfx+'cols'), rEl = document.getElementById(pfx+'rows');
  if (!cEl || !rEl) return;
  _vttPgSetFit(pfx, false);
  [cEl.value, rEl.value] = [rEl.value, cEl.value];
  _vttPgDimensions(pfx);
}
function _vttPgSetFit(pfx, active) {
  const btn = document.getElementById(pfx+'fit-map');
  if (!btn) return;
  btn.classList.toggle('active', !!active);
  btn.setAttribute('aria-pressed', String(!!active));
  const state = btn.querySelector('.vtt-pgm-fit-state');
  if (state) state.textContent = active ? 'Ajustée' : 'Calculer';
}
function _vttPgImageBounds(pfx) {
  const layers = [...document.querySelectorAll(`#${pfx}preview-map [data-pg-map-layer]`)].map(layer => ({
    x: Number(layer.dataset.x) || 0,
    y: Number(layer.dataset.y) || 0,
    w: Math.max(1, Number(layer.dataset.w) || 1),
    h: Math.max(1, Number(layer.dataset.h) || 1),
  }));
  return sceneGridSizeForImages(layers);
}
function _vttPgToggleFit(pfx) {
  const btn = document.getElementById(pfx+'fit-map');
  if (!btn || btn.disabled) return;
  const bounds = _vttPgImageBounds(pfx);
  if (!bounds) return;
  const cEl = document.getElementById(pfx+'cols'), rEl = document.getElementById(pfx+'rows');
  if (cEl) cEl.value = bounds.cols;
  if (rEl) rEl.value = bounds.rows;
  _vttPgSetFit(pfx, true);
  _vttPgDimensions(pfx, 'fit');
  if (bounds.clippedByLimit) showNotif('La grille est limitée à 200 cases : certaines images dépassent encore.', 'warning');
  else if (bounds.hasNegativeOrigin) showNotif('Une image dépasse à gauche ou en haut de l’origine de la scène.', 'warning');
}
function _vttPgInit(pfx) {
  _vttPgDimensions(pfx);
  _vttPgFogMode(pfx);
}
function _vttPgFogMode(pfx) {
  const fog = document.getElementById(pfx+'fog');
  const vision = document.getElementById(pfx+'vision-unlimited');
  const row = document.getElementById(pfx+'vision-row');
  if (!vision || !row) return;
  const available = !!fog?.checked;
  vision.disabled = !available;
  row.classList.toggle('is-disabled', !available);
}
function _vttPgDimensions(pfx, changedAxis = '') {
  const cEl = document.getElementById(pfx+'cols'), rEl = document.getElementById(pfx+'rows');
  const c = Math.max(8, Math.min(200, parseInt(cEl?.value) || 8));
  const r = Math.max(8, Math.min(200, parseInt(rEl?.value) || 8));
  const map = document.getElementById(pfx+'preview-map');
  const meta = document.getElementById(pfx+'preview-meta');
  if (changedAxis && changedAxis !== 'fit') _vttPgSetFit(pfx, false);
  const scale = Math.min(226 / c, 126 / r);
  if (map) {
    map.style.width = `${Math.max(38, Math.round(c * scale))}px`;
    map.style.height = `${Math.max(38, Math.round(r * scale))}px`;
    map.style.setProperty('--pg-cols', c);
    map.style.setProperty('--pg-rows', r);
    map.querySelectorAll('[data-pg-map-layer]').forEach(layer => {
      const x = Number(layer.dataset.x) || 0, y = Number(layer.dataset.y) || 0;
      const w = Math.max(1, Number(layer.dataset.w) || c), h = Math.max(1, Number(layer.dataset.h) || r);
      layer.style.left = `${x / c * 100}%`;
      layer.style.top = `${y / r * 100}%`;
      layer.style.width = `${w / c * 100}%`;
      layer.style.height = `${h / r * 100}%`;
    });
  }
  if (meta) {
    const orientation = c === r ? 'Carrée' : c > r ? 'Paysage' : 'Portrait';
    const widthM = Math.round(c * CELL_M * 10) / 10;
    const heightM = Math.round(r * CELL_M * 10) / 10;
    const bounds = _vttPgImageBounds(pfx);
    const sourceSize = bounds
      ? `${plural(bounds.imageCount, 'image')} · emprise jusqu’à ${Math.ceil(bounds.maxRight)} × ${Math.ceil(bounds.maxBottom)} cases`
      : `Repère image : ${c * CELL} × ${r * CELL} px à ${CELL} px/case`;
    meta.innerHTML = `<strong>${c} × ${r} cases</strong><span>${orientation} · ${widthM} × ${heightM} m</span><small>${sourceSize}</small>`;
  }
  document.querySelectorAll('.vtt-pgm-preset').forEach(b => {
    const [bp, bc, br] = (b.dataset.vttArgs||'').split('|');
    const active = bp===pfx && +bc===c && +br===r;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', String(active));
  });
}

let _sceneDraftImageId = '';
let _sceneDraftReplaceId = '';
let _sceneDraftQuery = '';
let _sceneDraftFolderId = 'all';
let _sceneDraftNameTouched = false;
let _sceneDraftGridSource = 'blank';

function _sceneGridGuess(image, probedRatio = 0) {
  const text = `${image?.name || ''} ${image?.sourcePath || ''} ${image?.url || ''}`;
  const found = text.match(/(?:^|[^\d])(\d{1,3})\s*[x×]\s*(\d{1,3})(?:[^\d]|$)/i);
  const storedRatio = Number(image?.width) > 0 && Number(image?.height) > 0 ? Number(image.width) / Number(image.height) : 0;
  const ratio = Number(probedRatio) > 0 ? Number(probedRatio) : storedRatio;
  if (found) {
    const first = Math.max(8, Math.min(200, Number(found[1])));
    const second = Math.max(8, Math.min(200, Number(found[2])));
    if (!ratio) return { cols:first, rows:second, detected:true };
    return ratio >= 1
      ? { cols:Math.max(first, second), rows:Math.min(first, second), detected:true }
      : { cols:Math.min(first, second), rows:Math.max(first, second), detected:true };
  }
  if (ratio) return ratio >= 1
    ? { cols:30, rows:Math.max(8, Math.round(30 / ratio)), detected:false }
    : { cols:Math.max(8, Math.round(30 * ratio)), rows:30, detected:false };
  return { cols:30, rows:20, detected:false };
}
function _scenePrettyName(value = '') {
  let decoded = String(value || '');
  try { decoded = decodeURIComponent(decoded); } catch { /* déjà décodé */ }
  return decoded
    .replace(/\.[a-z0-9]{2,5}(?:\?.*)?$/i, '')
    .replace(/\b\d{1,3}\s*[x×]\s*\d{1,3}\b/ig, '')
    .replace(/[-_]+/g, ' ')
    .replace(/([a-zà-ÿ])([A-Z])/g, '$1 $2')
    .replace(/\s+/g, ' ')
    .trim();
}
function _sceneDraftPreviewStyle(grid, url = '') {
  const cols = Math.max(8, Number(grid?.cols) || 30), rows = Math.max(8, Number(grid?.rows) || 20);
  const scale = Math.min(300 / cols, 150 / rows);
  return `width:${Math.round(cols * scale)}px;height:${Math.round(rows * scale)}px;--scene-cols:${cols};--scene-rows:${rows};${url ? `background-image:url('${_esc(url)}')` : ''}`;
}
function _sceneDraftImages() {
  return (VS.mapLib?.images || []).filter(image => resolveMapImageUrl(image));
}
// Compter les scènes, pas les exemplaires. Résoudre chaque placement une fois,
// au lieu de reparcourir toutes les scènes pour chaque vignette du catalogue.
function _sceneDraftUsage() {
  const count = new Map();
  for (const page of Object.values(VS.pages || {})) {
    const urls = new Set((page.backgroundImages || []).map(image => resolveMapImageUrl(image)));
    for (const url of urls) if (url) count.set(url, (count.get(url) || 0) + 1);
  }
  return count;
}
function _sceneDraftLibraryHtml(images, selected, imagesOnly = false) {
  const libraryFolders = VS.mapLib?.folders || [];
  const usage = _sceneDraftUsage();
  const card = image => {
    const url = resolveMapImageUrl(image);
    const guess = _sceneGridGuess(image);
    const used = usage.get(url) || 0;
    const title = _scenePrettyName(image.name || image.sourcePath) || 'Carte';
    return `<button type="button" class="vtt-scene-map-choice${image.id === selected?.id ? ' active' : ''}" data-vtt-fn="_vttSceneDraftPick" data-vtt-args="${_esc(image.id)}" data-scene-map-folder="${_esc(image.folderId || 'root')}" data-scene-map-search="${_esc(_norm(`${title} ${image.name || ''} ${image.sourcePath || ''}`))}" title="${_esc(image.sourcePath || image.name || title)}">
      <span class="vtt-scene-map-image"><img src="${_esc(url)}" alt="" loading="lazy" decoding="async"></span><span class="vtt-scene-map-meta"><b>${_esc(title)}</b><small>${guess.cols} × ${guess.rows}${guess.detected ? ' · détecté' : ''}${used ? ` · ${plural(used, 'scène')}` : ''}</small></span>
    </button>`;
  };
  return `<label class="vtt-scene-library-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/></svg><input type="search" placeholder="Rechercher une carte…" value="${_esc(_sceneDraftQuery)}" autocomplete="off" data-modal-initial-focus data-vtt-fn="_vttSceneDraftSearch" data-vtt-on="input" data-vtt-args="$value"></label>
    <nav class="vtt-scene-library-folders" aria-label="Dossiers de cartes">
      <button type="button" class="${_sceneDraftFolderId === 'all' ? 'active' : ''}" data-scene-library-folder="all" data-vtt-fn="_vttSceneDraftFolder" data-vtt-args="all">Toutes <b>${images.length}</b></button>
      <button type="button" class="${_sceneDraftFolderId === 'root' ? 'active' : ''}" data-scene-library-folder="root" data-vtt-fn="_vttSceneDraftFolder" data-vtt-args="root">Sans dossier <b>${images.filter(image => !image.folderId).length}</b></button>
      ${libraryFolders.map(item => `<button type="button" class="${_sceneDraftFolderId === item.id ? 'active' : ''}" data-scene-library-folder="${_esc(item.id)}" data-vtt-fn="_vttSceneDraftFolder" data-vtt-args="${_esc(item.id)}">${_esc(item.name || 'Dossier')} <b>${images.filter(image => image.folderId === item.id).length}</b></button>`).join('')}
    </nav>
    <div class="vtt-scene-library-grid">
      ${imagesOnly ? '' : `<button type="button" class="vtt-scene-map-choice is-blank${selected ? '' : ' active'}" data-vtt-fn="_vttSceneDraftPick" data-vtt-args="" data-scene-draft-extra="blank"><span class="vtt-scene-map-image">Grille vide</span><span class="vtt-scene-map-meta"><b>Sans carte</b><small>Pour improviser</small></span></button>`}
      <button type="button" class="vtt-scene-map-import vtt-lib-import" data-vtt-fn="_vttSceneDraftImportMenu" data-vtt-args="$event" data-scene-draft-extra="import"><span class="vtt-scene-map-image"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m0 0L7 9m5-5 5 5M5 14v5h14v-5"/></svg></span><span class="vtt-scene-map-meta"><b>Importer…</b><small>URL ou dossier GitHub</small></span></button>
      ${images.map(card).join('')}
      <p class="vtt-scene-library-empty" hidden>Aucune carte ne correspond.</p>
    </div>`;
}
function _sceneDraftBody({ folder = '' } = {}) {
  const images = _sceneDraftImages();
  const folders = [...new Set(Object.values(VS.pages || {}).map(page => (page.folder || '').trim()).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'fr',{sensitivity:'base'}));
  const selected = images.find(image => image.id === _sceneDraftImageId) || null;
  const grid = selected ? _sceneGridGuess(selected) : { cols:30, rows:20, detected:false };
  const name = selected ? _scenePrettyName(selected.name || selected.sourcePath) : '';
  const previewUrl = selected ? resolveMapImageUrl(selected) : '';
  const currentFolder = folder;
  const folderChoices = [...new Set([currentFolder, ...folders].filter(Boolean))];
  const liveName = VS.pages?.[VS.session?.activePageId]?.name || 'la scène actuelle';
  _sceneDraftGridSource = selected ? (grid.detected ? 'name' : 'ratio') : 'blank';
  return `<div class="vtt-scene-modal">
    <header class="vtt-scene-modal-head"><div><h2>Nouvelle scène</h2><p>Choisis une carte et règle la grille de la scène.</p></div><button type="button" data-action="close-modal" aria-label="Fermer" title="Fermer (Échap)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button></header>
    <section class="vtt-scene-library">
      ${_sceneDraftLibraryHtml(images, selected)}
    </section>
    <section class="vtt-scene-settings">
      <div class="vtt-scene-preview-frame"><div class="vtt-scene-preview ${previewUrl ? '' : 'is-blank'}" id="vtt-scene-draft-preview" style="${_sceneDraftPreviewStyle(grid, previewUrl)}"><i></i></div></div>
      <label class="vtt-scene-field"><span>Nom de la scène</span><input id="vtt-scene-draft-name" value="${_esc(name)}" placeholder="ex : Cuisines du manoir" autocomplete="off" data-vtt-fn="_vttSceneDraftName" data-vtt-on="input" data-vtt-args="$value"></label>
      <div class="vtt-scene-field"><span>Dossier</span><input type="hidden" id="vtt-scene-draft-folder" value="${_esc(currentFolder)}"><div class="vtt-scene-page-folders"><button type="button" class="${currentFolder ? '' : 'active'}" data-scene-page-folder="" data-vtt-fn="_vttSceneDraftPageFolder" data-vtt-args="">Sans dossier</button>${folderChoices.map(item => `<button type="button" class="${currentFolder === item ? 'active' : ''}" data-scene-page-folder="${_esc(item)}" data-vtt-fn="_vttSceneDraftPageFolder" data-vtt-args="${encodeURIComponent(item)}">${_esc(item)}</button>`).join('')}</div></div>
      <div class="vtt-scene-field"><span>Grille <em>· cases jouables</em></span><div class="vtt-scene-grid-fields"><label><input type="number" min="8" max="200" inputmode="numeric" id="vtt-scene-draft-cols" value="${grid.cols}" data-vtt-fn="_vttSceneDraftDimension" data-vtt-on="input" data-vtt-args="cols|$value"><small>larg.</small></label><button type="button" data-vtt-fn="_vttSceneDraftSwap" title="Permuter largeur et hauteur"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h11m0 0-3-3m3 3-3 3M17 17H6m0 0 3 3m-3-3 3-3"/></svg></button><label><input type="number" min="8" max="200" inputmode="numeric" id="vtt-scene-draft-rows" value="${grid.rows}" data-vtt-fn="_vttSceneDraftDimension" data-vtt-on="input" data-vtt-args="rows|$value"><small>haut.</small></label></div><div class="vtt-scene-grid-note${selected && grid.detected ? '' : ' is-calculated'}" id="vtt-scene-grid-note">${selected && grid.detected ? '✓ Détectée dans le nom du fichier' : selected ? 'Calculée d’après le format de l’image — ajuste si besoin' : 'Grille vide — dimensions libres'}</div></div>
      <div class="vtt-scene-field"><span>Ensuite</span><div class="vtt-scene-next"><label><input type="radio" name="vtt-scene-next" value="preview" checked><i></i><b>Ouvrir en aperçu<small>Les joueurs restent sur « ${_esc(liveName)} »</small></b></label><label><input type="radio" name="vtt-scene-next" value="send"><i></i><b>Ouvrir et envoyer les joueurs<small>Ils arrivent directement sur la nouvelle scène</small></b></label><label><input type="radio" name="vtt-scene-next" value="closed"><i></i><b>Créer sans ouvrir<small>Elle rejoint la pellicule, prête pour plus tard</small></b></label></div></div>
    </section>
    <footer class="vtt-scene-modal-foot"><p>La carte est posée en pleine scène · tout reste modifiable ensuite.</p><button type="button" data-action="close-modal">Annuler</button><button type="button" class="is-primary" data-vtt-fn="_vttConfirmSceneFromLibrary"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Créer la scène</button></footer>
  </div>`;
}
async function _vttAddPage(encodedFolder = '') {
  if (!await _requestSceneCatalog()) return;
  const scenePopover = document.getElementById('vtt-scene-popover');
  if (scenePopover && !scenePopover.hidden) _vttReelAll();
  _sceneDraftReplaceId = '';
  _sceneDraftImageId = '';
  _sceneDraftQuery = '';
  _sceneDraftFolderId = 'all';
  _sceneDraftNameTouched = false;
  const folder = encodedFolder ? decodeURIComponent(encodedFolder) : '';
  openModal('Nouvelle scène', _sceneDraftBody({ folder }), { subtitle:'Choisis une carte et règle la scène en une seule étape', accent:'#7eb0ff', wide:true });
}
function _vttAddPageImages(pageId = VS.activePage?.id) {
  const page = VS.pages?.[pageId];
  if (!STATE.isAdmin || !page) return;
  _sceneDraftReplaceId = '';
  _sceneDraftQuery = '';
  _sceneDraftImageId = '';
  _sceneDraftFolderId = 'all';
  const pageRef = _pgRef(pageId);
  openModal('Ajouter des images', composerBody(page, _sceneDraftLibraryHtml(_sceneDraftImages(), null, true)), { wide:true });
  mountComposer(page, async (images, root) => {
    const latest = VS.pages?.[pageId];
    if (!STATE.isAdmin || !latest || latest.cols !== page.cols || latest.rows !== page.rows) {
      showNotif('Cette scène a changé. Rouvre son menu avant de placer les images.', 'error');
      return;
    }
    try {
      // Fusion serveur : ne jamais réécrire les placements des autres MJ à partir du brouillon.
      await updateDoc(pageRef, { backgroundImages:arrayUnion(...images) });
      if (!root.isConnected) return;
      closeModalDirect();
      const here = VS.activePage?.id === pageId;
      if (here) clearMapFocus();
      if (here && !VS.mapMode) {
        _closeTableTools();
        _clearTableInteraction();
        _setMapMode(true);
      }
      showNotif(`${plural(images.length, 'image')} ajoutée${images.length > 1 ? 's' : ''}${here ? '. Placement déverrouillé.' : ' à la scène.'}`, 'success');
    } catch (error) {
      console.error('[vtt] ajout des images', error);
      showNotif('Ajout impossible. Ta sélection est conservée.', 'error');
    }
  });
}
function _vttReplacePageMap(pageId) {
  const page = VS.pages?.[pageId]; if (!STATE.isAdmin || !page) return;
  _sceneDraftReplaceId = pageId;
  _sceneDraftQuery = '';
  _sceneDraftFolderId = 'all';
  _sceneDraftNameTouched = true;
  const current = sceneBackdrop(page.backgroundImages || []);
  _sceneDraftImageId = _sceneDraftImages().find(image => current && (
    image.id === current.id || (image.sourcePath && image.sourcePath === current.sourcePath)
      || resolveMapImageUrl(image) === resolveMapImageUrl(current)
  ))?.id || '';
  const cols = Number(page.cols), rows = Number(page.rows);
  const selected = _sceneDraftImages().find(image => image.id === _sceneDraftImageId);
  const url = current ? resolveMapImageUrl(current) : '';
  const count = (page.backgroundImages || []).length - (current ? 1 : 0);
  openModal('Remplacer le fond', `<div class="vtt-scene-modal vtt-scene-replace">
    <header class="vtt-scene-modal-head"><div><h2>Remplacer le fond</h2><p>${_esc(page.name || 'Scène')} · ${cols} × ${rows} cases</p></div><button type="button" aria-label="Fermer" data-action="close-modal">${_vttToolIcon('x')}</button></header>
    <section class="vtt-scene-library">${_sceneDraftLibraryHtml(_sceneDraftImages(), selected, true)}</section>
    <section class="vtt-scene-settings">
      <div class="vtt-compose-top"><strong>${url ? 'Fond actuel' : 'Aperçu'}</strong></div>
      <div class="vtt-scene-preview-frame"><div id="vtt-scene-draft-preview" class="vtt-scene-preview ${url ? '' : 'is-blank'}" style="${_sceneDraftPreviewStyle(page, url)}"><i></i></div></div>
      <p class="vtt-compose-tip">Le nouveau fond remplira les ${cols} × ${rows} cases. Les pions, les dessins et les autres images restent en place.</p>
      ${count ? `<p class="vtt-compose-tip">${plural(count,'image')} conservée${count > 1 ? 's' : ''}.</p>` : ''}
    </section>
    <footer class="vtt-scene-modal-foot"><p>Seul le fond sera remplacé.</p><button type="button" data-action="close-modal">Annuler</button><button type="button" class="is-primary" data-vtt-fn="_vttConfirmSceneFromLibrary" disabled>Remplacer le fond</button></footer>
  </div>`, { wide:true });
}
function _vttSceneDraftSearch(value) {
  _sceneDraftQuery = String(value || '').trim();
  _vttApplySceneDraftFilters();
}
function _vttSceneDraftFolder(folderId = 'all') {
  _sceneDraftFolderId = folderId || 'all';
  _vttApplySceneDraftFilters();
}
function _vttRefreshSceneDraftLibrary() {
  const host = document.querySelector('.vtt-scene-library');
  if (!host) return;
  const images = _sceneDraftImages();
  const selected = images.find(image => image.id === _sceneDraftImageId) || null;
  if (_sceneDraftImageId && !selected) _sceneDraftImageId = '';
  const composer = activeComposer();
  host.innerHTML = _sceneDraftLibraryHtml(images, selected, !!composer || !!_sceneDraftReplaceId);
  composer?.refresh();
  _vttApplySceneDraftFilters();
}
function _vttSceneDraftImportMenu(event) {
  event?.preventDefault?.();
  event?.stopPropagation?.();
  const anchor = event?.currentTarget || event?.target?.closest?.('.vtt-scene-map-import');
  const rect = anchor?.getBoundingClientRect?.();
  _showCtxMenu(event?.clientX || rect?.left || 0, event?.clientY || rect?.bottom || 0, [
    { label:'🔗 Ajouter par URL', action:'_vttSceneDraftAddUrl' },
    { label:'📥 Importer un dossier GitHub', action:'_vttSceneDraftImportGithub' },
    '---',
    { label:'📁 Nouveau dossier', action:'_vttSceneDraftNewLibraryFolder' },
    { label:'🧹 Nettoyer les doublons', action:'_vttSceneDraftCleanLibrary' },
  ]);
}
async function _vttSceneDraftAddUrl() {
  const host = document.querySelector('.vtt-scene-modal');
  if (!host || !STATE.isAdmin) return;
  const composer = activeComposer();
  const raw = await promptModal(composer
    ? 'Colle une ou plusieurs adresses d’images, une par ligne. Elles seront aussi conservées dans la bibliothèque.'
    : 'Colle l’adresse de la carte à ajouter à la bibliothèque.', {
    title:composer ? 'Ajouter des images par URL' : 'Ajouter une carte par URL',
    placeholder:'https://…/images/maps/carte.jpg', required:true, multiline:!!composer,
  });
  if (!raw || !host.isConnected || !STATE.isAdmin) return;
  const folderId = ['all','root'].includes(_sceneDraftFolderId) ? null : _sceneDraftFolderId;
  const library = VS.mapLib.images || [];
  const existing = new Map(library.map(image => [mapLibraryImageKey(image), image]));
  const selected = new Map(), added = [];
  for (const line of raw.split(/\r?\n/).map(s => s.trim()).filter(Boolean)) {
    if (!/^(?:https?:\/\/|\.?\/?images\/)/i.test(line) || !resolveMapImageUrl(line)) {
      showNotif('Adresse non prise en charge. Utilise un lien direct vers une image ou un chemin images/.', 'error');
      return;
    }
    const url = normalizeImageUrl(line);
    const key = mapLibraryImageKey({url});
    if (selected.has(key)) continue;
    const entry = existing.get(key) || {
      id:crypto.randomUUID(), url, name:_scenePrettyName(url.split('/').pop()?.split('?')[0]) || 'Carte', folderId,
    };
    selected.set(key, entry);
    if (!existing.has(key)) added.push(entry);
  }
  if (!selected.size) return;
  try {
    if (added.length) {
      VS.mapLib.images = [...library,...added];
      await _saveMapLib();
    }
    if (!host.isConnected) return;
    _vttRefreshSceneDraftLibrary();
    for (const image of selected.values()) {
      if (composer) composer.toggle(image, image.name || 'Carte', image.width/image.height, true);
      else _vttSceneDraftPick(image.id);
    }
    if (added.length) showNotif(`${plural(added.length,'image')} ajoutée${added.length>1?'s':''} à la bibliothèque.`, 'success');
  } catch (error) {
    const ids = new Set(added.map(image => image.id));
    VS.mapLib.images = (VS.mapLib.images || []).filter(image => !ids.has(image.id));
    console.error('[vtt] ajout carte bibliothèque', error);
    showNotif('Impossible d’ajouter ces images.', 'error');
  }
}
async function _vttSceneDraftImportGithub() {
  await _vttLibImportGithub();
  _vttRefreshSceneDraftLibrary();
}
async function _vttSceneDraftNewLibraryFolder() {
  await _vttLibNewFolder();
  _vttRefreshSceneDraftLibrary();
}
async function _vttSceneDraftCleanLibrary() {
  await _vttLibCleanDuplicates();
  _vttRefreshSceneDraftLibrary();
}
function _vttApplySceneDraftFilters() {
  document.querySelectorAll('[data-scene-library-folder]').forEach(button => button.classList.toggle('active', button.dataset.sceneLibraryFolder === _sceneDraftFolderId));
  const queryText = _norm(_sceneDraftQuery);
  let visible = 0;
  document.querySelectorAll('.vtt-scene-map-choice[data-scene-map-search]').forEach(card => {
    const matchesQuery = !_sceneDraftQuery || String(card.dataset.sceneMapSearch || '').includes(queryText);
    const matchesFolder = _sceneDraftFolderId === 'all' || card.dataset.sceneMapFolder === _sceneDraftFolderId;
    card.hidden = !(matchesQuery && matchesFolder);
    if (!card.hidden) visible += 1;
  });
  document.querySelectorAll('[data-scene-draft-extra]').forEach(card => { card.hidden = !!_sceneDraftQuery || _sceneDraftFolderId !== 'all'; });
  const empty = document.querySelector('.vtt-scene-library-empty');
  if (empty) empty.hidden = visible > 0 || (!_sceneDraftQuery && _sceneDraftFolderId === 'all');
}
function _vttSceneDraftName() { _sceneDraftNameTouched = true; }
function _vttSceneDraftPageFolder(encoded = '') {
  const value = encoded ? decodeURIComponent(encoded) : '';
  const input = document.getElementById('vtt-scene-draft-folder');
  if (input) input.value = value;
  document.querySelectorAll('[data-scene-page-folder]').forEach(button => button.classList.toggle('active', button.dataset.scenePageFolder === value));
}
function _vttSceneDraftRefreshPreview(cols, rows, source = _sceneDraftGridSource) {
  const c = Math.max(8, Math.min(200, Number(cols) || 8));
  const r = Math.max(8, Math.min(200, Number(rows) || 8));
  const preview = document.getElementById('vtt-scene-draft-preview');
  if (preview) {
    const scale = Math.min(300 / c, 150 / r);
    preview.style.width = `${Math.round(c * scale)}px`;
    preview.style.height = `${Math.round(r * scale)}px`;
    preview.style.setProperty('--scene-cols', c);
    preview.style.setProperty('--scene-rows', r);
  }
  const note = document.getElementById('vtt-scene-grid-note');
  if (note) {
    const messages = { name:'✓ Détectée dans le nom du fichier', ratio:'Calculée d’après le format de l’image — ajuste si besoin', manual:'Dimensions personnalisées', blank:'Grille vide — dimensions libres' };
    note.textContent = messages[source] || messages.manual;
    note.classList.toggle('is-calculated', source !== 'name');
  }
}
function _vttSceneDraftDimension() {
  _sceneDraftGridSource = 'manual';
  _vttSceneDraftRefreshPreview(document.getElementById('vtt-scene-draft-cols')?.value, document.getElementById('vtt-scene-draft-rows')?.value, 'manual');
}
function _vttSceneDraftPick(imageId = '') {
  const image = _sceneDraftImages().find(item => item.id === imageId) || null;
  const composer = activeComposer();
  if (composer) {
    if (image) composer.toggle(image, _scenePrettyName(image.name || image.sourcePath) || 'Image', image.width / image.height);
    return;
  }
  _sceneDraftImageId = imageId || '';
  document.querySelectorAll('.vtt-scene-map-choice').forEach(card => card.classList.toggle('active', (card.dataset.vttArgs || '') === _sceneDraftImageId));
  const preview = document.getElementById('vtt-scene-draft-preview');
  const url = image ? resolveMapImageUrl(image) : '';
  if (preview) { preview.style.backgroundImage = url ? `url("${url.replace(/"/g, '%22')}")` : ''; preview.classList.toggle('is-blank', !url); }
  if (_sceneDraftReplaceId) {
    const host = preview?.closest('.vtt-scene-replace');
    if (host) {
      host.querySelector('.vtt-compose-top strong').textContent = image ? (_scenePrettyName(image.name || image.sourcePath) || 'Nouveau fond') : 'Aperçu';
      host.querySelector('.is-primary').disabled = !image;
    }
    return;
  }
  const guessed = image ? _sceneGridGuess(image) : { cols:30, rows:20, detected:false };
  const apply = (cols, rows, source = 'ratio') => {
    const colsEl = document.getElementById('vtt-scene-draft-cols'), rowsEl = document.getElementById('vtt-scene-draft-rows');
    if (colsEl) colsEl.value = cols; if (rowsEl) rowsEl.value = rows;
    _sceneDraftGridSource = source;
    _vttSceneDraftRefreshPreview(cols, rows, source);
  };
  apply(guessed.cols, guessed.rows, image ? (guessed.detected ? 'name' : 'ratio') : 'blank');
  if (image && url) {
    const probe = new Image();
    probe.onload = () => {
      if (!preview?.isConnected || _sceneDraftImageId !== image.id || _sceneDraftGridSource === 'manual') return;
      const probed = _sceneGridGuess(image, probe.naturalWidth / Math.max(1, probe.naturalHeight));
      apply(probed.cols, probed.rows, probed.detected ? 'name' : 'ratio');
    };
    probe.src = url;
  }
  const nameEl = document.getElementById('vtt-scene-draft-name');
  if (nameEl && image && !_sceneDraftReplaceId && !_sceneDraftNameTouched) nameEl.value = _scenePrettyName(image.name || image.sourcePath) || 'Nouvelle scène';
}
function _vttSceneDraftSwap() {
  const cols = document.getElementById('vtt-scene-draft-cols'), rows = document.getElementById('vtt-scene-draft-rows');
  if (cols && rows) {
    [cols.value, rows.value] = [rows.value, cols.value];
    _sceneDraftGridSource = 'manual';
    _vttSceneDraftRefreshPreview(cols.value, rows.value, 'manual');
  }
}
async function _vttConfirmSceneFromLibrary() {
  const host = document.querySelector('.vtt-scene-modal:not(.vtt-scene-compose)');
  if (!STATE.isAdmin || !host || host.dataset.saving) return;
  const name = (document.getElementById('vtt-scene-draft-name')?.value || '').trim();
  const folder = (document.getElementById('vtt-scene-draft-folder')?.value || '').trim();
  const cols = Math.max(8, Math.min(200, parseInt(document.getElementById('vtt-scene-draft-cols')?.value) || 30));
  const rows = Math.max(8, Math.min(200, parseInt(document.getElementById('vtt-scene-draft-rows')?.value) || 20));
  if (!name && !_sceneDraftReplaceId) { showNotif('Nom requis', 'error'); return; }
  const image = _sceneDraftImages().find(item => item.id === _sceneDraftImageId) || null;
  host.dataset.saving = 'true';
  const placement = image ? { id:crypto.randomUUID(), url:resolveMapImageUrl(image), sourcePath:image.sourcePath || '', x:0, y:0, w:cols, h:rows, role:'background' } : null;
  try {
    if (_sceneDraftReplaceId) {
      const id = _sceneDraftReplaceId;
      const page = VS.pages[id];
      if (!page || !placement) { showNotif('Sélectionne un fond dans la bibliothèque.', 'error'); return; }
      const backgroundImages = replaceSceneBackdrop(page.backgroundImages || [], placement, page);
      await updateDoc(_pgRef(id), { backgroundImages });
      if (host.isConnected) closeModalDirect();
      showNotif('Fond remplacé.', 'success');
      return;
    }
    const backgroundImages = placement ? [placement] : [];
    const order = nextSceneOrder(VS.pages || {}, folder);
    const pageRef = await addDoc(_pgsCol(), { name, folder, cols, rows, fogEnabled:false, visionUnlimited:false, backgroundImages, order, createdAt:serverTimestamp() });
    VS.pages[pageRef.id] = { id:pageRef.id, name, folder, cols, rows, fogEnabled:false, visionUnlimited:false, backgroundImages, order, createdAt:new Date() };
    const next = document.querySelector('input[name="vtt-scene-next"]:checked')?.value || 'preview';
    closeModalDirect();
    if (next !== 'closed') await _switchPage(pageRef.id);
    if (next === 'send') await _vttSendToPage(pageRef.id);
    else _renderPageTabs();
    showNotif('Scène créée.', 'success');
  } catch (error) {
    console.error('[vtt] enregistrement scène', error);
    showNotif('Impossible d’enregistrer la scène.', 'error');
  } finally { delete host.dataset.saving; }
}

// Datalist des dossiers de pages existants (suggestions de saisie)
function _pageFolderDatalist(id) {
  const folders = [...new Set(Object.values(VS.pages).map(p => (p.folder||'').trim()).filter(Boolean))]
    .sort((a,b)=>a.localeCompare(b,'fr',{sensitivity:'base'}));
  return `<datalist id="${id}">${folders.map(f=>`<option value="${_esc(f)}">`).join('')}</datalist>`;
}

async function _vttConfirmAddPage(openAfter = true) {
  const name=(document.getElementById('vpf-name')?.value||'').trim();
  const folder=(document.getElementById('vpf-folder')?.value||'').trim();
  const cols=Math.max(8,Math.min(200,parseInt(document.getElementById('vpf-cols')?.value)||30));
  const rows=Math.max(8,Math.min(200,parseInt(document.getElementById('vpf-rows')?.value)||20));
  if (!name) { showNotif('Nom requis','error'); return; }
  const fogEnabled = _vttAdvancedPremium()
    ? (document.getElementById('vpf-fog')?.checked ?? false)
    : false;
  const visionUnlimited = _vttAdvancedPremium()
    ? (document.getElementById('vpf-vision-unlimited')?.checked ?? false)
    : false;
  const order = nextSceneOrder(VS.pages, folder);
  try {
    const pageRef = await addDoc(_pgsCol(),{
      name,folder,cols,rows,fogEnabled,visionUnlimited,backgroundImages:[],order,createdAt:serverTimestamp(),
    });
    VS.pages[pageRef.id] = {
      id:pageRef.id,name,folder,cols,rows,fogEnabled,visionUnlimited,backgroundImages:[],order,createdAt:new Date(),
    };
    closeModalDirect();
    if (openAfter !== 'false' && openAfter !== false) await _switchPage(pageRef.id);
    else _renderPageTabs();
    showNotif(openAfter !== 'false' && openAfter !== false ? 'Scène créée et ouverte.' : 'Scène créée.', 'success');
  } catch (error) {
    console.error('[vtt] création scène', error);
    showNotif('Erreur création de la scène','error');
  }
}

/** Prépare la liste d'états avant l'application d'un état qui rompt la
 * concentration (Rage). Les effets liés sont nettoyés avant l'écriture unique
 * de la nouvelle liste sur le token. */
export async function _vttConditionsBeforeStateApplication(token, conditionLib) {
  const conditions = Array.isArray(token?.conditions) ? token.conditions : [];
  if (!conditionLib?.effects?.breakConcentration) return conditions;
  const concentrating = conditions.filter(c => c?.concentrationSpell);
  for (const cond of concentrating) {
    await _vttBreakConcentrationEffects(token.id, cond);
  }
  return conditions.filter(c => !c?.concentrationSpell);
}

async function _vttEditPage(id) {
  if (!await _requestSceneCatalog()) return;
  const p=VS.pages[id]; if (!p) return;
  openModal('✏️ Modifier la scène', `
    ${_pgModalBody('vpe-', { name:p.name, folder:p.folder||'', cols:p.cols||24, rows:p.rows||18, fog:!!p.fogEnabled, visionUnlimited:!!p.visionUnlimited, mapImages:p.backgroundImages||[] })}
    <div class="vtt-pgm-actions">
      <button type="button" class="btn-secondary" data-action="close-modal">Annuler</button>
      <button type="button" class="btn-primary" data-vtt-fn="_vttConfirmEditPage" data-vtt-args="${id}">Enregistrer</button>
    </div>`, { subtitle:'Dimensions, rangement et options de jeu', accent:'#7eb0ff' });
  _vttPgInit('vpe-');
}
async function _vttConfirmEditPage(id) {
  const name=(document.getElementById('vpe-name')?.value||'').trim();
  const folder=(document.getElementById('vpe-folder')?.value||'').trim();
  const cols=Math.max(8,Math.min(200,parseInt(document.getElementById('vpe-cols')?.value)||24));
  const rows=Math.max(8,Math.min(200,parseInt(document.getElementById('vpe-rows')?.value)||18));
  if (!name) { showNotif('Nom requis','error'); return; }
  const fogEnabled = _vttAdvancedPremium()
    ? (document.getElementById('vpe-fog')?.checked ?? false)
    : !!VS.pages[id]?.fogEnabled;
  const visionUnlimited = _vttAdvancedPremium()
    ? (document.getElementById('vpe-vision-unlimited')?.checked ?? false)
    : !!VS.pages[id]?.visionUnlimited;
  closeModalDirect();
  const patch = {name,folder,cols,rows,fogEnabled,visionUnlimited};
  if ((VS.pages[id]?.folder || '').trim() !== folder) patch.order = nextSceneOrder(VS.pages, folder);
  try { await updateDoc(_pgRef(id),patch); }
  catch (error) {
    console.error('[vtt] modification de scène', error);
    return showNotif('Impossible de modifier la scène.', 'error');
  }
  if (VS.activePage?.id===id) {
    VS.activePage={...VS.activePage,...patch};
    _camera?.scene(VS.activePage);
    _drawGrid();
  }
}

const MAX_SCENE_ENTRIES = 400;
async function _sceneDocsForRemoval(id) {
  // La scène ouverte nous donne déjà les identifiants. Pour une autre scène,
  // ne charger que ses pions et dessins, jamais les autres scènes de l’aventure.
  const source = _sceneBoundPageId === id ? _sceneSnapshots : null;
  const listed = (snap, col) => snap || getDocsFromServer(query(
    col, where('pageId', '==', id), limit(MAX_SCENE_ENTRIES + 1),
  ));
  const [pawns, art] = await Promise.all([
    listed(source?.pawns, _toksCol()), listed(source?.art, _annotCol()),
  ]);
  return {pawns:pawns.docs, art:art.docs};
}

async function _vttDeletePage(id) {
  if (!STATE.isAdmin || !VS.pages[id]) return;
  const adventure = aid();
  const valid = () => adventure === aid() && STATE.isAdmin && !!VS.pages[id];
  const shared = sceneRemovalPlan(id, [], [], VS.session);
  if (shared.reason) return showNotif(shared.reason, 'info');
  try {
    const {pawns, art} = await _sceneDocsForRemoval(id);
    if (!valid()) return;
    if (pawns.length + art.length > MAX_SCENE_ENTRIES) {
      return showNotif('Cette scène contient trop de pions ou de dessins pour être supprimée en une fois. Retire quelques éléments.', 'warning');
    }
    const rows = docs => docs.map(snapshot => ({...snapshot.data(), id:snapshot.id}));
    const plan = sceneRemovalPlan(id, rows(pawns), rows(art), VS.session);
    if (plan.reason) return showNotif(plan.reason, 'info');
    const label = VS.pages[id].name || 'Sans nom';
    const details = [
      `« ${_esc(label)} » et ses repères privés seront supprimés définitivement.`,
      plan.reserve.length && `Retour en réserve : ${plural(plan.reserve.length,'pion')}.`,
      plan.erase.length && `Adversaires supprimés : ${plan.erase.length}.`,
      plan.art.length && `Dessins et zones supprimés : ${plan.art.length}.`,
    ].filter(Boolean);
    if (!await confirmModal(details.join('<br>'), {title:'Supprimer cette scène ?', confirmLabel:'Supprimer', danger:true})) return;
    if (!valid()) return;
    const session = _sesRef(), page = _pgRef(id), privatePlan = _gmPlanRef(id);
    const removed = await runTransaction(db, async tx => {
      const [current, scene] = await Promise.all([tx.get(session), tx.get(page)]);
      if (!valid() || !scene.exists() || (scene.data().name || 'Sans nom') !== label) return false;
      if (sceneRemovalPlan(id, [], [], current.data()).reason) return false;
      // Un autre MJ peut avoir transféré un pion pendant la confirmation.
      // Aucun changement si le contenu ne correspond plus à la demande.
      const checks = await Promise.all([...pawns,...art].map(s => tx.get(s.ref)));
      if (!valid() || checks.some(s => !s.exists())) return false;
      const verified = sceneRemovalPlan(id, rows(checks.slice(0,pawns.length)), rows(checks.slice(pawns.length)), current.data());
      if (verified.reason || !['reserve','erase','art'].every(key => {
        const ids = plan[key];
        return verified[key].length === ids.length && verified[key].every((v,i) => v === ids[i]);
      })) return false;
      if (_sceneBoundPageId === id) {
        const {pawns:livePawns, art:liveArt} = _sceneSnapshots || {};
        if ((livePawns && livePawns.size !== pawns.length) || (liveArt && liveArt.size !== art.length)) return false;
      }
      for (const tokenId of plan.reserve) tx.update(_tokRef(tokenId), {pageId:null, visible:false});
      for (const tokenId of plan.erase) tx.delete(_tokRef(tokenId));
      for (const drawId of plan.art) tx.delete(_annotRef(drawId));
      if (current.data()?.combat?.turnOrders?.[id]) {
        tx.set(session, {combat:{turnOrders:{[id]:deleteField()}}}, {merge:true});
      }
      tx.delete(page);
      tx.delete(privatePlan);
      return true;
    });
    if (adventure !== aid()) return;
    if (!removed) showNotif('Suppression annulée : le contenu ou le partage de la scène a changé.', 'warning');
    else showNotif(`Scène « ${label} » supprimée.`, 'success');
  } catch (err) {
    console.warn('[vtt] suppression scène',err);
    showNotif('Impossible de supprimer cette scène. Aucun élément supprimé.', 'error');
  }
}

async function _vttDuplicatePage(id) {
  if (!await _requestSceneCatalog()) return;
  if (!STATE.isAdmin) return;
  const source = VS.pages[id];
  if (!source) return;
  const existingNames = new Set(Object.values(VS.pages).map(page => String(page.name || '').trim().toLocaleLowerCase('fr')));
  const baseName = `${source.name || 'Scène'} — copie`;
  let name = baseName;
  let suffix = 2;
  while (existingNames.has(name.toLocaleLowerCase('fr'))) name = `${baseName} ${suffix++}`;
  const { id:_id, createdAt:_createdAt, updatedAt:_updatedAt, order:_order, ...scene } = source;
  const order = nextSceneOrder(VS.pages, (source.folder || '').trim());
  try {
    const adventure = aid();
    const pageRef = doc(_pgsCol());
    const plan = _vttAdvancedPremium() ? await getDoc(_gmPlanRef(id)) : null;
    if (adventure !== aid() || !STATE.isAdmin) return;
    const batch = writeBatch(db);
    batch.set(pageRef, {
      ...scene,
      name,
      folder:(source.folder || '').trim(),
      order,
      createdAt:serverTimestamp(),
    });
    if (plan?.exists() && Object.keys(plan.data().markers || {}).length) {
      batch.set(_gmPlanRef(pageRef.id), {markers:plan.data().markers});
    }
    await batch.commit();
    if (adventure !== aid() || !STATE.isAdmin) return;
    VS.pages[pageRef.id] = {
      ...scene,
      id:pageRef.id,
      name,
      folder:(source.folder || '').trim(),
      order,
      createdAt:new Date(),
    };
    await _switchPage(pageRef.id);
    showNotif('Scène dupliquée sans ses tokens.', 'success');
  } catch (error) {
    console.error('[vtt] duplication scène', error);
    showNotif('Impossible de dupliquer cette scène.', 'error');
  }
}

// Mettre le groupe en attente sans retirer de pion ni effacer la scène.
async function _vttWithdrawPage(pageId) {
  if (!STATE.isAdmin || !pageId || pageId !== VS.session?.activePageId) return;
  const scope = aid();
  const broadcast = {ref:_sesRef(), from:pageId, to:null};
  try {
    const withdrawn = await runTransaction(db, async tx => {
      const session = await tx.get(broadcast.ref);
      if (scope !== aid() || !STATE.isAdmin || session.data()?.activePageId !== pageId) return false;
      tx.update(broadcast.ref, {activePageId:null});
      return true;
    });
    if (scope !== aid() || !STATE.isAdmin) return;
    if (!withdrawn) return showNotif('Le partage a déjà changé.', 'info');
    showNotif('Partage arrêté. Les pions restent sur la scène.', 'success', {
      duration:7000, action:{label:'Annuler', onClick:() => _undoTokenMoves(scope, [], broadcast)},
    });
  } catch (error) {
    _vttReportActionFailure('arrêt du partage', error);
  }
}

// Envoyer tous les joueurs vers une page spécifique (depuis la liste)
async function _vttSendToPage(pageId) {
  const page = VS.pages[pageId]; if (!page || !STATE.isAdmin) return;
  const scope = aid();
  const broadcast = {ref:_sesRef(), from:VS.session?.activePageId || null, to:pageId};
  if (broadcast.from === pageId) return;
  try {
    await setDoc(broadcast.ref,{activePageId:pageId},{merge:true});
    if (scope !== aid() || !STATE.isAdmin) return;
    showNotif(`Scène partagée : « ${page.name} »`, 'success', {
      duration:7000, action:{label:'Annuler', onClick:() => _undoTokenMoves(scope, [], broadcast)},
    });
  } catch (error) {
    console.error('[vtt] changement de scène', error);
    showNotif('Impossible de partager cette scène.', 'error');
  }
}
async function _vttSendAndBring(pageId) {
  const page = VS.pages?.[pageId]; if (!page || !STATE.isAdmin) return;
  if (VS.activePage?.id !== pageId) await _switchPage(pageId);
  if (pageId !== VS.activePage?.id) return;
  return _vttBringOnlinePlayers(pageId);
}


export function _vttPlacementCells(pieces, origin, page = VS.activePage, quiet = false) {
  if (!page || !pieces.length) return [];
  const occupied = [];
  for (const {data:t} of Object.values(VS.tokens)) {
    if (t.pageId === page.id) occupied.push({ col:t.col, row:t.row, ..._tokenDims(t) });
  }
  const plan = planTablePlacement(page, occupied, pieces.map(_tokenDims), origin);
  if (!quiet && !plan.length) showNotif(pieces.length > 1
    ? 'Pas assez de cases libres sur la scène pour ce groupe.'
    : 'Ce pion ne tient pas dans les cases disponibles de cette scène.', 'warning');
  return plan;
}

function _startRegiePlacement(options) {
  _closeTableTools();
  _clearTableInteraction();
  _regiePlacement = { ...options, pageId:VS.activePage.id };
  _updateTokenDraggable();
  _updateAnnotDraggable();
  _vttRefreshRegiePlacement();
}

function _partyAvatar(token) {
  const {displayName, displayImage} = _live(token);
  const name = displayName || token.name || 'Personnage';
  return displayImage ? `<img src="${_esc(displayImage)}" alt="">` : _esc(name[0].toLocaleUpperCase('fr'));
}

function _partyPicker(placement) {
  const {candidates, ids, choosing} = placement;
  const title = placement.sendAfterPageId ? 'Envoyer et placer' : 'Placer le groupe';
  const trigger = `<button type="button" class="vtt-party-trigger" aria-expanded="${!!choosing}"
      aria-controls="vtt-party-list" data-vtt-fn="_vttChooseParty">
    <b>${title} · <span data-party-count>${ids.length}</span><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 10 5-5 5 5"/></svg></b>
    <small>${choosing ? 'Confirme la sélection' : 'Clique sur une case'}</small>
  </button>`;
  if (!choosing) return trigger;
  return `${trigger}<section id="vtt-party-list" aria-label="Choisir les personnages">
    <header><b>Personnages à amener</b><button type="button" data-vtt-fn="_vttPartyPick" data-vtt-args="all">${ids.length === candidates.length ? 'Aucun' : 'Tous'}</button></header>
    <div>${candidates.map((token, index) => {
      const names = tokenPlayerNames(token, VS.characters, STATE.adventure, VS.presence);
      const owner = names.owner && names.owner !== '?' ? names.owner : 'Joueur';
      const who = names.relayed && names.active ? `${owner} → ${names.active}` : owner;
      const origin = token.pageId ? VS.pages[token.pageId]?.name || 'Autre scène' : 'En réserve';
      return `<button type="button" role="checkbox" aria-checked="${ids.includes(token.id)}" data-vtt-fn="_vttPartyPick" data-vtt-args="${index}">
        <span class="vtt-party-face">${_partyAvatar(token)}</span>
        <span><b>${_esc(_live(token).displayName || token.name || 'Personnage')}</b><small>${_esc(who)} · ${_esc(origin)}</small></span>
      </button>`;
    }).join('')}</div>
    <footer><small>${placement.sendAfterPageId ? 'Tous verront la scène. Seuls les pions cochés se déplacent.' : 'La scène des joueurs reste inchangée.'}</small>
      <button type="button" data-vtt-fn="_vttChooseParty" ${ids.length ? '' : 'disabled'}>Placer (${ids.length})</button>
    </footer>
  </section>`;
}

function _vttChooseParty() {
  const p = _regiePlacement;
  if (p?.kind !== 'group' || p.pending || (p.choosing && !p.ids.length)) return;
  p.choosing = !p.choosing;
  p.cursor = false;
  _vttRefreshRegiePlacement();
  document.querySelector(p.choosing ? '#vtt-party-list [role=checkbox]' : '.vtt-party-trigger')?.focus({preventScroll:true});
}

function _vttPartyPick(index) {
  const p = _regiePlacement;
  if (p?.kind !== 'group' || !p.choosing || p.pending) return;
  const list = document.getElementById('vtt-party-list');
  if (!list) return;
  const selected = new Set(p.ids);
  if (index === 'all') {
    if (selected.size === p.candidates.length) selected.clear();
    else p.candidates.forEach(token => selected.add(token.id));
  } else {
    const id = p.candidates[index]?.id;
    if (!id) return;
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
  }
  p.ids = p.candidates.filter(t => selected.has(t.id)).map(t => t.id);
  // Ne pas reconstruire la liste pendant la sélection : conserver le focus et le défilement.
  list.querySelectorAll('[role=checkbox]').forEach((item, i) =>
    item.setAttribute('aria-checked', String(selected.has(p.candidates[i].id))));
  list.querySelector('header button').textContent = selected.size === p.candidates.length ? 'Aucun' : 'Tous';
  const action = list.querySelector('footer button');
  action.disabled = !p.ids.length;
  action.textContent = `Placer (${p.ids.length})`;
  list.parentElement.querySelector('[data-party-count]').textContent = String(p.ids.length);
}

function _vttRefreshRegiePlacement() {
  const bar = document.getElementById('vtt-placement-bar');
  const wrap = document.getElementById('vtt-canvas-wrap');
  if (!bar || !wrap) return;
  let ghost = document.getElementById('vtt-placement-ghost');
  if (!ghost) {
    ghost = document.createElement('div');
    ghost.id = 'vtt-placement-ghost';
    ghost.className = 'vtt-placement-ghost';
    ghost.hidden = true;
    wrap.appendChild(ghost);
  }
  bar.hidden = !_regiePlacement;
  bar.setAttribute('aria-busy',String(!!_regiePlacement?.pending));
  wrap.classList.toggle('is-regie-placing', !!_regiePlacement);
  ghost.hidden = true;
  if (!_regiePlacement) {
    ghost.replaceChildren();
    bar.replaceChildren();
    return;
  }
  _regiePlacement.preview = null;
  ghost.removeAttribute('style');
  delete ghost.dataset.snap;
  if (_regiePlacement.kind === 'group') {
    ghost.className = 'vtt-placement-ghost is-party';
    ghost.classList.toggle('is-private', !_regiePlacement.visible);
    ghost.innerHTML = _regiePlacement.ids.map(id => {
      const t = VS.tokens[id]?.data;
      return `<span>${t ? _partyAvatar(t) : ''}</span>`;
    }).join('');
    bar.innerHTML = `${_partyPicker(_regiePlacement)}
      <button type="button" aria-pressed="${!!_regiePlacement.visible}" data-vtt-fn="_vttToggleRegiePlacementVisibility" title="Visibilité des pions après placement">${_regiePlacement.visible ? 'Visibles' : 'Cachés'} <kbd>H</kbd></button>
      <button type="button" data-vtt-fn="_vttCancelRegiePlacement">Annuler</button>`;
    if (_regiePlacement.point) _vttPreviewGroup(ghost, _regiePlacement.point, _regiePlacement);
    return;
  }
  ghost.hidden = !_regiePlacement.cursor;
  const isStamp = _regiePlacement.kind === 'beast';
  _uncoverPlayfield();
  const remaining = Math.max(1, _regiePlacement.count - _regiePlacement.index);
  const placementHint = isStamp
    ? 'Clique pour poser · Échap ou clic droit pour terminer'
    : `Clique sur une case · ${remaining} à placer`;
  const avatar = _regiePlacement.image
    ? `<img src="${_esc(_regiePlacement.image)}" alt="">`
    : (_regiePlacement.type === 'enemy' ? '⚔' : '●');
  bar.innerHTML = `<span class="vtt-placement-avatar">${avatar}</span><span><b>${_esc(_regiePlacement.label)}</b><small>${placementHint}</small></span><button type="button" aria-pressed="${!!_regiePlacement.visible}" class="${_regiePlacement.visible ? 'active' : ''}" data-vtt-fn="_vttToggleRegiePlacementVisibility">${_regiePlacement.visible ? 'Visible' : 'Caché'} <kbd>H</kbd></button><button type="button" data-vtt-fn="_vttCancelRegiePlacement">Annuler</button>`;
  ghost.className = `vtt-placement-ghost is-stamp is-${_regiePlacement.kind}${_regiePlacement.visible ? '' : ' is-private'}`;
  ghost.innerHTML = `<span>${avatar}</span>`;
  if (_regiePlacement.point) _vttMoveRegiePlacementGhost(_regiePlacement.point);
}

function _hidePlacementPreview() {
  const p = _regiePlacement;
  if (!p) return;
  p.point = null;
  p.cursor = false;
  const ghost = document.getElementById('vtt-placement-ghost');
  if (ghost) ghost.hidden = true;
}

function _syncPartyPreview() {
  const p = _regiePlacement;
  if (!p || p.frame || !p.point || p.pending) return;
  p.frame = requestAnimationFrame(() => {
    p.frame = null;
    if (_regiePlacement !== p || !p.point || p.pending) return;
    p.preview = null;
    _vttMoveRegiePlacementGhost(p.point);
  });
}

function _vttPreviewGroup(ghost, point, placement) {
  const page = VS.activePage;
  const stage = VS.stage;
  if (!stage || !page || page.id !== placement.pageId || placement.choosing) {
    ghost.hidden = true;
    return;
  }
  const wp = _stageToWorld(point);
  const col = Math.floor(wp.x / CELL), row = Math.floor(wp.y / CELL);
  if (col < 0 || row < 0 || col >= page.cols || row >= page.rows) {
    ghost.hidden = true;
    return;
  }
  const k = stage.scaleX() * CELL;
  const stamp = `${col}:${row}:${stage.x()}:${stage.y()}:${k}`;
  if (!ghost.hidden && stamp === placement.preview) return;
  const party = placement.ids.map(id => VS.tokens[id]?.data).filter(Boolean);
  const cells = _vttPlacementCells(party, {col,row}, page, true);
  ghost.hidden = !cells.length || party.length !== placement.ids.length;
  if (ghost.hidden) return;
  placement.preview = stamp;
  placement.cursor = true;
  ghost.style.left = `${stage.x()}px`;
  ghost.style.top = `${stage.y()}px`;
  for (const [i,cell] of cells.entries()) {
    const {w,h} = _tokenDims(party[i]);
    const item = ghost.children[i];
    item.style.width = `${w*k}px`;
    item.style.height = `${h*k}px`;
    item.style.transform = `translate(${cell.col*k}px,${cell.row*k}px)`;
  }
}

function _vttMoveRegiePlacementGhost(point) {
  if (!_regiePlacement || !point) return;
  const ghost = document.getElementById('vtt-placement-ghost');
  if (!ghost) return;
  _regiePlacement.point = point;
  if (_regiePlacement.kind === 'group') return _vttPreviewGroup(ghost, point, _regiePlacement);
  _regiePlacement.cursor = true;
  previewStamp(ghost, point, _tokenDims(_regiePlacement));
}

function _vttCancelRegiePlacement() {
  _regiePlacement = null;
  _updateTokenDraggable();
  _updateAnnotDraggable();
  _vttRefreshRegiePlacement();
}

function _vttToggleRegiePlacementVisibility() {
  if (!_regiePlacement || _regiePlacement.pending) return;
  _regiePlacement.visible = !_regiePlacement.visible;
  _vttRefreshRegiePlacement();
}

export async function _vttBringOnlinePlayers(sendAfterPageId = '') {
  if (!STATE.isAdmin || !VS.activePage) return;
  const pageId = VS.activePage.id;
  const pending = _requestPlayerReserve();
  if (pending && (!await pending || pageId !== VS.activePage?.id || !STATE.isAdmin)) return;
  const now = Date.now();
  const playing = token => onlineTokenPlayerId(token, VS.characters, VS.presence, now);
  const candidates = sceneReserve().filter(token => token.type === 'player' && playing(token));
  if (!candidates.length) {
    if (sendAfterPageId && sendAfterPageId !== VS.session?.activePageId) return _vttSendToPage(sendAfterPageId);
    return showNotif('Aucun autre personnage en ligne à amener ici.', 'info');
  }
  const here = Object.values(VS.tokens).map(t => t.data).filter(t =>
    t.type === 'player' && t.pageId === VS.activePage.id && !isTemporarySummonToken(t));
  const byPlayer = token => ({id:token.id, ownerId:playing(token), pageId:token.pageId});
  const party = candidates.map(token => ({
    ...byPlayer(token), token,
    name:_live(token).displayName || token.name || '',
    player:tokenPlayerNames(token, VS.characters, STATE.adventure, VS.presence).active || '',
  }));
  const suggested = suggestParty(party, here.map(byPlayer), VS.session?.activePageId);
  const ordered = orderParty(party, suggested);
  const ids = ordered.filter(t => suggested.includes(t.id)).map(t => t.id);
  _startRegiePlacement({
    kind:'group',
    ids, candidates:ordered.map(t => t.token), choosing:ids.length !== candidates.length,
    visible:true,
    sendAfterPageId:sendAfterPageId || '',
  });
}

function _vttArmBestiaryPlacement(beastId) {
  if (!STATE.isAdmin || !VS.activePage) return;
  const beast = VS.bestiary?.[beastId];
  if (!beast) return;
  _startRegiePlacement({
    kind:'beast',
    beastId,
    type:'enemy',
    label:`${beast.nom || 'Créature'}`,
    image:normalizeImageUrl(beast.imageUrl || beast.photoURL || beast.photo || beast.avatar || beast.portraitUrl || ''),
    visible:true,
  });
}

async function _vttCommitRegiePlacement(cell) {
  const placement = _regiePlacement;
  if (!STATE.isAdmin || !placement || placement.pending || placement.pageId !== VS.activePage?.id) return;
  if (placement.kind === 'group' && (placement.choosing || !placement.ids.length)) {
    document.querySelector('#vtt-party-list footer button')?.focus({preventScroll:true});
    return;
  }
  if (cell.col < 0 || cell.row < 0 || cell.col >= VS.activePage.cols || cell.row >= VS.activePage.rows) {
    return showNotif('Choisis une case sur la carte.', 'info');
  }
  const bar = document.getElementById('vtt-placement-bar');
  placement.pending = true;
  bar?.setAttribute('aria-busy','true');
  try {
    await _applyTablePlacement(placement, cell);
  } finally {
    placement.pending = false;
    if (_regiePlacement === placement) bar?.removeAttribute('aria-busy');
  }
}

// Même enregistrement pour le clic, le glisser-déposer et l'arrivée en groupe.
// Pas de relecture à l'envoi. Le partage éventuel fait partie du même lot.
export async function _vttCommitPlacement(ids, cells, { visible = true, sendAfterPageId = '' } = {}) {
  const pageId = VS.activePage?.id;
  if (!pageId || !ids.length || cells.length !== ids.length) return false;
  if (sendAfterPageId && (!STATE.isAdmin || sendAfterPageId !== pageId)) return false;
  const tokens = ids.map(id => VS.tokens[id]?.data);
  if (!tokens.every(t => t && _canControlToken(t))) return false;
  const scope = aid();
  const entries = tokens.map((t, i) => ({
    ref:_tokRef(t.id),
    from:{ pageId:t.pageId || null, col:t.col ?? 0, row:t.row ?? 0, visible:t.visible !== false },
    move:{ pageId, ...cells[i], visible },
  }));
  const broadcast = sendAfterPageId && pageId !== VS.session?.activePageId
    ? { ref:_sesRef(), from:VS.session?.activePageId || null, to:pageId } : null;
  const batch = writeBatch(db);
  entries.forEach(({ref,move}) => batch.update(ref, move));
  if (broadcast) batch.set(broadcast.ref, {activePageId:pageId}, {merge:true});
  try { await batch.commit(); }
  catch (error) {
    if (aid() === scope) _vttReportActionFailure('placement',error);
    return false;
  }
  if (aid() !== scope || pageId !== VS.activePage?.id) return false;
  const label = entries.length === 1 ? _live(tokens[0]).displayName || tokens[0].name || 'Pion' : '';
  const text = label ? `${label} sur la scène.` : `${plural(entries.length, 'pion')} placés.`;
  showNotif((broadcast ? 'Scène partagée · ' : '') + text, 'success', {
    duration:7000, action:{label:'Annuler', onClick:() => _undoTokenMoves(scope, entries, broadcast)},
  });
  return true;
}

async function _applyTablePlacement(placement, cell) {
  if (placement.kind === 'group') {
    const valid = new Set(sceneReserve().map(t => t.id));
    const previous = new Map(placement.candidates.map(t => [t.id, t]));
    if (placement.ids.some(id => !valid.has(id) || previous.get(id)?.pageId !== VS.tokens[id]?.data.pageId)) {
      _vttCancelRegiePlacement();
      return showNotif('Le groupe a changé. Vérifie les personnages à placer.', 'warning');
    }
    const cells = _vttPlacementCells(placement.ids.map(id => VS.tokens[id].data), cell);
    if (!cells.length) return;
    const ok = await _vttCommitPlacement(placement.ids, cells, placement);
    if (ok && _regiePlacement === placement) _vttCancelRegiePlacement();
    return;
  }
  if (placement.kind === 'improvised') {
    const index = placement.index;
    const ref = doc(_toksCol());
    try {
      await setDoc(ref, _improvisedToken(placement, placement.pageId, cell, index));
      if (_regiePlacement !== placement || placement.pageId !== VS.activePage?.id) return;
      placement.index++;
      if (placement.index >= placement.count) {
        _vttCancelRegiePlacement();
        _vttCloseImproviser();
        showNotif(`${plural(placement.count, 'figurant')} placé${placement.count > 1 ? 's' : ''}.`, 'success');
      } else _vttRefreshRegiePlacement();
    } catch (error) {
      console.error('[vtt] placement figurant', error);
      showNotif('Impossible de placer le figurant.', 'error');
    }
    return;
  }
  if (placement.kind === 'beast') {
    await _vttPlaceFromBestiary(placement.beastId, cell, placement.visible);
  }
}

// Placer un token sur la page active (depuis le tray)
async function _vttPlace(tokenId, cell = null) {
  if (!VS.activePage) { showNotif('Crée d\'abord une page','error'); return; }
  const source = VS.tokens[tokenId]?.data;
  if (!source) return;
  const page = VS.activePage;
  // Un glisser volontaire permet de superposer les pions. Au clic, privilégier
  // le centre puis sa première case libre, y compris pour un pion de 2 × 2.
  const target = cell ? manualPlacement(page, _tokenDims(source), cell) : _vttPlacementCells([source])[0];
  if (!target) {
    if (cell) showNotif('Cette scène est trop petite pour ce pion.', 'warning');
    return;
  }
  await _vttCommitPlacement([tokenId], [target]);
}
// Dupliquer un perso/PNJ déjà placé sur une autre page → nouveau token sur la page active.
// Le HP/PM/stats sont partagés via la fiche perso ; les buffs et état de tour restent par-instance.
async function _vttDuplicateOnPage(srcTokenId) {
  if (!STATE.isAdmin) return;
  if (!VS.activePage) { showNotif('Crée d\'abord une page','error'); return; }
  const src = VS.tokens[srcTokenId]?.data;
  if (!src) { showNotif('Token introuvable','error'); return; }
  if (src.type === 'enemy') { _vttDuplicateToken(srcTokenId); return; }
  const [target] = _vttPlacementCells([src]);
  if (!target) return;
  try {
    await addDoc(_toksCol(), {
      name: src.name || 'Token',
      type: src.type,
      characterId: src.characterId || null,
      npcId:       src.npcId       || null,
      beastId:     src.beastId     || null,
      ownerId:     src.ownerId     || null,
      pageId: VS.activePage.id, ...target,
      visible: true,
      imageUrl: src.imageUrl || null,
      movement: src.movement ?? null, range: src.range ?? 1,
      attack: src.attack ?? null, attackDice: src.attackDice || null,
      defense: src.defense ?? null,
      hp: src.hp ?? null, hpMax: src.hpMax ?? null,
      tokenW: src.tokenW ?? null, tokenH: src.tokenH ?? null,
      buffs: [],
      movedThisTurn: false, attackedThisTurn: false, bonusActionThisTurn: false, reactionThisTurn: false, movedCells: 0, bonusMvt: 0,
      createdAt: serverTimestamp(),
    });
    showNotif('+ Placé sur cette page','success');
  } catch (e) {
    console.error('[vtt] duplicate-on-page:', e);
    showNotif('Erreur duplication','error');
  }
}
// Retirer un token de la carte.
// Si plusieurs tokens partagent la même entité (perso/PNJ dupliqué), on supprime celui-ci ;
// sinon on le renvoie en réserve.
async function _vttRetireToken(tokenId) {
  const t = VS.tokens[tokenId]?.data; if (!t) return;
  const key = t.characterId || t.npcId; // les ennemis (beastId) sont gérés par _vttDeleteToken
  let isDuplicate = false;
  if (key) {
    let count = 0;
    for (const e of Object.values(VS.tokens)) {
      const d = e.data;
      if ((d.characterId && d.characterId === t.characterId) ||
          (d.npcId && d.npcId === t.npcId)) count++;
      if (count > 1) { isDuplicate = true; break; }
    }
  }
  await _persistInvocationState(t);   // sauvegarde PV/PM si c'est une invocation
  try {
    // Un summon est temporaire : « retirer » signifie le dissiper. Le mettre
    // en réserve le rendait impossible à rappeler ou à faire expirer.
    if (isDuplicate || isTemporarySummonToken(t)) {
      await deleteDoc(_tokRef(tokenId));
      VS.tokens[tokenId]?.shape?.destroy();
      delete VS.tokens[tokenId];
    } else {
      await updateDoc(_tokRef(tokenId),{pageId:null,visible:false});
      const entry = VS.tokens[tokenId];
      if (entry) {
        entry.shape?.destroy();
        VS.tokens[tokenId] = { data: { ...entry.data, pageId:null, visible:false }, shape:null };
      }
    }
  } catch (e) {
    console.error('[vtt] retire token:', e);
    showNotif('Erreur lors du retrait du token', 'error');
    return;
  }
  if (VS.selected===tokenId) _deselect();
  VS.layers.token?.batchDraw();
  _renderTraySoon();
  void _cleanupReserveDuplicates();
}
// Le joueur invoque son propre token sur la carte active
async function _vttInvokeMyToken(tokenId) {
  if (!VS.activePage) { showNotif('Aucune carte active','error'); return; }
  const uid = STATE.user?.uid; if (!uid) return;
  const reserve = invocableCharacterTokens(
    VS.tokens,
    VS.activePage.id,
    token => _canControlToken(token, uid),
  );
  if (!reserve.length) { showNotif('Ton personnage est déjà sur la carte.', 'info'); return; }
  const tok = tokenId ? reserve.find(t => t.id === tokenId) : (reserve.length === 1 ? reserve[0] : null);
  if (!tok) {
    if (!tokenId) _vttMyTeam();
    else showNotif('Ce personnage n’est plus disponible.', 'info');
    return;
  }
  closeBandPanel();
  await _vttPlace(tok.id);
}
// Le joueur range un de ses persos présents sur la scène (retour en réserve).
async function _vttRetireMyToken(tokenId) {
  const uid = STATE.user?.uid; if (!uid) return;
  const onScene = Object.values(VS.tokens).map(e => e.data).filter(t =>
    t.characterId && !isTemporarySummonToken(t) && _canControlToken(t, uid) && t.pageId && t.pageId === VS.activePage?.id);
  if (!tokenId) return _vttMyTeam();
  const tok = onScene.find(t => t.id === tokenId);
  if (!tok) { showNotif('Ce personnage n’est plus sur la carte.', 'info'); return; }
  closeBandPanel();
  await _vttSendTokensToReserve([tok.id]);
}

// Une relecture uniquement sur demande d'annulation. Les entrées modifiées
// par un autre joueur entre-temps sont laissées telles quelles.
async function _undoTokenMoves(scope, entries, broadcast = null) {
  if (!scope || aid() !== scope || !VS.activePage || (broadcast && !STATE.isAdmin)) return;
  const count = await runTransaction(db, async tx => {
    if (aid() !== scope || !VS.activePage || (broadcast && !STATE.isAdmin)) return null;
    const session = broadcast ? await tx.get(broadcast.ref) : null;
    if (broadcast && (session.data()?.activePageId !== broadcast.to || aid() !== scope)) return null;
    // En mode compact, une scène absente du cache n'est pas forcément supprimée.
    // Ne relire que les origines manquantes, au clic sur Annuler.
    const origins = new Set(entries.map(entry => entry.from.pageId).filter(Boolean));
    if (broadcast?.from) origins.add(broadcast.from);
    const missing = new Set([...origins].filter(id => !VS.pages[id]));
    if (STATE.isAdmin && missing.size) {
      await Promise.all([...missing].map(async id => {
        if ((await tx.get(_pgRef(id))).exists()) missing.delete(id);
      }));
    }
    const snapshots = await Promise.all(entries.map(({ref}) => tx.get(ref)));
    if (aid() !== scope || !VS.activePage || (broadcast && (!STATE.isAdmin || missing.has(broadcast.from)))) return null;
    const safe = entries.filter(({from, move}, i) => {
      const current = snapshots[i].data();
      return current && _canControlToken(current) && !missing.has(from.pageId)
        && Object.entries(move).every(([k,v]) => current[k] === v);
    });
    // Ne pas séparer le groupe du plateau que les joueurs regardent.
    if (broadcast && safe.length !== entries.length) return null;
    if (broadcast) tx.update(broadcast.ref, {activePageId:broadcast.from});
    safe.forEach(({ref, from}) => tx.update(ref, from));
    return safe.length;
  });
  if (aid() !== scope || !VS.activePage) return;
  if (count === null) {
    showNotif('La scène ou les pions ont changé. Aucun retour en arrière.', 'warning');
  } else if (broadcast) {
    showNotif(entries.length ? 'Partage et positions rétablis.' : 'Partage rétabli.', 'success');
  } else if (count < entries.length) {
    showNotif(count ? `${count} sur ${entries.length} rétablis. Les autres pions ont changé.`
      : 'Position ou contrôle modifié : annulation impossible.', 'warning');
  } else showNotif(count === 1 ? 'Position rétablie.' : 'Positions rétablies.', 'success');
}

async function _vttSendTokensToReserve(ids) {
  const scope = aid();
  const uid = STATE.user?.uid;
  const snapshots = [...new Set(ids)]
    .map(id => VS.tokens[id]?.data)
    .filter(token => token && _canControlToken(token, uid))
    .map(token => ({
      token, id:token.id, ref:_tokRef(token.id),
      from:{ pageId:token.pageId ?? null, visible:token.visible !== false },
      move:{ pageId:null, visible:false, col:token.col, row:token.row },
    }));
  if (!snapshots.length) return false;

  const results = await Promise.allSettled(snapshots.map(async ({ token, id }) => {
    if (isTemporarySummonToken(token)) {
      await _persistInvocationState(token);
      await deleteDoc(_tokRef(id));
      return 'dismissed';
    }
    await updateDoc(_tokRef(id), { pageId: null, visible: false });
    return 'reserved';
  }));
  const succeeded = snapshots
    .map((snapshot, index) => ({ ...snapshot, outcome:results[index] }))
    .filter(entry => entry.outcome.status === 'fulfilled');
  const reserved = succeeded.filter(entry => entry.outcome.value === 'reserved');
  const dismissed = succeeded.filter(entry => entry.outcome.value === 'dismissed');
  const failures = results.filter(result => result.status === 'rejected');
  failures.forEach(result => console.error('[vtt] rangement:', result.reason));
  if (!succeeded.length) {
    showNotif('Impossible de retirer la sélection de la carte.', 'error');
    return false;
  }

  if (scope !== aid()) return true;
  if (succeeded.some(({id}) => id === VS.selected || VS.selectedMulti.has(id))) _deselect();
  const suffix = failures.length ? ` · ${plural(failures.length, 'échec')}` : '';
  const parts = [];
  if (reserved.length) parts.push(`${plural(reserved.length, 'token')} placé${reserved.length > 1 ? 's' : ''} en réserve`);
  if (dismissed.length) parts.push(`${plural(dismissed.length, 'invocation')} dissipée${dismissed.length > 1 ? 's' : ''}`);
  showNotif(`${parts.join(' · ')}${suffix}.`, failures.length ? 'warning' : 'success', reserved.length ? {
    duration: 7000,
    action: {
      label: '↶ Annuler',
      onClick: () => _undoTokenMoves(scope, reserved),
    },
  } : undefined);
  return true;
}

let _reserveSummonCleanupRunning = false;

async function _cleanupReserveSummons({ notify = false } = {}) {
  // Attendre les fiches personnages permet de sauvegarder correctement les
  // PV/PM persistants avant de supprimer les invocations historiques.
  if (!STATE.isAdmin || !_charsReady || _reserveSummonCleanupRunning) return 0;
  const blocked = reserveSummonTokens(Object.values(VS.tokens).map(entry => entry?.data).filter(Boolean));
  if (!blocked.length) {
    if (notify) showNotif('Aucune invocation bloquée dans la réserve.', 'info');
    return 0;
  }
  _reserveSummonCleanupRunning = true;
  try {
    // Sauvegarde les PV/PM persistants avant de retirer les documents temporaires.
    await Promise.allSettled(blocked.map(token => _persistInvocationState(token)));
    for (let offset = 0; offset < blocked.length; offset += 400) {
      const batch = writeBatch(db);
      blocked.slice(offset, offset + 400).forEach(token => batch.delete(_tokRef(token.id)));
      await batch.commit();
    }
    blocked.forEach(token => {
      VS.tokens[token.id]?.shape?.destroy();
      delete VS.tokens[token.id];
    });
    if (blocked.some(token => token.id === VS.selected)) _deselect();
    _renderTraySoon();
    if (notify) {
      showNotif(`🧹 ${plural(blocked.length, 'invocation')} bloquée${blocked.length > 1 ? 's' : ''} supprimée${blocked.length > 1 ? 's' : ''}.`, 'success');
    }
    return blocked.length;
  } catch (error) {
    console.error('[vtt] cleanup reserve summons:', error);
    if (notify) showNotif('Impossible de nettoyer les invocations bloquées.', 'error');
    return 0;
  } finally {
    _reserveSummonCleanupRunning = false;
  }
}

async function _vttClearReserveSummons() {
  if (!STATE.isAdmin) return;
  const blocked = reserveSummonTokens(Object.values(VS.tokens).map(entry => entry?.data).filter(Boolean));
  if (!blocked.length) return showNotif('Aucune invocation bloquée dans la réserve.', 'info');
  const count = blocked.length;
  const confirmed = await confirmModal(
    `Dissiper ${plural(count, 'invocation')} bloquée${count > 1 ? 's' : ''} dans la réserve ?<br><br><span style="opacity:.75;font-size:.86em">Les personnages et PNJ permanents ne seront pas touchés.</span>`,
    { title:'Nettoyer la réserve', confirmLabel:'Dissiper', danger:true },
  );
  if (confirmed) await _cleanupReserveSummons({ notify:true });
}

// Déplacer vers une autre scène sans y entraîner le reste du groupe. Seuls
// les pions déjà suivis entrent dans le calcul : aucun balayage de la cible.
async function _vttMoveTokenToPage(tokenId, pageId) {
  const token = VS.tokens[tokenId]?.data;
  const page = VS.pages[pageId];
  if (!STATE.isAdmin || !page || !token || token.pageId === pageId) return;
  const [target] = _vttPlacementCells([token], token, page);
  if (!target) return;
  const from = {pageId:token.pageId || null, col:token.col ?? 0, row:token.row ?? 0};
  const move = {pageId, ...target};
  if (token.pageId && _tokenOffGrid(token, VS.pages[token.pageId])) {
    from.visible = !!token.visible;
    move.visible = false;
  }
  const ref = _tokRef(tokenId);
  const scope = aid();
  const name = _live(token).displayName || token.name || 'Pion';
  try {
    await updateDoc(ref, move);
    if (scope !== aid() || !VS.activePage) return;
    showNotif(`${name} → ${page.name || 'Scène'}${move.visible === false ? ' · masqué' : ''}`, 'success', {
      duration:6500, action:{label:'Annuler', onClick:() => _undoTokenMoves(scope, [{ref,from,move}])},
    });
  } catch (error) {
    _vttReportActionFailure('changement de scène',error);
  }
}
// Sélectionner depuis le tray (place si non placé)
export function _vttSelectFromTray(id) {
  if (!STATE.isAdmin) closeBandPanel();
  const t = VS.tokens[id]?.data;
  if (!t || (!STATE.isAdmin && (t.visible === false || !VS.tokens[id].shape?.visible()))) return;
  if (!t.pageId&&STATE.isAdmin) { _vttPlace(id); return; }
  if (t.pageId===VS.activePage?.id) {
    _select(id);
    if (VS.stage) {
      const dims = _tokenDims(t);
      _camera?.center((t.col + dims.w / 2) * CELL,(t.row + dims.h / 2) * CELL,Math.max(.82,VS.stage.scaleX()));
      const ring = VS.tokens[id]?.shape?.findOne?.('.sel');
      if (ring && !vttLowFx()) {
        ring.to({ opacity:.25, duration:.12, onFinish:() => ring.to({ opacity:1, duration:.18 }) });
      }
    }
  }
}
async function _vttToggleVisible(id) {
  const t=VS.tokens[id]?.data; if (!t) return;
  const previous = t.visible !== false;
  _vttPatchTokenOptimistically(id, { visible: !previous });
  await updateDoc(_tokRef(id),{visible:!previous}).catch(error => {
    _vttPatchTokenOptimistically(id, { visible: previous });
    console.error('[vtt] visibilité non modifiée', error);
  });
}
export async function _vttClearBuffs(id, { confirm = true } = {}) {
  if (!STATE.isAdmin) return;
  const t=VS.tokens[id]?.data; if (!t) return;
  const previous = t.buffs || [];
  if (!previous.length) return;
  if (confirm) {
    const accepted = await confirmModal(
      `Supprimer les ${plural(previous.length, 'effet')} actif${previous.length > 1 ? 's' : ''} de ce token ?`,
      { title: 'Purger les effets', confirmLabel: 'Purger', danger: true, icon: '🗑️' },
    );
    if (!accepted) return;
  }
  _vttPatchTokenOptimistically(id, { buffs: [] });
  try {
    await updateDoc(_tokRef(id),{buffs:[]});
  } catch (error) {
    _vttPatchTokenOptimistically(id, { buffs: previous });
    console.error('[vtt] effets non supprimés', error);
    showNotif('Impossible de supprimer les effets.', 'error');
    return;
  }
  showNotif('Buffs supprimés.','success');
}

// ══════════════════════════════════════════════════════════════════════════════
// HANDLERS — Conditions (états) sur les tokens
// ══════════════════════════════════════════════════════════════════════════════
/** Ouvre la modal de sélection d'un état à appliquer. */
// [getVttConditionLibrary → vtt-conditions.js]

// [Conditions sur tokens (_vttConditionApply/Remove/Save/Edit…) → vtt-conditions.js]

// ══════════════════════════════════════════════════════════════════════════════
// RÉGLAGES DES ÉTATS — modal accessible via le bouton ⚙ de la section États
// Sauvegardé dans world/conditions → utilisable sur toutes les aventures.
// Surcharge la librairie par défaut au chargement (loadConditions).
// ══════════════════════════════════════════════════════════════════════════════
export async function _loadConditionsOverrides() {
  const revision = _tableRevision;
  const library = await loadConditionLibrary({ refresh: true, seedDefaults: STATE.isAdmin });
  if (revision !== _tableRevision) return;
  CONDITION_LIBRARY = library;
  _rebuildConditionIndex();
}

// [Modal réglages des états (_vttConditionConfig*) → vtt-conditions-config.js]

/** Helper : true si le token porte un état actif dont l'effet `effectKey` est truthy. */
function _hasConditionEffect(token, effectKey) {
  const round = effectRound(VS.session?.combat);
  for (const c of (token?.conditions || [])) {
    if (!effectIsActive(c, round)) continue;
    const eff = CONDITION_BY_ID[c.id]?.effects;
    if (eff && eff[effectKey]) return true;
  }
  return false;
}

/** Helper : retourne la liste des états actifs sur un token (objets {cond, lib}). */
/**
 * Provoqué : message de refus si `srcId` est provoqué et que l'action offensive
 * ne vise pas le porteur de l'aggro (null = autorisé). Actions de soutien, sur
 * soi ou sans autre cible : toujours autorisées. Porteur absent de la scène ou
 * à 0 PV : la provocation ne bloque plus rien.
 */
function _vttTauntBlockMessage(srcId, targetIds = [], opt = {}) {
  if (opt?.isHeal || opt?.isEnchant || opt?.isCaSort || opt?.isRegen || opt?.isLight || opt?.isInvocation || opt?.isDeplacement) return null;
  const others = targetIds.filter(id => id && id !== srcId);
  if (!others.length) return null;
  const src = VS.tokens[srcId]?.data; if (!src) return null;
  for (const { cond, lib } of _activeConditionsOf(src)) {
    if (!lib?.effects?.tauntLock || !cond.aggroTokenId) continue;
    const holder = VS.tokens[cond.aggroTokenId]?.data;
    if (!holder || holder.pageId !== src.pageId) continue;
    if (holder.hp != null && Number(holder.hp) <= 0) continue;
    if (others.includes(cond.aggroTokenId)) continue;
    const srcName = _live(src).displayName ?? src.name;
    const holderName = _live(holder).displayName ?? holder.name;
    return `${lib.icon || '😡'} ${srcName} est provoqué : son attaque doit viser ${holderName}.`;
  }
  return null;
}

export function _activeConditionsOf(token) {
  const round = effectRound(VS.session?.combat);
  const out = [];
  for (const c of (token?.conditions || [])) {
    if (!effectIsActive(c, round)) continue;
    const lib = CONDITION_BY_ID[c.id]; if (!lib) continue;
    out.push({ cond: c, lib });
  }
  return out;
}

/** Mode de jet apporté par les états pour une caractéristique donnée. */
export function _conditionStatRollMode(token, statKey, kind = 'check') {
  return conditionStatRollMode(_activeConditionsOf(token), statKey, kind);
}

export function _savingThrowRollMode(token, statKey, resistance) {
  // Les créatures et invocations ne portent pas implicitement l'armure de leur propriétaire.
  const wearer = token?.npcId ? VS.npcs[token.npcId]
    : token?.beastId || token?.summonKind ? null : _characterForToken(token);
  const armorSet = wearer ? getArmorSetData(wearer) : undefined;
  return savingThrowRollMode(_activeConditionsOf(token), statKey, { armorSet, resistance });
}

/** Helper : retourne les modificateurs avantage/désavantage d'un attaquant et d'une cible
 *  selon leurs états actifs. À appeler par _vttRollAttack. */
function _conditionsAttackMods(srcToken, tgtToken, opt) {
  const isMelee = (opt?.portee || 1) <= 1;
  const round = effectRound(VS.session?.combat);
  const isActive = c => effectIsActive(c, round);

  let hasAdv = false, hasDis = false;
  const reasons = []; // pour log

  // Attaquant : ses propres états affectent ses attaques
  for (const c of (srcToken?.conditions || [])) {
    if (!isActive(c)) continue;
    const eff = CONDITION_BY_ID[c.id]?.effects; if (!eff) continue;
    if (eff.attackBy === 'adv') { hasAdv = true; reasons.push(`+adv (${CONDITION_BY_ID[c.id].label} sur lanceur)`); }
    if (eff.attackBy === 'dis') { hasDis = true; reasons.push(`+dis (${CONDITION_BY_ID[c.id].label} sur lanceur)`); }
  }
  // Attaquant créature : traits « Tant que… » offensifs (avantage/désavantage à ses
  // attaques), selon la portée (contact/distance/toutes) et le contexte d'attaque.
  const _atkTm = _beastAtkTraitMods(srcToken, tgtToken, opt);
  if (_atkTm) {
    const _bn = (srcToken?.beastId && VS.bestiary?.[srcToken.beastId]?.nom) || 'créature';
    if (_atkTm.adv.some(a => beastAttackScopeMatches(a.portee, { isMelee }))) { hasAdv = true; reasons.push(`+adv (${_bn} : trait)`); }
    if (_atkTm.dis.some(a => beastAttackScopeMatches(a.portee, { isMelee }))) { hasDis = true; reasons.push(`+dis (${_bn} : trait)`); }
  }
  // Cible : ses états affectent les attaques entrantes
  for (const c of (tgtToken?.conditions || [])) {
    if (!isActive(c)) continue;
    const eff = CONDITION_BY_ID[c.id]?.effects; if (!eff) continue;
    if (eff.attackAgainst === 'adv') { hasAdv = true; reasons.push(`+adv (${CONDITION_BY_ID[c.id].label} sur cible)`); }
    if (eff.attackAgainst === 'dis') { hasDis = true; reasons.push(`+dis (${CONDITION_BY_ID[c.id].label} sur cible)`); }
    // À terre : adv si CaC, dis si distance
    if (isMelee && eff.attackAgainstMelee === 'adv')  { hasAdv = true; reasons.push(`+adv (CaC vs ${CONDITION_BY_ID[c.id].label})`); }
    if (isMelee && eff.attackAgainstMelee === 'dis')  { hasDis = true; reasons.push(`+dis (CaC vs ${CONDITION_BY_ID[c.id].label})`); }
    if (!isMelee && eff.attackAgainstRanged === 'adv'){ hasAdv = true; reasons.push(`+adv (dist. vs ${CONDITION_BY_ID[c.id].label})`); }
    if (!isMelee && eff.attackAgainstRanged === 'dis'){ hasDis = true; reasons.push(`+dis (dist. vs ${CONDITION_BY_ID[c.id].label})`); }
  }
  // Cible créature : formes d'attaque (Défenses) — l'attaque entrante a un
  // avantage/désavantage selon sa nature (contact/distance/sort/non magique).
  const _beast = tgtToken?.beastId ? VS.bestiary?.[tgtToken.beastId] : null;
  if (_beast?.formesAttaque) {
    const fm = formeAttackMods(_beast.formesAttaque, {
      isMelee,
      isSpell: opt?.sortIdx !== undefined,
      isMagicWeapon: !!opt?.isMagicWeapon,
    });
    const _flbl = { contact: 'au contact', distance: 'à distance', sorts: 'sort', nonMagique: 'arme non magique' };
    const _bn = _beast.nom || 'créature';
    for (const { key, rel } of fm.formes) {
      if (rel === 'adv') { hasAdv = true; reasons.push(`+adv (${_bn} : ${_flbl[key] || key})`); }
      else if (rel === 'dis') { hasDis = true; reasons.push(`+dis (${_bn} : ${_flbl[key] || key})`); }
    }
  }
  return { hasAdv, hasDis, reasons };
}

/** Règles du style actif du personnage, résolues au moment du jet. */
function _combatStyleContext(srcToken, tgtToken, opt) {
  const character = _characterForToken(srcToken);
  const style = character ? detectCombatStyle(character, VS.combatStyles || [], VS.weaponFormats || []) : null;
  const hasAttackRoll = !opt?.autoHit && !opt?.isCaSort && !opt?.isUtil
    && !opt?.isAffliction && !opt?.isEnchant;
  if (!style || !hasAttackRoll) {
    return { style, modifiers: { hasAdv:false, hasDis:false, reasons:[] } };
  }
  const rules = normalizeCombatStyle(style).rules;
  const distance = nearestHostileDistance(
    srcToken,
    Object.values(VS.tokens || {}).map(entry => entry?.data || entry),
    (source, hostile) => _tokenAttackDistance(source, hostile, rules.contactDistance === 1 ? 1 : null),
    token => (_effectiveTokenHp(token) ?? 1) > 0,
  );
  return {
    style,
    modifiers: combatStyleAttackModifiers(style, {
      distance,
      // Un soin reste une action ciblée à distance pour cette gêne, même lancé
      // sur une cible adjacente : c'est la présence de l'ennemi qui compte.
      isMeleeAttack: !opt?.isHeal && (opt?.isMeleeAttack === true || (opt?.portee || 1) <= 1),
      isHealingAction: !!opt?.isHeal,
    }),
  };
}
/** Retire un buff à l'index donné (MJ uniquement). */
async function _vttRemoveBuff(tokenId, idx) {
  if (!STATE.isAdmin) return;
  const t = VS.tokens[tokenId]?.data; if (!t || !Array.isArray(t.buffs)) return;
  // Recalcule l'index parmi les buffs actifs (pour matcher l'affichage)
  const r = effectRound(VS.session?.combat);
  const activeIndexes = t.buffs
    .map((bf, i) => ({ bf, i }))
    .filter(({ bf }) => effectIsActive(bf, r))
    .map(({ i }) => i);
  const realIdx = activeIndexes[idx];
  if (realIdx == null) return;
  const newBuffs = t.buffs.filter((_, i) => i !== realIdx);
  await updateDoc(_tokRef(tokenId), { buffs: newBuffs }).catch(() => {});
  showNotif('Effet retiré', 'info');
}

/** Cherche, dans le deck du perso d'un token, un sort Bouclier réactif
 *  (Réaction + Protection CA) utilisable : palier couvrant `rank` et PM dispo.
 *  Renvoie { spell, cost } (le moins cher) ou null. */
export function _findUsableReactiveShield(dtok, rank) {
  const char = _characterForToken(dtok);
  if (!char) return null;
  let chosen = null;
  for (const s of (char.deck_sorts || [])) {
    if (!s?.actif) continue;
    const br = _vttSpellMods(s)?.bouclierReactif;
    if (!br || !_shieldBlocks(br.tier, rank || 'classique')) continue;
    const cost = (Number.isFinite(s.pmOverride) && s.pmOverride >= 0) ? s.pmOverride : (parseInt(s.pm) || 0);
    const res = spellCostRes(s).id;
    if (cost > _charResCur(char, res)) continue;   // solde dans la ressource du sort
    if (!chosen || cost < chosen.cost) chosen = { char, spell: s, cost, res };
  }
  return chosen;
}

/** Bouclier réactif (Réaction + Protection) : annule LE coup reçu sélectionné
 *  dans le chat. Rend les PV infligés au porteur et consomme les PM du sort
 *  bouclier (PM NON remboursés). Pas de buff/état. */
async function _vttShieldCancelAttack(logId) {
  const m = (_chatMsgs || []).find(x => x.id === logId);
  if (!m || m.shieldCancelled) return;
  // Réaction bornée au ROUND COURANT : une réaction interrompt un coup du round en
  // cours, pas un coup d'un round passé (sinon soin rétroactif). Garde-fou autoritaire
  // au cas où un bouton serait resté affiché après un changement de round. Hors combat
  // (round 0) ou log sans round : pas de borne (comportement « dernier coup »).
  const _round = VS.session?.combat?.round ?? 0;
  if (_round > 0 && Number.isFinite(m.round) && m.round !== _round) {
    showNotif('Trop tard : ce coup est d\'un round précédent', 'info'); return;
  }
  const dtok = VS.tokens[m.defenderTokenId]?.data;
  if (!dtok) { showNotif('Cible introuvable sur la carte', 'error'); return; }
  if (!STATE.isAdmin && !_canControlToken(dtok)) { showNotif('Ce n\'est pas ta cible', 'info'); return; }

  const pick = _findUsableReactiveShield(dtok, m.attackerRank || 'classique');
  if (!pick) { showNotif('Aucun bouclier réactif utilisable (palier d\'attaquant ou ressource insuffisante)', 'info'); return; }

  // Objet consommable requis par le sort bouclier (obligatoire → bloque).
  const _shieldOpt = { consumable: pick.spell?.consumable || null, nom: pick.spell?.nom || '' };
  if (!_spellConsumableCheck(pick.char?.id, _shieldOpt)) return;

  // Restaure les PV infligés (cap au max) via _setHp (sync fiche perso incluse).
  const restore = Math.max(0, m.dmgTotal || 0);
  const lt = _live(dtok);
  const hpMax = m.hpMax ?? lt.displayHpMax ?? 20;
  const curHp = lt.displayHp ?? dtok.hp ?? 0;
  // Coût en PV : on l'intègre à l'écriture PV unique (le sort rend des PV puis en
  // consomme). PM / Or : dépense séparée dans la bonne ressource.
  const isPvCost = pick.res === 'pv';
  const newHp = Math.max(0, Math.min(hpMax, curHp + restore) - (isPvCost ? pick.cost : 0));
  const costLbl = _RES_LABEL[pick.res] || 'PM';

  try {
    await _setHp(dtok, newHp);
    await _syncDownedCondition(dtok, newHp);
    if (!isPvCost) await _spendCharSpellCost(pick.char.id, pick.res, pick.cost, dtok.id, pick.spell.nom);
    await _spellConsumableConsume(pick.char?.id, _shieldOpt);
    await updateDoc(doc(_logCol(), logId), {
      shieldCancelled: true, shieldCancelledBy: STATE.user?.uid || null,
      shieldSpell: pick.spell.nom || 'Bouclier réactif',
    });
    // Économie d'action : réaction du porteur consommée → pastille ⚡ (tracker +
    // inspector), comme _markActionUsed. Informatif, non bloquant : le MJ voit
    // qu'une réaction a servi ce round sans que rien ne soit interdit.
    if (VS.session?.combat?.active && !dtok.reactionThisTurn) {
      const rp = _stampTurn(dtok, { reactionThisTurn: true });
      Object.assign(dtok, rp);
      if (VS.selected === dtok.id) _renderInspectorSoon();
      updateDoc(_tokRef(dtok.id), rp).catch(() => {});
    }
    showNotif(`🛡 ${pick.spell.nom || 'Bouclier réactif'} — coup annulé · +${restore} PV (−${pick.cost} ${costLbl})`, 'success');
  } catch (e) {
    console.error('[vtt] shield cancel', e);
    showNotif('Annulation refusée (permissions ?)', 'error');
  }
}

// Une seule écriture groupée. Les suppressions, les ressources et le
// marquage du journal réussissent ensemble, ou restent tous rejouables.
const _undoInFlight = new Set();

async function _vttUndoAction(logId) {
  if (!STATE.isAdmin || _undoInFlight.has(logId)) return;
  const m = _chatMsgs.find(msg => msg.id === logId);
  if (!m?.undo || m.actionUndone || m._optimistic) {
    showNotif('Cette action ne peut plus être annulée.', 'info');
    return;
  }
  const snap = m.undo, page = VS.activePage?.id;
  const previous = Object.entries(snap.tokens || {});
  if (!page || (snap.pageId && snap.pageId !== page) || !previous.length
      || previous.some(([id]) => VS.tokens[id]?.data.pageId !== page)) {
    showNotif('Reviens sur la scène de l’action avec ses pions pour pouvoir l’annuler.', 'warning');
    return;
  }
  const later = _chatMsgs.slice(_chatMsgs.indexOf(m)+1).filter(msg => msg.undo && !msg.actionUndone);
  const uses = later.map(msg => msg.undo.turnUse);
  const summons = snap.createdTokens || [], zones = snap.createdAnnots || [];
  const actor = snap.sourceId || m.sourceTokenId;
  // Le journal est partagé. Ne jamais retirer un pion ordinaire ni un
  // dessin manuel, même si son identifiant apparaît dans un ancien log.
  const summoned = summons.filter(id => {
    const t = VS.tokens[id]?.data;
    return t?.pageId === page && isTemporarySummonToken(t) && !!actor && t.summonOwnerId === actor;
  });
  const marked = zones.filter(id => {
    const zone = _annotations[id]?.data;
    return zone?.pageId === page && zone.type === 'spellzone' && (!zone.casterId || zone.casterId === actor);
  });
  _undoInFlight.add(logId);
  try {
    const batch = writeBatch(db);
    const refresh = [], sheets = new Map(), owners = new Set();
    function sheet(kind, id, patch) {
      const key = kind + ':' + id;
      if (!sheets.has(key)) sheets.set(key,{ kind, id, patch:{} });
      Object.assign(sheets.get(key).patch,patch);
    }
    const recent = () => showNotif('Valeurs modifiées depuis ce jet. Vérifie les jauges ou annule d’abord l’action suivante.', 'warning');
    if (summoned.some(id => later.some(msg => msg.undo.tokens?.[id]))) return recent();
    for (const id of summoned) batch.delete(_tokRef(id));
    for (const id of marked) batch.delete(_annotRef(id));
    for (const [tid, original] of previous) {
      const t = VS.tokens[tid].data;
      const hp = _effectiveTokenHp(t), pm = _effectiveTokenPm(t);
      const cid = t.characterId || t.summonOwnerCharId;
      if (cid) owners.add(cid);
      const st = reversibleFields(original,{
        hp, pm, buffs:t.buffs || [], conditions:t.conditions || [], pvCombatHp:t.pvCombatHp ?? null,
        pmCombat:t.pmCombat ?? pm,
      },later.map(msg => msg.undo.tokens?.[tid]));
      if (!st) return recent();
      const patch = {};
      if (Array.isArray(st.buffs) && JSON.stringify(st.buffs) !== JSON.stringify(t.buffs || [])) patch.buffs = st.buffs;
      if (Array.isArray(st.conditions) && JSON.stringify(st.conditions) !== JSON.stringify(t.conditions || [])) patch.conditions = st.conditions;
      if (Number.isFinite(st.col) && Number.isFinite(st.row) && (t.col !== st.col || t.row !== st.row)) {
        if (later.some(msg => msg.undo.tokens?.[tid]?.col != null)) return recent();
        if (st.landed && (t.col !== st.landed.col || t.row !== st.landed.row)) {
          showNotif('Ce pion s’est déplacé depuis. Ramène-le sur sa case d’arrivée avant d’annuler.', 'warning');
          return;
        }
        patch.col = st.col;
        patch.row = st.row;
      }
      if (!Object.hasOwn(snap,'turnUse') && st.spellCooldowns) patch.spellCooldowns = st.spellCooldowns;
      if (tid === actor && Array.isArray(snap.counters)) {
        const restored = restoreCounters(t, snap.counters, VS.session);
        Object.assign(patch,restored);
      }
      const usage = restoreTurnUse(t, snap.turnUse, VS.session, uses);
      if (Object.keys(usage).length) Object.assign(patch,_stampTurn(t,usage));
      if (st.pvCombatHp != null && st.pvCombatHp !== t.pvCombatHp) patch.pvCombatHp = st.pvCombatHp;
      if (st.hp != null && st.hp !== hp) {
        if (t.characterId) sheet('character', t.characterId, { hp:st.hp });
        else if (t.npcId) sheet('npc', t.npcId, { hp:st.hp });
        else patch.hp = st.hp;
      }
      if (st.pm != null && st.pm !== pm) {
        if (t.npcId) sheet('npc', t.npcId, { pmCurrent:st.pm });
        else if (!t.characterId) patch.pm = st.pm;
      }
      if (!t.npcId && !t.characterId && st.pmCombat != null && st.pmCombat !== (t.pmCombat ?? pm)) patch.pmCombat = st.pmCombat;
      if (Object.keys(patch).length) batch.update(_tokRef(tid),patch);
      refresh.push(() => {
        if (st.hp != null && st.hp !== hp) {
          if (st.combatHpEstimate) VS.combatHpEstimates.set(tid, { ...st.combatHpEstimate });
          else VS.combatHpEstimates.delete(tid);
        }
        const data = VS.tokens[tid]?.data;
        if (!data) return;
        Object.assign(data,patch);
        if (patch.col != null) _vttSetTokenGridPosition(data,patch.col,patch.row);
        _patchShape(tid);
      });
    }
    for (const [cid, original] of Object.entries(snap.chars || {})) {
      const c = VS.characters[cid];
      if (!c || !owners.has(cid)) continue;
      const pm = _charPmCur(c);
      const st = reversibleFields(original,{pm},later.map(msg => msg.undo.chars?.[cid]));
      if (!st) return recent();
      if (st.pm != null && st.pm !== pm) sheet('character', cid, _charPmPatch(st.pm));
    }
    for (const {kind,id,patch} of sheets.values()) {
      batch.update(kind === 'npc' ? _npcRef(id) : _chrRef(id), patch);
    }
    batch.update(doc(_logCol(),logId),{actionUndone:true, actionUndoneBy:STATE.user?.uid || null});
    await batch.commit();
    if (m.statsDelta) applyStatsDelta(m.statsDelta, -1);
    if (VS.activePage?.id !== page) return;
    for (const {kind,id,patch} of sheets.values()) {
      const data = kind === 'npc' ? VS.npcs[id] : VS.characters[id];
      if (data) Object.assign(data,patch);
    }
    refresh.forEach(fn => fn());
    VS.layers.token?.batchDraw();
    fogUpdateSoon(VS.activePage, VS.tokens, STATE.isAdmin);
    _renderInspectorSoon();
    _renderTraySoon();
    showNotif('Action annulée.', 'success');
  } catch (error) {
    console.error('[vtt] annulation de l’action', error);
    showNotif('Annulation impossible. Vérifie le journal avant de réessayer.', 'error');
  } finally {
    _undoInFlight.delete(logId);
  }
}

/** Ouvre une modale simple pour ajouter manuellement un effet sur le token (MJ). */
async function _vttAddBuffPrompt(tokenId) {
  if (!STATE.isAdmin) return;
  const t = VS.tokens[tokenId]?.data; if (!t) return;
  const tokenName = _live(t)?.displayName || t.name || 'Token';
  const TYPES = [
    { v:'ca',          ic:'🛡', lbl:'Bonus CA',         needsBonus:true },
    { v:'dot',         ic:'🩸', lbl:'DoT (dégâts/tour)', needsFormula:true },
    { v:'dmg_bonus',   ic:'⚔️', lbl:'Dégâts bonus arme', needsFormula:true },
    { v:'move_bonus',  ic:'👢', lbl:'Mouvement +',       needsBonus:true },
    { v:'move_debuff', ic:'👢', lbl:'Mouvement −',       needsBonus:true },
    { v:'range_bonus', ic:'🏹', lbl:'Portée +',          needsBonus:true },
    { v:'enchantment', ic:'✨', lbl:'Enchantement (libre)', needsEffect:true },
    { v:'affliction',  ic:'💀', lbl:'Affliction (libre)',   needsEffect:true },
  ];
  const opts = TYPES.map(t => `<option value="${t.v}">${t.ic} ${t.lbl}</option>`).join('');
  openModal(`✨ Ajouter un effet sur ${_esc(tokenName)}`, `
    <div class="vtt-form" style="display:flex;flex-direction:column;gap:.7rem">
      <div class="form-group">
        <label>Type d'effet</label>
        <select id="vab-type" class="input-field" data-vtt-fn="_vttSyncAddBuffRows" data-vtt-on="change" data-vtt-args="$value">${opts}</select>
      </div>
      <div class="form-group">
        <label>Label / nom du sort</label>
        <input id="vab-label" class="input-field" placeholder="ex : Brûlure (Feu)" value="Effet manuel">
      </div>
      <div class="form-group" id="vab-bonus-row">
        <label>Valeur numérique (positive ou négative)</label>
        <input id="vab-bonus" class="input-field" type="number" value="2">
      </div>
      <div class="form-group" id="vab-formula-row" style="display:none">
        <label>Formule de dés</label>
        <input id="vab-formula" class="input-field" placeholder="ex : 1d4 +2" value="1d4 +2">
      </div>
      <div class="form-group" id="vab-effect-row" style="display:none">
        <label>Effet (texte libre)</label>
        <input id="vab-effect" class="input-field" placeholder="ex : Aveuglé, désavantage attaque…">
      </div>
      <div class="form-group">
        <label>Durée (tours · vide = permanent)</label>
        <input id="vab-dur" class="input-field" type="number" value="2" min="0">
      </div>
      <button type="button" class="btn btn-gold" data-vtt-fn="_vttConfirmAddBuff" data-vtt-args="${tokenId}">Ajouter</button>
    </div>
  `);
}

function _vttSyncAddBuffRows(type) {
  const meta = {
    ca: { needsBonus: true },
    dot: { needsFormula: true },
    dmg_bonus: { needsFormula: true },
    move_bonus: { needsBonus: true },
    move_debuff: { needsBonus: true },
    range_bonus: { needsBonus: true },
    enchantment: { needsEffect: true },
    affliction: { needsEffect: true },
  }[type] || {};
  document.getElementById('vab-bonus-row').style.display = meta.needsBonus ? '' : 'none';
  document.getElementById('vab-formula-row').style.display = meta.needsFormula ? '' : 'none';
  document.getElementById('vab-effect-row').style.display = meta.needsEffect ? '' : 'none';
}

async function _vttConfirmAddBuff(tokenId) {
  if (!STATE.isAdmin) return;
  const t = VS.tokens[tokenId]?.data; if (!t) return;
  const type    = document.getElementById('vab-type')?.value || 'ca';
  const label   = document.getElementById('vab-label')?.value?.trim() || 'Effet manuel';
  const bonus   = parseInt(document.getElementById('vab-bonus')?.value) || 0;
  const formula = document.getElementById('vab-formula')?.value?.trim() || '';
  const effect  = document.getElementById('vab-effect')?.value?.trim() || '';
  const durRaw  = document.getElementById('vab-dur')?.value;
  const dur     = durRaw === '' ? null : Math.max(0, parseInt(durRaw) || 0);
  const round = effectRound(VS.session?.combat);
  const baseRound = Math.max(1, round);
  const ICONS = { ca:'🛡', dot:'🩸', dmg_bonus:'⚔️', move_bonus:'👢', move_debuff:'👢', range_bonus:'🏹', enchantment:'✨', affliction:'💀' };
  const newBuff = {
    type, bonus, formula: formula || undefined, effect: effect || undefined,
    sortLabel: label, icon: ICONS[type] || '✨',
    startRound: round, totalDuration: dur,
    expiresAtRound: dur != null && dur > 0 ? baseRound + dur - 1 : null,
    casterId: null,
  };
  // Slot par défaut pour les types qui en dépendent (dmg_bonus → arme, move_* → pieds)
  if (type === 'dmg_bonus')                       newBuff.slot = 'arme';
  if (type === 'move_bonus' || type === 'move_debuff') newBuff.slot = 'pieds';
  const existing = (t.buffs || []);
  const buffs = [...existing, newBuff];
  _vttPatchTokenOptimistically(tokenId, { buffs });
  closeModalDirect();
  await updateDoc(_tokRef(tokenId), { buffs }).catch(error => {
    _vttPatchTokenOptimistically(tokenId, { buffs: existing });
    console.error('[vtt] effet manuel non appliqué', error);
  });
  showNotif(`${newBuff.icon} ${label} appliqué`, 'success');
}

async function _vttSetHp(tokenId,hp) {
  const t=VS.tokens[tokenId]?.data; if (!t) return;
  _takeVitalBurst(tokenId, 'PV');   // valeur saisie / Max : remplace une rafale ±1 en attente
  // Détecte une perte de PV pour déclencher un JS de concentration auto
  const lT = _live(t);
  const prevHp = lT.displayHp ?? t.hp ?? null;
  const newHp  = Math.max(0, hp);
  const delta  = prevHp != null ? Math.max(0, prevHp - newHp) : 0;
  let hpUpdated = false;
  await _setHp(t,hp).then(() => { hpUpdated = true; }).catch(()=>{});
  if (delta > 0) {
    if (hpUpdated && t.characterId) {
      const ko = prevHp > 0 && newHp <= 0;
      const name = lT.displayName ?? t.name ?? '';
      bumpDamageTaken(t.characterId, name, delta, { ko });
      bumpBiggestTaken(t.characterId, name, delta);
    }
    const notes = await _vttTriggerConcentrationSave(t, delta, newHp);
    notes.forEach(msg => showNotif(msg, msg.startsWith('💢') ? 'error' : 'info'));
  }
}
// ±1 PV/PM en rafale. Quota : chaque clic écrivait la fiche (gros doc diffusé à
// tous les clients) + 2 stats, et relançait un jet de concentration par pas.
// Désormais chaque clic ne met à jour que l'affichage ; une seule écriture part
// 700 ms après le dernier clic, via les setters habituels, avec le delta TOTAL
// (stats, concentration et rollback calculés depuis la valeur d'avant rafale).
const _VITAL_BURST_MS = 700;
const _vitalBursts = new Map();   // `${tokenId}|${kind}` → { tokenId, kind, base, value, timer }

function _patchPmOptimistically(t, v) {
  if (t.characterId && VS.characters[t.characterId]) {
    Object.assign(VS.characters[t.characterId], _charPmPatch(v));
    _patchEntityTokenShapes('characterId', t.characterId);
    return true;
  }
  if (t.npcId && VS.npcs[t.npcId]) {
    VS.npcs[t.npcId].pmCurrent = v;
    _patchEntityTokenShapes('npcId', t.npcId);
    return true;
  }
  return false;
}

const _liveVital = (t, kind) => Number(kind === 'PV' ? _live(t).displayHp : _live(t).displayPm);

// Retire la rafale en attente. Si la valeur affichée est toujours celle posée par
// la rafale, on rétablit la valeur d'avant rafale (le setter appelé ensuite en
// déduit le delta total). Sinon, une autre écriture (attaque, coût de sort,
// snapshot d'un autre client) a déjà fixé la valeur : la rafale est abandonnée
// pour ne jamais l'écraser. Renvoie la rafale si elle reste à écrire.
function _takeVitalBurst(tokenId, kind) {
  const key = `${tokenId}|${kind}`;
  const entry = _vitalBursts.get(key);
  if (!entry) return null;
  _vitalBursts.delete(key);
  clearTimeout(entry.timer);
  const t = VS.tokens[tokenId]?.data;
  if (!t || _liveVital(t, kind) !== entry.value) return null;
  if (kind === 'PV') _patchHpOptimistically(t, entry.base);
  else _patchPmOptimistically(t, entry.base);
  return entry;
}

function _flushVitalBurst(key) {
  const [tokenId, kind] = key.split('|');
  const entry = _takeVitalBurst(tokenId, kind);
  if (!entry || entry.value === entry.base) return Promise.resolve();
  return (kind === 'PV' ? _vttSetHp(tokenId, entry.value) : _vttSetPm(tokenId, entry.value))
    .catch(error => _vttReportActionFailure('_vttAdjustVital', error));
}

function _flushVitalBursts() {
  return Promise.all([..._vitalBursts.keys()].map(_flushVitalBurst));
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', () => { _flushKeyboardMovesNow(); void _flushVitalBursts(); });

function _vttAdjustVital(tokenId, kind, delta) {
  const t = VS.tokens[tokenId]?.data;
  if (!t || !_canControlToken(t)) return;
  const live = _live(t);
  const isHp = kind === 'PV';
  if (!isHp && kind !== 'PM') return;
  const key = `${tokenId}|${kind}`;
  let burst = _vitalBursts.get(key);
  // Valeur changée par ailleurs pendant la rafale : on repart de la valeur réelle.
  if (burst && _liveVital(t, kind) !== burst.value) { _takeVitalBurst(tokenId, kind); burst = null; }
  const current = burst ? burst.value : Number(isHp ? live.displayHp : live.displayPm);
  const max = Number(isHp ? live.displayHpMax : live.displayPmMax);
  if (!Number.isFinite(current) || !Number.isFinite(max) || max < 0) return;
  const step = Math.sign(Number(delta));
  if (!Number.isFinite(step) || !step) return;
  const next = Math.max(0, Math.min(max, current + step));
  if (next === current) return;
  // PM sans stockage local simple (invocation…) : écriture directe, comme avant.
  if (!isHp && !burst && (t.summonKind === 'invocation' || !(t.characterId || t.npcId))) {
    void _vttSetPm(tokenId, next).catch(error => _vttReportActionFailure('_vttAdjustVital', error));
    return;
  }
  const entry = burst || { tokenId, kind, base: current, value: current, timer: null };
  entry.value = next;
  if (isHp) _patchHpOptimistically(t, next);
  else _patchPmOptimistically(t, next);
  clearTimeout(entry.timer);
  entry.timer = setTimeout(() => { void _flushVitalBurst(key); }, _VITAL_BURST_MS);
  _vitalBursts.set(key, entry);
}
async function _vttSetPm(tokenId,pm) {
  const t=VS.tokens[tokenId]?.data; if (!t) return;
  if (!_canControlToken(t)) return;
  _takeVitalBurst(tokenId, 'PM');   // valeur saisie / Max : remplace une rafale ±1 en attente
  if (t.summonKind === 'invocation') {
    try {
      const next = await _setInvocationPm(t, pm);
      if (!next) return;
      _renderInspector(VS.tokens[tokenId]?.data || t);
      _patchShape(tokenId);
    } catch (err) {
      console.error('[vtt] modification des PM de l’invocation refusée', err);
      showNotif('Impossible de modifier les PM de cette invocation', 'error');
    }
    return;
  }
  const v=Math.max(0,pm);
  if (t.characterId) {
    const c = VS.characters[t.characterId]; if (!c) return;
    const previous = _charPmCur(c);
    Object.assign(c, _charPmPatch(v));
    _patchEntityTokenShapes('characterId', t.characterId);
    await updateDoc(_chrRef(t.characterId), { ..._charPmPatch(v), vttControlTokenId:tokenId }).catch(error => {
      Object.assign(c, _charPmPatch(previous));
      _patchEntityTokenShapes('characterId', t.characterId);
      console.error('[vtt] PM personnage non modifiés', error);
    });
  } else if (t.npcId) {
    const n = VS.npcs[t.npcId]; if (!n) return;
    const previous = n.pmCurrent;
    n.pmCurrent = v;
    _patchEntityTokenShapes('npcId', t.npcId);
    await updateDoc(_npcRef(t.npcId),{pmCurrent:v}).catch(error => {
      n.pmCurrent = previous;
      _patchEntityTokenShapes('npcId', t.npcId);
      console.error('[vtt] PM PNJ non modifiés', error);
    });
  }
}

async function _vttSwitchCharacterBuild(charId, buildId) {
  const c = VS.characters[charId]; if (!c) return;
  const controlledToken = Object.values(VS.tokens || {})
    .map(e => e?.data)
    .find(t => t?.characterId === charId && _canControlToken(t));
  if (!STATE.isAdmin && !controlledToken) {
    showNotif("Tu ne contrôles pas ce personnage.", "error");
    return;
  }
  const target = switchBuild(c, buildId);
  if (!target) return;
  const payload = buildProjectionPatch(c, target);
  VS.characters[charId] = { ...c, ...payload };
  try {
    await updateDoc(_chrRef(charId), payload);
    showNotif(`Build actif : ${target.name || 'Build'}`, 'success');
  } catch (e) {
    console.error('[vtt] switch build', e);
    showNotif("Impossible de changer de build.", "error");
    return;
  }
  Object.entries(VS.tokens || {}).forEach(([tokenId, entry]) => {
    if (entry?.data?.characterId !== charId) return;
    _patchShape(tokenId);
    if (VS.selected === tokenId) _renderInspectorSoon();
    _refreshRanges(tokenId);
  });
  _renderTraySoon();
}

// Bonus temporaire manuel (Mouvement / CA / Portée) via le système de BUFFS du
// token. Avantages : déjà intégré dans displayMovement/Defense/Range ET la
// logique de jeu (portée d'attaque, déplacement sur le plateau), et les `buffs`
// sont écrivables par le joueur ET le MJ (règle Firestore vttTokens).
// [_MS_BONUS_BUFF → vtt-constants.js (importé en haut)]
// Lit la valeur du buff manuel d'un type donné sur un token.
export function _manualBuffVal(t, key) {
  const cfg = _MS_BONUS_BUFF[key]; if (!cfg) return 0;
  const b = (t?.buffs || []).find(x => x && x.type === cfg.type && x.manual);
  return b ? (parseInt(b.bonus) || 0) : 0;
}
async function _vttTokenBonus(tokenId, key, delta) {
  const t = VS.tokens[tokenId]?.data; if (!t) return;
  if (!_canControlToken(t)) return;
  const cfg = _MS_BONUS_BUFF[key]; if (!cfg) return;
  const d = parseInt(delta) || 0;
  const previous = t.buffs || [];
  const buffs = previous.map(b => ({ ...b }));
  const idx = buffs.findIndex(b => b && b.type === cfg.type && b.manual);
  const cur = idx >= 0 ? (parseInt(buffs[idx].bonus) || 0) : 0;
  const next = Math.max(-50, Math.min(50, cur + d));
  if (idx >= 0) {
    if (next === 0) buffs.splice(idx, 1);
    else buffs[idx].bonus = next;
  } else if (next !== 0) {
    buffs.push({ type: cfg.type, bonus: next, manual: true, icon: cfg.icon, label: 'Bonus du tour', expiresAtRound: null });
  }
  if (VS.tokens[tokenId]) VS.tokens[tokenId].data = { ...t, buffs }; // optimiste
  _renderInspector(VS.tokens[tokenId]?.data || t);
  _patchShape(tokenId);
  await updateDoc(_tokRef(tokenId), { buffs }).catch(error => {
    _vttPatchTokenOptimistically(tokenId, { buffs: previous });
    console.error('[vtt] bonus temporaire non modifié', error);
  });
}
async function _vttTokenResetBonus(tokenId) {
  const t = VS.tokens[tokenId]?.data; if (!t) return;
  if (!_canControlToken(t)) return;
  const previous = t.buffs || [];
  const buffs = previous.filter(b => !(b && b.manual));
  if (VS.tokens[tokenId]) VS.tokens[tokenId].data = { ...t, buffs };
  _renderInspector(VS.tokens[tokenId]?.data || t);
  _patchShape(tokenId);
  await updateDoc(_tokRef(tokenId), { buffs }).catch(error => {
    _vttPatchTokenOptimistically(tokenId, { buffs: previous });
    console.error('[vtt] bonus temporaires non réinitialisés', error);
  });
}


async function _vttMsSetHp(charId, uid, hp) {
  if (!_msCanEditVitals(charId, uid)) return;
  const c = VS.characters[charId]; if (!c) return;
  const controlledToken = resolveCharacterControlToken(charId, VS.tokens, STATE.user?.uid, VS.characters);
  if (!STATE.isAdmin && c.uid !== STATE.user?.uid && !controlledToken) return;
  const max = calcPVMax(c);
  const val = Math.max(0, Math.min(max, Math.round(hp)));
  const previous = Math.max(0, Math.min(max, Number(c.hp) || 0));
  if (val === previous) return;
  const patch = controlledToken
    ? { hp: val, vttControlTokenId: controlledToken.id }
    : { hp: val };

  c.hp = val;
  _patchEntityTokenShapes('characterId', charId);
  if (VS.miniUid === uid && VS.miniCharId === charId) _renderMiniSheet(uid);
  _renderInspectorSoon();

  await updateDoc(_chrRef(charId), patch).catch(error => {
    if ((Number(c.hp) || 0) === val) {
      c.hp = previous;
      _patchEntityTokenShapes('characterId', charId);
      if (VS.miniUid === uid && VS.miniCharId === charId) _renderMiniSheet(uid);
      _renderInspectorSoon();
    }
    console.error('[vtt] PV personnage non modifiés depuis la mini-fiche', error);
    showNotif('Impossible de modifier les PV de ce personnage', 'error');
  });
}

async function _vttMsSetPm(charId, uid, pm) {
  if (!_msCanEditVitals(charId, uid)) return;
  const c = VS.characters[charId]; if (!c) return;
  const controlledToken = resolveCharacterControlToken(charId, VS.tokens, STATE.user?.uid, VS.characters);
  if (!STATE.isAdmin && c.uid !== STATE.user?.uid && !controlledToken) return;
  const max = calcPMMax(c);
  const val = Math.max(0, Math.min(max, Math.round(pm)));
  const previous = _charPmCur(c);
  if (val === previous) return;
  const patch = {
    ..._charPmPatch(val),
    ...(controlledToken ? { vttControlTokenId: controlledToken.id } : {}),
  };

  Object.assign(c, _charPmPatch(val));
  _patchEntityTokenShapes('characterId', charId);
  if (VS.miniUid === uid && VS.miniCharId === charId) _renderMiniSheet(uid);
  _renderInspectorSoon();

  await updateDoc(_chrRef(charId), patch).catch(error => {
    if (_charPmCur(c) === val) {
      Object.assign(c, _charPmPatch(previous));
      _patchEntityTokenShapes('characterId', charId);
      if (VS.miniUid === uid && VS.miniCharId === charId) _renderMiniSheet(uid);
      _renderInspectorSoon();
    }
    console.error('[vtt] PM personnage non modifiés depuis la mini-fiche', error);
    showNotif('Impossible de modifier les PM de ce personnage', 'error');
  });
}

// Ajuste la réserve de Garde d'un personnage depuis la mini-fiche (bornée à
// [0, gardeMax]). Mêmes garde-fous que les PV/PM. No-op si la mécanique est inactive.
async function _vttMsSetGarde(charId, uid, garde) {
  if (!_msCanEditVitals(charId, uid)) return;
  const c = VS.characters[charId]; if (!c) return;
  const controlledToken = resolveCharacterControlToken(charId, VS.tokens, STATE.user?.uid, VS.characters);
  if (!STATE.isAdmin && c.uid !== STATE.user?.uid && !controlledToken) return;
  const max = calcGardeMax(c);
  if (max <= 0) return;
  const val = Math.max(0, Math.min(max, Math.round(garde)));
  const previous = Math.max(0, Math.min(max, parseInt(c.garde, 10) || 0));
  if (val === previous) return;
  const patch = { garde: val, ...(controlledToken ? { vttControlTokenId: controlledToken.id } : {}) };

  // Même ressenti que les PV/PM : le pupitre et le token réagissent avant le
  // retour Firestore. Les clics rapides ne sont donc plus bloqués par le réseau.
  c.garde = val;
  _patchEntityTokenShapes('characterId', charId);
  if (VS.miniUid === uid && VS.miniCharId === charId) _renderMiniSheet(uid);
  _renderInspectorSoon();

  await updateDoc(_chrRef(charId), patch).catch(error => {
    // Une écriture plus récente peut déjà avoir avancé la valeur : ne jamais
    // l'écraser lors du rollback d'un ancien clic.
    if ((parseInt(c.garde, 10) || 0) === val) {
      c.garde = previous;
      _patchEntityTokenShapes('characterId', charId);
      if (VS.miniUid === uid && VS.miniCharId === charId) _renderMiniSheet(uid);
      _renderInspectorSoon();
    }
    console.error('[vtt] Garde personnage non modifiée depuis la mini-fiche', error);
    showNotif('Impossible de modifier la Garde de ce personnage', 'error');
  });
}
function _vttEditToken(id) { return _openStatsModal(VS.tokens[id]?.data??null); }

// ═══════════════════════════════════════════════════════════════════
// DÉLÉGATION DE CONTRÔLE — autoriser d'autres joueurs sur son token
// ═══════════════════════════════════════════════════════════════════
const _delegationSyncAttempts = new Map();
let _delegationTimer;
function _scheduleDelegationSync() {
  // Les confirmations des fiches et des pions d'un même lot arrivent
  // séparément : attendre les deux sans réécrire leurs anciens droits.
  _delegationTimer ??= setTimeout(_syncOwnedCharacterDelegations, 125);
}

function _delegatesForCharacterToken(t) {
  const character = t?.characterId ? VS.characters[t.characterId] : null;
  return getCharacterDelegates(Array.isArray(character?.controlDelegates) ? character : t);
}

// Migration idempotente des délégations historiques, autrefois stockées sur un
// seul token. La fiche devient la source canonique et tous ses tokens suivent.
function _syncOwnedCharacterDelegations() {
  _delegationTimer = null;
  const uid = STATE.user?.uid;
  if (!_hasLinkedRoster() || !uid) return;
  const groups = new Map();
  for (const {data:t} of Object.values(VS.tokens)) {
    const character = VS.characters[t?.characterId];
    if (!character || (!STATE.isAdmin && character.uid !== uid)) continue;
    if (t.ownerId && character.uid && t.ownerId !== character.uid) continue;
    if (!groups.has(character)) groups.set(character, []);
    groups.get(character).push(t);
  }
  for (const [character, linked] of groups) {
    // Après la migration, ne jamais réinjecter un délégué retiré de la fiche
    // depuis un pion de réserve ou un instantané plus ancien.
    const canonical = Array.isArray(character.controlDelegates);
    if (STATE.isAdmin && !_playerReserve?.ready && !canonical) continue;
    const merged = (canonical ? getCharacterDelegates(character)
      : [...new Set(linked.flatMap(t => getCharacterDelegates(t)))]).sort();
    const needsCharacter = !canonical && merged.length > 0;
    const tokensToFix = linked.filter(t => (STATE.isAdmin || t.ownerId === uid)
      && JSON.stringify(getCharacterDelegates(t).sort()) !== JSON.stringify(merged));
    if (!needsCharacter && !tokensToFix.length) continue;
    const signature = JSON.stringify([merged, needsCharacter, tokensToFix.map(t => t.id).sort()]);
    if (_delegationSyncAttempts.get(character.id)?.signature === signature) continue;
    const attempt = { signature };
    _delegationSyncAttempts.set(character.id, attempt);
    const batch = writeBatch(db);
    if (needsCharacter) batch.update(_chrRef(character.id), { controlDelegates: merged });
    tokensToFix.forEach(t => batch.update(_tokRef(t.id), { controlDelegates: merged }));
    batch.commit().then(() => {
      // Ne bloquer que le travail en cours. Un retrait puis un nouvel
      // octroi au même joueur ont de nouveau la signature du premier octroi.
      if (_delegationSyncAttempts.get(character.id) === attempt) _delegationSyncAttempts.delete(character.id);
    }).catch(error => {
      // Ne pas boucler sur un refus d'écriture à chaque déplacement.
      console.warn('[VTT] migration délégation personnage', character.id, error);
    });
  }
}

// Construit un descripteur enrichi d'un membre {uid, pseudo, charName, photo, aura, isAdmin, isGhost}
// isGhost = compte présent dans adventure.players mais sans aucun personnage rattaché
//           ET qui n'est pas admin → résidu de base de données, à ne pas proposer.
function _vttMemberInfo(uid) {
  const adv = STATE.adventure || {};
  const ch = Object.values(VS.characters || {}).find(c => c?.uid === uid);
  const isAdmin = (adv.admins || []).includes(uid);
  return {
    uid,
    pseudo:   ch?.ownerPseudo || (uid ? uid.slice(0, 6) + '…' : '?'),
    charName: ch?.nom || '',
    photo:    ch?.photo || '',
    aura:     ch?.aura  || 'blue',
    isAdmin,
    // Ghost = pas de perso rattaché ET pas admin → résidu de BDD
    isGhost: !ch && !isAdmin,
  };
}

function _vttRenderDelegateModalBody(tokenId, search = '') {
  const t = VS.tokens[tokenId]?.data; if (!t) return '';
  const uid = STATE.user?.uid;
  const adv = STATE.adventure || {};
  const dels = new Set(_delegatesForCharacterToken(t));
  // Liste membres = players + admins, sauf soi-même + propriétaire
  const memberUidsRaw = [...new Set([...(adv.players || []), ...(adv.admins || [])])]
    .filter(u => u && u !== uid && u !== t.ownerId);
  const allMembers = memberUidsRaw.map(_vttMemberInfo);
  // ── Filtrage des comptes fantômes (résidus de BDD) ──
  // Les ghosts ne s'affichent jamais dans la liste : ils sont remplacés par
  // un bandeau de nettoyage visible uniquement pour le MJ.
  const ghosts = allMembers.filter(m => m.isGhost);
  const members = allMembers.filter(m => !m.isGhost);

  // Filtre par recherche (pseudo OU nom personnage)
  const q = _norm(search || '');
  const filtered = q
    ? members.filter(m => _searchIncludes(m.pseudo || '', search)
                       || _searchIncludes(m.charName || '', search))
    : members;

  // Trie : délégués actifs en premier, puis alphabétique
  filtered.sort((a, b) => {
    const ad = dels.has(a.uid) ? 0 : 1;
    const bd = dels.has(b.uid) ? 0 : 1;
    if (ad !== bd) return ad - bd;
    return (a.pseudo || '').localeCompare(b.pseudo || '', 'fr');
  });

  const activeCount = dels.size;

  if (members.length === 0) {
    return `<div class="vtt-deleg-empty-state">
      <div class="vtt-deleg-empty-ico">👥</div>
      <div><b>Aucun autre joueur dans l'aventure</b></div>
      <div class="vtt-deleg-empty-hint">Invite d'autres joueurs depuis le menu d'aventure pour pouvoir leur déléguer ce personnage.</div>
    </div>`;
  }

  const rows = filtered.length ? filtered.map(m => {
    const active = dels.has(m.uid);
    const initials = (m.pseudo || '?')[0].toUpperCase();
    const portraitHtml = m.photo
      ? `<img src="${_esc(m.photo)}" alt="">`
      : `<span class="vtt-deleg-portrait-initial">${_esc(initials)}</span>`;
    return `<div class="vtt-deleg-row ${active?'is-on':''}" data-uid="${m.uid}"
        data-action="_vttToggleTokenDelegate" role="button" data-token-id="${tokenId}" data-uid2="${m.uid}">
      <div class="vtt-deleg-portrait" data-aura="${_esc(m.aura)}">${portraitHtml}</div>
      <div class="vtt-deleg-body">
        <div class="vtt-deleg-pseudo">
          ${_esc(m.pseudo)}
          ${m.isAdmin ? '<span class="vtt-deleg-badge admin" title="Maître du jeu">MJ</span>' : ''}
        </div>
        ${m.charName ? `<div class="vtt-deleg-char">Joue&nbsp;: ${_esc(m.charName)}</div>` : '<div class="vtt-deleg-char vtt-deleg-char-empty">Aucun perso lié</div>'}
      </div>
      <div class="vtt-deleg-switch ${active?'on':''}" aria-label="${active?'Autorisé':'Bloqué'}">
        <span class="vtt-deleg-switch-thumb"></span>
      </div>
    </div>`;
  }).join('') : `<div class="vtt-deleg-noresult">
    <span>🔎</span><div>Aucun joueur ne correspond à « ${_esc(search)} »</div>
  </div>`;

  return `<div class="vtt-deleg-intro">
      Toggle chaque joueur pour autoriser / retirer le contrôle. <b>Tu restes propriétaire</b> et peux révoquer à tout moment.
    </div>
    <div class="vtt-deleg-summary">
      <span class="vtt-deleg-summary-ico">🤝</span>
      <span><b>${activeCount}</b> joueur${activeCount>1?'s':''} autorisé${activeCount>1?'s':''}
        ${activeCount === 0 ? `· vous seul contrôlez ce ${t.characterId ? 'personnage' : 'token'}` : ''}</span>
    </div>
    <div class="vtt-deleg-search-wrap">
      <span class="vtt-deleg-search-ico">🔍</span>
      <input type="text" id="vtt-deleg-search" class="vtt-deleg-search"
        placeholder="Rechercher un joueur ou un personnage…"
        value="${_esc(search)}"
        data-input="_vttFilterDelegates" data-token-id="${tokenId}">
    </div>
    <div class="vtt-deleg-list">${rows}</div>
    ${(STATE.isAdmin && ghosts.length) ? `
      <div class="vtt-deleg-ghosts">
        <span class="vtt-deleg-ghosts-ico">🧹</span>
        <div class="vtt-deleg-ghosts-body">
          <b>${ghosts.length} compte${ghosts.length>1?'s':''} orphelin${ghosts.length>1?'s':''}</b>
          <span>résidus de base de données — masqués de la liste.</span>
        </div>
        <button type="button" class="btn btn-outline btn-sm"
          data-action="_vttCleanGhostMembers" title="Retirer ces UIDs de l'aventure">Nettoyer</button>
      </div>` : ''}
    <button type="button" class="btn btn-outline btn-sm vtt-deleg-close" data-action="_vttDelegClose">Fermer</button>`;
}

function _vttOpenTokenDelegatesModal(tokenId) {
  const t = VS.tokens[tokenId]?.data; if (!t) return;
  const uid = STATE.user?.uid;
  const ownerUid = t.ownerId || (t.characterId ? VS.characters[t.characterId]?.uid : null);
  const isOwner = uid && ownerUid === uid;
  if (!isOwner && !STATE.isAdmin) {
    showNotif('Seul le propriétaire du token peut gérer les délégations.', 'error');
    return;
  }
  const tgtName = (typeof _live === 'function' ? _live(t).displayName : t.name) || t.name || 'Token';
  _vttDelegSearch = '';
  openModal(`🤝 Déléguer ${t.characterId ? 'le personnage' : 'le contrôle'} — ${_esc(tgtName)}`,
    `<div id="vtt-deleg-modal" class="vtt-deleg-modal">${_vttRenderDelegateModalBody(tokenId, '')}</div>`);
}

function _vttFilterDelegates(tokenId, value) {
  _vttDelegSearch = value || '';
  const host = document.getElementById('vtt-deleg-modal');
  if (!host) return;
  host.innerHTML = _vttRenderDelegateModalBody(tokenId, _vttDelegSearch);
  // Restaure focus + caret dans la search box
  requestAnimationFrame(() => {
    const el = document.getElementById('vtt-deleg-search');
    if (el) {
      el.focus();
      try { el.setSelectionRange(el.value.length, el.value.length); } catch { /* input sans sélection (type number…) */ }
    }
  });
}

async function _vttToggleTokenDelegate(tokenId, targetUid) {
  const t = VS.tokens[tokenId]?.data; if (!t || !targetUid) return;
  const uid = STATE.user?.uid;
  const ownerUid = t.ownerId || (t.characterId ? VS.characters[t.characterId]?.uid : null);
  const isOwner = uid && ownerUid === uid;
  if (!isOwner && !STATE.isAdmin) return;
  const cur = _delegatesForCharacterToken(t);
  const wasOn = cur.includes(targetUid);
  const next = wasOn ? cur.filter(u => u !== targetUid) : [...cur, targetUid];
  let rollback = null;
  try {
    const linkedTokens = (t.characterId
      ? Object.values(VS.tokens).map(e => e?.data).filter(token => token?.characterId === t.characterId)
      : [t]).filter(token => STATE.isAdmin
        || (token.ownerId || (token.characterId ? VS.characters[token.characterId]?.uid : null)) === uid);
    const batch = writeBatch(db);
    rollback = {
      tokens: new Map(linkedTokens.map(token => [token, token.controlDelegates])),
      character: t.characterId ? VS.characters[t.characterId] : null,
      characterDelegates: t.characterId ? VS.characters[t.characterId]?.controlDelegates : undefined,
    };
    linkedTokens.forEach(token => batch.update(_tokRef(token.id), { controlDelegates: next }));
    if (t.characterId && VS.characters[t.characterId]) {
      batch.update(_chrRef(t.characterId), { controlDelegates: next });
    }
    // Mettre le cache à jour AVANT le commit empêche les snapshots locaux du
    // batch de croiser un ancien token avec la nouvelle fiche et de ressusciter
    // involontairement une délégation que le propriétaire vient de retirer.
    linkedTokens.forEach(token => { token.controlDelegates = next; });
    if (t.characterId && VS.characters[t.characterId]) VS.characters[t.characterId].controlDelegates = next;
    _renderInspectorSoon();
    await batch.commit();
    const host = document.getElementById('vtt-deleg-modal');
    if (host) host.innerHTML = _vttRenderDelegateModalBody(tokenId, _vttDelegSearch || '');
    const name = _resolveUidName(targetUid);
    showNotif(wasOn ? `Contrôle retiré à ${name}` : `${name} peut maintenant contrôler ce personnage`,
      wasOn ? 'info' : 'success');
  } catch (err) {
    rollback?.tokens.forEach((delegates, token) => { token.controlDelegates = delegates; });
    if (rollback?.character) rollback.character.controlDelegates = rollback.characterDelegates;
    _renderInspectorSoon();
    console.error('[VTT] toggle delegate', err);
    showNotif(`Erreur : ${err?.message || err}`, 'error');
  }
}

// Suppression rapide depuis le chip de l'inspector — alias vers le toggle
async function _vttRemoveTokenDelegate(tokenId, uid) {
  await _vttToggleTokenDelegate(tokenId, uid);
}

// Nettoie les UIDs orphelins (sans perso lié + non admin) du doc d'aventure.
// Réservé MJ — agit sur adventure.players + accessList.
async function _vttCleanGhostMembers() {
  if (!STATE.isAdmin) return;
  const adv = STATE.adventure; if (!adv?.id) return;
  // Recalcule la liste des ghosts à l'instant T
  const ghosts = [...new Set([...(adv.players || []), ...(adv.admins || [])])]
    .filter(u => u && u !== STATE.user?.uid)
    .map(_vttMemberInfo)
    .filter(m => m.isGhost)
    .map(m => m.uid);
  if (!ghosts.length) { showNotif('Aucun compte orphelin à nettoyer', 'info'); return; }

  const players    = (adv.players    || []).filter(u => !ghosts.includes(u));
  const accessList = (adv.accessList || []).filter(u => !ghosts.includes(u));
  const admins     = (adv.admins     || []).filter(u => !ghosts.includes(u));

  try {
    await updateDoc(doc(db, 'adventures', adv.id), { players, accessList, admins });
    // Synchro de l'état local pour rafraîchir la modal
    STATE.adventure = { ...adv, players, accessList, admins };
    showNotif(`🧹 ${ghosts.length} compte${ghosts.length>1?'s':''} orphelin${ghosts.length>1?'s':''} retiré${ghosts.length>1?'s':''} de l'aventure`, 'success');
    // Re-render la modal (le body si elle est encore ouverte)
    const host = document.getElementById('vtt-deleg-modal');
    if (host) {
      // Récupère le tokenId courant depuis le data-attribute de l'inspector ou ré-extrait
      const sel = document.querySelector('[data-vtt-fn="_vttOpenTokenDelegatesModal"]');
      const tokenId = sel?.dataset?.vttArgs;
      if (tokenId) host.innerHTML = _vttRenderDelegateModalBody(tokenId, _vttDelegSearch || '');
    }
  } catch (err) {
    console.error('[VTT] clean ghosts', err);
    showNotif(`Erreur : ${err?.message || err}`, 'error');
  }
}

/** Réinitialise le déplacement et les actions d'un token (MJ, tour individuel). */
// [Combat: reset tour + flags (_vttResetTurn/_vttToggleTurnFlag) → vtt-combat-turns.js]

async function _vttAddImageUrl() {
  let url=(await promptModal('Colle l\'URL d\'une image (ex. carte hébergée dans un dossier GitHub) :', { title: '🔗 Carte par URL', placeholder: 'https://…github.io/le-grand-jdr/images/maps/…', required: true }))?.trim(); if (!url||!VS.activePage) return;
  url = normalizeImageUrl(url);   // tolère github.com/.../tree/... (page web) + encode les espaces du nom
  const imgs=[...(VS.activePage.backgroundImages??[]),{id:Date.now().toString(),url,x:0,y:0,w:VS.activePage.cols,h:VS.activePage.rows}];
  try {
    await updateDoc(_pgRef(VS.activePage.id),{backgroundImages:imgs});
    // Sauver dans la bibliothèque pour réutilisation (même flux que l'upload).
    const entry = { id: crypto.randomUUID(), url, name: (url.split('/').pop()||'Carte').split('?')[0], folderId: _libFolder || null };
    VS.mapLib.images = [...(VS.mapLib.images||[]), entry];
    _saveMapLib().catch(()=>{});
    showNotif('Carte ajoutée par URL !', 'success');
  } catch (e) { console.error('[vtt] ajout image fond', e); showNotif("Échec de l'ajout de l'image de fond", 'error'); }
}
function _vttUploadClick() { return document.getElementById('vtt-img-input')?.click(); }
function _vttLibImportMenu(event) {
  event?.preventDefault?.();
  event?.stopPropagation?.();
  const anchor = event?.currentTarget || event?.target?.closest?.('.vtt-lib-import');
  const rect = anchor?.getBoundingClientRect?.();
  const items = [
    ...(CLOUDINARY_ENABLED ? [{ label:'⬆ Importer une image', action:'_vttUploadClick' }] : []),
    { label:'🔗 Ajouter par URL', action:'_vttAddImageUrl' },
    { label:'📥 Importer un dossier GitHub', action:'_vttLibImportGithub' },
    '---',
    { label:'📁 Nouveau dossier', action:'_vttLibNewFolder' },
    { label:'🧹 Nettoyer les doublons', action:'_vttLibCleanDuplicates' },
    ...(CLOUDINARY_ENABLED ? [{ label:'🔑 Configurer l’hébergement', action:'_vttSetImgbbKey' }] : []),
  ];
  _showCtxMenu(event?.clientX || rect?.left || 0, event?.clientY || rect?.bottom || 0, items);
}

// [Combat: démarrer/terminer + round suivant (_vttToggleCombat/_vttNextRound) → vtt-combat-turns.js]

// ── Modal stats combat (override des stats auto) ────────────────────
function _openStatsModal(t) {
  if (!t) return;
  const ld=_live(t);
  openModal('⚙️ Stats de combat', `
    <div class="vtt-form">
      <div class="vtt-form-row">
        <div class="form-group"><label>🏃 Mouvement</label><input id="vsf-mv"    type="number" value="${t.movement??''}"  placeholder="${ld.displayMovement??6} (auto)"></div>
        <div class="form-group"><label>🎯 Portée</label>   <input id="vsf-range" type="number" value="${t.range??1}"       min="0"></div>
      </div>
      <div class="vtt-form-row">
        <div class="form-group"><label>⚔️ Attaque</label>  <input id="vsf-atk"   type="number" value="${t.attack??''}"    placeholder="${ld.displayAttack??5} (auto)"></div>
        <div class="form-group"><label>🛡 CA/Défense</label><input id="vsf-def"  type="number" value="${t.defense??''}"   placeholder="${ld.displayDefense??0} (auto)"></div>
      </div>
      <div class="form-group"><label>📐 Taille token (cases L × H)</label>
        <div style="display:flex;gap:.5rem;align-items:center">
          <select id="vsf-tokenW" class="input-field" style="flex:1">
            <option value=""${t.tokenW==null?' selected':''}>Auto (${ld.displayTokenW||1})</option>
            ${[1,2,3,4,5].map(n => `<option value="${n}"${t.tokenW===n?' selected':''}>${n}</option>`).join('')}
          </select>
          <span style="color:var(--text-dim)">×</span>
          <select id="vsf-tokenH" class="input-field" style="flex:1">
            <option value=""${t.tokenH==null?' selected':''}>Auto (${ld.displayTokenH||1})</option>
            ${[1,2,3,4,5].map(n => `<option value="${n}"${t.tokenH===n?' selected':''}>${n}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="form-group"><label>URL image (optionnel)</label>
        <input id="vsf-img" type="text" value="${t.imageUrl??''}" placeholder="Remplace la photo du perso">
      </div>
      <label class="vtt-check-label"><input id="vsf-visible" type="checkbox" ${t.visible?'checked':''}> Visible par les joueurs</label>
      <small style="color:var(--text-dim);font-size:.7rem;margin-top:.25rem">
        Laisser vide pour utiliser les stats calculées depuis la fiche de personnage.
      </small>
      <div style="display:flex;gap:.5rem;justify-content:flex-end;margin-top:1rem">
        <button type="button" class="btn-secondary" data-action="close-modal">Annuler</button>
        <button type="button" class="btn-primary" data-vtt-fn="_vttSaveStats" data-vtt-args="${t.id}">💾 Enregistrer</button>
      </div>
    </div>`);
}
// ── Figurants improvisés (sans quitter la carte) ───────────────────
const _IMPROVISED_NAMES = ['Aldren','Bérénice','Célian','Doria','Esmé','Faolan','Garen','Héloïse','Isarn','Juna','Kaël','Liora','Maëlan','Neria','Orso','Perrine','Quentin','Rhéa','Silas','Tessa'];
function _vttImproviser() {
  if (!STATE.isAdmin) return;
  _openDistribution();
  const card = document.getElementById('vtt-improv-card'); if (!card) return;
  const launch = document.getElementById('vtt-improv-launch');
  const opening = card.hidden;
  card.hidden = !opening;
  if (launch) launch.hidden = opening;
  _vttPlacementView('reserve');
  if (!opening) return;
  const defaultName = _IMPROVISED_NAMES[Math.floor(Math.random()*_IMPROVISED_NAMES.length)];
  const userIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3.5 18c.6-3.2 2.4-5 5.5-5s4.9 1.8 5.5 5M18 8v6M15 11h6"/></svg>';
  const diceIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1"/><circle cx="15" cy="15" r="1"/><circle cx="15" cy="9" r="1"/><circle cx="9" cy="15" r="1"/></svg>';
  const targetIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>';
  const eyeIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12s3-5 9-5 9 5 9 5-3 5-9 5-9-5-9-5Z"/><circle cx="12" cy="12" r="2"/></svg>';
  const eyeOffIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4l16 16M10 7.2A10 10 0 0 1 12 7c6 0 9 5 9 5a14 14 0 0 1-2.1 2.6M14.4 14.4A3.4 3.4 0 0 1 9.6 9.6M6.2 9.1A14 14 0 0 0 3 12s3 5 9 5c1 0 1.8-.1 2.6-.4"/></svg>';
  card.innerHTML = `<header class="vtt-improv-head"><span>${userIcon}</span><h3>Improviser un PNJ</h3><button type="button" data-vtt-fn="_vttImproviser" aria-label="Fermer">×</button></header>
    <div class="vtt-improv-identity"><span class="vtt-improv-avatar" id="vtt-improv-avatar">${_esc(defaultName.charAt(0))}</span><div>
      <label class="vtt-improv-field"><input id="vtt-improv-name" value="${_esc(defaultName)}" aria-label="Nom du figurant" placeholder="Nom" autocomplete="off" spellcheck="false" data-vtt-fn="_vttImprovisedIdentity" data-vtt-on="input" data-vtt-args="$value"><button type="button" data-vtt-fn="_vttImprovisedRandomName" title="Nom au hasard">${diceIcon}</button></label>
      <label class="vtt-improv-field"><input id="vtt-improv-role" aria-label="Rôle ou apparence" placeholder="Rôle ou apparence" autocomplete="off"></label>
    </div></div>
    <div class="vtt-improv-roles">${['Garde','Marchand','Serviteur','Habitant','Éclaireur'].map(role => `<button type="button" data-vtt-fn="_vttImprovisedRole" data-vtt-args="${role}">${role}</button>`).join('')}</div>
    <div class="vtt-improv-option"><label>Camp</label><div class="vtt-improv-segment"><button type="button" class="active is-npc" data-vtt-fn="_vttImprovisedCamp" data-vtt-args="npc">PNJ</button><button type="button" class="is-enemy" data-vtt-fn="_vttImprovisedCamp" data-vtt-args="enemy">Ennemi</button></div><input id="vtt-improv-camp" type="hidden" value="npc"></div>
    <div class="vtt-improv-option vtt-improv-template" hidden><label>Gabarit</label><div class="vtt-improv-segment"><button type="button" data-vtt-fn="_vttImprovisedTier" data-vtt-args="minion">Sbire <small>7 PV</small></button><button type="button" class="active" data-vtt-fn="_vttImprovisedTier" data-vtt-args="standard">Standard <small>15 PV</small></button><button type="button" data-vtt-fn="_vttImprovisedTier" data-vtt-args="tough">Coriace <small>30 PV</small></button></div><input id="vtt-improv-template" type="hidden" value="standard"></div>
    <div class="vtt-improv-option"><label>Nombre</label><div class="vtt-improv-step"><button type="button" data-vtt-fn="_vttImprovisedCount" data-vtt-args="-1" aria-label="Retirer un figurant">−</button><input id="vtt-improv-count" type="number" min="1" max="12" value="1" aria-label="Nombre de figurants"><button type="button" data-vtt-fn="_vttImprovisedCount" data-vtt-args="1" aria-label="Ajouter un figurant">+</button></div><span></span><div class="vtt-improv-visibility"><button type="button" class="active" data-vtt-fn="_vttImprovisedVisibility" data-vtt-args="visible" aria-label="Visible des joueurs" title="Visible des joueurs">${eyeIcon}</button><button type="button" data-vtt-fn="_vttImprovisedVisibility" data-vtt-args="hidden" title="Caché aux joueurs">${eyeOffIcon}Caché</button></div><input id="vtt-improv-visible" type="checkbox" checked hidden></div>
    <div class="vtt-improv-actions"><button type="button" class="vtt-improv-place" data-vtt-fn="_vttAimImprovised">${targetIcon}Poser sur la carte</button><button type="button" data-vtt-fn="_vttConfirmImprovised">Au centre</button></div>`;
  card.querySelector('input')?.focus();
}
function _vttCloseImproviser() {
  const card = document.getElementById('vtt-improv-card');
  const launch = document.getElementById('vtt-improv-launch');
  if (card) card.hidden = true;
  if (launch) launch.hidden = false;
}
function _vttImprovisedRandomName() {
  const input = document.getElementById('vtt-improv-name');
  if (!input) return;
  input.value = _IMPROVISED_NAMES[Math.floor(Math.random()*_IMPROVISED_NAMES.length)];
  _vttImprovisedIdentity(input.value);
}
function _vttImprovisedIdentity(value = '') {
  const avatar = document.getElementById('vtt-improv-avatar');
  if (avatar) avatar.textContent = String(value || '?').trim().charAt(0).toUpperCase() || '?';
}
function _vttImprovisedRole(role) {
  const input = document.getElementById('vtt-improv-role'); if (!input) return;
  input.value = input.value === role ? '' : (role || '');
  document.querySelectorAll('#vtt-improv-card .vtt-improv-roles button').forEach(button => button.classList.toggle('active', button.dataset.vttArgs === input.value));
  input.focus();
}
function _vttImprovisedCamp(camp = 'npc') {
  const template = document.querySelector('#vtt-improv-card .vtt-improv-template');
  if (template) template.hidden = camp !== 'enemy';
  const input = document.getElementById('vtt-improv-camp'); if (input) input.value = camp;
  document.querySelectorAll('#vtt-improv-card [data-vtt-fn="_vttImprovisedCamp"]').forEach(button => button.classList.toggle('active', button.dataset.vttArgs === camp));
  document.getElementById('vtt-improv-avatar')?.classList.toggle('is-enemy', camp === 'enemy');
}
function _vttImprovisedTier(tier = 'standard') {
  const input = document.getElementById('vtt-improv-template'); if (input) input.value = tier;
  document.querySelectorAll('#vtt-improv-card .vtt-improv-template button').forEach(button => button.classList.toggle('active', button.dataset.vttArgs === tier));
}
function _vttImprovisedCount(delta = '0') {
  const input = document.getElementById('vtt-improv-count');
  if (!input) return;
  input.value = String(Math.max(1, Math.min(12, (Number(input.value) || 1) + Number(delta || 0))));
}
function _vttImprovisedVisibility(mode = 'visible') {
  const input = document.getElementById('vtt-improv-visible'); if (input) input.checked = mode !== 'hidden';
  document.querySelectorAll('#vtt-improv-card .vtt-improv-visibility button').forEach(button => button.classList.toggle('active', button.dataset.vttArgs === mode));
}
function _vttImprovisedDraft() {
  const name = (document.getElementById('vtt-improv-name')?.value || '').trim() || 'Figurant';
  const role = (document.getElementById('vtt-improv-role')?.value || '').trim();
  const type = document.getElementById('vtt-improv-camp')?.value === 'enemy' ? 'enemy' : 'npc';
  const template = document.getElementById('vtt-improv-template')?.value || 'standard';
  return {
    name,
    role,
    type,
    stats:{ minion:[7,11], standard:[15,13], tough:[30,15] }[template] || [15,13],
    count:Math.max(1, Math.min(12, Math.trunc(document.getElementById('vtt-improv-count')?.value) || 1)),
    visible:!!document.getElementById('vtt-improv-visible')?.checked,
  };
}
function _vttAimImprovised() {
  if (!STATE.isAdmin || !VS.activePage) return showNotif('Ouvre une scène avant de placer un figurant.', 'error');
  const draft = _vttImprovisedDraft();
  _startRegiePlacement({ kind:'improvised', ...draft, index:0, label:draft.name });
}
function _improvisedToken(placement, pageId, cell, index) {
  return {
    name:placement.count > 1 ? `${placement.name} ${index + 1}` : placement.name,
    role:placement.role,
    improvised:true,
    type:placement.type,
    characterId:null, npcId:null, beastId:null, ownerId:null,
    pageId, ...cell,
    visible:placement.visible,
    hp:placement.stats[0], hpMax:placement.stats[0], defense:placement.stats[1],
    attackDice:placement.type === 'enemy' ? '1d6' : null,
    movement:4, range:1, imageUrl:null,
    movedThisTurn:false, attackedThisTurn:false, bonusActionThisTurn:false, reactionThisTurn:false,
    createdAt:serverTimestamp(),
  };
}

async function _vttConfirmImprovised() {
  const pageId = VS.activePage?.id;
  if (!STATE.isAdmin || !pageId) return showNotif('Ouvre une scène avant de placer un figurant.', 'error');
  const input = document.getElementById('vtt-improv-name');
  if (!input || input.dataset.placing) return;
  const draft = _vttImprovisedDraft();
  const cells = _vttPlacementCells(Array.from({ length:draft.count }, () => ({})));
  if (!cells.length) return;
  if (_regiePlacement) _vttCancelRegiePlacement();
  const batch = writeBatch(db);
  cells.forEach((cell, index) => {
    batch.set(doc(_toksCol()), _improvisedToken(draft, pageId, cell, index));
  });
  input.dataset.placing = '1';
  const actions = document.querySelectorAll('.vtt-improv-actions button');
  actions.forEach(button => { button.disabled = true; });
  try {
    await batch.commit();
    if (!input.isConnected || pageId !== VS.activePage?.id) return;
    _vttCloseImproviser();
    showNotif(`${plural(draft.count, 'figurant')} placé${draft.count > 1 ? 's' : ''}.`, 'success');
  } catch (error) {
    console.error('[vtt] improvisation', error);
    showNotif('Impossible de placer le figurant.', 'error');
  } finally {
    delete input.dataset.placing;
    actions.forEach(button => { button.disabled = false; });
  }
}

async function _vttPromoteImprovised(tokenId, destination = '') {
  if (!STATE.isAdmin) return;
  const token = VS.tokens?.[tokenId]?.data;
  if (!token?.improvised) return;
  const name = String(token.name || 'Figurant').trim() || 'Figurant';
  const role = String(token.role || '').trim();
  try {
    if (destination === 'npc') {
      const { _npcBasePayload } = await import('../npcs.js');
      const npcId = await addToCol('npcs', _npcBasePayload({ nom:name, role }));
      await updateDoc(_tokRef(tokenId), {
        npcId,
        beastId:null,
        type:'npc',
        improvised:false,
      });
      showNotif(`« ${name} » est maintenant un PNJ.`, 'success');
      return;
    }
    if (destination === 'bestiary') {
      const beastId = await addToCol('bestiary', {
        nom:name,
        emoji:'?',
        rang:'classique',
        type:role,
        environnement:'',
        niveau:0,
        dangerositeXp:0,
        pvMax:Math.max(1, Number(token.hpMax ?? token.hp) || 15),
        pmMax:0,
        ca:Number(token.defense) || 13,
        vitesse:Number(token.movement) || 4,
        initiative:0,
        force:0, dexterite:0, constitution:0, intelligence:0, sagesse:0, charisme:0,
        tokenW:Math.max(1, Number(token.tokenW) || 1),
        tokenH:Math.max(1, Number(token.tokenH) || 1),
        imageUrl:token.imageUrl || '',
        description:role,
        resistances:[], immunites:[], absorptions:[], faiblesses:[],
        armesNaturelles:[], actions:[], traits:[], butins:[],
      });
      await updateDoc(_tokRef(tokenId), {
        beastId,
        npcId:null,
        type:'enemy',
        improvised:false,
      });
      showNotif(`« ${name} » a été ajouté au Bestiaire.`, 'success');
    }
  } catch (error) {
    console.error('[vtt] promotion figurant', error);
    showNotif("Impossible de conserver ce figurant.", 'error');
  }
}

// ── Création d'ennemis personnalisés ────────────────────────────────
// Ancienne action « Créer un ennemi » : ouvre désormais l'improvisation.
function _vttCreateEnemy() {
  return _vttImproviser();
}

// Créer une nouvelle instance indépendante d'un ennemi (PV séparés)
async function _vttDuplicateToken(tokenId) {
  const t=VS.tokens[tokenId]?.data; if (!t) return;
  const baseName=t.name.replace(/ \d+$/, '');
  const sameGroup=Object.values(VS.tokens).filter(e=>
    t.beastId ? e.data.beastId===t.beastId
              : (e.data.name||'').replace(/ \d+$/,'')===baseName
  );
  const usedNums=new Set(sameGroup.map(e=>{const m=(e.data.name||'').match(/\s(\d+)$/);return m?parseInt(m[1]):1;}));
  let num=1; while(usedNums.has(num))num++;
  const { id:_tid, createdAt:_ca, ...base } = t;
  const ref=doc(_toksCol());
  await setDoc(ref, {
    ...base,
    name: num===1 ? baseName : `${baseName} ${num}`,
    hp: null,   // PV frais depuis le template bestiaire
    pageId: VS.activePage?.id||null,
    col: VS.activePage ? Math.min(VS.activePage.cols-1,(t.col||0)+sameGroup.length) : 0,
    row: t.row||0,
    visible: true,
    movedThisTurn: false, attackedThisTurn: false, bonusActionThisTurn: false, reactionThisTurn: false,
    createdAt: serverTimestamp(),
  }).catch(()=>showNotif('Erreur duplication','error'));
  showNotif(`👹 ${baseName} ${num} créé !`,'success');
}

// Placer une instance depuis le bestiaire (crée + place sur la page active)
async function _vttPlaceFromBestiary(beastId, cell = null, visible = true) {
  if (!STATE.isAdmin) return;
  if (!VS.activePage) return showNotif('Aucune page active — ouvre une page d\'abord','error');
  const b=VS.bestiary[beastId]; if (!b) return;
  // Dans la Distribution, un clic active un tampon persistant : chaque clic
  // sur la carte crée une nouvelle instance. Le drag & drop fournit déjà
  // une cellule et conserve donc son placement ponctuel historique.
  if (!cell) { _vttArmBestiaryPlacement(beastId); return; }
  // Purger les tokens fantômes (anciens auto-créés, non placés, non modifiés)
  const ghosts=Object.values(VS.tokens).filter(e=>e.data.beastId===beastId&&!e.data.pageId&&e.data.hp==null);
  const batch = writeBatch(db);
  ghosts.forEach(g => batch.delete(_tokRef(g.data.id)));
  // Numérotation d'après les créatures de ce bestiaire PRÉSENTES SUR LA PAGE
  // COURANTE : supprimer/retirer une créature libère son numéro → le compteur se
  // "réinitialise" naturellement (Loup 1, 2… repartent de 1 quand la page est vidée),
  // et les créatures d'autres pages n'inflent plus le compteur.
  const active=Object.values(VS.tokens).filter(e=>e.data.beastId===beastId&&e.data.pageId===VS.activePage.id);
  const usedNums=new Set(active.map(e=>{const m=(e.data.name||'').match(/\s(\d+)$/);return m?parseInt(m[1]):1;}));
  let num=1; while(usedNums.has(num))num++;
  const name=num===1?(b.nom||'Créature'):`${b.nom} ${num}`;
  const target = manualPlacement(VS.activePage, _tokenDims({beastId}), cell);
  if (!target) return showNotif('Cette créature dépasse la taille de la scène.', 'warning');
  batch.set(doc(_toksCol()), {
    name, type:'enemy',
    characterId:null, npcId:null, beastId,
    ownerId:null,
    pageId:VS.activePage.id,
    ...target,
    visible,
    imageUrl:null, movement:null, range:1, attack:null, defense:null,
    hp:null, hpMax:null,
    movedThisTurn:false, attackedThisTurn:false, bonusActionThisTurn:false, reactionThisTurn:false,
    createdAt:serverTimestamp(),
  });
  try { await batch.commit(); }
  catch (error) {
    console.warn('[vtt] placement bestiaire', error);
    showNotif('Erreur de placement.', 'error');
  }
}

// Supprimer définitivement un token ennemi
async function _vttDeleteToken(tokenId) {
  const t=VS.tokens[tokenId]?.data; if (!t||t.type!=='enemy') return;
  if (!await confirmModal(`Supprimer définitivement <b>${_esc(t.name)}</b> ?`, { title: 'Token', confirmLabel: 'Supprimer' })) return;
  await deleteDoc(_tokRef(tokenId)).catch(()=>showNotif('Erreur suppression','error'));
  showNotif(`🗑 ${t.name} supprimé`,'success');
}

async function _vttSaveStats(id) {
  const mv  = document.getElementById('vsf-mv')?.value;
  const rng = document.getElementById('vsf-range')?.value;
  const atk = document.getElementById('vsf-atk')?.value;
  const def = document.getElementById('vsf-def')?.value;
  const img = document.getElementById('vsf-img')?.value.trim();
  const vis = document.getElementById('vsf-visible')?.checked;
  const tw = document.getElementById('vsf-tokenW')?.value;
  const th = document.getElementById('vsf-tokenH')?.value;
  const patch = {
    movement: mv  ? +mv  : null,
    range:    rng ? +rng : 1,
    attack:   atk ? +atk : null,
    defense:  def ? +def : null,
    imageUrl: img || null,
    visible:  vis ?? true,
    tokenW:   tw ? Math.max(1, Math.min(5, parseInt(tw)||1)) : null,
    tokenH:   th ? Math.max(1, Math.min(5, parseInt(th)||1)) : null,
  };
  // Clamper la position dans la nouvelle bounding box (héritage bête si override null)
  const cur = VS.tokens[id]?.data;
  if (cur && VS.activePage) {
    const b = cur.beastId ? VS.bestiary[cur.beastId] : null;
    const sw = patch.tokenW ?? b?.tokenW ?? b?.tokenSize ?? 1;
    const sh = patch.tokenH ?? b?.tokenH ?? b?.tokenSize ?? 1;
    patch.col = Math.max(0, Math.min(VS.activePage.cols - sw, cur.col ?? 0));
    patch.row = Math.max(0, Math.min(VS.activePage.rows - sh, cur.row ?? 0));
  }
  await updateDoc(_tokRef(id),patch).catch(()=>showNotif('Erreur','error'));
  closeModalDirect();
  showNotif('Stats mises à jour','success');
}

// ── Upload via Cloudinary ───────────────────────────────────────────
// Config (cloud name + upload preset) stockée en localStorage par le module
// shared/upload-cloudinary.js. Helper conservé sous le nom legacy
// `_vttSetImgbbKey` pour ne pas casser les `data-vtt-fn` existants.

function _vttSetImgbbKey() {
  openCloudinaryConfigModal();
  if (hasCloudinaryConfig()) showNotif('Configuration Cloudinary enregistrée ✓','success');
}

async function _handleUpload(file) {
  if (!file||!VS.activePage) return;
  if (!hasCloudinaryConfig()) {
    showNotif('Configure ta config Cloudinary d\'abord (bouton 🔑)','error');
    openCloudinaryConfigModal();
    if (!hasCloudinaryConfig()) return;
  }
  showNotif('Upload en cours…','success');
  try {
    const up = await uploadCloudinary(file, { folder: 'maps', tags: ['map'] });
    const url = up.url;
    const imgs=[...(VS.activePage.backgroundImages??[]),{id:Date.now().toString(),url,x:0,y:0,w:VS.activePage.cols,h:VS.activePage.rows}];
    await updateDoc(_pgRef(VS.activePage.id),{backgroundImages:imgs});
    // Sauver dans la bibliothèque
    const entry = { id: crypto.randomUUID(), url, name: file.name, folderId: _libFolder || null };
    VS.mapLib.images = [...(VS.mapLib.images||[]), entry];
    _saveMapLib().catch(()=>{});
    showNotif('Image ajoutée !','success');
  } catch(e) { console.error(e); showNotif('Erreur upload : '+e.message,'error'); }
}

// ── Outil + clavier ─────────────────────────────────────────────────
function _setTool(tool) {
  _cancelPingHold();
  const afterSignal = VS.tool === 'signal' && tool === 'select';
  if (_signalTarget) {
    _signalTarget.hidden = tool !== 'signal';
    _signalTarget.textContent = '';
  }
  if (tool === 'signal') _signalKind = 'here';
  if (tool === 'select') _showTableTools(false);
  if (VS.mapMode) _setMapMode(false);
  VS.tool = tool;
  _vttToolPanel = ['ruler','draw','walls','signal'].includes(tool) ? tool : null;
  document.querySelectorAll('.vtt-tool[data-tool]').forEach((b) => {
    const active = b.dataset.tool === tool;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  // Curseur
  const wrap = document.getElementById('vtt-canvas-wrap');
  if (wrap) wrap.style.cursor = (tool === 'ruler' || tool === 'draw' || tool === 'walls') ? 'crosshair' : '';
  // Éditeur de murs
  fogToggleEditMode(tool === 'walls', VS.activePage);
  if (tool === 'walls') fogRenderWalls(VS.activePage, true);
  else if (VS.activePage) fogRenderWalls(VS.activePage, STATE.isAdmin); // quitter édition → redraw normal
  // Règle : effacer si on quitte
  if (tool !== 'ruler') { _clearRuler(); _hideRulerHover(); }
  if (tool !== 'draw') _cancelInkGesture();
  // Désélection annotation si on quitte le mode select
  if (tool !== 'select') _deselectAnnot();
  if (afterSignal && VS.selected) _refreshRanges(VS.selected);
  _updateTokenDraggable();
  // Draggability des annotations
  _updateAnnotDraggable();
  _vttRefreshToolPanels();
}
// Directions : flèches (4 cardinales) + pavé numérique (8 dirs)
const _MOVE_KEYS = {
  'ArrowLeft':  {dc:-1,dr: 0}, 'ArrowRight': {dc: 1,dr: 0},
  'ArrowUp':    {dc: 0,dr:-1}, 'ArrowDown':  {dc: 0,dr: 1},
}
const _NUMPAD_KEYS = {
  'Numpad4':{dc:-1,dr: 0}, 'Numpad6':{dc: 1,dr: 0},
  'Numpad8':{dc: 0,dr:-1}, 'Numpad2':{dc: 0,dr: 1},
  'Numpad7':{dc:-1,dr:-1}, 'Numpad9':{dc: 1,dr:-1},
  'Numpad1':{dc:-1,dr: 1}, 'Numpad3':{dc: 1,dr: 1},
}

// ── Copier / coller (Ctrl+C / Ctrl+V) : tokens + dessins ─────────────
// Presse-papier interne (mémoire de session). Capture les data sélectionnées ;
// le collage recrée des docs neufs, décalés d'une demi-case pour ne pas se
// superposer. Tokens = MJ uniquement (règle vttTokens). Dessins = chacun les
// siens (createdBy = soi).
function _vttCopySelection() {
  const tokIds   = VS.selectedMulti.size > 0 ? [...VS.selectedMulti] : (VS.selected ? [VS.selected] : []);
  const annotIds = _selectedAnnotIds.size > 0 ? [..._selectedAnnotIds] : (_selectedAnnotId ? [_selectedAnnotId] : []);
  const tokens = tokIds.map(id => VS.tokens[id]?.data).filter(Boolean).map(d => ({ ...d }));
  const annots = annotIds.map(id => _annotations[id]?.data).filter(Boolean).map(d => ({ ...d }));
  if (!tokens.length && !annots.length) return false;
  _vttClipboard = { tokens, annots };
  const parts = [];
  if (tokens.length) parts.push(`${plural(tokens.length, 'token')}`);
  if (annots.length) parts.push(`${plural(annots.length, 'dessin')}`);
  showNotif(`📋 Copié : ${parts.join(' + ')}`, 'info');
  return true;
}

async function _vttPasteClipboard() {
  const { tokens, annots } = _vttClipboard;
  if (!tokens.length && !annots.length) return;
  if (!VS.activePage) { showNotif('Aucune page active', 'error'); return; }
  const pg = VS.activePage;
  const D  = Math.round(CELL * 0.5);
  let nTok = 0, nAnnot = 0;

  // Dessins : autorisés à tous (createdBy = soi).
  for (const a of annots) {
    const { id: _oid, createdAt: _ca, ...base } = a;
    const data = { ...base, pageId: pg.id, createdBy: STATE.user?.uid || null, createdAt: serverTimestamp() };
    if (_ANNOT_PTS_TYPES.has(data.type)) {
      data.offsetX = (data.offsetX || 0) + D; data.offsetY = (data.offsetY || 0) + D;
    } else {
      data.x = (data.x || 0) + D; data.y = (data.y || 0) + D;
    }
    const nid = 'a' + Date.now() + Math.random().toString(36).slice(2, 5);
    try {
      await setDoc(_annotRef(nid), data);
      if (pg.id === VS.activePage?.id) {
        _drawHistory.record(pg.id, true, [{ id:nid, data }]);
        _syncInkActions();
      }
      nAnnot++;
    }
    catch (e) { console.error('[vtt] paste annot', e); }
  }

  // Tokens : création réservée au MJ (règle Firestore vttTokens = isAdvAdmin).
  if (tokens.length && STATE.isAdmin) {
    const batch = writeBatch(db);
    for (const t of tokens) {
      const { id: _tid, createdAt: _ca, ...base } = t;
      const ref = doc(_toksCol());
      batch.set(ref, { ...base,
        pageId: pg.id,
        col: Math.max(0, Math.min(pg.cols - 1, (t.col || 0) + 1)),
        row: Math.max(0, Math.min(pg.rows - 1, (t.row || 0) + 1)),
        visible: true,
        movedThisTurn: false, attackedThisTurn: false, bonusActionThisTurn: false, reactionThisTurn: false,
        createdAt: serverTimestamp() });
      nTok++;
    }
    try { await batch.commit(); }
    catch (e) { console.error('[vtt] paste tokens', e); showNotif('Erreur collage tokens', 'error'); nTok = 0; }
  } else if (tokens.length) {
    showNotif('Coller des tokens est réservé au MJ', 'info');
  }

  const parts = [];
  if (nTok)   parts.push(`${plural(nTok, 'token')}`);
  if (nAnnot) parts.push(`${plural(nAnnot, 'dessin')}`);
  if (parts.length) showNotif(`📌 Collé : ${parts.join(' + ')}`, 'success');
}

// Échap : ferme le premier panneau flottant ouvert (dés, musique, butin,
// repos, émotes) ou le HUD d'action. Renvoie true si quelque chose a été fermé.
function _vttEscapeCloseFloaters() {
  if (VS.mapMode) {
    const stack = document.getElementById('vtt-map-stack');
    if (stack && !stack.hidden) { stack.hidden = true; renderMapStack(); return true; }
    if (VS.mapFocus) { clearMapFocus(); return true; }
  }
  if (_slideOpen && (!_slidePinned || !_journalFits() || document.getElementById('vtt-slide')?.contains(document.activeElement))) {
    if (_slidePinned && _journalFits()) document.activeElement?.blur();
    else _vttSlideClose();
    return true;
  }
  if (document.getElementById('vtt-order')?.hidden === false) {
    _vttToggleOrderPanel();
    return true;
  }
  const more = document.getElementById('vtt-more');
  if (more?.getAttribute('aria-expanded') === 'true') {
    more.setAttribute('aria-expanded', 'false');
    more.focus();
    return true;
  }
  const scenePopover = document.getElementById('vtt-scene-popover');
  if (scenePopover && !scenePopover.hidden) { _vttReelAll(); return true; }
  const panels = [
    ['vtt-dice-panel',  'vtt-dice-trigger',  _closeDicePanel],
    ['vtt-music-panel', 'vtt-music-trigger', _closeMusicPanel],
    ['vtt-loot-panel',  'vtt-loot-trigger',  _closeLootPanel],
    ['vtt-rest-panel',  'vtt-rest-trigger',  _closeShortRest],
  ];
  for (const [id, triggerId, close] of panels) {
    if (document.getElementById(id)?.dataset.open === '1') {
      close();
      document.getElementById(triggerId)?.focus({ preventScroll: true });
      return true;
    }
  }
  if (document.getElementById('vtt-emote-picker')?.classList.contains('open')) {
    _closeEmotePicker();
    document.querySelector('.vtt-emote-trigger')?.focus({ preventScroll: true });
    return true;
  }
  if (document.getElementById('vtt-action-hud')?.classList.contains('show')) { _closeActionModal(); return true; }
  if (document.getElementById('vtt-pocket')?.getAttribute('aria-expanded') === 'true') { _vttTogglePocket(); return true; }
  if (_distributionOpen) { _vttDistributionClose(); return true; }
  if (VS.mapMode || (VS.tool === 'select' && document.getElementById('vtt-map-tools')?.hidden === false)) {
    _closeTableTools();
    return true;
  }
  return false;
}

async function _vttConfirmDeleteMapImage(imageId = VS.selImg) {
  const page = VS.activePage;
  if (!STATE.isAdmin || !page || !imageId || !VS.mapMode) return false;
  const image = (page.backgroundImages || []).find(entry => entry.id === imageId);
  if (!image || image.placementLocked) return false;
  if (!await confirmModal('Retirer cette image de la carte ?', {
    title: 'Image de carte',
    confirmLabel: 'Retirer',
    cancelLabel: 'Conserver',
  })) return false;

  try {
    if (!STATE.isAdmin || VS.activePage?.id !== page.id || !VS.mapMode) return false;
    const current = VS.activePage.backgroundImages || [];
    if (!current.some(entry => entry.id === imageId && !entry.placementLocked)) return false;
    const baseRemoved = sceneBackdrop(current)?.id === imageId;
    const images = (baseRemoved ? withSceneImageRoles(current) : current).filter(entry => entry.id !== imageId);
    await updateDoc(_pgRef(page.id), { backgroundImages: images });
    if (VS.activePage?.id === page.id && VS.selImg === imageId) {
      clearMapFocus();
      VS.selImg = null;
      VS.imgTr?.nodes([]);
      VS.imgTrFg?.nodes([]);
      VS.layers.map?.batchDraw();
      VS.layers.mapFg?.batchDraw();
    }
    showNotif('Image retirée de la carte.', 'success');
    return true;
  } catch (error) {
    console.error('[vtt] suppr image carte:', error);
    showNotif("Échec de la suppression de l'image de carte", 'error');
    return false;
  }
}

let _finder = null;

function _vttFinderCatalog(scope, query) {
  const local = scope === 'table';
  const pages = scope === 'scene' || local ? Object.values(VS.pages || {}).map(page => ({
    kind:'scene', id:page.id, title:page.name || 'Scène', meta:page.folder || 'Sans dossier',
    image:_pageThumbUrl(page), badge:page.id === VS.session?.activePageId ? 'Joueurs' : (page.id === VS.activePage?.id ? 'Aperçu' : 'Ouvrir'),
  })) : [];
  const people = [];
  if (local || scope === 'npc') {
    // Si une ancienne réserve contient un doublon, préférer le pion sur la scène.
    const all = Object.values(VS.tokens || {}).map(e => e?.data).filter(Boolean);
    const here = t => t.pageId === VS.activePage?.id;
    const seen = new Set();
    for (const token of all.sort((a,b) => +here(b) - +here(a))) {
      if (!local && token.type !== 'npc' && !token.improvised) continue;
      const key = _tokenEntityKey(token) || token.id;
      if (seen.has(key)) continue;
      seen.add(key);
      const player = VS.characters?.[token.characterId];
      const npc = VS.npcs?.[token.npcId];
      const {owner,active,relayed} = token.type === 'player'
        ? tokenPlayerNames(token, VS.characters, STATE.adventure, VS.presence) : {};
      const where = here(token) ? 'Sur cette scène' : !token.pageId ? 'Réserve'
        : VS.pages?.[token.pageId]?.name || 'Autre scène';
      const kind = token.type === 'player' ? 'Joueur' : token.type === 'enemy' ? 'Créature' : token.improvised ? 'Figurant' : 'PNJ';
      const live = _live(token);
      people.push({
        kind:'token', id:token.id, title:live.displayName || token.name || 'Personnage',
        keywords:[kind,owner,token.role,player?.classe,npc?.metier,npc?.lieu,npc?.role].filter(Boolean).join(' '),
        meta:`${relayed ? `${active} (relais)` : active || kind} · ${where}`, image:live.displayImage || '',
        badge:here(token) ? 'Sélectionner' : token.pageId ? 'Déplacer' : 'Placer',
      });
    }
  }
  const beasts = scope === 'beast' || (query && local) ? Object.values(VS.bestiary || {}).map(beast => ({
    kind:'beast', id:beast.id, title:beast.nom || 'Créature', meta:beast.type || beast.famille || 'Bestiaire',
    image:normalizeImageUrl(beast.imageUrl || beast.photoURL || beast.photo || beast.avatar || beast.portraitUrl || ''),
    badge:'Placer',
  })) : [];
  const maps = scope === 'map' || (query && local) ? _sceneDraftImages().map(image => ({
    kind:'map',id:image.id, title:image.name || _scenePrettyName(image.sourcePath || '') || 'Carte',
    keywords:image.sourcePath, meta:'Créer une scène avec cette carte', image:resolveMapImageUrl(image), badge:'Préparer',
  })) : [];
  return [...people,...pages,...beasts,...maps];
}

function _refreshFinderIfOpen() { _finder?.refresh(); }

function _vttFinderOpen() {
  if (!STATE.isAdmin) return;
  if (_finder) return _vttFinderClose();
  _finder = openTableFinder(document.getElementById('vtt-root'), {
    collect:_vttFinderCatalog, dismiss:_vttFinderClose,
    requestNpc:(query, limit) => _requestNpcReserve('npc', query, limit),
    requestPlayers:_playerReserveStatus,
    loadScope(scope) {
      if (scope === 'scene') return _requestSceneCatalog();
      if (scope === 'beast') return _loadBestiaryCatalog().then(() => _bestiaryCatalogLoaded);
    },
    pick:(item,event) => _vttFinderPick(item,event).catch(e => _vttReportActionFailure('recherche', e)),
  });
}
function _vttFinderClose(restoreFocus = true) {
  _finder?.close(restoreFocus);
  _finder = null;
}
async function _vttFinderPick(item, event) {
  if (!STATE.isAdmin || !item) return;
  _vttFinderClose(false);
  if (item.kind === 'scene') { await _switchPage(item.id); if (event?.shiftKey) await _vttSendToPage(item.id); return; }
  if (item.kind === 'token') { const token = VS.tokens?.[item.id]?.data; if (token?.pageId === VS.activePage?.id) _vttSelectFromTray(item.id); else await _vttPlace(item.id); return; }
  if (item.kind === 'beast') { await _vttPlaceFromBestiary(item.id); return; }
  if (item.kind === 'map') { await _vttAddPage(); _vttSceneDraftPick(item.id); return; }
  if (item.kind === 'improv') { _vttImproviser(); const input = document.getElementById('vtt-improv-name'); if (input) input.value = item.id; return; }
  if (item.kind === 'new-scene') { await _vttAddPage(); const input = document.getElementById('vtt-scene-draft-name'); if (input) input.value = item.id; }
}

// On mémorise le pion et le round à l'appui, pas au relâchement. Tout
// glissement, raccourci combiné, changement de tour ou visée annule le geste.
function _actionKeysBlocked() {
  return VS.tool !== 'select' || VS.mapMode || VS.selectedMulti.size || _regiePlacement ||
    _mtCtx || _zoneCtx || _aimOpt || _selfCtx || _middlePanActive ||
    _vttToolPanel === 'keys' || document.querySelector(
      '#modal-overlay.show,#vtt-finder,#vtt-band-panel,.vtt-emote-wheel,.vtt-ping-wheel,' +
      '#vtt-emote-picker.open,#vtt-ms-pop,[role="dialog"][data-open="1"],#vtt-mini-panel.open:focus-within'
    );
}

function _prepareFinishTurn() {
  const token = finishTurnActor();
  if (!token || _actionKeysBlocked() || document.querySelector('#vtt-action-hud.show')) return null;
  const { id } = token, selected = VS.selected, combat = VS.session.combat;
  const roundKey = finishTurnKey(combat), done = isTurnFinished(token, combat);
  const started = performance.now();
  return () => {
    if (performance.now() - started > 550 || selected !== VS.selected ||
        combat.activeTokenId !== VS.session?.combat?.activeTokenId || _actionKeysBlocked() || document.querySelector('#vtt-action-hud.show')) return;
    if (selected && selected !== id) {
      showNotif('Sélectionne le pion dont c’est le tour pour terminer avec Espace.', 'info');
      return;
    }
    void _vttFinishTurn(id, roundKey, done);
  };
}

function _keyHandler(e) {
  if (e.target?.id === 'vtt-ms-edit-progress') return; // entrée / Échap gérés par l’édition en place
  if (e.target?.closest?.('.vtt-ribbon-track') && ['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
  if (!document.getElementById('vtt-canvas-wrap')) return;
  const typingTarget = _vttIsTypingTarget(e.target);
  if (document.getElementById('vtt-scene-popover')?.hidden === false) {
    // Le navigateur traite sa propre saisie, Tab et Entrée ; ne pas déplacer un pion dessous.
    if (e.key === 'Escape' && !document.getElementById('vtt-ctx-menu') && !document.getElementById('modal-overlay')?.classList.contains('show')) {
      e.preventDefault();
      _vttReelAll();
    }
    return;
  }
  if (document.getElementById('vtt-band-panel')) {
    if (e.key === 'Escape') { e.preventDefault(); closeBandPanel(true); }
    return;
  }

  // Échap : traité AVANT le filtre de saisie, pour fermer un panneau dont le
  // champ de recherche a le focus (émotes, dés, musique…).
  if (e.key === 'Escape') {
    // La recherche de table est prioritaire : Échap la ferme sans modifier
    // l'outil actif, la sélection ou le focus du plateau derrière elle.
    if (document.getElementById('vtt-finder')) { _vttFinderClose(); e.preventDefault(); return; }
    if (_regiePlacement) { _vttCancelRegiePlacement(); e.preventDefault(); return; }
    // a) Modale ouverte → la modale gère sa propre fermeture (ne pas désélectionner derrière).
    if (document.getElementById('modal-overlay')?.classList.contains('show')) return;
    if (e.target.matches?.('[data-marker-label]')) return;
    if (e.target.id === 'vtt-chat-query') { _vttChatSearch(true); e.preventDefault(); return; }
    if (VS.tool === 'signal') { _closeTableTools(); e.preventDefault(); return; }
    // Le panneau des raccourcis est purement informatif : il se ferme avant
    // toute annulation d'action sur la carte.
    if (_vttToolPanel === 'keys') {
      _vttOpenKeyboardHelp();
      e.preventDefault();
      return;
    }

    if (e.target.closest?.('#vtt-action-hud')) {
      e.preventDefault();
      _closeActionModal();
      return;
    }
    // La mini-fiche ferme d'abord son popover, puis elle-même hors saisie.
    if (_vttMsEscape(!typingTarget)) { e.preventDefault(); return; }
    // c) Fermer un panneau flottant / le HUD d'action (même si un de leurs champs a le focus).
    if (_vttEscapeCloseFloaters()) { e.preventDefault(); if (typeof e.target.blur === 'function') e.target.blur(); return; }
    if (fogTestingSight()) { e.preventDefault(); _vttTestSight('exit'); return; }
    // d) Focus dans un champ de saisie hors panneau (chat, notes…) → on se contente de blur.
    if (typingTarget) { if (typeof e.target.blur === 'function') e.target.blur(); return; }
    if (_zoneCtx || _selfCtx || _mtCtx || _aimOpt) {
      e.preventDefault();
      if (_zoneCtx) _zoneCancel();
      else if (_selfCtx) _selfMoveCancel();
      else if (_mtCtx) _mtCancel();
      else _aimCancel();
      return;
    }
    if (_drawing || _erasing || _polyActive) { _cancelInkGesture(); e.preventDefault(); return; }
    if (VS.tool === 'walls' && fogCancelStroke()) { e.preventDefault(); return; }
    // e) Outil ≠ sélection → revenir à l'outil sélection.
    if (VS.tool !== 'select') { _setTool('select'); e.preventDefault(); return; }
    // f) Désélectionner tokens ET dessins.
    if (VS.selected || VS.selectedMulti.size || _selectedAnnotId || _selectedAnnotIds.size) {
      _deselect(); _deselectAnnot(); e.preventDefault();
    } else if (document.getElementById('vtt-root')?.hasAttribute('data-immersion')) {
      _toggleImmersion(); e.preventDefault();
    }
    return;
  }

  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K') && STATE.isAdmin) {
    e.preventDefault(); e.stopImmediatePropagation(); _vttFinderOpen(); return;
  }
  // Les autres raccourcis restent ignorés quand la frappe vise un champ.
  if (typingTarget || document.getElementById('modal-overlay')?.classList.contains('show')) return;
  if (_finder) return;
  if (fogTestingSight() && (e.ctrlKey || e.metaKey) && /^[yz]$/i.test(e.key)) { e.preventDefault(); return; }
  const command = actionKey(e);
  if (command && !_actionKeysBlocked()) {
    const id = VS.selected || document.getElementById('vtt-inspector')?.dataset.tokenId;
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    Promise.resolve(_vttActBarCat(id, command.category, command.slot))
      .catch(error => _vttReportActionFailure('Raccourci', error));
    return;
  }
  // La recherche et les raccourcis du choix d’action priment sur la distribution
  // et la sélection de pions, même lorsque le MJ garde les deux volets ouverts.
  if (e.target.closest?.('#vtt-action-hud:not(.is-collapsed)') && /^(?:\/|ArrowUp|ArrowDown|[1-9])$/.test(e.key)) return;
  if ((_mtCtx || _zoneCtx) && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (e.key === 'Enter' && !e.target.closest?.('button, a, [role="button"]')) {
      e.preventDefault();
      if (!e.repeat) { if (_zoneCtx) _zoneValidate(); else _mtValidate(); }
      return;
    }
    if (_zoneCtx && ['r', 'R', 'Backspace', 'Delete'].includes(e.key)) {
      e.preventDefault();
      if (!e.repeat) { if (e.key.toLowerCase() === 'r') _zoneRotate(); else _zoneUndoLast(); }
      return;
    }
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.repeat && e.key.toLowerCase() === 'f') {
    e.preventDefault(); _toggleImmersion(); return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && STATE.isAdmin && (e.key === '[' || e.key === ']')) {
    e.preventDefault(); _vttSceneStep(e.key === '[' ? '-1' : '1'); return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && STATE.isAdmin && (e.key === 'n' || e.key === 'N')) {
    e.preventDefault(); _vttImproviser(); return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && STATE.isAdmin && (e.key === 'h' || e.key === 'H') && _regiePlacement) {
    e.preventDefault(); _vttToggleRegiePlacementVisibility(); return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key === '/' && _vttMsFocusSearch()) {
    e.preventDefault(); return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && STATE.isAdmin && e.key === '/') {
    e.preventDefault(); _openDistribution(); document.getElementById('vtt-distribution-search')?.focus(); return;
  }
  if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    _vttOpenKeyboardHelp();
    return;
  }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.repeat && (e.key === '0' || e.key.toLowerCase() === 'g')) {
    if (e.key === '0') _camera?.fit();
    else _toggleLocalGrid();
    e.preventDefault(); return;
  }
  if (e.key === 'Alt' && e.code !== 'AltRight' && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.repeat &&
      !e.isComposing && !e.defaultPrevented && !e.getModifierState?.('AltGraph') && !_actionKeysBlocked()) {
    const stage = VS.stage, page = VS.activePage?.id;
    const pos = stage?.getPointerPosition();
    if (!pos || !page || _marqueeActive || window.Konva?.isDragging?.()) return;
    const rect = stage.container().getBoundingClientRect();
    const origin = { x:pos.x + rect.left, y:pos.y + rect.top };
    if (!stage.content?.contains(document.elementFromPoint(origin.x, origin.y)) || !stage.content.matches(':hover')) return;
    e.preventDefault();
    _cancelPingHold();
    const target = _stageToWorld(pos);
    openSignalWheel(origin, () => VS.stage === stage && VS.activePage?.id === page && VS.tool === 'select' &&
      !document.querySelector('#modal-overlay.show,#vtt-finder'), kind => _emitPing(target, kind));
    return;
  }
  // Touche X : recentre la caméra sur le personnage contrôlé prioritaire.
  if ((e.key==='x' || e.key==='X') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    _vttCenterOnMyToken();
    return;
  }
  // Entrée : ferme le polygone en cours.
  if (e.key === 'Enter' && _polyActive) { e.preventDefault(); _polyFinish(); return; }
  // Ctrl+C / Ctrl+V : copier / coller la sélection (tokens + dessins)
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'c' || e.key === 'C')) {
    // Une sélection de texte (notamment dans le chat) reste prioritaire sur
    // le presse-papier interne des tokens et dessins.
    if (_vttHasCopyableTextSelection()) return;
    if (_vttCopySelection()) e.preventDefault();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'v' || e.key === 'V')) {
    if (_vttClipboard.tokens.length || _vttClipboard.annots.length) { e.preventDefault(); _vttPasteClipboard(); }
    return;
  }
  // Raccourci R : bascule l'outil règle (sans modificateur, hors saisie).
  // En placement de zone, R sert à PIVOTER la zone (géré par le HUD de placement)
  // → on ne déclenche pas la règle pour éviter que les deux s'entrechoquent.
  if ((e.key==='r' || e.key==='R') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (_zoneCtx) return;
    e.preventDefault();
    _setTool(VS.tool === 'ruler' ? 'select' : 'ruler');
    return;
  }
  if ((e.key==='v' || e.key==='V') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    _vttTool('select');
    return;
  }
  if ((e.key==='d' || e.key==='D') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    _setTool(VS.tool === 'draw' ? 'select' : 'draw');
    return;
  }
  if ((e.key==='m' || e.key==='M') && !e.ctrlKey && !e.metaKey && !e.altKey && STATE.isAdmin) {
    e.preventDefault();
    if (!_vttAdvancedPremium()) _vttPremiumInfo();
    else _setTool(VS.tool === 'walls' ? 'select' : 'walls');
    return;
  }
  if (e.key.toLowerCase() === 'l' && STATE.isAdmin && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey &&
      !e.isComposing && !e.repeat && !e.defaultPrevented && (VS.mapMode || !_actionKeysBlocked())) {
    e.preventDefault();
    _vttToggleMapMode();
    return;
  }
  // Touche C : ouvre/ferme la mini-fiche du personnage contrôlé.
  if ((e.key==='c' || e.key==='C') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    _vttMsKeyToggle();
  }
  if ((e.key==='Delete'||e.key==='Backspace') && VS.tool==='select') {
    if (VS.mapMode) {
      e.preventDefault();
      if (STATE.isAdmin && VS.selImg && VS.activePage) void _vttConfirmDeleteMapImage();
      return;
    }
    if (_selectedAnnotIds.size > 0) {
      e.preventDefault();
      void _deleteAnnotsWithUndo([..._selectedAnnotIds]);
    }
    // Tokens sélectionnés → retrait du canvas (pageId=null)
    else {
      const ids = VS.selectedMulti.size > 0 ? [...VS.selectedMulti] : (VS.selected ? [VS.selected] : []);
      if (ids.length) {
        e.preventDefault();
        void _vttSendTokensToReserve(ids);
      }
    }
  }
  // Ctrl+Z : en mode édition murs → annuler la dernière pose (mur/lumière/zone) ;
  // sinon → annuler le dernier tracé d'annotation.
  if ((e.ctrlKey||e.metaKey) && e.key?.toLowerCase()==='z' && !e.shiftKey) {
    e.preventDefault();
    if (fogIsEditMode()) { if (!fogUndo()) showNotif('Rien à annuler', 'info'); }
    else _vttUndoDraw();
  }
  // Ctrl+Y (ou Ctrl+Shift+Z) : rétablir la dernière annulation (fog ou tracé).
  if ((e.ctrlKey||e.metaKey) && (e.key?.toLowerCase()==='y' || (e.key?.toLowerCase()==='z' && e.shiftKey))) {
    e.preventDefault();
    if (fogIsEditMode()) { if (!fogRedo()) showNotif('Rien à rétablir', 'info'); }
    else _vttRedoDraw();
  }
  // Flèches / pavé numérique : déplacer le ou les tokens sélectionnés.
  if (!e.ctrlKey && !e.metaKey && !e.altKey && (VS.selected || VS.selectedMulti.size)) {
    const dir = _MOVE_KEYS[e.key] ?? _NUMPAD_KEYS[e.code];
    if (dir) {
      e.preventDefault(); // empêche le scroll de la page
      _queueSelectedMove(dir.dc, dir.dr);
    }
  }
}

// ═══════════════════════════════════════════════════════════════════
// BIBLIOTHÈQUE DE CARTES
// ═══════════════════════════════════════════════════════════════════

// [Bibliothèque de cartes (catalogue MJ) → vtt-maplib.js (importée en haut)]

// [BUTIN D'AVENTURE → vtt-loot.js]

// ═══════════════════════════════════════════════════════════════════
// [LANCEUR DE DÉS LIBRE → vtt-dice.js]

// [block musique → vtt-music.js]

// [TIMER DE SESSION → vtt-timer.js]

// ═══════════════════════════════════════════════════════════════════
// [COMBAT TRACKER → vtt-combat-tracker.js]

// ═══════════════════════════════════════════════════════════════════
// HTML
// ═══════════════════════════════════════════════════════════════════
// ── Panneau glissant : fiche/chat (right-col) + réserve (tray MJ) ──────────
// Fermé par défaut → la carte occupe toute la largeur. Ouvert par les boutons
// onglets de bord. Réutilise l'onglet courant du tray.
let _slideOpen = false;
let _slideUnread = 0;
let _slidePeekTimer = null;
let _slideInitialChatPending = true;
// Épinglage : quand actif, le panneau reste ouvert et se range À CÔTÉ de la
// toile (la toile rétrécit au lieu d'être recouverte). Préférence persistée.
let _slidePinned = lsJson.get('vtt-right-pin', lsJson.get('vtt-slide-pinned', false));
let _distributionOpen = false;
let _distributionPinned = lsJson.get('vtt-left-pin', true);
// Un volet épinglé reste en place tant qu’il a sa colonne. S’il recouvre
// la carte après un redimensionnement, le fermer sans modifier la préférence.
function _journalFits() {
  const panel = document.getElementById('vtt-slide');
  return !!panel && getComputedStyle(panel).getPropertyValue('--journal-inline').trim() === '1';
}
function _overlayPanel(id) {
  const panel = document.getElementById(id);
  return panel?.classList.contains('open') && getComputedStyle(panel).position === 'absolute';
}
function _uncoverPlayfield() {
  if (VS.miniUid) _vttToggleMiniSheet(VS.miniUid, VS.miniCharId);
  if (_slideOpen && _overlayPanel('vtt-slide')) _vttSlideClose(true);
  if (_distributionOpen && _overlayPanel('vtt-distribution')) _vttDistributionClose();
}
function _vttSlide() {
  const slide = document.getElementById('vtt-slide');
  if (!slide) return;
  const nextMode = 'sheet';
  // Toggle : re-cliquer le panneau déjà affiché le ferme.
  const already = _slideOpen && slide.dataset.slide === nextMode;
  if (already) {
    if (!_slidePinned || !_journalFits()) _vttSlideClose(true);
    return;
  }
  slide.dataset.slide = nextMode;
  if (!_slidePinned) {
    document.getElementById('vtt-pocket')?.setAttribute('aria-expanded', 'false');
    _closeDicePanel();
    _closeMusicPanel();
    _closeLootPanel();
    _closeShortRest();
    _closeEmotePicker();
  }
  _slideOpen = true;
  slide.classList.add('open');
  slide.setAttribute('aria-hidden', 'false');
  _slideUnread = 0;
  _vttRemoveChatPeek();
  if (_slideInitialChatPending) {
    _slideInitialChatPending = false;
    requestAnimationFrame(() => _vttChatShowNew(true));
  }
  _vttRefreshSlideShell();
  if (_distributionOpen && _overlayPanel('vtt-distribution')) _vttDistributionClose();
}
function _vttSlideClose(keepPin = false) {
  const slide = document.getElementById('vtt-slide');
  if (!slide) return;
  _slideOpen = false;
  if (_slidePinned && keepPin !== true && _journalFits()) {
    _slidePinned = false;
    lsJson.set('vtt-right-pin', false);
    lsJson.set('vtt-slide-pinned', false);
    _vttApplySlidePin();
  }
  const reminder = slide.querySelector('#vtt-chat-peek');
  if (reminder) document.getElementById('vtt-root')?.appendChild(reminder);
  slide.classList.remove('open');
  slide.setAttribute('aria-hidden', 'true');
  _vttRefreshSlideShell();
}
function _vttOnlinePlayerCount() {
  const now = Date.now();
  return Object.values(VS.presence || {}).filter(p => p && now - (p.lastSeen || 0) < PRESENCE_TTL_MS).length;
}
function _vttReserveCount() {
  const seen = new Set();
  return Object.values(VS.tokens || {}).reduce((count, entry) => {
    const token = entry?.data;
    if (!token || token.type === 'enemy' || isTemporarySummonToken(token) || token.pageId === VS.activePage?.id) return count;
    const key = _tokenEntityKey(token) || token.id;
    if (seen.has(key)) return count;
    seen.add(key);
    return count + 1;
  }, 0);
}
function _vttRefreshSlideShell({ ping = false } = {}) {
  const root = document.getElementById('vtt-root');
  const slide = document.getElementById('vtt-slide');
  if (!root || !slide) return;
  root.dataset.slideOpen = _slideOpen ? '1' : '';
  const onlineCount = _vttOnlinePlayerCount();
  const title = document.getElementById('vtt-slide-title');
  if (title) title.innerHTML = `Journal de jeu<small>${plural(onlineCount, 'joueur')} en ligne</small>`;
  document.querySelectorAll('.vtt-slide-edge-btn').forEach(btn => {
    const active = _slideOpen && btn.dataset.edgeMode === 'chat';
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  const unread = document.getElementById('vtt-edge-chat-count');
  if (unread) { unread.textContent = String(_slideUnread); unread.hidden = !_slideUnread; }
  const reserveBadge = document.getElementById('vtt-edge-reserve-count');
  if (reserveBadge) reserveBadge.textContent = String(_vttReserveCount());
  const chatBtn = document.querySelector('.vtt-slide-edge-btn[data-edge-mode="chat"]');
  if (chatBtn && ping) {
    chatBtn.classList.remove('ping');
    void chatBtn.offsetWidth;
    chatBtn.classList.add('ping');
  }
}
function _vttRemoveChatPeek() {
  clearTimeout(_slidePeekTimer);
  _slidePeekTimer = null;
  document.getElementById('vtt-chat-peek')?.remove();
}
// Le rappel a son propre résumé : retirer les boutons d'une copie du journal
// supprimait aussi le nom et le total des jets dépliables.
export function _vttNotifyChatMessage(message, inView) {
  if (!message || (message.gmOnly && !STATE.isAdmin)) return;
  const slide = document.getElementById('vtt-slide');
  const visible = _slideOpen && slide?.dataset.slide === 'sheet';
  const mine = isMyTableRoll(message, STATE.user?.uid);
  const { actor, title, result, special } = tableRollPreview(message);
  _slideUnread = visible ? 0 : _slideUnread + 1;
  _vttRefreshSlideShell({ ping:!visible });
  if ((visible && (inView || !mine)) || (!mine && matchMedia('(max-width: 699px)').matches)) return;
  const previous = document.getElementById('vtt-chat-peek');
  // Un message suivant immédiatement le critique (ex. sauvegarde) ne doit
  // pas effacer l'annonce avant qu'on puisse la lire.
  if (previous?.classList.contains('is-special') && !special && (!mine || previous.dataset.mine)) return;
  _vttRemoveChatPeek();
  const root = document.getElementById('vtt-root');
  if (!root) return;
  const peek = document.createElement('button');
  peek.type = 'button';
  peek.id = 'vtt-chat-peek';
  peek.className = 'vtt-chat-peek' + (special ? ' is-special is-' + special.tone : '');
  if (mine) peek.dataset.mine = 'true';
  peek.dataset.vttFn = '_vttRevealChatEntry';
  peek.dataset.vttArgs = message.id;
  const context = [message.gmOnly ? 'Privé' : '', message.simulated ? 'Simulé' : '', mine ? 'Toi' : '', actor].filter(Boolean).join(' · ');
  const verdict = special ? special.label + (special.natural ? ' · ' + special.natural + ' naturel' : '') : '';
  peek.innerHTML = `${verdict ? `<strong>${_esc(verdict)}</strong>` : ''}
    <span class="vtt-peek-row">${result != null ? `<b>${_esc(result)}</b>` : ''}
      <span><small>${_esc(context)}</small><span>${_esc(title)}</span></span>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>
    </span>`;
  peek.setAttribute('aria-label', [context, title, verdict, result, 'Afficher dans le journal'].filter(v => v != null && v !== '').join(' · '));
  const jump = visible && slide.querySelector('#vtt-chat-new');
  if (jump) jump.after(peek);
  else root.appendChild(peek);
  _slidePeekTimer = setTimeout(() => {
    peek.classList.add('out');
    setTimeout(() => peek.remove(), 260);
  }, special ? 5200 : 3500);
}

function _vttRevealChatEntry(id) {
  _vttRemoveChatPeek();
  if (!_slideOpen) _vttSlide();
  const entry = () => Array.from(document.getElementById('vtt-chat-log')?.children || [])
    .find(el => el._vttEntry?.key === 'table:' + id || el._vttEntry?.key === 'private:' + id);
  if (!entry()) {
    const field = document.getElementById('vtt-chat-query');
    if (field) field.value = '';
    _vttChatFilter('all');
  }
  requestAnimationFrame(() => {
    const node = entry();
    if (!node) return;
    node.scrollIntoView({ block:'nearest', behavior:'instant' });
    node.classList.add('vtt-log-enter');
    setTimeout(() => node.classList.remove('vtt-log-enter'), 980);
  });
}

// Reflète l'état épinglé sur la coquille (.vtt-root) + le bouton épingle. La
// toile rétrécit via le flux flex (la ResizeObserver de Konva suit tout seul).
function _vttApplySlidePin() {
  const root = document.getElementById('vtt-root');
  if (root) root.dataset.slidePinned = _slidePinned ? '1' : '';
  const btn = document.getElementById('vtt-slide-pin');
  if (btn) {
    btn.classList.toggle('is-on', _slidePinned);
    btn.setAttribute('aria-pressed', _slidePinned ? 'true' : 'false');
    btn.title = _slidePinned ? 'Ne plus ouvrir le journal automatiquement' : 'Garder le journal ouvert en revenant sur la table';
    btn.setAttribute('aria-label', btn.title);
  }
  _vttRefreshSlideShell();
}
function _vttSlidePin() {
  _slidePinned = !_slidePinned;
  lsJson.set('vtt-slide-pinned', _slidePinned);
  lsJson.set('vtt-right-pin', _slidePinned);
  // Épingler alors que rien n'est ouvert → ouvre le Chat par défaut.
  if (_slidePinned && !_slideOpen) _vttSlide('chat');
  _vttApplySlidePin();
}

function _vttApplyDistribution() {
  const root = document.getElementById('vtt-root');
  const panel = document.getElementById('vtt-distribution');
  if (!root || !panel || !STATE.isAdmin) return;
  root.dataset.distributionOpen = _distributionOpen ? '1' : '0';
  root.dataset.distributionPinned = _distributionPinned ? '1' : '0';
  panel.classList.toggle('open', _distributionOpen);
  if (_distributionOpen) {
    if (_slideOpen && _overlayPanel('vtt-slide')) _vttSlideClose(true);
    _renderTraySoon();
  }
  panel.setAttribute('aria-hidden', String(!_distributionOpen));
  document.getElementById('vtt-place')?.setAttribute('aria-expanded', String(_distributionOpen));
  const pin = document.getElementById('vtt-distribution-pin');
  pin?.classList.toggle('is-on', _distributionPinned);
  pin?.setAttribute('aria-pressed', String(_distributionPinned));
}
function _vttDistributionToggle() {
  if (!STATE.isAdmin) return;
  _distributionOpen = !_distributionOpen;
  _vttApplyDistribution();
}

// Toutes les commandes partagent la même carte et le même pupitre.
function _mountTableBar() {
  const band = document.getElementById('vtt-band');
  const expand = document.getElementById('vtt-immersion');
  const more = document.getElementById('vtt-more');
  _distributionOpen = false;
  const compact = window.matchMedia('(max-height: 540px) and (orientation: landscape)');
  const adapt = () => {
    const on = document.getElementById('vtt-root')?.hasAttribute('data-immersion');
    if (compact.matches !== on) _toggleImmersion();
  };
  adapt();
  compact.addEventListener('change', adapt);
  VS.unsubs.push(() => compact.removeEventListener('change', adapt));
  expand.addEventListener('click', _toggleImmersion);
  band.querySelector('#vtt-band-tools').addEventListener('click', event => {
    if (event.target.closest('button') && more.getAttribute('aria-expanded') === 'true') {
      more.setAttribute('aria-expanded','false');
    }
  });
  more.addEventListener('click', () => {
    more.setAttribute('aria-expanded', String(more.getAttribute('aria-expanded') !== 'true'));
  });
  function close(event) {
    if (!band.contains(event.target) && !event.target.closest?.('#vtt-band-panel') && more.getAttribute('aria-expanded') === 'true') more.setAttribute('aria-expanded', 'false');
    const order = document.getElementById('vtt-order');
    // Une poignée non interactive peut donner le focus au conteneur de page.
    if (order && !order.hidden && !(event.type === 'focusin' && event.target.contains(order))
        && !event.target.closest?.('#vtt-order,.vtt-ribbon-round')
        && !order.querySelector('.vtt-order-list')?._dragging) _vttToggleOrderPanel();
  }
  document.addEventListener('pointerdown', close, true);
  document.addEventListener('focusin', close);
  VS.unsubs.push(() => {
    document.removeEventListener('pointerdown', close, true);
    document.removeEventListener('focusin', close);
    document.querySelector('#vtt-order .vtt-order-list')?._sortable?.destroy();
  });
}

function _vttTogglePocket() {
  const button = document.getElementById('vtt-pocket');
  if (!button) return;
  button.setAttribute('aria-expanded', String(button.getAttribute('aria-expanded') !== 'true'));
}

function _toggleImmersion() {
  const root = document.getElementById('vtt-root');
  const button = document.getElementById('vtt-immersion');
  if (!root || !button) return;
  const on = root.toggleAttribute('data-immersion');
  button.setAttribute('aria-pressed', String(on));
  button.title = on ? 'Retrouver la navigation (F)' : 'Masquer la navigation (F)';
  button.innerHTML = _vttToolIcon(on ? 'contract' : 'expand');
}

function _openDistribution() {
  if (!STATE.isAdmin) return;
  _distributionOpen = true;
  _vttApplyDistribution();
}
function _vttDistributionClose() {
  _distributionOpen = false;
  _vttApplyDistribution();
}
function _vttDistributionPin() {
  if (!STATE.isAdmin) return;
  _distributionPinned = !_distributionPinned;
  lsJson.set('vtt-left-pin', _distributionPinned);
  _vttApplyDistribution();
}

function _buildHtml() {
  const mj=STATE.isAdmin;
  return `
<div class="vtt-root" id="vtt-root" data-combat="off"${vttLowFx() ? ' data-vtt-lowfx="1"' : ''}>
  ${mj && CLOUDINARY_ENABLED ? '<input type="file" id="vtt-img-input" accept="image/*" hidden>' : ''}

  <!-- Régie : préparation à gauche, séance et combat à droite. -->
  <header class="vtt-band" id="vtt-band">
    ${mj ? `<div class="vtt-prep" role="group" aria-label="Préparer la scène">
      <button id="vtt-scenes" type="button" aria-controls="vtt-scene-reel" aria-expanded="false" aria-label="Scènes" title="Afficher ou masquer les scènes" data-vtt-fn="_vttReelToggle">
        <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M7 5v14M17 5v14M2 10h5m10 0h5M2 14h5m10 0h5"/></svg><span>Scènes</span>
      </button>
      <button id="vtt-place" type="button" aria-controls="vtt-distribution" aria-expanded="false" aria-label="Placer des personnages et des créatures" title="Placer des personnages et des créatures (/)" data-vtt-fn="_vttDistributionToggle">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="7" r="4"/><path d="M2 20v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1M19 6v6m-3-3h6"/></svg><span>Placer</span>
      </button>
    </div>` : ''}
    ${mj ? `<button type="button" class="vtt-regie-search" data-vtt-fn="_vttFinderOpen" title="Rechercher dans la table (Ctrl K)" aria-label="Rechercher dans la table"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/></svg><span>Rechercher</span><kbd>Ctrl K</kbd></button>` : ''}
    <nav id="vtt-page-tabs" class="vtt-scenes vtt-page-tabs" aria-label="Scènes"></nav>
    <span class="vtt-band-grow"></span>
    <button type="button" id="vtt-more" aria-label="Commandes de la table" aria-expanded="false" aria-controls="vtt-band-tools">${_vttToolIcon('more')}</button>
    <div id="vtt-band-tools">
      ${mj ? `<button type="button" class="vtt-phone-search vtt-btn-sm" data-vtt-fn="_vttFinderOpen" title="Rechercher dans la table (Ctrl K)" aria-label="Rechercher dans la table"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/></svg>Rechercher</button>` : ''}
      <button type="button" class="vtt-attendance" id="vtt-pres-list" aria-label="Personnes en ligne" aria-controls="vtt-band-panel" aria-expanded="false" data-vtt-fn="_vttPresenceMenu" hidden></button>
      <div class="vtt-conductor" role="group" aria-label="Ambiance et temps">
        <div id="vtt-weather" class="vtt-weather"></div>
        <div id="vtt-timer" class="vtt-timer" aria-live="off"></div>
      </div>
      ${mj ? `<div class="vtt-combat-start" role="group" aria-label="Déroulement du combat">
        <button type="button" data-vtt-fn="_vttToggleCombat" title="Démarrer le combat et réinitialiser les actions et déplacements" aria-label="Démarrer le combat">${_vttToolIcon('fight')}<span>Combat</span></button>
        <button type="button" data-vtt-fn="_vttNextRound" title="Avancer d’un tour hors combat (états, effets et invocations)" aria-label="Passer un tour hors combat">${_vttToolIcon('step')}</button>
      </div>
      <button type="button" class="vtt-session-switch" id="vtt-session-btn" data-vtt-fn="_vttToggleSessionLive" title="Démarrer la session et prévenir les joueurs qui rejoignent">Démarrer la session</button>` : ''}
    </div>
    <button type="button" id="vtt-immersion" aria-label="Mode immersion" aria-pressed="false" title="Masquer la navigation (F)">${_vttToolIcon('expand')}</button>
  </header>
  ${mj ? '<nav class="vtt-reel" id="vtt-scene-reel" aria-label="Scènes de la table" hidden></nav>' : ''}
  ${mj ? '<section class="vtt-scene-popover" id="vtt-scene-popover" role="dialog" aria-labelledby="vtt-library-title" hidden></section>' : ''}

  <!-- ── RUBAN D'INITIATIVE (collapsé hors combat) ── -->
  <div class="vtt-ribbon" id="vtt-ribbon" aria-hidden="true"></div>

  <div class="vtt-body">
    ${mj ? `<aside class="vtt-distribution" id="vtt-distribution" aria-label="Placer sur la scène" aria-hidden="true">
      <header class="vtt-distribution-head">
        <div><h2>Placer sur la scène</h2><small><span id="vtt-distribution-scene">la scène</span></small></div>
        <button type="button" class="vtt-distribution-head-btn" id="vtt-distribution-pin" data-vtt-fn="_vttDistributionPin" title="Épingler le panneau de placement" aria-label="Épingler le panneau de placement" aria-pressed="true"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4h6M10 4v5l-2 4h8l-2-4V4M12 17v3"/></svg></button>
        <button type="button" class="vtt-distribution-head-btn" data-vtt-fn="_vttDistributionClose" title="Fermer" aria-label="Fermer"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      </header>
      <div class="vtt-distribution-tools">
        <div class="vtt-place-scopes" role="group" aria-label="Éléments affichés">
          <button type="button" aria-pressed="true" data-vtt-fn="_vttPlacementView" data-vtt-args="reserve">À placer <span>0</span></button>
          <button type="button" aria-pressed="false" data-vtt-fn="_vttPlacementView" data-vtt-args="stage">Sur la scène <span>0</span></button>
        </div>
        <label><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/></svg><input id="vtt-distribution-search" type="search" aria-label="Rechercher un personnage ou une créature" placeholder="Nom, joueur, lieu, famille…" data-vtt-fn="_vttDistributionSearch" data-vtt-on="input" data-vtt-args="$value"><kbd>/</kbd></label>
        <nav aria-label="Filtrer par type">
          <button type="button" data-vtt-distribution-filter="all" data-vtt-fn="_vttDistributionFilter" data-vtt-args="all" aria-pressed="true">Tout</button>
          <button type="button" data-vtt-distribution-filter="player" data-vtt-fn="_vttDistributionFilter" data-vtt-args="player" aria-pressed="false">PJ</button>
          <button type="button" data-vtt-distribution-filter="npc" data-vtt-fn="_vttDistributionFilter" data-vtt-args="npc" aria-pressed="false">PNJ</button>
          <button type="button" data-vtt-distribution-filter="bestiary" data-vtt-fn="_vttDistributionFilter" data-vtt-args="bestiary" aria-pressed="false">Bestiaire</button>
          <button type="button" data-vtt-distribution-filter="improvised" data-vtt-fn="_vttDistributionFilter" data-vtt-args="improvised" aria-pressed="false">Figurants</button>
        </nav>
      </div>
      <div class="vtt-distribution-scroll">
        <section class="vtt-reserve-stage" hidden><div class="vtt-res-section-hd"><h3>Sur la scène</h3><span id="vtt-scene-token-count"></span><i></i><button type="button" id="vtt-scene-reveal-all" data-vtt-fn="_vttRevealPageTokens" hidden></button></div><div id="vtt-scene-tokens"></div></section>
        <div class="vtt-bring-group" id="vtt-bring-group" hidden></div>
        <button type="button" class="vtt-improv-launch" id="vtt-improv-launch" data-vtt-fn="_vttImproviser"><span><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3.5 18c.6-3.2 2.4-5 5.5-5s4.9 1.8 5.5 5M18 8v6M15 11h6"/></svg></span><b>Improviser un PNJ</b><kbd>N</kbd></button>
        <section class="vtt-improv-card" id="vtt-improv-card" hidden></section>
        <div id="vtt-reserve-body"></div>
        <div id="vtt-bestiary-body"></div>
      </div>
      <footer class="vtt-distribution-foot"><div id="vtt-placement-selection" hidden></div><span id="vtt-distribution-count"></span></footer>
    </aside>
    ` : ''}
    <div class="vtt-stage-column">
      <div class="vtt-preview-label">Aperçu — Les joueurs ne voient pas cette scène</div>
      <div class="vtt-canvas-wrap" id="vtt-canvas-wrap" data-pointer-no-scroll></div>
      <div id="vtt-scene-state" role="status" hidden></div>
      ${mj ? '<div class="vtt-placement-bar" id="vtt-placement-bar" hidden></div>' : ''}
      <div class="vtt-play-dock" id="vtt-play-dock">
        <button type="button" class="vtt-pocket" id="vtt-pocket" data-vtt-fn="_vttTogglePocket" aria-expanded="false" aria-controls="vtt-fiche-dock">Sur la scène</button>
        <div id="vtt-pocket-end"></div>
        <nav id="vtt-actor-tray" hidden aria-label="Personnages contrôlés sur cette scène"></nav>
        <div class="vtt-session-tools" id="vtt-session-tools" role="toolbar" aria-label="Outils de session"></div>
        <nav class="vtt-slide-edge" id="vtt-slide-edge" aria-label="Panneaux de la table">
          <button type="button" class="vtt-slide-edge-btn" data-edge-mode="chat" data-vtt-fn="_vttSlide" data-vtt-args="chat" aria-pressed="false" title="Table : chat et jets de dés de la partie" aria-label="Chat et jets de la table">
            <svg class="vtt-edge-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="9" cy="9" r="1.1" fill="currentColor"/><circle cx="12" cy="12" r="1.1" fill="currentColor"/><circle cx="15" cy="15" r="1.1" fill="currentColor"/></svg><small>Journal</small><b id="vtt-edge-chat-count" class="vtt-edge-badge" hidden>0</b>
          </button>
          <!-- Messagerie globale (aventure, groupes, MP) : remplace ici la languette flottante de chat.js. -->
          <button type="button" class="vtt-slide-edge-btn" data-edge-mode="messages" data-vtt-fn="_vttToggleMessages" aria-pressed="false" title="Messagerie : aventure, groupes et messages privés" aria-label="Messagerie">
            <svg class="vtt-edge-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v11H9l-5 4z"/></svg><small>Messages</small><b id="vtt-edge-msg-count" class="vtt-edge-badge" hidden>0</b>
          </button>
        </nav>
      </div>
      <div class="vtt-fiche-dock" id="vtt-fiche-dock">
        <div class="vtt-inspector" id="vtt-inspector"></div>
      </div>
    </div>

    <!-- ── PANNEAU GLISSANT : fiche/chat + réserve MJ ── -->
    <aside class="vtt-slide" id="vtt-slide" data-slide="sheet" aria-hidden="true">
      <div class="vtt-slide-hd">
        <h2 id="vtt-slide-title">Journal de jeu<small>0 joueur en ligne</small></h2>
        <button type="button" class="vtt-slide-pin" id="vtt-chat-find-btn" data-vtt-fn="_vttChatSearch" data-vtt-args="true" aria-controls="vtt-chat-find" aria-expanded="false" title="Rechercher dans les entrées récentes" aria-label="Rechercher dans le journal"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 5 5"/></svg></button>
        <button type="button" class="vtt-slide-pin" id="vtt-slide-pin" data-vtt-fn="_vttSlidePin" title="Épingler le panneau à droite de la table" aria-label="Épingler le panneau" aria-pressed="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 4h6M10 4v5l-2 4h8l-2-4V4M12 17v3"/></svg></button>
        <button type="button" class="vtt-slide-x" data-vtt-fn="_vttSlideClose" title="Fermer (Échap)" aria-label="Fermer le panneau"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
      </div>
      <div class="vtt-slide-body">
    <div class="vtt-right-col vtt-right-col--chatonly" id="vtt-right-col">
      <div class="vtt-chat">
        <div id="vtt-chat-find" hidden><input type="search" id="vtt-chat-query" data-search-own-escape data-vtt-fn="_vttChatSearch" data-vtt-on="input" data-vtt-args="false" autocomplete="off" placeholder="Nom, action, critique, élément…" aria-label="Rechercher dans les entrées récentes"></div>
        <div class="vtt-chat-filters" id="vtt-chat-filters"></div>
        <div class="vtt-chat-log" id="vtt-chat-log" role="log" aria-label="Actions, jets et messages"></div>
        <button type="button" class="vtt-chat-new" id="vtt-chat-new" data-vtt-fn="_vttChatShowNew" aria-label="Revenir aux messages récents" hidden>↓ <span>Messages récents</span></button>
        <div class="vtt-chat-reply-bar" id="vtt-chat-reply-bar" style="display:none"></div>
        <div class="vtt-chat-input-row">
          <input type="text" id="vtt-chat-input" class="vtt-chat-input" aria-label="Message à la table" placeholder="Écrire à la table…"
            autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"
            data-vtt-fn="_vttSendChat" data-vtt-on="keydown-enter">
          <button type="button" class="vtt-chat-send" data-vtt-fn="_vttSendChat" title="Envoyer" aria-label="Envoyer"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 11 18-8-8 18-2-8zM11 13 21 3"/></svg></button>
        </div>
      </div>
    </div>
      </div>
    </aside>
  </div>
  <!-- Mini-fiche flottante : hors du flux de .vtt-body pour ne jamais redimensionner la carte. -->
  <div class="vtt-mini-panel" id="vtt-mini-panel"></div>
</div>`;
}

// ═══════════════════════════════════════════════════════════════════
// POINT D'ENTRÉE
// ═══════════════════════════════════════════════════════════════════
export async function renderVttPage() {
  _cleanup();
  const content=document.getElementById('main-content');
  if (!content) return;
  _vttPageActive = true;
  enterDiceContext(aid(), lsJson.get('vtt-roll-hidden', false));
  content.style.overflow='hidden';
  content.style.height='100vh';
  content.style.paddingBottom='0';
  // Plus de sas d'entrée : joueurs comme MJ arrivent DIRECTEMENT dans la table.
  // La navigation vers le VTT est déjà un clic délibéré ; l'écran intermédiaire
  // « Entrer dans la table » ajoutait une interaction inutile (les listeners sont
  // libérés à la sortie de page via _cleanup).
  return _vttMountTable(content);
}
async function _vttOpenSource(kind, id = '', tab = '') {
  const { navigate } = await import('../../core/navigation.js');
  if (kind === 'char') {
    if (!id) { showNotif('Personnage source introuvable.', 'error'); return; }
    const { setTargetCharacter } = await import('../../shared/character-navigation.js');
    setTargetCharacter(id, tab || null);
    navigate('characters');
    return;
  }
  if (id && (kind === 'npc' || kind === 'bestiary' || kind === 'shop')) {
    const { setTargetEntity } = await import('../../shared/entity-navigation.js');
    setTargetEntity(kind, id, { mode: tab || '' });
  }
  const page = {
    npc: 'npcs',
    bestiary: 'bestiaire',
    shop: 'shop',
  }[kind];
  if (!page) { showNotif('Source introuvable.', 'error'); return; }
  navigate(page);
}
export function _vttLogSourceFields(t) {
  return {
    sourceTokenId: t?.id || null,
    sourceCharacterId: t?.characterId || null,
    ...(t?.summonOwnerCharId ? { statsOwnerId: t.summonOwnerCharId } : {}),
    sourceNpcId: t?.npcId || null,
    sourceBeastId: t?.beastId || null,
  };
}
export function _vttLogTargetFields(t) {
  return {
    tokenId: t?.id || null,
    characterId: t?.characterId || null,
    npcId: t?.npcId || null,
    beastId: t?.beastId || null,
    summonOwnerCharId: t?.summonOwnerCharId || null,
    summonInvId: t?.summonInvId || null,
  };
}
export function _vttLogSingleTargetFields(targetIds = []) {
  if (!Array.isArray(targetIds) || targetIds.length !== 1) return {};
  return _vttLogTargetFields(VS.tokens[targetIds[0]]?.data);
}

function _vttRailButton(id, label, shortcut, description, { tool = '', panel = '', active = false, extra = '' } = {}) {
  return `<button type="button" class="vtt-tool${active ? ' active' : ''}${extra ? ` ${extra}` : ''}"
      ${tool ? `data-tool="${tool}" data-vtt-fn="_vttTool" data-vtt-args="${tool}" aria-pressed="${active}"` : ''}
      ${panel ? `data-tool-panel="${panel}"` : ''}
      ${!tool && id === 'center' ? 'data-vtt-fn="_vttCenterOnMyToken"' : ''}
      ${!tool && id === 'keys' ? 'data-vtt-fn="_vttOpenKeyboardHelp"' : ''}
      aria-label="${label}" ${shortcut ? `aria-keyshortcuts="${shortcut}"` : ''}>
    ${_vttToolIcon(id)}
    ${shortcut ? `<kbd aria-hidden="true" class="vtt-rail-key">${shortcut}</kbd>` : ''}
    <span class="vtt-map-copy"><span><strong>${label}</strong>${shortcut ? `<kbd>${shortcut}</kbd>` : ''}</span><small>${description}</small></span>
  </button>`;
}

function _vttPanelHeader(panel, title, shortcut, collapsible = true) {
  return `<header class="vtt-tool-panel-head"><h3>${title}</h3>${shortcut ? `<kbd>${shortcut}</kbd>` : ''}<span class="vtt-tool-panel-spacer"></span>
    ${panel === 'draw' || panel === 'walls' ? `<span id="vtt-measure-${panel}" class="vtt-trace-size"></span>` : ''}
    ${panel === 'walls' ? `<button type="button" class="vtt-sight-toggle" data-start-test data-vtt-fn="_vttTestSight" data-vtt-args="group" title="Tester la vision des joueurs" aria-label="Tester la vision des joueurs">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s4-6.5 10-6.5S22 12 22 12s-4 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg><span>Tester</span>
    </button>` : ''}
    ${collapsible ? `<button type="button" class="vtt-tool-panel-icon" data-vtt-fn="_vttToolPanelToggle" data-vtt-args="${panel}" data-vtt-panel-collapse="${panel}" aria-label="Replier">${_vttToolIcon('min')}</button>` : ''}
    <button type="button" class="vtt-tool-panel-icon" data-vtt-fn="_vttToolPanelClose" data-vtt-args="${panel}" aria-label="Fermer">${_vttToolIcon('x')}</button>
  </header>`;
}

function _vttToolRail() {
  return `<div id="vtt-tool-rail" role="group" aria-label="Outils de la table virtuelle">
      <div class="vtt-tool-block">
        ${_vttRailButton('select','Sélection','V','Retrouver les personnages et les déplacer.',{tool:'select',active:true})}
        ${_vttRailButton('ruler','Mesurer','R','Distance entre deux points, en cases et en mètres.',{tool:'ruler',panel:'ruler'})}
        ${_vttRailButton('signal','Signaler','Alt','Alt sur la carte pour « Ici ». Maintiens Alt pour choisir un autre signal.',{tool:'signal',panel:'signal'})}
        ${_vttRailButton('draw','Dessiner','D','Tracer, annoter ou effacer sur la carte.',{tool:'draw',panel:'draw'})}
        ${STATE.isAdmin ? (_vttAdvancedPremium()
          ? _vttRailButton('walls','Structures','M','Murs, portes, vitres, lumière et brouillard.',{tool:'walls',panel:'walls'})
          : `<button type="button" class="vtt-tool vtt-tool-premium" data-vtt-fn="_vttPremiumInfo" aria-label="Structure Premium">${_vttToolIcon('walls')}<span class="vtt-map-copy"><span><strong>Structure</strong><kbd>M</kbd></span><small>Disponible avec le VTT avancé Premium.</small></span></button>`) : ''}
        ${STATE.isAdmin ? '<button type="button" class="vtt-tool" id="vtt-map-mode-btn" aria-keyshortcuts="L" data-vtt-fn="_vttToggleMapMode" aria-pressed="false"></button>' : ''}
      </div>
      <div class="vtt-tool-block">${_vttRailButton('center','Recentrer','X','Centrer la carte sur ton personnage.')}</div>
      <div class="vtt-tool-block">
        ${_vttRailButton('keys','Raccourcis','?','Affiche toutes les commandes clavier.',{panel:'keys'})}
      </div>
    </div>`;
}

function _vttToolbarMarkup() {
  const colors = ['#ef4444','#ff8c42','#f59e0b','#ffe600','#22c38e','#14b8a6','#4f8cff','#8b5cf6','#b47fff','#ec4899','#ffffff','#9ca3af','#1a1a2e'];
  const shape = (id, label) => `<button type="button" class="vtt-draw-btn${_drawShape === id ? ' active' : ''}" id="vtt-ds-${id}" data-vtt-fn="_vttDrawShape" data-vtt-args="${id}">${_vttToolIcon(id)}<span>${label}</span></button>`;
  const fogChip = (id, label) => `<button type="button" class="vtt-tool-chip${_vttFogActiveTool === id ? ' active' : ''}" data-fog-tool="${id}" data-vtt-fn="_vttFogTool" data-vtt-args="${id}">${_vttToolIcon(id)}<span>${label}</span></button>`;
  const shortcutRow = (label, keys) => `<li><span>${label}</span><span>${keys.map(key => `<kbd>${key}</kbd>`).join('<i>+</i>')}</span></li>`;
  const legendRow = (kind, label, detail) => `<li class="vtt-map-legend-row"><span class="vtt-map-legend-icon">${vttStructureLegendSvg(kind)}</span><span><b>${label}</b><small>${detail}</small></span></li>`;
  return `<div class="vtt-tool-shell">
    <section id="vtt-signal-bar" class="vtt-tool-panel" data-panel="signal" hidden>
      ${_vttPanelHeader('signal','Signaler','Alt',false)}
      <div class="vtt-tool-panel-body">${signalChoices()}</div>
      <footer class="vtt-tool-panel-foot">Choisis un signal, puis un point sur la carte. Alt : ici · Alt maintenu : roue.</footer>
    </section>
    <section id="vtt-ruler-bar" class="vtt-tool-panel vtt-tool-panel--ruler" data-panel="ruler" hidden>
      ${_vttPanelHeader('ruler','Mesurer','R',false)}
      <div class="vtt-tool-panel-body"><div id="vtt-ruler-value" class="vtt-ruler-value"><b>—</b><span>Point de départ</span></div></div>
      <footer class="vtt-tool-panel-foot">Choisis un départ, puis une arrivée.<br>${STATE.isAdmin ? 'Mesure visible par les joueurs.' : 'Mesure personnelle.'}<br>1 case = ${CELL_M.toLocaleString('fr-FR')} m</footer>
    </section>

    <section id="vtt-draw-bar" class="vtt-tool-panel vtt-draw-bar" data-panel="draw" hidden>
      ${_vttPanelHeader('draw','Dessin','D')}
      <div class="vtt-tool-panel-body">
        <div class="vtt-ink-shapes" role="group" aria-label="Forme du tracé">
          ${shape('pencil','Crayon')}${shape('line','Ligne')}${shape('arrow','Flèche')}
          ${shape('rect','Rectangle')}${shape('circle','Cercle')}${shape('poly','Polygone')}
        </div>
        <button type="button" id="vtt-draw-close" data-vtt-fn="_polyFinish" hidden disabled>Fermer le polygone</button>
        <div class="vtt-ink-swatches" role="group" aria-label="Couleur du dessin">
          ${colors.map(color => `<button type="button" class="vtt-draw-color" data-color="${color}" data-vtt-fn="_vttDrawColor" data-vtt-args="${color}" style="--draw-color:${color}" aria-label="Couleur ${color}"></button>`).join('')}
          <label title="Couleur personnalisée"><input type="color" aria-label="Couleur personnalisée" value="${_drawColor}" data-vtt-on="input" data-vtt-fn="_vttDrawColor" data-vtt-args="$value">+</label>
        </div>
        <div class="vtt-ink-weight">
          <div class="vtt-ink-sample"><span>Trait</span><svg width="112" height="22" aria-hidden="true"><path d="M10 11h92" stroke-linecap="round"/></svg><span data-ink-width></span></div>
          <div class="vtt-ink-sizes" role="group" aria-label="Épaisseur">
            ${[2,4,6,10,16].map(width => `<button type="button" class="vtt-draw-wbtn" data-w="${width}" data-vtt-fn="_vttDrawWidth" data-vtt-args="${width}" aria-label="Trait ${width} pixels"><span style="width:${width+1}px;height:${width+1}px"></span></button>`).join('')}
          </div>
        </div>
        <div class="vtt-plan-pair">
          <button type="button" class="vtt-tool-chip" id="vtt-draw-dash-btn" data-vtt-fn="_vttToggleDrawDash"><svg width="17" height="12" aria-hidden="true"><path d="M0 6h17" stroke="currentColor" stroke-width="2" stroke-dasharray="4 2"/></svg>Pointillés</button>
          <button type="button" class="vtt-tool-chip" id="vtt-draw-fill-btn" data-vtt-fn="_vttToggleDrawFill" title="Rectangle, cercle ou polygone">${_vttToolIcon('fill')}Remplir</button>
        </div>
        <div class="vtt-tool-actions">
          ${shape('eraser','Gomme')}<span></span>
          <button type="button" class="vtt-tool-panel-icon" id="vtt-draw-undo-btn" data-vtt-fn="_vttUndoDraw" title="Annuler (Ctrl+Z)">${_vttToolIcon('undo')}</button>
          <button type="button" class="vtt-tool-panel-icon" id="vtt-draw-redo-btn" data-vtt-fn="_vttRedoDraw" title="Rétablir (Ctrl+Y)">${_vttToolIcon('redo')}</button>
          <button type="button" class="vtt-tool-panel-icon danger" data-vtt-fn="_vttClearAnnots" title="${STATE.isAdmin ? 'Effacer les dessins de la scène' : 'Effacer mes dessins'}">${_vttToolIcon('trash')}</button>
        </div>
      </div>
      <footer class="vtt-tool-panel-foot" data-vtt-tool-hint></footer>
    </section>

    ${STATE.isAdmin ? `<section id="vtt-walls-bar" class="vtt-tool-panel vtt-walls-bar" data-panel="walls" hidden>
      ${_vttPanelHeader('walls','Structures','M')}
      <div class="vtt-sight-test">
        <div><h3>Test de visibilité</h3><button type="button" class="vtt-sight-toggle" data-vtt-fn="_vttTestSight" data-vtt-args="exit" title="Quitter le test (Échap)">Quitter</button></div>
        <div class="vtt-plan-options" role="group" aria-label="Point de vue">
          <button type="button" data-test-view="group" data-vtt-fn="_vttTestSight" data-vtt-args="group">Vue du groupe</button>
          <button type="button" data-test-view="cell" data-vtt-fn="_vttTestSight" data-vtt-args="cell">Depuis une case</button>
        </div>
        <strong data-test-status role="status"></strong>
        <span data-test-note></span>
      </div>
      <div class="vtt-tool-panel-body">
        <div class="vtt-plan-tabs" role="group" aria-label="Éditer la scène">
          ${[['walls','Tracé'],['lights','Vision'],['fog','Brouillard'],['private','MJ']].map(([key,label]) =>
            `<button type="button" data-vtt-fn="_vttFogTab" data-vtt-args="${key}" data-scene-tab="${key}"${key === 'private' ? ' title="Repères privés du MJ" aria-label="Repères privés du MJ"' : ''}>${label}<span data-scene-count="${key}"></span></button>`).join('')}
        </div>
        <div data-scene-pane="walls">
          <div class="vtt-map-kinds">
            ${[['wall','Mur','wall'],['room','Pièce','room'],['door','Porte','door-closed'],['window','Vitre','window-closed']].map(([id,label,art]) =>
              `<button type="button" data-fog-tool="${id}" data-vtt-fn="_vttFogTool" data-vtt-args="${id}">${id === 'room' ? _vttToolIcon('rect') : vttStructureLegendSvg(art)}<b>${label}</b></button>`).join('')}
          </div>
          <div class="vtt-adjust-bar">
            <button type="button" class="vtt-tool-chip" data-fog-tool="adjust" data-vtt-fn="_vttFogTool" data-vtt-args="adjust">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="18" r="3"/><circle cx="19" cy="6" r="3"/><path d="M7.5 16 16.5 8"/></svg>Ajuster
            </button>
            <button type="button" data-join-handles data-vtt-fn="_vttFogSetting" data-vtt-args="join" title="Déplacer aussi les extrémités raccordées">Lier les sommets</button>
          </div>
          <div class="vtt-plan-field"><span>Verrous visibles</span>
            <div class="vtt-plan-options"><button type="button" data-lock-visibility="always" data-vtt-fn="_vttSetLockVisibility" data-vtt-args="always">Toujours</button><button type="button" data-lock-visibility="discover" data-vtt-fn="_vttSetLockVisibility" data-vtt-args="discover">À découvrir</button></div>
          </div>
        </div>
        <div data-scene-pane="lights" hidden>
          <div class="vtt-plan-switch"><span>Éclairage dynamique<small data-fog-status></small></span><button type="button" aria-label="Éclairage dynamique" id="vtt-fog-toggle" class="vtt-switch" data-vtt-fn="_vttToggleFog" role="switch" aria-checked="false"><i></i></button></div>
          <div class="vtt-plan-switch"><span>Vision illimitée<small data-vision-status></small></span><button type="button" aria-label="Vision illimitée" id="vtt-vision-unlimited-toggle" class="vtt-switch" data-vtt-fn="_vttToggleVisionUnlimited" role="switch" aria-checked="false"><i></i></button></div>
          <label class="vtt-plan-field"><span>Vision du groupe</span>
            <input type="number" min="1" max="40" data-vision-radius data-vtt-on="change" data-vtt-fn="_vttFogSetting" data-vtt-args="vision|$value"> cases
          </label>
          <div class="vtt-plan-field">${fogChip('light','Source')}
            <input type="number" aria-label="Rayon de la prochaine source" min="1" max="40" data-light-radius data-vtt-on="change" data-vtt-fn="_vttFogSetting" data-vtt-args="radius|$value"> cases
          </div>
        </div>
        <div data-scene-pane="fog" hidden>
          <div class="vtt-plan-pair">${fogChip('hide','Masquer')}${fogChip('reveal','Révéler')}</div>
          <div class="vtt-plan-field"><span>Opacité MJ</span>
            <div class="vtt-plan-options" role="group" aria-label="Opacité du brouillard pour toi uniquement">
              ${[['.24','Léger'],['.48','Moyen'],['.9','Fort']].map(([value,label]) =>
                `<button type="button" data-fog-alpha="${value}" data-vtt-fn="_vttFogSetting" data-vtt-args="alpha|${value}">${label}</button>`).join('')}
            </div>
          </div>
          <div class="vtt-plan-pair">
            <button type="button" class="vtt-tool-chip" data-vtt-fn="_vttFogClearOps" data-vtt-args="cover">Tout masquer</button>
            <button type="button" id="vtt-fog-clear-btn" class="vtt-tool-chip" data-vtt-fn="_vttFogClearOps">Retirer les zones</button>
          </div>
        </div>
        <div data-scene-pane="private" id="vtt-gm-plan" hidden></div>
        <label class="vtt-plan-field vtt-align-plan"><span>Alignement</span>
          <select data-fog-step data-vtt-fn="_vttFogSetting" data-vtt-on="change" data-vtt-args="step|$value">
            <option value="auto">Automatique</option><option value="half">Demi-case</option><option value="free">Libre</option>
          </select>
        </label>
        <div class="vtt-tool-actions vtt-structure-actions">${fogChip('eraser','Gomme')}<span></span><button type="button" id="vtt-fog-undo-btn" class="vtt-tool-panel-icon" data-vtt-fn="_vttFogUndo" title="Annuler">${_vttToolIcon('undo')}</button><button type="button" id="vtt-fog-redo-btn" class="vtt-tool-panel-icon" data-vtt-fn="_vttFogRedo" title="Rétablir">${_vttToolIcon('redo')}</button><button type="button" id="vtt-structure-help-btn" class="vtt-tool-panel-icon" data-vtt-fn="_vttStructureHelpToggle" title="Aide">${_vttToolIcon('help')}</button></div>
        <div id="vtt-structure-help" class="vtt-structure-help"><p><kbd>Maj</kbd> tracé libre · <kbd>Alt</kbd> précision ×2</p><p>Clic droit pour modifier une structure. Hors édition, un clic ouvre ou ferme un passage.</p><p><i class="ok"></i> raccordé <i class="bad"></i> isolé <i class="snap"></i> aimantation</p></div>
      </div>
      <footer class="vtt-tool-panel-foot" data-vtt-tool-hint></footer>
    </section>` : ''}

    <section id="vtt-keys-bar" class="vtt-tool-panel vtt-tool-panel--keys" data-panel="keys" hidden>
      ${_vttPanelHeader('keys','Raccourcis','?',false)}
      <div class="vtt-tool-panel-body vtt-shortcut-groups">
        <div><span class="vtt-tool-section-label">Outils</span><ul>${shortcutRow('Sélection',['V'])}${shortcutRow('Signaler ici',['Alt'])}${shortcutRow('Roue des signaux',['Alt maintenu'])}${shortcutRow('Mesurer',['R'])}${shortcutRow('Dessin',['D'])}${STATE.isAdmin ? shortcutRow('Structures et brouillard',['M']) + shortcutRow('Verrou des images',['L']) : ''}${shortcutRow('Déplacer la vue',['Espace','Glisser'])}${shortcutRow('Vue immersive',['F'])}${shortcutRow('Toute la scène',['0'])}${shortcutRow('Grille locale',['G'])}${shortcutRow('Recentrer sur mon personnage',['X'])}${shortcutRow('Revenir à la sélection',['Échap'])}</ul></div>
        <div><span class="vtt-tool-section-label">Personnage</span><ul>${shortcutRow('Fin de tour / Reprendre',['Espace'])}${shortcutRow('Attaquer',['A'])}${shortcutRow('Sorts ou pouvoirs',['S'])}${shortcutRow('Objets',['O'])}${shortcutRow('Manœuvres',['B'])}${shortcutRow('Sort épinglé',['Maj','1 — 8'])}</ul></div>
        <div><span class="vtt-tool-section-label">Édition</span><ul>${shortcutRow('Annuler',['Ctrl','Z'])}${shortcutRow('Rétablir',['Ctrl','Y'])}${shortcutRow('Copier / coller',['Ctrl','C / V'])}${shortcutRow('Retirer',['Suppr'])}${shortcutRow('Fermer le polygone',['Entrée'])}</ul></div>
        <div><span class="vtt-tool-section-label">Table</span><ul>${STATE.isAdmin ? `${shortcutRow('Recherche rapide',['Ctrl','K'])}${shortcutRow('Scène précédente / suivante',['[',']'])}${shortcutRow('Improviser un figurant',['N'])}${shortcutRow('Chercher un pion à placer',['/'])}${shortcutRow('Visible / caché pendant placement',['H'])}` : ''}${shortcutRow('Mini-fiche',['C'])}${shortcutRow('Roue d’émotes',['E'])}${shortcutRow('Émote rapide',['1 — 8'])}</ul></div>
        <div class="vtt-map-legend"><span class="vtt-tool-section-label">Lire la carte</span><ul>${legendRow('wall','Mur','Vue et passage bloqués')}${legendRow('door-closed','Porte fermée','Vue et passage bloqués')}${legendRow('door-open','Porte ouverte','Passage libre')}${legendRow('window-closed','Vitre fermée','Vue libre, passage bloqué')}${legendRow('window-open','Vitre ouverte','Vue et passage libres')}${legendRow('locked','Verrou','Interaction réservée au MJ')}</ul></div>
      </div>
    </section>
  </div>`;
}

async function _vttMountTable(content) {
  content.innerHTML = appSplashHtml('Chargement de la table…');
  const revision = _tableRevision;
  const current = () => revision === _tableRevision && _vttPageActive &&
    STATE.currentPage === 'vtt' && content.isConnected;
  const emotes = _loadEmotes(current);
  void _loadDiceSkills(current).catch(error => console.warn('[vtt] compétences', error));
  let assets;
  try {
    assets = await Promise.all([
      loadWeaponFormats(), loadDamageTypes(), getDocData('world', 'combat_styles').catch(() => null), _loadKonva(),
    ]);
  } catch (error) {
    if (!current()) return;
    console.error('[vtt] ouverture de la table', error);
    content.innerHTML = '<div class="vtt-load-error">Impossible de charger la table. Vérifie ta connexion et rouvre la page.</div>';
    content.style.overflow = '';
    return;
  }
  if (!current()) return;
  const [weaponFormats, damageTypes, combatStylesDoc] = assets;
  VS.weaponFormats = weaponFormats;
  VS.damageTypes = damageTypes;
  VS.combatStyles = normalizeCombatStyles(combatStylesDoc?.styles || defaultCombatStyles());
  content.innerHTML=_buildHtml();
  const wrap=document.getElementById('vtt-canvas-wrap');
  if (!wrap) return;
  _mountTableBar();
  _showSceneState('loading');
  _initCanvas(wrap);
  _timerStartTick();
  _vttToolPanel = null;
  const host = document.createElement('aside');
  host.id = 'vtt-map-tools';
  host.hidden = true;
  host.setAttribute('aria-label','Outils de la carte');
  host.innerHTML = _vttToolbarMarkup();
  if (STATE.isAdmin) host.addEventListener('vtt:locate-entry', event => {
    if (!STATE.isAdmin || !VS.stage) return;
    const {x,y} = event.detail;
    _camera?.center(x*CELL,y*CELL,Math.max(.7, VS.stage.scaleX()));
  });
  if (STATE.isAdmin) host.addEventListener('vtt:marker', event => {
    if (!STATE.isAdmin || _vttFogTabName !== 'private' || !VS.stage) return;
    if (_vttFogActiveTool !== 'private') _vttFogTool('private');
    if (!event.detail) return;
    const {x,y} = event.detail;
    const stage = VS.stage, k = CELL*stage.scaleX();
    const px=stage.x()+x*k, py=stage.y()+y*k;
    if (px<60 || px>stage.width()-host.offsetWidth-66 || py<42 || py>stage.height()-42) {
      _camera?.center(x*CELL,y*CELL,Math.max(.7,stage.scaleX()));
    }
  });
  wrap.appendChild(host);
  wrap.insertAdjacentHTML('beforeend', _vttToolRail());
  _vttRefreshToolPanels();
  if (STATE.isAdmin) {
    _renderSessionBtn();
    _setMapMode(false);
    const bar = document.createElement('div');
    bar.className = 'vtt-map-lock-now';
    bar.innerHTML = `<button type="button" data-vtt-fn="_vttAddPageImages" aria-label="Ajouter des images" title="Ajouter des images">${_vttToolIcon('addImage')}<span>Ajouter<span> des images</span></span></button>
      <button type="button" id="vtt-layer-toggle" aria-expanded="false" aria-controls="vtt-map-stack">Calques <span>0</span></button>
      <button type="button" id="vtt-layer-restore" hidden>Tout voir</button>
      <button type="button" class="vtt-map-finish">${_vttToolIcon('done')}Terminer</button>
      <div id="vtt-map-stack" hidden></div>`;
    bindMapStack(bar, (image, patch) => _patchImg(VS.activePage.id, image.id, patch, _MAP_IMG_DEPS), _vttConfirmDeleteMapImage);
    bar.querySelector('.vtt-map-finish').addEventListener('click', () => _setMapMode(false));
    wrap.appendChild(bar);
  }

  // ─── Ruban d'initiative : rendu dans #vtt-ribbon de la coquille.
  // (Le minuteur/météo vivent désormais dans le bandeau ; plus d'overlay TL.)
  _renderTimer();
  _renderWeatherBtn();
  _applyWeather();
  _renderCombatTracker();
  const sessionTools = document.getElementById('vtt-session-tools') || wrap;

  // Outils de session regroupés dans le bandeau : ils restent accessibles sans
  // recouvrir la carte, le pupitre des tokens ou la bulle de chat globale.
  const _rf = document.createElement('div');
  _rf.className = 'vtt-rest-float';
  _rf.innerHTML = `
    <div class="vtt-rest-panel" id="vtt-rest-panel" data-open="0" style="display:none" role="dialog" aria-label="Court repos du groupe" aria-hidden="true">
      <div class="vtt-rest-header"><h2>Court repos<small>Moitié des PV et PM max. · arrondi supérieur</small></h2><button type="button" class="vtt-rest-close" data-vtt-fn="_vttToggleShortRest" aria-label="Fermer le panneau de repos">${vttSessionDockIcon('x')}</button></div>
      <div class="vtt-rest-body" id="vtt-rest-body"></div>
    </div>
    <i class="vtt-session-pop-arrow" data-for="rest" hidden aria-hidden="true"></i>
    ${vttSessionDockButton({ key: 'rest', id: 'vtt-rest-trigger', action: '_vttToggleShortRest', label: 'Repos', tipTitle: 'Court repos', tipDetail: 'Plus aucun disponible', iconExtra: '<b class="vtt-session-dock-badge out">0</b>' })}`;
  sessionTools.appendChild(_rf);

  const _mf = document.createElement('div');
  _mf.className = 'vtt-music-float';
  _mf.innerHTML = `
    <div class="vtt-music-panel" id="vtt-music-panel" data-open="0" style="display:none" role="dialog" aria-label="Sons et musique" aria-hidden="true"></div>
    <i class="vtt-session-pop-arrow" data-for="music" hidden aria-hidden="true"></i>
    ${vttSessionDockButton({ key: 'music', id: 'vtt-music-trigger', action: '_vttToggleMusic', label: 'Musique' })}`;
  sessionTools.appendChild(_mf);

  const _lf = document.createElement('div');
  _lf.className = 'vtt-loot-float';
  _lf.innerHTML = `
    <div class="vtt-loot-panel" id="vtt-loot-panel" data-open="0" style="display:none" role="dialog" aria-label="Butin d'aventure" aria-hidden="true"></div>
    <i class="vtt-session-pop-arrow" data-for="loot" hidden aria-hidden="true"></i>
    ${vttSessionDockButton({ key: 'loot', id: 'vtt-loot-trigger', action: '_vttToggleLoot', label: 'Butin', tipTitle: 'Butin d’aventure', tipDetail: 'Réserve du groupe', iconExtra: '<b class="vtt-session-dock-badge hot" hidden>0</b>' })}`;
  sessionTools.appendChild(_lf);

  const _ef = document.createElement('div');
  _ef.className = 'vtt-emote-float';
  _ef.innerHTML = `<div class="vtt-emote-picker" id="vtt-emote-picker" role="dialog" aria-label="Choisir une émote" aria-hidden="true"></div>
    <i class="vtt-session-pop-arrow" data-for="emote" hidden aria-hidden="true"></i>
    ${vttSessionDockButton({ key: 'emote', action: '_vttToggleEmotePicker', label: 'Émotes', tipTitle: 'Émotes', tipDetail: 'Maintiens E pour la roue' })}`;
  sessionTools.appendChild(_ef);
  _initEmoteGestures();     // gestes (maintien/glisser) + roue E + touches 1-8

  sessionTools.insertAdjacentHTML('beforeend', '<span class="vtt-session-dock-separator" aria-hidden="true"></span>');

  // Lanceur de dés LIBRE dans le dock d'outils : accessible sans sélectionner de
  // token (le MJ notamment n'a pas de token). Réutilise _vttToggleDice/_renderDicePanel.
  const _df = document.createElement('div');
  _df.className = 'vtt-dice-float';
  _df.innerHTML = `
    <div class="vtt-dice-panel" id="vtt-dice-panel" data-open="0" style="display:none" role="dialog" aria-label="Lanceur de dés" aria-hidden="true"></div>
    <i class="vtt-session-pop-arrow" data-for="dice" hidden aria-hidden="true"></i>
    ${vttSessionDockButton({ key: 'dice', id: 'vtt-dice-trigger', action: '_vttToggleDice', label: 'Dés', tipTitle: 'Lanceur de dés', tipDetail: 'Jets libres & compétences', primary: true })}`;
  sessionTools.appendChild(_df);
  const destroySessionDock = initVttSessionDock();
  VS.unsubs.push(destroySessionDock);
  _renderShortRest();
  _refreshMusicDockTrigger();
  void _ensureLootListener().then(() => { if (current()) _refreshLootDockTrigger(); });
  // Le lanceur affiche aussi les compétences du token courant (fusion « Jets »).
  setJetsBuilder(_vttBuildJetsBody);

  // Épinglage du panneau : la table vient d'être reconstruite → le panneau DOM est
  // fermé. On remet _slideOpen à zéro (sinon un état périmé après re-navigation
  // empêche la ré-ouverture) puis on ré-ouvre docké si la préférence est active.
  // Fiable sur rechargement complet ET sur simple re-navigation vers la table.
  _slideOpen = false;
  _slideInitialChatPending = true;
  if (_slidePinned && _journalFits()) _vttSlide('chat');
  syncChatTab();   // badge « Messages » de la table dès le montage
  _vttApplySlidePin();
  _vttApplyDistribution();
  _renderPageTabs();
  _renderTraySoon();
  const sceneReel = document.getElementById('vtt-scene-reel');
  const reelWheel = event => {
    const track = document.getElementById('vtt-reel-track');
    if (!track || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    event.preventDefault();
    track.scrollLeft += event.deltaY;
  };
  sceneReel?.addEventListener('wheel', reelWheel, { passive:false });
  if (sceneReel) VS.unsubs.push(() => sceneReel.removeEventListener('wheel', reelWheel));
  // NB : le lanceur de dés libre vit désormais dans le panneau « Jets » du
  // pupitre (vtt-inspector.js) — plus de puce flottante dédiée ici.
  document.addEventListener('keydown',_keyHandler, true);
  document.getElementById('vtt-img-input')?.addEventListener('change',e=>{
    const f=e.target.files?.[0]; if (f) _handleUpload(f); e.target.value='';
  });
  emotes.then(() => {
    if (current()) prepareEmoteWheel(current);
  }).catch(error => console.warn('[vtt] roue des émotes', error));
  loadSpellMatrices().then(m => {
    if (current()) _spellMatrices = m;
  }).catch(error => console.warn('[vtt] matrices', error));
  _loadConditionsOverrides().catch(error => console.warn('[vtt] états', error));
  // Abonnements + présence différés (cf. _vttScheduleListeners) : armés à la 1re
  // interaction ou après 2,5 s. `content` = #main-content, hôte des évènements.
  _vttScheduleListeners(content);
}

// [PRÉSENCE → vtt-presence.js]

// ═══════════════════════════════════════════════════════════════════
// [MINI-FICHE PERSONNAGE → vtt-mini-fiche.js]

PAGES.vtt=renderVttPage;


// Registre des actions pour le dispatcher data-vtt-fn
export const VTT_ACTIONS = {
  _vttTogglePocket,
  _vttOpenKeyboardHelp,
  _vttToolPanelToggle,
  _vttChooseSignal,
  _vttToolPanelClose,
  _vttStructureHelpToggle,
  _vttActBarCat,
  _vttSetSpellSlot,
  _vttUseSheetSpell,
  _vttAimOpt,
  _showActBar,
  _hideActBar,
  _vttToggleHudCollapse,
  _aimCancel,
  _vttToggleSessionLive,
  _vttToggleTheme: () => toggleTheme(),
  // Mode performance : bascule live (coupe les ombres des tokens + bride le DPR).
  // Persisté par client ; le joueur qui lag l'active et retrouve du FPS.
  _vttToggleLowFx: () => {
    setVttLowFx(!vttLowFx());
    const on = vttLowFx();
    try {
      window.Konva.pixelRatio = on ? 1 : vttCanvasPixelRatio(window.devicePixelRatio, navigator.deviceMemory, navigator.hardwareConcurrency);
      VS.stage?.getLayers?.().forEach(l => { try { l.getCanvas().setPixelRatio(window.Konva.pixelRatio); l.getHitCanvas?.()?.setPixelRatio(window.Konva.pixelRatio); } catch { /* couche sans canvas */ } });
    } catch (err) { console.warn('[vtt] changement de qualité graphique', err); }
    // Reconstruit tokens ET annotations : à l'activation, leurs ombres (shadowBlur,
    // très coûteuses sous Firefox) sont coupées au build ; à la désactivation, elles
    // reviennent. Puis balayage global du stage pour couper les ombres restantes.
    try { _renderAllTokens(); } catch (err) { console.warn('[vtt] rendu des tokens', err); }
    try { _renderAnnotLayer(); } catch (err) { console.warn('[vtt] rendu des annotations', err); }
    if (on) { try { _stripShadows(VS.stage); } catch (err) { console.warn('[vtt] retrait des ombres', err); } }
    VS.stage?.batchDraw?.();
    document.getElementById('vtt-root')?.toggleAttribute('data-vtt-lowfx', on);  // coupe les backdrop-filter (CSS)
    const b = document.querySelector('.vtt-tool-menu [data-vtt-fn="_vttToggleLowFx"]');
    if (b) { b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); }
    showNotif(on ? '⚡ Mode performance activé (ombres coupées, résolution bridée)' : 'Mode performance désactivé', 'success');
  },
  _vttToggleOrderPanel, _vttTurnClockMenu,
  _vttSlide,
  _vttToggleMessages: () => toggleChatDrawer(),
  _vttSlideClose,
  _vttSlidePin,
  _vttDistributionToggle,
  _vttDistributionClose,
  _vttDistributionPin,
  _vttDistributionSearch,
  _vttDistributionFilter,
  _vttPlacementView,
  _vttRevealPageTokens,
  _vttImproviser,
  _vttCloseImproviser,
  _vttImprovisedRandomName,
  _vttImprovisedIdentity,
  _vttImprovisedRole,
  _vttImprovisedCamp,
  _vttImprovisedTier,
  _vttImprovisedCount,
  _vttImprovisedVisibility,
  _vttAimImprovised,
  _vttPromoteImprovised,
  _vttBringOnlinePlayers,
  _vttRetryPlayers,
  _vttCancelRegiePlacement,
  _vttToggleRegiePlacementVisibility,
  _vttChooseParty,
  _vttPartyPick,
  _vttConfirmImprovised,
  _vttFinderOpen,
  _vttChatFilter, _vttChatEarlier, _vttChatSearch,
  _vttChatShowNew, _vttRevealChatEntry,
  _vttUndoDraw,
  _vttRedoDraw,
  _polyFinish,
  _invPickToggle,
  _invPickConfirm,
  _invPickCancel,
  _vttAiderClose,
  _vttAider,
  _vttSelfActionClose,
  _vttSelfAction,
  _vttShieldCancelAttack,
  _vttUndoAction,
  _vttLootOpenShop,
  _vttLibToggle,
  _closeActionModal,
  _closeDicePanel,
  _closeEmotePicker,
  _closeLootPanel,
  _closeMusicPanel,
  _closeShortRest,
  _mtBroadcast,
  _mtCancel,
  _mtClear,
  _mtClearLines,
  _mtDrawLine,
  _mtRefreshHud,
  _mtToggleTarget,
  _mtValidate,
  _vttAddBuffPrompt,
  _vttAddImageUrl,
  _vttAddPage,
  _vttAddSonUrl,
  _vttAddSoundToPlaylist,
  _vttCleanMissingSounds,
  _vttPlayAmbience,
  _vttPlayOneShot,
  _vttStopAmbience,
  _vttPlaylistCtxMenu,
  _vttMusicAddMenu,
  _vttMusicToolsMenu,
  _vttAdjBonus,
  _vttSetBonus,
  _vttAtkBonusReset,
  _vttAtkBonusStep,
  _vttAtkSimSet,
  _vttAtkSimToggle,
  _vttApplyAfflictions,
  _vttApplyDeplacement,
  _vttApplyEnchantBuffs,
  _vttBackToAtk,
  _vttBindDispatch,
  _vttBstDed,
  _vttBstNotes,
  _vttCancelAtk,
  _vttCleanGhostMembers,
  _vttClearAnnots,
  _vttClearBuffs,
  _vttClearReserveSummons,
  _vttConditionAdd,
  _vttConditionApply,
  _vttConditionConfig,
  _vttConditionConfigDo,
  _vttConditionConfigInput,
  _vttConditionEdit,
  _vttConditionEditSave,
  _vttConditionGlossary,
  _vttConditionRemove,
  _vttConditionSave,
  _vttUndoMove,
  _vttConfirmAddBuff,
  _vttSyncAddBuffRows,
  _vttConfirmAddPage,
  _vttConfirmEditPage,
  _vttPremiumInfo,
  _vttCourir,
  _vttCourirAndClose,
  _vttCreatSendLootToStash,
  _vttCreatSendGoldToStash,
  _vttLootMove,
  _vttLootMove1,
  _vttLootQtyEdit,
  _vttLootQtyStep,
  _vttLootRevealAll,
  _vttLootGoldEdit,
  _vttLootGoldCancel,
  _vttLootGoldOk,
  _vttLootGoldRemove,
  _vttLootGoldMove,
  _vttLootGoldSplit,
  _vttLootStashMenu,
  _vttLootTableMenu,
  _vttLootQaPick,
  _vttLootCataBack,
  _vttLootCataSel,
  _vttLootCataRar,
  _vttLootCataAdd,
  _vttLootBasketStep,
  _vttLootBasketRemove,
  _vttLootBasketClear,
  _vttLootBasketSend,
  _vttLootCreatureAll,
  _vttLootCreatureDraw,
  _vttLootSetMe,
  _vttCreateEnemy,
  _vttCreatePlaylist,
  _vttDeletePage,
  _vttDeletePlaylist,
  _vttDeleteSound,
  _vttDeleteToken,
  _vttDiceAddDie,
  _vttDiceBonusSet,
  _vttDiceBonusStep,
  _vttDiceChooseActor,
  _vttDiceClear,
  _vttDiceCmdInput,
  _vttDiceMode,
  _vttDiceRoll,
  _vttDiceRollTyped,
  _vttDiceSimSet,
  _vttDiceSimToggle,
  _vttDiceRerollHistory,
  _vttDiceSelectSkill,
  _vttDiceUseHistory,
  _vttDicePane,
  _vttDrawColor,
  _vttDrawShape,
  _vttDrawWidth,
  _vttDuplicateOnPage,
  _vttDuplicatePage,
  _vttDuplicateToken,
  _vttEditPage,
  _vttEditToken,
  _vttEnsureConditionsLoaded,
  _vttFilterDelegates,
  _vttSendEmote,
  _vttEmoteTab,
  _vttEmoteMenu,
  _vttEmotePickEmitter,
  _vttFogClearOps,
  _vttFogTool, _vttFogSetting, _vttFogTab, _vttTestSight,
  _vttFogUndo,
  _vttFogRedo,
  _vttImportGithubRelease,
  _vttInsTab,
  _vttInsFilterConditionPicker,
  _vttInsTogglePicker,
  _vttInsToggleManage,
  _vttInsPurge,
  _vttOpenSource,
  _vttSkillFilter,
  _vttSkillFilterClear,
  _vttSwitchCharacterBuild,
  _vttMyTeam,
  _vttInvokeMyToken,
  _vttKickPresence, _vttPresenceMenu,
  _vttLibDelFolder,
  _vttLibDelImg,
  _vttLibImportGithub,
  _vttLibImportMenu,
  _vttLibCleanDuplicates,
  _vttLibMoveMenu,
  _vttLibMoveRoot,
  _vttLibMoveTo,
  _vttLibMoveToAndClose,
  _vttLibNewFolder,
  _vttLibOpenFolder,
  _vttLibPlace,
  _vttLibSearch,
  _vttLibSearchClear,
  _vttLootAddItemToStash,
  _vttLootClaimEdit,
  _vttLootClaimSetChar,
  _vttLootClaimStep,
  _vttLootClaimSubmit,
  _vttLootClaimWithdraw,
  _vttLootClear,
  _vttLootCloseVote,
  _vttLootConfirmTake,
  _vttLootForceDistribute,
  _vttLootOpenVote,
  _vttLootRemoveLoot,
  _vttLootRemoveStash,
  _vttLootTakeSetChar,
  _vttLootTakeStep,
  _vttLootToggleTake,
  _vttMemberInfo,
  _vttMoveTokenAndReset,
  _vttMoveTokenToPage,
  _vttMsAddNote,
  _vttMsCompteAdd,
  _vttMsCompteDel,
  _vttMsSendGoldPicker,
  _vttMsConfirmSendGold,
  _vttMsConfirmSend,
  _vttMsCraft,
  _vttMsCraftAsk,
  _vttMsCraftCancel,
  _vttForgeOpen,
  _vttMsCraftSearch,
  _vttMsCraftClear,
  _vttMsConsumeItem,
  _vttMsDeleteItem,
  _vttMsRecycle,
  _vttMsDeleteNote,
  _vttMsEquip,
  _vttMsEquipPicker,
  _vttMsInvCat,
  _vttMsInvClear,
  _vttMsInvSearch,
  _vttMsSendPicker,
  _vttMsEditProgress,
  _vttMsLevelUp,
  _vttMsSetHp,
  _vttMsSetPm,
  _vttMsSetGarde,
  _vttMsSac,
  _vttMsPop,
  _vttMsToggleSpell,
  _vttMsSlotChange,
  _vttMsSortCat,
  _vttMsSortClear,
  _vttMsSortSearch,
  _vttMsTab,
  _vttMsEscape,
  _vttMsFocusSearch,
  _vttMsStyleToggle,
  _vttMsToggleCap,
  _vttMsToggleHistory,
  _vttMsToggleNote,
  _vttMsUnequip,
  _vttMsUnequipAll,
  _vttMusicNext,
  _vttMusicPrev,
  _vttMoveTurnOrder,
  _vttNextActiveTurn,
  _vttToggleLoop,
  _vttNextRound,
  _vttSetTurnTimer,
  _vttNoop,
  _vttOpenTokenDelegatesModal,
  _vttPickElement,
  _vttPickEmote,
  _vttPageFolderToggle,
  _vttPageFolderFilter,
  _vttPageFoldersMenu,
  _vttPageFolderRename,
  _vttPageMenu,
  _vttPageMoveMenu,
  _vttMovePageToFolder,
  _vttPageSearch,
  _vttPageSearchClear,
  _vttReelFolder,
  _vttReelFolderMenu,
  _vttReelToggle,
  _vttReelAll,
  _vttSceneStep,
  _vttScenePopoverSearch,
  _vttOpenSceneFromPopover,
  _vttRegieMenu,
  _vttPgDimensions,
  _vttPgFogMode,
  _vttPgPreset,
  _vttPgSwap,
  _vttPgToggleFit,
  _vttAddPageImages,
  _vttReplacePageMap,
  _vttSceneDraftSearch,
  _vttSceneDraftFolder,
  _vttSceneDraftImportMenu,
  _vttSceneDraftAddUrl,
  _vttSceneDraftImportGithub,
  _vttSceneDraftNewLibraryFolder,
  _vttSceneDraftCleanLibrary,
  _vttSceneDraftName,
  _vttSceneDraftPageFolder,
  _vttSceneDraftDimension,
  _vttSceneDraftPick,
  _vttSceneDraftSwap,
  _vttConfirmSceneFromLibrary,
  _vttPickOpt,
  _vttPlColorSelect,
  _vttPlace,
  _vttPlaceFromBestiary,
  _vttPlayPlaylist,
  _vttPlaySound,
  _vttPreview,
  _vttRemoveBuff,
  _vttRemoveSoundFromPlaylist,
  _vttRemoveTokenDelegate,
  _vttRenderDelegateModalBody,
  _vttReserveFilter,
  _vttReserveLayout,
  _vttReservePick,
  _vttReserveCard,
  _vttReserveClearPicked,
  _vttReservePlacePicked,
  _vttPlaceOnlineReserve,
  _vttResetTurn,
  _vttResolveArg,
  _vttRetireMyToken,
  _vttRetireToken,
  _vttRollAttack,
  _vttAtkSetElement,
  _vttAtkToggleFavElement,
  _vttSetWeaponTechnique,
  _vttRollSkill,
  _vttSaveStats,
  _vttSeek,
  _vttSelectFromTray,
  _vttSelectMiniChar,
  _vttSendToPage,
  _vttWithdrawPage,
  _vttSendAndBring,
  _vttAdjustVital,
  _vttSetHp,
  _vttSetImgbbKey,
  _vttSetMode,
  _vttSetActiveTurn,
  _vttSetPm,
  _vttSetRollMode,
  _vttShortRestCancel,
  _vttShortRestForce,
  _vttShortRestResetCount,
  _vttShortRestSetMax,
  _vttShortRestUnvote,
  _vttShortRestVote,
  _vttSortCibles,
  _vttSortDmgFormula,
  _vttSortSoinFormula,
  _vttSpellMods,
  _vttStopMusic,
  _vttSwitchPage,
  _vttTimerLabel,
  _vttTimerReset,
  _vttTimerToggle,
  _vttWeatherToggle,
  _vttSetWeather,
  _vttToggleCombat,
  _vttToggleDice,
  _vttToggleDrawFill, _vttToggleDrawDash,
  _vttToggleEmotePicker,
  _vttToggleFav,
  _vttToggleFog,
  _vttToggleVisionUnlimited,
  _vttSetLockVisibility,
  _vttToggleLogDetail,
  _vttToggleLoot,
  _vttToggleMapMode,
  _vttToggleMiniSheet,
  _vttToggleMsSort,
  _vttToggleMusic,
  _vttToggleMusicPause,
  _vttToggleNpc,
  _vttToggleOff,
  _vttToggleOn,
  _vttToggleRollHidden,
  _vttToggleShortRest,
  _vttToggleTokenDelegate,
  _vttToggleTurnFlag,
  _vttFinishTurn,
  _vttToggleVisible,
  _vttTokenBonus,
  _vttTokenResetBonus,
  _vttCenterOnMyToken,
  _vttTool,
  _vttTrackerFocus,
  _vttTrayClearSearch,
  _vttTraySearch,
  _vttBstSearch,
  _vttBstClearSearch,
  _vttTrayTab,
  _vttTriggerConcentrationSave,
  _vttUploadClick,
  _zoneCancel,
  _zoneClear,
  _zoneRotate,
  _zoneUndoLast,
  _zoneUpdatePreview,
  _zoneValidate,
  _selfMoveCancel,
  _vttChatReply,
  _vttChatReplyCancel,
  _vttCreatePlaylistConfirm,
  _vttMusicToggleHideTitle,
  _vttMusicToggleSoundTitle,
  _vttMusicSelectRail,
  _vttRenamePlaylistConfirm,
  _vttDiceRemoveDie,
  _vttMsAddXp,
  _vttSendChat,
  _vttSoundCtxMenu,
};

registerActions({
  _vttFilterDelegates:     (el)  => _vttFilterDelegates(el.dataset.tokenId, el.value),
  _vttToggleTokenDelegate: (btn) => _vttToggleTokenDelegate(btn.dataset.tokenId, btn.dataset.uid2),
  _vttCleanGhostMembers:   ()    => _vttCleanGhostMembers(),
  _vttDelegClose:          ()    => closeModalDirect(),
  _vttConditionConfig:     ()    => _vttConditionConfig(),
  _ouvrirGestionEmotes:    ()    => _ouvrirGestionEmotes(),
});
