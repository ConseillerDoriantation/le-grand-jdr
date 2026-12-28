// ══════════════════════════════════════════════
// characters.js — Point d'entrée mince
// Toute la logique est dans assets/js/features/characters/
// ══════════════════════════════════════════════
import { isTypingTarget } from '../shared/typing-target.js';
import { STATE } from '../core/state.js';
import { updateInCol } from '../data/firestore.js';
import { _esc, _norm, _searchIncludes, loadingHtml, plural } from '../shared/html.js';
import { charSession, charTabGuard, isSheetOverview } from '../shared/char-session.js';
import { characterPortraitContent } from '../shared/portraits.js';
import { openImageLightbox } from '../shared/image-lightbox.js';
import { characterOriginalPhotoFor } from '../shared/character-media.js';
import {
  loadCharacterPortraits, getCachedCharacterPortraits, removeCharacterPortrait,
  reorderCharacterPortraits, CHARACTER_PORTRAITS_MAX,
} from '../shared/character-portraits.js';
import { avatarSrcOf } from '../shared/avatar.js';
import {
  applyActiveBuild, buildProjectionPatch, createBuild, deleteBuild,
  getActiveBuild, normalizeCharacterBuilds, patchBuildLocally, renameBuild, saveBuildPatch, switchBuild,
} from '../shared/character-builds.js';
import {
  getMod, calcCA, calcVitesse, calcDeckMax, calcPVMax, calcPMMax,
  calcOr, calcPalier, pct, getItemStatBonus, getItemEffectText,
  sortCharactersForDisplay, modStr, ITEM_STAT_BY_FULL, masteryMatches,
} from '../shared/char-stats.js';
import { weaponDisciplines, weaponProgressHtml } from './characters/weapon-progress.js';
import { chooseWeaponSpecialty } from '../shared/weapon-techniques.js';
import { talentStatus } from '../shared/character-talents.js';
import { sheetBreakdown } from './characters/breakdown.js';
import { currentFlyout, closeFlyout, placeFlyout, toggleSheetFlyout } from './characters/flyout.js';
import { getDeckUsage } from '../shared/spell-deck.js';
import { recordRecentNavigation } from '../shared/recent-navigation.js';
import { getRecentCharacterIds, pickRecentCharacters, rememberRecentCharacter } from '../shared/recent-characters.js';
import { openCharacterRecipeBook } from './recipes.js';

import { canControlCharacter, getCharacterById, getVisibleCharacters } from '../shared/character-state.js';
import { controlRelay } from '../shared/control-relay.js';
import { sheetOverviewHtml, unspentStatPoints, inspectOverview, mountOverview } from './characters/overview.js';
import { prepared, spellKey } from './characters/overview-spell.js';
import { openSheetFinder } from './characters/finder.js';
import { lsJson } from '../shared/local-storage.js';
// ── Sous-modules ─────────────────────────────────────────────────────────────
import {
  loadCombatStyles,
  detectCombatStyle,
  openCombatStylesAdmin,
  openDamageTypesAdmin,
  _weaponFormats,
  _techniqueConditions,
  _getTraits,
  getEquippedInventoryIndexMap,
  getArmorTypeMeta,
  getArmorSetChipText,
  getArmorSetData,
  getMainWeapon,
  getWeaponToucherParts,
  getWeaponDegatsParts,
} from './characters/data.js';
import { getArmorSetDefinition, armorSetAppliedTiers } from '../shared/armor-set-settings.js';

import { toggleCharElement, setFavoriteElement } from './characters/combat.js';
import {
  renderCharLedger,
  _csV3LedgerSetSearch, _csV3LedgerSetKind, _csV3LedgerMore,
  ledgerSetMode, ledgerCommit, ledgerToggleRow, ledgerSaveEntry, ledgerDeleteEntry,
  ledgerSetSource, ledgerInputAmount, ledgerInputReason, ledgerInputDate,
  ledgerSetRecipient, ledgerSetSuggestion, ledgerFindRecipient, ledgerStartBalance,
  ledgerClearSearch, ledgerClearFilters, ledgerSetEditSign, ledgerEditInput,
  openLedgerMode,
} from './characters/ledger.js';
import { renderCharCapacites } from './characters/capacites.js';
import {
  renderCharJournal, getCurrentJournalSub,
  bindJournal, releaseJournal, _csJournalFilter, _csJournalRead,
  _csV3JournalSub, _csV3ToggleNote, _csV3AddNote, _csV3DeleteNote,
  _csV3SaveOpenNote, _csV3CloseNote,
  _csV3AddRelation, _csRelCloseAdd, _csRelSearch, _csRelAddSearch, _csRelLinkSearch,
  _csRelRetry, _csRelReset, _csRelFilter, _csRelSort, _csRelToggle,
  _csRelSetLevel, _csRelLabels, _csRelSuggestion, _csRelFieldInput, _csRelFieldBlur,
  _csRelDelete, _csRelPick, _csRelRespond, _csRelPickFree, _csRelLink,
} from './characters/journal.js';
import {
  renderCharProfilV3, bindCharProfilV3, releaseCharProfil, profileActions, profileRadarHtml,
} from './characters/profil.js';

import {
  openSellInvModal, sellInvItemBulk,
  openDeleteInvModal, deleteInvItemBulk,
  openSendInvModal, sendInvItem,
  openSendGoldModal, sendGold,
  addInvItem, saveInvItemFromShop,
  editInvItem, saveInvItem,
  saveInvPersonalLine,
  openInventoryHistoryModal,
  damageSources, ensureInventoryCatalog, isInventoryCatalogReady, renderCharInventaire, sheetInventoryEntries, focusInventoryItem,
  hydrateSheetArt, sheetItemImage,
} from './characters/inventory.js';
import { openCreateItemModal } from './characters/item-forge.js';
import { RARETE_NAMES, _rareteColor } from '../shared/rarity.js';
import {
  getEquipmentSlots,
  getPrimaryWeaponSlotId,
  getSecondaryWeaponSlotId,
  equipmentSlotAcceptsItem,
} from '../shared/equipment-slots.js';
import { weaponHands } from '../shared/weapon-family.js';

import { editEquipSlot } from './characters/equipment.js';

import {
  toggleNote, addNote, editNoteTitle, saveNote, deleteNote,
  refreshOrDisplay,
  addCompteRow, deleteCompteRow, saveCompteField,
  addMaitrise, editMaitrise, saveMaitrise, deleteMaitrise,
  previewXpBar, saveXpDirect, addXpDelta,
  allocStatPoint, addXpFromInput, levelUpChar, adjVitalBase, toggleCompteHist,
  openProfilImageUpload, removeProfilImage,
  STATS_KEYS,
} from './characters/tabs.js';
import { registerActions } from '../core/actions.js';
// URL de la fiche : #characters/<idPerso>/<onglet> — permet le clic molette sur
// un onglet (nouvel onglet navigateur sur CE perso) et le partage d'un lien direct.
import { getRouteSub, setRouteSub } from '../shared/route.js';
import {
  captureViewContext,
  restoreViewContextAfterRender,
} from '../shared/view-context.js';

import {
  inlineEditText, inlineEditNum, inlineEditChip,
  inlineEditStatFromCard, inlineEditStat, saveSheetStats,
} from './characters/inline-edit.js';

import {
  adjustStat, editVitalCurrent, syncVitalDisplay,
  toggleSort, toggleQuete, deleteQuete,
  duplicateSort, setSortValidation,
  deleteSort, deleteChar, createNewChar,
  addQuete,
} from './characters/forms.js';

import { openCharExportMenu } from './characters/export.js';

import { loadDamageTypes, getDamageTypeRules, getMagicTypes } from '../shared/damage-types.js';
import { getAttackMissEffect } from '../shared/damage-type-rules.js';
import { resolveWeaponDamageContext } from '../shared/weapon-damage-context.js';
import { combatStyleRuleLabels } from '../shared/combat-styles.js';
import { makeSortable } from '../shared/sortable-helper.js';
import { showNotif, notifySaveError } from '../shared/notifications.js';
import { signedNumber as signed, textColor, formatGold } from '../shared/format.js';

// Onglet Sorts : spells.js et ses dépendances absentes du reste de la fiche
// (7 fichiers, ≈ 390 Ko bruts) chargés à sa première
// ouverture, pas à l'affichage de la fiche (onglet par défaut : Combat).
// Sans effet de bord : l'hôte du moteur de sorts (perso ou PNJ) est réglé au rendu
// de l'onglet. Les actions addSort/editSort appartiennent à spells.js (registerActions).
let _spellsMod = null;
let _spellsLoading = null;
function _loadSpells() {
  _spellsLoading ||= import('./characters/spells.js').then(
    m => (_spellsMod = m),
    err => { _spellsLoading = null; throw err; },  // nouvel essai au prochain rendu
  );
  return _spellsLoading;
}

// Caches partagés Phase 2 — chargés à la demande au 1er affichage Combat
const _combatTabCache = { styles: null, dmgTypes: null };
let _combatTabUi = { charId: '', open: null };

// Palette d'auras — constante partagée par renderCharSheet et setCharAura
const AURA_PALETTE = {
  blue: '#4f8cff', arcane: '#9d6fff', crimson: '#ff5a7e',
  gold: '#e8b84b', emerald: '#22c38e', ember: '#ff9544',
};
const CHARACTER_LIFE_STATUSES = Object.freeze({
  alive: { label: 'En vie' },
  dead: { label: 'Mort' },
  other: { label: 'Autre' },
});
const _auraColor = (key) => AURA_PALETTE[key] || AURA_PALETTE.blue;
const _charBlurActions = {};
let _charCalcPopover = null;
let _charCalcAnchor = null;
const _identityUi = {
  charId: null,
  popover: null,
};

function _identityStateFor(c) {
  if (_identityUi.charId !== c?.id) {
    _identityUi.charId = c?.id || null;
    _identityUi.popover = null;
  }
  return _identityUi;
}

function _characterLifeStatus(c) {
  const raw = _norm(c?.lifeStatus || 'alive');
  if (['dead', 'mort', 'morte', 'decede', 'decedee'].includes(raw)) return 'dead';
  if (['other', 'autre'].includes(raw)) return 'other';
  return 'alive';
}

const _calcRow = (label, value, detail = '') => `
  <div class="cs-calc-row">
    <div><span>${_esc(label)}</span>${detail ? `<small>${_esc(detail)}</small>` : ''}</div>
    <strong>${_esc(String(value))}</strong>
  </div>`;

function _closeCharCalculationPopover() {
  if (_charCalcAnchor) _charCalcAnchor.classList.remove('is-open');
  if (_charCalcPopover) _charCalcPopover.remove();
  _charCalcPopover = null;
  _charCalcAnchor = null;
  document.removeEventListener('pointerdown', _onCharCalcOutside, true);
  document.removeEventListener('keydown', _onCharCalcKeydown, true);
  window.removeEventListener('resize', _positionCharCalculationPopover);
  window.removeEventListener('scroll', _positionCharCalculationPopover, true);
}

function _onCharCalcOutside(event) {
  if (_charCalcPopover?.contains(event.target) || _charCalcAnchor?.contains(event.target)) return;
  _closeCharCalculationPopover();
}

function _onCharCalcKeydown(event) {
  if (event.key === 'Escape') _closeCharCalculationPopover();
}

function _positionCharCalculationPopover() {
  if (!_charCalcPopover || !_charCalcAnchor) return;
  const gap = 10;
  const pad = 10;
  const anchorRect = _charCalcAnchor.getBoundingClientRect();
  const popRect = _charCalcPopover.getBoundingClientRect();
  const maxLeft = Math.max(pad, window.innerWidth - popRect.width - pad);
  const centered = anchorRect.left + anchorRect.width / 2 - popRect.width / 2;
  const left = Math.min(maxLeft, Math.max(pad, centered));
  const below = anchorRect.bottom + gap;
  const above = anchorRect.top - popRect.height - gap;
  const top = below + popRect.height <= window.innerHeight - pad
    ? below
    : Math.max(pad, above);
  const arrowLeft = Math.min(popRect.width - 18, Math.max(18, anchorRect.left + anchorRect.width / 2 - left));

  _charCalcPopover.style.left = `${left}px`;
  _charCalcPopover.style.top = `${top}px`;
  _charCalcPopover.style.setProperty('--calc-arrow-left', `${arrowLeft}px`);
  _charCalcPopover.classList.toggle('is-above', top < anchorRect.top);
}

function _showCharCalculationPopover(anchor, { title, result, rows, note }) {
  const wasOpenOnSameAnchor = _charCalcAnchor === anchor && _charCalcPopover;
  _closeCharCalculationPopover();
  if (wasOpenOnSameAnchor) return;

  const popover = document.createElement('div');
  popover.className = 'cs-calc-popover';
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', title);
  popover.innerHTML = `
    <div class="cs-calc-popover-head">
      <div>
        <span>Calcul</span>
        <strong>${_esc(title)}</strong>
      </div>
      <button type="button" class="cs-calc-popover-close" aria-label="Fermer" data-calc-popover-close>×</button>
    </div>
    <div class="cs-calc-modal">
      <div class="cs-calc-result"><span>Valeur finale</span><strong>${_esc(String(result))}</strong></div>
      <div class="cs-calc-rows">${rows}</div>
      ${note ? `<p class="cs-calc-note">${_esc(note)}</p>` : ''}
    </div>`;

  document.body.appendChild(popover);
  _charCalcPopover = popover;
  _charCalcAnchor = anchor;
  anchor.classList.add('is-open');
  popover.querySelector('[data-calc-popover-close]')?.addEventListener('click', _closeCharCalculationPopover);
  _positionCharCalculationPopover();
  setTimeout(() => {
    document.addEventListener('pointerdown', _onCharCalcOutside, true);
    document.addEventListener('keydown', _onCharCalcKeydown, true);
    window.addEventListener('resize', _positionCharCalculationPopover);
    window.addEventListener('scroll', _positionCharCalculationPopover, true);
  }, 0);
}

function _weaponForSlot(c, slot = getPrimaryWeaponSlotId()) {
  const raw = c?.equipement?.[slot] || {};
  return slot === getPrimaryWeaponSlotId() && !raw.nom ? getMainWeapon(c) : raw;
}

function _computeCharCalculation(btn) {
  const c = getCharacterById(btn.dataset.id) || charSession.getCurrentChar();
  if (!c) return null;

  const type = btn.dataset.calc;
  let title = 'Détail du calcul';
  let result = '';
  let rows = '';
  let note = '';
  if (type?.startsWith('weapon-')) {
    const slot = btn.dataset.slot || getPrimaryWeaponSlotId();
    const item = _weaponForSlot(c, slot);
    const fallback = item.statAttaque === 'dexterite'
      ? 'dexterite'
      : item.statAttaque === 'intelligence' ? 'intelligence' : 'force';
    if (!item?.nom) return null;

    if (type === 'weapon-touch') {
      const parts = getWeaponToucherParts(c, item, fallback);
      title = `Toucher · ${item.nom}`;
      result = parts.roll;
      rows = parts.statLabel
        ? [
            _calcRow('Jet de base', '1d20'),
            _calcRow(`Modificateur de ${parts.statLabel}`, modStr(parts.statMod || 0)),
            _calcRow('Bonus de set', modStr(parts.setBonus || 0)),
          ].join('')
        : [
            _calcRow('Jet défini par l’arme', item.toucher || parts.roll),
            _calcRow('Bonus de set', modStr(parts.setBonus || 0)),
          ].join('');
      note = `Arme équipée en ${slot}.`;
    } else if (type === 'weapon-damage') {
      const parts = getWeaponDegatsParts(c, item, fallback);
      title = `Dégâts · ${item.nom}`;
      result = parts?.roll || '—';
      rows = parts ? [
        _calcRow('Dés de l’arme', item.degats),
        _calcRow(`Modificateur · ${parts.statLabel}`, modStr(parts.statMod || 0)),
        _calcRow('Maîtrise', modStr(parts.maitriseBonus || 0)),
      ].join('') : _calcRow('Dégâts', 'Aucun');
      note = 'La maîtrise utilisée est la meilleure maîtrise compatible avec cette arme.';
    } else {
      title = `Portée · ${item.nom}`;
      result = item.portee || '1 case';
      rows = [
        _calcRow('Portée de l’arme', item.portee || '1 case'),
        _calcRow('Source', item.nom, slot),
      ].join('');
      note = 'Les sorts utilisant la portée de l’arme reprennent cette valeur, sauf réglage propre au sort.';
    }
  } else {
    return null;
  }

  return { title, result, rows, note };
}

function openCharCalculation(btn) {
  const data = _computeCharCalculation(btn);
  if (data) _showCharCalculationPopover(btn, data);
}

const flyClose = '<button type="button" class="cs-fly-close" data-fly-close aria-label="Fermer"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M6 18 18 6"/></svg></button>';

function _calcContent(c, key, d) {
  const canEdit = canControlCharacter(c);
  const base = d.baseField ? `<div class="cs-source">
    <span>Base ${key.toUpperCase()}</span>
    ${canEdit ? `<div class="cs-source-adjust">
      <button type="button" aria-label="Diminuer la base" data-action="_adjVitalBase" data-id="${_esc(c.id)}" data-field="${d.baseField}" data-delta="-1">−</button>
      <input type="number" value="${d.baseValue}" min="1" max="999" inputmode="numeric" aria-label="Base ${key.toUpperCase()}" data-change="changeSheetBase" data-id="${_esc(c.id)}" data-field="${d.baseField}">
      <button type="button" aria-label="Augmenter la base" data-action="_adjVitalBase" data-id="${_esc(c.id)}" data-field="${d.baseField}" data-delta="1">+</button>
    </div>` : `<b>${d.baseValue}</b>`}
  </div>` : '';
  return `<header>${d.score ? '' : sheetGlyph(key)}<h3>${_esc(d.title)}</h3>${flyClose}</header>
    ${d.formula ? `<p class="cs-source-rule">${_esc(d.formula)}</p>` : ''}
    ${base}
    <div class="cs-source-list">${_sourceRows(d)}</div>
    <div class="cs-source-total"><span>${d.totalLabel}</span><b>${_esc(d.result)}</b></div>
    ${d.score && canEdit ? '<footer><button type="button" data-action="sheetScoreAdjust">Ajuster les caractéristiques</button></footer>' : ''}
    ${d.note ? `<small>${_esc(d.note)}</small>` : ''}
    ${key === 'or' && canEdit ? `<footer>
      <button type="button" data-action="openIdentityLedger" data-id="${_esc(c.id)}" data-mode="add">Ajouter</button>
      <button type="button" data-action="openIdentityLedger" data-id="${_esc(c.id)}" data-mode="sub">Retirer</button>
      <button type="button" data-action="openIdentityLedger" data-id="${_esc(c.id)}" data-mode="send">Envoyer</button>
    </footer>` : ''}`;
}

function _sourceRows(d) {
  return d.rows.map(item => `<div class="cs-source"><span>${_esc(item.label)}</span><b>${_esc(String(item.value))}</b></div>`).join('');
}

function toggleCharDerivative(btn) {
  const key = btn.dataset.calc;
  const c = charSession.getCurrentChar();
  if (!c || c.id !== btn.dataset.id) return;
  const d = sheetBreakdown(c, key);
  if (!d) return;
  _closeIdentityPopover();
  const panel = toggleSheetFlyout(btn.matches('.prep-cap') ? '.prep-cap' : `:is(#cs-sidebar,#cs-stats-banner) [data-calc="${key}"]`, {
    id:'cs-brk-panel', label:d.title, html:_calcContent(c, key, d),
  });
  if (!panel) return;
  panel.dataset.calc = key;
  panel.dataset.id = c.id;
  const input = panel.querySelector('input');
  if (input) {
    input.addEventListener('focus', () => input.select());
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
      if (e.key === 'Escape') input.value = input.defaultValue;
    });
  }
  placeFlyout();
}

function _syncCalc(c) {
  const panel = currentFlyout();
  if (!panel?.dataset.calc || panel.dataset.id !== c?.id) return;
  const d = sheetBreakdown(c, panel.dataset.calc);
  const input = panel.querySelector('input');
  if (input) {
    if (!canControlCharacter(c)) { closeFlyout(); return; }
    if (input !== document.activeElement) input.value = d.baseValue;
    input.defaultValue = d.baseValue;
  }
  panel.querySelector('.cs-source-list').innerHTML = _sourceRows(d);
  panel.querySelector('.cs-source-total b').textContent = d.result;
  placeFlyout();
}

async function _changeSheetBase(el) {
  const c = getCharacterById(el.dataset.id);
  const field = el.dataset.field;
  if (!c || !canControlCharacter(c) || !['pvBase','pmBase'].includes(field)) return;
  const before = parseInt(c[field],10) || 10;
  const desired = el.dataset.delta ? before + Number(el.dataset.delta) : parseInt(el.value, 10);
  const value = Number.isFinite(desired) ? Math.min(999, Math.max(1, desired)) : before;
  if (el.tagName === 'INPUT') el.value = value;
  if (value === before) return;
  const pending = saveBuildPatch(c.id, c, { [field]:value });
  const buildId = c.activeBuildId;
  const refresh = () => {
    const current = charSession.getCurrentChar();
    if (current?.id === c.id && current.activeBuildId === buildId && STATE.currentPage === 'characters') {
      _rerenderIdentity(current);
    }
  };
  refresh();
  try { await pending; }
  catch (error) {
    const latest = getCharacterById(c.id);
    if (latest?.activeBuildId === buildId && latest[field] === value) {
      patchBuildLocally(latest, { [field]:before });
      refresh();
    }
    notifySaveError(error);
  }
}

function registerCharBlurActions(map) { Object.assign(_charBlurActions, map); }
document.addEventListener('focusout', (event) => {
  const el = event.target?.closest?.('[data-blur]');
  if (!el) return;
  const handler = _charBlurActions[el.dataset.blur];
  if (handler) handler(el, event);
}, true);

// ══════════════════════════════════════════════
// SÉLECTION
// ══════════════════════════════════════════════
function selectChar(id) {
  _closeCharPicker();
  const c = getCharacterById(id, null);
  if (!c || !canControlCharacter(c)) {
    showNotif('Cette fiche n’est plus disponible.', 'error');
    return;
  }
  renderCharSheet(c, charSession.getCurrentCharTab() || 'apercu');
}

function _adminOwnerKey(c = {}) {
  return c.uid ? `uid:${c.uid}` : `owner:${c.ownerPseudo || 'unknown'}`;
}

function _characterOwnerMeta(c = {}) {
  const profile = c.uid ? (STATE.adventure?.memberProfiles?.[c.uid] || {}) : {};
  return {
    label: profile.pseudo || c.ownerPseudo || profile.email || (c.uid ? 'Compte lié' : 'Sans compte'),
    avatar: avatarSrcOf(profile),
  };
}

// ══════════════════════════════════════════════
// RENDER PRINCIPAL
// ══════════════════════════════════════════════
// ══════════════════════════════════════════════════════════════════════════════
// V3 — Tabs simplifiés (6 onglets) selon HANDOFF_Claude_Code.md
//   combat · sorts · inv · compte · journal · profil
// On garde le legacy resolveTab pour la rétro-compat des liens entrants.
// ══════════════════════════════════════════════════════════════════════════════
const V3_TABS = ['combat', 'capacites', 'sorts', 'inv', 'compte', 'journal', 'profil'];
const V3_TAB_REMAP = {
  // anciens → nouveaux
  equipement: 'combat',
  maitrises:  'combat',
  carac:      'combat',
  inventaire: 'inv',
  notes:      'journal',
  quetes:     'journal',
};

function _characterRouteSub(charId, tab) {
  const [routeCharId, routeTab, routeMode] = getRouteSub('characters').split('/');
  if (tab === 'sorts' && routeCharId === charId && routeTab === 'sorts'
    && ['grimoire', 'prepare'].includes(routeMode)) {
    return `${charId}/sorts/${routeMode}`;
  }
  return `${charId}/${tab}`;
}

function _resolveV3Tab(raw) {
  if (isSheetOverview(raw) || V3_TABS.includes(raw)) return raw;
  return V3_TAB_REMAP[raw] || 'combat';
}


// Couleur d'aura effective : couleur perso (hex libre) sinon preset nommé.
function _auraHex(c) {
  const cust = (c?.auraColor || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(cust) ? cust : _auraColor(c?.aura);
}
// Convertit une couleur hex aura (#rrggbb) + intensité en variables CSS.
function _auraVars(hexCol, intensity = 1) {
  const r = parseInt(hexCol.slice(1,3),16);
  const g = parseInt(hexCol.slice(3,5),16);
  const b = parseInt(hexCol.slice(5,7),16);
  const k = Math.max(0.3, Math.min(2, intensity || 1));
  const a = (base) => Math.min(0.96, base * k).toFixed(3);
  return {
    aura:       hexCol,
    auraGlow:   `rgba(${r},${g},${b},${a(0.14)})`,
    auraSoft:   `rgba(${r},${g},${b},${a(0.07)})`,
    auraBd:     `rgba(${r},${g},${b},${a(0.55)})`,
    auraStrong: `rgba(${r},${g},${b},${a(0.85)})`,
    auraSh:     `0 0 ${Math.round(38*k)}px rgba(${r},${g},${b},${a(0.28)})`,
  };
}
// Chaîne de variables CSS d'aura posée sur la racine .cs-v3 (toute la feuille en hérite).
function _auraStyleVars(c) {
  const v = _auraVars(_auraHex(c));
  return `--aura:${v.aura};--aura-glow:${v.auraGlow};--aura-soft:${v.auraSoft};--aura-border:${v.auraBd};--aura-strong:${v.auraStrong};--aura-shadow:${v.auraSh}`;
}
// Réapplique les variables d'aura en direct (sans re-render complet) + états actifs du picker.
function _applyAuraVars(c) {
  if (charSession.getCurrentChar()?.id !== c.id) return;
  const root = document.querySelector('#char-sheet-area .cs-v3');
  if (root) {
    const v = _auraVars(_auraHex(c));
    root.style.setProperty('--aura',        v.aura);
    root.style.setProperty('--aura-glow',   v.auraGlow);
    root.style.setProperty('--aura-soft',   v.auraSoft);
    root.style.setProperty('--aura-border', v.auraBd);
    root.style.setProperty('--aura-strong', v.auraStrong);
    root.style.setProperty('--aura-shadow', v.auraSh);
  }
  const side = document.getElementById('cs-sidebar');
  if (side) side.setAttribute('data-aura', c.auraColor ? 'custom' : (c.aura || 'blue'));
  const isCustom = !!c.auraColor;
  document.querySelectorAll('.aura-dot:not(.aura-dot--custom)').forEach(d =>
    d.classList.toggle('active', !isCustom && d.dataset.auraKey === (c.aura || 'blue')));
  document.querySelector('.aura-dot--custom')?.classList.toggle('active', isCustom);
  document.querySelectorAll('.ids-aura button[data-aura-key]').forEach(dot => {
    const active = !isCustom && dot.dataset.auraKey === (c.aura || 'blue');
    dot.classList.toggle('active', active);
    dot.setAttribute('aria-pressed', String(active));
  });
  const custom = document.querySelector('.ids-aura .ids-dot.custom');
  if (custom) {
    custom.classList.toggle('active', isCustom);
    custom.style.setProperty('--dot-c', _auraHex(c));
    custom.querySelector('input').value = _auraHex(c);
  }
}

// Raccourcis du bandeau : les dernières fiches ouvertes, hors fiche affichée.
const RECENT_SWITCH_MAX = 5;

// Vivants d'abord, morts en fin de liste (portraits grisés) : on les cherche rarement.
const _aliveFirst = list => [
  ...list.filter(c => _characterLifeStatus(c) !== 'dead'),
  ...list.filter(c => _characterLifeStatus(c) === 'dead'),
];

// Groupes du trombinoscope en vue MJ : un par compte propriétaire, avec le profil
// du joueur (image + pseudo). Les persos sans compte rattaché ferment la liste.
function _charOwners(chars) {
  const profiles = STATE.adventure?.memberProfiles || {};
  const map = new Map();
  chars.forEach(c => {
    const key = _adminOwnerKey(c);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(c);
  });
  return [...map.entries()].map(([key, list]) => {
    const uid = key.startsWith('uid:') ? key.slice(4) : '';
    const profile = uid ? (profiles[uid] || {}) : {};
    const sorted = sortCharactersForDisplay(list);
    return {
      key, uid, profile, chars: _aliveFirst(sorted), count: sorted.length,
      label: profile.pseudo || sorted[0]?.ownerPseudo || profile.email || (uid ? 'Compte lié' : 'Sans compte'),
    };
  }).sort((a, b) => Number(!a.uid) - Number(!b.uid) || a.label.localeCompare(b.label, 'fr'));
}

// Portrait cliquable (trombinoscope et raccourcis récents). Clic : afficher la
// fiche en gardant l'onglet courant. Clic molette ou Ctrl+clic : l'ouvrir dans un
// nouvel onglet du navigateur (data-nav-sub, comme les onglets de la fiche).
function _charSwitchTileHtml(ch, activeCharId, { recent = false, ownerLabel = '', tab = 'combat' } = {}) {
  const name = ch.nom || 'Sans nom';
  const dead = _characterLifeStatus(ch) === 'dead';
  const active = ch.id === activeCharId;
  const meta = [`Niv.${ch.niveau || 1}`, ch.classe, ownerLabel, dead ? 'Mort' : ''].filter(Boolean).join(' · ');
  const search = recent ? '' : ` data-search="${_esc(_norm([name, ch.classe, ch.race, ownerLabel].filter(Boolean).join(' ')))}"`;
  return `<button type="button" class="${recent ? 'cs-charpick-recent' : 'cs-roster-tile'}${active ? ' active' : ''}${dead ? ' is-dead' : ''}"
    data-action="selectChar" data-id="${_esc(ch.id)}"
    data-nav-page="characters" data-nav-sub="${_esc(`${ch.id}/${tab}`)}"${search}
    style="--av-c:${_auraHex(ch)}" title="${_esc(`${name} — ${meta}`)}"${recent ? ` aria-label="${_esc(`Afficher ${name}`)}"` : ''}${active ? ' aria-current="true"' : ''}>
    <span class="char-pill-av" aria-hidden="true">${characterPortraitContent(ch)}</span>
    <span class="${recent ? 'cs-charpick-recent-name' : 'cs-roster-name'}">${_esc(name)}</span>
  </button>`;
}

const _rosterCountLabel = (shown, total) => (shown === total
  ? `${total} personnage${total > 1 ? 's' : ''}`
  : `${shown} sur ${total}`);

// Trombinoscope : tous les portraits d'un coup d'œil, groupés par compte en vue
// MJ. Construit à l'ouverture du panneau : données à jour, et la fiche ne paie
// plus à chaque rendu une liste cachée de tous les portraits.
function _charRosterHtml(activeCharId, canCreate) {
  const chars = getVisibleCharacters();
  const owners = STATE.isAdmin ? _charOwners(chars) : [];
  const grouped = owners.length > 1;
  const groups = owners.length ? owners : [{ chars: _aliveFirst(chars) }];
  const tab = charSession.getCurrentCharTab() || 'combat';
  const groupsHtml = groups.map(g => `<section class="cs-roster-group" style="--portrait-count:${g.chars.length}">
      ${grouped ? `<header class="cs-roster-owner">
        <img src="${_esc(avatarSrcOf(g.profile))}" alt="" loading="lazy" decoding="async">
        <b title="${_esc(g.label)}">${_esc(g.label)}</b>${g.count > 1 ? `<span>${g.count}</span>` : ''}
      </header>` : ''}
      <div class="cs-roster-grid">
        ${g.chars.map(ch => _charSwitchTileHtml(ch, activeCharId, { ownerLabel: g.label, tab })).join('')}
      </div>
    </section>`).join('');
  return `<div class="cs-roster-head">
      <input type="search" class="cs-charpick-search" placeholder="Filtrer : nom, classe, joueur…" data-input="charPickSearch" data-no-persist-view aria-label="Filtrer les personnages" autocomplete="off" spellcheck="false" enterkeyhint="go">
      <span class="cs-roster-count" data-total="${chars.length}" role="status">${_rosterCountLabel(chars.length, chars.length)}</span>
      ${canCreate ? '<button type="button" class="cs-charpick-new" data-action="createNewChar">＋ Nouveau personnage</button>' : ''}
      <button type="button" class="cs-roster-close" data-fly-close aria-label="Fermer le sélecteur">×</button>
    </div>
    <div class="cs-roster-groups">${groupsHtml}<p class="cs-charpick-empty" hidden>Aucun personnage trouvé.</p></div>`;
}

const _sheetNameSize = name => name.length > 22 ? 'long' : name.length > 10 ? 'medium' : 'short';

function _buildCharSwitchHtml(cur, canEdit) {
  const activeCharId = cur.id;
  const name = String(cur.nom || 'Sans nom');
  const switchable = getVisibleCharacters();
  const tab = charSession.getCurrentCharTab() || 'combat';
  const recents = pickRecentCharacters(getRecentCharacterIds(), switchable, { excludeId: cur?.id, max: RECENT_SWITCH_MAX });
  // Au premier passage, ne pas laisser toute la barre de sélection vide.
  const shortcuts = [...recents, ...switchable.filter(ch => ch.id !== cur?.id && !recents.includes(ch))]
    .slice(0, STATE.isAdmin ? Math.max(3, recents.length) : RECENT_SWITCH_MAX);
  const recentsHtml = shortcuts.length
    ? `<div class="cs-charpick-recents" role="group" aria-label="Fiches récentes et raccourcis" style="--shortcuts:${shortcuts.length}">
      ${shortcuts.map(ch => _charSwitchTileHtml(ch, activeCharId, {
        recent: true, tab, ownerLabel: STATE.isAdmin ? _characterOwnerMeta(ch).label : '',
      })).join('')}
    </div>`
    : '';
  return `<div class="cs-charpick" data-charpick>
    <button type="button" class="cs-charpick-btn" data-action="toggleCharPicker" aria-haspopup="dialog" aria-expanded="false" aria-controls="cs-roster" aria-label="${_esc(name)} — Changer de personnage" title="${_esc(name)} — Choisir un personnage">
      <span class="cs-pick-current" data-name-size="${_sheetNameSize(name)}"><strong>${_esc(name)}</strong></span>
      <svg class="nav-icon cs-charpick-chev" aria-hidden="true"><use href="./assets/img/icons.svg#icon-chevron"/></svg>
    </button>
    ${recentsHtml}
    ${canEdit ? `<button type="button" class="ids-rename" data-action="sheetRename" title="Renommer le personnage" aria-label="Renommer le personnage"><svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-pencil"/></svg></button>` : ''}
  </div>`;
}

// ── Sélecteur de personnage : trombinoscope (rempli à l'ouverture) ───────────
const desktopHeader = window.matchMedia('(min-width:769px)');
function _mountSheetShortcuts(side) {
  const toolbar = document.getElementById('cs-sheet-actions');
  const recent = side.querySelector('.cs-charpick-recents');
  toolbar?.querySelector('.cs-charpick-recents')?.remove();
  if (recent) toolbar?.querySelector('.cs-open-roster')?.after(recent);
}

function _placeSheetActions() {
  const toolbar = document.getElementById('cs-sheet-actions');
  const holder = document.querySelector('#char-sheet-area .cs-top-in');
  const actions = document.querySelector('#workspace-bar .header-user');
  if (!toolbar || !holder) return;
  if (desktopHeader.matches && actions) actions.before(toolbar);
  else holder.append(toolbar);
}
desktopHeader.addEventListener('change', _placeSheetActions);

// En cas d'image indisponible : initiale du personnage ou pictogramme
// de la pièce / du sort déjà présent derrière sa vignette.
function _onSheetImageError({ target }) {
  if (target.matches('.ids-portrait-in > img, .char-pill-av > img')) {
    const initial = document.createElement('span');
    initial.textContent = Array.from(target.alt.trim())[0]?.toUpperCase() || '?';
    target.replaceWith(initial);
  } else if (target.matches('.prep-grid img.prep-ic, .prep-grid img.prep-art')) {
    if (target.classList.contains('prep-art')) {
      target.closest('#prep-reader')?.querySelector('.prep-effects')?.setAttribute('open', '');
    }
    target.remove();
  }
}

function _mountSheetActions(area) {
  document.querySelector('#workspace-bar #cs-sheet-actions')?.remove();
  area.addEventListener('error', _onSheetImageError, true);
  area.querySelector('#cs-sheet-actions')?.addEventListener('error', _onSheetImageError, true);
  _mountSheetShortcuts(area);
  _placeSheetActions();
}

function _closeCharPicker({ focusButton = false } = {}) {
  if (currentFlyout()?.id === 'cs-roster') closeFlyout(focusButton);
}
function toggleCharPicker(btn) {
  _closeIdentityPopover();
  // Même liste et mêmes droits depuis le nom et le bandeau de raccourcis.
  // La fenêtre suit son bouton, y compris si l’identité a défilé hors écran.
  const trigger = btn.matches('.cs-open-roster') ? '#cs-sheet-actions .cs-open-roster' : '#cs-sidebar .cs-charpick-btn';
  const menu = toggleSheetFlyout(trigger, {
    id:'cs-roster', label:'Choisir un personnage',
    html:`<div class="cs-charpick-menu cs-roster">${_charRosterHtml(charSession.getCurrentChar()?.id, charSession.getCanEditChar())}</div>`,
  });
  if (!menu) return;
  menu.classList.add('cs-v3');
  // La recherche ne doit pas déplacer les portraits ni ses propres boutons.
  menu.classList.toggle('is-wide', menu.querySelectorAll('.cs-roster-tile').length > 5);
  menu.addEventListener('error', _onSheetImageError, true);
  placeFlyout();
  // Si le panneau défile (petit écran), la fiche affichée est visible d'emblée,
  // sans faire défiler la page derrière (ce que ferait scrollIntoView).
  const groups = menu.querySelector('.cs-roster-groups');
  const active = menu.querySelector('.cs-roster-tile.active');
  if (groups && active && groups.scrollHeight > groups.clientHeight) {
    groups.scrollTop = active.offsetTop - (groups.clientHeight - active.offsetHeight) / 2;
  }
  // Souris et clavier : on peut taper aussitôt. Écran tactile : pas de clavier
  // virtuel qui viendrait masquer la moitié des portraits.
  if (window.matchMedia?.('(pointer: fine)').matches) {
    menu.querySelector('.cs-charpick-search')?.focus({ preventScroll: true });
  }
}
function _charPickFilter() {
  const menu = document.querySelector('.cs-roster:not([hidden])');
  if (!menu) return;
  const q = menu.querySelector('.cs-charpick-search')?.value || '';
  menu.classList.toggle('is-filtering', !!q.trim());
  let shown = 0;
  menu.querySelectorAll('.cs-roster-group').forEach(group => {
    let inGroup = 0;
    group.querySelectorAll('.cs-roster-tile').forEach(tile => {
      tile.hidden = !_searchIncludes(tile.dataset.search || '', q);
      if (!tile.hidden) inGroup += 1;
    });
    group.hidden = inGroup === 0;
    group.style.setProperty('--portrait-count', inGroup);
    shown += inGroup;
  });
  const count = menu.querySelector('.cs-roster-count');
  if (count) count.textContent = _rosterCountLabel(shown, Number(count.dataset.total) || shown);
  const empty = menu.querySelector('.cs-charpick-empty');
  if (empty) empty.hidden = shown > 0;
  const groups = menu.querySelector('.cs-roster-groups');
  if (groups) groups.scrollTop = 0;
}

// Portrait voisin au clavier : ←/→ dans l'ordre, ↑/↓ vers la rangée visuelle
// voisine (portrait le plus proche horizontalement). null = retour au champ.
function _rosterNeighbour(tiles, tile, key) {
  const i = tiles.indexOf(tile);
  if (key === 'ArrowRight') return tiles[i + 1] || tile;
  if (key === 'ArrowLeft') return i > 0 ? tiles[i - 1] : null;
  if (key === 'Home') return tiles[0];
  if (key === 'End') return tiles[tiles.length - 1];
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return undefined;
  const from = tile.getBoundingClientRect();
  const x = from.left + from.width / 2;
  let best = null;
  let bestScore = Infinity;
  for (const t of tiles) {
    const r = t.getBoundingClientRect();
    const dy = key === 'ArrowDown' ? r.top - from.bottom : from.top - r.bottom;
    if (dy < 0) continue;
    const score = dy * 1000 + Math.abs(r.left + r.width / 2 - x);
    if (score < bestScore) { bestScore = score; best = t; }
  }
  return best || (key === 'ArrowUp' ? null : tile);
}

// Clavier du trombinoscope : Entrée ouvre le premier portrait filtré, ↓ entre
// dans la grille, flèches entre portraits, Échap referme (après avoir vidé le
// filtre : global-qol efface d'abord un champ de recherche non vide).
document.addEventListener('keydown', (e) => {
  const menu = document.querySelector('.cs-roster:not([hidden])');
  if (!menu || e.defaultPrevented) return;
  if (e.key === 'Escape') {
    e.preventDefault();
    _closeCharPicker({ focusButton: true });
    return;
  }
  const inSearch = e.target.closest?.('.cs-roster .cs-charpick-search');
  const tile = e.target.closest?.('.cs-roster-tile');
  if (!inSearch && !tile) return;
  const tiles = [...menu.querySelectorAll('.cs-roster-tile:not([hidden])')];
  if (inSearch) {
    if (e.key === 'Enter') { e.preventDefault(); tiles[0]?.click(); }
    else if (e.key === 'ArrowDown' && tiles[0]) { e.preventDefault(); tiles[0].focus(); }
    return;
  }
  const next = _rosterNeighbour(tiles, tile, e.key);
  if (next === undefined) return;
  e.preventDefault();
  (next || menu.querySelector('.cs-charpick-search'))?.focus();
});
// Préférence commune aux six lignes de répartition de la fiche.
function _discoveryKey() {
  return 'grimorium:discovery:' + STATE.user.uid;
}

// Le réglage reste ouvert pendant les mises à jour live de cette fiche.
let statsEditorId = null;
function _buildStatTilesHtml(c, canEdit) {
  const fullNames = !!lsJson.get(_discoveryKey(), true);
  const open = statsEditorId === c.id;
  const id = _esc(c.id);
  const remaining = unspentStatPoints(c);
  const scores = STATS_KEYS.map(key => {
    const { short, label } = ITEM_STAT_BY_FULL[key];
    const raw = c.stats?.[key];
    const value = raw === 0 ? 0 : Number(raw) || 8;
    const level = Number.parseInt(c.statsLevelUps?.[key], 10) || 0;
    const equipment = Number(c.statsBonus?.[key]) || 0;
    const mod = getMod(c, key);
    return {
      key, label, abbr:short.toUpperCase(), base:value - level, level, equipment, total:value + equipment,
      mod:mod >= 0 ? '+' + mod : String(mod), tone:mod < 0 ? 'negative' : 'positive',
    };
  });
  const sum = field => scores.reduce((total, st) => total + st[field], 0);
  const points = remaining + (remaining > 1 ? ' points à répartir' : ' point à répartir');
  const status = remaining > 0 ? points : remaining < 0
    ? -remaining + (remaining < -1 ? ' points en trop' : ' point en trop') : 'Tous les points sont attribués';
  const heading = `<header class="cs-scores-head">
    <h3>Caractéristiques</h3>
    <button type="button" class="cs-stats-toggle" aria-expanded="${open}" aria-controls="cs-score-editor" data-action="sheetStatsToggle">
      ${canEdit && remaining ? `<b title="${status}">${remaining} pt${Math.abs(remaining) > 1 ? 's' : ''}</b>` : ''}
      <svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-${canEdit ? 'cog' : 'chart'}"/></svg>
      <span>${open ? 'Refermer' : canEdit ? 'Ajuster' : 'Détails'}</span>
    </button>
  </header>`;

  const strip = scores.map(st => `<button type="button" class="cs-score" data-action="toggleCharDerivative"
      data-calc="${st.key}" data-id="${id}" aria-expanded="false" aria-haspopup="dialog" aria-controls="cs-brk-panel"
      aria-label="${st.label} ${st.total}, modificateur ${st.mod}. Voir le calcul" title="${st.label} · Voir le calcul">
      <span>${st.abbr}</span><strong>${st.total}</strong><b class="${st.tone}">${st.mod}</b>
    </button>`).join('');

  const rows = scores.map(st => {
    const attrs = `data-id="${id}" data-key="${st.key}"`;
    const base = canEdit && STATE.isAdmin
      ? `<button type="button" class="cs-score-base" data-action="inlineEditStat" ${attrs}
          aria-label="${st.label} : modifier la base de ${st.base}" title="Modifier la base de ${st.label}">${st.base}</button>`
      : st.base;
    const stepper = canEdit
      ? `<div class="cs-score-steps" role="group" aria-label="Points de niveau — ${st.label}">
          <button type="button" data-action="allocateStat" ${attrs} data-delta="-1"${st.level > 0 ? '' : ' disabled'}
            aria-label="Retirer 1 point de niveau sur ${st.label}">−</button>
          <b>${signed(st.level)}</b>
          <button type="button" data-action="allocateStat" ${attrs} data-delta="1"${remaining > 0 ? '' : ' disabled'}
            aria-label="Ajouter 1 point de niveau sur ${st.label}">+</button>
        </div>`
      : signed(st.level);
    return `<tr data-stat="${st.key}">
      <th scope="row"><span data-long="${st.label}" data-short="${st.abbr}">${fullNames ? st.label : st.abbr}</span><abbr title="${st.label}">${st.abbr}</abbr></th>
      <td>${base}</td>
      <td>${stepper}</td>
      <td class="${st.equipment ? 'stat-tone stat-' + st.key : 'no-bonus'}">${st.equipment ? signed(st.equipment) : '—'}</td>
      <td><strong>${st.total}</strong></td>
      <td class="${st.tone}">${st.mod}</td>
    </tr>`;
  }).join('');

  const columns = `<th scope="col"><span>Caractéristique</span><abbr title="Caractéristique">Stat.</abbr></th><th scope="col">Base</th><th scope="col">Niveau</th>
    <th scope="col"><abbr title="Équipement">Éq<span>uip</span>.</abbr></th>
    <th scope="col">Score</th><th scope="col"><abbr title="Modificateur">Mod.</abbr></th>`;
  return heading + `<div class="cs-score-strip">${strip}</div>
    <div id="cs-score-editor">
      <div class="cs-score-toolbar">
        <span role="status"${remaining && canEdit ? ' class="has-points"' : ''}>${canEdit ? status : 'Détail des scores'}</span>
        <button class="cs-score-names" type="button" aria-pressed="${fullNames}" data-action="toggleStatNames">${fullNames ? 'Abréger' : 'Noms complets'}</button>
      </div>
      <table aria-label="Répartition des caractéristiques">
        <thead><tr>${columns}</tr><tr aria-hidden="true">${columns}</tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr>
          <th scope="row">Total</th>
          <td><span>Base</span>${sum('base')}</td>
          <td><span>Niveau</span>${signed(sum('level'))}</td>
          <td><span>Équipement</span>${signed(sum('equipment'))}</td>
          <td><span>Score</span>${sum('total')}</td><td></td>
        </tr></tfoot>
      </table>
    </div>`;
}

// Navigation par onglets v3
function _buildTabsHtml(c, v3Tab) {
  const active = isSheetOverview(v3Tab) ? 'apercu' : v3Tab;
  return [
    { k: 'apercu', icon: 'layers', lbl: 'Aperçu' },
    { k: 'combat', icon: 'swords', lbl: 'Combat' },
    { k: 'capacites', icon: 'star', lbl: 'Capacités' },
    { k: 'sorts', icon: 'sparkles', lbl: 'Sorts' },
    { k: 'inv', icon: 'bag', lbl: 'Inventaire' },
    { k: 'compte', icon: 'coin', lbl: 'Bourse' },
    { k: 'journal', icon: 'book', lbl: 'Journal' },
    { k: 'profil', icon: 'user-circle', lbl: 'Profil' },
  ].map(t => `<button type="button" class="tab-v3 ${t.k===active?'active':''}" id="cs-tab-${t.k}"
    role="tab" aria-selected="${t.k===active?'true':'false'}" aria-controls="char-tab-content"
    tabindex="${t.k===active?'0':'-1'}"
    data-tab-v3="${t.k}" data-action="showCharTab" data-tab="${t.k}"
    data-nav-page="characters" data-nav-sub="${_characterRouteSub(c.id, t.k)}">
    <svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-${t.icon}"/></svg>${t.lbl}
  </button>`).join('');
}

const _identityNumber = value => Number(value || 0).toLocaleString('fr-FR');

function _nextLevelHtml(c) {
  const niveau = (Number(c.niveau) || 1) + 1;
  const next = {...c, niveau};
  const deltas = [['PV max',calcPVMax], ['PM max',calcPMMax], ['Deck',calcDeckMax],
    ['point de caractéristique',unspentStatPoints]].map(([label, fn]) => {
    const diff = fn(next) - fn(c);
    return diff ? `${modStr(diff)} ${label}` : '';
  }).filter(Boolean);
  const unlocks = (Array.isArray(c.capacites) ? c.capacites : [])
    .filter(cap => talentStatus(c, cap).minLevel === niveau).map(cap => cap.nom || 'Capacité');
  const held = [c.equipement?.[getPrimaryWeaponSlotId()], c.equipement?.[getSecondaryWeaponSlotId()]];
  for (const d of weaponDisciplines(next, _weaponFormats, held)) {
    if (!d.inHand) continue;
    for (const {t,access} of d.rows) {
      if (Number(t.minLevel) === niveau && access.eligible) unlocks.push(`${t.label}${access.exclusive && !access.selected ? ' (au choix)' : ''}`);
    }
  }
  return `<b>Au niveau ${niveau}</b><span>${_esc(deltas.join(' · '))}</span>${unlocks.length
    ? `<span>Déblocage : ${_esc([...new Set(unlocks)].join(', '))}</span>` : ''}`;
}

function _identityPopoverHtml(c, canEdit, { xpCur, xpPalier, xpPct }) {
  const ui = _identityStateFor(c);
  if (!ui.popover) return '';
  if (ui.popover === 'builds') return canEdit ? _buildBuildManagerHtml(c) : '';
  if (ui.popover === 'portraits') return canEdit ? _buildPortraitGalleryHtml(c) : '';
  if (ui.popover === 'status') {
    if (!canEdit) return '';
    const current = _characterLifeStatus(c);
    const descriptions = {
      alive: 'Participe normalement à l’aventure',
      dead: 'Portrait affiché en noir et blanc',
      other: 'Situation particulière ou indéterminée',
    };
    return `<section class="ids-pop ids-pop-status" role="menu" aria-label="État du personnage">
      <span class="ids-pop-kicker">État du personnage</span>
      <div class="ids-status-options">
        ${Object.entries(CHARACTER_LIFE_STATUSES).map(([value, meta]) => `<button type="button" class="ids-status-option is-${value}${value === current ? ' active' : ''}" role="menuitemradio" aria-checked="${value === current}" data-action="setCharacterLifeStatus" data-id="${c.id}" data-status="${value}">
          <i aria-hidden="true"></i><span><b>${meta.label}</b><small>${descriptions[value]}</small></span><em aria-hidden="true">✓</em>
        </button>`).join('')}
      </div>
    </section>`;
  }
  const ready = xpPalier > 0 && xpCur >= xpPalier;
  return `<section class="ids-pop ids-pop-xp" role="dialog" aria-label="Progression du personnage">
    <header><b>Progression</b><button type="button" data-action="closeIdentityPopover" aria-label="Fermer">×</button></header>
    <div class="ids-xp-pop-head"><span>Niveau ${c.niveau || 1}</span><b>${xpPct}%</b></div>
    <div class="ids-xp-track"><i style="width:${xpPct}%"></i></div>
    <p class="ids-xp-current-line">${canEdit
      ? `<button type="button" class="ids-xp-current" data-action="inlineEditNum" data-id="${c.id}" data-field="exp" data-min="0" data-max="999999" title="Modifier l’XP actuel">${_identityNumber(xpCur)}</button>`
      : `<b>${_identityNumber(xpCur)}</b>`}<span>/ ${_identityNumber(xpPalier)} XP</span></p>
    ${canEdit ? `<div class="ids-xp-add"><input type="number" id="xp-add-input-${c.id}" placeholder="Gain d'XP" data-char-id="${c.id}" data-xp-input data-enter-click="#xp-add-button-${c.id}" aria-label="Ajouter de l'expérience"><button type="button" id="xp-add-button-${c.id}" data-action="addXpDelta" data-id="${c.id}">Ajouter</button></div>
    ${ready ? `<button type="button" class="ids-levelup" data-action="identityLevelUp" data-id="${c.id}">Niveau ${(c.niveau || 1) + 1}<small>Garde ${xpCur - xpPalier} XP</small></button>` : ''}` : ''}
    ${STATE.isAdmin ? `<div class="ids-manual-level"><span>Niveau manuel</span><div>
      <button type="button" data-action="adjustIdentityLevel" data-id="${c.id}" data-delta="-1" aria-label="Baisser le niveau">−</button>
      <button type="button" class="ids-level-value" data-action="inlineEditNum" data-id="${c.id}" data-field="niveau" data-min="1" data-max="20" title="Saisir le niveau">${c.niveau || 1}</button>
      <button type="button" data-action="adjustIdentityLevel" data-id="${c.id}" data-delta="1" aria-label="Monter le niveau">+</button>
    </div></div>` : ''}
    <div class="ids-next-level">${_nextLevelHtml(c)}</div>
  </section>`;
}

// Six repères de la feuille, au même trait que la navigation. Les commandes
// gardent toujours leur libellé et restent utilisables sans les pictogrammes.
const SHEET_GLYPHS = {
  pv: 'M12 21C9 19 2 14 2 8.5a5.5 5.5 0 0 1 10-3.1A5.5 5.5 0 0 1 22 8.5C22 14 15 19 12 21Z M6 11h3l1.5-3 3 6 1.5-3h3',
  pm: 'M12 2 4.5 10 12 22 19.5 10Z M12 2 9 10l3 12 3-12Z M4.5 10h15',
  ca: 'M12 2 3.5 5v5c0 5 3.3 9.3 8.5 12 5.2-2.7 8.5-7 8.5-12V5Z M12 5.5 7 7.3V10c0 3.1 1.7 6.1 5 8.2Z',
  speed: 'M3 19.5 7 9a5.5 5.5 0 0 1 4.5-3.5L22 4l-2 4.5-6 1 M19 9l-2.5 4-5.5 1 M15 14l-2.5 3-7 1.5 M3 21l8-10',
  deck: 'm6 16-2 .4L1.7 5.9 11 3.6 M8 18H6V4h10v2 M10.5 6.5 22 9l-2.8 13-11.5-2.4Z M15.5 11l1.5 3.8-3 2.5-1.6-3.7Z',
  or: 'M19 11a8 8 0 1 1-16 0 8 8 0 1 1 16 0Z M21.5 11a9 9 0 0 1-10.4 10.5 M11 7l3 4-3 4-3-4Z',
};
const sheetGlyph = key => `<svg class="ids-glyph" aria-hidden="true" viewBox="0 0 24 24"><path d="${SHEET_GLYPHS[key]}"/></svg>`;

// Une seule ligne sous le portrait. La personne qui a la main n'est pas
// forcément le propriétaire ; le relais n'ajoute aucun droit de contrôle.
function _sheetController(c,canEdit) {
  const relay = canEdit && controlRelay(c,STATE.adventure,STATE.user.uid);
  if (!relay) {
    if (!STATE.isAdmin) return '';
    const owner = _characterOwnerMeta(c);
    return `<button type="button" class="ids-owner" data-action="reassignCharOwner" data-id="${_esc(c.id)}" title="${_esc(owner.label)} · Réassigner ce personnage"><img src="${_esc(owner.avatar)}" alt=""><span>${_esc(owner.label)}</span></button>`;
  }
  const { active } = relay;
  const label = `${active.label} a la main · Voir les accès et passer le relais`;
  return `<button type="button" class="ids-controller" data-action="sheetControl" aria-haspopup="dialog" aria-controls="cs-controllers" aria-expanded="false" aria-label="${_esc(label)}" title="${_esc(label)}">
    <svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-users"/></svg>
    <span>${active.mine ? 'Toi' : _esc(active.label)}</span>
    <svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-chevron"/></svg>
  </button>`;
}

function _openSheetControl() {
  const c = charSession.getCurrentChar();
  if (!c || !canControlCharacter(c)) return;
  const relay = controlRelay(c,STATE.adventure,STATE.user.uid);
  if (!relay) return;
  _closeIdentityPopover();
  const people = relay.options.map(person => {
    const active = person.uid === relay.active.uid;
    const profile = STATE.adventure?.memberProfiles?.[person.uid];
    const label = person.label + (person.mine ? ' (toi)' : '');
    return `<button type="button" class="ids-controller-row" data-action="passCharacterRelay" data-id="${_esc(c.id)}" value="${_esc(person.uid)}" ${active ? 'disabled' : ''}>
      <img src="${_esc(avatarSrcOf(profile || {}))}" alt="">
      <span><b>${_esc(label)}</b><small>${person.uid === c.uid ? 'Propriétaire' : 'Délégué'}</small></span>
      <strong>${active ? 'En jeu' : 'Passer la main'}</strong>
    </button>`;
  }).join('');
  const panel = toggleSheetFlyout('#cs-relay .ids-controller',{
    id:'cs-controllers', label:'Contrôle du personnage',
    html:`<header><h3>Contrôle du personnage</h3>${flyClose}</header>${people}
      <p>Passer la main indique qui joue à la table, sans modifier les accès.</p>
      ${STATE.isAdmin ? `<button type="button" class="ids-controller-owner" data-action="reassignCharOwner" data-id="${_esc(c.id)}">Changer de propriétaire…</button>` : ''}`,
  });
  panel?.querySelector('.ids-controller-owner')?.addEventListener('click', () => closeFlyout());
}

function _buildSidebarHtml(c, canEdit, { pvCur, pvMax, pvPct, hpBarCls, pmCur, pmMax, pmPct, xpCur, xpPalier, xpPct, deckActifs, deckFree, deckMax }) {
  _identityStateFor(c);
  const lifeStatus = _characterLifeStatus(c);
  const lifeStatusLabel = CHARACTER_LIFE_STATUSES[lifeStatus].label;
  const ready = xpPalier > 0 && xpCur >= xpPalier;
  const classRace = [c.race, c.classe].filter(Boolean).map(_esc).join(' · ') || 'Identité à compléter';
  const vital = (key, label, current, max, percent, barClass) => `<div class="ids-vital ${key}${percent < 25 ? ' danger' : ''}"${key === 'pv' ? ' id="vital-hp"' : ''}>
    <div class="ids-vital-head"><div class="ids-vital-value"><span>${sheetGlyph(key)}${label}</span>${canEdit ? `<button type="button" id="${key}-val" data-action="editVital" data-field="${key === 'pv' ? 'pvActuel' : 'pmActuel'}" data-id="${c.id}" title="Saisir la valeur exacte">${current}</button>` : `<b id="${key}-val">${current}</b>`}<em>/ ${max}</em>${key === 'pv' && percent < 25 ? '<mark>Critique</mark>' : ''}</div><span class="ids-percent">${percent} %</span>${canEdit ? `<div class="ids-step"><button type="button" data-action="adjustStat" data-field="${key === 'pv' ? 'pvActuel' : 'pmActuel'}" data-delta="-1" data-id="${c.id}" aria-label="Retirer 1 ${label}">−</button><button type="button" data-action="adjustStat" data-field="${key === 'pv' ? 'pvActuel' : 'pmActuel'}" data-delta="1" data-id="${c.id}" aria-label="Ajouter 1 ${label}">＋</button></div>` : ''}</div>
    <div class="vital-bar ids-vital-bar"><div class="${barClass}" id="${key}-bar" style="width:${percent}%"></div></div>
    <div class="ids-vital-foot"><button type="button" data-action="toggleCharDerivative" aria-expanded="false" aria-haspopup="dialog" aria-controls="cs-brk-panel" title="Base et calcul du maximum de ${label}" data-calc="${key}" data-id="${c.id}">Base <b>${key === 'pv' ? (c.pvBase || 10) : (c.pmBase || 10)}</b><span> · calcul du max</span></button></div>
  </div>`;

  return `<aside class="id-side ids" id="cs-sidebar" style="--experience:${xpPct}%" data-expanded="false" data-aura="${c.auraColor ? 'custom' : (c.aura || 'blue')}">
    <div class="ids-hero">
      <div class="ids-portrait${ready ? ' is-ready' : ''}${lifeStatus === 'dead' ? ' is-dead' : ''}">
        <svg viewBox="0 0 144 144" aria-label="${xpPct}% d'expérience"><circle class="ids-ring-bg" cx="72" cy="72" r="65"></circle><circle class="ids-ring" cx="72" cy="72" r="65" pathLength="100" stroke-dasharray="${xpPct} ${Math.max(0, 100 - xpPct)}"></circle></svg>
        ${canEdit
          ? `<button type="button" class="ids-portrait-in is-clickable" data-action="toggleIdentityPopover" data-popover="portraits" data-id="${c.id}" data-character-photo-drop="${c.id}" title="Portraits et couleur de l’anneau d’XP — cliquer ou déposer une image" aria-label="Galerie de portraits de ${_esc(c.nom || 'ce personnage')}">${characterPortraitContent(c, { fallbackTag: 'span' })}<span class="ids-portrait-hover">${c.photo ? 'Portraits' : 'Ajouter'}</span></button>`
          : `<div class="ids-portrait-in">${characterPortraitContent(c, { fallbackTag: 'span' })}</div>`}
        <button type="button" class="ids-xp-percent" data-action="toggleIdentityPopover" data-popover="xp" data-id="${_esc(c.id)}"
          aria-haspopup="dialog" aria-label="Progression : ${xpPct} % d’expérience, niveau ${c.niveau || 1}" title="Expérience et niveau">${xpPct}%</button>
      </div>
      <div class="ids-copy">
        ${_buildCharSwitchHtml(c, canEdit)}
        ${canEdit
          ? `<div class="ids-name-edit"><h2 aria-hidden="true">${_esc(c.nom || 'Nom du personnage')}</h2>
              <input class="ids-inline ids-name" title="${_esc(c.nom || 'Nom du personnage')}" data-change="identityInlineCommit" data-id="${c.id}" data-field="nom" data-original="${_esc(c.nom || '')}" value="${_esc(c.nom || '')}" maxlength="80" placeholder="Nom du personnage" aria-label="Nom du personnage" autocomplete="off"></div>
            <div class="ids-sub"><input class="ids-inline" data-change="identityInlineCommit" data-id="${c.id}" data-field="race" title="${_esc(c.race || 'Race')}" data-original="${_esc(c.race || '')}" value="${_esc(c.race || '')}" maxlength="60" placeholder="Race" aria-label="Race" autocomplete="off"><span>·</span><input class="ids-inline" data-change="identityInlineCommit" data-id="${c.id}" data-field="classe" title="${_esc(c.classe || 'Classe')}" data-original="${_esc(c.classe || '')}" value="${_esc(c.classe || '')}" maxlength="60" placeholder="Classe" aria-label="Classe" autocomplete="off"></div>`
          : `<p>${classRace}</p>`}
        <div class="ids-context">
          <button type="button" class="ids-level${ready ? ' is-ready' : ''}" data-action="toggleIdentityPopover" data-popover="xp" data-id="${c.id}" title="Expérience et niveau"><small>Niveau</small><b>${c.niveau || 1}</b></button>
          ${canEdit ? `<button type="button" class="ids-life is-${lifeStatus}" data-action="toggleIdentityPopover" data-popover="status" data-id="${c.id}" title="Modifier l’état du personnage" aria-label="État : ${lifeStatusLabel}. Modifier">
            <i aria-hidden="true"></i>
            <span>${lifeStatusLabel}</span>
            <svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5 6 7.5l3-3"/></svg>
          </button>` : `<span class="ids-life is-${lifeStatus}" title="État du personnage"><i aria-hidden="true"></i><span>${lifeStatusLabel}</span></span>`}
          ${_buildBuildSwitcherHtml(c, canEdit)}
        </div>
        <div class="ids-level-row">
          <button type="button" class="ids-xp-line${ready ? ' ready' : ''}" data-action="toggleIdentityPopover" title="Progression · ${_identityNumber(Math.max(0, xpPalier - xpCur))} XP restants" data-popover="xp" data-id="${c.id}">${ready ? `<b>Niveau ${(c.niveau || 1) + 1} prêt</b><span>· gérer</span>` : `<b>${_identityNumber(xpCur)}</b><span>/ ${_identityNumber(xpPalier)} XP</span>`}</button>
          ${_titleLine(c, canEdit)}
        </div>
      </div>
      <div class="ids-top">
        <div id="cs-relay">${_sheetController(c,canEdit)}</div>
        ${canEdit ? `<button type="button" class="ids-favorite${c.isDefault ? ' on' : ''}" data-action="_setDefaultCharacter" data-id="${c.id}" title="Personnage favori" aria-pressed="${!!c.isDefault}" aria-label="Personnage favori"><svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-${c.isDefault ? 'star-fill' : 'star'}"/></svg></button>` : ''}
      </div>
    </div>

    <section class="ids-section ids-vitals">
      ${vital('pv', 'PV', pvCur, pvMax, pvPct, hpBarCls)}
      ${vital('pm', 'PM', pmCur, pmMax, pmPct, 'vital-bar-fill')}
    </section>

    <section class="ids-section ids-loadout">
      <div class="ids-facts">
        <button type="button" data-action="toggleCharDerivative" aria-expanded="false" aria-haspopup="dialog" aria-controls="cs-brk-panel" data-calc="ca" data-id="${c.id}">${sheetGlyph('ca')}<b>${calcCA(c)}</b><span>CA</span></button>
        <button type="button" data-action="toggleCharDerivative" aria-expanded="false" aria-haspopup="dialog" aria-controls="cs-brk-panel" data-calc="speed" data-id="${c.id}">${sheetGlyph('speed')}<b>${calcVitesse(c)}<small>m</small></b><span>Vitesse</span></button>
        <button type="button" data-action="toggleCharDerivative" aria-expanded="false" aria-haspopup="dialog" aria-controls="cs-brk-panel" data-calc="deck" data-id="${c.id}" title="${deckFree ? `${plural(deckFree, 'sort')} toujours prêt${deckFree > 1 ? 's' : ''}` : ''}">${sheetGlyph('deck')}<b>${deckActifs}<small>/${deckMax}</small></b><span>Deck</span></button>
        <button type="button" data-action="toggleCharDerivative" aria-expanded="false" aria-haspopup="dialog" aria-controls="cs-brk-panel" data-calc="or" data-id="${c.id}">${sheetGlyph('or')}<b class="or-card-amount">${formatGold(calcOr(c))}</b><span>Or</span></button>
      </div>
    </section>
  </aside>`;
}

function _buildBuildSwitcherHtml(c, canEdit) {
  const { builds, activeBuildId } = normalizeCharacterBuilds(c);
  const active = builds.find(b => b.id === activeBuildId) || builds[0];
  if (!canEdit && builds.length <= 1) return '';
  const menuOpen = _identityStateFor(c).popover === 'builds';
  const label = _esc(active.name || 'Principal');
  return `<div class="ids-build">
    <span>Build</span>
    <button type="button" class="ids-build-more" data-action="toggleIdentityPopover" data-popover="builds" data-id="${_esc(c.id)}"
      title="${label}" aria-label="Build actif : ${label}${canEdit ? '. Changer ou gérer les builds' : ''}" aria-expanded="${menuOpen}" aria-haspopup="dialog" ${canEdit ? '' : 'disabled'}>
      <strong>${label}</strong>${canEdit ? `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>` : ''}
    </button>
  </div>`;
}

function _buildBuildManagerHtml(c) {
  const { builds, activeBuildId } = normalizeCharacterBuilds(c);
  const id = _esc(c.id);
  const active = builds.find(b => b.id === activeBuildId);
  const glyph = path => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  const close = glyph('M6 6l12 12M18 6 6 18');
  const pencil = glyph('M4 20l5-1L21 7l-4-4L5 15zM14 6l4 4');
  const trash = glyph('M3 6h18M9 6V3h6v3m3 0-1 15H7L6 6m4 5v6m4-6v6');
  const editor = build => `<div class="ids-build-rename" hidden>
    <input data-build-name="${_esc(build?.id || '')}" maxlength="32" aria-label="Nom du build" autocomplete="off"
      value="${_esc(build?.name || '')}" placeholder="Nom du build">
    <button type="button" class="ids-build-save" ${build ? 'data-action="renameCharacterBuild"' : 'data-action="createCharacterBuild"'}
      data-id="${id}" data-build-id="${_esc(build?.id || '')}">${build ? 'Valider' : 'Créer'}</button>
    <button type="button" data-action="cancelBuildEdit" title="Annuler" aria-label="Annuler">${close}</button>
  </div>`;
  return `<section class="ids-pop ids-pop-builds" role="dialog" aria-label="Changer de build">
    <header><b>Changer de build</b><button type="button" data-action="closeIdentityPopover" aria-label="Fermer">${close}</button></header>
    <div class="ids-build-options">
      ${builds.map((build, index) => {
        const isActive = build.id === activeBuildId;
        const name = _esc(build.name || `Build ${index + 1}`);
        const equip = Object.values(build.equipement || {}).filter(item => item?.nom);
        const main = build.equipement?.[getPrimaryWeaponSlotId()]?.nom || equip[0]?.nom || 'Sans équipement';
        const img = build.photo ? `<img loading="lazy" decoding="async" src="${_esc(build.photo)}" alt="">` : '';
        const data = `data-id="${id}" data-build-id="${_esc(build.id)}"`;
        return `<div class="ids-build-option${isActive ? ' is-active' : ''}">
          <button type="button" class="ids-build-activate" data-action="switchCharacterBuild" ${data}
            ${isActive ? 'disabled aria-current="true"' : ''} title="${name} · ${_esc(main)}">
            <span class="ids-build-face">${img || _esc(build.name?.[0] || '•')}</span>
            <span class="ids-build-desc"><span><strong>${name}</strong>${isActive ? '<em>Actif</em>' : ''}</span>
              <small>${_esc(main)}</small>
              <small>Base · ${build.pvBase} PV · ${build.pmBase} PM</small>
            </span>
          </button>
          <button type="button" class="ids-build-edit" data-action="editBuildName" title="Renommer" aria-label="Renommer ${name}">${pencil}</button>
          <button type="button" class="ids-build-delete" data-action="deleteCharacterBuild" ${data} ${builds.length <= 1 ? 'disabled' : ''}
            title="${builds.length <= 1 ? 'Le dernier build ne peut pas être supprimé' : 'Supprimer ce build'}" aria-label="Supprimer ${name}">${trash}</button>
          ${editor(build)}
        </div>`;
      }).join('')}
    </div>
    <div class="ids-build-new">
      <button type="button" class="ids-build-create" data-action="compareCharacterBuilds">${glyph('M3 19V9h6v10zM15 19V5h6v14z')} Laboratoire</button>
      <button type="button" class="ids-build-create" data-action="editBuildName">${glyph('M12 5v14M5 12h14')} Nouveau build</button>
      ${editor(null)}
      <small>Copie de « ${_esc(active?.name || 'Principal')} » : portrait, équipement et caractéristiques.</small>
    </div>
  </section>`;
}

function _cancelBuildEdit(btn, focus = true) {
  const box = btn?.closest('.ids-build-new,.ids-build-option');
  if (!box) return;
  box.querySelector('.ids-build-rename').hidden = true;
  box.classList.remove('is-editing');
  if (focus) box.querySelector('.ids-build-edit,.ids-build-create[data-action="editBuildName"]')?.focus({ preventScroll:true });
}

function _editBuildName(btn) {
  const other = document.querySelector('.ids-pop-builds .ids-build-rename:not([hidden])');
  if (other) _cancelBuildEdit(other, false);
  const box = btn.closest('.ids-build-new,.ids-build-option');
  const edit = box.querySelector('.ids-build-rename');
  box.classList.add('is-editing');
  edit.hidden = false;
  const input = edit.querySelector('input');
  input.value = input.defaultValue;
  input.focus({ preventScroll:true });
  input.select();
  edit.scrollIntoView({ block:'nearest' });
}

function _buildName(input, c, id = '') {
  const value = input?.value.trim();
  if (!value) {
    input?.focus(); showNotif('Donne un nom au build.', 'info');
    return '';
  }
  if (normalizeCharacterBuilds(c).builds.some(b => b.id !== id && b.name.trim().localeCompare(value, 'fr', { sensitivity:'accent' }) === 0)) {
    input.select();
    showNotif('Ce nom est déjà utilisé par un autre build.', 'info');
    return '';
  }
  return value;
}

function _buildPortraitGalleryHtml(c) {
  const colors = {blue:'Bleu', arcane:'Violet', crimson:'Rose', gold:'Or', emerald:'Émeraude', ember:'Orange'};
  const isCustom = !!c.auraColor;
  const portraits = getCachedCharacterPortraits(c.id); // null = pas encore chargé
  const current = c.photo || '';
  const atMax = (portraits?.length || 0) >= CHARACTER_PORTRAITS_MAX;
  const body = portraits == null
    ? '<p class="ids-gal-loading">Chargement des portraits…</p>'
    : portraits.length
      ? `<div class="ids-gal-grid" id="ids-gal-grid-${_esc(c.id)}">${portraits.map(p => {
          const isCur = p.photo === current;
          return `<figure class="ids-gal-item${isCur ? ' is-current' : ''}" data-portrait-id="${_esc(p.id)}">
            <button type="button" class="ids-gal-pick" data-action="setCharacterPortrait" data-id="${c.id}" data-portrait-id="${_esc(p.id)}" title="${isCur ? 'Portrait affiché' : 'Équiper ce portrait'}" aria-label="${isCur ? 'Portrait affiché' : 'Équiper ce portrait'}">
              <img src="${_esc(p.photo)}" alt="" loading="lazy" decoding="async">
              ${isCur ? '<figcaption>Affiché</figcaption>' : ''}
            </button>
            <span class="ids-gal-handle" title="Glisser pour réordonner" aria-hidden="true">⠿</span>
            <button type="button" class="ids-gal-del" data-action="removeCharacterPortrait" data-id="${c.id}" data-portrait-id="${_esc(p.id)}" title="Retirer ce portrait" aria-label="Retirer ce portrait">×</button>
          </figure>`;
        }).join('')}</div>`
      : '<p class="ids-gal-empty">Ajoute des portraits pour changer d’apparence en un clic.</p>';
  return `<section class="ids-pop ids-pop-portraits" role="dialog" aria-label="Galerie de portraits">
    <header><div><b>Portraits</b><small>${portraits == null ? '…' : `${portraits.length}/${CHARACTER_PORTRAITS_MAX}`}</small></div><button type="button" data-action="closeIdentityPopover" aria-label="Fermer">×</button></header>
    ${portraits?.length ? '<p class="ids-gal-hint">Clique sur un portrait pour l’afficher. Glisse la poignée ⠿ pour les réordonner.</p>' : ''}
    ${body}
    <button type="button" class="ids-gal-add" data-action="open-character-photo" data-charid="${c.id}"${atMax ? ' disabled title="Galerie pleine : retire un portrait"' : ''}><b>+</b><span>Ajouter un portrait<small>Choisir et recadrer une image</small></span></button>
    ${c.photo ? `<button type="button" class="ids-photo-remove" data-action="delete-character-photo" data-charid="${_esc(c.id)}">Retirer la photo</button>` : ''}
    <div class="ids-pop-divider"></div>
    <div class="ids-aura-label">Couleur de l’anneau d’XP</div>
    <div class="ids-aura" role="group" aria-label="Couleur de l’anneau d’expérience">
      ${Object.entries(AURA_PALETTE).map(([key,color]) => {
        const chosen = !isCustom && (c.aura || 'blue') === key;
        return `<button type="button" class="ids-dot${chosen ? ' active' : ''}" aria-pressed="${chosen}"
          style="--dot-c:${color}" data-aura-key="${key}" data-action="setCharAura" data-id="${_esc(c.id)}" aria-label="${colors[key]}" title="${colors[key]}"></button>`;
      }).join('')}
      <label class="ids-dot custom${isCustom ? ' active' : ''}" style="--dot-c:${_auraHex(c)}" title="Couleur personnalisée">
        <input type="color" value="${_auraHex(c)}" data-change="setCharAuraColor" data-id="${_esc(c.id)}" aria-label="Couleur personnalisée">
      </label>
    </div>
  </section>`;
}

let _portraitGallerySortable = null;
function _initPortraitGallerySortable(c) {
  const host = document.getElementById(`ids-gal-grid-${c.id}`);
  if (!host) return;
  try { _portraitGallerySortable?.destroy(); } catch { /* déjà détruit */ }
  _portraitGallerySortable = makeSortable(host, {
    prefix: 'char-portrait',
    draggable: '.ids-gal-item',
    handle: '.ids-gal-handle',
    fallbackOnBody: false,
    onEnd: async () => {
      const ids = [...host.querySelectorAll('.ids-gal-item')].map(el => el.dataset.portraitId).filter(Boolean);
      try { await reorderCharacterPortraits(c.id, ids); }
      catch (error) { notifySaveError(error); }
    },
  });
}

function _buildMainColHtml(v3Tab) {
  return `<section class="main-col">
    <div id="char-tab-content" class="tab-body-v3" role="tabpanel" tabindex="0" aria-labelledby="cs-tab-${isSheetOverview(v3Tab) ? 'apercu' : v3Tab}"></div>
  </section>`;
}

function _openSheetTools() {
  const c = charSession.getCurrentChar();
  if (!c || !canControlCharacter(c)) return;
  _closeIdentityPopover();
  const field = (name, label) => `<label>${label}
    <input class="ids-inline" data-change="identityInlineCommit" data-field="${name}" data-id="${_esc(c.id)}"
      data-original="${_esc(c[name] || '')}" value="${_esc(c[name] || '')}" maxlength="${name === 'nom' ? 80 : 60}"
      autocomplete="off" placeholder="${label}">
  </label>`;
  const panel = toggleSheetFlyout('#cs-sheet-actions .ids-expand', {
    id:'cs-sheet-tools', label:'Modifier la fiche', alignEnd:true,
    html:`<header><h3>Modifier la fiche</h3>${flyClose}</header>
      <div class="cs-tools-fields">${field('nom','Nom du personnage')}${field('classe','Classe')}${field('race','Race')}</div>
      <h4>Titres</h4>
      ${_titleManager(c)}
      <p class="cs-tools-status" role="status">Enregistrement automatique</p>
      <div class="cs-tools-export"><h4>Exporter</h4>
        <button type="button" data-action="_exportMenuPDF" data-id="${_esc(c.id)}" title="Imprimer ou enregistrer un PDF">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6z"/></svg>PDF
        </button>
        <button type="button" data-action="_exportMenuJSON" data-id="${_esc(c.id)}" title="Sauvegarder les données du personnage">
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>JSON
        </button>
      </div>
      <button type="button" class="cs-tools-delete" data-action="deleteChar" data-id="${_esc(c.id)}">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15M10 10v7m4-7v7"/></svg>
        Supprimer le personnage…
      </button>`,
    onClose:() => {
      _characterTitlesSortable?.destroy();
      _characterTitlesSortable = null;
    },
  });
  if (!panel) return;
  panel.dataset.id = c.id;
  _initCharacterTitlesSortable(c);
  panel.querySelector('[data-field=nom]').focus({ preventScroll:true });
}

function _titleItem(c, titre, index) {
  return `<div class="ids-title-item">
    <span class="ids-title-handle" title="Glisser pour réordonner" aria-hidden="true">⠿</span>
    <input class="ids-inline" data-change="identityTitleCommit" data-id="${_esc(c.id)}" data-identity-title data-index="${index}" data-original="${_esc(titre)}" value="${_esc(titre)}" maxlength="80" aria-label="Titre ${index + 1}">
    <button type="button" data-action="identityRemoveTitle" data-id="${_esc(c.id)}" data-index="${index}" aria-label="Retirer ce titre">×</button>
  </div>`;
}

function _titleLine(c, canEdit) {
  const titles = Array.isArray(c.titres) ? c.titres.join(' · ') : '';
  if (!canEdit && !titles) return '';
  return `<div class="ids-titles" data-id="${_esc(c.id)}">
    ${titles ? `<span title="${_esc(titles)}">${_esc(titles)}</span>` : ''}
    ${canEdit ? `<button type="button" class="ids-quick-title" data-action="sheetAddTitle" title="Ajouter un titre" aria-label="Ajouter un titre">
      <svg class="nav-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>${titles ? '' : 'Ajouter un titre'}
    </button>` : ''}
  </div>`;
}

function _titleManager(c) {
  const titres = Array.isArray(c.titres) ? c.titres : [];
  return `<div class="ids-title-list" id="identity-title-list-${_esc(c.id)}">
    ${titres.map((title,i) => _titleItem(c,title,i)).join('')}
  </div>
  <div class="cs-tools-add">
    <input class="ids-inline ids-title-new" data-change="identityAddTitle" data-id="${_esc(c.id)}" placeholder="Nouveau titre" maxlength="80" aria-label="Ajouter un titre">
    <button type="button" data-action="focusTitle" aria-label="Ajouter un titre">+</button>
  </div>`;
}

let _characterTitlesSortable = null;

function _initCharacterTitlesSortable(c) {
  const host = document.getElementById(`identity-title-list-${c.id}`);
  if (!host) return;
  _characterTitlesSortable = makeSortable(host, {
    prefix: 'char-title',
    draggable: '.ids-title-item',
    handle: '.ids-title-handle',
    fallbackOnBody: false,
    onEnd: () => _saveTitles(host),
  });
}

function _rerenderIdentity(c) {
  const current = document.getElementById('cs-sidebar');
  if (!current) { renderCharSheet(c, charSession.getCurrentCharTab() || 'combat'); return; }
  const scrollTop = current.scrollTop || 0;
  const pvMax = calcPVMax(c);
  const pmMax = calcPMMax(c);
  const pvCur = c.hp ?? c.pvActuel ?? pvMax;
  const pmCur = c.pmActuel ?? c.pm ?? pmMax;
  const pvPct = pct(pvCur, pvMax);
  const pmPct = pct(pmCur, pmMax);
  const xpCur = c.exp || 0;
  const xpPalier = calcPalier(c.niveau || 1);
  const deckUsage = getDeckUsage(c.deck_sorts);
  const wrap = document.createElement('div');
  wrap.innerHTML = _buildSidebarHtml(c, canControlCharacter(c), {
    pvCur, pvMax, pvPct,
    hpBarCls: pvPct < 25 ? 'vital-bar-fill low' : pvPct < 50 ? 'vital-bar-fill mid' : 'vital-bar-fill',
    pmCur, pmMax, pmPct,
    xpCur, xpPalier, xpPct: pct(xpCur, xpPalier),
    deckActifs: deckUsage.used,
    deckFree: deckUsage.free,
    deckMax: calcDeckMax(c),
  });
  const next = wrap.firstElementChild;
  current.replaceWith(next);
  _mountSheetShortcuts(next);
  _syncPopoverButtons(next);
  _syncCalc(c);
  next.scrollTop = scrollTop;
  placeFlyout();
}

function _removeIdentityPopover() {
  document.getElementById('identity-popover-layer')?.remove();
}

function _syncPopoverButtons(side) {
  side?.querySelectorAll('button[data-popover]').forEach(button => {
    button.setAttribute('aria-expanded', String(button.dataset.popover === _identityUi.popover));
  });
}

// (Re)dessine le popover d'identité actuellement ouvert pour `c`, positionné sous
// son ancre. Séparé de _toggleIdentityPopover pour pouvoir rafraîchir le contenu
// après un chargement asynchrone (galerie de portraits) sans re-basculer l'état.
function _paintIdentityPopover(c, btn = null) {
  const ui = _identityStateFor(c);
  const side = document.getElementById('cs-sidebar');
  _syncPopoverButtons(side);
  _removeIdentityPopover();
  if (!ui.popover || !side) return;
  const xpCur = c.exp || 0;
  const xpPalier = calcPalier(c.niveau || 1);
  const layer = document.createElement('div');
  layer.id = 'identity-popover-layer';
  // Après un ajustement le bouton initial peut avoir été remplacé, pas le panneau.
  layer.dataset.trigger = btn?.classList[0] || '';
  layer.className = 'cs-v3 ids-pop-layer';
  layer.setAttribute('style', _auraStyleVars(c));
  layer.innerHTML = _identityPopoverHtml(c, canControlCharacter(c), {
    xpCur,
    xpPalier,
    xpPct: pct(xpCur, xpPalier),
  });
  document.body.appendChild(layer);
  requestAnimationFrame(() => {
    const popover = layer.querySelector('.ids-pop');
    if (!popover || !layer.isConnected) return;
    const anchorSel = { status: '.ids-life', builds: '.ids-build', portraits: '.ids-portrait', xp: '.ids-level' }[ui.popover];
    const preferred = ui.popover === 'xp' && btn?.isConnected ? btn : side.querySelector(anchorSel);
    const anchor = preferred?.offsetWidth ? preferred : btn || side.querySelector('.ids-portrait');
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    const halfWidth = popover.offsetWidth / 2;
    const left = Math.max(halfWidth + 12, Math.min(window.innerWidth - halfWidth - 12, rect.left + rect.width / 2 + 10));
    popover.style.left = `${Math.round(left)}px`;
    popover.style.top = `${Math.round(rect.bottom + 8)}px`;
    if (ui.popover !== 'builds') popover.style.maxHeight = `${Math.max(108, window.innerHeight - rect.bottom - 20)}px`;
    if (ui.popover === 'builds') {
      const room = window.innerHeight - rect.bottom - 20;
      const below = room >= Math.min(popover.offsetHeight, 280);
      if (below) popover.style.maxHeight = `${room}px`;
      else popover.style.top = `${Math.max(12, Math.round(window.innerHeight - popover.offsetHeight - 12))}px`;
      const first = popover.querySelector('.ids-build-activate:not(:disabled), .ids-build-create');
      if (btn?.matches(':focus-visible')) first?.focus({ preventScroll:true });
      popover.addEventListener('keydown', event => {
        if (event.isComposing || event.defaultPrevented) return;
        const field = event.target.closest('.ids-build-rename');
        if (field && event.key === 'Escape') {
          event.preventDefault(); event.stopPropagation();
          _cancelBuildEdit(field);
        } else if (field && event.target.matches('input') && event.key === 'Enter') {
          event.preventDefault();
          field.querySelector('.ids-build-save').click();
        } else if (event.key === 'Escape') {
          anchor.querySelector('button')?.focus({ preventScroll:true });
        } else if (!field && ['ArrowDown','ArrowUp'].includes(event.key)) {
          const options = [...popover.querySelectorAll('.ids-build-activate:not(:disabled),.ids-build-create')];
          const from = options.indexOf(event.target);
          event.preventDefault();
          options[(Math.max(0, from) + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length]?.focus();
        }
      });
    }
    if (ui.popover === 'xp' && !window.matchMedia('(pointer: coarse)').matches) {
      layer.querySelector(`#xp-add-input-${CSS.escape(c.id)}`)?.focus({ preventScroll: true });
    }
    if (ui.popover === 'portraits') _initPortraitGallerySortable(c);
  });
}

function _toggleIdentityPopover(btn) {
  closeFlyout();
  const c = getCharacterById(btn.dataset.id) || charSession.getCurrentChar();
  if (!c) return;
  const ui = _identityStateFor(c);
  ui.popover = ui.popover === btn.dataset.popover ? null : btn.dataset.popover;
  _paintIdentityPopover(c, btn);
  // La galerie vit dans un document à part : charge-la à la volée puis redessine.
  if (ui.popover === 'portraits' && getCachedCharacterPortraits(c.id) == null) {
    loadCharacterPortraits(c.id)
      .then(() => {
        if (_identityUi.charId === c.id && _identityUi.popover === 'portraits' && btn.isConnected) {
          _paintIdentityPopover(c, btn);
        }
      })
      .catch(error => console.warn('[characters] Chargement des portraits', error));
  }
}

async function _openCharacterPortraitViewer(btn) {
  const c = getCharacterById(btn.dataset.id) || charSession.getCurrentChar();
  if (!c?.photo) return;
  const src = await characterOriginalPhotoFor(c);
  openImageLightbox({
    src,
    alt: `Portrait complet de ${c.nom || 'ce personnage'}`,
  });
}

// ── Galerie de portraits (popover) ───────────────────────────────────────────
const _galleryPortrait = (c, portraitId) => (getCachedCharacterPortraits(c?.id) || []).find(p => p.id === portraitId);

async function _setCharacterPortrait(btn) {
  const c = getCharacterById(btn.dataset.id) || charSession.getCurrentChar();
  if (!c || !canControlCharacter(c)) return;
  const p = _galleryPortrait(c, btn.dataset.portraitId);
  if (!p || p.photo === c.photo) return;
  const prev = { photo: c.photo, photoOriginal: c.photoOriginal, photoZoom: c.photoZoom, photoX: c.photoX, photoY: c.photoY };
  c.photo = p.photo; c.photoOriginal = null; c.photoZoom = 1; c.photoX = 0; c.photoY = 0;
  try {
    await saveBuildPatch(c.id, c, { photo: p.photo, photoOriginal: null, photoZoom: 1, photoX: 0, photoY: 0 });
    _rerenderIdentity(c);
    _paintIdentityPopover(c);
    showNotif('Portrait affiché mis à jour.', 'success');
  } catch (error) {
    Object.assign(c, prev);
    notifySaveError(error);
  }
}

async function _removeCharacterPortrait(btn) {
  const c = getCharacterById(btn.dataset.id) || charSession.getCurrentChar();
  if (!c || !canControlCharacter(c)) return;
  try {
    await removeCharacterPortrait(c.id, btn.dataset.portraitId);
    _paintIdentityPopover(c);
  } catch (error) {
    notifySaveError(error);
  }
}

function _identityFieldSaved(input) {
  const status = input.closest('#cs-sheet-tools')?.querySelector('.cs-tools-status');
  if (status) status.textContent = 'Modifications enregistrées';
  input.classList.add('is-saved');
  setTimeout(() => input.isConnected && input.classList.remove('is-saved'), 900);
}

async function _identityInlineCommit(input) {
  const c = getCharacterById(input.dataset.id);
  const field = input.dataset.field;
  if (!c || !canControlCharacter(c) || !['nom', 'classe', 'race'].includes(field)) return;
  const previous = input.dataset.original ?? String(c[field] || '');
  const next = input.value.trim();
  if (field === 'nom' && !next) { input.value = previous; return; }
  if (next === previous) return;
  c[field] = next;
  const sync = value => {
    input.value = input.title = input.dataset.original = value;
    if (charSession.getCurrentChar()?.id !== c.id) return;
    const fieldInHeader = document.querySelector(`#cs-sidebar input[data-field="${field}"]`);
    if (!fieldInHeader) return;
    if (field === 'nom') {
      const current = document.querySelector('#char-sheet-area .cs-pick-current strong');
      if (current) {
        current.textContent = value;
        current.parentElement.dataset.nameSize = _sheetNameSize(value);
        current.closest('button').title = value + ' — Choisir un personnage';
      }
    }
    fieldInHeader.value = fieldInHeader.title = fieldInHeader.dataset.original = value;
    const label = fieldInHeader.parentElement.querySelector('h2');
    if (field === 'nom' && label) label.textContent = value;
  };
  sync(next);
  try {
    await updateInCol('characters', c.id, { [field]: next });
    _identityFieldSaved(input);
    if (field === 'nom') {
      document.querySelectorAll(`#char-pills .char-pill[data-charid="${CSS.escape(c.id)}"] .char-pill-name`).forEach(el => { el.textContent = next; });
    }
  } catch (error) {
    if (c[field] === next) {
      c[field] = previous;
      sync(previous);
    }
    notifySaveError(error);
  }
}

function _identityTitleCommit(input) {
  input.value = input.value.trim();
  if (input.value === input.dataset.original) return;
  const host = input.closest('.ids-title-list');
  if (input.value) input.dataset.original = input.value;
  else input.closest('.ids-title-item').remove();
  return _saveTitles(host);
}

function _identityAddTitle(input) {
  const c = getCharacterById(input.dataset.id);
  const title = input.value.trim();
  if (!c || !canControlCharacter(c) || !title) return;
  const host = input.closest('#cs-sheet-tools').querySelector('.ids-title-list');
  if ([...host.querySelectorAll('input')].some(item => _norm(item.value) === _norm(title))) {
    input.value = '';
    input.closest('#cs-sheet-tools').querySelector('.cs-tools-status').textContent = 'Ce titre est déjà présent.';
    return;
  }
  input.value = '';
  host.insertAdjacentHTML('beforeend', _titleItem(c, title, host.children.length));
  return _saveTitles(host);
}

function _identityRemoveTitle(btn) {
  const host = btn.closest('.ids-title-list');
  btn.closest('.ids-title-item').remove();
  return _saveTitles(host);
}

function _quickTitle(btn) {
  const line = btn.closest('.ids-titles');
  const character = getCharacterById(line.dataset.id);
  if (!character || !canControlCharacter(character)) return;
  closeFlyout();
  line.insertAdjacentHTML('beforeend', `<form class="ids-title-draft">
    <input type="text" maxlength="80" autocomplete="off" placeholder="Nouveau titre" aria-label="Nouveau titre" required>
    <button type="submit" aria-label="Enregistrer le titre" title="Enregistrer (Entrée)">
      <svg class="nav-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></svg>
    </button>
    <button type="button" aria-label="Annuler" title="Annuler (Échap)">
      <svg class="nav-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12M6 18 18 6"/></svg>
    </button>
  </form>`);
  const form = line.querySelector('form');
  const input = form.querySelector('input');
  const cancel = () => { form.remove(); btn.focus({ preventScroll:true }); };
  form.querySelector('button[type=button]').addEventListener('click', cancel);
  form.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); cancel(); }
  });
  form.addEventListener('submit', e => {
    e.preventDefault();
    const title = input.value.trim();
    if (!title) return cancel();
    if (getCharacterById(line.dataset.id)?.titres?.some(t => _norm(t) === _norm(title))) {
      showNotif('Ce titre est déjà présent.', 'info');
      input.select();
      return;
    }
    _saveTitles(line, title);
    document.querySelector('#cs-sidebar .ids-quick-title')?.focus({ preventScroll:true });
  });
  input.focus({ preventScroll:true });
}

async function _saveTitles(host, added = '') {
  const panel = host.closest('#cs-sheet-tools');
  const c = getCharacterById((panel || host).dataset.id);
  if (!c || !canControlCharacter(c)) return;
  const before = Array.isArray(c.titres) ? c.titres : [];
  const titres = added ? [...before, added] : [...host.querySelectorAll('.ids-title-item')].map((row, i) => {
    const input = row.querySelector('input');
    input.dataset.index = row.querySelector('button').dataset.index = String(i);
    input.setAttribute('aria-label', `Titre ${i + 1}`);
    return input.value.trim();
  }).filter(Boolean);
  if (titres.length === before.length && titres.every((t,i) => before[i] === t)) return;
  c.titres = titres;
  const sync = () => {
    if (charSession.getCurrentChar()?.id !== c.id) return;
    const level = document.querySelector('#cs-sidebar .ids-level-row');
    level?.querySelector('.ids-titles')?.remove();
    level?.insertAdjacentHTML('beforeend', _titleLine(c, canControlCharacter(c)));
    placeFlyout();
  };
  sync();
  try {
    await updateInCol('characters', c.id, { titres });
    if (panel) _identityFieldSaved(host);
    else if (charSession.getCurrentChar()?.id === c.id) showNotif('Titre ajouté : ' + added, 'success');
  } catch (error) {
    if (c.titres === titres) {
      c.titres = before;
      if (panel) host.innerHTML = before.map((title,i) => _titleItem(c,title,i)).join('');
      sync();
    }
    notifySaveError(error);
  }
}

async function _setCharacterLifeStatus(el) {
  const c = getCharacterById(el.dataset.id) || charSession.getCurrentChar();
  if (!c || !canControlCharacter(c)) return;
  const next = CHARACTER_LIFE_STATUSES[el.dataset.status] ? el.dataset.status : 'alive';
  const previous = _characterLifeStatus(c);
  if (next === previous) return;
  c.lifeStatus = next;
  _identityUi.popover = null;
  _removeIdentityPopover();
  _rerenderIdentity(c);
  try {
    await updateInCol('characters', c.id, { lifeStatus: next });
  } catch (error) {
    c.lifeStatus = previous;
    _rerenderIdentity(c);
    notifySaveError(error);
  }
}

function _closeIdentityPopover() {
  if (!_identityUi.popover) return;
  _identityUi.popover = null;
  _syncPopoverButtons(document.getElementById('cs-sidebar'));
  _removeIdentityPopover();
}

// Met à jour les valeurs du popover XP sans remplacer son nœud DOM. Cela
// conserve sa position, l'input de gain éventuel et supprime tout clignotement
// pendant les clics répétés sur le niveau manuel.
function _syncIdentityXpPopover(c) {
  const popover = document.querySelector('#identity-popover-layer .ids-pop-xp');
  if (!popover || _identityStateFor(c).popover !== 'xp') return;
  const level = Number(c.niveau) || 1;
  const xpCur = Number(c.exp) || 0;
  const xpPalier = calcPalier(level);
  const xpPct = pct(xpCur, xpPalier);
  const ready = xpPalier > 0 && xpCur >= xpPalier;
  const head = popover.querySelector('.ids-xp-pop-head');
  if (head?.children[0]) head.children[0].textContent = `Niveau ${level}`;
  if (head?.children[1]) head.children[1].textContent = `${xpPct}%`;
  popover.querySelector('.ids-xp-track i')?.style.setProperty('width', `${xpPct}%`);
  const current = popover.querySelector('.ids-xp-current, .ids-xp-current-line > b');
  if (current) current.textContent = _identityNumber(xpCur);
  const threshold = popover.querySelector('.ids-xp-current-line > span');
  if (threshold) threshold.textContent = `/ ${_identityNumber(xpPalier)} XP`;
  const manualValue = popover.querySelector('.ids-level-value');
  if (manualValue) manualValue.textContent = String(level);
  const next = popover.querySelector('.ids-next-level');
  if (next) next.innerHTML = _nextLevelHtml(c);

  let levelUp = popover.querySelector('.ids-levelup');
  if (!ready) {
    levelUp?.remove();
    return;
  }
  if (!levelUp) {
    const add = popover.querySelector('.ids-xp-add');
    add?.insertAdjacentHTML('afterend', `<button type="button" class="ids-levelup" data-action="identityLevelUp" data-id="${c.id}"></button>`);
    levelUp = popover.querySelector('.ids-levelup');
  }
  if (levelUp) levelUp.innerHTML = `Niveau ${level + 1}<small>Garde ${xpCur - xpPalier} XP</small>`;
}

// Une mise à jour de la table ou du MJ ne doit ni fermer un éditeur, ni
// démonter les menus de la fiche. Ne rafraîchir que les éléments concernés.
function _syncSheet(previous, c) {
  const panel = document.getElementById('char-tab-content');
  if (!panel || panel.dataset.renderedCharId !== c.id || c === previous) return;
  const changed = key => previous?.[key] !== c[key] && (typeof c[key] !== 'object'
    || JSON.stringify(previous?.[key]) !== JSON.stringify(c[key]));
  const tab = charSession.getCurrentCharTab();
  const canEdit = charSession.getCanEditChar();
  const equipment = changed('equipement') || changed('activeBuildId');
  const stats = equipment || ['niveau', 'stats', 'statsBonus', 'statsLevelUps'].some(changed);
  const items = changed('inventaire');
  const spells = changed('deck_sorts');
  const mastery = changed('maitrises');
  const techniques = mastery || changed('weaponSpecialties');
  const talents = changed('capacites') || changed('competences');
  const money = changed('or') || changed('compte');
  const identity = stats || ['nom', 'classe', 'race', 'exp', 'pvBase', 'pmBase', 'photo', 'portraitUrl',
    'photoX', 'photoY', 'photoZoom', 'titres', 'lifeStatus', 'aura', 'auraColor', 'isDefault', 'uid', 'ownerPseudo'].some(changed);
  if (identity) {
    const field = document.querySelector('#cs-sidebar :is(input,textarea,select):focus');
    if (field) {
      field.addEventListener('blur', () => requestAnimationFrame(() => {
        const current = charSession.getCurrentChar();
        if (current?.id === c.id && panel.isConnected && !document.querySelector('#cs-sidebar :focus')) {
          _refreshIdentityProgression(current, {syncTab:false});
        }
      }), { once:true });
    } else _refreshIdentityProgression(c, {syncTab:false});
  }
  if (!identity && (techniques || talents)) _syncIdentityXpPopover(c);
  if (['hp', 'pm', 'pvActuel', 'pmActuel'].some(changed)) syncVitalDisplay(c);
  if (money) {
    const gold = document.querySelector('#cs-sidebar .or-card-amount');
    if (gold) gold.textContent = formatGold(calcOr(c));
  }
  if (changed('controlRelayUid') || changed('controlDelegates')) {
    const host = document.getElementById('cs-relay');
    if (host) host.innerHTML = _sheetController(c,canEdit);
    if (currentFlyout()?.id === 'cs-controllers') closeFlyout(true);
  }

  if (items || spells || stats) {
    const deck = document.querySelector('#cs-sidebar [data-calc="deck"] b');
    if (deck) deck.innerHTML = `${getDeckUsage(c.deck_sorts).used}<small>/${calcDeckMax(c)}</small>`;
  }
  if (!identity && (money || items || spells)) _syncCalc(c);
  if (stats && tab === 'profil') {
    const radar = panel.querySelector('.pf-radar .radar-wrap');
    if (radar) radar.outerHTML = profileRadarHtml(c);
  }
  if (isSheetOverview(tab) && (items || spells || stats || mastery || ['exp', 'notesList', 'quetes'].some(changed))) {
    _renderTabV3(tab, c, canEdit);
  } else if ((tab === 'inv' && (items || stats || money))
    || (tab === 'combat' && techniques && !panel.querySelector('.fs-mname input:focus'))
    || (tab === 'capacites' && talents) || (tab === 'sorts' && mastery)
    || (stats && ['combat','capacites','sorts'].includes(tab))) {
    _renderTabV3(tab, c, canEdit);
  }
}

// Conserver le focus et la cible du clic tant que les droits sont les mêmes.
// Le résultat, les totaux et l'état des boutons viennent du rendu commun.
function _refreshScores(c) {
  const root = document.getElementById('cs-stats-banner');
  if (!root || root.querySelector('input:focus')) return;
  const html = _buildStatTilesHtml(c, canControlCharacter(c));
  if (!root.classList.contains('stats-open')) {
    root.innerHTML = html;
    return;
  }
  const template = document.createElement('template');
  template.innerHTML = html;
  const next = template.content;
  const buttons = 'button[data-key]';
  const current = root.querySelectorAll(buttons);
  const updated = next.querySelectorAll(buttons);
  if (current.length !== updated.length) {
    root.replaceChildren(next);
    return;
  }
  current.forEach((button, i) => {
    const replacement = updated[i];
    button.disabled = replacement.disabled;
    if (button.matches('.cs-score-base')) {
      button.textContent = replacement.textContent;
      button.setAttribute('aria-label', replacement.getAttribute('aria-label'));
    }
  });
  const values = '.cs-score-strip, .cs-score-steps b, tbody td:not(:has(button)), tfoot';
  const fields = next.querySelectorAll(values);
  root.querySelectorAll(values).forEach((el, i) => el.replaceWith(fields[i]));
  for (const selector of ['.cs-stats-toggle', '[role=status]']) {
    const el = root.querySelector(selector);
    const fresh = next.querySelector(selector);
    el.className = fresh.className;
    el.replaceChildren(...fresh.childNodes);
  }
}

function _refreshIdentityProgression(c, {syncTab = true} = {}) {
  if (!c || charSession.getCurrentChar()?.id !== c.id) return;
  _rerenderIdentity(c);
  _syncIdentityXpPopover(c);
  _refreshScores(c);
  // Le niveau est changé localement avant la réponse de la fiche en direct.
  // Celle-ci peut donc déjà voir le nouveau niveau et ne détecter aucun écart.
  const panel = document.getElementById('char-tab-content');
  if (syncTab && panel?.dataset.renderedCharId === c.id &&
      Number(panel.dataset.renderedLevel) !== (Number(c.niveau) || 1)) {
    const tab = charSession.getCurrentCharTab();
    if (isSheetOverview(tab) || ['combat','capacites','sorts','inv'].includes(tab)) {
      _renderTabV3(tab, c, charSession.getCanEditChar());
    }
  }
  placeFlyout();
}

async function _adjustIdentityLevel(btn) {
  const c = getCharacterById(btn.dataset.id);
  if (!c || !STATE.isAdmin) return;
  const next = Math.max(1, Math.min(20, (Number(c.niveau) || 1) + Number(btn.dataset.delta || 0)));
  if (next === Number(c.niveau || 1)) return;
  const previous = c.niveau;
  c.niveau = next;
  // Retour visuel optimiste et ciblé : le popover existant reste physiquement
  // en place tandis que la colonne recalcule ses valeurs dépendantes du niveau.
  _refreshIdentityProgression(c);
  try {
    await updateInCol('characters', c.id, { niveau: next });
  } catch (error) {
    // Un clic plus récent peut déjà avoir avancé le niveau : ne pas l'écraser.
    if (Number(c.niveau) === next) c.niveau = previous;
    _refreshIdentityProgression(c);
    notifySaveError(error);
  }
}

async function _identityLevelUp(btn) {
  const c = await levelUpChar(btn.dataset.id, { render: false });
  _refreshIdentityProgression(c);
}

async function _identityAddXp(btn) {
  const c = await addXpDelta(btn.dataset.id, { render: false });
  _refreshIdentityProgression(c);
}

function renderCharSheet(c, keepTab) {
  closeFlyout();
  _closeIdentityPopover();
  const area = document.getElementById('char-sheet-area');
  if (!area) return;
  _spellsMod?.clearSpellHost();   // fiche perso affichée → moteur de sorts sur STATE.activeChar (annule un éventuel override PNJ)
  if (c?.id) {
    recordRecentNavigation({ type: 'character', id: c.id, title: c.nom || '' });
    rememberRecentCharacter(c.id);   // raccourcis « fiches récentes » du sélecteur
  }
  if (area.querySelector('#journal-body')) releaseJournal();
  const profile = area.querySelector('#char-tab-content[data-rendered-tab="profil"]');
  if (profile) releaseCharProfil(profile, !!keepTab && keepTab !== 'profil');
  const previousCharId = area.querySelector('#char-tab-content')?.dataset.renderedCharId;
  const sheetViewContext = previousCharId === c?.id
    ? captureViewContext(area, { includeWindow: true, includeFocus: true })
    : null;
  applyActiveBuild(c);
  const canEdit = canControlCharacter(c);

  const v3Tab = _resolveV3Tab(keepTab || charSession.getCurrentCharTab() || 'combat');
  // Source unique : le perso rendu EST le perso actif et celui que relit
  // charSession.getCurrentChar(). Sans ça, une édition qui mute STATE.activeChar
  // et un re-render qui relit getCurrentChar() divergeaient → « faut refresh ».
  STATE.activeChar = c;
  charSession.set(c, canEdit, v3Tab);
  // Le routeur a déjà ajouté l’entrée de page. Compléter #characters avec
  // la première fiche sans intercaler une entrée qui rouvrirait le favori.
  setRouteSub('characters', _characterRouteSub(c.id, v3Tab), { replace: !area.querySelector('#cs-sidebar') });

  // ── Valeurs dérivées ──────────────────────────
  const pvMax  = calcPVMax(c), pmMax = calcPMMax(c);
  // PV/PM courants connectés au VTT : le VTT écrit `hp` (PV) et `pm` (PM) sur le
  // doc perso → on les lit en priorité pour refléter les dégâts/soins du VTT.
  const pvCur  = c.hp ?? c.pvActuel ?? pvMax, pmCur = c.pmActuel ?? c.pm ?? pmMax;
  const pvPct  = pct(pvCur, pvMax), pmPct = pct(pmCur, pmMax);
  const xpCur  = c.exp || 0, xpPalier = calcPalier(c.niveau || 1), xpPct = pct(xpCur, xpPalier);
  const deckUsage  = getDeckUsage(c.deck_sorts);
  const deckActifs = deckUsage.used;
  const deckFree   = deckUsage.free;
  const deckMax    = calcDeckMax(c);
  const hpBarCls   = pvPct < 25 ? 'vital-bar-fill low' : pvPct < 50 ? 'vital-bar-fill mid' : 'vital-bar-fill';

  // ── Sous-composants HTML ───────────────────────
  const tilesHtml      = _buildStatTilesHtml(c, canEdit);
  const tabsHtml       = _buildTabsHtml(c, v3Tab);

  _identityStateFor(c);
  const sidebarHtml = _buildSidebarHtml(c, canEdit, { pvCur, pvMax, pvPct, hpBarCls, pmCur, pmMax, pmPct, xpCur, xpPalier, xpPct, deckActifs, deckFree, deckMax });
  const mainColHtml = _buildMainColHtml(v3Tab);

  area.innerHTML = `<div class="cs-v3" style="${_auraStyleVars(c)}">
  <div class="cs-top">
    <div class="cs-top-in">
      <div class="cs-top-row" id="cs-sheet-actions">
        <button type="button" class="cs-open-roster" data-action="toggleCharPicker" aria-haspopup="dialog" aria-expanded="false" aria-controls="cs-roster" aria-label="Toutes les fiches — Changer de personnage" title="Toutes les fiches">
          <svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-users"/></svg>
          <span class="cs-roster-full">Toutes les fiches</span><span class="cs-roster-short">Fiches</span>
        </button>
        <button type="button" class="cs-find" data-action="sheetFind" aria-haspopup="dialog" aria-keyshortcuts="/" aria-label="Chercher dans la fiche">
          <svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-search"/></svg>
          <span>Chercher dans la fiche…</span><kbd>/</kbd>
        </button>
        ${canEdit ? `<button type="button" class="ids-expand" data-action="sheetIdentityToggle" aria-expanded="false" aria-controls="cs-sheet-tools" aria-haspopup="dialog" aria-label="Modifier la fiche" title="Identité, titres et export">
          <svg aria-hidden="true" class="nav-icon" viewBox="0 0 24 24"><path d="m4 16 12-12a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg><span>Modifier la fiche</span>
        </button>` : ''}
      </div>
    </div>
  </div>
  <div class="cs-identity">
    ${sidebarHtml}
  </div>
  <nav class="tabs-v3" id="char-tabs-v3" role="tablist" aria-label="Sections de la fiche personnage" data-no-persist-view>
    ${tabsHtml}
  </nav>
  <div class="cs-section-stats">
    <div class="cs-scores${statsEditorId === c.id ? ' stats-open' : ''}" id="cs-stats-banner" role="group" aria-label="Caractéristiques">
      ${tilesHtml}
    </div>
  </div>
  <div class="app-shell">
    <div class="sheet">
      ${mainColHtml}
    </div>
  </div>
</div>`;


  _mountSheetActions(area);
  // Le sélecteur conserve l'onglet, mais pas le décalage d'une autre
  // fiche (notamment si sa liste ou un détail était déplié).
  if (previousCharId && previousCharId !== c.id) _restoreTabScroll(0, true);
  area.onscroll = _fitSheetReader;
  _fitSheetReader();
  _renderTabV3(v3Tab, c, canEdit);

  restoreViewContextAfterRender(area, sheetViewContext, {
    includeWindow: true,
    includeFocus: true,
    shouldRestore: () => charSession.getCurrentChar()?.id === c.id,
  });
}


function _renderTab(leafTab, c, canEdit) {
  // Legacy router — devient un proxy vers V3.
  _renderTabV3(_resolveV3Tab(leafTab), c, canEdit);
}

// ══════════════════════════════════════════════════════════════════════════════
// V3 — Tab router (6 onglets)
// ══════════════════════════════════════════════════════════════════════════════
function _renderTabV3(tab, c, canEdit) {
  const area = document.getElementById('char-tab-content');
  if (!area) return;
  const samePanel = area.dataset.renderedTab === tab && area.dataset.renderedCharId === String(c?.id || '');
  const viewContext = samePanel
    ? captureViewContext(area, { includeFocus: true })
    : null;
  const savedScroll = samePanel ? _readTabScroll(area) : null;
  const sub = getCurrentJournalSub() || 'notes';
  const renders = {
    combat:    () => renderCharCombatV3(c, canEdit),
    capacites: () => renderCharCapacites(c, canEdit),
    sorts:     () => {
      if (!_spellsMod) return loadingHtml('Chargement des sorts…');
      _spellsMod.clearSpellHost();   // onglet Sorts de la fiche → moteur sur le perso, pas un PNJ resté hôte
      return _spellsMod.renderCharDeck(c, canEdit);
    },
    inv:     () => renderCharInventaire(c, canEdit),
    compte:  () => renderCharLedger(c, canEdit),
    journal: () => renderCharJournal(c, canEdit, sub),
    profil:  () => renderCharProfilV3(c, canEdit),
  };
  const brief = isSheetOverview(tab);
  const sheet = area.closest('.cs-v3');
  if (sheet) {
    sheet.dataset.section = brief ? 'apercu' : tab;
    const scopedSearch = tab === 'sorts' || tab === 'inv' || tab === 'journal';
    const find = document.querySelector('#cs-sheet-actions .cs-find');
    if (find) {
      find.querySelector('kbd').hidden = scopedSearch;
      if (scopedSearch) find.removeAttribute('aria-keyshortcuts');
      else find.setAttribute('aria-keyshortcuts', '/');
    }
  }
  area.setAttribute('aria-labelledby', 'cs-tab-' + (brief ? 'apercu' : tab));
  if (area.dataset.renderedTab === 'journal') releaseJournal();
  if (area.dataset.renderedTab === 'profil') releaseCharProfil(area, tab !== 'profil');
  // Déplacer l'éditeur existant plutôt que dupliquer les champs et leurs identifiants.
  const stats = document.getElementById('cs-stats-banner');
  const content = brief ? sheetOverviewHtml(c, tab, canEdit) : renders[tab]?.() || '';
  // Pendant la recherche, garder le champ monté (sélection, composition IME).
  const library = samePanel && tab === 'sorts' && document.activeElement?.id === 'cs-sorts-search'
    ? area.querySelector('.cs-grim') : null;
  if (brief && samePanel && stats && area.contains(stats)) {
    // L'éditeur de points doit rester monté : valider une base au blur ne
    // doit pas démonter le bouton que l'on est en train de cliquer.
    const next = document.createElement('template');
    next.innerHTML = content;
    area.querySelector('#prep-reader')?.remove();
    for (const selector of ['.prep-loadout', '.prep-extra']) {
      area.querySelector(selector).replaceWith(next.content.querySelector(selector));
    }
    area.querySelector('.prep-grid').append(next.content.querySelector('#prep-reader'));
  } else if (library) {
    const next = document.createElement('template');
    next.innerHTML = content;
    const updated = next.content.querySelector('.cs-grim');
    if (updated?.querySelector('.cs-grim-body') && library.querySelector('.cs-grim-body')) {
      for (const selector of ['.cs-grim-body', '.cs-lib-secondary']) {
        library.querySelector(selector).replaceWith(updated.querySelector(selector));
      }
      library.className = updated.className;
    } else area.innerHTML = content;
  } else area.innerHTML = content;
  area.dataset.renderedTab = tab;
  area.dataset.renderedCharId = c?.id || '';
  area.dataset.renderedLevel = Number(c?.niveau) || 1;
  if (!samePanel) {
    area.classList.remove('cs-tab-fadein');
    void area.offsetWidth;
    area.classList.add('cs-tab-fadein');
  }
  if (tab === 'profil') {
    bindCharProfilV3(area);
  }
  if (tab === 'journal') bindJournal(c, canEdit);
  if (tab === 'sorts' && _spellsMod) { _bindSortsCatDrag(c, canEdit); _spellsMod.bindSortCardsDnd(c, canEdit); }
  if (tab === 'sorts' && !_spellsMod) {
    // Après l'import, relire la fiche et les droits COURANTS : un snapshot a pu
    // remplacer l'objet `c` pendant le chargement (sinon un glisser-déposer
    // réécrirait un deck périmé).
    const still = charTabGuard('sorts');
    _loadSpells().then(() => {
      if (still()) _renderTabV3('sorts', charSession.getCurrentChar(), charSession.getCanEditChar());
    }, () => { if (still()) showNotif('Impossible de charger les sorts. Recharge la page.', 'error'); });
  }
  const statsHost = brief ? area.querySelector('.prep-scores') : sheet?.querySelector('.cs-section-stats');
  if (stats && statsHost && stats.parentElement !== statsHost) statsHost.append(stats);
  mountOverview(area);
  if (brief || tab === 'combat') hydrateSheetArt(area);
  if (tab === 'inv' && !isInventoryCatalogReady()) {
    const still = charTabGuard('inv');
    ensureInventoryCatalog().then(() => {
      if (still() && isInventoryCatalogReady()) {
        _renderTabV3('inv', charSession.getCurrentChar(), charSession.getCanEditChar());
      }
    }, err => console.warn('[inventaire] catalogue indisponible', err));
  }
  _watchSheetReader(area, tab);
  restoreViewContextAfterRender(area, viewContext, {
    includeFocus: true,
    shouldRestore: () => (
      charSession.getCurrentChar()?.id === c.id
      && charSession.getCurrentCharTab() === tab
    ),
  });
  if (samePanel && savedScroll != null) _restoreTabScroll(savedScroll);
}

// ── Drag & drop des catégories de sorts (Sortable.esm.js) ──────────────────
let _sortsCatSortable = null;
function _bindSortsCatDrag(c, canEdit) {
  // Détruit le précédent Sortable s'il existe (évite les leaks au re-render)
  try { _sortsCatSortable?.destroy(); } catch { /* déjà détruit */ }
  _sortsCatSortable = null;
  if (!canEdit) return;
  const wrap = document.getElementById('cs-sort-cats-wrap');
  if (!wrap) return;

  _sortsCatSortable = makeSortable(wrap, {
    prefix: 'cs',
    handle: '.cs-sort-cat-drag',
    draggable: '.cs-sort-cat-block:not(.is-default)',
    delay: 80,
    // Garde le clone de drag dans .cs-v3 (CSS scopé) → rendu correct pendant le drag.
    fallbackOnBody: false,
    onEnd: async () => {
      // Reconstitue l'ordre des cat IDs depuis le DOM (en excluant le bloc __none)
      const newOrderIds = [...wrap.querySelectorAll('.cs-sort-cat-block:not(.is-default)')]
        .map(el => el.dataset.catId)
        .filter(Boolean);
      const currentCats = c.sort_cats || [];
      // Reconstruit le tableau cats dans le nouvel ordre
      const reordered = newOrderIds
        .map(id => currentCats.find(cat => cat.id === id))
        .filter(Boolean);
      // Concatène les éventuelles catégories non présentes dans le DOM (sécurité)
      currentCats.forEach(cat => {
        if (!reordered.find(x => x.id === cat.id)) reordered.push(cat);
      });
      if (JSON.stringify(reordered) === JSON.stringify(currentCats)) return;
      c.sort_cats = reordered;
      try { await updateInCol('characters', c.id, { sort_cats: reordered }); }
      catch (e) { console.warn('[sort cats reorder]', e); }
    },
  });
}

// ══════════════════════════════════════════════════════════════════════════════
// V3 — COMBAT (.weap-card / .armor-card / .cstyle / .elem-chip / .mait-card)
// Renderer compact qui réutilise les helpers data.js (getMainWeapon, traits,
// détection de style, etc.) et préserve les actions existantes (editEquipSlot).
// ══════════════════════════════════════════════════════════════════════════════
// Helper partagé : retourne la liste de badges des bonus offerts par un item
// (stats principales + dérivés PV/PM/Vit./Init.). Utilisé par les armes
// équipées, les armures et l'inventaire pour une présentation cohérente.
const _ITEM_STAT_LABELS = {
  force: 'FOR', dexterite: 'DEX', intelligence: 'INT',
  constitution: 'CON', sagesse: 'SAG', charisme: 'CHA',
};
const _ITEM_DERIVED_LABELS = {
  pvMaxBonus: 'PV', pmMaxBonus: 'PM',
  vitesseBonus: 'Vit.', initiativeBonus: 'Init.',
};
const _ITEM_DERIVED_TONES = {
  pvMaxBonus: 'derived-tone derived-pv',
  pmMaxBonus: 'derived-tone derived-pm',
  vitesseBonus: 'derived-tone derived-speed',
  initiativeBonus: 'derived-tone derived-init',
};
// Bump une valeur de bonus dérivé par le palier d'amélioration Artisan
// (cohérent avec _bumpBonus de char-stats.js : ne bump que les valeurs positives).
function _bumpDerived(val, item) {
  if (!Number.isFinite(val) || val <= 0) return val;
  const up = parseInt(item?.upgrades?.effectBonus);
  if (Number.isFinite(up) && up > 0) return val + up;
  return val;
}
function _itemBonusBadges(it = {}) {
  const out = [];
  // Stats : items utilisent les codes courts (fo/dex/in/sa/co/ch + alias 'for').
  // getItemStatBonus gère tous les alias ET les upgrades (upgrades.statBonus).
  Object.entries(_ITEM_STAT_LABELS).forEach(([fullKey, lbl]) => {
    let b = 0;
    try { b = getItemStatBonus(it, fullKey); } catch (err) { console.debug('[characters] bonus de stat d’objet', err); }
    if (b) out.push({ lbl: `${lbl} ${b>0?'+':''}${b}`, cls: `stat-tone stat-${fullKey}` });
  });
  // Dérivés : applique le palier Artisan (upgrades.effectBonus) sur les positifs.
  Object.entries(_ITEM_DERIVED_LABELS).forEach(([k, lbl]) => {
    const v = _bumpDerived(parseInt(it[k]) || 0, it);
    if (!v) return;
    out.push({ lbl: `${lbl} ${v>0?'+':''}${v}`, cls: _ITEM_DERIVED_TONES[k] });
  });
  return out;
}

function renderCharCombatV3(c, canEdit) {
  const mj = canEdit && STATE.isAdmin;
  const equip = c.equipement || {};
  const inventory = Array.isArray(c.inventaire) ? c.inventaire : [];
  const slotDefs = getEquipmentSlots();
  const weaponSlots = slotDefs.filter(slot => slot.kind === 'weapon');
  const armorSlots = slotDefs.filter(slot => slot.kind !== 'weapon');
  const primarySlot = getPrimaryWeaponSlotId();
  const secondarySlot = getSecondaryWeaponSlotId();
  const equippedInvMap = (() => { try { return getEquippedInventoryIndexMap?.(c) || new Map(); } catch { return new Map(); } })();
  const sourceItem = (slot, fallback = {}) => {
    const index = [...equippedInvMap.entries()].find(([, slots]) => slots.includes(slot))?.[0];
    return Number.isInteger(index) ? (inventory[index] || fallback) : fallback;
  };
  const currentItem = slot => {
    const raw = equip[slot] || {};
    if (slot === primarySlot && !raw.nom && !equip[secondarySlot]?.nom) { try { return getMainWeapon(c) || raw; } catch { return raw; } }
    return raw;
  };
  const rarityOf = (slot, item) => {
    const live = sourceItem(slot, item);
    const level = parseInt(live?.rarete ?? item?.rarete) || 0;
    return { level, label: RARETE_NAMES[level] || '', color: (level >= 2 && RARETE_NAMES[level]) ? (_rareteColor(RARETE_NAMES[level]) || '#7a8fa8') : '' };
  };
  const notable = lvl => lvl >= 2 && !!RARETE_NAMES[lvl];
  const gem = lvl => notable(lvl) ? `<i class="cb-gem" style="--rc:${_rareteColor(RARETE_NAMES[lvl]) || '#7a8fa8'}"></i>` : '';
  const family = item => item?.typeArme || item?.sousType || item?.format || '';
  const plainStyleName = style => String(style?.label || style?.name || 'Sans style').replace(/^[^\p{L}\p{N}]+/u, '').trim() || 'Sans style';

  if (_combatTabUi.charId !== String(c.id || '')) _combatTabUi = { charId: String(c.id || ''), open: null, elManage: false };
  const open = _combatTabUi.open;
  _bindCombatKeys();

  if (!_combatTabCache.styles) { loadCombatStyles().then(styles => { _combatTabCache.styles = styles || []; if (charSession.getCurrentChar()?.id === c.id && charSession.getCurrentCharTab() === 'combat') _renderTabV3('combat', c, canEdit); }).catch(() => { _combatTabCache.styles = []; }); }
  if (!_combatTabCache.dmgTypes) { loadDamageTypes().then(types => { _combatTabCache.dmgTypes = types || []; if (charSession.getCurrentChar()?.id === c.id && charSession.getCurrentCharTab() === 'combat') _renderTabV3('combat', c, canEdit); }).catch(() => { _combatTabCache.dmgTypes = []; }); }
  const styles = _combatTabCache.styles || [];
  const damageTypes = _combatTabCache.dmgTypes || [];
  const damageContextFor = item => resolveWeaponDamageContext(_weaponFormats || [], damageTypes, item || {}, c.elements || []);
  const missRuleFor = context => {
    const rules = getDamageTypeRules(damageTypes, context.damageTypeId || 'physique');
    const effect = getAttackMissEffect({ damageTypeId: context.damageTypeId, isMagicWeapon: context.isMagic, typeRules: rules }, damageTypes);
    return effect === 'half' ? { tone: 'arc', label: '½ dégâts' } : { tone: 'muted', label: '0 dégât' };
  };
  let activeStyle = null; try { activeStyle = detectCombatStyle?.(c, styles); } catch (err) { console.debug('[characters] détection du style de combat', err); }
  const styleColor = activeStyle?.couleur || activeStyle?.color || '#7a8fa8';
  const styleName = activeStyle ? plainStyleName(activeStyle) : 'Aucun style';
  const styleRules = activeStyle ? combatStyleRuleLabels(activeStyle) : [];
  const statKeyOf = item => item?.statAttaque === 'dexterite' ? 'dexterite' : item?.statAttaque === 'intelligence' ? 'intelligence' : (item?.statAttaque || item?.toucherStat || 'force');
  const toucherOf = item => { try { return item?.nom ? getWeaponToucherParts(c, item, statKeyOf(item)) : null; } catch { return null; } };
  const degatsOf = item => { try { return item?.nom ? getWeaponDegatsParts(c, item, statKeyOf(item)) : null; } catch { return null; } };

  // Aperçu d'un changement d'arme : nouveau jet + changement de style + objet rangé.
  const weaponPreview = (slot, item, index) => {
    const parts = [];
    const dmg = degatsOf(item), hit = toucherOf(item);
    if (dmg) { const ctx = damageContextFor(item); const t = damageTypes.find(x => x.id === ctx.damageTypeId); parts.push(`d20 ${_esc(hit?.roll || '').replace('1d20', '').trim() || '+0'} · ${_esc(dmg.roll)} ${_esc(t?.label || (ctx.isMagic ? 'magique' : 'physique'))}`); }
    else parts.push(_esc(item.particularite || getItemEffectText(item) || 'Objet de soutien'));
    let sty = '';
    try {
      const before = activeStyle ? plainStyleName(activeStyle) : '';
      const hypo = { ...c, equipement: { ...equip, [slot]: item, ...(slot === primarySlot && weaponHands(item) === 2 ? { [secondarySlot]: {} } : {}) } };
      const after = detectCombatStyle?.(hypo, styles);
      const afterN = after ? plainStyleName(after) : '';
      if (afterN && afterN !== before) sty = `Style : ${before || '—'} → ${afterN}`;
    } catch (err) { console.debug('[characters] détection du style de combat', err); }
    const warn = (slot === primarySlot && weaponHands(item) === 2 && equip[secondarySlot]?.nom) ? `Range ${equip[secondarySlot].nom}` : '';
    return { line: parts.join(''), sty, warn };
  };
  const weaponCandidates = slot => inventory.map((item, index) => ({ item, index }))
    .filter(({ item, index }) => item?.nom && equipmentSlotAcceptsItem(weaponSlots.find(s => s.id === slot), item) && !(equippedInvMap.get(index) || []).length && !(slot === secondarySlot && weaponHands(item) === 2));

  // ── v16 : briques « feuille » ──────────────────────────────────────────────
  const esc = _esc;
  const dl = rows => `<dl class="fs-dl">${rows.filter(Boolean).map(([dt, dd, strong]) => `<dt>${esc(dt)}</dt><dd>${strong ? `<b>${esc(dd)}</b>` : esc(dd)}</dd>`).join('')}</dl>`;
  const traitsBlock = item => { const t = _getTraits(sourceItem(item?._slot, item)) || _getTraits(item) || []; const parts = [...t]; if (item?.particularite) parts.push(item.particularite); return parts.length ? `<div class="fs-traits">${parts.map(x => `<span>${esc(x)}</span>`).join('')}</div>` : ''; };
  const fsName = (name, lvl) => `<div class="fs-name${notable(lvl) ? ' r' : ''}"${notable(lvl) ? ` style="--rc:${_rareteColor(RARETE_NAMES[lvl])}"` : ''}>${gem(lvl)}${esc(name)}</div>`;
  const candName = (name, lvl) => `<b${notable(lvl) ? ` style="--rc:${_rareteColor(RARETE_NAMES[lvl])};color:${textColor('var(--rc)')}"` : ''}>${gem(lvl)}${esc(name)}</b>`;
  const equipBtn = (index, slot, label = 'Équiper') => canEdit ? `<button type="button" class="cs-grim-btn cbx-sm" data-action="equipInventoryItem" data-index="${index}" data-slot="${esc(slot)}" data-render-tab="combat">${label}</button>` : '';
  // Même langage visuel que l'inventaire : chaque bonus garde sa couleur métier
  // et devient une pill lisible au lieu d'être noyé dans le sous-texte gris.
  const bonusTags = badges => badges.length ? `<div class="fs-bonus-tags">${badges.map(b => `<span class="iv-chip ${esc(b.cls)}">${esc(b.lbl)}</span>`).join('')}</div>` : '';
  function slotCell(slotDef, type) {
    const item = sourceItem(slotDef.id, currentItem(slotDef.id));
    const icon = item?.nom
      ? sheetItemImage(item, 'fs-thumb', equip[slotDef.id])
      : `<svg aria-hidden="true" class="nav-icon"><use href="./assets/img/icons.svg#icon-${type}"/></svg>`;
    return `<span class="fs-c1"><span class="fs-ico">${icon}</span><span class="fs-slot-name">${esc(slotDef.label)}</span></span>`;
  }
  function emptySlot(c1, key, n, isOpen) {
    if (!n) return `<div class="fs-row fs-available" title="Aucun objet compatible dans l’inventaire">
      ${c1}<span class="fs-c2 fs-empty">Libre</span><span class="fs-c3"></span></div>`;
    return `<button type="button" class="fs-row${isOpen ? ' is-open' : ''}" data-action="cbOpen" data-k="${key}" aria-expanded="${isOpen}">
      ${c1}<span class="fs-c2"><span class="fs-empty">${plural(n, 'objet')} compatible${n > 1 ? 's' : ''}</span></span>
      <span class="fs-c3"><span class="fs-act">${isOpen ? 'Refermer' : canEdit ? 'Équiper' : 'Voir'}</span></span></button>`;
  }

  // ── Armes en main ───────────────────────────────────────────────────────────
  function wRow(slotDef) {
    const slot = slotDef.id, key = 'w:' + slot, isOpen = open === key;
    const c1 = slotCell(slotDef, 'sword');
    if (slot === secondarySlot && weaponHands(currentItem(primarySlot)) === 2) {
      return `<div class="fs-row">${c1}<span class="fs-c2"><div class="fs-sub">Occupée : arme à deux mains.</div></span><span class="fs-c3"></span></div>`;
    }
    const item = currentItem(slot);
    if (!item?.nom) {
      const n = weaponCandidates(slot).length;
      return emptySlot(c1, key, n, isOpen) + (n && isOpen ? wDetail(slot) : '');
    }
    const rare = rarityOf(slot, item), dmg = degatsOf(item), hit = toucherOf(item);
    const ctx = damageContextFor(item), type = damageTypes.find(x => x.id === ctx.damageTypeId);
    const sub = [dmg?.actionType === 'bonus' && 'Action bonus', item.isDefault ? 'À mains nues' : ctx.format?.label || family(item),
      !item.isDefault && (weaponHands(item) === 2 ? 'deux mains' : 'une main'),
      item.portee && plural(item.portee, 'case'), ctx.isMagic ? (type?.label || 'magique') : ''].filter(Boolean).map(esc).join(' · ');
    const live = sourceItem(slot, item);
    const sources = damageSources(dmg);
    const vals = dmg
      ? `<div class="fs-v"><small>Toucher</small><b>${esc((hit?.roll || '').replace('1d20', '').trim() || '+0')}</b>${hit?.statLabel ? `<span>${esc(hit.statLabel)}</span>` : ''}</div>
         <div class="fs-v"><small>Dégâts</small><b>${esc(dmg.roll)}</b>${sources ? `<span>${esc(sources)}</span>` : ''}</div>`
      : `<div class="fs-v"><small>Soutien</small><b>—</b></div>`;
    const row = `<button type="button" class="fs-row fs-worn${isOpen ? ' is-open' : ''}" data-action="cbOpen" data-k="${key}" aria-expanded="${isOpen}">${c1}<span class="fs-c2">${fsName(item.nom, rare.level)}<div class="fs-sub">${sub}</div>${bonusTags(_itemBonusBadges(live))}${traitsBlock(live)}</span><span class="fs-c3">${vals}</span></button>`;
    return row + (isOpen ? wDetail(slot) : '');
  }
  function wDetail(slot) {
    const item = currentItem(slot), dmg = degatsOf(item), hit = toucherOf(item);
    const cands = weaponCandidates(slot);
    const candHtml = cands.length ? cands.map(({ item: it, index }) => { const p = weaponPreview(slot, it, index); const r = parseInt(it.rarete) || 0; const tr = (_getTraits(it) || []); if (it.particularite) tr.push(it.particularite);
      return `<div class="fs-cand"><div>${candName(it.nom, r)}<span class="fs-cl">${esc(p.line)}</span>${p.sty ? `<span class="fs-cl up">${esc(p.sty)}</span>` : ''}${p.warn ? `<span class="fs-cl down">${esc(p.warn)}</span>` : ''}${tr.length ? `<div class="fs-traits">${tr.map(x => `<span>${esc(x)}</span>`).join('')}</div>` : ''}</div><div class="fs-xact">${equipBtn(index, slot)}</div></div>`; }).join('') : '<p class="fs-note">Rien de compatible dans le sac.</p>';
    const blocks = [];
    if (dmg) {
      const ctx = damageContextFor(item), t = damageTypes.find(x => x.id === ctx.damageTypeId), miss = missRuleFor(ctx);
      blocks.push(`<div class="fs-xb"><div class="fs-xh">Calcul</div>${dl([
        ['Toucher', `1d20${hit?.statLabel ? ` · ${hit.statLabel} ${modStr(hit.statMod || 0)}` : ''}${hit?.setBonus ? ` · ensemble ${modStr(hit.setBonus)}` : ''} → ${hit?.roll || '—'}`, true],
        ['Dégâts', `${[item.degats || '—', damageSources(dmg)].filter(Boolean).join(' · ')} → ${dmg.roll}`, true],
        ['Type', t?.label || (ctx.isMagic ? 'magique' : 'physique')],
        ['Si la CA résiste', miss.label],
      ])}${ctx.isMagic ? `<p class="fs-note">Arme magique : élément par défaut ${esc(damageTypes.find(x => x.id === (c.favoriteElement || ctx.damageTypeId))?.label || t?.label || '—')}, éléments au choix au VTT.</p>` : ''}</div>`);
    } else if (item?.nom) blocks.push(`<div class="fs-xb"><div class="fs-xh">Effet</div><p class="fs-note">${esc(item.particularite || getItemEffectText(item) || 'Objet de soutien.')}</p></div>`);
    const bonus = _itemBonusBadges(item);
    if (bonus.length) blocks.push(`<div class="fs-xb"><div class="fs-xh">Bonus de l'arme</div>${bonusTags(bonus)}</div>`);
    blocks.push(`<div class="fs-xb"><div class="fs-xh">${item?.nom ? 'Remplacer par' : 'Équiper'}</div>${candHtml}${item?.nom && canEdit ? `<div class="fs-xact" style="margin-top:8px"><button type="button" class="cs-grim-btn cbx-sm" data-action="clearEquipSlot" data-slot="${esc(slot)}" data-render-tab="combat">Ranger dans l'inventaire</button></div>` : ''}</div>`);
    return `<div class="fs-x"><div class="fs-xcols">${blocks.join('')}</div></div>`;
  }
  function styleRow() {
    const key = 'style', isOpen = open === key;
    const rules = styleRules.map(r => esc(r.label)).join(' · ');
    const row = `<button type="button" class="fs-row${isOpen ? ' is-open' : ''}" data-action="cbOpen" data-k="${key}" aria-expanded="${isOpen}"><span class="fs-c1"><span class="fs-ico"><svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-layers"/></svg></span>Style de combat</span><span class="fs-c2"><div class="fs-name" style="--rc:${esc(styleColor)};color:${textColor('var(--rc)')}">${esc(styleName)}</div>${rules ? `<div class="fs-sub">${rules}</div>` : ''}</span><span class="fs-c3"></span></button>`;
    return row + (isOpen ? styleDetail() : '');
  }
  function styleDetail() {
    const activeKey = String(activeStyle?.id || _norm(activeStyle?.label || activeStyle?.name || ''));
    const list = styles.map(s => { const k = String(s?.id || _norm(s?.label || s?.name || '')); const cur = activeKey && k === activeKey;
      const cond = [(s.condPrincipale || []).filter(Boolean).join(', ') || ((s.condPrincipale || []).length ? 'main vide' : 'toute arme'), s.condMains ? `${s.condMains} main${s.condMains === '2' ? 's' : ''}` : '', (s.condSecondaire || []).filter(Boolean).join(', ') || ((s.condSecondaire || []).length ? 'seconde main vide' : '')].filter(Boolean).join(' · ');
      return `<li class="${cur ? 'fs-style-active' : ''}"><i>${cur ? '✓' : '○'}</i><span><b style="color:${esc(textColor(s.couleur || s.color || '#7a8fa8'))}">${esc(plainStyleName(s))}</b>${cur ? ' · actif' : ''} — ${esc(cond)}</span></li>`; }).join('');
    const mainMag = damageContextFor(currentItem(primarySlot)).isMagic;
    return `<div class="fs-x"><div class="fs-xcols"><div class="fs-xb"><div class="fs-xh">Effet</div><p class="fs-note">${esc(activeStyle?.description || 'Style déduit des armes en main.')}</p><p class="fs-note">${mainMag ? 'Arme magique : la moitié des dégâts passe même si la CA résiste.' : 'Arme non magique : aucun dégât si la CA résiste.'}</p></div><div class="fs-xb"><div class="fs-xh">Tous les styles</div><ul class="fs-list">${list}</ul>${mj ? `<div class="fs-xact" style="margin-top:8px"><button type="button" class="cs-grim-btn cbx-sm" data-action="openCombatStylesAdmin">Gérer les styles</button></div>` : ''}</div></div></div>`;
  }

  const armorSet = (() => { try { return getArmorSetData(c) || {}; } catch { return {}; } })();
  const tracked = new Set(armorSet.trackedSlots || []);
  const armorKey = item => { const ca = (parseInt(item.ca) || 0) + (parseInt(item.caBonus) || 0); return [ca ? `CA +${ca}` : '', ..._itemBonusBadges(item).map(b => b.lbl)].filter(Boolean).join(' · ') || (item.typeArmure || '—'); };
  const armorCandidates = slot => inventory.map((item, index) => ({ item, index }))
    .filter(({ item, index }) => item?.nom && equipmentSlotAcceptsItem(armorSlots.find(s => s.id === slot), item) && !(equippedInvMap.get(index) || []).length);
  // ── Équipement porté (armures + accessoires) ──────────────────────────────
  function aRow(slotDef) {
    const slot = slotDef.id, key = 'a:' + slot, isOpen = open === key;
    const item = sourceItem(slot, equip[slot] || {});
    const c1 = slotCell(slotDef, 'shield');
    if (!item?.nom) {
      const n = armorCandidates(slot).length;
      return emptySlot(c1, key, n, isOpen) + (n && isOpen ? aDetail(slot) : '');
    }
    const rare = rarityOf(slot, item);
    const ca = (parseInt(item.ca) || 0) + (parseInt(item.caBonus) || 0);
    const mat = item.typeArmure ? `<span class="fs-mat" style="--mc:${esc(getArmorTypeMeta(item.typeArmure)?.color || '#7a8fa8')}"><i></i>${esc(item.typeArmure)}${tracked.has(slot) ? ' · ensemble' : ''}</span>` : '';
    const bonus = _itemBonusBadges(item);
    const row = `<button type="button" class="fs-row fs-worn${isOpen ? ' is-open' : ''}" data-action="cbOpen" data-k="${key}" aria-expanded="${isOpen}">${c1}<span class="fs-c2">${fsName(item.nom, rare.level)}${mat ? `<div class="fs-sub">${mat}</div>` : ''}${bonusTags(bonus)}${traitsBlock(item)}</span><span class="fs-c3">${ca ? `<div class="fs-v"><small>CA</small><b class="derived-tone derived-ca">${signed(ca)}</b></div>` : ''}</span></button>`;
    return row + (isOpen ? aDetail(slot) : '');
  }
  function aDetail(slot) {
    const item = sourceItem(slot, equip[slot] || {});
    const warnOf = it => {
      if (!tracked.has(slot)) return '';
      const t = it.typeArmure;
      if (armorSet.isActive && armorSet.dominantType && t && _norm(t) !== _norm(armorSet.dominantType)) return { cls: 'down', txt: `Casse l'ensemble ${armorSet.fullType || armorSet.dominantType}` };
      const others = armorSlots.filter(s => tracked.has(s.id) && s.id !== slot).map(s => sourceItem(s.id, equip[s.id] || {})?.typeArmure).filter(Boolean);
      if (t && others.length && others.every(x => _norm(x) === _norm(t))) return { cls: 'up', txt: `Renforce l'ensemble ${t}` };
      return '';
    };
    const cands = armorCandidates(slot);
    const candHtml = cands.length ? cands.map(({ item: it, index }) => { const w = warnOf(it); const r = parseInt(it.rarete) || 0; const tr = (_getTraits(it) || []); if (it.particularite) tr.push(it.particularite);
      return `<div class="fs-cand"><div>${candName(it.nom, r)}<span class="fs-cl">${esc(armorKey(it))}${it.typeArmure ? ' · ' + esc(it.typeArmure) : ''}</span>${w ? `<span class="fs-cl ${w.cls}">${esc(w.txt)}</span>` : ''}${tr.length ? `<div class="fs-traits">${tr.map(x => `<span>${esc(x)}</span>`).join('')}</div>` : ''}</div><div class="fs-xact">${equipBtn(index, slot)}</div></div>`; }).join('') : '<p class="fs-note">Rien pour cet emplacement dans le sac.</p>';
    return `<div class="fs-x"><div class="fs-xcols"><div class="fs-xb"><div class="fs-xh">${item?.nom ? 'Remplacer par' : 'Équiper'}</div>${candHtml}${item?.nom && canEdit ? `<div class="fs-xact" style="margin-top:8px"><button type="button" class="cs-grim-btn cbx-sm" data-action="clearEquipSlot" data-slot="${esc(slot)}" data-render-tab="combat">Ranger dans l'inventaire</button></div>` : ''}</div></div></div>`;
  }

  // ── Ensembles d'armure (cumulés par matière) ──────────────────────────────
  const N = (armorSet.trackedSlots || []).length;
  const counts = armorSet.counts || {};
  const materials = Object.keys(counts);
  const activeByType = new Map((armorSet.activeSets || []).map(a => [_norm(a.type), a]));
  function setRow(mat) {
    const count = counts[mat], key = 's:' + mat, isOpen = open === key;
    const def = (() => { try { return getArmorSetDefinition(mat); } catch { return null; } })();
    const tiers = def?.tiers || [];
    const reached = def ? armorSetAppliedTiers(def, count, N) : [];
    const reachedPieces = new Set(reached.map(t => Math.min(t.pieces, N)));
    const active = activeByType.get(_norm(mat));
    const effect = active ? getArmorSetChipText({ isActive: true, modifiers: active.modifiers }, { includeNames: false }) : 'aucun bonus pour l’instant';
    const nextP = tiers.map(t => Math.min(t.pieces, N)).filter(p => p > count).sort((a, b) => a - b)[0];
    const col = getArmorTypeMeta(mat)?.color || '#7a8fa8';
    const sub2 = `${plural(count, 'pièce')} sur ${plural(N, 'emplacement')} d'armure${nextP ? ` · prochain palier à ${nextP}` : (reached.length ? ' · palier maximal' : '')}`;
    const row = `<button type="button" class="fs-row${isOpen ? ' is-open' : ''}" data-action="cbOpen" data-k="${key}" aria-expanded="${isOpen}"><span class="fs-c1"><span class="fs-mat" style="--mc:${esc(col)}"><i></i></span>${esc(mat)}</span><span class="fs-c2"><div class="fs-sub">${esc(effect)}</div><div class="fs-sub">${esc(sub2)}</div></span><span class="fs-c3"><div class="fs-v"><small>Pièces</small><b>${count}/${N}</b></div></span></button>`;
    const tierList = tiers.slice().sort((a, b) => a.pieces - b.pieces).map(t => { const p = Math.min(t.pieces, N); const ok = reachedPieces.has(p); return `<li><i>${ok ? '✓' : '○'}</i><span>${plural(p, 'pièce')}${ok ? ' · atteint' : ''}</span></li>`; }).join('');
    return row + (isOpen ? `<div class="fs-x"><div class="fs-xcols"><div class="fs-xb"><div class="fs-xh">Paliers</div><ul class="fs-list">${tierList || '<li>Aucun palier configuré.</li>'}</ul></div></div></div>` : '');
  }
  // Les ensembles sont relatifs aux pièces portées : on les montre dans la
  // section « Équipement porté », en sous-groupe, plutôt qu'en section à part.
  const combinedEffect = getArmorSetChipText(armorSet, { includeNames: false });
  const setsBlock = (N && materials.length) ? `<div class="fs-subh"><span>Ensembles d'armure</span>${mj ? '<button type="button" class="fs-add" data-action="openArmorSetsAdmin">Gérer</button>' : ''}</div>${materials.map(setRow).join('')}<div class="fs-total"><span>Effet combiné</span><b>${esc(combinedEffect || 'aucun bonus actif')}</b></div>` : '';

  // ── Maîtrises d'arme ──────────────────────────────────────────────────────
  const held = weaponSlots.map(s => currentItem(s.id)).filter(i => i?.nom && !i.isDefault);
  const disciplines = weaponDisciplines(c, _weaponFormats, held);
  const techniques = weaponProgressHtml(disciplines, _combatTabUi.discipline, {
    canEdit, damageTypes, conditions:Object.fromEntries((_techniqueConditions || []).map(t => [t.id,t])),
  });
  function masteryRow(m, i) {
    const name = m.typeArme || m.nom || m.name || 'Sans type';
    const level = Math.max(0, Math.min(5, parseInt(m.niveau) || 0));
    const inHand = held.some(item => masteryMatches(c, item, m, _weaponFormats));
    const dots = [0, 1, 2, 3, 4].map(k => `<i class="${k < level ? 'on' : ''}"></i>`).join('');
    const nameCell = mj
      ? `<input class="fs-in" data-change="saveCombatMasteryName" data-idx="${i}" value="${esc(name === 'Sans type' ? '' : name)}" placeholder="Type d'arme, ex. Épées longues"><input class="fs-in" data-change="saveCombatMasteryNote" data-idx="${i}" value="${esc(m.note || '')}" placeholder="Note : où, avec qui…" style="font-weight:400;font-size:12px">`
      : `<b>${esc(name)}</b>${m.note ? `<small>${esc(m.note)}</small>` : ''}`;
    const step = mj ? `<div class="fs-step"><button type="button" data-action="stepCombatMastery" data-idx="${i}" data-delta="-1" ${level <= 0 ? 'disabled' : ''}>−</button><button type="button" data-action="stepCombatMastery" data-idx="${i}" data-delta="1" ${level >= 5 ? 'disabled' : ''}>+</button><button type="button" data-action="deleteMaitrise" data-idx="${i}" title="Supprimer">×</button></div>` : '';
    return `<div class="fs-mrow"><div class="fs-mname">${nameCell}</div><div class="fs-mlv"><span class="fs-dots">${dots}</span><span class="fs-mb">${level ? `+${plural(level, 'dégât')}` : 'Initié'}</span>${inHand ? '<span class="fs-mb fs-on">en main</span>' : ''}</div>${step}</div>`;
  }
  const masterySection = `<section class="fs-sec"><div class="fs-h"><h3><svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-star"/></svg>Maîtrises d'arme</h3>${mj ? '<button type="button" class="fs-add" data-action="addMaitrise">+ Ajouter une maîtrise</button>' : ''}</div>${(c.maitrises || []).length ? (c.maitrises || []).map(masteryRow).join('') : '<p class="fs-note fs-pad">Aucune maîtrise.</p>'}</section>`;

  // ── Affinités élémentaires ────────────────────────────────────────────────
  const charElements = c.elements || [];
  const magicTypes = damageTypes.length ? getMagicTypes(damageTypes) : [];
  const manage = mj && _combatTabUi.elManage;
  const elList = manage ? magicTypes : magicTypes.filter(t => charElements.includes(t.id));
  const elHtml = elList.map(t => {
    const active = charElements.includes(t.id), favorite = active && c.favoriteElement === t.id;
    if (manage) return `<button type="button" class="fs-el${active ? '' : ' is-off'}" data-action="toggleCharElement" data-id="${esc(c.id)}" data-elem="${esc(t.id)}">${active ? '✓ ' : '+ '}${esc(t.label)}</button>`;
    const fav = canEdit ? `data-action="setFavoriteElement" data-id="${esc(c.id)}" data-elem="${esc(t.id)}"` : '';
    return `<button type="button" class="fs-el${favorite ? ' is-fav' : ''}" ${fav}><i>${favorite ? '★' : '☆'}</i>${esc(t.label)}</button>`;
  }).join('');
  const elSection = `<section class="fs-sec"><div class="fs-h"><h3><svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-flame"/></svg>Affinités élémentaires</h3><p>★ proposé par défaut au VTT</p>${mj ? `<button type="button" class="fs-add" data-action="cbElManage">${manage ? 'Terminé' : 'Gérer'}</button>` : ''}</div><div class="fs-els">${elHtml || '<p class="fs-empty" style="padding:2px 3px">Aucun élément accordé.</p>'}</div></section>`;

  const legend = `<div class="cb-leg">${RARETE_NAMES.map((n, i) => [n, i]).filter(([n, i]) => i >= 2 && n).map(([n]) => `<span style="--rc:${_rareteColor(n) || '#7a8fa8'}">${esc(n)}</span>`).join('')}</div>`;

  const practice = canEdit ? `<button type="button" class="fs-add" data-action="trainCharacter" title="Terrain privé, sans dépense réelle">Entraînement</button>` : '';
  const weaponSection = weaponSlots.length ? `<section class="fs-sec"><div class="fs-h"><h3><svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-sword"/></svg>Armes en main</h3>${practice}</div>${weaponSlots.map(wRow).join('')}${styleRow()}</section>` : '';
  const gearSection = armorSlots.length ? `<section class="fs-sec"><div class="fs-h"><h3><svg class="nav-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-shield"/></svg>Équipement porté</h3></div>${armorSlots.map(aRow).join('')}${setsBlock}</section>` : '';

  // Deux colonnes fixes : chaque section reste dans sa colonne, ouvrir une ligne
  // ne pousse que le contenu de SA colonne (pas de rebond vers l'autre colonne).
  // Appairage pour équilibrer les hauteurs : armes+maîtrises | équipement+affinités.
  return `<div class="fs"><div class="fs-col">${weaponSection}${techniques}${masterySection}</div><div class="fs-col">${gearSection}${elSection}</div>${legend}</div>`;
}


// ── Allocation ±1 point de niveau sur une stat depuis le stats banner ───────
async function allocateStat(charId, key, delta = 1) {
  const c = getCharacterById(charId, null);
  if (!c || !STATS_KEYS.includes(key) || ![-1, 1].includes(delta)) return;

  const remaining = unspentStatPoints(c);
  const lvlNow = parseInt((c.statsLevelUps||{})[key]) || 0;

  // Garde-fous : ne pas dépasser les points dispos / ne pas descendre sous 0
  if (delta > 0 && remaining <= 0) return;
  if (delta < 0 && lvlNow <= 0)    return;

  const stats = { ...(c.stats || {}) };
  stats[key] = Math.max(1, (Number(stats[key]) || 8) + delta);
  const levelUps = { ...(c.statsLevelUps || {}) };
  levelUps[key] = Math.max(0, lvlNow + delta);

  await saveSheetStats(c, { stats, statsLevelUps: levelUps });
}

/**
 * Définit le personnage par défaut du joueur courant (ou du joueur propriétaire
 * du perso ciblé si admin). Désactive automatiquement isDefault sur les autres
 * personnages du même uid pour garantir l'unicité.
 */
async function _setDefaultCharacter(charId) {
  const all = STATE.characters || [];
  const c = all.find(x => x.id === charId);
  if (!c) return;
  const ownerUid = c.uid;
  if (!ownerUid) { showNotif('Personnage sans propriétaire.', 'error'); return; }
  const wasOn = !!c.isDefault;
  try {
    // Désactive isDefault sur tous les autres persos du même propriétaire en parallèle
    const updates = all
      .filter(x => x.uid === ownerUid && x.id !== charId && x.isDefault)
      .map(x => {
        x.isDefault = false;
        return updateInCol('characters', x.id, { isDefault: false });
      });
    // Toggle sur le perso ciblé
    c.isDefault = !wasOn;
    updates.push(updateInCol('characters', charId, { isDefault: c.isDefault }));
    await Promise.all(updates);
    showNotif(c.isDefault
      ? `★ ${c.nom || 'Personnage'} mis en favori — sélectionné d'office`
      : 'Favori retiré', 'success');
    // Re-render la sheet pour mettre à jour les pills et l'étoile
    if (charSession.getCurrentChar()?.id === charId) {
      renderCharSheet(c, charSession.getCurrentCharTab() || 'combat');
    } else if (typeof renderCharSheet === 'function') {
      const cur = charSession.getCurrentChar() || STATE.activeChar;
      if (cur) renderCharSheet(cur, charSession.getCurrentCharTab() || 'combat');
    }
  } catch (e) {
    console.error('[set default char]', e);
    notifySaveError(e);
  }
};

// Les helpers manipulent une copie de travail. Une erreur de sauvegarde
// ne doit jamais activer un build uniquement dans la mémoire du navigateur.
let _buildSaving = false;
function _buildDraft(id) {
  const c = charSession.getCurrentChar();
  if (STATE.currentPage !== 'characters' || _buildSaving || c?.id !== id || !canControlCharacter(c)) return null;
  return { ...c };
}

async function _persistCharacterBuildState(c, { nameOnly = false } = {}) {
  const scope = STATE.adventure?.id;
  const pop = document.querySelector('.ids-pop-builds');
  if (pop) pop.inert = true;
  _buildSaving = true;
  try {
    const payload = buildProjectionPatch(c, getActiveBuild(c));
    await updateInCol('characters', c.id, nameOnly ? { builds:payload.builds } : payload);
    if (STATE.adventure?.id !== scope) return false;
    const current = charSession.getCurrentChar();
    const patch = nameOnly ? { builds:c.builds } : { ...payload, builds:c.builds };
    for (const char of [getCharacterById(c.id), STATE.activeChar, current]) {
      if (char?.id === c.id) Object.assign(char, patch);
    }
    if (STATE.currentPage !== 'characters' || current?.id !== c.id) return true;
    if (nameOnly) {
      _rerenderIdentity(current);
      if (pop?.isConnected) _paintIdentityPopover(current);
    } else {
      renderCharSheet(current, charSession.getCurrentCharTab());
      document.querySelector('[data-popover=builds]')?.focus({ preventScroll:true });
    }
    return true;
  } catch (error) {
    notifySaveError(error);
    return false;
  } finally {
    if (pop) pop.inert = false;
    _buildSaving = false;
  }
}

async function switchCharacterBuild(charId, buildId) {
  const c = _buildDraft(charId);
  if (!c || !buildId || c.activeBuildId === buildId) return;
  const target = switchBuild(c, buildId);
  if (target && await _persistCharacterBuildState(c)) showNotif(`Build actif : ${target.name}`, 'success');
}

async function createCharacterBuild(charId) {
  const c = _buildDraft(charId);
  if (!c) return;
  const name = _buildName(document.querySelector('.ids-build-new input'), c);
  if (!name) return;
  createBuild(c, { fromActive:true, name });
  if (await _persistCharacterBuildState(c)) showNotif(`Build créé et activé : ${name}`, 'success');
}

async function renameCharacterBuild(charId, buildId) {
  const c = _buildDraft(charId);
  const input = document.querySelector(`[data-build-name="${CSS.escape(buildId)}"]`);
  if (!c || !input) return;
  const name = _buildName(input, c, buildId);
  if (!name) return;
  if (name === input.defaultValue) return _cancelBuildEdit(input);
  if (renameBuild(c, buildId, name) && await _persistCharacterBuildState(c, { nameOnly:true })) {
    showNotif('Build renommé.', 'success');
  }
}

async function deleteCharacterBuild(charId, buildId) {
  const c = _buildDraft(charId);
  if (!c) return;
  const scope = STATE.adventure?.id;
  const before = normalizeCharacterBuilds(c);
  const index = before.builds.findIndex(build => build.id === buildId);
  const deleted = before.builds[index];
  if (!deleted) return;
  const active = deleteBuild(c, buildId);
  if (!active) {
    showNotif('Impossible de supprimer le dernier build.', 'error');
    return;
  }
  if (!await _persistCharacterBuildState(c)) return;
  showNotif(`Build « ${deleted.name} » supprimé.`, 'success', {
    duration:8000, action:{
      label: '↶ Annuler',
      onClick: async () => {
        const current = _buildDraft(charId);
        if (!current || STATE.adventure?.id !== scope) {
          showNotif('Reviens sur la fiche concernée pour restaurer le build.', 'info');
          return;
        }
        const { builds, activeBuildId } = normalizeCharacterBuilds(current);
        if (builds.some(build => build.id === buildId)) return;
        builds.splice(Math.min(index, builds.length), 0, deleted);
        current.builds = builds;
        if (before.activeBuildId === buildId && activeBuildId === active.id) current.activeBuildId = buildId;
        applyActiveBuild(current);
        if (await _persistCharacterBuildState(current)) showNotif('Suppression du build annulée.', 'success');
      },
    },
  });
}

async function _saveRingColor(charId, changes) {
  const c = getCharacterById(charId, null);
  if (!c || !canControlCharacter(c)) return;
  const previous = { aura:c.aura, auraColor:c.auraColor };
  Object.assign(c, changes);
  _applyAuraVars(c);
  try {
    await updateInCol('characters', charId, changes);
  } catch (error) {
    if (Object.keys(changes).every(key => c[key] === changes[key])) {
      Object.assign(c, previous);
      _applyAuraVars(c);
    }
    console.warn('[personnage] couleur de l’anneau', error);
    showNotif('Impossible d’enregistrer la couleur de l’anneau.', 'error');
  }
}
function setCharAura(charId, aura) {
  if (Object.hasOwn(AURA_PALETTE, aura)) return _saveRingColor(charId, { aura, auraColor:null });
}
function setCharAuraColor(charId, hex) {
  if (/^#[0-9a-f]{6}$/i.test(hex || '')) return _saveRingColor(charId, { auraColor:hex });
}

// En haut de liste, les filtres prennent encore de la place au-dessus de
// la fiche. En défilant, la fiche récupère cet espace jusqu'au bord des onglets.
let _railBounds;
function _fitSheetReader() {
  const panel = document.getElementById('char-tab-content');
  if (!panel) return;
  const body = panel.querySelector(':scope > .iv .iv-body,:scope > .cs-grim .cs-grim-body');
  if (!body || _pageScrolls()) return;
  const top = Math.max(0, Math.ceil(body.getBoundingClientRect().top)) + 'px';
  if (body.style.getPropertyValue('--list-top') !== top) body.style.setProperty('--list-top', top);
}
function _watchSheetReader(panel, tab) {
  _railBounds?.disconnect();
  if (tab !== 'inv' && tab !== 'sorts') return;
  _railBounds ||= new ResizeObserver(_fitSheetReader);
  _railBounds.observe(panel);
  panel.closest('.cs-v3').querySelectorAll('.cs-identity,.cs-section-stats').forEach(el => _railBounds.observe(el));
  _fitSheetReader();
}

const _scrollByTab = new Map();
const _pageScrolls = () => window.matchMedia('(max-width: 768px)').matches;
function _scrollKey(charId, tab) { return `${charId || '?'}::${tab}::${_pageScrolls() ? 'page' : 'panel'}`; }
function _readTabScroll(area = document.getElementById('char-tab-content')) {
  return _pageScrolls() ? window.scrollY : area?.closest('#char-sheet-area')?.scrollTop || 0;
}
// Position de défilement à partir de laquelle les onglets restent épinglés.
function _sheetDockTop(area, top) {
  const identity = area?.closest('.cs-v3')?.querySelector('.cs-identity');
  if (!identity) return 0;
  const origin = _pageScrolls() ? 0 : area.closest('#char-sheet-area').getBoundingClientRect().top;
  return Math.max(0, Math.ceil(top + identity.getBoundingClientRect().bottom - origin));
}
function _restoreTabScroll(scrollTop, immediate = false) {
  const panel = document.getElementById('char-tab-content');
  if (!panel) return;
  const { renderedCharId, renderedTab } = panel.dataset;
  const restore = () => {
    if (!panel.isConnected || renderedCharId !== panel.dataset.renderedCharId || renderedTab !== panel.dataset.renderedTab) return;
    // Une arrivée directe sur la fiche ne masque jamais l’identité.
    const target = scrollTop ?? 0;
    if (_pageScrolls()) window.scrollTo({ top:target, behavior:'instant' });
    else {
      const scroller = panel.closest('#char-sheet-area');
      if (scroller) scroller.scrollTop = target;
    }
  };
  // Placer le nouvel onglet avant que ses imports différés ne capturent
  // la position de la rubrique précédente. Les simples rafraîchissements
  // attendent toujours la fin du rendu.
  if (immediate) restore();
  else requestAnimationFrame(restore);
}

// Ouvrir la cible avec ses contrôles habituels (lecture seule comprise).
// Le sélecteur disparaît avec son hôte si la fiche est remplacée entre-temps.
async function _overviewSpellAction(btn, remove) {
  const tab = charSession.getCurrentCharTab();
  if (!isSheetOverview(tab)) return;
  const still = charTabGuard(tab);
  const mod = await _loadSpells();
  const c = charSession.getCurrentChar();
  if (!still() || !btn.isConnected || !c || !charSession.getCanEditChar() || !canControlCharacter(c)) return;
  const idx = Number(btn.dataset.idx);
  const spell = c.deck_sorts?.[idx];
  if (!prepared(spell) || spellKey(spell, idx) !== btn.dataset.key) return;
  mod.clearSpellHost();
  return remove ? toggleSort(idx) : mod.editSort(idx);
}

async function _sheetJump(c, row) {
  const panel = document.getElementById('char-tab-content');
  if (!panel || panel.dataset.renderedCharId !== c.id || charSession.getCurrentChar()?.id !== c.id) return;
  if (row.tab === 'xp' || row.tab === 'stats') {
    const target = document.querySelector(row.tab === 'xp' ? '#cs-sidebar .ids-level' : '#cs-stats-banner .cs-stats-toggle');
    if (!target) return;
    if (row.tab === 'stats' && target.getAttribute('aria-expanded') !== 'true') target.click();
    target.scrollIntoView({ block:'center' });
    target.focus({ preventScroll:true });
    if (row.tab === 'xp') target.click();
    return;
  }
  if (row.tab === 'inv' && row.key) focusInventoryItem(c, row.key);
  if (row.tab === 'sorts' && row.idx != null) {
    STATE.pendingSpellFocus = { charId:c.id, idx:row.idx, spellId:c.deck_sorts[row.idx]?.id };
  }
  showCharTab(row.tab);
  const still = charTabGuard(row.tab);
  if (row.tab === 'sorts' && !_spellsMod) {
    try { await _loadSpells(); } catch { return; /* Le rendu de l'onglet signale l'échec. */ }
    if (!still()) return;
  }
  if (row.sub && row.sub !== getCurrentJournalSub()) await _csV3JournalSub(row.sub);
  if (!still()) return;
  if (row.sub === 'notes' || row.sub === 'quetes') await _csJournalFilter(true);
  if (row.sub === 'notes') { _csJournalRead(row.idx); return; }
  // Après la restitution du scroll de l'onglet, priorité au résultat choisi.
  requestAnimationFrame(() => {
    if (!still() || !panel.isConnected) return;
    let target;
    if (row.key) target = panel.querySelector('.iv-sheet');
    else if (row.tab === 'sorts' && row.idx != null) target = panel.querySelector('.cs-grim-sheet');
    else if (row.sub === 'quetes') target = panel.querySelector(`[data-quest-idx="${row.idx}"]`);
    else if (row.tab === 'capacites' && row.idx != null) target = panel.querySelectorAll('.capa-card')[row.idx];
    if (target) {
      target.tabIndex = -1;
      target.focus({ preventScroll:true });
      target.scrollIntoView({ block:'nearest' });
      target.classList.add('cs-found');
      target.addEventListener('blur', () => target.classList.remove('cs-found'), { once:true });
    } else panel.focus({ preventScroll:true });
  });
}

function _findInSheet() {
  const c = charSession.getCurrentChar();
  if (c) openSheetFinder(c, sheetInventoryEntries(c), row => _sheetJump(c, row));
}

document.addEventListener('keydown', event => {
  if (event.key !== '/' || event.defaultPrevented || event.isComposing || event.repeat
    || event.ctrlKey || event.metaKey || event.altKey || isTypingTarget(event.target)) return;
  if (!document.querySelector('#cs-sheet-actions .cs-find') || STATE.currentPage !== 'characters'
    || document.querySelector('dialog[open], .cs-roster:not([hidden]), #modal-overlay.show, .iv')
    || document.body.classList.contains('is-modal-open')) return;
  event.preventDefault();
  _findInSheet();
});

function showCharTab(tab, el, { syncRoute = true } = {}) {
  // Les anciennes URL de l’aperçu restent valides.
  const v3 = _resolveV3Tab(tab);
  if (_identityUi.popover) _closeIdentityPopover();
  closeFlyout();

  const prevLeaf = charSession.getCurrentCharTab();
  const prevChar = charSession.getCurrentChar()?.id;
  const area = document.getElementById('char-tab-content');
  const top = _readTabScroll(area);
  const dock = _sheetDockTop(area, top);
  if (prevLeaf && prevChar) {
    // Mémoriser la lecture sous la barre et non la hauteur du portrait :
    // elle peut être différente au retour (redimensionnement / mode compact).
    _scrollByTab.set(_scrollKey(prevChar, prevLeaf), { top, depth:Math.max(0, top - dock) });
  }

  charSession.set(charSession.getCurrentChar(), charSession.getCanEditChar(), v3);
  // Le bandeau n'est pas reconstruit à chaque changement d'onglet.
  document.querySelectorAll(':is(.cs-charpick,#cs-sheet-actions) [data-nav-sub][data-id]').forEach(tile => {
    tile.dataset.navSub = `${tile.dataset.id}/${v3}`;
  });
  // L'URL suit l'onglet affiché (le perso, lui, ne change pas ici → prevChar).
  if (prevChar && syncRoute) setRouteSub('characters', _characterRouteSub(prevChar, v3));

  // Onglets v3 (nouveau template) — classe active + ARIA (sélection + roving tabindex)
  document.querySelectorAll('#char-tabs-v3 .tab-v3').forEach(t => {
    const on = t.dataset.tabV3 === (isSheetOverview(v3) ? 'apercu' : v3);
    t.classList.toggle('active', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
    t.tabIndex = on ? 0 : -1;
  });
  // Rétro-compat : les anciennes barres .cs-tab / .cs-subtab si une vieille page tarde à se rafraîchir
  document.querySelectorAll('#char-tabs .cs-tab').forEach(t =>
    t.classList.toggle('active', t.dataset.tab === v3)
  );

  _renderTabV3(v3, charSession.getCurrentChar(), charSession.getCanEditChar());

  // Restitue le scroll de l'onglet rejoint (si on y était déjà passé)
  const charId = charSession.getCurrentChar()?.id;
  const saved  = charId ? _scrollByTab.get(_scrollKey(charId, v3)) : null;
  // La navigation directe garde la barre sous le pointeur. Les raccourcis
  // depuis un objet ou le moteur de recherche gardent leur propre destination.
  const fromTabs = el?.closest('#char-tabs-v3') || !syncRoute;
  const start = fromTabs ? Math.min(top, dock) : saved?.top;
  _restoreTabScroll(saved?.depth ? dock + saved.depth : start, true);
}

// Le routeur remplace la fiche, mais les panneaux flottants sont dans le
// body. Retour/Avance et la navigation au clavier ne déclenchent pas de clic.
document.addEventListener('app:page-changed', () => {
  closeFlyout();
  if (STATE.currentPage !== 'characters') {
    document.querySelector('#workspace-bar #cs-sheet-actions')?.remove();
    mountOverview(null);
    _railBounds?.disconnect();
  }
  if (_charCalcPopover) _closeCharCalculationPopover();
  if (!_identityUi.charId) return;
  _closeCharPicker();
  _closeIdentityPopover();
  _identityStateFor(null);
});

// Retour/Avance entre deux onglets du même personnage : mise à jour locale,
// sans démonter la fiche ni réamorcer son abonnement live. Un changement de
// personnage reste géré par le routeur complet afin de recalculer les droits.
document.addEventListener('app:route-sub-changed', event => {
  if (event.detail?.page !== 'characters') return;
  const [charId, tab] = String(event.detail.sub || '').split('/');
  if (!charId || !tab || charId !== charSession.getCurrentChar()?.id) return;
  event.preventDefault();
  showCharTab(tab, null, { syncRoute: false });
});

// ══════════════════════════════════════════════
// EXPORT — expose tout sur window pour les onclick HTML
// ══════════════════════════════════════════════
// ══════════════════════════════════════════════
// REGISTRY data-action — délégation centralisée
// ══════════════════════════════════════════════
function _rerenderCombatTab() {
  const c = charSession.getCurrentChar();
  if (c && charSession.getCurrentCharTab() === 'combat') _renderTabV3('combat', c, charSession.getCanEditChar());
}

// Échap ferme le détail ouvert (cohérence avec l'inventaire v10 et les recettes).
// Écouteur global posé une seule fois, borné à la présence de l'onglet combat.
let _combatKeysBound = false;
function _bindCombatKeys() {
  if (_combatKeysBound) return; _combatKeysBound = true;
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || _combatTabUi.open == null) return;
    if (!document.querySelector('.cb')) return;                        // onglet combat absent
    if (document.body?.classList.contains('is-modal-open')) return;    // une modale gère déjà Échap
    if (isTypingTarget(e.target)) return; // saisie en cours (nom/note de maîtrise)
    _combatTabUi.open = null;
    _rerenderCombatTab();
  });
}

async function _pickWeaponSpecialty(btn) {
  const c = charSession.getCurrentChar();
  if (!c?.id || !canControlCharacter(c) || _combatTabUi.charId !== String(c.id)) return;
  const held = getEquipmentSlots().filter(slot => slot.kind === 'weapon').map(slot => c.equipement?.[slot.id]);
  const selected = weaponDisciplines(c, _weaponFormats, held).find(d => d.family.id === btn.dataset.family);
  if (!selected) return;
  const { family, mastery } = selected;
  const choices = chooseWeaponSpecialty(c, family, btn.dataset.technique, mastery);
  if (!choices) {
    showNotif('Cette technique n’est plus disponible. Vérifie son niveau et sa maîtrise.', 'warning');
    _rerenderCombatTab();
    return;
  }
  const previous = c.weaponSpecialties;
  c.weaponSpecialties = choices;
  _combatTabUi.discipline = family.id;
  _rerenderCombatTab();
  try { await updateInCol('characters', c.id, { weaponSpecialties:choices }); }
  catch (error) {
    if (c.weaponSpecialties === choices) c.weaponSpecialties = previous;
    _rerenderCombatTab();
    showNotif(error?.message || 'Impossible de modifier la spécialité.', 'error');
  }
}

async function _stepCombatMastery(index, delta) {
  if (!STATE.isAdmin) return;
  const c = STATE.activeChar;
  const current = c?.maitrises?.[index];
  if (!c || !current) return;
  const previous = c.maitrises;
  const maitrises = previous.map((entry, i) => i === index
    ? { ...entry, niveau: Math.max(0, Math.min(5, (parseInt(entry.niveau) || 0) + delta)) }
    : entry);
  c.maitrises = maitrises;
  _rerenderCombatTab();
  try { await updateInCol('characters', c.id, { maitrises }); }
  catch (error) {
    c.maitrises = previous;
    _rerenderCombatTab();
    showNotif(error?.message || 'Impossible de modifier la maîtrise.', 'error');
  }
}

async function _saveCombatMasteryNote(el) {
  if (!STATE.isAdmin) return;
  const c = STATE.activeChar;
  const index = Number(el.dataset.idx);
  const current = c?.maitrises?.[index];
  if (!c || !current) return;
  const note = el.value.trim();
  if ((current.note || '') === note) return;
  const previous = c.maitrises;
  const maitrises = previous.map((entry, i) => i === index ? { ...entry, note } : entry);
  c.maitrises = maitrises;
  try { await updateInCol('characters', c.id, { maitrises }); }
  catch (error) {
    c.maitrises = previous;
    el.value = current.note || '';
    showNotif(error?.message || 'Impossible d’enregistrer la note.', 'error');
  }
}

async function _saveCombatMasteryName(el) {
  if (!STATE.isAdmin) return;
  const c = STATE.activeChar;
  const index = Number(el.dataset.idx);
  const current = c?.maitrises?.[index];
  if (!c || !current) return;
  const name = el.value.trim();
  const oldName = current.typeArme || current.nom || current.name || '';
  if (oldName === name) return;
  if (!name || c.maitrises.some((m, i) => i !== index && masteryMatches(c, {typeArme:name}, m))) {
    el.value = oldName;
    showNotif(name ? 'Cette maîtrise existe déjà.' : 'Indique un type d’arme.', 'warning');
    return;
  }
  const previous = c.maitrises;
  const maitrises = previous.map((entry, i) => i === index ? { ...entry, typeArme: name } : entry);
  c.maitrises = maitrises;
  try { await updateInCol('characters', c.id, { maitrises }); }
  catch (error) {
    c.maitrises = previous;
    el.value = current.typeArme || current.nom || current.name || '';
    showNotif(error?.message || 'Impossible d’enregistrer la maîtrise.', 'error');
  }
}

registerCharBlurActions({
  csRelFieldBlur: (el) => _csRelFieldBlur(el),
});

registerActions({
  sheetControl: _openSheetControl,
  sheetFind: _findInSheet,
  sheetInspect: btn => inspectOverview(btn, charSession.getCurrentChar(), charSession.getCanEditChar()),
  sheetCloseDetail: btn => inspectOverview(btn, charSession.getCurrentChar(), charSession.getCanEditChar()),
  sheetEditSpell: btn => _overviewSpellAction(btn, false),
  sheetRemoveSpell: btn => _overviewSpellAction(btn, true),
  sheetJump(btn) {
    const { tab, sub, idx, key } = btn.dataset;
    const c = charSession.getCurrentChar();
    if (c) return _sheetJump(c, { tab, sub, key, idx:idx == null ? null : Number(idx) });
  },
  async sheetAddNote() {
    const c = charSession.getCurrentChar();
    if (!c || !charSession.getCanEditChar()) return;
    showCharTab('journal');
    const still = charTabGuard('journal');
    if (getCurrentJournalSub() !== 'notes') await _csV3JournalSub('notes');
    if (still()) await _csV3AddNote();
  },
  sheetIdentityToggle: _openSheetTools,
  sheetAddTitle: _quickTitle,
  focusTitle: btn => btn.previousElementSibling.focus(),
  sheetScoreAdjust() {
    closeFlyout();
    const btn = document.querySelector('#cs-stats-banner .cs-stats-toggle');
    if (btn?.getAttribute('aria-expanded') === 'false') btn.click();
    btn?.focus({ preventScroll:true });
  },
  sheetStatsToggle(btn) {
    closeFlyout();
    const open = btn.closest('#cs-stats-banner').classList.toggle('stats-open');
    statsEditorId = open ? charSession.getCurrentChar()?.id : null;
    btn.setAttribute('aria-expanded', String(open));
    btn.querySelector('span').textContent = open ? 'Refermer' : charSession.getCanEditChar() ? 'Ajuster' : 'Détails';
  },
  toggleStatNames(btn) {
    const expanded = btn.getAttribute('aria-pressed') !== 'true';
    lsJson.set(_discoveryKey(), expanded);
    btn.setAttribute('aria-pressed', String(expanded));
    btn.textContent = expanded ? 'Abréger' : 'Noms complets';
    btn.closest('#cs-stats-banner')?.querySelectorAll('[data-long]').forEach(label => {
      label.textContent = expanded ? label.dataset.long : label.dataset.short;
    });
  },
  // Champs édités (change / input)
  saveXpDirect:            (el)     => saveXpDirect(el.dataset.id, el),
  previewXpBar:            (el)     => previewXpBar(el, Number(el.dataset.palier)),
  _csV3LedgerSetSearch:    (el)     => _csV3LedgerSetSearch(el.dataset.id, el.value),
  ledgerInputAmount:       (el)     => ledgerInputAmount(el),
  ledgerInputReason:       (el)     => ledgerInputReason(el),
  ledgerInputDate:         (el)     => ledgerInputDate(el),
  ledgerFindRecipient:     (el)     => ledgerFindRecipient(el),
  ledgerEditInput:         (el)     => ledgerEditInput(el),
  saveCombatMasteryNote:   (el)     => _saveCombatMasteryNote(el),
  saveCombatMasteryName:   (el)     => _saveCombatMasteryName(el),
  combatDiscipline:        (el)     => { _combatTabUi.discipline = el.value; _rerenderCombatTab(); },
  pickWeaponSpecialty:     (btn)    => _pickWeaponSpecialty(btn),
  // Sélection
  selectChar:              (btn)    => selectChar(btn.dataset.id),
  createNewChar:           ()       => { _closeCharPicker(); return createNewChar(); },
  toggleCharPicker:        (btn)    => toggleCharPicker(btn),
  charPickSearch:          ()       => _charPickFilter(),
  _setDefaultCharacter:    (btn)    => _setDefaultCharacter(btn.dataset.id),
  switchCharacterBuild:    (el)     => switchCharacterBuild(el.dataset.id, el.dataset.buildId || el.value),
  editBuildName:           btn      => _editBuildName(btn),
  cancelBuildEdit:         btn      => _cancelBuildEdit(btn),
  createCharacterBuild:    (btn)    => createCharacterBuild(btn.dataset.id),
  renameCharacterBuild:    (btn)    => renameCharacterBuild(btn.dataset.id, btn.dataset.buildId),
  deleteCharacterBuild:    (btn)    => deleteCharacterBuild(btn.dataset.id, btn.dataset.buildId),

  // Tabs
  compareCharacterBuilds: async () => {
    const c = charSession.getCurrentChar();
    if (!c) return;
    _closeIdentityPopover();
    const {openBuildLab} = await import('./characters/build-lab.js');
    if (STATE.currentPage === 'characters' && c === charSession.getCurrentChar()) openBuildLab(c,_weaponFormats || []);
  },
  showCharTab:             (btn)    => showCharTab(btn.dataset.tab, btn),
  trainCharacter:          async () => {
    const c = charSession.getCurrentChar();
    const { openTraining } = await import('./training/open.js');
    return openTraining(c);
  },

  // Identité inline
  inlineEditText: (btn) => {
    const sel = btn.dataset.targetSel;
    const el = sel ? (btn.closest('.id-name-row')?.querySelector(sel) ?? btn) : btn;
    inlineEditText(btn.dataset.id, btn.dataset.field, el);
  },
  inlineEditChip:          (btn)    => inlineEditChip(btn.dataset.id, btn.dataset.field, btn, btn.dataset.label),
  inlineEditNum:           (btn)    => inlineEditNum(
    btn.dataset.id,
    btn.dataset.field,
    btn,
    Number(btn.dataset.min || 1),
    Number(btn.dataset.max || 999),
    btn.closest('.ids-pop-xp') ? c => _refreshIdentityProgression(c) : null,
  ),
  inlineEditStat:          (btn)    => inlineEditStat(btn.dataset.id, btn.dataset.key, btn),
  inlineEditStatFromCard:  (btn, e) => inlineEditStatFromCard(e, btn.dataset.id, btn.dataset.key, btn),
  allocateStat:            (btn)    => allocateStat(btn.dataset.id, btn.dataset.key, Number(btn.dataset.delta)),

  // Stats vitales
  adjustStat:              (btn)    => adjustStat(btn.dataset.field, Number(btn.dataset.delta), btn.dataset.id),
  editVital:               (btn)    => editVitalCurrent(btn.dataset.field, btn, btn.dataset.id),
  addXpDelta:              (btn)    => _identityAddXp(btn),

  // Actions identité
  openCharacterPortraitViewer: (btn) => _openCharacterPortraitViewer(btn),
  setCharacterPortrait:    (btn)    => _setCharacterPortrait(btn),
  removeCharacterPortrait: (btn)    => _removeCharacterPortrait(btn),
  toggleIdentityPopover:   (btn)    => _toggleIdentityPopover(btn),
  closeIdentityPopover:    ()       => _closeIdentityPopover(),
  sheetRename: btn => {
    const copy = btn.closest('.ids-copy');
    const input = copy?.querySelector('.ids-name-edit input');
    if (!input || !charSession.getCanEditChar()) return;
    copy.classList.add('is-renaming');
    input.addEventListener('blur', () => copy.classList.remove('is-renaming'), { once:true });
    input.select();
  },
  identityInlineCommit:    (el)     => _identityInlineCommit(el),
  identityTitleCommit:     (el)     => _identityTitleCommit(el),
  identityAddTitle:        (el)     => _identityAddTitle(el),
  identityRemoveTitle:     (btn)    => _identityRemoveTitle(btn),
  identityLevelUp:         (btn)    => _identityLevelUp(btn),
  adjustIdentityLevel:     (btn)    => _adjustIdentityLevel(btn),
  openCharExportMenu:      (btn)    => openCharExportMenu(btn.dataset.id, btn),
  deleteChar:              (btn)    => { closeFlyout(); return deleteChar(btn.dataset.id); },
  setCharAura:             (btn)    => setCharAura(btn.dataset.id, btn.dataset.auraKey),
  setCharAuraColor:        (el)     => setCharAuraColor(el.dataset.id, el.value),
  setCharacterLifeStatus:  (btn)    => _setCharacterLifeStatus(btn),
  openSendGoldModal:       (btn)    => openSendGoldModal(btn.dataset.id),
  openIdentityLedger:      (btn)    => { closeFlyout(); openLedgerMode(btn.dataset.id, btn.dataset.mode); showCharTab('compte', btn); },

  // Ledger
  csV3LedgerSetKind:       (btn)    => _csV3LedgerSetKind(btn.dataset.id, btn.dataset.kind),
  csV3LedgerMore:          (btn)    => _csV3LedgerMore(btn.dataset.id),
  ledgerSetMode:           (btn)    => ledgerSetMode(btn),
  ledgerCommit:            (btn)    => ledgerCommit(btn),
  ledgerToggleRow:         (btn)    => ledgerToggleRow(btn),
  ledgerSaveEntry:         (btn)    => ledgerSaveEntry(btn),
  ledgerDeleteEntry:       (btn)    => ledgerDeleteEntry(btn),
  ledgerSetSource:         (btn)    => ledgerSetSource(btn),
  ledgerSetRecipient:      (btn)    => ledgerSetRecipient(btn),
  ledgerSetSuggestion:     (btn)    => ledgerSetSuggestion(btn),
  ledgerStartBalance:      (btn)    => ledgerStartBalance(btn),
  ledgerClearSearch:       (btn)    => ledgerClearSearch(btn),
  ledgerClearFilters:      (btn)    => ledgerClearFilters(btn),
  ledgerSetEditSign:       (btn)    => ledgerSetEditSign(btn),

  // Journal
  csV3JournalSub:          (btn)    => _csV3JournalSub(btn.dataset.sub),
  csV3AddNote:             ()       => _csV3AddNote(),
  csV3DeleteNote:          (btn)    => _csV3DeleteNote(Number(btn.dataset.idx)),
  addNote:                 ()       => addNote(),
  addQuete:                ()       => addQuete(),
  csV3AddRelation:         ()       => _csV3AddRelation(),
  csRelCloseAdd:           ()       => _csRelCloseAdd(),
  csRelSearch:             (el)     => _csRelSearch(el),
  csRelAddSearch:          (el)     => _csRelAddSearch(el),
  csRelLinkSearch:         (el)     => _csRelLinkSearch(el),
  csRelRetry:             ()       => _csRelRetry(),
  csRelBack:              ()       => _csRelCloseAdd(),
  csRelReset:              ()       => _csRelReset(),
  csRelFilter:             (btn)    => _csRelFilter(btn),
  csRelSort:               (btn)    => _csRelSort(btn),
  csRelToggle:             (btn)    => _csRelToggle(btn),
  csRelSetLevel:           (btn)    => _csRelSetLevel(btn),
  csRelLabels:             ()       => _csRelLabels(),
  csRelSuggestion:         (btn)    => _csRelSuggestion(btn),
  csRelFieldInput:         (el)     => _csRelFieldInput(el),
  csRelDelete:             (btn)    => _csRelDelete(btn),
  csRelPick:               (btn)    => _csRelPick(btn),
  csRelRespond:            (btn)    => _csRelRespond(btn),
  csRelPickFree:           ()       => _csRelPickFree(),
  csRelLink:               (btn)    => _csRelLink(btn),
  toggleQuete:             (btn)    => toggleQuete(Number(btn.dataset.idx)),
  deleteQuete:             (btn)    => deleteQuete(Number(btn.dataset.idx)),
  csV3ToggleNote:          (btn)    => _csV3ToggleNote(Number(btn.dataset.idx)),
  csJournalFilter:        ()       => _csJournalFilter(),
  csJournalReset:         ()       => _csJournalFilter(true),
  csReadNote:             (btn)    => _csJournalRead(Number(btn.dataset.idx)),
  csJournalList:          ()       => _csJournalRead(null),
  csV3SaveOpenNote:        ()       => _csV3SaveOpenNote(),
  csV3CloseNote:           ()       => _csV3CloseNote(),
  deleteNote:              (btn)    => deleteNote(Number(btn.dataset.idx)),
  saveNote:                (btn)    => saveNote(Number(btn.dataset.idx)),
  // Profil
  ...profileActions,
  openProfilImageUpload:    (btn)   => openProfilImageUpload(btn.dataset.id),
  removeProfilImage:        (btn)   => removeProfilImage(btn.dataset.id),

  // Équipement & combat
  openCharCalculation:       (btn)   => openCharCalculation(btn),
  toggleCharDerivative:      (btn)   => toggleCharDerivative(btn),
  editEquipSlot:            (btn)   => editEquipSlot(btn.dataset.slot),
  openCombatStylesAdmin:    ()      => openCombatStylesAdmin(),
  openDamageTypesAdmin:     ()      => openDamageTypesAdmin(),
  toggleCharElement:        (btn)   => toggleCharElement(btn.dataset.id, btn.dataset.elem),
  setFavoriteElement:       (btn)   => setFavoriteElement(btn.dataset.id, btn.dataset.elem),
  cbOpen:                   (btn)   => { const k = btn.dataset.k; _combatTabUi.open = _combatTabUi.open === k ? null : k; _rerenderCombatTab(); },
  cbElManage:               ()      => { _combatTabUi.elManage = !_combatTabUi.elManage; _rerenderCombatTab(); },
  stepCombatMastery:        (btn)   => _stepCombatMastery(Number(btn.dataset.idx), Number(btn.dataset.delta)),

  // Maîtrises
  addMaitrise:              ()      => addMaitrise(),
  editMaitrise:             (btn)   => editMaitrise(Number(btn.dataset.idx)),

  // Inventaire
  openCharacterRecipeBook:    (btn)   => openCharacterRecipeBook(btn.dataset.id),
  openInventoryHistoryModal:(btn)   => openInventoryHistoryModal(btn.dataset.id),
  addInvItem:               ()      => addInvItem(),
  openCreateItemModal:      (btn)   => openCreateItemModal(btn?.dataset?.id,
    btn?.dataset?.index != null ? { index: Number(btn.dataset.index) } : {}),
  openSellInvModal:         (btn)   => openSellInvModal(btn.dataset.id, btn.dataset.indices, Number(btn.dataset.prix), btn.dataset.name),
  openSendInvModal:         (btn)   => openSendInvModal(btn.dataset.id, btn.dataset.indices, btn.dataset.name),
  openDeleteInvModal:       (btn)   => openDeleteInvModal(btn.dataset.id, btn.dataset.indices, btn.dataset.name),
  saveInvPersonalLine:      (el)    => saveInvPersonalLine(el.dataset.id, el.dataset.indices, el),
  sellInvItemBulk:          (btn)   => sellInvItemBulk(btn.dataset.id, btn.dataset.indices, Number(btn.dataset.prix)),
  deleteInvItemBulk:        (btn)   => deleteInvItemBulk(btn.dataset.id, btn.dataset.indices),
  sendInvItem:              (btn)   => sendInvItem(btn.dataset.id, btn.dataset.indices),
  sendGold:                 (btn)   => sendGold(btn.dataset.id),
  saveInvItemFromShop:      ()      => saveInvItemFromShop(),
  saveInvItem:              (btn)   => saveInvItem(Number(btn.dataset.idx)),
  editInvItem:              (btn)   => editInvItem(Number(btn.dataset.idx)),

  // Sorts
  toggleSort:               (btn)   => toggleSort(Number(btn.dataset.idx), btn),
  duplicateSort:            (btn)   => duplicateSort(Number(btn.dataset.idx)),
  setSortValidation:        (btn)   => setSortValidation(Number(btn.dataset.idx), btn.dataset.val),
  deleteSort:               (btn)   => deleteSort(Number(btn.dataset.idx)),

  // Tabs legacy (renderCharCarac, renderCharNotes, renderCharCompte, renderCharMaitrises, renderCharProfil)
  toggleNote:               (btn)   => toggleNote(Number(btn.dataset.idx)),
  editNoteTitle:            (btn)   => editNoteTitle(Number(btn.dataset.idx)),
  addCompteRow:             (btn)   => addCompteRow(btn.dataset.compteType),
  deleteCompteRow:          (btn)   => deleteCompteRow(btn.dataset.compteType, Number(btn.dataset.idx)),
  saveCompteField:          (el)    => saveCompteField(el.dataset.compteType, Number(el.dataset.idx), el.dataset.field, el.value),
  _toggleCompteHist:        (btn)   => toggleCompteHist(btn.dataset.compteType, Number(btn.dataset.count)),
  _csAddXp:                 (btn)   => addXpFromInput(btn.dataset.id),
  _csLevelUp:               (btn)   => levelUpChar(btn.dataset.id),
  _allocStatPoint:          (btn)   => allocStatPoint(btn.dataset.id, btn.dataset.key, Number(btn.dataset.delta)),
  changeSheetBase:          _changeSheetBase,
  _adjVitalBase:            (btn)   => btn.closest('#cs-brk-panel') ? _changeSheetBase(btn) : adjVitalBase(btn.dataset.id, btn.dataset.field, Number(btn.dataset.delta)),
  saveMaitrise:             (btn)   => saveMaitrise(Number(btn.dataset.idx)),
  deleteMaitrise:           (btn)   => deleteMaitrise(Number(btn.dataset.idx)),
});

charSession.bindRender(_renderTab, renderCharSheet, refreshOrDisplay, _syncSheet);

// Les popovers de l'identité se ferment au clic extérieur sans re-rendre toute
// la fiche : la cible extérieure reste en place et reçoit normalement son clic.
document.addEventListener('pointerdown', (e) => {
  if (STATE.currentPage !== 'characters') return;
  const menu = document.querySelector('#char-tab-content .sheet-commands details[open]');
  if (menu && !menu.contains(e.target)) menu.open = false;
  if (!_identityUi.popover) return;
  if (e.target.closest?.('.ids-pop, [data-action="toggleIdentityPopover"]')) return;
  _closeIdentityPopover();
}, true);

// Navigation clavier des onglets de fiche (pattern WAI-ARIA tablist) :
// ← → bouclent, Home/End vont au premier/dernier, activation automatique au focus.
// Listener délégué unique (module importé une seule fois en lazy).
document.addEventListener('keydown', (e) => {
  if (STATE.currentPage !== 'characters') return;
  if (e.key === 'Escape' && !document.getElementById('modal-overlay')?.classList.contains('show')) {
    const menu = document.querySelector('#char-tab-content .sheet-commands details[open]');
    if (menu) {
      e.preventDefault();
      menu.open = false;
      menu.querySelector('summary')?.focus({ preventScroll:true });
      return;
    }
    const close = document.querySelector('#char-tab-content .cs-grim.is-sheet-open .cs-grim-sheet-x')
      || (e.target.closest?.('#prep-reader,.prep-pick') && document.querySelector('#prep-reader .prep-close'));
    if (close?.offsetWidth && !_identityUi.popover && !e.defaultPrevented && !e.target.closest?.('input,textarea,select,dialog') && !document.querySelector('.cs-fly')) {
      e.preventDefault();
      close.click();
      return;
    }
  }
  const identityInput = e.target.closest?.(':is(#cs-sidebar,#cs-sheet-tools) .ids-inline');
  if (identityInput && e.key === 'Enter') {
    e.preventDefault();
    identityInput.blur();
    return;
  }
  if (identityInput && e.key === 'Escape') {
    e.preventDefault();
    identityInput.value = identityInput.dataset.original || '';
    identityInput.blur();
    return;
  }
  if (e.key === 'Escape' && _identityUi.popover) {
    e.preventDefault();
    const trigger = document.getElementById('identity-popover-layer')?.dataset.trigger;
    _closeIdentityPopover();
    if (trigger) document.querySelector(`#cs-sidebar button.${CSS.escape(trigger)}`)?.focus({ preventScroll:true });
    return;
  }
  const tab = e.target.closest?.('#char-tabs-v3 .tab-v3[role="tab"]');
  if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const tabs = [...document.querySelectorAll('#char-tabs-v3 .tab-v3[role="tab"]')];
  const i = tabs.indexOf(tab);
  const next = e.key === 'Home' ? tabs[0]
    : e.key === 'End' ? tabs[tabs.length - 1]
    : e.key === 'ArrowLeft' ? tabs[(i - 1 + tabs.length) % tabs.length]
    : tabs[(i + 1) % tabs.length];
  if (next) { next.focus({ preventScroll:true }); showCharTab(next.dataset.tab, next); }
});
