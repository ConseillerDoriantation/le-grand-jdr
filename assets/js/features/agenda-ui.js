// Présentation commune aux séances, au calendrier et au planificateur.
import { _esc } from '../shared/html.js';
import { characterPortraitContent } from '../shared/portraits.js';
import { agendaSessionTime } from '../shared/agenda-sessions.js';

export const icon = (id, size = 18) => `<svg width="${size}" height="${size}" aria-hidden="true"><use href="./assets/img/icons.svg#icon-${id}"/></svg>`;
export const clockTime = x => agendaSessionTime(x).replace(':', ' h ');
export const cover = group => group?.cover ? `<img src="${_esc(group.cover)}" data-cover alt="" decoding="async" loading="lazy">` : '';
export const face = (member, name) => `<span class="guest-face" aria-hidden="true">${characterPortraitContent(member || {}, {
  fallbackText: String(name || '?').slice(0, 1), fallbackTag: 'b',
})}</span>`;
export const statusIcon = status => icon(({ ok: 'circle-check', no: 'x', maybe: 'help-small' })[status] || 'clock', 16);
export const fullDay = date => date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
export const monthLabel = date => date.toLocaleDateString('fr-FR', { month:'long', year:'numeric' });
