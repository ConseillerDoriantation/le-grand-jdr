// Le pupitre et la mini-fiche pilotent le même build de la fiche personnage.
// Ne pas cloner les portraits et l'équipement à chaque déplacement d'un pion.
import { _esc } from '../../shared/html.js';
import { canControlCharacter } from '../../shared/character-state.js';

export const pendingBuilds = new Set();

export function buildSelect(c) {
  if (!Array.isArray(c?.builds) || c.builds.length < 2 || !canControlCharacter(c)) return '';
  const builds = c.builds.filter(Boolean);
  if (builds.length < 2) return '';
  const active = Math.max(0, builds.findIndex(b => b.id === c.activeBuildId));
  const names = builds.map((b, i) => b.name || b.nom || (i ? `Build ${i + 1}` : 'Principal'));
  const pending = pendingBuilds.has(c.id);
  const title = `Changer de build · ${c.nom || 'Personnage'} · ${names[active]}`;
  return `<label class="vtt-build" title="${_esc(title)}">
    <span>Build</span>
    <select aria-label="${_esc(title)}" data-char="${_esc(c.id)}" data-vtt-fn="_vttSwitchCharacterBuild"
      data-vtt-on="change" data-vtt-args="$this" ${pending ? 'disabled aria-busy="true"' : ''}>
      ${builds.map((b, i) => `<option value="${_esc(b.id || '')}"${i === active ? ' selected' : ''}>${_esc(names[i])}</option>`).join('')}
    </select>
  </label>`;
}
