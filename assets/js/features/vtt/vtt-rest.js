// ══════════════════════════════════════════════════════════════════════════════
// VTT-REST.JS — Court repos du groupe (Table de Jeu Virtuelle)
// ══════════════════════════════════════════════════════════════════════════════
// Extrait de vtt.js (Phase 1 du découpage, voir docs/vtt-decomposition.md).
// Pas d'état local : tout vit dans VS.session.shortRest (Firestore).
// Vote du groupe → régénère ½ PV / ½ PM aux persos placés. MJ force/règle/reset.
// ══════════════════════════════════════════════════════════════════════════════

import { setDoc, updateDoc } from '../../config/firebase.js';
import { STATE } from '../../core/state.js';
import { PRESENCE_TTL_MS } from '../../shared/presence-ttl.js';
import { VS } from './vtt-state.js';
import { _hasPlayerReserve, _requestPlayerReserve } from './vtt.js';
import { _esc, plural } from '../../shared/html.js';
import { calcPVMax, calcPMMax } from '../../shared/char-stats.js';
import { showNotif } from '../../shared/notifications.js';
import { characterPortraitSrc } from '../../shared/portraits.js';
import { _sesRef } from './vtt-refs.js';
import { batchUpdateInCol } from '../../data/firestore.js';
import {
  openVttSessionDockPanel, registerVttSessionDockPanel, syncVttSessionDock, vttSessionDockIcon,
} from './vtt-session-dock.js';

// ══════════════════════════════════════════════════════════════════════════
// COURT REPOS — Vote du groupe, régénère ½ PV / ½ PM (arrondi sup.)
// ──────────────────────────────────────────────────────────────────────────
// Stockage session.shortRest = { max, count, vote: { votes: {uid:true} } | null }
// Vote complet (tous les owners de player tokens placés ont voté) → MJ applique.
// MJ peut forcer / annuler / régler max / reset compteur.
// ══════════════════════════════════════════════════════════════════════════
// Présent = joueur RÉELLEMENT connecté au VTT (VS.presence / pings, fenêtre PRESENCE_TTL_MS,
// même critère que la liste de présence et vtt-tray) ET dont un token est posé sur
// la map active. Sans ça, des joueurs déconnectés — ou des tokens oubliés sur
// d'autres pages — restaient comptés dans le quorum et bloquaient le vote à
// l'unanimité indéfiniment.
// Page active GLOBALE (VS.session.activePageId) plutôt que VS.activePage (locale,
// car un joueur peut être épinglé ailleurs via playerPages) → quorum identique sur
// tous les clients. Tout est déjà en mémoire : zéro lecture/écriture Firestore.
const _SR_TTL = PRESENCE_TTL_MS;
let _shortRestFlash = null;
let _shortRestFlashTimer = null;
function _srOnline(uid) {
  const p = uid && VS.presence?.[uid];
  return !!(p && Date.now() - (p.lastSeen || 0) < _SR_TTL);
}
function _srActivePage() {
  return VS.session?.activePageId || VS.activePage?.id || null;
}
function _shortRestPresentUids() {
  return [...new Set(_shortRestPresentEntries().map(entry => entry.ownerId))];
}
function _shortRestPresentEntries() {
  const ap = _srActivePage(); if (!ap) return [];
  const seen = new Set(), entries = [];
  for (const e of Object.values(VS.tokens)) {
    const t = e?.data;
    if (t?.type !== 'player' || t.pageId !== ap || !t.characterId || !_srOnline(t.ownerId) || seen.has(t.characterId)) continue;
    const character = VS.characters[t.characterId];
    if (!character) continue;
    seen.add(t.characterId);
    entries.push({ character, token: t, ownerId: t.ownerId || character.uid || null });
  }
  return entries;
}
function _shortRestPresentChars() {
  return _shortRestPresentEntries().map(entry => entry.character);
}
function _shortRestPresentNames() {
  // ownerId → nom à afficher (perso le plus récemment vu sur la map active)
  const ap = _srActivePage(); if (!ap) return {};
  const out = {};
  for (const e of Object.values(VS.tokens)) {
    const t = e?.data;
    if (t?.type === 'player' && t.pageId === ap && t.ownerId && _srOnline(t.ownerId) && !out[t.ownerId]) {
      const c = t.characterId ? VS.characters[t.characterId] : null;
      out[t.ownerId] = c?.nom || t.name || t.ownerId.slice(0, 6);
    }
  }
  return out;
}

async function _vttShortRestVote() {
  const uid = STATE.user?.uid; if (!uid) return;
  if (!_shortRestPresentUids().includes(uid)) return;
  const sr  = VS.session?.shortRest || { max: 0, count: 0, vote: null };
  if ((sr.count || 0) >= (sr.max ?? 0)) {
    showNotif('Plus de court repos disponible', 'error'); return;
  }
  await setDoc(_sesRef(), { shortRest:{ vote:{ votes:{ [uid]:true } } } }, { merge:true })
    .catch(() => showNotif('Erreur vote', 'error'));
}

async function _vttShortRestUnvote() {
  const uid = STATE.user?.uid; if (!uid) return;
  const sr  = VS.session?.shortRest; if (!sr?.vote) return;
  const votes = { ...sr.vote.votes };
  delete votes[uid];
  // ⚠️ setDoc(..., {merge:true}) FUSIONNE les maps → il ne supprimerait jamais la
  // clé retirée (le vote resterait collé). updateDoc avec un field-path REMPLACE
  // la valeur à ce chemin → le retrait fonctionne réellement.
  const patch = Object.keys(votes).length
    ? { 'shortRest.vote': { votes } }
    : { 'shortRest.vote': null };
  await updateDoc(_sesRef(), patch).catch(() => showNotif('Impossible de retirer le vote.', 'error'));
}

async function _vttShortRestCancel() {
  if (!STATE.isAdmin) return;
  if (!VS.session?.shortRest?.vote) return;
  await setDoc(_sesRef(), { shortRest:{ vote:null } }, { merge:true });
}

async function _vttShortRestForce() {
  if (!STATE.isAdmin) return;
  const page = _srActivePage();
  const pending = _requestPlayerReserve();
  if (pending && !await pending) return;
  if (!_hasPlayerReserve() || page !== _srActivePage()) return;
  await _applyShortRest({ forced: true });
}

async function _vttShortRestSetMax(val) {
  if (!STATE.isAdmin) return;
  const max = Math.max(0, Math.min(20, parseInt(val) || 0));
  await setDoc(_sesRef(), { shortRest:{ max } }, { merge:true });
}

async function _vttShortRestResetCount() {
  if (!STATE.isAdmin) return;
  await setDoc(_sesRef(), { shortRest:{ count:0, vote:null } }, { merge:true });
}

// Verrou : _checkShortRestAutoApply est appelé par plusieurs listeners (session,
// tokens, présence). Sans lui, deux appels proches pendant les écritures pouvaient
// appliquer le repos deux fois (PV/PM ×2 et écritures en double).
let _shortRestApplying = false;
async function _applyShortRest(options = {}) {
  if (_shortRestApplying) return;
  _shortRestApplying = true;
  try { await _applyShortRestOnce(options); }
  catch (err) {
    console.warn('[vtt] court repos', err);
    showNotif('Le repos n’a pas pu être enregistré. Aucun repos décompté.', 'error');
  } finally { _shortRestApplying = false; }
}

async function _applyShortRestOnce({ forced = false } = {}) {
  const sr = VS.session?.shortRest || { max: 0, count: 0, vote: null };
  if ((sr.count || 0) >= (sr.max ?? 0)) {
    showNotif('Plus de court repos disponible', 'error'); return;
  }
  const chars = _shortRestPresentChars();
  if (!chars.length) {
    showNotif('Aucun personnage présent ne peut bénéficier du repos.', 'info');
    return;
  }
  const before = {};
  let totalHp = 0, totalPm = 0;
  const changes = [];
  for (const c of chars) {
    const hp = Math.max(0, Number(c.hp) || 0);
    const pm = Math.max(0, Number(c.pmActuel ?? c.pm) || 0);
    before[c.id] = { hp, pm };
    const after = _restAfter(c);
    totalHp += after.hp - hp;
    totalPm += after.pm - pm;
    const data = {};
    if (after.hp !== hp) data.hp = after.hp;
    if (after.pm !== pm) data.pm = data.pmActuel = after.pm;
    if (Object.keys(data).length) changes.push({col:'characters',id:c.id,data});
  }
  // Aucun décompte en cas d'échec sur une des fiches du groupe.
  const newCount = (sr.count || 0) + 1;
  changes.push({ col:'vtt', id:'session', data:{ 'shortRest.count':newCount, 'shortRest.vote':null } });
  await batchUpdateInCol(changes);
  _shortRestFlash = { forced, count: chars.length, hp: totalHp, pm: totalPm, before };
  clearTimeout(_shortRestFlashTimer);
  _shortRestFlashTimer = setTimeout(() => { _shortRestFlash = null; _renderShortRest(); }, 6000);
  _renderShortRest();
  const tag = forced ? ' (forcé par le MJ)' : '';
  showNotif(`💤 Court repos pris${tag} — ${chars.length} perso(s) régénéré(s) · ${newCount}/${sr.max ?? 0}`, 'success');
}

// Auto-apply : seul le MJ déclenche pour éviter les races.
function _checkShortRestAutoApply() {
  if (!STATE.isAdmin || !_hasPlayerReserve()) return;
  const sr = VS.session?.shortRest;
  if (!sr?.vote) return;
  if ((sr.count || 0) >= (sr.max ?? 0)) return;
  const present = _shortRestPresentUids();
  if (!present.length) return;
  const voted = Object.keys(sr.vote.votes || {});
  if (!present.every(u => voted.includes(u))) return;
  _applyShortRest({ forced: false });
}

function _restAfter(character) {
  const maxHp = calcPVMax(character), maxPm = calcPMMax(character);
  const hp = Math.max(0, Number(character.hp) || 0);
  const pm = Math.max(0, Number(character.pmActuel ?? character.pm) || 0);
  return {
    hp: Math.max(hp, Math.min(maxHp, hp + Math.ceil(maxHp / 2))), hpMax: maxHp,
    pm: Math.max(pm, Math.min(maxPm, pm + Math.ceil(maxPm / 2))), pmMax: maxPm,
  };
}

function _restMeter(label, cls, cur, max, next, fromCur = null, showGain = true) {
  const safeMax = Math.max(1, max || 0);
  const pct = value => `${Math.max(0, Math.min(100, (value / safeMax) * 100)).toFixed(1)}%`;
  const gain = showGain ? Math.max(0, next - cur) : 0;
  const initial = fromCur ?? cur;
  const target = fromCur != null && fromCur !== cur ? ` data-rest-width="${pct(cur)}"` : '';
  return `<div class="vtt-rest-meter ${cls}${cls === 'pv' && cur / safeMax < .34 ? ' low' : ''}">
    <span>${label}</span><div class="vtt-rest-track"><i class="cur" style="width:${pct(initial)}"${target}></i>${gain ? `<i class="gain" style="left:${pct(cur)};width:${pct(gain)}"></i>` : ''}</div>
    <span class="vtt-rest-meter-value">${gain ? `<b>${cur}</b> → <ins>${next}</ins>` : `<b>${cur}</b>`}<span>/${max}</span></span>
  </div>`;
}

function _restPortrait(character, token) {
  const image = characterPortraitSrc(character) || token?.imageUrl || '';
  const initial = _esc((character?.nom || token?.name || '?').slice(0, 1).toUpperCase());
  const color = _esc(character?.couleur || character?.color || token?.color || '#4f8cff');
  return `<span class="vtt-rest-avatar" style="--rest-color:${color}">${image ? `<img src="${_esc(image)}" alt="">` : initial}</span>`;
}

function _restClass(character) {
  const value = character?.classe || character?.className || character?.class || character?.role || '';
  return typeof value === 'string' ? value : '';
}

function _shortRestAbsentNames(presentIds) {
  const ap = _srActivePage();
  const seen = new Set(), names = [];
  for (const e of Object.values(VS.tokens)) {
    const t = e?.data;
    if (t?.type !== 'player' || t.pageId !== ap || !t.characterId || presentIds.has(t.characterId) || seen.has(t.characterId)) continue;
    const c = VS.characters[t.characterId];
    if (!c) continue;
    seen.add(t.characterId);
    names.push(c.nom || t.name || 'Personnage');
  }
  return names;
}

function _renderShortRest() {
  const trigger = document.getElementById('vtt-rest-trigger');
  const panel   = document.getElementById('vtt-rest-panel');
  const body    = document.getElementById('vtt-rest-body');
  if (!trigger) return;

  const sr   = VS.session?.shortRest || { max: 0, count: 0, vote: null };
  const max  = sr.max ?? 0;
  const used = sr.count || 0;
  const rem  = Math.max(0, max - used);

  const present = _shortRestPresentUids();
  const presentCount = present.length;
  const voted = present.filter(id => sr.vote?.votes?.[id]);
  const votedCount = voted.length;
  const badge = trigger.querySelector('.vtt-session-dock-badge');
  if (badge) {
    badge.textContent = sr.vote ? `${votedCount}/${presentCount || '?'}` : String(rem);
    badge.className = `vtt-session-dock-badge${sr.vote ? ' vote' : rem === 0 ? ' out' : ''}`;
  }
  const tooltipTitle = trigger.querySelector('.vtt-session-tooltip b');
  const tooltipDetail = trigger.querySelector('.vtt-session-tooltip-detail');
  if (tooltipTitle) tooltipTitle.textContent = sr.vote ? 'Vote de court repos' : 'Court repos';
  if (tooltipDetail) tooltipDetail.textContent = sr.vote
    ? `${plural(votedCount, 'joueur')} sur ${presentCount || '?'} ont voté`
    : rem ? `${plural(rem, 'restant')} sur ${max}` : 'Plus aucun disponible';
  trigger.classList.toggle('dim', rem === 0 && !sr.vote);
  trigger.classList.toggle('vtt-rest-trigger--out',    rem === 0);
  trigger.classList.toggle('vtt-rest-trigger--voting', !!sr.vote);

  if (!panel || panel.dataset.open !== '1' || !body) return;

  const uid     = STATE.user?.uid;
  const entries = _shortRestPresentEntries();
  const onPage  = present.includes(uid);
  const hasV    = voted.includes(uid);
  const showGain = rem > 0 && !_shortRestFlash;
  const totals = entries.reduce((sum, { character }) => {
    const after = _restAfter(character);
    const hp = Math.max(0, Number(character.hp) || 0);
    const pm = Math.max(0, Number(character.pmActuel ?? character.pm) || 0);
    sum.hp += after.hp - hp; sum.pm += after.pm - pm;
    return sum;
  }, { hp: 0, pm: 0 });
  const pips = Array.from({ length:max }, (_, i) => `<i class="${i < used ? 'spent' : ''}"></i>`).join('');
  const banner = _shortRestFlash
    ? `<div class="vtt-rest-banner ok">${vttSessionDockIcon('check')}<div><b>Court repos pris${_shortRestFlash.forced ? ' · forcé par le MJ' : ''}</b><span>${plural(_shortRestFlash.count, 'personnage')} régénéré${_shortRestFlash.count > 1 ? 's' : ''} · +${_shortRestFlash.hp} PV · +${_shortRestFlash.pm} PM au total</span></div></div>`
    : sr.vote
      ? `<div class="vtt-rest-banner vote"><div><b>Vote en cours</b><span>${voted.length} / ${present.length || '?'} · unanimité requise</span></div><div class="vtt-rest-vote-bar">${present.map(ownerId => `<i class="${voted.includes(ownerId) ? 'on' : ''}"></i>`).join('')}</div></div>`
      : rem === 0 && !STATE.isAdmin
        ? '<p class="vtt-rest-aside">Le MJ peut accorder un repos supplémentaire.</p>'
        : '';
  const rows = entries.map(({ character, token, ownerId }) => {
    const after = _restAfter(character);
    const curHp = Math.max(0, Number(character.hp) || 0);
    const curPm = Math.max(0, Number(character.pmActuel ?? character.pm) || 0);
    const before = _shortRestFlash?.before?.[character.id];
    const status = sr.vote
      ? `<span class="vtt-rest-status ${voted.includes(ownerId) ? 'yes' : 'wait'}">${voted.includes(ownerId) ? 'A voté' : 'En attente'}</span>`
      : showGain && after.hp === curHp && after.pm === curPm ? '<span class="vtt-rest-status full">Au max</span>' : '';
    const className = _restClass(character);
    return `<div class="vtt-rest-party-row${ownerId === uid ? ' me' : ''}">${_restPortrait(character, token)}<div class="vtt-rest-party-main">
      <div class="vtt-rest-name"><b>${_esc(character.nom || token.name || 'Personnage')}</b>${className ? `<small>${_esc(className)}</small>` : ''}${ownerId === uid ? '<em>Toi</em>' : ''}${status}</div>
      ${_restMeter('PV', 'pv', curHp, after.hpMax, after.hp, before?.hp, showGain)}
      ${_restMeter('PM', 'pm', curPm, after.pmMax, after.pm, before?.pm, showGain)}
    </div></div>`;
  }).join('');
  const absent = _shortRestAbsentNames(new Set(entries.map(entry => entry.character.id)));

  const top = body.querySelector('.vtt-rest-scroll')?.scrollTop || 0;
  const expanded = !!body.querySelector('.vtt-rest-offline[open]');
  body.innerHTML = `<div class="vtt-rest-scroll">
    <div class="vtt-rest-charges">
      <div><strong>${rem} / ${max}</strong><span>repos disponible${rem > 1 ? 's' : ''}</span></div>
      <div class="vtt-rest-progress" aria-hidden="true">${pips}</div>
    </div>
    ${banner}
    <div class="vtt-rest-heading"><span>${_shortRestFlash ? 'Après le repos' : 'Sur la scène'} · ${entries.length}</span>${showGain && entries.length ? `<b>+${totals.hp} PV <i>+${totals.pm} PM</i></b>` : ''}</div>
    <div class="vtt-rest-party">${rows || '<p class="vtt-rest-aside">Aucun personnage connecté sur cette scène.</p>'}</div>
    ${absent.length ? `<details class="vtt-rest-offline" ${expanded ? 'open' : ''}><summary>Hors ligne · ${absent.length}</summary>${_esc(absent.join(', '))}</details>` : ''}
    ${STATE.isAdmin ? `<div class="vtt-rest-mj">
      <div class="vtt-rest-mj-row"><span>Limite de l’aventure<small>${used} déjà pris</small></span><div class="vtt-rest-stepper">
        <button type="button" data-vtt-fn="_vttShortRestSetMax" data-vtt-args="${Math.max(0, max - 1)}" aria-label="Retirer" ${max <= 0 ? 'disabled' : ''}>${vttSessionDockIcon('minus')}</button><b>${max}</b><button type="button" data-vtt-fn="_vttShortRestSetMax" data-vtt-args="${Math.min(20, max + 1)}" aria-label="Ajouter" ${max >= 20 ? 'disabled' : ''}>${vttSessionDockIcon('plus')}</button>
      </div></div><div class="vtt-rest-mj-actions">${rem > 0 && entries.length ? `<button type="button" class="vtt-rest-action primary grow" data-vtt-fn="_vttShortRestForce">${vttSessionDockIcon('bolt')}Appliquer maintenant</button>` : ''}${sr.vote ? '<button type="button" class="vtt-rest-action ghost warn" data-vtt-fn="_vttShortRestCancel">Annuler le vote</button>' : ''}${used > 0 ? `<button type="button" class="vtt-rest-action ghost" data-vtt-fn="_vttShortRestResetCount">${vttSessionDockIcon('undo')}Rétablir les repos</button>` : ''}</div></div>` : ''}
  </div>${!STATE.isAdmin && rem > 0 ? `<div class="vtt-rest-footer">${!onPage
    ? '<p>Tu n\'as aucun token sur la carte : tu ne participes pas à ce repos.</p>'
    : hasV
      ? `<button type="button" class="vtt-rest-action voted" data-vtt-fn="_vttShortRestUnvote">${vttSessionDockIcon('check')}<span>Retirer mon vote</span></button><p>Appliqué automatiquement dès que tous les joueurs présents ont voté.</p>`
      : `<button type="button" class="vtt-rest-action primary" data-vtt-fn="_vttShortRestVote">${vttSessionDockIcon('rest')}${sr.vote ? `Rejoindre le vote · ${voted.length}/${present.length}` : 'Voter pour un court repos'}</button><p>${sr.vote ? 'Le repos sera appliqué dès que les joueurs restants auront voté.' : `Le repos est pris quand les ${present.length} joueurs présents ont voté.`}</p>`}</div>` : ''}`;
  body.querySelector('.vtt-rest-scroll').scrollTop = top;
  requestAnimationFrame(() => body.querySelectorAll('[data-rest-width]').forEach(bar => { bar.style.width = bar.dataset.restWidth; }));
}

// Ferme le panneau et détache le listener de clic extérieur.
function _closeShortRest() {
  const panel = document.getElementById('vtt-rest-panel');
  if (panel) { panel.dataset.open = '0'; panel.style.display = 'none'; panel.setAttribute('aria-hidden', 'true'); }
  const trigger = document.getElementById('vtt-rest-trigger');
  trigger?.classList.remove('active');
  trigger?.setAttribute('aria-expanded', 'false');
  document.removeEventListener('mousedown', _shortRestOutsideClick);
  syncVttSessionDock();
}
// Clic en dehors du float (panneau + déclencheur) → fermer.
function _shortRestOutsideClick(e) {
  if (e.target.closest('.vtt-rest-float')) return;
  _closeShortRest();
}
function _vttToggleShortRest() {
  const panel = document.getElementById('vtt-rest-panel'); if (!panel) return;
  const open = panel.dataset.open === '1';
  if (open) {
    _closeShortRest();
  } else {
    openVttSessionDockPanel('rest');
    if (STATE.isAdmin) _requestPlayerReserve();
    panel.dataset.open = '1'; panel.style.display = 'flex'; panel.setAttribute('aria-hidden', 'false');
    const trigger = document.getElementById('vtt-rest-trigger');
    trigger?.classList.add('active');
    trigger?.setAttribute('aria-expanded', 'true');
    _renderShortRest();
    syncVttSessionDock();
    // Défère l'ajout du listener pour que le clic d'ouverture ne le ferme pas aussitôt.
    requestAnimationFrame(() => document.addEventListener('mousedown', _shortRestOutsideClick));
  }
}

registerVttSessionDockPanel('rest', 'vtt-rest-panel', '#vtt-rest-trigger', _closeShortRest);

export {
  _applyShortRest,
  _checkShortRestAutoApply,
  _closeShortRest,
  _renderShortRest,
  _shortRestOutsideClick,
  _shortRestPresentChars,
  _shortRestPresentEntries,
  _shortRestPresentNames,
  _shortRestPresentUids,
  _vttShortRestCancel,
  _vttShortRestForce,
  _vttShortRestResetCount,
  _vttShortRestSetMax,
  _vttShortRestUnvote,
  _vttShortRestVote,
  _vttToggleShortRest,
};
