import { STATE } from '../../core/state.js';
import { charSession, isSheetOverview } from '../../shared/char-session.js';
import { bindSpellArtField, readSpellArt, spellArtField, spellArtUrl } from './spell-art.js';
import { registerActions } from '../../core/actions.js';
import { trySave } from '../../shared/crud.js';
import { loadCollection, getCachedCollection, getCurrentAdventureId } from '../../data/firestore.js';
import { readShopIndex } from '../../shared/shop-index.js';
import { randomId } from '../../shared/ids.js';
import { openModal, closeModal, pushModal, closeModalDirect, updateModalContent, confirmModal, promptModal, setModalCloseGuard, clearModalCloseGuard } from '../../shared/modal.js';
import { showNotif, notifySaveError } from '../../shared/notifications.js';
import { _esc, _nl2br, _norm, plural } from '../../shared/html.js';
import { calcDeckMax, calcPMMax, getMaitriseBonus as getSharedMaitriseBonus, statShort } from '../../shared/char-stats.js';
import { deckHasRoomFor, getDeckUsage, isAlwaysPreparedSpell, spellValidationState as _sortValidationState } from '../../shared/spell-deck.js';
import { loadDamageTypes } from '../../shared/damage-types.js';
import { loadConditionLibrary, conditionSpellRunes } from '../../shared/conditions.js';
import { loadSpellMatrices, getMatrixSuggestions, getComboConfig } from '../../shared/spell-matrices.js';
import { getArmorSetData, getMainWeapon, _weaponFormats } from './data.js';
import { getEnabledSpellResources, getSpellSystemMode, loadSpellSystem, spellRuneCost, nextRunePrice, spellRuneQuote } from '../../shared/spell-system.js';
import {
  isRuneV2, recipeRunes, runePath, runeEffect, runePathsFor, runeRanks, RUNE_FAMILIES, LEGACY_RUNES, validRuneStep, pathRunes, runeWeave, forgeSpell,
  groundSave, terrainDuration, runeWeaveIssue, isRuneSpecial, chooseRuneEffect, runeAddition, periodicHealingFormula, runeResourceIssue, runeRestoreLimit, runeTransferOnly,
} from '../../shared/rune-forge.js';
import { runeRoutePanel, runeModels, forgePathName } from './rune-view.js';
import { prepareRuneUpgrade } from '../../shared/rune-upgrade.js';
import { canManipulateCondition, canWatchCondition, canExtendCondition, domeStateText, enchantRanks, runeConditionRank, runeStateIssue, runeStateNote, runeStateText, selfConcentrationIssue } from '../../shared/rune-states.js';
import { conditionDamageScale } from '../../shared/condition-bonuses.js';
import { pulseDetails } from '../../shared/rune-pulses.js';
import { makeSortable } from '../../shared/sortable-helper.js';
import { lsJson } from '../../shared/local-storage.js';
import { pickImageFile } from '../../shared/image-upload.js';
import { panZoomCropHTML, attachPanZoomCrop } from '../../shared/image-crop.js';
import { usesArmorSetBonuses, usesSpellMastery, lightSpellRadius, lightCarrierBonus, getAfflictionMode, afflictionSaveStat, getProtectionModes, getProtectionRestoreMode, protectionSplitAllowed, isProtectionMultiMode, protectionRunesFor } from '../../shared/spell-runes.js';
import { attackParts } from '../../shared/spell-attack.js';
import { hasRuneImpact } from '../../shared/spell-combos.js';
import { calculateInvocationDerivedStats, calculateSummonStats, invocationAssignmentIssue, invocationBonusText, invocationsAllowedForSpell, getPreparedInvocationActions, INVOCATION_ABILITIES, INVOCATION_DEFAULT_STATS, invocationStatModifier, normalizeInvocationSelection, normalizeInvocationStats } from '../../shared/invocation-stats.js';
import { setSpellCaches, setConditionsLibCache, getSpellMatricesCache, _SPELL_STAT_OPTIONS, _activeCombos, _runeCounts, _ampLength, _zoneCount, _zoneCellCount, ZONE_SHAPES, _autoSourceAfflictionDot, _autoSourceCA, _autoSourceDegats, _autoSourceDuree, _autoSourceEnchantDeg, _autoSourceSoin, _autoValHtml, _buildSortResume, _calcAfflictionDD, _calcAfflictionDot, _calcDrainPct, _calcEnchantDegats, _calcInvocationStats, _calcLaceration, _hasLaceration, _calcSortCibles, _calcSortDegats, _calcSortDeplacement, _calcSortDuree, _runeStateDuration, _calcSortSoin, _calcSortMana, _calcSortZone, _isLightSpell, _calcSortReduction, _autoSourceReduction, _getCurrentSpellChar, setSpellEntity, _getSortCA, _getSortTypes, _needsDureeBase, _readVisibleStatOverride, noyauTypesFor, spellCostText, spellVM, spellUid, ensureSpellIds, SPELL_COST_RESOURCES, spellCostRes, _afflictionStateId } from './spells-calc.js';
import { ACTION_RUNE, computeSheetLines, renderSheetLines } from '../../shared/spell-sheet-lines.js';
import { drainAmount, _calcChance, _calcConcentrationDD } from '../../shared/spell-math.js';
import { impactForecast, RUNE_META, runeMeta, RUNE_GROUPS, spellEmblem, compositionCosts, recipeKey, runeStep, exchangeRune, runeCeilingReason, runeTotal, zoneDiagram } from './spell-composition.js';
import { forecastHtml, forecastSource, changeForecastGoal, forecastVersion, comparisonHtml } from './spell-forecast.js';
import { shouldTrackSpellStats } from '../../shared/spell-stats-policy.js';
import { spellPlayChanges, spellPlayDiff, spellPlaySnapshot } from '../../shared/spell-validation.js';
import { spellActivation, spellCastFacts, spellFacts, spellEffectLines } from './spell-facts.js';
import { getRouteSub, setRouteSub } from '../../shared/route.js';
import { captureViewContext, restoreViewContextAfterRender } from '../../shared/view-context.js';
import { textColor, signedNumber } from '../../shared/format.js';

// Icône composée (« 🛡️💥 ») : classe qui réduit la police pour tenir dans la case.
const _GRAPH = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('fr', { granularity: 'grapheme' }) : null;
const _icoMulti = (icon) => (_GRAPH ? [..._GRAPH.segment(String(icon || ''))].length : 1) > 1 ? ' is-multi' : '';
// Ressource de coût lisible d'un sort (label court : PM / PV / Or / —).

// Le système MJ limite les ressources proposées aux nouveaux sorts. Une
// ressource désactivée reste néanmoins visible sur un ancien sort qui l'utilise.
function _sortCostResourceId(spell = {}, idx = -1) {
  const current = idx >= 0 ? (spell.costResource || 'pm') : '';
  return current || getEnabledSpellResources()[0] || 'pm';
}

function _sortCostResourceOptions(current = '') {
  const enabled = new Set(getEnabledSpellResources(current));
  return SPELL_COST_RESOURCES.filter(resource => enabled.has(resource.id));
}

// ── Refonte « lire = régler » : la fiche (colonne de droite) affiche une ligne par
// effet, calculée par computeSheetLines (pur) + rendue par renderSheetLines. En mode
// readonly (aperçu), l'édition passe encore par les sections d'origine → aucun id du
// contrat _buildSortFromDOM n'est dupliqué. `s` vient de _buildSortFromDOM.
function _sortSheetState(s) {
  return {
    types:      s?.types || [],
    runeEffect: s?.runeV2?.effect,
    counts:     _runeCounts(s),
    activeCombos:new Set(_activeCombos(s).map(combo => combo.id)),
    protMode:   s?.protectionMode || 'ca',
    protModes:  getProtectionModes(s || {}),
    protSplit:  !isRuneV2(s) && protectionSplitAllowed(s || {}),
    ampMode:    s?.ampMode || 'zone',
    deplMode:   _deplModeEdit || s?.deplacement?.mode || 'self',
    deplSwap:   _deplSwapEdit,
    isLight:    _isLightSpell(s || {}),
    afflMode:   getAfflictionMode(s || {}),
    enchMode:   s?.enchantMode || 'etat',
    zoneShape:  _zoneShapeEdit || 'rect',
    actionMode: s?.actionMode || _actionModeEdit || 'reaction',
  };
}

// Protection multi-modes : valeur d'une ligne de rune. La 1re rune d'un mode affiche
// le total de ce mode ; les suivantes indiquent qu'elles le renforcent.
const _PROT_LBL = { ca: 'CA', soin: 'Soin', mana: 'PM', reduction: 'Réduction' };
const _PROT_COL = { ca: '#4f8cff', soin: '#22c38e', mana: '#8b5cf6', reduction: '#a16207' };
function _protLineCtx(l, s, c) {
  const mode = l.mode || s?.protectionMode || 'ca';
  const color = _PROT_COL[mode] || '#4f8cff';
  const modes = getProtectionModes(s || {});
  if (modes.indexOf(mode) < (l.runeIdx || 0)) {
    return { value: `Renforce ${_PROT_LBL[mode] || mode}`, text: true, source: `${_PROT_LBL[mode]} ×${protectionRunesFor(s, mode)} au total`, color };
  }
  if (mode === 'ca') return { value: _getSortCA(s), text: true, source: _autoSourceCA(s), color };
  if (mode === 'reduction') return { value: `−${_calcSortReduction(s).value} dégâts / coup`, text: true, source: _autoSourceReduction(s), color };
  if (mode === 'mana') return { value: _calcSortMana(s, c), source:s.soin && s.soin.toLowerCase() !== '= base' ? 'Régénération de PM · base personnalisée' : 'Régénération de PM · 1d4 par rune', color };
  return { value: _calcSortSoin(s, c), source: _autoSourceSoin(s, c), color };
}

// Répartition courante des runes Protection (état d'édition, sans relire tout le DOM).
function _protModesNow() {
  if (_weave) return getProtectionModes(forgeSpell({},_weave));
  return getProtectionModes({
    runes: _buildRunesFromCounts(),
    types: [...(_sortTypesEdit || [])],
    protectionMode: document.getElementById('s-prot-mode')?.value || _protModeEdit || 'ca',
    protectionModes: _protModesEdit,
    actionMode: document.getElementById('s-action-mode')?.value || _actionModeEdit,
  });
}

// Valeurs de la fiche et de la simulation « si j'ajoute cette rune ».
function buildLineCtx(lines, s, c) {
  const counts = _runeCounts(s);
  const ctx = {};
  for (const l of lines) {
    // Runes Protection supplémentaires (multi-modes) : prot2, prot3…
    if (l.slot === 'prot' && /^prot\d+$/.test(l.id)) { ctx[l.id] = _protLineCtx(l, s, c); continue; }
    switch (l.id) {
      case 'dmg':
        ctx.dmg = { value: _calcSortDegats(s, c), source: _autoSourceDegats(s, c), color: '#ff6b4a' };
        break;
      case 'hit': {
        const { hitFormula, touchKey, touchMod, touchBonus } = attackParts(s, c, {formats:_weaponFormats});
        const source = [
          touchKey ? `${statShort(touchKey)} ${touchMod < 0 ? '' : '+'}${touchMod}` : 'Sans modificateur',
          touchBonus ? `Tenue ${touchBonus < 0 ? '' : '+'}${touchBonus}` : '',
        ].filter(Boolean).join(' · ');
        ctx.hit = { value:s.mjAutoHit ? 'Automatique' : hitFormula, text:true, source, color:'#f4c430' };
        break;
      }
      case 'prot': {
        if (l.drain) {
          const ratio = _calcDrainPct(s);
          const base = attackParts(s,c,{includePower:false, formats:_weaponFormats}).baseFormula;
          const max = impactForecast(base,true)?.max;
          ctx.prot = {
            value:`${Math.round(ratio * 100)} % des PV retirés`, text:true,
            source:s.runeV2?.effect === 'transfer' ? 'Sur l’allié le plus blessé à 3 cases' : 'Sur le lanceur',
            limit:Number.isFinite(max) ? drainAmount(max,ratio,max) : null,
            base, color:'#34d399',
          };
        } else if (l.reactiveShield) ctx.prot = { value: 'Bloque 1 attaque', text: true, source: 'Combo Bouclier réactif · sans bonus de CA', color: '#4f8cff' };
        else if (s?.runeV2?.effect === 'double') ctx.prot = {value:`+${_runeCounts(s).Protection} CA`,text:true,source:'Sur toi si tu touches · 2 tours', color:'#4f8cff'};
        else ctx.prot = _protLineCtx(l, s, c);
        break;
      }
      case 'soin':
        ctx.soin = { value: _calcSortSoin(s, c), source: _autoSourceSoin(s, c), color: '#22c38e' };
        break;
      case 'regen':
        ctx.regen = { value:`${s?.regenerationFormula || _calcRegenerationAuto(s)} / tour`, text:true, source:isRuneV2(s) ? 'Vitalité et Durée' : s.regenerationFormula ? 'Formule personnalisée' : 'Protection et Affliction combinées', color:'#22c38e' };
        break;
      case 'summon': {
        const combo = _activeCombos(s).find(co => co.id === 'arme_invoquee');
        ctx.summon = { value:combo?.name, source:combo?.detail, text:true, color:'#e4b770' };
        break;
      }
      case 'ench': {
        const n = counts.Enchantement || 1;
        // Nom + effet de l'état choisi affichés directement (le joueur comprend ce
        // que fait le buff sans deviner depuis le seul intitulé).
        const em = s?.enchantEtatId ? _spellConditionMeta(s.enchantEtatId) : null;
        const chosen = Array.from(new Set([s.enchantEtatId, ...(s.enchantEtatIds || [])].filter(Boolean)));
        const states = chosen.map(id => _spellConditionMeta(id)).filter(Boolean);
        const spent = states.reduce((sum, state) => sum + conditionSpellRunes(state), 0);
        const left = Math.max(0, n - spent);
        ctx.ench = {
          canTune:em?.effects?.movementBonus != null || !!em?.effects?.dmgDealtBonus,
          value: states.map(state => state.label).join(' · ') || 'État à choisir',
          text:true, source:`Sur un allié${left ? ' · ' + plural(left, 'rune') + ' disponible' + (left > 1 ? 's' : '') : ''}`,
          color: em?.color || '#e8b84b',
          note: isRuneV2(s) ? _esc(states.map((state,i) =>
            state.label+' : '+runeStateNote(s,state,i)
          ).join(' / ')) : em?.desc ? _esc(em.desc) : '',
        };
        break;
      }
      case 'affl': {
        const am = getAfflictionMode(s || {});
        if (l.sentinelle) {
          const combo = _activeCombos(s).find(co => co.id === 'sentinelle');
          ctx.affl = { value:combo?.name, source:combo?.detail, text:true, color:'#d59866' };
        }
        else if (am === 'dot') {
          const base = s.afflictionDotFormula ? 'Formule personnalisée' : _autoSourceAfflictionDot(s);
          ctx.affl = { value:_calcAfflictionDot(s), source:`${base} · sauvegarde ${_afflictionSaveLabel(s)}`, color:'#e8894b' };
        }
        else if (am === 'etat') {
          // Nom + effet de l'état infligé (crucial pour les joueurs qui lisent le sort).
          const id = _afflictionStateId(s);
          const meta = id ? _spellConditionMeta(id, { label: s.afflictionEtatLabel, icon: s.afflictionEtatIcon }) : null;
          ctx.affl = {
            value: meta ? `${meta.icon || ''} ${meta.label}${id === 'faiblesse' ? ` ${s?.noyau || '(élément du sort)'}` : ''}`.trim() : 'État à choisir',
            text: true,
            source: `Sur échec à la sauvegarde · ${_afflictionSaveLabel(s, meta)}`,
            color: meta?.color || '#a855f7',
            note: _esc([meta && isRuneV2(s) && runeStateText(s,meta),meta?.desc].filter(Boolean).join(' · ')),
          };
        }
        else ctx.affl = { value: `CA cible −${_calcLaceration(s)?.reduction || 0}`, text: true, source: 'Lacération · frappe l’attaque de base', color: '#ff5a7e' };
        break;
      }
      case 'amp': {
        if (s?.ampMode === 'deplacement') {
          ctx.amp = { value: `1 à ${_ampLength(counts.Amplification || 1)} cases`, text: true, source: 'Déplacement · aucun dégât infligé', color: '#f59e42' };
        } else {
          const zone = _calcSortZone(s);
          if (!zone) break;
          const cells = _zoneCellCount(zone.shape, zone.w, zone.h);
          ctx.amp = {
            value:`${zone.w} × ${zone.h} · ${plural(cells,'case')}`, text:true, diagram:zoneDiagram(zone),
            source:zone.count > 1 ? 'Dispersion répète la zone, sans déplacement' : 'Zone d’effet', color:'#4f8cff',
          };
        }
        break;
      }
      case 'deplmode': {
        const dm = _deplModeEdit || s?.deplacement?.mode || 'self';
        const D = { self: ['Se déplace soi-même', '#22c38e'], push: ['Pousse la cible', '#e8b84b'], pull: ['Attire la cible', '#4f8cff'] };
        const info = D[dm] || D.self;
        ctx.deplmode = { value: info[0], text: true, source: `1 à ${_ampLength(counts.Amplification || 1)} cases`, color: info[1] };
        break;
      }
      case 'light': {
        ctx.light = { value: `Lumière · rayon ${lightSpellRadius(s || {})} cases`, text: true,
          source: s.runeV2?.balance ? `Au sol ou +${lightCarrierBonus(s)} cases d’éclairage sur un pion` : 'Au lancement : posée au sol, ou sur un token (+3 m d’éclairage) · tant que la concentration tient · +2 cases / Amplification',
          color: '#f9d71c' };
        break;
      }
      case 'deplswap': {
        ctx.deplswap = _deplSwapEdit
          ? { value: 'Échange de place autorisé', text: true, source: 'Clic sur une créature à portée : le lanceur et elle permutent', color: '#e8b84b' }
          : { value: 'Pas d’échange de place', text: true, source: 'Seules les cases libres sont atteignables', color: '#9ca3af' };
        break;
      }
      case 'shape': {
        const SHP_DESC = { rect: 'Carré — zone pleine', cross: 'Croix — diagonales (✕), bras longs', cone: 'Cône — depuis le lanceur, rien derrière', ring: 'Anneau — centre épargné', line:'Ligne — en ligne droite' };
        const SHP_COL  = { rect: '#4f8cff', cross: '#a855f7', cone: '#f59e42', ring: '#22c38e', line:'#d9a441' };
        const shp = ZONE_SHAPES.includes(_zoneShapeEdit) ? _zoneShapeEdit : 'rect';
        ctx.shape = { value: SHP_DESC[shp], text: true, source: 'Forme de la zone', color: SHP_COL[shp] };
        break;
      }
      case 'disp': {
        const total = _zoneCount(counts.Dispersion || 0);   // 1 + nDisp
        const hasZone = !!_calcSortZone(s);
        ctx.disp = { value: hasZone ? `×${total} zones` : `${total} cibles`, text: true, source: hasZone ? 'Dispersion · répète la zone (dégâts pleins par pose)' : 'Dispersion · cibles distinctes', color: '#a855f7' };
        break;
      }
      case 'trig': { const ab = (s?.actionMode || _actionModeEdit) === 'action_bonus'; ctx.trig = { value: ab ? 'Action bonus' : 'Réaction', text: true, source: ab ? 'Pendant son tour' : 'Hors de son tour · ouvre les combos de Réaction', color: ab ? '#22c38e' : '#ec4899' }; break; }
      case 'inv':   ctx.inv   = { value: `${counts.Invocation || 1} créature${(counts.Invocation || 1) > 1 ? 's' : ''}`, text: true, source: s.invocation?.mode === 'spirit' ? 'Esprit autonome' : 'Choix au lancement · bibliothèque perso', color: '#a16207' }; break;
      case 'mods':  ctx.mods  = { chipLabels: _forgeModifiers(s) }; break;
    }
  }
  // Enrichit les lignes à override : valeur brute (current) + placeholder auto +
  // options de stat/toucher, pour les tiroirs « régler » (proxys data-ovr/statproxy).
  const OVR_S = { 's-degats':'degats', 's-ca':'ca', 's-soin':'soin', 's-regeneration-formula':'regenerationFormula', 's-affliction-dot-formula':'afflictionDotFormula' };
  for (const l of lines) {
    const o = l.override; if (!o) continue;
    const e = ctx[l.id] || (ctx[l.id] = {});
    if (o.fieldId) { e.current = (s && s[OVR_S[o.fieldId]]) || ''; e.placeholder = e.value || ''; }
    if (o.statId)   e.statHtml   = _SPELL_STAT_OPTIONS(s?.degatsStat || '');
    if (o.toucherId) e.toucherHtml = _SPELL_STAT_OPTIONS(s?.toucherStat || '');
  }
  return ctx;
}

let _sortsSearch = '';
// Facettes COMBINABLES : type ET rune ET noyau (chacune toggle indépendamment).
let _sortsTypeFilter = '';    // '' | 'offensif' | 'defensif' | 'utilitaire'
let _sortsRuneFilter = '';    // '' | nom de rune
let _sortsNoyauFilter = '';   // '' | clé de noyau (_noyauFilterKey)
let _sortsPmFilter = '';
let _sortsActionFilter = '';
let _sortsCategory = '';
// Vue de l'onglet (segment) : 'all' (tous) | 'deck' (préparés) | 'todo' (en attente
// ou refusés). Persistée par personnage dans cs-sorts-ui.
let _sortsView = 'all';
let _sortsSelKey = '';         // sort affiché dans la fiche (_spellCompareKey)
let _sortsSheetOpen = false;   // fiche ouverte en panneau du bas (écrans étroits)
let _sortsReplaceIdx = null;   // mode « Remplacer quel sort ? » : index du sort entrant
let _sortsUiCharId = null;     // perso dont l'état UI (vue/pliage) est chargé
let _sortsOrder = 'manual';
let _sortsSearchTimer = null;
let _sortsCatCollapsed = {};
let _searchFold = null;
let _sortsCatPanelOpen = false;   // panneau inline de gestion des catégories (remplace la modale)
let _sortsMenuOpen = false;
let _sortsToolsOpen = false;
let _catDraft = null;
let _sortsVisibleIndices = [];    // résultats courants, utilisés par les actions groupées
let _sortsNavOrder = [];          // ordre d'affichage : navigation ‹ › de la forge
let _sortsNavCharId = null;       // perso auquel appartient _sortsNavOrder
let _sortsLastCanEdit = false;    // droit d'édition du dernier rendu (mises à jour ciblées)
let _runeCountsEdit = {};
let _runeHistory = { past:[], future:[], exchange:'' };
let _weave = null; // null = forge d’origine ou sort classique
let _sortTunedEdit = new Set();   // ids des lignes de la fiche dont le tiroir « régler » est ouvert
let _sortAllowedNoyauIds = null;
let _noyauIdsEdit = [];   // noyaux élémentaires sélectionnés (multi). [0] = primaire (compat soin/suggestions/VTT).
let _sortTypesEdit = new Set(['utilitaire']);
let _deplModeEdit = null;
let _deplSwapEdit = false;   // déplacement Soi : échange de place lanceur ↔ cible autorisé
let _deplSaveStatEdit = 'dexterite'; // résistance des déplacements imposés
let _deplSaveDCEdit = 11;
let _actionModeEdit = 'reaction';
let _protModesEdit = [];   // mode de chaque rune Protection (multi-modes) — [0] = _protModeEdit
let _protModeEdit = 'ca';   // mode rune Protection en cours d'édition ('ca'|'soin'|'mana') — source fiable (≠ DOM périmé)
let _zoneShapeEdit = 'rect'; // forme de zone en cours d'édition ('rect'|'cross'|'cone'|'ring'|'line')
let _enchantExtraSavedEdit = [];   // états d'enchantement supplémentaires sauvegardés (slots 2..n)
let _invImageEdit = '';      // image (dataUrl) de l'invocation en cours d'édition
let _invCrop = null;         // instance du cropper pan/zoom inline de l'image d'invocation
let _invCfgIdx = -1;         // index (deck) du sort dont on configure l'invocation
let _invOriginal = null;     // s.invocation du sort en cours d'édition (préserve sélection/legacy)
let _sortIconPickerOutsideBound = false;
let _sortModalBaseline = null;   // instantané du sort à l'ouverture (garde anti-perte)
let _sortEditWasOk = false;          // édite-t-on un sort DÉJÀ validé, côté joueur ? (bandeau avant/après)
let _sortEditBaseline = null;        // sort tel que la forge le lit à l'ouverture (base de la revalidation)
let _sortEditIdx = -1;               // index du sort ouvert dans la forge (-1 = création)
let _spellRenderCachesReady = false;
let _spellRenderCachesPromise = null;
let _classicDamageTypes = [];

// Le grimoire a besoin des matrices dès son premier rendu (pas seulement quand
// la forge s'ouvre), sinon les noyaux par id restent temporairement introuvables.
function _ensureSpellRenderCaches() {
  if (_spellRenderCachesReady || _spellRenderCachesPromise) return;
  _spellRenderCachesPromise = Promise.all([
    loadDamageTypes(),
    loadSpellMatrices(),
    loadConditionLibrary(),
  ])
    .then(([damageTypes, matrices, conditions]) => {
      setSpellCaches(matrices, damageTypes);
      _conditionsLibCache = Array.isArray(conditions) ? conditions : [];
      setConditionsLibCache(_conditionsLibCache);
      _spellRenderCachesReady = true;
      if (_spellRerenderOverride || charSession.getCurrentCharTab() === 'sorts') _renderSpellsTab();
    })
    .catch(err => {
      console.warn('[sorts] Impossible de charger les noyaux ou les états du grimoire', err);
      _spellRenderCachesPromise = null;
    });
}

// Collection Firestore de l'entité qui porte les sorts. Défaut 'characters' →
// aucun changement pour les joueurs. Les PNJ marquent leur objet (__spellCol='npcs').
export function spellHostCollection(c) { return c && c.__spellCol ? c.__spellCol : 'characters'; }
const _isNpcSpellHost = c => spellHostCollection(c) === 'npcs';

// Re-render de l'onglet Sorts. Par défaut : rendu via charSession (fiche perso).
// Un hôte non-perso (PNJ) peut fournir son propre re-render.
let _spellRerenderOverride = null;
// Un hôte non-perso (PNJ) prend la main sur le moteur de sorts : entité + re-render.
// clearSpellHost() rétablit le comportement joueur (STATE.activeChar + charSession).
export function setNpcSpellHost(entity, rerender) {
  setSpellEntity(entity || null);
  _spellRerenderOverride = entity ? (rerender || null) : null;
}
export function clearSpellHost() { setSpellEntity(null); _spellRerenderOverride = null; }
// Utilisé par forms.js : si un hôte non-perso (PNJ) est actif, re-render via son
// callback et renvoie true (l'appelant n'exécute pas le re-render perso).
export function runSpellRerenderIfHosted(c) {
  if (_spellRerenderOverride) { _spellRerenderOverride(c); return true; }
  // Une modification depuis l’aperçu ne doit pas faire changer d’onglet.
  const tab = charSession.getCurrentCharTab();
  if (STATE.currentPage === 'characters' && isSheetOverview(tab)) {
    if (c?.id === charSession.getCurrentChar()?.id) charSession.renderTab(tab);
    return true;
  }
  return false;
}

function _renderSpellsTab(c = _getCurrentSpellChar()) {
  if (!c || runSpellRerenderIfHosted(c)) return;
  const alreadyOnSpells = charSession.getCurrentCharTab() === 'sorts';
  const root = alreadyOnSpells ? document.getElementById('main-content') : null;
  const viewState = root ? captureViewContext(root, { includeWindow: true }) : null;
  if (alreadyOnSpells) {
    charSession.renderTab('sorts', c, charSession.getCanEditChar());
  } else {
    charSession.renderSheet(c, 'sorts');
  }
  if (root && viewState) {
    const characterId = c.id;
    restoreViewContextAfterRender(root, viewState, {
      includeWindow: true,
      shouldRestore: () => charSession.getCurrentCharTab() === 'sorts'
        && charSession.getCurrentChar()?.id === characterId,
    });
  }
}

function _sortsHasActiveOrderFilter() {
  // Plier une catégorie ne change ni l'ordre ni le sous-ensemble de ses sorts :
  // le drag & drop doit donc rester disponible dans les catégories ouvertes.
  return !!(_sortsSearch || _sortsTypeFilter || _sortsRuneFilter || _sortsNoyauFilter
    || _sortsActionFilter || _sortsCategory || _sortsPmFilter || _sortsOrder !== 'manual' || _sortsView !== 'all');
}

// ── État UI PAR PERSONNAGE (vue / catégories pliées) ───────────────────────
// Un seul doc localStorage `cs-sorts-ui` : { [charId]: { view, collapsed } }.
// Au changement de perso : on charge son état et on remet les filtres transitoires
// à zéro (recherche/facettes appartiennent à une session de consultation, pas au perso).
function _sortsLoadUiFor(charId) {
  if (!charId || charId === _sortsUiCharId) return;
  _sortsUiCharId = charId;
  const ui = (lsJson.get('cs-sorts-ui') || {})[charId] || {};
  _sortsView = ['all', 'deck', 'todo'].includes(ui.view) ? ui.view : 'all';
  _sortsCatCollapsed = (ui.collapsed && typeof ui.collapsed === 'object') ? { ...ui.collapsed } : {};
  _sortsSearch = ''; _sortsTypeFilter = ''; _sortsRuneFilter = ''; _sortsNoyauFilter = '';
  _sortsPmFilter = ''; _sortsOrder = 'manual';
  _sortsActionFilter = ''; _sortsCategory = '';
  _sortsMenuOpen = _sortsToolsOpen = _sortsCatPanelOpen = false;
  _catDraft = null;
  clearTimeout(_sortsSearchTimer); _sortsSearchTimer = null;
  _sortsSelKey = ''; _sortsSheetOpen = false;
  _sortsVisibleIndices = []; _sortsNavOrder = [];
  _sortsReplaceIdx = null; _openSortIdx = null;
}
function _sortsPersistUi() {
  if (!_sortsUiCharId) return;
  const all = lsJson.get('cs-sorts-ui') || {};
  all[_sortsUiCharId] = { view: _sortsView, collapsed: _sortsCatCollapsed || {} };
  lsJson.set('cs-sorts-ui', all);
}

function _noyauFilterKey(t) {
  return t?.id || _norm(t?.label || t?.nom || '');
}

function _effectiveSortPm(s, pmDelta = 0) {
  // Une seule vérité : le présentateur partagé (override MJ > pm > cout legacy + delta).
  return spellVM(s, pmDelta).pm ?? 0;
}

function _spellCostHtml(s, pmDelta = 0) {
  const cost = spellVM(s, pmDelta);
  const unit = _esc(cost.resLabel);
  if (!cost.costReduced) {
    return `<span class="cs-grim-cost" title="Coût : ${cost.pm ?? 0} ${_esc(spellCostRes(s).full)}"><b>${cost.pm ?? 0}</b> ${unit}</span>`;
  }
  const title = `Coût réduit de ${cost.costReduction} ${cost.resLabel} · base ${cost.pmBase} ${cost.resLabel}`;
  return `<span class="cs-grim-cost is-reduced" title="${_esc(title)}"><s>${cost.pmBase}</s><b>${cost.pm}</b> ${unit}<em>−${cost.costReduction}</em></span>`;
}

// Empreinte de fabrication : noyaux + multiset de runes. Deux sorts portant la
// même empreinte partagent la même composition, même si leur nom ou leur catégorie diffère.
function _spellRecipeKey(s) {
  if (s?.designMode === 'classic') return `classic|${s?.id || s?.nom || ''}`;
  const runeCounts = new Map();
  _displayRunes(recipeRunes(s)).forEach(r => runeCounts.set(r, (runeCounts.get(r) || 0) + 1));
  const runes = [...runeCounts.entries()]
    .sort(([a], [b]) => a.localeCompare(b, 'fr', { sensitivity: 'base' }))
    .map(([name, count]) => `${_norm(name)}:${count}`);
  const noyaux = noyauTypesFor(s)
    .map(t => _noyauFilterKey(t))
    .filter(Boolean)
    .sort();
  return `${noyaux.join('+') || 'sans-noyau'}|${runes.join('+') || 'sans-rune'}`;
}

function _spellCompareKey(s, index) {
  return s?.id || `legacy:${index}:${_norm(s?.nom || '')}:${_spellRecipeKey(s)}`;
}

function _afflictionSaveLabel(s, state = _spellConditionMeta(_afflictionStateId(s))) {
  return `${statShort(afflictionSaveStat(s, state))} DD ${_calcAfflictionDD(s) ?? 11}`;
}

function _spellConditionMeta(id, fallback = {}) {
  const lib = Array.isArray(_conditionsLibCache) ? _conditionsLibCache : [];
  const found = id ? lib.find(item => item?.id === id) : null;
  if (found) return found;
  const label = fallback.label || fallback.name || '';
  if (!label) return null;
  return {
    id: id || fallback.id || '',
    label,
    icon: fallback.icon || '',
    color: fallback.color || '',
  };
}

function _conditionSelectSnapshot(selectId) {
  const sel = document.getElementById(selectId);
  const id = sel?.value || '';
  if (!id) return { id: null, label: null, icon: null };
  const cached = _spellConditionMeta(id);
  const rawLabel = sel?.selectedOptions?.[0]?.textContent?.trim() || '';
  return {
    id,
    label: cached?.label || rawLabel || id,
    icon: cached?.icon || '',
  };
}

function _spellMjLimitChips(s = {}, pmAuto = 0, pmOverride = null) {
  const chips = [];
  if (pmOverride != null) {
    const rl = spellCostRes(s).label;
    chips.push({
      icon: '⚙',
      label: `${rl} MJ ${pmOverride}`,
      title: pmOverride === pmAuto
        ? `Coût verrouillé par le MJ à ${pmOverride} ${rl}`
        : `Coût automatique ${pmAuto} ${rl}, forcé à ${pmOverride} ${rl} par le MJ`,
    });
  }
  if (s.mjAlwaysMax) {
    chips.push({
      icon: '🎲',
      label: 'Effet max',
      title: 'Les dés du sort prennent leur valeur maximum',
    });
  }
  return chips;
}

function _sortPmBucket(pm) {
  if (pm <= 4) return 'low';
  if (pm <= 8) return 'mid';
  return 'high';
}
const _PM_BUCKETS = [
  ['low',  '≤ 4', 'Coût de 4 ou moins'],
  ['mid',  '5 à 8', 'Coût de 5 à 8'],
  ['high', '≥ 9', 'Coût de 9 ou plus'],
];

function _sortsOrderComparator(order, pmDelta = 0) {
  const valRank = { pending: 0, no: 1, ok: 2 };
  return (a, b) => {
    const sa = a?.s || {};
    const sb = b?.s || {};
    if (order === 'pm') {
      const d = _effectiveSortPm(sa, pmDelta) - _effectiveSortPm(sb, pmDelta);
      if (d) return d;
    } else if (order === 'nom') {
      const d = String(sa.nom || '').localeCompare(String(sb.nom || ''), 'fr', { sensitivity: 'base' });
      if (d) return d;
    } else if (order === 'validation') {
      const d = (valRank[_sortValidationState(sa)] ?? 9) - (valRank[_sortValidationState(sb)] ?? 9);
      if (d) return d;
    } else if (order === 'recipe') {
      const d = _spellRecipeKey(sa).localeCompare(_spellRecipeKey(sb), 'fr', { sensitivity: 'base' });
      if (d) return d;
    }
    return (a?.globalIdx || 0) - (b?.globalIdx || 0);
  };
}

// ── Préparer / retirer un sort du Deck ──────────────────────────────────────
// Deck plein : on passe en mode « Remplacer quel sort ? » (vue Préparés) au lieu
// de refuser ; toggleSort (forms.js) garde les contrôles de validation/capacité.
async function _sortsToggleDeck(i) {
  const c = _getCurrentSpellChar(); if (!c) return;
  const s = (c.deck_sorts || [])[i]; if (!s) return;
  if (isAlwaysPreparedSpell(s)) {
    showNotif('Ce sort est toujours prêt et ne consomme aucun emplacement.', 'info');
    return;
  }
  if (!s.actif && _spellIncomplete(s, c)) {
    showNotif('Composition incomplète (⚠) : complète ce sort avant de le préparer.', 'error');
    return;
  }
  const validated = STATE.isAdmin || _isNpcSpellHost(c) || _sortValidationState(s) === 'ok';
  const deckMax = calcDeckMax(c);
  if (!s.actif && validated && !deckHasRoomFor(s, c.deck_sorts, deckMax)) {
    _sortsReplaceIdx = i;
    _sortsView = 'deck';
    _sortsPersistUi();
    _sortsRerender();
    showNotif('Deck plein : choisis le sort à remplacer.', 'info');
    return;
  }
  // Import dynamique : évite un cycle statique spells → forms (→ pages → characters).
  const { toggleSort } = await import('./forms.js');
  toggleSort(i);
}

function _sortsCancelReplace() { _sortsReplaceIdx = null; _sortsRerender(); }

// Échange en UNE écriture : le sort du socket sort du Deck, le sort choisi y entre.
async function _sortsReplaceWith(outIdx) {
  const c = _getCurrentSpellChar();
  const inIdx = _sortsReplaceIdx;
  _sortsReplaceIdx = null;
  if (!c || inIdx == null) { _sortsRerender(); return; }
  const sorts = [...(c.deck_sorts || [])];
  const sIn = sorts[inIdx], sOut = sorts[outIdx];
  if (!sIn || !sOut || !sOut.actif || sIn.actif) { _sortsRerender(); return; }
  sorts[outIdx] = { ...sOut, actif: false };
  sorts[inIdx]  = { ...sIn,  actif: true };
  ensureSpellIds(sorts);
  if (await trySave(spellHostCollection(c), c.id, { deck_sorts: sorts })) {
    c.deck_sorts = sorts;
    if (STATE.activeChar?.id === c.id) STATE.activeChar = c;
    if (charSession.getCurrentChar()?.id === c.id)
      charSession.set(c, charSession.getCanEditChar(), charSession.getCurrentCharTab());
    showNotif(`⚡ ${_esc(sIn.nom || 'Sort')} remplace ${_esc(sOut.nom || 'ce sort')} dans le Deck`, 'success');
  }
  _renderSpellsTab(c);
}

// ── Drag & drop des CARTES de sorts (Sortable.js), y compris ENTRE catégories ──
// Chaque grille de catégorie est une zone Sortable du même groupe → on peut
// déplacer un sort dans une autre catégorie. À la dépose, on reconstruit l'ordre
// global + la catégorie de chaque sort depuis le DOM, puis on persiste et on
// re-render (pour rafraîchir les data-sort-idx, sinon une 2ᵉ dépose serait fausse).
let _sortCardSortables = [];
export function bindSortCardsDnd(c, canEdit) {
  _sortCardSortables.forEach(s => { try { s.destroy(); } catch { /* déjà détruit */ } });
  _sortCardSortables = [];
  if (!canEdit || _sortsHasActiveOrderFilter()) return;
  document.querySelectorAll('.cs-grim-rows').forEach(grid => {
    _sortCardSortables.push(makeSortable(grid, {
      prefix: 'cs',
      group: 'cs-spell-cards',
      draggable: '.cs-grim-row',
      handle: '.cs-grim-drag',
      animation: 90,
      delay: 0,
      fallbackTolerance: 3,
      // Le clone reste dans .cs-v3 pour garder le style de la carte.
      fallbackOnBody: false,
      onEnd: async () => {
        const wrap = document.getElementById('cs-sort-cats-wrap');
        if (!wrap) return;
        const old = c.deck_sorts || [];
        const cats = c.sort_cats || [];
        const next = [];
        let changed = false;
        const gridByCat = new Map(
          [...wrap.querySelectorAll('.cs-grim-rows')].map(g => [g.dataset.cat || '__none', g])
        );
        const oldCatId = (spell) => (spell?.catId && cats.some(ct => ct.id === spell.catId)) ? spell.catId : '';

        // Une catégorie repliée n'a pas de grille dans le DOM : on conserve alors
        // ses sorts dans leur ordre actuel. Les catégories ouvertes reprennent
        // l'ordre visible après la dépose, y compris les transferts entre elles.
        [...cats.map(cat => cat.id), ''].forEach(catId => {
          const grid = gridByCat.get(catId || '__none');
          if (!grid) {
            next.push(...old.filter(spell => oldCatId(spell) === catId));
            return;
          }
          grid.querySelectorAll('.cs-grim-row').forEach(card => {
            const spell = old[Number(card.dataset.sortIdx)];
            if (!spell) return;
            if (oldCatId(spell) !== catId) {
              next.push({ ...spell, catId });
              changed = true;
            } else {
              next.push(spell);
            }
          });
        });
        // Sécurité : on ne persiste que si chaque sort est retrouvé exactement une fois.
        if (next.length !== old.length) { _renderSpellsTab(c); return; }
        // Ordre inchangé ET aucune recatégorisation → rien à faire.
        if (!changed && next.every((s, k) => s === old[k])) return;
        ensureSpellIds(next);
        const prevOrder = [...old];
        c.deck_sorts = next;
        if (STATE.activeChar?.id === c.id) STATE.activeChar = c;
        if (charSession.getCurrentChar()?.id === c.id)
          charSession.set(c, charSession.getCanEditChar(), charSession.getCurrentCharTab());
        if (await trySave(spellHostCollection(c), c.id, { deck_sorts: next })) {
          showNotif('Ordre des sorts mis à jour', 'info', {
            duration: 5000,
            action: {
              label: '↺ Annuler',
              onClick: async () => {
                c.deck_sorts = prevOrder;
                if (STATE.activeChar?.id === c.id) STATE.activeChar = c;
                if (charSession.getCurrentChar()?.id === c.id)
                  charSession.set(c, charSession.getCanEditChar(), charSession.getCurrentCharTab());
                if (await trySave(spellHostCollection(c), c.id, { deck_sorts: prevOrder })) _renderSpellsTab(c);
              },
            },
          });
        }
        _renderSpellsTab(c);
      },
    }));
  });
}

// ══════════════════════════════════════════════════════════════════════════════
// ONGLET SORTS — une liste par catégorie + une fiche
// Vues et recherche permanentes. Filtres, catégories et outils de gestion
// sont des panneaux distincts. Chaque ligne dit ce que fait le sort ; la
// fiche (à droite, panneau du bas sur écran étroit) se modifie sur place pour les
// champs libres (nom, description, catégorie) et ouvre la forge pour le reste.
// ══════════════════════════════════════════════════════════════════════════════
export function renderCharDeck(c, canEdit) {
  _ensureSpellRenderCaches();
  _sortsLoadUiFor(c.id);   // état UI par personnage (vue/pliage) + reset des filtres transitoires
  _sortsLastCanEdit = !!canEdit;
  // Vue dans l'URL (#characters/<id>/sorts/<vue>) : lien partageable et rechargeable.
  // Anciennes vues « grimoire » / « prepare » reprises en « all » / « deck ».
  if (!_spellRerenderOverride) {
    const [routeCharId, routeTab, routeView] = getRouteSub('characters').split('/');
    if (routeCharId === c.id && routeTab === 'sorts') {
      const view = { grimoire: 'all', prepare: 'deck' }[routeView] || routeView;
      if (['all', 'deck', 'todo'].includes(view)) _sortsView = view;
      else setRouteSub('characters', `${c.id}/sorts/${_sortsView}`, { replace: true });
    }
  }
  const allSorts = c.deck_sorts || [];
  const cats     = c.sort_cats  || [];
  const pmDelta  = getArmorSetData(c).modifiers?.spellPmDelta || 0;
  const npcSpellHost = _isNpcSpellHost(c);
  if (npcSpellHost && _sortsView === 'todo') _sortsView = 'all';

  // Arrivée depuis la file de validation MJ : ouvre la fiche du sort demandé.
  const focus = STATE.pendingSpellFocus;
  if (focus?.charId === c.id) {
    STATE.pendingSpellFocus = null;
    const fi = allSorts.findIndex((s, i) => (focus.spellId ? s?.id === focus.spellId : i === focus.idx));
    if (fi >= 0) { _sortsSelKey = _spellCompareKey(allSorts[fi], fi); _sortsView = 'all'; _sortsSheetOpen = true; }
  }

  const search  = _norm(_sortsSearch || '');
  const view    = _sortsView;
  const typeFlt = _sortsTypeFilter || '';
  const runeFlt = _sortsRuneFilter || '';
  const noyFlt  = _sortsNoyauFilter || '';
  const pmFlt   = _sortsPmFilter || '';
  const order = ['manual', 'pm', 'nom', 'validation', 'recipe'].includes(_sortsOrder) ? _sortsOrder : 'manual';
  const hasOrderFilter = _sortsHasActiveOrderFilter();
  if (search || _sortsCategory || _sortsActionFilter || typeFlt || pmFlt || runeFlt || noyFlt) _searchFold ??= {};
  else _searchFold = null;
  const collapsed = _searchFold ?? _sortsCatCollapsed;
  const DEFAULT_CAT = { id: '__none', nom: 'Sans catégorie', couleur: '#4f8cff' };
  const allCats = cats.length ? [...cats, DEFAULT_CAT] : [DEFAULT_CAT];

  const deckUsage = getDeckUsage(allSorts);
  const deckMax   = calcDeckMax(c);
  const todoCount = npcSpellHost ? 0 : allSorts.filter(s => _sortValidationState(s) !== 'ok').length;

  const matchSpell = (s) => {
    if (_sortsActionFilter && spellActivation(s).action !== _sortsActionFilter) return false;
    if (view === 'deck' && !s.actif) return false;
    if (view === 'todo' && _sortValidationState(s) === 'ok') return false;
    if (search) {
      const catName = cats.find(ct => ct.id === s.catId)?.nom || '';
      const hay = _norm([
        s.nom || '', s.effet || '', s.noyau || '', s.mjNotes || '', catName,
        ...noyauTypesFor(s).map(t => t.label || t.nom || ''),
        ...(recipeRunes(s)),
      ].join(' '));
      if (!hay.includes(search)) return false;
    }
    if (pmFlt && _sortPmBucket(_effectiveSortPm(s, pmDelta)) !== pmFlt) return false;
    // Facettes COMBINABLES : type ET rune ET élément (chacune indépendante)
    if (typeFlt) {
      const types = _getSortTypes(s);
      if (typeFlt === 'offensif'   && !types.includes('offensif')) return false;
      if (typeFlt === 'defensif'   && !types.includes('defensif')) return false;
      if (typeFlt === 'utilitaire' && !(types.includes('utilitaire') && !types.includes('offensif') && !types.includes('defensif'))) return false;
    }
    if (runeFlt && !_displayRunes(recipeRunes(s)).includes(runeFlt)) return false;
    if (noyFlt && !noyauTypesFor(s).some(t => _noyauFilterKey(t) === noyFlt)) return false;
    return true;
  };

  // Regroupement par catégorie dans l'ordre d'affichage (= navigation ‹ › de la forge).
  if (_sortsCategory && !allCats.some(cat => cat.id === _sortsCategory)) _sortsCategory = '';
  const sortsByCat = Object.create(null);
  allCats.forEach(cat => { sortsByCat[cat.id] = []; });
  allSorts.forEach((s, globalIdx) => {
    const catId = s.catId && cats.find(cat => cat.id === s.catId) ? s.catId : '__none';
    if ((!_sortsCategory || catId === _sortsCategory) && matchSpell(s)) sortsByCat[catId].push({ s, globalIdx });
  });
  const navOrder = [];
  allCats.forEach(cat => {
    if (order !== 'manual') sortsByCat[cat.id].sort(_sortsOrderComparator(order, pmDelta));
    sortsByCat[cat.id].forEach(e => navOrder.push(e.globalIdx));
  });
  _sortsVisibleIndices = [...navOrder].sort((a, b) => a - b);
  _sortsNavOrder = navOrder;
  _sortsNavCharId = c.id;

  // Sort de la fiche : la sélection si elle existe encore, sinon le 1er affiché.
  let selIdx = allSorts.findIndex((s, i) => _spellCompareKey(s, i) === _sortsSelKey);
  if (!navOrder.includes(selIdx)) selIdx = navOrder[0] ?? -1;
  _sortsSelKey = selIdx >= 0 ? _spellCompareKey(allSorts[selIdx], selIdx) : '';

  const filtersActive = !!(typeFlt || runeFlt || noyFlt || pmFlt || _sortsActionFilter || _sortsCategory || order !== 'manual');
  const swapIn = _sortsReplaceIdx != null ? allSorts[_sortsReplaceIdx] : null;
  let html = `<div class="cs-section cs-grim ${_sortsSheetOpen && selIdx >= 0 ? 'is-sheet-open' : ''}">
    ${_renderSortsBar(allSorts, deckUsage, deckMax, todoCount, canEdit, npcSpellHost, cats)}
    ${_sortsMenuOpen ? _renderSortsMenu(allSorts, cats, pmDelta, order) : ''}
    ${_sortsToolsOpen ? _renderSortTools(c, canEdit) : ''}
    ${canEdit && _sortsCatPanelOpen ? _renderCatManager(cats,allSorts) : ''}
    ${filtersActive ? _renderSortsActiveFilters(allSorts, order, cats) : ''}
    ${swapIn ? `<div class="cs-grim-notice is-swap" role="status">
      <span>Deck plein : choisis le sort à remplacer par <b>${_esc(swapIn.nom || 'ce sort')}</b>.</span>
      <button type="button" class="cs-grim-btn" data-action="_sortsCancelReplace">Annuler</button>
    </div>` : ''}
    ${view === 'deck' && allSorts.length ? _renderSortsDeckStrip(c, allSorts, deckMax, pmDelta) : ''}
    ${view === 'todo' ? _renderSortsTodoNotice(todoCount) : ''}`;

  if (!allSorts.length) {
    html += `<div class="cs-grim-empty is-first">
      ${_libIcon('sparkles')}
      <b>Aucun sort pour l'instant</b>
      <span>Un sort part d'un élément, gagne des runes d'effet, calcule son coût, puis passe en validation MJ avant d'entrer dans le Deck.</span>
      ${canEdit ? `<button type="button" class="cs-grim-btn is-primary" data-action="addSort">＋ Créer un premier sort</button>` : ''}
    </div></div>`;
    return html;
  }

  const listHtml = allCats.map(cat => {
    const entries = sortsByCat[cat.id] || [];
    const isDefault = cat.id === '__none';
    // Zone de dépôt d'une catégorie vide (pas « Sans catégorie » : la fiche le permet).
    const showEmptyDrop = canEdit && !hasOrderFilter && cats.length > 0 && !isDefault;
    if (!entries.length && !showEmptyDrop) return '';
    const isCollapsed = !!collapsed[cat.id];
    const prepared = entries.filter(e => e.s.actif).length;
    const head = cats.length ? `<div class="cs-grim-cat-head">
        ${(!isDefault && canEdit && !hasOrderFilter) ? `<span class="cs-sort-cat-drag cs-grim-cat-drag" title="Glisser pour réordonner la catégorie" aria-hidden="true">⠿</span>` : ''}
        <button type="button" class="cs-grim-cat-toggle" data-action="_sortsToggleCat" data-id="${cat.id}" aria-expanded="${!isCollapsed}">
          <span class="cs-grim-cat-dot" style="--c:${cat.couleur}" aria-hidden="true"></span>
          <span class="cs-grim-cat-name">${_esc(cat.nom)}</span>
          <span class="cs-grim-cat-count">${plural(entries.length, 'sort')}${prepared ? ` · ${plural(prepared, 'préparé')}` : ''}</span>
          <span class="cs-grim-cat-chev" aria-hidden="true">${isCollapsed ? '▸' : '▾'}</span>
        </button>
      </div>` : '';
    const rows = isCollapsed ? '' : `<div class="cs-grim-rows" data-cat="${cat.id}">
        ${entries.map(({ s, globalIdx }) => _renderSpellRow(s, globalIdx, c, canEdit, {
          pmDelta, deckMax, selected: globalIdx === selIdx, canDrag: canEdit && !hasOrderFilter,
        })).join('')}
        ${!entries.length ? `<div class="cs-grim-drop">Dépose un sort ici</div>` : ''}
      </div>`;
    return `<section class="cs-sort-cat-block cs-grim-cat ${isDefault ? 'is-default' : ''} ${isCollapsed ? 'is-collapsed' : ''}" data-cat-id="${cat.id}">${head}${rows}</section>`;
  }).join('');

  const emptyView = navOrder.length ? '' : `<div class="cs-grim-empty">
      <b>${view === 'deck' ? 'Aucun sort préparé' : view === 'todo' ? 'Rien en attente' : 'Aucun sort ne correspond'}</b>
      <span>${view === 'deck' ? 'Prépare tes sorts depuis « Tous » avec le bouton Préparer de chaque ligne.'
        : view === 'todo' ? 'Tous les sorts sont validés par le MJ.'
        : 'Essaie une autre recherche ou retire les filtres.'}</span>
      ${(search || filtersActive) ? `<button type="button" class="cs-grim-btn" data-action="_sortsResetFilters">Réinitialiser</button>` : ''}
    </div>`;

  html += `<div class="cs-grim-body">
    <div class="cs-grim-list" id="cs-sort-cats-wrap">
      ${emptyView}
      ${listHtml}
    </div>
    ${selIdx >= 0 ? _renderSpellSheet(allSorts[selIdx], selIdx, c, canEdit) : ''}
  </div>
  </div>`;
  return html;
}

const _libGlyphs = {
  filters:'M3 6h6m4 0h8M9 3v6M3 12h12m4 0h2m-6-3v6M3 18h3m4 0h11M6 15v6',
  folders:'M3 6h6l2 3h10v10H3zM3 6V4h7l2 2h8v3',
  collapse:'M5 4l7 6 7-6M5 20l7-6 7 6', close:'M6 6l12 12M6 18 18 6',
  trash:'M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6m5 4v7m4-7v7',
  plus:'M5 12h14M12 5v14', check:'M4 13l5 5L20 6',
};
const _libIcon = name => `<svg aria-hidden="true" class="lib-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7">${_libGlyphs[name] ? `<path d="${_libGlyphs[name]}"/>` : `<use href="./assets/img/icons.svg#icon-${name}"/>`}</svg>`;
const _activationLabels = { action:'Action', action_bonus:'Action bonus', reaction:'Réaction' };
function _renderSortsBar(allSorts, deckUsage, deckMax, todoCount, canEdit, npcSpellHost, cats) {
  const deckOver = Number.isFinite(deckMax) && deckUsage.used > deckMax;
  const deckCount = Number.isFinite(deckMax)
    ? `${deckUsage.used}/${deckMax}${deckUsage.free ? `<small class="cs-grim-seg-extra" title="${plural(deckUsage.free,'sort')} hors emplacements"> +${deckUsage.free}</small>` : ''}`
    : `${deckUsage.used + deckUsage.free}`;
  const seg = (v, label, count, cls = '') => `<button type="button" class="cs-grim-seg ${cls} ${_sortsView === v ? 'on' : ''}"
      data-action="_sortsSetView" data-view="${v}" aria-pressed="${_sortsView === v}">${label}<b>${count}</b></button>`;
  const n = [_sortsTypeFilter, _sortsRuneFilter, _sortsNoyauFilter, _sortsPmFilter,
    _sortsActionFilter, _sortsCategory, _sortsOrder !== 'manual'].filter(Boolean).length;
  return `<div class="cs-grim-bar">
    <div class="cs-grim-segs" role="group" aria-label="Afficher">
      ${seg('all','Tous',allSorts.length)}
      ${seg('deck','Préparés',deckCount,deckOver ? 'is-deck is-over' : 'is-deck')}
      ${npcSpellHost ? '' : seg('todo','À valider',todoCount,todoCount ? 'is-todo' : '')}
    </div>
    <div class="cs-grim-search">
      ${_libIcon('search')}
      <input type="text" id="cs-sorts-search" placeholder="Nom, rune, élément…" value="${_esc(_sortsSearch)}"
        aria-label="Rechercher un sort" autocomplete="off" data-input="_sortsSearchInput">
      <button type="button" class="cs-grim-search-x" data-action="_sortsSetSearch" data-val="" aria-label="Effacer la recherche">${_libIcon('close')}</button>
    </div>
    <button type="button" class="cs-grim-btn" data-action="_sortsToggleMenu" aria-expanded="${_sortsMenuOpen}">
      ${_libIcon('filters')}Filtres${n ? ` <b>${n}</b>` : ''}</button>
    ${canEdit && !npcSpellHost ? `<button type="button" class="cs-grim-btn" data-action="trainCharacter" title="Terrain privé, sans dépense réelle">${_libIcon('swords')}Entraînement</button>` : ''}
    ${canEdit ? `<button type="button" class="cs-grim-btn" data-action="openSortCatEditor" aria-expanded="${_sortsCatPanelOpen}">
      ${_libIcon('folders')}Catégories</button>
    <button type="button" class="cs-grim-btn is-primary" data-action="addSort">${_libIcon('plus')}Nouveau sort</button>` : ''}
  </div>
  <div class="cs-lib-secondary">
    <span class="cs-lib-count" role="status">${_libraryCount(allSorts.length)}</span>
    ${cats.length ? `<button type="button" data-action="_sortsToggleAllCats">${_libIcon('collapse')}${[...cats,{id:'__none'}].some(cat => !(_searchFold ?? _sortsCatCollapsed)[cat.id]) ? 'Tout replier' : 'Tout déplier'}</button>` : ''}
    ${canEdit ? `<button type="button" data-action="openInvocationLibrary">${_libIcon('paw')}Invocations</button>` : ''}
    ${canEdit || STATE.isAdmin ? `<button type="button" data-action="_sortsToggleTools" aria-expanded="${_sortsToolsOpen}">${_libIcon('cog')}Gestion</button>` : ''}
  </div>`;
}

function _libraryCount(total) {
  const n = _sortsVisibleIndices.length;
  return n === total ? plural(total,'sort') : `${n} sur ${plural(total,'sort')}`;
}

function _renderSortTools(c, canEdit) {
  const runeLimit = Number.isFinite(parseInt(c.maxRunes)) ? parseInt(c.maxRunes) : 1;
  return `<div class="cs-lib-tools" role="region" aria-label="Gestion des sorts">
    ${canEdit ? `<div>
      <b>Sorts affichés</b>
      <button type="button" class="cs-grim-btn" data-action="_sortsPrepareVisible">Préparer</button>
      <button type="button" class="cs-grim-btn" data-action="_sortsUnprepareVisible">Retirer du deck</button>
      ${STATE.isAdmin ? `<button type="button" class="cs-grim-btn" data-action="_sortsValidateVisible">Tout valider</button>` : ''}
    </div>` : ''}
    ${STATE.isAdmin ? `<div><b>MJ</b>
      <button type="button" class="cs-grim-btn" data-action="_sortsOpenReview">File de validation</button>
      <span class="cs-grim-runelimit" title="Nombre de runes d’effet autorisées par sort">Runes d’effet
        <button type="button" class="cs-grim-btn is-icon" data-action="_sortsAdjRuneLimit" data-delta="-1" aria-label="Une rune de moins"${runeLimit <= 0 ? ' disabled' : ''}>−</button>
        <b>${runeLimit}</b>
        <button type="button" class="cs-grim-btn is-icon" data-action="_sortsAdjRuneLimit" data-delta="1" aria-label="Une rune de plus"${runeLimit >= 20 ? ' disabled' : ''}>+</button>
      </span>
    </div>` : ''}
  </div>`;
}

function _renderSortsMenu(allSorts, cats, pmDelta, order) {
  // Facettes proposées = seulement celles réellement utilisées par le perso.
  const usedTypes = new Set();
  const usedRunes = new Set();
  const usedNoyaux = new Map();
  const usedPmBuckets = new Set();
  allSorts.forEach(s => {
    usedPmBuckets.add(_sortPmBucket(_effectiveSortPm(s, pmDelta)));
    const t = _getSortTypes(s);
    if (t.includes('offensif')) usedTypes.add('offensif');
    if (t.includes('defensif')) usedTypes.add('defensif');
    if (t.includes('utilitaire') && !t.includes('offensif') && !t.includes('defensif')) usedTypes.add('utilitaire');
    _displayRunes(recipeRunes(s)).forEach(r => usedRunes.add(r));
    noyauTypesFor(s).forEach(nt => {
      const k = _noyauFilterKey(nt);
      if (k && !usedNoyaux.has(k)) usedNoyaux.set(k, nt);
    });
  });
  const TYPE_LBL = { offensif:'Offensif', defensif:'Soutien', utilitaire:'Utilitaire' };
  const chip = (on, attrs, label, title = '') =>
    `<button type="button" class="cs-grim-chipbtn ${on ? 'on' : ''}" aria-pressed="${!!on}" ${attrs}${title ? ` title="${_esc(title)}"` : ''}>${label}</button>`;
  const noyaux = [...usedNoyaux.entries()]
    .sort((a, b) => String(a[1].label || '').localeCompare(String(b[1].label || ''), 'fr', { sensitivity: 'base' }));
  const sec = (title, body) => body ? `<div class="cs-grim-menu-sec"><span class="cs-grim-h">${title}</span><div class="cs-grim-menu-row">${body}</div></div>` : '';
  const actions = new Set(allSorts.map(s => spellActivation(s).action));
  const sources = [...cats];
  if (cats.length && allSorts.some(s => !cats.some(ct => ct.id === s.catId))) sources.push({ id:'__none', nom:'Sans catégorie' });
  return `<div class="cs-grim-menu" role="region" aria-label="Filtrer et trier">
    ${actions.size > 1 ? sec('Activation', Object.entries(_activationLabels).filter(([v]) => actions.has(v))
      .map(([v,l]) => chip(_sortsActionFilter === v, `data-action="_sortsSetAction" data-activation="${v}"`, l)).join('')) : ''}
    ${sec('Catégorie', sources.map(cat => chip(_sortsCategory === cat.id, `data-action="_sortsFilterCategory" data-cat="${_esc(cat.id)}"`, _esc(cat.nom))).join(''))}
    ${sec('Trier', [['manual', 'Mon ordre'], ['nom', 'Nom'], ['pm', 'Coût'], ['validation', 'Statut MJ'], ['recipe', 'Composition']]
      .map(([v, l]) => chip(order === v, `data-action="_sortsSetOrder" data-order="${v}"`, l)).join(''))}
    ${sec('Type', ['offensif', 'defensif', 'utilitaire'].filter(t => usedTypes.has(t))
      .map(t => chip(_sortsTypeFilter === t, `data-action="_sortsSetType" data-type="${t}"`, TYPE_LBL[t])).join(''))}
    ${usedPmBuckets.size > 1 ? sec('Coût', _PM_BUCKETS.filter(([k]) => usedPmBuckets.has(k))
      .map(([k, lbl, tip]) => chip(_sortsPmFilter === k, `data-action="_sortsSetPm" data-pm="${k}"`, lbl, tip)).join('')) : ''}
    ${sec('Runes', RUNE_META.filter(rm => usedRunes.has(rm.nom))
      .map(rm => chip(_sortsRuneFilter === rm.nom, `data-action="_sortsSetRune" data-rune="${_esc(rm.nom)}" style="--c:${rm.color}"`, `${rm.icon} ${_esc(rm.nom)}`)).join(''))}
    ${sec('Éléments', noyaux
      .map(([key, nt]) => chip(_sortsNoyauFilter === key, `data-action="_sortsSetNoyau" data-noyau="${_esc(key)}" style="--c:${nt.color || '#8aa'}"`, `${nt.icon || '✦'} ${_esc(nt.label || nt.nom || '')}`)).join(''))}
  </div>`;
}

function _renderSortsActiveFilters(allSorts, order, cats) {
  const parts = [];
  const remove = (action, label) => parts.push(`<button type="button" class="lib-filter" data-action="${action}" aria-label="Retirer le filtre ${_esc(label)}">${_esc(label)} ${_libIcon('close')}</button>`);
  if (_sortsCategory) remove('_sortsFilterCategory', cats.find(ct => ct.id === _sortsCategory)?.nom || 'Sans catégorie');
  if (_sortsActionFilter) remove('_sortsSetAction', _activationLabels[_sortsActionFilter]);
  if (_sortsTypeFilter) remove('_sortsSetType', { offensif:'Offensif', defensif:'Soutien', utilitaire:'Utilitaire' }[_sortsTypeFilter]);
  if (_sortsRuneFilter) remove('_sortsSetRune', `Rune ${_sortsRuneFilter}`);
  if (_sortsNoyauFilter) {
    const nt = allSorts.flatMap(s => noyauTypesFor(s)).find(t => _noyauFilterKey(t) === _sortsNoyauFilter);
    remove('_sortsSetNoyau',nt?.label || nt?.nom || 'Élément');
  }
  if (_sortsPmFilter) remove('_sortsSetPm','Coût ' + (_PM_BUCKETS.find(([k]) => k === _sortsPmFilter)?.[1] || ''));
  if (order !== 'manual') remove('_sortsSetOrder',`Tri : ${{ pm:'coût', nom:'nom', recipe:'composition', validation:'statut MJ' }[order] || order}`);
  return `<div class="cs-grim-active">
    ${parts.join('')}
    <button type="button" class="cs-grim-link" data-action="_sortsResetFilters">Tout effacer</button>
  </div>`;
}

// Vue « Préparés » : emplacements du Deck (capacité INT) + coût total + réserve.
function _renderSortsDeckStrip(c, allSorts, deckMax, pmDelta) {
  const prepared = allSorts.map((s, i) => ({ s, i })).filter(e => e.s.actif);
  const normal = prepared.filter(e => !isAlwaysPreparedSpell(e.s));
  const always = prepared.filter(e => isAlwaysPreparedSpell(e.s));
  const slotCount = Number.isFinite(deckMax) ? Math.max(deckMax, normal.length) : normal.length;
  const slots = Array.from({ length: slotCount }, (_, k) => {
    const e = normal[k];
    if (!e) return `<span class="cs-grim-slot is-empty" title="Emplacement libre"></span>`;
    return `<button type="button" class="cs-grim-slot ${k >= deckMax ? 'is-over' : ''}${_icoMulti(e.s.icon)}" data-action="_sortsSelect" data-idx="${e.i}" title="${_esc(e.s.nom || 'Sort')}" aria-label="Fiche de ${_esc(e.s.nom || 'ce sort')}">${spellEmblem(e.s, spellActivation(e.s).action)}</button>`;
  }).join('');
  const alwaysSlots = always.map(e => `<button type="button" class="cs-grim-slot is-always${_icoMulti(e.s.icon)}" data-action="_sortsSelect" data-idx="${e.i}" title="${_esc(e.s.nom || 'Sort')} · toujours prêt" aria-label="Fiche de ${_esc(e.s.nom || 'ce sort')}">${spellEmblem(e.s, spellActivation(e.s).action)}</button>`).join('');
  // Σ ne totalise que les sorts payés en PM : ils partagent la même réserve.
  const pmSum = prepared.reduce((a, { s }) => a + (spellCostRes(s).id === 'pm' ? _effectiveSortPm(s, pmDelta) : 0), 0);
  const pmMax = calcPMMax(c);
  const pmCur = Number.isFinite(parseInt(c.pmActuel)) ? parseInt(c.pmActuel) : pmMax;
  const over = Number.isFinite(deckMax) && normal.length > deckMax;
  return `<div class="cs-grim-deck ${over ? 'is-over' : ''}">
    <div class="cs-grim-slots">${slots}${alwaysSlots}</div>
    <div class="cs-grim-deck-txt">
      <b>${normal.length}${Number.isFinite(deckMax) ? ` / ${deckMax}` : ''} emplacement${normal.length > 1 ? 's' : ''} utilisé${normal.length > 1 ? 's' : ''}${always.length ? ` · ${always.length} toujours prêt${always.length > 1 ? 's' : ''}` : ''}${over ? ' · capacité dépassée' : ''}</b>
      <span>${pmSum ? `${pmSum} PM pour tout lancer une fois · ` : ''}réserve ${pmCur} / ${pmMax} PM${pmDelta ? ` · set d'armure ${pmDelta > 0 ? '+' : '−'}${Math.abs(pmDelta)} PM par sort` : ''}</span>
    </div>
  </div>`;
}

function _renderSortsTodoNotice(todoCount) {
  if (STATE.isAdmin) {
    return `<div class="cs-grim-notice">
      <span>${todoCount ? `${plural(todoCount, 'sort')} à trancher pour ce personnage : ouvre sa fiche pour valider ou refuser.` : 'Aucun sort en attente pour ce personnage.'}</span>
      <button type="button" class="cs-grim-btn" data-action="_sortsOpenReview">File de validation (tous les persos)</button>
    </div>`;
  }
  return `<div class="cs-grim-notice"><span>Ces sorts attendent le MJ ou doivent être corrigés. Ils ne peuvent pas être préparés avant d'être validés.</span></div>`;
}

// ── Handlers UI (search / filtres / pliage) ─────────────────────────
function _sortsRerender() {
  _renderSpellsTab();
}
function _sortsSetSearch(value, opts = {}) {
  _sortsSearch = value || '';
  _searchFold = null;
  if (_sortsSearchTimer) clearTimeout(_sortsSearchTimer);
  const input = document.getElementById('cs-sorts-search');
  const charId = _sortsUiCharId;
  const refresh = () => {
    _sortsSearchTimer = null;
    if (!input?.isConnected || _sortsUiCharId !== charId) return;
    const active = document.activeElement === input;
    const start = input.selectionStart, end = input.selectionEnd;
    _sortsRerender();
    if (active || opts.immediate) {
      const field = document.getElementById('cs-sorts-search');
      field?.focus({ preventScroll:true });
      if (field && field !== input && active) field.setSelectionRange(start, end);
    }
  };
  if (opts.immediate) {
    if (input) input.value = _sortsSearch;
    refresh();
  } else _sortsSearchTimer = setTimeout(refresh,120);
}
function _sortsSetView(v) {
  const view = ['all', 'deck', 'todo'].includes(v) ? v : 'all';
  if (view === _sortsView) return;
  _sortsView = view;
  if (view !== 'deck') _sortsReplaceIdx = null;
  _sortsPersistUi();
  const c = _getCurrentSpellChar();
  if (!_spellRerenderOverride && c?.id) setRouteSub('characters', `${c.id}/sorts/${view}`);
  _sortsRerender();
}

// ── Fiche du sort ────────────────────────────────────────────────────────────
// Sélection : mise à jour CIBLÉE (fiche + surbrillance de la ligne), sans
// re-rendre la liste → ni saut de défilement ni perte de focus.
function _sortsSelect(i, { open = true } = {}) {
  const c = _getCurrentSpellChar();
  const s = (c?.deck_sorts || [])[i]; if (!s) return;
  _sortsSelKey = _spellCompareKey(s, i);
  if (open) _sortsSheetOpen = true;
  const root = document.querySelector('.cs-grim');
  const sheet = root?.querySelector('.cs-grim-sheet');
  if (!root) { _sortsRerender(); return; }
  const html = _renderSpellSheet(s, i, c, _sortsLastCanEdit);
  if (sheet) sheet.outerHTML = html;
  else root.querySelector('.cs-grim-body')?.insertAdjacentHTML('beforeend', html);
  if (open) {
    root.classList.add('is-sheet-open');
    const close = root.querySelector('.cs-grim-sheet-x');
    if (close?.offsetWidth) close.focus({ preventScroll:true });
  }
  root.querySelectorAll('.cs-grim-row.is-sel').forEach(row => {
    row.classList.remove('is-sel');
    row.querySelector('.cs-grim-pick')?.setAttribute('aria-pressed', 'false');
  });
  const row = root.querySelector(`.cs-grim-row[data-sort-idx="${i}"]`);
  row?.classList.add('is-sel');
  row?.querySelector('.cs-grim-pick')?.setAttribute('aria-pressed', 'true');
}

// ✏️ d'une ligne : la forge sans passer par la fiche. La ligne devient la
// sélection (fiche à jour à la fermeture) sans ouvrir le panneau du bas.
function _sortsEditRow(i) {
  _sortsSelect(i, { open: false });
  editSort(i);
}

// Écran étroit : la fiche est un panneau du bas, refermable.
function _sortsCloseSheet() {
  _sortsSheetOpen = false;
  const root = document.querySelector('.cs-grim');
  root?.classList.remove('is-sheet-open');
  root?.querySelector('.cs-grim-row.is-sel .cs-grim-pick')?.focus({ preventScroll:true });
}

// Champs LIBRES de la fiche (nom, description) : une écriture au change/blur,
// jamais à la frappe, et jamais de revalidation (spell-validation.js).
async function _sortsInlineEdit(el) {
  const c = _getCurrentSpellChar(); if (!c) return;
  const idx = Number(el.dataset.idx);
  const field = el.dataset.field;
  if (!['nom', 'effet'].includes(field)) return;
  const sorts = c.deck_sorts || [];
  const s = sorts[idx]; if (!s) return;
  const value = String(el.value || '').trim();
  if (field === 'nom' && !value) {
    el.value = s.nom || '';
    showNotif('Un sort doit garder un nom.', 'warning');
    return;
  }
  if ((s[field] || '') === value) return;
  const next = [...sorts];
  next[idx] = { ...s, [field]: value };
  ensureSpellIds(next);
  if (!(await trySave(spellHostCollection(c), c.id, { deck_sorts: next }))) {
    el.value = s[field] || '';
    return;
  }
  c.deck_sorts = next;
  if (STATE.activeChar?.id === c.id) STATE.activeChar = c;
  if (charSession.getCurrentChar()?.id === c.id)
    charSession.set(c, charSession.getCanEditChar(), charSession.getCurrentCharTab());
  if (field === 'nom') {
    const tx = document.querySelector(`.cs-grim-row[data-sort-idx="${idx}"] .cs-grim-name-tx`);
    if (tx) tx.textContent = value;
    const title = el.closest('.cs-grim-sheet');
    const mirror = title?.querySelector('.sheet-spell-name');
    if (mirror) mirror.textContent = value;
    title?.setAttribute('aria-label', 'Fiche du sort ' + value);
  }
  showNotif(field === 'nom' ? 'Nom enregistré.' : 'Description enregistrée.', 'success');
}

// MJ, depuis la fiche : valider / refuser (avec note facultative) / remettre en attente.
async function _sortsSheetDecide(idx, val) {
  if (!STATE.isAdmin) return;
  const c = _getCurrentSpellChar();
  const s = (c?.deck_sorts || [])[idx]; if (!s) return;
  let note;
  if (val === 'no') {
    note = await promptModal('Note pour le joueur (facultatif) : ce qu’il doit corriger.', {
      title: `Refuser « ${s.nom || 'ce sort'} »`, default: s.mjNotes || '', confirmLabel: 'Refuser', multiline: true, danger: true,
    });
    if (note === null) return;
  }
  const { setSortValidation } = await import('./forms.js');
  await setSortValidation(idx, val, note);
}

// File de validation de toute l'aventure (MJ) — module chargé à la demande.
async function _sortsOpenReview() {
  if (!STATE.isAdmin) return;
  const { openSpellReview } = await import('./spell-review.js');
  openSpellReview();
}
// Facettes combinables : re-cliquer une facette active la désactive.
function _sortsSetType(t) {
  const v = ['offensif', 'defensif', 'utilitaire'].includes(t) ? t : '';
  _sortsTypeFilter = (v && v !== _sortsTypeFilter) ? v : '';
  _sortsRerender();
}
function _sortsSetRune(r) {
  _sortsRuneFilter = (r && r !== _sortsRuneFilter) ? r : '';
  _sortsRerender();
}
function _sortsSetNoyau(k) {
  _sortsNoyauFilter = (k && k !== _sortsNoyauFilter) ? k : '';
  _sortsRerender();
}
function _sortsClearFacets() {
  _sortsTypeFilter = ''; _sortsRuneFilter = ''; _sortsNoyauFilter = '';
  _sortsRerender();
}
function _sortsSetPm(v) {
  _sortsPmFilter = ['low', 'mid', 'high'].includes(v) && _sortsPmFilter !== v ? v : '';
  _sortsRerender();
}
function _sortsSetOrder(v) {
  _sortsOrder = ['manual', 'pm', 'nom', 'validation', 'recipe'].includes(v) ? v : 'manual';
  _sortsRerender();
}
// MJ : règle le nombre de runes d'effet débloquées (characters.maxRunes) directement
// depuis l'onglet Sorts, sans ouvrir l'éditeur de sort.
async function _sortsAdjRuneLimit(delta) {
  if (!STATE.isAdmin) return;
  const c = _getCurrentSpellChar() || STATE.activeChar; if (!c) return;
  const cur  = parseInt(c.maxRunes);
  const base = Number.isFinite(cur) ? cur : 1;
  const next = Math.max(0, Math.min(20, base + (parseInt(delta) || 0)));
  if (next === base) return;
  c.maxRunes = next;
  if (STATE.activeChar?.id === c.id) STATE.activeChar = c;
  if (charSession.getCurrentChar()?.id === c.id)
    charSession.set(c, charSession.getCanEditChar(), charSession.getCurrentCharTab());
  if (await trySave(spellHostCollection(c), c.id, { maxRunes: next })) {
    _renderSpellsTab(c);
    showNotif(`🔮 Runes d'effet : ${next} pour ${_esc(c.nom || 'ce perso')}`, 'success');
  }
}

async function _sortsSetCardCat(idx, catId) {
  const c = _getCurrentSpellChar() || STATE.activeChar; if (!c) return;
  const cats = c.sort_cats || [];
  const cleanCatId = cats.some(cat => cat.id === catId) ? catId : '';
  const sorts = [...(c.deck_sorts || [])];
  const s = sorts[idx]; if (!s) return;
  const prevCatId = s.catId || '';
  if (prevCatId === cleanCatId) return;
  sorts[idx] = { ...s, catId: cleanCatId };
  ensureSpellIds(sorts);
  c.deck_sorts = sorts;
  if (STATE.activeChar?.id === c.id) STATE.activeChar = c;
  if (charSession.getCurrentChar()?.id === c.id)
    charSession.set(c, charSession.getCanEditChar(), charSession.getCurrentCharTab());
  if (await trySave(spellHostCollection(c), c.id, { deck_sorts: sorts })) {
    _renderSpellsTab(c);
  } else {
    sorts[idx] = { ...sorts[idx], catId: prevCatId };
    c.deck_sorts = sorts;
    if (charSession.getCurrentChar()?.id === c.id)
      charSession.set(c, charSession.getCanEditChar(), charSession.getCurrentCharTab());
    _renderSpellsTab(c);
  }
}

function _sortsToggleCat(catId) {
  const collapsed = _searchFold ?? _sortsCatCollapsed;
  collapsed[catId] = !collapsed[catId];
  if (!_searchFold) _sortsPersistUi();
  _sortsRerender();
}
function _sortsToggleAllCats() {
  const c = _getCurrentSpellChar(); if (!c) return;
  const cats = c.sort_cats || [];
  const all = [...cats.map(cat => cat.id), '__none'];
  const cur = _searchFold ?? _sortsCatCollapsed;
  const anyOpen = all.some(id => !cur[id]);
  const next = {};
  all.forEach(id => { next[id] = anyOpen; });   // si au moins 1 ouvert → tout plier; sinon tout déplier
  if (_searchFold) _searchFold = next;
  else { _sortsCatCollapsed = next; _sortsPersistUi(); }
  _sortsRerender();
}
function _sortsResetFilters() {
  if (_sortsSearchTimer) clearTimeout(_sortsSearchTimer);
  _sortsSearchTimer = null;
  _sortsSearch = '';
  _sortsTypeFilter = '';
  _sortsRuneFilter = '';
  _sortsNoyauFilter = '';
  _sortsPmFilter = _sortsActionFilter = _sortsCategory = '';
  _sortsOrder = 'manual';
  _sortsRerender();
}

async function _sortsCommitBulk(c, sorts, message, type = 'success') {
  ensureSpellIds(sorts);
  if (!await trySave(spellHostCollection(c), c.id, { deck_sorts: sorts })) return false;
  c.deck_sorts = sorts;
  if (STATE.activeChar?.id === c.id) STATE.activeChar = c;
  if (charSession.getCurrentChar()?.id === c.id)
    charSession.set(c, charSession.getCanEditChar(), charSession.getCurrentCharTab());
  showNotif(message, type);
  _sortsRerender();
  return true;
}

async function _sortsPrepareVisible() {
  const c = _getCurrentSpellChar();
  if (!c || !charSession.getCanEditChar()) return;
  const sorts = (c.deck_sorts || []).map(s => ({ ...s }));
  const deckMax = calcDeckMax(c);
  const activeCount = getDeckUsage(sorts).used;
  const room = Number.isFinite(deckMax) ? Math.max(0, deckMax - activeCount) : Infinity;
  const candidates = _sortsVisibleIndices.filter(idx => {
    const s = sorts[idx];
    return s && !s.actif && (STATE.isAdmin || _sortValidationState(s) === 'ok') && !_spellIncomplete(s, c);
  });
  const always = candidates.filter(idx => isAlwaysPreparedSpell(sorts[idx]));
  const normal = candidates.filter(idx => !isAlwaysPreparedSpell(sorts[idx])).slice(0, room);
  const selected = [...always, ...normal];
  if (!selected.length) {
    showNotif(room <= 0 ? 'Le deck est plein.' : 'Aucun sort affiché ne peut être préparé.', 'info');
    return;
  }
  if (!await confirmModal(`Préparer <b>${selected.length}</b> sort${selected.length > 1 ? 's' : ''} affiché${selected.length > 1 ? 's' : ''} ?`, {
    title: 'Préparation groupée', confirmLabel: 'Préparer', icon: '⚡',
  })) return;
  selected.forEach(idx => { sorts[idx].actif = true; });
  const limited = candidates.length > selected.length;
  await _sortsCommitBulk(c, sorts, `${plural(selected.length, 'sort')} préparé${selected.length > 1 ? 's' : ''}${limited ? ' · capacité du deck atteinte' : ''}.`);
}

async function _sortsUnprepareVisible() {
  const c = _getCurrentSpellChar();
  if (!c || !charSession.getCanEditChar()) return;
  const selected = _sortsVisibleIndices.filter(idx => {
    const spell = c.deck_sorts?.[idx];
    return spell?.actif && !isAlwaysPreparedSpell(spell);
  });
  if (!selected.length) {
    showNotif('Aucun sort affiché ne peut être retiré. Les sorts « Toujours prêts » sont gérés par le MJ.', 'info');
    return;
  }
  if (!await confirmModal(`Retirer <b>${selected.length}</b> sort${selected.length > 1 ? 's' : ''} affiché${selected.length > 1 ? 's' : ''} du deck ?`, {
    title: 'Retrait groupé', confirmLabel: 'Retirer', icon: '−',
  })) return;
  const sorts = (c.deck_sorts || []).map(s => ({ ...s }));
  selected.forEach(idx => { sorts[idx].actif = false; });
  await _sortsCommitBulk(c, sorts, `${selected.length} sort${selected.length > 1 ? 's retirés' : ' retiré'} du deck.`, 'info');
}

async function _sortsValidateVisible() {
  if (!STATE.isAdmin) return;
  const c = _getCurrentSpellChar(); if (!c) return;
  const selected = _sortsVisibleIndices.filter(idx => _sortValidationState(c.deck_sorts?.[idx]) !== 'ok');
  if (!selected.length) {
    showNotif('Tous les sorts affichés sont déjà validés.', 'info');
    return;
  }
  if (!await confirmModal(`Valider <b>${selected.length}</b> sort${selected.length > 1 ? 's' : ''} affiché${selected.length > 1 ? 's' : ''} ?`, {
    title: 'Validation groupée', confirmLabel: 'Valider', icon: '✓',
  })) return;
  const sorts = (c.deck_sorts || []).map(s => ({ ...s }));
  selected.forEach(idx => {
    sorts[idx].mjValidation = 'ok';
    sorts[idx].mjValidated = true;
    delete sorts[idx].mjReviewed;   // le MJ a tranché : plus de diff à montrer
    if (isAlwaysPreparedSpell(sorts[idx])) sorts[idx].actif = true;
  });
  await _sortsCommitBulk(c, sorts, `${selected.length} sort${selected.length > 1 ? 's validés' : ' validé'}.`);
}

function _toggleLibraryPanel(panel) {
  _sortsMenuOpen = panel === 'filters' && !_sortsMenuOpen;
  _sortsCatPanelOpen = panel === 'categories' && !_sortsCatPanelOpen;
  _sortsToolsOpen = panel === 'tools' && !_sortsToolsOpen;
  _sortsRerender();
}

// ── Effets d'un sort en pastilles (icône + valeur) ───────────────────────────
// Ce que fait le sort, calculé pour le personnage : dégâts (stat incluse), soin,
// états, Protection, cibles, zone, déplacement, durée, DD… Une ligne de la liste
// en affiche les premières ; les pastilles `dim` sont secondaires.
function _spellEffectChips(s, c) {
  if (isRuneSpecial(s)) return [{icon:'✦',val:runeEffect(s).name,
    lbl:forgePathName(s,id => _conditionsLibCache?.find(c => c.id === id)?.label || id)}];
  const runesAll = s.runes || [];
  const isClassic = s.designMode === 'classic';
  const types    = _getSortTypes(s);
  const nbCibles = _calcSortCibles(s);
  const nbProt   = runesAll.filter(r => r === 'Protection').length;
  const nbAmp    = runesAll.filter(r => r === 'Amplification').length;
  const activeIds = new Set(_activeCombos(s).map(co => co.id));


  // ── Détection des modes "sans dégâts d'impact" ─────────────────────
  const hasEnchant    = runesAll.includes('Enchantement');
  const hasAffliction = runesAll.includes('Affliction');
  const enchantMode   = s.enchantMode || 'dmg';
  const afflictionMode = getAfflictionMode(s);
  // Branche Lacération d'Affliction : frappe l'attaque de base + réduit la CA,
  // donc PAS de suppression d'impact ni de chip DoT/État.
  const isLaceration  = _hasLaceration(s);
  // Lacération PORTÉE : combinée à un Enchantement d'État (buff allié), la
  // Lacération n'attaque pas l'allié — elle est conférée à SES attaques (réduit
  // la CA des ennemis qu'il touche). Miroir de la logique VTT (isEnchantEtat).
  const isPortedLaceration = isLaceration && hasEnchant && enchantMode === 'etat' && !runesAll.includes('Invocation');
  const hasAfflictionDebuff = hasAffliction && afflictionMode !== 'laceration';
  const impact = isClassic ? s.classicEffect === 'damage' || (!s.classicEffect && types.includes('offensif')) : hasRuneImpact(s, activeIds);

  // Chips clés pour la ligne compacte
  const chips = [];
  if (s.runeV2?.effect === 'dome') {
    const state = _spellConditionMeta(s.runeV2.condition);
    chips.push({icon:'✦', val:state?.label || 'Dôme béni', color:'#74dfc9', lbl:'Bénédiction de tous les occupants du dôme'});
  }
  if (isRuneV2(s) && recipeRunes(s).includes('Écho')) chips.push({icon:'↻',val:'Écho 50 %',lbl:'Une fois sur la première cible touchée'});

  // ── 1. Dégâts d'impact (offensif, OU Lacération qui frappe toujours) ──
  if (impact) {
    const val = _calcSortDegats(s, c);
    chips.push({ icon:'⚔️', val, color:'#ff6b6b', lbl:'Dégâts infligés' });
  }

  if (isClassic && s.classicEffect === 'heal' && s.soin) {
    chips.push({ icon:'💚', val:_calcSortSoin(s, c), color:'#22c38e', lbl:'Soin' });
  } else if (isClassic && s.classicEffect === 'summon') {
    const maxInv = Math.max(1, parseInt(s.invocation?.max ?? s.classicInvocationCount) || 1);
    chips.push({ icon:'🐾', val:`${plural(maxInv, 'invocation')}`, color:'#a16207', lbl:'Créature invoquée' });
  } else if (isClassic && s.classicEffect === 'utility' && s.effet) {
    chips.push({ icon:'✨', val:s.effet, color:'#b47fff', lbl:'Effet utilitaire' });
  }

  if (isClassic && s.classicStateId) {
    const condition = _conditionsLibCache?.find(item => item.id === s.classicStateId);
    chips.push({
      icon: condition?.icon || '◈',
      val: condition?.label || 'État',
      color: s.classicTarget === 'enemy' ? '#ef4444' : '#e8b84b',
      lbl: s.classicTarget === 'enemy'
        ? `Jet de sauvegarde DD ${parseInt(s.classicStateDC) || 11}`
        : 'État appliqué à la cible',
    });
  }

  // ── 2. Affliction : mode décide (DoT / État / Lacération) ──
  // Sentinelle (Affliction + Invocation) absorbe la branche → pas de chip ici.
  const isSentinelle = hasAffliction && runesAll.includes('Invocation');
  if (isSentinelle) {
    // rien : l'affliction est portée par la sentinelle (chip Invocation géré ailleurs)
  } else if (isLaceration) {
    const lac = _calcLaceration(s);
    if (lac) chips.push({
      icon:'🩸',
      val:`CA −${Math.min(lac.reduction, lac.maxElite)}${isPortedLaceration ? ' (porté)' : ''}`,
      color:'#dc2626',
      lbl: isPortedLaceration
        ? 'Lacération portée : réduit la CA des ennemis touchés par l’allié enchanté (l’allié ne perd pas de CA)'
        : 'Réduction de CA de la cible (Lacération)',
    });
  } else if (hasAfflictionDebuff && !activeIds.has('regeneration')) {
    if (afflictionMode === 'etat') {
      // Mode État : on affiche TOUJOURS un chip état, jamais DoT
      const stateId = _afflictionStateId(s);
      const etat = _spellConditionMeta(stateId, {
        label: s.afflictionEtatLabel || s.afflictionStateLabel || s.classicStateLabel,
        icon: s.afflictionEtatIcon || s.afflictionStateIcon || s.classicStateIcon,
      });
      const lbl = etat
        ? `${etat.icon || ''} ${etat.label}`
        : stateId && !Array.isArray(_conditionsLibCache)
          ? 'État en chargement...'
          : stateId
            ? '⚠ État introuvable'
            : '⚠ État non défini';
      chips.push({ icon:'⛓', val: lbl, color:'#8b5cf6', lbl:'État infligé à l\'ennemi (Affliction)', incomplete: !etat && !stateId });
    } else {
      // Mode DoT : formule scalée
      const dot = _calcAfflictionDot(s);
      chips.push({ icon:'🩸', val: `${dot}/t`, color:'#8b5cf6', lbl:'Dégâts par tour (Affliction)' });
    }
  }

  // ── 3. Enchantement : mode décide, JAMAIS de fallback dégâts en mode État ──
  if (hasEnchant && !activeIds.has('arme_invoquee')) {
    if (enchantMode === 'etat') {
      const ids = (Array.isArray(s.enchantEtatIds) && s.enchantEtatIds.length)
        ? s.enchantEtatIds : (s.enchantEtatId ? [s.enchantEtatId] : []);
      if (ids.length) {
        ids.forEach(id => {
          const etat = _conditionsLibCache?.find(c2 => c2.id === id);
          chips.push({ icon:'✨', val: etat ? `${etat.icon || ''} ${etat.label}` : '⚠ État', color:'#e8b84b', lbl:'État bénéfique sur l\'allié (Enchantement)' });
        });
      } else {
        chips.push({ icon:'✨', val: '⚠ État non défini', color:'#e8b84b', lbl:'Enchantement : aucun état défini', incomplete: true });
      }
    } else if (enchantMode === 'toucher' || enchantMode === 'deplacement') {
      const nbP   = runesAll.filter(r => r === 'Puissance').length;
      const bonus = Number.isFinite(parseInt(s.enchantBonus)) ? parseInt(s.enchantBonus) : (2 + nbP);
      const ic    = enchantMode === 'toucher' ? '🎯' : '👢';
      chips.push({ icon: ic, val: `+${bonus}`, color:'#e8b84b', lbl: enchantMode === 'toucher' ? 'Bonus au toucher de l\'allié' : 'Bonus de déplacement de l\'allié' });
    } else {
      // Mode Dégâts : formule bonus sur arme alliée
      const degAuto = _calcEnchantDegats(s);
      if (degAuto) chips.push({ icon:'✨', val: `+${degAuto}`, color:'#e8b84b', lbl:'Bonus de dégâts sur l\'arme alliée' });
    }
  }
  if (activeIds.has('coup_chance')) {
    chips.push({ icon:'🍀', val:'Prochain jet échoué', color:'#facc15', lbl:'Relance le prochain jet raté (Coup de chance)' });
  }

  // ── 4. Protection (CA ou Soin) ──
  if (runeEffect(s)?.kind === 'summon') {
    const n = runesAll.filter(r => r === 'Invocation').length || 1;
    const label = s.runeV2.effect === 'conjure' ? 'Arme invoquée' : plural(n,
      isSentinelle ? 'sentinelle' : s.invocation?.mode === 'spirit' ? 'esprit' : 'créature');
    chips.push({ icon:'✦', val:label, lbl:runeEffect(s).help });
  } else if (nbProt > 0) {
    if (activeIds.has('regeneration')) {
      const dice = nbProt + runesAll.filter(r => r === 'Affliction').length;
      chips.push({ icon:'💚', val: `${(s.regenerationFormula || '').trim() || `${dice}d4`}/t`, color:'#22c38e', lbl:'Soin par tour (Régénération)' });
    } else if (s.runeV2?.effect === 'double') {
      chips.push({icon:'🛡️',val:`+${nbProt} CA`,lbl:'2 tours pour le lanceur si la frappe touche'});
    } else if (activeIds.has('drain')) {
      const pct = Math.round(_calcDrainPct(s) * 100);
      chips.push({ icon:'🩸', val: `${s.runeV2?.effect === 'transfer' ? 'Transfusion' : 'Drain'} ${pct}%`, color:'#ff6b6b', lbl:s.runeV2?.effect === 'transfer' ? 'Soigne l’allié le plus blessé dans les 3 cases, hors lanceur' : 'Soigne le lanceur, dans la limite de la frappe de base' });
    } else [...new Set(getProtectionModes(s))].forEach(mode => {
    if (mode === 'reduction') {
      chips.push({ icon:'🪨', val:`−${_calcSortReduction(s).value}/coup`, color:'#a16207', lbl:'Réduction de dégâts (Protection)' });
    } else if (mode === 'soin') {
        chips.push({ icon:'💚', val:_calcSortSoin(s,c), color:'#22c38e', lbl:'Soin' });
    } else if (mode === 'mana') {
      chips.push({ icon:'💙', val: `${_calcSortMana(s, c)} PM`, color:'#8b5cf6', lbl:'Régénération de PM' });
    } else {
      if (activeIds.has('bouclier_reactif')) {
        chips.push({ icon:'🛡️', val:'Bloque 1', color:'#22c38e', lbl:'Bloque 1 attaque entrante (Bouclier réactif)' });
      } else {
        chips.push({ icon:'🛡️', val:_getSortCA(s), color:'#22c38e', lbl:'Bonus de CA (Protection)' });
      }
    }
    });
  } else if (isRuneV2(s) ? s.runeV2.effect === 'heal' : !impact && types.includes('defensif') && nbAmp > 0 && s.ampMode !== 'deplacement') {
    const soinBase = _calcSortSoin(s, c);
    chips.push({ icon:'💚', val: soinBase, color:'#22c38e', lbl:'Soin' });
  }

  // ── 5. Cibles / zone / déplacement / durée ──
  if (nbCibles > 1) chips.push({ icon:'🎯', val:`×${nbCibles}`, color:'#4f8cff', lbl:'Nombre de cibles', dim:true });
  const zone  = _calcSortZone(s);
  if (zone)  chips.push({ icon:'📐', val:`${zone.count > 1 ? zone.count + " × " : ""}${zone.w}×${zone.h}c`, color:'#b47fff', lbl:'Zone d\'effet (cases)', dim:true });
  if (_isLightSpell(s)) chips.push({ icon:'💡', val:`${lightSpellRadius(s)}c`, color:'#f9d71c', lbl: s.runeV2?.balance ? `Au sol ou +${lightCarrierBonus(s)} cases d’éclairage sur un pion` : 'Lumière posée au sol ou sur un token (+3 m d’éclairage)', dim:true });
  const depl  = _calcSortDeplacement(s);
  if (depl) {
    const dIcon = depl.mode === 'self' ? '🏃' : depl.mode === 'pull' ? '↙' : '↗';
    const dVal  = depl.max != null ? `1–${depl.max}c` : `${depl.distance}c`;
    chips.push({ icon: dIcon, val: dVal, color:'#e8b84b', lbl: depl.mode === 'self' ? 'Déplacement du lanceur (cases)' : depl.mode === 'pull' ? 'Attire la cible (cases)' : 'Repousse la cible (cases)', dim:true });
    if (depl.mode !== 'self') {
      const saveStat = s.deplacement?.saveStat || 'dexterite';
      const saveDC = Math.max(1, parseInt(s.deplacement?.saveDC, 10) || 11);
      chips.push({ icon:'🛡', val:`${statShort(saveStat) || 'Dex'} DD ${saveDC}`, color:'#ef4444', lbl:'Jet de sauvegarde de la cible pour résister au déplacement', dim:true });
    }
  }
  // Durée : affichée uniquement pour les sorts persistants
  if (_needsDureeBase(s)) {
    const duree = _calcSortDuree(s);
    if (duree) chips.push({ icon:'⏱️', val:_runeStateDuration(s) || `${duree}t`, color:'#9ca3af', lbl:'Durée de l\'effet (tours)', dim:true });
  }
  if ((isClassic || isRuneV2(s)) && (parseInt(s.cooldownTurns) || 0) > 0) {
    chips.push({ icon:'↻', val:`${parseInt(s.cooldownTurns)}t`, color:'#fbbf24', lbl:'Temps de recharge en combat', dim:true });
  }

  // ── 6. Pill JS sauvegarde pour Affliction (info utile au combat) ──
  // (Pas de JS en branche Lacération : c'est une frappe + réduction de CA.)
  if (hasAfflictionDebuff && !activeIds.has('regeneration') && !activeIds.has('sentinelle')) {
    chips.push({ icon:'🛡', val:_afflictionSaveLabel(s), color:'#ef4444', lbl:'Jet de sauvegarde de la cible pour résister', dim:true });
  }

  // ── Combo Sort suspendu : pill explicite (stocké au cast, déclenché hors-tour) ──
  if (activeIds.has('sort_suspendu')) {
    const nbDur = runesAll.filter(r => r === 'Durée').length;
    chips.push({ icon:'🔮', val:`Suspendu · ${2 + 2 * nbDur}t`, color:'#a855f7', lbl:'Sort suspendu : déclenché plus tard, hors de ton tour' });
  }

  return chips;
}

const _typeColor = (s) => {
  const types = _getSortTypes(s);
  return types.includes('offensif') ? '#ff6b6b' : types.includes('defensif') ? '#22c38e' : '#b47fff';
};

// ── Ligne de la liste : icône · nom (+ statut) · ce que fait le sort · coût · Deck ──
function _renderSpellRow(s, i, c, canEdit, { pmDelta = 0, deckMax = Infinity, selected = false, canDrag = false } = {}) {
  const npcHost = _isNpcSpellHost(c);
  const vs = _sortValidationState(s);
  let chips = [];
  try { chips = _spellEffectChips(s, c); } catch { chips = []; }
  const line = chips.length
    ? chips.slice(0, 4).map(ch => `<span class="cs-grim-fx${ch.dim ? ' is-dim' : ''}"${ch.lbl ? ` title="${_esc(ch.lbl)}"` : ''}>${ch.icon} ${_esc(String(ch.val ?? ''))}</span>`).join('')
    : `<span class="cs-grim-fx is-dim">${_esc((s.effet || '').trim().slice(0, 90) || 'Effet narratif')}</span>`;
  const status = npcHost || vs === 'ok' ? ''
    : `<span class="cs-grim-pill is-${vs}">${vs === 'no' ? 'À corriger' : 'En attente MJ'}</span>`;
  const activation = spellActivation(s);
  const castFacts = spellCastFacts(s, c).map(f =>
    `<span class="cs-grim-cast-fact is-${f.kind}"${f.title ? ` title="${_esc(f.title)}"` : ''}><b>${f.k} :</b> ${_esc(f.v)}</span>`).join('');
  return `<div class="cs-grim-row${selected ? ' is-sel' : ''}${s.actif ? ' is-actif' : ''}${!npcHost && vs !== 'ok' ? ` is-${vs}` : ''}" data-sort-idx="${i}">
    ${canDrag ? `<span class="cs-grim-drag" title="Glisser pour déplacer le sort" aria-hidden="true">⠿</span>` : ''}
    <button type="button" class="cs-grim-pick" data-action="_sortsSelect" data-idx="${i}" aria-pressed="${selected}">
      <span class="cs-grim-ic${_icoMulti(s.icon)}" style="--c:${_typeColor(s)}" aria-hidden="true">${spellEmblem(s, activation.action)}</span>
      <span class="cs-grim-txt">
        <span class="cs-grim-name"><span class="cs-grim-name-tx">${_esc(s.nom || 'Sans nom')}</span>${status}</span>
        <span class="cs-grim-cast-facts"><span class="cs-activation is-${activation.action}">${activation.label}</span>${castFacts}</span>
        <span class="cs-grim-line">${line}</span>
      </span>
    </button>
    ${canEdit ? `<button type="button" class="cs-grim-edit" data-action="_sortsEditRow" data-idx="${i}" title="Modifier la composition" aria-label="Modifier ${_esc(s.nom || 'ce sort')}"><svg class="cs-compose-ic" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M4 20l5-1L21 7 17 3 5 15zM14 6l4 4"/></svg></button>` : ''}
    ${_spellCostHtml(s, pmDelta)}
    ${_renderSpellDeckBtn(s, i, c, canEdit, deckMax)}
  </div>`;
}

// Composition incomplète (ex. Enchantement sans état) : effet nul, donc pas préparable.
// Drapeau posé par _spellEffectChips (pas le texte affiché : un état peut s'appeler « … non défini »).
const _spellIncomplete = (s, c) => _spellEffectChips(s, c).some(ch => ch.incomplete);

// Bouton Deck d'une ligne. Deck plein → mode « Remplacer » (cf. _sortsToggleDeck).
function _renderSpellDeckBtn(s, i, c, canEdit, deckMax, { full = false } = {}) {
  const always = isAlwaysPreparedSpell(s);
  if (always) return `<span class="cs-grim-tg is-always" title="Toujours dans le Deck, sans consommer d'emplacement">∞ Toujours prêt</span>`;
  if (!canEdit) return s.actif ? `<span class="cs-grim-tg is-on">⚡ Préparé</span>` : '';
  if (_sortsReplaceIdx != null && s.actif) {
    return `<button type="button" class="cs-grim-tg is-swap" data-action="_sortsReplaceWith" data-idx="${i}">⇄ Remplacer</button>`;
  }
  if (s.actif) {
    return `<button type="button" class="cs-grim-tg is-on" data-action="_sortsToggleDeck" data-idx="${i}" aria-pressed="true" title="Retirer du Deck">${full ? 'Retirer du deck' : '✓ Préparé'}</button>`;
  }
  const vs = _sortValidationState(s);
  if (!STATE.isAdmin && !_isNpcSpellHost(c) && vs !== 'ok') {
    return `<span class="cs-grim-tg is-locked" title="Le MJ doit valider ce sort avant que tu puisses le préparer">${vs === 'no' ? 'Refusé' : 'En attente'}</span>`;
  }
  if (_spellIncomplete(s, c)) {
    return `<span class="cs-grim-tg is-locked" title="Composition incomplète (⚠) : complète le sort avant de le préparer">⚠ À compléter</span>`;
  }
  const room = deckHasRoomFor(s, c.deck_sorts, deckMax);
  return `<button type="button" class="cs-grim-tg" data-action="_sortsToggleDeck" data-idx="${i}" aria-pressed="false"${room ? '' : ' title="Deck plein : tu choisiras le sort à remplacer"'}>Préparer</button>`;
}

// Diff « version relue par le MJ → version actuelle » (champ mjReviewed).
function _renderSpellReviewDiff(s) {
  const ref = s.mjReviewed;
  const rows = spellPlayDiff(ref.play, s, { stateLabel: id => _spellConditionMeta(id)?.label });
  return `<div class="cs-grim-diff">
    <span class="cs-grim-h">${ref.verdict === 'no' ? 'Corrigé depuis le refus du MJ' : 'Modifié depuis la validation du MJ'}</span>
    ${rows.length ? `<ul>${rows.map(r => `<li aria-label="${_esc(`${r.label} : avant ${r.before}, après ${r.after}`)}">
        <span>${_esc(r.label)}</span><s>${_esc(r.before)}</s><i aria-hidden="true">→</i><b>${_esc(r.after)}</b>
      </li>`).join('')}</ul>`
      : `<p>Aucun changement en jeu depuis cette version.</p>`}
  </div>`;
}

function _renderSheetMjBlock(s, i, vs) {
  const pmAuto = parseInt(s.pm) || 0;
  const pmOvr = Number.isFinite(parseInt(s.pmOverride)) ? parseInt(s.pmOverride) : null;
  const limits = _spellMjLimitChips(s, pmAuto, pmOvr);
  const btn = (val, cls, label) => `<button type="button" class="cs-grim-btn ${cls} ${vs === val ? 'on' : ''}"
      data-action="_sortsSheetDecide" data-idx="${i}" data-val="${val}" aria-pressed="${vs === val}">${label}</button>`;
  return `<div class="cs-grim-mj">
    <span class="cs-grim-h">Décision du MJ</span>
    <div class="cs-grim-mj-row">
      ${btn('ok', 'is-ok', '✓ Valider')}
      ${btn('no', 'is-no', '✕ Refuser…')}
      ${vs !== 'pending' ? btn('pending', '', 'Remettre en attente') : ''}
    </div>
    ${limits.length ? `<div class="cs-grim-tags">${limits.map(ch => `<span class="cs-grim-tag" title="${_esc(ch.title)}">${ch.icon} ${_esc(ch.label)}</span>`).join('')}</div>` : ''}
  </div>`;
}

// ── Fiche du sort sélectionné ────────────────────────────────────────────────
// Lecture d'abord (ce que fait le sort), puis les champs LIBRES modifiables sur
// place (enregistrés au change/blur, jamais à la frappe), puis les actions.
function _renderSpellSheet(s, i, c, canEdit) {
  const pmDelta = getArmorSetData(c).modifiers?.spellPmDelta || 0;
  const cats = c.sort_cats || [];
  const npcHost = _isNpcSpellHost(c);
  const vs = _sortValidationState(s);
  const always = isAlwaysPreparedSpell(s);
  const statusTxt = npcHost ? '' : vs === 'ok' ? 'Validé par le MJ' : vs === 'no' ? 'Refusé : à corriger' : 'En attente du MJ';
  const deckTxt = always ? '∞ Toujours prêt' : s.actif ? 'Préparé' : '';
  const effects = spellEffectLines(s, c);
  const facts = spellFacts(s, c, pmDelta);
  const nts = noyauTypesFor(s);
  const runeCounts = {};
  _displayRunes(recipeRunes(s)).forEach(r => { runeCounts[r] = (runeCounts[r] || 0) + 1; });
  const runeMetas = RUNE_META.filter(rm => runeCounts[rm.nom] > 0);
  const tag = (color, label, title = '') => `<span class="cs-grim-tag" style="--c:${color}"${title ? ` title="${_esc(title)}"` : ''}>${label}</span>`;
  const composition = [
    s.designMode === 'classic' ? tag('#5bc0eb', 'Sort classique') : '',
    ...nts.map(t => tag(t.color || '#888', `${t.icon || '✦'} ${_esc(t.label || t.nom || 'Élément')}`)),
    !nts.length && s.designMode !== 'classic' ? `<span class="cs-grim-tag is-warn">⚠ Élément à définir</span>` : '',
    ...runeMetas.map(rm => tag(rm.color, `${rm.icon} ${_esc(rm.nom)}${runeCounts[rm.nom] > 1 ? ` ×${runeCounts[rm.nom]}` : ''}`, rm.effet || '')),
  ].join('');
  const cat = cats.find(ct => ct.id === s.catId);
  const hasInvocation = s.runeV2?.balance ? s.runeV2.effect === 'summon' : (s.runes || []).includes('Invocation');
  // data-scroll-key : le défilement interne de la fiche survit aux re-rendus.
  return `<aside class="cs-grim-sheet" aria-label="Fiche du sort ${_esc(s.nom || '')}" data-sort-idx="${i}">
    <div class="sheet-reader" data-scroll-key="cs-grim-sheet-${_esc(String(s.id || i))}">
    <header class="cs-grim-sh-head">
      <button type="button" class="cs-grim-sheet-x" data-action="_sortsCloseSheet" aria-label="Fermer la fiche">✕</button>
      <span class="cs-grim-sh-ic${_icoMulti(s.icon)}" style="--c:${_typeColor(s)}" aria-hidden="true">${spellEmblem(s, spellActivation(s).action)}</span>
      <div class="cs-grim-sh-id">
        ${canEdit
          ? `<label class="cs-grim-fld sheet-rename" title="Renommer le sort"><span class="sheet-spell-name" aria-hidden="true">${_esc(s.nom || 'Sans nom')}</span><input id="cs-grim-name" type="text" aria-label="Nom du sort" value="${_esc(s.nom || '')}" maxlength="80" autocomplete="off"
              data-change="_sortsInlineEdit" data-field="nom" data-idx="${i}"></label>`
          : `<h3 class="cs-grim-sh-title">${_esc(s.nom || 'Sans nom')}</h3>`}
        <div class="cs-grim-sh-meta">
          ${statusTxt ? `<span class="cs-grim-status is-${vs}">${statusTxt}</span>` : ''}
          ${deckTxt ? `<span class="cs-grim-status is-deck">${deckTxt}</span>` : ''}
        </div>
      </div>
    </header>
    ${!npcHost && vs === 'pending' && s.mjReviewed?.play ? _renderSpellReviewDiff(s) : ''}
    <div class="cs-grim-facts">${facts.map(f => `<div${f.kind === 'item' ? ' class="needs-item"' : ''}${f.title ? ` title="${_esc(f.title)}"` : ''}><span>${_esc(f.k)}</span><b>${_esc(f.v)}</b></div>`).join('')}</div>
    ${effects.length ? `<div class="cs-grim-sec">
      <ul class="cs-grim-effects">${effects.map(l => `<li><i aria-hidden="true">${l.icon || '•'}</i><span><b>${_esc(l.label)}</b>${l.detail ? `<small>${_esc(l.detail)}</small>` : ''}</span></li>`).join('')}</ul>
    </div>` : ''}
    <div class="cs-grim-sec">
      <span class="cs-grim-h">Composition</span>
      <div class="cs-grim-tags">${composition}</div>
    </div>
    ${canEdit && cats.length
      ? `<label class="cs-grim-catsel"><span>Catégorie</span><select data-change="_sortsSetCardCat" data-idx="${i}">
          <option value="">Sans catégorie</option>
          ${cats.map(ct => `<option value="${_esc(ct.id)}"${s.catId === ct.id ? ' selected' : ''}>${_esc(ct.nom)}</option>`).join('')}
        </select></label>`
      : (cat ? `<span class="cs-grim-status">${_esc(cat.nom)}</span>` : '')}
    ${canEdit
      ? `<label class="cs-grim-fld is-block"><span>Description</span><textarea id="cs-grim-desc" rows="3" placeholder="Ambiance, conditions narratives…"
          data-change="_sortsInlineEdit" data-field="effet" data-idx="${i}">${_esc(s.effet || '')}</textarea></label>`
      : (s.effet ? `<div class="cs-grim-sec"><span class="cs-grim-h">Description</span><p class="cs-grim-desc">${_nl2br(s.effet)}</p></div>` : '')}
    ${s.mjNotes ? `<div class="cs-grim-mjnote${vs === 'no' && !npcHost ? ' is-no' : ''}"><span class="cs-grim-h">Note du MJ</span><p>${_nl2br(s.mjNotes)}</p></div>` : ''}
    ${STATE.isAdmin && !npcHost ? _renderSheetMjBlock(s, i, vs) : ''}
    ${canEdit && !STATE.isAdmin && !npcHost ? `<p class="cs-grim-foot">Seule la modification de la composition exige une nouvelle validation du MJ.</p>` : ''}
    </div>
    ${canEdit ? `<footer class="cs-grim-actions sheet-commands">
      <button type="button" class="cs-grim-btn is-primary" data-action="editSort" data-idx="${i}" title="Modifier la composition du sort">Composer</button>
      ${!always ? _renderSpellDeckBtn(s, i, c, canEdit, calcDeckMax(c), { full:true }) : ''}
      <details class="cs-grim-more">
        <summary class="cs-grim-btn is-icon" title="Autres actions" aria-label="Autres actions sur ce sort">•••</summary>
        <div class="cs-grim-more-menu">
          ${hasInvocation ? `<button type="button" data-action="_openInvocationConfig" data-idx="${i}">Invocations autorisées</button>` : ''}
          <button type="button" data-action="duplicateSort" data-idx="${i}">Dupliquer</button>
          <button type="button" class="is-danger" data-action="deleteSort" data-idx="${i}">Supprimer</button>
        </div>
      </details>
    </footer>` : ''}
  </aside>`;
}


// ── Catégories de sorts ───────────────────────────────────────────────────────
const _CAT_COLORS = ['#4f8cff','#22c38e','#e8b84b','#ff6b6b','#b47fff','#f59e0b','#9ca3af'];

// Panneau INLINE de gestion des catégories (plus de modale). Crée / renomme /
// recolorie / supprime — la suppression NE supprime PAS les sorts (catId remis à '').
const _catDefaults = () => ({ id:'', nom:'', couleur:_CAT_COLORS[0] });
const _catColor = value => /^#[0-9a-f]{6}$/i.test(value) ? value : _CAT_COLORS[0];
function _renderCatManager(cats, spells) {
  _catDraft ??= _catDefaults();
  const draft = _catDraft;
  const labels = ['Bleu','Vert','Doré','Rouge','Violet','Orange','Gris'];
  return `<section class="cs-lib-cats" id="cs-catmgr" aria-label="Modifier les catégories">
    <div class="lib-cat-composer">
      <label for="cs-newcat-name">${draft.id ? 'Modifier la catégorie' : 'Nouvelle catégorie'}</label>
      <input id="cs-newcat-name" value="${_esc(draft.nom)}" maxlength="40" autocomplete="off" placeholder="Nom de la catégorie"
        data-input="_sortCatDraftName" data-enter-click="#cs-save-cat">
      <div class="lib-colors" role="group" aria-label="Couleur">
        ${_CAT_COLORS.map((col,i) => `<button type="button" class="lib-swatch" style="--col:${col}" data-col="${col}"
          data-action="_sortCatColor" aria-label="${labels[i]}" title="${labels[i]}" aria-pressed="${draft.couleur === col}"></button>`).join('')}
        <input type="color" value="${_catColor(draft.couleur)}" aria-label="Couleur personnalisée" title="Couleur personnalisée" data-input="_sortCatColor">
      </div>
      <div class="lib-cat-actions">
        <button type="button" class="cs-grim-btn is-primary" id="cs-save-cat" data-action="_saveSortCat">${draft.id ? 'Enregistrer' : 'Ajouter'}</button>
        ${draft.id ? '<button type="button" class="cs-grim-btn" data-action="_sortCatEdit">Annuler</button>' : ''}
      </div>
    </div>
    <div class="lib-cat-existing">
      <header><span>${plural(cats.length,'catégorie')}</span>
        <button type="button" data-action="openSortCatEditor" title="Fermer" aria-label="Fermer les catégories">${_libIcon('close')}</button>
      </header>
      ${cats.length ? `<div class="lib-cat-list">${cats.map((cat,i) =>
        `<div class="lib-cat-item">
          <button type="button" data-action="_sortCatEdit" data-cat="${_esc(cat.id)}" aria-pressed="${draft.id === cat.id}" title="Modifier ${_esc(cat.nom)}">
            <i style="--col:${_catColor(cat.couleur)}"></i><b>${_esc(cat.nom)}</b>
            <small>${spells.filter(s => s.catId === cat.id).length}</small>
          </button>
          <button type="button" data-action="_delSortCat" data-idx="${i}" aria-label="Supprimer ${_esc(cat.nom)}" title="Supprimer en conservant les sorts">${_libIcon('trash')}</button>
        </div>`).join('')}</div>` : '<p>Crée une catégorie pour regrouper tes sorts.</p>'}
    </div>
  </section>`;
}
// Toggle du panneau inline (remplace l'ancienne modale).
export function openSortCatEditor() {
  _toggleLibraryPanel('categories');
  if (_sortsCatPanelOpen) requestAnimationFrame(() => {
    document.getElementById('cs-newcat-name')?.focus({ preventScroll:true });
  });
}

function _editSortCat(id) {
  const c = _getCurrentSpellChar();
  const cat = c?.sort_cats?.find(item => item.id === id);
  _catDraft = cat ? { id, nom:cat.nom, couleur:_catColor(cat.couleur) } : _catDefaults();
  _renderSpellsTab(c);
  const input = document.getElementById('cs-newcat-name');
  input?.focus({ preventScroll:true });
  input?.select();
}
function _sortCatColor(el) {
  if (!_catDraft) return;
  const col = _catColor(el.dataset.col || el.value);
  _catDraft.couleur = col;
  const group = el.closest('.lib-colors');
  group.querySelectorAll('button').forEach(button => button.setAttribute('aria-pressed',String(button.dataset.col === col)));
  if (el.dataset.col) group.querySelector('input').value = col;
}

async function _saveSortCat(button) {
  const c = _getCurrentSpellChar();
  if (!c || !_catDraft || !_sortsLastCanEdit) return;
  const draft = _catDraft;
  const input = document.getElementById('cs-newcat-name');
  const nom = input?.value.trim();
  const previous = c.sort_cats || [];
  const idx = previous.findIndex(cat => cat.id === draft.id);
  if (!nom || previous.some(cat => cat.id !== draft.id && _norm(cat.nom) === _norm(nom))) {
    showNotif(!nom ? 'Donne un nom à la catégorie.' : 'Cette catégorie existe déjà.', 'error');
    input?.focus();
    return;
  }
  if (draft.id && idx < 0) {
    showNotif('Cette catégorie a été supprimée.', 'error');
    return;
  }
  if (idx >= 0 && previous[idx].nom === nom && previous[idx].couleur === draft.couleur) {
    _editSortCat();
    return;
  }
  const cats = [...previous];
  if (idx >= 0) cats[idx] = { ...cats[idx], nom, couleur:draft.couleur };
  else cats.push({ id:`cat_${randomId()}`, nom, couleur:draft.couleur });
  const panel = button.closest('#cs-catmgr');
  panel.inert = true;
  try {
    if (!await trySave(spellHostCollection(c), c.id, { sort_cats:cats })) return;
    c.sort_cats = cats;
    if (_catDraft !== draft || c.id !== _getCurrentSpellChar()?.id) return;
    _catDraft = null;
    if (_spellRerenderOverride || charSession.getCurrentCharTab() === 'sorts') {
      _renderSpellsTab(c);
      if (idx < 0) document.getElementById('cs-newcat-name')?.focus({ preventScroll:true });
    }
  } finally { panel.inert = false; }
}
async function _delSortCat(idx) {
  const c = _getCurrentSpellChar(); if (!c || !_sortsLastCanEdit) return;
  const adventure = getCurrentAdventureId();
  const previousCats = [...(c.sort_cats || [])];
  const previousSorts = [...(c.deck_sorts || [])];
  const cats  = [...previousCats];
  const cat   = cats[idx]; if (!cat) return;
  if (!await confirmModal(`Supprimer la catégorie <b>${_esc(cat.nom)}</b> ?<br><span style="color:var(--text-dim);font-size:.85em">Ses sorts sont conservés (ils repassent « Sans catégorie »).</span>`, {
    title: 'Supprimer la catégorie', confirmLabel: 'Supprimer', icon: '🗑️',
  })) return;
  if (_getCurrentSpellChar()?.id !== c.id || adventure !== getCurrentAdventureId()) return;
  // Les sorts de la catégorie sont CONSERVÉS : on remet juste leur catId à ''.
  const affectedIds = new Set(previousSorts.filter(s => s.catId === cat.id).map(s => s.id).filter(Boolean));
  const affectedFallbacks = new Set(previousSorts.flatMap((s, index) => s.catId === cat.id && !s.id ? [index] : []));
  const sorts = previousSorts.map(s => s.catId === cat.id ? { ...s, catId: '' } : s);
  cats.splice(idx, 1);
  c.sort_cats  = cats;
  c.deck_sorts = sorts;
  if (await trySave(spellHostCollection(c), c.id, { sort_cats: cats, deck_sorts: sorts })) {
    if (_catDraft?.id === cat.id) _catDraft = null;
    showNotif('Catégorie supprimée (sorts conservés).', 'success', {
      duration: 8000,
      action: {
        label: '↶ Annuler',
        onClick: async () => {
          const live = _getCurrentSpellChar();
          if (live?.id !== c.id || adventure !== getCurrentAdventureId()) throw new Error('Retourne sur la fiche concernée.');
          const currentCats = [...(live.sort_cats || [])];
          const currentSorts = [...(live.deck_sorts || [])];
          const restoredCats = [...currentCats];
          restoredCats.splice(Math.min(idx, restoredCats.length), 0, cat);
          const restoredSorts = currentSorts.map((spell, index) => {
            const wasAffected = spell.id ? affectedIds.has(spell.id) : affectedFallbacks.has(index);
            return wasAffected && !spell.catId ? { ...spell, catId: cat.id } : spell;
          });
          live.sort_cats = restoredCats;
          live.deck_sorts = restoredSorts;
          if (!await trySave(spellHostCollection(live), live.id, { sort_cats: restoredCats, deck_sorts: restoredSorts })) {
            live.sort_cats = currentCats;
            live.deck_sorts = currentSorts;
            throw new Error('Restauration de la catégorie impossible');
          }
          _renderSpellsTab(live);
          showNotif('Suppression annulée.', 'success');
        },
      },
    });
    _renderSpellsTab(c);
  } else {
    c.sort_cats = previousCats;
    c.deck_sorts = previousSorts;
    _renderSpellsTab(c);
  }
}


export function toggleSortDetail(idx) {
  _openSortIdx = _openSortIdx === idx ? null : idx;
  _renderSpellsTab();
}


// ── Éditeur de sorts ──────────────────────────────────────────────────────────
// Contexte d'édition : null = sort de l'entité hôte (perso ou PNJ)
// sinon { item, idx, onSave } = sort embarqué dans un item de boutique.
// saveSort() lit ce contexte pour aiguiller la sauvegarde.
let _itemEditCtx = null;

function _modalStatsSource() {
  return _itemEditCtx ? 'item' : 'spell';
}

function _spellStatsChecked(spell = {}) {
  return shouldTrackSpellStats(spell, { source: _modalStatsSource() });
}

function _readSpellStatsChoice(previous = {}) {
  const input = document.getElementById('s-count-in-stats')
    || document.getElementById('s-classic-count-in-stats');
  return input ? !!input.checked : _spellStatsChecked(previous);
}

function _armorSetBonusesChecked(spell = {}) {
  return usesArmorSetBonuses(spell, { source: _modalStatsSource() });
}

function _readArmorSetBonusesChoice(previous = {}) {
  const input = document.getElementById('s-apply-armor-set-bonuses')
    || document.getElementById('s-classic-apply-armor-set-bonuses');
  return input ? !!input.checked : _armorSetBonusesChecked(previous);
}

export function addSort() { _itemEditCtx = null; openSortModal(-1, {}); }
export function editSort(idx) { _itemEditCtx = null; openSortModal(idx, (_getCurrentSpellChar()?.deck_sorts||[])[idx]); }

/** Ouvre la modal de sort pour éditer une action d'objet.
 *  item   : l'objet portant les actions
 *  idx    : index dans item.actions (-1 pour ajout)
 *  onSave : callback async(item) appelé après la sauvegarde — doit persister l'item
 *  charForCalc : perso optionnel pour les calculs d'aperçu (sinon null) */
export function editItemSpell(item, idx, onSave, charForCalc = null) {
  // Le perso de calcul est porté par le contexte (_itemEditCtx.charForCalc) et
  // résolu via _modalChar() : aucune mutation de STATE.activeChar.
  _itemEditCtx = { item, idx, onSave, charForCalc };
  const rawAction = idx >= 0 ? (item.actions || [])[idx] || {} : {};
  const action = {
    ...rawAction,
    applyArmorSetBonuses: usesArmorSetBonuses(rawAction, { source: 'item' }),
  };
  openSortModal(idx, action);
}

/** Perso contextuel de la modale de sort en cours d'édition.
 *  - Édition d'un sort de perso/PNJ : l'entité hôte du moteur de sorts.
 *  - Édition d'une action d'item (boutique) : le perso de calcul passé à
 *    editItemSpell, sinon l'entité hôte en repli.
 *  Source unique pour tous les calculs/preview de la modale — supprime la
 *  substitution fragile de STATE.activeChar. */
function _modalChar() {
  return _itemEditCtx?.charForCalc ?? _getCurrentSpellChar() ?? null;
}

// Les invocations utilisent un profil de calcul virtuel : leurs sorts ne sont
// pas soumis aux noyaux débloqués sur le personnage qui les possède.
function _canUseAllNoyaux(charForAccess) {
  return STATE.isAdmin || !charForAccess || charForAccess.allNoyaux === true;
}
export function addItemSpell(item, onSave, charForCalc = null) {
  return editItemSpell(item, -1, onSave, charForCalc);
}

let _openSortIdx = -1;

// Le catalogue et les coûts sont communs au grimoire et à la console MJ.

function _spellActionMode(s) {
  const runes = s?.runes || [];
  if (runes.includes(ACTION_RUNE) && (s?.actionMode === 'reaction' || s?.actionMode === 'action_bonus')) return s.actionMode;
  if (runes.includes('Réaction')) return 'reaction';
  if (runes.includes('Action Bonus')) return 'action_bonus';
  return 'reaction';
}

function _buildRunesFromCounts(counts = _runeCountsEdit) {
  const runes = [];
  Object.entries(counts || {}).forEach(([nom, cnt]) => {
    for (let i = 0; i < cnt; i++) runes.push(nom);
  });
  return runes;
}

function _displayRunes(runes = []) {
  let hasActionRune = false;
  const out = [];
  runes.forEach(r => {
    if (r === 'Réaction' || r === 'Action Bonus' || r === ACTION_RUNE) {
      if (!hasActionRune) out.push(ACTION_RUNE);
      hasActionRune = true;
      return;
    }
    out.push(r);
  });
  return out;
}

function _forgeModifiers(s) {
  const combos = new Set(_activeCombos(s).map(combo => combo.id));
  const chance = _calcChance(s);
  const dc = _calcConcentrationDD(s);
  return {
    Chance:combos.has('coup_chance') ? 'Chance · relance sur échec'
      : s.runeV2?.effect === 'enchant' ? 'Chance · bonus transmis à l’allié'
      : s.runeV2?.balance && s.runeV2.effect === 'summon' && chance ? `Toucher +${2 * _runeCounts(s).Chance} par créature` : chance ? `Critique ${chance.rc}–20${chance.capped ? ' · plafond atteint' : ''}` : '',
    Concentration:combos.has('sort_suspendu') ? 'Sort suspendu · sans maintien'
      : dc ? `Concentration · sauvegarde SAG DD ${dc}` : '',
  };
}

// Nombre max de runes d'effet débloquées pour l'hôte courant (défaut 1).
// Le MJ peut le régler sur un personnage comme sur un PNJ (champ maxRunes).
function _spellRuneLimit() {
  const n = parseInt(_getCurrentSpellChar()?.maxRunes);
  return Number.isFinite(n) && n >= 0 ? n : 1;
}

// On garde les onze commandes montées, y compris au dernier emplacement :
// un ajout ne remplace ni la cible du deuxième clic ni le focus du clavier.
// Des intentions simples, chacune réalisable dès la première rune débloquée.

const _forgeLimit = () => STATE.isAdmin || _itemEditCtx ? Infinity : _spellRuneLimit();
const _lightCore = () => _isLightSpell({noyauTypeId:_noyauIdsEdit[0],runes:['Concentration']});
const _canCompose = runes => validRuneStep(runes, {matrices:getSpellMatricesCache(),light:_lightCore(),previous:_weave?.effect});

function _runeV2Draft(s, w = _weave) {
  if (!w) return s;
  return forgeSpell({
    ...s,
    costResource:s.costResource || _editCostResId(),
    cooldownTurns:_classicInt('rv-recharge',0,0,10),
  }, w);
}

// En ajoutant la première Amplification, proposer le dôme dans les deux
// ordres. Un choix explicite d'enchantement direct avec Amplification reste
// ensuite prioritaire, notamment à la réouverture des anciennes recettes.
function _nextRuneEffect(runes, selected = _weave) {
  const firstArea = selected.effect === 'enchant' && !selected.runes.includes('Amplification') && runes.includes('Amplification');
  return chooseRuneEffect(runes,firstArea ? 'dome' : selected.effect,getSpellMatricesCache());
}

// Le prix dépend des mêmes choix que le lancement, pas du nom ni du texte.
// Ne pas relire la fiche entière sur le survol de chaque rune.
function _pricingDraft(counts, costResource, hasCore, selected = _weave) {
  const runes = _buildRunesFromCounts(counts);
  const effect = _nextRuneEffect(runes,selected);
  return _runeV2Draft({
    noyau:hasCore ? 'core' : '', costResource,
    actionMode:_actionModeEdit,
    portee:_classicInt('s-portee',0,0,50),
    deplacement:_deplPayload(_deplModeEdit || 'self'),
  },{...selected,effect,runes});
}

function _forgeKey(counts, resource, draft) {
  const key = recipeKey(_noyauIdsEdit,counts,resource);
  return draft ? JSON.stringify([key,draft.runeV2.effect,draft.actionMode,draft.portee,draft.cooldownTurns]) : key;
}

function _routeIssue(s) {
  const lib = _conditionsLibCache || [];
  const lookup = id => lib.find(c => c.id === id);
  const rule = runeWeaveIssue({...s,pm:_forgePrice(_runeCountsEdit,_editCostResId(),!!s.noyau).vm.pm},{
    matrices:getSpellMatricesCache(),limit:_forgeLimit(),
    stateCost:id => conditionSpellRunes(lookup(id)),light:_isLightSpell(s),
  });
  if (rule) return rule;
  const w = s.runeV2;
  if (w.balance && w.effect === 'summon') {
    return invocationAssignmentIssue(_spellLibrary(),s.invocation,_runeCounts(s).Invocation);
  }
  if (w.state && !lookup(w.state)) return 'L’état surveillé est introuvable.';
  if (w.state && !canWatchCondition(w,lookup(w.state))) return 'Cet état empêche le porteur de réagir. Surveille plutôt sa disparition.';
  if (w.condition && !canManipulateCondition(lookup(w.condition),w.effect)) return 'Choisis un état disponible pour ce sort.';
  if (w.effect === 'weaken' && s.afflictionMode === 'etat' && !s.afflictionEtatId) return 'Choisis un état à infliger.';
  if (runeEffect(s)?.enchants && !s.enchantEtatId) return 'Choisis un état à transmettre.';
  const states = runeEffect(s)?.enchants ? (s.enchantEtatIds || [s.enchantEtatId]).map(lookup)
    : w.effect === 'cleanse' ? [lookup(w.condition)]
      : w.effect === 'weaken' && s.afflictionMode === 'etat' ? [lookup(s.afflictionEtatId)] : [];
  const issue = runeStateIssue(s,states,conditionSpellRunes);
  if (issue) return issue;
  if (_runeCountsEdit.Sacrifice && (!getEnabledSpellResources().includes('pv') || _forgeOverride() === 0)) return 'Sacrifice exige un paiement en PV.';
  return '';
}

function _routeReady() {
  if (!_weave) return true;
  const issue = _routeIssue(_buildSortFromDOM());
  if (!issue) return true;
  showNotif(issue,'warning');
  _setForgePane('sheet');
  const field = document.getElementById(_weave.runes.length ? 'rv-route' : 'fc-recipe');
  field?.scrollIntoView({block:'nearest'});
  field?.focus({preventScroll:true});
  return false;
}

function _pickRoute(effect) {
  if (!_weave || !runePath(effect) || (effect === 'light' && !_lightCore())) return;
  const from = _weave.runes;
  const options = runePathsFor(from,getSpellMatricesCache(),_forgeLimit(),_lightCore());
  const path = options.find(p => p.id === effect);
  if (from.length && !path) return;
  const runes = from.length ? [...from,...path.missing] : pathRunes(effect);
  if (runes.length > _forgeLimit()) return;
  const next = runeWeave({ ..._weave,effect,runes });
  if (effect === 'dome' && !next.condition) next.condition = _domeFromSelection(runes);
  _recordRuneChange({counts:runeRanks(runes),weave:next});
  _forgeHint(null);
  document.getElementById('fc-effects')?.scrollTo({top:0});
}

function _tuneRoute(el) {
  if (!_weave) return;
  const key = el.dataset.field;
  const val = key === 'threshold' ? Number(el.value) : el.value;
  const next = { ..._weave,[key]:val };
  if (next.trigger === 'lost' && next.gate === 'state') next.gate = 'always';
  if (key === 'condition') {
    const state = _conditionsLibCache?.find(c => c.id === val);
    next.runes = runeConditionRank(next,conditionSpellRunes(state));
    if (next.runes.length > _forgeLimit()) {
      el.value = _weave.condition || '';
      showNotif('Pas assez d’emplacements pour cet état. Retire une autre rune.','info');
      return;
    }
  }
  _recordRuneChange({counts:runeRanks(next.runes),weave:runeWeave(next)});
  document.querySelector(`#rv-route [data-field="${key}"]`)?.focus({preventScroll:true});
}

function _domeFromSelection(runes) {
  const [id] = _collectEnchantEtatIds();
  const state = _conditionsLibCache?.find(c => c.id === id);
  return canManipulateCondition(state,'dome') && conditionSpellRunes(state) === runeRanks(runes).Enchantement ? id : '';
}

function _applyWeaveSettings() {
  const projection = forgeSpell({actionMode:_actionModeEdit},_weave);
  _sortTypesEdit = new Set(projection.types);
  _protModeEdit = projection.protectionMode;
  _protModesEdit = [];
  if (_weave.effect === 'move') _deplModeEdit ||= 'self';
  document.getElementById('s-prot-mode').value = _protModeEdit;
  document.getElementById('s-amp-mode').value = projection.ampMode;
  const aff = document.getElementById('s-affliction-mode');
  if (projection.afflictionMode === 'laceration') aff.value = 'laceration';
  else if (aff.value === 'laceration') aff.value = 'dot';
}

// Comparer les résultats possibles avec les vrais rangs de la composition,
// y compris les paliers définis par le MJ pour le noyau sélectionné.
function _routeHelp(s,id) {
  const ranks = runeRanks(s.runeV2.runes);
  switch (id) {
    case 'terrain': return `${terrainDuration(s.runeV2)} tours · Délimite les cases, sans dégâts ni soin. Le MJ arbitre l’effet.`;
    case 'wall': return `${terrainDuration(s.runeV2)} tours · Bloque la vue et le passage dans les cases occupées par le mur. Pose sur cases libres.`;
    case 'ground': return `${terrainDuration(s.runeV2)} tours · Une sauvegarde par tour pour chaque occupant, lanceur compris. Sortir annule l’état.`;
    case 'dome': return `${terrainDuration(s.runeV2)} tours · L’état s’applique sans jet dans la zone, même aux ennemis. Il cesse à la sortie. Amplification agrandit seulement la zone.`;
    case 'strike':
    case 'area': if (!ranks.Puissance) return 'Dégâts de base. Ajoute Puissance pour les augmenter.';
      break;
    case 'heal': if (!ranks.Vitalité) return 'Soin de base : 1d4 avant bonus. Ajoute Vitalité pour le renforcer.';
      break;
    case 'drain':
    case 'transfer': {
      const rate = Math.round(_calcDrainPct(s)*100);
      return id === 'drain' ? `Récupère ${rate} % des PV retirés à la cible.`
        : `Rends ${rate} % des PV retirés à l’allié le plus blessé à 3 cases de toi, sauf toi.`;
    }
    case 'double': return `Si tu touches, gagne +${ranks.Protection} CA pendant 2 tours. Non cumulable.`;
    case 'lacerate': return `Frappe et retire ${ranks.Affliction} CA à la cible pendant 2 tours.`;
    case 'guard': return `${_getSortCA({...s,ca:'',protectionMode:'ca'})}. Rend l’allié plus difficile à toucher.`;
    case 'resist': return `Réduit chaque coup de ${_calcSortReduction({...s,protectionMode:'reduction'}).value} dégâts, sans descendre sous 1.`;
    case 'weaken': if (ranks.Puissance) return `Si la cible rate sa sauvegarde (DD ${_calcAfflictionDD(s)}), elle subit ${_calcAfflictionDot(s)} dégâts par tour.`;
      break;
  }
  return runePath(id).help;
}

function _syncRoute(s) {
  const root = document.getElementById('rv-route');
  if (!root || !isRuneV2(s)) return;
  const path = runeEffect(s);
  const old = root.querySelector('.rv-possible');
  const lib = _conditionsLibCache || [];
  const ground = s.runeV2.effect === 'ground' && lib.find(c => c.id === s.runeV2.condition);
  const groundCheck = ground && groundSave(s.runeV2,ground);
  const dome = s.runeV2.effect === 'dome' && lib.find(c => c.id === s.runeV2.condition);
  const states = {
    ground:dome ? domeStateText(dome) : ground && `${statShort(groundCheck.stat)} DD ${groundCheck.dc} · ${ground.desc || ground.label}`,
    watch:lib.filter(c => canWatchCondition(s.runeV2,c)).map(c => [c.id,c.label || c.id]),
    alter:lib.filter(c => canManipulateCondition(c,s.runeV2.effect)).map(c => {
      const n = conditionSpellRunes(c);
      return [c.id,(c.label || c.id) + (n > 1 ? ` · ${n} runes` : '')];
    }),
  };
  root.hidden = !s.runeV2.runes.length;
  root.innerHTML = runeRoutePanel(s,{help:id => _routeHelp(s,id),matrices:getSpellMatricesCache(),limit:_forgeLimit(),states,light:_lightCore(),issue:_routeIssue(s)});
  const details = root.querySelector('.rv-possible');
  if (old?.open && details && old.dataset.effect === _weave.effect) details.open = true;
  if (details) details.dataset.effect = _weave.effect;
  const cls = document.getElementById('rv-type');
  if (cls) cls.textContent = path ? ({offensif:'Offensif',defensif:'Soutien',utilitaire:'Utilitaire'})[s.types[0]] : 'Forge II';
  document.getElementById('s-duree-base').closest('label').hidden = path?.kind === 'terrain' || (_weave.balance && !STATE.isAdmin) || !path || isRuneSpecial(s) || !_needsDureeBase(s);
  const save = document.getElementById('s-depl-save-dc');
  if (save) save.readOnly = !!_weave.balance && !STATE.isAdmin;
  const self = s.targetSelf && (isRuneSpecial(s) || ['move','conjure'].includes(_weave.effect));
  document.getElementById('s-portee').disabled = !!self;
  const recharge = document.getElementById('rv-recharge');
  recharge.min = _weave.effect === 'mana' ? 2 : 0;
  recharge.placeholder = _weave.effect === 'mana' ? '2' : '0';
}

function _weaveLines(s) {
  if (isRuneV2(s) && (!runeEffect(s) || isRuneSpecial(s))) return [];
  const lines = computeSheetLines(_sortSheetState(s));
  if (!isRuneV2(s)) return lines;
  const path = runeEffect(s);
  for (const l of lines) {
    if (['protMode','ampMode'].includes(l.segment?.key)) l.segment = null;
    if (l.id === 'affl' && l.segment) {
      if (_hasLaceration(s)) l.segment = null;
      else l.segment.opts = l.segment.opts.filter(([v]) => v !== 'laceration');
    }
    if (l.id === 'trig' && path.reaction) l.segment = null;
    if (l.id === 'prot' && ['double','mana'].includes(s.runeV2.effect)) l.override = null;
    if (l.id === 'prot' && ['heal','healEnchant','mana'].includes(s.runeV2.effect)) l.title = 'Vitalité';
    if (l.id === 'amp' && s.runeV2.effect === 'move') l.title = 'Mobilité';
    if (l.id === 'prot' && s.runeV2.effect === 'transfer') l.title = 'Transfusion';
    if (s.runeV2.balance) {
      if (l.id === 'regen') l.override = null;
      if (!STATE.isAdmin) {
        if (l.override?.fieldId) l.override = (l.override.statId || l.override.toucherId) ? { ...l.override,statOnly:true } : null;
        if (l.id === 'ench') l.slots = [];
      }
    }
  }
  return path.kind === 'summon' ? lines.filter(l => l.slot !== 'zone' && l.slot !== 'prot') : lines;
}

const RUNE_STARTS = {
  strike: { label:'Frapper', rune:'Puissance', type:'offensif', hint:'Un dé supplémentaire' },
  area:   { label:'Viser une zone', rune:'Amplification', type:'offensif', amp:'zone', hint:'Une ligne de trois cases' },
  heal:   { label:'Soigner', rune:'Protection', type:'defensif', protection:'soin', hint:'Rendre des PV' },
  guard:  { label:'Protéger', rune:'Protection', type:'defensif', protection:'ca', hint:'Renforcer la CA' },
  dot:    { label:'Affaiblir', rune:'Affliction', type:'utilitaire', affliction:'dot', hint:'Dégâts à chaque tour' },
  move:   { label:'Se déplacer', rune:'Amplification', type:'utilitaire', amp:'deplacement', hint:'Déplacement personnel' },
};

function _runeStartsHtml() {
  if (!_spellRuneLimit() && !STATE.isAdmin && !_itemEditCtx) return '<p>Ton personnage n’a pas encore débloqué de rune.</p>';
  if (_weave) return runeModels({
    matrices:getSpellMatricesCache(),limit:_forgeLimit(),light:_lightCore(),library:_runeHistory.library,
    price:(effect,runes) => _forgePrice(runeRanks(runes),_editCostResId(),true,{effect,runes}).label,
  });
  const items = Object.entries(RUNE_STARTS).map(([id, choice]) => {
    const rune = RUNE_META.find(r => r.nom === choice.rune);
    const price = _forgePrice({ [rune.nom]:1 }, _editCostResId(), true);
    return `<button type="button" class="fc-start" data-action="_runeStart" data-kind="${id}" style="--c:${rune.color}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${rune.path}"/></svg>
      <span><b>${choice.label}</b><small>${choice.hint}</small></span><em>${_esc(price.label)}</em>
    </button>`;
  }).join('');
  return `<p>Pars d’un modèle ou compose librement. Prix pour un noyau et une rune.</p>
    <div class="fc-starts">${items}</div>`;
}

function _runeStart(id) {
  const choice = RUNE_STARTS[id];
  if (!choice || runeTotal(_runeCountsEdit) || (!_spellRuneLimit() && !STATE.isAdmin && !_itemEditCtx)) return;
  const settings = _runeSettings();
  if (choice.protection) {
    settings.protection = choice.protection;
    settings.split = [];
  }
  if (choice.amp) {
    settings.amp = choice.amp;
    settings.depl = choice.amp === 'deplacement' ? 'self' : null;
  }
  if (choice.affliction) settings.affliction = choice.affliction;
  _recordRuneChange({ counts:{ [choice.rune]:1 }, types:[choice.type], settings });
  _forgeHint(null);
  if (!document.getElementById('s-noyau')?.value) {
    _setForgePane('compose');
    document.getElementById('cs-els')?.scrollIntoView({ block:'nearest' });
  }
}

function _runePlanHtml() {
  const rewind = (step, desc, path) => `<button type="button" class="fc-history" data-action="_runeTime" data-step="${step}"
    aria-label="${desc}" title="${desc}" disabled>
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>
  </button>`;
  return `<section class="fc-plan">
    <div class="zt">
      <h3>Composition</h3>
      <span class="fc-history-pair">
        ${_weave ? '<button type="button" class="fc-clear" data-action="_runeClear" hidden title="Retirer toutes les runes · annulable">Tout retirer</button>' : ''}
        ${rewind(-1, 'Annuler le dernier changement de runes', 'm7 4-4 4 4 4M3 8h9a4 4 0 0 1 0 8H8')}
        ${rewind(1, 'Rétablir le changement de runes', 'm13 4 4 4-4 4m4-4H8a4 4 0 0 0 0 8h4')}
      </span>
    </div>
    <div id="fc-recipe"></div>
  </section>`;
}

function _syncRunePlan(counts) {
  const root = document.getElementById('fc-recipe');
  if (!root) return;
  const { past, future, exchange } = _runeHistory;
  const clear = document.querySelector('.fc-plan .fc-clear');
  if (clear) clear.hidden = !runeTotal(counts);
  document.querySelectorAll('.fc-history').forEach(button => {
    button.disabled = !(button.dataset.step === '-1' ? past : future).length;
  });
  const selected = Object.entries(counts).filter(([name,n]) => n && runeMeta(name));
  const html = selected.map(([name, n]) => {
    const rune = runeMeta(name);
    return `<button type="button" class="fc-rank" data-action="_chooseExchange" data-nom="${name}"
      style="--c:${rune.color}" aria-pressed="${name === exchange}" title="Remplacer une rune ${name}">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${rune.path}"/></svg>
      ${name}${n > 1 ? ` <b>×${n}</b>` : ''}
    </button>`;
  }).join('');
  root.innerHTML = html
    ? `<div class="fc-ranks">${html}</div><p>Sélectionne une rune pour la remplacer.</p>`
    : (_sortEditIdx < 0 || _weave) && !runeTotal(counts) ? _runeStartsHtml() : '<p>Ajoute des runes depuis le catalogue.</p>';
  const bar = document.getElementById('fc-exchange');
  bar.hidden = !exchange;
  bar.innerHTML = exchange ? `<span>Remplacer <b>${_esc(exchange)}</b> par…</span>
    <button type="button" data-action="_chooseExchange">Annuler</button>` : '';
}

function _chooseExchange(name) {
  _runeHistory.exchange = name && _runeCountsEdit[name] && _runeHistory.exchange !== name ? name : '';
  _syncRuneGrid(_editCostResId());
  if (_runeHistory.exchange) {
    _setForgePane('compose');
    document.getElementById('fc-exchange')?.scrollIntoView({ block:'nearest' });
  }
  _forgeHint(null);
}

function _runeSettings() {
  return {
    protection:_protModeEdit, split:[..._protModesEdit],
    amp:document.getElementById('s-amp-mode')?.value || 'zone', depl:_deplModeEdit,
    affliction:document.getElementById('s-affliction-mode')?.value || 'dot',
  };
}

function _runeRecord(withModes) {
  return { weave:_weave, counts:{ ..._runeCountsEdit }, types:[..._sortTypesEdit], settings:withModes ? _runeSettings() : null };
}

function _recordRuneChange(next) {
  _runeHistory.past.push(_runeRecord(!!next.settings));
  if (_runeHistory.past.length > 50) _runeHistory.past.shift();
  _runeHistory.future.length = 0;
  _applyRunePlan(next);
}

function _runeTime(step) {
  const { past, future } = _runeHistory;
  const from = step < 0 ? past : future;
  const target = from.at(-1);
  if (!target) return;
  if (!STATE.isAdmin && !_itemEditCtx && runeTotal(target.counts) > _spellRuneLimit()) {
    showNotif('Cette composition dépasse la limite actuelle du personnage.', 'info');
    return;
  }
  (step < 0 ? future : past).push(_runeRecord(!!target.settings));
  _applyRunePlan(from.pop());
  _forgeHint(null);
}

function _applyRunePlan(next) {
  const previous = _runeCountsEdit;
  _runeHistory.exchange = '';
  _runeCountsEdit = next.counts;
  if (_weave) {
    const runes = _buildRunesFromCounts(next.counts);
    const effect = _nextRuneEffect(runes);
    const condition = effect === 'dome' && _weave.effect !== 'dome' ? _domeFromSelection(runes) : _weave.condition;
    _weave = next.weave || runeWeave({..._weave,effect,runes,condition});
    _applyWeaveSettings();
  } else _sortTypesEdit = new Set(next.types);
  if (next.settings) {
    const { protection, split, amp, depl, affliction } = next.settings;
    _protModeEdit = protection;
    _protModesEdit = [...split];
    _deplModeEdit = depl;
    document.getElementById('s-prot-mode').value = protection;
    document.getElementById('s-amp-mode').value = amp;
    document.getElementById('s-affliction-mode').value = affliction;
  }
  const changes = RUNE_META.map(r => r.nom).filter(name => previous[name] !== next.counts[name]);
  _syncTypeButtons();
  _refreshRunesSection(...changes);
}

function _renderRunesSection() {
  const old = LEGACY_RUNES.filter(key => _weave?.runes.includes(key));
  const families = old.length ? [...RUNE_FAMILIES,['Ancienne recette',old]] : RUNE_FAMILIES;
  const adjust = STATE.isAdmin && !_itemEditCtx ? `<div class="fc-quota" role="group" aria-label="Limite du personnage">
    <span>Limite</span>
    <button type="button" class="pr" data-action="_mjAdjRuneLimit" data-delta="-1" aria-label="Réduire la limite du personnage" title="Retirer une rune débloquée sur la fiche">−</button>
    <button type="button" class="pr" data-action="_mjAdjRuneLimit" data-delta="1" aria-label="Augmenter la limite du personnage" title="Débloquer une rune sur la fiche">+</button>
  </div>` : '';
  return `<div class="zt">
    <h3>Runes d’effet</h3><span class="fc-limit" id="fc-limit"></span>
    <span class="fc-meter" aria-hidden="true"><i></i></span>
    ${adjust}
  </div>
  <div id="fc-exchange" role="status" hidden></div>
  <div class="runes">${(_weave ? families.map(([title,keys],i) => [i,title,keys]) : Object.entries(RUNE_GROUPS)).map(([id,title,keys]) => `<section class="fc-family">
    <h4>${title}</h4>
    <div>${(keys ? keys.map(runeMeta) : RUNE_META.filter(r => !r.v2 && r.family === id)).map((r, i) => {
      const shortcut = RUNE_META.indexOf(r) + 1;
      return `<div class="rn" style="--c:${r.color}" data-nom="${r.nom}">
        <button type="button" class="rn-add" data-action="runeIncrement" data-nom="${r.nom}" aria-label="Ajouter ${r.nom}"
          ${shortcut > 0 && shortcut <= 9 ? `aria-keyshortcuts="${shortcut}"` : ''} aria-describedby="rn-${id}-${i}">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${r.path}"/></svg>
          <span class="rn-copy" id="rn-${id}-${i}">
            <span class="rn-top"><b class="rn-n">${r.nom}</b><span class="rn-cost"></span></span>
            <span class="rn-c">${r.effet}</span>
          </span>
          <span class="rn-p" aria-hidden="true">+</span>
        </button>
        <div class="rn-tools"><button type="button" class="rn-m" data-action="runeDecrement" data-nom="${r.nom}" aria-label="Retirer ${r.nom}">−</button><b class="rn-q"></b></div>
      </div>`;
    }).join('')}</div>
  </section>`).join('')}</div>`;
}

function _runeCaption(name,total) {
  const {effect} = _weave;
  const path = runePath(effect);
  if (path?.kind === 'terrain') {
    if (name === 'Durée') return '+1 tour · 4 tours maximum';
    if (name === 'Protection') return 'Rend la zone infranchissable';
    if (name === 'Affliction') return effect === 'ground' ? '+1 au DD de sauvegarde' : 'Applique un état dans la zone';
    if (name === 'Enchantement') return effect === 'dome' ? 'Rang selon la bénédiction' : 'Bénit les occupants de la zone';
  }
  if (name === 'Durée' && _runeCountsEdit.Concentration && effect !== 'reserve') return 'Prolonge après rupture du maintien';
  if (path?.seal) {
    if (name === 'Durée') return '+2 tours pour réagir';
    if (name === 'Amplification') return '+2 cases de rayon';
    if (name === 'Déclenchement') return 'Arme la réaction';
    if (name === 'Vitalité') return 'Soin à la réaction';
    if (name === 'Puissance') return 'Dégâts à la réaction';
  }
  if (effect === 'sentinel') {
    const stat = {Invocation:'Nombre de sentinelles',Puissance:'+1d4 par attaque',Protection:'+5 PV et +2 CA',Amplification:'Portée des sentinelles'};
    if (stat[name]) return stat[name];
  }
  if (effect === 'summon') {
    const boost = {Invocation:'+1 créature',Puissance:'+1 dé sur l’attaque de base',Protection:'+5 PV par créature',Chance:'+2 au toucher par créature',Amplification:'+3 cases par créature'};
    if (boost[name]) return boost[name];
  }
  if (effect === 'enchant') {
    const boost = {Chance:'Critique de l’allié',Puissance:'Dégâts accordés',Amplification:'Dôme ou bonus de portée / vitesse',Vitalité:'Soigne aussi la cible',Protection:'Protège aussi la cible'};
    if (boost[name]) return boost[name];
  }
  if (name === 'Déclenchement' && path?.reaction) return 'Débloque cette réaction';
  if (effect === 'reserve' && name === 'Concentration') return 'Met le sort en réserve';
  if (effect === 'mana' && name === 'Vitalité') return '+1d4 PM avant plafond';
  if (effect === 'regen' && name === 'Vitalité') return 'Soins à chaque tour';
  if (effect === 'double' && name === 'Protection') return 'CA gagnée en touchant';
  if (['drain','transfer'].includes(effect) && name === 'Protection') return 'Part des dégâts convertie en soin';
  if (['spread','returnState'].includes(effect) && name === (effect === 'spread' ? 'Affliction' : 'Altération')) return 'Difficulté de la sauvegarde';
  return ({
    Concentration: !total ? 'Éclaire avec ce noyau lumineux' : 'Maintien du sort',
    Protection:'Armure ou réduction de dégâts', Amplification:'Étend une zone ou un rayon',
    Déclenchement:'Action bonus ou réaction', Dispersion:'Une cible ou une zone de plus',
  })[name];
}

function _syncRuneGrid(resource) {
  const section = document.getElementById('cs-runes-section');
  if (!section) return;
  const counts = _runeCountsEdit || {};
  const total = runeTotal(counts), limit = _spellRuneLimit();
  const badge = section.querySelector('#fc-limit');
  if (!badge) return;
  const res = spellCostRes({costResource:resource});
  badge.textContent = _itemEditCtx ? plural(total,'rune') : `${total} / ${limit}${total > limit ? ' · hors limite' : ''}`;
  badge.classList.toggle('over', total > limit && !_itemEditCtx);
  section.querySelector('.fc-meter').hidden = !!_itemEditCtx;
  section.querySelector('.fc-meter i').style.width = Math.min(100,total * 100 / Math.max(limit,1)) + '%';
  section.querySelectorAll('.rn').forEach(row => {
    const name = row.dataset.nom;
    const count = counts[name] || 0;
    const reason = _runeLock(name);
    row.hidden = !!_weave && !count && !!reason;
    const blocked = !!reason || (!_itemEditCtx && !STATE.isAdmin && total - (_runeHistory.exchange ? 1 : 0) >= limit);
    const add = row.querySelector('.rn-add');
    row.classList.toggle('on', count > 0);
    row.classList.toggle('dis', blocked);
    add.setAttribute('aria-disabled', String(blocked));
    const action = _runeHistory.exchange ? 'Remplacer ' + _runeHistory.exchange + ' par ' : 'Ajouter ';
    add.setAttribute('aria-label', `${action}${name} · ${plural(count,'rune')} sélectionnée${count > 1 ? 's' : ''}`);
    add.querySelector('.rn-p').textContent = reason ? '–' : _runeHistory.exchange ? '⇄' : '+';
    const routes = _weave && !_runeHistory.exchange && !reason && runeAddition(_weave,name,getSpellMatricesCache(),_lightCore());
    const help = routes?.length ? 'Devient : ' + routes.join(' ou ') : _weave && _runeCaption(name,total);
    row.querySelector('.rn-c').textContent = (_weave ? '' : reason) || help || RUNE_META.find(r => r.nom === name)?.effet || '';
    if (_weave) add.title = reason || '';
    row.querySelector('.rn-tools').hidden = !count;
    if (_weave && count) {
      const minus = row.querySelector('.rn-m');
      const required = !_nextRune(name,-1);
      minus.setAttribute('aria-disabled',String(required));
      minus.title = required ? 'Cette rune est nécessaire aux autres' : 'Retirer une rune';
    }
    row.querySelector('.rn-q').textContent = count || '';
    const next = nextRunePrice(name, resource, count);
    row.querySelector('.rn-cost').textContent = resource === 'none' || reason ? '' : `${next} ${res.label}`;
    row.querySelector('.rn-cost').classList.toggle('is-tier', next > spellRuneCost(name,resource));
  });
  if (_weave) section.querySelectorAll('.fc-family').forEach(group => {
    group.hidden = !group.querySelector('.rn:not([hidden])');
  });
  _syncRunePlan(counts);
  const core = document.getElementById('fc-core-cost');
  if (core) core.textContent = resource === 'none' ? '' : `${spellRuneCost('__noyau',resource)} ${res.label}`;
}

// Rend les éléments (noyaux) en chips de flux (maquette .els/.el). 1er = noyau.
function _renderSpellElements(noyaux = []) {
  if (!noyaux.length) return '<div class="rez-none">Aucun élément accessible. Demande au MJ d’en débloquer un.</div>';
  return noyaux.map(n => {
    const on   = _noyauIdsEdit.includes(n.id);
    const pri  = _noyauIdsEdit[0] === n.id;
    const lock = !!n.locked && !on;   // verrouillé mais non sélectionné = non ajoutable
    const attrs = lock
      ? `aria-disabled="true" title="Élément non débloqué sur ta fiche"`
      : `data-action="selectNoyau" data-noyau-label="${_esc(n.label + ' ' + n.icon)}" data-noyau-color="${_esc(n.color)}" title="${n.locked ? 'Élément retiré de ta fiche — clique pour le retirer' : 'Choisir ' + _esc(n.label)}"`;
    return `<button type="button" class="el${on ? ' on' : ''}${pri ? ' pri' : ''}${lock ? ' lk' : ''}" style="--c:${_esc(n.color)}"
      data-noyau-id="${_esc(n.id)}" aria-pressed="${on}" ${attrs}>${_esc(n.icon)} ${_esc(n.label)}</button>`;
  }).join('');
}

// Re-synchronise les classes on/pri des chips d'éléments depuis _noyauIdsEdit
// (appelé après selectNoyau, sans reconstruire toute la liste).
function _syncElementChips() {
  document.querySelectorAll('.cs-forge2 .els .el[data-noyau-id]').forEach(chip => {
    const id = chip.dataset.noyauId;
    chip.setAttribute('aria-pressed',String(_noyauIdsEdit.includes(id)));
    chip.classList.toggle('on', _noyauIdsEdit.includes(id));
    chip.classList.toggle('pri', _noyauIdsEdit[0] === id);
  });
  const primary = document.getElementById('fc-core');
  if (!primary) return;
  const name = document.getElementById('fc-core-name');
  const many = _noyauIdsEdit.length > 1;
  primary.hidden = !many;
  const elements = new Map([...document.querySelectorAll('#cs-els .el')].map(el => [el.dataset.noyauId, el.textContent.trim()]));
  name.textContent = many ? 'Noyau' : _noyauIdsEdit[0] ? 'Noyau : ' + (elements.get(_noyauIdsEdit[0]) || _noyauIdsEdit[0]) : 'Choisis un noyau';
  if (many) {
    const ids = JSON.stringify(_noyauIdsEdit);
    if (primary.dataset.ids !== ids) {
      primary.replaceChildren(..._noyauIdsEdit.map(id => new Option(elements.get(id) || id, id)));
      primary.dataset.ids = ids;
    }
    primary.value = _noyauIdsEdit[0];
  }
}

function _changeCore(id) {
  if (!_noyauIdsEdit.includes(id)) return;
  _noyauIdsEdit = [id, ..._noyauIdsEdit.filter(other => other !== id)];
  _writePrimaryCore();
}

// ══════════════════════════════════════════════════════════════════════════════
// LA RÉSONANCE — circuit de combos vivant dans la forge
// La VÉRITÉ de l'activation reste _activeCombos()/SORT_COMBOS (spells-calc.js) +
// la config MJ (getComboConfig). Ce catalogue ne fait que (a) décrire chaque recette
// et (b) détecter la PROXIMITÉ ("en approche") — notion absente du moteur, dont le
// detect() est binaire. On n'invente aucune règle : on met en scène celles qui existent.
// ══════════════════════════════════════════════════════════════════════════════
const RESONANCE_CATALOG = [
  { id:'bouclier_reactif', icon:'🛡️', color:'#22c38e', name:'Bouclier réactif',
    effet:'Annule 1 attaque entrante',
    ingredients:(ct,s)=>[
      { label:'Réaction',    ok:(ct.Réaction||0)>0 },
      { label:'Protection',  ok:(ct.Protection||0)>0 },
      { label:'mode CA',     ok:(s.protectionMode||'ca')==='ca' },
    ] },
  { id:'drain', icon:'🩸', color:'#ff6b6b', name:'Drain personnel',
    effet:'Vol de vie sur les dégâts infligés',
    ingredients:(ct,s)=>[
      { label:'Type offensif', ok:_getSortTypes(s).includes('offensif') },
      { label:'Protection',    ok:(ct.Protection||0)>0 },
    ] },
  { id:'regeneration', icon:'💚', color:'#22c38e', name:'Régénération',
    effet:'Soin sur la durée à un allié',
    ingredients:(ct)=>[
      { label:'Protection', ok:(ct.Protection||0)>0 },
      { label:'Affliction', ok:(ct.Affliction||0)>0 },
    ],
    blockers:(ct,s)=>[
      ...((ct.Invocation||0)>0 ? ['Invocation (→ Sentinelle)'] : []),
      ...(s.afflictionMode==='laceration' ? ['mode Lacération'] : []),
    ] },
  { id:'arme_invoquee', icon:'⚔️', color:'#e8b84b', name:'Arme invoquée',
    effet:'Invoque une arme élémentaire',
    ingredients:(ct)=>[
      { label:'Enchantement', ok:(ct.Enchantement||0)>0 },
      { label:'Invocation',   ok:(ct.Invocation||0)>0 },
    ] },
  { id:'sentinelle', icon:'🪤', color:'#a16207', name:'Sentinelle / Piège',
    effet:'Invoque une sentinelle stationnaire',
    ingredients:(ct)=>[
      { label:'Affliction', ok:(ct.Affliction||0)>0 },
      { label:'Invocation', ok:(ct.Invocation||0)>0 },
    ] },
  { id:'coup_chance', icon:'🍀', color:'#facc15', name:'Coup de chance',
    effet:'Relance automatique du prochain échec',
    ingredients:(ct)=>[
      { label:'Chance',   ok:(ct.Chance||0)>0 },
      { label:'Réaction', ok:(ct.Réaction||0)>0 },
    ] },
  { id:'sort_suspendu', icon:'🔮', color:'#a855f7', name:'Sort suspendu',
    effet:'Sort stocké, déclenché hors-tour',
    ingredients:(ct)=>[
      { label:'Concentration', ok:(ct.Concentration||0)>0 },
      { label:'Réaction',      ok:(ct.Réaction||0)>0 },
    ],
    blockers:(ct)=>[
      ...((ct.Affliction||0)>0   ? ['Affliction']   : []),
      ...((ct.Enchantement||0)>0 ? ['Enchantement'] : []),
      ...((ct.Invocation||0)>0   ? ['Invocation']   : []),
    ] },
  { id:'canalise_persistant', icon:'🧠', color:'#06b6d4', name:'Sort canalisé persistant',
    effet:'Tient tant que la concentration tient',
    ingredients:(ct)=>[
      { label:'Durée',         ok:(ct.Durée||0)>0 },
      { label:'Concentration', ok:(ct.Concentration||0)>0 },
    ],
    blockers:(ct)=>((ct.Réaction||0)>0 ? ['Réaction (→ Sort suspendu)'] : []) },
];

// Combos allumés au rendu précédent → sert à n'animer QUE les nouveaux (pas de
// flash à chaque frappe pour un combo déjà actif). Réinitialisé à l'ouverture.
let _rezPrevLit = new Set();

/** Rend le circuit de Résonance depuis l'état courant de la forge. */
function _renderResonance(s) {
  const counts    = _runeCounts(s);
  const activeMap = new Map(_activeCombos(s).map(co => [co.id, co]));
  const matrices  = getSpellMatricesCache();

  const lit = [];
  const near = [];
  RESONANCE_CATALOG.forEach(entry => {
    if (activeMap.has(entry.id)) {
      const a = activeMap.get(entry.id);
      lit.push({ entry, name: a.name || entry.name, detail: a.detail || entry.effet });
      return;
    }
    let cfg; try { cfg = getComboConfig(matrices, entry.id); } catch { cfg = null; }
    if (cfg && cfg.enabled === false) return;   // MJ a désactivé ce combo → aucun teaser
    const ings     = entry.ingredients(counts, s) || [];
    const blockers = entry.blockers ? (entry.blockers(counts, s) || []) : [];
    const have     = ings.filter(i => i.ok).length;
    const ratio    = ings.length ? have / ings.length : 0;
    // "En approche" : au moins la moitié des ingrédients réunis → on révèle la piste.
    if (have > 0 && ratio >= 0.5) near.push({ entry, name: (cfg && cfg.name) || entry.name, ings, blockers, ratio });
  });
  near.sort((a, b) => b.ratio - a.ratio);
  const nearShown = near.slice(0, 3);

  // Maquette : pastilles allumées (.rz.lit) + en approche (.rz.nr) dans .rez (flex).
  const litHtml = lit.map(l => {
    const isNew = !_rezPrevLit.has(l.entry.id);
    return `<div class="rz lit${isNew ? ' is-new' : ''}" style="--c:${l.entry.color}">${l.entry.icon} <b>${_esc(l.name)}</b><s>${_esc(l.detail)}</s></div>`;
  }).join('');

  const nearHtml = nearShown.map(n => {
    const chips = n.ings.map(i => `<u class="${i.ok ? 'ok' : ''}">${i.ok ? '✓' : '○'} ${_esc(i.label)}</u>`).join('');
    const blk = n.blockers.length ? `<s style="color:var(--amber)">⚠ ${n.blockers.map(b => _esc(b)).join(', ')}</s>` : '';
    return `<div class="rz nr" style="--c:${n.entry.color}">${n.entry.icon} <b>${_esc(n.name)}</b><span class="rz-g">${chips}</span>${blk}</div>`;
  }).join('');

  _rezPrevLit = new Set(lit.map(l => l.entry.id));

  if (!lit.length && !nearShown.length) {
    return '<div class="rez-none">Ajoute des runes pour voir les combinaisons disponibles.</div>';
  }
  return `${litHtml}${nearHtml}`;
}

// Même tarif dans le récapitulatif, la comparaison et la sauvegarde.
// La réduction est liée à la tenue actuelle : on ne la stocke jamais dans le sort.
function _forgeOverride() {
  const raw = document.getElementById('s-pm-override')?.value;
  const n = parseInt(raw);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function _forgePrice(counts, costResource, hasCore, chosen = _weave) {
  const projection = chosen && _pricingDraft(counts, costResource, hasCore, chosen);
  const quote = projection && spellRuneQuote(projection);
  if (quote) costResource = quote.resource;
  const { parts, total:base } = compositionCosts(hasCore, counts, costResource);
  const tariff = quote ? quote.total : base;
  const old = _runeHistory.savedPrice;
  const kept = old && old.pm !== tariff && hasCore === old.hasCore
    && _forgeKey(counts,costResource,projection) === old.recipe;
  const total = kept ? old.pm : tariff;
  const pmOverride = costResource === 'none' ? null : _forgeOverride();
  const vm = spellVM({ pm:total, pmOverride, costResource }, _forgePmDelta());
  return { quote,parts, total, kept, tariff, pmOverride, vm, label:costResource === 'none' ? 'Gratuit' : `${vm.pm} ${vm.resLabel}` };
}

function _renderPmBreakdown({ quote,parts, kept, tariff, total, pmOverride, vm }) {
  if (vm.resource === 'none') return 'Aucune ressource dépensée au lancement.';
  if (!parts.length && pmOverride == null) return 'Choisis un élément pour définir le noyau.';
  const sum = kept
    ? [`<span>Coût conservé : <b>${total}</b></span><span>Si la recette change, le barème actuel s’applique (${tariff} pour ces runes).</span>`]
    : parts.map(p => `<span>${_esc(p.name)}${p.n > 1 ? ` ×${p.n}` : ''} : <b>${p.cost}</b>${p.cost > p.n * p.unit ? ' (paliers)' : ''}</span>`);
  if (quote?.charges.length && !kept) {
    for (const {label,percent} of quote.charges) sum.push(`<span class="rv-rate">${_esc(label)} <b>${percent > 0 ? '+' : ''}${percent} %</b></span>`);
  }
  if (pmOverride != null) sum.push(`<span class="fc-forced">Coût MJ <b>${pmOverride}</b></span>`);
  if (vm.costDelta) sum.push(`<span class="fc-discount">Tenue <b>${vm.costDelta < 0 ? '−' : '+'}${Math.abs(vm.costDelta)}</b></span>`);
  return sum.join('');
}

// Delta de coût du set d'armure du lanceur (même source que la liste et la fiche).
// Les actions d'objet éditées dans la forge n'en bénéficient pas ici.
function _forgePmDelta() {
  if (_itemEditCtx) return 0;
  const c = _getCurrentSpellChar();
  return c ? (getArmorSetData(c)?.modifiers?.spellPmDelta || 0) : 0;
}

function _classicInt(id, fallback = 0, min = 0, max = 999) {
  const value = parseInt(document.getElementById(id)?.value);
  return Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
}

function _isClassicFormulaValid(value) {
  return /^\s*(?:\d+d\d+|\d+)(?:\s*[+-]\s*\d+)?\s*$/i.test(String(value || ''));
}

function _classicSelectOptions(options, selected) {
  return options.map(([value, label]) => `<option value="${_esc(value)}" ${value === selected ? 'selected' : ''}>${_esc(label)}</option>`).join('');
}

function _invocationIdsFromDOM(classic = false) {
  const name = classic ? 's-classic-invocation-id' : 's-invocation-id';
  return [...document.querySelectorAll(`input[name="${name}"]:checked`)]
    .map(input => input.value)
    .filter(Boolean);
}

function _invocationModeFromDOM(classic = false, fallback = 'all') {
  const id = classic ? 's-classic-invocation-mode' : 's-invocation-mode';
  const mode = document.getElementById(id)?.value;
  if (!classic && mode === 'spirit') return 'spirit';
  return mode === 'selected' ? 'selected' : (mode === 'all' ? 'all' : fallback);
}

function _validateInvocationAssignment(classic = false) {
  const section = document.getElementById(classic ? 's-classic-invocation-section' : 's-invocation-section');
  if (!section || section.style.display === 'none') return true;
  if (_invocationModeFromDOM(classic) !== 'selected' || _invocationIdsFromDOM(classic).length) return true;
  if (!classic) {
    _setForgePane('sheet');
    _sortTunedEdit.add('inv');
    _updateSortPreview();
  }
  showNotif('Sélectionne au moins une invocation autorisée, ou choisis « Toutes ».', 'warning');
  section?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  section?.querySelector('.spell-inv-mode-btn[data-mode="selected"]')?.focus();
  return false;
}

function _buildClassicSortFromDOM(idx = -1, prevList = []) {
  const prev = idx >= 0 ? (prevList[idx] || {}) : {};
  const effectKind = document.getElementById('s-classic-effect')?.value || 'damage';
  const target = effectKind === 'summon'
    ? 'any'
    : (document.getElementById('s-classic-target')?.value || (effectKind === 'heal' ? 'ally' : 'enemy'));
  const stateEnabled = effectKind !== 'summon' && !!document.getElementById('s-classic-state-enabled')?.checked;
  const stateId = stateEnabled ? (document.getElementById('s-classic-state')?.value || '') : '';
  const stateMeta = stateId ? _conditionsLibCache?.find(condition => condition.id === stateId) : null;
  const zoneEnabled = effectKind !== 'summon' && target !== 'self' && !!document.getElementById('s-classic-zone-enabled')?.checked;
  const elementId = document.getElementById('s-classic-element')?.value || '';
  const element = _classicDamageTypes.find(type => type.id === elementId);
  const duration = _classicInt('s-classic-duration', 0, 0, 99);
  const pm = _classicInt('s-classic-pm', 0, 0, 99);
  const types = effectKind === 'damage' ? ['offensif']
    : effectKind === 'heal' ? ['defensif'] : ['utilitaire'];
  const invCount = _classicInt('s-classic-invocation-count', 1, 1, 12);
  const previousSelection = normalizeInvocationSelection(prev.invocation);
  const invMode = effectKind === 'summon' ? _invocationModeFromDOM(true, previousSelection.mode) : 'all';
  const invIds = effectKind === 'summon' ? _invocationIdsFromDOM(true) : [];
  const hostileState = stateId && target === 'enemy';
  const friendlyState = stateId && (target === 'ally' || target === 'self');
  const previousValidation = _sortValidationState(prev);
  const validation = STATE.isAdmin
    ? (document.getElementById('s-classic-validation')?.value || 'pending')
    : previousValidation;
  const alwaysPrepared = !_itemEditCtx && STATE.isAdmin
    ? !!document.getElementById('s-classic-always-prepared')?.checked
    : !!prev.alwaysPrepared;
  return {
    designMode: 'classic',
    classicFormulaFinal: true,
    ...readSpellArt(),
    icon: (document.getElementById('s-classic-icon')?.value || '').trim() || '✦',
    nom: (document.getElementById('s-nom')?.value || '').trim(),
    catId: document.getElementById('s-classic-catid')?.value || '',
    effet: (document.getElementById('s-classic-description')?.value || '').trim(),
    types,
    typeSoin: effectKind === 'heal',
    classicEffect: effectKind,
    classicTarget: target,
    targetSelf: target === 'self',
    degats: effectKind === 'damage' ? (document.getElementById('s-classic-formula')?.value || '').trim() : '',
    soin: effectKind === 'heal' ? (document.getElementById('s-classic-formula')?.value || '').trim() : '',
    protectionMode: effectKind === 'heal' ? 'soin' : 'ca',
    toucherStat: effectKind === 'damage' ? (document.getElementById('s-classic-touch-stat')?.value || '') : 'none',
    degatsStat: effectKind === 'utility'
      ? 'none'
      : (document.getElementById('s-classic-effect-stat')?.value || 'none'),
    noyau: element ? `${element.label} ${element.icon || ''}`.trim() : '',
    noyauTypeId: elementId || null,
    noyauTypeIds: elementId ? [elementId] : [],
    runes: [],
    actionMode: document.getElementById('s-classic-action')?.value || 'action',
    pm,
    pmOverride: null,
    costResource: (() => { const v = document.getElementById('s-classic-cost-resource')?.value || 'pm'; return SPELL_COST_RESOURCES.some(r => r.id === v) ? v : 'pm'; })(),
    consumable: _readConsumableFromDOM(),
    portee: target === 'self' ? 0 : _classicInt('s-classic-range', 1, 0, 99),
    zoneW: zoneEnabled ? _classicInt('s-classic-zone-w', 1, 1, 50) : null,
    zoneH: zoneEnabled ? _classicInt('s-classic-zone-h', 1, 1, 50) : null,
    zoneShape: zoneEnabled ? (document.getElementById('s-classic-zone-shape')?.value || 'rect') : 'rect',
    dureeBase: duration,
    classicDuration: duration,
    cooldownTurns: _classicInt('s-classic-cooldown', 0, 0, 99),
    classicStateId: stateId || null,
    classicStateLabel: stateId ? (stateMeta?.label || prev.classicStateLabel || stateId) : null,
    classicStateIcon: stateId ? (stateMeta?.icon || prev.classicStateIcon || '') : null,
    classicStateDC: hostileState ? _classicInt('s-classic-state-dc', 11, 1, 40) : null,
    classicStateSaveStat: hostileState ? (document.getElementById('s-classic-state-stat')?.value || 'sagesse') : null,
    enchantMode: friendlyState ? 'etat' : null,
    enchantEtatId: friendlyState ? stateId : null,
    enchantEtatIds: friendlyState ? [stateId] : [],
    afflictionMode: hostileState ? 'etat' : null,
    afflictionEtatId: hostileState ? stateId : null,
    afflictionSaveStat: hostileState ? (document.getElementById('s-classic-state-stat')?.value || 'sagesse') : '',
    invocation: effectKind === 'summon'
      ? {
          ...(prev.invocation || {}),
          mode: invMode,
          ids: invIds,
          max: invCount,
          stats: prev.invocation?.stats || null,
          actions: Array.isArray(prev.invocation?.actions) ? prev.invocation.actions : [],
          image: prev.invocation?.image || '',
        }
      : null,
    applyArmorSetBonuses: _readArmorSetBonusesChoice(prev),
    countInStats: _readSpellStatsChoice(prev),
    mjAutoHit: !!document.getElementById('s-classic-auto-hit')?.checked,
    mjAlwaysMax: STATE.isAdmin
      ? !!document.getElementById('s-classic-always-max')?.checked
      : !!prev.mjAlwaysMax,
    mjNotes: STATE.isAdmin
      ? (document.getElementById('s-classic-mj-notes')?.value || '').trim()
      : (prev.mjNotes || ''),
    mjValidation: validation,
    mjValidated: validation === 'ok',
    alwaysPrepared,
    actif: alwaysPrepared && validation === 'ok' ? true : (idx >= 0 ? !!prev.actif : false),
    id: prev.id || null,
  };
}

function _refreshClassicSpellForm() {
  const effect = document.getElementById('s-classic-effect')?.value || 'damage';
  const target = document.getElementById('s-classic-target')?.value || 'enemy';
  const stateOn = !!document.getElementById('s-classic-state-enabled')?.checked;
  const zoneOn = target !== 'self' && !!document.getElementById('s-classic-zone-enabled')?.checked;
  const isSummon = effect === 'summon';
  const formula = document.getElementById('s-classic-formula-group');
  if (formula) formula.style.display = (effect === 'utility' || isSummon) ? 'none' : '';
  const effectStat = document.getElementById('s-classic-effect-stat-group');
  if (effectStat) effectStat.style.display = (effect === 'utility' || isSummon) ? 'none' : '';
  const formulaLabel = document.getElementById('s-classic-formula-label');
  if (formulaLabel) formulaLabel.textContent = effect === 'heal' ? 'Formule de soin' : 'Formule de dégâts';
  const touch = document.getElementById('s-classic-touch-group');
  if (touch) touch.style.display = effect === 'damage' ? '' : 'none';
  const autoHit = document.getElementById('s-classic-auto-hit-group');
  // Réussite automatique pertinente pour Dégâts (pas de jet de toucher) ET Soin
  // (évite l'échec critique qui gaspille une potion). Inutile pour utilitaire/invocation.
  if (autoHit) autoHit.style.display = (effect === 'damage' || effect === 'heal') ? '' : 'none';
  const state = document.getElementById('s-classic-state-fields');
  if (state) state.style.display = stateOn ? '' : 'none';
  const save = document.getElementById('s-classic-save-fields');
  if (save) save.style.display = stateOn && target === 'enemy' ? '' : 'none';
  const zone = document.getElementById('s-classic-zone-fields');
  if (zone) zone.style.display = (zoneOn && !isSummon) ? '' : 'none';
  const zoneToggle = document.getElementById('s-classic-zone-toggle');
  if (zoneToggle) zoneToggle.style.display = (target === 'self' || isSummon) ? 'none' : '';
  const stateSection = document.getElementById('s-classic-state-section');
  if (stateSection) stateSection.style.display = isSummon ? 'none' : '';
  const targetGroup = document.getElementById('s-classic-target-group');
  if (targetGroup) targetGroup.style.display = isSummon ? 'none' : '';
  const invocationSection = document.getElementById('s-classic-invocation-section');
  if (invocationSection) invocationSection.style.display = isSummon ? '' : 'none';
  document.querySelectorAll('.classic-inv-card').forEach(card => card.classList.toggle('is-on', !!card.querySelector('input[type="checkbox"]')?.checked));
  const range = document.getElementById('s-classic-range');
  if (range) range.disabled = target === 'self' && !isSummon;

  const costResId = document.getElementById('s-classic-cost-resource')?.value || 'pm';
  const pmUnit = document.getElementById('s-classic-pm-unit');
  if (pmUnit) pmUnit.textContent = spellCostRes({ costResource: costResId }).label;

  const preview = document.getElementById('s-classic-preview');
  if (preview) {
    const spell = _buildClassicSortFromDOM();
    const condition = spell.classicStateId ? _conditionsLibCache?.find(item => item.id === spell.classicStateId) : null;
    const action = { action:'Action', action_bonus:'Action Bonus', reaction:'Réaction' }[spell.actionMode] || 'Action';
    const effectText = spell.classicEffect === 'damage' ? `⚔️ ${spell.degats || 'Formule manquante'}`
      : spell.classicEffect === 'heal' ? `💚 ${spell.soin || 'Formule manquante'}`
        : spell.classicEffect === 'summon' ? `🐾 ${spell.invocation?.max || 1} invocation${(spell.invocation?.max || 1) > 1 ? 's' : ''}`
          : `✨ ${spell.effet || 'Effet utilitaire'}`;
    const zoneText = spell.zoneW && spell.zoneH
      ? ` · zone ${spell.zoneW}×${spell.zoneH}` : '';
    preview.innerHTML = `
      <div><strong>${_esc(action)}</strong><span>${_esc(spellCostText(spell))}</span></div>
      <p>${_esc(effectText)}</p>
      <small>Portée ${plural(spell.portee, 'case')}${_esc(zoneText)}${spell.classicDuration ? ` · ${plural(spell.classicDuration, 'tour')}` : ' · instantané'}</small>
      ${condition ? `<small>${_esc(`${condition.icon || ''} ${condition.label}`)}${spell.classicStateDC ? ` · JS ${_esc(spell.classicStateSaveStat)} DD ${spell.classicStateDC}` : ''}</small>` : ''}
      ${spell.classicEffect === 'summon' ? `<small>${spell.invocation?.mode === 'selected' ? `${plural(spell.invocation.ids.length, 'invocation')} autorisée${spell.invocation.ids.length > 1 ? 's' : ''}` : 'Toutes les invocations autorisées'}</small>` : ''}
      ${spell.cooldownTurns ? `<small>Recharge : ${plural(spell.cooldownTurns, 'tour')}</small>` : ''}`;
  }
}

async function _populateClassicStateSelect(savedId = '', { preserveUnsupported = true } = {}) {
  const select = document.getElementById('s-classic-state');
  if (!select) return;
  const conditions = await _loadAllConditions();
  const target = document.getElementById('s-classic-target')?.value || 'enemy';
  const usage = target === 'ally' || target === 'self' ? 'enchantment' : 'affliction';
  const filtered = target === 'any'
    ? conditions
    : conditions.filter(condition => _conditionSupportsSpellUsage(condition, usage)
      || (preserveUnsupported && condition.id === savedId));
  select.innerHTML = '<option value="">— Choisir un état —</option>'
    + filtered.map(condition => `<option value="${_esc(condition.id)}" title="${_esc(condition.desc || '')}" ${condition.id === savedId ? 'selected' : ''}>${_esc(`${condition.icon || ''} ${condition.label}`)}</option>`).join('');
  _updateEtatDesc(select);
  _refreshClassicSpellForm();
}

async function _classicTargetChanged() {
  const savedId = document.getElementById('s-classic-state')?.value || '';
  await _populateClassicStateSelect(savedId, { preserveUnsupported: false });
  _refreshClassicSpellForm();
}

function _classicStateChanged() {
  const id = document.getElementById('s-classic-state')?.value || '';
  _updateEtatDesc(document.getElementById('s-classic-state'));
  const condition = id ? _conditionsLibCache?.find(item => item.id === id) : null;
  if (condition && document.getElementById('s-classic-target')?.value === 'enemy') {
    const stat = document.getElementById('s-classic-state-stat');
    const dc = document.getElementById('s-classic-state-dc');
    if (stat && condition.defaultSaveStat) stat.value = condition.defaultSaveStat;
    if (dc) dc.value = condition.defaultDC ?? 11;
  }
  _refreshClassicSpellForm();
}

function _spellLibrary() {
  const list = _modalChar()?.invocations;
  return Array.isArray(list) ? list.filter(iv => iv?.id) : [];
}

function _renderInvocationAssignment(invocation = {}, { classic = false } = {}) {
  const invs = _spellLibrary();
  const autonomous = !classic && !!_weave?.balance;
  const selection = normalizeInvocationSelection(autonomous && !invocation.mode
    ? { mode:'spirit' } : invocation);
  const selected = new Set(selection.ids);
  const prefix = classic ? 's-classic-invocation' : 's-invocation';
  const target = classic ? 'classic' : 'rune';
  const validCount = selection.ids.filter(id => invs.some(iv => String(iv.id) === id)).length;
  const cards = invs.map(iv => {
      const checked = selected.has(String(iv.id));
      const hpTxt = (iv.currentHp != null && iv.stats?.pv != null && parseInt(iv.currentHp) < parseInt(iv.stats.pv))
        ? `${iv.currentHp}/${iv.stats.pv}` : (iv.stats?.pv ?? '?');
      return `<label class="classic-inv-card ${checked ? 'is-on' : ''}">
        <input type="checkbox" name="${prefix}-id" value="${_esc(iv.id)}" data-change="_refreshInvocationAssignment" ${checked ? 'checked' : ''}>
        <span class="classic-inv-portrait">${iv.image ? `<img src="${iv.image}" alt="">` : '🐾'}</span>
        <span class="classic-inv-body">
          <b>${_esc(iv.nom || 'Invocation')}</b>
          <small>❤️ ${hpTxt} · 🛡️ ${iv.stats?.ca ?? 10} · ⚔️ ${_esc(iv.stats?.attaque || '1d4 +2')}</small>
        </span>
      </label>`;
    }).join('');
  return `<div class="spell-inv-assignment" data-inv-assignment="${target}">
    <input type="hidden" id="${prefix}-mode" data-inv-mode value="${selection.mode}">
    <div class="spell-inv-scope${autonomous ? ' rv-inv-source' : ''}" role="group" aria-label="Invocations autorisées">
      ${autonomous ? `<button type="button" class="spell-inv-mode-btn ${selection.mode === 'spirit' ? 'is-on' : ''}" data-action="_setInvocationAssignmentMode" data-mode="spirit" data-target="rune" aria-pressed="${selection.mode === 'spirit'}">
        <b>Esprit</b><small>Profil autonome</small>
      </button>` : ''}
      <button type="button" class="spell-inv-mode-btn ${selection.mode === 'all' ? 'is-on' : ''}" data-action="_setInvocationAssignmentMode" data-mode="all" data-target="${target}" ${autonomous && !invs.length ? 'disabled' : ''} aria-pressed="${selection.mode === 'all'}">
        <b>Bibliothèque</b><small>Toutes, y compris les futures</small>
      </button>
      <button type="button" class="spell-inv-mode-btn ${selection.mode === 'selected' ? 'is-on' : ''}" data-action="_setInvocationAssignmentMode" data-mode="selected" data-target="${target}" ${autonomous && !invs.length ? 'disabled' : ''} aria-pressed="${selection.mode === 'selected'}">
        <b>Sélection</b><small>Seulement celles cochées</small>
      </button>
    </div>
    <div class="spell-inv-selected" data-inv-selected ${selection.mode !== 'selected' ? 'hidden' : ''}>
      ${invs.length ? `<div class="classic-inv-grid">${cards}</div>` : `<div class="classic-inv-empty">
        <strong>Aucune invocation enregistrée.</strong>
        <span>Crée d'abord une créature dans la bibliothèque.</span>
      </div>`}
    </div>
    <div class="classic-inv-foot">
      <span data-inv-summary>${selection.mode === 'spirit' ? 'Aucune créature à préparer. Les runes définissent ses capacités.' : selection.mode === 'all' ? 'Toutes les invocations sont autorisées.' : `${plural(validCount, 'invocation')} autorisée${validCount > 1 ? 's' : ''}.`}</span>
      <button type="button" class="btn btn-outline btn-sm" data-action="openInvocationLibrary">Gérer la bibliothèque</button>
    </div>
  </div>`;
}

function _setInvocationAssignmentMode(btn) {
  const root = btn.closest('[data-inv-assignment]');
  if (!root) return;
  const mode = ['selected','spirit'].includes(btn.dataset.mode) ? btn.dataset.mode : 'all';
  const input = root.querySelector('[data-inv-mode]');
  if (input) input.value = mode;
  root.querySelectorAll('.spell-inv-mode-btn').forEach(option => {
    const on = option.dataset.mode === mode;
    option.classList.toggle('is-on', on);
    option.setAttribute('aria-pressed', String(on));
  });
  const selected = root.querySelector('[data-inv-selected]');
  if (selected) selected.hidden = mode !== 'selected';
  _refreshInvocationAssignment(root);
}

function _refreshInvocationAssignment(el) {
  const root = el?.closest?.('[data-inv-assignment]') || el;
  if (!root) return;
  root.querySelectorAll('.classic-inv-card').forEach(card => {
    card.classList.toggle('is-on', !!card.querySelector('input[type="checkbox"]')?.checked);
  });
  const mode = root.querySelector('[data-inv-mode]')?.value;
  const count = root.querySelectorAll('input[type="checkbox"]:checked').length;
  const summary = root.querySelector('[data-inv-summary]');
  if (summary) summary.textContent = mode === 'spirit' ? 'Aucune créature à préparer. Les runes définissent ses capacités.' : mode === 'all'
    ? 'Toutes les invocations sont autorisées.'
    : `${plural(count, 'invocation')} autorisée${count > 1 ? 's' : ''}.`;
  if (root.dataset.invAssignment === 'classic') _refreshClassicSpellForm();
  else _updateSortPreview();
}

async function _openClassicSortModal(idx, s, allTypes) {
  _classicDamageTypes = Array.isArray(allTypes) ? allTypes : [];
  const effect = s?.classicEffect || (s?.invocation ? 'summon' : s?.soin ? 'heal' : s?.degats ? 'damage' : 'utility');
  const target = effect === 'summon' ? 'any' : (s?.classicTarget || (effect === 'heal' ? 'ally' : 'enemy'));
  const hasZone = (parseInt(s?.zoneW) || 0) > 0 || (parseInt(s?.zoneH) || 0) > 0;
  const hasState = !!(s?.classicStateId || s?.enchantEtatId || s?.afflictionEtatId);
  const stateId = s?.classicStateId || s?.enchantEtatId || s?.afflictionEtatId || '';
  const selectedElement = s?.noyauTypeId || '';
  const charForAccess = _modalChar();
  const charElements = new Set(charForAccess?.elements || []);
  let elements = _canUseAllNoyaux(charForAccess)
    ? [...allTypes]
    : allTypes.filter(type => !type.isMagic || charElements.has(type.id));
  const legacyElement = selectedElement ? allTypes.find(type => type.id === selectedElement) : null;
  if (legacyElement && !elements.some(type => type.id === selectedElement)) elements = [...elements, legacyElement];
  const formula = effect === 'heal' ? (s?.soin || '') : (s?.degats || '');
  const invocationMax = Math.max(1, parseInt(s?.invocation?.max ?? s?.classicInvocationCount) || 1);
  const invocationSelection = normalizeInvocationSelection(s?.invocation);
  const validation = _sortValidationState(s);
  const selectedCostResource = _sortCostResourceId(s, idx);
  const _modalOpen = _itemEditCtx ? pushModal : openModal;
  _modalOpen('', `
    <div class="sh-admin-modal is-spell is-classic-spell" id="s-classic-form">
      <div class="sh-admin-head">
        ${_forgeNavHtml(idx)}
        <div class="sh-admin-head-ico">✦</div>
        <div class="sh-admin-head-title">
          <h2>${idx >= 0 ? 'Modifier le sort' : 'Nouveau sort classique'}</h2>
          <small>Définis directement le résultat en jeu, sans noyaux ni runes d’effet.</small>
        </div>
        <button type="button" class="sh-admin-close" data-action="closeModalDirect" aria-label="Fermer">×</button>
      </div>
      <div class="sh-admin-body">
        ${_sortEditWasOk && !_itemEditCtx ? _revalidateBannerHtml() : ''}
        <div class="classic-spell-layout">
          <main class="classic-spell-main">
            <section class="classic-spell-section">
              <div class="classic-spell-section-head"><span>1</span><div><b>Identité</b><small>Ce que les joueurs reconnaîtront immédiatement.</small></div></div>
              <div class="classic-spell-identity">
                <label><span>Icône</span><input id="s-classic-icon" class="input-field" maxlength="4" value="${_esc(s?.icon || '✦')}"></label>
                <label class="is-wide"><span>Nom du sort</span><input id="s-nom" class="input-field" value="${_esc(s?.nom || '')}" placeholder="Boule de feu, Mot de soin…"></label>
                <label><span>Catégorie</span><select id="s-classic-catid" class="input-field"><option value="">— Aucune —</option>${(_modalChar()?.sort_cats || []).map(cat => `<option value="${_esc(cat.id)}" ${s?.catId === cat.id ? 'selected' : ''}>${_esc(cat.nom)}</option>`).join('')}</select></label>
              </div>
              <label><span>Description / effet libre</span><textarea id="s-classic-description" class="input-field" rows="2" placeholder="Décris le résultat, l’apparence ou les conditions particulières…">${_esc(s?.effet || '')}</textarea></label>
              ${_itemEditCtx || _isNpcSpellHost(_modalChar()) ? '' : spellArtField(s)}
            </section>

            <section class="classic-spell-section">
              <div class="classic-spell-section-head"><span>2</span><div><b>Effet principal</b><small>La formule saisie est finale : aucun bonus de rune ne sera ajouté.</small></div></div>
              <div class="classic-spell-grid">
                <label><span>Nature</span><select id="s-classic-effect" class="input-field" data-change="_classicRefresh">${_classicSelectOptions([['damage','Dégâts'],['heal','Soin'],['summon','Invocation'],['utility','Utilitaire']], effect)}</select></label>
                <label><span>Élément</span><select id="s-classic-element" class="input-field"><option value="">— Neutre / aucun —</option>${elements.map(type => `<option value="${_esc(type.id)}" ${type.id === selectedElement ? 'selected' : ''}>${_esc(`${type.icon || ''} ${type.label}`)}</option>`).join('')}</select></label>
                <label id="s-classic-formula-group" class="classic-spell-span-2"><span id="s-classic-formula-label">Formule</span><input id="s-classic-formula" class="input-field" value="${_esc(formula)}" placeholder="Ex. 2d8+3 ou 12"></label>
                <label id="s-classic-effect-stat-group"><span>Bonus de caractéristique</span><select id="s-classic-effect-stat" class="input-field">${_SPELL_STAT_OPTIONS(s?.degatsStat || 'none')}</select></label>
                <label id="s-classic-touch-group"><span>Jet d’attaque</span><select id="s-classic-touch-stat" class="input-field">${_SPELL_STAT_OPTIONS(s?.toucherStat)}</select></label>
                <label id="s-classic-auto-hit-group" class="classic-spell-check"><input type="checkbox" id="s-classic-auto-hit" ${s?.mjAutoHit ? 'checked' : ''}><span><b>Réussite automatique</b><small>Réussit toujours : aucun échec ni réussite critique (potions, soins garantis).</small></span></label>
              </div>
            </section>

            <section class="classic-spell-section">
              <div class="classic-spell-section-head"><span>3</span><div><b>Ciblage et zone</b><small>La zone sera placée dans la portée du sort sur la table virtuelle.</small></div></div>
              <div class="classic-spell-grid">
                <label id="s-classic-target-group"><span>Cible</span><select id="s-classic-target" class="input-field" data-change="_classicTargetChanged">${_classicSelectOptions([['enemy','Ennemi'],['ally','Allié'],['self','Lanceur'],['any','Toute cible']], target)}</select></label>
                <label><span>Portée</span><div class="classic-spell-unit"><input type="number" id="s-classic-range" class="input-field" min="0" max="99" value="${s?.portee ?? 1}"><span>cases</span></div></label>
                <label id="s-classic-zone-toggle" class="classic-spell-check classic-spell-span-2"><input type="checkbox" id="s-classic-zone-enabled" data-change="_classicRefresh" ${hasZone ? 'checked' : ''}><span><b>Sort de zone plaçable</b><small>Toutes les cibles compatibles dans la zone subissent l’effet.</small></span></label>
                <div id="s-classic-zone-fields" class="classic-spell-zone classic-spell-span-2">
                  <label><span>Largeur</span><input type="number" id="s-classic-zone-w" class="input-field" min="1" max="50" value="${parseInt(s?.zoneW) || 3}"></label>
                  <label><span>Hauteur</span><input type="number" id="s-classic-zone-h" class="input-field" min="1" max="50" value="${parseInt(s?.zoneH) || 3}"></label>
                  <label><span>Forme</span><select id="s-classic-zone-shape" class="input-field">${_classicSelectOptions([['rect','Rectangle / carré'],['cross','Croix diagonale (✕)'],['diamond','Cercle sur la grille']], s?.zoneShape || 'rect')}</select></label>
                </div>
              </div>
            </section>

            <section class="classic-spell-section" id="s-classic-invocation-section">
              <div class="classic-spell-section-head"><span>4</span><div><b>Invocation</b><small>Choisis combien de créatures le sort peut placer et lesquelles il autorise.</small></div></div>
              <div class="classic-spell-grid">
                <label><span>Nombre maximum</span><div class="classic-spell-unit"><input type="number" id="s-classic-invocation-count" class="input-field" min="1" max="12" value="${invocationMax}"><span>invoc.</span></div></label>
                <div class="classic-spell-note"><b>Placement VTT</b><span>Cette limite est indépendante de la liste autorisée : le joueur choisira parmi elle au lancement.</span></div>
              </div>
              ${_renderInvocationAssignment(invocationSelection, { classic: true })}
            </section>

            <section class="classic-spell-section" id="s-classic-state-section">
              <div class="classic-spell-section-head"><span>4</span><div><b>État appliqué</b><small>Optionnel, en plus de l’effet principal.</small></div></div>
              <label class="classic-spell-check"><input type="checkbox" id="s-classic-state-enabled" data-change="_classicRefresh" ${hasState ? 'checked' : ''}><span><b>Appliquer un état</b><small>Buff sur un allié, affliction avec sauvegarde sur un ennemi.</small></span></label>
              <div id="s-classic-state-fields" class="classic-spell-grid classic-spell-subfields">
                <label class="classic-spell-span-2"><span>État</span><select id="s-classic-state" class="input-field" data-change="_classicStateChanged"><option value="">Chargement…</option></select></label>
                <div id="s-classic-save-fields" class="classic-spell-zone classic-spell-span-2">
                  <label><span>Sauvegarde</span><select id="s-classic-state-stat" class="input-field">${_classicSelectOptions([['force','Force'],['dexterite','Dextérité'],['constitution','Constitution'],['intelligence','Intelligence'],['sagesse','Sagesse'],['charisme','Charisme']], s?.classicStateSaveStat || s?.afflictionSaveStat || 'sagesse')}</select></label>
                  <label><span>DD</span><input type="number" id="s-classic-state-dc" class="input-field" min="1" max="40" value="${s?.classicStateDC || 11}"></label>
                </div>
              </div>
            </section>
          </main>

          <aside class="classic-spell-side">
            <section class="classic-spell-preview" id="s-classic-preview"></section>
            <section class="classic-spell-section">
              <div class="classic-spell-section-head"><span>5</span><div><b>Coût et rythme</b><small>Valeurs directement utilisées dans le VTT.</small></div></div>
              <div class="classic-spell-grid is-compact">
                <label><span>Coût</span><div class="classic-spell-unit"><input type="number" id="s-classic-pm" class="input-field" min="0" max="99" value="${s?.pmOverride ?? s?.pm ?? 0}"><span id="s-classic-pm-unit">${_esc(spellCostRes({ costResource: selectedCostResource }).label)}</span></div></label>
                <label><span>Ressource</span><select id="s-classic-cost-resource" class="input-field">${_sortCostResourceOptions(selectedCostResource).map(r => `<option value="${r.id}" ${selectedCostResource===r.id?'selected':''}>${r.icon} ${r.full}</option>`).join('')}</select></label>
                <label><span>Action</span><select id="s-classic-action" class="input-field">${_classicSelectOptions([['action','Action'],['action_bonus','Action Bonus'],['reaction','Réaction']], s?.actionMode || 'action')}</select></label>
                <label><span>Durée</span><div class="classic-spell-unit"><input type="number" id="s-classic-duration" class="input-field" min="0" max="99" value="${s?.classicDuration ?? s?.dureeBase ?? 0}"><span>tours</span></div></label>
                <label><span>Recharge</span><div class="classic-spell-unit"><input type="number" id="s-classic-cooldown" class="input-field" min="0" max="99" value="${s?.cooldownTurns ?? 0}"><span>tours</span></div></label>
              </div>
            </section>
            ${_consumableSectionHtml(s)}
            <section class="classic-spell-section classic-spell-mj">
              <div class="classic-spell-section-head"><span>MJ</span><div><b>Validation</b><small>Équilibrage et exceptions.</small></div></div>
              ${STATE.isAdmin ? `
                <label><span>Statut</span><select id="s-classic-validation" class="input-field">${_classicSelectOptions([['ok','Validé'],['pending','En attente'],['no','Refusé']], validation)}</select></label>
                ${!_itemEditCtx ? `<label class="classic-spell-check classic-spell-always"><input type="checkbox" id="s-classic-always-prepared" ${s?.alwaysPrepared ? 'checked' : ''}><span><b>∞ Toujours prêt</b><small>Reste dans le Deck sans utiliser d’emplacement. Idéal pour Rage et les aptitudes de classe.</small></span></label>` : ''}
                <label class="classic-spell-check"><input type="checkbox" id="s-classic-always-max" ${s?.mjAlwaysMax ? 'checked' : ''}><span><b>Toujours valeur maximum</b><small>Les dés prennent leur valeur maximale.</small></span></label>
                <label class="classic-spell-check"><input type="checkbox" id="s-classic-apply-armor-set-bonuses" ${_armorSetBonusesChecked(s) ? 'checked' : ''}><span><b>Bonus de set du porteur</b><small>${_itemEditCtx ? 'Ajoute aux dégâts et soins les bonus de son armure. Laisse désactivé pour une potion ou un objet autonome.' : 'Applique aux dégâts et soins les bonus accordés par l’armure du lanceur.'}</small></span></label>
                <label class="classic-spell-check"><input type="checkbox" id="s-classic-count-in-stats" ${_spellStatsChecked(s) ? 'checked' : ''}><span><b>Compter dans les statistiques</b><small>${_itemEditCtx ? 'Désactivé par défaut pour les actions d’objet : une potion ne crédite pas son utilisateur comme soigneur.' : 'Décoche pour une action narrative ou technique qui ne doit pas influencer les classements.'}</small></span></label>
                <label><span>Notes MJ</span><textarea id="s-classic-mj-notes" class="input-field" rows="2">${_esc(s?.mjNotes || '')}</textarea></label>`
              : `<div class="classic-spell-readonly">${validation === 'ok' ? '✓ Validé' : validation === 'no' ? '✕ Refusé' : '◷ En attente de validation'}</div>${s?.alwaysPrepared ? '<div class="classic-spell-readonly is-always">∞ Toujours prêt · hors capacité du Deck</div>' : ''}${!_spellStatsChecked(s) ? '<div class="classic-spell-readonly">◌ Hors statistiques</div>' : ''}`}
            </section>
          </aside>
        </div>
      </div>
      <div class="sh-admin-footer">
        <button type="button" class="btn btn-outline btn-sm" data-action="closeModalDirect">Annuler</button>
        ${_trainingButton('btn btn-outline btn-sm')}
        ${_forgeSaveNextHtml(idx, 'btn btn-outline btn-sm')}
        <button type="button" class="btn btn-gold btn-sm" data-action="saveSort" data-idx="${idx}">Enregistrer le sort</button>
      </div>
    </div>`);

  // Écouteurs posés UNE fois par élément modal (réutilisé d'une ouverture à
  // l'autre, y compris en navigation ‹ ›) : ils lisent l'état courant du module.
  _bindConsumablePicker();
  bindSpellArtField();
  const modal = document.querySelector('.modal');
  if (modal && !modal.dataset.classicBound) {
    modal.dataset.classicBound = '1';
    const onEdit = () => {
      if (!document.getElementById('s-classic-form')) return;
      _refreshClassicSpellForm();
      _refreshClassicRevalidateBanner();
    };
    modal.addEventListener('input', onEdit);
    modal.addEventListener('change', onEdit);
  }
  await _populateClassicStateSelect(stateId);
  _refreshClassicSpellForm();
  if (idx < 0) document.getElementById('s-nom')?.focus();
  if (!_itemEditCtx) {
    _sortModalBaseline = JSON.stringify(_buildClassicSortFromDOM());
    // Base de la revalidation : même builder (et même liste) que _saveClassicSort.
    if (idx >= 0) _sortEditBaseline = _classicDraft();
    setModalCloseGuard(_sortModalCloseGuard);
  }
}

function _classicDraft() {
  return _buildClassicSortFromDOM(_sortEditIdx, _getCurrentSpellChar()?.deck_sorts || []);
}

function _refreshClassicRevalidateBanner() {
  if (_sortEditWasOk && !_itemEditCtx && _sortEditIdx >= 0) _refreshRevalidateBanner(_classicDraft());
}

function _spellMasteryControlHtml(s, context) {
  const active = usesSpellMastery(s);
  const c = _modalChar();
  const bonus = c ? getSharedMaitriseBonus(c, getMainWeapon(c), _weaponFormats) : 0;
  const contextLabel = context === 'heal' ? 'soins' : 'dégâts';
  const state = active ? `Actif${bonus ? ` (+${bonus})` : ''}` : 'Désactivé';
  return `<div id="s-maitrise-${context}" class="cs-spell-mastery-option ${active ? 'is-on' : ''}">
    <label>
      <input type="checkbox" class="s-maitrise-active-toggle" ${active ? 'checked' : ''}>
      <span class="cs-mj-validation-switch" aria-hidden="true"><span class="cs-mj-validation-thumb"></span></span>
      <span class="cs-spell-mastery-copy">
        <b>Bonus de maîtrise</b>
        <small>Autorise la maîtrise de l’arme ou du focus dans les ${contextLabel}. Désactive-le pour un sort indépendant de l’arme.</small>
      </span>
      <strong class="cs-spell-mastery-state">${state}</strong>
    </label>
  </div>`;
}

// Course à l'ouverture : la forge charge ses référentiels avant de s'afficher.
// Si une autre ouverture démarre entre-temps (double clic, navigation ‹ ›) ou si
// l'hôte des sorts change (fiche perso ouverte après « Modifier » sur un PNJ),
// cette ouverture est abandonnée. La sauvegarde revérifie l'hôte.
let _sortOpenSeq = 0;
let _sortEditHostKey = '';
function _spellHostKey() {
  const c = _getCurrentSpellChar();
  return c ? `${spellHostCollection(c)}/${c.id || ''}` : '';
}
function _sortHostUnchanged() {
  if (_spellHostKey() === _sortEditHostKey) return true;
  showNotif('La fiche affichée a changé pendant l’édition : sort non enregistré. Rouvre la forge depuis la bonne fiche.', 'warning');
  return false;
}

let _upgradePreview = null;
let _upgradeSource = '';

function _upgradeBanner(preview) {
  const title = preview ? 'Aperçu V2' : 'Ancienne recette';
  const lines = preview ? [
    [spellCostText(preview.original), ...recipeRunes(preview.original)].filter(Boolean).join(' · '),
    ...preview.warnings,
    'Enregistrer remplacera la recette de ce sort.',
  ] : ['Essaie la nouvelle forge sans modifier le sort enregistré.'];
  return `<div class="fc-upgrade">
    <div><strong>${title}</strong>${lines.filter(Boolean).map(line => `<span>${_esc(line)}</span>`).join('')}</div>
    <button type="button" data-action="_switchRuneForge">${preview ? 'Retour à l’original' : 'Passer en V2'}</button>
  </div>`;
}

function _upgradeCheck(idx) {
  if (!_upgradeSource || JSON.stringify(_getCurrentSpellChar()?.deck_sorts?.[idx]) === _upgradeSource) return true;
  showNotif('Ce sort a été déplacé ou modifié. Rouvre-le avant de le convertir.', 'warning');
  return false;
}

function _switchRuneForge() {
  const idx = _sortEditIdx;
  if (_sortSaving || _itemEditCtx || idx < 0 || !_sortHostUnchanged() || !_upgradeCheck(idx)) return;
  const original = _getCurrentSpellChar()?.deck_sorts?.[idx];
  if (!original || isRuneV2(original) || original.designMode === 'classic') return;
  const reopen = (spell,preview) => {
    clearModalCloseGuard();
    return openSortModal(idx,spell,preview);
  };
  if (_upgradePreview) {
    if (_snapshotSortModal() === _upgradePreview.initial) return reopen(original);
    return _forgeDirtyPrompt({
      saveLabel:'Enregistrer en V2',discardLabel:'Revenir à l’original',
      onSave:() => saveSort(idx),onDiscard:() => reopen(original),
    });
  }
  if (_sortModalIsDirty()) {
    showNotif('Enregistre tes modifications avant de passer en V2.', 'warning');
    return;
  }
  const {draft,warnings} = prepareRuneUpgrade(original,{matrices:getSpellMatricesCache(),light:_isLightSpell(original)});
  return reopen(draft,{original,warnings,baseline:_sortEditBaseline});
}

export async function openSortModal(idx, s, preview = null) {
  const openSeq = ++_sortOpenSeq;
  const hostKey = _spellHostKey();
  const [allTypes, matrices, , conditions] = await Promise.all([
    loadDamageTypes(), loadSpellMatrices(), loadSpellSystem(), loadConditionLibrary(),
  ]);
  if (openSeq !== _sortOpenSeq || _spellHostKey() !== hostKey) return;
  _sortEditHostKey = hostKey;
  _rezPrevLit = new Set();   // réinitialise l'anim d'ignition à chaque ouverture
  // Bandeau avant/après : uniquement quand un JOUEUR édite un sort DÉJÀ validé
  // (l'admin pilote la validation lui-même → pas de retour automatique en attente).
  _sortEditWasOk = idx >= 0 && !STATE.isAdmin && _sortValidationState(s) === 'ok';
  _sortEditBaseline = null;   // capturé au mount (après stabilisation des dropdowns)
  _sortEditIdx = idx;
  _upgradePreview = preview;
  _upgradeSource = idx >= 0 && !_itemEditCtx && (!isRuneV2(s) || preview) ? JSON.stringify(preview?.original || s) : '';
  // Caches globaux utilisés par _getSortCA, _calcSortSoin, suggestions...
  setSpellCaches(matrices, allTypes);
  _conditionsLibCache = Array.isArray(conditions) ? conditions : [];
  setConditionsLibCache(_conditionsLibCache);
  const useClassic = s?.designMode === 'classic'
    || (idx < 0 && getSpellSystemMode() === 'classic');
  _weave = !useClassic && (isRuneV2(s) || idx < 0) ? runeWeave(s?.runeV2) : null;
  if (useClassic) return _openClassicSortModal(idx, s || {}, allTypes);
  const selectedCostResource = _sortCostResourceId(s || {}, idx);
  // Tous les types de dégâts restent la source globale des noyaux.
  // L'accès joueur aux noyaux magiques est ensuite filtré par personnage (c.elements).
  _sortModalBaseline = null;   // inerte tant que le baseline n'est pas capturé (mount)

  const runesSrc = recipeRunes(s);
  const runeCounts = {};
  _actionModeEdit = _weave && s?.actionMode !== 'reaction' ? 'action_bonus' : _spellActionMode(s);
  _protModeEdit = s?.protectionMode || 'ca';   // fixé depuis la donnée (pas le DOM périmé)
  _protModesEdit = Array.isArray(s?.protectionModes) ? [...s.protectionModes] : [];
  _zoneShapeEdit = ZONE_SHAPES.includes(s?.zoneShape) ? s.zoneShape : 'rect';
  _enchantExtraSavedEdit = Array.isArray(s?.enchantEtatIds) ? s.enchantEtatIds.slice(1) : [];
  runesSrc.forEach(r => {
    const nom = (r === 'Réaction' || r === 'Action Bonus') ? ACTION_RUNE : r;
    runeCounts[nom] = (runeCounts[nom] || 0) + 1;
  });
  if (runeCounts[ACTION_RUNE] > 1) runeCounts[ACTION_RUNE] = 1;
  _runeCountsEdit = { ...runeCounts };
  _sortTunedEdit = new Set();   // tiroirs « régler » repliés à l'ouverture

  // Noyau : id de type (nouveau) ou migration depuis label (ancien)
  let noyauTypeIdSel = s?.noyauTypeId || '';
  if (!noyauTypeIdSel && s?.noyau) {
    // Migration : chercher par label ou par label partiel (ex: 'Feu 🔥' → 'feu')
    const legacy = allTypes.find(n =>
      n.label === s.noyau ||
      s.noyau.toLowerCase().startsWith(n.label.toLowerCase())
    );
    noyauTypeIdSel = legacy?.id || '';
  }
  const charForAccess = _modalChar();
  const charElements  = new Set(charForAccess?.elements || []);
  const canUseAllNoyaux = _canUseAllNoyaux(charForAccess);
  const allowedNoyaux = canUseAllNoyaux
    ? [...allTypes]
    : allTypes.filter(n => !n.isMagic || charElements.has(n.id));
  const selectedNoyau = noyauTypeIdSel ? allTypes.find(n => n.id === noyauTypeIdSel) : null;
  _sortAllowedNoyauIds = new Set(allowedNoyaux.map(n => n.id));
  // Multi-noyau : liste ordonnée des éléments sélectionnés ([0] = primaire).
  // Migration : noyauTypeIds (nouveau) → sinon le noyau unique migré ci-dessus.
  _noyauIdsEdit = Array.isArray(s?.noyauTypeIds) && s.noyauTypeIds.length
    ? s.noyauTypeIds.filter(Boolean)
    : (noyauTypeIdSel ? [noyauTypeIdSel] : []);
  // Éléments encore sélectionnés mais NON accessibles (ancien élément retiré de
  // la fiche par le MJ, voire supprimé du monde) : on les garde VISIBLES et
  // RETIRABLES — sinon le joueur ne peut ni les voir ni enregistrer (la
  // validation exige que TOUS les éléments soient accessibles). On ajoute chaque
  // id sélectionné hors accès (pas seulement le primaire) ; un type introuvable
  // retombe sur un libellé neutre.
  const staleNoyaux = _noyauIdsEdit
    .filter(id => id && !_sortAllowedNoyauIds.has(id))
    .map(id => {
      const t = allTypes.find(n => n.id === id);
      return t ? { ...t, locked: true } : { id, label: id, icon: '❔', color: '#9aa0a6', locked: true };
    });
  const NOYAUX = [...allowedNoyaux, ...staleNoyaux];

  const noyauSel      = noyauTypeIdSel
    ? (selectedNoyau?.label || s?.noyau || '')
    : (s?.noyau || '');
  // Pas de type par défaut sur un sort nouveau — l'utilisateur choisit. Compat legacy uniquement.
  const typesInit = Array.isArray(s?.types) ? s.types
    : (s?.typeSoin ? ['defensif'] : (s?.noyau ? ['offensif'] : []));

  _sortTypesEdit  = new Set(typesInit);
  _deplModeEdit   = s?.deplacement?.mode || (s?.ampMode === 'deplacement' ? 'self' : null);
  _deplSwapEdit   = !!s?.deplacement?.swap;
  _deplSaveStatEdit = s?.deplacement?.saveStat || 'dexterite';
  _deplSaveDCEdit = Math.max(1, parseInt(s?.deplacement?.saveDC, 10) || 11);
  _invImageEdit   = s?.invocation?.image || '';
  _invOriginal    = (s?.invocation && typeof s.invocation === 'object') ? s.invocation : null;

  const hasEnchant  = runesSrc.includes('Enchantement');
  const hasProt     = runesSrc.includes('Protection');
  const hasInvoc    = runesSrc.includes('Invocation') && !runesSrc.includes('Affliction') && !hasEnchant;
  const enchantModeForEdit = 'etat';
  const enchantEtatForEdit = s?.enchantEtatId
    || ((s?.enchantMode || 'etat') === 'dmg' ? 'empowered'
      : (s?.enchantMode === 'deplacement' ? 'swift'
        : (s?.enchantMode === 'toucher' ? 'guided' : '')));

  const runesSectionHtml = _renderRunesSection();

  const TYPE_CFG = [
    { v:'offensif',   label:'Offensif',   color:'#ff6b6b' },
    { v:'defensif',   label:'Soutien',   color:'#22c38e' },
    { v:'utilitaire', label:'Utilitaire', color:'#b47fff' },
  ];

  // Amplification : mode Zone | Déplacement (calqué sur Protection soin/CA)
  const hasAmp   = runesSrc.includes('Amplification');
  const nbAmp    = runesSrc.filter(r => r === 'Amplification').length;
  const ampMode  = s?.ampMode || 'zone';
  const hasActionRune = (_runeCountsEdit[ACTION_RUNE] || 0) > 0;
  const actionMode = _actionModeEdit || 'reaction';
  const actionModeBtnsHtml = [
    { v:'reaction', label:'🔄 Réaction', col:'#ec4899', detail:'Hors de son tour' },
    { v:'action_bonus', label:'✴️ Action Bonus', col:'#f97316', detail:'Action Bonus du tour' },
  ].map(opt => {
    const sel = actionMode === opt.v;
    return `<button type="button" id="s-action-mode-${opt.v}"
      data-action="_selectActionMode" data-val="${opt.v}"
      style="flex:1;padding:.42rem .35rem;border-radius:8px;cursor:pointer;transition:all .15s;
      border:2px solid ${sel?opt.col:'var(--border)'};
      background:${sel?opt.col+'18':'var(--bg-elevated)'};text-align:center">
      <div style="font-size:.76rem;font-weight:700;color:${sel?textColor(opt.col):'var(--text-dim)'}">${opt.label}</div>
      <div style="font-size:.64rem;color:var(--text-dim);margin-top:.08rem">${opt.detail}</div>
    </button>`;
  }).join('');
  // Sous-modes de déplacement (Soi / Pousser / Attirer)
  const deplCur = s?.deplacement?.mode || 'self';
  const deplBtnsHtml = [
    { v:'self', label:'🏃 Soi',     col:'#22c38e' },
    { v:'push', label:'↗ Pousser',  col:'#e8b84b' },
    { v:'pull', label:'↙ Attirer',  col:'#4f8cff' },
  ].map(opt => {
    const sel = deplCur === opt.v;
    return `<button type="button" id="s-depl-${opt.v}"
      data-action="_selectDeplMode" data-val="${opt.v}"
      style="flex:1;padding:.3rem .2rem;border-radius:7px;font-size:.72rem;cursor:pointer;transition:all .15s;
        border:2px solid ${sel?opt.col:'var(--border)'};
        background:${sel?opt.col+'20':'var(--bg-elevated)'};
        color:${sel?textColor(opt.col):'var(--text-dim)'};
        font-weight:${sel?'700':'400'}">${opt.label}</button>`;
  }).join('');

  // Si on édite une action d'item, on EMPILE la modal sur la modal du shop
  // (pushModal) pour pouvoir la restaurer après. Sinon openModal classique.
  const _modalOpen = _itemEditCtx ? pushModal : openModal;
  _modalOpen('Composition runique', `
   <div class="cs-spell-forge cs-forge2${_weave ? ' rv-atelier' : ''}" data-pane="${_weave || _upgradeSource ? 'sheet' : 'compose'}">
    <header class="fh">
      <div class="fc-symbol">
        <button type="button" id="s-icon-btn" class="ic" aria-label="Modifier l’icône du sort" aria-controls="s-icon-picker" aria-expanded="false"
          data-action="_toggleSortIconPicker" title="Choisir une icône">${_esc(s?.icon || '✧')}</button>
        <input type="hidden" id="s-icon" value="${_esc(s?.icon || '')}">
        <div id="s-icon-picker" class="cs-spell-icon-picker" style="display:none"></div>
      </div>
      <div class="cs-forge-idname">
        <label for="s-nom">${_itemEditCtx ? 'Action d’objet' : idx < 0 ? 'Nouveau sort' : 'Modifier le sort'}<span>${_esc(_itemEditCtx?.item?.nom || _modalChar()?.nom || '')}</span></label>
        <input class="nm" id="s-nom" value="${_esc(s?.nom || '')}" placeholder="Nom du sort" autocomplete="off" aria-describedby="s-nom-error">
        <div id="s-nom-error" class="cs-spell-field-error" hidden>Donne un nom au sort avant de l’enregistrer.</div>
      </div>
      <div class="fc-catalog">
      ${_weave ? '<span id="rv-type">Forge II</span>' : `<div class="tps" role="group" aria-label="Types du sort, plusieurs choix possibles">
          ${TYPE_CFG.map(t => {
            const on = typesInit.includes(t.v);
            return `<button type="button" id="s-type-${t.v}" class="tp${on?' on':''}" style="--c:${t.color}"
              data-action="_toggleSortType" data-type="${t.v}" aria-pressed="${on}">${t.label}</button>`;
          }).join('')}
        </div>`}
        <select class="cat" id="s-catid" aria-label="Catégorie du sort" title="Catégorie" ${!_modalChar()?.sort_cats?.length ? 'hidden' : ''}>
          <option value="">Sans catégorie</option>
          ${(_modalChar()?.sort_cats||[]).map(cat =>
            `<option value="${_esc(cat.id)}" ${s?.catId === cat.id ? 'selected' : ''}>${_esc(cat.nom)}</option>`
          ).join('')}
        </select>
      </div>
      ${_forgeNavHtml(idx)}
      <button type="button" class="fh-x" data-action="closeModalDirect" aria-label="Fermer" title="Fermer (Échap)">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M5 5l14 14m0-14L5 19"/></svg>
      </button>
    </header>
    <div class="fc-panes" role="group" aria-label="Éditeur du sort">
      <button type="button" data-action="_forgePane" data-pane="compose" aria-pressed="true" aria-controls="fc-composition">Runes</button>
      <button type="button" data-action="_forgePane" data-pane="sheet" aria-pressed="false" aria-controls="fc-effects">${_weave ? 'Composition' : 'Réglages'}</button>
      <button type="button" data-action="_forgePane" data-pane="brief" aria-pressed="false" aria-controls="fc-brief">En jeu</button>
    </div>
   <div class="fb">
    <section class="compose" id="fc-composition" aria-label="Composition">
      <section class="fc-elements cs-spell-section--noyau">
        <div class="zt">
          <h3>Noyau</h3>
          <div class="fc-core"><span id="fc-core-name">Choisis un noyau</span><select id="fc-core" data-change="_changeCore" aria-label="Élément principal" hidden></select><b id="fc-core-cost"></b></div>
        </div>
        <div class="els" id="cs-els">${_renderSpellElements(NOYAUX)}</div>
        <input type="hidden" id="s-noyau" value="${_esc(noyauSel)}">
        <input type="hidden" id="s-noyau-id" value="${_esc(noyauTypeIdSel)}">
        <div id="s-noyau-error" class="cs-spell-field-error" hidden>Sélectionne un élément pour enregistrer ce sort.</div>
      </section>
      <section id="cs-runes-section">${runesSectionHtml}</section>
    </section>

    <!-- Store caché : ancien panneau d'effets (câblage 100% intact). Ses contrôles
         sont relocalisés dans les tiroirs « régler » des lignes de la fiche. -->
    <div id="s-forge-store" hidden>
    <section class="cs-spell-effects-panel" aria-label="Effets générés par le sort">
      <div id="s-effects-empty" class="cs-spell-effects-empty">Choisis un type ou une rune pour afficher les effets actifs.</div>
      <input type="hidden" id="s-maitrise-active" value="${usesSpellMastery(s) ? '1' : '0'}">

    <!-- Dégâts — visible si type offensif (auto-val avec toggle Custom) ;
         masqué quand Affliction est présente (la Puissance scale le DoT à la place) -->
    <div id="s-degats-section" style="${(typesInit.includes('offensif') && !runesSrc.includes('Affliction') && ampMode !== 'deplacement')?'':'display:none'}">
      ${_autoValHtml({
        fieldId: 's-degats',
        label: '⚔️ Dégâts',
        autoValue:  _calcSortDegats(s || {}, _modalChar()),
        autoSource: _autoSourceDegats(s || {}, _modalChar()),
        currentValue: s?.degats,
        placeholder: 'ex : 3d8 +2, 2d10 Feu… (vide = formule auto)',
        // Mode Custom : la formule ET les stats sont éditables ensemble.
        extraEdit: {
          hasOverride: !!(s?.toucherStat || s?.degatsStat),
          html: `
            <div class="cs-spell-stats-grid">
              <div>
                <span class="cs-spell-stats-tag">🎯 Toucher</span>
                <select class="input-field" id="s-toucher-stat">
                  ${_SPELL_STAT_OPTIONS(s?.toucherStat)}
                </select>
              </div>
              <div>
                <span class="cs-spell-stats-tag">⚔️ Dégâts</span>
                <select class="input-field" id="s-degats-stat" data-change="_refreshAutoValChips">
                  ${_SPELL_STAT_OPTIONS(s?.degatsStat)}
                </select>
              </div>
            </div>`,
        },
      })}
      ${_spellMasteryControlHtml(s || {}, 'damage')}
    </div>

    <!-- Protection — visible si rune Protection > 0 -->
    <div id="s-prot-section" style="${hasProt?'':'display:none'}">
      <!-- Combo Drain (sort offensif + Protection) : la Protection devient un vol
           de vie %, le choix CA/Soin et le montant n'ont plus de sens → masqués. -->
      <div id="s-prot-drain" style="display:none" class="cs-prot-drain">
        <b id="s-prot-drain-who">Sur le lanceur</b> · <b><span id="s-prot-drain-pct">50</span> %</b> des PV effectivement retirés
        <span class="cs-prot-drain-sub">Taux fixé par Protection · limité à la frappe de base hors Puissance</span>
      </div>
      <div class="form-group" id="s-prot-mode-group">
        <label>Rune Protection — effet</label>
        <div style="display:flex;gap:.4rem">
          ${[
            { v:'ca',   label:'🛡️ Augmente la CA', color:'#22c38e', detail:'+2 CA · 2 tours' },
            { v:'soin', label:'💚 Soigne',           color:'#4f8cff', detail:'+1d4 PV par rune'  },
            { v:'mana', label:'💙 Régénère PM',       color:'#8b5cf6', detail:'+1d4 PM par rune'  },
          ].map(opt => {
            const sel = (s?.protectionMode || 'ca') === opt.v;
            return `<button type="button" id="s-prot-${opt.v}" data-action="_selectProtMode" data-val="${opt.v}"
              style="flex:1;padding:.45rem .4rem;border-radius:8px;cursor:pointer;transition:all .15s;
              border:2px solid ${sel?opt.color:'var(--border)'};
              background:${sel?opt.color+'18':'var(--bg-elevated)'};text-align:center">
              <div style="font-size:.78rem;font-weight:700;color:${sel?textColor(opt.color):'var(--text-dim)'}">${opt.label}</div>
              <div style="font-size:.65rem;color:var(--text-dim);margin-top:.08rem">${opt.detail}</div>
            </button>`;
          }).join('')}
        </div>
        <input type="hidden" id="s-prot-mode" value="${s?.protectionMode||'ca'}">
      </div>
      <div id="s-ca-section" style="${(s?.protectionMode||'ca')==='ca'?'':'display:none'}">
        ${_autoValHtml({
          fieldId: 's-ca',
          label: '🛡️ Effet CA',
          autoValue:  _getSortCA(s || {}),
          autoSource: _autoSourceCA(s || {}),
          currentValue: s?.ca,
          placeholder: 'ex : CA +3, Bouclier magique +2…',
        })}
      </div>
    </div>

    <!-- Soin — visible si Protection en mode soin, ou Soutien + Amplification.
         Si le sort est aussi Offensif, on n'expose PAS le sélecteur de stat ici (déjà dans Dégâts). -->
    <div id="s-soin-section" style="${((hasProt && ((s?.protectionMode||'ca')==='soin' || (s?.protectionMode)==='mana')) || (typesInit.includes('defensif') && hasAmp && ampMode !== 'deplacement'))?'':'display:none'}">
      ${_autoValHtml({
        fieldId: 's-soin',
        label: (s?.protectionMode === 'mana') ? '💙 Régénération de PM' : '💚 Soin',
        autoValue:  (s?.protectionMode === 'mana') ? _calcSortMana(s || {}, _modalChar()) : _calcSortSoin(s || {}, _modalChar()),
        autoSource: (s?.protectionMode === 'mana') ? 'régén PM · formule libre · défaut (nb Protection)d4' : _autoSourceSoin(s || {}, _modalChar()),
        currentValue: s?.soin,
        placeholder: 'ex : 3d6 +2, moitié des dégâts… (vide = formule auto)',
        extraEdit: typesInit.includes('offensif') ? null : {
          hasOverride: !!s?.degatsStat,
          html: `
            <div class="cs-spell-stats-grid one">
              <div>
                <span class="cs-spell-stats-tag">💚 Stat de soin</span>
                <select class="input-field" id="s-degats-stat-soin" data-change="_refreshAutoValChips">
                  ${_SPELL_STAT_OPTIONS(s?.degatsStat)}
                </select>
              </div>
            </div>`,
        },
      })}
      ${_spellMasteryControlHtml(s || {}, 'heal')}
    </div>

    <div id="s-regeneration-section" class="cs-spell-slot-box cs-spell-slot-box--def" style="display:none">
      <div class="cs-spell-slot-title">💚 Régénération <span>Protection + Affliction · soin sur la durée</span></div>
      ${_autoValHtml({
        fieldId: 's-regeneration-formula',
        label: '💚 HoT',
        autoValue: '',
        autoSource: 'Protection + Affliction',
        currentValue: s?.regenerationFormula,
        placeholder: 'ex : 2d4, 3d4...',
      })}
    </div>

    <!-- Enchantement — visible si rune Enchantement > 0 -->
    <div id="s-enchant-section" class="cs-spell-slot-box cs-spell-slot-box--ench" style="${hasEnchant?'':'display:none'}">
      <div class="cs-spell-slot-title">✨ Enchantement <span>Cible alliée · 2 tours</span></div>

      <input type="hidden" id="s-enchant-mode" value="${enchantModeForEdit}">

      <!-- Mode État : applique un état choisi à l'allié ciblé -->
      <div id="s-enchant-etat-block" class="form-group">
        <label>État appliqué à l'allié <span style="color:var(--text-dim);font-weight:400;font-size:.7rem">— buff/bénédiction ; durée selon l'état</span></label>
        <select class="input-field" id="s-enchant-etat">
          <option value="">— Aucun (effet libre uniquement) —</option>
        </select>
        <input type="hidden" id="s-enchant-etat-saved" value="${enchantEtatForEdit}">
        <div id="s-enchant-state-tuning" style="display:none;margin-top:.55rem">
          <div id="s-enchant-move-tune" style="display:none">
            ${_autoValHtml({
              fieldId: 's-enchant-state-move-bonus',
              label: '💨 Déplacement naturel',
              autoValue: '',
              autoSource: 'État + Amplification',
              currentValue: s?.enchantStateMoveBonus,
              placeholder: 'ex : 1, 2, 3...',
            })}
          </div>
          <div id="s-enchant-dmg-tune" style="display:none;margin-top:.45rem">
            ${_autoValHtml({
              fieldId: 's-enchant-state-dmg-formula',
              label: '✨ Dégâts naturels',
              autoValue: '',
              autoSource: 'État + Puissance',
              currentValue: s?.enchantStateDmgFormula,
              placeholder: 'ex : 1d4 +2, 2d4 +2...',
            })}
          </div>
        </div>
      </div>
      <!-- États supplémentaires : 1 sélecteur par rune Enchantement en plus.
           Chaque état est appliqué à l'allié, modulé par Puissance/Amplification/Durée. -->
      <div id="s-enchant-extra-slots"></div>
    </div>

    <!-- Affliction — visible si rune Affliction > 0 -->
    <div id="s-affliction-section" class="cs-spell-slot-box cs-spell-slot-box--aff" style="${runesSrc.includes('Affliction')?'':'display:none'}">
      <div class="cs-spell-slot-title">💀 Affliction <span>Cible ennemie · 2 tours · Action · effet selon la branche</span></div>

      <!-- Combo Sentinelle (Affliction + Invocation) : les branches ne s'appliquent pas -->
      <div id="s-affliction-sentinelle-note" style="${runesSrc.includes('Invocation')?'':'display:none'};font-size:.78rem;line-height:1.5;color:var(--text-muted);background:rgba(161,98,7,.1);border:1px solid rgba(161,98,7,.3);border-radius:8px;padding:.55rem .7rem">
        🪤 <strong style="color:#d9a441">Sentinelle</strong> — Affliction + Invocation : l'affliction est <strong>portée par la sentinelle invoquée</strong>. Les branches (DoT / État / Lacération) ne s'appliquent pas ici.
      </div>

      <!-- Branches d'Affliction — masquées quand c'est une Sentinelle -->
      <div id="s-affliction-modes" style="${runesSrc.includes('Invocation')?'display:none':''}">

      <!-- Mode toggle : DoT (dégâts/tour) · État · Lacération (CA cible + frappe) -->
      <div class="form-group">
        <label>Branche</label>
        <div class="cs-slot-grid" style="grid-template-columns:1fr 1fr 1fr">
          <button type="button" id="s-affliction-mode-dot"
            data-action="_selectAfflictionMode" data-val="dot"
            class="cs-slot-btn ${(s?.afflictionMode||'dot')==='dot'?'selected':''}">🩸 DoT</button>
          <button type="button" id="s-affliction-mode-etat"
            data-action="_selectAfflictionMode" data-val="etat"
            class="cs-slot-btn ${getAfflictionMode(s || {})==='etat'?'selected':''}">⛓ État</button>
          <button type="button" id="s-affliction-mode-laceration"
            data-action="_selectAfflictionMode" data-val="laceration"
            class="cs-slot-btn ${s?.afflictionMode==='laceration'?'selected':''}">🩸 Lacération</button>
        </div>
        <input type="hidden" id="s-affliction-mode" value="${getAfflictionMode(s || {})}">
      </div>

      <!-- Slot legacy conservé en hidden pour rétro-compat des sorts existants -->
      <input type="hidden" id="s-affliction-slot" value="${s?.afflictionSlot||'torse'}">
      <input type="hidden" id="s-affliction-save-stat" value="${_esc(s?.afflictionSaveStat || '')}">

      <!-- DoT mode : formule de dégâts par tour (auto + custom override) -->
      <div id="s-affliction-dot-block" style="${(s?.afflictionMode||'dot')==='dot'?'':'display:none'}">
        ${_autoValHtml({
          fieldId: 's-affliction-dot-formula',
          label: '⚔️ Dégâts du DoT par tour',
          autoValue:  _calcAfflictionDot(s || {}),
          autoSource: _autoSourceAfflictionDot(s || {}),
          currentValue: s?.afflictionDotFormula,
          placeholder: 'ex : 1d4 +2, 3d6, 2d8 +4…',
        })}
      </div>

      <!-- État mode : liste déroulante -->
      <div id="s-affliction-etat-block" class="form-group" style="${getAfflictionMode(s || {})==='etat'?'':'display:none'}">
        <label>État infligé sur échec <span style="color:var(--text-dim);font-weight:400;font-size:.7rem">— appliqué avec sa durée par défaut</span></label>
        <select class="input-field" id="s-affliction-etat">
          <option value="">— Aucun (effet libre uniquement) —</option>
        </select>
        <input type="hidden" id="s-affliction-etat-saved" value="${s ? _afflictionStateId(s) : ''}">
      </div>

      <!-- Lacération mode : frappe l'attaque de base + réduit la CA de la cible -->
      <div id="s-affliction-laceration-block" style="${s?.afflictionMode==='laceration'?'':'display:none'};font-size:.78rem;line-height:1.5;color:var(--text-muted);background:rgba(220,38,38,.08);border:1px solid rgba(220,38,38,.22);border-radius:8px;padding:.55rem .7rem;margin-top:.4rem">
        🩸 <strong style="color:#f87171">Lacération</strong> — le sort inflige <strong>l'attaque de base</strong> et réduit la <strong>CA de la cible de −1 par rune Affliction</strong>, plafonné à <strong>−2</strong> (joueur) / <strong>−4</strong> (Élite-Boss), pendant 2 tours. Pas de DoT ni d'état.
      </div>

      <!-- Combo Enchantement (État) + Lacération : effet spécial « Lacération portée » -->
      <div id="s-affliction-ported-note" style="${(runesSrc.includes('Enchantement') && (s?.enchantMode||'etat')==='etat' && s?.afflictionMode==='laceration' && !runesSrc.includes('Invocation'))?'':'display:none'};font-size:.78rem;line-height:1.5;color:var(--text-muted);background:rgba(232,184,75,.1);border:1px solid rgba(232,184,75,.32);border-radius:8px;padding:.55rem .7rem;margin-top:.4rem">
        🔗 <strong style="color:#e8b84b">Enchantement + Lacération</strong> — effet spécial : la Lacération <strong>n'attaque pas l'allié enchanté</strong>. Elle est <strong>portée</strong> par lui — ses attaques réduisent la CA des ennemis qu'il touche, et <strong>l'allié ne perd jamais de CA</strong>.
      </div>
      </div><!-- /s-affliction-modes -->
    </div><!-- /s-affliction-section -->

    <!-- Rune Déclenchement — mode Réaction ou Action Bonus -->
    <div id="s-action-rune-section" style="${hasActionRune?'':'display:none'}">
      <div class="form-group">
        <label>⚡ Rune Déclenchement — timing</label>
        <div style="display:flex;gap:.4rem">${actionModeBtnsHtml}</div>
        <input type="hidden" id="s-action-mode" value="${actionMode}">
        <div style="font-size:.72rem;color:var(--text-dim);padding:.35rem .1rem 0">
          Les combos de Réaction se déclenchent uniquement avec le mode <b>Réaction</b>.
        </div>
      </div>
    </div>

    <!-- ⑨ Rune Amplification — mode Zone ou Déplacement (visible si rune présente) -->
    <div id="s-amp-section" style="${hasAmp && !hasEnchant?'':'display:none'}">
      <div class="form-group">
        <label>🌐 Rune Amplification — effet</label>
        <div style="display:flex;gap:.4rem">
          ${[
            { v:'zone',        label:'📐 Zone',        color:'#b47fff', detail:'Zone alignée · 3N cases' },
            { v:'deplacement', label:'↔ Déplacement', color:'#e8b84b', detail:'Soi/cible · sans dégâts' },
          ].map(opt => {
            const sel = ampMode === opt.v;
            return `<button type="button" id="s-amp-${opt.v}" data-action="_selectAmpMode" data-val="${opt.v}"
              style="flex:1;padding:.45rem .4rem;border-radius:8px;cursor:pointer;transition:all .15s;
              border:2px solid ${sel?opt.color:'var(--border)'};
              background:${sel?opt.color+'18':'var(--bg-elevated)'};text-align:center">
              <div style="font-size:.78rem;font-weight:700;color:${sel?textColor(opt.color):'var(--text-dim)'}">${opt.label}</div>
              <div style="font-size:.65rem;color:var(--text-dim);margin-top:.08rem">${opt.detail}</div>
            </button>`;
          }).join('')}
        </div>
        <input type="hidden" id="s-amp-mode" value="${ampMode}">
      </div>

      <div id="s-amp-zone-section" style="${ampMode==='zone'?'':'display:none'}">
        <div style="font-size:.74rem;color:var(--text-dim);padding:.1rem .1rem .3rem">
          📐 <b>Amplification = TAILLE</b> d'une zone · <b>Dispersion = NOMBRE de poses</b> (chaque zone applique l'effet plein). La forme se choisit à partir de <b>2 Amplifications</b>.
        </div>
        <div id="s-amp-shape-row" class="form-group" style="${nbAmp >= 2?'':'display:none'}">
          <label style="font-size:.72rem">📐 Forme de zone</label>
          <div style="font-size:.66rem;color:var(--text-dim);padding:0 .1rem .25rem;line-height:1.4">
            <b>Carré</b> = zone pleine, le plus de cases. <b>Croix</b> = diagonales (✕), bras longs. <b>Cône</b> = éventail depuis le lanceur. <b>Anneau</b> = couronne (centre épargné). <b>Ligne</b> = rayon droit large de 1 (portée max, +2 cases/Amp).
          </div>
          <div style="display:flex;gap:.4rem;flex-wrap:wrap">
            ${[
              { v:'rect',  label:'▭ Carré',  color:'#4f8cff' },
              { v:'cross', label:'✕ Croix',  color:'#a855f7' },
              { v:'cone',  label:'🔺 Cône',   color:'#f59e42' },
              { v:'ring',  label:'◯ Anneau', color:'#22c38e' },
              { v:'line',  label:'▬ Ligne',  color:'#e8b84b' },
            ].map(o => {
              const sel = _zoneShapeEdit === o.v;
              return `<button type="button" data-action="_selectZoneShape" data-val="${o.v}"
                style="flex:1;padding:.42rem;border-radius:8px;cursor:pointer;transition:all .15s;
                border:2px solid ${sel?o.color:'var(--border)'};background:${sel?o.color+'18':'var(--bg-elevated)'};
                text-align:center;font-size:.75rem;font-weight:700;color:${sel?o.color:'var(--text-dim)'}">${o.label}</button>`;
            }).join('')}
          </div>
          <input type="hidden" id="s-zone-shape" value="${_zoneShapeEdit}">
        </div>
      </div>

      <div id="s-amp-depl-section" style="${ampMode==='deplacement'?'':'display:none'}">
        <div class="cs-spell-inline-row">
          <span class="cs-spell-inline-label">↔️ Type</span>
          <div style="display:flex;gap:.25rem;flex:1">${deplBtnsHtml}</div>
        </div>
        <div style="font-size:.74rem;color:var(--text-dim);padding:.25rem .1rem">
          Portée : <b id="s-amp-depl-range" style="color:var(--text)">1 à ${_ampLength(nbAmp) || 0} cases</b>
          <span> · selon le nombre de runes Amplification</span>
        </div>
        <div id="s-depl-resist-row" class="cs-spell-inline-row" style="${deplCur === 'self' ? 'display:none' : ''}">
          <span class="cs-spell-inline-label">🛡 Résistance</span>
          <select id="s-depl-save-stat" class="input-field" style="flex:1;min-width:0">
            ${[['force','Force'],['dexterite','Dextérité'],['constitution','Constitution'],['intelligence','Intelligence'],['sagesse','Sagesse'],['charisme','Charisme']]
              .map(([value, label]) => `<option value="${value}" ${_deplSaveStatEdit === value ? 'selected' : ''}>${label}</option>`).join('')}
          </select>
          <label style="display:flex;align-items:center;gap:.35rem;color:var(--text-dim);font-size:.72rem">
            DD <input id="s-depl-save-dc" class="input-field" type="number" min="1" max="40" value="${_deplSaveDCEdit}" style="width:4.5rem">
          </label>
        </div>
        <div style="font-size:.7rem;color:#e8b84b;padding:0 .1rem .2rem">⚠ Les sorts de déplacement n'infligent pas de dégâts.</div>
      </div>
    </div>

    <!-- Invocation : choix d'invocations de la BIBLIOTHÈQUE (stats/actions créées à l'avance) -->
    <div id="s-invocation-section" class="cs-inv-section" style="${hasInvoc?'':'display:none'}">
      <div class="cs-inv-head">
        <span class="cs-inv-head-icon">🐾</span>
        <div class="cs-inv-head-text">
          <div class="cs-inv-head-title">Invocations</div>
          <div class="cs-inv-head-sub">Détermine les créatures que ce sort peut invoquer. Chaque rune Invocation permet toujours d'en placer une.</div>
        </div>
      </div>
      ${_renderInvocationAssignment(_invOriginal || {})}
    </div>

    </section><!-- /cs-spell-effects-panel -->
    </div><!-- /s-forge-store -->

    <div class="fc-workspace">
    <section class="sheet" id="fc-effects" aria-label="Effets et réglages">
      ${_upgradeSource ? _upgradeBanner(preview) : ''}
      ${_runePlanHtml()}
      ${_weave ? '<section id="rv-route" tabindex="-1"></section>' : ''}
      <section class="fc-result">
        <div class="zt"><h3>Effets du sort</h3></div>
        <div id="s-preview-body" class="lines"></div>
      </section>
      <section class="sf">
        <div class="zt"><h3>Conditions de lancement</h3></div>
        <div class="sf-r">
          <label class="fld"><span>Portée</span><input type="number" id="s-portee" min="0" max="50" value="${_esc(s?.portee ?? '')}" placeholder="Arme"><span class="fld-u">cases</span></label>
          <label class="fld"><span>Durée de base</span><input type="number" id="s-duree-base" min="2" value="${_esc(s?.dureeBase ?? '')}" placeholder="Auto"><span class="fld-u">tours</span></label>
          ${_weave ? `<label class="fld"><span>Recharge</span><input type="number" id="rv-recharge" min="0" max="10" value="${_esc(s?.cooldownTurns || '')}" placeholder="0"><span class="fld-u">tours</span></label>` : ''}
        </div>
        ${_consumableSectionHtml(s)}
        <label class="fc-note">Description<textarea class="note" id="s-effet" placeholder="Effets particuliers, contexte ou restrictions…">${_esc(s?.effet || '')}</textarea></label>
        ${_itemEditCtx || _isNpcSpellHost(_modalChar()) ? '' : spellArtField(s)}
      </section>

      <details class="mj"${_sortValidationState(s) === 'no' ? ' open' : ''}>
        <summary>Validation MJ${STATE.isAdmin ? ' et exceptions' : ''} <span class="st pd" id="s-mj-badge">En attente</span></summary>
        <div class="mj-b">
          ${(() => {
            const vs = _sortValidationState(s);
            if (!STATE.isAdmin) return `
              <input type="hidden" id="s-pm-override" value="${_esc(s?.pmOverride ?? '')}">
              ${s?.alwaysPrepared ? '<div>Toujours prêt · ne consomme aucun emplacement du deck</div>' : ''}
              ${!_spellStatsChecked(s) ? '<div>Hors statistiques</div>' : ''}`;
            const seg = (val, label) => `<button type="button" class="rs${vs === val ? ' on' : ''}" aria-pressed="${vs === val}" data-mjval="${val}" data-action="_csSetMjVal">${label}</button>`;
            return `
              <input type="hidden" id="s-mj-validation" value="${vs}">
              <div class="res" role="group" aria-label="Statut du sort">
                ${seg('ok', 'Validé')}${seg('pending', 'En attente')}${seg('no', 'Refusé')}
              </div>
              <label class="fld"><span>Coût imposé</span><input type="number" id="s-pm-override" min="0" value="${_esc(s?.pmOverride ?? '')}" placeholder="Auto"></label>
              ${!_itemEditCtx ? `<label class="sw"><input type="checkbox" id="s-always-prepared" ${s?.alwaysPrepared ? 'checked' : ''}> <span>Toujours prêt <em>hors deck</em></span></label>` : ''}
              <label class="sw"><input type="checkbox" id="s-mj-always-max" ${s?.mjAlwaysMax ? 'checked' : ''}><span>Valeur maximale des dés</span></label>
              <label class="sw"><input type="checkbox" id="s-mj-auto-hit" ${s?.mjAutoHit ? 'checked' : ''}><span>Réussite automatique <em>sans jet</em></span></label>
              <label class="sw"><input type="checkbox" id="s-apply-armor-set-bonuses" ${_armorSetBonusesChecked(s) ? 'checked' : ''}><span>Bonus de set du porteur <em>dégâts et soins</em></span></label>
              <label class="sw"><input type="checkbox" id="s-count-in-stats" ${_spellStatsChecked(s) ? 'checked' : ''}><span>Compter dans les statistiques</span></label>
            `;
          })()}
          <label class="fc-note">Notes de validation<textarea class="note" id="s-mj-notes" placeholder="Notes ou restrictions du MJ…">${_esc(s?.mjNotes || '')}</textarea></label>
        </div>
      </details>
    </section>
    <aside class="fc-brief" id="fc-brief" aria-label="Aperçu en jeu">
      <div class="cost">
        <div class="cost-t"><span>Par lancer</span> <b id="s-pm-display">0</b> <span id="s-pm-unit"></span></div>
        <div class="res" role="group" aria-label="Ressource dépensée par le lanceur">
          ${_sortCostResourceOptions(selectedCostResource).map(r => {
            const on = selectedCostResource === r.id;
            return `<button type="button" class="rs${on ? ' on' : ''}" data-action="_selectCostRes"
              data-res="${r.id}" aria-pressed="${on}" title="${_esc(r.full)}">${r.id === 'none' ? 'Gratuit' : _esc(r.label)}</button>`;
          }).join('')}
        </div>
        <input type="hidden" id="s-cost-resource" value="${_esc(selectedCostResource)}">
        <input type="hidden" id="s-pm" value="${_esc(s?.pm ?? 0)}">
        <div id="s-pm-breakdown" class="bd"></div>
        <dl id="s-playline"></dl>
        <div id="fc-consumption" hidden></div>
      </div>
      <section id="fc-outcome"></section>
      <section id="fc-compare" hidden>
        <button type="button" data-action="_pinForgeVersion" aria-pressed="false" aria-controls="fc-comparison">Comparer à cette version</button>
        <div id="fc-comparison"></div>
      </section>
      ${STATE.isAdmin && !_weave ? `<section id="cs-rezwrap">
        <div class="zt"><h3>Combinaisons</h3><span>Vue MJ</span></div>
        <div class="rez" id="cs-resonance"></div>
      </section>` : ''}
    </aside>
    </div>
   </div>

   ${_sortEditWasOk ? _revalidateBannerHtml() : ''}
   <footer class="ff">
     <div class="hint" id="s-hint" aria-live="polite"></div>
     <b id="fc-cost-short" aria-live="polite"></b>
     <button type="button" class="cancel" data-action="closeModalDirect">Annuler</button>
     ${_trainingButton('trial')}
     ${_forgeSaveNextHtml(idx, 'save is-next')}
     <button type="button" class="save" data-action="saveSort" data-idx="${idx}" aria-keyshortcuts="Control+s Meta+s" title="Enregistrer (Ctrl+S)">Enregistrer</button>
   </footer>

   </div><!-- /cs-spell-forge -->
  `);

  const modal = document.querySelector('.cs-forge2');
  if (!modal) return;
  _runeHistory = { past:[], future:[], exchange:'' };
  if (idx >= 0 && !preview && selectedCostResource !== 'none' && (s?.costResource || 'pm') === selectedCostResource
      && s?.pm != null && s.pm !== '' && Number.isSafeInteger(Number(s.pm)) && Number(s.pm) >= 0) {
    _runeHistory.savedPrice = { recipe:_forgeKey(runeCounts,selectedCostResource,_weave && _pricingDraft(runeCounts,selectedCostResource,!!noyauSel)),
      hasCore:!!noyauSel, pm:Number(s.pm) };
  }
  if (_weave) _applyWeaveSettings();
  _bindForge(modal);
  _bindConsumablePicker();
  bindSpellArtField();
  _refreshConditionalSections();
  _refreshEnchantStateTuning();
  updateSortPM();
  _forgeHint(null);
  if (idx < 0) requestAnimationFrame(() => {
    if (modal.isConnected && openSeq === _sortOpenSeq) modal.querySelector('#s-nom')?.focus({ preventScroll:true });
  });
  // La bibliothèque est chargée avant l’ouverture : une seule passe,
  // et une empreinte stable dès le premier clic.
  if (!_itemEditCtx) {
    _sortModalBaseline = _snapshotSortModal();
    if (idx >= 0) _sortEditBaseline = preview?.baseline || _sortPlayDraft();
    if (preview) {
      preview.initial = _sortModalBaseline;
      _refreshRevalidateBanner(_sortPlayDraft());
    }
    setModalCloseGuard(_sortModalCloseGuard);
  }
}

function _setForgePane(pane) {
  const root = document.querySelector('.cs-forge2');
  if (!root) return;
  root.dataset.pane = pane;
  _syncForgePanes(root);
}

function _syncForgePanes(root) {
  const section = root.dataset.pane;
  const pinned = section === 'compose' && root.querySelector('[data-pane="compose"]')?.offsetWidth === 0;
  root.querySelectorAll('.fc-panes button').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.pane === (pinned ? 'sheet' : section)));
  });
}

// Ne pas recréer le champ actif à la frappe ou au blur : le clic suivant
// (un mode ou un autre champ) doit toujours arriver sur sa cible.
function _refreshForgeReadings() {
  const s = _buildSortFromDOM();
  const c = _modalChar() || (_itemEditCtx ? _itemPreviewPlaceholderChar() : null);
  if (!c) return;
  const lines = _weaveLines(s);
  const ctx = buildLineCtx(lines, s, c);
  document.querySelectorAll('#s-preview-body .ln[data-line]').forEach(line => {
    const data = ctx[line.dataset.line];
    if (!data?.value) return;
    const label = line.querySelector('.ln-b b');
    const source = line.querySelector('.ln-b s');
    if (label) label.textContent = data.value;
    if (source) source.textContent = data.source || '';
  });
  _updateForecast(s, lines, ctx, _syncForgeFacts(s,c));
  _refreshRevalidateBanner(_sortPlayDraft(s));
}

function _bindForge(modal) {
  if (typeof ResizeObserver !== 'undefined') {
    const observer = new ResizeObserver(() => {
      if (!modal.isConnected) { observer.disconnect(); return; }
      _syncForgePanes(modal);
    });
    observer.observe(modal);
  }
  modal.addEventListener('input', ({target:t}) => {
    if (t.id === 'fc-goal') {
      changeForecastGoal(t);
      t.dataset.adjusted = '1';
      _renderForgeComparison();
      return;
    }
    if (t.id === 's-nom') { _setSortNameRequiredError(false); return; }
    if (t.tagName === 'SELECT' || t.type === 'checkbox' || ['s-mj-notes','s-effet','s-icon-custom','s-art-url'].includes(t.id)) return;
    if (t.dataset.ovr) {
      const field = document.getElementById(t.dataset.ovr);
      if (field) field.value = t.value;
    }
    if (t.id === 's-pm-override' || (_weave && ['rv-recharge','s-portee'].includes(t.id))) _syncForgeCost();
    _refreshForgeReadings();
  });
  modal.addEventListener('change', ({target:t}) => {
    if (t.dataset.change || t.id === 's-catid') return;
    if (t.classList.contains('s-maitrise-active-toggle')) { _setSpellMastery(t); return; }
    if (t.id === 's-enchant-etat') {
      // Une formule réglée sur Renforcé ne doit pas figer le bonus de Rage.
      const previousFormula = document.getElementById('s-enchant-state-dmg-formula');
      if (previousFormula) previousFormula.value = '';
      _refreshEnchantStateTuning();
    }
    if (t.tagName === 'SELECT' || t.type === 'checkbox') _updateSortPreview();
  });
  const button = node => node?.closest?.('.rn button[data-nom]');
  for (const type of ['pointerover','focusin']) modal.addEventListener(type, ev => {
    const target = button(ev.target);
    if (target && target !== button(ev.relatedTarget) && ev.pointerType !== 'touch') _forgeHint(target);
  });
  for (const type of ['pointerout','focusout']) modal.addEventListener(type, ev => {
    if (button(ev.target) && !button(ev.relatedTarget)) _forgeHint(null);
  });
  modal.addEventListener('contextmenu', event => {
    const rn = event.target.closest('.rn[data-nom]');
    if (!rn) return;
    event.preventDefault();
    runeDecrement(rn.dataset.nom);
  });
  modal.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || document.querySelector('.cs-forge-guard')) return;
    if (event.key === 'Escape' && _runeHistory.exchange) {
      event.stopPropagation();
      _chooseExchange();
      return;
    }
    if (event.key === 'Escape' && modal.querySelector('#s-icon-picker')?.style.display === 'block') {
      event.stopPropagation();
      _toggleSortIconPicker();
      modal.querySelector('#s-icon-btn')?.focus();
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      if (!event.target.closest('input, textarea, select, [contenteditable]') && ['z','y'].includes(event.key.toLowerCase())) {
        event.preventDefault();
        if (!event.repeat) _runeTime(event.shiftKey || event.key.toLowerCase() === 'y' ? 1 : -1);
        return;
      }
      if (event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      if (!event.repeat) modal.querySelector('[data-action="saveSort"]')?.click();
      return;
    }
    if (event.target.id === 's-icon-custom' && event.key === 'Enter') {
      event.preventDefault();
      _applyCustomSortIcon();
    }
    if (event.repeat || event.target.closest('input, textarea, select, [contenteditable]')) return;
    const key = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
    const rune = key && RUNE_META[Number(key[1]) - 1];
    if (!rune || modal.querySelector('.compose')?.offsetWidth === 0) return;
    event.preventDefault();
    _changeRune(rune.nom, event.shiftKey ? -1 : 1);
  });
}

// Cache des états en mémoire pour éviter de retaper Firestore à chaque dropdown
let _conditionsLibCache = null;

/** Source unique : lit world/conditions dans Firestore via le module partagé. */
async function _loadAllConditions() {
  if (_conditionsLibCache) return _conditionsLibCache;
  _conditionsLibCache = await loadConditionLibrary();
  setConditionsLibCache(_conditionsLibCache); // alimente aussi le cache de spells-calc.js
  return _conditionsLibCache;
}

function _conditionSupportsSpellUsage(condition, usage) {
  const su = condition?.spellUsage;
  if (!su || typeof su !== 'object') return true; // compat anciens états avant migration
  return usage === 'enchantment' ? !!su.enchantment : !!su.affliction;
}

/** Remplit un <select> d'état (Enchantement OU Affliction) depuis la BDD.
 * `maxRunes` : runes disponibles pour cet état ; un état qui en coûte plus
 * (Invisible, Rage, Paralysé, Pétrifié : 2) est grisé avec son coût. */
function _populateConditionSelect(selectId, savedHiddenId, usage, maxRunes = Infinity) {
  const sel = document.getElementById(selectId);
  if (!sel || sel.dataset.budget === String(maxRunes)) return;
  // Conserver le dernier choix explicite, y compris « Aucun ». Une réduction
  // temporaire du nombre de runes ne doit pas détruire le brouillon.
  if (!('wanted' in sel.dataset)) sel.dataset.wanted = document.getElementById(savedHiddenId)?.value || '';
  const savedVal = sel.dataset.wanted;
  sel.dataset.budget = String(maxRunes);
  const lib = _conditionsLibCache || [];
  const filtered = lib.filter(c => _conditionSupportsSpellUsage(c, usage) || c.id === savedVal);
  if (!lib.length) {
    sel.innerHTML = `<option value="">⚠️ Aucun état en BDD — ouvrir le VTT une fois pour initialiser</option>`;
    return;
  }
  if (!filtered.length) {
    sel.innerHTML = `<option value="">— Aucun état compatible —</option>`;
    return;
  }
  const runeFamily = usage === 'enchantment' ? 'Enchantement' : 'Affliction';
  sel.innerHTML = `<option value="">— Aucun —</option>`
    + filtered.map(c => {
      const cost = conditionSpellRunes(c);
      const tooCostly = cost > maxRunes;
      const costLbl = cost > 1 ? ` (${cost} runes${tooCostly ? ` ${runeFamily} requises` : ''})` : '';
      const selected = c.id === savedVal && !tooCostly;
      return `<option value="${_esc(c.id)}" title="${_esc(c.desc||'')}" ${selected?'selected':''} ${tooCostly?'disabled':''}>${_esc(c.icon||'')} ${_esc(c.label)}${costLbl}</option>`;
    }).join('');
  const extra = sel.classList.contains('s-enchant-extra');
  if (extra) _updateEtatDesc(sel);
  sel.onchange = () => {
    sel.dataset.wanted = sel.value;
    if (extra) _updateEtatDesc(sel);
    // Un état d'Enchantement à 2 runes occupe les deux : moins d'états supplémentaires.
    if (selectId === 's-enchant-etat') _renderEnchantExtraSlots();
  };
}

// Runes consommées par l'état choisi dans un <select> (1 si rien / état simple).
function _selectedStateRuneCost(selectId) {
  const id = document.getElementById(selectId)?.value || '';
  return id ? conditionSpellRunes((_conditionsLibCache || []).find(c => c.id === id)) : 1;
}

// Affiche sous un <select> d'état la description de l'état choisi → on comprend
// l'effet sans le deviner depuis le seul intitulé. Boîte créée à la volée après
// le select, réutilisée aux re-populations, masquée si « — Aucun — ».
function _updateEtatDesc(sel) {
  if (!sel) return;
  let box = sel.nextElementSibling;
  if (!box || !box.classList?.contains('cs-etat-desc')) {
    box = document.createElement('div');
    box.className = 'cs-etat-desc';
    sel.insertAdjacentElement('afterend', box);
  }
  const lib = Array.isArray(_conditionsLibCache) ? _conditionsLibCache : [];
  const cond = sel.value ? lib.find(c => c.id === sel.value) : null;
  if (cond?.desc) {
    box.innerHTML = `<span class="cs-etat-desc-ic">${cond.icon || '✨'}</span><span>${_esc(cond.desc)}</span>`;
    box.hidden = false;
  } else {
    box.hidden = true;
    box.textContent = '';
  }
}

function _populateEnchantEtatSelect()    { return _populateConditionSelect('s-enchant-etat', 's-enchant-etat-saved', 'enchantment', _runeCountsEdit?.Enchantement || 0); }

// États d'enchantement SUPPLÉMENTAIRES : 1 sélecteur par rune Enchantement en plus
// du premier. Idempotent (ne reconstruit que si le nombre change → préserve les choix).
function _renderEnchantExtraSlots() {
  const container = document.getElementById('s-enchant-extra-slots');
  if (!container) return;
  // Le 1er état (s-enchant-etat) consomme 1 rune, ou 2 pour Invisible / Rage.
  const needed = Math.max(0, (_runeCountsEdit?.Enchantement || 0) - _selectedStateRuneCost('s-enchant-etat'));
  const existing = container.querySelectorAll('select.s-enchant-extra').length;
  if (existing === needed && container.dataset.rendered === '1') return;   // rien à refaire
  container.querySelectorAll('select.s-enchant-extra').forEach((el, i) => { _enchantExtraSavedEdit[i] = el.value; });
  const saved = i => _enchantExtraSavedEdit[i] ?? '';
  container.dataset.rendered = '1';
  if (needed === 0) { container.innerHTML = ''; return; }
  container.innerHTML = Array.from({ length: needed }, (_, i) => `
    <div class="form-group">
      <label for="s-enchant-etat-${i + 1}">État ${i + 2}</label>
      <select class="input-field s-enchant-extra" id="s-enchant-etat-${i + 1}">
        <option value="">— Aucun —</option>
      </select>
      <input type="hidden" id="s-enchant-etat-${i + 1}-saved" value="${_esc(saved(i))}">
    </div>`).join('');
  for (let i = 0; i < needed; i++) {
    // États supplémentaires : 1 rune chacun (un état à 2 runes se choisit en 1er).
    _populateConditionSelect(`s-enchant-etat-${i + 1}`, `s-enchant-etat-${i + 1}-saved`, 'enchantment', 1);
  }
}
// Liste ordonnée des états d'enchantement choisis (1er + supplémentaires non vides).
function _collectEnchantEtatIds() {
  const ids = [];
  const first = document.getElementById('s-enchant-etat')?.value || '';
  if (first) ids.push(first);
  document.querySelectorAll('#s-enchant-extra-slots select.s-enchant-extra').forEach(sel => {
    if (sel.value) ids.push(sel.value);
  });
  return ids;
}
function _populateAfflictionEtatSelect() { return _populateConditionSelect('s-affliction-etat', 's-affliction-etat-saved', 'affliction', _runeCountsEdit?.Affliction || 0); }

function _refreshEnchantStateTuning() {
  const wrap = document.getElementById('s-enchant-state-tuning');
  if (!wrap) return;
  const id = document.getElementById('s-enchant-etat')?.value || '';
  const condition = id ? _conditionsLibCache?.find(c => c.id === id) : null;
  const effects = condition?.effects || {};
  const hasMove = effects.movementBonus != null;
  const hasDmg = !!effects.dmgDealtBonus && (effects.dmgDealtBonusScalesWithPower !== false
    || !!document.getElementById('s-enchant-state-dmg-formula')?.value?.trim());
  const move = document.getElementById('s-enchant-move-tune');
  const dmg = document.getElementById('s-enchant-dmg-tune');
  if (move) move.style.display = hasMove ? '' : 'none';
  if (dmg) dmg.style.display = hasDmg ? '' : 'none';
  wrap.style.display = (hasMove || hasDmg) ? '' : 'none';
  _refreshAutoValChips();
  _collapseEnchantStateAutoIfMatching('s-enchant-state-move-bonus');
  _collapseEnchantStateAutoIfMatching('s-enchant-state-dmg-formula');
}

function _collapseEnchantStateAutoIfMatching(fieldId) {
  const input = document.getElementById(fieldId);
  const auto = document.getElementById(`${fieldId}-autoval`);
  const edit = document.getElementById(`${fieldId}-edit`);
  const display = document.getElementById(`${fieldId}-display`);
  const wrap = display?.parentElement;
  if (!input || !auto || !edit || !display || !wrap) return;
  if (!input.value.trim()) return;
  if (input.value.trim() !== auto.textContent.trim()) return;
  input.value = '';
  edit.style.display = 'none';
  display.style.display = '';
  wrap.classList.remove('is-custom');
}

function _calcEnchantStateMoveAuto(s) {
  const id = s?.enchantEtatId || '';
  const condition = id ? _conditionsLibCache?.find(c => c.id === id) : null;
  const baseRaw = condition?.effects?.movementBonus;
  if (baseRaw == null) return '';
  const base = Number.isFinite(parseInt(baseRaw)) ? parseInt(baseRaw) : 0;
  const nbAmp = (s?.runes || []).filter(r => r === 'Amplification').length;
  return String(base + nbAmp);
}

function _calcEnchantStateDmgAuto(s) {
  const id = s?.enchantEtatId || '';
  const condition = id ? _conditionsLibCache?.find(c => c.id === id) : null;
  if (!condition?.effects?.dmgDealtBonus) return '';
  if (condition.effects.dmgDealtBonusScalesWithPower === false) {
    return conditionDamageScale(condition.effects);
  }
  const nbP = (s?.runes || []).filter(r => r === 'Puissance').length;
  return `${1 + nbP}d4 +2`;
}

// Avec Dispersion, l’Amplification produit plusieurs poses de la zone.
// Garder le réglage de mouvement en mémoire si l'on retire Dispersion.
function _forgeAmpMode(counts = _runeCountsEdit) {
  if (_weave) return _weave.effect === 'move' ? 'deplacement' : 'zone';
  if (!counts?.Amplification || counts.Dispersion || counts.Enchantement) return 'zone';
  return document.getElementById('s-amp-mode')?.value || 'zone';
}

function _calcRegenerationAuto(s) {
  if (s?.runeV2?.effect === 'regen') return periodicHealingFormula(s.runeV2);
  const runes = s?.runes || [];
  const nbProt = runes.filter(r => r === 'Protection').length;
  const nbAff = runes.filter(r => r === 'Affliction').length;
  return nbProt > 0 && nbAff > 0 ? `${nbProt + nbAff}d4` : '';
}

/** Re-style les boutons de type + ajuste la visibilité des sections conditionnelles. */
function _syncTypeButtons() {
  ['offensif', 'defensif', 'utilitaire'].forEach(t => {
    const btn = document.getElementById(`s-type-${t}`);
    if (btn) {
      btn.classList.toggle('on', _sortTypesEdit.has(t));
      btn.setAttribute('aria-pressed', String(_sortTypesEdit.has(t)));
    }
  });
}

function _applyTypeChange() {
  _syncTypeButtons();
  _refreshConditionalSections();
  _updateSortPreview();
}

/** Met à jour la visibilité des sections Dégâts/Soin selon types + runes + mode protection.
 *  Soin n'apparaît que si le mode Protection est explicitement 'soin' (ne s'affiche jamais
 *  en mode CA pour éviter la confusion avec le Bouclier réactif).
 */
function _refreshConditionalSections() {
  const isOffensive = _sortTypesEdit.has('offensif');
  const isSupport   = _sortTypesEdit.has('defensif');
  const counts = _weave ? _runeCounts(forgeSpell({},_weave)) : _runeCountsEdit || {};
  const hasProt     = (counts.Protection || 0) > 0;
  const hasAmp      = (counts.Amplification || 0) > 0;
  const hasEnchant  = (counts.Enchantement || 0) > 0;
  const hasAffliction = (counts.Affliction || 0) > 0;
  const protMode    = document.getElementById('s-prot-mode')?.value || 'ca';
  const isDepl = _forgeAmpMode(counts) === 'deplacement';
  const composing = _buildSortFromDOM();
  const combos = new Set(_activeCombos(composing).map(combo => combo.id));
  const isCoupChance = combos.has('coup_chance');
  const dSec = document.getElementById('s-degats-section');
  const sSec = document.getElementById('s-soin-section');
  // Affliction supprime les dégâts d'impact : la rune Puissance scale le DoT
  // de l'affliction, pas un dégât direct. Le mode Déplacement les supprime aussi.
  // Invocation : le sort n'a pas de dégâts propres (la créature frappe) → masque
  // la section Dégâts même en offensif (Puissance scale l'attaque de l'invocation).
  const anyInvoc = (counts.Invocation || 0) > 0;
  // Branche Lacération d'Affliction (ou legacy rune) : frappe toujours l'attaque
  // de base → section Dégâts visible même si « offensif » n'est pas coché, et
  // l'affliction n'est PAS en suppression d'impact dans ce mode.
  const _afflMode = document.getElementById('s-affliction-mode')?.value || 'dot';
  const isLaceration = (counts.Lacération || 0) > 0 || (hasAffliction && _afflMode === 'laceration');
  const isRegen = combos.has('regeneration');
  const hasAfflictionDebuff = hasAffliction && _afflMode !== 'laceration';
  if (dSec) dSec.style.display = ((isOffensive || isLaceration) && !isCoupChance && !hasAfflictionDebuff && !isDepl && !anyInvoc) ? '' : 'none';
  // Combo Drain : sort offensif + Protection → la Protection devient un vol de vie %.
  // On masque alors le choix CA/Soin et leurs montants, et on affiche l'indicateur.
  const isDrain = combos.has('drain');
  const isBaseHeal = !hasProt && (_weave ? _weave.effect === 'heal' : isSupport && !hasEnchant && hasAmp && !isDepl);
  const protSec = document.getElementById('s-prot-section');
  const affSec = document.getElementById('s-affliction-section');
  const regenSec = document.getElementById('s-regeneration-section');
  const enchantSec = document.getElementById('s-enchant-section');
  const ampSec = document.getElementById('s-amp-section');
  const affModes = document.getElementById('s-affliction-modes');
  const protGroup = document.getElementById('s-prot-mode-group');
  const caSec     = document.getElementById('s-ca-section');
  const drainEl   = document.getElementById('s-prot-drain');
  if (protSec) protSec.style.display = (hasProt && !isRegen) ? '' : 'none';
  if (affSec)  affSec.style.display  = (hasAffliction && !isRegen) ? '' : 'none';
  if (regenSec)  regenSec.style.display  = isRegen ? '' : 'none';
  if (enchantSec) enchantSec.style.display = hasEnchant ? '' : 'none';
  // Les options ne sont reconstruites que si le budget de leur rune change.
  _populateAfflictionEtatSelect();
  _populateEnchantEtatSelect();
  _renderEnchantExtraSlots();
  if (ampSec) ampSec.style.display = (hasAmp && !hasEnchant) ? '' : 'none';
  if (affModes) affModes.style.display = isRegen || combos.has('sentinelle') ? 'none' : '';
  const note = document.getElementById('s-affliction-sentinelle-note');
  if (note) note.style.display = combos.has('sentinelle') ? '' : 'none';
  // Note de combo « Lacération portée » : Enchantement (État) + Affliction Lacération
  // (hors Sentinelle). Prévient le joueur que la Lacération est conférée à l'allié.
  const portedNote = document.getElementById('s-affliction-ported-note');
  if (portedNote) {
    const afflMode = document.getElementById('s-affliction-mode')?.value || 'dot';
    const enchMode = document.getElementById('s-enchant-mode')?.value || 'etat';
    portedNote.style.display = (hasEnchant && enchMode === 'etat' && afflMode === 'laceration' && !anyInvoc) ? '' : 'none';
  }
  if (protGroup) protGroup.style.display = (isDrain || isRegen) ? 'none' : '';
  // Multi-modes : chaque section suit la présence de son mode sur au moins une rune.
  const _pModes = hasProt ? _protModesNow() : [];
  const _restore = _pModes.find(m => m === 'soin' || m === 'mana') || null;
  if (caSec)     caSec.style.display     = (!isDrain && !isRegen && (_pModes.includes('ca') || (!_pModes.length && protMode === 'ca'))) ? '' : 'none';
  if (sSec) {
    // Section « montant » partagée par Soin (PV) et Régénération de PM (Mana).
    sSec.style.display = (!isDrain && !isRegen && ((hasProt && !!_restore) || isBaseHeal)) ? '' : 'none';
    const sLbl = sSec.querySelector('.cs-spell-autoval-label');
    if (sLbl) sLbl.textContent = (hasProt && _restore === 'mana') ? '💙 Régénération de PM' : '💚 Soin';
  }
  // Le réglage est présenté dans le premier effet qui l'utilise. Les sorts
  // mixtes ne l'affichent donc qu'une fois, tandis qu'un soin pur le conserve
  // bien dans sa propre section.
  const damageMastery = document.getElementById('s-maitrise-damage');
  const healMastery = document.getElementById('s-maitrise-heal');
  const damageVisible = !!dSec && dSec.style.display !== 'none';
  const healVisible = !!sSec && sSec.style.display !== 'none';
  if (damageMastery) damageMastery.style.display = damageVisible ? '' : 'none';
  if (healMastery) healMastery.style.display = healVisible && !damageVisible ? '' : 'none';
  if (drainEl) {
    drainEl.style.display = isDrain ? '' : 'none';
    if (isDrain) {
      const pctEl = document.getElementById('s-prot-drain-pct');
      if (pctEl) pctEl.textContent = Math.round(_calcDrainPct(composing) * 100);
      const who = document.getElementById('s-prot-drain-who');
      if (who) who.textContent = composing.runeV2?.effect === 'transfer' ? 'Sur l’allié le plus blessé à 3 cases' : 'Sur le lanceur';
    }
  }
  // Section Invocation générique : rune Invocation seule (hors combos Sentinelle/Arme invoquée)
  const hasInvoc = anyInvoc && !combos.has('sentinelle') && !combos.has('arme_invoquee');
  const iSec = document.getElementById('s-invocation-section');
  if (iSec) iSec.style.display = hasInvoc ? '' : 'none';
  if (hasInvoc) _refreshInvocationDerived();
  const empty = document.getElementById('s-effects-empty');
  if (empty) {
    const visibleIds = [
      's-degats-section', 's-prot-section', 's-soin-section', 's-regeneration-section',
      's-allonge-section', 's-enchant-section', 's-affliction-section', 's-action-rune-section',
      's-amp-section', 's-invocation-section',
    ];
    const hasVisible = visibleIds.some(id => {
      const el = document.getElementById(id);
      return el && el.style.display !== 'none';
    });
    empty.style.display = hasVisible ? 'none' : '';
  }
}

function _toggleSortType(type) {
  if (_sortTypesEdit.has(type)) _sortTypesEdit.delete(type);
  else _sortTypesEdit.add(type);
  _applyTypeChange();
}

// ── Configuration de l'invocation (modale depuis la carte du sort) ─────────────
//    Les actions = vrais sorts, édités via la modale de sort complète
//    (editItemSpell). La modale de config N'EST PAS un éditeur de sort → ouvrir
//    l'éditeur d'action par-dessus ne crée aucun conflit d'état (pattern boutique).
function _invCfgSort() {
  const c = STATE.activeChar;
  return c ? (c.deck_sorts || [])[_invCfgIdx] : null;
}
// Bouton 🐾 de la carte du sort → SÉLECTEUR d'invocations de la bibliothèque.
export async function openInvocationConfig(idx) {
  const c = _getCurrentSpellChar(); if (!c) return;
  const s = (c.deck_sorts || [])[idx]; if (!s) return;
  if (s.runeV2?.balance) {
    _itemEditCtx = null;
    await openSortModal(idx,s);
    const section = document.getElementById('s-invocation-section');
    if (!section || _sortEditIdx !== idx) return;
    _setForgePane('sheet');
    _sortTunedEdit.add('inv');
    _updateSortPreview();
    section.scrollIntoView({block:'nearest'});
    section.querySelector('.spell-inv-mode-btn.is-on')?.focus({preventScroll:true});
    return;
  }
  _invCfgIdx = idx;
  _itemEditCtx = null;
  openModal(`🐾 Invocations — ${_esc(s.nom || 'Sort')}`, _renderInvSelectBody());
}
function _invSelTitle() { const s = _invCfgSort(); return `🐾 Invocations — ${_esc(s?.nom || 'Sort')}`; }
function _renderInvSelectBody() {
  const s = _invCfgSort(); if (!s) return '<div style="padding:1rem">Sort introuvable.</div>';
  const nbInv = (s.runes || []).filter(r => r === 'Invocation').length || 1;
  const lib = _libInvs();
  const selection = normalizeInvocationSelection(s.invocation);
  const sel = selection.ids;
  const selCount = sel.filter(id => lib.some(iv => String(iv.id) === id)).length;
  const cards = lib.map(iv => {
    const st = normalizeInvocationStats(iv.stats);
    const derived = calculateInvocationDerivedStats(iv);
    const touch = st.toucher + invocationStatModifier(st, st.toucherStat);
    const damageMod = invocationStatModifier(st, st.degatsStat);
    const on = sel.includes(String(iv.id));
    return `<button type="button" class="cs-invsel-card${on?' is-on':''}" data-action="_toggleInvSelect" data-id="${_esc(iv.id)}">
      <span class="cs-invsel-portrait">${iv.image ? `<img src="${iv.image}" alt="">` : '🐾'}</span>
      <span class="cs-invsel-body"><span class="cs-invsel-name">${_esc(iv.nom || 'Invocation')}</span>
      <span class="cs-invsel-stats">⭐ Niv. ${st.niveau} · ❤️ ${derived.pv} · 💧 ${derived.pmMax} · 🛡️ ${derived.ca} · 🃏 ${getPreparedInvocationActions(iv).length}/${derived.deckMax} · 🎯 ${_invSigned(touch)} · ⚔️ ${_esc(st.attaque)}${damageMod ? ` ${_invSigned(damageMod)}` : ''} · 🏹 ${st.portee}</span></span>
      <span class="cs-invsel-check">${on ? '✓' : '+'}</span>
    </button>`;
  }).join('');
  return `<div class="cs-invsel">
    <div class="cs-invsel-hd">Ce sort peut placer jusqu'à <b>${nbInv}</b> invocation${nbInv>1?'s':''} par lancement. Choisis les créatures auxquelles il donne accès.</div>
    <div class="cs-invsel-scope" role="group" aria-label="Invocations autorisées">
      <button type="button" class="cs-invsel-scope-btn${selection.mode === 'all' ? ' is-on' : ''}" data-action="_setInvSelectMode" data-mode="all" aria-pressed="${selection.mode === 'all'}"><b>🌐 Toutes</b><small>Toute la bibliothèque</small></button>
      <button type="button" class="cs-invsel-scope-btn${selection.mode === 'selected' ? ' is-on' : ''}" data-action="_setInvSelectMode" data-mode="selected" aria-pressed="${selection.mode === 'selected'}"><b>🐾 Sélection</b><small>${plural(selCount, 'autorisée')}</small></button>
    </div>
    ${selection.mode === 'selected'
      ? (lib.length ? `<div class="cs-invsel-list">${cards}</div>`
        : `<div class="cs-invsel-empty">Aucune invocation en bibliothèque.<br><button type="button" class="btn btn-gold btn-sm" data-action="openInvocationLibrary" style="margin-top:.5rem">🐾 Créer une invocation</button></div>`)
      : `<div class="cs-invsel-all">Le sort utilisera automatiquement toute la bibliothèque actuelle et future.</div>`}
    <div class="cs-invsel-foot">
      <button type="button" class="btn btn-outline btn-sm" data-action="openInvocationLibrary">🐾 Gérer la bibliothèque</button>
      <button type="button" class="btn btn-gold" data-action="closeModalDirect">Terminé</button>
    </div>
  </div>`;
}
async function _toggleInvSelect(id) {
  const c = STATE.activeChar; const s = _invCfgSort(); if (!s) return;
  const previous = s.invocation;
  let ids = [...normalizeInvocationSelection(previous).ids];
  if (ids.includes(id)) ids = ids.filter(x => x !== id);
  else ids.push(id);
  s.invocation = { ...(previous || {}), mode: 'selected', ids };
  if (!(await trySave(spellHostCollection(c), c.id, { deck_sorts: c.deck_sorts }))) {
    s.invocation = previous;
    return;
  }
  updateModalContent(_invSelTitle(), _renderInvSelectBody());
  _sortsRerender?.();
}
async function _setInvSelectMode(mode) {
  const c = STATE.activeChar; const s = _invCfgSort(); if (!c || !s) return;
  const previous = s.invocation;
  const selection = normalizeInvocationSelection(previous);
  s.invocation = { ...(previous || {}), mode: mode === 'selected' ? 'selected' : 'all', ids: selection.ids };
  if (!(await trySave(spellHostCollection(c), c.id, { deck_sorts: c.deck_sorts }))) {
    s.invocation = previous;
    return;
  }
  updateModalContent(_invSelTitle(), _renderInvSelectBody());
  _sortsRerender?.();
}
function _refreshInvocationConfig() {
  const s = _invCfgSort(); if (!s) return;
  updateModalContent(`🐾 Invocation — ${_esc(s.nom || 'Sort')}`, _renderInvocationConfigBody());
}
function _renderInvocationConfigBody() {
  const s = _invCfgSort(); if (!s) return '<div style="padding:1rem">Sort introuvable.</div>';
  const iv  = _calcInvocationStats(s);
  const img = s.invocation?.image;
  const acts = Array.isArray(s.invocation?.actions) ? s.invocation.actions : [];
  const _invCalcChar = _invocationCalcChar(s); // base de calcul = attaque de la créature
  const dureeStr = iv.concentration ? 'Concentration' : `${iv.duree} tour${iv.duree>1?'s':''}`;
  return `
    <div class="inv-cfg">
      <div class="inv-cfg-head">
        <div class="inv-cfg-portrait">${img ? `<img src="${img}" alt="">` : '<span>🐾</span>'}</div>
        <div class="inv-cfg-vitals">
          <span class="inv-cfg-vital">❤️ <b>${iv.pv}</b> PV</span>
          <span class="inv-cfg-vital">🛡️ CA <b>${iv.ca}</b></span>
          <span class="inv-cfg-vital">⚔️ <b>${_esc(iv.attaque)}</b> · +${iv.toucher}</span>
          <span class="inv-cfg-vital">👢 <b>${iv.deplacement}</b></span>
          <span class="inv-cfg-vital">⏱️ <b>${dureeStr}</b></span>
        </div>
      </div>
      <div class="inv-cfg-hint">Les stats et l'image se règlent dans l'éditeur du sort. Ici, conçois les <b>actions</b> de la créature — chacune s'édite avec la modale de sort complète (runes, dégâts, effets…).</div>
      <div class="inv-cfg-actions-hd">
        <span>🎬 Actions de la créature</span>
        <button type="button" class="btn btn-gold btn-sm" data-action="_invCfgAddAction">＋ Nouvelle action</button>
      </div>
      <div class="inv-cfg-list">
        ${acts.length ? acts.map((a, ai) => {
          // Dégâts calculés sur la base de l'ATTAQUE de la créature (pas l'arme du perso)
          const _off = _getSortTypes(a).includes('offensif') || _hasLaceration(a);
          const _dmg = _off ? _calcSortDegats(a, _invCalcChar) : '';
          const _meta = [
            _dmg ? `🎲 ${_esc(_dmg)}` : '',
            Array.isArray(a.runes) && a.runes.length ? `${a.runes.length} rune${a.runes.length>1?'s':''}` : 'sans rune',
            a.pm ? `${a.pm} PM` : '',
          ].filter(Boolean).join(' · ');
          return `
          <div class="inv-cfg-act">
            <div class="inv-cfg-act-main" data-action="_invCfgEditAction" role="button" data-aidx="${ai}">
              <span class="inv-cfg-act-name">🎬 ${_esc(a.nom || 'Action')}</span>
              <span class="inv-cfg-act-meta">${_meta}</span>
            </div>
            <button type="button" class="btn-icon" data-action="_invCfgEditAction" data-aidx="${ai}" title="Modifier">✏️</button>
            <button type="button" class="btn-icon" data-action="_invCfgDeleteAction" data-aidx="${ai}" title="Supprimer">🗑️</button>
          </div>`;
        }).join('') : '<div class="inv-cfg-empty">Aucune action. Crée la première attaque ou capacité de la créature.</div>'}
      </div>
      <div class="inv-cfg-foot">
        <button type="button" class="btn btn-outline" data-action="closeModalDirect">Fermer</button>
      </div>
    </div>`;
}
// Contexte de calcul "créature" : ses actions se basent sur l'ATTAQUE de
// l'invocation (ex. 1d4 +2), pas sur l'arme du personnage. On fabrique un perso
// virtuel neutre (stats 10 → mod 0) dont l'arme principale = l'attaque de la créature.
function _invocationCalcChar(invSort) {
  const iv = _calcInvocationStats(invSort || {});
  return {
    id: '__invocationCalc',
    nom: invSort?.nom ? `Créature (${invSort.nom})` : 'Créature invoquée',
    stats: { force:10, dexterite:10, constitution:10, intelligence:10, sagesse:10, charisme:10 },
    statsBonus: {},
    equipement: { 'Main principale': {
      nom: 'Attaque de la créature', degats: iv.attaque,
      statAttaque: 'force', toucherStat: 'force', degatsStat: 'force',
      portee: 1, isDefault: true,
    } },
    maitrises: {}, sort_cats: [], deck_sorts: [], inventaire: [], elements: [],
    allNoyaux: true,
  };
}
function _invCfgAddAction() {
  const s = _invCfgSort(); if (!s) return;
  if (!s.invocation) s.invocation = {};
  if (!Array.isArray(s.invocation.actions)) s.invocation.actions = [];
  editItemSpell({ actions: s.invocation.actions }, -1, _invCfgOnActionSave, _invocationCalcChar(s));
}
function _invCfgEditAction(aidx) {
  const s = _invCfgSort(); if (!s?.invocation?.actions) return;
  editItemSpell({ actions: s.invocation.actions }, parseInt(aidx), _invCfgOnActionSave, _invocationCalcChar(s));
}
async function _invCfgOnActionSave(holder) {
  const c = STATE.activeChar, s = _invCfgSort(); if (!c || !s) return;
  if (!s.invocation) s.invocation = {};
  s.invocation.actions = holder.actions;
  await trySave(spellHostCollection(c), c.id, { deck_sorts: c.deck_sorts });
  _refreshInvocationConfig();       // la modale de config est déjà restaurée (popModal)
}
async function _invCfgDeleteAction(aidx) {
  const c = STATE.activeChar, s = _invCfgSort(); if (!c || !s?.invocation?.actions) return;
  if (!await confirmModal('Supprimer cette action ?')) return;
  s.invocation.actions.splice(parseInt(aidx), 1);
  await trySave(spellHostCollection(c), c.id, { deck_sorts: c.deck_sorts });
  _refreshInvocationConfig();
}
// Bloc image : aperçu + boutons (mode normal). Le cropper inline remplace ce
// contenu pendant le cadrage (cf. _invStartCrop).
function _renderInvImageBlock() {
  return `
    <div class="cs-inv-img-preview">${_invImageEdit ? `<img src="${_invImageEdit}" alt="">` : '<span>🐾</span>'}</div>
    <div class="cs-inv-img-actions">
      <button type="button" class="btn btn-outline btn-sm" data-action="_invPickImage">${_invImageEdit ? '🔄 Changer' : '⬆ Image'}</button>
      ${_invImageEdit ? `<button aria-label="Retirer l’image" type="button" class="btn btn-outline btn-sm" data-action="_invClearImage">✕</button>` : ''}
    </div>`;
}
function _refreshInvImageBlock() {
  const el = document.getElementById('s-inv-img-block');
  if (el) el.innerHTML = _renderInvImageBlock();
}
function _invPickImage() {
  pickImageFile({ onImage: ({ dataUrl }) => _invStartCrop(dataUrl) });
}
// Cadrage INLINE (pas de modale imbriquée → aucune perte de saisie de l'éditeur)
function _invStartCrop(dataUrl) {
  const host = document.getElementById('s-inv-img-block'); if (!host) return;
  host.innerHTML = `
    ${panZoomCropHTML({ idPrefix: 'inv-crop', viewSize: 200 })}
    <div class="cs-inv-crop-actions">
      <button type="button" class="btn btn-outline btn-sm" data-action="_invCropCancel">Annuler</button>
      <button type="button" class="btn btn-gold btn-sm" data-action="_invCropSave">✅ Valider</button>
    </div>`;
  requestAnimationFrame(() => {
    _invCrop?.destroy?.();
    _invCrop = attachPanZoomCrop({ idPrefix: 'inv-crop', dataUrl, viewSize: 200, outputSize: 256 });
  });
}
function _invCropSave() {
  const b64 = _invCrop?.getBase64();
  _invCrop?.destroy?.(); _invCrop = null;
  if (b64) {
    _invImageEdit = b64;
    const hid = document.getElementById('s-inv-image'); if (hid) hid.value = b64;
  }
  _refreshInvImageBlock();
  _updateSortPreview();
}
function _invCropCancel() {
  _invCrop?.destroy?.(); _invCrop = null;
  _refreshInvImageBlock();
}
function _invClearImage() {
  _invImageEdit = '';
  const hid = document.getElementById('s-inv-image'); if (hid) hid.value = '';
  _refreshInvImageBlock();
  _updateSortPreview();
}
// Met à jour les placeholders (valeurs dérivées) selon les runes courantes.
function _refreshInvocationDerived() {
  const runes = _buildRunesFromCounts();
  const d = _calcInvocationStats({ runes });
  const set = (id, val) => { const el = document.getElementById(id); if (el) el.placeholder = String(val); };
  set('s-inv-attaque', d.attaque); set('s-inv-toucher', d.toucher); set('s-inv-pv', d.pv);
  set('s-inv-ca', d.ca); set('s-inv-deplacement', d.deplacement); set('s-inv-duree', d.duree);
}
// Portée d'un sort d'invocation : toute la bibliothèque ou une liste autorisée.
// Cette portée ne limite pas le nombre placé (toujours 1 par rune Invocation).
function _buildInvocationFromDOM() {
  if (!((_runeCountsEdit?.Invocation || 0) > 0)) return null;
  const previous = normalizeInvocationSelection(_invOriginal);
  const mode = _invocationModeFromDOM(false, previous.mode);
  if (mode === 'spirit') return {mode,ids:[]};
  const inputs = document.querySelectorAll('input[name="s-invocation-id"]');
  const ids = inputs.length ? _invocationIdsFromDOM(false) : previous.ids;
  if (_weave?.balance) return {mode,ids:mode === 'selected' ? ids : []};
  // Conserve les éventuelles stats/actions inline des très anciens sorts.
  return { ...(_invOriginal || {}), mode, ids };
}

// ══════════════════════════════════════════════════════════════════════════════
// BIBLIOTHÈQUE D'INVOCATIONS (par personnage : c.invocations[])
// Chaque invocation = instance unique { id, nom, image, stats:{attaque,toucher,pv,
// ca,deplacement,pmMax}, actions:[], currentHp, currentPm }. La rune Invocation
// d'un sort peut en autoriser une sélection ou toute la bibliothèque. Stats finales au lancement = base + bonus de
// runes (_calcSummonStats, côté VTT). Les PV/PM courants persistent entre apparitions.
// ══════════════════════════════════════════════════════════════════════════════
let _libInvIdx = -1; // index de l'invocation de la bibliothèque en cours d'édition

function _libInvs() { return Array.isArray(STATE.activeChar?.invocations) ? STATE.activeChar.invocations : []; }
function _libInvCurrent() { return _libInvs()[_libInvIdx] || null; }
function _invUuid() { return 'inv_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function _ensureInvActionDeckState(iv) {
  if (!iv || !Array.isArray(iv.actions)) return;
  const deckMax = calculateInvocationDerivedStats(iv).deckMax;
  let prepared = 0;
  for (const action of iv.actions) {
    if (action?.invocationPrepared === false) continue;
    action.invocationPrepared = prepared < deckMax;
    if (action.invocationPrepared) prepared++;
  }
}
async function _saveLibInvs() {
  const c = STATE.activeChar; if (!c) return;
  await trySave(spellHostCollection(c), c.id, { invocations: c.invocations || [] });
}

// ── Manager : liste des invocations du perso ──────────────────────────────────
export function openInvocationLibrary() {
  const c = STATE.activeChar; if (!c) return;
  if (!Array.isArray(c.invocations)) c.invocations = [];
  _libInvIdx = -1;
  openModal('🐾 Mes invocations', _renderInvLibraryBody());
}
function _refreshInvLibrary() { updateModalContent('🐾 Mes invocations', _renderInvLibraryBody()); }
function _renderInvLibraryBody() {
  const invs = _libInvs();
  const cards = invs.map((iv, i) => {
    const st = normalizeInvocationStats(iv.stats);
    const derived = calculateInvocationDerivedStats(iv);
    const touch = st.toucher + invocationStatModifier(st, st.toucherStat);
    const damageMod = invocationStatModifier(st, st.degatsStat);
    const hpTxt = (iv.currentHp != null && iv.currentHp < derived.pv) ? `${iv.currentHp}/${derived.pv}` : derived.pv;
    return `<div class="cs-invlib-card">
      <div class="cs-invlib-portrait">${iv.image ? `<img src="${iv.image}" alt="">` : '<span>🐾</span>'}</div>
      <div class="cs-invlib-info">
        <div class="cs-invlib-name">${_esc(iv.nom || 'Invocation')}</div>
        <div class="cs-invlib-stats">⭐ Niv. ${st.niveau} · ❤️ ${hpTxt} · 💧 ${derived.pmMax} · 🛡️ ${derived.ca} · 🃏 ${getPreparedInvocationActions(iv).length}/${derived.deckMax} · 🎯 ${_invSigned(touch)} · ⚔️ ${_esc(st.attaque)}${damageMod ? ` ${_invSigned(damageMod)}` : ''} · 🏹 ${st.portee}</div>
      </div>
      <div class="cs-invlib-actions">
        <button type="button" class="btn-icon" data-action="_editLibInv" data-idx="${i}" title="Modifier">✏️</button>
        <button type="button" class="btn-icon" data-action="_deleteLibInv" data-idx="${i}" title="Supprimer">🗑️</button>
      </div>
    </div>`;
  }).join('');
  return `<div class="cs-invlib">
    <div class="cs-invlib-hint">Crée tes créatures à l'avance (stats, image, actions). Chaque sort à rune <b>Invocation</b> peut ensuite autoriser toute la bibliothèque ou seulement certaines créatures (1 placée par rune). Chaque invocation garde ses PV/PM entre deux apparitions.</div>
    <div class="cs-invlib-list">${cards || '<div class="cs-invlib-empty">Aucune invocation. Crée ta première créature.</div>'}</div>
    <div class="cs-invlib-foot">
      <button type="button" class="btn btn-gold" data-action="_editLibInv" data-idx="-1">＋ Nouvelle invocation</button>
      <button type="button" class="btn btn-outline" data-action="closeModalDirect">Fermer</button>
    </div>
  </div>`;
}

// ── Éditeur d'une invocation de la bibliothèque ───────────────────────────────
function _editLibInv(idx) {
  const c = STATE.activeChar; if (!c) return;
  if (!Array.isArray(c.invocations)) c.invocations = [];
  if (idx < 0) {
    c.invocations.push({ id: _invUuid(), nom: '', image: '', stats: normalizeInvocationStats(), actions: [], currentHp: null, currentPm: null });
    _libInvIdx = c.invocations.length - 1;
  } else {
    _libInvIdx = idx;
  }
  _ensureInvActionDeckState(_libInvCurrent());
  _invImageEdit = _libInvCurrent()?.image || '';
  openModal('🐾 Invocation', _renderLibInvEditorBody());
}
function _refreshLibInvEditor() {
  // Re-synchronise l'image depuis l'invocation persistée avant de re-render.
  // L'éditeur de sort (actions d'invocation) partage la variable _invImageEdit
  // et la remet à '' à son ouverture → sans ce resync, l'image « saute » au
  // retour et une sauvegarde ultérieure l'effacerait. iv.image est déjà à jour
  // (capturée par _libInvAddAction/_libInvEditAction avant d'ouvrir le sort).
  _invImageEdit = _libInvCurrent()?.image || '';
  updateModalContent('🐾 Invocation', _renderLibInvEditorBody());
}
function _invCombatStatOptions(selected = 'force') {
  return [
    ['none', 'Aucun modificateur'],
    ...INVOCATION_ABILITIES.map(stat => [stat.key, `${stat.short} · ${stat.label}`]),
  ].map(([value, label]) => `<option value="${value}"${selected === value ? ' selected' : ''}>${label}</option>`).join('');
}
const _invSigned = value => value > 0 ? `+${value}` : String(value || 0);
function _renderLibInvEditorBody() {
  const iv = _libInvCurrent(); if (!iv) return '<div style="padding:1rem">Invocation introuvable.</div>';
  const st = normalizeInvocationStats(iv.stats);
  const derived = calculateInvocationDerivedStats(iv);
  const touchMod = invocationStatModifier(st, st.toucherStat);
  const dmgMod = invocationStatModifier(st, st.degatsStat);
  const acts = Array.isArray(iv.actions) ? iv.actions : [];
  const preparedActions = getPreparedInvocationActions(iv);
  const preparedSet = new Set(preparedActions);
  const calcChar = _libInvCalcChar(iv);
  const numberField = (id, icon, label, value, { min = 0, suffix = '', hint = '' } = {}) => `<label class="cs-invedit-field">
    <span>${icon} ${label}${hint ? `<small>${hint}</small>` : ''}</span>
    <div class="cs-invedit-input-unit"><input id="s-inv-${id}" type="text" inputmode="numeric" pattern="-?[0-9]*" value="${value}" data-input="_refreshLibInvPreview" data-min="${min}">${suffix ? `<em>${suffix}</em>` : ''}</div>
  </label>`;
  return `<div class="cs-invedit cs-invedit-v2">
    <header class="cs-invedit-hero">
      <div><span class="cs-invedit-kicker">CRÉATURE LIÉE</span><h3>Configurer l’invocation</h3><p>Définis ses valeurs de base. Les bonus des runes du sort seront ajoutés au moment de l’invocation.</p></div>
      <button type="button" class="btn btn-outline btn-sm" data-action="_resetLibInvDefaults">↺ Valeurs par défaut</button>
    </header>
    <div class="cs-invedit-layout">
      <aside class="cs-invedit-profile">
        <div id="s-inv-img-block" class="cs-inv-img-block">${_renderInvImageBlock()}</div>
        <input type="hidden" id="s-inv-image" value="${_invImageEdit||''}">
        <label class="cs-invedit-field cs-invedit-name"><span>Nom de l’invocation</span><input id="s-inv-nom" type="text" value="${_esc(iv.nom||'')}" placeholder="Ex. Familier des braises" data-input="_refreshLibInvPreview"></label>
        <div class="cs-invedit-summary" aria-live="polite">
          <div class="cs-invedit-summary-head">
            <div><small>FICHE CALCULÉE</small><strong id="s-inv-preview-name">${_esc(iv.nom || 'Invocation sans nom')}</strong></div>
            <span>⭐ Niv. <b id="s-inv-preview-level">${st.niveau}</b></span>
          </div>
          <div class="cs-invedit-summary-resources">
            <div class="is-hp"><span>❤️</span><p><small>PV MAX</small><b id="s-inv-preview-pv">${derived.pv}</b></p></div>
            <div class="is-pm"><span>💧</span><p><small>PM MAX</small><b id="s-inv-preview-pm">${derived.pmMax}</b></p></div>
          </div>
          <div class="cs-invedit-summary-metrics">
            <div><small>🛡️ CA</small><b id="s-inv-preview-ca">${derived.ca}</b></div>
            <div><small>👢 Mouv.</small><b><span id="s-inv-preview-move">${derived.deplacement}</span><em>c</em></b></div>
            <div><small>🏹 Portée</small><b><span id="s-inv-preview-range">${derived.portee}</span><em>c</em></b></div>
            <div><small>🃏 Deck</small><b id="s-inv-preview-deck">${preparedActions.length}/${derived.deckMax}</b></div>
          </div>
          <div class="cs-invedit-summary-attack">
            <div><small>ATTAQUE</small><span>⚔️ <b id="s-inv-preview-attack">${_esc(st.attaque)}${dmgMod ? ` ${_invSigned(dmgMod)}` : ''}</b></span></div>
            <div><small>TOUCHER</small><b id="s-inv-preview-touch">${_invSigned(st.toucher + touchMod)}</b></div>
          </div>
          <div class="cs-invedit-summary-foot"><span>🧙 Réserve des sorts</span><b id="s-inv-preview-mana-source">${st.usesOwnMana ? 'Invocation' : 'Invocateur'}</b></div>
        </div>
        <div class="cs-invedit-persist"><span>↻</span><p><b>État conservé</b><small>Les PV et PM actuels restent mémorisés entre deux apparitions.</small></p></div>
      </aside>
      <main class="cs-invedit-main">
        <section class="cs-invedit-section">
          <div class="cs-invedit-section-head"><span>1</span><div><b>Niveau et valeurs de base</b><small>Les statistiques affichées sous le portrait sont calculées avec le niveau et les caractéristiques.</small></div></div>
          <div class="cs-invedit-fields cs-invedit-fields--vitals">
            ${numberField('niveau', '⭐', 'Niveau', st.niveau, { min:1 })}
            ${numberField('pv', '❤️', 'PV base', st.pv, { min:1 })}
            ${numberField('pmMax', '💧', 'PM base', st.pmMax)}
            ${numberField('ca', '🛡️', 'CA base', st.ca)}
            ${numberField('deplacement', '👢', 'Dépl. base', st.deplacement, { suffix:'cases' })}
            ${numberField('portee', '🏹', 'Portée base', st.portee, { min:1, suffix:'cases' })}
            <label class="cs-invedit-mana-source">
              <input id="s-inv-usesOwnMana" type="checkbox"${st.usesOwnMana ? ' checked' : ''} data-change="_refreshLibInvPreview">
              <span class="cs-invedit-toggle" aria-hidden="true"><i></i></span>
              <span class="cs-invedit-mana-copy"><b>Les actions utilisent les PM de l’invocation</b><small>Désactivé : les PM sont retirés à l’invocateur. Activé : ils sont retirés à cette réserve de PM.</small></span>
              <strong id="s-inv-mana-source-label">${st.usesOwnMana ? 'Invocation' : 'Invocateur'}</strong>
            </label>
          </div>
        </section>
        <section class="cs-invedit-section">
          <div class="cs-invedit-section-head"><span>2</span><div><b>Caractéristiques</b><small>Le modificateur est calculé avec les mêmes règles que les personnages et PNJ.</small></div></div>
          <div class="cs-invedit-abilities">
            ${INVOCATION_ABILITIES.map(stat => `<label class="cs-invedit-ability" style="--stat-color:${stat.key === 'force' ? '#ff6b6b' : stat.key === 'dexterite' ? '#22c38e' : stat.key === 'constitution' ? '#f59e0b' : stat.key === 'intelligence' ? '#4f8cff' : stat.key === 'sagesse' ? '#b47fff' : '#fd6c9e'}">
              <span>${stat.short}<small>${stat.label}</small></span>
              <input id="s-inv-${stat.key}" type="text" inputmode="numeric" pattern="[0-9]*" value="${st[stat.key]}" data-input="_refreshLibInvPreview">
              <b class="cs-invedit-stat-mod" data-inv-stat-mod="${stat.key}">${_invSigned(invocationStatModifier(st, stat.key))}</b>
            </label>`).join('')}
          </div>
        </section>
        <section class="cs-invedit-section">
          <div class="cs-invedit-section-head"><span>3</span><div><b>Attaque de base</b><small>La formule et les caractéristiques choisies seront utilisées directement dans le VTT.</small></div></div>
          <div class="cs-invedit-combat-grid">
            <label class="cs-invedit-field cs-invedit-formula"><span>⚔️ Formule de dégâts<small>Valeur fixe autorisée dans la formule</small></span><input id="s-inv-attaque" type="text" value="${_esc(st.attaque)}" placeholder="1d4 +2" data-input="_refreshLibInvPreview"></label>
            ${numberField('toucher', '🎯', 'Bonus fixe au toucher', st.toucher, { min:-99, hint:'ajouté au modificateur' })}
            <label class="cs-invedit-field"><span>🎯 Caractéristique de toucher</span><select id="s-inv-toucherStat" data-change="_refreshLibInvPreview">${_invCombatStatOptions(st.toucherStat)}</select></label>
            <label class="cs-invedit-field"><span>⚔️ Caractéristique de dégâts</span><select id="s-inv-degatsStat" data-change="_refreshLibInvPreview">${_invCombatStatOptions(st.degatsStat)}</select></label>
          </div>
          <div class="cs-invedit-combat-note">Exemple : avec FOR 14, une attaque <b>1d4 +2</b> utilisant la Force infligera <b>1d4 +2 + FOR(+2)</b>. Le toucher recevra également FOR(+2), en plus du bonus fixe.</div>
        </section>
        <section class="cs-invedit-section cs-invedit-section--actions">
          <div class="cs-invedit-section-head"><span>4</span><div><b>Sorts et capacités</b><small>Prépare les sorts utilisables dans le VTT. La capacité du Deck dépend du niveau et de l’INT.</small></div><strong id="s-inv-deck-count" class="cs-invedit-deck-count">🃏 ${preparedActions.length}/${derived.deckMax}</strong><button type="button" class="btn btn-gold btn-sm" data-action="_libInvAddAction">＋ Nouveau sort</button></div>
          <div class="inv-cfg-list">
        ${acts.length ? acts.map((a, ai) => {
          const _off = _getSortTypes(a).includes('offensif') || _hasLaceration(a);
          const _dmg = _off ? _calcSortDegats(a, calcChar) : '';
          const _inDeck = preparedSet.has(a);
          const _meta = [_inDeck ? '🃏 Préparé' : 'Hors Deck', _dmg ? `🎲 ${_esc(_dmg)}` : '', (a.runes||[]).length ? `${a.runes.length} rune${a.runes.length>1?'s':''}` : 'sans rune', a.pm ? `💧 ${a.pm} PM` : ''].filter(Boolean).join(' · ');
          return `<div class="inv-cfg-act${_inDeck ? ' is-prepared' : ''}">
            <div class="inv-cfg-act-main" data-action="_libInvEditAction" role="button" data-aidx="${ai}">
              <span class="inv-cfg-act-name">🎬 ${_esc(a.nom || 'Action')}</span>
              <span class="inv-cfg-act-meta">${_meta}</span>
            </div>
            <button type="button" class="cs-invedit-deck-toggle${_inDeck ? ' is-on' : ''}" data-action="_libInvToggleActionPrepared" data-aidx="${ai}" title="${_inDeck ? 'Retirer du Deck' : 'Préparer dans le Deck'}">${_inDeck ? '✓ Deck' : '＋ Deck'}</button>
            <button type="button" class="btn-icon" data-action="_libInvEditAction" data-aidx="${ai}" title="Modifier">✏️</button>
            <button type="button" class="btn-icon" data-action="_libInvDeleteAction" data-aidx="${ai}" title="Supprimer">🗑️</button>
          </div>`;
        }).join('') : '<div class="inv-cfg-empty"><span>🪄</span><b>Aucun sort connu</b><small>L’invocation pourra toujours utiliser son attaque de base.</small></div>'}
          </div>
        </section>
      </main>
    </div>
    <div class="cs-invedit-foot">
      <button type="button" class="btn btn-outline" data-action="_libInvBack">← Bibliothèque</button>
      <span>Les bonus de runes ne modifient jamais ces valeurs enregistrées.</span>
      <button type="button" class="btn btn-gold" data-action="_saveLibInv">💾 Enregistrer l’invocation</button>
    </div>
  </div>`;
}
function _libInvCalcChar(iv) {
  const st = normalizeInvocationStats(iv?.stats);
  return {
    id: '__invocationCalc', nom: iv?.nom ? `Créature (${iv.nom})` : 'Créature invoquée',
    niveau: st.niveau, pvBase: st.pv, pmBase: st.pmMax,
    stats: Object.fromEntries(INVOCATION_ABILITIES.map(({ key }) => [key, st[key]])),
    statsBonus: {},
    equipement: { 'Main principale': { nom: 'Attaque de la créature', degats: st.attaque, statAttaque:st.toucherStat, toucherStat:st.toucherStat, degatsStat:st.degatsStat, portee:st.portee, isDefault:true } },
    maitrises: {}, sort_cats: [], deck_sorts: Array.isArray(iv?.actions) ? iv.actions : [], inventaire: [], elements: [],
    allNoyaux: true,
  };
}
// Lit les champs DOM → stats de l'invocation courante (sans toucher aux actions).
function _readLibInvStatsFromDOM() {
  const iv = _libInvCurrent(); if (!iv) return;
  const v = id => (document.getElementById(id)?.value ?? '').trim();
  const num = (id, fallback) => { const n = parseInt(v(id)); return Number.isFinite(n) ? n : fallback; };
  iv.nom = v('s-inv-nom');
  iv.image = _invImageEdit || document.getElementById('s-inv-image')?.value || '';
  iv.stats = normalizeInvocationStats({
    niveau: num('s-inv-niveau', INVOCATION_DEFAULT_STATS.niveau),
    attaque: v('s-inv-attaque'), toucher: num('s-inv-toucher', INVOCATION_DEFAULT_STATS.toucher),
    toucherStat: v('s-inv-toucherStat'), degatsStat: v('s-inv-degatsStat'),
    portee: num('s-inv-portee', INVOCATION_DEFAULT_STATS.portee),
    pv: num('s-inv-pv', INVOCATION_DEFAULT_STATS.pv), ca: num('s-inv-ca', INVOCATION_DEFAULT_STATS.ca),
    deplacement: num('s-inv-deplacement', INVOCATION_DEFAULT_STATS.deplacement), pmMax: num('s-inv-pmMax', INVOCATION_DEFAULT_STATS.pmMax),
    usesOwnMana: !!document.getElementById('s-inv-usesOwnMana')?.checked,
    ...Object.fromEntries(INVOCATION_ABILITIES.map(({ key }) => [key, num(`s-inv-${key}`, INVOCATION_DEFAULT_STATS[key])])),
  });
  _ensureInvActionDeckState(iv);
  const derived = calculateInvocationDerivedStats(iv);
  if (iv.currentHp != null) iv.currentHp = Math.min(derived.pv, Math.max(0, parseInt(iv.currentHp) || 0));
  if (iv.currentPm != null) iv.currentPm = Math.min(derived.pmMax, Math.max(0, parseInt(iv.currentPm) || 0));
}

function _refreshLibInvPreview() {
  const read = (id, fallback = 0) => {
    const value = document.getElementById(id)?.value;
    const parsed = parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : fallback;
  };
  const stats = normalizeInvocationStats({
    niveau: read('s-inv-niveau', INVOCATION_DEFAULT_STATS.niveau),
    attaque: document.getElementById('s-inv-attaque')?.value,
    toucher: read('s-inv-toucher', INVOCATION_DEFAULT_STATS.toucher),
    toucherStat: document.getElementById('s-inv-toucherStat')?.value,
    degatsStat: document.getElementById('s-inv-degatsStat')?.value,
    portee: read('s-inv-portee', 1), pv: read('s-inv-pv', 10), ca: read('s-inv-ca', 10),
    deplacement: read('s-inv-deplacement', 3), pmMax: read('s-inv-pmMax', 0),
    usesOwnMana: !!document.getElementById('s-inv-usesOwnMana')?.checked,
    ...Object.fromEntries(INVOCATION_ABILITIES.map(({ key }) => [key, read(`s-inv-${key}`, 10)])),
  });
  const previewInvocation = { stats, actions: _libInvCurrent()?.actions || [] };
  const derived = calculateInvocationDerivedStats(previewInvocation);
  const preparedCount = getPreparedInvocationActions(previewInvocation).length;
  const set = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };
  set('s-inv-preview-name', document.getElementById('s-inv-nom')?.value?.trim() || 'Invocation sans nom');
  set('s-inv-preview-level', stats.niveau); set('s-inv-preview-deck', `${preparedCount}/${derived.deckMax}`);
  set('s-inv-deck-count', `🃏 ${preparedCount}/${derived.deckMax}`);
  set('s-inv-preview-pv', derived.pv); set('s-inv-preview-pm', derived.pmMax); set('s-inv-preview-ca', derived.ca);
  set('s-inv-preview-move', derived.deplacement); set('s-inv-preview-range', derived.portee);
  set('s-inv-preview-mana-source', stats.usesOwnMana ? 'Invocation' : 'Invocateur');
  set('s-inv-mana-source-label', stats.usesOwnMana ? 'Invocation' : 'Invocateur');
  const dmgMod = invocationStatModifier(stats, stats.degatsStat);
  set('s-inv-preview-attack', `${stats.attaque}${dmgMod ? ` ${_invSigned(dmgMod)}` : ''}`);
  set('s-inv-preview-touch', _invSigned(stats.toucher + invocationStatModifier(stats, stats.toucherStat)));
  document.querySelectorAll('[data-inv-stat-mod]').forEach(el => {
    el.textContent = _invSigned(invocationStatModifier(stats, el.dataset.invStatMod));
  });
}

function _resetLibInvDefaults() {
  const defaults = INVOCATION_DEFAULT_STATS;
  for (const [key, value] of Object.entries(defaults)) {
    const el = document.getElementById(`s-inv-${key}`);
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!value;
    else el.value = value;
  }
  _refreshLibInvPreview();
}
async function _saveLibInv() {
  const iv = _libInvCurrent(); if (!iv) return;
  _readLibInvStatsFromDOM();
  if (!iv.nom) { showNotif('Donne un nom à l\'invocation.', 'error'); return; }
  await _saveLibInvs();
  showNotif('Invocation enregistrée !', 'success');
  openModal('🐾 Mes invocations', _renderInvLibraryBody());
}
function _libInvBack() {
  _readLibInvStatsFromDOM();              // ne perd pas la saisie en cours
  openModal('🐾 Mes invocations', _renderInvLibraryBody());
}
async function _deleteLibInv(idx) {
  const c = STATE.activeChar; if (!c?.invocations) return;
  if (!await confirmModal('Supprimer cette invocation ?')) return;
  c.invocations.splice(idx, 1);
  await _saveLibInvs();
  _refreshInvLibrary();
}
// Actions de l'invocation (mini-sorts) — réutilise editItemSpell.
function _libInvAddAction() {
  _readLibInvStatsFromDOM();
  const iv = _libInvCurrent(); if (!iv) return;
  if (!Array.isArray(iv.actions)) iv.actions = [];
  editItemSpell({ actions: iv.actions }, -1, _libInvOnActionSave, _libInvCalcChar(iv));
}
function _libInvEditAction(aidx) {
  _readLibInvStatsFromDOM();
  const iv = _libInvCurrent(); if (!iv?.actions) return;
  editItemSpell({ actions: iv.actions }, parseInt(aidx), _libInvOnActionSave, _libInvCalcChar(iv));
}
async function _libInvOnActionSave(holder) {
  const iv = _libInvCurrent(); if (!iv) return;
  iv.actions = holder.actions;
  _ensureInvActionDeckState(iv);
  await _saveLibInvs();
  _refreshLibInvEditor();
}
async function _libInvToggleActionPrepared(aidx) {
  _readLibInvStatsFromDOM();
  const iv = _libInvCurrent();
  const action = iv?.actions?.[parseInt(aidx)];
  if (!action) return;
  const prepared = getPreparedInvocationActions(iv);
  const isPrepared = prepared.includes(action);
  const deckMax = calculateInvocationDerivedStats(iv).deckMax;
  if (!isPrepared && prepared.length >= deckMax) {
    showNotif(`Deck plein (${prepared.length}/${deckMax}) — retire d’abord un sort.`, 'error');
    return;
  }
  action.invocationPrepared = !isPrepared;
  await _saveLibInvs();
  _refreshLibInvEditor();
}
async function _libInvDeleteAction(aidx) {
  const iv = _libInvCurrent(); if (!iv?.actions) return;
  if (!await confirmModal('Supprimer cette action ?')) return;
  iv.actions.splice(parseInt(aidx), 1);
  await _saveLibInvs();
  _refreshLibInvEditor();
}

// Payload `deplacement` sauvegardé : l'échange n'a de sens qu'en mode Soi.
// Un déplacement imposé porte toujours son JS configurable ; les anciens sorts
// retombent sur Dextérité DD 11 sans migration nécessaire.
function _deplPayload(mode) {
  if (!mode) return null;
  if (mode === 'self') return _deplSwapEdit ? { mode, swap: true } : { mode };
  const saveStat = document.getElementById('s-depl-save-stat')?.value || _deplSaveStatEdit || 'dexterite';
  const saveDC = Math.max(1, Math.min(40,
    parseInt(document.getElementById('s-depl-save-dc')?.value, 10) || _deplSaveDCEdit || 11));
  return { mode, saveStat, saveDC };
}

function _selectDeplSwap(val) {
  _deplSwapEdit = val === 'swap';
  _updateSortPreview();
}

function _selectDeplMode(mode) {
  _deplModeEdit = mode;
  const resistRow = document.getElementById('s-depl-resist-row');
  if (resistRow) resistRow.style.display = mode === 'self' ? 'none' : '';
  const DEPL_CFG = { self:'#22c38e', push:'#e8b84b', pull:'#4f8cff' };
  ['self', 'push', 'pull'].forEach(v => {
    const btn = document.getElementById(`s-depl-${v}`);
    if (!btn) return;
    const col = DEPL_CFG[v] || '#9ca3af';
    const active = v === mode;
    btn.style.borderColor = active ? col : 'var(--border)';
    btn.style.background  = active ? col+'20' : 'var(--bg-elevated)';
    btn.style.color       = active ? textColor(col) : 'var(--text-dim)';
    btn.style.fontWeight  = active ? '700' : '400';
  });
  _updateSortPreview();
}

// Mode de la rune Amplification : 'zone' | 'deplacement' (calqué sur _selectProtMode).
function _selectAmpMode(mode) {
  const hidden = document.getElementById('s-amp-mode');
  if (hidden) hidden.value = mode;
  if (mode === 'deplacement' && !_deplModeEdit) _deplModeEdit = 'self';
  const zSec = document.getElementById('s-amp-zone-section');
  const dSec = document.getElementById('s-amp-depl-section');
  if (zSec) zSec.style.display = mode === 'zone' ? '' : 'none';
  if (dSec) dSec.style.display = mode === 'deplacement' ? '' : 'none';
  [['zone','#b47fff'], ['deplacement','#e8b84b']].forEach(([v, col]) => {
    const btn = document.getElementById(`s-amp-${v}`);
    if (!btn) return;
    const active = v === mode;
    btn.style.borderColor = active ? col : 'var(--border)';
    btn.style.background  = active ? col+'18' : 'var(--bg-elevated)';
    const t = btn.querySelector('div'); if (t) t.style.color = active ? textColor(col) : 'var(--text-dim)';
  });
  if (mode === 'deplacement') _selectDeplMode(_deplModeEdit || 'self');
  _refreshConditionalSections();   // masque/affiche Dégâts selon le mode
  _updateSortPreview();
}

// Forme de la zone (Amplification ≥2) : 'rect' | 'cross' | 'cone' | 'ring' | 'line'.
function _selectZoneShape(shape) {
  _zoneShapeEdit = ZONE_SHAPES.includes(shape) ? shape : 'rect';
  const hidden = document.getElementById('s-zone-shape');
  if (hidden) hidden.value = _zoneShapeEdit;
  // Boutons legacy du store (rect/croix) : maj visuelle si présents (sans erreur sinon).
  const SHAPE_COL = { rect: '#4f8cff', cross: '#a855f7', cone: '#f59e42', ring: '#22c38e', line: '#e8b84b' };
  document.querySelectorAll('#s-forge-store [data-action="_selectZoneShape"]').forEach(btn => {
    const active = btn.dataset.val === _zoneShapeEdit;
    const col = SHAPE_COL[btn.dataset.val] || '#4f8cff';
    btn.style.borderColor = active ? col : 'var(--border)';
    btn.style.background  = active ? col + '18' : 'var(--bg-elevated)';
    btn.style.color       = active ? textColor(col) : 'var(--text-dim)';
  });
  _updateSortPreview();
}

function _selectActionMode(mode) {
  _actionModeEdit = mode === 'action_bonus' ? 'action_bonus' : 'reaction';
  const hidden = document.getElementById('s-action-mode');
  if (hidden) hidden.value = _actionModeEdit;
  [
    ['reaction', '#ec4899'],
    ['action_bonus', '#f97316'],
  ].forEach(([v, col]) => {
    const btn = document.getElementById(`s-action-mode-${v}`);
    if (!btn) return;
    const active = v === _actionModeEdit;
    btn.style.borderColor = active ? col : 'var(--border)';
    btn.style.background = active ? col + '18' : 'var(--bg-elevated)';
    const t = btn.querySelector('div');
    if (t) t.style.color = active ? textColor(col) : 'var(--text-dim)';
  });
  _refreshRunesSection(ACTION_RUNE);
}

// Mode d'une rune Protection précise (multi-modes). `val` = « index:mode ».
function _selectProtModeAt(val) {
  const [rawIdx, mode] = String(val || '').split(':');
  const idx = parseInt(rawIdx);
  if (!Number.isFinite(idx) || idx < 0 || !mode) return;
  if (idx === 0) { _selectProtMode(mode); return; }
  const modes = _protModesNow();
  modes[idx] = mode;
  _protModesEdit = modes;
  _refreshConditionalSections();
  const dureeSec = document.getElementById('s-duree-base-section');
  if (dureeSec) dureeSec.style.display = _needsDureeBase(_buildSortFromDOM()) ? '' : 'none';
  _refreshRunesSection('Protection');
}

function _selectProtMode(mode) {
  _protModeEdit = mode;   // garde l'état module synchro (source du label de la carte rune)
  // Multi-modes : la 1re rune suit ce mode ; les autres gardent leur choix explicite.
  // Sort à mode unique : toutes les runes suivent (comportement historique).
  const _cur = _protModesNow();
  if (new Set(_cur).size <= 1) _protModesEdit = [];
  else { _cur[0] = mode; _protModesEdit = _cur; }
  const hidden  = document.getElementById('s-prot-mode');
  const caSec   = document.getElementById('s-ca-section');
  if (hidden)  hidden.value = mode;
  if (caSec)   caSec.style.display   = mode === 'ca'   ? '' : 'none';
  // La section Soin a maintenant sa propre logique (type Soutien OU Protection mode soin)
  _refreshConditionalSections();
  ['ca','soin','mana'].forEach(v => {
    const btn = document.getElementById(`s-prot-${v}`);
    if (!btn) return;
    const colors = { ca:'#22c38e', soin:'#4f8cff', mana:'#8b5cf6' };
    const col = colors[v];
    const active = v === mode;
    btn.style.borderColor = active ? col : 'var(--border)';
    btn.style.background  = active ? col+'18' : 'var(--bg-elevated)';
    btn.querySelector('div').style.color = active ? textColor(col) : 'var(--text-dim)';
  });
  // Section Durée base : visible si Protection mode CA actif
  const dureeSec = document.getElementById('s-duree-base-section');
  if (dureeSec) {
    const s = _buildSortFromDOM();
    dureeSec.style.display = _needsDureeBase(s) ? '' : 'none';
  }
  _refreshRunesSection('Protection');
}

function _runeOutcome(s, ctx, paid) {
  const values = new Map();
  if (!runeEffect(s)) return values;
  const w = s.runeV2;
  const ranks = runeRanks(w.runes);
  const add = (label,value) => { if (value) values.set(label,value); };
  if (runeEffect(s).kind === 'terrain') {
    add('Terrain',forgePathName(s,id => _spellConditionMeta(id)?.label || id));
    if (w.effect === 'dome') add('Dans la zone',domeStateText(_spellConditionMeta(w.condition)));
    if (w.effect === 'ground') {
      const {stat,dc} = groundSave(w,_spellConditionMeta(w.condition));
      add('Sauvegarde',statShort(stat)+' DD '+dc+' · chaque tour');
    }
    return values;
  }
  if (isRuneSpecial(s)) {
    add('Effet',forgePathName(s,id => _spellConditionMeta(id)?.label || id));
    if (w.effect === 'pact') add('Limite','Le gardien garde au moins 1 PV.');
    if (w.effect === 'returnState') add('Dissipation','Garantie si le sort réussit, même si l’ennemi résiste.');
    if (w.effect === 'spread' || w.effect === 'returnState') {
      const state = _spellConditionMeta(w.condition);
      if (state) add('Sauvegarde',statShort(state.defaultSaveStat || s.afflictionSaveStat || 'constitution')+' DD '+pulseDetails(w).dc);
    }
    return values;
  }
  if (ctx.hit?.value) add('Toucher',ctx.hit.value);
  if (runeEffect(s)?.enchants) {
    (s.enchantEtatIds || []).forEach((id,i) => {
      const state = _spellConditionMeta(id);
      if (state) add(state.label,runeStateText(s,state,i));
    });
  }
  if (w.effect === 'summon') {
    const spirit = s.invocation?.mode === 'spirit';
    const list = invocationsAllowedForSpell(_spellLibrary(),s.invocation);
    const unit = list.length === 1 ? list[0] : null;
    const label = spirit ? plural(ranks.Invocation,'esprit') : ctx.inv?.value || 'Invocation';
    if (spirit || !w.balance || unit) {
      const iv = unit ? calculateSummonStats(unit,s.runes) : _calcInvocationStats(s);
      add(unit?.nom || label,`${iv.pv} PV · CA ${iv.ca} · ${iv.deplacement} cases`);
      const touch = iv.toucher + invocationStatModifier(iv.stats,iv.toucherStat);
      const mod = invocationStatModifier(iv.stats,iv.degatsStat);
      add('Attaque',`${iv.attaque}${mod ? ' '+signedNumber(mod) : ''} · toucher ${signedNumber(touch)}`);
    } else {
      add(label,plural(list.length,'profil') + ' au choix');
      add('Par créature',invocationBonusText(s.runes));
    }
  }
  if (['sentinel','conjure'].includes(w.effect)) add(runeEffect(s).name,ctx.affl?.source || ctx.summon?.source);
  if (w.effect === 'move') {
    add(ctx.deplmode?.value || 'Déplacement',ctx.amp?.value);
    if (s.deplacement?.saveStat) add('Sauvegarde',statShort(s.deplacement.saveStat)+' DD '+s.deplacement.saveDC);
    if (s.deplacement?.swap) add('Échange',ctx.deplswap?.value);
  }
  if (['guard','guardEnchant','resist','resistEnchant','double'].includes(w.effect)) add(w.effect === 'double' ? 'Sur toi, si tu touches' : 'Protection',ctx.prot?.value);
  if (w.effect === 'shield') add('Bloque un coup',['','Créature ordinaire','Jusqu’à Élite','Jusqu’à Boss'][ranks.Protection]);
  if (w.effect === 'luck') add('Relance',w.balance ? 'Un échec · garde le meilleur dé. Non cumulable.' : 'Au prochain échec.');
  if (w.effect === 'transfer' || w.effect === 'drain') {
    add(w.effect === 'drain' ? 'Sur toi' : 'Allié le plus blessé à 3 cases',ctx.prot?.value);
    const limit = ctx.prot?.limit;
    const max = Math.min(limit,runeRestoreLimit(s,paid));
    add('Soin maximum',limit == null ? 'Limité à la frappe de base, sans Puissance.'
      : `${max} PV · ${max < limit ? 'limité au coût payé' : 'frappe de base '+ctx.prot.base}`);
  }
  if (_hasLaceration(s)) add('Lacération',ctx.affl?.value);
  if (w.effect === 'weaken') add(ctx.affl?.value || 'Sauvegarde',_afflictionSaveLabel(s));
  if (w.effect === 'light') add('Lumière',`Au sol : ${lightSpellRadius(s)} cases · sur un pion : +${lightCarrierBonus(s)} cases`);
  if (w.effect === 'reserve') add('Stockage','Coût payé à la préparation uniquement.');
  if (w.effect !== 'enchant' && !(w.balance && w.effect === 'summon')) add('Chance',ctx.mods?.chipLabels?.Chance);
  if (w.effect !== 'reserve') add('Maintien',ctx.mods?.chipLabels?.Concentration);
  return values;
}

// Une comparaison n'ajoute pas de rune : on évalue les mêmes lignes sur
// une copie du brouillon, sans toucher au formulaire ni à la fiche.
function _forgeMetrics(s, c) {
  const lines = _weaveLines(s);
  const ctx = buildLineCtx(lines, s, c);
  const values = new Map();
  for (const l of lines) {
    if (l.id === 'mods') {
      l.chips.forEach(name => values.set(name, ctx.mods.chipLabels[name]));
    } else if (l.id !== 'hit' && !l.sub && ctx[l.id]?.value) {
      values.set(l.id, ctx[l.id].value);
    }
  }
  if (_needsDureeBase(s)) values.set('Durée', plural(_calcSortDuree(s), 'tour'));
  for (const [k,v] of _runeOutcome(s,ctx)) values.set('effet-'+k,v);
  return values;
}

function _forgeCompare(name, delta) {
  const next = _nextRune(name, delta);
  if (!next) return delta > 0 ? _blockedRuneMessage(name) : _weave && _runeCountsEdit[name] ? 'Retire d’abord les runes qui en dépendent.' : '';
  const c = _modalChar() || (_itemEditCtx ? _itemPreviewPlaceholderChar() : null);
  if (!c) return '';
  const s = _buildSortFromDOM();
  let candidate = {
    ...s,
    runes:_buildRunesFromCounts(next.counts),
    types:next.types,
    actionMode:next.counts[ACTION_RUNE] ? _actionModeEdit : null,
    ampMode:_forgeAmpMode(next.counts),
    deplacement:_forgeAmpMode(next.counts) === 'deplacement' ? _deplPayload(_deplModeEdit) : null,
  };
  if (_weave) {
    const runes = candidate.runes;
    const effect = _nextRuneEffect(runes);
    if (!effect) {
      const paths = runePathsFor(runes,getSpellMatricesCache(),_forgeLimit());
      return paths.length ? `${name} : ${paths.slice(0,3).map(p => p.path.name).join(' · ')}` : 'Composition vide';
    }
    candidate = _runeV2Draft(candidate,{..._weave,runes,effect});
  }
  const res = _editCostResId();
  const price = counts => _forgePrice(counts, res, !!s.noyau).label;
  const before = _forgeMetrics(s, c);
  const after = _forgeMetrics(candidate, c);
  const changes = [];
  for (const [key, value] of after) {
    if (before.get(key) !== value) changes.push([before.get(key), value].filter(Boolean).join(' → '));
  }
  for (const [key, value] of before) {
    if (!after.has(key)) changes.push(`${value} retiré`);
  }
  const detail = changes.slice(0, 3).join(' · ') || (name === 'Puissance' && s.afflictionDotFormula
    ? 'Formule personnalisée' : 'Pas de changement des valeurs affichées');
  const from = price(_runeCountsEdit), to = price(next.counts);
  const cost = from === to ? to : `${from} → ${to}`;
  const prefix = delta < 0 ? '−' : _runeHistory.exchange ? _runeHistory.exchange + ' →' : '+';
  return `${prefix} ${name} : ${detail} · ${cost}`;
}

function _forgeHint(button) {
  const hint = document.getElementById('s-hint');
  if (!hint) return;
  const name = button?.dataset.nom;
  const message = name && _forgeCompare(name, button.classList.contains('rn-m') ? -1 : 1);
  hint.textContent = message || (_runeHistory.exchange ? `Remplacer ${_runeHistory.exchange} · Échap pour annuler.` : 'Survole une rune pour comparer. Clic droit pour la retirer.');
  hint.classList.toggle('is-preview', !!message);
}

function _runeLock(name) {
  const from = _runeHistory.exchange;
  if (name === from) return 'Choisis une autre rune pour le remplacement.';
  const counts = { ..._runeCountsEdit };
  if (from && counts[from]) counts[from]--;
  if (_weave) {
    if (LEGACY_RUNES.includes(name)) return 'Uniquement disponible sur les sorts déjà créés.';
    const runes = [..._buildRunesFromCounts(counts),name];
    if (!_canCompose(runes)) return counts[name] ? 'Rang maximal pour cette recette' : 'Pas d’effet avec ces runes';
    if (!from && runeAddition(_weave,name,getSpellMatricesCache(),_lightCore())?.length === 0) {
      return 'Cette rune changerait la voie choisie.';
    }
    const effect = _nextRuneEffect(runes);
    if (effect === 'cleanse' && name === 'Altération' && counts.Altération) return 'Le rang suit l’état à dissiper.';
    if (effect === 'dome' && name === 'Enchantement' && counts.Enchantement) return 'Le rang suit la bénédiction choisie.';
    if (runePath(effect)?.enchants) {
      const states = _collectEnchantEtatIds().map(id => _conditionsLibCache?.find(c => c.id === id));
      const limits = enchantRanks(states,{
        enchantStateDmgFormula:document.getElementById('s-enchant-state-dmg-formula')?.value,
        enchantStateMoveBonus:document.getElementById('s-enchant-state-move-bonus')?.value,
      });
      if ((counts[name] || 0) + 1 > limits[name]) return 'Aucun gain pour les états sélectionnés.';
      if (name === 'Concentration' && document.getElementById('s-portee')?.value === '0') {
        const issue = selfConcentrationIssue(states);
        if (issue) return issue;
      }
      if (runePath(effect).kind !== 'ward' && ['Durée','Concentration'].includes(name) && !states.some(canExtendCondition)) return 'Durée fixe ou état à choisir.';
    }
    if (effect === 'weaken' && document.getElementById('s-affliction-mode')?.value === 'etat') {
      if (name === 'Puissance') return 'Choisis les dégâts par tour pour utiliser Puissance.';
      const stateId = document.getElementById('s-affliction-etat')?.value;
      if (name === 'Durée' && !canExtendCondition(_conditionsLibCache?.find(c => c.id === stateId))) return 'Cet état ne peut pas être prolongé.';
    }
    return '';
  }
  if (!counts[name]) return '';
  const spell = {
    runes:_buildRunesFromCounts(counts), types:[..._sortTypesEdit],
    actionMode:_actionModeEdit, protectionMode:_protModeEdit,
    enchantMode:document.getElementById('s-enchant-mode')?.value,
    afflictionMode:document.getElementById('s-affliction-mode')?.value,
  };
  return runeCeilingReason(name, counts, spell, getSpellMatricesCache());
}

function _nextRune(name, delta) {
  const limit = STATE.isAdmin || _itemEditCtx ? Infinity : _spellRuneLimit();
  if (delta > 0) {
    if (_runeLock(name)) return null;
    const from = _runeHistory.exchange;
    if (from) return exchangeRune(_runeCountsEdit, _sortTypesEdit, from, name, limit);
  }
  const next = runeStep(_runeCountsEdit || {}, _sortTypesEdit, name, delta, limit);
  if (_weave && delta < 0 && next && !_canCompose(_buildRunesFromCounts(next.counts))) return null;
  return next;
}

function _changeRune(name, delta) {
  const next = _nextRune(name, delta);
  if (!next) {
    if (_weave && delta < 0 && _runeCountsEdit[name]) showNotif('Cette rune est nécessaire aux autres. Remplace-la ou utilise « Tout retirer ».','info');
    if (delta > 0) {
      showNotif(_blockedRuneMessage(name), 'info');
      if (!_runeLock(name) && runeTotal(_runeCountsEdit)) {
        _setForgePane('sheet');
        document.getElementById('fc-recipe')?.scrollIntoView({ block:'nearest' });
      }
    }
    return;
  }
  _recordRuneChange(next);
  const row = [...document.querySelectorAll('#cs-runes-section .rn')].find(r => r.dataset.nom === name);
  if (!row) return;
  if (!next.counts[name] && document.activeElement === row.querySelector('.rn-m')) row.querySelector('.rn-add')?.focus({ preventScroll:true });
  _forgeHint(row.querySelector('button:hover, button:focus-visible'));
}

function _blockedRuneMessage(name) {
  return _runeLock(name) || `Limite atteinte (${_spellRuneLimit()}). Clique sur une rune de la composition pour la remplacer.`;
}

export function runeIncrement(nom) { _changeRune(nom, 1); }
export function runeDecrement(nom) { _changeRune(nom, -1); }

// Le quota concerne la fiche, et non le brouillon. Ne l’afficher comme
// modifié qu’après confirmation de la sauvegarde, y compris pour un PNJ.
async function _mjAdjRuneLimit(delta) {
  if (!STATE.isAdmin || _itemEditCtx || !_sortHostUnchanged()) return;
  const c = _getCurrentSpellChar();
  const quota = document.querySelector('.cs-forge2 .fc-quota');
  if (!c || !quota || quota.hasAttribute('aria-busy')) return;
  const base = _spellRuneLimit();
  const next = Math.max(0, Math.min(20, base + (parseInt(delta) || 0)));
  if (next === base) return;
  quota.setAttribute('aria-busy','true');
  try {
    if (!await trySave(spellHostCollection(c), c.id, { maxRunes: next })) return;
    c.maxRunes = next;
    if (!quota.isConnected) return;
    _syncRuneGrid(_editCostResId());
    showNotif(`${_esc(c.nom || 'Fiche')} : ${plural(next, 'rune')} d’effet`, 'success');
  } finally {
    quota.removeAttribute('aria-busy');
  }
}

// Synchroniser les réglages conditionnels et les effets sans remonter la grille.
function _refreshRunesSection(...changes) {
  // Un échange actualise les deux emplacements avant de recalculer la fiche.
  const sectionMap = {
    Protection:    's-prot-section',
    Enchantement:  's-enchant-section',
    Affliction:    's-affliction-section',
    Amplification: 's-amp-section',
    [ACTION_RUNE]: 's-action-rune-section',
  };
  for (const name of changes) {
    const section = sectionMap[name] && document.getElementById(sectionMap[name]);
    if (section) section.style.display = _runeCountsEdit[name] ? '' : 'none';
  }
  // _forgeAmpMode neutralise un déplacement quand la rune n'est plus là.
  // Garder le réglage choisi permet de le restaurer lors d'une annulation.
  // Portée de déplacement : dépend du nombre de runes Amplification.
  const rangeEl = document.getElementById('s-amp-depl-range');
  if (rangeEl) rangeEl.textContent = `1 à ${_ampLength(_runeCountsEdit['Amplification'] || 0) || 0} cases`;
  // Section Durée de base : visible selon le contexte
  const dureeSec = document.getElementById('s-duree-base-section');
  if (dureeSec) {
    const s = _buildSortFromDOM();
    dureeSec.style.display = _needsDureeBase(s) ? '' : 'none';
  }
  // La visibilité Dégâts/Soin dépend des types ET de la rune Protection
  _refreshConditionalSections();
  if (changes.some(name => ['Puissance','Amplification','Enchantement'].includes(name))) {
    _refreshEnchantStateTuning();
  }
  updateSortPM();
}

/**
 * Active le mode "Custom" sur un champ auto-calculé.
 * fieldId : 's-degats' | 's-soin' | 's-ca' | 's-enchant-degats'
 */
function _enableSortCustom(fieldId) {
  const display = document.getElementById(`${fieldId}-display`);
  const edit    = document.getElementById(`${fieldId}-edit`);
  const input   = document.getElementById(fieldId);
  const wrap    = display?.parentElement; // .cs-spell-autoval
  if (display) display.style.display = 'none';
  if (edit)    edit.style.display = '';
  if (wrap)    wrap.classList.add('is-custom');   // CSS gère aussi via la classe
  if (input) { input.focus(); input.select?.(); }
}

/** Repasse en mode "Auto" — vide UNIQUEMENT la formule override.
 *  Les overrides de stat sont indépendants : pour les remettre en Auto,
 *  l'utilisateur sélectionne "Auto (arme)" dans le menu déroulant.
 */
function _disableSortCustom(fieldId) {
  const display = document.getElementById(`${fieldId}-display`);
  const edit    = document.getElementById(`${fieldId}-edit`);
  const input   = document.getElementById(fieldId);
  const wrap    = display?.parentElement; // .cs-spell-autoval
  if (input)   input.value = '';
  if (edit)    edit.style.display = 'none';
  if (display) display.style.display = '';
  if (wrap)    wrap.classList.remove('is-custom');  // sinon la chip reste cachée par CSS
  _refreshAutoValChips();
  _updateSortPreview();
}

/** Recalcule les valeurs affichées dans les chips auto (dégâts, soin, CA, enchant). */
function _refreshAutoValChips() {
  const s = _buildSortFromDOM();
  const c = _modalChar();
  if (!c) return;
  const apply = (fieldId, value, source) => {
    const v = document.getElementById(`${fieldId}-autoval`);
    const r = document.getElementById(`${fieldId}-source`);
    if (v && value !== undefined) v.textContent = value || '—';
    if (r && source !== undefined) r.textContent = source || '';
  };
  apply('s-degats',         _calcSortDegats(s, c),  _autoSourceDegats(s, c));
  const _isManaRestore = getProtectionRestoreMode(s) === 'mana';
  apply('s-soin',
    _isManaRestore ? _calcSortMana(s, c) : _calcSortSoin(s, c),
    _isManaRestore ? 'régén PM · formule libre · défaut (nb Protection)d4' : _autoSourceSoin(s, c));
  apply('s-ca',             _getSortCA(s),          _autoSourceCA(s));
  apply('s-enchant-degats', _calcEnchantDegats(s),  _autoSourceEnchantDeg(s));
  apply('s-enchant-state-move-bonus', _calcEnchantStateMoveAuto(s), 'État + Amplification');
  const fixed = _conditionsLibCache?.find(state => state.id === s.enchantEtatId)?.effects?.dmgDealtBonusScalesWithPower === false;
  apply('s-enchant-state-dmg-formula', _calcEnchantStateDmgAuto(s), fixed ? 'Niveau du porteur' : 'État + Puissance');
  apply('s-regeneration-formula', _calcRegenerationAuto(s), isRuneV2(s) ? 'Vitalité et Durée' : 'Protection + Affliction');
  apply('s-affliction-dot-formula', _calcAfflictionDot(s), _autoSourceAfflictionDot(s));
  apply('s-duree-base', String(_calcSortDuree(s)), _autoSourceDuree(s));
}

function _readSpellMasteryFromDOM() {
  return document.getElementById('s-maitrise-active')?.value !== '0';
}

function _setSpellMastery(el) {
  const active = !!el?.checked;
  const hidden = document.getElementById('s-maitrise-active');
  if (hidden) hidden.value = active ? '1' : '0';

  const c = _modalChar();
  const bonus = c ? getSharedMaitriseBonus(c, getMainWeapon(c), _weaponFormats) : 0;
  document.querySelectorAll('.s-maitrise-active-toggle').forEach(input => {
    input.checked = active;
    const option = input.closest('.cs-spell-mastery-option');
    option?.classList.toggle('is-on', active);
    const state = option?.querySelector('.cs-spell-mastery-state');
    if (state) state.textContent = active ? `Actif${bonus ? ` (+${bonus})` : ''}` : 'Désactivé';
  });

  // Un seul recalcul après synchronisation. Le listener générique de la modale
  // délègue ce contrôle ici pour éviter un aperçu calculé plusieurs fois.
  _updateSortPreview();
}

/**
 * Met à jour les chips "💡 Suggéré : …" d'Enchantement et Affliction.
 * Lit le noyau + slot du DOM, interroge la matrice MJ.
 * Si une suggestion existe pour la combinaison, affiche le chip cliquable.
 *
 * Pré-remplissage agressif : si la textarea d'effet est encore VIDE (jamais touchée),
 * on injecte automatiquement la suggestion. Si l'utilisateur a tapé quoi que ce soit,
 * on respecte sa saisie et on n'écrase pas (juste le chip reste visible pour qu'il puisse l'appliquer manuellement).
 */
function _refreshSpellSuggestions() {
  const matrices = getSpellMatricesCache();
  if (!matrices) return;
  const noyauId  = document.getElementById('s-noyau-id')?.value || '';
  const enchSlot = document.getElementById('s-enchant-slot')?.value || 'arme';
  const affSlot  = document.getElementById('s-affliction-slot')?.value || 'arme';

  const renderSuggestions = (cat, suggestions) => {
    const wrap = document.getElementById(`s-${cat}-suggest`);
    const list = document.getElementById(`s-${cat}-suggest-list`);
    const txtEl = document.getElementById(`s-${cat}-effect`);
    if (!wrap || !list) return;
    if (!suggestions.length) { wrap.style.display = 'none'; list.innerHTML = ''; return; }
    wrap.style.display = '';
    // Encode chaque suggestion en base64 pour passage sans risque dans l'onclick
    list.innerHTML = suggestions.map(s => {
      const encoded = btoa(unescape(encodeURIComponent(s)));
      return `<button type="button" class="cs-spell-suggest-btn"
        data-action="_pickSpellSuggestion" data-cat="${cat}" data-encoded="${encoded}"
        title="Cliquer pour appliquer cette suggestion">↓ ${_esc(s)}</button>`;
    }).join('');
    // Pré-remplissage agressif : si la textarea est vide et jamais touchée,
    // injecte la 1ère suggestion (comportement historique)
    if (txtEl && !txtEl.value.trim() && !txtEl.dataset.userTouched) {
      txtEl.value = suggestions[0];
    }
  };

  renderSuggestions('enchant',    getMatrixSuggestions(matrices, 'enchant',    noyauId, enchSlot));
  renderSuggestions('affliction', getMatrixSuggestions(matrices, 'affliction', noyauId, affSlot));
}

/** Bibliothèque d'icônes pour les sorts (emojis sélectionnés pour le thème JdR). */
const SPELL_ICONS = [
  // Élémentaires
  '🔥','💧','🌪','🌍','⚡','❄️','☀️','🌙','⭐','✨',
  // Offensifs
  '⚔️','🗡️','🏹','💥','💣','☄️','🌋','🌊','🌩','🩸',
  // Soutien / soin
  '🛡️','🛡','💚','💗','❤️‍🩹','✝️','🪽','🕊','🌿','🍀',
  // Contrôle / état
  '💀','☠️','🕸','🪨','🪤','🧊','🔇','😵','🥶','🥵',
  // Magie / arcanes
  '🔮','🪄','📜','📖','🎴','🌀','♾️','♾','🧿','👁️',
  // Invocations / créatures
  '🐾','🐺','🐉','🦅','🦂','🐍','🦋','🦇','🦴','🐾',
  // Divers
  '👊','👋','🫳','🫸','🤚','🪦','🗿','🎭','🃏','🎲',
];

// Ferme le picker quand on clique en dehors
function _bindSortIconPickerOutsideClose() {
  if (_sortIconPickerOutsideBound) return;
  _sortIconPickerOutsideBound = true;
  document.addEventListener('click', (e) => {
    const picker = document.getElementById('s-icon-picker');
    const btn    = document.getElementById('s-icon-btn');
    if (!picker || picker.style.display === 'none') return;
    if (picker.contains(e.target) || btn?.contains(e.target)) return;
    picker.style.display = 'none';
    btn?.setAttribute('aria-expanded','false');
  }, true);
}

function _toggleSortIconPicker() {
  _bindSortIconPickerOutsideClose();
  const picker = document.getElementById('s-icon-picker');
  if (!picker) return;
  document.getElementById('s-icon-btn')?.setAttribute('aria-expanded', String(picker.style.display === 'none'));
  if (picker.style.display !== 'none') { picker.style.display = 'none'; return; }
  // Génère le contenu à l'ouverture (au cas où la sélection courante a changé)
  const current = document.getElementById('s-icon')?.value || '';
  const grid = [...new Set(SPELL_ICONS)].map(ic => {
    const sel = ic === current ? ' is-selected' : '';
    return `<button type="button" class="cs-spell-icon-opt${sel}"
      data-action="_pickSortIcon" data-icon="${_esc(ic)}">${ic}</button>`;
  }).join('') + `<button type="button" class="cs-spell-icon-opt cs-spell-icon-opt--clear"
      data-action="_pickSortIcon" data-icon="" title="Aucune icône — utilise celle du noyau">✕</button>`;
  // Zone "emoji perso" collante : champ libre pour n'importe quel emoji.
  picker.innerHTML = `
    <div class="cs-spell-icon-custom">
      <input type="text" id="s-icon-custom" class="cs-spell-icon-custom-input"
        placeholder="Emoji perso… (ex : 🦄)" maxlength="8" value="${_esc(current)}">
      <button type="button" class="cs-spell-icon-custom-ok" data-action="_applyCustomSortIcon" title="Utiliser cet emoji">OK</button>
    </div>
    <div class="cs-spell-icon-grid">${grid}</div>`;
  picker.style.display = 'block';
}

// Applique l'emoji libre saisi (champ "emoji perso"). Accepte tout caractère/emoji.
function _applyCustomSortIcon() {
  const v = (document.getElementById('s-icon-custom')?.value || '').trim();
  if (!v) return;
  _pickSortIcon(v);
}

function _pickSortIcon(icon) {
  const hidden = document.getElementById('s-icon');
  const btn    = document.getElementById('s-icon-btn');
  const picker = document.getElementById('s-icon-picker');
  if (hidden) hidden.value = icon;
  if (btn)    btn.textContent = icon || '🔮';
  if (picker) picker.style.display = 'none';
  btn?.setAttribute('aria-expanded','false');
  btn?.focus({ preventScroll:true });
  // Met à jour la preview live
  _updateSortPreview();
}

/**
 * Applique une suggestion spécifique (base64 encodé) dans la textarea d'effet.
 * Appelé depuis les boutons générés par _refreshSpellSuggestions.
 * cat = 'enchant' | 'affliction'
 */
function _pickSpellSuggestion(cat, encoded) {
  const txtEl = document.getElementById(`s-${cat}-effect`);
  if (!txtEl) return;
  let suggestion = '';
  try { suggestion = decodeURIComponent(escape(atob(encoded))); } catch { suggestion = ''; }
  if (!suggestion) return;
  txtEl.value = suggestion;
  txtEl.dataset.userTouched = '1';                 // évite l'écrasement auto au prochain refresh
  txtEl.dispatchEvent(new Event('input', { bubbles: true })); // trigger preview update
  txtEl.focus();
}

// Compat ascendante : si du code legacy appelle encore _applySpellSuggest,
// on tente de prendre la 1ère suggestion disponible.
/**
 * Sélectionne un slot pour Enchantement ou Affliction.
 * groupId : 'enchant' ou 'affliction'
 */
/** Toggle Dégâts/État pour l'enchantement. */
function _selectEnchantMode(mode) {
  const hidden = document.getElementById('s-enchant-mode');
  if (hidden) hidden.value = mode;
  ['dmg','toucher','deplacement','etat'].forEach(m =>
    document.getElementById(`s-enchant-mode-${m}`)?.classList.toggle('selected', mode === m));
  const isBonus = ['toucher','deplacement'].includes(mode);
  const show = (id, on) => { const el = document.getElementById(id); if (el) el.style.display = on ? '' : 'none'; };
  show('s-enchant-dmg-block',   mode === 'dmg');
  show('s-enchant-bonus-block', isBonus);
  show('s-enchant-etat-block',  mode === 'etat');
  // Adapte le libellé du champ bonus selon la cible boostée
  const lbl = document.getElementById('s-enchant-bonus-label');
  if (lbl) lbl.textContent = mode === 'toucher' ? '🎯 Bonus au toucher'
                           : mode === 'deplacement' ? '👢 Cases de déplacement en plus' : 'Bonus';
  _updateSortPreview();
}

/** Branche d'Affliction : DoT / État / Lacération. */
function _selectAfflictionMode(mode) {
  const hidden = document.getElementById('s-affliction-mode');
  if (hidden) hidden.value = mode;
  document.getElementById('s-affliction-mode-dot')?.classList.toggle('selected', mode === 'dot');
  document.getElementById('s-affliction-mode-etat')?.classList.toggle('selected', mode === 'etat');
  document.getElementById('s-affliction-mode-laceration')?.classList.toggle('selected', mode === 'laceration');
  const dotBlock = document.getElementById('s-affliction-dot-block');
  const etatBlock = document.getElementById('s-affliction-etat-block');
  const lacBlock = document.getElementById('s-affliction-laceration-block');
  if (dotBlock) dotBlock.style.display = mode === 'dot' ? '' : 'none';
  if (etatBlock) etatBlock.style.display = mode === 'etat' ? '' : 'none';
  if (lacBlock) lacBlock.style.display = mode === 'laceration' ? '' : 'none';
  _updateSortPreview();
}

// Ressource de coût sélectionnée dans la modale (défaut PM).
function _editCostResId() {
  if (_weave && _runeCountsEdit.Sacrifice) return 'pv';
  const v = document.getElementById('s-cost-resource')?.value || 'pm';
  return SPELL_COST_RESOURCES.some(r => r.id === v) ? v : 'pm';
}

// Contrôle segmenté « Ressource de coût » : met à jour l'input caché + l'état
// visuel des boutons, puis recalcule coût/unité/détail.
function _selectCostRes(btn) {
  if (_weave && _runeCountsEdit.Sacrifice) return;
  const res = SPELL_COST_RESOURCES.some(r => r.id === btn?.dataset?.res) ? btn.dataset.res : 'pm';
  const hidden = document.getElementById('s-cost-resource');
  if (hidden) hidden.value = res;
  document.querySelectorAll('.cs-forge2 .res .rs[data-res], .cs-spell-cost-res-btn').forEach(b => {
    const on = b.dataset.res === res;
    b.classList.toggle('on', on);
    b.classList.toggle('is-on', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  updateSortPM();
}

// Même prix à l'aperçu et dans la fiche, y compris si le MJ garde l'ancien coût.
function _sortCostTotal(hasNoyau, runeCounts, resId) {
  return _forgePrice(runeCounts, resId, hasNoyau).total;
}

function _syncForgeCost() {
  const resId = _editCostResId();
  const price = _forgePrice(_runeCountsEdit, resId, !!document.getElementById('s-noyau')?.value);
  const { vm } = price;
  if (_weave) document.querySelectorAll('.cs-forge2 .rs[data-res]').forEach(b => {
    const unavailable = runeResourceIssue(_weave,b.dataset.res);
    b.disabled = (!!_runeCountsEdit.Sacrifice && b.dataset.res !== 'pv') || !!unavailable;
    if (unavailable) {
      b.dataset.blocked ??= b.title;
      b.title = unavailable;
    } else if (b.dataset.blocked != null) {
      b.title = b.dataset.blocked;
      delete b.dataset.blocked;
    }
    b.classList.toggle('on',b.dataset.res === resId);
    b.setAttribute('aria-pressed',String(b.dataset.res === resId));
  });
  const pmEl = document.getElementById('s-pm');
  if (!pmEl) return;
  pmEl.value = price.total;
  document.getElementById('s-pm-display').textContent = resId === 'none' ? 'Gratuit' : vm.pm;
  document.getElementById('s-pm-unit').textContent = resId === 'none' ? '' : vm.resLabel;
  document.getElementById('s-pm-breakdown').innerHTML = _renderPmBreakdown(price);
  const costInput = document.getElementById('s-pm-override');
  if (costInput) costInput.disabled = resId === 'none';
  const compact = document.getElementById('fc-cost-short');
  if (compact) compact.textContent = price.label;
}

function _renderForgeComparison() {
  const box = document.getElementById('fc-compare');
  if (!box) return;
  const {reference, version} = _runeHistory;
  const output = box.querySelector('#fc-comparison');
  const button = box.querySelector('button');
  box.hidden = !version && !reference;
  button.textContent = reference ? 'Arrêter la comparaison' : 'Comparer à cette version';
  button.setAttribute('aria-pressed',String(!!reference));
  const target = document.getElementById('fc-goal')?.valueAsNumber;
  output.innerHTML = reference && version ? comparisonHtml(reference, version, target) : '';
}

function _pinForgeVersion() {
  _runeHistory.reference = _runeHistory.reference ? null : _runeHistory.version;
  const goal = document.getElementById('fc-goal');
  if (goal) goal.dataset.adjusted = '1';
  _renderForgeComparison();
  if (_runeHistory.reference) document.getElementById('fc-compare')?.scrollIntoView({block:'nearest'});
}

function _updateForecast(s, lines, ctx, facts) {
  const panel = document.getElementById('fc-outcome');
  if (!panel) return;
  let impact = forecastSource(lines, ctx, getAfflictionMode(s) === 'dot' ? _calcAfflictionDot(s) : '');
  const tariff = _forgePrice(_runeCountsEdit, _editCostResId(), !!s.noyau);
  const price = tariff.vm;
  if (isRuneV2(s)) {
    const w = s.runeV2;
    const pulse = pulseDetails(w);
    if (runeEffect(s)?.seal && (pulse.heal || pulse.damage)) {
      impact = {
        title:pulse.heal ? 'Soin par bénéficiaire' : pulse.maximum ? 'Riposte avant bonus' : 'Dégâts du piège',
        unit:pulse.heal ? 'PV' : '', formula:pulse.heal || pulse.damage,
        context:pulse.heal ? 'Si le sceau est déclenché, avant la limite des PV.' : pulse.maximum ? 'Ajoute 50 % du coup reçu (max. +'+pulse.maximum+').' : 'Une seule charge, avant résistances.',
      };
    }
    if (impact && w.effect === 'regen') {
      const turns = _calcSortDuree(s);
      impact.context = w.runes.includes('Concentration')
        ? 'Au lancement puis à chaque tour, sous concentration.'
        : `Au lancement puis au début des ${turns - 1} tours suivants.`;
      if (!w.runes.includes('Concentration')) impact.repeats = turns;
    }
    if (impact && w.runes.includes('Écho')) {
      impact.echo = true;
      impact.context = 'Première cible, Écho compris. '+impact.context;
    }
    if (impact && ['mana','heal','healEnchant'].includes(w.effect)) {
      impact.cap = runeRestoreLimit(s,price.pm);
      if (Number.isFinite(impact.cap)) impact.context =
        `${runeTransferOnly(s) ? 'Un autre allié · ' : ''}Plafond : ${impact.cap} ${w.effect === 'mana' ? 'PM' : 'PV'} après réduction.`;
    }
  }
  const previous = panel.querySelector('#fc-goal[data-adjusted]');
  const goal = previous && panel.dataset.effect === impact?.title ? previous.valueAsNumber : null;
  const maximum = s.mjAlwaysMax && !!lines.find(l => l.id === 'dmg' || l.id === 'soin' || l.slot === 'prot' && !l.drain);
  const graph = impact ? forecastHtml({ ...impact, price, goal, maximum }) : '';
  const combinations = _activeCombos(s);
  const detail = isRuneV2(s) && runeEffect(s) ? forgePathName(s,id => _conditionsLibCache.find(c => c.id === id)?.label || id) : '';
  const outcome = _runeOutcome(s,ctx,price.pm);
  const links = isRuneV2(s) ? Array.from(outcome,([key,value]) =>
    `<div class="fc-link rv-final"><strong>${_esc(String(key))}</strong><p>${_esc(String(value))}</p></div>`
  ).join('') : combinations.map(x => `<div class="fc-link">
    <strong>${_esc(x.name)}</strong><p>${_esc(x.detail)}</p>
  </div>`).join('');
  const tips = [];
  if (!s.noyau) tips.push('Choisis le noyau du sort.');
  if (lines.some(l => l.id === 'ench') && s.enchantMode === 'etat' && !s.enchantEtatId)
    tips.push('Choisis l’état que l’enchantement applique à l’allié.');
  if (lines.some(l => l.id === 'affl') && getAfflictionMode(s) === 'etat' && !s.afflictionEtatId)
    tips.push('Choisis l’état que la cible devra éviter.');
  if (!lines.length && s.noyau && !detail) tips.push(_weave?.runes?.length
    ? 'Choisis un effet sous « Composition » pour voir le résultat.' : 'Choisis une rune pour obtenir ton premier effet.');
  const summary = !graph && !links ? lines.filter(l => !l.sub && ctx[l.id]?.value)
    .map(l => `<div class="fc-link"><strong>${_esc(ctx[l.id].value)}</strong><p>${_esc(ctx[l.id].source || '')}</p></div>`).join('') : '';
  panel.dataset.effect = impact?.title || '';
  panel.innerHTML = graph + summary + links + tips.map(tip => `<p class="fc-guide">${_esc(tip)}</p>`).join('');
  if (goal != null) panel.querySelector('#fc-goal')?.setAttribute('data-adjusted','1');
  _runeHistory.version = detail || lines.length || _runeHistory.reference ? forecastVersion({
    impact, maximum, price:tariff.label, facts:facts || [],
    details: {
      Noyau:s.noyau, Toucher:ctx.hit?.value, ...ctx.mods?.chipLabels,
      Protection:ctx.prot?.value, Enchantement:ctx.ench ? Array.from(outcome.values()).join(' · ') : '',
      Invocation:ctx.inv ? Array.from(outcome.values()).join(' · ') : '',
      Sauvegarde:ctx.affl && !lines.find(l => l.sentinelle) && getAfflictionMode(s) !== 'laceration' ? _afflictionSaveLabel(s) : '',
      Combinaison:detail || combinations.map(x => x.name).join(' · '),
      Objet:s.consumable ? `${s.consumable.qty} × ${s.consumable.nom}` : '',
    },
  }) : null;
  _renderForgeComparison();
}

function _syncForgeFacts(s, c) {
  const facts = document.getElementById('s-playline');
  if (!facts) return;
  const items = isRuneV2(s) && !runeEffect(s) ? [] : spellFacts(s, c).filter(item => item.k !== 'Coût' && item.kind !== 'item');
  facts.innerHTML = items.map(({k,v}) => `<div><dt>${_esc(k)}</dt><dd>${_esc(v)}</dd></div>`).join('');
  const cost = document.getElementById('fc-consumption');
  if (cost) {
    cost.hidden = !s.consumable;
    if (s.consumable) cost.textContent = `${s.consumable.qty} × ${s.consumable.nom}${s.consumable.required ? ' requis' : ' facultatif'}`;
  }
  return items;
}

export function updateSortPM() {
  _syncForgeCost();
  const badge = document.getElementById('s-mj-badge');
  if (badge) {
    const vs = document.getElementById('s-mj-validation')?.value
      || (_sortEditIdx >= 0 && !_itemEditCtx ? _sortValidationState((_getCurrentSpellChar()?.deck_sorts || [])[_sortEditIdx]) : 'pending');
    badge.className = 'st ' + (vs === 'ok' ? 'ok' : vs === 'no' ? 'no' : 'pd');
    badge.textContent = vs === 'ok' ? 'Validé' : vs === 'no' ? 'Refusé' : 'En attente';
  }
  _updateSortPreview();
}

// ── Objet consommable requis par un sort ────────────────────────────────────
// Un sort peut exiger un objet de l'inventaire, retiré au lancement (VTT).
// Suggestions locales, puis index groupé à la première demande. Une forge ouverte
// ne démarre pas d'abonnement à la boutique, même si le sort a déjà un ingrédient.
const _consumableIds = new WeakMap();

function _bindConsumablePicker() {
  const input = document.getElementById('s-consumable-name');
  const more = document.getElementById('s-consumable-more');
  if (!input || !more || !input.list) return;
  const adventure = getCurrentAdventureId();
  const current = () => input.isConnected && adventure === getCurrentAdventureId();
  const inventory = _modalChar()?.inventaire;
  const choices = new Map();
  _consumableIds.set(input, choices);
  function populate(items, local = false) {
    for (const it of items || []) {
      const nom = String(it?.nom || it?.name || '').trim();
      const id = local ? it?.itemId || it?.shopItemId : it?.id;
      if (nom && (!choices.has(nom.toLowerCase()) || id)) choices.set(nom.toLowerCase(), { nom, id:id || '' });
    }
    input.list.innerHTML = [...choices.values()].sort((a,b) => a.nom.localeCompare(b.nom,'fr'))
      .map(x => `<option value="${_esc(x.nom)}"></option>`).join('');
  }
  input.addEventListener('focus', async () => {
    if (!current()) return;
    if (Array.isArray(inventory)) populate(inventory, true);
    try {
      const catalog = getCachedCollection('shop') || await readShopIndex({}, current, 12);
      if (!current()) return;
      if (catalog) populate(catalog);
      else more.hidden = false;
    } catch (error) {
      console.warn('[forge] index de la boutique indisponible', error);
      if (current()) more.hidden = false;
    }
  }, { once:true });
  more.addEventListener('click', async () => {
    if (!current() || more.disabled) return;
    more.disabled = true;
    try {
      const items = getCachedCollection('shop') || await loadCollection('shop', { throwOnError:true });
      if (!current()) return;
      populate(items);
      more.hidden = true;
      input.focus({ preventScroll:true });
    } catch (error) {
      console.warn('[forge] catalogue des consommables indisponible', error);
      if (current()) showNotif('Boutique indisponible. Tu peux saisir le nom de l’objet.', 'error');
    } finally { more.disabled = false; }
  });
}

// Bloc d'édition « objet consommé au lancement ». Présent pour les sorts de
// personnage ET les actions d'objet (le sort d'un objet peut consommer d'autres
// objets de l'inventaire). Compact : en-tête + une ligne (nom · qté · oblig.).
function _consumableSectionHtml(s) {
  const cons = s?.consumable && typeof s.consumable === 'object' ? s.consumable : null;
  const nom = cons?.nom || '';
  const qty = Math.max(1, parseInt(cons?.qty) || 1);
  const required = cons ? cons.required !== false : true;
  return `
    <div class="cs-consumable" role="group" aria-label="Objet consommé au lancement">
      <label class="cs-consumable-hd" for="s-consumable-name">Objet consommé au lancement</label>
      <div class="cs-consumable-row">
        <input type="text" id="s-consumable-name" list="s-consumable-list" value="${_esc(nom)}"
          placeholder="Aucun objet requis" autocomplete="off"
          title="Objet retiré de l'inventaire du lanceur à chaque lancement (VTT)">
        <input type="number" id="s-consumable-qty" min="1" max="20" value="${qty}"
          aria-label="Quantité par lancement" title="Quantité consommée par lancement">
        <label class="cs-consumable-req" title="Bloque le lancement si l'objet manque">
          <input type="checkbox" id="s-consumable-required" ${required ? 'checked' : ''}><span>Oblig.</span></label>
      </div>
      <datalist id="s-consumable-list"></datalist>
      <button type="button" class="fc-catalog-more" id="s-consumable-more" hidden>Charger toute la boutique</button>
      <input type="hidden" id="s-consumable-id" value="${_esc(cons?.itemId || '')}">
    </div>`;
}

// Lit le bloc consommable → null si aucun objet renseigné.
function _readConsumableFromDOM() {
  const nameEl = document.getElementById('s-consumable-name');
  if (!nameEl) return null;
  const nom = (nameEl.value || '').trim();
  if (!nom) return null;
  const itemId = nom === nameEl.defaultValue.trim()
    ? document.getElementById('s-consumable-id')?.value || ''
    : _consumableIds.get(nameEl)?.get(nom.toLowerCase())?.id || '';
  const qty = Math.max(1, Math.min(20, parseInt(document.getElementById('s-consumable-qty')?.value) || 1));
  const required = !!document.getElementById('s-consumable-required')?.checked;
  return { itemId: itemId || '', nom, qty, required };
}

/** Reconstruit un objet sort depuis l'état du modal (pour la preview live) */
function _buildSortFromDOM() {
  const noyau       = document.getElementById('s-noyau')?.value || '';
  const noyauTypeId = document.getElementById('s-noyau-id')?.value || '';
  const runes = _buildRunesFromCounts();
  const types = [...(_sortTypesEdit || new Set(['utilitaire']))];
  const dureeBase = parseInt(document.getElementById('s-duree-base')?.value) || 0;
  const deplMode = _deplModeEdit || null;
  const iconRaw  = document.getElementById('s-icon')?.value || '';
  const mjVal    = document.getElementById('s-mj-validation')?.value || 'pending';
  const afflictionState = _conditionSelectSnapshot('s-affliction-etat');
  return _runeV2Draft({
    mjAutoHit: !!document.getElementById('s-mj-auto-hit')?.checked,
    mjAlwaysMax: !!document.getElementById('s-mj-always-max')?.checked,
    icon:        iconRaw.trim() || '',
    ...readSpellArt(),
    mjValidation: mjVal, mjValidated: mjVal === 'ok',
    alwaysPrepared: !!document.getElementById('s-always-prepared')?.checked,
    countInStats: _readSpellStatsChoice(),
    applyArmorSetBonuses: _readArmorSetBonusesChoice(),
    noyau, noyauTypeId, noyauTypeIds: [..._noyauIdsEdit], runes, types,
    actionMode: (_runeCountsEdit?.[ACTION_RUNE] || 0) > 0
      ? (document.getElementById('s-action-mode')?.value || _actionModeEdit || 'reaction')
      : null,
    degats: document.getElementById('s-degats')?.value || '',
    maitriseActive: _readSpellMasteryFromDOM(),
    soin:   document.getElementById('s-soin')?.value || '',
    ca:     document.getElementById('s-ca')?.value || '',
    effet:  document.getElementById('s-effet')?.value || '',
    protectionMode: document.getElementById('s-prot-mode')?.value || 'ca',
    protectionModes: [..._protModesEdit],
    enchantDegats:    document.getElementById('s-enchant-degats')?.value?.trim() || '',
    enchantMode:      document.getElementById('s-enchant-mode')?.value || 'dmg',
    enchantBonus:     (() => { const v = document.getElementById('s-enchant-bonus')?.value; const n = parseInt(v); return (v != null && v !== '' && Number.isFinite(n)) ? n : null; })(),
    enchantEtatId:    document.getElementById('s-enchant-etat')?.value || null,
    enchantEtatIds:   _collectEnchantEtatIds(),
    enchantStateMoveBonus: (() => { const v = document.getElementById('s-enchant-state-move-bonus')?.value; const n = parseInt(v); return (v != null && v !== '' && Number.isFinite(n)) ? n : null; })(),
    enchantStateDmgFormula: document.getElementById('s-enchant-state-dmg-formula')?.value?.trim() || '',
    enchantSlot:      'arme', // legacy compat (preview live, sera écrasé à la save par la valeur en BDD)
    enchantEffect:    document.getElementById('s-enchant-effect')?.value ?? '',
    afflictionSlot:   document.getElementById('s-affliction-slot')?.value || 'arme',
    afflictionMode:   document.getElementById('s-affliction-mode')?.value || 'dot',
    afflictionEffect: document.getElementById('s-affliction-effect')?.value || '',
    afflictionEtatId: afflictionState.id,
    afflictionEtatLabel: afflictionState.label,
    afflictionEtatIcon: afflictionState.icon,
    afflictionDotFormula: document.getElementById('s-affliction-dot-formula')?.value?.trim() || '',
    regenerationFormula: document.getElementById('s-regeneration-formula')?.value?.trim() || '',
    afflictionSaveStat: document.getElementById('s-affliction-save-stat')?.value || '',
    zoneW: null,
    zoneH: null,
    dureeBase: dureeBase >= 2 ? dureeBase : null,
    deplacement: _forgeAmpMode() === 'deplacement' ? _deplPayload(deplMode) : null,
    ampMode: _forgeAmpMode(),
    zoneShape: ZONE_SHAPES.includes(_zoneShapeEdit) ? _zoneShapeEdit : 'rect',
    // Portée + stats overrides : doivent être lus du DOM pour que la preview live
    // et les chips auto reflètent la sélection courante (sinon auto-dérivation kick in).
    portee:      (() => {
      // Distingue champ VIDE (→ null = auto/arme) de la valeur 0 (→ "sur soi")
      const raw = document.getElementById('s-portee')?.value;
      if (raw === '' || raw == null) return null;
      const n = parseInt(raw);
      return Number.isFinite(n) && n >= 0 ? n : null;
    })(),
    toucherStat: _readSpellStatOverride('s-toucher-stat'),
    degatsStat:  _readSpellStatOverride('s-degats-stat', 's-degats-stat-soin'),
    invocation:  _buildInvocationFromDOM(),
    consumable:  _readConsumableFromDOM(),
    mjNotes: document.getElementById('s-mj-notes')?.value || '',
  });
}

// La fiche « lire = régler » affiche des selects proxy tandis que les vrais
// champs restent dans le store caché. La valeur visible est la source de vérité
// tant que le tiroir est ouvert ; cela évite qu'un ancien défaut d'arme soit
// relu entre le changement du select et l'enregistrement.
function _readSpellStatOverride(...ids) {
  const proxies = [...document.querySelectorAll('[data-statproxy]')];
  for (const id of ids) {
    const proxy = proxies.find(el => el.dataset.statproxy === id);
    if (proxy) return proxy.value || '';
  }
  return _readVisibleStatOverride(...ids);
}

function _syncSpellStatProxy(el) {
  const targetId = el?.dataset?.statproxy;
  if (!targetId) return;
  const target = document.getElementById(targetId);
  if (target) target.value = el.value;
  _updateSortPreview();
}

/** Rafraîchit la preview live dans l'éditeur de sort */
/** Perso placeholder neutre pour la preview en contexte item (pas de perso actif).
 *  Stats 10 partout (mod 0), Poings (1d6 Phys, portée 1 case), pas d'équipement.
 *  Permet à _buildSortResume / _calcSortDegats / etc. de calculer un aperçu générique. */
// ── Garde anti-perte de la forge ────────────────────────────────────────────
// Compare l'état d'édition courant à l'instantané pris à l'ouverture. Le hook
// dans closeModalDirect() consulte _sortModalCloseGuard quand la forge elle-même
// va se fermer (✕ barre, ✕ forge, Échap, clic overlay), jamais lorsqu'une couche
// de confirmation empilée est simplement annulée. Désarmé au save et au discard.
function _snapshotSortModal() {
  try {
    return document.getElementById('s-classic-form')
      ? JSON.stringify(_buildClassicSortFromDOM())
      : JSON.stringify({
        ..._buildSortFromDOM(),
        nom:document.getElementById('s-nom')?.value,
        catId:document.getElementById('s-catid')?.value,
        costResource:_editCostResId(),
        pmOverride:_forgeOverride(),
        mjAlwaysMax:!!document.getElementById('s-mj-always-max')?.checked,
        mjAutoHit:!!document.getElementById('s-mj-auto-hit')?.checked,
      });
  } catch { return null; }
}
function _sortModalIsDirty() {
  const b = _sortModalBaseline;
  if (b == null) return false;
  const n = _snapshotSortModal();
  return !!_upgradePreview || n != null && n !== b;
}
// Confirmation INLINE, superposée à la forge SANS remplacer son DOM (contrairement à
// confirmModal/pushModal qui détruirait les saisies). « Continuer » garde tout intact.
function _forgeDirtyPrompt({ saveLabel, discardLabel, onSave, onDiscard }) {
  const modal = document.getElementById('modal-box');
  if (!modal) return false;
  if (modal.querySelector('.cs-forge-guard')) return true;
  const previous = document.activeElement;
  const title = document.getElementById('s-nom')?.value?.trim() || 'ce sort';
  const layer = document.createElement('div');
  layer.className = 'cs-forge-guard';
  layer.innerHTML = `
    <div class="cs-forge-guard-box" role="alertdialog" aria-modal="true" aria-labelledby="fc-guard-heading" aria-describedby="fc-guard-text">
      <div id="fc-guard-heading" class="cs-forge-guard-title">Garder les modifications ?</div>
      <div id="fc-guard-text" class="cs-forge-guard-msg">Les changements apportés à <b>${_esc(title)}</b> ne sont pas enregistrés.</div>
      <div class="cs-forge-guard-btns">
        <button type="button" class="cs-forge-guard-save">${_esc(saveLabel)}</button>
        <div class="cs-forge-guard-btns-row">
          <button type="button" class="cs-forge-guard-close">${_esc(discardLabel)}</button>
          <button type="button" class="cs-forge-guard-cancel">Continuer l’édition</button>
        </div>
      </div>
    </div>`;
  modal.appendChild(layer);
  const dismiss = () => layer.remove();
  const cancel = () => {
    dismiss();
    previous?.focus?.({preventScroll:true});
  };
  const save = layer.querySelector('.cs-forge-guard-save');
  const stay = layer.querySelector('.cs-forge-guard-cancel');
  save.addEventListener('click', () => { dismiss(); onSave(); });
  layer.querySelector('.cs-forge-guard-close').addEventListener('click', () => { dismiss(); onDiscard(); });
  stay.addEventListener('click', cancel);
  layer.addEventListener('click', e => { if (e.target === layer) cancel(); });
  layer.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.stopPropagation(); cancel(); }
    if (e.key === 'Tab' && ((e.shiftKey && e.target === save) || (!e.shiftKey && e.target === stay))) {
      e.preventDefault();
      e.stopPropagation();
      (e.shiftKey ? stay : save).focus();
    }
  });
  stay.focus({preventScroll:true});
  return true;
}

function _sortModalCloseGuard() {
  if (!_sortModalIsDirty()) return false;   // rien à perdre → fermeture normale
  return _forgeDirtyPrompt({   // true : bloque la fermeture immédiate
    saveLabel: 'Enregistrer et fermer',
    discardLabel: 'Fermer sans enregistrer',
    onSave: () => {
      const idx = Number(document.querySelector('.modal [data-action="saveSort"]')?.dataset.idx ?? -1);
      saveSort(idx);
    },
    onDiscard: () => {
      _sortModalBaseline = null;
      clearModalCloseGuard();   // désarme AVANT de fermer → pas de re-déclenchement
      closeModalDirect();
    },
  });
}

// ── Navigation ‹ › de la forge ───────────────────────────────────────────────
// Ordre = celui de l'onglet Sorts (catégories, tri et filtres compris), pour
// enchaîner plusieurs sorts sans revenir à la liste.
function _forgeNeighbors(idx) {
  if (idx < 0 || _itemEditCtx || _sortsNavCharId !== _getCurrentSpellChar()?.id) return null;
  const pos = _sortsNavOrder.indexOf(idx);
  if (pos < 0 || _sortsNavOrder.length < 2) return null;
  return { pos, total: _sortsNavOrder.length, prev: _sortsNavOrder[pos - 1] ?? null, next: _sortsNavOrder[pos + 1] ?? null };
}

function _forgeNavHtml(idx) {
  const nb = _forgeNeighbors(idx);
  if (!nb) return '';
  const deck = _getCurrentSpellChar()?.deck_sorts || [];
  const btn = (target, dir, sym) => target == null
    ? `<button type="button" disabled aria-label="Pas de sort ${dir}">${sym}</button>`
    : `<button type="button" data-action="_forgeGo" data-idx="${target}" aria-label="Sort ${dir} : ${_esc(deck[target]?.nom || 'sans nom')}" title="Sort ${dir} : ${_esc(deck[target]?.nom || 'sans nom')}">${sym}</button>`;
  return `<div class="cs-forge-nav" role="group" aria-label="Changer de sort">
    ${btn(nb.prev, 'précédent', '‹')}<span>${nb.pos + 1} / ${nb.total}</span>${btn(nb.next, 'suivant', '›')}
  </div>`;
}

function _forgeSaveNextHtml(idx, cls) {
  const nb = _forgeNeighbors(idx);
  return nb && nb.next != null
    ? `<button type="button" class="${cls}" data-action="_forgeSaveNext" data-idx="${idx}">Enregistrer et suivant ›</button>`
    : '';
}

function _forgeGo(target) {
  const s = (_getCurrentSpellChar()?.deck_sorts || [])[target];
  if (!s) return;
  const go = () => {
    _sortModalBaseline = null;
    clearModalCloseGuard();
    openSortModal(target, (_getCurrentSpellChar()?.deck_sorts || [])[target]);
  };
  if (!_sortModalIsDirty()) { go(); return; }
  _forgeDirtyPrompt({
    saveLabel: 'Enregistrer et changer de sort',
    discardLabel: 'Changer sans enregistrer',
    onSave: async () => { if (await saveSort(_sortEditIdx)) go(); },
    onDiscard: go,
  });
}

async function _forgeSaveNext(idx, btn) {
  const target = _forgeNeighbors(idx)?.next;
  const saved = await saveSort(idx, btn);
  if (!saved || target == null) return saved;
  const s = (_getCurrentSpellChar()?.deck_sorts || [])[target];
  if (s) openSortModal(target, s);
  return true;
}

function _itemPreviewPlaceholderChar() {
  return {
    id: '__itemPreview',
    nom: 'Objet',
    stats: { force:10, dexterite:10, constitution:10, intelligence:10, sagesse:10, charisme:10 },
    statsBonus: {},
    equipement: { 'Main principale': null },
    maitrises: {}, sort_cats: [], deck_sorts: [], inventaire: [],
    elements: [],
  };
}

function _updateSortPreview() {
  const body = document.getElementById('s-preview-body');
  if (!body) return;
  const store = document.getElementById('s-forge-store');
  // En contexte item-edit : perso virtuel pour un aperçu générique.
  const c = _modalChar() || (_itemEditCtx ? _itemPreviewPlaceholderChar() : null);
  if (!c) { body.innerHTML = ''; return; }
  if (typeof _refreshAutoValChips === 'function') _refreshAutoValChips();
  if (typeof _refreshSpellSuggestions === 'function') _refreshSpellSuggestions();
  // ① Rapatrie les contrôles relocalisés (états, invocation) vers le store AVANT le
  //    wipe innerHTML — sinon ces vrais nœuds du contrat DOM seraient détruits.
  if (store) body.querySelectorAll('.cs-forge-slot').forEach(slot => {
    const n = slot.firstElementChild; if (n) store.appendChild(n);
  });
  const s = _buildSortFromDOM();
  _syncRuneGrid(_editCostResId());
  const facts = _syncForgeFacts(s, c);
  if (_weave) {
    _syncForgeCost();
    _syncRoute(s);
    body.closest('.fc-result').hidden = !runeEffect(s) || isRuneSpecial(s);
  }
  // Refonte « lire = régler » : une ligne par effet, éditée sur place (proxys
  // data-ovr/data-statproxy → store) + tiroirs qui relocalisent les contrôles
  // complexes du store. Repli sur l'ancien résumé en cas d'erreur.
  try {
    const sheetLines = _weaveLines(s);
    body.className = 'lines cs-sheet-lines';
    const mastery = sheetLines.find(l => l.mastery)?.mastery;
    const ctx = buildLineCtx(sheetLines, s, c);
    _updateForecast(s, sheetLines, ctx, facts);
    body.innerHTML = renderSheetLines(sheetLines, ctx, _sortTunedEdit, {
      masteryHtml:mastery ? `<span class="cs-forge-slot" data-slot="s-maitrise-${mastery}"></span>` : '',
    });
    // ② Relocalise les contrôles requis dans les tiroirs « régler » ouverts.
    if (store) body.querySelectorAll('.cs-forge-slot[data-slot]').forEach(slot => {
      const node = document.getElementById(slot.dataset.slot);
      if (node) slot.appendChild(node);
    });
  } catch (e) {
    console.warn('[Sheet] rendu des lignes échoué :', e);
    body.className = '';
    let lines = [];
    try { lines = _buildSortResume(s, c); }
    catch (e2) { lines = [{ icon: '⚠️', label: 'Aperçu indisponible', detail: String(e2?.message || e2) }]; }
    body.innerHTML = lines.map(l => `
      <div class="cs-spell-preview-row ${l.isCombo ? 'cs-spell-preview-row--combo' : ''}">
        ${l.icon ? `<span class="cs-spell-preview-icon">${l.icon}</span>` : '<span class="cs-spell-preview-icon"></span>'}
        <span class="cs-spell-preview-label">${_esc(l.label)}</span>
        ${l.detail ? `<span class="cs-spell-preview-detail">${_esc(l.detail)}</span>` : ''}
      </div>
    `).join('');
  }

  // Éléments (chips) : re-synchronise les états on/pri depuis _noyauIdsEdit.
  _syncElementChips();

  // La Résonance : circuit de combos (MJ uniquement).
  const rez = STATE.isAdmin ? document.getElementById('cs-resonance') : null;
  if (rez) rez.innerHTML = _renderResonance(s);

  _refreshRevalidateBanner(_sortPlayDraft(s));
}

/** Version « en jeu » du sort de la forge runique : lue de la même façon à
 *  l'ouverture et à l'enregistrement → seules les vraies modifications diffèrent
 *  (les conversions d'anciens sorts faites par la forge s'annulent). */
function _sortPlayDraft(s = _buildSortFromDOM()) {
  return { ...s, costResource: _editCostResId() };
}

function _revalidateBannerHtml() {
  return `<div id="s-revalidate-banner" class="cs-forge-revalidate" role="status" hidden>
      <span>Ce sort quittera le deck et devra être validé par le MJ.</span>
      <b id="s-revalidate-what"></b>
    </div>`;
}

// Bandeau avant/après : prévient AVANT la save que des changements EN JEU
// renverront le sort à valider (même règle que la save : spellPlayChanges).
function _refreshRevalidateBanner(current) {
  const banner = document.getElementById('s-revalidate-banner');
  if (!banner || !_sortEditWasOk) return;
  const changes = _sortEditBaseline ? spellPlayChanges(_sortEditBaseline, current) : [];
  banner.hidden = !changes.length;
  const what = document.getElementById('s-revalidate-what');
  if (what) what.textContent = changes.join(', ');
  banner.title = changes.join(', ');
  if (banner.closest('.cs-forge2')) return;
  const saveBtn = document.querySelector('.ff [data-action="saveSort"], #s-classic-form [data-action="saveSort"]');
  if (!saveBtn) return;
  if (!saveBtn.dataset.label) saveBtn.dataset.label = saveBtn.textContent;
  saveBtn.textContent = changes.length
    ? `${saveBtn.dataset.label.startsWith('💾') ? '💾 ' : ''}Enregistrer (repasse à valider)`
    : saveBtn.dataset.label;
}

function _setSortNameRequiredError(show, message = "Donne un nom au sort avant de l'enregistrer.") {
  const field = document.getElementById('s-nom')?.closest('.cs-forge-idname, .cs-spell-identity-field');
  const input = document.getElementById('s-nom');
  const error = document.getElementById('s-nom-error');
  field?.classList.toggle('is-invalid', !!show);
  input?.setAttribute('aria-invalid', show ? 'true' : 'false');
  if (error) {
    error.textContent = message;
    error.hidden = !show;
  }
}

function _requireSortName() {
  const input = document.getElementById('s-nom');
  const valid = !!(input?.value || '').trim();
  const message = "Donne un nom au sort avant de l'enregistrer.";
  _setSortNameRequiredError(!valid, message);
  if (!valid) {
    showNotif(message, 'error');
    input?.focus();
    input?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  return valid;
}

function _setNoyauRequiredError(show, message = 'Sélectionne une rune noyau pour enregistrer ce sort.') {
  const section = document.querySelector('.cs-spell-section--noyau');
  const error   = document.getElementById('s-noyau-error');
  section?.classList.toggle('is-invalid', !!show);
  document.querySelectorAll('.cs-noyau-btn, #cs-els .el').forEach(btn => {
    btn.setAttribute('aria-invalid', show ? 'true' : 'false');
  });
  if (error) {
    error.textContent = message;
    error.hidden = !show;
  }
}

function _requireNoyauSelection() {
  const allowedIds = _sortAllowedNoyauIds;
  const ids = _noyauIdsEdit.filter(Boolean);
  const hasNoyau = ids.length > 0;
  const hasAccess = !allowedIds || ids.every(id => allowedIds.has(id));
  const valid = hasNoyau && hasAccess;
  const message = hasNoyau && !hasAccess
    ? "Ce noyau n'est pas accessible à ce personnage. Le MJ doit lui débloquer cet élément."
    : 'Sélectionne une rune noyau pour enregistrer ce sort.';
  _setNoyauRequiredError(!valid, message);
  if (!valid) {
    _setForgePane('compose');
    showNotif(message, 'error');
    document.querySelector('.cs-spell-section--noyau')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    document.querySelector('#cs-els .el:not(.lk)')?.focus({ preventScroll:true });
  }
  return valid;
}

export function selectNoyau(el, noyauId, noyauLabel, noyauColor) {
  // Multi-noyau : toggle de l'élément dans la sélection ([0] = primaire).
  const i = _noyauIdsEdit.indexOf(noyauId);
  if (i >= 0) _noyauIdsEdit.splice(i, 1);
  else        _noyauIdsEdit.push(noyauId);
  const on = _noyauIdsEdit.includes(noyauId);
  // Élément non accessible qu'on vient de RETIRER → devient non re-sélectionnable.
  if (!on && _sortAllowedNoyauIds && !_sortAllowedNoyauIds.has(noyauId) && el) {
    el.classList.add('lk');
    el.removeAttribute('data-action');
    el.setAttribute('aria-disabled', 'true');
    el.title = "Élément non débloqué sur ta fiche";
  }
  _writePrimaryCore(noyauLabel);
}

function _writePrimaryCore(noyauLabel = '') {
  // Primaire = premier sélectionné → conserve s-noyau / s-noyau-id pour la compat.
  const primId  = _noyauIdsEdit[0] || '';
  const primBtn = [...document.querySelectorAll('#cs-els .el')].find(el => el.dataset.noyauId === primId);
  const inputLabel = document.getElementById('s-noyau');
  const inputId    = document.getElementById('s-noyau-id');
  if (inputId)    inputId.value    = primId;
  if (inputLabel) inputLabel.value = primId
    ? (primBtn?.getAttribute('data-noyau-label') || noyauLabel || primId)
    : '';
  _setNoyauRequiredError(_noyauIdsEdit.length === 0);
  updateSortPM();
}


function _sanitizeAbsorbedComboFields(s) {
  if (!s) return s;
  if (_weave) s = _runeV2Draft(s);
  const comboIds = new Set(_activeCombos(s).map(c => c.id));
  const clearEnchant = comboIds.has('arme_invoquee');
  const clearAffliction = comboIds.has('regeneration') || comboIds.has('sentinelle');
  // Amplification + Dispersion = zones répétées (modèle v2) : pas de mode déplacement.
  const ampCounts = _runeCounts(s);
  const clearAmpMode = (ampCounts.Amplification || 0) > 0 && (ampCounts.Dispersion || 0) > 0;

  if (clearEnchant) {
    s.enchantMode = 'dmg';
    s.enchantDegats = '';
    s.enchantBonus = null;
    s.enchantEtatId = null;
    s.enchantEtatIds = [];
    s.enchantStateMoveBonus = null;
    s.enchantStateDmgFormula = '';
    s.enchantEffect = '';
    s.enchantSlot = 'arme';
  }
  if (clearAffliction) {
    s.afflictionMode = 'dot';
    s.afflictionSlot = 'torse';
    s.afflictionSaveStat = '';
    s.afflictionEffect = '';
    s.afflictionDotFormula = '';
    s.afflictionEtatId = null;
    s.afflictionEtatLabel = null;
    s.afflictionEtatIcon = null;
  }
  if (clearAmpMode) {
    s.ampMode = 'zone';
    s.deplacement = null;
  }
  // Protection multi-modes : on ne stocke la répartition que si elle mélange
  // réellement plusieurs modes ; `protectionMode` reste le mode de la 1re rune.
  if (Array.isArray(s.protectionModes) || s.protectionModes === null) {
    const modes = getProtectionModes(s);
    s.protectionModes = isProtectionMultiMode(s) ? modes : null;
    if (modes.length) s.protectionMode = modes[0];
  }
  if (comboIds.has('coup_chance')) {
    s.degats = '';
    if (Array.isArray(s.types)) {
      s.types = s.types.filter(t => t !== 'offensif');
      if (!s.types.length) s.types = ['utilitaire'];
    }
    s.typeSoin = false;
  }
  if (comboIds.has('regeneration') || comboIds.has('drain') || comboIds.has('bouclier_reactif')) {
    s.typeSoin = false;
  }
  return s;
}

// Référence MJ du diff « avant → après » (file de validation, fiche) : quand un
// changement EN JEU renvoie un sort validé/refusé au MJ, on range la version qu'il
// avait relue (formes canoniques, champs de jeu seulement). Elle suit le sort tant
// qu'il reste en attente et disparaît dès que le MJ tranche. Les builders de la
// forge ne la recopient pas : elle est reconduite ici, explicitement.
function _applyMjReview(spell, previous, previousValidation, playChanges, baseline) {
  if (playChanges.length) {
    spell.mjReviewed = { verdict: previousValidation, play: spellPlaySnapshot(baseline || previous) };
  } else if (spell.mjValidation === 'pending' && previous?.mjReviewed) {
    spell.mjReviewed = previous.mjReviewed;
  } else {
    delete spell.mjReviewed;
  }
}

// Anti double-clic : une sauvegarde de sort à la fois. L'état local n'est modifié
// QU'APRÈS le succès Firestore (plus de doublon possible sur retry après échec).
let _sortSaving = false;

function _validSpellArt() {
  const input = document.getElementById('s-art-url');
  if (!input?.value.trim() || spellArtUrl(input.value)) return true;
  _setForgePane('sheet');
  input.closest('details').open = true;
  input.focus();
  showNotif('Vérifie le lien de l’illustration ou laisse le champ vide.', 'warning');
  return false;
}

function _classicReady() {
  const effect = document.getElementById('s-classic-effect')?.value || 'damage';
  const formula = document.getElementById('s-classic-formula')?.value?.trim() || '';
  if (!['utility', 'summon'].includes(effect) && !formula) {
    showNotif(`Indique une formule de ${effect === 'heal' ? 'soin' : 'dégâts'}.`, 'warning');
    document.getElementById('s-classic-formula')?.focus();
    return false;
  }
  if (!['utility', 'summon'].includes(effect) && !_isClassicFormulaValid(formula)) {
    showNotif('Formule invalide. Utilise par exemple 2d8+3 ou 12.', 'warning');
    document.getElementById('s-classic-formula')?.focus();
    return false;
  }
  if (document.getElementById('s-classic-state-enabled')?.checked
      && !document.getElementById('s-classic-state')?.value) {
    showNotif('Choisis l\'état appliqué par le sort.', 'warning');
    document.getElementById('s-classic-state')?.focus();
    return false;
  }
  if (document.getElementById('s-classic-state-enabled')?.checked
      && document.getElementById('s-classic-target')?.value === 'any') {
    showNotif('Pour un état, précise si la cible est un ennemi, un allié ou le lanceur.', 'warning');
    document.getElementById('s-classic-target')?.focus();
    return false;
  }
  if (effect === 'summon' && !_validateInvocationAssignment(true)) return false;
  return true;
}

async function _saveClassicSort(idx, btn = null) {
  if (_sortSaving) return false;
  if (!_itemEditCtx && !_sortHostUnchanged()) return false;
  if (!_requireSortName() || !_validSpellArt() || !_classicReady()) return false;

  _sortSaving = true;
  const saveBtn = btn || document.querySelector('[data-action="saveSort"]');
  saveBtn?.setAttribute('disabled', '');
  saveBtn?.setAttribute('aria-busy', 'true');
  try {
    if (_itemEditCtx) {
      const { item, idx: itemIdx, onSave } = _itemEditCtx;
      const actions = Array.isArray(item.actions) ? [...item.actions] : [];
      const spell = _buildClassicSortFromDOM(itemIdx, actions);
      spell.id = spell.id || (itemIdx >= 0 ? actions[itemIdx]?.id : null) || `a${Date.now().toString(36)}`;
      if (itemIdx >= 0) actions[itemIdx] = { ...actions[itemIdx], ...spell };
      else actions.push(spell);
      item.actions = actions;
      _itemEditCtx = null;
      _sortModalBaseline = null;
      clearModalCloseGuard();
      closeModal();
      if (await onSave(item) !== false) showNotif(`Action enregistrée · ${spellCostText(spell)}`, 'success');
      return true;
    }

    const character = _getCurrentSpellChar();
    if (!character) return false;
    const spells = Array.isArray(character.deck_sorts) ? character.deck_sorts : [];
    const previous = idx >= 0 ? spells[idx] : null;
    const previousValidation = _sortValidationState(previous);
    const spell = _buildClassicSortFromDOM(idx, spells);
    spell.id = spell.id || spellUid();
    // Un sort créé pour un PNJ est immédiatement utilisable dans le VTT. Le MJ
    // peut toujours l'en retirer individuellement depuis la vue Deck partagée.
    if (idx < 0 && _isNpcSpellHost(character)) spell.actif = true;
    // Sur une fiche de personnage, aucun sort en attente ou refusé ne doit
    // rester lançable, y compris lorsqu'il porte l'exception « Toujours prêt ».
    if (!_isNpcSpellHost(character) && spell.mjValidation !== 'ok') spell.actif = false;

    // Seuls les changements EN JEU renvoient au MJ (spell-validation.js). Base =
    // instantané d'ouverture (même builder) ; repli : la version enregistrée.
    const playChanges = !STATE.isAdmin && previous
        && (previousValidation === 'ok' || previousValidation === 'no')
      ? spellPlayChanges(_sortEditBaseline || previous, spell) : [];
    if (playChanges.length) {
      spell.mjValidation = 'pending';
      spell.mjValidated = false;
      spell.actif = false;
      showNotif(previousValidation === 'ok'
        ? `Sort modifié (${playChanges.join(', ')}) : il repasse en validation et sort du Deck.`
        : 'Sort corrigé : il est renvoyé en validation au MJ.', 'info');
    }
    _applyMjReview(spell, previous, previousValidation, playChanges, _sortEditBaseline);

    const isNew = idx < 0;
    const next = [...spells];
    if (idx >= 0) next[idx] = spell;
    else next.push(spell);
    ensureSpellIds(next);
    if (!(await trySave(spellHostCollection(character), character.id, { deck_sorts: next }))) return false;

    character.deck_sorts = next;
    if (charSession.getCurrentChar()?.id === character.id) {
      charSession.set(character, charSession.getCanEditChar(), charSession.getCurrentCharTab());
    }
    if (STATE.activeChar?.id === character.id) STATE.activeChar = character;
    _sortModalBaseline = null;
    clearModalCloseGuard();
    closeModal();
    showNotif(`Sort enregistré · ${spellCostText(spell)}${isNew && _isNpcSpellHost(character) ? ' · ajouté au Deck' : ''}`, 'success');

    if (isNew) {
      _sortsSearch = '';
      _sortsTypeFilter = '';
      _sortsRuneFilter = '';
      _sortsNoyauFilter = '';
      _sortsPmFilter = _sortsActionFilter = _sortsCategory = '';
      _sortsView = 'all';
      _sortsSelKey = _spellCompareKey(spell, next.length - 1);   // fiche du sort créé
      const catId = spell.catId && (character.sort_cats || []).some(cat => cat.id === spell.catId)
        ? spell.catId : '__none';
      _sortsCatCollapsed = { ...(_sortsCatCollapsed || {}), [catId]: false };
    }
    _renderSpellsTab(character);
    return true;
  } catch (error) {
    notifySaveError(error);
    return false;
  } finally {
    _sortSaving = false;
    saveBtn?.removeAttribute('disabled');
    saveBtn?.removeAttribute('aria-busy');
  }
}

// Un essai reprend exactement les choix qui seraient enregistrés, sans toucher
// au deck, à la validation MJ ni au brouillon de l'éditeur.
function _buildRuneSortForPlay(c, idx, sorts) {
    const noyau       = document.getElementById('s-noyau')?.value||'';
    const noyauTypeId = document.getElementById('s-noyau-id')?.value||'';

    // Runes depuis _runeCountsEdit
    const runes = _buildRunesFromCounts();

    const costResource = _editCostResId();
    const autoPm     = _sortCostTotal(!!noyau, _runeCountsEdit, costResource);

    // Types (multi)
    const types = [...(_sortTypesEdit || new Set(['utilitaire']))];

    // Action override (null = auto)

    const dureeBaseRaw = parseInt(document.getElementById('s-duree-base')?.value) || 0;
    const deplMode = _deplModeEdit || null;

    // Validation MJ (3 états) : seuls les admins peuvent la modifier ; sinon on garde la valeur existante
    const prevVal = idx >= 0 ? _sortValidationState(sorts[idx]) : 'pending';
    const mjValidation = STATE.isAdmin
      ? (document.getElementById('s-mj-validation')?.value || 'pending')
      : prevVal;
    const mjValidated  = mjValidation === 'ok'; // rétro-compat booléen
    const alwaysPrepared = STATE.isAdmin
      ? !!document.getElementById('s-always-prepared')?.checked
      : (idx >= 0 ? !!sorts[idx]?.alwaysPrepared : false);

    const pmOverride = costResource === 'none' ? null :
      (STATE.isAdmin ? _forgeOverride() : (sorts[idx]?.pmOverride ?? null));
    const afflictionState = _conditionSelectSnapshot('s-affliction-etat');
    const newSort = _sanitizeAbsorbedComboFields({
      ...readSpellArt(),
      icon:     (document.getElementById('s-icon')?.value || '').trim() || '',
      mjValidation, mjValidated,
      alwaysPrepared,
      countInStats: _readSpellStatsChoice(idx >= 0 ? sorts[idx] : {}),
      applyArmorSetBonuses: _readArmorSetBonusesChoice(idx >= 0 ? sorts[idx] : {}),
      mjAlwaysMax: STATE.isAdmin
        ? !!document.getElementById('s-mj-always-max')?.checked
        : (idx >= 0 ? !!sorts[idx]?.mjAlwaysMax : false),
      mjAutoHit: STATE.isAdmin
        ? !!document.getElementById('s-mj-auto-hit')?.checked
        : (idx >= 0 ? !!sorts[idx]?.mjAutoHit : false),
      nom:      document.getElementById('s-nom')?.value?.trim() || '',
      pm:       autoPm,
      pmOverride,
      costResource,
      consumable: _readConsumableFromDOM(),
      noyau,
      noyauTypeId,
      noyauTypeIds: [..._noyauIdsEdit],
      runes,
      actionMode: (_runeCountsEdit?.[ACTION_RUNE] || 0) > 0
        ? (document.getElementById('s-action-mode')?.value || _actionModeEdit || 'reaction')
        : null,
      types,
      degats:   document.getElementById('s-degats')?.value||'',
      maitriseActive: _readSpellMasteryFromDOM(),
      soin:     document.getElementById('s-soin')?.value||'',
      ca:       document.getElementById('s-ca')?.value||'',
      effet:    document.getElementById('s-effet')?.value||'',
      protectionMode: document.getElementById('s-prot-mode')?.value || 'ca',
    protectionModes: [..._protModesEdit],
      // Legacy compat : typeSoin si defensif sans offensif + mode soin
      typeSoin: types.includes('defensif') && !types.includes('offensif') && (document.getElementById('s-prot-mode')?.value === 'soin'),
      catId:         document.getElementById('s-catid')?.value || '',
      actif:         alwaysPrepared && mjValidation === 'ok'
        ? true
        : (idx >= 0 ? !!sorts[idx].actif : _isNpcSpellHost(c)),
      enchantDegats:    document.getElementById('s-enchant-degats')?.value?.trim() || '',
      enchantMode:      document.getElementById('s-enchant-mode')?.value || 'dmg',
    enchantBonus:     (() => { const v = document.getElementById('s-enchant-bonus')?.value; const n = parseInt(v); return (v != null && v !== '' && Number.isFinite(n)) ? n : null; })(),
      enchantEtatId:    document.getElementById('s-enchant-etat')?.value || null,
    enchantEtatIds:   _collectEnchantEtatIds(),
      enchantStateMoveBonus: (() => { const v = document.getElementById('s-enchant-state-move-bonus')?.value; const n = parseInt(v); return (v != null && v !== '' && Number.isFinite(n)) ? n : null; })(),
      enchantStateDmgFormula: document.getElementById('s-enchant-state-dmg-formula')?.value?.trim() || '',
      // enchantSlot legacy : conservé en BDD pour rétro-compat des combos, mais
      // l'UI n'expose plus de slot. Défaut 'arme' aligné sur le bonus dégâts.
      enchantSlot:      idx >= 0 ? (sorts[idx]?.enchantSlot || 'arme') : 'arme',
      enchantEffect:    document.getElementById('s-enchant-effect')?.value
                        ?? (idx >= 0 ? (sorts[idx]?.enchantEffect || '') : ''),
      afflictionSlot:    document.getElementById('s-affliction-slot')?.value || 'torse',
      afflictionSaveStat: document.getElementById('s-affliction-save-stat')?.value || '',
      afflictionMode:    document.getElementById('s-affliction-mode')?.value || 'dot',
      afflictionEffect:  document.getElementById('s-affliction-effect')?.value
                         ?? (idx >= 0 ? (sorts[idx]?.afflictionEffect || '') : ''),
      afflictionDotFormula: document.getElementById('s-affliction-dot-formula')?.value?.trim() || '',
      regenerationFormula: document.getElementById('s-regeneration-formula')?.value?.trim() || '',
      afflictionEtatId:  afflictionState.id,
      afflictionEtatLabel: afflictionState.label,
      afflictionEtatIcon: afflictionState.icon,
      zoneW: null,
      zoneH: null,
      dureeBase:  dureeBaseRaw >= 2 ? dureeBaseRaw : null,
      deplacement: _forgeAmpMode() === 'deplacement' ? _deplPayload(deplMode) : null,
      ampMode: _forgeAmpMode(),
    zoneShape: ZONE_SHAPES.includes(_zoneShapeEdit) ? _zoneShapeEdit : 'rect',
      // Portée override : 0 = sur soi, vide = portée de l'arme équipée (côté VTT).
      portee:     (() => {
        const raw = document.getElementById('s-portee')?.value;
        if (raw === '' || raw == null) return null;
        const n = parseInt(raw);
        return Number.isFinite(n) && n >= 0 ? n : null;
      })(),
      // Stats overrides : '' = suit l'arme principale (auto). Le proxy visible
      // est prioritaire afin que le choix courant soit bien celui enregistré.
      toucherStat: _readSpellStatOverride('s-toucher-stat'),
      degatsStat:  _readSpellStatOverride('s-degats-stat', 's-degats-stat-soin'),
      invocation:   _buildInvocationFromDOM(),
      // Note MJ : VERROUILLÉE côté joueur — un joueur ne peut ni la modifier ni
      // l'effacer, elle est reconduite telle quelle (le champ de la forge n'est
      // qu'un affichage pour lui).
      mjNotes:      STATE.isAdmin
        ? (document.getElementById('s-mj-notes')?.value?.trim() || '')
        : (idx >= 0 ? (sorts[idx]?.mjNotes || '') : ''),
    });
    return { newSort, prevVal };
}

function _trainingButton(cls) {
  if (_itemEditCtx || _isNpcSpellHost(_modalChar())) return '';
  return `<button type="button" class="${cls} spell-training-btn" data-action="trainSpellDraft"
    title="Essayer sur le terrain sans enregistrer">${_libIcon('swords')}Essayer</button>`;
}

async function _trainSpellDraft() {
  const c = _getCurrentSpellChar();
  if (!c || _isNpcSpellHost(c)) return;
  let draft;
  const index = _sortEditIdx;
  if (_itemEditCtx || _sortSaving || !_sortHostUnchanged()) return;
  if (document.getElementById('s-classic-form')) {
    if (!_classicReady()) return;
    draft = _classicDraft();
  } else {
    if (!_requireNoyauSelection() || !_routeReady() || !_validateInvocationAssignment(false)) return;
    draft = _buildRuneSortForPlay(c, index, c.deck_sorts || []).newSort;
  }
  if (!draft) return;
  draft.nom ||= 'Sort en essai';
  const { openTraining } = await import('../training/open.js');
  return openTraining(c, { draft, index });
}

export async function saveSort(idx, btn = null) {
  if (document.getElementById('s-classic-form')) return _saveClassicSort(idx, btn);
  // Si on édite une action d'item (depuis le shop), on aiguille vers le bon save
  if (_itemEditCtx) return _saveItemSpell();
  if (_sortSaving) return false;
  if (!_sortHostUnchanged()) return false;
  if (_upgradePreview && !_upgradeCheck(idx)) return false;
  const hasName = _requireSortName();
  const hasNoyau = _requireNoyauSelection();
  if (!hasName || !hasNoyau || !_validSpellArt()) return false;
  if (!_routeReady()) return false;
  if (!_validateInvocationAssignment(false)) return false;
    const c = _getCurrentSpellChar(); if(!c) return false;
    const sorts = c.deck_sorts||[];
  _sortSaving = true;
  const saveBtn = btn || document.querySelector('[data-action="saveSort"]');
  saveBtn?.setAttribute('disabled', '');
  saveBtn?.setAttribute('aria-busy', 'true');
  try {
    const { newSort, prevVal } = _buildRuneSortForPlay(c, idx, sorts);
    // Id STABLE (les index bougent au tri/drag ; le VTT peut référencer le sort).
    newSort.id = (idx >= 0 && sorts[idx]?.id) || spellUid();
    // L'exception ne contourne jamais la validation du MJ : elle ne rend le
    // sort automatiquement actif qu'une fois celui-ci validé.
    if (!_isNpcSpellHost(c) && newSort.mjValidation !== 'ok') newSort.actif = false;
    // Validation : côté JOUEUR, un sort VALIDÉ modifié EN JEU repasse « À valider »
    // et sort du Deck ; un sort REFUSÉ corrigé repart AUSSI dans la file du MJ
    // (sinon il resterait refusé à jamais). Nom, icône, description, catégorie :
    // libres (spell-validation.js). Le MJ pilote la validation explicitement
    // (sélecteur) → on ne touche pas à son choix.
    const playChanges = !STATE.isAdmin && idx >= 0 && (prevVal === 'ok' || prevVal === 'no')
      ? (_sortEditBaseline
        ? spellPlayChanges(_sortEditBaseline, _sortPlayDraft())   // même builder qu'à l'ouverture
        : spellPlayChanges(sorts[idx], newSort))
      : [];
    if (playChanges.length) {
      newSort.mjValidation = 'pending';
      newSort.mjValidated  = false;
      newSort.actif        = false;
      showNotif(prevVal === 'ok'
        ? `Sort modifié (${playChanges.join(', ')}) → repasse « À valider » et sort du Deck.`
        : 'Sort corrigé → renvoyé en validation au MJ.', 'info');
    }
    _applyMjReview(newSort, idx >= 0 ? sorts[idx] : null, prevVal, playChanges, _sortEditBaseline);

    const isNew = idx < 0;
    // Copie de travail : l'état local (c.deck_sorts) n'est modifié QU'AU SUCCÈS.
    const next = [...sorts];
    if (idx >= 0) next[idx] = newSort; else next.push(newSort);
    ensureSpellIds(next);
    if (!(await trySave(spellHostCollection(c), c.id, { deck_sorts: next }))) return false;   // échec : modal ouverte, rien perdu

    c.deck_sorts = next;
    // Sync les références pour que les filtres / re-render lisent la version fraîche
    if (charSession.getCurrentChar()?.id === c.id) charSession.set(c, charSession.getCanEditChar(), charSession.getCurrentCharTab());
    if (STATE.activeChar?.id === c.id)    STATE.activeChar    = c;
    _sortModalBaseline = null; clearModalCloseGuard();   // désarme la garde avant la fermeture
    closeModal();
    const _setDelta = getArmorSetData(c)?.modifiers?.spellPmDelta || 0;
    showNotif(`Sort enregistré — ${spellCostText(newSort, _setDelta)}${isNew && _isNpcSpellHost(c) ? ' · ajouté au Deck' : ''}`, 'success');

    // ── Sur ajout : s'assure que le nouveau sort soit visible ────────
    if (isNew) {
      // Reset les filtres qui pourraient cacher le sort fraîchement créé
      _sortsSearch = '';
      _sortsTypeFilter = '';
      _sortsRuneFilter = '';
      _sortsNoyauFilter = '';
      _sortsPmFilter = _sortsActionFilter = _sortsCategory = '';
      _sortsView = 'all';
      _sortsSelKey = _spellCompareKey(newSort, next.length - 1);   // fiche du sort créé
      // Déplie la catégorie où le sort vient d'être ajouté
      const newCatId = newSort.catId
        && (c.sort_cats || []).find(cat => cat.id === newSort.catId)
        ? newSort.catId : '__none';
      _sortsCatCollapsed = { ...(_sortsCatCollapsed || {}) };
      _sortsCatCollapsed[newCatId] = false;
    }

    // Force un re-render du tab Sorts en V3 si dispo, sinon fallback legacy
    _renderSpellsTab(c);
    return true;
  } finally {
    _sortSaving = false;
    saveBtn?.removeAttribute('disabled');
    saveBtn?.removeAttribute('aria-busy');
  }
}

/** Build d'un objet "sort" depuis le formulaire courant — réutilisable pour items. */
function _buildSortFromForm(idx, prevList = []) {
  const noyau       = document.getElementById('s-noyau')?.value||'';
  const noyauTypeId = document.getElementById('s-noyau-id')?.value||'';
  const runes = _buildRunesFromCounts();
  const costResource = _editCostResId();
  const autoPm     = _sortCostTotal(!!noyau, _runeCountsEdit, costResource);
  const types = [...(_sortTypesEdit || new Set(['utilitaire']))];
  const dureeBaseRaw = parseInt(document.getElementById('s-duree-base')?.value) || 0;
  const deplMode = _deplModeEdit || null;
  const prevVal = idx >= 0 ? _sortValidationState(prevList[idx]) : 'pending';
  const mjValidation = STATE.isAdmin
    ? (document.getElementById('s-mj-validation')?.value || 'pending')
    : prevVal;
  const mjValidated  = mjValidation === 'ok'; // rétro-compat booléen
  const pmOverride = costResource === 'none' ? null :
    (STATE.isAdmin ? _forgeOverride() : (prevList[idx]?.pmOverride ?? null));
  const afflictionState = _conditionSelectSnapshot('s-affliction-etat');
  return _sanitizeAbsorbedComboFields({
    icon:     (document.getElementById('s-icon')?.value || '').trim() || '',
    mjValidation, mjValidated,
    countInStats: _readSpellStatsChoice(idx >= 0 ? prevList[idx] : {}),
    applyArmorSetBonuses: _readArmorSetBonusesChoice(idx >= 0 ? prevList[idx] : {}),
    nom:      document.getElementById('s-nom')?.value?.trim() || '',
    pm:       autoPm,
    pmOverride,
    costResource,
    consumable: _readConsumableFromDOM(),
    mjAlwaysMax: STATE.isAdmin
      ? !!document.getElementById('s-mj-always-max')?.checked
      : (idx >= 0 ? !!prevList[idx]?.mjAlwaysMax : false),
    mjAutoHit: STATE.isAdmin
      ? !!document.getElementById('s-mj-auto-hit')?.checked
      : (idx >= 0 ? !!prevList[idx]?.mjAutoHit : false),
    noyau, noyauTypeId, runes,
    actionMode: (_runeCountsEdit?.[ACTION_RUNE] || 0) > 0
      ? (document.getElementById('s-action-mode')?.value || _actionModeEdit || 'reaction')
      : null,
    types,
    degats:   document.getElementById('s-degats')?.value||'',
    maitriseActive: _readSpellMasteryFromDOM(),
    soin:     document.getElementById('s-soin')?.value||'',
    ca:       document.getElementById('s-ca')?.value||'',
    effet:    document.getElementById('s-effet')?.value||'',
    protectionMode: document.getElementById('s-prot-mode')?.value || 'ca',
    protectionModes: [..._protModesEdit],
    typeSoin: types.includes('defensif') && !types.includes('offensif') && (document.getElementById('s-prot-mode')?.value === 'soin'),
    enchantDegats:    document.getElementById('s-enchant-degats')?.value?.trim() || '',
    enchantMode:      document.getElementById('s-enchant-mode')?.value || 'dmg',
    enchantBonus:     (() => { const v = document.getElementById('s-enchant-bonus')?.value; const n = parseInt(v); return (v != null && v !== '' && Number.isFinite(n)) ? n : null; })(),
    enchantEtatId:    document.getElementById('s-enchant-etat')?.value || null,
    enchantEtatIds:   _collectEnchantEtatIds(),
    enchantStateMoveBonus: (() => { const v = document.getElementById('s-enchant-state-move-bonus')?.value; const n = parseInt(v); return (v != null && v !== '' && Number.isFinite(n)) ? n : null; })(),
    enchantStateDmgFormula: document.getElementById('s-enchant-state-dmg-formula')?.value?.trim() || '',
    enchantSlot:      idx >= 0 ? (prevList[idx]?.enchantSlot || 'arme') : 'arme',
    enchantEffect:    document.getElementById('s-enchant-effect')?.value ?? '',
    afflictionSlot:   document.getElementById('s-affliction-slot')?.value || 'torse',
    afflictionSaveStat: document.getElementById('s-affliction-save-stat')?.value || '',
    afflictionMode:   document.getElementById('s-affliction-mode')?.value || 'dot',
    afflictionEffect: document.getElementById('s-affliction-effect')?.value ?? '',
    afflictionDotFormula: document.getElementById('s-affliction-dot-formula')?.value?.trim() || '',
    regenerationFormula: document.getElementById('s-regeneration-formula')?.value?.trim() || '',
    afflictionEtatId: afflictionState.id,
    afflictionEtatLabel: afflictionState.label,
    afflictionEtatIcon: afflictionState.icon,
    zoneW: null, zoneH: null,
    dureeBase:  dureeBaseRaw >= 2 ? dureeBaseRaw : null,
    deplacement: _forgeAmpMode() === 'deplacement' ? _deplPayload(deplMode) : null,
    ampMode: _forgeAmpMode(),
    zoneShape: ZONE_SHAPES.includes(_zoneShapeEdit) ? _zoneShapeEdit : 'rect',
    portee:     (() => {
      const raw = document.getElementById('s-portee')?.value;
      if (raw === '' || raw == null) return null;
      const n = parseInt(raw);
      return Number.isFinite(n) && n >= 0 ? n : null;
    })(),
    toucherStat: _readSpellStatOverride('s-toucher-stat'),
    degatsStat:  _readSpellStatOverride('s-degats-stat', 's-degats-stat-soin'),
    mjNotes:      document.getElementById('s-mj-notes')?.value?.trim() || '',
  });
}

/** Hook de sauvegarde aiguillée : utilisé quand on édite une action d'item.
 *  Lance _itemEditCtx.onSave avec l'item mis à jour, puis ferme. */
async function _saveItemSpell() {
  if (!_itemEditCtx) return false;
  try {
    const hasName = _requireSortName();
    const hasNoyau = _requireNoyauSelection();
    if (!hasName || !hasNoyau || !_routeReady()) return false;
    const { item, idx, onSave } = _itemEditCtx;
    const acts = Array.isArray(item.actions) ? [...item.actions] : [];
    const newSort = _buildSortFromForm(idx, acts);
    if (!newSort.id) newSort.id = idx >= 0 ? (acts[idx]?.id || `a${Date.now().toString(36)}`) : `a${Date.now().toString(36)}`;
    if (idx >= 0) acts[idx] = { ...acts[idx], ...newSort };
    else acts.push(newSort);
    item.actions = acts;
    const cb = onSave;
    _itemEditCtx = null;
    // 1) Pop la modal de sort → la modal du shop est restaurée à l'écran
    closeModal();
    // 2) Maintenant on déclenche le callback shop pour rafraîchir la section actions
    //    (l'#si-actions-host est de nouveau dans le DOM après la restauration)
    if (await cb(item) !== false) showNotif(`Action enregistrée — ${spellCostText(newSort)}`, 'success');
    return true;
  } catch (e) {
    notifySaveError(e);
    return false;
  }
}

// (le check _itemEditCtx est désormais en tête de saveSort — pas de monkey-patch)

registerActions({
  _switchRuneForge,
  _classicRefresh:        ()    => _refreshClassicSpellForm(),
  _classicTargetChanged:  ()    => _classicTargetChanged(),
  _classicStateChanged:   ()    => _classicStateChanged(),
  _sortsSearchInput:      (el)  => _sortsSetSearch(el.value),
  _refreshAutoValChips:   ()    => _refreshAutoValChips(),
  _syncSpellStatProxy:    (el)  => _syncSpellStatProxy(el),
  _changeCore:            (el)  => _changeCore(el.value),
  _forgePane:             (btn) => _setForgePane(btn.dataset.pane),
  _pinForgeVersion,
  _chooseExchange:        (btn) => _chooseExchange(btn.dataset.nom),
  _runeTime:              (btn) => _runeTime(Number(btn.dataset.step)),
  _runeStart:             (btn) => _runeStart(btn.dataset.kind),
  _runeModels:            () => { _runeHistory.library = !_runeHistory.library; _syncRunePlan(_runeCountsEdit); },
  _runeClear:             () => {
    if (_weave && runeTotal(_runeCountsEdit)) _recordRuneChange({counts:{},weave:runeWeave({})});
  },
  _runeRoute:             btn => _pickRoute(btn.dataset.kind),
  _runeTune:              btn => _tuneRoute(btn),
  _csMjValToggle:         (el)  => el.closest('.cs-mj-validation')?.classList.toggle('is-on', el.checked),
  _csSetMjVal:            (btn) => {
    const val = btn.dataset.mjval;
    const inp = document.getElementById('s-mj-validation');
    if (inp) inp.value = val;
    document.querySelectorAll('.cs-forge2 .mj .res .rs[data-mjval], .cs-mjval-btn').forEach(b => {
      const on = b.dataset.mjval === val;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed',String(on));
      b.classList.toggle('is-active', on);
    });
    updateSortPM();
  },
  addSort:                ()    => addSort(),
  trainSpellDraft:        ()    => _trainSpellDraft(),
  openSortCatEditor:      ()    => openSortCatEditor(),
  toggleSortDetail:       (btn) => toggleSortDetail(Number(btn.dataset.idx)),
  editSort:               (btn) => editSort(Number(btn.dataset.idx)),
  saveSort:               (btn) => saveSort(Number(btn.dataset.idx), btn),
  selectNoyau:            (btn) => selectNoyau(btn, btn.dataset.noyauId, btn.dataset.noyauLabel, btn.dataset.noyauColor),
  runeIncrement:          (btn) => runeIncrement(btn.dataset.nom),
  runeDecrement:          (btn) => runeDecrement(btn.dataset.nom),
  _mjAdjRuneLimit:        (btn) => _mjAdjRuneLimit(btn.dataset.delta),
  closeModalDirect:       ()    => closeModalDirect(),
  _enableSortCustom:      (btn) => _enableSortCustom(btn.dataset.field),
  _disableSortCustom:     (btn) => _disableSortCustom(btn.dataset.field),
  _sortsSetSearch:        (btn) => _sortsSetSearch(btn.dataset.val, { immediate: true }),
  _sortsSetView:          (btn) => _sortsSetView(btn.dataset.view),
  _sortsSetType:          (btn) => _sortsSetType(btn.dataset.type),
  _sortsSetRune:          (btn) => _sortsSetRune(btn.dataset.rune),
  _sortsSetNoyau:         (btn) => _sortsSetNoyau(btn.dataset.noyau),
  _sortsClearFacets:      ()    => _sortsClearFacets(),
  _sortsSetPm:            (btn) => _sortsSetPm(btn.dataset.pm),
  _sortsSelect:           (btn) => _sortsSelect(Number(btn.dataset.idx)),
  _sortsEditRow:          (btn) => _sortsEditRow(Number(btn.dataset.idx)),
  _sortsCloseSheet:       ()    => _sortsCloseSheet(),
  _sortsInlineEdit:       (el)  => _sortsInlineEdit(el),
  _sortsSheetDecide:      (btn) => _sortsSheetDecide(Number(btn.dataset.idx), btn.dataset.val),
  _sortsOpenReview:       ()    => _sortsOpenReview(),
  _sortsToggleDeck:       (btn) => _sortsToggleDeck(Number(btn.dataset.idx)),
  _sortsReplaceWith:      (btn) => _sortsReplaceWith(Number(btn.dataset.idx)),
  _sortsCancelReplace:    ()    => _sortsCancelReplace(),
  _sortsSetOrder:         (btn) => _sortsSetOrder(btn.dataset.order),
  _sortsAdjRuneLimit:     (btn) => _sortsAdjRuneLimit(btn.dataset.delta),
  _sortsSetCardCat:       (el)  => _sortsSetCardCat(Number(el.dataset.idx), el.value),
  _sortsToggleCat:        (btn) => _sortsToggleCat(btn.dataset.id),
  _sortsPrepareVisible:   ()    => _sortsPrepareVisible(),
  _sortsUnprepareVisible: ()    => _sortsUnprepareVisible(),
  _sortsValidateVisible:  ()    => _sortsValidateVisible(),
  _sortsToggleAllCats:    ()    => _sortsToggleAllCats(),
  _sortsResetFilters:     ()    => _sortsResetFilters(),
  _sortsToggleMenu:       () => _toggleLibraryPanel('filters'),
  _sortsToggleTools:      () => _toggleLibraryPanel('tools'),
  _sortsSetAction:        btn => {
    const action = btn.dataset.activation || '';
    _sortsActionFilter = _sortsActionFilter === action ? '' : action;
    _sortsRerender();
  },
  _sortsFilterCategory:   btn => {
    const id = btn.dataset.cat || '';
    _sortsCategory = _sortsCategory === id ? '' : id;
    _sortsRerender();
  },
  _forgeGo:               (btn) => _forgeGo(Number(btn.dataset.idx)),
  _forgeSaveNext:         (btn) => _forgeSaveNext(Number(btn.dataset.idx), btn),
  _sortCatDraftName: el => { if (_catDraft) _catDraft.nom = el.value; },
  _sortCatColor,
  _sortCatEdit: btn => _editSortCat(btn.dataset.cat),
  _saveSortCat,
  _delSortCat: btn => _delSortCat(Number(btn.dataset.idx)),
  _toggleSortType:        (btn) => _toggleSortType(btn.dataset.type),
  _selectDeplMode:        (btn) => _selectDeplMode(btn.dataset.val),
  _selectProtModeAt:      (btn) => _selectProtModeAt(btn.dataset.val),
  _selectDeplSwap:        (btn) => _selectDeplSwap(btn.dataset.val),
  _selectActionMode:      (btn) => _selectActionMode(btn.dataset.val),
  _selectProtMode:        (btn) => _selectProtMode(btn.dataset.val),
  _selectAmpMode:         (btn) => _selectAmpMode(btn.dataset.val),
  _selectCostRes:         (btn) => _selectCostRes(btn),
  _selectZoneShape:       (btn) => _selectZoneShape(btn.dataset.val),
  _selectEnchantMode:     (btn) => _selectEnchantMode(btn.dataset.val),
  _selectAfflictionMode:  (btn) => _selectAfflictionMode(btn.dataset.val),
  _toggleLineTune:        (btn) => { const id = btn.dataset.line; if (_sortTunedEdit.has(id)) _sortTunedEdit.delete(id); else _sortTunedEdit.add(id); _updateSortPreview(); },
  _lineTuneAuto:          (btn) => { const f = document.getElementById(btn.dataset.ovr); if (f) f.value = ''; _updateSortPreview(); },
  _toggleSortIconPicker:  ()    => _toggleSortIconPicker(),
  _applyCustomSortIcon:   ()    => _applyCustomSortIcon(),
  _pickSortIcon:          (btn) => _pickSortIcon(btn.dataset.icon),
  _pickSpellSuggestion:   (btn) => _pickSpellSuggestion(btn.dataset.cat, btn.dataset.encoded),
  _invPickImage:          ()    => _invPickImage(),
  _invClearImage:         ()    => _invClearImage(),
  _invCropSave:           ()    => _invCropSave(),
  _invCropCancel:         ()    => _invCropCancel(),
  _openInvocationConfig:  (btn) => openInvocationConfig(Number(btn.dataset.idx)),
  _invCfgAddAction:       ()    => _invCfgAddAction(),
  _invCfgEditAction:      (btn) => _invCfgEditAction(btn.dataset.aidx),
  _invCfgDeleteAction:    (btn) => _invCfgDeleteAction(btn.dataset.aidx),
  _setInvocationAssignmentMode: (btn) => _setInvocationAssignmentMode(btn),
  _refreshInvocationAssignment: (el) => _refreshInvocationAssignment(el),
  // Bibliothèque d'invocations + sélecteur
  openInvocationLibrary:  ()    => openInvocationLibrary(),
  _editLibInv:            (btn) => _editLibInv(Number(btn.dataset.idx)),
  _deleteLibInv:          (btn) => _deleteLibInv(Number(btn.dataset.idx)),
  _saveLibInv:            ()    => _saveLibInv(),
  _libInvBack:            ()    => _libInvBack(),
  _refreshLibInvPreview:  ()    => _refreshLibInvPreview(),
  _resetLibInvDefaults:   ()    => _resetLibInvDefaults(),
  _libInvAddAction:       ()    => _libInvAddAction(),
  _libInvEditAction:      (btn) => _libInvEditAction(btn.dataset.aidx),
  _libInvToggleActionPrepared: (btn) => _libInvToggleActionPrepared(btn.dataset.aidx),
  _libInvDeleteAction:    (btn) => _libInvDeleteAction(btn.dataset.aidx),
  _toggleInvSelect:       (btn) => _toggleInvSelect(btn.dataset.id),
  _setInvSelectMode:      (btn) => _setInvSelectMode(btn.dataset.mode),
});
