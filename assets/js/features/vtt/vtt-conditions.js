// ══════════════════════════════════════════════════════════════════════════════
// VTT-CONDITIONS.JS — Application des états (conditions) sur les tokens en jeu
// ══════════════════════════════════════════════════════════════════════════════
// Extrait de vtt.js (découpage, voir docs/vtt-decomposition.md).
// Gameplay des états posés sur un token : appliquer, retirer, jet de sauvegarde,
// éditer (source/DD/stat/durée). L'ÉTAT de la librairie (CONDITION_LIBRARY /
// CONDITION_BY_ID) vit dans vtt.js (lu en live-binding). L'éditeur de la librairie
// est dans vtt-conditions-config.js. Couplage runtime vers vtt.js : _consumeLuckyReroll.
// ══════════════════════════════════════════════════════════════════════════════
import { STATE } from '../../core/state.js';
import { VS } from './vtt-state.js';
import { updateDoc, serverTimestamp } from '../../config/firebase.js';
import { showNotif } from '../../shared/notifications.js';
import { _esc } from '../../shared/html.js';
import { getMod, statShort } from '../../shared/char-stats.js';
import { openModal, pushModal, closeModalDirect } from '../../shared/modal.js';
import { CONDITION_DEFAULT_LIBRARY } from '../../shared/conditions.js';
import { etatMatches } from '../../shared/creature-rules.js';
import { _tokRef } from './vtt-refs.js';
import { _live } from './vtt-effective.js';
import { _renderInspectorSoon } from './vtt-inspector.js';
import { _vttPublishOptimisticLog } from './vtt-chat.js';
import { CONDITION_LIBRARY, CONDITION_BY_ID, _loadConditionsOverrides, _consumeLuckyReroll, _conditionStatRollMode, _vttConditionsBeforeStateApplication, _vttPatchTokenOptimistically, _vttLogTargetFields } from './vtt.js';

function getVttConditionLibrary() {
  return CONDITION_LIBRARY.map(c => ({
    id: c.id, label: c.label, icon: c.icon, color: c.color,
  }));
}

function _conditionUsageBadges(condition = {}) {
  const usage = condition.spellUsage || {};
  const badges = [];
  if (usage.enchantment) badges.push('<span class="vtt-cond-guide-tag is-buff">Enchantement</span>');
  if (usage.affliction) badges.push('<span class="vtt-cond-guide-tag is-debuff">Affliction</span>');
  if (!badges.length) badges.push('<span class="vtt-cond-guide-tag">État tactique</span>');
  return badges.join('');
}

function _conditionRuleMeta(condition = {}) {
  const rows = [];
  if (condition.defaultSaveStat) {
    const stat = statShort(condition.defaultSaveStat) || condition.defaultSaveStat;
    rows.push(`<span>🎲 JS ${_esc(stat)} · DD ${Number(condition.defaultDC) || 11}</span>`);
  } else {
    rows.push('<span>∅ Aucun jet automatique</span>');
  }
  if (Number(condition.defaultDuration) > 0) {
    const duration = Number(condition.defaultDuration);
    rows.push(`<span>⏳ ${duration} tour${duration > 1 ? 's' : ''} par défaut</span>`);
  }
  return rows.join('');
}

function _conditionGlossaryRows(query = '') {
  const q = String(query || '').trim().toLocaleLowerCase('fr');
  const rows = CONDITION_LIBRARY.filter(condition => !q || [condition.label, condition.desc, condition.id]
    .some(value => String(value || '').toLocaleLowerCase('fr').includes(q)));
  if (!rows.length) {
    return `<div class="vtt-cond-guide-empty"><span>🔎</span><b>Aucun état trouvé</b><small>Essaie un autre nom ou un mot présent dans son effet.</small></div>`;
  }
  return rows.map(condition => `
    <article class="vtt-cond-guide-card" id="vtt-cond-guide-${_esc(condition.id)}" style="--cond-c:${_esc(condition.color || '#7f8da3')}">
      <div class="vtt-cond-guide-icon" aria-hidden="true">${_esc(condition.icon || '✨')}</div>
      <div class="vtt-cond-guide-copy">
        <div class="vtt-cond-guide-head">
          <h3>${_esc(condition.label || condition.id)}</h3>
          <div class="vtt-cond-guide-tags">${_conditionUsageBadges(condition)}</div>
        </div>
        <p>${_esc(condition.desc || 'Aucune description renseignée par le MJ.')}</p>
        <div class="vtt-cond-guide-meta">${_conditionRuleMeta(condition)}</div>
      </div>
    </article>`).join('');
}

/** Glossaire joueur : réutilise la bibliothèque déjà chargée par la table. */
export async function _vttConditionGlossary(focusId = '') {
  await _vttEnsureConditionsLoaded();
  openModal('📖 Glossaire des états', `
    <div class="vtt-cond-guide">
      <div class="vtt-cond-guide-intro">
        <div><b>Comprendre un état en un coup d'œil</b><span>Effet en jeu, jet éventuel et durée définie par l'aventure.</span></div>
        <label class="vtt-cond-guide-search"><span>🔎</span><input id="vtt-cond-guide-search" type="search" autocomplete="off" placeholder="Rechercher un état ou un effet…"></label>
      </div>
      <div class="vtt-cond-guide-list" id="vtt-cond-guide-list">${_conditionGlossaryRows()}</div>
    </div>`, {
    subtitle: 'Les règles réellement utilisées dans cette aventure',
    accent: '#818cf8',
  });
  const input = document.getElementById('vtt-cond-guide-search');
  const list = document.getElementById('vtt-cond-guide-list');
  input?.addEventListener('input', () => {
    if (list) list.innerHTML = _conditionGlossaryRows(input.value);
  });
  requestAnimationFrame(() => {
    if (!focusId) return input?.focus();
    const card = document.getElementById(`vtt-cond-guide-${focusId}`);
    card?.classList.add('is-focused');
    card?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
}

export async function _vttEnsureConditionsLoaded() {
  if (CONDITION_LIBRARY.length <= CONDITION_DEFAULT_LIBRARY.length) {
    await _loadConditionsOverrides().catch(() => {});
  }
  return getVttConditionLibrary();
}

export function _vttConditionAdd(tokenId) {
  if (!STATE.isAdmin) return;
  openModal('⚡ Appliquer un état', `
    <div class="vtt-cond-picker">
      ${CONDITION_LIBRARY.map(c => `
        <button class="vtt-cond-pick" style="--cond-c:${c.color}"
          data-vtt-fn="_vttConditionApply" data-vtt-args="${tokenId}|${c.id}">
          <span class="vtt-cond-pick-ic">${c.icon}</span>
          <div class="vtt-cond-pick-body">
            <div class="vtt-cond-pick-nom">${c.label}</div>
            <div class="vtt-cond-pick-desc">${c.desc}</div>
          </div>
        </button>
      `).join('')}
    </div>
    <div style="font-size:.7rem;color:var(--text-dim);font-style:italic;margin-top:.5rem">
      Durée par défaut : 2 tours en combat (1 coup pour les états « on hit »). Modifiable via ✏️ dans l'inspector.
    </div>
  `);
}

// Faiblesse : l'état porte un élément (dégâts ×2 de cet élément), à choisir.
const _WEAK_ID = 'faiblesse';
// Provoqué : l'état porte le token qui détient l'aggro (lanceur ou allié désigné).
const _TAUNT_ID = 'taunted';
const _elementLabel = id => (VS.damageTypes || []).find(d => d.id === id)?.label || id || 'élément';
const _tokName = id => { const d = VS.tokens[id]?.data; return d ? (_live(d).displayName ?? d.name) : '?'; };
const _condLabel = (lib, element, aggroName = '') => element ? `${lib.label} ${_elementLabel(element)}`
  : aggroName ? `${lib.label} → ${aggroName}` : lib.label;

/**
 * Choix du porteur d'aggro d'un Provoqué. Résout l'id du token choisi ; sur
 * annulation : le lanceur (`srcId`) s'il y en a un, sinon null.
 * `excludeIds` : les cibles provoquées (elles ne peuvent pas porter l'aggro).
 */
export function _vttPickAggroHolder(srcId = null, excludeIds = []) {
  const src = srcId ? VS.tokens[srcId]?.data : null;
  const pageId = src?.pageId || VS.activePage?.id;
  const excluded = new Set(excludeIds);
  const rank = d => d.id === srcId ? 0 : (d.type === 'player' || d.characterId) ? 1 : d.type === 'enemy' ? 3 : 2;
  const candidates = Object.values(VS.tokens).map(e => e?.data)
    .filter(d => d && d.pageId === pageId && !excluded.has(d.id) && (d.visible !== false || STATE.isAdmin))
    .sort((a, b) => rank(a) - rank(b) || String(_tokName(a.id)).localeCompare(String(_tokName(b.id)), 'fr'));
  if (!candidates.length) return Promise.resolve(srcId);
  return new Promise(resolve => {
    let settled = false;
    const done = (id, close = true) => {
      if (settled) return;
      settled = true;
      if (close) closeModalDirect();
      resolve(id);
    };
    pushModal('😡 Provoqué : qui porte l\'aggro ?', `
      <div class="vtt-cond-picker">
        ${candidates.map(d => `
          <button class="vtt-cond-pick" style="--cond-c:${d.id === srcId ? '#e8b84b' : '#ef4444'}" data-aggro-id="${_esc(d.id)}">
            <span class="vtt-cond-pick-ic">${d.id === srcId ? '🪄' : d.type === 'enemy' ? '👹' : '🛡️'}</span>
            <div class="vtt-cond-pick-body">
              <div class="vtt-cond-pick-nom">${_esc(_tokName(d.id))}</div>
              <div class="vtt-cond-pick-desc">${d.id === srcId ? 'Le lanceur (par défaut)' : 'Les cibles provoquées devront l\'attaquer'}</div>
            </div>
          </button>`).join('')}
      </div>`, null, { onDismiss: () => done(srcId, false) });
    document.querySelectorAll('[data-aggro-id]').forEach(btn =>
      btn.addEventListener('click', () => done(btn.dataset.aggroId), { once: true }));
  });
}

function _vttWeaknessElementPicker(tokenId) {
  const lib = CONDITION_BY_ID[_WEAK_ID];
  const types = VS.damageTypes || [];
  openModal(`${lib?.icon || '💢'} Faiblesse : choisir l'élément`, types.length ? `
    <div class="vtt-cond-picker">
      ${types.map(d => `
        <button class="vtt-cond-pick" style="--cond-c:${_esc(d.color || '#f59e0b')}"
          data-vtt-fn="_vttConditionApply" data-vtt-args="${tokenId}|${_WEAK_ID}|${_esc(d.id)}">
          <span class="vtt-cond-pick-ic">${d.icon || '💢'}</span>
          <div class="vtt-cond-pick-body">
            <div class="vtt-cond-pick-nom">Faiblesse ${_esc(d.label || d.id)}</div>
            <div class="vtt-cond-pick-desc">Dégâts ×2 de cet élément</div>
          </div>
        </button>
      `).join('')}
    </div>` : '<div style="color:var(--text-dim)">Aucun type de dégâts configuré.</div>');
}

/** Applique l'état avec les défauts de la librairie (DC + stat préremplis),
 *  puis ouvre la modal d'édition pour ajuster source/durée si besoin.
 *  `element` : requis pour la Faiblesse (sinon on demande l'élément d'abord). */
export async function _vttConditionApply(tokenId, condId, element = '') {
  const lib = CONDITION_BY_ID[condId]; if (!lib) return;
  const t = VS.tokens[tokenId]?.data; if (!t) return;
  const isWeak = condId === _WEAK_ID;
  if (isWeak && !element) { _vttWeaknessElementPicker(tokenId); return; }
  element = isWeak ? String(element) : '';
  // Provoqué : choisir le porteur d'aggro ; une nouvelle provocation remplace l'ancienne.
  const isTaunt = condId === _TAUNT_ID;
  let aggroTokenId = null;
  if (isTaunt) {
    aggroTokenId = await _vttPickAggroHolder(null, [tokenId]);
    if (!aggroTokenId) return;
  }
  const aggroName = aggroTokenId ? _tokName(aggroTokenId) : '';
  const label = _condLabel(lib, element, aggroName);
  // Immunité (perso : fiche → Capacités ; créature : Défenses → États) : la cible
  // ne subit pas l'état du tout.
  if (etatResistanceEntry(t, condId, lib)?.k === 'imm') {
    showNotif(`🛡 Cible immunisée à ${lib.icon} ${lib.label} — état non appliqué`, 'info');
    closeModalDirect();
    return;
  }
  // Évite les doublons (même état déjà appliqué ; Faiblesse : même élément)
  const existing = !isTaunt && (t.conditions || []).some(c => c.id === condId && (!isWeak || c.element === element));
  if (existing) {
    showNotif(`${lib.icon} ${label} déjà appliqué`, 'info');
    closeModalDirect();
    return;
  }
  // Durée par défaut : valeur définie sur l'état (defaultDuration), sinon
  // 2 tours par convention. Ignorée pour les états qui se consomment au 1er coup.
  const round = VS.session?.combat?.round ?? 0;
  const isConsumed = !!lib.effects?.consumedByAttackAgainst;
  const dur = Number.isFinite(lib.defaultDuration) && lib.defaultDuration > 0
    ? lib.defaultDuration
    : 2;
  // Hors combat (round=0) : on stocke pendingDuration pour différer le calcul
  // à l'ouverture du combat. Sinon l'état durerait à l'infini.
  const expiresAtRound = (round > 0 && !isConsumed && dur > 0) ? round + dur - 1 : null;
  const pendingDuration = (round === 0 && !isConsumed && dur > 0) ? dur : null;
  const cond = {
    id: condId,
    appliedAt: Date.now(),
    appliedBy: STATE.user?.uid || null,
    source: '',
    saveDC: lib.defaultSaveStat ? (lib.defaultDC || 11) : null,
    saveStat: lib.defaultSaveStat || null,
    expiresAtRound,
    ...(pendingDuration != null ? { pendingDuration } : {}),
    ...(isWeak ? { element } : {}),
    ...(isTaunt ? { aggroTokenId, aggroName } : {}),
    ...(lib.effects?.dmgDealtMalus ? { dmgDealtMalusFormula: String(lib.effects.dmgDealtMalus) } : {}),
  };
  const baseConds = (await _vttConditionsBeforeStateApplication({ ...t, id: tokenId }, lib))
    .filter(c => !(isTaunt && c.id === _TAUNT_ID));
  const newConds = [...baseConds, cond];
  const previous = t.conditions || [];
  _vttPatchTokenOptimistically(tokenId, { conditions: newConds });
  closeModalDirect();
  try {
    await updateDoc(_tokRef(tokenId), { conditions: newConds });
  } catch (error) {
    _vttPatchTokenOptimistically(tokenId, { conditions: previous });
    showNotif(`Impossible d'appliquer ${label} : ${error?.message || error}`, 'error');
    return;
  }
  const durLbl = isConsumed ? ' (1 coup)'
    : (expiresAtRound != null || pendingDuration != null) ? ` (${dur} tour${dur>1?'s':''})` : '';
  showNotif(`${lib.icon} ${label} appliqué${durLbl}`, 'success');
  _renderInspectorSoon?.();
}

/** Retire un état du token (par index dans le tableau). */
export async function _vttConditionRemove(tokenId, idx) {
  if (!STATE.isAdmin) return;
  const t = VS.tokens[tokenId]?.data; if (!t) return;
  const conds = [...(t.conditions || [])];
  const removed = conds[idx]; if (!removed) return;
  conds.splice(idx, 1);
  const previous = t.conditions || [];
  _vttPatchTokenOptimistically(tokenId, { conditions: conds });
  await updateDoc(_tokRef(tokenId), { conditions: conds }).catch(error => {
    _vttPatchTokenOptimistically(tokenId, { conditions: previous });
    console.error('[VTT] État non retiré :', error);
  });
  const lib = CONDITION_BY_ID[removed.id];
  if (lib) showNotif(`${lib.icon} ${_condLabel(lib, removed.element, removed.aggroName)} retiré`, 'info');
}

// Une résistance d'état de la fiche correspond-elle à cet état posé ?
// Match par id OU par libellé (robuste aux librairies d'états différentes). Cœur
// d'appariement partagé dans `creature-rules.js` (etatMatches) + l'alias par id
// de la librairie d'états (CONDITION_BY_ID[r.t]).
function _etatResMatch(r, condId, lib) {
  if (!r || r.cat !== 'etat') return false;
  return etatMatches(r, condId, [lib?.label, CONDITION_BY_ID[r.t]?.label]);
}

// Doc perso frais pour lire les résistances (VS.characters → repli STATE.characters).
function _resChar(t) {
  if (!t?.characterId) return null;
  return VS.characters?.[t.characterId]
    || (Array.isArray(STATE.characters) ? STATE.characters.find(x => x.id === t.characterId) : null);
}

// Entrée de résistance d'ÉTAT applicable à un token, toutes natures confondues :
// personnage (`resistances` cat 'etat') PUIS créature (`VS.bestiary[beastId].resistEtats`,
// forme {t, k, label} sans `cat`). Renvoie l'entrée {k:'imm'|'res'|'vul', …} ou null.
// Factorise les 3 sites de résistance d'état (ici, vtt-spell-effects, vtt.js).
export function etatResistanceEntry(token, condId, lib) {
  const alias = r => [lib?.label, CONDITION_BY_ID[r.t]?.label];
  const ch = _resChar(token);
  if (Array.isArray(ch?.resistances)) {
    const e = ch.resistances.find(r => r.cat === 'etat' && etatMatches(r, condId, alias(r)));
    if (e) return e;
  }
  const beast = token?.beastId ? VS.bestiary?.[token.beastId] : null;
  if (Array.isArray(beast?.resistEtats)) {
    const e = beast.resistEtats.find(r => etatMatches(r, condId, alias(r)));
    if (e) return e;
  }
  return null;
}

// Combine deux modes de lancer (avantage/désavantage) — opposés = annulés.
function _combineSaveMode(a, b) {
  const na = a && a !== 'normal' ? a : '';
  const nb = b && b !== 'normal' ? b : '';
  if (!na) return nb || 'normal';
  if (!nb) return na;
  if (na === nb) return na;
  return 'normal';
}

/** Lance un jet de sauvegarde pour tenter de finir l'état. */
export async function _vttConditionSave(tokenId, idx, button = null) {
  const t = VS.tokens[tokenId]?.data; if (!t) return;
  const cond = (t.conditions || [])[idx]; if (!cond) return;
  const lib = CONDITION_BY_ID[cond.id];
  const statKey = cond.saveStat || 'constitution';
  const DD = cond.saveDC || 11;
  const mod = c => getMod(c, statKey);
  // Récupère le perso ou NPC source des stats
  const ch = t.characterId ? VS.characters[t.characterId] : null;
  const np = t.npcId ? VS.npcs[t.npcId] : null;
  const statSrc = ch || np || { stats: {} };
  const modVal = ch || np ? mod(statSrc) : 0;
  const conditionMode = _conditionStatRollMode(t, statKey, 'save');
  // Maîtrise d'état (perso : fiche → Capacités ; créature : Défenses → États) :
  // immunité = réussite garantie (aucun jet) · résistance = avantage · vulnérabilité = désavantage.
  const _etatRes = etatResistanceEntry(t, cond.id, lib);
  if (_etatRes?.k === 'imm') {
    const statLbl0 = statShort(statKey) || statKey;
    showNotif(`🛡 Immunisé contre « ${lib?.label || cond.id} » — réussite automatique, état retiré`, 'success');
    _vttPublishOptimisticLog({
      type: 'save', authorId: STATE.user?.uid || null,
      authorName: STATE.profile?.pseudo || STATE.profile?.prenom || '?',
      tokenName: _live(t).displayName || t.name,
      characterImage: _live(t).displayImage || null,
      ..._vttLogTargetFields(t),
      conditionId: cond.id, conditionLabel: lib?.label || cond.id,
      statLabel: statLbl0, immune: true, passed: true, dd: DD,
      createdAt: serverTimestamp(),
    });
    const condsI = [...(t.conditions || [])]; condsI.splice(idx, 1);
    const prevI = t.conditions || [];
    _vttPatchTokenOptimistically(tokenId, { conditions: condsI });
    updateDoc(_tokRef(tokenId), { conditions: condsI }).catch(error => {
      _vttPatchTokenOptimistically(tokenId, { conditions: prevI });
      console.error('[VTT] État non retiré (immunité) :', error);
    });
    if (button) {
      button.textContent = 'Réussi';
      button.classList.add('success');
    }
    return;
  }
  const _etatMode = _etatRes?.k === 'res' ? 'advantage' : _etatRes?.k === 'vul' ? 'disadvantage' : '';
  const effMode = _combineSaveMode(conditionMode, _etatMode);
  const firstD20 = Math.floor(Math.random()*20)+1;
  const secondD20 = effMode === 'advantage' || effMode === 'disadvantage'
    ? Math.floor(Math.random()*20)+1 : null;
  const initialD20 = effMode === 'advantage' ? Math.max(firstD20, secondD20)
    : effMode === 'disadvantage' ? Math.min(firstD20, secondD20)
    : firstD20;
  const conditionRolls = secondD20 == null ? [firstD20] : [firstD20, secondD20];
  let d20 = initialD20;
  let total = d20 + modVal;
  const luck = await _consumeLuckyReroll(tokenId, t, d20, d20 === 1 || total < DD);
  if (luck) {
    d20 = luck.d20;
    total = d20 + modVal;
  }
  const passed = d20 !== 1 && (d20 === 20 || total >= DD);
  if (button) {
    button.textContent = passed ? 'Réussi' : 'Échec';
    button.classList.toggle('success', passed);
    button.classList.toggle('failure', !passed);
  }
  const statLbl = statShort(statKey) || statKey;
  const luckTxt = luck ? ` 🍀 relance ${luck.reroll}→${d20}` : '';
  const modeTxt = effMode === 'advantage' ? ' · avantage'
    : effMode === 'disadvantage' ? ' · désavantage' : '';
  showNotif(`🎲 JS ${statLbl}${modeTxt} : d20[${d20}]${modVal>=0?'+':''}${modVal} = ${total} vs DD ${DD}${luckTxt} → ${passed?'✅ Réussi — état retiré':'❌ Échec'}`, passed?'success':'error');
  // Log
  const logWrite = _vttPublishOptimisticLog({
    type: 'save', authorId: STATE.user?.uid||null,
    authorName: STATE.profile?.pseudo||STATE.profile?.prenom||'?',
    tokenName: _live(t).displayName || t.name,
    characterImage: _live(t).displayImage || null,
    ..._vttLogTargetFields(t),
    conditionId: cond.id, conditionLabel: lib?.label || cond.id,
    statLabel: statLbl, mod: modVal, d20,
    d20rolls: luck ? [...conditionRolls, luck.reroll] : (conditionRolls.length > 1 ? conditionRolls : null),
    rollMode: effMode || 'normal', total, dd: DD, passed,
    createdAt: serverTimestamp(),
  });
  let conditionWrite = Promise.resolve();
  if (passed) {
    const conds = [...(t.conditions || [])]; conds.splice(idx, 1);
    const previous = t.conditions || [];
    _vttPatchTokenOptimistically(tokenId, { conditions: conds });
    conditionWrite = updateDoc(_tokRef(tokenId), { conditions: conds }).catch(error => {
      _vttPatchTokenOptimistically(tokenId, { conditions: previous });
      console.error('[VTT] État non retiré après sauvegarde :', error);
    });
  }
  await Promise.all([logWrite, conditionWrite]);
}

/** Modal d'édition d'un état (source / DD / stat / durée). */
export function _vttConditionEdit(tokenId, idx) {
  if (!STATE.isAdmin) return;
  const t = VS.tokens[tokenId]?.data; if (!t) return;
  const cond = (t.conditions || [])[idx]; if (!cond) return;
  const lib = CONDITION_BY_ID[cond.id] || { label: cond.id, icon: '❓' };
  const round = VS.session?.combat?.round ?? 0;
  const turnsLeft = cond.expiresAtRound != null && round > 0
    ? (cond.expiresAtRound - round + 1)
    : (cond.expiresAtRound != null ? 0 : '');
  const elementField = cond.id === _WEAK_ID ? `
      <div class="form-group">
        <label>Élément (dégâts ×2)</label>
        <select class="input-field" id="ce-element">
          ${cond.element ? '' : '<option value="" selected>— À choisir —</option>'}
          ${(VS.damageTypes || []).map(d => `<option value="${_esc(d.id)}" ${d.id === cond.element ? 'selected' : ''}>${d.icon || ''} ${_esc(d.label || d.id)}</option>`).join('')}
        </select>
      </div>` : '';
  openModal(`✏️ ${lib.icon} ${lib.label}`, `
    <div class="vtt-cond-edit">${elementField}
      <div class="form-group">
        <label>Source / Origine</label>
        <input class="input-field" id="ce-source" value="${_esc(cond.source||'')}" placeholder="Ex: Lacération de l'orc, gaz toxique…">
      </div>
      <div class="form-group" style="display:grid;grid-template-columns:1fr 1fr;gap:.5rem">
        <div>
          <label>DD du jet de sauvegarde</label>
          <input type="number" class="input-field" id="ce-dd" value="${cond.saveDC||''}" placeholder="ex: 11">
        </div>
        <div>
          <label>Stat du jet</label>
          <select class="input-field" id="ce-stat">
            <option value="">— Aucun JS —</option>
            <option value="force"        ${cond.saveStat==='force'?'selected':''}>Force</option>
            <option value="dexterite"    ${cond.saveStat==='dexterite'?'selected':''}>Dextérité</option>
            <option value="constitution" ${cond.saveStat==='constitution'?'selected':''}>Constitution</option>
            <option value="intelligence" ${cond.saveStat==='intelligence'?'selected':''}>Intelligence</option>
            <option value="sagesse"      ${cond.saveStat==='sagesse'?'selected':''}>Sagesse</option>
            <option value="charisme"     ${cond.saveStat==='charisme'?'selected':''}>Charisme</option>
          </select>
        </div>
      </div>
      <div class="form-group">
        <label>Durée (tours restants) <span style="font-size:.7rem;color:var(--text-dim)">— vide = jusqu'à dissipation manuelle</span></label>
        <input type="number" class="input-field" id="ce-turns" value="${turnsLeft}" min="0" max="100" placeholder="∞">
      </div>
      <button class="btn btn-gold" style="width:100%;margin-top:.5rem"
        data-vtt-fn="_vttConditionEditSave" data-vtt-args="${tokenId}|${idx}">💾 Enregistrer</button>
    </div>
  `);
}

export async function _vttConditionEditSave(tokenId, idx) {
  const t = VS.tokens[tokenId]?.data; if (!t) return;
  const cond = (t.conditions || [])[idx]; if (!cond) return;
  const source = document.getElementById('ce-source')?.value?.trim() || '';
  const saveDC = parseInt(document.getElementById('ce-dd')?.value) || null;
  const saveStat = document.getElementById('ce-stat')?.value || null;
  const turns = parseInt(document.getElementById('ce-turns')?.value) || 0;
  const round = VS.session?.combat?.round ?? 0;
  const expiresAtRound = turns > 0 && round > 0 ? round + turns - 1 : null;
  const conds = [...(t.conditions || [])];
  conds[idx] = { ...cond, source, saveDC, saveStat: saveDC ? saveStat : null, expiresAtRound };
  const element = document.getElementById('ce-element')?.value;
  if (cond.id === _WEAK_ID && element) conds[idx].element = element;
  const previous = t.conditions || [];
  _vttPatchTokenOptimistically(tokenId, { conditions: conds });
  closeModalDirect();
  await updateDoc(_tokRef(tokenId), { conditions: conds }).catch(error => {
    _vttPatchTokenOptimistically(tokenId, { conditions: previous });
    console.error('[VTT] État non mis à jour :', error);
  });
  showNotif('État mis à jour', 'success');
}
