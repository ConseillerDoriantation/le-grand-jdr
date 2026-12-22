// Repères partagés par le sélecteur, la navigation et la page Aventures.
// Uniquement les métadonnées déjà disponibles sur le compte.
import { _esc, foldText } from './html.js';

export const ADVENTURE_COLORS = ['#4f8cff', '#22c38e', '#a970ff', '#ff9544', '#ff5a7e', '#f4c430', '#62c6e8', '#9ca3af'];
const ARTICLES = new Set(['le', 'la', 'les', 'un', 'une', 'des', 'de', 'du', 'd', 'l', 'au', 'aux']);

export function adventureMonogram(name) {
  const words = String(name || '').trim().split(/[\s'’\-]+/).filter(Boolean);
  const significant = words.filter(word => !ARTICLES.has(word.toLocaleLowerCase('fr-FR')));
  return (significant.length ? significant : words).slice(0, 2)
    .map(word => Array.from(word)[0].toLocaleUpperCase('fr-FR')).join('') || '?';
}

export function identityColor(value) {
  const text = String(value || '');
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
  return ADVENTURE_COLORS[Math.abs(hash) % ADVENTURE_COLORS.length];
}

export function adventureColor(adv) {
  return /^#[a-f\d]{6}$/i.test(adv?.color) ? adv.color.toLowerCase() : identityColor(adv?.id || adv?.nom);
}

export function adventureMembers(adv) {
  return [...new Set([adv?.admins, adv?.players, adv?.accessList].filter(Array.isArray).flat().filter(Boolean))];
}

export function adventureRole(adv, uid) {
  if (uid && adv?.createdBy === uid) return 'Créateur';
  return adv?.admins?.includes(uid) ? 'MJ' : 'Joueur';
}

export function adventureIcon(name) {
  return `<svg class="av-icon" aria-hidden="true"><use href="./assets/img/icons.svg#icon-${_esc(name)}"/></svg>`;
}

export function adventureEmblem(adv, size = '') {
  return `<span class="av-emblem ${size}" aria-hidden="true" style="--adventure-color:${adventureColor(adv)}">${_esc(adventureMonogram(adv?.nom))}</span>`;
}

export function adventureSearchKey(value) {
  return foldText(value).replace(/[’']/g, ' ').replace(/\s+/g, ' ').trim();
}

export function adventureChoice(adv, uid, { current = false, initial = false } = {}) {
  const count = adventureMembers(adv).length;
  const title = adv.nom || 'Aventure sans nom';
  const role = adventureRole(adv, uid);
  const note = [role === 'Créateur' ? 'MJ · Créateur' : role, count + (count > 1 ? ' membres' : ' membre')];
  if (adv.status === 'archived') note.push('Archivée');
  const content = `${adventureEmblem(adv)}
    <span class="av-choice-copy"><strong>${_esc(title)}</strong><small>${note.join(' · ')}</small></span>`;
  if (current) return `<div class="av-choice is-current" aria-current="true">${content}
    <span class="av-current">${adventureIcon('check')}Actuelle</span></div>`;
  return `<button type="button" class="av-choice" data-action="${initial ? 'pickAdventure' : '_advSwitchPick'}" data-id="${_esc(adv.id)}">
    ${content}${adventureIcon('arrow-right')}</button>`;
}
