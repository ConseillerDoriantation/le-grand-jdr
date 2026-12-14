// Outils sans DOM pour la composition runique. La simulation et le clic
// empruntent le même chemin ; les effets restent calculés par spells-calc.
import { _esc } from '../../shared/html.js';
import { _cellInShape, _zoneCellCount } from '../../shared/spell-zones.js';
import { SPELL_COST_ROWS, spellRuneCost } from '../../shared/spell-system.js';
import { ACTION_RUNE } from '../../shared/spell-sheet-lines.js';

const symbols = {
  Puissance: ['#ff7966', 'M4 20 20 4M9 5l1 5 5 1M9 15l-1 5m1-5-5 1M15 5l5-1-1 5', 'Ajoute un dé de dégâts'],
  Protection: ['#41c89e', 'M12 2 4 6v5q0 7 8 11 8-4 8-11V6z M12 8v8m-4-4h8', 'CA, soins, PM ou réduction'],
  Amplification: ['#6ea7ef', 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6 M8 8h8v8H8z', 'Zone, mouvement ou rayon'],
  Dispersion: ['#b18af2', 'M12 21v-9M8 7l4-4 4 4M12 3v9m0 4 8-8m-5 0h5v5M12 16 4 8m5 0H4v5', 'Une cible ou pose de plus'],
  Enchantement: ['#e4b770', 'm10 3 2 7 7 2-7 2-2 7-2-7-6-2 6-2z M19 2v5m-2.5-2.5h5', 'Applique un état à un allié'],
  Affliction: ['#b583ed', 'M12 2 4 10l8 12 8-12z M7 10h10M9 13l3 4 3-4', 'Dégâts par tour ou malus'],
  Invocation: ['#d59866', 'M3 8l9-5 9 5v8l-9 5-9-5z M3 8l9 5 9-5m-9 5v8m0-14v2', 'Lie une créature au sort'],
  Chance: ['#d8c061', 'M12 3v18M3 12h18M5.5 5.5l13 13m0-13-13 13M12 7l5 5-5 5-5-5z', 'Améliore le seuil de critique'],
  Durée: ['#5bb9cc', 'M5 3h14M5 21h14M7 3v4l10 10v4M17 3v4L7 17v4M9 18h6', 'Prolonge un effet'],
  Concentration: ['#909af3', 'M2 12q10-15 20 0-10 15-20 0z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0', 'Maintien hors tour'],
  Déclenchement: ['#ee9d59', 'M14 2 4 14h7l-1 8 10-12h-7z', 'Réaction ou action bonus'],
};

export const RUNE_META = SPELL_COST_ROWS.filter(r => r.key !== '__noyau').map(r => ({
  nom:r.key, icon:r.icon, family:r.family, color:symbols[r.key]?.[0] || 'var(--action-text)',
  path:symbols[r.key]?.[1] || '', effet:symbols[r.key]?.[2] || r.effect,
}));

export const RUNE_GROUPS = { power:'Puissance et protection', range:'Portée et cibles', support:'Soutien et contrôle', meta:'Durée et activation' };

// Une icône choisie par le joueur gagne toujours. Sinon le symbole le plus
// présent dans la recette est identique à celui du sélecteur de runes.
export function spellEmblem(s, action) {
  const icon = String(s.icon || '').trim();
  if (icon) return _esc(icon);
  const counts = new Map();
  for (const rune of Array.isArray(s.runes) ? s.runes : []) counts.set(rune, (counts.get(rune) || 0) + 1);
  let primary;
  for (const rune of RUNE_META) {
    if (!rune.path || !counts.has(rune.nom)) continue;
    if (!primary || counts.get(rune.nom) > counts.get(primary.nom)) primary = rune;
  }
  const glyph = primary || (action === 'reaction'
    ? { path:'M3 10 9 4m-6 6 6 6M3 10h10q8 0 8 10-3-5-8-5h-1', color:'var(--mana)' }
    : action === 'action_bonus'
      ? { path:'M3 12h10M8 7v10M15 4l6 8-6 8', color:'var(--brass)' }
      : { path:'M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5Z', color:'var(--text-muted)' });
  return `<svg class="spell-emblem" aria-hidden="true" style="--symbol:${glyph.color}" viewBox="0 0 24 24"><path d="${glyph.path}"/></svg>`;
}

export function runeStep(counts, types, name, delta, limit = Infinity) {
  if (!RUNE_META.some(r => r.nom === name)) return null;
  const previous = counts[name] || 0;
  if (delta === 1) {
    if ((name === ACTION_RUNE && previous) || runeTotal(counts) >= limit) return null;
  } else if (delta !== -1 || !previous) return null;
  const next = { ...counts, [name]: previous + delta };
  if (!next[name]) delete next[name];
  const nextTypes = new Set(types);
  // Premier exemplaire : suggérer la branche comme dans l’éditeur historique.
  // Retirer la dernière rune ne doit pas décocher un choix explicite du joueur.
  if (!previous && name === 'Protection') nextTypes.add('defensif');
  if (!previous && name === 'Puissance' && !nextTypes.has('offensif')) {
    nextTypes.delete('utilitaire');
    nextTypes.add('offensif');
  }
  return { counts:next, types:[...nextTypes] };
}

export const runeTotal = counts => Object.values(counts).reduce((a,b) => a + b, 0);

export function compositionCosts(hasCore, counts, resource, costOf = spellRuneCost) {
  if (resource === 'none') return { parts:[], total:0 };
  const costs = hasCore ? { __noyau:1, ...counts } : counts;
  const parts = Object.entries(costs).filter(([,n]) => n > 0).map(([key, n]) => {
    const unit = costOf(key,resource);
    return { key, name:key === '__noyau' ? 'Noyau' : key, n, unit, cost:unit * n };
  });
  return { parts, total:parts.reduce((sum,p) => sum + p.cost, 0) };
}

const SHAPE_LABELS = { rect:'Rectangle', cross:'Croix', line:'Ligne', ring:'Anneau', cone:'Cône', diamond:'Losange' };

// Même masque de cases que la table virtuelle, à échelle réduite.
export function zoneDiagram(zone) {
  if (!zone) return '';
  const { w, h, count, shape } = zone;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w * h > 2000) return '';
  const name = shape === 'rect' && h === 1 ? 'Ligne' : SHAPE_LABELS[shape] || 'Zone';
  const cells = _zoneCellCount(shape, w, h);
  const title = `${name} · ${w} × ${h} · ${cells} case${cells > 1 ? 's' : ''}${count > 1 ? ' par pose · ' + count + ' poses' : ''}`;
  let path = '';
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (_cellInShape(shape,x,y,w,h)) path += `M${x * 10 + 1} ${y * 10 + 1}h8v8h-8Z`;
    }
  }
  return `<svg class="fc-zone" viewBox="0 0 ${w * 10} ${h * 10}" role="img" aria-label="${_esc(title)}">
    <title>${_esc(title)}</title><path fill="currentColor" d="${path}"/>
  </svg>`;
}
