import { STATE } from '../../core/state.js';
import { _weaponFormats } from './data.js';
import { prepareLevelGain } from './level-summary.js';
import { charSession } from '../../shared/char-session.js';
import { loadCollectionWhere, updateInCol } from '../../data/firestore.js';
import { showNotif, notifySaveError } from '../../shared/notifications.js';
import { saveBuildPatch } from '../../shared/character-builds.js';

import { canControlCharacter, getCharacterById } from '../../shared/character-state.js';
// ══════════════════════════════════════════════
// ÉDITION INLINE — TEXTE
// ══════════════════════════════════════════════
export function inlineEditText(charId, field, el) {
  const cur = el.textContent.trim();
  const input = document.createElement('input');
  input.type = 'text';
  input.value = cur;
  input.className = 'cs-inline-input';
  input.style.cssText = 'width:100%;font-size:inherit;font-weight:inherit;font-family:inherit;color:inherit;';

  const save = async () => {
    const val = input.value.trim() || cur;
    const c = getCharacterById(charId);
    if (!c || val === cur) { el.textContent = cur; input.replaceWith(el); return; }
    c[field] = val;
    if (['pvBase', 'pmBase'].includes(field)) {
      await saveBuildPatch(charId, c, { [field]: val });
    } else {
      await updateInCol('characters', charId, {[field]: val});
    }
    el.textContent = val;
    input.replaceWith(el);
    if (field === 'nom') {
      document.querySelectorAll('#char-pills .char-pill.active').forEach(p => {
        const name = p.querySelector('.char-pill-name');
        if (name) name.textContent = val;
        else p.textContent = val;
      });
    }
    showNotif('Mis à jour !','success');
  };
  input.addEventListener('blur', save);
  input.addEventListener('keydown', e=>{ if(e.key==='Enter') input.blur(); if(e.key==='Escape'){input.value=cur;input.blur();} });
  el.replaceWith(input);
  input.focus();
  input.select();
}

// ══════════════════════════════════════════════
// ÉDITION INLINE — CHIP (classe/race avec placeholder)
// ══════════════════════════════════════════════
export function inlineEditChip(charId, field, el, placeholder = '') {
  const realVal = el.dataset.fieldval ?? '';
  const input = document.createElement('input');
  input.type = 'text';
  input.value = realVal;
  input.placeholder = placeholder;
  input.className = 'cs-inline-input';
  input.style.cssText = 'width:80px;min-width:50px;max-width:120px;font-size:inherit;font-weight:inherit;font-family:inherit;color:inherit;text-align:center;';

  const save = async () => {
    const val = input.value.trim();
    if (val === realVal) { input.replaceWith(el); return; }
    const c = getCharacterById(charId);
    if (!c) { input.replaceWith(el); return; }
    c[field] = val;
    await updateInCol('characters', charId, {[field]: val});
    el.dataset.fieldval = val;
    el.textContent = val || placeholder;
    el.classList.toggle('cs-id-chip--empty', !val);
    input.replaceWith(el);
    showNotif('Mis à jour !','success');
  };
  input.addEventListener('blur', save);
  input.addEventListener('keydown', e=>{ if(e.key==='Enter') input.blur(); if(e.key==='Escape'){input.replaceWith(el);} });
  el.replaceWith(input);
  input.focus();
  input.select();
}

// ══════════════════════════════════════════════
// ÉDITION INLINE — NOMBRE
// ══════════════════════════════════════════════
async function _syncPlayerNiveau(charId, niveau) {
  if (!STATE.isAdmin) return; // joueurs sans droit d'écriture sur /players (admin-only)
  const matches = await loadCollectionWhere('players', 'charId', '==', charId);
  if (!matches.length) return;
  await updateInCol('players', matches[0].id, { niveau });
}

export function inlineEditNum(charId, field, el, min=0, max=99999, onSaved = null) {
  const cur = el.textContent.replace(/[^\d-]/g,'').trim();
  const input = document.createElement('input');
  input.type = 'number';
  input.value = cur;
  input.min = min; input.max = max;
  input.className = 'cs-inline-input cs-inline-num';
  input.style.cssText += ';-moz-appearance:textfield;';

  const save = async () => {
    const val = Math.max(min, Math.min(max, parseInt(input.value)||0));
    const c = getCharacterById(charId);
    // Valeur inchangée (simple clic dans le champ) : aucune écriture.
    if (!c || String(val) === cur) { input.replaceWith(el); return; }
    const confirmGain = field === 'niveau' ? prepareLevelGain(c,_weaponFormats,STATE,val) : null;
    c[field] = val;
    // pvBase / pmBase appartiennent au BUILD actif : les écrire en direct sur le
    // perso laissait le build avec l'ancienne valeur, qui la réécrasait au rendu
    // suivant → la modification semblait ne jamais s'enregistrer (sans erreur).
    if (['pvBase', 'pmBase'].includes(field)) {
      await saveBuildPatch(charId, c, { [field]: val });
    } else {
      await updateInCol('characters', charId, {[field]: val});
    }
    confirmGain?.();
    if (field === 'niveau') await _syncPlayerNiveau(charId, val);
    el.textContent = field==='niveau' ? `Niv. ${val}` : field==='or' ? `💰 ${val} or` : val;
    input.replaceWith(el);
    if (typeof onSaved === 'function') onSaved(c, field, val);
    else if (['niveau','pvBase','pmBase','exp','gardeMax','garde'].includes(field)) charSession.renderSheet(c, charSession.getCurrentCharTab());
    else showNotif('Mis à jour !','success');
  };
  input.addEventListener('blur', save);
  input.addEventListener('keydown', e=>{ if(e.key==='Enter') input.blur(); if(e.key==='Escape'){input.replaceWith(el);} });
  el.replaceWith(input);
  input.focus();
  input.select();
}

// ══════════════════════════════════════════════
// ÉDITION INLINE — STAT (click sur carte)
// ══════════════════════════════════════════════
export function inlineEditStatFromCard(event, charId, statKey, cardEl) {
  if (!cardEl) return;
  if (event?.target?.closest('input, button, textarea, select, a')) return;
  // Joueur : redirige vers l'onglet Caracs (allocation explicite)
  if (!STATE.isAdmin) {
    charSession.renderSheet?.('carac');
    showNotif('Allouez vos points dans l\'onglet Caracs.', 'info');
    return;
  }
  if (cardEl.querySelector('input.cs-inline-input')) return;
  const baseEl = cardEl.querySelector('.js-stat-base');
  if (!baseEl) return;
  inlineEditStat(charId, statKey, baseEl);
}

// Le bandeau est présent sur tous les onglets. Un changement de score ne doit
// pas démonter, entre autres, un brouillon du journal ou une saisie de la bourse.
export async function saveSheetStats(c, patch) {
  if (!c || !canControlCharacter(c) || charSession.getCurrentChar()?.id !== c.id) return false;
  const before = { ...c };
  const write = saveBuildPatch(c.id, c, patch);
  const updated = c.builds;
  charSession.syncSheet(before, c);
  try {
    await write;
    return true;
  } catch (error) {
    // Une mise à jour plus récente (autre clic, changement de build ou
    // snapshot) est prioritaire sur le retour arrière local.
    if (c.builds === updated && getCharacterById(c.id, null) === c) {
      const failed = { ...c };
      for (const key of ['builds', 'activeBuildId', 'stats', 'statsLevelUps', 'statsBase']) c[key] = before[key];
      charSession.syncSheet(failed, c);
    }
    notifySaveError(error);
    return false;
  }
}

// Édite la base d'une caractéristique ; les points du niveau restent séparés.
export function inlineEditStat(charId, statKey, el) {
  const c = getCharacterById(charId, null);
  if (!c || !STATE.isAdmin) return;
  const buildId = c.activeBuildId;
  const lvlUp = parseInt((c?.statsLevelUps||{})[statKey]) || 0;
  const cur = (c?.statsBase||{})[statKey] ?? Math.max(1, (parseInt((c?.stats||{})[statKey])||8) - lvlUp);
  const input = document.createElement('input');
  input.type = 'number';
  input.value = cur;
  input.min = 1; input.max = 30;
  input.className = 'cs-inline-input cs-inline-num';
  input.setAttribute('aria-label', 'Valeur de base');
  input.style.width = '60px';
  let cancelled = false;
  const save = async () => {
    const val = Math.max(1, Math.min(30, parseInt(input.value, 10) || cur));
    const current = getCharacterById(charId, null);
    if (input.isConnected) input.replaceWith(el);
    if (cancelled || !current || current.activeBuildId !== buildId || val === Number(cur)) return;
    if (await saveSheetStats(current, {
      stats: { ...current.stats, [statKey]: val + (parseInt(current.statsLevelUps?.[statKey], 10) || 0) },
      statsBase: { ...current.statsBase, [statKey]: val },
    })) showNotif('Base mise à jour !','success');
  };
  input.addEventListener('blur', save, { once:true });
  input.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    cancelled = e.key === 'Escape';
    input.blur();
  });
  el.replaceWith(input);
  input.focus();
  input.select();
}
