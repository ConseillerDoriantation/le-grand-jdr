import { aid } from './vtt-state.js';
import { STATE } from '../../core/state.js';
import { _esc } from '../../shared/html.js';
import { lsJson } from '../../shared/local-storage.js';
import { assignedSpell, SPELL_SLOTS } from './vtt-command-keys.js';

// Les touches suivent le joueur connecté et la fiche, pas l'emplacement du
// pion ni l'ordre du deck. Aucun changement de fiche ou lecture distante.
export function _spellKeysPath(token) {
  const who = token.characterId ? 'c:' + token.characterId : token.npcId ? 'n:' + token.npcId : '';
  return who && STATE.user?.uid && aid() ? ['vtt-shortcuts', aid(), STATE.user.uid, who].join(':') : '';
}
export function _spellKeys(token) {
  const path = _spellKeysPath(token);
  const values = path && lsJson.get(path, []);
  return Array.isArray(values) ? values.slice(0, SPELL_SLOTS) : [];
}
export function _slotOptions(options, keys, selected) {
  const choices = keys.map(key => assignedSpell(options,key));
  return '<option value="0">Aucun</option>' + Array.from({ length: SPELL_SLOTS }, (_,i) => {
    const name = choices[i]?.label;
    return `<option value="${i+1}" ${selected === i+1 ? 'selected' : ''}>Maj + ${i+1}${name && selected !== i+1 ? ' · ' + _esc(name) : ''}</option>`;
  }).join('');
}

export function sheetSpellOptions(c) {
  return (c?.deck_sorts || []).map((s, i) => ({
    label:s.nom || 'Sort ' + (i + 1), spellId:s.id || null, sortIdx:i,
  }));
}
